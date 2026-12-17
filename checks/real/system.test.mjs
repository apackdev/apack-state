// The runtime on a real store, a real clock and real promises: what a host holds, held of the system a program is
// given. Nothing here is scheduled by a check: a commit is durable when SQLite's checkpoint says, a timer expires
// when the clock says, and work lands when its promise does.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { state, defineNet } from '../../door/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { CommitFailed, runtime } from '../../runtime/index.ts'
import { clock, sqliteStore } from './sqlite-store.mjs'

const kernels = [
  ['the reference', reference],
  ['core', core],
]

/** A system on a store of its own, closed with the test. */
const on = (t, kernel, options = {}) => {
  const store = sqliteStore()
  const defects = []
  const sys = runtime(kernel)({ clock, store, onDefect: (defect) => void defects.push(defect.message), ...options })
  t.after(() => {
    sys.close()
    store.close()
  })
  return { sys, store, defects }
}

/** Settles once what is read of a state is as `is` asks: now, or after a step that changes it. */
const shownOnce = (sys, of, is) =>
  new Promise((resolve) => {
    if (is(sys.read(of))) return resolve()
    const stop = sys.subscribe(() => {
      if (!is(sys.read(of))) return
      stop()
      resolve()
    })
  })

const counter = (store) =>
  state()({
    data: { n: 0 },
    on: {
      PUT: (_event, { data, tell }) => {
        const n = data.n + 1
        store.put('n', n)
        tell({ peer: 'window' }, { type: 'CHANGED', n })
        return { data: { n } }
      },
    },
    answers: { GET: (_args, { data }) => data.n },
  })

