// The simulated host's ports: a store, a clock and the calls outside, each done when a schedule says. The schedule
// is `@apackdev/orderings`'s, so the same ports run under every order, under orders drawn from a seed, or under one
// order again. The store says each commit is durable late, or loses one; work lands when its lane is chosen.
//
// Port-member fault matrix (RFC §5.2):
// - Store.step: `aborted`, `unknown`, `throw-before` (before `run(unit)`), `throw-after` (after committing rows).
// - Store.committed: `throw-committed` (throws once armed by the schedule).
// - Store.durable: `throw-durable` (throws once armed by the schedule, on startup if armed before `host()`, or on `close()`).
// - Store.watch: `throw-watch` (throws when registering the watcher once armed by the schedule); watcher notifications
//   may be delivered `duplicate`, `out-of-order`, or `both` on schedule lanes.
// - Clock.now: cannot fail on a real JavaScript clock (`Date.now()` never throws; backward wall-clock jumps are
//   ordinary `Time` values covered by `host.time-never-goes-back`).
// - Clock.after: timer registration is in-process (`setTimeout` cannot fail for finite waits; `package/` chunks long
//   waits). Its failure modes are `lateTimers` (cancelled timer still fires), `duplicate-expiry` (timer callback
//   fires twice on separate lanes), and `cancel-throws` (the returned cancel function throws when called).
// - Calls: distinguish work and adapter failures from faults in a resource job's scheduler. The former return
//   real receipts. An early or invalid receipt instead tests host ownership, including direct release on failure.
import type { Schedule } from '@apackdev/orderings'
import type { Unit } from '../contract/index.ts'
import { simulateResource, type ResourceKind } from '../host/resource.ts'
import type { Calls, Clock, StepEnded, Store, StoreTold } from '../host/index.ts'

export type StoreStepFault = 'aborted' | 'unknown' | 'throw-before' | 'throw-after'
export type StoreMemberFault = StoreStepFault | 'throw-committed' | 'throw-durable' | 'throw-watch'
export type WatchFault = 'duplicate' | 'out-of-order' | 'both'
export type ClockFault = 'cancel-throws' | 'duplicate-expiry'
export type CallsFault =
  | 'work-throws'
  | 'work-rejects'
  | `${ResourceKind}-throws`
  | `${ResourceKind}-early-receipt`
  | `${ResourceKind}-invalid-receipt`

/**
 * Schedule-driven port faults. Every armable fault schedules one task on its own lane so the schedule chooses when
 * (or whether) it fires relative to steps, work, timers and closes, with zero external randomness. When `faults` is
 * omitted, no extra lanes are scheduled and every existing schedule is unchanged.
 */
export interface Faults {
  readonly store?: readonly StoreMemberFault[]
  readonly watch?: WatchFault
  readonly clock?: readonly ClockFault[]
  readonly calls?: readonly CallsFault[]
}

/** How the simulated store answers a host-asked `Store.sync(upTo)` call. */
export type SyncAnswer =
  | { readonly kind: 'durable' }
  | { readonly kind: 'lost'; readonly why?: string }
  | { readonly kind: 'throw'; readonly error?: unknown }
  | { readonly kind: 'reject'; readonly error?: unknown }
  | { readonly kind: 'never' }
  | { readonly kind: 'late'; readonly afterMs: number }

export interface Options {
  /** Whether the store says how far it is durable. Without it a step leaves as it commits. */
  readonly watermark?: boolean
  /**
   * Whether commits wait for a scheduled sync before reaching disk. Defaults to `watermark`: when `false`, every
   * commit is durable on return; when `true`, a commit is durable only once a sync runs and `crash()` drops unsynced
   * commits.
   */
  readonly syncsLater?: boolean
  /** The commit the store loses, with every one after it. */
  readonly loses?: number
  /** How the store answers host-asked `Store.sync(upTo)` calls. Defaults to `{ kind: 'durable' }`. */
  readonly syncAnswer?: SyncAnswer
  /** Whether a timer that was taken back still expires, as one whose expiry was already on its way does. */
  readonly lateTimers?: boolean
  /**
   * Whether what was told to end runs out of time. Without it no such timer is set, since where a schedule lets
   * everything land each of them would only be one more thing to order, and one it can let happen first.
   */
  readonly teardown?: boolean
  /** Schedule-driven faults on the simulated store, clock and calls ports. */
  readonly faults?: Faults
}

