// Exploring one system under every ordering, seeded sampling, store/port faults, and replay.
//
//   node --test checks/package/explore.test.mjs
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert'
import { test } from 'node:test'
import { given } from '../../contract/index.ts'
import { defineNet, state } from '../../door/index.ts'
import { editor as savingEditor } from '../../exemplars/saving.ts'
import { everyOrder, explore, formatExplored, replay, sample } from '../../explore/index.ts'
import { ReadyLanes } from '../../explore/lanes.ts'
import { CommitFailed } from '../../runtime/index.ts'

// holds: package.explore-one-system
test('real saving exemplar runs cleanly under explore with a scheduled fake remote peer', async () => {
  const result = await everyOrder(({ system, schedule }) => {
    const written = []
    const pushes = []
    system.attach({
      tell: () => {},
      ask: (to, name, args, _progress, done) => {
        let cancelled = false
        schedule.later({ label: `remote ${to}` }, () => {
          if (cancelled) return
          pushes.push([to, args])
          done({ ok: true, value: `${name} to ${to}` })
        })
        return () => {
          cancelled = true
        }
      },
      follow: () => () => {},
    })

    const h = system.start(
      'editor',
      savingEditor((path, text) => void written.push([path, text])),
    )
    schedule.does(
      'editing',
      ['open a.ts', () => void system.send(h, { type: 'OPEN', path: 'a.ts' })],
      ['edit a.ts', () => void system.send(h, { type: 'EDIT', path: 'a.ts', text: 'v1' })],
      ['save a.ts', () => void system.send(h, { type: 'SAVE', path: 'a.ts' })],
    )
    schedule.does(
      'remote',
      ['switch gitlab', () => void system.send(h, { type: 'USE', remote: 'gitlab' })],
      ['push', () => void system.send(h, { type: 'PUSH' })],
    )
    return () => {
      const shown = system.read(h)
      ok(shown !== undefined, 'editor is running')
      deepStrictEqual(shown.data.saved, ['a.ts'], 'a.ts was saved')
      deepStrictEqual(written, [['a.ts', 'v1']], 'write ran once with v1')
      ok(
        shown.data.pushed === 'PUSH to github' || shown.data.pushed === 'PUSH to gitlab',
        `pushed to one of the remotes, got ${String(shown.data.pushed)}`,
      )
      strictEqual(pushes.length, 1, 'exactly one push reached a remote')
    }
  })

  strictEqual(result.scope, 'one-system')
  strictEqual(result.complete, true)
  strictEqual(result.reduced, false)
  strictEqual(result.stoppedBy, undefined)
  strictEqual(result.failure, undefined)
  ok(result.orderings > 1, `expected multiple orderings, got ${result.orderings}`)
  ok(
    formatExplored(result).includes(
      `${result.orderings} orderings passed (complete for the scheduled model, unreduced, one system)`,
    ),
  )
})

// holds: package.explore-one-system
test('exemplar-style editor with a seeded lost-dirty-flag race: explore finds it, replay reproduces it, fix passes complete', async () => {
  const makeEditor = (fixed) => {
    const written = []
    const tab = state()({
      data: { path: given },
      answers: (answer) => ({
        SAVE: answer({
          prepare: (args, { data }) => ({ path: data.path, text: args.text }),
          work: (saving) => {
            written.push([saving.path, saving.text])
            return { path: saving.path, text: saving.text }
          },
          done: (out) => (out.ok ? out.value : { path: '', text: '' }),
        }),
      }),
    })
    const ed = state()({
      data: { open: ['a.ts'], draft: 'v0', dirty: false, lastSaved: 'v0' },
      starts: (start) => ({ tab: start({ each: 'open', args: (path) => ({ path }), state: tab }) }),
      calls: ({ single }) => ({
        save: single((from) => from.child('tab', 'a.ts'), 'SAVE', {
          args: (data) => ({ text: data.draft }),
          done: (ended, { data }) => {
            if (!ended.ok) return
            // Seeded race: clearing `dirty` unconditionally drops edits that arrived while SAVE was in flight.
            const stillDirty = fixed ? data.draft !== ended.value.text : false
            return { data: { dirty: stillDirty, lastSaved: ended.value.text } }
          },
        }),
      }),
      on: {
        EDIT: ({ text }) => ({ data: { draft: text, dirty: true } }),
        SAVE: (_event, { call }) => void call('save'),
      },
    })
    return { ed, written }
  }

  const scenarioFor =
    (fixed) =>
    ({ system, schedule }) => {
      const { ed } = makeEditor(fixed)
      const h = system.start('editor', ed)
      schedule.does(
        'saveFlow',
        ['edit v1', () => void system.send(h, { type: 'EDIT', text: 'v1' })],
        ['save', () => void system.send(h, { type: 'SAVE' })],
      )
      schedule.does('concurrentEdit', ['edit v2', () => void system.send(h, { type: 'EDIT', text: 'v2' })])
      return () => {
        const shown = system.read(h)
        ok(shown !== undefined)
        if (!shown.data.dirty && shown.data.draft !== shown.data.lastSaved) {
          throw new Error(
            `lost dirty flag: draft=${shown.data.draft} but lastSaved=${shown.data.lastSaved} with dirty=false`,
          )
        }
      }
    }

  const racyScenario = scenarioFor(false)
  const found = await explore(racyScenario)
  strictEqual(found.scope, 'one-system')
  strictEqual(found.complete, false)
  strictEqual(found.reduced, false)
  strictEqual(found.stoppedBy, 'failure')
  ok(found.orderings >= 1)
  ok(found.failure !== undefined, 'expected race failure')
  ok(found.failure.choices.length > 0, 'failure carries plain choices')
  ok(found.failure.taken.length > 0, 'failure carries taken steps')
  ok(found.failure.error instanceof Error && found.failure.error.message.includes('lost dirty flag'))

  const formatted = formatExplored(found)
  ok(formatted.includes('INCOMPLETE: failed'), formatted)
  ok(formatted.includes('unreduced, one system'), formatted)
  ok(formatted.includes(`replay with [${found.failure.choices.join(', ')}]`), formatted)
  ok(formatted.includes('lost dirty flag'), formatted)
  for (const step of found.failure.taken) {
    ok(formatted.includes(`  ${step}`), `formatted failure must include taken step "${step}":\n${formatted}`)
  }

  // Replaying with the plain choices reaches the exact same failure and trace.
  const replayed = await replay(racyScenario, found.failure.choices)
  strictEqual(replayed.scope, 'one-system')
  deepStrictEqual(replayed.choices, found.failure.choices)
  deepStrictEqual(replayed.taken, found.failure.taken)
  ok(replayed.error instanceof Error && replayed.error.message === found.failure.error.message)

  // everyOrder throws with formatted message and cause on failure.
  let thrown
  try {
    await everyOrder(racyScenario)
  } catch (err) {
    thrown = err
  }
  ok(thrown instanceof Error)
  ok(thrown.message.includes('INCOMPLETE: failed'))
  ok(thrown.message.includes('lost dirty flag'))
  ok(thrown.cause instanceof Error && thrown.cause.message === found.failure.error.message)

  // Remove the race: everyOrder passes and reports complete.
  const fixedResult = await everyOrder(scenarioFor(true))
  strictEqual(fixedResult.scope, 'one-system')
  strictEqual(fixedResult.complete, true)
  strictEqual(fixedResult.reduced, false)
  ok(fixedResult.orderings > 1, `expected > 1 orderings, got ${fixedResult.orderings}`)
})

