import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

// Use the same editable copy for standalone defaults and composed event changes.
const data = { row: null }
const base = state()({
  data,
  on: {
    COPY: ({ row }) => ({
      data(d) {
        d.row = row
      },
    }),
  },
})
const copy = (row) => base.on.COPY({ type: 'COPY', row }, { data }).data.row
const list = state()({
  data: { items: [] },
  on: { ADD: ({ items }) => ({ data: { items } }) },
})

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (title, run) =>
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys)
      assert.deepEqual(defects, [])
    })

  check('a direct draft call preserves the trailing holes of a nested array', async (sys) => {
    const h = sys.start(
      'doc',
      state()({
        data,
        on: {
          SAVE(_, scope) {
            const values = [1]
            values.length = 3
            return base.on.COPY({ type: 'COPY', row: { values } }, scope)
          },
        },
      }),
    )
    await sys.send(h, { type: 'SAVE' })
    const { values } = sys.read(h).data.row
    assert.equal(values.length, 3)
    assert.deepEqual(Reflect.ownKeys(values), ['0', 'length'])
    assert.equal(values[0], 1)
  })

  for (const direct of [false, true])
    check('a scalar edit preserves untouched fields after a hidden patch, direct=' + direct, async (sys) => {
      const data = { n: 0, other: 0 }
      const edit = () => ({
        data(d) {
          d.n++
        },
      })
      const inner = state()({ data, on: { INC: edit } })
      const h = sys.start(
        'doc',
        state()({
          data,
          on: {
            HIDE: () => ({ data: Object.defineProperty({ n: 0 }, 'other', { value: 5 }) }),
            INC: direct ? (e, s) => inner.on.INC(e, s) : edit,
          },
        }),
      )
      await sys.send(h, { type: 'HIDE' })
      const before = Object.getOwnPropertyDescriptor(sys.read(h).data, 'other')
      await sys.send(h, { type: 'INC' })
      assert.equal(sys.read(h).data.n, 1)
      assert.deepEqual(Object.getOwnPropertyDescriptor(sys.read(h).data, 'other'), before)
    })

  for (const entry of ['root', 'initial', 'transition', 'nested initial'])
    for (const first of [false, true])
      check('sibling defaults share one revision on ' + entry + ', container first=' + first, async (sys) => {
        const x = { n: 1 }
        const a = copy(x),
          b = copy(x)
        const together = [a, b, x]
        const leaf = { data: first ? { together, x, a, b } : { x, a, b, together } }
        const parent = { initial: 'inner', states: { inner: leaf } }
        const open = entry === 'transition' ? leaf : parent
        const move = { initial: 'idle', states: { idle: {}, open }, on: { GO: () => ({ at: 'open' }) } }
        const doc = state()(entry === 'root' ? leaf : entry === 'initial' ? parent : move)

        // Teach the system about a later revision before the defaults enter.
        x.n = 9
        const current = sys.start('list', list)
        await sys.send(current, { type: 'ADD', items: [x] })
        const h = sys.start('doc', doc)
        if (sys.read(h).at === 'idle') await sys.send(h, { type: 'GO' })
        const saved = sys.read(h).data
        assert.equal(new Set([...saved.together, saved.a, saved.b, saved.x]).size, 1)
        assert.equal(saved.x.n, 1)
        assert.equal(sys.read(current).data.items[0].n, 9)
      })

  for (const field of ['enumerability', 'prototype', 'value'])
    for (const prior of [false, true])
      check('delayed revisions differ only in ' + field + ', prior=' + prior, async (sys) => {
        const h = sys.start('list', list)
        const x = { n: 1, m: 1 }
        if (prior) await sys.send(h, { type: 'ADD', items: [x] })
        x.n = 2
        const a = copy(x)
        if (field === 'enumerability') Object.defineProperty(x, 'm', { enumerable: false })
        if (field === 'prototype') Object.setPrototypeOf(x, null)
        if (field === 'value') x.m = 3
        const b = copy(x)
        x.n = 1
        Object.defineProperty(x, 'm', { value: 1, enumerable: true })
        Object.setPrototypeOf(x, Object.prototype)

        await sys.send(h, { type: 'ADD', items: [a, b] })
        const [left, right] = sys.read(h).data.items
        assert.notEqual(left, right)
        assert.deepEqual(left, { n: 2, m: 1 })
        assert.equal(right.n, 2)
        assert.equal(right.m, field === 'value' ? 3 : 1)
        assert.equal(Object.getPrototypeOf(right), field === 'prototype' ? null : Object.prototype)
        assert.equal(Object.getOwnPropertyDescriptor(right, 'm').enumerable, field !== 'enumerability')
      })
}
