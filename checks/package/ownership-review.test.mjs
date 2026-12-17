import { test } from 'node:test'
import assert from 'node:assert/strict'
import { state, answered, prepared, system } from '../../package/index.ts'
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
        },
      }),
    )
    for (const k of ['A', 'B', 'C', 'D', 'E']) assert.equal((await sys.ask(h, k)).failure?.kind, 'failed', k)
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