// holds: package.explore-one-system
test('scenario too wide for limit reports incomplete and everyOrder rejects it', async () => {
  const counter = state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const wide = ({ system, schedule }) => {
    const h = system.start('c', counter)
    for (const label of ['a', 'b', 'c', 'd']) {
      schedule.does(label, ['inc', () => void system.send(h, { type: 'INC' })])
    }
    return () => {
      strictEqual(system.read(h)?.data.n, 4)
    }
  }

  // 4! = 24 orderings; cap at 5.
  const limited = await explore(wide, { limit: 5 })
  strictEqual(limited.scope, 'one-system')
  strictEqual(limited.orderings, 5)
  strictEqual(limited.complete, false)
  strictEqual(limited.reduced, false)
  strictEqual(limited.stoppedBy, 'limit')
  strictEqual(limited.failure, undefined)

  const printed = formatExplored(limited)
  ok(printed.includes('5 orderings ran without failure (INCOMPLETE: stopped at limit, unreduced, one system)'), printed)
  ok(!printed.includes('(complete'), printed)

  await rejects(
    () => everyOrder(wide, { limit: 5 }),
    (err) => err instanceof Error && err.message.includes('INCOMPLETE: stopped at limit') && err.cause === undefined,
  )

  const full = await everyOrder(wide, { limit: 100 })
  strictEqual(full.complete, true)
  strictEqual(full.orderings, 24)
  strictEqual(full.reduced, false)
})

// holds: package.explore-one-system
test('sample reports incomplete with seed, is deterministic, and replays failures', async () => {
  const counter = state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const okScenario = ({ system, schedule }) => {
    const h = system.start('c', counter)
    schedule.does('a', ['inc', () => void system.send(h, { type: 'INC' })])
    schedule.does('b', ['inc', () => void system.send(h, { type: 'INC' })])
    return () => {
      strictEqual(system.read(h)?.data.n, 2)
    }
  }

  const sampled = await sample(okScenario, { seed: 42, runs: 6 })
  strictEqual(sampled.scope, 'one-system')
  strictEqual(sampled.orderings, 6)
  strictEqual(sampled.complete, false)
  strictEqual(sampled.reduced, false)
  strictEqual(sampled.stoppedBy, 'sampled')
  strictEqual(sampled.seed, 42)
  strictEqual(sampled.failure, undefined)
  ok(
    formatExplored(sampled).includes(
      '6 orderings ran without failure (INCOMPLETE: sampled from seed 42, unreduced, one system)',
    ),
  )

  // Sampled failure is deterministic for the same seed and replays identically.
  const orderSensitive = state()({
    data: { order: [] },
    on: {
      A: (_e, { data }) => ({ data: { order: [...data.order, 'A'] } }),
      B: (_e, { data }) => ({ data: { order: [...data.order, 'B'] } }),
    },
  })
  const racy = ({ system, schedule }) => {
    const h = system.start('s', orderSensitive)
    schedule.does('uA', ['A', () => void system.send(h, { type: 'A' })])
    schedule.does('uB', ['B', () => void system.send(h, { type: 'B' })])
    return () => {
      if (system.read(h)?.data.order[0] === 'B') throw new Error('B came first')
    }
  }

  const s1 = await sample(racy, { seed: 7, runs: 20 })
  const s2 = await sample(racy, { seed: 7, runs: 20 })
  strictEqual(s1.complete, false)
  strictEqual(s1.reduced, false)
  strictEqual(s1.stoppedBy, 'failure')
  strictEqual(s1.seed, 7)
  ok(s1.failure !== undefined)
  deepStrictEqual(s1.failure.choices, s2.failure?.choices)
  deepStrictEqual(s1.failure.taken, s2.failure?.taken)
  ok(formatExplored(s1).includes('seed 7'))

  const rep = await replay(racy, s1.failure.choices)
  deepStrictEqual(rep.taken, s1.failure.taken)
  ok(rep.error instanceof Error && rep.error.message === 'B came first')
})

// holds: package.explore-one-system
test('reduced is always false and equivalent orderings are never folded even when tasks opt into tracked', async () => {
  const counter = state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const seen = []
  const result = await everyOrder(({ system, schedule }) => {
    const h = system.start('c', counter)
    const log = []
    schedule.does({ label: 'a', tracked: true }, ['inc', () => (log.push('a'), void system.send(h, { type: 'INC' }))])
    schedule.does({ label: 'b', tracked: true }, ['inc', () => (log.push('b'), void system.send(h, { type: 'INC' }))])
    return () => {
      seen.push(log.join(','))
      strictEqual(system.read(h)?.data.n, 2)
    }
  })

  strictEqual(result.orderings, 2)
  strictEqual(result.complete, true)
  strictEqual(result.reduced, false)
  deepStrictEqual(seen.sort(), ['a,b', 'b,a'])
})

