// The reference: the contract as the simplest program that meets it. It is written to be read and to be right, not
// to be fast: every lookup is a scan, and every change copies what it changes. The kernel is held to it.
//
// A configuration is a value that is never written to. A step works on a copy of its bindings, and a handler that
// fails is undone by putting back the configuration it began with and cutting off what it added to the step's
// outputs and queue.
import { declarationsOf, isDeclaration } from '../contract/definition.ts'
import { causedBy, feedback, givenUp, select, uncertain, validCauses } from '../contract/selection.ts'
import {
  CaptureError as Refused,
  stepping,
  headerField,
  envelopeFailure,
  own as freezeOwned,
  type Adapter,
  type Handover,
  type Captured,
  type Checked,
  type Fields,
  type History,
  type Owned,
  type OwnedValue,
} from '../contract/ownership.ts'
import {
  resultOf,
  payloadOf,
  rollback,
  caught,
  unitError,
  type CaughtRefusal,
  type Result,
  type FinishResult,
} from '../contract/result.ts'
import {
  assignments,
  beginComposition,
  captureEmission,
  composedChange,
  endComposition,
  executing,
  forStep,
  isolateStep,
  unpack,
  type Change as Envelope,
} from '../contract/change.ts'
import { reader } from './capture.ts'
import { gate } from './gate.ts'
import {
  type AnswerScope,
  type AnyEvent,
  type Arm,
  type Armed,
  type Call,
  type Changed,
  type Config,
  type Covers,
  type Data,
  type Declared,
  type Def,
  defined,
  noArgs,
  type Follows,
  FORWARD_WORK,
  forwardAnswer,
  type Forwarded,
  type ForwardTarget,
  forwarding,
  given,
  type Handled,
  type Borrows,
  type Hold,
  type HoldBinding,
  type HoldFailure,
  type Input,
  isAnswered,
  isForwarded,
  isPrepared,
  type Kernel,
  type KeyedScope,
  type Limits,
  type Loads,
  type Next,
  type Outcome,
  type Output,
  type Peer,
  type Root,
  type Pending,
  Refusal,
  type Sent,
  type Settled,
  type Setup,
  type Starts,
  type Stepped,
  type StepScope,
  type Time,
  type TwoPhase,
  type Unit,
  type Value,
  type Work,
  type WorkFailure,
  type WorkOutcome,
} from '../contract/index.ts'

// ---- The configuration ----

/** One state running at an address. `entered[depth]` names this entry of the state at that depth; 0 is the root. */
interface Running {
  /** A state with no calls, loads or arms owns two distinct empty tables throughout this run. */
  readonly empty: Pick<OwnedValue, 'pending' | 'armed'> | undefined
  readonly ref: string
  /** Which run of the address this is. */
  readonly run: number
  readonly def: Def
  readonly path: readonly string[]
  readonly entered: readonly number[]
  readonly data: Owned<Readonly<Fields>>
  /** How many times its path has changed. */
  readonly moves: number
  /** The address of the state that started it, where a state did. */
  readonly starter: string | undefined
  /** Its run and the runs of the states it was started under, the outermost first. */
  readonly line: readonly number[]
  /** Whoever the state an input started belongs to, and so everything started under it. */
  readonly owner: string | undefined
}

/** Work that was launched and has not settled. Not `flying`, it was dropped and is only waited for. */
interface WorkEntry {
  readonly id: number
  readonly run: number
  readonly ref: string
  /** The entry of the state that declares it. */
  readonly entry: number
  readonly where: string
  readonly kind: 'answer' | 'write' | 'run' | 'load' | 'call'
  readonly name: string
  /** The key a read or a call is for, where it has one. */
  readonly key: string | undefined
  /** The runs it is owed under: its state's, and those that state was started under. */
  readonly line: readonly number[]
  /** Whoever its state belongs to, which a drain waits by. */
  readonly owner: string | undefined
  readonly flying: boolean
  /** Its queued progress and settlement can still be owed after its own asks have ended. */
  readonly landed?: true
  /** Whether it was told to stop. It is told once, whatever gives it up and however often. */
  readonly aborted: boolean
  /** An answer's asker, until it leaves. */
  readonly from: string | undefined
  /** Its asker has left and it has no `done`, so nobody has a use for what it gives and it was told to end. */
  readonly unwanted?: true
  /** An answer's args, or what a call was called with. */
  readonly args: unknown
  /** What this piece of work was launched with. */
  readonly input: unknown
  /** The work that made the ask this answers, where work did. */
  readonly by: number | undefined
  /** The asks this work answers at the end of, outermost first, each as `ref NAME`. Its own asks nest under them. */
  readonly chain: readonly string[]
  /** The step it was launched in. */
  readonly step: number
  /** Where a forwarded ask forwards to, as plain data; `undefined` for declared work. */
  readonly forward: ForwardTarget | undefined
}

/** The arguments of one request, even when the selector returned undefined. */
interface Selection {
  readonly revision: number
  readonly input: unknown
  readonly because: readonly number[]
}

type HoldPhase =
  | { readonly kind: 'empty' }
  | { readonly kind: 'acquiring'; readonly requested: Selection; readonly superseded: boolean }
  | { readonly kind: 'held'; readonly applied: Applied | undefined }
  | {
      readonly kind: 'updating'
      readonly requested: Selection
      readonly operation: number
      readonly superseded: boolean
      readonly applied: Applied | undefined
    }
  | { readonly kind: 'releasing' }

interface Applied {
  readonly input: unknown
  /** A postponed report from a successful update survives only for that revision. */
  readonly operation?: number
  readonly revision: number
}

interface Failed extends HoldFailure {
  readonly input?: unknown
  readonly blocked: boolean
}

interface HoldEntry {
  /** The entry owns one slot across any number of instances, each with a fresh id. */
  readonly slot: number
  /** The cause of entry, then acquisition. Cancellation and release have their own causes. */
  readonly origin: readonly number[]
  readonly retirement?: readonly number[] | undefined
  readonly invalidatedBy?: readonly number[] | undefined
  readonly id: number
  readonly run: number
  readonly ref: string
  readonly entry: number
  readonly where: string
  readonly name: string
  readonly declared: Hold
  readonly phase: HoldPhase
  readonly left: boolean
  readonly retiring: boolean
  readonly values: readonly unknown[] | undefined
  readonly revision: number
  readonly target: Selection | undefined
  /** A clean failure is cleared only by a fresh target. Uncertain ownership blocks every replacement. */
  readonly failure: Failed | undefined
  /** Why there is no target, where its args gave none. */
  readonly invalid?: WorkFailure | undefined
  /** Once the system takes no more handlers, a settling operation can no longer publish readiness. */
  readonly exhausted?: true
  /** Also true after a confirmed release until the next acquisition begins. */
  readonly obtained: boolean
  /** Preceding generation on this exit whose release has not been issued. */
  readonly after?: number | undefined
  readonly line: readonly number[]
  readonly owner: string | undefined
}

/**
 * A hold that work is bound to. While its step runs, what a changing hold's fields held stands for the selection made
 * of them: the revision that has is known only once the step has made its last change.
 */
interface Bound extends HoldBinding {
  readonly name: string
  readonly values?: readonly unknown[]
}
/** What work may borrow. `undefined` where nothing its state or one above it holds can be. */
type Bindings = readonly Bound[] | undefined

interface TimerEntry {
  readonly id: number
  readonly entry: number
  readonly ref: string
  readonly name: string
  readonly key: string | undefined
  /** Whether it is a load's, which asks the load again when it expires, and not one a handler set. */
  readonly poll: boolean
  /** The step it was set in. */
  readonly step: number
}

/** A call or a read that waits for a slot, kept until one of its declaration's settles or it is taken back. */
interface Waiting {
  readonly id: number
  readonly kind: 'call' | 'load'
  readonly ref: string
  readonly entry: number
  readonly name: string
  readonly key: string | undefined
  /** What a call was called with, and what its work is given. */
  readonly input: unknown
  readonly given: unknown
  readonly borrows: Bindings
}

/** What a handler asked of a call, done once the handler has returned and its change is made. */
interface Calling {
  readonly kind: 'call' | 'cancel'
  readonly ref: string
  /** The entry of the state that declares the call. */
  readonly entry: number
  readonly name: string
  readonly input: unknown
  readonly key: string | undefined
  /** What is bound as it is called, where its author wrote no `args`. */
  readonly borrows: Bindings
}

/** The handler that raised, told or reported an event: the step it ran in, and which of that step's handlers. */
interface Cause {
  readonly step: number
  readonly count: number
}

type Item =
  | {
      readonly kind: 'event'
      readonly event: AnyEvent
      /** The event's `type`, read once when accepted so a late-throwing Proxy is never re-read outside `try`. */
      readonly type: string
      /** Whether the running state raised it, or something held of it reported it. */
      readonly inside: boolean
      /** What reported it, where something held did. */
      readonly hold?: number
      readonly operation?: number
      readonly because?: readonly number[]
      /** The handler that said it, where one did. */
      readonly cause?: Cause | undefined
      /** The origin of the input it came in. */
      readonly origin?: unknown
      /** Told as a `Root`: taken only by a state an input started. */
      readonly root?: true
      /** When set, taken only by the state running at `ref` with this exact `run`. */
      readonly run?: unknown
    }
  | {
      readonly kind: 'ask'
      readonly name: string
      readonly args: unknown
      readonly from: string
      /** The work that asks, where work does. */
      readonly by: number | undefined
      /** The asks the work that made this one answers at the end of. Empty where no work asked. */
      readonly chain: readonly string[]
      readonly origin?: unknown
      /** Asked as a `Root`: answered only by a state an input started. */
      readonly root?: true
      /** When set, answered only by the state running at `ref` with this exact `run`. */
      readonly run?: unknown
    }

/**
 * Something a state postponed. It is kept for the states under `parent`, and ends when that is left. The list of
 * them is in the order they were kept.
 */
interface Kept {
  readonly run: number
  readonly ref: string
  readonly parent: number
  readonly item: Item
}

/** A stop that waits for what it dropped to settle and what was held to be released. With an owner, a drain. */
interface Reload {
  readonly entry: number
  readonly name: string
  readonly key: string | undefined
}

interface Stopping {
  readonly ref: string | undefined
  readonly owner: string | undefined
  readonly runs: readonly number[]
  readonly gaveUp: readonly string[]
  /** The token the input that asked for it gave. */
  readonly request?: { readonly request?: number }
  /** Whether it is a state its starter stopped, which no input asked for. */
  readonly child?: true
}

/** One thing a declaration has live: a state it started, a view it follows or a read it launched. */
interface Live {
  readonly removal?: readonly number[] | undefined
  readonly key: string | undefined
  readonly args: unknown
  /** The run of the state, the follow, or the work. */
  readonly id: number
  /** The address of a state it started. */
  readonly ref: string | undefined
  /** What it is taken to be asked for: what it was asked with, or what a circle it was refused for gave since. */
  readonly held: unknown
  /** The deliveries that led to it being asked, each by `heardAs`: what it delivers may not ask any of them again. */
  readonly because: readonly string[]
  /** What a read may borrow, each time it is asked again with the same. */
  readonly borrows?: Bindings
}

/** The delivery a step began with, which everything the step does follows from. */
interface Hearing {
  /** The live delivery, by `heardAs`. */
  readonly id: string
  /** The declaration that delivered, as a defect names it. */
  readonly said: string
  readonly because: readonly string[]
}

/** Something a state declares under `starts`, `follows` or `loads`, for as long as that state is active. */
interface Decl {
  readonly origin?: readonly number[] | undefined
  readonly edits?: Readonly<Record<string, readonly number[]>> | undefined
  readonly run: number
  readonly ref: string
  /** The entry of the state that declares it. */
  readonly entry: number
  readonly kind: 'starts' | 'follows' | 'loads'
  readonly name: string
  /** What the fields it is asked from held when it was last asked, or `undefined` before it has been. */
  readonly values: readonly unknown[] | undefined
  /** What it asked for when it was last asked. */
  readonly wanted: Wanted
  readonly live: readonly Live[]
  /** Whether its args may need re-comparing (`true` = all keys, string list = specific keys, `undefined` = clean). */
  readonly dirty: true | readonly string[] | undefined
}

interface Cfg {
  readonly limits: Limits
  readonly now: Time
  /** The last identifier made. Runs, entries, work, holds and timers all draw on it. */
  readonly ids: number
  readonly steps: number
  /** Whether passing the limit on steps has been reported. */
  readonly spent: boolean
  readonly running: Readonly<Record<string, Running>>
  readonly work: readonly WorkEntry[]
  readonly holds: readonly HoldEntry[]
  readonly timers: readonly TimerEntry[]
  /** Calls waiting for a slot, in the order called. */
  readonly waiting: readonly Waiting[]
  readonly kept: readonly Kept[]
  readonly stopping: readonly Stopping[]
  /** The runs that were stopped, each with where it ran, for as long as anything of theirs is still owed. */
  readonly departing: readonly { readonly ref: string; readonly run: number }[]
  readonly decls: readonly Decl[]
  /** Reloads a halted step was asked for and did not get to. The next step does them. */
  readonly reloads: readonly Reload[]
}

const open = (config: Config): Cfg => config as unknown as Cfg
const close = (cfg: Cfg): Config => cfg as unknown as Config

// ---- A step in progress ----

interface Queued {
  readonly ref: string
  readonly item: Item
}

interface Change {
  readonly ref: string
  readonly fields: readonly string[]
  readonly moved: boolean
  readonly write?: { readonly fields: readonly string[]; readonly because: readonly number[]; readonly since: number }
}

interface Working {
  readonly history: History
  cfg: Cfg
  readonly input: Input
  readonly unit: Unit
  readonly now: Time
  /** The number this step has if it turns out to be one. */
  readonly number: number
  /** Past the limit on steps: no handler runs. A stop is still taken, and what is owed is still settled. */
  readonly refusing: boolean
  readonly out: Output[]
  /** Cached `event.type` for each `send` output pushed in this step, read once when `tell` accepted it. */
  readonly sendNames: Map<Output, string>
  /**
   * What the step began and then ended itself, by id: work it launched, timers it set and holds it began to acquire.
   * Neither the beginning nor the end of any of it is sent, so nothing runs for it.
   */
  readonly withdrawn: number[]
  /** Work whose outcome can no longer be consumed, even if its signal was aborted earlier. */
  discarded?: number[]
  /** Entering failed counts even when its store unit subsequently rolls back. */
  holdFailureReported?: true
  readonly queue: Queued[]
  head: number
  readonly handled: Handled[]
  readonly changes: Change[]
  /** How many handlers have run, and moves a `setup` gave. */
  count: number
  halted: boolean
  /** How many moves a `setup` gave the handler running now has made: no more than the budget. */
  setupMoves: number
  /**
   * The moves a `setup` gave that the handler running has still to make, the next first, while it makes them: a move
   * made among them puts what its own entering gave in front, so each is made whole before the next.
   */
  setupMoving: SetupMove[] | undefined
  /** The reads handlers asked to launch again, until the step has handled everything. */
  reloads: Reload[]
  /** What the handler running asked of calls, done once it has returned. */
  readonly calling: Calling[]
  /** The reads this step ended to ask again, each as `[entry, name, key]`: they are read at once, and do not wait. */
  readonly again: Set<string>
  /** Declarations whose reload in `again` left an unbegun key without ending anything live, carried to the next step. */
  readonly deferredDirty: Set<string>
  /** The last identifier made before this step: what is newer was begun in it, and a reload leaves it be. */
  readonly since: number
  /** The system as the step began: what a circle the step makes changed is told against it. */
  readonly begun: Cfg
  /** The handler running now, where one is. */
  doing: Cause | undefined
  /** Where in `handled` each handler of this step is, by its count. */
  readonly places: number[]
  /**
   * The delivery of a follow or a load this step began with. Whatever the step does follows from it, raised events
   * included, so nothing the step does may ask it again, nor what led to it being asked.
   */
  hearing: Hearing | undefined
  /** The lifecycle calls that led to the current delivery, across steps and postponed reports. */
  because: readonly number[]
}

type Wanted = readonly {
  readonly origin?: readonly number[] | undefined
  readonly key: string | undefined
  readonly args: Captured
  readonly borrows?: Bindings
}[]

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('the reference lost track of something it holds')
  return value
}

const isRefused = (error: unknown): error is Refused => {
  try {
    return error instanceof Refused
  } catch {
    return false
  }
}

