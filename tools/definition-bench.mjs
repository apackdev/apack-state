// node --expose-gc tools/definition-bench.mjs [--smoke] /path/to/master .
// Repeat with the checkouts reversed. Wall and CPU are microseconds per operation.
// Retained bytes per root include its children, with one live configuration and no logs.
// The shared-list case measures the bytes added to an already built definition after its run is discarded.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { emit, isolated } from './bench-checkouts.mjs'

const roots = process.argv.slice(2)
const smoke = roots[0] === '--smoke'
if (smoke) roots.shift()
assert.ok(global.gc && roots.length, 'use --expose-gc and supply at least one checkout')
const rounds = smoke ? 3 : 7
const warmupRounds = smoke ? 1 : 2

const edit = (_, { data }) => ({ data: { n: data.n + 1 } })
const scalar = () => ({ data: { n: 0 }, on: { EDIT: edit } })
const table = (names, make) => Object.fromEntries(names.map((name) => [name, make(name)]))

// The same 21 states and one prebuilt child, with builders for the typed door
// and the corresponding plain declarations for define. Build the sources untimed.
const tree = (child, typed) => ({
  data: { n: 0 },
  initial: 'files',
  states: table(['files', 'search', 'history', 'issues'], (page) => ({
    data: { page },
    starts: typed ? (start) => ({ editor: start({ state: child }) }) : { editor: { state: child } },
    initial: 'idle',
    states: table(['idle', 'editing', 'saving', 'failed'], (mode) => {
      const save = { work: () => true }
      const pause = { after: 300, expired: () => {} }
      return {
        data: { mode, selection: { start: 0, end: 0 } },
        on: { EDIT: edit },
        calls: typed ? ({ single }) => ({ save: single(save) }) : { save: { kind: 'single', ...save } },
        arms: typed ? ({ single }) => ({ pause: single(pause) }) : { pause },
      }
    }),
  })),
})

const collect = async () => {
  for (let i = 0; i < 3; i++) {
    await turn()
    global.gc()
  }
  return process.memoryUsage().heapUsed
}

const measure = async (meta, count, sample) => {
  const samples = []
  for (let i = -warmupRounds; i < rounds; i++) {
    const result = await sample(count)
    if (i >= 0) samples.push(result)
  }
  const median = (key) => samples.map((s) => s[key]).sort((a, b) => a - b)[Math.floor(rounds / 2)]
  const medians = Object.fromEntries(Object.keys(samples[0]).map((key) => [key, median(key)]))
  emit({ ...meta, count, ...medians, samples })
}

const timed = (prepare, check) => async (count) => {
  const run = prepare(count)
  await collect()
  let last
  const cpu = process.cpuUsage()
  const then = performance.now()
  for (let i = 0; i < count; i++) last = run(i)
  const elapsed = performance.now() - then
  const delta = process.cpuUsage(cpu)
  check(last)
  return { wall: (elapsed * 1000) / count, cpu: (delta.user + delta.system) / count }
}

await isolated(roots, async (root) => {
  emit({ node: process.version, roots: [root], smoke, rounds, warmupRounds })
  const read = (name) => import(pathToFileURL(resolve(root, name + '/index.ts')))
  const { state } = await read('package')
  const { define, defined } = await read('contract')
  const child = state()(scalar())
  for (const name of ['scalar', 'tree']) {
    const nested = name === 'tree'
    const count = smoke ? 4 : nested ? 64 : 2000
    const source = nested ? tree(child, true) : scalar()
    const raw = nested ? tree(child, false) : scalar()
    const make = () => state()(source)
    const check = (def) => assert.ok(defined(def) && Object.isFrozen(def.data))
    await measure(
      { root, name, phase: 'define' },
      count,
      timed(() => () => define(raw), check),
    )
    await measure(
      { root, name, phase: 'state' },
      count,
      timed(() => make, check),
    )

    for (const kernel of ['core', 'reference']) {
      const k = (await read(kernel))[kernel]
      const meta = { root, name, kernel }
      // Branch from an empty configuration so timed starts never grow a map of prior roots.
      const empty = k.create()
      const start = (state, config = empty, ref = 's') => k.step(config, { kind: 'start', ref, state, at: 1 })
      const verify = ({ config, outputs }) => {
        assert.deepEqual(
          outputs.filter((o) => o.kind === 'defect'),
          [],
        )
        const value = k.read(config, 's')
        assert.equal(value.at, nested ? 'files.idle' : '')
        assert.equal(value.data.n, 0)
        if (nested) {
          assert.equal(value.pending.save, false)
          assert.equal(value.armed.pause, false)
          assert.equal(k.read(config, 's/editor').data.n, 0)
        }
        const next = k.step(config, { kind: 'event', to: 's', event: { type: 'EDIT' }, at: 2 })
        assert.equal(k.read(next.config, 's').data.n, 1)
        assert.equal(k.read(config, 's').data.n, 0)
      }
      verify(start(define(raw)))
      const first = (n) => {
        const defs = Array.from({ length: n }, make)
        assert.equal(new Set(defs).size, n)
        return (i) => start(defs[i])
      }
      await measure({ ...meta, phase: 'first' }, count, timed(first, verify))
      const shared = make()
      verify(start(shared))
      await measure(
        { ...meta, phase: 'repeat' },
        count * 4,
        timed(() => () => start(shared), verify),
      )
      await measure({ ...meta, phase: 'retained' }, smoke ? 8 : 256, async (n) => {
        const before = await collect()
        let config = empty
        for (let i = 0; i < n; i++) config = start(shared, config, 'r' + i).config
        const bytes = ((await collect()) - before) / n
        assert.equal(Object.keys(k.snapshot(config)).length, n * (nested ? 2 : 1))
        return { bytes }
      })
    }
  }

  // A repeated list should cost one normalized list per definition. Include
  // first-start time and the private view left behind after all runs go away.
  const postpones = Array.from({ length: 256 }, (_, i) => 'LATER' + i)
  const pages = Array.from({ length: 100 }, (_, i) => 'p' + i)
  const data = { n: 0 }
  const shared = { initial: 'p0', states: table(pages, () => ({ data, postpones })) }
  const { core } = await read('core')
  const config = core.create()
  const make = (count) => Array.from({ length: count }, () => define(shared))
  const start = (state) => core.step(config, { kind: 'start', ref: 's', state, at: 1 })
  const meta = { root, name: 'shared-list', kernel: 'core' }
  const count = smoke ? 2 : 32
  await measure(
    { ...meta, phase: 'first' },
    count,
    timed(
      (n) => {
        const defs = make(n)
        return (i) => start(defs[i])
      },
      (last) => assert.equal(core.read(last.config, 's').at, 'p0'),
    ),
  )
  await measure({ ...meta, phase: 'view' }, count, async (n) => {
    const defs = make(n)
    const before = await collect()
    for (const def of defs) start(def)
    const bytes = ((await collect()) - before) / n
    for (const def of defs) assert.equal(def.states.p0.postpones, def.states.p99.postpones)
    return { bytes }
  })
})
