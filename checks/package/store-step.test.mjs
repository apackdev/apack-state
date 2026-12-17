// Row 1 (RFC §5.1): the store runs each whole step and ends committed, aborted, or unknown.
// Exercises Appendix A.1, A.2 (commit rows), A.10, and every trigger kind through `package/index.ts`
// on both SQLite and the simulated store.
//
//   node --test 'checks/package/store-step.test.mjs'
import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { CommitFailed, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { sim } from '../../sim/index.ts'
import { clock as realClock, sqliteStore } from '../real/sqlite-store.mjs'

const directSchedule = {
  later: (_lane, run) => run(),
  clock: { now: () => 0, after: () => () => {} },
}

/** Captures any unhandledRejection during `run` and fails if one fires. */
const noUnhandled = async (run) => {
  const rejected = []
  const onReject = (reason) => void rejected.push(reason)
  process.on('unhandledRejection', onReject)
  try {
    await run()
    await sleep(25)
  } finally {
    process.off('unhandledRejection', onReject)
  }
  equal(rejected, [], 'no unhandledRejection may reach the process')
}

/** Builds either a real SQLite store or a deterministic simulated store with a common fault hook. */
const makeStore = (t, backend) => {
  if (backend === 'sqlite') {
    const store = sqliteStore()
    t.after(() => store.close())
    return {
      store,
      clock: realClock,
      failNext: (mode, error) =>
        store.failNext(
          mode === 'aborted'
            ? { when: 'before', mode: 'aborted', error }
            : mode === 'unknown'
              ? { when: 'after', mode: 'unknown', error }
              : { when: 'after', mode: 'throw', error },
        ),
    }
  }
  const built = sim(directSchedule, { watermark: false })
  return {
    store: built.store,
    clock: manualClock(),
    failNext: (mode, error) =>
      built.store.failNext(
        mode === 'aborted'
          ? { kind: 'aborted', why: error }
          : mode === 'unknown'
            ? { kind: 'unknown', why: error }
            : { kind: 'throw', error },
      ),
  }
}

for (const backend of ['sqlite', 'sim']) {
  for (const mode of ['aborted', 'unknown', 'throw']) {
    const expectedKind = mode === 'aborted' ? 'aborted' : 'unknown'

    // holds: host.store-runs-step
    test(`${backend} (${mode}): Appendix A.2 awaited send rejects with CommitFailed, closes once, and refuses later sends`, async (t) => {
      const { store, clock, failNext } = makeStore(t, backend)
      const defects = []
      const closed = []
      const sys = system({ store, clock, onDefect: (d) => void defects.push(d) })
      t.after(() => sys.close())
      sys.onClose((why) => void closed.push(why))

      let ran = 0
      const s = sys.start(
        'c',
        state()({
          data: { n: 0 },
          on: {
            INC: (_e, { data }) => {
              ran += 1
              store.put('n', data.n + 1)
              return { data: { n: data.n + 1 } }
            },
          },
        }),
      )
      await sys.send(s, { type: 'INC' })
      equal(sys.read(s)?.data.n, 1)
      equal(ran, 1)

      const boom = new Error(`disk fail (${mode})`)
      failNext(mode, boom)
      await rejects(
        () => sys.send(s, { type: 'INC' }),
        (err) => {
          ok(err instanceof CommitFailed, 'error is CommitFailed')
          equal(err.kind, expectedKind)
          equal(err.cause, boom)
          return true
        },
      )
      equal(sys.closed(), true, 'system is closed')
      equal(sys.read(s)?.data.n, 1, 'configuration stays at before-step')
      equal(defects.length, 1, 'exactly one defect reported')
      ok(defects[0].message.includes(expectedKind), 'defect names failure kind')
      ok(defects[0].message.includes(boom.message), 'defect names store reason')
      equal(closed.length, 1, 'onClose called once')
      ok(closed[0].startsWith(`${expectedKind}: `), `onClose starts with "${expectedKind}: "`)

      // Later send is not taken
      const ranAfterFail = ran
      await sys.send(s, { type: 'INC' })
      equal(ran, ranAfterFail, 'no input taken after close')
    })

    // holds: host.store-runs-step
    test(`${backend} (${mode}): Appendix A.1 work settling commit failure ends open ask unconfirmed with no unhandledRejection`, async (t) => {
      await noUnhandled(async () => {
        const { store, clock, failNext } = makeStore(t, backend)
        const defects = []
        const closed = []
        const sys = system({ store, clock, onDefect: (d) => void defects.push(d) })
        t.after(() => sys.close())
        sys.onClose((why) => void closed.push(why))

        let release
        let incRan = 0
        const s = sys.start(
          's',
          state()({
            data: { n: 0 },
            on: { INC: (_e, { data }) => ((incRan += 1), { data: { n: data.n + 1 } }) },
            answers: (answer) => ({
              GET: answer({
                work: () =>
                  new Promise((resolve) => {
                    release = resolve
                  }),
                done: (outcome) => (outcome.ok ? outcome.value + 1 : 0),
              }),
            }),
          }),
        )
        const asked = sys.ask(s, 'GET')
        while (release === undefined) await sleep(5)

        const boom = new Error(`settling fail (${mode})`)
        failNext(mode, boom)
        release(41)

        const outcome = await asked
        equal(outcome.ok, false)
        equal(outcome.failure.kind, 'unconfirmed')
        equal(sys.closed(), true)
        equal(defects.length, 1)
        equal(closed.length, 1)
        ok(closed[0].startsWith(`${expectedKind}: `))

        await sys.send(s, { type: 'INC' })
        equal(incRan, 0, 'no input taken after close')
      })
    })

    // holds: host.store-runs-step
    test(`${backend} (${mode}): ask commit failure ends ask unconfirmed and leaves none pending`, async (t) => {
      const { store, clock, failNext } = makeStore(t, backend)
      const defects = []
      const closed = []
      const sys = system({ store, clock, onDefect: (d) => void defects.push(d) })
      t.after(() => sys.close())
      sys.onClose((why) => void closed.push(why))

      const s = sys.start(
        's',
        state()({
          data: { n: 0 },
          answers: {
            PING: (_a, { data }) => {
              store.put('ping', data.n + 1)
              return data.n + 1
            },
          },
        }),
      )
      await sys.settled()

      const boom = new Error(`ask fail (${mode})`)
      failNext(mode, boom)
      const outcome = await sys.ask(s, 'PING')
      equal(outcome.ok, false)
      equal(outcome.failure.kind, 'unconfirmed')
      equal(sys.closed(), true)
      equal(defects.length, 1)
      equal(closed.length, 1)
      ok(closed[0].startsWith(`${expectedKind}: `))
    })

    // holds: host.store-runs-step
    test(`${backend} (${mode}): start commit failure still returns handle, closes system, and handle reads undefined`, async (t) => {
      await noUnhandled(async () => {
        const { store, clock, failNext } = makeStore(t, backend)
        const defects = []
        const closed = []
        const sys = system({ store, clock, onDefect: (d) => void defects.push(d) })
        t.after(() => sys.close())
        sys.onClose((why) => void closed.push(why))

        const boom = new Error(`start fail (${mode})`)
        failNext(mode, boom)
        const h = sys.start('s', state()({ data: { n: 1 } }))
        equal(h.ref, 's')
        equal(sys.closed(), true)
        equal(sys.read(h), undefined)
        equal(defects.length, 1)
        equal(closed.length, 1)
        ok(closed[0].startsWith(`${expectedKind}: `))
      })
    })

    // holds: host.store-runs-step
    test(`${backend} (${mode}): timer, view, and peer triggers fail cleanly with no unhandledRejection`, async (t) => {
      // 1. Timer trigger
      await noUnhandled(async () => {
        const { store, failNext } = makeStore(t, backend)
        const clk = manualClock()
        const defects = []
        const closed = []
        const sys = system({ store, clock: clk, onDefect: (d) => void defects.push(d) })
        t.after(() => sys.close())
        sys.onClose((why) => void closed.push(why))

        const s = sys.start(
          't',
          state()({
            data: { fired: 0 },
            arms: { tick: { after: 10, expired: (_sc) => ({ data: { fired: 1 } }) } },
            on: { GO: (_e, { arm }) => void arm('tick') },
          }),
        )
        await sys.send(s, { type: 'GO' })
        failNext(mode, new Error(`timer fail (${mode})`))
        clk.advance(10)
        equal(sys.closed(), true)
        equal(sys.read(s)?.data.fired, 0)
        equal(defects.length, 1)
        ok(closed[0].startsWith(`${expectedKind}: `))
      })

      // 2. View trigger
      await noUnhandled(async () => {
        const { store, clock, failNext } = makeStore(t, backend)
        const defects = []
        const closed = []
        let pushRows
        const sys = system({
          store,
          clock,
          views: (_f, _v, _a, rows) => {
            pushRows = rows
            return () => {}
          },
          onDefect: (d) => void defects.push(d),
        })
        t.after(() => sys.close())
        sys.onClose((why) => void closed.push(why))

        const s = sys.start(
          'v',
          state()({
            data: { rows: [] },
            follows: {
              items: { feature: 'f', view: 'v', updated: (rows) => ({ data: { rows } }) },
            },
          }),
        )
        while (pushRows === undefined) await sleep(5)
        failNext(mode, new Error(`view fail (${mode})`))
        pushRows(['a'])
        equal(sys.closed(), true)
        equal(sys.read(s)?.data.rows, [])
        equal(defects.length, 1)
        ok(closed[0].startsWith(`${expectedKind}: `))
      })

      // 3. Peer trigger (port.tell)
      await noUnhandled(async () => {
        const { store, clock, failNext } = makeStore(t, backend)
        const defects = []
        const closed = []
        const sys = system({ store, clock, onDefect: (d) => void defects.push(d) })
        t.after(() => sys.close())
        sys.onClose((why) => void closed.push(why))

        const s = sys.start(
          'p',
          state()({
            data: { n: 0 },
            on: { PING: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
          }),
        )
        await sys.settled()
        failNext(mode, new Error(`peer fail (${mode})`))
        sys.port.tell('p', { type: 'PING' })
        equal(sys.closed(), true)
        equal(sys.read(s)?.data.n, 0)
        equal(defects.length, 1)
        ok(closed[0].startsWith(`${expectedKind}: `))
      })
    })
  }
}

// holds: host.store-runs-step
test('watermark store: failed commit uses host last-known durable (never calls store.durable()) and emits one defect', async (t) => {
  let commit = 0
  let failStep = false
  let durableCalls = 0
  const store = {
    watermark: true,
    step: (run) => {
      if (failStep) return { kind: 'aborted', why: new Error('conflict') }
      let ran = false
      run((u) => ((ran = true), u()))
      if (ran) commit += 1
      return { kind: 'committed', commit }
    },
    committed: () => commit,
    durable: () => {
      durableCalls += 1
      if (failStep) throw new Error('store.durable must not be called after failure')
      return 0
    },
    watch: () => () => {},
  }
  const defects = []
  const closed = []
  const sys = system({ store, clock: manualClock(), onDefect: (d) => void defects.push(d) })
  t.after(() => sys.close())
  sys.onClose((why) => void closed.push(why))

  const s = sys.start(
    's',
    state()({
      data: { n: 0 },
      answers: { A: () => 'a' },
      on: { B: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    }),
  )
  // Step 1 (ask A) commits and waits in the durability gate (durable === 0)
  const a1 = sys.ask(s, 'A')
  const durableCallsBefore = durableCalls

  failStep = true
  await rejects(
    () => sys.send(s, { type: 'B' }),
    (err) => err instanceof CommitFailed && err.kind === 'aborted',
  )
  equal(durableCalls, durableCallsBefore, 'store.durable() was not called on the failed store')
  const r1 = await a1
  equal(r1.ok, false)
  equal(r1.failure.kind, 'unconfirmed', 'held step dropped as unconfirmed, not lost')
  equal(defects.length, 1, 'exactly one defect — stop did not turn into a loss')
  equal(closed, ['aborted: conflict'])
})

// holds: host.store-runs-step
test('throws from store.committed(), store.durable(), and store.watch() are all treated as unknown', async (t) => {
  // 1. store.committed() throws
  {
    let calls = 0
    const defects = []
    const closed = []
    const store = {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => {
        if (++calls >= 2) throw new Error('committed read blew up')
        return 0
      },
      durable: () => 0,
      watch: () => () => {},
    }
    const sys = system({ store, clock: manualClock(), onDefect: (d) => void defects.push(d) })
    t.after(() => sys.close())
    sys.onClose((why) => void closed.push(why))
    const s = sys.start('s', state()({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } }))
    await rejects(
      () => sys.send(s, { type: 'INC' }),
      (err) => err instanceof CommitFailed && err.kind === 'unknown',
    )
    equal(sys.closed(), true)
    equal(defects.length, 1)
    ok(closed[0].startsWith('unknown: committed read blew up'))
  }

  // 2. store.durable() throws at init
  {
    const defects = []
    const closed = []
    const store = {
      watermark: true,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => {
        throw new Error('durable init blew up')
      },
      watch: () => () => {},
    }
    const sys = system({ store, clock: manualClock(), onDefect: (d) => void defects.push(d) })
    t.after(() => sys.close())
    sys.onClose((why) => void closed.push(why))
    equal(sys.closed(), true)
    equal(defects.length, 1)
    ok(closed[0].startsWith('unknown: durable init blew up'))
  }

  // 3. store.watch() throws at init
  {
    const defects = []
    const closed = []
    const store = {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => {
        throw new Error('watch blew up')
      },
    }
    const sys = system({ store, clock: manualClock(), onDefect: (d) => void defects.push(d) })
    t.after(() => sys.close())
    sys.onClose((why) => void closed.push(why))
    equal(sys.closed(), true)
    equal(defects.length, 1)
    ok(closed[0].startsWith('unknown: watch blew up'))
  }
})

// holds: package.transact-wraps-step
test('Appendix A.10: Options.transact wraps the whole step once, with each handler nested inside', async (t) => {
  const log = []
  const transact = (run) => {
    log.push('begin')
    try {
      return run()
    } finally {
      log.push('commit')
    }
  }
  const defects = []
  const sys = system({ volatile: transact, clock: manualClock(), onDefect: (d) => void defects.push(d) })
  t.after(() => sys.close())
  const s = sys.start(
    's',
    state()({
      data: { n: 0 },
      on: {
        EV: (_e, { data, raise }) => {
          log.push('EV')
          raise({ type: 'INNER' })
          return { data: { n: data.n + 1 } }
        },
      },
      internal: {
        INNER: (_e, { data }) => {
          log.push('INNER')
          return { data: { n: data.n + 1 } }
        },
      },
    }),
  )
  await sys.settled()
  log.length = 0
  await sys.send(s, { type: 'EV' })
  equal(log, ['begin', 'begin', 'EV', 'commit', 'begin', 'INNER', 'commit', 'commit'])
  equal(sys.read(s)?.data.n, 2)
  equal(defects, [])
})

// holds: package.transact-wraps-step
test('nested transact rolls back a throwing second handler while keeping the first handler’s rows', async (t) => {
  let rows = new Map()
  let depth = 0
  let outerCommits = 0
  const transact = (run) => {
    const snap = new Map(rows)
    depth += 1
    try {
      const gave = run()
      if (depth === 1) outerCommits += 1
      return gave
    } catch (error) {
      rows = snap
      throw error
    } finally {
      depth -= 1
    }
  }
  const defects = []
  const sys = system({ volatile: transact, clock: manualClock(), onDefect: (d) => void defects.push(d) })
  t.after(() => sys.close())
  const s = sys.start(
    's',
    state()({
      data: { a: 0, b: 0 },
      on: {
        GO: (_e, { raise }) => {
          rows.set('a', 1)
          raise({ type: 'FAIL' })
          return { data: { a: 1 } }
        },
      },
      internal: {
        FAIL: () => {
          rows.set('b', 99)
          throw new Error('second handler failed')
        },
      },
    }),
  )
  await sys.settled()
  const beforeOuter = outerCommits
  await sys.send(s, { type: 'GO' })
  equal(outerCommits - beforeOuter, 1, 'one outer transaction for the whole step')
  equal(sys.read(s)?.data, { a: 1, b: 0 }, 'first handler kept, second rolled back')
  equal(rows.get('a'), 1, 'first handler row kept in store')
  equal(rows.get('b'), undefined, 'second handler row rolled back in store')
  equal(defects.length, 1)
})

// holds: package.transact-wraps-step
test('nested transact whose rollback throws does not commit the outer unit and ends the step unknown', async (t) => {
  const rollbackErr = new Error('savepoint rollback failed')
  let failNextNestedRollback = false
  let depth = 0
  let outerCommits = 0
  let outerAborts = 0
  let rows = new Map()
  const transact = (run) => {
    const snap = new Map(rows)
    depth += 1
    try {
      const gave = run()
      if (depth === 1) outerCommits += 1
      return gave
    } catch (error) {
      if (depth > 1 && failNextNestedRollback) {
        failNextNestedRollback = false
        // Rows from the failed handler remain in the live store because undo failed
        throw rollbackErr
      }
      if (depth === 1) outerAborts += 1
      rows = snap
      throw error
    } finally {
      depth -= 1
    }
  }
  const defects = []
  const closed = []
  const sys = system({ volatile: transact, clock: manualClock(), onDefect: (d) => void defects.push(d) })
  t.after(() => sys.close())
  sys.onClose((why) => void closed.push(why))

  let afterTaintRan = 0
  const s = sys.start(
    's',
    state()({
      data: { a: 0, after: 0 },
      on: {
        GO: (_e, { raise }) => {
          rows.set('a', 1)
          raise({ type: 'FAIL' })
          raise({ type: 'AFTER' })
          return { data: { a: 1 } }
        },
      },
      internal: {
        FAIL: () => {
          rows.set('leaked', 99)
          throw new Error('handler failed')
        },
        AFTER: () => {
          afterTaintRan += 1
          return { data: { after: 1 } }
        },
      },
    }),
  )
  await sys.settled()
  const commitsBefore = outerCommits
  failNextNestedRollback = true

  await rejects(
    () => sys.send(s, { type: 'GO' }),
    (err) => {
      ok(err instanceof CommitFailed, 'send rejects with CommitFailed')
      equal(err.kind, 'unknown', 'step ends unknown, never as a clean handler refusal')
      equal(err.cause, rollbackErr, 'cause is the rollback error')
      return true
    },
  )
  equal(outerCommits, commitsBefore, 'outer transact must NOT commit when nested rollback throws')
  equal(outerAborts, 1, 'outer transact is aborted')
  equal(afterTaintRan, 0, 'no later handler in the same step runs on the tainted transaction')
  equal(sys.closed(), true, 'system closes')
  equal(sys.read(s)?.data, { a: 0, after: 0 }, 'configuration stays at before-step')
  equal(defects.length, 1, 'exactly one defect reported for the unknown step')
  ok(defects[0].message.includes('unknown'))
  ok(defects[0].message.includes('savepoint rollback failed'))
  equal(closed.length, 1)
  ok(closed[0].startsWith('unknown: '))
})
