import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { seeded } from '../../package/random.ts'
import { useRouteSync } from '../../package/vue-router.ts'

// Release named guards, including multiple guards in one task. Trace the real
// visits so a skipped or prematurely cancelled request cannot pass by accident.
function schedules(name, run) {
  test('seeded router intent: ' + name, async () => {
    for (let seed = 1; seed <= 128; seed++) {
      const random = seeded(seed)
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/:id', component: { render: () => null } }],
      })
      await router.push('/a')
      const page = ref('a')
      const guards = new Map()
      const errors = [],
        sent = [],
        trace = []
      const label = () => 'seed ' + seed + ': ' + trace.join(', ')
      const stop = useRouteSync(
        router,
        {
          state: page,
          send(id) {
            sent.push(id)
            page.value = id
          },
        },
        {
          readState: (id) => id,
          readRoute: (to) => to.params.id,
          toLocation: (id) => '/' + id,
          toEvent: (id) => id,
          onError: (e) => errors.push(e),
        },
      )
      router.beforeEach((to) => {
        const id = to.params.id
        trace.push('visit ' + to.fullPath)
        if (['b', 'c', 'd', 'k'].includes(id)) {
          const gate = Promise.withResolvers()
          guards.set(id, gate)
          return gate.promise
        }
      })
      router.onError((_, to) => trace.push('error ' + to.fullPath))
      const finish = (id, outcome) => {
        const gate = guards.get(id)
        assert.ok(gate, label() + ': expected a waiting guard at /' + id)
        guards.delete(id)
        trace.push(id + ' -> ' + String(outcome))
        if (outcome instanceof Error) gate.reject(outcome)
        else gate.resolve(outcome)
      }
      const move = async (id) => {
        trace.push('state ' + id)
        page.value = id
        await turn()
      }
      try {
        const { id, path = '/' + id, sends = [id], error } = await run({ random, router, move, finish, guards })
        await turn()
        await turn()
        assert.deepEqual([page.value, router.currentRoute.value.fullPath, sent], [id, path, sends], label())
        assert.equal(errors.length, error ? 1 : 0, label())
        if (error) assert.equal(errors[0], error, label())
      } finally {
        stop()
      }
    }
  })
}

// holds: package.vue-router-sync
schedules(
  'a new click reaches state despite a guard with no terminal hook',
  async ({ random, router, move, finish, guards }) => {
    const older = random.pick(['state', 'click', 'invalid'])
    if (older === 'state') await move('b')
    else {
      const click = router.push('/b')
      await turn()
      if (older === 'invalid') {
        finish('b', { name: 'missing' })
        await assert.rejects(click)
      }
    }
    // Leave the other /b guards pending, even through later successful pages.
    const pages = Array.from({ length: random.int(4) }, (_, i) => 'page' + i)
    for (const previous of pages) await router.push('/' + previous)
    await move('c')
    const error = new Error('active')
    finish('c', error)
    await turn()
    await turn()

    // A query change can commit a fresh route without changing its projected id.
    const id = random.pick(['x', pages.at(-1) ?? 'a'])
    const path = '/' + id + '?via=click'
    const hops = random.int(3)
    router.beforeEach((to) => {
      if (to.path === '/link') return hops === 2 ? '/next' : path
      if (to.path === '/next') return path
    })
    assert.equal(await router.push(hops ? '/link' : path), undefined)
    assert.equal(guards.has('b'), older !== 'invalid')
    return { id, path, error, sends: [...pages, id] }
  },
)

// holds: package.vue-router-sync
schedules(
  'the newest redirect owns its error even if a competing request started later than its origin',
  async ({ random, router, move, finish }) => {
    const fromRedirect = random.int(2)
    if (fromRedirect) await move('b')
    await move('c')
    // /c always starts before /d. Either /d or /k may be the last hop to start.
    const active = random.int(2)
    const redirect = async () => {
      finish('c', '/k')
      await turn()
    }
    if (!active) await redirect()
    let click
    if (fromRedirect) finish('b', '/d')
    else click = router.push('/d').catch((e) => e)
    await turn()
    if (active) await redirect()
    const error = new Error('redirect target')
    const other = random.pick([false, new Error('other guard')])
    const order = random.pick([
      ['d', 'k'],
      ['k', 'd'],
    ])
    for (const id of order) {
      finish(id, id === 'k' ? error : other)
      await turn()
    }
    await click
    return { id: 'a', error: active ? error : undefined }
  },
)

// holds: package.vue-router-sync
schedules(
  'a simultaneous cancellation cannot change which push a click displaced',
  async ({ random, router, move, finish }) => {
    await move('b')
    const active = random.int(2)
    if (!active) await move('c')
    const click = router.push('/d')
    await turn()
    if (active) await move('c')
    const error = new Error('state push')
    // The cancelled guard and the error can be observed before their push
    // promises resume. Keep the click in flight through the next state move.
    for (const id of random.pick([
      ['b', 'c'],
      ['c', 'b'],
    ]))
      finish(id, id === 'b' ? true : error)
    await turn()
    await turn()
    await move('x')
    finish('d', random.pick([true, false]))
    await click
    return { id: 'x', sends: [], error: active ? error : undefined }
  },
)

// holds: package.vue-router-sync
schedules(
  'a new state request from a router error hook beats an overlapping commit',
  async ({ random, router, move, finish }) => {
    const obsolete = new Error('older guard')
    router.onError((e) => {
      if (e === obsolete) void move('x')
    })
    await move('b')
    await move('c')
    const destination = random.pick([true, '/login'])
    for (const id of random.pick([
      ['b', 'c'],
      ['c', 'b'],
    ]))
      finish(id, id === 'b' ? obsolete : destination)
    await turn()
    return { id: 'x', sends: [] }
  },
)
