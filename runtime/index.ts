// The runtime: a system, which is the host on the store, the clock and the transport it is given, with the states
// it runs reached by a handle that carries what they take and what they show. It adds nothing a step could tell:
// what it does beyond the host is name things, peers, ports and handles, and hand each to the host's ports.
import { outsideHandler } from '../contract/change.ts'
import { entryPoints } from '../contract/ports.ts'
import { deliveryKey, deliveryToken, type Adapter } from '../contract/ownership.ts'
import type { AnyEvent, Data, Kernel, Limits, Outcome, StepLog, Unit, Value } from '../contract/index.ts'
import {
  peersOf,
  type AllStarts,
  type ArgsDeclared,
  type NetArgsDeclared,
  type ArgsOf,
  type AskEnded,
  type Asks,
  type AskShape,
  type DeclaredArgs,
  type Each,
  type MayLeaveOut,
  type Net,
  type PeerAt,
  type PeersOf,
  type Read,
  type Shape,
  type Shown,
  type StartKey,
  type State,
  type Written,
} from '../door/index.ts'
import type { Delivery } from '../host/delivery.ts'
import { limitOf } from '../host/teardown.ts'
import {
  CommitFailed,
  host,
  type Calls,
  type Clock,
  type Ports,
  type StepEnded,
  type StopOptions,
  type Store,
  type TeardownOptions,
  type Tie,
} from '../host/index.ts'

export {
  CommitFailed,
  type Calls,
  type Clock,
  type Shown,
  type StepEnded,
  type StopOptions,
  type Store,
  type TeardownOptions,
  type Tie,
}

// ---- A handle ----

declare const HANDLE: unique symbol

/** A running state, by its address, carrying its shape, the events it takes and the asks it answers. */
export interface Handle<S extends Shape = Shape, E extends AnyEvent = never, A extends Asks = Asks> {
  readonly ref: string
  readonly [HANDLE]?: { readonly shape: S; readonly takes: (event: E) => void; readonly asks: A }
}

declare const OWNED: unique symbol

/** The address of a state another started, as `address` makes it. */
export type ChildAddress = string & { readonly [OWNED]: true }

/**
 * The handle of a state another started. It is read, sent to and asked as any handle is, and it is its starter's to
 * stop, by a change to what its starter holds: a system's `stop` does not take it.
 */
export type Owned<S extends Shape = Shape, E extends AnyEvent = never, A extends Asks = Asks> = Handle<S, E, A> & {
  readonly [OWNED]: true
}

/** The handle of a state a shape says is started: one of many, or the one, by what runs there. */
export type HandleOf<T> =
  T extends Each<infer X> ? HandleOf<X> : T extends State<infer S, infer E, infer A> ? Handle<S, E, A> : never
/** As `HandleOf`, for the state another started: its starter's to stop. */
type OwnedOf<T> =
  T extends Each<infer X> ? OwnedOf<X> : T extends State<infer S, infer E, infer A> ? Owned<S, E, A> : never

/**
 * Reaches a state by the name its starter declares and the key where it is one of many.
 * Without declared starts, any name and optional key give a handle of no particular state.
 */
export type ChildOf<S> = <K extends StartedName<S>>(name: K, ...key: ChildKey<S, K>) => ChildHandle<S, K>

/** A name `S` says it starts a state under, or any name where it says nothing of what it starts. */
export type StartedName<S> = [keyof AllStarts<S>] extends [never] ? string : keyof AllStarts<S> & string
/**
 * Without declared starts, keep a single optional tuple so forwarding a key or binding the name
 * preserves both call forms under exactOptionalPropertyTypes. A union with [] loses the key on bind.
 * Declared children take the key their start requires. A name typed any can also select a singleton
 * unless a string index signature already determines the key for every name.
 */
export type ChildKey<S, K extends string> = [keyof AllStarts<S>] extends [never]
  ? [key?: string | undefined]
  : | (string extends K ? (string extends keyof AllStarts<S> ? never : []) : never)
    | StartKey<AllStarts<S>[K & keyof AllStarts<S>]>

/**
 * The handle of the state started under `K`: what the shape says runs there, or any state where it says nothing. It
 * is its starter's to stop.
 */
export type ChildHandle<S, K extends string> = [keyof AllStarts<S>] extends [never]
  ? Owned<Shape, AnyEvent, Asks>
  : OwnedOf<AllStarts<S>[K & keyof AllStarts<S>]>

/**
 * What a state must be given to be started: nothing, where its shape marks no field as given, and otherwise every
 * field it marks, an optional one included.
 */
export type Giving<S> = S extends { readonly given: infer G } ? [given: Required<G> | Read<Required<G>>] : []

/** An ask under way, and a promise of how it ends: awaited, it is what `outcome` is. */
export interface Asking<Q extends AskShape = AskShape> extends Promise<AskEnded<Q>> {
  /** How it ends. It always ends: with an answer, or with why there is none. */
  readonly outcome: Promise<AskEnded<Q>>
  /** Whoever asked has gone: the ask is given up, and nothing is sent for it. */
  readonly gone: () => void
}

// ---- What joins two systems ----

/** How something sent from another system came to be sent. */
export interface Sending {
  /** The step of that system that caused it. */
  readonly origin?: Tie
}

/** How an ask came to be sent, and what it is delivered as. */
export interface Delivering extends Sending {
  /**
   * What it was delivered as, which the system's `deliver` is handed: the step the ask begins, and each step the
   * settling of its work begins, are run inside it.
   */
  readonly delivery?: unknown
}

/**
 * One system as another reaches it: it is told, asked, and asked to follow a view. A system gives its own as
 * `port`, and is given another's with `attach`. What goes between two of them is a transport's to carry.
 */
