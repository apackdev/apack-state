import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { computed, createApp, createRenderer, effectScope, ref, shallowRef, nextTick, watch } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { CommitFailed, state, system } from '../../package/index.ts'
import { seeded } from '../../package/random.ts'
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
function mounted(sys, name = 'page') {
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  provide(app, sys)
  const scope = effectScope()
  const bound = scope.run(() => app.runWithContext(() => useState(name)))
  return { bound, dispose: () => scope.stop() }
}
function mount(t, sys, name) {
  const { bound, dispose } = mounted(sys, name)
  t.after(dispose)
  return bound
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

const normalizingPage = state()({
  data: { id: 'a', applied: [] },
  on: {
    OPEN: (e) => ({ data: { id: e.id } }),
    ROUTE: (e, { data }) => ({
      data: { id: e.id === 'a' && e.normalize ? 'fallback' : e.id, applied: data.applied.concat(e.id) },
    }),
  },
})

// holds: package.vue-router-sync
test('an earlier push redirects to a duplicate and cancels the latest push without changing the URL', async (t) => {
  for (const make of [system, runtime(reference)]) {
    for (const early of [false, true]) {
      const router = await real('/a')
      const sys = make({ clock: manualClock() })
      t.after(() => sys.close())
      sys.start('page', normalizingPage)
      const bound = mount(t, sys)
      const errors = [],
        outcomes = []
      const install = () => router.beforeEach((to) => (to.path === '/x' ? '/a' : undefined))
      if (early) install()
      t.after(useRouteSync(router, bound, { ...pages, onError: (error) => errors.push(error) }))
      if (!early) install()
      router.afterEach((to, _, failure) => outcomes.push([to.path, failure?.type]))
      const x = bound.send({ type: 'OPEN', id: 'x' })
      await nextTick()
      const b = bound.send({ type: 'OPEN', id: 'b' })
      await Promise.all([x, b])
      await turn()
      await turn()
      assert.deepEqual(outcomes, [
        ['/a', 16],
        ['/b', 8],
      ])
      assert.deepEqual([bound.state.value.data.id, bound.state.value.data.applied, errors], ['a', ['a'], []])
    }
  }
})

// holds: package.vue-router-sync
test('an intervening failed navigation cannot authorize rollback while the next navigation is pending', async (t) => {
  for (const make of [system, runtime(reference)]) {
    for (const failed of ['blocked', 'thrown', 'duplicate']) {
      const router = await real('/a')
      const sys = make({ clock: manualClock() })
      t.after(() => sys.close())
      sys.start('page', normalizingPage)
      const bound = mount(t, sys)
      const errors = []
      t.after(
        useRouteSync(router, bound, {
          ...pages,
          toEvent: (id) => ({ type: 'ROUTE', id, normalize: true }),
          onError: (error) => errors.push(error),
        }),
      )
      const b = Promise.withResolvers(),
        d = Promise.withResolvers()
      const started = []
      router.beforeEach((to) => {
        started.push(to.path)
        if (to.path === '/c') {
          if (failed === 'thrown') throw new Error('refused')
          return false
        }
        return to.path === '/b' ? b.promise : d.promise
      })
      await bound.send({ type: 'OPEN', id: 'b' })
      await turn()
      const c = router.push(failed === 'duplicate' ? '/a' : '/c')
      if (failed === 'thrown') await assert.rejects(c, /refused/)
      else assert.equal((await c).type, failed === 'duplicate' ? 16 : 4)
      const external = router.push('/d')
      await turn()
      assert.equal(started.at(-1), '/d')
      b.resolve()
      await turn()
      const midway = bound.state.value.data.applied
      d.resolve()
      const outcome = await external
      await turn()
      assert.deepEqual(midway, [])
      assert.equal(outcome, undefined)
      assert.deepEqual([bound.state.value.data.applied, router.currentRoute.value.path, errors], [['d'], '/d', []])
    }
  }
})

// holds: package.vue-router-sync
test('a push blocked before sync cannot roll back a newer observed guard', async (t) => {
  for (const reject of [false, true]) {
    const router = await real('/a')
    const current = ref('a'),
      b = Promise.withResolvers(),
      d = Promise.withResolvers()
    const events = [],
      errors = []
    router.beforeEach((to) => (to.path === '/b' ? b.promise : undefined))
    t.after(
      useRouteSync(
        router,
        {
          state: current,
          send(id) {
            events.push(id)
            current.value = id === 'a' ? 'fallback' : id
          },
        },
        { ...byId, onError: (e) => errors.push(e) },
      ),
    )
    router.beforeEach((to) => (to.path === '/d' ? d.promise : undefined))
    current.value = 'b'
    await turn()
    const pending = router.push('/d')
    await turn()
    if (reject) b.reject(new Error('obsolete'))
    else b.resolve(false)
    await turn()
    const interim = [current.value, router.currentRoute.value.path]
    d.resolve()
    const outcome = await pending
    await turn()
    assert.deepEqual(interim, ['b', '/a'])
    assert.equal(outcome, undefined)
    assert.deepEqual([events, errors, current.value], [['d'], [], 'd'])
  }
})

// holds: package.vue-router-sync
test('a settled replacement still supersedes an earlier guard failure before sync saw the push', async (t) => {
  const router = await real('/a')
  const current = ref('a')
  const b = Promise.withResolvers()
  const errors = []
  router.beforeEach((to) => {
    if (to.path === '/b') return b.promise
    if (to.path === '/active') throw new Error('active')
  })
  t.after(
    useRouteSync(
      router,
      {
        state: current,
        send(id) {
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
  router.beforeEach((to) => to.path !== '/d')
  current.value = 'b'
  await turn()
  assert.equal((await router.push('/d')).type, 4)
  await turn()
  b.reject(new Error('obsolete'))
  await turn()
  assert.deepEqual([errors, current.value, router.currentRoute.value.path], [[], 'a', '/a'])
  // The next push can fail before our guard too. This time it owns the failure.
  current.value = 'active'
  await turn()
  assert.deepEqual([errors, current.value], [['active'], 'active'])
})

// holds: package.vue-router-sync
test('a delayed route send defers normalization and rollback while a new guard is pending', async (t) => {
  for (const failed of [false, true]) {
    for (const action of ['accept', 'abort', 'throw', 'stop', 'redirect-abort', 'redirect-throw', 'move']) {
      const router = await real('/a')
      // A redirect may finish in an earlier guard, before sync sees the new target.
      router.beforeEach((to) => {
        if (to.path === '/via') return '/c'
        if (to.path !== '/c') return
        if (action === 'redirect-throw') throw new Error('guard failed')
        return false
      })
      const current = shallowRef({ id: 'a' })
      const sent = Promise.withResolvers(),
        guard = Promise.withResolvers()
      const moves = [],
        errors = []
      const hooks = new Set()
      const track = (register) => (fn) => {
        const off = register(fn)
        hooks.add(off)
        return () => {
          hooks.delete(off)
          off()
        }
      }
      const stop = useRouteSync(
        { ...router, afterEach: track(router.afterEach), onError: track(router.onError) },
        {
          state: current,
          async send(id) {
            if (id === 'bad') {
              await sent.promise
              if (failed) throw new Error('commit failed')
              id = 'fallback'
            }
            current.value = { id }
          },
        },
        { ...byId, readState: (v) => v.id, onError: (e) => errors.push(e.message) },
      )
      t.after(stop)
      router.beforeEach((to) => {
        moves.push(to.path)
        if (to.path === '/d') return guard.promise
      })
      await router.push('/bad')
      const next = router.push('/d')
      await turn()
      sent.resolve()
      await turn()
      assert.deepEqual(moves, ['/bad', '/d'])
      if (action === 'stop') {
        stop()
        assert.equal(hooks.size, 0)
      }
      if (action === 'move') {
        current.value = { id: 'independent' }
        await turn()
        assert.deepEqual(moves, ['/bad', '/d', '/independent'])
      }
      if (action === 'throw') guard.reject(new Error('guard failed'))
      else if (action.startsWith('redirect')) guard.resolve(action === 'redirect-throw' ? '/via' : '/c')
      else guard.resolve(action === 'accept' || action === 'move')
      if (action.endsWith('throw')) await assert.rejects(next, /guard failed/)
      else await next
      await turn()
      const revert = action.endsWith('abort') || action.endsWith('throw')
      const expected = action === 'move' ? 'independent' : action === 'accept' ? 'd' : failed ? 'a' : 'fallback'
      assert.equal(current.value.id, expected)
      assert.equal(router.currentRoute.value.path, action === 'stop' ? '/bad' : '/' + expected)
      assert.deepEqual(errors, failed && (revert || action === 'move') ? ['commit failed'] : [])
      assert.equal(hooks.size, 0)
      if (action.startsWith('redirect')) {
        current.value = { id: 'independent' }
        await turn()
        assert.equal(router.currentRoute.value.path, '/independent')
      }
    }
  }
})

// Once the send rejects, the next independent state move owns recovery. Check
// the notification and its order before we let the older guard settle.
async function failedSave({ allow, action, timing, reason, earlier }, label) {
  const router = await real('/a')
  const current = shallowRef({ id: 'a' })
  const first = Promise.withResolvers()
  const save = Promise.withResolvers()
  const guard = Promise.withResolvers()
  const trace = []
  const handlerError = Error('handler failed')
  const stop = useRouteSync(
    router,
    {
      state: current,
      send(id) {
        if (id === 'first') return first.promise
        trace.push('send ' + id)
        if (id === 'd') return save.promise
        current.value = { id }
      },
    },
    {
      ...byId,
      readState: (value) => value.id,
      toLocation(id) {
        trace.push('navigate ' + id)
        return '/' + id
      },
      onError(error, takeOver) {
        trace.push(error === reason ? 'reported' : 'wrong error')
        if (action === 'stop') stop()
        if (action === 'takeOver') takeOver()
        if (action === 'throw') throw handlerError
        if (['a', 'd', 'y'].includes(action)) current.value = { id: action }
      },
    },
  )
  router.beforeEach((to) => {
    if (to.path === '/guard') {
      trace.push('guard')
      return guard.promise
    }
  })
  try {
    if (earlier === 'superseded') {
      await router.push('/first')
      current.value = { id: 'prior' }
      await nextTick()
    }
    await router.push('/d')
    const pending = router.push('/guard')
    await turn()
    first.resolve()
    if (earlier === 'pending') {
      current.value = { id: 'prior' }
      await nextTick()
    }
    save.reject(reason)
    if (timing === 'microtask') await Promise.resolve()
    if (timing === 'later') {
      await turn()
      current.value = { ...current.value, unrelated: true }
      await nextTick()
    }
    assert.deepEqual(trace, ['send d', 'guard'], label)
    const move = earlier ? 'a' : 'x'
    current.value = { id: move }
    await turn()
    const id = ['a', 'd', 'y'].includes(action) ? action : move
    const expected = ['send d', 'guard', 'reported']
    if (action !== 'stop') expected.push('navigate ' + id)
    assert.deepEqual(trace, expected, label)
    assert.equal(router.currentRoute.value.path, action === 'stop' ? '/d' : '/' + id, label)
    guard.resolve(allow)
    await pending
    await turn()
    assert.deepEqual(trace, expected, label)
    assert.equal(current.value.id, id, label)
    assert.equal(router.currentRoute.value.path, action === 'stop' ? (allow ? '/guard' : '/d') : '/' + id, label)
  } finally {
    stop()
    guard.resolve(false)
  }
  return handlerError
}

for (const action of ['move', 'takeOver', 'stop', 'throw', 'y', 'a', 'd']) {
  // holds: package.vue-router-sync
  test('a state move reports a deferred save failure once before navigation: ' + action, async (t) => {
    const logged = []
    t.mock.method(console, 'error', (error) => logged.push(error))
    for (const allow of [true, false]) {
      for (const timing of ['later', 'together']) {
        const reason = timing === 'later' ? Error('commit failed') : undefined
        const error = await failedSave({ allow, action, timing, reason }, timing + ' allow=' + allow)
        if (action === 'throw') assert.equal(logged.shift(), error)
        assert.deepEqual(logged, [])
      }
    }
  })
}

// holds: package.vue-router-sync
test('a replaced save preserves the last observed page across a later failure', async () => {
  for (const timing of ['together', 'later']) {
    // Both saves held back the state watcher. A return from prior to a must
    // navigate, while a change to an unrelated field on prior must not.
    await failedSave({ allow: true, action: 'move', timing, reason: Error('failed'), earlier: 'superseded' }, timing)
  }
})

// holds: package.vue-router-sync
test('seeded moves during failed saves preserve the error and the newest destination', async () => {
  for (let seed = 1; seed <= 128; seed++) {
    const random = seeded(seed)
    await failedSave(
      {
        allow: !!random.int(2),
        action: random.pick(['move', 'takeOver', 'stop', 'a', 'd', 'y']),
        timing: random.pick(['together', 'microtask', 'later']),
        reason: random.pick([Error('save ' + seed), undefined, null, 0]),
        earlier: random.pick([undefined, 'pending', 'superseded']),
      },
      'seed ' + seed,
    )
  }
})

// holds: package.vue-router-sync
test('an older push reaching sync late cannot hide the active guard error or its recovery', async (t) => {
  for (const before of [1, 2, 3]) {
    const router = await real('/a')
    const current = ref('a')
    const failure = new Error('blocked b')
    const errors = [],
      sends = []
    router.beforeEach((to) => {
      if (to.path === '/b') throw failure
    })
    // The older push can reach sync before or after the error hook but still
    // be waiting for cancellation when the current push rejects.
    for (let i = 0; i < before; i++) {
      router.beforeEach(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })
    }
    t.after(
      useRouteSync(
        router,
        { state: current, send: (id) => sends.push(id) },
        {
          ...byId,
          onError(error, takeOver) {
            errors.push(error)
            takeOver()
          },
        },
      ),
    )
    const external = router.push('/e')
    current.value = 'b'
    assert.equal((await external).type, 8)
    await turn()
    assert.deepEqual([errors, sends], [[failure], []], 'earlier async guards: ' + before)
  }
})

for (const overlap of ['send', 'push']) {
  // holds: package.vue-router-sync
  test(`a late guard cancellation cannot release a ${overlap} while a newer guard is live`, async (t) => {
    const router = await real('/a')
    const current = shallowRef({ id: 'a' })
    const held = Promise.withResolvers()
    const b = Promise.withResolvers()
    const c = Promise.withResolvers()
    const d = Promise.withResolvers()
    const moves = []
    // The older /c reaches sync after /d because their guards run on opposite sides of sync.
    router.beforeEach((to) => (to.path === '/c' ? c.promise : undefined))
    t.after(
      useRouteSync(
        router,
        {
          state: current,
          async send(id) {
            if (id === 'bad') await held.promise
            current.value = { id: id === 'bad' || id === 'a' ? 'fallback' : id }
          },
        },
        { ...byId, readState: (v) => v.id },
      ),
    )
    router.beforeEach((to) => {
      moves.push(to.path)
      if (to.path === '/b') return b.promise
      if (to.path === '/d') return d.promise
    })
    if (overlap === 'send') await router.push('/bad')
    else current.value = { id: 'b' }
    await turn()
    const older = router.push('/c')
    await turn()
    const newer = router.push('/d')
    await turn()
    b.resolve()
    await turn()
    c.resolve()
    assert.equal((await older).type, 8)
    held.resolve()
    await turn()
    await turn()
    const beforeRelease = [...moves]
    d.resolve()
    const outcome = await newer
    await turn()
    assert.ok(!beforeRelease.includes('/fallback'))
    assert.equal(outcome, undefined)
    assert.deepEqual([current.value.id, router.currentRoute.value.path], ['d', '/d'])
  })
}

// holds: package.vue-router-sync
test('a blocked state move in the same tick as an external push settles even if sync observes the push late', async (t) => {
  const router = await real('/a')
  router.beforeEach((to) => to.path !== '/b')
  router.beforeEach(() => {})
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
      { ...byId, onError: (e) => errors.push(e) },
    ),
  )
  const external = router.push('/e')
  current.value = 'b'
  assert.equal((await external).type, 8)
  await turn()
  await turn()
  assert.deepEqual([sends, errors, current.value, router.currentRoute.value.path], [['a'], [], 'a', '/a'])
})

for (const outcome of ['abort', 'reject', 'duplicate']) {
  // holds: package.vue-router-sync
  test('an overlapping ' + outcome + ' releases a delayed route send only if it ends the latest guard', async (t) => {
    const router = await real('/a')
    const current = shallowRef({ id: 'a' })
    const sent = Promise.withResolvers(),
      c = Promise.withResolvers(),
      d = Promise.withResolvers()
    const moves = []
    t.after(
      useRouteSync(
        router,
        {
          state: current,
          async send(id) {
            if (id === 'bad') {
              await sent.promise
              id = 'fallback'
            }
            current.value = { id }
          },
        },
        { ...byId, readState: (v) => v.id },
      ),
    )
    router.beforeEach((to) => {
      moves.push(to.path)
      if (to.path === '/c') return c.promise
      if (to.path === '/d') return d.promise
    })
    router.onError(() => {})
    await router.push('/bad')
    const duplicate = outcome === 'duplicate'
    const older = duplicate ? undefined : router.push('/c')
    await turn()
    const newer = router.push('/d')
    await turn()
    if (duplicate) {
      // A duplicate supersedes /d without running beforeEach.
      assert.equal((await router.push('/bad')).type, 16)
    } else if (outcome === 'reject') {
      c.reject(new Error('obsolete'))
      await assert.rejects(older, /obsolete/)
    } else {
      c.resolve(false)
      assert.equal((await older).type, 4)
    }
    sent.resolve()
    await turn()
    const beforeRelease = [...moves]
    d.resolve()
    const result = await newer
    await turn()
    assert.deepEqual(beforeRelease, duplicate ? ['/bad', '/d', '/fallback'] : ['/bad', '/c', '/d'])
    assert.equal(result?.type, duplicate ? 8 : undefined)
    const expected = duplicate ? 'fallback' : 'd'
    assert.deepEqual([current.value.id, router.currentRoute.value.path], [expected, '/' + expected])
  })
}

// holds: package.vue-router-sync
test('an older push redirected to a blocked page can be the last navigation to settle', async (t) => {
  const router = await real('/a')
  const current = ref('a')
  const sends = [],
    errors = []
  router.beforeEach((to) => {
    if (to.path === '/admin') return '/home'
    if (to.path === '/home') return false
  })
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
      { ...byId, onError: (error) => errors.push(error) },
    ),
  )
  current.value = 'admin'
  await nextTick()
  current.value = 'edit'
  await turn()
  await turn()
  assert.deepEqual([sends, errors, current.value, router.currentRoute.value.path], [['a'], [], 'a', '/a'])
})