for (const [name, kernel] of kernels) {
  // holds: publish.reads-are-stable
  test(`${name}: an unchanged state reads as the same value, and a snapshot lists its states by name`, async (t) => {
    const { sys, store, defects } = on(t, kernel)
    const names = ['zeta', 'alpha', 'pack/m9', '10', '2', 'Z']
    const started = Object.fromEntries(names.map((ref) => [ref, sys.start(ref, counter(store))]))
    sys.peer('window', () => {})
    await sys.settled()
    equal(Object.keys(sys.snapshot()), ['2', '10', 'Z', 'alpha', 'pack/m9', 'zeta'])
    const before = sys.read(started.alpha)
    ok(before === sys.read(started.alpha) && before === sys.snapshot().alpha, 'read twice, and listed, it is one value')
    sys.send(started.zeta, { type: 'PUT' })
    await sys.settled()
    ok(before === sys.read(started.alpha), 'and still that value once another state has changed')
    sys.send(started.alpha, { type: 'PUT' })
    await sys.settled()
    const after = sys.read(started.alpha)
    ok(after !== before && after === sys.snapshot().alpha, 'a state that changed reads as another, the same each time')
    equal([before.data.n, after.data.n, defects], [0, 1, []])
  })

  // holds: gate.nothing-leaves-above-the-watermark
  // holds: gate.readers-see-what-left
  // holds: publish.rows-before-messages
  test(`${name}: nothing of a step leaves, and no reader sees it, before the store has made it durable`, async (t) => {
    const { sys, store, defects } = on(t, kernel)
    const window = []
    let behind = 0
    sys.peer('window', (event) => {
      ok(event.n <= store.durable(), `message ${event.n} left while the store was durable to ${store.durable()}`)
      window.push(`message ${event.n}`)
    })
    const s = sys.start('s', counter(store))
    sys.subscribe((refs) => {
      if (!refs.includes('s')) return
      const n = sys.read(s)?.data.n
      if (n > 0) window.push(`rows ${n}`)
    })
    const look = () => {
      const shown = sys.read(s)?.data.n ?? 0
      ok(shown <= store.durable(), `a reader was shown put ${shown} while the store was durable to ${store.durable()}`)
      equal(sys.snapshot()['s']?.data.n ?? 0, shown, 'and a snapshot is of the same step')
      if (store.get('n') > shown) behind += 1
    }
    for (let put = 0; put < 3; put += 1) {
      sys.send(s, { type: 'PUT' })
      look()
      // Some are sent together and some after the store has caught up
      if (put === 1) await sleep(20)
      look()
    }
    const asked = sys.ask(s, 'GET', undefined)
    look()
    equal(await asked.outcome, { ok: true, value: 3 }, 'a read that read what was not yet durable waits, and answers')
    await sys.settled()
    equal(sys.read(s)?.data.n, 3, 'at rest a reader has every put')
    equal(
      window,
      ['rows 1', 'message 1', 'rows 2', 'message 2', 'rows 3', 'message 3'],
      'and the window was sent each step’s rows before its message, in the order the steps committed',
    )
    ok(behind > 0, 'a reader looked while the store held a put that had not left')
    equal(defects, [], 'with no defect')
  })

  // holds: gate.closed-gives-back
  // holds: gate.closed-ends-asks
  test(`${name}: a system that is closed gives back what it holds, aborts its work, and ends every ask`, async (t) => {
    // The real clock, with each timer it is asked for seen: how long, whether it was taken back, and what it runs. A
    // timer left set does not keep the check's process alive, so one the close failed to take back fails the check
    const timers = []
    const seen = {
      now: clock.now,
      after: (ms, run) => {
        const timer = { ms, run, takenBack: false }
        timers.push(timer)
        const set = setTimeout(run, ms).unref()
        return () => {
          timer.takenBack = true
          clearTimeout(set)
        }
      },
    }
    const { sys, store, defects } = on(t, kernel, { clock: seen })
    const did = []
    let rang = 0
    const began = Promise.withResolvers()
    const sawAbort = Promise.withResolvers()
    const busy = state()({
      data: {},
      holds: (hold) => ({
        thing: hold({
          acquire: () => (did.push('acquire'), 'held'),
          release: (what) => void did.push(`release ${what}`),
        }),
      }),
      // Longer than any check runs, so nothing but the close ends it
      arms: { soon: { after: 600_000, expired: () => void (rang += 1) } },
      on: { ARM: (_event, { arm }) => arm('soon') },
      answers: (answer) => ({
        SLOW: answer({
          work: async (_input, { signal }) => {
            did.push('work began')
            began.resolve()
            await new Promise((aborted) => signal.addEventListener('abort', aborted, { once: true }))
            did.push('work saw the abort')
            sawAbort.resolve()
          },
          done: () => 'done',
        }),
        SAVE: (args) => (store.put('saved', args), 'saved'),
      }),
    })
    const s = sys.start('s', busy)
    await sys.send(s, { type: 'ARM' })
    equal(defects, [], 'it starts')
    equal(
      timers.map(({ ms, takenBack }) => [ms, takenBack]),
      [[600_000, false]],
      'the step that armed the timer has left, and the timer is set',
    )
    const slow = sys.ask(s, 'SLOW', undefined)
    await began.promise
    // Its answer is of a commit the store has not made durable when the system is closed
    const save = sys.ask(s, 'SAVE', 1)
    sys.close('the check closed it')
    ok(sys.closed(), 'it is closed')
    const [slowed, saved] = await Promise.all([slow.outcome, save.outcome])
    equal(
      [slowed.ok, slowed.failure?.kind, saved.ok, saved.failure?.kind],
      [false, 'unconfirmed', false, 'unconfirmed'],
      'each ask ends as unconfirmed: one whose work was in flight, and one whose answer was not yet durable',
    )
    await sys.settled()
    await sawAbort.promise
    equal(
      did,
      ['acquire', 'work began', 'release held', 'work saw the abort'],
      'what was held is released once, and the work in flight is aborted',
    )
    equal(
      timers.filter(({ ms }) => ms === 600_000).map(({ takenBack }) => takenBack),
      [true],
      'the timer that was set is taken back',
    )
    ok(
      timers.every(({ takenBack }) => takenBack),
      'every timer (including host sync bound timers) is taken back on close',
    )
    // A timer that runs as it is taken back, as one already due may, is not a step either
    for (const { run } of timers) run()
    await sys.settled()
    equal(rang, 0, 'and the timer that was set never expires into a step')
    equal(defects, [], 'with no defect')
    const late = await sys.ask(s, 'SLOW', undefined).outcome
    equal([late.ok, late.failure?.kind], [false, 'unconfirmed'], 'an ask made of it afterwards ends at once, the same')
  })

  // holds: step.withdraws-what-it-ends
  test(`${name}: what a step begins and ends itself never runs: no work, no acquire and no timer`, async (t) => {
    const timers = []
    const seen = {
      now: clock.now,
      after: (ms, run) => {
        timers.push(ms)
        const set = setTimeout(run, ms).unref()
        return () => clearTimeout(set)
      },
    }
    const { sys, defects } = on(t, kernel, { clock: seen })
    const ran = []
    const did = (what) => () => void ran.push(what)
    const s = sys.start(
      's',
      state()({
        initial: 'a',
        on: { BACK: () => ({ at: 'a' }) },
        states: {
          a: {
            arms: ({ single }) => ({ soon: single({ after: 1, expired: did('expired') }) }),
            calls: ({ single }) => ({ call: single({ work: did('call') }) }),
            answers: (answer) => ({
              ASK: answer({
                prepare: (args, { raise }) => (raise({ type: 'AWAY' }), args),
                work: did('answer'),
                done: () => 'done',
              }),
            }),
            on: {
              GO: (_event, { call, arm, raise }) => (call('call'), arm('soon'), raise({ type: 'AWAY' })),
              PASS: () => ({ at: 'b' }),
            },
            internal: { AWAY: () => ({ at: 'c' }) },
          },
          b: {
            run: (run) => run({ work: did('run') }),
            holds: (hold) => ({ thing: hold({ acquire: did('acquire'), release: did('release') }) }),
            entered: ({ raise }) => raise({ type: 'AWAY' }),
            internal: { AWAY: () => ({ at: 'c' }) },
          },
          c: {},
        },
      }),
    )
    await sys.send(s, { type: 'GO' })
    await sys.send(s, { type: 'BACK' })
    const asked = await sys.ask(s, 'ASK', 1).outcome
    await sys.send(s, { type: 'BACK' })
    await sys.send(s, { type: 'PASS' })
    await sys.settled()
    await sleep(20)
    equal(sys.read(s)?.at, 'c', 'each step left the state it began things in')
    equal([asked.ok, asked.failure?.kind], [false, 'abandoned'], 'the asker whose answer’s work was taken back is told')
    equal([ran, timers], [[], []], 'and no work ran, nothing was acquired or released, and no timer was set')
    equal(defects, [], 'with no defect')
  })

  // holds: step.withdraws-what-it-ends
  // holds: door.short-hold
  test(`${name}: a state entered and left in one step runs none of the forms it is written with`, async (t) => {
    const timers = []
    const seen = {
      now: clock.now,
      after: (ms, run) => {
        timers.push(ms)
        const set = setTimeout(run, ms).unref()
        return () => clearTimeout(set)
      },
    }
    const { sys, defects } = on(t, kernel, { clock: seen })
    const ran = []
    const did = (what) => () => void ran.push(what)
    const slow = state()({ answers: (answer) => ({ WAIT: answer({ work: did('asked'), done: () => 1 }) }) })
    /** A state with a short hold, a load that asks, and a call and a timer for its `entered` to begin. */
    const passing = {
      calls: ({ single }) => ({ w: single({ work: did('work') }) }),
      arms: ({ single }) => ({ t: single({ after: 1, expired: did('expired') }) }),
      holds: (hold) => ({ watch: hold(() => (ran.push('hold'), did('cleanup'))) }),
      loads: (load) => ({ asking: load('slow', 'WAIT', { done: did('load done') }) }),
    }
    const s = sys.start(
      's',
      state()({
        initial: 'a',
        on: {
          // One is raised away from before its turn, and the other moves away in its own `entered`
          AWAY: (_event, { raise }) => (raise({ type: 'ON' }), { at: 'raised' }),
          VIA: () => ({ at: 'moving' }),
          ON: () => ({ at: 'c' }),
        },
        states: {
          a: {},
          raised: passing,
          moving: { ...passing, entered: ({ call, arm }) => (call('w'), arm('t'), { at: 'c' }) },
          c: {},
        },
      }),
    )
    sys.start('slow', slow)
    await sys.send(s, { type: 'AWAY' })
    await sys.send(s, { type: 'VIA' })
    await sys.settled()
    await sleep(20)
    equal(sys.read(s)?.at, 'c', 'each was left in the step that entered it')
    equal(
      [ran, timers],
      [[], []],
      'and no hold ran or was released, no work ran, nothing was asked and no timer was set',
    )
    equal(defects, [], 'with no defect')
  })

  // holds: door.short-hold
  test(`${name}: a short hold reports to an internal handler which tells a peer and reports to its starter, and nothing after leaving`, async (t) => {
    const { sys, defects } = on(t, kernel)
    const heard = []
    sys.peer('pack/shell', (event) => void heard.push(`${event.type} ${event.path}`))
    let push
    let watchSignal
    let watchAborts = 0
    const kid = defineNet({ resolve: (bare) => `pack/${bare}`, peers: { shell: true } }).state()({
      data: { path: 'p' },
      initial: 'open',
      on: { CLOSE: () => ({ at: 'closed' }) },
      states: {
        open: {
          internal: {
            FORWARD: ({ path }, { tell, report }) => {
              tell('shell', { type: 'OPENED', path })
              report({ type: 'READY', path })
            },
          },
          holds: (hold) => ({
            watch: hold((data, { report, signal }) => {
              watchSignal = signal
              signal.addEventListener('abort', () => {
                watchAborts += 1
              })
              push = (path) => report({ type: 'FORWARD', path })
              report({ type: 'FORWARD', path: data.path })
              return () => {}
            }),
          }),
        },
        closed: {},
      },
    })
    const parent = sys.start(
      'pack/parent',
      state()({
        data: { ready: [] },
        starts: (start) => ({ kid: start({ state: kid }) }),
        internal: { READY: (event, { data }) => ({ data: { ready: [...data.ready, event.path] } }) },
      }),
    )
    await shownOnce(sys, parent, (read) => read?.data.ready.length === 1)
    await sys.settled()
    equal([heard, sys.read(parent).data.ready], [['OPENED p'], ['p']], 'the peer is told, and the starter reported to')
    equal(watchSignal.aborted, false, 'signal is not aborted while held')
    await sys.send(sys.child(parent, 'kid'), { type: 'CLOSE' })
    await sys.settled()
    equal([watchSignal.aborted, watchAborts], [true, 1], 'leaving aborts the short hold signal once')
    push('late')
    await sys.settled()
    await sleep(20)
    equal(
      [heard, sys.read(parent).data.ready],
      [['OPENED p'], ['p']],
      'what it reports once its state is left reaches nobody',
    )
    equal(defects, [], 'with no defect')
  })

  // holds: door.cleanup-waited
  test(`${name}: async cleanups of a short hold and of work defer hold drain, settled, and idle open until settled`, async (t) => {
    const unhandled = []
    const onUnhandled = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    t.after(() => process.off('unhandledRejection', onUnhandled))

    const deferPromise = () => {
      let resolve
      let reject
      const promise = new Promise((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }

    // 1. Short hold's async cleanup held open as its state is left
    {
      const { sys, defects } = on(t, kernel)
      const releaseGate = deferPromise()
      let releaseStarted = false
      const s = sys.startFor(
        'owner-hold',
        's',
        state()({
          initial: 'open',
          on: { LEAVE: () => ({ at: 'closed' }) },
          states: {
            open: {
              holds: (hold) => ({
                resource: hold(() => () => {
                  releaseStarted = true
                  return releaseGate.promise
                }),
              }),
            },
            closed: {},
          },
        }),
      )
      await sys.settled()
      await sys.send(s, { type: 'LEAVE' })
      let drained = false
      let settledDone = false
      const drainP = sys.drain('owner-hold').then(() => {
        drained = true
      })
      const settledP = sys.settled().then(() => {
        settledDone = true
      })
      await sleep(15)
      equal(releaseStarted, true, 'short hold cleanup started when state was left')
      equal(
        [drained, settledDone, sys.idle()],
        [false, false, false],
        'drain, settled, and idle wait on short hold cleanup',
      )
      releaseGate.resolve()
      await Promise.all([drainP, settledP])
      equal(
        [drained, settledDone, sys.idle()],
        [true, true, true],
        'drain, settled, and idle settle once cleanup finishes',
      )
      equal(defects, [])
    }

    // 2. Work's async defer held open as work ends (two cleanups, awaited sequentially last-first; result waits; drain/settled/idle wait)
    {
      const { sys, defects } = on(t, kernel)
      const workGate = deferPromise()
      const c2Gate = deferPromise()
      const c1Gate = deferPromise()
      const order = []
      const s = sys.startFor(
        'owner-end',
        's',
        state()({
          data: { result: null },
          run: (run) =>
            run({
              work: async (_input, { defer }) => {
                defer(async () => {
                  order.push('c1-start')
                  await c1Gate.promise
                  order.push('c1-end')
                })
                defer(async () => {
                  order.push('c2-start')
                  await c2Gate.promise
                  order.push('c2-end')
                })
                await workGate.promise
                return 'finished'
              },
              done: (outcome) => ({ data: { result: outcome.ok ? outcome.value : outcome.failure.message } }),
            }),
        }),
      )
      await sleep(10)
      workGate.resolve()
      let settledDone = false
      const settledP = sys.settled().then(() => {
        settledDone = true
      })
      await sleep(15)
      equal(order, ['c2-start'], 'LIFO: second cleanup runs first and first waits for it')
      equal(sys.read(s)?.data.result, null, 'work result is not passed on before cleanups settle')
      equal([settledDone, sys.idle()], [false, false], 'settled and idle wait on defer cleanup as work ends')
      c2Gate.resolve()
      await sleep(15)
      equal(order, ['c2-start', 'c2-end', 'c1-start'], 'first cleanup starts only after second settles')
      equal(sys.read(s)?.data.result, null, 'work result still waits while first cleanup is open')
      equal([settledDone, sys.idle()], [false, false], 'still pending while first cleanup is open')
      c1Gate.resolve()
      await settledP
      equal(order, ['c2-start', 'c2-end', 'c1-start', 'c1-end'])
      equal(sys.read(s)?.data.result, 'finished', 'work result arrives once the last cleanup settles')
      equal([settledDone, sys.idle()], [true, true])
      equal(defects, [])
    }

    // 2b. drain() also stays pending while ending work's async defer is still open
    {
      const { sys, defects } = on(t, kernel)
      const workGate = deferPromise()
      const cleanupGate = deferPromise()
      let cleanupStarted = false
      sys.startFor(
        'owner-end-drain',
        's',
        state()({
          run: (run) =>
            run({
              work: async (_input, { defer }) => {
                defer(async () => {
                  cleanupStarted = true
                  await cleanupGate.promise
                })
                await workGate.promise
                return 'done'
              },
              done: () => {},
            }),
        }),
      )
      await sleep(10)
      workGate.resolve()
      await sleep(10)
      equal(cleanupStarted, true, 'work ended and entered its async defer cleanup')
      let drained = false
      let settledDone = false
      const drainP = sys.drain('owner-end-drain').then(() => {
        drained = true
      })
      const settledP = sys.settled().then(() => {
        settledDone = true
      })
      await sleep(15)
      equal(
        [drained, settledDone, sys.idle()],
        [false, false, false],
        'drain, settled, and idle wait on ending work cleanup',
      )
      cleanupGate.resolve()
      await Promise.all([drainP, settledP])
      equal([drained, settledDone, sys.idle()], [true, true, true])
      equal(defects, [])
    }

    // 3. Work's async defer held open as work is dropped (work returns immediately on abort while cleanup stays open)
    {
      const { sys, defects } = on(t, kernel)
      const cleanupGate = deferPromise()
      let cleanupStarted = false
      const s = sys.startFor(
        'owner-drop',
        's',
        state()({
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              run: (run) =>
                run({
                  work: async (_input, { signal, defer }) => {
                    defer(async () => {
                      cleanupStarted = true
                      await cleanupGate.promise
                    })
                    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(10)
      await sys.send(s, { type: 'LEAVE' })
      let drained = false
      let settledDone = false
      const drainP = sys.drain('owner-drop').then(() => {
        drained = true
      })
      const settledP = sys.settled().then(() => {
        settledDone = true
      })
      await sleep(15)
      equal(cleanupStarted, true, 'dropped work defer cleanup started on abort')
      equal(
        [drained, settledDone, sys.idle()],
        [false, false, false],
        'drain, settled, and idle stay pending until dropped work cleanup settles',
      )
      cleanupGate.resolve()
      await Promise.all([drainP, settledP])
      equal([drained, settledDone, sys.idle()], [true, true, true])
      equal(defects, [])
    }

    await sleep(10)
    equal(unhandled, [], 'no unhandled rejections across pending async cleanups')
  })

  // holds: door.cleanup-waited
  test(`${name}: rejecting async cleanups raise one defect or fail the work with no unhandled rejection`, async (t) => {
    const unhandled = []
    const onUnhandled = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    t.after(() => process.off('unhandledRejection', onUnhandled))

    // 4. Short hold's async cleanup rejects -> one defect, no unhandled rejection
    {
      const { sys, defects } = on(t, kernel)
      const s = sys.start(
        's',
        state()({
          initial: 'open',
          on: { LEAVE: () => ({ at: 'closed' }) },
          states: {
            open: {
              holds: (hold) => ({
                resource: hold(() => async () => {
                  await Promise.resolve()
                  throw new Error('hold release rejected')
                }),
              }),
            },
            closed: {},
          },
        }),
      )
      await sys.settled()
      await sys.send(s, { type: 'LEAVE' })
      await sys.settled()
      equal(defects.length, 1, 'rejecting short hold cleanup raises one defect')
      ok(/hold release rejected/.test(defects[0]), defects[0])
    }

    // 5. Work's async defer rejects as work ends -> fails the work, no defect, no unhandled rejection
    {
      const { sys, defects } = on(t, kernel)
      const ran = []
      const s = sys.start(
        's',
        state()({
          data: { outcome: null },
          run: (run) =>
            run({
              work: async (_input, { defer }) => {
                defer(async () => {
                  await Promise.resolve()
                  ran.push('earlier')
                })
                defer(async () => {
                  await Promise.resolve()
                  throw new Error('defer end rejected')
                })
                return 'ok'
              },
              done: (outcome) => ({ data: { outcome: outcome.ok ? outcome.value : outcome.failure.message } }),
            }),
        }),
      )
      await sys.settled()
      equal(sys.read(s)?.data.outcome, 'defer end rejected', 'rejecting defer on normal end fails the work')
      equal(ran, ['earlier'], 'earlier cleanup still ran and settled after later cleanup rejected')
      equal(defects, [], 'failing work from defer rejection is no defect')
    }

    // 6. Work's async defer rejects as work is dropped -> one defect, no unhandled rejection
    {
      const { sys, defects } = on(t, kernel)
      const ran = []
      const s = sys.start(
        's',
        state()({
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              run: (run) =>
                run({
                  work: async (_input, { signal, defer }) => {
                    defer(async () => {
                      await Promise.resolve()
                      ran.push('earlier')
                    })
                    defer(async () => {
                      await Promise.resolve()
                      throw new Error('defer drop rejected')
                    })
                    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(10)
      await sys.send(s, { type: 'LEAVE' })
      await sys.settled()
      equal(ran, ['earlier'], 'earlier cleanup still ran after later dropped cleanup rejected')
      equal(defects.length, 1, 'rejecting dropped work defer raises one defect')
      ok(/defer drop rejected/.test(defects[0]), defects[0])
    }

    // 7. Rejecting-on-abort dropped work still waits on pending async defer before drain/settled/idle finish
    {
      const { sys, defects } = on(t, kernel)
      const deferPromise = () => {
        let resolve
        let reject
        const promise = new Promise((res, rej) => {
          resolve = res
          reject = rej
        })
        return { promise, resolve, reject }
      }
      const releaseGate = deferPromise()
      let cleanupDone = false
      sys.startFor(
        'owner',
        's',
        state()({
          run: (run) =>
            run({
              work: async (_input, { signal, defer }) => {
                defer(async () => {
                  await releaseGate.promise
                  cleanupDone = true
                })
                await new Promise((_, reject) =>
                  signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
                )
              },
              done: () => {},
            }),
        }),
      )
      await sleep(10)
      let drained = false
      let settled = false
      const draining = sys.drain('owner').then(() => {
        drained = true
      })
      const settling = sys.settled().then(() => {
        settled = true
      })
      await sleep(15)
      equal(cleanupDone, false)
      equal(drained, false, 'drain stays pending while rejecting dropped work waits on async defer')
      equal(settled, false, 'settled stays pending while rejecting dropped work waits on async defer')
      equal(sys.idle(), false, 'idle stays false while rejecting dropped work waits on async defer')
      releaseGate.resolve()
      await draining
      await settling
      equal(cleanupDone, true)
      equal(sys.idle(), true)
      equal(defects, [])
    }

    // 8. Throwing/rejecting work on normal end waits on open async defer before done/drain/settled/idle finish
    {
      const { sys, defects } = on(t, kernel)
      const releaseGate = (() => {
        let resolve
        const promise = new Promise((res) => {
          resolve = res
        })
        return { promise, resolve }
      })()
      let cleanupDone = false
      const s = sys.startFor(
        'owner',
        's',
        state()({
          data: { outcome: 'pending' },
          run: (run) =>
            run({
              work: async (_input, { defer }) => {
                defer(async () => {
                  await releaseGate.promise
                  cleanupDone = true
                })
                await Promise.resolve()
                throw new Error('work failed')
              },
              done: (outcome) => ({ data: { outcome: outcome.ok ? 'ok' : outcome.failure.message } }),
            }),
        }),
      )
      await sleep(15)
      equal(cleanupDone, false)
      equal(sys.read(s)?.data.outcome, 'pending', 'done waits until async defer settles even when work rejects')
      equal(sys.idle(), false, 'idle stays false while failing work async defer is pending')
      let settled = false
      const settling = sys.settled().then(() => {
        settled = true
      })
      await sleep(15)
      equal(settled, false, 'settled stays pending while failing work async defer is pending')
      releaseGate.resolve()
      await settling
      equal(cleanupDone, true)
      equal(sys.read(s)?.data.outcome, 'work failed')
      equal(sys.idle(), true)
      equal(defects, [])
    }

    // 9. Late defer registering an inner async defer and returning a faster-rejecting promise has zero unhandledRejection
    {
      const { sys, defects } = on(t, kernel)
      const innerGate = (() => {
        let resolve
        const promise = new Promise((res) => {
          resolve = res
        })
        return { promise, resolve }
      })()
      const s = sys.start(
        's',
        state()({
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              run: (run) =>
                run({
                  work: async (_input, { signal, defer }) => {
                    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                    defer(() => {
                      defer(() => innerGate.promise)
                      return Promise.reject(new Error('outer-late-boom'))
                    })
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(10)
      await sys.send(s, { type: 'LEAVE' })
      await sleep(15)
      innerGate.resolve()
      await sys.settled()
      equal(defects.length, 1, 'late rejecting defer reports one defect')
      ok(/outer-late-boom/.test(defects[0]), defects[0])
    }

    // 10. Work resolves or rejects, state leaves mid-cleanup, and async defer rejects -> one defect each, zero unhandledRejection
    for (const shouldReject of [false, true]) {
      const { sys, defects } = on(t, kernel)
      const gate = (() => {
        let resolve
        const promise = new Promise((res) => {
          resolve = res
        })
        return { promise, resolve }
      })()
      const s = sys.start(
        's',
        state()({
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              run: (run) =>
                run({
                  work: async (_input, { defer }) => {
                    defer(async () => {
                      await gate.promise
                      throw new Error('mid-cleanup-drop-boom')
                    })
                    if (shouldReject) throw new Error('work-threw-before-leave')
                    return 'ok'
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(10)
      await sys.send(s, { type: 'LEAVE' })
      gate.resolve()
      await sys.settled()
      equal(
        defects.length,
        1,
        `rejecting async defer after mid-cleanup drop (reject=${shouldReject}) raises one defect`,
      )
      ok(/mid-cleanup-drop-boom/.test(defects[0]), defects[0])
    }

    // 11. Promises/A+ non-chaining/sync thenables and throwing `.then` in defer and shortHold are safely assimilated
    {
      const { sys, defects } = on(t, kernel)
      // oxlint-disable-next-line unicorn/no-thenable -- testing Promises/A+ custom thenables
      const thenableWith = (fn) => ({ then: fn })
      const throwingGetter = () =>
        // oxlint-disable-next-line unicorn/no-thenable -- testing throwing .then getter
        Object.defineProperty({}, 'then', {
          get() {
            throw new Error('getter-threw')
          },
        })
      let released = false
      const ran = []
      const s = sys.start(
        's',
        state()({
          data: { normalOutcome: 'pending', throwingThenOutcome: 'pending' },
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              holds: (hold) => ({
                custom: hold(() =>
                  thenableWith((ok) => {
                    setTimeout(
                      () =>
                        ok(() => {
                          released = true
                        }),
                      5,
                    )
                  }),
                ),
              }),
              loads: (load) => ({
                syncThenable: load({
                  work: (_input, { defer }) => {
                    defer(() => {
                      throw new Error('c1-boom')
                    })
                    defer(() =>
                      thenableWith((ok) => {
                        ok(undefined)
                      }),
                    )
                    defer(async () => {
                      await Promise.resolve()
                    })
                    return 'ok'
                  },
                  done: (outcome) => ({ data: { normalOutcome: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
                throwingThen: load({
                  work: (_input, { defer }) => {
                    defer(() => {
                      ran.push('earlier-ran')
                    })
                    defer(throwingGetter)
                    defer(() =>
                      thenableWith(() => {
                        throw new Error('then-threw')
                      }),
                    )
                    return 'ok'
                  },
                  done: (outcome) => ({ data: { throwingThenOutcome: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
              }),
              run: (run) =>
                run({
                  work: async (_input, { signal, defer }) => {
                    defer(() =>
                      thenableWith((ok) => {
                        setTimeout(() => ok(undefined), 5)
                      }),
                    )
                    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(25)
      equal(sys.read(s)?.data.normalOutcome, 'c1-boom', 'error after non-chaining sync thenable is preserved')
      equal(sys.read(s)?.data.throwingThenOutcome, 'then-threw', 'throwing .then fails the work')
      equal(ran, ['earlier-ran'], 'earlier cleanups still run after throwing .then getter/method')
      await sys.send(s, { type: 'LEAVE' })
      await sys.settled()
      equal(released, true, 'shortHold custom non-chaining thenable cleanup runs on release')
      equal(defects, [])
    }

    // 12. Late defer nesting another async defer (both when prior pending is fulfilled and while settleAll awaits it)
    //     never clobbers pending: drain, settled, and idle all wait until the nested cleanup settles
    {
      const { sys, defects } = on(t, kernel)
      const makeGate = () => {
        let resolve
        const promise = new Promise((res) => {
          resolve = res
        })
        return { promise, resolve }
      }
      const firstGate = makeGate()
      const nestedGate = makeGate()
      let nestedDone = false
      const order = []
      sys.startFor(
        'owner-nested-late',
        's',
        state()({
          run: (run) =>
            run({
              work: async (_input, { signal, defer }) => {
                // First async cleanup settles quickly, leaving `pending` fulfilled before late defer runs
                defer(async () => {
                  await Promise.resolve()
                  order.push('initial')
                })
                await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                await sleep(5)
                // Late defer synchronously registers a nested async defer (must not be clobbered by outer pending)
                defer(() => {
                  order.push('late-outer')
                  defer(async () => {
                    order.push('late-first-start')
                    await firstGate.promise
                    // While `settleAll` is awaiting `firstGate`, queue a second nested async defer
                    defer(async () => {
                      order.push('late-second-start')
                      await nestedGate.promise
                      nestedDone = true
                      order.push('late-second-end')
                    })
                    order.push('late-first-end')
                  })
                })
              },
              done: () => {},
            }),
        }),
      )
      await sleep(10)
      let drained = false
      let settled = false
      const drainP = sys.drain('owner-nested-late').then(() => {
        drained = true
      })
      const settledP = sys.settled().then(() => {
        settled = true
      })
      await sleep(20)
      equal(nestedDone, false)
      equal([drained, settled, sys.idle()], [false, false, false], 'drain/settled/idle wait on nested late defer')
      firstGate.resolve()
      await sleep(15)
      equal(nestedDone, false)
      equal(
        [drained, settled, sys.idle()],
        [false, false, false],
        'settleAll keeps waiting on a second nested late defer queued while awaiting the first',
      )
      nestedGate.resolve()
      await Promise.all([drainP, settledP])
      equal(nestedDone, true)
      equal([drained, settled, sys.idle()], [true, true, true])
      equal(order, [
        'initial',
        'late-outer',
        'late-first-start',
        'late-first-end',
        'late-second-start',
        'late-second-end',
      ])
      equal(defects, [])
    }

    // 13. A defer registered while cleanups are actively draining joins the LIFO pass and fails the work (not a defect)
    {
      const { sys, defects } = on(t, kernel)
      const order = []
      const s = sys.start(
        's',
        state()({
          data: { outcome: 'pending' },
          run: (run) =>
            run({
              work: async (_input, { defer }) => {
                defer(() => {
                  order.push('c1')
                })
                defer(async () => {
                  order.push('c2-start')
                  await Promise.resolve()
                  const undo = defer(() => {
                    order.push('unregistered-during-drain')
                  })
                  undo()
                  defer(async () => {
                    order.push('c2-nested')
                    await Promise.resolve()
                    throw new Error('nested-draining-boom')
                  })
                  order.push('c2-end')
                })
                return 'ok'
              },
              done: (outcome) => ({ data: { outcome: outcome.ok ? 'ok' : outcome.failure.message } }),
            }),
        }),
      )
      await sys.settled()
      equal(order, ['c2-start', 'c2-end', 'c2-nested', 'c1'], 'nested defer joins active LIFO drain before c1')
      equal(sys.read(s)?.data.outcome, 'nested-draining-boom', 'nested draining rejection fails the work')
      equal(defects, [], 'normal-end nested draining rejection is work failure, not a defect')
    }

    // 14. Function thenables, throwing .then getter in shortHold, self-cyclic thenable, and double-settling thenable
    {
      const { sys, defects } = on(t, kernel)
      let fnReleased = false
      let releaseFnDefer
      const fnThenable = (fn) => {
        const callable = () => {}
        // oxlint-disable-next-line unicorn/no-thenable -- testing function thenables
        callable.then = fn
        return callable
      }
      const throwingGetter = () =>
        // oxlint-disable-next-line unicorn/no-thenable -- testing throwing .then getter in shortHold
        Object.defineProperty({}, 'then', {
          get() {
            throw new Error('shorthold-getter-boom')
          },
        })
      const s = sys.start(
        's',
        state()({
          data: {
            cycleOutcome: 'pending',
            indirectCycleOutcome: 'pending',
            doubleOutcome: 'pending',
            fnOutcome: 'pending',
          },
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              holds: (hold) => ({
                fnHold: hold(() =>
                  fnThenable((ok) => {
                    setTimeout(
                      () =>
                        ok(() => {
                          fnReleased = true
                        }),
                      5,
                    )
                  }),
                ),
                badHold: hold(() => throwingGetter()),
              }),
              loads: (load) => ({
                fnDefer: load({
                  work: (_input, { defer }) => {
                    defer(() =>
                      fnThenable((ok) => {
                        releaseFnDefer = () => ok(undefined)
                      }),
                    )
                    return 'fn-ok'
                  },
                  done: (outcome) => ({ data: { fnOutcome: outcome.ok ? outcome.value : outcome.failure.message } }),
                }),
                cyclicDefer: load({
                  work: (_input, { defer }) => {
                    defer(() => {
                      const self = {}
                      // oxlint-disable-next-line unicorn/no-thenable -- testing self-cyclic thenable
                      self.then = (ok) => ok(self)
                      return self
                    })
                    return 'never'
                  },
                  done: (outcome) => ({ data: { cycleOutcome: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
                indirectCyclicDefer: load({
                  work: (_input, { defer }) => {
                    defer(() => {
                      const a = {}
                      const b = {}
                      // oxlint-disable-next-line unicorn/no-thenable -- testing multi-node thenable cycle
                      a.then = (ok) => ok(b)
                      // oxlint-disable-next-line unicorn/no-thenable -- testing multi-node thenable cycle
                      b.then = (ok) => ok(a)
                      return a
                    })
                    return 'never'
                  },
                  done: (outcome) => ({ data: { indirectCycleOutcome: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
                doubleSettle: load({
                  work: (_input, { defer }) => {
                    defer(() =>
                      fnThenable((ok, err) => {
                        ok(undefined)
                        err(new Error('ignored-second-settle'))
                      }),
                    )
                    return 'double-ok'
                  },
                  done: (outcome) => ({
                    data: { doubleOutcome: outcome.ok ? outcome.value : outcome.failure.message },
                  }),
                }),
              }),
            },
            done: {},
          },
        }),
      )
      await sleep(25)
      equal(sys.read(s)?.data.fnOutcome, 'pending', 'work waits on function thenable returned by defer')
      equal(typeof releaseFnDefer, 'function', 'function thenable .then was invoked by defer')
      releaseFnDefer()
      await sleep(10)
      equal(sys.read(s)?.data.fnOutcome, 'fn-ok', 'function thenable in defer settles cleanly')
      ok(/cycle/i.test(sys.read(s)?.data.cycleOutcome ?? ''), sys.read(s)?.data.cycleOutcome)
      ok(/cycle/i.test(sys.read(s)?.data.indirectCycleOutcome ?? ''), sys.read(s)?.data.indirectCycleOutcome)
      equal(sys.read(s)?.data.doubleOutcome, 'double-ok', 'adopt enforces once-semantics on double-settling thenable')
      await sys.send(s, { type: 'LEAVE' })
      await sys.settled()
      equal(fnReleased, true, 'function thenable in shortHold runs its cleanup on release')
      equal(defects.length, 1, 'throwing .then getter in shortHold raises one defect')
      ok(/shorthold-getter-boom/.test(defects[0]), defects[0])
    }

    // 15. Recursive thenable unwrapping in adopt (thenable resolving to a second pending promise)
    {
      const { sys, defects } = on(t, kernel)
      let resolveInner
      const inner = new Promise((res) => {
        resolveInner = res
      })
      const s = sys.start(
        's',
        state()({
          data: { outcome: 'pending' },
          run: (run) =>
            run({
              work: (_input, { defer }) => {
                // oxlint-disable-next-line unicorn/no-thenable -- testing recursive thenable unwrapping
                defer(() => ({ then: (ok) => ok(inner) }))
                return 'unwrapped'
              },
              done: (outcome) => ({ data: { outcome: outcome.ok ? outcome.value : outcome.failure.message } }),
            }),
        }),
      )
      await sleep(15)
      equal(sys.read(s)?.data.outcome, 'pending', 'work waits for inner promise unwrapped from custom thenable')
      equal(sys.idle(), false)
      resolveInner()
      await sys.settled()
      equal(sys.read(s)?.data.outcome, 'unwrapped')
      equal(sys.idle(), true)
      equal(defects, [])
    }

    // 16. Re-entrant synchronous work-thenable settlement during cleanups.run() or drainAsync()'s initial pass
    //     still holds drain, settled, and idle open until all async cleanups finish (Probes A1, A2, A3)
    for (const variant of ['single', 'two-lifo', 'sync-thenable-first']) {
      const { sys, defects } = on(t, kernel)
      let releaseCleanup
      const cleanupPromise = new Promise((res) => {
        releaseCleanup = res
      })
      let cleanupDone = false
      let triggerWork
      sys.startFor(
        `owner-reentrant-${variant}`,
        's',
        state()({
          run: (run) =>
            run({
              work: (_input, { defer }) => {
                if (variant === 'single') {
                  defer(() => {
                    triggerWork('work-ended')
                    return cleanupPromise.then(() => {
                      cleanupDone = true
                    })
                  })
                } else if (variant === 'two-lifo') {
                  defer(() =>
                    cleanupPromise.then(() => {
                      cleanupDone = true
                    }),
                  )
                  defer(() => {
                    triggerWork('work-ended')
                  })
                } else {
                  defer(() =>
                    cleanupPromise.then(() => {
                      cleanupDone = true
                    }),
                  )
                  defer(() => ({
                    // oxlint-disable-next-line unicorn/no-thenable -- testing sync thenable triggering work settlement
                    then: (ok) => {
                      triggerWork('work-ended')
                      ok(undefined)
                    },
                  }))
                }
                return {
                  // oxlint-disable-next-line unicorn/no-thenable -- testing re-entrant synchronous work thenable
                  then: (ok) => {
                    triggerWork = ok
                  },
                }
              },
              done: () => {},
            }),
        }),
      )
      await sleep(10)
      let drained = false
      let settled = false
      const drainP = sys.drain(`owner-reentrant-${variant}`).then(() => {
        drained = true
      })
      const settledP = sys.settled().then(() => {
        settled = true
      })
      await sleep(15)
      equal(cleanupDone, false, `${variant}: cleanup still pending`)
      equal(
        [drained, settled, sys.idle()],
        [false, false, false],
        `${variant}: drain/settled/idle stay pending across re-entrant work settlement`,
      )
      releaseCleanup()
      await Promise.all([drainP, settledP])
      equal(cleanupDone, true, `${variant}: cleanup finished`)
      equal([drained, settled, sys.idle()], [true, true, true])
      equal(defects, [])
    }

    // 17. Null returns from work/defer and throwing .then getters across cleanups.run, drainAsync, late add, and work
    {
      const { sys, defects } = on(t, kernel)
      const throwingGetter = (msg) =>
        // oxlint-disable-next-line unicorn/no-thenable -- testing throwing .then getter
        Object.defineProperty({}, 'then', {
          get() {
            throw new Error(msg)
          },
        })
      const s = sys.start(
        's',
        state()({
          data: {
            nullWork: 'pending',
            runGetter: 'pending',
            drainGetter: 'pending',
            workGetter: 'pending',
          },
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              loads: (load) => ({
                nullRet: load({
                  work: (_input, { defer }) => {
                    defer(() => null)
                    return null
                  },
                  done: (outcome) => ({ data: { nullWork: outcome.ok ? outcome.value : outcome.failure.message } }),
                }),
                runGetterOnly: load({
                  work: (_input, { defer }) => {
                    defer(() => throwingGetter('run-getter-boom'))
                    return 'ok'
                  },
                  done: (outcome) => ({ data: { runGetter: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
                drainGetterSecond: load({
                  work: (_input, { defer }) => {
                    defer(() => throwingGetter('drain-getter-boom'))
                    defer(async () => {
                      await Promise.resolve()
                    })
                    return 'ok'
                  },
                  done: (outcome) => ({ data: { drainGetter: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
                workGetterRet: load({
                  work: () => throwingGetter('work-getter-boom'),
                  done: (outcome) => ({ data: { workGetter: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
              }),
              run: (run) =>
                run({
                  work: async (_input, { signal, defer }) => {
                    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                    defer(() => throwingGetter('late-getter-boom'))
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(20)
      equal(sys.read(s)?.data.nullWork, null, 'null returned from work and defer is a plain value')
      equal(sys.read(s)?.data.runGetter, 'run-getter-boom', 'throwing .then getter in cleanups.run fails work')
      equal(sys.read(s)?.data.drainGetter, 'drain-getter-boom', 'throwing .then getter in drainAsync fails work')
      equal(sys.read(s)?.data.workGetter, 'work-getter-boom', 'throwing .then getter from work fails with its error')
      await sys.send(s, { type: 'LEAVE' })
      await sys.settled()
      equal(defects.length, 1, 'throwing .then getter in late defer raises one defect')
      ok(/late-getter-boom/.test(defects[0]), defects[0])
    }

    // 18. Late defer queued behind a pending late cleanup can be unregistered; sync throw before async cleanup
    //     is preserved as the work's failure; sync throw inside late defer raises one defect
    {
      const { sys, defects } = on(t, kernel)
      let releaseLate1
      const late1Gate = new Promise((res) => {
        releaseLate1 = res
      })
      const log = []
      const s = sys.start(
        's',
        state()({
          data: { syncThenAsync: 'pending' },
          initial: 'active',
          on: { LEAVE: () => ({ at: 'done' }) },
          states: {
            active: {
              loads: (load) => ({
                syncBeforeAsync: load({
                  work: (_input, { defer }) => {
                    defer(async () => {
                      await Promise.resolve()
                      log.push('async-after-sync-throw')
                    })
                    defer(() => {
                      throw new Error('sync-first-boom')
                    })
                    return 'ok'
                  },
                  done: (outcome) => ({ data: { syncThenAsync: outcome.ok ? 'ok' : outcome.failure.message } }),
                }),
              }),
              run: (run) =>
                run({
                  work: async (_input, { signal, defer }) => {
                    await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
                    defer(async () => {
                      log.push('late1-start')
                      await late1Gate
                      log.push('late1-end')
                    })
                    const takeBack = defer(() => {
                      log.push('late2-should-not-run')
                    })
                    takeBack()
                    defer(() => {
                      throw new Error('late-sync-boom')
                    })
                  },
                  done: () => {},
                }),
            },
            done: {},
          },
        }),
      )
      await sleep(15)
      equal(sys.read(s)?.data.syncThenAsync, 'sync-first-boom', 'sync throw before async cleanup is preserved')
      await sys.send(s, { type: 'LEAVE' })
      await sleep(10)
      releaseLate1()
      await sys.settled()
      equal(log, ['async-after-sync-throw', 'late1-start', 'late1-end'], 'taken-back queued late defer never ran')
      equal(defects.length, 1, 'synchronous throw in late defer raises one defect')
      ok(/late-sync-boom/.test(defects[0]), defects[0])
    }

    await sleep(15)
    equal(unhandled, [], 'zero unhandled rejections across all async cleanup cases')
  })

  // holds: work.signal-aborts-on-close
  test(`${name}: the signal of every kind of work is aborted when its system closes`, async (t) => {
    const { sys, defects } = on(t, kernel)
    const saw = new Set()
    /** Work that runs until its own signal says it was dropped. */
    const watching =
      (what) =>
      async (_input, { signal }) => {
        while (!signal.aborted) await sleep(2)
        saw.add(what)
      }
    const s = sys.start(
      's',
      state()({
        data: {},
        run: (run) => run({ work: watching('its own work') }),
        loads: (load) => ({ read: load({ work: watching('a read'), done: () => {} }) }),
        calls: ({ single }) => ({ job: single({ work: watching('a call’s work'), done: () => {} }) }),
        on: { KICK: (_event, { call }) => void call('job', undefined) },
        answers: (answer) => ({
          SLOW: answer({ work: watching('an answer’s work'), done: () => 'done' }),
          DIRECT: answer({ work: watching('a direct answer’s work') }),
        }),
      }),
    )
    await sys.send(s, { type: 'KICK' })
    const asked = [sys.ask(s, 'SLOW', undefined), sys.ask(s, 'DIRECT', undefined)]
    await sleep(10)
    equal(saw.size, 0, 'nothing is dropped while its state runs')
    sys.close('the check closed it')
    await Promise.all(asked.map((one) => one.outcome))
    await sys.settled()
    for (let tries = 0; saw.size < 5 && tries < 100; tries++) await sleep(5)
    equal(
      [...saw].toSorted(),
      ['a call’s work', 'a direct answer’s work', 'a read', 'an answer’s work', 'its own work'],
      'each saw its own signal aborted, with nothing of the system’s beside it',
    )
    equal(defects, [], 'with no defect')
  })

  // holds: answer.forward-progress
  test(`${name}: what is reported to a forwarded ask reaches whoever asked it, from a state or a peer`, async (t) => {
    const here = on(t, kernel)
    const there = on(t, kernel)
    here.sys.attach(there.sys.port)
    /** Work that reports twice and then answers. */
    const slow = (answer) =>
      answer({
        work: async (_input, { progress }) => {
          progress('half')
          await sleep(5)
          progress('all')
          await sleep(5)
          return 'saved'
        },
        done: (outcome) => (outcome.ok ? outcome.value : 'failed'),
      })
    const far = state()({
      data: {},
      answers: (answer) => ({ HERE: slow(answer), THERE: slow(answer) }),
    })
    here.sys.start('far', far)
    // A name runs here or is a peer, never both
    there.sys.start('remote', far)
    const near = here.sys.start(
      'near',
      state()({
        data: {},
        answers: {
          HERE: (_args, { forward }) => forward('far'),
          THERE: (_args, { forward }) => forward({ peer: 'remote' }),
        },
      }),
    )
    for (const name of ['HERE', 'THERE']) {
      const got = []
      const outcome = await here.sys.ask(near, name, undefined, (updates) => void got.push(...updates)).outcome
      equal(
        [outcome, got],
        [{ ok: true, value: 'saved' }, ['half', 'all']],
        `${name}: each update, in order, then the answer`,
      )
    }
    equal([here.defects, there.defects], [[], []], 'with no defect')
  })

  // holds: answer.forward-progress
  test(`${name}: what a peer reports after it has answered a forwarded ask is not heard, at once or later`, async (t) => {
    const { sys, defects } = on(t, kernel)
    let later
    sys.attach({
      tell() {},
      follow: () => () => {},
      ask: (_to, _name, _args, progress, done) => {
        progress(['first'])
        done({ ok: true, value: 'v' })
        progress(['at once'])
        progress(['and again'])
        later = new Promise((settle) =>
          setTimeout(() => {
            progress(['later'])
            settle()
          }, 5),
        )
        return () => {}
      },
    })
    const near = sys.start(
      'near',
      state()({ data: {}, answers: { Q: (_args, { forward }) => forward({ peer: 'far' }) } }),
    )
    const got = []
    const outcome = await sys.ask(near, 'Q', undefined, (updates) => void got.push(...updates)).outcome
    await later
    await sys.settled()
    equal(
      [outcome, got],
      [{ ok: true, value: 'v' }, ['first']],
      'what it reported before its answer, and nothing after',
    )
    equal(defects, [], 'with no defect')
  })

  // holds: host.callbacks-contained
  // holds: publish.reentry-waits
  test(`${name}: a callback that throws ends nothing early, and what one sends waits for the step to have left`, async (t) => {
    const faults = []
    const called = new Set()
    const order = []
    const fail = (what) => {
      called.add(what)
      throw new Error(`${what} threw`)
    }
    const store = sqliteStore()
    t.after(() => store.close())
    let again = 0
    const sys = runtime(kernel)({
      clock,
      volatile: (run) => run(),
      onDefect: () => fail('defect'),
      log: (step) => {
        order.push(`step ${step.number}`)
        fail('log')
      },
      trace: () => fail('trace'),
      onFault: (error) => {
        faults.push(error.message)
        fail('fault')
      },
    })
    t.after(() => sys.close())
    const s = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: {
          PUT: (_event, { data, tell }) => (tell({ peer: 'window' }, { type: 'CHANGED' }), { data: { n: data.n + 1 } }),
          BAD: () => {
            throw new Error('the handler failed')
          },
        },
      }),
    )
    sys.peer('window', () => {
      order.push('told')
      if (again < 2) {
        again += 1
        const before = sys.read(s)?.data.n
        sys.send(s, { type: 'PUT' })
        equal(sys.read(s)?.data.n, before, 'what a callback sends is not taken while the step that called it leaves')
      }
      fail('peer')
    })
    sys.subscribe(() => fail('subscriber'))
    sys.send(s, { type: 'PUT' })
    sys.send(s, { type: 'BAD' })
    sys.send(s, { type: 'NOPE' })
    await sys.settled()
    equal(sys.read(s)?.data.n, 3, 'every step was taken, the two a callback sent with them')
    equal(
      [...called].sort(),
      ['defect', 'fault', 'log', 'peer', 'subscriber', 'trace'],
      'every callback was called, and threw',
    )
    ok(faults.length >= 6 && faults.every((message) => message.endsWith(' threw')), 'each throw was told as a fault')
    const told = order.flatMap((entry, at) => (entry === 'told' ? [at] : []))
    equal(told.length, 3, 'the peer was told of each put')
    equal(
      order.filter((entry) => entry.startsWith('step')),
      order.filter((entry) => entry.startsWith('step')).toSorted((a, b) => a.slice(5) - b.slice(5)),
      'and the steps are logged in the order they were taken',
    )
  })

  // holds: work.asks-a-peer
  test(`${name}: work in one system asks a state of another, is answered once that is durable, and gives up with it`, async (t) => {
    const window = runtime(kernel)({ name: 'window', clock, volatile: (run) => run() })
    const { sys: backend, store, defects } = on(t, kernel)
    t.after(() => window.close())
    window.attach(backend.port)
    const dropped = Promise.withResolvers()
    const slowEnded = Promise.withResolvers()
    backend.start(
      'notes',
      state()({
        data: {},
        answers: (answer) => ({
          PUT: (args) => (store.put('n', args.n), args.n),
          SLOW: answer({
            work: async (_input, { signal }) => {
              await new Promise((aborted) => signal.addEventListener('abort', aborted, { once: true }))
              dropped.resolve('the backend’s work was told to stop')
            },
            done: () => 'never',
          }),
        }),
      }),
    )
    const seen = []
    const page = window.start(
      'page',
      state()({
        data: { put: null },
        initial: 'open',
        states: {
          open: {
            loads: (load) => ({
              put: load({
                work: async (_input, { ask }) => {
                  const put = await ask({ peer: 'notes' }, 'PUT', { n: 7 })
                  seen.push([store.get('n'), store.durable() >= store.committed()])
                  return put
                },
                done: (outcome) => ({ data: { put: outcome.ok ? outcome.value : null } }),
              }),
              slow: load({
                work: async (_input, { ask }) =>
                  void slowEnded.resolve(await ask({ peer: 'notes' }, 'SLOW', undefined)),
                done: () => {},
              }),
            }),
            on: { SHUT: () => ({ at: 'shut' }) },
          },
          shut: {},
        },
      }),
    )
    await shownOnce(window, page, (shown) => shown?.data.put !== null)
    equal(window.read(page)?.data.put, { ok: true, value: 7 }, 'the other system answered')
    equal(seen, [[7, true]], 'and its answer left only once what it wrote was durable')
    window.send(page, { type: 'SHUT' })
    const [ended, told] = await Promise.all([slowEnded.promise, dropped.promise])
    equal(ended.failure?.kind, 'abandoned', 'work that is dropped has its ask end as abandoned')
    equal(told, 'the backend’s work was told to stop', 'and the system it asked aborts what was answering it')
    equal(defects, [], 'with no defect')
  })

  // holds: work.reports-a-defect
  test(`${name}: work a state leaves reports what it could not undo, and the runtime hears it as a defect`, async (t) => {
    const { sys, defects } = on(t, kernel)
    const s = sys.start(
      'lock',
      state()({
        data: {},
        initial: 'held',
        states: {
          held: {
            run: (run) =>
              run({
                work: async (_input, { signal, defect }) => {
                  while (!signal.aborted) await sleep(2)
                  defect(new Error('could not unlock'))
                },
                done: () => {},
              }),
            on: { LET_GO: () => ({ at: 'free' }) },
          },
          free: {},
        },
      }),
    )
    await sleep(10)
    equal(defects, [], 'nothing is reported while the work runs')
    sys.send(s, { type: 'LET_GO' })
    await sys.settled()
    equal(defects.length, 1, defects.join('; '))
    ok(/the work of lock failed outside its outcome: could not unlock/.test(String(defects[0])), String(defects[0]))
  })

  // holds: package.called-unbound
  test(`${name}: a port is an object, and a peer and an attached system alike call its members as its methods`, async (t) => {
    /** A port written as a class: each member reads what it keeps from the port it is called on. */
    class Window {
      told = []
      asked = []
      followed = []
      tell(to, event, how) {
        this.told.push([to, event.type, how?.origin?.system])
      }
      ask(to, name, args, _progress, done) {
        this.asked.push([to, name, args])
        queueMicrotask(() => done({ ok: true, value: this.asked.length }))
        return () => {}
      }
      follow(feature, view, _args, rows) {
        this.followed.push([feature, view])
        queueMicrotask(() => rows(this.followed.length))
        return () => {}
      }
    }
    const defects = []
    // A member called without its port throws, which is a fault, or a defect where a step saw it: the wait below ends
    // on the first of either
    const faulted = Promise.withResolvers()
    const make = (side) =>
      runtime(kernel)({
        name: side,
        clock,
        volatile: (run) => run(),
        onDefect: (defect) => (defects.push(defect.message), faulted.reject(new Error(defect.message))),
        onFault: (error, what) => faulted.reject(new Error(`a fault in ${what}`, { cause: error })),
      })
    const [peered, attached] = [make('peered'), make('attached')]
    t.after(() => (peered.close(), attached.close()))
    const [asPeer, asAttached] = [new Window(), new Window()]
    peered.peer('window', asPeer)
    attached.attach(asAttached)
    const telling = { TELL: (_event, { tell }) => (tell({ peer: 'window' }, { type: 'HELLO' }), {}) }
    const told = peered.start('told', state()({ data: {}, on: telling }))
    const using = attached.start(
      'using',
      state()({
        data: { answer: null, rows: null },
        initial: 'open',
        states: {
          open: {
            on: telling,
            loads: (load) => ({
              answer: load({
                work: async (_input, { ask }) => ask({ peer: 'window' }, 'GET', 7),
                done: (outcome) => ({ data: { answer: outcome.ok ? outcome.value : outcome.failure.kind } }),
              }),
            }),
            follows: (follow) => ({
              rows: follow({ feature: 'notes', view: 'all', updated: (rows) => ({ data: { rows } }) }),
            }),
          },
        },
      }),
    )
    await peered.send(told, { type: 'TELL' })
    await attached.send(using, { type: 'TELL' })
    await Promise.race([
      shownOnce(attached, using, (shown) => shown?.data.answer !== null && shown?.data.rows !== null),
      faulted.promise,
    ])
    equal(asPeer.told, [['window', 'HELLO', 'peered']], 'a peer that is a port is told through its own method')
    equal(
      [asAttached.told, asAttached.asked, asAttached.followed],
      [[['window', 'HELLO', 'attached']], [['window', 'GET', 7]], [['notes', 'all']]],
      'and an attached port is told, asked and followed through its own',
    )
    equal(attached.read(using)?.data, { answer: { ok: true, value: 1 }, rows: 1 }, 'its answer and its rows arrived')
    equal(defects, [], 'with no defect')
  })

  // holds: package.called-unbound
  test(`${name}: a peer that is a function is called with no \`this\``, async (t) => {
    const sys = runtime(kernel)({ clock, volatile: (run) => run() })
    t.after(() => sys.close())
    const seen = []
    sys.peer('log', function (event) {
      seen.push([event.type, this])
    })
    const s = sys.start(
      's',
      state()({ data: {}, on: { TELL: (_event, { tell }) => (tell({ peer: 'log' }, { type: 'LINE' }), {}) } }),
    )
    await sys.send(s, { type: 'TELL' })
    equal(seen, [['LINE', undefined]])
  })

  // holds: log.carries-no-payload
  test(`${name}: two systems joined by their ports tie their logs by system and step, and nothing they said`, async (t) => {
    const logs = { window: [], backend: [] }
    const make = (side) =>
      runtime(kernel)({
        name: side,
        clock,
        volatile: (run) => run(),
        log: (step, from) => void logs[side].push({ number: step.number, from }),
      })
    const [window, backend] = [make('window'), make('backend')]
    t.after(() => (window.close(), backend.close()))
    const carried = []
    // The transport between them: it carries what a port is handed, which is all the other side is given
    const wire = (port) => ({
      tell: (to, event, how) => (carried.push(how), port.tell(to, event, how)),
      ask: (to, name, args, progress, done, how) => (carried.push(how), port.ask(to, name, args, progress, done, how)),
      follow: port.follow,
    })
    window.attach(wire(backend.port))
    backend.start(
      'notes',
      state()({
        data: { got: null },
        on: { SAVE: (event) => ({ data: { got: event.secret } }) },
        answers: { GET: () => ({ secret: 'answered' }) },
      }),
    )
    const asks = backend.port
    const page = window.start(
      'page',
      state()({
        data: { answer: null },
        on: { GO: (_event, { tell }) => tell({ peer: 'notes' }, { type: 'SAVE', secret: 'told' }) },
        loads: (load) => ({
          got: load({
            work: () => new Promise((resolve) => asks.ask('notes', 'GET', { secret: 'asked' }, () => {}, resolve)),
            done: (outcome) => ({ data: { answer: outcome.ok ? outcome.value : null } }),
          }),
        }),
      }),
    )
    window.send(page, { type: 'GO' })
    await Promise.all([window.settled(), backend.settled()])
    await window.settled()
    equal(backend.read(backend.at('notes'))?.data.got, 'told', 'the backend was told')
    equal(window.read(page)?.data.answer?.value, { secret: 'answered' }, 'and answered the window')
    const ties = carried.filter((how) => how?.origin !== undefined).map((how) => how.origin)
    equal(ties.length, 1, 'what the window told carried the step that told it')
    for (const tie of ties) {
      equal(Reflect.ownKeys(tie).sort(), ['step', 'system'], 'a tie holds a system and a step, and no more')
      equal([tie.system, typeof tie.step, Object.isFrozen(tie)], ['window', 'number', true], 'as a name and a number')
      ok(!JSON.stringify(tie).includes('secret'), 'and nothing of an event, an ask’s arguments or an answer')
      ok(
        logs.window.some(({ number }) => number === tie.step),
        'the step it names is one the window logged',
      )
    }
    equal(
      logs.backend.filter(({ from }) => from !== undefined).map(({ from }) => from),
      ties,
      'the backend logs the step the window caused with its tie',
    )
    ok(
      logs.window.every(({ from }) => from === undefined),
      'and the window’s own steps have none',
    )
  })
}

for (const [name, kernel] of kernels) {
  // holds: host.delivery-wraps-its-steps
  test(`${name}: an answer whose work runs on real promises reads its ask’s delivery as it prepares and when done`, async (t) => {
    let inside
    const deliver = (delivery, run) => {
      const was = inside
      inside = delivery
      try {
        return run()
      } finally {
        inside = was
      }
    }
    // The first step that leaves sends an event, which waits its turn behind what is leaving and is delivered as none
    let sendOnce
    const log = () => {
      sendOnce?.()
      sendOnce = undefined
    }
    const { sys, store, defects } = on(t, kernel, { deliver, log })
    const read = []
    const s = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: { PUT: (_event, { data }) => (read.push(['put', inside]), store.put('n', 1), { data: { n: data.n + 1 } }) },
        answers: (answer) => ({
          SAVE: answer({
            prepare: (args) => (read.push([`prepare ${args}`, inside]), store.put(args, 1), args),
            work: async (input) => (await sleep(5), input),
            done: (outcome, { args }) => (read.push([`done ${args}`, inside]), outcome.ok ? outcome.value : 'failed'),
          }),
        }),
      }),
    )
    const port = new Promise((resolve) => {
      sys.port.ask('s', 'SAVE', 'port', () => {}, resolve, { delivery: 'window one' })
    })
    sendOnce = () => void sys.send(s, { type: 'PUT' })
    const direct = sys.ask(s, 'SAVE', 'direct', undefined, { delivery: 'window two' })
    equal(
      [await port, await direct],
      [
        { ok: true, value: 'port' },
        { ok: true, value: 'direct' },
      ],
    )
    await sys.settled()
    equal(
      read.sort(([a], [b]) => (a < b ? -1 : 1)),
      [
        ['done direct', 'window two'],
        ['done port', 'window one'],
        ['prepare direct', 'window two'],
        ['prepare port', 'window one'],
        ['put', undefined],
      ],
      'each read the delivery of its own ask, and the event none',
    )
    equal([inside, defects], [undefined, []])
  })

  // holds: host.progress-once-a-frame
  test(`${name}: what work reports between two frames is one step, on real promises and frames`, async (t) => {
    const frames = []
    // The work reports again only once a frame has run, so what it reports falls either side of one
    const framed = Promise.withResolvers()
    const { sys, defects } = on(t, kernel, {
      frame: (run) => void setTimeout(() => (frames.push('frame'), run(), framed.resolve()), 10),
      log: (step) => void (step.began === 'progress' && frames.push(step.handled.length)),
    })
    const s = sys.start(
      's',
      state()({
        data: { took: [] },
        run: (run) =>
          run({
            work: async (_input, { progress }) => {
              for (const update of ['a', 'b', 'c']) progress(update)
              await framed.promise
              progress('d')
              progress('e')
              return 'done'
            },
            progress: (update, { data }) => ({ data: { took: [...data.took, update] } }),
            done: (_outcome, { data }) => ({ data: { took: [...data.took, 'done'] } }),
          }),
      }),
    )
    await sys.settled()
    equal(sys.read(s)?.data.took, ['a', 'b', 'c', 'd', 'e', 'done'], 'every update reached the state, in order')
    equal(
      frames.filter((one) => typeof one === 'number'),
      [3, 2],
      'what was reported before each frame was one step, the updates of each its handlers',
    )
    equal(defects, [])
  })

  // holds: host.send-settles-when-its-step-left
  test(`${name}: what is sent settles once its step has left, so a reader is shown it though the store lagged`, async (t) => {
    const { sys, store, defects } = on(t, kernel)
    const s = sys.start('s', counter(store))
    sys.peer('window', () => {})
    for (let put = 1; put <= 3; put += 1) {
      const sent = sys.send(s, { type: 'PUT' })
      ok(sys.read(s)?.data.n < put, 'as it is sent the step has not left')
      await sent
      equal(sys.read(s)?.data.n, put, 'and once it settles a reader is shown it')
      ok(store.durable() >= put, 'which the store had made durable')
    }
    equal(defects, [])
  })

  // holds: host.store-runs-step
  test(`${name}: PR #243 1.1 & 1.2: SQLite throw after COMMIT rejects send with CommitFailed, closes system, and refuses a second PUT`, async (t) => {
    const { sys, store, defects } = on(t, kernel)
    const closed = []
    sys.onClose((why) => void closed.push(why))
    let runs = 0
    const s = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => {
            runs += 1
            store.put('n', data.n + 1)
            return { data: { n: data.n + 1 } }
          },
        },
      }),
    )
    await sys.settled()

    const boom = new Error('after COMMIT threw')
    store.failNext({ when: 'after', mode: 'throw', error: boom })
    await rejects(
      () => sys.send(s, { type: 'PUT' }),
      (err) => err instanceof CommitFailed && err.kind === 'unknown' && err.cause === boom,
    )
    equal(sys.closed(), true, 'system is closed after unknown commit')
    equal(sys.read(s)?.data.n, 0, 'displayed state stayed at before-step')
    equal(store.get('n'), 1, 'SQLite kept the row committed before the throw')
    equal(defects.length, 1, 'one defect reported')
    equal(closed.length, 1)
    ok(closed[0].startsWith('unknown: '), 'onClose reports unknown')

    // Case 1.2: a second PUT is not taken
    const beforeRuns = runs
    await sys.send(s, { type: 'PUT' })
    equal(runs, beforeRuns, 'second PUT was not taken after close')
  })

  // holds: host.store-runs-step
  test(`${name}: PR #243 1.3: SQLite throw before COMMIT rolls back cleanly with no open transaction and refuses a second PUT`, async (t) => {
    const { sys, store, defects } = on(t, kernel)
    const closed = []
    sys.onClose((why) => void closed.push(why))
    let runs = 0
    const s = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => {
            runs += 1
            store.put('n', data.n + 1)
            return { data: { n: data.n + 1 } }
          },
        },
      }),
    )
    await sys.settled()

    const boom = new Error('before COMMIT threw')
    store.failNext({ when: 'before', mode: 'throw', error: boom })
    await rejects(
      () => sys.send(s, { type: 'PUT' }),
      (err) => err instanceof CommitFailed && err.kind === 'unknown' && err.cause === boom,
    )
    equal(sys.closed(), true)
    equal(sys.read(s)?.data.n, 0)
    equal(store.get('n'), undefined, 'rolled back cleanly before COMMIT')
    equal(defects.length, 1)
    ok(closed[0].startsWith('unknown: '))

    // Verify no open SQLite transaction was left behind: a fresh step on the store works cleanly
    const check = store.step(() => {
      store.put('probe', 42)
    })
    equal(check.kind, 'committed')
    equal(store.get('probe'), 42)

    // And the closed system refuses a second PUT
    const beforeRuns = runs
    await sys.send(s, { type: 'PUT' })
    equal(runs, beforeRuns)
  })

  // holds: package.transact-wraps-step
  test(`${name}: SQLite second handler throw rolls back only its savepoint while keeping the first handler’s row`, async (t) => {
    const { sys, store, defects } = on(t, kernel)
    const s = sys.start(
      's',
      state()({
        data: { a: 0, b: 0 },
        on: {
          GO: (_e, { raise }) => {
            store.put('a', 1)
            raise({ type: 'SECOND' })
            return { data: { a: 1 } }
          },
        },
        internal: {
          SECOND: () => {
            store.put('b', 99)
            throw new Error('second handler failed')
          },
        },
      }),
    )
    await sys.send(s, { type: 'GO' })
    equal(sys.read(s)?.data, { a: 1, b: 0 }, 'first handler kept, second rolled back')
    equal(store.get('a'), 1, 'SQLite kept first handler row')
    equal(store.get('b'), undefined, 'SQLite rolled back second handler savepoint')
    equal(defects.length, 1)
  })
}
