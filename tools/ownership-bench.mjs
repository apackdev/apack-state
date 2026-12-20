// Row 18. Point this file at one or more source checkouts, all sharing the installed dependencies.
// node --expose-gc tools/ownership-bench.mjs time /path/to/baseline .
// node --expose-gc tools/ownership-bench.mjs defaults /path/to/baseline .
// node --expose-gc tools/ownership-bench.mjs field /path/to/baseline .
// node --expose-gc tools/ownership-bench.mjs steady /path/to/baseline .
// node --expose-gc tools/ownership-bench.mjs space .
// node --expose-gc tools/ownership-bench.mjs live .
// node --expose-gc tools/ownership-bench.mjs counts /path/to/baseline .
// node --expose-gc tools/ownership-bench.mjs history .
// Separate processes keep a binding import or a first mount from affecting the other cases.
// for mode in field-bare field-imported field-mounted effects-imported effects-mounted; do
//   node --expose-gc tools/ownership-bench.mjs "$mode" /path/to/baseline .
//   node --expose-gc tools/ownership-bench.mjs "$mode" . /path/to/baseline
// done
// See docs/plans/row-18/measurements.md for controls. This prints JSON lines, with no absolute timing gate.
import assert from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { resolve } from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { emit, isolated } from './bench-checkouts.mjs'

const [mode, ...roots] = process.argv.slice(2)
const unmounted = ['steady', 'field-bare', 'field-imported', 'effects-imported'].includes(mode)
const mounted = ['field-mounted', 'effects-mounted'].includes(mode)
const field = mode === 'field' || unmounted || mounted
assert.ok(
  global.gc && roots.length && (field || ['time', 'space', 'live', 'counts', 'history', 'defaults'].includes(mode)),
)

const checkout = async (root) => {
  const read = (name) => import(pathToFileURL(resolve(root, name + '.ts')))
  const { state, given } = await read('package/index')
  const { runtime } = await read('runtime/index')
  const { core } = await read('core/index')
  const { reference } = await read('reference/index')
  const { manualClock } = await read('package/testing')
  const { bench } = await read('conformance/bench')
  const build = { read, core, reference, state, given, runtime, manualClock, bench, root }
  if (mode === 'field-bare') return build
  const { vueBinding } = await read('package/vue')
  const { createApp, effectScope, version, watch } = await import('vue')
  const mount = (sys, name) => {
    const scope = effectScope(),
      app = createApp({}),
      { provide, useState } = vueBinding()
    provide(app, sys)
    const bound = scope.run(() => app.runWithContext(() => useState(name)))
    return { scope, bound }
  }

  return { ...build, mount, watch, version }
}
const rows = (length = 10_000) => Array.from({ length }, (_, id) => ({ id }))
const collect = async () => {
  for (let i = 0; i < 3; i++) {
    await turn()
    global.gc()
  }
  return process.memoryUsage().heapUsed
}

