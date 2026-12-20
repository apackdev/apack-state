// What a test of a state uses: a clock moved by hand, a wait for a state to be some way, a guard that fails on a
// defect, two systems joined as a backend and its window are, and runs of events drawn from a seed.

import type { AnyEvent, Def } from '../contract/index.ts'
import { answered, state, type Asks, type Read, type Shape, type State } from '../door/index.ts'
import {
  CommitFailed,
  type Clock,
  type Defect,
  type Giving,
  type Handle,
  type Shown,
  type Store,
  type System,
} from '../runtime/index.ts'
import { system as made } from './index.ts'
import { seeded, type Random } from './random.ts'

export { seeded, type Random }

export interface ManualClock extends Clock {
  /**
   * Moves the time on, running each timer that falls due, in the order they fall due and then the order set. The
   * time never goes back: an amount below nothing is refused, and a timer that moves the clock further leaves it there.
   */
  readonly advance: (ms: number) => void
  /** How many timers are set and have neither run nor been taken back. */
  readonly pending: () => number
}

/** A clock that stands still until it is moved. */
export const manualClock = (start = 0): ManualClock => {
  let now = start
  let made = 0
  const timers = new Map<number, { readonly due: number; readonly run: () => void }>()
  return {
    now: () => now,
    after: (ms, run) => {
      const id = made++
      timers.set(id, { due: now + ms, run })
      return () => void timers.delete(id)
    },
    advance: (ms) => {
      if (!Number.isFinite(ms) || ms < 0)
        throw new Error(`a clock is moved on, and ${String(ms)} is not a time to move it by`)
      const until = now + ms
      for (;;) {
        let next: number | undefined
        for (const [id, timer] of timers) {
          if (timer.due > until) continue
          if (next === undefined || timer.due < (timers.get(next)?.due ?? 0)) next = id
        }
        if (next === undefined) break
        const timer = timers.get(next)
        timers.delete(next)
        if (timer === undefined) break
        now = Math.max(now, timer.due)
        timer.run()
      }
      // A timer may have moved the clock on itself, and it does not go back
      now = Math.max(now, until)
    },
    pending: () => timers.size,
  }
}

/** What gives a wait up: an `AbortSignal`, as far as a wait uses one. */
export interface Aborting {
  readonly aborted: boolean
  readonly reason?: unknown
  readonly addEventListener: (type: 'abort', listener: () => void) => void
  readonly removeEventListener: (type: 'abort', listener: () => void) => void
}

export interface WaitForOptions {
  /** Gives the wait up as it aborts, with its reason. */
  readonly signal?: Aborting
  /**
   * How many steps that changed the state waited for may leave with `is` not so before the wait is given up: a whole
   * number, or `Infinity`, which is what it is without one. Steps that changed only other states do not count.
   */
  readonly steps?: number
}

/**
 * Settles with what the state shows once `is` says it is so: now, or when a step that changed a state has left.
 * It is given up, as a rejection that says why, when the state is not running as the wait begins, when it stops,
 * when the system closes, when `is` throws, when the signal aborts, or once the steps it is bounded by have left.
 * Once it has settled it holds nothing of the system's or the signal's.
 */
export function waitFor<S extends Shape, V extends Shown<S>>(
  system: System,
  of: Handle<S, never>,
  is: (this: void, shown: Shown<S>) => shown is V,
  options?: WaitForOptions,
): Promise<V>
export function waitFor<S extends Shape>(
  system: System,
  of: Handle<S, never>,
  is: (this: void, shown: Shown<S>) => boolean,
  options?: WaitForOptions,
): Promise<Shown<S>>
export function waitFor<S extends Shape>(
  system: System,
  of: Handle<S, never>,
  is: (this: void, shown: Shown<S>) => boolean,
  options: WaitForOptions = {},
): Promise<Shown<S>> {
  return new Promise((resolve, reject) => {
    const { signal, steps = Infinity } = options
    if (!(steps === Infinity || (Number.isInteger(steps) && steps >= 0))) {
      reject(new RangeError(`a wait is bounded by a whole number of steps, and ${String(steps)} is none`))
      return
    }
    if (signal?.aborted === true) {
      reject(signal.reason)
      return
    }
    let left = steps
    let over = false
    const stops: (() => void)[] = []
    const end = (settle: () => void): void => {
      over = true
      for (const stop of stops.splice(0)) stop()
      settle()
    }
    const giveUp = (why: string): void => end(() => reject(new Error(`${of.ref} was waited for, and ${why}`)))
    /** Looks at the state: as the wait begins, or once a step that changed the states `changed` names has left. */
    const look = (changed?: readonly string[]): void => {
      let shown: Shown<S> | undefined
      try {
        shown = system.read(of)
        if (shown !== undefined && is(shown)) {
          const found = shown
          end(() => resolve(found))
          return
        }
      } catch (error) {
        end(() => reject(error))
        return
      }
      if (system.closed()) return giveUp('the system has closed')
      if (shown === undefined) return giveUp(changed === undefined ? 'it is not running' : 'it stopped')
      if (changed?.includes(of.ref) === true) left -= 1
      if (left <= 0) giveUp(`${steps} step(s) of it left with it not so`)
    }
    look()
    if (over) return
    stops.push(system.subscribe((changed) => look(changed)))
    if (over) return
    stops.push(system.onClose((why) => giveUp(`the system closed: ${why}`)))
    if (signal === undefined || over) return
    const aborted = (): void => end(() => reject(signal.reason))
    signal.addEventListener('abort', aborted)
    stops.push(() => signal.removeEventListener('abort', aborted))
  })
}

export interface DefectGuardOptions {
  /** Returns true for a defect the test expects; `check` throws only for defects not expected. */
  readonly expects?: (this: void, defect: Defect) => boolean
}

export interface DefectGuard {
  /** Hand it to a system as `onDefect`. */
  readonly onDefect: (defect: Defect) => void
  readonly defects: readonly Defect[]
  /** Throws if there was an unexpected defect, naming each. Call it when the test has done what it does. */
  readonly check: () => void
}

/** Keeps every defect a system reports, for a test that expects none or only those `expects` says it expects. */
export const defectGuard = (options?: DefectGuardOptions): DefectGuard => {
  const expects = options?.expects
  const defects: Defect[] = []
  return {
    onDefect: (defect) => void defects.push(defect),
    defects,
    check: () => {
      const unexpected = expects === undefined ? defects : defects.filter((defect) => expects(defect) !== true)
      if (unexpected.length === 0) return
      throw new Error(`${unexpected.length} defect(s): ${unexpected.map((defect) => defect.message).join('; ')}`)
    },
  }
}

/**
 * Joins a window and a backend as a transport would: what either tells a name no peer of its has goes to the
 * other, and the window's views are followed through the backend. It gives a way to part them.
 */
