// The kernel: the contract over a configuration that is indexed and shared. `README.md` beside this says what each
// structure costs.
//
// A configuration is a value that is never written to. A step works on a copy of its bindings, each a map that
// shares all it does not change with the one before, so a handler that fails is undone by putting the bindings back
// and cutting off what it added to the step's outputs and queue.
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
  type Handler,
  type Borrows,
  type Hold,
  type HoldBinding,
  type HoldFailure,
  type Input,
  isAnswered,
  isForwarded,
  isPrepared,
  type Kernel,
  type Untimed,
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
import { compile, type Declaration, isCompiledDef, type Node, nothingOf, type Sort } from './definition.ts'
import {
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
import { causedBy, feedback, givenUp, select, uncertain, validCauses } from '../contract/selection.ts'
import { reader } from './capture.ts'
import { gate } from './gate.ts'
import { ascending, drop, each, empty, get, isMap, type Key, type PMap, put } from './map.ts'
import { lists, plain, Refused, table } from './value.ts'

// ---- The configuration ----

type Item =
  | {
      readonly kind: 'event'
      readonly event: AnyEvent
      /** The event's `type`, read once when accepted so a late-throwing Proxy is never re-read outside `try`. */
      readonly type: string
      readonly inside: boolean
      /** What reported it, where something held did. */
      readonly hold?: number
      readonly operation?: number | undefined
      readonly tracing?: readonly number[] | undefined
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
      /** The asks the work that made this one answers at the end of. Nothing where no work asked. */
      readonly chain: Chain | undefined
      readonly origin?: unknown
      /** Asked as a `Root`: answered only by a state an input started. */
      readonly root?: true
      /** When set, answered only by the state running at `ref` with this exact `run`. */
      readonly run?: unknown
    }

/** The handler that raised, told or reported an event: the step it ran in, and which of that step's handlers. */
interface Cause {
  readonly step: number
  readonly count: number
}

/**
 * The asks a piece of work answers at the end of, the innermost first, each named `ref NAME`. An ask that work
 * makes nests under them, and a chain is one link longer than the one above, which it shares.
 */
interface Chain {
  readonly target: string
  readonly above: Chain | undefined
  readonly depth: number
}

interface Queued {
  readonly ref: string
  readonly item: Item
}

/** A call or a read that waits for a slot of its declaration. */
interface Waiting {
  readonly id: number
  readonly key: string | undefined
  /** What a call was called with. */
  readonly input: unknown
  /** What its work is given. */
  readonly given: unknown
  readonly borrows: Lent | undefined
}

/**
 * What one call or one load of a level has in flight or waiting for a slot. What waits is in line by a number of
 * its own, given as it comes, so the next to launch is at `head` or after it, past those taken back.
 */
interface Slot {
  /** How many are launched and have not settled or been dropped. */
  readonly flying: number
  readonly head: number
  readonly tail: number
  readonly line: PMap<Waiting>
  /** Under each key, the id of each that is in flight or waits, and its number in line. */
  readonly keys: PMap<PMap<number>>
}

/** One state on a running state's path, and what this entry of it owns. */
interface Level {
  readonly node: Node
  /** Names this entry of the state. */
  readonly entry: number
  /** The timers set on it, a load's included, by id: the order they were set. */
  readonly timers: PMap<true>
  /** The timers a handler set on it, by name and then by key, each with its id. */
  readonly armed: PMap<PMap<number>>
  /** What each of its calls and loads has in flight or waiting, by name, where any has. */
  readonly slots: PMap<Slot>
  /** What it is acquiring or holds, in the order declared. */
  readonly holds: readonly number[]
  /** The work it launched that has not settled, by id. */
  readonly work: PMap<true>
  /** Its write while that has not settled, or 0. */
  readonly write: number
  /** What the state under it postponed, by the order it was kept in. */
  readonly kept: PMap<Item>
  /** What it starts, follows and loads: the place of each, as its state declares them. */
  readonly decls: readonly number[]
}

/** One state running at an address. */
interface Running {
  readonly ref: string
  /** Which run of the address this is. */
  readonly run: number
  /** Its path, the root first. */
  readonly levels: readonly Level[]
  readonly data: Owned<Readonly<Fields>>
  /** What a reader is given, made when the path or the data last changed. */
  readonly value: OwnedValue
  /** What the root postponed. */
  readonly kept: PMap<Item>
  /** The address of the state that started it, where a state did. */
  readonly starter: string | undefined
  /** Its run and the runs of the states it was started under, the outermost first. */
  readonly line: readonly number[]
  /** Whoever the state an input started belongs to, and so everything started under it. */
  readonly owner: string | undefined
  /** What each hold on its path that work may borrow has selected, by name. */
  readonly bound: PMap<Bound>
}

/** Work that was launched and has not settled. Not `flying`, it was dropped and is only waited for. */
interface WorkEntry {
  readonly id: number
  readonly run: number
  readonly ref: string
  readonly depth: number
  readonly where: string
  readonly kind: 'answer' | 'write' | 'run' | 'load' | 'call'
  readonly name: string
  /** The key a read or a call is for, where it has one. */
  readonly key: string | undefined
  /** The call it is, as declared. */
  readonly call: Call | undefined
  /** The runs it is owed under: its state's, and those that state was started under. */
  readonly line: readonly number[]
  /** Whoever its state belongs to, which a drain waits by. */
  readonly owner: string | undefined
  /** The place of the declaration a read was launched for, or 0. */
  readonly decl: number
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
  /** The asks this work answers at the end of. Its own asks nest under them. */
  readonly chain: Chain | undefined
  /** The step it was launched in. */
  readonly step: number
  /** What runs when it settles: an answer's `done`, a forwarded ask's data, or its state's own. */
  readonly answer: TwoPhase | undefined
  readonly forward: ForwardTarget | undefined
  readonly done: ((outcome: WorkOutcome, scope: StepScope) => Next | void) | undefined
  /** What takes each update a state's own work reports. */
  readonly progress: ((update: unknown, scope: StepScope) => Next | void) | undefined
}

interface Target {
  readonly revision: number
  readonly input: Captured
  readonly because: readonly number[]
}

type Availability = Extract<Output, { kind: 'availability' }>
interface Selection {
  readonly slot: number
  readonly revision: number
  readonly dependencies?: readonly unknown[]
  readonly target?: Target | undefined
  readonly invalidatedBy?: readonly number[] | undefined
  /** Absent after an interrupted mutation. Even reverting to the original input needs an update. */
  readonly applied?: Target | undefined
  readonly report?: number | undefined
  readonly flight?: { readonly id: number; readonly target: Target; readonly cancelled: boolean } | undefined
  readonly retiring?: boolean
  readonly left?: boolean
  readonly blocked?: boolean
  readonly failure?: (HoldFailure & { readonly input?: Captured }) | undefined
  /** Why there is no target, where its args gave none. */
  readonly invalid?: WorkFailure | undefined
  /** What was last said of the slot, or is known without being said. */
  readonly status?: Availability['status']
  readonly said?: WorkFailure | undefined
  /** Index of the output reserved at entry, consumed in this step's selection pass. */
  readonly reservation?: number | undefined
}

interface HoldEntry {
  readonly id: number
  readonly run: number
  readonly ref: string
  readonly depth: number
  readonly where: string
  readonly name: string
  readonly status: 'acquiring' | 'held' | 'releasing' | 'updating' | 'vacant'
  /** A generation's listener keeps its acquisition cause until revoked. */
  readonly origin?: readonly number[] | undefined
  /** Fixed when retirement starts, even if a later exit or update delays release. */
  readonly retirement?: readonly number[] | undefined
  /** Only an update can delay issuing subsequent releases on this exit. */
  readonly after?: number | undefined
  readonly nextRelease?: number | undefined
  readonly selection: Selection
  readonly hold: Hold
  /** When it came to be held, among everything kept in order; 0 until then. */
  readonly since: number
  /** An update of it said that it could not clean up. Whatever waits for its release is told, however that ends. */
  readonly doubted?: true
  readonly line: readonly number[]
  readonly owner: string | undefined
}

interface TimerEntry {
  readonly id: number
  readonly ref: string
  readonly depth: number
  readonly name: string
  readonly key: string | undefined
  /** The timer as declared; none for a load's. */
  readonly arm: Arm | undefined
  /** The place of the load it asks again when it expires, or 0 for one a handler set. */
  readonly poll: number
  /** The step it was set in. */
  readonly step: number
}

/** Where something kept is: at an address, under the state at `depth`, or under the run itself at -1. */
interface KeptAt {
  readonly ref: string
  readonly depth: number
  readonly name: string
}

/** What one asker is owed, so that its leaving or its ending finds it without looking at anyone else's. */
interface Asker {
  readonly work: PMap<true>
  readonly kept: PMap<KeptAt>
}

/** A stop that waits for what it dropped to settle and what was held to be released. With an owner, a drain. */
interface Stopping {
  readonly ref: string | undefined
  readonly owner: string | undefined
  /** What it dropped, and what was in doubt already. */
  readonly gaveUp: readonly string[]
  /** All that it lists, each under its text: what was given up on since by its place, and -1 for the rest. */
  readonly listed: PMap<number>
  /** The token the input that asked for it gave. */
  readonly request: number | undefined
  /** Those of the runs it stopped that are still owed something. A drain waits by its owner instead. */
  readonly runs: PMap<true>
  /** Whether it is a state its starter stopped, which no input asked for. */
  readonly child: boolean
}

/** A read a handler asked to launch again: the place of what declares it, and the key where it named one. */
interface Reload {
  readonly place: number
  readonly key: string | undefined
}

/** What belongs to one owner, so that a drain finds it without looking at anyone else's. */
interface Owner {
  /** The states an input started for it that run, by run, each with its address. */
  readonly tops: PMap<string>
  /** Those of its states an input started, by run, under which something is owed. */
  readonly owed: PMap<true>
  /** The drains that wait for that to reach nothing, by the place each was given in order. */
  readonly drains: PMap<true>
}

/** One thing a declaration asks for, under one key: `at` is its place among the keys its `each` gave. */
interface Wanted {
  readonly origin?: readonly number[] | undefined
  readonly key: string | undefined
  readonly args: Captured
  readonly at: number
  readonly borrows?: Lent | undefined
}

/** One thing a declaration has live: a state it started, a view it follows or a read it launched. */
interface Live {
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
  /** What a read may borrow each time it is asked again with the same. */
  readonly borrows: Lent | undefined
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
  /** Its place among all that is declared, in the order it came to be: what is asked first is asked first. */
  readonly place: number
  readonly ref: string
  /** The depth of the state that declares it, and which of that state's declarations it is. */
  readonly depth: number
  readonly index: number
  /** A child starts after the event queue drains, sometimes even in a later step. */
  readonly origin?: readonly number[] | undefined
  readonly edits?: PMap<readonly number[]> | undefined
  /** A removed child can wait through further evaluations before its exit runs. */
  readonly removals?: PMap<readonly number[]> | undefined
  /** What the fields it is asked from held when it was last asked, or `undefined` before it has been. */
  readonly values: readonly unknown[] | undefined
  /** The keys it was last asked under, in the order its `each` gave them. */
  readonly asked: readonly (string | undefined)[]
  /** What it asked for when it was last asked, by key. */
  readonly wanted: PMap<Wanted>
  /** What it has live, by id, and the id of what is live under each key. */
  readonly live: PMap<Live>
  readonly keys: PMap<number>
  /** The timer under each key that asks a read again when it expires. */
  readonly polls: PMap<number>
  /**
   * How far into `asked` beginning has come where all of it is to be begun: every key before is begun or asks for
   * nothing. A step halted at the budget leaves it where it halted, for the next to go on from. Asking anew and
   * ending anything it has live set it back to the start, since a key before may then be to begin.
   */
  readonly begun: number
}

/** What of a declaration is to be brought to what it asks for: all of it, or what is under some keys. */
type Todo = true | PMap<true>

interface Cfg {
  readonly limits: Limits
  readonly now: Time
  /** The last identifier made. Runs, entries, work, holds and timers all draw on it. */
  readonly ids: number
  /** The last place given in the order things are kept, held and stopped in. It names nothing outside. */
  readonly order: number
  readonly steps: number
  /** Whether passing the limit on steps has been reported. */
  readonly spent: boolean
  /** How much is in flight: work not settled, and holds being acquired or released. */
  readonly busy: number
  readonly running: PMap<Running>
  readonly work: PMap<WorkEntry>
  readonly holds: PMap<HoldEntry>
  /** Only replacement generations need the extra indirection. */
  readonly generations: PMap<number>
  readonly affected: PMap<true | PMap<readonly number[]>>
  readonly timers: PMap<TimerEntry>
  /** What each asker is owed, by the token it asks with. */
  readonly askers: PMap<Asker>
  /** What each piece of work that asked is owed, by its id. An ask made by work is under both. */
  readonly askedBy: PMap<Asker>
  /**
   * What is owed under each run, where anything is: its own work and holds that have not settled, and the run of each
   * state it started under which something is owed, all by number. A run that is owed nothing is not here, and one
   * number is never given twice, so what is found here under a number of its own is a run.
   */
  readonly under: PMap<PMap<true>>
  /** The stops that wait for each stopped run, while something is owed under it. */
  readonly waits: PMap<PMap<true>>
  /** Where each stopped run ran, while something is owed under it, and those runs by where they ran. */
  readonly departing: PMap<string>
  readonly departed: PMap<PMap<true>>
  /** The stops and drains that have not finished, by the place each was given in order. */
  readonly stopping: PMap<Stopping>
  /** Those by the token each was asked with, where it had one. */
  readonly tokens: PMap<PMap<true>>
  /** What belongs to each owner, by its name. */
  readonly owners: PMap<Owner>
  /**
   * The states an input started that run under each address, by run with the address of each. Only an address
   * some such state is under is here, so one with no `/` in it adds nothing.
   */
  readonly above: PMap<PMap<string>>
  /** What states declare to follow from their data, by place. */
  readonly decls: PMap<Decl>
  /** The declaration each view that is followed belongs to, by the follow's id. */
  readonly follows: PMap<number>
  /** The declarations that may not be as their data asks, by place. Nothing else is looked at to reconcile. */
  readonly dirty: PMap<Todo>
  /** Reloads a halted step was asked for and did not get to. The next step does them. */
  readonly reloads: readonly Reload[]
}

const open = (config: Config): Cfg => config as unknown as Cfg
const close = (cfg: Cfg): Config => cfg as unknown as Config

// ---- A step in progress ----

interface Change {
  readonly ref: string
  readonly fields: readonly string[]
  readonly moved: boolean
}

/** What a handler asked of a call, done once the handler has returned and its change is made. */
interface Calling {
  readonly kind: 'call' | 'cancel'
  readonly ref: string
  /** The depth and entry of the state that declares the call. */
  readonly depth: number
  readonly entry: number
  readonly name: string
  readonly input: unknown
  readonly key: string | undefined
  /** What a call whose author wrote no `args` may borrow, as it was called. */
  readonly borrows: Lent | undefined
}

/**
 * The selection of a hold, as what is launched is bound to it. One made of fields this step changed has no number
 * until the step has made its last change. Until then it is this step's own to write to, and holds what the fields
 * held: whatever was bound to it meanwhile keeps the very object, so nothing has to be found to be told.
 */
interface Bound {
  readonly slot: number
  revision: number
  values?: readonly unknown[]
}

/** What work may borrow: the names its state sees, and the hold each is bound to. A launch shares both. */
interface Lent {
  readonly names: NonNullable<Node['lends']>
  readonly bound: PMap<Bound>
}

interface Working {
  readonly history: History
  /** The configuration as the step has made it so far. Only this object is written to, and it is the step's own. */
  s: { -readonly [K in keyof Cfg]: Cfg[K] }
  readonly input: Input
  readonly unit: Unit
  readonly now: Time
  /** The number this step has if it turns out to be one. */
  readonly number: number
  /** Past the limit on steps: no handler runs. A stop is still taken, and what is owed is still settled. */
  readonly refusing: boolean
  readonly out: Output[]
  /** What this step began, by the id of the work, the timer or the hold, for the outputs before `seen`. */
  readonly began: Set<number>
  seen: number
  /** Cached `event.type` for each `send` output pushed in this step, read once when `tell` accepted it. */
  sendNames?: Map<Output, string>
  /**
   * What the step began and then ended itself, by id: work, timers, holds and the views it followed.
   * Neither the beginning nor the end of any of it is sent, so nothing runs for it.
   */
  readonly withdrawn: number[]
  /** Work whose outcome can no longer be consumed, even if its signal was aborted earlier. */
  discarded?: number[]
  /** Entering failed counts even when its store unit subsequently rolls back. */
  holdFailureReported?: true
  /** What the step has queued, taken from `head` on. */
  readonly back: Queued[]
  head: number
  /** What goes before all of `back`, the next to take last: what was kept and is due again. */
  readonly front: Queued[]
  readonly handled: Handled[]
  readonly changes: Change[]
  /** How many handlers have run, and moves a `setup` gave. */
  count: number
  halted: boolean
  /** Whether the handler now running changed its path. */
  moved: boolean
  /** How many moves a `setup` gave the handler running now has made: no more than the budget. */
  setupMoves: number
  /**
   * The moves a `setup` gave that the handler running has still to make, the next first, while it makes them: a move
   * made among them puts what its own entering gave in front, so each is made whole before the next.
   */
  setupMoving: SetupMove[] | undefined
  /** The reads handlers asked to launch again, until the step has handled everything. */
  readonly reloads: Reload[]
  /**
   * Declarations whose reload in `again` left an unbegun key without ending anything live, carried into `w.s.dirty`
   * when this step finishes reconciling so the next step begins them in O(1)/O(log K) without scanning all keys.
   */
  deferredDirty: PMap<Todo> | undefined
  /** The last identifier made before this step: what is newer was begun in it, and a reload leaves it be. */
  readonly since: number
  /** The system as the step began: what a circle the step makes changed is told against it. */
  readonly begun: Cfg
  /** The stops and drains owed nothing more, until the step next says what has finished. */
  readonly finished: number[]
  /** What the handler running asked of calls, done once it has returned. */
  readonly calling: Calling[]
  /** The reads this step ended to ask again, each as its declaration's place and key: they do not wait. */
  again?: Set<string>
  /**
   * The names whose calls, loads or timers may show other than before the step, by address, each `p` or `a` and the
   * name. What a reader is given is made anew for these alone, as the step ends.
   */
  flight?: Map<string, Set<string>>
  /** The handler running now, where one is. */
  doing: Cause | undefined
  /** Where in `handled` each handler of this step is, by its count. */
  readonly places: number[]
  /** What this step bound to fields it had changed, to be numbered as it ends. */
  readonly bindings: Bound[]
  /**
   * The delivery of a follow or a load this step began with. Whatever the step does follows from it, raised events
   * included, so nothing the step does may ask it again, nor what led to it being asked.
   */
  hearing: Hearing | undefined
  tracing?: readonly number[] | undefined
}

/** A change a handler returned that cannot be made. */

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('the kernel lost track of something it holds')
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

const nextId = (w: Working): number => ++w.s.ids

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

const whereOf = (ref: string, node: Node): string => (node.at === '' ? ref : `${ref}:${node.at}`)

// ---- Running states ----

const current = (w: Working, ref: string): Running => must(get(w.s.running, ref))

const setRunning = (w: Working, r: Running): void => {
  w.s.running = put(w.s.running, r.ref, r)
}

const leafOf = (r: Running): Node => must(r.levels[r.levels.length - 1]).node

/** The levels with the one at `depth` replaced. It copies the path, which is as long as the state is deep. */
const withLevel = (levels: readonly Level[], depth: number, level: Level): Level[] => {
  const next = levels.slice()
  next[depth] = level
  return next
}

/** The fields a state at `depth` may read: its own and those of the states above it. */
const visible = (r: Running, depth: number): Data => {
  // The innermost state reads every field there is, in the order the data holds them
  if (depth === r.levels.length - 1) return r.data
  const data: Fields = {}
  for (let d = 0; d <= depth; d++) for (const field of must(r.levels[d]).node.fields) data[field] = r.data[field]
  return freezeOwned(reader, data)
}

// ---- Askers, and what is owed ----

const NO_ASKER: Asker = Object.freeze({ work: empty<true>(), kept: empty<KeptAt>() })

/** An index of what is owed with one entry changed, and without the entry once it is owed nothing. */
const owing = (index: PMap<Asker>, key: Key, change: (asker: Asker) => Asker): PMap<Asker> => {
  const asker = change(get(index, key) ?? NO_ASKER)
  return asker.work.size === 0 && asker.kept.size === 0 ? drop(index, key) : put(index, key, asker)
}

/** Notes the work that answers an ask, or strikes it, under whoever asked and under the work that did. */
const askWork = (w: Working, from: string, by: number | undefined, id: number, there: boolean): void => {
  const change = (asker: Asker): Asker => ({
    work: there ? put(asker.work, id, true) : drop(asker.work, id),
    kept: asker.kept,
  })
  w.s.askers = owing(w.s.askers, from, change)
  if (by !== undefined) w.s.askedBy = owing(w.s.askedBy, by, change)
}

/** Notes where an ask is kept, or strikes it, under whoever asked and under the work that did. */
const askKept = (w: Working, item: Item & { kind: 'ask' }, place: number, at: KeptAt | undefined): void => {
  const change = (asker: Asker): Asker => ({
    work: asker.work,
    kept: at === undefined ? drop(asker.kept, place) : put(asker.kept, place, at),
  })
  w.s.askers = owing(w.s.askers, item.from, change)
  if (item.by !== undefined) w.s.askedBy = owing(w.s.askedBy, item.by, change)
}

/** How an ask made by work ends when the work has: given up, since nobody is left to use its answer. */
const workEnded = (name: string): Outcome => failure('abandoned', `the work that asked ${name} has ended`)

/** Record loss of the outcome separately from aborting the signal. */
const discard = (w: Working, id: number): void => {
  ;(w.discarded ??= []).push(id)
}

/** Tells a piece of work to stop, where nothing has yet. */
const abort = (w: Working, id: number): void => {
  const work = must(get(w.s.work, id))
  if (work.aborted) return
  w.out.push({ kind: 'abort', id })
  w.s.work = put(w.s.work, id, { ...work, aborted: true })
}

/**
 * Whoever made some asks is no longer there for their answers: the work of each is aborted and answers nobody, and
 * each that was kept ends. Where the asker is work that has ended, which may be running yet, each is `told` how it
 * ended; an asker that left is sent nothing. Work that nobody has a use for from here on has none for what it asked in
 * turn, so that ends with it. It costs by what that asker is owed, and by what is asked for that.
 */
const gone = (w: Working, asker: Asker | undefined, told?: (name: string) => Outcome): void => {
  let useless = endAsked(w, asker, told)
  // Link by link, as what was asked for an answer may have asked in turn, however long that goes on
  while (useless.length > 0) useless = useless.flatMap((id) => endAsked(w, get(w.s.askedBy, id), workEnded))
}

/** Ends what an asker asked, and says which work nobody has a use for since. */
const endAsked = (
  w: Working,
  asker: Asker | undefined,
  told: ((name: string) => Outcome) | undefined,
): readonly number[] => {
  if (asker === undefined) return []
  const useless: number[] = []
  for (const id of ascending(asker.work)) {
    const work = must(get(w.s.work, id))
    const from = must(work.from)
    const unwanted = work.answer?.done === undefined
    // One this step launched has not left it, so it is taken back and never runs
    const launched = unwanted && begunHere(w, id)
    if (unwanted) {
      discard(w, id)
      useless.push(id)
    }
    abort(w, id)
    if (told !== undefined) answer(w, from, told(work.name))
    askWork(w, from, work.by, id, false)
    w.s.work = put(w.s.work, id, {
      ...must(get(w.s.work, id)),
      from: undefined,
      ...(unwanted && { unwanted: true as const }),
      ...(launched && { flying: false }),
    })
    if (!launched) continue
    const r = current(w, work.ref)
    const level = must(r.levels[work.depth])
    setRunning(w, { ...r, levels: withLevel(r.levels, work.depth, { ...level, work: drop(level.work, id) }) })
    unlaunch(w, id)
  }
  for (const place of ascending(asker.kept)) {
    const at = must(get(asker.kept, place))
    w.out.push({ kind: 'trace', about: 'gone', line: `${at.ref}: whoever asked ${at.name} left while it was kept` })
    const r = current(w, at.ref)
    const level = at.depth < 0 ? undefined : must(r.levels[at.depth])
    const kept = level === undefined ? r.kept : level.kept
    const item = must(get(kept, place))
    if (item.kind !== 'ask') continue
    if (told !== undefined) answer(w, item.from, told(item.name))
    askKept(w, item, place, undefined)
    const less = drop(kept, place)
    setRunning(
      w,
      level === undefined
        ? { ...r, kept: less }
        : { ...r, levels: withLevel(r.levels, at.depth, { ...level, kept: less }) },
    )
  }
  return useless
}

/**
 * One more piece of work or one more hold is owed under a run and under the runs it was started under. A run that
 * was owed something already is counted above it, so this ends at the first such run: it costs one entry, and the
 * depth of the line only for the first thing owed under it.
 */
const owe = (w: Working, id: number, line: readonly number[], owner: string | undefined): void => {
  let owed = id
  for (let at = line.length - 1; at >= 0; at--) {
    const run = must(line[at])
    const others = get(w.s.under, run)
    w.s.under = put(w.s.under, run, put(others ?? empty<true>(), owed, true))
    if (others !== undefined) return
    owed = run
  }
  if (owner === undefined) return
  const theirs = must(get(w.s.owners, owner))
  w.s.owners = put(w.s.owners, owner, { ...theirs, owed: put(theirs.owed, owed, true) })
}

/**
 * Crosses one piece of work or one hold off what is owed. A run owed nothing more is crossed off the run that
 * started it in turn, and each stop that waited for it, and for nothing else that is still owed, has
 * finished. So has every drain of an owner that is owed nothing more. What has finished is said by `join`.
 */
const crossOff = (w: Working, id: number, line: readonly number[], owner: string | undefined): void => {
  let owed = id
  for (let at = line.length - 1; at >= 0; at--) {
    const run = must(line[at])
    const rest = drop(must(get(w.s.under, run)), owed)
    if (rest.size > 0) {
      w.s.under = put(w.s.under, run, rest)
      return
    }
    w.s.under = drop(w.s.under, run)
    owed = run
    const ref = get(w.s.departing, run)
    if (ref === undefined) continue
    w.s.departing = drop(w.s.departing, run)
    const others = drop(must(get(w.s.departed, ref)), run)
    w.s.departed = others.size === 0 ? drop(w.s.departed, ref) : put(w.s.departed, ref, others)
    const stops = get(w.s.waits, run)
    if (stops === undefined) continue
    w.s.waits = drop(w.s.waits, run)
    for (const stop of ascending(stops)) {
      const stopping = must(get(w.s.stopping, stop))
      const runs = drop(stopping.runs, run)
      w.s.stopping = put(w.s.stopping, stop, { ...stopping, runs })
      if (runs.size === 0) w.finished.push(stop)
    }
  }
  if (owner === undefined) return
  const theirs = must(get(w.s.owners, owner))
  const rest = drop(theirs.owed, owed)
  if (rest.size > 0) {
    w.s.owners = put(w.s.owners, owner, { ...theirs, owed: rest })
    return
  }
  for (const drain of ascending(theirs.drains)) w.finished.push(drain)
  w.s.owners =
    theirs.tops.size === 0
      ? drop(w.s.owners, owner)
      : put(w.s.owners, owner, { ...theirs, owed: rest, drains: empty() })
}

/** What is owed under the states of a run, by the runs it is owed under and whoever they belong to. */
type Debt = Pick<WorkEntry | HoldEntry, 'line' | 'owner'>

/**
 * Every stop and every drain that waits for something is told once that it was given up, or may not have ended. It
 * comes before `crossOff`, which ends their wait. It costs by the depth of the line and by who waits.
 */
const giveUp = (w: Working, { line, owner }: Debt, what: string): void => {
  const tell = (waiting: PMap<true> | undefined): void => {
    if (waiting === undefined) return
    each(waiting, (_true, id) => {
      const stopping = must(get(w.s.stopping, id))
      const { listed } = stopping
      if (get(listed, what) !== undefined) return
      w.s.stopping = put(w.s.stopping, id, { ...stopping, listed: put(listed, what, listed.size) })
    })
  }
  for (const run of line) tell(get(w.s.waits, run))
  if (owner !== undefined) tell(get(w.s.owners, owner)?.drains)
}

/** A piece of work within its state: by what declares it, its key and its number. */
const workOf = ({ kind, name, key, id }: WorkEntry): string => {
  const what = kind === 'write' || kind === 'run' ? kind : `${kind} ${name}`
  return `${what}${key === undefined ? '' : `[${key}]`} (work ${id})`
}
/** A hold within its state: by its name and which acquisition of it this is. */
const holdOf = ({ name, id }: HoldEntry): string => `hold ${name} (generation ${id})`
const unreturned = (h: HoldEntry): string => `${h.where}'s ${holdOf(h)}, not confirmed given back`
const ofOwner = (owner: string | undefined): string => (owner === undefined ? '' : ` of owner ${owner}`)

/** The token whoever asked for a stop or a drain gave, as the field that says it again, or no field. */
const tokenOf = (request: number | undefined): { readonly request?: number } =>
  request === undefined ? {} : { request }

const stoppedOf = (ref: string | undefined, gaveUp: readonly string[], request: number | undefined): Output => ({
  kind: 'stopped',
  ref,
  gaveUp,
  ...tokenOf(request),
})

/** All that a stop or a drain lists: what it dropped, and then what was given up on since, as that was. */
const listOf = ({ gaveUp, listed }: Stopping): readonly string[] => {
  const since: (readonly [at: number, what: string])[] = []
  each(listed, (at, what) => {
    if (at >= 0) since.push([at, what as string])
  })
  return [...gaveUp, ...since.sort(([a], [b]) => a - b).map(([, what]) => what)]
}

/**
 * Says each stop and each drain that has finished, in the order they were begun. They are not crossed off in it: a
 * stop can join what an earlier drain waits for.
 */
const join = (w: Working): void => {
  if (w.finished.length > 1) w.finished.sort((a, b) => a - b)
  for (const id of w.finished) {
    const stopping = must(get(w.s.stopping, id))
    const { ref, owner, child, request } = stopping
    const gaveUp = listOf(stopping)
    w.s.stopping = drop(w.s.stopping, id)
    if (request !== undefined) {
      const others = drop(must(get(w.s.tokens, request)), id)
      w.s.tokens = others.size === 0 ? drop(w.s.tokens, request) : put(w.s.tokens, request, others)
    }
    if (child) w.out.push({ kind: 'ended', ref: must(ref), gaveUp })
    else if (owner === undefined) w.out.push(stoppedOf(ref, gaveUp, request))
    else w.out.push({ kind: 'drained', owner, gaveUp, ...tokenOf(request) })
  }
  w.finished.length = 0
}

/** A stop or a drain has begun, and is kept until `join` says it has finished. Gives its place. */
const beginStop = (w: Working, stopping: Omit<Stopping, 'listed'>): number => {
  const id = ++w.s.order
  const { request, gaveUp } = stopping
  let listed = empty<number>()
  for (const what of gaveUp) listed = put(listed, what, -1)
  w.s.stopping = put(w.s.stopping, id, { ...stopping, listed })
  if (request !== undefined)
    w.s.tokens = put(w.s.tokens, request, put(get(w.s.tokens, request) ?? empty<true>(), id, true))
  return id
}

// ---- Leaving and entering ----

/** What was kept under one parent ends, oldest first. */
const endKept = (w: Working, ref: string, kept: PMap<Item>, why: string): void => {
  for (const place of ascending(kept)) {
    const item = must(get(kept, place))
    if (item.kind === 'ask') {
      askKept(w, item, place, undefined)
      answer(w, item.from, failure('unavailable', `${item.name} was kept and ${why}`))
    } else w.out.push({ kind: 'trace', about: 'dropped', line: `${ref}: ${item.type} was kept and ${why}` })
  }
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

/** What one exit has given back so far: the slot of the last that waits for an update, and the last of all. */
interface Leaving {
  tail?: number
  last?: number
}

/**
 * Takes down what the entry at `depth` of a running state owns: what it declared ends, the states it started are
 * stopped, its exits run, timers are taken back, work is dropped, what is held is released, and what was kept for
 * the state under it ends. It costs by what the entry owns. The state is still on its path while this runs, so that work
 * which is dropped finds the asks it made where they are kept.
 */
function* leave(w: Working, ref: string, depth: number, stopping: boolean, gaveUp: string[], order: Leaving): Teardown {
  let level = must(current(w, ref).levels[depth])
  // What it declared ends with it, and the states it started first: they are inside it
  for (const place of level.decls) {
    const declared = must(get(w.s.decls, place))
    const kind = must(level.node.declared[declared.index]).kind
    // A read is work of this entry, and is dropped with the rest of it below
    if (kind !== 'loads') {
      for (const id of ascending(declared.live)) {
        if (kind === 'follows') {
          unfollow(w, id)
          w.s.follows = drop(w.s.follows, id)
          continue
        }
        const child = current(w, must(must(get(declared.live, id)).ref))
        yield stopping ? stopState(w, child, gaveUp, order) : stopAlone(w, child, order)
      }
    }
    w.s.decls = drop(w.s.decls, place)
    w.s.dirty = drop(w.s.dirty, place)
  }

  // Its exit: a handler of its own, while it is still on the path
  if (!w.refusing && level.node.exit !== undefined) {
    const record = { ref, kind: 'exit', name: level.node.at } as const
    const fn = level.node.exit
    handle(w, record, () => within(w, ref, depth, (scope) => void fn(scope), LEAVING))
    // What its exit called of it is its work too, and is dropped with the rest
    level = must(current(w, ref).levels[depth])
  }

  for (const id of ascending(level.timers)) {
    untimer(w, id)
    w.s.timers = drop(w.s.timers, id)
  }
  // Nothing of it is in flight once it is left, and the level goes with what it held of that
  each(level.armed, (_set, name) => touch(w, ref, `a${String(name)}`))
  each(level.slots, (_slot, name) => touch(w, ref, `p${String(name)}`))

  for (const id of ascending(level.work)) {
    const work = get(w.s.work, id)
    // Work dropped just now may have been what asked for it
    if (work === undefined) continue
    discard(w, id)
    abort(w, id)
    // What this work asked is given up with it
    gone(w, get(w.s.askedBy, id), workEnded)
    if (work.kind === 'answer') {
      if (stopping) gaveUp.push(`${work.where}'s answer ${work.name}`)
      // Work this step launched is taken back below and never runs, so no `done` of it is missed
      else if (!begunHere(w, id)) {
        defect(
          w,
          `${work.where} was left before the work of its answer ${work.name} had settled, so its done will not run`,
          { ref: work.ref, inStep: true },
        )
      }
      if (work.from !== undefined) {
        // Its ask ends here, so it is struck from what its asker is owed: nothing answers that asker again
        askWork(w, work.from, work.by, id, false)
        answer(w, work.from, failure('abandoned', `${work.where} was left before ${work.name} had settled`))
      }
    } else if (work.kind === 'write') gaveUp.push(`${work.where}'s write`)
    w.s.work = put(w.s.work, id, { ...must(get(w.s.work, id)), flying: false })
    // Nor is work this step launched: a step that leaves the state of its own work takes it back
    unlaunch(w, id)
  }

  if (level.holds.length > 0) {
    // Those still being acquired first, as declared, then those held, in the order they came to be
    const holds = level.holds.filter(Boolean).map((id) => must(get(w.s.holds, id)))
    if (holds.length > 1) holds.sort((a, b) => a.since - b.since || a.selection.slot - b.selection.slot)
    for (let hold of holds) {
      const { blocked, failure } = hold.selection
      // Whoever stops it is told what an earlier failure left uncertain, though nothing of it may be owed now
      if (stopping && blocked && failure && (failure.phase === 'release' || uncertain(failure.cause)))
        gaveUp.push(unreturned(hold))
      if (!hold.retirement) hold = { ...hold, retirement: w.tracing ?? NO_PLACES }
      // Link just the suffix blocked behind an update. No sibling waits
      // for release completion, and separate exits have separate lists.
      if (hold.status === 'updating' || (hold.status === 'held' && order.tail !== undefined)) {
        const { slot } = hold.selection
        if (order.tail !== undefined) {
          const prior = must(get(w.s.holds, order.tail))
          w.s.holds = put(w.s.holds, order.tail, { ...prior, nextRelease: slot })
          hold = { ...hold, after: prior.id }
        }
        order.tail = slot
      }
      // What is given back after it has to wait for it, but a private one given back already was never lent
      const { status } = hold
      if (status === 'held' || status === 'updating' || (status === 'releasing' && announced(hold.hold))) {
        depart(w, hold, hold.selection, order.last)
        order.last = hold.id
      } else depart(w, hold, hold.selection)
    }
  }

  // What is kept is read now: an ask made by work that was just dropped has ended already
  endKept(w, ref, must(current(w, ref).levels[depth]).kept, 'the state it was kept under was left')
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
  level: Level,
  what: string,
  args: ((data: Data) => unknown) | undefined,
): { readonly input: unknown; readonly failed?: undefined } | { readonly failed: WorkFailure } => {
  if (args === undefined) return { input: undefined }
  try {
    const input = args(visible(r, level.node.depth))
    return { input: captureArgs(w, input, `the args of ${what}`) }
  } catch (error) {
    const failed = unselected(error)
    const why = `the args of its ${what} threw, so it was not started: ${failed.message}`
    defect(w, `${whereOf(r.ref, level.node)}: ${why}`, {
      ref: r.ref,
      ...(isRefused(error) ? {} : { error }),
      inStep: true,
    })
    return { failed }
  }
}

/** Why there is nothing to acquire with, as whoever would borrow it is told. Its defect says the same: it is read once. */
const unselected = (error: unknown): WorkFailure =>
  Object.freeze({ kind: 'failed', message: textOf(error), ...(isRefused(error) ? {} : { error }) })

const OWN_WORK = Object.freeze(['write', 'run'] as const)
const NO_READS: Node['reads'][string] = Object.freeze([])
const NO_KEYS: readonly (string | undefined)[] = Object.freeze([])
const NO_PLACES: readonly number[] = Object.freeze([])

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
  const level = must(r.levels[depth])
  const node = level.node
  const where = whereOf(ref, node)
  const holds: number[] = []
  let work = level.work
  let write = 0

  let { bound } = r

  for (const [name, hold] of node.holds) {
    const dynamic = follows(hold)
    const made = dynamic ? { input: undefined } : argsOf(w, r, level, `hold ${name}`, hold.args)
    // Keep positions stable for the compiled field index. What no work can ask for is not kept to say why it failed.
    if (made.failed && hold.private) {
      holds.push(0)
      continue
    }
    const id = nextId(w)
    const target = { revision: 1, input: undefined, because: w.tracing ?? NO_PLACES }
    const selection: Selection = dynamic
      ? { slot: id, revision: 0, reservation: w.out.length }
      : made.failed
        ? { slot: id, revision: 1, dependencies: NO_FIELDS, invalid: made.failed }
        : {
            slot: id,
            revision: 1,
            dependencies: NO_FIELDS,
            target,
            flight: { id, target, cancelled: false },
            status: 'pending',
          }
    if (dynamic || made.failed) markHold(w, id)
    w.s.holds = put(w.s.holds, id, {
      id,
      run: r.run,
      ref,
      depth,
      where,
      name,
      status: made.failed ? 'vacant' : 'acquiring',
      ...(w.tracing && { origin: w.tracing }),
      selection,
      hold,
      since: 0,
      line: r.line,
      owner: r.owner,
    })
    holds.push(id)
    if (!hold.private) bound = put(bound, name, dynamic ? unnumbered(w, id, hold, r.data) : numbered(id, 1))
    if (made.failed) continue
    owe(w, id, r.line, r.owner)
    w.s.busy++
    // For one that follows its fields this only keeps the place, and what it has selected takes it or nothing does
    w.out.push({
      kind: 'acquire',
      hold: id,
      ref,
      fn: hold.acquire,
      input: made.input,
      release: hold.release,
      ...(!hold.private && { fixed: true as const }),
      ...causedBy(w.tracing),
    })
  }

  for (const kind of OWN_WORK) {
    const declared = node[kind]
    if (declared === undefined) continue
    const made = argsOf(w, r, level, kind, declared.args)
    if (made.failed) continue
    const id = nextId(w)
    w.s.work = put(w.s.work, id, {
      id,
      run: r.run,
      ref,
      depth,
      where,
      kind,
      name: kind,
      key: undefined,
      call: undefined,
      line: r.line,
      owner: r.owner,
      decl: 0,
      flying: true,
      aborted: false,
      from: undefined,
      args: undefined,
      input: made.input,
      by: undefined,
      chain: undefined,
      step: w.number,
      answer: undefined,
      forward: undefined,
      done: declared.done,
      progress: declared.progress,
    })
    work = put(work, id, true)
    if (kind === 'write') write = id
    owe(w, id, r.line, r.owner)
    w.s.busy++
    w.out.push({
      kind: 'launch',
      work: id,
      ref,
      fn: declared.work,
      input: made.input,
      ...borrowing(node.lends && { names: node.lends, bound }),
    })
  }

  // What it declares to follow from its data is asked once the step has handled everything
  const decls = node.declared.map((declared, index) => {
    const place = ++w.s.order
    w.s.decls = put(w.s.decls, place, {
      place,
      ref,
      depth,
      index,
      ...(declared.kind === 'starts' && w.tracing && { origin: w.tracing }),
      values: undefined,
      asked: NO_KEYS,
      wanted: empty(),
      live: empty(),
      keys: empty(),
      polls: empty(),
      begun: 0,
    })
    w.s.dirty = put(w.s.dirty, place, true)
    return place
  })

  if (holds.length > 0 || work !== level.work || decls.length > 0) {
    setRunning(w, { ...r, bound, levels: withLevel(r.levels, depth, { ...level, holds, work, write, decls }) })
  }

  const setup = node.setup
  if (setup === undefined) return undefined
  const change = changeOf(
    w,
    within(w, ref, depth, (scope) => forStep(setup)(scope)),
  )
  if (change === undefined) return undefined
  // An explicit target already includes deeper levels, but their holds and declarations start only when entered.
  if (change.at === undefined) return void make(w, ref, change, depth)
  return { entry: level.entry, path: node.at, where, change }
}

/**
 * What is asked from a field that was just given is asked again: every declaration, at depths up to `keep` of the
 * path as it was, that reads one of `fields`. It costs by what reads the fields given.
 */
const wrote = (w: Working, r: Running, fields: readonly string[], keep: number, next: Data): void => {
  const reads = leafOf(r).reads
  for (const field of fields) {
    for (const { depth, index, hold } of reads[field] ?? NO_READS) {
      if (depth > keep) continue
      const level = must(r.levels[depth])
      if (hold) {
        if (!Object.is(r.data[field], next[field])) markHold(w, must(level.holds[index]), field)
      } else {
        const place = must(level.decls[index])
        w.s.dirty = put(w.s.dirty, place, true)
        if (must(level.node.declared[index]).kind === 'starts' && !Object.is(r.data[field], next[field])) {
          const decl = must(get(w.s.decls, place))
          if (w.tracing || decl.edits)
            setDecl(w, place, { edits: put(decl.edits ?? empty<readonly number[]>(), field, w.tracing ?? []) })
        }
      }
    }
  }
}

/** What work of the state at `depth` may borrow just now, or `undefined` where nothing on its path is lent. */
const lentAt = (r: Running, depth: number): Lent | undefined => {
  const names = must(r.levels[depth]).node.lends
  return names && { names, bound: r.bound }
}

/** How a launch says what its work may borrow. */
const borrowing = (lent: Lent | undefined): { readonly borrows?: Borrows } =>
  lent === undefined ? {} : { borrows: lent as unknown as Borrows }

/** Whether a hold is selected again as its fields change. */
const follows = (hold: Hold): boolean => !!hold.from?.length
const announced = (hold: Hold): boolean => follows(hold) || !hold.private
const NO_FIELDS: readonly unknown[] = Object.freeze([])
const valuesOf = (hold: Hold, data: Data): readonly unknown[] => (hold.from ?? []).map((field) => data[field])
const sameValues = (one: readonly unknown[], other: readonly unknown[] | undefined): boolean =>
  other !== undefined && one.every((value, at) => Object.is(value, other[at]))

const numbered = (slot: number, revision: number): Bound => Object.freeze({ slot, revision })

/** Binds to what a hold will have selected of its fields as they are in `data`, if they are so as the step ends. */
const unnumbered = (w: Working, slot: number, hold: Hold, data: Data): Bound => {
  const bound: Bound = { slot, revision: 0, values: valuesOf(hold, data) }
  w.bindings.push(bound)
  return bound
}

/**
 * What is bound once `fields` are as in `next`, for the states at depths up to `keep`: each hold selected from one
 * that changed is bound anew, to what it had selected where all it is selected from is as it was then.
 */
const rebound = (w: Working, r: Running, fields: readonly string[], keep: number, next: Data): PMap<Bound> => {
  let { bound } = r
  const reads = leafOf(r).reads
  const changed = new Set<number>()
  for (const field of fields) {
    for (const { depth, index, hold } of reads[field] ?? NO_READS) {
      if (hold && depth <= keep && !Object.is(r.data[field], next[field]))
        changed.add(must(must(r.levels[depth]).holds[index]))
    }
  }
  for (const id of changed) {
    const { hold, name, selection } = must(get(w.s.holds, id))
    if (hold.private) continue
    const { slot, revision, dependencies } = selection
    const kept = sameValues(valuesOf(hold, next), dependencies)
    bound = put(bound, name, kept ? numbered(slot, revision) : unnumbered(w, slot, hold, next))
  }
  return bound
}

/** Numbers what this step bound: what it is not as in the end was replaced within the step, and is superseded. */
const number = (w: Working): void => {
  for (const bound of w.bindings) {
    const selection = get(w.s.holds, bound.slot)?.selection
    if (selection && sameValues(must(bound.values), selection.dependencies)) bound.revision = selection.revision
    delete bound.values
    Object.freeze(bound)
  }
}

/**
 * Puts a running state on a path: the states at depths up to `keep` stay as they are, those below are left, and
 * `target` is entered from there. Nothing is changed before all of that is known to be allowed. Each compound state
 * then starts in the state its `initial` names, read once that state is entered, so from the fields its `setup`
 * changed.
 */
const place = (w: Working, r: Running, root: Node, keep: number, target: readonly string[], give: Fields): void => {
  const data: Fields = {}
  const touched = new Set<string>(Object.keys(give))
  const nodes: Node[] = []

  // Nothing here is frozen: what is given was frozen when it was handed over, what a state declares when it was
  // defined, and what is carried when it came
  const add = (node: Node): void => {
    const depth = nodes.length
    nodes.push(node)
    if (depth > keep) w.history.primeDefaults(node.fields, node.defaults, give, given)
    for (const field of node.fields) {
      if (depth > keep) touched.add(field)
      const value = lists(give, field)
        ? give[field]
        : depth <= keep
          ? r.data[field]
          : w.history.defaults(node.defaults[field])
      if (value === given) throw new Refused(`${whereOf(r.ref, node)} is entered without its field ${field}`)
      data[field] = value
    }
  }

  let node = root
  add(node)
  for (const name of target) {
    const child = node.states?.[name]
    if (child === undefined) throw new Refused(`${whereOf(r.ref, node)} has no state ${name}`)
    node = child
    add(node)
  }
  for (let depth = keep + 1; depth < r.levels.length; depth++) {
    const level = must(r.levels[depth])
    if (level.write !== 0) {
      throw new Refused(`${whereOf(r.ref, level.node)} is left only by its write's done, and its write has not settled`)
    }
  }

  for (let depth = keep + 1; depth < r.levels.length; depth++) {
    for (const field of must(r.levels[depth]).node.fields) touched.add(field)
  }
  const entered: Level[] = []
  for (let depth = keep + 1; depth < nodes.length; depth++) entered.push(level(w, must(nodes[depth])))
  const kept = freezeOwned(reader, data)
  w.changes.push({ ref: r.ref, fields: [...touched], moved: true })
  w.moved = true
  // What a state that stays is asked from, where the change gives it
  if (keep >= 0) wrote(w, r, Object.keys(give), keep, kept)

  // The states left are taken down while they are still on the path, innermost first. Dropping work may end asks
  // kept under a state that stays, so the path is put together from what is there once that is done
  const gaveUp: string[] = []
  const order = {}
  for (let depth = r.levels.length - 1; depth > keep; depth--) takeDown(leave(w, r.ref, depth, false, gaveUp, order))
  const stays = get(w.s.running, r.ref) ?? r
  const levels = [...stays.levels.slice(0, keep + 1), ...entered]
  let bound = keep < 0 ? stays.bound : rebound(w, { ...stays, data: r.data }, Object.keys(give), keep, kept)
  for (const { node } of stays.levels.slice(keep + 1)) for (const [name] of node.holds) bound = drop(bound, name)
  // What is in flight is shown as it was until the step ends, when what may have changed is made anew
  const { pending, armed } = stays.value
  setRunning(w, {
    ...stays,
    levels,
    bound,
    data: kept,
    value: freezeOwned(reader, { at: node.at, data: kept, pending, armed }),
  })
  const moved: SetupMove[] = []
  for (let depth = keep + 1; depth < nodes.length; depth++) {
    const move = enter(w, r.ref, depth)
    if (move !== undefined) moved.push(move)
  }
  while (node.states !== undefined) {
    const now = current(w, r.ref)
    const initial = node.initial
    const name: unknown = typeof initial === 'function' ? initial(now.data) : initial
    const child = typeof name === 'string' ? node.states[name] : undefined
    if (child === undefined)
      throw new Refused(`${whereOf(r.ref, node)} starts in ${String(name)}, which is not one of its states`)
    node = child
    const fields: Fields = { ...now.data }
    w.history.primeDefaults(node.fields, node.defaults, give, given)
    for (const field of node.fields) {
      const value = lists(give, field) ? give[field] : w.history.defaults(node.defaults[field])
      if (value === given) throw new Refused(`${whereOf(r.ref, node)} is entered without its field ${field}`)
      fields[field] = value
    }
    const initialData = freezeOwned(reader, fields)
    w.changes.push({ ref: r.ref, fields: node.fields, moved: true })
    setRunning(w, {
      ...now,
      levels: [...now.levels, level(w, node)],
      data: initialData,
      value: freezeOwned(reader, {
        at: node.at,
        data: initialData,
        pending: now.value.pending,
        armed: now.value.armed,
      }),
    })
    const move = enter(w, r.ref, now.levels.length)
    if (move !== undefined) moved.push(move)
  }
  for (const field of Object.keys(give)) {
    if (!(field in node.declares)) throw new Refused(`no state on ${whereOf(r.ref, node)} declares the field ${field}`)
  }
  makeSetupMoves(w, r.ref, moved)
}

/** A state on a path as it is entered, owning nothing yet. */
const level = (w: Working, node: Node): Level => ({
  node,
  entry: nextId(w),
  timers: empty(),
  armed: empty(),
  slots: empty(),
  holds: [],
  work: empty(),
  write: 0,
  kept: empty(),
  decls: NO_PLACES,
})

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
      if (!current(w, ref).levels.some((each) => each.entry === entry)) {
        w.out.push({
          kind: 'trace',
          about: 'dropped',
          line: `${where}: the move its setup gave was not made, since a move given as the states were entered left it first`,
        })
        continue
      }
      if (w.setupMoves >= w.s.limits.budget) {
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
const make = (w: Working, ref: string, { at, give }: Taken, setupDepth?: number): void => {
  const r = current(w, ref)

  if (at === undefined) {
    const fields = Object.keys(give)
    if (fields.length === 0) return
    const leaf = leafOf(r)
    const data: Fields = { ...r.data }
    for (const field of fields) {
      if (!(field in leaf.declares)) throw new Refused(`no state on ${whereOf(ref, leaf)} declares the field ${field}`)
      const value = give[field]
      if (value === given) throw new Refused(`the field ${field} is set to the mark for a field that must be given`)
      data[field] = value
    }
    const kept = freezeOwned(reader, data)
    const keep = setupDepth ?? r.levels.length - 1
    setRunning(w, {
      ...r,
      data: kept,
      bound: rebound(w, r, fields, keep, kept),
      value: freezeOwned(reader, { at: leaf.at, data: kept, pending: r.value.pending, armed: r.value.armed }),
    })
    w.changes.push({ ref, fields, moved: false })
    wrote(w, r, fields, keep, kept)
    return
  }

  if (typeof at !== 'string') throw new Refused('the at of a change is a path')
  const target = at === '' ? [] : at.split('.')
  if (target.length === 0) throw new Refused('the root is left only by a stop')
  // The names of the path are the last name of each state on it
  const names = leafOf(r).at === '' ? [] : leafOf(r).at.split('.')
  let keep = 0
  while (keep < target.length && keep < names.length && target[keep] === names[keep]) keep++
  // A state the path is in or under is left and entered again
  if (keep === target.length) keep = target.length - 1
  place(w, r, must(r.levels[0]).node, keep, target, give)
}

// ---- Calls, and what waits for a slot ----

/** Notes that what a reader is shown of one name of a running state may have changed: `p` or `a`, and the name. */
const touch = (w: Working, ref: string, named: string): void => {
  let names = w.flight?.get(ref)
  if (names === undefined) {
    ;(w.flight ??= new Map()).set(ref, (names = new Set()))
  }
  names.add(named)
}

const NO_SLOT: Slot = Object.freeze({
  flying: 0,
  head: 1,
  tail: 1,
  line: empty<Waiting>(),
  keys: empty<PMap<number>>(),
})

/** The keys of a slot with an id noted under one, with its number in line, or struck from it. */
const noted = (keys: PMap<PMap<number>>, at: string, id: number, seq?: number): PMap<PMap<number>> => {
  const under = get(keys, at) ?? empty<number>()
  const next = seq === undefined ? drop(under, id) : put(under, id, seq)
  return next.size === 0 ? drop(keys, at) : put(keys, at, next)
}

/** A level with one slot changed, and without it once nothing of it is in flight or waits. */
const withSlot = (level: Level, name: string, slot: Slot): Level => ({
  ...level,
  slots: slot.flying === 0 && slot.keys.size === 0 ? drop(level.slots, name) : put(level.slots, name, slot),
})

/** The call or the load a level's state declares under a name, and the place of a load's declaration. */
const slotted = (level: Level, kind: 'call' | 'load', name: string): { declared: Call | Loads; decl: number } => {
  if (kind === 'call') return { declared: must(level.node.calls[name]).call, decl: 0 }
  const found = must(level.node.loads[name])
  return {
    declared: must(level.node.declared[found.index]).declared as Loads,
    decl: must(level.decls[found.index]),
  }
}

/**
 * Launches what waits for a slot of one declaration, in the order it waits, while fewer of it are in flight than
 * its concurrency allows. Without one, everything waiting is launched. Nothing is where its state was left.
 */
const fill = (w: Working, ref: string, depth: number, entry: number, kind: 'call' | 'load', name: string): void => {
  const r = get(w.s.running, ref)
  const level = r?.levels[depth]
  if (r === undefined || level === undefined || level.entry !== entry) return
  const slot = get(level.slots, name)
  if (slot === undefined) return
  const { declared, decl } = slotted(level, kind, name)
  const limit = declared.concurrency ?? Number.POSITIVE_INFINITY
  let { head, line, flying } = slot
  let work = level.work
  while (flying < limit) {
    // What was taken back left a gap in line, passed over once
    while (head < slot.tail && get(line, head) === undefined) head++
    const next = get(line, head)
    if (next === undefined) break
    line = drop(line, head)
    head++
    flying++
    w.s.work = put(w.s.work, next.id, {
      id: next.id,
      run: r.run,
      ref,
      depth,
      where: whereOf(ref, level.node),
      kind,
      name,
      key: next.key,
      call: kind === 'call' ? (declared as Call) : undefined,
      line: r.line,
      owner: r.owner,
      decl,
      flying: true,
      aborted: false,
      from: undefined,
      args: next.input,
      input: next.given,
      by: undefined,
      chain: undefined,
      step: w.number,
      answer: undefined,
      forward: undefined,
      done: undefined,
      progress: undefined,
    })
    work = put(work, next.id, true)
    w.s.busy++
    owe(w, next.id, r.line, r.owner)
    w.out.push({
      kind: 'launch',
      work: next.id,
      ref,
      fn: declared.work,
      input: next.given,
      ...borrowing(next.borrows),
    })
  }
  if (head === slot.head) return
  const now = current(w, ref)
  setRunning(w, {
    ...now,
    levels: withLevel(now.levels, depth, {
      ...level,
      work,
      slots: put(level.slots, name, { ...slot, head, line, flying }),
    }),
  })
}

/** Puts a call or a read in line for a slot of its declaration, and launches what there is a slot for. */
const queue = (w: Working, ref: string, depth: number, kind: 'call' | 'load', name: string, waiting: Waiting): void => {
  const r = current(w, ref)
  const level = must(r.levels[depth])
  const slot = get(level.slots, name) ?? NO_SLOT
  const seq = slot.tail
  const keys = noted(slot.keys, keyOf(waiting.key), waiting.id, seq)
  const slots = put(level.slots, name, { ...slot, tail: seq + 1, line: put(slot.line, seq, waiting), keys })
  setRunning(w, { ...r, levels: withLevel(r.levels, depth, { ...level, slots }) })
  touch(w, ref, `p${name}`)
  fill(w, ref, depth, level.entry, kind, name)
}

/** Drops a call or a read in flight: it is told to stop, answers nobody, and is only waited for from here. */
const dropWork = (w: Working, id: number): void => {
  const work = must(get(w.s.work, id))
  discard(w, id)
  abort(w, id)
  // What this work asked is given up with it
  gone(w, get(w.s.askedBy, id), workEnded)
  w.s.work = put(w.s.work, id, { ...must(get(w.s.work, id)), flying: false })
  const r = current(w, work.ref)
  const level = must(r.levels[work.depth])
  const slot = must(get(level.slots, work.name))
  const less = { ...slot, flying: slot.flying - 1, keys: noted(slot.keys, keyOf(work.key), id) }
  setRunning(w, {
    ...r,
    levels: withLevel(r.levels, work.depth, withSlot({ ...level, work: drop(level.work, id) }, work.name, less)),
  })
  touch(w, work.ref, `p${work.name}`)
}

/** One that waits in a slot: its id, its number in line, and the key it is under as the slot holds it. */
type InLine = readonly [id: number, seq: number, at: string]

/** Takes back what waits in a slot: it was never launched, and is owed nothing. */
const unwait = (w: Working, ref: string, depth: number, name: string, waiting: readonly InLine[]): void => {
  if (waiting.length === 0) return
  const r = current(w, ref)
  const level = must(r.levels[depth])
  const slot = must(get(level.slots, name))
  let { line, keys } = slot
  for (const [id, seq, at] of waiting) {
    line = drop(line, seq)
    keys = noted(keys, at, id)
  }
  setRunning(w, { ...r, levels: withLevel(r.levels, depth, withSlot(level, name, { ...slot, line, keys })) })
  touch(w, ref, `p${name}`)
}

/** Whether what is under an id in a slot waits there, and not in flight. */
const waits = (slot: Slot | undefined, at: string, id: number): InLine | undefined => {
  const seq = slot === undefined ? undefined : get(get(slot.keys, at) ?? empty<number>(), id)
  return seq !== undefined && get(must(slot).line, seq)?.id === id ? [id, seq, at] : undefined
}

/**
 * Takes a call or a read back. One this step launched has not left it, so it is not launched at all, and is owed
 * nothing: what a step takes back of its own is never run. One launched before is dropped.
 */
const takeBack = (w: Working, id: number): void => {
  dropWork(w, id)
  unlaunch(w, id)
}

/** Whether this step began what `id` names: its work, its timer, its hold or the view it follows. */
const begunHere = (w: Working, id: number): boolean => {
  // Each output is read once, however many ids are asked about
  for (; w.seen < w.out.length; w.seen++) {
    const began = begins(must(w.out[w.seen]))
    if (began !== undefined) w.began.add(began)
  }
  return w.began.has(id)
}

/** The id of what an output begins, or `undefined` for one that begins nothing. */
const begins = (output: Output): number | undefined => {
  if (output.kind === 'launch') return output.work
  if (output.kind === 'timer') return output.timer
  if (output.kind === 'follow') return output.follow
  return output.kind === 'acquire' ? output.hold : undefined
}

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
    const { ref, depth, entry, name, key } = calling
    const r = get(w.s.running, ref)
    const level = r?.levels[depth]
    if (r === undefined || level === undefined || level.entry !== entry) {
      const did = calling.kind === 'call' ? 'called' : 'cancelled'
      w.out.push({ kind: 'trace', about: 'dropped', line: `${ref}: ${name} was ${did} by a state its handler left` })
      continue
    }
    const declared = must(level.node.calls[name]).call
    const slot = get(level.slots, name) ?? NO_SLOT
    // Without a key, a cancel is of every one of the name
    const flying: number[] = []
    const waiting: InLine[] = []
    const take = (under: PMap<number> | undefined, at: string): void => {
      if (under === undefined) return
      each(under, (seq, id) => {
        if (get(slot.line, seq)?.id === id) waiting.push([id as number, seq, at])
        else flying.push(id as number)
      })
    }
    if (key === undefined) each(slot.keys, (under, at) => take(under, at as string))
    else take(get(slot.keys, keyOf(key)), keyOf(key))
    const held = flying.length + waiting.length > 0
    if (calling.kind === 'call') {
      if (declared.kind !== 'many' && held && declared.whenPending !== 'restart') {
        const which = key === undefined ? name : `${name} for ${key}`
        w.out.push({
          kind: 'trace',
          about: 'ignored',
          line: `${whereOf(ref, level.node)}: ${which} is in flight, so it was not called again`,
        })
        continue
      }
      const { args } = declared
      const made = args === undefined ? calling.input : args(calling.input, visible(r, depth), key)
      const given = captureArgs(w, made, `the args of ${name}`)
      if (declared.kind !== 'many') {
        // Oldest first: within one call, what is launched is launched in the order it was called
        for (const id of flying.sort((a, b) => a - b)) takeBack(w, id)
        unwait(w, ref, depth, name, waiting)
      }
      const borrows = calling.borrows ?? lentAt(r, depth)
      queue(w, ref, depth, 'call', name, { id: nextId(w), key, input: calling.input, given, borrows })
      continue
    }
    for (const id of flying.sort((a, b) => a - b)) takeBack(w, id)
    unwait(w, ref, depth, name, waiting)
    fill(w, ref, depth, entry, 'call', name)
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
  const { r, level, declaration } = declarationOf(w, d)
  w.s.timers = put(w.s.timers, id, {
    id,
    ref: d.ref,
    depth: d.depth,
    name: declaration.name,
    key,
    arm: undefined,
    poll: d.place,
    step: w.number,
  })
  setRunning(w, { ...r, levels: withLevel(r.levels, d.depth, { ...level, timers: put(level.timers, id, true) }) })
  setDecl(w, d.place, { polls: put(must(get(w.s.decls, d.place)).polls, keyOf(key), id) })
  w.out.push({ kind: 'timer', timer: id, after: ms })
}

/** Names a read for `again`: its declaration's place and its key. */
const againOf = (place: number, key: string | undefined): string => `${place}${keyOf(key)}`

/** Checks the shape of a captured event. */
const eventOf = (value: unknown): { readonly event: AnyEvent; readonly type: string } => {
  if (!table(value) || !Object.hasOwn(value, 'type'))
    throw new Refused('it is not an event, which is a table whose type is text')
  const type = value['type']
  if (typeof type !== 'string') throw new Refused('it is not an event, which is a table whose type is text')
  return { event: value as unknown as AnyEvent, type }
}

// ---- Handlers ----

/** What a scope is for, beyond its state: the ask its handler answers, or the leaving of its state. */
interface Purpose {
  readonly asked?: { readonly name: string; readonly args: unknown }
  readonly leaving?: true
}

const NO_PURPOSE: Purpose = Object.freeze({})
const LEAVING: Purpose = Object.freeze({ leaving: true })

/**
 * Runs `body`, a handler, with a scope for the state at `depth`, and ends the scope when it returns: before the
 * change it returned is made, so nothing the move calls can use it. Only an answerer builds the extra scope.
 */
function within<T>(
  w: Working,
  ref: string,
  depth: number,
  body: (scope: StepScope, answering: () => AnswerScope, finish: FinishResult) => T,
  purpose: Purpose = NO_PURPOSE,
): T {
  const r = current(w, ref)
  const where = whereOf(ref, must(r.levels[depth]).node)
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
  const held = <A extends unknown[], R>(does: (...args: A) => R) => {
    return (...args: A): R => {
      try {
        return does(...args)
      } catch (error) {
        if (executing(invocation)) broke ??= { error }
        throw error
      }
    }
  }
  /** The timer of this name declared on the scope's state or above it, and the running state as it now is. */
  const timerAt = (name: string): { arm: Arm; depth: number; now: Running } => {
    const now = current(w, ref)
    const found = must(now.levels[Math.min(depth, now.levels.length - 1)]).node.arms[name]
    if (found === undefined) throw new Error(`${where}: no timer ${name} is declared on it or above it`)
    return { arm: found.arm, depth: found.depth, now }
  }
  /** The place of what the scope's state, or one above it, declares under this name, as the state now is. */
  const declaredAs = (kind: 'starts' | 'loads', name: string): number => {
    const now = current(w, ref)
    const found = must(now.levels[Math.min(depth, now.levels.length - 1)]).node[kind][name]
    if (found === undefined) throw new Error(`${where}: it ${kind} no ${name}, and nor does a state above it`)
    return must(must(now.levels[found.depth]).decls[found.index])
  }
  /** The call of this name declared on the scope's state or above it, and the state that declares it. */
  const callAt = (name: string): { call: Call; depth: number; entry: number } => {
    const now = current(w, ref)
    const found = must(now.levels[Math.min(depth, now.levels.length - 1)]).node.calls[name]
    if (found === undefined) throw new Error(`${where}: it calls no ${name}, and nor does a state above it`)
    return { call: found.call, depth: found.depth, entry: must(now.levels[found.depth]).entry }
  }
  /**
   * What is declared for each key is named with a key, which is text, and what is not with none. Where `every` is
   * allowed, one declared for each key may be named with none, which is every key.
   */
  const named = (what: string, each: boolean, key: unknown, every: boolean): void => {
    if (!each && key !== undefined) throw new Error(`${where}: ${what} is not one for each key, and is named with none`)
    if (each && (key === undefined ? !every : typeof key !== 'string'))
      throw new Error(`${where}: ${what} is one for each key, and is named with a key, which is text`)
  }
  /** The level with its timer of this name for `key` taken back, or, with no key, every one of the name. */
  const takeBack = (level: Level, name: string, key: string | undefined): Level => {
    const set = get(level.armed, name)
    if (set === undefined) return level
    const ids: number[] = []
    if (key === undefined) each(set, (id) => ids.push(id))
    else {
      const id = get(set, keyOf(key))
      if (id === undefined) return level
      ids.push(id)
    }
    // In the order they were set
    ids.sort((a, b) => a - b)
    let timers = level.timers
    for (const id of ids) {
      w.s.timers = drop(w.s.timers, id)
      untimer(w, id)
      timers = drop(timers, id)
    }
    touch(w, ref, `a${name}`)
    const rest = key === undefined ? empty<number>() : drop(set, keyOf(key))
    return { ...level, timers, armed: rest.size === 0 ? drop(level.armed, name) : put(level.armed, name, rest) }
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
    ...(w.tracing && { tracing: w.tracing }),
  })
  const scope: StepScope = {
    ref,
    at: leafOf(r).at,
    data: visible(r, depth),
    snapshot: valueNow(w, r),
    now: w.now,
    read: held((at: string) => {
      alive()
      if (typeof at !== 'string' || (at !== ref && !at.startsWith(`${ref}/`)))
        throw new Error(`${where}: it reads itself and what runs under its address, and ${String(at)} is neither`)
      const there = get(w.s.running, at)
      return there === undefined ? undefined : valueNow(w, there)
    }),
    raise: held((event) => {
      alive()
      const { event: captured, type } = said(event)
      w.back.push({ ref, item: saying(captured, type, true) })
    }),
    tell: held((to: string | Peer | Root, event) => {
      alive()
      const { event: captured, type } = said(event)
      if (typeof to === 'string') {
        w.back.push({ ref: to, item: saying(captured, type, false) })
        return
      }
      // Read once: what is told is a state by its address or as a root, or a peer by its name, and each is text
      const target = targetOf(to)
      if (target === undefined) throw new Error(`${where}: what it told is neither an address, a peer nor a root`)
      if ('peer' in target) {
        const out: Output = { kind: 'send', peer: target.peer, event: captured }
        ;(w.sendNames ??= new Map()).set(out, type)
        w.out.push(out)
        return
      }
      w.back.push({ ref: target.root, item: { ...saying(captured, type, false), root: true } })
    }),
    arm: held((name, ms, key) => {
      alive()
      stays('sets no timer')
      const { arm, depth: declared, now } = timerAt(name)
      named(`the timer ${name}`, arm.each === true, key, false)
      const after = ms ?? arm.after
      if (typeof after !== 'number' || !Number.isFinite(after) || after < 0) {
        throw new Error(`${where}: the timer ${name} is set for ${String(after)}, which is not a time to wait`)
      }
      const level = must(now.levels[declared])
      const set = get(level.armed, name)
      if (arm.whenArmed === 'ignore' && set !== undefined && get(set, keyOf(key)) !== undefined) return
      const back = takeBack(level, name, key)
      const id = nextId(w)
      w.s.timers = put(w.s.timers, id, { id, ref, depth: declared, name, key, arm, poll: 0, step: w.number })
      const armed = put(back.armed, name, put(get(back.armed, name) ?? empty<number>(), keyOf(key), id))
      setRunning(w, {
        ...now,
        levels: withLevel(now.levels, declared, { ...back, timers: put(back.timers, id, true), armed }),
      })
      touch(w, ref, `a${name}`)
      w.out.push({ kind: 'timer', timer: id, after })
    }),
    disarm: held((name, key) => {
      alive()
      stays('takes no timer back')
      const { arm, depth: declared, now } = timerAt(name)
      named(`the timer ${name}`, arm.each === true, key, true)
      const level = must(now.levels[declared])
      const back = takeBack(level, name, key)
      if (back !== level) setRunning(w, { ...now, levels: withLevel(now.levels, declared, back) })
    }),
    call: held((name, input, key) => {
      alive()
      const { call, depth: declared, entry } = callAt(name)
      named(`the call ${name}`, call.kind === 'each', key, false)
      // Resolve finished drafts now, before the handler can edit the input again.
      const captured = captureEmission(w.history, invocation, input, 'input')
      const borrows = call.args && !call.bare ? undefined : lentAt(current(w, ref), declared)
      w.calling.push({ kind: 'call', ref, depth: declared, entry, name, input: captured, key, borrows })
    }),
    cancel: held((name, key) => {
      alive()
      const { call, depth: declared, entry } = callAt(name)
      named(`the call ${name}`, call.kind === 'each', key, true)
      w.calling.push({ kind: 'cancel', ref, depth: declared, entry, name, input: undefined, key, borrows: undefined })
    }),
    report: held((event) => {
      alive()
      const { event: captured, type } = said(event)
      const starter = current(w, ref).starter
      if (starter !== undefined) w.back.push({ ref: starter, item: saying(captured, type, true) })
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
      declaredAs('starts', name)
      return childRef(ref, name, key)
    }),
    reload: held((name, key) => {
      alive()
      stays('reloads nothing')
      if (key !== undefined && typeof key !== 'string')
        throw new Refused(`a key of ${name} is text, and it reloads none`)
      w.reloads.push({ place: declaredAs('loads', name), key })
    }),
  }
  const answering = (): AnswerScope => ({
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
  })
  const invocation = scope.raise
  beginComposition(invocation)
  try {
    const root = must(r.levels[0]).node.def
    const made = body(scope, answering, (run, field) => resultOf(w.history, invocation, run, field, root))
    if (broke !== undefined) throw broke.error
    return purpose.asked ? made : composedChange(invocation, made, root)
  } finally {
    endComposition(invocation)
  }
}