// One reader on direct and bound. The host has no reader but can still run an imported binding's hooks.
const environment = (build, kernel, path, store) => {
  const { state, runtime, manualClock, mount } = build
  const defects = []
  const constant = { ready: true }
  const def = state()({
    data: { n: 0, rows: [], item: constant },
    on: {
      NOP: () => {},
      FIELD: (_, { data }) => ({ data: { n: data.n + 1 } }),
      HAND_BACK: (_, { data }) => ({ data: { rows: data.rows } }),
      SAVE: ({ rows }) => ({ data: { rows } }),
      ITEM: ({ item }) => ({ data: { item } }),
      RESET: () => ({ data: { item: constant } }),
      APPEND: (_, { data }) => ({ data: { rows: [...data.rows, { id: data.rows.length }] } }),
    },
    answers: (answer) => ({
      LOAD: answer({ work: () => rows(), done: (outcome) => outcome.value.length }),
      BATCH: answer({
        work: (_, { progress }) => {
          for (let n = 0; n < 100; n++) progress({ n })
          return 1
        },
        done: (outcome) => outcome.value,
      }),
    }),
  })
  if (path === 'kernel') {
    const b = build.bench(build[kernel])
    b.start('s', def)
    return {
      send: (event) => {
        b.all.length = 0
        b.event('s', event)
      },
      data: () => b.read('s').data,
      close: () => {},
    }
  }
  const sys = runtime(build[kernel])({
    clock: manualClock(),
    onDefect: (d) => defects.push(d.message),
    frame: () => {},
    store,
    sync: store ? { softHeld: 1, hardHeld: 1 } : undefined,
  })
  const h = sys.start('s', def)
  const data = () => sys.read(h).data
  const send = (event) => sys.send(h, event)
  const close = () => {
    sys.close()
    assert.deepEqual(defects, [])
  }
  const host = { sys, h, send, data, close, defects }
  if (path === 'host') return host
  const { scope, bound } = mount(sys, 's')
  let row
  return {
    ...host,
    send: path === 'bound' ? (event) => bound.send(event) : send,
    display: () => {
      // A nested field of the main binding is already raw. Use a separate binding's data
      // container to ensure this row is a mirror, with the same shape as the other rows.
      if (!row) {
        const handle = sys.start('row', state()({ data: { id: 0 } }))
        const binding = mount(sys, 'row')
        row = { ...binding, handle }
        assert.notEqual(row.bound.state.value.data, sys.read(handle).data)
      }
      return path === 'bound' ? row.bound.state.value.data : sys.read(row.handle).data
    },
    close: () => {
      row?.scope.stop()
      scope.stop()
      close()
    },
  }
}

const workloads = async ({ data, send, sys, h, display }) => {
  const source = rows()
  await send({ type: 'SAVE', rows: source })
  assert.equal(data().rows.length, source.length)
  const fresh = (n = 10_000) => send({ type: 'SAVE', rows: rows(n) })
  const tasks = {
    field: () => send({ type: 'FIELD' }),
    small: () => send({ type: 'NOP' }),
    keep: () => send({ type: 'HAND_BACK' }),
    item: () => send({ type: 'ITEM', item: data().rows[1] }),
    constant: () => send({ type: 'RESET' }),
    repeat: () => send({ type: 'SAVE', rows: source }),
    edit: Object.isFrozen(source)
      ? undefined
      : () => {
          source[0].id++
          return send({ type: 'SAVE', rows: source })
        },
    owned: () => send({ type: 'SAVE', rows: data().rows }),
    append: () => send({ type: 'APPEND' }),
    fresh: () => fresh(),
    large: () => fresh(20_000),
    mirror:
      display &&
      (() => {
        const list = rows(20_000)
        list[0] = display()
        return send({ type: 'SAVE', rows: list })
      }),
    load: sys && (async () => assert.equal((await sys.ask(h, 'LOAD')).value, 10_000)),
    batch: sys && (async () => assert.equal((await sys.ask(h, 'BATCH')).value, 1)),
  }
  return tasks
}

const batch = async (run, n) => {
  for (let i = 0; i < n; i++) await run()
}
const timed = async (run, n) => {
  const cpu = process.cpuUsage(),
    start = performance.now()
  await batch(run, n)
  const elapsed = performance.now() - start,
    delta = process.cpuUsage(cpu)
  return [(elapsed * 1000) / n, (delta.user + delta.system) / n]
}

// V8 sampling includes young objects collected before the end of the batch. It runs separately from timings.
const space = async (run, n) => {
  const session = new Session()
  session.connect()
  const start = await collect()
  await session.post('HeapProfiler.startSampling', {
    samplingInterval: 16_384,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  })
  let peak = start
  for (let i = 0; i < n; i++) {
    await run()
    peak = Math.max(peak, process.memoryUsage().heapUsed)
  }
  const { profile } = await session.post('HeapProfiler.stopSampling')
  session.disconnect()
  const bytes = profile.samples.reduce((sum, s) => sum + s.size, 0)
  const before = await collect()
  await run()
  global.gc()
  const live = process.memoryUsage().heapUsed - before
  return { peak: peak - start, live, allocated: Math.round(bytes / n) }
}

