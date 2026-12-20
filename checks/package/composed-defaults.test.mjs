import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { given, state } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
import { manualClock } from '../../package/testing.ts'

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
const copy = (row) => base.on.COPY({ type: 'COPY', row }, { data, raise() {} }).data.row
async function collect() {
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  for (let i = 0; i < 5; i++) {
    await turn()
    gc()
  }
}
const list = (items) =>
  state()({
    data: { items },
    on: {
      ADD: ({ items }) => ({ data: { items } }),
      REMOVE: ({ item }, { data }) => ({ data: { items: data.items.filter((v) => v !== item) } }),
      INSPECT() {},
    },
  })

for (const [k, kernel] of Object.entries({ core, reference })) {
  function make(t, defects) {
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    return sys
  }

  for (const earlier of [false, true])
    for (const start of [false, true]) {
      test(k + ' / starting a default preserves delayed matches, prior=' + earlier + ' start=' + start, async (t) => {
        const errors = []
        const sys = make(t, errors)
        const x = { n: 0 }
        const passive = state()({ data: { x } })
        const h = sys.start('list', list([]))
        if (earlier) await sys.send(h, { type: 'INSPECT', item: x })
        x.n = 1
        const a = copy(x)
        x.n = 2
        const b = copy(x)
        await sys.send(h, { type: 'ADD', items: [a, b] })
        if (start) sys.start('passive', passive)
        await sys.send(h, { type: 'REMOVE', item: x })
        assert.deepEqual(errors, [])
        assert.deepEqual(
          sys.read(h).data.items.map((r) => r.n),
          [1],
        )
      })
    }

  for (const first of ['copy', 'original']) {
    test(k + ' / definition starts with ' + first, async (t) => {
      const errors = []
      const sys = make(t, errors)
      const x = { n: 1 },
        a = copy(x)
      const h = sys.start('doc', list([first === 'copy' ? a : x]))
      await sys.send(h, { type: 'REMOVE', item: first === 'copy' ? x : a })
      assert.deepEqual(errors, [])
      assert.deepEqual(sys.read(h).data.items, [])
    })
  }

  for (const discarded of [false, true]) {
    test(k + ' / REMOVE finds the current default in any order, discarded copy=' + discarded, async (t) => {
      const errors = []
      const sys = make(t, errors)
      for (const order of ['abx', 'axb', 'bax', 'bxa', 'xab', 'xba']) {
        const x = { n: 1 }
        const a = state()({ data: { x } }).data.x
        x.n = 2
        const b = state()({ data: { x } }).data.x
        if (discarded) copy(x)
        const items = [...order].map((key) => ({ a, b, x })[key])
        const h = sys.start(order, list(items))
        const before = sys.read(h).data.items
        assert.equal(before[order.indexOf('b')], before[order.indexOf('x')], order)
        await sys.send(h, { type: 'REMOVE', item: x })
        assert.deepEqual(sys.read(h).data.items, [{ n: 1 }], order)
      }
      assert.deepEqual(errors, [])
    })
  }

  for (const replacement of ['copy', 'owned', 'owned with prior parent']) {
    test(k + ' / a replaced child can resolve to the same default, ' + replacement, async (t) => {
      const errors = []
      const sys = make(t, errors)
      const h = sys.start('source', list([]))
      for (const order of [
        'ay',
        'ya',
        'xay',
        'xya',
        'axy',
        'ayx',
        'yxa',
        'yax',
        'az',
        'za',
        'ayz',
        'zya',
        'ayzx',
        'zyax',
      ])
        for (const remove of ['x', 'y']) {
          const x = { row: { n: 1 } }
          const y = copy(x)
          const a = state()({ data: { y } }).data.y
          if (replacement === 'copy') y.row = copy(y.row)
          else {
            await sys.send(h, { type: 'ADD', items: replacement === 'owned' ? [x.row] : [x.row, x] })
            y.row = sys.read(h).data.items[0]
          }
          const z = order.includes('z') ? copy(y) : undefined
          const doc = sys.start(order + remove, list([...order].map((key) => ({ x, a, y, z })[key])))
          const items = sys.read(doc).data.items
          assert.equal(new Set(items.map((item) => item.row)).size, 1, order)
          assert.equal(new Set(items).size, 1, order)
          if (replacement === 'owned with prior parent') assert.equal(items[0], sys.read(h).data.items[1], order)
          await sys.send(doc, { type: 'REMOVE', item: remove === 'x' ? x : y })
          assert.deepEqual(sys.read(doc).data.items, [], order)
        }
      assert.deepEqual(errors, [])
    })
  }

  test(k + ' / independent defaults can need opposite orders through their containers', (t) => {
    const errors = []
    const sys = make(t, errors)
    function versions() {
      const y = copy({ row: { n: 1 } })
      const first = state()({ data: { y } }).data.y
      y.row = copy(y.row)
      return [first, y]
    }
    const [a, b] = versions()
    const [c, d] = versions()
    const h = sys.start(
      'doc',
      list([
        { a, d },
        { b, c },
      ]),
    )
    const [left, right] = sys.read(h).data.items
    assert.equal(left.a, right.b)
    assert.equal(left.d, right.c)
    assert.notEqual(left.a, left.d)
    assert.deepEqual(errors, [])
  })

  test(k + ' / decide which fields were unchanged at definition time', (t) => {
    const errors = []
    const sys = make(t, errors)
    const x = { rows: [{ n: 1 }, { n: 2 }] }
    const a = copy(x)
    const b = copy(a)
    const c = copy(x)
    c.rows[0].n = 3
    const d = list([b, a, x, c])
    a.rows[0].n = 4
    c.rows[0].n = 1
    const [second, first, original, edited] = sys.read(sys.start('doc', d)).data.items
    assert.deepEqual(errors, [])
    assert.equal(second, original)
    assert.equal(first, original)
    assert.equal(first.rows[0].n, 1)
    assert.notEqual(edited, original)
    assert.equal(edited.rows[0].n, 3)
    assert.equal(edited.rows[1], original.rows[1])
  })
  test(k + ' / detached defaults keep identity after the source and editable copies are collected', async (t) => {
    const errors = []
    const sys = make(t, errors)
    function definitions() {
      const x = { row: { n: 1 } }
      const a = copy(x)
      const b = copy(a)
      return { first: list([b]), second: list([x]), refs: [x, a, b].map((row) => new WeakRef(row)) }
    }
    const { first, second, refs } = definitions()
    await collect()
    for (const ref of refs) assert.equal(ref.deref(), undefined)
    const one = sys.read(sys.start('first', first)).data.items[0]
    const two = sys.read(sys.start('second', second)).data.items[0]
    assert.deepEqual(errors, [])
    assert.equal(one, two)
  })

  test(k + ' / compacting a chain keeps unresolved revisions after the definitions are collected', async () => {
    const history = new History(kernel)
    function enter() {
      const x = { n: 1 }
      const y = copy(x)
      const later = copy(y)
      const original = list([y])
      y.n = 2
      const [kept] = history.defaults(list([original.data.items[0], y]).data.items)
      x.n = 3
      history.take(x)
      return { later, kept, refs: [y, original.data.items[0]].map((row) => new WeakRef(row)) }
    }
    const { later, kept, refs } = enter()
    await collect()
    for (const ref of refs) assert.equal(ref.deref(), undefined)
    let row = later
    for (let i = 0; i < 200; i++) row = copy(row)
    assert.equal(history.take(row), kept)
  })

  for (const first of [true, false]) {
    test(k + ' / sibling fields share the same stale default, container first=' + first, async (t) => {
      const errors = []
      const sys = make(t, errors)
      const x = { n: 1 }
      const a = copy(x)
      const b = copy(x)
      const together = [a, b, x]
      const doc = state()({ data: first ? { together, x, a, b } : { x, a, b, together } })
      x.n = 9
      const h = sys.start('list', list([]))
      await sys.send(h, { type: 'ADD', items: [x] })
      const current = sys.read(h).data.items[0]
      const result = sys.read(sys.start('doc', doc)).data
      assert.deepEqual(errors, [])
      assert.equal(new Set([...result.together, result.a, result.b, result.x]).size, 1)
      assert.equal(result.x.n, 1)
      await sys.send(h, { type: 'ADD', items: [x] })
      assert.equal(sys.read(h).data.items[0], current)
    })

    test(k + ' / a copy of an owned row follows its snapshot, copy first=' + first, (t) => {
      const errors = []
      const sys = make(t, errors)
      const x = sys.read(sys.start('first', list([{ n: 1 }]))).data.items[0]
      const a = copy(x)
      const doc = sys.start('doc', list(first ? [a, x] : [x, a]))
      assert.deepEqual(errors, [])
      for (const item of sys.read(doc).data.items) assert.equal(item, x)
    })
  }

  test(k + ' / a missing field stops default observations in declaration order', async (t) => {
    const errors = []
    const sys = make(t, errors)
    const x = { n: 1 }
    const a = copy(x)
    sys.start('bad', state()({ data: { req: given, a, b: {} } }))
    assert.match(errors.join(' '), /without its field req/)
    const h = sys.start('list', list([]))
    x.n = 2
    await sys.send(h, { type: 'INSPECT', item: x })
    x.n = 1
    await sys.send(h, { type: 'ADD', items: [a, x] })
    const [one, two] = sys.read(h).data.items
    assert.equal(one, two)
  })

  test(k + ' / a row stays frozen in a standalone call with another kernel’s scope', (t) => {
    const errors = []
    const sys = make(t, errors)
    const other = runtime(kernel === core ? reference : core)({ clock: manualClock() })
    t.after(() => other.close())
    const foreign = other.read(other.start('foreign', state()({ data }))).data
    const x = sys.read(sys.start('first', list([{ n: 1 }]))).data.items[0]
    const a = base.on.COPY({ type: 'COPY', row: x }, { data: foreign, raise() {} }).data.row
    const doc = sys.start('doc', list([a, x]))
    assert.deepEqual(errors, [])
    assert.equal(sys.read(doc).data.items[0], x)
  })
}
