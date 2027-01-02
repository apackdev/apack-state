// The contract: what a definition is, what a kernel is given, and what it gives back. Every kernel, the reference
// first, is this interface and nothing else; the conformance suite sees a kernel only through it.
//
// A kernel is a function over plain values. `step` takes a configuration and one input and gives a new configuration
// and a list of outputs; it starts nothing, sends nothing and reads no clock. Whatever happens outside is an output
// for the runtime to do, and what that brings back is an input.
//
// This is the untyped door. The typed one, where a state's events, asks and data are checked, is built over it.

import { entryTables } from './definition.ts'
import { type Header, headerField, kindOf, remember } from './ownership.ts'

// ---- Values ----

export type Time = number
/**
 * An event: a plain object whose `type` is text, frozen through as any plain value is. An instance of a class is
 * no event, since a kernel reads nothing of one.
 */
export type AnyEvent = { readonly type: string }
/**
 * A state's fields. A kernel keeps only plain data with no cycle: null, undefined, booleans, numbers, text, plain
 * arrays, and plain objects (`Object.prototype` or `Object.create(null)`), read and frozen through every own key.
 * Any non-plain value (a class instance, `Map`, `Set`, `Date`, `RegExp`, bytes, `Error`, `Promise`, function), any
 * cycle, or any plain object that reads a field through a getter is refused naming the path: `define` throws for it,
 * a change or answer that holds it is refused with nothing kept, and an input that holds it is not taken, as a defect.
 */
export type Data = Readonly<Record<string, unknown>>

/**
 * What one call or load has in flight: whether it has, for a single call and a load with no `each`; the keys that
 * have, each `true`, for an `each`; and how many have, those waiting for a slot included, for a `many` call.
 */
export type Pending = boolean | number | Readonly<Record<string, true>>

/** Whether one timer is set, or, for one set for each key, the keys it is set for, each `true`. */
export type Armed = boolean | Readonly<Record<string, true>>

/**
 * What a reader sees of one running state: where it is, as a path from its root (`''` at the root), its data, and
 * what it has in flight. `pending` names every call and every load its definition declares, in any of its states,
 * and `armed` every timer; one whose state is not active has nothing in flight. The tables of names and of keys
 * have no prototype, so a name or a key is never read as something an object inherits. A table of keys lists them
 * in the order they were called, asked or set, a key called or set anew counting from then, by every kernel alike;
 * keys that are indices of an array come first, smallest first, as any table orders them.
 */
export interface Value {
  readonly at: string
  readonly data: Data
  readonly pending: Readonly<Record<string, Pending>>
  readonly armed: Readonly<Record<string, Armed>>
}

/** Marks a field of `data` that whoever enters the state, or starts it, must give. */
export const given: unique symbol = Symbol.for('@apackdev/state/given')

/**
 * What a handler returns to change its state: fields to set, a state to go to, or both. `at` is a path from the
 * root, `'outer.inner'`. Naming a state the path is in or under leaves it and enters it again. The root is left
 * only by a stop. `data` may set fields of any state on the path as it will be, and has to give every field a
 * state it enters marks `given`.
 */
export interface Next {
  readonly at?: string
  readonly data?: Data
}

// ---- What a handler is given ----

/** A peer of this system that is told and never answers. */
export interface Peer {
  readonly peer: string
}

/**
 * A state of this system an input started, by the address it runs at. Told or asked so, it is reached only where the
 * state that runs there is one an input started: one another started at the same address is not it, and what is
 * told it is a defect and what is asked of it `unavailable`.
 */
export interface Root {
  readonly root: string
}

/**
 * Whom a host's work asks that is no address, read once: a peer by its name, read first, or a `Root`, each text.
 * What is neither, a peer or a root that is no text among them, is nothing, and the ask is refused.
 */
export const targetOf = (to: unknown): Peer | Root | undefined => {
  if (to === null || typeof to !== 'object') return undefined
  const peer: unknown = (to as { readonly peer?: unknown }).peer
  if (peer !== undefined) return typeof peer === 'string' ? { peer } : undefined
  const root: unknown = (to as { readonly root?: unknown }).root
  return typeof root === 'string' ? { root } : undefined
}

/**
 * What a step's handler may do. Every member is dead once the handler has returned, before the change it returned
 * is made: nothing that change calls, an `initial`, an `args` or a `setup`, can use it.
 */
export interface StepScope {
  /** The running state's address. */
  readonly ref: string
  /** Its active path as the step found it. */
  readonly at: string
  /** The fields of this handler's state and of the states above it, frozen through. */
  readonly data: Data
  /** The running state as a reader sees it, all its fields with it, as the handler was given it: `read(ref)` then. */
  readonly snapshot: Value
  /** The time the step was given. */
  readonly now: Time
  /**
   * The running state, or one running under its address, as the step has it now, or `undefined` where nothing
   * runs there. What it reads is part of the configuration, so a step is still a function of that and its input.
   * Any other address is refused.
   */
  readonly read: (ref: string) => Value | undefined
  /** Sends this running state an event, handled later in this step. */
  readonly raise: (event: AnyEvent) => void
  /**
   * Tells a state of this system, by its address or as a `Root`, handled later in this step, or a peer, which is sent
   * it when the step leaves.
   */
  readonly tell: (to: string | Peer | Root, event: AnyEvent) => void
  /**
   * Sets a timer declared under `arms` on this state or one above it. `ms` is needed where it declares no `after`.
   * `key` names which of a timer declared for each key, and is given to no other.
   */
  readonly arm: (name: string, ms?: number, key?: string) => void
  /** Takes a timer back: for one declared for each key, the key named, or every key where none is. */
  readonly disarm: (name: string, key?: string) => void
  /**
   * Calls a call declared under `calls` on this state or one above it, once the handler has returned and its change
   * is made: its `args` is given `input` and the data as the change left it. `key` names which of an `each`, and is
   * given to no other. It is launched when the step leaves, and undone with a handler that fails.
   */
  readonly call: (name: string, input?: unknown, key?: string) => void
  /**
   * Takes back a call in flight, and drops one waiting for a slot, once the handler has returned, in the order it
   * was written among its calls. Its `done` never runs. For an `each` the key named, or every key where none is; for
   * a `many`, every one.
   */
  readonly cancel: (name: string, key?: string) => void
  /**
   * Hands the state that started this one an event, handled later in this step as one that state raised. A state
   * nothing started has nobody to hand it to, and it is ignored.
   */
  readonly report: (event: AnyEvent) => void
  /**
   * The address of a state declared under `starts` on this state or one above it, running or not: `<ref>/<name>`,
   * or `<ref>/<name>/<key>` with the key's `%` written `%25` and its `/` written `%2F`.
   */
  readonly child: (name: string, key?: string) => string
  /**
   * Launches a read declared under `loads` on this state or one above it again, once this step has handled
   * everything: what was in flight is aborted, and its `args` is asked again. With a key, that one alone.
   */
  readonly reload: (name: string, key?: string) => void
}

/**
 * What runs as a state is left: in the step that leaves it, innermost first, the states it started before it.
 * Each is a handler of its own, in a unit of its own inside the one of whatever left it: one that fails is a
 * defect and taken back alone, and never refuses the leaving. It may tell, raise, report, read and write rows,
 * and changes nothing of its state: what it returns is not looked at, and setting a timer, taking one back and
 * reloading are refused. Past the limit on steps none runs.
 */
export type Exit = (scope: StepScope) => void

/** The scope of a handler of something declared once for each key: `key` is the one it is for. */
export type KeyedScope = StepScope & { readonly key: string | undefined }

export type Handler = (event: AnyEvent, scope: StepScope) => Next | void

const REFUSAL: unique symbol = Symbol.for('@apackdev/state/refusal')
const ANSWERED: unique symbol = Symbol.for('@apackdev/state/answered')
const PREPARED: unique symbol = Symbol.for('@apackdev/state/prepared')
const FORWARDED: unique symbol = Symbol.for('@apackdev/state/forwarded')

