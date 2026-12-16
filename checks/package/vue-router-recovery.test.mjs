import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { computed, createApp, createRenderer, effectScope, ref, shallowRef, nextTick, watch } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { CommitFailed, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const identity = (value) => value
const plain = { readRoute: identity, readState: identity, toEvent: identity, toLocation: identity }
const real = async (...paths) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'page', path: '/:id', component: { render: () => null } }],
  })
  for (const path of paths) await router.push(path)
  return router
}
const byId = { ...plain, readRoute: (r) => r.params.id, toLocation: (id) => '/' + id }
function delayed() {
  let commit = 0,
    durable = 0,
    told
  return {
    store: {
      watermark: true,
      committed: () => commit,
      durable: () => durable,
      watch: (cb) => {
        told = cb
        return () => {
          told = undefined
        }
      },
      sync: () => {},
      step: (run) => {
        run((f) => f())
        return { kind: 'committed', commit: ++commit }
      },
    },
    flush() {
      durable = commit
      told.durable(durable)
    },
  }
}
function mount(t, sys, name = 'page') {
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  return scope.run(() => app.runWithContext(() => useState(name)))
}

const page = state()({
  data: { id: 'c', revision: 0 },
  on: {
    OPEN: (e) => ({ data: { id: e.id } }),
    ROUTE: (e) => (e.id === 'ignored' ? undefined : { data: { id: e.id } }),
    EDIT: (_, { data }) => ({ data: { revision: data.revision + 1 } }),
  },
})
const pages = { ...byId, readState: (v) => v.data.id, toEvent: (id) => ({ type: 'ROUTE', id }) }

// holds: package.vue-router-sync
test('a failed commit rolls the route back unless onError explicitly takes over navigation', async (t) => {
  for (const make of [system, runtime(reference)]) {
    for (const recover of [true, false]) {
      let failed = false
      const store = delayed()
      const step = store.store.step
      store.store.step = (run) => (failed ? { kind: 'aborted', why: 'failed' } : step(run))
      const sys = make({ store: store.store, clock: manualClock(), onDefect: () => {} })
      t.after(() => sys.close())
      sys.start('page', page)
      store.flush()
      const router = await real('/c')
      const bound = mount(t, sys)
      const errors = []
      let recovery
      t.after(
        useRouteSync(router, bound, {
          ...pages,
          onError(err, takeOver) {
            errors.push(err)
            if (recover) {
              recovery = router.push('/other')
              takeOver()
            }
          },
        }),
      )
      failed = true
      await router.push('/bad')
      await turn()
      await recovery
      assert.equal(errors.length, 1)
      assert.ok(errors[0] instanceof CommitFailed)
      assert.equal(router.currentRoute.value.path, recover ? '/other' : '/c')
    }
  }
})

// holds: package.vue-router-sync
test('Back to b then opening d in the same watermark flush preserves b in history', async (t) => {
  for (const make of [system, runtime(reference)]) {
    const { store, flush } = delayed()
    const sys = make({ store, clock: manualClock() })
    t.after(() => sys.close())
    sys.start('page', page)
    flush()
    const router = await real('/a', '/b', '/c')
    const bound = mount(t, sys)
    t.after(useRouteSync(router, bound, pages))
    router.back()
    await turn()
    assert.equal(router.currentRoute.value.path, '/b')
    assert.equal(bound.state.value.data.id, 'c')
    const opened = bound.send({ type: 'OPEN', id: 'd' })
    flush()
    await opened
    await turn()
    assert.equal(router.currentRoute.value.path, '/d')
    router.back()
    await turn()
    flush()
    await turn()
    assert.equal(router.currentRoute.value.path, '/b')
    assert.equal(bound.state.value.data.id, 'b')
  }
})

