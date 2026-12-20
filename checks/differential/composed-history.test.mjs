import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { createApp, effectScope } from 'vue'
import { History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { state } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
import { manualClock } from '../../package/testing.ts'
import { seeded } from '../../package/random.ts'
import { vueBinding } from '../../package/vue.ts'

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

// An independent model for a line of copies, numbered from zero. A node's
// value can be a scalar or the ticket for its child. An edit breaks the link
// to the preceding copy, even when this is the first submission of the edit.
// Keep a full log and all snapshots alive. Each ticket must correspond to
// exactly one snapshot, in both directions. A sibling is not a prior handover.
function capture(log, fields, value, edited = () => false) {
  const result = []
  for (const i of fields) {
    let owner = i
    if (!edited(i)) while (owner && !log.some((e) => e.i === owner)) owner--
    const prior = log.findLast((e) => e.i === owner)
    const n = value(i)
    const matches = (e) => e.owner === owner && Object.is(e.n, n) && e.after === prior
    const other = result.find(matches) ?? log.findLast(matches)
    const ticket = prior && Object.is(prior.n, n) ? prior.ticket : (other?.ticket ?? Symbol())
    result.push({ i, n, owner, after: prior, ticket })
  }
  log.push(...result)
  return result
}

function identityCheck() {
  const snapshots = new Map()
  const actual = new Set()
  return (ticket, snapshot, where) => {
    if (snapshots.has(ticket)) assert.equal(snapshot, snapshots.get(ticket), where)
    else assert.ok(!actual.has(snapshot), where)
    snapshots.set(ticket, snapshot)
    actual.add(snapshot)
  }
}

function compare(kernel, depth, pivot, operation, order) {
  const rows = [{ n: 1 }]
  while (rows.length <= depth) rows.push(copy(rows.at(-1)))
  const log = []
  const history = new History(kernel)
  const check = identityCheck()
  const take = (h, branch, fields) => {
    const expected = capture(
      branch,
      fields,
      (i) => rows[i].n,
      (i) => rows[i].n !== 1,
    )
    const got = h.take(fields.map((i) => rows[i]))
    for (const [j, { n, ticket }] of expected.entries()) {
      const where = JSON.stringify({ depth, pivot, operation, order, fields, j })
      assert.equal(got[j].n, n, where)
      check(ticket, got[j], where)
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

// No pruning in this model. Only the real copies die between rounds. Keep
// both sides of a fork alive, with different observations of the same rows.
function longChain(kernel, seed) {
  const child = { n: 1 }
  const rows = [{ child, again: child }]
  const check = identityCheck()
  const main = { history: new History(kernel), children: [], parents: [] }
  const branch = (x, history) => ({ history, children: [...x.children], parents: [...x.parents] })
  const extend = (depth) => {
    while (rows.length <= depth) rows.push(copy(rows.at(-1)))
  }
  function take(log, fields) {
    const n = (i) => rows[i].child.n
    const edited = (i) => n(i) !== 1
    const children = capture(log.children, fields, n, edited)
    const childOf = (i) => children.find((entry) => entry.i === i).ticket
    const parents = capture(log.parents, fields, childOf, edited)
    const got = log.history.take(fields.map((i) => rows[i]))
    for (const [j, row] of got.entries()) {
      const where = JSON.stringify({ seed, depth: rows.length - 1, fields, j })
      assert.equal(row.child, row.again, where)
      assert.equal(row.child.n, children[j].n, where)
      check(children[j].ticket, row.child, 'child ' + where)
      check(parents[j].ticket, row, 'parent ' + where)
    }
  }
  take(main, [0])
  const fork = branch(main, main.history.fork())
  let live
  return {
    prepare(limit) {
      const start = rows.length
      extend(limit - 1)
      const pivot = start + ((seed * 13 + limit) % (limit - start - 3))
      live = pivot + 1
      rows[pivot].child.n = limit
      const target = seed < 6 ? main : fork
      switch ((seed + limit / 64) % 6) {
        case 0:
          take(target, [pivot])
          break
        case 1:
          take(target, [pivot])
          rows[pivot].child.n = 1
          take(target, [pivot])
          break
        case 2:
          target.history.begin()
          take(branch(target, target.history), [pivot])
          target.history.finish(false)
          break
        case 3:
          assert.throws(() => target.history.take([rows[pivot], new Map()]), /Map/)
          break
        case 4: {
          // The parent and its child now have different nearest observations.
          const [leaf] = capture(
            target.children,
            [pivot],
            () => limit,
            () => true,
          )
          check(leaf.ticket, target.history.take(rows[pivot].child), 'child alone at ' + pivot)
          break
        }
        case 5:
          break // Discard the edited row without ever submitting it.
      }
      const released = [new WeakRef(rows[pivot]), new WeakRef(rows[pivot].child)]
      for (let i = 1; i < limit - 1; i++) if (i !== live) rows[i] = undefined
      return released
    },
    resume(limit) {
      // Cross the compaction point before observing any new descendants.
      extend(limit === 192 ? 200 : limit + 2)
      const last = rows.length - 1
      for (const target of [main, fork]) {
        const fields = [limit, last, limit + 1, last, 0]
        if (seed % 2) fields.reverse()
        take(target, fields)
        rows[live].child.n = -limit
        take(target, [live])
        rows[live].child.n = 1
        take(target, [last, live, limit - 1])
      }
    },
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / direct and bound sends agree with the model through live Vue projections', async (t) => {
    const scope = effectScope(true)
    const received = []
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => {
      scope.stop()
      sys.close()
    })
    const handle = sys.start(
      'doc',
      state()({
        data: { id: 0 },
        on: {
          MOVE: ({ id }) => ({ data: { id } }),
          SAVE: ({ fields }) => void received.push(fields),
        },
      }),
    )
    function mount(data) {
      const { provide, useState } = vueBinding()
      const app = createApp({})
      provide(app, data ? { ...sys, read: (h) => ({ ...sys.read(h), data }) } : sys)
      return scope.run(() => app.runWithContext(() => useState('doc')))
    }
    const bound = mount()
    const mirror = bound.state.value.data
    const source = { id: 1, child: { n: 1 } }
    const shown = copy(source)
    const view = mount(shown).state.value.data
    let id = 1
    const wrapped = new Proxy(view, {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'id' ? { ...field, value: id } : field
      },
    })
    const outer = mount(wrapped).state.value.data
    const check = identityCheck()
    const parents = [],
      children = [],
      wrappers = []
    const rows = [source, shown]
    const values = [1, 1]
    const random = seeded(291)
    // Observe a rejected divergence, a real one and a restoration before
    // mixing further edits with refusals, discarded copies and state moves.
    for (let step = 0; step < 80; step++) {
      id = step < 5 ? [1, 2, 1, 2, 1][step] : random.pick([1, 2])
      const reject = step === 1 || (step >= 5 && random.int(5) === 0)
      if (step >= 5) {
        const i = random.int(rows.length)
        values[i] = random.pick([1, 2, 3])
        rows[i].child.n = values[i]
        if (random.int(4) === 0) await sys.send(handle, { type: 'MOVE', id: step })
        if (random.int(4) === 0) copy(shown).child.n++
      }
      const fields = { source, shown, view, later: copy(shown), wrapped, outer, mirror, pass: new Proxy(mirror, {}) }
      const order = Object.entries(fields)
      for (let i = order.length - 1; i > 0; i--) {
        const j = random.int(i + 1)
        ;[order[i], order[j]] = [order[j], order[i]]
      }
      const event = { type: 'SAVE', fields: Object.fromEntries(order) }
      if (reject) event.bad = new Map()
      const where = 'step ' + step
      await (step % 2 ? bound.send(event) : sys.send(handle, event))
      assert.deepEqual(
        rows.map((row) => row.child.n),
        values,
        where,
      )
      if (reject) {
        assert.equal(received.length, 0, where)
        assert.equal(defects.length, 1, where)
        assert.match(defects.shift(), /Map/, where)
        continue
      }
      assert.deepEqual(defects, [], where)
      assert.equal(received.length, 1, where)
      const got = received.shift()
      const leaf = capture(children, [0, 1], (i) => values[i])
      const parent = capture(parents, [0, 1], (i) => leaf[i].ticket)
      // Only an accepted divergence ends forwarding. After that point
      // the wrapper's own id and child ticket decide its next revision.
      const prior = wrappers.at(-1)
      const child = leaf[1].ticket
      const follows = id === 1 && !wrappers.some((w) => w.id !== 1)
      const ticket = follows ? parent[1].ticket : prior?.id === id && prior.child === child ? prior.ticket : Symbol()
      wrappers.push({ id, child, ticket })
      assert.deepEqual(Object.keys(got), Object.keys(event.fields), where)
      for (const [key, item] of Object.entries(got)) {
        if (key === 'mirror' || key === 'pass') {
          assert.equal(item, sys.read(handle).data, where)
          continue
        }
        const i = key === 'source' ? 0 : 1
        const projected = key === 'wrapped' || key === 'outer'
        assert.equal(item.id, projected ? id : 1, where)
        assert.equal(item.child.n, leaf[i].n, where)
        check(leaf[i].ticket, item.child, where + ' ' + key + '.child')
        check(projected ? ticket : parent[i].ticket, item, where + ' ' + key)
      }
    }
  })

  test(name + ' / nested identity agrees with complete histories after intermediate copies die', async () => {
    v8.setFlagsFromString('--expose-gc')
    const gc = globalThis.gc ?? vm.runInNewContext('gc')
    const chains = Array.from({ length: 12 }, (_, seed) => longChain(kernel, seed))
    for (const limit of [64, 128, 192]) {
      const released = chains.flatMap((chain) => chain.prepare(limit))
      // A collection already in progress can retain the old rows. A successful
      // deref also pins the row for this turn, so yield before each retry.
      for (let attempt = 0; attempt < 8; attempt++) {
        await turn()
        gc()
        if (released.every((ref) => ref.deref() === undefined)) break
      }
      for (const [i, ref] of released.entries())
        assert.equal(
          ref.deref(),
          undefined,
          `seed ${Math.floor(i / 2)} ${i % 2 ? 'child' : 'row'} before depth ${limit}`,
        )
      for (const chain of chains) chain.resume(limit)
    }
  })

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
