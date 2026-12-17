import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createApp, effectScope, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { state, system } from '../../package/index.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'

// Keep each guard pending until the test explicitly lets it settle. The router's
// error hook records the original failure separately from the binding's callback.
async function pages(t, recover, early) {
  const sys = system()
  const scope = effectScope()
  const app = createApp({})
  const { provide, useState } = vueBinding()
  sys.start('page', state()({ data: { id: 'a' }, on: { OPEN: ({ id }) => ({ data: { id } }) } }))
  provide(app, sys)
  const bound = scope.run(() => app.runWithContext(() => useState('page')))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:id', component: { render: () => null } }],
  })
  await router.push('/a')
  const sent = [],
    errors = [],
    seen = [],
    routerErrors = []
  const failure = new Error('c failed')
  const gates = {
    d: Promise.withResolvers(),
    b: Promise.withResolvers(),
    p: Promise.withResolvers(),
    c: Promise.withResolvers(),
  }
  if (early)
    router.beforeEach((to) => {
      if (to.path === '/d') {
        if (early === 'throw') throw Error('d failed')
        return false
      }
    })
  const hooks = new Set()
  const track = (register) => (callback) => {
    const remove = register(callback)
    hooks.add(remove)
    return () => {
      hooks.delete(remove)
      remove()
    }
  }
  const observed = { ...router, afterEach: track(router.afterEach), onError: track(router.onError) }
  const stop = useRouteSync(observed, bound, {
    readRoute: (r) => r.params.id,
    readState: (v) => v.data.id,
    toLocation: (id) => '/' + id,
    toEvent(id) {
      sent.push(id)
      return { type: 'OPEN', id }
    },
    onError(error, takeOver) {
      errors.push(error)
      if (recover instanceof Error) throw recover
      if (recover) {
        takeOver()
        void router.replace('/safe')
      }
    },
  })
  t.after(() => {
    stop()
    scope.stop()
    sys.close()
  })
  router.onError((error) => routerErrors.push(error))
  router.beforeEach(async (to) => {
    const id = to.params.id
    seen.push(id)
    if (id === 'c') {
      if (early) return gates.c.promise
      await gates.c.promise
      throw failure
    }
    if (id === 'd') {
      if ((await gates.d.promise) === 'throw') throw Error('d failed')
      return false
    }
    if (id === 'b' || id === 'p') {
      const outcome = await gates[id].promise
      if (outcome instanceof Error) throw outcome
      return outcome
    }
  })
  const open = async (id) => {
    await bound.send({ type: 'OPEN', id })
    await turn()
  }
  const release = async (id, outcome) => {
    gates[id].resolve(outcome)
    await turn()
    await turn()
  }
  const result = () => ({
    errors: errors.length,
    sent,
    state: bound.state.value.data.id,
    path: router.currentRoute.value.path,
  })
  return { hooks, router, stop, open, release, result, seen, errors, routerErrors, failure }
}

for (const older of ['one bound push', 'two bound pushes', 'an external push']) {
  // holds: package.vue-router-sync
  test('takeOver keeps /safe after redirects from ' + older, async (t) => {
    const s = await pages(t, true)
    let external
    if (older === 'two bound pushes') await s.open('p')
    if (older === 'an external push') {
      external = s.router.push('/b')
      await turn()
    } else await s.open('b')
    await s.open('c')
    assert.deepEqual(s.seen, older === 'two bound pushes' ? ['p', 'b', 'c'] : ['b', 'c'])
    await s.release('c')
    assert.equal(s.routerErrors[0], s.failure)
    await s.release('b', '/login')
    if (older === 'two bound pushes') {
      assert.deepEqual(s.errors, [])
      assert.deepEqual(s.result().sent, [])
      await s.release('p', '/login')
    }
    await external
    await turn()
    assert.deepEqual(s.result(), { errors: 1, sent: ['safe'], state: 'safe', path: '/safe' })
    assert.equal(s.errors[0], s.failure)
    assert.equal(s.hooks.size, 0)
  })
}

