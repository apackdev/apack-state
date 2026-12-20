import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { seeded } from '../../package/random.ts'
import { useRouteSync } from '../../package/vue-router.ts'

// Each step names the guard that must already be waiting. Resolve it explicitly
// so the order of failures never depends on the speed of the test machine.
function schedules(name, run) {
  test('seeded router interleavings: ' + name, async () => {
    for (let seed = 1; seed <= 96; seed++) {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/:id', component: { render: () => null } }],
      })
      await router.push('/a')
      const page = ref('a')
      const guards = new Map()
      const errors = [],
        sends = [],
        trace = []
      const failure = new Error('current guard')
      const label = () => 'seed ' + seed + ': ' + trace.join(', ')
      const hold = (id) => {
        trace.push('hold ' + id)
        const gate = Promise.withResolvers()
        guards.set(id, gate)
        return gate.promise
      }
      // A redirected destination can fail in a guard before sync sees it.
      router.beforeEach((to) => (to.path === '/early' ? hold('early') : undefined))
      let recover = false
      const stop = useRouteSync(
        router,
        {
          state: page,
          send(id) {
            sends.push(id)
            page.value = id
          },
        },
        {
          readState: (id) => id,
          readRoute: (to) => to.params.id,
          toLocation: (id) => '/' + id,
          toEvent: (id) => id,
          onError(error, takeOver) {
            errors.push(error)
            if (recover) {
              takeOver()
              void router.replace('/safe')
            }
          },
        },
      )
      router.beforeEach((to) => (['safe', 'login', 'x', 'a'].includes(to.params.id) ? undefined : hold(to.params.id)))
      router.onError(() => {})
      const release = async (id, result) => {
        const gate = guards.get(id)
        assert.ok(gate, label() + ': expected ' + id)
        guards.delete(id)
        trace.push(id + ' -> ' + String(result))
        if (result instanceof Error) gate.reject(result)
        else gate.resolve(result)
        await turn()
      }
      try {
        const {
          expected,
          active,
          sent = [expected],
        } = await run({
          random: seeded(seed),
          router,
          page,
          release,
          failure,
          takeOver: () => {
            recover = true
          },
        })
        await turn()
        await turn()
        assert.equal(guards.size, 0, label())
        assert.equal(errors.length, active ? 1 : 0, label())
        if (active) assert.equal(errors[0], failure, label())
        assert.deepEqual([page.value, router.currentRoute.value.path, sends], [expected, '/' + expected, sent], label())
      } finally {
        stop()
      }
    }
  })
}

// holds: package.vue-router-sync
schedules('a failed redirect and a cancelled push', async ({ random, page, release, router }) => {
  page.value = 'c'
  if (random.int(2)) await turn()
  else await nextTick()
  page.value = 'b'
  await turn()
  await release('c', '/early')
  const blocked = random.pick([false, new Error('redirect')])
  const first = random.pick(['early', 'b'])
  const replacement = random.int(2)
  if (first === 'early') await release('early', blocked)
  const click = replacement ? router.push('/e') : undefined
  if (click) await turn()
  await release('b', true)
  if (first === 'b') await release('early', blocked)
  if (click) {
    await release('e', true)
    await click
  }
  return { expected: click ? 'e' : 'a', active: false }
})

// holds: package.vue-router-sync
schedules('an outside click and a rejected state push', async ({ random, router, page, release, failure }) => {
  const clickFirst = random.pick([true, false])
  if (!clickFirst) {
    page.value = 'c'
    await nextTick()
  }
  const click = router.push('/d').catch((e) => e)
  if (clickFirst) {
    const gap = random.pick([0, 1, 2, 'turn'])
    if (gap === 'turn') await turn()
    else for (let i = 0; i < gap; i++) await nextTick()
    page.value = 'c'
  }
  await turn()
  const blocked = random.pick([false, new Error('outside')])
  const order = random.pick([
    ['d', 'c'],
    ['c', 'd'],
  ])
  for (const id of order) await release(id, id === 'c' ? failure : blocked)
  await click
  return { expected: 'a', active: clickFirst }
})

// holds: package.vue-router-sync
schedules('state moves again while a rejection waits', async ({ random, router, page, release, failure, takeOver }) => {
  if (random.int(2)) takeOver()
  page.value = 'b'
  if (random.int(2)) await turn()
  else await nextTick()
  page.value = 'c'
  await turn()
  const when = random.pick(['before', 'hook', 'after'])
  if (when === 'hook')
    router.onError((error) => {
      if (error === failure) page.value = 'x'
    })
  if (when === 'before') {
    page.value = 'x'
    await turn()
  }
  await release('c', failure)
  if (when === 'after') page.value = 'x'
  await turn()
  await release('b', true)
  return { expected: 'x', active: when !== 'before', sent: [] }
})

// holds: package.vue-router-sync
schedules(
  'several older guards can redirect before recovery',
  async ({ random, router, page, release, failure, takeOver }) => {
    takeOver()
    let pending
    const external = random.int(2)
    const count = 1 + random.int(4)
    const older = Array.from({ length: count }, (_, i) => 'older' + i)
    for (const id of older) {
      if (external && id === older[0]) pending = router.push('/' + id)
      else page.value = id
      await turn()
    }
    page.value = 'c'
    await turn()
    await release('c', failure)
    while (older.length) {
      const [id] = older.splice(random.int(older.length), 1)
      await release(id, random.pick(['/a', '/login']))
    }
    await pending
    return { expected: 'safe', active: true }
  },
)
