// The host: a kernel driven over a store, a clock and whatever is outside. It does what a step's outputs ask once
// the gate lets the step go, and hands back what that brings as the next input, one input at a time. It is the
// same program on the simulated store and clock a check gives it as on the real ones a runtime gives it: what
// differs is in the ports, and nothing here knows which it has.
import type {
  AcquireScope,
  AnyEvent,
  Config,
  Covers,
  Data,
  Def,
  GateConfig,
  GateInput,
  HoldFailure,
  HoldScope,
  Input,
  Kernel,
  Limits,
  Outcome,
  Output,
  Signal,
  StepLog,
  Time,
  Unit,
  Value,
  WorkFailure,
} from '../contract/index.ts'
import { targetOf } from '../contract/index.ts'
import { outsideHandler, inspectingResult } from '../contract/change.ts'
import { detachError, entryPoints, revocableReport } from '../contract/ports.ts'
import type { Adapter } from '../contract/ownership.ts'
import { acquireEntry, inspectThenable, type WorkValue } from '../contract/work.ts'
import type { Delivery } from './delivery.ts'
import { mirrors, suspendMirrors } from '../contract/mirrors.ts'
import { uncertain } from '../contract/selection.ts'
import { type Aborts, type Borrower, lending, type Loan } from './borrow.ts'
import { type Job, jobOf, type JobResult } from './job.ts'
import { later, whenThere } from './landing.ts'
import { Invocation } from './resource-context.ts'
import {
  giveUpOn,
  giveUpOnLoan,
  type Grace,
  type Holding,
  inExitOrder,
  late,
  type Named,
  returned,
  revokeReports,
  settleDebts,
  type Tell,
  usable,
  waitable,
} from './holding.ts'
import { safeReason, safeText } from './reasons.ts'
import { resourceCall, type ResourceCall, type ResourceKind } from './resource.ts'
import { type Deadline, deadlines, limitOf, type StopOptions, teardownOf, type TeardownOptions } from './teardown.ts'
import { envelope, Handovers, landingOf, observeBody } from './handover.ts'

export type { StopOptions, TeardownOptions } from './teardown.ts'

/** An input without its time, which the host reads from its clock. */
export type Body = Input extends infer I ? (I extends unknown ? Omit<I, 'at'> : never) : never

/**
 * What makes a signal, which every place a program runs has. It is named here as far as it is used, since this
 * layer is compiled against no one of them.
 */
declare const AbortController: new () => {
  readonly signal: Aborts['signal'] & { readonly reason?: unknown }
  readonly abort: () => void
}

/** Whoever keeps its signal keeps the text of why it was aborted, and not what aborted it. */
const aborting = (): Aborts => {
  const controller = new AbortController()
  return {
    signal: controller.signal,
    abort: () => {
      controller.abort()
      detachError(controller.signal.reason)
    },
  }
}

// ---- The ports ----

/** What the store says of itself after it has been written to. */
export interface StoreTold {
  /** It is durable up to this commit. */
  readonly durable: (upTo: number) => void
  /** It kept the commits up to `durable` and lost every one after. */
  readonly lost: (durable: number, why: string) => void
}

/** How a store's `step` ended: committed with its number, definitely rolled back (`aborted`), indeterminate (`unknown`), or tail lost (`lost`). */
export type StepEnded =
  | { readonly kind: 'committed'; readonly commit: number }
  | { readonly kind: 'aborted'; readonly why: unknown }
  | { readonly kind: 'unknown'; readonly why: unknown }
  | { readonly kind: 'lost'; readonly durable: number; readonly why: unknown }

/**
 * What a store gave back for a step, each field read once: reading one can throw, and then nothing says how the step
 * ended. Only its `why` is not needed for that, so one that cannot be read is what reading it threw. Its numbers are as
 * the store gave them, for whoever takes this to judge.
 */
export const endedOf = (
  given: Partial<Record<'kind' | 'commit' | 'durable' | 'why', unknown>> | null | undefined,
): StepEnded => {
  if (given === null || typeof given !== 'object')
    return { kind: 'unknown', why: new Error('the store gave back no step outcome') }
  const { kind } = given
  if (kind === 'committed') return { kind, commit: given.commit as number }
  if (kind === 'lost') return { kind, durable: given.durable as number, why: whyOf(given) }
  if (kind === 'aborted' || kind === 'unknown') return { kind, why: whyOf(given) }
  return { kind: 'unknown', why: new Error('the store did not commit the step cleanly') }
}
const whyOf = (given: { readonly why?: unknown }): unknown => {
  try {
    return given.why
  } catch (error) {
    return error
  }
}

/** Rejects an awaited `send` whose step did not commit, carrying whether the store aborted, could not say, or lost its tail. */
export class CommitFailed extends Error {
  readonly kind: 'aborted' | 'unknown' | 'lost'
  override readonly cause: unknown
  constructor(kind: 'aborted' | 'unknown' | 'lost', cause: unknown) {
    const reason = safeReason(cause)
    super(`${kind}: ${reason}`, { cause })
    this.name = 'CommitFailed'
    this.kind = kind
    this.cause = cause
  }
}

export interface Store {
  /** Whether it says how far it is durable. Where it does not, a step leaves as it commits. */
  readonly watermark: boolean
  /**
   * Runs one whole step, handing it `unit` for each handler nested inside the step's transaction, and says how the
   * step ended. A throw from `step` (or any other member of the store) is treated as `unknown`.
   */
  readonly step: (run: (unit: Unit) => void) => StepEnded
  /** The number of its last commit. Only reads; never commits or alters a transaction. */
  readonly committed: () => number
  /** How far it is durable now. */
  readonly durable: () => number
  /** Tells how far it is durable, each time that moves, and of a loss. It gives a way to stop being told. */
  readonly watch: (told: StoreTold) => () => void
  /**
   * Asks the store to make commits up to `upTo` durable. The store answers through the watcher (`durable` or `lost`).
   * Without sync, a watermark store must still notify the watcher on its own. A stalled wait closes the host
   * after about 30 seconds or at 16,384 held steps by default. A delayed soft timer postpones the hard timer.
   * Configure sync.hardMs and sync.hardHeld on the system.
   * A synchronous throw or a rejected promise says the ask could not be made or confirmed and closes the gate as a
   * stop (never as a loss).
   */
  readonly sync?: (upTo: number) => void | Promise<void>
}

export interface Clock {
  readonly now: () => Time
  /** Monotonic milliseconds advancing at the rate of `after`. Omit only if `now` already does this. */
  readonly elapsed?: () => number
  /**
   * Runs `run` once, `ms` from now, and gives a way to take that back. Simulators can tell the deadlines of a sync and
   * of a teardown from the timers a state sets.
   */
  readonly after: (ms: number, run: () => void, purpose?: 'sync' | 'teardown', target?: number) => () => void
}

/** How something outside ended: what it gave, or what it threw. */
export type Landed = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly error: unknown }

/**
 * Calls what is outside the kernel: work, acquire, update or release. `job` is run once, and `landed` is
 * told once, with what it gave when that was there to give. A port chooses when each of the two happens.
 * For acquire, update and release, `id` names the same generation. The job returns an opaque receipt,
 * possibly asynchronously. Pass it unchanged as a successful landing even on adapter failure.
 * The host observes the actual adapter result.
 */
export type Calls = (what: 'work' | ResourceKind, id: number, job: () => unknown, landed: (how: Landed) => void) => void

/** What ties a step of one system to the step of another that it caused: which system, and which step. */
export interface Tie {
  readonly system: string
  readonly step: number
}

/**
 * What the host calls out to. Each is optional, and each may throw: a throw is a fault, told to `fault`, and it
 * ends nothing early and keeps nothing behind it from leaving.
 */
export interface Outside {
  /** A peer is sent an event, with the step that sent it. */
  readonly peer?: (peer: string, event: AnyEvent, tie: Tie) => void
  /**
   * Work asks a peer, with the step that launched the work. `done` is told how it ended, and what is told after
   * the first is not heard. `progress` is handed what the peer's answer reports until the ask has ended, by `done` or
   * by being given up, and what it is handed after is not heard. What it gives says whoever asked
   * has gone, which is said once and only of an ask `done` was not told of. Without it, a peer that is asked is
   * `unavailable`.
   */
  readonly ask?: (
    peer: string,
    name: string,
    args: unknown,
    done: (outcome: Outcome) => void,
    tie: Tie,
    progress?: (updates: readonly unknown[]) => void,
  ) => () => void
  /** Follows a view of the store, handing its rows to `rows` each time it has them. It gives a way to stop. */
  readonly view?: (feature: string, view: string, args: unknown, rows: (rows: unknown) => void) => () => void
  /**
   * The addresses a step changed that run after it, told as the step is taken and before anything else is: those it
   * began to run among them, a caller's starts and a state's alike, and one it started again at an address it ran
   * at. Each address it gives back is stopped next, before the host takes any other input.
   */
  readonly runs?: (refs: readonly string[]) => readonly string[] | undefined
  readonly defect?: (defect: { readonly message: string; readonly ref?: string; readonly error?: unknown }) => void
  readonly trace?: (about: string, line: string) => void
  /** A step's log, and the step of another system that caused it where one did. */
  readonly log?: (step: StepLog, from: Tie | undefined) => void
  /** A callback threw. */
  readonly fault?: (error: unknown, what: string) => void
}

/** What a check watches of a host. A runtime gives none of it, and what one of these throws is not held. */
export interface Watch {
  /** The kernel was given an input: what it gave back, and the commit after it. */
  readonly stepped?: (step: {
    readonly input: Body
    readonly outputs: readonly Output[]
    readonly commit: number
    readonly wrote: boolean
  }) => void
  /** An output is leaving, before it is done. */
  readonly leaves?: (output: Output, commit: number) => void
  /** A step the gate held will never leave. */
  readonly dropped?: (commit: number, why: string) => void
  /** An ask was ended, each time it was. */
  readonly ended?: (to: string, outcome: Outcome) => void
  /** The kernel or the gate was given something, and what that made has been done. */
  readonly after?: () => void
}

export interface Ports {
  readonly kernel: Kernel
  readonly store: Store
  readonly clock: Clock
  /** Without it, a job is run at once and lands when what it gave is there. */
  readonly calls?: Calls
  readonly outside?: Outside
  readonly watch?: Watch
  readonly limits?: Partial<Limits>
  /** What this system is called in a tie. */
  readonly name?: string
  /**
   * Runs a step inside what an ask was delivered as: each step the ask began, and each step the settling of its
   * work began, is run by calling `run` within it, so what a handler reads of its delivery is that ask's. A step
   * it does not run is run once it returns, so that throwing or forgetting loses no step.
   */
  readonly deliver?: <T>(delivery: unknown, run: () => T) => T
  /**
   * Runs something once, at the next frame. With it, what each piece of work reports is handed over once a frame:
   * all one piece reported since the last frame is one input, and what it reported before it settled is handed
   * over before its settling, frame or not. Without it, each update is an input of its own.
   */
  readonly frame?: (run: () => void) => void
  /**
   * Sync pacing and two-tier stall bounds for a watermark store. Does not cover a synchronous `Store.step` call
   * blocking the JS thread (a blocked thread runs no timer).
   */
  readonly sync?: {
    /** Steps in one turn before the host asks for a sync. Default `64`. */
    readonly turnSteps?: number
    /** Soft time bound (ms) since a sync was asked for. Default `1_000`. */
    readonly softMs?: number
    /**
     * Hard time bound in ms. Default `30_000`. When the soft timer fires, the host arms the remaining
     * `hardMs - softMs` before reporting the warning. A late soft timer delays the hard bound by the same amount.
     * Equal bounds use a single timer.
     */
    readonly hardMs?: number
    /** Soft held-step count bound. Default `1_024`. */
    readonly softHeld?: number
    /** Hard held-step count bound. Default `16_384`. */
    readonly hardHeld?: number
  }
  /** How long what was told to end is waited for. */
  readonly teardown?: TeardownOptions
}

// ---- What a host is ----

/** An ask under way. */
export interface Asking {
  /** How it ends. It always ends: with an answer, or with why there is none. */
  readonly outcome: Promise<Outcome>
  /** Whoever asked has gone: the ask is given up, and nothing is sent for it. */
  readonly gone: () => void
}

type Availability = Extract<Output, { kind: 'availability' }>

export interface Host {
  /**
   * Starts a state at an address. `taken` is told, as the step that takes the start is taken and before anything
   * is told of what that step changed, whether the kernel started it there: a start it refuses changes nothing there.
   */
  readonly start: (ref: string, state: Def, given?: Data, owner?: string, taken?: (started: boolean) => void) => void
  /**
   * Stops one state an input started, or all of them. It settles, with what was given up, once all is given back, what
   * an earlier stop left under way included: all of it, or what ran at `ref` where nothing runs there now. What has not
   * ended `teardown.timeoutMs` after it was asked for, or `withinMs` where that is sooner, is given up on: it is
   * reported as a defect and listed here, and is not known to have ended. It can settle before a cleanup that gave
   * nothing to wait for was seen by anyone else.
   */
  readonly stop: (ref?: string, options?: StopOptions) => Promise<readonly string[]>
  /** Stops every state of an owner. It settles as `stop` does, once all they had is given back or given up on. */
  readonly drain: (owner: string, options?: StopOptions) => Promise<readonly string[]>
  /**
   * Sends a state an event. `from` is the step of another system that caused it. When `run` is given, the kernel
   * delivers the event only if that exact run is still running at `to`. It settles once the step the event began
   * has left, or was dropped, or once it is taken where it began none.
   */
  readonly send: (
    to: string,
    event: AnyEvent,
    from?: Tie,
    run?: number,
    delivery?: Delivery,
    adapter?: Adapter,
  ) => Promise<void>
  readonly ask: (
    to: string,
    name: string,
    args?: unknown,
    asker?: {
      /** What the asker is called. It names one open ask: a second under it is refused. */
      readonly from?: string
      readonly progress?: (updates: readonly unknown[]) => void
      /** The step of another system that caused it. */
      readonly caused?: Tie
      /** What it was delivered as: the steps it begins, and those its work's settling begins, are run inside it. */
      readonly delivery?: unknown
      /** When set, the kernel answers only if this exact run is still running at `to`. */
      readonly run?: number
    },
  ) => Asking
  /** Hands the kernel an input. Only the host's resource callbacks can report or complete their calls. */
  readonly input: (input: Body) => void
  /** What a reader sees: the configuration of the last step that left. */
  readonly read: (ref: string) => Value | undefined
  /** Which run a reader sees at `ref` in the last step that left, or `undefined` while nothing is shown there. */
  readonly run: (ref: string) => number | undefined
  readonly snapshot: () => Readonly<Record<string, Value>>
  /** What the kernel holds, whether or not it has left. */
  readonly ahead: (ref: string) => Value | undefined
  /** Told the addresses that changed, each time a step that changed any leaves. It gives a way to stop. */
  readonly subscribe: (changed: (refs: readonly string[]) => void) => () => void
  /** Stops the system: what is durable leaves, the rest is dropped, and everything outside is given back. */
  readonly close: (why: string) => void
  readonly closed: () => boolean
  /** Told once, with why, when it stops, or at once where it has. It gives a way to stop being told. */
  readonly onClose: (told: (why: string) => void) => () => void
  /** Whether the kernel has nothing in flight and the gate holds no step. */
  readonly idle: () => boolean
  /**
   * Settles once nothing is in flight, nothing is held back and nothing outside is still to land, but for what was
   * given up on, each of which was reported as a defect.
   */
  readonly settled: () => Promise<void>
  /** The published decision for a changing hold, independent of its physical handle. */
  readonly availability: (slot: number) => Availability | undefined
  /** The signal of work, an acquire or an update that has not ended, by its operation id. */
  readonly signal: (id: number) => Signal | undefined
  /** What the latest callbacks that threw did throw, a hundred at most, the oldest first. `fault` is told of every one. */
  readonly faults: readonly unknown[]
}

