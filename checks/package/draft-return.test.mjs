import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { define } from '../../contract/index.ts'
import { answered, prepared, state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

function handlerDef(shape, phase, run) {
  if (phase === 'event') return { ...shape, on: { GO: run } }
  return { ...shape, answers: { GO: phase === 'answer' ? run : { [phase]: run, work: () => 1 } } }
}

function handlerFrom(inner, phase) {
  return phase === 'event' ? inner.on.GO : phase === 'answer' ? inner.answers.GO : inner.answers.GO[phase]
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  function check(title, run) {
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run({ sys, defects })
    })
  }

  for (const phase of ['answer', 'prepare', 'done'])
    for (const via of ['installed', 'forwarded'])
      for (const path of ['root', 'row']) {
        check(['thrown refusal captures draft at throw', phase, via, path].join(' / '), async ({ sys, defects }) => {
          const shape = { data: { n: 0, row: { n: 0 } } }
          const inner = state()(
            handlerDef(shape, phase, (_, s) =>
              (phase === 'prepare' ? prepared : answered)(1, {
                data(d) {
                  d.n++
                  d.row.n++
                  throw s.refuse('denied', 'msg', { count: d.n, payload: path === 'root' ? d : d.row })
                },
              }),
            ),
          )
          const call = handlerFrom(inner, phase)
          const def = via === 'installed' ? inner : state()(handlerDef(shape, phase, (e, s) => call(e, s)))
          const h = sys.start('doc', def)
          const { failure } = await sys.ask(h, 'GO')
          assert.deepEqual(defects, [])
          assert.deepEqual(sys.read(h).data, { n: 0, row: { n: 0 } })
          assert.deepEqual([failure.kind, failure.count, failure.payload.n], ['denied', 1, 1])
        })
      }

  for (const invalid of ['map', 'cycle', 'getter']) {
    check('refuse invalid data in a thrown draft refusal / ' + invalid, async ({ sys, defects }) => {
      let reads = 0
      const h = sys.start(
        'doc',
        state()({
          data: { row: { n: 0 } },
          answers: {
            GO: (_, s) =>
              answered(1, {
                data(d) {
                  if (invalid === 'map') d.row.n = new Map()
                  if (invalid === 'cycle') d.row.n = d.row
                  if (invalid === 'getter')
                    Object.defineProperty(d.row, 'n', {
                      get() {
                        reads++
                        return 1
                      },
                    })
                  throw s.refuse('denied', 'msg', { payload: d.row })
                },
              }),
          },
        }),
      )
      const { failure } = await sys.ask(h, 'GO')
      assert.equal(reads, 0)
      assert.equal(sys.read(h).data.row.n, 0)
      assert.equal(failure.kind, 'failed')
      assert.equal(defects.length, 1)
      assert.match(defects[0], /refusal\.payload\.n/)
    })
  }

  for (const via of ['installed', 'forwarded'])
    for (const use of ['read', 'write', 'nested']) {
      check('edited alias / ' + via + ' / ' + use, async ({ sys, defects }) => {
        let saved
        const data = { row: { n: 0 }, alias: null, seen: 0 }
        const inner = state()({
          data,
          on: {
            INC: () => ({
              data(d) {
                d.row.n++
                saved = d.row
              },
            }),
          },
        })
        const parent = state()({
          data,
          on: {
            GO(e, s) {
              const { row } = inner.on.INC(e, s).data
              row.n = 42
              return {
                data(d) {
                  d.row = row
                  if (use === 'nested') d.alias = Object.freeze({ row: saved })
                  else {
                    d.alias = saved
                    if (use === 'write') d.alias.n++
                    d.seen = d.alias.n
                  }
                },
              }
            },
          },
        })
        const def = via === 'installed' ? parent : state()({ data, on: { GO: (e, s) => parent.on.GO(e, s) } })
        const h = sys.start('doc', def)
        await sys.send(h, { type: 'GO' })
        assert.deepEqual(defects, [])
        const { row, alias, seen } = sys.read(h).data
        assert.equal(row.n, use === 'write' ? 43 : 42)
        assert.equal(row, use === 'nested' ? alias.row : alias)
        if (use !== 'nested') assert.equal(seen, row.n)
      })
    }

  for (const phase of ['event', 'answer', 'prepare', 'done'])
    for (const via of ['typed', 'raw']) {
      check('forwarded move drops exited data / ' + phase + ' / ' + via, async ({ sys, defects }) => {
        const shape = { data: { n: 0 }, initial: 'a', states: { a: { data: { temp: 0 } }, b: {} } }
        const inner = state()(
          handlerDef(shape, phase, () => {
            const change = {
              data(d) {
                d.n++
                d.temp = 1
              },
              at: 'b',
            }
            return phase === 'event' ? change : phase === 'prepare' ? prepared(7, change) : answered(7, change)
          }),
        )
        const call = handlerFrom(inner, phase)
        const h = sys.start('doc', (via === 'typed' ? state() : define)(handlerDef(shape, phase, (e, s) => call(e, s))))
        if (phase === 'event') await sys.send(h, { type: 'GO' })
        else await sys.ask(h, 'GO')
        assert.deepEqual(defects, [])
        assert.deepEqual([sys.read(h).at, sys.read(h).data], ['b', { n: 1 }])
      })
    }

  check(
    'a rollback resolves touched descendants even through detached, frozen and shared rows',
    async ({ sys, defects }) => {
      let visits = 0
      const h = sys.start(
        'doc',
        state()({
          data: { row: { items: [{ n: 0 }] }, unused: null },
          answers: {
            GO: (_, s) =>
              answered(0, {
                data(d) {
                  const row = d.row
                  const item = row.items[0]
                  item.n++
                  Object.freeze(row.items)
                  d.row = null
                  d.unused = new Proxy(
                    {},
                    {
                      ownKeys() {
                        visits++
                        throw Error('unrelated')
                      },
                    },
                  )
                  throw s.refuse('denied', 'msg', { row, item })
                },
              }),
          },
        }),
      )
      const { failure } = await sys.ask(h, 'GO')
      assert.deepEqual(defects, [])
      assert.equal(visits, 0)
      assert.equal(sys.read(h).data.row.items[0].n, 0)
      assert.equal(failure.item.n, 1)
      assert.equal(failure.row.items[0], failure.item)
    },
  )

  for (const edit of ['cancel', 'replace', 'add', 'spread', 'update']) {
    check('a raw forward still validates the final move / ' + edit, async ({ sys, defects }) => {
      const shape = { data: { n: 0 }, initial: 'a', states: { a: { data: { temp: 0 } }, b: {} } }
      const inner = state()({
        ...shape,
        on: {
          GO: () => ({
            at: 'b',
            data(d) {
              d.temp = 1
              d.n++
            },
          }),
        },
      })
      const h = sys.start(
        'doc',
        define({
          ...shape,
          on: {
            GO(e, s) {
              const next = inner.on.GO(e, s)
              if (edit === 'cancel') next.at = undefined
              if (edit === 'replace') next.data = { n: 42, temp: 2 }
              if (edit === 'add') next.data.other = true
              if (edit === 'spread') next.data = { ...next.data }
              if (edit === 'update') next.data.n = 42
              return next
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      const { at, data } = sys.read(h)
      if (edit === 'cancel' || edit === 'update') {
        assert.deepEqual(defects, [])
        assert.deepEqual([at, data], edit === 'cancel' ? ['a', { n: 1, temp: 1 }] : ['b', { n: 42 }])
      } else {
        assert.equal(defects.length, 1)
        assert.match(defects[0], edit === 'add' ? /field other/ : /field temp/)
        assert.deepEqual([at, data], ['a', { n: 0, temp: 0 }])
      }
    })
  }
  for (const phase of ['event', 'answer', 'prepare', 'done']) {
    for (const via of ['installed', 'forwarded'])
      check('a move keeps fields declared by the outer state / ' + phase + ' / ' + via, async ({ sys, defects }) => {
        const shape = { data: { n: 0 }, initial: 'a', states: { a: { data: { temp: 0 } }, b: {} } }
        const inner = state()(
          handlerDef(shape, phase, () => {
            const change = {
              at: 'b',
              data(d) {
                d.n++
                d.extra++
                d.temp = 1
              },
            }
            return phase === 'event' ? change : phase === 'prepare' ? prepared(7, change) : answered(7, change)
          }),
        )
        const call = handlerFrom(inner, phase)
        const h = sys.start(
          'doc',
          define(
            handlerDef(
              { ...shape, data: { n: 0, extra: 0 } },
              phase,
              via === 'installed' ? call : (e, s) => call(e, s),
            ),
          ),
        )
        if (phase === 'event') await sys.send(h, { type: 'GO' })
        else await sys.ask(h, 'GO')
        assert.deepEqual(defects, [])
        assert.deepEqual([sys.read(h).at, sys.read(h).data], ['b', { n: 1, extra: 1 }])
      })
  }

  for (const rollback of [true, false]) {
    check('reordering a row survives draft finalization / rollback=' + rollback, async ({ sys, defects }) => {
      const h = sys.start(
        'doc',
        state()({
          data: { row: { a: 1, b: 2 } },
          answers: {
            GO: (_, s) =>
              answered(1, {
                data(d) {
                  delete d.row.a
                  d.row.a = 1
                  if (rollback) throw s.refuse('denied', 'msg', { row: d.row })
                },
              }),
          },
        }),
      )
      const result = await sys.ask(h, 'GO')
      assert.deepEqual(defects, [])
      const { row } = sys.read(h).data
      assert.equal(result.ok, !rollback)
      assert.deepEqual(Object.keys(rollback ? result.failure.row : row), ['b', 'a'])
      if (rollback) assert.deepEqual(Object.keys(row), ['a', 'b'])
    })
  }
  for (const via of ['original', 'copy']) {
    check('the raw destination also decides fields after an intermediate spread / ' + via, async ({ sys, defects }) => {
      const shape = { data: { n: 0 }, initial: 'a', states: { a: { data: { temp: 0 } }, b: {} } }
      const inner = state()({
        ...shape,
        on: {
          GO: () => ({
            at: 'b',
            data(d) {
              d.n++
              d.extra++
              d.temp = 1
            },
          }),
        },
      })
      let original
      const middle = state()({
        ...shape,
        on: {
          GO(e, s) {
            original = { ...inner.on.GO(e, s) }
            return original
          },
        },
      })
      const h = sys.start(
        'doc',
        define({
          ...shape,
          data: { n: 0, extra: 0 },
          on: {
            GO(e, s) {
              const result = middle.on.GO(e, s)
              return via === 'copy' ? result : original
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      assert.deepEqual(defects, [])
      assert.deepEqual([sys.read(h).at, sys.read(h).data], ['b', { n: 1, extra: 1 }])
    })
  }
  check('a typed move can reuse an earlier finished patch', async ({ sys, defects }) => {
    const shape = { data: { n: 0 }, initial: 'a', states: { a: { data: { temp: 0 } }, b: {} } }
    const base = state()({
      ...shape,
      on: {
        GO: () => ({
          at: 'b',
          data(d) {
            d.n++
            d.temp = 2
          },
        }),
      },
    })
    let patch
    const h = sys.start(
      'doc',
      state()({
        ...shape,
        on: {
          SAVE(e, s) {
            patch = base.on.GO(e, s)
          },
          GO() {
            return patch
          },
        },
      }),
    )
    await sys.send(h, { type: 'SAVE' })
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    assert.deepEqual([sys.read(h).at, sys.read(h).data], ['b', { n: 1 }])
  })
}
