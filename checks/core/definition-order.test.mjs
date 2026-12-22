import assert from 'node:assert/strict'
import { test } from 'node:test'
import { declarationsOf } from '../../contract/definition.ts'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { reference } from '../../reference/index.ts'

const resource = { acquire: () => 1, release: () => {} }
const changing = { ...resource, args: (data) => data.path, update: () => {} }

test('hold dependencies are detached and checked as a dense list by both doors', () => {
  for (const make of [
    (hold) => define({ holds: { watch: hold } }),
    (options) => state()({ holds: (hold) => ({ watch: hold(options) }) }),
  ]) {
    assert.throws(() => make({ ...changing, from: Array(1) }), /holds watch from has no field at 0/)
    const from = Object.assign(['path'], { every: null, [Symbol.iterator]: null })
    const def = make({ ...changing, from })
    from[0] = 'other'
    const declaration = declarationsOf(def).holds.watch
    assert.equal(Object.isFrozen(def.holds.watch.from), true)
    assert.equal(def.holds.watch.from.every, null)
    assert.equal(Object.isFrozen(declaration.from), true)
    assert.deepEqual(declaration.from, ['path'])
    assert.equal(declaration.update, changing.update)
  }
})

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': a changing hold needs visible dependencies, a selector and a callable update if supplied', () => {
    const start = (watch) => {
      const state = define({ data: { path: '' }, initial: 'child', states: { child: { holds: { watch } } } })
      return kernel.step(kernel.create(), { kind: 'start', ref: 's', state, at: 1 }).outputs
    }
    for (const [options, reason] of [
      [{ ...changing, from: 'path' }, /list of fields/],
      [{ ...changing, from: ['path', 1] }, /list of fields/],
      [{ ...changing, from: ['other'] }, /field other/],
      [{ ...resource, from: ['path'] }, /args/],
      [{ ...changing, from: ['path'], update: true }, /update/],
      [{ ...changing, from: [] }, /update/],
      [changing, /update/],
    ]) {
      const outputs = start(options)
      assert.equal(
        outputs.some((out) => out.kind === 'acquire'),
        false,
      )
      const defect = outputs.find((out) => out.kind === 'defect')
      assert.match(defect.message, /holds watch/)
      assert.match(defect.message, reason)
    }
    for (const options of [
      { ...resource, from: [] },
      { ...changing, from: ['path'] },
    ]) {
      const outputs = start(options)
      assert.equal(
        outputs.some((out) => out.kind === 'acquire'),
        true,
      )
      assert.equal(
        outputs.some((out) => out.kind === 'defect'),
        false,
      )
    }
  })

  test(name + ': data is a legal handler, answer, state and start name', () => {
    const child = {
      data: { n: 0 },
      on: { data: () => ({ data: { n: 1 } }) },
      answers: { data: (_, { data }) => data.n },
    }
    const state = define({ initial: 'data', states: { data: child }, starts: { data: { state: child } } })
    const first = kernel.step(kernel.create(), { kind: 'start', ref: 's', state, at: 1 })
    const second = kernel.step(first.config, { kind: 'event', to: 's', event: { type: 'data' }, at: 2 })
    const third = kernel.step(second.config, { kind: 'ask', name: 'data', to: 's', from: 'a', args: {}, at: 3 })
    assert.equal(kernel.read(third.config, 's').data.n, 1)
    assert.equal(kernel.read(third.config, 's/data').data.n, 0)
    assert.deepEqual(third.outputs.find((o) => o.kind === 'answer').outcome, { ok: true, value: 1 })
  })

  test(name + ': malformed declaration arrays reach the kernel for its structural diagnostic', () => {
    const entry = Object.assign([], { expired: () => {} })
    const state = define({ arms: { t: entry } })
    assert.ok(Array.isArray(state.arms.t))
    assert.equal(state.arms.t.expired, entry.expired)
    const { outputs } = kernel.step(kernel.create(), { kind: 'start', ref: 's', state, at: 1 })
    assert.match(outputs.find((o) => o.kind === 'defect').message, /arms t with no expired/)
  })
}

for (const kind of ['function', 'cycle']) {
  for (const nested of ['states', 'starts']) {
    test(nested + ': the first invalid ' + kind + ' in nested data stops inspection at its full path', () => {
      const cycle = {}
      cycle.self = cycle
      let reads = 0
      const later = new Proxy(
        {},
        {
          ownKeys() {
            reads++
            throw Error('too late')
          },
        },
      )
      const first = kind === 'function' ? () => {} : cycle
      const child = { data: { first, later } }
      const def = nested === 'states' ? { states: { data: child } } : { starts: { data: { state: child } } }
      const path = nested === 'states' ? 'states.data.data.first' : 'starts.data.state.data.first'
      assert.throws(
        () => define(def),
        (e) => e.message.includes(path + (kind === 'cycle' ? '.self' : '')),
      )
      assert.equal(reads, 0)
    })
  }
}

test('a declaration reused as a state checks its defaults from saved descriptors', () => {
  const nested = { data: { bad: () => {} } }
  let visits = 0
  const alias = new Proxy(nested, {
    ownKeys(target) {
      visits++
      return Reflect.ownKeys(target)
    },
  })
  const later = new Proxy(
    {},
    {
      ownKeys() {
        throw Error('too late')
      },
    },
  )
  assert.throws(() => define({ alias, states: { s: alias }, later }), /states\.s\.data\.bad.*function/)
  assert.equal(visits, 1)
})

test('a declaration list must cover its own indices even outside state data', () => {
  const postpones = new Proxy(['X'], {
    getOwnPropertyDescriptor(target, key) {
      const field = Reflect.getOwnPropertyDescriptor(target, key)
      return key === 'length' ? { ...field, value: 0 } : field
    },
  })
  assert.throws(() => define({ postpones }), /postpones.*length.*indices/)
})

for (const site of ['default', 'declaration', 'ancestor']) {
  test('a bad prototype reuses the constructor descriptor from an earlier ' + site, () => {
    class Misleading {}
    let reads = 0
    const target = { constructor: 0 }
    const proto = new Proxy(target, {
      getOwnPropertyDescriptor(object, key) {
        const d = Reflect.getOwnPropertyDescriptor(object, key)
        return key === 'constructor' && ++reads > 1 ? { ...d, value: Misleading } : d
      },
    })
    const bad = Object.create(proto)
    if (site === 'ancestor') target.child = bad
    const def = {
      default: { data: { earlier: proto, bad } },
      declaration: { earlier: proto, data: { bad } },
      ancestor: { data: { parent: proto } },
    }[site]
    const path = site === 'ancestor' ? 'parent.child' : 'bad'
    assert.throws(() => define(def), {
      message: "the definition's data at " + path + ' is not plain data (non-plain object)',
    })
    assert.equal(reads, 1)
  })
}
