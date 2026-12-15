// Schedule-driven port faults: every member of the simulated store, clock and calls ports fails under schedule control
// so every interleaving (before boot, on start, on event, on ask, on unawaited work/timer settling, on close) is
// explored and replayable from its seed or choices.
import { everyOrder } from '@apackdev/orderings'
import { answered, define, prepared, type Def, type Kernel } from '../contract/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { CommitFailed, host } from '../host/index.ts'
import { sim, type StoreStepFault } from '../sim/index.ts'
import { every, type Model } from './kit.ts'
import type { World } from './world.ts'

/** A small state that writes on an event (and arms a timer) and runs two-phase work on an ask. */
const writer = (
  w: World,
  options?: {
    readonly armTimer?: boolean
    readonly onHandler?: (step: 'PUT' | 'SAVE_PREPARE' | 'SAVE_DONE' | 'TICK') => void
  },
): Def =>
  define({
    data: { n: 0, saved: 0, ticked: 0 },
    ...(options?.armTimer === true
      ? {
          arms: {
            tick: {
              after: 10,
              expired: ({ data }) => {
                options.onHandler?.('TICK')
                const ticked = (data['ticked'] as number) + 1
                w.put('ticked', ticked)
                return { data: { ticked } }
              },
            },
          },
        }
      : {}),
    on: {
      PUT: (_event, { data, arm }) => {
        options?.onHandler?.('PUT')
        const n = (data['n'] as number) + 1
        w.put('n', n)
        if (options?.armTimer === true) arm('tick')
        return { data: { n } }
      },
    },
    answers: {
      GET: (_args, { data }) => data['n'],
      SAVE: {
        prepare: () => {
          options?.onHandler?.('SAVE_PREPARE')
          return prepared('payload')
        },
        work: (input) => `${String(input)}:ok`,
        done: (_outcome, { data }) => {
          options?.onHandler?.('SAVE_DONE')
          const saved = (data['saved'] as number) + 1
          w.put('saved', saved)
          return answered(saved, { data: { saved } })
        },
      },
    },
  })

