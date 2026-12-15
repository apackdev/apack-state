// Row 16 package-level tests: host-asked sync, sync counts, two-tier time & count bounds, StepEnded 'lost',
// epoch tail loss, reader behind sync, closing with held launch/release/abort, and the four-way combined scenario
// (hold + work + held save under durable / lost / reject / close).
import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { answered, CommitFailed, prepared, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { sim } from '../../sim/index.ts'

const makeManualSim = (options = {}) => {
  const queued = []
  const clock = manualClock()
  const schedule = {
    later: (_lane, run) => void queued.push(run),
    clock: {
      now: clock.now,
      after: (ms, run) => {
        if (ms === 0) {
          let cancelled = false
          queued.push(() => {
            if (!cancelled) run()
          })
          return () => {
            cancelled = true
          }
        }
        return clock.after(ms, run)
      },
    },
  }
  const s = sim(schedule, { watermark: true, ...options })
  const flushQueued = () => {
    while (queued.length > 0) queued.shift()()
  }
  return { s, clock, queued, flushQueued }
}

// holds: gate.host-asks-sync
test('package system: host-asked sync counts, commitBeside read, method this-binding, and upTo-only confirmation', async (t) => {
  const { s, clock, flushQueued } = makeManualSim()
  let seenThis
  const wrapped = {
    watermark: true,
    step: (run) => s.store.step(run),
    committed: () => s.store.committed(),
    durable: () => s.store.durable(),
    watch: (told) => s.store.watch(told),
    sync(upTo) {
      seenThis = this
      return s.store.sync(upTo)
    },
  }
  const sys = system({ store: wrapped, clock })
  t.after(() => sys.close())

  const def = state()({
    data: { n: 0 },
    on: {
      PUT: (_e, { data }) => {
        s.store.put(`k${data.n + 1}`, data.n + 1)
        return { data: { n: data.n + 1 } }
      },
    },
    answers: (answer) => ({
      GET: answer((_a, { data }) => data.n),
    }),
  })
  const h = sys.start('s', def)
  equal(s.store.syncCount(), 0, 'start with no write asks 0 syncs')

  // Durable read = 0 syncs
  equal(await sys.ask(h, 'GET').outcome, { ok: true, value: 0 })
  equal(s.store.syncCount(), 0, 'read on durable commit asks 0 syncs')

  // External write beside the system -> read asks 1 sync for that external commit (and commitBeside stays unsynced until sync)
  const extSeq = s.store.commitBeside('pack-row', 'v1')
  equal(extSeq, 1)
  equal(s.store.durableCount(), 0, 'commitBeside on watermark store is not durable before sync')
  equal(s.store.durableGet('pack-row'), undefined, 'commitBeside row is not in durableGet before sync')
  const readExt = sys.ask(h, 'GET')
  equal(s.store.syncCount(), 1, 'read on unsynced commitBeside asks 1 sync')
  equal(seenThis, wrapped, 'Store.sync is invoked as a method with this === store')
  const targetsSnap = s.store.syncTargets()
  equal(targetsSnap, [1])
  flushQueued()
  equal(await readExt.outcome, { ok: true, value: 0 })
  equal(s.store.syncCount(), 1)

  // N steps arriving during one sync = at most 2 syncs; sync 1 confirms only upTo asked for (commit 2)
  const p1 = sys.send(h, { type: 'PUT' }) // commit 2 -> asks sync(2)
  const p2 = sys.send(h, { type: 'PUT' }) // commit 3 during sync(2)
  const p3 = sys.send(h, { type: 'PUT' }) // commit 4 during sync(2)
  equal(s.store.syncCount(), 2, 'only one sync in flight during commits 3 and 4')
  equal(s.store.syncTargets(), [1, 2])
  equal(targetsSnap, [1], 'syncTargets() returns a defensive snapshot copy unaffected by later syncs')
  // Run ONLY the first queued sync (sync(2)): must advance durable only to 2, not 4!
  const firstSync = s.store.syncCount()
  equal(firstSync, 2)
  flushQueued()
  await Promise.all([p1, p2, p3])
  equal(s.store.syncCount(), 3, 'second sync asked for commit 4 after sync(2) answered')
  equal(s.store.syncTargets(), [1, 2, 4])
  equal(sys.read(h)?.data.n, 3)

  // Calling sim().store.sync(upTo) with upTo > commit clamps durable to commit (never exceeds committed)
  s.store.sync(999)
  flushQueued()
  equal(s.store.durableCount(), 4, 'sim store clamps sync(999) to committed 4')
})

// holds: gate.sync-bounds
test('package system: default bounds (1000ms / 30000ms / 1024 held), soft recovery, hard stop, sync throw/reject, and stop() soft timeout', async (t) => {
  // 1. Default soft/hard time bounds (1000 ms / 30000 ms) and late recovery
  {
    const { s, clock } = makeManualSim({ syncAnswer: { kind: 'late', afterMs: 2_000 } })
    const defects = []
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({ GET: answer((_a, { data }) => data.n) }),
      }),
    )
    const p1 = sys.send(h, { type: 'PUT' })
    clock.advance(999)
    equal(defects.length, 0, 'no soft defect at 999 ms')
    clock.advance(1)
    equal(defects.length, 1, 'default soft time bound fires at 1000 ms')
    ok(defects[0].includes('1000 ms'))
    const refused = await sys.ask(h, 'GET').outcome
    equal(refused.ok, false)
    equal(refused.failure.kind, 'unavailable')
    ok(refused.failure.message.includes('1000 ms'))
    // Late sync completes at 2000 ms -> ordinary success
    clock.advance(1_000)
    await p1
    equal(sys.closed(), false)
    equal(await sys.ask(h, 'GET').outcome, { ok: true, value: 1 })
  }

  // 2. Default soft held-step bound (1024) refuses outside asks and resumes when drained below 1024
  {
    const { s, clock } = makeManualSim({ syncAnswer: { kind: 'never' } })
    const defects = []
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({ GET: answer((_a, { data }) => data.n) }),
      }),
    )
    for (let i = 0; i < 1_023; i++) void sys.send(h, { type: 'PUT' })
    equal(defects.length, 0, '1023 held steps stays below default softHeld 1024')
    void sys.send(h, { type: 'PUT' })
    equal(defects.length, 1, '1024th held step trips default softHeld bound')
    ok(defects[0].includes('1024 held steps'))
    const refused = await sys.ask(h, 'GET').outcome
    equal(refused.ok, false)
    equal(refused.failure.kind, 'unavailable')
    ok(refused.failure.message.includes('1024 held steps'))
    // Syncing clears held steps below softHeld -> asks resume
    s.store.sync()
    equal(await sys.ask(h, 'GET').outcome, { ok: true, value: 1_024 })
  }

  // 2b. Default hardHeld bound (16,384): stays open at 16,383 held steps and closes as stop (unconfirmed) at 16,384
  {
    const { s, clock } = makeManualSim({ syncAnswer: { kind: 'never' } })
    const defects = []
    const closed = []
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({
          SAVE: answer(
            (_a, { data }) => (s.store.put('k', data.n + 1), answered(data.n + 1, { data: { n: data.n + 1 } })),
          ),
        }),
      }),
    )
    const heldAsk = sys.ask(h, 'SAVE')
    for (let i = 1; i < 16_383; i++) void sys.send(h, { type: 'PUT' })
    equal(sys.closed(), false, '16383 held steps stays below default hardHeld 16384')
    equal(defects.length, 1, 'only default softHeld 1024 defect raised so far')
    void sys.send(h, { type: 'PUT' })
    ok(sys.closed(), '16384th held step trips default hardHeld 16384')
    const out = await heldAsk.outcome
    equal(out.ok, false)
    equal(out.failure.kind, 'unconfirmed', 'default hardHeld closes as stop (unconfirmed), never loss')
    equal(defects.length, 2)
    ok(defects[1].includes('16384 held steps'))
    ok(!closed[0].startsWith('lost: '))
  }

  // 3. softMs === hardMs closes immediately at softMs as stop; hardHeld closes as stop (never loss) with asks unconfirmed
  {
    const { s, clock } = makeManualSim({ syncAnswer: { kind: 'never' } })
    const defects = []
    const closed = []
    const sys = system({
      store: s.store,
      clock,
      sync: { softMs: 250, hardMs: 250 },
      onDefect: (d) => void defects.push(d.message),
    })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({
          SAVE: answer(
            (_a, { data }) => (s.store.put('k', data.n + 1), answered(data.n + 1, { data: { n: data.n + 1 } })),
          ),
        }),
      }),
    )
    const heldAsk = sys.ask(h, 'SAVE')
    clock.advance(250)
    ok(sys.closed(), 'softMs === hardMs closes gate at 250 ms')
    const out = await heldAsk.outcome
    equal(out.ok, false)
    equal(out.failure.kind, 'unconfirmed', 'hardMs closes as stop, not loss')
    equal(defects.length, 1)
    ok(defects[0].includes('250 ms'))
    equal(closed.length, 1)
    ok(!closed[0].startsWith('lost:'), 'hardMs close is a stop, not a loss')
  }
  {
    const { s, clock } = makeManualSim({ syncAnswer: { kind: 'never' } })
    const defects = []
    const closed = []
    const sys = system({
      store: s.store,
      clock,
      sync: { softHeld: 2, hardHeld: 4 },
      onDefect: (d) => void defects.push(d.message),
    })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({
          SAVE: answer(
            (_a, { data }) => (s.store.put('k', data.n + 1), answered(data.n + 1, { data: { n: data.n + 1 } })),
          ),
        }),
      }),
    )
    const heldAsk = sys.ask(h, 'SAVE')
    void sys.send(h, { type: 'PUT' })
    equal(defects.length, 1, 'softHeld 2 raises 1 defect')
    equal(sys.closed(), false)
    void sys.send(h, { type: 'PUT' })
    equal(sys.closed(), false)
    void sys.send(h, { type: 'PUT' })
    ok(sys.closed(), '4th held step trips hardHeld 4')
    const out = await heldAsk.outcome
    equal(out.ok, false)
    equal(out.failure.kind, 'unconfirmed', 'hardHeld closes as stop (unconfirmed), never loss')
    equal(closed.length, 1)
    ok(!closed[0].startsWith('lost:'), 'hardHeld close is a stop, not a loss')
    ok(closed[0].includes('4 held steps'))
    equal(defects.length, 2, 'softHeld + hardHeld each raise one defect')
  }

  // 4. stop() after softTimeTripped already fired closes immediately without waiting for hardMs, with no extra defect
  {
    const { s, clock } = makeManualSim({ syncAnswer: { kind: 'never' } })
    const defects = []
    const closed = []
    const sys = system({
      store: s.store,
      clock,
      sync: { softMs: 500, hardMs: 30_000 },
      onDefect: (d) => void defects.push(d.message),
    })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', 1), { data: { n: data.n + 1 } }) },
      }),
    )
    void sys.send(h, { type: 'PUT' })
    clock.advance(500)
    equal(sys.closed(), false)
    equal(defects.length, 1, 'prior soft time raised 1 defect')
    await sys.stop()
    ok(sys.closed(), 'stop() after soft time already tripped closes immediately without waiting 29.5s')
    equal(defects.length, 1, 'stop() after softTimeTripped raises no extra defect')
    equal(closed.length, 1)
    ok(
      !closed[0].startsWith('lost: ') && closed[0].includes('500 ms'),
      `stop() after softTimeTripped reports stop timeout reason (got "${closed[0]}")`,
    )
  }

  // 5. Open system with healthy syncs: stop() waits for slow work/release beyond softMs (never cuts off healthy work)
  {
    const { s, clock, flushQueued } = makeManualSim()
    let finishRelease
    const released = []
    const sys = system({
      store: s.store,
      clock,
      sync: { softMs: 200, hardMs: 30_000 },
      onDefect: () => {},
    })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: {},
        holds: (hold) => ({
          res: hold({
            acquire: () => 'r',
            release: () =>
              new Promise((resolve) => {
                finishRelease = () => {
                  released.push('done')
                  resolve()
                }
              }),
          }),
        }),
      }),
    )
    await sys.settled()
    ok(h !== undefined)
    let stopResolved = false
    const stopP = sys.stop().then(() => {
      stopResolved = true
    })
    flushQueued()
    await Promise.resolve()
    // Advance past softMs (200 ms) while release is still open and NO sync is pending: stop() stays open!
    clock.advance(500)
    await Promise.resolve()
    equal(sys.closed(), false, 'healthy stop() does not close gate while waiting on slow release')
    equal(stopResolved, false, 'slow release holds open-system stop() open beyond softMs')
    finishRelease()
    await Promise.resolve()
    flushQueued()
    await stopP
    equal(stopResolved, true)
    equal(released, ['done'])
  }

  // 6. Late cancelled sync timer (lateTimers: true) is a safe no-op after sync succeeds
  {
    const { s, clock, flushQueued } = makeManualSim({ lateTimers: true })
    const defects = []
    const sys = system({
      store: s.store,
      clock,
      sync: { softMs: 100, hardMs: 500 },
      onDefect: (d) => void defects.push(d.message),
    })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', 1), { data: { n: data.n + 1 } }) },
      }),
    )
    const p = sys.send(h, { type: 'PUT' })
    flushQueued()
    await p
    // Cancelled soft/hard sync timers fire late: must raise 0 defects and never close
    clock.advance(1_000)
    equal(defects, [], 'late cancelled sync timers raise zero defects')
    equal(sys.closed(), false, 'late cancelled sync timers do not close host')
  }
})