type ResourceError = { readonly code: PropertyDescriptor | undefined }
type Control<T extends object = object> = { parent: T; adapter?: Adapter; readonly resource?: ResourceError }

const prototypeOf = (value: object, adapter?: Adapter): unknown => {
  const header = adapter?.header?.(value)
  return header ? header.proto : Object.getPrototypeOf(value)
}

const makePlainContainer = (value: object, adapter?: Adapter): object | undefined => {
  if (ArrayBuffer.isView(value)) return undefined
  const proto = prototypeOf(value, adapter)
  if (Array.isArray(value)) {
    if (proto !== Array.prototype) return undefined
    const lengthDesc = Object.getOwnPropertyDescriptor(value, 'length')
    const len: unknown = lengthDesc !== undefined && 'value' in lengthDesc ? lengthDesc.value : undefined
    if (typeof len !== 'number' || !Number.isInteger(len) || len < 0 || len > 0xffffffff) return undefined
    const arr: unknown[] = []
    arr.length = len
    return arr
  }
  if (proto === null) return Object.create(null) as object
  if (proto === Object.prototype) return {}
  return undefined
}

/**
 * Clones a thrown plain acyclic value into fresh plain objects and arrays (preserving DAG sharing, null prototypes,
 * sparse arrays, and own keys), or returns `{ ok: false }` if it contains any getter, non-plain object, function,
 * cycle, or throwing proxy trap. Cloning ensures a lying Proxy never crosses into the kernel.
 */
const clonePlainAcyclic = (
  value: unknown,
  control: Control,
  resource?: ResourceError,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
  if (value === control.parent) return { ok: false }
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return { ok: true, value }
  try {
    if (typeof value === 'function') return { ok: false }
    const rootClone = makePlainContainer(value, control.adapter)
    if (rootClone === undefined) return { ok: false }
    const seen = new Map<object, object>([[value, rootClone]])
    const onStack = new Set<object>([control.parent, value])
    const open: {
      readonly value: object
      readonly clone: object
      readonly keys: readonly PropertyKey[]
      next: number
    }[] = [{ value, clone: rootClone, keys: Reflect.ownKeys(value), next: 0 }]
    while (open.length > 0) {
      const top = open[open.length - 1] as {
        readonly value: object
        readonly clone: object
        readonly keys: readonly PropertyKey[]
        next: number
      }
      if (top.next === top.keys.length) {
        open.pop()
        onStack.delete(top.value)
        continue
      }
      const key = top.keys[top.next++] as PropertyKey
      const partial = control.adapter?.header?.(top.value)?.partial
      const held =
        resource && top.value === value && key === 'code'
          ? resource.code
          : partial?.has(key)
            ? partial.get(key)
            : Object.getOwnPropertyDescriptor(top.value, key)
      if (held === undefined) continue
      if (!('value' in held)) return { ok: false }
      const inner: unknown = held.value
      if (typeof inner === 'function') return { ok: false }
      let copied: unknown
      if (typeof inner !== 'object' || inner === null) {
        copied = inner
      } else if (onStack.has(inner)) {
        return { ok: false }
      } else {
        const existing = seen.get(inner)
        if (existing !== undefined) {
          copied = existing
        } else {
          const innerClone = makePlainContainer(inner, control.adapter)
          if (innerClone === undefined) return { ok: false }
          seen.set(inner, innerClone)
          onStack.add(inner)
          open.push({ value: inner, clone: innerClone, keys: Reflect.ownKeys(inner), next: 0 })
          copied = innerClone
        }
      }
      if (Array.isArray(top.clone) && key === 'length') continue
      Object.defineProperty(top.clone, key, {
        value: copied,
        writable: true,
        enumerable: Boolean(held.enumerable),
        configurable: true,
      })
    }
    // A proxy may have omitted the observed property from its list of keys.
    if (resource?.code && !Object.hasOwn(rootClone, 'code')) return { ok: false }
    return { ok: true, value: rootClone }
  } catch {
    return { ok: false }
  }
}

/** Realm-independent check for an `Error` or `Error` subclass, without invoking getters, throwing, or looping on proxies. */
const isErrorLike = (value: unknown, adapter?: Adapter): value is Error => {
  if (typeof value !== 'object' || value === null) return false
  try {
    let proto = prototypeOf(value, adapter)
    for (let depth = 0; typeof proto === 'object' && proto !== null && depth < 64; depth++) {
      if (proto === Error.prototype) return true
      const name = Object.getOwnPropertyDescriptor(proto, 'name')
      const message = Object.getOwnPropertyDescriptor(proto, 'message')
      if (
        name !== undefined &&
        'value' in name &&
        name.value === 'Error' &&
        message !== undefined &&
        'value' in message &&
        message.value === ''
      ) {
        return true
      }
      proto = prototypeOf(proto, adapter)
    }
  } catch {
    return false
  }
  return false
}

const hasOutput = (outputs: readonly Output[]): boolean =>
  outputs.some((output) => output.kind !== 'log' && output.kind !== 'ended')

type ResolvedSyncBounds = Required<NonNullable<Ports['sync']>>

const DEFAULT_SYNC_BOUNDS: ResolvedSyncBounds = {
  turnSteps: 64,
  softMs: 1_000,
  hardMs: 30_000,
  softHeld: 1_024,
  hardHeld: 16_384,
}

const syncBoundsOf = (given: Ports['sync']): ResolvedSyncBounds => {
  const bounds: ResolvedSyncBounds = {
    turnSteps: given?.turnSteps ?? DEFAULT_SYNC_BOUNDS.turnSteps,
    softMs: given?.softMs ?? DEFAULT_SYNC_BOUNDS.softMs,
    hardMs: given?.hardMs ?? DEFAULT_SYNC_BOUNDS.hardMs,
    softHeld: given?.softHeld ?? DEFAULT_SYNC_BOUNDS.softHeld,
    hardHeld: given?.hardHeld ?? DEFAULT_SYNC_BOUNDS.hardHeld,
  }
  for (const name of ['turnSteps', 'softMs', 'hardMs', 'softHeld', 'hardHeld'] as const) {
    const value = bounds[name]
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
      throw new TypeError(`sync.${name} is ${String(value)}, and must be a whole number of at least 1`)
    }
  }
  if (bounds.softMs > bounds.hardMs) {
    throw new TypeError(`sync.softMs (${bounds.softMs}) must not exceed sync.hardMs (${bounds.hardMs})`)
  }
  if (bounds.softHeld > bounds.hardHeld) {
    throw new TypeError(`sync.softHeld (${bounds.softHeld}) must not exceed sync.hardHeld (${bounds.hardHeld})`)
  }
  return bounds
}

const MAX_CAUSE_DEPTH = 16

/**
 * Makes whatever work threw plain data before the kernel keeps it: an `Error` becomes `{ name, message, stack? }`
 * with `code` where text or number and `cause` made plain the same way; a plain value with no cycle is kept as-is;
 * anything else becomes `{ name: 'Thrown', message }`.
 */
const normaliseThrown = (
  thrown: unknown,
  control: Control,
  seen = new Set<object>(),
  depth = 0,
): { readonly plain: unknown; readonly message: string } => {
  if (thrown !== control.parent && isErrorLike(thrown, control.adapter)) {
    if (seen.has(thrown)) {
      const plain = { name: 'Thrown', message: '[Circular]' }
      return { plain, message: '[Circular]' }
    }
    if (depth >= MAX_CAUSE_DEPTH) {
      const message = safeText(thrown)
      return { plain: { name: 'Thrown', message }, message }
    }
    seen.add(thrown)
    try {
      let name = 'Error'
      let message = ''
      let hasStringMessage = false
      let hasRawMessage = false
      let rawMessage: unknown
      let code: string | number | undefined
      let hasCause = false
      let rawCause: unknown
      const ownCode = depth === 0 ? control.resource?.code : undefined
      try {
        const rawName: unknown = thrown.name
        if (typeof rawName === 'string') name = rawName
      } catch {
        // Ignore throwing getter on error name
      }
      try {
        rawMessage = thrown.message
        if (typeof rawMessage === 'string') {
          message = rawMessage
          hasStringMessage = true
        } else if (rawMessage !== undefined) {
          hasRawMessage = true
        }
      } catch {
        // Ignore throwing getter on error message
      }
      try {
        const rawCode: unknown =
          ownCode && 'value' in ownCode ? ownCode.value : (thrown as { readonly code?: unknown }).code
        if (typeof rawCode === 'string' || typeof rawCode === 'number') code = rawCode
      } catch {
        // Ignore throwing getter on error code
      }
      try {
        rawCause = (thrown as { readonly cause?: unknown }).cause
        if (rawCause !== undefined) hasCause = true
      } catch {
        // Ignore throwing getter on error cause
      }
      let summary: string
      if (hasStringMessage) {
        summary = message
      } else if (hasRawMessage) {
        const text =
          typeof rawMessage === 'object' && rawMessage !== null && seen.has(rawMessage)
            ? '[Circular]'
            : safeText(rawMessage)
        summary = name === '' ? text : text === '' ? name : `${name}: ${text}`
      } else {
        summary = name
      }
      const cause = hasCause ? normaliseThrown(rawCause, control, seen, depth + 1) : undefined
      if (depth === 0 && control.resource && code === 'HOLD_RELEASE_UNCONFIRMED' && cause)
        summary += `: ${cause.message}`
      const plain = {
        name,
        message,
        ...(code === undefined ? {} : { code }),
        ...(cause ? { cause: cause.plain } : {}),
      }
      try {
        // Native stack formatting can run other getters again. Keep the failure as captured above.
        const stack: unknown = thrown.stack
        if (typeof stack === 'string') return { plain: { ...plain, stack }, message: summary }
      } catch {
        // The rest of the failure is still usable.
      }
      return { plain, message: summary }
    } finally {
      seen.delete(thrown)
    }
  }
  const resource = depth === 0 ? control.resource : undefined
  const cloned = clonePlainAcyclic(thrown, control, resource)
  if (cloned.ok) return { plain: cloned.value, message: safeText(cloned.value) }
  const message = safeText(thrown)
  const code: unknown = resource?.code?.value
  const plain = { name: 'Thrown', message, ...(code === 'HOLD_RELEASE_UNCONFIRMED' && { code }) }
  return { plain, message }
}

const failed = (error: unknown, control: Control): { ok: false; failure: WorkFailure } => {
  const { plain, message } = normaliseThrown(error, control)
  return { ok: false, failure: { kind: 'failed', message, error: plain } }
}

const resourceFailure = (result: Extract<Landed, { ok: false }>) => {
  // Even classifying an Error can run prototype traps. Take the cleanup
  // marker first, once, and reuse it in either branch of normalization.
  const { error } = result
  let code: PropertyDescriptor | undefined
  if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
    try {
      code = Object.getOwnPropertyDescriptor(error, 'code')
    } catch {
      // An Error may still permit the ordinary guarded code read.
    }
  }
  return failed(error, { parent: result, resource: { code } })
}

/** The same for a promise of what a door has read already, whose box alone goes through promise resolution. */
const whenBoxed = (pending: PromiseLike<WorkValue>, landed: (how: Landed) => void): void =>
  void Promise.resolve(pending).then(
    ({ value }) => landed({ ok: true, value }),
    (error: unknown) => landed({ ok: false, error }),
  )

const direct = (handovers: Handovers) => (job: () => JobResult, landed: (how: Landed) => void) => {
  let result: JobResult
  try {
    result = job()
  } catch (error) {
    landed({ ok: false, error })
    return
  }
  // Only the box goes through promise resolution. Its contents have already
  // passed the door's then check and can go straight to capture.
  if (result.kind === 'pending') return whenBoxed(result.pending, landed)
  // A raw job can give us a thenable. A native promise resolver would
  // inspect the next value on its caller's stack, even inside another handler.
  // Isolate every link, while keeping native promise order and the original receiver.
  const read = result.kind === 'value' ? result : inspectThenable(result.value)
  if (read.kind === 'threw') return later(() => landed({ ok: false, error: read.error }))
  if (read.kind === 'then') return whenThere(read, landed)
  const gave = read.value
  if (gave === null || typeof gave !== 'object') return later(() => landed({ ok: true, value: gave }))
  try {
    // A pending progress callback can edit the result as soon as this turn drains.
    // Observe it now, leaving delivery in the same microtask as a resolved promise.
    handovers.observe((history) => {
      const read = history.observe(gave, 'outcome.value', mirrors.direct)
      return (version) => {
        const copy = read(version)
        later(() => landed({ ok: true, value: copy }))
      }
    })
  } catch (error) {
    later(() => landed({ ok: false, error }))
  }
}

interface Open {
  /** Only local work asks can still be queued when their owner lands. */
  readonly by?: number
  readonly resolve?: (outcome: Outcome) => void
  readonly progress?: (updates: readonly unknown[]) => void
  /**
   * Its asker has gone, and the name is kept until no answer to it can still leave: the commit by which the
   * kernel had been told, which an answer it gave before is not after.
   */
  readonly goneBy?: number
  /** Its asker has gone, and the kernel is still to be told: the name is kept, whatever leaves for it meanwhile. */
  readonly going?: Body
}

/** What an ask was delivered as. */
interface Delivered {
  readonly delivery: unknown
}

/** What a store or a caller that made a landing up is told, where a slot is said to be what nothing here holds. */
const unsaid: HoldFailure = Object.freeze({
  phase: 'acquire',
  cause: Object.freeze({ kind: 'failed', message: 'nothing is held here' }),
})

/** Why what was acquired and not confirmed was never there, as the kernel says it. */
const UNCONFIRMED: WorkFailure = Object.freeze({ kind: 'failed', message: 'unconfirmed lifecycle call' })

/** How many of the latest faults a host keeps. */
const FAULTS_KEPT = 100