// holds: package.explore-one-system
test('Row 2 store faults are scheduled choices, find unguarded commit failures, record sendRejections, and replay', async () => {
  const writer = (store) =>
    state()({
      data: { saved: false },
      on: {
        SAVE: () => {
          store.put('k', 'v')
          return { data: { saved: true } }
        },
      },
    })

  // Unhandled commit failure is caught by explore and replayed identically.
  const naive = ({ system, schedule, store }) => {
    const h = system.start('w', writer(store))
    schedule.does('u', ['save', () => void system.send(h, { type: 'SAVE' })])
    return () => {
      if (store.get('k') !== 'v') throw new Error('row k was not committed')
    }
  }
  const faultOpts = {
    faults: { store: ['aborted'] },
    expects: (d) => d.message.includes('aborted'),
  }
  const failed = await explore(naive, faultOpts)
  strictEqual(failed.complete, false)
  strictEqual(failed.stoppedBy, 'failure')
  ok(failed.failure !== undefined)
  ok(failed.failure.error instanceof Error && failed.failure.error.message.includes('row k was not committed'))

  const replayed = await replay(naive, failed.failure.choices, faultOpts)
  deepStrictEqual(replayed.taken, failed.failure.taken)
  ok(replayed.error instanceof Error && replayed.error.message === 'row k was not committed')

  // Handling both committed and aborted outcomes passes every ordering, and awaited send still rejects with CommitFailed.
  let sawCommitted = false
  let sawAborted = false
  let sawAwaitedCommitFailed = false
  let sawSendRejection = false
  const handled = await everyOrder(({ system, schedule, store, defects, sendRejections, closedWhy }) => {
    const h = system.start('w', writer(store))
    let sendPromise
    schedule.does('u', [
      'save',
      () => {
        sendPromise = system.send(h, { type: 'SAVE' })
      },
    ])
    return async () => {
      if (closedWhy() === undefined) {
        sawCommitted = true
        await sendPromise
        strictEqual(store.get('k'), 'v')
        strictEqual(system.read(h)?.data.saved, true)
        strictEqual(sendRejections.length, 0)
      } else {
        sawAborted = true
        ok(closedWhy()?.startsWith('aborted: '))
        strictEqual(store.get('k'), undefined)
        ok(defects.some((d) => d.message.includes('aborted')))
        if (sendPromise !== undefined) {
          try {
            await sendPromise
          } catch (err) {
            if (err instanceof CommitFailed && err.kind === 'aborted') sawAwaitedCommitFailed = true
          }
        }
        if (sendRejections.length > 0) {
          ok(sendRejections.every((e) => e instanceof CommitFailed))
          sawSendRejection = true
        }
      }
    }
  }, faultOpts)
  strictEqual(handled.complete, true)
  ok(handled.orderings >= 2)
  ok(sawCommitted && sawAborted, 'explored both committed and aborted schedules')
  ok(sawAwaitedCommitFailed, 'awaited system.send still rejected with CommitFailed')
  ok(sawSendRejection, 'sendRejections recorded CommitFailed on aborted send')

  // Other Row 2 port faults (unknown, throw-before, throw-after, watermark+loses, clock, calls) all run deterministically.
  for (const storeFault of ['unknown', 'throw-before', 'throw-after']) {
    let sawClosed = false
    const r = await everyOrder(
      ({ system, schedule, store, closedWhy }) => {
        const h = system.start('w', writer(store))
        schedule.does('u', ['save', () => void system.send(h, { type: 'SAVE' })])
        return () => {
          if (closedWhy() !== undefined) {
            sawClosed = true
            ok(closedWhy()?.startsWith('unknown: '))
          }
        }
      },
      { faults: { store: [storeFault] }, expects: () => true },
    )
    strictEqual(r.complete, true)
    ok(sawClosed, `store fault ${storeFault} closed the system in at least one ordering`)
  }

  // Watermark + loses explores delayed sync and loss.
  let sawLost = false
  const wm = await everyOrder(
    ({ system, schedule, store, closedWhy, defects }) => {
      const h = system.start('w', writer(store))
      schedule.does(
        'u',
        ['save 1', () => void system.send(h, { type: 'SAVE' })],
        ['save 2', () => void system.send(h, { type: 'SAVE' })],
      )
      return () => {
        if (
          closedWhy()?.includes('lost what it was built on') &&
          defects.some((d) => d.message.includes('the store lost commit 2'))
        ) {
          sawLost = true
        }
      }
    },
    { watermark: true, loses: 2, expects: (d) => d.message.includes('the store lost commit 2') },
  )
  strictEqual(wm.complete, true)
  ok(sawLost, 'watermark + loses explored lost commit')

  // Calls fault (work-rejects) and clock fault (duplicate-expiry + lateTimers) run cleanly on the schedule.
  let sawWorkFailure = false
  const callsRes = await everyOrder(
    ({ system, schedule }) => {
      const s = state()({
        data: { outcome: 'none' },
        calls: ({ single }) => ({
          fetch: single({
            work: () => 'ok',
            done: (out) => ({ data: { outcome: out.ok ? out.value : 'failed' } }),
          }),
        }),
        on: { GO: (_e, { call }) => void call('fetch') },
      })
      const h = system.start('s', s)
      schedule.does('u', ['go', () => void system.send(h, { type: 'GO' })])
      return () => {
        const o = system.read(h)?.data.outcome
        ok(o === 'ok' || o === 'failed')
        if (o === 'failed') sawWorkFailure = true
      }
    },
    { faults: { calls: ['work-rejects'] } },
  )
  strictEqual(callsRes.complete, true)
  ok(sawWorkFailure, 'calls fault work-rejects produced a failed work ordering')

  let sawTimerFired = false
  let sawCancelled = false
  const timerScenario = ({ system, schedule }) => {
    const s = state()({
      data: { fires: 0 },
      initial: 'armed',
      states: {
        armed: {
          entered: ({ arm }) => arm('t'),
          arms: { t: { after: 10, expired: ({ data }) => ({ at: 'done', data: { fires: data.fires + 1 } }) } },
          on: { CANCEL: () => ({ at: 'done' }) },
        },
        done: {},
      },
    })
    const h = system.start('s', s)
    schedule.does('u', ['cancel', () => void system.send(h, { type: 'CANCEL' })])
    return () => {
      const fires = system.read(h)?.data.fires ?? 0
      ok(fires === 0 || fires === 1, `duplicate/late timer must fire at most once, got ${fires}`)
      if (fires === 1) sawTimerFired = true
      if (fires === 0) sawCancelled = true
    }
  }
  const timerRes = await everyOrder(timerScenario, { lateTimers: true, faults: { clock: ['duplicate-expiry'] } })
  strictEqual(timerRes.complete, true)
  ok(timerRes.orderings >= 2)
  ok(sawTimerFired && sawCancelled, 'explored both timer-before-cancel and cancel-before-timer')
  // Choice [1] picks `u: cancel` before `the clock: 10 ms`. With lateTimers: true the cancelled timer still fires.
  const lateTrace = await replay(timerScenario, [1], { lateTimers: true, faults: { clock: ['duplicate-expiry'] } })
  strictEqual('error' in lateTrace, false, 'passing replay must not attach an own error property')
  ok(
    lateTrace.taken[0] === 'u: cancel' &&
      lateTrace.taken.some((step) => step.includes('the clock: 10 ms')) &&
      lateTrace.taken.some((step) => step.includes('timer dup')),
    `lateTimers + duplicate-expiry must run late and duplicate timer steps: ${lateTrace.taken.join(', ')}`,
  )
  const normalTrace = await replay(timerScenario, [1], { lateTimers: false })
  strictEqual('error' in normalTrace, false, 'passing replay must not attach an own error property')
  ok(
    normalTrace.taken[0] === 'u: cancel' && !normalTrace.taken.some((step) => step.includes('the clock: 10 ms')),
    `without lateTimers, cancelled timer must not run: ${normalTrace.taken.join(', ')}`,
  )
})