/**
 * What a handled entry says of where what it handles came from: the handler of this step that said it, and the
 * origin of the input it came in.
 */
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

/** What was kept under a running state goes before everything queued, oldest first. Its path has just changed. */
const requeue = (w: Working, ref: string): void => {
  const r = get(w.s.running, ref)
  if (r === undefined) return
  let levels: Level[] | undefined
  const due: { readonly place: number; readonly item: Item }[] = []
  const take = (kept: PMap<Item>): void => each(kept, (item, place) => due.push({ place: place as number, item }))
  take(r.kept)
  for (let depth = 0; depth < r.levels.length; depth++) {
    const level = must(r.levels[depth])
    if (level.kept.size === 0) continue
    take(level.kept)
    levels ??= r.levels.slice()
    levels[depth] = { ...level, kept: empty() }
  }
  if (due.length === 0) return
  setRunning(w, { ...r, kept: empty(), levels: levels ?? r.levels })
  due.sort((a, b) => b.place - a.place)
  for (const { place, item } of due) {
    if (item.kind === 'ask') askKept(w, item, place, undefined)
    w.front.push({ ref, item })
  }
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
  const outer = { doing: w.doing, moved: w.moved, setupMoves: w.setupMoves, setupMoving: w.setupMoving }
  const doing: Cause = { step: w.number, count: w.count }
  w.doing = doing
  w.setupMoves = 0
  w.setupMoving = undefined
  try {
    run(w, record, body, failed)
  } finally {
    // A handler run inside another, an exit inside the one that moved, leaves the outer as it found it
    w.doing = outer.doing
    w.moved = outer.moved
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
    s: { ...w.s },
    out: w.out.length,
    withdrawn: w.withdrawn.length,
    discarded: w.discarded?.length ?? 0,
    back: w.back.length,
    changes: w.changes.length,
    handled: w.handled.length,
    reloads: w.reloads.length,
    finished: w.finished.length,
    calling: w.calling.length,
  }
  w.moved = false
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
        if (w.calling.length > saved.calling) dispatch(w, saved.calling)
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
    w.s = saved.s
    // The ids it took are taken back too, so one still in `began` names nothing until this step begins it again
    w.seen = Math.min(w.seen, saved.out)
    w.out.length = saved.out
    w.withdrawn.length = saved.withdrawn
    if (w.discarded) w.discarded.length = saved.discarded
    // The log records even an attempted done. Only a handler that ran heard the failure.
    if (!ran && record.kind === 'done' && w.input.kind === 'settled') discard(w, w.input.work)
    w.back.length = saved.back
    w.changes.length = saved.changes
    // A handler that moved may have stopped states its own had started, which are running again
    w.handled.length = saved.handled
    w.reloads.length = saved.reloads
    w.finished.length = saved.finished
    w.calling.length = saved.calling
    const { error, declared } = caught(thrown.error)
    const refused = declared !== undefined || isRefused(error)
    w.handled.push({ ...record, outcome: refused ? 'refused' : 'threw' })
    if (failed !== undefined) failed(error, declared)
    else reportFailure(w, record, error)
    return
  }
  w.handled.push({ ...record, outcome: 'ok' })
  if (w.moved) requeue(w, record.ref)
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
  /** The asks the work answers at the end of, this one first. */
  readonly chain: Chain
  /** The depth and the entry of the state that answers it. */
  readonly depth: number
  readonly entry: number
}