// Only frozen helpers keep their meaning by construction. A refusal is an editable Error,
// so check its current prototype chain and own mark, even for one we created.
// State definitions and their helpers can come from different installed copies of the package.
const registry = (name: string): WeakSet<object> => {
  const key = Symbol.for('@apackdev/state/built/' + name)
  const shared = globalThis as Record<symbol, WeakSet<object>>
  return (shared[key] ??= new WeakSet())
}
const answers = registry('answered')
const preparations = registry('prepared')
function marked<T extends object>(set: WeakSet<object>, value: T): T {
  set.add(value)
  return Object.freeze(value)
}

/** An answer of no, with the kind the ask declares. Thrown, it takes the step back; kept, it does not. */
export class Refusal extends Error {
  readonly [REFUSAL] = true
  readonly kind: string
  readonly data: Data | undefined
  constructor(kind: string, message: string, data?: Data) {
    super(message)
    this.name = 'Refusal'
    this.kind = kind
    this.data = data
  }
}

// A wrapped refusal can inherit through a change already inspected by the
// door. Use its recorded links wherever the two prototype chains meet.
export function markedRefusal(
  result: Header,
  change?: Header,
  control?: object,
  fields?: WeakMap<object, Header>,
): Refusal | 'cycle' | undefined {
  let base = result.proto
  // Ordinary arrays need no record of inherited controls.
  if (base === Array.prototype && Object.getPrototypeOf(base) === Object.prototype) return
  // Links from an earlier direct call are observations, not a cycle on this walk.
  const seen = result.inherited && new Set<object>()
  while (base !== null && base !== Object.prototype) {
    // A tagged parent was already established to be a plain object.
    if (base === control) return
    if (base === Error.prototype) {
      if (headerField(result, REFUSAL)?.value === true) return result.source as Refusal
      return
    }
    if (base === result.source || (seen ?? result.inherited)?.has(base)) return 'cycle'
    seen?.add(base)
    const known: Header | undefined =
      result.inherited?.get(base) ??
      (base === change?.source ? change : change?.inherited?.get(base)) ??
      fields?.get(base)
    const link: Header = known ?? { source: base, proto: Object.getPrototypeOf(base), enumeration: undefined }
    // The wrapper or an ancestor may itself occur in refusal or change data.
    // Keep new links on this result, never on a reusable change.
    ;(result.inherited ??= new Map()).set(base, link)
    base = link.proto
  }
}

export const isRefusal = (value: unknown): value is Refusal => {
  if (typeof value !== 'object' || value === null) return false
  try {
    return markedRefusal({ source: value, proto: Object.getPrototypeOf(value), enumeration: undefined }) === value
  } catch {
    return false
  }
}

/** An answer with the change to make beside it. */
export interface Answered {
  readonly [ANSWERED]: true
  readonly answer: unknown
  readonly next: Next | undefined
}

/**
 * The answer and, beside it, a change. `answered(refuse(...), next)` is a refusal that keeps its step: the change,
 * the rows and what was said stand, and the answer is no.
 */
export const answered = (answer: unknown, next?: Next): Answered =>
  marked(answers, { [ANSWERED]: true as const, answer, next })

export const isAnswered = (value: unknown): value is Answered =>
  typeof value === 'object' && value !== null && answers.has(value)

/** What `prepare` hands its work, with the change to make beside it. */
export interface Prepared {
  readonly [PREPARED]: true
  readonly input: unknown
  readonly next: Next | undefined
}

/** What work is given and, beside it, a change made in the step the ask arrived in. */
export const prepared = (input: unknown, next?: Next): Prepared =>
  marked(preparations, { [PREPARED]: true as const, input, next })

export const isPrepared = (value: unknown): value is Prepared =>
  typeof value === 'object' && value !== null && preparations.has(value)

// Preserve an immediate back edge in the public copy itself. A caller may
// replace it. A spread that keeps it must still fail without reopening the
// original helper or treating an unrelated payload as a continuation.
export function cyclicHelper(answer: boolean, next?: Next): Answered | Prepared {
  if (answer) {
    const copy = { [ANSWERED]: true as const, answer: undefined as unknown, next }
    copy.answer = copy
    return marked(answers, copy)
  }
  const copy = { [PREPARED]: true as const, input: undefined as unknown, next }
  copy.input = copy
  return marked(preparations, copy)
}

export interface AnswerScope extends StepScope {
  readonly refuse: (kind: string, message: string, data?: Data) => Refusal
  /**
   * What to return to answer with the answer of another: the same ask, by name and args, of a state of this
   * system or of a peer. Its answer is this one's, and so is a refusal, of the kind it was refused as. A `done` that
   * forwards once whoever asked has gone asks nobody.
   */
  readonly forward: (to: string | Peer | Root) => Forwarded
}

/**
 * An ask answered in the step it arrives in. What it returns is the answer; `answered(value, next)` answers and
 * changes; a thrown refusal answers no and takes the step back; `forward(to)` answers with the answer of another.
 */
export type Answerer = (args: unknown, scope: AnswerScope) => unknown

// ---- Work ----

/** What work may watch to learn it was dropped. The runtime gives an `AbortSignal`. */
export interface Signal {
  readonly aborted: boolean
}

export interface Signalled {
  readonly signal: Signal
}

/**
 * What work is given beside its input. It has nothing of its state: what it learns reaches the state as progress
 * and as the value it gives.
 */
export interface WorkScope extends Signalled {
  /**
   * Reports an update. An answer's goes to whoever asked; a state's own work's goes to the `progress` it declares.
   * After the work has settled or was dropped it does nothing.
   */
  readonly progress: (update: unknown) => void
  /**
   * Asks a state of this system, or a peer of it that answers. The ask is given up when this work ends or is
   * dropped. A peer nothing asks is `unavailable`, as a state nothing runs is. `progress` is handed what the
   * answering work reports, in the order it was reported, until the ask has ended. Asked with no `args` at all, it
   * asks with `{}`; what is given, `undefined` included, is handed on as it is.
   */
  readonly ask: (
    to: string | Peer | Root,
    name: string,
    args?: unknown,
    progress?: (updates: readonly unknown[]) => void,
  ) => PromiseLike<Outcome>
  /**
   * Reports what went wrong that no outcome of the work can carry, as a cleanup that failed as the work was dropped,
   * when nothing hears how dropped work ends. The host reports it as a defect of the state the work is of, whether or
   * not the work is still live.
   */
  readonly defect: (error: unknown) => void
  /**
   * Borrows what the state that declared this work, or one above it, holds under `name`: the instance of the very
   * selection the work's input was chosen with, waited for where it is not ready. `callback` is given the handle and
   * must finish with it before what it returns settles, which is what this gives. A release waits for it. A borrow
   * that cannot be granted rejects with a `BorrowError`, and the callback is never called.
   */
  readonly use: <T>(name: string, callback: Borrowing<T>) => PromiseLike<Awaited<T>>
}

/** What a borrow is given beside the handle. */
export interface BorrowScope {
  /** Aborted when the work that borrows is cancelled or lands, and when the instance retires. */
  readonly signal: Cancellation
}

export type Borrowing<T> = (held: unknown, scope: BorrowScope) => T

/**
 * Why a borrow was refused. `WORK_DROPPED`: the work was cancelled or has landed. `HOLD_UNKNOWN`: nothing the work can
 * see is held under that name, or it is a short hold's, which is private. `HOLD_LEFT`: the state that held it was left.
 * `HOLD_SUPERSEDED`: another selection was made since the work's input was. `HOLD_FAILED`: that selection failed.
 * `HOLD_BUSY`: it would have to wait while this work already borrows something, which could wait for itself.
 */
export type BorrowCode = 'WORK_DROPPED' | 'HOLD_UNKNOWN' | 'HOLD_LEFT' | 'HOLD_SUPERSEDED' | 'HOLD_FAILED' | 'HOLD_BUSY'

/** What a refused borrow rejects with. One that `HOLD_FAILED` says in what phase, and why. */
export interface BorrowError extends Error {
  readonly code: BorrowCode
  readonly phase?: HoldFailure['phase']
  /** The failure of that phase, with what was thrown as its `error`. */
  readonly cause?: WorkFailure
}

/** Work: a value in, a value out, a promise of one, or a throw. It is never called by a kernel. */
export type Work = (input: unknown, scope: WorkScope) => unknown

