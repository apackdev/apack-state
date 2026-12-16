import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createApp, effectScope, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { useRouteSync } from '../../package/vue-router.ts'

const page = state()({ data: { id: 'a' }, on: { OPEN: ({ id }) => ({ data: { id } }) } })

// holds: package.vue-router-sync
function scenario(order, destination, timing, recover = false) {
  const priorExternal = order === 'external before /c'
  const late = priorExternal || order === '/c before /b'
  test(`older push, guards see ${order}, ${destination}, ${timing}${recover ? ', takeOver' : ''}`, async (t) => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:id', component: { render: () => null } }],
    })
    await router.push('/a')
    const clock = manualClock()
    const sys = system({ clock })
    const app = createApp({ render: () => null })
    const scope = effectScope()
    t.after(() => {
      scope.stop()
      sys.close()
    })
    sys.start('page', page)
    const { provide, useState } = vueBinding()
    provide(app, sys)
    const bound = scope.run(() => app.runWithContext(() => useState('page')))

    const other = Promise.withResolvers()
    const held = Promise.withResolvers()
    const redirect = Promise.withResolvers()
    const releaseC = Promise.withResolvers()
    const releaseD = Promise.withResolvers()
    const visits = [],
      errors = [],
      sends = []
    const failure = new Error('c failed')
    if (late) router.beforeEach((to) => (to.path === '/b' ? held.promise : undefined))
    if (order === 'early rejection') {
      router.beforeEach((to) => {
        if (to.path === '/c') {
          visits.push(to.path)
          throw failure
        }
      })
    }
    let recovery
    scope.run(() =>
      useRouteSync(router, bound, {
        readState: (v) => v.data.id,
        readRoute: (r) => r.params.id,
        toLocation: (id) => '/' + id,
        toEvent(id) {
          sends.push(id)
          return { type: 'OPEN', id }
        },
        onError(error, takeOver) {
          errors.push(error)
          if (recover) {
            takeOver()
            recovery = router.replace('/safe')
          }
        },
      }),
    )
    router.beforeEach(async (to) => {
      visits.push(to.path)
      if (to.path === '/other') return other.promise
      if (to.path === '/b') {
        await redirect.promise
        if (destination === 'older error') throw new Error('b failed')
        return destination === 'duplicate' ? '/a' : '/d'
      }
      if (to.path === '/c') {
        held.resolve()
        if (destination === 'older error') return
        if (timing === 'after 5 ms') clock.after(5, releaseC.resolve)
        if (timing !== 'immediately') await releaseC.promise
        throw failure
      }
    })
    router.beforeEach(async (to) => {
      if (to.path !== '/d') return
      await releaseD.promise
      if (destination === 'chain') return '/e'
      if (destination === 'chain duplicate') return '/a'
      if (destination === 'blocked') return false
      if (destination === 'redirect error') throw new Error('d failed')
    })
    // The stale failure can arrive after sync has detached its error hook.
    router.onError(() => {})

    await bound.send({ type: 'OPEN', id: 'b' })
    await nextTick()
    let external
    if (priorExternal) {
      await turn()
      external = router.push('/other')
      await turn()
      assert.deepEqual(visits, ['/other'])
    }
    if (order === '/b already waiting' || order === 'early rejection') {
      await turn()
      assert.deepEqual(visits, ['/b'])
    }
    if (order === 'redirect already waiting') {
      redirect.resolve()
      await turn()
      assert.deepEqual(visits, ['/b', '/d'])
    }
    await bound.send({ type: 'OPEN', id: 'c' })
    await turn()
    assert.deepEqual(
      visits.filter((path) => path !== '/d' && path !== '/other').slice(0, 2),
      late ? ['/c', '/b'] : ['/b', '/c'],
    )
    if (priorExternal) {
      other.resolve()
      assert.equal((await external).type, 8)
    }
    clock.advance(5)
    await turn()
    redirect.resolve()
    await turn()
    if (timing === 'during redirect') {
      assert.ok(visits.includes('/d'))
      releaseC.resolve()
      await turn()
    }
    releaseD.resolve()
    await turn()
    if (timing === 'after redirect') releaseC.resolve()
    await turn()
    await recovery
    await turn()

    const active = destination !== 'older error' && (timing === 'immediately' || timing === 'after 5 ms')
    assert.equal(errors.length, active ? 1 : 0)
    if (active) assert.equal(errors[0], failure)
    const expected = recover
      ? 'safe'
      : destination === 'older error'
        ? 'c'
        : destination === 'loads'
          ? 'd'
          : destination === 'chain'
            ? 'e'
            : 'a'
    assert.deepEqual([bound.state.value.data.id, router.currentRoute.value.path], [expected, '/' + expected])
    assert.deepEqual(sends, destination === 'older error' ? [] : [expected])
  })
}

for (const order of ['/b before /c', '/c before /b', '/b already waiting']) {
  for (const destination of ['blocked', 'loads', 'duplicate', 'redirect error', 'chain', 'chain duplicate']) {
    for (const timing of ['immediately', 'after 5 ms', 'after redirect']) scenario(order, destination, timing)
    if (destination !== 'duplicate') scenario(order, destination, 'during redirect')
    scenario(order, destination, 'after 5 ms', true)
  }
  scenario(order, 'older error', 'after /c succeeds')
}
scenario('early rejection', 'loads', 'immediately', true)
scenario('redirect already waiting', 'blocked', 'immediately', true)
scenario('external before /c', 'loads', 'immediately', true)
