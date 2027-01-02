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
export type Settled<T> = SettledBy<T, false>
/** The same, where `OfWork` says whether the `T` is found by what work takes, as `Unthened` is for. */
type SettledBy<T, OfWork> = 0 extends 1 & T
  ? NotThenable
  : unknown extends T
    ? NotThenable
    : T extends Plain
      ? T
      : Same<T & {}, {}> extends true
        ? Record<never, unknown> & { readonly then?: NotCalled }
        : T & (OfWork extends true ? Unthened : { readonly then?: NotCalled })
/**
 * What has no function for its `then`, beside a `T` that is found by what work takes. It is taken from a field so that
 * it has no name of its own and is written in no type with a `T`. Before it knows the rest, the compiler reads an
 * `args` whose method uses `this` only where what is asked for may have something to find in it. A type with a name has
 * not, nor what is written beside a `T` that is one. So an `'a'` beside such a method would be any text, for work that
 * takes a `Filter` and not for one that takes a `{ kind: 'a' | 'b' }`.
 *
 * An ask and a view say what they take, and there an `'a'` stays one without it. With it the compiler would ask what a
 * method gives while two functions that both have one are still being told apart, and refuse them.
 */
type Unthened = Thening['none']
interface Thening {
  none: { readonly then?: NotCalled }
}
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
        : SettledBy<T, true>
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
 * hangs on no `In` before there is an `args`. The `{}` is asked about alone before that, for what one of two functions
 * makes may be what TypeScript 5.7 is finding as it asks.
 */
type MakesAny<In, A> = { any: {} } extends { any: In }
  ? { made: Makes<A>; any: {} } extends { made: [infer Made]; any: In }
    ? [Made]
    : [null]
  : [null]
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
 * Finds the work, and the `done` where that is asked for, as each is written, and asks nothing of them but what
 * `TakingEach` says. As in `HeldTo`, that what is not found yet gives itself is how the compiler finds it.
 */