/** What a forwarded ask keeps in the configuration: plain data, with no functions. */
export interface ForwardTarget {
  readonly to: string | Peer | Root
  readonly ask: string
  readonly args: unknown
}

/** An answer forwarded to another state, root or peer: carries data (`{ to, ask, args }`), not functions. */
export interface Forwarded extends ForwardTarget {
  readonly [FORWARDED]: true
}

/** What `forward` gives: a kernel builds it with the ask it answers, `to` and `args` frozen already. */
export const forwarding = (to: string | Peer | Root, ask: string, args: unknown): Forwarded =>
  Object.freeze({ [FORWARDED]: true as const, to, ask, args })

export const isForwarded = (value: unknown): value is Forwarded =>
  typeof value === 'object' && value !== null && FORWARDED in value

/** The work a forward launches: it asks, reports what the other reports as its own, and gives the outcome. */
export const FORWARD_WORK: Work = (input, scope) => {
  const { to, ask, args } = input as ForwardTarget
  return scope.ask(to, ask, args, (updates) => {
    for (const update of updates) scope.progress(update)
  })
}

/** What a forward answers with: the value of the outcome, or a refusal of the kind it was refused as. */
export const forwardAnswer = (value: unknown): unknown => {
  const outcome = value as Outcome
  if (outcome.ok) return outcome.value
  const { kind, message, ...data } = outcome.failure
  return new Refusal(kind, message, data)
}

/** Each acquisition and update gets an operation signal and a way to report internal events. */
export interface HoldScope extends Signalled {
  /** Acquisition may report until retirement. An update may report only during its call.
   * Use the update's own report after await to preserve its cause on every platform. */
  readonly report: (event: AnyEvent) => void
}

/** A generation's abort signal, also usable without the DOM library. */
export interface Cancellation extends Signal {
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void
  removeEventListener(type: 'abort', listener: () => void): void
}

export interface AcquireScope extends HoldScope {
  /** Stops all users of the instance when it retires, even after acquisition has settled. */
  readonly retiring: Cancellation
}

export type Acquire = (input: unknown, scope: AcquireScope) => unknown
export type Update = (held: unknown, input: unknown, scope: HoldScope) => unknown

export interface WorkFailure {
  readonly kind: 'failed'
  readonly message: string
  readonly error?: unknown
}

export type WorkOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly failure: WorkFailure }

export type Settled = { readonly ok: true } | { readonly ok: false; readonly failure: WorkFailure }

/**
 * Why a selection cannot be served: its `args` failed (`select`), a call of the adapter did, or the system had taken
 * every step its limit allows before it was ready (`limit`).
 */
export interface HoldFailure {
  readonly phase: 'select' | 'acquire' | 'update' | 'release' | 'limit'
  readonly cause: WorkFailure
}

/**
 * An ask whose answer waits for work. `prepare` runs in the step the ask arrives in and returns what the work is
 * given (the ask's `args` where there is no `prepare`), `prepared(input, next)` to change as well, or `answered(...)`
 * to answer at once and launch nothing. `done`, where declared, runs in a step of its own once the work has settled,
 * for as long as the state that declares the answer is active, whether or not the asker is still there; without
 * `done`, the work's value is the answer and a work failure ends the ask `failed`.
 */
export interface TwoPhase {
  readonly prepare?: (args: unknown, scope: AnswerScope) => unknown
  readonly work: Work
  readonly done?: (
    outcome: WorkOutcome,
    scope: AnswerScope & { readonly args: unknown; readonly input: unknown },
  ) => unknown
}

/** Work a state declares for itself, launched when the state is entered and given what `args` makes of its data. */
export interface OwnWork {
  readonly args?: (data: Data) => unknown
  readonly work: Work
  /** Takes each update the work reports, in a step, in the order reported. */
  readonly progress?: (update: unknown, scope: StepScope) => Next | void
}

/**
 * A write of the state's own. Until its `done` has run, a change that would leave the state is refused; a stop gives
 * the write up and says so.
 */
export interface Write extends OwnWork {
  readonly done: (outcome: WorkOutcome, scope: StepScope) => Next | void
}

/** Standing work: dropped when its state is left. Without a `done`, work that fails is a defect. */
export interface Run extends OwnWork {
  readonly done?: (outcome: WorkOutcome, scope: StepScope) => Next | void
}

/**
 * Something a state holds outside the kernel. It is acquired after the step that enters the state, and released
 * when the state is left. What `acquire` gave stays with the runtime: the kernel is told only that it is held.
 * Changing holds reconfigure in place or wait for confirmed release before starting a replacement.
 */
export interface Hold {
  /** With dependencies, args reads these fields. Otherwise it reads the visible data once on entry. */
  readonly from?: readonly string[]
  /** Apply a new selection in place. Omit to replace only after confirmed release. */
  readonly update?: Update
  readonly args?: (data: Data) => unknown
  readonly acquire: Acquire
  readonly release: (held: unknown) => unknown
  readonly acquired?: (scope: StepScope) => Next | void
  /** Receives current acquisition and update failures, plus failed teardown while awaiting replacement. */
  readonly failed?: (failure: WorkFailure, scope: StepScope) => Next | void
  /** Work cannot borrow it. What the door makes of a short hold is private, since its handle is only its cleanup. */
  readonly private?: true
}

/**
 * What `starts`, `follows` and `loads` share: what a state asks for follows from its data. It is asked when the
 * state is entered, and again after a step that set a field named in `from` to another value. What it asked for
 * before and asks for still, under the same key with the same `args`, goes on as it is.
 */
export interface Declared {
  /** The fields what is asked for is read from. Without it, it is asked once, when the state is entered. */
  readonly from?: readonly string[]
  /** One for each key this gives. Without it, one. */
  readonly each?: (data: Data) => readonly string[]
  /**
   * What it is given. `null`, `undefined` or `false` asks for nothing under that key. Without it, it is given
   * nothing and is asked for.
   */
  readonly args?: (data: Data, key: string | undefined) => unknown
}

/**
 * A state this one starts. It runs at `<ref>/<name>`, or `<ref>/<name>/<key>` for each key, given what `args`
 * makes, for as long as this state is active and asks for it. It is stopped with the state that started it.
 */
export interface Starts extends Declared {
  readonly state: Def
}

/** A view of the store this state follows. `updated` takes its rows, in a step, each time the runtime has them. */
export interface Follows extends Declared {
  readonly feature: string
  readonly view: string
  readonly updated: (rows: unknown, scope: KeyedScope) => Next | void
}

/**
 * A standing read: work launched when it is asked for, and again when what it is given changes or a handler
 * reloads it. It is dropped when its state is left or stops asking for it.
 */
export interface Loads extends Declared {
  readonly work: Work
  readonly done: (outcome: WorkOutcome, scope: KeyedScope) => Next | void
  readonly progress?: (update: unknown, scope: KeyedScope) => Next | void
  /** For one with an `each`: how many keys may be read at once. The rest wait for a slot, in the order asked. */
  readonly concurrency?: number
  /**
   * Asks it again `ms` after each read settles, with what it was asked, for as long as it is asked for: a timer of
   * its own for each key, set as the read's `done` runs. `first: 'after'` waits `ms` before the first read too, as
   * the state is entered and as a key is added; a reload, or args that change, reads at once. At least 1.
   */
  readonly every?: number | Poll
}

/** How often a load is asked again, and whether it waits before its first read. */
export interface Poll {
  readonly ms: number
  readonly first?: 'immediately' | 'after'
}

/**
 * A timer a handler sets by name. It belongs to the state that declares it, whichever handler on or under that
 * state set it: it is taken back when that state is left or entered again.
 */
export interface Arm {
  readonly after?: number
  /** What setting it does while it is set: start it again (the default), or nothing. */
  readonly whenArmed?: 'restart' | 'ignore'
  /** One timer for each key it is set for, each with its own `whenArmed`. Without it, one. */
  readonly each?: true
  /** Runs as a handler of the state that declares it, given the key it was set for. */
  readonly expired: (scope: KeyedScope) => Next | void
}

/** The scope of a call's handlers: the key it was called for, and the input it was called with. */
export type CallScope = KeyedScope & { readonly input: unknown }