export interface Port {
  readonly tell: (to: string, event: AnyEvent, how?: Sending) => void
  /** Asks, and gives a way to say the asker has gone. `done` is called once. */
  readonly ask: (
    to: string,
    name: string,
    args: unknown,
    progress: (updates: readonly unknown[]) => void,
    done: (outcome: Outcome) => void,
    how?: Delivering,
  ) => () => void
  /** Follows a view, and gives a way to stop. */
  readonly follow: (feature: string, view: string, args: unknown, rows: (rows: unknown) => void) => () => void
}

/** Serves the views states follow: hands `rows` the rows each time it has them, and gives a way to stop. */
export type ViewHost = (feature: string, view: string, args: unknown, rows: (rows: unknown) => void) => () => void

/**
 * A peer: something that is told and never answers. As a function it is given the step that told it, and is called
 * unbound, as every function a program gives is; as a port, the name it was told by and that step, as `origin`, so a
 * full `Port` is a peer too. A port is an object, and its `tell` is called as its method, as `attach` calls a port's.
 */
export type Peer<E extends AnyEvent = AnyEvent> =
  | ((this: void, event: E, tie: Tie) => void)
  | { readonly tell: (to: string, event: E, how?: Sending) => void }

/**
 * The names a system held to `N` gives its peers: those `N` declares, none where it declares no peers, or any where
 * it is held to no net.
 */
export type PeerName<N extends Net> = [N] extends [never] ? string : keyof PeersOf<N> & string

/** What a peer of that name is told, each event as `Read` types it: any event where the system is held to no net. */
export type PeerEvent<N extends Net, K extends string> = [N] extends [never]
  ? AnyEvent
  : PeerAt<N, K>['events'] extends infer E
    ? E extends AnyEvent
      ? Read<E>
      : never
    : never

export interface Defect {
  readonly message: string
  readonly ref?: string
  readonly error?: unknown
}

export interface Options extends Pick<Ports, 'sync' | 'teardown'> {
  /** Removed. Use `volatile` for the nested transaction wrapper or supply a `store`. */
  readonly transact?: never
  /** What this system is called where its steps tie to another's. */
  readonly name?: string
  /** The store its steps commit to. One that says how far it is durable holds each step back until it is. */
  readonly store?: Store
  /**
   * Without a store: declares the runtime's built-in store as volatile, wrapping each whole step in one outer call
   * and each handler in a nested call inside it so a throwing handler rolls back its own unit while leaving earlier
   * handlers of the same step intact. Must support nesting. Outputs leave without waiting for disk.
   */
  readonly volatile?: <T>(this: void, run: () => T) => T
  readonly clock: Clock
  /** Calls what is outside the kernel: work, acquire, update and release. Without it, the host runs them as promises. */
  readonly calls?: Calls
  /**
   * Runs a step inside what an ask was delivered as, by calling `run` there: each step an ask given a delivery
   * begins, and each step the settling of its work begins. What a handler reads of its delivery, a client say, is
   * then the ask's as it prepares and as its work is done.
   */
  readonly deliver?: <T>(this: void, delivery: unknown, run: () => T) => T
  /**
   * Runs something once, at the next frame: `windowFrame(...)` in a window. With it, what each piece of work reports
   * within a frame is one input, so a state, or whoever asked, takes it in one step. Without it, each update is one.
   */
  readonly frame?: (this: void, run: () => void) => void
  /** Serves what its states follow. Without it, a view is followed through a system it is attached to. */
  readonly views?: ViewHost
  readonly onDefect?: (defect: Defect) => void
  /** Each step's log, and the step of another system that caused it where one did. It carries no payload. */
  readonly log?: (step: StepLog, from: Tie | undefined) => void
  readonly trace?: (about: string, line: string) => void
  /** A callback this system was given threw. */
  readonly onFault?: (error: unknown, what: string) => void
  readonly limits?: Partial<Limits>
}

/** What a program's `ask` is given after the name: what it asks with, left out where the ask takes nothing, and how. */
type AskedBy<Q extends AskShape> = [
  args: NoInfer<Read<Written<ArgsOf<Q>>>>,
  progress?: (updates: readonly Q['progress'][]) => void,
  how?: Delivering,
] extends infer Given extends unknown[]
  ? MayLeaveOut<Q> extends true
    ? [] | Given
    : Given
  : never

/**
 * A running set of states. Held to a net `N`, its peers are the ones `N` declares, each told what `N` says it takes;
 * held to none, a peer is any name told any event. A system held to a net is a system, for whatever takes one. Held to
 * a net that declares arguments of `undefined` or `void` alone, each member is refused where it is used, with the fix,
 * as what its `this` must be: so a system made by a factory typed without `system`'s `this` is refused at first use.
 */