/** Launches the work an answer waits for: declared two-phase work, or a forwarded ask stored as plain data. */
const launchAnswer = (
  w: Working,
  ref: string,
  asked: Asked,
  fn: Work,
  input: unknown,
  answer: TwoPhase | undefined,
  forward: ForwardTarget | undefined,
  borrows?: Lent,
): void => {
  const from = must(asked.from)
  const id = nextId(w)
  const now = current(w, ref)
  const level = must(now.levels[asked.depth])
  w.s.work = put(w.s.work, id, {
    id,
    run: now.run,
    ref,
    depth: asked.depth,
    where: whereOf(ref, level.node),
    kind: 'answer',
    name: asked.name,
    key: undefined,
    call: undefined,
    line: now.line,
    owner: now.owner,
    decl: 0,
    flying: true,
    aborted: false,
    from,
    args: asked.args,
    input,
    by: asked.by,
    chain: asked.chain,
    step: w.number,
    answer,
    forward,
    done: undefined,
    progress: undefined,
  })
  w.s.busy++
  owe(w, id, now.line, now.owner)
  setRunning(w, { ...now, levels: withLevel(now.levels, asked.depth, { ...level, work: put(level.work, id, true) }) })
  askWork(w, from, asked.by, id, true)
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
  if (asked.by !== undefined && !askerOf(w, asked.by)) gone(w, get(w.s.askedBy, asked.by), workEnded)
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
    if (current(w, ref).levels[asked.depth]?.entry !== asked.entry)
      throw new Refused(`the change beside the forwarded answer to ${asked.name} left the state that answers it`)
    // Once whoever asked has gone the answer goes nowhere, so nobody is asked for it
    if (asked.from !== undefined) return void launchAnswer(w, ref, asked, FORWARD_WORK, target, undefined, target)
  }
  return { ok: true, value: answer }
}