const textOf = (error: unknown): string => {
  try {
    if (error instanceof Error) {
      const message: unknown = error.message
      if (typeof message === 'string') return message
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

const nextId = (w: Working): number => {
  w.cfg = { ...w.cfg, ids: w.cfg.ids + 1 }
  return w.cfg.ids
}

const defect = (w: Working, message: string, more: { ref?: string; error?: unknown; inStep?: boolean } = {}): void => {
  w.out.push({
    kind: 'defect',
    message,
    ...(more.ref === undefined ? {} : { ref: more.ref }),
    ...(more.inStep ? { step: w.number } : {}),
    ...(more.error === undefined ? {} : { error: more.error }),
  })
}

const answer = (w: Working, to: string, outcome: Outcome): void => {
  w.out.push({ kind: 'answer', to, outcome })
}

const failure = (kind: string, message: string): Outcome => ({ ok: false, failure: { kind, message } })

// ---- Definitions ----

/** A declaration: an own enumerable key of a definition, and nothing it inherits. */
const decl = <K extends keyof Def>(def: Def, key: K): Def[K] | undefined =>
  Object.prototype.propertyIsEnumerable.call(def, key) ? def[key] : undefined

/** An entry of a table by a name from outside: its own, or nothing. */
const own = <T>(table: Readonly<Record<string, T>> | undefined, name: string): T | undefined =>
  table !== undefined && Object.prototype.propertyIsEnumerable.call(table, name) ? table[name] : undefined

const fieldsOf = (def: Def): string[] => Object.keys(decl(def, 'data') ?? {})

/** The definitions along a path, the root's first. */
const defsOn = (root: Def, path: readonly string[]): Def[] => {
  const defs = [root]
  let at = root
  for (const name of path) {
    at = must(own(decl(at, 'states'), name))
    defs.push(at)
  }
  return defs
}

const whereOf = (ref: string, path: readonly string[]): string => (path.length === 0 ? ref : `${ref}:${path.join('.')}`)

/** A count of slots: a whole number of at least 1. */
const whole = (value: unknown): boolean => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1

/** What is wrong with what a state declares to be called: each must be a function where one is needed. */
const uncallable = (def: Def, where: string): string | undefined => {
  const fn = (value: unknown): boolean => typeof value === 'function'
  const maybe = (value: unknown): boolean => value === undefined || fn(value)
  for (const key of [
    'on',
    'internal',
    'answers',
    'arms',
    'calls',
    'holds',
    'starts',
    'follows',
    'loads',
    'data',
    'states',
  ] as const) {
    const declared: unknown = decl(def, key)
    if (declared !== undefined && !table(declared)) return `${where} declares ${key} that is not a table`
  }
  for (const kind of ['write', 'run'] as const) {
    const own: unknown = decl(def, kind)
    if (own === undefined) continue
    if (!table(own)) return `${where} declares a ${kind} that is not a declaration`
    if (!fn(own['work'])) return `${where} declares a ${kind} with no work`
    if (kind === 'write' ? !fn(own['done']) : !maybe(own['done'])) return `${where} declares a ${kind} with no done`
    if (!maybe(own['args'])) return `${where} declares a ${kind} whose args is not a function`
    if (!maybe(own['progress'])) return `${where} declares a ${kind} whose progress is not a function`
  }
  for (const [name, hold] of Object.entries<unknown>(decl(def, 'holds') ?? {})) {
    if (!table(hold) || !fn(hold['acquire']) || !fn(hold['release']))
      return `${where} holds ${name} with no acquire or no release`
    if (!maybe(hold['args']) || !maybe(hold['acquired']) || !maybe(hold['failed']))
      return `${where} holds ${name} with an args, acquired or failed that is not a function`
    if (!maybe(hold['update'])) return `${where} holds ${name} with an update that is not a function`
    if (hold['private'] !== undefined && hold['private'] !== true)
      return `${where} holds ${name} as private with ${String(hold['private'])}, which is not true`
    const from = hold['from']
    if (from !== undefined && !(Array.isArray(from) && from.every((field) => typeof field === 'string')))
      return `${where} holds ${name} from what is not a list of fields`
    if (from?.length) {
      if (!fn(hold['args'])) return `${where} holds ${name} from fields but with no args`
    } else if (hold['update'] !== undefined) return `${where} holds ${name} with an update but no fields in from`
  }
  for (const [name, answerer] of Object.entries<unknown>(decl(def, 'answers') ?? {})) {
    if (fn(answerer)) continue
    if (!table(answerer) || !fn(answerer['work'])) return `${where} answers ${name} with no work`
    if (!maybe(answerer['prepare']) || !maybe(answerer['done']))
      return `${where} answers ${name} with a prepare or done that is not a function`
  }
  for (const key of ['on', 'internal'] as const) {
    for (const [name, handler] of Object.entries(decl(def, key) ?? {})) {
      if (!fn(handler)) return `${where} handles ${name} with what is not a function`
    }
  }
  for (const [name, arm] of Object.entries<unknown>(decl(def, 'arms') ?? {})) {
    if (!table(arm) || !fn(arm['expired'])) return `${where} arms ${name} with no expired`
    const after = arm['after']
    if (after !== undefined && !(typeof after === 'number' && Number.isFinite(after) && after >= 0))
      return `${where} arms ${name} for ${String(after)}, which is not a time to wait`
    const whenArmed = arm['whenArmed']
    if (whenArmed !== undefined && whenArmed !== 'restart' && whenArmed !== 'ignore')
      return `${where} arms ${name} to ${String(whenArmed)} when it is set, which is neither restart nor ignore`
    const each = arm['each']
    if (each !== undefined && each !== true)
      return `${where} arms ${name} for each key as ${String(each)}, which is not true`
  }
  for (const [name, call] of Object.entries<unknown>(decl(def, 'calls') ?? {})) {
    if (!table(call)) return `${where} calls ${name} with what is not a declaration`
    const kind = call['kind']
    if (kind !== 'single' && kind !== 'each' && kind !== 'many')
      return `${where} calls ${name} as ${String(kind)}, which is not single, each or many`
    if (!fn(call['work'])) return `${where} calls ${name} with no work`
    if (!maybe(call['args']) || !maybe(call['progress']) || !maybe(call['done']))
      return `${where} calls ${name} with an args, progress or done that is not a function`
    if (call['bare'] !== undefined && call['bare'] !== true)
      return `${where} calls ${name} as bare with ${String(call['bare'])}, which is not true`
    const whenPending = call['whenPending']
    if (whenPending !== undefined) {
      if (kind === 'many') return `${where} calls ${name} with a whenPending, which a many call does not take`
      if (whenPending !== 'restart' && whenPending !== 'ignore')
        return `${where} calls ${name} to ${String(whenPending)} when it is pending, which is neither restart nor ignore`
    }
    const concurrency = call['concurrency']
    if (concurrency !== undefined) {
      if (kind === 'single') return `${where} calls ${name} with a concurrency, which a single call does not take`
      if (!whole(concurrency))
        return `${where} calls ${name} with a concurrency of ${String(concurrency)}, which is not a whole number of at least 1`
    }
  }
  for (const kind of ['starts', 'follows', 'loads'] as const) {
    for (const [name, declared] of Object.entries<unknown>(decl(def, kind) ?? {})) {
      const what = `${where} ${kind} ${name}`
      if (!table(declared)) return `${what} with what is not a declaration`
      // A name and a key are each one part of an address, so neither holds what parts it
      if (kind === 'starts' && name.includes('/')) return `${what}, a name that holds a /, which parts an address`
      if (!maybe(declared['each']) || !maybe(declared['args']))
        return `${what} with an each or an args that is not a function`
      const from = declared['from']
      if (from !== undefined && !(Array.isArray(from) && from.every((field) => typeof field === 'string')))
        return `${what} from what is not a list of fields`
      if (kind === 'follows') {
        if (typeof declared['feature'] !== 'string' || typeof declared['view'] !== 'string')
          return `${what} with no feature or no view`
        if (!fn(declared['updated'])) return `${what} with no updated`
      }
      if (kind === 'loads') {
        if (!fn(declared['work']) || !fn(declared['done'])) return `${what} with no work or no done`
        if (!maybe(declared['progress'])) return `${what} with a progress that is not a function`
        const concurrency = declared['concurrency']
        if (concurrency !== undefined) {
          if (declared['each'] === undefined) return `${what} with a concurrency, which a load for no key does not take`
          if (!whole(concurrency))
            return `${what} with a concurrency of ${String(concurrency)}, which is not a whole number of at least 1`
        }
        const every = declared['every']
        const ms = table(every) ? every['ms'] : every
        if (every !== undefined && !(typeof ms === 'number' && Number.isFinite(ms) && ms >= 1))
          return `${what} every ${String(ms)}, which is not a time to wait of at least 1`
        const first = table(every) ? every['first'] : undefined
        if (first !== undefined && first !== 'immediately' && first !== 'after')
          return `${what} first ${String(first)}, which is neither immediately nor after`
      }
    }
  }
  if (!maybe(decl(def, 'setup'))) return `${where} declares a setup that is not a function`
  if (!maybe(decl(def, 'exit'))) return `${where} declares an exit that is not a function`
  const postpones: unknown = decl(def, 'postpones')
  if (postpones !== undefined && !(Array.isArray(postpones) && postpones.every((name) => typeof name === 'string')))
    return `${where} postpones what is not a list of names`
  return undefined
}

/** What a reader sees by its name alone: timers under `armed`, and calls and loads together under `pending`. */
const NAMED = ['arms', 'calls', 'loads'] as const

/**
 * How a reader sees what a state declares under a name, which every state that shares the name declares alike. A
 * load is a load whether it is one or one for each key: states that share its name may differ in that.
 */
const sortOf = (kind: (typeof NAMED)[number], declared: Arm | Call | Loads): string =>
  kind === 'arms'
    ? (declared as Arm).each
      ? 'a timer for each key'
      : 'a timer'
    : kind === 'calls'
      ? `${(declared as Call).kind === 'each' ? 'an' : 'a'} ${(declared as Call).kind} call`
      : 'a load'

/** Where a reader sees a name: timers apart from calls and loads. */
const underOf = (kind: (typeof NAMED)[number]): string => (kind === 'arms' ? 'armed' : 'pending')

/** The names a definition reads by, as far as it has been checked. */
interface Names {
  /** By where a reader sees each and its name: how the first state to declare it declares it, and where. */
  readonly sorts: Map<string, { readonly where: string; readonly sort: string }>
  /** Those the states above the one being checked declare, and where. */
  readonly above: ReadonlyMap<string, string>
  /** The holds the states above declare, and where. */
  readonly holds: ReadonlyMap<string, string>
}

const wrong = (
  def: Def,
  above: readonly string[],
  where: string,
  writes?: string,
  seen = new Set<Def>(),
  names: Names = { sorts: new Map(), above: new Map(), holds: new Map() },
): string | undefined => {
  if (!table(def)) return `${where} is not a definition`
  if (decl(def, 'write') !== undefined) {
    if (writes !== undefined) return `${where} declares a write, and so does ${writes} above it`
    writes = where
  }
  const called = uncallable(def, where)
  if (called !== undefined) return called
  const fields = fieldsOf(def)
  for (const field of fields) {
    if (field === '__proto__') return `${where} declares a field named __proto__`
    if (above.includes(field)) return `${where} declares the field ${field}, which a state above it declares`
  }
  for (const kind of ['holds', 'starts', 'follows', 'loads'] as const) {
    for (const [name, declared] of Object.entries<Declared>(decl(def, kind) ?? {})) {
      for (const field of declared.from ?? []) {
        if (!above.includes(field) && !fields.includes(field))
          return `${where} ${kind} ${name} from the field ${field}, which neither it nor a state above it declares`
      }
    }
  }
  const holds = new Map(names.holds)
  for (const name of Object.keys(decl(def, 'holds') ?? {})) {
    const above = holds.get(name)
    if (above !== undefined) return `${where} holds ${name}, which ${above} above it holds already`
    holds.set(name, where)
  }
  const below = new Map(names.above)
  for (const kind of NAMED) {
    for (const [name, declared] of Object.entries<Arm | Call | Loads>(decl(def, kind) ?? {})) {
      const named = JSON.stringify([underOf(kind), name])
      const above = below.get(named)
      if (above !== undefined)
        return `${where} declares ${name} under ${kind}, which ${above === where ? 'it' : above} declares already under ${underOf(kind)}`
      below.set(named, where)
      const sort = sortOf(kind, declared)
      const first = names.sorts.get(named)
      if (first === undefined) names.sorts.set(named, { where, sort })
      else if (first.sort !== sort)
        return `${where} declares ${name} as ${sort}, and ${first.where} as ${first.sort}: states that share a name declare it alike`
    }
  }
  for (const [name, starts] of Object.entries(decl(def, 'starts') ?? {})) {
    // A state may start one of its own kind, so a definition is checked once however often it is reached
    if (seen.has(starts.state)) continue
    seen.add(starts.state)
    const found = wrong(starts.state, [], `${where}'s ${name}`, undefined, seen)
    if (found !== undefined) return found
  }
  const states = decl(def, 'states')
  const initial = decl(def, 'initial')
  if ((states === undefined) !== (initial === undefined))
    return `${where} declares states without initial, or initial without states`
  if (states === undefined) return undefined
  const inner = Object.keys(states)
  if (inner.length === 0) return `${where} declares no state under states`
  if (typeof initial === 'string' && !lists(states, initial))
    return `${where} starts in ${initial}, which is not one of its states`
  for (const name of inner) {
    if (name.includes('.') || name === '') return `${where} has a state named \`${name}\``
    const found = wrong(own(states, name) as Def, [...above, ...fields], `${where}.${name}`, writes, seen, {
      sorts: names.sorts,
      above: below,
      holds,
    })
    if (found !== undefined) return found
  }
  return undefined
}

// ---- Data ----

/**
 * Whether an object is plain data: a plain object (`Object.prototype` or `Object.create(null)`) or a plain array
 * (`Array.isArray` with `Array.prototype`). A null-prototype object is plain data; any class instance (including an
 * `Array` subclass), built-in object (`Map`, `Set`, `Date`, `Error`, `RegExp`, `Promise`, typed arrays / buffers), or
 * object from another realm is not.
 */
const plain = (value: object): boolean => {
  if (ArrayBuffer.isView(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return Array.isArray(value) ? proto === Array.prototype : proto === null || proto === Object.prototype
}

/** A table of declarations or fields: a plain object that is no array. */
const table = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && plain(value)

/** Whether a table has a field of its own that is listed: the only fields of a change or of what is given. */
const lists = (fields: object, field: string): boolean => Object.prototype.propertyIsEnumerable.call(fields, field)

const eventOf = (value: unknown): { readonly event: AnyEvent; readonly type: string } => {
  if (!table(value) || !Object.hasOwn(value, 'type') || typeof value['type'] !== 'string')
    throw new Refused('it is not an event, which is a table whose type is text')
  return { event: value as unknown as AnyEvent, type: value['type'] }
}

/** The fields a state at `depth` may read: its own and those of the states above it. */
const visible = (r: Running, depth: number): Data => {
  if (depth === r.path.length) return r.data
  const defs = defsOn(r.def, r.path)
  const data: Fields = {}
  for (let d = 0; d <= depth; d++) for (const field of fieldsOf(must(defs[d]))) data[field] = r.data[field]
  return freezeOwned(reader, data)
}

/** Every state of a definition, the root first and each before the states inside it. */
const statesOf = (def: Def): Def[] => [
  def,
  ...Object.keys(decl(def, 'states') ?? {}).flatMap((name) => statesOf(must(own(decl(def, 'states'), name)))),
]

/**
 * The keys some of what is in flight is for, as a table of `true` with no prototype, in the order they were called,
 * asked or set: by the id of each, which is given as it is.
 */
const keysOf = (
  held: readonly { readonly id: number; readonly key: string | undefined }[],
): Owned<Readonly<Record<string, true>>> => {
  const table: Record<string, true> = Object.create(null)
  for (const { key } of [...held].sort((a, b) => a.id - b.id)) table[must(key)] = true
  return freezeOwned(reader, table)
}

/**
 * What a reader sees of a running state: where it is, its data, and what each call and load its definition declares
 * has in flight and each timer it declares is set for. A call or a read waiting for a slot is in flight; work
 * that was dropped is only waited for, and is not, and nor is a read waiting to be asked again.
 */
const valueOf = (cfg: Cfg, r: Running): OwnedValue => {
  if (r.empty)
    return freezeOwned(reader, { at: r.path.join('.'), data: r.data, pending: r.empty.pending, armed: r.empty.armed })
  const pending: Record<string, Captured<Pending>> = Object.create(null)
  const armed: Record<string, Captured<Armed>> = Object.create(null)
  const held = (kind: 'call' | 'load', name: string): { readonly id: number; readonly key: string | undefined }[] => [
    ...cfg.work.filter((work) => work.ref === r.ref && work.flying && work.kind === kind && work.name === name),
    ...cfg.waiting.filter((waiting) => waiting.ref === r.ref && waiting.kind === kind && waiting.name === name),
  ]
  for (const def of statesOf(r.def)) {
    for (const [name, arm] of Object.entries(decl(def, 'arms') ?? {})) {
      const set = cfg.timers.filter((timer) => !timer.poll && timer.ref === r.ref && timer.name === name)
      armed[name] = arm.each ? keysOf(set) : set.length > 0
    }
    for (const [name, call] of Object.entries(decl(def, 'calls') ?? {})) {
      const calls = held('call', name)
      pending[name] = call.kind === 'many' ? calls.length : call.kind === 'each' ? keysOf(calls) : calls.length > 0
    }
    for (const [name, load] of Object.entries(decl(def, 'loads') ?? {})) {
      // What is in flight is the active state's, and shown as it declares it: one is for no key. Where nothing is,
      // the name is shown as the first state to declare it does, as states beside each other may differ in that
      const loads = held('load', name)
      const first = loads[0]
      if (first !== undefined) pending[name] = first.key === undefined ? true : keysOf(loads)
      else if (!(name in pending)) pending[name] = load.each === undefined ? false : keysOf([])
    }
  }
  return freezeOwned(reader, {
    at: r.path.join('.'),
    data: r.data,
    pending: freezeOwned(reader, pending),
    armed: freezeOwned(reader, armed),
  })
}

/**
 * What a running state has in flight, as one list for its calls and loads and one for its timers, by name and under
 * each name in the order a reader is shown its keys: two configurations show a state the same `pending` (or `armed`)
 * where they give it the same list. A state that is not running has nothing in flight.
 */
const flightOf = (cfg: Cfg, ref: string): { readonly pending: string[]; readonly armed: string[] } => {
  const r = cfg.running[ref]
  if (r === undefined) return { pending: [], armed: [] }
  const value = valueOf(cfg, r)
  const listed = (table: Readonly<Record<string, Pending | Armed>>): string[] =>
    Object.keys(table)
      .sort()
      .flatMap((name) => {
        const held = table[name]
        return typeof held === 'object'
          ? Object.keys(held).map((key) => JSON.stringify([name, key]))
          : typeof held === 'number'
            ? Array.from({ length: held }, () => JSON.stringify([name]))
            : held
              ? [JSON.stringify([name])]
              : []
      })
  return { pending: listed(value.pending), armed: listed(value.armed) }
}

const setRunning = (w: Working, r: Running | undefined, ref: string): void => {
  const running: Record<string, Running> = Object.assign(Object.create(null), w.cfg.running)
  if (r === undefined) delete running[ref]
  else running[ref] = r
  w.cfg = { ...w.cfg, running }
}

const current = (w: Working, ref: string): Running => must(w.cfg.running[ref])

// ---- Leaving and entering ----

const endKept = (w: Working, kept: Kept, why: string): void => {
  if (kept.item.kind === 'ask')
    answer(w, kept.item.from, failure('unavailable', `${kept.item.name} was kept and ${why}`))
  else w.out.push({ kind: 'trace', about: 'dropped', line: `${kept.ref}: ${kept.item.type} was kept and ${why}` })
}

/** Record loss of the outcome separately from aborting the signal. */
const discard = (w: Working, id: number): void => {
  ;(w.discarded ??= []).push(id)
}

/** Tells a piece of work to stop, where nothing has yet. */
const abort = (w: Working, id: number): void => {
  const work = w.cfg.work.find((work) => work.id === id)
  if (work === undefined || work.aborted) return
  w.out.push({ kind: 'abort', id })
  w.cfg = { ...w.cfg, work: w.cfg.work.map((other) => (other === work ? { ...work, aborted: true } : other)) }
}

/**
 * Runs the `exit` of the state the running state at `ref` entered as `entry`, as a handler of its own. The running
 * state is as it was while it was there.
 */
const exit = (w: Working, ref: string, entry: number): void => {
  if (w.refusing) return
  const r = current(w, ref)
  const depth = r.entered.indexOf(entry)
  if (depth < 0) return
  const fn = decl(must(defsOn(r.def, r.path)[depth]), 'exit')
  if (fn === undefined) return
  const record = { ref, kind: 'exit', name: r.path.slice(0, depth).join('.') } as const
  handle(w, record, () => within(w, ref, depth, (scope) => void fn(scope), { leaving: true }))
}

/** A teardown under way: it gives each teardown it waits for, and goes on once that one is done. */
type Teardown = Generator<Teardown, void>

/**
 * Carries a teardown out, with each one it waits for. What waits is kept in a list and not on the stack, so however
 * deep states started states, none of it is too deep to take down.
 */
const takeDown = (first: Teardown): void => {
  const waiting = [first]
  for (let now = waiting.at(-1); now !== undefined; now = waiting.at(-1)) {
    const next = now.next()
    if (next.done === true) waiting.pop()
    else waiting.push(next.value)
  }
}

/** What one exit has given back so far: the last that waits for an update, and the last of all. */
interface Leaving {
  tail?: number
  last?: number
}

/**
 * Takes down what the entries in `leaving` of the running state at `ref` own, innermost first: the states each
 * started are stopped, its exits run, timers are taken back, standing work is dropped, what is held is released,
 * and what was kept for the states under it ends. The writes given up are added to `gaveUp`.
 */
function* leave(
  w: Working,
  ref: string,
  leaving: readonly number[],
  stopping: boolean,
  gaveUp: string[],
  order: Leaving = {},
): Teardown {
  for (const entry of leaving) {
    // What it declared ends with it, and the states it started first: they are inside it
    for (const declared of w.cfg.decls.filter((declared) => declared.entry === entry)) {
      for (const live of declared.live) {
        if (declared.kind === 'follows') unfollow(w, live.id)
        if (declared.kind !== 'starts') continue
        const child = current(w, must(live.ref))
        yield stopping ? stopState(w, child, gaveUp, order) : stopAlone(w, child, order)
      }
    }
    w.cfg = { ...w.cfg, decls: w.cfg.decls.filter((declared) => declared.entry !== entry) }

    exit(w, ref, entry)

    for (const timer of w.cfg.timers.filter((timer) => timer.entry === entry)) {
      untimer(w, timer.id)
    }
    w.cfg = { ...w.cfg, timers: w.cfg.timers.filter((timer) => timer.entry !== entry) }

    // Oldest first: what waited for a slot is as old as the call or the read that made it
    const dropped = w.cfg.work.filter((work) => work.entry === entry && work.flying).sort((a, b) => a.id - b.id)
    for (const work of dropped) {
      // Work dropped just now may have been what asked for it
      if (!w.cfg.work.some((other) => other.id === work.id)) continue
      discard(w, work.id)
      abort(w, work.id)
      gone(w, (_from, by) => by === work.id, workEnded)
      if (work.kind === 'answer') {
        const what = `${work.where}'s answer ${work.name}`
        if (stopping) gaveUp.push(what)
        // Work this step launched is taken back below and never runs, so no `done` of it is missed
        else if (!begunHere(w, work.id)) {
          defect(
            w,
            `${work.where} was left before the work of its answer ${work.name} had settled, so its done will not run`,
            {
              ref: work.ref,
              inStep: true,
            },
          )
        }
        // Its asker as it is now: work dropped earlier in this leaving may have been it, and was told then
        const from = w.cfg.work.find((other) => other.id === work.id)?.from
        if (from !== undefined) {
          answer(w, from, failure('abandoned', `${work.where} was left before ${work.name} had settled`))
        }
      } else if (work.kind === 'write') gaveUp.push(`${work.where}'s write`)
    }
    w.cfg = {
      ...w.cfg,
      // Dropped work answers nobody: its asker, if it had one, was told just now
      work: w.cfg.work.map((work) =>
        work.entry === entry && work.flying ? { ...work, flying: false, from: undefined } : work,
      ),
      // A call waiting for a slot was never launched, and is owed nothing
      waiting: w.cfg.waiting.filter((waiting) => waiting.entry !== entry),
    }
    // Nor is work this step launched: a step that leaves the state of its own work takes it back
    for (const work of dropped) unlaunch(w, work.id)

    // Acquisitions are aborted in declaration order. A success moved its record to the end of the
    // list, so the remaining instances are released in acquisition order.
    const owned = w.cfg.holds.filter((hold) => hold.entry === entry)
    const opening = owned.filter((hold) => !hold.obtained).sort((a, b) => a.slot - b.slot)
    for (const hold of [...opening, ...owned.filter((hold) => hold.obtained)]) {
      const { failure } = hold
      // Whoever stops it is told what an earlier failure left uncertain, though nothing of it may be owed now
      if (stopping && failure?.blocked && (failure.phase === 'release' || uncertain(failure.cause)))
        gaveUp.push(unreturned(hold))
      // Whether what is given back after it has to wait for it. A private one given back already was never lent
      const { kind } = hold.phase
      const there = kind === 'held' || kind === 'updating' || (kind === 'releasing' && announced(hold.declared))
      // One entered in this step has had nothing of it said, whether or not its args gave what to acquire it with
      if (hold.slot > w.since) {
        w.withdrawn.push(hold.id)
        removeHold(w, hold)
      } else if (hold.phase.kind === 'updating' || (order.tail !== undefined && hold.phase.kind === 'held')) {
        decideHold(w, { ...hold, retirement: hold.retirement ?? w.because, left: true, after: order.tail }, order.last)
        order.tail = hold.id
      } else {
        decideHold(w, { ...hold, retirement: hold.retirement ?? w.because, left: true }, there ? order.last : undefined)
      }
      if (there) order.last = hold.id
    }

    for (const kept of w.cfg.kept.filter((kept) => kept.parent === entry))
      endKept(w, kept, 'the state it was kept under was left')
    w.cfg = { ...w.cfg, kept: w.cfg.kept.filter((kept) => kept.parent !== entry) }
  }
}

// An awaitable is identified during capture. Probing a caller's `then` could run a getter or observe
// a different value on a second inspection.
const capture = <T>(
  w: Working,
  input: T,
  root: string | undefined,
  field: string,
  message: string,
  adapter?: Adapter,
  parent?: object,
): Captured<T> => {
  if (typeof input === 'function' && typeof Object.getOwnPropertyDescriptor(input, 'then')?.value === 'function')
    throw new Refused(message)
  try {
    return w.history.take(input, root, adapter, parent)
  } catch (error) {
    if (isRefused(error) && error.asyncAt === field) throw new Refused(message)
    throw error
  }
}

const captureArgs = (w: Working, input: unknown, subject: string, starts = false): Captured => {
  const args = capture(w, input, 'args', 'args', `${subject} is synchronous, and gives what could be awaited`)
  if (starts && !table(args)) throw new Error('its args gives what is not the fields of a state')
  return args
}

/** What `args` makes of a state's data, or how it failed: a defect, and the declaration asks for nothing. */
const argsOf = (
  w: Working,
  r: Running,
  depth: number,
  what: string,
  args: ((data: Data) => unknown) | undefined,
): { readonly input: unknown; readonly failed?: undefined } | { readonly failed: WorkFailure } => {
  if (args === undefined) return { input: undefined }
  try {
    const input = args(visible(r, depth))
    return { input: captureArgs(w, input, `the args of ${what}`) }
  } catch (error) {
    const failed = selectFailure(error)
    defect(
      w,
      `${whereOf(r.ref, r.path.slice(0, depth))}: the args of its ${what} threw, so it was not started: ${failed.message}`,
      {
        ref: r.ref,
        ...(isRefused(error) ? {} : { error }),
        inStep: true,
      },
    )
    return { failed }
  }
}

/** Why there is nothing to acquire with, as whoever would borrow it is told. Its defect says the same: it is read once. */
const selectFailure = (error: unknown): WorkFailure =>
  Object.freeze({ kind: 'failed', message: textOf(error), ...(isRefused(error) ? {} : { error }) })

/** The fields a changing hold is selected from, as they are now. */
const valuesOf = (state: Running, hold: HoldEntry): readonly unknown[] =>
  (hold.declared.from ?? []).map((field) => state.data[field])
const sameValues = (a: readonly unknown[], b: readonly unknown[] | undefined): boolean =>
  b !== undefined && a.every((value, i) => Object.is(value, b[i]))

/**
 * What work declared at `depth` may borrow, as its input is chosen: every hold of its state and those above it that is
 * not private. One whose fields were changed since it was selected is bound to what they hold now.
 */
const bindings = (w: Working, r: Running, depth: number): Bindings => {
  const path = r.entered.slice(0, depth + 1)
  const seen = w.cfg.holds.filter((hold) => path.includes(hold.entry) && !hold.declared.private)
  if (seen.length === 0) return undefined
  return seen.map((hold) => {
    const { name, slot, revision } = hold
    const values = valuesOf(r, hold)
    if (!hold.declared.from?.length || sameValues(values, hold.values)) return { name, slot, revision }
    return { name, slot, revision: 0, values }
  })
}

/**
 * Gives what this step bound to fields it had changed the revision that was selected of them in the end. Where they
 * hold something else by then, that selection was never made: it is superseded, whatever its args would have been.
 */
const bindFinal = (w: Working): void => {
  const final = (borrows: Bindings): Bindings =>
    borrows?.map((bound) => {
      const { name, slot, values } = bound
      if (values === undefined) return bound
      const hold = w.cfg.holds.find((one) => one.slot === slot)
      return { name, slot, revision: hold && sameValues(values, hold.values) ? hold.revision : 0 }
    })
  /** The list as it is where nothing in it was bound so: a step that did nothing gives back what it was given. */
  const each = <T extends { readonly borrows?: unknown }>(list: readonly T[]): readonly T[] => {
    const open = (one: T): boolean => (one.borrows as Bindings)?.some((bound) => bound.values) ?? false
    return list.some(open)
      ? list.map((one) => (open(one) ? { ...one, borrows: final(one.borrows as Bindings) } : one))
      : list
  }
  const waiting = each(w.cfg.waiting)
  if (waiting !== w.cfg.waiting) w.cfg = { ...w.cfg, waiting }
  for (const d of w.cfg.decls) {
    const [wanted, live] = [each(d.wanted), each(d.live)]
    if (wanted !== d.wanted || live !== d.live) setDecl(w, d, { wanted, live })
  }
  const launches = w.out.flatMap((output) => (output.kind === 'launch' ? [output] : []))
  const bound = each(launches)
  for (const [i, launch] of launches.entries()) w.out[w.out.indexOf(launch)] = must(bound[i])
}

/** How a launch says what its work may borrow. */
const borrowing = (borrows: Bindings): { readonly borrows?: Borrows } =>
  borrows === undefined ? {} : { borrows: borrows as unknown as Borrows }

/** A move a `setup` gave, made once everything its move enters has been entered: by the state it was entered as. */
interface SetupMove {
  readonly entry: number
  /** The state whose `setup` gave it, by its path. */
  readonly path: string
  readonly where: string
  readonly change: Taken
}

/**
 * Starts what the state at `depth` declares for as long as it is active, then runs its `setup`. A change of its
 * fields the `setup` gives is made at once; a move it gives is handed back, to be made once the entering is whole.
 */
const enter = (w: Working, ref: string, depth: number): SetupMove | undefined => {
  const r = current(w, ref)
  const def = must(defsOn(r.def, r.path)[depth])
  const entry = must(r.entered[depth])
  const where = whereOf(ref, r.path.slice(0, depth))

  for (const [name, hold] of Object.entries(decl(def, 'holds') ?? {})) {
    // A changing hold reserves its position now. Only the final data of the step supplies its input.
    const changing = !!hold.from?.length
    const made = changing ? { input: undefined } : argsOf(w, r, depth, `hold ${name}`, hold.args)
    // What no work can ask for is not kept to say why it is not there
    if (made.failed && hold.private) continue
    const id = nextId(w)
    const waits = changing || made.failed !== undefined
    const target = { revision: 1, input: undefined, because: w.because }
    w.cfg = {
      ...w.cfg,
      holds: [
        ...w.cfg.holds,
        {
          slot: id,
          origin: w.because,
          id,
          run: r.run,
          ref,
          entry,
          where,
          name,
          declared: hold,
          phase: waits ? { kind: 'empty' } : { kind: 'acquiring', requested: target, superseded: false },
          left: false,
          retiring: false,
          values: undefined,
          revision: changing ? 0 : 1,
          target: waits ? undefined : target,
          failure: undefined,
          invalid: made.failed,
          obtained: false,
          line: r.line,
          owner: r.owner,
        },
      ],
    }
    if (made.failed) continue
    w.out.push({
      kind: 'acquire',
      hold: id,
      ref,
      fn: hold.acquire,
      input: made.input,
      release: hold.release,
      ...(!hold.private && { fixed: true as const }),
      ...causedBy(w.because),
    })
  }

  for (const kind of ['write', 'run'] as const) {
    const declared = decl(def, kind)
    if (declared === undefined) continue
    const made = argsOf(w, r, depth, kind, declared.args)
    if (made.failed) continue
    const id = nextId(w)
    w.cfg = {
      ...w.cfg,
      work: [
        ...w.cfg.work,
        {
          id,
          run: r.run,
          ref,
          entry,
          where,
          kind,
          name: kind,
          key: undefined,
          line: r.line,
          owner: r.owner,
          flying: true,
          aborted: false,
          from: undefined,
          args: undefined,
          input: made.input,
          by: undefined,
          chain: [],
          step: w.number,
          forward: undefined,
        },
      ],
    }
    w.out.push({
      kind: 'launch',
      work: id,
      ref,
      fn: declared.work,
      input: made.input,
      ...borrowing(bindings(w, r, depth)),
    })
  }

  // What it declares to follow from its data is asked once the step has handled everything
  for (const kind of ['starts', 'follows', 'loads'] as const) {
    for (const name of Object.keys(decl(def, kind) ?? {})) {
      const declared: Decl = {
        ...(kind === 'starts' && w.because.length && { origin: w.because }),
        run: r.run,
        ref,
        entry,
        kind,
        name,
        values: undefined,
        wanted: [],
        live: [],
        dirty: true,
      }
      w.cfg = { ...w.cfg, decls: [...w.cfg.decls, declared] }
    }
  }

  const setup = decl(def, 'setup')
  if (setup === undefined) return undefined
  const change = changeOf(
    w,
    within(w, ref, depth, (scope) => forStep(setup)(scope)),
  )
  if (change === undefined) return undefined
  if (change.at === undefined) return void make(w, ref, change)
  return { entry, path: r.path.slice(0, depth).join('.'), where, change }
}

/** A no-op assignment never takes over the cause of an earlier change. */
const writeOf = (w: Working, r: Running, give: Fields) => ({
  fields: Object.keys(give).filter((field) => !Object.is(r.data[field], give[field])),
  because: w.because,
  since: w.cfg.ids,
})

/**
 * Puts a running state on a path: the states at depths up to `keep` stay as they are, those below are left, and
 * `target` is entered from there. Nothing is changed before all of that is known to be allowed. Each compound state
 * then starts in the state its `initial` names, read once that state is entered, so from the fields its `setup`
 * changed.
 */
const place = (
  w: Working,
  r: Running,
  keep: number,
  target: readonly string[],
  give: Fields,
  starting: boolean,
): void => {
  const data: Fields = {}
  const declared = new Set<string>()
  const touched = new Set<string>(Object.keys(give))
  const path: string[] = []
  const defs: Def[] = []

  const add = (def: Def): void => {
    const depth = defs.length
    defs.push(def)
    const names = fieldsOf(def)
    if (depth > keep) w.history.primeDefaults(names, decl(def, 'data'), give, given)
    for (const field of names) {
      declared.add(field)
      if (depth > keep) touched.add(field)
      const value = lists(give, field)
        ? give[field]
        : depth <= keep
          ? r.data[field]
          : w.history.defaults(must(decl(def, 'data'))[field])
      if (value === given) throw new Refused(`${whereOf(r.ref, path)} is entered without its field ${field}`)
      data[field] = value
    }
  }

  let def = r.def
  add(def)
  for (const name of target) {
    const child = own(decl(def, 'states'), name)
    if (child === undefined) throw new Refused(`${whereOf(r.ref, path)} has no state ${name}`)
    def = child
    path.push(name)
    add(def)
  }

  const leaving = r.entered.slice(keep + 1).reverse()
  const held = w.cfg.work.find((work) => work.kind === 'write' && leaving.includes(work.entry))
  if (held !== undefined)
    throw new Refused(`${held.where} is left only by its write's done, and its write has not settled`)

  for (const state of defsOn(r.def, r.path).slice(keep + 1)) for (const field of fieldsOf(state)) touched.add(field)

  const entered = r.entered.slice(0, keep + 1)
  while (entered.length < defs.length) entered.push(nextId(w))
  w.changes.push({
    ref: r.ref,
    fields: [...touched],
    moved: true,
    ...(w.cfg.holds.length && { write: writeOf(w, r, give) }),
  })

  // What is left is taken down while the state is still on the path it leaves, so that its exits see it there
  takeDown(leave(w, r.ref, leaving, false, []))
  setRunning(w, { ...r, path, entered, data: freezeOwned(reader, data), moves: starting ? 0 : r.moves + 1 }, r.ref)
  if (!starting) dirtyDecls(w, r, Object.keys(give))
  const moved: SetupMove[] = []
  for (let depth = keep + 1; depth < defs.length; depth++) {
    const move = enter(w, r.ref, depth)
    if (move !== undefined) moved.push(move)
  }
  for (;;) {
    const states = decl(def, 'states')
    if (states === undefined) break
    const now = current(w, r.ref)
    const initial = decl(def, 'initial')
    const name: unknown = typeof initial === 'function' ? initial(now.data) : initial
    const child = typeof name === 'string' ? own(states, name) : undefined
    if (child === undefined)
      throw new Refused(`${whereOf(r.ref, now.path)} starts in ${String(name)}, which is not one of its states`)
    def = child
    const into = [...now.path, name as string]
    const fields: Fields = { ...now.data }
    const names = fieldsOf(def)
    w.history.primeDefaults(names, decl(def, 'data'), give, given)
    for (const field of names) {
      declared.add(field)
      const value = lists(give, field) ? give[field] : w.history.defaults(must(decl(def, 'data'))[field])
      if (value === given) throw new Refused(`${whereOf(r.ref, into)} is entered without its field ${field}`)
      fields[field] = value
    }
    w.changes.push({ ref: r.ref, fields: fieldsOf(def), moved: true })
    setRunning(
      w,
      { ...now, path: into, entered: [...now.entered, nextId(w)], data: freezeOwned(reader, fields) },
      r.ref,
    )
    const move = enter(w, r.ref, into.length)
    if (move !== undefined) moved.push(move)
  }
  for (const field of Object.keys(give)) {
    if (!declared.has(field))
      throw new Refused(`no state on ${whereOf(r.ref, current(w, r.ref).path)} declares the field ${field}`)
  }
  makeSetupMoves(w, r.ref, moved)
}

/**
 * Makes the moves the `setup`s of the states a move entered gave, the outermost first: one an earlier move left is
 * not made. They are made from a list rather than by recursion, so the budget, and not the stack, bounds how many:
 * a move made among them puts what its own entering gave in front, and so is made whole before the next.
 */
const makeSetupMoves = (w: Working, ref: string, moved: SetupMove[]): void => {
  if (w.setupMoving !== undefined) {
    w.setupMoving.unshift(...moved)
    return
  }
  w.setupMoving = moved
  try {
    for (let next = moved.shift(); next !== undefined; next = moved.shift()) {
      const { entry, path, where, change } = next
      if (!current(w, ref).entered.includes(entry)) {
        w.out.push({
          kind: 'trace',
          about: 'dropped',
          line: `${where}: the move its setup gave was not made, since a move given as the states were entered left it first`,
        })
        continue
      }
      if (w.setupMoves >= w.cfg.limits.budget) {
        throw new Refused(
          `the states it entered moved as they were entered ${w.setupMoves} times, the step's budget, and ${where} would move again`,
        )
      }
      w.setupMoves++
      w.count++
      // Logged as an exit is, by the state whose setup gave it, before what making it enters gives: a move that fails
      // fails the handler that made it, which takes this back with the rest
      w.handled.push({ ref, kind: 'entered', name: path, outcome: 'ok' })
      make(w, ref, change)
    }
  } finally {
    w.setupMoving = undefined
  }
}

/** A change a handler returned, read and frozen: where it moves, if it moves, and the fields it gives. */
interface Taken {
  readonly at: unknown
  readonly give: Fields
}

const readChange = (change: Envelope, data: Checked): Taken => {
  const at = change.at
  if (data !== undefined && !table(data)) throw new Refused('the data of a change is its fields')
  return { at, give: data === undefined ? DECLARED_NO_ARGS : assignments(change, at, data as Fields) }
}

const changeOf = (w: Working, next: Next | void): Taken | undefined => {
  if (next === undefined) return undefined
  const change = unpack(next)
  const data = w.history.take(change.data, 'data', change.access())
  return readChange(change, data)
}

/** Makes the change a handler returned, or throws `Refused` having made none of it. */
const apply = (w: Working, ref: string, next: Next | void): void => {
  const change = changeOf(w, next)
  if (change !== undefined) make(w, ref, change)
}

/** Makes a change that was taken, or throws `Refused` having made none of it. */
const make = (w: Working, ref: string, { at, give }: Taken): void => {
  const r = current(w, ref)

  if (at === undefined) {
    const fields = Object.keys(give)
    if (fields.length === 0) return
    const declared = defsOn(r.def, r.path).flatMap(fieldsOf)
    const data: Fields = { ...r.data }
    for (const field of fields) {
      if (!declared.includes(field))
        throw new Refused(`no state on ${whereOf(ref, r.path)} declares the field ${field}`)
      const value = give[field]
      if (value === given) throw new Refused(`the field ${field} is set to the mark for a field that must be given`)
      data[field] = value
    }
    setRunning(w, { ...r, data: freezeOwned(reader, data) }, ref)
    dirtyDecls(w, r, fields)
    w.changes.push({ ref, fields, moved: false, ...(w.cfg.holds.length && { write: writeOf(w, r, give) }) })
    return
  }

  if (typeof at !== 'string') throw new Refused('the at of a change is a path')
  const target = at === '' ? [] : at.split('.')
  if (target.length === 0) throw new Refused('the root is left only by a stop')
  let keep = 0
  while (keep < target.length && keep < r.path.length && target[keep] === r.path[keep]) keep++
  // A state the path is in or under is left and entered again
  if (keep === target.length) keep = target.length - 1
  place(w, r, keep, target, give, false)
}

// ---- Calls, and what waits for a slot ----

/** The declaration a call or a read is made from, with the state that declares it, or nothing once that is left. */
const slotted = (
  w: Working,
  ref: string,
  entry: number,
  kind: 'call' | 'load',
  name: string,
): { r: Running; depth: number; declared: Call | Loads } | undefined => {
  const r = w.cfg.running[ref]
  const depth = r === undefined ? -1 : r.entered.indexOf(entry)
  if (r === undefined || depth < 0) return undefined
  const declared = own<Call | Loads>(
    decl(must(defsOn(r.def, r.path)[depth]), kind === 'call' ? 'calls' : 'loads'),
    name,
  )
  return { r, depth, declared: must(declared) }
}

/**
 * Launches what waits for a slot of one declaration, in the order it waits, while fewer of it are in flight than
 * its concurrency allows. Without one, everything waiting is launched.
 */
const fill = (w: Working, ref: string, entry: number, kind: 'call' | 'load', name: string): void => {
  const found = slotted(w, ref, entry, kind, name)
  if (found === undefined) return
  const { r, depth, declared } = found
  const limit = declared.concurrency ?? Number.POSITIVE_INFINITY
  for (;;) {
    const flying = w.cfg.work.filter(
      (work) => work.entry === entry && work.kind === kind && work.name === name && work.flying,
    ).length
    const next = w.cfg.waiting.find((one) => one.entry === entry && one.kind === kind && one.name === name)
    if (next === undefined || flying >= limit) return
    const work: WorkEntry = {
      id: next.id,
      run: r.run,
      ref,
      entry,
      where: whereOf(ref, r.path.slice(0, depth)),
      kind,
      name,
      key: next.key,
      line: r.line,
      owner: r.owner,
      flying: true,
      aborted: false,
      from: undefined,
      args: next.input,
      input: next.given,
      by: undefined,
      chain: [],
      step: w.number,
      forward: undefined,
    }
    w.cfg = { ...w.cfg, waiting: w.cfg.waiting.filter((one) => one !== next), work: [...w.cfg.work, work] }
    w.out.push({
      kind: 'launch',
      work: next.id,
      ref,
      fn: declared.work,
      input: next.given,
      ...borrowing(next.borrows),
    })
  }
}

/** Puts a call or a read in line for a slot of its declaration, and launches what there is a slot for. */
const queue = (w: Working, waiting: Waiting): void => {
  w.cfg = { ...w.cfg, waiting: [...w.cfg.waiting, waiting] }
  fill(w, waiting.ref, waiting.entry, waiting.kind, waiting.name)
}

/** Drops work in flight: it is told to stop, answers nobody, and is only waited for from here. */
const drop = (w: Working, dropped: readonly WorkEntry[]): void => {
  for (const work of dropped) {
    discard(w, work.id)
    abort(w, work.id)
    gone(w, (_from, by) => by === work.id, workEnded)
  }
  const ids = dropped.map((work) => work.id)
  w.cfg = { ...w.cfg, work: w.cfg.work.map((work) => (ids.includes(work.id) ? { ...work, flying: false } : work)) }
}

/**
 * Takes calls or reads back. One this step launched has not left it, so it is not launched at all, and is owed
 * nothing: what a step takes back of its own is never run. One launched before is dropped.
 */
const takeBack = (w: Working, calls: readonly WorkEntry[]): void => {
  drop(w, calls)
  for (const work of calls) unlaunch(w, work.id)
}

/** Whether this step began what `id` names: its work, its timer, its hold or the view it follows. */
const begunHere = (w: Working, id: number): boolean =>
  w.out.some(
    (output) =>
      (output.kind === 'launch' && output.work === id) ||
      (output.kind === 'timer' && output.timer === id) ||
      (output.kind === 'acquire' && output.hold === id) ||
      (output.kind === 'follow' && output.follow === id),
  )

/** Forgets dropped work this step launched: it leaves the step neither launched nor aborted, and is owed nothing. */
const unlaunch = (w: Working, id: number): void => {
  if (!begunHere(w, id)) return
  w.withdrawn.push(id)
  settled(w, id, { ok: true, value: undefined })
}

/** Stops following a view: one this step began to follow is neither followed nor let go. */
const unfollow = (w: Working, id: number): void => {
  w.out.push({ kind: 'unfollow', follow: id })
  if (begunHere(w, id)) w.withdrawn.push(id)
}

/** Takes a timer back: one this step set is neither set nor taken back, so it never expires. */
const untimer = (w: Working, id: number): void => {
  w.out.push({ kind: 'untimer', timer: id })
  if (begunHere(w, id)) w.withdrawn.push(id)
}

/**
 * Does what handlers asked of calls since `from`, in the order they asked, once the handler has returned and its
 * change is made. A call whose state the change left is not made. What it throws, the handler has thrown.
 */
const dispatch = (w: Working, from: number): void => {
  for (const calling of w.calling.splice(from)) {
    const { ref, entry, name, key } = calling
    const found = slotted(w, ref, entry, 'call', name)
    if (found === undefined) {
      const did = calling.kind === 'call' ? 'called' : 'cancelled'
      w.out.push({ kind: 'trace', about: 'dropped', line: `${ref}: ${name} was ${did} by a state its handler left` })
      continue
    }
    const { r, depth } = found
    const declared = found.declared as Call
    // Without a key, a cancel is of every one of the name
    const mine = (one: { readonly entry: number; readonly name: string; readonly key: string | undefined }): boolean =>
      one.entry === entry && one.name === name && (key === undefined || one.key === key)
    const flying = w.cfg.work.filter((work) => work.kind === 'call' && work.flying && mine(work))
    const waiting = w.cfg.waiting.filter((one) => one.kind === 'call' && mine(one))
    if (calling.kind === 'call') {
      const held = declared.kind !== 'many' && flying.length + waiting.length > 0
      if (held && declared.whenPending !== 'restart') {
        const which = key === undefined ? name : `${name} for ${key}`
        w.out.push({
          kind: 'trace',
          about: 'ignored',
          line: `${whereOf(ref, r.path.slice(0, depth))}: ${which} is in flight, so it was not called again`,
        })
        continue
      }
      const { args } = declared
      const made = args === undefined ? calling.input : args(calling.input, visible(r, depth), key)
      const given = captureArgs(w, made, `the args of ${name}`)
      if (held) {
        takeBack(w, flying)
        w.cfg = { ...w.cfg, waiting: w.cfg.waiting.filter((one) => !waiting.includes(one)) }
      }
      const borrows = calling.borrows ?? bindings(w, r, depth)
      queue(w, { id: nextId(w), kind: 'call', ref, entry, name, key, input: calling.input, given, borrows })
      continue
    }
    takeBack(w, flying)
    w.cfg = { ...w.cfg, waiting: w.cfg.waiting.filter((one) => !waiting.includes(one)) }
    fill(w, ref, entry, 'call', name)
  }
}

/** How often a load is asked again, and whether it waits before its first read, where it is. */
const pollOf = (loads: Loads): { readonly ms: number; readonly after: boolean } | undefined => {
  const every = loads.every
  if (every === undefined) return undefined
  return typeof every === 'number' ? { ms: every, after: false } : { ms: every.ms, after: every.first === 'after' }
}

/** Sets the timer that asks a read again. */
const poll = (w: Working, d: Decl, key: string | undefined, ms: number): void => {
  const id = nextId(w)
  w.cfg = {
    ...w.cfg,
    timers: [...w.cfg.timers, { id, entry: d.entry, ref: d.ref, name: d.name, key, poll: true, step: w.number }],
  }
  w.out.push({ kind: 'timer', timer: id, after: ms })
}

// ---- Handlers ----

/** What a scope is for, beyond its state: the ask its handler answers, or the leaving of its state. */
interface Purpose {
  readonly asked?: { readonly name: string; readonly args: unknown }
  readonly leaving?: true
}

/**
 * Runs `body`, a handler, with a scope for the state at `depth`, and ends the scope when it returns: before the
 * change it returned is made, so nothing the move calls can use it.
 */
function within<T>(
  w: Working,
  ref: string,
  depth: number,
  body: (scope: StepScope, answering: AnswerScope, finish: FinishResult) => T,
  purpose: Purpose = {},
): T {
  const r = current(w, ref)
  const where = whereOf(ref, r.path.slice(0, depth))
  /** What an exit is refused: it changes nothing of its state. */
  const stays = (what: string): void => {
    if (purpose.leaving) throw new Error(`${where}: an exit changes nothing of its state, so it ${what}`)
  }
  const alive = (): void => {
    if (!executing(invocation))
      throw new Error(`${where}: a scope was used after the handler it was given to had returned`)
  }
  /** The first thing the scope refused to do. A handler that was refused has failed, whether or not it caught it. */
  let broke: { readonly error: unknown } | undefined
  const held = <A extends unknown[], T>(does: (...args: A) => T) => {
    return (...args: A): T => {
      try {
        return does(...args)
      } catch (error) {
        if (executing(invocation)) broke ??= { error }
        throw error
      }
    }
  }
  const timerAt = (name: string): { arm: Arm; entry: number } => {
    const now = current(w, ref)
    const defs = defsOn(now.def, now.path)
    for (let d = Math.min(depth, defs.length - 1); d >= 0; d--) {
      const arm = own(decl(must(defs[d]), 'arms'), name)
      if (arm !== undefined) return { arm, entry: must(now.entered[d]) }
    }
    throw new Error(`${where}: no timer ${name} is declared on it or above it`)
  }
  const callAt = (name: string): { call: Call; entry: number } => {
    const now = current(w, ref)
    const defs = defsOn(now.def, now.path)
    for (let d = Math.min(depth, defs.length - 1); d >= 0; d--) {
      const call = own(decl(must(defs[d]), 'calls'), name)
      if (call !== undefined) return { call, entry: must(now.entered[d]) }
    }
    throw new Error(`${where}: it calls no ${name}, and nor does a state above it`)
  }
  /**
   * What is declared for each key is named with a key, which is text, and what is not with none. Where `every` is
   * allowed, one declared for each key may be named with none, which is every key.
   */
  const keyed = (what: string, each: boolean, key: unknown, every: boolean): void => {
    if (!each && key !== undefined) throw new Error(`${where}: ${what} is not one for each key, and is named with none`)
    if (each && (key === undefined ? !every : typeof key !== 'string'))
      throw new Error(`${where}: ${what} is one for each key, and is named with a key, which is text`)
  }
  /** The entry of the state, this one or one above it, that declares `name` under `kind`. */
  const declares = (kind: 'starts' | 'loads', name: string): number => {
    const now = current(w, ref)
    const defs = defsOn(now.def, now.path)
    for (let d = Math.min(depth, defs.length - 1); d >= 0; d--) {
      if (own<unknown>(decl(must(defs[d]), kind), name) !== undefined) return must(now.entered[d])
    }
    throw new Error(`${where}: it ${kind} no ${name}, and nor does a state above it`)
  }
  /** Takes back a timer: the one set for `key`, or, with none, every one of the name, in the order they were set. */
  const takeBack = (entry: number, name: string, key: string | undefined): void => {
    const set = w.cfg.timers.filter(
      (timer) =>
        !timer.poll && timer.entry === entry && timer.name === name && (key === undefined || timer.key === key),
    )
    if (set.length === 0) return
    w.cfg = { ...w.cfg, timers: w.cfg.timers.filter((timer) => !set.includes(timer)) }
    for (const timer of set) untimer(w, timer.id)
  }
  /** What a handler says is an event, or the handler has failed. */
  const said = (event: unknown) => {
    try {
      return eventOf(captureEmission(w.history, invocation, event, 'event'))
    } catch (error) {
      throw new Error(`${where}: what it said was not taken: ${textOf(error)}`)
    }
  }
  /** What a handler says, with the handler that said it. */
  const saying = (event: AnyEvent, type: string, inside: boolean): Item => ({
    kind: 'event',
    event,
    type,
    inside,
    cause: w.doing,
    because: w.because,
  })
  const scope: StepScope = {
    ref,
    at: r.path.join('.'),
    data: visible(r, depth),
    snapshot: valueOf(w.cfg, r),
    now: w.now,
    read: held((at: string) => {
      alive()
      if (typeof at !== 'string' || (at !== ref && !at.startsWith(`${ref}/`)))
        throw new Error(`${where}: it reads itself and what runs under its address, and ${String(at)} is neither`)
      const there = w.cfg.running[at]
      return there === undefined ? undefined : valueOf(w.cfg, there)
    }),
    raise: held((event) => {
      alive()
      const { event: captured, type } = said(event)
      w.queue.push({ ref, item: saying(captured, type, true) })
    }),
    tell: held((to: string | Peer | Root, event) => {
      alive()
      const { event: captured, type } = said(event)
      if (typeof to === 'string') {
        w.queue.push({ ref: to, item: saying(captured, type, false) })
        return
      }
      // Read once: what is told is a state by its address or as a root, or a peer by its name, and each is text
      const target = targetOf(to)
      if (target === undefined) throw new Error(`${where}: what it told is neither an address, a peer nor a root`)
      if ('peer' in target) {
        const out: Output = { kind: 'send', peer: target.peer, event: captured }
        w.sendNames.set(out, type)
        w.out.push(out)
        return
      }
      w.queue.push({ ref: target.root, item: { ...saying(captured, type, false), root: true } })
    }),
    arm: held((name, ms, key) => {
      alive()
      stays('sets no timer')
      const { arm, entry } = timerAt(name)
      keyed(`the timer ${name}`, arm.each === true, key, false)
      const after = ms ?? arm.after
      if (typeof after !== 'number' || !Number.isFinite(after) || after < 0) {
        throw new Error(`${where}: the timer ${name} is set for ${String(after)}, which is not a time to wait`)
      }
      const set = w.cfg.timers.some(
        (timer) => !timer.poll && timer.entry === entry && timer.name === name && timer.key === key,
      )
      if (set && arm.whenArmed === 'ignore') return
      takeBack(entry, name, key)
      const id = nextId(w)
      w.cfg = { ...w.cfg, timers: [...w.cfg.timers, { id, entry, ref, name, key, poll: false, step: w.number }] }
      w.out.push({ kind: 'timer', timer: id, after })
    }),
    disarm: held((name, key) => {
      alive()
      stays('takes no timer back')
      const { arm, entry } = timerAt(name)
      keyed(`the timer ${name}`, arm.each === true, key, true)
      takeBack(entry, name, key)
    }),
    call: held((name, input, key) => {
      alive()
      const { call, entry } = callAt(name)
      keyed(`the call ${name}`, call.kind === 'each', key, false)
      // Resolve finished drafts now, before the handler can edit the input again.
      const captured = captureEmission(w.history, invocation, input, 'input')
      const now = current(w, ref)
      const borrows = call.args && !call.bare ? undefined : bindings(w, now, now.entered.indexOf(entry))
      w.calling.push({ kind: 'call', ref, entry, name, input: captured, key, borrows })
    }),
    cancel: held((name, key) => {
      alive()
      const { call, entry } = callAt(name)
      keyed(`the call ${name}`, call.kind === 'each', key, true)
      w.calling.push({ kind: 'cancel', ref, entry, name, input: undefined, key, borrows: undefined })
    }),
    report: held((event) => {
      alive()
      const { event: captured, type } = said(event)
      const starter = current(w, ref).starter
      if (starter !== undefined) w.queue.push({ ref: starter, item: saying(captured, type, true) })
      else {
        w.out.push({
          kind: 'trace',
          about: 'ignored',
          line: `${where}: no state started it, so ${type} was reported to nobody`,
        })
      }
    }),
    child: held((name, key) => {
      alive()
      declares('starts', name)
      return childRef(ref, name, key)
    }),
    reload: held((name, key) => {
      alive()
      stays('reloads nothing')
      if (key !== undefined && typeof key !== 'string')
        throw new Refused(`a key of ${name} is text, and it reloads none`)
      w.reloads.push({ entry: declares('loads', name), name, key })
    }),
  }
  const answering: AnswerScope = {
    ...scope,
    refuse: (kind: string, message: string, data?: Data) => {
      alive()
      return new Refusal(kind, message, data)
    },
    forward: held((to: string | Peer | Root) => {
      alive()
      const asked = must(purpose.asked)
      // Read once: what is asked is a state by its address or as a root, or a peer by its name, and each is text
      const target = typeof to === 'string' ? to : targetOf(to)
      if (target === undefined)
        throw new Error(`${where}: what it forwards to is neither an address, a peer nor a root`)
      return forwarding(target, asked.name, asked.args)
    }),
  }
  const invocation = scope.raise
  beginComposition(invocation)
  try {
    const made = body(scope, answering, (run, field) => resultOf(w.history, invocation, run, field, r.def))
    if (broke !== undefined) throw broke.error
    return purpose.asked ? made : composedChange(invocation, made, r.def)
  } finally {
    endComposition(invocation)
  }
}

/** What a handled entry says of where what it handles came from: the handler of this step that said it, the input's origin. */
const told = (w: Working, item: Item): { cause?: number; origin?: unknown } => ({
  ...(item.kind === 'event' && item.cause !== undefined && item.cause.step === w.number
    ? { cause: must(w.places[item.cause.count]) }
    : {}),
  ...(item.origin === undefined ? {} : { origin: item.origin }),
})

/**
 * What a handler told or forwarded to that is no address, read once: a peer by its name, read first, or a state an
 * input started by its address, each text. What is neither is nothing.
 */
const targetOf = (to: unknown): Owned<Peer | Root> | undefined => {
  if (to === null || typeof to !== 'object') return undefined
  const peer: unknown = (to as { peer?: unknown }).peer
  if (typeof peer === 'string') return freezeOwned(reader, { peer })
  if (peer !== undefined) return undefined
  const root: unknown = (to as { root?: unknown }).root
  return typeof root === 'string' ? freezeOwned(reader, { root }) : undefined
}

const originOf = (input: { readonly origin?: unknown }): { origin?: unknown } =>
  input.origin === undefined ? {} : { origin: input.origin }

/** What was kept under a running state goes to the front of the queue, oldest first. Its path has just changed. */
const requeue = (w: Working, ref: string): void => {
  const r = w.cfg.running[ref]
  if (r === undefined) return
  const due = w.cfg.kept.filter((kept) => kept.run === r.run)
  if (due.length === 0) return
  w.cfg = { ...w.cfg, kept: w.cfg.kept.filter((kept) => !due.includes(kept)) }
  const behind = w.queue.splice(w.head)
  for (const kept of due) w.queue.push({ ref, item: kept.item })
  for (const queued of behind) w.queue.push(queued)
}

/**
 * Runs one handler in a unit of the store. If it throws, or the change it returns is refused, everything it did is
 * put back: the configuration, what it queued, what it would have sent, and through the unit the rows it wrote.
 */
const handle = (
  w: Working,
  record: Omit<Handled, 'outcome'>,
  body: () => void,
  failed?: (error: unknown, declared?: CaughtRefusal) => void,
): void => {
  w.count++
  const outer = { doing: w.doing, setupMoves: w.setupMoves, setupMoving: w.setupMoving }
  const doing: Cause = { step: w.number, count: w.count }
  w.doing = doing
  w.setupMoves = 0
  w.setupMoving = undefined
  try {
    run(w, record, body, failed)
  } finally {
    // A handler run inside another, an exit inside the one that moved, leaves the outer as it found it
    w.doing = outer.doing
    w.setupMoves = outer.setupMoves
    w.setupMoving = outer.setupMoving
  }
  w.places[doing.count] = w.handled.length - 1
}

const run = (
  w: Working,
  record: Omit<Handled, 'outcome'>,
  body: () => void,
  failed: ((error: unknown, declared?: CaughtRefusal) => void) | undefined,
): void => {
  const saved = {
    cfg: w.cfg,
    out: w.out.length,
    withdrawn: w.withdrawn.length,
    discarded: w.discarded?.length ?? 0,
    queue: w.queue.length,
    changes: w.changes.length,
    reloads: w.reloads.length,
    handled: w.handled.length,
    calling: w.calling.length,
  }
  const moves = w.cfg.running[record.ref]?.moves
  // What the handler threw is caught here as well as through the unit, so a unit that keeps it is not believed, and
  // nor is one that runs the handler other than once while it runs
  const thrown: { error?: unknown } = {}
  let threw = false
  let ran = false
  let returned = false
  try {
    w.unit(() => {
      // A call after the unit has returned is outside every step, and runs nothing
      if (returned) throw new Error('the store’s unit ran the handler after it had returned')
      if (ran) {
        threw = true
        thrown.error = new Error('the store’s unit ran the handler twice')
        throw thrown.error
      }
      ran = true
      try {
        body()
        dispatch(w, saved.calling)
      } catch (error) {
        threw = true
        thrown.error = error
        throw unitError(error)
      }
    })
  } catch (error) {
    if (!threw) thrown.error = error
    threw = true
  }
  returned = true
  if (!ran && !threw) {
    thrown.error = new Error('the store’s unit returned without running the handler')
    threw = true
  }
  if (threw) {
    w.cfg = saved.cfg
    w.out.length = saved.out
    w.withdrawn.length = saved.withdrawn
    if (w.discarded) w.discarded.length = saved.discarded
    // The log records even an attempted done. Only a handler that ran heard the failure.
    if (!ran && record.kind === 'done' && w.input.kind === 'settled') discard(w, w.input.work)
    w.queue.length = saved.queue
    w.changes.length = saved.changes
    w.reloads.length = saved.reloads
    w.handled.length = saved.handled
    w.calling.length = saved.calling
    const { error, declared } = caught(thrown.error)
    const refused = declared !== undefined || isRefused(error)
    w.handled.push({ ...record, outcome: refused ? 'refused' : 'threw' })
    if (failed !== undefined) failed(error, declared)
    else reportFailure(w, record, error)
    return
  }
  w.handled.push({ ...record, outcome: 'ok' })
  const after = w.cfg.running[record.ref]
  if (after !== undefined && after.moves !== moves) requeue(w, record.ref)
}

const reportFailure = (w: Working, record: Omit<Handled, 'outcome'>, error: unknown, why = textOf(error)): void => {
  const refused = isRefused(error)
  const how = refused ? 'returned a change that was refused' : 'threw'
  defect(w, `${record.ref}: the handler of ${record.kind} ${record.name} ${how}, and nothing it did was kept: ${why}`, {
    ref: record.ref,
    inStep: true,
    ...(refused ? {} : { error }),
  })
}

// A compound result is one graph. Do not commit the first half when an invalid value is
// found in the other half, and do not ask a common child for its descriptors twice.
const beside = (
  w: Working,
  name: 'answer' | 'prepared' | 'refusal',
  value: unknown,
  change?: Envelope,
  adapter?: Handover,
  parent?: object,
) => {
  const message =
    name === 'prepared'
      ? 'a handler is synchronous, and so is what it prepares'
      : 'a handler is synchronous, and so is what it answers with'
  if (change === undefined) return { value: capture(w, value, name, name, message, adapter, parent), change: undefined }
  const pair = capture(
    w,
    { [name]: value, data: change.data },
    undefined,
    name,
    message,
    change.access(adapter),
    parent,
  )
  return { value: pair[name], change: readChange(change, pair.data) }
}

// The exception itself is a control object. A user can still have replaced any of its fields.
const refusalOutcome = (
  w: Working,
  r: Refusal,
  adapter: Handover | undefined,
  ref?: string,
  next?: Envelope,
  parent?: object,
): Outcome => {
  const header = adapter?.header(r)
  const read = (key: string): unknown => {
    const field = header ? headerField(header, key) : Object.getOwnPropertyDescriptor(r, key)
    if (field !== undefined && !('value' in field)) throw new Refused(`a refusal reads ${key} through a getter`)
    return field?.value
  }
  const textField = (key: string): string => {
    const value = read(key)
    if (typeof value !== 'string') {
      w.history.fork().take(value, `refusal.${key}`, next?.access(adapter) ?? adapter, parent)
      throw new Refused(`refusal.${key} is not text`)
    }
    return value
  }
  const kind = textField('kind')
  const message = textField('message')
  const { value, change } = beside(w, 'refusal', read('data'), next, adapter, parent)
  if (change !== undefined) make(w, must(ref), change)
  return { ok: false, failure: w.history.own({ ...(value as Fields | undefined), kind, message }) }
}

/** What an ask ends with when its handler failed: the refusal it threw, or `failed` and a defect. */
const failedAsk = (w: Working, record: Omit<Handled, 'outcome'>, error: unknown, declared?: CaughtRefusal): Outcome => {
  if (declared) {
    try {
      return refusalOutcome(w, declared.refusal, declared.adapter)
    } catch (refused) {
      error = refused
    }
  }
  const why = textOf(error)
  reportFailure(w, record, error, why)
  return failure('failed', `${record.name} failed, and nothing it did was kept: ${why}`)
}

/** An ask a handler answers: what its answer waits for is launched with it. */
interface Asked {
  readonly name: string
  readonly args: unknown
  /** Whoever asked, until they leave. */
  readonly from: string | undefined
  readonly by: number | undefined
  /** The asks the work answers at the end of, this one last. */
  readonly chain: readonly string[]
  /** The entry of the state that answers it. */
  readonly entry: number
}

/** Launches the work an answer waits for: declared two-phase work, or a forwarded ask stored as plain data. */
const launchAnswer = (
  w: Working,
  ref: string,
  asked: Asked,
  fn: Work,
  input: unknown,
  borrows: Bindings,
  forward?: ForwardTarget,
): void => {
  const from = must(asked.from)
  const r = current(w, ref)
  const id = nextId(w)
  w.cfg = {
    ...w.cfg,
    work: [
      ...w.cfg.work,
      {
        id,
        run: r.run,
        ref,
        entry: asked.entry,
        where: whereOf(ref, r.path.slice(0, r.entered.indexOf(asked.entry))),
        kind: 'answer',
        name: asked.name,
        key: undefined,
        line: r.line,
        owner: r.owner,
        flying: true,
        aborted: false,
        from,
        args: asked.args,
        input,
        by: asked.by,
        chain: asked.chain,
        step: w.number,
        forward,
      },
    ],
  }
  // Its work answers the ask, so the launch names it: the host runs what settles it inside that ask's delivery
  w.out.push({
    kind: 'launch',
    work: id,
    ref,
    fn,
    input,
    asked: from,
    ...borrowing(borrows),
  })
  // The change made before this can have ended the work that asked
  if (asked.by !== undefined && !askerOf(w, asked.by)) gone(w, (_from, by) => by === asked.by, workEnded)
}

const ownData = (value: Forwarded & Checked, key: string): Checked => {
  const held = Object.getOwnPropertyDescriptor(value, key)
  if (held === undefined) throw new Refused(`a forwarded answer has no ${key}`)
  return held.value
}

const forwardTarget = (forwarded: Forwarded & Checked): ForwardTarget => {
  const rawTo = ownData(forwarded, 'to')
  const to = typeof rawTo === 'string' ? rawTo : targetOf(rawTo)
  if (to === undefined) throw new Refused('what it forwards to is neither an address, a peer nor a root')
  const ask = ownData(forwarded, 'ask')
  if (typeof ask !== 'string') throw new Refused('a forwarded answer’s ask is not text')
  const args = ownData(forwarded, 'args')
  const target = { to, ask, args }
  return freezeOwned(reader, target)
}

/**
 * What a handler of an ask returned, as the outcome it means, with any change beside it made, or `undefined` where
 * the answer forwards to another state or peer, which is launched.
 */
const conclude = (w: Working, ref: string, result: Result, asked: Asked): Outcome | undefined => {
  const { value, refusal, adapter } = result
  if (refusal) throw rollback(refusal, adapter)
  const next = result.change
  const payload = isAnswered(value)
    ? payloadOf(w.history, value.answer, result.control ?? value, next, adapter)
    : undefined
  if (payload?.refusal && isAnswered(value))
    return refusalOutcome(w, payload.refusal, payload.adapter, ref, next, result.control)
  const { value: answer, change } = isAnswered(value)
    ? beside(w, 'answer', payload?.value, next, payload?.adapter, result.control)
    : {
        value: capture(w, value, 'answer', 'answer', 'a handler is synchronous', adapter, result.control),
        change: undefined,
      }
  const target = isForwarded(answer) ? forwardTarget(answer) : undefined
  if (change !== undefined) make(w, ref, change)
  if (target !== undefined) {
    if (!current(w, ref).entered.includes(asked.entry))
      throw new Refused(`the change beside the forwarded answer to ${asked.name} left the state that answers it`)
    // Once whoever asked has gone the answer goes nowhere, so nobody is asked for it
    if (asked.from !== undefined) return void launchAnswer(w, ref, asked, FORWARD_WORK, target, undefined, target)
  }
  return { ok: true, value: answer }
}

// ---- Events and asks ----

const keep = (w: Working, r: Running, depth: number, queued: Queued): void => {
  const parent = depth === 0 ? r.run : must(r.entered[depth - 1])
  const where = whereOf(r.ref, r.path.slice(0, depth))
  const name = queued.item.kind === 'ask' ? queued.item.name : queued.item.type
  if (w.cfg.kept.filter((kept) => kept.parent === parent).length >= w.cfg.limits.keep) {
    if (queued.item.kind === 'ask') {
      answer(
        w,
        queued.item.from,
        failure('unavailable', `${where} keeps ${w.cfg.limits.keep} already and could not keep ${name}`),
      )
    }
    defect(w, `${where} keeps ${w.cfg.limits.keep} already, so ${name} was not kept`, { ref: r.ref })
    return
  }
  w.cfg = { ...w.cfg, kept: [...w.cfg.kept, { run: r.run, ref: r.ref, parent, item: queued.item }] }
  w.out.push({ kind: 'trace', about: 'kept', line: `${where} postpones ${name}` })
}

/** A generation can report throughout its lifetime. An update's report belongs to just one revision. */
const reporting = (w: Working, id: number, operation?: number): HoldEntry | undefined => {
  const hold = w.cfg.holds.find((item) => item.id === id)
  if (!hold || hold.left || hold.retiring || hold.phase.kind === 'empty' || hold.phase.kind === 'releasing')
    return undefined
  if (operation === undefined) return hold
  const { phase, revision } = hold
  if (phase.kind === 'updating' && !phase.superseded && phase.operation === operation) return hold
  if (phase.kind === 'held' && phase.applied?.operation === operation && phase.applied.revision === revision)
    return hold
  return undefined
}

const takeEvent = (w: Working, queued: Queued, item: Item & { kind: 'event' }): void => {
  const r = w.cfg.running[queued.ref]
  const type = item.type
  if (item.run !== undefined && (r === undefined || r.run !== item.run)) {
    w.out.push({ kind: 'trace', about: 'ignored', line: `${queued.ref}: the run named for ${type} has ended` })
    return
  }
  if (r === undefined) {
    w.out.push({ kind: 'trace', about: 'ignored', line: `${queued.ref}: nothing runs there to take ${type}` })
    return
  }
  if (item.root === true && r.starter !== undefined) {
    const line = `${queued.ref} was told ${type} as a state an input started, and ${r.starter} started it`
    return defect(w, `${line}, so it was not taken`, { ref: queued.ref })
  }
  if (item.hold !== undefined && !reporting(w, item.hold, item.operation)) {
    w.out.push({
      kind: 'trace',
      about: 'dropped',
      line: `${whereOf(r.ref, r.path)}: ${type} was reported by what it no longer holds`,
    })
    return
  }
  const defs = defsOn(r.def, r.path)
  for (let depth = defs.length - 1; depth >= 0; depth--) {
    const def = must(defs[depth])
    if (decl(def, 'postpones')?.includes(type)) return keep(w, r, depth, queued)
    const handler = (item.inside ? own(decl(def, 'internal'), type) : undefined) ?? own(decl(def, 'on'), type)
    if (handler === undefined) continue
    return handle(w, { ref: r.ref, kind: 'event', name: type, ...told(w, item) }, () =>
      apply(
        w,
        r.ref,
        within(w, r.ref, depth, (scope) => forStep(handler)(item.event, scope)),
      ),
    )
  }
  w.out.push({ kind: 'trace', about: 'ignored', line: `${whereOf(r.ref, r.path)} does not handle ${type}` })
}

const takeAsk = (w: Working, queued: Queued, item: Item & { kind: 'ask' }): void => {
  // The work that asked can have ended since: while this was kept, or by what the step handled before it
  if (item.by !== undefined && !askerOf(w, item.by)) return answer(w, item.from, workEnded(item.name))
  const r = w.cfg.running[queued.ref]
  if (item.run !== undefined && (r === undefined || r.run !== item.run))
    return answer(
      w,
      item.from,
      failure('unavailable', `the run named at ${queued.ref} to answer ${item.name} has ended`),
    )
  if (r === undefined)
    return answer(w, item.from, failure('unavailable', `nothing runs at ${queued.ref} to answer ${item.name}`))
  if (item.root === true && r.starter !== undefined) {
    const line = `${queued.ref} was asked ${item.name} as a state an input started, and ${r.starter} started it`
    return answer(w, item.from, failure('unavailable', line))
  }
  const defs = defsOn(r.def, r.path)
  for (let depth = defs.length - 1; depth >= 0; depth--) {
    const def = must(defs[depth])
    if (decl(def, 'postpones')?.includes(item.name)) return keep(w, r, depth, queued)
    const answerer = own(decl(def, 'answers'), item.name)
    if (answerer === undefined) continue

    const record = { ref: r.ref, kind: 'ask', name: item.name, ...told(w, item) } as const
    const entry = must(r.entered[depth])
    const asked: Asked = {
      name: item.name,
      args: item.args,
      from: item.from,
      by: item.by,
      chain: [...item.chain, `${r.ref} ${item.name}`],
      entry,
    }
    const purpose = { asked }
    const ended: { outcome?: Outcome | undefined } = {}
    handle(
      w,
      record,
      () => {
        if (typeof answerer === 'function') {
          ended.outcome = conclude(
            w,
            r.ref,
            within(
              w,
              r.ref,
              depth,
              (_scope, answering, finish) => finish(() => forStep(answerer, 'answer')(item.args, answering), 'answer'),
              purpose,
            ),
            asked,
          )
          return
        }
        let input = item.args
        // What its input is chosen with, which a change beside it comes after
        const borrows = bindings(w, r, depth)
        const prepare = answerer.prepare
        if (prepare !== undefined) {
          const result = within(
            w,
            r.ref,
            depth,
            (_scope, answering, finish) => finish(() => forStep(prepare, 'prepared')(item.args, answering), 'prepared'),
            purpose,
          )
          const made = result.value
          if (result.refusal || isAnswered(made)) {
            ended.outcome = conclude(w, r.ref, result, asked)
            return
          }
          if (isPrepared(made)) {
            const pair = beside(w, 'prepared', made.input, result.change, result.adapter, result.control)
            if (pair.change !== undefined) make(w, r.ref, pair.change)
            input = pair.value
          } else {
            input = capture(w, made, 'prepared', 'prepared', 'a handler is synchronous', result.adapter)
            if (isForwarded(input)) {
              ended.outcome = conclude(w, r.ref, { value: input }, asked)
              return
            }
          }
          if (!current(w, r.ref).entered.includes(entry)) {
            throw new Refused(`the prepare of ${item.name} left the state that answers it`)
          }
        }
        launchAnswer(w, r.ref, asked, answerer.work, input, borrows)
      },
      (error, declared) => {
        ended.outcome = failedAsk(w, record, error, declared)
      },
    )
    if (ended.outcome !== undefined) answer(w, item.from, ended.outcome)
    return
  }
  answer(w, item.from, failure('unavailable', `${whereOf(r.ref, r.path)} does not answer ${item.name}`))
}

/** Whether the step has run as many handlers as it may. */
const spent = (w: Working): boolean => w.count >= w.cfg.limits.budget

/** The step is halted with more to handle: a defect, and what it had queued is dropped, so nothing halts it again. */
const halt = (w: Working): void => {
  w.halted = true
  defect(
    w,
    `the step ran ${w.count} handlers, and its budget is ${w.cfg.limits.budget}, so it was halted with more to handle`,
    {
      inStep: true,
    },
  )
  for (const { ref, item } of w.queue.slice(w.head)) {
    if (item.kind === 'ask') answer(w, item.from, failure('failed', `the step ${item.name} waited in was halted`))
    else
      w.out.push({
        kind: 'trace',
        about: 'dropped',
        line: `${ref}: ${item.type} was dropped with a halted step`,
      })
  }
  w.head = w.queue.length
}

/** Handles what the step has queued, until nothing is left or its budget is passed. */
const drain = (w: Working): void => {
  while (w.head < w.queue.length) {
    if (spent(w)) return halt(w)
    const queued = must(w.queue[w.head++])
    w.because = queued.item.kind === 'event' ? (queued.item.because ?? []) : []
    if (queued.item.kind === 'event') takeEvent(w, queued, queued.item)
    else takeAsk(w, queued, queued.item)
  }
}

// ---- What was launched comes back ----

/** Whether any work or anything held of a run, or of what it started, is still owed. */
const owes = (w: Working, run: number): boolean =>
  w.cfg.work.some((work) => work.line.includes(run)) || w.cfg.holds.some((hold) => hold.line.includes(run))

/** What is owed under the states of a run, by the runs it is owed under and whoever they belong to. */
interface Debt {
  readonly line: readonly number[]
  readonly owner: string | undefined
}

/** Whether a stop or a drain waits for something: a drain for all of its owner's, a stop for what the runs it covers left. */
const covers = (stopping: Pick<Stopping, 'owner' | 'runs'>, { line, owner }: Debt): boolean =>
  stopping.owner === undefined ? stopping.runs.some((run) => line.includes(run)) : stopping.owner === owner

/** Every stop and every drain that waits for something is told once that it was given up, or may not have ended. */
const giveUp = (w: Working, debt: Debt, what: string): void => {
  w.cfg = {
    ...w.cfg,
    stopping: w.cfg.stopping.map((stopping) =>
      covers(stopping, debt) && !stopping.gaveUp.includes(what)
        ? { ...stopping, gaveUp: [...stopping.gaveUp, what] }
        : stopping,
    ),
  }
}

/** A piece of work within its state: by what declares it, its key and its number. */
const workOf = ({ kind, name, key, id }: WorkEntry): string =>
  `${kind === 'write' || kind === 'run' ? kind : `${kind} ${name}`}${key === undefined ? '' : `[${key}]`} (work ${id})`
/** A hold within its state: by its name and which acquisition of it this is. */
const holdOf = ({ name, id }: HoldEntry): string => `hold ${name} (generation ${id})`
const unreturned = (hold: HoldEntry): string => `${hold.where}'s ${holdOf(hold)}, not confirmed given back`
const ofOwner = (owner: string | undefined): string => (owner === undefined ? '' : ` of owner ${owner}`)

/** Says a stop or a drain has finished, once nothing it waits for is still owed. */
const joined = (w: Working): void => {
  const departing = w.cfg.departing.filter(({ run }) => owes(w, run))
  if (departing.length < w.cfg.departing.length) w.cfg = { ...w.cfg, departing }
  for (const stopping of w.cfg.stopping) {
    const { owner } = stopping
    const theirs = (owed: Debt): boolean => covers(stopping, owed)
    if (w.cfg.work.some(theirs) || w.cfg.holds.some(theirs)) continue
    if (stopping.child) w.out.push({ kind: 'ended', ref: must(stopping.ref), gaveUp: stopping.gaveUp })
    else if (owner === undefined)
      w.out.push({ kind: 'stopped', ref: stopping.ref, gaveUp: stopping.gaveUp, ...stopping.request })
    else w.out.push({ kind: 'drained', owner, gaveUp: stopping.gaveUp, ...stopping.request })
    w.cfg = { ...w.cfg, stopping: w.cfg.stopping.filter((other) => other !== stopping) }
  }
}

const settled = (w: Working, id: number, outcome: WorkOutcome): void => {
  const work = w.cfg.work.find((work) => work.id === id)
  if (work === undefined) return
  w.cfg = { ...w.cfg, work: w.cfg.work.filter((other) => other !== work) }
  // Work that was dropped is only what a stop or a drain waited for, which is said as the step ends
  if (!work.flying) return
  gone(w, (_from, by) => by === work.id, workEnded)
  const r = current(w, work.ref)
  const depth = r.entered.indexOf(work.entry)
  const def = must(defsOn(r.def, r.path)[depth])
  if (work.kind === 'load') {
    if (w.refusing) return discard(w, id)
    const declared = must(own(decl(def, 'loads'), work.name))
    const d = declaredAt(w, work.entry, 'loads', work.name)
    // Asked again once the read has settled, so two of one key are never in flight
    const every = pollOf(declared)
    if (every !== undefined) poll(w, d, work.key, every.ms)
    const { done } = declared
    deliver(w, d, work.id, 'done', work.step, (scope) => forStep(done)(outcome, scope))
    return fill(w, work.ref, work.entry, 'load', work.name)
  }
  const unhandled = (): void => {
    if (!outcome.ok)
      defect(
        w,
        `${work.where}: its ${work.kind === 'call' ? work.name : 'run'} failed and it declares no done: ${outcome.failure.message}`,
        {
          ref: r.ref,
        },
      )
  }
  if (work.kind === 'call') {
    const done = must(own(decl(def, 'calls'), work.name)).done
    if (done === undefined) unhandled()
    // Past the limit no handler runs, and nothing waiting is launched
    if (w.refusing) {
      if (done !== undefined) discard(w, id)
      return
    }
    if (done !== undefined) {
      handle(w, { ref: r.ref, kind: 'done', name: work.name }, () =>
        apply(
          w,
          r.ref,
          within(w, r.ref, depth, (scope) => forStep(done)(outcome, { ...scope, key: work.key, input: work.args })),
        ),
      )
    }
    return fill(w, work.ref, work.entry, 'call', work.name)
  }
  if (w.refusing) {
    if (work.from !== undefined)
      answer(w, work.from, failure('unavailable', `the system takes no more steps, so ${work.name} was not finished`))
    // No handler runs, and a failure nothing was declared to handle is a defect all the same
    if (work.kind !== 'answer' && must(decl(def, work.kind)).done === undefined) unhandled()
    else discard(w, id)
    return
  }

  if (work.kind === 'answer') {
    const record = { ref: r.ref, kind: 'done', name: work.name, since: work.step } as const
    const asked: Asked = { ...work, from: work.from }
    // What runs: a forwarded ask's outcome adapter, or a two-phase answer's declared `done`
    const done = work.forward === undefined ? (must(own(decl(def, 'answers'), work.name)) as TwoPhase).done : undefined
    const then =
      work.forward !== undefined
        ? outcome.ok
          ? () => forwardAnswer(outcome.value)
          : undefined
        : done !== undefined
          ? (answering: AnswerScope) =>
              forStep(done, 'answer')(outcome, { ...answering, args: work.args, input: work.input })
          : undefined
    const ended: { outcome?: Outcome | undefined } = {}
    if (then === undefined) ended.outcome = outcome.ok ? outcome : failure('failed', outcome.failure.message)
    else {
      handle(
        w,
        record,
        () =>
          void (ended.outcome = conclude(
            w,
            r.ref,
            within(w, r.ref, depth, (_scope, answering, finish) => finish(() => then(answering), 'answer'), { asked }),
            asked,
          )),
        (error, declared) => {
          ended.outcome = failedAsk(w, record, error, declared)
        },
      )
    }
    // A `done` that forwards to another state or peer answers when that settles
    if (ended.outcome === undefined) return
    if (work.from !== undefined) answer(w, work.from, ended.outcome)
    else
      w.out.push({
        kind: 'trace',
        about: 'gone',
        line: `${work.where}: whoever asked ${work.name} has left, so its answer went nowhere`,
      })
    return
  }

  const done = must(decl(def, work.kind)).done
  if (done === undefined) return unhandled()
  handle(w, { ref: r.ref, kind: 'done', name: work.kind, since: work.step }, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, depth, (scope) => forStep(done)(outcome, scope)),
    ),
  )
}

/** Hands over what work reported: to whoever asked, or to the `progress` its state declares, one update at a time. */
const progress = (w: Working, id: number, updates: readonly unknown[]): void => {
  if (w.refusing) return
  const flying = (): WorkEntry | undefined => w.cfg.work.find((work) => work.id === id && work.flying)
  const work = flying()
  if (work === undefined) return
  if (work.kind === 'answer') {
    if (work.from !== undefined) w.out.push({ kind: 'progress', to: work.from, updates })
    return
  }
  for (let at = 0; at < updates.length; at++) {
    const update = updates[at]
    if (flying() === undefined) return
    if (spent(w)) {
      // Each update is a handler run, so a batch is held to the step's budget as what a step queues is
      halt(w)
      w.out.push({
        kind: 'trace',
        about: 'dropped',
        line: `${work.ref}: ${updates.length - at} of what its ${work.kind} said was dropped with a halted step`,
      })
      return
    }
    const r = current(w, work.ref)
    const depth = r.entered.indexOf(work.entry)
    const def = must(defsOn(r.def, r.path)[depth])
    if (work.kind === 'call') {
      const handler = must(own(decl(def, 'calls'), work.name)).progress
      if (handler === undefined) return
      handle(w, { ref: r.ref, kind: 'progress', name: work.name }, () =>
        apply(
          w,
          r.ref,
          within(w, r.ref, depth, (scope) => forStep(handler)(update, { ...scope, key: work.key, input: work.args })),
        ),
      )
      continue
    }
    if (work.kind === 'load') {
      const handler = must(own(decl(def, 'loads'), work.name)).progress
      if (handler === undefined) return
      const d = declaredAt(w, work.entry, 'loads', work.name)
      deliver(w, d, work.id, 'progress', work.step, (scope) => forStep(handler)(update, scope))
      continue
    }
    const handler = must(decl(def, work.kind)).progress
    if (handler === undefined) return
    handle(w, { ref: r.ref, kind: 'progress', name: work.kind, since: work.step }, () =>
      apply(
        w,
        r.ref,
        within(w, r.ref, depth, (scope) => forStep(handler)(update, scope)),
      ),
    )
  }
}

const expired = (w: Working, id: number): void => {
  const timer = w.cfg.timers.find((timer) => timer.id === id)
  if (timer === undefined) return
  w.cfg = { ...w.cfg, timers: w.cfg.timers.filter((other) => other !== timer) }
  if (w.refusing) return
  if (timer.poll) {
    // The read is asked again with what it was asked: what it is asked from has not changed, or it would have been
    const d = declaredAt(w, timer.entry, 'loads', timer.name)
    const live = must(d.live.find((live) => live.key === timer.key))
    const id = nextId(w)
    // What a declaration has live is in the order it was launched, and this is launched now
    setDecl(w, d, { live: [...d.live.filter((one) => one !== live), { ...live, id }] })
    return queue(w, {
      id,
      kind: 'load',
      ref: d.ref,
      entry: d.entry,
      name: d.name,
      key: live.key,
      input: undefined,
      given: live.args,
      borrows: live.borrows,
    })
  }
  const r = current(w, timer.ref)
  const depth = r.entered.indexOf(timer.entry)
  const { expired } = must(own(decl(must(defsOn(r.def, r.path)[depth]), 'arms'), timer.name))
  handle(w, { ref: r.ref, kind: 'expired', name: timer.name, since: timer.step }, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, depth, (scope) => forStep(expired)({ ...scope, key: timer.key })),
    ),
  )
}

// ---- Held resources ----

const removeHold = (w: Working, hold: HoldEntry): void => {
  w.cfg = { ...w.cfg, holds: w.cfg.holds.filter((other) => other.slot !== hold.slot) }
}

const saveHold = (w: Working, hold: HoldEntry, obtained = false): void => {
  const holds = obtained
    ? [...w.cfg.holds.filter((other) => other.slot !== hold.slot), hold]
    : w.cfg.holds.map((other) => (other.slot === hold.slot ? hold : other))
  w.cfg = { ...w.cfg, holds }
}

// Departed entries can never select again, even on reentry at the same address.
const liveCauses = (w: Working, causes: Set<number>): number[] =>
  [...causes].filter((id) => w.cfg.holds.some((h) => !h.left && h.slot === id && h.declared.from?.length))

/** Scan the declaring state's fields. Remember even an invalid tuple, so it cannot retry itself. */
const desired = (w: Working, hold: HoldEntry): HoldEntry => {
  const { declared, name, where, ref, slot } = hold
  const from = must(declared.from)
  const state = current(w, ref)
  const values = valuesOf(state, hold)
  if (sameValues(values, hold.values)) return hold
  const revision = hold.revision + 1
  let failure = hold.failure
  let invalid: WorkFailure | undefined
  let target: Selection | undefined
  // Postponed events with unrelated causes can run together. For each changed
  // dependency use its last actual edit since this declaration entered.
  const causes = new Set(hold.values ? [] : hold.origin)
  for (const [i, field] of from.entries()) {
    if (hold.values && Object.is(values[i], hold.values[i])) continue
    for (let j = w.changes.length - 1; j >= 0; j--) {
      const change = must(w.changes[j])
      if (change.ref !== ref || !change.write || change.write.since < slot || !change.write.fields.includes(field))
        continue
      for (const id of change.write.because) causes.add(id)
      break
    }
  }
  const live = liveCauses(w, causes)
  const because = causes.has(slot) ? live : [...live, slot]
  try {
    const data = visible(state, state.entered.indexOf(hold.entry))
    const input = captureArgs(w, select(declared, data), `the args of hold ${name}`)
    if (hold.target && (Object.is(hold.target.input, input) || same(hold.target.input, input)))
      return { ...hold, values }
    if (causes.has(slot)) {
      const message = feedback(where, name, from)
      invalid = Object.freeze({ kind: 'failed', message })
      defect(w, message, { ref, inStep: true })
    } else {
      target = { revision, input, because }
      if (failure && !failure.blocked && !same(input, failure.input)) failure = undefined
    }
  } catch (error) {
    invalid = selectFailure(error)
    defect(w, `${where}: hold ${name} could not select its args: ${invalid.message}`, {
      ref,
      ...(isRefused(error) ? {} : { error }),
      inStep: true,
    })
  }
  return { ...hold, revision, target, values, failure, invalid, invalidatedBy: target ? undefined : because }
}

/** A selection that cannot be served, and why. What a failure left uncertain outlives the selection that met it. */
const failureOf = ({ failure, invalid, exhausted }: HoldEntry): HoldFailure | undefined => {
  if (failure?.blocked || (failure && !invalid)) return { phase: failure.phase, cause: failure.cause }
  if (invalid) return { phase: 'select', cause: invalid }
  return exhausted && { phase: 'limit', cause: LIMIT }
}
const LIMIT: WorkFailure = Object.freeze({ kind: 'failed', message: 'the system takes no more steps' })

const readiness = (hold: HoldEntry) => {
  if (hold.left) return 'left'
  if (failureOf(hold)) return 'failed'
  return hold.phase.kind === 'held' ? 'ready' : 'pending'
}

/** Whether anything is said of a slot: of one that follows its fields, and of one that work can borrow. */
const announced = (declared: Hold): boolean => !!declared.from?.length || !declared.private

/**
 * Derive one next operation for a slot. An acquisition can finish into a different request if the
 * instance supports updates. Once it starts retiring, even a return to the same input needs a new id.
 * Where its state is being left, `last` is what that gives back just before it.
 */
const decideHold = (w: Working, hold: HoldEntry, last?: number): void => {
  const after = last === undefined ? {} : { after: last }
  const { slot, declared, ref, revision, target, left } = hold
  const changing = !!declared.from?.length
  const entering = slot > w.since
  let { id, phase, retiring, obtained, origin, retirement } = hold
  const decision = target?.because ?? hold.invalidatedBy
  let supersede: number | undefined
  switch (phase.kind) {
    case 'empty': {
      if (entering && !target) w.withdrawn.push(slot)
      if (!changing || left || hold.failure || !target || w.refusing) break
      id = entering ? slot : nextId(w)
      obtained = false
      const acquire = {
        kind: 'acquire',
        ...causedBy(target.because),
        hold: id,
        ref,
        fn: declared.acquire,
        input: target.input,
        release: declared.release,
      } as const
      if (entering) w.out[w.out.findIndex((output) => output.kind === 'acquire' && output.hold === slot)] = acquire
      else w.out.push(acquire)
      phase = { kind: 'acquiring', requested: target, superseded: false }
      origin = target.because
      retirement = undefined
      retiring = false
      break
    }
    case 'acquiring':
    case 'updating': {
      if (!left && phase.requested.revision === revision) break
      if (!phase.superseded) {
        supersede = phase.kind === 'acquiring' ? id : phase.operation
        phase = { ...phase, superseded: true }
      }
      if (left || (phase.kind === 'acquiring' && (!declared.update || !target))) {
        retirement ??= decision ?? []
        if (!retiring && phase.kind === 'acquiring') w.out.push({ kind: 'abort', id, ...causedBy(retirement) })
        retiring = true
      }
      break
    }
    case 'held': {
      if (!left && !retiring) {
        // An invalid selection cannot be served. Keep the last known good state for recovery.
        if (
          !target ||
          hold.failure ||
          (phase.applied && (Object.is(phase.applied.input, target.input) || same(phase.applied.input, target.input)))
        )
          break
        if (declared.update && !w.refusing) {
          const operation = nextId(w)
          w.out.push({
            kind: 'update',
            hold: id,
            operation,
            fn: declared.update,
            input: target.input,
            ...causedBy(target.because),
          })
          phase = { kind: 'updating', operation, requested: target, applied: phase.applied, superseded: false }
          break
        }
      }
      retiring = true
      retirement ??= decision ?? []
      if (hold.after !== undefined) break
      w.out.push({ kind: 'release', hold: id, fn: declared.release, ...after, ...causedBy(retirement) })
      phase = { kind: 'releasing' }
      break
    }
    case 'releasing':
      break
  }
  const next = {
    ...hold,
    id,
    phase,
    retiring,
    obtained,
    origin,
    retirement,
    ...(w.refusing && { exhausted: true as const }),
  }
  if (announced(declared) || hold.after !== undefined) {
    const before = w.begun.holds.find((old) => old.slot === slot)
    const status = readiness(next)
    const failure = status === 'failed' ? failureOf(next) : undefined
    // Of one that never changes, only what no other output or outcome says
    const known =
      !changing &&
      hold.after === undefined &&
      (status === 'pending' ||
        (status === 'left' && w.out.some((o) => (o.kind === 'abort' ? o.id : o.kind === 'release' && o.hold) === id)) ||
        (w.refusing && failure?.phase === 'acquire'))
    if (known) {
      // The host has it from the acquire, its end or its release
    } else if (
      !before ||
      before.id !== id ||
      before.revision !== revision ||
      readiness(before) !== status ||
      (failure && failureOf(before)?.cause !== failure.cause) ||
      (!left && phase.kind === 'releasing' && before.phase.kind !== 'releasing') ||
      supersede !== undefined
    )
      w.out.push({
        kind: 'availability',
        ...causedBy(supersede !== undefined && !left ? decision : left || retiring ? retirement : undefined),
        slot,
        hold: id,
        revision,
        status,
        ...(failure && { failure }),
        ...(supersede === undefined ? {} : { supersede }),
        ...after,
        ...(left || retiring ? { retiring: true } : {}),
      })
  }
  // One nothing can be said of is kept only for what its exit has to say of it
  if (phase.kind === 'empty' && (left || (!announced(declared) && !hold.failure?.blocked))) removeHold(w, next)
  else saveHold(w, next)
}

/** Scan every declaration something is said of, independently of the ordinary reconciliation loop. */
const finishHolds = (w: Working): void => {
  if (!w.cfg.holds.length) return
  const entries = w.cfg.holds.filter((h) => !h.left && announced(h.declared)).sort((a, b) => a.slot - b.slot)
  // A landing may change the phase without touching data. A single membership set
  // avoids scanning the entire previous array again for every unchanged declaration.
  const before = new Set(w.begun.holds)
  for (const hold of entries) {
    const next = hold.declared.from?.length ? desired(w, hold) : hold
    if (!before.has(next)) decideHold(w, next)
  }
}

const holdDefect = (w: Working, ref: string, message: string): void => {
  w.holdFailureReported = true
  defect(w, message, { ref })
}

/** A landing becomes a fact before its handler runs. Handler rollback cannot undo the physical result. */
const tellHold = (
  w: Working,
  hold: HoldEntry,
  phase: 'acquiring' | 'updating' | 'releasing',
  failure?: WorkFailure,
): void => {
  const { ref, name, declared } = hold
  const handler = failure ? declared.failed : declared.acquired
  if (!handler) {
    if (failure && phase !== 'releasing')
      holdDefect(w, ref, `${hold.where}: ${phase} ${name} failed and it declares no failed: ${failure.message}`)
    return
  }
  if (w.refusing) return
  const depth = current(w, ref).entered.indexOf(hold.entry)
  handle(w, { ref, kind: 'acquired', name }, () =>
    apply(
      w,
      ref,
      within(w, ref, depth, (scope) => {
        if (!failure) return forStep(must(declared.acquired))(scope)
        w.holdFailureReported = true
        return forStep(must(declared.failed))(failure, scope)
      }),
    ),
  )
}

/**
 * Has what follows a hold on its exit given back, which waited for its update. A later update may already have
 * settled, so this goes on in the exit's order up to the first handle that is still being changed.
 */
const releaseAfter = (w: Working, id: number): void => {
  let prior = id
  for (;;) {
    const waiting = w.cfg.holds.find((item) => item.after === prior)
    if (!waiting) break
    decideHold(w, { ...waiting, after: undefined })
    if (waiting.phase.kind === 'updating') break
    prior = waiting.id
  }
}

/** Whether work was told to end: it was dropped, or nobody has a use for it. */
const endingWork = ({ flying, unwanted }: WorkEntry): boolean => !flying || unwanted === true

/** Whether a hold is being given back, or the update under way for it was superseded. */
const ending = ({ left, retiring, phase }: HoldEntry): boolean =>
  left || retiring || (phase.kind === 'updating' && phase.superseded)

/** Whether a hold was left and is not given back yet, as what comes before it on its exit is being updated still. */
const queued = ({ left, phase }: HoldEntry): boolean => left && phase.kind === 'held'

/**
 * The host gave up on what it was told to end. The debt goes, and with a hold every right to acquire another in its
 * place. Only what was told to end can be given up on.
 */
const abandoned = (w: Working, { id, operation, why }: Extract<Input, { kind: 'abandoned' }>): void => {
  const work = w.cfg.work.find((work) => work.id === id)
  if (work && endingWork(work)) {
    w.cfg = { ...w.cfg, work: w.cfg.work.filter((other) => other.id !== id) }
    giveUp(w, work, `${work.where}'s ${workOf(work)}, still running`)
    return holdDefect(w, work.ref, `${work.where}: gave up on its ${workOf(work)}${ofOwner(work.owner)}: ${why}`)
  }
  const hold = w.cfg.holds.find((item) => item.id === id)
  if (!hold) return
  const { phase, left, target, declared } = hold
  if (phase.kind === 'empty' || !ending(hold)) return
  if (operation !== (phase.kind === 'updating' ? phase.operation : undefined)) return
  // One that waits for what comes before it on its exit was to be released next
  const doing = phase.kind === 'held' ? 'releasing' : phase.kind
  giveUp(w, hold, unreturned(hold))
  holdDefect(w, hold.ref, `${hold.where}: gave up on ${doing} ${holdOf(hold)}${ofOwner(hold.owner)}: ${why}`)
  if (left) {
    removeHold(w, hold)
    // What follows it now waits for what it waited for, or for nothing
    if (hold.after === undefined) return releaseAfter(w, id)
    const { after } = hold
    w.cfg = { ...w.cfg, holds: w.cfg.holds.map((item) => (item.after === id ? { ...item, after } : item)) }
    return
  }
  const cause = givenUp(why)
  const during = ({ acquiring: 'acquire', updating: 'update', releasing: 'release' } as const)[doing]
  saveHold(w, {
    ...hold,
    phase: { kind: 'empty' },
    retiring: false,
    retirement: undefined,
    failure: { phase: during, cause, blocked: true },
  })
  if (target && !hold.failure && declared.failed) {
    w.because = hold.retirement ?? (phase.kind === 'updating' ? phase.requested.because : [])
    tellHold(w, hold, doing, cause)
  }
}

type HoldLanding = Extract<Input, { kind: 'acquired' | 'updated' | 'released' }>

const landedHold = (w: Working, input: HoldLanding, malformed: boolean): void => {
  const hold = w.cfg.holds.find((item) => item.id === input.hold)
  if (!hold) return
  const { phase, left, retiring, target, ref } = hold
  const changing = !!hold.declared.from?.length
  const failed = input.outcome.ok ? undefined : input.outcome.failure
  if (input.kind === 'released') {
    if (phase.kind !== 'releasing') return
    const unknown = input.unconfirmed || malformed
    if (failed && !unknown) holdDefect(w, ref, `${hold.where}: releasing ${hold.name} failed: ${failed.message}`)
    // Also what an update of it left in doubt, for whoever has come to wait for it since
    if (failed || unknown || uncertain(hold.failure?.cause)) giveUp(w, hold, unreturned(hold))
    const cause =
      failed ?? (unknown ? { kind: 'failed' as const, message: 'release acknowledgement unconfirmed' } : undefined)
    if (left || (!cause && !announced(hold.declared))) return removeHold(w, hold)
    const failure = cause ? { phase: 'release' as const, cause, blocked: true } : hold.failure
    saveHold(w, { ...hold, phase: { kind: 'empty' }, retiring: false, retirement: undefined, failure })
    if (cause && target && !hold.failure && hold.declared.failed) {
      w.because = hold.retirement ?? []
      tellHold(w, hold, 'releasing', cause)
    }
    return
  }
  // A stale result cannot settle a different operation on the same generation.
  if (phase.kind !== 'acquiring' && phase.kind !== 'updating') return
  if (
    input.kind === 'acquired'
      ? phase.kind !== 'acquiring'
      : phase.kind !== 'updating' || phase.operation !== input.operation
  )
    return
  const skip = input.skipped
  // A skip confirms that the port never entered the adapter. A broken
  // acknowledgement then fails this request without poisoning the instance.
  const fault = !!input.retire || (changing && malformed)
  const quarantine = fault && !skip
  const obsolete = left || retiring || phase.superseded
  const blocks = quarantine || uncertain(failed)
  const currentFailure = !obsolete && !skip && !!failed
  const failure: Failed | undefined =
    blocks || currentFailure || (!obsolete && skip && (fault || !changing))
      ? {
          phase: phase.kind === 'acquiring' ? 'acquire' : 'update',
          input: phase.requested.input,
          cause: failed ?? { kind: 'failed', message: 'unconfirmed lifecycle call' },
          blocked: blocks,
        }
      : hold.failure
  if (changing && obsolete && failed && uncertain(failed) && !fault)
    holdDefect(w, ref, `${hold.where}: ${phase.kind} ${hold.name} failed: ${failed.message}`)
  if (uncertain(failed)) giveUp(w, hold, unreturned(hold))
  const notify = !left && !retiring && !quarantine && !skip
  const obtained = phase.kind === 'acquiring' && !skip && !failed
  let next: HoldEntry
  if (phase.kind === 'acquiring') {
    next = {
      ...hold,
      failure,
      retiring: obtained && (retiring || quarantine),
      obtained,
      phase: obtained ? { kind: 'held', applied: phase.requested } : { kind: 'empty' },
    }
  } else {
    // Only a skipped operation is known not to have changed the instance. After a started,
    // superseded operation restore the requested state even if the old input comes back.
    const applied = skip
      ? phase.applied
      : obsolete || failed
        ? undefined
        : {
            input: phase.requested.input,
            revision: phase.requested.revision,
            operation: phase.operation,
          }
    next = { ...hold, failure, retiring: retiring || blocks || currentFailure, phase: { kind: 'held', applied } }
  }
  if (next.phase.kind === 'empty') next = { ...next, retirement: undefined }
  else if (next.retiring && !next.retirement) next = { ...next, retirement: phase.requested.because }
  // It has come to be, so it takes its place among those that have before anything is made of it
  saveHold(w, next, obtained)
  if (left || (!announced(hold.declared) && (!obtained || quarantine))) {
    decideHold(w, next)
    if (left && phase.kind === 'updating' && hold.after === undefined) releaseAfter(w, hold.id)
  }
  if (notify && (obtained || currentFailure)) {
    w.because = phase.requested.because
    tellHold(w, hold, phase.kind, failed)
  }
}

/** A generation and each of its updates have their own cause, retained until delivery. */
const reported = (w: Working, input: Extract<Input, { kind: 'reported' }>, type: string): void => {
  const { hold: id, event, operation, via } = input
  const hold = reporting(w, id, operation)
  if (!hold || w.refusing) return
  const listener = operation === undefined ? hold.origin : must(hold.target).because
  const because = via ? liveCauses(w, new Set([...listener, ...via])) : listener
  w.queue.push({
    ref: hold.ref,
    item: {
      kind: 'event',
      event,
      type,
      inside: true,
      hold: id,
      because,
      ...(operation !== undefined && { operation }),
    },
  })
}

// ---- Starting and stopping ----

/** Who starts a state: an input for an owner, or a state, under whose runs the new one's work is owed. */
type Starter =
  | { readonly owner: string | undefined }
  | { readonly starter: string; readonly line: readonly number[]; readonly owner: string | undefined }

/**
 * A running state that `ref` is under, or that is under `ref`: the two would share addresses. Every state runs
 * under the one an input started, so it is enough to look at any.
 */
const shares = (w: Working, ref: string): string | undefined =>
  Object.keys(w.cfg.running).find((other) => ref.startsWith(`${other}/`) || other.startsWith(`${ref}/`))

const checkDef = (state: Def, ref: string): Def | string => {
  try {
    const view = declarationsOf(state)
    return wrong(view, [], ref) ?? view
  } catch (error) {
    return `${ref} could not be read: ${textOf(error)}`
  }
}

const start = (w: Working, ref: string, state: Def, give: Fields, by: Starter, givenIsTable: boolean): void => {
  const draining = w.cfg.stopping.some((stopping) => stopping.owner !== undefined && stopping.owner === by.owner)
  const shared = 'starter' in by ? undefined : shares(w, ref)
  let resolved: Def = state
  let problem =
    w.cfg.running[ref] !== undefined
      ? `${ref}: a state runs there already`
      : shared !== undefined
        ? `${ref} and ${shared} would share the addresses under one of them, which are for what that one starts`
        : draining
          ? `${ref} belongs to ${String(by.owner)}, which is draining`
          : // What a state starts was settled with it, as part of what define built
            !('starter' in by) && !defined(state)
            ? `${ref} was not built by define`
            : !givenIsTable
              ? `${ref} is given what is not its fields`
              : undefined
  if (problem === undefined && !('starter' in by)) {
    const checked = checkDef(state, ref)
    if (typeof checked === 'string') problem = checked
    else resolved = checked
  }
  if (problem !== undefined) {
    w.handled.push({ ref, kind: 'start', name: 'start', outcome: 'refused' })
    return defect(w, `${problem}, so nothing was started`, { ref, inStep: true })
  }
  handle(w, { ref, kind: 'start', name: 'start' }, () => {
    const run = nextId(w)
    const starting: Running = {
      empty: statesOf(resolved).every((one) => !decl(one, 'calls') && !decl(one, 'loads') && !decl(one, 'arms'))
        ? { pending: w.history.own(Object.create(null)), armed: w.history.own(Object.create(null)) }
        : undefined,
      ref,
      run,
      def: resolved,
      path: [],
      entered: [],
      data: w.history.own({}),
      moves: 0,
      starter: 'starter' in by ? by.starter : undefined,
      line: 'starter' in by ? [...by.line, run] : [run],
      owner: by.owner,
    }
    place(w, starting, -1, [], give, true)
  })
}

/**
 * Stops one running state: leaves every state on its path, innermost first, and what it started with them. What is
 * given up is added to `gaveUp`.
 */
function* stopState(w: Working, r: Running, gaveUp: string[], order: Leaving = {}): Teardown {
  yield leave(w, r.ref, [...r.entered].reverse().concat(r.run), true, gaveUp, order)
  setRunning(w, undefined, r.ref)
  w.cfg = { ...w.cfg, departing: [...w.cfg.departing, { ref: r.ref, run: r.run }] }
  w.handled.push({ ref: r.ref, kind: 'stop', name: 'stop', outcome: 'ok' })
  w.changes.push({ ref: r.ref, fields: [], moved: true })
}

/** Stops a state its starter no longer asks for, while the starter goes on: a stop of its own, said when it ends. */
function* stopAlone(w: Working, r: Running, order: Leaving = {}): Teardown {
  const gaveUp: string[] = []
  yield stopState(w, r, gaveUp, order)
  w.cfg = {
    ...w.cfg,
    stopping: [...w.cfg.stopping, { ref: r.ref, owner: undefined, runs: [r.run], gaveUp, child: true }],
  }
}

/** The states an input started, the last started first. */
const tops = (cfg: Cfg): Running[] =>
  Object.values(cfg.running)
    .filter((r) => r.starter === undefined)
    .sort((a, b) => b.run - a.run)

/**
 * What a stop is of: the states it stops, and what was stopped before it and is still owed something. A stop of
 * everything waits for all of that too, and one of an address does where nothing runs now. One that does run there is
 * all that a stop of its address is for.
 */
const stopOf = (
  cfg: Cfg,
  ref: string | undefined,
): { readonly stopped: readonly Running[]; readonly departing: Cfg['departing'] } => {
  const named = ref === undefined ? undefined : cfg.running[ref]
  return {
    stopped: ref === undefined ? tops(cfg) : named === undefined ? [] : [named],
    departing: cfg.departing.filter((one) => ref === undefined || (named === undefined && one.ref === ref)),
  }
}

/** The token a stop or a drain was asked with, as the field that says it again, or no field. */
const tokenOf = ({ request }: { readonly request?: number }): { readonly request?: number } =>
  request === undefined ? {} : { request }

const stop = (w: Working, ref: string | undefined, request: { readonly request?: number }): void => {
  const named = ref === undefined ? undefined : w.cfg.running[ref]
  if (named !== undefined && named.starter !== undefined) {
    // What a state started is that state's to stop: it follows from its data
    defect(w, `${named.ref} was started by ${named.starter}, which alone stops it, so nothing was stopped`, {
      ref: named.ref,
    })
    // The stop stopped nothing, and has finished: what a state started says `ended` when it ends, so this is not that
    return void w.out.push({ kind: 'stopped', ref, gaveUp: [], ...request })
  }
  const { stopped, departing } = stopOf(w.cfg, ref)
  // A stop of nothing has finished, and leaves the configuration the one it was given
  if (stopped.length === 0 && departing.length === 0)
    return void w.out.push({ kind: 'stopped', ref, gaveUp: [], ...request })
  const gaveUp: string[] = []
  for (const r of stopped) takeDown(stopState(w, r, gaveUp))
  const runs = [...departing, ...stopped].map((one) => one.run)
  w.cfg = { ...w.cfg, stopping: [...w.cfg.stopping, { ref, owner: undefined, runs, gaveUp, request }] }
  joined(w)
}

/** Stops every state an owner's starts began. Until all of it is settled, a start for that owner is refused. */
const drainOwner = (w: Working, owner: string, request: { readonly request?: number }): void => {
  const theirs = tops(w.cfg).filter((r) => r.owner === owner)
  const owed = (one: { readonly owner: string | undefined }): boolean => one.owner === owner
  // A drain of nothing has finished, and leaves the configuration the one it was given
  if (theirs.length === 0 && !w.cfg.work.some(owed) && !w.cfg.holds.some(owed)) {
    return void w.out.push({ kind: 'drained', owner, gaveUp: [], ...request })
  }
  const gaveUp: string[] = []
  for (const r of theirs) takeDown(stopState(w, r, gaveUp))
  w.cfg = { ...w.cfg, stopping: [...w.cfg.stopping, { ref: undefined, owner, runs: [], gaveUp, request }] }
  joined(w)
}

// ---- What a state declares follows from its data ----

/** A key as one part of an address: its `%` and its `/` written so that no two keys share a part. */
const part = (key: string): string => key.replaceAll('%', '%25').replaceAll('/', '%2F')

const childRef = (ref: string, name: string, key: string | undefined): string =>
  key === undefined ? `${ref}/${name}` : `${ref}/${name}/${part(key)}`

const declaredAt = (w: Working, entry: number, kind: Decl['kind'], name: string): Decl =>
  must(w.cfg.decls.find((d) => d.entry === entry && d.kind === kind && d.name === name))

const setDecl = (w: Working, d: Decl, patch: Partial<Decl>): Decl => {
  const now = declaredAt(w, d.entry, d.kind, d.name)
  const next = { ...now, ...patch }
  w.cfg = { ...w.cfg, decls: w.cfg.decls.map((other) => (other === now ? next : other)) }
  return next
}

/** Whether two values a declaration was given are the same: plain values by what they hold, any other by which it is. */
const same = (a: unknown, b: unknown): boolean => {
  // Each pair is compared once: an object is met with as many others as there are, where values hold themselves
  const seen = new Map<object, Set<object>>()
  // The pairs still to compare are kept here and not on the stack, so how deep a value goes is no limit on it
  const todo: [unknown, unknown][] = [[a, b]]
  for (let pair = todo.pop(); pair !== undefined; pair = todo.pop()) {
    const [one, other] = pair
    if (Object.is(one, other)) continue
    if (typeof one !== 'object' || typeof other !== 'object' || one === null || other === null) return false
    if (!plain(one) || !plain(other) || Array.isArray(one) !== Array.isArray(other)) return false
    const paired = seen.get(one) ?? new Set<object>()
    if (paired.has(other)) continue
    seen.set(one, paired.add(other))
    const keys = Reflect.ownKeys(one)
    if (keys.length !== Reflect.ownKeys(other).length) return false
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(other, key)) return false
      todo.push([(one as Record<PropertyKey, unknown>)[key], (other as Record<PropertyKey, unknown>)[key]])
    }
  }
  return true
}

