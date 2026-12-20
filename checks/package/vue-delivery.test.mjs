import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { given, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { runtime } from '../../runtime/index.ts'
import { reference } from '../../reference/index.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'
import { createRouter, createMemoryHistory } from 'vue-router'
import {
  computed,
  createApp,
  effectScope,
  reactive,
  readonly,
  shallowReactive,
  shallowReadonly,
  ref,
  watch,
  watchSyncEffect,
} from 'vue'

function mount(t, sys, source) {
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  return scope.run(() => app.runWithContext(() => useState(source)))
}

async function routed(t, readState) {
  const sys = system()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id', component: { render: () => null } }],
  })
  const h = sys.start(
    's',
    state()({
      data: { id: 'home' },
      on: { SYNC: (e) => ({ data: { id: e.id.replace('expired', 'safe') } }) },
    }),
  )
  const bound = mount(t, sys, h)
  await router.push('/home')
  const stop = useRouteSync(router, bound, {
    readState,
    readRoute: (r) => ({ id: r.params.id }),
    toEvent: (x) => ({ type: 'SYNC', id: x.id }),
    toLocation: (x) => '/' + x.id,
  })
  t.after(() => {
    stop()
    sys.close()
  })
  return { router, bound, stop }
}

// holds: package.vue-router-sync
test('router terminates a cycle between guard redirects and normalizations', async (t) => {
  const { router, bound, stop } = await routed(t, (v) => ({ id: v.data.id }))
  const seen = []
  router.beforeEach((to) => {
    seen.push(to.path)
    // Terminate the runaway case ourselves so the test runner can return.
    if (seen.length > 18) {
      stop()
      return false
    }
    if (to.path === '/safe1') return '/expired2'
    if (to.path === '/safe2') return '/expired1'
  })
  await router.push('/expired1')
  await nextTurn()
  assert.deepEqual(seen, ['/expired1', '/safe1', '/expired2'])
  await router.push('/independent')
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/independent')
  assert.equal(bound.state.value.data.id, 'independent')
})

// holds: package.vue-router-sync
test('a delayed normalization after a guard redirect cannot keep launching new navigations', async (t) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id', component: { render: () => null } }],
  })
  await router.push('/home')
  const id = ref('home')
  let drafts = 0
  const stop = useRouteSync(
    router,
    {
      state: id,
      send: async (next) => {
        await Promise.resolve()
        id.value = next === 'other' ? 'draft' + ++drafts : next
      },
    },
    {
      readState: (x) => x,
      readRoute: (r) => r.params.id,
      toEvent: (x) => x,
      toLocation: (x) => '/' + x,
    },
  )
  t.after(stop)
  router.beforeEach((to) => {
    if (drafts > 8) {
      stop()
      return false
    }
    if (to.path.startsWith('/draft')) return '/other'
  })
  await router.push('/other')
  await nextTurn()
  assert.ok(drafts >= 1 && drafts <= 3, 'a delayed change gets at most one recovery and correction')
  await router.push('/independent')
  await nextTurn()
  assert.equal(id.value, 'independent')
})

// holds: package.vue-router-sync
test('a flat data projection follows field changes', async (t) => {
  const { router, bound } = await routed(t, (v) => v.data)
  await bound.send({ type: 'SYNC', id: 'foo' })
  await nextTurn()
  assert.equal(bound.state.value.data.id, 'foo')
  assert.equal(router.currentRoute.value.path, '/foo')
})

for (const [name, make] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  for (const [shape, withEqual] of [
    ['flat', false],
    ['flat', true],
    ['nested', true],
    ['wrapped', true],
  ]) {
    for (const copy of [true, false]) {
      // holds: package.vue-router-sync
      test(`${name}: ${shape} ${copy ? 'copied' : 'live'} data follows commits with ${withEqual ? 'custom' : 'default'} equality`, async (t) => {
        const sys = make({ clock: manualClock() })
        t.after(() => sys.close())
        const router = createRouter({
          history: createMemoryHistory(),
          routes: [{ path: '/:id', component: { render: () => null } }],
        })
        await router.push('/a')
        const data = (id) => (shape === 'nested' ? { route: { id } } : { id })
        const slice = (value) => (shape === 'wrapped' ? { selection: value } : value)
        const id = (value) =>
          shape === 'nested' ? value.route.id : shape === 'wrapped' ? value.selection.id : value.id
        const h = sys.start('page', state()({ data: data('a'), on: { OPEN: (e) => ({ data: data(e.id) }) } }))
        const bound = mount(t, sys, h)
        const events = []
        const stop = useRouteSync(router, bound, {
          readState: (v) => slice(copy ? { ...v.data } : v.data),
          readRoute: (r) => slice(data(r.params.id)),
          toEvent: (v) => {
            events.push(id(v))
            return { type: 'OPEN', id: id(v) }
          },
          toLocation: (v) => '/' + id(v),
          ...(withEqual ? { equal: (a, b) => id(a) === id(b) } : {}),
        })
        t.after(stop)
        await bound.send({ type: 'OPEN', id: 'b' })
        await nextTurn()
        assert.equal(router.currentRoute.value.path, '/b')
        await router.push('/c')
        await nextTurn()
        assert.equal(id(slice(sys.read(h).data)), 'c')
        assert.deepEqual(events, ['c'])
      })
    }
  }
}

