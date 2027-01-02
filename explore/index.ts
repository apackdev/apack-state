// Explore one system under every ordering its ports can land in, or a seeded sample, and replay any failure.
// Runs `runtime(core)` over `sim/`'s store, clock and calls ports driven by `@apackdev/orderings`.
// Explicitly one system (`scope: 'one-system'`): cross-system transports are not scheduled here.
import {
  explore as runExplore,
  replay as runReplay,
  sample as runSample,
  type Clock as ScheduleClock,
  type Lane,
  type Scenario as OrderingsScenario,
  type Schedule,
} from '@apackdev/orderings'
import type { Limits, StepLog, Unit } from '../contract/index.ts'
import { core } from '../core/index.ts'
import type { Net } from '../door/index.ts'
import type { StepEnded, StopOptions, Store, StoreTold, TeardownOptions } from '../host/index.ts'
import { limitOf } from '../host/teardown.ts'
import { runtime, type Defect, type System, type Tie, type ViewHost } from '../runtime/index.ts'
import {
  sim,
  type CallsFault,
  type ClockFault,
  type CrashRecovery,
  type Faults,
  type Flown,
  type HoldCall,
  type Kept,
  type NextStepFault,
  type SimStore,
  type StoreMemberFault,
  type StoreStepFault,
  type WatchFault,
} from '../sim/index.ts'
import { ReadyLanes, type Task } from './lanes.ts'

export type {
  CallsFault,
  ClockFault,
  CrashRecovery,
  Defect,
  Faults,
  Flown,
  HoldCall,
  Kept,
  Lane,
  Limits,
  Net,
  NextStepFault,
  Schedule,
  ScheduleClock,
  SimStore,
  StepEnded,
  StepLog,
  StopOptions,
  Store,
  StoreMemberFault,
  StoreStepFault,
  StoreTold,
  System,
  TeardownOptions,
  Tie,
  Unit,
  ViewHost,
  WatchFault,
}

/** A callback fault recorded during one explored ordering. */
export interface RecordedFault {
  readonly error: unknown
  readonly what: string
}

/** A trace line emitted during one explored ordering. */
export interface RecordedTrace {
  readonly about: string
  readonly line: string
}

/**
 * The isolated context handed to a scenario for one ordering of a single system.
 * Everything outside the kernel (store, clock, work, holds) runs through `sim(schedule)`.
 */
export interface Run<N extends Net = never> {
  /** One system running `core` on `sim/`'s store, clock and calls ports. */
  readonly system: System<N>
  /** `@apackdev/orderings` schedule driving this ordering. */
  readonly schedule: Schedule
  /** Simulated store backing `system`: read/write rows, sync, crash, or arm faults. */
  readonly store: SimStore
  /** Every defect reported by `system` in this ordering. */
  readonly defects: readonly Defect[]
  /** Every callback fault (`onFault`) reported by `system` in this ordering. */
  readonly faults: readonly RecordedFault[]
  /** Every trace line emitted by `system` in this ordering. */
  readonly traces: readonly RecordedTrace[]
  /** Every error that rejected a `system.send(...)` call (e.g. `CommitFailed` under store faults). */
  readonly sendRejections: readonly unknown[]
  /** Work launched through `sim/`'s calls port in this ordering. */
  readonly works: ReadonlyMap<number, Flown>
  /** Generations observed through `sim/`'s calls port in this ordering. */
  readonly holds: ReadonlyMap<number, Kept>
  /** Individual acquires, updates and releases in issue order, including skipped jobs. */
  readonly holdCalls: readonly HoldCall[]
  /** The reason passed to `onClose`, or `undefined` while open. */
  readonly closedWhy: () => string | undefined
}

/**
 * A scenario for one system: starts states, schedules inputs and fakes on `run.schedule`, and optionally returns a
 * post-condition checked once the schedule reaches rest.
 */
export type ExploreScenario<N extends Net = never> = (
  this: void,
  run: Run<N>,
) => ((this: void) => void | Promise<void>) | void