// holds: host.step-ended-lost
test('package system: sim() tail loss in new epoch ends next step lost (CommitFailed lost, asks lost, onClose lost:), while clean epoch bump goes on', async (t) => {
  // 1. Unsynced tail lost -> next step returns { kind: 'lost', durable, why }
  {
    const { s, clock, flushQueued } = makeManualSim()
    const defects = []
    const closed = []
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({
          SAVE: answer((args, { data }) => {
            s.store.put(args.key, args.value)
            return answered(args.key, { data: { n: data.n + 1 } })
          }),
        }),
      }),
    )
    const a1 = sys.ask(h, 'SAVE', { key: 'k1', value: 'v1' })
    flushQueued()
    equal(await a1.outcome, { ok: true, value: 'k1' })
    equal(s.store.epoch(), 0)

    const a2 = sys.ask(h, 'SAVE', { key: 'k2', value: 'v2' })
    s.store.loseTail('recovery dropped k2')
    equal(s.store.epoch(), 1, 'loseTail advanced epoch')
    equal(s.store.committed(), 1, 'loseTail resets committed() back to durable')
    equal(s.store.get('k1'), 'v1', 'loseTail kept durable row k1')
    equal(s.store.get('k2'), undefined, 'loseTail discarded unsynced row k2')

    await rejects(
      () => sys.send(h, { type: 'PUT' }),
      (err) =>
        err instanceof CommitFailed &&
        err.kind === 'lost' &&
        err.cause === 'recovery dropped k2' &&
        err.message.includes('recovery dropped k2'),
    )
    ok(sys.closed())
    const out2 = await a2.outcome
    equal(out2.ok, false)
    equal(out2.failure.kind, 'lost')
    equal(defects.length, 1, 'only the loss defect is raised')
    ok(defects[0].includes('the store lost what was committed after 1'))
    ok(!defects[0].includes('step event commit'))
    equal(closed.length, 1)
    ok(closed[0].startsWith('lost: '), `onClose begins with "lost: " (got "${closed[0]}")`)
    ok(closed[0].includes('recovery dropped k2'), `onClose includes store loss reason (got "${closed[0]}")`)
    equal(s.store.get('k3'), undefined, 'nothing written on top of lost tail')
  }

  // 1c. syncAnswer: { kind: 'lost' } in flight + loseTail() before callback runs still notifies watch.lost via notifyTailLost
  {
    const { s, clock, flushQueued } = makeManualSim({ syncAnswer: { kind: 'lost', why: 'sync lost' } })
    const defects = []
    const closed = []
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
      }),
    )
    const p = sys.send(h, { type: 'PUT' })
    s.store.loseTail('tail lost before sync callback ran')
    equal(sys.closed(), false)
    flushQueued()
    await p
    ok(sys.closed(), 'in-flight lost sync callback still calls notifyTailLost after loseTail()')
    equal(defects.length, 1)
    ok(defects[0].includes('tail lost before sync callback ran'))
    equal(closed.length, 1)
    ok(closed[0].startsWith('lost: ') && closed[0].includes('tail lost before sync callback ran'))
    // Subsequent step() on lost store returns { kind: 'lost' } directly
    equal(s.store.step(() => {}).kind, 'lost')
  }

  // 1d. sim() guards: commitBeside snapshot isolation across crash, post-loss sync/flush/duplicate-lost, and crash before lost callback
  {
    // commitBeside snapshots rows at commit time so sync(1) + crash() never leaks unsynced commit 2
    const { s, flushQueued } = makeManualSim()
    const c1 = s.store.commitBeside('ext', 1)
    equal(c1, 1)
    s.store.step((unit) => unit(() => s.store.put('later', 2)))
    s.store.sync(1)
    flushQueued()
    s.store.crash()
    equal(s.store.durableGet('ext'), 1, 'commitBeside row survives sync(1) + crash()')
    equal(s.store.durableGet('later'), undefined, 'commit 2 does not leak into commitBeside snapshot')
  }
  {
    // After syncAnswer: { kind: 'lost' } fires (lost = true without tailLost), subsequent sync(), flush(), and second sync(upTo) are no-ops
    const { s, flushQueued } = makeManualSim({ syncAnswer: { kind: 'lost', why: 'lost once' } })
    let lostCalls = 0
    s.store.watch({
      durable: () => {},
      lost: () => {
        lostCalls += 1
      },
    })
    s.store.step((unit) => unit(() => s.store.put('a', 1))) // commit 1
    s.store.sync(1)
    flushQueued()
    equal(lostCalls, 1)
    equal(s.store.durableCount(), 0)
    // Calling sync(), flush(), and a second sync(1) after loss must neither advance durable nor re-notify watch.lost
    s.store.sync()
    s.store.flush()
    equal(s.store.durableCount(), 0, 'post-loss sync() and flush() do not advance durable')
    equal(s.store.durableGet('a'), undefined, 'post-loss flush() does not promote lost rows')
    s.store.sync(1)
    flushQueued()
    equal(lostCalls, 1, 'second lost sync callback does not re-notify watch.lost')
    // Calling loseTail() after an earlier non-loseTail loss is a no-op (does not overwrite lostWhy or re-notify)
    s.store.loseTail('second loss')
    s.store.sync()
    equal(lostCalls, 1, 'loseTail() after prior loss does not trigger a second watch.lost')
    equal(
      s.store.step(() => {}),
      { kind: 'lost', durable: 0, why: 'lost once' },
    )
  }
  {
    // No-arg harness sync() flushes synchronously without incrementing host-asked syncCount()
    const { s } = makeManualSim()
    s.store.step((unit) => unit(() => s.store.put('h', 1)))
    s.store.sync()
    equal(s.store.durableCount(), 1)
    equal(s.store.syncCount(), 0, 'no-arg harness sync() does not increment host-asked syncCount()')
  }
  {
    // watermark: false store never emits watch.lost even under syncAnswer: { kind: 'lost' }
    const { s, flushQueued } = makeManualSim({ watermark: false, syncAnswer: { kind: 'lost', why: 'boom' } })
    let lostCalls = 0
    s.store.watch({
      durable: () => {},
      lost: () => {
        lostCalls += 1
      },
    })
    s.store.sync(1)
    flushQueued()
    equal(lostCalls, 0, 'watermark: false store does not emit watch.lost')
  }
  {
    // Clean-epoch loseTail() (commit <= durable) discards uncommitted put() rows and clears dirty flag
    const { s } = makeManualSim()
    s.store.put('uncommitted', 42)
    s.store.loseTail()
    equal(s.store.get('uncommitted'), undefined, 'clean-epoch loseTail() discards uncommitted put() rows')
    equal(
      s.store.step(() => {}),
      { kind: 'committed', commit: 0 },
      'clean-epoch loseTail() clears dirty flag',
    )
  }
  {
    // Durable-on-return commitBeside marks row durable immediately and survives crash()
    const { s } = makeManualSim({ watermark: false, syncsLater: false })
    equal(s.store.commitBeside('ext', 1), 1)
    equal(s.store.durableCount(), 1)
    equal(s.store.durableGet('ext'), 1)
    s.store.crash()
    equal(s.store.durableGet('ext'), 1, 'durable-on-return commitBeside survives crash()')
  }
  {
    // Clean epoch rollover numbers both commitBeside and throw-after step commits in epoch 1 (>= 1_000_001)
    const { s: sBeside } = makeManualSim()
    sBeside.store.loseTail()
    ok(sBeside.store.commitBeside('ext', 1) >= 1_000_001, 'commitBeside after clean epoch rollover uses new epoch')

    const { s: sThrow } = makeManualSim()
    sThrow.store.loseTail()
    sThrow.store.failNext({ kind: 'throw', when: 'after', error: new Error('throw after commit') })
    let threw = false
    try {
      sThrow.store.step((unit) => unit(() => sThrow.store.put('k', 1)))
    } catch {
      threw = true
    }
    ok(threw)
    ok(sThrow.store.committed() >= 1_000_001, 'throw-after step after clean epoch rollover uses new epoch')
  }
  {
    // notifyTailLost respects watermark: false (never notifies watch.lost on a non-watermark store with syncsLater: true)
    const { s } = makeManualSim({ watermark: false, syncsLater: true })
    let lostCalls = 0
    s.store.watch({
      durable: () => {},
      lost: () => {
        lostCalls += 1
      },
    })
    s.store.step((unit) => unit(() => s.store.put('k', 1)))
    s.store.loseTail('tail lost')
    s.store.sync()
    equal(lostCalls, 0, 'notifyTailLost does not fire watch.lost when watermark is false')
  }
  {
    // syncAnswer: { kind: 'lost' } without explicit `why` uses the default non-empty reason
    const { s, flushQueued } = makeManualSim({ syncAnswer: { kind: 'lost' } })
    const reasons = []
    s.store.watch({
      durable: () => {},
      lost: (_d, why) => void reasons.push(why),
    })
    s.store.step((unit) => unit(() => s.store.put('k', 1)))
    s.store.sync(1)
    flushQueued()
    equal(reasons, ['the store lost uncommitted rows'])
  }
  {
    // syncAnswer: { kind: 'throw' } and { kind: 'reject' } without explicit `error` use default Error instances
    const { s: sThrow } = makeManualSim({ syncAnswer: { kind: 'throw' } })
    let caught
    try {
      sThrow.store.sync(1)
    } catch (err) {
      caught = err
    }
    ok(caught instanceof Error && caught.message === 'simulated sync throw')

    const { s: sReject } = makeManualSim({ syncAnswer: { kind: 'reject' } })
    await rejects(
      () => sReject.store.sync(1),
      (err) => err instanceof Error && err.message === 'simulated sync rejection',
    )
  }
  {
    // Crashing before a queued syncAnswer: { kind: 'lost' } callback runs suppresses watch.lost
    const { s, flushQueued } = makeManualSim({ syncAnswer: { kind: 'lost', why: 'lost after crash' } })
    let lostCalls = 0
    s.store.watch({
      durable: () => {},
      lost: () => {
        lostCalls += 1
      },
    })
    s.store.step((unit) => unit(() => s.store.put('a', 1)))
    s.store.sync(1)
    s.store.crash()
    flushQueued()
    equal(lostCalls, 0, 'queued lost sync callback does not fire watch.lost after crash()')
  }

  // 1b. In-flight sync resolving after loseTail (with no step 3) notifies watch.lost once and closes the host as lost
  {
    const { s, clock, flushQueued } = makeManualSim()
    const defects = []
    const closed = []
    let lostCalls = 0
    const wrapped = {
      ...s.store,
      watch: (told) =>
        s.store.watch({
          durable: (upTo) => told.durable(upTo),
          lost: (durable, why) => {
            lostCalls += 1
            told.lost(durable, why)
          },
        }),
    }
    const sys = system({ store: wrapped, clock, onDefect: (d) => void defects.push(d.message) })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: (answer) => ({
          SAVE: answer((args, { data }) => {
            s.store.put(args.key, args.value)
            return answered(args.key, { data: { n: data.n + 1 } })
          }),
        }),
      }),
    )
    const a1 = sys.ask(h, 'SAVE', { key: 'k1', value: 'v1' })
    flushQueued()
    equal(await a1.outcome, { ok: true, value: 'k1' })

    const a2 = sys.ask(h, 'SAVE', { key: 'k2', value: 'v2' })
    // Lose tail while store.sync(2) is in flight, then let the in-flight sync complete without issuing a step 3
    s.store.loseTail('dropped commit 2')
    equal(sys.closed(), false, 'loseTail alone has not yet notified watcher')
    equal(lostCalls, 0)
    flushQueued()
    ok(sys.closed(), 'in-flight sync resolving after loseTail notifies watch.lost and closes host')
    equal(lostCalls, 1, 'watch.lost delivered once')
    const out2 = await a2.outcome
    equal(out2.ok, false)
    equal(out2.failure.kind, 'lost')
    equal(defects.length, 1)
    ok(defects[0].includes('dropped commit 2'))
    equal(closed.length, 1)
    ok(closed[0].startsWith('lost: '))
    // A second sync call after tail loss has already been notified does not call watch.lost a second time
    s.store.sync()
    equal(lostCalls, 1, 'notifyTailLost calls watch.lost strictly once')
    equal(defects.length, 1)
  }

  // 2. Clean recovery with nothing unsynced (commit === durable): epoch advances and next step goes on cleanly
  {
    const { s, clock, flushQueued } = makeManualSim()
    const defects = []
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
      }),
    )
    const p1 = sys.send(h, { type: 'PUT' })
    flushQueued()
    await p1
    equal(s.store.durableCount(), 1)
    // Nothing unsynced -> recovery begins epoch 1 without losing anything
    s.store.loseTail('clean epoch rollover')
    equal(s.store.epoch(), 1)
    const p2 = sys.send(h, { type: 'PUT' })
    ok(s.store.count() >= 1_000_001, `new epoch commit number (${s.store.count()}) is in epoch 1`)
    flushQueued()
    await p2
    equal(sys.closed(), false)
    equal(defects, [])
    equal(sys.read(h)?.data.n, 2)
    equal(s.store.durableGet('k2'), 2)
  }
})