// holds: package.vue-router-sync
test('an unrelated change before or after an ignored route does not normalize the URL', async (t) => {
  for (const make of [system, runtime(reference)]) {
    for (const order of ['immediate', 'held-before', 'held-after']) {
      const held = order !== 'immediate'
      const { store, flush } = delayed()
      const sys = make({ ...(held ? { store } : {}), clock: manualClock() })
      t.after(() => sys.close())
      sys.start('page', page)
      if (held) flush()
      const router = await real('/c')
      const bound = mount(t, sys)
      t.after(useRouteSync(router, bound, pages))
      if (order === 'held-before') void bound.send({ type: 'EDIT' })
      else t.after(watch(router.currentRoute, () => void bound.send({ type: 'EDIT' })))
      await router.push('/ignored')
      await nextTick()
      if (held) flush()
      await turn()
      assert.equal(bound.state.value.data.revision, 1)
      assert.equal(bound.state.value.data.id, 'c')
      assert.equal(router.currentRoute.value.path, '/ignored')
    }
  }
})

// holds: package.vue-router-sync
test('a push cancelled by a slower navigation never sends the previous page', async (t) => {
  const router = await real('/a')
  const current = ref('a')
  const sends = [],
    errors = []
  t.after(
    useRouteSync(
      router,
      {
        state: current,
        send: (id) => {
          sends.push(id)
          current.value = id
        },
      },
      { ...byId, onError: (e) => errors.push(e) },
    ),
  )
  const b = Promise.withResolvers(),
    c = Promise.withResolvers()
  router.beforeEach((to) => (to.path === '/b' ? b.promise : c.promise))
  current.value = 'b'
  await turn()
  const external = router.push('/c')
  await turn()
  b.resolve()
  await turn()
  assert.deepEqual(sends, [])
  assert.equal(current.value, 'b')
  c.resolve()
  await external
  await turn()
  assert.deepEqual(sends, ['c'])
  assert.deepEqual(errors, [])
})

const renderer = createRenderer({
  createComment: () => ({}),
  insert: () => {},
  remove: () => {},
})
const install = (t, inComponent, start) => {
  if (!inComponent) {
    t.after(start())
    return
  }
  const app = renderer.createApp({
    setup() {
      start()
      return () => null
    },
  })
  app.mount({})
  t.after(() => app.unmount())
}

for (const field of ['readState', 'readRoute']) {
  // holds: package.vue-router-sync
  test('default equality rejects nested ' + field + ' at setup and accepts a supplied equal', async () => {
    for (const bad of [{ nested: { id: 'a' } }, [{ id: 'a' }], { tag: [['a']] }]) {
      const cur = shallowRef('a'),
        value = shallowRef('a')
      const events = []
      const send = (v) => {
        events.push(v)
        value.value = v
      }
      const move = async (v) => {
        events.push(v)
        cur.value = v
      }
      const router = { currentRoute: cur, push: move, replace: move }
      assert.throws(
        () => useRouteSync(router, { state: value, send }, { ...plain, [field]: () => bad }),
        new RegExp(field + '.*equal'),
      )
      cur.value = 'b'
      value.value = 'c'
      await nextTick()
      assert.deepEqual(events, [])
      const stop = useRouteSync(router, { state: value, send }, { ...plain, [field]: () => bad, equal: () => true })
      stop()
    }
  })
}

for (const [name, project] of [
  ['flat arrays', (x) => [...x]],
  ['array-valued query fields', (x) => ({ tag: [...x] })],
]) {
  // holds: package.vue-router-sync
  test('default equality supports ' + name, async (t) => {
    const router = await real('/a?tag=a&tag=b')
    const tags = ref(['a', 'b'])
    const unwrap = (s) => s.tag ?? s
    const sends = []
    t.after(
      useRouteSync(
        router,
        {
          state: tags,
          send: (value) => {
            sends.push(value)
            tags.value = value
          },
        },
        {
          readRoute: (r) => project(r.query.tag),
          readState: project,
          toEvent: unwrap,
          toLocation: (v) => ({ path: '/a', query: { tag: unwrap(v) } }),
        },
      ),
    )
    tags.value = ['a', 'c']
    await turn()
    assert.deepEqual(router.currentRoute.value.query.tag, ['a', 'c'])
    assert.deepEqual(sends, [])
    await router.push('/a?tag=b&tag=c')
    await turn()
    assert.deepEqual(sends, [['b', 'c']])
  })
}

