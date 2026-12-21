// node --expose-gc tools/holds-bench.mjs /path/to/base .
// A prior checkout with no changing holds runs the one-field control only.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { emit, isolated } from './bench-checkouts.mjs'

const roots = process.argv.slice(2)
assert.ok(global.gc && roots.length, 'use --expose-gc with one or more checkouts')
await isolated(roots, async (root) => {
  emit({ node: process.version, unit: 'microseconds per edit', rounds: 7 })
  const read = (file) => import(pathToFileURL(resolve(root, file)))
  const { define } = await read('contract/index.ts')
  const { History, execute } = await read('contract/ownership.ts')
  for (const name of ['core', 'reference']) {
    const kernel = (await read(name + '/index.ts'))[name]
    function run(others, width, mode, count) {
      let selections = 0,
        captures = 0
      const methods = { acquire() {}, update() {}, release() {} }
      const holds = {}
      const rows = Array.from({ length: width }, (_, i) => i)
      if (mode !== 'control') {
        for (let i = 0; i < others; i++)
          holds['quiet' + i] = { ...methods, from: ['quiet'], args: (d) => (selections++, d.quiet) }
        holds.live = {
          ...methods,
          from: ['n', 'rows'],
          args: (d) => {
            selections++
            return new Proxy(
              { key: d.n, values: mode === 'fresh' ? [...d.rows] : d.rows },
              {
                ownKeys(obj) {
                  captures++
                  return Reflect.ownKeys(obj)
                },
              },
            )
          },
        }
      }
      const state = define({
        data: { n: 0, quiet: 0, extra: 0, rows },
        holds,
        on: {
          TICK: (_, s) => ({ data: { n: s.data.n + 1 } }),
          OTHER: (_, s) => ({ data: { extra: s.data.extra + 1 } }),
        },
      })
      const history = new History(kernel)
      let config = kernel.create()
      let at = 0
      function step(body) {
        const result = execute(history, kernel, config, { at: ++at, ...body })
        config = result.config
        return result.outputs
      }
      const first = step({ kind: 'start', ref: 's', state })
      for (const out of first)
        if (out.kind === 'acquire') step({ kind: 'acquired', hold: out.hold, outcome: { ok: true } })
      const tick = { kind: 'event', to: 's', event: { type: mode === 'unrelated' ? 'OTHER' : 'TICK' } }
      let requests = 0
      const repeat = () => {
        for (let i = 0; i < count; i++) {
          for (const output of step(tick))
            if (output.kind === 'update' || output.kind === 'release' || output.kind === 'acquire') requests++
        }
      }
      // No scheduler invocation during churn. Hold the first update, count any further requests.
      const update = step(tick).filter((o) => o.kind === 'update')
      assert.equal(update.length, ['fresh', 'owned'].includes(mode) ? 1 : 0)
      repeat()
      const kept = kernel.size(config)
      const samples = []
      selections = captures = 0
      for (let i = 0; i < 7; i++) {
        global.gc()
        const start = performance.now()
        repeat()
        samples.push(((performance.now() - start) * 1000) / count)
      }
      assert.equal(kernel.size(config), kept)
      assert.equal(requests, 0)
      assert.equal(selections, count * 7 * update.length)
      assert.equal(captures, selections)
      if (update.length) {
        const { operation, hold } = update[0]
        const latest = step({ kind: 'updated', hold, operation, outcome: { ok: true } }).filter(
          (o) => o.kind === 'update',
        )
        assert.equal(latest.length, 1)
        assert.equal(latest[0].input.key, count * 8 + 1)
      }
      samples.sort((a, b) => a - b)
      emit({
        root,
        name,
        mode,
        others,
        width,
        edits: count * 7,
        selections,
        captures,
        extraRequests: requests,
        us: samples.map((t) => +t.toFixed(2)),
      })
    }
    run(0, 0, 'control', 15000)
    if (process.env.CONTROL) continue
    if (!existsSync(resolve(root, 'contract/selection.ts'))) continue
    for (const others of [1, 100, 1000]) {
      const count = name === 'reference' ? Math.min(800, Math.max(20, Math.ceil(3000 / others))) : 1000
      run(others, 1, 'unrelated', count)
      run(others, 1, 'owned', count)
    }
    for (const width of [100, 1000]) for (const mode of ['owned', 'fresh']) run(1, width, mode, 300)
  }
})
