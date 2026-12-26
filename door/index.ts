// The typed door: a definition written against the shape of its data, its events and its asks, checked by the
// compiler and handed on as the contract's plain definition. Nothing here is known to a kernel: what the types
// refuse is refused before there is anything to run.
import {
  type Answered,
  type AnswerScope as AnswerScopePlain,
  type AskFailure,
  type AnyEvent,
  answered as answeredPlain,
  builderTable,
  type Cancellation,
  define,
  detached,
  type Def,
  type Forwarded,
  given as contractGiven,
  noArgs,
  type Peer,
  type Root,
  type Prepared,
  prepared as preparedPlain,
  type Refusal,
  type StepScope,
  type Time,
  type Value,
  type WorkFailure,
  type WorkScope,
} from '../contract/index.ts'
import { executing, compositionKey, standalone, outsideHandler } from '../contract/change.ts'
import { refusedName } from '../contract/result.ts'
import { workEntry, wrapWork } from '../contract/work.ts'
import { askLoad, deferring, forms, isTable, pendingWork } from './forms.ts'
import {
  standing,
  type ArgsGiven,
  type StartGiven,
  type Asking,
  type Circling,
  type HoldGiven,
  type KeyOf,
  type KeysField,
  type Nameable,
  type Unwritten,
} from './from.ts'
import type { PlainDeclared } from './plain.ts'
import type { Declared, Givable, Read } from './read.ts'
import type { Refused, Unshadowed } from './shadow.ts'

export type { Read } from './read.ts'
export type { Refused } from './shadow.ts'

// ---- What a definition is written against ----

/** One ask: what it is given, what it answers, and the kinds it may refuse as. */
export interface AskShape {
  /**
   * What it is given. An ask that takes nothing declares none, and is handed `{}`: arguments of `undefined` or `void`
   * alone are refused where they are declared (`ArgsDeclared`).
   */
  readonly args?: unknown
  readonly answer: unknown
  /** The kinds it may refuse as: their names, or each with the fields a refusal of that kind carries. */
  readonly refuses?: string | Readonly<Record<string, object>>
  /**
   * What its work may report to whoever asked, while it runs, read as `Required` reads it: marking it optional adds
   * no `undefined`, and a type that includes `undefined`, or is `unknown` or `any`, is reported as declared,
   * `undefined` included. An ask that names none, or names only `undefined`, reports nothing.
   */
  readonly progress?: unknown
}
export type Asks = Readonly<Record<string, AskShape>>

/**
 * The shape of a state: the fields it starts with a value for, the fields whoever enters it must give, the states
 * inside it, and the one of them it starts in where that is always the same one.
 */
export interface Shape {
  readonly data?: object
  readonly given?: object
  readonly states?: Readonly<Record<string, Shape>>
  /** The state it starts in. A shape that names it is held to it, and a move into it gives that state's fields only. */
  readonly initial?: string
  /** What its own work, a `write` or a `run`, reports while it runs. A state that names none has work that reports nothing. */
  readonly progress?: unknown
  /** What it reports to the state that started it. A state that names none reports nothing. */
  readonly reports?: AnyEvent
  /**
   * The states it starts, by the name each is declared under: the state, or `Each<state>` for one of it for each key.
   * A shape that names them says all of them, and `child` gives each as what it is.
   */
  readonly starts?: Readonly<Record<string, AnyState | Each<AnyState>>>
  /** The work its handlers call, by name. A state whose shape names none calls nothing. */
  readonly calls?: Readonly<Record<string, CallShape>>
  /** Its timers, by name. A state whose shape names none sets none. */
  readonly arms?: Readonly<Record<string, ArmShape>>
  /** Its standing reads a handler may launch again, by name. A read the shape does not name is not launched again. */
  readonly loads?: Readonly<Record<string, LoadShape>>
  /**
   * What its holds lend to work, by name: the type of the handle each acquires. Its own work and that of the states
   * inside it borrow it with `use`. A hold the shape does not name is held as any other, and `use` does not name it.
   */
  readonly holds?: object
}

/**
 * A call, as a shape names it: one at a time (`single`), one at a time for each key (`each`), or as many as are
 * called (`many`); written bare where it is called with nothing, and as `{ single: In }` where it is called with `In`.
 */
export type CallShape =
  | 'single'
  | 'each'
  | 'many'
  | { readonly single: unknown }
  | { readonly each: unknown }
  | { readonly many: unknown }

/**
 * A timer, as a shape names it: one (`single`) or one for each key (`each`). Written bare, it declares how long it
 * waits; as `{ single: 'at arm' }`, each setting of it says.
 */
export type ArmShape = 'single' | 'each' | { readonly single: 'at arm' } | { readonly each: 'at arm' }

/** A standing read, as a shape names it: one, or one for each key its `each` gives. */
export type LoadShape = 'single' | 'each'

type None = Record<never, never>

declare const EACH: unique symbol
/** In a shape's `starts`: one state of `T` for each key, where `T` alone is the one. Nothing is ever one. */
export interface Each<T extends AnyState> {
  readonly [EACH]: T
}

/** Any state, as something another starts and a reader reads. */
export type AnyState = State<Shape, AnyEvent, Asks>
/** The shape a state was defined against. */
export type ShapeOf<T> = T extends State<infer S, AnyEvent, Asks, unknown> ? S : never
/** The events a state takes. */
export type EventsOf<T> = T extends State<Shape, infer E, Asks, unknown> ? E : never
/** The asks a state answers. */
export type AsksOf<T> = T extends State<Shape, AnyEvent, infer A, unknown> ? A : never

// ---- What a state can reach ----

/**
 * What a state can reach by name: the states of its own system, which it tells and its work asks; the peers of its
 * system, which it tells and, where one says what it answers, its work asks; and the views it follows, by feature
 * and then by name.
 */
export interface Net {
  readonly here: Readonly<Record<string, { readonly events: AnyEvent; readonly asks?: Asks }>>
  readonly peers?: Readonly<Record<string, { readonly events: AnyEvent; readonly asks?: Asks }>>
  /** Each view's arguments and rows. A view that takes nothing declares no `args`, as an ask does. */
  readonly views: Readonly<
    Record<string, Readonly<Record<string, { readonly args?: unknown; readonly rows: unknown }>>>
  >
}

/**
 * The peers a net declares, whether its `peers` is written optional or not: none where it says nothing of them, and
 * none where it can only be left out.
 */
export type PeersOf<N extends Net> = [NonNullable<N['peers']>] extends [never] ? None : NonNullable<N['peers']>
/** The peer named `K`, as a net declares one: nothing where it declares no peer of that name. */
export type PeerAt<N extends Net, K> = K extends keyof PeersOf<N>
  ? PeersOf<N>[K] extends infer P extends { readonly events: AnyEvent; readonly asks?: Asks }
    ? P
    : never
  : never

declare const NET: unique symbol
/** A root shape that says what its states can reach. One that does not is held to nothing: any name, any event. */
type In<S, N extends Net> = S & { readonly [NET]?: N }
type NetOf<R> = R extends { readonly [NET]?: infer N extends Net } ? N : never

declare const STARTED: unique symbol
/**
 * What `child` gives carries of the state the shape says runs there: its shape, its events, its asks, and the name it
 * is started under.
 */
interface Carries<S extends Shape, E extends AnyEvent, A extends Asks, N extends string> {
  readonly [STARTED]: { readonly shape: S; readonly events: E; readonly asks: A; readonly name: N }
}

/**
 * A state another started, as `child` gives it, in a net and outside one alike: its address, held apart from text,
 * and the shape, the events and the asks of the state the shape says runs there, with the name it is started under.
 * Text is never one: only `child` makes one. One whose starter's shape says nothing of it takes any event, answers any
 * ask, and reading it gives any value.
 */
export interface Started<
  S extends Shape = Shape,
  E extends AnyEvent = AnyEvent,
  A extends Asks = Asks,
  N extends string = string,
> extends Carries<S, E, A, N> {
  readonly started: string
}

/**
 * What a reader is shown of a state: where it is, the fields of the states on the way there, frozen through, so
 * nothing of them is written at any depth, and what the calls, reads and timers its shape names have in flight.
 */
export type Shown<S> = ([Paths<S>] extends [never]
  ? { readonly at: ''; readonly data: Read<DataAt<S, ''>> }
  : { [P in Paths<S>]: { readonly at: P; readonly data: Read<DataAt<S, P>> } }[Paths<S>]) &
  InFlight<S>

/** Whether `S` is the bare `Shape`, which says nothing of a state. */
type Bare<S> = (<X>() => X extends S ? 1 : 2) extends <X>() => X extends Shape ? 1 : 2 ? true : false

/**
 * What `read` gives of what it is handed where something runs there: a started state's value, as the shape that
 * started it says, or any value where it says nothing or the address is text.
 */
export type ReadOf<T> =
  T extends Carries<infer S, AnyEvent, Asks, string> ? (Bare<S> extends true ? Value : Shown<S>) : Value

/**
 * `K` where it is one name. One of several is refused: the event would be held to what any of them takes, and the
 * state told is only one of them.
 */
type Single<K> = [K] extends [Meet<K>] ? K : never

/** Every name a net has: a state of its system or a peer of it. */
type NameIn<N extends Net> = (keyof N['here'] | keyof PeersOf<N>) & string
/** What the state or the peer named `K` is: its events and the asks it answers. */
type Named<N extends Net, K> = K extends keyof N['here'] ? N['here'][K] : PeerAt<N, K>

/** Tells a state of this system or a peer of it an event. Nobody waits. */
type Tell<N extends Net> = [N] extends [never]
  ? {
      /** A state this one started takes what the shape that started it says it takes. */
      <CE extends AnyEvent>(to: Started<Shape, CE, Asks>, event: NoInfer<Read<CE>>): void
      /** Anything else, by its address or as a peer, takes any event. */
      <T extends string | Peer>(to: T, event: AnyEvent): void
    }
  : {
      /** By its name, whichever it is: a state of this system, or a peer of it. */
      <K extends NameIn<N>>(to: Single<K>, event: Read<Named<N, K>['events']>): void
      <K extends keyof PeersOf<N> & string>(to: { readonly peer: Single<K> }, event: Read<PeerAt<N, K>['events']>): void
      /** A state this one started takes what the shape that started it says it takes. */
      <CE extends AnyEvent>(to: Started<Shape, CE, Asks>, event: NoInfer<Read<CE>>): void
    }

type AsksNamed<N extends Net, K> = Named<N, K> extends { readonly asks: infer A extends Asks } ? A : None
/** An ask of a table of them, as the shape it is. */
type Shaped<Q> = Q extends AskShape ? Q : never
/**
 * What an ask or a view is given, as it declares it: its `args`, and `{}` where it declares none, the value every
 * asker hands it then. An answer to one that declares none reads no field of it, since it has none.
 */
export type ArgsOf<Q> = Q extends unknown ? ('args' extends keyof Q ? Required<Q>['args' & keyof Q] : {}) : never
/**
 * Whether what an ask or a view is given may be left out, the same for every form that asks: where `{}` is a value of
 * its arguments, as of none declared, of `{}` and of an object whose every field may be left out. Left out, the asker
 * hands `{}`. Everywhere else they are written, a union with `undefined` included, since `{}` is no value of it.
 */
export type TakesNothing<Args> = {} extends Args ? true : false
/**
 * What is written in an ask's place for its arguments: what they are, with `void` read as `undefined`. A place that
 * takes `void` may be left out where it stands last, so without this, arguments of text or `void`, which `{}` is no
 * value of, could be left out and handed `{}`.
 */
export type Written<Args> = Args extends void ? undefined : Args

/** What declaring arguments of `undefined` or `void` alone is refused with: the fix. */
export type NoArgs = 'an ask or a view that takes nothing declares no `args`'
/**
 * Whether arguments are `undefined` or `void` and nothing else, or both, which no ask or view declares: one that takes
 * nothing declares no `args`. `undefined` is a value of `void`, so this asks of `void` alone. `never` and `any` are
 * neither.
 */
type Undeclared<Args> = 0 extends 1 & Args
  ? false
  : [Args] extends [never]
    ? false
    : [Args] extends [void]
      ? true
      : false
/**
 * Whether an ask or a view declares arguments of `undefined` or `void` alone, in any member of it where its shape is a
 * union, each member being an ask of its own.
 */
type UndeclaredAsk<Q> = true extends (Q extends unknown ? Undeclared<ArgsOf<Q>> : never) ? true : false
/** `true` where there are no names, and `never` where there are. */
type NoneOf<Names> = [Names] extends [never] ? true : never
/**
 * `Refusal` where there are names to refuse, and `unknown` where there are none. Where the names hang on a type
 * parameter not yet known, as in a definition generic over its asks or its net, the compiler relates a value to the
 * branches that could hold whatever the parameter turns out to be, and the refusal's cannot, since the parameter could
 * be one with no names to refuse; so a generic definition is held to nothing until it is made concrete, and a value
 * of it is refused wherever its asks are then named, as each place below does.
 */
type HeldToFix<Names, Refusal> = [NoneOf<Names>] extends [never] ? Refusal : unknown
/** Where an ask is named, a refusal that names the fix if its arguments are declared `undefined` or `void` alone. */
export type DeclaredArgs<Q> = HeldToFix<UndeclaredAsk<Q> extends true ? NoArgs : never, Refused<NoArgs>>
/**
 * Whether an ask's arguments may be left out where it is asked: where it takes nothing, and where its name is refused
 * for arguments of `undefined` or `void` alone, so that the refusal, which names the fix, is what the compiler says.
 */
export type MayLeaveOut<Q> = TakesNothing<ArgsOf<Q>> extends true ? true : UndeclaredAsk<Q>
/** The names, each after `P`, of the asks or views of a table that declare their arguments `undefined` or `void`. */
type UndeclaredIn<A, P extends string = ''> = {
  [K in keyof A & string]: UndeclaredAsk<A[K]> extends true ? `${P}${K}` : never
}[keyof A & string]
/** The state started under a name, one of many or the one. */
type StartedState<T> = T extends Each<infer X> ? X : T
/** Whether `T` is one of `Seen`, as a type and not only as a value of one. */
type SeenIn<T, Seen> = true extends (
  Seen extends unknown ? ((<V>() => V extends T ? 1 : 2) extends <V>() => V extends Seen ? 1 : 2 ? true : false) : never
)
  ? true
  : false
/**
 * Every name, each after `P`, of an ask declaring arguments of `undefined` or `void` alone, of the states a table of
 * starts `T` starts and of those they start in turn, as each one's shape says, however deep. A shape met again on the
 * way, as a state that starts its own kind does, is not read again (`Seen`).
 */
type UndeclaredStarted<T, P extends string = '', Seen = never> = {
  [K in keyof T & string]: StartedState<T[K]> extends infer X
    ? | UndeclaredIn<AsksOf<X>, `${P}${K}.`>
      | `${P}${K}.${RefusedOf<X>}`
      | (SeenIn<ShapeOf<X>, Seen> extends true
          ? never
          : UndeclaredStarted<AllStarts<ShapeOf<X>>, `${P}${K}.`, Seen | ShapeOf<X>>)
    : never
}[keyof T & string]
/**
 * What a definition `D` says it starts, wherever in it, as the states its `starts` built, each carrying what it is
 * refused for: what its shape may not say, where the shape says nothing of what it starts.
 */
type DefinedStarts<D> =
  | (D extends { readonly starts: (...given: never) => infer B }
      ? { readonly [K in keyof B]: B[K] extends BuiltStart<infer C, infer R> ? Refusing<StartedState<C>, R> : never }
      : never)
  | (D extends { readonly states: infer T } ? { [K in keyof T]: DefinedStarts<T[K]> }[keyof T] : never)
/** The asks a state of a net or a peer of it answers: none where it says none. */
type AsksIn<T> = T extends { readonly asks?: infer A } ? A : None
/** Every name a net declares an ask or a view under whose arguments are `undefined` or `void` alone. */
type UndeclaredInNet<N extends Net> =
  | { [K in keyof N['here'] & string]: UndeclaredIn<AsksIn<N['here'][K]>, `${K}.`> }[keyof N['here'] & string]
  | { [K in keyof PeersOf<N> & string]: UndeclaredIn<AsksIn<PeersOf<N>[K]>, `${K}.`> }[keyof PeersOf<N> & string]
  | { [F in keyof N['views'] & string]: UndeclaredIn<N['views'][F], `${F}.`> }[keyof N['views'] & string]
/** A field named for the fix that no value has, holding `Names`, where there are any. */
type NamedForFix<Names> = HeldToFix<Names, { readonly [W in NoArgs]: Names }>
/**
 * What a net named outright, as `system<N>()` names it, is held to where it declares arguments of `undefined` or `void`
 * alone: the field `ArgsDeclared` holds a definition to, holding each ask or view of its states, its peers and its
 * views that does. `unknown` where none does, and where the net is not yet known (`HeldToFix`).
 */
export type NetArgsDeclared<N extends Net> = NamedForFix<UndeclaredInNet<N>>
/**
 * What a definition is held to where it declares arguments of `undefined` or `void` alone: a field named for the fix
 * that no definition has, holding each ask or view that does. They are refused wherever they are declared: the asks
 * the state answers (`A`), those of each state its shape says it starts (`S`) or its definition starts (`D`), where its
 * shape says nothing of it, and those they start in turn however deep, and those of each state and peer of its net,
 * with its views (`N`), and those a state `state` or `defineNet` made carries (`R`), which a state whose `R` is
 * `unknown` or `any` does not say (`Untold`). `unknown` where none does, and where they are not yet known
 * (`HeldToFix`).
 */
export type ArgsDeclared<S, A, N extends Net = never, D = {}, R = never> = NamedForFix<
  UndeclaredNames<S, A, N, D> | NamesIn<R>
> &
  Untold<R>
/**
 * What a state is held to where its `R` is neither of the two forms `state` and `defineNet` give it, `never` or a
 * record of the names it is refused for, which one check reads, `never` being assignable to a record, and `undefined`
 * beside them, which is how an `R` is read where an optional property takes it (without `exactOptionalPropertyTypes`):
 * `unknown`, `any`, `{}`, `object` or any other type a made `R` is assignable to says nothing of what it is refused
 * for, so it is held to a field named for the fix, which no state has. Read apart from the names, so that a state whose
 * asks are not yet known is held to it.
 */
export type Untold<R> = unknown extends R
  ? { readonly [W in UntoldFix]: true }
  : [R] extends [{ readonly names: string } | undefined]
    ? unknown
    : { readonly [W in UntoldFix]: true }
/** The fix `Untold` names. */
export type UntoldFix = 'a state typed to say nothing of what it is refused for: start it as `state` made it'
/** The names an `R` a state carries holds. */
type NamesIn<R> = unknown extends R ? never : R extends { readonly names: infer X extends string } ? X : never
/** The names `ArgsDeclared` refuses a definition for, which what `state` and `defineNet` make carries (`State`'s `R`). */
export type UndeclaredNames<S, A, N extends Net = never, D = {}> = UndeclaredWith<S, A, N, DefinedStarts<D>>
/**
 * What `state` and `defineNet` make carries as `State`'s `R`: nothing where a definition of shape `S`, asks `A` and
 * net `N`, that built the tables of starts `B`, is refused for no name, and otherwise the names, as a record. A record
 * and not the names alone, so that where they hang on a type parameter it is still not nothing: a state made generic is
 * refused where it is taken as a state refused for nothing until they are known.
 */
export type ArgsRefused<S, A, N extends Net, B> = [UndeclaredWith<S, A, N, B>] extends [never]
  ? never
  : { readonly names: UndeclaredWith<S, A, N, B> }
/** The names `UndeclaredNames` gives, of the tables of starts `B` a definition built. */
type UndeclaredWith<S, A, N extends Net, B> =
  | UndeclaredIn<A>
  | UndeclaredStarted<AllStarts<S>, '', S>
  | (B extends unknown ? UndeclaredStarted<B, '', S> : never)
  | UndeclaredInNet<N>
/**
 * What work's `ask` is given after the name: the ask's arguments, which may be left out where it takes nothing, and
 * a progress. What is written is a value of them, so `undefined` is written only where they take it.
 */
type AskGiven<Q, P> =
  MayLeaveOut<Q> extends true
    ? [] | [args: Read<Written<ArgsOf<Q>>>, progress?: (this: void, updates: readonly P[]) => void]
    : [args: Read<Written<ArgsOf<Q>>>, progress?: (this: void, updates: readonly P[]) => void]
type AsksOfPeer<N extends Net, K extends keyof PeersOf<N>> = PeersOf<N>[K] extends {
  readonly asks: infer A extends Asks
}
  ? A
  : None
/**
 * What work watches to learn it was dropped: an `AbortSignal` where the program is compiled against one, as it is
 * wherever it runs, and what every signal has where it is not.
 */
export type Dropped = typeof globalThis extends { readonly AbortSignal: { readonly prototype: infer S } }
  ? S
  : WorkScope['signal']

/** An ask's refusals by kind, with what each carries: nothing, where only the kinds were named. */
type Refusals<Q> = Q extends { readonly refuses: infer R }
  ? [R] extends [string]
    ? { readonly [K in R]: None }
    : R
  : None
type Refuses<Q> = keyof Refusals<Q> & string
/** What `refuse` is given beside the kind and the message: the fields that kind carries, where it carries any. */
type RefusalData<D> = [keyof D] extends [never] ? [] : None extends D ? [data?: D] : [data: D]

/**
 * How an ask ends that nothing answered: its handler or its work `failed`; the work that asked ended, so it was
 * `abandoned`; nothing answers under that name, so it is `unavailable`; whoever asked has `gone`; or its system
 * stopped before it was answered, `unconfirmed`, or `lost` what it was built on.
 */
export type Unanswered = 'failed' | 'abandoned' | 'unavailable' | 'gone' | 'unconfirmed' | 'lost'

/** Why an ask of `Q` has no answer: a refusal of a kind it declares, with what that kind carries, or none came. */
export type AskFailed<Q extends AskShape = AskShape> =
  | {
      readonly [K in Refuses<Q>]: { readonly kind: K; readonly message: string } & Readonly<Refusals<Q>[K]>
    }[Refuses<Q>]
  | (AskFailure & { readonly kind: Unanswered })

/** How an ask ends for whoever made it: its answer, or why there is none. */
export type AskEnded<Q extends AskShape> =
  | { readonly ok: true; readonly value: Q['answer'] }
  | { readonly ok: false; readonly failure: AskFailed<Q> }

/**
 * Asks a state of this system, a peer of it, or a state its own started. The ask is given up when the work that
 * made it ends or is dropped.
 */
type Ask<N extends Net> = [N] extends [never]
  ? {
      /** A state this one started answers what the shape that started it says it answers. */
      <CA extends Asks, Q extends keyof CA & string>(
        to: Started<Shape, AnyEvent, CA>,
        name: Q & DeclaredArgs<CA[Q]>,
        ...given: AskGiven<CA[Q], ProgressOf<CA[Q]>>
      ): PromiseLike<AnsweredBy<CA, Q>>
      /** Anything else, by its address or as a peer, answers any ask. */
      <T extends string | Peer>(
        to: T,
        name: string,
        args: unknown,
        progress?: (updates: readonly unknown[]) => void,
      ): ReturnType<WorkScope['ask']>
    }
  : {
      /** By its name, whichever it is: a state of this system, or a peer of it. */
      <K extends NameIn<N>, Q extends keyof AsksNamed<N, K> & string>(
        to: Single<K>,
        name: Q,
        ...given: AskGiven<AsksNamed<N, K>[Q], ProgressOf<AsksNamed<N, K>[Q]>>
      ): PromiseLike<AskEnded<Shaped<AsksNamed<N, K>[Q]>>>
      <K extends keyof PeersOf<N> & string, Q extends keyof AsksOfPeer<N, K> & string>(
        to: { readonly peer: Single<K> },
        name: Q,
        ...given: AskGiven<AsksOfPeer<N, K>[Q], ProgressOf<AsksOfPeer<N, K>[Q]>>
      ): PromiseLike<AskEnded<Shaped<AsksOfPeer<N, K>[Q]>>>
      /**
       * A state this one started answers what the shape that started it says it answers. One that shape says
       * nothing of answers any name, with an answer that is unknown, and may refuse as any kind.
       */
      <CA extends Asks, Q extends keyof CA & string>(
        to: Started<Shape, AnyEvent, CA>,
        name: Q & DeclaredArgs<CA[Q]>,
        ...given: AskGiven<CA[Q], ProgressOf<CA[Q]>>
      ): PromiseLike<AnsweredBy<CA, Q>>
    }
