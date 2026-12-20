import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope } from 'vue'
import { vueBinding } from '../../package/vue.ts'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime, forBinding, subscribeBinding, projectedRead, sendByAddress } from '../../runtime/index.ts'

for (const [name, mk] of Object.entries({ core: runtime(core), reference: runtime(reference), public: system })) {
  const check = (label, run) =>
    test(name + ' / ' + label, async (t) => {
      const defects = []
      const open = (options = {}) => {
        const sys = mk({ clock: manualClock(), onDefect: (d) => defects.push(d.message), ...options })
        t.after(() => sys.close())
        return sys
      }
      await run(open(), defects, open)
    })
  for (const where of ['store', 'typed work', 'raw work', 'acquire', 'release', 'short release']) {
    check('isolate / ' + where, async (sys, defects, open) => {
      const attempted = []
      const nested = where === 'store' ? undefined : open()
      let settle, reply
      const pending = () => ({
        // oxlint-disable-next-line unicorn/no-thenable -- retain work resolution
        then(ok) {
          settle = ok
        },
      })
      if (where.endsWith('work')) {
        const build = where === 'raw work' ? define : state()
        const h = nested.start('other', build({ answers: { GET: { work: pending } } }))
        reply = nested.ask(h, 'GET')
      } else if (nested) {
        const h = nested.start(
          'other',
          state()({
            holds: (hold) => ({
              session: hold(
                where === 'short release'
                  ? () => pending
                  : {
                      acquire: where === 'acquire' ? pending : () => 42,
                      release: where === 'release' ? pending : () => {},
                    },
              ),
            }),
          }),
        )
        if (where.endsWith('release')) {
          await nested.settled()
          void nested.stop(h)
        }
      }
      await new Promise((resolve) => setImmediate(resolve))
      const caller = sys.start(
        'outer',
        state()({
          data: { seen: [] },
          on: {
            GO(_, s) {
              const visit = (label) => {
                attempted.push(label)
                try {
                  s.raise({ type: 'HIT', label })
                } catch {}
              }
              if (where === 'store')
                open({
                  store: {
                    watermark: true,
                    committed() {
                      visit('committed')
                      return 0
                    },
                    durable() {
                      visit('durable')
                      return 0
                    },
                    watch() {
                      visit('watch')
                      return () => {}
                    },
                    step() {
                      throw Error('unexpected step')
                    },
                  },
                })
              else
                settle({
                  // oxlint-disable-next-line unicorn/no-thenable -- resolution inspects then synchronously
                  get then() {
                    visit('then')
                    return (resolve) => resolve(42)
                  },
                })
              s.raise({ type: 'HIT', label: 'restored' })
            },
          },
          internal: { HIT: ({ label }, { data }) => ({ data: { seen: [...data.seen, label] } }) },
        }),
      )
      await sys.send(caller, { type: 'GO' })
      if (reply) assert.deepEqual(await reply, { ok: true, value: 42 })
      if (nested) await nested.settled()
      assert.deepEqual(defects, [])
      assert.ok(attempted.length > 0)
      assert.deepEqual(sys.read(caller).data.seen, ['restored'])
    })
  }

  for (const where of ['raw work', 'acquire', 'release']) {
    check(
      'retained nested ' + where + ' resolutions stay isolated, once and in promise order',
      async (sys, defects, open) => {
        const nested = open()
        const trace = []
        let settle
        let received
        const next = (i, caller) => {
          const target = {
            // oxlint-disable-next-line unicorn/no-thenable -- test each step of promise resolution
            get then() {
              trace.push('read ' + i)
              if (caller) {
                try {
                  caller.raise({ type: 'HIT', label: i })
                } catch {}
              }
              return function (ok) {
                trace.push(this === target ? 'call ' + i : 'wrong receiver')
                settle = ok
              }
            },
          }
          return target
        }
        const job = () => next(0)
        let reply
        if (where === 'raw work') {
          const h = nested.start('other', define({ answers: { GET: { work: job } } }))
          reply = nested.ask(h, 'GET')
        } else {
          const h = nested.start(
            'other',
            state()({
              holds: (hold) => ({
                session: hold({
                  acquire: where === 'acquire' ? job : () => 42,
                  release:
                    where === 'release'
                      ? job
                      : (value) => {
                          received = value
                        },
                }),
              }),
            }),
          )
          if (where === 'release') {
            await nested.settled()
            void nested.stop(h)
          }
        }
        const caller = sys.start(
          'outer',
          state()({
            data: { seen: [] },
            on: {
              GO({ i }, scope) {
                settle(next(i, scope))
                settle(next('ignored', scope))
                scope.raise({ type: 'HIT', label: 'ok' })
                trace.push('returned ' + i)
              },
            },
            internal: { HIT: ({ label }, { data }) => ({ data: { seen: [...data.seen, label] } }) },
          }),
        )
        assert.deepEqual(trace, ['read 0'])
        await Promise.resolve()
        assert.deepEqual(trace, ['read 0', 'call 0'])
        for (let i = 1; i <= 3; i++) {
          await sys.send(caller, { type: 'GO', i })
          assert.deepEqual(trace.slice(-3), ['read ' + i, 'returned ' + i, 'call ' + i])
        }
        settle(42)
        if (reply) assert.deepEqual(await reply, { ok: true, value: 42 })
        await nested.settled()
        if (where === 'acquire') {
          await nested.stop()
          assert.equal(received, 42)
        }
        assert.deepEqual(defects, [])
        assert.deepEqual(sys.read(caller).data.seen, ['ok', 'ok', 'ok'])
      },
    )
  }

  for (const kind of ['raw', 'typed', 'acquire'])
    check('a thenable becomes its own value / ' + kind, async (sys, defects) => {
      let calls = 0
      const handle = {
        ready: true,
        // oxlint-disable-next-line unicorn/no-thenable -- the job completes as an ordinary object
        then(resolve) {
          calls++
          delete this.then
          resolve(this)
        },
      }
      if (kind === 'acquire') {
        const releases = []
        const h = sys.start(
          'h',
          state()({
            holds: (hold) => ({
              session: hold({
                acquire: () => handle,
                release: (value) => {
                  releases.push(value)
                },
              }),
            }),
          }),
        )
        await sys.settled()
        await sys.stop(h)
        assert.equal(releases.length, 1)
        assert.equal(releases[0], handle)
      } else {
        const build = kind === 'raw' ? define : state()
        const h = sys.start('s', build({ answers: { GET: { work: () => handle } } }))
        assert.deepEqual(await sys.ask(h, 'GET'), { ok: true, value: { ready: true } })
      }
      assert.deepEqual([calls, defects], [1, []])
    })

  for (const via of ['stand-in', 'decorator'])
    check('a Vue ' + via + ' cannot use a mounting handler from read or data', async (sys, defects) => {
      const app = createApp({})
      const { provide, useState } = vueBinding()
      const scope = effectScope()
      const attempts = []
      const doc = sys.start('doc', state()({ data: { n: 1 } }))
      let attempt
      const provider = {
        ...(via === 'decorator' ? sys : { send: async () => {}, subscribe: () => () => {} }),
        read() {
          attempt('read')
          const value = sys.read(doc)
          return {
            ...value,
            get data() {
              attempt('get')
              return value.data
            },
          }
        },
      }
      provide(app, provider)
      try {
        const h = sys.start(
          'caller',
          state()({
            data: { seen: [] },
            on: {
              GO(_, s) {
                attempt = (label) => {
                  attempts.push(label)
                  try {
                    s.raise({ type: 'HIT', label })
                  } catch {}
                }
                scope.run(() => app.runWithContext(() => useState('doc')))
                s.raise({ type: 'HIT', label: 'restored' })
              },
            },
            internal: { HIT: ({ label }, { data }) => ({ data: { seen: [...data.seen, label] } }) },
          }),
        )
        await sys.send(h, { type: 'GO' })
        assert.ok(attempts.includes('read') && attempts.includes('get'))
        assert.deepEqual([sys.read(h).data.seen, defects], [['restored'], []])
      } finally {
        scope.stop()
      }
    })

  check('isolate options before reading clock or store', async (sys, defects) => {
    const h = sys.start(
      'outer',
      state()({
        data: { seen: [] },
        on: {
          GO(_, s) {
            const nested = mk({
              get clock() {
                try {
                  s.raise({ type: 'HIT', label: 'clock' })
                } catch {}
                return manualClock()
              },
            })
            nested.close()
            s.raise({ type: 'HIT', label: 'ok' })
          },
        },
        internal: { HIT: ({ label }, { data }) => ({ data: { seen: [...data.seen, label] } }) },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    assert.deepEqual(sys.read(h).data.seen, ['ok'])
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(
    name + ' / transaction callbacks resumed from a different handler cannot lend its scope to the clock',
    async (t) => {
      const outer = runtime(kernel)({ clock: manualClock() })
      t.after(() => outer.close())
      let resume, scope
      let visited = 0
      const work = outer.start(
        'caller',
        state()({
          data: { n: 0 },
          on: {
            GO(_, s) {
              scope = s
              resume()
              s.raise({ type: 'HIT' })
            },
          },
          internal: { HIT: (_, { data }) => ({ data: { n: data.n + 1 } }) },
        }),
      )
      const clock = manualClock()
      const other = runtime(kernel)({
        clock: {
          ...clock,
          now() {
            visited++
            try {
              scope.raise({ type: 'HIT' })
            } catch {}
            return 0
          },
        },
        store: {
          watermark: false,
          committed: () => 0,
          durable: () => 0,
          watch: () => () => {},
          step(run) {
            resume = () => run((inner) => inner())
            void outer.send(work, { type: 'GO' })
            return { kind: 'committed', commit: 1 }
          },
        },
      })
      t.after(() => other.close())
      other.start('callee', state()({ data: { n: 0 } }))
      assert.equal(visited, 1)
      assert.equal(outer.read(work).data.n, 1)
    },
  )
  test(name + ' / a binding facade keeps its receiver but never borrows a handler', async (t) => {
    const sys = runtime(kernel)({ clock: manualClock() })
    t.after(() => sys.close())
    const calls = []
    const h = sys.start(
      'caller',
      state()({
        data: { n: 0 },
        on: {
          GO(_, s) {
            const attempt = (tag, receiver) => {
              calls.push(receiver === facade ? tag : 'wrong receiver')
              try {
                s.raise({ type: 'HIT' })
              } catch {}
            }
            let listener
            const facade = {
              get read() {
                attempt('install', this)
                return function () {
                  attempt('read', this)
                }
              },
              subscribe(on) {
                attempt('subscribe', this)
                listener = on
                return () => attempt('unsubscribe', facade)
              },
              send() {
                attempt('send', this)
                return Promise.resolve()
              },
              at() {
                attempt('at', this)
              },
            }
            const b = forBinding(facade)
            const subscription = subscribeBinding(b, () => attempt('publish', facade))
            subscription.start()
            listener([])
            projectedRead(b, 'callee')
            b.at('callee')
            void sendByAddress(b, 'callee', { type: 'GO' })
            subscription.stop()
            s.raise({ type: 'HIT' })
          },
        },
        internal: { HIT: (_, { data }) => ({ data: { n: data.n + 1 } }) },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(calls, ['install', 'subscribe', 'publish', 'read', 'at', 'send', 'unsubscribe'])
    assert.equal(sys.read(h).data.n, 1)
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / a zero timer can fire before its clock returns a cancellation', () => {
    let cancelled = 0
    const sys = runtime(kernel)({
      clock: {
        now: () => 0,
        after(ms, fire) {
          assert.equal(ms, 0)
          fire()
          return () => {
            cancelled++
          }
        },
      },
    })
    try {
      const h = sys.start(
        'timer',
        state()({
          initial: 'armed',
          states: {
            armed: {
              entered: ({ arm }) => arm('timer'),
              arms: { timer: { after: 0, expired: () => ({ at: 'done' }) } },
            },
            done: {},
          },
        }),
      )
      assert.equal(sys.read(h).at, 'done')
    } finally {
      sys.close()
    }
    assert.equal(cancelled, 0)
  })

  test(name + ' / a timer fired during a handler is retired before that handler disarms it', async (t) => {
    let fire
    let cancelled = 0
    const sys = runtime(kernel)({
      clock: {
        now: () => 0,
        after(_ms, run) {
          fire = run
          return () => {
            cancelled++
          }
        },
      },
    })
    t.after(() => sys.close())
    const h = sys.start(
      'timer',
      state()({
        initial: 'armed',
        states: {
          armed: {
            entered: ({ arm }) => arm('timer'),
            arms: { timer: { after: 10, expired: () => ({ at: 'done' }) } },
            on: {
              GO() {
                fire()
                return { at: 'done' }
              },
            },
          },
          done: {},
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.equal(sys.read(h).at, 'done')
    assert.equal(cancelled, 0)
  })
}

test('a read outside a handler ignores inherited properties beyond the invocation stack', (t) => {
  const sys = system({ clock: manualClock() })
  t.after(() => sys.close())
  const h = sys.start('doc', state()({ data: { n: 1 } }))
  const old = Object.getOwnPropertyDescriptor(Array.prototype, '-1')
  let touches = 0
  let value
  try {
    Object.defineProperty(Array.prototype, '-1', {
      configurable: true,
      get() {
        touches++
        return undefined
      },
    })
    value = sys.read(h)
  } finally {
    if (old) Object.defineProperty(Array.prototype, '-1', old)
    else Reflect.deleteProperty(Array.prototype, '-1')
  }
  assert.deepEqual([value.data.n, touches], [1, 0])
})
