import assert from 'node:assert/strict'
import { test } from 'node:test'
import { History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { state } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
import { manualClock } from '../../package/testing.ts'

const data = { row: null }
const stage = state()({
  data,
  on: {
    COPY: ({ row }) => ({
      data(d) {
        d.row = row
      },
    }),
  },
})
const copy = (row) => stage.on.COPY({ type: 'COPY', row }, { data, raise() {} }).data.row

// An independent model for a line of scalar copies, numbered from zero.
// Keep a full log and all snapshots alive. Each ticket must correspond to
// exactly one snapshot, in both directions. A sibling is not a prior handover.
function capture(log, values, fields) {
  const result = []
  for (const i of fields) {
    let owner = i
    while (owner && !log.some((e) => e.i === owner)) owner--
    const prior = log.findLast((e) => e.i === owner)
    const n = values[i]
    const matches = (e) => e.owner === owner && e.n === n && e.after === prior
    const other = result.find(matches) ?? log.findLast(matches)
    const ticket = prior?.n === n ? prior.ticket : (other?.ticket ?? Symbol())
    result.push({ i, n, owner, after: prior, ticket })
  }
  log.push(...result)
  return result
}

function compare(kernel, depth, pivot, operation, order) {
  const rows = [{ n: 1 }]
  while (rows.length <= depth) rows.push(copy(rows.at(-1)))
  const log = []
  const history = new History(kernel)
  const snapshots = new Map()
  const actual = new Set()
  const take = (h, branch, fields) => {
    const expected = capture(
      branch,
      rows.map((r) => r.n),
      fields,
    )
    const got = h.take(fields.map((i) => rows[i]))
    for (const [j, { n, ticket }] of expected.entries()) {
      const where = JSON.stringify({ depth, pivot, operation, order, fields, j })
      assert.equal(got[j].n, n, where)
      if (snapshots.has(ticket)) assert.equal(got[j], snapshots.get(ticket), where)
      else assert.ok(!actual.has(got[j]), where)
      snapshots.set(ticket, got[j])
      actual.add(got[j])
    }
  }
  take(history, log, [0])
  rows[pivot].n = 2
  switch (operation) {
    case 'other system':
      new History(kernel).take(rows[pivot])
      break
    case 'fork':
      take(history.fork(), [...log], [pivot])
      break
    case 'abort':
      history.begin()
      take(history, [...log], [pivot])
      history.finish(false)
      break
    case 'reject':
      assert.throws(() => history.take([rows[pivot], new Map()]), /Map/)
      break
    case 'accepted':
      take(history, log, [pivot])
      break
    case 'together':
      break
  }
  if (operation !== 'together') rows[pivot].n = 1
  const selections = [pivot + 1, depth, pivot + 1]
  if (operation === 'together') selections.push(pivot)
  if (order === 'reverse') selections.reverse()
  take(history, log, order === 'last only' ? [depth] : selections)
  take(history, log, [pivot + 1, depth, 0])
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const operation of ['accepted', 'together', 'reject', 'abort', 'fork', 'other system']) {
    test(name + ' / composed identity against a whole-history model, ' + operation, () => {
      for (const depth of [3, 5, 9])
        for (let pivot = 1; pivot <= depth - 2; pivot++)
          for (const order of ['last only', 'forward', 'reverse']) compare(kernel, depth, pivot, operation, order)
    })
  }

  test(name + ' / a later observation of an intermediate row survives a deeper handover in either order', async (t) => {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d) })
    t.after(() => sys.close())
    const h = sys.start(
      'doc',
      state()({
        data: { items: [] },
        on: {
          ADD: ({ item }) => ({ data: { items: [item] } }),
          INSPECT() {},
          REMOVE: ({ item }, s) => ({ data: { items: s.data.items.filter((row) => row !== item) } }),
        },
      }),
    )
    for (const order of ['', 'b', 'c', 'bc', 'cb']) {
      const item = { n: 1 }
      await sys.send(h, { type: 'ADD', item })
      const a = copy(item)
      const b = copy(a)
      const c = copy(b)
      a.n = 2
      await sys.send(h, { type: 'INSPECT', item: a })
      a.n = 1
      await sys.send(h, { type: 'INSPECT', items: [...order].map((key) => (key === 'b' ? b : c)) })
      await sys.send(h, { type: 'REMOVE', item: b })
      assert.equal(sys.read(h).data.items.length, 1, order)
    }
    assert.deepEqual(defects, [])
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const prior of ['none', 'source', 'alternative']) {
    test(name + ' / related siblings agree in every field order, prior ' + prior, () => {
      for (const order of ['xyz', 'xzy', 'yxz', 'yzx', 'zyx', 'zxy']) {
        const h = new History(kernel)
        const x = { n: 0 }
        const initial = prior === 'none' ? undefined : h.take(x)
        x.n = 1
        const rows = { x, y: copy(x), z: copy(x) }
        const alternative = prior === 'alternative' ? h.take(copy(x)) : undefined
        x.n = 2
        const items = h.take([...order].map((key) => rows[key]))
        const [source, y, z] = [...'xyz'].map((key) => items[order.indexOf(key)])
        assert.equal(y, z, order)
        if (alternative) assert.equal(y, alternative, order)
        assert.notEqual(source, initial)
        assert.equal(source, h.take(x))
        x.n = 1
        assert.notEqual(h.take(x), y, 'the newer source observation ends the delayed match')
      }
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / equal copies stay together across an intervening distinct revision', () => {
    for (const order of ['abc', 'acb', 'bac', 'bca', 'cab', 'cba']) {
      const h = new History(kernel)
      const x = { n: 0 }
      const first = h.take(x)
      const at = (n) => {
        x.n = n
        return copy(x)
      }
      const rows = { a: at(1), b: at(2), c: at(1) }
      const items = h.take([...order].map((key) => rows[key]))
      const [a, b, c] = [...'abc'].map((key) => items[order.indexOf(key)])
      assert.equal(a, c, order)
      assert.notEqual(a, b)
      x.n = 0
      assert.equal(h.take(x), first)
    }
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / an edited sibling cannot seed the history of a restored copy in the same handover', () => {
    for (const order of ['bc', 'cb']) {
      const h = new History(kernel)
      const x = { n: 1 }
      const original = h.take(x)
      const a = copy(x)
      a.n = 2
      const b = copy(a)
      a.n = 1
      const c = copy(a)
      const captured = h.take([...order].map((key) => (key === 'b' ? b : c)))
      assert.equal(captured[order.indexOf('c')], original)
    }
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / many simultaneous revisions use descriptor and Object.is equality', () => {
    const h = new History(kernel)
    const x = { n: 0 }
    const values = [0, -0, NaN, ...Array.from({ length: 100 }, (_, i) => i + 1)]
    const at = (n) => {
      x.n = n
      return copy(x)
    }
    const result = h.take([...values.map(at), ...values.map(at), x])
    assert.equal(new Set(result).size, values.length)
    for (const [i, n] of values.entries()) {
      assert.equal(result[i].n, n)
      assert.equal(result[i], result[i + values.length])
    }
    assert.equal(result.at(-1), result[values.length - 1])
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const sequence of ['together', 'later', 'abort', 'fork']) {
    test(name + ' / a different delayed revision cannot evict a live match, ' + sequence, () => {
      const h = new History(kernel)
      const x = { n: 0 }
      h.take(x)
      const at = (n) => {
        x.n = n
        return copy(x)
      }
      const older = at(2)
      const current = at(1)
      const saved = h.take(sequence === 'together' ? [current, older] : [current])[0]
      if (sequence === 'later') h.take(older)
      if (sequence === 'abort') {
        h.begin()
        h.take(older)
        h.finish(false)
      }
      if (sequence === 'fork') h.fork().take(older)
      assert.equal(saved, h.take(x))
      x.n = 2
      h.take(x)
      x.n = 1
      assert.notEqual(saved, h.take(x))
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / delayed revisions stay on their branch and expire on direct capture', () => {
    const h = new History(kernel)
    const x = { n: 0 }
    h.take(x)
    const stage = (history, n) => {
      x.n = n
      return history.take(copy(x))
    }
    const first = stage(h, 1)
    const second = stage(h, 2)
    const branch = h.fork()
    const third = stage(branch, 3)
    assert.notEqual(stage(h, 3), third)
    h.begin()
    const provisional = stage(h, 4)
    h.finish(false)
    assert.notEqual(stage(h, 4), provisional)
    assert.equal(stage(h, 2), second)
    x.n = 1
    assert.equal(h.take(x), first)
    assert.notEqual(stage(h, 2), second)
    assert.equal(branch.take(x), second)
    assert.notEqual(stage(branch, 3), third)
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const mode of ['fork', 'abort', 'same']) {
    test(name + ' / starting a default cannot add a delayed match to the live source, ' + mode, () => {
      const h = new History(kernel)
      const x = { n: 0 }
      h.take(x)
      x.n = 1
      const first = h.take(copy(x))
      x.n = 2
      const second = h.take(copy(x))
      x.n = 3
      const branch = mode === 'fork' ? h.fork() : h
      if (mode === 'abort') branch.begin()
      const detached = branch.defaults(state()({ data: { x } }).data).x
      if (mode === 'abort') branch.finish(false)
      const sibling = h.fork()
      assert.notEqual(h.take(x), detached)
      x.n = 2
      assert.equal(sibling.take(x), second)
      assert.notEqual(first, second)
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const mode of ['fork', 'abort', 'same']) {
    test(name + ' / an older default cannot choose or extend a set of delayed revisions, ' + mode, () => {
      for (const prior of [false, true])
        for (const reverse of [false, true])
          for (const n of [0, 1, 2, 3]) {
            const h = new History(kernel)
            const x = { n: 0 }
            const old = prior && h.take(x)
            x.n = 1
            const a = copy(x)
            x.n = 2
            const b = copy(x)
            const pair = reverse ? [...h.take([b, a])].reverse() : h.take([a, b])
            x.n = n
            const sibling = copy(x)
            const fields = reverse ? [x, sibling, copy(x)] : [sibling, copy(x), x]
            const target = mode === 'fork' ? h.fork() : h
            if (mode === 'abort') target.begin()
            const defaults = target.defaults(state()({ data: { fields } }).data.fields)
            if (mode === 'abort') target.finish(false)
            assert.equal(new Set(defaults).size, 1)
            if (n === 1 || n === 2) assert.equal(defaults[0], pair[n - 1])
            if (n === 0 && old) assert.equal(defaults[0], old)
            for (const wanted of [1, 2]) {
              x.n = wanted
              assert.equal(h.fork().take(x), pair[wanted - 1])
            }
            x.n = n
            if (n === 3) assert.notEqual(h.take(x), defaults[0])
            if (mode === 'same') {
              x.n = 9
              h.take(x)
              assert.equal(h.take(sibling), defaults[0])
            }
          }
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const prior of ['none', 'source', 'delayed']) {
    test(name + ' / defaults offer distinct revisions only to a fresh history, prior ' + prior, () => {
      for (const reverse of [false, true]) {
        const h = new History(kernel)
        const x = { row: { n: 0 } }
        const zero = prior === 'delayed' && copy(x)
        x.row.n = 1
        const first = prior === 'source' ? h.take(x) : zero && h.take([zero, copy(x)])[1]
        const a = state()({ data: { x } }).data.x
        x.row.n = 2
        const b = state()({ data: { x } }).data.x
        const fields = reverse ? [x, a, b] : [b, a, x]
        const def = state()({ data: { fields } })
        h.begin()
        const [current, old, again] = h.defaults(def.data.fields)
        const checkpoint = h.fork()
        h.finish(false)
        assert.equal(current, again)
        assert.notEqual(old, current)
        if (first) assert.equal(old, first)
        for (const version of [1, 2]) {
          x.row.n = version
          const saved = version === 1 ? old : current
          const eligible = prior === 'none' || version === 1
          assert.equal(checkpoint.fork().take(x) === saved, eligible)
          assert.equal(h.fork().take(x) === saved, prior !== 'none' && version === 1)
        }
        x.row.n = 1
        checkpoint.take(x)
        x.row.n = 2
        assert.notEqual(checkpoint.take(x), current)
      }
    })
  }

  test(name + ' / declaration aliases keep their identity when reused as defaults', () => {
    const h = new History(kernel)
    const names = ['SAVE']
    const declaration = state()({ postpones: names })
    const doc = state()({ data: { names: declaration.postpones } })
    assert.equal(h.take(names), h.defaults(doc.data.names))
  })

  test(name + ' / revisions of an editable default stay with that copy after its source moves on', () => {
    for (const reverse of [false, true]) {
      const h = new History(kernel)
      const x = { n: 1 }
      const y = copy(x)
      const z = copy(y)
      const a = state()({ data: { y } }).data.y
      y.n = 2
      const b = state()({ data: { y } }).data.y
      const versions = h.defaults(state()({ data: { items: reverse ? [b, a] : [a, b] } }).data.items)
      const [first, second] = reverse ? [...versions].reverse() : versions
      assert.equal(h.take(x), first)
      x.n = 3
      h.take(x)
      assert.equal(h.fork().take(y), second)
      y.n = 1
      assert.equal(h.fork().take(y), first)
      assert.equal(h.take(z), first)
    }
  })

  test(name + ' / a restored copy and a descendant use one resolved revision in either order', () => {
    for (const order of ['yz', 'zy', 'yzx', 'zyx', 'xyz', 'xzy', 'yxz', 'zxy'])
      for (const prior of [false, true]) {
        const h = new History(kernel)
        const x = { row: { n: 1 } }
        const saved = prior && h.take(x)
        const y = copy(x)
        const original = y.row
        y.row = copy(y.row)
        const z = copy(y)
        y.row = original
        const items = h.take([...order].map((key) => ({ x, y, z })[key]))
        assert.equal(new Set(items).size, 1, order)
        if (saved) assert.equal(items[0], saved, order)
        for (const source of [x, y, z]) assert.equal(h.take(source), items[0], order)
      }
  })
}
