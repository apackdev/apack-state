// The reference: the contract as the simplest program that meets it. It is written to be read and to be right, not
// to be fast: every lookup is a scan, and every change copies what it changes. The kernel is held to it.
//
// A configuration is a value that is never written to. A step works on a copy of its bindings, and a handler that
// fails is undone by putting back the configuration it began with and cutting off what it added to the step's
// outputs and queue.
import { gate } from './gate.ts'
import {
  type AnswerScope,
  type AnyEvent,
  type Arm,
  type Armed,
  type Call,
  type Changed,
  type Config,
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
  type Hold,
  type Input,
  isAnswered,
  isForwarded,
  isPrepared,
  isRefusal,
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
  readonly ref: string
  /** Which run of the address this is. */
  readonly run: number
  readonly def: Def
  readonly path: readonly string[]
  readonly entered: readonly number[]
  readonly data: Data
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
  /** Whether it was told to stop. It is told once, whatever gives it up and however often. */
  readonly aborted: boolean
  /** An answer's asker, until it leaves. */
  readonly from: string | undefined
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

interface HoldEntry {
  readonly id: number
  readonly run: number
  readonly ref: string
  readonly entry: number
  readonly where: string
  readonly name: string
  /** `leaving`: its state was left while it was being acquired, so it is released when that ends. */
  readonly status: 'acquiring' | 'held' | 'leaving' | 'releasing'
  readonly release: Hold['release']
  readonly line: readonly number[]
  readonly owner: string | undefined
}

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
  /** Whether it is a state its starter stopped, which no input asked for. */
  readonly child?: true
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
}

interface Working {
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
}

type Wanted = readonly { readonly key: string | undefined; readonly args: unknown }[]

/** A change a handler returned that cannot be made. */
class Refused extends Error {}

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
}