// holds: package.vue-router-sync
test('snapshotting a mirror preserves unrelated references in a custom projection', async (t) => {
  const pages = { a: Object.freeze({ id: 'a' }), b: Object.freeze({ id: 'b' }) }
  const sys = system()
  t.after(() => sys.close())
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id', component: { render: () => null } }],
  })
  await router.push('/a')
  const h = sys.start('page', state()({ data: { id: 'a' }, on: { OPEN: (e) => ({ data: { id: e.id } }) } }))
  const bound = mount(t, sys, h)
  const events = []
  const stop = useRouteSync(router, bound, {
    readState: (v) => ({ selection: v.data, page: pages[v.data.id] }),
    readRoute: (r) => ({ selection: { id: r.params.id }, page: pages[r.params.id] }),
    toEvent: (v) => {
      events.push(v.page.id)
      return { type: 'OPEN', id: v.page.id }
    },
    toLocation: (v) => '/' + v.page.id,
    equal: (a, b) => a.page === b.page && a.selection.id === b.selection.id,
  })
  t.after(stop)
  await bound.send({ type: 'OPEN', id: 'b' })
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/b')
  assert.deepEqual(events, [])
})

// holds: package.vue-router-sync
test('a reactive projection keeps Vue ref unwrapping and reactive page identity', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:lang/:id', component: { render: () => null } }],
  })
  await router.push('/en/a')
  const h = sys.start('page', state()({ data: { id: 'a' }, on: { OPEN: (e) => ({ data: { id: e.id } }) } }))
  const bound = mount(t, sys, h)
  const lang = ref('en')
  const pages = { a: { id: 'a' }, b: { id: 'b' } }
  const events = []
  const stop = useRouteSync(router, bound, {
    readState: (v) => reactive({ selection: v.data, page: pages[v.data.id], lang }),
    readRoute: ({ params }) => reactive({ selection: { id: params.id }, page: pages[params.id], lang: params.lang }),
    toEvent: (v) => {
      events.push(v.selection.id)
      return { type: 'OPEN', id: v.selection.id }
    },
    toLocation: (v) => '/' + v.lang + '/' + v.selection.id,
    equal: (a, b) => a.lang === b.lang && a.page === b.page && a.selection.id === b.selection.id,
  })
  t.after(stop)
  await nextTurn()
  assert.deepEqual(events, [])
  await bound.send({ type: 'OPEN', id: 'b' })
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/en/b')
  lang.value = 'fr'
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/fr/b')
  assert.deepEqual(events, [])
})

for (const shape of ['flat', 'nested', 'ref', 'computed']) {
  // holds: package.vue-router-sync
  test(`a plain ${shape} projection reads the locale ref alongside the selection`, async (t) => {
    const sys = system()
    t.after(() => sys.close())
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:lang/:id', component: { render: () => null } }],
    })
    await router.push('/en/a')
    const h = sys.start('page', state()({ data: { id: 'a' }, on: { OPEN: (e) => ({ data: { id: e.id } }) } }))
    const bound = mount(t, sys, h)
    const lang = ref('en')
    const selection = shape === 'computed' ? computed(() => bound.state.value.data) : ref(bound.state.value.data)
    const slice = (data, lang) => (shape === 'nested' ? { page: { data }, lang } : { selection: data, lang })
    const id = (v) => (shape === 'nested' ? v.page.data.id : v.selection.id)
    t.after(
      useRouteSync(router, bound, {
        readState: (v) => slice(shape === 'ref' || shape === 'computed' ? selection.value : v.data, lang.value),
        readRoute: ({ params }) => slice({ id: params.id }, params.lang),
        toEvent: (v) => ({ type: 'OPEN', id: id(v) }),
        toLocation: (v) => '/' + v.lang + '/' + id(v),
        equal: (a, b) => a.lang === b.lang && id(a) === id(b),
      }),
    )
    await bound.send({ type: 'OPEN', id: 'b' })
    await nextTurn()
    assert.equal(router.currentRoute.value.path, '/en/b')
    lang.value = 'fr'
    await nextTurn()
    assert.equal(router.currentRoute.value.path, '/fr/b')
  })
}

async function pageSync(t, spec) {
  const sys = system()
  t.after(() => sys.close())
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id', component: { render: () => null } }],
  })
  await router.push('/a')
  const h = sys.start('page', state()({ data: { id: 'a' }, on: { OPEN: (e) => ({ data: { id: e.id } }) } }))
  const bound = mount(t, sys, h)
  const events = []
  const { id, ...projection } = spec(bound)
  t.after(
    useRouteSync(router, bound, {
      ...projection,
      toLocation: (v) => '/' + id(v),
      toEvent: (v) => {
        events.push(id(v))
        return { type: 'OPEN', id: id(v) }
      },
    }),
  )
  await nextTurn()
  assert.deepEqual(events, [])
  await bound.send({ type: 'OPEN', id: 'b' })
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/b')
  assert.deepEqual(events, [])
}

