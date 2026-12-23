// What a model runs a kernel in: the host a runtime is, on the simulated store and clock, small enough to visit
// every order its parts can land in. The schedule chooses when each piece of work runs and settles, when what is
// held is acquired and released, when a timer expires, and when the store says a commit is durable or lost. This
// file is what a model reads of that host: every step taken, every output that left, and how each ask ended.
import type { Schedule } from '@apackdev/orderings'
import type { AnyEvent, Data, Def, Kernel, Limits, Outcome, Output, Value } from '../contract/index.ts'
import { host, type Body, type Host, type Ports } from '../host/index.ts'
import { sim, type CrashRecovery, type Faults, type NextStepFault, type SyncAnswer } from '../sim/index.ts'

export type { Body }

/** One step the kernel took, or one input it took no step for. */
export interface Took {
  readonly input: Body
  readonly outputs: readonly Output[]
  /** The commit the step made, or for a step that wrote no row the commit it read at. */
  readonly commit: number
  readonly wrote: boolean
}

/** One output that left, with the commit of its step and how far the store was durable when it did. */
export interface Left {
  readonly output: Output
  readonly commit: number
  readonly durable: number
}

export interface Flight {
  readonly ref: string
  /** What the work was given. */
  readonly input: unknown
  readonly signal: { readonly aborted: boolean }
  readonly ran: boolean
  /** Whether the host has been told how it ended. */
  readonly ended: boolean
}

export interface Held {
  readonly ref: string
  readonly signal: { readonly aborted: boolean }
  readonly acquired: boolean
  readonly released: boolean
  /** Whether its acquire or its release is on its way: the host is still to be told how it ended. */
  readonly owed: boolean
}

export interface Options {
  readonly limits?: Partial<Limits>
  /** Whether the store says how far it is durable. Without it a step leaves as it commits. */
  readonly watermark?: boolean
  /** Whether commits wait for a scheduled sync before reaching disk. Defaults to `watermark`. */
  readonly syncsLater?: boolean
  /** The commit the store loses, with every one after it. */
  readonly loses?: number
  /** Whether a stop finds the store durable up to all it was given, as one that is flushed as it closes is. */
  readonly flushes?: boolean
  /** Schedule-driven port faults on the simulated store, clock and calls ports. */
  readonly faults?: Faults
  /** How the simulated store answers host-asked syncs. */
  readonly syncAnswer?: SyncAnswer
  /** Sync pacing and stall bounds passed to the host. */
  readonly sync?: Ports['sync']
  /** Whether cancelled timers still fire late (defaults to `true`). */
  readonly lateTimers?: boolean
  /** Whether to collect rejected `event()` promises into `sendRejections` instead of letting them fail unhandled. */
  readonly catchSendRejections?: boolean
  /** What is told to end runs out of time, by these limits, at any moment the schedule chooses. */
  readonly teardown?: Ports['teardown']
}