for (const component of [true, false]) {
  for (const sink of [true, false]) {
    const label = (component ? 'component' : 'bootstrap') + ' ' + (sink ? 'onError' : 'console')
    // holds: package.vue-router-sync
    test('invalid later slices stop sync once and spare queued work: ' + label, async (t) => {
      const errors = []
      const report = (err) => errors.push(err)
      t.mock.method(console, 'error', (err) => {
        report(err)
        throw new Error('console failed')
      })
      for (const pending of ['send', 'navigation']) {
        errors.length = 0
        const route = shallowRef('a'),
          value = shallowRef('a')
        const calls = []
        const work = Promise.withResolvers()
        const send = (v) => {
          calls.push(['sent', v])
          return work.promise
        }
        const move = (v) => {
          calls.push(['moved', v])
          return work.promise
        }
        install(t, component, () =>
          useRouteSync(
            { currentRoute: route, push: move, replace: move },
            { state: value, send },
            { ...plain, ...(sink ? { onError: report } : {}) },
          ),
        )
        const first = pending === 'send' ? route : value
        const second = pending === 'send' ? value : route
        first.value = 'b'
        await nextTick()
        const queued = []
        t.after(watch(second, () => queued.push('ran')))
        second.value = { nested: { id: 'x' } }
        await nextTick()
        assert.deepEqual(queued, ['ran'])
        work.reject(new Error('superseded'))
        first.value = 'c'
        second.value = 'd'
        await turn()
        assert.equal(errors.length, 1)
        assert.match(errors[0].message, /equal/)
        assert.deepEqual(calls, [[pending === 'send' ? 'sent' : 'moved', 'b']])
      }
    })

    // holds: package.vue-router-sync
    test('navigation errors report once, roll back and leave sync active: ' + label, async (t) => {
      const router = await real('/a')
      router.onError(() => {})
      const current = ref('a')
      const errors = []
      const report = (err) => errors.push(err)
      t.mock.method(console, 'error', report)
      router.beforeEach((to) => {
        if (to.path === '/reject') throw new Error('guard error')
        if (to.path === '/abort') return false
      })
      install(t, component, () =>
        useRouteSync(
          router,
          {
            state: current,
            send: (id) => {
              current.value = id
            },
          },
          {
            ...byId,
            toLocation: (id) => (id === 'typo' ? { name: 'oops' } : '/' + id),
            ...(sink ? { onError: report } : {}),
          },
        ),
      )
      for (const id of ['typo', 'reject', 'abort']) {
        current.value = id
        await turn()
        assert.equal(current.value, 'a')
      }
      assert.equal(errors.length, 2)
      assert.match(errors[0].message, /oops/)
      assert.match(errors[1].message, /guard error/)
      current.value = 'ok'
      await turn()
      assert.equal(router.currentRoute.value.path, '/ok')
    })
  }
}

// holds: package.vue-router-sync
test('a nested slice on redirect or async settlement cannot enter reconciliation', async (t) => {
  for (const phase of ['redirect', 'settlement']) {
    const router = await real('/a')
    const id = ref('a')
    const errors = [],
      events = []
    const work = Promise.withResolvers()
    let invalid = false
    router.beforeEach((to) => (to.path === '/normalized' ? '/redirect' : true))
    t.after(
      useRouteSync(
        router,
        {
          state: id,
          send: (value) => {
            events.push(value)
            if (phase === 'settlement') return work.promise
            id.value = 'normalized'
            invalid = true
          },
        },
        {
          ...byId,
          readState: (v) => (invalid && phase === 'settlement' ? { bad: { v } } : v),
          readRoute: (r) => (invalid && r.path === '/normalized' ? { bad: { value: 'normalized' } } : r.params.id),
          onError: (e) => errors.push(e),
        },
      ),
    )
    await router.push('/bad')
    await turn()
    if (phase === 'settlement') {
      invalid = true
      work.resolve()
      await turn()
    }
    assert.equal(errors.length, 1)
    assert.match(errors[0].message, /equal/)
    invalid = false
    await router.push('/other')
    await turn()
    assert.deepEqual(events, ['bad'])
  }
})