/** What a declaration's state declared it as, and the data it reads. */
const declarationOf = (w: Working, d: Decl): { declared: Declared; data: Data; where: string; depth: number } => {
  const r = current(w, d.ref)
  const depth = r.entered.indexOf(d.entry)
  const declared = must(own<Declared>(decl(must(defsOn(r.def, r.path)[depth]), d.kind), d.name))
  return { declared, data: visible(r, depth), where: whereOf(d.ref, r.path.slice(0, depth)), depth }
}

/**
 * What a view or a state is asked for with where its declaration has no `args`: an empty table, as every asker that
 * leaves its arguments out hands one. A read with none is its own work's, and is given nothing. What an ask is given
 * is the asker's to say, `undefined` included, and is handed on as it was given.
 */
const DECLARED_NO_ARGS = freezeOwned(reader, {})

/** What a declaration asks for under one key, or `undefined` where its args asks for nothing. It throws what args does. */
const askFor = (
  w: Working,
  d: Decl,
  declared: Declared,
  data: Data,
  key: string | undefined,
): Wanted[number] | undefined => {
  const given = declared.args
  const none = noArgs(given)
  const args = none ? (d.kind === 'loads' ? undefined : DECLARED_NO_ARGS) : given(data, key)
  if (!none && (args === undefined || args === null || args === false)) return undefined
  const captured = captureArgs(w, args, 'its args', d.kind === 'starts')
  if (d.kind !== 'loads') return { key, args: captured }
  const r = current(w, d.ref)
  return { key, args: captured, borrows: bindings(w, r, r.entered.indexOf(d.entry)) }
}