/** How an ask of a started state ends: as its shape says, or, where nothing says what it answers, with anything. */
type AnsweredBy<CA extends Asks, Q extends keyof CA> = string extends keyof CA
  ? { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly failure: AskFailure }
  : AskEnded<Shaped<CA[Q]>>
type Own<S> = (S extends { readonly data: infer D } ? D : None) & Given<S>
/** The fields a state must be given. Each is given, so one its shape writes with a `?` is read as written without. */
type Given<S> = S extends { readonly given: infer G } ? Required<G> : None
type Sub<S, K> = S extends { readonly states: infer T } ? (K extends keyof T ? T[K] : never) : never
type Names<S> = S extends { readonly states: infer T } ? keyof T & string : never
type Join<H extends string, K extends string> = H extends '' ? K : `${H}.${K}`

/** Every state under `S`, as the path to it. */
export type Paths<S> = S extends { readonly states: infer T }
  ? { [K in keyof T & string]: K | `${K}.${Paths<T[K]>}` }[keyof T & string]
  : never

/** The fields of the states on the path `P` under `S`, `S`'s own included. */
export type DataAt<S, P extends string> = Own<S> &
  (P extends '' ? None : P extends `${infer K}.${infer Rest}` ? DataAt<Sub<S, K>, Rest> : DataAt<Sub<S, P>, ''>)

/** What must be given to enter every state on `P` below `S`. */
type GivenAlong<S, P extends string> = P extends ''
  ? None
  : P extends `${infer K}.${infer Rest}`
    ? Given<Sub<S, K>> & GivenAlong<Sub<S, K>, Rest>
    : Given<Sub<S, P>>

/**
 * What a handler of the state at `H` must give to move to `P`: the fields marked as given of every state the move
 * enters. A state the two paths share is not entered, but for the last of `P`, which is entered again.
 */
type Entered<S, P extends string, H extends string> = P extends `${infer K}.${infer Rest}`
  ? H extends `${K}.${infer Below}`
    ? Entered<Sub<S, K>, Rest, Below>
    : H extends K
      ? GivenAlong<Sub<S, K>, Rest>
      : GivenAlong<S, P>
  : GivenAlong<S, P>

/**
 * `F` where it is one of `Names` and no other: the one state a shape says it starts in. A shape that says one of
 * several says nothing a move could rely on, and is read as one that names none.
 */
type One<F, Names> = [F] extends [never] ? never : [F] extends [Meet<F>] ? (F extends Names ? F : never) : never

type Meet<U> = (U extends unknown ? (each: U) => void : never) extends (all: infer I) => void ? I : never

/** What a move cannot give: the fields of a state whose shape does not say which of its states it starts in. */
export interface Unsaid {
  readonly 'the shape does not say which state this one starts in, and they are given different fields': never
}

/** What each state under `S` must be given to be the one entered, as one of a union. */
type EachBelow<T> = { [K in keyof T]: Given<T[K]> & GivenBelow<T[K]> }[keyof T]

/** The fields every state under `S` is given, where they are all given the same, and what cannot be given where not. */
type Agreed<U> = [U] extends [Meet<U>] ? Meet<U> : Unsaid

/**
 * What must be given for the states entered below `S`. Entering a state enters its initial child, and that one's.
 * Where a shape names its initial state, that is the child entered and its fields are what is asked for. Where it
 * does not, any child may be the one, and a state is given the fields of the states entered and no other: so the
 * children must all be given the same fields, and those are what is asked for. Where they are not, nothing a move
 * could give is right for each of them, and the move names the child, or the shape names the one it starts in.
 */
type GivenBelow<S> = S extends { readonly states: infer T }
  ? keyof T extends never
    ? None
    : S extends { readonly initial: infer First }
      ? [One<First, keyof T>] extends [never]
        ? Agreed<EachBelow<T>>
        : Given<T[One<First, keyof T>]> & GivenBelow<T[One<First, keyof T>]>
      : Agreed<EachBelow<T>>
  : None

/** The state at the path `P` under `S`. */
type At<S, P extends string> = P extends '' ? S : P extends `${infer K}.${infer Rest}` ? At<Sub<S, K>, Rest> : Sub<S, P>

/** What a move to `P` by a handler of the state at `H` must give: for the states on the way and for those below. */
type Needed<S, P extends string, H extends string> = Entered<S, P, H> & GivenBelow<At<S, P>>

/** What the own work of the state `S` reports. */
type Reports<S> = S extends { readonly progress: infer P } ? P : never

type Plain = null | undefined | void | string | number | boolean | bigint | symbol
/** What a field named `then` may hold in a value a step gives: anything but a function, which `await` would call. */
type NotCalled = Plain | (object & { readonly call?: never; readonly apply?: never; readonly bind?: never })
/** Any value that is not a promise: a step gives what it gives when it returns. A field named `then` is data. */
type NotThenable = Plain | (object & { readonly then?: NotCalled })
/**
 * `T` without what could be awaited. Where `T` takes any value, what is left is every value but a thenable, so a
 * step declared to give `unknown` is still refused a promise. A `{}` with no `then` asks for no field that has to be
 * there, and the compiler says of a `T` with a limit that it has nothing in common with such a type. It does not say
 * that of one with a table of no fields beside it. Whether it is a `{}` is asked with a `{}` beside it, which leaves
 * nothing of a `T & null`: there the compiler has its answer, and takes a `null` for one.
 */
export type Settled<T> = 0 extends 1 & T
  ? NotThenable
  : unknown extends T
    ? NotThenable
    : T extends Plain
      ? T
      : Same<T & {}, {}> extends true
        ? Record<never, unknown> & { readonly then?: NotCalled }
        : T & { readonly then?: NotCalled }
/**
 * The same for what an `args` makes, which may be of a `T` of a helper. That is asked for as it is, since a field of
 * the data whose `T` may be a text or a `null` passes for itself, and for none of several things. That it is no promise
 * is asked by `NoPromise`. The rest is so that an `'a'` stays one. The compiler makes it any text, unless what is asked
 * for may be a text by its limit, and a `T` by itself has no limit. An `any` is not asked for as it is, for any promise
 * would pass.
 *
 * An `Uppercase<T>` and a `[User, ...T]` are no promise, and the compiler never settles what `Settled` asks of them. So
 * what is plain is asked for as it is, and what has a `length`, as a list does, with that `length`.
 */
type SettledWhole<T> =
  Unsure<T> extends never
    ? [T] extends [Plain]
      ? T
      : [T] extends [{ readonly length: unknown }]
        ? T & { readonly then?: NotCalled; readonly length: unknown }
        : Settled<T>
    : 0 extends 1 & T
      ? NotThenable
      : T & (unknown extends T ? NotThenable : Anything)
/**
 * That an `args` makes no promise, where what it makes has a `T` of a helper. It is asked of each thing that is made,
 * by what the limit of the `T` says that it may be. Where the compiler does not know the `args` yet, as after a `done`,
 * or one with a parameter, it is asked of the `In` that it has by then. That may be a `T` with no limit, beside what
 * the `args` makes. With a `{}` for its limit it passes.
 *
 * Where the `In` is known, what the `args` gives is held to it, and nothing is asked but what a load and a hold ask
 * there, `WhenKnown`.
 */
type NoPromise<In, A, WhenKnown = unknown> = 0 extends 1 & In
  ? unknown
  : Unsure<In> extends never
    ? WhenKnown
    : Unpromising<Makes<[A] extends [(...given: never) => unknown] ? A : () => In & {}>>
/** What an `args` makes, as a list of one: what `MadeBy` is, with nothing left out of it. */
type Makes<A> = A extends (...given: never) => infer Made ? [Made] : never
/**
 * The same where a `{}` fits the `In`, as it does an `unknown` or an `object`, and a `null` where none does, which is
 * no promise. The compiler finds such an `In` by the work of a load and the `acquire` of a hold, where in a run, a
 * write and a call it finds what the `args` makes. An `args` that is a `Path` of a helper makes an `unknown` here, and
 * is let pass: what it is limited to is held to the `In`. The two are asked at once, since the compiler answers what
 * hangs on no `In` before there is an `args`.
 */
type MakesAny<In, A> = { made: Makes<A>; any: {} } extends { made: [infer Made]; any: In } ? [Made] : [null]
type Unpromising<Made> =
  Fitting<Made extends [infer One] ? [Beheld<One>] : never, [Unpromised]> extends true ? unknown : never
/**
 * Each thing that is made, as it is to be asked whether it is a promise. A `null` is none, and is told so and not left
 * out: the compiler does not go by the limit of a `T & null` where that comes to nothing. A `{}` and an `object` may be
 * anything, and are let pass.
 *
 * What is left of a `T` after an `own!`, an `own ?? user` or an `if (own)` is a `T & {}`, and after a check that it is
 * an `object` a `T & object`. By that second half it passes for an `Unpromised`, whatever the `T` may be. So it is
 * asked as the `T`, whose limit says what that is, and so is a field that was declared as one. The compiler finds that
 * `T` at once in a field, and by itself only once it knows the `T`.
 */
type Beheld<One> = One extends null | void
  ? Unpromised
  : true extends Same<One, {}> | Same<One, object>
    ? Unpromised
    : Whole<Declared<One>>
type Whole<One> = { made: One } extends { made: (infer Some) & {} }
  ? { made: Some } extends { made: (infer T) & object }
    ? T
    : Some
  : never
/**
 * What there is that is no promise. It asks for a field, since of a type that asks for none the compiler says that a
 * `T` with a limit that asks for none has nothing in common with it. Everything there is has an `isPrototypeOf`, and
 * unlike a `constructor` nobody declares one of their own that may be missing.
 */
type Unpromised = { readonly then?: NotCalled; readonly isPrototypeOf: unknown }
/**
 * `never` for what is known, and `true` for an `any`. For a `T` of a helper it stays open, and where the compiler does
 * not know which of two things to ask for it asks for both. Of two that hang on whether this is a `never` it asks for
 * the second alone. It is asked of a list, since what the compiler tries for a `T` would by itself pass for a `never`.
 */
type Unsure<T> = [0] extends [T & Unsettled] ? true : never

/**
 * A value as a draft holds it: what is plain may be changed in place, at any depth. A map, a set and a date are held
 * whole, as the value they are, and are replaced, never changed.
 */
export type Draft<T> = T extends Plain | ((...given: never[]) => unknown)
  ? T
  : T extends ReadonlyMap<unknown, unknown> | ReadonlySet<unknown> | { readonly getTime: () => number }
    ? T
    : { -readonly [K in keyof T]: Draft<T[K]> }

/**
 * What changes the fields of the state at `H` in place, on a copy of them: the fields it changed are the change. It
 * gives nothing back, so it is no promise.
 */
export type Edit<R, H extends string> = (this: void, draft: Draft<DataAt<R, H>>) => undefined

/**
 * The change a handler of the state at `H` may return: the fields to set, or an edit of them. A field may be given
 * what was read from data as it is, since a change is a new value and not a write into the old one. A move into a
 * state whose fields must be given gives them as fields; one into a state that needs none may edit the fields the
 * handler reads before it moves, and what it edits of a state the move leaves is gone with that state.
 */
export type Next<R, H extends string> =
  | { readonly at?: undefined; readonly data: Partial<Givable<DataAt<R, H>>> | Edit<R, H> }
  | {
      [P in Paths<R>]: keyof Needed<R, P, H> extends never
        ? { readonly at: P; readonly data?: Partial<Givable<DataAt<R, P>>> | Edit<R, H> }
        : { readonly at: P; readonly data: Givable<Needed<R, P, H>> & Partial<Givable<DataAt<R, P>>> }
    }[Paths<R>]

// ---- What a declaration's own delivery may not set ----

declare const NAMED: unique symbol
/**
 * The name an entry of `follows` or `loads` is written under. Its builder learns it from where the entry is written,
 * to say it in what it refuses; an entry made where its name is not to be seen is called by its kind alone.
 */
export interface WrittenAs<K> {
  readonly [NAMED]?: K
}

/**
 * A table of entries a builder makes, by name, written as one of two: the table, which is what an entry is checked
 * against, or the same table with each entry's name beside it, which is where a builder learns what it is called.
 */
type NamedTable<T, Names> = T | (T & { readonly [K in keyof Names]: WrittenAs<K> })

/** A declaration as what the door refuses names it: its kind, and its name where its builder learned one. */
type Titled<Kind extends string, Name extends string> = string extends Name ? `this ${Kind}` : `${Kind} ${Name}`

/** Why a declaration's own delivery may not set the field `K`, with what to write instead. */
export type Circle<
  D extends string,
  K extends string,
> = `${D} is asked from the field '${K}', so what it delivers may not set '${K}' while its state stays active, which the kernel reports as a circle and does not ask it again for: set '${K}' in the done of a call instead, which a later step takes`

/** Whether a move to `P` leaves the state at `H` active: it goes to a state inside it, and the root is never left. */
type Stays<P extends string, H extends string> = H extends '' ? true : P extends `${H}.${string}` ? true : false

/** The fields a change of fields `T` surely sets: each it has that may not be left out. */
type SurelySet<T> = { [K in keyof T]-?: {} extends Pick<T, K> ? never : K }[keyof T]

/**
 * Which of the fields `C` a change `N` that a handler of the state at `H` returns surely sets while that state stays
 * active: fields it gives and may not leave out, with no move or a move to a state inside it. An edit, a field that
 * may be left out, and a move that leaves the state or may, surely set none.
 */
type SurelySets<N, H extends string, C extends string> = N extends { readonly data: infer X }
  ? (N extends { readonly at: infer P extends string } ? Stays<P, H> : true) extends true
    ? Extract<SurelySet<X>, C>
    : never
  : never

/**
 * Whether an `args` written as `A` asks for something whatever it is given: it gives neither `null`, `undefined` nor
 * `false`, `void` standing for `undefined` too. One typed `any` may give any of them. One not written asks for the same
 * each time, which asks nothing again.
 */
type AlwaysAsks<A> = A extends (...given: never) => infer G
  ? [Extract<G, null | false | void>] extends [never]
    ? true
    : false
  : false

/**
 * What refuses a handler of a delivery of the declaration `D` of the state at `H`, a follow's `updated` or a load's
 * `done` or `progress`, that returns `N`: a change that surely sets one of the fields `C` it is asked from while its
 * state stays active, where its `args`, written as `A`, always asks. That is a change the kernel reports as a circle,
 * but for one that sets the field to what it held or leaves `args` giving what it gave. Anything else is the graph's
 * to read: an edit, a field that may be left out, an `args` that may ask for nothing, and a declaration for each key,
 * whose `C` is none.
 */
type Circles<N, H extends string, C extends string, A, D extends string> =
  AlwaysAsks<A> extends true
    ? [SurelySets<N, H, C>] extends [never]
      ? unknown
      : Refused<Circle<D, SurelySets<N, H, C> & string>>
    : unknown

/**
 * A handler of a delivery of the declaration `D`, handed `T` and the scope `S`, that returns `N`, a change of the state
 * at `H`, and is refused where that change is a circle.
 */
type Delivering<T, S, N, H extends string, C extends string, A, D extends string> = ((
  this: void,
  given: T,
  scope: S,
) => N) &
  Circles<N, H, C, A, D>

// ---- What is called, set and read again by name ----

/** The tables of names a shape declares. */
type Tables = 'calls' | 'arms' | 'loads' | 'holds'

/** What the shape `S` declares itself under `T`. */
type Declares<S, T extends Tables> = S extends { readonly [K in T]: infer D } ? (D extends object ? D : None) : None

/** What the states on the path `P` under `S` declare under `T`, `S`'s own included: what a handler there may name. */
type DeclaredAt<S, T extends Tables, P extends string> = Declares<S, T> &
  (P extends '' ? None : P extends `${infer K}.${infer Rest}` ? DeclaredAt<Sub<S, K>, T, Rest> : Declares<Sub<S, P>, T>)

/** What work of the state at `H` may borrow: the handle of each hold its shape or that of a state above it names. */
type Lent<R, H extends string> = DeclaredAt<R, 'holds', H>

/** The names the states above the one at `P` under `S` declare under `T`, and not the state's own. */
type Above<S, T extends Tables, P extends string> = P extends ''
  ? never
  : P extends `${infer K}.${infer Rest}`
    ? (keyof Declares<S, T> & string) | Above<Sub<S, K>, T, Rest>
    : keyof Declares<S, T> & string

/** How many of a call may be in flight at once, as its shape names it. */
type CallKind<C> = C extends string ? C : keyof C & ('single' | 'each' | 'many')

declare const NOTHING: unique symbol
/** What a call is called with where its shape names nothing: no input at all, which no value is. */
export type Nothing = typeof NOTHING

/** What a call is called with: the `In` of `{ single: In }`, and nothing where it is written bare. */
type CallInput<C> = C extends string ? Nothing : C[keyof C & ('single' | 'each' | 'many')]

/**
 * What every one of the calls `C` is called with, where a name may be any of several: what each of them takes. Each
 * input is kept whole, so a call that takes one of two values takes either.
 */
type Taken<C> = (C extends unknown ? (input: CallInput<C>) => void : never) extends (input: infer In) => void
  ? In
  : never

/** What `call` is given after a name: nothing, an input, or for an `each` a key first. Names that differ take nothing. */
type CallRest<C> = [C] extends [never]
  ? []
  : [CallKind<C>] extends ['each']
    ? [key: string, ...Calling<C>]
    : [CallKind<C>] extends ['single'] | ['many']
      ? Calling<C>
      : never
type Calling<C> = [C] extends [string] ? [] : [C] extends [object] ? [input: Taken<C>] : never

/** Which timers declare how long they wait, one or one for each key. */
type EachArm = 'each' | { readonly each: 'at arm' }
type ArmRest<C> = [C] extends [never]
  ? []
  : [C] extends ['each']
    ? [key: string, ms?: number]
    : [C] extends [EachArm]
      ? [key: string, ms: number]
      : [C] extends ['single']
        ? [ms?: number]
        : [C] extends ['single' | { readonly single: 'at arm' }]
          ? [ms: number]
          : never

/**
 * What a name typed `any` takes beside the rest the door gives `any`, which is the rest of one for each key: a timer's
 * key and then how long, or a call's key alone. `Rest` is the other forms, so a name typed `any` takes what any name
 * takes. Where the shape names its own `Names`, `K` is `string` only where it is `any`. Where it names them by an index
 * signature, any text is one of them and is of the kind that signature declares, so it takes that kind's form alone.
 */
type AnyName<K, Names, Rest> = string extends K ? (string extends Names ? never : Rest) : never

/** What taking back or launching again is given after a name: a key or none where every name is one for each key. */
type KeyOrNone<C, Each> = [C] extends [never] ? [] : [C] extends [Each] ? [key?: string] : []

/** The calls, timers and reads a handler of the state at `H` may name, and what each takes. */
interface ByName<R, H extends string> {
  /**
   * Calls a call this state or one above it declares, once the handler has returned and its change is made: with
   * its input where its shape names one, and for an `each` its key first.
   */
  readonly call: <K extends keyof DeclaredAt<R, 'calls', H> & string>(
    name: K,
    ...rest:
      | AnyName<K, keyof DeclaredAt<R, 'calls', H>, [input?: unknown] | [key: string, input: unknown]>
      | CallRest<DeclaredAt<R, 'calls', H>[K]>
  ) => void
  /** Takes a call back, once the handler has returned: for an `each` the key named, or every key where none is. */
  readonly cancel: <K extends keyof DeclaredAt<R, 'calls', H> & string>(
    name: K,
    ...rest: KeyOrNone<CallKind<DeclaredAt<R, 'calls', H>[K]>, 'each'>
  ) => void
  /**
   * Sets a timer this state or one above it declares: for an `each` the key first, and how long it waits where its
   * shape says each setting says, or else may.
   */
  readonly arm: <K extends keyof DeclaredAt<R, 'arms', H> & string>(
    name: K,
    ...rest: AnyName<K, keyof DeclaredAt<R, 'arms', H>, [ms?: number]> | ArmRest<DeclaredAt<R, 'arms', H>[K]>
  ) => void
  /** Takes a timer back: for an `each` the key named, or every key where none is. */
  readonly disarm: <K extends keyof DeclaredAt<R, 'arms', H> & string>(
    name: K,
    ...rest: KeyOrNone<DeclaredAt<R, 'arms', H>[K], EachArm>
  ) => void
  /**
   * Launches a read this state or one above it declares again, once this step has handled everything: for one with
   * an `each` the key named, or every key where none is. A read its shape does not name is not launched again.
   */
  readonly reload: <K extends keyof DeclaredAt<R, 'loads', H> & string>(
    name: K,
    ...rest: KeyOrNone<DeclaredAt<R, 'loads', H>[K], 'each'>
  ) => void
}

/** What one call or read has in flight, by how many may be: whether it has, the keys that have, or how many. */
type PendingOf<Kind> = Kind extends 'each' ? Readonly<Record<string, true>> : Kind extends 'many' ? number : boolean

/** One state's calls, as a reader sees what they have in flight. */
type PendingTable<S> = {
  readonly [K in keyof Declares<S, 'calls'>]: PendingOf<CallKind<Declares<S, 'calls'>[K]>>
}

/** Every read declared under `S` with how many it is, in any of its states. */
type LoadSorts<S> =
  | { [K in keyof Declares<S, 'loads'> & string]: readonly [K, Declares<S, 'loads'>[K]] }[keyof Declares<S, 'loads'> &
      string]
  | (S extends { readonly states: infer T } ? { [K in keyof T]: LoadSorts<T[K]> }[keyof T] : never)

/**
 * The reads, as a reader sees what they have in flight. States beside each other may declare a read under one name
 * as one and as one for each key, so such a name is shown as either.
 */
type LoadsPending<S> = { readonly [L in LoadSorts<S> as L[0]]: PendingOf<L[1]> }
type ArmedTable<S> = {
  readonly [K in keyof Declares<S, 'arms'>]: Declares<S, 'arms'>[K] extends EachArm
    ? Readonly<Record<string, true>>
    : boolean
}

/** `T` with its fields read one by one, as an editor shows them. */
type Flat<T> = { readonly [K in keyof T]: T[K] }

/** Every state's calls, `S`'s and those under it. */
type AllPending<S> =
  | PendingTable<S>
  | (S extends { readonly states: infer T } ? { [K in keyof T]: AllPending<T[K]> }[keyof T] : never)
type AllArmed<S> =
  | ArmedTable<S>
  | (S extends { readonly states: infer T } ? { [K in keyof T]: AllArmed<T[K]> }[keyof T] : never)

/**
 * What a reader is shown of what a state of the shape `S` has in flight: under `pending` every call and read its
 * shape names, in any of its states, and under `armed` every timer. A shape that names none has neither.
 */