for (const old of ['allow', 'abort', 'throw', 'same error']) {
  for (const outcome of ['block', 'throw', 'takeOver', 'replacement', 'blocked replacement']) {
    // holds: package.vue-router-sync
    test(
      'a late guard for an older move cannot supersede the active move on ' + outcome + ' (old guard: ' + old + ')',
      async (t) => {
        for (const order of ['together', 'active first', 'older first']) {
          const router = await real('/a')
          const sys = system()
          t.after(() => sys.close())
          sys.start('page', normalizingPage)
          const bound = mount(t, sys)
          const errors = [],
            visits = []
          const before = Promise.withResolvers(),
            after = Promise.withResolvers(),
            active = Promise.withResolvers(),
            newest = Promise.withResolvers()
          const failure = new Error('b failed')
          router.beforeEach((to) => (to.path === '/old' ? before.promise : undefined))
          t.after(
            useRouteSync(router, bound, {
              ...pages,
              onError(error, takeOver) {
                errors.push(error)
                if (outcome === 'takeOver') takeOver()
              },
            }),
          )
          router.beforeEach((to) => {
            visits.push(to.path)
            if (to.path === '/b') return active.promise
            if (to.path === '/old') return after.promise
            if (to.path === '/new') return newest.promise
          })
          await bound.send({ type: 'OPEN', id: 'old' })
          await turn()
          await bound.send({ type: 'OPEN', id: 'b' })
          await turn()
          const replacement = outcome.endsWith('replacement') ? router.push('/new') : undefined
          if (replacement) await turn()
          before.resolve()
          await turn()
          assert.deepEqual(visits, replacement ? ['/b', '/new', '/old'] : ['/b', '/old'])
          const blocked = outcome === 'blocked replacement'
          if (blocked) {
            newest.resolve(false)
            assert.equal((await replacement).type, 4)
            await turn()
          }
          const endOlder = () => {
            if (old === 'throw') after.reject(new Error('old failed'))
            else if (old === 'same error') after.reject(failure)
            else after.resolve(old === 'abort' ? false : undefined)
          }
          if (order === 'older first') {
            endOlder()
            await turn()
          }
          if (blocked) active.resolve()
          else if (outcome === 'block') active.resolve(false)
          else active.reject(failure)
          if (order === 'active first') await turn()
          if (order !== 'older first') endOlder()
          await turn()
          await turn()
          if (replacement && !blocked) {
            assert.deepEqual([errors, bound.state.value.data], [[], { id: 'b', applied: [] }], order)
            newest.resolve()
            await replacement
            await turn()
            assert.deepEqual([errors, bound.state.value.data], [[], { id: 'new', applied: ['new'] }], order)
            continue
          }
          assert.equal(errors.length, blocked || outcome === 'block' ? 0 : 1, order)
          if (errors.length) assert.equal(errors[0], failure, order)
          const { id, applied } = bound.state.value.data
          assert.deepEqual(
            [id, applied, router.currentRoute.value.path],
            outcome === 'takeOver' ? ['b', [], '/a'] : ['a', ['a'], '/a'],
            order,
          )
        }
      },
    )
  }
}