export interface World {
  /** Hands the kernel an input: now, or once the outputs that are leaving have left. */
  readonly send: (input: Body) => void
  readonly start: (ref: string, state: Def, given?: Data, owner?: string, taken?: (started: boolean) => void) => void
  readonly event: (to: string, event: string | AnyEvent) => void
  readonly ask: (to: string, name: string, from: string, args?: unknown) => void
  /** Writes a row. In a handler it is part of the step, and taken back with a handler that fails. */
  readonly put: (key: string, value: unknown) => void
  /** Reads a row from the simulated store directly. */
  readonly get: (key: string) => unknown
  /** Reads a row from the durable disk image of the simulated store. */
  readonly durableGet: (key: string) => unknown
  /** Simulates a crash on the store, discarding uncommitted and unsynced commits. */
  readonly crash: () => CrashRecovery
  /** Tells the simulated store how its next step ends. */
  readonly failNext: (how: NextStepFault) => void
  /** Stops the gate, as a runtime does when its system stops. */
  readonly close: (why: string) => void
  readonly stop: Host['stop']
  readonly drain: Host['drain']
  readonly settled: Host['settled']
  /** What a reader sees: the configuration of the last step that left. */
  readonly read: (ref: string) => Value | undefined
  readonly snapshot: () => Readonly<Record<string, Value>>
  /** What the kernel holds, whether or not it has left. */
  readonly ahead: (ref: string) => Value | undefined
  /** Runs after every step and every input the gate is given: what must hold at each of them. */
  readonly always: (check: () => void) => void
  /** Runs for each output as it leaves, before it is done. */
  readonly leaving: (see: (left: Left) => void) => void
  readonly took: readonly Took[]
  readonly left: readonly Left[]
  readonly of: <K extends Output['kind']>(kind: K) => Extract<Output, { kind: K }>[]
  /** How each ask ended, by its asker: one outcome for each time it was ended. */
  readonly ends: ReadonlyMap<string, readonly Outcome[]>
  /** Every ask the kernel was given, by its asker. */
  readonly asked: ReadonlySet<string>
  readonly defects: readonly string[]
  readonly traces: readonly { readonly about: string; readonly line: string }[]
  readonly works: ReadonlyMap<number, Flight>
  readonly holds: ReadonlyMap<number, Held>
  /** The commits the gate dropped, each with why. */
  readonly dropped: readonly { readonly commit: number; readonly why: string }[]
  readonly commit: () => number
  readonly durable: () => number
  /** Whether the gate halted or was stopped. */
  readonly closed: () => boolean
  /** The reason passed to `onClose`, or `undefined` while open. */
  readonly closedWhy: () => string | undefined
  /** Every fault caught by the host (e.g., throwing timer cancel or callback). */
  readonly faults: readonly unknown[]
  /** Every error that rejected an awaited `event()` call (e.g., `CommitFailed`). */
  readonly sendRejections: readonly unknown[]
  /** Every store watcher notification delivered to the host, in delivery order. */
  readonly watchEvents: readonly (readonly ['durable' | 'lost', number])[]
  /** Number of host-asked `Store.sync(upTo)` calls made on the simulated store. */
  readonly syncCount: () => number
  /** Targets passed to host-asked `Store.sync(upTo)` calls, in order. */
  readonly syncTargets: () => readonly number[]
  /** Commits a row beside the system without advancing durability. */
  readonly commitBeside: (key: string, value: unknown) => number
  readonly idle: () => boolean
}