/** What survives a simulated crash: the durable watermark and the rows synced up to it. */
export interface CrashRecovery {
  readonly durable: number
  readonly rows: ReadonlyMap<string, unknown>
}

/** What a piece of work did. */
export interface Flown {
  ran: boolean
  /** Whether the host has been told how it ended. */
  ended: boolean
}

/** One operation on a generation. A revoked queued job ends without running. */
export interface HoldCall extends Flown {
  readonly hold: number
  readonly kind: ResourceKind
}

/** What happened to something held. */
export interface Kept {
  acquired: boolean
  released: boolean
  /** Whether its acquire, update or release is on its way. */
  owed: boolean
}

/** How a case tells the simulated store to end its next step. */
export type NextStepFault =
  | { readonly kind: 'aborted'; readonly why: unknown }
  | { readonly kind: 'unknown'; readonly why: unknown }
  | { readonly kind: 'throw'; readonly error: unknown; readonly when?: 'before' | 'after' }
  | { readonly kind: 'crash-between-handlers'; readonly after?: number }

export interface SimStore extends Store {
  /** Writes a row. In a handler it is part of the step, and taken back with a handler that fails. */
  readonly put: (key: string, value: unknown) => void
  readonly get: (key: string) => unknown
  /** Reads a row from the durable disk image (what would survive a crash right now). */
  readonly durableGet: (key: string) => unknown
  /** The number of the last commit, with nothing counted that a step has not finished (never triggers faults). */
  readonly count: () => number
  /** How far the store is durable (observer helper: never triggers `Store.durable` faults). */
  readonly durableCount: () => number
  /**
   * With `upTo` (host asking): schedules or answers the sync ask for `upTo` per the store's `SyncAnswer` mode and
   * increments `syncCount()`. With no argument (test harness flush): runs a sync synchronously up to the latest commit.
   */
  readonly sync: (upTo?: number) => void | Promise<void>
  /** Number of host-asked `sync(upTo)` calls received. */
  readonly syncCount: () => number
  /** Sequence numbers asked for by host `sync(upTo)` calls, in order. */
  readonly syncTargets: () => readonly number[]
  /** Sets how subsequent host-asked `sync(upTo)` calls are answered. */
  readonly setSyncAnswer: (answer: SyncAnswer) => void
  /** Sets how the next single host-asked `sync(upTo)` call is answered. */
  readonly answerSyncNext: (answer: SyncAnswer) => void
  /** Commits a row outside any step (as a pack writing beside the system) without advancing durability. */
  readonly commitBeside: (key: string, value: unknown) => number
  /** Current commit epoch (starts at 0 and advances on `loseTail`). */
  readonly epoch: () => number
  /** Makes it durable up to all it was given, as a store that is flushed as it closes is. */
  readonly flush: () => void
  /** Simulates a crash: drops all uncommitted and unsynced commits, returning the recovered watermark and rows. */
  readonly crash: () => CrashRecovery
  /**
   * Simulates tail loss at recovery in a new epoch: advances the epoch, discards unsynced commits above `durable`, and
   * marks any uncommitted tail as lost so the next `step` writes nothing and returns `{ kind: 'lost', durable, why }`.
   */
  readonly loseTail: (why?: string) => void
  /** Tells the store how its next step ends. Cleared once that step runs. */
  readonly failNext: (how: NextStepFault) => void
}

export interface Sim {
  readonly store: SimStore
  readonly clock: Clock
  readonly calls: Calls
  readonly works: ReadonlyMap<number, Flown>
  readonly holds: ReadonlyMap<number, Kept>
  readonly holdCalls: readonly HoldCall[]
}

