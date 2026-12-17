import { test } from 'node:test'
import assert from 'node:assert/strict'
import { History, execute } from '../../contract/ownership.ts'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

for (const kernel of [reference, core]) {
  const name = kernel === core ? 'core' : 'reference'

  test(name + ' replay keeps the history at execution even if the original source is restored', () => {
    const x = { n: 0 }
    const def = define({
      data: { kept: x, same: null },
      on: {
        CHECK: (_e, { raise }) => void raise({ type: 'COMPARE', x }),
        COMPARE: (e, { data }) => ({ data: { same: e.x === data.kept } }),
      },
    })
    const base = new History(kernel)
    const state = execute(base, kernel, kernel.create(), { at: 1, kind: 'start', ref: 's', state: def }).config
    const event = { type: 'CHECK' }
    const captured = base.take(event)
    event.type = 'IGNORE'
    const input = { at: 2, kind: 'event', to: 's', event: captured }
    const result = (h) => kernel.read(execute(h, kernel, state, input).config, 's').data.same
    assert.equal(result(base.fork()), true)
    const branch = base.fork()
    x.n = 1
    branch.take(x)
    x.n = 0
    assert.equal(result(branch.fork()), false)
    assert.equal(result(base.fork()), true)
    assert.equal(result(branch.fork()), false)
    assert.equal(kernel.read(state, 's').data.same, null)
  })

  test(name + ' alternating branches preserve old snapshots and transactional undo', () => {
    const x = { n: 0, nested: { k: 1 } }
    const h = new History(kernel)
    const first = h.take(x)
    const checkpoint = h.fork()
    for (let i = 1; i <= 20000; i++) {
      x.n = i
      h.take(x)
    }
    const last = h.take(x)
    for (let i = 0; i < 3; i++) {
      x.n = 0
      assert.equal(checkpoint.take(x), first)
      x.n = 20000
      assert.equal(h.take(x), last)
    }
    for (const live of [new History(kernel), h]) {
      const prev = live.take(x)
      live.begin()
      x.n++
      const changed = live.take(x)
      x.n++
      live.take(x)
      live.finish(false)
      x.n -= 2
      assert.equal(live.take(x), prev)
      live.begin()
      x.n++
      const next = live.take(x)
      live.finish(true)
      assert.equal(live.take(x), next)
      assert.notEqual(next, changed)
    }
  })
  test(name + ' defaults from two definitions never overwrite an intervening observation', () => {
    const x = { v: 0 }
    const a = define({ data: { x } })
    const b = define({ data: { x } })
    const h = new History(kernel)
    const first = h.defaults(a.data.x)
    assert.equal(first, h.defaults(b.data.x))
    x.v++
    const newer = h.take(x)
    assert.equal(h.defaults(a.data.x), first)
    assert.equal(h.take(x), newer)
    const late = new History(kernel)
    const seen = late.take(x)
    assert.equal(late.defaults(a.data.x).v, 0)
    assert.equal(late.take(x), seen)
  })
  test(name + ' a checkpoint taken in a speculative attempt survives a later abort', () => {
    const h = new History(kernel)
    const x = { n: 0 }
    const first = h.take(x)
    h.begin()
    x.n++
    const inside = h.take(x)
    const checkpoint = h.fork()
    x.n++
    h.take(x)
    h.finish(false)
    x.n = 0
    assert.equal(h.take(x), first)
    x.n = 1
    assert.equal(checkpoint.take(x), inside)
  })

  test(name + ' new definitions keep an owned default even through nested lists', () => {
    const history = new History(kernel)
    const x = history.take({ n: 1 })
    const def = define({ data: { x, child: { list: [x] } } })
    for (const reader of [kernel, kernel === core ? reference : core]) {
      const h = new History(reader)
      const cfg = execute(h, reader, reader.create(), { kind: 'start', at: 1, ref: 's', state: def }).config
      const data = reader.read(cfg, 's').data
      assert.equal(data.x, data.child.list[0])
      assert.equal(data.x, h.take(x))
      assert.equal(data.x === x, reader === kernel)
    }
  })

  test(name + ' a lost intermediate copy cannot resurrect an earlier version at any depth', () => {
    const h = new History(kernel)
    const child = { n: 0 }
    const parent = { child }
    const first = h.take(parent)
    child.n++
    h.take(parent)
    // Force the miss a weak last-snapshot cache could see without relying on a particular GC schedule.
    h.version.table.delete(parent)
    h.version.table.delete(child)
    child.n--
    const restored = h.take(parent)
    assert.notEqual(first, restored)
    assert.notEqual(first.child, restored.child)
    assert.equal(restored, h.take(parent))
  })

  test(name + ' identity depends on symbols, hidden fields, holes, prototype, key order and Object.is', () => {
    const h = new History(kernel)
    const sym = Symbol('key')
    const list = []
    list.length = 4
    const source = Object.create(null)
    Object.defineProperty(source, '__proto__', { value: list, enumerable: true })
    Object.defineProperty(source, sym, { value: NaN, enumerable: false, configurable: true })
    source.a = 1
    source.b = 0
    let snapshot = h.take(source)
    assert.equal(snapshot, h.take(source))
    assert.equal(Object.getPrototypeOf(snapshot), null)
    assert.equal(snapshot.__proto__.length, 4)
    assert.ok(!(2 in snapshot.__proto__))
    for (const edit of [
      () => {
        source.b = -0
      },
      () => {
        list[2] = undefined
      },
      () => {
        delete source.a
        source.a = 1
      },
      () => Object.defineProperty(source, sym, { enumerable: true }),
      () => Object.setPrototypeOf(source, Object.prototype),
    ]) {
      edit()
      const next = h.take(source)
      assert.notEqual(next, snapshot)
      assert.equal(next, h.take(source))
      assert.deepEqual(Reflect.ownKeys(source), Reflect.ownKeys(next))
      snapshot = next
    }
    assert.ok(2 in snapshot.__proto__)
    assert.equal(Object.getPrototypeOf(snapshot), Object.prototype)
  })
}