// Count distinct instances first run after warmup. Reusing a warm instance adds nothing.
// Patch Vue only in the separate, untimed effects modes.
const effects = async (task) => {
  const { ReactiveEffect, EffectScope } = await import('vue')
  const observe = (type) => {
    const seen = new Set()
    const { run } = type.prototype
    type.prototype.run = function (...args) {
      seen.add(this)
      return run.apply(this, args)
    }
    return { seen, restore: () => (type.prototype.run = run) }
  }
  const effects = observe(ReactiveEffect)
  const scopes = observe(EffectScope)
  try {
    await batch(task, 10)
    const initialEffects = effects.seen.size
    const initialScopes = scopes.seen.size
    const count = 100
    await batch(task, count)
    return { count, effects: effects.seen.size - initialEffects, scopes: scopes.seen.size - initialScopes }
  } finally {
    effects.restore()
    scopes.restore()
  }
}

const run = async (build, kernel, path) => {
  const { root } = build
  const env = environment(build, kernel, path)
  const tasks = await workloads(env)
  for (const [name, count] of Object.entries({
    field: mode === 'steady' ? 25_000 : field ? 5000 : 2000,
    small: 2000,
    keep: 1000,
    item: 1000,
    constant: 1000,
    repeat: 3,
    edit: 3,
    owned: 5,
    append: 3,
    fresh: 3,
    large: 2,
    mirror: 2,
    load: 3,
    batch: 30,
  })) {
    if (field && name !== 'field') continue
    if (path === 'host' && !['field', 'small', 'large', 'load', 'batch'].includes(name)) continue
    if (path === 'kernel' && !['field', 'small', 'large'].includes(name)) continue
    if (['direct', 'bound'].includes(path) && ['load', 'batch'].includes(name)) continue
    const task = tasks[name]
    if (!task) continue
    if (mode.startsWith('effects-')) {
      emit({ root, kernel, path, name, ...(await effects(task)) })
      continue
    }
    await batch(task, field ? 5 * count : 2 * count)
    if (mode === 'space') {
      emit({ root, kernel, path, name, ...(await space(task, count)) })
    } else {
      const samples = []
      for (let i = 0; i < 7; i++) {
        await turn()
        samples.push(await timed(task, count))
      }
      emit({ root, kernel, path, name, count, samples })
    }
  }
  env.close()
}

// A separate synchronous store makes both sides of execution observable. Force collection at
// each boundary while the input and candidate are live. Timings never use this store.
const live = async (build, kernel, path) => {
  let peak,
    commit = 0
  const sample = () => {
    if (peak === undefined) return
    global.gc()
    peak = Math.max(peak, process.memoryUsage().heapUsed)
  }
  const env = environment(build, kernel, path, {
    watermark: false,
    step(run) {
      sample()
      run((fn) => fn())
      sample()
      return { kind: 'committed', commit: ++commit }
    },
    committed: () => commit,
    durable: () => commit,
    watch: () => () => {},
  })
  env.sys.subscribe(sample)
  const tasks = await workloads(env)
  for (const [name, run] of Object.entries(tasks)) {
    if (!run || (path === 'host') !== (name === 'load' || name === 'batch')) continue
    await run()
    const start = await collect()
    peak = start
    await run()
    sample()
    const high = peak - start
    peak = undefined
    emit({ root: build.root, kernel, path, name, high, retained: (await collect()) - start })
  }
  env.close()
}