for (const timing of ['before', 'after']) {
  // holds: package.vue-router-sync
  test('the guard for /c throws ' + timing + ' the new state request for /e', async (t) => {
    const s = await pages(t, false)
    await s.open('b')
    await s.open('c')
    if (timing === 'before') {
      await s.release('c')
      assert.equal(s.routerErrors[0], s.failure)
    }
    await s.open('e')
    if (timing === 'after') await s.release('c')
    await s.release('b', true)
    assert.equal(s.routerErrors[0], s.failure)
    assert.equal(s.result().path, '/e')
    assert.equal(s.result().state, 'e')
    assert.equal(s.errors.length, timing === 'before' ? 1 : 0)
    if (timing === 'before') assert.equal(s.errors[0], s.failure)
  })
}
for (const outcome of ['block', 'throw']) {
  // holds: package.vue-router-sync
  test('redirect fails before sync while /b waits, ' + outcome, async (t) => {
    const s = await pages(t, false, outcome)
    await s.open('c')
    await s.open('b')
    await s.release('c', '/d')
    assert.deepEqual(s.result().sent, [])
    await s.release('b', true)
    assert.deepEqual(s.result(), { errors: 0, sent: ['a'], state: 'a', path: '/a' })
  })
  for (const gap of [0, 1, 2, 'full turn']) {
    // holds: package.vue-router-sync
    test('click before failing state move, ' + outcome + ', gap ' + gap, async (t) => {
      const s = await pages(t, false)
      const clicked = s.router.push('/d').catch((e) => e)
      if (gap === 'full turn') await turn()
      else for (let i = 0; i < gap; i++) await nextTick()
      await s.open('c')
      assert.deepEqual(s.seen, ['d', 'c'])
      await s.release('d', outcome)
      await clicked
      await s.release('c')
      assert.deepEqual(s.result(), { errors: 1, sent: ['a'], state: 'a', path: '/a' })
      assert.equal(s.errors[0], s.failure)
    })
  }
}
for (const scenario of ['inside error hook', 'takeOver', 'disposed']) {
  // holds: package.vue-router-sync
  test('state advances while error is pending, ' + scenario, async (t) => {
    const s = await pages(t, scenario === 'takeOver')
    await s.open('b')
    await s.open('c')
    if (scenario === 'inside error hook')
      s.router.onError((e) => {
        if (e === s.failure) void s.open('x')
      })
    await s.release('c')
    assert.equal(s.routerErrors[0], s.failure)
    if (scenario === 'disposed') s.stop()
    else if (scenario === 'takeOver') await s.open('x')
    await s.release('b', true)
    if (scenario === 'disposed') assert.deepEqual(s.errors, [])
    else {
      assert.deepEqual(s.result(), { errors: 1, sent: [], state: 'x', path: '/x' })
      assert.equal(s.errors[0], s.failure)
    }
  })
}

// holds: package.vue-router-sync
test('an idle external navigation releases its temporary hooks on settlement and disposal', async (t) => {
  const s = await pages(t, false)
  const click = s.router.push('/b')
  await turn()
  assert.ok(s.hooks.size > 0)
  await s.release('b', false)
  await click
  assert.equal(s.hooks.size, 0)
  const next = s.router.push('/p')
  await turn()
  s.stop()
  assert.equal(s.hooks.size, 0)
  await s.release('p', '/login')
  await next
  assert.deepEqual(s.result().sent, [])
})

for (const source of ['redirect', 'click']) {
  // holds: package.vue-router-sync
  test('a further state move cannot revive the error displaced by a pending ' + source, async (t) => {
    const s = await pages(t, true)
    await s.open('b')
    await s.open('c')
    let click
    if (source === 'redirect') await s.release('b', '/d')
    else {
      click = s.router.push('/d')
      await turn()
    }
    assert.equal(s.seen.at(-1), 'd')
    await s.release('c')
    await s.open('x')
    await s.release('d', 'block')
    await click
    await s.release('b', true)
    assert.deepEqual(s.result(), { errors: 0, sent: [], state: 'x', path: '/x' })
    assert.equal(s.hooks.size, 0)
  })
}

