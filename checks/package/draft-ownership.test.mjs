import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answered, prepared, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, create] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  const check = (title, run) =>
    test(`${name}: ${title}`, (t) => {
      const defects = []
      const sys = create({ clock: manualClock(), onDefect: (defect) => void defects.push(defect.message) })
      t.after(() => sys.close())
      return run(sys, defects)
    })

  for (const via of ['SET', 'GET', 'SAVE', 'DENY']) {
    check(`a draft from ${via} shares the first observation of a new value`, async (sys, defects) => {
      let reads = 0
      const source = new Proxy(
        { v: 0 },
        {
          getOwnPropertyDescriptor(o, k) {
            return { ...Reflect.getOwnPropertyDescriptor(o, k), value: ++reads }
          },
        },
      )
      const edit = (d) => {
        d.item = source
        d.alias = Object.freeze({ list: [source, d.row] })
        d.row.n++
      }
      const h = sys.start(
        's',
        state()({
          data: { item: null, alias: null, row: { n: 1 } },
          on: { SET: () => ({ data: edit }) },
          answers: (answer) => ({
            GET: () => answered(source, { data: edit }),
            SAVE: answer({ prepare: () => prepared(source, { data: edit }), work: (row) => row }),
            DENY: (_, { refuse }) => answered(refuse('denied', 'no', { item: source }), { data: edit }),
          }),
        }),
      )
      const result = via === 'SET' ? await sys.send(h, { type: 'SET' }) : await sys.ask(h, via)
      const { item, alias, row } = sys.read(h).data
      assert.deepEqual(defects, [])
      assert.deepEqual([reads, item.v], [1, 1])
      if (via === 'DENY') {
        assert.equal(result.failure.kind, 'denied')
        assert.equal(result.failure.item, item)
      } else if (via !== 'SET') assert.equal(result.value, item)
      assert.equal(alias.list[0], item)
      assert.equal(alias.list[1], row)
      assert.equal(row.n, 2)
    })
  }

  check(
    'a draft child kept only in an answer resolves to the stored value, even after a no-op',
    async (sys, defects) => {
      const h = sys.start(
        's',
        state()({
          data: { row: { n: 0 } },
          answers: {
            GET: ({ edit }) => {
              const result = {}
              return answered(result, {
                data: (d) => {
                  result.row = d.row
                  if (edit) d.row.n++
                },
              })
            },
          },
        }),
      )
      for (const edit of [false, true]) {
        const reply = await sys.ask(h, 'GET', { edit })
        assert.deepEqual(defects, [])
        assert.equal(reply.value.row, sys.read(h).data.row)
        assert.equal(reply.value.row.n, Number(edit))
      }
    },
  )

  check('a move detaches nested drafts without inspecting discarded fields', async (sys, defects) => {
    let visits = 0
    const dropped = new Proxy({}, { ownKeys: () => (++visits, []) })
    const h = sys.start(
      's',
      state()({
        data: { alias: null, row: { n: 1 } },
        initial: 'a',
        states: { a: { data: { temp: null } }, b: {} },
        on: {
          GO: () => ({
            at: 'b',
            data: (d) => {
              d.temp = dropped
              d.alias = { list: [d.row] }
              d.row.n++
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    const { alias, row } = sys.read(h).data
    assert.deepEqual(defects, [])
    assert.equal(visits, 0)
    assert.equal(alias.list[0], row)
    assert.equal(row.n, 2)
  })

  check('a rejected draft stops at its first invalid field and never invokes an accessor', async (sys, defects) => {
    let reads = 0
    const later = new Proxy({}, { ownKeys: () => (++reads, []) })
    const h = sys.start(
      's',
      state()({
        data: { bad: null, later: null },
        on: {
          SET: () => ({
            data: (d) => {
              Object.defineProperty(d, 'bad', { enumerable: true, get: () => ++reads })
              d.later = later
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.equal(reads, 0)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /bad.*getter/)
    assert.equal(sys.read(h).data.bad, null)
  })

  check('a revoked proxy assigned in a draft is refused at its data path', async (sys, defects) => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const h = sys.start(
      's',
      state()({
        data: { row: null },
        on: {
          SET: () => ({
            data: (d) => {
              d.row = { item: proxy }
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.equal(defects.length, 1)
    assert.match(defects[0], /data\.row\.item is not plain data/)
    assert.equal(sys.read(h).data.row, null)
  })

  check('a draft assignment skips an entire stored subtree', async (sys, defects) => {
    const h = sys.start(
      's',
      state()({
        data: { rows: Array.from({ length: 1000 }, (_, i) => ({ i })), other: null },
        on: {
          SET: ({ rows }) => ({
            data: (d) => {
              d.other = rows
            },
          }),
        },
      }),
    )
    const { rows } = sys.read(h).data
    const watched = new Set([rows, ...rows])
    let visits = 0
    const keys = Reflect.ownKeys
    Reflect.ownKeys = (o) => {
      if (watched.has(o)) visits++
      return keys(o)
    }
    try {
      await sys.send(h, { type: 'SET', rows })
    } finally {
      Reflect.ownKeys = keys
    }
    assert.deepEqual(defects, [])
    assert.equal(sys.read(h).data.other, rows)
    assert.equal(visits, 0)
  })
}
