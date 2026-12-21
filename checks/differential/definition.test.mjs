import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { bench, of } from '../../conformance/bench.ts'
import { declarationsOf } from '../../contract/definition.ts'
import { define, defined, detached } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

test('both kernels use the same declarations across starts, with independent runs and data', (t) => {
  const row = { n: 1 }
  const names = Object.assign(['LATER'], { every: 0 })
  const leaf = {
    postpones: names,
    on: { INC: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
  }
  const state = define({
    data: { row, n: 0 },
    initial: 'a',
    states: { a: leaf, b: leaf },
  })
  row.n = 99
  names[0] = 'INC'
  assert.equal(state.states.a, state.states.b)
  assert.equal(state.states.a.postpones.every, 0)
  const sources = new Set([state, state.states, state.states.a, state.states.a.on])
  const keys = Object.keys
  const reads = new Map()
  t.mock.method(Object, 'keys', (value) => {
    if (sources.has(value)) reads.set(value, 1 + (reads.get(value) ?? 0))
    return keys(value)
  })
  for (const kernel of [core, reference, reference, core]) {
    const b = bench(kernel)
    for (const ref of ['x', 'y']) {
      assert.deepEqual(of(b.start(ref, state), 'defect'), [])
      assert.equal(b.read(ref).data.row.n, 1)
    }
    b.event('x', 'INC')
    assert.equal(b.read('x').data.n, 1)
    assert.equal(b.read('y').data.n, 0)
  }
  for (const value of sources) assert.ok((reads.get(value) ?? 0) <= 1, 'repeated declaration walk')
})

test('siblings reuse declaration tables and lists only where their fields have the same meaning', () => {
  const names = Object.assign(['editor'], { every: 0 })
  const child = { data: { n: 1 } }
  const shared = { editor: { state: child, from: names } }
  const sibling = () => ({ data: shared, postpones: names, starts: shared })
  const root = define({ initial: 'a', states: { a: sibling(), b: sibling() } })
  for (const kernel of [core, reference]) {
    const run = bench(kernel)
    assert.deepEqual(of(run.start('x', root), 'defect'), [])
    assert.equal(run.read('x/editor').data.n, 1)
  }
  const { a, b } = declarationsOf(root).states

  assert.notEqual(a, b)
  assert.equal(a.postpones, b.postpones)
  assert.equal(a.data, b.data)
  assert.equal(a.starts, b.starts)
  assert.notEqual(a.data, a.starts)
  assert.equal(a.data.editor, root.states.a.data.editor)
  assert.equal(a.data.editor.from.every, 0)
  assert.equal(a.starts.editor.from, a.postpones)
  assert.equal(a.postpones.every, Array.prototype.every)
  assert.equal(a.starts.editor.state, declarationsOf(root.states.a.starts.editor.state))
  for (const value of [a.data, a.starts, a.starts.editor, a.postpones]) assert.ok(Object.isFrozen(value))
})

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' checks invalid declarations at each start with the right address', () => {
    const missing = define({ initial: 'a', states: {} })
    const invalid = define({ initial: 'a', states: { a: undefined } })
    const b = bench(kernel)
    for (const ref of ['x', 'y']) {
      const failed = (value) => of(b.start(ref, value), 'defect')[0].message
      assert.ok(failed(missing).startsWith(ref + ' declares no state under states'))
      assert.ok(failed(invalid).startsWith(ref + '.a is not a definition'))
      assert.ok(failed(define({ on: [] })).includes('on'))
      assert.equal(b.read(ref), undefined)
    }
  })

  test(name + ' accepts only finished definitions, including recursive starts', () => {
    const source = { data: { row: { n: 3 } }, starts: {} }
    source.starts.self = { state: source, from: [], args: () => undefined }
    const pending = detached(source)
    assert.equal(defined(pending), false)
    const b = bench(kernel)
    assert.match(of(b.start('x', pending), 'defect')[0].message, /not built by define/)
    const state = define(pending)
    assert.equal(define(state), state)
    assert.equal(state.starts.self.state, state)
    assert.deepEqual(of(b.start('x', state), 'defect'), [])
    assert.equal(b.read('x').data.row.n, 3)
  })
}

test('a shared child keeps its declarations without retaining a discarded parent', async () => {
  const child = define({ data: { n: 1 } })
  function start() {
    const root = define({ starts: { a: { state: child }, b: { state: child } } })
    const b = bench(core)
    assert.deepEqual(of(b.start('root', root), 'defect'), [])
    const view = declarationsOf(root)
    assert.equal(view.starts.a.state, declarationsOf(child))
    assert.equal(view.starts.a.state, view.starts.b.state)
    assert.ok(Object.isFrozen(view.starts.a.state))
    return [new WeakRef(root), new WeakRef(view)]
  }
  const refs = start()
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  for (let i = 0; i < 4; i++) {
    await turn()
    gc()
  }
  for (const ref of refs) assert.equal(ref.deref(), undefined)
  assert.equal(declarationsOf(child).data.n, 1)
})
