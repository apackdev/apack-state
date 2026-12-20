import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createApp, effectScope } from 'vue'
import { createMemoryHistory, createRouter, isNavigationFailure } from 'vue-router'
import { state, system } from '../../package/index.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'

function mount(t, sys, source) {
  const scope = effectScope()
  const app = createApp({})
  const { provide, useState } = vueBinding()
  provide(app, sys)
  t.after(() => {
    scope.stop()
    sys.close()
  })
  return scope.run(() => app.runWithContext(() => useState(source)))
}
async function setup(t, { openInHook = false, recovery = 'navigate', redirectFirst = false } = {}) {
  const sys = system()
  sys.start('page', state()({ data: { id: 'a' }, on: { OPEN: ({ id }) => ({ data: { id } }) } }))
  const page = mount(t, sys, 'page')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/record', redirect: '/x' },
      { path: '/:id', component: {} },
    ],
  })
  await router.push('/a')
  const sent = [],
    notified = [],
    seen = []
  const open = (id) => page.send({ type: 'OPEN', id })
  const redirect = (to) => {
    if (to.path === '/link') return '/x'
    if (to.path === '/slow') return turn().then(() => '/x')
    if (to.path === '/also') return '/link'
  }
  if (redirectFirst) router.beforeEach(redirect)
  t.after(
    useRouteSync(router, page, {
      readState: (v) => v.data.id,
      readRoute: (to) => to.params.id,
      toLocation: (id) => '/' + id,
      toEvent(id) {
        sent.push(id)
        return { type: 'OPEN', id }
      },
      onError(e, takeOver) {
        notified.push(e.message)
        if (recovery === 'automatic') return
        takeOver()
        if (recovery === 'navigate') void router.replace('/safe')
      },
    }),
  )
  if (!redirectFirst) router.beforeEach(redirect)
  const gates = Object.fromEntries(['b', 'c', 'd', 'k'].map((id) => [id, Promise.withResolvers()]))
  router.beforeEach((to) => {
    seen.push(to.params.id)
    if ('click' in to.query) return gates.d.promise
    if (to.path === '/missing') return { name: 'unknown-route' }
    return gates[to.params.id]?.promise
  })
  router.onError((e) => {
    if (openInHook && e.message === 'b') void open('x')
  })
  return {
    ...gates,
    router,
    seen,
    open,
    move: async (id) => {
      await open(id)
      await turn()
    },
    async result() {
      await turn()
      await turn()
      await turn()
      return { page: page.state.value.data.id, path: router.currentRoute.value.path, sent, notified }
    },
  }
}
for (const result of [true, '/login']) {
  // holds: package.vue-router-sync
  test(
    'state from an earlier error hook wins over the concurrent ' + (result === true ? 'commit' : 'redirect'),
    async (t) => {
      const s = await setup(t, { openInHook: true })
      await s.move('b')
      await s.move('c')
      assert.deepEqual(s.seen, ['b', 'c'])
      s.b.reject(Error('b'))
      s.c.resolve(result)
      assert.deepEqual(await s.result(), { page: 'x', path: '/x', sent: [], notified: [] })
    },
  )
}
// holds: package.vue-router-sync
test('a redirect that started after a click owns its failure', async (t) => {
  const s = await setup(t)
  await s.move('c')
  const click = s.router.push('/d')
  await turn()
  s.c.resolve('/k')
  await turn()
  assert.deepEqual(s.seen, ['c', 'd', 'k'])
  s.k.reject(Error('k'))
  await turn()
  s.d.resolve(true)
  assert.equal((await click).type, 8)
  assert.deepEqual(await s.result(), { page: 'safe', path: '/safe', sent: ['safe'], notified: ['k'] })
})
// holds: package.vue-router-sync
test('a second redirect supersedes an older redirect even when the older one ends first', async (t) => {
  const s = await setup(t)
  await s.move('b')
  await s.move('c')
  s.b.resolve('/d')
  await turn()
  s.c.resolve('/k')
  await turn()
  s.d.resolve(false)
  await turn()
  await turn()
  s.k.reject(Error('k'))
  assert.deepEqual(await s.result(), { page: 'safe', path: '/safe', sent: ['safe'], notified: ['k'] })
})
// holds: package.vue-router-sync
test('an external click already displaced the rejection when the next state arrives', async (t) => {
  const s = await setup(t)
  await s.move('b')
  await s.move('c')
  const click = s.router.push('/d')
  await turn()
  assert.deepEqual(s.seen, ['b', 'c', 'd'])
  s.b.resolve(true)
  s.c.reject(Error('c'))
  await turn()
  await turn()
  await s.move('x')
  s.d.resolve(true)
  await click
  assert.deepEqual(await s.result(), { page: 'x', path: '/x', sent: [], notified: [] })
})

