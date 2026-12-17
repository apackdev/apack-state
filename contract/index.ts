// The contract: what a definition is, what a kernel is given, and what it gives back. Every kernel, the reference
// first, is this interface and nothing else; the conformance suite sees a kernel only through it.
//
// A kernel is a function over plain values. `step` takes a configuration and one input and gives a new configuration
// and a list of outputs; it starts nothing, sends nothing and reads no clock. Whatever happens outside is an output
// for the runtime to do, and what that brings back is an input.
//
// This is the untyped door. The typed one, where a state's events, asks and data are checked, is built over it.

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

/**
 * Whether a value is a refusal: an `Error` that carries a refusal's mark. What carries the mark and is no `Error` is
 * none, so every value this accepts is an `Error`, and it narrows to one.
 */
export const isRefusal = (value: unknown): value is Refusal => {
  try {
    return value instanceof Error && REFUSAL in value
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
export const answered = (answer: unknown, next?: Next): Answered => Object.freeze({ [ANSWERED]: true, answer, next })

export const isAnswered = (value: unknown): value is Answered =>
  typeof value === 'object' && value !== null && ANSWERED in value

/** What `prepare` hands its work, with the change to make beside it. */
export interface Prepared {
  readonly [PREPARED]: true
  readonly input: unknown
  readonly next: Next | undefined
}

/** What work is given and, beside it, a change made in the step the ask arrived in. */
export const prepared = (input: unknown, next?: Next): Prepared => Object.freeze({ [PREPARED]: true, input, next })

export const isPrepared = (value: unknown): value is Prepared =>
  typeof value === 'object' && value !== null && PREPARED in value

export interface AnswerScope extends StepScope {
  readonly refuse: (kind: string, message: string, data?: Data) => Refusal
  /**
   * What to return to answer with the answer of another: the same ask, by name and args, of a state of this
   * system or of a peer. Its answer is this one's, and so is a refusal, of the kind it was refused as.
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

/** What an `acquire` is given beside its signal: a way for what it holds to say what happens to it. */
export interface HoldScope extends Signalled {
  /** Hands the state an event, for as long as the state holds this. It is handled as one the state raised. */
  readonly report: (event: AnyEvent) => void
}

export type Acquire = (input: unknown, scope: HoldScope) => unknown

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
 * What is held reaches its state by reporting events, from when its acquire begins until its state is left.
 */
export interface Hold {
  readonly args?: (data: Data) => unknown
  readonly acquire: Acquire
  readonly release: (held: unknown) => unknown
  readonly acquired?: (scope: StepScope) => Next | void
  /** Without it, an acquire that fails is a defect. */
  readonly failed?: (failure: WorkFailure, scope: StepScope) => Next | void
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

/**
 * Whether an object is plain data: a plain object (`Object.prototype` or `Object.create(null)`) or a plain array
 * (`Array.isArray` with `Array.prototype`). A null-prototype object is plain data; any class instance (including an
 * `Array` subclass), built-in object (`Map`, `Set`, `Date`, `Error`, `RegExp`, `Promise`, typed arrays / buffers), or
 * object from another realm is not.
 */
const isPlain = (value: object): boolean => {
  if (ArrayBuffer.isView(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return Array.isArray(value) ? proto === Array.prototype : proto === null || proto === Object.prototype
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const kindOf = (value: object, proto: unknown): string => {
  if (proto === Object.prototype || proto === null) {
    if (ArrayBuffer.isView(value)) return 'ArrayBufferView'
    if (Array.isArray(value)) return 'Array'
  }
  if (typeof proto === 'object' && proto !== null) {
    try {
      const ctor = Object.getOwnPropertyDescriptor(proto, 'constructor')
      if (ctor !== undefined && 'value' in ctor && typeof ctor.value === 'function') {
        const named = Object.getOwnPropertyDescriptor(ctor.value, 'name')
        if (named !== undefined && 'value' in named && typeof named.value === 'string' && named.value.length > 0) {
          return named.value
        }
      }
    } catch {
      return 'non-plain object'
    }
  }
  return 'non-plain object'
}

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

const safeCheckPlain = (value: object, what: string, open?: readonly PlainFrame[]): boolean => {
  let ok: boolean
  let array = false
  let proto: unknown
  try {
    proto = Object.getPrototypeOf(value)
    array = Array.isArray(value)
    ok =
      !ArrayBuffer.isView(value) && (array ? proto === Array.prototype : proto === null || proto === Object.prototype)
  } catch {
    throw new TypeError(
      `${open !== undefined ? `${what} at ${pathOf(open)}` : what} is not plain data (non-plain object)`,
    )
  }
  if (!ok) {
    throw new TypeError(
      `${open !== undefined ? `${what} at ${pathOf(open)}` : what} is not plain data (${kindOf(value, proto)})`,
    )
  }
  return array
}

const isExtensible = (value: object): boolean => {
  try {
    return Object.isExtensible(value)
  } catch {
    return true
  }
}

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

const safePlainFlag = (value: object, where: string): boolean => {
  try {
    return isPlain(value)
  } catch (error) {
    throw new TypeError(`${where} could not be read: ${errorText(error)}, so it could change after it was defined`)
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
  if (typeof value !== 'object' || value === null || !safeCheckPlain(value, what)) return undefined
  const names: string[] = []
  readNames(value, what, names)
  return Object.freeze(names)
}

/**
 * Checks iteratively that a definition's `data` table holds only plain data with no getters and no cycles. Shared
 * acyclic references are allowed, and `given` (a symbol) is allowed as a required-field mark. When `frozen` is true
 * (after `freezeThrough`), also requires every visited object/array to be non-extensible with non-configurable,
 * non-writable properties so a Proxy that lied during `freezeThrough` cannot remain unfrozen.
 */
const checkPlainData = (value: unknown, what: string, frozen: boolean, names = false): void => {
  if (typeof value === 'function') throw new TypeError(`${what} is not plain data (function)`)
  if (typeof value !== 'object' || value === null) return
  const rootArray = safeCheckPlain(value, what)
  if (rootArray && names) readNames(value, what)
  if (frozen && isExtensible(value))
    throw new TypeError(`${what} could not be frozen, so it could change after it was defined`)
  const seen = new Set<object>([value])
  const onStack = new Set<object>([value])
  const open: PlainFrame[] = [{ value, array: rootArray, keys: ownKeysOf(value, what), next: 0 }]
  while (open.length > 0) {
    const top = open[open.length - 1] as PlainFrame
    if (top.next === top.keys.length) {
      open.pop()
      onStack.delete(top.value)
      continue
    }
    const key = top.keys[top.next++] as PropertyKey
    const here = `${what} at ${pathOf(open)}`
    const held = descriptorOf(top.value, key, here)
    if (held === undefined) continue
    if (!('value' in held))
      throw new TypeError(`${here} reads ${String(key)} through a getter, so it could change after it was defined`)
    if (frozen && (held.configurable || held.writable))
      throw new TypeError(`${here} could not be frozen, so it could change after it was defined`)
    const inner: unknown = held.value
    if (typeof inner === 'function') throw new TypeError(`${here} is not plain data (function)`)
    if (typeof inner !== 'object' || inner === null) continue
    if (onStack.has(inner)) throw new TypeError(`${here} holds itself, so it is not plain data`)
    if (seen.has(inner)) continue
    const innerArray = safeCheckPlain(inner, what, open)
    if (frozen && isExtensible(inner))
      throw new TypeError(`${here} could not be frozen, so it could change after it was defined`)
    seen.add(inner)
    onStack.add(inner)
    open.push({ value: inner, array: innerArray, keys: ownKeysOf(inner, here), next: 0 })
  }
}

/** Throws for a getter anywhere in a value's plain objects and arrays, having changed nothing. */
const readThrough = (value: unknown, seen: Set<object>): void => {
  if (typeof value !== 'object' || value === null || seen.has(value) || !safePlainFlag(value, 'a definition')) return
  seen.add(value)
  for (const key of ownKeysOf(value, 'a definition')) {
    const held = descriptorOf(value, key, 'a definition')
    if (held === undefined) continue
    if (!('value' in held))
      throw new TypeError(`a definition reads ${String(key)} through a getter, so it could change after it was defined`)
    readThrough(held.value, seen)
  }
}

const freezeThrough = (value: unknown, seen: Set<object>): void => {
  if (typeof value !== 'object' || value === null || seen.has(value) || !safePlainFlag(value, 'a definition')) return
  seen.add(value)
  try {
    Object.freeze(value)
  } catch (error) {
    throw new TypeError(
      `a definition could not be frozen: ${errorText(error)}, so it could change after it was defined`,
    )
  }
  for (const key of ownKeysOf(value, 'a definition')) {
    const held = descriptorOf(value, key, 'a definition')
    if (held === undefined) continue
    // Once it is frozen a value cannot say of a key what is not so, so one that hid a getter until now is found
    if (!('value' in held))
      throw new TypeError(`a definition reads ${String(key)} through a getter, so it could change after it was defined`)
    freezeThrough(held.value, seen)
  }
}

/** The tables of a definition whose entries are tables themselves. */
const NESTED = ['answers', 'arms', 'calls', 'holds', 'starts', 'follows', 'loads'] as const
const TABLES = ['on', 'internal', 'write', 'run', ...NESTED] as const

/**
 * Refuses a table a definition could not be given once through: one that is not a plain object, which freezing
 * does not reach, and one with a field read through a getter, which may answer differently each time. When `frozen` is
 * true, also refuses any table left unfrozen by a Proxy that lied during `freezeThrough`.
 */
const settle = (value: unknown, what: string, frozen: boolean): void => {
  if (typeof value !== 'object' || value === null) return
  let ok: boolean
  try {
    ok = isPlain(value)
  } catch {
    ok = false
  }
  if (!ok) throw new TypeError(`${what} is not a plain object, so it could change after it was defined`)
  if (frozen && isExtensible(value))
    throw new TypeError(`${what} could not be frozen, so it could change after it was defined`)
  for (const key of ownKeysOf(value, what)) {
    const held = descriptorOf(value, key, what)
    if (held === undefined) continue
    if (!('value' in held))
      throw new TypeError(`${what} reads ${String(key)} through a getter, so it could change after it was defined`)
    if (frozen && (held.configurable || held.writable))
      throw new TypeError(`${what} could not be frozen, so it could change after it was defined`)
  }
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

const settleDef = (def: unknown, what: string, seen: Set<object>, frozen: boolean): void => {
  if (typeof def !== 'object' || def === null || seen.has(def)) return
  seen.add(def)
  settle(def, what, frozen)
  const ownOf = (key: string, table: object = def, where = what): unknown => {
    const held = descriptorOf(table, key, where)
    return held !== undefined && held.enumerable ? held.value : undefined
  }
  for (const key of TABLES) settle(ownOf(key), `${what}'s ${key}`, frozen)
  checkPlainData(ownOf('data'), `${what}'s data`, frozen)
  checkPlainData(ownOf('postpones'), `${what}'s postpones`, frozen, true)
  for (const key of NESTED) {
    const entries = ownOf(key)
    if (typeof entries !== 'object' || entries === null) continue
    for (const [name, entry] of ownEntries(entries, `${what}'s ${key}`)) {
      const where = `${what}'s ${key} ${name}`
      settle(entry, where, frozen)
      if (typeof entry !== 'object' || entry === null) continue
      if (key === 'starts' || key === 'follows' || key === 'loads')
        checkPlainData(ownOf('from', entry, where), `${where} from`, frozen, true)
      if (key === 'loads') checkPlainData(ownOf('every', entry, where), `${where} every`, frozen)
      // A state it starts is a definition of its own, settled as this one is
      if (key === 'starts') settleDef(ownOf('state', entry, where), where, seen, frozen)
    }
  }
  const states = ownOf('states')
  settle(states, `${what}'s states`, frozen)
  if (typeof states !== 'object' || states === null) return
  for (const [name, state] of ownEntries(states, `${what}'s states`)) settleDef(state, `${what}.${name}`, seen, frozen)
}

const DEFINED: unique symbol = Symbol.for('@apackdev/state/defined')
/** Every definition `define` built, kept where every copy of this module finds it. */
const built = (): WeakSet<object> => {
  const shared = globalThis as { [DEFINED]?: WeakSet<object> }
  return (shared[DEFINED] ??= new WeakSet())
}

/**
 * A definition as a value: frozen, with every plain object and array reached from it through its own keys. It
 * throws for a table that is not a plain object, for a field read through a getter, or for non-plain data or a
 * cycle in any state's `data`, and leaves a definition it throws for as it was. A kernel starts nothing that was
 * not built here, which `defined` tells.
 */
export const define = <D extends Def>(def: D): D => {
  // All of it is read before any of it is frozen, so a definition that is refused is left as it was
  settleDef(def, 'the definition', new Set(), false)
  readThrough(def, new Set())
  freezeThrough(def, new Set())
  // Re-check tables and data after freezing (requiring every visited object to be frozen) so a lying Proxy cannot
  // dodge `freezeThrough` or reveal a non-plain value or cycle only after freezing
  settleDef(def, 'the definition', new Set(), true)
  if (typeof def === 'object' && def !== null) built().add(def)
  return def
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
    /** Stops one state that an input started, with everything it started, or all of them. */
    | { readonly kind: 'stop'; readonly ref?: string }
    /**
     * Stops every state an owner's starts began, and takes no start for that owner until everything they launched
     * has settled and everything they held is released, which a `drained` output says.
     */
    | { readonly kind: 'drain'; readonly owner: string }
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
        /** The work that asks, where work does. When that work ends or is dropped, the ask ends as `abandoned`. */
        readonly by?: number
        /** As an event's. */
        readonly origin?: unknown
        /** If given, answered only where the state running at `to` has this run; otherwise ends `unavailable`. */
        readonly run?: number
      }
    | { readonly kind: 'asker-gone'; readonly from: string }
    /** Work a `launch` named reported these updates, in this order. */
    | { readonly kind: 'progress'; readonly work: number; readonly updates: readonly unknown[] }
    /** Work a `launch` named has ended. */
    | { readonly kind: 'settled'; readonly work: number; readonly outcome: WorkOutcome }
    | { readonly kind: 'expired'; readonly timer: number }
    /** An `acquire` has ended. */
    | { readonly kind: 'acquired'; readonly hold: number; readonly outcome: Settled }
    /** What is being acquired, or is held, reported an event. */
    | { readonly kind: 'reported'; readonly hold: number; readonly event: AnyEvent }
    /** A `release` has ended. */
    | { readonly kind: 'released'; readonly hold: number; readonly outcome: Settled }
  )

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
   */
  | {
      readonly kind: 'launch'
      readonly work: number
      readonly ref: string
      readonly fn: Work
      readonly input: unknown
      readonly asked?: string
    }
  /**
   * Call `fn(input, { signal, report })`, keep what it gives under `hold`, and say how it ended as `acquired`.
   * Each event it reports is a `reported` input. `release` is what gives it back: a `release` output names it
   * again, and it is here so that a runtime can give back what it holds when no step will ask it to.
   */
  | {
      readonly kind: 'acquire'
      readonly hold: number
      readonly ref: string
      readonly fn: Acquire
      readonly input: unknown
      readonly release: (held: unknown) => unknown
    }
  /** Abort the signal of the work or the acquire with this id. It is still owed its `settled` or `acquired`. */
  | { readonly kind: 'abort'; readonly id: number }
  /** Call `fn` with what is kept under `hold`, and say how it ended as `released`. */
  | { readonly kind: 'release'; readonly hold: number; readonly fn: (held: unknown) => unknown }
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
   * released.
   */
  | { readonly kind: 'stopped'; readonly ref: string | undefined; readonly gaveUp: readonly string[] }
  /**
   * A state its starter stopped has given back everything it left: its work has settled and what it held is
   * released. No input asked for it and nothing waits for it, and another run may be at `ref` by now.
   */
  | { readonly kind: 'ended'; readonly ref: string; readonly gaveUp: readonly string[] }
  /** A drain has finished: everything the owner's states launched has settled and everything held is released. */
  | { readonly kind: 'drained'; readonly owner: string; readonly gaveUp: readonly string[] }
  /** The step's log. An input that makes none took no step. */
  | { readonly kind: 'log'; readonly step: StepLog }

declare const CONFIG: unique symbol
/** All a kernel remembers, as a value only that kernel reads. A step never changes the one it was given. */
export interface Config {
  readonly [CONFIG]: never
}

export interface Stepped {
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

export interface Kernel {
  readonly gate: Gate
  create(setup?: Setup): Config
  step(config: Config, input: Input, unit?: Unit): Stepped
  /** What a reader sees at an address, or `undefined` where nothing runs. */
  read(config: Config, ref: string): Value | undefined
  /** The run of what runs at an address, or `undefined` where nothing runs. */
  run(config: Config, ref: string): number | undefined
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