const listPage = state()({
  data: { id: 'a', revision: 0 },
  on: {
    OPEN: (e) => ({ data: { id: e.id } }),
    ROUTE: (e) => ({ data: { id: e.id === 'n' ? 'a' : e.id === 'norm' ? 'list' : e.id } }),
    EDIT: (_, { data }) => ({ data: { revision: data.revision + 1 } }),
  },
})

// The failed save and the state watcher can resume in either order when
// /guard aborts. The new move needs its own navigation in both orders.
async function moveAtGuardExit(make, { timing, outcome, takeOver, end, edit, throws, prior }, label) {
  const router = await real('/a')
  const sys = make({ clock: manualClock() })
  sys.start('page', listPage)
  const { bound, dispose } = mounted(sys)
  const scope = effectScope()
  const guard = Promise.withResolvers()
  const save = Promise.withResolvers()
  const failure = Error('commit failed')
  const trace = []
  const stop = scope.run(() =>
    useRouteSync(
      {
        ...router,
        push(to) {
          trace.push('push ' + to)
          return router.push(to)
        },
        replace(to) {
          trace.push('replace ' + to)
          return router.replace(to)
        },
      },
      {
        state: bound.state,
        send(event) {
          trace.push('send ' + event.id)
          return trace.length === 1 ? save.promise : bound.send(event)
        },
      },
      {
        ...pages,
        equal(a, b) {
          if (end && a === 'x' && b === 'a') {
            trace.push(end)
            if (end === 'stop') stop()
            else scope.stop()
          }
          return a === b
        },
        onError(error, take) {
          trace.push(error === failure ? 'error' : 'wrong error')
          if (takeOver) take()
        },
      },
    ),
  )
  router.beforeEach((to) => {
    if (to.path === '/guard') return guard.promise
    if (to.path === '/x' && outcome === 'block') return false
    if (to.path === '/x' && outcome === 'redirect') return '/a'
  })
  const target = prior ? 'a' : 'x'
  const open = () => bound.send({ type: 'OPEN', id: target })
  const move = async (to) => {
    if (to.path !== '/guard') return
    if (timing === 'nextTick') await nextTick()
    await open()
  }
  const install = () =>
    throws ? router.onError((_error, to) => move(to)) : router.afterEach((to, _from, failed) => failed && move(to))
  try {
    if (throws && timing === 'waiting') router.onError(() => {})
    if (timing === 'sync' || timing === 'nextTick') install()
    await router.push('/d')
    const pending = router.push('/guard')
    await turn()
    if (prior) {
      await bound.send({ type: 'OPEN', id: 'prior' })
      await nextTick()
    }
    save.reject(failure)
    await turn()
    if (edit) await bound.send({ type: 'EDIT' })
    assert.deepEqual(trace, ['send d'], label)
    if (timing === 'waiting') await open()
    if (timing === 'late hook') install()
    if (throws) {
      guard.reject(Error('guard failed'))
      await assert.rejects(pending, /guard failed/)
    } else {
      guard.resolve(false)
      await pending
    }
    await turn()
    await turn()
    if (end) {
      assert.deepEqual(trace, ['send d', end], label)
      return
    }
    const id = outcome === 'block' ? 'd' : outcome === 'redirect' ? 'a' : target
    const expected = ['send d', 'error', 'push /' + target]
    if (id !== target) expected.push('send ' + id)
    assert.deepEqual(
      [bound.state.value.data.id, router.currentRoute.value.path, trace],
      [id, '/' + id, expected],
      label,
    )
  } finally {
    guard.resolve(false)
    scope.stop()
    dispose()
    sys.close()
  }
}