export type InFlight<S> = (keyof (Meet<AllPending<S>> & LoadsPending<S>) extends never
  ? None
  : { readonly pending: Flat<Meet<AllPending<S>> & LoadsPending<S>> }) &
  (keyof Meet<AllArmed<S>> extends never ? None : { readonly armed: Flat<Meet<AllArmed<S>>> })

// ---- What a handler is given ----

export interface Scope<R, H extends string, E extends AnyEvent, I extends AnyEvent> extends ByName<R, H> {
  readonly ref: string
  readonly at: string
  /** The fields of the states on its path, frozen through: nothing of them is written, at any depth. */
  readonly data: Read<DataAt<R, H>>
  /** The running state as a reader sees it, as the handler was given it, frozen through as its data is. */
  readonly snapshot: { readonly at: string; readonly data: Read<DataAt<R, H>> }
  readonly now: Time
  /**
   * The running state, or one running under its address as `child` gives it, as the step has it now: `undefined`
   * where nothing runs there.
   */
  readonly read: <T extends string | Started>(ref: T) => Read<ReadOf<T>> | undefined
  /** Queues an event for this state, handled in this step once the handler has returned. */
  readonly raise: (event: Read<E | I>) => void
  readonly tell: Tell<NetOf<R>>
  /** Hands the state that started this one an event: one its shape says it reports. */
  readonly report: (event: Read<Reported<R>>) => void
  /**
   * The address of a state declared under `starts` on this state or one above it. Where the shape says what they
   * start, it is one of those, with a key where it is one of many, and in a net it is that state.
   */
  readonly child: Child<R, H>
}

/**
 * The scope of a handler of something declared under `follows` or `loads`: its key, where it has an `each`. One
 * declared once has no key to read.
 */
export type Keyed<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  Key extends string | undefined = string | undefined,
> = Scope<R, H, E, I> & ([Key] extends [undefined] ? {} : { readonly key: Key })

/** What a state of the shape `S` reports to the state that started it. */
type Reported<S> = S extends { readonly reports: infer P extends AnyEvent } ? P : never

/** The states the shape `S` itself says it starts. */
type StartsOf<S> = S extends { readonly starts: infer C extends object } ? C : None
/** What the states on the path `P` under `S` say they start, `S`'s own included, as one table. */
type StartsAlong<S, P extends string> = StartsOf<S> &
  (P extends '' ? None : P extends `${infer K}.${infer Rest}` ? StartsAlong<Sub<S, K>, Rest> : StartsOf<Sub<S, P>>)
/** What the states under `S` say they start, wherever they are: the table of names `S` and each state inside say. */
type StartTables<S> =
  | StartsOf<S>
  | (S extends { readonly states: infer T } ? { [K in keyof T]: StartTables<T[K]> }[keyof T] : never)
type KeysOfAny<U> = U extends unknown ? keyof U : never
type ValueIn<U, K extends PropertyKey> = U extends unknown ? (K extends keyof U ? U[K] : never) : never
/** Everything the states under `S` start, wherever they are: what a reader may reach from outside it. */
export type AllStarts<S> = { readonly [K in KeysOfAny<StartTables<S>> & string]: ValueIn<StartTables<S>, K> }

/** The key a started state is reached by: one for each of many, none for the one. */
export type StartKey<C> = [C] extends [Each<AnyState>]
  ? [key: string]
  : [Extract<C, Each<AnyState>>] extends [never]
    ? []
    : [key?: string]
/** What `child` gives for a state a shape says is started under `K`: the address with what runs there. */
type StartedOf<C, K extends string> =
  C extends Each<infer X> ? StartedOf<X, K> : C extends State<infer S, infer E, infer A> ? Started<S, E, A, K> : never

/** What a handler of the state at `H` reaches a state it started by: in a net or outside one, the same. */
type Child<R, H extends string> = [keyof StartsAlong<R, H>] extends [never]
  ? (name: string, key?: string) => Started
  : <K extends keyof StartsAlong<R, H> & string>(
      name: K,
      ...key: AnyName<K, keyof StartsAlong<R, H>, []> | StartKey<StartsAlong<R, H>[K]>
    ) => StartedOf<StartsAlong<R, H>[K], K>

export interface AnswerScope<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  Q extends AskShape,
  K extends string = string,
> extends Scope<R, H, E, I> {
  readonly refuse: <F extends Refuses<Q>>(kind: F, message: string, ...data: RefusalData<Refusals<Q>[F]>) => Refusal
  /**
   * Answers with the answer of the same ask, by name and args, of a state or a peer that answers it as this one
   * does: within this ask's answer, refusing only as it may.
   */
  readonly forward: Forward<NetOf<R>, K, Q>
}

declare const FORWARDING: unique symbol
/**
 * A forwarded answer for an ask of the shape `Q`: one that answers within `Q`'s answer and refuses only as `Q` may.
 * Only an answer scope's `forward` makes one.
 */
export type Forwarding<Q extends AskShape> = Forwarded & {
  readonly [FORWARDING]: readonly [answer: Q['answer'], refuses: Refuses<Q>]
}

/**
 * What the work of an ask may report to whoever asked: its `progress` as `Required` reads it, so marking it optional
 * adds no `undefined` and a type the ask declares is kept as declared; and nothing where it declares none, or declares
 * only `undefined`. Each member of an ask whose shape is a union reports what that member declares.
 */
type ProgressOf<Q> = Q extends unknown ? Reportable<Required<Q>[keyof Q & 'progress']> : never
/** A progress type that is only `undefined` is no progress at all; `any`, which takes every value, is any progress. */
type Reportable<P> = 0 extends 1 & P ? P : [P] extends [undefined] ? never : P

/**
 * Whether an ask `K` of a table `A` may answer for one of the shape `Q`: it takes `Q`'s args, answers within `Q`'s
 * answer, refuses only as `Q` may and reports only what `Q` may, since what it reports is reported as `Q`'s.
 * `unknown` where it may, `never` where it may not.
 */
type Fits<A, K extends string, Q extends AskShape> = K extends keyof A
  ? [ArgsOf<Q>] extends [ArgsOf<A[K]>]
    ? [Shaped<A[K]>['answer']] extends [Q['answer']]
      ? [Refuses<Shaped<A[K]>>] extends [Refuses<Q>]
        ? [ProgressOf<Shaped<A[K]>>] extends [ProgressOf<Q>]
          ? unknown
          : never
        : never
      : never
    : never
  : never

/**
 * Whether a state another started may answer for an ask of the shape `Q` under `K`: as `Fits` says, by the asks the
 * shape that started it says it answers, and always where that shape says nothing of what it answers.
 */
type FitsStarted<CA extends Asks, K extends string, Q extends AskShape> = string extends keyof CA
  ? unknown
  : Fits<CA, K, Q>

type Forward<N extends Net, K extends string, Q extends AskShape> = [N] extends [never]
  ? {
      /**
       * A state this one started answers what the shape that started it says it answers, and what it reports is
       * this ask's progress.
       */
      <CA extends Asks>(to: Started<Shape, AnyEvent, CA> & FitsStarted<CA, K, Q>): Forwarding<Q>
      /** Anything else, by its address or as a peer, as whatever it answers. */
      <T extends string | Peer>(to: T): Forwarding<Q>
    }
  : {
      /**
       * A state this one started answers what the shape that started it says it answers, and what it reports is
       * this ask's progress.
       */
      <CA extends Asks>(to: Started<Shape, AnyEvent, CA> & FitsStarted<CA, K, Q>): Forwarding<Q>
      <T extends keyof PeersOf<N> & string>(to: {
        readonly peer: Single<T> & Fits<AsksOfPeer<N, T>, K, Q>
      }): Forwarding<Q>
      /** By its name, whichever it is: a state of this system, or a peer of it. */
      <T extends NameIn<N>>(to: Single<T> & Fits<AsksNamed<N, T>, K, Q>): Forwarding<Q>
    }

declare const TYPED: unique symbol

/** An answer given at once, with the change that goes with it. */
export type AnsweredWith<T, N> = Answered & { readonly [TYPED]?: readonly [T, N] }
/** What `prepare` hands its work, with the change that goes with it. */
export type PreparedWith<In, N> = Prepared & { readonly [TYPED]?: readonly [In, N] }

/**
 * Answers at once: with a value, or with a refusal that is kept beside the change. Given no change, it is typed as
 * coming with none, and not with whatever change the place it is returned to would take.
 */
export const answered: {
  <T>(answer: T & Settled<T>, next?: undefined): AnsweredWith<T, undefined>
  <T, At extends string, N extends { readonly at: At }>(answer: T & Settled<T>, next: N): AnsweredWith<T, N>
  <T, N>(answer: T & Settled<T>, next: N): AnsweredWith<T, N>
} = (answer: unknown, next?: unknown) => answeredPlain(answer as never, next as never) as never

/**
 * What `prepare` hands its work, with a change to make as it launches. Given no change, it is typed as coming with
 * none, as `answered` is.
 */
export const prepared: {
  <In>(input: In & Settled<In>): PreparedWith<In, undefined>
  <In, N>(input: In & Settled<In>, next: N): PreparedWith<In, N>
} = (input: unknown, next?: unknown) => preparedPlain(input as never, next as never) as never

/** What work gave, or how it failed. */
export type Outcome<Out> =
  | { readonly ok: true; readonly value: Out }
  | { readonly ok: false; readonly failure: WorkFailure }

/** What work written to give `Out` may give. */
type NowOrLater<Out> = Out | PromiseLike<Out>
/**
 * Work whose `done` is handed what comes of all it gives, which is read as it is. Asked for an `Out`, the compiler
 * finds one by what a promise settles with, and refuses a value given beside it, as `socket?.close()` may give none.
 * Of two promises it finds one, and is content where the other passes for it, as a promise of a download that can be
 * cancelled passes for a promise of anything that can, though what comes of it cannot. An `Out` is only what a program
 * says there, as in `run<number, string>`. An answer with no `done`, and what a hold acquires, are read by theirs.
 */
type Giving<In, Gives, P = never, N extends Net = never, B = None> = (
  this: void,
  input: In,
  scope: WorkGiven<P, N, B>,
) => Gives
/**
 * How work that gives this ended. A promise is followed, so what a `done` is handed is never one. The work may be
 * either of two functions, as `cached ? () => cached : user` is, of which the compiler finds what one gives, so what
 * each gives is read out of the work. That is as far as the compiler knows it as either. Of two that it sees chosen
 * between, as in `cached ? job : timer`, where one passes for the other it keeps that other alone, in place or as a
 * `const` holds it. It does the same with what one function returns, and what the one gives is then not there to read.
 *
 * It is never `Outcome<Says>`, since everything is an `unknown`. That is there for the compiler to find what a `done`
 * says that it takes, which it does before it looks at work written in place with a parameter, and it holds the `done`
 * to nothing.
 */
type Ended<Gives, W, Says, Made, Given, D = unknown> = [Says] extends [unknown]
  ? Outcome<Awaited<Told<Gives, W, Made, Given, D>>>
  : Outcome<Says>
type GivenBy<W> = W extends (...given: never) => infer Gives ? Gives : never
/**
 * What a form lets work give: all that it does, whichever of two it is, and what its `done` says. What the `done` says
 * is all that tells a `get(path)` in work written in place what to be of, and the compiler reads what a function with a
 * parameter gives once, by the first form that it gets that far with. So the first form names it, and leaves it to what
 * the `done` is handed to hold the work to that. Work of several signatures may give anything here in the same way.
 */
type OrSaid<Gives, W, Says> =
  | Gives
  | NoInfer<GivenBy<W>>
  | NowOrLater<Unread<Says>>
  | (true extends Several<W> ? unknown : never)
/**
 * This type, where the compiler is not to find what it is. A `NoInfer` says that too, and hides that the type is a
 * union: the compiler would not leave out the `null` of a `User | null` for a `T` that has to be an object, nor ask
 * what work gives for each of two things that it may be handed.
 */
type Unread<T> = [T][T extends unknown ? 0 : never]
/**
 * Finds the work, and the `done` where that is asked for, as each is written, and asks nothing of them. As in `HeldTo`,
 * that what is not found yet gives itself is how the compiler finds it.
 */
type AsWritten<W, D = unknown, In = unknown> = {
  readonly work: WorkAsFound<W> & Handing<In>
  readonly done?: AsFound<D>
}
/**
 * Has the compiler look for an `In` in what each of sixteen signatures of the work takes, and take what the `args`
 * makes where that fits any of them. By itself it looks at the last alone, and would hold the `args` to that one. It
 * is only to find it, as `Selecting` is.
 */
type Handing<In> = [In] extends [unknown]
  ? unknown
  : {
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
      (input: In): unknown
    }
/**
 * Has the compiler find a type as it is written, beside the one that says what it has to be. A `T & …` would do that
 * too, and then the compiler says no longer that what is written has nothing in common with what it has to be: a
 * `{ limti: 1 }` would pass for a `{ limit?: number }`.
 *
 * The condition is met by no type, and by no `never` either. The compiler puts that in for a `T` that it has not found
 * yet, to say what a function that is generic itself has to give. An `args`, a `prepare` or a `done` made by one, as by
 * `memo((data) => data.path)`, would have to be a `never` then, and its `data` would have no type.
 */
type AsFound<T> = [T, 1] extends [T, 0] ? T : unknown
/**
 * The same for work, whose condition is met by a `never`. Without that, work made by such a function, as by
 * `retry(async (of) => [of])`, is asked to take what a `prepare` is given, and not what it makes. A call with no `args`
 * gives its work what it is called with, and finds that work by the other.
 */
type WorkAsFound<W> = [W] extends [never] ? W : unknown
/**
 * An `args` beside the `In` that it makes, which stays there once it is found. By it the compiler says what `this` is
 * in a method of what is made. By the `In` alone that could be the `false` of a load too, and anything that is no
 * promise while work with several signatures is asked which one is called.
 *
 * Beside the `args` itself the compiler says no longer that what is made has nothing in common with the `In`, nor that
 * a field of it has nothing in common with what the `In` has there. So the `args` goes where what is made does not fit,
 * and where it is a `T` of a helper or has one in it, of which that is not known here.
 */
type ArgsAsFound<A, In> = { kind: KindOf<Makes<A>[0]>; made: Makes<A>[0] } extends {
  kind: Wanted<In>
  made: In | null | undefined
}
  ? A
  : unknown
/**
 * Whether what is made is `known`, or `open` as a `T` of a helper is, and as a table or a list is that has one in it
 * and no method that may use `this`. It is `other` where it may be a function: what that gives back would hang on
 * itself. It is that for nothing at all too, which is made by what is no `args`, and the compiler may find that in
 * place of one.
 *
 * To see whether a condition can be met at all, the compiler puts a type for a `T` that fits everything, a `never` too.
 * An `any` does not fit a `never`, which tells the two apart.
 */
type KindOf<Made> = [0] extends [1 & Made]
  ? [Made] extends [never]
    ? 'open'
    : 'known'
  : [Made] extends [never]
    ? 'other'
    : Extract<Made, (...given: never) => void> extends never
      ? { uses: true } extends { uses: MayUseThis<ItemOf<Made>> }
        ? 'known'
        : 'known' | OpenIn<Made, []>
      : 'other'
/**
 * Whether a table may have a method or a getter of its own that uses `this`. A field that is only read is taken for a
 * getter. In a table within it the compiler finds `this` without the `args`, so that one is not looked at.
 */
type MayUseThis<Made> = Made extends object
  ? Same<{ [K in keyof Made]: 0 }, { -readonly [K in keyof Made]: 0 }> extends true
    ? {
        [K in keyof Made]: [0] extends [1 & Made[K]] ? never : Made[K] extends (...given: never) => void ? true : never
      }[keyof Made]
    : true
  : never
/** What a list has in it, and anything else as it is. */
type ItemOf<Made> = Made extends readonly unknown[] ? Made[number] : Made
/**
 * Whether a `T` of a helper is in what is made, four tables or lists deep. A table with a field that is only read is
 * not looked into, since the type of a getter would hang on itself.
 */
type OpenIn<Made, Depth extends 0[]> = [0] extends [1 & Made]
  ? 'open'
  : Depth extends [0, 0, 0, 0]
    ? never
    : Made extends readonly unknown[]
      ? OpenIn<Made[number], [...Depth, 0]>
      : Made extends object
        ? Same<{ [K in keyof Made]: 0 }, { -readonly [K in keyof Made]: 0 }> extends true
          ? { [K in keyof Made]: OpenIn<Made[K], [...Depth, 0]> }[keyof Made]
          : never
        : never
/** The kind that is wanted. It hangs on the `In`, since what hangs on none is settled before there is an `args`. */
type Wanted<In> = [0] extends [1 & In] ? 'known' | 'open' : 'known'
/**
 * What an `args` makes for work: an `In`, or nothing where it makes only that and each work that it may be has a
 * signature that takes none. That one names no `In`, and the `args` would be held to what the others take.
 *
 * It is one or the other, and not an `In` or an `undefined`: work that takes nothing beside a text would be let have
 * the `undefined` of an `args` that makes either, which none of its signatures takes. Where it is nothing an `In` would
 * do as well, and is there for an `args` that is a `Path extends () => string` of a helper. The compiler does not
 * settle what that makes, and takes it only for what both of the two take. No `In` is found by that one: beside work
 * that takes a text or nothing it would be what the `args` makes and not what the work takes.
 */
type InOrNothing<In, W, A> =
  Fitting<MadeBy<A>, [undefined | void]> extends Idle<W>
    ? undefined | void | NoInfer<SettledWhole<In>>
    : SettledWhole<In>
/** `true` where each that this work may be has a signature that takes nothing. */
type Idle<W> = [W extends unknown ? ([] extends Signatures<W>[number][0] ? never : W) : never] extends [never]
  ? true
  : never
/**
 * What a `done` is told its work gives. Of work with several signatures that is what comes of a call with what its
 * `args` makes. That is not known yet to a `done` that is read before the `args`. One with a type of its own is let
 * pass then, for the compiler asks again once it knows. Of one with none it does not, so that is told what any of the
 * signatures may give.
 */
type Told<Gives, W, Made, Given, D> = W extends unknown
  ? Several<W> extends true
    ? [Made] extends [[infer In]]
      ? GivenBy<AsCalled<W, In, Given>>
      : unknown extends D
        ? GivenByAny<Known<W, Signatures<W>>, Given>
        : never
    : Gives | GivenBy<W>
  : never
/** What any of these signatures may give. */
type GivenByAny<All, Given> = All extends [[infer A extends unknown[], infer G, ...unknown[]], ...infer Rest]
  ? Gave<A, G, Given>[0] | GivenByAny<Rest, Given>
  : never
/**
 * Work as a call of it is read, which is as it stands where it has one signature. Of several the compiler takes work
 * where any one fits, and finds what the last gives, though a call would pick another. So that work is held to what
 * comes of the call that is made of it, with its input and its scope. Where no signature takes both it is what comes
 * of a call with the input alone, as work may leave out what it does not use. It is what comes of one with nothing only
 * where it is handed nothing, or where none of them takes a thing: beside one that takes an input, the one that takes
 * none was not written for an input that is wrong. The `{}` of an ask that declares no `args` is an input too.
 */
type AsCalled<W, In, Given> = W extends unknown
  ? Several<W> extends true
    ? Picked<Known<W, Signatures<W>>, [[In, Given], [In], ...Unhanded<W, In>], Given> extends infer Found
      ? [Found] extends [never]
        ? Untaken
        : (input: In, scope: Given) => Awaited<Found[0 & keyof Found]>
      : never
    : W
  : never
/** What comes of a call that no signature of the work takes. */
type Untaken = (input: never, scope: never) => unknown
/**
 * The call with nothing, where it is one that may be made of this work. The call with the input is read from a list
 * with the work in it. Asked of a `[In]` as that is written here, the compiler would answer before there is an `In`.
 */
type Unhanded<W, In> = [W, [In]] extends [unknown, infer Call]
  ? Fitting<Call, [undefined | void]> extends true
    ? [[]]
    : [Signatures<W>[number][0]] extends [[]]
      ? [[]]
      : []
  : never
/** Whether work has several signatures, for each that it may be. */
type Several<W> = W extends unknown ? (Signatures<W> extends [unknown, unknown, ...unknown[]] ? true : false) : never
/** Whether it is known here that work has several signatures. Of work that is a `T` of a helper it is not. */
type KnownSeveral<W> = [W] extends [never] ? false : true extends Several<W> ? true : false
/** What may come of the first of these calls that a signature takes, each as a list of one, or `never` of none. */
type Picked<All, Calls, Given> = Calls extends [infer Call, ...infer Rest]
  ? [Tried<All, Call, Given>] extends [never]
    ? Picked<All, Rest, Given>
    : Tried<All, Call, Given>
  : never
/**
 * What may come of a call. Of several signatures that take what it is handed it picks the first that this is a subtype
 * of, and the first of all where it is a subtype of none. A `{ name: string }` passes for one with an `age` that may be
 * missing, and an `any` for a `string`, and neither is a subtype of it. So those are passed over for a later one.
 *
 * Where a type does not tell what the call does, what comes of each signature that it may pick is what may come of it.
 * The call looks at those that name a literal before the others: of `(key: string)` and then `(key: 'a')` it picks the
 * second for an `'a'`. It does not where the literal goes by a name of its own, as after `type Key = 'a'`. Nor does a
 * type tell whether it finds the `T` of a signature that has its own, so that one may be picked wherever it fits.
 */
type Tried<All, Call, Given, First = never, Found = never, Sure = false> = All extends [
  [infer A extends unknown[], infer G, ...infer Own],
  ...infer Rest,
]
  ? true extends Fitting<Call, A>
    ? true extends (Sure extends true ? Literally<A> : true)
      ? (Own extends [] ? Within<Call, A> : 'may be') extends infer Is
        ? Is extends 'no'
          ? Tried<Rest, Call, Given, Earlier<First, A, Gave<A, G, Given>>, Found, Sure>
          : Tried<Rest, Call, Given, First, Found | Gave<A, G, Given>, Is extends 'yes' ? true : Sure>
        : never
      : Tried<Rest, Call, Given, First, Found, Sure>
    : Tried<Rest, Call, Given, First, Found, Sure>
  : Sure extends true
    ? Found
    : Found | First
/** What comes of the first signature that takes a call, and of this one too where the call may look at it before. */
type Earlier<First, A extends unknown[], Now> = [First] extends [never]
  ? Now
  : Literally<A> extends true
    ? First | Now
    : First
/** Whether a signature takes a call, which is told in a helper too, by what its own types are limited to. */
type Fitting<X, Y> = X extends (infer Found extends Y) | Anything ? Same<Found, X> : never
/**
 * Whether all that a call hands is a subtype of what a signature takes. The compiler does not say that of two types.
 * It does leave out the one that is where it finds one type from both. To it a field that is only read is no subtype
 * of one that may be set, which a call does not mind. Nor is an `any` there one of an `unknown`, though it is for a
 * call.
 *
 * It is stricter than a call in more, as with a type that has a name for one that may have any fields, or with a
 * function of fewer parameters. So what it does not take for a subtype may be one, unless it lacks a field that may be
 * missing, for that is none to a call either.
 */
type Within<Call, A> =
  true extends Joining<Unknowing<Call>, Locked<A>>
    ? 'yes'
    : Fitting<Filled<Call>, Filled<A>> extends true
      ? 'may be'
      : 'no'
type Joining<X, Y> = Same<Joined<X, Y>, Y>
type Joined<X, Y> = [X, Y] extends [(infer Both) | Anything, (infer Both) | Anything] ? Both : never
type Anything = {} | null | undefined
type Unknowing<Call> = { [K in keyof Call]: 0 extends 1 & Call[K] ? unknown : Call[K] }
type Locked<T, Deep extends unknown[] = []> = T extends (...given: never) => unknown
  ? T
  : unknown extends T
    ? T
    : T extends readonly unknown[]
      ? Deep['length'] extends 4
        ? T
        : { readonly [K in keyof T]: Locked<T[K], [...Deep, 1]> }
      : { readonly [K in keyof T]: Locked<T[K]> }
