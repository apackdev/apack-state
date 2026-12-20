import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { defineNet, state, answered, prepared } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  const setup = (t) => {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    return { sys, defects }
  }
  for (const phase of ['event', 'answer']) {
    const direct = (data, get) =>
      state()({
        data,
        on: {
          GO: (_, s) => ({
            data(d) {
              d.row = get(s)
            },
          }),
        },
        answers: {
          GO: (_, s) =>
            answered(1, {
              data(d) {
                d.row = get(s)
              },
            }),
        },
      })
    const go = (sys, h) => (phase === 'event' ? sys.send(h, { type: 'GO' }) : sys.ask(h, 'GO'))
    const call = (base, e, s) => (phase === 'event' ? base.on : base.answers).GO(e, s)
    for (const wrap of [false, true]) {
      test(name + ' / ' + phase + ' / fresh inspection after discarded change, stable raise=' + wrap, async (t) => {
        const { sys, defects } = setup(t)
        const data = { row: null },
          source = { n: 1 },
          noop = () => {}
        const base = direct(data, () => source)
        const handle = (e, s) => {
          const change = call(base, e, wrap ? { ...s, raise: noop } : s)
          if (source.n === 2) return change
          if (phase === 'answer') return 1
        }
        const h = sys.start('s', state()({ data, on: { GO: handle }, answers: { GO: handle } }))
        await go(sys, h)
        assert.equal(sys.read(h).data.row, null)
        source.n = 2
        await go(sys, h)
        assert.deepEqual(defects, [])
        assert.equal(sys.read(h).data.row.n, 2)
      })
      test(name + ' / ' + phase + ' / closed scope during inspection, forwarded raise=' + wrap, async (t) => {
        const { sys, defects } = setup(t)
        const data = { row: null, seen: false }
        const base = direct(
          data,
          (s) =>
            new Proxy(
              { n: 1 },
              {
                ownKeys(target) {
                  try {
                    s.raise({ type: 'HIT' })
                  } catch {}
                  return Reflect.ownKeys(target)
                },
              },
            ),
        )
        const handle = (e, s) => call(base, e, wrap ? { ...s, raise: (event) => s.raise(event) } : s)
        const h = sys.start(
          's',
          state()({
            data,
            on: { GO: handle },
            answers: { GO: handle },
            internal: { HIT: () => ({ data: { seen: true } }) },
          }),
        )
        await go(sys, h)
        assert.deepEqual(defects, [])
        assert.equal(sys.read(h).data.row.n, 1)
        assert.equal(sys.read(h).data.seen, false)
      })
    }
  }
  test(name + ' / settling an answer never asks the handler for its invocation key', async (t) => {
    const { sys, defects } = setup(t)
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          GO(_, scope) {
            Object.defineProperty(scope, 'raise', {
              get() {
                throw Error('scope read after return')
              },
            })
            return answered(1, {
              data(d) {
                d.n++
              },
            })
          },
        },
      }),
    )
    const outcome = await sys.ask(h, 'GO')
    assert.deepEqual([outcome, sys.read(h).data.n, defects], [{ ok: true, value: 1 }, 1, []])
  })

  for (const phase of ['answer', 'prepare', 'done']) {
    test(name + ' / ' + phase + ' never reopens scope.data after a direct call', async (t) => {
      const { sys, defects } = setup(t)
      const data = { n: 0 }
      let reads = 0
      const build = (fn) =>
        state()({ data, answers: (a) => ({ GO: phase === 'answer' ? fn : a({ [phase]: fn, work: () => 1 }) }) })
      const get = build((_, s) => {
        Object.defineProperty(s, 'data', {
          get() {
            reads++
            return data
          },
        })
        return (phase === 'prepare' ? prepared : answered)(1, {
          data(d) {
            d.n++
          },
        })
      }).answers.GO
      const h = sys.start(
        's',
        build((value, s) => (phase === 'answer' ? get : get[phase])(value, s)),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual([reply, sys.read(h).data.n, reads, defects], [{ ok: true, value: 1 }, 1, 0, []])
    })
  }

  test(name + ' / a name lookup during wrapped inspection cannot fail the handler', async (t) => {
    const { sys, defects } = setup(t)
    let attempts = 0
    const data = { n: 0 }
    const inner = defineNet({
      resolve(name) {
        if (name === 'missing') {
          attempts++
          throw Error('lookup during inspection')
        }
        return name
      },
    }).state()({
      data,
      on: {
        GO: (_, ctx) =>
          new Proxy(
            { data: { n: 1 } },
            {
              ownKeys(target) {
                try {
                  ctx.tell('missing', { type: 'BAD' })
                } catch {}
                return Reflect.ownKeys(target)
              },
            },
          ),
      },
    })
    const h = sys.start(
      's',
      state()({ data, on: { GO: (e, s) => inner.on.GO(e, { ...s, raise: (e) => s.raise(e) }) } }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual([attempts, sys.read(h).data.n, defects], [0, 1, []])
  })

  test(name + ' / nested systems restore the suspended invocation, even with a shared adapter', async (t) => {
    const { sys, defects } = setup(t)
    const other = setup(t)
    const data = { n: 0, seen: false }
    const internal = { HIT: () => ({ data: { seen: true } }) }
    const noop = () => {}
    const source = { n: 1 }
    const base = state()({
      data,
      on: {
        GO: () => ({
          data(d) {
            d.n = source
          },
        }),
      },
    })
    const inside = other.sys.start(
      'inside',
      state()({
        data,
        internal,
        on: {
          GO(e, s) {
            s.raise({ type: 'HIT' })
            return base.on.GO(e, { ...s, raise: noop })
          },
        },
      }),
    )
    let sent
    const outer = state()({
      data,
      on: {
        GO: (e, s) =>
          new Proxy(
            { data: { n: source } },
            {
              ownKeys(target) {
                source.n = 2
                sent = other.sys.send(inside, e)
                try {
                  s.raise({ type: 'HIT' })
                } catch {}
                return Reflect.ownKeys(target)
              },
            },
          ),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        internal,
        on: {
          GO(e, s) {
            base.on.GO(e, { ...s, raise: noop })
            const via = { ...s, raise: (event) => s.raise(event) }
            return outer.on.GO(e, via)
          },
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    await sent
    assert.deepEqual([defects, other.defects], [[], []])
    assert.deepEqual(other.sys.read(inside).data, { n: { n: 2 }, seen: true })
    // Both handovers observe the edit. Only the inner handler can raise.
    assert.deepEqual(sys.read(h).data, { n: { n: 2 }, seen: false })
  })
}

for (const phase of ['event', 'answer'])
  for (const withRaise of [true, false])
    test(phase + ' / standalone calls have fresh observations, raise=' + withRaise, () => {
      const data = { row: null }
      const source = { n: 1 }
      const edit = (d) => {
        d.row = source
      }
      const inner = state()({
        data,
        on: { GO: () => ({ data: edit }) },
        answers: { GO: () => answered(1, { data: edit }) },
      })
      const scope = withRaise ? { data, raise: () => {} } : { data }
      const call = () => (phase === 'event' ? inner.on.GO({ type: 'GO' }, scope) : inner.answers.GO({}, scope).next)
      const first = call()
      source.n = 2
      const second = call()
      assert.deepEqual([first.data.row.n, second.data.row.n], [1, 2])
    })