// ---- Events and asks ----

/** Keeps what the state at `depth` postpones under that state's parent, where the parent has room. */
const keep = (w: Working, r: Running, depth: number, queued: Queued): void => {
  const parent = depth === 0 ? undefined : must(r.levels[depth - 1])
  const kept = parent === undefined ? r.kept : parent.kept
  const where = whereOf(r.ref, must(r.levels[depth]).node)
  const item = queued.item
  const name = item.kind === 'ask' ? item.name : item.type
  if (kept.size >= w.s.limits.keep) {
    if (item.kind === 'ask') {
      answer(
        w,
        item.from,
        failure('unavailable', `${where} keeps ${w.s.limits.keep} already and could not keep ${name}`),
      )
    }
    defect(w, `${where} keeps ${w.s.limits.keep} already, so ${name} was not kept`, { ref: r.ref })
    return
  }
  const place = ++w.s.order
  const more = put(kept, place, item)
  setRunning(
    w,
    parent === undefined
      ? { ...r, kept: more }
      : { ...r, levels: withLevel(r.levels, depth - 1, { ...parent, kept: more }) },
  )
  if (item.kind === 'ask') askKept(w, item, place, { ref: r.ref, depth: depth - 1, name: item.name })
  w.out.push({ kind: 'trace', about: 'kept', line: `${where} postpones ${name}` })
}

// Check both at intake and when an event comes out of postponement.
const reporting = (w: Working, id: number, operation?: number): HoldEntry | undefined => {
  const h = generation(w, id)
  if (!h || h.after !== undefined || h.selection.retiring || !['acquiring', 'held', 'updating'].includes(h.status))
    return undefined
  if (operation === undefined) return h
  const s = h.selection
  if (!(s.report === operation || (h.status === 'updating' && s.flight?.id === operation && !s.flight.cancelled)))
    return undefined
  return h
}

const takeEvent = (w: Working, queued: Queued, item: Item & { kind: 'event' }): void => {
  const r = get(w.s.running, queued.ref)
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
  const leaf = leafOf(r)
  if (item.hold !== undefined && reporting(w, item.hold, item.operation) === undefined) {
    w.out.push({
      kind: 'trace',
      about: 'dropped',
      line: `${whereOf(r.ref, leaf)}: ${type} was reported by what it no longer holds`,
    })
    return
  }
  const route = (item.inside ? leaf.inside : leaf.outside)[type]
  if (route === undefined) {
    w.out.push({ kind: 'trace', about: 'ignored', line: `${whereOf(r.ref, leaf)} does not handle ${type}` })
    return
  }
  if (route.kept) return keep(w, r, route.depth, queued)
  const handler = route.take as Handler
  handle(w, { ref: r.ref, kind: 'event', name: type, ...told(w, item) }, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, route.depth, (scope) => forStep(handler)(item.event, scope)),
    ),
  )
}

const takeAsk = (w: Working, queued: Queued, item: Item & { kind: 'ask' }): void => {
  // The work that asked can have ended since: while this was kept, or by what the step handled before it
  if (item.by !== undefined && !askerOf(w, item.by)) return answer(w, item.from, workEnded(item.name))
  const r = get(w.s.running, queued.ref)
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
  const leaf = leafOf(r)
  const route = leaf.asks[item.name]
  if (route === undefined)
    return answer(w, item.from, failure('unavailable', `${whereOf(r.ref, leaf)} does not answer ${item.name}`))
  if (route.kept) return keep(w, r, route.depth, queued)

  const depth = route.depth
  const answerer = route.take as ((args: unknown, scope: AnswerScope) => unknown) | TwoPhase
  const record = { ref: r.ref, kind: 'ask', name: item.name, ...told(w, item) } as const
  const entry = must(r.levels[depth]).entry
  const asked: Asked = {
    name: item.name,
    args: item.args,
    from: item.from,
    by: item.by,
    chain: { target: `${r.ref} ${item.name}`, above: item.chain, depth: (item.chain?.depth ?? 0) + 1 },
    depth,
    entry,
  }
  const purpose: Purpose = { asked }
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
            (_scope, answering, finish) => finish(() => forStep(answerer, 'answer')(item.args, answering()), 'answer'),
            purpose,
          ),
          asked,
        )
        return
      }
      let input = item.args
      // What its input is chosen with, which a change beside it comes after
      const borrows = lentAt(r, depth)
      const prepare = answerer.prepare
      if (prepare !== undefined) {
        const result = within(
          w,
          r.ref,
          depth,
          (_scope, answering, finish) => finish(() => forStep(prepare, 'prepared')(item.args, answering()), 'prepared'),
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
        if (current(w, r.ref).levels[depth]?.entry !== entry) {
          throw new Refused(`the prepare of ${item.name} left the state that answers it`)
        }
      }
      launchAnswer(w, r.ref, asked, answerer.work, input, answerer, undefined, borrows)
    },
    (error, declared) => {
      ended.outcome = failedAsk(w, record, error, declared)
    },
  )
  if (ended.outcome !== undefined) answer(w, item.from, ended.outcome)
}

/** The step is halted with more to handle: a defect, and what it had queued is dropped, so nothing halts it again. */
const halt = (w: Working): void => {
  w.halted = true
  defect(
    w,
    `the step ran ${w.count} handlers, and its budget is ${w.s.limits.budget}, so it was halted with more to handle`,
    {
      inStep: true,
    },
  )
  const dropped = (queued: Queued): void => {
    const { ref, item } = queued
    if (item.kind === 'ask') answer(w, item.from, failure('failed', `the step ${item.name} waited in was halted`))
    else {
      w.out.push({ kind: 'trace', about: 'dropped', line: `${ref}: ${item.type} was dropped with a halted step` })
    }
  }
  for (let at = w.front.length - 1; at >= 0; at--) dropped(must(w.front[at]))
  for (let at = w.head; at < w.back.length; at++) dropped(must(w.back[at]))
  w.front.length = 0
  w.head = w.back.length
}