/** A declaration that could not be asked is a defect, and what it has live goes on. */
const unasked = (w: Working, d: Decl, where: string, error: unknown): void =>
  defect(
    w,
    `${where} ${d.kind} ${d.name}: it could not be asked what it wants, so it goes on as it was: ${textOf(error)}`,
    { ref: d.ref, inStep: true, ...(isRefused(error) ? {} : { error }) },
  )

/**
 * Asks a declaration what it wants, where it has not been asked for the values its fields now hold. One that
 * throws, or gives what cannot be asked for, is a defect: what it has live goes on, and it is not asked again
 * for the same values.
 */
/** Validate the entire list before running args. An array supplied by each can override methods or
 * change between reads, so consume only the indexed values captured here. */
const keysOfEach = (w: Working, source: readonly string[]): string[] => {
  const input = capture(w, source, 'each', 'each', 'its each is synchronous, and gives what could be awaited')
  if (!Array.isArray(input)) throw new Error('its each gives what is not a list of keys')
  const length = input.length
  if (!Number.isSafeInteger(length) || length < 0) throw new Error('its each gives what is not a list of keys')
  const seen = new Set<string>()
  const keys: string[] = []
  for (let i = 0; i < length; i++) {
    const key: unknown = Object.hasOwn(input, i) ? input[i] : undefined
    if (typeof key !== 'string') throw new Error('its each gives what is not a list of keys')
    if (seen.has(key)) throw new Error('its each gives a key twice')
    seen.add(key)
    keys.push(key)
  }
  return keys
}