/** Options shared by `explore`, `everyOrder`, `sample` and `replay`. */
export interface RunOptions {
  /** What this system is called in step logs and ties. */
  readonly name?: string
  /** Whether the simulated store uses a durability watermark. Defaults to `false`. */
  readonly watermark?: boolean
  /** Whether commits wait for a scheduled sync before reaching disk. Defaults to `watermark`. */
  readonly syncsLater?: boolean
  /** The commit number the simulated store loses (with every later commit). */
  readonly loses?: number
  /** Whether a cancelled timer may still fire on its lane. Defaults to `false`. */
  readonly lateTimers?: boolean
  /**
   * How long what was told to end is waited for on the schedule's clock, and that this can run out. Without it nothing
   * is given up on, since every ordering in which a time limit comes first would be one more to run.
   */
  readonly teardown?: TeardownOptions
  /** Schedule-driven faults on the simulated store, clock and calls ports (Row 2). */
  readonly faults?: Faults
  /** Kernel step/reconcile limits. */
  readonly limits?: Partial<Limits>
  /** Runs a step inside an ask's delivery context. */
  readonly deliver?: <T>(this: void, delivery: unknown, run: () => T) => T
  /** Batches work progress updates per frame. */
  readonly frame?: (this: void, run: () => void) => void
  /** Serves views followed by states in this system. */
  readonly views?: ViewHost
  /** Receives each step's log. */
  readonly log?: (this: void, step: StepLog, from: Tie | undefined) => void
  /**
   * Permits defects for which this returns `true`. Any other defect fails the ordering loudly.
   * When omitted, every defect fails the ordering.
   */
  readonly expects?: (this: void, defect: Defect) => boolean
  /**
   * Permits callback faults for which this returns `true`. Any other fault fails the ordering loudly.
   * When omitted, every fault fails the ordering.
   */
  readonly expectsFault?: (this: void, error: unknown, what: string) => boolean
}

/** Options for `explore()` and `everyOrder()`. */
export interface ExploreOptions extends RunOptions {
  /** Maximum orderings to run before stopping incomplete. Positive safe integer or `Infinity` (default `50_000`). */
  readonly limit?: number
}

/** Options for `sample()`. */
export interface SampleOptions extends RunOptions {
  /** 32-bit unsigned integer seed for choosing orderings deterministically. */
  readonly seed: number
  /** Number of orderings to sample (positive safe integer). */
  readonly runs: number
}

/** Options for `replay()`. */
export type ReplayOptions = RunOptions

/** A failing ordering and the choices that led to it. Divergence between runs needs both runs to diagnose. */
export interface Failure {
  /** Plain choice indices that replay this ordering for a deterministic scenario. */
  readonly choices: readonly number[]
  /** Step labels taken in order up to the failure. */
  readonly taken: readonly string[]
  /** The error that failed this ordering. */
  readonly error: unknown
}

/** Complete for the scheduled model. Every ordering the model allows ran and passed on one system. */
export interface CompleteExplored {
  /** One system only: cross-system transports are not scheduled here. */
  readonly scope: 'one-system'
  /** Distinct simulated clock times visited across all runs, in milliseconds. Individual actions may see fewer. */
  readonly times: readonly number[]
  /** How many orderings were run. */
  readonly orderings: number
  /** Every ordering allowed by the model ran and passed. Time advances only when a timer fires. */
  readonly complete: true
  /** Whether equivalent orderings were folded. Always `false` in this version. */
  readonly reduced: false
  readonly stoppedBy?: never
  readonly seed?: never
  readonly failure?: never
}

/** Outcome of an incomplete exploration: stopped by a failure, `limit`, or `sample()`. */
export interface IncompleteExplored {
  /** One system only: cross-system transports are not scheduled here. */
  readonly scope: 'one-system'
  /** Distinct simulated clock times visited across all runs, in milliseconds. Individual actions may see fewer. */
  readonly times: readonly number[]
  /** How many orderings were run. */
  readonly orderings: number
  /** Not every ordering ran: see `stoppedBy`. */
  readonly complete: false
  /** Whether equivalent orderings were folded. Always `false` in this version. */
  readonly reduced: false
  /** Why the run did not finish every ordering. */
  readonly stoppedBy: 'failure' | 'limit' | 'sampled'
  /** Present when run through `sample()`. */
  readonly seed?: number
  /** Present when `stoppedBy === 'failure'`. */
  readonly failure?: Failure
}

