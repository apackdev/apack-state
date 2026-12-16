import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { core } from '../../core/index.ts'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

// holds: package.transact-wraps-step
test('a stale transaction wrapper cannot silently disappear from shared options', () => {
  const options = { name: 'editor', transact: (run) => run() }
  assert.throws(() => system(options), /transact.*volatile/)
  assert.throws(() => system(Object.create(options)), /transact.*volatile/)
})

function manualStore(withSync = true) {
  let commit = 0,
    durable = 0,
    watcher
  const targets = []
  const store = {
    watermark: true,
    committed: () => commit,
    durable: () => durable,
    step: (run) => {
      run((handler) => handler())
      return { kind: 'committed', commit: ++commit }
    },
    watch: (told) => {
      watcher = told
      return () => {}
    },
    ...(withSync
      ? {
          sync: (target) => {
            targets.push(target)
          },
        }
      : {}),
  }
  return {
    store,
    targets,
    flush: (to = commit) => {
      durable = to
      watcher.durable(to)
    },
  }
}

for (const withSync of [true, false]) {
  // holds: gate.sync-bounds
  test('stop obeys softMs ' + (withSync ? 'across sync requests' : 'on a watcher-only store'), async (t) => {
    const { store, targets, flush } = manualStore(withSync)
    const clock = manualClock()
    const sys = system({ store, clock, sync: { softMs: 100, hardMs: 300 } })
    t.after(() => sys.close())
    sys.start('s', state()({ data: { n: 0 } }))
    let stopped = false
    void sys.stop().then(() => {
      stopped = true
    })
    clock.advance(90)
    if (withSync) {
      flush(1)
      assert.deepEqual(targets, [1, 2])
    }
    clock.advance(9)
    assert.equal(sys.closed(), false)
    clock.advance(1)
    await nextTurn()
    assert.ok(stopped, 'still waiting at t=' + clock.now() + ', active timers=' + clock.pending())
  })
}

for (const withSync of [true, false]) {
  test(
    'wall clock corrections cannot extend a stop' + (withSync ? ' across sync targets' : ' on a watcher-only store'),
    async (t) => {
      const { store, targets, flush } = manualStore(withSync)
      const timer = manualClock(1000)
      let correction = 0
      const clock = { now: () => timer.now() + correction, after: timer.after }
      const sys = system({ store, clock, sync: { softMs: 100, hardMs: 300 } })
      t.after(() => sys.close())
      sys.start('s', state()({ data: {} }))
      let stopped = false
      void sys.stop().then(() => {
        stopped = true
      })
      timer.advance(90)
      correction = -100
      flush(1)
      assert.deepEqual(targets, withSync ? [1, 2] : [])
      timer.advance(9)
      assert.equal(sys.closed(), false)
      timer.advance(1)
      await nextTurn()
      assert.ok(stopped)
      assert.equal(timer.pending(), 0)
    },
  )
}