// holds: package.explore-one-system
test('fakes using a real timer or unscheduled promise fail loudly at rest (work, acquire, release), while scheduled async passes', async () => {
  // 1. Real setTimeout inside work
  const realTimerWork = state()({
    data: { done: false },
    run: (run) =>
      run({
        work: () =>
          new Promise((resolve) => {
            const t = setTimeout(() => resolve('late'), 50)
            t.unref?.()
          }),
        done: () => ({ data: { done: true } }),
      }),
  })
  const workFail = await explore(({ system }) => {
    system.start('s', realTimerWork)
  })
  strictEqual(workFail.complete, false)
  strictEqual(workFail.stoppedBy, 'failure')
  ok(
    workFail.failure?.error instanceof Error &&
      workFail.failure.error.message.includes('work #') &&
      workFail.failure.error.message.includes('not a real timer or real I/O'),
    String(workFail.failure?.error),
  )

  // 2. Real setTimeout inside hold acquire
  const realTimerAcquire = state()({
    data: {},
    holds: {
      conn: {
        acquire: () =>
          new Promise((resolve) => {
            const t = setTimeout(() => resolve('conn'), 50)
            t.unref?.()
          }),
        release: () => {},
      },
    },
  })
  const acqFail = await explore(({ system }) => {
    system.start('s', realTimerAcquire)
  })
  strictEqual(acqFail.complete, false)
  ok(
    acqFail.failure?.error instanceof Error &&
      acqFail.failure.error.message.includes('hold #') &&
      acqFail.failure.error.message.includes('stayed pending'),
    String(acqFail.failure?.error),
  )

  // 3. Real setTimeout inside hold release
  const realTimerRelease = state()({
    data: {},
    initial: 'on',
    states: {
      on: {
        holds: {
          conn: {
            acquire: () => 'conn',
            release: () =>
              new Promise((resolve) => {
                const t = setTimeout(() => resolve(), 50)
                t.unref?.()
              }),
          },
        },
        on: { OFF: () => ({ at: 'off' }) },
      },
      off: {},
    },
  })
  const relFail = await explore(({ system, schedule }) => {
    const h = system.start('s', realTimerRelease)
    schedule.does('u', ['off', () => void system.send(h, { type: 'OFF' })])
  })
  strictEqual(relFail.complete, false)
  ok(
    relFail.failure?.error instanceof Error && relFail.failure.error.message.includes('hold #'),
    String(relFail.failure?.error),
  )

  // 4. Scheduled async fakes (schedule.work and schedule.clock.sleep) pass cleanly.
  const scheduledOk = await everyOrder(({ system, schedule }) => {
    const s = state()({
      data: { value: '' },
      run: (run) =>
        run({
          work: async (_input, { signal }) => {
            await schedule.clock.sleep(5, { signal })
            return await schedule.work('fetch', 'ready')
          },
          done: (out) => ({ data: { value: out.ok ? out.value : 'err' } }),
        }),
    })
    const h = system.start('s', s)
    return () => {
      strictEqual(system.read(h)?.data.value, 'ready')
    }
  })
  strictEqual(scheduledOk.complete, true)
  strictEqual(scheduledOk.reduced, false)
})

// holds: package.explore-one-system
test('defects and callback faults fail loudly by default and are filtered by expects and expectsFault', async () => {
  const broken = state()({
    data: { n: 0 },
    on: {
      BOOM: () => {
        throw new Error('handler exploded')
      },
    },
  })

  // Single unexpected defect fails with cause and message.
  const singleDefect = await explore(({ system, schedule }) => {
    const h = system.start('b', broken)
    schedule.does('u', ['boom', () => void system.send(h, { type: 'BOOM' })])
  })
  strictEqual(singleDefect.complete, false)
  ok(
    singleDefect.failure?.error instanceof Error &&
      singleDefect.failure.error.message.includes('unexpected defect:') &&
      singleDefect.failure.error.message.includes('[b]') &&
      singleDefect.failure.error.message.includes('handler exploded') &&
      singleDefect.failure.error.cause instanceof Error,
    String(singleDefect.failure?.error),
  )

  // Multiple unexpected defects report the count and all messages.
  const multiDefect = await explore(({ system, schedule }) => {
    const h = system.start('b', broken)
    schedule.does(
      'u',
      ['boom 1', () => void system.send(h, { type: 'BOOM' })],
      ['boom 2', () => void system.send(h, { type: 'BOOM' })],
    )
  })
  strictEqual(multiDefect.complete, false)
  ok(
    multiDefect.failure?.error instanceof Error &&
      multiDefect.failure.error.message.includes('unexpected defects (2):'),
    String(multiDefect.failure?.error),
  )

  // `expects` allows the expected defect and lets `after()` inspect `defects`.
  const expectedOk = await everyOrder(
    ({ system, schedule, defects }) => {
      const h = system.start('b', broken)
      schedule.does('u', ['boom', () => void system.send(h, { type: 'BOOM' })])
      return () => {
        strictEqual(defects.length, 1)
        ok(defects[0]?.message.includes('handler exploded'))
      }
    },
    { expects: (d) => d.message.includes('handler exploded') },
  )
  strictEqual(expectedOk.complete, true)

  // Unexpected callback fault fails loudly unless allowed by `expectsFault`.
  const counter = state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const faultScenario = ({ system, schedule, faults }) => {
    const h = system.start('c', counter)
    system.subscribe(() => {
      throw new Error('subscriber broke')
    })
    schedule.does('u', ['inc', () => void system.send(h, { type: 'INC' })])
    return () => {
      ok(faults.length >= 1)
    }
  }
  const faultFail = await explore(faultScenario)
  strictEqual(faultFail.complete, false)
  ok(
    faultFail.failure?.error instanceof Error &&
      faultFail.failure.error.message.includes('unexpected fault in') &&
      faultFail.failure.error.message.includes('subscriber broke') &&
      faultFail.failure.error.cause instanceof Error,
    String(faultFail.failure?.error),
  )

  const faultAllowed = await everyOrder(faultScenario, {
    expectsFault: (err, what) => err instanceof Error && err.message === 'subscriber broke' && what === 'subscriber',
  })
  strictEqual(faultAllowed.complete, true)
})