export interface System<N extends Net = never> {
  /**
   * Starts a state at an address. `owner` is whose it is, which a drain waits by. A state whose asks, or those of a
   * state its shape starts, declare arguments of `undefined` or `void` alone, as one a generic definition was made
   * into, is refused here, with the fix.
   */
  readonly start: <S extends Shape, E extends AnyEvent, A extends Asks, R = never>(
    this: NetArgsDeclared<N>,
    ref: string,
    state: State<S, E, A, R> & ArgsDeclared<S, A, never, {}, R>,
    ...given: Giving<S>
  ) => Handle<S, E, A>
  /** As `start`, for an owner a drain names. */
  readonly startFor: <S extends Shape, E extends AnyEvent, A extends Asks, R = never>(
    this: NetArgsDeclared<N>,
    owner: string,
    ref: string,
    state: State<S, E, A, R> & ArgsDeclared<S, A, never, {}, R>,
    ...given: Giving<S>
  ) => Handle<S, E, A>
  /**
   * The handle of a state another started, by the state that started it, the name it is declared under and its key
   * where it is one of many. It is typed by what the starter's shape says it starts.
   */
  readonly child: <S extends Shape, E extends AnyEvent, A extends Asks, K extends StartedName<S>>(
    this: NetArgsDeclared<N>,
    of: Handle<S, E, A>,
    name: K,
    ...key: ChildKey<S, K>
  ) => ChildHandle<S, K>
  /**
   * The handle of the state at an address, typed by the definition named with it. At an address `address` made, it
   * is a state another started, and the handle is that starter's.
   */
  readonly at: {
    <S extends Shape, E extends AnyEvent, A extends Asks>(
      this: NetArgsDeclared<N>,
      ref: ChildAddress,
      of?: State<S, E, A>,
    ): Owned<S, E, A>
    <S extends Shape, E extends AnyEvent, A extends Asks>(
      this: NetArgsDeclared<N>,
      ref: string,
      of?: State<S, E, A>,
    ): Handle<S, E, A>
  }
  /**
   * Stops one state an input started, or all of them. It settles, with what was given up, once all is given back, what
   * an earlier stop left under way included: all of it, or what ran at that address where nothing runs there now. A
   * state another started is not taken: it is its starter's to stop.
   *
   * What has not ended `teardown.timeoutMs` after this was asked for, or `withinMs` where that is sooner, is given up
   * on: a defect says so, it is listed in what this gives, and nobody knows that it ended. Whether something exclusive
   * can be used again is for its adapter to say, and not for this list. `stop(undefined, { withinMs })` is a limit on
   * stopping them all. It can settle in the turn in which a cleanup that returned nothing to wait for was called.
   */
  readonly stop: (
    this: NetArgsDeclared<N>,
    of?: Handle<Shape, never> & { readonly [OWNED]?: never },
    options?: StopOptions,
  ) => Promise<readonly string[]>
  /** Stops every state of an owner, and settles as `stop` does once all they had is given back or given up on. */
  readonly drain: (this: NetArgsDeclared<N>, owner: string, options?: StopOptions) => Promise<readonly string[]>
  /**
   * Sends a state an event. It settles once the step the event began has left, so what is read then is what that
   * step left or later; or once it is taken where it began no step; or once the system has closed. What is sent may
   * be what was read from a state, as it is.
   */
  readonly send: <E extends AnyEvent>(
    this: NetArgsDeclared<N>,
    to: Handle<Shape, E>,
    event: NoInfer<Read<E>>,
  ) => Promise<void>
  /**
   * Asks a state. `how` says what it is delivered as, and the step of another system that caused it. Its arguments
   * may be left out where the ask takes nothing, as in every form that asks, and are then `{}`. An ask whose
   * arguments are declared `undefined` or `void` alone is refused by its name: one that takes nothing declares none.
   */
  readonly ask: <A extends Asks, Q extends keyof A & string>(
    this: NetArgsDeclared<N>,
    of: Handle<Shape, never, A>,
    name: Q & DeclaredArgs<A[Q]>,
    ...given: AskedBy<A[Q]>
  ) => Asking<A[Q]>
  /** What a reader sees: the state as of the last step that left, or nothing where none runs there. */
  readonly read: <S extends Shape>(this: NetArgsDeclared<N>, of: Handle<S, never>) => Shown<S> | undefined
  /** Every running state, as of the last step that left. */
  readonly snapshot: (
    this: NetArgsDeclared<N>,
  ) => Readonly<Record<string, { readonly at: string; readonly data: Data }>>
  /** Told the addresses that changed, each time a step that changed any leaves. It gives a way to stop. */
  readonly subscribe: (this: NetArgsDeclared<N>, changed: (refs: readonly string[]) => void) => () => void
  /** This system, as another reaches it. */
  readonly port: Port
  /**
   * Joins another system: what is told to a name no peer has goes to it, and views are followed through it. What
   * work asks of a peer is asked of the first that is joined. One joined twice is told once, and is parted when
   * each join has been taken back, which each can be once.
   */
  readonly attach: (this: NetArgsDeclared<N>, port: Port) => () => void
  /**
   * Names a peer: one the net declares, told what the net says it takes. A name is one peer's: a second is refused.
   * It gives a way to take the name back.
   */
  peer<K extends PeerName<N>>(this: NetArgsDeclared<N>, name: K, peer: Peer<PeerEvent<N, K>>): () => void
  /** Whether nothing is under way and no step is held back. */
  readonly idle: (this: NetArgsDeclared<N>) => boolean
  /**
   * Settles once nothing is in flight, nothing is held back and nothing outside is still to land, but for what was
   * given up on, each of which was reported as a defect.
   */
  readonly settled: (this: NetArgsDeclared<N>) => Promise<void>
  /** Stops the system: what is durable leaves, the rest is dropped, and everything outside is given back. */
  readonly close: (this: NetArgsDeclared<N>, why?: string) => void
  readonly closed: (this: NetArgsDeclared<N>) => boolean
  /** Told once, with why, when the system stops, or at once where it has. It gives a way to stop being told. */
  readonly onClose: (this: NetArgsDeclared<N>, told: (this: void, why: string) => void) => () => void
}

/**
 * The address of a state another started: `<ref>/<name>`, or `<ref>/<name>/<key>` for one of many, with the key's
 * `%` written `%25` and its `/` written `%2F`, as the contract says a kernel makes it.
 */
export const address = (ref: string, name: string, key?: string): ChildAddress =>
  (key === undefined
    ? `${ref}/${name}`
    : `${ref}/${name}/${key.replaceAll('%', '%25').replaceAll('/', '%2F')}`) as ChildAddress