type AsWritten<W, D = unknown, In = unknown, O extends WithArgs = NoneWritten, Beside = never, Exact = false> = {
  readonly work: WorkAsFound<W> & Handing<In> & TakingEach<W, O, Beside, never, Exact>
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
 * The `args` that stands beside what is asked of it, for work of one's own. By it the compiler says what `this` is in
 * a method of what is made. By what is asked for alone that could be the `false` of a load too, and would not have a
 * field that the work does not take. What a net names needs none, see `NetArgs`.
 *
 * `A` is that `args` as the compiler finds it by itself, and where either of two tables with one is given it is the
 * `args` of the first alone. `O` is all that the `args` is written among, found as a whole once that is read, and its
 * `args` is what stands there then. Until then it is the `A`: a `done` with a parameter is read by then, and may ask
 * what a method gives.
 *
 * `Given` is what an `args` is handed there. `Taker` is the work of a load, which is found once more for this: the `W`
 * would be settled as soon as the `args` is read by what it takes.
 */
type ArgsAsFound<A, O extends WithArgs, Given extends unknown[], Taker = unknown> = Standing<
  [O['args']] extends [NoArgsYet] ? A : O['args'],
  O,
  Given,
  Taker
>
/**
 * None stands while there is none yet, nor where it does not fit, which is `WithFit`. Beside it any function will do.
 * It is there for its `this`, and not to refuse the other of two.
 *
 * What stands is also what the compiler reads the other of two functions by, and of two unlike signatures it takes
 * none: the `data` of a `(data) => …` has no type then. So it hangs on what the first was read by, `ReadBy`:
 *
 * - One read by itself, as one whose parameter has a type written to it, stands as a function that is `MakingAlike`.
 * - One that takes nothing stands as any function until all is found.
 * - One that has its `data` from what is asked for stands as it is until then, and any function will do beside it. By a
 *   `null` that it makes the other would be read as making one. So one that makes nothing else stands as any function.
 */
type Standing<A, O extends WithArgs, Given extends unknown[], Taker> = [NoArgsYet] extends [A]
  ? unknown
  : [ReadBy<A>] extends ['itself']
    ? MakingAlike<unknown extends Taker ? TakesSome<A> : TakingSome<A>, Given, Taker>
    : [O['args']] extends [NoArgsYet]
      ? 'data' extends ReadBy<A>
        ? [Makes<A>[0] & {}] extends [false]
          ? AnyFunction
          : Silent | A
        : AnyFunction
      : A | AnyArgs
/**
 * What each of the functions in `A` was read by: by itself, or by what is asked for, which handed it the `data` or
 * nothing. It has the `this` of what is asked for then, an `undefined`. An `args` is asked to have that and not a
 * `void`, which one that is declared elsewhere may say of itself, as it may an `any`.
 *
 * It is asked with a `void`, for which the compiler does not look at what a function gives. That may be what it is
 * finding, by the very `this` that this is for.
 */
type ReadBy<A> = A extends (this: infer This, ...given: infer Given) => void
  ? unknown extends This
    ? 'itself'
    : This extends undefined
      ? Given extends []
        ? 'nothing'
        : 'data'
      : 'itself'
  : never
/**
 * A function that takes what is asked for and makes what `A` does, so that the other of two is handed the `data`, and
 * finds in its `this` what both make. What the work takes and `A` does not make is there too: by it the compiler keeps
 * an `'a'` that the other makes an `'a'`. Where `A` makes either of two tables that are unlike, the other finds what
 * both have. In a load it finds only that it is a table then. Where nothing is known of what `A` makes the other may
 * make what is no table too.
 *
 * Any function will do beside it, and for one that takes nothing it is `Silent` as well: that is read by itself.
 */
type MakingAlike<A, Given extends unknown[], Taker> =
  | Silent
  | (((
      ...given: Given
    ) => [EveryKey<Makes<A>[0]>] extends [keyof Makes<A>[0]]
      ? TableMade<Makes<A>[0]> & NotMade<TableTaken<Taker>, Makes<A>[0]>
      : [unknown, Makes<A>[0]] extends [Taker, object]
        ? { [K in keyof Makes<A>[0]]: Makes<A>[0][K] }
        : object) &
      SilentOnNone)
/**
 * Those of the functions in `A` that take something, or all where none does. One that takes nothing is read by itself
 * beside `MakingAlike`, so what it makes says nothing of the others, and with it their `this` would have only the
 * fields that each of them makes. Where no `Taker` says what is taken it is left out even where it is the only one: by
 * the `{ by: null }` or the `{ ids: [] }` of a `() => …` the other would be read as making a `null` or an empty list.
 */
type TakingSome<A, One = TakesSome<A>> = [One] extends [never] ? A : One
type TakesSome<A> = A extends (...given: infer Given) => unknown ? (Given extends [] ? never : A) : never
type TableMade<Made> = [Extract<Made, object>] extends [never] ? object | NoTable : Extract<Made, object>
/**
 * What is no table beside an `object`: the `false` or the `'x'` that one of two functions makes. The compiler reads
 * that as any flag or text where only a table is asked for. It has every field, as a `never`. The `this` of a method in
 * the other function may be this too, and what it finds there is then only what the table has.
 */
type NoTable = { readonly [x: string]: never }
type TableTaken<W> = [Extract<Signatures<W>[number][0][0], object>] extends [never]
  ? unknown
  : Signatures<W>[number][0][0]
/** The fields of a table that is taken but for those that are made. */
type NotMade<Taken, Made> = Taken extends unknown
  ? { [K in keyof Taken as K extends keyof Made ? never : K]: Taken[K] }
  : never
/**
 * A table without those names in `Asked` that it has only as they are lined up. What such a field may hold is then what
 * the ask takes there, and not nothing: a method may give a row the `note?: string` that only another row has yet. One
 * with none of those is the table as it is, which is then what an error in a method shows.
 */
type OwnFields<Made, Asked, Raw = Made, Lacks = Extract<Exclude<keyof Raw, NamesHad<Raw>>, Asked>> = [Lacks] extends [
  never,
]
  ? Made
  : [keyof Made] extends [Lacks]
    ? {}
    : { [K in keyof Made as K extends Lacks ? never : K]: Made[K] }
/**
 * The names of the fields that any of several tables has, where a `keyof` gives those that each has. The two are the
 * same for tables that are alike. More than the names is not asked for: what a field is may hang on the `this` that
 * this is for.
 */
type EveryKey<T> = T extends object ? NamesOf<T> : never
/** The same of one table. A key that is found as it runs, as in `{ [id]: 1 }`, is no name, and would stand for any. */
type NamesOf<T> = keyof { [K in keyof T as {} extends Record<K, 1> ? never : K]: 0 }
/** Any function, and nothing by which the compiler reads one: it reads none by a signature with a `T` of its own. */
interface Silent {
  <_>(...given: never): unknown
}
/** The same for one that takes nothing. */
interface SilentOnNone {
  <_>(): unknown
}
/**
 * Any function, in two parts. By them one that takes nothing is read by no signature, for the two are unlike, and one
 * that has to be given something by what is asked for alone, for the first gives it too little. One that can do
 * without, as a `(data?) => …` or a `(...all) => …`, is to the compiler as one that takes nothing. So beside one that
 * takes nothing or is read by itself its `data` has no type, for work with several signatures and in a load of one's
 * own.
 *
 * The compiler sets a function that is generic itself aside until it has read the other of two only where one signature
 * is asked for. So for work with several, such a one is refused beside one that makes a field that it does not.
 */
type AnyFunction = (() => unknown) | Function
interface AnyArgs {
  (...given: never): unknown
}
/**
 * The same in a run, a write and a call, and in one form of a load, where one stands for work with several signatures
 * alone. What is asked for could be anything that is no promise there, until the compiler knows which signature is
 * called. By any other work it is what is made, which says what `this` is, and either of two functions is refused
 * beside one that stands where one of them is generic itself.
 */
type ArgsForSeveral<A, O extends WithArgs, W, Given extends unknown[]> =
  true extends Unfit<O> ? unknown : [Several<W>] extends [false] ? unknown : ArgsAsFound<A, O, Given>
/** Whether an `args` was found that does not fit. It is told before what stays open for a helper's own work. */
type Unfit<O extends WithArgs> = [O['args']] extends [NoArgsYet]
  ? false
  : [NoArgsYet] extends [O['args']]
    ? true
    : false
/**
 * Asks of work that it takes each of several things that an `args` may make. The compiler finds one `In` that the
 * others pass for, and a `{ limti: 1 }` passes for the `{}` beside it, though not for the `{ limit?: number }` that the
 * work takes. One thing is what the `In` is, and is asked for by that.
 *
 * What is `Beside` is not looked at: a load is left out by it, and the `In` of a run refuses it. By the `{}` the
 * compiler sees that nothing is left then of a `T` that is a `null`.
 *
 * It is not asked where the `args` does not fit: that is said already, and by what does not. The `infer` has the
 * compiler answer at once in a helper, where a question about a `T` stays open, as `Reached` says. Nor does a load ask
 * it of work that it has not found, as work is not that is generic in what it gives while an `args` is still read.
 *
 * Of two functions the compiler reads one with a parameter last, and has settled by the other what work with a `T` of
 * its own takes. So beside one that makes a `{}`, a `{ limti: 1 }` is taken for the `T extends { limit?: number }`.
 *
 * The compiler may have read an `'a'` as any text where only one of two functions makes it, so any text passes for one
 * there. With `Exact` none does. That is asked of a load that is either of two whole ones, and in a call, where work
 * that takes a `number | 'a'` would be handed any text by `flag ? (data) => data.n : (data) => data.name`. Of two
 * tables a call may ask it of one alone. The compiler has settled on that where the other passes for it, as a
 * `{ n: 1, kind: 'c' }` does for a `{ n: 1 }`.
 */
type TakingEach<W, O extends WithArgs, Beside = never, Args = never, Exact = false> = [unknown, null] extends [
  W,
  Beside,
]
  ? unknown
  : true extends Unfit<O>
    ? unknown
    : TakenEach<W, Exclude<Makes<O['args']>[0] & {}, Beside>, Args, Exact>
type TakenEach<W, Made, Args, Exact> =
  true extends Either<Made>
    ? [W] extends [infer _ extends (input: Made, scope: never) => unknown]
      ? unknown
      : [LeftOver<Made, Signatures<W>[number][0][0]>] extends [
            true extends Exact ? never : ReadAs<Signatures<W>[number][0][0], Made>,
          ]
        ? unknown
        : [Args] extends [never]
          ? ((input: Made, scope: never) => unknown) & Refused<HandedUnlike>
          : MakingWhat<Signatures<W>[number][0][0], Args, HandedUnlike>
    : unknown
/** What is made that is not what is asked for as it stands. */
type LeftOver<Made, Of> = Made extends unknown ? ([Made] extends [Of] ? never : Made) : never
/**
 * What is said of an `args` that makes something else than it is asked for: what it has to make, by which the compiler
 * names the function that does not and what that lacks. Alone that would let some pass. Beside what else is asked the
 * compiler no longer says that a `{ limti: 1 }` has nothing in common with a `{ limit?: number }`, and of two functions
 * it drops one that passes for the other, or had found the first alone when it was asked. So the `args` is refused as
 * well.
 *
 * Where one is left of them that does not fit, the compiler might name the right one then. So one that takes nothing is
 * not refused there. One that takes something is: the `Args` have none of those that read the data by what is asked
 * for, and by such a one a wrong one beside a third is dropped. The `Unlike` in what it gives says nothing: with it the
 * compiler comes to the `Refused` first, and TypeScript 6 says that and not that a signature has too few arguments.
 *
 * Of work it is said what it is handed, and `Args` is a `never` there.
 */
type MakingWhat<Of, Args, Unlike extends string> = ((...given: never) => Of) &
  ([true extends Either<Args> ? Exclude<Args, ((...given: never) => Of) & AnyArgs> : never] extends [never]
    ? Refused<Unlike>
    : Refused<Unlike> | (() => Unlike | unknown))
/**
 * What the compiler may have read a `T` as without it, where only one of two functions makes one: an `'a'` as any text,
 * a `1` as any number and a pair as a list. It did so only where any text is what is `Made`. An `'x'` is one still, and
 * is no `'a'`, and any text is none that has a brand. A list that is only read is none for work that may change it.
 *
 * In a field that only one of them makes, an `unknown` passes for anything. A `new Set()` is one of `unknown` there,
 * and so is what a helper gives whose `T` nothing says: a `parse('1')`, or a `cached('x') ?? []`, which is a `{}`. A
 * `{}` that is written out is a table with no fields, and passes for nothing else: it alone has only fields of any
 * type. By the `''` nothing passes for being an `object`. What is declared an `unknown` does, and so does a type with
 * no fields. `Both` are the fields that each of them makes, and a `never` within a field that only one does. What is
 * made as a whole is no such field, which is what the `symbol` is for.
 *
 * What fits as it is stays as it is. By the fields of a `Window` the compiler would look into most of the browser.
 *
 * A function is held to what it takes too, as a method is: by that the compiler tells a `Promise` of numbers from one
 * of texts. What a callback is handed is read the same way, or a `new Map([['x', 'a']])` would be none of `'a' | 'b'`.
 * A class is asked for as it is: by its fields, of which it has none, any table would do.
 */
type ReadAs<T, Made, Both = keyof Made | symbol> = [Made] extends [T]
  ? T
  : [{} | '', Both | keyof Made] extends [Made, never]
    ? [Exclude<Made, null | undefined>] extends [{ readonly [x: string]: never }]
      ? T
      : unknown
    : T extends string | number | bigint | boolean | symbol
      ? [keyof T, Broad<T>] extends [keyof Broad<T>, Made]
        ? Broad<T>
        : T
      : Made extends readonly (infer One)[]
        ? T extends (infer Of)[]
          ? ReadAs<Of, One, Both>[]
          : T extends readonly (infer Of)[]
            ? readonly ReadAs<Of, One, Both>[]
            : T
        : T extends (...given: infer Given) => infer Asked
          ? Made extends (...given: infer Taken) => infer Gives
            ? Handling<
                { [K in keyof Given]: ReadAs<Given[K], Taken[K & keyof Taken], Both> },
                ReadAs<Asked, Gives, Both>
              >['of']
            : T
          : T extends abstract new (...given: never) => unknown
            ? T
            : [T, Made] extends [object, object]
              ? { [K in keyof T]: ReadAs<T[K], Made[K & keyof Made], K extends Both ? unknown : never> }
              : T
/** A function as a method, of which the compiler compares what it takes either way round. */
interface Handling<Given, Gives> {
  of(...given: Given & unknown[]): Gives
}
type Broad<T> = T extends string
  ? string
  : T extends number
    ? number
    : T extends bigint
      ? bigint
      : T extends boolean
        ? boolean
        : symbol
/**
 * `true` where this is one of several things. Each is made a signature of one function, after one that takes nothing,
 * and that is the last but one where there is a single thing.
 *
 * Asked whether one is the same as another, the compiler would read what a getter gives, which may hang on this. That
 * is why `Anything` is let in as well: it is met at once, and nothing is compared to find what `All` is.
 */
type Either<A> = (A extends unknown ? (found: (one: A) => void) => void : never) extends
  | Anything
  | ((found: infer All) => void)
  ? (() => void) & All extends {
      (...given: infer First extends unknown[]): void
      (...given: infer _ extends unknown[]): void
    }
    ? First extends []
      ? never
      : true
    : never
  : never
/**
 * The same type, as the default of one that has a limit. The compiler asks whether a type is within its limit as it
 * finds it, and reads what a getter gives for that, while a `this` in the getter hangs on the type. So what an `args`
 * is written among is found with no limit, and this is asked for afterwards. It is written as a field for the compiler
 * to let it be the default of a type with any limit.
 */
type Again<O> = { other: any; it: O }[[O] extends [never] ? 'other' : 'it']
/** What stands for an `args` that has not been found. */
interface NoArgsYet {
  readonly [TYPED]: 'no args yet'
}
/** What an `args` is written among, and what stands for that until it is found. */
interface WithArgs {
  readonly args?: unknown
}
interface NoneWritten {
  readonly args: NoArgsYet
}
/**
 * What an `args` has to be to stay beside its `In`. Once it stands there the compiler says no longer that what it makes
 * has nothing in common with a table whose fields may all be missing, as a `{ limti: 1 }` has none with a
 * `{ limit?: number }`, nor that something within it has. It does say so of what a type is held to as it is found. What
 * the `args` is written among is held to it as a whole, so that each of two that are given is. One that does not fit is
 * then found to be this type, a `NoArgsYet` with it, and what is wrong is said by the `In` alone. The last forms of a
 * load and of a call need none: there the work is held to what the `args` makes.
 *
 * A `false` fits everywhere, though of these a load alone may make one: a run is refused it by its `In`.
 */
interface WithFit<In> {
  readonly args?: ((...given: never) => In | null | void | false) | NoArgsYet
}
/**
 * Whether an `args` has not been found yet. One beside types that are written out, as in `load<Of, User>({ … })`, never
 * is, and nor are the `Fields` that it is written among, which are found at once where the compiler looks for them.
 */
type NoneFound<A, Fields> = [A] extends [NoArgsYet] ? ([Fields] extends [never] ? false : true) : false
/**
 * The `args` of the last form of a load and of a call, which is reached where no form before it fits.
 *
 * The compiler first reads an `args` that has a method with a `this` in it without that method, and finds no `A` by
 * it. It may refuse it by then, for a field that the work does not name, an `'a'` that it reads as any text or a pair
 * that it reads as a list. To say what is wrong it reads the whole of it for the last form, and may find that nothing
 * is: TypeScript 5.7 and 6.0 then break off with no error to give, and 7.0 says nothing. So nothing is refused here
 * until the `args` is found.
 *
 * By the condition on the `In` the compiler has what the work takes at hand as it reads what is made, and leaves an
 * `'a'` as it is, and a pair. In a form before this one it would hold a `this` to that as well, in a table within what
 * is made, and know nothing of a field there that the work does not name.
 *
 * It tries all the forms twice, and the first time a field that may be missing has to be there. The one that an
 * `Unpromised` asks for has this form fit the second time alone, when those before it have been tried.
 */
type Retried<A, In, Given extends unknown[], Gives, Fields> = ([In] extends [unknown]
  ? (this: undefined, ...given: Given) => Gives | (NoneFound<A, Fields> extends true ? {} : never)
  : never) &
  (NoneFound<A, Fields> extends true ? Unpromised : unknown)
/**
 * What an `args` makes for work: an `In`, or nothing where it makes only that and each work that it may be has a
 * signature that takes none. That one names no `In`, and the `args` would be held to what the others take.
 *
 * It is one or the other, and not an `In` or an `undefined`: work that takes nothing beside a text would be let have
 * the `undefined` of an `args` that makes either, which none of its signatures takes. Where it is nothing an `In` would
 * do as well, and is there for an `args` that is a `Path extends () => string` of a helper. The compiler does not
 * settle what that makes, and takes it only for what both of the two take. No `In` is found by that one: beside work
 * that takes a text or nothing it would be what the `args` makes and not what the work takes.
 *
 * While there is no `args` yet a `{}` is made, for what a `NoArgsYet` makes is a `never`, which passes for anything. A
 * helper that makes what the `args` gives, as `make({ … })`, would be asked for nothing.
 */
type InOrNothing<In, W, A> =
  Fitting<MadeBy<[A] extends [NoArgsYet] ? () => {} : A>, [undefined | void]> extends Idle<W>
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
type Naming<Fields extends PropertyKey> = Among<Fields> & ('args' extends Fields ? { readonly args: {} } : unknown)
/** The first of the two alone. Nothing is asked by it once the names are found, or a misspelt one would be let in. */
type Among<Fields extends PropertyKey> = [Fields] extends [PropertyKey] ? unknown : { readonly [K in Fields]: unknown }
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
// apart from the rest first. `Yet` is what else the selector may give until it is found.
type HoldSelector<Data, In, Yet> = Selected<In, Data, HoldInput<In> | Yet>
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
 * first. The `acquire` has to take each of several things that it may make, as `TakingEach` asks it of work. It is
 * handed in by a `NoInfer`, or the compiler would find what acquires in the `args`.
 */
type HoldAsked<In, A, Acquire> = AsFound<A> &
  NoPromise<In, A, Unpromising<MakesAny<In, A>>> &
  (unknown extends Acquire ? unknown : TakenEach<Acquire, Makes<A>[0], A, false>)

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
  Yet = never,
> = {
  /** Select again on changes to these fields. An empty list selects once on entry. */
  readonly from?: From
  /** A part of a step: what it makes of the data is what acquiring is given. */
  readonly args: HoldSelector<HoldGiven<DataAt<R, H>, From>, In, Yet> & Asked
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
  <In = undefined, Held = unknown, const From extends HoldFields<R, H> = undefined, A = unknown, Acquire = unknown>(
    hold: HoldOptions<R, H, E, I, In, Held> &
      SelectedHold<R, H, E, I, In, Held, From, HoldAsked<In, A, NoInfer<Acquire>>> & {
        readonly acquire: AsFound<Acquire>
      },
  ): Lending<Awaited<Held>>
  // The same, where nothing is refused until the `args` is found, as in the last form of a load. Of an `args` that
  // gives either of two things, one of them with a method that has a `this` in it, the compiler first finds the other
  // alone, and would refuse that one. The form before this has to be tried first: here a `this` could be anything until
  // then
  <
    In = undefined,
    Held = unknown,
    const From extends HoldFields<R, H> = undefined,
    A = NoArgsYet,
    Fields extends PropertyKey = never,
    Acquire = unknown,
  >(
    hold: HoldOptions<R, H, E, I, In, Held> &
      SelectedHold<
        R,
        H,
        E,
        I,
        In,
        Held,
        From,
        HoldAsked<In, A, NoInfer<Acquire>> & (NoneFound<A, Fields> extends true ? Unpromised : unknown),
        NoneFound<A, Fields> extends true ? {} : never
      > &
      Naming<Fields> & { readonly acquire: AsFound<Acquire> },
  ): Lending<Awaited<Held>>
  // The first of them once more, for an `acquire` that is generic itself. The form before this settled the `In` of that
  // by the one thing that it had found, and by now the compiler has found both
  <In = undefined, Held = unknown, const From extends HoldFields<R, H> = undefined, A = unknown, Acquire = unknown>(
    hold: HoldOptions<R, H, E, I, In, Held> &
      SelectedHold<R, H, E, I, In, Held, From, HoldAsked<In, A, NoInfer<Acquire>>> & {
        readonly acquire: AsFound<Acquire>
      },
  ): Lending<Awaited<Held>>
  // TypeScript can check a named update before an inline selector. Try again
  // with args as the sole source of In. The temporary never fits any parameter
  // until inference finishes. Check the callback as a whole so all its overloads
  // participate, and a wide acquire parameter cannot widen the selected value.
  <In = never, Held = unknown, const From extends HoldFields<R, H> = undefined, A = unknown, Acquire = unknown>(
    hold: HoldOptions<R, H, E, I, NoInfer<In>, Held> &
      SelectedHold<R, H, E, I, In, Held, From, HoldAsked<In, A, NoInfer<Acquire>>> & {
        readonly update: unknown
        readonly acquire: AsFound<Acquire>
      },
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

/**
 * Has a form take work with one signature alone, by which no `args` stands beside what is asked of it. `ArgsForSeveral`
 * says that too, once it has asked what the `args` is written among, and TypeScript 5.7 may be finding that for the
 * `this` of what it makes. The `A` is named here to be found, for what else is asked of it.
 */
type OfOne<W> = { readonly work: [Several<W>] extends [false] ? unknown : Refused<HandedUnlike> }
type NoneForOne<A, W> = [Several<W>] extends [false] ? unknown : A

type OwnBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent, Kind extends 'write' | 'run'> = {
  <Out = unknown, Says = Out, Gives = NowOrLater<Says>, W = unknown>(
    own: OwnOptions<R, H, E, I, Kind, undefined, Gives, W, Says, [undefined], unknown> &
      AsWritten<W> & { readonly args?: undefined },
  ): Built<Kind>
  <
    In = undefined,
    Out = unknown,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
    Fitting extends WithFit<In> = Again<O>,
    D = unknown,
  >(
    own: OwnOptions<R, H, E, I, Kind, In, Gives, W, Says, MadeBy<A>, D> &
      AsFound<O> &
      OfOne<W> &
      AsWritten<W, D, In, Fitting, false> & {
        /** A part of a step: what it makes of the data is what the work is given. */
        readonly args: Making<In, W, A, NoneForOne<A, W>, [data: Read<DataAt<R, H>>]>
      },
  ): Built<Kind>
  <
    In = undefined,
    Out = unknown,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
    Fitting extends WithFit<In> = Again<O>,
    D = unknown,
  >(
    own: OwnOptions<R, H, E, I, Kind, In, Gives, W, Says, MadeBy<A>, D> &
      AsFound<O> &
      AsWritten<W, D, In, Fitting, false> & {
        /** A part of a step: what it makes of the data is what the work is given. */
        readonly args: Making<
          In,
          W,
          A,
          ArgsForSeveral<A, Fitting, W, [data: Read<DataAt<R, H>>]>,
          [data: Read<DataAt<R, H>>]
        >
      },
  ): Built<Kind>
}

/** What an `args` gives: what is asked for, or `null`, `undefined` or `false` to ask for nothing under that key. */
type Asked<T> = Settled<T> | null | undefined | false

/**
 * An `args` that is found as it is written, `A`, and makes an `In`. The compiler finds the `In` in all that it gives
 * but a `null`, an `undefined` and a `false`. In what is `Asked` it would look at each of several things by itself, and
 * settle on one. What will do as well for as long as there is no `A` is `Yet`.
 */
type Selecting<A, Stands, In, Given extends unknown[], Fields = false, Yet = never> = Stands &
  Finding<In, Given, null | undefined | false> &
  ([Fields] extends [false]
    ? (this: undefined, ...given: Given) => SettledWhole<In> | null | undefined | false | Yet
    : Retried<A, In, Given, SettledWhole<In> | null | undefined | false, Fields>) &
  NoPromise<In, A, Unpromising<MakesAny<In, A>>>
/** The same for the `args` of a run, a write and a call, which ask for nothing by no `null` or `false`. */
type Making<In, W, A, Stands, Given extends unknown[]> = Stands &
  Finding<In, Given> &
  ((this: undefined, ...given: Given) => InOrNothing<In, W, A>) &
  NoPromise<In, A>
/**
 * An `args` as the compiler finds an `In` by it, in all that it gives but what is `Beside`. That is only to find it,
 * and is not there once it is: of what is held to two functions the compiler says no longer that what it gives has
 * nothing in common with what it has to.
 */
type Finding<In, Given extends unknown[], Beside = never> = [In] extends [unknown]
  ? unknown
  : (this: undefined, ...given: Given) => In | Beside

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
  Stands,
  N,
  Fields,
> {
  /** While there is none yet a `{}` will do: a helper that makes what it gives would be asked for nothing. */
  readonly args?: Selecting<
    A,
    Stands,
    Args,
    ArgsGiven<DataAt<R, H>, From, Many>,
    false,
    NoneFound<A, Fields> extends true ? {} : never
  >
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
    A = NoArgsYet,
    N extends Next<R, H> | void = Next<R, H> | void,
    O extends WithArgs = NoneWritten,
    Fields extends PropertyKey = never,
  >(
    follow: Asking<From, Many> &
      Follow<
        R,
        H,
        E,
        I,
        From,
        Many,
        Args,
        Rows,
        Name,
        A,
        ArgsAsFound<A, O, ArgsGiven<DataAt<R, H>, From, Many>>,
        N,
        Fields
      > &
      AsFound<O> &
      Among<Fields>,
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
  Stands,
  Done,
  Reported,
  W,
  Handing,
  Fields = false,
> {
  readonly args?: Selecting<A, Stands, In, ArgsGiven<DataAt<R, H>, From, Many>, Fields>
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

/**
 * Asks of an `args` that each of several things that it may make is what an ask or a view takes. By what is asked for
 * alone one of two functions is not looked at where it passes for the other: a `() => ({ n: 1, kind: 'c' })` does for a
 * `(data) => ({ n: data.n })`, and its `kind` may be none that the ask takes.
 */
type AskingEach<A, Of> =
  true extends Misfit<Makes<A>[0], Of>
    ? true extends Misfit<Makes<WithOneSignature<A>>[0], Of>
      ? MakingWhat<Asked<Of>, A, AskedUnlike>
      : unknown
    : unknown
/**
 * The functions of one signature. Of one with several `Makes` has only what the last gives, and another may be what is
 * asked for. The compiler looks at each of them where the `args` is asked for by a signature.
 */
type WithOneSignature<A> = A extends unknown ? (Signatures<A>['length'] extends 1 ? A : never) : never
type AskedUnlike = 'an ask or a view takes what it is given'
/**
 * What is asked of the `args` of an ask of a net and of a follow of one. `Of` is what the ask or the view takes, and
 * `A` is that `args` as the compiler finds it. The `args` is asked for by one signature, so that each of two functions
 * is read by it. An `A` beside it would be a second, and of two unlike ones the compiler takes none.
 *
 * Where either of two asks or follows is given the `A` is the `args` of the first alone. `O` is all that is written,
 * and its `args` is that of each. Until that is there only functions that were read by themselves are looked at:
 * what a getter of another gives may be what the compiler is finding.
 */
type NetArgs<A, O extends WithArgs, In, Given extends unknown[], Of = ArgsOf<In>> = AsFound<A> &
  ([O['args']] extends [NoArgsYet]
    ? [ReadBy<A>] extends ['itself']
      ? AskingEach<A, Of | Read<Of>>
      : unknown
    : AskingEach<A, Of | Read<Of>>) &
  ArgsRead<
    [O['args']] extends [NoArgsYet] ? A : O['args'],
    ReadBy<O['args']>,
    MadeTables<Makes<A | O['args']>>,
    Of,
    Given,
    In
  >
/**
 * The same `args`, `A`, by how its functions were read and by the tables that they make.
 *
 * What a method finds in its `this` is said while none of the functions was read by what is asked for, and where a
 * single table is made. Of several the compiler cannot always tell which one a method is in, as where they differ by
 * what a call gives. So nothing is said of it then, and a method finds the table that is written around it. In that an
 * `'a'` is any text, though. So where a method may ask for such a text, it is said. A method that could be in any of
 * them then finds what all of them have.
 *
 * What is made is an `unknown` where a method in it is read before it is found, as in what is written `as const`. A
 * function that makes a table is asked to be what it is then, by which a method in it finds that table. Whether it is
 * one has an answer in a helper too. With that open the compiler would know nothing of what is asked for there, and an
 * `'a'` in it be any text.
 */
type ArgsRead<A, By, Made, Of, Given extends unknown[], In> = true extends
  | IsThe<In, Made, unknown>
  | IsThe<In, Made, any>
  ? ArgsAsMade<A, Of, Given> | ArgsUntold<Of, Given>
  : true extends IsOpen<In, Made>
    ? ArgsUntold<Of, Given>
    : [Exclude<By, 'itself'>] extends [never]
      ? ArgsFor<Made, Of, Given, In>
      : true extends Either<Made>
        ? true extends Keeps<Made, Of>
          ? ArgsFor<Made, Of, Given, In>
          : ArgsUntold<Of, Given>
        : ArgsFor<Made, Of, Given, In>
/**
 * The tables and the lists that may be written in what is made, for a method to be in. An instance of a class and what
 * an interface declares are none: the compiler gives those no index that they do not declare, and so tells them from a
 * table. A `Date` has methods as well, and an `HTMLElement` hangs together with hundreds of others that have.
 */
type InLiteral<V> = V extends readonly unknown[] | { readonly [name: `- ${string}`]: unknown } ? V : never
/**
 * `true` for a table with a method, or for one that has such a table within, where a field of that, or of a table in
 * it, is more to an ask than it is by itself: an `'a'` that would be any text, a pair that would be a list, an empty
 * list, a function that takes less than is asked for, or a table without a field that is asked for. So is a flag, where
 * one of the kinds that are asked for has no other. A table may hold itself, so it is followed seven steps down.
 */
type Keeps<Made, Of, Deep extends unknown[] = [], Within = never, All = Made> = Deep['length'] extends 8
  ? never
  : Made extends readonly unknown[]
    ? { [K in keyof Made]: KeepsWithin<Made, Made[K], ItemOf<ListIn<Of>>, Deep> }[number]
    : KeepsInEach<Made, Of, Deep, Within, All> extends infer Each
      ? Each[keyof Each] | Each[NamesOf<Made> & keyof Each]
      : never
/** What is asked for in a field, as far as that is known: without a `T` of a helper that may stand there. */
type KnownField<Of, K> = PartKnown<Of, FieldOf<TableIn<Of>, K>>
/**
 * What `Keeps` asks of a table, for each of its fields: whether it is such a thing beside a method, and whether a
 * table or a list in it has one.
 */
type KeepsInEach<Made, Of, Deep extends unknown[], Within, All> = {
  [K in keyof Made]-?:
    | ([Within | WithThis<Made>] extends [never]
        ? never
        : Surely<
            Made,
            | IsKept<Made[K]>
            | (true extends IsOther<Made, K, All> ? never : IsFlag<Made[K], TableIn<Of>, K>)
            | ([
                | ([Made[K]] extends [undefined]
                    ? never
                    : [Made[K]] extends [readonly unknown[] | null | undefined]
                      ? true
                      : never)
                | TakesLess<Made[K], KnownField<Of, K>>
                | Lacks<TableIn<Made[K]>, KnownField<Of, K>>,
              ] extends [never]
                ? never
                : [IsUntellable<Made, K, All>] extends [never]
                  ? true
                  : Made[K] extends readonly unknown[]
                    ? HasPlaces<ListIn<KnownField<Of, K>>>
                    : never)
          >)
    | KeepsWithin<Made, Made[K], FieldOf<TableIn<Of>, K>, Deep, Within | WithThis<Made>>
}
/**
 * `true` for what may have more names than are seen: a `T` of a helper, and a table that has all of one by a spread. No
 * table can be told from that. So of several that are made nothing is said, and a method finds what is asked for.
 */
type IsOpen<Of, Made> = IsNever<Of, Extract<typeof MADE, EachKey<Made>>> extends true ? false : true
type EachKey<Made> = Made extends unknown ? keyof Made : never
/**
 * `true` for a table without some field that is asked for, as one that may be missing. So is one that is written where
 * a `Record` is asked for: a method may set that to more keys than are there.
 */
type Lacks<Made, Of> = Made extends unknown
  ? [Exclude<EveryKey<KindOf<Made, TableIn<Of>>>, NamesHad<Made>>] extends [never]
    ? [ByAnyKey<TableIn<Of>>] extends [never]
      ? never
      : [ByAnyKey<Made>] extends [never]
        ? true
        : never
    : true
  : never
/** The same as `true` or nothing, and nothing where a `V` is not known yet, as in `IsNever`. */
type Surely<Of, V> = IsThe<Of, V, true> extends true ? true : never
/** `true` for a flag that is one, where one of the kinds that are asked for has only that. */
type IsFlag<V, Of, K> = [V, undefined] extends [undefined, V]
  ? never
  : [V] extends [boolean | undefined]
    ? Of extends unknown
      ? boolean extends V | FieldOf<Of, K>
        ? never
        : true
      : never
    : never
/**
 * What `Keeps` says of what is in a field, and nothing where that is of a `T` in a helper: the whole would be left
 * open by it.
 */
type KeepsWithin<Made, V, Of, Deep extends unknown[], Within = never> = Surely<
  Made,
  Keeps<InLiteral<V>, Of, [...Deep, 0], Within>
>
/** `true` for a text or a number that is one, for a `null` and for a list. */
type IsKept<V> = [V] extends [undefined]
  ? never
  : [V] extends [string | number | undefined]
    ? string extends V
      ? never
      : number extends V
        ? never
        : true
    : never
/**
 * Anything of the sort that a field holds, where the compiler tells no two of them apart: any list, any function, and
 * any table that is written.
 */
type AnyLike<V> = V extends readonly unknown[]
  ? readonly unknown[]
  : V extends AnyCall
    ? AnyCall
    : V extends { readonly [name: `- ${string}`]: unknown }
      ? { readonly [name: `- ${string}`]: unknown }
      : V
/**
 * `true` for a field that may be missing in this table, as one by a spread, and that another has something else in. By
 * the name alone the compiler takes this table for the other.
 */
type IsOther<Made, K extends keyof Made, All> =
  {} extends Pick<Made, K>
    ? K extends NamesHad<All>
      ? IsNever<Made, Exclude<FieldOf<All, K>, AnyLike<Made[K]>>> extends true
        ? never
        : true
      : never
    : never
/**
 * `true` for a field by which the compiler cannot tell a table from another in `All`: one that `IsOther`, or one of a
 * table with a method that has no name which this one lacks, and has nothing like it there.
 */
type IsUntellable<Made, K extends keyof Made, All> = true extends (
  All extends unknown
    ? true extends IsOther<Made, K, All>
      ? true
      : [WithThis<All>] extends [never]
        ? never
        : [NamesHad<All>] extends [NamesHad<Made>]
          ? IsNever<Made, Extract<FieldOf<All, K>, AnyLike<Made[K]>>>
          : never
    : never
)
  ? true
  : never
/**
 * An `args` that makes an `Of`, or nothing. What `this` is in a method is said beside it: by what is asked for alone
 * that could be the `false`, and would not have a field that an ask does not name. It is written first, for
 * TypeScript 5.7 and 6.0 say what is wrong with a table by the last of the two.
 *
 * Once a table is found it is said by a signature of its own, and what the ask takes by one that the compiler reads
 * nothing by. By both in one it would find each method in what is asked for as well, which has not all that is made.
 *
 * Until then it is said of what is asked for itself. Of a table that may be either of two kinds, as by a
 * `kind: first ? 'a' : 'b'`, the compiler asks that it is each thing here that has such a kind, and it is no `false`.
 */
type ArgsFor<Made, Of, Given extends unknown[], In> = [Made] extends [never]
  ? (
      this: undefined,
      ...given: Given
    ) => ThisOfEach<never, Of, never, In> | PlacesInField<Given, Of> | Asked<Of | Read<Of>>
  : ((this: undefined, ...given: Given) => ThisInMade<Made, Of, In>) | ArgsUntold<Of, Given>
/**
 * An `args` that makes an `Of`, of which nothing is told to the compiler: by two unlike signatures it reads none.
 *
 * It is one type and not two beside each other: of two TypeScript no longer says that what is made has none of the
 * fields that are taken, where each of those may be missing.
 */
interface ArgsUntold<Of, Given extends unknown[]> extends Silent {
  (this: undefined, ...given: Given): Asked<Of | Read<Of>>
}
/** Each function that makes a table, as it is found. One that only ever gives nothing says nothing of a table. */
type ArgsAsMade<A, Of, Given extends unknown[]> = A extends (...given: never) => false | null | undefined
  ? never
  : A & ((this: undefined, ...given: Given) => Settled<Of | Read<Of>>)
/**
 * The tables that are made, and with one the `false` that the same function may make. Where that is there nothing is
 * said of `this`, and a method finds its own table by itself. For the compiler joins a `(data) => ({ n, e })` and a
 * `(data) => data.n > 1 && { n }` to the second alone, and in what that makes a method of the first has no `e`.
 */
type MadeTables<Makes> = Makes extends [infer Made]
  ? unknown extends Made
    ? unknown
    : [Extract<Made, object>] extends [never]
      ? never
      : Exclude<Made, null | undefined>
  : never
/**
 * What `this` is in a method of what is made. The compiler looks for it in each of the things that may be made, so it
 * is said of a `false`, which any ask takes and nothing but a `false` is.
 */
type ThisInMade<Made, Of, In> = false &
  (true extends
    | IsThe<In, ListIn<Of>['length'], number>
    | IsThe<In, Either<ListIn<Of>>, true>
    | IsThe<In, IsKnown<In, Of> | MayBeAll<In, Of>, false>
    ? ThisWithin<Made, InField<In, Of, Made>, Made, In>
    : ThisOfEach<Made, Of, Made, In>)
/** Of the tables that are made, each that has in its fields what is `Needed` for one that is asked for. */
type MadeAs<Told extends { readonly made: unknown }, Needed> = Told extends { readonly by: Needed }
  ? Told['made']
  : never
/**
 * What `this` is in a table by what is made and what is asked for, said of each table that is asked for. Beside it is
 * all that is asked, as a helper whose `T` nothing says, as in `row: parsed('{}')`, gives what the compiler finds
 * here. The fields say that, but not of a class with a private one.
 *
 * `Made` is what may be the table, and `All` is each that may stand where it does, by which the compiler tells the
 * table that a method is in from the others.
 *
 * Where several tables are asked for, one that is made is only for those that it may be by what it has in its fields,
 * as a `kind: 'a'`. With hundreds of kinds there would be too many pairs. What a table has in its fields is found once
 * here, and not for each that is asked for.
 */
type ThisOfEach<
  Made,
  Of,
  All,
  In,
  Near = All,
  Every = Of,
  Whole = IsKnown<In, Every> extends true ? Every : never,
  Told extends { readonly made: unknown } = WithFields<Made, Whole>,
> = Of extends unknown
  ? ({ [K in keyof Of]: Of[K] } extends Of ? unknown : Of) &
      ThisOfOne<MadeAs<Told, FieldsNeeded<Of>>, Of, All, Whole, Near, IsKnown<In, Of>>
  : never
/**
 * A name that no table has, by which one that is made goes before a kind that nothing makes. The compiler goes through
 * the names that are not written, and keeps the tables that may be without each. So this one stands first. It is asked
 * after what is written, by which a method in another kind that is made later still finds that.
 */
declare const MADE: unique symbol
/**
 * Where none of those made may be this table it is what is asked for, `Of`. Its own fields stand first, so that a table
 * which lacks one of them is told by that and not by what it has besides.
 *
 * What is declared in a field stands beside what is said of it. The compiler sees then that an `HTMLElement` is one,
 * and does not go through it.
 *
 * Where nothing is made at all, the fields that it has not and another in `Whole` has are beside it. By those the
 * compiler finds which of them a method is in. A field that may hold a table, a list or a function is what the others
 * ask for, as a table that may be either of two kinds may have what only one of them names. Any other is a `never`.
 * Nothing else may be said of them: a helper whose own type nothing says takes for it all that may stand in a field.
 *
 * Where others are made it may still be made by a function that takes the data, which is read after the rest. So its
 * fields are said, by which a pair in one is found to be a pair, and a `this` of its own. A field that only the others
 * have is a `never` in that, and is refused here: what lacks it may be one of those that are made, and is not this.
 *
 * In a helper it may not be known whether any is made. The two are said apart for that, each beside an `unknown`, by
 * which the compiler finds neither of them then.
 */
type ThisOfOne<Made, Of, All, Whole, Near, Known> =
  true extends MadeNone<Made>
    ? ([All] extends [never]
        ? unknown
        : { readonly [MADE]: false } & InOrder<All> & {
              readonly [K in EveryKey<All>]?: K extends EveryKey<Of> ? unknown : {}
            }) &
        AsItIsAsked<Of> &
        ([All] extends [never]
          ? ThisType<Of> & {
              readonly [K in Exclude<EveryKey<Whole>, keyof Of>]?: IsNever<
                Whole,
                Exclude<FieldOf<Whole, K>, Plain>
              > extends true
                ? never
                : FieldOf<Whole, K>
            }
          : unknown) &
        ([All] extends [never] ? unknown : ThisType<Of & { [K in Exclude<EveryKey<All>, keyof Of>]: never }>)
    : ThisOfMade<
        Made,
        Of,
        All,
        Exclude<EveryKey<Whole>, keyof Of>,
        Near,
        true extends Either<Whole> ? Whole : never,
        Known
      >
/**
 * What is said of the fields of a table that is not made, or not yet. Of one that may be a `T` of a helper only the
 * part beside that is said, with an `Open` for the `T`: of a question that stays open the compiler makes neither
 * answer, and then the field tells no table from another.
 */
type AsItIsAsked<Of, Open = {}> = {
  readonly [K in keyof Of]: IsKnown<Of, Of[K]> extends true
    ? AsItIs<Of, Of[K]>
    : true extends HasTable<Of, PartKnown<Of, Of[K]>>
      ? AsItIs<Of, PartKnown<Of, Of[K]>, Of[K]> | {}
      : PlainPart<Of, PartKnown<Of, Of[K]>> | Open
}
/**
 * `true` where there is no such table. The compiler answers at once by an `infer`, as in `TakenEach`. A question about
 * a `T` would stay open in a helper, and what is said for a yes be found there beside what is said for a no.
 */
type MadeNone<Made> = [() => Made] extends [infer _ extends () => never] ? true : false
/**
 * A table that is made with what it has in its fields. It is no interface: the compiler would work the `How` of one
 * out again with anything for each `T` of a helper, and find another.
 */
type WithHow<Made, How extends Ways> = {
  readonly made: Made
  readonly by: FieldsOf<Made, How>
}
/**
 * Each table that is made, and what it has in its fields. Those are read as `'each'` where that does for a kind, and
 * else as `'some'`. Where that does for none either, a field that a kind needs may be missing, which TypeScript does
 * not say of one that tells the kinds apart. Then they are read as if they were `'there'`.
 */
type WithFields<Made, Whole> =
  true extends Either<Whole>
    ? Made extends unknown
      ? WithHow<
          Made,
          IsFit<FieldsOf<Made, 'each'>, FieldsNeeded<Whole>> extends true
            ? 'each'
            : IsFit<FieldsOf<Made, 'some'>, FieldsNeeded<Whole>> extends true
              ? 'some'
              : 'there'
        >
      : never
    : Made extends object
      ? { readonly made: Made; readonly by: any }
      : never
/** How the fields of a table are read, as `FieldsOf` has it. */
type Ways = 'each' | 'some' | 'there'
/**
 * What a table has in each of its fields, by the sorts of thing that each may be, for asking which of the kinds that
 * are asked for it is. A text, a number and a flag stand there by their keys, a table by its fields, and a list by its
 * items and as a `- list`, which no table is: a `Record<string, string>` takes no list of texts. A function and a
 * class are that, with the fields that they have.
 *
 * With `'each'` a field that may be either of two is one of the two, and a kind has to take both. No kind may, as for
 * a `kind: first ? 'a' : 'b'` or an `at: ended ? now() : null`. With `'some'` it is both at once, by which it is each
 * kind that takes one of them. With `'there'` it is that as well, and a field that may be missing is not.
 *
 * All this is written out as fields, which the compiler leaves until they are asked for: a list that holds itself
 * would be too deep otherwise. What is declared, as an `HTMLElement` or a `Map`, stands beside its fields as `itself`,
 * and so does a function. By that alone it is something else that is declared, as only so a `private` field and what a
 * method takes are asked.
 *
 * Only where a table is asked for as it is written are the fields of it compared, and in those no more than another
 * that is declared is gone into: it may hang together with hundreds of others.
 */
type FieldsOf<Made, How extends Ways, Deep extends unknown[] = []> = Made extends AnyCall | AnyClass
  ? { readonly [Way in HowUsed<Made>]: unknown } & FieldsTold<Made, How, Deep, never>
  : Made extends readonly unknown[]
    ? {
        readonly [K in keyof Made & (number | `${number}`)]: FieldTold<
          Made,
          Made[K],
          How,
          Deep,
          PartIn<PartsOf<Made>, K>
        >
      } & { readonly length: { readonly number: any }; readonly '- list': unknown }
    : [InLiteral<Made>] extends [never]
      ? Deep['length'] extends 2
        ? any
        : FieldsTold<Made, How, [...Deep, 0], PartsOf<Made>>
      : FieldsTold<Made, How, Deep, PartsOf<Made>>
/** The fields of one table, each as it is `FieldTold`. `Parts` are those that may be a `T` of a helper. */
type FieldsTold<Made, How extends Ways, Deep extends unknown[], Parts> = How extends 'there'
  ? {
      readonly [K in keyof Made]-?: FieldTold<Made, OfField<Made, K>, How, Deep, PartIn<Parts, K>>
    }
  : {
      readonly [K in keyof Made]: FieldTold<Made, OfField<Made, K>, How, Deep, PartIn<Parts, K>>
    }
/** What a field holds where it is there. */
type OfField<Made, K extends keyof Made> = {} extends Pick<Made, K> ? Exclude<Made[K], undefined> : Made[K]
/**
 * What one field holds, by its sorts. One that may be a `T` of a helper is its `'own'`, beside the `Part` that is
 * known. What is an `any` passes for each sort.
 */
type FieldTold<Of, V, How extends Ways, Deep extends unknown[], Part = never> =
  IsKnown<Of, V> extends true
    ? How extends 'each'
      ? EachTold<V, Deep>
      : { readonly [S in SortOf<V> | 'written']: ToldBy<V, S, How, Deep> }
    : MayBeAll<Of, V> extends true
      ? any
      : How extends 'each'
        ? { readonly own: unknown } | EachTold<Part, Deep>
        : { readonly [S in keyof SortNamed | 'written' | 'own']: any }
/** The same, with each thing that the field may hold by itself. */
type EachTold<V, Deep extends unknown[]> = V extends unknown
  ? { readonly [S in SortOf<V> | 'written']: ToldBy<V, S, 'each', Deep> }
  : never
/** What is told of one sort: what is declared by itself, a table by its fields, and a text or a number by its key. */
type ToldBy<V, S, How extends Ways, Deep extends unknown[]> = S extends 'itself'
  ? AsTaker<DeclaredIn<V>>
  : S extends 'fields'
    ? FieldsOf<Exclude<V, Plain>, How, Deep>
    : S extends keyof SortNamed
      ? KeysTold<Extract<V, SortNamed[S]>>
      : IsWritten<V>
/**
 * A text with a brand, as an `'a' & Brand`, is no key to the compiler, and stands for itself. So it cannot be asked of
 * what may be either of two of them whether it is one, and that is let be.
 */
type KeysTold<V> = [V] extends [object] ? (true extends Either<V> ? any : V) : { readonly [K in AsKey<V>]: V }
type AsKey<V> = V extends PropertyKey ? V : V extends bigint | boolean ? `${V}` : never
/**
 * A function by what it takes alone. What a method gives may hang on the `this` that is being found, and to compare
 * that the compiler would have to know it.
 */
type AsTaker<V> = V extends AnyCall
  ? [keyof V] extends [never]
    ? V extends (...given: infer Given) => void
      ? (...given: Given) => void
      : V
    : V
  : V
/** `false` for what is declared. */
type IsWritten<V> = [Exclude<V, DeclaredIn<V>>] extends [never] ? false : true
/**
 * Any function. It gives a `void`, by which the compiler does not ask what one gives, as that may hang on a `this`.
 */
type AnyCall = (...given: never) => void
type AnyClass = abstract new (...given: never) => any
/** How a function or a class is used. A `Date` is both. */
type HowUsed<V> = (V extends AnyCall ? 'call' : never) | (V extends AnyClass ? 'create' : never)
/** What an interface or a class says, and a function or a class itself. */
type DeclaredIn<V> = V extends Plain | InLiteral<V> ? never : V
/** The sorts of thing that a value may be, but for a `null`, an `undefined` and a `T` of a helper, its `'own'`. */
interface SortNamed {
  readonly text: string
  readonly number: number
  readonly flag: boolean
  readonly big: bigint
  readonly symbol: symbol
  readonly fields: object
}
type SortOf<V> = V extends null
  ? 'null'
  : V extends undefined
    ? 'undefined'
    : V extends string
      ? 'text'
      : V extends number
        ? 'number'
        : V extends boolean
          ? 'flag'
          : V extends bigint
            ? 'big'
            : V extends symbol
              ? 'symbol'
              : 'fields' | ([DeclaredIn<V>] extends [never] ? never : 'itself')
/** `false` where a `V` is a `T` of a helper, or an `any` or an `unknown`. */
type IsKnown<Of, V> = IsNever<Of, Exclude<V, object | Plain>>
/** `true` for an `any` and an `unknown`, by the names that each has. */
type MayBeAll<Of, V> = HasNames<Of, V & {}, never> extends true ? true : HasNames<Of, V, PropertyKey>
type HasNames<Of, V, Names> = IsThe<Of, keyof V, Names>
/**
 * The fields of a table that may be a `T` of a helper, each with what is known beside that, and the fields that have
 * such a one within. To the compiler a `T` may be a `null` in all that it is asked, but for its names: a `null` has
 * none. So these are found before the table is compared, where the two would be one to it. It goes seven tables down,
 * and into none whose names are not known.
 */
type PartsOf<Of, Deep extends unknown[] = []> = Of extends AnyCall | AnyClass
  ? never
  : Of extends readonly unknown[]
    ? PartsAt<Of, keyof Of & (number | `${number}`), Deep>
    : IsNever<Of, Exclude<keyof Of, PropertyKey>> extends true
      ? PartsAt<Of, keyof Of, Deep>
      : never
type PartsAt<Of, Names extends keyof Of, Deep extends unknown[]> = {
  [K in Names]-?: IsKnown<Of, Of[K]> extends true
    ? PartsIn<K, Deep['length'] extends 7 ? unknown : PartsOf<InLiteral<Extract<Of[K], object>>, [...Deep, 0]>>
    : PartAt<Of, K, PartKnown<Of, Of[K]>>
}[Names]
/** A field that is known, where a table in it has such a field. */
type PartsIn<K, Within> = [Within] extends [never] ? never : readonly [K, never, Within]
/** A field that may be a `T`, where all else in it is known. */
type PartAt<Of, K, V> = IsKnown<Of, V> extends true ? ([V] extends [never] ? never : readonly [K, V, unknown]) : never
/**
 * What a field may be beside a `T` of a helper. The compiler has no way to take a `T` out, for that may be anything.
 * So what is known is read by an `infer` that stands beside what the `T` is read by.
 */
type PartKnown<Of, V, Tables = V extends object ? V : never> = [Of, { readonly is: V }] extends [
  unknown,
  { readonly is: (infer Own) | Plain | Tables },
]
  ? [Of, { readonly is: V }] extends [unknown, { readonly is: (infer Kept) | Own }]
    ? Kept
    : never
  : never
/** What the parts have for one field: the part that is known, or with a `2` those within. */
type PartIn<Parts, K, At extends 1 | 2 = 1> = unknown extends Parts
  ? unknown
  : Extract<Parts, readonly [K, unknown, unknown]>[At]
/**
 * What a table has to have in its fields to be an `Of`: one of the texts or of the numbers where those are named. A
 * field that may be of several sorts has to have what one of them has. Only a `T` is a `T`.
 *
 * What the compiler finds three times within itself it takes to go on for ever, and then any table is one to it. So
 * each of these is written out three times, and has the next of them within: what tells the kinds may stand seven
 * tables and lists down.
 */
type FieldsNeeded<Of, Parts = PartsOf<Of>> = Of extends AnyCall | AnyClass
  ? { readonly [Way in HowUsed<Of>]: unknown } & TableNeeded<Of, unknown>['one']
  : Of extends readonly unknown[]
    ? {
        readonly [K in keyof Of as PlaceKey<K>]: K extends 'length'
          ? unknown
          : FieldNeeded<Of, Of[K], 'one', PartIn<Parts, K>, PartIn<Parts, K, 2>>
      }
    : { readonly [K in keyof Of]: FieldNeeded<Of, Of[K], 'one', PartIn<Parts, K>, PartIn<Parts, K, 2>> | LinedUp<K> }
type FieldsWithin<Of, At extends Turn, Parts> = Of extends AnyCall | AnyClass
  ? { readonly [Way in HowUsed<Of>]: unknown } & TableNeeded<Of, unknown>[At]
  : Of extends readonly unknown[]
    ? ListNeeded<Of, Parts>[At]
    : TableNeeded<Of, Parts>[At]
interface TableNeeded<Of, Parts> {
  readonly one: {
    readonly [K in keyof Of]: FieldNeeded<Of, Of[K], 'one', PartIn<Parts, K>, PartIn<Parts, K, 2>> | LinedUp<K>
  }
  readonly two: {
    readonly [K in keyof Of]: FieldNeeded<Of, Of[K], 'two', PartIn<Parts, K>, PartIn<Parts, K, 2>> | LinedUp<K>
  }
  readonly three: {
    readonly [K in keyof Of]: FieldNeeded<Of, Of[K], 'three', PartIn<Parts, K>, PartIn<Parts, K, 2>> | LinedUp<K>
  }
}
/**
 * What any key may hold besides. The compiler lines the tables of a list up, and gives each the names of the others
 * with nothing in them. What is asked for by any key takes those too.
 */
type LinedUp<K> = string extends K ? { readonly undefined: unknown } : never
interface ListNeeded<Of, Parts> {
  readonly one: {
    readonly [K in keyof Of as PlaceKey<K>]: K extends 'length'
      ? unknown
      : FieldNeeded<Of, Of[K], 'one', PartIn<Parts, K>, PartIn<Parts, K, 2>>
  }
  readonly two: {
    readonly [K in keyof Of as PlaceKey<K>]: K extends 'length'
      ? unknown
      : FieldNeeded<Of, Of[K], 'two', PartIn<Parts, K>, PartIn<Parts, K, 2>>
  }
  readonly three: {
    readonly [K in keyof Of as PlaceKey<K>]: K extends 'length'
      ? unknown
      : FieldNeeded<Of, Of[K], 'three', PartIn<Parts, K>, PartIn<Parts, K, 2>>
  }
}
type PlaceKey<K> = K extends 'length' ? '- list' : Extract<K, number | `${number}`>
type FieldNeeded<Of, V, At extends Turn, Part = unknown, Within = unknown> =
  IsKnown<Of, V> extends true
    ? SortNeeded<V, At, Within>
    : MayBeAll<Of, V> extends true
      ? unknown
      : unknown extends Part
        ? unknown
        : { readonly own: unknown } | SortNeeded<Part, At>
type Turn = 'one' | 'two' | 'three'
/** What is written out three times, by the `Turn` that it is in. */
interface InTurn<Of, Written, Parts> {
  readonly one: { readonly written: Written; readonly fields: FieldsWithin<Of, 'two', Parts> }
  readonly two: { readonly written: Written; readonly fields: FieldsWithin<Of, 'three', Parts> }
  readonly three: { readonly written: Written; readonly fields: FieldsWithin<Of, 'one', Parts> }
}
/**
 * What each sort of thing has to be. What a list may be given for, as an `Iterable`, is there as a list as well, and
 * what a function, a text or a number may be given for, as a `{}`, as that.
 */
type SortNeeded<V, At extends Turn, Within = unknown, S extends PropertyKey = SortOf<V>> = S extends 'itself'
  ? { readonly itself: AsTaker<DeclaredIn<V>> }
  : S extends 'fields'
    ? | InTurn<Exclude<V, DeclaredIn<V> | ByAnyKey<V>> | Extract<ListIn<V>, V>, unknown, Within>[At]
      | InTurn<DeclaredIn<V> | ByAnyKey<V>, true, unknown>[At]
      | (V extends AnyCall ? never : AnyCall extends V ? { readonly fields: { readonly call: unknown } } : never)
      | PlainNeeded<Extract<PlainNamed, V>>
    : S extends keyof SortNamed
      ? { readonly [K in S]: KeyNeeded<Extract<V, SortNamed[S]>> }
      : { readonly [K in S]: unknown }
/** The tables that are asked for by any key, as a `Record` is. */
type ByAnyKey<V> = V extends readonly unknown[]
  ? never
  : string extends keyof V
    ? V
    : number extends keyof V
      ? V
      : never
type PlainNamed = Exclude<SortNamed[keyof SortNamed], object>
/** The texts, the numbers and the flags that a `V` takes, each by its sort. */
type PlainNeeded<V> = V extends unknown ? { readonly [K in SortOf<V>]: KeyNeeded<V> } : never
/** Each text or number by its key, and by itself: one that is made with a brand is an `'a'` too, and has no key. */
type KeyNeeded<V> = V extends object
  ? V
  : | V
    | ({} extends Record<AsKey<V>, 1>
        ? { readonly [K in V extends symbol ? symbol : string]: V }
        : { readonly [K in AsKey<V>]: unknown })
/** The names that every object has, as `valueOf`. By one of those no table is told from another. */
type NamesOfAny = keyof typeof Object.prototype
/**
 * What `this` is for each table that is made: its fields, and those that an ask takes and that it does not make.
 *
 * Where there are several, beside it is what tells the table from the others in `All`, by which the compiler finds the
 * one that a method is in. A table that has a field which only another kind asked for has, one of `Kinds`, is not
 * this. It may be one that is made later, so a table in that field has the `this` that the other kind gives it.
 *
 * `Near` are the tables beside this one, of which `All` is the one alone for a row that is found by its place. `Whole`
 * is all that is asked for, where that is several tables. What is asked for is not `Known` where it may be a `T` of a
 * helper, and then a method finds what is made and no more.
 */
type ThisOfMade<
  Made,
  Of,
  All,
  Kinds extends PropertyKey = never,
  Near = All,
  Whole = never,
  Known = true,
> = Made extends unknown
  ? { readonly [MADE]?: true } & {
      readonly [
        K in Exclude<
          Kinds,
          | EveryKey<All>
          | NamesOfAny
          | (IsNever<Made, Exclude<Made, AnyCall | AnyClass>> extends true ? PropertyKey : never)
        >
      ]?: ThisOfOthers<Of, never, FieldOf<Whole, K>, never, 'made'> | CallOfOthers<Whole, FieldOf<Whole, K>>
    } & ThisBeside<Made, Of, All> &
      ThisType<
        Known extends false
          ? Made
          : true extends IsOpen<Of, Made>
            ? Made & Of
            : With<
                OwnFields<
                  AsWideAs<
                    Found<Made, Of, Of | Whole>,
                    AlikeIn<Made, true extends IsOpen<Of, Near> ? Of : Near, Whole>,
                    Of,
                    Whole
                  >,
                  keyof Of,
                  Made
                >,
                [WithThis<Made>, true] extends [never, Either<Whole>]
                  ? LeftOut<Of, OwnFields<Made, keyof Of>, Whole>
                  : NotMade<Of, OwnFields<Made, keyof Of>>
              >
      > &
      (true extends Either<AsTold<All>> ? InOrder<All> & Marks<Made, Of, All> : unknown) &
      ThisInside<Made, Of, All, Whole>
  : never
/**
 * What a method finds of the table that it is in: what is written in it, with each field `AsAsked`.
 *
 * What a field is may hang on the `this` that this is, so by what is asked for it is told whether one of them may be a
 * table, a list or a function that takes something. Where none may it is the table as it is, by which the compiler
 * names it.
 */
type Found<Made, Of, Whole = Of> =
  true extends AsksWithin<Made, Of>
    ? {
        [K in keyof Made]: AsAsked<
          Made[K],
          K extends keyof Of ? Of[K] : FieldOf<Whole, K>,
          Of,
          never,
          FieldOf<Whole, K>
        >
      }
    : Made
/** `true` for a table with a field in which a table, a list or a function that takes something is asked for. */
type AsksWithin<Made, Of> = {
  [K in keyof Made]: IsThe<
    Made,
    [HeldIn<KnownOr<Of, FieldOf<Of, K>>> | TakerIn<KnownOr<Of, FieldOf<Of, K>>>] extends [never] ? false : true,
    true
  >
}[keyof Made]
/** The tables and the lists in what is asked for. An `any` and a function are neither. */
type HeldIn<T> = T extends object
  ? unknown extends T
    ? never
    : T extends (...given: never) => unknown
      ? never
      : T
  : never
/** The functions in it that take something. */
type TakerIn<T> = unknown extends T
  ? never
  : T extends (...given: infer Given) => unknown
    ? Given extends []
      ? never
      : T
    : never
/** What is asked for, or only what is known of it where a `T` of a helper may stand beside that. */
type KnownOr<In, V> =
  IsKnown<In, V> extends true ? V : IsKnown<In, PartKnown<In, V>> extends true ? PartKnown<In, V> : V
/**
 * What such a field, or an item of a list, is to a method. In a helper one may be its own `T`, of which nothing can be
 * told, so it stays what it is. It is asked of what it is `In`, as in `IsNever`.
 *
 * An instance of a class is let be: a copy has nothing that is `private` in it, and would be no such instance to the
 * compiler. So is what is declared where that very thing is asked for and names no more: a copy of an `HTMLElement` is
 * too much to compare with one.
 *
 * `Names` are those that the items of a list have, where this is one of them. `Ways` is what any of the kinds asks for
 * there.
 */
type AsAsked<Made, Asked, In, Names = never, Ways = Asked, Of = KnownOr<In, Asked>, Whole = KnownOr<In, Ways>> =
  IsNever<In, Exclude<Made, object | Plain>> extends true
    ? Made extends readonly unknown[]
      ? AsList<Made, ListIn<Of>, ListIn<Whole>>
      : Made extends AnyCall
        ? AsHanded<Made, TakerIn<Of>>
        : Made extends object
          ? [Made, EveryKey<TableIn<Of>>] extends [DeclaredIn<Of>, keyof Made]
            ? Made
            : { [K in keyof Made]: Made[K] } extends Made
              ? AsKind<Made, TableIn<HeldIn<Of>>, Names>
              : Made
          : Made
    : Made
/** A function that takes less than it is asked to, as a `() => {}`. A method may hand it all that is asked for. */
type AsHanded<Made, Of> = true extends TakesLess<Made, Of> ? Made & Of : Made
/**
 * `true` where one of the functions asked for hands it more than it takes, and nothing that it does not: one more
 * thing, or a table with more fields. A method may be made with a parameter that is narrower than what is asked for, or
 * that may not be left out where the ask says it may, and is handed that and no more.
 */
type TakesLess<Made, Of> = Of extends (...given: infer Asked) => void
  ? Made extends (...given: infer Given) => void
    ? IsThe<Made, Asked, Given> extends true
      ? never
      : NoneAny<Asked> extends readonly [...Given, ...unknown[]]
        ? true
        : never
    : never
  : never
/**
 * What is asked for with an `unknown` for each `any`: to the compiler that is a text as well, and what is given may be
 * none.
 */
type NoneAny<Asked> = { [K in keyof Asked]: 0 extends 1 & Asked[K] ? unknown : Asked[K] }
/**
 * A table as the kind that is asked for, or as each of the `Ones` that it may be. It has the fields that the kind names
 * and that it is without, for a method to ask whether they are there. A name that only another item has, of another
 * kind, holds nothing here.
 *
 * What is declared may hold anything in a field that its type does not name, and cannot be told from what is written.
 * To the compiler too a declared `{ q: 1 }` is a `{ q: number; r?: string }`.
 *
 * Where it may be either of two kinds, a field that tells them apart is in each what that kind has.
 */
type AsKind<Made, Of, Names, Ones = KindOf<Made, Of>, One = Ones> = [Ones] extends [never]
  ? Made
  : One extends unknown
    ? With<
        true extends Either<Ones>
          ? InKinds<AllOf<OwnFields<Made, keyof One>, One, Ones | Of>, never, One>
          : AllOf<OwnFields<Made, keyof One>, One, Of>,
        OfOthers<Made, One, Extract<Names, EveryKey<Of>>>
      >
    : never
/** All that a table has as one of the kinds: what is written, and what the kind names besides. */
type AllOf<Made, One, Whole> = With<Found<Made, One, Whole>, NotMade<One, Made>>
/**
 * The kinds that a table may be by what is in its fields: those that take all that it may be, and where none does,
 * those that take some of it. Where only one is asked for it is that, and nothing is compared.
 */
type KindOf<Made, Of> =
  true extends Either<Of>
    ? KindBy<FieldsOf<Made, 'each'>, Of> extends infer Each
      ? [Each] extends [never]
        ? KindBy<FieldsOf<Made, 'some'>, Of>
        : Each
      : never
    : Of
/**
 * The kinds that take what a table has in its fields. As a `'part'` of one it is for those that take all that it has,
 * and need a field that it has not.
 */
type KindBy<By, Of, How = 'whole'> = Of extends unknown
  ? IsFit<By, FieldsNeeded<Of>> extends true
    ? How extends 'part'
      ? never
      : Of
    : How extends 'part'
      ? IsFit<By, FieldsNeeded<Partial<Of>>> extends true
        ? Of
        : never
      : never
  : never
/** Asked in a type of its own, by which what is needed is worked out before a `T` in it is taken for anything. */
type IsFit<By, Needed> = [By] extends [Needed] ? true : false
type OfOthers<Made, One, Names extends PropertyKey> = { [K in Exclude<Names, keyof Made | keyof One>]?: never }
/**
 * `true` for a list of the very type that is asked for, or of one of those. It is asked with what is made on the
 * right: to the compiler an empty list that is written is any other.
 */
type IsAmong<Made, Of> = Of extends unknown ? IsThe<Made, Of, Made> : never
/**
 * A list as a method finds it. One that was read by its places is to the compiler a pair, and here it is any list
 * again: a method may ask how many there are, or add one. Where what is asked for has places too it is found
 * `ByPlaces`. One that can only be read was read by none, and stays what it is, as does one that a call gives, and one
 * of the very type that is asked for, which may hold itself.
 *
 * One that is written empty is the list that is asked for. Where that may be either of two it stays empty: by both a
 * method could put into it what the other takes. So it does where what is asked for has places, of which a method may
 * ask for each: an item that is added could stand in the place of another.
 */
type AsList<Made, Of, Whole> = Made extends unknown[]
  ? IsNever<Made, Made[number]> extends true
    ? true extends Either<Of>
      ? Made
      : true extends HasPlaces<Of>
        ? Made & Readonly<Of>
        : ItemOf<Of>[]
    : true extends IsAmong<Made, Of>
      ? Made
      : Made extends [unknown, ...unknown[]] | [...unknown[], unknown]
        ? true extends HasPlaces<Of>
          ? ByPlaces<Made, Of>
          : IsNever<Of, ByPlace<Extract<Whole, readonly unknown[]>>> extends true
            ? Made
            : AsAsked<Made[number], ItemOf<Of>, Of, EveryKey<Made[number]>>[]
        : Made
  : Made
/** `true` for a list with something in a place of its own: a pair, one that may be longer, and one that ends in it. */
type HasPlaces<List> = List extends readonly unknown[]
  ? number extends List['length']
    ? '0' extends keyof List
      ? true
      : List extends readonly [...unknown[], unknown]
        ? true
        : never
    : true
  : never
/**
 * Each item by what is asked for in its place, and after them the places that are left out, which may be missing. Where
 * any number may follow, as in a `[Kid, ...Kid[]]`, it is a list of those past the last place, or of each where all the
 * places ask for the same.
 */
type ByPlaces<
  Made extends readonly unknown[],
  List,
  Each extends readonly unknown[] = EachAsked<Made, List>,
  Rest = After<List, Made>,
> = Rest extends readonly unknown[]
  ? true extends HasPlaces<Rest>
    ? Rest extends readonly [...unknown[], unknown]
      ? Each
      : [...Each, ...Rest]
    : IsThe<List, ItemOf<List>, Rest[number]> extends true
      ? [...Each, ...AsAsked<Made[number], Rest[number], List, EveryKey<Made[number]>>[]]
      : IsNever<List, PastPlaces<Made, List>> extends true
        ? [...Each, ...Rest]
        : [...Each, ...AsAsked<PastPlaces<Made, List>, Rest[number], List, EveryKey<Made[number]>>[]]
  : Each
type EachAsked<Made extends readonly unknown[], List> = {
  [K in keyof Made]: AsAsked<Made[K], PlaceOf<List, K>, List, EveryKey<Made[number]>>
}
/** The items that stand past the places of a `List`. */
type PastPlaces<Made, List, At = Exclude<keyof Made & `${number}`, keyof List>> = At extends keyof Made
  ? Made[At]
  : never
/** What a `List` has after as many places as are made. */
type After<List, Made> = Made extends readonly [unknown, ...infer More]
  ? List extends readonly [_?: unknown, ...rest: infer Rest]
    ? '0' extends keyof List
      ? After<Rest, More>
      : List
    : List
  : List
/** What is asked for in a place of a list, which may stand after its first ones, and of any item where `K` is none. */
type PlaceOf<List, K> = List extends readonly unknown[]
  ? K extends `${infer At extends number}`
    ? List[At]
    : List[number]
  : never
/** A table with more fields. It stays as it is where there are none, for the compiler names it by all it is made of. */
type With<Item, More> = IsNever<More, keyof More> extends true ? Item : Item & More
/**
 * The names by which one table is told from another, in the order in which the compiler asks for them. After what is
 * written in the fields it goes through the names that are not written, and at each keeps the tables that may be
 * without it, or all where none may.
 *
 * A field that comes by a spread is not written, and speaks against the very table that has it. So the names that no
 * table can have by a spread come first. The others come after, where the tables themselves are said.
 */
type InOrder<All> = { readonly [K in Exclude<EveryKey<All>, NamesBySpread<All>>]?: unknown }
/** The tables that are asked for in a field, as far as what may be there is known. */
type KnownTable<In, V> = IsKnown<In, V> extends true ? TableIn<V> : TableIn<PartKnown<In, V>>
/**
 * What tells a table from the others in `All`: what it has in each of its fields, and which names it is without.
 *
 * By a name that it is without it is the one that is meant where that is not written, and the table that has the field
 * is not. That is wrong where the other has it by a spread. So some names are refused here as well, by all the tables
 * then, and the name tells nothing. What refuses is a type that nothing written is. Where several tables stand in that
 * field it is a `never`, as they could not be told apart beside anything that is no table. Where one of the tables may
 * hold an `undefined` there that says that the field may be missing, as `Mark` has it, and so the others say it too.
 *
 * A name that may be missing is said to be a `never` and not an `undefined`, which would be one thing more in the
 * field. A field that this table itself may be without is one of the `Missed`, and is said to be so.
 */
type Marks<
  Made,
  Of,
  All,
  Every extends PropertyKey = EveryKey<All>,
  Without extends PropertyKey = Exclude<NamesLacked<All, Every>, NamesHad<Made>>,
  Refused extends PropertyKey = NamesRefused<Made, All>,
  Missed extends PropertyKey = NamesMissed<Made, All>,
> = {
  readonly [K in Exclude<NamesHad<Made>, Missed>]:
    | Mark<Made, K, All, Of>
    | (K extends NamesBySpread<All> ? (true extends HoldsNone<All, K> ? undefined : never) : never)
} & ([Missed] extends [never] ? unknown : { readonly [K in Missed]?: Mark<Made, K, All, Of> }) & {
    readonly [K in Exclude<Without, Refused>]?: never
  } & {
    readonly [K in Extract<Without, Refused>]: true extends HoldsNone<All, K>
      ? undefined
      : true extends Either<AsTold<KnownTable<All, FieldOf<All, K>>>>
        ? never
        : typeof TYPED
  }
/**
 * The fields that a table with a method has by a spread, and that another without one surely has. Where the name is
 * not written the compiler keeps each table that may be without it, and so this has to be one: the method would find
 * the other else. No such name is needed where a table with a method surely has it as well, or where some table
 * refuses it.
 */
type NamesMissed<Made, All, Loose = LackedBy<Made, NamesHad<Made>>> = [Loose] extends [never]
  ? never
  : [WithThis<Made>] extends [never]
    ? never
    : Exclude<Extract<Loose, SureIn<All, 'plain'>>, SureIn<All, 'method'> | RefusedIn<All, All>>
/** The names that one of the tables refuses. */
type RefusedIn<Each, All> = Each extends unknown
  ? Extract<Exclude<EveryKey<All>, NamesHad<Each>>, NamesRefused<Each, All>>
  : never
/** The names that one of the tables surely has: of those with a method, or of the `'plain'` ones. */
type SureIn<All, Which extends 'plain' | 'method'> = All extends unknown
  ? ([WithThis<All>] extends [never] ? 'plain' : 'method') extends Which
    ? Exclude<NamesHad<All>, LackedBy<All, NamesHad<All>>>
    : never
  : never
/** `true` where one of the tables has the field and may hold an `undefined` in it. */
type HoldsNone<All, K> = All extends unknown
  ? K extends NamesHad<All>
    ? IsNever<All, Exclude<FieldOf<All, K>, undefined>> extends true
      ? true
      : never
    : never
  : never
/**
 * The names that a table refuses though it is without them: those that another may have by a spread, where that would
 * be taken for this one by the names that it does not write. That is one with all that this one surely has, or it
 * would be told by what it lacks of that.
 */
type NamesRefused<Made, All, Spread = NamesBySpread<All>> = NamesOfAlike<
  MaySpread<All>,
  Exclude<NamesHad<Made>, Spread>,
  Spread,
  All
>
type NamesOfAlike<Loose, Surely, Spread, All> = Loose extends unknown
  ? | ([Surely] extends [NamesHad<Loose>]
        ? [Exclude<NamesHad<Loose>, LackedBy<Loose, NamesHad<Loose>>>] extends [never]
          ? never
          : IsNever<Loose, HoldsThis<Loose, Loose>> extends true
            ? never
            : Extract<NamesHad<Loose>, Spread>
        : never)
    | InParts<Loose, All>
  : never
/**
 * The names that a table has beside one that holds a method. The method is asked for by what the field takes in every
 * table that may be the one around it, so that has to be told first. By those names it may not be, where the field
 * itself may be missing or several tables have the very same ones.
 */
type InParts<Loose, All> = {
  [K in keyof Loose]-?: IsKnown<Loose, Loose[K]> extends true
    ? true extends HoldsThis<Loose, Loose[K]>
      ? true extends ({} extends Pick<Loose, K> ? true : Either<NamedAs<All, NamesHad<Loose>>>)
        ? Exclude<NamesHad<Loose>, K>
        : never
      : never
    : never
}[keyof Loose]
/** The tables that have those names and no other. */
type NamedAs<All, Names> = All extends unknown
  ? [Names, NamesHad<All>] extends [NamesHad<All>, Names]
    ? All
    : never
  : never
/**
 * `true` for what has a method, or a table or a list in it that has one. What goes on for more than three steps may
 * have one further down.
 */
type HoldsThis<Of, V, Deep extends unknown[] = []> = IsKnown<Of, V> extends true ? ThisHeld<Of, V, Deep> : never
type ThisHeld<Of, V, Deep extends unknown[]> = V extends Plain | AnyCall
  ? never
  : V extends readonly unknown[]
    ? Deep['length'] extends 3
      ? true
      : HoldsThis<Of, V[number], [...Deep, 0]>
    : [InLiteral<V>] extends [never]
      ? never
      : Deep['length'] extends 3
        ? true
        : [WithThis<V>] extends [never]
          ? { [K in keyof V]: HoldsThis<Of, V[K], [...Deep, 0]> }[keyof V]
          : true
/**
 * The names that a table may have by a spread. A function may come by one too. Where it is the only one it is taken to
 * be written, for if it is not then no method in that table asks which table it is in.
 */
type NamesBySpread<All, Loose = MaySpread<All>> = Loose extends unknown
  ? Exclude<NamesHad<Loose>, true extends Either<WithThis<Loose>> ? never : WithThis<Loose>>
  : never
type NamesWithThis<All> = All extends unknown ? OwnThis<All>[NamesHad<All> & keyof All] : never
/** The names in `Every` that one of the tables or more is without. */
type NamesLacked<All, Every> = All extends unknown ? Exclude<Every, NamesHad<All>> : never
/**
 * The names that a table has. The compiler lines the tables of a list up: each gets the names of the others as fields
 * that may be missing and that hold nothing. Those are left out. It does not do so with the names of a table that has a
 * spread, nor with those of one whose type is declared.
 */
type NamesHad<Made> = Made extends unknown
  ? keyof {
      [
        K in keyof Made as {} extends Record<K, 1>
          ? never
          : {} extends Pick<Made, K>
            ? IsNever<Made, Exclude<Made[K], undefined>> extends true
              ? never
              : K
            : K
      ]: 0
    }
  : never
/**
 * The tables that may have a spread, for all that the compiler can tell by how it lines them up. A name that others
 * were given is there by a table without one. So a table has none where it alone may have given a name, or where one of
 * its names was given and none of those tables has it.
 */
type MaySpread<
  All,
  Givers = GiversOf<All, NamesLinedUp<All>, NamesNotGiven<All, EveryKey<All>>>,
  Told = NamesHad<GivesOne<All, Givers, never>>,
> = All extends unknown
  ? [LackedBy<All, NamesHad<All>>] extends [never]
    ? [GivesOne<All, Givers, Exclude<keyof Givers, Told>>] extends [never]
      ? All
      : never
    : All
  : never
/** Each table that alone may have given a name, or that has one in `Untold`. */
type GivesOne<All, Givers, Untold> = All extends unknown
  ? true extends GivesName<NamesHad<All> & keyof Givers, Givers, NamedBy<NamesHad<All>>, Untold>
    ? All
    : never
  : never
type GivesName<Names extends keyof Givers, Givers, Self, Untold> = Names extends Untold
  ? true
  : [Givers[Names]] extends [Self]
    ? true
    : never
/**
 * By each name that is lined up the tables that may have given it: those with none of the names in `NotGiven`. Of
 * tables that several functions make there may be none, and each that has the name is then taken to have given it.
 */
type GiversOf<All, LinedUp extends PropertyKey, NotGiven> = { [K in LinedUp]: GiverOf<All, K, NotGiven> }
type GiverOf<All, K, NotGiven> = All extends unknown
  ? K extends NamesHad<All>
    ? [Extract<NamesHad<All>, NotGiven> | LackedBy<All, NamesHad<All>>] extends [never]
      ? NamedBy<NamesHad<All>>
      : never
    : never
  : never
/** A table by its names. Two of these are the same where the names are, and neither is the other where one has more. */
interface NamedBy<in out Names> {
  readonly had: Names
}
type NamesLinedUp<All> = All extends unknown ? Exclude<NamesOf<All>, NamesHad<All>> : never
/** The names that a table lacks and was not given, where it was given some: one with none may be a declared one. */
type NamesNotGiven<All, Every> = All extends unknown
  ? [NamesLinedUp<All>] extends [never]
    ? never
    : Exclude<Every, NamesOf<All>>
  : never
/**
 * `true` where a `V` is a `never`, and `false` for all that is not known yet. In a helper the compiler leaves a
 * question about its own `T` open, and finds no `this` by an answer that is. This one it can say no to at once, as it
 * asks whether two types are the same. `Of` is what the `V` is of, by which it is asked only once that is found.
 */
type IsNever<Of, V> = IsThe<Of, V, never>
/** The same for whether a `V` is some other type, and no more and no less than that. */
type IsThe<Of, V, What> = [Of, <X>() => X extends { readonly is: V } ? 1 : 2] extends [
  unknown,
  <X>() => X extends { readonly is: What } ? 1 : 2,
]
  ? true
  : false
/**
 * What tells a table by one of its fields: a text, a number or a `null` by itself, and all else by being there. A field
 * may be a table itself, so its own `this` is said of it. What a setter takes is not known to the compiler here, and is
 * an `undefined`, as a `none: undefined` is that is written. That says that the field may be missing.
 *
 * A field that a `this` is in is asked nothing, for what a getter gives may hang on the `this` that is found by this.
 */
type Mark<Made, K extends PropertyKey, All, Of> = [K] extends [NamesWithThis<Made>]
  ? {}
  : IsNever<Made, Exclude<FieldOf<Made, K>, Plain>> extends true
    ? [FieldOf<Made, K>] extends [undefined]
      ? undefined
      : Exclude<FieldOf<Made, K>, undefined>
    : IsNever<Made, Exclude<FieldOf<Made, K>, Plain | object>> extends true
      ? [TableIn<FieldOf<Made, K>>] extends [never]
        ? K extends keyof Of
          ? {}
          : object | Exclude<Extract<FieldOf<Made, K>, Plain>, undefined>
        : K extends keyof Of
          ? { readonly [MADE]?: true } | Extract<FieldOf<Made, K>, string | number | bigint | boolean | symbol | null>
          : ThisWithin<FieldOf<Made, K>, unknown, FieldOf<All, K>, Made>
      : Exclude<PlainPart<Made, PartKnown<Made, FieldOf<Made, K>>>, undefined> | {}
/**
 * Tables by what tells one from another, which is the names of their fields, and what is plain in them. To find whether
 * there are several the compiler compares them, and what a function in one gives may hang on the `this` that this
 * finds.
 */
type AsTold<Made> = Made extends unknown ? { [K in keyof Made]: [Made[K]] extends [Plain] ? Made[K] : 0 } : never
/**
 * What `this` is for a table that has no method, beside one that has all of its fields and more. The compiler cannot
 * tell the two apart where what that has besides is a `size: count()`, and there a `this` may be either. So each field
 * that only others have is a `never` here, which leaves what the other says of it, and so is a `null` in this one that
 * another may have something in. The rest of its fields are here for a setter: to the compiler that is a field as any
 * other, and no method.
 *
 * It takes the first `this` that is said, so this stands before the other. In a helper it may not know yet whether a
 * field of its `T` is a method, and then takes the other.
 */
type ThisBeside<Made, Of, All> = [WithThis<Made>] extends [never]
  ? true extends HasMore<All, NamesHad<Made>>
    ? ThisType<
        BesideOthers<Found<Made, Of>, All> & {
          [K in Exclude<EveryKey<All>, keyof Made>]: never
        }
      >
    : unknown
  : unknown
type BesideOthers<Made, All> = {
  [K in keyof Made]-?: IsNever<Made, Exclude<Made[K], null | undefined>> extends true
    ? IsNever<Made, Exclude<FieldOf<All, K>, null | undefined>> extends true
      ? Made[K]
      : never
    : IsNever<Made, Extract<Made[K], object>> extends true
      ? Made[K]
      : never
}
/** `true` for a table that has all of these names and more. */
type HasMore<All, Names> = All extends unknown
  ? [Names, NamesHad<All>] extends [NamesHad<All>, infer Had]
    ? [Had] extends [Names]
      ? never
      : true
    : never
  : never
/**
 * A table with its fields as wide as in those beside it that are `Alike`. To the compiler a `{ done: false }` is a
 * `{ done: flag() }` as well, and beside such a one it may set its own.
 *
 * Where several kinds are asked for it is wider only as far as it stays one of them. One with a list of texts is just a
 * `'p'`, where the kind with a `'q'` has numbers there.
 */
type AsWideAs<Made, Alike, Of, Whole> = [Alike] extends [never] ? Made : InKinds<Widened<Made, Alike, Of>, Whole>
/** Each field as wide as it is, but for what the kinds that the wider table may be do not take there. */
type InKinds<Wide, Whole, Kinds = KindOf<Wide, Whole>> = {
  [K in keyof Wide]: K extends EveryKey<Kinds> ? PlainFor<Wide, Wide[K], FieldOf<Kinds, K>> : Wide[K]
}
type PlainFor<Wide, V, Asked> =
  IsNever<Wide, Exclude<V, object | Plain>> extends true
    ? V extends object
      ? [Extract<Asked, object>] extends [never]
        ? never
        : V
      : V extends Asked
        ? V
        : never
    : IsThe<Wide, V, unknown> extends true
      ? Asked
      : V
type Widened<Made, Alike, Of> = {
  [K in keyof Made]: AsWide<Made, Made[K], Extract<Alike, readonly [K, unknown, unknown]>, FieldOf<Of, K>>
}
/**
 * A field as wide as those beside it, each a `readonly [name, what is plain in it, whose]`. Where one of them may hold
 * a table or a list, a `null` may be set to all that is asked for there.
 *
 * Beside a table of `'other'` fields only what holds one thing is wider, as a `'p'`, a flag or a `null`. A row is often
 * made beside one that is declared, which has every field as it is asked for, and what a row has as a text, a table or
 * a list its own methods read as that.
 */
type AsWide<Made, V, Beside, Asked> =
  Extract<Beside, readonly [unknown, unknown, true extends IsOne<Made, V> ? unknown : 'same']> extends infer Wide
    ? [Wide] extends [readonly [unknown, Plain, unknown]]
      ? V | PlainOf<Wide>
      : true extends IsOne<Made, V>
        ? V | Exclude<Asked, undefined>
        : V
    : never
type PlainOf<Beside> = Beside extends readonly [unknown, infer V, unknown] ? V : never
/** `true` for a text or a number that is one, a flag, a `null` and an `undefined`, or either of some of those. */
type IsOne<Made, V> =
  IsNever<Made, Exclude<V, Plain>> extends true
    ? true extends (string extends V ? true : number extends V ? true : bigint extends V ? true : false)
      ? false
      : true
    : false
/**
 * The fields of those beside a table that may be what it has, in each field that both have. A list may have hundreds of
 * rows, and to compare each with each would be too much. So they are compared by a `Likeness`, which is one for all the
 * rows that are alike, and only where one of them has a field that is `Varied`. Where two need the same fields they
 * are the `'same'`.
 *
 * What only one of the two has does not matter where one kind is asked for. Where several are, one that lacks what this
 * table surely has, and a kind names, tells nothing of it: that field may be what only this kind takes.
 */
type AlikeIn<Made, Near, Whole> =
  IsThe<Made, Varied<Near>, true> extends true ? AlikeTo<LikenessOf<Made>, LikenessesOf<Near>, EveryKey<Whole>> : never
/** What is plain in the fields of those among the `Ones` that are like this one. */
type AlikeTo<One, Ones, Named> =
  One extends Likeness<unknown, infer Needed, infer Fields, unknown> ? WiderThan<Needed, Fields, Ones, Named> : never
type WiderThan<Needed, Fields, One, Named> =
  One extends Likeness<infer Others, infer OthersNeeded, infer Other, infer Takes>
    ? [Extract<Exclude<Needed, Others>, Named>, Extract<Fields, readonly [Others, unknown]>] extends [never, Takes]
      ? OfTable<
          Other,
          OthersNeeded,
          [Needed] extends [OthersNeeded] ? ([OthersNeeded] extends [Needed] ? 'same' : 'other') : 'other'
        >
      : never
    : never
/**
 * The fields of one such table. What it may be without is an `undefined` to the compiler. That says nothing of a table
 * which has the field, so it is left out.
 */
type OfTable<Fields, Needed, Whose> = Fields extends readonly [infer K, infer V]
  ? readonly [K, K extends Needed ? V : Exclude<V, undefined>, Whose]
  : never
/**
 * The fields of a table but for its methods, each a pair of its name and of what is plain in it. Those that are
 * `needed` are surely there.
 */
interface Likeness<Names, Needed, Fields, Takes> {
  readonly names: Names
  readonly needed: Needed
  readonly fields: Fields
  readonly takes: Takes
}
type LikenessOf<
  T,
  Names extends PropertyKey = Exclude<NamesHad<T>, WithThis<T>>,
  Fields = FieldsPlain<T, Names>,
> = Likeness<
  Names,
  Exclude<Names, LackedBy<T, Names>>,
  Fields,
  IsKnown<T, FieldOf<T, Names>> extends true ? Fields : TakenIn<T, Names>
>
type FieldsPlain<T, Names extends PropertyKey> = { [K in Names]: readonly [K, PlainIn<T, FieldOf<T, K>>] }[Names]
/**
 * What another that is alike may have in each field: what this one has, or anything where that may be a `T` of a
 * helper.
 */
type TakenIn<T, Names extends PropertyKey> = {
  [K in Names]: readonly [K, IsKnown<T, FieldOf<T, K>> extends true ? PlainIn<T, FieldOf<T, K>> : unknown]
}[Names]
type LikenessesOf<Near> = Near extends unknown
  ? IsThe<Near, Varied<Near>, true> extends true
    ? LikenessOf<Near>
    : never
  : never
/**
 * What is plain in a field of a `T`, with an `object` for all else that it may hold. One that holds an `unknown` is
 * that, and what stands in another table fits it, whatever that is.
 */
type PlainIn<T, V> =
  IsNever<T, Exclude<V, Plain>> extends true
    ? V
    : IsNever<T, Exclude<0, V>> extends true
      ? NoneAny<[V]>[0]
      : IsNever<T, Exclude<V, object | Plain>> extends true
        ? Extract<V, Plain> | object
        : object
/** `true` where a table has a field in which what is plain may be either of two things, as a flag or a `null`. */
type Varied<Near> = Near extends unknown ? VariedIn<Near, Exclude<keyof Near, WithThis<Near>>> : never
type VariedIn<Near, Names extends keyof Near> = {
  [K in Names]-?: Either<PlainIn<Near, Near[K]>>
}[Names]
type JustNames<Made> = { [K in keyof Made]: 0 }
/**
 * The names of the fields that may have a `this`: the methods, those that a getter gives, and any that is found as it
 * runs, as by a `[key]: 1`. One that may be missing has none, as it is the field of another table.
 */
type WithThis<Made> = Made extends unknown ? OwnThis<Made>[keyof Made] : never
/** Each field by its name where it is one of those. */
type OwnThis<Made> = {
  [K in keyof Made]-?: {} extends Record<K, 1>
    ? K
    : {} extends Pick<Made, K>
      ? never
      : K extends Getters<Made>
        ? K
        : IsNever<Made, Exclude<Made[K], (...given: never) => void>> extends true
          ? K
          : never
}
/**
 * The names of the fields that a getter gives, for all that the compiler can tell: those that can only be read, in a
 * table that has others as well. A table that has no others is one that is written `as const`.
 */
type Getters<Made, Names = OnlyRead<Made>> = [Exclude<NamesOf<Made>, Names | LackedBy<Made, NamesOf<Made>>>] extends [
  never,
]
  ? never
  : Names
/**
 * The names of the fields that can only be read. One that may be missing is none of them: what a getter gives in one of
 * two tables is a field that can only be read, and may be missing, in the other.
 */
type OnlyRead<T, Names = JustNames<T>> = {
  [K in keyof Names]: Same<Pick<Names, K>, { readonly [P in K]: 0 }> extends true ? K : never
}[keyof Names]
type FieldOf<Made, K> = Made extends unknown ? Made[K & keyof Made] : never
/**
 * The fields that are asked for and that a table is without, for a method to ask whether they are there. The table may
 * be another kind but for some field that it has not. What that kind has in the rest of them stands beside, and then
 * the field can only be read.
 */
type LeftOut<Of, Made, Whole, Others = KindBy<FieldsOf<Made, 'some'>, Whole, 'part'>> = {
  readonly [K in keyof Of as K extends keyof Made ? never : K]: Of[K] | FieldOf<Others, K>
} & {
  [
    K in keyof Of as K extends keyof Made
      ? never
      : IsNever<Of, Exclude<FieldOf<Others, K>, Of[K]>> extends true
        ? K
        : never
  ]: Of[K]
}
/**
 * What `this` is in each table within, of the fields that are asked for. For a table that is a field of another the
 * compiler takes the `this` of the outer one where something is asked of the field and nothing is said of its `this`.
 * A `Record<string, T>` asks something of whatever is made, and so does one by any other key than a name.
 *
 * A field that is asked for may be missing here, as a kind may have it by a spread. A table that is made may not: in a
 * program that is compiled without `exactOptionalPropertyTypes` it would be an `undefined` too, and beside that the
 * compiler tells no table from another.
 */
type ThisInside<Made, Of, All, Whole, Had extends keyof Of = keyof Of & NamesHad<Made>> = [
  Exclude<keyof Of, NamesOf<Of>> extends never ? never : Made,
] extends [never]
  ? (
      | ThisInHad<Made, Of, All, Whole, Had, 'made'>
      | (IsThe<Of, IsPlainIn<Of, Whole>, true> extends true ? ThisInHad<Made, Of, All, Whole, Had, 'plain'> : never)
    ) & {
      readonly [K in Exclude<keyof Of, Had | EveryKey<All>>]?: ThisWithin<
        Made[K & keyof Made],
        Of[K],
        FieldOf<All, K>,
        Of
      >
    }
  : {
      readonly [K in keyof Made]: IsNever<Of, Exclude<Made[K], object | Plain>> extends true
        ? ThisWithin<Made[K], InField<Of, Of[K & keyof Of], Made[K]>, FieldOf<All, K>, Of>
        : unknown
    } & AsItIsAsked<Of, unknown>
/**
 * The same for the fields that a table has, said in either of two ways where one kind has a table or a list in a field
 * and this one has none. As `'made'` that field has the `this` of the other kind, for a method that stands there. As
 * `'plain'` it is the `null` or the text that it is, and nothing besides: only by such a field does the compiler tell
 * by an `at: null` that a table is of this kind.
 */
type ThisInHad<Made, Of, All, Whole, Had extends keyof Of, Way extends 'made' | 'plain'> = {
  readonly [K in keyof Made as Extract<K, Had>]: true extends IsPlainBeside<Made, Made[K], FieldOf<All, K>>
    ? Extract<Of[K & Had], Plain>
    : ThisByT<Made, Made[K], Of[K & Had] | FieldOf<Whole, K>> extends infer Told
      ? [Told] extends [false]
        ? | OfMade<
              Of,
              Of[K & Had] | FieldOf<Whole, K>,
              Made[K],
              All,
              | ThisWithin<
                  Made[K],
                  InField<Of, Of[K & Had], Made[K]>,
                  FieldOf<All, K>,
                  Of,
                  FieldOf<All, K>,
                  InField<Of, Of[K & Had] | FieldOf<Whole, K>, Made[K]>
                >
              | ThisOfOthers<Of, Of[K & Had], FieldOf<Whole, K>, FieldOf<All, K>, Way>
            >
          | CallOfOthers<Whole, FieldOf<Whole, K>>
        : Told
      : never
}
/**
 * Of what a field may be by each of the kinds, where several tables are made and a table is made in this field: only
 * the kinds that this one is of. The others say that it is not made, and TypeScript 5.7 would still find their `this`.
 * Where one table is made they stay, for the function that makes another may not be read yet. So they do where a `T`
 * of a helper may be there.
 */
type OfMade<Of, Asked, V, All, Each> = [TableIn<V>] extends [never]
  ? Each
  : [true, true, true] extends [Either<AsTold<All>>, IsKnown<Of, Asked>, IsNever<Of, Exclude<V, Plain | object>>]
    ? Exclude<Each, { readonly [MADE]: false }> extends infer Left
      ? [Left] extends [never]
        ? Each
        : Left
      : never
    : Each
/**
 * What is said of a field where a `T` of a helper may stand in what is made or asked for, and `false` where the rest
 * of `ThisInHad` is to say it. A question about a `T` stays open, and by an answer that is still open the compiler
 * finds no `this` in any of the tables. So a field that is a `T` is let be anything, and a `this` in it is what it is.
 */
type ThisByT<In, V, Asked> =
  IsKnown<In, V | Asked> extends true
    ? false
    : IsKnown<In, V> extends true
      ? IsNever<In, Exclude<V, Plain>> extends true
        ? unknown
        : false
      : IsKnown<In, Asked> extends true
        ? false
        : IsKnown<In, PartKnown<In, V>> extends true
          ? IsNever<In, Exclude<PartKnown<In, V>, Plain>> extends true
            ? ThisType<V> | {} | null | undefined
            : false
          : ThisType<V> | {} | null | undefined
/** `true` where what is known may be a table, a list or a function. */
type HasTable<In, Kept> =
  IsKnown<In, Kept> extends true ? (IsNever<In, Exclude<Kept, Plain>> extends true ? false : true) : false
/** What is plain in what is known. */
type PlainPart<In, Kept> = IsKnown<In, Kept> extends true ? Extract<Kept, Plain> : never
/** `true` for a field with nothing but what is plain, where another table may have something else in it. */
type IsPlainBeside<Made, V, Others> = true extends
  | IsNever<Made, Extract<Exclude<Others, Plain>, object>>
  | IsNever<Made, V>
  ? false
  : IsNever<Made, Exclude<V, Plain>>
/**
 * `true` for a kind that asks for nothing but what is plain in a field in which another asks for a table or a list.
 */
type IsPlainIn<Of, Whole> = {
  [K in keyof Of]-?: IsNever<Of, Exclude<Of[K], Plain>> extends true
    ? [HeldIn<FieldOf<Whole, K>>] extends [never]
      ? never
      : true
    : never
}[keyof Of]
/**
 * The functions that are asked for in the same field by any kind, by which the compiler knows what one that is written
 * there takes. That may stand in a table that nothing is known of yet. Nothing that is written is one of these, by the
 * name that no table has, so none is told by it.
 */
type CallOfOthers<In, Asked> = CallIn<In, PartKnown<In, Asked>> & { readonly [MADE]: false }
type CallIn<In, Kept> = IsKnown<In, Kept> extends true ? Extract<Kept, AnyCall> : never
/**
 * What `this` is in what the other kinds ask for in the same field, where nothing makes that. Of either of two
 * functions the compiler may read one before the other, and then only what the first makes is known. In the second it
 * takes the kind of that for its own, and what tells it otherwise may stand in a table within.
 */
type ThisOfOthers<Of, Own, Asked, All, Way> =
  IsNever<Of, Exclude<Asked, object | Plain>> extends true
    ? [HeldBeside<Of, Own, Asked>] extends [never]
      ? never
      : [HeldIn<Own>, Way] extends [never, 'plain']
        ? Own
        : ThisWithin<never, InField<Of, HeldBeside<Of, Own, Asked>, All>, All, Of>
    : never
/**
 * The tables and the lists that the other kinds ask for, beside what this one asks for in the same field. Where that
 * has a table or a list of them, nothing plain is said of the others' lists: no method is in a text, and by a text in
 * the place of a row the compiler tells no row from another. Where it has none, the lists are all there is to go by.
 */
type HeldBeside<Of, Own, Asked> =
  IsNever<Of, ListsOfRows<Exclude<HeldIn<Own>, Plain>>> extends true
    ? HeldIn<Asked>
    : RowsAlone<Of, ListsOfRows<HeldIn<Asked>>>
/**
 * The same without each list that has nothing in it but texts, numbers and the like, or lists of those. What is gone
 * through as a list is, as a `Set` or a `Map`, is one too.
 */
type ListsOfRows<Of, Deep extends unknown[] = []> = Of extends unknown
  ? [ListIn<Of>] extends [never]
    ? Of
    : Deep['length'] extends 3
      ? Of
      : IsNever<Of, ListsOfRows<Exclude<ItemOf<ListIn<Of>>, Plain>, [...Deep, 0]>> extends true
        ? never
        : Of
  : never
/** The same with nothing plain in the lists that are left. What may be a `T` of a helper stays as it is. */
type RowsAlone<In, Of, Deep extends unknown[] = []> = Of extends readonly unknown[]
  ? Deep['length'] extends 3
    ? Of
    : { [K in keyof Of]: IsKnown<In, Of[K]> extends true ? RowsAlone<In, Exclude<Of[K], Plain>, [...Deep, 0]> : Of[K] }
  : Of
/** What is asked for in a field, with a list for an `Iterable`. */
type InField<In, Of, Made> = IsNever<In, IterableIn<Of>> extends true ? Of : ListsIn<Of, Made>
type IterableIn<Of> = Of extends readonly unknown[] ? never : [ListIn<Of>] extends [never] ? never : Of
/**
 * What is asked for, with a list in place of each thing that one may be given for, or beside it where a table may be
 * made as well.
 */
type ListsIn<Of, Made> = Of extends unknown
  ? [IterableIn<Of>] extends [never]
    ? Of
    : IsNever<Of, TableIn<Made>> extends true
      ? ListIn<Of>
      : Of | (IsNever<Of, Extract<Made, readonly unknown[]>> extends true ? never : ListIn<Of>)
  : never
/**
 * What is asked for in a field of a `Table`, with the `this` in it, before anything is made. `Raw` is the field with a
 * `T` of a helper in it, where `V` is the part that is known.
 */
type AsItIs<In, V, Raw = V> = V | ThisWithin<never, V, never, In> | PlacesInField<In, Raw>
/** What has the compiler read the lists in a field of a `Table` by place, before anything is made. */
type PlacesInField<Table, Of> = IsThe<Table, ListIn<Of>['length'], number> extends true ? WithPlaces<ListIn<Of>> : never
/**
 * What `this` is in what stands in a field: in a table, in a list, and in either of some of those. What is asked for
 * as an `any` takes each table that is made.
 */
type ThisWithin<Made, Of, All, In, Near = All, Whole = Of> =
  IsKnown<In, Of> extends true
    ? ThisOfKnown<Made, Of, All, In, Near, Whole>
    : MayBeAll<In, Of> extends true
      ? [TableIn<Made>] extends [never]
        ? unknown
        : ThisOfMade<TableIn<Made>, unknown, TableIn<All>>
      : ThisOfKnown<Made, Of, All, In, Near, Whole>
type ThisOfKnown<Made, Of, All, In, Near, Whole> =
  | OwnIn<In, Made>
  | ThisOfEach<TableIn<Made>, TableIn<Of>, TableIn<All>, In, TableIn<Near>, TableIn<Whole>>
  | ThisOfOther<Made, Of, All, In>
/** A `T` of a helper in what is made, which is no table that a method is in. */
type OwnIn<In, Made> = IsKnown<In, Made> extends true ? never : Made
/**
 * What is asked for where no list is made. Beside a table that is made it has the name that no table has, by which the
 * compiler does not take it for one.
 */
type NoneMade<Of, All> = [TableIn<All>] extends [never] ? Of : Of & { readonly [MADE]: false }
/**
 * A list that is asked for where none is made. Each row has the name that no table has, and may have each name that the
 * rows in `All` have. By those the compiler does not take it for a row that is made in a list beside it.
 *
 * The name that no table has comes first. The compiler asks for the names in the order in which one of the rows has
 * them, and by any other before it the very row that is made may be left out.
 *
 * It is said beside the list, and not of each kind of row: there may be hundreds, and a list of such lists would be too
 * much. In a list of texts or numbers each may have that name, as the compiler goes by none that one of all lacks.
 */
type RowsNotMade<In, Of extends readonly unknown[], All> =
  IsNever<In, Extract<Exclude<Of[number], Plain>, object>> extends true
    ? IsNever<In, TableIn<ItemOf<All>>> extends true
      ? Of
      : { [K in keyof Of]: PlainMarked<Of[K]> }
    : RowsMarked<Of, All> & Of
/** What is said of each item of a list that nobody made. An item may be a list too, and then it is said of its rows. */
type RowsMarked<Of, All> = {
  readonly [K in keyof Of as Extract<K, number | `${number}`>]: { readonly [MADE]: false } & {
    readonly [Name in EveryKey<TableIn<ItemOf<All>>>]?: unknown
  } & ([ListIn<Of[K]>] extends [never] ? unknown : RowsMarked<ListIn<Of[K]>, ListIn<ItemOf<All>>>)
}
/** A text, a number or a flag that may have the name that no table has. Each that is written is still one. */
type PlainMarked<Of> = Of extends string | number | boolean | bigint ? Of & { readonly [MADE]?: false } : Of
/** `true` where an item of a list may be a table, and may be a list. */
type TableOrList<Of, Item> =
  IsNever<Of, Exclude<Item, object>> extends true
    ? [TableIn<Item>] extends [never]
      ? false
      : [ListIn<Item>] extends [never]
        ? false
        : true
    : false
/**
 * The same for what is no table. Where no list is made it is the one that is asked for, in which a method finds its
 * own table. It does not where an item may be a table or a list of them, so what `this` is there is said as well.
 */
type ThisOfOther<Made, Of, All, In, Whole = Of> = Of extends readonly unknown[]
  ? [ListIn<Made>] extends [never]
    ? true extends TableOrList<Of, Of[number]>
      ? Of & ThisOfAnyItem<Made, Of, All>
      : NoneMade<RowsNotMade<In, Of, All>, All>
    : NoneMade<
        number extends Of['length'] ? ThisOfItems<Made, Of, All, Whole> : ThisOfAnyItem<Made, Of, All, Whole>,
        All
      >
  : [Extract<Exclude<Of, Plain>, object>] extends [never]
    ? [IsNever<In, Exclude<Made, object> | Extract<Made, Plain>>, IsNever<In, Made>] extends [true, false]
      ? never
      : IsKnown<In, All> extends true
        ? [TableIn<All>] extends [never]
          ? Of
          : never
        : Of
    : never
/**
 * What has the compiler read each item of a list by its place, beside the list that is asked for: it finds a list by
 * places wherever that may be the empty one. So a method in an item finds that very item, and no other needs telling
 * from it. It is said of a list of tables, or of lists. In any other there is no method.
 */
type ByPlace<Of extends readonly unknown[]> =
  IsNever<Of, Extract<Of[number], object>> extends true ? never : Of extends unknown[] ? [] : readonly []
/**
 * The lists in what is asked for. An `Iterable` is read as one, for a list may be what is given. An `any` is none, as
 * there would be no end to the lists in it.
 */
type ListIn<T> = T extends object
  ? unknown extends T
    ? never
    : T extends readonly unknown[]
      ? T
      : T extends Iterable<infer Item> | ArrayLike<infer Item>
        ? readonly Item[]
        : never
  : never
type ItemOf<Of> = Of extends readonly unknown[] ? Of[number] : never
/**
 * The same for a list. One that was found by places is said by them. After those stands any item that is asked for: a
 * function that takes the data is read after the rest, and may make more of them.
 *
 * In a list that has no places, as that of a `map`, or none after some first items, a method may be in any item. Such a
 * list is written out as fields, for it may hold itself, as a pair may by `ThisOfAnyItem`. The compiler leaves a field
 * until it is asked for, and an item it would find at once, and never end. One with items after such a rest it takes
 * from a list alone. In a list of the very type that is asked for, one of those in `Whole`, there is no method at all.
 *
 * Where what is asked for has places, an item is told from the others by its own, and is what is written there. In any
 * other list it may set what those `Near` it may be. They are given beside the list: the compiler takes each item that
 * stands after a spread for a list of its own.
 */
type ThisOfItems<Made, Of, All, Whole> = Made extends readonly unknown[]
  ? Made extends Extract<Whole, Made>
    ? Of
    : number extends Made['length']
      ? Made extends readonly [...unknown[], unknown]
        ? ThisOfEachItem<Made, Of, All, ItemOf<All>, ItemsOf<Of, Whole>>
        : {
            readonly [K in keyof Made & (number | `${number}`)]: ThisWithin<
              Made[K],
              ItemOf<Of>,
              FieldOf<All, K>,
              Of,
              ItemOf<All>,
              ItemsOf<Of, Whole>
            >
          }
      : readonly [...ThisOfEachItem<Made, Of, All, ItemOf<All>, ItemsOf<Of, Whole>>, ...AllThere<ItemOf<Of>>[]]
  : ThisOfAnyItem<Made, Of, All>
/**
 * An item that is asked for and not made, with every field there. It stands after the places, and by a field that may
 * be missing the compiler would take it for an item that is written without that.
 */
type AllThere<Of> = Of extends AnyCall | AnyClass | Plain
  ? Of
  : Of extends readonly unknown[]
    ? RowsNotMade<Of, Of, never>
    : { [K in keyof Of]-?: Exclude<Of[K], undefined> } & { readonly [MADE]: false }
/** What `this` is in each item that has a place, by what is asked for in that place or in any. */
type ThisOfEachItem<Made extends readonly unknown[], Of, All, Near, Whole> = {
  [K in keyof Made]: true extends HasPlaces<Of>
    ? ThisWithin<Made[K], PlaceOf<Of, K>, number extends Made['length'] ? Near : FieldOf<All, K>, Of, Made[K]>
    : ThisWithin<Made[K], ItemOf<Of>, FieldOf<All, K>, Of, Near, Whole>
}
/** The same where a pair is what is asked for: each item by what is asked for in that place. */
type ThisOfAnyItem<Made, Of, All, Whole = Of> = {
  readonly [K in keyof Of as Extract<K, number | `${number}`>]: ThisWithin<
    Made[K & keyof Made],
    Of[K],
    FieldOf<All, K>,
    Of,
    FieldOf<All, K>,
    IsNever<Of, Exclude<Whole, object | Plain>> extends true ? FieldOf<Whole, K> : Of[K]
  >
}
/** The items of all the lists that are asked for, by which the kinds in one are told from those in another. */
type ItemsOf<Of, Whole> = IsNever<Of, Exclude<Whole, object | Plain>> extends true ? ItemOf<Whole> : ItemOf<Of>
/**
 * The tables in a type. A text with a brand is an object to the compiler too, and would be gone through by each name
 * that a text has.
 */
type TableIn<T> = T extends object ? (T extends readonly unknown[] | Plain ? never : T) : never
/**
 * The keys in `Every` that a table does not surely have. Each of two tables that one function makes is to the compiler
 * one with the fields of the other as well, which may be missing.
 */
type LackedBy<Made, Every> = Made extends unknown
  ? Exclude<Every, { [K in keyof Made]-?: {} extends Pick<Made, K> ? never : K }[NamesOf<Made>]>
  : never
/**
 * `true` where one of the things made is not what is asked for. The compiler answers at once by an `infer`, as in
 * `TakenEach`, and in a helper that is all it can tell. What a method gives may be what it is finding, and what is made
 * is an `unknown` until then.
 *
 * What asks for nothing is put beside the `Of`, and not taken out of what is made: a helper that parses gives here what
 * a view asks for in a `NoInfer`, and out of that the compiler takes nothing.
 */
type Misfit<Raw, Of> = [(of: Of | false | null | undefined) => void] extends [infer _ extends (of: Raw) => void]
  ? never
  : [unknown] extends [Raw]
    ? never
    : true

/** A view the net names: what it is given and the rows it has are the net's to say. */
type NetFollow<
  R,
  H extends string,
  E extends AnyEvent,
  I extends AnyEvent,
  From,
  Many,
  V,
  Name extends string,
  A,
  N,
> = {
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
}

/** Why a follow is refused that is either of two, where the `args` of one makes what the view of the other takes. */
type OthersArgs = 'the args of a follow makes what its own view takes'
/**
 * Asks whether the `args` of a follow makes what its own view takes. Of either of two, as in
 * `yes ? { view: 'one', … } : { view: 'two', … }`, the compiler finds a view that is either, and holds each `args` to
 * what one of the two takes.
 *
 * It is asked of the function. The compiler finds nothing by an `infer` in what one makes, where a method with a `this`
 * in it has not been read yet. Nor is it asked of a follow that is not either of two: a getter would be read for it
 * that hangs on what is being found.
 */
type ItsOwn<O, V> = true extends Either<O> ? (true extends Crossed<O, V> ? Refused<OthersArgs> : unknown) : unknown
type Crossed<O, V> = O extends {
  readonly feature: infer F extends keyof V
  readonly view: infer W
  readonly args: unknown
}
  ? [W] extends [infer Q extends keyof V[F]]
    ? Misfit<Makes<O['args']>[0], BesideMethod<Read<ArgsOf<V[F][Q]>>, Makes<O['args']>[0]>>
    : never
  : never
/**
 * What the `args` of a follow of either of two views is asked to make, an `Of`. An `'a'` beside a method that uses
 * `this` the compiler reads as any text there, whatever it is asked to keep, so any text will do beside a method.
 */
type BesideMethod<Of, Made> = [Made extends object ? Extract<Made[keyof Made], AnyArgs> : never] extends [never]
  ? Of
  : ReadAs<Of, Made>

/**
 * A follow of any of the views in `V`, or of those that have an `F` and a `W` for names. It is all that is asked for
 * until the compiler has found the view: it picks by the names that are written the one follow that has them, and reads
 * an `args` by what that view takes. One that takes nothing it reads only then, with all else in the follow, and an
 * `'a'` in what it makes would be any text by then.
 *
 * It stands by itself. With anything beside it the compiler would work each of the views out again for each follow. A
 * view is not found by what an `args` makes: for that a getter in it would be read before its `this` is known.
 *
 * An `args` with a getter and no method is read by this alone. So the lists in what a view takes are `WithPlaces`.
 */
type AnyView<V, Given extends unknown[], F extends keyof V = keyof V, W = unknown> = {
  [Feature in F]: {
    [View in keyof V[Feature] & W]: {
      readonly feature: Feature
      readonly view: View
      readonly args?: (
        this: undefined,
        ...given: Given
      ) => NoInfer<
        Asked<ArgsOf<V[Feature][View]> | Read<ArgsOf<V[Feature][View]>> | WithPlaces<ArgsOf<V[Feature][View]>>>
      >
    }
  }[keyof V[Feature] & W]
}[F]
/**
 * What `HoldsList` says of what is in a table or a list, and nothing where that may be a `T` of a helper: the whole
 * would be left open by it.
 */
type HoldsListIn<In, V, Deep extends unknown[]> = IsKnown<In, V> extends true ? HoldsList<V, [...Deep, 0]> : never
/**
 * `true` for a list, and for a pair or a table that has one in it. It is looked for eight steps down, as a table may
 * hold itself.
 */
type HoldsList<Of, Deep extends unknown[] = []> = Of extends object
  ? number extends ListIn<Of>['length']
    ? true
    : Deep['length'] extends 8
      ? never
      : Of extends readonly unknown[]
        ? HoldsListIn<Of, Of[number], Deep>
        : { [K in keyof Of]-?: HoldsListIn<Of, Of[K], Deep> }[keyof Of]
  : never
/** What is said beside all that is asked for, to have each list in it read `ByPlace`. */
type WithPlaces<Of> = Of extends readonly unknown[]
  ? ByPlace<Of> | (true extends HoldsListIn<Of, Of[number], []> ? WithPlaces<Of[number]>[] : never)
  : Of extends object
    ? [ListIn<Of>] extends [never]
      ? true extends HoldsList<Of>
        ? { [K in keyof Of]: WithPlaces<Of[K]> }
        : never
      : WithPlaces<ListIn<Of>>
    : never
/**
 * The two names of a follow, by which its view is found. They stand apart, for the compiler tells the views from each
 * other by a field only where none of them has a type there that is still to be found.
 */
type ItsNames<F, W, Own> = [F] extends [never] ? unknown : { readonly feature: F; readonly view: W & Own }

interface NetFollowBuilder<R, H extends string, E extends AnyEvent, I extends AnyEvent, V extends Net['views']> {
  <
    F extends keyof V & string = never,
    W extends keyof V[F] & string = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = NoArgsYet,
    N extends Next<R, H> | void = Next<R, H> | void,
    O extends WithArgs = NoneWritten,
  >(
    /**
     * Of a follow that is either of two, each `args` is read by its own view here too. The two names stand beside the
     * `args` since TypeScript 5.7 finds no `this` for a method in each of two follows without them. With any text for
     * the feature the compiler would say of a misspelt view that it is no `never`, and not which views there are.
     */
    follow: ([F] extends [never]
      ? AnyView<V, ArgsGiven<DataAt<R, H>, From, Many>>
      : { readonly feature: keyof V; readonly view: string } & AskingArgs<
          V[F][W],
          NetArgs<A, O, V[F][W], ArgsGiven<DataAt<R, H>, From, Many>>
        > &
          (true extends Either<W> ? AnyView<V, ArgsGiven<DataAt<R, H>, From, Many>, F, W> : unknown)) &
      Asking<From, Many> &
      NetFollow<R, H, E, I, From, Many, V[F][W], Name, A, N> &
      AsFound<O> &
      ItsNames<F, W, ItsOwn<O, V>>,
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
}
/**
 * The `args` of an ask, which may be left out where the ask takes nothing. It stands apart from the `done`: from one
 * type that hangs on the two the compiler would read the `args` for the parameter of a `done`, before it has it.
 */
type AskingArgs<Q, Args> = TakesNothing<ArgsOf<Q>> extends true ? { readonly args?: Args } : { readonly args: Args }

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
  // With an `args`. It comes first, since the compiler settles what a function that takes nothing gives by the first
  // form. By one with no `args` a `() => false` would give any flag
  <
    In = undefined,
    Out = unknown,
    P = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
    Fitting extends WithFit<In> = Again<O>,
    Done extends Next<R, H> | void = Next<R, H> | void,
    Reported extends Next<R, H> | void = Next<R, H> | void,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    D = unknown,
    Taker = unknown,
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
        ArgsAsFound<A, Fitting, ArgsGiven<DataAt<R, H>, From, Many>, Taker>,
        Done,
        Reported,
        Giving<In, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
        Ended<Gives, W, Says, MadeBy<A, null | undefined | false>, WorkGiven<P, NetOf<R>, Lent<R, H>>, D>
      > & {
        // It has to be there. Said in full here it would be a second function, as `Selecting` says
        readonly args: {}
      } & Pace<Many> &
      AsWritten<W, D, In, Fitting, null | undefined | false, Either<Fitting>> &
      AsFound<O> & { readonly work: AsFound<Taker> },
  ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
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
        unknown,
        Done,
        Reported,
        Giving<undefined, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
        Ended<Gives, W, Says, [undefined], WorkGiven<P, NetOf<R>, Lent<R, H>>>
      > & {
        readonly args?: undefined
      } & Pace<Many> &
      AsWritten<W>,
  ): Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
  // The same where an `args` stands beside what is asked of it for work with several signatures alone, as in a run. By
  // the first form either of two functions is refused where one of them is generic itself
  <
    In = undefined,
    Out = unknown,
    P = never,
    K extends keyof DataAt<R, H> & string = never,
    Many extends KeysField<DataAt<R, H>> | undefined = undefined,
    const From extends Nameable<DataAt<R, H>, K, Many> | undefined = Unwritten<K, Many>,
    Name extends string = string,
    A = NoArgsYet,
    O extends WithFit<In> = NoneWritten,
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
        ArgsForSeveral<A, O, W, ArgsGiven<DataAt<R, H>, From, Many>>,
        Done,
        Reported,
        Giving<In, OrSaid<Gives, W, Says>, P, NetOf<R>, Lent<R, H>>,
        Ended<Gives, W, Says, MadeBy<A, null | undefined | false>, WorkGiven<P, NetOf<R>, Lent<R, H>>, D>
      > & {
        // It has to be there. Said in full here it would be a second function, as `Selecting` says
        readonly args: {}
      } & Pace<Many> &
      AsWritten<W, D, In, O, never, Either<O>> &
      AsFound<O>,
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
        unknown,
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
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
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
        ArgsAsFound<A, O, ArgsGiven<DataAt<R, H>, From, Many>>,
        Done,
        Reported,
        Unsettled | Work<Fed<Fields, In>, Unread<Out>, P, NetOf<R>, Lent<R, H>>,
        Outcome<Out>,
        Fields
      > &
      Pace<Many> &
      Naming<Fields> &
      AsFound<O> & {
        readonly args?: TakingEach<W, O, null | undefined | false, O['args'], Either<O>>
      } & HeldTo<W, D, Fed<Fields, In>, Out, WorkGiven<P, NetOf<R>, Lent<R, H>>>,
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
      A = NoArgsYet,
      O extends WithArgs = NoneWritten,
      Done extends Next<R, H> | void = Next<R, H> | void,
      Reported extends Next<R, H> | void = Next<R, H> | void,
    >(
      to: T,
      name: string,
      load: Asking<From, Many> &
        AskingLoad<R, H, E, I, From, Many, AnyAsk, Name, A, Done, Reported> &
        AskingArgs<
          AnyAsk,
          ArgsAsFound<A, O, ArgsGiven<DataAt<R, H>, From, Many>> &
            ((this: undefined, ...given: ArgsGiven<DataAt<R, H>, From, Many>) => Asked<unknown>)
        > &
        Pace<Many> &
        AsFound<O>,
    ) => Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>
  : <
      K extends NameIn<N>,
      Q extends keyof AsksTo<N, K, P> & string,
      Fields extends keyof DataAt<R, H> & string = never,
      Many extends KeysField<DataAt<R, H>> | undefined = undefined,
      const From extends Nameable<DataAt<R, H>, Fields, Many> | undefined = Unwritten<Fields, Many>,
      Name extends string = string,
      A = NoArgsYet,
      Done extends Next<R, H> | void = Next<R, H> | void,
      Reported extends Next<R, H> | void = Next<R, H> | void,
      P extends keyof PeersOf<N> & string = never,
      O extends WithArgs = NoneWritten,
    >(
      /**
       * A `P` is found where a peer of the net is given, and else there is none. Of a load whose types are written out
       * the `K`, which is the first of them, is the peer.
       */
      to: [P] extends [never]
        ? Single<K> | { readonly peer: Single<K & keyof PeersOf<N>> }
        : { readonly peer: Single<P> },
      name: Q,
      load: AskingArgs<AsksTo<N, K, P>[Q], NetArgs<A, O, AsksTo<N, K, P>[Q], ArgsGiven<DataAt<R, H>, From, Many>>> &
        Asking<From, Many> &
        AskingLoad<R, H, E, I, From, Many, AsksTo<N, K, P>[Q], Name, A, Done, Reported> &
        Pace<Many> &
        AsFound<O>,
    ) => Built<[Many] extends [string] ? 'load each' : 'load single'> & WrittenAs<Name>

/** What may be asked of a `K` that the net names, or of a `P` where one is written as a peer. */
type AsksTo<N extends Net, K, P> = [P] extends [never] ? AsksNamed<N, K> : AsksOfPeer<N, P & keyof PeersOf<N>>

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
type CallArgs<R, H extends string, Kind, In, Args> = (
  this: undefined,
  ...given: CallGiven<R, H, Kind, In>
) => Settled<Args>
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
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
    Fitting extends WithFit<Args> = Again<O>,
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
      readonly args: Making<Args, W, A, NoneForOne<A, W>, CallGiven<R, H, Kind, In>>
    } & AsWritten<W, D, Args, Fitting> &
      AsFound<O> &
      OfOne<W>,
  ): Called<Kind, In>
  <
    In = Nothing,
    Args = unknown,
    Out = unknown,
    P = never,
    Says = Out,
    Gives = NowOrLater<Says>,
    W = unknown,
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
    Fitting extends WithFit<Args> = Again<O>,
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
      readonly args: Making<
        Args,
        W,
        A,
        ArgsForSeveral<A, Fitting, W, CallGiven<R, H, Kind, In>>,
        CallGiven<R, H, Kind, In>
      >
    } & AsWritten<W, D, Args, Fitting> &
      AsFound<O>,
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
    A = NoArgsYet,
    O extends WithArgs = NoneWritten,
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
      // Found as a whole, as in a load. Beside what may pass until it is found, the compiler would look at each of
      // several things by itself, and find of a `void | Promise<User>` the `void` alone, which anything passes for.
      // Of either of two tables it finds what one makes, so what each makes is let in and the work asked of each
      readonly args?: AsFound<A> &
        Finding<Args, CallGiven<R, H, Kind, In>> &
        Retried<A, Args, CallGiven<R, H, Kind, In>, Settled<Args | Makes<O['args']>[0]>, Fields>
    } & Naming<Fields> &
      AsFound<O> & { readonly args?: TakingEach<W, O, never, O['args'], true> } & HeldTo<
        W,
        D,
        Fed<Fields, Args, CallHanded<In>>,
        Out,
        WorkGiven<P, NetOf<R>, Lent<R, H>>
      >,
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