/**
 * Outcome of `explore()` or `sample()` on one system.
 * Always states how many orderings ran, whether that was every ordering, and whether equivalent ones were folded.
 */
export type Explored = CompleteExplored | IncompleteExplored

/** Outcome of `replay()` on one system. */
export interface Replayed {
  /** One system only: cross-system transports are not scheduled here. */
  readonly scope: 'one-system'
  /** Distinct simulated clock times visited across all runs, in milliseconds. Individual actions may see fewer. */
  readonly times: readonly number[]
  /** The choices that were replayed. */
  readonly choices: readonly number[]
  /** Step labels taken in order during the replay. */
  readonly taken: readonly string[]
  /** Present if the replayed ordering failed. */
  readonly error?: unknown
}

const makeSystem = runtime(core)
/** As long as a limit can be. */
const NEVER = Number.MAX_SAFE_INTEGER

const errorText = (error: unknown): string => {
  try {
    if (error instanceof Error) return error.message || error.name
    return String(error)
  } catch {
    return 'an unprintable error'
  }
}

/** Divergence compares two runs. A single replay cannot demonstrate it. */
class Divergence extends Error {}

interface Choice {
  readonly ready: readonly string[]
  readonly selected: number
}

interface Coverage {
  readonly times: Set<number>
  previous?: Choice[]
}

const visited = ({ times }: Coverage): number[] => [...times].sort((a, b) => a - b)

/**
 * The scheduler exposes a trace only for failures. Observe each lane's head at the point a step starts,
 * including steps that had no alternative. The scheduler still chooses and runs every step. Unreduced
 * exploration visits prefixes in depth-first order, so the previous trace covers the entire shared prefix.
 */
const observe = (base: Schedule, coverage: Coverage) => {
  let prefix = coverage.previous
  const steps: Choice[] = []
  coverage.previous = steps
  coverage.times.add(base.clock.now())
  const timers = { label: 'the clock' }
  const lanes = new ReadyLanes()
  let divergence: Error | undefined
  const check = (task?: Task): void => {
    coverage.times.add(base.clock.now())
    let selected = -1
    const ready = lanes.active().map(({ tasks }, i) => {
      const head = tasks[0]!
      if (head === task) selected = i
      return head.label
    })
    const last = prefix?.[steps.length]
    if (prefix && (!last || last.ready.length !== ready.length || last.ready.some((name, i) => name !== ready[i]))) {
      divergence = new Divergence(
        `Nondeterministic scenario diverged at step ${steps.length + 1}: expected ready lanes ${JSON.stringify(last?.ready ?? [])}, got ${JSON.stringify(ready)}`,
      )
      prefix = undefined
    }
    if (last?.selected !== selected) prefix = undefined
    steps.push({ ready, selected })
  }
  const add = (lane: Lane, label: string, run: () => void, due = 0) => {
    const { task, remove } = lanes.add(lane, label, due)
    return {
      remove,
      run: () => {
        check(task)
        remove()
        run()
      },
    }
  }
  const timer = (ms: number, run: () => void) => {
    const due = base.clock.now() + Math.max(ms, 0)
    return add(timers, `the clock: ${due} ms`, run, due)
  }
  const clock: ScheduleClock = {
    ...base.clock,
    after(ms, run) {
      const cancel = base.clock.after(ms, () => task.run())
      const task = timer(ms, run)
      return () => {
        task.remove()
        cancel()
      }
    },
    sleep(ms, options) {
      const pending = base.clock.sleep(ms, options)
      // The scheduler rejects these before creating a timer. Do not give the clock a lane yet.
      if (!Number.isFinite(base.clock.now() + ms) || options?.signal?.aborted) return pending
      const task = timer(ms, () => {})
      void pending.then(task.run, task.remove)
      return pending
    },
  }
  const schedule: Schedule = {
    ...base,
    clock: Object.freeze(clock),
    later(lane, run, options) {
      base.later(lane, add(lane, lane.label, run).run, options)
    },
    does(head, ...steps) {
      const lane = { label: typeof head === 'string' ? head : head.label }
      base.does(head, ...steps.map(([label, run]) => [label, add(lane, `${lane.label}: ${label}`, run).run] as const))
    },
    // A work result has its own lane. Observe its start before promise resolution can adopt a thenable.
    work(label, value, options) {
      return new Promise((resolve) => schedule.later({ label }, () => resolve(value), options))
    },
    breaks(label, error, options) {
      return new Promise((_, reject) => schedule.later({ label }, () => reject(error), options))
    },
  }
  return {
    schedule: Object.freeze(schedule),
    rest: () => {
      check()
      if (divergence) throw divergence
    },
    pending: () => lanes.active().length > 0,
  }
}