// holds: package.explore-one-system
test('runtime options (name, log, deliver, views, limits, traces) and replay validation work cleanly', async () => {
  const net = defineNet({ peers: { audit: true }, views: { rows: { items: { args: {}, rows: [] } } } })
  const seenDeliveries = []
  const logs = []
  const ties = []
  const viewer = net.state()({
    data: { rows: [], answered: '' },
    follows: (follow) => ({
      items: follow({
        feature: 'rows',
        view: 'items',
        updated: (rows) => ({ data: { rows } }),
      }),
    }),
    on: {
      PING: (_e, { tell }) => tell('audit', { type: 'P' }),
    },
    answers: {
      WHO: () => seenDeliveries.at(-1) ?? 'none',
    },
  })

  const res = await everyOrder(
    ({ system, schedule, traces }) => {
      system.peer('audit', (_e, tie) => {
        ties.push(tie)
      })
      const h = system.start('v', viewer)
      let askOutcome
      schedule.does('u', [
        'ask',
        () => {
          void system.send(h, { type: 'PING' })
          void system.ask(h, 'WHO', {}, undefined, { delivery: 'client-1' }).then((o) => {
            askOutcome = o
          })
        },
      ])
      return () => {
        strictEqual(askOutcome?.ok, true)
        strictEqual(askOutcome?.value, 'client-1')
        deepStrictEqual(system.read(h)?.data.rows, [1, 2])
        ok(Array.isArray(traces))
      }
    },
    {
      name: 'app',
      deliver: (delivery, run) => {
        seenDeliveries.push(delivery)
        return run()
      },
      views: (_feature, _view, _args, rows) => {
        rows([1, 2])
        return () => {}
      },
      log: (step) => {
        logs.push(step)
      },
    },
  )
  strictEqual(res.complete, true)
  ok(logs.length > 0, 'log option received steps')
  ok(ties.length > 0 && ties.every((tie) => tie.system === 'app'), 'name option forwarded to peer ties')

  // limits option is forwarded cleanly (a chain of 3 self-raises exceeds budget 1).
  const looper = state()({
    data: { n: 0 },
    on: {
      START: (_e, { raise }) => raise({ type: 'STEP' }),
    },
    internal: {
      STEP: (_e, { data, raise }) => {
        if (data.n < 3) raise({ type: 'STEP' })
        return { data: { n: data.n + 1 } }
      },
    },
  })
  const budgetHit = await explore(
    ({ system, schedule }) => {
      const h = system.start('l', looper)
      schedule.does('u', ['start', () => void system.send(h, { type: 'START' })])
    },
    { limits: { budget: 1 } },
  )
  strictEqual(budgetHit.complete, false)
  ok(budgetHit.failure?.error instanceof Error && budgetHit.failure.error.message.includes('unexpected defect'))

  // limits and frame options are forwarded cleanly.
  let frameCalls = 0
  const framed = await everyOrder(
    ({ system }) => {
      const s = state()({
        data: { ticks: 0 },
        run: (run) =>
          run({
            work: (_input, { progress }) => {
              progress(1)
              progress(2)
              return 'done'
            },
            progress: (_update, { data }) => ({ data: { ticks: data.ticks + 1 } }),
            done: () => {},
          }),
      })
      const h = system.start('p', s)
      return () => {
        strictEqual(system.read(h)?.data.ticks, 2)
      }
    },
    {
      frame: (run) => {
        frameCalls += 1
        run()
      },
      limits: { budget: 50 },
    },
  )
  strictEqual(framed.complete, true)
  ok(frameCalls >= 1, 'frame option received progress flush')

  // syncsLater: false makes commits immediately durable even with watermark: true.
  const immediateDur = await everyOrder(
    ({ system, schedule, store }) => {
      const w = state()({
        data: { n: 0 },
        on: {
          W: (_e, { data }) => {
            store.put('k', data.n + 1)
            return { data: { n: data.n + 1 } }
          },
        },
      })
      const h = system.start('w', w)
      schedule.does('u', [
        'write',
        () => {
          void system.send(h, { type: 'W' })
          strictEqual(store.durableCount(), 1, 'syncsLater: false commits durably on return')
        },
      ])
    },
    { watermark: true, syncsLater: false },
  )
  strictEqual(immediateDur.complete, true)

  // formatExplored singular wording and empty-taken failure formatting.
  strictEqual(
    formatExplored({ scope: 'one-system', orderings: 1, complete: true, reduced: false, times: [0] }),
    '1 ordering passed (complete for the scheduled model, unreduced, one system)\nClock times visited across all steps (ms): 0',
  )
  strictEqual(
    formatExplored({
      scope: 'one-system',
      orderings: 1,
      complete: false,
      reduced: false,
      stoppedBy: 'failure',
      times: [0],
      failure: { choices: [], taken: [], error: 'plain string error' },
    }),
    'Failed on ordering 1 (INCOMPLETE: failed, unreduced, one system; replay with []):\nplain string error\nClock times visited across all steps (ms): 0',
  )

  // Stale/out-of-range choices throw RangeError in replay.
  const trivial = ({ system }) => {
    system.start('c', state()({ data: { n: 0 } }))
  }
  await rejects(() => replay(trivial, [99]), RangeError)
})

// holds: package.explore-one-system
test('startup store faults (throw-watch and throw-durable) explore both startup failure and clean boot', async () => {
  const writer = (store) =>
    state()({
      data: { n: 0 },
      on: {
        PUT: (_e, { data }) => {
          store.put('n', data.n + 1)
          return { data: { n: data.n + 1 } }
        },
      },
    })

  for (const startupFault of ['throw-watch', 'throw-durable']) {
    let sawStartupFail = 0
    let sawCleanBoot = 0
    const res = await everyOrder(
      ({ system, schedule, store, defects, closedWhy }) => {
        const h = system.start('w', writer(store))
        schedule.does('u', ['put', () => void system.send(h, { type: 'PUT' })])
        return () => {
          if (closedWhy() !== undefined) {
            sawStartupFail += 1
            ok(closedWhy()?.startsWith('unknown: '), `${startupFault} closed unknown: ${closedWhy()}`)
            strictEqual(defects.length, 1, `${startupFault} reports one startup defect`)
            strictEqual(store.get('n'), undefined, `${startupFault} wrote no row after startup failure`)
          } else {
            sawCleanBoot += 1
            strictEqual(defects.length, 0)
            strictEqual(system.read(h)?.data.n, 1)
            strictEqual(store.get('n'), 1)
          }
        }
      },
      {
        watermark: true,
        faults: { store: [startupFault] },
        expects: (d) => d.message.includes(startupFault === 'throw-watch' ? 'store.watch' : 'store.durable'),
      },
    )
    strictEqual(res.complete, true)
    ok(
      sawStartupFail > 0 && sawCleanBoot > 0,
      `${startupFault} explored both startup fail (${sawStartupFail}) and clean boot (${sawCleanBoot})`,
    )
  }
})

