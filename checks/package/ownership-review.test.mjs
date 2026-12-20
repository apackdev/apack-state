import { test } from 'node:test'
import assert from 'node:assert/strict'
import { state, answered, prepared, defineNet, system } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { manualClock } from '../../package/testing.ts'

async function countVisits(target, run) {
  let visits = 0
  const keys = Reflect.ownKeys
  Reflect.ownKeys = (o) => {
    if (target.has(o)) visits++
    return keys(o)
  }
  try {
    await run()
  } finally {
    Reflect.ownKeys = keys
  }
  return visits
}
for (const kind of ['function', 'cycle'])
  test('define stops on first invalid data field, ' + kind, () => {
    let visits = 0
    const loop = {}
    loop.self = loop
    const first = kind === 'cycle' ? loop : () => 0
    const later = new Proxy(
      {},
      {
        ownKeys() {
          visits++
          throw Error('visited later')
        },
      },
    )
    assert.throws(() => state()({ data: { first, later } }), /first/)
    assert.equal(visits, 0)
  })

for (const [name, make] of Object.entries({ core: system, reference: runtime(reference) })) {
  const check = (label, run) =>
    test(name + ' / ' + label, async (t) => {
      const create = (options = {}) => {
        const sys = make({ clock: manualClock(), ...options })
        t.after(() => sys.close())
        return sys
      }
      await run(create, t)
    })

  for (const [how, wrap] of Object.entries({
    exact: (v) => v,
    spread: (v) => ({ ...v }),
    proxy: (v) => new Proxy(v, {}),
  }))
    check('control results / ' + how, async (create) => {
      const sys = create()
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          answers: (answer) => ({
            A: () => wrap(answered(7, { data: { n: 1 } })),
            B: answer({ prepare: () => wrap(prepared(12, { data: { n: 2 } })), work: (x) => x }),
          }),
        }),
      )
      const got = []
      for (const k of ['A', 'B']) got.push([(await sys.ask(h, k)).value, sys.read(h).data.n])
      assert.deepEqual(got, [
        [7, 1],
        [12, 2],
      ])
    })

  for (const phase of ['ONE', 'PREPARE', 'DONE'])
    check('a draft cannot catch a refused name and commit / ' + phase, async (create) => {
      const defects = []
      let started = 0
      let rethrow = false
      const sys = create({ onDefect: (d) => defects.push(d.message) })
      const define = defineNet({
        resolve(name) {
          if (name === 'first' || name === 'second') throw Error('missing ' + name)
          return name
        },
      }).state()
      const change = ({ tell }) => ({
        data(d) {
          d.n++
          for (const name of ['first', 'second']) {
            try {
              tell(name, { type: 'X' })
            } catch (error) {
              // The first failure counts even when the second escapes.
              if (rethrow && name === 'second') throw error
            }
          }
        },
      })
      const h = sys.start(
        's',
        define({
          data: { n: 0 },
          answers: (answer) => ({
            ONE: (_, ctx) => answered(7, change(ctx)),
            PREPARE: answer({ prepare: (_, ctx) => prepared(7, change(ctx)), work: () => ++started }),
            DONE: answer({ work: () => 7, done: (o, ctx) => answered(o.value, change(ctx)) }),
          }),
        }),
      )
      for (rethrow of [false, true]) {
        const result = await sys.ask(h, phase)
        assert.deepEqual([result.failure?.kind, sys.read(h).data.n, started, defects.length], ['failed', 0, 0, 1])
        assert.match(defects.pop(), /missing first/)
      }
    })

  check('captured controls returned from arguments, work and stored data', async (create) => {
    const sys = create()
    const saved = () => answered(7, { data: { n: 1 } })
    const plan = () => prepared(12, { data: { n: 2 } })
    const h = sys.start(
      's',
      state()({
        data: { n: 0, saved: saved(), plan: plan() },
        answers: (answer) => ({
          ARG: (args) => args,
          PREPARE_ARG: answer({ prepare: (args) => args, work: (n) => n }),
          WORK: answer({ work: saved, done: (o) => o.value }),
          PREPARE_DATA: answer({ prepare: (_, { data }) => data.plan, work: (n) => n }),
          DATA: (_, { data }) => data.saved,
          PAYLOAD: (_, { data }) => answered(data.plan),
        }),
      }),
    )
    const { saved: held, plan: input } = sys.read(h).data
    const results = []
    const visits = await countVisits(new Set([held, input]), async () => {
      for (const [name, args] of [['ARG', saved()], ['PREPARE_ARG', plan()], ['WORK'], ['PREPARE_DATA'], ['DATA']]) {
        const result = await sys.ask(h, name, args)
        results.push([result.value, sys.read(h).data.n])
      }
      assert.equal((await sys.ask(h, 'PAYLOAD')).value, input)
    })
    assert.deepEqual(results, [
      [7, 1],
      [12, 2],
      [7, 1],
      [12, 2],
      [7, 1],
    ])
    assert.equal(visits, 0, 'decoding owned controls must not enumerate the result')
  })

  for (const then of ['method', 'getter', 'data'])
    check('then on a tagged control / ' + then, async (create) => {
      const sys = create({ onDefect() {} })
      let reads = 0,
        edits = 0,
        starts = 0
      const change = {
        data(d) {
          edits++
          d.n++
        },
      }
      const wrap = (control) =>
        Object.defineProperty(
          { ...control },
          // oxlint-disable-next-line unicorn/no-thenable -- exercise tagged synchronous results
          'then',
          then === 'getter'
            ? {
                get() {
                  reads++
                },
              }
            : { value: then === 'method' ? () => reads++ : 42 },
        )
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          answers: (answer) => ({
            ONE: () => wrap(answered(7, change)),
            PREPARE: answer({ prepare: () => wrap(prepared(7, change)), work: () => ++starts }),
            DONE: answer({ work: () => 7, done: (o) => wrap(answered(o.value, change)) }),
          }),
        }),
      )
      const replies = []
      for (const k of ['ONE', 'PREPARE', 'DONE']) replies.push((await sys.ask(h, k)).ok)
      const good = then === 'data'
      assert.deepEqual(replies, [good, good, good])
      assert.deepEqual([reads, edits, starts, sys.read(h).data.n], good ? [0, 3, 1, 3] : [0, 0, 0, 0])
    })

  check('refusal through transparent wrapper', async (create) => {
    const sys = create()
    const h = sys.start('s', state()({ answers: { A: (_, { refuse }) => new Proxy(refuse('denied', 'no'), {}) } }))
    assert.equal((await sys.ask(h, 'A')).failure?.kind, 'denied')
  })

  check('spread and wrapped controls keep executable edits and declared refusals', async (create) => {
    const sys = create()
    const edit = {
      data: (d) => {
        d.n++
      },
    }
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: (answer) => ({
          A: () => ({ ...answered(7, edit) }),
          B: answer({
            prepare: () =>
              new Proxy(prepared(12, edit), {
                get() {
                  throw Error('no get')
                },
              }),
            work: (n) => n,
            done: (o) => ({ ...answered(o.value, edit) }),
          }),
          NO: (_, { refuse }) => ({ ...answered(new Proxy(refuse('denied', 'no'), {}), edit) }),
          THROW: (_, { refuse }) => {
            throw new Proxy(refuse('denied', 'no'), {})
          },
        }),
      }),
    )
    assert.equal((await sys.ask(h, 'A')).value, 7)
    assert.equal((await sys.ask(h, 'B')).value, 12)
    assert.equal((await sys.ask(h, 'NO')).failure.kind, 'denied')
    assert.equal((await sys.ask(h, 'THROW')).failure.kind, 'denied')
    assert.equal(sys.read(h).data.n, 4)
  })

  check('a malformed envelope cannot run a getter or apply a change', async (create) => {
    let reads = 0
    const example = answered(1, { data: { n: 1 } })
    const bad = (field) =>
      Object.defineProperty({ ...example }, field, {
        get() {
          reads++
          return undefined
        },
      })
    const sys = create({ onDefect() {} })
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          A: () => bad('answer'),
          B: () => bad('next'),
          C: () => bad(Symbol.for('@apackdev/state/answered')),
          D: () => ({ ...example, ...prepared(12) }),
          E: () => {
            const { answer, ...rest } = example
            void answer
            return rest
          },
          F: () => ({ ...prepared(12), [Symbol.for('@apackdev/state/prepared')]: false }),
        },
      }),
    )
    for (const k of ['A', 'B', 'C', 'D', 'E', 'F']) assert.equal((await sys.ask(h, k)).failure?.kind, 'failed', k)
    assert.equal(sys.read(h).data.n, 0)
    assert.equal(reads, 0)
  })

  check('result inspection runs with a closed scope, and an executable change can still use it', async (create) => {
    const calls = []
    const sys = create()
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          A: (_, { refuse }) =>
            new Proxy(
              { n: 1 },
              {
                ownKeys(target) {
                  try {
                    refuse('denied', 'no')
                    calls.push('live')
                  } catch {
                    calls.push('closed')
                  }
                  return Reflect.ownKeys(target)
                },
              },
            ),
          B: (_, { refuse }) => ({
            ...answered(5, {
              data: (d) => {
                calls.push(refuse('edited', 'ok').kind)
                d.n++
              },
            }),
          }),
        },
      }),
    )
    assert.deepEqual((await sys.ask(h, 'A')).value, { n: 1 })
    assert.equal((await sys.ask(h, 'B')).value, 5)
    assert.deepEqual(calls, ['closed', 'edited'])
    assert.equal(sys.read(h).data.n, 1)
  })

  check('reusing a definition keeps ordinary answers and applies an edit once', async (create) => {
    const sys = create()
    const first = state()({
      data: { n: 0 },
      answers: {
        A: () => ({ a: 1 }),
        B: () =>
          answered(7, {
            data: (d) => {
              d.n++
            },
          }),
      },
    })
    const h = sys.start('s', state()({ ...first }))
    assert.deepEqual((await sys.ask(h, 'A')).value, { a: 1 })
    assert.equal((await sys.ask(h, 'B')).value, 7)
    assert.equal(sys.read(h).data.n, 1)
  })

  for (const thrown of [true, false])
    check('wrapped refusal reads the tag once, thrown=' + thrown, async (create) => {
      const sys = create({ onDefect() {} })
      let reads = 0
      const h = sys.start(
        's',
        state()({
          answers: {
            A: (_, { refuse }) => {
              const r = new Proxy(refuse('denied', 'no'), {
                getOwnPropertyDescriptor(t, k) {
                  if (typeof k === 'symbol' && ++reads > 1) throw Error('twice')
                  return Reflect.getOwnPropertyDescriptor(t, k)
                },
              })
              if (thrown) throw r
              return r
            },
          },
        }),
      )
      assert.equal((await sys.ask(h, 'A')).failure?.kind, 'denied')
      assert.equal(reads, 1)
    })

  check('a trap on a wrapped change cannot raise through a saved scope', async (create) => {
    const sys = create({ onDefect() {} })
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { UP: () => ({ data: { n: 42 } }) },
        answers: {
          A: (_, ctx) => ({
            ...answered(
              7,
              new Proxy(
                { data: { n: 1 } },
                {
                  getOwnPropertyDescriptor(t, k) {
                    ctx.raise({ type: 'UP' })
                    return Reflect.getOwnPropertyDescriptor(t, k)
                  },
                },
              ),
            ),
          }),
        },
      }),
    )
    assert.equal((await sys.ask(h, 'A')).failure?.kind, 'failed')
    assert.equal(sys.read(h).data.n, 0)
  })

  for (const variant of ['local', 'detached', 'source first', 'detached first', 'nested'])
    check('default identity / ' + variant, async (create) => {
      const sys = create()
      const x = { n: 1 }
      const def = state()({
        data: { x, items: [x] },
        on: {
          RESET: () => ({ data: { x } }),
          REMOVE: ({ item }, { data }) => ({ data: { items: data.items.filter((i) => i !== item) } }),
        },
      })
      if (variant !== 'local') {
        const another = sys.start('t', state()({ on: { INSPECT: () => {} } }))
        const see = (item) => sys.send(another, { type: 'INSPECT', item })
        if (variant === 'source first') await see(x)
        await see(variant === 'nested' ? def.data.items : def.data.x)
        if (variant === 'detached first') await see(x)
      }
      const h = sys.start('s', def)
      const before = sys.read(h).data.x
      assert.equal(sys.read(h).data.items[0], before)
      await sys.send(h, { type: 'RESET' })
      const after = sys.read(h).data.x
      await sys.send(h, { type: 'REMOVE', item: x })
      assert.deepEqual([after === before, sys.read(h).data.items.length], [true, 0])
    })

  check('distinct fields sharing a list scale with unique rows', async (create) => {
    const xs = Array.from({ length: 1000 }, (_, id) => ({ id }))
    const def = state()({ data: Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['f' + i, { xs }])) })
    const sys = create()
    let h
    const visits = await countVisits(new Set(def.data.f0.xs), () => {
      h = sys.start('s', def)
    })
    assert.equal(sys.read(h).data.f0.xs, sys.read(h).data.f19.xs)
    assert.ok(visits <= xs.length, visits + ' enumerations for ' + xs.length + ' distinct rows')
  })
}