type Filled<Call> = { [K in keyof Call]: Call[K] extends number ? `${Call[K]}` : Full<Call[K]> }
type Full<T, Deep extends unknown[] = []> = unknown extends T
  ? unknown
  : T extends readonly unknown[]
    ? Deep['length'] extends 4
      ? T
      : { [K in keyof T]: Full<T[K], [...Deep, 1]> }
    : { [K in keyof T]-?: Full<T[K]> }
/** Whether one of what a signature takes is a literal that is written out. */
type Literally<A extends unknown[]> = true extends { [K in keyof A]: Literal<Exclude<A[K], undefined>> }[number]
  ? true
  : false
/** What a signature gives, which cannot be told of one that would take its scope for something else. */
type Gave<A extends unknown[], G, Given> = [(...given: A) => void] extends [
  infer _ extends (input: never, scope: Given) => void,
]
  ? [G]
  : [unknown]
/** Whether it is one literal: a string, a number, a `true` or a `null` that is written out. One of an enum never is. */
type Literal<T> =
  IsUnion<T> extends true
    ? false
    : [T] extends [string | number | bigint | boolean | null]
      ? {} extends { [K in `${T}`]: 1 }
        ? false
        : [T] extends [string]
          ? Same<T, `${T}`>
          : [T] extends [number]
            ? `${T}` extends `${infer Written extends number}`
              ? Same<T, Written>
              : false
            : true
      : false
/** A signature that is put before those of some work, and tells where they begin. */
type Ahead = [ahead: 'ahead']
/**
 * The signatures of work, from the first to the last, each as what it takes and what it gives. They are read from the
 * last, sixteen at a time, with an `Ahead` before the first. Where that is not among them there may be more. Then the
 * last is put before all of them, which takes it from its place, since the compiler keeps one of two that are the same,
 * and the sixteen before it are read.
 *
 * One with a `T` of its own is read with what limits the `T` in its place, and `Known` says whether that is so. It is
 * not the same one then and stays in its place, so what is before those sixteen is not read, nor whether there is any.
 * What is not read may be the one that a call picks, so nothing is told of any of them then.
 */
type Signatures<W, Found extends unknown[] = [], All = ((...given: Ahead) => Ahead) & W> = All extends
  | Anything
  | {
      (...given: infer A16 extends unknown[]): infer G16
      (...given: infer A15 extends unknown[]): infer G15
      (...given: infer A14 extends unknown[]): infer G14
      (...given: infer A13 extends unknown[]): infer G13
      (...given: infer A12 extends unknown[]): infer G12
      (...given: infer A11 extends unknown[]): infer G11
      (...given: infer A10 extends unknown[]): infer G10
      (...given: infer A9 extends unknown[]): infer G9
      (...given: infer A8 extends unknown[]): infer G8
      (...given: infer A7 extends unknown[]): infer G7
      (...given: infer A6 extends unknown[]): infer G6
      (...given: infer A5 extends unknown[]): infer G5
      (...given: infer A4 extends unknown[]): infer G4
      (...given: infer A3 extends unknown[]): infer G3
      (...given: infer A2 extends unknown[]): infer G2
      (...given: infer A1 extends unknown[]): infer G1
    }
  ? Listed<
      [
        [A16, G16],
        [A15, G15],
        [A14, G14],
        [A13, G13],
        [A12, G12],
        [A11, G11],
        [A10, G10],
        [A9, G9],
        [A8, G8],
        [A7, G7],
        [A6, G6],
        [A5, G5],
        [A4, G4],
        [A3, G3],
        [A2, G2],
        [A1, G1],
      ]
    > extends infer Read extends unknown[]
    ? Read['length'] extends 16
      ? Same<[A1, G1], Found[0]> extends true
        ? Untellable
        : Signatures<W, [[A1, G1], ...Found], ((...given: A1) => G1) & All>
      : [...Read, ...Found]
    : never
  : []
/**
 * These signatures of work, with what each gives where that can be told, and those with a `T` of their own marked. One
 * with none is the same as what was read of it, so put before the work that makes it no more signatures, for the
 * compiler keeps one of two that are the same.
 */
type Known<W, All extends unknown[]> = {
  [K in keyof All]: Signatures<AsWork<All[K]> & W>['length'] extends All['length'] ? All[K] : Generic<Proven<W, All[K]>>
}
type AsWork<One> = One extends [infer A extends unknown[], infer G] ? (...given: A) => G : never
type Generic<One> = One extends [infer A, infer G] ? [A, G, 'generic'] : never
/**
 * A signature with a `T` of its own was read with what limits the `T` in its place, and may give what that does not
 * say: a `Pick<User, K>` is then a whole `User`. To the compiler work of several signatures passes for what one of them
 * does with an `any` for its `T`, so the work has to pass for what was read of this one, field by field. It does so too
 * where another signature takes as much and gives just that. Where it does not, what this one gives is not told.
 *
 * What has a method that takes a type guard does not pass for itself so, with a `T` or without. Then the functions in
 * it are left as they are, and what a `T` names in one of them is not looked for.
 *
 * A `never` may be what is left once the limit is taken from itself, as in an `Exclude<keyof User, K>`, and passes for
 * anything, so what has one is not told, but for a function that never returns.
 */
type Proven<W, One, Whole = Fitting<One, InFields<One, true>>> =
  Fitting<InFields<One, Whole, unknown>, InFields<One, Whole>> extends true
    ? Fitting<W, AsWork<InFields<One, Whole>>> extends true
      ? One
      : Unknowable<One>
    : Unknowable<One>
type InFields<One, Whole, Never = never> = One extends [infer A, infer G]
  ? [A, OneAwaited<Unfolded<G, Whole, Never>>]
  : never
type Unknowable<One> = One extends [infer A, unknown] ? [A, unknown] : never
/**
 * This type field by field, with a promise as one and nothing else that can be followed. A function is read by what it
 * takes and what it gives where it is read `Whole`, or left as it is. `Never` is what stands for a `never` in it.
 *
 * It ends where the compiler would not, at the fourth list in a list. What a `T` names below that is not looked for,
 * nor what it names in a constructor, in the fields of a function, or in any but the last signature of several.
 */
type Unfolded<T, Whole, Never, Deep extends unknown[] = []> = [T] extends [never]
  ? Never
  : T extends string
    ? T & { [K in Exclude<keyof T, keyof string>]: Unfolded<T[K], Whole, Never> }
    : T extends (...given: infer A) => infer G
      ? Whole extends false
        ? T
        : (
            ...given: Extract<Unfolded<A, Whole, Never, Deep>, unknown[]>
          ) => [G] extends [never] ? never : Unfolded<G, Whole, Never, Deep>
      : T extends PromiseLike<infer Settled>
        ? PromiseLike<OneAwaited<Unfolded<Settled, Whole, Never, Deep>>>
        : T extends readonly unknown[]
          ? Deep['length'] extends 4
            ? T
            : { [K in keyof T]: Unfolded<T[K], Whole, Never, [...Deep, 1]> }
          : T extends object
            ? { [K in keyof T]: Unfolded<T[K], Whole, Never> }
            : T
/**
 * What is awaited, said to be no promise where it has no `then`. A `K extends 'job' ? Promise<number> & Stop : Stop` is
 * read as a `Stop`, which would pass for it, and gives a number for a job.
 */
type OneAwaited<T> = T extends object ? ('then' extends keyof T ? T : T & { readonly then?: undefined }) : T
/** What stands for signatures that cannot be read: what takes anything, and gives what cannot be told. */
type Untellable = [[any[], unknown], [any[], unknown]]
/** What was read, from where the signatures of the work begin. */
type Listed<Read extends unknown[]> = Read extends [[Ahead, Ahead], ...infer Rest] ? Listed<Rest> : Read
/** Whether two types are one and the same, and do not only pass for each other. */
type Same<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false
/**
 * What an `args` makes, as it is written, as a list of one, or an `unknown` while it is not known. It is not asked of
 * an `In`, which the compiler would then settle for a `done` that is read before the `args`. An `any` is known, and
 * makes any thing: asked what it makes it would be both, and come to an `unknown`.
 */
type MadeBy<A, But = never> = 0 extends 1 & A
  ? [A]
  : A extends (...given: never) => infer Made
    ? [Exclude<Made, But>]
    : unknown
/**
 * Work generic in its result says nothing of what it gives, and what a `done` says that it takes is not read as that.
 * So a form that takes the `done` at its word is tried after the ones that take both as they are: `HeldTo` holds the
 * work to it. Nor may a `done` say that it is handed what can be followed, which is `Said`.
 *
 * Only a load and a call have such a form. A run, a write and an answer take that work where it says what it gives, as
 * `work: get<User>`. In every form it is also taken where it is called in work written in place, `(path) => get(path)`,
 * beside `(outcome: Outcome<User>) => …` or a `done` declared elsewhere: the compiler reads those before it reads work
 * that has a parameter with no type of its own, and they say what the call is of. On TypeScript 5.7 its `T` has to be
 * able to be all that the `done` takes.
 *
 * What the compiler reads first is by how both are written, and is not the same in each version of it. It reads
 * `() => get(path)` before a `done` that comes after it and, wherever they stand, before one declared elsewhere, that
 * of an answer, and one with another parameter that has no type of its own, `(outcome: Outcome<User>, { data }) => …`.
 * It reads `(path) => get(path)` before such a one that comes after it. Work that is read first has to say what it
 * gives, as `() => get<User>(path)` does.
 *
 * Two that are generic say nothing to each other. Of `work: copyOf` and a `done` that takes any `Outcome<T>` with a
 * name, one has to say what it is of, as `work: copyOf<Named>` does. A helper generic in what its own `done` says has
 * to say what its work gives, as `work: get<T>`, or call it, as `work: (path) => get(path)`. One generic in what its
 * work gives, `(work: () => T, done: (outcome: Outcome<T>) => void)`, is taken, since the compiler lets what a `T`
 * settles with pass for a `T` and for what that is limited to, and is wrong for work that gives a promise. It has to
 * take an `Outcome<Awaited<T>>`, and to hand on an `Awaited<T>`.
 *
 * Nor does the compiler find every `T` there is. Work has to say its own where it promises a promise, as
 * `work: queued<User>`, or where what limits it leaves out what its `done` says, as JSON that may be text does an
 * `object`: `const settled: Promise<object> = json()` is refused as well.
 *
 * What a program says of its work itself is taken as it is: `Work<In, Out>` written beside it, or an `Out` given to
 * what builds it. So is a value with a `then` that the compiler does not see is a promise's, as where that is a
 * `Function`, or may be missing. And what is written out in the work of a load, a call, a run or a write is read as any
 * function's is: `async () => ({ kind: 'a' })` gives a `string`, and `'a' as const` gives an `'a'`.
 *
 * Work of several signatures is held to what a call of it comes to, which is `AsCalled`. Where that picks one with a
 * `T` of its own, what this gives has to be told by what limits the `T`, as an item of a table is, and a part of a
 * `User` that the `T` names is not. Called in work written in place, `(key) => pick(key)`, it gives what it does for
 * the one. The signatures of what is declared in several places, an interface or a function of a namespace, are taken
 * in that order, though a call looks at the last place first, which a type does not tell.
 */
type Said<Out> = [Followed<Out>] extends [false] ? unknown : Refused<SettledSays>
/** Why a `done` is refused that says it is handed a promise, and work whose promise passes for what it says. */
type SettledSays = 'a done is handed what a promise settles with, and never a promise'
/** Whether it has a `then` that is a function, or may be one, as an `object` may. */
type Followed<Out> = Out extends unknown
  ? Required<Out> extends { then: infer Then }
    ? Then extends Function
      ? true
      : (() => void) extends Then
        ? true
        : false
    : false
  : never
/**
 * What work that fits a `done` taken at its word is held to besides. A promise passes for an `Out` of `{}` itself, or
 * for one of something to `cancel`, whatever it settles with. So work is asked again, by the promises it gives alone:
 * each has to settle with what the `done` takes, and with nothing that is followed in turn. It is asked with what it
 * will be handed, its input and its scope, since those say what it gives where it is generic in them.
 *
 * It is asked apart from the form, which lets more through. The compiler may read the form's `Out` out of the work and
 * not the `done`, and does not say of a type held to two things at once that what it is given has nothing in common
 * with them, however deep that is. That a `W` or `D` of `never` gives itself is how the compiler finds the two, which
 * are the work and the `done` as they are written. It asks before it has found them too, and is told nothing then.
 *
 * The `Out` is found in the `done` alone, here and in the form. Found in the work it could be the `object` that the
 * work's own `T` is limited to, which a `done` that is generic would then be read as taking.
 *
 * What is asked of the `done` is one type or none. Beside a second, the compiler would no longer say of what the `done`
 * gives back that it has nothing in common with what may be: a `{ data: { cuont: 1 } }` would pass for a change.
 */
type HeldTo<W, D, In, Out, Given> = {
  readonly work: [W] extends [never]
    ? W
    : unknown extends W
      ? unknown
      : Holding<AsCalled<W, In, Given>, Unread<In>, Takes<D, Unread<Out>>, Given>
  readonly done?: [D] extends [never] ? D : Said<Takes<D, Out>>
}
/**
 * Finds which fields a load or a call is written with, `args` among them or not, and has an `args` be there where it is
 * named. One that may be missing hands the work nothing, which is not what the rest of its type says it is handed. One
 * that is `undefined` and nothing else is taken by the form before, which has no `args`.
 */
type Naming<Fields extends PropertyKey> = ([Fields] extends [PropertyKey]
  ? unknown
  : { readonly [K in Fields]: unknown }) &
  ('args' extends Fields ? { readonly args: {} } : unknown)
/**
 * What work is handed: what its `args` makes, or what it is without one. An `args` with a parameter is not looked at
 * until the rest has been, and until then what the work takes says it, where what it would be without one is wrong.
 */
type Fed<Fields, In, Without = undefined> = 'args' extends Fields ? In : Unread<Without>
/**
 * What a `done` is written to take, or `Out` where it does not say, as one that takes no outcome does not. One that is
 * either of two is asked whole, since what it is handed has to be what both of them take.
 */
type Takes<D, Out> = [D] extends [(outcome: infer Taken, ...given: never) => unknown]
  ? unknown extends Taken
    ? Out
    : [ValueOf<Taken>] extends [never]
      ? Out
      : ValueOf<Taken>
  : Out
/** The value of what a `done` takes, however that is written. What tells of a failure has none, whatever it says. */
type ValueOf<Taken> = Taken extends { readonly ok: false }
  ? never
  : Taken extends { readonly value?: infer Own }
    ? Own
    : never
/**
 * Each refusal is what the work should have been, for the compiler to explain, beside a `Refused` that nothing is. Work
 * that may be either of two is refused whole: told that the one that fits is taken, the compiler would let the other
 * pass for it, as work that gives a number passes for work that gives any `{}`. And work that gives a promise is told
 * of a promise alone, since one passes for an `Out` with no field that has to be there, whatever it settles with.
 *
 * What is asked of the work, here and in `SettlesWith`, is the limit of an `infer`, which the compiler holds what it
 * finds to as it holds an argument to a parameter. So the `{ name }` of a helper that is generic in the name passes for
 * a `{ name: string }`. Asked outright whether that extends the other, the compiler does not say.
 */
type Holding<W, In, Out, Given> = [W] extends [infer _ extends Settling<In, Out, Out, Given>]
  ? SettlesWith<W, In, Out, Given> extends true
    ? unknown
    : Settling<In, Extract<GivenBy<W>, Unfollowed>, Out, Given> & Refused<SettledSays>
  : [W] extends [infer _ extends (input: In, scope: Given) => unknown]
    ? Settling<In, W extends (...given: never) => PromiseLike<unknown> ? never : Out, Out, Given> &
        Refused<SettledUnlike>
    : Refused<HandedUnlike>
/** Why work is refused that does not take what it is handed. The compiler says what of it, where that is of a kind. */
type HandedUnlike = 'work takes what it is handed'
/**
 * What work with several signatures is held to where its `done` is all that is asked of what it gives: that one of them
 * takes what the work is handed. A `done` that says nothing fits what comes of none, and to the compiler the work fits
 * by a signature that takes nothing.
 *
 * In a helper that is generic in the work that cannot be told, and nothing is refused. There the compiler holds the
 * work to what would be asked with an `any` for a `T`, unless it finds an `infer` in the question or a `W` by itself.
 */
type Reached<W, In, Given> = true extends Missed<W, In, Given> ? Refused<HandedUnlike> : unknown
type Missed<W, In, Given> = [0] extends [1 & W]
  ? false
  : true extends Several<W>
    ? Untaken extends AsCalled<W, In, Given>
      ? true
      : false
    : false
/** Why work is refused that settles with something else. The compiler says with what, from what is beside this. */
type SettledUnlike = 'a done takes what its work settles with'
/**
 * Asked first as the compiler asks it, which finds what a `T` of the work stands for as it answers: a value it gives
 * has to be an `Out` and no promise. That it settles with no promise is asked apart, since the compiler lets a number
 * pass for something that only may have a `cancel` where it asks for two things at once. Where that finds nothing, as
 * with a table of what its `T` says, what it gives with nothing put for its `T` is looked at instead.
 */
type SettlesWith<W, In, Out, Given> = [W, W] extends [
  infer _Now extends Settling<In, Unfollowed, Unfollowed, Given>,
  infer _Later extends Settling<In, Out & Unfollowed, Out, Given>,
]
  ? true
  : Compared<W, In, Out, Given>
/**
 * Whether nothing it gives slips by. That cannot be told of an `unknown`, or of a promise of one: neither is taken.
 * What it gives is read without what it is handed, which may be generic in a helper, and then it is asked whether it
 * gives that of what it is handed: a key in that may say otherwise.
 */
type Compared<W, In, Out, Given> = W extends (...given: never) => infer Gives
  ? [W] extends [infer _ extends (input: In, scope: Given) => Gives]
    ? unknown extends Gives
      ? false
      : true extends Slips<Gives, Out>
        ? false
        : true
    : false
  : false
/** Whether any of what it gives is followed to what is no `Out`, and passes for one or is followed in turn. */
type Slips<Gives, Out> = Gives extends unknown
  ? [Followed<Gives>] extends [false]
    ? false
    : Gives extends PromiseLike<infer Settled>
      ? unknown extends Settled
        ? true
        : Followed<Settled> | ([Gives] extends [Out] ? true : false)
      : true
  : never
type Settling<In, Now, Out, Given> = (input: In, scope: Given) => Now | PromiseLike<Out>
/** Nothing is this. Beside the work a form takes, it keeps a `T` from being settled before the work is asked. */
type Unsettled = Refused<'nothing is this'>
/** What nothing follows: it has no `then`, or one that cannot be called. */
type Unfollowed = Uncalled | (object & { readonly then?: Uncalled | (object & { readonly apply?: Uncalled }) })
type Uncalled = string | number | bigint | boolean | symbol | null | undefined | void

/** An ask's answer as a step gives it: what it declares, or that as it was read from data. */
type Answer<Q extends AskShape> = Settled<Q['answer'] | Read<Q['answer']>>

type Ends<R, H extends string, Q extends AskShape> =
  | Answer<Q>
  | Refusal
  | Forwarding<Q>
  | AnsweredWith<Answer<Q> | Refusal | Forwarding<Q>, Next<R, H> | undefined>

declare const LENT: unique symbol
/**
 * What work is given beside its input: a signal, a way to ask a state of its system, a way to report `P` where it has
 * a type of progress, what to run as it ends and a way to report what its outcome cannot carry. Where it has no type
 * of progress, `progress` is nothing to call, and work is called without one. `B` is what it may borrow, by name.
 */
export type WorkGiven<P, N extends Net = never, B = None> = {
  readonly signal: Dropped
  readonly ask: Ask<N>
  /**
   * What to run when the work ends or is dropped, whichever is first: what is deferred runs last first, and once. It
   * gives a way to take it back. One that throws fails the work, once every other has run.
   */
  readonly defer: (cleanup: () => unknown) => () => void
  /**
   * Reports what went wrong that no outcome of the work can carry: a defect of the state the work is of, whether or not
   * the work is still live. A cleanup that throws as the work is dropped is reported so.
   */
  readonly defect: (error: unknown) => void
  /** Work written for one net is work of that net: what it may ask is not what another's may. */
  readonly [NET]?: (net: N) => N
} & ([P] extends [never]
  ? { readonly progress?: undefined }
  : {
      /** What it reports may be what it read from data, as it is. */
      readonly progress: (update: P | Read<P>) => void
    }) &
  // There is no `use` where there is nothing to borrow, and work written for that is work of any state
  ([keyof B] extends [never]
    ? unknown
    : {
        /**
         * Borrows what the state this is the work of, or one above it, holds under `name`, where its shape names it.
         * The handle is the one selected as this work's input was, waited for where it is not ready. It is the
         * callback's until what that returns has settled, which is what this gives: let nothing use it later. A
         * borrow that cannot be made rejects with a `code` and calls nothing. What stands in for it returns the promise
         * it is given, or `Promise.resolve(callback(…))`. An `async` one awaits the callback, and says itself that it
         * gives a `Promise<Awaited<Out>>`: left to the compiler it is typed as a promise of what the callback returned,
         * which may be a promise. So is a `then` or a `new Promise` that is handed that.
         */
        readonly use: <K extends keyof B & string, Out>(
          name: K,
          callback: (this: void, held: B[K], scope: BorrowScope) => Out | PromiseLike<Out>,
        ) => Promise<Awaited<Out>>
        /** Work written for one handle is no work of a state that holds another under its name. */
        readonly [LENT]?: B
      })

/** A signal with a way to listen to it, on every platform. */
type Cancelled = Dropped extends Cancellation ? Dropped : Cancellation

interface BorrowScope {
  /** Aborted when the work is dropped or ends, and when what is borrowed is to be let go. */
  readonly signal: Cancelled
}

/**
 * Work: a value in and a value out. It is given a signal, a way to report progress and a way to ask, and nothing of
 * its state. Work that is given no type of progress can report none.
 *
 * An answer passes its declared arguments or prepared input to work. The value is frozen at runtime
 * even when its declared type allows mutation. Copy any fields an outside function will change.
 */
export type Work<In, Out, P = never, N extends Net = never, B = None> = (
  this: void,
  input: In,
  scope: WorkGiven<P, N, B>,
) => NowOrLater<Out>

declare const BUILT: unique symbol
/**
 * An entry made by the builder its table is given, so that its work's types are those of one call. Only a builder
 * makes one: the mark is a key nothing outside this file can write.
 */
export interface Built<Kind extends string> {
  readonly [BUILT]: Kind
}

declare const FOR: unique symbol
/**
 * An entry a builder made for one state, carrying what it was typed against: the root's shape, the state's path, its
 * events and the ask. An entry made for one state is no entry of another, whose data and scope its steps were not
 * written for.
 */
export interface BuiltFor<Kind extends string, Against> extends Built<Kind> {
  readonly [FOR]: (against: Against) => Against
}

/**
 * What prepare hands its work, of all it may return: what it refuses, forwards, or answers beside a change is the
 * answer's and no input. `never` where that is all it returns, since the work then never runs.
 */
type Handed<In> = In extends Forwarded | Answered | Refusal ? never : In
/** What a `prepare` hands its work, as it is written: what `MadeBy` is to an `args`. */
type PreparedBy<F> = 0 extends 1 & F ? [F] : F extends (...given: never) => infer Made ? [InputOf<Made>] : unknown
type InputOf<Made> = Made extends PreparedWith<infer In, infer _Next> ? In : Handed<Made>