for (const timing of ['sync', 'nextTick']) {
  for (const outcome of ['takeOver', 'block', 'redirect']) {
    // holds: package.vue-router-sync
    test('a move at guard exit keeps its own recovery: ' + timing + ' ' + outcome, async () => {
      for (const make of [system, runtime(reference)]) {
        await moveAtGuardExit(make, { timing, outcome, takeOver: outcome === 'takeOver' }, outcome)
      }
    })
  }
}
// holds: package.vue-router-sync
test('a return to the original page at guard exit still navigates after a held move', async () => {
  // Sync last navigated from a, but the watcher already saw prior while /d was saving.
  for (const make of [system, runtime(reference)]) {
    await moveAtGuardExit(make, { timing: 'nextTick', prior: true, takeOver: true }, 'prior to a')
  }
})

for (const end of ['stop', 'dispose']) {
  // holds: package.vue-router-sync
  test(end + ' inside equal suppresses the deferred save error', async () => {
    for (const timing of ['waiting', 'nextTick']) await moveAtGuardExit(system, { timing, end }, timing)
  })
}

// holds: package.vue-router-sync
test('seeded guard exits reconcile failed saves regardless of watcher order', async () => {
  for (let seed = 1; seed <= 128; seed++) {
    const random = seeded(seed)
    const options = {
      timing: random.pick(['waiting', 'sync', 'nextTick', 'late hook']),
      outcome: random.pick(['allow', 'block', 'redirect']),
      takeOver: !!random.int(2),
      edit: !!random.int(2),
      throws: !!random.int(2),
    }
    await moveAtGuardExit(
      random.pick([system, runtime(reference)]),
      options,
      'seed ' + seed + ' ' + JSON.stringify(options),
    )
  }
})