/** Explores a single `Store.step` fault across every interleaving with `start`, `event`, `ask`, `settled` and `expired`. */
const runStepFault = async (kernel: Kernel, kind: StoreStepFault): Promise<number> => {
  const expectedCloseKind = kind === 'aborted' ? 'aborted' : 'unknown'
  let sawClean = 0
  let sawStartFailed = 0
  let sawEventFailed = 0
  let sawAskFailed = 0
  let sawSettledFailed = 0
  let sawExpiredFailed = 0
  const orders = await every(
    kernel,
    { watermark: false, catchSendRejections: true, faults: { store: [kind] } },
    (w, schedule) => {
      const startedOutcomes: boolean[] = []
      const ran = new Set<'PUT' | 'SAVE_PREPARE' | 'SAVE_DONE' | 'TICK'>()
      schedule.does(
        'caller',
        [
          'starts',
          () =>
            w.start(
              's',
              writer(w, { armTimer: true, onHandler: (step) => void ran.add(step) }),
              undefined,
              undefined,
              (s) => void startedOutcomes.push(s),
            ),
        ],
        ['puts', () => w.event('s', 'PUT')],
        ['asks', () => w.ask('s', 'SAVE', 'asker')],
      )
      w.always(() => {
        for (const outcomes of w.ends.values()) ok(outcomes.length <= 1, 'an ask is never ended twice')
      })
      return () => {
        equal(startedOutcomes.length, 1, 'start taken callback is told once')
        if (!w.closed()) {
          sawClean += 1
          // The fault lane ran after every step had already committed cleanly.
          equal(startedOutcomes[0], true, 'start succeeded when the fault arrived late')
          equal(w.defects, [], 'no defect when the fault never hit a step')
          equal(w.sendRejections, [], 'no send rejection when all steps committed')
          equal(w.read('s')?.data['n'], 1, 'PUT committed when the fault arrived late')
          equal(w.read('s')?.data['saved'], 1, 'SAVE committed when the fault arrived late')
          equal(w.read('s')?.data['ticked'], 1, 'timer tick committed when the fault arrived late')
          equal(w.ends.get('asker')?.length, 1, 'asker answered once')
          equal(w.ends.get('asker')?.[0]?.ok, true, 'asker succeeded when the fault arrived late')
          return
        }
        // The fault hit one of: `start`, `event`, `ask`, unawaited `settled`, or unawaited `expired`.
        equal(w.defects.length, 1, `exactly one defect reports the ${kind} step failure`)
        const defect = w.defects[0]!
        const why = w.closedWhy()
        ok(
          why !== undefined && why.startsWith(`${expectedCloseKind}: `),
          `onClose starts with ${expectedCloseKind}: (got ${String(why)})`,
        )
        if (defect.startsWith('step start commit ')) {
          sawStartFailed += 1
          equal(startedOutcomes[0], false, 'start taken callback reports false when start commit fails')
          equal(w.took.length, 0, 'no step committed when start failed')
          equal(w.sendRejections, [], 'subsequent send on closed host does not reject with CommitFailed')
        } else {
          equal(startedOutcomes[0], true, 'start taken callback reports true when start committed')
          if (defect.startsWith('step event commit ')) {
            sawEventFailed += 1
            equal(w.sendRejections.length, 1, 'awaited send rejects once when event commit fails')
            const rejection = w.sendRejections[0]
            ok(rejection instanceof CommitFailed, 'send rejection is a CommitFailed instance')
            equal((rejection as CommitFailed).kind, expectedCloseKind, 'CommitFailed carries the store failure kind')
          } else {
            equal(w.sendRejections, [], 'no send rejection when another step failed')
            if (defect.startsWith('step ask commit ')) sawAskFailed += 1
            else if (defect.startsWith('step settled commit ')) sawSettledFailed += 1
            else if (defect.startsWith('step expired commit ')) sawExpiredFailed += 1
            else ok(false, `unexpected step fault defect: ${defect}`)
          }
        }
        // The ask is always issued on the caller lane and must always end once (answered earlier, or `unconfirmed`).
        const outcomes = w.ends.get('asker')
        equal(outcomes?.length, 1, 'asker ended once')
        if (!outcomes![0]!.ok) {
          equal(outcomes![0]!.failure.kind, 'unconfirmed', 'an ask interrupted by failed commit ends unconfirmed')
        }
        // For `aborted` and `throw-before`, the failed step wrote no rows into the store.
        if (kind === 'aborted' || kind === 'throw-before') {
          const shownN = w.read('s')?.data['n'] as number | undefined
          const shownSaved = w.read('s')?.data['saved'] as number | undefined
          const shownTicked = w.read('s')?.data['ticked'] as number | undefined
          equal(w.get('n'), shownN === undefined || shownN === 0 ? undefined : shownN, 'row n matches published state')
          equal(
            w.get('saved'),
            shownSaved === undefined || shownSaved === 0 ? undefined : shownSaved,
            'row saved matches published state',
          )
          equal(
            w.get('ticked'),
            shownTicked === undefined || shownTicked === 0 ? undefined : shownTicked,
            'row ticked matches published state',
          )
          // `throw-before` throws before `run(unit)` executes the step's handler; `aborted` runs then rolls back.
          if (kind === 'throw-before') {
            if (defect.startsWith('step event commit ')) ok(!ran.has('PUT'), 'throw-before threw before PUT ran')
            else if (defect.startsWith('step ask commit '))
              ok(!ran.has('SAVE_PREPARE'), 'throw-before threw before SAVE prepare ran')
            else if (defect.startsWith('step settled commit '))
              ok(!ran.has('SAVE_DONE'), 'throw-before threw before SAVE done ran')
            else if (defect.startsWith('step expired commit '))
              ok(!ran.has('TICK'), 'throw-before threw before TICK ran')
          }
        } else if (kind === 'throw-after') {
          // For `throw-after`, a writing step committed its row and advanced `commit` even though `step()` threw.
          if (defect.startsWith('step event commit ')) {
            equal(w.get('n'), 1, 'throw-after on PUT left row n committed in store')
            equal(w.read('s')?.data['n'], 0, 'throw-after on PUT did not publish uncommitted step')
            equal(w.commit(), 1, 'throw-after on PUT advanced store commit count')
          } else if (defect.startsWith('step settled commit ')) {
            equal(w.get('saved'), 1, 'throw-after on SAVE settled left row saved committed in store')
            equal(w.read('s')?.data['saved'], 0, 'throw-after on SAVE settled did not publish')
          } else if (defect.startsWith('step expired commit ')) {
            equal(w.get('ticked'), 1, 'throw-after on timer expired left row ticked committed in store')
            equal(w.read('s')?.data['ticked'], 0, 'throw-after on timer expired did not publish')
          }
        }
        // In-memory configuration must remain untouched by the failed step (matches `read` when watermark is off).
        equal(w.ahead('s'), w.read('s'), 'in-memory config is unchanged after a failed commit')
        // Any outputs that did leave match only steps that actually committed.
        equal(w.of('log').length, w.took.length, 'no output of the failed step left')
      }
    },
  )
  ok(sawClean > 0, `${kind}: explored a clean ordering where the fault arrived late`)
  ok(sawStartFailed > 0, `${kind}: explored an ordering where start hit the fault`)
  ok(sawEventFailed > 0, `${kind}: explored an ordering where awaited event send hit the fault`)
  ok(sawAskFailed > 0, `${kind}: explored an ordering where ask prepare hit the fault`)
  ok(sawSettledFailed > 0, `${kind}: explored an ordering where unawaited work settling hit the fault`)
  ok(sawExpiredFailed > 0, `${kind}: explored an ordering where unawaited timer expiry hit the fault`)
  return orders
}