export const sim = (schedule: Schedule, options: Options = {}): Sim => {
  const watermark = options.watermark === true
  const syncsLater = options.syncsLater ?? watermark
  const faults = options.faults
  const storeFaults = faults?.store ?? []
  const watchFault = faults?.watch
  const clockFaults = new Set(faults?.clock ?? [])
  const callsFaults = new Set(faults?.calls ?? [])

  const EPOCH_STRIDE = 1_000_000
  let rows = new Map<string, unknown>()
  let durableRows = new Map<string, unknown>()
  const snapshots = new Map<number, Map<string, unknown>>([[0, new Map()]])
  let dirty = false
  let epochNum = 0
  let commit = 0
  let durable = 0
  let notifiedDurable = 0
  let lost = false
  let lostWhy = 'the store lost its uncommitted tail'
  let tailLost: { readonly durable: number; readonly why: string; notified: boolean } | undefined
  let crashed = false
  let told: StoreTold | undefined
  let syncMode: SyncAnswer = options.syncAnswer ?? { kind: 'durable' }
  let nextSyncAnswer: SyncAnswer | undefined
  // The host arms a deadline before requesting a sync. Prompt answers race application timers on
  // their own lane but precede their own deadline. Late, missing and watcher-only answers keep the timer.
  let deadline: { readonly target: number; readonly cancel: () => void } | undefined
  let syncCalls = 0
  const syncHistory: number[] = []
  let nextFault: NextStepFault | undefined
  let committedFault: Error | undefined
  let durableFault: Error | undefined
  let watchThrow: Error | undefined
  let cancelFault: Error | undefined
  let workFault: { readonly mode: 'throw' | 'reject'; readonly error: Error } | undefined
  const armed = new Set<CallsFault>()

  const works = new Map<number, Flown>()
  const holds = new Map<number, Kept>()
  const holdCalls: HoldCall[] = []
  const lanes = new Map<string, { readonly label: string }>()
  /** One lane for each thing that keeps its order: a piece of work, something held, the store. */
  const lane = (label: string): { readonly label: string } => {
    const found = lanes.get(label) ?? { label }
    lanes.set(label, found)
    return found
  }

  // Schedule each armable fault on its own lane so the schedule explores firing it at every interleaving point.
  for (const kind of storeFaults) {
    if (kind === 'aborted') {
      schedule.later(lane('fault store aborted'), () => {
        nextFault = { kind: 'aborted', why: new Error('simulated store aborted') }
      })
    } else if (kind === 'unknown') {
      schedule.later(lane('fault store unknown'), () => {
        nextFault = { kind: 'unknown', why: new Error('simulated store unknown') }
      })
    } else if (kind === 'throw-before') {
      schedule.later(lane('fault store throw-before'), () => {
        nextFault = { kind: 'throw', when: 'before', error: new Error('simulated store.step threw before commit') }
      })
    } else if (kind === 'throw-after') {
      schedule.later(lane('fault store throw-after'), () => {
        nextFault = { kind: 'throw', when: 'after', error: new Error('simulated store.step threw after commit') }
      })
    } else if (kind === 'throw-committed') {
      schedule.later(lane('fault store throw-committed'), () => {
        committedFault = new Error('simulated store.committed threw')
      })
    } else if (kind === 'throw-durable') {
      schedule.later(lane('fault store throw-durable'), () => {
        durableFault = new Error('simulated store.durable threw')
      })
    } else if (kind === 'throw-watch') {
      schedule.later(lane('fault store throw-watch'), () => {
        watchThrow = new Error('simulated store.watch failed')
      })
    }
  }
  if (clockFaults.has('cancel-throws')) {
    schedule.later(lane('fault clock cancel-throws'), () => {
      cancelFault = new Error('simulated clock cancel threw')
    })
  }
  if (callsFaults.has('work-throws')) {
    schedule.later(lane('fault calls work-throws'), () => {
      workFault = { mode: 'throw', error: new Error('simulated work threw') }
    })
  }
  if (callsFaults.has('work-rejects')) {
    schedule.later(lane('fault calls work-rejects'), () => {
      workFault = { mode: 'reject', error: new Error('simulated work rejected') }
    })
  }
  for (const fault of callsFaults) {
    if (fault !== 'work-throws' && fault !== 'work-rejects') {
      schedule.later(lane(`fault calls ${fault}`), () => void armed.add(fault))
    }
  }

  const unit: Unit = (run) => {
    const [held, was] = [new Map(rows), dirty]
    try {
      return run()
    } catch (error) {
      rows = held
      dirty = was
      throw error
    }
  }

  const performCrash = (): CrashRecovery => {
    crashed = true
    rows = new Map(durableRows)
    commit = durable
    dirty = false
    for (const seq of snapshots.keys()) {
      if (seq > durable) snapshots.delete(seq)
    }
    return { durable, rows: new Map(durableRows) }
  }

  const notifyDurable = (reach: number): void => {
    if (crashed || lost || !watermark || reach <= notifiedDurable) return
    notifiedDurable = reach
    told?.durable(reach)
    if (watchFault === 'duplicate' || watchFault === 'both') {
      schedule.later(lane('store dup'), () => told?.durable(reach))
    }
    if ((watchFault === 'out-of-order' || watchFault === 'both') && reach > 1) {
      schedule.later(lane('store ooo'), () => told?.durable(reach - 1))
    }
  }

  const nextCommitNumber = (): number => {
    const base = epochNum * EPOCH_STRIDE
    return commit < base ? base + 1 : commit + 1
  }

  const notifyTailLost = (): void => {
    if (tailLost === undefined || tailLost.notified || !watermark) return
    tailLost.notified = true
    notifiedDurable = Math.max(notifiedDurable, tailLost.durable)
    told?.lost(tailLost.durable, tailLost.why)
  }

  const advanceDurable = (reach: number, notify: boolean): void => {
    if (crashed) return
    if (tailLost !== undefined) {
      if (notify) notifyTailLost()
      return
    }
    if (lost) return
    const bounded = Math.min(reach, commit)
    if (bounded <= durable) {
      if (notify) notifyDurable(durable)
      return
    }
    const loses = options.loses
    if (loses !== undefined && loses <= bounded) {
      const kept = Math.max(durable, loses - 1)
      durable = kept
      durableRows = new Map(snapshots.get(kept) ?? durableRows)
      lost = true
      lostWhy = `the store lost commit ${loses}`
      if (notify && watermark) {
        notifiedDurable = Math.max(notifiedDurable, durable)
        told?.lost(durable, lostWhy)
        if (watchFault === 'duplicate' || watchFault === 'both') {
          schedule.later(lane('store dup'), () => told?.lost(kept, lostWhy))
        }
        if (watchFault === 'out-of-order' || watchFault === 'both') {
          schedule.later(lane('store ooo'), () => told?.durable(kept))
        }
      }
      return
    }
    durable = bounded
    durableRows = new Map(snapshots.get(bounded) ?? rows)
    if (notify) notifyDurable(durable)
  }

  const store: SimStore = {
    watermark,
    step: (run): StepEnded => {
      if (lost) {
        return { kind: 'lost', durable, why: lostWhy }
      }
      const fault = nextFault
      nextFault = undefined
      const [beforeRows, beforeDirty] = [new Map(rows), dirty]
      if (fault?.kind === 'throw' && fault.when === 'before') {
        throw fault.error
      }
      if (fault?.kind === 'crash-between-handlers') {
        const after = fault.after ?? 1
        let handlersRun = 0
        let crashedMidStep: Error | undefined
        const stepUnit: Unit = (inner) => {
          if (crashedMidStep !== undefined) throw crashedMidStep
          if (handlersRun >= after) {
            performCrash()
            crashedMidStep = new Error('simulated crash between handlers')
            throw crashedMidStep
          }
          const gave = unit(inner)
          handlersRun += 1
          return gave
        }
        run(stepUnit)
        if (crashedMidStep !== undefined) {
          performCrash()
          throw crashedMidStep
        }
      } else {
        run(unit)
      }
      if (fault !== undefined && fault.kind !== 'crash-between-handlers') {
        if (fault.kind === 'aborted') {
          rows = beforeRows
          dirty = beforeDirty
          return { kind: 'aborted', why: fault.why }
        }
        if (fault.kind === 'unknown') {
          dirty = false
          return { kind: 'unknown', why: fault.why }
        }
        // `throw` (default or `when: 'after'`): rows committed before throwing
        if (dirty) {
          dirty = false
          commit = nextCommitNumber()
          snapshots.set(commit, new Map(rows))
          if (!syncsLater) {
            durable = commit
            durableRows = new Map(rows)
          }
        }
        throw fault.error
      }
      if (!dirty) return { kind: 'committed', commit }
      dirty = false
      commit = nextCommitNumber()
      snapshots.set(commit, new Map(rows))
      if (!syncsLater) {
        durable = commit
        durableRows = new Map(rows)
      }
      return { kind: 'committed', commit }
    },
    committed: () => {
      if (committedFault !== undefined) throw committedFault
      return commit
    },
    durable: () => {
      if (durableFault !== undefined) throw durableFault
      return durable
    },
    watch: (tell) => {
      if (watchThrow !== undefined) throw watchThrow
      told = tell
      return () => {
        told = undefined
      }
    },
    put: (key, value) => {
      rows.set(key, value)
      dirty = true
    },
    get: (key) => rows.get(key),
    durableGet: (key) => durableRows.get(key),
    count: () => commit,
    durableCount: () => durable,
    sync: (upTo) => {
      if (upTo === undefined) {
        advanceDurable(commit, true)
        return
      }
      syncCalls += 1
      syncHistory.push(upTo)
      // Only the request that armed a deadline can suppress it. A missing or late answer consumes
      // this association too, so a later independent flush cannot take the timer back.
      const mine = deadline?.target === upTo ? deadline : undefined
      if (mine !== undefined) deadline = undefined
      const answer = nextSyncAnswer ?? syncMode
      nextSyncAnswer = undefined
      if (answer.kind === 'throw') {
        throw answer.error ?? new Error('simulated sync throw')
      }
      if (answer.kind === 'reject') {
        return Promise.reject(answer.error ?? new Error('simulated sync rejection'))
      }
      if (answer.kind === 'never') {
        return
      }
      if (answer.kind === 'durable' || answer.kind === 'lost') mine?.cancel()
      if (answer.kind === 'lost') {
        const why = answer.why ?? 'the store lost uncommitted rows'
        schedule.later(lane('store sync'), () => {
          if (crashed) return
          if (tailLost !== undefined) {
            notifyTailLost()
            return
          }
          if (lost) return
          lost = true
          lostWhy = why
          if (watermark) {
            notifiedDurable = Math.max(notifiedDurable, durable)
            told?.lost(durable, why)
          }
        })
        return
      }
      if (answer.kind === 'late') {
        schedule.clock.after(answer.afterMs, () => advanceDurable(upTo, true))
        return
      }
      schedule.later(lane('store sync'), () => advanceDurable(upTo, true))
    },
    syncCount: () => syncCalls,
    syncTargets: () => syncHistory.slice(),
    setSyncAnswer: (answer) => {
      syncMode = answer
    },
    answerSyncNext: (answer) => {
      nextSyncAnswer = answer
    },
    commitBeside: (key, value) => {
      rows.set(key, value)
      commit = nextCommitNumber()
      snapshots.set(commit, new Map(rows))
      if (!syncsLater) {
        durable = commit
        durableRows = new Map(rows)
      }
      return commit
    },
    epoch: () => epochNum,
    flush: () => {
      if (crashed || lost) return
      durable = commit
      durableRows = new Map(rows)
    },
    crash: performCrash,
    loseTail: (why = 'the store lost its uncommitted tail') => {
      epochNum += 1
      if (commit <= durable) {
        rows = new Map(durableRows)
        dirty = false
        return
      }
      if (lost) return
      lost = true
      lostWhy = why
      tailLost = { durable, why, notified: false }
      rows = new Map(durableRows)
      commit = durable
      dirty = false
      for (const seq of snapshots.keys()) {
        if (seq > durable) snapshots.delete(seq)
      }
    },
    failNext: (how) => {
      nextFault = how
    },
  }

  let timerSeq = 0
  const clock: Clock = {
    now: () => schedule.clock.now(),
    elapsed: () => schedule.clock.now(),
    after: (ms, run, purpose, target) => {
      if (purpose === 'teardown' && options.teardown !== true) return () => {}
      const id = ++timerSeq
      const fire = (): void => {
        run()
        if (clockFaults.has('duplicate-expiry')) {
          schedule.later(lane(`timer dup ${id}`), () => run())
        }
      }
      const cancel = schedule.clock.after(ms, fire)
      if (purpose === 'sync' && target !== undefined) deadline = { target, cancel }
      return () => {
        if (deadline?.cancel === cancel) deadline = undefined
        if (options.lateTimers !== true) cancel()
        if (cancelFault !== undefined) {
          const error = cancelFault
          cancelFault = undefined
          throw error
        }
      }
    },
  }

  const calls: Calls = (what, id, job, landed) => {
    const mine = lane(what === 'work' ? `work ${id}` : `hold ${id}`)
    const flown: Flown = { ran: false, ended: false }
    if (what === 'work') works.set(id, flown)
    const kept: Kept = holds.get(id) ?? { acquired: false, released: false, owed: false }
    const resource = simulateResource(job)
    const issue = (kind: ResourceKind): HoldCall => {
      const operation = { kind, hold: id, ran: false, ended: false }
      holdCalls.push(operation)
      kept.owed = true
      return operation
    }
    let current = what === 'work' ? undefined : issue(what)
    if (current) holds.set(id, kept)
    const begin = (kind: ResourceKind) => {
      // Close can claim a new release directly, using this generation's
      // previous hooks. Reuse an already issued release when it was queued.
      if (!current || current.ended) current = issue(kind)
      current.ran = true
      if (kind === 'release') kept.released = true
      return armed.delete(`${kind}-throws`) ? new Error(`simulated ${kind} threw`) : undefined
    }
    const ended = (kind: ResourceKind, success: boolean) => {
      if (kind === 'acquire') kept.acquired = success
      kept.owed = false
      current!.ended = true
    }
    if (resource) {
      resource.begin = begin
      resource.ended = ended
    }
    const lands = (how: Parameters<typeof landed>[0]): void =>
      schedule.later(mine, () => {
        flown.ended = true
        if (what !== 'work') {
          if (!resource) ended(what, how.ok)
          else if (!current!.ended && armed.delete(`${what}-invalid-receipt`))
            return landed({ ok: true, value: undefined })
        }
        landed(how)
      })
    schedule.later(mine, () => {
      flown.ran = true
      if (what !== 'work' && resource && !current!.ended && armed.delete(`${what}-early-receipt`))
        landed({ ok: true, value: undefined })
      let gave: unknown
      try {
        if (what === 'work' && workFault !== undefined) {
          const fault = workFault
          workFault = undefined
          if (fault.mode === 'throw') throw fault.error
          gave = Promise.reject(fault.error)
        } else {
          if (what !== 'work' && !resource) {
            const failure = begin(what)
            if (failure) throw failure
          }
          gave = job()
        }
      } catch (error) {
        lands({ ok: false, error })
        return
      }
      void Promise.resolve(gave).then(
        (value) => lands({ ok: true, value }),
        (error: unknown) => lands({ ok: false, error }),
      )
    })
  }

  return { store, clock, calls, works, holds, holdCalls }
}