/** Handles what the step has queued, until nothing is left or its budget is passed. */
const drain = (w: Working): void => {
  while (w.front.length > 0 || w.head < w.back.length) {
    if (w.count >= w.s.limits.budget) return halt(w)
    const queued = must(w.front.length > 0 ? w.front.pop() : w.back[w.head++])
    w.tracing = queued.item.kind === 'event' ? queued.item.tracing : undefined
    if (queued.item.kind === 'event') takeEvent(w, queued, queued.item)
    else takeAsk(w, queued, queued.item)
  }
}

// ---- What was launched comes back ----

const settled = (w: Working, id: number, outcome: WorkOutcome): void => {
  const work = get(w.s.work, id)
  if (work === undefined) return
  w.s.work = drop(w.s.work, id)
  w.s.busy--
  crossOff(w, id, work.line, work.owner)
  // Work that was dropped is only what a stop or a drain waited for, which is said as the step ends
  if (!work.flying) return

  // What this work asked is given up with it
  gone(w, get(w.s.askedBy, id), workEnded)
  // Work that flies belongs to a state that is still entered, so its run is the one at its address
  const r = current(w, work.ref)
  const level = must(r.levels[work.depth])
  const left = { ...level, work: drop(level.work, id), write: level.write === id ? 0 : level.write }
  const slot = work.kind === 'call' || work.kind === 'load' ? must(get(level.slots, work.name)) : undefined
  const less =
    slot === undefined ? undefined : { ...slot, flying: slot.flying - 1, keys: noted(slot.keys, keyOf(work.key), id) }
  setRunning(w, {
    ...r,
    levels: withLevel(r.levels, work.depth, less === undefined ? left : withSlot(left, work.name, less)),
  })
  if (less !== undefined) touch(w, r.ref, `p${work.name}`)
  if (work.from !== undefined) askWork(w, work.from, work.by, id, false)
  if (work.kind === 'load') {
    if (w.refusing) return discard(w, id)
    const d = must(get(w.s.decls, work.decl))
    const declared = declarationOf(w, d).declaration.declared as Loads
    // Asked again once the read has settled, so two of one key are never in flight
    const every = pollOf(declared)
    if (every !== undefined) poll(w, d, work.key, every.ms)
    const { done } = declared
    deliver(w, work.decl, id, 'done', work.step, (scope) => forStep(done)(outcome, scope))
    return fill(w, work.ref, work.depth, level.entry, 'load', work.name)
  }
  const unhandled = (): void => {
    if (!outcome.ok) {
      const what = work.kind === 'call' ? work.name : 'run'
      defect(w, `${work.where}: its ${what} failed and it declares no done: ${outcome.failure.message}`, { ref: r.ref })
    }
  }
  if (work.kind === 'call') {
    const done = must(work.call).done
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
          within(w, r.ref, work.depth, (scope) =>
            forStep(done)(outcome, { ...scope, key: work.key, input: work.args }),
          ),
        ),
      )
    }
    return fill(w, work.ref, work.depth, level.entry, 'call', work.name)
  }
  if (w.refusing) {
    if (work.from !== undefined)
      answer(w, work.from, failure('unavailable', `the system takes no more steps, so ${work.name} was not finished`))
    // No handler runs, and a failure nothing was declared to handle is a defect all the same
    if (work.kind !== 'answer' && work.done === undefined) unhandled()
    else discard(w, id)
    return
  }

  if (work.kind === 'answer') {
    const record = { ref: r.ref, kind: 'done', name: work.name, since: work.step } as const
    const asked: Asked = { ...work, chain: must(work.chain), entry: level.entry }
    // What runs: a forwarded ask's outcome adapter, or a two-phase answer's declared `done`
    const done = work.forward === undefined ? work.answer?.done : undefined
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
            within(w, r.ref, work.depth, (_scope, answering, finish) => finish(() => then(answering()), 'answer'), {
              asked,
            }),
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
    else {
      w.out.push({
        kind: 'trace',
        about: 'gone',
        line: `${work.where}: whoever asked ${work.name} has left, so its answer went nowhere`,
      })
    }
    return
  }

  const done = work.done
  if (done === undefined) return unhandled()
  handle(w, { ref: r.ref, kind: 'done', name: work.kind, since: work.step }, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, work.depth, (scope) => forStep(done)(outcome, scope)),
    ),
  )
}

/** Hands over what work reported: to whoever asked, or to the `progress` its state declares, one update at a time. */
const progress = (w: Working, id: number, updates: readonly unknown[]): void => {
  if (w.refusing) return
  const flying = (): WorkEntry | undefined => {
    const work = get(w.s.work, id)
    return work !== undefined && work.flying ? work : undefined
  }
  const first = flying()
  if (first === undefined) return
  if (first.kind === 'answer') {
    if (first.from !== undefined) w.out.push({ kind: 'progress', to: first.from, updates })
    return
  }
  for (let at = 0; at < updates.length; at++) {
    const update = updates[at]
    // A handler of an update before this one may have dropped the work, which ends the batch
    const work = flying()
    if (work === undefined) return
    if (w.count >= w.s.limits.budget) {
      // Each update is a handler run, so a batch is held to the step's budget as what a step queues is
      halt(w)
      w.out.push({
        kind: 'trace',
        about: 'dropped',
        line: `${work.ref}: ${updates.length - at} of what its ${work.kind} said was dropped with a halted step`,
      })
      return
    }
    if (work.kind === 'call') {
      const handler = must(work.call).progress
      if (handler === undefined) return
      handle(w, { ref: work.ref, kind: 'progress', name: work.name }, () =>
        apply(
          w,
          work.ref,
          within(w, work.ref, work.depth, (scope) =>
            forStep(handler)(update, { ...scope, key: work.key, input: work.args }),
          ),
        ),
      )
      continue
    }
    if (work.kind === 'load') {
      const { progress } = declarationOf(w, must(get(w.s.decls, work.decl))).declaration.declared as Loads
      if (progress === undefined) return
      deliver(w, work.decl, id, 'progress', work.step, (scope) => forStep(progress)(update, scope))
      continue
    }
    const handler = work.progress
    if (handler === undefined) return
    handle(w, { ref: work.ref, kind: 'progress', name: work.kind, since: work.step }, () =>
      apply(
        w,
        work.ref,
        within(w, work.ref, work.depth, (scope) => forStep(handler)(update, scope)),
      ),
    )
  }
}

const expired = (w: Working, id: number): void => {
  const timer = get(w.s.timers, id)
  if (timer === undefined) return
  w.s.timers = drop(w.s.timers, id)
  const r = current(w, timer.ref)
  const level = must(r.levels[timer.depth])
  let armed = level.armed
  if (timer.arm !== undefined) {
    const rest = drop(must(get(armed, timer.name)), keyOf(timer.key))
    armed = rest.size === 0 ? drop(armed, timer.name) : put(armed, timer.name, rest)
    touch(w, r.ref, `a${timer.name}`)
  } else {
    const d = must(get(w.s.decls, timer.poll))
    setDecl(w, d.place, { polls: drop(d.polls, keyOf(timer.key)) })
  }
  setRunning(w, { ...r, levels: withLevel(r.levels, timer.depth, { ...level, timers: drop(level.timers, id), armed }) })
  if (w.refusing) return
  const arm = timer.arm
  if (arm === undefined) {
    // The read is asked again with what it was asked: what it is asked from has not changed, or it would have been
    const d = must(get(w.s.decls, timer.poll))
    const was = must(get(d.keys, keyOf(timer.key)))
    const live = must(get(d.live, was))
    const again = nextId(w)
    setDecl(w, d.place, {
      live: put(drop(d.live, was), again, { ...live, id: again }),
      keys: put(d.keys, keyOf(live.key), again),
    })
    const waiting = { id: again, key: live.key, input: undefined, given: live.args, borrows: live.borrows }
    return queue(w, d.ref, d.depth, 'load', timer.name, waiting)
  }
  const { expired } = arm
  handle(w, { ref: r.ref, kind: 'expired', name: timer.name, since: timer.step }, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, timer.depth, (scope) => forStep(expired)({ ...scope, key: timer.key })),
    ),
  )
}

// ---- Changing holds ----

// A declaration keeps its place on the level. Only its physical generation is replaced.
// A vacant slot remembers the selection and any failure but has no debt to a drain.
// A postponed event can share a step with an unrelated edit. Carry the cause of
// the last actual write to each dependency, never the last handler of the step.
const markHold = (w: Working, slot: number, field?: string): void => {
  const was = get(w.s.affected, slot)
  if (field === undefined || (!w.tracing && (!was || was === true))) {
    if (!was) w.s.affected = put(w.s.affected, slot, true)
    return
  }
  const traces = was && was !== true ? was : empty<readonly number[]>()
  w.s.affected = put(w.s.affected, slot, put(traces, field, w.tracing ?? []))
}

// Only a slot that is still entered can be selected again. Slots are never reused.
// Carry through intermediate holds, but do not retain every entry since startup.
const causesOf = (
  w: Working,
  origin: readonly number[] | undefined,
  from: readonly string[],
  edits: PMap<readonly number[]> | undefined,
  before: readonly unknown[] | undefined,
  values: readonly unknown[],
): Set<number> => {
  const causes = new Set<number>()
  const add = (ids: readonly number[] | undefined) => {
    if (!ids) return
    for (const id of ids) {
      const live = get(w.s.holds, id)?.selection
      if (live && !live.left) causes.add(id)
    }
  }
  if (!before) add(origin)
  if (edits)
    from.forEach((field, i) => {
      if (!before || !Object.is(before[i], values[i])) add(get(edits, field))
    })
  return causes
}

const generationIn = (s: Pick<Cfg, 'holds' | 'generations'>, id: number): HoldEntry | undefined => {
  const entry = get(s.holds, get(s.generations, id) ?? id)
  return entry?.id === id ? entry : undefined
}
const generation = (w: Working, id: number): HoldEntry | undefined => generationIn(w.s, id)

const forget = (w: Working, h: HoldEntry, s: Selection): void => {
  w.s.holds = drop(w.s.holds, s.slot)
  if (s.slot !== h.id) w.s.generations = drop(w.s.generations, h.id)
}

/** Lets go of it as its state is left, `last` being what that gives back just before it. */
const depart = (w: Working, h: HoldEntry, s: Selection, last?: number): void => {
  const { slot, revision, flight } = s
  const after = last === undefined ? {} : { after: last }
  // One entered in this step is never acquired and is owed nothing, and nothing has been said of it
  if (slot > w.since) {
    w.withdrawn.push(h.id)
    forget(w, h, s)
    if (h.status === 'vacant') return
    w.s.busy--
    crossOff(w, h.id, h.line, h.owner)
    return
  }
  // Whoever is told that one which never changes is aborted or released has nothing more to be told
  const outputs = w.out.length
  if (h.status === 'vacant') forget(w, h, s)
  else {
    let status = h.status
    if (status === 'held') {
      if (h.after === undefined) {
        status = 'releasing'
        w.out.push({ kind: 'release', hold: h.id, fn: h.hold.release, ...after, ...causedBy(h.retirement) })
      }
      w.s.busy++
    } else if (status === 'acquiring' && !s.retiring) w.out.push({ kind: 'abort', id: h.id, ...causedBy(h.retirement) })
    w.s.holds = put(w.s.holds, slot, {
      ...h,
      status,
      selection: { slot, revision, left: true, retiring: true, flight },
    })
  }
  if (h.after === undefined && !follows(h.hold) && (h.hold.private || w.out.length > outputs)) return
  w.out.push({
    kind: 'availability',
    ...causedBy(h.retirement),
    hold: h.id,
    slot,
    revision,
    status: 'left',
    ...after,
    retiring: true,
    ...(flight && !flight.cancelled ? { supersede: flight.id } : {}),
  })
}

const chooseHold = (w: Working, h: HoldEntry, s: Selection): Selection => {
  const data = current(w, h.ref).data
  const from = h.hold.from ?? []
  const before = s.dependencies
  const dependencies = valuesOf(h.hold, data)
  if (sameValues(dependencies, before)) return s
  const revision = s.revision + 1
  const edits = get(w.s.affected, s.slot)
  const causes = causesOf(w, h.origin, from, edits === true ? undefined : edits, before, dependencies)
  const because = causes.has(s.slot) ? [...causes] : [...causes, s.slot]
  const without = { ...s, dependencies, revision, target: undefined, report: undefined, invalidatedBy: because }
  let input: Captured
  try {
    input = captureArgs(w, select(h.hold, data), `the args of hold ${h.name}`)
  } catch (error) {
    const invalid = unselected(error)
    defect(w, `${h.where}: hold ${h.name} could not select its args: ${invalid.message}`, {
      ref: h.ref,
      ...(isRefused(error) ? {} : { error }),
      inStep: true,
    })
    return { ...without, invalid }
  }
  if (s.target && (Object.is(input, s.target.input) || same(input, s.target.input))) return { ...s, dependencies }
  if (causes.has(s.slot)) {
    const message = feedback(h.where, h.name, from)
    defect(w, message, { ref: h.ref, inStep: true })
    return { ...without, invalid: Object.freeze({ kind: 'failed', message }) }
  }
  const target = { revision, input, because }
  // Invalidation consumes a revision but does not select a different valid target.
  const failure = s.blocked || (s.failure && same(input, s.failure.input)) ? s.failure : undefined
  return { ...without, target, failure, invalid: undefined, invalidatedBy: undefined }
}

// Consume only this step's affected declarations. An initial acquisition keeps its entry position
// among all effects even though its argument is chosen after the last handler that ran.
const reconcileHolds = (w: Working): void => {
  for (const slot of ascending(w.s.affected)) {
    const h = get(w.s.holds, slot)
    if (h && !h.selection.left) decide(w, h, h.selection)
  }
  w.s.affected = empty()
}

const LIMIT: WorkFailure = Object.freeze({ kind: 'failed', message: 'the system takes no more steps' })

/** Why a selection cannot be served. What a failure left uncertain outlives the selection that met it. */
const failureOf = ({ failure, invalid, blocked }: Selection): HoldFailure => {
  if (failure && (blocked || !invalid)) return { phase: failure.phase, cause: failure.cause }
  return invalid ? { phase: 'select', cause: invalid } : { phase: 'limit', cause: LIMIT }
}

const decide = (w: Working, h: HoldEntry, previous: Selection): void => {
  let s = chooseHold(w, h, previous)
  const { slot, revision, target, applied, reservation, flight } = s
  let { id, status, since, origin, retirement } = h
  const decision = target?.because ?? s.invalidatedBy
  const wanted = target && !s.blocked && !s.failure ? target : undefined
  let availability: Availability['status'] = wanted && !w.refusing ? 'pending' : 'failed'
  let supersede: number | undefined
  if (reservation !== undefined || status === 'vacant') {
    if (wanted && !w.refusing) {
      if (reservation === undefined) {
        id = nextId(w)
        w.s.generations = put(w.s.generations, id, slot)
        status = 'acquiring'
        since = 0
        owe(w, id, h.line, h.owner)
        w.s.busy++
      }
      const call = {
        kind: 'acquire',
        ...causedBy(wanted.because),
        hold: id,
        ref: h.ref,
        input: wanted.input,
        fn: h.hold.acquire,
        release: h.hold.release,
      } as const
      if (reservation === undefined) w.out.push(call)
      else w.out[reservation] = call
      origin = wanted.because
      retirement = undefined
      s = { ...s, retiring: false, flight: { id, target: wanted, cancelled: false } }
    } else if (reservation !== undefined) {
      w.withdrawn.push(id)
      w.s.busy--
      crossOff(w, h.id, h.line, h.owner)
      status = 'vacant'
    }
    s = { ...s, reservation: undefined }
  } else if (flight) {
    if (!flight.cancelled && flight.target.revision !== revision) {
      supersede = flight.id
      s = { ...s, flight: { ...flight, cancelled: true } }
    }
    if (status === 'acquiring' && !s.retiring && (!wanted || (!h.hold.update && flight.target.revision !== revision))) {
      retirement ??= decision ?? NO_PLACES
      w.out.push({ kind: 'abort', id, ...causedBy(retirement) })
      s = { ...s, retiring: true }
    }
  } else if (status === 'held') {
    const fits = wanted && applied && (Object.is(applied.input, wanted.input) || same(applied.input, wanted.input))
    if (s.retiring || (wanted && !fits && (!h.hold.update || w.refusing))) {
      status = 'releasing'
      retirement ??= decision ?? NO_PLACES
      w.s.busy++
      s = { ...s, retiring: true, applied: undefined, report: undefined }
      w.out.push({ kind: 'release', hold: id, fn: h.hold.release, ...causedBy(retirement) })
    } else if (fits && !w.refusing) availability = 'ready'
    else if (wanted && !w.refusing) {
      const operation = nextId(w)
      status = 'updating'
      w.s.busy++
      s = { ...s, flight: { id: operation, target: wanted, cancelled: false } }
      w.out.push({
        kind: 'update',
        hold: id,
        operation,
        fn: must(h.hold.update),
        input: wanted.input,
        ...causedBy(wanted.because),
      })
    }
  }
  const failure = availability === 'failed' ? failureOf(s) : undefined
  if (s !== previous || status !== h.status || previous.status !== availability) {
    w.s.holds = put(w.s.holds, slot, {
      ...h,
      id,
      since,
      status,
      origin,
      retirement,
      selection: { ...s, status: availability, said: failure?.cause },
    })
  }
  // Of one that never changes, its host knows an acquire that failed, and is told why where a step is still taken
  if (!follows(h.hold) && (h.hold.private || (w.refusing && failure?.phase === 'acquire'))) return
  if (
    id !== h.id ||
    revision !== previous.revision ||
    availability !== previous.status ||
    failure?.cause !== previous.said ||
    supersede !== undefined ||
    (status !== h.status && status === 'releasing')
  ) {
    w.out.push({
      kind: 'availability',
      ...causedBy(supersede !== undefined ? decision : s.retiring ? retirement : undefined),
      slot,
      hold: id,
      revision,
      status: availability,
      ...(failure && { failure }),
      ...(supersede !== undefined ? { supersede } : {}),
      ...(s.retiring ? { retiring: true } : {}),
    })
  }
}

const holdDefect = (w: Working, ref: string, message: string): void => {
  w.holdFailureReported = true
  defect(w, message, { ref })
}

/**
 * Gives back a hold whose state was left, and then what follows it on its exit, which waited for its update. A later
 * update may have settled first, so this goes on up to the next that is under way.
 */
const releaseFrom = (w: Working, first: HoldEntry): void => {
  let item = first
  for (;;) {
    const { slot } = item.selection
    if (item.status === 'updating') {
      w.s.holds = put(w.s.holds, slot, { ...item, after: undefined })
      break
    }
    w.out.push({ kind: 'release', hold: item.id, fn: item.hold.release, ...causedBy(item.retirement) })
    w.s.holds = put(w.s.holds, slot, { ...item, status: 'releasing', after: undefined, nextRelease: undefined })
    if (item.nextRelease === undefined) break
    item = must(get(w.s.holds, item.nextRelease))
  }
}

// Retain the slot across physical landings. Install the new obligation before a callback can exit.
const landed = (w: Working, h: HoldEntry, s: Selection, status: 'vacant' | 'held'): void => {
  if (s.left && status === 'held') {
    // Transfer the in-flight debt to release.
    const item: HoldEntry = {
      ...h,
      status: 'held',
      selection: { slot: s.slot, revision: s.revision, left: true, retiring: true },
    }
    if (item.after !== undefined) w.s.holds = put(w.s.holds, s.slot, item)
    else releaseFrom(w, item)
    return
  }
  w.s.busy--
  if (status === 'vacant') {
    crossOff(w, h.id, h.line, h.owner)
    if (s.left) return forget(w, h, s)
    if (s.slot !== h.id) w.s.generations = drop(w.s.generations, h.id)
  }
  const since = status === 'held' && h.status === 'acquiring' ? ++w.s.order : h.since
  const retirement =
    status === 'vacant' ? undefined : (h.retirement ?? (s.retiring ? s.flight?.target.because : undefined))
  w.s.holds = put(w.s.holds, s.slot, { ...h, status, since, retirement, selection: { ...s, flight: undefined } })
  markHold(w, s.slot)
}