/**
 * Work a handler calls by name, launched once the step that calls it leaves. A `single` call is one at a time, an
 * `each` one at a time for each key, and a `many` as many as are called. It belongs to the state that declares it:
 * leaving that state takes back what it has in flight and what waits, and its `done` never runs.
 */
export interface Call {
  readonly kind: 'single' | 'each' | 'many'
  /**
   * What calling a `single`, or an `each` under a key, does while one is in flight or waiting: nothing (the
   * default, traced), or take that one back and launch anew.
   */
  readonly whenPending?: 'ignore' | 'restart'
  /** For an `each` or a `many`: how many may run at once. The rest wait for a slot, in the order called. */
  readonly concurrency?: number
  /** A part of the step that calls it: what its work is given. Without it, the work is given `input`. */
  readonly args?: (input: unknown, data: Data, key: string | undefined) => unknown
  /**
   * `args` only unpacks `input`, as the door's does where its author wrote none. The call then borrows what was
   * selected when it was called, as one with no `args` does, and not what is once its `args` has run.
   */
  readonly bare?: true
  readonly work: Work
  /** Takes each update the work reports, in a step, in the order reported. */
  readonly progress?: (update: unknown, scope: CallScope) => Next | void
  /** Runs in a step of its own once the work has settled, while the state is active. Without it, a failure is a defect. */
  readonly done?: (outcome: WorkOutcome, scope: CallScope) => Next | void
}

// ---- A definition ----

/** One state, and the states inside it. Only its own enumerable keys are declarations. */
export interface Def {
  /** The state's fields and what each starts as. `given` marks one that must be given on entry. */
  readonly data?: Readonly<Record<string, unknown>>
  /** With `states`: the one entered when a move names this state and no further. */
  readonly initial?: string | ((data: Data) => string)
  readonly states?: Readonly<Record<string, Def>>
  /**
   * Runs when the state is entered, inside the move that enters it, once what it holds, writes and runs is begun and
   * before the states inside it are entered, its `initial` read from the fields as it left them. It may raise, tell,
   * arm and call, and may return a change: one of the fields alone is made at once, and a move once the move that
   * entered the state has entered everything, the outermost state's first, and not at all where a move made so before
   * it has left the state. Each such move counts against the step's budget as a handler run does; a move is not
   * halted partway, and one whose setups would move more times than the budget is refused.
   */
  readonly setup?: (scope: StepScope) => Next | void
  /** Runs when the state is left, in the step that leaves it, a stop included. */
  readonly exit?: Exit
  /** Events, by type. */
  readonly on?: Readonly<Record<string, Handler>>
  /** Events only this running state raises. One sent from outside is ignored. */
  readonly internal?: Readonly<Record<string, Handler>>
  /** Asks, by name. */
  readonly answers?: Readonly<Record<string, Answerer | TwoPhase>>
  /** Names of events and asks kept, unhandled, while this state is active. */
  readonly postpones?: readonly string[]
  /**
   * Timers, by name. A state declares no timer that a state above it declares, and states that share a name declare
   * it alike, each or not: a definition that does otherwise is not started. A timer is read under `armed`, apart from
   * calls and loads, so it may share a name with one.
   */
  readonly arms?: Readonly<Record<string, Arm>>
  /**
   * Work its handlers call, by name. Calls and loads are read under one `pending`: a state declares no call or load
   * whose name a state above it, or itself, declares for either, and states that share a name declare it alike.
   */
  readonly calls?: Readonly<Record<string, Call>>
  readonly holds?: Readonly<Record<string, Hold>>
  readonly write?: Write
  readonly run?: Run
  /** States this one starts, by name. */
  readonly starts?: Readonly<Record<string, Starts>>
  /** Views this one follows, by name. */
  readonly follows?: Readonly<Record<string, Follows>>
  /** Standing reads, by name. */
  readonly loads?: Readonly<Record<string, Loads>>
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

interface PlainFrame {
  readonly value: object
  readonly array: boolean
  readonly keys: readonly PropertyKey[]
  next: number
}

const pathOf = (open: readonly PlainFrame[]): string => {
  let out = ''
  for (let i = 0; i < open.length; i++) {
    const frame = open[i] as PlainFrame
    const key = frame.keys[frame.next - 1] as PropertyKey
    if (frame.array && typeof key === 'string' && /^\d+$/.test(key)) {
      out += `[${key}]`
    } else if (typeof key === 'string' && IDENT.test(key)) {
      out += out.length === 0 ? key : `.${key}`
    } else if (typeof key === 'symbol') {
      out += `[${String(key)}]`
    } else {
      out += `[${JSON.stringify(String(key))}]`
    }
  }
  return out
}

// A builder must validate a container before copying fields or positions would hide its prototype.
const containerKind = (value: object, what: string): 'array' | 'table' => {
  let proto: object | null
  try {
    proto = Object.getPrototypeOf(value)
    if (Array.isArray(value)) {
      if (proto === Array.prototype) return 'array'
    } else if (!ArrayBuffer.isView(value) && (proto === null || proto === Object.prototype)) return 'table'
  } catch {
    throw new TypeError(`${what} is not plain data (non-plain object)`)
  }
  throw new TypeError(`${what} is not plain data (${kindOf(value, proto)})`)
}

/** Leave arrays and scalars intact for the kernel to diagnose where a table belongs. */
export const builderTable = (value: unknown, what: string): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && containerKind(value, what) === 'table'

const errorText = (error: unknown): string => {
  try {
    if (error instanceof Error) {
      const m: unknown = error.message
      if (typeof m === 'string') return m
    }
  } catch {
    // Proxy prototype/message trap threw
  }
  try {
    return String(error)
  } catch {
    return '[unprintable]'
  }
}

const ownKeysOf = (value: object, where: string): PropertyKey[] => {
  try {
    return Reflect.ownKeys(value)
  } catch (error) {
    throw new TypeError(`${where} could not be read: ${errorText(error)}, so it is not plain data`)
  }
}

const descriptorOf = (value: object, key: PropertyKey, where: string): PropertyDescriptor | undefined => {
  try {
    return Object.getOwnPropertyDescriptor(value, key)
  } catch (error) {
    throw new TypeError(`${where} could not be read: ${errorText(error)}, so it is not plain data`)
  }
}

/** A hole can still supply a different name on every read after freezing. Require an own value at each index. */
const readNames = (array: object, what: string, copy?: string[]): void => {
  const length: unknown = descriptorOf(array, 'length', what)?.value
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0)
    throw new TypeError(`${what} must be a plain array`)
  for (let i = 0; i < length; i++) {
    const field = descriptorOf(array, i, what)
    if (!field) throw new TypeError(`${what} has no field at ${i}`)
    if (!('value' in field)) throw new TypeError(`${what} reads ${i} through a getter`)
    copy?.push(field.value)
  }
}

/** Copy a declaration's names before the door adds an each field. Leave non-lists for the kernel to refuse. */
export const copyNames = (value: unknown, what: string): readonly string[] | undefined => {
  if (typeof value !== 'object' || value === null || containerKind(value, what) !== 'array') return undefined
  const names: string[] = []
  readNames(value, what, names)
  return Object.freeze(names)
}

// Executable declarations can be recursive and contain functions. Detach all of their plain
// containers together so an extra route to a default can never freeze or retain its source.
// Only a state's own data enters a plain-data graph. A handler, answer or child
// can itself be named "data". Follow nested definitions through states and starts.
type Position = 'state' | 'states' | 'starts' | 'start' | 'declaration' | 'data'
function positionOf(parent: Position, key: PropertyKey): Position {
  if (parent === 'states' || (parent === 'start' && key === 'state')) return 'state'
  if (parent === 'starts') return 'start'
  if (parent === 'state' && (key === 'states' || key === 'starts' || key === 'data')) return key
  return 'declaration'
}

interface Declaration extends PlainFrame {
  readonly position: Position
  readonly copy: Record<PropertyKey, unknown>
  readonly fields?: (PropertyDescriptor | undefined)[]
  also?: Set<Position>
  finished?: boolean
  length?: number
}

// The typed door validates the completed declarations, then the wrapped definition.
// Both can use exactly the same detached defaults.
const detachedDefaults = new WeakSet<object>()