interface Phases<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  Q extends AskShape,
  K extends string,
  In,
  Gives,
  W,
  Says,
  Made,
  Hands,
  D,
  Res extends Ends<R, H, Q> = Ends<R, H, Q>,
> {
  /**
   * Refuse, answer at once, forward, or prepare the input for work and optionally change the state.
   * Arguments retain their declared types for passing to work. They are frozen at runtime. Copy before editing.
   */
  readonly prepare: (
    this: void,
    args: ArgsOf<Q>,
    scope: AnswerScope<R, H, E, I, Q, K>,
  ) =>
    | Settled<Handed<In>>
    | PreparedWith<In, Next<R, H> | undefined>
    | Refusal
    | Forwarding<Q>
    | AnsweredWith<Answer<Q> | Refusal | Forwarding<Q>, Next<R, H> | undefined>
  /** The input is frozen. Work reports progress to whoever asked. */
  readonly work: Giving<Handed<In>, OrSaid<Gives, W, Says>, ProgressOf<Q>, NetOf<R>, Lent<R, H>> &
    // Asked of what the `prepare` is written to make, as an `In` is what the ask was asked with where the compiler
    // finds none. A `done` that comes first settles what it is told by, `Made`, before the `prepare` is read. So this
    // has a type of its own, and is not asked until that is found. Nor is it of work with one signature, of which
    // `Reached` asks nothing: with a `prepare` that is a `Path` of a helper what it makes is never found
    (true extends Several<W>
      ? Hands extends [infer Input]
        ? Reached<W, Input, WorkGiven<ProgressOf<Q>, NetOf<R>, Lent<R, H>>>
        : unknown
      : unknown)
  /** A step of its own, run while the answering state is active. */
  readonly done: (
    this: void,
    outcome: Ended<Gives, W, Says, Made, WorkGiven<ProgressOf<Q>, NetOf<R>, Lent<R, H>>, D>,
    scope: AnswerScope<R, H, E, I, Q, K> & { readonly args: ArgsOf<Q>; readonly input: NoInfer<Handed<In>> },
  ) => Res
}

interface DirectPhases<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  Q extends AskShape,
  K extends string,
  Gives,
  W,
  Says,
  Res extends Ends<R, H, Q> = Ends<R, H, Q>,
> {
  readonly prepare?: undefined
  /** The input is frozen. Work reports progress to whoever asked. */
  readonly work: Giving<ArgsOf<Q>, OrSaid<Gives, W, Says>, ProgressOf<Q>, NetOf<R>, Lent<R, H>> &
    Reached<W, ArgsOf<Q>, WorkGiven<ProgressOf<Q>, NetOf<R>, Lent<R, H>>>
  /** A step of its own, run while the answering state is active. */
  readonly done: (
    this: void,
    outcome: Ended<Gives, W, Says, [ArgsOf<Q>], WorkGiven<ProgressOf<Q>, NetOf<R>, Lent<R, H>>>,
    scope: AnswerScope<R, H, E, I, Q, K> & { readonly args: ArgsOf<Q>; readonly input: ArgsOf<Q> },
  ) => Res
}

interface PhasesNoDone<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  Q extends AskShape,
  K extends string,
  In,
  Out,
> {
  /**
   * Refuse, answer at once, forward, or prepare the input for work and optionally change the state.
   * Arguments retain their declared types for passing to work. They are frozen at runtime. Copy before editing.
   */
  readonly prepare: (
    this: void,
    args: ArgsOf<Q>,
    scope: AnswerScope<R, H, E, I, Q, K>,
  ) =>
    | Settled<Handed<In>>
    | PreparedWith<In, Next<R, H> | undefined>
    | Refusal
    | Forwarding<Q>
    | AnsweredWith<Answer<Q> | Refusal | Forwarding<Q>, Next<R, H> | undefined>
  /** The input is frozen. Without `done`, the work's value is the answer and a work failure ends the ask `failed`. */
  readonly work: Work<Handed<In>, Out, ProgressOf<Q>, NetOf<R>, Lent<R, H>>
  readonly done?: undefined
}

interface DirectPhasesNoDone<R, H extends string, Q extends AskShape, Out> {
  readonly prepare?: undefined
  /** The input is frozen. Without `done`, the work's value is the answer and a work failure ends the ask `failed`. */
  readonly work: Work<ArgsOf<Q>, Out, ProgressOf<Q>, NetOf<R>, Lent<R, H>>
  readonly done?: undefined
}

declare const ANSWERS: unique symbol
/** What an answer handler's return value gives as the ask's answer value, stripped of refusals and forwards. */
type AnswerResult<Res> =
  Res extends AnsweredWith<infer V, unknown> ? Exclude<V, Refusal | Forwarded> : Exclude<Res, Refusal | Forwarded>

/**
 * A two-phase answer the builder made, for the state at `H` under `R` alone. Contravariant in `K` so an entry built
 * outside a table literal fits any ask whose shape it satisfies while an explicitly typed `answer<'A'>` still rejects
 * placement under another ask; covariant in `Ans` so mismatched `work` results report the type mismatch directly.
 */
type TwoPhase<
  R,
  H extends string,
  E extends AnyEvent,
  A extends Asks,
  I extends AnyEvent,
  K extends keyof A & string,
  Ans = Answer<A[K]>,
> = BuiltFor<'answer', readonly [R, H, E, I]> & {
  readonly [ANSWERS]: (key: K) => Ans
}

/**
 * TypeScript 5.7 uses the first matching callback shape to infer a return type before it chooses an overload.
 * Keep the promise overloads first. The intersection leaves every promise valid (it is an object) and keeps
 * T visible to synchronous work, so both kinds of callback retain literal answers.
 */
type AnswerPromise<T> = PromiseLike<T> & (T | object)

type AnswerBuilder<R, H extends string, E extends AnyEvent, A extends Asks, I extends AnyEvent> = {
  /** Promised answers without `done`, with or without `prepare`. */
  <K extends keyof A & string, const Out extends Answer<A[NoInfer<K>]> = Answer<A[NoInfer<K>]>>(
    phases: DirectPhasesNoDone<R, H, A[NoInfer<K>], AnswerPromise<Out>>,
  ): TwoPhase<R, H, E, A, I, K, Awaited<Out>>
  <
    K extends keyof A & string,
    In = ArgsOf<A[NoInfer<K>]>,
    const Out extends Answer<A[NoInfer<K>]> = Answer<A[NoInfer<K>]>,
  >(
    phases: PhasesNoDone<R, H, E, I, A[NoInfer<K>], NoInfer<K>, In, AnswerPromise<Out>>,
  ): TwoPhase<R, H, E, A, I, K, Awaited<Out>>
  /** Key-less two-phase answer without `prepare`, with `done`. */
  <
    K extends keyof A & string,
    const Out = unknown,
    Res extends Ends<R, H, A[NoInfer<K>]> = Ends<R, H, A[NoInfer<K>]>,
    Says = Out,
    const Gives = NowOrLater<Says>,
    W = unknown,
  >(
    phases: DirectPhases<R, H, E, I, A[NoInfer<K>], NoInfer<K>, Gives, W, Says, Res> & AsWritten<W>,
  ): TwoPhase<R, H, E, A, I, K, IsUnion<K> extends true ? AnswerResult<Res> : Answer<A[K]>>
  /** Key-less two-phase answer without `prepare` or `done`: `work`'s value is the answer. */
  <K extends keyof A & string, const Out = Answer<A[NoInfer<K>]>>(
    phases: DirectPhasesNoDone<R, H, A[NoInfer<K>], Out>,
  ): TwoPhase<R, H, E, A, I, K, Awaited<Out>>
  /** Key-less two-phase answer with `prepare` and without `done`: `work`'s value is the answer. */
  <K extends keyof A & string, In = ArgsOf<A[NoInfer<K>]>, const Out = Answer<A[NoInfer<K>]>>(
    phases: PhasesNoDone<R, H, E, I, A[NoInfer<K>], NoInfer<K>, In, Out>,
  ): TwoPhase<R, H, E, A, I, K, Awaited<Out>>
  /** Key-less two-phase answer with `prepare` and `done`. */
  <
    K extends keyof A & string,
    In = ArgsOf<A[NoInfer<K>]>,
    Out = unknown,
    Res extends Ends<R, H, A[NoInfer<K>]> = Ends<R, H, A[NoInfer<K>]>,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    F = unknown,
    P = unknown,
    D = unknown,
  >(
    phases: Phases<R, H, E, I, A[NoInfer<K>], NoInfer<K>, In, Gives, W, Says, PreparedBy<F>, PreparedBy<P>, D, Res> &
      AsWritten<W, D> & { readonly prepare: AsFound<F> & AsFound<P> },
  ): TwoPhase<R, H, E, A, I, K, IsUnion<K> extends true ? AnswerResult<Res> : Answer<A[K]>>
}

type Answerer<R, H extends string, E extends AnyEvent, I extends AnyEvent, Q extends AskShape, K extends string> = (
  this: void,
  args: ArgsOf<Q>,
  scope: AnswerScope<R, H, E, I, Q, K>,
) => Ends<R, H, Q>

/** Answers written as they are: each a step, and none what a builder made, which is had only through the builder. */
type AnswerTable<R, H extends string, E extends AnyEvent, A extends Asks, I extends AnyEvent> = {
  readonly [K in keyof A & string]?: Answerer<R, H, E, I, A[K], K>
}

/** Answers written through the builder: a step, or a two-phase answer it made for this state. */
type BuiltAnswers<R, H extends string, E extends AnyEvent, A extends Asks, I extends AnyEvent> = {
  readonly [K in keyof A & string]?: Answerer<R, H, E, I, A[K], K> | TwoPhase<R, H, E, A, I, K>
}

type Step<R, H extends string, E extends AnyEvent, I extends AnyEvent> = (
  this: void,
  scope: Scope<R, H, E, I>,
) => Next<R, H> | void

interface HoldScope<E extends AnyEvent, I extends AnyEvent> {
  readonly signal: Dropped
  /** Use the update's own report after await to preserve its cause on every platform. */
  readonly report: (event: Read<E | I>) => void
}

interface AcquireScope<E extends AnyEvent, I extends AnyEvent> extends HoldScope<E, I> {
  /** Aborted when this instance retires, even if acquisition finished long ago. */
  readonly retiring: Cancelled
}

interface HoldOptions<R, H extends string, E extends AnyEvent, I extends AnyEvent, In, Held> {
  /** Work, given also a way for what it holds to report an event to its state. */
  readonly acquire: (this: void, input: In, scope: AcquireScope<E, I>) => Held | PromiseLike<Held>
  readonly release: (this: void, held: Awaited<Held>) => unknown
  readonly acquired?: Step<R, H, E, I>
  readonly failed?: (this: void, failure: WorkFailure, scope: Scope<R, H, E, I>) => Next<R, H> | void
}

/**
 * A short hold gets the state's data and `{ signal, report }`. Its signal aborts on retirement,
 * even when the returned cleanup must wait for an earlier update to finish.
 */
type ShortHold<R, H extends string, E extends AnyEvent, I extends AnyEvent> = (
  this: void,
  data: Read<DataAt<R, H>>,
  scope: HoldScope<E, I>,
) => ((this: void) => unknown) | void | PromiseLike<((this: void) => unknown) | void>

// TypeScript lets a callback returning anything satisfy () => void. Include undefined explicitly
// for void inputs so a selector returning a promise is checked even when acquire ignores its input.
type HoldInput<T> = Settled<T> | (void extends T ? undefined : never)

// Infer the whole return type, including unions, before checking that the selector is synchronous. An `any` is not told
// apart from the rest first.
type HoldSelector<Data, In> = Selected<In, Data, HoldInput<In>>
// While the compiler looks for the `In`, the second of the two hangs on it. So it sees two functions, and looks at a
// selector that is generic itself, and declared elsewhere, before it settles the `In`. Once that is found both are one
// function. Held to two, what the selector gives could have nothing in common with what `acquire` takes, and the
// compiler would not say so. So what they are made of is handed in: written here it would be made twice, and they would
// be two. The first hangs on nothing, or the compiler would make any text of an `'a'` that the selector gives, and it
// is first since the compiler explains the first that does not fit.
type Selected<In, Data, Gives> = Selects<Data, Gives> &
  ([In] extends [unknown] ? Selects<Data, Gives> : Selects<Data, In>)
interface Selects<Data, Gives> {
  (this: void, data: Data): Gives
}

/**
 * An `args` as it is found, that makes no promise. It is handed to what a hold takes and not written there: the
 * compiler would then hang it on what the `args` returns, and call a function in that circular where the `update` comes
 * first.
 */
type HoldAsked<In, A> = AsFound<A> & NoPromise<In, A, Unpromising<MakesAny<In, A>>>

type HoldFields<R, H extends string> = readonly (keyof DataAt<R, H> & string)[] | undefined

type SelectedHold<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  In,
  Held,
  From extends HoldFields<R, H>,
  Asked,
> = {
  /** Select again on changes to these fields. An empty list selects once on entry. */
  readonly from?: From
  /** A part of a step: what it makes of the data is what acquiring is given. */
  readonly args: HoldSelector<HoldGiven<DataAt<R, H>, From>, In> & Asked
  /** Reconfigure in place. Without this, changed arguments replace the resource. */
  readonly update?: (this: void, held: Awaited<Held>, input: NoInfer<In>, scope: HoldScope<E, I>) => unknown
} & ([From] extends [readonly [string, ...string[]] | readonly [...string[], string]]
  ? { readonly from: From }
  : { readonly update?: undefined })

declare const HELD: unique symbol
/** A full hold a builder made, carrying the type of its handle. A short one carries none, so no shape can name it. */
interface Lending<Held> extends Built<'hold'> {
  readonly [HELD]: Held
}

type HoldBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent> = {
  <Held = unknown>(
    hold: HoldOptions<R, H, E, I, undefined, Held> & {
      readonly from?: readonly [] | undefined
      readonly args?: undefined
      readonly update?: undefined
    },
  ): Lending<Awaited<Held>>
  // After the first, so that a handler with no parameters is typed by what a full hold takes. The compiler types it
  // once, and as part of a short hold the state it moves to would be any string
  (hold: ShortHold<R, H, E, I>): Built<'hold'>
  // Keep an earlier acquire annotation as a source of inference and allow an
  // undefined selection when acquire comes first.
  <In = undefined, Held = unknown, const From extends HoldFields<R, H> = undefined, A = unknown>(
    hold: HoldOptions<R, H, E, I, In, Held> & SelectedHold<R, H, E, I, In, Held, From, HoldAsked<In, A>>,
  ): Lending<Awaited<Held>>
  // TypeScript can check a named update before an inline selector. Try again
  // with args as the sole source of In. The temporary never fits any parameter
  // until inference finishes. Check the callback as a whole so all its overloads
  // participate, and a wide acquire parameter cannot widen the selected value.
  <In = never, Held = unknown, const From extends HoldFields<R, H> = undefined, A = unknown>(
    hold: HoldOptions<R, H, E, I, NoInfer<In>, Held> &
      SelectedHold<R, H, E, I, In, Held, From, HoldAsked<In, A>> & { readonly update: unknown },
  ): Lending<Awaited<Held>>
}

type OwnOptions<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  Kind extends 'write' | 'run',
  In,
  Gives,
  W,
  Says,
  Made,
  D,
> = {
  /** What it reports is what the shape of its state says its work's progress is. */
  readonly work: Giving<In, OrSaid<Gives, W, Says>, Reports<At<R, H>>, NetOf<R>, Lent<R, H>>
  /** A step for each update the work reports, in the order it reported them and before its `done`. */
  readonly progress?: (this: void, update: Reports<At<R, H>>, scope: Scope<R, H, E, I>) => Next<R, H> | void
} & (Kind extends 'write'
  ? {
      readonly done: (
        this: void,
        outcome: Ended<Gives, W, Says, Made, WorkGiven<Reports<At<R, H>>, NetOf<R>, Lent<R, H>>, D>,
        scope: Scope<R, H, E, I>,
      ) => Next<R, H> | void
    }
  : {
      readonly done?: (
        this: void,
        outcome: Ended<Gives, W, Says, Made, WorkGiven<Reports<At<R, H>>, NetOf<R>, Lent<R, H>>, D>,
        scope: Scope<R, H, E, I>,
      ) => Next<R, H> | void
    })

type OwnBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent, Kind extends 'write' | 'run'> = {
  <Out = unknown, Says = Out, Gives = NowOrLater<Says>, W = unknown>(
    own: OwnOptions<R, H, E, I, Kind, undefined, Gives, W, Says, [undefined], unknown> &
      AsWritten<W> & { readonly args?: undefined },
  ): Built<Kind>
  <In = undefined, Out = unknown, Says = Out, Gives = NowOrLater<Says>, W = unknown, A = unknown, D = unknown>(
    own: OwnOptions<R, H, E, I, Kind, In, Gives, W, Says, MadeBy<A>, D> &
      AsWritten<W, D, In> & {
        /** A part of a step: what it makes of the data is what the work is given. */
        readonly args: Making<In, W, A, [data: Read<DataAt<R, H>>]>
      },
  ): Built<Kind>
}

/** What an `args` gives: what is asked for, or `null`, `undefined` or `false` to ask for nothing under that key. */
type Asked<T> = Settled<T> | null | undefined | false

/**
 * An `args` that is found as it is written, `A`, and makes an `In`. The compiler finds the `In` in all that it gives
 * but a `null`, an `undefined` and a `false`. In what is `Asked` it would look at each of several things by itself, and
 * settle on one.
 */
type Selecting<A, In, Given extends unknown[]> = ArgsAsFound<A, In> &
  Finding<In, Given, null | undefined | false> &
  ((this: void, ...given: Given) => SettledWhole<In> | null | undefined | false) &
  NoPromise<In, A, Unpromising<MakesAny<In, A>>>
/** The same for the `args` of a run, a write and a call, which ask for nothing by no `null` or `false`. */
type Making<In, W, A, Given extends unknown[]> = ({ several: KnownSeveral<W> } extends {
  several: [0] extends [1 & In] ? boolean : true
}
  ? ArgsAsFound<A, In>
  : AsFound<A>) &
  Finding<In, Given> &
  ((this: void, ...given: Given) => InOrNothing<In, W, A>) &
  NoPromise<In, A>
/**
 * An `args` as the compiler finds an `In` by it, in all that it gives but what is `Beside`. That is only to find it,
 * and is not there once it is: of what is held to two functions the compiler says no longer that what it gives has
 * nothing in common with what it has to.
 */
type Finding<In, Given extends unknown[], Beside = never> = [In] extends [unknown]
  ? unknown
  : (this: void, ...given: Given) => In | Beside

/** What must be given to start a state of the shape `S`: its own given fields, and those of the states it enters. */
type Entering<S> = Given<S> & GivenBelow<S>

/**
 * `T` where it gives the fields `W` and no other, or asks for nothing: a table with a field more, a list, a promise
 * and a value that is no table at all are each nothing a state is started with.
 */
type Only<T, W> = T extends null | undefined | false
  ? T
  : T extends object
    ? Exclude<keyof T, keyof W> extends never
      ? T
      : never
    : never

/**
 * A state this one starts, which is one `state` made. `args` gives the fields its shape marks as given, its own and
 * those of the states it starts in, and is needed where it marks any. What it reports is handled by this state as an
 * event of its own, so its shape may report only what this state raises.
 */
type Start<
  I extends AnyEvent,
  CS extends Shape,
  CE extends AnyEvent,
  CA extends Asks,
  Given extends unknown[],
  Gives,
  CR = never,
> = {
  readonly state: ([Reported<CS>] extends [I] ? State<CS, CE, CA, CR> : never) & Untold<CR>
} & (keyof Entering<CS> extends never
  ? { readonly args?: (this: void, ...given: Given) => Gives & Only<Gives, None> }
  : { readonly args: (this: void, ...given: Given) => Gives & Only<Gives, Entering<CS>> })

declare const STARTS: unique symbol
/**
 * An entry `start` made, carrying the state it starts and whether one runs for each key. A shape that says what its
 * state starts is held to it: the same state, one for each key where it says `Each`, and nothing else.
 */
export interface BuiltStart<C, R = never> extends Built<'start'> {
  readonly [STARTS]: (started: C) => C
  /** What the state it starts is refused for, beside it, so a shape that names the state without it still fits. */
  readonly [CARRIED]?: R
}
declare const CARRIED: unique symbol

/**
 * Each of `starts`, `follows` and `loads` takes, after its own, the fields given outright as `K`, the field it is
 * declared for each key of as `Many`, and what its `from` was written as.
 */
interface StartBuilder<R, H extends string, I extends AnyEvent> {
  <
    CS extends Shape,
    CE extends AnyEvent,
    CA extends Asks,
    Gives extends Asked<Givable<Entering<CS>>>,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    CR = never,
  >(
    start: Asking<From, Many> & Start<I, CS, CE, CA, StartGiven<DataAt<R, H>, Many>, Gives, CR>,
  ): BuiltStart<[Many] extends [string] ? Each<State<CS, CE, CA>> : State<CS, CE, CA>, CR>
}

/**
 * The states a state starts, by name: where its shape says what they are, those, and the definition says how each is
 * started; where it does not, any.
 */
type StartsKey<R, H extends string, S, I extends AnyEvent> = [keyof StartsOf<S>] extends [never]
  ? { readonly starts?: (this: void, start: StartBuilder<R, H, I>) => Readonly<Record<string, Built<'start'>>> }
  : {
      readonly starts: (
        this: void,
        start: StartBuilder<R, H, I>,
      ) => {
        readonly [K in keyof StartsOf<S>]: BuiltStart<StartsOf<S>[K], unknown>
      }
    }

/** Why a state has no `setup`. */
type NoSetup = 'a state has no setup: what it does as it is entered is its entered, and what it holds outside its holds'
/** Why a state has no `invariants`. */
type NoInvariants = 'a state has no invariants: invariants were removed from the door'
/** Why an `entered` gives no function. */
type NoEnteredCleanup = 'an entered gives no function: what is undone as the state is left is given by its holds'
/** A function, which an `entered` may be written to give, so that what refuses it can say why. */
type Undone = (this: void, ...given: never[]) => unknown
/** Refuses, on `D` and each state under it, an `entered` that gives a function, where what it gives is known. */
type EnteredUndoesNothing<D> = (D extends { readonly entered: (...given: never) => infer G }
  ? 0 extends 1 & G
    ? unknown
    : [Extract<G, Undone>] extends [never]
      ? unknown
      : { readonly entered: Refused<NoEnteredCleanup> }
  : unknown) &
  (D extends { readonly states: infer T }
    ? { readonly states: { readonly [K in keyof T]: EnteredUndoesNothing<T[K]> } }
    : unknown)

/**
 * What refuses a definition `D` that starts a state its shape `S` does not say it starts, at the `starts` that does,
 * wherever it is. Where no state of the shape says what it starts, any may start any, and `child` takes any name.
 * Where one does, `child` is typed by what they say, so each state starts only what its own shape says: one whose
 * shape says nothing starts nothing.
 */
type OnlyStarts<D, S> = [KeysOfAny<StartTables<S>>] extends [never] ? unknown : StartsWithin<D, S>
type StartsWithin<D, S> = (D extends { readonly starts: (...given: never) => infer B }
  ? [Exclude<keyof B, keyof StartsOf<S>>] extends [never]
    ? unknown
    : { readonly starts: `starts what its shape does not say: ${Exclude<keyof B, keyof StartsOf<S>> & string}` }
  : unknown) &
  (D extends { readonly states: infer T }
    ? S extends { readonly states: infer Below }
      ? { readonly states: { readonly [K in keyof T & keyof Below]: StartsWithin<T[K], Below[K]> } }
      : unknown
    : unknown)