// The route write is held at the store while /guard reaches beforeEach. A
// normalization still belongs to the route, but a separate OPEN owns the URL.
async function overtakingMove(make, { route, id, timing, outcome, early, edit }, label) {
  const router = await real('/a')
  const { store, flush } = delayed()
  const sys = make({ store, clock: manualClock() })
  sys.start('page', listPage)
  flush()
  const { bound, dispose } = mounted(sys)
  const wait = Promise.withResolvers()
  const seen = [],
    sent = [],
    errors = []
  const install = () =>
    router.beforeEach((to) => {
      seen.push(to.path)
      if (to.path === '/guard') return outcome === 'invalid' ? { name: 'missing' } : wait.promise
    })
  if (early) install()
  const stop = useRouteSync(router, bound, {
    ...pages,
    toEvent(id) {
      sent.push(id)
      return pages.toEvent(id)
    },
    onError: (error) => errors.push(error),
  })
  if (!early) install()
  try {
    await router.push('/' + route)
    const push = router.push('/guard')
    if (outcome === 'invalid') await assert.rejects(push)
    await turn()
    assert.deepEqual(seen, ['/' + route, '/guard'], label)
    if (timing !== 'together') flush()
    if (timing === 'later') {
      await turn()
      if (edit) {
        const change = bound.send({ type: 'EDIT' })
        flush()
        await change
        await turn()
      }
      // Neither normalization nor a non-URL edit may cancel the guard.
      assert.deepEqual(seen, ['/' + route, '/guard'], label)
    }
    const moved = bound.send({ type: 'OPEN', id })
    if (edit) void bound.send({ type: 'EDIT' })
    flush()
    await moved
    await turn()
    if (outcome === 'accept' || outcome === 'block') {
      wait.resolve(outcome === 'accept')
      await push
      flush()
      await turn()
    }
    assert.deepEqual(
      [bound.state.value.data.id, router.currentRoute.value.path, sent, errors],
      [id, '/' + id, [route], []],
      label,
    )
    assert.deepEqual(seen, ['/' + route, '/guard', ...(id === route ? [] : ['/' + id])], label)
  } finally {
    stop()
    wait.resolve(false)
    dispose()
    sys.close()
  }
}