for (const outcome of ['abort', 'error', 'duplicate']) {
  // holds: package.vue-router-sync
  test('reconciles a cancelled push after a superseding ' + outcome, async (t) => {
    for (const first of [true, false]) {
      const router = await real('/a')
      const current = ref('a')
      const sends = []
      t.after(
        useRouteSync(
          router,
          {
            state: current,
            send(id) {
              sends.push(id)
              current.value = id
            },
          },
          byId,
        ),
      )
      const b = Promise.withResolvers(),
        c = Promise.withResolvers()
      router.beforeEach((to) => (to.path === '/b' ? b.promise : c.promise))
      current.value = 'b'
      await turn()
      const external = router.push(outcome === 'duplicate' ? '/a' : '/c')
      const done = outcome === 'error' ? assert.rejects(external, /guard failed/) : external
      const fail = () => (outcome === 'error' ? c.reject(new Error('guard failed')) : c.resolve(false))
      if (first) fail()
      await turn()
      b.resolve()
      await turn()
      if (!first) {
        if (outcome !== 'duplicate') assert.deepEqual(sends, [])
        fail()
      }
      await done
      await turn()
      assert.deepEqual([sends, current.value, router.currentRoute.value.path], [['a'], 'a', '/a'])
    }
  })
}

// holds: package.vue-router-sync
test('a forwarding async send retains a delayed normalization and Back skips the invalid URL', async (t) => {
  for (const wrap of [false, true]) {
    const { store, flush } = delayed()
    const sys = system({ store, clock: manualClock() })
    t.after(() => sys.close())
    sys.start(
      'page',
      state()({ data: { id: 'home' }, on: { ROUTE: (e) => ({ data: { id: e.id === 'bad' ? 'safe' : e.id } }) } }),
    )
    flush()
    const router = await real('/home')
    const bound = mount(t, sys)
    t.after(useRouteSync(router, wrap ? { ...bound, send: async (e) => bound.send(e) } : bound, pages))
    await router.push('/bad')
    await turn()
    flush()
    await turn()
    assert.equal(router.currentRoute.value.path, '/safe')
    router.back()
    await turn()
    flush()
    await turn()
    assert.deepEqual([router.currentRoute.value.path, bound.state.value.data.id], ['/home', 'home'])
  }
})

// holds: package.vue-router-sync
test('taking over a failed navigation preserves intent and leaves the next move live', async (t) => {
  const router = await real('/a')
  router.onError(() => {})
  router.beforeEach((to) => {
    if (to.path === '/b') throw new Error('guard failure')
  })
  const current = ref('a')
  const sends = [],
    errors = []
  t.after(
    useRouteSync(
      router,
      {
        state: current,
        send(id) {
          sends.push(id)
          current.value = id
        },
      },
      {
        ...byId,
        onError(error, takeOver) {
          errors.push(error.message)
          takeOver()
        },
      },
    ),
  )
  current.value = 'b'
  await turn()
  assert.deepEqual(errors, ['guard failure'])
  assert.deepEqual([current.value, router.currentRoute.value.path, sends], ['b', '/a', []])
  current.value = 'c'
  await turn()
  assert.deepEqual([current.value, router.currentRoute.value.path, sends], ['c', '/c', []])
})

// holds: package.vue-router-sync
test('one route projection preserves two states moving in the same tick', async (t) => {
  const router = await real('/test?x=a&y=b&keep=yes#hash')
  const sys = system()
  t.after(() => sys.close())
  const change = (e) => ({ data: { id: e.id } })
  sys.start(
    'x',
    state()({
      data: { id: 'a' },
      on: {
        OPEN: change,
        ROUTE: ({ x, y }, { tell }) => {
          tell('y', { type: 'OPEN', id: y })
          return { data: { id: x } }
        },
      },
    }),
  )
  sys.start('y', state()({ data: { id: 'b' }, on: { OPEN: change } }))
  const x = mount(t, sys, 'x'),
    y = mount(t, sys, 'y')
  const moves = []
  router.afterEach((to) => moves.push(to.fullPath))
  const pair = {
    state: computed(() => ({ x: x.state.value.data.id, y: y.state.value.data.id })),
    send: x.send,
  }
  t.after(
    useRouteSync(router, pair, {
      readState: identity,
      readRoute: ({ query }) => ({ x: query.x, y: query.y }),
      toEvent: (slice) => ({ type: 'ROUTE', ...slice }),
      toLocation: (slice, route) => ({ path: route.path, query: { ...route.query, ...slice }, hash: route.hash }),
    }),
  )
  await Promise.all([x.send({ type: 'OPEN', id: 'A' }), y.send({ type: 'OPEN', id: 'B' })])
  await turn()
  assert.deepEqual(moves, ['/test?x=A&y=B&keep=yes#hash'])
  assert.deepEqual(pair.state.value, { x: 'A', y: 'B' })
  router.back()
  await turn()
  assert.deepEqual(pair.state.value, { x: 'a', y: 'b' })
  assert.equal(moves.length, 2)
})