function detach<D extends Def>(def: D): D {
  const copies = new Map<object, object>()
  // A table may appear under a declaration before it appears as a default. Save its
  // descriptors until we know whether the hidden and symbol keys belong to data too.
  const declarations = new Map<object, Declaration>()
  const stack: Declaration[] = []
  const activeData = new Set<object>()
  // A bad value can inherit from an earlier default, a declaration, or an
  // open ancestor. Naming its type must not ask that source for a second read.
  function diagnosticField(source: object, key: string): PropertyDescriptor | undefined {
    const copy = copies.get(source)
    if (!copy) return Object.getOwnPropertyDescriptor(source, key)
    const frame = declarations.get(source) ?? stack.find((entry) => entry.value === source)
    if (!frame) return Object.getOwnPropertyDescriptor(copy, key)
    const index = frame.keys.indexOf(key)
    if (index < 0) return
    if (frame.fields && index < frame.fields.length) return frame.fields[index]
    return Object.getOwnPropertyDescriptor(index < frame.next ? copy : source, key)
  }
  function location(): string {
    const path = pathOf(stack)
    if (path === 'data') return "the definition's data"
    if (path.startsWith('data[')) return "the definition's data at " + path.slice(4)
    if (path.startsWith('data.')) return "the definition's data at " + path.slice(5)
    return path ? 'the definition at ' + path : 'the definition'
  }
  function visit(value: unknown, position: Position): unknown {
    const data = position === 'data'
    if (data && typeof value === 'function') throw new TypeError(location() + ' is not plain data (function)')
    // A built declaration may contain executable handlers. In a data position
    // validate it before proceeding to the next sibling, like any other value.
    if (typeof value !== 'object' || value === null || detachedDefaults.has(value)) return value
    if (defined(value)) {
      if (data) checkPlainData(value, location(), false, true)
      return value
    }
    if (data && activeData.has(value)) throw new TypeError(location() + ' holds itself, so it is not plain data')
    const prior = copies.get(value)
    if (prior) {
      const table = declarations.get(value)
      if (table && data) {
        if (!table.finished) throw new TypeError(location() + ' holds itself, so it is not plain data')
        declarations.delete(value)
        activeData.add(value)
        stack.push({ ...table, next: 0, position })
      } else if (
        table?.finished &&
        position !== 'declaration' &&
        table.position !== position &&
        !table.also?.has(position)
      ) {
        // An alias can precede its use as a state. Replay the saved fields once
        // per distinct position, without asking the source for a second read.
        table.also ??= new Set()
        table.also.add(position)
        stack.push({ ...table, next: 0, position })
      }
      return prior
    }
    let proto: object | null
    let array: boolean
    try {
      proto = Object.getPrototypeOf(value)
      array = Array.isArray(value)
    } catch {
      throw new TypeError(location() + ' is not plain data (non-plain object)')
    }
    if (ArrayBuffer.isView(value) || (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null))
      throw new TypeError(location() + ' is not plain data (' + kindOf(value, proto, diagnosticField) + ')')
    const copy = array ? [] : Object.create(proto)
    copies.set(value, copy)
    let keys: PropertyKey[]
    try {
      keys = Reflect.ownKeys(value)
    } catch (error) {
      throw new TypeError(location() + ' could not be read: ' + errorText(error) + ', so it is not plain data')
    }
    const frame: Declaration = {
      value,
      copy,
      array,
      keys,
      next: 0,
      position,
      ...(data ? {} : { fields: [] }),
    }
    if (data) activeData.add(value)
    else declarations.set(value, frame)
    stack.push(frame)
    return copy
  }
  const result = visit(def, 'state') as D
  while (stack.length) {
    const frame = stack[stack.length - 1]!
    if (frame.next === frame.keys.length) {
      stack.pop()
      if (frame.array) {
        if (frame.length === undefined) throw new TypeError(location() + ' has an invalid array length')
        if ((frame.copy['length'] as number) > frame.length)
          throw new TypeError(location() + ' has an array length that does not cover its own indices')
        frame.copy['length'] = frame.length
      }
      if (frame.position === 'data') {
        activeData.delete(frame.value)
        remember(frame.copy, frame.value)
        Object.freeze(frame.copy)
      } else frame.finished = true
      continue
    }
    const key = frame.keys[frame.next++]!
    let held: PropertyDescriptor | undefined
    if (frame.fields && frame.next <= frame.fields.length) held = frame.fields[frame.next - 1]
    else {
      try {
        held = Reflect.getOwnPropertyDescriptor(frame.value, key)
      } catch (error) {
        throw new TypeError(location() + ' could not be read: ' + errorText(error) + ', so it is not plain data')
      }
      frame.fields?.push(held)
    }
    if (!held) continue
    if (!('value' in held)) throw new TypeError(location() + ' reads ' + String(key) + ' through a getter')
    if (frame.array && key === 'length') {
      const length: unknown = held.value
      if (typeof length === 'number' && Object.is(length >>> 0, length) && !held.enumerable) frame.length = length
    } else if (frame.position === 'data' || frame.array) {
      // Materialize array indices now so the length check sees them, including
      // on a malformed declaration array the kernel will diagnose at startup.
      Object.defineProperty(frame.copy, key, {
        value: visit(held.value, frame.position === 'data' ? 'data' : positionOf(frame.position, key)),
        enumerable: !!held.enumerable,
      })
    } else if (held.enumerable && typeof key === 'string') visit(held.value, positionOf(frame.position, key))
  }
  for (const frame of declarations.values()) {
    if (frame.array) {
      remember(frame.copy, frame.value)
      Object.freeze(frame.copy)
      continue
    }
    for (const [i, key] of frame.keys.entries()) {
      const held = frame.fields![i]
      if (held?.enumerable && typeof key === 'string')
        Object.defineProperty(frame.copy, key, { value: copies.get(held.value) ?? held.value, enumerable: true })
    }
    remember(frame.copy, frame.value)
    Object.freeze(frame.copy)
  }
  return result
}

/** The detached graph is inert. Only the data positions forbid cycles and executable entries. */
const checkPlainData = (value: unknown, what: string, names = false, nested = false): void => {
  if (typeof value === 'function') throw new TypeError(what + ' is not plain data (function)')
  if (typeof value !== 'object' || value === null) return
  if (Array.isArray(value) && names) readNames(value, what)
  if (detachedDefaults.has(value)) return
  const where = () => {
    const path = pathOf(open)
    return what + (nested ? (path.startsWith('[') ? '' : '.') : ' at ') + path
  }
  const active = new Set<object>([value])
  const done = new Set<object>()
  const open: PlainFrame[] = [{ value, array: Array.isArray(value), keys: Reflect.ownKeys(value), next: 0 }]
  while (open.length) {
    const frame = open[open.length - 1]!
    if (frame.next === frame.keys.length) {
      active.delete(frame.value)
      done.add(frame.value)
      open.pop()
      continue
    }
    const child = (frame.value as Record<PropertyKey, unknown>)[frame.keys[frame.next++]!]
    if (typeof child === 'function') throw new TypeError(where() + ' is not plain data (function)')
    if (typeof child !== 'object' || child === null || done.has(child)) continue
    if (active.has(child)) throw new TypeError(where() + ' holds itself, so it is not plain data')
    active.add(child)
    open.push({ value: child, array: Array.isArray(child), keys: Reflect.ownKeys(child), next: 0 })
  }
  detachedDefaults.add(value)
}

const ownEntries = (value: object, what: string): [string, unknown][] => {
  const out: [string, unknown][] = []
  for (const key of ownKeysOf(value, what)) {
    if (typeof key !== 'string') continue
    const held = descriptorOf(value, key, what)
    if (held !== undefined && held.enumerable) out.push([key, held.value])
  }
  return out
}