const obtained = (
  w: Working,
  h: HoldEntry,
  s: Selection,
  failed: WorkFailure | undefined,
  retire: boolean,
  skipped: boolean,
): void => {
  const { target, cancelled } = must(s.flight)
  const blocked = (retire && !skipped) || uncertain(failed)
  if (uncertain(failed)) giveUp(w, h, unreturned(h))
  const obsolete = cancelled || s.retiring
  if (obsolete && uncertain(failed) && !retire && follows(h.hold))
    holdDefect(w, h.ref, `${h.where}: acquiring ${h.name} failed: ${must(failed).message}`)
  const cause = failed ?? { kind: 'failed' as const, message: 'unconfirmed lifecycle call' }
  if (skipped || failed) {
    const current = failed && !skipped && !obsolete && !s.left && !retire
    landed(
      w,
      h,
      {
        ...s,
        blocked,
        retiring: false,
        failure:
          // One that never changes has nothing else to be acquired with after a call that was never made
          current || blocked || ((retire || !follows(h.hold)) && !obsolete)
            ? { phase: 'acquire', input: target.input, cause }
            : undefined,
      },
      'vacant',
    )
    if (current) {
      w.tracing = h.origin
      tellHold(w, h, failed)
    }
  } else {
    const retiring = retire || s.retiring || s.left || false
    const failure = blocked ? { phase: 'acquire' as const, input: target.input, cause } : s.failure
    landed(w, h, { ...s, applied: target, retiring, blocked, failure }, 'held')
    if (!retiring) {
      w.tracing = h.origin
      tellHold(w, h, undefined)
    }
  }
}

const updated = (
  w: Working,
  id: number,
  operation: number,
  failed: WorkFailure | undefined,
  retire: boolean,
  skipped: boolean,
): void => {
  const h = generation(w, id)
  if (!h || h.status !== 'updating' || h.selection.flight?.id !== operation) return
  const s = h.selection
  const { target, cancelled } = must(s.flight)
  const current = failed && !cancelled && !skipped && !retire && !s.left
  const success = !cancelled && !failed && !retire && !skipped
  const blocked = (retire && !skipped) || uncertain(failed)
  const doubted = uncertain(failed)
  if (doubted) giveUp(w, h, unreturned(h))
  if ((cancelled || s.left) && doubted && !retire)
    holdDefect(w, h.ref, `${h.where}: updating ${h.name} failed: ${must(failed).message}`)
  const cause = failed ?? { kind: 'failed' as const, message: 'unconfirmed lifecycle call' }
  landed(
    w,
    doubted ? { ...h, doubted } : h,
    {
      ...s,
      blocked,
      retiring: !!(s.left || current || blocked),
      failure:
        current || blocked || (retire && !cancelled) ? { phase: 'update', input: target.input, cause } : undefined,
      applied: skipped ? s.applied : success ? target : undefined,
      report: success ? operation : undefined,
    },
    'held',
  )
  if (current) {
    w.tracing = target.because
    tellHold(w, h, failed, 'updating')
  }
}

const returned = (
  w: Working,
  h: HoldEntry,
  s: Selection,
  failed: WorkFailure | undefined,
  unconfirmed: boolean,
): void => {
  const waiting = !s.left && !s.failure && !s.blocked && s.target !== undefined
  const blocked = !!(s.blocked || unconfirmed || failed)
  if (unconfirmed || failed || h.doubted) giveUp(w, h, unreturned(h))
  const cause =
    failed ?? (unconfirmed ? { kind: 'failed' as const, message: 'release acknowledgement unconfirmed' } : undefined)
  landed(w, h, { ...s, retiring: false, blocked, failure: cause ? { phase: 'release', cause } : s.failure }, 'vacant')
  if (cause && waiting && h.hold.failed) {
    w.tracing = h.retirement
    tellHold(w, h, cause)
  }
}

const acquired = (
  w: Working,
  id: number,
  failed: WorkFailure | undefined,
  retire = false,
  skipped = false,
  malformed = false,
): void => {
  const hold = generation(w, id)
  if (hold?.status !== 'acquiring') return

  obtained(w, hold, hold.selection, failed, retire || (malformed && follows(hold.hold)), skipped)
}

const tellHold = (w: Working, hold: HoldEntry, failed: WorkFailure | undefined, phase = 'acquiring'): void => {
  const r = current(w, hold.ref)
  // Past the limit no handler runs, and a failure nothing was declared to handle is a defect all the same
  if (w.refusing && (failed === undefined || hold.hold.failed !== undefined)) return
  const record = { ref: r.ref, kind: 'acquired', name: hold.name } as const
  if (failed === undefined) {
    const handler = hold.hold.acquired
    if (handler !== undefined)
      handle(w, record, () =>
        apply(
          w,
          r.ref,
          within(w, r.ref, hold.depth, (scope) => forStep(handler)(scope)),
        ),
      )
    return
  }
  const handler = hold.hold.failed
  if (handler === undefined) {
    holdDefect(w, r.ref, `${hold.where}: ${phase} ${hold.name} failed and it declares no failed: ${failed.message}`)
    return
  }
  handle(w, record, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, hold.depth, (scope) => {
        w.holdFailureReported = true
        return forStep(handler)(failed, scope)
      }),
    ),
  )
}

/** An event from what a state is acquiring or holds is handled as one the state raised. Any other is too late. */
const reported = (w: Working, input: Extract<Input, { kind: 'reported' }>, type: string): void => {
  const { hold: id, event, operation, via } = input
  const hold = reporting(w, id, operation)
  if (hold === undefined || w.refusing) return
  const s = hold.selection
  // Delivery authority belongs to the listener. Its caller's cause is
  // already fixed, even if a different operation now owns that slot.
  const own = operation === undefined ? hold.origin : (s.flight?.target ?? s.applied)?.because
  // A listener and its caller may descend from the very same selection.
  // Repeated exits must not double that chain on every delivery.
  let tracing = own
  if (via) {
    const slots = new Set(own)
    for (const slot of via) slots.add(slot)
    tracing = [...slots].filter((slot) => {
      const active = get(w.s.holds, slot)?.selection
      return active && !active.left
    })
    if (!tracing.length) tracing = undefined
  }
  w.back.push({ ref: hold.ref, item: { kind: 'event', event, type, inside: true, hold: id, operation, tracing } })
}

const released = (w: Working, id: number, failed: WorkFailure | undefined, unconfirmed = false): void => {
  const hold = generation(w, id)
  if (hold === undefined || hold.status !== 'releasing') return
  if (failed !== undefined && !unconfirmed)
    holdDefect(w, hold.ref, `${hold.where}: releasing ${hold.name} failed: ${failed.message}`)
  returned(w, hold, hold.selection, failed, unconfirmed)
}

/**
 * Whether something was told to end: work that was dropped or that nobody has a use for, a hold that is being given
 * back, or an update that was superseded.
 */
const ending = (debt: WorkEntry | HoldEntry): boolean => {
  if (!('hold' in debt)) return !debt.flying || debt.unwanted === true
  const { status, selection: s } = debt
  return !!(s.retiring || (status === 'updating' && s.flight?.cancelled))
}

/** Whether a hold was left and is not given back yet, as what comes before it on its exit is being updated still. */
const queued = ({ status, selection: s }: HoldEntry): boolean => status === 'held' && s.left === true

/**
 * The host gave up on what it was told to end. The debt goes, and with a hold every right to acquire another in its
 * place. Only what was told to end can be given up on.
 */
const abandoned = (w: Working, { id, operation, why }: Extract<Input, { kind: 'abandoned' }>): void => {
  const work = get(w.s.work, id)
  if (work && ending(work)) {
    // One that nobody has a use for is among the work of its state until it ends
    if (work.flying) {
      const r = current(w, work.ref)
      const level = must(r.levels[work.depth])
      setRunning(w, {
        ...r,
        levels: withLevel(r.levels, work.depth, { ...level, work: drop(level.work, id) }),
      })
    }
    giveUp(w, work, `${work.where}'s ${workOf(work)}, still running`)
    w.s.work = drop(w.s.work, id)
    w.s.busy--
    crossOff(w, id, work.line, work.owner)
    return holdDefect(w, work.ref, `${work.where}: gave up on its ${workOf(work)}${ofOwner(work.owner)}: ${why}`)
  }
  const h = generation(w, id)
  if (!h) return
  const { status, selection: s } = h
  const during = { acquiring: 'acquire', updating: 'update', releasing: 'release' } as const
  if (status === 'vacant' || !ending(h)) return
  if (operation !== (status === 'updating' ? must(s.flight).id : undefined)) return
  // One that waits for what comes before it on its exit was to be released next
  const doing = status === 'held' ? 'releasing' : status
  giveUp(w, h, unreturned(h))
  holdDefect(w, h.ref, `${h.where}: gave up on ${doing} ${holdOf(h)}${ofOwner(h.owner)}: ${why}`)
  // What follows it on its exit waited for it, and now waits for what it waited for, or for nothing
  const next = h.nextRelease === undefined ? undefined : must(get(w.s.holds, h.nextRelease))
  if (h.after !== undefined) {
    const prior = must(generation(w, h.after))
    w.s.holds = put(w.s.holds, prior.selection.slot, { ...prior, nextRelease: h.nextRelease })
    if (next) w.s.holds = put(w.s.holds, next.selection.slot, { ...next, after: h.after })
  } else if (next) releaseFrom(w, next)
  const waiting = !s.left && !s.failure && !s.blocked && s.target !== undefined
  const cause = givenUp(why)
  const failure = { phase: during[doing], cause }
  landed(w, h, { ...s, retiring: false, blocked: true, failure }, 'vacant')
  if (waiting && h.hold.failed) {
    w.tracing = h.retirement ?? s.flight?.target.because
    tellHold(w, h, cause)
  }
}

// ---- Starting and stopping ----

const NO_DATA: Owned<Readonly<Fields>> = freezeOwned(reader, {})

/** The addresses an address is under: what comes before each `/` in it, the shortest first. */
const over = (ref: string): string[] => {
  const all: string[] = []
  for (let at = ref.indexOf('/'); at >= 0; at = ref.indexOf('/', at + 1)) all.push(ref.slice(0, at))
  return all
}

/**
 * The state an input started that an address would share addresses with: the one it is under, or the first
 * started of those under it. No two such states are under one another, so it is under at most one, and then none
 * is under it. Being under one costs a lookup for each `/` in the address. Being above some costs one lookup, and
 * then by how many are under it, which is read only to name the first in a start that is refused.
 */
const shares = (w: Working, ref: string): string | undefined => {
  for (const above of over(ref)) if (get(w.s.running, above) !== undefined) return above
  const under = get(w.s.above, ref)
  if (under === undefined) return undefined
  let first = Number.POSITIVE_INFINITY
  each(under, (_ref, run) => {
    if ((run as number) < first) first = run as number
  })
  return get(under, first)
}

/** Why nothing is started at an address for an owner just now, where nothing is. */
const taken = (w: Working, ref: string, owner: string | undefined, top = false): string | undefined => {
  if (get(w.s.running, ref) !== undefined) return `${ref}: a state runs there already`
  const shared = top ? shares(w, ref) : undefined
  if (shared !== undefined)
    return `${ref} and ${shared} would share the addresses under one of them, which are for what that one starts`
  if (owner !== undefined && (get(w.s.owners, owner)?.drains.size ?? 0) > 0)
    return `${ref} belongs to ${owner}, which is draining`
  return undefined
}

/**
 * Starts a state at an address, from the definition as it was read, or says why it is not started. An input
 * starts it for an owner; a state starts it under its own runs, where what it launches is owed. Gives its run
 * where it now runs.
 */
const start = (
  w: Working,
  ref: string,
  root: Node | string,
  give: Fields,
  starter: Running | undefined,
  owner: string | undefined,
): number | undefined => {
  // Every start is a step: one that cannot be taken is logged as refused
  if (typeof root === 'string') {
    w.handled.push({ ref, kind: 'start', name: 'start', outcome: 'refused' })
    defect(w, `${root}, so nothing was started`, { ref, inStep: true })
    return undefined
  }
  handle(w, { ref, kind: 'start', name: 'start' }, () => {
    const run = nextId(w)
    const value: OwnedValue = freezeOwned(reader, { at: '', data: NO_DATA, ...nothingOf(must(root.flight)) })
    if (starter === undefined && owner !== undefined) {
      const theirs = get(w.s.owners, owner) ?? NO_OWNER
      w.s.owners = put(w.s.owners, owner, { ...theirs, tops: put(theirs.tops, run, ref) })
    }
    if (starter === undefined) {
      for (const above of over(ref))
        w.s.above = put(w.s.above, above, put(get(w.s.above, above) ?? empty<string>(), run, ref))
    }
    const line = starter === undefined ? [run] : [...starter.line, run]
    place(
      w,
      { ref, run, levels: [], data: NO_DATA, value, kept: empty(), starter: starter?.ref, line, owner, bound: empty() },
      root,
      -1,
      [],
      give,
    )
  })
  return get(w.s.running, ref)?.run
}

const NO_OWNER: Owner = Object.freeze({ tops: empty<string>(), owed: empty<true>(), drains: empty<true>() })

const compileSafe = (state: Def, ref: string): Node | string => {
  try {
    return compile(state, ref)
  } catch (error) {
    return `${ref} could not be read: ${textOf(error)}`
  }
}

/** What an input starts: a definition that `define` built, read here, given a table of fields. */
const startTop = (
  w: Working,
  ref: string,
  state: Def,
  give: Fields,
  owner: string | undefined,
  givenIsTable: boolean,
): void => {
  const problem =
    taken(w, ref, owner, true) ??
    (!defined(state)
      ? `${ref} was not built by define`
      : !givenIsTable
        ? `${ref} is given what is not its fields`
        : undefined)
  start(w, ref, problem ?? compileSafe(state, ref), give, undefined, owner)
}

/**
 * Stops one running state: leaves every state on its path, innermost first, and what it started with them. What
 * is given up is added to `gaveUp`.
 */
function* stopState(w: Working, r: Running, gaveUp: string[], order: Leaving = {}): Teardown {
  for (let depth = r.levels.length - 1; depth >= 0; depth--) yield leave(w, r.ref, depth, true, gaveUp, order)
  endKept(w, r.ref, current(w, r.ref).kept, 'the state it was kept under was left')
  w.s.running = drop(w.s.running, r.ref)
  if (get(w.s.under, r.run) !== undefined) {
    w.s.departing = put(w.s.departing, r.run, r.ref)
    w.s.departed = put(w.s.departed, r.ref, put(get(w.s.departed, r.ref) ?? empty<true>(), r.run, true))
  }
  if (r.starter === undefined) {
    for (const above of over(r.ref)) {
      const rest = drop(must(get(w.s.above, above)), r.run)
      w.s.above = rest.size === 0 ? drop(w.s.above, above) : put(w.s.above, above, rest)
    }
  }
  if (r.starter === undefined && r.owner !== undefined) {
    const theirs = must(get(w.s.owners, r.owner))
    const tops = drop(theirs.tops, r.run)
    w.s.owners =
      tops.size === 0 && theirs.owed.size === 0 && theirs.drains.size === 0
        ? drop(w.s.owners, r.owner)
        : put(w.s.owners, r.owner, { ...theirs, tops })
  }
  w.handled.push({ ref: r.ref, kind: 'stop', name: 'stop', outcome: 'ok' })
  w.changes.push({ ref: r.ref, fields: [], moved: true })
}

/**
 * A stop that covers `covered`, each stopped just now or before, has begun: it waits for each that is owed
 * something, and has finished where none is. It is said when the step next says what has finished.
 */
const stopping = (
  w: Working,
  ref: string | undefined,
  covered: readonly number[],
  gaveUp: string[],
  child: boolean,
  request?: number,
): void => {
  const owed = covered.filter((run) => get(w.s.under, run) !== undefined)
  let runs = empty<true>()
  for (const run of owed) runs = put(runs, run, true)
  const id = beginStop(w, { ref, owner: undefined, gaveUp, request, runs, child })
  for (const run of owed) w.s.waits = put(w.s.waits, run, put(get(w.s.waits, run) ?? empty<true>(), id, true))
  if (owed.length === 0) w.finished.push(id)
}

/** Stops a state its starter no longer asks for, while the starter goes on: a stop of its own, said when it ends. */
function* stopAlone(w: Working, r: Running, order: Leaving = {}): Teardown {
  const gaveUp: string[] = []
  yield stopState(w, r, gaveUp, order)
  stopping(w, r.ref, [r.run], gaveUp, true)
}

const stop = (w: Working, ref: string | undefined, request: number | undefined): void => {
  const named = ref === undefined ? undefined : get(w.s.running, ref)
  if (named !== undefined && named.starter !== undefined) {
    // What a state started is that state's to stop: it follows from its data
    defect(w, `${named.ref} was started by ${named.starter}, which alone stops it, so nothing was stopped`, {
      ref: named.ref,
    })
    return void w.out.push(stoppedOf(ref, [], request))
  }
  const stopped: Running[] = []
  if (ref === undefined) {
    // The states an input started, the last started first: what they started goes with them
    each(w.s.running, (r) => {
      if (r.starter === undefined) stopped.push(r)
    })
    stopped.sort((a, b) => b.run - a.run)
  } else if (named !== undefined) stopped.push(named)
  // What was stopped before this and is still owed something is waited for too: by a stop of everything, and by a stop
  // of an address where nothing runs now. One that does run there is all that a stop of its address is for.
  const departing = ref === undefined ? w.s.departing : named === undefined ? get(w.s.departed, ref) : undefined
  const covered = departing === undefined ? [] : ascending(departing)
  // A stop of nothing has finished, and leaves the configuration the one it was given
  if (stopped.length === 0 && covered.length === 0) return void w.out.push(stoppedOf(ref, [], request))
  const gaveUp: string[] = []
  for (const r of stopped) takeDown(stopState(w, r, gaveUp))
  for (const r of stopped) covered.push(r.run)
  stopping(w, ref, covered, gaveUp, false, request)
  join(w)
}

/**
 * Stops every state an owner's starts began, the last started first. Until all they launched has settled, a start
 * for that owner is refused. It costs by what that owner has, whatever else runs.
 */
const drainOwner = (w: Working, owner: string, request: number | undefined): void => {
  const gaveUp: string[] = []
  const tops = get(w.s.owners, owner)?.tops
  if (tops !== undefined) {
    for (const run of ascending(tops).reverse()) takeDown(stopState(w, current(w, must(get(tops, run))), gaveUp))
  }
  const theirs = get(w.s.owners, owner)
  if (theirs === undefined) return void w.out.push({ kind: 'drained', owner, gaveUp, ...tokenOf(request) })
  const id = beginStop(w, { ref: undefined, owner, gaveUp, request, runs: empty(), child: false })
  w.s.owners = put(w.s.owners, owner, { ...theirs, drains: put(theirs.drains, id, true) })
}

// ---- What a state declares follows from its data ----

/** A key as one part of an address: its `%` and its `/` written so that no two keys share a part. */
const part = (key: string): string => key.replaceAll('%', '%25').replaceAll('/', '%2F')

const childRef = (ref: string, name: string, key: string | undefined): string =>
  key === undefined ? `${ref}/${name}` : `${ref}/${name}/${part(key)}`

/** What a key is held under: the one a declaration with no `each` asks under is none. */
const keyOf = (key: string | undefined): string => (key === undefined ? '' : `/${key}`)

const setDecl = (w: Working, place: number, patch: Partial<Decl>): Decl => {
  const next = { ...must(get(w.s.decls, place)), ...patch }
  w.s.decls = put(w.s.decls, place, next)
  return next
}

const addTodo = (dirty: PMap<Todo>, place: number, key?: string): PMap<Todo> => {
  const so = get(dirty, place)
  if (so === true) return dirty
  return put(dirty, place, key === undefined ? true : put(so ?? empty<true>(), keyOf(key), true))
}

/** All of a declaration is to be brought to what it asks for, or what it has under one key. */
const todo = (w: Working, place: number, key?: string): void => {
  w.s.dirty = addTodo(w.s.dirty, place, key)
}

/**
 * Whether two values a declaration was given are the same: plain values by what they hold, any other by which it
 * is. Each pair of objects is compared once: a pair met again is taken to be the same, which is what it is unless
 * something else about the two says otherwise, so two values that hold themselves are compared to an end. What is
 * still to compare is kept on a list and not on the stack, so how deep a value goes is no limit on it. It costs by
 * the pairs it meets, which is the size of the values where neither holds itself.
 */
const same = (a: unknown, b: unknown): boolean => {
  const met = new Map<object, Set<object>>()
  const todo: [unknown, unknown][] = [[a, b]]
  for (let pair = todo.pop(); pair !== undefined; pair = todo.pop()) {
    const [one, other] = pair
    if (Object.is(one, other)) continue
    if (typeof one !== 'object' || typeof other !== 'object' || one === null || other === null) return false
    if (!plain(one) || !plain(other) || Array.isArray(one) !== Array.isArray(other)) return false
    let partners = met.get(one)
    if (partners?.has(other)) continue
    if (partners === undefined) met.set(one, (partners = new Set()))
    partners.add(other)
    const keys = Reflect.ownKeys(one)
    if (keys.length !== Reflect.ownKeys(other).length) return false
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(other, key)) return false
      todo.push([(one as Record<PropertyKey, unknown>)[key], (other as Record<PropertyKey, unknown>)[key]])
    }
  }
  return true
}

