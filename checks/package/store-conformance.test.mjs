// The store conformance kit (`checkStore`) run against `sim/`'s store, `checks/real/sqlite-store.mjs`, negative
// broken stores, and the firing case for apack's wiring today (`transact` syncing later without a watermark).
//
//   node --test checks/package/store-conformance.test.mjs
import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { everyOrder } from '@apackdev/orderings'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { checkStore } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { sim, simTransact } from '../../sim/index.ts'
import { sqliteStore } from '../real/sqlite-store.mjs'

/** A deterministic manual schedule that holds every queued task until explicitly flushed or dropped. */
const manualSchedule = () => {
  const queued = []
  return {
    schedule: {
      later: (lane, run) => void queued.push({ lane, run }),
      drain: () => {
        while (queued.length > 0) queued.shift().run()
      },
      clock: { now: () => 0, after: () => () => {} },
    },
  }
}

test('checkStore passes all 7 cases on sim store with watermark: true (0 skipped)', async () => {
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      return {
        store: s.store,
        put: s.store.put,
        get: s.store.get,
        drain: schedule.drain,
        sync: () => s.store.sync(),
        crash: () => s.store.crash().durable,
        crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
        loseTail: () => s.store.loseTail(),
      }
    },
  })
  equal(results.length, 7)
  equal(
    results.filter((r) => r.status === 'skipped'),
    [],
    'all 7 cases ran and passed on sim watermark store',
  )
})

test('checkStore allows older read-only snapshots but rejects a read ahead of the store', async () => {
  const check = (snapshot) =>
    checkStore({
      create() {
        const { schedule } = manualSchedule()
        const { store } = sim(schedule, { watermark: true })
        return {
          store: {
            ...store,
            step(run) {
              const before = store.committed()
              const result = store.step(run)
              return before === 1 && result.commit === before ? { ...result, commit: snapshot } : result
            },
          },
          put: store.put,
          get: store.get,
          drain: schedule.drain,
          sync: () => store.sync(),
        }
      },
    })
  await rejects(check(2), /store\.step\(\) returned commit 2 but store\.committed\(\) is 1/)
  equal((await check(0))[0].status, 'passed')
})

test('checkStore rejects a stale commit for a write even when committed() stands still', async () => {
  let index = 0
  await rejects(
    checkStore({
      create() {
        const { schedule } = manualSchedule()
        const { store } = sim(schedule, { watermark: false })
        if (++index !== 2) return { store, put: store.put, get: store.get }
        return {
          store: {
            ...store,
            committed: () => 1,
            step(run) {
              const result = store.step(run)
              return { ...result, commit: result.commit === 0 ? 1 : 0 }
            },
          },
          put: store.put,
          get: store.get,
        }
      },
    }),
    /nested handler failure.*store\.step\(\) returned commit 0 but store\.committed\(\) is 1/,
  )
})

test('checkStore Case 7 queues successors before the store both reports and returns loss', async () => {
  let losses = 0
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const { store } = sim(schedule, { watermark: true })
      let told
      let lost = false
      return {
        store: {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
          step(run) {
            if (!lost) return store.step(run)
            lost = false
            losses++
            const durable = store.durable()
            told.lost(durable, 'new epoch')
            return { kind: 'lost', durable, why: 'new epoch' }
          },
        },
        put: store.put,
        get: store.get,
        drain: schedule.drain,
        sync: () => store.sync(),
        loseTail: () => {
          store.crash()
          lost = true
        },
      }
    },
  })
  equal(losses, 1)
  equal(results[6].status, 'passed')
})

test('checkStore exercises Store.sync directly, then holds the second request for both fault injections', async () => {
  const calls = []
  const windows = []
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const { store } = sim(schedule, { watermark: true })
      calls.push(store.syncTargets)
      const observe = () => windows.push([store.durable(), store.committed()])
      return {
        store,
        put: store.put,
        get: store.get,
        sync: () => store.sync(),
        drain: schedule.drain,
        crash: () => {
          observe()
          return store.crash().durable
        },
        loseTail: async () => {
          await Promise.resolve()
          schedule.drain()
          observe()
          store.loseTail()
        },
      }
    },
  })
  equal(results.length, 7)
  ok(calls[3]().includes(3), 'the host requested durability for the independent third PUT')
  equal([calls[4](), calls[6]()], [[1], [1]])
  equal(windows, [
    [1, 2],
    [1, 2],
  ])
})

test('checkStore flags a drain that flushes the row before the crash', async () => {
  await rejects(
    checkStore({
      create: () => {
        const { schedule } = manualSchedule()
        const { store } = sim(schedule, { watermark: true })
        return {
          store,
          put: store.put,
          get: store.get,
          sync: () => store.sync(),
          drain: () => {
            schedule.drain()
            if (store.get('k2') !== undefined) store.sync()
          },
          crash: () => store.crash().durable,
        }
      },
    }),
    /SAVE\(k2\) became durable before crash/,
  )
})

test('checkStore passes on sim store set to durable on return (watermark: false)', async () => {
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: false })
      return {
        store: s.store,
        put: s.store.put,
        get: s.store.get,
        crash: () => s.store.crash().durable,
        crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
        // Supplying loseTail on a watermark: false store still skips Case 7 with the watermark reason
        loseTail: () => s.store.loseTail(),
      }
    },
  })
  equal(results.length, 7)
  equal(
    results.filter((r) => r.status === 'passed').length,
    6,
    'all 6 non-tail-loss cases passed on durable-on-return sim store',
  )
  equal(
    results.filter((r) => r.status === 'skipped').map((r) => [r.name, r.reason]),
    [
      [
        'tail loss closes the system, writes no step on top of the lost commit, and lets nothing of the lost step leave',
        'tail loss applies to a watermark store',
      ],
    ],
  )
})

test('checkStore runs all non-crash cases on real SQLite WAL store (sqlite-store.mjs)', async () => {
  const results = await checkStore({
    create: () => {
      const store = sqliteStore()
      return {
        store,
        put: store.put,
        get: store.get,
        sync: store.flush,
        close: store.close,
      }
    },
  })
  equal(results.length, 7)
  equal(results.filter((r) => r.status === 'passed').length, 4, 'all 4 non-crash cases passed on real SQLite store')
  equal(results.filter((r) => r.status === 'skipped').length, 3, 'the 3 crash/tail-loss cases cleanly reported skipped')
})

// Firing case (Row 15): apack's wiring today (`system({ transact })` over a transact that syncs later without a
// watermark) MUST fail the crash check and name the output that left ahead of its rows.
test('firing case: checkStore fails on built-in store over simTransact syncing later without a watermark, and passes when durable on return', async () => {
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const t = simTransact(schedule)
          return {
            volatile: t.transact,
            put: t.put,
            get: t.get,
            sync: t.sync,
            crash: () => t.crash().durable,
            crashBetweenHandlers: () => t.crashBetweenHandlers(1),
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('peer output SAVED(k2) left ahead of its rows') &&
          error.message.includes('ask answer SAVE(k2) left ahead of its rows') &&
          error.message.includes('reader observed k2 ahead of its rows') &&
          error.message.includes('diagnostic defect left ahead of its rows') &&
          error.message.includes('diagnostic trace left ahead of its rows') &&
          error.message.includes('outputs before crash [k1, k2] are not a prefix of [k1]') &&
          error.message.includes('k2 is missing after crash'),
        `expected firing message naming all five prefix violations ahead of missing k2, got: ${error.message}`,
      )
      return true
    },
  )

  // Contrast: the same wiring passes when simTransact is durable on return
  const passed = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const t = simTransact(schedule, { durableOnReturn: true })
      return {
        volatile: t.transact,
        put: t.put,
        get: t.get,
        sync: t.sync,
        crash: () => t.crash().durable,
        crashBetweenHandlers: () => t.crashBetweenHandlers(1),
      }
    },
  })
  equal(
    passed.filter((r) => r.status === 'passed').length,
    5,
    'durable-on-return transact passes all 5 transact-applicable cases including both crash checks',
  )
})