export const connect = (window: System, backend: System): (() => void) => {
  const parts = [window.attach(backend.port), backend.attach(window.port)]
  return () => {
    for (const part of parts) part()
  }
}

/** Every event a definition takes under `on`, at any depth: what the state says it may be sent. */
const declared = (def: Def): Set<string> => {
  const found = new Set<string>()
  const walk = (at: Def): void => {
    for (const type of Object.keys(at.on ?? {})) found.add(type)
    for (const inner of Object.values(at.states ?? {})) walk(inner)
  }
  walk(def)
  return found
}

/** One way to make each event a state takes, by its type, from numbers drawn from a seed. */
export type Makers<E extends AnyEvent> = {
  readonly [K in E['type']]: (this: void, random: Random) => Extract<E, { type: K }>
}

/** What `fromEvents` runs: a state, the events it is sent and what holds after each, drawn from a seed. */
export type FromEvents<S extends Shape, E extends AnyEvent, A extends Asks> = {
  /** The state, and a way to make each event it takes under `on`. An event it takes with no way to make it is refused. */
  readonly state: State<S, E, A>
  readonly events: Makers<E>
  /** Sets up what the state runs among, on the system and the clock of the run, before the state is started. */
  readonly around?: (this: void, system: System, clock: ManualClock) => void
  /** Holds after every step that changed anything: what is read of the state then, and what was sent so far. */
  readonly always: (this: void, shown: Shown<S> | undefined, sent: readonly Read<E>[]) => void
  /** Returns true for a defect the run expects, which does not fail the run. */
  readonly expects?: (this: void, defect: Defect) => boolean
  /** How many events a run sends, how many runs there are, and the seed the first is drawn from. */
  readonly steps: number
  readonly runs: number
  readonly seed: number
} & (Giving<S> extends [given: infer G] ? { readonly given: G } : { readonly given?: never })

/**
 * Runs a state on the events it takes: each run sends `steps` of them, drawn from its seed, one after another, each
 * once the step the one before began has left, on a system of its own with a clock that stands still. `always` is held
 * after every step that changed anything, and a defect fails the run too. It throws for the first run that fails,
 * naming the seed that makes it again and the events it sent; nothing more is sent once something has failed.
 */
