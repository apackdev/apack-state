// Both low-level stepping and instrumented execution must keep the same identity decisions.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { execute, History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

const state = define({
  data: { xs: [] },
  on: {
    ADD: ({ x }, { data }) => ({ data: { xs: [...data.xs, x] } }),
    REMOVE: ({ x }, { data }) => ({ data: { xs: data.xs.filter((v) => v !== x) } }),
    INSPECT: () => {},
  },
})
const start = { kind: 'start', ref: 's', state, at: 1 }
const event = (type, x, at) => ({ kind: 'event', to: 's', event: { type, x }, at })
const instrument = (k) => ({ ...k, step: (config, input, unit) => k.step(config, { ...input }, unit) })

for (const [name, k] of Object.entries({ core, reference })) {
  const items = (config) => k.read(config, 's').data.xs
  const wrapped = instrument(k)
  for (const mode of ['bare', 'explicit', 'wrapped']) {
    test(name + ': ' + mode + ' steps share unchanged sources and isolate discarded branches', () => {
      const x = { n: 1 }
      const step = (history, config, input) =>
        (mode === 'bare' ? k.step(config, input) : execute(history, mode === 'explicit' ? k : wrapped, config, input))
          .config
      const h = new History(k)
      const first = step(h, k.create(), start)
      const added = step(h, first, event('ADD', x, 2))
      const remove = event('REMOVE', x, 4)
      const retained = items(added)[0]
      assert.notEqual(retained, x)
      assert.deepEqual(items(step(h.fork(), added, remove)), [])
      assert.equal(items(step(h.fork(), added, event('REMOVE', { n: 1 }, 4)))[0], retained)

      // Replaying the same input from the earlier configuration must still remove the item.
      // A branch that captured an intervening edit has a different last snapshot.
      const branch = h.fork()
      x.n++
      const inspected = step(branch, added, event('INSPECT', x, 3))
      x.n--
      assert.equal(items(step(branch.fork(), inspected, remove))[0], retained)
      assert.deepEqual(items(step(h.fork(), added, remove)), [])
      assert.equal(items(step(branch.fork(), inspected, remove))[0], retained)
      assert.equal(items(added)[0], retained)
    })
  }

  test(name + ': a wrapped step shares the caller’s provisional history and its rollback', () => {
    const h = new History(wrapped)
    const x = { n: 1 }
    const first = execute(h, wrapped, k.create(), start).config
    const added = execute(h, wrapped, first, event('ADD', x, 2)).config
    const retained = items(added)[0]
    assert.equal(h.take(x), retained)
    h.begin()
    x.n++
    const discarded = execute(h, wrapped, added, event('ADD', x, 3)).config
    assert.equal(h.take(x), items(discarded)[1])
    h.finish(false)
    x.n--
    assert.deepEqual(items(execute(h, wrapped, added, event('REMOVE', x, 3)).config), [])
  })

  test(name + ': nested instrumentation restores the outer history even after a throw', () => {
    const h = new History(k)
    const x = { n: 1 }
    const first = execute(h, k, k.create(), start).config
    const config = execute(h, k, first, event('ADD', x, 2)).config
    const inner = new History(k)
    const nested = []
    const probe = new Error('instrumentation failed')
    const failing = {
      ...k,
      step() {
        throw probe
      },
    }
    const outer = {
      ...k,
      step: (cfg, input, unit) => {
        assert.throws(() => execute(inner, failing, cfg, input), probe)
        assert.equal(items(execute(inner, wrapped, cfg, input).config).length, 1)
        // A plain call made inside an intervening execution is a separate branch,
        // even if it happens to use the configuration about to be delegated.
        execute(inner, k, cfg, input, (run) => {
          nested.push(items(k.step(cfg, input).config).length)
          return run()
        })
        return k.step(cfg, { ...input }, unit)
      },
    }
    assert.deepEqual(items(execute(h, outer, config, event('REMOVE', x, 3)).config), [])
    assert.deepEqual(nested, [1])
  })
}