export const storeStepFaults: Model['run'] = async (kernel) => {
  let total = 0
  for (const kind of ['aborted', 'unknown', 'throw-before', 'throw-after'] as const) {
    total += await runStepFault(kernel, kind)
  }
  return total
}

/** Explores throws from `Store.committed`, `Store.durable` (at boot and at `close`), and `Store.watch` (at boot). */
export const storeMemberFaults: Model['run'] = async (kernel) => {
  let total = 0

  // 1. `store.committed()` throws at any point relative to `start` and `PUT`
  let sawStartFail = 0
  let sawPutFail = 0
  let sawCommittedClean = 0
  total += await every(
    kernel,
    { watermark: false, catchSendRejections: true, faults: { store: ['throw-committed'] } },
    (w, schedule) => {
      const startedOutcomes: boolean[] = []
      schedule.does(
        'caller',
        ['starts', () => w.start('s', writer(w), undefined, undefined, (s) => void startedOutcomes.push(s))],
        ['puts', () => w.event('s', 'PUT')],
      )
      return () => {
        equal(startedOutcomes.length, 1, 'start taken callback is told once')
        if (!w.closed()) {
          sawCommittedClean += 1
          equal(startedOutcomes[0], true, 'start succeeded when committed fault arrived late')
          equal(w.defects, [], 'no defect when committed never threw on a step')
          equal(w.sendRejections, [], 'no send rejection when committed fault arrived late')
          equal(w.read('s')?.data['n'], 1, 'PUT committed when fault arrived late')
          return
        }
        equal(w.defects.length, 1, 'one defect for throwing store.committed')
        ok(w.closedWhy()?.startsWith('unknown: '), `onClose begins unknown: (got ${String(w.closedWhy())})`)
        if (w.defects[0]!.startsWith('step start commit ')) {
          sawStartFail += 1
          equal(startedOutcomes[0], false, 'start taken callback reports false when store.committed threw on start')
          equal(w.sendRejections, [], 'no send rejection after closed startup')
        } else {
          sawPutFail += 1
          equal(startedOutcomes[0], true, 'start committed before PUT hit store.committed throw')
          equal(w.sendRejections.length, 1, 'PUT send rejected once with CommitFailed')
          const rejection = w.sendRejections[0]
          ok(
            rejection instanceof CommitFailed && rejection.kind === 'unknown',
            'send rejected with unknown CommitFailed',
          )
        }
      }
    },
  )
  ok(
    sawStartFail > 0 && sawPutFail > 0 && sawCommittedClean > 0,
    'throw-committed explored start-fail, put-fail and clean orderings',
  )

  // 2. `store.durable()` throws when armed by a schedule lane, racing against `close()`
  //    (sticky fault: once armed, any second call to `store.durable()` inside `failCommit` would throw uncaught)
  let sawDurableFail = 0
  let sawDurableClean = 0
  total += await every(kernel, { watermark: true, faults: { store: ['throw-durable'] } }, (w, schedule) => {
    w.start('s', writer(w))
    schedule.does('caller', ['puts', () => w.event('s', 'PUT')], ['asks', () => w.ask('s', 'SAVE', 'asker')])
    schedule.does('host', ['closes', () => w.close('stopping')])
    return () => {
      ok(w.closed(), 'host closed')
      const why = w.closedWhy()
      ok(
        why === 'stopping' || (why !== undefined && why.startsWith('unknown: ')),
        `close reason is stopping or unknown: (got ${String(why)})`,
      )
      if (why !== undefined && why.startsWith('unknown: ')) {
        sawDurableFail += 1
        equal(w.defects.length, 1, 'throwing store.durable on close reports one defect')
      } else {
        sawDurableClean += 1
        equal(w.defects.length, 0, 'clean stop reports no defect')
      }
      const outcomes = w.ends.get('asker')
      equal(outcomes?.length, 1, 'asker ended once')
      if (!outcomes![0]!.ok) equal(outcomes![0]!.failure.kind, 'unconfirmed', 'interrupted ask ended unconfirmed')
    }
  })
  ok(sawDurableFail > 0 && sawDurableClean > 0, 'throw-durable explored both failing and clean close orderings')

  // 3. Schedule-chosen startup throws for `store.durable()` and `store.watch()`: `host()` itself boots on a schedule lane
  //    so the schedule explores both the fault firing before boot (startup failure) and after boot (clean startup).
  for (const startupFault of ['throw-durable', 'throw-watch'] as const) {
    let sawStartupFail = 0
    let sawStartupClean = 0
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule, { watermark: true, faults: { store: [startupFault] } })
      const defects: string[] = []
      const startedOutcomes: boolean[] = []
      let closeWhy: string | undefined
      let h: ReturnType<typeof host> | undefined
      let took = 0
      const def = define({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => {
            const n = (data['n'] as number) + 1
            s.store.put('n', n)
            return { data: { n } }
          },
        },
      })
      schedule.does('boot', [
        'boots and puts',
        () => {
          h = host({
            kernel,
            store: s.store,
            clock: s.clock,
            calls: s.calls,
            outside: { defect: ({ message }) => void defects.push(message) },
            watch: { stepped: () => void (took += 1) },
          })
          h.onClose((why) => {
            closeWhy = why
          })
          h.start('s', def, undefined, undefined, (started) => void startedOutcomes.push(started))
          void h.send('s', { type: 'PUT' })
        },
      ])
      return () => {
        ok(h !== undefined, 'boot task ran')
        equal(startedOutcomes.length, 1, 'start taken callback was told once')
        if (h!.closed()) {
          sawStartupFail += 1
          ok(
            closeWhy?.startsWith('unknown: '),
            `${startupFault} onClose starts with unknown: (got ${String(closeWhy)})`,
          )
          equal(defects.length, 1, `${startupFault} reports one startup defect`)
          equal(startedOutcomes[0], false, `${startupFault} tells start taken(false) on closed host`)
          equal(took, 0, `${startupFault} takes no step after startup failure`)
        } else {
          sawStartupClean += 1
          equal(defects, [], `${startupFault} clean boot raises no defect`)
          equal(startedOutcomes[0], true, `${startupFault} clean boot starts state`)
          equal(h!.read('s')?.data['n'], 1, `${startupFault} clean boot commits and publishes PUT`)
        }
      }
    })
    ok(
      sawStartupFail > 0 && sawStartupClean > 0,
      `${startupFault} startup explored both failing and clean orderings under schedule control`,
    )
    total += orders
  }

  return total
}