/** What a declaration's state declared it as, and where that state is. */
const declarationOf = (w: Working, d: Decl): { r: Running; level: Level; declaration: Declaration; where: string } => {
  const r = current(w, d.ref)
  const level = must(r.levels[d.depth])
  return { r, level, declaration: must(level.node.declared[d.index]), where: whereOf(d.ref, level.node) }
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
  { kind, declared }: Declaration,
  data: Data,
  key: string | undefined,
): Omit<Wanted, 'at'> | undefined => {
  const given = declared.args
  const none = noArgs(given)
  const args = none ? (kind === 'loads' ? undefined : DECLARED_NO_ARGS) : given(data, key)
  if (!none && (args === undefined || args === null || args === false)) return undefined
  return { key, args: captureArgs(w, args, 'its args', kind === 'starts') }
}

/** A declaration that could not be asked is a defect, and what it has live goes on. */
const unasked = (w: Working, d: Decl, { kind, name }: Declaration, where: string, error: unknown): void =>
  defect(
    w,
    `${where} ${kind} ${name}: it could not be asked what it wants, so it goes on as it was: ${textOf(error)}`,
    {
      ref: d.ref,
      inStep: true,
      ...(isRefused(error) ? {} : { error }),
    },
  )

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

/**
 * Asks a declaration what it wants, where it has not been asked for the values its fields now hold. One that
 * throws, or gives what cannot be asked for, is a defect: what it has live goes on, and it is not asked again
 * for the same values. It costs by the keys it is asked under, and nothing where its fields hold what they did.
 */
const evaluate = (w: Working, d: Decl, again = false, threw?: () => void): Decl => {
  const { r, declaration, where } = declarationOf(w, d)
  const values = declaration.from.map((field) => r.data[field])
  if (!again && d.values !== undefined && values.every((value, at) => Object.is(value, d.values?.[at])))
    return d.edits ? setDecl(w, d.place, { edits: undefined }) : d
  // All it has is looked at against what it now asks for
  todo(w, d.place)
  const { each } = declaration.declared
  try {
    const data = visible(r, d.depth)
    const keys = each === undefined ? [undefined] : keysOfEach(w, each(data))
    const asked: (string | undefined)[] = []
    let wanted = empty<Wanted>()
    const starts = declaration.kind === 'starts'
    const borrows = declaration.kind === 'loads' ? lentAt(r, d.depth) : undefined
    const causes =
      starts && (d.origin || d.edits) ? causesOf(w, d.origin, declaration.from, d.edits, d.values, values) : undefined
    const origin = causes?.size ? [...causes] : undefined
    keys.forEach((key: string | undefined) => {
      const item = askFor(w, declaration, data, key)
      if (item === undefined) return
      // Another child can trigger a fresh evaluation before this one
      // restarts. Equal arguments keep the cause of this key's request.
      const prior = starts ? get(d.wanted, keyOf(key)) : undefined
      const by = prior && (prior.origin || origin) && same(prior.args, item.args) ? prior.origin : origin
      wanted = put(wanted, keyOf(key), { ...item, at: asked.length, borrows, ...(by && { origin: by }) })
      asked.push(key)
    })
    const selection = { values, asked, wanted, begun: 0 }
    if (causes || d.removals) {
      let removals = d.removals
      // A later evaluation can restore this key or leave its removal
      // pending while changing a sibling. Only a new removal gets a cause.
      if (removals) for (const key of asked) removals = drop(removals, keyOf(key))
      if (origin)
        for (const key of d.asked) {
          const k = keyOf(key)
          if (!get(wanted, k) && get(d.keys, k) !== undefined)
            removals = put(removals ?? empty<readonly number[]>(), k, origin)
        }
      return setDecl(w, d.place, {
        ...selection,
        origin: undefined,
        edits: undefined,
        removals: removals?.size ? removals : undefined,
      })
    }
    return setDecl(w, d.place, selection)
  } catch (error) {
    unasked(w, d, declaration, where, error)
    threw?.()
    return setDecl(w, d.place, { values, edits: undefined })
  }
}

/** Asks a declaration again what it gives one key it asks for, and nothing of its other keys. */
const askAgain = (w: Working, d: Decl, key: string, threw: () => void): Decl => {
  const so = get(d.wanted, keyOf(key))
  if (so === undefined) return d
  const { r, declaration, where } = declarationOf(w, d)
  try {
    const item = askFor(w, declaration, visible(r, d.depth), key)
    const borrows = declaration.kind === 'loads' ? lentAt(r, d.depth) : undefined
    const wanted =
      item === undefined ? drop(d.wanted, keyOf(key)) : put(d.wanted, keyOf(key), { ...item, at: so.at, borrows })
    return setDecl(w, d.place, { wanted })
  } catch (error) {
    unasked(w, d, declaration, where, error)
    threw()
    return d
  }
}

/** What a declaration's delivery under `key` is heard as: one string for it, beside every other's. */
const heardAs = (d: Decl, key: string | undefined): string => `${d.place}/${keyOf(key)}`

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
  const { r, declaration, where } = declarationOf(w, d)
  const hearing = must(w.hearing)
  const own = hearing.id === heardAs(d, live.key)
  const changed = changedOf(declaration.from, must(get(w.begun.running, d.ref)), r)
  defect(w, circleSaid(`${where} ${declaration.kind} ${declaration.name}`, own ? undefined : hearing.said, changed), {
    ref: d.ref,
    inStep: true,
  })
  const now = must(get(w.s.decls, d.place))
  setDecl(w, d.place, { live: put(now.live, live.id, { ...live, held: args }) })
}

/** Begins one thing a declaration asks for: starts the state, follows the view, or launches the read. */
const begin = (w: Working, d: Decl, item: Wanted): void => {
  const { r, declaration } = declarationOf(w, d)
  const { key, args } = item
  const live = (id: number, ref: string | undefined): void => {
    const now = must(get(w.s.decls, d.place))
    const one: Live = {
      key,
      args,
      id,
      ref,
      held: args,
      because: w.hearing === undefined ? [] : [...w.hearing.because, w.hearing.id],
      borrows: item.borrows,
    }
    setDecl(w, d.place, { live: put(now.live, id, one), keys: put(now.keys, keyOf(key), id) })
  }
  if (declaration.kind === 'starts') {
    const ref = childRef(d.ref, declaration.name, key)
    // What a state starts was read with it, so a state that is started is not read again
    const root = taken(w, ref, r.owner) ?? must(declaration.child?.node)
    w.tracing = item.origin
    const run = start(w, ref, root, args as Fields, r, r.owner)
    // One that could not be started is not asked for again until what it is asked from changes
    if (run === undefined)
      return void setDecl(w, d.place, { wanted: drop(must(get(w.s.decls, d.place)).wanted, keyOf(key)) })
    return live(run, ref)
  }
  const id = nextId(w)
  if (declaration.kind === 'follows') {
    const { feature, view } = declaration.declared as Follows
    w.out.push({ kind: 'follow', follow: id, ref: d.ref, feature, view, args })
    w.s.follows = put(w.s.follows, id, d.place)
    return live(id, undefined)
  }
  const every = pollOf(declaration.declared as Loads)
  // One that waits before its first read is read when its timer expires, unless this step asks it again
  if (every?.after === true && !w.again?.has(againOf(d.place, key))) poll(w, d, key, every.ms)
  else
    queue(w, d.ref, d.depth, 'load', declaration.name, {
      id,
      key,
      input: undefined,
      given: args,
      borrows: item.borrows,
    })
  live(id, undefined)
}

/** Ends one thing a declaration has live: stops the state, stops following the view, or drops the read. */
const end = (w: Working, d: Decl, live: Live): void => {
  const { level, declaration } = declarationOf(w, d)
  if (declaration.kind === 'starts') {
    const replacement = get(d.wanted, keyOf(live.key))
    w.tracing = replacement ? replacement.origin : d.removals && get(d.removals, keyOf(live.key))
    takeDown(stopAlone(w, current(w, must(live.ref))))
  } else if (declaration.kind === 'follows') {
    unfollow(w, live.id)
    w.s.follows = drop(w.s.follows, live.id)
  } else {
    // A read that settled already is only forgotten
    if (get(w.s.work, live.id)?.flying === true) takeBack(w, live.id)
    // What waits for its timer or for a slot is owed nothing
    const timer = get(must(get(w.s.decls, d.place)).polls, keyOf(live.key))
    if (timer !== undefined) {
      untimer(w, timer)
      w.s.timers = drop(w.s.timers, timer)
      const r = current(w, d.ref)
      const at = must(r.levels[d.depth])
      setRunning(w, { ...r, levels: withLevel(r.levels, d.depth, { ...at, timers: drop(at.timers, timer) }) })
      setDecl(w, d.place, { polls: drop(must(get(w.s.decls, d.place)).polls, keyOf(live.key)) })
    }
    const slot = get(must(current(w, d.ref).levels[d.depth]).slots, declaration.name)
    const waiting = waits(slot, keyOf(live.key), live.id)
    if (waiting !== undefined) unwait(w, d.ref, d.depth, declaration.name, [waiting])
  }
  const now = must(get(w.s.decls, d.place))
  const key = keyOf(live.key)
  const removals = now.removals && drop(now.removals, key)
  setDecl(w, d.place, {
    live: drop(now.live, live.id),
    keys: drop(now.keys, key),
    begun: 0,
    ...(now.removals && { removals: removals?.size ? removals : undefined }),
  })
  if (declaration.kind === 'loads') fill(w, d.ref, d.depth, level.entry, 'load', declaration.name)
}

/** Whether a read a declaration has live waits for a slot, and so has not begun to run. */
const waitsForSlot = (w: Working, d: Decl, live: Live): boolean => {
  const { level, declaration } = declarationOf(w, d)
  return waits(get(level.slots, declaration.name), keyOf(live.key), live.id) !== undefined
}

/** The keys named, as a list. */
const listed = (keys: PMap<true>): string[] => {
  const list: string[] = []
  each(keys, (_so, key) => list.push(key as string))
  return list
}

const hasUnbegun = (d: Decl): boolean =>
  d.asked.some((k) => {
    const key = keyOf(k)
    return get(d.wanted, key) !== undefined && get(d.keys, key) === undefined
  })

/**
 * Brings what is live to what the data asks for, one kind of change at a time, and says whether it made any.
 * `begin` starts what is asked for and not there. `again` ends what is asked for with other args, or was told to
 * reload, for `begin` to start anew. `end` ends what is no longer asked for. Each is done only when the one
 * before it has nothing left and the step has nothing queued, so a key a later handler restores was never ended.
 *
 * Only the declarations that may not be as their data asks are looked at, in the order they came to be, and of
 * each only what is under the keys that may differ, where it is known which.
 */