// A postcondition runs after orderings has drained the schedule. One turn, as in the scheduler itself,
// lets all settled promises run to completion without advancing simulated time or imposing a wall-clock timeout.
declare const MessageChannel: new () => {
  readonly port1: { onmessage: () => void; close(): void }
  readonly port2: { postMessage(message: number): void; close(): void }
}
const unsupportedWait = () =>
  new Error(
    'Postcondition needs work after the schedule came to rest. Schedule it in the scenario and check its result in the postcondition.',
  )
const atRest = async (waiting: Promise<void>): Promise<void> => {
  const { port1, port2 } = new MessageChannel()
  try {
    await Promise.race([
      waiting,
      new Promise<never>((_, reject) => {
        port1.onmessage = () => reject(unsupportedWait())
        port2.postMessage(0)
      }),
    ])
  } finally {
    port1.close()
    port2.close()
  }
}

const buildScenario =
  <N extends Net>(scenario: ExploreScenario<N>, options: RunOptions, coverage: Coverage): OrderingsScenario =>
  (base) => {
    const observed = observe(base, coverage)
    const { schedule } = observed
    const { deliver, expects, expectsFault, frame, log } = options
    const storeFaults = options.faults?.store ?? []
    const hasStartupFault = storeFaults.includes('throw-watch') || storeFaults.includes('throw-durable')

    const s = sim(schedule, {
      ...(options.watermark === undefined ? {} : { watermark: options.watermark }),
      ...(options.syncsLater === undefined ? {} : { syncsLater: options.syncsLater }),
      ...(options.loses === undefined ? {} : { loses: options.loses }),
      ...(options.lateTimers === undefined ? {} : { lateTimers: options.lateTimers }),
      ...(options.teardown === undefined ? {} : { teardown: true }),
      ...(options.faults === undefined ? {} : { faults: options.faults }),
    })

    const defects: Defect[] = []
    const faults: RecordedFault[] = []
    const traces: RecordedTrace[] = []
    const sendRejections: unknown[] = []
    let closeReason: string | undefined
    let after: ((this: void) => void | Promise<void>) | void

    const boot = (): void => {
      const sys = makeSystem<N>({
        ...(options.name === undefined ? {} : { name: options.name }),
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        ...(options.limits === undefined ? {} : { limits: options.limits }),
        // A deadline nothing here fires is none: one that passed unheard would have what is owed done outside the schedule
        teardown: options.teardown === undefined ? { timeoutMs: NEVER, borrowGraceMs: NEVER } : options.teardown,
        ...(deliver === undefined ? {} : { deliver: (delivery, run) => deliver(delivery, run) }),
        ...(frame === undefined ? {} : { frame: (run) => frame(run) }),
        ...(options.views === undefined ? {} : { views: options.views }),
        ...(log === undefined ? {} : { log: (step, from) => log(step, from) }),
        onDefect: (defect) => {
          defects.push(defect)
        },
        onFault: (error, what) => {
          faults.push({ error, what })
        },
        trace: (about, line) => {
          traces.push({ about, line })
        },
      })

      sys.onClose((why) => {
        closeReason = why
      })

      if (options.teardown === undefined) {
        const { stop, drain } = sys
        const unlimited = sys as { stop: System<N>['stop']; drain: System<N>['drain'] }
        // One that is no limit is an error all the same
        unlimited.stop = (of, limit) => (limitOf(limit, NEVER), stop(of))
        unlimited.drain = (owner, limit) => (limitOf(limit, NEVER), drain(owner))
      }

      // Record commit rejections on a side branch so unawaited `void system.send(...)` under store faults
      // never triggers an unhandled rejection while awaited `await system.send(...)` still rejects with `CommitFailed`.
      const rawSend = sys.send
      ;(sys as { send: System<N>['send'] }).send = (to, event) => {
        const sent = rawSend(to, event)
        void sent.catch((error: unknown) => {
          sendRejections.push(error)
        })
        return sent
      }

      const run: Run<N> = {
        system: sys,
        schedule,
        store: s.store,
        defects,
        faults,
        traces,
        sendRejections,
        works: s.works,
        holds: s.holds,
        holdCalls: s.holdCalls,
        closedWhy: () => closeReason,
      }

      after = scenario(run)
    }

    // When startup store faults (`throw-watch` / `throw-durable`) are enabled, boot the system on its own schedule
    // lane so the schedule explores the fault firing both before boot (startup failure) and after boot (clean boot).
    if (hasStartupFault) {
      schedule.later({ label: 'boot' }, boot)
    } else {
      boot()
    }

    return async () => {
      observed.rest()
      // Catch fakes that left work or a hold pending outside the schedule (e.g. a real timer or real I/O).
      for (const [id, flown] of s.works) {
        if (flown.ran && !flown.ended) {
          throw new Error(
            `work #${id} stayed pending after the schedule came to rest; fakes in explore must return a value, a settled promise, or wait on the schedule (not a real timer or real I/O)`,
          )
        }
      }
      for (const [id, kept] of s.holds) {
        if (kept.owed) {
          throw new Error(
            `hold #${id} stayed pending after the schedule came to rest; fakes in explore must return a value, a settled promise, or wait on the schedule (not a real timer or real I/O)`,
          )
        }
      }

      const checkReports = (fromFault: number, fromDefect: number): void => {
        const unexpectedFaults = faults.slice(fromFault).filter((f) => expectsFault?.(f.error, f.what) !== true)
        if (unexpectedFaults.length > 0) {
          const first = unexpectedFaults[0]!
          throw new Error(
            `unexpected fault in ${first.what}: ${errorText(first.error)}`,
            first.error !== undefined ? { cause: first.error } : undefined,
          )
        }

        const unexpectedDefects = defects.slice(fromDefect).filter((d) => expects?.(d) !== true)
        if (unexpectedDefects.length > 0) {
          const first = unexpectedDefects[0]!
          const lines = unexpectedDefects.map((d) => (d.ref === undefined ? d.message : `[${d.ref}] ${d.message}`))
          throw new Error(
            unexpectedDefects.length === 1
              ? `unexpected defect: ${lines[0]}`
              : `unexpected defects (${unexpectedDefects.length}): ${lines.join('; ')}`,
            first.error !== undefined ? { cause: first.error } : undefined,
          )
        }
      }
      checkReports(0, 0)
      if (after !== undefined) {
        const beforeFaults = faults.length
        const beforeDefects = defects.length
        try {
          const waiting = after()
          // Give a void postcondition's queued microtasks a chance to report defects and faults too.
          if (waiting === undefined) await Promise.resolve()
          else await atRest(waiting)
        } finally {
          checkReports(beforeFaults, beforeDefects)
        }
        if (observed.pending()) throw unsupportedWait()
      }
    }
  }