/** Refuses, on `D` and each state under it, an `answers` builder that returns a key its asks `A` do not declare. */
type OnlyAnswers<D, A extends Asks> = (D extends { readonly answers: (...given: never) => infer B }
  ? [Exclude<keyof B, keyof A>] extends [never]
    ? unknown
    : { readonly answers: Refused<`answers what its asks do not declare: ${Exclude<keyof B, keyof A> & string}`> }
  : unknown) &
  (D extends { readonly states: infer T }
    ? { readonly states: { readonly [K in keyof T]: OnlyAnswers<T[K], A> } }
    : unknown)

interface Follow<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  From,
  Many,
  Args,
  Rows,
  Name extends string,
  A,
  N,
> {
  readonly args?: Selecting<A, Args, ArgsGiven<DataAt<R, H>, From, Many>>
  readonly feature: string
  readonly view: string
  /** A step for the rows the runtime has, each time it has them. It surely sets no field the follow is asked from. */
  readonly updated: Delivering<
    Rows,
    Keyed<R, H, E, I, KeyOf<Many>>,
    N,
    H,
    NoInfer<Circling<From, Many>>,
    A,
    NoInfer<Titled<'follow', Name>>
  >
}

interface FollowBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent> {
  <
    Args = undefined,
    Rows = unknown,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = unknown,
    N extends Next<R, H> | void = Next<R, H> | void,
  >(
    follow: Asking<From, Many> & Follow<R, H, E, I, From, Many, Args, Rows, Name, A, N>,
  ): Built<'follow'> & WrittenAs<Name>
}

interface Load<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  From,
  Many,
  In,
  P,
  Name extends string,
  A,
  Done,
  Reported,
  W,
  Handing,
> {
  readonly args?: Selecting<A, In, ArgsGiven<DataAt<R, H>, From, Many>>
  readonly work: W
  /** Each surely sets no field the load is asked from. */
  readonly done: Delivering<
    Handing,
    Keyed<R, H, E, I, KeyOf<Many>>,
    Done,
    H,
    NoInfer<Circling<From, Many>>,
    A,
    NoInfer<Titled<'load', Name>>
  >
  readonly progress?: Delivering<
    P,
    Keyed<R, H, E, I, KeyOf<Many>>,
    Reported,
    H,
    NoInfer<Circling<From, Many>>,
    A,
    NoInfer<Titled<'load', Name>>
  >
}

/** A view the net names: what it is given and the rows it has are the net's to say. */
type NetFollow<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  From,
  Many,
  F,
  W,
  V,
  Name extends string,
  A,
  N,
> = {
  readonly feature: F
  readonly view: W
  /** A step for the rows the runtime has, each time it has them. It surely sets no field the follow is asked from. */
  readonly updated: Delivering<
    V extends { readonly rows: infer Rows } ? Rows : never,
    Keyed<R, H, E, I, KeyOf<Many>>,
    N,
    H,
    NoInfer<Circling<From, Many>>,
    A,
    NoInfer<Titled<'follow', Name>>
  >
} & (TakesNothing<ArgsOf<V>> extends true
  ? {
      readonly args?: AsFound<A> &
        ((this: void, ...given: ArgsGiven<DataAt<R, H>, From, Many>) => Asked<ArgsOf<V> | Read<ArgsOf<V>>>)
    }
  : {
      readonly args: AsFound<A> &
        ((this: void, ...given: ArgsGiven<DataAt<R, H>, From, Many>) => Asked<ArgsOf<V> | Read<ArgsOf<V>>>)
    })

interface NetFollowBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent, V extends Net['views']> {
  <
    F extends keyof V & string,
    W extends keyof V[F] & string,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = unknown,
    N extends Next<R, H> | void = Next<R, H> | void,
  >(
    follow: Asking<From, Many> & NetFollow<R, H, E, I, From, Many, F, W, V[F][W], Name, A, N>,
  ): Built<'follow'> & WrittenAs<Name>
}

/**
 * A load that asks: what `args` makes is the ask's arguments, and `done` is handed how the ask ended. `progress` is
 * handed what its answer reports while it is worked out.
 */
type AskingLoad<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  From,
  Many,
  Q,
  Name extends string,
  A,
  Done,
  Reported,
> = {
  /** Each surely sets no field the load is asked from. */
  readonly done: Delivering<
    AskEnded<Shaped<Q>>,
    Keyed<R, H, E, I, KeyOf<Many>>,
    Done,
    H,
    NoInfer<Circling<From, Many>>,
    A,
    NoInfer<Titled<'load', Name>>
  >
  readonly progress?: Delivering<
    ProgressOf<Q>,
    Keyed<R, H, E, I, KeyOf<Many>>,
    Reported,
    H,
    NoInfer<Circling<From, Many>>,
    A,
    NoInfer<Titled<'load', Name>>
  >
} & (TakesNothing<ArgsOf<Q>> extends true
  ? {
      readonly args?: AsFound<A> &
        ((this: void, ...given: ArgsGiven<DataAt<R, H>, From, Many>) => Asked<ArgsOf<Q> | Read<ArgsOf<Q>>>)
    }
  : {
      readonly args: AsFound<A> &
        ((this: void, ...given: ArgsGiven<DataAt<R, H>, From, Many>) => Asked<ArgsOf<Q> | Read<ArgsOf<Q>>>)
    })

/** An ask whose shape nothing says: any arguments, any answer, any kind of refusal, any progress. */
interface AnyAsk {
  readonly args: unknown
  readonly answer: unknown
  readonly refuses: string
  readonly progress: unknown
}

/** How often a read is asked again: every `ms`, and whether it waits that long before its first read too. */
export type Every = number | { readonly ms: number; readonly first?: 'immediately' | 'after' }

/** How often a read is asked again, and for one for each key how many keys may be read at once. */
type Pace<Many> = {
  readonly every?: Every | undefined
} & ([Many] extends [string]
  ? {
      /** How many keys may be read at once. The rest wait for a slot, in the order asked. */
      readonly concurrency?: number | undefined
    }
  : {
      /** One read is one at a time: only a read for each key has a number of them to hold to. */
      readonly concurrency?: undefined
    })