/** Marks declarations on `ref` whose `from` lists any of `fields` as needing re-check. */
const dirtyDecls = (w: Working, before: Running, fields: readonly string[]): void => {
  for (const d of w.cfg.decls) {
    const trace = d.kind === 'starts' && (w.because.length || d.edits)
    if (d.ref !== before.ref || (d.dirty === true && !trace)) continue
    const { declared, data } = declarationOf(w, d)
    const from = declared.from
    if (!from?.some((f) => fields.includes(f))) continue
    let edits = d.edits
    if (trace)
      for (const field of from)
        if (fields.includes(field) && !Object.is(before.data[field], data[field]))
          edits = { ...edits, [field]: w.because }
    setDecl(w, d, { dirty: true, edits })
  }
}

const evaluate = (w: Working, d: Decl, again = false, threw?: () => void): Decl => {
  const { declared, data, where } = declarationOf(w, d)
  const values = (declared.from ?? []).map((field) => data[field])
  if (!again && d.values !== undefined && values.every((value, at) => Object.is(value, d.values?.[at])))
    return d.edits ? setDecl(w, d, { edits: undefined }) : d
  try {
    const { each } = declared
    const keys = each === undefined ? [undefined] : keysOfEach(w, each(data))
    const wanted = keys.flatMap((key) => askFor(w, d, declared, data, key) ?? [])
    if (
      d.kind === 'starts' &&
      (d.origin?.length ||
        d.edits ||
        d.wanted.some((item) => item.origin?.length) ||
        d.live.some((child) => child.removal))
    ) {
      // Derive startup from the entry and actual field changes, even if
      // postponed events drained or a handler limit delayed this evaluation.
      const causes = new Set(d.values ? [] : d.origin)
      for (const [i, field] of (declared.from ?? []).entries()) {
        if (d.values && Object.is(d.values[i], values[i])) continue
        if (d.edits && Object.hasOwn(d.edits, field)) for (const id of must(d.edits[field])) causes.add(id)
      }
      const origin = liveCauses(w, causes)
      const children = wanted.map((item) => {
        const old = d.wanted.find((old) => old.key === item.key)
        return old && same(item.args, old.args) ? { ...item, origin: old.origin } : { ...item, origin }
      })
      // End runs after all starts and restarts. Keep the cause on the live
      // child from its first removal until its exit or restoration.
      const live = d.live.map((child) => {
        const selected = (item: { key: string | undefined }) => item.key === child.key
        if (wanted.some(selected)) return child.removal ? { ...child, removal: undefined } : child
        return origin.length && d.wanted.some(selected) ? { ...child, removal: origin } : child
      })
      return setDecl(w, d, { values, wanted: children, live, dirty: true, origin: undefined, edits: undefined })
    }
    return setDecl(w, d, { values, wanted, dirty: true })
  } catch (error) {
    unasked(w, d, where, error)
    threw?.()
    return setDecl(w, d, { values, dirty: true, edits: undefined })
  }
}