// holds: gate.host-asks-sync
// holds: host.step-ended-lost
// holds: gate.prefix-equivalence
test('Row 16 combined scenario: hold acquired + work running + held save under durable, lost, reject, and close + late sync', async (t) => {
  for (const branch of ['durable', 'lost', 'reject', 'close']) {
    const { s, clock, flushQueued } = makeManualSim()
    const defects = []
    const closed = []
    let releaseCalls = 0
    let workDoneRan = 0
    let workAborted = false
    let finishWork
    const sys = system({ store: s.store, clock, onDefect: (d) => void defects.push(d.message) })
    sys.onClose((why) => void closed.push(why))
    t.after(() => sys.close())

    const def = state()({
      data: { saved: 0, workResult: '' },
      holds: (hold) => ({
        conn: hold({
          acquire: () => 'conn-1',
          release: () => {
            releaseCalls += 1
          },
        }),
      }),
      answers: (answer) => ({
        WORK: answer({
          prepare: () => prepared('go'),
          work: (_input, { signal }) =>
            new Promise((resolve) => {
              signal.addEventListener('abort', () => {
                workAborted = true
              })
              finishWork = () => resolve('work-finished')
            }),
          done: (outcome, { data }) => {
            workDoneRan += 1
            return answered(outcome.ok ? outcome.value : 'failed', {
              data: { ...data, workResult: outcome.ok ? outcome.value : 'failed' },
            })
          },
        }),
        SAVE: answer((_args, { data }) => {
          const next = data.saved + 1
          s.store.put('saved', next)
          return answered(next, { data: { ...data, saved: next } })
        }),
      }),
    })

    const h = sys.start('s', def)
    await sys.settled()
    equal(sys.read(h)?.data, { saved: 0, workResult: '' }, `${branch}: initial snapshot`)

    // Launch work so it is running while the save commits and is held at the gate
    const workAsk = sys.ask(h, 'WORK')
    await Promise.resolve()
    ok(finishWork !== undefined, `${branch}: work is running`)

    // Configure how the save's sync will behave before committing SAVE
    if (branch === 'lost') s.store.answerSyncNext({ kind: 'lost', why: 'disk lost save' })
    else if (branch === 'reject') s.store.answerSyncNext({ kind: 'reject', error: new Error('sync io error') })

    const saveAsk = sys.ask(h, 'SAVE')
    // Save has committed in memory, sync is held (not yet answered)
    equal(s.store.get('saved'), 1, `${branch}: save committed in store`)
    equal(sys.read(h)?.data.saved, 0, `${branch}: reader still sees saved=0 while sync is held`)

    if (branch === 'durable') {
      flushQueued()
      equal(await saveAsk.outcome, { ok: true, value: 1 }, 'durable: save ask answered 1')
      equal(sys.read(h)?.data.saved, 1, 'durable: reader snapshot published saved=1')
      equal(s.store.durableGet('saved'), 1, 'durable: saved row is durable')
      // Work settles afterwards and is taken normally
      finishWork()
      const workOut = await workAsk.outcome
      flushQueued()
      equal(workOut, { ok: true, value: 'work-finished' }, 'durable: work settled and answered')
      equal(workDoneRan, 1, 'durable: work done ran once')
      equal(sys.read(h)?.data, { saved: 1, workResult: 'work-finished' }, 'durable: final snapshot has both')
      equal(releaseCalls, 0, 'durable: hold stays held while open')
      await sys.stop()
      flushQueued()
      equal(releaseCalls, 1, 'durable: hold released once on stop')
      equal(defects, [])
    } else if (branch === 'lost') {
      flushQueued()
      const [saveOut, workOut] = await Promise.all([saveAsk.outcome, workAsk.outcome])
      ok(sys.closed(), 'lost: system closed')
      equal(saveOut.ok, false)
      equal(saveOut.failure.kind, 'lost', 'lost: save ask ended lost')
      equal(workOut.ok, false)
      equal(workOut.failure.kind, 'lost', 'lost: work ask ended lost')
      equal(workAborted, true, 'lost: work signal aborted')
      ok(closed[0]?.startsWith('lost: '), 'lost: onClose begins lost:')
      // Work settles after close: must change nothing
      finishWork()
      await sys.settled()
      equal(workDoneRan, 0, 'lost: work settling after close changed nothing')
      equal(sys.read(h)?.data, { saved: 0, workResult: '' }, 'lost: reader never saw unsynced save')
      equal(s.store.durableGet('saved'), undefined, 'lost: unsynced save is not durable')
      equal(releaseCalls, 1, 'lost: hold released once')
    } else if (branch === 'reject') {
      await Promise.resolve()
      const [saveOut, workOut] = await Promise.all([saveAsk.outcome, workAsk.outcome])
      ok(sys.closed(), 'reject: system closed as stop')
      equal(saveOut.ok, false)
      equal(saveOut.failure.kind, 'unconfirmed', 'reject: save ask ended unconfirmed')
      equal(workOut.ok, false)
      equal(workOut.failure.kind, 'unconfirmed', 'reject: work ask ended unconfirmed')
      equal(workAborted, true, 'reject: work signal aborted')
      equal(defects.length, 1, 'reject: one defect carrying sync error')
      ok(defects[0].includes('sync io error'))
      ok(!closed[0]?.startsWith('lost: '), 'reject: closed as stop, never as loss')
      finishWork()
      await sys.settled()
      equal(workDoneRan, 0, 'reject: work settling after close changed nothing')
      equal(sys.read(h)?.data, { saved: 0, workResult: '' }, 'reject: reader never saw unsynced save')
      equal(releaseCalls, 1, 'reject: hold released once')
    } else {
      // branch === 'close': close while sync is held, then let the held sync answer afterwards (must change nothing)
      sys.close('program closed')
      const [saveOut, workOut] = await Promise.all([saveAsk.outcome, workAsk.outcome])
      ok(sys.closed(), 'close: system closed')
      equal(saveOut.ok, false)
      equal(saveOut.failure.kind, 'unconfirmed', 'close: save ask ended unconfirmed')
      equal(workOut.ok, false)
      equal(workOut.failure.kind, 'unconfirmed', 'close: work ask ended unconfirmed')
      equal(workAborted, true, 'close: work signal aborted')
      // Held sync answers AFTER close: closed gate takes no more from the store
      flushQueued()
      finishWork()
      await sys.settled()
      equal(workDoneRan, 0, 'close: work settling after close changed nothing')
      equal(sys.read(h)?.data, { saved: 0, workResult: '' }, 'close: late sync after close changed nothing')
      equal(releaseCalls, 1, 'close: hold released once')
      equal(defects, [], 'close: zero defects')
    }
  }
})