// Count inspections of one object repeated throughout a list and reuse on the second send.
// Separately count the downstream work caused by returning one shared constant.
const counts = async (build, kernel, path) => {
  const { state, given, mount, watch, root } = build
  const env = environment(build, kernel, path)
  const { send, data, sys } = env
  const walk = { keys: 0, proto: 0, fields: 0 }
  const row = new Proxy(
    { id: 1 },
    {
      ownKeys(t) {
        walk.keys++
        return Reflect.ownKeys(t)
      },
      getPrototypeOf(t) {
        walk.proto++
        return Reflect.getPrototypeOf(t)
      },
      getOwnPropertyDescriptor(t, k) {
        walk.fields++
        return Reflect.getOwnPropertyDescriptor(t, k)
      },
    },
  )
  const list = rows()
  list.push(row, row)
  const save = () => send({ type: 'SAVE', rows: list })
  await save()
  const held = data().rows
  await save()
  const next = data().rows
  assert.equal(next.at(-1), next.at(-2))
  const hits = held.filter((r, i) => r === next[i]).length
  assert.deepEqual(env.defects, [])
  let observations = 0
  const once = new Proxy(
    {},
    {
      ownKeys() {
        if (++observations === 1) throw new Error('first inspection')
        return []
      },
    },
  )
  await send({ type: 'ITEM', item: once })
  const rejected = env.defects.pop()
  if (rejected) assert.match(rejected, /first inspection/)
  const constant = { n: 0 }
  let args = 0,
    fires = 0
  const child = state()({ data: { n: given } })
  const h = sys.start(
    'parent',
    state()({
      data: { item: constant },
      starts: (start) => ({
        child: start({
          state: child,
          from: ['item'],
          args: (d) => {
            args++
            return { n: d.item.n }
          },
        }),
      }),
      on: { RESET: () => ({ data: { item: constant } }) },
    }),
  )
  const { scope, bound } = mount(sys, 'parent')
  scope.run(() =>
    watch(
      () => bound.state.value.data.item,
      () => fires++,
      { flush: 'sync' },
    ),
  )
  args = 0
  for (let i = 0; i < 5; i++) await (path === 'bound' ? bound.send({ type: 'RESET' }) : sys.send(h, { type: 'RESET' }))
  emit({ root, kernel, path, walk, hits, parent: held === next, fires, args, observations, refused: !!rejected })
  scope.stop()
  env.close()
}

// A caller can empty a large source while continuing to hold the list. Does this keep old snapshots alive?
const retention = async (build, kernel) => {
  const { sys, h, send, data, close } = environment(build, kernel, 'host')
  const start = await collect()
  let source = rows()
  await send({ type: 'SAVE', rows: source })
  let read = data().rows
  const weak = new WeakRef(read)
  const high = process.memoryUsage().heapUsed - start
  await send({ type: 'SAVE', rows: [] })
  await sys.settled()
  const held = (await collect()) - start
  assert.equal(weak.deref(), read)
  read = undefined
  if (!Object.isFrozen(source)) source.length = 0
  const drained = (await collect()) - start
  const retained = !!weak.deref()
  if (!source.length) await send({ type: 'SAVE', rows: source })
  const resubmitted = (await collect()) - start
  const keptAfterSend = !!weak.deref()
  source = undefined
  const dropped = (await collect()) - start
  await sys.stop(h)
  const stopped = (await collect()) - start
  emit({ root: build.root, kernel, high, held, drained, retained, resubmitted, keptAfterSend, dropped, stopped })
  close()
}

// Compare steps taken to publications observed while each commit is acknowledged inside store.step.
const delayed = async (build, kernel) => {
  let commit = 0,
    confirmed,
    seen = 0,
    peak = 0
  const store = {
    watermark: true,
    step(run) {
      run((fn) => fn())
      confirmed.durable(++commit)
      peak = Math.max(peak, commit - seen)
      return { kind: 'committed', commit }
    },
    committed: () => commit,
    durable: () => commit,
    watch: (told) => {
      confirmed = told
      return () => {}
    },
  }
  const { send, sys, data, close } = environment(build, kernel, 'host', store)
  const pending = []
  seen = commit
  sys.subscribe(() => {
    seen++
    if (pending.length === 0) for (let i = 0; i < 1000; i++) pending.push(send({ type: 'FIELD' }))
  })
  await send({ type: 'FIELD' })
  await Promise.all(pending)
  assert.equal(data().n, 1001)
  emit({ root: build.root, kernel, peak, updates: data().n })
  close()
}