// holds: package.vue-router-sync
test('a redirect to an unknown route name cannot strand subsequent failures', async (t) => {
  const s = await pages(t, false)
  await s.open('b')
  await s.release('b', { name: 'no-such-page' })
  assert.equal(s.errors.length, 1)
  await s.open('c')
  await s.release('c')
  assert.equal(s.errors[1], s.failure)
  assert.deepEqual(s.result(), { errors: 2, sent: ['a', 'a'], state: 'a', path: '/a' })
  assert.equal(s.hooks.size, 0)
})

for (const first of ['b', 'c']) {
  // holds: package.vue-router-sync
  test('an invalid redirect from a superseded push releases recovery, first to finish ' + first, async (t) => {
    const s = await pages(t, false)
    await s.open('b')
    await s.open('c')
    if (first === 'c') await s.release('c')
    await s.release('b', { name: 'missing' })
    if (first === 'b') await s.release('c')
    assert.deepEqual(s.result(), { errors: 1, sent: ['a'], state: 'a', path: '/a' })
    assert.equal(s.errors[0], s.failure)
    assert.equal(s.hooks.size, 0)
  })
}

// holds: package.vue-router-sync
test('a same-tick click that redirects after the error cannot suppress recovery', async (t) => {
  const s = await pages(t, true)
  const click = s.router.push('/b')
  await s.open('c')
  await s.release('c')
  await s.release('b', '/login')
  await click
  assert.deepEqual(s.result(), { errors: 1, sent: ['safe'], state: 'safe', path: '/safe' })
  assert.equal(s.errors[0], s.failure)
})

for (const result of ['throw', 'block']) {
  // holds: package.vue-router-sync
  test('an early guard can end a redirect before a displaced guard throws, ' + result, async (t) => {
    const s = await pages(t, true, result)
    await s.open('c')
    await s.open('b')
    await s.release('c', '/d')
    await s.release('b', new Error('displaced'))
    assert.deepEqual(s.result(), { errors: 0, sent: ['a'], state: 'a', path: '/a' })
    assert.equal(s.hooks.size, 0)
  })
}
for (const first of ['click', 'state']) {
  // holds: package.vue-router-sync
  test(
    'a later redirect preserves which of the click and the state move failed while active, first ' + first,
    async (t) => {
      const s = await pages(t, false)
      await s.open('p')
      if (first === 'state') await s.open('c')
      const click = s.router.push('/d')
      await turn()
      if (first === 'click') await s.open('c')
      await s.release('c')
      await s.release('p', '/login')
      await s.release('d', 'block')
      await click
      assert.deepEqual(s.result(), {
        errors: first === 'click' ? 1 : 0,
        sent: ['login'],
        state: 'login',
        path: '/login',
      })
      if (first === 'click') assert.equal(s.errors[0], s.failure)
      assert.equal(s.hooks.size, 0)
    },
  )
}

// holds: package.vue-router-sync
test('a redirected click already in its guard predates the state push', async (t) => {
  const s = await pages(t, false)
  await s.open('p')
  const click = s.router.push('/b')
  await turn()
  await s.release('b', '/d')
  await s.open('c')
  await s.release('d', 'block')
  await click
  await s.release('c')
  await s.release('p', true)
  assert.deepEqual(s.result(), { errors: 1, sent: ['a'], state: 'a', path: '/a' })
  assert.equal(s.errors[0], s.failure)
})

// holds: package.vue-router-sync
test('a throwing error handler cannot cancel a newer state request', async (t) => {
  const thrown = new Error('error handler failed')
  const s = await pages(t, thrown)
  const log = t.mock.method(console, 'error', () => {})
  await s.open('b')
  await s.open('c')
  await s.release('c')
  await s.open('x')
  await s.release('b', true)
  assert.deepEqual(s.result(), { errors: 1, sent: [], state: 'x', path: '/x' })
  assert.equal(log.mock.calls.length, 1)
  assert.equal(log.mock.calls[0].arguments[0], thrown)
})