// holds: gate.host-asks-sync
test('RFC 5.6: reader behind held sync (ignored trace, unavailable ask, unnamed defect) and closing with held launch/release/abort', async (t) => {
  // 1. Reader behind held sync: step removes owner while sync is held
  {
    const { s, clock, flushQueued } = makeManualSim()
    const defects = []
    const traces = []
    const sys = system({
      store: s.store,
      clock,
      onDefect: (d) => void defects.push(d.message),
      trace: (about, line) => void traces.push({ about, line }),
    })
    t.after(() => sys.close())

    const childDef = state()({
      data: { n: 0 },
      on: { PING: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
      answers: (answer) => ({ WHO: answer(() => 'child') }),
    })
    const parentDef = state()({
      initial: 'withKid',
      data: { n: 0 },
      states: {
        withKid: {
          starts: (start) => ({
            kid: start({ state: childDef }),
          }),
          on: {
            DROP_KID: () => {
              s.store.put('dropped', true)
              return { at: 'withoutKid' }
            },
          },
        },
        withoutKid: {},
      },
    })
    const p = sys.start('p', parentDef)
    const kid = sys.child(p, 'kid')
    flushQueued()
    await sys.settled()
    equal(sys.read(kid)?.data.n, 0, 'reader sees kid before DROP_KID')

    // Remove kid in a step whose sync is held: reader STILL sees kid while committed config already stopped it
    const dropP = sys.send(p, { type: 'DROP_KID' })
    equal(sys.read(kid)?.data.n, 0, 'reader is behind and still sees kid while sync is held')

    // Send to removed owner -> ignored trace, NO defect, resolves once synced
    const staleSend = sys.send(kid, { type: 'PING' })
    // Ask removed owner -> unavailable
    const staleAsk = sys.ask(kid, 'WHO')
    // Event to address that never existed -> STILL a defect
    const ghost = sys.at('never-started')
    const ghostSend = sys.send(ghost, { type: 'PING' })

    flushQueued()
    await Promise.all([dropP, staleSend, ghostSend])
    const askOut = await staleAsk.outcome
    equal(askOut.ok, false)
    equal(askOut.failure.kind, 'unavailable', 'ask to removed owner ends unavailable')
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line.includes('p/kid')),
      'send to removed owner emitted ignored trace',
    )
    equal(defects.length, 1, 'only the never-started address raised a defect, not the removed owner')
    ok(defects[0].includes('never-started'))
  }

  // 2. Closing does not wait on the gate: held acquire + launch + release + abort under durable, close, and lost
  for (const mode of ['durable', 'close', 'lost']) {
    const { s, clock, flushQueued } = makeManualSim()
    const releases = []
    let w1Aborted = false
    let w2Launched = false
    let h2Acquired = false
    let finishW1
    let finishRelease1
    const sys = system({ store: s.store, clock, onDefect: () => {} })
    t.after(() => sys.close())

    const def = state()({
      initial: 'a',
      data: { n: 0 },
      states: {
        a: {
          holds: (hold) => ({
            h1: hold({
              acquire: () => 'r1',
              release: () =>
                new Promise((resolve) => {
                  finishRelease1 = () => {
                    releases.push('h1')
                    resolve()
                  }
                }),
            }),
          }),
          answers: (answer) => ({
            W1: answer({
              prepare: () => prepared('go'),
              work: (_in, { signal }) =>
                new Promise((resolve) => {
                  signal.addEventListener('abort', () => {
                    w1Aborted = true
                  })
                  finishW1 = () => resolve('w1')
                }),
              done: () => answered('w1'),
            }),
          }),
          on: {
            SWAP: () => {
              // Leaving 'a' for 'b' produces a held release (h1), abort (W1), and acquire (h2)
              s.store.put('swapped', 1)
              return { at: 'b' }
            },
          },
        },
        b: {
          holds: (hold) => ({
            h2: hold(() => {
              h2Acquired = true
            }),
          }),
          answers: (answer) => ({
            W2: answer({
              prepare: () => prepared('go2'),
              work: () => {
                w2Launched = true
                return 'w2'
              },
              done: () => answered('w2'),
            }),
          }),
        },
      },
    })

    const h = sys.start('s', def)
    flushQueued()
    await sys.settled()
    const w1Ask = sys.ask(h, 'W1')
    await Promise.resolve()
    ok(finishW1 !== undefined, `${mode}: W1 running`)

    if (mode === 'lost') s.store.answerSyncNext({ kind: 'lost', why: 'lost swap' })
    // SWAP commits unsynced: gate holds release(h1), abort(W1), and acquire(h2)
    const swapP = sys.send(h, { type: 'SWAP' })
    // W2 commits unsynced on state 'b': gate also holds launch(W2)
    const w2Ask = sys.ask(h, 'W2')
    equal(w1Aborted, false, `${mode}: abort held at gate before close`)
    equal(finishRelease1, undefined, `${mode}: release held at gate before close`)
    equal(h2Acquired, false, `${mode}: acquire held at gate before close`)
    equal(w2Launched, false, `${mode}: launch held at gate before close`)

    if (mode === 'durable') {
      flushQueued()
      await swapP
      equal(w1Aborted, true, 'durable: W1 aborted once durable')
      ok(finishRelease1 !== undefined, 'durable: h1 release started once durable')
      equal(h2Acquired, true, 'durable: h2 acquired once durable')
      equal(w2Launched, true, 'durable: W2 launched once durable')
      finishW1()
      finishRelease1()
      const w2Out = await w2Ask.outcome
      equal(w2Out.ok, true)
      equal(w2Out.value, 'w2')
      await sys.settled()
      continue
    }

    if (mode === 'close') sys.close('closing while swap is held')
    else flushQueued()

    const w1Out = await w1Ask.outcome
    const w2Out = await w2Ask.outcome
    equal(w1Out.ok, false)
    equal(w1Out.failure.kind, mode === 'close' ? 'unconfirmed' : 'lost')
    equal(w2Out.ok, false)
    equal(w2Out.failure.kind, mode === 'close' ? 'unconfirmed' : 'lost')
    equal(w1Aborted, true, `${mode}: work signal aborted immediately on close`)
    equal(h2Acquired, false, `${mode}: held acquire never ran`)
    equal(w2Launched, false, `${mode}: held launch never ran`)
    ok(finishRelease1 !== undefined, `${mode}: held h1 release started on close`)

    let settled = false
    const settledP = sys.settled().then(() => {
      settled = true
    })
    await Promise.resolve()
    equal(settled, false, `${mode}: settled() waits until aborted work and release settle`)
    finishW1()
    finishRelease1()
    await settledP
    equal(settled, true, `${mode}: settled() resolved once work and release finished`)
    equal(releases, ['h1'], `${mode}: h1 released exactly once`)
  }
})