const reconcile = (w: Working, phase: 'begin' | 'again' | 'end'): boolean => {
  let did = false
  if (phase === 'begin') w.deferredDirty = undefined
  if (phase === 'again') {
    // Each read is asked again once for what was asked of it, however many handlers asked
    const asked = new Map<number, Set<string>>()
    for (const { place, key } of w.reloads.splice(0)) {
      const found = get(w.s.decls, place)
      if (found === undefined) continue
      const once = keyOf(key)
      let so = asked.get(place)
      if (so?.has(once) || so?.has('')) continue
      if (so === undefined) asked.set(place, (so = new Set()))
      so.add(once)
      let went = true
      const threw = (): void => void (went = false)
      const d = key === undefined ? evaluate(w, found, true, threw) : askAgain(w, found, key, threw)
      // One that could not be asked goes on as it was, which is not launched again
      if (!went) continue
      let endedAny = false
      for (const id of key === undefined ? ascending(d.live) : [get(d.keys, keyOf(key))]) {
        // What this step launched, and what waits for a slot, has not begun to run, so it reads what a reload would
        if (id === undefined || id > w.since) continue
        const live = must(get(d.live, id))
        if (waitsForSlot(w, d, live)) continue
        ;(w.again ??= new Set()).add(againOf(place, live.key))
        end(w, d, live)
        endedAny = true
        did = true
      }
      if (key !== undefined) todo(w, place, key)
      if (!endedAny) {
        if (key !== undefined) {
          const k = keyOf(key)
          if (get(d.wanted, k) !== undefined && get(d.keys, k) === undefined)
            w.deferredDirty = addTodo(w.deferredDirty ?? empty(), place, key)
        } else if (hasUnbegun(d)) {
          w.deferredDirty = addTodo(w.deferredDirty ?? empty(), place)
        }
      }
    }
  }
  // By place, since beginning a state adds what it declares after all there is, and it is asked in this same pass
  let last = 0
  for (;;) {
    const due = ascending(w.s.dirty).filter((place) => place > last)
    if (due.length === 0) return did
    for (const place of due) {
      last = place
      const at = get(w.s.decls, place)
      if (at === undefined) continue
      const d = evaluate(w, at)
      const which = must(get(w.s.dirty, place))
      if (phase === 'begin') {
        const starts = must(must(current(w, d.ref).levels[d.depth]).node.declared[d.index]).kind === 'starts'
        // All of it from where beginning last came to, or the keys named in the order they are asked for. Each is
        // looked up as it is come to, so a step that halts has cost by what it got to and not by what is left
        const named =
          which === true
            ? undefined
            : listed(which)
                .map((key) => get(d.wanted, key))
                .sort((a, b) => (a?.at ?? 0) - (b?.at ?? 0))
        const length = named === undefined ? d.asked.length : named.length
        for (let at = named === undefined ? d.begun : 0; at < length; at++) {
          const item = named === undefined ? get(d.wanted, keyOf(d.asked[at])) : named[at]
          if (item === undefined || get(must(get(w.s.decls, place)).keys, keyOf(item.key)) !== undefined) continue
          if (starts && w.count >= w.s.limits.budget) {
            if (named === undefined) setDecl(w, place, { begun: at })
            halt(w)
            return true
          }
          begin(w, d, item)
          did = true
        }
        continue
      }
      const ids =
        which === true
          ? ascending(d.live)
          : listed(which)
              .map((key) => get(d.keys, key))
              .filter((id) => id !== undefined)
              .sort((a, b) => a - b)
      for (const id of ids) {
        const live = must(get(d.live, id))
        const want = get(d.wanted, keyOf(live.key))
        if (phase === 'again') {
          if (want === undefined) continue
          let unchanged = false
          try {
            unchanged = same(want.args, live.held)
          } catch (error) {
            const { declaration, where } = declarationOf(w, d)
            defect(
              w,
              `${where}: comparing what ${declaration.kind} ${declaration.name} asks for threw: ${textOf(error)}`,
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
        if (phase === 'again') {
          ;(w.again ??= new Set()).add(againOf(place, live.key))
        }
        end(w, d, live)
        did = true
      }
    }
  }
}

/**
 * Runs the handler of something a declaration has live, and hears it for the rest of the step: nothing the step
 * does may ask it again, nor what led to it being asked (`circling`).
 */
const deliver = (
  w: Working,
  place: number,
  id: number,
  kind: 'updated' | 'done' | 'progress',
  since: number | undefined,
  call: (scope: KeyedScope) => Next | void,
): void => {
  const d = must(get(w.s.decls, place))
  const live = must(get(d.live, id))
  const { key } = live
  const { declaration, where } = declarationOf(w, d)
  const { name } = declaration
  w.hearing = { id: heardAs(d, key), said: `${where} ${declaration.kind} ${name}`, because: live.because }
  const record = { ref: d.ref, kind, name, ...(since === undefined ? {} : { since }) } as const
  handle(
    w,
    record,
    () =>
      apply(
        w,
        d.ref,
        within(w, d.ref, d.depth, (scope) => call({ ...scope, key })),
      ),
    (error) => reportFailure(w, record, error),
  )
}

/** The rows of a view a state follows. Rows for a follow that has ended are too late. */
const view = (w: Working, follow: number, rows: unknown): void => {
  if (w.refusing) return
  const place = get(w.s.follows, follow)
  if (place === undefined) return
  const { updated } = declarationOf(w, must(get(w.s.decls, place))).declaration.declared as Follows
  deliver(w, place, follow, 'updated', undefined, (scope) => forStep(updated)(rows, scope))
}

/** The work that made an ask, for as long as somebody has a use for it and it runs still. */
const askerOf = (w: Working, by: number): WorkEntry | undefined => {
  const work = get(w.s.work, by)
  return work?.flying && !work.landed && !work.unwanted ? work : undefined
}

/** An ask arrives. One made by work nests under the asks that work answers, and is refused past the limit on depth. */
const ask = (w: Working, input: Input & { kind: 'ask' }): void => {
  let chain: Chain | undefined
  if (input.by !== undefined) {
    // Work is named by a number: anything else names none, and the ask ends as one made by work that has ended
    const by = typeof input.by === 'number' ? askerOf(w, input.by) : undefined
    if (by === undefined) return answer(w, input.from, workEnded(input.name))
    chain = by.chain
    const depth = chain === undefined ? 0 : chain.depth
    if (depth >= w.s.limits.asks) {
      // Only here is the chain read through, the outermost ask first
      const names: string[] = []
      for (let link = chain; link !== undefined; link = link.above) names.push(link.target)
      names.reverse()
      const target = `${input.to} ${input.name}`
      const first = names.indexOf(target)
      const message =
        first === -1
          ? `Ask depth exceeded (${depth}): ${[...names, target].join(' -> ')}`
          : `Ask cycle (depth ${depth}): ${[...names.slice(first), target].join(' -> ')}`
      defect(w, message, { ref: by.ref })
      return answer(w, input.from, failure('failed', message))
    }
  }
  w.back.push({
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

const KEYS = Object.freeze([
  'limits',
  'now',
  'ids',
  'order',
  'steps',
  'spent',
  'busy',
  'running',
  'work',
  'holds',
  'generations',
  'timers',
  'askers',
  'askedBy',
  'under',
  'waits',
  'departing',
  'departed',
  'stopping',
  'tokens',
  'owners',
  'above',
  'decls',
  'follows',
  'dirty',
  'reloads',
] as const satisfies readonly (keyof Cfg)[])

/** What a configuration holds that names nothing a step gives or takes: a step that moved only these moved nothing. */
const UNSEEN: ReadonlySet<string> = new Set(['order', 'dirty'])

/** How much of one name is in flight, as a list of it would count: how many, or the keys it is for. */
const heldOf = (shown: Pending | Armed | undefined): number | Readonly<Record<string, true>> =>
  shown === undefined || shown === false ? 0 : shown === true ? 1 : shown

/** Whether two readers are shown the same in flight under one name. What does not run has nothing in flight. */
const sameHeld = (a: Pending | Armed | undefined, b: Pending | Armed | undefined): boolean => {
  const one = heldOf(a)
  const other = heldOf(b)
  if (typeof one === 'number' && typeof other === 'number') return one === other
  if (typeof one === 'number') return one === 0 && Object.keys(other).length === 0
  if (typeof other === 'number') return other === 0 && Object.keys(one).length === 0
  // The keys are shown in the order they were called, asked or set, so the same keys in another order show other
  const keys = Object.keys(one)
  const others = Object.keys(other)
  return keys.length === others.length && keys.every((key, at) => key === others[at])
}

/** The oldest of the ids under one key of a slot. */
const firstOf = (ids: PMap<number>): number => {
  let first = Number.POSITIVE_INFINITY
  each(ids, (_seq, id) => (first = Math.min(first, id as number)))
  return first
}

/** What a reader is shown of one name of a running state, read from the level of the state that declares it. */
const shownOf = (r: Running, under: string, name: string, sort: Sort): Captured<Pending> => {
  const leaf = leafOf(r)
  const depth = under === 'a' ? leaf.arms[name]?.depth : (leaf.calls[name]?.depth ?? leaf.loads[name]?.depth)
  const level = depth === undefined ? undefined : must(r.levels[depth])
  const slot = level === undefined || under === 'a' ? undefined : get(level.slots, name)
  // Only a call is `many`, and it is for no key
  if (sort === 'many') return slot === undefined ? 0 : (get(slot.keys, keyOf(undefined))?.size ?? 0)
  const keys: PMap<unknown> | undefined =
    level === undefined ? undefined : under === 'a' ? get(level.armed, name) : slot?.keys
  if (keys === undefined || keys.size === 0) return sort === 'single' ? false : freezeOwned(reader, Object.create(null))
  // Loads beside each other that share a name may be one in one state and for each key in another, so what is in
  // flight, which is the active state's, says which it is shown as: one is for no key. What is not is shown as the
  // first state to declare it says
  if (under === 'a' ? sort === 'single' : get(keys, keyOf(undefined)) !== undefined) return true
  // In the order they were called, asked or set: by the id of each, which is given as it is
  const order: [id: number, at: string][] = []
  each(keys, (held, at) => order.push([typeof held === 'number' ? held : firstOf(held as PMap<number>), at as string]))
  const shown: Record<string, true> = Object.create(null)
  for (const [, at] of order.sort((a, b) => a[0] - b[0])) shown[at.slice(1)] = true
  return freezeOwned(reader, shown)
}

/** What a reader is given of a state whose calls, loads or timers under `names` may show other than its value has them. */
const shown = (r: Running, names: ReadonlySet<string>): OwnedValue => {
  const flight = must(must(r.levels[0]).node.flight)
  let pending: Record<string, Captured<Pending>> | undefined
  let armed: Record<string, Captured<Armed>> | undefined
  for (const named of names) {
    const under = named.slice(0, 1)
    const name = named.slice(1)
    const sort = (under === 'p' ? flight.pending : flight.armed)[name]
    if (sort === undefined) continue
    const now = shownOf(r, under, name, sort)
    if (sameHeld((under === 'p' ? r.value.pending : r.value.armed)[name], now)) continue
    if (under === 'p') (pending ??= Object.assign(Object.create(null), r.value.pending))[name] = now
    else (armed ??= Object.assign(Object.create(null), r.value.armed))[name] = now
  }
  if (pending === undefined && armed === undefined) return r.value
  return freezeOwned(reader, {
    at: r.value.at,
    data: r.value.data,
    pending: pending === undefined ? r.value.pending : freezeOwned(reader, pending),
    armed: armed === undefined ? r.value.armed : freezeOwned(reader, armed),
  })
}

/** What a reader is given of a state in the middle of a step: what has been set or taken back so far shows, as its data does. */
const valueNow = (w: Working, r: Running): Value => {
  const names = w.flight?.get(r.ref)
  return names === undefined ? r.value : shown(r, names)
}

type FlightChanges = ReadonlyMap<string, { readonly pending: boolean; readonly armed: boolean }>
const NO_FLIGHT_CHANGES: FlightChanges = new Map()

/**
 * Makes anew what a reader is given of each state whose calls, loads or timers may show other than they did, and
 * says which show other than before the step, and in which of `pending` and `armed`. It costs by the names that
 * may, and the keys each is for.
 */
const refresh = (w: Working, before: Cfg): FlightChanges => {
  if (!w.flight) return NO_FLIGHT_CHANGES
  const flown = new Map<string, { readonly pending: boolean; readonly armed: boolean }>()
  for (const [ref, names] of w.flight) {
    const r = get(w.s.running, ref)
    let value = r?.value
    if (r !== undefined) {
      value = shown(r, names)
      if (value !== r.value) setRunning(w, { ...r, value })
    }
    const was = get(before.running, ref)?.value
    let pending = false
    let armed = false
    for (const named of names) {
      const name = named.slice(1)
      if (named.startsWith('p')) pending ||= !sameHeld(was?.pending[name], value?.pending[name])
      else armed ||= !sameHeld(was?.armed[name], value?.armed[name])
    }
    if (pending || armed) flown.set(ref, { pending, armed })
  }
  return flown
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
  const flown = refresh(w, open(before))
  if (w.handled.length === 0) {
    const was = open(before)
    // `order` only names places, and what is `dirty` only says where to look, so an input that moved nothing else
    // gives back the configuration it was given
    const same = KEYS.every((key) => UNSEEN.has(key) || w.s[key] === was[key])
    const config = same ? before : close(Object.freeze(w.s))
    // What is in flight changed with no handler run: readers are shown it, and no step is logged
    if (flown.size === 0) return { config, outputs: w.out }
    return { config, outputs: [{ kind: 'publish', changed: [...flown.keys()].sort() }, ...w.out] }
  }
  const changed: Record<string, Changed> = Object.create(null)
  for (const { ref, fields, moved } of w.changes) {
    const so = changed[ref]
    changed[ref] = {
      fields: !so && !moved && fields.length <= 1 ? fields : [...new Set([...(so?.fields ?? []), ...fields])].sort(),
      moved: moved || (so?.moved ?? false),
      at: get(w.s.running, ref)?.value.at,
      pending: flown.get(ref)?.pending ?? false,
      armed: flown.get(ref)?.armed ?? false,
    }
  }
  // Then the states whose calls, loads or timers alone changed, by address
  if (flown.size)
    for (const ref of [...flown.keys()].sort()) {
      const { pending, armed } = must(flown.get(ref))
      changed[ref] ??= { fields: [], moved: false, at: get(w.s.running, ref)?.value.at, pending, armed }
    }
  const refs = Object.keys(changed)

  const outputs: Output[] = refs.length === 0 ? [...w.out] : [{ kind: 'publish', changed: refs }, ...w.out]
  const left: Record<string, number> = Object.create(null)
  const sent: Sent[] = []
  for (const output of outputs) {
    left[output.kind] = (left[output.kind] ?? 0) + 1
    if (output.kind === 'send') sent.push({ kind: 'send', to: output.peer, name: must(w.sendNames?.get(output)) })
    else if (output.kind === 'answer')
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
  w.s.steps = w.number
  w.s.now = w.now
  return { config: close(Object.freeze(w.s)), outputs }
}

const DEFAULTS: Limits = Object.freeze({ budget: 1000, keep: 64, steps: Number.POSITIVE_INFINITY, asks: 64 })
const LEAST = Object.freeze({ budget: 1, keep: 0, steps: 0, asks: 1 } as const satisfies Limits)
const LIMITS = Object.freeze(Object.keys(LEAST) as (keyof Limits)[])

/** The limits a configuration is made with, or a throw for one that is no count. */
const limitsOf = (setup: Setup): Limits => {
  const limits = { ...DEFAULTS, ...setup.limits }
  for (const name of LIMITS) {
    const limit: unknown = limits[name]
    const count = typeof limit === 'number' && (Number.isInteger(limit) || limit === Number.POSITIVE_INFINITY)
    if (!count || limit < LEAST[name])
      throw new TypeError(`the limit ${name} is ${String(limit)}, and is a whole number of at least ${LEAST[name]}`)
  }
  return Object.freeze(limits)
}

const create = (setup: Setup = {}): Config =>
  close(
    Object.freeze({
      limits: limitsOf(setup),
      now: Number.NEGATIVE_INFINITY,
      ids: 0,
      order: 0,
      steps: 0,
      spent: false,
      busy: 0,
      running: empty<Running>(),
      work: empty<WorkEntry>(),
      holds: empty<HoldEntry>(),
      generations: empty<number>(),
      affected: empty<true | PMap<readonly number[]>>(),
      timers: empty<TimerEntry>(),
      askers: empty<Asker>(),
      askedBy: empty<Asker>(),
      under: empty<PMap<true>>(),
      waits: empty<PMap<true>>(),
      departing: empty<string>(),
      departed: empty<PMap<true>>(),
      stopping: empty<Stopping>(),
      tokens: empty<PMap<true>>(),
      owners: empty<Owner>(),
      above: empty<PMap<string>>(),
      decls: empty<Decl>(),
      follows: empty<number>(),
      dirty: empty<Todo>(),
      reloads: Object.freeze([]),
    }),
  )

// An invalid envelope can still contain a getter on its diagnostic string conversion.
const describe = (value: unknown): string => {
  if (typeof value === 'object' && value !== null) return 'an object'
  return typeof value === 'function' ? 'a function' : String(value)
}
const text = (value: unknown): boolean => typeof value === 'string'
const count = (value: unknown): boolean => typeof value === 'number'
/** One that is no number is not equal to itself, and nothing asked with it could be found again. */
const token = (value: unknown): boolean => value === undefined || (count(value) && !Number.isNaN(value))

/** What each kind of input must say for a step to be taken on it. What it carries is looked at where it is used. */
const SAYS: Readonly<Record<string, Readonly<Record<string, (value: unknown) => boolean>>>> = Object.freeze({
  start: { ref: text, owner: (value: unknown) => value === undefined || text(value) },
  stop: { ref: (value: unknown) => value === undefined || text(value), request: token },
  drain: { owner: text, request: token },
  view: { follow: count },
  event: { to: text },
  ask: { to: text, name: text, from: text, root: (value: unknown) => value === undefined || value === true },
  progress: { work: count, updates: Array.isArray },
  'asker-gone': { from: text },
  landed: { work: count },
  settled: { work: count },
  expired: { timer: count },
  acquired: {
    hold: count,
    retire: (value) => value === undefined || value === true,
    skipped: (value) => value === undefined || value === true,
  },
  updated: {
    hold: count,
    operation: count,
    retire: (value) => value === undefined || value === true,
    skipped: (value) => value === undefined || value === true,
  },
  reported: {
    hold: count,
    operation: (value) => value === undefined || count(value),
    via: (value) => value === undefined || Array.isArray(value),
  },
  released: { hold: count, unconfirmed: (value) => value === undefined || value === true },
  abandoned: { id: count, operation: (value) => value === undefined || count(value), why: text },
})

const ENVELOPE_RULES = new Map(Object.entries(SAYS).map(([kind, fields]) => [kind, Object.entries(fields)]))
const checkEnvelope = (fields: Readonly<Record<string, unknown>>): string | undefined => {
  const kind = fields['kind']
  const says = typeof kind === 'string' ? ENVELOPE_RULES.get(kind) : undefined
  if (says === undefined) return `its kind is ${describe(kind)}, which is no kind of input`
  for (const [field, right] of says) {
    if (!right(fields[field])) return `it is a ${String(kind)} whose ${field} is ${describe(fields[field])}`
  }
  return undefined
}

/**
 * How something ended, as an outcome made here from what the input said, each field read once. What cannot be
 * read is `wrong`. Work that ended in what cannot be read failed. An acquire or a release gives nothing but
 * whether it went well, so one that does not say it failed is taken to have gone well: that reading leaks
 * nothing, since what may be held is then released.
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

/** An input as the fields it held when it arrived, with how what it brings back ended, and what was wrong with that. */
const arrived = (history: History, input: Input, handed?: boolean): { input: Input; wrong?: string } | string => {
  // The host already checked all descriptors and made this private envelope. For an event
  // only its destination is required. Still check the payload below, including refusals.
  if (
    handed &&
    Object.hasOwn(input, 'kind') &&
    input.kind === 'event' &&
    Object.hasOwn(input, 'to') &&
    typeof input.to === 'string' &&
    Object.hasOwn(input, 'event')
  ) {
    const fields = {
      kind: 'event' as const,
      to: input.to,
      at: input.at,
      event: input.event,
      origin: Object.hasOwn(input, 'origin') ? input.origin : undefined,
      run: Object.hasOwn(input, 'run') ? input.run : undefined,
    }
    return { input: fields as Input }
  }
  const fields = enveloped(input)
  if (typeof fields === 'string') return fields
  const { kind } = fields
  if (kind !== 'settled' && kind !== 'acquired' && kind !== 'updated' && kind !== 'released') return { input: fields }
  const { outcome, wrong } = ended(history, input, kind, fields.outcome)
  return { input: Object.assign(fields, { outcome }), ...(wrong === undefined ? {} : { wrong }) }
}

/**
 * The fields an input held when it arrived: each is read once, here, and no getter is called to read it. What is no
 * input is not taken, and what is wrong with it is given instead: one that is not a plain object, one that reads a
 * field through a getter, one of no kind, and one that does not say what its kind must.
 */
const enveloped = (input: Untimed): Input | string => {
  if (!table(input)) return 'it is not a plain object'
  // Collect the common event envelope directly in the shape the host supplies.
  // Only other fields need a dictionary. Inspect every descriptor before accepting
  // the event, even if all six fields have already appeared.
  const event: Record<string, unknown> = {
    kind: undefined,
    to: undefined,
    at: undefined,
    event: undefined,
    origin: undefined,
    run: undefined,
  } satisfies Record<keyof Extract<Input, { kind: 'event' }>, unknown>
  let extra: Record<string, unknown> | undefined
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string') continue
    const held = Object.getOwnPropertyDescriptor(input, key)
    if (!held?.enumerable) continue
    if (!('value' in held)) return `it reads ${key} through a getter, so it is not one input`
    if (Object.hasOwn(event, key)) event[key] = held.value
    else (extra ??= Object.create(null))[key] = held.value
  }
  if (event['kind'] === 'event' && typeof event['to'] === 'string') return event as unknown as Input
  const fields: Record<string, unknown> = Object.assign(extra ?? Object.create(null), event)
  const issue = checkEnvelope(fields)
  return issue === undefined ? (fields as unknown as Input) : (envelopeFailure(input) ?? issue)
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
    read = arrived(history, given, handed)
  } catch (error) {
    // Looking at what was handed over threw, which no value does
    read = `it could not be read: ${textOf(error)}`
  }
  const input = typeof read === 'string' ? ({ at: cfg.now, kind: 'stop' } satisfies Input) : read.input
  const w: Working = {
    history,
    s: { ...cfg },
    input,
    unit,
    // Time does not go back, and an `at` that is no time, no number or none that ends, gives none
    now: Number.isFinite(input.at) && input.at > cfg.now ? input.at : cfg.now,
    number: cfg.steps + 1,
    refusing: cfg.steps >= cfg.limits.steps,
    out: [],
    began: new Set(),
    seen: 0,
    withdrawn: [],
    back: [],
    head: 0,
    front: [],
    handled: [],
    changes: [],
    count: 0,
    halted: false,
    moved: false,
    setupMoves: 0,
    setupMoving: undefined,
    reloads: [...cfg.reloads],
    deferredDirty: undefined,
    since: cfg.ids,
    begun: cfg,
    finished: [],
    calling: [],
    bindings: [],
    doing: undefined,
    places: [],
    hearing: undefined,
  }
  if (typeof read === 'string') {
    defect(w, `an input was not taken: ${read}`)
    return finish(w, config)
  }
  if (read.wrong !== undefined) defect(w, `an input did not say how something ended: ${read.wrong}`)

  if (w.refusing && (input.kind === 'start' || input.kind === 'event' || input.kind === 'ask')) {
    if (!cfg.spent) {
      defect(w, `the system has taken the ${cfg.limits.steps} steps it is allowed, and takes only a stop now`)
      w.s.spent = true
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
      else {
        const arrived: { event: AnyEvent } = input
        arrived.event = history.input(given, input.event, 'event')
      }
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
      startTop(
        w,
        input.ref,
        input.state,
        input.given === undefined ? {} : (input.given as Fields),
        input.owner,
        givenIsTable,
      )
      break
    case 'stop':
      stop(w, input.ref, input.request)
      break
    case 'drain':
      drainOwner(w, input.owner, input.request)
      break
    case 'view':
      view(w, input.follow, input.rows)
      break
    case 'event':
      w.back.push({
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
      gone(w, get(w.s.askers, input.from))
      break
    case 'landed': {
      const work = get(w.s.work, input.work)
      if (!work?.flying || work.landed) break
      w.s.work = put(w.s.work, input.work, { ...work, landed: true })
      gone(w, get(w.s.askedBy, input.work), workEnded)
      break
    }
    case 'settled':
      settled(w, input.work, input.outcome)
      break
    case 'expired':
      expired(w, input.timer)
      break
    case 'acquired':
      acquired(
        w,
        input.hold,
        input.outcome.ok ? undefined : input.outcome.failure,
        input.retire,
        input.skipped,
        read.wrong !== undefined,
      )
      break
    case 'updated':
      updated(
        w,
        input.hold,
        input.operation,
        input.outcome.ok ? undefined : input.outcome.failure,
        !!input.retire || read.wrong !== undefined,
        !!input.skipped,
      )
      break
    case 'abandoned':
      abandoned(w, input)
      break
    case 'reported':
      reported(w, input, must(eventType))
      break
    case 'released':
      released(
        w,
        input.hold,
        input.outcome.ok ? undefined : input.outcome.failure,
        input.unconfirmed || read.wrong !== undefined,
      )
      break
  }
  // What was said is handled, then what the data now asks for is begun, until both are quiet. Only then is what
  // it no longer asks for ended, so that nothing a later handler of this step restores is ended and begun again.
  for (;;) {
    drain(w)
    // What follows from data is begun and ended by a step. An input that took none begins nothing, what a halted
    // step left owed included: that waits for the next step.
    if (w.halted || w.refusing || w.handled.length === 0) break
    // No declaration needs to be checked, and no handler asked for another read.
    if (!w.s.dirty.size && !w.reloads.length) break
    if (reconcile(w, 'begin') || reconcile(w, 'again') || reconcile(w, 'end')) continue
    // Every declaration that was looked at is as its data asks, unless a reload in `again` left an unbegun key
    w.s.dirty = w.deferredDirty ?? empty()
    break
  }
  // What a halted step did not get to reload is kept for the step after it
  const kept = w.s.reloads
  if (w.reloads.length !== kept.length || w.reloads.some((reload, at) => reload !== kept[at]))
    w.s.reloads = Object.freeze([...w.reloads])
  if (w.s.affected.size) reconcileHolds(w)
  number(w)
  join(w)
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
  each(open(config).running, (r) => {
    all[r.ref] = r.value
  })
  return freezeOwned(reader, all)
}

/**
 * How much a value keeps: each entry of each map, and each field of each plain object and each place of each list
 * it reaches, once. A map counts its entries and not the nodes it keeps them in, which depend on how keys hash.
 */
const sizeOf = (config: Config): number => {
  const pending: unknown[] = [config]
  const seen = new Set<object>()
  let size = 0
  while (pending.length > 0) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object' || seen.has(value) || defined(value) || isCompiledDef(value))
      continue
    seen.add(value)
    try {
      if (isMap(value)) {
        each(value, (entry) => {
          size++
          pending.push(entry)
        })
        continue
      }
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

/** The work or the generation that is owed under a number. */
const owedIn = (cfg: Cfg, id: number): WorkEntry | HoldEntry | undefined => {
  const hold = generationIn(cfg, id)
  return get(cfg.work, id) ?? (hold?.status === 'vacant' ? undefined : hold)
}

/** What it waits for is found from the runs it stopped, or from its owner's, and nothing else is looked at. */
const awaited = (config: Config, request: number | Covers): readonly number[] => {
  const { tokens, stopping, under, owners, running, departing, departed } = open(config)
  const met = new Set<number>()
  const debts: number[] = []
  const todo: number[] = []
  // A state is reached by its own run and by that of the state that started it, and is looked under once
  const reach = (_: true, id: number | string): void => {
    if (met.has(id as number)) return
    met.add(id as number)
    todo.push(id as number)
  }
  /** By its own run alone, and only where something is owed under it. */
  const reachRun = ({ run, starter }: Running): void => {
    if (starter === undefined && get(under, run) !== undefined) reach(true, run)
  }
  if (typeof request === 'number') {
    each(get(tokens, request) ?? empty<true>(), (_, at) => {
      const { owner, runs } = must(get(stopping, at))
      each(owner === undefined ? runs : must(get(owners, owner)).owed, reach)
    })
  } else if ('owner' in request) each(get(owners, request.owner)?.owed ?? empty<true>(), reach)
  else if (request.ref === undefined) {
    each(running, reachRun)
    each(departing, (_, run) => reach(true, run))
  } else {
    // As `stop` has it: one that runs there is all that a stop of its address is for, and its starter's alone to stop
    const named = get(running, request.ref)
    if (named !== undefined) reachRun(named)
    else each(get(departed, request.ref) ?? empty<true>(), reach)
  }
  for (let id = todo.pop(); id !== undefined; id = todo.pop()) {
    const beneath = get(under, id)
    if (beneath === undefined) debts.push(id)
    else each(beneath, reach)
  }
  return debts.sort((a, b) => a - b)
}

/** The kernel. */
/** The state an input is for. What comes back from outside is looked up by its number, as the step would. */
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
    case 'settled':
      return get(cfg.work, input.work)?.ref
    case 'expired':
      return get(cfg.timers, input.timer)?.ref
    case 'view': {
      const place = get(cfg.follows, input.follow)
      return place === undefined ? undefined : must(get(cfg.decls, place)).ref
    }
    case 'acquired':
    case 'updated':
    case 'reported':
    case 'released': {
      // One that failed to be acquired is kept for what its state asks next, and nothing comes back from it
      const hold = generationIn(cfg, input.hold)
      return hold?.status === 'vacant' ? undefined : hold?.ref
    }
    case 'abandoned':
      return owedIn(cfg, input.id)?.ref
    default:
      return undefined
  }
}

export const core: Kernel = {
  gate,
  create,
  ...stepping(reader, isolateStep(advance), create, checkEnvelope),
  read: (config, ref) => get(open(config).running, ref)?.value,
  run: (config, ref) => get(open(config).running, ref)?.run,
  stateOf,
  owed: (config, id) => {
    const debt = owedIn(open(config), id)
    if (debt === undefined) return undefined
    const { ref, where, owner } = debt
    return Object.freeze(
      'hold' in debt
        ? { ref, where, owner, what: holdOf(debt), ending: ending(debt), queued: queued(debt) }
        : { ref, where, owner, what: workOf(debt), ending: ending(debt), queued: false },
    )
  },
  awaited,
  binding: (borrows, name): HoldBinding | undefined => {
    const { names, bound } = borrows as unknown as Lent
    return name in names ? get(bound, name) : undefined
  },
  snapshot,
  idle: (config) => open(config).busy === 0,
  size: sizeOf,
}