/**
 * Formats an `Explored` result for humans. Always states the ordering count, whether the run was complete or
 * incomplete (with why), that equivalence reduction is off, and that it ran one system.
 */
export const formatExplored = (result: Explored): string => {
  const clock = `Clock times visited across all steps (ms): ${result.times.join(', ')}`
  const unit = result.orderings === 1 ? 'ordering' : 'orderings'
  if (result.complete) {
    return `${result.orderings} ${unit} passed (complete for the scheduled model, unreduced, one system)\n${clock}`
  }
  if (result.failure !== undefined) {
    const seedNote = result.seed === undefined ? '' : `, seed ${result.seed}`
    const steps = result.failure.taken.map((step) => `  ${step}`).join('\n')
    const replayNote =
      result.failure.error instanceof Divergence
        ? 'schedule diverged between runs'
        : `replay with [${result.failure.choices.join(', ')}]`
    const header = `Failed on ordering ${result.orderings} (INCOMPLETE: failed${seedNote}, unreduced, one system; ${replayNote}):`
    const body = steps === '' ? errorText(result.failure.error) : `${steps}\n${errorText(result.failure.error)}`
    return `${header}\n${body}\n${clock}`
  }
  if (result.stoppedBy === 'sampled') {
    const seedNote = result.seed === undefined ? '' : ` from seed ${result.seed}`
    return `${result.orderings} ${unit} ran without failure (INCOMPLETE: sampled${seedNote}, unreduced, one system)\n${clock}`
  }
  return `${result.orderings} ${unit} ran without failure (INCOMPLETE: stopped at limit, unreduced, one system)\n${clock}`
}