const settleDef = (def: unknown, what: string, seen: Set<object>): void => {
  if (typeof def !== 'object' || def === null || seen.has(def)) return
  seen.add(def)
  const ownOf = (key: string, table: object = def, where = what): unknown => {
    const held = descriptorOf(table, key, where)
    return held !== undefined && held.enumerable ? held.value : undefined
  }
  checkPlainData(ownOf('data'), `${what}'s data`)
  checkPlainData(ownOf('postpones'), `${what}'s postpones`, true)
  for (const key of entryTables) {
    const entries = ownOf(key)
    if (typeof entries !== 'object' || entries === null) continue
    for (const [name, entry] of ownEntries(entries, `${what}'s ${key}`)) {
      const where = `${what}'s ${key} ${name}`
      if (typeof entry !== 'object' || entry === null) continue
      if (key === 'starts' || key === 'follows' || key === 'loads' || key === 'holds')
        checkPlainData(ownOf('from', entry, where), `${where} from`, true)
      if (key === 'loads') checkPlainData(ownOf('every', entry, where), `${where} every`)
      // A state it starts is a definition of its own, settled as this one is
      if (key === 'starts') settleDef(ownOf('state', entry, where), where, seen)
    }
  }
  const states = ownOf('states')
  if (typeof states !== 'object' || states === null) return
  for (const [name, state] of ownEntries(states, `${what}'s states`)) settleDef(state, `${what}.${name}`, seen)
}

const DEFINED: unique symbol = Symbol.for('@apackdev/state/defined')
/** Every definition `define` built, kept where every copy of this module finds it. */
const built = (): WeakSet<object> => {
  const shared = globalThis as { [DEFINED]?: WeakSet<object> }
  return (shared[DEFINED] ??= new WeakSet())
}

/** Settle the typed door's input without registering a half-built definition as startable. */
export const detached = <D extends Def>(def: D): D => {
  if (defined(def)) return def
  const copy = detach(def)
  settleDef(copy, 'the definition', new Set())
  return copy
}

/**
 * A definition as a value: frozen, with every plain object and array reached from it through its own keys. It
 * throws for a table that is not a plain object, for a field read through a getter, or for non-plain data or a
 * cycle in any state's `data`, and leaves a definition it throws for as it was. A kernel starts nothing that was
 * not built here, which `defined` tells.
 */
export const define = <D extends Def>(def: D): D => {
  const copy = detached(def)
  if (typeof copy === 'object' && copy !== null) built().add(copy)
  return copy
}

/** Whether `define` built this definition. */
export const defined = (def: unknown): boolean => typeof def === 'object' && def !== null && built().has(def)

/**
 * Whether a declaration's `args` is no function at all: left out, or written `undefined`, which are one thing here.
 * Every form that asks where a declaration has none asks with `{}`, and each tells that by this, so none of them can
 * read the key where another reads the value. What is anything else, a function or not, is the declaration's.
 */
export const noArgs = (args: unknown): args is undefined => args === undefined

// ---- What a kernel is given ----

/** Each is a whole number or `Infinity`: `budget` and `asks` at least 1, `keep` and `steps` at least 0. */
export interface Limits {
  /** How many handlers one step may run before it is halted. Each update of a batch of progress is one. */
  readonly budget: number
  /** How many events and asks may be kept under one parent. */
  readonly keep: number
  /** How many steps the system takes. Past it only a stop is taken. */
  readonly steps: number
  /** How deep asks made by work may nest inside this system. */
  readonly asks: number
}

export interface Setup {
  readonly limits?: Partial<Limits>
}

/** A failure an ask ends with: a refusal of the kind it declares, with its data, or one of the kernel's own. */
export interface AskFailure {
  readonly kind: string
  readonly message: string
  readonly [field: string]: unknown
}

export type Outcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly failure: AskFailure }

/**
 * One thing that happened, with the time it happened at. An ask names its asker by a token of the asker's own,
 * which is all the kernel knows of it and what its answer is addressed to.
 */
export type Input = {
  /** Time never goes back: a step's time is the latest any input gave. An `at` that is no finite number gives none. */
  readonly at: Time
} &
  /**
   * Starts a state at an address. `owner` is whoever it belongs to, which a drain names. The addresses under it,
   * `<ref>/...`, are for what it starts: no input starts a state under one an input started, or above one.
   */
  (
    | {
        readonly kind: 'start'
        readonly ref: string
        readonly state: Def
        readonly given?: Data
        readonly owner?: string
      }
    /**
     * Stops one state that an input started, with everything it started, or all of them. What was stopped before and is
     * still owed something is waited for as well: all of it by a stop of everything, and what ran at `ref` by a stop of
     * an address where nothing runs now. `request` is a token of whoever asks, which the `stopped` that finishes it
     * says again: stops can finish out of order. It is any number that is equal to itself, so not `NaN`.
     */
    | { readonly kind: 'stop'; readonly ref?: string; readonly request?: number }
    /**
     * Stops every state an owner's starts began, and takes no start for that owner until everything they launched
     * has settled and everything they held is released, which a `drained` output says. `request` is a token of whoever
     * asks, as a stop's is, which that output says again.
     */
    | { readonly kind: 'drain'; readonly owner: string; readonly request?: number }
    /** The rows of a view a `follow` named. */
    | { readonly kind: 'view'; readonly follow: number; readonly rows: unknown }
    /**
     * `origin` is where it came from, which the runtime gives, copied to what handles it in the log. It must be plain
     * data with no cycle and is frozen through with the input; a non-plain or cyclic `origin` is refused with the input.
     * `run`, where given, names the run of `to` that may take this event: if another run or nothing runs there, no
     * handler runs and an `ignored` trace says the run it named has ended.
     */
    | {
        readonly kind: 'event'
        readonly to: string
        readonly event: AnyEvent
        readonly origin?: unknown
        readonly run?: number
      }
    | {
        readonly kind: 'ask'
        readonly to: string
        /** Asked as a `Root`: only a state an input started that runs at `to` answers it. */
        readonly root?: true
        readonly name: string
        readonly args: unknown
        readonly from: string
        /**
         * The work that asks, where work does. When that work ends or is dropped, as that of an answer with no `done` is
         * once its asker has gone, the ask ends as `abandoned`.
         */
        readonly by?: number
        /** As an event's. */
        readonly origin?: unknown
        /** If given, answered only where the state running at `to` has this run; otherwise ends `unavailable`. */
        readonly run?: number
      }
    | { readonly kind: 'asker-gone'; readonly from: string }
    /** Work a `launch` named reported these updates, in this order. */
    | { readonly kind: 'progress'; readonly work: number; readonly updates: readonly unknown[] }
    /**
     * Optional before `settled` while final progress still awaits publication. Retire the work's asks
     * and refuse later asks from it. Its queued progress and eventual outcome can still be delivered.
     */
    | { readonly kind: 'landed'; readonly work: number }
    /** Work a `launch` named has ended. Also retires its asks if no separate `landed` was needed. */
    | { readonly kind: 'settled'; readonly work: number; readonly outcome: WorkOutcome }
    | { readonly kind: 'expired'; readonly timer: number }
    /** An acquire has ended. On skip or port failure, retire silently and return any actual handle. */
    | {
        readonly kind: 'acquired'
        readonly hold: number
        readonly outcome: Settled
        readonly retire?: true
        readonly skipped?: true
      }
    /** A skipped update did not touch the instance. A started one may have partially applied. */
    | {
        readonly kind: 'updated'
        readonly hold: number
        readonly operation: number
        readonly outcome: Settled
        readonly retire?: true
        readonly skipped?: true
      }
    /** What is being acquired, or is held, reported an event. */
    | {
        readonly kind: 'reported'
        readonly hold: number
        readonly event: AnyEvent
        /** An update's own report expires with its revision. */
        readonly operation?: number
        /** Slot IDs from the action that invoked this listener. Its own authority is unchanged. */
        readonly via?: readonly number[]
      }
    /** A release has ended. A host-diagnosed acknowledgement failure leaves handoff unconfirmed. */
    | { readonly kind: 'released'; readonly hold: number; readonly outcome: Settled; readonly unconfirmed?: true }
    /**
     * The host no longer waits for something that was told to end and has not: work that was dropped or that nobody has
     * a use for, a hold that is being given back, whether or not a call is under way for it, or the update named that
     * was superseded. It may be running still, so this is no evidence that it ended. Nothing more is owed for it, every
     * stop and drain it was owed to lists it in what was given up, a defect says `why`, and nothing is acquired in
     * place of the hold. What was not told to end is not given up on, and what comes back from it later is not taken.
     */
    | { readonly kind: 'abandoned'; readonly id: number; readonly operation?: number; readonly why: string }
  )