/** What a definition starts on the path `at` its state is on: the root's and each active state's, by name. */
const startsOn = (def: unknown, at: string): readonly (readonly [string, Table])[] => {
  const tables: unknown[] = []
  let state: unknown = def
  for (const name of ['', ...(at === '' ? [] : at.split('.'))]) {
    if (name !== '') state = ((state as { readonly states?: Table } | undefined)?.states ?? {})[name]
    if (typeof state !== 'object' || state === null) break
    tables.push((state as { readonly starts?: unknown }).starts)
  }
  return tables.flatMap((starts) =>
    typeof starts === 'object' && starts !== null
      ? Object.entries(starts).flatMap(([name, entry]) =>
          typeof entry === 'object' && entry !== null ? [[name, entry as Table] as const] : [],
        )
      : [],
  )
}

/**
 * The definition a state another started runs, found by its address from the definition of the state `base` it is
 * under: a name holds no `/`, so the rest of its address is a name that state starts on the path it is on, a key
 * after it where it starts one for each, and so on down.
 */
const startedAt = (def: unknown, base: string, rest: string, read: (ref: string) => Value | undefined): unknown => {
  const cut = rest.indexOf('/')
  const name = cut < 0 ? rest : rest.slice(0, cut)
  const entry = startsOn(def, read(base)?.at ?? '').find(([one]) => one === name)?.[1]
  if (entry === undefined) return undefined
  const here = `${base}/${name}`
  if (entry.each === undefined) return cut < 0 ? entry.state : startedAt(entry.state, here, rest.slice(cut + 1), read)
  if (cut < 0) return undefined
  const after = rest.slice(cut + 1)
  const next = after.indexOf('/')
  return next < 0 ? entry.state : startedAt(entry.state, `${here}/${after.slice(0, next)}`, after.slice(next + 1), read)
}

type Table = Readonly<Record<string, unknown>>

/** An event's type as a message names it, whatever was sent. */
const typeOf = (event: unknown): string => {
  try {
    if (typeof event !== 'object' || event === null) return 'an event'
    const type: unknown = Object.getOwnPropertyDescriptor(event, 'type')?.value
    return typeof type === 'string' ? type : 'an event'
  } catch {
    return 'an event'
  }
}

/** What a definition starts on any path, the root's and every nested state's alike, by name. */
const startsAnywhere = (def: unknown): readonly (readonly [string, Table])[] => {
  if (typeof def !== 'object' || def === null) return []
  const { starts, states } = def as { readonly starts?: unknown; readonly states?: unknown }
  const own =
    typeof starts === 'object' && starts !== null
      ? Object.entries(starts).flatMap(([name, entry]) =>
          typeof entry === 'object' && entry !== null ? [[name, entry as Table] as const] : [],
        )
      : []
  const nested = typeof states === 'object' && states !== null ? Object.values(states).flatMap(startsAnywhere) : []
  return [...own, ...nested]
}

/**
 * Whether the rest of an address, under a state that runs a definition, may name a state it starts: a name it starts
 * on some path, then a key where it starts one for each, and so on down. Whether it runs there now is not asked.
 */
const mayStart = (def: unknown, rest: string): boolean => {
  const [name, ...more] = rest.split('/')
  const entries = startsAnywhere(def).filter(([one]) => one === name)
  return entries.some(([, entry]) => {
    if (entry.each === undefined) return more.length === 0 || mayStart(entry.state, more.join('/'))
    if (more.length === 0) return false
    return more.length === 1 || mayStart(entry.state, more.slice(1).join('/'))
  })
}

/**
 * A volatile store for a system given none, or given `volatile`: one outer call wraps each step, with each
 * handler nested inside it, counting one commit per step that ran at least one handler and letting outputs leave on
 * return. If a handler throws and its nested call fails to roll back (throwing a different error), the outer call is
 * aborted rather than committed and the step ends `unknown`.
 */
const kept = outsideHandler((volatile?: Unit): Store => {
  let commit = 0
  const transact = <T>(run: () => T): T => (volatile ? volatile(outsideHandler(run)) : run())
  return entryPoints<Store>({
    watermark: false,
    step: (run) => {
      let ran = false
      let tainted: { readonly why: unknown } | undefined
      try {
        transact(() => {
          run((inner) => {
            if (tainted !== undefined) throw tainted.why
            ran = true
            let innerThrew: { readonly error: unknown } | undefined
            try {
              return transact(() => {
                try {
                  return inner()
                } catch (error) {
                  innerThrew = { error }
                  throw error
                }
              })
            } catch (error) {
              if (innerThrew !== undefined && !Object.is(error, innerThrew.error)) {
                tainted ??= { why: error }
              }
              throw error
            }
          })
          if (tainted !== undefined) throw tainted.why
        })
      } catch (why) {
        return { kind: 'unknown', why: tainted !== undefined ? tainted.why : why }
      }
      if (ran) commit += 1
      return { kind: 'committed', commit }
    },
    committed: () => commit,
    durable: () => commit,
    watch: () => () => {},
  })
})

/** The system surface accepted by a Vue binding. Only child lookups require `at`. */
export type BindingSource = Pick<System, 'send' | 'subscribe'> & {
  readonly read: (of: { readonly ref: string }) => Partial<Value> | undefined
  readonly at?: (ref: string) => { readonly ref: string }
}
export type Binding = BindingSource & {
  readonly ops: RunOps | undefined
  /** Decorated readers retain a view only while the host snapshot is reachable. */
  readonly views?: WeakMap<Value, Value>
}
interface RunOps {
  readonly key: symbol
  readonly bind: (system: Binding, listener: Subscriber) => BindingSubscription
  readonly run: (ref: string) => number | undefined
  readonly read: (ref: string) => Value | undefined
}

