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
  test(`${name}: a restart queued behind a confirmed stop has its own sync deadlines`, async (t) => {
    const { store, targets, flush } = manualStore()
    const clock = manualClock()
    const defects = []
    store.sync = (target) => {
      targets.push(target)
      if (target < 3) flush(target)
    }
    const sys = runtime(kernel)({
      store,
      clock,
      sync: { turnSteps: 1, softMs: 10, hardMs: 100 },
      onDefect: ({ message }) => defects.push(message),
    })
    t.after(() => sys.close())
    const page = state()({ data: {} })
    let stopping
    sys.subscribe(() => {
      if (stopping) return
      stopping = sys.stop()
      sys.start('b', page)
    })
    sys.start('a', page)
    await stopping
    assert.deepEqual(targets, [1, 2, 3])
    clock.advance(10)
    assert.equal(sys.closed(), false)
    assert.match(defects[0], /soft time bound .*commit 3/)
    clock.advance(90)
    assert.equal(sys.closed(), true)
    assert.match(defects[1], /hard time bound .*commit 3/)
    assert.equal(clock.pending(), 0)
  })

  // holds: gate.sync-bounds
  test(`${name}: confirming a warned target before stop gives the next write the stop budget`, async (t) => {
    const { store, targets, flush } = manualStore()
    const clock = manualClock()
    const defects = []
    let second, stopped
    const sys = runtime(kernel)({
      store,
      clock,
      sync: { turnSteps: 1, softMs: 10, hardMs: 100 },
      onDefect: ({ message }) => {
        defects.push(message)
        if (second) return
        second = sys.send(h, { type: 'INC' })
        flush()
        stopped = sys.stop()
      },
    })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) },
      }),
    )
    flush()
    const first = sys.send(h, { type: 'INC' })
    clock.advance(15)
    assert.equal(sys.closed(), false)
    assert.deepEqual(targets, [1, 2, 3])
    flush()
    await Promise.all([first, second, stopped])
    assert.equal(sys.closed(), false)
    assert.equal(defects.length, 1)
    assert.equal(clock.pending(), 0)
  })

  // holds: gate.sync-bounds
  test(`${name}: a new sync cannot inherit the previous target's soft warning`, async (t) => {
    const { store, targets, flush } = manualStore()
    const clock = manualClock()
    const defects = []
    let second
    const sys = runtime(kernel)({
      store,
      clock,
      sync: { turnSteps: 1, softMs: 10, hardMs: 100 },
      onDefect: ({ message }) => {
        defects.push(message)
        if (second) return
        // Queue another write before the old confirmation reaches the publication queue.
        second = sys.send(h, { type: 'INC' })
        flush()
      },
    })
    t.after(() => sys.close())
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) },
        answers: { GET: (_, { data }) => data.n },
      }),
    )
    flush()
    const first = sys.send(h, { type: 'INC' })
    clock.advance(10)
    assert.deepEqual(targets, [1, 2, 3])
    const reply = sys.ask(h, 'GET')
    flush()
    await Promise.all([first, second])
    assert.deepEqual(await reply, { ok: true, value: 2 })
    assert.equal(defects.length, 1)
    assert.match(defects[0], /soft time bound .*commit 2/)
    assert.equal(clock.pending(), 0)
  })

  // holds: gate.sync-bounds
  test(`${name}: the hard timer is already running while a slow warning is reported`, (t) => {
    const { store } = manualStore()
    const clock = manualClock()
    const defects = []
    const sys = runtime(kernel)({
      store,
      clock,
      sync: { softMs: 100, hardMs: 300 },
      onDefect: ({ message }) => {
        defects.push([clock.now(), clock.pending(), message])
        if (message.includes('soft')) clock.advance(150)
      },
    })
    t.after(() => sys.close())
    sys.start('s', state()({ data: {} }))
    clock.advance(299)
    assert.equal(sys.closed(), false)
    assert.equal(defects[0][1], 1, 'the warning callback cannot postpone arming the hard timer')
    clock.advance(1)
    assert.equal(sys.closed(), true)
    assert.deepEqual(
      defects.map(([time]) => time),
      [100, 300],
    )
    assert.match(defects[1][2], /hard time bound.*sync\.hardMs/)
    assert.equal(clock.pending(), 0)
  })

  // holds: gate.sync-bounds
  for (const jump of [-9000, 9000]) {
    test(`${name}: a ${jump} ms wall clock jump without elapsed does not change sync deadlines`, (t) => {
      const { store } = manualStore()
      const timer = manualClock(10000)
      let offset = 0
      const defects = []
      const sys = runtime(kernel)({
        store,
        clock: { now: () => timer.now() + offset, after: timer.after },
        sync: { softMs: 100, hardMs: 300 },
        onDefect: () => defects.push(timer.now() - 10000),
      })
      t.after(() => sys.close())
      sys.start('s', state()({ data: {} }))
      offset = jump
      timer.advance(299)
      assert.equal(sys.closed(), false)
      timer.advance(1)
      assert.equal(sys.closed(), true)
      assert.deepEqual(defects, [100, 300])
      assert.equal(timer.pending(), 0)
    })
  }

  // holds: gate.sync-bounds
  for (const storeState of ['ready', 'still working', 'silent']) {
    test(`${name}: a late soft timer allows the full second interval for a store that is ${storeState}`, async (t) => {
      const { store, flush } = manualStore(false)
      const timer = manualClock()
      const ready = []
      const defects = []
      const clock = {
        now: timer.now,
        elapsed: timer.now,
        after: (ms, run) => timer.after(ms, () => ready.push(run)),
      }
      const advance = (ms) => {
        timer.advance(ms)
        while (ready.length) ready.shift()()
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
      const saved = sys.ask(page, 'SAVE')
      // Pause both the host and the store. One store can report on wake. The other
      // has a second stage that cannot start until the first callback actually runs.
      if (storeState === 'ready') clock.after(150, () => flush())
      if (storeState === 'still working') clock.after(75, () => clock.after(50, () => flush()))
      advance(1000)
      advance(0)
      assert.equal(sys.closed(), false)
      assert.match(defects[0], /soft time bound/)
      advance(50)
      assert.equal(sys.closed(), false)
      advance(149)
      assert.equal(sys.closed(), false)
      advance(1)
      if (storeState === 'silent') {
        assert.equal(sys.closed(), true)
        assert.equal((await saved).failure.kind, 'unconfirmed')
        assert.match(defects[1], /Store\.sync.*sync\.hardMs/)
      } else {
        assert.equal(sys.closed(), false)
        assert.deepEqual(await saved, { ok: true, value: 1 })
        assert.equal(defects.length, 1)
      }
      assert.equal(timer.pending(), 0)
    })
  }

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
      assert.equal(timer.pending(), 1, 'the release has a limit of its own, and nothing waits for the store')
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
