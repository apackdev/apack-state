import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

const clock = { now: () => 0, after: () => () => {} }
const changing = (methods, on = {}) =>
  define({
    data: { selected: 'A' },
    holds: { item: { from: ['selected'], args: (d) => d.selected, ...methods } },
    on: { SET: ({ value }) => ({ data: { selected: value } }), ...on },
  })

// oxlint-disable-next-line unicorn/no-thenable -- still a native promise, with a different method identity
const bindThen = (promise) => Object.defineProperty(promise, 'then', { value: promise.then.bind(promise) })
// oxlint-disable-next-line unicorn/no-thenable -- model third-party promise resolution
const wrap = (value) => ({ then: (resolve) => resolve(value) })
const choose = (h, value) => h.send('s', { type: 'SET', value })
const acknowledge = (receipt, landed) => landed({ ok: true, value: receipt })
const make = (kernel, t, ports) => {
  const { store } = sim({ clock, later() {} })
  const h = host({ kernel, clock, store, ...ports })
  t.after(() => h.close('test ended'))
  return h
}

// One new commit per input. The effects of release and of its acknowledgement
// must leave in separate publications, even if the fallback runs synchronously.
function delayed() {
  let commit = 0,
    through = 0,
    notify
  return {
    store: {
      watermark: true,
      step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++commit }),
      committed: () => commit,
      durable: () => through,
      watch: (told) => {
        notify = told
        return () => {}
      },
    },
    publish: () => notify.durable((through = commit)),
    lose: () => notify.lost(through, 'lost unreleased commits'),
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.confirmed-handoff
  for (const mode of ['fallback', 'failed fallback', 'already invoked']) {
    test(name + ': replacement waits for published release, invalid receipt ' + mode, async (t) => {
      const gate = delayed()
      const calls = [],
        defects = [],
        failures = [],
        outcomes = []
      let late, retiring
      const h = make(kernel, t, {
        store: gate.store,
        outside: { defect: ({ message }) => defects.push(message) },
        watch: {
          stepped: ({ input }) => {
            if (input.kind === 'released') outcomes.push(input.outcome.ok)
          },
        },
        calls(kind, _id, job, landed) {
          if (kind === 'acquire' || late) return acknowledge(job(), landed)
          const value = mode === 'already invoked' ? job() : undefined
          late = () => {
            acknowledge(value ?? job(), landed)
            landed({ ok: false, error: Error('again') })
          }
          acknowledge(Symbol('wrong'), landed)
        },
      })
      h.start(
        's',
        changing({
          acquire(value, scope) {
            retiring = scope.retiring
            calls.push('acquire ' + value)
            return value
          },
          release(value) {
            calls.push('release ' + value)
            assert.equal(retiring.aborted, true)
            if (mode === 'failed fallback') throw Error('cannot close')
          },
          failed: (failure) => void failures.push(failure),
        }),
      )
      gate.publish()
      gate.publish()
      const edited = choose(h, 'B')
      assert.deepEqual(calls, ['acquire A'])
      assert.equal(retiring.aborted, false)
      gate.publish()
      await edited
      late()
      assert.deepEqual(calls, ['acquire A', 'release A'])
      assert.deepEqual(outcomes, [mode === 'fallback'])
      assert.equal(defects.filter((text) => text.includes('invalid release acknowledgement')).length, 1)
      gate.publish()
      gate.publish()
      await h.settled()
      assert.deepEqual(
        calls,
        mode === 'fallback' ? ['acquire A', 'release A', 'acquire B'] : ['acquire A', 'release A'],
      )
      assert.equal(failures.length, mode === 'fallback' ? 0 : 1)
      if (mode !== 'fallback') {
        const again = choose(h, 'C')
        gate.publish()
        await again
        await h.settled()
        assert.deepEqual(calls, ['acquire A', 'release A'])
      }
      assert.deepEqual(h.faults, [])
    })
  }

  // holds: held.operation-owner
  for (const phase of ['before', 'after', 'acknowledged']) {
    for (const target of ['acquire', 'update', 'release']) {
      test(name + ': scheduler throws ' + phase + ' ' + target + ', late callbacks are harmless', async (t) => {
        const seen = [],
          ended = []
        const thrown = Error('scheduler')
        let late
        const h = make(kernel, t, {
          calls(kind, _id, job, landed) {
            if (kind !== target) return acknowledge(job(), landed)
            late = () => acknowledge(job(), landed)
            if (phase === 'before') throw thrown
            const value = job()
            job()
            if (phase === 'acknowledged') acknowledge(value, landed)
            throw thrown
          },
          watch: {
            stepped: ({ input }) => {
              if (input.kind === target + 'd') ended.push(input)
            },
          },
        })
        h.start(
          's',
          changing({
            acquire: () => void seen.push('acquire'),
            update: () => void seen.push('update'),
            release: () => void seen.push('release'),
          }),
        )
        await h.settled()
        if (target === 'update') await choose(h, 'B')
        if (target === 'release') await h.stop()
        late()
        await h.settled()
        assert.deepEqual(h.faults, [thrown])
        assert.equal(ended.length, 1)
        assert.equal(seen.filter((kind) => kind === target).length, phase === 'before' && target !== 'release' ? 0 : 1)
        if (target !== 'release') {
          assert.equal(!!ended[0].retire, phase !== 'acknowledged')
          assert.equal(!!ended[0].skipped, phase === 'before')
        } else assert.equal(ended[0].outcome.ok, phase !== 'after')
        await h.stop()
        assert.equal(seen.filter((kind) => kind === 'release').length, seen.includes('acquire') ? 1 : 0)
      })
    }
  }

  // holds: held.serial-updates
  test(name + ': a queued update is revoked before log reentry even when the port never lands it', async (t) => {
    const calls = [],
      ended = []
    let late, onLog
    const h = make(kernel, t, {
      outside: { log: () => onLog?.() },
      watch: {
        stepped: ({ input }) => {
          if (input.kind === 'updated') ended.push(input.skipped)
        },
      },
      calls(kind, _id, job, landed) {
        if (kind === 'update' && !late) late = () => acknowledge(job(), landed)
        else acknowledge(job(), landed)
      },
    })
    h.start(
      's',
      changing({
        acquire: () => 1,
        update: (_, value) => void calls.push(value),
        release() {},
      }),
    )
    await choose(h, 'B')
    assert.equal(h.idle(), false)
    onLog = late
    await choose(h, 'A')
    await h.settled()
    assert.deepEqual([ended, calls], [[true], []])
    await choose(h, 'C')
    await h.settled()
    assert.deepEqual([ended, calls, h.faults], [[true, undefined], ['C'], []])
  })

  for (const result of ['resolved', 'rejected']) {
    for (const ending of ['close', 'bad receipt', 'port throws']) {
      test(name + ': ' + ending + ' joins a running update, ' + result + ' late, before teardown', async (t) => {
        const pending = Promise.withResolvers()
        const seen = []
        let generation,
          operation,
          late,
          reads = 0
        const h = make(kernel, t, {
          calls(kind, _id, job, landed) {
            const receipt = job()
            if (kind !== 'update') return acknowledge(receipt, landed)
            late = async () => acknowledge(await receipt, landed)
            job()
            if (ending === 'bad receipt') acknowledge(receipt, landed)
            if (ending === 'port throws') throw Error('after entry')
          },
        })
        h.start(
          's',
          changing({
            acquire(value, { retiring }) {
              generation = retiring
              seen.push('acquire ' + value)
              return undefined
            },
            update(handle, value, { signal }) {
              assert.equal(handle, undefined)
              operation = signal
              seen.push('update ' + value)
              // oxlint-disable-next-line unicorn/no-thenable -- observe adapter assimilation
              return Object.defineProperty({}, 'then', {
                get() {
                  reads++
                  return (ok, fail) => pending.promise.then(ok, fail)
                },
              })
            },
            release(handle) {
              assert.equal(handle, undefined)
              seen.push('release')
            },
          }),
        )
        await choose(h, 'B')
        if (ending === 'close') h.close('done')
        else await choose(h, 'C')
        assert.deepEqual([operation.aborted, generation.aborted], [true, true])
        assert.deepEqual(seen, ['acquire A', 'update B'])
        if (result === 'resolved') pending.resolve()
        else pending.reject(Error('adapter'))
        await late()
        await late()
        await h.settled()
        if (!h.closed()) await choose(h, 'D')
        assert.deepEqual(seen, ['acquire A', 'update B', 'release'])
        assert.equal(reads, 1)
        assert.equal(h.faults.length, ending === 'port throws' ? 1 : 0)
      })
    }
  }

  test(name + ': update reports expire at actual settlement, acquire reports at generation retirement', async (t) => {
    const heard = [],
      events = []
    let fromAcquire, fromUpdate, land
    const h = make(kernel, t, {
      calls(kind, _id, job, landed) {
        const receipt = job()
        if (kind !== 'update') return acknowledge(receipt, landed)
        land = () => acknowledge(receipt, landed)
      },
      watch: {
        stepped: ({ input }) => {
          if (input.kind === 'reported') events.push(input.event.value)
        },
      },
    })
    const report = (fn, value) => fn({ type: 'HEAR', value })
    h.start(
      's',
      changing(
        {
          acquire(_, { report, retiring }) {
            fromAcquire = report
            retiring.addEventListener('abort', () => report({ type: 'HEAR', value: 'retiring' }))
          },
          update(_, value, scope) {
            fromUpdate = scope.report
            report(fromUpdate, value)
          },
          release() {},
        },
        { HEAR: ({ value }) => void heard.push(value) },
      ),
    )
    await choose(h, 'B')
    report(fromUpdate, 'before receipt')
    land()
    report(fromUpdate, 'after receipt')
    report(fromAcquire, 'live')
    await h.stop()
    report(fromAcquire, 'gone')
    assert.deepEqual(events, ['B', 'live'])
    assert.deepEqual(heard, events)
    assert.deepEqual(h.faults, [])
  })
}