// A binding and its runtime can come from separate installations. Share only the
// private protocol for this version. The owner, run numbers and views stay local.
interface BindingRegistry {
  readonly runOps: WeakMap<Binding | BindingSource['read' | 'send' | 'subscribe'], RunOps>
  readonly targets: WeakMap<object, Target>
  captures?: WeakMap<object, Adapter>
  providerCapture?: Adapter | undefined
  reading: ((owner: RunOps, ref: string) => void) | undefined
}
const protocol = Symbol.for('@apackdev/state/vue/binding/1')
const shared = globalThis as { [protocol]?: BindingRegistry }
const registry: BindingRegistry = (shared[protocol] ??= {
  runOps: new WeakMap(),
  targets: new WeakMap(),
  reading: undefined,
})
const { runOps, targets } = registry

// Only a known runtime method can accept the displayed run directly.
// A decorator or another installation still gets a forwardable handle.
const nativeSends = new WeakMap<
  RunOps,
  {
    send: BindingSource['send']
    deliver: (ref: string, event: AnyEvent, run?: number, delivery?: Delivery, adapter?: Adapter) => Promise<void>
  }
>()

type Subscriber = (refs: readonly string[]) => void
interface BindingSubscription {
  readonly start: () => void
  readonly stop: () => void
}

/** One binding per runtime system, even if two apps use different forwarding wrappers. */
export const bindingKey = (system: Binding): object => system.ops ?? system

/** Use the regular subscription lifetime, but refresh the mirror before any ordinary subscriber reads it. */
export const subscribeBinding = (system: Binding, listener: Subscriber): BindingSubscription => {
  if (system.ops) return system.ops.bind(system, listener)
  let off: (() => void) | undefined
  return entryPoints<BindingSubscription>({
    start: () => {
      off = system.subscribe(outsideHandler(listener))
    },
    stop: () => off?.(),
  })
}

// A decorator may return an entirely new object. Check which runtime it read, even when
// both addresses are empty. Nested attachments restore the enclosing check on return.
export const projectedRead = outsideHandler(
  (system: Binding, ref: string, previous?: Value): Partial<Value> | undefined => {
    const outer = registry.reading
    let crossed = false
    let read = false
    registry.reading = (owner, address) => {
      read = true
      if (owner !== system.ops || address !== ref) crossed = true
    }
    try {
      const value = system.read({ ref })
      if (crossed) throw new Error('A Vue binding must read the original system snapshot at its address')
      return value
    } catch (error) {
      // Recover a failed forwarding hook only before it reads the snapshot.
      // A later throw may be a formatting failure even if the previous view was unchanged.
      if (!read && previous && system.views?.get(previous) === previous) return system.ops?.read(ref)
      throw error
    } finally {
      registry.reading = outer
    }
  },
)

/** Resolve the current methods once per app. Never associate mutable wrapper objects with a runtime. */
export const forBinding = outsideHandler((system: BindingSource): Binding => {
  const { read, send, subscribe, at } = system
  const ops = runOps.get(read) ?? runOps.get(send) ?? runOps.get(subscribe)
  for (const method of [read, send, subscribe]) {
    const owner = runOps.get(method)
    if (owner && owner !== ops) throw new Error('Vue binding methods must come from the same system')
  }
  const binding: Binding = {
    ops,
    read: read.bind(system),
    ...(ops && !runOps.has(read) && { views: new WeakMap<Value, Value>() }),
    send: ops && nativeSends.get(ops)?.send === send ? send : send.bind(system),
    subscribe: runOps.has(subscribe) ? subscribe : subscribe.bind(system),
    ...(at && { at: outsideHandler(at.bind(system)) }),
  }
  // Separately installed v1 readers can look up the injected binding before forwarding a send.
  if (ops) runOps.set(binding, ops)
  return binding
})

// A provider can transform both arguments or forward more than once.
// Only runtime event capture uses the adapter. The provider's own reads
// and those of subscribers still belong to the calling effect.
const forward = outsideHandler(
  (
    system: Binding,
    to: { readonly ref: string },
    event: AnyEvent,
    adapter?: Adapter,
    ops?: RunOps,
    run?: number,
    delivery?: Delivery,
  ): Promise<void> => {
    const previous = registry.providerCapture
    registry.providerCapture = adapter
    try {
      if (!ops) return system.send<AnyEvent>(to, event)
      const { ref } = to
      const send = system.send
      const native = nativeSends.get(ops)
      if (native && native.send === send) return native.deliver(ref, event, run, delivery, adapter)
      // Capture preserves the identity of this empty key through a queue.
      // The actual run, delivery and adapter stay in the weak table.
      const key = deliveryKey()
      targets.set(deliveryToken(key), { ref, owner: ops.key, run, delivery, adapter })
      return Reflect.apply(send, system, [{ ref, [targeted]: key }, event])
    } finally {
      registry.providerCapture = previous
    }
  },
)

// A stand-in may forward the original plain handle even after returning.
export const sendByAddress = (system: Binding, ref: string, event: AnyEvent, adapter: Adapter): Promise<void> => {
  const to = { ref }
  ;(registry.captures ??= new WeakMap()).set(to, adapter)
  return forward(system, to, event, adapter)
}

// A forwarding decorator sees the ordinary send call. Its handle carries the selected run
// through forwarding (including a spread) without adding fields to the user's event.
const targeted = Symbol.for('@apackdev/state/vue/target/1')
interface Target {
  readonly ref: string
  readonly owner: symbol
  readonly run: number | undefined
  readonly delivery: Delivery | undefined
  readonly adapter: Adapter | undefined
}