// holds: package.explore-one-system
test('callbacks are invoked unbound (this === undefined), async post-conditions/ref-less defects/null-proto throws behave, and traces/works/holds are observable', async () => {
  // 1. All callbacks (scenario, after, deliver, frame, log, expects, expectsFault) receive `this === undefined`.
  const seenThis = {}
  const called = { scenario: 0, after: 0, deliver: 0, frame: 0, log: 0, expects: 0, expectsFault: 0 }
  const broken = state()({
    data: { n: 0 },
    on: {
      BOOM: () => {
        throw new Error('boom')
      },
      INC: (_e, { data }) => ({ data: { n: data.n + 1 } }),
    },
    answers: (answer) => ({
      PING: answer({
        work: (_args, { progress }) => {
          progress(1)
          return 'pong'
        },
        done: () => {},
      }),
    }),
    run: (run) =>
      run({
        work: (_input, { progress }) => {
          progress(1)
          return 'ok'
        },
        progress: () => {},
        done: () => {},
      }),
  })
  const unboundRes = await everyOrder(
    function (run) {
      called.scenario += 1
      seenThis.scenario = this
      const h = run.system.start('b', broken)
      run.system.subscribe(() => {
        throw new Error('sub-fault')
      })
      run.schedule.does(
        'u',
        ['inc', () => void run.system.send(h, { type: 'INC' })],
        ['ask', () => void run.system.ask(h, 'PING', {}, () => {}, { delivery: 'ctx' })],
        ['boom', () => void run.system.send(h, { type: 'BOOM' })],
      )
      return function () {
        called.after += 1
        seenThis.after = this
      }
    },
    {
      deliver: function (_delivery, run) {
        called.deliver += 1
        seenThis.deliver = this
        return run()
      },
      frame: function (run) {
        called.frame += 1
        seenThis.frame = this
        run()
      },
      log: function () {
        called.log += 1
        seenThis.log = this
      },
      expects: function (d) {
        called.expects += 1
        seenThis.expects = this
        return d.message.includes('boom')
      },
      expectsFault: function (_err, what) {
        called.expectsFault += 1
        seenThis.expectsFault = this
        return what === 'subscriber'
      },
    },
  )
  strictEqual(unboundRes.complete, true)
  for (const key of ['scenario', 'after', 'deliver', 'frame', 'log', 'expects', 'expectsFault']) {
    ok(called[key] > 0, `expected ${key} callback to run`)
    strictEqual(seenThis[key], undefined, `expected ${key} callback to be invoked with this === undefined`)
  }

  // 1b. A rejecting async post-condition fails the ordering loudly and replays to the same failure.
  const asyncFailScenario = () => async () => {
    await Promise.resolve()
    throw new Error('async post-condition failed')
  }
  const asyncFail = await explore(asyncFailScenario)
  strictEqual(asyncFail.complete, false)
  strictEqual(asyncFail.stoppedBy, 'failure')
  ok(asyncFail.failure?.error instanceof Error && asyncFail.failure.error.message === 'async post-condition failed')
  const asyncReplay = await replay(asyncFailScenario, asyncFail.failure.choices)
  ok(asyncReplay.error instanceof Error && asyncReplay.error.message === 'async post-condition failed')

  // 1c. A ref-less unexpected defect (e.g. store abort) formats without a `[undefined]` prefix.
  const refLessFail = await explore(
    ({ system, schedule }) => {
      const h = system.start(
        'r',
        state()({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } }),
      )
      schedule.does('u', ['inc', () => void system.send(h, { type: 'INC' })])
    },
    { faults: { store: ['aborted'] } },
  )
  strictEqual(refLessFail.complete, false)
  strictEqual(refLessFail.stoppedBy, 'failure')
  ok(refLessFail.failure?.error instanceof Error, String(refLessFail.failure?.error))
  ok(refLessFail.failure.error.message.startsWith('unexpected defect: '), refLessFail.failure.error.message)
  strictEqual(refLessFail.failure.error.message.includes('[undefined]'), false, refLessFail.failure.error.message)

  // 2. Null-prototype thrown objects never crash errorText / formatExplored / onFault handling.
  const nullProtoScenario = () => () => {
    throw Object.assign(Object.create(null), { msg: 'oops' })
  }
  const nullFail = await explore(nullProtoScenario)
  strictEqual(nullFail.complete, false)
  strictEqual(nullFail.stoppedBy, 'failure')
  ok(formatExplored(nullFail).includes('an unprintable error'))
  await rejects(
    () => everyOrder(nullProtoScenario),
    (err) => err instanceof Error && err.message.includes('an unprintable error'),
  )

  const nullFaultFail = await explore(({ system, schedule }) => {
    const h = system.start(
      'c',
      state()({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } }),
    )
    system.subscribe(() => {
      throw Object.assign(Object.create(null), { msg: 'sub-oops' })
    })
    schedule.does('u', ['inc', () => void system.send(h, { type: 'INC' })])
  })
  strictEqual(nullFaultFail.complete, false)
  ok(
    nullFaultFail.failure?.error instanceof Error &&
      nullFaultFail.failure.error.message.includes('unexpected fault in subscriber: an unprintable error'),
    String(nullFaultFail.failure?.error),
  )

  // 3. run.traces, run.works, and run.holds expose real runtime observations (kills no-op/empty mutants).
  const acquisitions = new Set()
  const observed = await everyOrder(({ system, schedule, traces, works, holds }) => {
    let acquired = 0,
      released = 0
    const s = state()({
      data: { value: '' },
      initial: 'active',
      states: {
        active: {
          holds: {
            res: {
              acquire: () => (acquired++, 'handle'),
              release: () => void released++,
            },
          },
          run: (run) =>
            run({
              work: () => 'done',
              done: (out) => ({ data: { value: out.ok ? out.value : '' } }),
            }),
          on: { LEAVE: () => ({ at: 'idle' }) },
        },
        idle: {},
      },
    })
    const h = system.start('s', s)
    schedule.does(
      'u',
      ['unhandled', () => void system.send(h, { type: 'IGNORED' })],
      ['leave', () => void system.send(h, { type: 'LEAVE' })],
    )
    return () => {
      ok(
        traces.some((t) => t.about === 'ignored' && t.line.includes('IGNORED')),
        `expected IGNORED trace for s, got ${JSON.stringify(traces)}`,
      )
      strictEqual(works.size, 1, 'run.works recorded the launched work')
      for (const flown of works.values()) {
        strictEqual(flown.ran, true)
        strictEqual(flown.ended, true)
      }
      strictEqual(holds.size, 1, 'run.holds recorded the acquired/released hold')
      for (const kept of holds.values()) {
        acquisitions.add(acquired)
        strictEqual(acquired, released)
        strictEqual(kept.acquired, acquired === 1)
        strictEqual(kept.released, released === 1)
        strictEqual(kept.owed, false)
      }
    }
  })
  strictEqual(observed.complete, true)
  ok(acquisitions.has(0) && acquisitions.has(1) && acquisitions.size === 2)
})

// holds: package.explore-one-system
test('unexpected defects during a postcondition fail exploration', async () => {
  const scenario =
    (post) =>
    ({ system }) => {
      const h = system.start(
        's',
        state()({
          answers: {
            READ: () => {
              throw new Error('reader failed')
            },
          },
        }),
      )
      return () => post(() => system.ask(h, 'READ'))
    }
  for (const post of [
    (read) => void read(),
    (read) => queueMicrotask(read),
    async (read) => {
      await read()
    },
  ]) {
    const result = await explore(scenario(post))
    strictEqual(result.complete, false, 'the failing reader was reported as a pass')
    ok(result.failure.error.message.includes('reader failed'))
  }
})