/** Asks a declaration again what it gives one key it asks for, and nothing of its other keys. */
const askAgain = (w: Working, d: Decl, key: string, threw: () => void): Decl => {
  if (!d.wanted.some((item) => item.key === key)) return d
  const { declared, data, where } = declarationOf(w, d)
  try {
    const item = askFor(w, d, declared, data, key)
    const dirty =
      d.dirty === true ? true : d.dirty === undefined ? [key] : d.dirty.includes(key) ? d.dirty : [...d.dirty, key]
    return setDecl(w, d, { wanted: d.wanted.flatMap((one) => (one.key === key ? (item ?? []) : one)), dirty })
  } catch (error) {
    unasked(w, d, where, error)
    threw()
    return d
  }
}

/** What a declaration's delivery under `key` is heard as: one string for it, beside every other's. */
const heardAs = (d: Decl, key: string | undefined): string => JSON.stringify([d.entry, d.kind, d.name, key ?? null])

/** What something a declaration begins now is asked with, and what led to it: the delivery this step is hearing. */
const askedWith = (w: Working, item: Wanted[number]): Pick<Live, 'held' | 'because'> => ({
  held: item.args,
  because: w.hearing === undefined ? [] : [...w.hearing.because, w.hearing.id],
})

/**
 * The fields of `from` the step changed: those whose values are not what the state held as the step began. Only what
 * was declared as the step began can be heard, or lead to what is, so a circle's state was running then, as this run.
 */