for (const [name, kernel] of [
  ['core', core],
  ['reference', reference],
]) {
  // holds: gate.sync-bounds
  test(`${name}: a failed elapsed reading cannot leave a sync without a timeout`, (t) => {
    for (const throwAt of [1, 2]) {
      const { store } = manualStore()
      const timer = manualClock()
      let reads = 0
      const faults = []
      const sys = runtime(kernel)({
        store,
        clock: {
          ...timer,
          elapsed() {
            if (++reads === throwAt) throw new Error('elapsed unavailable')
            return timer.now()
          },
        },
        sync: { softMs: 100, hardMs: 300 },
        onFault: (error) => faults.push(error.message),
      })
      t.after(() => sys.close())
      sys.start('s', state()({ data: {} }))
      timer.advance(299)
      assert.equal(sys.closed(), false)
      timer.advance(1)
      assert.equal(sys.closed(), true)
      assert.deepEqual(faults, ['elapsed unavailable'])
      assert.equal(timer.pending(), 0)
    }
  })

  // holds: gate.sync-bounds
  test(`${name}: a delayed warning still counts time from the sync request`, (t) => {
    for (const delay of ['timer', 'defect', 'backward']) {
      const { store } = manualStore()
      const timer = manualClock()
      let offset = 0
      const defects = []
      const sys = runtime(kernel)({
        store,
        clock: { now: () => timer.now() + offset, after: timer.after },
        sync: { softMs: 100, hardMs: 300 },
        onDefect: ({ message }) => {
          defects.push(message)
          if (delay === 'defect' && message.includes('soft')) timer.advance(150)
        },
      })
      t.after(() => sys.close())
      sys.start('s', state()({ data: {} }))
      // Deliver the first timer 150 ms late, spend that time reporting, or lose the clock.
      if (delay === 'timer') offset = 150
      if (delay === 'backward') offset = -200
      timer.advance(100)
      if (delay !== 'backward') {
        timer.advance(49)
        assert.equal(sys.closed(), false, delay)
        timer.advance(1)
      }
      assert.equal(sys.closed(), true, delay)
      assert.equal(defects.length, 2)
      assert.match(defects[1], /hard time bound.*sync\.hardMs/)
      assert.equal(timer.pending(), 0)
    }
  })

  // holds: gate.sync-bounds
  test(`${name}: after a pause a queued report can beat an overdue timeout, a silent store closes`, async (t) => {
    for (const healthy of [false, true]) {
      const { store, flush } = manualStore(false)
      const timer = manualClock()
      const ready = []
      const defects = []
      const clock = {
        now: timer.now,
        elapsed: timer.now,
        after: (ms, run) => timer.after(ms, () => ready.push(run)),
      }
      const sys = runtime(kernel)({
        store,
        clock,
        sync: { softMs: 100, hardMs: 300 },
        onDefect: ({ message }) => defects.push(message),
      })
      t.after(() => sys.close())
      const page = sys.start('s', state()({ answers: { SAVE: () => 1 } }))
      flush()
      let result
      void sys.ask(page, 'SAVE').then((answer) => {
        result = answer
      })
      if (healthy) clock.after(150, () => flush())
      timer.advance(1000)
      // The warning is delivered first. Do not close synchronously in its callback.
      ready.shift()()
      assert.equal(sys.closed(), false)
      timer.advance(0)
      for (const notify of ready) notify()
      assert.equal(sys.closed(), !healthy)
      await nextTurn()
      assert.ok(result, 'a completed sync or hard timeout settles the ask')
      assert.equal(result.ok, healthy)
      if (!healthy) {
        assert.equal(result.failure.kind, 'unconfirmed')
        assert.match(defects[1], /Store\.sync.*sync\.hardMs/)
      }
      assert.equal(timer.pending(), 0)
    }
  })

  // holds: gate.sync-bounds
  test(`${name}: a held-step timeout names the watcher and its own setting`, (t) => {
    const { store } = manualStore(false)
    const defects = []
    const sys = runtime(kernel)({
      store,
      clock: manualClock(),
      sync: { softHeld: 1, hardHeld: 1 },
      onDefect: ({ message }) => defects.push(message),
    })
    t.after(() => sys.close())
    sys.start('s', state()({ data: {} }))
    assert.equal(sys.closed(), true)
    assert.match(defects[0], /watch.*Store\.sync.*sync\.hardHeld/)
  })

  // holds: gate.sync-bounds
  test(`${name}: stop counts the remaining wait on a sync already in flight against its budget`, async (t) => {
    const { store, targets, flush } = manualStore()
    const timer = manualClock(1000)
    const sys = runtime(kernel)({
      store,
      clock: { ...timer, elapsed: timer.now },
      sync: { softMs: 100, hardMs: 300 },
    })
    t.after(() => sys.close())
    sys.start('s', state()({ data: {} }))
    timer.advance(20)
    const stop = sys.stop()
    assert.deepEqual(targets, [1])
    timer.advance(60)
    flush(1)
    assert.deepEqual(targets, [1, 2])
    timer.advance(39)
    assert.equal(sys.closed(), false)
    timer.advance(1)
    assert.equal(sys.closed(), true, '60 ms during the first sync leave 40 ms for the second')
    await stop
    assert.equal(timer.pending(), 0)
  })

  // holds: gate.sync-bounds
  test(`${name}: a sync after a completed stop gets a fresh timer`, async (t) => {
    const { store, targets, flush } = manualStore()
    const timer = manualClock()
    const defects = []
    const sys = runtime(kernel)({
      store,
      clock: { now: timer.now, after: timer.after },
      sync: { softMs: 100, hardMs: 300 },
      onDefect: (d) => defects.push(d.message),
    })
    t.after(() => sys.close())
    const page = state()({ data: {} })
    sys.start('a', page)
    const stopped = sys.stop()
    sys.start('b', page)
    timer.advance(90)
    flush(2)
    await stopped
    assert.deepEqual(targets, [1, 3])
    timer.advance(99)
    assert.deepEqual(defects, [])
    timer.advance(1)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /soft time bound .*commit 3/)
    flush()
    assert.equal(timer.pending(), 0)
  })

  test(`${name}: the stop budget pauses during cleanup between commits`, async (t) => {
    for (const mode of ['steady', 'corrected', 'backward without elapsed']) {
      const { store, flush } = manualStore()
      const timer = manualClock(1000)
      let correction = 0
      const clock = {
        now: () => timer.now() + correction,
        after: timer.after,
        ...(mode === 'corrected' ? { elapsed: timer.now } : {}),
      }
      const sys = runtime(kernel)({ store, clock, sync: { softMs: 100, hardMs: 300 } })
      t.after(() => sys.close())
      let release
      sys.start(
        's',
        state()({
          data: {},
          holds: (hold) => ({
            resource: hold({
              acquire: () => 'r',
              release: () =>
                new Promise((resolve) => {
                  release = resolve
                }),
            }),
          }),
        }),
      )
      flush()
      await nextTurn()
      flush()
      await sys.settled()

      let stopped = false
      void sys.stop().then(() => {
        stopped = true
      })
      timer.advance(90)
      if (mode !== 'steady') correction = -100
      flush()
      await nextTurn()
      assert.equal(timer.pending(), 0)
      timer.advance(500)
      assert.equal(sys.closed(), false)
      assert.equal(stopped, false)
      release()
      await nextTurn()
      assert.equal(store.committed(), 4)
      if (mode === 'backward without elapsed') {
        // A backwards jump leaves no reliable measurement of the first wait.
        timer.advance(0)
      } else {
        timer.advance(9)
        assert.equal(sys.closed(), false)
        timer.advance(1)
      }
      await nextTurn()
      assert.equal(stopped, true, mode)
      assert.equal(timer.pending(), 0)
    }
  })
}
