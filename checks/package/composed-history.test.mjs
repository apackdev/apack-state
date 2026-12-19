import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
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
}