const wrong = (
  def: Def,
  above: readonly string[],
  where: string,
  writes?: string,
  seen = new Set<Def>(),
  names: Names = { sorts: new Map(), above: new Map() },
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
  for (const kind of ['starts', 'follows', 'loads'] as const) {
    for (const [name, declared] of Object.entries<Declared>(decl(def, kind) ?? {})) {
      for (const field of declared.from ?? []) {
        if (!above.includes(field) && !fields.includes(field))
          return `${where} ${kind} ${name} from the field ${field}, which neither it nor a state above it declares`
      }
    }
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
  if (typeof initial === 'string' && own(states, initial) === undefined)
    return `${where} starts in ${initial}, which is not one of its states`
  for (const name of inner) {
    if (name.includes('.') || name === '') return `${where} has a state named \`${name}\``
    const found = wrong(own(states, name) as Def, [...above, ...fields], `${where}.${name}`, writes, seen, {
      sorts: names.sorts,
      above: below,
    })
    if (found !== undefined) return found
  }
  return undefined
}

/** Snapshot copies of definitions read once at `start`, skipped by `sizeOf` just like `defined(def)`. */
const copiedDefs = new WeakSet<object>()

const copyTable = (value: unknown): unknown => {
  if (!table(value)) return value
  const out: Record<string, unknown> = Object.create(null)
  for (const key of Object.keys(value)) out[key] = value[key]
  return Object.freeze(out)
}

const copyEntryTable = (value: unknown, seen: Map<object, Def>, starts: boolean): unknown => {
  if (!table(value)) return value
  const out: Record<string, unknown> = Object.create(null)
  for (const key of Object.keys(value)) {
    const entry = value[key]
    if (!table(entry)) {
      out[key] = entry
      continue
    }
    const copy: Record<string, unknown> = Object.create(null)
    for (const field of Object.keys(entry)) {
      const held = entry[field]
      copy[field] =
        starts && field === 'state'
          ? copyDef(held, seen)
          : field === 'from' && Array.isArray(held)
            ? Object.freeze(Array.from({ length: held.length }, (_, i) => held[i]))
            : field === 'every'
              ? copyTable(held)
              : held
    }
    out[key] = Object.freeze(copy)
  }
  return Object.freeze(out)
}

/**
 * Snapshots a definition's own enumerable tables once at `start` so late-throwing Proxies on `def` or its
 * declaration tables (`data`, `states`, `arms`, `calls`, `loads`, etc.) are read once inside `checkDef` and never
 * re-read during `place`, `finish`, or later steps.
 */
const copyDef = (def: unknown, seen = new Map<object, Def>()): Def => {
  if (!table(def)) return def as Def
  const already = seen.get(def)
  if (already !== undefined) return already
  const out: Record<string, unknown> = Object.create(null)
  seen.set(def, out as Def)
  copiedDefs.add(out)
  for (const key of Object.keys(def)) {
    const value = def[key]
    if (key === 'on' || key === 'internal' || key === 'data' || key === 'write' || key === 'run') {
      out[key] = copyTable(value)
    } else if (
      key === 'answers' ||
      key === 'arms' ||
      key === 'calls' ||
      key === 'holds' ||
      key === 'follows' ||
      key === 'loads'
    ) {
      out[key] = copyEntryTable(value, seen, false)
    } else if (key === 'starts') {
      out[key] = copyEntryTable(value, seen, true)
    } else if (key === 'states') {
      if (!table(value)) {
        out[key] = value
      } else {
        const inner: Record<string, unknown> = Object.create(null)
        for (const name of Object.keys(value)) inner[name] = copyDef(value[name], seen)
        out[key] = Object.freeze(inner)
      }
    } else if (key === 'postpones' && Array.isArray(value)) {
      out[key] = Object.freeze(Array.from({ length: value.length }, (_, i) => value[i]))
    } else {
      out[key] = value
    }
  }
  return Object.freeze(out) as Def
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

const pathOf = (
  open: readonly { readonly value: object; readonly keys: readonly PropertyKey[]; readonly next: number }[],
  root: string,
): string => {
  let out = root
  for (let i = 0; i < open.length; i++) {
    const frame = open[i] as { readonly value: object; readonly keys: readonly PropertyKey[]; readonly next: number }
    const key = frame.keys[frame.next - 1] as PropertyKey
    if (Array.isArray(frame.value) && typeof key === 'string' && /^\d+$/.test(key)) {
      out += `[${key}]`
    } else if (typeof key === 'string' && IDENT.test(key)) {
      out += `.${key}`
    } else if (typeof key === 'symbol') {
      out += `[${String(key)}]`
    } else {
      out += `[${JSON.stringify(String(key))}]`
    }
  }
  return out
}

const safePlain = (
  value: object,
  open: readonly { readonly value: object; readonly keys: readonly PropertyKey[]; readonly next: number }[] | undefined,
  root: string,
): void => {
  let ok: boolean
  let proto: unknown
  try {
    proto = Object.getPrototypeOf(value)
    ok =
      !ArrayBuffer.isView(value) &&
      (Array.isArray(value) ? proto === Array.prototype : proto === null || proto === Object.prototype)
  } catch {
    const at = open !== undefined ? pathOf(open, root) : root
    throw new Refused(`a value at ${at} is not plain data (non-plain object)`)
  }
  if (!ok) {
    const at = open !== undefined ? pathOf(open, root) : root
    throw new Refused(`a value at ${at} is not plain data (${kindOf(value, proto)})`)
  }
}

const nothing = (): void => {}

/**
 * Plain objects and arrays this kernel has already checked and frozen: once frozen here, a value is plain, acyclic,
 * and cannot gain a getter or another prototype, so it is not read again when it re-enters.
 */
const alreadyFrozen = new WeakSet<object>()

/**
 * Walks a value's plain objects and arrays, each once, in the order a walk that went into each field as it met it
 * would: `enter` for an object as it is come to, then each of its fields in turn. Every own key is walked, whatever
 * it is and whether or not it is listed, and no getter is called to look: one is `Refused`. Any non-plain object,
 * function, or cycle at any depth is `Refused`, naming its path. A shared acyclic value reached twice is walked once
 * and kept. What this kernel has already frozen is skipped without reading its traps again. What is still to walk is
 * kept here and not on the stack, so how deep a value goes is no limit on it.
 */
const walk = (value: unknown, enter: (value: object) => void, root: string, kept?: object[]): void => {
  if (typeof value === 'function') throw new Refused(`a value at ${root} is not plain data (function)`)
  if (typeof value !== 'object' || value === null || alreadyFrozen.has(value)) return
  safePlain(value, undefined, root)
  const seen = new Set<object>([value])
  const onStack = new Set<object>([value])
  enter(value)
  // Re-check prototype after freezing so a Proxy over a non-plain target that lied before freeze is refused
  if (enter !== nothing) safePlain(value, undefined, root)
  kept?.push(value)
  const todo: { readonly value: object; readonly keys: readonly PropertyKey[]; next: number }[] = [
    { value, keys: Reflect.ownKeys(value), next: 0 },
  ]
  for (let top = todo.at(-1); top !== undefined; top = todo.at(-1)) {
    if (top.next === top.keys.length) {
      todo.pop()
      onStack.delete(top.value)
      continue
    }
    const key = top.keys[top.next] as PropertyKey
    top.next += 1
    const held = Object.getOwnPropertyDescriptor(top.value, key)
    if (held === undefined) continue
    // A getter may answer differently each time it is read, which freezing does not end
    if (!('value' in held))
      throw new Refused(
        `a value at ${pathOf(todo, root)} reads ${String(key)} through a getter, so it is not one value`,
      )
    // A Proxy that posed an own key as an accessor during Object.freeze leaves that data property writable
    if (enter !== nothing && held.writable)
      throw new Refused(`a value at ${pathOf(todo, root)} could not be frozen, so it is not one value`)
    const under: unknown = held.value
    if (typeof under === 'function') throw new Refused(`a value at ${pathOf(todo, root)} is not plain data (function)`)
    if (typeof under !== 'object' || under === null || alreadyFrozen.has(under)) continue
    if (onStack.has(under)) throw new Refused(`a value at ${pathOf(todo, root)} holds itself, so it is not plain data`)
    if (seen.has(under)) continue
    safePlain(under, todo, root)
    seen.add(under)
    onStack.add(under)
    enter(under)
    if (enter !== nothing) safePlain(under, todo, root)
    kept?.push(under)
    todo.push({ value: under, keys: Reflect.ownKeys(under), next: 0 })
  }
}

/** Throws `Refused` for a getter, non-plain value, or cycle anywhere in a value, having changed nothing. */
const single = (value: unknown, root: string): void => walk(value, nothing, root)

/**
 * Freezes a value through its plain objects and arrays, or throws `Refused` for one that is not plain data, reads a
 * key through a getter, or holds itself in a cycle, leaving it as it was. A value frozen from outside is still walked
 * through, since what is frozen at its top may hold what is not; a value already frozen by this kernel is not walked
 * again.
 */
const freeze = (value: unknown, root: string): void => {
  single(value, root)
  // Once it is frozen a value cannot say of a key or prototype what is not so, so a liar is found here
  const kept: object[] = []
  walk(value, Object.freeze, root, kept)
  for (const item of kept) alreadyFrozen.add(item)
}

/**
 * Freezes what is handed over as an event, and throws for what is none: a table whose `type` is a field that
 * holds text. Its `type` is read once here, once frozen, so a late-throwing Proxy is never re-read outside `try`.
 */
const eventOf = (value: unknown): { readonly event: AnyEvent; readonly type: string } => {
  freeze(value, 'event')
  if (!table(value) || !Object.hasOwn(value, 'type'))
    throw new Refused('it is not an event, which is a table whose type is text')
  const type = value['type']
  if (typeof type !== 'string') throw new Refused('it is not an event, which is a table whose type is text')
  return { event: value as unknown as AnyEvent, type }
}

/** Whether a value is what `await` would wait for: an object or a function whose `then` is a function. */
const thenable = (value: unknown): boolean =>
  ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function'

/** The fields a state at `depth` may read: its own and those of the states above it. */
const visible = (r: Running, depth: number): Data => {
  const defs = defsOn(r.def, r.path)
  const data: Record<string, unknown> = {}
  for (let d = 0; d <= depth; d++) for (const field of fieldsOf(must(defs[d]))) data[field] = r.data[field]
  return Object.freeze(data)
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
): Readonly<Record<string, true>> => {
  const table: Record<string, true> = Object.create(null)
  for (const { key } of [...held].sort((a, b) => a.id - b.id)) table[must(key)] = true
  return Object.freeze(table)
}

/**
 * What a reader sees of a running state: where it is, its data, and what each call and load its definition declares
 * has in flight and each timer it declares is set for. A call or a read waiting for a slot is in flight; work
 * that was dropped is only waited for, and is not, and nor is a read waiting to be asked again.
 */
const valueOf = (cfg: Cfg, r: Running): Value => {
  const pending: Record<string, Pending> = Object.create(null)
  const armed: Record<string, Armed> = Object.create(null)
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
  return Object.freeze({
    at: r.path.join('.'),
    data: r.data,
    pending: Object.freeze(pending),
    armed: Object.freeze(armed),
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

/**
 * Takes down what the entries in `leaving` of the running state at `ref` own, innermost first: the states each
 * started are stopped, its exits run, timers are taken back, standing work is dropped, what is held is released,
 * and what was kept for the states under it ends. Returns the writes given up.
 */
const leave = (w: Working, ref: string, leaving: readonly number[], stopping: boolean): string[] => {
  const gaveUp: string[] = []
  for (const entry of leaving) {
    // What it declared ends with it, and the states it started first: they are inside it
    for (const declared of w.cfg.decls.filter((declared) => declared.entry === entry)) {
      for (const live of declared.live) {
        if (declared.kind === 'follows') w.out.push({ kind: 'unfollow', follow: live.id })
        if (declared.kind !== 'starts') continue
        const child = current(w, must(live.ref))
        if (stopping) gaveUp.push(...stopState(w, child))
        else stopAlone(w, child)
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

    w.cfg = {
      ...w.cfg,
      holds: w.cfg.holds.flatMap((hold): HoldEntry[] => {
        if (hold.entry !== entry) return [hold]
        if (hold.status === 'held') {
          w.out.push({ kind: 'release', hold: hold.id, fn: hold.release })
          return [{ ...hold, status: 'releasing' }]
        }
        if (hold.status === 'acquiring') {
          // One this step began to acquire is never acquired, and is owed nothing
          if (begunHere(w, hold.id)) {
            w.withdrawn.push(hold.id)
            return []
          }
          w.out.push({ kind: 'abort', id: hold.id })
          return [{ ...hold, status: 'leaving' }]
        }
        return [hold]
      }),
    }

    for (const kept of w.cfg.kept.filter((kept) => kept.parent === entry))
      endKept(w, kept, 'the state it was kept under was left')
    w.cfg = { ...w.cfg, kept: w.cfg.kept.filter((kept) => kept.parent !== entry) }
  }
  return gaveUp
}

// Only inspect rejected inputs. Native promises inherit then, and neither a getter nor a proxy
// manufacturing an endless prototype chain should be able to replace the validation error.
const hasThenMethod = (input: unknown): boolean => {
  if ((typeof input !== 'object' || input === null) && typeof input !== 'function') return false
  try {
    let target: object | null = input
    for (let depth = 0; target !== null && depth < 32; depth++) {
      const then = Object.getOwnPropertyDescriptor(target, 'then')
      if (then !== undefined) return typeof then.value === 'function'
      target = Object.getPrototypeOf(target) as object | null
    }
  } catch {
    return false
  }
  return false
}

const freezeArgs = (input: unknown, subject: string, starts = false): void => {
  try {
    if (starts && !table(input)) throw new Error('its args gives what is not the fields of a state')
    freeze(input, 'args')
  } catch (error) {
    if (hasThenMethod(input)) throw new Refused(`${subject} is synchronous, and gives what could be awaited`)
    throw error
  }
}

/** What `args` makes of a state's data, or that it threw: a defect, and the declaration asks for nothing. */
const argsOf = (
  w: Working,
  r: Running,
  depth: number,
  what: string,
  args: ((data: Data) => unknown) | undefined,
): { readonly input: unknown } | undefined => {
  if (args === undefined) return { input: undefined }
  try {
    const input = args(visible(r, depth))
    freezeArgs(input, `the args of ${what}`)
    return { input }
  } catch (error) {
    defect(
      w,
      `${whereOf(r.ref, r.path.slice(0, depth))}: the args of its ${what} threw, so it was not started: ${textOf(error)}`,
      {
        ref: r.ref,
        ...(isRefused(error) ? {} : { error }),
        inStep: true,
      },
    )
    return undefined
  }
}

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
    const made = argsOf(w, r, depth, `hold ${name}`, hold.args)
    if (made === undefined) continue
    const id = nextId(w)
    w.cfg = {
      ...w.cfg,
      holds: [
        ...w.cfg.holds,
        {
          id,
          run: r.run,
          ref,
          entry,
          where,
          name,
          status: 'acquiring',
          release: hold.release,
          line: r.line,
          owner: r.owner,
        },
      ],
    }
    w.out.push({ kind: 'acquire', hold: id, ref, fn: hold.acquire, input: made.input, release: hold.release })
  }

  for (const kind of ['write', 'run'] as const) {
    const declared = decl(def, kind)
    if (declared === undefined) continue
    const made = argsOf(w, r, depth, kind, declared.args)
    if (made === undefined) continue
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
    w.out.push({ kind: 'launch', work: id, ref, fn: declared.work, input: made.input })
  }

  // What it declares to follow from its data is asked once the step has handled everything
  for (const kind of ['starts', 'follows', 'loads'] as const) {
    for (const name of Object.keys(decl(def, kind) ?? {})) {
      const declared: Decl = {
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
  const change = changeOf(within(w, ref, depth, (scope) => setup(scope)))
  if (change === undefined) return undefined
  if (change.at === undefined) return void make(w, ref, change)
  return { entry, path: r.path.slice(0, depth).join('.'), where, change }
}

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
  give: Data,
  starting: boolean,
): void => {
  const data: Record<string, unknown> = {}
  const declared = new Set<string>()
  const touched = new Set<string>(Object.keys(give))
  const path: string[] = []
  const defs: Def[] = []

  const add = (def: Def): void => {
    const depth = defs.length
    defs.push(def)
    for (const field of fieldsOf(def)) {
      declared.add(field)
      if (depth > keep) touched.add(field)
      const value = lists(give, field) ? give[field] : depth <= keep ? r.data[field] : must(decl(def, 'data'))[field]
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
  w.changes.push({ ref: r.ref, fields: [...touched], moved: true })

  // What is left is taken down while the state is still on the path it leaves, so that its exits see it there
  leave(w, r.ref, leaving, false)
  setRunning(w, { ...r, path, entered, data: Object.freeze(data), moves: starting ? 0 : r.moves + 1 }, r.ref)
  if (!starting) dirtyDecls(w, r.ref, Object.keys(give))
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
    const fields: Record<string, unknown> = { ...now.data }
    for (const field of fieldsOf(def)) {
      declared.add(field)
      const value = lists(give, field) ? give[field] : must(decl(def, 'data'))[field]
      if (value === given) throw new Refused(`${whereOf(r.ref, into)} is entered without its field ${field}`)
      fields[field] = value
    }
    w.changes.push({ ref: r.ref, fields: fieldsOf(def), moved: true })
    setRunning(w, { ...now, path: into, entered: [...now.entered, nextId(w)], data: Object.freeze(fields) }, r.ref)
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
  readonly give: Data
}

/** Reads the change a handler returned and makes it the kernel's, or throws `Refused`: nothing is made of it yet. */
const changeOf = (next: Next | void): Taken | undefined => {
  if (next === undefined) return undefined
  // A class or inherited change may supply at or data. Only a plain record can be an empty
  // change, so an opaque value such as a Map cannot keep effects from an invalid handler.
  if (
    typeof next !== 'object' ||
    next === null ||
    Array.isArray(next) ||
    thenable(next) ||
    (!table(next) && !('at' in next) && !('data' in next))
  ) {
    throw new Refused('a handler returns a change or nothing, and is synchronous')
  }
  for (const key of Object.keys(next)) {
    if (key !== 'at' && key !== 'data') throw new Refused(`a change has no ${key}`)
  }
  const give: unknown = next.data === undefined ? {} : next.data
  if (!table(give)) throw new Refused('the data of a change is its fields')
  // What a handler returns is the kernel's from here, whether or not the change is made
  freeze(give, 'data')
  return { at: next.at, give: give as Data }
}

/** Makes the change a handler returned, or throws `Refused` having made none of it. */
const apply = (w: Working, ref: string, next: Next | void): void => {
  const change = changeOf(next)
  if (change !== undefined) make(w, ref, change)
}

/** Makes a change that was taken, or throws `Refused` having made none of it. */
const make = (w: Working, ref: string, { at, give }: Taken): void => {
  const r = current(w, ref)

  if (at === undefined) {
    const fields = Object.keys(give)
    if (fields.length === 0) return
    const declared = defsOn(r.def, r.path).flatMap(fieldsOf)
    const data: Record<string, unknown> = { ...r.data }
    for (const field of fields) {
      if (!declared.includes(field))
        throw new Refused(`no state on ${whereOf(ref, r.path)} declares the field ${field}`)
      const value = (give as Data)[field]
      if (value === given) throw new Refused(`the field ${field} is set to the mark for a field that must be given`)
      data[field] = value
    }
    setRunning(w, { ...r, data: Object.freeze(data) }, ref)
    dirtyDecls(w, ref, fields)
    w.changes.push({ ref, fields, moved: false })
    return
  }

  if (typeof at !== 'string') throw new Refused('the at of a change is a path')
  const target = at === '' ? [] : at.split('.')
  if (target.length === 0) throw new Refused('the root is left only by a stop')
  let keep = 0
  while (keep < target.length && keep < r.path.length && target[keep] === r.path[keep]) keep++
  // A state the path is in or under is left and entered again
  if (keep === target.length) keep = target.length - 1
  place(w, r, keep, target, give as Data, false)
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
    w.out.push({ kind: 'launch', work: next.id, ref, fn: declared.work, input: next.given })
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
    abort(w, work.id)
    gone(w, (_from, by) => by === work.id, workEnded)
  }
  const ids = dropped.map((work) => work.id)
  w.cfg = { ...w.cfg, work: w.cfg.work.map((work) => (ids.includes(work.id) ? { ...work, flying: false } : work)) }
}

/**
 * Takes calls back. One this step launched has not left it, so it is not launched at all, and is owed nothing: what
 * a step takes back of its own is never run. One launched before is dropped.
 */
const takeBack = (w: Working, calls: readonly WorkEntry[]): void => {
  drop(w, calls)
  for (const work of calls) unlaunch(w, work.id)
}

/** Whether this step began what `id` names: launched its work, set its timer or began to acquire its hold. */
const begunHere = (w: Working, id: number): boolean =>
  w.out.some(
    (output) =>
      (output.kind === 'launch' && output.work === id) ||
      (output.kind === 'timer' && output.timer === id) ||
      (output.kind === 'acquire' && output.hold === id),
  )

/** Forgets dropped work this step launched: it leaves the step neither launched nor aborted, and is owed nothing. */
const unlaunch = (w: Working, id: number): void => {
  if (!begunHere(w, id)) return
  w.withdrawn.push(id)
  settled(w, id, { ok: true, value: undefined })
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
      const given = args === undefined ? calling.input : args(calling.input, visible(r, depth), key)
      freezeArgs(given, `the args of ${name}`)
      if (held) {
        takeBack(w, flying)
        w.cfg = { ...w.cfg, waiting: w.cfg.waiting.filter((one) => !waiting.includes(one)) }
      }
      queue(w, { id: nextId(w), kind: 'call', ref, entry, name, key, input: calling.input, given })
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
  body: (scope: StepScope, answering: AnswerScope) => T,
  purpose: Purpose = {},
): T {
  const r = current(w, ref)
  const where = whereOf(ref, r.path.slice(0, depth))
  /** What an exit is refused: it changes nothing of its state. */
  const stays = (what: string): void => {
    if (purpose.leaving) throw new Error(`${where}: an exit changes nothing of its state, so it ${what}`)
  }
  let live = true
  const alive = (): void => {
    if (!live) throw new Error(`${where}: a scope was used after the handler it was given to had returned`)
  }
  /** The first thing the scope refused to do. A handler that was refused has failed, whether or not it caught it. */
  let broke: { readonly error: unknown } | undefined
  const held = <A extends unknown[], T>(does: (...args: A) => T) => {
    return (...args: A): T => {
      try {
        return does(...args)
      } catch (error) {
        if (live) broke ??= { error }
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
  const said = (event: unknown): string => {
    try {
      return eventOf(event).type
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
      const type = said(event)
      w.queue.push({ ref, item: saying(event, type, true) })
    }),
    tell: held((to: string | Peer | Root, event) => {
      alive()
      const type = said(event)
      if (typeof to === 'string') {
        w.queue.push({ ref: to, item: saying(event, type, false) })
        return
      }
      // Read once: what is told is a state by its address or as a root, or a peer by its name, and each is text
      const target = targetOf(to)
      if (target === undefined) throw new Error(`${where}: what it told is neither an address, a peer nor a root`)
      if ('peer' in target) {
        const out: Output = { kind: 'send', peer: target.peer, event }
        w.sendNames.set(out, type)
        w.out.push(out)
        return
      }
      w.queue.push({ ref: target.root, item: { ...saying(event, type, false), root: true } })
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
      // What it is called with is the kernel's from here, as what a handler returns is
      freeze(input, 'input')
      w.calling.push({ kind: 'call', ref, entry, name, input, key })
    }),
    cancel: held((name, key) => {
      alive()
      const { call, entry } = callAt(name)
      keyed(`the call ${name}`, call.kind === 'each', key, true)
      w.calling.push({ kind: 'cancel', ref, entry, name, input: undefined, key })
    }),
    report: held((event) => {
      alive()
      const type = said(event)
      const starter = current(w, ref).starter
      if (starter !== undefined) w.queue.push({ ref: starter, item: saying(event, type, true) })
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
  try {
    const made = body(scope, answering)
    if (broke !== undefined) throw broke.error
    return made
  } finally {
    live = false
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
const targetOf = (to: unknown): Peer | Root | undefined => {
  if (to === null || typeof to !== 'object') return undefined
  const peer: unknown = (to as { peer?: unknown }).peer
  if (typeof peer === 'string') return Object.freeze({ peer })
  if (peer !== undefined) return undefined
  const root: unknown = (to as { root?: unknown }).root
  return typeof root === 'string' ? Object.freeze({ root }) : undefined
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
  w.queue.splice(w.head, 0, ...due.map((kept) => ({ ref, item: kept.item })))
}

/**
 * Runs one handler in a unit of the store. If it throws, or the change it returns is refused, everything it did is
 * put back: the configuration, what it queued, what it would have sent, and through the unit the rows it wrote.
 */
const handle = (
  w: Working,
  record: Omit<Handled, 'outcome'>,
  body: () => void,
  failed?: (error: unknown) => void,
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
  failed: ((error: unknown) => void) | undefined,
): void => {
  const saved = {
    cfg: w.cfg,
    out: w.out.length,
    withdrawn: w.withdrawn.length,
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
        throw error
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
    const error = thrown.error
    w.cfg = saved.cfg
    w.out.length = saved.out
    w.withdrawn.length = saved.withdrawn
    w.queue.length = saved.queue
    w.changes.length = saved.changes
    w.reloads.length = saved.reloads
    w.handled.length = saved.handled
    w.calling.length = saved.calling
    const refused = isRefused(error) || isRefusal(error)
    w.handled.push({ ...record, outcome: refused ? 'refused' : 'threw' })
    if (failed !== undefined) failed(error)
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

/** Freezes a refusal's data, kind, and message and assembles its failure outcome. */
const refusalOutcome = (r: Refusal): Outcome => {
  const { data, kind, message } = r
  freeze(data, 'refusal')
  freeze(kind, 'refusal.kind')
  freeze(message, 'refusal.message')
  return { ok: false, failure: { ...data, kind, message } }
}

/** What an ask ends with when its handler failed: the refusal it threw, or `failed` and a defect. */
const failedAsk = (w: Working, record: Omit<Handled, 'outcome'>, error: unknown): Outcome => {
  if (isRefusal(error)) {
    try {
      return refusalOutcome(error)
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
  forward: ForwardTarget | undefined,
): void => {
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
        from: asked.from,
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
  w.out.push({ kind: 'launch', work: id, ref, fn, input, ...(asked.from === undefined ? {} : { asked: asked.from }) })
}

const ownData = (value: object, key: string): unknown => {
  const held = Object.getOwnPropertyDescriptor(value, key)
  if (held === undefined) throw new Refused(`a forwarded answer has no ${key}`)
  return held.value
}

const forwardTarget = (forwarded: Forwarded): ForwardTarget => {
  freeze(forwarded, 'forward')
  const rawTo = ownData(forwarded, 'to')
  const to = typeof rawTo === 'string' ? rawTo : targetOf(rawTo)
  if (to === undefined) throw new Refused('what it forwards to is neither an address, a peer nor a root')
  const ask = ownData(forwarded, 'ask')
  if (typeof ask !== 'string') throw new Refused('a forwarded answer’s ask is not text')
  const args = ownData(forwarded, 'args')
  const target: ForwardTarget = { to, ask, args }
  freeze(target, 'forward')
  return target
}

/**
 * What a handler of an ask returned, as the outcome it means, with any change beside it made, or `undefined` where
 * the answer forwards to another state or peer, which is launched.
 */
const conclude = (w: Working, ref: string, value: unknown, asked: Asked): Outcome | undefined => {
  if (isRefusal(value)) throw value
  if (thenable(value)) throw new Refused('a handler is synchronous')
  if (isForwarded(value)) {
    const target = forwardTarget(value)
    return void launchAnswer(w, ref, asked, FORWARD_WORK, target, target)
  }
  if (isAnswered(value)) {
    const told = value.answer
    if (thenable(told)) throw new Refused('a handler is synchronous, and so is what it answers with')
    if (isRefusal(told)) {
      const outcome = refusalOutcome(told)
      apply(w, ref, value.next)
      return outcome
    }
    const target = isForwarded(told) ? forwardTarget(told) : undefined
    if (target === undefined) freeze(told, 'answer')
    apply(w, ref, value.next)
    if (target !== undefined) {
      if (!current(w, ref).entered.includes(asked.entry))
        throw new Refused(`the change beside the forwarded answer to ${asked.name} left the state that answers it`)
      return void launchAnswer(w, ref, asked, FORWARD_WORK, target, target)
    }
    return { ok: true, value: told }
  }
  freeze(value, 'answer')
  return { ok: true, value }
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

/** What is held under `id` while it may report: from when its acquire begins until its state is left. */
const reporting = (w: Working, id: number): HoldEntry | undefined =>
  w.cfg.holds.find((hold) => hold.id === id && (hold.status === 'acquiring' || hold.status === 'held'))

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
  if (item.hold !== undefined && !reporting(w, item.hold)) {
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
        within(w, r.ref, depth, (scope) => handler(item.event, scope)),
      ),
    )
  }
  w.out.push({ kind: 'trace', about: 'ignored', line: `${whereOf(r.ref, r.path)} does not handle ${type}` })
}

const takeAsk = (w: Working, queued: Queued, item: Item & { kind: 'ask' }): void => {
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
            within(w, r.ref, depth, (_scope, answering) => answerer(item.args, answering), purpose),
            asked,
          )
          return
        }
        let input = item.args
        const prepare = answerer.prepare
        if (prepare !== undefined) {
          const made = within(w, r.ref, depth, (_scope, answering) => prepare(item.args, answering), purpose)
          if (isRefusal(made) || isAnswered(made) || isForwarded(made)) {
            ended.outcome = conclude(w, r.ref, made, asked)
            return
          }
          if (isPrepared(made)) {
            if (thenable(made.input)) throw new Refused('a handler is synchronous, and so is what it prepares')
            freeze(made.input, 'prepared')
            apply(w, r.ref, made.next)
            input = made.input
          } else if (thenable(made)) {
            throw new Refused('a handler is synchronous')
          } else {
            freeze(made, 'prepared')
            input = made
          }
          if (!current(w, r.ref).entered.includes(entry)) {
            throw new Refused(`the prepare of ${item.name} left the state that answers it`)
          }
        }
        launchAnswer(w, r.ref, asked, answerer.work, input, undefined)
      },
      (error) => {
        ended.outcome = failedAsk(w, record, error)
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
    if (queued.item.kind === 'event') takeEvent(w, queued, queued.item)
    else takeAsk(w, queued, queued.item)
  }
}

// ---- What was launched comes back ----

/** Says a stop or a drain has finished, once nothing it dropped is still owed. */
const joined = (w: Working): void => {
  for (const stopping of w.cfg.stopping) {
    const { owner } = stopping
    // A drain waits for everything of its owner's, a stop for what ran under the states it stopped
    const under = (owed: { readonly line: readonly number[]; readonly owner: string | undefined }): boolean =>
      owner === undefined ? stopping.runs.some((run) => owed.line.includes(run)) : owed.owner === owner
    if (w.cfg.work.some(under) || w.cfg.holds.some(under)) continue
    if (stopping.child) w.out.push({ kind: 'ended', ref: must(stopping.ref), gaveUp: stopping.gaveUp })
    else if (owner === undefined) w.out.push({ kind: 'stopped', ref: stopping.ref, gaveUp: stopping.gaveUp })
    else w.out.push({ kind: 'drained', owner, gaveUp: stopping.gaveUp })
    w.cfg = { ...w.cfg, stopping: w.cfg.stopping.filter((other) => other !== stopping) }
  }
}

const settled = (w: Working, id: number, outcome: WorkOutcome): void => {
  const work = w.cfg.work.find((work) => work.id === id)
  if (work === undefined) return
  w.cfg = { ...w.cfg, work: w.cfg.work.filter((other) => other !== work) }
  if (!work.flying) return joined(w)
  gone(w, (_from, by) => by === work.id, workEnded)
  const r = current(w, work.ref)
  const depth = r.entered.indexOf(work.entry)
  const def = must(defsOn(r.def, r.path)[depth])
  if (work.kind === 'load') {
    if (w.refusing) return
    const declared = must(own(decl(def, 'loads'), work.name))
    const d = declaredAt(w, work.entry, 'loads', work.name)
    // Asked again once the read has settled, so two of one key are never in flight
    const every = pollOf(declared)
    if (every !== undefined) poll(w, d, work.key, every.ms)
    const { done } = declared
    deliver(w, d, work.id, 'done', work.step, (scope) => done(outcome, scope))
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
    if (w.refusing) return
    if (done !== undefined) {
      handle(w, { ref: r.ref, kind: 'done', name: work.name }, () =>
        apply(
          w,
          r.ref,
          within(w, r.ref, depth, (scope) => done(outcome, { ...scope, key: work.key, input: work.args })),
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
          ? (answering: AnswerScope) => done(outcome, { ...answering, args: work.args, input: work.input })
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
            within(w, r.ref, depth, (_scope, answering) => then(answering), { asked }),
            asked,
          )),
        (error) => {
          ended.outcome = failedAsk(w, record, error)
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
      within(w, r.ref, depth, (scope) => done(outcome, scope)),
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
          within(w, r.ref, depth, (scope) => handler(update, { ...scope, key: work.key, input: work.args })),
        ),
      )
      continue
    }
    if (work.kind === 'load') {
      const handler = must(own(decl(def, 'loads'), work.name)).progress
      if (handler === undefined) return
      const d = declaredAt(w, work.entry, 'loads', work.name)
      deliver(w, d, work.id, 'progress', work.step, (scope) => handler(update, scope))
      continue
    }
    const handler = must(decl(def, work.kind)).progress
    if (handler === undefined) return
    handle(w, { ref: r.ref, kind: 'progress', name: work.kind, since: work.step }, () =>
      apply(
        w,
        r.ref,
        within(w, r.ref, depth, (scope) => handler(update, scope)),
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
    })
  }
  const r = current(w, timer.ref)
  const depth = r.entered.indexOf(timer.entry)
  const { expired } = must(own(decl(must(defsOn(r.def, r.path)[depth]), 'arms'), timer.name))
  handle(w, { ref: r.ref, kind: 'expired', name: timer.name, since: timer.step }, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, depth, (scope) => expired({ ...scope, key: timer.key })),
    ),
  )
}

const acquired = (w: Working, id: number, failed: WorkFailure | undefined): void => {
  const hold = w.cfg.holds.find((hold) => hold.id === id)
  if (hold === undefined || (hold.status !== 'acquiring' && hold.status !== 'leaving')) return
  const others = w.cfg.holds.filter((other) => other !== hold)

  if (hold.status === 'leaving') {
    // Its state has gone: what was acquired is released, and what was not is owed nothing
    if (failed === undefined) {
      w.cfg = { ...w.cfg, holds: [...others, { ...hold, status: 'releasing' }] }
      w.out.push({ kind: 'release', hold: id, fn: hold.release })
    } else {
      w.cfg = { ...w.cfg, holds: others }
      joined(w)
    }
    return
  }

  w.cfg = { ...w.cfg, holds: failed === undefined ? [...others, { ...hold, status: 'held' }] : others }
  const r = current(w, hold.ref)
  const depth = r.entered.indexOf(hold.entry)
  const declared = must(own(decl(must(defsOn(r.def, r.path)[depth]), 'holds'), hold.name))
  const record = { ref: r.ref, kind: 'acquired', name: hold.name } as const
  // Past the limit no handler runs, and a failure nothing was declared to handle is a defect all the same
  if (w.refusing && (failed === undefined || declared.failed !== undefined)) return
  if (failed === undefined) {
    const handler = declared.acquired
    if (handler !== undefined)
      handle(w, record, () =>
        apply(
          w,
          r.ref,
          within(w, r.ref, depth, (scope) => handler(scope)),
        ),
      )
    return
  }
  const handler = declared.failed
  if (handler === undefined) {
    defect(w, `${hold.where}: acquiring ${hold.name} failed and it declares no failed: ${failed.message}`, {
      ref: r.ref,
    })
    return
  }
  handle(w, record, () =>
    apply(
      w,
      r.ref,
      within(w, r.ref, depth, (scope) => handler(failed, scope)),
    ),
  )
}

/** An event from what a state is acquiring or holds is handled as one the state raised. Any other is too late. */
const reported = (w: Working, id: number, event: AnyEvent, type: string): void => {
  const hold = reporting(w, id)
  if (hold === undefined || w.refusing) return
  w.queue.push({ ref: hold.ref, item: { kind: 'event', event, type, inside: true, hold: id } })
}

const released = (w: Working, id: number, failed: WorkFailure | undefined): void => {
  const hold = w.cfg.holds.find((hold) => hold.id === id)
  if (hold === undefined || hold.status !== 'releasing') return
  w.cfg = { ...w.cfg, holds: w.cfg.holds.filter((other) => other !== hold) }
  if (failed !== undefined)
    defect(w, `${hold.where}: releasing ${hold.name} failed: ${failed.message}`, { ref: hold.ref })
  joined(w)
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
    const copied = copyDef(state)
    return wrong(copied, [], ref) ?? copied
  } catch (error) {
    return `${ref} could not be read: ${textOf(error)}`
  }
}

const start = (w: Working, ref: string, state: Def, give: Data, by: Starter, givenIsTable: boolean): void => {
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
      ref,
      run,
      def: resolved,
      path: [],
      entered: [],
      data: Object.freeze({}),
      moves: 0,
      starter: 'starter' in by ? by.starter : undefined,
      line: 'starter' in by ? [...by.line, run] : [run],
      owner: by.owner,
    }
    place(w, starting, -1, [], give, true)
  })
}

/** Stops one running state: leaves every state on its path, innermost first, and what it started with them. */
function stopState(w: Working, r: Running): string[] {
  const gaveUp = leave(w, r.ref, [...r.entered].reverse().concat(r.run), true)
  setRunning(w, undefined, r.ref)
  w.handled.push({ ref: r.ref, kind: 'stop', name: 'stop', outcome: 'ok' })
  w.changes.push({ ref: r.ref, fields: [], moved: true })
  return gaveUp
}

/** Stops a state its starter no longer asks for, while the starter goes on: a stop of its own, said when it ends. */
function stopAlone(w: Working, r: Running): void {
  const gaveUp = stopState(w, r)
  w.cfg = {
    ...w.cfg,
    stopping: [...w.cfg.stopping, { ref: r.ref, owner: undefined, runs: [r.run], gaveUp, child: true }],
  }
}

/** The states an input started, the last started first. */
const tops = (w: Working): Running[] =>
  Object.values(w.cfg.running)
    .filter((r) => r.starter === undefined)
    .sort((a, b) => b.run - a.run)

const stop = (w: Working, ref: string | undefined): void => {
  const named = ref === undefined ? undefined : w.cfg.running[ref]
  if (named !== undefined && named.starter !== undefined) {
    // What a state started is that state's to stop: it follows from its data
    defect(w, `${named.ref} was started by ${named.starter}, which alone stops it, so nothing was stopped`, {
      ref: named.ref,
    })
    // The stop stopped nothing, and has finished: what a state started says `ended` when it ends, so this is not that
    return void w.out.push({ kind: 'stopped', ref, gaveUp: [] })
  }
  const stopped = ref === undefined ? tops(w) : named === undefined ? [] : [named]
  // A stop of nothing has finished, and leaves the configuration the one it was given
  if (stopped.length === 0) return void w.out.push({ kind: 'stopped', ref, gaveUp: [] })
  const gaveUp = stopped.flatMap((r) => stopState(w, r))
  w.cfg = {
    ...w.cfg,
    stopping: [...w.cfg.stopping, { ref, owner: undefined, runs: stopped.map((r) => r.run), gaveUp }],
  }
  joined(w)
}

/** Stops every state an owner's starts began. Until all of it is settled, a start for that owner is refused. */
const drainOwner = (w: Working, owner: string): void => {
  const theirs = tops(w).filter((r) => r.owner === owner)
  const owed = (one: { readonly owner: string | undefined }): boolean => one.owner === owner
  // A drain of nothing has finished, and leaves the configuration the one it was given
  if (theirs.length === 0 && !w.cfg.work.some(owed) && !w.cfg.holds.some(owed)) {
    return void w.out.push({ kind: 'drained', owner, gaveUp: [] })
  }
  const gaveUp = theirs.flatMap((r) => stopState(w, r))
  w.cfg = { ...w.cfg, stopping: [...w.cfg.stopping, { ref: undefined, owner, runs: [], gaveUp }] }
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
const DECLARED_NO_ARGS = Object.freeze({})

/** What a declaration asks for under one key, or `undefined` where its args asks for nothing. It throws what args does. */
const askFor = (d: Decl, declared: Declared, data: Data, key: string | undefined): Wanted[number] | undefined => {
  const given = declared.args
  const none = noArgs(given)
  const args = none ? (d.kind === 'loads' ? undefined : DECLARED_NO_ARGS) : given(data, key)
  if (!none && (args === undefined || args === null || args === false)) return undefined
  freezeArgs(args, 'its args', d.kind === 'starts')
  return { key, args }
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
const keysOfEach = (input: readonly string[]): string[] => {
  if (thenable(input)) throw new Error('its each is synchronous, and gives what could be awaited')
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
const dirtyDecls = (w: Working, ref: string, fields: readonly string[]): void => {
  for (const d of w.cfg.decls) {
    if (d.ref !== ref || d.dirty === true) continue
    const from = declarationOf(w, d).declared.from
    if (from !== undefined && from.some((f) => fields.includes(f))) setDecl(w, d, { dirty: true })
  }
}

const evaluate = (w: Working, d: Decl, again = false, threw?: () => void): Decl => {
  const { declared, data, where } = declarationOf(w, d)
  const values = (declared.from ?? []).map((field) => data[field])
  if (!again && d.values !== undefined && values.every((value, at) => Object.is(value, d.values?.[at]))) return d
  try {
    const { each } = declared
    const keys = each === undefined ? [undefined] : keysOfEach(each(data))
    const wanted = keys.flatMap((key) => askFor(d, declared, data, key) ?? [])
    return setDecl(w, d, { values, wanted, dirty: true })
  } catch (error) {
    unasked(w, d, where, error)
    threw?.()
    return setDecl(w, d, { values, dirty: true })
  }
}

/** Asks a declaration again what it gives one key it asks for, and nothing of its other keys. */
const askAgain = (w: Working, d: Decl, key: string, threw: () => void): Decl => {
  if (!d.wanted.some((item) => item.key === key)) return d
  const { declared, data, where } = declarationOf(w, d)
  try {
    const item = askFor(d, declared, data, key)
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
    start(w, ref, (declared as Starts).state, item.args as Data, { starter: d.ref, line: r.line, owner: r.owner }, true)
    const child = w.cfg.running[ref]
    // One that could not be started is not asked for again until what it is asked from changes
    // One that ran there already is another's: what another declaration of this state started, or an input
    if (child === undefined || child.run === there)
      return void setDecl(w, d, { wanted: declaredAt(w, d.entry, d.kind, d.name).wanted.filter((one) => one !== item) })
    const now = declaredAt(w, d.entry, d.kind, d.name)
    return void setDecl(w, d, { live: [...now.live, { ...item, id: child.run, ref, ...askedWith(w, item) }] })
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
      queue(w, { ...waiting, id, input: undefined, given: item.args })
    }
  }
  const now = declaredAt(w, d.entry, d.kind, d.name)
  setDecl(w, d, { live: [...now.live, { ...item, id, ref: undefined, ...askedWith(w, item) }] })
}

/** Ends one thing a declaration has live: stops the state, stops following the view, or drops the read. */
const end = (w: Working, d: Decl, live: Live): void => {
  if (d.kind === 'starts') stopAlone(w, current(w, must(live.ref)))
  else if (d.kind === 'follows') w.out.push({ kind: 'unfollow', follow: live.id })
  else {
    const work = w.cfg.work.filter((work) => work.id === live.id && work.flying)
    drop(w, work)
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
  deliver(w, d, follow, 'updated', undefined, (scope) => updated(rows, scope))
}

/**
 * Whoever made some asks is no longer there for their answers: the work of each is aborted and answers nobody, and
 * each that was kept ends. Where the asker is work that has ended, which may be running yet, each is `told` how it
 * ended; an asker that left is sent nothing.
 */
const gone = (
  w: Working,
  theirs: (from: string, by: number | undefined) => boolean,
  told?: (name: string) => Outcome,
): void => {
  const asked = (work: WorkEntry): boolean => work.from !== undefined && theirs(work.from, work.by)
  for (const work of w.cfg.work) {
    if (!asked(work)) continue
    if (work.flying) abort(w, work.id)
    if (told !== undefined) answer(w, must(work.from), told(work.name))
  }
  if (w.cfg.work.some(asked)) {
    w.cfg = { ...w.cfg, work: w.cfg.work.map((work) => (asked(work) ? { ...work, from: undefined } : work)) }
  }
  const kept = (kept: Kept): boolean => kept.item.kind === 'ask' && theirs(kept.item.from, kept.item.by)
  if (!w.cfg.kept.some(kept)) return
  for (const one of w.cfg.kept.filter(kept)) {
    const name = one.item.kind === 'ask' ? one.item.name : ''
    w.out.push({ kind: 'trace', about: 'gone', line: `${one.ref}: whoever asked ${name} left while it was kept` })
    if (told !== undefined && one.item.kind === 'ask') answer(w, one.item.from, told(name))
  }
  w.cfg = { ...w.cfg, kept: w.cfg.kept.filter((one) => !kept(one)) }
}

/** How an ask made by work ends when the work has: given up, since nobody is left to use its answer. */
const workEnded = (name: string): Outcome => failure('abandoned', `the work that asked ${name} has ended`)

/** An ask arrives. One made by work nests under the asks that work answers, and is refused past the limit on depth. */
const ask = (w: Working, input: Input & { kind: 'ask' }): void => {
  let chain: readonly string[] = []
  if (input.by !== undefined) {
    const by = w.cfg.work.find((work) => work.id === input.by && work.flying)
    if (by === undefined) {
      return answer(w, input.from, workEnded(input.name))
    }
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
  const kept = w.out.filter(
    (output) =>
      !(output.kind === 'launch' && ids.has(output.work)) &&
      !(output.kind === 'abort' && ids.has(output.id)) &&
      !(output.kind === 'timer' && ids.has(output.timer)) &&
      !(output.kind === 'untimer' && ids.has(output.timer)) &&
      !(output.kind === 'acquire' && ids.has(output.hold)),
  )
  w.out.length = 0
  w.out.push(...kept)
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
    decls: [],
    reloads: [],
  })

const text = (value: unknown): boolean => typeof value === 'string'
const count = (value: unknown): boolean => typeof value === 'number'

/** What each kind of input must say for a step to be taken on it. What it carries is looked at where it is used. */
const SAYS: Readonly<Record<string, Readonly<Record<string, (value: unknown) => boolean>>>> = {
  start: { ref: text, owner: (value) => value === undefined || text(value) },
  stop: { ref: (value) => value === undefined || text(value) },
  drain: { owner: text },
  view: { follow: count },
  event: { to: text },
  ask: { to: text, name: text, from: text, root: (value: unknown) => value === undefined || value === true },
  progress: { work: count, updates: Array.isArray },
  'asker-gone': { from: text },
  settled: { work: count },
  expired: { timer: count },
  acquired: { hold: count },
  reported: { hold: count },
  released: { hold: count },
}

/**
 * How something ended, as an outcome made here from what the input said, each field read once. What cannot be
 * read is `wrong`. Work that ended in what cannot be read failed. An acquire or a release gives nothing but
 * whether it went well, so one that does not say it failed is taken to have gone well: that reading leaks
 * nothing, since what may be held is then released.
 */
const ended = (kind: string, outcome: unknown): { outcome: WorkOutcome | Settled; wrong?: string } => {
  const read = (field: string): unknown => {
    try {
      const held = table(outcome) ? Object.getOwnPropertyDescriptor(outcome, field) : undefined
      return held !== undefined && 'value' in held ? held.value : undefined
    } catch {
      return undefined
    }
  }
  let wrong: string | undefined
  try {
    // Frozen here, so that what hides a getter from one look is found now, while how it ended can still be said
    freeze(outcome, 'outcome')
  } catch (error) {
    wrong = textOf(error)
  }
  const failed = (message: string): { outcome: WorkOutcome; wrong: string } => ({
    outcome: { ok: false, failure: { kind: 'failed', message } },
    wrong: message,
  })
  const ok = read('ok')
  if (typeof ok !== 'boolean') wrong ??= 'it does not say whether it went well'
  if (kind !== 'settled' && ok !== false) return { outcome: { ok: true }, ...(wrong === undefined ? {} : { wrong }) }
  if (wrong !== undefined) return failed(wrong)
  if (ok === true) {
    try {
      const held = Object.getOwnPropertyDescriptor(outcome as object, 'value')
      return { outcome: { ok: true, value: held === undefined ? undefined : held.value } }
    } catch (error) {
      return failed(textOf(error))
    }
  }
  const failure = read('failure')
  try {
    if (!table(failure)) return failed('it failed, and does not say how')
    const fields: Record<string, unknown> = {}
    for (const key of Object.keys(failure)) {
      const held = Object.getOwnPropertyDescriptor(failure, key)
      if (held === undefined) continue
      Object.defineProperty(fields, key, { value: held.value, enumerable: true, writable: true, configurable: true })
    }
    if (!text(fields['kind']) || !text(fields['message'])) return failed('it failed, and does not say how')
    return { outcome: { ok: false, failure: Object.freeze(fields) as unknown as WorkFailure } }
  } catch {
    return failed('it failed, and does not say how')
  }
}

/**
 * An input as the fields it held when it arrived: each is read once, here, and no getter is called to read it.
 * What is no input is not taken, and what is wrong with it is given instead: one that is not a plain object, one
 * that reads a field through a getter, one of no kind, and one that does not say what its kind must.
 */
const arrived = (input: unknown): { input: Input; wrong?: string } | string => {
  if (!table(input)) return 'it is not a plain object'
  const fields: Record<string, unknown> = Object.create(null)
  for (const key of Object.keys(input)) {
    const held = Object.getOwnPropertyDescriptor(input, key)
    if (held === undefined) continue
    if (!('value' in held)) return `it reads ${key} through a getter, so it is not one input`
    fields[key] = held.value
  }
  const kind = fields['kind']
  const says = typeof kind === 'string' ? own(SAYS, kind) : undefined
  if (says === undefined) return `its kind is ${String(kind)}, which is no kind of input`
  for (const [field, right] of Object.entries(says)) {
    if (!right(fields[field])) return `it is a ${String(kind)} whose ${field} is ${String(fields[field])}`
  }
  if (kind !== 'settled' && kind !== 'acquired' && kind !== 'released') return { input: fields as unknown as Input }
  const { outcome, wrong } = ended(kind, fields['outcome'])
  fields['outcome'] = outcome
  return { input: fields as unknown as Input, ...(wrong === undefined ? {} : { wrong }) }
}

const step = (config: Config, given: Input, unit: Unit = (run) => run()): Stepped => {
  const cfg = open(config)
  let read: ReturnType<typeof arrived>
  try {
    read = arrived(given)
  } catch (error) {
    // Looking at what was handed over threw, which no value does
    read = `it could not be read: ${textOf(error)}`
  }
  const input = typeof read === 'string' ? ({ at: cfg.now, kind: 'stop' } satisfies Input) : read.input
  const w: Working = {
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

  // What an input hands a handler is frozen through, so that a handler cannot make the input another input
  let eventType: string | undefined
  let givenIsTable = true
  let progressUpdates: readonly unknown[] | undefined
  try {
    if (input.kind === 'event' || input.kind === 'reported') eventType = eventOf(input.event).type
    if (input.kind === 'event' || input.kind === 'ask') freeze(input.origin, 'origin')
    if (input.kind === 'ask') freeze(input.args, 'args')
    if (input.kind === 'start') {
      freeze(input.given, 'given')
      givenIsTable = input.given === undefined ? true : table(input.given)
    }
    if (input.kind === 'progress') {
      freeze(input.updates, 'progress')
      const length = input.updates.length
      if (input.updates.entries !== Array.prototype.entries) {
        const copy: unknown[] = []
        for (const [, update] of input.updates.entries()) {
          if (copy.length >= length) throw new Refused('progress updates yielded more items than its length')
          freeze(update, 'progress')
          copy.push(update)
        }
        progressUpdates = Object.freeze(copy)
      } else {
        if (input.updates[Symbol.iterator] !== Array.prototype[Symbol.iterator]) {
          throw new Refused('progress updates could not be iterated as a list')
        }
        const copy: unknown[] = []
        for (let i = 0; i < length; i++) {
          const update = input.updates[i]
          if (typeof update === 'function' || (typeof update === 'object' && update !== null))
            freeze(update, 'progress')
          copy.push(update)
        }
        progressUpdates = Object.freeze(copy)
      }
    }
    if (input.kind === 'view') freeze(input.rows, 'rows')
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
        input.given === undefined ? {} : input.given,
        { owner: input.owner },
        givenIsTable,
      )
      break
    case 'stop':
      stop(w, input.ref)
      break
    case 'drain':
      drainOwner(w, input.owner)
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
      progress(w, input.work, must(progressUpdates))
      break
    case 'asker-gone':
      gone(w, (from) => from === input.from)
      break
    case 'settled':
      settled(w, input.work, input.outcome)
      break
    case 'expired':
      expired(w, input.timer)
      break
    case 'acquired':
      acquired(w, input.hold, input.outcome.ok ? undefined : input.outcome.failure)
      break
    case 'reported':
      reported(w, input.hold, input.event, must(eventType))
      break
    case 'released':
      released(w, input.hold, input.outcome.ok ? undefined : input.outcome.failure)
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
  joined(w)
  return finish(w, config)
}

const snapshot = (config: Config): Readonly<Record<string, Value>> => {
  const all: Record<string, Value> = Object.create(null)
  const cfg = open(config)
  for (const r of Object.values(cfg.running)) all[r.ref] = valueOf(cfg, r)
  return Object.freeze(all)
}

/** How much a value keeps: each field of each plain object and each place of each list it reaches, once. */
const sizeOf = (config: Config): number => {
  const pending: unknown[] = [config]
  const seen = new Set<object>()
  let size = 0
  while (pending.length > 0) {
    const value = pending.pop()
    if (value === null || typeof value !== 'object' || seen.has(value) || defined(value) || copiedDefs.has(value))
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

/** The reference kernel. */
export const reference: Kernel = {
  gate,
  create,
  step,
  read: (config, ref) => {
    const cfg = open(config)
    const r = cfg.running[ref]
    return r === undefined ? undefined : valueOf(cfg, r)
  },
  run: (config, ref) => open(config).running[ref]?.run,
  snapshot,
  idle: (config) => {
    const cfg = open(config)
    // A stop that is not finished is owed work or a release, so it needs no clause of its own
    return cfg.work.length === 0 && cfg.holds.every((hold) => hold.status === 'held')
  },
  size: sizeOf,
}
