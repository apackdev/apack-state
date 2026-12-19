import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  function start(t, calls) {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), calls, onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    return { sys, defects }
  }

  test(`${name} / cleanup starts immediately if a scheduler starts work after stop`, async (t) => {
    let launch
    const { sys, defects } = start(t, (_kind, _id, job, land) => {
      launch = () =>
        job().then(
          (value) => land({ ok: true, value }),
          (error) => land({ ok: false, error }),
        )
    })
    const seen = []
    const h = sys.start(
      's',
      state()({
        run: {
          work(_, { signal, defer }) {
            seen.push(signal.aborted)
            return new Promise((resolve) => {
              defer(() => {
                seen.push('cleaned')
                resolve(42)
              })
            })
          },
        },
      }),
    )
    const stop = sys.stop(h)
    const launched = launch()
    assert.deepEqual(seen, [true, 'cleaned'])
    await launched
    await stop
    await sys.settled()
    assert.deepEqual(defects, [])
  })

  test(`${name} / a function whose first then check returned nothing is invalid work data`, async (t) => {
    const { sys, defects } = start(t)
    let reads = 0
    const value = new Proxy(() => {}, {
      get(target, key) {
        if (key === 'then' && ++reads > 1) return (resolve) => resolve('unexpected')
        return Reflect.get(target, key)
      },
    })
    const h = sys.start('s', state()({ answers: { GET: { work: () => value } } }))
    const reply = await sys.ask(h, 'GET')
    assert.equal(reads, 1)
    assert.equal(reply.ok, false)
    assert.match(reply.failure.message, /function/)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /function/)
  })

  for (const [caller, build] of Object.entries({ raw: define, typed: state() })) {
    test(`${name} / ${caller} work checks the value again after a direct call`, async (t) => {
      const { sys, defects } = start(t)
      const inner = state()({ run: { work: () => ({ n: 1 }) } })
      function work(input, ctx) {
        const value = inner.run.work(input, ctx)
        // oxlint-disable-next-line unicorn/no-thenable
        value.then = (resolve) => resolve('converted')
        return value
      }
      const h = sys.start('s', build({ answers: { GET: { work } } }))
      assert.deepEqual(await sys.ask(h, 'GET'), { ok: true, value: 'converted' })
      assert.deepEqual(defects, [])
    })

    test(`${name} / ${caller} work can catch a nested cleanup failure before a drop`, async (t) => {
      const { sys, defects } = start(t)
      const caught = []
      const fail = () => {
        throw Error('handled')
      }
      const inner = state()({ run: { work: (_, ctx) => (ctx.defer(fail), 42) } })
      function work(input, ctx) {
        try {
          inner.run.work(input, ctx)
        } catch (error) {
          caught.push(error.message)
        }
        return 42
      }
      const h = sys.start('s', build({ run: { work } }))
      await sys.stop(h)
      await sys.settled()
      assert.deepEqual([caught, defects], [['handled'], []])
    })

    test(`${name} / ${caller} work hears the nested rejection even when abort starts cleanup`, async (t) => {
      const { sys, defects } = start(t)
      const pending = Promise.withResolvers()
      const caught = []
      let late
      const inner = state()({
        run: {
          work(_, { defer }) {
            late = defer
            defer(async () => {
              throw Error('handled')
            })
            return pending.promise
          },
        },
      })
      async function work(input, ctx) {
        try {
          await inner.run.work(input, ctx)
        } catch (error) {
          caught.push(error.message)
        }
      }
      const h = sys.start('s', build({ run: { work } }))
      const stopped = sys.stop(h)
      pending.resolve(42)
      await stopped
      await sys.settled()
      assert.deepEqual([caught, defects], [['handled'], []])
      late(() => {
        throw Error('late')
      })
      assert.equal(defects.length, 1)
      assert.match(defects[0], /late/)
    })

    test(`${name} / ${caller} work and every direct call inspect once on the same signal`, async (t) => {
      const { sys, defects } = start(t)
      let reads = 0
      const value = new Proxy(
        { n: 1 },
        {
          get(target, key) {
            if (key === 'then') reads++
            return Reflect.get(target, key)
          },
        },
      )
      const inner = state()({ run: { work: () => value } })
      const reused = state()({ ...inner })
      const listeners = []
      function work(input, ctx) {
        listeners.push(getEventListeners(ctx.signal, 'abort').length)
        reused.run.work(input, ctx)
        const result = reused.run.work(input, { ...ctx })
        listeners.push(getEventListeners(ctx.signal, 'abort').length)
        return result
      }
      const h = sys.start('s', build({ answers: { GET: { work } } }))
      assert.deepEqual(await sys.ask(h, 'GET'), { ok: true, value: { n: 1 } })
      assert.deepEqual([reads, defects], [3, []])
      assert.equal(listeners[1], listeners[0], 'finished direct calls release their abort listeners')
    })
  }

  for (const kind of ['async cleanup', 'sync thenable cleanup', 'thenable work', 'injected scheduler', 'direct work']) {
    test(name + ' / one then observation survives ' + kind, async (t) => {
      const calls = (_kind, _id, job, land) => {
        job().then(
          (value) => land({ ok: true, value }),
          (error) => land({ ok: false, error }),
        )
      }
      const { sys, defects } = start(t, kind === 'injected scheduler' ? calls : undefined)
      let reads = 0
      const result = new Proxy(
        { n: 1 },
        {
          get(target, key) {
            if (key === 'then' && ++reads > 1) return (resolve) => resolve('converted')
            return Reflect.get(target, key)
          },
        },
      )
      const resolved = (value) => ({
        // oxlint-disable-next-line unicorn/no-thenable -- test a synchronous thenable
        then: (resolve) => resolve(value),
      })
      const work = (_, { defer }) => {
        if (kind === 'thenable work') return resolved(result)
        defer(kind === 'async cleanup' ? async () => {} : () => resolved(undefined))
        return result
      }
      const inner = state()({ answers: { GET: { work } } })
      const rebuilt = state()({ ...inner })
      if (kind === 'direct work') {
        const read = (input, ctx) => rebuilt.answers.GET.work(input, ctx).then((value) => value.n)
        const h = sys.start('s', define({ answers: { GET: { work: read } } }))
        assert.deepEqual(await sys.ask(h, 'GET'), { ok: true, value: 1 })
      } else {
        const h = sys.start('s', rebuilt)
        assert.deepEqual(await sys.ask(h, 'GET'), { ok: true, value: { n: 1 } })
      }
      assert.equal(reads, 1)
      assert.deepEqual(defects, [])
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const kind of ['sync', 'async', 'after yield']) {
    test(name + ' / gone before dispatch still delivers cleanup failure to done, ' + kind, async (t) => {
      let launch
      const defects = [],
        seen = []
      const sys = runtime(kernel)({
        clock: manualClock(),
        onDefect: (d) => defects.push(d.message),
        calls(_, _id, job, land) {
          launch = () =>
            Promise.resolve()
              .then(job)
              .then(
                (value) => land({ ok: true, value }),
                (error) => land({ ok: false, error }),
              )
        },
      })
      t.after(() => sys.close())
      const fail = () => {
        throw Error('cleanup failed')
      }
      function work(_, { defer }) {
        if (kind === 'after yield')
          return Promise.resolve().then(() => {
            defer(fail)
            return 42
          })
        defer(kind === 'sync' ? fail : async () => fail())
        return 42
      }
      const h = sys.start(
        's',
        state()({
          answers: {
            GET: {
              work,
              done: (o) => {
                seen.push(o.failure?.message)
                return 42
              },
            },
          },
        }),
      )
      const req = sys.ask(h, 'GET')
      req.gone()
      await req
      await launch()
      await sys.settled()
      assert.deepEqual([seen, defects], [['cleanup failed'], []])
    })
  }
}