for (const [name, kernel] of [
  ['the reference', reference],
  ['core', core],
]) {
  test(`${name}: exhaustive schedule crash check fires on runtime built-in store over simTransact syncing later, and passes when durable on return`, async () => {
    const run = (durableOnReturn) =>
      everyOrder((schedule) => {
        const s = sim(schedule)
        const t = simTransact(schedule, { durableOnReturn })
        const peerSent = []
        const sys = runtime(kernel)({
          clock: s.clock,
          calls: s.calls,
          volatile: t.transact,
        })
        sys.peer('out', (event) => void peerSent.push(event))
        const h = sys.start(
          's',
          state()({
            data: { n: 0 },
            on: {
              PUT: (_e, { data, tell }) => {
                const n = data.n + 1
                t.put(`k${n}`, n)
                tell({ peer: 'out' }, { type: 'PUT', n })
                return { data: { n } }
              },
            },
          }),
        )
        schedule.does(
          'caller',
          ['put 1', () => void sys.send(h, { type: 'PUT' }).catch(() => {})],
          ['put 2', () => void sys.send(h, { type: 'PUT' }).catch(() => {})],
        )
        let sentBeforeCrash = []
        let recovered
        schedule.does('crash', [
          'crashes',
          () => {
            sentBeforeCrash = peerSent.slice()
            recovered = t.crash()
            sys.close()
          },
        ])
        return () => {
          ok(recovered !== undefined)
          for (const ev of sentBeforeCrash) {
            const key = `k${ev.n}`
            ok(
              recovered.rows.get(key) === ev.n,
              `output PUT(${ev.n}) left ahead of its row ${key} (recovered durable ${recovered.durable})`,
            )
          }
        }
      })

    await rejects(
      () => run(false),
      /output PUT\(\d+\) left ahead of its row k\d+/,
      'exhaustive schedule crash check must fail on lagging transact without a watermark',
    )
    const passed = await run(true)
    ok(passed >= 3, `durable-on-return simTransact passed all ${passed} orderings`)
  })
}

test('checkStore catches a store whose durable() or watch durable() goes backwards', async () => {
  // 1. store.durable() goes backwards on read
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let reads = 0
          return {
            store: {
              ...s.store,
              durable: () => {
                reads += 1
                const cur = s.store.durable()
                return reads >= 4 ? 0 : cur
              },
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /durable\(\) went back/,
  )

  // 2. watch durable(upTo) regresses
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          return {
            store: {
              ...s.store,
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              s.store.sync()
              if (s.store.durableCount() >= 2) told?.durable(1)
            },
          }
        },
      }),
    /watch durable\(1\) went back below 2/,
  )
})

test('checkStore catches broken nested rollback, broken mid-step crash, and broken tail loss', async () => {
  // 1. Broken nested handler rollback (does not undo handler 2 row)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const rows = new Map()
          let commit = 0
          return {
            store: {
              watermark: false,
              step: (run) => {
                run((inner) => inner())
                commit += 1
                return { kind: 'committed', commit }
              },
              committed: () => commit,
              durable: () => commit,
              watch: () => () => {},
            },
            put: (k, v) => void rows.set(k, v),
            get: (k) => rows.get(k),
          }
        },
      }),
    /reverted.*roll back/,
  )

  // 2. Broken crashBetweenHandlers (leaves handler 1 row on disk)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crashBetweenHandlers: () =>
              s.store.failNext({ kind: 'throw', when: 'after', error: new Error('mid-step leak') }),
          }
        },
      }),
    /handler 1 row h1 survived mid-step crash/,
  )

  // 3. Epoch-compare style loseTail (next step throws unknown without told.lost) passes checkStore
  const epochResults = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      let epochChanged = false
      return {
        store: {
          ...s.store,
          step: (run) => {
            if (epochChanged) throw new Error('epoch changed after recovery')
            return s.store.step(run)
          },
        },
        put: s.store.put,
        get: s.store.get,
        drain: schedule.drain,
        sync: () => s.store.sync(),
        loseTail: () => {
          s.store.crash()
          epochChanged = true
        },
      }
    },
  })
  equal(
    epochResults.find((r) => r.name.startsWith('tail loss'))?.status,
    'passed',
    'epoch-compare tail-loss recovery passes checkStore',
  )

  // 4. Broken loseTail that lets step 3 write on top of the lost commit fails checkStore
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            loseTail: () => {
              // Drops k2 silently WITHOUT closing or rejecting step 3
              s.store.crash()
            },
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('step 3 row k3 was written on top of lost commit') &&
          error.message.includes('step 4 row k4 was written on top of lost commit') &&
          error.message.includes('step 5 row k5 was written on top of lost commit') &&
          error.message.includes('system did not close after tail loss'),
        `expected broken loseTail to report both k3 written and system not closed, got: ${error.message}`,
      )
      return true
    },
  )
})

test('checkStore calls every supplied callback unbound (this === undefined)', async () => {
  const seenThis = []
  await checkStore({
    create() {
      seenThis.push(['create', this])
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      return {
        store: s.store,
        put(k, v) {
          seenThis.push(['put', this])
          s.store.put(k, v)
        },
        get(k) {
          seenThis.push(['get', this])
          return s.store.get(k)
        },
        sync() {
          seenThis.push(['sync', this])
          s.store.sync()
        },
        drain() {
          seenThis.push(['drain', this])
          schedule.drain()
        },
        crash() {
          seenThis.push(['crash', this])
          return s.store.crash().durable
        },
        crashBetweenHandlers() {
          seenThis.push(['crashBetweenHandlers', this])
          s.store.failNext({ kind: 'crash-between-handlers', after: 1 })
        },
        loseTail() {
          seenThis.push(['loseTail', this])
          s.store.loseTail()
        },
        close() {
          seenThis.push(['close', this])
        },
      }
    },
  })
  ok(seenThis.length > 0)
  for (const [fn, receiver] of seenThis) {
    equal(receiver, undefined, `checkStore called ${fn} unbound`)
  }
})

test('sim store with watermark: true and syncsLater: false delivers durability notifications without deadlocking', async () => {
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true, syncsLater: false })
      return {
        store: s.store,
        put: s.store.put,
        get: s.store.get,
        drain: schedule.drain,
        sync: () => s.store.sync(),
        crash: () => s.store.crash().durable,
        crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
        loseTail: () => {
          throw new Error('no tail to lose')
        },
      }
    },
  })
  equal(results.filter((r) => r.status === 'passed').length, 5)
  for (const index of [4, 6]) {
    equal(results[index].status, 'skipped')
    ok(results[index].reason.includes('durable on return'))
  }
})

test('checkStore catches cross-channel durable regressions between store.durable() and watch.durable()', async () => {
  // 1. watch notifies durable(3), then store.durable() caps at 2 (regression across channels)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: {
              ...s.store,
              durable: () => Math.min(s.store.durable(), 2),
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
          }
        },
      }),
    /store\.durable\(\) went back from 3 to 2/,
  )

  // 2. store.durable() reaches 2, then watch notifies durable(1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let told
          return {
            store: {
              ...s.store,
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            sync: () => {
              if (s.store.durableCount() >= 2) told?.durable(1)
            },
          }
        },
      }),
    /watch durable\(1\) went back below 2/,
  )
})

test('simTransact.crashBetweenHandlers disarms after the next outer transact even when fewer handlers run', () => {
  const { schedule } = manualSchedule()
  const t = simTransact(schedule)
  t.crashBetweenHandlers(1)
  // First outer transact runs only 1 nested handler: does not crash, and disarms crashBetweenHandlers
  t.transact(() => {
    t.transact(() => {
      t.put('a', 1)
    })
  })
  equal(t.get('a'), 1)
  // Second outer transact runs 2 nested handlers: must NOT crash because the arm was for the previous outer transact
  t.transact(() => {
    t.transact(() => {
      t.put('b', 2)
    })
    t.transact(() => {
      t.put('c', 3)
    })
  })
  equal(t.get('b'), 2)
  equal(t.get('c'), 3)

  // Depth stays balanced after a mid-step crash: subsequent outer transact commits once at exit, never per nested unit
  const t2 = simTransact(schedule, { durableOnReturn: true })
  t2.transact(() => t2.transact(() => t2.put('base', 1)))
  equal(t2.count(), 1)
  t2.crashBetweenHandlers(1)
  let crashed = false
  try {
    t2.transact(() => {
      t2.transact(() => t2.put('h1', 1))
      try {
        t2.transact(() => t2.put('h2', 2))
      } catch {
        // kernel catches inner handler throw; outer transact still throws crashedMidStep
      }
    })
  } catch {
    crashed = true
  }
  ok(crashed, 'outer transact threw after crashBetweenHandlers')
  equal(t2.count(), 1)
  t2.transact(() => {
    t2.transact(() => t2.put('after1', 1))
    equal(t2.count(), 1, 'first nested handler does not commit before outer transact returns')
    t2.transact(() => t2.put('after2', 2))
    equal(t2.count(), 1, 'second nested handler does not commit before outer transact returns')
  })
  equal(t2.count(), 2, 'outer transact commits once when returning')
})