const keepFault = (faults: unknown[], error: unknown): void => {
  faults.push(error)
  if (faults.length > FAULTS_KEPT) faults.shift()
}

/**
 * Reports what was given up on, whenever that comes. It is all that what outlives a host may keep of it: whom it
 * tells, and the list of its faults.
 */
const telling = (defect: Outside['defect'], fault: Outside['fault'], faults: unknown[]): Tell =>
  outsideHandler((message: string, error?: unknown, ref?: string): void => {
    try {
      defect?.({ message, ...(ref === undefined ? {} : { ref }), ...(error === undefined ? {} : { error }) })
    } catch (thrown) {
      keepFault(faults, thrown)
      try {
        fault?.(thrown, 'defect')
      } catch {
        // What reports a fault has thrown too, and there is nobody left to tell
      }
    }
  })

/** All that can be told to end by a deadline. */
type Debt = Job | Holding | Loan | Grace

const PHASES = { acquire: 'acquiring', update: 'updating', release: 'releasing' } as const

export const host = outsideHandler((ports: Ports): Host => {
  const { kernel, store, clock } = ports
  const { watermark } = store
  const handovers = new Handovers(kernel)
  const outside = ports.outside ?? {}
  const watch = ports.watch ?? {}
  const name = ports.name ?? 'system'
  const syncBounds = syncBoundsOf(ports.sync)
  const teardown = teardownOf(ports.teardown)
  let config: Config = kernel.create(ports.limits === undefined ? {} : { limits: ports.limits })
  let shown: Config = config
  let gate: GateConfig = kernel.gate.create({ watermark })
  let closed: string | undefined
  let busy = false
  let landing = 0
  let asks = 0
  const waiting: (() => void)[] = []
  const faults: unknown[] = []
  const tell = telling(outside.defect, outside.fault, faults)
  const open = new Map<string, Open>()
  // An envelope can ask or give up a name from a trap before its own name
  // has been read. Commit those name changes in arrival order, once known.
  const admissions: (() => void)[] = []
  /** How far the store has said it is durable, which is how far the gate has let go. */
  let durable = Number.NEGATIVE_INFINITY
  /** Includes confirmations still queued behind this step and the watermark verified by close(). */
  let received = durable
  /** The highest commit seen here. Another writer can extend the prefix without us seeing it. */
  let lastCommit = Number.NEGATIVE_INFINITY
  /** An impossible report waits its turn. A known loss takes precedence and forbids further transactions. */
  let storeEnding: 'beforeNextStep' | 'inOrder' | 'loss' | undefined
  let inStep = false
  const signals = new Map<number, Aborts>()
  /** A cancellation can commit before the corresponding launch even leaves the gate. */
  const pendingAborts = new Set<number>()
  /** Only work, never an acquire, can still need cancellation after landing. */
  const landedWork = new Map<number, Aborts>()
  // A progress listener can stop its answering state or give up the ask. Keep
  // one settlement per work across all its batches and any resulting abort.
  interface Progress {
    remaining: number
    settlement?: Body
  }
  const progress = new Map<number, Progress>()
  // A cleanup can fail on either side of the step that gives up its
  // outcome. Keep only failed cleanups and work that lost its consumer.
  const discarded = new Map<number, 'committed' | 'published'>()
  const cleanups = new Map<number, { readonly report: () => void; readonly asker: string | undefined }>()
  const dispatch = ports.calls
  const local = direct(handovers)
  /** What each piece of work has asked of a peer and not heard back from, as a way to give each up. */
  const asking = new Map<number, Set<(outcome: Outcome) => void>>()
  /** Work that has neither landed nor been dropped, with what it borrows. */
  const live = new Map<number, Borrower>()
  /** Every piece of work launched that has neither landed nor been given up on. */
  const jobs = new Map<number, Job>()
  /** All that is held outside, but for what was given up on. */
  const holdings = new Map<number, Holding>()
  const resourceOwner = Symbol()
  // Keep reporting authority (the listener) separate from causation (the
  // caller). The latter may be another adapter using the same event bus.
  const listener = (hold: number, operation?: number) =>
    revocableReport((event) => {
      const caller = Invocation.current(resourceOwner)
      const via = caller && caller.id !== (operation ?? hold) ? caller.causes : undefined
      send({ kind: 'reported', hold, event, ...(operation === undefined ? {} : { operation }), ...(via && { via }) })
    })

  const retireSignal = (hold: number, controller: Aborts, causes: readonly number[] | undefined, id = hold) => {
    if (controller.signal.aborted) return
    const call = new Invocation(resourceOwner, hold, id, causes)
    try {
      call.run(() => abort(controller))
    } finally {
      call.end()
    }
  }
  /** Aborts what learns that an instance retires, and every borrow of it. Those are not waited for here. */
  const retire = (holding: Holding): void => {
    abort(holding.retiring)
    for (const loan of holding.users ?? []) loan.abort()
  }
  const retireHold = (hold: number, holding: Holding, causes: readonly number[] | undefined): void => {
    holding.causes = causes
    if (holding.retiring.signal.aborted) return
    new Invocation(resourceOwner, hold, hold, causes).immediate(() => retire(holding))
  }
  const availability = new Map<number, Availability>()
  /**
   * Acquires that failed of what never changes, until the step that takes the failure is published. A kernel past its
   * limit says nothing.
   */
  const failedAcquires = new Map<number, WorkFailure>()
  const loans = lending<Holding>({
    binding: (borrows, name) => kernel.binding(borrows, name),
    standing: (slot) => {
      const said = availability.get(slot)
      // One that never changes is pending from its acquire until something is said of it. A step that aborts or
      // releases it leaves its state, and cancels the work that sees it, or takes the landing of what was not confirmed
      if (!said) {
        return holdings.has(slot) || failedAcquires.has(slot) ? { status: 'pending', revision: 1 } : { status: 'left' }
      }
      const { status, revision, failure } = said
      if (status === 'failed') return { status, revision, failure: failure ?? unsaid }
      if (status !== 'ready') return { status, revision } as { status: 'pending'; revision: number }
      const holding = holdings.get(said.hold)
      const handle = holding && usable(holding)
      return handle
        ? { status, revision, instance: holding, handle: handle.value }
        : { status: 'failed', revision, failure: unsaid }
    },
    controller: aborting,
    unknown: ({ ref }, message) =>
      safe('defect', () => outside.defect?.({ message: `the work of ${ref} ${message}`, ref })),
    began: () => {
      landing++
    },
    over: (loan) => {
      due.over(loan)
      land(() => returned(loan))
    },
  })
  // A failed release or uncertain teardown is a physical fact. Hold only
  // its diagnostic until the gate publishes the kernel's handling of it.
  const resourceFailures = new Map<number, { readonly message: string; readonly ref: string | undefined }>()
  const timers = new Map<number, () => void>()
  const views = new Map<number, () => void>()
  const subscribers = new Set<(refs: readonly string[]) => void>()
  /** What waits for each stop and each drain asked for, by its token, and whether it is a stop of everything. */
  const finishing = new Map<
    number,
    {
      readonly settle: (gaveUp: readonly string[]) => void
      readonly all: boolean
      readonly until: Deadline
      /** What it is of, until a step has taken it and the kernel has it by its token. */
      of?: Covers
    }
  >()
  let lastRequest = 0
  /** How many of those are stops of everything. */
  let stopsOfAll = 0
  const rests: (() => void)[] = []
  /** The step of another system that caused an input, kept until the step it begins is logged. */
  const ties = new WeakSet<Body>()
  /** The same, by the number of the step it began, until that step leaves. */
  const caused = new Map<number, Tie>()
  /** What each open ask was delivered as, by its asker's name, where it was given one. */
  const deliveries = new Map<string, Delivered>()
  /** The same for each piece of work an answer launched, by the work, until it has settled. */
  const working = new Map<number, Delivered>()
  type BatchReceipt = { readonly ref: string; readonly delivery: Delivery }
  /** What waits for the step an input begins to leave, by the input, until it is taken. */
  type SendWaiter = {
    readonly receipt?: BatchReceipt
    readonly resolve: (outputs?: readonly Output[]) => void
    readonly reject: (error: unknown) => void
  }
  interface LeavingStep {
    readonly through: number
    readonly waiter: SendWaiter | undefined
    readonly progress?: number
    readonly discarded: readonly number[] | undefined
    readonly unhandled: number | undefined
    /** The stop or the drain it takes, by its token. */
    readonly request?: number | undefined
    readonly resource?: { readonly id: number; readonly reported: boolean } | undefined
    /** The hold whose failed acquire it takes. */
    readonly acquired?: number | undefined
  }
  const awaited = new Map<Body, SendWaiter>()
  /** What is told whether a start was taken, by the input, until the step that takes it. */
  const starting = new Map<Body, (started: boolean) => void>()
  /** For each step given to the gate and not yet let go or dropped, in the order given. */
  const leaving: LeavingStep[] = []
  // What this host's steps depend on, including steps already published. Another
  // writer can raise lastCommit without any of our steps observing that snapshot.
  let through = Number.NEGATIVE_INFINITY
  // Once the latest output leaves, received already covers its whole prefix.
  let lastOutputCommit = Number.NEGATIVE_INFINITY
  /** Steps held in the current turn since the last mid-turn sync ask. */
  let stepsInTurn = 0
  /** The single in-flight host-asked sync, if any. */
  let syncAsk: { readonly target: number } | undefined
  let syncTimer: { cancel: () => void } | undefined
  let softTimeTripped = false
  let softCountTripped = false
  let stopping = false
  // One soft budget for all durability waits during a system stop. Time spent solely on cleanup is free.
  let stopRemaining = syncBounds.softMs
  let stopWaitingSince: number | undefined
  /**
   * What the clock says for a deadline or a bound. One that throws as it is read is a fault, and costs what it was read
   * for. Whoever waits is let go all the same once what it waits for has ended.
   */
  const reading = (): number | undefined => safe('timer', () => clock.elapsed?.() ?? clock.now())
  /** What each piece of work reported since the last frame, in the order the first of each was reported. */
  const batches = new Map<number, unknown[]>()
  /** Whether a frame has been asked for and has not yet come. */
  let framed = false
  let closedWhy = ''
  const closers = new Set<(why: string) => void>()

  /** Calls out, and holds what it throws: a callback that throws is a fault and stops nothing. */
  const safe = <T>(what: string, run: () => T): T | undefined => {
    try {
      return run()
    } catch (error) {
      keepFault(faults, error)
      try {
        outside.fault?.(error, what)
      } catch {
        // What reports a fault has thrown too, and there is nobody left to tell
      }
      return undefined
    }
  }

  const portFault = (kind: ResourceKind, hold: number) =>
    outsideHandler((error: unknown, threw: boolean) => {
      if (threw)
        safe('calls', () => {
          throw error
        })
      else
        safe('defect', () =>
          outside.defect?.({
            message: `invalid ${kind} acknowledgement for hold ${hold}: ${safeReason(error)}`,
          }),
        )
    })

  const clearSyncTimers = (): void => {
    const timer = syncTimer
    syncTimer = undefined
    if (timer !== undefined) safe('timer', timer.cancel)
  }

  // Prefix maxima never decrease, even when a read observes an older snapshot.
  const atHeldBound = (bound: number): boolean =>
    leaving.length >= bound && leaving[leaving.length - bound]!.through > received

  // On failure there may be no further safe read from the store. Keep all confirmed replies,
  // including a confirmation queued behind the failing step, and let a queued loss speak for itself.
  const stopAt = (why: string, upTo = received): void => {
    if (closed !== undefined || storeEnding) return
    if (into({ kind: 'stop', durable: upTo, why }) && closed === undefined) {
      shut('unconfirmed', 'the system stopped before this was answered', why)
    }
  }

  const stopBySync = (why: string, defectMessage: string, error?: unknown): void => {
    if (storeEnding) return
    syncAsk = undefined
    clearSyncTimers()
    softTimeTripped = false
    softCountTripped = false
    stopping = false
    safe('defect', () => outside.defect?.({ message: defectMessage, ...(error === undefined ? {} : { error }) }))
    stopAt(why)
  }

  const stopOnSoftTimeout = (why: string): void => {
    syncAsk = undefined
    clearSyncTimers()
    softTimeTripped = false
    softCountTripped = false
    stopping = false
    stopAt(why)
  }

  const failSync = (mine: { readonly target: number }, error: unknown): void => {
    if (closed !== undefined || syncAsk !== mine) return
    const reason = safeReason(error)
    stopBySync(`sync failed: ${reason}`, `sync could not be confirmed: ${reason}`, error)
  }

  /**
   * Bounds the wait for the store, in place of what bounded it. A clock that cannot set the timer costs that bound. It
   * can have set it all the same and call later, when the wait is over or another bounds it, so each is known from
   * before it is set, and only the one that counts is heard.
   */
  const setSyncTimer = (ms: number, run: () => void, target?: number): void => {
    const timer = { cancel: () => {} }
    syncTimer = timer
    const cancel = safe('timer', () =>
      clock.after(
        ms,
        () =>
          turn(() => {
            if (syncTimer !== timer || closed !== undefined) return
            syncTimer = undefined
            run()
          }),
        'sync',
        target,
      ),
    )
    if (syncTimer !== timer) {
      if (cancel !== undefined) safe('timer', cancel)
    } else if (cancel === undefined) syncTimer = undefined
    else timer.cancel = cancel
  }

  const armSyncTimer = (mine: { readonly target: number }): void => {
    if (syncTimer !== undefined) return
    const onHardTimeout = (): void => {
      if (syncAsk !== mine) return
      const msg = `sync hard time bound (${syncBounds.hardMs} ms) exceeded while waiting for commit ${mine.target}. Check watcher delivery, implement Store.sync or raise sync.hardMs.`
      stopBySync(msg, msg)
    }
    const onSoftTimeout = (): void => {
      if (stopping) {
        stopOnSoftTimeout(`stop timed out waiting for sync past ${syncBounds.softMs} ms`)
        return
      }
      if (syncBounds.hardMs <= syncBounds.softMs) {
        onHardTimeout()
        return
      }
      softTimeTripped = true
      // A paused store may still need time to finish after the warning becomes runnable.
      // Start the second interval before calling user code so reporting cannot extend it.
      setSyncTimer(syncBounds.hardMs - syncBounds.softMs, onHardTimeout)
      safe('defect', () =>
        outside.defect?.({
          message: `sync soft time bound (${syncBounds.softMs} ms) exceeded while waiting for commit ${mine.target}`,
        }),
      )
    }
    setSyncTimer(stopping ? stopRemaining : syncBounds.softMs, onSoftTimeout, mine.target)
  }

  const pauseSyncTimer = (): void => {
    if (stopWaitingSince !== undefined) {
      const waited = (reading() ?? stopWaitingSince) - stopWaitingSince
      // A custom clock that ran backwards gives no safe remaining time to carry across cleanup.
      stopRemaining = waited >= 0 ? Math.max(0, stopRemaining - waited) : 0
      stopWaitingSince = undefined
    }
    clearSyncTimers()
  }

  const maybeAskSync = (forceAll: boolean): void => {
    if (!watermark || closed !== undefined || storeEnding || leaving.length === 0) return
    // Publication waits behind queued inputs. A confirmed target need not block their next
    // flush. Retire it here, outside the watcher, so a sync that reports then throws still fails.
    if (syncAsk !== undefined) {
      if (received < syncAsk.target) return
      syncAsk = undefined
      // A stop shares one soft budget. A hard timer left by an earlier warning cannot serve it.
      if (!stopping || softTimeTripped) {
        softTimeTripped = false
        pauseSyncTimer()
        if (storeEnding || closed !== undefined) return
      }
    }
    const target = forceAll ? leaving[leaving.length - 1]!.through : lastOutputCommit
    if (target <= received) return
    if (stopping) stopWaitingSince ??= reading()
    const mine = { target }
    syncAsk = mine
    armSyncTimer(mine)
    // Arming a timer calls out to the clock, which can deliver a loss. A watcher-only
    // store still owes the same notification within the same bounds.
    if (storeEnding) return
    try {
      const sync = store.sync
      if (storeEnding || sync === undefined) return
      const gave = sync.call(store, target)
      const thenFn =
        gave !== null && (typeof gave === 'object' || typeof gave === 'function')
          ? (gave as { readonly then?: unknown }).then
          : undefined
      if (typeof thenFn === 'function') {
        ;(thenFn as (onFulfilled: () => void, onRejected: (error: unknown) => void) => void).call(
          gave,
          () => {},
          (error: unknown) => turn(() => failSync(mine, error)),
        )
      }
    } catch (error) {
      failSync(mine, error)
      return
    }
  }

  const softBoundReason = (): string | undefined => {
    if (softTimeTripped && softCountTripped) {
      return `the store is past its soft sync bounds (${syncBounds.softMs} ms time and ${syncBounds.softHeld} held steps)`
    }
    if (softTimeTripped) return `the store is past its soft time bound (${syncBounds.softMs} ms)`
    if (softCountTripped) return `the store is past its soft held-steps bound (${syncBounds.softHeld} held steps)`
    return undefined
  }

  const quiet = (): boolean =>
    !busy &&
    waiting.length === 0 &&
    landing === 0 &&
    (closed !== undefined || (kernel.idle(config) && kernel.gate.idle(gate)))

  const rest = (): void => {
    if (!quiet()) return
    for (const settle of rests.splice(0)) settle()
  }

  /** One thing at a time: what is asked for while another is under way waits for it, in the order asked. */
  const turn = outsideHandler((run: () => void, onArrival?: () => void): void => {
    onArrival?.()
    if (busy) {
      waiting.push(run)
      return
    }
    const resume = mirrors.fields === undefined ? undefined : suspendMirrors()
    busy = true
    try {
      run()
      while (true) {
        for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) next()
        if (closed !== undefined) break
        // The input queue is empty. External work may wait on this write or never finish.
        maybeAskSync(true)
        if (waiting.length === 0) break
      }
    } finally {
      stepsInTurn = 0
      busy = false
      resume?.()
    }
    rest()
  })

  // The step waits for its turn, but capture runs immediately, even from a
  // handler on this host. Suspend that handler for the observation alone.
  const admit = (read: () => void): void => {
    if (busy) inspectingResult(read)
    else turn(read)
  }

  const end = (to: string, outcome: Outcome): void => {
    watch.ended?.(to, outcome)
    deliveries.delete(to)
    const asker = open.get(to)
    // A name whose asker went is kept until the kernel has been told, or what tells it would give up the next ask
    if (asker?.going) return
    open.delete(to)
    asker?.resolve?.(outcome)
  }

  /**
   * Settles whoever waits for the stop or the drain that has finished, and says whether it was the last stop of
   * everything. One given as an input has no token, and nobody waits for it.
   */
  const finished = ({
    request,
    gaveUp,
  }: {
    readonly request?: number
    readonly gaveUp: readonly string[]
  }): boolean => {
    const waiter = request === undefined ? undefined : finishing.get(request)
    if (request === undefined || waiter === undefined) return false
    finishing.delete(request)
    waiter.settle(gaveUp)
    return waiter.all && --stopsOfAll === 0
  }

  /** Keep this obligation through callbacks that can reenter settled before the next release starts. */
  const land = (then: () => void): void => {
    try {
      then()
    } finally {
      landing -= 1
      rest()
    }
  }

  const finishFailure = (id: number, reported = false): void => {
    const failure = resourceFailures.get(id)
    if (failure === undefined) return
    resourceFailures.delete(id)
    // A step can log the attempt and diagnose a faulty store unit even
    // though the failed handler never ran. Only its own landing counts.
    if (!reported) tell(failure.message, undefined, failure.ref)
  }

  /** `of` is the number it is owed under, where the failure is taken under another. */
  const rememberFailure = (id: number, message: string, of = id): void => {
    resourceFailures.set(id, { message, ref: kernel.owed(config, of)?.ref })
    if (closed !== undefined) finishFailure(id)
  }

  // A faulty instruction cannot create a release(undefined) or an apparent
  // handoff. Account for the missing resource through the normal landing.
  const missingHandle = (hold: number, operation?: number): void => {
    const message = `missing handle for hold ${hold}, cleanup cannot be confirmed`
    const outcome = { ok: false as const, failure: { kind: 'failed' as const, message } }
    send(
      operation === undefined
        ? { kind: 'released', hold, outcome, unconfirmed: true }
        : { kind: 'updated', hold, operation, outcome, retire: true },
    )
    safe('defect', () => outside.defect?.({ message }))
  }

  /** Nothing is held under its number any longer, and nobody is waited for on its account. */
  const forget = (holding: Holding): void => {
    holdings.delete(holding.hold)
    due.over(holding)
  }

  const releaseOne = (
    hold: number,
    holding: Holding,
    handle: NonNullable<Holding['handle']>,
    causes?: readonly number[],
  ): void => {
    if (handle === 'abandoned') {
      // Observation failed while the adapter could still be using the handle.
      // The update already reported the risk. Account for the release debt
      // without invoking user code or giving the kernel a successful handoff.
      return land(() => {
        forget(holding)
        if (closed === undefined)
          send({
            kind: 'released',
            hold,
            unconfirmed: true,
            outcome: { ok: false, failure: { kind: 'failed', message: 'update settlement unknown' } },
          })
      })
    }
    const { release } = holding
    const call = resourceCall(
      'release',
      new Invocation(resourceOwner, hold, hold, causes),
      dispatch,
      holding.simulation,
      () => release(handle.value),
      () => closed !== undefined,
      () => {},
      resourceFailure,
      (actual, confirmed) =>
        land(() => {
          forget(holding)
          delete holding.handle
          delete holding.operation
          if (!actual.ok) rememberFailure(hold, `releasing hold ${hold} failed: ${actual.failure.message}`)
          if (closed !== undefined) return
          reserve(() => {
            const unconfirmed = !confirmed()
            return {
              kind: 'released',
              hold,
              // A port fault is diagnosed at detection. Preserve failure for
              // handoff without reporting it twice. An adapter error is separate.
              ...(unconfirmed && actual.ok && { unconfirmed: true as const }),
              outcome: !actual.ok
                ? { ok: false, failure: actual.failure }
                : unconfirmed
                  ? { ok: false, failure: { kind: 'failed', message: 'release acknowledgement unconfirmed' } }
                  : { ok: true },
            }
          }, actual)
        }),
      portFault('release', hold),
    )
    holding.operation = call
    if (!due.passed(holding)) return call.start()
    // Whatever has it called with no time left, it is called now, and has the turn it is called in to end
    call.takeOver()
    if (holding.operation === call) due.again(holding)
  }

  /** Its release was asked for, or the system has closed. All that hear of it are told now, whatever it waits for. */
  const giveBack = (hold: number, holding: Holding, causes?: readonly number[]): void => {
    const { handle } = holding
    if (!handle) return
    revokeReports(holding)
    retireHold(hold, holding, causes)
    if (!holding.owed) {
      landing++
      holding.owed = () => releaseOne(hold, holding, handle, causes)
    }
    settleDebts(holding)
    // Asked for with no time left while it is in use, it is given up on and not waited for
    if (holding.past) due.again(holding)
  }

  // ---- What was told to end, and what it has to end by ----

  const due = deadlines<Debt>(
    reading,
    (ms, run) => {
      const set = safe('timer', () => ({ cancel: clock.after(ms, outsideHandler(run), 'teardown') }))
      return set && (() => safe('timer', set.cancel))
    },
    (those) => turn(() => expire(those)),
  )

  /** Until when what is told to end now is waited for, where nothing gives it less. */
  const fromNow = (ms = teardown.timeoutMs): Deadline => ({ at: (reading() ?? Infinity) + ms, ms })

  /**
   * It is to be given back by then. Its borrowers have a while of their own before they are reported. A clock can call
   * in as it is read, so what is there is looked at after.
   */
  const endHold = (holding: Holding, deadline: Deadline): void => {
    if (!holding.leaving) {
      holding.leaving = true
      const now = holding.users?.size ? reading() : undefined
      if (now !== undefined) {
        const grace: Grace = { kind: 'grace', holding, since: now }
        holding.grace = grace
        holding.unused = () => {
          delete holding.grace
          delete holding.unused
          due.over(grace)
        }
        due.give(grace, { at: now + teardown.borrowGraceMs, ms: teardown.borrowGraceMs })
      }
    }
    if (holdings.get(holding.hold) !== holding) return
    due.give(holding, deadline)
    if (holding.grace) due.give(holding.grace, deadline)
  }

  /** A stop or a drain leaves no longer than `deadline` to all that it waits for. */
  const tighten = (covered: Config, request: number | Covers, deadline: Deadline): void => {
    // Most stops give all there is no less than it has, and look at none of it
    if (!due.longer(deadline.at)) return
    for (const id of kernel.awaited(covered, request)) {
      const one = jobs.get(id) ?? holdings.get(id)
      // It can have ended with the kernel not told yet
      if (!one) continue
      if (one.kind === 'hold' && one.leaving) endHold(one, deadline)
      else due.give(one, deadline)
    }
  }

  /** What is owed under a number, as a report names it. */
  const nameOf = (id: number, otherwise: string) => {
    const { ref, where, owner, what } = kernel.owed(config, id) ?? {}
    return {
      ref,
      of: (phase: string) =>
        `${where === undefined ? '' : `${where}: `}${phase}${what ?? otherwise}${owner === undefined ? '' : ` of owner ${owner}`}`,
    }
  }

  /** Its borrowers had their while and are there still. They are waited for as before. */
  const overstayed = (holding: Holding): void => {
    const { grace, hold } = holding
    const count = holding.users?.size
    if (!grace || !count) return
    const { ref, of } = nameOf(hold, `hold ${hold}`)
    const now = reading()
    const ms = now === undefined ? teardown.borrowGraceMs : Math.round(now - grace.since)
    holding.unused?.()
    tell(`${of('')} has ${count} still borrowing it, ${ms} ms after it was to be given back`, undefined, ref)
  }

  const borrowOf = ({ instance, user }: Loan): Named => {
    const { hold } = instance as Holding
    const { ref, of } = nameOf(hold, `hold ${hold}`)
    return { ref, what: `${of('a borrow of ')} by work ${user.work} of ${user.ref}` }
  }

  /** Nothing is kept any longer for how a piece of work ends. Says whether it was dropped. */
  const forgetWork = (work: number): boolean => {
    working.delete(work)
    return discarded.delete(work)
  }

  /** Has the kernel take that something was given up on, or reports it where it takes nothing more. */
  const abandoned = (id: number, message: string, why: string, operation?: number): void => {
    rememberFailure(id, message)
    if (closed === undefined) take({ kind: 'abandoned', id, why, ...(operation === undefined ? {} : { operation }) })
  }

  const giveUpOnJob = (job: Job): void => {
    const { work, borrower, until } = job
    const { of } = nameOf(work, `work ${work}`)
    const borrowed = [...(borrower.active ?? [])]
    const why = `it did not end within ${until!.ms} ms${
      borrowed.length > 0 ? `, and still borrows ${borrowed.map(({ name }) => name).join(' and ')}` : ''
    }`
    let waited = 1
    for (const loan of borrowed) if (giveUpOnLoan(loan, borrowOf(loan), tell)) waited++
    jobs.delete(work)
    due.over(job)
    signals.delete(work)
    forgetWork(work)
    job.abandon(of('its '))
    abandoned(work, `${of('gave up on its ')}: ${why}`, why)
    landing -= waited
  }

  const giveUpOnHold = (holding: Holding, call: ResourceCall | undefined): void => {
    const { hold, until } = holding
    const kind = call?.kind ?? 'release'
    const { ref, of } = nameOf(hold, `hold ${hold}`)
    const named: Named = { ref, what: of('') }
    const count = holding.users?.size ?? 0
    const why = `it did not end within ${until!.ms} ms${
      count > 0 ? `, and has ${count} still borrowing it` : call ? '' : ', and waits for what is given back before it'
    }`
    // One that waits for an update before it on its exit was not asked for, and nothing at rest waits for it
    let waited = call || holding.owed ? 1 : 0
    forget(holding)
    delete holding.operation
    // What gives it back from here on is made below. Whoever is told meanwhile can have what is before it end
    delete holding.owed
    revokeReports(holding)
    if (call) {
      signals.delete(call.id)
      // Before a timer is taken back or anything is aborted, since each of those can have it settle there and then
      holding.changing = true
      call.abandon(late(holding, kind, named, tell))
    }
    // Its borrowers are named as it is given up on, and are not reported again
    holding.unused?.()
    retireHold(hold, holding, holding.causes)
    // Told first, so that what they were told with is let go of too
    for (const loan of holding.users ?? []) {
      due.over(loan)
      if (giveUpOnLoan(loan, borrowOf(loan), tell)) waited++
    }
    abandoned(hold, `${of(`gave up on ${PHASES[kind]} `)}: ${why}`, why, kind === 'update' ? call!.id : undefined)
    if (call?.kind === 'release') delete holding.handle
    else giveUpOn(holding, named, tell)
    landing -= waited
  }

  /**
   * The time of these has come. Each is looked at again, since it may have ended while this waited its turn. What never
   * began never will, what has ended and was not acknowledged is taken as it ended, a release that nothing stands in
   * the way of is called, and anything else is given up on.
   */
  const expire = (those: readonly Debt[]): void => {
    const now = those.filter((one) => one.until && !one.due)
    for (const one of now) if (one.kind === 'grace') overstayed(one.holding)
    for (const one of now) {
      if (one.kind !== 'work' || !one.until) continue
      if (one.begun()) giveUpOnJob(one)
      else one.skip()
    }
    for (const one of inExitOrder(now.filter((one) => one.kind === 'hold'))) {
      const call = one.operation
      if (!one.until || one.due) continue
      if (call && !call.running()) {
        call.takeOver()
        // It has settled, and reading how can move the clock: it goes on from there as that has been read
        if (call.settling()) continue
        // A release that was called just now is looked at once more
        if (one.operation === call) due.again(one)
        if (!one.until || one.due) continue
      }
      // With none of these, a step still held by the gate is what gives it back
      if (one.operation || one.owed || kernel.owed(config, one.hold)?.queued) giveUpOnHold(one, one.operation)
    }
    for (const one of now) {
      if (one.kind !== 'loan' || !one.until) continue
      const { ms } = one.until
      const { hold } = one.instance as Holding
      due.over(one)
      if (!giveUpOnLoan(one, borrowOf(one), tell)) continue
      const { ref, of } = nameOf(hold, `hold ${hold}`)
      tell(
        `${of('gave up on a borrow of ')} by work ${one.user.work} of ${one.user.ref}: it did not end within ${ms} ms`,
        undefined,
        ref,
      )
      landing -= 1
    }
  }

  /** Of the exit being staged, the last hold it said it gives back, and what comes after that has to wait for. */
  let exited: { readonly hold: number; readonly holding: Holding | undefined } | undefined

  /**
   * Has `hold` wait for `after`, which its exit gives back just before it. An exit names them by generation, in
   * order. One of them may have been given back already, and what follows it then waits for what is before it.
   */
  const follow = (hold: number, after: number): void => {
    const prior = exited?.hold === after ? exited.holding : waitable(holdings.get(after))
    const holding = waitable(holdings.get(hold))
    exited = { hold, holding: holding ?? prior }
    if (!holding || !prior) return
    holding.prior = prior
    prior.next = holding
  }

  // Stabilise reads across kernels. A data object usually has one address, so keep that
  // view inline and pay for a map only on sharing. A live data key can retain a view per
  // address. Data identity alone would mix states or hide moves, pending work and timers.
  // Run targeting and source history are separate. See docs/plans/row-18/decisions.md.
  interface FirstView {
    readonly ref: string
    value: Value
    others: Map<string, Value> | undefined
  }
  const shownAs = new WeakMap<Data, FirstView>()
  function same(ref: string, value: Value): Value
  function same(ref: string, value: Value | undefined): Value | undefined
  function same(ref: string, value: Value | undefined): Value | undefined {
    if (value === undefined) return undefined
    const first = shownAs.get(value.data)
    if (!first) {
      shownAs.set(value.data, { ref, value, others: undefined })
      return value
    }
    const last = first.ref === ref ? first.value : first.others?.get(ref)
    if (last !== undefined && last.at === value.at && sameFlight(last, value)) return last
    if (first.ref === ref) first.value = value
    else (first.others ??= new Map()).set(ref, value)
    return value
  }

  /** Whether two values show the same calls, loads and timers in flight, each by its name and its keys in their order. */
  const sameFlight = (one: Value, other: Value): boolean =>
    (['pending', 'armed'] as const).every((under) => {
      const names = Object.keys(one[under])
      if (names.length !== Object.keys(other[under]).length) return false
      return names.every((name) => {
        const held: unknown = one[under][name]
        const also: unknown = other[under][name]
        if (typeof held !== 'object' || held === null || typeof also !== 'object' || also === null) return held === also
        const keys = Object.keys(held)
        const others = Object.keys(also)
        return keys.length === others.length && keys.every((key, at) => key === others[at])
      })
    })

  /**
   * Runs a step within what began it, where something did: once, whether `deliver` runs it, runs it twice, throws,
   * or never runs it at all. A step never throws, so what it gave is all there is to keep.
   */
  const within = <T>(begun: Delivered | undefined, run: () => T): T => {
    const deliver = ports.deliver
    if (begun === undefined || deliver === undefined) return run()
    let stepped: { readonly value: T } | undefined
    const once = (): T => (stepped ??= { value: run() }).value
    safe('deliver', () => deliver(begun.delivery, outsideHandler(once)))
    return once()
  }

  /** What waits for a step is let go: the step has left, was dropped, or will never be. */
  const released = (waiter: SendWaiter | undefined, outputs?: readonly Output[]): void => waiter?.resolve(outputs)

  // Each item was observed separately. Wait until the turn to assemble the batch, since a synchronous
  // frame can run from a trap while an earlier admission is still resolving its observations.
  const batchReady = (work: number, updates: unknown[]): void =>
    turn(() => take({ kind: 'progress', work, updates: Object.freeze(updates) }))

  /** Hands over what work reported since the last frame, each piece of work's as one input. */
  const flush = outsideHandler((): void => {
    framed = false
    for (const [work, updates] of Array.from(batches)) {
      // An earlier handler can land or drop another job in this frame.
      if (batches.get(work) !== updates) continue
      batches.delete(work)
      batchReady(work, updates)
    }
  })

  /** Work reported an update: an input now, or gathered for the next frame. What was told to end reports nothing. */
  const report = (work: number, update: unknown): void => {
    const by = live.get(work)
    if (!by || by.ended) return
    const frame = ports.frame
    if (frame === undefined) return send({ kind: 'progress', work, updates: [update] })
    const batch = batches.get(work) ?? []
    const index = batch.length
    batch.push(undefined)
    if (index === 0) batches.set(work, batch)
    admit(() =>
      handovers.observe((history) => {
        const read = history.observe(update, `progress[${index}]`, mirrors.direct)
        return (h) => {
          batch[index] = read(h)
        }
      }),
    )
    if (index > 0 || framed || batches.get(work) !== batch) return
    framed = true
    // A frame that could not be asked for is not coming, so what was gathered is handed over now
    if (safe('frame', () => (frame(flush), true)) === undefined && framed) flush()
  }

  /** What a piece of work gathered for a frame is handed over before anything that follows it. */
  const flushed = (work: number): void => {
    const batch = batches.get(work)
    batches.delete(work)
    if (batch !== undefined) batchReady(work, batch)
  }

  /**
   * The gate has closed. With no step, everything outside is given back: every signal is aborted, every timer and
   * view is taken back, what is held is released once its acquire has ended, and every ask nothing ended is ended.
   */
  const shut = (kind: string, why: string, told = why): void => {
    closed = kind
    availability.clear()
    failedAcquires.clear()
    closedWhy = told
    syncAsk = undefined
    clearSyncTimers()
    softTimeTripped = false
    softCountTripped = false
    stopping = false
    // What is aborted is no longer live as its listeners run. Each signal leaves the table as its work or acquire
    // lands, which it does whether or not the system has closed
    for (const borrower of live.values()) loans.end(borrower, 'HOLD_LEFT')
    live.clear()
    for (const holding of holdings.values()) revokeReports(holding)
    if (holdings.size > 0 || jobs.size > 0) {
      // All that is there has to end by one deadline, and what a stop or a drain waits for by that one's too
      const deadline = fromNow()
      for (const holding of holdings.values()) endHold(holding, deadline)
      for (const job of jobs.values()) due.give(job, deadline)
      for (const [request, { until, of }] of finishing) tighten(config, of ?? request, until)
    }
    for (const holding of holdings.values()) retire(holding)
    for (const signal of signals.values()) abort(signal)
    // Normal settlement releases its controller. Anything still here was
    // interrupted, possibly before final progress could even commit.
    for (const signal of landedWork.values()) abort(signal)
    landedWork.clear()
    for (const { report } of cleanups.values()) report()
    cleanups.clear()
    for (const id of resourceFailures.keys()) finishFailure(id)
    discarded.clear()
    progress.clear()
    pendingAborts.clear()
    // Giving one up takes it from the table, so the table is read before any is
    for (const work of Array.from(asking.keys())) abandon(work, { ok: false, failure: { kind, message: why } })
    for (const cancel of timers.values()) safe('timer', cancel)
    timers.clear()
    for (const stop of views.values()) safe('view', stop)
    views.clear()
    caused.clear()
    for (const [hold, holding] of holdings) {
      if (holding.operation) holding.operation.takeOver()
      else giveBack(hold, holding)
    }
    for (const job of Array.from(jobs.values())) if (!job.begun()) job.skip()
    for (const to of open.keys()) end(to, { ok: false, failure: { kind, message: why } })
    open.clear()
    for (const { settle } of finishing.values()) settle([])
    finishing.clear()
    // Each open ask was ended above, which let its delivery go; the work it began is let go here
    working.clear()
    batches.clear()
    for (const step of leaving.splice(0)) released(step.waiter)
    for (const waiter of Array.from(awaited.values())) released(waiter)
    awaited.clear()
    for (const taken of Array.from(starting.values())) safe('taken', () => taken(false))
    starting.clear()
    for (const closer of Array.from(closers)) safe('close', () => closer(told))
    closers.clear()
  }

  /**
   * Aborts a signal. What listens to it is the work's own, and aborting hands a listener's error to no caller: one
   * that throws is the program's uncaught error, as it is of any signal.
   */
  const abort = (controller: Aborts): void => {
    if (!controller.signal.aborted) controller.abort()
  }

  /** Gives up every ask a piece of work has made of a peer, each ended as `outcome`. */
  const abandon = (work: number, outcome: Outcome): void => {
    const asked = asking.get(work)
    asking.delete(work)
    for (const giveUp of asked ?? []) giveUp(outcome)
  }

  const ended = (message: string): Outcome => ({ ok: false, failure: { kind: 'abandoned', message } })

  const endedByWork = (): Outcome => ended('the work that asked has ended')

  /** Work asks a peer. The ask is the work's: it is given up when the work ends, is dropped, or the gate closes. */
  const far = (
    work: number,
    to: unknown,
    what: string,
    args: unknown,
    step: number,
    progress: ((updates: readonly unknown[]) => void) | undefined,
  ): Promise<Outcome> => {
    const peer = to === null || typeof to !== 'object' ? undefined : (to as { readonly peer?: unknown }).peer
    if (typeof peer !== 'string') {
      const error = new Error(`work ${work}: what it asked is neither a name, a peer nor a root`)
      detachError(error)
      throw error
    }
    return new Promise((resolve) => {
      if (closed !== undefined) {
        resolve({ ok: false, failure: { kind: closed, message: 'the system has stopped' } })
        return
      }
      if (!live.has(work)) return resolve(endedByWork())
      const asks = outside.ask
      if (asks === undefined) {
        resolve({ ok: false, failure: { kind: 'unavailable', message: `${peer} is a peer nothing asks` } })
        return
      }
      const asked = asking.get(work) ?? new Set()
      asking.set(work, asked)
      let left = false
      let over = false
      let gone: (() => void) | undefined
      // What ends it a second time finds it ended: it is no longer among what is asked, and is resolved already
      const end = outsideHandler((outcome: Outcome): void => {
        over = true
        asked.delete(giveUp)
        resolve(outcome)
      })
      // What the peer reports once the ask has ended is not heard, as its second answer is not
      const reported =
        progress === undefined
          ? undefined
          : outsideHandler((updates: readonly unknown[]): void => {
              if (!over) progress(updates)
            })
      const giveUp = (outcome: Outcome): void => {
        end(outcome)
        left = true
        if (gone !== undefined) safe('ask', gone)
      }
      asked.add(giveUp)
      const tie = Object.freeze({ system: name, step })
      const gave = safe('ask', () => ({ gone: asks(peer, what, args, end, tie, reported) }))
      if (gave === undefined) {
        end({ ok: false, failure: { kind: 'unavailable', message: `${peer} could not be asked` } })
        return
      }
      gone = gave.gone
      // It was given up while it was being asked, before there was a way to say so
      if (left) safe('ask', gone)
    })
  }

  const markGone = (input: Body): void => {
    // From here the name is of an ask that was given up, though the kernel is told only once it is this input's turn
    if (input.kind === 'asker-gone') {
      const asker = open.get(input.from)
      if (!asker || asker.going || asker.goneBy !== undefined) return
      open.set(input.from, { going: input })
      // Whoever said it, the ask under that name has ended for its asker
      asker.resolve?.({ ok: false, failure: { kind: 'gone', message: 'whoever asked has gone' } })
    }
  }

  const send = (input: Body, adapter?: Adapter): void => {
    markGone(input)
    if (closed !== undefined) return turn(() => take(input))
    // Reserve the position before any payload trap can submit something else.
    if (busy) {
      waiting.push(() => take(input))
      inspectingResult(() => handovers.body(input, adapter))
    } else {
      turn(() => {
        handovers.body(input, adapter)
        take(input)
      })
    }
  }

  // An injected scheduler or raw input can reenter even before the body exists. Reserve both
  // the FIFO position and the observation before reading a descriptor or formatting an error.
  const reserve = <T extends object>(
    read: (control: Control<T>) => Body | undefined,
    parent: T,
    deliver = take,
    accepted?: () => boolean,
  ): void =>
    admit(() => {
      let next: Body | undefined
      waiting.push(() => {
        if (next !== undefined) deliver(next)
      })
      handovers.observe((history) => {
        const control: Control<T> = { parent }
        next = read(control)
        if (!next || closed !== undefined) return
        const observed = observeBody(history, next, control.adapter, parent)
        // A nested duplicate is known only after its enclosing input has
        // returned. Never take it or let it advance the snapshot history.
        if (!accepted) return observed
        return (h) => {
          if (accepted()) observed?.(h)
          else next = undefined
        }
      })
    })

  // An option getter, just like a raw descriptor trap, can submit another
  // input before we know the first name. Reserve the input and its name
  // together. A failed read gives up only its own place.
  interface Admission {
    input: Body
    claim: () => boolean
  }
  const namedInput = (parent: object, read: () => Admission | undefined): void => {
    const outer = admissions.length === 0
    let accepted = false
    let request: Admission | undefined
    reserve(
      () => {
        admissions.push(() => {
          accepted = request?.claim() ?? false
        })
        try {
          request = read()
        } finally {
          if (outer) {
            for (const admitName of admissions) admitName()
            admissions.length = 0
          }
        }
        return outer && !accepted ? undefined : request?.input
      },
      parent,
      take,
      outer ? undefined : () => accepted,
    )
  }

  const nestedAsk = (input: Body, claim: () => boolean): void => namedInput(input, () => ({ input, claim }))

  const settle = (input: Body, asked = false): void => {
    if (input.kind === 'settled') {
      // A loss while committing final progress can queue shutdown behind
      // this turn. Leave its signal for shutdown, as for a held batch.
      if (closed === undefined && storeStopped()) return
      const outstanding = progress.get(input.work)
      if (outstanding) {
        outstanding.settlement = input
        // Retire all unanswered local asks in a single step. Only the kernel
        // knows which replies have already committed but are still held.
        // This can cost a store step even if all replies committed. Waiting
        // for settlement could let a postponed ask run after its owner left.
        if (asked) take({ kind: 'landed', work: input.work })
        return
      }
      if (!pendingAborts.has(input.work)) landedWork.delete(input.work)
    }
    take(input)
  }

  // Run behind the inputs the listener submitted. If one cancelled the work,
  // its abort must leave the gate before the kernel can run the done handler.
  const resumeSettlement = (work: number, after: 'progress' | 'abort'): void => {
    const outstanding = progress.get(work)
    if (!outstanding) return
    if (after === 'progress') outstanding.remaining--
    if (outstanding.remaining || pendingAborts.has(work)) return
    progress.delete(work)
    if (outstanding.settlement) settle(outstanding.settlement)
  }

  /** `told` is the work that the same step tells to end. */
  const act = (output: Output, step: number, told?: ReadonlySet<number>): void => {
    switch (output.kind) {
      case 'publish':
        for (const hear of subscribers) safe('subscriber', () => hear(output.changed))
        break
      case 'launch': {
        const controller = aborting()
        const signal = controller.signal
        const { work } = output
        const borrower: Borrower = { work, ref: output.ref, borrows: output.borrows }
        signals.set(work, controller)
        live.set(work, borrower)
        // A scheduler can begin it here and now, before the step comes to the end that it was told of too
        if (told?.has(work)) loans.end(borrower)
        let asked = 0
        const job = jobOf(output, borrower, signal, {
          may: () => closed === undefined && !due.passed(job),
          holdFailure: (report) => {
            if (closed !== undefined || discarded.get(work) === 'published') report()
            else cleanups.set(work, { report, asker: output.asked })
          },
          defect: (error) =>
            safe('defect', () =>
              outside.defect?.({
                message: `the work of ${output.ref} failed outside its outcome: ${safeReason(error)}`,
                ref: output.ref,
                error,
              }),
            ),
          progress: (update) => report(work, update),
          use: (name, callback) => loans.use(borrower, name, callback),
          // Asked with nothing, it asks with `{}`, as every form that leaves its arguments out does
          ask: (to, ask, ...given) => {
            const args = given.length > 0 ? given[0] : {}
            const progress = given[1]
            // A state an input started, asked so, is asked at its address, answered only if such a state runs there
            const target = typeof to === 'string' ? to : targetOf(to)
            if (target === undefined || (typeof target !== 'string' && 'peer' in target))
              return far(work, target ?? to, ask, args, step, progress)
            const root = typeof target === 'string' ? undefined : target.root
            const at = root ?? (target as string)
            return new Promise((resolve) => {
              if (closed !== undefined) {
                resolve({ ok: false, failure: { kind: closed, message: 'the system has stopped' } })
                return
              }
              if (!live.has(work)) return resolve(endedByWork())
              const input = {
                kind: 'ask' as const,
                to: at,
                name: ask,
                args,
                from: `work ${work} ask ${++asked}`,
                by: work,
                ...(root === undefined ? {} : { root: true as const }),
              }
              const claim = () => {
                while (open.has(input.from)) input.from = `work ${work} ask ${++asked}`
                open.set(input.from, progress === undefined ? { by: work, resolve } : { by: work, resolve, progress })
                return true
              }
              if (admissions.length) nestedAsk(input, claim)
              else {
                claim()
                send(input)
              }
            })
          },
          ended: endedByWork,
          tell,
          landed: (raw) =>
            land(() => {
              const { until } = job
              jobs.delete(work)
              due.over(job)
              // What it waits for is taken back at once, whatever its last progress has yet to wait for
              loans.end(borrower)
              admit(() => {
                // Put progress ahead of the outcome. Retire asks before a
                // final batch can leave a state postponing one of them.
                // Admission holds all callbacks until capture finishes.
                const retiring = asked > 0 && batches.has(work)
                if (retiring) waiting.push(() => take({ kind: 'landed', work }))
                if (live.delete(work)) flushed(work)
                // Hide the signal immediately. A progress listener or a held
                // cancellation may still need it before the result is taken.
                signals.delete(work)
                landedWork.set(work, controller)
                reserve(
                  (control) => {
                    const how = landingOf(control)
                    return { kind: 'settled', work, outcome: how.ok ? how : failed(how.error, control) }
                  },
                  raw,
                  (input) => settle(input, asked > 0 && !retiring),
                )
                abandon(work, endedByWork())
                // What it borrows still is to end now too, by when it had to itself
                let deadline: Deadline | undefined
                for (const loan of borrower.active ?? []) {
                  if (!loan.overdue) due.give(loan, (deadline ??= until ?? fromNow()))
                  loan.abort()
                }
              })
            }),
        })
        jobs.set(work, job)
        landing += 1
        safe('calls', () => {
          try {
            // An injected scheduler can start or land a job later, even inside a handler.
            if (dispatch) dispatch('work', work, outsideHandler(job.value), outsideHandler(job.landed))
            else local(job.run, job.landed)
          } catch (error) {
            // A broken port can throw once it has landed the job. It lands once
            job.landed({ ok: false, error })
            throw error
          }
        })
        break
      }
      case 'acquire':
      case 'update': {
        const { hold, kind } = output
        const id = kind === 'acquire' ? hold : output.operation
        const holding: Holding | undefined =
          kind === 'acquire'
            ? {
                kind: 'hold',
                hold,
                owner: resourceOwner,
                release: output.release,
                fixed: output.fixed,
                simulation: {},
                retiring: aborting(),
                reports: listener(hold),
              }
            : holdings.get(hold)
        if (!holding || (kind === 'update' && !usable(holding))) {
          if (kind === 'update') missingHandle(hold, output.operation)
          break
        }
        const controller = aborting()
        const signal = controller.signal
        signals.set(id, controller)
        if (kind === 'acquire') holdings.set(hold, holding)
        else holding.update = listener(hold, id)
        landing++
        const invocation = new Invocation(resourceOwner, hold, id, output.causes)
        holding.operation = resourceCall(
          kind,
          invocation,
          dispatch,
          holding.simulation,
          () => {
            const { input } = output
            if (output.kind === 'update') {
              const { fn } = output
              return fn(
                usable(holding)!.value,
                input,
                entryPoints<HoldScope>({ signal, report: holding.update!.report }),
              )
            }
            const { fn } = output
            const scope = entryPoints<AcquireScope>({
              signal,
              retiring: holding.retiring.signal,
              report: holding.reports.report,
            })
            const setup = acquireEntry(fn)
            return setup ? setup(input, scope, invocation) : fn(input, scope)
          },
          () => closed !== undefined,
          () => {
            revokeReports(holding)
            abort(controller)
            retire(holding)
          },
          (result, unobserved) => {
            // Revoke before even a getter on the thrown value can call out.
            // A real rejection (including a failed unwind) ends the mutation.
            // An observation failure leaves it unsafe even to run release.
            if (kind === 'acquire' || unobserved) revokeReports(holding)
            if (kind === 'update' && unobserved) {
              holding.handle = 'abandoned'
              abort(controller)
              retire(holding)
            }
            const failure = resourceFailure(result)
            if (kind === 'acquire') abort(holding.retiring)
            return failure
          },
          (actual, confirmed, skipped) =>
            land(() => {
              // While its call is there still. Taking a timer back can call in, and a close gives back what has none
              if (!holding.leaving) due.over(holding)
              delete holding.operation
              signals.delete(id)
              if (kind === 'update') delete holding.update
              else if (actual.ok) holding.handle = { value: actual.value }
              else forget(holding)
              if (!actual.ok && uncertain(actual.failure))
                rememberFailure(
                  id,
                  `${kind} of hold ${hold} could not confirm cleanup: ${actual.failure.message}`,
                  hold,
                )
              if (closed !== undefined) return giveBack(hold, holding)
              if (!actual.ok && holding.fixed && !holding.retired) failedAcquires.set(hold, actual.failure)
              reserve(() => {
                const retire = !confirmed()
                // Given back at once, it was never there to be lent, and past the limit no step says so
                if (retire && actual.ok && holding.fixed && !holding.retired) failedAcquires.set(hold, UNCONFIRMED)
                const result = {
                  hold,
                  outcome: actual.ok ? { ok: true as const } : { ok: false as const, failure: actual.failure },
                  ...(retire && { retire: true as const }),
                  ...(skipped && { skipped: true as const }),
                }
                return kind === 'acquire'
                  ? { kind: 'acquired', ...result }
                  : { kind: 'updated', operation: id, ...result }
              }, actual)
            }),
          portFault(kind, hold),
          holding.update?.revoke,
        )
        holding.operation.start()
        break
      }
      case 'availability': {
        if (output.supersede !== undefined && output.supersede !== output.hold) {
          const controller = signals.get(output.supersede)
          const holding = holdings.get(output.hold)
          if (holding) holding.causes = output.causes
          if (controller) retireSignal(output.hold, controller, output.causes, output.supersede)
        }
        if (output.retiring) {
          const holding = holdings.get(output.hold)
          if (holding) retireHold(output.hold, holding, output.causes)
        }
        break
      }
      case 'release': {
        const holding = holdings.get(output.hold)
        if (holding?.handle) giveBack(output.hold, holding, output.causes)
        else missingHandle(output.hold)
        break
      }
      case 'abort': {
        const retiring = holdings.get(output.id)
        if (retiring) retireHold(output.id, retiring, output.causes)
        const signal = signals.get(output.id) ?? landedWork.get(output.id)
        landedWork.delete(output.id)
        pendingAborts.delete(output.id)
        batches.delete(output.id)
        const borrower = jobs.get(output.id)?.borrower
        if (signal !== undefined) {
          if (retiring) retireSignal(output.id, signal, output.causes)
          else abort(signal)
        }
        for (const loan of borrower?.active ?? []) loan.abort()
        if (progress.get(output.id)?.remaining === 0) waiting.push(() => resumeSettlement(output.id, 'abort'))
        break
      }
      case 'follow': {
        const follow = output.follow
        // Rows a view hands as it is followed are rows of it too
        views.set(follow, () => {})
        const stop = safe('view', () =>
          outside.view?.(
            output.feature,
            output.view,
            output.args,
            outsideHandler((rows) => {
              if (views.has(follow)) send({ kind: 'view', follow, rows })
            }),
          ),
        )
        // What those rows do is a later step, so the view is still followed here
        views.set(follow, stop ?? (() => {}))
        break
      }
      case 'unfollow': {
        const stop = views.get(output.follow)
        views.delete(output.follow)
        if (stop !== undefined) safe('view', stop)
        break
      }
      case 'timer': {
        const timer = output.timer
        // A clock can fire a zero timer before returning its cancellation.
        // Retire it on arrival even when its input has to wait in the queue.
        let fired = false
        const cancel = clock.after(output.after, () =>
          turn(
            () => take({ kind: 'expired', timer }),
            () => {
              fired = true
              timers.delete(timer)
            },
          ),
        )
        if (!fired) timers.set(timer, cancel)
        break
      }
      case 'untimer': {
        const cancel = timers.get(output.timer)
        timers.delete(output.timer)
        if (cancel !== undefined) safe('timer', cancel)
        break
      }
      case 'send':
        safe('peer', () => outside.peer?.(output.peer, output.event, Object.freeze({ system: name, step })))
        break
      case 'answer':
        end(output.to, output.outcome)
        break
      case 'progress':
        safe('progress', () => open.get(output.to)?.progress?.(output.updates))
        break
      case 'defect':
        safe('defect', () =>
          outside.defect?.({
            message: output.message,
            ...(output.ref === undefined ? {} : { ref: output.ref }),
            ...(output.error === undefined ? {} : { error: output.error }),
          }),
        )
        break
      case 'trace':
        safe('trace', () => outside.trace?.(output.about, output.line))
        break
      case 'stopped':
        if (finished(output)) {
          stopping = false
          // A restart can already be waiting behind the stop's queued confirmation.
          // The shared stop timer can belong to an earlier, now confirmed target.
          stopWaitingSince = undefined
          softTimeTripped = false
          clearSyncTimers()
          if (syncAsk !== undefined && syncAsk.target > received && !storeEnding && closed === undefined) {
            armSyncTimer(syncAsk)
          }
        }
        break
      case 'drained':
        finished(output)
        break
      case 'ended':
        break
      case 'log':
        break
    }
  }

  const loss = 'the system halted: its store lost what it was built on'
  const lossReason = (input: GateInput): string => (input.kind === 'lost' ? `${loss} (${input.why})` : loss)
  const halt = (why: string): void => shut('lost', why, `lost: ${why}`)

  // False if a queued loss must decide the rest of this flush, including shutdown.
  const into = (input: GateInput): boolean => {
    const before = gate
    const lossAtStart = deepestLoss
    const { gate: next, outputs } = kernel.gate.step(before, input)
    gate = next
    if (input.kind === 'durable') {
      durable = Math.max(durable, input.upTo)
      if (syncAsk !== undefined && durable >= syncAsk.target) syncAsk = undefined
      if (syncAsk === undefined) {
        // Keep the original timer across contiguous waits on clocks that can jump. When the gate
        // drains, pause the budget so a slow release alone never times out a stop.
        if (!stopping || softTimeTripped || clock.elapsed !== undefined || kernel.gate.idle(gate)) {
          pauseSyncTimer()
        }
        softTimeTripped = false
      }
    }
    // Track requested receipts only for the duration of one gate flush. Subscriber
    // inputs run in later turns, even if their promises settle together.
    let receipts: BatchReceipt[] | undefined
    let published = 0
    let complete = true
    for (const output of outputs) {
      // The gate computed the whole batch before we called the clock or any peer.
      // Finish each step we start, but recheck before showing the next.
      if (output.kind === 'go' && leaving[0]!.through > deepestLoss) {
        complete = false
        break
      }
      switch (output.kind) {
        case 'go': {
          shown = output.config
          // Shift the step off `leaving` before notifying subscribers so `leaving.length` reflects still-held steps
          const leftStep = leaving.shift()
          published++
          if (!atHeldBound(syncBounds.softHeld)) softCountTripped = false
          // Stage only this step. An earlier effect in the batch, including
          // the log hook, must already see every revocation and published target.
          let step: StepLog | undefined
          let decided: Set<number> | undefined
          // What this step tells to end has one deadline, that of whoever asked for it where somebody did
          const asker = leftStep?.request === undefined ? undefined : finishing.get(leftStep.request)?.until
          let shared = asker
          const deadline = (): Deadline => (shared ??= fromNow())
          // A clock is the program's, and can call in: it is asked nothing until all that this step takes back has been
          const timed: (() => void)[] = []
          const timedHold = (holding: Holding): void => {
            timed.push(() => endHold(holding, deadline()))
          }
          // What the step tells to end is told so before anybody is called, as a clock, a log or a peer whose ask is
          // given up. Each of those can call in, and work that has kept its scope could go on by it. What was dropped
          // asks nothing more. Work told to end as its asker left keeps what it asked while a `done` waits for it
          let told: Set<number> | undefined
          for (const id of leftStep?.discarded ?? []) {
            live.delete(id)
            timed.push(() => {
              const by = deadline()
              const job = jobs.get(id)
              if (job) due.give(job, by)
            })
          }
          for (const item of output.outputs) {
            if (item.kind === 'log') step = item.step
            else if (item.kind === 'abort' || item.kind === 'release') {
              const id = item.kind === 'abort' ? item.id : item.hold
              // Cancelled in the same step as its hold is left, work is told that it was cancelled. What is not there
              // may be launched by this step yet
              const borrower = jobs.get(id)?.borrower
              if (borrower) loans.end(borrower)
              else if (item.kind === 'abort') (told ??= new Set()).add(id)
              const holding = holdings.get(id)
              revokeReports(holding)
              if (holding) {
                holding.retired = true
                timedHold(holding)
              }
              if (item.kind === 'release' && item.after !== undefined) follow(id, item.after)
              if (item.kind === 'abort') holding?.operation?.skip()
              // Only one that never changes ends at its first selection with nothing else said
              // One that its own landing gives back has failed, and its state may be there still
              if (id !== leftStep?.acquired) failedAcquires.delete(id)
              if (availability.get(id)?.revision === 1) availability.delete(id)
            } else if (item.kind === 'availability') {
              ;(decided ??= new Set()).add(item.slot)
              if (item.status === 'left') availability.delete(item.slot)
              else availability.set(item.slot, Object.freeze({ ...item }))
              const holding = holdings.get(item.hold)
              if (item.after !== undefined) follow(item.hold, item.after)
              if (item.retiring) {
                revokeReports(holding)
                if (holding) timedHold(holding)
              }
              const id = item.supersede
              if (id === undefined) continue
              // A running acquire can be kept and updated. A superseded
              // update loses report authority immediately, before abort.
              if (id !== item.hold) holding?.update?.revoke()
              const call = holding?.operation
              if (call?.id !== id) continue
              if (id !== item.hold) {
                timed.push(() => {
                  // One that was not begun has been skipped by now
                  const by = deadline()
                  if (holding!.operation === call) due.give(holding!, by)
                })
              }
              call.skip()
            }
          }
          exited = undefined
          for (const give of timed) give()
          if (asker) tighten(output.config, leftStep!.request!, asker)
          const acquired = leftStep?.acquired
          const failure = acquired === undefined ? undefined : failedAcquires.get(acquired)
          if (acquired !== undefined && failure) {
            failedAcquires.delete(acquired)
            // A step that says anything of it, as that its state was left, has said all there is
            if (!decided?.has(acquired)) {
              const slot = { slot: acquired, hold: acquired, revision: 1, status: 'failed' } as const
              const said = { kind: 'availability', ...slot, failure: { phase: 'acquire', cause: failure } } as const
              availability.set(acquired, Object.freeze(said))
              ;(decided ??= new Set()).add(acquired)
            }
          }
          for (const slot of decided ?? []) loans.review(slot)
          if (step !== undefined) {
            const tie = caused.get(step.number)
            caused.delete(step.number)
            safe('log', () => outside.log?.(step, tie))
          }
          const pending = leftStep?.unhandled
          const fallback = pending === undefined ? undefined : cleanups.get(pending)
          for (const id of leftStep?.discarded ?? []) abandon(id, ended('the work that asked was dropped'))
          for (const one of output.outputs) {
            watch.leaves?.(one, output.commit)
            if (fallback && one.kind === 'answer' && one.to === fallback.asker) {
              const asker = open.get(one.to)
              if (asker?.going || asker?.goneBy !== undefined) fallback.report()
            }
            act(one, step?.number ?? 0, told)
          }
          if (pending !== undefined) cleanups.delete(pending)
          if (leftStep?.resource) finishFailure(leftStep.resource.id, leftStep.resource.reported)
          if (leftStep?.discarded) {
            for (const id of leftStep.discarded) {
              if (discarded.has(id)) discarded.set(id, 'published')
              cleanups.get(id)?.report()
              cleanups.delete(id)
            }
          }
          const work = leftStep?.progress
          if (work !== undefined) waiting.push(() => resumeSettlement(work, 'progress'))
          const receipt = leftStep?.waiter?.receipt
          if (receipt && outputs.length > 1) {
            receipts ??= []
            receipts.push(receipt)
          }
          // The gate lets steps go and drops them in the order they were given to it
          released(leftStep?.waiter, output.outputs)
          break
        }
        case 'dropped':
          // A step is dropped only as the gate closes, and the host shuts as it does, letting go what waits for it
          watch.dropped?.(output.commit, output.why)
          for (const answer of output.answers) end(answer.to, answer.outcome)
          break
        case 'defect':
          // The gate reports a deeper loss even after shutdown, without a second halt.
          if (closed !== undefined && input.kind === 'lost') {
            closed = 'lost'
            closedWhy = `lost: ${lossReason(input)}`
          }
          safe('defect', () => outside.defect?.({ message: output.message }))
          break
        case 'halt':
          if (closed === undefined) halt(lossReason(input))
          break
      }
      // A loss reported by a peer supersedes an ordinary close, even if
      // the next output is a drop or this was the very last step.
      if (output.kind === 'go' && input.kind === 'stop' && deepestLoss < lossAtStart) {
        complete = false
        break
      }
    }
    if (!complete) {
      // Replay only the prefix that left, preserving the original confirmation.
      // No callbacks run in this replay. The queued loss decides the rest.
      const upTo = input.kind === 'durable' ? input.upTo : input.kind === 'committed' ? undefined : input.durable
      gate =
        upTo === undefined
          ? before
          : kernel.gate.step(before, { kind: 'durable', upTo, interruptedAfter: published }).gate
    }
    if (receipts) {
      for (const { ref, delivery } of receipts) delivery.batchEnd = same(ref, kernel.read(shown, ref))
    }
    // What was held up to here has left, and with it any answer to an ask given up by then
    if (input.kind === 'durable') {
      for (const [to, asker] of open) if (asker.goneBy !== undefined && asker.goneBy <= durable) open.delete(to)
    }
    watch.after?.()
    return complete
  }

  const failCommit = (
    kind: 'aborted' | 'unknown',
    why: unknown,
    input: Body | undefined,
    waiter: SendWaiter | undefined,
    taken: ((started: boolean) => void) | undefined,
  ): void => {
    const reason = safeReason(why)
    const told = `${kind}: ${reason}`
    const what = input === undefined ? 'store' : input.kind
    // The step was not taken, so what it was for is read from the configuration it was given
    const ref: unknown = input === undefined ? undefined : kernel.stateOf(config, input)
    if (taken !== undefined) safe('taken', () => taken(false))
    safe('defect', () =>
      outside.defect?.({
        message: `step ${what} commit ${kind}: ${reason}`,
        ...(typeof ref === 'string' ? { ref } : {}),
        error: why,
      }),
    )
    if (waiter !== undefined) waiter.reject(new CommitFailed(kind, why))
    stopAt(told)
  }

  const storeStopped = (): boolean => storeEnding === 'beforeNextStep' || storeEnding === 'loss'

  // A method lookup can itself report a loss. Check after the lookup and preserve the
  // receiver on every call to the store.
  const readCommit = (): number => {
    const committed = store.committed
    if (storeStopped()) return lastCommit
    const commit = committed.call(store)
    if (storeStopped()) return lastCommit
    if (!Number.isFinite(commit)) throw new Error('the store gave back a non-finite commit number')
    lastCommit = Math.max(lastCommit, commit)
    return commit
  }

  const exceeds = (value: number, commit: number): string =>
    `durable watermark ${value} exceeds the committed number ${commit}`

  const checkWatermark = (value: number, lost = false): void => {
    if (!Number.isFinite(value)) {
      throw new Error(`the store reported a non-finite durable watermark${lost ? ' on loss' : ''}`)
    }
    if (!lost && watermark) {
      const latest = readCommit()
      if (value > latest) throw new Error(exceeds(value, latest))
    }
  }

  // A loss is final even if the store is now unreadable. Only a prefix beyond the
  // commits we saw needs proof. Fence off steps before looking up committed(), and
  // fold any deeper report made during that single read into its verdict.
  let deepestLoss = Infinity
  let checkingLoss: { durable: number; why: unknown } | undefined
  let verificationFailure: string | undefined
  let reportedUnverifiedLoss = false
  const queueLoss = (durable: number, why: unknown): void => {
    if (durable >= deepestLoss) return
    const first = deepestLoss === Infinity
    deepestLoss = durable
    storeEnding = 'loss'
    if (checkingLoss) {
      checkingLoss.durable = durable
      checkingLoss.why = why
      return
    }

    const report = { durable, why }
    if (watermark && durable > lastCommit) {
      if (closed !== undefined) return
      if (first) {
        checkingLoss = report
        try {
          const committed = store.committed
          if (report.durable > lastCommit) {
            const latest = committed.call(store)
            if (!Number.isFinite(latest)) throw new Error('the store gave back a non-finite commit number')
            lastCommit = Math.max(lastCommit, latest)
          }
        } catch (error) {
          verificationFailure = safeReason(error)
        } finally {
          checkingLoss = undefined
        }
      }
      if (report.durable > lastCommit) {
        // The loss itself is known. Only previously confirmed steps may leave.
        // Drop the rest as unconfirmed while closing the system as lost.
        const checkedAt = lastCommit
        const detail = verificationFailure ?? exceeds(report.durable, checkedAt)
        turn(() => {
          // Each deeper loss may interrupt a flush and must have its own turn to
          // finish shutdown. Only one defect describes an unverifiable prefix,
          // even if a peer reports another loss while that prefix is leaving.
          if (deepestLoss < report.durable && deepestLoss > checkedAt) return
          const reason = `${safeReason(report.why)} (retained prefix unconfirmed: ${detail})`
          if (!reportedUnverifiedLoss) {
            reportedUnverifiedLoss = true
            safe('defect', () => outside.defect?.({ message: `store loss: ${reason}` }))
          }
          // A verifiable loss still reaches the gate independently.
          if (closed !== undefined || deepestLoss < report.durable) return
          if (into({ kind: 'stop', durable: received, why: reason })) {
            halt(`${loss} (${reason})`)
          }
        })
        return
      }
    }
    turn(() => {
      const reason = safeReason(report.why)
      // If this verdict would publish held steps, let the deepest queued loss
      // decide what can leave. Keep every breach of an already released prefix.
      const firstHeld = leaving[0]
      if (report.durable > deepestLoss && firstHeld && firstHeld.through <= report.durable) return
      into({ kind: 'lost', durable: report.durable, why: reason })
    })
  }

  // Validate at receipt. Publication and failures wait their turn, so a notification from
  // inside step() or sync() cannot re-enter the gate.
  // This can call committed() before the next turn, even from another system's handler.
  const reportWatermark = (input: Extract<GateInput, { kind: 'durable' | 'lost' }>): void => {
    if (input.kind === 'durable' && (closed !== undefined || storeEnding)) return
    try {
      if (input.kind === 'lost') checkWatermark(input.durable, true)
      else checkWatermark(input.upTo)
    } catch (error) {
      if (closed !== undefined || storeEnding) return
      // A bad report from outside a step waits behind inputs already queued. Inside a step
      // the store itself failed, and no later input can safely enter another transaction.
      storeEnding = inStep ? 'beforeNextStep' : 'inOrder'
      turn(() => {
        if (storeEnding !== 'loss') storeEnding = undefined
        if (closed === undefined) failCommit('unknown', error, undefined, undefined, undefined)
      })
      return
    }
    if (input.kind === 'lost') return queueLoss(input.durable, input.why)
    received = Math.max(received, input.upTo)
    turn(() => {
      // A loss received before publication supersedes a now-invalid confirmation.
      if (closed === undefined && input.upTo <= deepestLoss) into(input)
    })
  }

  // A handler may queue another one before reporting a loss. Refuse both a new unit and a
  // handler about to enter a unit that just failed. No output of this interrupted step escapes.
  const checkUnit = (): void => {
    if (storeStopped()) throw new Error('the store stopped during a step')
  }

  const take = (input: Body): void => {
    const from =
      ties.delete(input) && (input.kind === 'event' || input.kind === 'ask')
        ? (input.origin as Tie | undefined)
        : undefined
    let before: number | undefined
    let stepped: ReturnType<Kernel['step']> | undefined
    let ended: StepEnded | undefined
    if (closed === undefined) {
      // Leave receipts in place for shut() until the queued verdict publishes the confirmed prefix.
      if (storeStopped()) return
      // A synchronous scheduler can land reentrantly, before an ask
      // submitted by its job reaches the front of this queue.
      if (
        input.kind === 'ask' &&
        input.by !== undefined &&
        !live.has(input.by) &&
        open.get(input.from)?.by === input.by
      )
        return end(input.from, endedByWork())
      const begun =
        input.kind === 'ask'
          ? deliveries.get(input.from)
          : input.kind === 'settled'
            ? working.get(input.work)
            : undefined
      try {
        inStep = true
        before = readCommit()
        if (storeStopped()) return
        const step = store.step
        if (storeStopped()) return
        const gave = step.call(
          store,
          outsideHandler((unit) => {
            // Opening the transaction, wrapping delivery or reading the clock can all call out.
            if (storeStopped()) return
            stepped = within(begun, () => {
              if (storeStopped()) return undefined
              const at = clock.now()
              // Leave malformed envelopes intact for the kernel's descriptor-based diagnostic.
              const next = (input.kind === undefined ? input : { ...input, at }) as Input
              if (storeStopped()) return undefined
              const result = handovers.step(config, next, (run) => {
                checkUnit()
                return unit(
                  outsideHandler(() => {
                    checkUnit()
                    return run()
                  }),
                )
              })
              // A done handler heard the failure even if the store now loses or
              // aborts this step. A skipped unit logs the attempt but discards
              // the outcome. Keep its fallback, just as for work dropped earlier.
              if (
                input.kind === 'settled' &&
                cleanups.has(input.work) &&
                !discarded.has(input.work) &&
                !result.discarded?.includes(input.work) &&
                result.outputs.some((one) => one.kind === 'log')
              )
                cleanups.delete(input.work)
              return storeStopped() ? undefined : result
            })
          }),
        )
        ended = endedOf(gave)
      } catch (error) {
        ended = { kind: 'unknown', why: error }
      } finally {
        handovers.finish(stepped !== undefined && ended?.kind === 'committed' && Number.isFinite(ended.commit))
        inStep = false
      }
      if (stepped === undefined && ended?.kind === 'committed' && storeStopped()) return
    }
    const waiter = awaited.get(input)
    awaited.delete(input)
    const taken = starting.get(input)
    starting.delete(input)
    if (closed !== undefined) {
      if (taken !== undefined) safe('taken', () => taken(false))
      return released(waiter)
    }
    if (ended?.kind === 'lost') {
      const { durable, why } = ended
      try {
        checkWatermark(durable, true)
      } catch (error) {
        return failCommit('unknown', error, input, waiter, taken)
      }
      queueLoss(durable, why)
      if (taken !== undefined) safe('taken', () => taken(false))
      if (waiter !== undefined) waiter.reject(new CommitFailed('lost', why))
      return
    }
    if (ended?.kind === 'aborted' || ended?.kind === 'unknown') {
      return failCommit(ended.kind, ended.why, input, waiter, taken)
    }
    // It says it committed a step it never ran, or as no number
    if (ended === undefined || stepped === undefined || !Number.isFinite(ended.commit)) {
      return failCommit('unknown', new Error('the store did not commit the step cleanly'), input, waiter, taken)
    }
    if ((input.kind === 'stop' || input.kind === 'drain') && input.request !== undefined) {
      delete finishing.get(input.request)?.of
    }
    const commit = ended.commit
    lastCommit = Math.max(lastCommit, commit)
    // The work an answer launched is delivered as the ask it answers, whichever input began the step
    for (const output of stepped.outputs) {
      if (watermark && output.kind === 'abort') pendingAborts.add(output.id)
      if (output.kind !== 'launch' || output.asked === undefined) continue
      const ask = deliveries.get(output.asked)
      if (ask !== undefined) working.set(output.work, ask)
    }
    if (stepped.discarded) {
      for (const id of stepped.discarded) if (!discarded.has(id)) discarded.set(id, 'committed')
    }
    const logged = from && stepped.outputs.find((one) => one.kind === 'log')
    let unhandled: number | undefined
    if (input.kind === 'settled') {
      // With no done, the answer or unhandled-failure defect must leave before it counts.
      if (!forgetWork(input.work) && cleanups.has(input.work)) unhandled = input.work
    }
    // The answer to an ask that was given up may be held still, and the name is that ask's until it has left
    if (input.kind === 'asker-gone' && open.get(input.from)?.going === input) {
      deliveries.delete(input.from)
      // A read-only departure can observe a lower snapshot than the answer ahead of it.
      const goneBy = Math.max(through, commit)
      if (watermark && goneBy > durable) open.set(input.from, { goneBy })
      else open.delete(input.from)
    }
    watch.stepped?.({ input, outputs: stepped.outputs, commit, wrote: commit !== before })
    if (taken !== undefined && input.kind === 'start') {
      const changed = stepped.outputs.find((one) => one.kind === 'publish')
      const started = changed?.kind === 'publish' && changed.changed.includes(input.ref)
      safe('taken', () => taken(started))
    }
    let resource: LeavingStep['resource']
    if (
      resourceFailures.size &&
      (input.kind === 'released' || input.kind === 'acquired' || input.kind === 'updated' || input.kind === 'abandoned')
    ) {
      // Bind only the failure already present for this landing. Publishing a
      // successful acquire can itself start a release with the same number.
      const id = input.kind === 'abandoned' ? input.id : input.kind === 'updated' ? input.operation : input.hold
      if (resourceFailures.has(id)) resource = { id, reported: !!stepped.holdFailureReported }
    }
    const acquired = input.kind === 'acquired' && failedAcquires.has(input.hold) ? input.hold : undefined
    if (stepped.config === config && stepped.outputs.length === 0) {
      if (resource) finishFailure(resource.id)
      watch.after?.()
      return released(waiter)
    }
    config = stepped.config
    const published = stepped.outputs.find((one) => one.kind === 'publish')
    if (outside.runs !== undefined && published?.kind === 'publish') {
      const runs = published.changed.filter((ref) => kernel.read(config, ref) !== undefined)
      const stoppingRuns = runs.length === 0 ? undefined : safe('runs', () => outside.runs?.(runs))
      // Ahead of whatever is waiting, last first, so that they are taken in the order given
      for (const ref of [...(stoppingRuns ?? [])].reverse()) waiting.unshift(() => take({ kind: 'stop', ref }))
    }
    if (from !== undefined && logged?.kind === 'log') caused.set(logged.step.number, from)
    // A lower read-only snapshot still waits behind all earlier writes in publication order.
    through = Math.max(commit, through)
    if (watermark && hasOutput(stepped.outputs)) lastOutputCommit = through
    // Any output can cause cancellation, even a log with no state change. Only
    // resume after the gate delivers the batch and queues its listeners' inputs.
    if (input.kind === 'progress' && stepped.outputs.length > 0) {
      const outstanding = progress.get(input.work)
      if (outstanding) outstanding.remaining++
      else progress.set(input.work, { remaining: 1 })
      leaving.push({ through, waiter, progress: input.work, discarded: stepped.discarded, unhandled })
    } else {
      const request = input.kind === 'stop' || input.kind === 'drain' ? input.request : undefined
      leaving.push({ through, waiter, discarded: stepped.discarded, unhandled, resource, acquired, request })
    }
    into({
      kind: 'committed',
      commit,
      config,
      outputs: stepped.outputs,
      ...(input.kind === 'ask' ? { asked: input.from } : {}),
    })
    if (watermark && closed === undefined && leaving.length > 0) {
      if (atHeldBound(syncBounds.softHeld)) maybeAskSync(true)
      if (closed !== undefined || storeEnding) return
      if (atHeldBound(syncBounds.hardHeld)) {
        const msg = `sync hard held-steps bound (${syncBounds.hardHeld} held steps) reached. Check watcher delivery, implement Store.sync or raise sync.hardHeld.`
        stopBySync(msg, msg)
        return
      }
      if (atHeldBound(syncBounds.softHeld) && !softCountTripped) {
        softCountTripped = true
        safe('defect', () =>
          outside.defect?.({
            message: `sync soft held-steps bound (${syncBounds.softHeld} held steps) reached`,
          }),
        )
      }
      stepsInTurn += 1
      if (stepsInTurn >= syncBounds.turnSteps) {
        stepsInTurn = 0
        maybeAskSync(false)
      }
    }
  }

  // A store is durable up to what it holds when it is opened, and says so as that moves
  if (watermark) {
    try {
      const initial = store.durable()
      checkWatermark(initial)
      received = initial
      into({ kind: 'durable', upTo: initial })
    } catch (error) {
      failCommit('unknown', error, undefined, undefined, undefined)
    }
  }
  if (closed === undefined) {
    try {
      store.watch(
        entryPoints<StoreTold>({
          durable: (upTo) => reportWatermark({ kind: 'durable', upTo }),
          lost: (lostAt, why) => reportWatermark({ kind: 'lost', durable: lostAt, why }),
        }),
      )
    } catch (error) {
      failCommit('unknown', error, undefined, undefined, undefined)
    }
  }

  /** Sends an input and waits for what it asks to finish, which has nothing left to wait for once the gate is closed. */
  const waitFor = (
    input: { readonly kind: 'stop'; readonly ref?: string } | { readonly kind: 'drain'; readonly owner: string },
    until: Deadline,
  ): Promise<readonly string[]> =>
    new Promise((resolve) => {
      if (closed !== undefined) {
        resolve([])
        return
      }
      const request = ++lastRequest
      const all = input.kind === 'stop' && input.ref === undefined
      finishing.set(request, { settle: resolve, all, until, of: input })
      if (all) stopsOfAll++
      send({ ...input, request })
    })

  /** By when what a stop or a drain asked for now waits for has to end. A limit that is none throws before it stops any. */
  const asked = (options: StopOptions | undefined): Deadline => fromNow(limitOf(options, teardown.timeoutMs))

  return entryPoints<Host>({
    start: (ref, state, given, owner, taken) => {
      const input: Body = {
        kind: 'start',
        ref,
        state,
        ...(given === undefined ? {} : { given }),
        ...(owner === undefined ? {} : { owner }),
      }
      if (taken !== undefined) starting.set(input, taken)
      send(input)
    },
    stop: (ref, options) => {
      const until = asked(options)
      if (ref === undefined && closed === undefined && !stopping) {
        stopping = true
        stopRemaining = syncBounds.softMs
        stopWaitingSince = syncAsk === undefined ? undefined : reading()
      }
      const waited = waitFor({ kind: 'stop', ...(ref === undefined ? {} : { ref }) }, until)
      if (ref === undefined && closed === undefined && softTimeTripped) {
        turn(() => {
          if (closed === undefined && stopping && softTimeTripped) {
            stopOnSoftTimeout(`stop timed out waiting for sync past ${syncBounds.softMs} ms`)
          }
        })
      }
      return waited
    },
    drain: (owner, options) => waitFor({ kind: 'drain', owner }, asked(options)),
    send: (to, event, from, run, delivery, adapter) =>
      new Promise<void>((resolve, reject) => {
        // What another system's step caused carries that step as its origin, into the log of the step that takes it
        const input: Body = {
          kind: 'event',
          to,
          event,
          ...(from === undefined ? {} : { origin: from }),
          ...(run === undefined ? {} : { run }),
        }
        if (from !== undefined) ties.add(input)
        awaited.set(input, {
          ...(delivery && { receipt: { ref: to, delivery } }),
          resolve: (outputs) => {
            if (delivery) {
              delivery.published = {
                value: same(to, kernel.read(shown, to)),
                changed: outputs?.some((one) => one.kind === 'publish' && one.changed.includes(to)) ?? false,
              }
            }
            resolve()
          },
          reject,
        })
        send(input, adapter)
      }),
    ask: (to, ask, args, asker) => {
      const nested = admissions.length !== 0
      let duplicate: Error | undefined
      let unreadable: { error: unknown } | undefined
      let gone = (): void => {}
      const outcome = new Promise<Outcome>((resolve, reject) => {
        namedInput(resolve, () => {
          let requested: string | undefined
          try {
            requested = asker?.from
          } catch (error) {
            unreadable = { error }
            return
          }
          let from = requested ?? `ask ${++asks}`
          if (requested !== undefined && open.has(from)) {
            duplicate = new Error(
              open.get(from)?.goneBy === undefined && !open.get(from)?.going
                ? `${from} has an ask open, and a name is one open ask's`
                : `${from} gave up an ask whose answer may yet leave, and a name is that ask's until it cannot`,
            )
            return
          }
          const boundWhy = softBoundReason()
          if (closed !== undefined || boundWhy !== undefined) {
            const result = {
              ok: false as const,
              failure: {
                kind: closed ?? 'unavailable',
                message: closed !== undefined ? 'the system has stopped' : boundWhy!,
              },
            }
            if (!nested) {
              while (open.has(from)) from = `ask ${++asks}`
              open.set(from, { resolve })
              end(from, result)
            } else resolve(result)
            return
          }
          try {
            const { progress, caused, run, delivery } = asker ?? {}
            const entry = { resolve, ...(progress === undefined ? {} : { progress }) }
            const input = {
              kind: 'ask' as const,
              to,
              name: ask,
              args,
              from,
              ...(caused === undefined ? {} : { origin: caused }),
              ...(run === undefined ? {} : { run }),
            }
            if (caused !== undefined) ties.add(input)
            const claim = () => {
              if (requested === undefined) while (open.has(from)) from = `ask ${++asks}`
              if (open.has(from)) {
                resolve({ ok: false, failure: { kind: 'unavailable', message: from + ' has an ask open' } })
                return false
              }
              input.from = from
              open.set(from, entry)
              if (delivery !== undefined) deliveries.set(from, { delivery })
              return true
            }
            gone = () => {
              if (!admissions.length) {
                if (open.get(from) === entry) send({ kind: 'asker-gone', from })
                return
              }
              // The ask itself may still be awaiting admission.
              const departure = { kind: 'asker-gone' as const, from }
              nestedAsk(departure, () => {
                if (open.get(from) !== entry) return false
                departure.from = from
                markGone(departure)
                return true
              })
            }
            return { input, claim }
          } catch (error) {
            reject(error)
            return
          }
        })
      })
      if (unreadable) throw unreadable.error
      if (duplicate) throw duplicate
      return { outcome, gone: outsideHandler(() => gone()) }
    },
    input: (raw) => {
      if (closed !== undefined) return
      let duplicate: Error | undefined
      const nested = admissions.length !== 0
      namedInput(raw, () => {
        const input = envelope(kernel, raw, safeReason)
        // A token is the host's own way to tell whose a stop or a drain is, and nobody waits for one given here
        if (input.kind === 'stop' || input.kind === 'drain') delete (input as { request?: number }).request
        if (input.kind === 'reported') {
          safe('defect', () => outside.defect?.({ message: `only the adapter can report for hold ${input.hold}` }))
          return undefined
        }
        if (input.kind === 'acquired' || input.kind === 'updated' || input.kind === 'released') {
          safe('defect', () =>
            outside.defect?.({
              message: `only the host can acknowledge ${input.kind} for hold ${input.hold}`,
            }),
          )
          return undefined
        }
        if (input.kind === 'abandoned') {
          safe('defect', () => outside.defect?.({ message: `only the host can give up on ${input.id}` }))
          return undefined
        }
        const claim = () => {
          if (input.kind !== 'ask') {
            markGone(input)
            return true
          }
          if (!open.has(input.from)) {
            open.set(input.from, {})
            return true
          }
          const message = `${input.from} has an ask, and a name is one ask's until its answer can no longer leave`
          duplicate = new Error(message)
          if (nested) safe('defect', () => outside.defect?.({ message }))
          return false
        }
        return { input, claim }
      })
      if (duplicate) throw duplicate
    },
    read: (ref) => same(ref, kernel.read(shown, ref)),
    run: (ref) => kernel.run(shown, ref),
    snapshot: () => {
      const running = kernel.snapshot(shown)
      const listed: Record<string, Value> = Object.create(null)
      for (const ref of Object.keys(running).sort()) listed[ref] = same(ref, running[ref] as Value)
      return Object.freeze(listed)
    },
    ahead: (ref) => kernel.read(config, ref),
    subscribe: (changed) => {
      subscribers.add(changed)
      return () => void subscribers.delete(changed)
    },
    close: (why) =>
      turn(() => {
        if (closed !== undefined || storeEnding) return
        let upTo: number
        try {
          const read = store.durable
          if (storeEnding) return
          upTo = read.call(store)
          if (storeEnding) return
          checkWatermark(upTo)
          received = Math.max(received, upTo)
        } catch (error) {
          return failCommit('unknown', error, undefined, undefined, undefined)
        }
        stopAt(why, upTo)
      }),
    closed: () => closed !== undefined,
    onClose: (told) => {
      if (closed !== undefined) {
        safe('close', () => told(closedWhy))
        return () => {}
      }
      closers.add(told)
      return () => void closers.delete(told)
    },
    idle: () => kernel.idle(config) && kernel.gate.idle(gate),
    settled: () =>
      new Promise((resolve) => {
        rests.push(resolve)
        rest()
      }),
    availability: (slot) => availability.get(slot),
    signal: (id) => signals.get(id)?.signal,
    faults,
  })
})