// holds: gate.sync-bounds
test('package system: cancelled sync timers firing late after healthy sync are ignored, and package/index.ts exports nothing new', async (t) => {
  const queued = []
  const lateTimers = []
  let now = 0
  const clock = {
    now: () => now,
    after: (ms, run) => {
      const entry = { due: now + ms, run, cancelled: false }
      lateTimers.push(entry)
      return () => {
        entry.cancelled = true
      }
    },
  }
  const s = sim(
    {
      later: (_lane, run) => void queued.push(run),
      clock: {
        now: () => now,
        after: (ms, run) => {
          if (ms === 0) {
            queued.push(run)
            return () => {}
          }
          return clock.after(ms, run)
        },
      },
    },
    { watermark: true },
  )
  const defects = []
  const sys = system({
    store: s.store,
    clock,
    sync: { softMs: 100, hardMs: 500 },
    onDefect: (d) => void defects.push(d.message),
  })
  t.after(() => sys.close())

  const def = state()({
    data: { n: 0 },
    on: {
      INC: (_e, { data }) => {
        s.store.put('n', data.n + 1)
        return { data: { n: data.n + 1 } }
      },
    },
    answers: (answer) => ({ GET: answer((_i, { data }) => data.n) }),
  })
  const h = sys.start('c', def)
  while (queued.length > 0) queued.shift()()
  await sys.settled()

  const p = sys.send(h, { type: 'INC' })
  // Healthy sync completes while softMs timer is armed
  while (queued.length > 0) queued.shift()()
  await p
  ok(lateTimers.length > 0, 'sync armed at least one soft timer')
  ok(
    lateTimers.every((entry) => entry.cancelled),
    'healthy sync cancelled every armed sync timer',
  )

  // Fire every cancelled timer late anyway (simulating lateTimers: true)
  now = 10_000
  const fired = lateTimers.slice()
  for (const entry of fired) entry.run()

  equal(sys.closed(), false, 'late cancelled sync timer does not close system')
  equal(defects.length, 0, 'late cancelled sync timer raises no defect')
  const out = await sys.ask(h, 'GET').outcome
  equal(out.ok, true)
  equal(out.value, 1)

  // Row 16 adds no new runtime exports to package/index.ts
  const pkg = await import('../../package/index.ts')
  equal(
    Object.keys(pkg).sort(),
    [
      'Cancelled',
      'CommitFailed',
      'address',
      'answered',
      'defineNet',
      'defined',
      'given',
      'givenOf',
      'isRefusal',
      'prepared',
      'state',
      'system',
      'windowFrame',
      'within',
    ],
    'package/index.ts adds no new exports in Row 16',
  )
})