for (const kind of ['linked', 'reactive', 'revoked']) {
  // holds: package.vue-router-sync
  test(`an identity comparator never traverses a ${kind} page`, async (t) => {
    let reads = 0,
      projections = 0
    const guarded = new Proxy(
      { n: 0 },
      {
        ownKeys() {
          reads++
          return ['n']
        },
        get() {
          reads++
          return 0
        },
      },
    )
    const opaque = Proxy.revocable({}, {})
    opaque.revoke()
    const pages =
      kind === 'reactive'
        ? reactive({ a: { id: 'a', other: { n: 0 } }, b: { id: 'b', other: { n: 0 } } })
        : { a: { next: guarded }, b: { next: guarded } }
    if (kind === 'revoked') pages.a = opaque.proxy
    await pageSync(t, () => ({
      readState: (v) => {
        projections++
        return { page: pages[v.data.id] }
      },
      readRoute: (r) => ({ page: pages[r.params.id] }),
      equal: (a, b) => a.page === b.page,
      id: (v) => (v.page === pages.a ? 'a' : 'b'),
    }))
    if (kind === 'reactive') {
      const before = projections
      pages.b.other.n++
      await nextTurn()
      assert.equal(projections, before)
    }
    assert.equal(reads, 0)
  })
}

// holds: package.vue-router-sync
test('a reactive page used as the entire slice retains its identity', async (t) => {
  const pages = reactive({ a: { id: 'a', other: {} }, b: { id: 'b', other: {} } })
  await pageSync(t, () => ({
    readState: (v) => pages[v.data.id],
    readRoute: (r) => pages[r.params.id],
    equal: Object.is,
    id: (v) => v.id,
  }))
})

for (const kind of ['a ref', 'a revoked child', 'a refused read']) {
  // holds: package.vue-router-sync
  test(`a page with ${kind} retains its identity through mount and navigation`, async (t) => {
    const revoked = Proxy.revocable({}, {})
    revoked.revoke()
    let reads = 0
    const page = (id) => {
      if (kind === 'a ref') return reactive({ label: ref(id) })
      if (kind === 'a revoked child') return reactive({ child: revoked.proxy })
      return new Proxy(
        { id },
        {
          get() {
            reads++
            throw new Error('opaque')
          },
        },
      )
    }
    const pages = { a: page('a'), b: page('b') }
    const routes = new Map([
      [pages.a, 'a'],
      [pages.b, 'b'],
    ])
    await pageSync(t, () => ({
      readState: (v) => pages[v.data.id],
      readRoute: (r) => pages[r.params.id],
      equal: Object.is,
      id: (v) => routes.get(v),
    }))
    assert.equal(reads, 0)
  })
}

// holds: package.vue-router-sync
test('a selector can place bound data below a nested record without copying it', async (t) => {
  await pageSync(t, () => ({
    readState: (v) => ({ fields: [v.data] }),
    readRoute: (r) => ({ fields: [{ id: r.params.id }] }),
    equal: (a, b) => a.fields[0].id === b.fields[0].id,
    id: (v) => v.fields[0].id,
  }))
})

for (const key of [0, 'data']) {
  // holds: package.vue-router-sync
  test(`a live mirror captured outside a projection works as a direct ${key === 0 ? 'item' : 'field'}`, async (t) => {
    await pageSync(t, (bound) => {
      const live = readonly(bound.state.value.data)
      const pick = (data) => (key === 0 ? [data] : { data })
      return {
        readState: () => pick(live),
        readRoute: (r) => pick({ id: r.params.id }),
        equal: (a, b) => a[key].id === b[key].id,
        id: (v) => v[key].id,
      }
    })
  })
}

// holds: package.binding-per-field
test('sending nested mirrors tracks no revision and evaluates no getter', async (t) => {
  const defects = []
  const sys = system({ onDefect: (d) => defects.push(d.message) })
  t.after(() => sys.close())
  const received = []
  const h = sys.start(
    's',
    state()({
      data: { n: 1 },
      on: {
        COPY: (e) => {
          received.push(e.box.items[0])
        },
        INC: (_, { data }) => ({ data: { n: data.n + 1 } }),
      },
    }),
  )
  const bound = mount(t, sys, h)
  const mirror = bound.state.value.data,
    before = sys.read(h).data
  const sends = []
  t.after(
    watchSyncEffect(() => {
      sends.push(bound.send({ type: 'COPY', box: { items: [mirror] } }))
    }),
  )
  await sends[0]
  await bound.send({ type: 'INC' })
  assert.equal(sends.length, 1)
  assert.equal(received[0], before)
  let reads = 0
  await bound.send({
    type: 'COPY',
    box: {
      items: [mirror],
      get bad() {
        reads++
        return 1
      },
    },
  })
  assert.equal(reads, 0)
  assert.equal(received.length, 1)
  assert.equal(defects.length, 1)
})

// holds: package.binding-per-field
test('sending a reactive array of mirrors never tracks the array or loses caller dependencies', async (t) => {
  const received = []
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start(
    's',
    state()({
      data: { n: 1 },
      on: {
        COPY: (e) => {
          received.push(e.items.length)
        },
      },
    }),
  )
  const bound = mount(t, sys, h)
  const items = reactive([bound.state.value.data])
  const signal = ref(0)
  const sends = []
  t.after(
    watchSyncEffect(() => {
      sends.push(bound.send({ type: 'COPY', items }))
      void signal.value
    }),
  )
  await sends[0]
  items.push(bound.state.value.data)
  assert.equal(sends.length, 1)
  signal.value++
  await sends[1]
  assert.deepEqual(received, [1, 2])
  const opaque = new Proxy([bound.state.value.data], {
    get() {
      throw new Error('a sent array should only be read through descriptors')
    },
  })
  await bound.send({ type: 'COPY', items: opaque })
  assert.deepEqual(received, [1, 2, 1])
})