const changedOf = (from: readonly string[], was: Running, now: Running): string[] =>
  from.filter((field) => !Object.is(was.data[field], now.data[field]))

/**
 * What a circle refused says: the declaration, the fields it is asked from that the step set, what delivered where it
 * was another, and what to write instead, which is a change a later step makes. Where the step set none of them, its
 * `args` gave something else for the same fields, and the fix is an `args` that reads nothing else.
 */
const circleSaid = (declaration: string, heard: string | undefined, fields: readonly string[]): string => {
  const delivery = heard === undefined ? 'its own delivery' : `the delivery of ${heard}, which asking it led to`
  const goes = 'a circle, so what it has goes on as it was until a later step asks it for something else'
  if (fields.length === 0)
    return `${declaration} asks for something else in the step that heard ${delivery}, though no field it is asked from changed: ${goes}. Make its args read only the fields it is asked from`
  const names = fields.map((field) => `'${field}'`).join(' and ')
  const set = fields.length === 1 ? `the field ${names}` : `the fields ${names}`
  const by = heard === undefined ? delivery : `${delivery},`
  return `${declaration} is asked from ${set}, which ${by} set in the step that heard it: ${goes}. Set ${names} in the done of a call instead, which a later step takes`
}

/**
 * Whether asking `live` again for what its declaration now asks would come round: the step is hearing its own delivery,
 * or a delivery that asking it led to. Only a follow or a load is heard, so a state's start, which delivers nothing,
 * is never one.
 */
const circling = (w: Working, d: Decl, live: Live): boolean => {
  const { hearing } = w
  if (hearing === undefined) return false
  const id = heardAs(d, live.key)
  return hearing.id === id || hearing.because.includes(id)
}

/**
 * Refuses asking `live` again, as a circle: it goes on as it was, and is taken to be asked for what its declaration
 * now asks, so it is asked again only when a later change gives something else. What changed stays changed.
 */
const refuseCircle = (w: Working, d: Decl, live: Live, args: unknown): void => {
  const { declared, where } = declarationOf(w, d)
  const hearing = must(w.hearing)
  const own = hearing.id === heardAs(d, live.key)
  const changed = changedOf(declared.from ?? [], must(w.begun.running[d.ref]), current(w, d.ref))
  defect(w, circleSaid(`${where} ${d.kind} ${d.name}`, own ? undefined : hearing.said, changed), {
    ref: d.ref,
    inStep: true,
  })
  const now = declaredAt(w, d.entry, d.kind, d.name)
  setDecl(w, d, { live: now.live.map((one) => (one.id === live.id ? { ...one, held: args } : one)) })
}

/** Begins one thing a declaration asks for: starts the state, follows the view, or launches the read. */
const begin = (w: Working, d: Decl, item: Wanted[number]): void => {
  const { declared } = declarationOf(w, d)
  const r = current(w, d.ref)
  if (d.kind === 'starts') {
    const ref = childRef(d.ref, d.name, item.key)
    const there = w.cfg.running[ref]?.run
    w.because = item.origin ?? []
    start(
      w,
      ref,
      (declared as Starts).state,
      item.args as Fields,
      { starter: d.ref, line: r.line, owner: r.owner },
      true,
    )
    const child = w.cfg.running[ref]
    // One that could not be started is not asked for again until what it is asked from changes
    // One that ran there already is another's: what another declaration of this state started, or an input
    if (child === undefined || child.run === there)
      return void setDecl(w, d, { wanted: declaredAt(w, d.entry, d.kind, d.name).wanted.filter((one) => one !== item) })
    const now = declaredAt(w, d.entry, d.kind, d.name)
    return void setDecl(w, d, {
      live: [...now.live, { key: item.key, args: item.args, id: child.run, ref, ...askedWith(w, item) }],
    })
  }
  const id = nextId(w)
  if (d.kind === 'follows') {
    const { feature, view } = declared as Follows
    w.out.push({ kind: 'follow', follow: id, ref: d.ref, feature, view, args: item.args })
  } else {
    const every = pollOf(declared as Loads)
    // One that waits before its first read is read when its timer expires, unless this step asks it again
    if (every?.after && !w.again.has(JSON.stringify([d.entry, d.name, item.key]))) poll(w, d, item.key, every.ms)
    else {
      const waiting = { kind: 'load', ref: d.ref, entry: d.entry, name: d.name, key: item.key } as const
      queue(w, { ...waiting, id, input: undefined, given: item.args, borrows: item.borrows })
    }
  }
  const now = declaredAt(w, d.entry, d.kind, d.name)
  setDecl(w, d, { live: [...now.live, { ...item, id, ref: undefined, ...askedWith(w, item) }] })
}

/** Ends one thing a declaration has live: stops the state, stops following the view, or drops the read. */
const end = (w: Working, d: Decl, live: Live): void => {
  if (d.kind === 'starts') {
    const replacement = d.wanted.find((item) => item.key === live.key)
    w.because = (replacement ? replacement.origin : live.removal) ?? []
    takeDown(stopAlone(w, current(w, must(live.ref))))
  } else if (d.kind === 'follows') unfollow(w, live.id)
  else {
    const work = w.cfg.work.filter((work) => work.id === live.id && work.flying)
    takeBack(w, work)
    // What waits for a slot or for its timer is owed nothing
    const timers = w.cfg.timers.filter(
      (timer) => timer.poll && timer.entry === d.entry && timer.name === d.name && timer.key === live.key,
    )
    for (const timer of timers) untimer(w, timer.id)
    w.cfg = {
      ...w.cfg,
      waiting: w.cfg.waiting.filter((one) => one.id !== live.id),
      timers: w.cfg.timers.filter((timer) => !timers.includes(timer)),
    }
  }
  setDecl(w, d, { live: declaredAt(w, d.entry, d.kind, d.name).live.filter((other) => other.id !== live.id) })
  if (d.kind === 'loads') fill(w, d.ref, d.entry, 'load', d.name)
}

/**
 * Brings what is live to what the data asks for, one kind of change at a time, and says whether it made any.
 * `begin` starts what is asked for and not there. `again` ends what is asked for with other args, or was told to
 * reload, for `begin` to start anew. `end` ends what is no longer asked for. Each is done only when the one
 * before it has nothing left and the step has nothing queued, so a key a later handler restores was never ended.
 */
const declId = (d: Decl): string => JSON.stringify([d.entry, d.kind, d.name])

const reconcile = (w: Working, phase: 'begin' | 'again' | 'end'): boolean => {
  let did = false
  if (phase === 'begin') w.deferredDirty.clear()
  if (phase === 'again') {
    // Each read is asked again once for what was asked of it, however many handlers asked
    const asked = new Set<string>()
    for (const { entry, name, key } of w.reloads.splice(0)) {
      const found = w.cfg.decls.find((d) => d.entry === entry && d.kind === 'loads' && d.name === name)
      const all = JSON.stringify([entry, name])
      const once = key === undefined ? all : JSON.stringify([entry, name, key])
      if (found === undefined || asked.has(once) || asked.has(all)) continue
      asked.add(once)
      let went = true
      const threw = (): void => void (went = false)
      const d = key === undefined ? evaluate(w, found, true, threw) : askAgain(w, found, key, threw)
      // One that could not be asked goes on as it was, which is not launched again
      if (!went) continue
      for (const live of d.live) {
        // What this step launched, and what waits for a slot, has not begun to run, so it reads what a reload would
        if ((key !== undefined && live.key !== key) || live.id > w.since) continue
        if (w.cfg.waiting.some((one) => one.id === live.id)) continue
        w.again.add(JSON.stringify([d.entry, d.name, live.key]))
        end(w, d, live)
        did = true
      }
      if (d.wanted.some((item) => !d.live.some((live) => live.key === item.key))) w.deferredDirty.add(declId(d))
    }
  }
  // By place, since beginning a state adds what it declares to the end, and it is asked in this same pass
  for (let at = 0; at < w.cfg.decls.length; at++) {
    const d = evaluate(w, must(w.cfg.decls[at]))
    if (phase === 'begin') {
      for (const item of d.wanted) {
        const now = declaredAt(w, d.entry, d.kind, d.name)
        if (now.live.some((live) => live.key === item.key)) continue
        if (d.kind === 'starts' && spent(w)) {
          halt(w)
          return true
        }
        begin(w, d, item)
        did = true
      }
      continue
    }
    for (const live of d.live) {
      const want = d.wanted.find((item) => item.key === live.key)
      if (phase === 'again') {
        if (want === undefined) continue
        if (d.dirty === undefined || (d.dirty !== true && (live.key === undefined || !d.dirty.includes(live.key))))
          continue
        let unchanged = false
        try {
          unchanged = same(want.args, live.held)
        } catch (error) {
          defect(
            w,
            `${declarationOf(w, d).where}: comparing what ${d.kind} ${d.name} asks for threw: ${textOf(error)}`,
            {
              ref: d.ref,
              inStep: true,
            },
          )
        }
        if (unchanged) continue
      } else if (want !== undefined) {
        continue
      }
      if (phase === 'again' && circling(w, d, live)) {
        refuseCircle(w, d, live, must(want).args)
        continue
      }
      if (phase === 'again') w.again.add(JSON.stringify([d.entry, d.name, live.key]))
      end(w, d, live)
      did = true
    }
  }
  return did
}

/**
 * Runs the handler of something a declaration has live, and hears it for the rest of the step: nothing the step
 * does may ask it again, nor what led to it being asked (`circling`).
 */
const deliver = (
  w: Working,
  d: Decl,
  id: number,
  kind: 'updated' | 'done' | 'progress',
  since: number | undefined,
  call: (scope: KeyedScope) => Next | void,
): void => {
  const live = must(d.live.find((live) => live.id === id))
  const { depth, where } = declarationOf(w, d)
  w.hearing = { id: heardAs(d, live.key), said: `${where} ${d.kind} ${d.name}`, because: live.because }
  const record = { ref: d.ref, kind, name: d.name, ...(since === undefined ? {} : { since }) } as const
  handle(
    w,
    record,
    () =>
      apply(
        w,
        d.ref,
        within(w, d.ref, depth, (scope) => call({ ...scope, key: live.key })),
      ),
    (error) => reportFailure(w, record, error),
  )
}

/** The rows of a view a state follows. Rows for a follow that has ended are too late. */
const view = (w: Working, follow: number, rows: unknown): void => {
  if (w.refusing) return
  const d = w.cfg.decls.find((d) => d.kind === 'follows' && d.live.some((live) => live.id === follow))
  if (d === undefined) return
  const declared = declarationOf(w, d).declared as Follows
  const { updated } = declared
  deliver(w, d, follow, 'updated', undefined, (scope) => forStep(updated)(rows, scope))
}

/**
 * Whoever made some asks is no longer there for their answers: the work of each is aborted and answers nobody, and
 * each that was kept ends. Where the asker is work that has ended, which may be running yet, each is `told` how it
 * ended; an asker that left is sent nothing. Work that nobody has a use for from here on has none for what it asked in
 * turn, so that ends with it.
 */
const gone = (
  w: Working,
  theirs: (from: string, by: number | undefined) => boolean,
  told?: (name: string) => Outcome,
): void => {
  let unwanted = endAsked(w, theirs, told)
  // Link by link, as what was asked for an answer may have asked in turn, however long that goes on
  while (unwanted.length > 0) unwanted = unwanted.flatMap((id) => endAsked(w, (_from, by) => by === id, workEnded))
}

/** Ends what some asker asked, and says which work nobody has a use for since. */
const endAsked = (
  w: Working,
  theirs: (from: string, by: number | undefined) => boolean,
  told: ((name: string) => Outcome) | undefined,
): number[] => {
  const asked = (work: WorkEntry): boolean => work.from !== undefined && theirs(work.from, work.by)
  const unwanted: number[] = []
  for (const work of w.cfg.work) {
    if (!asked(work)) continue
    const r = current(w, work.ref)
    const def = must(defsOn(r.def, r.path)[r.entered.indexOf(work.entry)])
    if (work.forward !== undefined || (must(own(decl(def, 'answers'), work.name)) as TwoPhase).done === undefined) {
      discard(w, work.id)
      unwanted.push(work.id)
    }
    abort(w, work.id)
    if (told !== undefined) answer(w, must(work.from), told(work.name))
  }
  if (w.cfg.work.some(asked)) {
    const left = (work: WorkEntry): WorkEntry => ({
      ...work,
      from: undefined,
      ...(unwanted.includes(work.id) && { unwanted: true, flying: !begunHere(w, work.id) }),
    })
    w.cfg = { ...w.cfg, work: w.cfg.work.map((work) => (asked(work) ? left(work) : work)) }
  }
  // One this step launched has not left it, so it is taken back and never runs
  for (const id of unwanted) unlaunch(w, id)
  const kept = (kept: Kept): boolean => kept.item.kind === 'ask' && theirs(kept.item.from, kept.item.by)
  for (const one of w.cfg.kept.filter(kept)) {
    const name = one.item.kind === 'ask' ? one.item.name : ''
    w.out.push({ kind: 'trace', about: 'gone', line: `${one.ref}: whoever asked ${name} left while it was kept` })
    if (told !== undefined && one.item.kind === 'ask') answer(w, one.item.from, told(name))
  }
  if (w.cfg.kept.some(kept)) w.cfg = { ...w.cfg, kept: w.cfg.kept.filter((one) => !kept(one)) }
  return unwanted
}

/** How an ask made by work ends when the work has: given up, since nobody is left to use its answer. */
const workEnded = (name: string): Outcome => failure('abandoned', `the work that asked ${name} has ended`)

/** The work that made an ask, for as long as somebody has a use for it and it runs still. */
const askerOf = (w: Working, by: number): WorkEntry | undefined =>
  w.cfg.work.find((work) => work.id === by && work.flying && !work.landed && !work.unwanted)

/** An ask arrives. One made by work nests under the asks that work answers, and is refused past the limit on depth. */
const ask = (w: Working, input: Input & { kind: 'ask' }): void => {
  let chain: readonly string[] = []
  if (input.by !== undefined) {
    const by = askerOf(w, input.by)
    if (by === undefined) return answer(w, input.from, workEnded(input.name))
    chain = by.chain
    if (chain.length >= w.cfg.limits.asks) {
      const target = `${input.to} ${input.name}`
      const first = chain.indexOf(target)
      const message =
        first === -1
          ? `Ask depth exceeded (${chain.length}): ${[...chain, target].join(' -> ')}`
          : `Ask cycle (depth ${chain.length}): ${[...chain.slice(first), target].join(' -> ')}`
      defect(w, message, { ref: by.ref })
      return answer(w, input.from, failure('failed', message))
    }
  }
  w.queue.push({
    ref: input.to,
    item: {
      kind: 'ask',
      name: input.name,
      args: input.args,
      from: input.from,
      by: input.by,
      chain,
      ...originOf(input),
      ...(input.root === true ? { root: true as const } : {}),
      ...(input.run === undefined ? {} : { run: input.run }),
    },
  })
}

// ---- The step ----

/**
 * The states whose calls, loads or timers a reader sees other than before the step, and which of the two: those
 * in `changes` first, in the order they changed, then the rest by address.
 */