test('checkStore Case 5 validates the recovered commit number returned by crash()', async () => {
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crash: () => {
              s.store.crash()
              return 0 // lies: recovered durable 0 < synced commit 1
            },
          }
        },
      }),
    /recovered durable \(0\) fell below synced step 1 commit \(1\)/,
  )

  // Also catches a store that claims recovered >= commit2 while row k2 is missing
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crash: () => {
              s.store.crash() // drops row k2
              return 2 // lies: claims commit 2 survived
            },
          }
        },
      }),
    /row k2 is missing after crash despite recovered durable \(2\) >= commit2 \(2\)/,
  )
})

test('checkStore Case 6 fails immediately instead of deadlocking when a broken watermark store does not abort mid-step crash', async () => {
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let armed = false
          return {
            store: {
              ...s.store,
              step: (run) => {
                if (!armed) return s.store.step(run)
                armed = false
                let handlers = 0
                return s.store.step((unit) =>
                  run((inner) => {
                    if (handlers >= 1) throw new Error('inner handler crash only; outer step commits!')
                    const out = unit(inner)
                    handlers += 1
                    return out
                  }),
                )
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crashBetweenHandlers: () => {
              armed = true
            },
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('handler 1 row h1 survived mid-step crash') &&
          error.message.includes('system did not close after crash between handlers') &&
          error.message.includes('MULTI send did not settle with CommitFailed after mid-step crash'),
        `expected Case 6 broken watermark store to report h1, not closed, and unsettled MULTI, got: ${error.message}`,
      )
      return true
    },
  )
})

test('checkStore rejects cleanly with no unhandled rejection when sync is async and a step aborts', async () => {
  await rejects(
    () =>
      checkStore({
        create: () => {
          let dirty = false
          return {
            store: {
              watermark: true,
              step: (run) => {
                run((fn) => fn())
                if (dirty) {
                  dirty = false
                  return { kind: 'aborted', why: new Error('put aborted') }
                }
                return { kind: 'committed', commit: 0 }
              },
              committed: () => 0,
              durable: () => 0,
              watch: () => () => {},
            },
            put: () => {
              dirty = true
            },
            get: () => undefined,
            sync: async () => {
              await new Promise((resolve) => setTimeout(resolve, 10))
            },
          }
        },
      }),
    /aborted: put aborted/,
  )
})

test('checkStore Case 5 passes when crash() poisons the pre-crash Store handle and serves get() from recovery', async () => {
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      let dead = false
      let recovered = new Map()
      return {
        store: {
          watermark: true,
          step: (run) => {
            if (dead) throw new Error('db closed after crash')
            return s.store.step(run)
          },
          committed: () => {
            if (dead) throw new Error('db closed after crash')
            return s.store.committed()
          },
          durable: () => {
            if (dead) throw new Error('db closed after crash')
            return s.store.durable()
          },
          watch: (t) => s.store.watch(t),
        },
        put: (k, v) => {
          if (dead) throw new Error('db closed after crash')
          s.store.put(k, v)
        },
        get: (k) => (dead ? recovered.get(k) : s.store.get(k)),
        drain: schedule.drain,
        sync: () => s.store.sync(),
        crash: () => {
          const rec = s.store.crash()
          recovered = new Map(rec.rows)
          dead = true
          return rec.durable
        },
      }
    },
  })
  equal(
    results.find((r) => r.name.startsWith('crash between commit and sync'))?.status,
    'passed',
    'poisoned pre-crash Store handle passes Case 5',
  )
})

test('checkStore refuses a watermark store without a sync() hook before any case runs', async () => {
  let closed = 0
  let steps = 0
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: {
              ...s.store,
              step: (run) => {
                steps += 1
                return s.store.step(run)
              },
              // Watcher never tells durable: would hang forever without up-front refusal
              watch: () => () => {},
            },
            put: s.store.put,
            get: s.store.get,
            close: () => {
              closed += 1
            },
          }
        },
      }),
    /watermark store .* must supply a sync\(\) hook/,
  )
  equal(steps, 0, 'no step ran before refusing watermark store without sync()')
  equal(closed, 1, 'harness close() still ran after up-front refusal')
})

test('checkStore Case 5 catches synchronous early durable notifications (no drain) and deferred ones via drain()', async () => {
  // 1. Synchronous early tell caught with zero wall-clock sleep and no drain() hook
  let syncEarlyCase = 0
  await rejects(
    () =>
      checkStore({
        create: () => {
          const c = ++syncEarlyCase
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          return {
            store: {
              ...s.store,
              step: (run) => {
                const ended = s.store.step(run)
                if (c === 5 && ended.kind === 'committed' && ended.commit >= 2) {
                  told?.durable(ended.commit)
                }
                return ended
              },
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            ...(c === 5 ? {} : { drain: schedule.drain }),
            sync: () => s.store.sync(),
            crash: () => s.store.crash().durable,
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('crash between commit and sync') &&
          error.message.includes('watch.durable() reported 2 before crash, recovered 1') &&
          error.message.includes('peer output SAVED(k2) left ahead of its rows') &&
          error.message.includes('ask answer SAVE(k2) left ahead of its rows') &&
          error.message.includes('reader observed k2 ahead of its rows') &&
          error.message.includes('diagnostic defect left ahead of its rows') &&
          error.message.includes('diagnostic trace left ahead of its rows') &&
          error.message.includes('outputs before crash [k1, k2] are not a prefix of [k1]'),
        `expected synchronous early-tell liar to fail Case 5, got: ${error.message}`,
      )
      return true
    },
  )

  // 2. Timer-scheduled early tell (25ms, longer than any old sleep) caught deterministically via drain()
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          let pending
          const timers = []
          return {
            store: {
              ...s.store,
              step: (run) => {
                const ended = s.store.step(run)
                if (ended.kind === 'committed' && ended.commit > 0) {
                  const target = ended.commit
                  pending = new Promise((resolve) => {
                    timers.push(
                      setTimeout(() => {
                        told?.durable(target)
                        resolve()
                      }, 25),
                    )
                  })
                }
                return ended
              },
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            sync: () => s.store.sync(),
            drain: async () => {
              schedule.drain()
              await pending
            },
            crash: () => s.store.crash().durable,
            close: () => {
              for (const t of timers) clearTimeout(t)
            },
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('crash between commit and sync') &&
          error.message.includes('watch.durable() reported 2 before crash, recovered 1') &&
          error.message.includes('peer output SAVED(k2) left ahead of its rows'),
        `expected 25ms timer liar flushed via drain() to fail Case 5, got: ${error.message}`,
      )
      return true
    },
  )
})

test('checkStore Case 5 catches a store whose durable() lies (returns committed()) across a crash', async () => {
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: {
              ...s.store,
              durable: () => s.store.committed(),
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crash: () => s.store.crash().durable,
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes(
          'durable went back across crash: store.durable() reported 2 before crash, recovered 1',
        ) && error.message.includes('row k2 is missing after crash despite store.durable() (2) >= commit2 (2)'),
        `expected durable()===committed() liar to fail Case 5, got: ${error.message}`,
      )
      return true
    },
  )
})