/** Explores duplicate and out-of-order watcher notifications on normal commits, lost commits, and post-regression aborts. */
export const watcherAnomalies: Model['run'] = async (kernel) => {
  let total = 0

  // 1. Normal commits with duplicate + out-of-order (regressing) durable notifications
  let sawDuplicateDurableAtMax = 0
  let sawRegressingDurable = 0
  total += await every(kernel, { watermark: true, faults: { watch: 'both' } }, (w, schedule) => {
    w.start('s', writer(w))
    schedule.does(
      'caller',
      ['put 1', () => w.event('s', 'PUT')],
      ['put 2', () => w.event('s', 'PUT')],
      ['reads', () => w.ask('s', 'GET', 'reader')],
    )
    let lastCommit = 0
    w.leaving(({ commit, durable }) => {
      ok(commit <= durable, `commit ${commit} left above durable ${durable}`)
      ok(commit >= lastCommit, 'steps left in commit order despite out-of-order watcher calls')
      lastCommit = commit
    })
    return () => {
      let maxSeen = 0
      let hadDupAtMax = false
      let hadRegression = false
      for (const [kind, upTo] of w.watchEvents) {
        if (kind !== 'durable') continue
        if (upTo === maxSeen && maxSeen > 0) hadDupAtMax = true
        if (upTo < maxSeen) hadRegression = true
        if (upTo > maxSeen) maxSeen = upTo
      }
      if (hadDupAtMax) sawDuplicateDurableAtMax += 1
      if (hadRegression) sawRegressingDurable += 1
      equal(w.defects, [], 'duplicate and regressing durable notifications raise no defect')
      equal(w.commit(), 2, 'both PUTs committed')
      equal(w.read('s')?.data['n'], 2, 'both PUTs published')
      equal(w.ends.get('reader')?.length, 1, 'read-only ask answered once despite regressing durable notifications')
      equal(w.ends.get('reader')?.[0]?.ok, true, 'read-only ask succeeded')
      equal(w.of('log').length, w.took.length, 'each committed step left once')
      ok(w.idle(), 'host comes to rest after anomalous watcher notifications')
    }
  })
  ok(sawDuplicateDurableAtMax > 0, 'watch: both actually delivered duplicate durable at the current high watermark')
  ok(sawRegressingDurable > 0, 'watch: both actually delivered regressing durable notifications')

  // 2. Lost commit with duplicate `lost` and `durable`-after-`lost` notifications
  let sawDuplicateLost = 0
  let sawDirectDurableAfterLost = 0
  total += await every(kernel, { watermark: true, loses: 1, faults: { watch: 'both' } }, (w, schedule) => {
    w.start('s', writer(w))
    schedule.does('caller', ['put 1', () => w.event('s', 'PUT')], ['put 2', () => w.event('s', 'PUT')])
    w.leaving(({ commit }) => ok(commit < 1, 'lost commit never leaves'))
    return () => {
      let lostCount = 0
      let durableBeforeLost = 0
      let durableAfterLost = 0
      for (const [kind] of w.watchEvents) {
        if (kind === 'lost') lostCount += 1
        else if (lostCount === 0) durableBeforeLost += 1
        else durableAfterLost += 1
      }
      if (lostCount >= 2) sawDuplicateLost += 1
      // First sync hits loses: 1 directly with zero prior durable, so durable-after-lost proves the `loses` ooo branch.
      if (durableBeforeLost === 0 && durableAfterLost > 0) sawDirectDurableAfterLost += 1
      ok(w.closed(), 'lost commit closes the system')
      equal(w.defects.length, 1, 'duplicate lost / durable-after-lost produces only one defect')
      ok((w.read('s')?.data['n'] as number | undefined) !== 1, 'lost commit never shown to readers')
    }
  })
  ok(sawDuplicateLost > 0, 'watch: both actually delivered duplicate lost notifications')
  ok(sawDirectDurableAfterLost > 0, 'watch: both actually delivered durable-after-lost from the loses path')

  // 2b. Standalone `watch: 'duplicate'` on normal commit and on lost commit
  let sawStandaloneDupDurable = 0
  total += await every(kernel, { watermark: true, faults: { watch: 'duplicate' } }, (w, schedule) => {
    w.start('s', writer(w))
    schedule.does('caller', ['put 1', () => w.event('s', 'PUT')])
    return () => {
      if (w.watchEvents.filter(([k, n]) => k === 'durable' && n === 1).length >= 2) sawStandaloneDupDurable += 1
      equal(w.defects, [], 'standalone duplicate durable raises no defect')
      equal(w.read('s')?.data['n'], 1, 'PUT published under standalone watch: duplicate')
      ok(w.idle(), 'host comes to rest after standalone duplicate durable')
    }
  })
  ok(sawStandaloneDupDurable > 0, 'standalone watch: duplicate actually delivered duplicate durable(1)')

  let sawStandaloneDupLost = 0
  total += await every(kernel, { watermark: true, loses: 1, faults: { watch: 'duplicate' } }, (w, schedule) => {
    w.start('s', writer(w))
    schedule.does('caller', ['put 1', () => w.event('s', 'PUT')])
    return () => {
      if (w.watchEvents.filter(([k]) => k === 'lost').length >= 2) sawStandaloneDupLost += 1
      ok(w.closed(), 'lost commit closes under standalone watch: duplicate')
      equal(w.defects.length, 1, 'standalone duplicate lost reports one defect')
    }
  })
  ok(sawStandaloneDupLost > 0, 'standalone watch: duplicate actually delivered duplicate lost')

  // 3. Out-of-order regressing `durable(1)` after `durable(2)` followed by an `aborted` commit:
  //    host must keep `durable = Math.max(durable, input.upTo)` so `failCommit`'s stop does not emit a false `'lost'` defect.
  let sawAbortedAfterRegression = 0
  total += await every(
    kernel,
    { watermark: true, catchSendRejections: true, faults: { watch: 'out-of-order', store: ['aborted'] } },
    (w, schedule) => {
      w.start('s', writer(w))
      schedule.does(
        'caller',
        ['put 1', () => w.event('s', 'PUT')],
        ['put 2', () => w.event('s', 'PUT')],
        ['reads', () => w.ask('s', 'GET', 'reader')],
      )
      return () => {
        if (!w.closed()) {
          equal(w.defects, [], 'no defect when abort arrived after all commits')
          equal(w.sendRejections, [], 'no send rejection when all commits succeeded')
          equal(w.read('s')?.data['n'], 2, 'both PUTs published')
          equal(w.ends.get('reader')?.[0]?.ok, true, 'read-only ask succeeded')
          return
        }
        equal(
          w.defects.length,
          1,
          'aborted commit after regressing durable emits only the abort defect (no false lost)',
        )
        ok(
          w.closedWhy()?.startsWith('aborted: '),
          `close reason stays aborted:, never regressed to lost (got ${String(w.closedWhy())})`,
        )
        const defect = w.defects[0]!
        if (defect.startsWith('step event commit ')) {
          equal(w.sendRejections.length, 1, 'aborted PUT rejected once')
          ok(
            w.sendRejections[0] instanceof CommitFailed && w.sendRejections[0].kind === 'aborted',
            'aborted PUT rejected with aborted CommitFailed',
          )
        } else {
          equal(w.sendRejections, [], 'aborted ask does not reject any event send')
          const outcomes = w.ends.get('reader')
          equal(outcomes?.length, 1, 'aborted ask ended once')
          ok(!outcomes![0]!.ok && outcomes![0]!.failure.kind === 'unconfirmed', 'aborted ask ended unconfirmed')
          let maxSeen = 0
          let regressed = false
          for (const [kind, upTo] of w.watchEvents) {
            if (kind !== 'durable') continue
            if (upTo < maxSeen) regressed = true
            if (upTo > maxSeen) maxSeen = upTo
          }
          if (regressed && w.durable() === 2 && w.commit() === 2) sawAbortedAfterRegression += 1
        }
      }
    },
  )
  ok(sawAbortedAfterRegression > 0, 'explored aborted commit after durable(2) and out-of-order durable(1)')

  return total
}