for (const disposal of ['manual', 'scope']) {
  // holds: package.vue-router-sync
  test(disposal + ' stop detaches all navigation hooks while the replacement is pending', async () => {
    const active = { beforeEach: 0, afterEach: 0, onError: 0 }
    const register = (hook) => () => {
      active[hook]++
      return () => {
        active[hook]--
      }
    }
    const router = {
      currentRoute: ref('a'),
      push: async () => ({ type: 8 }),
      replace: async () => {},
      beforeEach: register('beforeEach'),
      afterEach: register('afterEach'),
      onError: register('onError'),
    }
    const current = ref('a')
    const scope = effectScope()
    const stop = scope.run(() =>
      useRouteSync(
        router,
        {
          state: current,
          send() {
            assert.fail('disposed')
          },
        },
        plain,
      ),
    )
    current.value = 'b'
    await turn()
    assert.deepEqual(active, { beforeEach: 1, afterEach: 1, onError: 1 })
    if (disposal === 'manual') stop()
    else scope.stop()
    await turn()
    assert.deepEqual(active, { beforeEach: 0, afterEach: 0, onError: 0 })
    stop()
    scope.stop()
    assert.deepEqual(active, { beforeEach: 0, afterEach: 0, onError: 0 })
  })
}

// holds: package.vue-router-sync
test('an obsolete guard cannot complete a newer navigation while its replacement is pending', async (t) => {
  for (const early of [true, false])
    for (const error of [false, true, 'primitive']) {
      const router = await real('/a')
      const current = ref('a')
      const sends = []
      const guards = { '/x': Promise.withResolvers(), '/b': Promise.withResolvers(), '/c': Promise.withResolvers() }
      const install = () => router.beforeEach((to) => guards[to.path]?.promise)
      if (early) install()
      t.after(
        useRouteSync(
          router,
          {
            state: current,
            send(id) {
              sends.push(id)
              current.value = id === 'a' ? 'd' : id
            },
          },
          byId,
        ),
      )
      if (!early) install()
      current.value = 'x'
      await turn()
      current.value = 'b'
      await turn()
      const external = router.push('/c')
      await turn()
      if (error) guards['/x'].reject(error === 'primitive' ? 'obsolete' : new Error('obsolete'))
      else guards['/x'].resolve(false)
      await turn()
      guards['/b'].resolve()
      await turn()
      assert.deepEqual(sends, [])
      guards['/c'].resolve()
      await external
      await turn()
      assert.deepEqual([sends, current.value, router.currentRoute.value.path], [['c'], 'c', '/c'])
    }
})

// holds: package.vue-router-sync
test('an external guard abort is distinct from a pending push with the same projected id', async (t) => {
  const router = await real('/a')
  router.beforeEach((to) => to.query.block !== '1')
  const current = ref('a')
  const sends = []
  t.after(
    useRouteSync(
      router,
      {
        state: current,
        send(id) {
          sends.push(id)
          current.value = id
        },
      },
      byId,
    ),
  )
  current.value = 'x'
  await nextTick()
  current.value = 'b'
  await nextTick()
  const failure = await router.push('/x?block=1')
  assert.equal(failure.type, 4)
  await turn()
  assert.deepEqual([sends, current.value, router.currentRoute.value.fullPath], [['a'], 'a', '/a'])
})

