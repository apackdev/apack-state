// node tools/composition-bench.mjs [--smoke | --steady] /path/to/master .
// Repeat with the roots reversed in a fresh process. Each JSON line reports
// microseconds per awaited runtime send. No Vue binding or forced collection.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { emit, isolated } from './bench-checkouts.mjs'

const roots = process.argv.slice(2)
const smoke = roots[0] === '--smoke'
const steady = roots[0] === '--steady'
if (smoke || steady) roots.shift()
assert.ok(roots.length, 'supply at least one checkout')
const rounds = smoke ? 3 : 7
const warmupRounds = steady ? 5 : 2

const checkout = async (root) => {
  const read = (name) => import(pathToFileURL(resolve(root, name + '.ts')))
  const { state } = await read('package/index')
  const { runtime } = await read('runtime/index')
  const { manualClock } = await read('package/testing')
  const { core } = await read('core/index')
  const { reference } = await read('reference/index')
  return { state, runtime, manualClock, core, reference }
}

const field = () => ({
  data(d) {
    d.n++
  },
})
const alias = (d) => {
  d.row.meta.n++
  d.alias = Object.freeze({ list: [d.row], meta: d.row.meta })
}
// The composed caller makes this second edit through the returned alias.
const bothEdits = (d) => {
  alias(d)
  d.row.meta.n++
}
const handlers = {
  patch: (_, s) => ({ data: { n: s.data.n + 1 } }),
  small: field,
  field,
  alias: () => ({ data: alias }),
  fresh: () => ({
    data(d) {
      const n = ++d.n
      const list = Array.from({ length: 1000 }, (_, id) => ({ id, n }))
      d.page = { list, first: list[0] }
    },
  }),
}

const setup = async (build, kernel, name, path) => {
  const { state, runtime, manualClock } = build
  const defects = []
  const sys = runtime(build[kernel])({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  const data = { n: 0, rows: [], row: { meta: { n: 0 }, kept: {} }, alias: null, page: null }
  const inner = state()({ data, on: { EDIT: handlers[name] } })
  const composed = (event, scope) => {
    const change = inner.on.EDIT(event, scope)
    if (name === 'alias') change.data.alias.list[0].meta.n++
    return change
  }
  const ordinary = name === 'alias' ? () => ({ data: bothEdits }) : handlers[name]
  const h = sys.start(
    's',
    state()({
      data,
      on: {
        LOAD: ({ rows }) => ({ data: { rows } }),
        EDIT: path === 'composed' ? composed : ordinary,
      },
    }),
  )
  const length = name === 'small' ? 0 : 10_000
  await sys.send(h, { type: 'LOAD', rows: Array.from({ length }, (_, id) => ({ id })) })
  const initial = sys.read(h).data
  assert.equal(initial.rows.length, length)
  return {
    path,
    samples: [],
    send: () => sys.send(h, { type: 'EDIT' }),
    check(steps) {
      assert.deepEqual(defects, [])
      const current = sys.read(h).data
      assert.equal(current.rows, initial.rows)
      assert.equal(current.row.kept, initial.row.kept)
      assert.equal(current.n, name === 'alias' ? 0 : steps)
      if (name === 'alias') {
        assert.equal(initial.row.meta.n, 0)
        assert.equal(current.row.meta.n, steps * 2)
        assert.equal(current.alias.list[0], current.row)
        assert.equal(current.alias.meta, current.row.meta)
      } else assert.equal(current.row, initial.row)
      if (name === 'fresh') {
        const { list, first } = current.page
        assert.equal(list.length, 1000)
        assert.equal(first, list[0])
        for (const [id, row] of list.entries()) {
          assert.equal(row.id, id)
          assert.equal(row.n, steps)
        }
      }
    },
    close: () => sys.close(),
  }
}

const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
await isolated(roots, async (root) => {
  emit({ node: process.version, roots: [root], smoke, steady, rounds, warmupRounds })
  const build = await checkout(root)
  for (const kernel of ['core', 'reference']) {
    for (const name of steady ? ['field'] : Object.keys(handlers)) {
      const count = smoke ? 3 : steady ? 25_000 : name === 'fresh' ? 10 : 5000
      const group = []
      for (const path of ['ordinary', 'composed']) group.push(await setup(build, kernel, name, path))
      for (let round = 1; round <= warmupRounds + rounds; round++) {
        for (const env of group) {
          await turn()
          const start = process.cpuUsage()
          const then = performance.now()
          for (let i = 0; i < count; i++) await env.send()
          const wall = performance.now() - then
          const cpu = process.cpuUsage(start)
          env.check(round * count)
          if (round > warmupRounds)
            env.samples.push({ wall: (wall * 1000) / count, cpu: (cpu.user + cpu.system) / count })
        }
        group.reverse()
      }
      for (const { path, samples, close } of group) {
        close()
        const wall = median(samples.map((s) => s.wall))
        const cpu = median(samples.map((s) => s.cpu))
        emit({ kernel, name, root, path, count, wall, cpu, samples })
      }
    }
  }
})