const flown = (w: Working, before: Cfg): Map<string, { pending: boolean; armed: boolean }> => {
  // No name can have changed what it has in flight if neither side has work, waiting calls or timers.
  const quiet = (cfg: Cfg) => cfg.work.length === 0 && cfg.waiting.length === 0 && cfg.timers.length === 0
  if (quiet(before) && quiet(w.cfg)) return new Map()
  const refs = [...new Set([...Object.keys(before.running), ...Object.keys(w.cfg.running)])].sort()
  const order = [...new Set(w.changes.map((change) => change.ref))]
  const flight = new Map<string, { pending: boolean; armed: boolean }>()
  for (const ref of [...order, ...refs.filter((ref) => !order.includes(ref))]) {
    const then = flightOf(before, ref)
    const now = flightOf(w.cfg, ref)
    const pending = !same(then.pending, now.pending)
    const armed = !same(then.armed, now.armed)
    if (pending || armed) flight.set(ref, { pending, armed })
  }
  return flight
}

/** What the step sends: nothing of what it began and ended itself, neither its beginning nor its end. */
const unsent = (w: Working): void => {
  if (w.withdrawn.length === 0) return
  const ids = new Set(w.withdrawn)
  if (w.discarded) w.discarded = w.discarded.filter((id) => !ids.has(id))
  const kept = w.out.filter(
    (output) =>
      !(output.kind === 'launch' && ids.has(output.work)) &&
      !(output.kind === 'abort' && ids.has(output.id)) &&
      !(output.kind === 'timer' && ids.has(output.timer)) &&
      !(output.kind === 'untimer' && ids.has(output.timer)) &&
      !(output.kind === 'acquire' && ids.has(output.hold)) &&
      !((output.kind === 'follow' || output.kind === 'unfollow') && ids.has(output.follow)),
  )
  w.out.length = 0
  for (const output of kept) w.out.push(output)
}

const finish = (w: Working, before: Config): Stepped => {
  unsent(w)
  const flight = flown(w, open(before))
  if (w.handled.length === 0) {
    const config = w.cfg === open(before) ? before : close(w.cfg)
    // What is in flight changed with no handler run: readers are shown it, and no step is logged
    if (flight.size === 0) return { config, outputs: w.out }
    return { config, outputs: [{ kind: 'publish', changed: [...flight.keys()] }, ...w.out] }
  }
  const changed: Record<string, Changed> = Object.create(null)
  for (const { ref, fields, moved } of w.changes) {
    const so = changed[ref]
    changed[ref] = {
      fields: [...new Set([...(so?.fields ?? []), ...fields])].sort(),
      moved: moved || (so?.moved ?? false),
      at: w.cfg.running[ref]?.path.join('.'),
      pending: flight.get(ref)?.pending ?? false,
      armed: flight.get(ref)?.armed ?? false,
    }
  }
  for (const [ref, { pending, armed }] of flight) {
    changed[ref] ??= { fields: [], moved: false, at: w.cfg.running[ref]?.path.join('.'), pending, armed }
  }
  const refs = Object.keys(changed)

  const outputs: Output[] = refs.length === 0 ? [...w.out] : [{ kind: 'publish', changed: refs }, ...w.out]
  const left: Record<string, number> = Object.create(null)
  for (const output of outputs) left[output.kind] = (left[output.kind] ?? 0) + 1
  const sent: Sent[] = []
  for (const output of outputs) {
    if (output.kind === 'send') sent.push({ kind: 'send', to: output.peer, name: must(w.sendNames.get(output)) })
    if (output.kind === 'answer')
      sent.push({ kind: 'answer', to: output.to, outcome: output.outcome.ok ? 'ok' : output.outcome.failure.kind })
  }
  outputs.push({
    kind: 'log',
    step: {
      number: w.number,
      now: w.now,
      began: w.input.kind,
      status: w.halted ? 'halted' : 'committed',
      handled: w.handled,
      changed,
      left,
      sent,
    },
  })
  return { config: close({ ...w.cfg, steps: w.number, now: w.now }), outputs }
}

const DEFAULTS: Limits = { budget: 1000, keep: 64, steps: Number.POSITIVE_INFINITY, asks: 64 }

/** The limits a configuration is made with, or a throw for one that is no count. */
const limitsOf = (setup: Setup): Limits => {
  const limits = { ...DEFAULTS, ...setup.limits }
  const least = { budget: 1, keep: 0, steps: 0, asks: 1 } as const
  for (const name of Object.keys(least) as (keyof Limits)[]) {
    const limit: unknown = limits[name]
    const count = typeof limit === 'number' && (Number.isInteger(limit) || limit === Number.POSITIVE_INFINITY)
    if (!count || limit < least[name])
      throw new TypeError(`the limit ${name} is ${String(limit)}, and is a whole number of at least ${least[name]}`)
  }
  return limits
}

const create = (setup: Setup = {}): Config =>
  close({
    limits: limitsOf(setup),
    now: Number.NEGATIVE_INFINITY,
    ids: 0,
    steps: 0,
    spent: false,
    running: Object.create(null) as Record<string, Running>,
    work: [],
    holds: [],
    timers: [],
    waiting: [],
    kept: [],
    stopping: [],
    departing: [],
    decls: [],
    reloads: [],
  })

// An invalid envelope can still contain a getter on its diagnostic string conversion.
const describe = (value: unknown): string => {
  if (typeof value === 'object' && value !== null) return 'an object'
  return typeof value === 'function' ? 'a function' : String(value)
}
const text = (value: unknown): boolean => typeof value === 'string'
const count = (value: unknown): boolean => typeof value === 'number'
/** One that is no number is not equal to itself, and nothing asked with it could be found again. */
const token = (value: unknown): boolean => value === undefined || (count(value) && !Number.isNaN(value))
const flag = (value: unknown): boolean => value === undefined || value === true

/** What each kind of input must say for a step to be taken on it. What it carries is looked at where it is used. */
const SAYS: Readonly<Record<string, Readonly<Record<string, (value: unknown) => boolean>>>> = {
  start: { ref: text, owner: (value) => value === undefined || text(value) },
  stop: { ref: (value) => value === undefined || text(value), request: token },
  drain: { owner: text, request: token },
  view: { follow: count },
  event: { to: text },
  ask: { to: text, name: text, from: text, root: (value: unknown) => value === undefined || value === true },
  progress: { work: count, updates: Array.isArray },
  'asker-gone': { from: text },
  landed: { work: count },
  settled: { work: count },
  expired: { timer: count },
  acquired: { hold: count, retire: flag, skipped: flag },
  updated: { hold: count, operation: count, retire: flag, skipped: flag },
  reported: {
    hold: count,
    operation: (value) => value === undefined || count(value),
    via: (value) => value === undefined || Array.isArray(value),
  },
  released: { hold: count, unconfirmed: flag },
  abandoned: { id: count, operation: (value) => value === undefined || count(value), why: text },
}

const checkEnvelope = (fields: Readonly<Record<string, unknown>>): string | undefined => {
  const kind = fields['kind']
  const says = typeof kind === 'string' ? own(SAYS, kind) : undefined
  if (says === undefined) return `its kind is ${describe(kind)}, which is no kind of input`
  for (const [field, right] of Object.entries(says)) {
    if (!right(fields[field])) return `it is a ${String(kind)} whose ${field} is ${describe(fields[field])}`
  }
  return undefined
}

/**
 * How something ended, as an outcome made here from what the input said, each field read once. What cannot be
 * read is `wrong`. A malformed acquisition that did not say it failed can still owe a release.
 * The caller keeps that obligation separate from the authority to serve or replace a resource.
 */
const ended = (
  history: History,
  parent: object,
  kind: string,
  source: unknown,
): { outcome: WorkOutcome | Settled; wrong?: string } => {
  let outcome: Captured | Readonly<Fields>
  let wrong: string | undefined
  try {
    outcome = history.input(parent, source, 'outcome')
  } catch (error) {
    wrong = textOf(error)
    // A refused acquisition may still have said it failed. Inspect only the partial observation,
    // never the caller's value. Otherwise we owe a release for what might have been acquired.
    if (isRefused(error)) outcome = error.partial
  }
  const failed = (message: string): { outcome: WorkOutcome; wrong: string } => ({
    outcome: history.own({ ok: false as const, failure: history.own({ kind: 'failed' as const, message }) }),
    wrong: message,
  })
  const read = (field: string): Checked =>
    table(outcome) && Object.hasOwn(outcome, field) ? outcome[field] : undefined
  const ok = read('ok')
  if (typeof ok !== 'boolean') wrong ??= 'it does not say whether it went well'
  if (kind !== 'settled' && ok !== false) return { outcome: { ok: true }, ...(wrong === undefined ? {} : { wrong }) }
  if (wrong !== undefined) return failed(wrong)
  if (ok === true) return { outcome: history.own({ ok: true as const, value: read('value') }) }
  const failure = read('failure')
  if (
    !table(failure) ||
    !lists(failure, 'kind') ||
    !text(failure['kind']) ||
    !lists(failure, 'message') ||
    !text(failure['message'])
  )
    return failed('it failed, and does not say how')
  return { outcome: history.own({ ok: false as const, failure: failure as typeof failure & WorkFailure }) }
}

/**
 * An input as the fields it held when it arrived: each is read once, here, and no getter is called to read it.
 * What is no input is not taken, and what is wrong with it is given instead: one that is not a plain object, one
 * that reads a field through a getter, one of no kind, and one that does not say what its kind must.
 */
const enveloped = (input: unknown): Input | string => {
  if (!table(input)) return 'it is not a plain object'
  const fields: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string') continue
    const held = Object.getOwnPropertyDescriptor(input, key)
    if (!held?.enumerable) continue
    if (!('value' in held)) return `it reads ${key} through a getter, so it is not one input`
    fields[key] = held.value
  }
  const issue = checkEnvelope(fields)
  return issue === undefined ? (fields as unknown as Input) : (envelopeFailure(input) ?? issue)
}

/** An input as it arrived, with how what it brings back ended, and what was wrong with that. */
const arrived = (history: History, given: Input): { input: Input; wrong?: string } | string => {
  const input = enveloped(given)
  if (typeof input === 'string') return input
  const { kind } = input
  if (kind !== 'settled' && kind !== 'acquired' && kind !== 'updated' && kind !== 'released') return { input }
  const { outcome, wrong } = ended(history, given, kind, input.outcome)
  return { input: Object.assign(input, { outcome }), ...(wrong === undefined ? {} : { wrong }) }
}

const advance = (
  history: History,
  config: Config,
  given: Input,
  unit: Unit = (run) => run(),
  handed?: boolean,
): Stepped => {
  const cfg = open(config)
  let read: ReturnType<typeof arrived>
  try {
    read = arrived(history, given)
  } catch (error) {
    // Looking at what was handed over threw, which no value does
    read = `it could not be read: ${textOf(error)}`
  }
  const input = typeof read === 'string' ? ({ at: cfg.now, kind: 'stop' } satisfies Input) : read.input
  const w: Working = {
    history,
    cfg,
    input,
    unit,
    // Time does not go back, and an `at` that is no time, no number or none that ends, gives none
    now: Number.isFinite(input.at) && input.at > cfg.now ? input.at : cfg.now,
    number: cfg.steps + 1,
    refusing: cfg.steps >= cfg.limits.steps,
    out: [],
    sendNames: new Map(),
    withdrawn: [],
    queue: [],
    head: 0,
    handled: [],
    changes: [],
    count: 0,
    halted: false,
    setupMoves: 0,
    setupMoving: undefined,
    reloads: [...cfg.reloads],
    calling: [],
    again: new Set(),
    deferredDirty: new Set(),
    since: cfg.ids,
    begun: cfg,
    doing: undefined,
    places: [],
    hearing: undefined,
    because: [],
  }
  if (typeof read === 'string') {
    defect(w, `an input was not taken: ${read}`)
    return finish(w, config)
  }
  if (read.wrong !== undefined) defect(w, `an input did not say how something ended: ${read.wrong}`)

  if (w.refusing && (input.kind === 'start' || input.kind === 'event' || input.kind === 'ask')) {
    if (!cfg.spent) {
      defect(w, `the system has taken the ${cfg.limits.steps} steps it is allowed, and takes only a stop now`)
      w.cfg = { ...w.cfg, spent: true }
    }
    if (input.kind === 'ask')
      answer(w, input.from, failure('unavailable', `the system takes no more steps, so ${input.name} was not taken`))
    return finish(w, config)
  }

  // The envelope was copied by arrived. Replace all outside values on that copy before dispatch.
  // An origin may share parts with the payload. Treat the pair as a single observation.
  let eventType: string | undefined
  let givenIsTable = true
  try {
    if (input.kind === 'event' || input.kind === 'reported') {
      // Only a raw replay can supply outside causes. The host attaches the
      // instruction's frozen IDs to a private envelope and captures the event.
      if (!handed && input.kind === 'reported' && input.via !== undefined)
        Object.assign(input, history.input(given, { event: input.event, via: input.via }))
      else if (input.kind === 'event' && input.origin !== undefined)
        Object.assign(input, history.input(given, { event: input.event, origin: input.origin }))
      else Object.assign(input, { event: history.input(given, input.event, 'event') })
      if (input.kind === 'reported' && input.via !== undefined && !validCauses(input.via))
        throw new Refused('invalid resource cause')
      eventType = eventOf(input.event).type
    }
    if (input.kind === 'ask') {
      if (input.origin !== undefined)
        Object.assign(input, history.input(given, { args: input.args, origin: input.origin }))
      else Object.assign(input, { args: history.input(given, input.args, 'args') })
    }
    if (input.kind === 'start' && input.given !== undefined) {
      Object.assign(input, { given: history.input(given, input.given, 'given') })
      givenIsTable = table(input.given)
    }
    if (input.kind === 'progress') Object.assign(input, { updates: history.input(given, input.updates, 'progress') })
    if (input.kind === 'view') Object.assign(input, { rows: history.input(given, input.rows, 'rows') })
  } catch (error) {
    // An input that is not one value is not taken: no handler sees it
    const why = textOf(error)
    defect(w, `an input was not taken: ${why}`)
    if (input.kind === 'ask') answer(w, input.from, failure('failed', `${input.name} was not taken: ${why}`))
    return finish(w, config)
  }

  switch (input.kind) {
    case 'start':
      start(
        w,
        input.ref,
        input.state,
        input.given === undefined ? {} : (input.given as Fields),
        { owner: input.owner },
        givenIsTable,
      )
      break
    case 'stop':
      stop(w, input.ref, tokenOf(input))
      break
    case 'drain':
      drainOwner(w, input.owner, tokenOf(input))
      break
    case 'view':
      view(w, input.follow, input.rows)
      break
    case 'event':
      w.queue.push({
        ref: input.to,
        item: {
          kind: 'event',
          event: input.event,
          type: must(eventType),
          inside: false,
          ...originOf(input),
          ...(input.run === undefined ? {} : { run: input.run }),
        },
      })
      break
    case 'ask':
      ask(w, input)
      break
    case 'progress':
      progress(w, input.work, input.updates)
      break
    case 'asker-gone':
      gone(w, (from) => from === input.from)
      break
    case 'landed': {
      const work = w.cfg.work.find((entry) => entry.id === input.work)
      if (!work?.flying || work.landed) break
      w.cfg = { ...w.cfg, work: w.cfg.work.map((entry) => (entry === work ? { ...entry, landed: true } : entry)) }
      gone(w, (_from, by) => by === work.id, workEnded)
      break
    }
    case 'settled':
      settled(w, input.work, input.outcome)
      break
    case 'expired':
      expired(w, input.timer)
      break
    case 'acquired':
    case 'updated':
    case 'released':
      landedHold(w, input, read.wrong !== undefined)
      break
    case 'abandoned':
      abandoned(w, input)
      break
    case 'reported':
      reported(w, input, must(eventType))
      break
  }
  // What was said is handled, then what the data now asks for is begun, until both are quiet. Only then is what
  // it no longer asks for ended, so that nothing a later handler of this step restores is ended and begun again.
  for (;;) {
    drain(w)
    // What follows from data is begun and ended by a step. An input that took none begins nothing, what a halted
    // step left owed included: that waits for the next step.
    if (w.halted || w.refusing || w.handled.length === 0) break
    if (!reconcile(w, 'begin') && !reconcile(w, 'again') && !reconcile(w, 'end')) {
      if (w.cfg.decls.some((d) => d.dirty !== (w.deferredDirty.has(declId(d)) ? true : undefined))) {
        w.cfg = {
          ...w.cfg,
          decls: w.cfg.decls.map((d) => {
            const next = w.deferredDirty.has(declId(d)) ? (true as const) : undefined
            return d.dirty === next ? d : { ...d, dirty: next }
          }),
        }
      }
      break
    }
  }
  // What a halted step did not get to reload is kept for the step after it
  const kept = w.cfg.reloads
  if (w.reloads.length !== kept.length || w.reloads.some((reload, at) => reload !== kept[at]))
    w.cfg = { ...w.cfg, reloads: [...w.reloads] }
  // A handler budget halt still publishes its edits. Nothing else needs to run to reconcile them.
  finishHolds(w)
  bindFinal(w)
  joined(w)
  const result = finish(w, config)
  if (!w.discarded?.length && !w.holdFailureReported) return result
  return {
    ...result,
    ...(w.discarded?.length && { discarded: w.discarded }),
    ...(w.holdFailureReported && { holdFailureReported: true }),
  }
}

const snapshot = (config: Config): Readonly<Record<string, Value>> => {
  const all: Record<string, OwnedValue> = Object.create(null)
  const cfg = open(config)
  for (const r of Object.values(cfg.running)) all[r.ref] = valueOf(cfg, r)
  return freezeOwned(reader, all)
}

/** How much a value keeps: each field of each plain object and each place of each list it reaches, once. */
const sizeOf = (config: Config): number => {
  const pending: unknown[] = [config]
  const seen = new Set<object>()
  let size = 0
  while (pending.length > 0) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object' || seen.has(value) || defined(value) || isDeclaration(value))
      continue
    seen.add(value)
    try {
      if (!plain(value)) continue
      for (const key of Reflect.ownKeys(value)) {
        if (key === 'length' && Array.isArray(value)) continue
        try {
          const field = Reflect.getOwnPropertyDescriptor(value, key)
          size++
          if (field !== undefined && 'value' in field) pending.push(field.value)
        } catch {
          // A proxy may refuse only this key. Its other fields can still be counted.
        }
      }
    } catch {
      // A stored proxy may have been revoked. Count the other values we can still inspect.
    }
  }
  return size
}

/** What a stop or a drain would cover if a step took it now: as `stop` and `drainOwner` have it. */
const wouldCover = (cfg: Cfg, of: Covers): Pick<Stopping, 'owner' | 'runs'> => {
  if ('owner' in of) return { owner: of.owner, runs: [] }
  const { stopped, departing } = stopOf(cfg, of.ref)
  // One that another started is its starter's alone to stop
  const runs = [...stopped.filter((r) => r.starter === undefined), ...departing].map(({ run }) => run)
  return { owner: undefined, runs }
}

const owed: Kernel['owed'] = (config, id) => {
  const { work, holds } = open(config)
  const piece = work.find((one) => one.id === id)
  if (piece)
    return Object.freeze({
      ref: piece.ref,
      where: piece.where,
      owner: piece.owner,
      what: workOf(piece),
      ending: endingWork(piece),
      queued: false,
    })
  const hold = holds.find((one) => one.id === id && one.phase.kind !== 'empty')
  return (
    hold &&
    Object.freeze({
      ref: hold.ref,
      where: hold.where,
      owner: hold.owner,
      what: holdOf(hold),
      ending: ending(hold),
      queued: queued(hold),
    })
  )
}

/** The state an input is for: the one it names, or the one that has what it comes back from. */
const stateOf: Kernel['stateOf'] = (config, given) => {
  const cfg = open(config)
  let input: Input | string
  try {
    input = enveloped(given)
  } catch {
    return undefined
  }
  if (typeof input === 'string') return undefined
  switch (input.kind) {
    case 'start':
    case 'stop':
      return input.ref
    case 'event':
    case 'ask':
      return input.to
    case 'progress':
    case 'landed':
    case 'settled': {
      const { work: id } = input
      return cfg.work.find((work) => work.id === id)?.ref
    }
    case 'expired': {
      const { timer: id } = input
      return cfg.timers.find((timer) => timer.id === id)?.ref
    }
    case 'view': {
      const { follow: id } = input
      return cfg.decls.find((d) => d.kind === 'follows' && d.live.some((live) => live.id === id))?.ref
    }
    case 'acquired':
    case 'updated':
    case 'reported':
    case 'released': {
      // One that failed to be acquired is kept for what its state asks next, and nothing comes back from it
      const { hold: id } = input
      return cfg.holds.find((hold) => hold.id === id && hold.phase.kind !== 'empty')?.ref
    }
    case 'abandoned':
      return owed(config, input.id)?.ref
    default:
      return undefined
  }
}

/** The reference kernel. */
export const reference: Kernel = {
  gate,
  create,
  ...stepping(reader, isolateStep(advance), create, checkEnvelope),
  read: (config, ref) => {
    const cfg = open(config)
    const r = cfg.running[ref]
    return r === undefined ? undefined : valueOf(cfg, r)
  },
  run: (config, ref) => open(config).running[ref]?.run,
  stateOf,
  owed,
  awaited: (config, request) => {
    const cfg = open(config)
    const { stopping, work, holds } = cfg
    const waiting =
      typeof request === 'number'
        ? stopping.filter((one) => one.request?.request === request)
        : [wouldCover(cfg, request)]
    // One that failed to be acquired is kept for what its state asks next, and is owed nothing
    return [...work, ...holds.filter(({ phase }) => phase.kind !== 'empty')]
      .filter((debt) => waiting.some((one) => covers(one, debt)))
      .map(({ id }) => id)
      .sort((a, b) => a - b)
  },
  binding: (borrows, name) => {
    const bound = (borrows as unknown as readonly Bound[]).find((one) => one.name === name)
    return bound && Object.freeze({ slot: bound.slot, revision: bound.revision })
  },
  snapshot,
  idle: (config) => {
    const cfg = open(config)
    // A stop that is not finished is owed work or a release, so it needs no clause of its own
    return cfg.work.length === 0 && cfg.holds.every((hold) => hold.phase.kind === 'held' || hold.phase.kind === 'empty')
  },
  size: sizeOf,
}
