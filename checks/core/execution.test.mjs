// Both low-level stepping and instrumented execution must keep the same identity decisions.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { registerMirror } from '../../contract/mirrors.ts'
import { execute, History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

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
  const decorated = { ...wrapped, create: (...args) => k.create(...args) }

  test(name + ': a method-only decorator can still identify a kernel by either original method', () => {
    const methods = Object.fromEntries(Object.entries(decorated))
    for (const key of ['create', 'step']) {
      const partial = { ...methods, [key]: k[key] }
      const history = new History(partial)
      const first = execute(history, partial, partial.create(), start).config
      const x = { n: 1 }
      const added = execute(history, partial, first, event('ADD', x, 2)).config
      assert.equal(history.take(x), items(added)[0])
    }
    assert.throws(() => new History(methods), /execution capability/)
    assert.throws(() => execute(new History(k), methods, k.create(), start), /execution capability/)
  })

  test(name + ': method-only proxies can reject symbol reads', async (t) => {
    const instrumentation = new Proxy(wrapped, {
      get(target, key) {
        if (typeof key !== 'string') throw new Error('not a method')
        return Reflect.get(target, key)
      },
    })
    const sys = runtime(instrumentation)({ clock: manualClock() })
    t.after(() => sys.close())
    const h = sys.start('s', state)
    const x = { n: 1 }
    await sys.send(h, { type: 'ADD', x })
    await sys.send(h, { type: 'REMOVE', x })
    assert.deepEqual(sys.read(h).data.xs, [])
  })

  test(name + ': a runtime can wrap both create and step', async (t) => {
    const sys = runtime(decorated)({ clock: manualClock() })
    t.after(() => sys.close())
    const h = sys.start('s', state)
    const x = { n: 1 }
    await sys.send(h, { type: 'ADD', x })
    assert.deepEqual(sys.read(h).data.xs, [x])
    await sys.send(h, { type: 'REMOVE', x })
    assert.deepEqual(sys.read(h).data.xs, [])
  })

  for (const [onAdd, onRemove] of [
    [decorated, k],
    [k, decorated],
  ]) {
    const operation = onAdd === decorated ? 'add' : 'remove'
    test(name + ': wrapping create and step for ' + operation + ' shares the chosen history on replay', () => {
      const history = new History(k)
      const x = { n: 1 }
      const first = execute(history, decorated, decorated.create(), start).config
      const added = execute(history, onAdd, first, event('ADD', x, 2)).config
      assert.equal(history.fork().take(x), items(added)[0])
      const replay = history.fork()
      const remove = event('REMOVE', x, 3)
      assert.deepEqual(items(execute(history, onRemove, added, remove).config), [])
      assert.deepEqual(items(execute(replay, k, added, remove).config), [])
    })
  }

  for (const nested of [false, true]) {
    test(name + ': an input cannot resolve its own mirror to hide a cycle, nested=' + nested, () => {
      const cfg = k.step(k.create(), start).config
      const raw = event('ADD', 1, 7)
      const input = new Proxy(raw, {})
      let resolved = 0
      registerMirror(input, () => {
        resolved++
        return { type: 'ADD', x: 2 }
      })
      if (nested) raw.event.x = input
      else raw.event = input
      const result = k.step(cfg, input)
      assert.equal(resolved, 0)
      assert.deepEqual(items(result.config), [])
      assert.match(result.outputs.find((o) => o.kind === 'defect').message, /event(\.x)? holds itself/)
    })
  }
  test(name + ': a bare event reads every descriptor once, even after its last required field', () => {
    const cfg = k.step(k.create(), start).config
    const x = { n: 1 }
    const input = { origin: x, ...event('ADD', x, 7), run: undefined }
    const inspected = []
    const observe = () =>
      new Proxy(input, {
        ownKeys: (target) => Reflect.ownKeys(target).reverse(),
        getOwnPropertyDescriptor(target, key) {
          inspected.push(key)
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
        get: () => assert.fail('read through property access'),
      })
    const result = k.step(cfg, observe())
    assert.deepEqual(inspected, Object.keys(input).reverse())
    const log = result.outputs.find((o) => o.kind === 'log').step
    assert.equal(log.now, 7)
    assert.equal(log.handled[0].origin, items(result.config)[0])
    assert.notEqual(log.handled[0].origin, x)
    const stale = k.step(cfg, { ...input, run: -1 })
    assert.equal(stale.config, cfg)
    assert.equal(stale.outputs[0].about, 'ignored')
    let reads = 0
    for (const bad of [
      { ...input, to: 1 },
      {
        ...input,
        get extra() {
          return ++reads
        },
      },
      Object.defineProperty({ ...input }, 'to', { enumerable: false }),
      Object.defineProperty({ ...input }, 'event', { enumerable: false }),
    ]) {
      const rejected = k.step(cfg, bad)
      assert.equal(rejected.config, cfg)
      assert.equal(rejected.outputs[0].kind, 'defect')
    }
    assert.equal(reads, 0)
  })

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

  for (const copy of [false, true]) {
    test(name + ': only the returned decorated step advances history, copied=' + copy, () => {
      const h = new History(k)
      const x = { n: 1 }
      const first = execute(h, k, k.create(), start).config
      const added = execute(h, k, first, event('ADD', x, 2)).config
      const retained = items(added)[0]
      const remove = event('REMOVE', x, 4)
      const inspect = (cfg) => {
        x.n = 2
        k.step(cfg, event('INSPECT', x, 3))
        x.n = 1
      }
      for (const before of [true, false]) {
        const decorator = {
          ...k,
          step(cfg, input) {
            if (before) inspect(cfg)
            const selected = k.step(cfg, { ...input })
            if (!before) inspect(cfg)
            return copy ? { ...selected } : selected
          },
        }
        const replay = h.fork()
        assert.deepEqual(items(execute(h, decorator, added, remove).config), [])
        assert.equal(h.take(x), retained)
        assert.deepEqual(items(execute(replay, k, added, remove).config), [])
      }
    })

    test(name + ': a decorator can select the first of two no-step results, copied=' + copy, () => {
      const h = new History(k)
      const x = { n: 1 }
      const retained = h.take(x)
      const config = k.create()
      const decorator = {
        ...k,
        step(cfg, input) {
          const chosen = k.step(cfg, input)
          x.n++
          const discarded = k.step(cfg, { ...input })
          x.n--
          assert.equal(discarded.config, chosen.config)
          return copy ? { ...chosen } : chosen
        },
      }
      const result = execute(h, decorator, config, { kind: 'progress', work: 99, updates: [x], at: 1 })
      assert.equal(result.config, config)
      assert.equal(h.take(x), retained)
    })
  }

  test(name + ': a decorator that throws after delegating leaves its caller’s history untouched', () => {
    const h = new History(k)
    const x = { n: 1 }
    const first = execute(h, k, k.create(), start).config
    const retained = h.take(x)
    const error = new Error('discard the probe')
    const decorator = {
      ...k,
      step(cfg, input) {
        k.step(cfg, input)
        throw error
      },
    }
    x.n++
    assert.throws(() => execute(h, decorator, first, event('ADD', x, 2)), error)
    x.n--
    assert.equal(h.take(x), retained)
  })

  test(name + ': a returned branch stays provisional until commit and is replayable after abort', () => {
    const h = new History(k)
    const x = { n: 1 }
    const y = { n: 1 }
    const first = execute(h, k, k.create(), start).config
    const originalX = h.take(x)
    const originalY = h.take(y)
    const decorator = {
      ...k,
      step(cfg, input) {
        const selected = k.step(cfg, input)
        x.n++
        k.step(cfg, input)
        x.n--
        return { config: selected.config, outputs: [...selected.outputs] }
      },
    }
    x.n++
    y.n++
    h.begin()
    const beforeStep = h.take(y)
    const added = execute(h, decorator, first, event('ADD', x, 2)).config
    const inside = h.fork()
    assert.equal(h.take(x), items(added)[0])
    h.finish(false)
    assert.equal(inside.take(y), beforeStep)
    assert.deepEqual(items(execute(inside, k, added, event('REMOVE', x, 3)).config), [])
    x.n--
    y.n--
    assert.equal(h.take(x), originalX)
    assert.equal(h.take(y), originalY)
    x.n++
    h.begin()
    const kept = execute(h, decorator, first, event('ADD', x, 2)).config
    h.finish(true)
    assert.equal(h.take(x), items(kept)[0])
    assert.notEqual(items(kept)[0], items(added)[0])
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