/** An input without its time. */
export type Untimed = Input extends infer I ? (I extends unknown ? Omit<I, 'at'> : never) : never

// ---- What a kernel gives back ----

export interface Handled {
  readonly ref: string
  readonly kind:
    | 'start'
    | 'stop'
    | 'event'
    | 'ask'
    | 'done'
    | 'progress'
    | 'expired'
    | 'acquired'
    | 'updated'
    | 'exit'
    | 'entered'
  /**
   * The event's type, the ask's name, or what was declared; an exit's state by its path, and for a move a `setup` gave,
   * made once the states were entered, that state by its path: never a payload.
   */
  readonly name: string
  readonly outcome: 'ok' | 'refused' | 'threw'
  /** Where an event a handler raised, told or reported is handled: the place in `handled` of that handler. */
  readonly cause?: number
  /** The `origin` of the input it handles, as given. */
  readonly origin?: unknown
  /** For what settled or reported, the step its work was launched in; for a timer, the step it was set in. */
  readonly since?: number
}

/** Something a step sent out of the system: never a payload. */
export interface Sent {
  readonly kind: 'send' | 'answer'
  /** The peer, or the asker's token. */
  readonly to: string
  /** What a send's event is. */
  readonly name?: string
  /** How an answer went: `ok`, or the kind of its failure. */
  readonly outcome?: string
}

export interface Changed {
  readonly fields: readonly string[]
  readonly moved: boolean
  /** Where the state is now, or `undefined` once it has stopped. */
  readonly at: string | undefined
  /** Whether what its calls and loads have in flight is other than it was before the step, its keys' order included. */
  readonly pending: boolean
  /** Whether the timers it has set are other than they were before the step, its keys' order included. */
  readonly armed: boolean
}

/** One step, with nothing a handler was given or gave. */
export interface StepLog {
  readonly number: number
  readonly now: Time
  /** The kind of input that began it. */
  readonly began: Input['kind']
  readonly status: 'committed' | 'halted'
  readonly handled: readonly Handled[]
  readonly changed: Readonly<Record<string, Changed>>
  /** How many outputs of each kind the step made. */
  readonly left: Readonly<Record<string, number>>
  /** What it sends to peers and answers, in the order of its outputs. */
  readonly sent: readonly Sent[]
}

declare const BORROWS: unique symbol
/** What work may borrow, as a value only the kernel that launched it reads. It keeps no configuration. */
export interface Borrows {
  readonly [BORROWS]: never
}

/**
 * The selection of a hold that work is bound to: that of its slot at `revision`, which no later one replaces. A
 * `revision` of 0 was selected and replaced within one step, so it is superseded wherever the slot is.
 */
export interface HoldBinding {
  readonly slot: number
  readonly revision: number
}

/** A lifecycle decision's immutable chain of changing slots. Omitted for independent actions. */
interface ResourceEffect {
  readonly causes?: readonly number[]
}

/** One thing for the runtime to do, once the step that made it may leave. They are in the order to do them. */
export type Output =
  /**
   * Readers and subscribers are shown the new configuration. `changed` names each state whose place, data or what
   * it has in flight is other than before. An input that ran no handler and changed only what is in flight, work
   * that settled with no `done` to run, makes this and no log.
   */
  | { readonly kind: 'publish'; readonly changed: readonly string[] }
  /**
   * Call `fn(input, { signal })`, and say how it ended as `settled`. The work of an answer names the ask it answers
   * by its asker's token, as `asked`, so a runtime can say whose a later step about it is. Other work names none.
   * `borrows` is what it may borrow, as it was when `input` was chosen: `binding` reads it. There is none where
   * neither its state nor one above it holds anything that is not private.
   */
  | {
      readonly kind: 'launch'
      readonly work: number
      readonly ref: string
      readonly fn: Work
      readonly input: unknown
      readonly asked?: string
      readonly borrows?: Borrows
    }
  /**
   * Call `fn(input, { signal, report })`, keep what it gives under `hold`, and say how it ended as `acquired`.
   * Each event it reports is a `reported` input. `release` is what gives it back: a `release` output names it
   * again, and it is here so that a runtime can give back what it holds when no step will ask it to.
   */
  | (ResourceEffect & {
      readonly kind: 'acquire'
      readonly hold: number
      readonly ref: string
      readonly fn: Acquire
      readonly input: unknown
      readonly release: (held: unknown) => unknown
      /**
       * Work can borrow it and it never changes. No step past the limit says that it failed, or that it was given back
       * since how it was acquired was not confirmed, so whoever acquires it has to.
       */
      readonly fixed?: true
    })
  /** Reconfigure the current generation. Its reports are tied to this operation. */
  | (ResourceEffect & {
      readonly kind: 'update'
      readonly hold: number
      readonly operation: number
      readonly fn: Update
      readonly input: unknown
    })
  /**
   * One final decision per changed slot, staged before callbacks of the publishing step. A `failed` one says why.
   * A hold that never changes is said only what its other outputs and its host do not say already. It is pending from
   * its `acquire`, and left by its `abort` or `release` if it had not failed. Past the limit on steps nothing is said
   * of an acquire that failed or was given back since it was not confirmed. Of a private one nothing is said, unless
   * its release has to wait for another's update.
   */
  | (ResourceEffect & {
      readonly kind: 'availability'
      readonly slot: number
      readonly hold: number
      readonly revision: number
      readonly status: 'pending' | 'ready' | 'failed' | 'left'
      readonly failure?: HoldFailure
      readonly supersede?: number
      /** As a state is left, what is given back just before this. Its own `release` may say it instead. */
      readonly after?: number
      readonly retiring?: true
    })
  /** Abort the signal of the work or the acquire with this id. It is still owed its `settled` or `acquired`. */
  | (ResourceEffect & { readonly kind: 'abort'; readonly id: number })
  /**
   * Call `fn` with what is kept under `hold`, and say how it ended as `released`. It is called once every borrow of it
   * has ended, and once the release of `after`, which was given back just before it as their state was left, was called.
   */
  | (ResourceEffect & {
      readonly kind: 'release'
      readonly hold: number
      readonly fn: (held: unknown) => unknown
      readonly after?: number
    })
  /** Follow a view of the store for the state at `ref`, and hand over its rows as `view` inputs. */
  | {
      readonly kind: 'follow'
      readonly follow: number
      readonly ref: string
      readonly feature: string
      readonly view: string
      readonly args: unknown
    }
  | { readonly kind: 'unfollow'; readonly follow: number }
  | { readonly kind: 'timer'; readonly timer: number; readonly after: number }
  | { readonly kind: 'untimer'; readonly timer: number }
  | { readonly kind: 'send'; readonly peer: string; readonly event: AnyEvent }
  | { readonly kind: 'answer'; readonly to: string; readonly outcome: Outcome }
  /** What the work of an ask reported, for whoever asked. */
  | { readonly kind: 'progress'; readonly to: string; readonly updates: readonly unknown[] }
  | {
      readonly kind: 'defect'
      readonly message: string
      readonly ref?: string
      readonly step?: number
      readonly error?: unknown
    }
  | { readonly kind: 'trace'; readonly about: 'ignored' | 'kept' | 'dropped' | 'gone'; readonly line: string }
  /**
   * A stop an input asked for has finished: every piece of work it dropped has settled and everything held is
   * released, or was `abandoned`. `gaveUp` lists the answers and writes that had not settled as it came to them, whether
   * or not their work had begun, and apart from those what nobody can say has ended or been given back: what was
   * abandoned, and what a release or a failed cleanup left uncertain.
   * `request` is the token that stop was asked with, where it had one.
   */
  | {
      readonly kind: 'stopped'
      readonly ref: string | undefined
      readonly gaveUp: readonly string[]
      readonly request?: number
    }
  /**
   * A state its starter stopped has given back everything it left: its work has settled and what it held is
   * released, or was `abandoned`. `gaveUp` is as a stop's. No input asked for it and nothing waits for it, and another
   * run may be at `ref` by now.
   */
  | { readonly kind: 'ended'; readonly ref: string; readonly gaveUp: readonly string[] }
  /**
   * A drain has finished: everything the owner's states launched has settled and everything held is released, or was
   * `abandoned`. `gaveUp` is as a stop's. `request` is the token that drain was asked with, where it had one.
   */
  | {
      readonly kind: 'drained'
      readonly owner: string
      readonly gaveUp: readonly string[]
      readonly request?: number
    }
  /** The step's log. An input that makes none took no step. */
  | { readonly kind: 'log'; readonly step: StepLog }