// Simple reference model. Store a copy of the index for each branch. An earlier snapshot can be reused
// exactly when all of its fields, including the captured identity of its child, still match.
const branches = (make, seeded) => {
  const random = seeded(18)
  const keys = rows(16),
    children = rows(8)
  const versions = [{ h: make(), seen: new Map() }]
  let hits = 0
  for (let i = 0; i < 16_000; i++) {
    const base = random.pick(versions)
    const h = base.h.fork(),
      seen = new Map(base.seen)
    const x = random.pick(keys),
      y = random.pick(children)
    x.child = y
    if (random.int(4) === 0) y.id = random.int(4)
    if (random.int(4) === 0) x.id = random.int(4)
    const a = seen.get(x),
      b = seen.get(y)
    const got = h.take(x)
    assert.equal(got.id, x.id)
    assert.equal(got.child.id, y.id)
    assert.equal(got.child === b, b?.id === y.id)
    assert.equal(got === a, a?.id === x.id && a.child === got.child)
    if (got === a) hits++
    seen.set(x, got)
    seen.set(y, got.child)
    versions.push({ h, seen })
  }
  return hits
}

const distance = async (make, n) => {
  const source = { v: 0 }
  const start = await collect()
  let old = make()
  const first = old.take(source)
  let current = old.fork(),
    last
  for (let i = 1; i <= n; i++) {
    source.v = i
    current = current.fork()
    last = current.take(source)
  }
  const pinned = (await collect()) - start
  const switches = []
  for (let i = 0; i < 7; i++) {
    const t = performance.now()
    source.v = 0
    assert.equal(old.take(source), first)
    source.v = n
    assert.equal(current.take(source), last)
    switches.push((performance.now() - t) / 2)
  }
  old = undefined
  const released = (await collect()) - start
  assert.equal(current.take(source), last)
  return { n, pinned, switches, released }
}

// Keep a checkpoint while emptying a list. Collection can lose the earlier weak snapshot,
// but the missing older entry must never resolve to the newer branch's copy of the empty list.
const testCheckpoint = async (make) => {
  const start = await collect()
  const source = rows()
  const h = make()
  let prior = h.take(source)
  const old = new WeakRef(prior)
  let checkpoint = h.fork()
  source.length = 0
  const latest = h.take(source)
  prior = undefined
  const pinned = (await collect()) - start
  const kept = !!old.deref()
  assert.notEqual(checkpoint.take(source), latest)
  assert.equal(h.take(source), latest)
  checkpoint = undefined
  const released = (await collect()) - start
  const after = h.fork()
  source.push({ id: 1 })
  h.take(source)
  return { pinned, kept, released, old, after, latest, key: new WeakRef(source) }
}

const oldList = async (make) => {
  // Collect after leaving the frame with the only local reference to the source key.
  const { pinned, kept, released, old, after, latest, key } = await testCheckpoint(make)
  await collect()
  assert.equal(latest.length, 0)
  assert.ok(after.take({}))
  return { pinned, kept, released, keptAfter: !!old.deref(), sourceKept: !!key.deref() }
}

const newest = async (make, fork) => {
  const source = { v: 0 }
  let h = make()
  const times = [],
    heap = []
  for (let pass = 0; pass < 12; pass++) {
    const start = performance.now()
    for (let i = 0; i < 300_000; i++) {
      source.v++
      if (fork) h = h.fork()
      h.take(source)
      if (i % 25_000 === 24_999) await turn()
    }
    times.push(performance.now() - start)
    heap.push(await collect())
  }
  assert.equal(h.take(source).v, 3_600_000)
  return { times, heap }
}

// Compare a retained first snapshot to two defaults made from its source. Drop the
// source before either start, then drop the history while keeping both definitions.
const definitions = async (make, define) => {
  const start = await collect()
  const setup = () => {
    const source = rows()
    const h = make()
    return {
      h,
      seen: h.take(source),
      a: define({ data: { list: source } }),
      b: define({ data: { list: source } }),
      key: new WeakRef(source),
    }
  }
  const state = setup()
  const defined = (await collect()) - start
  const keyLive = !!state.key.deref()
  const compare = () => {
    const a = state.h.defaults(state.a.data).list
    const b = state.h.defaults(state.b.data).list
    return { sameEvent: state.seen === a, sameDefault: a === b }
  }
  const result = compare()
  const active = (await collect()) - start
  const copy = new WeakRef(state.seen)
  state.h = state.seen = undefined
  const after = (await collect()) - start
  assert.equal(state.a.data.list.length + state.b.data.list.length, 20_000)
  return { defined, keyLive, ...result, active, after, copyLive: !!copy.deref() }
}

