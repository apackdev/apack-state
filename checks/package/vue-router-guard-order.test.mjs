import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { seeded } from '../../package/random.ts'
import { useRouteSync } from '../../package/vue-router.ts'

// holds: package.vue-router-sync
test('seeded guard orders report exactly the errors of pushes active when they failed', async () => {
  for (let seed = 1; seed <= 192; seed++) {
    const random = seeded(seed)
    const late = random.pick([true, false])
    const source = random.pick(['redirect', 'redirect', 'external', 'older rejection'])
    const outcome = random.pick(['load', 'block', 'throw', 'duplicate'])
    const when = random.pick(outcome === 'duplicate' ? ['before', 'after'] : ['before', 'pending', 'after'])
    const chain = source === 'external' && outcome !== 'duplicate' && random.pick([true, false])
    const overlap = chain && when === 'pending'
    const label = `seed ${seed}, chain=${chain}, late=${late}, ${source}, ${outcome}, failure ${when}`
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/:id', component: { render: () => null } }],
    })
    await router.push('/a')
    const page = ref('a')
    const enter = Promise.withResolvers()
    const older = Promise.withResolvers()
    const current = Promise.withResolvers()
    const replacement = Promise.withResolvers()
    const failure = new Error('current')
    const errors = []
    const visits = []
    router.onError(() => {})
    router.beforeEach((to) => (late && to.path === '/b' ? enter.promise : undefined))
    const stop = useRouteSync(
      router,
      {
        state: page,
        send(id) {
          page.value = id
        },
      },
      {
        readRoute: (to) => to.params.id,
        readState: (id) => id,
        toEvent: (id) => id,
        toLocation: (id) => '/' + id,
        onError: (error) => errors.push(error),
      },
    )
    router.beforeEach((to) => {
      visits.push(to.path)
      if (to.path === '/b') return older.promise
      if (to.path === '/c') return current.promise
      if (to.path === '/d') return replacement.promise
      if (to.path === '/e') {
        if (outcome === 'throw') throw new Error('redirect')
        return outcome === 'load'
      }
    })
    try {
      page.value = 'b'
      await nextTick()
      page.value = 'c'
      await turn()
      enter.resolve()
      await turn()
      assert.deepEqual(visits, late ? ['/c', '/b'] : ['/b', '/c'], label)

      // Resolve one guard per turn. A redirect starts when its guard is released,
      // regardless of which of /b and /c first reached the guard after sync.
      if (when === 'before') {
        current.reject(failure)
        await turn()
      }
      const target = outcome === 'duplicate' ? '/a' : '/d'
      if (source === 'redirect') older.resolve(target)
      else if (!overlap) older.reject(new Error('older'))
      if (source === 'external') void router.push(target).catch(() => {})
      await turn()
      if (when === 'pending') {
        current.reject(failure)
        await turn()
      }
      if (overlap && late) {
        older.resolve()
        await turn()
      }
      if (source !== 'older rejection' && outcome !== 'duplicate') {
        assert.equal(visits.at(-1), '/d', label)
        if (chain) replacement.resolve('/e')
        else if (outcome === 'throw') replacement.reject(new Error('replacement'))
        else replacement.resolve(outcome === 'load')
        await turn()
      }
      if (overlap && !late) older.resolve()
      if (when === 'after') current.reject(failure)
      await turn()
      await turn()

      const active = source === 'older rejection' || when === 'before'
      const expected = source !== 'older rejection' && outcome === 'load' ? (chain ? 'e' : 'd') : 'a'
      assert.equal(errors.length, active ? 1 : 0, label)
      if (active) assert.equal(errors[0], failure, label)
      assert.deepEqual([page.value, router.currentRoute.value.path], [expected, '/' + expected], label)
    } finally {
      stop()
    }
  }
})

// holds: package.vue-router-sync
test('a redirect and a rejection in one turn use the observed start of the redirect', async () => {
  const orders = new Set()
  for (const destination of ['active redirect', 'load', 'block', 'throw', 'shared error', 'duplicate']) {
    for (const late of [false, true]) {
      for (let gap = -2; gap <= 40; gap++) {
        const reverse = destination === 'active redirect'
        const label = `${destination}, late=${late}, gap=${gap}`
        const router = createRouter({
          history: createMemoryHistory(),
          routes: [{ path: '/:id', component: { render: () => null } }],
        })
        await router.push('/a')
        const page = ref('a')
        const before = Promise.withResolvers()
        const older = Promise.withResolvers()
        const current = Promise.withResolvers()
        const errors = [],
          sends = [],
          seen = []
        const failure = new Error('c failed')
        if (late) router.beforeEach((to) => (to.path === '/b' ? before.promise : undefined))
        const stop = useRouteSync(
          {
            ...router,
            beforeEach: (guard) =>
              router.beforeEach((to) => {
                if (to.path === '/d') seen.push('redirect')
                return guard(to)
              }),
          },
          {
            state: page,
            send(id) {
              sends.push(id)
              page.value = id
            },
          },
          {
            readRoute: (to) => to.params.id,
            readState: (id) => id,
            toEvent: (id) => id,
            toLocation: (id) => '/' + id,
            onError(error, takeOver) {
              errors.push(error)
              takeOver()
              void router.replace('/safe')
            },
          },
        )
        router.beforeEach(async (to) => {
          if (to.path === '/b') {
            await older.promise
            if (reverse) throw failure
            return destination === 'duplicate' ? '/a' : '/d'
          }
          if (to.path === '/c') {
            if (reverse) return '/d'
            await current.promise
            throw failure
          }
          if (to.path === '/d') {
            if (reverse) {
              await current.promise
              throw failure
            }
            if (destination === 'block') return false
            if (destination === 'throw') throw new Error('d failed')
            if (destination === 'shared error') throw failure
          }
        })
        router.onError((error, to) => {
          if (to.path === (reverse ? '/d' : '/c') && error === failure) seen.push('error')
        })
        router.afterEach((to, _, failure) => {
          if (to.path === '/a' && failure?.type === 16) seen.push('redirect')
        })
        try {
          page.value = 'b'
          await nextTick()
          page.value = 'c'
          await turn()
          before.resolve()
          await turn()
          // Vary both guard completions within one turn. Use the real hooks as
          // the oracle so that no particular microtask count is required.
          if (gap < 0) current.resolve()
          else older.resolve()
          for (let i = 0; i < Math.abs(gap); i++) await Promise.resolve()
          older.resolve()
          current.resolve()
          await turn()
          await turn()
          assert.deepEqual([...seen].sort(), ['error', 'redirect'], label)
          orders.add(seen[0])
          const active = reverse || seen[0] === 'error'
          assert.equal(errors.length, active ? 1 : 0, label)
          if (active) assert.equal(errors[0], failure, label)
          const id = active ? 'safe' : destination === 'load' ? 'd' : 'a'
          assert.deepEqual([sends, page.value, router.currentRoute.value.path], [[id], id, '/' + id], label)
        } finally {
          stop()
        }
      }
    }
  }
  assert.equal(orders.size, 2)
})