/** Explores clock faults (`cancel-throws` on disarm and close, `duplicate-expiry`) and calls faults. */
export const clockAndCallsFaults: Model['run'] = async (kernel) => {
  let total = 0

  const timerState = define({
    data: { fired: 0 },
    arms: {
      tick: {
        after: 10,
        expired: ({ data }) => ({ data: { fired: (data['fired'] as number) + 1 } }),
      },
    },
    on: {
      ARM: (_e, { arm }) => void arm('tick'),
      DISARM: (_e, { disarm }) => void disarm('tick'),
    },
  })

  // 1a. Clock faults on explicit disarm: throwing cancel + duplicate expiry
  let sawCancelFault = 0
  let sawDuplicateExpired = 0
  total += await every(
    kernel,
    { watermark: false, faults: { clock: ['cancel-throws', 'duplicate-expiry'] } },
    (w, schedule) => {
      w.start('t', timerState)
      schedule.does('caller', ['arms', () => w.event('t', 'ARM')], ['disarms', () => w.event('t', 'DISARM')])
      return () => {
        const fired = (w.read('t')?.data['fired'] as number) ?? 0
        const expiredDeliveries = w.took.filter((t) => t.input.kind === 'expired').length
        if (fired === 1 && expiredDeliveries >= 2) sawDuplicateExpired += 1
        if (w.faults.length > 0) sawCancelFault += 1
        ok(fired <= 1, `duplicate timer expiry handled at most once (fired=${fired})`)
        equal(w.defects, [], 'throwing cancel and duplicate expiry raise no defect')
        ok(w.idle(), 'host comes to rest after clock faults')
      }
    },
  )
  ok(sawCancelFault > 0, 'cancel-throws actually threw on disarm and was caught as a host fault')
  ok(sawDuplicateExpired > 0, 'duplicate-expiry actually delivered the expiry twice while firing at most once')

  // 1b. Clock fault on host close (`shut()`): cancelling a live timer catches throwing cancel
  let sawShutCancelFault = 0
  total += await every(kernel, { watermark: false, faults: { clock: ['cancel-throws'] } }, (w, schedule) => {
    w.start('t', timerState)
    schedule.does('caller', ['arms', () => w.event('t', 'ARM')])
    schedule.does('host', ['closes', () => w.close('stopping')])
    return () => {
      ok(w.closed(), 'host closed even if timer cancel threw during shut')
      equal(w.defects, [], 'throwing timer cancel during shut raises no defect')
      if (w.faults.length > 0) sawShutCancelFault += 1
    }
  })
  ok(sawShutCancelFault > 0, 'cancel-throws actually threw during shut() and was caught as a host fault')

  // 2. Calls faults: schedule-injected work throws / rejects
  for (const callFault of ['work-throws', 'work-rejects'] as const) {
    let sawOk = 0
    let sawFail = 0
    total += await every(kernel, { watermark: false, faults: { calls: [callFault] } }, (w, schedule) => {
      const worker = define({
        data: { ok: 0, failed: 0 },
        answers: {
          RUN: {
            work: () => 'ok',
            done: (outcome, { data }) =>
              outcome.ok
                ? answered('ok', { data: { ok: (data['ok'] as number) + 1 } })
                : answered('failed', { data: { failed: (data['failed'] as number) + 1 } }),
          },
        },
      })
      w.start('w', worker)
      schedule.does('caller', ['asks', () => w.ask('w', 'RUN', 'a1')])
      return () => {
        const okCount = (w.read('w')?.data['ok'] as number) ?? 0
        const failCount = (w.read('w')?.data['failed'] as number) ?? 0
        if (okCount === 1) sawOk += 1
        if (failCount === 1) sawFail += 1
        equal(okCount + failCount, 1, 'work settles once either ok or failed')
        equal(w.ends.get('a1')?.length, 1, 'ask answered once')
        equal(w.defects, [], 'failing work is delivered as outcome, not a defect')
        ok(w.idle(), 'host comes to rest after calls work fault')
      }
    })
    ok(sawOk > 0 && sawFail > 0, `${callFault} explored both succeeding and failing work orderings`)
  }

  // 3. Calls faults: schedule-injected acquire throws / release throws
  for (const holdFault of ['acquire-throws', 'release-throws'] as const) {
    let sawDefect = 0
    let sawClean = 0
    total += await every(kernel, { watermark: false, faults: { calls: [holdFault] } }, (w, schedule) => {
      const holder = define({
        initial: 'on',
        states: {
          on: {
            holds: {
              res: {
                acquire: () => 'resource',
                release: () => {},
              },
            },
            on: { OFF: () => ({ at: 'off' }) },
          },
          off: {},
        },
      })
      w.start('h', holder)
      schedule.does('caller', ['turns off', () => w.event('h', 'OFF')])
      return () => {
        if (w.defects.length > 0) sawDefect += 1
        else sawClean += 1
        equal(w.read('h')?.at, 'off', 'state leaves cleanly even if acquire or release throws')
        ok(w.idle(), 'host comes to rest with nothing owed')
      }
    })
    ok(sawDefect > 0 && sawClean > 0, `${holdFault} explored both throwing and clean hold orderings`)
  }

  return total
}