// holds: package.explore-one-system
test('clock times across orderings differ from the times an untimed click can run', async () => {
  const scenario =
    (checkpoint, armOnClick, clicks) =>
    ({ system, schedule }) => {
      const h = system.start(
        'counter',
        state()({
          entered: ({ arm }) => {
            arm('countdown')
          },
          arms: { countdown: { after: 100, expired: () => {} }, later: { after: 50, expired: () => {} } },
          on: {
            CLICK: (_event, { arm }) => {
              if (armOnClick) arm('later')
            },
          },
        }),
      )
      if (checkpoint) schedule.clock.after(50, () => {})
      schedule.does('user', [
        'click',
        () => {
          const now = schedule.clock.now()
          clicks.push(now)
          if (0 < now && now < 100) throw new Error(`clicked during countdown at ${now} ms`)
          void system.send(h, { type: 'CLICK' })
        },
      ])
    }
  const clicks = []
  const without = await everyOrder(scenario(false, false, clicks))
  strictEqual(without.orderings, 2)
  deepStrictEqual(without.times, [0, 100])
  deepStrictEqual(
    clicks.sort((a, b) => a - b),
    [0, 100],
  )

  const whenArmed = []
  const together = await everyOrder(scenario(false, true, whenArmed))
  strictEqual(together.orderings, 2)
  deepStrictEqual(together.times, [0, 50, 100, 150])
  deepStrictEqual(
    whenArmed.sort((a, b) => a - b),
    [0, 100],
  )
  ok(formatExplored(together).includes('\nClock times visited across all steps (ms): 0, 50, 100, 150'))

  const timed = scenario(true, false, [])
  const result = await explore(timed)
  strictEqual(result.complete, false)
  deepStrictEqual(result.failure.choices, [0, 1])
  deepStrictEqual(result.times, [0, 50, 100])
  const again = await replay(timed, result.failure.choices)
  deepStrictEqual(again.times, [0, 50])
  strictEqual(again.error.message, 'clicked during countdown at 50 ms')
  deepStrictEqual(again.taken, result.failure.taken)
  deepStrictEqual((await sample(scenario(false, false, []), { seed: 1, runs: 2 })).times, [0, 100])
})

// holds: package.explore-one-system
test('repeating a choice prefix must reproduce its ready lanes and labels', async () => {
  let round = 0
  const swapped = await explore(({ schedule }) => {
    const lanes = ++round % 2 === 1 ? ['a', 'b'] : ['b', 'a']
    const seen = []
    for (const name of lanes) schedule.does(name, ['step', () => seen.push(name)])
    return () => deepStrictEqual(seen, ['a', 'b'])
  })
  strictEqual(swapped.complete, false)
  strictEqual(swapped.orderings, 2)
  ok(swapped.failure.error.message.includes('diverged at step 1'))
  ok(swapped.failure.error.message.includes('ready lanes'))
  ok(!formatExplored(swapped).includes('replay with'))
  let iter = 0
  const changed = await explore(({ schedule }) => {
    schedule.does('start', [
      'open',
      () => {
        schedule.later({ label: 'same' }, () => {})
        schedule.later({ label: ++iter % 2 === 1 ? 'left' : 'right' }, () => {})
      },
    ])
  })
  strictEqual(changed.complete, false)
  ok(changed.failure.error.message.includes('diverged at step 2'))
  let visits = 0
  const extra = await explore(({ schedule }) => {
    schedule.does('a', ['one', () => {}])
    schedule.does('b', ['two', () => {}])
    if (++visits > 1) schedule.does('c', ['three', () => {}])
  })
  strictEqual(extra.complete, false)
  ok(extra.failure.error.message.includes('diverged at step 1'))
})

test('ready scans visit only live queues, even when every step creates a new lane', async (t) => {
  const active = ReadyLanes.prototype.active
  let visits = 0
  t.mock.method(ReadyLanes.prototype, 'active', function () {
    const lanes = active.call(this)
    visits += lanes.length
    return lanes
  })
  for (const spare of [false, true]) {
    const n = 1000
    let ticks = 0
    visits = 0
    const result = await replay(
      ({ schedule }) => {
        if (spare) schedule.later({ label: 'spare' }, () => {})
        const tick = () => {
          if (++ticks < n) schedule.does('runner', ['next', tick])
        }
        schedule.does('runner', ['next', tick])
      },
      spare ? Array(n).fill(1) : [],
    )
    strictEqual(result.error, undefined)
    strictEqual(ticks, n)
    // The spare stays ready throughout the chain, then takes its own step.
    strictEqual(visits, spare ? 2 * n + 1 : n)
  }
})

test('a reactivated shared lane keeps its first position in both choices and diagnostics', async () => {
  const scenario =
    (label) =>
    ({ schedule }) => {
      const first = { label: 'first' }
      schedule.later(first, () => {
        schedule.later({ label }, () => {})
        schedule.later(first, () => {})
      })
    }
  deepStrictEqual((await replay(scenario('second'), [0])).taken, ['first', 'first', 'second'])
  deepStrictEqual((await replay(scenario('second'), [1])).taken, ['first', 'second', 'first'])
  strictEqual((await everyOrder(scenario('second'))).orderings, 2)

  let runs = 0
  const changed = await explore((run) => scenario(++runs === 1 ? 'second' : 'changed')(run))
  strictEqual(changed.complete, false)
  ok(
    changed.failure.error.message.includes(
      'expected ready lanes ["#1 first","#2 second"], got ["#1 first","#2 changed"]',
    ),
  )
})

test('only a scheduled timer reserves a position for the clock lane', async () => {
  for (const setup of ['aborted', 'invalid', 'cancelled']) {
    const scenario =
      (label) =>
      ({ schedule }) => {
        const { clock } = schedule
        if (setup === 'aborted') void clock.sleep(5, { signal: AbortSignal.abort() }).catch(() => {})
        if (setup === 'invalid') void clock.sleep(Infinity).catch(() => {})
        if (setup === 'cancelled') {
          const cancel = clock.after(5, () => {})
          cancel()
        }
        schedule.later({ label }, () => {})
        clock.after(10, () => {})
      }
    // A cancelled timer entered the clock lane. A rejected sleep never entered it.
    const timer = 'the clock: 10 ms'
    const expected = setup === 'cancelled' ? [timer, 'peer'] : ['peer', timer]
    deepStrictEqual((await replay(scenario('peer'), [0])).taken, expected)
    let runs = 0
    const changed = await explore((run) => scenario(++runs === 1 ? 'peer' : 'changed')(run))
    const labels = expected.map((name, i) => `#${i + 1} ${name}`)
    ok(changed.failure.error.message.includes(`expected ready lanes ${JSON.stringify(labels)}`), setup)
  }
})

// holds: package.explore-one-system
test('a postcondition waiting on a held stop is diagnosed and the scheduled stop runs cleanly', async () => {
  const held = state()({ holds: { connection: { acquire: () => true, release: () => {} } } })
  const stopAfter = ({ system }) => {
    const h = system.start('held', held)
    return async () => {
      await system.stop(h)
    }
  }
  const result = await explore(stopAfter)
  strictEqual(result.complete, false)
  ok(result.failure.error.message.includes('Postcondition'))
  ok(result.failure.error.message.includes('schedule came to rest'))
  const again = await replay(stopAfter, result.failure.choices)
  strictEqual(again.error.message, result.failure.error.message)
  const never = await explore(() => () => new Promise(() => {}))
  strictEqual(never.complete, false)
  ok(never.failure.error.message.includes('Postcondition'))
  const clean = await everyOrder(({ system, schedule }) => {
    const h = system.start('held', held)
    let stopped
    schedule.does('user', [
      'stop',
      () => {
        stopped = system.stop(h)
      },
    ])
    return async () => {
      await stopped
      strictEqual(system.read(h), undefined)
    }
  })
  strictEqual(clean.complete, true)
})