// Keep just the most recent direct result. Between batches collect earlier
// inputs, then extend again so the path can drop unreachable candidates.
async function compositionHistory(make, state, observe) {
  const data = { row: null }
  const stage = state()({
    data,
    on: {
      COPY: ({ row }) => ({
        data(d) {
          d.row = row
        },
      }),
    },
  })
  const h = make()
  let row = { n: 1 }
  const first = h.take(row)
  const start = await collect()
  const retained = []
  for (let batch = 0; batch < 10; batch++) {
    for (let i = 0; i < 10000; i++) {
      row = stage.on.COPY({ type: 'COPY', row }, { data }).data.row
      if (observe) assert.equal(h.take(row), first)
    }
    retained.push((await collect()) - start)
  }
  assert.equal(h.take(row), first)
  return { copies: 100000, observe, retained }
}

const history = async (build, kernel) => {
  const { seeded } = await build.read('package/random')
  const { History } = await build.read('contract/ownership')
  const { define } = await build.read('contract/index')
  const make = () => new History(build[kernel])
  const root = build.root
  emit({ root, kernel, definitions: await definitions(make, define) })
  emit({ root, kernel, branches: 16_000, hits: branches(make, seeded) })
  for (const n of [100, 10_000, 100_000]) emit({ root, kernel, ...(await distance(make, n)) })
  for (const observe of [false, true]) emit({ root, kernel, ...(await compositionHistory(make, build.state, observe)) })
  emit({ root, kernel, oldList: await oldList(make) })
  for (const fork of [false, true]) emit({ root, kernel, fork, ...(await newest(make, fork)) })
}

// Hold one dimension fixed at a time. Count source enumerations in a separate
// system so instrumentation does not contribute to the timing samples.
const defaults = (build, kernel) => {
  const create = build.runtime(build[kernel])
  for (const [fields, size] of [
    [1, 1000],
    [10, 1000],
    [20, 1000],
    [40, 1000],
    [20, 2000],
    [20, 4000],
    [40, 4000],
  ]) {
    const list = rows(size)
    const state = build.state()({
      data: Object.fromEntries(Array.from({ length: fields }, (_, i) => ['f' + i, { list }])),
    })
    const start = () => {
      const sys = create({ clock: build.manualClock() })
      const begin = performance.now()
      const handle = sys.start('s', state)
      const elapsed = performance.now() - begin
      const data = sys.read(handle).data
      for (const item of Object.values(data)) assert.equal(item.list, data.f0.list)
      sys.close()
      return elapsed
    }
    start()
    const ms = Array.from({ length: 5 }, start)
    const seen = new Set(state.data.f0.list)
    let visits = 0
    const keys = Reflect.ownKeys
    try {
      Reflect.ownKeys = (node) => {
        if (seen.has(node)) visits++
        return keys(node)
      }
      start()
    } finally {
      Reflect.ownKeys = keys
    }
    emit({ root: build.root, kernel, fields, size, visits, ms })
  }
}

await isolated(roots, async (root) => {
  const build = await checkout(root)
  emit({ node: process.version, vue: build.version, mode, roots: [root] })
  for (const kernel of ['core', 'reference']) {
    if (mode === 'defaults') {
      defaults(build, kernel)
    } else if (mode === 'live') {
      for (const path of ['host', 'direct', 'bound']) await live(build, kernel, path)
    } else if (mode === 'history') {
      await history(build, kernel)
    } else if (mode === 'counts') {
      for (const path of ['direct', 'bound']) await counts(build, kernel, path)
      await delayed(build, kernel)
    } else {
      const paths = unmounted
        ? ['kernel', 'host']
        : mounted
          ? ['direct', 'bound']
          : ['kernel', 'host', 'direct', 'bound']
      for (const path of paths) await run(build, kernel, path)
      if (mode === 'space') await retention(build, kernel)
    }
  }
})