for (const outcome of ['accept', 'block', 'pending', 'invalid']) {
  // holds: package.vue-router-sync
  test('a later OPEN supersedes a settled route send waiting on a guard: ' + outcome, async () => {
    for (const make of [system, runtime(reference)]) {
      await overtakingMove(
        make,
        { route: 'd', id: 'x', timing: 'later', outcome },
        make === system ? 'core' : 'reference',
      )
    }
  })
}

// holds: package.vue-router-sync
test('seeded independent moves supersede deferred route corrections', async () => {
  for (let seed = 1; seed <= 128; seed++) {
    const random = seeded(seed)
    const early = !!random.int(2)
    const route = early ? 'd' : random.pick(['d', 'norm'])
    const options = {
      route,
      early,
      // Include moving back to the previous state, or moving from a
      // normalized state to the URL already shown in the address bar.
      id: random.pick(route === 'norm' ? ['x', 'a', 'norm'] : ['x', 'a']),
      timing: random.pick(['together', 'adjacent', 'later']),
      outcome: random.pick(['accept', 'block', 'pending', 'invalid']),
      edit: !!random.int(2),
    }
    const make = random.pick([system, runtime(reference)])
    await overtakingMove(make, options, 'seed ' + seed + ' ' + JSON.stringify(options))
  }
})

// holds: package.vue-router-sync
test('a later move in the same watermark flush gets its own recovery, including a redirected correction', async (t) => {
  for (const make of [system, runtime(reference)]) {
    for (const outcome of ['block', 'throw', 'takeOver', 'redirect']) {
      const router = await real('/a')
      const { store, flush } = delayed()
      const sys = make({ store, clock: manualClock() })
      t.after(() => sys.close())
      sys.start('page', listPage)
      flush()
      const bound = mount(t, sys)
      const failure = new Error('guard failed')
      const errors = []
      router.beforeEach((to) => {
        if (to.path === '/throw') {
          if (outcome === 'block' || outcome === 'redirect') return false
          throw failure
        }
        if (to.path === '/list' && outcome === 'redirect') return '/home'
      })
      t.after(
        useRouteSync(router, bound, {
          ...pages,
          onError(error, takeOver) {
            errors.push(error)
            if (outcome === 'takeOver') takeOver()
          },
        }),
      )
      const first = bound.send({ type: 'OPEN', id: 'other' })
      await router.push('/norm')
      await turn()
      const last = bound.send({ type: 'OPEN', id: 'throw' })
      assert.equal(store.committed() - store.durable(), 3)
      for (let step = 0; step < 5 && store.durable() < store.committed(); step++) {
        flush()
        await turn()
      }
      assert.equal(store.durable(), store.committed(), outcome)
      await Promise.all([first, last])
      const id = outcome === 'redirect' ? 'home' : 'list'
      assert.deepEqual(
        [bound.state.value.data.id, router.currentRoute.value.path],
        outcome === 'takeOver' ? ['throw', '/norm'] : [id, '/' + id],
        outcome,
      )
      assert.deepEqual(errors, outcome === 'throw' || outcome === 'takeOver' ? [failure] : [])
    }
  }
})

for (const timing of ['direct', 'immediate', 'alternating', 'alternating with edit']) {
  for (const limit of [0, 1, 2, 3, 16]) {
    // holds: package.vue-router-sync
    test(`${timing} subscriber recovery after ${limit} competing moves`, async (t) => {
      for (const make of [system, runtime(reference)]) {
        for (const redirect of [false, true]) {
          const router = await real('/a')
          const { store, flush } = delayed()
          const sys = make({ clock: manualClock(), ...(timing === 'direct' ? {} : { store }) })
          t.after(() => sys.close())
          const h = sys.start('page', listPage)
          if (timing !== 'direct') {
            flush()
            let requests = 0
            store.sync = () => {
              // Alternate a delayed route event and an immediate subscriber
              // move so both can publish before the first promise settles.
              if (timing !== 'immediate' && ++requests % 2) queueMicrotask(flush)
              else flush()
            }
          }
          const bound = mount(t, sys)
          const edit = timing === 'alternating with edit'
          const sends = [],
            errors = []
          let attempts = 0
          router.beforeEach((to) => {
            if (to.path === '/b') return false
            if (redirect && to.path === '/a') return '/home'
          })
          t.after(
            useRouteSync(
              router,
              {
                state: bound.state,
                send(event) {
                  sends.push(event.id)
                  const sent = bound.send(event)
                  if (edit) void bound.send({ type: 'EDIT' })
                  return sent
                },
              },
              { ...pages, onError: (error) => errors.push(error) },
            ),
          )
          sys.subscribe(() => {
            const { id, revision } = sys.read(h).data
            if (id === 'a' && (!edit || revision > attempts) && attempts < limit) {
              attempts++
              void bound.send({ type: 'OPEN', id: 'b' })
            }
          })
          await router.push('/n')
          await turn()
          await turn()
          const label = (make === system ? 'core' : 'reference') + (redirect ? ' with redirect' : '')
          assert.deepEqual(errors, [], label)
          // A persistent subscriber has a safety cutoff well beyond the four
          // allowed sends. A final redirect can legitimately take a fifth send.
          if (limit === 16) {
            assert.deepEqual([attempts, sends], [4, ['n', 'n', 'n', 'n']], label)
          } else {
            const id = redirect ? 'home' : 'a'
            assert.equal(attempts, limit, label)
            assert.deepEqual([bound.state.value.data.id, router.currentRoute.value.path], [id, '/' + id], label)
            const expected = Array(limit + 1).fill('n')
            if (redirect) expected.push('home')
            assert.deepEqual(sends, expected, label)
          }
        }
      }
    })
  }
}