export const world = (schedule: Schedule, kernel: Kernel, options: Options = {}): World => {
  // A timer that was taken back still expires: its expiry was on its way, and the kernel is to take none of it
  const s = sim(schedule, {
    watermark: options.watermark === true,
    ...(options.syncsLater === undefined ? {} : { syncsLater: options.syncsLater }),
    lateTimers: options.lateTimers ?? true,
    ...(options.teardown === undefined ? {} : { teardown: true }),
    ...(options.loses === undefined ? {} : { loses: options.loses }),
    ...(options.syncAnswer === undefined ? {} : { syncAnswer: options.syncAnswer }),
    ...(options.faults === undefined ? {} : { faults: options.faults }),
  })
  const took: Took[] = []
  const left: Left[] = []
  const ends = new Map<string, Outcome[]>()
  const asked = new Set<string>()
  const defects: string[] = []
  const traces: { readonly about: string; readonly line: string }[] = []
  const works = new Map<number, Flight>()
  const holds = new Map<number, Held>()
  const dropped: { commit: number; why: string }[] = []
  const checks: (() => void)[] = []
  const watchers: ((left: Left) => void)[] = []
  const still = { aborted: false }
  const signals = new Map<number, { readonly aborted: boolean }>()
  const sendRejections: unknown[] = []
  const watchEvents: (readonly ['durable' | 'lost', number])[] = []
  let closeReason: string | undefined

  const observedStore = {
    ...s.store,
    watch: (tell: Parameters<typeof s.store.watch>[0]) =>
      s.store.watch({
        durable: (upTo) => {
          watchEvents.push(['durable', upTo])
          tell.durable(upTo)
        },
        lost: (upTo, why) => {
          watchEvents.push(['lost', upTo])
          tell.lost(upTo, why)
        },
      }),
  }

  const h = host({
    kernel,
    store: observedStore,
    clock: s.clock,
    // A signal is the host's to keep only while what it was given to runs, so it is taken as that is called
    calls: (kind, id, run, done) => {
      const signal = h.signal(id)
      if (signal !== undefined) signals.set(id, signal)
      return s.calls(kind, id, run, done)
    },
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.sync === undefined ? {} : { sync: options.sync }),
    ...(options.teardown === undefined ? {} : { teardown: options.teardown }),
    outside: {
      defect: ({ message }) => void defects.push(message),
      trace: (about, line) => void traces.push({ about, line }),
    },
    watch: {
      stepped: (step) => {
        if (step.input.kind === 'ask') asked.add(step.input.from)
        took.push(step)
      },
      leaves: (output, commit) => {
        const leaves = { output, commit, durable: s.store.durableCount() }
        left.push(leaves)
        for (const see of watchers) see(leaves)
        if (output.kind === 'launch') {
          const id = output.work
          works.set(id, {
            ref: output.ref,
            input: output.input,
            get signal() {
              return signals.get(id) ?? still
            },
            get ran() {
              return s.works.get(id)?.ran === true
            },
            get ended() {
              return s.works.get(id)?.ended === true
            },
          })
        }
        if (output.kind === 'acquire') {
          const id = output.hold
          holds.set(id, {
            ref: output.ref,
            get signal() {
              return signals.get(id) ?? still
            },
            get acquired() {
              return s.holds.get(id)?.acquired === true
            },
            get released() {
              return s.holds.get(id)?.released === true
            },
            get owed() {
              return s.holds.get(id)?.owed !== false
            },
          })
        }
      },
      dropped: (commit, why) => void dropped.push({ commit, why }),
      ended: (to, outcome) => void ends.set(to, [...(ends.get(to) ?? []), outcome]),
      after: () => {
        for (const run of checks) run()
      },
    },
  })

  h.onClose((why) => {
    closeReason = why
  })

  return {
    send: h.input,
    start: h.start,
    event: (to, event) => {
      const sent = h.send(to, typeof event === 'string' ? { type: event } : event)
      if (options.catchSendRejections === true) {
        void sent.catch((error: unknown) => {
          sendRejections.push(error)
        })
      }
    },
    ask: (to, name, from, args) => void h.ask(to, name, args, { from }),
    put: s.store.put,
    get: s.store.get,
    durableGet: s.store.durableGet,
    crash: s.store.crash,
    failNext: s.store.failNext,
    close: (why) => {
      if (options.flushes === true) s.store.flush()
      h.close(why)
    },
    stop: h.stop,
    drain: h.drain,
    settled: h.settled,
    read: h.read,
    snapshot: h.snapshot,
    ahead: h.ahead,
    always: (run) => void checks.push(run),
    leaving: (see) => void watchers.push(see),
    took,
    left,
    of: (kind) =>
      left.flatMap(({ output }) => (output.kind === kind ? [output as Extract<Output, { kind: typeof kind }>] : [])),
    ends,
    asked,
    defects,
    traces,
    works,
    holds,
    dropped,
    commit: s.store.count,
    durable: s.store.durableCount,
    closed: h.closed,
    closedWhy: () => closeReason,
    faults: h.faults,
    sendRejections,
    watchEvents,
    syncCount: s.store.syncCount,
    syncTargets: s.store.syncTargets,
    commitBeside: s.store.commitBeside,
    idle: h.idle,
  }
}