test('checkStore fails promptly naming the case when sync() stalls or stops at commit - 1, and passes when sync() advances 1 commit per call', async () => {
  // 1. sync() never advances durable past 0
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {},
          }
        },
      }),
    /store check "commit advances monotonically and committed\(\) only reads" failed: PUT did not settle after sync\(\): by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable \(durable=0, committed=1\)/,
  )

  // 2. sync() advances 1 commit per call up to commit - 1 (makes partial progress on Case 4's 2 queued commits, then stalls)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          let durable = 0
          return {
            store: {
              ...s.store,
              durable: () => durable,
              watch: (t) => {
                told = t
                return () => {
                  told = undefined
                }
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              const cap = s.store.committed() <= 1 ? s.store.committed() : s.store.committed() - 1
              if (durable < cap) {
                durable += 1
                told?.durable(durable)
              }
            },
          }
        },
      }),
    /store check "what a store calls durable never goes back" failed: PUT 2 did not settle after sync\(\): by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable \(durable=1, committed=2\)/,
  )

  // 3. sync() advances 1 commit per call on Case 4's 2 queued commits (0 -> 1 on round 1), then stalls at 1 < 2 on round 2
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          let durable = 0
          let wroteR = false
          return {
            store: {
              ...s.store,
              durable: () => durable,
              watch: (t) => {
                told = t
                return () => {
                  told = undefined
                }
              },
            },
            put: (k, v) => {
              if (k === 'r1' || k === 'r2') wroteR = true
              s.store.put(k, v)
            },
            get: s.store.get,
            sync: () => {
              const target = wroteR ? Math.min(s.store.committed() - 1, durable + 1) : s.store.committed()
              if (target > durable) {
                durable = target
                told?.durable(durable)
              }
            },
          }
        },
      }),
    /store check "with a watermark, nothing leaves ahead of durability and outputs match committed rows" failed: watermark PUT steps did not settle after sync\(\): by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable \(durable=1, committed=2\)/,
  )

  // 4. sync() advancing durable by fractional progress stalls once durable stops advancing at 0.9 < 1
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let durable = 0
          return {
            store: {
              ...s.store,
              durable: () => durable,
              watch: () => () => {},
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              durable = Math.min(s.store.committed() - 0.1, durable + 0.1)
            },
          }
        },
      }),
    /store check "commit advances monotonically and committed\(\) only reads" failed: PUT did not settle after sync\(\): by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable \(durable=0\.9, committed=1\)/,
  )

  // 5. Async sync() that resolves AFTER notifying watch.durable passes; fire-and-forget void sync() fails promptly
  const asyncTimers = []
  const asyncPassed = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      return {
        store: s.store,
        put: s.store.put,
        get: s.store.get,
        drain: schedule.drain,
        sync: () =>
          new Promise((resolve) => {
            asyncTimers.push(
              setTimeout(() => {
                s.store.sync()
                resolve()
              }, 5),
            )
          }),
        crash: () => s.store.crash().durable,
        crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
        loseTail: () => s.store.loseTail(),
        close: () => {
          for (const t of asyncTimers) clearTimeout(t)
        },
      }
    },
  })
  equal(asyncPassed.filter((r) => r.status === 'passed').length, 7)

  const ffTimers = []
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            // Fire-and-forget: returns void before timer notifies watch.durable (violates sync() contract)
            drain: schedule.drain,
            sync: () => {
              ffTimers.push(setTimeout(() => s.store.sync(), 5))
            },
            close: () => {
              for (const t of ffTimers) clearTimeout(t)
            },
          }
        },
      }),
    /store check "commit advances monotonically and committed\(\) only reads" failed: PUT did not settle after sync\(\): by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable/,
  )

  // 6. Valid watermark store whose sync() advances 1 commit per call (needs 2 rounds in Case 4) passes
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      let told
      let durable = 0
      return {
        store: {
          ...s.store,
          // This fixture models a watcher-only store. Its durability advances in the harness.
          sync: undefined,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {
              told = undefined
            }
          },
        },
        put: s.store.put,
        get: s.store.get,
        sync: () => {
          if (durable < s.store.committed()) {
            durable += 1
            told?.durable(durable)
          }
        },
      }
    },
  })
  equal(results.filter((r) => r.status === 'passed').length, 4)

  // 7. Honest watermark store with commit numbers 100 apart whose sync() advances durable by 10 per call (10 rounds per step) passes (K-4)
  const tenRounds = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      let told
      let durable = 0
      return {
        store: {
          ...s.store,
          // This fixture models a watcher-only store. Its durability advances in the harness.
          sync: undefined,
          step: (run) => {
            const ended = s.store.step(run)
            return ended.kind === 'committed' ? { kind: 'committed', commit: ended.commit * 100 } : ended
          },
          committed: () => s.store.committed() * 100,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {
              told = undefined
            }
          },
        },
        put: s.store.put,
        get: s.store.get,
        sync: () => {
          const target = s.store.committed() * 100
          if (durable < target) {
            durable = Math.min(target, durable + 10)
            if (durable === target) s.store.sync()
            told?.durable(durable)
          }
        },
      }
    },
  })
  equal(tenRounds.filter((r) => r.status === 'passed').length, 4, 'honest 10-round-per-step watermark store passes')

  // 8. 100-microtask early-durable liar is caught when harness supplies drain() (K-1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          let pendingMicrotask
          return {
            store: {
              ...s.store,
              step: (run) => {
                const ended = s.store.step(run)
                if (ended.kind === 'committed' && ended.commit >= 2) {
                  pendingMicrotask = (async () => {
                    for (let i = 0; i < 100; i++) await Promise.resolve()
                    told?.durable(ended.commit)
                  })()
                }
                return ended
              },
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            sync: () => s.store.sync(),
            drain: async () => {
              schedule.drain()
              await pendingMicrotask
            },
            crash: () => s.store.crash(),
          }
        },
      }),
    /peer output SAVED\(k2\) left ahead of its rows/,
  )
})

test('checkStore Case 7 passes an epoch-compare store that only suspects tail loss (k2 survived recovery)', async () => {
  const results = await checkStore({
    create: () => {
      const { schedule } = manualSchedule()
      const s = sim(schedule, { watermark: true })
      let epochChanged = false
      return {
        store: {
          ...s.store,
          step: (run) => {
            if (epochChanged) return { kind: 'unknown', why: new Error('epoch changed; tail loss suspected') }
            return s.store.step(run)
          },
        },
        put: s.store.put,
        get: s.store.get,
        drain: schedule.drain,
        sync: () => s.store.sync(),
        loseTail: () => {
          // Do NOT drop k2: simulates a recovery that kept k2 while changing epoch so the store only suspects loss
          epochChanged = true
        },
      }
    },
  })
  equal(
    results.find((r) => r.name.startsWith('tail loss'))?.status,
    'passed',
    'store that suspects tail loss without dropping k2 passes trimmed Case 7',
  )
})