export interface SimTransactOptions {
  /** When `true`, each outer `transact` commit is durable on return. Defaults to `false` (syncs later on the schedule). */
  readonly durableOnReturn?: boolean
}

/**
 * A simulated `transact` unit for the runtime's built-in store (`kept`, `runtime/index.ts`): supports nested handler
 * rollback, holds commits off disk until a scheduled sync runs (unless `durableOnReturn` is `true`), and drops
 * unsynced commits on `crash()`. This models apack's wiring without a watermark.
 */
export interface SimTransact {
  readonly transact: Unit
  readonly put: (key: string, value: unknown) => void
  readonly get: (key: string) => unknown
  readonly durableGet: (key: string) => unknown
  readonly count: () => number
  readonly durableCount: () => number
  readonly sync: () => void
  readonly crash: () => CrashRecovery
  /** Arms a simulated crash after `after` (default 1) nested handler units in the next outer `transact`. */
  readonly crashBetweenHandlers: (after?: number) => void
}

export const simTransact = (schedule: Schedule, options: SimTransactOptions = {}): SimTransact => {
  const durableOnReturn = options.durableOnReturn === true
  let rows = new Map<string, unknown>()
  let durableRows = new Map<string, unknown>()
  const snapshots = new Map<number, Map<string, unknown>>([[0, new Map()]])
  let dirty = false
  let commit = 0
  let durable = 0
  let crashed = false
  let depth = 0
  let nestedHandlers = 0
  let crashAfter: number | undefined
  let activeCrashAfter: number | undefined
  let crashedMidStep: Error | undefined

  const lanes = new Map<string, { readonly label: string }>()
  const lane = (label: string): { readonly label: string } => {
    const found = lanes.get(label) ?? { label }
    lanes.set(label, found)
    return found
  }

  const performCrash = (): CrashRecovery => {
    crashed = true
    rows = new Map(durableRows)
    commit = durable
    dirty = false
    for (const seq of snapshots.keys()) {
      if (seq > durable) snapshots.delete(seq)
    }
    return { durable, rows: new Map(durableRows) }
  }

  const advance = (reach: number): void => {
    if (crashed || reach <= durable) return
    durable = reach
    durableRows = new Map(snapshots.get(reach) ?? rows)
  }

  const transact: Unit = (run) => {
    depth += 1
    try {
      if (depth === 1) {
        nestedHandlers = 0
        activeCrashAfter = crashAfter
        crashAfter = undefined
        crashedMidStep = undefined
      }
      const [heldRows, heldDirty] = [new Map(rows), dirty]
      if (depth >= 2) {
        if (crashedMidStep !== undefined) throw crashedMidStep
        if (activeCrashAfter !== undefined && nestedHandlers >= activeCrashAfter) {
          activeCrashAfter = undefined
          performCrash()
          crashedMidStep = new Error('simulated crash between handlers')
          throw crashedMidStep
        }
      }
      let gave: ReturnType<typeof run>
      try {
        gave = run()
      } catch (error) {
        if (crashedMidStep === undefined) {
          rows = heldRows
          dirty = heldDirty
        }
        throw error
      }
      if (depth >= 2) nestedHandlers += 1
      if (depth === 1) {
        if (crashedMidStep !== undefined) {
          performCrash()
          throw crashedMidStep
        }
        if (dirty) {
          dirty = false
          commit += 1
          snapshots.set(commit, new Map(rows))
          if (durableOnReturn) {
            durable = commit
            durableRows = new Map(rows)
          } else {
            const mine = commit
            schedule.later(lane('transact'), () => advance(mine))
            schedule.later(lane('transact group'), () => advance(commit))
          }
        }
      }
      return gave
    } finally {
      depth -= 1
    }
  }

  return {
    transact,
    put: (key, value) => {
      rows.set(key, value)
      dirty = true
    },
    get: (key) => rows.get(key),
    durableGet: (key) => durableRows.get(key),
    count: () => commit,
    durableCount: () => durable,
    sync: () => advance(commit),
    crash: performCrash,
    crashBetweenHandlers: (after = 1) => {
      crashAfter = after
    },
  }
}