interface OwnLoads<R, H extends string, E extends AnyEvent, I extends AnyEvent> {
  <
    Out = unknown,
    P = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    Done extends Next<R, H> | void = Next<R, H> | void,
    Reported extends Next<R, H> | void = Next<R, H> | void,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
  >(
    load: Asking<From, Many> &
      Load<
        R,
        H,
        E,
        I,
        From,
        Many,
        undefined,
        P,
        Name,
        undefined,
        Done,
        Reported,
        Giving<undefined, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
        Ended<Gives, W, Says, [undefined], WorkGiven<P, NetOf<R>, Lent<R, H>>>
      > & {
        readonly args?: undefined
      } & Pace<Many> &
      AsWritten<W>,
  ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
  <
    In = undefined,
    Out = unknown,
    P = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = unknown,
    Done extends Next<R, H> | void = Next<R, H> | void,
    Reported extends Next<R, H> | void = Next<R, H> | void,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    D = unknown,
  >(
    load: Asking<From, Many> &
      Load<
        R,
        H,
        E,
        I,
        From,
        Many,
        In,
        P,
        Name,
        A,
        Done,
        Reported,
        Giving<In, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
        Ended<Gives, W, Says, MadeBy<A, null | undefined | false>, WorkGiven<P, NetOf<R>, Lent<R, H>>, D>
      > & {
        // It has to be there. Said in full here it would be a second function, as `Selecting` says
        readonly args: {}
      } & Pace<Many> &
      AsWritten<W, D, In>,
  ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
  // Work generic in what it gives, with no `args`, or one that is `undefined`: it is handed nothing. Its `T` is left
  // open until the work is asked, as a promise of any `T` has to be where a `done` takes `{}`
  <
    Out = unknown,
    P = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    Done extends Next<R, H> | void = Next<R, H> | void,
    Reported extends Next<R, H> | void = Next<R, H> | void,
    W = unknown,
    D = unknown,
  >(
    load: Asking<From, Many> &
      Load<
        R,
        H,
        E,
        I,
        From,
        Many,
        undefined,
        P,
        Name,
        undefined,
        Done,
        Reported,
        Unsettled | Work<undefined, Unread<Out>, P, NetOf<R>, Lent<R, H>>,
        Outcome<Out>
      > &
      Pace<Many> & { readonly args?: undefined } & HeldTo<W, D, undefined, Out, WorkGiven<P, NetOf<R>, Lent<R, H>>>,
  ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
  // And with `args` or without. What it is handed is read from them alone, and is nothing where there are none. This is
  // the last form and so the one a compiler explains, for work that is not generic too, so what the work is handed is
  // read from the work as well while its `args` says nothing yet
  <
    In = undefined,
    Out = unknown,
    P = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = unknown,
    Done extends Next<R, H> | void = Next<R, H> | void,
    Reported extends Next<R, H> | void = Next<R, H> | void,
    W = unknown,
    D = unknown,
    Fields extends PropertyKey = never,
  >(
    load: Asking<From, Many> &
      Load<
        R,
        H,
        E,
        I,
        From,
        Many,
        In,
        P,
        Name,
        A,
        Done,
        Reported,
        Unsettled | Work<Fed<Fields, In>, Unread<Out>, P, NetOf<R>, Lent<R, H>>,
        Outcome<Out>
      > &
      Pace<Many> &
      Naming<Fields> &
      HeldTo<W, D, Fed<Fields, In>, Out, WorkGiven<P, NetOf<R>, Lent<R, H>>>,
  ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
}

/** Loads that ask, by whom they ask and what: in a net, a name of it and an ask that answers; with none, any. */
type AskLoads<R, H extends string, E extends AnyEvent, I extends AnyEvent, N extends Net> = [N] extends [never]
  ? <
      Fields extends keyof DataAt<R, H> & string = never,
      Many extends KeysField<DataAt<R, H>> | undefined = undefined,
      const From extends Nameable<DataAt<R, H>, Fields, Many> | undefined = Unwritten<Fields, Many>,
      T extends string | Peer = string | Peer,
      Name extends string = string,
      A = unknown,
      Done extends Next<R, H> | void = Next<R, H> | void,
      Reported extends Next<R, H> | void = Next<R, H> | void,
    >(
      to: T,
      name: string,
      load: Asking<From, Many> & AskingLoad<R, H, E, I, From, Many, AnyAsk, Name, A, Done, Reported> & Pace<Many>,
    ) => Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
  : {
      <
        K extends NameIn<N>,
        Q extends keyof AsksNamed<N, K> & string,
        Fields extends keyof DataAt<R, H> & string = never,
        Many extends KeysField<DataAt<R, H>> | undefined = undefined,
        const From extends Nameable<DataAt<R, H>, Fields, Many> | undefined = Unwritten<Fields, Many>,
        Name extends string = string,
        A = unknown,
        Done extends Next<R, H> | void = Next<R, H> | void,
        Reported extends Next<R, H> | void = Next<R, H> | void,
      >(
        to: Single<K>,
        name: Q,
        load: Asking<From, Many> &
          AskingLoad<R, H, E, I, From, Many, AsksNamed<N, K>[Q], Name, A, Done, Reported> &
          Pace<Many>,
      ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
      <
        K extends keyof PeersOf<N> & string,
        Q extends keyof AsksOfPeer<N, K> & string,
        Fields extends keyof DataAt<R, H> & string = never,
        Many extends KeysField<DataAt<R, H>> | undefined = undefined,
        const From extends Nameable<DataAt<R, H>, Fields, Many> | undefined = Unwritten<Fields, Many>,
        Name extends string = string,
        A = unknown,
        Done extends Next<R, H> | void = Next<R, H> | void,
        Reported extends Next<R, H> | void = Next<R, H> | void,
      >(
        to: { readonly peer: Single<K> },
        name: Q,
        load: Asking<From, Many> &
          AskingLoad<R, H, E, I, From, Many, AsksOfPeer<N, K>[Q], Name, A, Done, Reported> &
          Pace<Many>,
      ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
    }

/** A load is own work, or an ask of a state or a peer. */
type LoadBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent> = OwnLoads<R, H, E, I> &
  AskLoads<R, H, E, I, NetOf<R>>

// ---- Calls ----

/** The scope of a call's handlers: its key, for an `each`, and what it was called with, where it is called with any. */
export type CallScope<R, H extends string, E extends AnyEvent, I extends AnyEvent, Kind, In> = Scope<R, H, E, I> &
  (Kind extends 'each' ? { readonly key: string } : unknown) &
  ([In] extends [Nothing] ? unknown : { readonly input: Read<In> })

/**
 * A call's `args`, a part of the step that calls it: given its key first for an `each`, then what it was called with
 * where it is called with something, then the data as the step's change left it.
 */
type CallArgs<R, H extends string, Kind, In, Args> = (this: void, ...given: CallGiven<R, H, Kind, In>) => Settled<Args>
type CallGiven<R, H extends string, Kind, In> = [
  ...(Kind extends 'each' ? [key: string] : []),
  ...([In] extends [Nothing] ? [] : [input: Read<In>]),
  data: Read<DataAt<R, H>>,
]

/** What a call with no `args` hands its work: what it was called with, or nothing. */
type CallHanded<In> = In extends Nothing ? undefined : Read<In>

/** What calling one already in flight does, and how many may run at once, as each kind takes them. */
type Policy<Kind> = Kind extends 'single'
  ? { readonly whenPending?: 'ignore' | 'restart' | undefined; readonly concurrency?: undefined }
  : Kind extends 'each'
    ? { readonly whenPending?: 'ignore' | 'restart' | undefined; readonly concurrency?: number | undefined }
    : { readonly whenPending?: undefined; readonly concurrency?: number | undefined }

type OwnCall<R, H extends string, E extends AnyEvent, I extends AnyEvent, Kind, In, P, W, Given> = Policy<Kind> & {
  readonly work: W
  /** A step for each update the work reports, in the order reported and before its `done`. */
  readonly progress?: (this: void, update: P, scope: CallScope<R, H, E, I, Kind, In>) => Next<R, H> | void
  /** A step once the work has settled, while the state is active. Without it, work that fails is a defect. */
  readonly done?: (this: void, outcome: Given, scope: CallScope<R, H, E, I, Kind, In>) => Next<R, H> | void
}

/**
 * Whether an ask can be given what a call is called with as it is: `{}` where it is called with nothing, and its
 * input where that is an object the ask takes. A call for each key is told which by its key, so its `args` says how.
 */
type Passes<Kind, In, Args> = [In] extends [Nothing]
  ? TakesNothing<Args>
  : Kind extends 'each'
    ? false
    : [In] extends [object]
      ? [Read<In>] extends [Args | Read<Args>]
        ? true
        : false
      : false

type AskCall<R, H extends string, E extends AnyEvent, I extends AnyEvent, Kind, In, Args, Ended, P> = Policy<Kind> &
  (Passes<Kind, In, Args> extends true
    ? { readonly args?: CallArgs<R, H, Kind, In, Args | Read<Args>> }
    : { readonly args: CallArgs<R, H, Kind, In, Args | Read<Args>> }) &
  ([P] extends [never]
    ? { readonly progress?: undefined }
    : {
        /** A step for each update the ask reports, in the order reported and before its `done`. */
        readonly progress?: (this: void, update: P, scope: CallScope<R, H, E, I, Kind, In>) => Next<R, H> | void
      }) & {
    /** A step once the ask has ended, while the state is active: given its answer, or why there is none. */
    readonly done: (this: void, outcome: Ended, scope: CallScope<R, H, E, I, Kind, In>) => Next<R, H> | void
  }

/** How an ask of a state whose definition the net does not carry ends: with an answer, or a failure of any kind. */
type AnyEnded = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly failure: AskFailure }

/**
 * What a call that asks works out whom it asks from, as it is made: the data as the change of the handler that called
 * it left it, its key where it is one for each key, what it was called with where it is called with something, and
 * `child`, which gives a state this state or one above it starts as `child` in a handler does.
 */
export type CallFrom<R, H extends string, Kind, In> = {
  readonly data: Read<DataAt<R, H>>
  readonly child: Child<R, H>
} & (Kind extends 'each' ? { readonly key: string } : unknown) &
  ([In] extends [Nothing] ? unknown : { readonly input: Read<In> })

/** Asks of every name, each taking anything, answering anything and refusing as any kind: what is held to nothing. */
type AnyAsks = Readonly<Record<string, AnyAsk>>

/**
 * The asks of one target a call may work out, by what it is: what `child` gave answers what the shape that started
 * it says; in a net a name answers what the net says of it and a peer what the net says of that peer; outside a net
 * text and a peer are held to nothing, and answer any ask.
 */
type AsksAt<N extends Net, T> =
  T extends Carries<Shape, AnyEvent, infer A, string>
    ? string extends keyof A
      ? AnyAsks
      : A
    : [N] extends [never]
      ? AnyAsks
      : T extends { readonly peer: infer K }
        ? AsksOfPeer<N, K & keyof PeersOf<N>>
        : AsksNamed<N, T>

/**
 * Whether `T` is what a worked-out `to` may give: what `child` gave, or in a net a name of it or `{ peer }` of one of
 * its peers, or outside a net text or a peer. What `child` gave beside text or a peer outside a net is not, as for
 * every form that is held to one target's types; nor is text in a net that is no name of it, any text among it.
 */
type Reachable<N extends Net, T> = [N] extends [never]
  ? [T] extends [Carries<Shape, AnyEvent, Asks, string>]
    ? unknown
    : [T] extends [string | Peer]
      ? unknown
      : never
  : [T] extends [Carries<Shape, AnyEvent, Asks, string> | NameIn<N> | { readonly peer: keyof PeersOf<N> & string }]
    ? unknown
    : never

/**
 * Each target `to` may give, on its own: a `{ peer }` whose name may be any of several is one target for each of
 * them, since each of those peers answers as the net says of it, and none answers for the others.
 */
type Targets<T> = T extends { readonly peer: infer K } ? PeerOfEach<K> : T
/** A `{ peer }` for each name `K` may be. */
type PeerOfEach<K> = K extends unknown ? { readonly peer: K } : never
/** The names of the asks every target `to` may give answers: one none of them answers is refused. */
type AskedOfAll<N extends Net, T> = Inside<Meet<T extends unknown ? Held<keyof AsksAt<N, T> & string> : never>> & string
/** What a call's ask is given, where `to` may give any of several targets: a value each of them takes. */
type ArgsOfAll<N extends Net, T, Q extends string> = Inside<
  Meet<T extends unknown ? Held<Shaped<AsksAt<N, T>[Q & keyof AsksAt<N, T>]>['args']> : never>
>
/**
 * A value held whole, so that meeting what each of a union holds meets the values, and not the members of any one of
 * them: met, `Held<A> & Held<B>` holds `A & B`.
 */
interface Held<V> {
  readonly held: V
}
/** What is held, where what each of a union holds is met: what each of them holds, at once. */
type Inside<L> = L extends Held<unknown> ? L['held'] : never
/** How the ask ends, where `to` may give any of several targets: as any of them ends it. */
type EndedOfAll<N extends Net, T, Q extends string> = T extends unknown
  ? AnsweredBy<AsksAt<N, T>, Q & keyof AsksAt<N, T>>
  : never
/** What the ask reports, where `to` may give any of several targets: what any of them reports. */
type ProgressOfAll<N extends Net, T, Q extends string> = T extends unknown
  ? ProgressOf<AsksAt<N, T>[Q & keyof AsksAt<N, T>]>
  : never

/** A call, as the builder of its kind made it, called with `In`. */
export interface Called<Kind extends string, In> extends Built<`call ${Kind}`> {
  readonly [TYPED]?: (input: In) => In
}

/**
 * Builds a call of one kind: work of the state's own, given what `args` makes or else what it was called with, or an
 * ask of a state its net names, whose `done` is given how the ask ended. Whom an ask asks may be worked out as the
 * call is made, by a function of what it is made from: a state this one started, a peer chosen from data, or a name.
 */
type CallBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent, Kind extends string> = {
  // What its work is handed is what `args` makes, inferred from `args` and from what the work says it takes alike
  <
    In = Nothing,
    Args = unknown,
    Out = unknown,
    P = never,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    A = unknown,
    D = unknown,
  >(
    call: OwnCall<
      R,
      H,
      E,
      I,
      Kind,
      In,
      P,
      Giving<Args, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
      Ended<Gives, W, Says, MadeBy<A>, WorkGiven<P, NetOf<R>, Lent<R, H>>, D>
    > & {
      readonly args: Making<Args, W, A, CallGiven<R, H, Kind, In>>
    } & AsWritten<W, D, Args>,
  ): Called<Kind, In>
  // Or without one what it was called with
  <In = Nothing, Out = unknown, P = never, Says = Out, Gives = NowOrLater<Says>, W = unknown>(
    call: OwnCall<
      R,
      H,
      E,
      I,
      Kind,
      In,
      P,
      Giving<CallHanded<In>, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
      Ended<Gives, W, Says, [Unread<CallHanded<In>>], WorkGiven<P, NetOf<R>, Lent<R, H>>>
    > & {
      readonly args?: undefined
      readonly work: Reached<W, CallHanded<In>, WorkGiven<P, NetOf<R>, Lent<R, H>>>
    } & { readonly work: AsFound<W> },
  ): Called<Kind, In>
  // Work generic in what it gives, with no `args`, or one that is `undefined`: it is handed what the call is called
  // with, which is hidden here, or it would be read from the work
  <In = Nothing, Out = unknown, P = never, W = unknown, D = unknown>(
    call: OwnCall<
      R,
      H,
      E,
      I,
      Kind,
      In,
      P,
      Unsettled | Work<Unread<CallHanded<In>>, Unread<Out>, P, NetOf<R>, Lent<R, H>>,
      Outcome<Out>
    > & {
      readonly args?: undefined
    } & HeldTo<W, D, CallHanded<In>, Out, WorkGiven<P, NetOf<R>, Lent<R, H>>>,
  ): Called<Kind, In>
  // And with `args` or without, as a load's is. Of these the last is the one a compiler explains
  <
    In = Nothing,
    Args = CallHanded<In>,
    Out = unknown,
    P = never,
    W = unknown,
    D = unknown,
    Fields extends PropertyKey = never,
  >(
    call: OwnCall<
      R,
      H,
      E,
      I,
      Kind,
      In,
      P,
      Unsettled | Work<Fed<Fields, Args, CallHanded<In>>, Unread<Out>, P, NetOf<R>, Lent<R, H>>,
      Outcome<Out>
    > & {
      readonly args?: CallArgs<R, H, Kind, In, Args>
    } & Naming<Fields> &
      HeldTo<W, D, Fed<Fields, Args, CallHanded<In>>, Out, WorkGiven<P, NetOf<R>, Lent<R, H>>>,
  ): Called<Kind, In>
  // An ask of whom a function of what the call is made from gives, held to every target it may give
  <T, Q extends AskedOfAll<NetOf<R>, Targets<T>>, In = Nothing>(
    to: (this: void, from: CallFrom<R, H, Kind, In>) => T & Reachable<NetOf<R>, T>,
    name: Q,
    call: AskCall<
      R,
      H,
      E,
      I,
      Kind,
      In,
      ArgsOfAll<NetOf<R>, Targets<T>, Q>,
      EndedOfAll<NetOf<R>, Targets<T>, Q>,
      ProgressOfAll<NetOf<R>, Targets<T>, Q>
    >,
  ): Called<Kind, In>
} & ([NetOf<R>] extends [never]
  ? <In = Nothing, T extends string | Peer = string | Peer>(
      to: T,
      name: string,
      call: AskCall<R, H, E, I, Kind, In, unknown, AnyEnded, unknown>,
    ) => Called<Kind, In>
  : ([keyof PeersOf<NetOf<R>>] extends [never]
      ? unknown
      : <K extends keyof PeersOf<NetOf<R>> & string, Q extends keyof AsksOfPeer<NetOf<R>, K> & string, In = Nothing>(
          to: { readonly peer: Single<K> },
          name: Q,
          call: AskCall<
            R,
            H,
            E,
            I,
            Kind,
            In,
            ArgsOf<AsksOfPeer<NetOf<R>, K>[Q]>,
            AskEnded<Shaped<AsksOfPeer<NetOf<R>, K>[Q]>>,
            ProgressOf<Shaped<AsksOfPeer<NetOf<R>, K>[Q]>>
          >,
        ) => Called<Kind, In>) & {
      <K extends keyof NetOf<R>['here'] & string, Q extends keyof AsksNamed<NetOf<R>, K> & string, In = Nothing>(
        to: Single<K>,
        name: Q,
        call: AskCall<
          R,
          H,
          E,
          I,
          Kind,
          In,
          ArgsOf<AsksNamed<NetOf<R>, K>[Q]>,
          AskEnded<Shaped<AsksNamed<NetOf<R>, K>[Q]>>,
          ProgressOf<Shaped<AsksNamed<NetOf<R>, K>[Q]>>
        >,
      ): Called<Kind, In>
    })

interface CallBuilders<R, H extends string, E extends AnyEvent, I extends AnyEvent> {
  readonly single: CallBuilder<R, H, E, I, 'single'>
  readonly each: CallBuilder<R, H, E, I, 'each'>
  readonly many: CallBuilder<R, H, E, I, 'many'>
}

// ---- Timers ----

interface ArmOptions<Sc, Nx> {
  /** How long it waits, in milliseconds. Without it, each setting of it says. */
  readonly after?: number | undefined
  /** What setting it does while it is set: start it again (the default), or nothing. */
  readonly whenArmed?: 'restart' | 'ignore' | undefined
  /** A step of the state that declares it, once it has waited. Without it, expiring only takes it back. */
  readonly expired?: ((this: void, scope: Sc) => Nx | void) | undefined
}
type ArmKey = keyof AnyArmOptions

/** The keys of options that are none of a timer's: each refused whatever it holds. */
type Extra<O> = [Exclude<O extends unknown ? keyof O : never, ArmKey>] extends [never]
  ? unknown
  : { readonly [K in Exclude<O extends unknown ? keyof O : never, ArmKey>]: never }

/** What a timer's `after` is in options that may be any of several. */
type AfterIn<O> = O extends unknown ? ('after' extends keyof O ? O['after' & keyof O] : undefined) : never

/**
 * Whether options declare how long a timer waits: `declared` where they surely hold an `after`, `at arm` where they
 * surely hold none, and `unsure` where they may or may not, which is neither. Where a step is wrong the options are not
 * found, and it is `never`, which passes for each. So the compiler says what is wrong with the step, and nothing of how
 * long it waits.
 */
type Waits<O> = 0 extends 1 & O
  ? 'unsure'
  : Unfound<O> extends true
    ? never
    : [O] extends [undefined]
      ? 'at arm'
      : [NonNullable<O>] extends [{ readonly after: number }]
        ? undefined extends O
          ? 'unsure'
          : 'declared'
        : [AfterIn<NonNullable<O>>] extends [undefined]
          ? 'at arm'
          : 'unsure'

/** A timer, as the builder of its kind made it, with whether its options declare how long it waits. */
export interface ArmBuilt<Kind extends string, W extends string> extends Built<`arm ${Kind} ${W}`> {}

/** What a shape's timer is defined as. */
type ArmFor<C> = C extends 'single'
  ? ArmBuilt<'single', 'declared'>
  : C extends 'each'
    ? ArmBuilt<'each', 'declared'>
    : C extends { readonly each: 'at arm' }
      ? ArmBuilt<'each', 'at arm'>
      : ArmBuilt<'single', 'at arm'>

/**
 * Options as a timer takes them: none, where what is given may be `undefined`, or a timer's. Asked instead whether an
 * `undefined` passes for an `O`, the compiler would find an `O` without the one of a `held` that may be missing, in
 * `flag ? { whenArmed: 'ignore', expired: ({ data }) => … } : held`.
 */
type Options<O, Sc, Nx> = [O] extends [NonNullable<O>] ? ArmOptions<Sc, Nx> : ArmOptions<Sc, Nx> | undefined

declare const UNFOUND: unique symbol
/**
 * A timer's options with `expired` any function, which is what `O` is held to: a step held to its scope there would
 * make a wrong one leave `O` unknown, and the refusal would name how long it waits rather than the step.
 * They have a key that no others do, for nothing outside this file can write it, which tells them from any that were
 * given.
 */
type AnyArmOptions = Omit<ArmOptions<never, unknown>, 'expired'> & {
  readonly expired?: ((...given: never[]) => unknown) | undefined
  readonly [UNFOUND]?: undefined
}

/** Whether a timer's options are yet to be found, or were not, where what they are held to stands for them. */
type Unfound<O> = [O] extends [undefined] ? false : typeof UNFOUND extends keyof Exclude<O, undefined> ? true : false

/**
 * What options say of how long a timer waits: the `after` that they have, or that they have none. It is their own, and
 * is not asked whether it is a number, which cannot be told where a helper is generic in it. `All` is every type that
 * the options may be. While it is yet to be found it stands for any options, and to say there that they may be
 * `undefined` would leave the step beside them without its types, so nothing is said. The `after` is found by its name
 * among all the keys: a `Pick` of it the compiler would read as what `O` is, and leave out that there may be none.
 */
type Stated<O, All = O> = O extends undefined
  ? Unfound<All> extends true
    ? unknown
    : undefined
  : 'after' extends keyof O
    ? { readonly [K in keyof O as K & 'after']: O[K] }
    : { readonly after?: undefined }

/**
 * The compiler finds `O` in what it is given and then holds that only to a timer's options, which is what the condition
 * is for: everything is an `unknown`. Held to `O` as well, a step would have two types, and beside another type the
 * compiler takes a change that names nothing its state has. A program may write what `O` is itself, so what it is given
 * is held to how long `O` says that it waits.
 */
interface ArmBuilder<Kind extends string, Sc, Nx> {
  (): ArmBuilt<Kind, 'at arm'>
  <O extends AnyArmOptions | undefined>(
    options: Options<O, Sc, Nx> & ([O] extends [unknown] ? Extra<O> & Stated<O> : O),
  ): ArmBuilt<Kind, Waits<O>>
}

interface ArmBuilders<R, H extends string, E extends AnyEvent, I extends AnyEvent> {
  readonly single: ArmBuilder<'single', Scope<R, H, E, I>, Next<R, H>>
  readonly each: ArmBuilder<'each', Keyed<R, H, E, I, string>, Next<R, H>>
}

// ---- Names a definition declares once ----

/** What the state `S` declares under the names a reader sees in flight, each with how it is declared. */
type Sorts<S, T extends 'pending' | 'armed', Skip extends string> = T extends 'pending'
  ? | {
        [K in Exclude<keyof Declares<S, 'calls'> & string, Skip>]: [K, `call ${CallKind<Declares<S, 'calls'>[K]>}`]
      }[Exclude<keyof Declares<S, 'calls'> & string, Skip>]
    | {
        // A read is a read, one or for each key: states beside each other may differ in that
        [K in Exclude<keyof Declares<S, 'loads'> & string, Skip>]: [K, 'load']
      }[Exclude<keyof Declares<S, 'loads'> & string, Skip>]
  : {
      [K in Exclude<keyof Declares<S, 'arms'> & string, Skip>]: [
        K,
        Declares<S, 'arms'>[K] extends EachArm ? 'for each key' : 'one',
      ]
    }[Exclude<keyof Declares<S, 'arms'> & string, Skip>]

/** The names a table holds under `T`. */
type NamesUnder<S, T extends 'pending' | 'armed'> = T extends 'pending'
  ? (keyof Declares<S, 'calls'> & string) | (keyof Declares<S, 'loads'> & string)
  : keyof Declares<S, 'arms'> & string

/** Every name declared under `S` with how, but where a state above declares it, which is refused there instead. */
type AllSorts<S, T extends 'pending' | 'armed', Skip extends string = never> =
  | Sorts<S, T, Skip>
  | (S extends { readonly states: infer C }
      ? { [K in keyof C]: AllSorts<C[K], T, Skip | NamesUnder<S, T>> }[keyof C]
      : never)

type IsUnion<T, U = T> = T extends unknown ? ([U] extends [T] ? false : true) : never

/** The names states under `R` declare in more than one way. */
type Clashing<R, T extends 'pending' | 'armed'> = {
  [P in AllSorts<R, T>[0]]: IsUnion<Extract<AllSorts<R, T>, [P, unknown]>[1]> extends true ? P : never
}[AllSorts<R, T>[0]]

/** The names the states above the one at `H` declare under one name a reader sees in flight. */
type AboveIn<R, H extends string, T extends 'pending' | 'armed'> = T extends 'pending'
  ? Above<R, 'calls', H> | Above<R, 'loads', H>
  : Above<R, 'arms', H>

/**
 * Why a table of the state at `H` that declares `Names` is refused: a name a state above declares, or one states
 * declare in more than one way. `never` where it is not.
 */
type Why<What extends string, R, H extends string, Names extends string, T extends 'pending' | 'armed'> = [
  Extract<Names, AboveIn<R, H, T>>,
] extends [never]
  ? [Extract<Names, Clashing<R, T>>] extends [never]
    ? never
    : Refused<`${What} ${Extract<Names, Clashing<R, T>>} is declared as something else, by this state or another, and a name is declared alike wherever it is`>
  : Refused<`${What} ${Extract<Names, AboveIn<R, H, T>>} is declared by a state above this one`>

type CallsKey<R, H extends string, S, E extends AnyEvent, I extends AnyEvent> = [keyof Declares<S, 'calls'>] extends [
  never,
]
  ? { readonly calls?: undefined }
  : [Why<'call', R, H, keyof Declares<S, 'calls'> & string, 'pending'>] extends [never]
    ? {
        /** The work its handlers call, by name: one for each its shape names, built as the kind it names. */
        readonly calls: (
          this: void,
          build: CallBuilders<R, H, E, I>,
        ) => {
          readonly [K in keyof Declares<S, 'calls'>]: Called<
            CallKind<Declares<S, 'calls'>[K]>,
            CallInput<Declares<S, 'calls'>[K]>
          >
        }
      }
    : { readonly calls: Why<'call', R, H, keyof Declares<S, 'calls'> & string, 'pending'> }

type ArmsKey<R, H extends string, S, E extends AnyEvent, I extends AnyEvent> = [keyof Declares<S, 'arms'>] extends [
  never,
]
  ? { readonly arms?: undefined }
  : [Why<'timer', R, H, keyof Declares<S, 'arms'> & string, 'armed'>] extends [never]
    ? {
        /** Its timers, by name: one for each its shape names, built as the kind it names. */
        readonly arms: (
          this: void,
          build: ArmBuilders<R, H, E, I>,
        ) => {
          readonly [K in keyof Declares<S, 'arms'>]: ArmFor<Declares<S, 'arms'>[K]>
        }
      }
    : { readonly arms: Why<'timer', R, H, keyof Declares<S, 'arms'> & string, 'armed'> }

/** Every name the states under `S` declare under `T`, `S`'s own included. */
type Everywhere<S, T extends Tables> =
  | (keyof Declares<S, T> & string)
  | (S extends { readonly states: infer C } ? { [K in keyof C]: Everywhere<C[K], T> }[keyof C] : never)

/**
 * The names a read the shape does not name may not take, on the state at `H` whose shape is `S`: a call's, wherever
 * it is declared, as calls and reads are shown under one `pending`, and a read's declared above or below this state.
 * A read beside it may share its name, one or for each key.
 */
type FreeLoadsNot<R, H extends string, S> = Everywhere<R, 'calls'> | Above<R, 'loads', H> | Everywhere<S, 'loads'>

type LoadsKey<R, H extends string, S, E extends AnyEvent, I extends AnyEvent> = [keyof Declares<S, 'loads'>] extends [
  never,
]
  ? {
      /** Standing reads, by name, under no name its shape gives a call or a read above or below it. */
      readonly loads?: <Names>(
        this: void,
        load: LoadBuilder<R, H, E, I>,
      ) => NamedTable<
        Readonly<Record<string, Built<'load single'> | Built<'load each'>>> & {
          readonly [
            K in FreeLoadsNot<R, H, S>
          ]?: Refused<`load ${K} is declared as a call, or as a read by a state above or below this one, and a name is declared alike wherever it is`>
        },
        Names
      >
    }
  : [Why<'load', R, H, keyof Declares<S, 'loads'> & string, 'pending'>] extends [never]
    ? {
        /** Standing reads, by name: one for each its shape names, with an `each` where it names one for each key. */
        readonly loads: (
          this: void,
          load: LoadBuilder<R, H, E, I>,
        ) => NamedTable<
          { readonly [K in keyof Declares<S, 'loads'>]: Built<`load ${Declares<S, 'loads'>[K] & string}`> },
          Declares<S, 'loads'>
        >
      }
    : { readonly loads: Why<'load', R, H, keyof Declares<S, 'loads'> & string, 'pending'> }

/** The names a hold of the state at `H`, whose shape is `S`, may not take: those a state above or below it lends. */
type FreeHoldsNot<R, H extends string, S> =
  | Above<R, 'holds', H>
  | (S extends { readonly states: infer C } ? { [K in keyof C]: Everywhere<C[K], 'holds'> }[keyof C] : never)

type HoldTable<R, H extends string, S> = Readonly<Record<string, Built<'hold'>>> & {
  readonly [
    K in FreeHoldsNot<R, H, S>
  ]?: Refused<`hold ${K} is declared by a state above or below this one, and one path declares a hold name once`>
}

type HoldsKey<R, H extends string, S, E extends AnyEvent, I extends AnyEvent> = [keyof Declares<S, 'holds'>] extends [
  never,
]
  ? { readonly holds?: (this: void, hold: HoldBuilder<R, H, E, I>) => HoldTable<R, H, S> }
  : {
      /** What it holds, by name: each its shape names, in full, as its handle is what work borrows, and any other. */
      readonly holds: (
        this: void,
        hold: HoldBuilder<R, H, E, I>,
      ) => HoldTable<R, H, S> & {
        readonly [K in keyof Declares<S, 'holds'>]: Lending<Declares<S, 'holds'>[K]>
      }
    }

// ---- A definition ----

declare const GIVEN_FIELD: unique symbol

/** A typed `givenOf<T>()` field marker: carries `T` (invariantly) at compile time and the contract `given` symbol at runtime. */
export type GivenField<T> = typeof contractGiven & { readonly [GIVEN_FIELD]: (value: T) => T }

/**
 * Marks a field as supplied on entry while carrying its type `T` inline (for `InferShape` and explicit shapes alike).
 * Returns the contract `given` symbol directly at runtime (`givenOf<T>() === given`).
 */
export const givenOf = <T>(): GivenField<T> => contractGiven as GivenField<T>

/** Keys of `D` whose value is a `GivenField<T>` produced by `givenOf<T>()` (including optional keys). */
type GivenKeysOf<D> = {
  [K in keyof D]-?: 0 extends 1 & D[K]
    ? never
    : [Exclude<D[K], undefined>] extends [
          typeof contractGiven & { readonly [GIVEN_FIELD]: (...args: never) => unknown },
        ]
      ? [Exclude<D[K], undefined>] extends [never]
        ? never
        : K
      : never
}[keyof D]

/** Keys of `D` that are regular initialized data fields (not `GivenField`). */
type DataKeysOf<D> = Exclude<keyof D, GivenKeysOf<D>>

/** Unwraps `GivenField<T>` (including optional `GivenField<T> | undefined`) to its supplied value type. */
type UnwrapGiven<V> =
  Exclude<V, undefined> extends GivenField<infer T> ? (undefined extends V ? T | undefined : T) : never

/** Extracts `given` fields from a runtime `data` object using `givenOf<T>()`. */
type InferGivenFields<D> = [GivenKeysOf<D>] extends [never]
  ? {}
  : { readonly given: { readonly [K in GivenKeysOf<D>]: UnwrapGiven<D[K]> } }

/** Extracts regular `data` fields from a runtime `data` object (excluding `givenOf<T>()` fields). */
type InferDataFields<D> = [DataKeysOf<D>] extends [never] ? {} : { readonly data: Readonly<Pick<D, DataKeysOf<D>>> }

/**
 * Infers a `Shape` from a data/states specification where required entry fields use `givenOf<T>()`: splits
 * `givenOf<T>()` fields into `Shape['given']`, keeps initialized fields in `Shape['data']`, and recursively infers
 * nested `states`, while preserving `initial`, `progress`, `reports`, `starts`, `calls`, `arms`, `loads` and `holds`.
 */
export type InferShape<T> = (T extends { readonly data: infer D extends object }
  ? InferDataFields<D> & InferGivenFields<D>
  : {}) &
  (T extends { readonly given: infer G extends object } ? { readonly given: G } : {}) &
  (T extends { readonly states: infer S extends Readonly<Record<string, unknown>> }
    ? { readonly states: { readonly [K in keyof S]: InferShape<S[K]> } }
    : {}) &
  Pick<T, Extract<keyof T, 'initial' | 'progress' | 'reports' | 'starts' | 'calls' | 'arms' | 'loads' | 'holds'>>

type DataKey<S> = keyof Own<S> extends never
  ? { readonly data?: undefined }
  : {
      /** Each field's value on entry, or `givenOf<T>()` / `given` for one that whoever enters must give. */
      readonly data: {
        readonly [K in keyof Own<S>]: K extends keyof Given<S>
          ? (typeof contractGiven & { readonly [GIVEN_FIELD]?: never }) | GivenField<Given<S>[K]>
          : Own<S>[K]
      }
    }

type StatesKey<R, H extends string, S, E extends AnyEvent, A extends Asks, I extends AnyEvent> = S extends {
  readonly states: infer T
}
  ? {
      /** Where the shape names one state, that one. A shape that names a state it does not have defines nothing. */
      readonly initial: S extends { readonly initial: infer First }
        ? [First] extends [Names<S>]
          ? [One<First, Names<S>>] extends [never]
            ? Names<S> | ((this: void, data: Read<DataAt<R, H>>) => Names<S>)
            : One<First, Names<S>>
          : never
        : Names<S> | ((this: void, data: Read<DataAt<R, H>>) => Names<S>)
      readonly states: { readonly [K in keyof T & string]: Typed<R, Join<H, K>, T[K], E, A, I> }
    }
  : { readonly initial?: undefined; readonly states?: undefined }

/** The definition of the state at `H` under the root `R`, checked against their shapes. */
export type Typed<R, H extends string, S, E extends AnyEvent, A extends Asks, I extends AnyEvent> = DataKey<S> &
  StatesKey<R, H, S, E, A, I> &
  StartsKey<R, H, S, I> & {
    readonly on?: {
      readonly [T in E['type']]?: (
        this: void,
        event: Extract<E, { readonly type: T }>,
        scope: Scope<R, H, E, I>,
      ) => Next<R, H> | void
    }
    /** Handlers of what this state raised itself. */
    readonly internal?: {
      readonly [T in I['type']]?: (
        this: void,
        event: Extract<I, { readonly type: T }>,
        scope: Scope<R, H, E, I>,
      ) => Next<R, H> | void
    }
    /**
     * Ask arguments, prepared inputs and work results keep their declared or inferred types.
     * The runtime freezes these values before the handler receives them. Copy before editing.
     */
    readonly answers?:
      | AnswerTable<R, H, E, A, I>
      | ((this: void, answer: AnswerBuilder<R, H, E, A, I>) => BuiltAnswers<R, H, E, A, I>)
    /** Names kept, unhandled, while this state is active. */
    readonly postpones?: readonly (E['type'] | (keyof A & string))[]
    readonly write?: (this: void, write: OwnBuilder<R, H, E, I, 'write'>) => Built<'write'>
    readonly run?: (this: void, run: OwnBuilder<R, H, E, I, 'run'>) => Built<'run'>
    /** Views of the store this one follows, by name. */
    readonly follows?: <Names>(
      this: void,
      follow: [NetOf<R>] extends [never] ? FollowBuilder<R, H, E, I> : NetFollowBuilder<R, H, E, I, NetOf<R>['views']>,
    ) => NamedTable<Readonly<Record<string, Built<'follow'>>>, Names>
    /** A state has no `setup`: what it does as it is entered is its `entered`, and what it holds outside its `holds`. */
    readonly setup?: Refused<NoSetup>
    /** A short hold runs when the state is entered and supplies its own cleanup. */
    readonly effect?: Refused<'a state has no effect: what it holds outside is given by its holds'>
    /** A state has no `invariants`: invariants were removed from the door. */
    readonly invariants?: Refused<NoInvariants>
    /**
     * Run as the state is entered, inside the move that enters it, before the states inside it are entered. It may
     * raise, tell, arm and call, and give a change: one of the fields alone is made at once, and a move once the move
     * that entered the state has entered everything, the outermost state's first, and not where a move made so before
     * it has left the state. A move it gives counts against the step's budget. What it gives is no function: what is
     * undone as the state is left is given by its `holds`.
     */
    readonly entered?: (this: void, scope: Scope<R, H, E, I>) => Next<R, H> | void | Undone
    /** A step run as the state is left, in the step that leaves it: it gives nothing back and waits for nothing. */
    readonly exit?: (this: void, scope: Scope<R, H, E, I>) => undefined
  } & HoldsKey<R, H, S, E, I> &
  CallsKey<R, H, S, E, I> &
  ArmsKey<R, H, S, E, I> &
  LoadsKey<R, H, S, E, I>

/**
 * A definition a kernel starts, carrying what it was checked against. Only `state` makes one, so a state that is
 * started by another is one whose shape is known. It carries too the names of the asks and views it was refused for
 * declaring arguments of `undefined` or `void` alone (`R`, `ArgsRefused`), under the field named for the fix, which
 * holds nothing where there are none: so taken as a state refused for nothing, `AnyState` or one written by hand, it
 * is refused again, naming them.
 */
export type State<S extends Shape, E extends AnyEvent, A extends Asks, R = never> = Def & {
  readonly [TYPED]: readonly [S, E, A]
} & { readonly [W in NoArgs]?: R }
/** The names a state is refused for, as what `state` or `defineNet` made it carries them. */
type RefusedOf<T> = T extends { readonly [W in NoArgs]?: infer R } ? NamesIn<R> : never
/** A state an entry `starts` built, as it carries `R`. */
type Refusing<C, R> = C extends State<infer S, infer E, infer A> ? State<S, E, A, R> : C

type Fn = (...given: unknown[]) => unknown
type Table = Readonly<Record<string, unknown>>

const same = <T>(entry: T): T => entry

/** A load as it is written: its own work, or whom it asks, the ask's name and the rest. */
const load = (...given: readonly unknown[]): unknown => {
  const ask = given.length >= 3 && typeof given[1] === 'string'
  const options = ask ? given[2] : given[0]
  if (!builderTable(options, 'the load options table')) return options
  return standing(ask ? askLoad(given[0], given[1] as string, options) : options, 'named')
}
/** The fields of options that hold something: an option written as `undefined` is one not given. */
const present = (options: Table): Table =>
  Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined))

/** Expiring a timer whose options say no more: it is taken back, and nothing else. */
const nothingMore = (): undefined => undefined

/** The builder of a timer of one kind. What is no table of options is handed on as it is, for a kernel to refuse. */
const timer =
  (each: boolean) =>
  (options?: unknown): unknown => {
    if (options === undefined) return each ? { each: true, expired: nothingMore } : { expired: nothingMore }
    if (!builderTable(options, 'the timer options table')) return options
    const made = { expired: nothingMore, ...present(options) }
    return each ? { ...made, each: true } : made
  }

/**
 * What a call is called with, as the door hands it to a kernel: a list of none or one, so that a call that was
 * given nothing is told from one given `undefined`.
 */
type Box = readonly unknown[]

/**
 * What a call whose ask works out whom it asks is handed to a kernel: the address of the state that called it, which
 * a child is named under, beside the box it was called with.
 */
interface Aimed {
  readonly ref: string
  readonly given: Box
}

/** The box a call was called with, whether it was handed to a kernel bare or beside the address that called it. */
const boxOf = (input: unknown): Box => (Array.isArray(input) ? input : (input as Aimed).given)

/** A handler of a call's, given what it was called with as its shape says: under `input`, or not at all. */
const unboxed =
  (fn: Fn): Fn =>
  (update: unknown, scope: unknown): unknown => {
    const { input, ...rest } = scope as Table
    const box = boxOf(input)
    return fn(update, box.length > 0 ? { ...rest, input: box[0] } : rest)
  }

/** Where a key is written in a child's address, as the contract says a kernel writes it. */
const part = (key: string): string => key.replaceAll('%', '%25').replaceAll('/', '%2F')

/** What a call whose ask works out whom it asks hands its work: whom it asks, and what with. */
interface Aim {
  readonly to: unknown
  readonly args: unknown
}

/**
 * The builder of a call of one kind: `kind(options)` for work of the state's own, and `kind(to, ask, options)` for
 * an ask, whose work asks and whose `done` is given how the ask ended. A `to` that is a function works out whom the
 * ask goes to as its `args` is worked out, from the data as the change left it, the key, what it was called with
 * and the children of the states `along` names. What is no table of options is handed on as it is, for a kernel to
 * refuse.
 */
const calling =
  (kind: 'single' | 'each' | 'many', along: readonly string[]) =>
  (...built: unknown[]): unknown => {
    const own = built.length < 2
    const aimed = !own && typeof built[0] === 'function'
    const options = own ? built[0] : built[2]
    if (!builderTable(options, 'the call options table')) return options
    const { args, work, progress, done, ...policy } = options
    // Given the key first for an `each`, then what it was called with where it was called with anything. Where its
    // `args` is no function, left out or written `undefined`, an ask called with nothing asks with `{}`, as every
    // form that has none does, and its own work is given nothing. What is neither is handed on as it is, for a
    // kernel to refuse
    const asked: unknown = noArgs(args)
      ? (input: unknown): unknown => {
          const box = boxOf(input)
          return box.length > 0 ? box[0] : own ? undefined : {}
        }
      : typeof args === 'function'
        ? (input: unknown, data: unknown, key: unknown): unknown =>
            (args as Fn)(...(kind === 'each' ? [key] : []), ...boxOf(input), data)
        : args
    const made: Record<string, unknown> = {
      ...present(policy),
      kind,
      // Only its box is undone, so what it may borrow is what was selected when it was called
      ...(own && noArgs(args) && { bare: true }),
      args: aimed && typeof asked === 'function' ? aim(built[0] as Fn, asked as Fn, kind, along) : asked,
      // An ask's work reports what the ask reports, each update as its own, where the call has a step for it
      work: own
        ? work
        : (input: unknown, scope: WorkScope) =>
            scope.ask(
              (aimed ? (input as Aim).to : built[0]) as string | Peer,
              built[1] as string,
              aimed ? (input as Aim).args : input,
              typeof progress === 'function'
                ? (updates: readonly unknown[]) => {
                    for (const update of updates) scope.progress(update)
                  }
                : undefined,
            ),
    }
    if (typeof made['args'] === 'function' && aimed) TARGETED.add(made['args'])
    if (progress !== undefined) made['progress'] = typeof progress === 'function' ? unboxed(progress as Fn) : progress
    if (typeof done === 'function') {
      // An ask's work gives how the ask ended, which is what its `done` is given; work that failed is a failure of it
      const ended = (outcome: unknown, scope: unknown): unknown => {
        const settled = outcome as { readonly ok: boolean; readonly value?: unknown; readonly failure?: unknown }
        return (done as Fn)(settled.ok ? settled.value : { ok: false, failure: settled.failure }, scope)
      }
      made['done'] = unboxed(own ? (done as Fn) : ended)
    } else if (done !== undefined) made['done'] = done
    return made
  }

/**
 * The `args` of each call whose ask works out whom it asks, which a handler hands the address it calls from. The
 * `args` is what is kept of an entry as each layer of the door copies it.
 */
const TARGETED = new WeakSet<object>()

/**
 * The `args` of a call whose ask works out whom it asks: what it asks with, as `asked` works it out, beside whom,
 * as `to` works it out from the data, the key of an `each`, what it was called with, and a child of a state `along`
 * names, at the address of the state that called it. What `to` gives is asked as it is, to be refused as an ask to it
 * would be.
 */
const aim =
  (to: Fn, asked: Fn, kind: 'single' | 'each' | 'many', along: readonly string[]): Fn =>
  (input: unknown, data: unknown, key: unknown): Aim => {
    const { ref, given } = input as Aimed
    const child = (name: string, at?: string): Started => {
      if (!along.includes(name)) throw new Error(`${ref}: it starts no ${name}, and nor does a state above it`)
      return Object.freeze({ started: at === undefined ? `${ref}/${name}` : `${ref}/${name}/${part(at)}` }) as Started
    }
    const from = {
      data,
      child,
      ...(kind === 'each' ? { key } : {}),
      ...(given.length > 0 ? { input: given[0] } : {}),
    }
    return { to: to(from), args: asked(input, data, key) }
  }

const ARMS = { single: timer(false), each: timer(true) }
/** The builders of calls of a state whose children, its own and those of the states above it, `along` names. */
const callsAlong = (along: readonly string[]): Table => ({
  single: calling('single', along),
  each: calling('each', along),
  many: calling('many', along),
})

/** The tables a builder makes each entry of, and what the builder makes of what it is given. */
const BUILDERS: Readonly<Record<string, (...given: readonly never[]) => unknown>> = {
  answers: same,
  holds: same,
  write: same,
  run: same,
  starts: (entry: unknown) => (builderTable(entry, 'the start options table') ? standing(entry, 'whole') : entry),
  follows: (entry: unknown) => (builderTable(entry, 'the follow options table') ? standing(entry, 'named') : entry),
  loads: load,
}

/**
 * The contract's definition of a typed one: each table a builder made is built, and the rest is as written. `along`
 * names the children the states above it start.
 */
const plain = (typed: Table, along: readonly string[] = []): Def => {
  // A builder or a declaration getter can change a table shared by several substates.
  // Give it the author's receiver. Only detach the completed declaration.
  const def: Record<string, unknown> = Object.create(null)
  for (const key of Reflect.ownKeys(typed)) {
    if (typeof key !== 'string') continue
    const field = Object.getOwnPropertyDescriptor(typed, key)
    if (!field?.enumerable) continue
    if ('value' in field) def[key] = field.value
    else if (key === 'data') throw new TypeError('the definition reads data through a getter')
    else def[key] = field.get?.call(typed)
  }
  const build = (key: string, argument: unknown): void => {
    const builder = def[key]
    if (typeof builder === 'function') def[key] = Reflect.apply(builder, typed, [argument])
  }
  for (const [key, argument] of Object.entries(BUILDERS)) build(key, argument)
  const starts = def['starts']
  const here = isTable(starts) ? [...along, ...Object.keys(starts)] : along
  if (typeof def['calls'] === 'function') build('calls', callsAlong(here))
  build('arms', ARMS)
  const states = def['states']
  if (builderTable(states, 'the states table')) {
    def['states'] = Object.fromEntries(
      Object.keys(states).map((name) => {
        const inner = states[name]
        return [name, builderTable(inner, `the state '${name}'`) ? plain(inner, here) : inner]
      }),
    )
  }
  return def as Def
}

/**
 * Defines a state against the shape of its data `S`, the events it takes `E`, the asks it answers `A` and the
 * events it raises for itself `I`.
 */
export const state =
  <S extends Shape, E extends AnyEvent = never, A extends Asks = None, I extends AnyEvent = never>() =>
  <D extends Typed<S, '', S, E, A, I>>(
    def: D &
      OnlyStarts<D, S> &
      OnlyAnswers<D, A> &
      Unshadowed<S> &
      PlainDeclared<S, E, A, I> &
      ArgsDeclared<S, A, never, D> &
      EnteredUndoesNothing<D>,
  ): State<S, E, A, ArgsRefused<S, A, never, DefinedStarts<D>>> =>
    buildState(def as Table, undefined, NO_PEERS) as State<S, E, A, ArgsRefused<S, A, never, DefinedStarts<D>>>

/** The peers of a definition that says nothing of its net: none, so text is an address and nothing is a peer by name. */
const NO_PEERS: ReadonlySet<string> = new Set()

// ---- A definition that says what it can reach ----

/** What `read` is handed, as the address it reads: the one a `Started` holds, and anything else as it is. */
const address = (to: unknown): string => {
  try {
    const started: unknown = (to as Readonly<Record<string, unknown>>)['started']
    return (typeof started === 'string' ? started : to) as never
  } catch {
    // What cannot be read, `null` and `undefined` among it, is the kernel's to refuse, in a scope that fails its
    // handler
    return to as never
  }
}

/**
 * Whom a handler tells or its work asks, as each is to be handed on: a name resolved, a peer's name resolved, and the
 * address a `Started` holds. A name the net says is a peer's is that peer, as `{ peer }` is. In a net any other name
 * is a state an input started, a `Root`, which a state another started at the same address is not; outside one,
 * text is the address it spells. What is none of these is handed on as it is, to be refused as it would be.
 */
const whom = (
  to: unknown,
  named: (name: string) => string,
  peers: ReadonlySet<string>,
  net: boolean,
): string | Peer | Root => {
  if (typeof to === 'string') return peers.has(to) ? { peer: named(to) } : net ? { root: named(to) } : named(to)
  if (to === null || to === undefined) return to as never
  /** One field, read once. What cannot be read is the kernel's to read, in a scope that fails its handler. */
  const read = (field: 'peer' | 'started'): { readonly value: unknown } | undefined => {
    try {
      return { value: (to as Readonly<Record<string, unknown>>)[field] }
    } catch {
      return undefined
    }
  }
  // A peer is read first, and one that is text is resolved whatever else is there to read
  const peer = read('peer')
  if (peer === undefined) return to as never
  if (typeof peer.value === 'string') return { peer: named(peer.value) }
  if (peer.value !== undefined) return to as never
  const started = read('started')
  // An address is text: what holds anything else is no address, and the kernel refuses it as it is
  return (typeof started?.value === 'string' ? started.value : to) as never
}

// Check before the adapter opens a target or invokes the net resolver.
const requireScope = (invocation: object): void => {
  if (!executing(invocation)) throw new Error('a scope was used after the handler it was given to had returned')
}

/**
 * Adapts the handlers of a definition in one pass. Wraps `child`/`tell`/`read`/`forward` and work's `ask`
 * (resolving names once in a net, `door.resolved-once`), and adapts key-first `call`/`arm` arguments when any call
 * or keyed timer is declared. Each handler invocation allocates one flat scope object.
 */
const buildState = (def: Table, resolve: ((name: string) => string) | undefined, peers: ReadonlySet<string>): Def => {
  if (!builderTable(def, 'the definition')) {
    if (Array.isArray(def)) return define(def as Def)
    throw new TypeError('the definition is not a table')
  }
  // Handlers share the call and timer kinds collected as their definition is lowered.
  const each = new Set<string>()
  const keyed = new Set<string>()
  // A call whose ask works out whom it asks is handed the address of the state that calls it
  const aimed = new Set<string>()
  let adaptKinds = false
  const declare = (key: 'calls' | 'arms', name: string, options: Table): void => {
    if (key === 'arms') {
      if (options['each'] !== true) return
      keyed.add(name)
    } else {
      if (options['kind'] === 'each') each.add(name)
      const args = options['args']
      if (typeof args === 'function' && TARGETED.has(args)) aimed.add(name)
    }
    adaptKinds = true
  }

  const resolving = resolve ?? ((name: string): string => name)
  // A definition in a net is given how it names; one with none is given nothing, and its text is an address
  const net = resolve !== undefined

  const scoped =
    (fn: Fn, at: number): Fn =>
    (...given: unknown[]): unknown => {
      const scope = given[at] as StepScope & Partial<AnswerScopePlain>
      const current = compositionKey()
      const invocation = current ?? {}
      // A name that is refused has failed the handler, whether or not the handler caught it
      let refused: { readonly error: unknown } | undefined
      const named = (name: string): string => {
        try {
          return resolving(name)
        } catch (error) {
          refused ??= { error }
          refusedName(invocation, error)
          throw error
        }
      }
      const adapted: Record<string, unknown> = {
        ...scope,
        tell: (to: string | Peer | Pick<Started, 'started'>, event: AnyEvent) => {
          requireScope(invocation)
          return scope.tell(whom(to, named, peers, net), event)
        },
        child: (name: string, key?: string) => Object.freeze({ started: scope.child(name, key) }),
        // Text read is an address, which no name is resolved to
        read: (to: unknown) => {
          requireScope(invocation)
          return scope.read(address(to))
        },
        ...(scope.forward === undefined
          ? {}
          : {
              forward: (to: unknown) => {
                requireScope(invocation)
                return (scope.forward as AnswerScopePlain['forward'])(whom(to, named, peers, net))
              },
            }),
        ...(adaptKinds
          ? {
              // A call for each key is named with its key first; one that is not is handed on as it was called, a key
              // included, for the kernel to refuse as it would a key given to any call not for each key
              call: (name: string, ...args: unknown[]) => {
                const box = each.has(name) ? args.slice(1) : args
                const input = aimed.has(name) ? { ref: scope.ref, given: box } : box
                return each.has(name)
                  ? scope.call(name, input, args[0] as string)
                  : scope.call(name, input, ...(args.slice(1) as [key?: string]))
              },
              // A timer for each key is named with its key first; one that is not is handed on as it was armed, a key
              // included, for the kernel to refuse as it would where nothing is declared for each key
              arm: (name: string, ...args: unknown[]) =>
                keyed.has(name)
                  ? scope.arm(name, args[1] as number, args[0] as string)
                  : scope.arm(name, ...(args as [ms?: number, key?: string])),
            }
          : {}),
      }
      given[at] = adapted
      const gave = current ? fn(...given) : standalone(invocation, fn, given)
      if (refused !== undefined) throw refused.error
      return gave
    }

  /** Work, given a way to ask that resolves whom it asks. */
  const work = (fn: Fn): Fn => {
    const invoke = workEntry(fn) ?? deferring(fn)
    return wrapWork((input, given, holdFailure) => {
      // A name that is refused has failed the work, whether or not the work caught it, as it fails a handler
      let refused: { readonly error: unknown } | undefined
      const named = (name: string): string => {
        try {
          return resolving(name)
        } catch (error) {
          refused ??= { error }
          throw error
        }
      }
      // What it asks with is handed on as it was given, so arguments left out are left out, and `{}` is asked with
      const ask = outsideHandler(
        (to: unknown, name: string, ...rest: [args?: unknown, progress?: (updates: readonly unknown[]) => void]) =>
          given.ask(whom(to, named, peers, net), name, ...rest),
      )
      const failing = <T>(gave: T): T => {
        if (refused !== undefined) throw refused.error
        return gave
      }
      const gave = invoke(input, { ...given, ask }, holdFailure)
      if (gave.kind === 'value') return failing(gave)
      // What work gave to be awaited is handed on with its failure, so that nothing it rejects with is left unheard
      return pendingWork(gave.pending.then(failing))
    })
  }

  const declarations = detached(plain(def))
  return define(forms(declarations, { scoped, work, resolve, declare }))
}

/**
 * What a definition in a net is told of it at run time: how a name it writes is the name its system knows, and which
 * names are peers, each of the net's peers and no other. A net with peers says so; one with none need not, and if it
 * does, names none. What the compiler sees of a record is checked, a state of the net named in it included; a value
 * wider than it sees is held at run time, where a name is a peer only if it is listed as `true`, and a system refuses
 * to run a definition that names a state of its own as a peer.
 */
export type NetOptions<N extends Net> = {
  /**
   * Makes the name a definition writes the name its system knows. It is called with each name as it is used, and
   * must give the same for the same.
   */
  readonly resolve?: (name: string) => string
} & ([keyof N['here'] & keyof PeersOf<N>] extends [never]
  ? [keyof PeersOf<N>] extends [never]
    ? { readonly peers?: Readonly<Record<string, never>> }
    : { readonly peers: { readonly [K in keyof PeersOf<N>]: true } & { readonly [K in keyof N['here']]?: never } }
  : {
      readonly peers: {
        readonly 'a name is a state of this system or a peer of it, and these are both': keyof N['here'] &
          keyof PeersOf<N>
      }
    })

/** Builds the runtime state for a net (`peers`, `resolve`, and the state compiler). */
const buildInNet = <N extends Net>(
  options: NetOptions<N> | undefined,
): {
  readonly peers: readonly string[]
  readonly resolve: (name: string) => string
  readonly build: (def: Table) => Def
} => {
  // A peer is a name listed as `true`: what else a record holds, as a field a wider value carried, names none
  const listed = Object.entries((options?.peers ?? {}) as Table).flatMap(([name, is]) => (is === true ? [name] : []))
  const resolve = options?.resolve ?? ((name: string) => name)
  const peerSet = new Set(listed)
  const resolvedPeers = Object.freeze(listed.map(resolve))
  return {
    peers: resolvedPeers,
    resolve,
    build: (def: Table) => {
      const built = buildState(def, resolve, peerSet)
      peersListed.set(built, resolvedPeers)
      return built
    },
  }
}

/** The asks declared by a state `K` in `N['here']`: none where none are declared. */
type HereAsks<N extends Net, K extends keyof N['here']> = 'asks' extends keyof N['here'][K]
  ? [NonNullable<N['here'][K]['asks']>] extends [never]
    ? None
    : NonNullable<N['here'][K]['asks']> extends infer A extends Asks
      ? A
      : None
  : None

declare const NET_BRAND: unique symbol
type NetKeys<N extends Net> = 0 extends 1 & N
  ? N
  : (
      peers: keyof PeersOf<N>,
      here: keyof N['here'],
      views: keyof N['views'],
    ) => [keyof PeersOf<N>, keyof N['here'], keyof N['views']]

interface NetDefinerShape<N extends Net, K, S extends Shape, E extends AnyEvent, A extends Asks, I extends AnyEvent> {
  readonly [NET_BRAND]: (net: N, keys: K) => N
  <D extends Typed<In<S, N>, '', In<S, N>, E, A, I>>(
    def: D &
      OnlyStarts<D, S> &
      OnlyAnswers<D, A> &
      Unshadowed<S> &
      PlainDeclared<S, E, A, I> &
      ArgsDeclared<S, A, N, D> &
      EnteredUndoesNothing<D>,
  ): State<S, E, A, ArgsRefused<S, A, N, DefinedStarts<D>>>
}

/** Inner definition builder returned by a `DefinedNet<N>`'s `.state<...>()` or `.define(name)<...>()`. */
export type NetDefiner<
  N extends Net,
  S extends Shape,
  E extends AnyEvent,
  A extends Asks,
  I extends AnyEvent,
> = NetDefinerShape<N, NetKeys<N>, S, E, A, I>

interface NetStateBuilderShape<N extends Net, K> {
  readonly [NET_BRAND]: (net: N, keys: K) => N
  <S extends Shape, E extends AnyEvent = never, A extends Asks = None, I extends AnyEvent = never>(): NetDefiner<
    N,
    S,
    E,
    A,
    I
  >
}

/** Builder for any state inside a `DefinedNet<N>` (`net.state<S, E, A, I>()(def)`). */
export type NetStateBuilder<N extends Net> = NetStateBuilderShape<N, NetKeys<N>>

interface NetNamedBuilderShape<N extends Net, K, Name extends keyof N['here'] & string> {
  readonly [NET_BRAND]: (net: N, keys: K) => N
  <S extends Shape = {}, I extends AnyEvent = never>(): NetDefiner<
    N,
    S,
    N['here'][Name]['events'],
    HereAsks<N, Name>,
    I
  >
}

/** Builder for a named state `K` of a `DefinedNet<N>` (`net.define(name)<S, I>()(def)`). */
export type NetNamedBuilder<N extends Net, K extends keyof N['here'] & string> = NetNamedBuilderShape<N, NetKeys<N>, K>

interface NetDefineBuilderShape<N extends Net, K> {
  readonly [NET_BRAND]: (net: N, keys: K) => N
  <K extends keyof N['here'] & string>(name: Single<K>): NetNamedBuilder<N, K>
}

/** Named-state factory on a `DefinedNet<N>` (`net.define(name)`). */
export type NetDefineBuilder<N extends Net> = NetDefineBuilderShape<N, NetKeys<N>>

/** Shared read-only metadata of any net, without permission to build for an unknown net. */
export interface AnyNet {
  /** The peer names of this net, after `resolve`. */
  readonly peers: readonly string[]
  /** Resolves a bare name written in this net to the name its system knows. */
  readonly resolve: (name: string) => string
}

interface DefinedNetShape<StateBuilder, DefineBuilder> extends AnyNet {
  /** Defines any state inside this net (same shape as `state<S, E, A, I>()(def)`). */
  readonly state: StateBuilder
  /**
   * Defines a state named `K` in `N['here']`, inheriting its `events` and `asks` from the net so they are not
   * repeated at the definition site.
   */
  readonly define: DefineBuilder
}

/**
 * A net declared once and reused across its states: holds its runtime peer list and name resolver so states in the net
 * do not repeat `<N>` or `{ peers }` at every call site.
 */
export type DefinedNet<N extends Net> = DefinedNetShape<NetStateBuilder<N>, NetDefineBuilder<N>>

type DefineNetArgs<N extends Net> = [NoneOf<UndeclaredInNet<N>>] extends [never]
  ? [options: NetOptions<N> & NetArgsDeclared<N>]
  : [keyof PeersOf<N>] extends [never]
    ? [options?: NetOptions<N>]
    : [options: NetOptions<N>]

/**
 * Declares a net once with its runtime `peers` and optional pure, total `resolve` (evaluated once per declared peer
 * name when `defineNet` is called). Define states through `net.define('name')<Shape>()(...)` or
 * `net.state<Shape, E, A, I>()(...)` without repeating `<N>` or `{ peers }` at every state.
 */
export const defineNet = <N extends Net>(...options: DefineNetArgs<N>): DefinedNet<N> => {
  const [given] = options as [NetOptions<N> | undefined]
  const built = buildInNet(given)
  const makeState =
    () =>
    (def: Table): unknown =>
      built.build(def)
  const net = {
    peers: built.peers,
    resolve: built.resolve,
    state: makeState,
    define: (_name: string) => makeState,
  }
  return Object.freeze(net) as unknown as DefinedNet<N>
}

/** The peers each definition `defineNet` made names, as its system knows them. */
const peersListed = new WeakMap<object, readonly string[]>()

/**
 * The names a definition says are peers of the system that runs it, as that system knows them: none for one made
 * outside a net. A system refuses to run one beside a state of its own of one of those names.
 */
export const peersOf = (state: object): readonly string[] => peersListed.get(state) ?? []