// holds: package.vue-router-sync
test('seeded limited subscribers reconcile through delayed confirmations and guards on both sides', async (t) => {
  // Seed 6 used to strand the URL on /norm after a blocked move and an early throw.
  const counts = { converged: 0, exhausted: 0, unreachable: 0 }
  for (let seed = 1; seed <= 128; seed++) {
    const random = seeded(seed)
    const moves = Array.from({ length: random.int(5) }, () => random.pick(['block', 'early', 'late']))
    const target = random.pick(['open', 'redirect', 'unreachable'])
    const label = 'seed ' + seed + ' ' + moves.join(',') + ' -> ' + target
    const router = await real('/a')
    const clock = manualClock()
    const { store, flush } = delayed()
    const sys = system({ store, clock })
    sys.start('page', listPage)
    flush()
    let immediate = false
    store.sync = () => {
      // Route writes take 2–8 ms. A subscriber competes in that turn,
      // before the route send settles.
      if (immediate) {
        immediate = false
        flush()
      } else clock.after(2 + random.int(7), flush)
    }
    const { bound, dispose } = mounted(sys)
    const sends = [],
      attempts = [],
      failures = [],
      errors = []
    let targetBlocked = false
    const fail = () => {
      const error = new Error('guard ' + failures.length)
      failures.push(error)
      throw error
    }
    router.beforeEach((to) => {
      const id = to.params.id
      if (id === 'list' && target === 'unreachable') {
        targetBlocked = true
        return false
      }
      if (id === 'list' && target === 'redirect') return '/home'
      if (id === 'early' || id === 'late' || id === 'block') attempts.push(id)
      if (id === 'early') fail()
    })
    const stop = useRouteSync(router, bound, {
      ...pages,
      toEvent(id) {
        sends.push(id)
        return pages.toEvent(id)
      },
      onError: (error) => errors.push(error),
    })
    router.beforeEach((to) => {
      if (to.path === '/late') fail()
      if (to.path === '/block') return false
    })
    let moved = 0
    sys.subscribe(() => {
      if (bound.state.value.data.id !== 'list' || moved >= moves.length) return
      immediate = true
      void bound.send({ type: 'OPEN', id: moves[moved++] })
    })
    try {
      await router.push('/norm')
      for (let i = 0; i < 12; i++) {
        await turn()
        clock.advance(8)
      }
      assert.equal(store.committed(), store.durable(), label)
      assert.deepEqual(attempts, moves, label)
      assert.equal(failures.length, moves.filter((id) => id !== 'block').length, label)
      assert.equal(errors.length, failures.length, label)
      for (const [i, error] of errors.entries()) assert.equal(error, failures[i], label)
      const result = [bound.state.value.data.id, router.currentRoute.value.params.id]
      if (moves.length === 4) {
        assert.deepEqual(sends, ['norm', 'norm', 'norm', 'norm'], label)
        assert.deepEqual(result, [moves[3], 'norm'], label)
        counts.exhausted++
      } else if (target === 'unreachable') {
        assert.ok(targetBlocked, label)
        assert.deepEqual(result, ['list', 'norm'], label)
        counts.unreachable++
      } else {
        const id = target === 'redirect' ? 'home' : 'list'
        assert.deepEqual(result, [id, id], label)
        counts.converged++
      }
    } finally {
      stop()
      dispose()
      sys.close()
    }
  }
  t.diagnostic(
    `Subscriber schedules: ${counts.converged} converged, ${counts.exhausted} exhausted, ${counts.unreachable} unreachable`,
  )
  for (const count of Object.values(counts)) assert.ok(count > 0)
})