// The mark may be an own key behind a proxy that refuses symbol reads, or inherited
// or forwarded by a proxy with a different target. Either lookup may be unavailable.
const targetKey = (to: { readonly ref: string; readonly [targeted]?: object }): object | undefined => {
  let inspected = false
  try {
    const own = Object.getOwnPropertyDescriptor(to, targeted)
    if (own?.value !== undefined) return own.value
    inspected = true
  } catch {
    // Try the ordinary read independently.
  }
  try {
    return to[targeted]
  } catch {
    if (!inspected) throw new Error('Cannot verify the system and address of a forwarded handle')
    return undefined
  }
}

export const sendRun = (
  system: Binding,
  { ref }: { readonly ref: string },
  event: AnyEvent,
  run: number | undefined,
  delivery?: Delivery,
  adapter?: Adapter,
): Promise<void> => {
  // An older provider can share the Vue injection key and expose ops without understanding
  // our target mark. Forwarding to it would turn a click for one run into an address-only send.
  const ops = runOps.get(system)
  if (!ops) throw new Error('sendRun requires a system made by runtime() with a compatible Vue binding')
  return forward(system, { ref }, event, adapter, ops, run, delivery)
}

// Check before copying options, including non-enumerable or inherited legacy hooks.
export const checkTransactionOption = (options: object): void => {
  if ('transact' in options) throw new TypeError('Options.transact was removed. Use volatile or provide a store.')
}

// Made out here, of nothing but what it calls: whatever a system gave up on can report to it for ever, and is to keep
// nothing else of the system, nor of its options
const defectsOf = (onDefect: Options['onDefect']) => outsideHandler((told: Defect): void => onDefect?.(told))

