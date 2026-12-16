import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { everyOrder } from '../../explore/index.ts'
import { answered, state, system } from '../../package/index.ts'
import { manualClock, checkStore } from '../../package/testing.ts'
import { sim } from '../../sim/index.ts'

const makeStore = () =>
  sim(
    {
      later: (_, fn) => queueMicrotask(fn),
      clock: {
        after: (_, fn) => {
          queueMicrotask(fn)
          return () => {}
        },
        now: () => 0,
      },
    },
    { watermark: true },
  ).store

// holds: gate.host-asks-sync
test('a silent write settles while unrelated work is running, including across 20,000 turns', async (t) => {
  const store = makeStore()
  const defects = []
  const sys = system({ store, onDefect: (d) => defects.push(d) })
  t.after(() => sys.close())
  let running = false
  const h = sys.start(
    's',
    state()({
      run: (build) =>
        build({
          work: () => {
            running = true
            return new Promise(() => {})
          },
          done: () => {},
        }),
      on: {
        PUT: () => {
          store.put('a', 1)
        },
      },
    }),
  )
  ok(running)
  const first = sys.send(h, { type: 'PUT' })
  equal(store.syncCount(), 1)
  await first
  const sends = []
  for (let i = 0; i < 20000; i++) {
    sends.push(sys.send(h, { type: 'PUT' }))
    await Promise.resolve()
  }
  await Promise.all(sends)
  equal([store.count(), store.durable(), sys.closed(), defects], [20001, 20001, false, []])
})

// holds: gate.sync-bounds
test('a dropped send resolves but an ask is unconfirmed on a hard sync timeout', async () => {
  const store = makeStore()
  store.setSyncAnswer({ kind: 'never' })
  const clock = manualClock()
  const sys = system({ store, clock, sync: { softMs: 5, hardMs: 10 }, onDefect: () => {} })
  const h = sys.start(
    's',
    state()({
      on: {
        PUT: () => {
          store.put('e', 1)
        },
      },
      answers: {
        SAVE: () => {
          store.put('a', 1)
          return answered('stored')
        },
      },
    }),
  )
  const sent = sys.send(h, { type: 'PUT' })
  const ask = sys.ask(h, 'SAVE')
  clock.advance(10)
  equal(await sent, undefined)
  equal((await ask).failure.kind, 'unconfirmed')
  equal([store.durable(), sys.closed()], [0, true])
})

// holds: gate.watermark-order
test('an impossible watermark cannot release a future write', async (t) => {
  const store = makeStore()
  let tell
  const defects = []
  const sys = system({
    store: {
      ...store,
      watch(w) {
        tell = w
        return store.watch(w)
      },
    },
    onDefect: (d) => defects.push(d.message),
  })
  t.after(() => sys.close())
  const h = sys.start(
    's',
    state()({
      data: { n: 0 },
      on: {
        PUT: () => {
          store.put('a', 1)
          return { data: { n: 1 } }
        },
      },
    }),
  )
  tell.durable(1)
  await sys.send(h, { type: 'PUT' })
  equal(sys.read(h)?.data.n, 0)
  ok(sys.closed())
  ok(defects[0].includes('committed'))
})

function kit(broken, kept) {
  return {
    create() {
      const store = makeStore()
      return {
        store: broken ? { ...store, sync: () => {} } : store,
        put: store.put,
        get: store.get,
        sync: () => store.sync(),
        crash: () => {
          const c = store.crash()
          kept.push(c.rows.has('k2'))
          return c.durable
        },
        crashBetweenHandlers: () => store.failNext({ kind: 'crash-between-handlers', after: 1 }),
        loseTail: async () => {
          await Promise.resolve()
          store.loseTail()
        },
      }
    },
  }
}
test('checkStore holds the host flush during crash and async tail-loss injection', async () => {
  const kept = []
  await checkStore(kit(false, kept))
  equal(kept, [false])
})
test('an independent harness flush cannot mask a broken Store.sync', async () => {
  await rejects(checkStore(kit(true, [])), /Store.sync/)
})

test('already confirmed writes need no sync request and leave no crash or tail-loss window', async () => {
  const results = await checkStore({
    create() {
      const store = makeStore()
      return {
        store: {
          ...store,
          step(run) {
            const end = store.step(run)
            store.sync()
            return end
          },
        },
        get: store.get,
        put: store.put,
        sync: () => store.sync(),
        crash: () => store.crash().durable,
        loseTail: () => store.loseTail(),
      }
    },
  })
  equal(results[3].status, 'passed')
  for (const index of [4, 6]) {
    equal(results[index].status, 'skipped')
    ok(results[index].reason.includes('durable on return'))
  }
})

test('a grouped flush from a previous request cannot satisfy a later Store.sync or flush a crash fixture', async () => {
  const grouped = (firstOnly) => ({
    create() {
      const store = makeStore()
      const jobs = []
      const drain = () => {
        for (const job of jobs.splice(0)) job()
      }
      return {
        store: {
          ...store,
          sync(target) {
            if (!firstOnly || target === 1) jobs.push(() => store.sync())
          },
        },
        get: store.get,
        put: store.put,
        sync: () => store.sync(),
        drain,
        crash: () => store.crash().durable,
        loseTail: () => {
          drain()
          store.loseTail()
        },
      }
    },
  })
  await rejects(checkStore(grouped(true)), /Store.sync\(3\)/)
  const results = await checkStore(grouped(false))
  for (const index of [3, 4, 6]) equal(results[index].status, 'passed')
})

test('a partial flush leaves the original deadline and the pending send settles at the hard timeout', async () => {
  for (const at of [0, 1500]) {
    const result = await everyOrder(
      ({ system, store, schedule }) => {
        const h = system.start(
          's',
          state()({
            data: { n: 0 },
            on: {
              PUT: () => {
                store.put('n', 1)
                return { data: { n: 1 } }
              },
            },
          }),
        )
        store.commitBeside('other', 0)
        store.answerSyncNext({ kind: 'never' })
        let done = false
        void system.send(h, { type: 'PUT' }).then(() => {
          done = true
        })
        if (at === 0) store.sync(1)
        else schedule.clock.after(at, () => store.sync(1))
        return () => {
          equal(store.syncTargets(), [2, 1])
          equal([done, system.closed(), schedule.clock.now()], [true, true, 30000])
          equal([store.durable(), system.read(h).data.n], [1, 0])
        }
      },
      { watermark: true, expects: (defect) => defect.message.includes('time bound') },
    )
    ok(result.complete)
  }
})