// holds: package.vue-router-sync
test('seeded guards on both sides of sync reconcile across delayed store confirmations', async () => {
  // Keep later moves during a retry, a cancelled normalization and multiple
  // overlapping confirmations from longer runs.
  const seeds = [829, 1566, 3510, ...Array.from({ length: 128 }, (_, i) => i + 1)]
  for (const seed of seeds) {
    const random = seeded(seed)
    const router = await real('/start', '/a')
    const clock = manualClock()
    const { store, flush } = delayed()
    const sys = system({ store, clock })
    sys.start('page', listPage)
    flush()
    store.sync = () => {
      clock.after(2 + random.int(7), flush)
    }
    const { bound, dispose } = mounted(sys)
    const errors = [],
      failures = [],
      trace = []
    router.beforeEach(async (to) => {
      if (to.path === '/admin') return '/home'
      if (to.path === '/home') return false
      if (to.path === '/slow') await turn()
    })
    const stop = useRouteSync(router, bound, {
      ...pages,
      onError(error) {
        errors.push(error)
      },
    })
    router.beforeEach((to) => {
      if (to.path === '/throw') {
        const failure = new Error('blocked')
        failures.push(failure)
        throw failure
      }
      if (to.path === '/block') return false
    })
    // Track errors from external pushes separately. Only the binding's own
    // active rejection is eligible for its onError.
    const external = []
    router.onError(() => {})
    try {
      for (let move = 0; move < 10; move++) {
        const id = random.pick(['a', 'b', 'slow', 'admin', 'norm', 'throw', 'block'])
        const action = random.pick(['open', 'open', 'push', 'back'])
        const gap = random.int(8)
        trace.push(action + ' ' + id + ' +' + gap)
        if (action === 'open') void bound.send({ type: 'OPEN', id })
        else if (action === 'push') void router.push('/' + id).catch((error) => external.push(error))
        else router.back()
        clock.advance(gap)
        if (gap % 2) await turn()
        else await nextTick()
      }
      // A guard can release a queued navigation, which can in turn write a step.
      const drain = async () => {
        for (let i = 0; i < 8; i++) {
          await turn()
          clock.advance(8)
        }
        assert.equal(store.durable(), store.committed())
      }
      await drain()
      const label = 'seed ' + seed + ' ' + trace.join(', ')
      assert.equal(bound.state.value.data.id, router.currentRoute.value.params.id, label)
      assert.equal(new Set(errors).size, errors.length, label)
      assert.ok(
        errors.every((error) => failures.includes(error) && !external.includes(error)),
        label,
      )
      const count = errors.length
      void bound.send({ type: 'OPEN', id: 'throw' })
      await drain()
      assert.equal(errors.length, count + 1, label)
      assert.equal(errors.at(-1), failures.at(-1), label)
      assert.equal(bound.state.value.data.id, router.currentRoute.value.params.id, label)
    } finally {
      stop()
      dispose()
      sys.close()
    }
  }
})

// holds: package.vue-router-sync
test('real router interleavings respect pending replacements and reconcile when all guards settle', async () => {
  const ids = ['a', 'b', 'c', 'slow', 'block', 'redirect', 'throw']
  // Keep throw-then-redirect, duplicate-during-correction, overlapping redirects
  // an obsolete guard (2746) and late cancellations after a rejection or abort.
  const seeds = [3209, 3697, 1854, 2746, 16135, 2169, 4113, 11601, ...Array.from({ length: 512 }, (_, i) => i + 1)]
  const run = async (early, seed) => {
    const random = seeded(seed)
    const router = await real('/start', '/a')
    const current = shallowRef({ id: 'a' })
    const trace = [],
      held = [],
      unexpected = []
    let pending,
      moves = 0
    const refused = new Error('refused')
    const onError = (e) => {
      if (e !== refused) unexpected.push(e)
    }
    const guard = (to) => {
      switch (to.params.id) {
        case 'slow': {
          const gate = Promise.withResolvers()
          held.push(gate)
          return gate.promise
        }
        case 'block':
          return false
        case 'redirect':
          return '/a'
        case 'throw':
          throw refused
      }
    }
    if (early) router.beforeEach(guard)
    if (early === 2) router.beforeEach(() => {})
    const stop = useRouteSync(
      {
        ...router,
        // Record exactly what sync can see, without inserting another guard.
        beforeEach: (observe) =>
          router.beforeEach((to) => {
            pending = to
            return observe(to)
          }),
      },
      {
        state: current,
        send(id) {
          trace.push('send ' + id)
          if (pending) unexpected.push('sent while ' + pending.path + ' pending')
          // An early rollback would immediately supersede a still-viable navigation.
          current.value = { id: id === 'a' ? 'fallback' : id }
        },
      },
      {
        ...byId,
        readState: (v) => v.id,
        toLocation(id) {
          trace.push('navigate ' + id)
          if (++moves > 24) throw new Error('unbounded navigation')
          return '/' + id
        },
        onError,
      },
    )
    if (!early) router.beforeEach(guard)
    const ended = (to, failure) => {
      if (to === pending || failure?.type === 16) pending = undefined
    }
    router.afterEach((to, _, failure) => ended(to, failure))
    router.onError((_, to) => ended(to))
    const release = () => {
      const index = random.int(held.length)
      const decision = random.pick([true, false])
      trace.push('release ' + index + ' ' + decision)
      held.splice(index, 1)[0].resolve(decision)
    }
    try {
      for (let i = 0; i < (early ? 14 : 10); i++) {
        const action = random.pick(['set', 'set', 'push', 'push', 'back', held.length ? 'release' : 'set'])
        const id = random.pick(ids)
        if (action === 'release') release()
        else if (action === 'back') {
          trace.push('back')
          router.back()
        } else if (action === 'set') {
          trace.push('set ' + id)
          current.value = { id }
        } else {
          trace.push('push ' + id)
          void router.push('/' + id).catch(onError)
        }
        // Preserve the original schedules with the guard after sync. Earlier
        // guards also exercise same-tick moves and gaps within the guard queue.
        const gap = early ? random.int(6) : random.int(2) ? 1 : 2
        if (gap === 1) await nextTick()
        else if (gap === 2) await turn()
        else for (let j = 0; j < gap; j++) await Promise.resolve()
      }
      await turn()
      while (held.length) {
        release()
        await turn()
      }
      await turn()
      assert.deepEqual(
        [unexpected, current.value.id],
        [[], router.currentRoute.value.params.id],
        early + ' earlier guards, seed ' + seed + ' ' + trace.join(', '),
      )
    } finally {
      stop()
    }
  }
  for (const early of [0, 1, 2]) for (const seed of seeds) await run(early, seed)
})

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