// holds: held.operation-owner
for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const fault of ['update-throws', 'update-invalid-receipt', 'update-early-receipt', 'none']) {
    test(name + ': simulated update, ' + fault + ', separates adapter from scheduler failure', async (t) => {
      const tasks = [],
        lanes = new Set(),
        calls = [],
        failed = [],
        defects = []
      const s = sim(
        {
          clock,
          later(lane, run) {
            tasks.push(run)
            if (lane.label.startsWith('hold ')) lanes.add(lane)
          },
        },
        fault === 'none' ? {} : { faults: { calls: [fault] } },
      )
      const h = make(kernel, t, { ...s, outside: { defect: (d) => void defects.push(d.message) } })
      const flush = async () => {
        while (tasks.length) {
          tasks.shift()()
          await Promise.resolve()
        }
        await h.settled()
      }
      h.start(
        's',
        changing({
          acquire: () => void calls.push('acquire'),
          update: () => void calls.push('update'),
          failed: (f) => void failed.push(f),
          release: () => void calls.push('release'),
        }),
      )
      await flush()
      await choose(h, 'B')
      await flush()
      const stopping = h.stop()
      await flush()
      await stopping
      assert.equal(lanes.size, 1)
      assert.deepEqual(
        s.holdCalls.map(({ kind, ran, ended }) => [kind, ran, ended]),
        [
          ['acquire', true, true],
          ['update', fault !== 'update-early-receipt', true],
          ['release', true, true],
        ],
      )
      assert.deepEqual(
        calls,
        fault === 'update-throws' || fault === 'update-early-receipt'
          ? ['acquire', 'release']
          : ['acquire', 'update', 'release'],
      )
      if (fault === 'update-throws') assert.match(failed[0].message, /simulated update threw/)
      assert.equal(
        defects.filter((text) => text.includes('invalid update acknowledgement')).length,
        fault.endsWith('receipt') ? 1 : 0,
      )
      assert.deepEqual(h.faults, [])
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.follows-fields
  for (const publish of [true, false]) {
    test(
      name + ': halted revision stays behind the watermark until ' + (publish ? 'publication' : 'close'),
      async (t) => {
        const gate = delayed()
        const seen = [],
          observers = [],
          steps = []
        let slot
        const observe = (where) => {
          const decision = h.availability(slot)
          observers.push([where, decision?.revision, decision?.status, h.read('s')?.data.selected])
        }
        const h = make(kernel, t, {
          store: gate.store,
          limits: { budget: 2 },
          watch: {
            stepped: ({ outputs }) => {
              const next = outputs.find((out) => out.kind === 'availability')
              if (next) slot = next.slot
            },
            leaves: (out) => {
              if (out.kind === 'launch') observe('leaves')
            },
          },
          outside: {
            log(step) {
              steps.push(step.status)
              if (step.status === 'halted') observe('log')
            },
          },
          calls: (_kind, _id, job, landed) => acknowledge(job(), landed),
        })
        h.start(
          's',
          define({
            data: { selected: 'A' },
            holds: {
              file: {
                from: ['selected'],
                args: (d) => d.selected,
                acquire: (value) => void seen.push('acquire ' + value),
                update: (_, value) => void seen.push('update ' + value),
                release: () => void seen.push('release'),
              },
            },
            calls: {
              run: {
                kind: 'single',
                args: (_, data) => data.selected,
                work(value) {
                  observe('work')
                  seen.push('work ' + value)
                },
              },
            },
            on: {
              CHANGE: (_, { raise }) => {
                raise({ type: 'STAGE' })
                return { data: { selected: 'B' } }
              },
              BACK: () => ({ data: { selected: 'A' } }),
            },
            internal: {
              STAGE: (_, { call, raise }) => {
                call('run')
                raise({ type: 'TOO_MUCH' })
              },
              TOO_MUCH: () => void seen.push('unexpected third handler'),
            },
          }),
        )
        gate.publish()
        gate.publish()
        const changed = h.send('s', { type: 'CHANGE' })
        assert.equal(h.ahead('s').data.selected, 'B')
        observe('unpublished')
        assert.deepEqual(observers.shift(), ['unpublished', 1, 'ready', 'A'])
        assert.deepEqual(seen, ['acquire A'])
        if (!publish) {
          h.close('unpublished')
          await changed
          await h.settled()
          assert.deepEqual(seen, ['acquire A', 'release'])
          assert.deepEqual(observers, [])
          assert.equal(h.availability(slot), undefined)
          return
        }
        gate.publish()
        await changed
        assert.deepEqual(
          observers,
          ['log', 'leaves', 'work'].map((where) => [where, 2, 'pending', 'B']),
        )
        assert.deepEqual(seen, ['acquire A', 'work B', 'update B'])
        assert.equal(steps.at(-1), 'halted')
        assert.equal(h.availability(slot).status, 'pending')
        gate.publish()
        await h.settled()
        assert.equal(h.availability(slot).status, 'ready')
        const back = h.send('s', { type: 'BACK' })
        gate.publish()
        await back
        gate.publish()
        await h.settled()
        assert.equal(h.availability(slot).revision, 3)
        assert.equal(seen.at(-1), 'update A')
        const stop = h.stop()
        gate.publish()
        gate.publish()
        await stop
        assert.equal(h.availability(slot), undefined)
        assert.deepEqual(h.faults, [])
      },
    )
  }

  // holds: held.serial-updates
  for (const observer of ['native', 'bound', 'foreign', 'nested', 'getter', 'cycle', 'reject']) {
    for (const end of ['current', 'supersede', 'stop', 'close']) {
      test(name + ': update observation ' + observer + ' during ' + end, async (t) => {
        const pending = Promise.withResolvers()
        t.after(() => pending.resolve())
        const calls = [],
          failures = [],
          defects = []
        let ready, updating, retiring
        const handle = { value: 'A' }
        const h = make(kernel, t, {
          outside: { defect: (d) => defects.push(d.message) },
          watch: {
            leaves: (o) => {
              if (o.kind === 'availability') ready = o.status === 'ready' ? o.revision : undefined
            },
          },
        })
        h.start(
          's',
          changing({
            acquire(value, scope) {
              calls.push('acquire ' + value)
              retiring = scope.retiring
              return handle
            },
            update(h, value, { signal }) {
              calls.push('start ' + value)
              const apply = () => {
                h.value = value
                calls.push('apply ' + value)
              }
              if (value !== 'B') return apply()
              updating = signal
              if (observer === 'reject') return Promise.reject(Error('explicit rejection'))
              const p = pending.promise.then(apply)
              if (observer === 'getter')
                // oxlint-disable-next-line unicorn/no-thenable -- cannot read the returned operation
                return Object.defineProperty({}, 'then', {
                  get() {
                    throw Error('getter')
                  },
                })
              if (observer === 'cycle')
                return {
                  // oxlint-disable-next-line unicorn/no-thenable -- a cycle says nothing about the outstanding mutation
                  then(resolve) {
                    resolve(this)
                  },
                }
              const source =
                observer === 'foreign'
                  ? runInNewContext('new Promise(resolve=>join(resolve))', { join: (resolve) => p.then(resolve) })
                  : p
              if (observer === 'bound') bindThen(source)
              Object.defineProperty(source, 'constructor', {
                get() {
                  throw Error('attachment failed')
                },
              })
              return observer === 'nested' ? wrap(source) : source
            },
            failed(f) {
              failures.push(f)
            },
            release() {
              calls.push('release')
            },
          }),
        )
        await h.settled()
        const first = choose(h, 'B')
        if (end === 'supersede') await choose(h, 'C')
        if (end === 'stop') await h.stop()
        if (end === 'close') h.close('test')
        await first
        await h.settled()
        const before = [...calls]
        pending.resolve()
        await turn()
        if (observer === 'reject') {
          if (end === 'supersede') assert.deepEqual(before, ['acquire A', 'start B', 'start C', 'apply C'])
          else assert.deepEqual(before, ['acquire A', 'start B', 'release'])
          return
        }
        assert.deepEqual(before, ['acquire A', 'start B'])
        assert.deepEqual(calls, [...before, 'apply B'])
        assert.equal(updating.aborted, true)
        assert.equal(retiring.aborted, true)
        assert.equal(ready, undefined)
        if (end === 'current') {
          assert.equal(failures[0]?.error?.code, 'HOLD_RELEASE_UNCONFIRMED')
          await choose(h, 'D')
        }
        await h.stop()
        assert.equal(
          failures.length + defects.filter((m) => m.includes('unreadable update')).length,
          1,
          JSON.stringify({ failures, defects }),
        )
        assert.deepEqual(calls, [...before, 'apply B'])
      })
    }
  }

  // holds: held.confirmed-handoff
  test(name + ': a thenable that removes then can hand over its own handle', async (t) => {
    const released = []
    const handle = {
      // oxlint-disable-next-line unicorn/no-thenable -- the object becomes a handle when setup completes
      then(resolve) {
        delete this.then
        resolve(this)
      },
    }
    const h = make(kernel, t)
    h.start('s', changing({ acquire: () => handle, release: (value) => void released.push(value) }))
    await h.settled()
    await h.stop()
    assert.equal(released.length, 1)
    assert.equal(released[0], handle)
  })

  for (const mode of [
    'clean',
    'nested rejection',
    'cyclic acquisition',
    'two-object cycle',
    'unconfirmed',
    'unreadable',
    'nested unreadable',
    'deep unreadable',
    'promise unreadable',
    'nested promise unreadable',
    'bound promise unreadable',
    'foreign promise unreadable',
    'nested foreign promise unreadable',
    'throwing observer',
  ]) {
    test(name + ': only a clean setup failure can acquire a later target, ' + mode, async (t) => {
      const calls = [],
        failures = []
      const clean = mode === 'clean' || mode === 'nested rejection'
      let reads = 0
      const h = make(kernel, t)
      h.start(
        's',
        changing({
          acquire(value) {
            calls.push(value)
            if (value !== 'A') return
            if (mode === 'clean') throw Error('failed safely')
            if (mode === 'two-object cycle') {
              // oxlint-disable-next-line unicorn/no-thenable -- A resolves to B which resolves back to A
              const first = { then: (resolve) => resolve(wrap(first)) }
              return first
            }
            if (mode === 'cyclic acquisition') {
              return {
                // oxlint-disable-next-line unicorn/no-thenable -- model a cycle during acquisition
                then(resolve) {
                  resolve(this)
                },
              }
            }
            // oxlint-disable-next-line unicorn/no-thenable -- a real rejection remains an adapter failure
            if (mode === 'nested rejection') return wrap({ then: (_, reject) => reject(Error('failed safely')) })
            if (mode === 'unconfirmed')
              throw Object.assign(Error('could not unwind'), { code: 'HOLD_RELEASE_UNCONFIRMED' })
            const native = mode.includes('promise')
            if (mode === 'throwing observer')
              return {
                // oxlint-disable-next-line unicorn/no-thenable -- throwing before either callback leaves setup unknown
                then() {
                  throw Error('attachment failed')
                },
              }
            const source = mode.includes('foreign')
              ? runInNewContext('Promise.resolve({})')
              : native
                ? Promise.resolve({})
                : {}
            if (mode.startsWith('bound')) bindThen(source)
            const handle = Object.defineProperty(source, native ? 'constructor' : 'then', {
              get() {
                reads++
                throw Error('unreadable')
              },
            })
            if (mode === 'deep unreadable') return wrap(wrap(wrap(handle)))
            return mode.startsWith('nested') ? wrap(handle) : handle
          },
          failed: (failure) => void failures.push(failure),
          release: () => void calls.push('release'),
        }),
      )
      await h.settled()
      await choose(h, 'B')
      await h.settled()
      await h.stop()
      assert.deepEqual(calls, clean ? ['A', 'B', 'release'] : ['A'])
      assert.equal(failures.length, 1)
      if (!clean) assert.equal(failures[0].error.code, 'HOLD_RELEASE_UNCONFIRMED')
      if (mode.endsWith('unreadable')) {
        assert.equal(reads, 1)
        assert.equal(failures[0].error.cause.message, 'unreadable')
      }
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.confirmed-handoff
  test(name + ': an own cleanup code survives uncloneable details without a second descriptor read', async (t) => {
    const code = 'HOLD_RELEASE_UNCONFIRMED'
    const cause = Error('could not close')
    for (const [reason, blocked] of [
      [
        Object.defineProperty(Object.assign(Error(), { code }), 'message', {
          get() {
            delete this.code
            return 'formatting after capture'
          },
        }),
        true,
      ],
      [
        new Proxy(Object.assign(Error('failed'), { code }), {
          get(target, key) {
            if (key === 'code') throw Error('unreadable')
            return Reflect.get(target, key)
          },
        }),
        true,
      ],
      [{ code, cause }, true],
      [{ cause, code }, true],
      [Object.assign(Object.create(null), { code, cause }), true],
      [{ code, cause: 'closed' }, true],
      [new Proxy({ code }, { ownKeys: () => [] }), true],
      [{ code: 'OTHER', cause }, false],
      [Object.create({ code }), false],
      [Object.defineProperty({}, 'code', { get: () => code }), false],
    ]) {
      const calls = [],
        failures = []
      let reads = 0,
        gets = 0
      const thrown = new Proxy(reason, {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'code') reads++
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
        get(target, key) {
          if (key === 'code') gets++
          return Reflect.get(target, key)
        },
      })
      const h = make(kernel, t)
      h.start(
        's',
        changing({
          acquire(value) {
            calls.push(value)
            if (value === 'A') throw thrown
          },
          failed: (failure) => void failures.push(failure),
          release() {},
        }),
      )
      await h.settled()
      await choose(h, 'B')
      await h.settled()
      await h.stop()
      assert.deepEqual(calls, blocked ? ['A'] : ['A', 'B'])
      assert.equal(failures[0].error.code === code, blocked)
      assert.equal(reads, 1)
      assert.equal(gets, 0)
    }
  })

  test(name + ': reentering settled from a late update defect waits for the release it still owes', async (t) => {
    const update = Promise.withResolvers()
    const release = Promise.withResolvers()
    const seen = []
    let reentered
    const h = make(kernel, t, {
      outside: {
        defect({ message }) {
          seen.push(message)
          reentered = h.settled().then(() => seen.push('reentered'))
        },
      },
    })
    h.start(
      's',
      changing({
        acquire() {},
        update: () => update.promise,
        release() {
          seen.push('releasing')
          return release.promise
        },
      }),
    )
    await h.settled()
    await choose(h, 'B')
    h.close('closed')
    const waiting = h.settled().then(() => seen.push('waiting'))
    update.reject(Object.assign(Error('cleanup uncertain'), { code: 'HOLD_RELEASE_UNCONFIRMED' }))
    await turn()
    assert.match(seen[0], /cleanup uncertain/)
    assert.deepEqual(seen.slice(1), ['releasing'])
    release.resolve()
    await Promise.all([waiting, reentered])
    assert.deepEqual(seen.slice(1), ['releasing', 'waiting', 'reentered'])
  })

  // holds: held.operation-owner
  test(name + ': only the live adapter can report, including around a delayed update receipt', async (t) => {
    const heard = [],
      defects = []
    let update, invoke, land, report
    const h = make(kernel, t, {
      watch: {
        leaves: (out) => {
          if (out.kind === 'update') update = out
        },
      },
      outside: { defect: ({ message }) => defects.push(message) },
      calls(kind, _id, job, landed) {
        if (kind !== 'update') return acknowledge(job(), landed)
        invoke = () => {
          const receipt = job()
          land = () => acknowledge(receipt, landed)
        }
      },
    })
    h.start(
      's',
      changing(
        {
          acquire(_, scope) {
            report = scope.report
          },
          update(_, _value, scope) {
            scope.report({ type: 'HEAR', value: 'real update' })
          },
          release() {},
        },
        { HEAR: ({ value }) => void heard.push(value) },
      ),
    )
    await choose(h, 'B')
    const fake = { kind: 'reported', hold: update.hold, event: { type: 'HEAR', value: 'raw' } }
    const forged = { ...fake, operation: update.operation }
    h.input(fake)
    h.input(forged)
    invoke()
    h.input(forged)
    land()
    h.input(forged)
    report({ type: 'HEAR', value: 'real generation' })
    await h.stop()
    assert.deepEqual(heard, ['real update', 'real generation'])
    assert.equal(defects.length, 4)
    for (const message of defects) assert.match(message, /report/)
  })

  test(name + ': a failed acquisition loses report authority before error capture or acknowledgement', async (t) => {
    const heard = []
    let report,
      land,
      retired = 0
    const h = make(kernel, t, {
      calls(_kind, _id, job, landed) {
        const receipt = job()
        land = () => acknowledge(receipt, landed)
      },
    })
    h.start(
      's',
      changing(
        {
          acquire(_, scope) {
            report = (value) => scope.report({ type: 'HEAR', value })
            scope.retiring.addEventListener('abort', () => {
              retired++
              report('aborting')
            })
            report('started')
            throw Object.defineProperty(Error('failed'), 'code', {
              get() {
                report('capturing')
                return 'ordinary'
              },
            })
          },
          failed() {},
          release() {},
        },
        { HEAR: ({ value }) => void heard.push(value) },
      ),
    )
    report('waiting')
    land()
    report('late')
    await h.stop()
    assert.deepEqual(heard, ['started'])
    assert.equal(retired, 1)
  })

  // holds: held.confirmed-handoff
  for (const phase of ['acquire', 'update', 'release']) {
    test(name + ': ' + phase + ' cleanup failure is never lost when the landing cannot publish', async (t) => {
      for (const end of [
        'publish',
        'drop',
        'loss',
        'aborted',
        'unknown',
        'close before receipt',
        'bad receipt',
        'late rejection',
      ]) {
        const gate = delayed()
        const { store } = sim({ clock, later() {} })
        const held = end === 'publish' || end === 'drop' || end === 'loss'
        const late = end === 'late rejection' ? Promise.withResolvers() : undefined
        const defects = []
        let land
        const h = make(kernel, t, {
          store: held ? gate.store : store,
          outside: { defect: ({ message }) => defects.push(message) },
          calls(kind, _id, job, landed) {
            const receipt = job()
            if (kind === phase) land = () => acknowledge(end === 'bad receipt' ? Symbol() : receipt, landed)
            else acknowledge(receipt, landed)
          },
        })
        const error = Error('cleanup failed in ' + phase)
        if (phase !== 'release') error.code = 'HOLD_RELEASE_UNCONFIRMED'
        const fail = (kind) => {
          if (kind !== phase) return
          if (late) return late.promise
          throw error
        }
        h.start(
          's',
          changing({
            acquire: () => fail('acquire'),
            ...(phase === 'update' && { update: () => fail('update') }),
            release: () => fail('release'),
          }),
        )
        if (held) {
          gate.publish()
          gate.publish()
        }
        if (phase !== 'acquire') {
          const edit = choose(h, 'B')
          if (held) gate.publish()
          await edit
        }
        if (end === 'aborted' || end === 'unknown') store.failNext({ kind: end, why: 'interrupted' })
        if (end === 'close before receipt' || late) h.close('closed')
        if (late) late.reject(error)
        else {
          land()
          land()
        }
        if (held) assert.deepEqual(defects, [], end)
        if (end === 'loss') gate.lose()
        if (end === 'publish') {
          gate.publish()
          gate.publish()
        }
        h.close('closed')
        await h.settled()
        assert.equal(defects.filter((message) => message.includes('cleanup failed in ' + phase)).length, 1, end)
      }
    })
  }

  test(name + ': an acquire publication cannot clear a new release failure in the same batch', async (t) => {
    const gate = delayed()
    const defects = []
    const h = make(kernel, t, {
      store: gate.store,
      calls: (_kind, _id, job, landed) => acknowledge(job(), landed),
      outside: { defect: ({ message }) => defects.push(message) },
    })
    h.start(
      's',
      define({
        data: { selected: 'A' },
        initial: 'active',
        holds: {
          first: {
            from: ['selected'],
            args: (data) => data.selected,
            acquire() {
              throw Object.assign(Error('first uncertain'), { code: 'HOLD_RELEASE_UNCONFIRMED' })
            },
            failed() {},
            release() {},
          },
        },
        states: {
          active: {
            holds: {
              second: {
                acquire() {},
                acquired: () => ({ at: 'done' }),
                release() {
                  throw Error('second cleanup failed')
                },
              },
            },
          },
          done: {},
        },
      }),
    )
    gate.publish()
    gate.publish()
    assert.deepEqual(defects, [])
    h.close('lost the release landing')
    await h.settled()
    assert.equal(defects.length, 1)
    assert.match(defects[0], /second cleanup failed/)
  })

  test(name + ': keeping expired update reports does not pin the released handle', async (t) => {
    const reports = []
    let ref
    const h = make(kernel, t)
    h.start(
      's',
      changing({
        acquire() {
          const handle = {}
          ref = new WeakRef(handle)
          return handle
        },
        update(_, _value, { report }) {
          reports.push(report)
        },
        release() {},
      }),
    )
    await h.settled()
    await choose(h, 'B')
    await h.settled()
    await h.stop()
    await h.settled()
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    for (let i = 0; i < 8; i++) {
      await turn()
      gc()
      if (!ref.deref()) break
    }
    assert.equal(ref.deref(), undefined)
    assert.equal(reports.length, 1)
    reports[0]({ type: 'LATE' })
    assert.deepEqual(h.faults, [])
  })

  // holds: held.serial-updates
  test(name + ': inert scheduler callbacks retain no controllers or retired handles', async (t) => {
    const retained = [],
      refs = []
    const h = make(kernel, t, {
      calls(_kind, _id, job, landed) {
        retained.push(() => acknowledge(job(), landed))
        acknowledge(job(), landed)
      },
    })
    h.start(
      's',
      changing({
        acquire(_, { retiring, signal }) {
          const handle = { cancel() {} }
          refs.push(new WeakRef(handle), new WeakRef(retiring), new WeakRef(signal))
          return handle
        },
        update(handle, _value, { signal }) {
          signal.addEventListener('abort', () => handle.cancel())
          refs.push(new WeakRef(signal))
        },
        release() {},
      }),
    )
    for (let i = 0; i < 12; i++) await choose(h, String(i))
    await h.stop()
    await h.settled()
    assert.equal(refs.length, 15)
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    for (let i = 0; i < 8; i++) {
      await turn()
      gc()
      if (refs.every((ref) => ref.deref() === undefined)) break
    }
    assert.equal(refs.filter((ref) => ref.deref() !== undefined).length, 0)
    for (const late of retained) late()
    assert.equal(h.idle(), true)
    assert.deepEqual(h.faults, [])
  })

  // holds: held.operation-owner
  for (const target of ['acquire', 'update']) {
    test(name + ': a scheduler fault before ' + target + ' entry fails only the current target', async (t) => {
      const seen = []
      let late
      const h = make(kernel, t, {
        calls(kind, _id, job, landed) {
          if (kind !== target || late) return acknowledge(job(), landed)
          late = () => acknowledge(job(), landed)
          throw Error('dispatch failed')
        },
      })
      h.start(
        's',
        changing({
          acquire(value, { retiring }) {
            seen.push('acquire ' + value)
            retiring.addEventListener('abort', () => seen.push('retiring'))
          },
          update: (_, value) => void seen.push('update ' + value),
          failed: () => void seen.push('unexpected adapter error'),
          release: () => void seen.push('release'),
        }),
      )
      if (target === 'update') await choose(h, 'B')
      late()
      await h.settled()
      const expected = target === 'update' ? ['acquire A'] : []
      assert.deepEqual(seen, expected)
      await choose(h, 'C')
      await h.settled()
      await h.stop()
      assert.deepEqual(seen, [...expected, target + ' C', 'retiring', 'release'])
      assert.equal(h.faults.length, 1)
    })
  }

  // holds: held.confirmed-handoff
  for (const operation of ['acquire', 'update', 'release']) {
    test(name + ': unknown commit on ' + operation + ' landing transfers only physical cleanup', async (t) => {
      const { store } = sim({ clock, later() {} })
      const seen = []
      let late
      const h = make(kernel, t, {
        store,
        calls(kind, _id, job, landed) {
          const value = job()
          if (kind !== operation) return acknowledge(value, landed)
          late = () => acknowledge(value, landed)
        },
      })
      h.start(
        's',
        changing({
          acquire: (value) => void seen.push('acquire ' + value),
          ...(operation === 'update' && { update: (_, value) => void seen.push('update ' + value) }),
          release: () => void seen.push('release'),
        }),
      )
      if (operation !== 'acquire') await choose(h, 'B')
      store.failNext({ kind: 'unknown', why: 'lost reply' })
      late()
      late()
      await h.settled()
      assert.equal(h.closed(), true)
      assert.deepEqual(seen, ['acquire A', ...(operation === 'update' ? ['update B'] : []), 'release'])
    })
  }

  // holds: held.serial-updates
  for (const mode of ['queued acquire', 'running acquire', 'awaiting update receipt', 'awaiting replacement release']) {
    test(name + ': A to B to A during ' + mode + ' joins exactly the invoked calls', async (t) => {
      const seen = []
      let resume, generation, running
      const h = make(kernel, t, {
        calls(kind, _id, job, landed) {
          if (resume || !mode.includes(kind)) return acknowledge(job(), landed)
          if (mode === 'queued acquire') resume = () => acknowledge(job(), landed)
          else {
            const receipt = job()
            resume = () => acknowledge(receipt, landed)
          }
        },
      })
      h.start(
        's',
        changing({
          acquire(value, scope) {
            seen.push('acquire ' + value)
            generation = scope.retiring
            return value
          },
          acquired: () => void seen.push('acquired'),
          ...(!mode.includes('replacement') && {
            update(_, value, scope) {
              seen.push('update ' + value)
              running = scope.signal
            },
          }),
          release: (value) => void seen.push('release ' + value),
        }),
      )
      await choose(h, 'B')
      await choose(h, 'A')
      if (mode === 'queued acquire') {
        // The first A skipped at B's publication. B's acquisition and the
        // update back to A can both finish before the scheduler returns.
        assert.deepEqual(seen, ['acquire B', 'acquired', 'update A'])
      } else if (mode === 'running acquire') assert.deepEqual(seen, ['acquire A'])
      else if (mode === 'awaiting update receipt') {
        assert.equal(running.aborted, true)
        assert.deepEqual(seen, ['acquire A', 'acquired', 'update B'])
      } else assert.deepEqual(seen, ['acquire A', 'acquired', 'release A'])
      assert.equal(generation.aborted, mode.includes('replacement'))
      resume()
      resume()
      await h.settled()
      await h.stop()
      const expected = {
        'queued acquire': ['acquire B', 'acquired', 'update A', 'release B'],
        'running acquire': ['acquire A', 'acquired', 'release A'],
        'awaiting update receipt': ['acquire A', 'acquired', 'update B', 'update A', 'release A'],
        'awaiting replacement release': ['acquire A', 'acquired', 'release A', 'acquire A', 'acquired', 'release A'],
      }
      assert.deepEqual(seen, expected[mode])
      assert.deepEqual(h.faults, [])
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.confirmed-handoff
  for (const mode of ['throw', 'reject']) {
    test(name + ': capture a setup ' + mode + ' once before the scheduler receives its receipt', async (t) => {
      let code = 'HOLD_RELEASE_UNCONFIRMED',
        reads = 0,
        acknowledgeLater
      const calls = [],
        failures = []
      const error = Object.defineProperty(Error('uncertain teardown'), 'code', {
        get() {
          reads++
          return code
        },
      })
      const h = make(kernel, t, {
        calls(kind, _id, job, landed) {
          const receipt = job()
          if (kind !== 'acquire' || acknowledgeLater) return acknowledge(receipt, landed)
          acknowledgeLater = async () => {
            const value = await receipt
            code = 'ordinary failure'
            error.message = 'modified'
            acknowledge(value, landed)
            acknowledge(value, landed)
          }
        },
      })
      h.start(
        's',
        changing({
          acquire(value) {
            calls.push(value)
            if (value !== 'A') return
            if (mode === 'reject') return Promise.reject(error)
            throw error
          },
          failed: (failure) => void failures.push([failure.message, failure.error.code]),
          release: () => void calls.push('release'),
        }),
      )
      await acknowledgeLater()
      await choose(h, 'B')
      await h.settled()
      await h.stop()
      assert.deepEqual(calls, ['A'])
      assert.equal(reads, 1)
      assert.deepEqual(failures, [['uncertain teardown', 'HOLD_RELEASE_UNCONFIRMED']])
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const phase of ['acquire', 'update'])
    for (const kind of ['plain', 'Error', 'Error prototype']) {
      // holds: held.confirmed-handoff
      test(name + ': ' + phase + ' saves cleanup code before inspecting the ' + kind, async (t) => {
        const code = 'HOLD_RELEASE_UNCONFIRMED'
        const cause = Object.assign(kind === 'plain' ? {} : Error('cleanup failed'), { code })
        let reads = 0
        const calls = [],
          failures = []
        const thrown = new Proxy(cause, {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'code') reads++
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
          getPrototypeOf(target) {
            if (kind !== 'Error prototype') delete target.code
            return Reflect.getPrototypeOf(target)
          },
        })
        if (kind === 'Error prototype')
          Object.setPrototypeOf(
            cause,
            new Proxy(Error.prototype, {
              getOwnPropertyDescriptor(target, key) {
                delete cause.code
                return Reflect.getOwnPropertyDescriptor(target, key)
              },
            }),
          )
        const h = make(kernel, t)
        h.start(
          's',
          changing({
            acquire(value) {
              calls.push(value)
              if (phase === 'acquire' && value === 'A') throw thrown
            },
            update(_, value) {
              calls.push(value)
              throw thrown
            },
            release: () => void calls.push('release'),
            failed: (f) => void failures.push(f.error.code),
          }),
        )
        await h.settled()
        for (const value of ['B', 'C']) {
          await choose(h, value)
          await h.settled()
        }
        await h.stop()
        assert.deepEqual(calls, phase === 'acquire' ? ['A'] : ['A', 'B', 'release'])
        assert.deepEqual(failures, [code])
        assert.equal(reads, 1)
      })
    }

  for (const keep of ['acquire', 'acquire listener', 'update listener', 'short listener'])
    // holds: held.reports-while-held
    test(name + ': expired reports detach from the ' + keep, async (t) => {
      const reports = [],
        weak = []
      let releases = 0
      const h = make(kernel, t)
      const hold = {
        acquire(_, { report, signal, retiring }) {
          const handle = { cancel() {} }
          weak.push(new WeakRef(handle), new WeakRef(signal))
          if (retiring) weak.push(new WeakRef(retiring))
          if (keep !== 'update listener') reports.push(report)
          if (keep.endsWith('listener')) signal.addEventListener('abort', () => handle.cancel())
          if (keep === 'short listener')
            return () => {
              handle.cancel()
              releases++
            }
          return handle
        },
        update(handle, _, { signal, report }) {
          weak.push(new WeakRef(signal))
          signal.addEventListener('abort', () => handle.cancel())
          if (keep === 'update listener') reports.push(report)
        },
        release() {
          releases++
        },
      }
      for (const asyncResult of [false, true]) {
        const acquire = asyncResult ? async (...args) => hold.acquire(...args) : hold.acquire
        h.start(
          's',
          keep === 'short listener'
            ? state()({ holds: (short) => ({ item: short(acquire) }) })
            : changing({ ...hold, acquire }),
        )
        await h.settled()
        if (keep === 'update listener') await choose(h, 'B')
        await h.settled()
        await h.stop('s')
        await h.settled()
      }
      assert.equal(releases, 2)
      assert.equal(reports.length, 2)
      setFlagsFromString('--expose-gc')
      const gc = runInNewContext('gc')
      for (let i = 0; i < 8; i++) {
        await turn()
        gc()
        if (weak.every((ref) => !ref.deref())) break
      }
      assert.equal(weak.filter((ref) => ref.deref()).length, 0)
      for (const report of reports) report({ type: 'LATE' })
      assert.deepEqual(h.faults, [])
    })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.released-in-order
  for (const first of ['inner', 'outer', 'neither', 'superseded', 'replaced']) {
    test(name + ': emergency close keeps published release order, ' + first, async (t) => {
      const a = Promise.withResolvers(),
        b = Promise.withResolvers(),
        releasing = Promise.withResolvers()
      const active = [],
        released = [],
        retired = []
      const item = (key, work) => ({
        from: ['selected'],
        args: (d) => (first === 'replaced' && key === 'B' && d.selected === 0 ? 1 : d.selected),
        acquire(value) {
          if (first === 'replaced' && key === 'A' && value === 0) throw Error('retry on the next target')
        },
        failed() {},
        update() {
          active.push(key)
          return work.promise
        },
        release() {
          released.push(key)
          if (key === 'A') return releasing.promise
        },
      })
      const h = make(kernel, t)
      // Entry puts B and C before A in the host table. Exit goes from the inside out.
      h.start(
        's',
        state()({
          data: { selected: 0 },
          initial: 'inner',
          states: { inner: { holds: { a: item('A', a) } } },
          holds: (hold) => ({
            b: hold(item('B', b)),
            c: hold((_, { signal }) => {
              signal.addEventListener('abort', () => retired.push('C'))
              return () => void released.push('C')
            }),
          }),
          on: { SET: ({ value }) => ({ data: { selected: value } }) },
        }),
      )
      h.start(
        'independent',
        define({
          holds: {
            other: {
              acquire() {},
              release() {
                released.push('D')
              },
            },
          },
        }),
      )
      await h.settled()
      await choose(h, 1)
      // A's successful retry now has a different generation id from its slot.
      if (first === 'replaced') await h.settled()
      if (first === 'superseded' || first === 'replaced') await choose(h, 2)
      assert.deepEqual(active.sort(), ['A', 'B'])
      const stopped = h.stop()
      assert.deepEqual(retired, ['C'])
      if (first === 'inner') a.resolve()
      if (first === 'outer') b.resolve()
      await turn()
      h.close('take over')
      const before = [...released]
      b.resolve()
      await turn()
      const second = [...released]
      a.resolve()
      await turn()
      const all = [...released]
      releasing.resolve()
      await Promise.all([stopped, h.settled()])
      const prefix = first === 'inner' ? ['D', 'A'] : ['D']
      assert.deepEqual(before, prefix)
      assert.deepEqual(second, first === 'inner' ? ['D', 'A', 'B', 'C'] : ['D'])
      assert.deepEqual(all, ['D', 'A', 'B', 'C'])
      assert.deepEqual(released, all)
      assert.deepEqual(h.faults, [])
    })
  }
  for (const ending of ['close', 'loss'])
    for (const phase of ['unpublished exit', 'published exit', 'unpublished update landing']) {
      test(name + ': ' + ending + ' respects release dependencies with ' + phase, async (t) => {
        const publish = phase !== 'unpublished exit'
        const gate = delayed(),
          pending = Promise.withResolvers()
        const released = []
        const h = make(kernel, t, { store: gate.store })
        h.start(
          's',
          define({
            data: { selected: 0 },
            holds: {
              first: {
                from: ['selected'],
                args: (d) => d.selected,
                acquire() {},
                update: () => pending.promise,
                release: () => void released.push('first'),
              },
              next: { acquire() {}, release: () => void released.push('next') },
            },
            on: { SET: () => ({ data: { selected: 1 } }) },
          }),
        )
        gate.publish()
        await turn()
        gate.publish()
        await h.settled()
        const edit = choose(h, 1)
        gate.publish()
        await edit
        const stopped = h.stop()
        if (publish) gate.publish()
        if (phase === 'unpublished update landing') {
          pending.resolve()
          await turn()
          assert.deepEqual(released, [])
        }
        if (ending === 'close') h.close('take over')
        else gate.lose()
        const before = [...released]
        pending.resolve()
        await Promise.all([stopped, h.settled()])
        assert.deepEqual(before, phase === 'unpublished update landing' ? ['first', 'next'] : publish ? [] : ['next'])
        assert.deepEqual(released, publish ? ['first', 'next'] : ['next', 'first'])
        assert.deepEqual(h.faults, [])
      })
    }
}