// holds: package.vue-router-sync
test('a duplicate external push completes while a previous push for the same id is still held', async (t) => {
  for (const early of [true, false]) {
    const router = await real('/a')
    const current = ref('a')
    const x = Promise.withResolvers(),
      b = Promise.withResolvers()
    const hold = () =>
      router.beforeEach((to) => {
        if (to.query.allow !== '1') return to.path === '/x' ? x.promise : b.promise
      })
    const failures = []
    router.afterEach((_, __, failure) => {
      if (failure) failures.push(failure.type)
    })
    if (early) hold()
    t.after(
      useRouteSync(
        router,
        {
          state: current,
          send(id) {
            current.value = id
          },
        },
        byId,
      ),
    )
    if (!early) hold()
    current.value = 'x'
    await turn()
    await router.push('/x?allow=1')
    await turn()
    current.value = 'b'
    await turn()
    await router.push('/x?allow=1')
    await turn()
    b.resolve()
    await turn()
    assert.equal(current.value, 'x')
    x.resolve()
    await turn()
    assert.deepEqual([failures, current.value, router.currentRoute.value.fullPath], [[16, 8, 8], 'x', '/x?allow=1'])
  }
})

// holds: package.vue-router-sync
test('an obsolete and an external guard may reject with the very same Error', async (t) => {
  for (const early of [true, false])
    for (const order of [
      ['/x', '/c'],
      ['/c', '/x'],
    ]) {
      const router = await real('/a')
      const current = ref('a')
      const guards = { '/x': Promise.withResolvers(), '/b': Promise.withResolvers(), '/c': Promise.withResolvers() }
      const install = () => router.beforeEach((to) => guards[to.path]?.promise)
      if (early) install()
      t.after(
        useRouteSync(
          router,
          {
            state: current,
            send(id) {
              current.value = id
            },
          },
          byId,
        ),
      )
      if (!early) install()
      current.value = 'x'
      await turn()
      current.value = 'b'
      await turn()
      const external = assert.rejects(router.push('/c'), /refused/)
      await turn()
      const failure = new Error('refused')
      for (const path of order) guards[path].reject(failure)
      await external
      guards['/b'].resolve()
      await turn()
      assert.deepEqual([current.value, router.currentRoute.value.path], ['a', '/a'])
    }
})

// holds: package.vue-router-sync
test('an observed replacement stays pending if the guard it superseded aborts or throws', async (t) => {
  for (const fails of [false, true]) {
    const router = await real('/a')
    const current = ref('a'),
      sends = [],
      errors = []
    t.after(
      useRouteSync(
        router,
        {
          state: current,
          send(id) {
            sends.push(id)
            current.value = id === 'a' ? 'd' : id
          },
        },
        { ...byId, onError: (e) => errors.push(e) },
      ),
    )
    const b = Promise.withResolvers(),
      c = Promise.withResolvers()
    router.beforeEach((to) => (to.path === '/b' ? b.promise : c.promise))
    current.value = 'b'
    await turn()
    const external = router.push('/c')
    await turn()
    if (fails) b.reject(new Error('old'))
    else b.resolve(false)
    await turn()
    assert.deepEqual([sends, errors], [[], []])
    c.resolve()
    await external
    await turn()
    assert.deepEqual([sends, current.value, router.currentRoute.value.path], [['c'], 'c', '/c'])
  }
})

// holds: package.vue-router-sync
test('the active push still reports its own rejection when an older push shares the error', async (t) => {
  const router = await real('/a')
  const current = ref('a')
  const errors = []
  t.after(
    useRouteSync(
      router,
      {
        state: current,
        send(id) {
          current.value = id
        },
      },
      { ...byId, onError: (e) => errors.push(e) },
    ),
  )
  const x = Promise.withResolvers(),
    b = Promise.withResolvers()
  router.beforeEach((to) => (to.path === '/x' ? x.promise : b.promise))
  current.value = 'x'
  await turn()
  current.value = 'b'
  await turn()
  const failure = new Error('refused')
  b.reject(failure)
  x.reject(failure)
  await turn()
  assert.deepEqual([errors, current.value, router.currentRoute.value.path], [[failure], 'a', '/a'])
})