for (const [name, make] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  test(`${name}: forwarding proxies and Vue wrappers keep the displayed snapshot's identity`, async (t) => {
    const sys = make({ clock: manualClock() })
    t.after(() => sys.close())
    const received = []
    const h = sys.start(
      's',
      state()({
        data: { __v_raw: '', n: 1 },
        on: { SAVE: (event) => void received.push(event) },
      }),
    )
    const bound = mount(t, sys, h)
    const shown = bound.state.value
    const before = sys.read(h)
    for (const wrap of [readonly, shallowReadonly, shallowReactive, (v) => new Proxy(v, {})]) {
      const data = wrap(shown.data)
      const calls = []
      const plain = new Proxy(
        { n: 2 },
        {
          ownKeys(target) {
            Reflect.ownKeys(shown.data)
            return Reflect.ownKeys(target)
          },
          getOwnPropertyDescriptor(target, key) {
            if (typeof key === 'string') calls.push(key)
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      )
      await bound.send({ type: 'SAVE', view: wrap(shown), data, alias: [data, shown.data], plain })
      const event = received.at(-1)
      assert.equal(event.view, before)
      assert.equal(event.data, before.data)
      assert.equal(event.alias[0], event.alias[1])
      assert.deepEqual(event.plain, { n: 2 })
      assert.deepEqual(calls, ['n'])
    }
  })

  for (const trap of ['ownKeys', 'getPrototypeOf', 'getOwnPropertyDescriptor']) {
    // holds: package.binding-per-field
    test(`${name}: a source refusing ${trap} is checked again but its snapshot is reused beside a live mirror`, async (t) => {
      const defects = [],
        received = []
      const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      const h = sys.start(
        's',
        state()({
          data: { n: 1 },
          on: {
            SAVE: (e) => {
              received.push(e)
            },
          },
        }),
      )
      const bound = mount(t, sys, h)
      const snapshot = bound.state.value.data
      const incidental = ref(0)
      let locked = false
      const payload = new Proxy(
        { n: 42 },
        {
          [trap](...args) {
            if (locked) {
              void incidental.value
              throw new Error('cannot inspect again')
            }
            return Reflect[trap](...args)
          },
        },
      )
      await sys.send(h, { type: 'SAVE', payload })
      const first = received[0].payload
      assert.notEqual(first, payload)
      await bound.send({ type: 'SAVE', payload, snapshot })
      assert.equal(received[1].payload, first)
      locked = true
      await sys.send(h, { type: 'SAVE', payload })
      const sends = []
      t.after(
        watchSyncEffect(() => {
          sends.push(bound.send({ type: 'SAVE', payload, snapshot }))
        }),
      )
      await sends[0]
      incidental.value++
      assert.equal(sends.length, 1)
      assert.equal(received.length, 2)
      assert.equal(defects.length, 2)
      for (const message of defects)
        assert.match(
          message,
          trap === 'getPrototypeOf' ? /event\.payload.*non-plain object/ : /event\.payload.*cannot inspect again/,
        )
      await bound.send({ type: 'SAVE', payload: first, snapshot })
      assert.equal(received.length, 3)
      assert.equal(received[2].payload, first)
      assert.equal(received[2].snapshot, sys.read(h).data)
    })
  }
}

// holds: package.binding-per-field
test('a mirror container is copied from the first complete inspection', async (t) => {
  let received,
    lookups = 0,
    scans = 0,
    descriptors = 0
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start(
    's',
    state()({
      data: { n: 1 },
      on: {
        SAVE: (e) => {
          received = e
        },
      },
    }),
  )
  const bound = mount(t, sys, h)
  const box = new Proxy(
    { snapshot: bound.state.value.data },
    {
      getPrototypeOf(target) {
        if (++lookups > 1) throw new Error('second prototype lookup')
        return Reflect.getPrototypeOf(target)
      },
      ownKeys(target) {
        if (++scans > 1) throw new Error('second enumeration')
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, key) {
        if (key === 'snapshot' && ++descriptors > 1) throw new Error('second descriptor lookup')
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  await bound.send({ type: 'SAVE', box })
  assert.equal(received.box.snapshot, sys.read(h).data)
  assert.deepEqual([lookups, scans, descriptors], [1, 1, 1])
})

// holds: package.binding-per-field
test('an uninspectable payload still goes through kernel validation beside a mirror', async (t) => {
  let delivered = 0,
    reads = 0
  const defects = []
  const sys = system({ onDefect: (d) => defects.push(d.message) })
  t.after(() => sys.close())
  const h = sys.start(
    's',
    state()({
      data: {},
      on: {
        SAVE: () => {
          delivered++
        },
      },
    }),
  )
  const bound = mount(t, sys, h)
  const snapshot = bound.state.value.data
  const opaque = Proxy.revocable({}, {})
  opaque.revoke()
  const partial = new Proxy(
    { snapshot, bad: 0 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'bad') throw new Error('no descriptor')
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const cycle = { snapshot }
  cycle.self = cycle
  const accessor = {
    snapshot,
    get bad() {
      return ++reads
    },
  }
  // A proxy can report a shorter or invalid length while the target's length is still writable.
  const wrongLength = (length) =>
    new Proxy([snapshot], {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'length' ? { ...field, value: length } : field
      },
    })
  for (const payload of [opaque.proxy, partial, cycle, accessor, wrongLength(0), wrongLength(-1)]) {
    const before = defects.length
    await bound.send({ type: 'SAVE', payload, snapshot })
    assert.equal(defects.length, before + 1)
  }
  assert.equal(delivered, 0)
  assert.equal(reads, 0)
})

function manualStore() {
  let commit = 0,
    durable = 0,
    watcher
  const store = {
    watermark: true,
    committed: () => commit,
    durable: () => durable,
    step: (run) => {
      run((handler) => handler())
      return { kind: 'committed', commit: ++commit }
    },
    watch: (told) => {
      watcher = told
      return () => {}
    },
    sync: () => {},
  }
  return {
    store,
    flush: (to = commit) => {
      durable = to
      watcher.durable(to)
    },
  }
}

for (const [mode, wrap] of [
  ['Vue proxy', reactive],
  ['shallow Vue proxy', shallowReactive],
  ['a forwarded system', (sys) => ({ ...sys })],
  ['a decorated send', (sys) => ({ ...sys, send: (to, event) => sys.send({ ...to }, event) })],
  ['A → B → A', (sys) => sys],
]) {
  // holds: step.named-run
  test('an unseen restart ignores a stale click with ' + mode, async (t) => {
    const { store, flush } = manualStore()
    const sys = system({ store, clock: manualClock() })
    t.after(() => sys.close())
    const def = state()({ data: { n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
    const a = sys.start('a', def)
    const b = sys.start('b', def)
    flush()
    const target = ref(a)
    const bound = mount(t, wrap(sys), target)
    assert.equal(bound.state.value.data.n, 0)
    const stopped = sys.stop(a)
    flush()
    await stopped
    sys.start('a', def)
    if (mode === 'A → B → A') {
      target.value = b
      assert.equal(bound.state.value.data.n, 0)
      target.value = a
    }
    assert.equal(bound.state.value, undefined)
    const sent = bound.send({ type: 'INC' })
    flush()
    await sent
    assert.equal(sys.read(a).data.n, 0, 'the click reached a run the component never saw')
  })
}

// holds: package.binding-per-field
test('event unwrapping preserves shared plain values', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  let received
  const h = sys.start(
    's',
    state()({
      data: { obj: { n: 1 } },
      on: {
        SAVE: (e) => {
          received = e
        },
      },
    }),
  )
  const bound = mount(t, sys, h)
  const snapshot = bound.state.value
  const obj = snapshot.data.obj
  const shared = { snapshot, obj }
  const untouched = { obj }
  await bound.send({ type: 'SAVE', snapshot, obj, branches: [shared, shared], untouched })
  assert.equal(received.obj, received.snapshot.data.obj)
  assert.equal(received.obj, obj)
  assert.equal(received.branches[0], received.branches[1])
  assert.equal(received.branches[0].snapshot, received.snapshot)
  assert.equal(received.branches[0].obj, obj)
  assert.notEqual(received.untouched, untouched)
  assert.equal(received.untouched.obj, obj)
  assert.equal(shared.snapshot, snapshot)
})

// holds: step.named-run
test('the original subscription identifies a wrapper of both read and send', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const page = state()({ data: { n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
  const h = sys.start('a', page)
  let queued
  const wrapped = {
    ...sys,
    read: (...args) => sys.read(...args),
    send: (...args) => {
      queued = () => sys.send(...args)
      return Promise.resolve()
    },
  }
  const bound = mount(t, wrapped, h)
  await bound.send({ type: 'INC' })
  await queued()
  assert.equal(bound.state.value.data.n, 1)
  await bound.send({ type: 'INC' })
  await sys.stop(h)
  sys.start('a', page)
  await queued()
  assert.equal(sys.read(h).data.n, 0)
})

// holds: package.binding-per-field
test('a component stand-in reads, sends by address and unsubscribes on disposal', async () => {
  const listeners = new Set()
  const standIn = {
    snapshot: { data: { n: 0 } },
    at: (ref) => ({ ref }),
    read({ ref }) {
      assert.equal(ref, 'a')
      return this.snapshot
    },
    async send(to, event) {
      assert.deepEqual(Reflect.ownKeys(to), ['ref'])
      assert.deepEqual([to.ref, event.type], ['a', 'INC'])
      this.snapshot = { ...this.snapshot, data: { n: this.snapshot.data.n + 1 } }
      for (const notify of listeners) notify(['a'])
    },
    subscribe(notify) {
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
  }
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  provide(app, standIn)
  const scope = effectScope()
  try {
    const bound = scope.run(() => app.runWithContext(() => useState('a')))
    assert.equal(listeners.size, 1)
    assert.equal(bound.state.value.data.n, 0)
    await bound.send({ type: 'INC' })
    assert.equal(bound.state.value.data.n, 1)
  } finally {
    scope.stop()
  }
  assert.equal(listeners.size, 0)
})

// holds: step.named-run
test('a forwarded send refuses a substituted system or address before either can handle it', (t) => {
  const a = system(),
    b = system()
  t.after(() => {
    a.close()
    b.close()
  })
  const page = state()({ data: { n: 0 }, on: { INC: () => ({ data: { n: 1 } }) } })
  const h = a.start('p', page)
  const other = a.start('q', page)
  b.start('p', page)
  for (const send of [(to, e) => a.send({ ...to, ref: other.ref }, e), (to, e) => b.send({ ...to }, e)]) {
    const bound = mount(t, { ...a, send }, h)
    assert.throws(() => bound.send({ type: 'INC' }), /original system and address/)
    assert.deepEqual([a.read(h).data.n, a.read(other).data.n, b.read(h).data.n], [0, 0, 0])
  }
})

// holds: step.named-run
test('provide binds each app to the runtime its methods belong to and preserves send decorators', async (t) => {
  const a = system(),
    b = system()
  t.after(() => {
    a.close()
    b.close()
  })
  const start = (sys, id) =>
    sys.start('p', state()({ data: { id, n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } }))
  const ha = start(a, 'a'),
    hb = start(b, 'b')
  let calls = 0
  const wrapper = {
    ...a,
    send(to, event) {
      calls++
      return a.send(to, event)
    },
  }
  assert.throws(() => mount(t, { ...a, read: (h) => b.read(h) }, ha), /original system snapshot/)
  const first = mount(t, wrapper, ha)
  Object.assign(wrapper, b)
  const second = mount(t, wrapper, hb)
  assert.equal(first.state.value.data.id, 'a')
  assert.equal(second.state.value.data.id, 'b')
  await second.send({ type: 'INC' })
  assert.deepEqual([a.read(ha).data.n, b.read(hb).data.n, calls], [0, 1, 0])
  await first.send({ type: 'INC' })
  assert.deepEqual([a.read(ha).data.n, b.read(hb).data.n, calls], [1, 1, 1])
  assert.throws(() => mount(t, { ...a, send: b.send }, ha), /same system/)
  assert.throws(() => mount(t, { ...a, subscribe: b.subscribe }, ha), /same system/)
})

// holds: package.vue-router-sync
test('a synchronous user move following a guard redirect starts a new navigation', async (t) => {
  const { router, bound } = await routed(t, (v) => ({ id: v.data.id }))
  router.beforeEach((to) => (to.path === '/safe' ? '/other' : true))
  const stop = watch(
    () => bound.state.value.data.id,
    (id) => {
      if (id === 'other') void bound.send({ type: 'SYNC', id: 'user' })
    },
    { flush: 'sync' },
  )
  t.after(stop)
  await router.push('/expired')
  await nextTurn()
  assert.equal(bound.state.value.data.id, 'user')
  assert.equal(router.currentRoute.value.path, '/user')
  stop()
  router.back()
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/other')
})

// holds: step.named-run
test('a stale forwarding subscription cannot leave a reader attached to a retired run', async (t) => {
  const sys = system(),
    other = system()
  t.after(() => {
    sys.close()
    other.close()
  })
  const model = (id) => state()({ data: { id, n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
  const a = sys.start('p', model('a'))
  const binding = mount(t, { ...sys, subscribe: (cb) => other.subscribe(cb) }, a)
  await sys.stop(a)
  sys.start('p', model('b'))
  assert.equal(binding.state.value.data.id, 'b')
  await binding.send({ type: 'INC' })
  assert.equal(sys.read(a).data.n, 1)
})

// holds: step.named-run
test('a forwarding decorator can queue the target through Vue and include it in a plain event', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('p', state()({ data: { dest: '' }, on: { SHOW: (e) => ({ data: { dest: e.target.ref } }) } }))
  const q = reactive([])
  const binding = mount(
    t,
    {
      ...sys,
      send(to, e) {
        q.push(to)
        return sys.send(q.shift(), { ...e, target: to })
      },
    },
    h,
  )
  await binding.send({ type: 'SHOW' })
  assert.equal(sys.read(h).data.dest, 'p')
})

// holds: package.binding-per-field
test('a failed initial snapshot check leaves no forwarding subscription', (t) => {
  const sys = system(),
    other = system()
  t.after(() => {
    sys.close()
    other.close()
  })
  const h = sys.start('p', state()({ data: { n: 0 } }))
  let listeners = 0
  const wrapper = {
    ...sys,
    read: (v) => other.read(v),
    subscribe(fn) {
      listeners++
      const off = sys.subscribe(fn)
      return () => {
        listeners--
        off()
      }
    },
  }
  for (let i = 0; i < 3; i++) assert.throws(() => mount(t, wrapper, h), /original system snapshot/)
  assert.equal(listeners, 0)
})

// holds: package.vue-router-sync
test('after a redirect a second move may return to the previous slice, but an unrelated edit does not push', async (t) => {
  for (const edit of [false, true]) {
    const sys = system()
    t.after(() => sys.close())
    const h = sys.start(
      'page',
      state()({
        data: { id: 'home', revision: 0 },
        on: {
          GO: (e) => ({ data: { id: e.id === 'bad' ? 'safe' : edit && e.id === 'other' ? 'second' : e.id } }),
          EDIT: () => ({ data: { revision: 1 } }),
        },
      }),
    )
    const bound = mount(t, sys, h)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:id', component: { render: () => null } }],
    })
    await router.push('/home')
    let redirected = false
    router.beforeEach((to) => {
      if (!redirected && to.path === '/safe') {
        redirected = true
        return '/other'
      }
    })
    const stop = watch(
      () => bound.state.value.data.id,
      (id) => {
        if (id === (edit ? 'second' : 'other')) void bound.send(edit ? { type: 'EDIT' } : { type: 'GO', id: 'safe' })
      },
      { flush: 'sync' },
    )
    t.after(stop)
    t.after(
      useRouteSync(router, bound, {
        readState: (v) => v.data.id,
        readRoute: (r) => r.params.id,
        toEvent: (id) => ({ type: 'GO', id }),
        toLocation: (id) => '/' + id,
      }),
    )
    await router.push('/bad')
    await nextTurn()
    assert.equal(router.currentRoute.value.path, edit ? '/other' : '/safe')
    stop()
    router.back()
    await nextTurn()
    assert.equal(router.currentRoute.value.path, edit ? '/home' : '/other')
  }
})

for (const beforeStart of [false, true]) {
  for (const projectedFirst of [false, true]) {
    // holds: package.binding-per-field
    test(`two projections at one address keep their own views (before start ${beforeStart}, projected first ${projectedFirst})`, async (t) => {
      const sys = system()
      t.after(() => sys.close())
      const model = state()({ data: { n: 1 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
      const project = (by) => ({
        ...sys,
        read(to) {
          const value = sys.read(to)
          return value && { ...value, data: { n: value.data.n + by } }
        },
      })
      const h = sys.at('p')
      if (!beforeStart) sys.start('p', model)
      const sources = [sys, project(100), project(200)]
      if (projectedFirst) sources.reverse()
      const bindings = sources.map((source) => mount(t, source, h))
      if (projectedFirst) bindings.reverse()
      const values = () => bindings.map((b) => b.state.value?.data.n)
      if (beforeStart) {
        assert.deepEqual(values(), [undefined, undefined, undefined])
        sys.start('p', model)
      }
      assert.deepEqual(values(), [1, 101, 201])
      await bindings[1].send({ type: 'INC' })
      assert.deepEqual(values(), [2, 102, 202])
      await sys.stop(h)
      assert.deepEqual(values(), [undefined, undefined, undefined])
      sys.start('p', model)
      assert.deepEqual(values(), [1, 101, 201])
    })
  }
}

// holds: step.named-run
test('a projected read cannot switch runtime or address even when both are empty', (t) => {
  const a = system(),
    b = system()
  t.after(() => {
    a.close()
    b.close()
  })
  const h = a.at('p')
  mount(t, a, h)
  for (const read of [(to) => b.read(to), () => a.read(a.at('other'))]) {
    assert.throws(() => mount(t, { ...a, read }, h), /original system snapshot/)
  }
})

// holds: package.binding-per-field
test('a stand-in needs at only when child is used', async (t) => {
  let count = 0
  const bound = mount(
    t,
    {
      read: () => ({ data: { n: 1 } }),
      subscribe: () => () => {},
      send: async () => {
        count++
      },
    },
    'p',
  )
  assert.equal(bound.state.value.data.n, 1)
  await bound.send({ type: 'INC' })
  assert.equal(count, 1)
  assert.throws(() => bound.child('doc'), /child.*at/)
})

// holds: package.vue-router-sync
test('a projected route normalization replaces the location using the displayed value', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start(
    'p',
    state()({
      data: { id: 'home' },
      on: { OPEN: (e) => ({ data: { id: e.id } }) },
    }),
  )
  const bound = mount(
    t,
    {
      ...sys,
      read(to) {
        const raw = sys.read(to)
        return raw && { ...raw, data: { id: raw.data.id.replace('bad', 'safe') } }
      },
    },
    h,
  )
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id', component: { render: () => null } }],
  })
  await router.push('/home')
  t.after(
    useRouteSync(router, bound, {
      readState: (v) => v.data.id,
      readRoute: (r) => r.params.id,
      toEvent: (id) => ({ type: 'OPEN', id }),
      toLocation: (id) => '/' + id,
    }),
  )
  await router.push('/bad')
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/safe')
  router.back()
  await nextTurn()
  assert.equal(router.currentRoute.value.path, '/home')
})

// holds: step.named-run
test('a failed projection never sends from a stale view to a new run', async (t) => {
  const faults = []
  const sys = system({ onFault: (e) => faults.push(e) })
  t.after(() => sys.close())
  const page = state()({ data: { n: 1 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
  const h = sys.start('p', page)
  let fail = false
  const failure = new Error('projection failed')
  const view = mount(
    t,
    {
      ...sys,
      read(to) {
        const raw = sys.read(to)
        if (fail && raw) throw failure
        return raw && { ...raw, data: { n: raw.data.n + 100 } }
      },
    },
    'p',
  )
  const live = mount(t, sys, h)
  assert.equal(view.state.value.data.n, 101)
  await sys.stop(h)
  fail = true
  sys.start('p', page)
  await view.send({ type: 'INC' })
  assert.equal(live.state.value.data.n, 1)
  assert.equal(view.state.value.data.n, 101)
  assert.deepEqual(faults, [failure])
  fail = false
  await live.send({ type: 'INC' })
  assert.equal(view.state.value.data.n, 102)
})

// holds: step.named-run
test('a projection that switches systems after forwarding a value reports the mismatch', async (t) => {
  const faults = []
  const sys = system({ onFault: (e) => faults.push(e) })
  const other = system()
  t.after(() => {
    sys.close()
    other.close()
  })
  const page = state()({ data: { n: 1 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
  const h = sys.start('p', page)
  other.start('p', page)
  let source = sys
  const view = mount(t, { ...sys, read: (to) => source.read(to) }, h)
  source = other
  await sys.send(h, { type: 'INC' })
  assert.equal(view.state.value.data.n, 1)
  assert.match(faults[0].message, /original system snapshot/)
  source = sys
  await sys.send(h, { type: 'INC' })
  assert.equal(view.state.value.data.n, 3)
})

// holds: package.binding-per-field
test('a projection mounted in a disposed scope captures its own frozen view', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('p', state()({ data: { n: 1 }, on: { INC: () => ({ data: { n: 2 } }) } }))
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, {
    ...sys,
    read(to) {
      const raw = sys.read(to)
      return raw && { ...raw, data: { n: raw.data.n + 100 } }
    },
  })
  const scope = effectScope()
  const views = scope.run(() => {
    scope.stop()
    return app.runWithContext(() => [useState(h), useState('p')])
  })
  await views[0].send({ type: 'INC' })
  assert.equal(sys.read(h).data.n, 2)
  assert.deepEqual(
    views.map((view) => view.state.value?.data.n),
    [101, 101],
  )
})
const refuseSymbols = {
  get(target, key) {
    if (typeof key === 'symbol') throw new Error('unreadable symbol')
    return Reflect.get(target, key)
  },
}
const refuseDescriptors = {
  getOwnPropertyDescriptor() {
    throw new Error('unreadable descriptor')
  },
}
const forwarders = {
  plain: (to, ref) => Object.assign(to, { ref }),
  spread: (to, ref) => ({ ...to, ref }),
  inherited: (to, ref) => Object.create(to, { ref: { value: ref } }),
  reactive: (to, ref) => reactive({ ...to, ref }),
  readonly: (to, ref) => readonly({ ...to, ref }),
  'no symbol reads': (to, ref) => new Proxy({ ...to, ref }, refuseSymbols),
  'no descriptors': (to, ref) => new Proxy({ ...to, ref }, refuseDescriptors),
  'forwarding get': (to, ref) => new Proxy({ ref }, { get: (_, k) => (k === 'ref' ? ref : to[k]) }),
}
for (const [name, forward] of Object.entries(forwarders)) {
  // holds: step.named-run
  test('forwarding preserves both the system and address through ' + name, async (t) => {
    const sys = system()
    const other = system()
    t.after(() => {
      sys.close()
      other.close()
    })
    const page = state()({ data: { n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } })
    const h = sys.start('a', page)
    const b = sys.start('b', page)
    other.start('a', page)
    for (const [receiver, ref] of [
      [sys, 'a'],
      [sys, 'b'],
      [other, 'a'],
    ]) {
      const bound = mount(t, { ...sys, send: (to, e) => receiver.send(forward(to, ref), e) }, h)
      const send = () => bound.send({ type: 'INC' })
      if (receiver === sys && ref === 'a') await send()
      else assert.throws(send, /original system and address/)
    }
    assert.deepEqual([sys.read(h).data.n, sys.read(b).data.n, other.read(h).data.n], [1, 0, 0])
  })
}

// holds: step.named-run
test('send checks and uses one address and refuses a completely unreadable mark', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('a', state()({ data: { n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } }))
  const event = { type: 'INC' }
  await sys.send(new Proxy(h, refuseSymbols), event)
  let reads = 0
  const moving = mount(
    t,
    {
      ...sys,
      send: (to, e) =>
        sys.send(
          {
            ...to,
            get ref() {
              return ++reads === 1 ? 'a' : 'b'
            },
          },
          e,
        ),
    },
    h,
  )
  await moving.send(event)
  assert.equal(reads, 1)
  const opaque = mount(
    t,
    { ...sys, send: (to, e) => sys.send(new Proxy(to, { ...refuseSymbols, ...refuseDescriptors }), e) },
    h,
  )
  assert.throws(() => opaque.send(event), /verify/)
  assert.equal(sys.read(h).data.n, 2)
})

// holds: step.named-run
test('a projection that once returned the original snapshot may fail after reading a replacement run', async (t) => {
  const faults = []
  const sys = system({ onFault: (e) => faults.push(e) })
  t.after(() => sys.close())
  const page = state()({
    data: { id: given, clicks: 0 },
    on: { CLICK: (_, { data }) => ({ data: { clicks: data.clicks + 1 } }) },
  })
  const root = sys.start(
    'root',
    state()({
      data: { id: 'one' },
      starts: (start) => ({ page: start({ state: page, from: ['id'], args: (d) => ({ id: d.id }) }) }),
      on: { SHOW: (e) => ({ data: { id: e.id } }) },
    }),
  )
  const h = sys.at('root/page')
  const failure = new Error('formatting failed')
  const view = mount(
    t,
    {
      ...sys,
      read(to) {
        const raw = sys.read(to)
        if (!raw || raw.data.id === 'one') return raw
        if (raw.data.id === 'two') throw failure
        return { ...raw, data: { ...raw.data, id: 'view:' + raw.data.id } }
      },
    },
    h,
  )
  assert.equal(view.state.value.data.id, 'one')
  await sys.send(root, { type: 'SHOW', id: 'two' })
  assert.deepEqual(faults, [failure])
  assert.equal(view.state.value.data.id, 'one')
  await view.send({ type: 'CLICK' })
  assert.equal(sys.read(h).data.clicks, 0)
  await sys.send(root, { type: 'SHOW', id: 'three' })
  assert.equal(view.state.value.data.id, 'view:three')
})