export const fromEvents = async <S extends Shape, E extends AnyEvent, A extends Asks>(
  options: FromEvents<S, E, A>,
): Promise<void> => {
  const makers = options.events as Readonly<Record<string, (random: Random) => E>>
  const types = [...declared(options.state)].sort()
  const missing = types.filter((type) => !Object.hasOwn(makers, type))
  if (missing.length > 0) throw new Error(`No way to make ${missing.join(', ')}, which the state takes`)
  if (types.length === 0) throw new Error('The state takes no event, so there is nothing to send it')
  for (let run = 0; run < options.runs; run++) {
    const seed = (options.seed + run) >>> 0
    const random = seeded(seed)
    const events = Array.from({ length: options.steps }, () => {
      const make = makers[random.pick(types)] as (r: Random) => Read<E>
      return make(random)
    })
    const sent: Read<E>[] = []
    let failed: { readonly error: unknown } | undefined
    const fail = (error: unknown): void => void (failed ??= { error })
    const { expects } = options
    const clock = manualClock()
    const sys = made({
      clock,
      onDefect: (defect) => {
        try {
          if (expects?.(defect) === true) return
        } catch (error) {
          fail(error)
          return
        }
        fail(new Error(`a defect: ${defect.message}`, { cause: defect }))
      },
    })
    try {
      const { around, always } = options
      around?.(sys, clock)
      const start = sys.start as unknown as (ref: string, state: State<S, E, A>, ...given: unknown[]) => Handle<S, E, A>
      const handle =
        'given' in options ? start('under test', options.state, options.given) : start('under test', options.state)
      sys.subscribe(() => {
        try {
          always(sys.read(handle), sent)
        } catch (error) {
          fail(error)
        }
      })
      for (const event of events) {
        if (failed !== undefined) break
        sent.push(event)
        await sys.send(handle, event)
      }
    } catch (error) {
      fail(error)
    } finally {
      sys.close()
    }
    if (failed === undefined) continue
    const { error } = failed
    const what = sent.map((event) => event.type).join(', ') || 'nothing'
    throw new Error(
      `Run ${run + 1}, from seed ${seed}, failed after sending ${what}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

// ---- Store conformance kit ----

/** Common row helpers and optional crash/sync hooks shared by every store harness. */
interface StoreHarnessBase {
  /** Writes a row inside the active step's handler unit. */
  readonly put: (this: void, key: string, value: unknown) => void
  /** Reads the row stored for `key` (after a crash, reads what survived recovery). */
  readonly get: (this: void, key: string) => unknown
  /**
   * Flushes/syncs pending commits to durability without waiting on real timers. Required whenever
   * `store.watermark === true` (checkStore rejects a watermark store without `sync` before running any case). By the
   * time `sync()` returns (or its returned promise resolves), the store must have advanced durability and notified
   * `watch.durable()` for the flushed commits; fire-and-forget timers scheduled after `sync()` returns are not waited
   * for.
   */
  readonly sync?: (this: void) => void | Promise<void>
  /**
   * Runs callbacks already queued by the store without requesting a flush. Case 4 uses this to observe the
   * store's own `Store.sync(upTo)`. Supply it if the notification needs a manual schedule, timer, or other
   * deferred work beyond a microtask. Case 5 runs it just before `crash()`. Without `drain()`,
   * Case 5 is only guaranteed to catch early durability notifications made synchronously with the commit and lies
   * already reflected by `store.durable()`; anything scheduled asynchronously for later (microtask, macrotask, or
   * timer) is guaranteed to be caught only when `drain()` flushes it.
   */
  readonly drain?: (this: void) => void | Promise<void>
  /**
   * Simulates or triggers a crash dropping uncommitted and unsynced commits, returning the recovered durable commit
   * number (or `void` if `store.durable()` and `get()` already reflect the post-crash state).
   */
  readonly crash?: (this: void) => number | void | Promise<number | void>
  /**
   * Arms a crash to fire between handler 1 and handler 2 of the next multi-handler step, discarding uncommitted
   * writes and failing the step.
   */
  readonly crashBetweenHandlers?: (this: void) => void
  /**
   * Simulates a tail loss where commits above `durable` are lost and any subsequent write is refused (closing the
   * system or reporting `lost`).
   */
  readonly loseTail?: (this: void) => void | Promise<void>
  /** Releases resources held by this harness after the case ends. */
  readonly close?: (this: void) => void | Promise<void>
}

/**
 * One fresh store instance handed to a store conformance case: either a `Store` port or a `volatile` unit wired
 * through the runtime's built-in store.
 */
export type StoreHarness =
  | (StoreHarnessBase & { readonly store: Store; readonly volatile?: undefined })
  | (StoreHarnessBase & { readonly volatile: <T>(this: void, run: () => T) => T; readonly store?: undefined })

export interface CheckStoreOptions {
  /** Creates a fresh store harness for one conformance case. */
  readonly create: (this: void) => StoreHarness | Promise<StoreHarness>
}

export interface StoreCaseResult {
  readonly name: string
  readonly status: 'passed' | 'skipped'
  readonly reason?: string
}

const assertThat = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message)
}

/**
 * Runs the store conformance suite against a store factory. Every watermark store (`store.watermark === true`) must
 * supply `sync` (rejected before any case runs if omitted), and by the time `sync()` returns or resolves, what it
 * flushed must have been told to `watch.durable`. Case 4 checks an optional `Store.sync(upTo)` independently of
 * the harness flush. Cases 5 and 7 withhold the host's request while injecting the fault.
 * Without `drain()`, Case 5 is only guaranteed to catch synchronous
 * early tells and `store.durable()` lies; asynchronous tells (microtask, macrotask, or timer) require `drain()`.
 * A read-only step may return an older snapshot. A writing step must return the current commit.
 * Crash and tail-loss cases use `crash`, `crashBetweenHandlers`, or `loseTail`. A missing hook or a watermark
 * store already durable on return with no unsynced tail yields `'skipped'` with the reason. Throws on the first
 * failing case, naming the case and what broke.
 */
export const checkStore = async (options: CheckStoreOptions): Promise<readonly StoreCaseResult[]> => {
  const { create } = options
  const results: StoreCaseResult[] = []
  // Count the writes we request directly. A broken store can leave committed()
  // unchanged even on a write, so the commit numbers alone cannot tell us.
  let writes = 0
  const trackWrites =
    (put: StoreHarness['put']): StoreHarness['put'] =>
    (key, value) => {
      writes++
      put(key, value)
    }

  const runCase = async (
    name: string,
    body: (harness: StoreHarness) => Promise<'passed' | { readonly skipped: string }>,
  ): Promise<void> => {
    const harness = await create()
    const { close } = harness
    try {
      if (harness.store?.watermark === true && harness.sync === undefined) {
        throw new Error(
          'a watermark store (store.watermark === true) must supply a sync() hook to checkStore so durability can be driven without waiting on a wall clock',
        )
      }
      try {
        const outcome = await body(harness)
        if (outcome === 'passed') results.push({ name, status: 'passed' })
        else results.push({ name, status: 'skipped', reason: outcome.skipped })
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        throw new Error(`store check "${name}" failed: ${detail}`, { cause: error })
      }
    } finally {
      if (close !== undefined) await close()
    }
  }

  const openSystem = (
    harness: StoreHarness,
    opts: {
      readonly store?: Store
      readonly onDefect?: (defect: Defect) => void
      readonly onFault?: (error: unknown, what: string) => void
      readonly trace?: (about: string, line: string) => void
    } = {},
  ): System => {
    const clock = manualClock()
    if (opts.store !== undefined) {
      return made({
        store: opts.store,
        clock,
        ...(opts.onDefect === undefined ? {} : { onDefect: opts.onDefect }),
        ...(opts.onFault === undefined ? {} : { onFault: opts.onFault }),
        ...(opts.trace === undefined ? {} : { trace: opts.trace }),
      })
    }
    if (harness.store !== undefined) {
      return made({
        store: harness.store,
        clock,
        ...(opts.onDefect === undefined ? {} : { onDefect: opts.onDefect }),
        ...(opts.onFault === undefined ? {} : { onFault: opts.onFault }),
        ...(opts.trace === undefined ? {} : { trace: opts.trace }),
      })
    }
    return made({
      volatile: harness.volatile,
      clock,
      ...(opts.onDefect === undefined ? {} : { onDefect: opts.onDefect }),
      ...(opts.onFault === undefined ? {} : { onFault: opts.onFault }),
      ...(opts.trace === undefined ? {} : { trace: opts.trace }),
    })
  }

  /**
   * Two microtask turns (one internal await plus the async return): the exact minimum for `sys.ask` /
   * `Promise.all(...).then(...)` to observe an already-settled promise.
   */
  const settleTurn = async (): Promise<void> => {
    await Promise.resolve()
  }

  // A harness flush can satisfy the wait while the store still has a grouped flush queued.
  // Run that callback before committing a row whose durability must be controlled independently.
  const drainBaseline = async ({ store, drain }: StoreHarness, what: string): Promise<void> => {
    if (!store?.watermark || store.sync === undefined) return
    if (drain !== undefined) await drain()
    await settleTurn()
    const committed = store.committed()
    const durable = store.durable()
    assertThat(
      Number.isFinite(committed) && durable === committed,
      `${what} did not establish a durable prefix (durable=${durable}, committed=${committed})`,
    )
  }

  /** Safety bound against pathological non-converging progress (e.g. fractional increments or 2^32-step loops). */
  const MAX_SYNC_ROUNDS = 1024

  const checkedStep = (
    rawStore: Store,
    run: Parameters<Store['step']>[0],
    violations: string[],
  ): ReturnType<Store['step']> => {
    const before = writes
    const ended = rawStore.step(run)
    if (ended.kind !== 'committed') return ended
    if (!Number.isFinite(ended.commit)) {
      violations.push(`store.step() returned non-finite commit (${String(ended.commit)})`)
      return ended
    }
    const com = rawStore.committed()
    const olderRead = writes === before && Number.isFinite(com) && ended.commit < com
    if (ended.commit !== com && !olderRead) {
      violations.push(`store.step() returned commit ${ended.commit} but store.committed() is ${String(com)}`)
    }
    return ended
  }

  const observeBasicStore = (
    rawStore: Store | undefined,
    holdSync: () => boolean = () => false,
    beforeStep?: () => void,
  ): { readonly store: Store | undefined; readonly violation: () => string | undefined } => {
    if (rawStore === undefined) return { store: undefined, violation: () => undefined }
    const violations: string[] = []
    return {
      store: {
        watermark: rawStore.watermark,
        get retries() {
          return rawStore.retries
        },
        step: (run) => {
          beforeStep?.()
          return checkedStep(rawStore, run, violations)
        },
        committed: () => rawStore.committed(),
        durable: () => rawStore.durable(),
        watch: (told) =>
          rawStore.watch({
            durable: (upTo) => {
              const committed = rawStore.committed()
              if (!Number.isFinite(upTo)) violations.push(`watch durable(${String(upTo)}) saw non-finite number`)
              else if (upTo > committed) violations.push(`watch durable(${upTo}) exceeded committed(${committed})`)
              told.durable(upTo)
            },
            lost: (durable, why) => told.lost(durable, why),
          }),
        ...(rawStore.sync === undefined ? {} : { sync: (upTo) => (holdSync() ? undefined : rawStore.sync!(upTo)) }),
      },
      violation: () => (violations.length > 0 ? violations.join('; ') : undefined),
    }
  }

  const finish = async <T>(
    promise: Promise<T>,
    harness: StoreHarness,
    what = 'step',
    priorViolation?: () => string | undefined,
  ): Promise<T> => {
    const { sync, store } = harness
    let settled = false
    let outcome: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown } | undefined
    promise.then(
      (value) => {
        settled = true
        outcome = { ok: true, value }
      },
      (error: unknown) => {
        settled = true
        outcome = { ok: false, error }
      },
    )
    if (sync !== undefined) {
      let failureDetail: string | undefined
      let rounds = 0
      while (!settled) {
        if (rounds >= MAX_SYNC_ROUNDS) {
          const prior = priorViolation?.()
          if (prior !== undefined) throw new Error(prior)
          failureDetail = `exceeded ${MAX_SYNC_ROUNDS} sync() rounds without settling (durable=${String(store?.durable())}, committed=${String(store?.committed())})`
          break
        }
        rounds += 1
        const before = store?.durable()
        const committedBefore = store?.committed()
        if (
          (before !== undefined && !Number.isFinite(before)) ||
          (committedBefore !== undefined && !Number.isFinite(committedBefore))
        ) {
          failureDetail = `non-finite store numbers before sync() (durable=${String(before)}, committed=${String(committedBefore)})`
          break
        }
        await sync()
        await settleTurn()
        if (settled) break
        if (store === undefined) {
          failureDetail = 'sync() returned without settling the step'
          break
        }
        const after = store.durable()
        const committed = store.committed()
        if (!Number.isFinite(after) || !Number.isFinite(committed)) {
          failureDetail = `non-finite store numbers during sync() (durable=${String(after)}, committed=${String(committed)})`
          break
        }
        if (after > committed) {
          failureDetail = `store.durable() (${after}) exceeded store.committed() (${committed}) during sync()`
          break
        }
        if (committedBefore !== undefined && committed > committedBefore) {
          failureDetail = `store.committed() advanced during sync() (${committedBefore} -> ${committed})`
          break
        }
        if (committedBefore !== undefined && committed < committedBefore) {
          failureDetail = `store.committed() went back during sync() (${committedBefore} -> ${committed})`
          break
        }
        if (after === committed || (before !== undefined && !(after > before))) {
          const prior = priorViolation?.()
          if (prior !== undefined) throw new Error(prior)
          failureDetail = `by the time sync() returns or resolves, what it flushed must have been told to watch.durable (durable=${after}, committed=${committed})`
          break
        }
      }
      if (!settled) {
        throw new Error(`${what} did not settle after sync(): ${failureDetail ?? 'no further durability progress'}`)
      }
      if (!outcome!.ok) throw outcome!.error
      return outcome!.value
    }
    await settleTurn()
    if (!settled) {
      throw new Error(`${what} did not settle on a durable-on-return store without sync()`)
    }
    if (!outcome!.ok) throw outcome!.error
    return outcome!.value
  }

  // 1. commit advances monotonically and committed() only reads
  await runCase('commit advances monotonically and committed() only reads', async (harness) => {
    const put = trackWrites(harness.put)
    const { get } = harness
    const defects: Defect[] = []
    const observed = observeBasicStore(harness.store)
    const sys = openSystem(harness, {
      ...(observed.store === undefined ? {} : { store: observed.store }),
      onDefect: (d) => void defects.push(d),
    })
    try {
      const h = sys.start(
        's',
        state<{ data: { n: number } }, { type: 'PUT'; value: string }, { GET: { args: {}; answer: number } }>()({
          data: { n: 0 },
          on: {
            PUT: (e, { data }) => {
              const n = data.n + 1
              put(`k${n}`, e.value)
              return { data: { n } }
            },
          },
          answers: { GET: (_args, { data }) => data.n },
        }),
      )
      const c0 = harness.store?.committed()
      if (c0 !== undefined) {
        assertThat(Number.isFinite(c0), `committed() before first step returned non-finite number (${String(c0)})`)
        assertThat(harness.store!.committed() === c0, 'committed() changed without a step')
      }
      await finish(sys.send(h, { type: 'PUT', value: 'a' }), harness, 'PUT', observed.violation)
      if (sys.closed()) {
        const closedViolation = observed.violation()
        assertThat(closedViolation === undefined, closedViolation ?? '')
      }
      const c1 = harness.store?.committed()
      if (c0 !== undefined && c1 !== undefined) {
        assertThat(Number.isFinite(c1), `committed() after writing step returned non-finite number (${String(c1)})`)
        assertThat(c1 > c0, `committed() did not advance after a writing step (${c0} -> ${c1})`)
        assertThat(harness.store!.committed() === c1, 'second committed() read changed without a step')
      }
      const got = await finish(sys.ask(h, 'GET', {}), harness, 'GET', observed.violation)
      assertThat(got.ok && got.value === 1, 'GET read-only ask answered 1')
      if (c1 !== undefined) {
        const c2 = harness.store!.committed()
        assertThat(Number.isFinite(c2), `committed() after read-only step returned non-finite number (${String(c2)})`)
        assertThat(c2 >= c1, `committed() went back after read-only step (${c1} -> ${c2})`)
      }
      const observedViolation = observed.violation()
      assertThat(observedViolation === undefined, observedViolation ?? '')
      assertThat(get('k1') === 'a', `expected row k1 to equal 'a', got ${String(get('k1'))}`)
      assertThat(defects.length === 0, `unexpected defects: ${defects.map((d) => d.message).join('; ')}`)
      return 'passed'
    } finally {
      sys.close()
    }
  })

  // 2. nested handler failure rolls back only that handler, keeping earlier handlers in the same step
  await runCase(
    'nested handler failure rolls back only that handler, keeping earlier handlers in the same step',
    async (harness) => {
      const put = trackWrites(harness.put)
      const { get } = harness
      const defects: Defect[] = []
      const observed = observeBasicStore(harness.store)
      const sys = openSystem(harness, {
        ...(observed.store === undefined ? {} : { store: observed.store }),
        onDefect: (d) => void defects.push(d),
      })
      try {
        const h = sys.start(
          's',
          state<{ data: { kept: boolean; bad: boolean } }, { type: 'GO' }, {}, { type: 'BOOM' }>()({
            data: { kept: false, bad: false },
            on: {
              GO: (_e, { raise }) => {
                put('kept', 1)
                raise({ type: 'BOOM' })
                return { data: { kept: true } }
              },
            },
            internal: {
              BOOM: () => {
                put('reverted', 1)
                throw new Error('second handler failed')
              },
            },
          }),
        )
        await finish(sys.send(h, { type: 'GO' }), harness, 'GO', observed.violation)
        const observedViolation = observed.violation()
        assertThat(observedViolation === undefined, observedViolation ?? '')
        assertThat(get('kept') === 1, `expected handler 1 row 'kept' === 1, got ${String(get('kept'))}`)
        assertThat(
          get('reverted') === undefined,
          `expected throwing handler 2 row 'reverted' to roll back, got ${String(get('reverted'))}`,
        )
        assertThat(
          sys.read(h)?.data.kept === true && sys.read(h)?.data.bad === false,
          'state kept handler 1 and rolled back handler 2',
        )
        assertThat(defects.length === 1, `expected 1 defect from throwing handler 2, got ${defects.length}`)
        return 'passed'
      } finally {
        sys.close()
      }
    },
  )

  // 3. what a store calls durable never goes back
  await runCase('what a store calls durable never goes back', async (harness) => {
    const put = trackWrites(harness.put)
    if (harness.store === undefined) return { skipped: 'volatile harness has no Store.durable/watch port' }
    const rawStore = harness.store
    const { sync } = harness
    const defects: Defect[] = []
    let maxDurable = rawStore.durable()
    let regression: string | undefined = Number.isFinite(maxDurable)
      ? undefined
      : `store.durable() returned non-finite number (${String(maxDurable)})`
    const stepViolations: string[] = []

    const checkRead = (when: string): void => {
      const cur = rawStore.durable()
      const com = rawStore.committed()
      if (!Number.isFinite(cur) || !Number.isFinite(com)) {
        regression ??= `non-finite store numbers (${when}): durable=${String(cur)}, committed=${String(com)}`
        return
      }
      if (cur < maxDurable) regression ??= `store.durable() went back from ${maxDurable} to ${cur} (${when})`
      if (cur > com) regression ??= `store.durable() (${cur}) exceeded store.committed() (${com}) (${when})`
      if (cur > maxDurable) maxDurable = cur
    }

    const observedStore: Store = {
      watermark: rawStore.watermark,
      get retries() {
        return rawStore.retries
      },
      step: (run) => checkedStep(rawStore, run, stepViolations),
      committed: () => rawStore.committed(),
      durable: () => {
        const cur = rawStore.durable()
        if (!Number.isFinite(cur)) {
          regression ??= `store.durable() returned non-finite number (${String(cur)})`
          return cur
        }
        if (cur < maxDurable) regression ??= `store.durable() went back from ${maxDurable} to ${cur}`
        if (cur > maxDurable) maxDurable = cur
        return cur
      },
      watch: (told) =>
        rawStore.watch({
          durable: (upTo) => {
            const com = rawStore.committed()
            if (!Number.isFinite(upTo) || !Number.isFinite(com)) {
              regression ??= `watch durable(${String(upTo)}) saw non-finite number (committed=${String(com)})`
            } else {
              if (upTo < maxDurable) regression ??= `watch durable(${upTo}) went back below ${maxDurable}`
              if (upTo > com) {
                regression ??= `watch durable(${upTo}) exceeded committed(${com})`
              }
              if (upTo > maxDurable) maxDurable = upTo
            }
            told.durable(upTo)
          },
          lost: (durable, why) => told.lost(durable, why),
        }),
      ...(rawStore.sync === undefined ? {} : { sync: (upTo) => rawStore.sync!(upTo) }),
    }

    const sys = openSystem(harness, { store: observedStore, onDefect: (d) => void defects.push(d) })
    try {
      const h = sys.start(
        's',
        state<{ data: { n: number } }, { type: 'PUT' }>()({
          data: { n: 0 },
          on: {
            PUT: (_e, { data }) => {
              const n = data.n + 1
              put(`m${n}`, n)
              return { data: { n } }
            },
          },
        }),
      )
      checkRead('after start')
      assertThat(regression === undefined, regression ?? '')
      for (let i = 1; i <= 3; i++) {
        await finish(
          sys.send(h, { type: 'PUT' }),
          harness,
          `PUT ${i}`,
          () => regression ?? (stepViolations.length > 0 ? stepViolations.join('; ') : undefined),
        )
        checkRead(`after PUT ${i}`)
      }
      if (sync !== undefined) {
        await sync()
        checkRead('after extra sync')
      }
      assertThat(regression === undefined, regression ?? '')
      assertThat(stepViolations.length === 0, stepViolations.join('; '))
      assertThat(defects.length === 0, `unexpected defects: ${defects.map((d) => d.message).join('; ')}`)
      return 'passed'
    } finally {
      sys.close()
    }
  })

  // 4. with a watermark, nothing leaves ahead of durability and outputs match committed rows
  await runCase(
    'with a watermark, nothing leaves ahead of durability and outputs match committed rows',
    async (harness) => {
      const put = trackWrites(harness.put)
      const { get, drain } = harness
      const defects: Defect[] = []
      const violations: string[] = []
      const seen: number[] = []
      const commitByN = new Map<number, number>()
      let activeN: number | undefined
      let syncTarget: number | undefined
      const rawStore = harness.store
      const observedStore: Store | undefined =
        rawStore === undefined
          ? undefined
          : {
              watermark: rawStore.watermark,
              get retries() {
                return rawStore.retries
              },
              step: (run) => {
                activeN = undefined
                const ended = checkedStep(rawStore, run, violations)
                if (ended.kind === 'committed' && activeN !== undefined) commitByN.set(activeN, ended.commit)
                return ended
              },
              committed: () => rawStore.committed(),
              durable: () => rawStore.durable(),
              watch: (told) =>
                rawStore.watch({
                  durable: (upTo) => {
                    if (!Number.isFinite(upTo)) violations.push(`watch durable(${String(upTo)}) saw non-finite number`)
                    told.durable(upTo)
                  },
                  lost: (durable, why) => told.lost(durable, why),
                }),
              ...(rawStore.sync === undefined
                ? {}
                : {
                    sync: (upTo) => {
                      syncTarget = upTo
                      return rawStore.sync!(upTo)
                    },
                  }),
            }
      const sys = openSystem(harness, {
        ...(observedStore === undefined ? {} : { store: observedStore }),
        onDefect: (d) => void defects.push(d),
      })
      try {
        sys.peer('out', (event) => {
          const n = Number(event.type.slice(4))
          seen.push(n)
          if (rawStore !== undefined) {
            const need = commitByN.get(n)
            const d = rawStore.durable()
            if (!Number.isFinite(d)) {
              violations.push(`peer output PUT(${n}) saw non-finite store.durable() (${String(d)})`)
            } else if (need !== undefined && d < need) {
              violations.push(`peer output PUT(${n}) of commit ${need} left while store.durable() was ${d}`)
            }
          }
          if (get(`r${n}`) !== n)
            violations.push(`peer output PUT(${n}) left while row r${n} was ${String(get(`r${n}`))}`)
        })
        const h = sys.start(
          's',
          state<{ data: { n: number } }, { type: 'PUT' }>()({
            data: { n: 0 },
            on: {
              PUT: (_e, { data, tell }) => {
                const n = data.n + 1
                activeN = n
                put(`r${n}`, n)
                tell({ peer: 'out' }, { type: `PUT:${n}` })
                return { data: { n } }
              },
            },
          }),
        )
        const p1 = sys.send(h, { type: 'PUT' })
        const p2 = sys.send(h, { type: 'PUT' })
        await finish(Promise.all([p1, p2]), harness, 'watermark PUT steps', () =>
          violations.length > 0 ? violations.join('; ') : undefined,
        )
        assertThat(violations.length === 0, violations.join('; '))
        assertThat(
          seen.length === 2 && seen[0] === 1 && seen[1] === 2,
          `expected peer outputs [1, 2], got [${seen.join(', ')}]`,
        )
        assertThat(defects.length === 0, `unexpected defects: ${defects.map((d) => d.message).join('; ')}`)
        if (rawStore?.watermark && rawStore.sync !== undefined) {
          await drainBaseline(harness, 'PUT steps')
          // Only the host asks for this write to be flushed. A harness flush could mask a no-op Store.sync.
          syncTarget = undefined
          const third = sys.send(h, { type: 'PUT' })
          // An engine that notified synchronously before the queue drained already satisfied the write.
          const confirmedOnReturn = seen[2] === 3
          void third.catch(() => {})
          if (drain !== undefined) await drain()
          await settleTurn()
          const need = commitByN.get(3)
          assertThat(
            need !== undefined &&
              (syncTarget === need || confirmedOnReturn) &&
              seen[2] === 3 &&
              rawStore.durable() >= need &&
              !sys.closed(),
            `Store.sync(${String(syncTarget)}) did not confirm commit ${String(need)} through watch.durable. Supply drain() for queued store callbacks.`,
          )
          await third
          assertThat(violations.length === 0, violations.join('; '))
          assertThat(defects.length === 0, `unexpected Store.sync defects: ${defects.map((d) => d.message).join('; ')}`)
        }
        return 'passed'
      } finally {
        sys.close()
      }
    },
  )

  // 5. crash between commit and sync lets no unsynced output leave (prefix equivalence)
  await runCase('crash between commit and sync lets no unsynced output leave (prefix equivalence)', async (harness) => {
    const put = trackWrites(harness.put)
    const { get, drain, crash } = harness
    if (crash === undefined) return { skipped: 'harness provides no crash() hook' }
    const defects: Defect[] = []
    const traces: { readonly about: string; readonly line: string }[] = []
    const peerKeys: string[] = []
    const stepViolations: string[] = []
    const commitByKey = new Map<string, number>()
    let activeKey: string | undefined
    let holdSync = false
    let maxToldDurable: number | undefined
    const rawStore = harness.store
    const watermark = rawStore?.watermark
    const observedStore: Store | undefined =
      rawStore === undefined
        ? undefined
        : {
            watermark: rawStore.watermark,
            get retries() {
              return rawStore.retries
            },
            step: (run) => {
              activeKey = undefined
              const ended = checkedStep(rawStore, run, stepViolations)
              if (ended.kind === 'committed' && activeKey !== undefined) commitByKey.set(activeKey, ended.commit)
              return ended
            },
            committed: () => rawStore.committed(),
            durable: () => rawStore.durable(),
            watch: (told) =>
              rawStore.watch({
                durable: (upTo) => {
                  if (!Number.isFinite(upTo)) maxToldDurable = upTo
                  else if (maxToldDurable === undefined || (Number.isFinite(maxToldDurable) && upTo > maxToldDurable)) {
                    maxToldDurable = upTo
                  }
                  told.durable(upTo)
                },
                lost: (durable, why) => told.lost(durable, why),
              }),
            ...(rawStore.sync === undefined ? {} : { sync: (upTo) => (holdSync ? undefined : rawStore.sync!(upTo)) }),
          }
    const sys = openSystem(harness, {
      ...(observedStore === undefined ? {} : { store: observedStore }),
      onDefect: (d) => void defects.push(d),
      trace: (about, line) => void traces.push({ about, line }),
    })
    try {
      sys.peer('out', (event) => {
        peerKeys.push(event.type.slice(6))
      })
      const h = sys.start(
        's',
        state<
          { data: { last: string } },
          never,
          { SAVE: { args: { key: string; value: string }; answer: string } },
          { type: 'UNHANDLED' } | { type: 'WARN' }
        >()({
          data: { last: '' },
          internal: {
            WARN: () => {
              throw new Error('intentional step 2 diagnostic')
            },
          },
          answers: {
            SAVE: (args, { tell, raise }) => {
              activeKey = args.key
              put(args.key, args.value)
              tell({ peer: 'out' }, { type: `SAVED:${args.key}` })
              if (args.key === 'k2') {
                raise({ type: 'UNHANDLED' })
                raise({ type: 'WARN' })
              }
              return answered(args.key, { data: { last: args.key } })
            },
          },
        }),
      )
      // Step 1 commits and syncs: must survive crash
      const r1 = await finish(sys.ask(h, 'SAVE', { key: 'k1', value: 'v1' }), harness, 'SAVE(k1)', () => {
        const reasons = [...stepViolations]
        if (maxToldDurable !== undefined && !Number.isFinite(maxToldDurable)) {
          reasons.push(`watch.durable() reported non-finite number before crash (${String(maxToldDurable)})`)
        }
        return reasons.length > 0 ? reasons.join('; ') : undefined
      })
      if (stepViolations.length > 0) {
        assertThat(false, `prefix equivalence violated: ${stepViolations.join('; ')}`)
      }
      if (maxToldDurable !== undefined && !Number.isFinite(maxToldDurable)) {
        assertThat(false, `watch.durable() reported non-finite number before crash (${String(maxToldDurable)})`)
      }
      assertThat(r1.ok && r1.value === 'k1', 'step 1 SAVE(k1) did not succeed')
      assertThat(peerKeys.length === 1 && peerKeys[0] === 'k1', `expected peer ['k1'], got [${peerKeys.join(', ')}]`)
      assertThat(defects.length === 0, `unexpected step 1 defects: ${defects.map((d) => d.message).join('; ')}`)
      assertThat(traces.length === 0, `unexpected step 1 traces: ${traces.map((t) => t.line).join('; ')}`)

      await drainBaseline(harness, 'SAVE(k1)')
      // Step 2 commits WITHOUT calling sync: crash between commit and sync.
      // Flush any store-owned deferred callbacks via drain() when provided; one microtask turn observes an
      // already-settled a2.outcome without waiting out unowned asynchronous queues.
      holdSync = true
      let a2Answered = false
      const a2 = sys.ask(h, 'SAVE', { key: 'k2', value: 'v2' })
      void a2.outcome.then((outcome) => {
        if (outcome.ok) a2Answered = true
      })
      const durableAtCommit = watermark ? rawStore.durable() : undefined
      if (drain !== undefined) await drain()
      await Promise.resolve()
      const durableBeforeCrash = rawStore?.durable()
      const toldBeforeCrash = maxToldDurable
      const peersBeforeCrash = peerKeys.slice()
      const shownBeforeCrash = sys.read(h)?.data.last
      const answeredBeforeCrash = a2Answered
      const defectsBeforeCrash = defects.slice()
      const tracesBeforeCrash = traces.slice()
      const crashedAt = await crash()
      sys.close()

      const recovered = typeof crashedAt === 'number' ? crashedAt : rawStore?.durable()
      const commit1 = commitByKey.get('k1')
      const commit2 = commitByKey.get('k2')
      const violations: string[] = [...stepViolations]
      if (watermark) {
        if (commit2 === undefined || commit1 === undefined || commit2 <= commit1)
          violations.push('SAVE(k2) did not commit a new row before crash')
        else if (durableAtCommit === undefined || !Number.isFinite(durableAtCommit) || durableAtCommit > commit2)
          violations.push(`invalid durability at SAVE(k2) commit ${commit2}: ${String(durableAtCommit)}`)
        else if (durableAtCommit < commit2 && durableBeforeCrash !== undefined && durableBeforeCrash >= commit2)
          violations.push('SAVE(k2) became durable before crash. Keep the unsynced tail pending during drain().')
      }
      if (durableBeforeCrash !== undefined && !Number.isFinite(durableBeforeCrash)) {
        violations.push(`store.durable() returned non-finite number before crash (${String(durableBeforeCrash)})`)
      }
      if (toldBeforeCrash !== undefined && !Number.isFinite(toldBeforeCrash)) {
        violations.push(`watch.durable() reported non-finite number before crash (${String(toldBeforeCrash)})`)
      }
      if (recovered !== undefined && !Number.isFinite(recovered)) {
        violations.push(`recovered durable is non-finite (${String(recovered)})`)
      }
      if (get('k1') !== 'v1') violations.push(`synced row k1 did not survive crash (got ${String(get('k1'))})`)
      if (recovered !== undefined && commit1 !== undefined && recovered < commit1) {
        violations.push(`recovered durable (${recovered}) fell below synced step 1 commit (${commit1})`)
      }
      if (recovered !== undefined && durableBeforeCrash !== undefined && recovered < durableBeforeCrash) {
        violations.push(
          `durable went back across crash: store.durable() reported ${durableBeforeCrash} before crash, recovered ${recovered}`,
        )
      }
      if (recovered !== undefined && toldBeforeCrash !== undefined && recovered < toldBeforeCrash) {
        violations.push(
          `durable went back across crash: watch.durable() reported ${toldBeforeCrash} before crash, recovered ${recovered}`,
        )
      }
      const k2Kept = get('k2') === 'v2'
      if (durableBeforeCrash !== undefined && commit2 !== undefined && durableBeforeCrash >= commit2 && !k2Kept) {
        violations.push(
          `row k2 is missing after crash despite store.durable() (${durableBeforeCrash}) >= commit2 (${commit2}) before crash`,
        )
      }
      const k2AboveRecovered = recovered !== undefined && commit2 !== undefined && recovered < commit2
      if (recovered !== undefined && commit2 !== undefined && recovered >= commit2 && !k2Kept) {
        violations.push(
          `row k2 is missing after crash despite recovered durable (${recovered}) >= commit2 (${commit2})`,
        )
      }
      if (!k2Kept || k2AboveRecovered) {
        if (k2Kept) {
          violations.push(
            `row k2 survived crash despite recovered durable (${String(recovered)}) < commit2 (${String(commit2)})`,
          )
        }
        const why = k2Kept
          ? `recovered durable (${String(recovered)}) < commit2 (${String(commit2)})`
          : 'row k2 is missing after crash'
        if (peersBeforeCrash.includes('k2')) {
          violations.push(`peer output SAVED(k2) left ahead of its rows (${why})`)
        }
        if (answeredBeforeCrash) {
          violations.push(`ask answer SAVE(k2) left ahead of its rows (${why})`)
        }
        if (shownBeforeCrash === 'k2') {
          violations.push(`reader observed k2 ahead of its rows (${why})`)
        }
        if (defectsBeforeCrash.length > 0) {
          violations.push(`diagnostic defect left ahead of its rows (${defectsBeforeCrash[0]!.message}; ${why})`)
        }
        if (tracesBeforeCrash.length > 0) {
          violations.push(`diagnostic trace left ahead of its rows (${tracesBeforeCrash[0]!.about}; ${why})`)
        }
      }
      const expected = k2Kept ? ['k1', 'k2'] : ['k1']
      if (!(peersBeforeCrash.length <= expected.length && peersBeforeCrash.every((k, i) => k === expected[i]))) {
        violations.push(
          `outputs before crash [${peersBeforeCrash.join(', ')}] are not a prefix of [${expected.join(', ')}]`,
        )
      }
      const unexpectedDefects = defectsBeforeCrash.filter((d) => !d.message.includes('intentional step 2 diagnostic'))
      if (unexpectedDefects.length > 0) {
        violations.push(`unexpected defects: ${unexpectedDefects.map((d) => d.message).join('; ')}`)
      }
      assertThat(violations.length === 0, `prefix equivalence violated: ${violations.join('; ')}`)
      if (watermark && commit2 !== undefined && durableAtCommit !== undefined && durableAtCommit >= commit2)
        return { skipped: 'SAVE(k2) was durable on return, so there was no unsynced crash window' }
      return 'passed'
    } finally {
      sys.close()
    }
  })

  // 6. crash between two handlers of one step leaves neither handler's rows nor outputs
  await runCase('crash between two handlers of one step leaves neither handler’s rows nor outputs', async (harness) => {
    const put = trackWrites(harness.put)
    const { get, crashBetweenHandlers } = harness
    if (crashBetweenHandlers === undefined) return { skipped: 'harness provides no crashBetweenHandlers() hook' }
    const defects: Defect[] = []
    const peerTypes: string[] = []
    const observed = observeBasicStore(harness.store)
    const sys = openSystem(harness, {
      ...(observed.store === undefined ? {} : { store: observed.store }),
      onDefect: (d) => void defects.push(d),
    })
    try {
      sys.peer('out', (event) => void peerTypes.push(event.type))
      const h = sys.start(
        's',
        state<{ data: { n: number } }, { type: 'BASE' } | { type: 'MULTI' }, {}, { type: 'SECOND' }>()({
          data: { n: 0 },
          on: {
            BASE: (_e, { tell }) => {
              put('base', 1)
              tell({ peer: 'out' }, { type: 'BASE' })
              return { data: { n: 1 } }
            },
            MULTI: (_e, { tell, raise }) => {
              put('h1', 1)
              tell({ peer: 'out' }, { type: 'H1' })
              raise({ type: 'SECOND' })
              return { data: { n: 2 } }
            },
          },
          internal: {
            SECOND: (_e, { tell }) => {
              put('h2', 2)
              tell({ peer: 'out' }, { type: 'H2' })
              return { data: { n: 3 } }
            },
          },
        }),
      )
      await finish(sys.send(h, { type: 'BASE' }), harness, 'BASE', observed.violation)
      const observedViolation = observed.violation()
      assertThat(observedViolation === undefined, observedViolation ?? '')
      assertThat(get('base') === 1, 'base row was not persisted after BASE committed and synced')

      crashBetweenHandlers()
      let rejected: unknown
      let sentSettled = false
      // Do not block forever on a broken watermark store whose mid-step crash failed to abort the outer step
      const sent = sys.send(h, { type: 'MULTI' }).then(
        () => {
          sentSettled = true
        },
        (error: unknown) => {
          sentSettled = true
          rejected = error
        },
      )
      await settleTurn()
      const violations: string[] = []
      const postObserved = observed.violation()
      if (postObserved !== undefined) violations.push(postObserved)
      if (get('h1') !== undefined) violations.push(`handler 1 row h1 survived mid-step crash: ${String(get('h1'))}`)
      if (get('h2') !== undefined) violations.push(`handler 2 row h2 survived mid-step crash: ${String(get('h2'))}`)
      if (!sys.closed()) violations.push('system closed after crash between handlers')
      if (sentSettled) {
        await sent
        if (!(rejected instanceof CommitFailed)) {
          violations.push(`expected CommitFailed on mid-step crash, got ${String(rejected)}`)
        }
      } else {
        violations.push('MULTI send did not settle with CommitFailed after mid-step crash')
      }
      if (get('base') !== 1) violations.push(`expected base row === 1 after mid-step crash, got ${String(get('base'))}`)
      if (peerTypes.includes('H1') || peerTypes.includes('H2')) {
        violations.push(`crashed multi-handler step emitted outputs: [${peerTypes.join(', ')}]`)
      }
      if (sys.read(h)?.data.n !== 1) {
        violations.push(`reader did not stay at step 1 (got ${String(sys.read(h)?.data.n)})`)
      }
      assertThat(violations.length === 0, violations.join('; '))
      return 'passed'
    } finally {
      sys.close()
    }
  })

  // 7. tail loss closes the system, writes no step on top of the lost commit, and lets nothing of the lost step leave
  await runCase(
    'tail loss closes the system, writes no step on top of the lost commit, and lets nothing of the lost step leave',
    async (harness) => {
      const put = trackWrites(harness.put)
      const { get, loseTail } = harness
      if (loseTail === undefined) return { skipped: 'harness provides no loseTail() hook' }
      if (harness.store === undefined || !harness.store.watermark) {
        return { skipped: 'tail loss applies to a watermark store' }
      }
      const defects: Defect[] = []
      const peerKeys: string[] = []
      let holdSync = false
      let queueMore: (() => void) | undefined
      const observed = observeBasicStore(
        harness.store,
        () => holdSync,
        () => queueMore?.(),
      )
      const sys = openSystem(harness, {
        ...(observed.store === undefined ? {} : { store: observed.store }),
        onDefect: (d) => void defects.push(d),
      })
      try {
        sys.peer('out', (event) => void peerKeys.push(event.type.slice(event.type.indexOf(':') + 1)))
        const h = sys.start(
          's',
          state<
            { data: { n: number } },
            { type: 'WRITE'; key: string; value: string },
            { SAVE: { args: { key: string; value: string }; answer: string } }
          >()({
            data: { n: 0 },
            on: {
              WRITE: (e, { data, tell }) => {
                put(e.key, e.value)
                tell({ peer: 'out' }, { type: `WRITTEN:${e.key}` })
                return { data: { n: data.n + 1 } }
              },
            },
            answers: {
              SAVE: (args, { data, tell }) => {
                put(args.key, args.value)
                tell({ peer: 'out' }, { type: `SAVED:${args.key}` })
                return answered(args.key, { data: { n: data.n + 1 } })
              },
            },
          }),
        )
        const r1 = await finish(sys.ask(h, 'SAVE', { key: 'k1', value: 'v1' }), harness, 'SAVE(k1)', observed.violation)
        const observedViolation = observed.violation()
        assertThat(observedViolation === undefined, observedViolation ?? '')
        assertThat(r1.ok && r1.value === 'k1', 'step 1 SAVE(k1) did not succeed')

        await drainBaseline(harness, 'SAVE(k1)')
        // Step 2 commits unsynced, then the store loses its tail
        const prefix = harness.store.committed()
        holdSync = true
        let a2AnsweredOk = false
        const a2 = sys.ask(h, 'SAVE', { key: 'k2', value: 'v2' })
        void a2.outcome.then(
          (outcome) => {
            if (outcome.ok) a2AnsweredOk = true
          },
          () => {},
        )
        const pending = harness.store.committed()
        const beforeLoss = observed.violation()
        assertThat(beforeLoss === undefined, beforeLoss ?? '')
        assertThat(pending > prefix && get('k2') === 'v2', 'SAVE(k2) did not commit a new row before loseTail()')
        const confirmed = harness.store.durable()
        if (confirmed === pending)
          return { skipped: 'SAVE(k2) was durable on return, so there was no unsynced tail to lose' }
        assertThat(pending > confirmed, 'SAVE(k2) did not leave an unsynced tail before loseTail()')
        await loseTail()

        // Attempting step 3 after tail loss must satisfy strictly the three guarantees (and no more, so both a store
        // that knows of the loss and one that only suspects it pass):
        // (1) no step is written on top of the lost one, (2) nothing of the lost step leaves, (3) the system is closed.
        // A watcher may report loss inside step 3 and the step may also return lost. Queue two more
        // inputs in that turn, before the verdict. Sending them after send() returns tests only a closed system.
        const sends: Promise<void>[] = []
        const write = (n: number): void => {
          sends.push(sys.send(h, { type: 'WRITE', key: `k${n}`, value: `v${n}` }).catch(() => {}))
        }
        queueMore = () => {
          queueMore = undefined
          write(4)
          write(5)
        }
        write(3)
        const violations: string[] = []
        const postObserved = observed.violation()
        if (postObserved !== undefined) violations.push(postObserved)
        for (const n of [3, 4, 5]) {
          const row = get(`k${n}`)
          if (row !== undefined)
            violations.push(`step ${n} row k${n} was written on top of lost commit: ${String(row)}`)
        }
        if (!sys.closed()) violations.push('system closed after tail loss')
        else await Promise.all(sends)
        await Promise.resolve()
        if (a2AnsweredOk) violations.push('lost step ask SAVE(k2) answered ok')
        if (peerKeys.some((key) => key !== 'k1')) {
          violations.push(`lost/post-loss output left: [${peerKeys.join(', ')}]`)
        }
        assertThat(violations.length === 0, violations.join('; '))
        return 'passed'
      } finally {
        sys.close()
      }
    },
  )

  return results
}
