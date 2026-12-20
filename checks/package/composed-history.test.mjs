import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

function assigning(data, source) {
  return state()({
    data,
    on: {
      GO: () => ({
        data(d) {
          d.row = source()
        },
      }),
    },
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (title, run) =>
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
      assert.deepEqual(defects, [])
    })

  check('first sending a delayed copy preserves the newer source identity', async (sys, defects) => {
    const source = { n: 1 }
    const data = { row: null, items: [] }
    const inner = assigning(data, () => source)
    let copy
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO(e, s) {
            copy = inner.on.GO(e, s).data.row
          },
          ADD: (e) => ({ data: { items: [e.item] } }),
          READ: (e) => ({ data: { row: e.copy } }),
          REMOVE: (e, s) => ({ data: { items: s.data.items.filter((row) => row !== e.item) } }),
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    source.n = 2
    await sys.send(h, { type: 'ADD', item: source })
    const stored = sys.read(h).data.items[0]
    await sys.send(h, { type: 'READ', copy })
    const first = sys.read(h).data.row
    assert.deepEqual([first.n, stored.n], [1, 2])

    // The failed observation must advance neither history.
    await sys.send(h, { type: 'READ', copy, bad: new Map() })
    assert.match(defects.shift(), /bad.*Map/)
    assert.equal(sys.read(h).data.row, first)
    copy.n = 3
    await sys.send(h, { type: 'READ', copy, bad: new Map() })
    assert.match(defects.shift(), /bad.*Map/)
    copy.n = 1
    await sys.send(h, { type: 'READ', copy })
    assert.equal(sys.read(h).data.row, first)
    await sys.send(h, { type: 'READ', copy: source })
    await sys.send(h, { type: 'REMOVE', item: source })
    assert.equal(sys.read(h).data.row, stored)
    assert.deepEqual(sys.read(h).data.items, [])
  })

  check('a proxy and its composed copy share identity after integer key ordering', async (sys) => {
    const target = Object.defineProperty({ label: 'one' }, '1', { value: 2 })
    const source = new Proxy(target, { ownKeys: () => ['label', '1'] })
    const data = { row: null, saved: null }
    const inner = assigning(data, () => source)
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          ADD: (e) => ({ data: { saved: e.item } }),
          GO: (e, s) => inner.on.GO(e, s),
        },
      }),
    )
    await sys.send(h, { type: 'ADD', item: source })
    await sys.send(h, { type: 'GO' })
    const { row, saved } = sys.read(h).data
    assert.deepEqual(Reflect.ownKeys(row), ['1', 'label'])
    assert.equal(row[1], 2)
    assert.equal(row, saved)
    target.label = 'two'
    await sys.send(h, { type: 'GO' })
    const next = sys.read(h).data.row
    assert.notEqual(next, saved)
    await sys.send(h, { type: 'ADD', item: source })
    assert.equal(sys.read(h).data.saved, next)
  })

  check('retaining the latest editable copy releases preceding snapshots', async (sys) => {
    let latest = { n: 0 }
    const data = { row: null }
    const inner = assigning(data, () => latest)
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO(e, s) {
            const next = inner.on.GO(e, s)
            latest = next.data.row
            latest.n++
            return next
          },
        },
      }),
    )
    const snapshots = []
    for (let i = 0; i < 10; i++) {
      await sys.send(h, { type: 'GO' })
      snapshots.push(new WeakRef(sys.read(h).data.row))
    }
    v8.setFlagsFromString('--expose-gc')
    const gc = vm.runInNewContext('gc')
    for (let i = 0; i < 6; i++) {
      await turn()
      gc()
    }
    assert.equal(latest.n, 10)
    assert.deepEqual(snapshots.map((ref) => ref.deref()?.n).filter(Boolean), [10])
  })

  check('a delayed copy still matches a live snapshot after its source is collected', async (sys) => {
    let source = { n: 1 },
      copy
    const weak = new WeakRef(source)
    const data = { row: null, saved: null }
    const inner = assigning(data, () => source)
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          ADD: (e) => ({ data: { saved: e.item } }),
          GO(e, s) {
            copy = inner.on.GO(e, s).data.row
          },
          READ: (e) => ({ data: { row: e.copy } }),
        },
      }),
    )
    await sys.send(h, { type: 'ADD', item: source })
    await sys.send(h, { type: 'GO' })
    source = undefined
    v8.setFlagsFromString('--expose-gc')
    const gc = vm.runInNewContext('gc')
    for (let i = 0; i < 6; i++) {
      await turn()
      gc()
    }
    assert.equal(weak.deref(), undefined)
    await sys.send(h, { type: 'READ', copy })
    const { row, saved } = sys.read(h).data
    assert.equal(row, saved)
  })
  for (const collect of [true, false])
    check('a discarded edit breaks the original identity, forced collection ' + collect, async (sys) => {
      const source = { n: 1 }
      let copy
      const data = { row: null, items: [] }
      const inner = assigning(data, () => source)
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO(e, s) {
              const change = inner.on.GO(e, s)
              copy = change.data.row
              return change
            },
            INSPECT: () => {},
            REMOVE: (e, s) => ({ data: { row: s.data.row === e.copy ? null : s.data.row } }),
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      const first = sys.read(h).data.row
      copy.n = 2
      await sys.send(h, { type: 'INSPECT', copy })
      copy.n = 1
      if (collect) {
        v8.setFlagsFromString('--expose-gc')
        const gc = vm.runInNewContext('gc')
        for (let i = 0; i < 6; i++) {
          await turn()
          gc()
        }
      }
      await sys.send(h, { type: 'REMOVE', copy })
      assert.equal(sys.read(h).data.row, first)
    })

  for (const restore of [true, false])
    check(
      'a newly composed version can match a later source without replacing the current one, restore ' + restore,
      async (sys) => {
        const source = { n: 1 }
        const data = { row: null, saved: null }
        const inner = assigning(data, () => source)
        const h = sys.start(
          's',
          state()({
            data,
            on: {
              ADD: (e) => ({ data: { saved: e.item } }),
              GO: (e, s) => inner.on.GO(e, s),
            },
          }),
        )
        await sys.send(h, { type: 'ADD', item: source })
        const original = sys.read(h).data.saved
        source.n = 2
        await sys.send(h, { type: 'GO' })
        const newer = sys.read(h).data.row
        assert.notEqual(newer, original)
        await sys.send(h, { type: 'GO' })
        assert.equal(sys.read(h).data.row, newer)
        if (restore) source.n = 1
        await sys.send(h, { type: 'ADD', item: source })
        assert.equal(sys.read(h).data.saved, restore ? original : newer)
      },
    )
  for (const depth of [1, 2, 3])
    for (const nested of [false, true])
      check('unchanged editable row across ' + depth + ' calls, nested=' + nested, async (sys) => {
        const data = { items: [], focus: null }
        const source = nested ? { id: 1, child: { n: 2 } } : { id: 1 }
        const base = state()({
          data,
          on: {
            FOCUS: ({ item }) => ({
              data(d) {
                d.focus = item
              },
            }),
          },
        })
        let held = source
        const h = sys.start(
          's',
          state()({
            data,
            on: {
              ADD: ({ item }) => ({ data: { items: [item] } }),
              STAGE(_, s) {
                held = base.on.FOCUS({ type: 'FOCUS', item: held }, s).data.focus
              },
              REMOVE: ({ item }, s) => ({ data: { items: s.data.items.filter((x) => x !== item) } }),
            },
          }),
        )
        await sys.send(h, { type: 'ADD', item: source })
        for (let i = 0; i < depth; i++) await sys.send(h, { type: 'STAGE' })
        assert.deepEqual(held, source)
        await sys.send(h, { type: 'REMOVE', item: held })
        assert.deepEqual(sys.read(h).data.items, [])
      })

  for (const depth of [1, 3])
    for (const kind of ['edit', 'nested edit', 'restored', 'refused', 'another system']) {
      check('a copy of a copy respects ' + kind + ' through ' + depth + ' more calls', async (sys, defects) => {
        const source = { id: 1, child: { n: 0 } }
        const data = { row: null, original: null }
        let held = source
        const inner = assigning(data, () => held)
        const def = state()({
          data,
          on: {
            STAGE(e, s) {
              held = inner.on.GO(e, s).data.row
            },
            ADD: (e) => ({ data: { original: e.item } }),
            READ: (e) => ({ data: { row: e.item } }),
            INSPECT: () => {},
          },
        })
        const h = sys.start('s', def)
        await sys.send(h, { type: 'ADD', item: source })
        await sys.send(h, { type: 'STAGE' })
        const first = held
        if (kind === 'nested edit') {
          first.child.n = source.child.n = 1
        } else {
          first.id = 2
          if (kind === 'edit') source.id = 2
          if (kind === 'restored') await sys.send(h, { type: 'INSPECT', item: first })
          if (kind === 'refused') {
            await sys.send(h, { type: 'INSPECT', item: first, bad: new Map() })
            assert.match(defects.shift(), /bad.*Map/)
          }
          if (kind === 'another system') {
            const other = runtime(kernel)({ clock: manualClock() })
            await other.send(other.start('s', def), { type: 'INSPECT', item: first })
            other.close()
          }
          if (kind !== 'edit') first.id = 1
        }
        await sys.send(h, { type: 'ADD', item: source })
        for (let i = 0; i < depth; i++) await sys.send(h, { type: 'STAGE' })
        await sys.send(h, { type: 'READ', item: held })
        const { row, original } = sys.read(h).data
        assert.deepEqual(row, original)
        assert.equal(row === original, kind === 'refused' || kind === 'another system')
        await sys.send(h, { type: 'READ', item: first })
        assert.equal(sys.read(h).data.row, row)
      })
    }

  for (const trial of ['reroot', 'abort', 'fork']) {
    test(name + ' / a nearer edit on another version cannot hide a restored copy, ' + trial, () => {
      const data = { row: null }
      const inner = state()({
        data,
        on: {
          GO: ({ x }) => ({
            data(d) {
              d.row = x
            },
          }),
        },
      })
      const copy = (x) => inner.on.GO({ type: 'GO', x }, { data, raise: () => {} }).data.row
      const history = new History(kernel)
      const source = { n: 1 }
      const original = history.take(source)
      const prior = trial === 'reroot' ? history.fork() : undefined
      const first = copy(source)
      first.n = 2
      history.take(first)
      first.n = 1
      const second = copy(first)
      if (prior) prior.take({ n: 0 })
      const middle = copy(second)
      if (!prior) {
        if (trial === 'abort') history.begin()
        const other = trial === 'fork' ? history.fork() : history
        second.n = 3
        other.take(second)
        second.n = 1
      }
      const last = copy(middle)
      if (trial === 'abort') history.finish(false)
      const final = history.take(last)
      assert.notEqual(final, original)
      assert.equal(history.take(first), final)
    })
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / compacting a long chain preserves every live observation and branch', async () => {
    const base = { row: null }
    let latest = { n: 1 }
    const inner = assigning(base, () => latest)
    const pass = () => {
      latest = inner.on.GO({ type: 'GO' }, { data: base }).data.row
    }
    const left = new History(kernel)
    const right = new History(kernel)
    const first = left.take(latest)
    const other = right.take(latest)
    pass()
    latest.n = 2
    left.take(latest)
    latest.n = 1
    const restored = left.take(latest)
    assert.notEqual(restored, first)
    const branch = left.fork()
    pass()
    latest.n = 3
    branch.take(latest)
    latest.n = 1
    const branchRow = branch.take(latest)
    assert.notEqual(branchRow, restored)
    pass()
    const live = latest
    pass()
    const released = new WeakRef(latest)
    v8.setFlagsFromString('--expose-gc')
    const gc = vm.runInNewContext('gc')
    for (let batch = 0; batch < 4; batch++) {
      for (let i = 0; i < 200; i++) pass()
      await turn()
      gc()
    }
    assert.equal(released.deref(), undefined)
    live.n = 4
    right.take(live)
    live.n = 1
    const late = right.take(live)
    assert.notEqual(late, other)
    assert.equal(right.take(latest), late)
    assert.equal(branch.take(latest), branchRow)
    assert.equal(left.take(latest), restored)
  })
}