/** Makes `system` for a kernel. */
export const runtime = (kernel: Kernel) =>
  outsideHandler(<N extends Net = never>(options: Options): System<N> => {
    checkTransactionOption(options)
    const peers = new Map<string, Peer>()
    /** Each port that is attached, with how many times: it is told once, and parted when each has been taken back. */
    const attached = new Map<Port, number>()
    const defect = defectsOf(options.onDefect)
    const fault = (error: unknown, what: string): void => {
      try {
        options.onFault?.(error, what)
      } catch {
        // What reports a fault has thrown too, and there is nobody left to tell
      }
    }

    const h = host({
      kernel,
      store: options.store ?? kept(options.volatile),
      clock: options.clock,
      ...(options.calls === undefined ? {} : { calls: options.calls }),
      ...(options.deliver === undefined ? {} : { deliver: options.deliver }),
      ...(options.frame === undefined ? {} : { frame: options.frame }),
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(options.limits === undefined ? {} : { limits: options.limits }),
      ...(options.sync === undefined ? {} : { sync: options.sync }),
      ...(options.teardown === undefined ? {} : { teardown: options.teardown }),
      outside: {
        peer: (name, event, tie) => {
          // What a state tells as a peer under the name of a state of this system is told to neither
          if (running(name))
            return defect({
              message: `${name} was told ${typeOf(event)} as a peer, and ${name} is a state of this system`,
            })
          const peer = peers.get(name)
          if (typeof peer === 'function') return peer(event, tie)
          if (peer !== undefined) return peer.tell(name, event, { origin: tie })
          if (attached.size === 0)
            return defect({ message: `${name} was told ${typeOf(event)}, and nothing has that name` })
          for (const port of attached.keys()) port.tell(name, event, { origin: tie })
        },
        ask: (name, ask, args, done, tie, progress) => {
          // A peer that is told never answers, and what answers is a system this one is joined to: the first
          const [port] = attached.keys()
          if (running(name)) {
            done({
              ok: false,
              failure: { kind: 'unavailable', message: `${name} is a state of this system, and no peer` },
            })
            return () => {}
          }
          if (peers.has(name) || port === undefined) {
            done({ ok: false, failure: { kind: 'unavailable', message: `${name} is a peer nothing asks` } })
            return () => {}
          }
          return port.ask(name, ask, args, progress ?? (() => {}), done, { origin: tie })
        },
        view: (feature, view, args, rows) => {
          if (options.views !== undefined) return options.views(feature, view, args, rows)
          const [port] = attached.keys()
          if (port !== undefined) return port.follow(feature, view, args, rows)
          defect({ message: `${feature} ${view} is followed, and nothing serves a view` })
          return () => {}
        },
        runs: (refs) => refs.flatMap(admit),
        defect,
        ...(options.trace === undefined ? {} : { trace: options.trace }),
        ...(options.log === undefined ? {} : { log: options.log }),
        ...(options.onFault === undefined ? {} : { fault: options.onFault }),
      },
    })

    /** An ask, as a caller holds it: its outcome, a way to give it up, and itself to await. */
    const asking = (
      to: string,
      name: string,
      args: unknown,
      progress: ((updates: readonly unknown[]) => void) | undefined,
      how: Delivering | undefined,
    ): Asking<never> => {
      const made = h.ask(to, name, args, {
        ...(progress === undefined ? {} : { progress }),
        ...(how?.origin === undefined ? {} : { caused: how.origin }),
        ...(how?.delivery === undefined ? {} : { delivery: how.delivery }),
      })
      const outcome = made.outcome as Promise<never>
      return Object.assign(
        outcome.then((ended) => ended),
        { outcome, gone: made.gone },
      )
    }

    /** The peers each tracked running state declares, by its address (only for states that declare at least one). */
    const listedPeers = new Map<string, readonly string[]>()
    /** Reverse index: for each peer name, the addresses of tracked states that declare it as a peer, in insertion order. */
    const namedAsPeer = new Map<string, Set<string>>()
    /** The definition each state a caller started ran with, by its address: kept for `named` after stops too. */
    const begun = new Map<string, object>()
    /** Currently running root states started by a caller, kept apart from stopped roots in `begun`. */
    const liveRoots = new Map<string, object>()
    /** Pending starts not yet taken by the kernel, indexed by address so `named` looks up by prefix. */
    const pendingByRef = new Map<string, Set<readonly [string, object]>>()
    const running = (ref: string): boolean => h.ahead(ref) !== undefined

    const removeListed = (ref: string): void => {
      const prev = listedPeers.get(ref)
      if (prev === undefined) return
      listedPeers.delete(ref)
      for (const peerName of prev) {
        const claimers = namedAsPeer.get(peerName)
        if (claimers === undefined) continue
        claimers.delete(ref)
        if (claimers.size === 0) namedAsPeer.delete(peerName)
      }
    }

    const setListed = (ref: string, next: readonly string[]): void => {
      const prev = listedPeers.get(ref)
      if (next.length === 0) {
        if (prev !== undefined) removeListed(ref)
        return
      }
      if (prev !== undefined && prev.length === next.length && prev.every((name, i) => name === next[i])) return
      if (prev !== undefined) {
        const nextSet = new Set(next)
        for (const peerName of prev) {
          if (nextSet.has(peerName)) continue
          const claimers = namedAsPeer.get(peerName)
          if (claimers === undefined) continue
          claimers.delete(ref)
          if (claimers.size === 0) namedAsPeer.delete(peerName)
        }
      }
      listedPeers.set(ref, next)
      for (const peerName of next) {
        let claimers = namedAsPeer.get(peerName)
        if (claimers === undefined) {
          claimers = new Set()
          namedAsPeer.set(peerName, claimers)
        }
        claimers.add(ref)
      }
    }

    // Eagerly drop stopped states from the live root and peer indexes once their stop leaves the gate.
    h.subscribe((refs) => {
      for (const ref of refs) {
        if (running(ref)) continue
        liveRoots.delete(ref)
        removeListed(ref)
      }
    })

    // Each installation shares one subscription per system. A projection or synchronous effect can
    // throw. Finish publishing to the others before reporting the first failure to the host.
    const bindings = new Set<Subscriber>()
    let publication = 0
    h.subscribe((refs) => {
      publication++
      let failure: { error: unknown } | undefined
      for (const publish of bindings) {
        try {
          publish(refs)
        } catch (error) {
          failure ??= { error }
        }
      }
      if (failure) throw failure.error
    })

    /**
     * A name is a state of this system or a peer of it, never both: a state does not run under a name a peer has,
     * or one a running state's definition says is a peer, and its definition names no running state as a peer.
     * What says why it may not run, or nothing where it may.
     */
    const both = (ref: string, state: unknown): string | undefined => {
      if (peers.has(ref)) return `${ref} is a peer of this system, and a name is a state of it or a peer, not both`
      const claimers = namedAsPeer.get(ref)
      if (claimers !== undefined) {
        for (const other of claimers) {
          if (!running(other)) {
            removeListed(other)
            continue
          }
          if (other !== ref) {
            return `${other} says ${ref} is a peer, and a name is a state of this system or a peer, not both`
          }
        }
      }
      for (const name of typeof state === 'object' && state !== null ? peersOf(state) : []) {
        if (name === ref || running(name)) return `${ref} says ${name} is a peer, and ${name} is a state of this system`
      }
      return undefined
    }
    const begin = (
      ref: string,
      state: State<Shape, AnyEvent, Asks>,
      given: readonly unknown[],
      owner?: string,
    ): void => {
      const refused = both(ref, state)
      if (refused !== undefined) throw new Error(refused)
      const start = [ref, state] as const
      let bucket = pendingByRef.get(ref)
      if (bucket === undefined) {
        bucket = new Set()
        pendingByRef.set(ref, bucket)
      }
      bucket.add(start)
      // A start the kernel refuses leaves what runs there, and what this system knows of it, as they were
      h.start(ref, state, given[0] as Data | undefined, owner, (started) => {
        const held = pendingByRef.get(ref)
        if (held !== undefined) {
          held.delete(start)
          if (held.size === 0) pendingByRef.delete(ref)
        }
        if (!started) return
        begun.set(ref, state)
        liveRoots.set(ref, state)
        setListed(ref, peersOf(state))
      })
    }
    /**
     * A state another started is held to the same in each step that changed it, the one that started it first among
     * them, since a state may be started again at the address another ran at. Its start was that step's, so it
     * cannot be refused: it is a defect, and the state a caller started that it is under is stopped, before anything
     * else is taken. What it gives is that state, or nothing where it may run.
     */
    const admit = (ref: string): readonly string[] => {
      // A state a caller started is under none that runs: it was held to this as it was started.
      // Match only prefixes of `ref` by its `/` segments (O(depth of ref), independent of total roots).
      let top: string | undefined
      let topState: object | undefined
      for (let slash = ref.indexOf('/'); slash !== -1; slash = ref.indexOf('/', slash + 1)) {
        const prefix = ref.slice(0, slash)
        const found = liveRoots.get(prefix)
        if (found === undefined) continue
        if (!running(prefix)) {
          liveRoots.delete(prefix)
          continue
        }
        top = prefix
        topState = found
        break
      }
      if (top === undefined || topState === undefined) return []
      const state = startedAt(topState, top, ref.slice(top.length + 1), h.ahead)
      const refused = both(ref, state)
      if (refused === undefined) {
        setListed(ref, typeof state === 'object' && state !== null ? peersOf(state) : [])
        return []
      }
      defect({ message: `${refused}, so ${top}, which it runs under, is stopped`, ref })
      return [top]
    }

    /**
     * Whether a state could ever have run at an address: one an input started, now or before, or one a state started
     * there may start, by the definition the kernel took there. A start the kernel has yet to take counts as well, until
     * it is taken. A send or a stop to such an address while nothing runs there is no defect, since a handle names a
     * place and what ran there may have stopped or may not have started yet.
     */
    const named = (ref: string): boolean => {
      if (begun.has(ref) || pendingByRef.has(ref)) return true
      for (let slash = ref.indexOf('/'); slash !== -1; slash = ref.indexOf('/', slash + 1)) {
        const top = ref.slice(0, slash)
        const rest = ref.slice(slash + 1)
        const started = begun.get(top)
        if (started !== undefined && mayStart(started, rest)) return true
        const queued = pendingByRef.get(top)
        if (queued !== undefined) {
          for (const [, state] of queued) if (mayStart(state, rest)) return true
        }
      }
      return false
    }
    /** A program's send or stop to an address no state could ever have run at is a defect that names it. */
    const unnamed = (ref: string, what: () => string): boolean => {
      // A closed system takes nothing, and says so as it does for any address
      if (h.closed() || running(ref) || named(ref)) return false
      defect({ message: `${ref} was ${what()}, and no state was ever started there or could be`, ref })
      return true
    }

    // Isolate the public call before reading handles or delivery options:
    // checking an address may invoke outside code without starting a host turn.
    const port = entryPoints<Port>({
      tell: (to, event, how) => {
        void h.send(to, event, how?.origin).catch(() => {})
      },
      ask: (to, name, args, progress, done, how) => {
        const made = asking(to, name, args, progress, how)
        // `done` is another system's or a transport's: one that throws is a fault, and ends nothing
        void made.outcome.then(done).catch((error: unknown) => fault(error, 'done'))
        return made.gone
      },
      follow: (feature, view, args, rows) => {
        if (options.views !== undefined) return outsideHandler(options.views(feature, view, args, outsideHandler(rows)))
        defect({ message: `${feature} ${view} was asked of a system that serves no view` })
        return () => {}
      },
    })

    const deliver = (ref: string, event: AnyEvent, run?: number, delivery?: Delivery, adapter?: Adapter) =>
      unnamed(ref, () => `sent ${adapter ? adapter.untracked(() => typeOf(event)) : typeOf(event)}`)
        ? Promise.resolve()
        : h.send(ref, event, undefined, run, delivery, adapter)
    const made = entryPoints<System<N>>({
      start: (ref, state, ...given) => {
        begin(ref, state as unknown as State<Shape, AnyEvent, Asks>, given)
        return { ref }
      },
      startFor: (owner, ref, state, ...given) => {
        begin(ref, state as unknown as State<Shape, AnyEvent, Asks>, given, owner)
        return { ref }
      },
      at: (ref: string) => ({ ref }) as never,
      child: ((of: Handle<Shape, never>, name: string, key?: string) => ({
        ref: address(of.ref, name, key),
      })) as never,
      stop: (of, limit) => {
        // Nothing can have run there, so nothing is waited for. A limit that is none is an error all the same
        if (of !== undefined && unnamed(of.ref, () => 'stopped')) {
          limitOf(limit, 0)
          return Promise.resolve([])
        }
        return h.stop(of?.ref, limit)
      },
      drain: h.drain,
      send: (to, event) => {
        const ref = to.ref
        const key = targetKey(to)
        const target = key && targets.get(deliveryToken(key))
        if (key && (target?.owner !== ops.key || target.ref !== ref))
          throw new Error('A Vue binding must forward a send to its original system and address')
        const adapter = target?.adapter ?? registry.captures?.get(to) ?? registry.providerCapture
        return deliver(ref, event, target?.run, target?.delivery, adapter)
      },
      ask: (of, name, ...given) =>
        asking(
          of.ref,
          name,
          given.length > 0 ? given[0] : {},
          given[1] as ((updates: readonly unknown[]) => void) | undefined,
          given[2],
        ),
      read: ({ ref }) => {
        registry.reading?.(ops, ref)
        return h.read(ref) as never
      },
      snapshot: h.snapshot,
      subscribe: h.subscribe,
      port,
      attach: (other) => {
        attached.set(other, (attached.get(other) ?? 0) + 1)
        let parted = false
        return () => {
          if (parted) return
          parted = true
          const left = (attached.get(other) ?? 1) - 1
          if (left > 0) attached.set(other, left)
          else attached.delete(other)
        }
      },
      peer: (name: string, peer: Peer) => {
        if (peers.has(name)) throw new Error(`${name} is a peer already, and a name is one peer's`)
        if (running(name))
          throw new Error(`${name} is a state of this system, and a name is a state of it or a peer, not both`)
        peers.set(name, peer)
        return () => {
          if (peers.get(name) === peer) peers.delete(name)
        }
      },
      idle: h.idle,
      settled: h.settled,
      close: (why) => h.close(why ?? 'the system was closed'),
      closed: h.closed,
      onClose: h.onClose,
    })
    const ops: RunOps = {
      key: Symbol('runtime'),
      bind: (system, listener) => {
        // Only the mirror runs early. A wrapper can forward through a different callback and register
        // ordinary subscribers of its own. Keep their usual order and publish once per host notification.
        let seen = publication
        const publish: Subscriber = outsideHandler((refs) => {
          if (seen === publication || !bindings.has(publish)) return
          seen = publication
          listener(refs)
        })
        let off: (() => void) | undefined
        return entryPoints<BindingSubscription>({
          start: () => {
            bindings.add(publish)
            if (system.subscribe !== h.subscribe) off = system.subscribe(publish)
          },
          stop: () => {
            bindings.delete(publish)
            off?.()
          },
        })
      },
      run: h.run,
      read: h.read,
    }
    nativeSends.set(ops, { send: made.send, deliver })
    runOps.set(made.subscribe, ops)
    runOps.set(made.read, ops)
    runOps.set(made.send, ops)
    return made
  })