test('checkStore has a firing lying store for every store-reachable contract assertion in Cases 1 through 7', async () => {
  // Case 1: committed() changes on read without a step (before first write)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let reads = 0
          return {
            store: { ...s.store, committed: () => s.store.committed() + ++reads },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /committed\(\) changed without a step/,
  )

  // Case 1: committed() never advances after a writing step
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: { ...s.store, committed: () => 0 },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /committed\(\) did not advance after a writing step \(0 -> 0\)/,
  )

  // Case 1: second committed() read after a write changes without a step
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let afterWrite = 0
          return {
            store: {
              ...s.store,
              committed: () => (s.store.committed() > 0 ? s.store.committed() + ++afterWrite : 0),
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /second committed\(\) read changed without a step/,
  )

  // Case 1: committed() goes back after a read-only step
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let steps = 0
          return {
            store: {
              ...s.store,
              step: (run) => {
                steps += 1
                return s.store.step(run)
              },
              committed: () => (steps >= 3 ? 0 : s.store.committed()),
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /committed\(\) went back after read-only step \(1 -> 0\)/,
  )

  // Case 1: committed row k1 does not match written value
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: s.store,
            put: (k) => s.store.put(k, 'wrong'),
            get: s.store.get,
          }
        },
      }),
    /expected row k1 to equal 'a', got wrong/,
  )

  // Case 2: nested handler failure rolls back outer transaction (wipes handler 1 row 'kept')
  await rejects(
    () =>
      checkStore({
        create: () => {
          let rows = new Map()
          let commit = 0
          return {
            store: {
              watermark: false,
              step: (run) => {
                const before = new Map(rows)
                run((inner) => {
                  try {
                    return inner()
                  } catch (error) {
                    rows = new Map(before)
                    throw error
                  }
                })
                commit += 1
                return { kind: 'committed', commit }
              },
              committed: () => commit,
              durable: () => commit,
              watch: () => () => {},
            },
            put: (k, v) => void rows.set(k, v),
            get: (k) => rows.get(k),
          }
        },
      }),
    /expected handler 1 row 'kept' === 1, got undefined/,
  )

  // Case 3: host startup read of observedStore.durable() sees a regression below initial durable()
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let case3DurableReads = 0
          let inCase3 = false
          return {
            store: {
              ...s.store,
              step: (run) => {
                const ended = s.store.step(run)
                return ended.kind === 'committed' ? { kind: 'committed', commit: ended.commit + 1 } : ended
              },
              committed: () => s.store.committed() + 1,
              durable: () => {
                if (!inCase3) {
                  inCase3 = true
                  case3DurableReads = 1
                  return 1
                }
                case3DurableReads += 1
                // Second read happens inside host() startup via observedStore.durable()
                if (case3DurableReads === 2) return 0
                return s.store.durable() + 1
              },
              watch: (t) =>
                s.store.watch({
                  durable: (upTo) => t.durable(upTo + 1),
                  lost: (d, why) => t.lost(d, why),
                }),
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
          }
        },
      }),
    /store\.durable\(\) went back from 1 to 0$/,
  )

  // Case 3: store.durable() exceeds store.committed()
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: { ...s.store, durable: () => s.store.committed() + 1 },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /store\.durable\(\) \(1\) exceeded store\.committed\(\) \(0\)/,
  )

  // Case 3: watch.durable() exceeds store.committed()
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          return {
            store: {
              ...s.store,
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              const ahead = s.store.committed() + 1
              s.store.sync()
              told?.durable(ahead)
            },
          }
        },
      }),
    /watch durable\(\d+\) exceeded committed\(\d+\)/,
  )

  // Case 4: output leaves ahead of store.durable()
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: { ...s.store, watermark: false, durable: () => 0 },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /peer output PUT\(1\) of commit 1 left while store\.durable\(\) was 0/,
  )

  // Case 4: row missing when peer output leaves
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: s.store,
            put: (k, v) => {
              if (!k.startsWith('r')) s.store.put(k, v)
            },
            get: s.store.get,
          }
        },
      }),
    /peer output PUT\(1\) left while row r1 was undefined/,
  )

  // Case 5: synced row k1 lost on crash
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let wiped = false
          return {
            store: s.store,
            put: s.store.put,
            get: (k) => (wiped ? undefined : s.store.get(k)),
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crash: () => {
              const rec = s.store.crash()
              wiped = true
              return rec.durable
            },
          }
        },
      }),
    /synced row k1 did not survive crash \(got undefined\)/,
  )

  // Case 5: row k2 survived crash despite recovered durable < commit2 (watermark: true and watermark: false)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            // Reports recovered durable 1 without discarding k2
            crash: () => 1,
          }
        },
      }),
    /row k2 survived crash despite recovered durable \(1\) < commit2 \(2\)/,
  )
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            crash: () => 1,
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('row k2 survived crash despite recovered durable (1) < commit2 (2)') &&
          error.message.includes(
            'peer output SAVED(k2) left ahead of its rows (recovered durable (1) < commit2 (2))',
          ) &&
          !error.message.includes('row k2 is missing after crash'),
        `expected non-contradictory message when k2 survived with recovered < commit2, got: ${error.message}`,
      )
      return true
    },
  )

  // Case 6: base row is not persisted before mid-step crash
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: s.store,
            put: (k, v) => {
              if (k !== 'base') s.store.put(k, v)
            },
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
          }
        },
      }),
    /base row was not persisted after BASE committed and synced/,
  )

  // Case 6: mid-step crash wipes previously synced base row
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let wipedBase = false
          return {
            store: s.store,
            put: s.store.put,
            get: (k) => (wipedBase && k === 'base' ? undefined : s.store.get(k)),
            drain: schedule.drain,
            sync: () => s.store.sync(),
            crashBetweenHandlers: () => {
              s.store.failNext({ kind: 'crash-between-handlers', after: 1 })
              wipedBase = true
            },
          }
        },
      }),
    /expected base row === 1 after mid-step crash, got undefined/,
  )

  // Case 6: crashed multi-handler step emits outputs and advances reader when store fails to abort
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: s.store,
            put: s.store.put,
            get: s.store.get,
            crashBetweenHandlers: () => {
              // No-op: lets MULTI commit both handlers instead of crashing mid-step
            },
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('handler 1 row h1 survived mid-step crash') &&
          error.message.includes('handler 2 row h2 survived mid-step crash') &&
          error.message.includes('system did not close after crash between handlers') &&
          error.message.includes('expected CommitFailed on mid-step crash, got undefined') &&
          error.message.includes('crashed multi-handler step emitted outputs: [BASE, H1, H2]') &&
          error.message.includes('reader did not stay at step 1 (got 3)'),
        `expected Case 6 to report h1, h2, not closed, CommitFailed, emitted outputs, and advanced reader, got: ${error.message}`,
      )
      return true
    },
  )

  // Case 7: lost step's ask answer and peer output leave when store falsely marks it durable before closing
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          let epochChanged = false
          return {
            store: {
              ...s.store,
              step: (run) => {
                if (epochChanged) return { kind: 'unknown', why: new Error('epoch changed') }
                return s.store.step(run)
              },
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
            loseTail: () => {
              told?.durable(s.store.committed())
              s.store.crash()
              epochChanged = true
            },
          }
        },
      }),
    (error) => {
      ok(error instanceof Error)
      ok(
        error.message.includes('lost step ask SAVE(k2) answered ok') &&
          error.message.includes('lost/post-loss output left: [k1, k2]'),
        `expected Case 7 to report lost-step answer and peer output, got: ${error.message}`,
      )
      return true
    },
  )

  // --- Additional store-reachable assertions via lost-telling stores and finish() guards (K-3) ---
  // Note: the helper selects which case (1..7) should inject a fault so earlier cases pass cleanly.
  const caseCounter = () => {
    let n = 0
    return () => ++n
  }

  // finish(): store.durable() exceeds store.committed() during sync() without settling
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let bogusDurable = 0
          return {
            store: {
              ...s.store,
              durable: () => bogusDurable,
              watch: () => () => {},
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              bogusDurable = s.store.committed() + 5
            },
          }
        },
      }),
    /store\.durable\(\) \(6\) exceeded store\.committed\(\) \(1\) during sync\(\)/,
  )

  // finish(): store.committed() advances during sync() without settling
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let extraCommit = 0
          let durable = 0
          return {
            store: {
              ...s.store,
              committed: () => s.store.committed() + extraCommit,
              durable: () => durable,
              watch: () => () => {},
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              if (extraCommit < 20) {
                extraCommit += 1
                durable += 1
              }
            },
          }
        },
      }),
    /store\.committed\(\) advanced during sync\(\)/,
  )

  // finish(): no-sync path rethrows CommitFailed on a durable-on-return store whose PUT step aborts
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let steps = 0
          return {
            store: {
              ...s.store,
              step: (run) => (++steps === 1 ? s.store.step(run) : { kind: 'aborted', why: new Error('disk full') }),
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /store check "commit advances monotonically and committed\(\) only reads" failed: .*disk full/,
  )

  // Case 1: GET ask fails when store tells lost during PUT sync (closing system before GET)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          return {
            store: {
              ...s.store,
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              told?.lost(0, new Error('lost on PUT'))
            },
          }
        },
      }),
    /GET read-only ask answered 1/,
  )

  // Case 1: unexpected defects when store tells lost after GET succeeds
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let told
          let syncs = 0
          return {
            store: {
              ...s.store,
              watch: (t) => {
                told = t
                return s.store.watch(t)
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              syncs += 1
              s.store.sync()
              if (syncs === 2) told?.lost(s.store.durable(), new Error('spurious C1 lost'))
            },
          }
        },
      }),
    /store check "commit advances monotonically and committed\(\) only reads" failed: unexpected defects:/,
  )

  // Case 2: state does not keep handler 1 when store tells lost on GO instead of durable
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                if (c === 2) told?.lost(0, new Error('lost on GO'))
                else s.store.sync()
              },
            }
          },
        }),
      /state kept handler 1 and rolled back handler 2/,
    )
  }

  // Case 2: extra defect when store tells durable then lost on GO
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                s.store.sync()
                if (c === 2) told?.lost(s.store.durable(), new Error('spurious C2 lost'))
              },
            }
          },
        }),
      /expected 1 defect from throwing handler 2, got 2/,
    )
  }

  // Case 3: unexpected defects when store tells lost on extra sync after PUT 3
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            let syncs = 0
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                syncs += 1
                s.store.sync()
                if (c === 3 && syncs === 4) told?.lost(s.store.durable(), new Error('spurious C3 lost'))
              },
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: unexpected defects:/,
    )
  }

  // Case 4: peer outputs missing ([]) when store tells lost instead of durable on p1/p2
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                if (c === 4) told?.lost(0, new Error('lost on C4'))
                else s.store.sync()
              },
            }
          },
        }),
      /expected peer outputs \[1, 2\], got \[\]/,
    )
  }

  // Case 4: unexpected defects when store tells durable then lost on p1/p2
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                s.store.sync()
                if (c === 4) told?.lost(s.store.durable(), new Error('spurious C4 lost'))
              },
            }
          },
        }),
      /store check "with a watermark, nothing leaves ahead of durability and outputs match committed rows" failed: unexpected defects:/,
    )
  }

  // Case 5: step 1 SAVE(k1) fails when store tells lost on step 1 sync
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                if (c === 5) told?.lost(0, new Error('lost on C5 step 1'))
                else s.store.sync()
              },
              crash: () => s.store.crash(),
            }
          },
        }),
      /step 1 SAVE\(k1\) did not succeed/,
    )
  }

  // Case 5: unexpected step 1 defects when store tells durable then lost on step 1
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                s.store.sync()
                if (c === 5) told?.lost(s.store.durable(), new Error('spurious C5 step 1 lost'))
              },
              crash: () => s.store.crash(),
            }
          },
        }),
      /unexpected step 1 defects:/,
    )
  }

  // Case 5: unexpected defects before crash (k2 kept and recovered at commit2, so only unexpectedDefects fires)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              sync: () => s.store.sync(),
              drain: () => {
                schedule.drain()
                if (c === 5 && s.store.get('k2') !== undefined)
                  told?.lost(s.store.durable(), new Error('spurious C5 step 2 lost'))
              },
              crash: () => {
                if (c === 5) {
                  s.store.sync()
                  return s.store.durable()
                }
                return s.store.crash()
              },
            }
          },
        }),
      (error) => {
        ok(error instanceof Error)
        ok(
          error.message.includes('prefix equivalence violated: unexpected defects:') &&
            !error.message.includes('diagnostic defect left ahead'),
          `expected only unexpected defects violation in Case 5, got: ${error.message}`,
        )
        return true
      },
    )
  }

  // Case 7: step 1 SAVE(k1) fails when store tells lost on step 1 sync
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                if (c === 7) told?.lost(0, new Error('lost on C7 step 1'))
                else s.store.sync()
              },
              loseTail: () => s.store.loseTail(),
            }
          },
        }),
      /store check "tail loss closes the system.*failed: step 1 SAVE\(k1\) did not succeed/,
    )
  }

  // finish(): NaN durable() before sync() fails immediately without calling sync() (R1-1)
  {
    let syncCalls = 0
    await rejects(
      () =>
        checkStore({
          create: () => {
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            return {
              store: { ...s.store, durable: () => Number.NaN, watch: () => () => {} },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                syncCalls += 1
              },
            }
          },
        }),
      /non-finite store numbers before sync\(\)/,
    )
    equal(syncCalls, 0, 'NaN durable() before sync() failed before invoking sync()')
  }

  // finish(): NaN durable() after sync() fails immediately on round 1 (R1-1)
  {
    let syncCalls = 0
    await rejects(
      () =>
        checkStore({
          create: () => {
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let d = 0
            return {
              store: { ...s.store, durable: () => d, watch: () => () => {} },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                syncCalls += 1
                d = Number.NaN
              },
            }
          },
        }),
      /non-finite store numbers during sync\(\)/,
    )
    equal(syncCalls, 1, 'NaN durable() during sync() failed after 1 sync() call')
  }

  // finish(): tiny fractional progress hits safety cap MAX_SYNC_ROUNDS cleanly instead of hanging (R1-1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let d = 0
          return {
            store: { ...s.store, durable: () => d, watch: () => () => {} },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              d += 1e-9
            },
          }
        },
      }),
    /exceeded 1024 sync\(\) rounds without settling/,
  )

  // finish(): sync() updating durable === committed without telling watch.durable fails on round 1 (no redundant 2nd sync) (R1-1)
  {
    let syncCalls = 0
    await rejects(
      () =>
        checkStore({
          create: () => {
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let d = 0
            return {
              store: { ...s.store, durable: () => d, watch: () => () => {} },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                syncCalls += 1
                d = s.store.committed()
              },
            }
          },
        }),
      /by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable/,
    )
    equal(syncCalls, 1, 'reaching durable === committed without telling watch.durable fails after 1 sync() call')
  }

  // finish(): store.committed() regressing during sync() fails immediately (R1-1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let regressed = false
          return {
            store: {
              ...s.store,
              committed: () => (regressed ? 0 : s.store.committed()),
              durable: () => 0,
              watch: () => () => {},
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              regressed = true
            },
          }
        },
      }),
    /store\.committed\(\) went back during sync\(\)/,
  )

  // Case 1: non-finite committed() (Infinity) fails at c0, c1, and c2 individually (R1-1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: { ...s.store, committed: () => Number.POSITIVE_INFINITY },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /committed\(\) before first step returned non-finite number/,
  )
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let steps = 0
          let inStep = false
          return {
            store: {
              ...s.store,
              step: (run) => {
                inStep = true
                try {
                  steps += 1
                  return s.store.step(run)
                } finally {
                  inStep = false
                }
              },
              committed: () => (steps === 2 && !inStep ? Number.POSITIVE_INFINITY : s.store.committed()),
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /committed\(\) after writing step returned non-finite number/,
  )
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          let steps = 0
          let inStep = false
          return {
            store: {
              ...s.store,
              step: (run) => {
                inStep = true
                try {
                  steps += 1
                  return s.store.step(run)
                } finally {
                  inStep = false
                }
              },
              committed: () => (steps === 3 && !inStep ? Number.POSITIVE_INFINITY : s.store.committed()),
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /committed\(\) after read-only step returned non-finite number/,
  )

  // Case 3: watermark: false store returning NaN from durable() fails Case 3 (R1-1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: { ...s.store, durable: () => Number.NaN },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /store check "what a store calls durable never goes back" failed: store\.durable\(\) returned non-finite number/,
  )

  // Case 4: durable() returning NaN during peer output fails Case 4 (R1-1)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: false })
            return {
              store: c === 4 ? { ...s.store, durable: () => Number.NaN } : s.store,
              put: s.store.put,
              get: s.store.get,
            }
          },
        }),
      /peer output PUT\(1\) saw non-finite store\.durable\(\)/,
    )
  }

  // Case 5: durableBeforeCrash, toldBeforeCrash, and recovered returning NaN each fail Case 5 (R1-1)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: false })
            return {
              store: c === 5 ? { ...s.store, durable: () => Number.NaN } : s.store,
              put: s.store.put,
              get: s.store.get,
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /store\.durable\(\) returned non-finite number before crash/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              sync: () => s.store.sync(),
              drain: () => {
                schedule.drain()
                if (c === 5 && s.store.get('k2') !== undefined) told?.durable(Number.NaN)
              },
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /watch\.durable\(\) reported non-finite number before crash/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: false })
            return {
              store: s.store,
              put: s.store.put,
              get: s.store.get,
              crash: () => (c === 5 ? Number.NaN : s.store.crash().durable),
            }
          },
        }),
      /recovered durable is non-finite/,
    )
  }

  // Case 7: broken store that settles a2 synchronously during step3 without closing sys reports a2AnsweredOk (pins Case 7's single microtask turn) (R1-2)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            let lost = false
            return {
              store: {
                ...s.store,
                step: (run) => {
                  const ended = s.store.step(run)
                  if (c === 7 && lost && ended.kind === 'committed') {
                    told?.durable(2)
                  }
                  return ended
                },
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              loseTail: () => {
                lost = true
              },
            }
          },
        }),
      (error) => {
        ok(error instanceof Error)
        ok(
          error.message.includes('lost step ask SAVE(k2) answered ok'),
          `expected Case 7 to report lost step ask SAVE(k2) answered ok, got: ${error.message}`,
        )
        return true
      },
    )
  }

  // Cases 1, 4 and 5: a write must return a finite commit matching store.committed() (R2-1)
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          return {
            store: {
              ...s.store,
              step: (run) => {
                const ended = s.store.step(run)
                return ended.kind === 'committed' ? { kind: 'committed', commit: 0 } : ended
              },
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => s.store.sync(),
          }
        },
      }),
    /store check "commit advances monotonically.*failed: store\.step\(\) returned commit 0 but store\.committed\(\) is 1/,
  )
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: false })
          return {
            store: {
              ...s.store,
              step: (run) => {
                const ended = s.store.step(run)
                return ended.kind === 'committed' ? { kind: 'committed', commit: Number.NaN } : ended
              },
            },
            put: s.store.put,
            get: s.store.get,
          }
        },
      }),
    /store check "commit advances monotonically.*failed: store\.step\(\) returned non-finite commit \(NaN\)/,
  )
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            return {
              store: {
                ...s.store,
                step: (run) => {
                  const ended = s.store.step(run)
                  if (c === 4 && ended.kind === 'committed') return { kind: 'committed', commit: 0 }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "with a watermark.*failed: .*store\.step\(\) returned commit 0 but store\.committed\(\) is 1/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  const ended = s.store.step(run)
                  steps += 1
                  if (c === 5 && steps >= 2 && ended.kind === 'committed') {
                    return { kind: 'committed', commit: Number.NaN }
                  }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              crash: () => 1,
            }
          },
        }),
      /store check "crash between commit and sync.*failed: prefix equivalence violated: store\.step\(\) returned non-finite commit \(NaN\)/,
    )
  }

  // finish(): non-finite committed() before sync() and during sync() (R2-2)
  {
    let syncCalls = 0
    await rejects(
      () =>
        checkStore({
          create: () => {
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  const ended = s.store.step(run)
                  steps += 1
                  return ended
                },
                committed: () => (steps >= 2 ? Number.NaN : s.store.committed()),
                watch: () => () => {},
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                syncCalls += 1
              },
            }
          },
        }),
      /non-finite store numbers before sync\(\)/,
    )
    equal(syncCalls, 0, 'NaN committed() before sync() failed before invoking sync()')
  }
  await rejects(
    () =>
      checkStore({
        create: () => {
          const { schedule } = manualSchedule()
          const s = sim(schedule, { watermark: true })
          let inSync = false
          return {
            store: {
              ...s.store,
              committed: () => (inSync ? Number.NaN : s.store.committed()),
              durable: () => 0,
              watch: () => () => {},
            },
            put: s.store.put,
            get: s.store.get,
            drain: schedule.drain,
            sync: () => {
              inSync = true
            },
          }
        },
      }),
    /non-finite store numbers during sync\(\)/,
  )

  // Case 3: every non-finite guard in checkRead, observedStore.durable, and watch.durable (R2-2)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: false })
            let reads = 0
            return {
              store: {
                ...s.store,
                durable: () => {
                  if (c !== 3) return s.store.durable()
                  reads += 1
                  // read 1 = initial maxDurable, read 2 = checkRead('after start') (watermark: false skips startup read)
                  return reads === 2 ? Number.NaN : s.store.durable()
                },
              },
              put: s.store.put,
              get: s.store.get,
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: non-finite store numbers \(after start\): durable=NaN/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: false })
            let started = false
            return {
              store: {
                ...s.store,
                step: (run) => {
                  const ended = s.store.step(run)
                  started = true
                  return ended
                },
                committed: () => (c === 3 && started ? Number.NaN : s.store.committed()),
              },
              put: s.store.put,
              get: s.store.get,
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: non-finite store numbers \(after start\): durable=0, committed=NaN/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let reads = 0
            return {
              store: {
                ...s.store,
                durable: () => {
                  if (c !== 3) return s.store.durable()
                  reads += 1
                  // read 1 = initial maxDurable (finite 0); read 2 = observedStore.durable() during openSystem()
                  return reads === 2 ? Number.NaN : s.store.durable()
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: store\.durable\(\) returned non-finite number \(NaN\)/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            let fired = false
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                s.store.sync()
                if (c === 3 && !fired) {
                  fired = true
                  told?.durable(Number.NaN)
                }
              },
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: watch durable\(NaN\) saw non-finite number/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let inWatch = false
            return {
              store: {
                ...s.store,
                committed: () => (inWatch ? Number.NaN : s.store.committed()),
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      if (c === 3) inWatch = true
                      try {
                        t.durable(upTo)
                      } finally {
                        inWatch = false
                      }
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: watch durable\(1\) saw non-finite number \(committed=NaN\)/,
    )
  }

  // Case 5: watch.durable(-Infinity) followed by finite watch.durable(1) preserves non-finite violation (R2-2)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              sync: () => s.store.sync(),
              drain: () => {
                schedule.drain()
                if (c === 5 && s.store.get('k2') !== undefined) {
                  told?.durable(Number.NEGATIVE_INFINITY)
                  told?.durable(1)
                }
              },
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /watch\.durable\(\) reported non-finite number before crash \(-Infinity\)/,
    )
  }

  // Case 5: store.committed() returning NaN on step 2 (where finish() is not called) is caught by checkedStep (R3-1)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  return s.store.step(run)
                },
                committed: () => (c === 5 && steps >= 3 ? Number.NaN : s.store.committed()),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /store\.step\(\) returned commit 2 but store\.committed\(\) is NaN/,
    )
  }

  // D-1: Case 3 surfaces recorded watch.durable(NaN) violation ahead of finish()'s generic sync settle error
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === 3 && tells === 3) {
                        t.durable(Number.NaN)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: watch durable\(NaN\) saw non-finite number/,
    )
  }

  // D-1: Case 4 surfaces recorded watch.durable(NaN) violation ahead of finish()'s generic sync settle error
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === 4 && tells === 1) {
                        t.durable(Number.NaN)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "with a watermark, nothing leaves ahead of durability and outputs match committed rows" failed: watch durable\(NaN\) saw non-finite number/,
    )
  }

  // D-1: Case 1 and Case 5 surface recorded step/watch violations ahead of finish()'s generic sync settle error
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  const ended = s.store.step(run)
                  if (c === 1 && steps === 2 && ended.kind === 'committed') return { kind: 'committed', commit: 99 }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "commit advances monotonically and committed\(\) only reads" failed: store\.step\(\) returned commit 99 but store\.committed\(\) is 1/,
    )
  }
  // D-1 R1-1: Case 1 GET step surfaces stepViolation ahead of finish()'s generic sync settle error
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  const ended = s.store.step(run)
                  if (c === 1 && steps === 3 && ended.kind === 'committed') return { kind: 'committed', commit: 99 }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      /store check "commit advances monotonically and committed\(\) only reads" failed: store\.step\(\) returned commit 99 but store\.committed\(\) is 1/,
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === 5 && tells === 1) {
                        t.durable(Number.NaN)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /store check "crash between commit and sync lets no unsynced output leave \(prefix equivalence\)" failed: watch\.durable\(\) reported non-finite number before crash \(NaN\)/,
    )
  }
  // D-1 R1-2: Case 5 step 1 SAVE(k1) surfaces stepViolations ahead of finish()'s generic sync settle error
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  const ended = s.store.step(run)
                  if (c === 5 && steps === 2 && ended.kind === 'committed') return { kind: 'committed', commit: 99 }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /store check "crash between commit and sync lets no unsynced output leave \(prefix equivalence\)" failed: store\.step\(\) returned commit 99 but store\.committed\(\) is 1/,
    )
  }
  // D-1 R1-3: finish() consults priorViolation before failing at MAX_SYNC_ROUNDS
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            let stalled = false
            let creep = 0
            return {
              store: {
                ...s.store,
                durable: () => (stalled ? 2 + creep : s.store.durable()),
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === 3 && tells === 3) {
                        stalled = true
                        creep = 0.0001
                        t.durable(Number.NaN)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                if (stalled) {
                  creep += 0.0001
                  return
                }
                s.store.sync()
              },
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: watch durable\(NaN\) saw non-finite number/,
    )
  }
  // D-1 R1-4: Case 4 and Case 5 reject non-finite Infinity/-Infinity tells (kills !Number.isFinite -> Number.isNaN)
  for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === 4 && tells === 1) {
                        t.durable(bad)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      new RegExp(
        `store check "with a watermark, nothing leaves ahead of durability and outputs match committed rows" failed: watch durable\\(${String(bad)}\\) saw non-finite number`,
      ),
    )
  }
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === 5 && tells === 1) {
                        t.durable(Number.NEGATIVE_INFINITY)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /store check "crash between commit and sync lets no unsynced output leave \(prefix equivalence\)" failed: watch\.durable\(\) reported non-finite number before crash \(-Infinity\)/,
    )
  }
  // D-1 R2-1: ungated watch.durable(NaN/-Infinity/Infinity) fails Case 1 with non-finite violation (not generic sync error)
  for (const bad of [Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    await rejects(
      () =>
        checkStore({
          create: () => {
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: () => t.durable(bad),
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
            }
          },
        }),
      new RegExp(
        `store check "commit advances monotonically and committed\\(\\) only reads" failed: watch durable\\(${String(bad)}\\) saw non-finite number`,
      ),
    )
  }
  // D-1 R2-1 & R2-2: Cases 2, 3, 6, 7 surface watch.durable(NaN) and bad store.step() commit ahead of finish()'s generic sync settle error
  for (const { targetCase, name, extra } of [
    {
      targetCase: 2,
      name: 'nested handler failure rolls back only that handler, keeping earlier handlers in the same step',
      extra: () => ({}),
    },
    {
      targetCase: 6,
      name: 'crash between two handlers of one step leaves neither handler’s rows nor outputs',
      extra: (s) => ({
        crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
      }),
    },
    {
      targetCase: 7,
      name: 'tail loss closes the system, writes no step on top of the lost commit, and lets nothing of the lost step leave',
      extra: (s) => ({
        loseTail: () => {
          s.store.loseTail()
        },
      }),
    },
  ]) {
    const nextWatchCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextWatchCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === targetCase && tells === 1) {
                        t.durable(Number.NaN)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              ...extra(s),
            }
          },
        }),
      new RegExp(`store check "${name}" failed: watch durable\\(NaN\\) saw non-finite number`),
    )
    const nextInfCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextInfCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let tells = 0
            return {
              store: {
                ...s.store,
                watch: (t) =>
                  s.store.watch({
                    durable: (upTo) => {
                      tells += 1
                      if (c === targetCase && tells === 1) {
                        t.durable(Number.POSITIVE_INFINITY)
                        return
                      }
                      t.durable(upTo)
                    },
                    lost: (d, why) => t.lost(d, why),
                  }),
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              ...extra(s),
            }
          },
        }),
      new RegExp(`store check "${name}" failed: watch durable\\(Infinity\\) saw non-finite number`),
    )
    const nextStepCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextStepCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  const ended = s.store.step(run)
                  if (c === targetCase && steps === 2 && ended.kind === 'committed') {
                    return { kind: 'committed', commit: 99 }
                  }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              ...extra(s),
            }
          },
        }),
      new RegExp(
        `store check "${name}" failed: store\\.step\\(\\) returned commit 99 but store\\.committed\\(\\) is 1`,
      ),
    )
  }
  for (const watermark of [true, false]) {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  const ended = s.store.step(run)
                  if (c === 3 && steps === 2 && ended.kind === 'committed') return { kind: 'committed', commit: 99 }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              ...(watermark ? { sync: () => s.store.sync() } : {}),
            }
          },
        }),
      /store check "what a store calls durable never goes back" failed: store\.step\(\) returned commit 99 but store\.committed\(\) is 1/,
    )
  }
  // D-1 R2-3: Case 5 SAVE(k1) silent-sync stall (no prior violations, maxToldDurable === undefined) reports finish()'s generic sync error
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            return {
              store: s.store,
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => {
                if (c === 5) return
                s.store.sync()
              },
              crash: () => s.store.crash().durable,
            }
          },
        }),
      /store check "crash between commit and sync lets no unsynced output leave \(prefix equivalence\)" failed: SAVE\(k1\) did not settle after sync\(\): by the time sync\(\) returns or resolves, what it flushed must have been told to watch\.durable/,
    )
  }
  // Row 16: a store that raises the watermark across an epoch on the number after tail loss fails Case 7
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let told
            return {
              store: {
                ...s.store,
                watch: (t) => {
                  told = t
                  return s.store.watch(t)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              loseTail: () => {
                if (c === 7) {
                  // Drop the unsynced tail, then raise the watermark to a later epoch's number (> commit2)
                  s.store.crash()
                  told?.durable(1_000_000)
                  return
                }
                s.store.loseTail()
              },
            }
          },
        }),
      (error) => {
        ok(error instanceof Error)
        ok(
          error.message.includes('watch durable(1000000) exceeded committed(1)') &&
            !error.message.includes('lost step ask SAVE(k2) answered ok') &&
            !error.message.includes('lost/post-loss output left'),
          `expected epoch-crossing watermark after tail loss to fail Case 7, got: ${error.message}`,
        )
        return true
      },
    )
  }
  // Row 16: checkStore wrappers (observeBasicStore & Cases 3/4/5) forward Store.sync(upTo) with `this === rawStore`
  {
    const seenSyncCases = new Set()
    const nextCase = caseCounter()
    const results = await checkStore({
      create: () => {
        const c = nextCase()
        const { schedule } = manualSchedule()
        const s = sim(schedule, { watermark: true })
        const rawStore = {
          watermark: true,
          step: (run) => s.store.step(run),
          committed: () => s.store.committed(),
          durable: () => s.store.durable(),
          watch: (t) => s.store.watch(t),
          sync(upTo) {
            equal(this, rawStore, `case ${c}: Store.sync called with this === rawStore`)
            equal(typeof upTo, 'number', `case ${c}: Store.sync called with numeric upTo`)
            seenSyncCases.add(c)
            return s.store.sync(upTo)
          },
        }
        return {
          store: rawStore,
          put: s.store.put,
          get: s.store.get,
          drain: schedule.drain,
          sync: () => s.store.sync(),
          crash: () => s.store.crash().durable,
          crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
          loseTail: () => s.store.loseTail(),
        }
      },
    })
    equal(
      results.every((r) => r.status === 'passed'),
      true,
    )
    // Case 1, Case 6, Case 7 use observeBasicStore; Cases 3, 4, 5 use their own wrappers
    for (const c of [1, 3, 4, 5, 6, 7]) {
      ok(seenSyncCases.has(c), `case ${c} forwarded Store.sync(upTo) to rawStore`)
    }
  }
  // Row 16: checkStore Case 7 surfaces post-SAVE(k1) store-contract violations (postObserved on SAVE(k2))
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  const ended = s.store.step(run)
                  // steps===1 is start, steps===2 is SAVE(k1), steps===3 is SAVE(k2)
                  if (c === 7 && steps === 3 && ended.kind === 'committed') return { kind: 'committed', commit: 99 }
                  return ended
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              loseTail: () => s.store.loseTail(),
            }
          },
        }),
      /store check "tail loss closes the system.*failed: store\.step\(\) returned commit 99 but store\.committed\(\) is 2/,
    )
  }
  // Row 16: checkStore Case 6 surfaces post-BASE store-contract violations (postObserved on MULTI step)
  {
    const nextCase = caseCounter()
    await rejects(
      () =>
        checkStore({
          create: () => {
            const c = nextCase()
            const { schedule } = manualSchedule()
            const s = sim(schedule, { watermark: true })
            let steps = 0
            return {
              store: {
                ...s.store,
                step: (run) => {
                  steps += 1
                  // steps===1 is start, steps===2 is BASE, steps===3 is MULTI (after crashBetweenHandlers)
                  if (c === 6 && steps === 3) {
                    // Roll back h1/h2 via crashBetweenHandlers, but return invalid non-finite commit instead of throwing
                    try {
                      s.store.step(run)
                    } catch {
                      // rolled back by sim
                    }
                    return { kind: 'committed', commit: Number.NaN }
                  }
                  return s.store.step(run)
                },
              },
              put: s.store.put,
              get: s.store.get,
              drain: schedule.drain,
              sync: () => s.store.sync(),
              crashBetweenHandlers: () => s.store.failNext({ kind: 'crash-between-handlers', after: 1 }),
            }
          },
        }),
      /store check "crash between two handlers.*failed: store\.step\(\) returned non-finite commit \(NaN\)/,
    )
  }
})