declare const CONFIG: unique symbol
/** All a kernel remembers, as a value only that kernel reads. A step never changes the one it was given. */
export interface Config {
  readonly [CONFIG]: never
}

export interface Stepped {
  /** Work whose outcome this step gave up. Aborting its signal alone need not give up its outcome. */
  readonly discarded?: readonly number[]
  /**
   * This landing entered its failed handler or emitted a defect for this hold's failure, or it was `abandoned` and
   * emitted the defect that says so.
   */
  readonly holdFailureReported?: true
  readonly config: Config
  readonly outputs: readonly Output[]
}

/**
 * The store's unit: runs `run` once, before it returns, and takes back the rows it wrote if it throws. A kernel runs
 * each handler in one, so a handler that fails leaves no row. Without a store it is `(run) => run()`. A kernel sees
 * for itself whether `run` threw, so a unit that takes back its rows and does not throw on leaves the handler as
 * failed as one that does; a unit that throws by itself, or returns without calling `run`, fails the handler too.
 * `run` runs the handler on its first call alone: a second call throws and fails the handler, and a call after the
 * unit has returned throws and runs nothing. A store that retries a transaction calls its unit afresh, from a new
 * step. Units nest: an exit runs in one inside the unit of the handler whose change left its state, and what the
 * outer takes back includes what the inner kept.
 */
export type Unit = <T>(run: () => T) => T

// ---- The gate ----

/** One thing the gate is told. */
export type GateInput =
  /**
   * A step committed. `commit` is its commit's number, or for a step that wrote nothing the number its snapshot was
   * read at. `config` is the configuration the step gave. `asked` is who made the ask the step took, where its input
   * was an ask.
   */
  | {
      readonly kind: 'committed'
      readonly commit: number
      readonly config: Config
      readonly outputs: readonly Output[]
      readonly asked?: string
    }
  /**
   * The store confirmed this commit. When a loss interrupted publication, replay the confirmation
   * with the number of steps that left since the previous interruption, then give the gate the
   * loss. A replay can advance that prefix without raising the watermark. Several steps can share
   * one commit, so the last commit published cannot identify the prefix by itself.
   */
  | { readonly kind: 'durable'; readonly upTo: number; readonly interruptedAfter?: number }
  /** The store kept the commits up to `durable` and lost every one after. */
  | { readonly kind: 'lost'; readonly durable: number; readonly why: string }
  /** The system is stopping, with the store durable up to `durable`. */
  | { readonly kind: 'stop'; readonly durable: number; readonly why: string }

export type GateOutput =
  /**
   * A step may leave: do what its outputs ask, in their order. `config` is the step's, and from here it is what a
   * reader is given: a reader never sees the configuration of a step that has not left.
   */
  | {
      readonly kind: 'go'
      readonly commit: number
      readonly config: Config
      readonly outputs: readonly Output[]
    }
  /**
   * A step will never leave. None of its outputs is done, and each of its askers, the one whose ask it took and
   * those it answered, is answered with why instead.
   */
  | {
      readonly kind: 'dropped'
      readonly commit: number
      readonly why: string
      readonly answers: readonly { readonly to: string; readonly outcome: Outcome }[]
    }
  | { readonly kind: 'defect'; readonly message: string }
  /**
   * Stop the system: its store lost what the configuration was built on. No step is taken to do it. The runtime
   * gives back what it has outside by itself: it aborts every signal, releases what it holds that no release that
   * left has given back, once each acquire has ended, and takes back every timer. It ends every ask it delivered
   * that nothing has ended, as `lost`: not an answer that left, not a dropped step, and not an `asker-gone` it gave
   * the kernel, which ends an ask with nothing sent. It does the same after it tells the gate `stop`, which no stop
   * of the kernel need come before, and those asks end as `unconfirmed`.
   */
  | { readonly kind: 'halt' }

declare const GATE: unique symbol
/** What the gate holds, as a value only that gate reads. A step never changes the one it was given. */
export interface GateConfig {
  readonly [GATE]: never
}

/**
 * Holds the outputs of steps that committed until the store is durable past them. A step leaves when the store is
 * durable up to its commit and every step committed before it has left. Once it has halted or stopped it holds
 * nothing: a step committed after is dropped as it arrives. A store that says it kept less than a step that
 * left on its word needed is a defect whenever it says so, a closed gate included, and halts a gate that has not
 * halted. A step that was dropped never left, so what the store says of it after the gate closed loses nothing.
 */
export interface Gate {
  /** `watermark` is whether the store says how far it is durable. Where it does not, a step leaves as it commits. */
  create(setup: { readonly watermark: boolean }): GateConfig
  step(gate: GateConfig, input: GateInput): { readonly gate: GateConfig; readonly outputs: readonly GateOutput[] }
  /** Whether it holds no step. */
  idle(gate: GateConfig): boolean
}

/** One thing that is owed, as a diagnostic names it. */
export interface Owed {
  readonly ref: string
  /** The state it is of: its address, and which of the states inside it. */
  readonly where: string
  readonly owner: string | undefined
  readonly what: string
  /**
   * Whether it was told to end: work was dropped, or nobody has a use for what it gives, or a hold or the update under
   * way for it was withdrawn. What was not cannot be `abandoned`.
   */
  readonly ending: boolean
  /**
   * Whether it is a hold whose state was left, and for which no `release` has been given out yet: one before it on its
   * exit is being updated still.
   */
  readonly queued: boolean
}

/** What a stop, of an address or of everything, or a drain is of. */
export type Covers = { readonly ref?: string | undefined } | { readonly owner: string }

export interface Kernel {
  readonly gate: Gate
  create(setup?: Setup): Config
  step(config: Config, input: Input, unit?: Unit): Stepped
  /** What a reader sees at an address, or `undefined` where nothing runs. */
  read(config: Config, ref: string): Value | undefined
  /** The run of what runs at an address, or `undefined` where nothing runs. */
  run(config: Config, ref: string): number | undefined
  /**
   * The state an input to this configuration is for: the one it names, or the one whose work, timer, view or hold it
   * comes back from, which may have been left. The input is read as a step reads it. `undefined` for one that is for
   * every state, for an owner, for an asker or for what is not there, and for what is no input.
   */
  stateOf(config: Config, input: Untimed): string | undefined
  /**
   * What is owed under a number: the work, or the generation of a hold, that has not settled or been given back. `what`
   * names it within the state at `ref`. `undefined` where nothing is.
   */
  owed(config: Config, id: number): Owed | undefined
  /**
   * All that a stop or a drain asked for with the token `request` and not finished yet waits for, each once by the
   * number it is owed under, lowest first. It costs by how much that is, whatever else is under way. Of one that no
   * step has taken, given as what it is of, it is what that would wait for if one took it now. A stop of everything
   * costs by how many states run as well, as nothing has gone through them yet.
   */
  awaited(config: Config, request: number | Covers): readonly number[]
  /** What work launched with `borrows` is bound to under `name`, or `undefined` where nothing it may borrow is. */
  binding(borrows: Borrows, name: string): HoldBinding | undefined
  /** Every running state by its address, in a map with no prototype. */
  snapshot(config: Config): Readonly<Record<string, Value>>
  /**
   * Whether nothing is in flight: no work, no acquire or release, no stop still waiting. What a halted step did
   * not get to begin is not in flight: it was reported with the halt, and the next step begins it.
   */
  idle(config: Config): boolean
  /**
   * How much the configuration keeps: one for each field of each plain object, each place of each list and each entry
   * of each table it reaches, each counted once. A definition, a function and a value that is not plain count
   * nothing. It is a measure for holding what is kept to what is live, so two kernels need not measure alike.
   */
  size(config: Config): number
}
