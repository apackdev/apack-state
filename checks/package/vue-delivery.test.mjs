import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createApp, effectScope, reactive, shallowReactive, ref, watch } from 'vue'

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
  assert.equal(received.untouched, untouched)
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