/**
 * Explores one system under every ordering its lanes allow, stopping at the first failure or at `limit`.
 * Never folds equivalent orderings (`reduced: false`). Always reports `orderings`, `complete`, `reduced`, and
 * `scope: 'one-system'`.
 */
export const explore = async <N extends Net = never>(
  scenario: ExploreScenario<N>,
  options: ExploreOptions = {},
): Promise<Explored> => {
  const coverage: Coverage = { times: new Set() }
  const res = await runExplore(buildScenario(scenario, options, coverage), {
    ...(options.limit === undefined ? {} : { limit: options.limit }),
    reduce: false,
  })
  if (res.failure !== undefined) {
    return {
      scope: 'one-system',
      times: visited(coverage),
      orderings: res.orderings,
      complete: false,
      reduced: false,
      stoppedBy: 'failure',
      failure: {
        choices: [...res.failure.choices],
        taken: [...res.failure.taken],
        error: res.failure.error,
      },
    }
  }
  if (res.complete) {
    return {
      scope: 'one-system',
      times: visited(coverage),
      orderings: res.orderings,
      complete: true,
      reduced: false,
    }
  }
  return {
    scope: 'one-system',
    times: visited(coverage),
    orderings: res.orderings,
    complete: false,
    reduced: false,
    stoppedBy: 'limit',
  }
}

/**
 * Explores one system under every ordering and throws if any ordering fails or if `limit` stops the run incomplete.
 * Returns the complete result (`complete: true`, `reduced: false`, `scope: 'one-system'`).
 */
export const everyOrder = async <N extends Net = never>(
  scenario: ExploreScenario<N>,
  options: ExploreOptions = {},
): Promise<CompleteExplored> => {
  const result = await explore(scenario, options)
  if (result.complete) return result
  throw new Error(formatExplored(result), result.failure !== undefined ? { cause: result.failure.error } : undefined)
}

/**
 * Explores one system under `runs` orderings chosen deterministically from a 32-bit unsigned integer `seed`.
 * Always returns `complete: false`, `reduced: false`, `scope: 'one-system'`, and `seed`.
 */
export const sample = async <N extends Net = never>(
  scenario: ExploreScenario<N>,
  options: SampleOptions,
): Promise<IncompleteExplored> => {
  const coverage: Coverage = { times: new Set() }
  const res = await runSample(buildScenario(scenario, options, coverage), {
    seed: options.seed,
    runs: options.runs,
  })
  if (res.failure !== undefined) {
    return {
      scope: 'one-system',
      times: visited(coverage),
      orderings: res.orderings,
      complete: false,
      reduced: false,
      stoppedBy: 'failure',
      seed: options.seed,
      failure: {
        choices: [...res.failure.choices],
        taken: [...res.failure.taken],
        error: res.failure.error,
      },
    }
  }
  return {
    scope: 'one-system',
    times: visited(coverage),
    orderings: res.orderings,
    complete: false,
    reduced: false,
    stoppedBy: 'sampled',
    seed: options.seed,
  }
}

/**
 * Replays one ordering of one system from the plain `choices` returned by a failing `explore()`, `everyOrder()` or
 * `sample()` run. Throws `RangeError` if the choices are invalid, out of range, or stale for the scenario.
 */
export const replay = async <N extends Net = never>(
  scenario: ExploreScenario<N>,
  choices: readonly number[],
  options: ReplayOptions = {},
): Promise<Replayed> => {
  const coverage: Coverage = { times: new Set() }
  const res = await runReplay(buildScenario(scenario, options, coverage), choices)
  return {
    scope: 'one-system',
    times: visited(coverage),
    choices: [...choices],
    taken: [...res.taken],
    ...('error' in res ? { error: res.error } : {}),
  }
}
