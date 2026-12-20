import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const via of ['none', 'raise', 'tell'])
    test(name + ' ADD, composed draft with ' + via + ', REMOVE', async (t) => {
      const x = { id: 1 },
        defects = []
      const data = { items: [], focus: null }
      const inner = state()({
        data,
        on: {
          FOCUS: () => ({
            data(d) {
              d.focus = x
            },
          }),
        },
      })
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            ADD: (e, s) => ({ data: { items: [...s.data.items, e.item] } }),
            FOCUS(e, s) {
              const c = inner.on.FOCUS(e, s)
              if (via === 'tell') s.tell('s', { type: 'TOLD', item: c.data.focus })
              if (via === 'raise') s.raise({ type: 'SEEN', item: c.data.focus })
              return c
            },
            TOLD: () => {},
            REMOVE: (e, s) => ({ data: { items: s.data.items.filter((i) => i !== e.item) } }),
          },
          internal: { SEEN: () => {} },
        }),
      )
      await sys.send(h, { type: 'ADD', item: x })
      await sys.send(h, { type: 'FOCUS' })
      const v = sys.read(h).data
      await sys.send(h, { type: 'REMOVE', item: x })
      assert.deepEqual(defects, [])
      assert.deepEqual({ alias: v.items[0] === v.focus, left: sys.read(h).data.items.length }, { alias: true, left: 0 })
    })

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (title, run) =>
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
    })

  check('the caller can repair a locked back edge through a previously composed row', async (sys, defects) => {
    const data = { item: null }
    const base = state()({ data, on: { SAVE: ({ item }) => ({ data: (d) => void (d.item = item) }) } })
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO(_e, s) {
            const row = base.on.SAVE({ type: 'SAVE', item: {} }, s).data.item
            const parent = { row }
            Object.defineProperty(row, 'parent', { value: parent })
            const next = base.on.SAVE({ type: 'SAVE', item: parent }, s)
            assert.equal(next.data.item.row.parent, next.data.item)
            next.data.item.row = 1
            return next
          },
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    assert.deepEqual(sys.read(h).data, { item: { row: 1 } })
  })
  check(
    'a locked reference to an unchanged child preserves an editable row shared across drafts',
    async (sys, defects) => {
      const data = { row: { n: 0, child: {} }, alias: null }
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.row.n++
              Object.defineProperty(d.row, 'entry', { value: d.row.child, enumerable: true })
            },
          }),
          ALIAS: ({ row }) => ({
            data(d) {
              d.alias = row
            },
          }),
        },
      })
      let shared
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO(e, s) {
              const { row } = inner.on.GO(e, s).data
              const { alias } = inner.on.ALIAS({ type: 'ALIAS', row }, s).data
              shared = row === alias
              row.n = 42
              return { data: { row, alias } }
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      const { row, alias } = sys.read(h).data
      assert.deepEqual([shared, row === alias, row.n, alias?.n, defects], [true, true, 42, 42, []])
    },
  )
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const action of [
    'edit after raise',
    'repair before return',
    'reject before return',
    'refused sibling',
    'send from handler',
  ]) {
    test(name + ' / composed identity, ' + action, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      const outside = { id: 1, info: { version: 1 } }
      const data = { item: null, focus: null, seen: null }
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.focus = action.endsWith('before return') ? new Map() : outside
            },
          }),
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            ADD: (e) => ({ data: { item: e.item } }),
            GO(e, s) {
              const c = inner.on.GO(e, s)
              const copy = c.data.focus
              if (action === 'edit after raise') {
                s.raise({ type: 'SEEN', item: copy })
                copy.id = 2
              }
              if (action === 'repair before return') c.data.focus = { id: 3 }
              if (action === 'refused sibling') {
                copy.info.version = 2
                return { data: { focus: copy, seen: new Map() } }
              }
              if (action === 'send from handler') void sys.send(h, { type: 'SHOW', item: copy })
              return c
            },
            SHOW: (e) => ({ data: { seen: e.item } }),
          },
          internal: { SEEN: (e) => ({ data: { seen: e.item } }) },
        }),
      )
      await sys.send(h, { type: 'ADD', item: outside })
      const first = sys.read(h).data.item
      await sys.send(h, { type: 'GO' })
      const { focus, seen } = sys.read(h).data
      if (action === 'edit after raise') {
        assert.equal(seen, first)
        assert.equal(seen.id, 1)
        assert.equal(focus.id, 2)
        assert.equal(focus.info, first.info)
        assert.equal(outside.id, 1)
      } else if (action === 'repair before return') assert.deepEqual(focus, { id: 3 })
      else if (action === 'reject before return' || action === 'refused sibling') {
        assert.equal(focus, null)
        assert.match(defects.shift(), /Map/)
      } else {
        assert.equal(focus, first)
        assert.equal(seen, first)
      }
      await sys.send(h, { type: 'SHOW', item: outside })
      assert.equal(sys.read(h).data.seen, first)
      assert.deepEqual(defects, [])
    })
  }
}