// holds: package.explore-one-system
test('postcondition callback faults are checked after async reads', async () => {
  const result = await explore(({ system }) => {
    const h = system.start('box', state()({ data: { n: 0 }, on: { INC: () => ({ data: { n: 1 } }) } }))
    system.subscribe(() => {
      throw new Error('observer failed')
    })
    return async () => {
      await Promise.resolve()
      await system.send(h, { type: 'INC' })
    }
  })
  strictEqual(result.complete, false)
  ok(result.failure.error.message.includes('unexpected fault in subscriber: observer failed'))
})

// holds: package.explore-one-system
test('an unexpectedly empty replay exposes the missing ready lanes at rest', async () => {
  let runs = 0
  await rejects(
    explore(({ schedule }) => {
      if (runs++ !== 0) return
      schedule.does('a', ['step', () => {}])
      schedule.does('b', ['step', () => {}])
    }),
    (error) => {
      ok(error.cause?.message.includes('diverged at step 1'))
      ok(error.cause.message.includes('expected ready lanes ["#1 a: step","#2 b: step"], got []'))
      return true
    },
  )
})

// holds: package.explore-one-system
test('a completed postcondition cannot leave new work pending', async () => {
  const scenario =
    ({ schedule }) =>
    () => {
      schedule.later({ label: 'too late' }, () => {})
    }
  const result = await explore(scenario)
  strictEqual(result.complete, false)
  ok(result.failure.error.message.includes('schedule came to rest'))
  const again = await replay(scenario, result.failure.choices)
  strictEqual(again.error.message, result.failure.error.message)
})

// holds: package.explore-one-system
test('the ready clock reports the earliest deadline, preserving registration order for ties', async () => {
  let runs = 0
  const result = await explore(({ schedule }) => {
    schedule.clock.after(50, () => {})
    schedule.clock.after(10, () => {})
    schedule.later({ label: ++runs === 1 ? 'before' : 'after' }, () => {})
  })
  strictEqual(result.complete, false)
  ok(result.failure.error.message.includes('expected ready lanes ["#1 the clock: 10 ms","#2 before"]'))
  const lanes = new ReadyLanes()
  const clock = { label: 'clock' }
  lanes.add(clock, 'later', 50)
  lanes.add(clock, 'first', 10)
  lanes.add(clock, 'second', 10)
  deepStrictEqual(
    lanes.active()[0].tasks.map((task) => task.label),
    ['#1 first', '#1 second', '#1 later'],
  )
})

test('explore tracks individual operations on one hold and detects pending updates', async () => {
  const scenario =
    (pending) =>
    ({ system, schedule, holdCalls, holds }) => {
      const instance = system.start(
        'h',
        state()({
          data: { path: 'A' },
          holds: (hold) => ({
            watcher: hold({
              from: ['path'],
              args: ({ path }) => path,
              acquire: () => 1,
              update: () => (pending ? new Promise(() => {}) : undefined),
              release() {},
            }),
          }),
          on: { MOVE: () => ({ data: { path: 'B' } }) },
        }),
      )
      schedule.does('user', ['move', () => void system.send(instance, { type: 'MOVE' })])
      return () => {
        ok(holdCalls.every((call) => call.ended))
        for (const call of holdCalls) strictEqual(holds.get(call.hold).owed, false)
      }
    }
  const result = await explore(scenario(true))
  strictEqual(result.complete, false)
  ok(result.failure?.error.message.includes('hold #'))
  const repeated = await replay(scenario(true), result.failure.choices)
  strictEqual(repeated.error?.message, result.failure.error.message)
  await everyOrder(scenario(false))
})

// holds: package.explore-one-system
test('time runs out for what was told to end only where a scenario says so, and then at every moment it can', async () => {
  const lists = new Map()
  const scenario = ({ system, schedule }) => {
    let gaveUp
    let released = 0
    const s = system.start(
      's',
      state()({
        holds: { h: { acquire: () => 1, release: () => (released++, schedule.work('it is released', undefined)) } },
      }),
    )
    schedule.does('user', ['stops', () => void system.stop(s, { withinMs: 5 }).then((lines) => (gaveUp = lines))])
    return () => {
      // It may be told to stop before it was acquired
      ok(released === 1 || (released === 0 && gaveUp.length === 0))
      lists.set(gaveUp?.length, (lists.get(gaveUp?.length) ?? 0) + 1)
    }
  }
  const expects = (defect) => defect.message.includes('gave up on releasing hold h')
  const without = await everyOrder(scenario)
  ok(without.complete)
  deepStrictEqual([[...lists.keys()], without.times], [[0], [0]], 'nothing is given up on, and no time passes')
  lists.clear()
  const within = await everyOrder(scenario, { teardown: {}, expects })
  ok(within.complete && within.orderings > without.orderings)
  deepStrictEqual(
    [[...lists.keys()].sort(), within.times],
    [
      [0, 1],
      [0, 5],
    ],
  )
  ok((await explore(scenario, { teardown: {} })).failure, 'and one that is given up on fails what does not expect it')
  const none = await explore(scenario, { teardown: null })
  strictEqual(
    none.failure?.error.message,
    'teardown is null, and must be an object',
    'nor is one that is no limit taken',
  )
})

// holds: package.explore-one-system
test('where no scenario says that time runs out, none that passes takes an order away or does anything unasked', async () => {
  const orders = async (ms, limit, end = (system, s, given) => system.stop(s, given)) => {
    const seen = new Set()
    const { complete, orderings } = await everyOrder(({ system, schedule }) => {
      const log = []
      const s = system.startFor(
        'me',
        's',
        state()({
          holds: { h: { acquire: () => 1, release: () => void log.push('release') } },
          run: { work: () => void log.push('work') },
        }),
      )
      schedule.does(
        'user',
        ['stops', () => void end(system, s, limit).then(() => log.push('stopped'))],
        ['acts', () => log.push('act')],
      )
      // Something of the scenario's own, which has nothing to do with the stop
      schedule.clock.after(ms, () => {})
      return () => void seen.add(log.join())
    })
    return { complete, orderings, seen: [...seen].sort() }
  }
  const brief = await orders(1)
  ok(brief.complete && brief.seen.some((order) => order.indexOf('act') < order.indexOf('release')))
  deepStrictEqual(await orders(10_000), brief)
  // Nor does a limit of one stop or drain, which has nothing to run out on
  deepStrictEqual(await orders(1_000, { withinMs: 100 }), brief)
  deepStrictEqual(await orders(1_000, { withinMs: 100 }, (system, _s, given) => system.drain('me', given)), brief)
  // One that is no limit is an error all the same
  await rejects(
    everyOrder(({ system }) => void system.stop(undefined, { withinMs: -1 })),
    /withinMs is -1/,
  )
})