// holds: host.store-runs-step
test('checkStore judges a store by the one read of each result that its system takes', async () => {
  /** What the store gives back, each field of it saying what `says` makes of its value and of which read it is. */
  const reading = (ended, says) => {
    const given = {}
    for (const [field, value] of Object.entries(ended)) {
      let reads = 0
      Object.defineProperty(given, field, { get: () => says(field, value, ++reads), enumerable: true })
    }
    return given
  }
  const check = (watermark, says) =>
    checkStore({
      create: () => {
        const { schedule } = manualSchedule()
        const { store } = sim(schedule, { watermark })
        return {
          store: { ...store, step: (run) => reading(store.step(run), says) },
          put: store.put,
          get: store.get,
          drain: schedule.drain,
          sync: () => store.sync(),
          crash: () => store.crash().durable,
          crashBetweenHandlers: () => store.failNext({ kind: 'crash-between-handlers', after: 1 }),
          loseTail: () => store.loseTail(),
        }
      },
    })
  const first = (field, says) => (name, value, read) => (name === field && read === 1 ? says(value) : value)
  for (const watermark of [true, false]) {
    const plain = await check(watermark, (_field, value) => value)
    const once = await check(watermark, (field, value, read) => {
      if (read > 1) throw new Error(`${field} was read again`)
      return value
    })
    equal(once, plain, 'one whose results can be read once passes what it would if they were plain')
    equal(plain.filter((one) => one.status === 'passed').length, watermark ? 7 : 6)

    // Each is wrong on the first read alone, which is the one a system takes
    for (const [says, why] of [
      [first('kind', () => 'aborted'), /committed\(\) did not advance after a writing step/],
      [first('kind', () => void 0), /committed\(\) did not advance after a writing step/],
      [first('commit', (commit) => commit + 98), /store\.step\(\) returned commit \d+ but store\.committed\(\) is \d+/],
      [first('commit', () => Number.NaN), /store\.step\(\) returned non-finite commit \(NaN\)/],
    ]) {
      await rejects(() => check(watermark, says), why, `watermark ${watermark}: ${why}`)
    }
  }
})