function checkClick(pending, path, redirectFirst, recovery) {
  const order = redirectFirst ? 'before' : 'after'
  // holds: package.vue-router-sync
  test(`${path} while waiting for ${pending}, redirects ${order} sync, ${recovery}`, async (t) => {
    const s = await setup(t, { redirectFirst, recovery })
    let previous
    const sent = []
    if (pending === 'state push') await s.move('b')
    else {
      if (pending === 'outside click') {
        previous = s.router.push('/b')
        await turn()
      } else {
        // Production Vue Router omits the human-readable message.
        await assert.rejects(
          s.router.push('/missing'),
          (error) => isNavigationFailure(error) && error.location?.name === 'unknown-route',
        )
      }
      for (const id of ['p', 'q']) {
        await s.router.push('/' + id)
        sent.push(id)
      }
    }
    await s.move('c')
    s.c.reject(Error('c'))
    await turn()
    await turn()
    assert.equal(await s.router.push(path), undefined)
    const id = path.startsWith('/a?') ? 'a' : 'x'
    const expected = { page: id, path: '/' + id, sent: [...sent, id], notified: ['c'] }
    // Check before resolving b. A guard is allowed to stay pending indefinitely.
    assert.deepEqual(await s.result(), expected)
    s.b.resolve(true)
    await previous
    assert.deepEqual(await s.result(), expected)
  })
}
for (const pending of ['state push', 'outside click', 'invalid external redirect']) {
  for (const recovery of ['automatic', 'takeOver']) {
    for (const path of ['/x', '/record', '/a?tab=new']) checkClick(pending, path, false, recovery)
    for (const path of ['/link', '/slow', '/also']) {
      for (const first of [false, true]) checkClick(pending, path, first, recovery)
    }
  }
}
// holds: package.vue-router-sync
test('a redirect from an older click waits for recovery, a fresh redirected click releases it', async (t) => {
  const s = await setup(t, { recovery: 'takeOver' })
  await s.move('b')
  const previous = s.router.push('/d')
  await turn()
  await s.move('c')
  s.c.reject(Error('c'))
  await turn()
  s.d.resolve('/login')
  await previous
  assert.deepEqual(await s.result(), { page: 'c', path: '/login', sent: [], notified: [] })
  await s.router.push('/slow')
  assert.deepEqual(await s.result(), { page: 'x', path: '/x', sent: ['x'], notified: ['c'] })
})
for (const when of ['before', 'after']) {
  // holds: package.vue-router-sync
  test('duplicate observed ' + when + ' the failing push reaches sync', async (t) => {
    const s = await setup(t, { recovery: 'automatic' })
    const sent = s.open('c')
    if (when === 'after') await turn()
    assert.equal((await s.router.push('/a')).type, 16)
    await sent
    await turn()
    s.c.reject(Error('c'))
    assert.deepEqual(await s.result(), { page: 'a', path: '/a', sent: ['a'], notified: when === 'before' ? ['c'] : [] })
  })
}

for (const via of [false, true]) {
  for (const cancel of [false, true]) {
    // holds: package.vue-router-sync
    test(
      'a click sharing an older push projection supersedes the failing push, concurrent cancellation ' +
        cancel +
        ', intervening page ' +
        via,
      async (t) => {
        const s = await setup(t)
        await s.move('b')
        if (via) await s.router.push('/p')
        await s.move('c')
        const click = s.router.push('/b?click')
        await turn()
        assert.deepEqual(s.seen, via ? ['b', 'p', 'c', 'b'] : ['b', 'c', 'b'])
        if (cancel) s.b.resolve(true)
        s.c.reject(Error('c'))
        await turn()
        s.d.resolve(true)
        assert.equal(await click, undefined)
        const expected = { page: 'b', path: '/b', sent: via ? ['p', 'b'] : ['b'], notified: [] }
        assert.deepEqual(await s.result(), expected)
        s.b.resolve(true)
        assert.deepEqual(await s.result(), expected)
      },
    )
  }
}
