// What an ask or a view is given where its arguments are left out, the same for every form that asks. One that takes
// nothing declares no `args`, and is asked with them left out: its answer is handed `{}`, typed `{}`, so it reads no
// field. They may be left out as well where `{}` is a value of them, as of an object whose every field may be left
// out, and are written everywhere else, a union with `undefined` included. Arguments of `undefined` or `void` alone
// are refused wherever they are declared, and the refusal names the fix. Each refusal is under the
// `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import {
  state,
  defineNet,
  type ArgsDeclared,
  type ArgsOf,
  type AnyState,
  type Asks,
  type AsksOf,
  type DeclaredArgs,
  type Each,
  type EventsOf,
  type Net,
  type NoArgs,
  type Refused,
  type Shape,
  type ShapeOf,
  type Started,
  type State,
} from '../door/index.ts'
import { system, type AnyEvent, type Matches, type Options } from '../package/index.ts'
import type { ChildAddress, Handle, System } from '../runtime/index.ts'

type Same<X, Y> = (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false
type Check<T extends true> = T

type Svc = {
  BARE: { answer: string }
  PING: { args: {}; answer: string }
  PAGE: { args: { page?: number }; answer: string }
  PAGE_OF: { args: { of: { page?: number } }; answer: string }
  NONE: { args: Record<string, never>; answer: string }
  BATCH: { args: { ids: string[] }; answer: number }
  FIND: { args: { id: string } | undefined; answer: number }
  NAME: { args: string | undefined; answer: number }
  NEVER: { args: never; answer: number }
  TEXT: { args: string | void; answer: number }
}
type Nothing = {
  here: { svc: { events: never; asks: Svc } }
  peers: { remote: { events: never; asks: Svc } }
  views: {
    items: {
      bare: { rows: number }
      all: { args: {}; rows: number }
      paged: { args: { page?: number }; rows: number }
      pagedOf: { args: { of: { page?: number } }; rows: number }
      list: { args: { ids: string[] }; rows: number }
      found: { args: { id: string } | undefined; rows: number }
      marked: { args?: { id: string }; rows: number }
    }
  }
}
type Calls = {
  data: { ids: string[]; rev: number }
  calls: { bare: 'single'; ping: 'single'; find: 'single'; remote: 'single' }
}
const nothing = defineNet<Nothing>({ peers: { remote: true } }).state<{ data: { ids: string[]; rev: number } }>()
const calling = defineNet<Nothing>({ peers: { remote: true } }).state<Calls>()
const data = { ids: [], rev: 0 }
declare const sys: System
declare const svc: Handle<{}, never, Svc>
declare const kid: Started<Shape, never, Svc>
declare const kidOutside: Started<Shape, never, Svc>

// holds: door.load-asks
// holds: handler.net-checked
export const leftOut = [
  nothing({
    data,
    follows: (follow) => ({
      bare: follow({ feature: 'items', view: 'bare', updated: () => {} }),
      bareEach: follow({ feature: 'items', view: 'bare', each: 'ids', updated: () => {} }),
      all: follow({ feature: 'items', view: 'all', from: ['rev'], updated: () => {} }),
      allEach: follow({ feature: 'items', view: 'all', each: 'ids', updated: () => {} }),
      paged: follow({ feature: 'items', view: 'paged', updated: () => {} }),
    }),
    loads: (load) => ({
      bare: load('svc', 'BARE', { from: ['rev'], done: () => {} }),
      bareEach: load('svc', 'BARE', { each: 'ids', done: () => {} }),
      barePeer: load({ peer: 'remote' }, 'BARE', { done: () => {} }),
      ping: load('svc', 'PING', { from: ['rev'], done: () => {} }),
      pingEach: load('svc', 'PING', { each: 'ids', done: () => {} }),
      page: load('svc', 'PAGE', { done: () => {} }),
      none: load('svc', 'NONE', { done: () => {} }),
      peer: load({ peer: 'remote' }, 'PING', { done: () => {} }),
      asked: load({
        work: async (_input, { ask }) => {
          const bare = await ask('svc', 'BARE')
          const barePeer = await ask({ peer: 'remote' }, 'BARE')
          const bareKid = await ask(kid, 'BARE')
          const ping = await ask('svc', 'PING')
          const page = await ask({ peer: 'remote' }, 'PAGE')
          return bare.ok && barePeer.ok && bareKid.ok && ping.ok && page.ok
        },
        done: () => {},
      }),
    }),
  }),
  calling({
    data,
    calls: ({ single }) => ({
      bare: single('svc', 'BARE', { done: () => {} }),
      ping: single('svc', 'PING', { done: () => {} }),
      find: single('svc', 'FIND', { args: () => undefined, done: () => {} }),
      remote: single({ peer: 'remote' }, 'BARE', { done: () => {} }),
    }),
  }),
  // Outside a net, of a state another started
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      asked: load({
        work: async (_input, { ask }) => {
          const bare = await ask(kidOutside, 'BARE')
          return bare.ok ? bare.value : ''
        },
        done: () => {},
      }),
    }),
  }),
  sys.ask(svc, 'BARE'),
  sys.ask(svc, 'PING'),
  sys.ask(svc, 'PAGE'),
]

// What is written has something in common with the arguments that are declared, though each of these may be left out
// holds: door.load-asks
// holds: handler.net-checked
export const nothingInCommon = [
  nothing({
    data,
    follows: (follow) => ({
      paged: follow({ feature: 'items', view: 'paged', args: () => ({ page: 1 }), updated: () => {} }),
      // @ts-expect-error a view takes no `pgae`
      wrong: follow({ feature: 'items', view: 'paged', args: () => ({ pgae: 1 }), updated: () => {} }),
      within: follow({ feature: 'items', view: 'pagedOf', args: () => ({ of: { page: 1 } }), updated: () => {} }),
      // @ts-expect-error nor one further in
      wrongIn: follow({ feature: 'items', view: 'pagedOf', args: () => ({ of: { pgae: 1 } }), updated: () => {} }),
      // @ts-expect-error nor a text
      text: follow({ feature: 'items', view: 'paged', args: () => 'one', updated: () => {} }),
    }),
    loads: (load) => ({
      page: load('svc', 'PAGE', { from: ['rev'], args: ({ rev }) => ({ page: rev }), done: () => {} }),
      // @ts-expect-error nor does an ask
      wrong: load('svc', 'PAGE', { from: ['rev'], args: ({ rev }) => ({ pgae: rev }), done: () => {} }),
      within: load('svc', 'PAGE_OF', { args: () => ({ of: { page: 1 } }), done: () => {} }),
      // @ts-expect-error further in
      wrongIn: load('svc', 'PAGE_OF', { args: () => ({ of: { pgae: 1 } }), done: () => {} }),
      // @ts-expect-error of a peer too
      peer: load({ peer: 'remote' }, 'PAGE', { args: () => ({ pgae: 1 }), done: () => {} }),
      // @ts-expect-error or a text
      text: load('svc', 'PAGE', { args: () => 'one', done: () => {} }),
    }),
  }),
]

// A handler that goes through what gives it back is handed the key where the ask is one for each
declare const traced: <Then extends (...of: any[]) => unknown>(then: Then) => Then
// holds: door.load-asks
export const givenBack = [
  nothing({
    data,
    loads: (load) => ({
      find: load('svc', 'FIND', {
        each: 'ids',
        args: (id) => ({ id }),
        done: traced((_ended, { key }) => void key.length),
      }),
      ping: load('svc', 'PING', { each: 'ids', done: traced((_ended, { key }) => void key.length) }),
      wrong: load('svc', 'PING', {
        each: 'ids',
        // @ts-expect-error a key is a text
        done: traced((_ended, { key }) => key.toFixed()),
      }),
    }),
  }),
]

// An answer to an ask that declares no arguments is handed `{}`, typed `{}`, the value every asker hands it, so it
// reads no field of it: as a step, and in each phase of a two-phase answer
type Bare = { BARE: { answer: string }; PAGE: { args: { page?: number }; answer: string } }
// holds: handler.net-checked
export const answering = [
  state<{}, never, Bare>()({
    answers: {
      BARE: (args) => {
        const exactly: Check<Same<typeof args, {}>> = true
        // @ts-expect-error a field it does not have
        void args.page
        return String(exactly)
      },
      PAGE: (args) => `page ${args.page ?? 1}`,
    },
  }),
  state<{}, never, Bare>()({
    answers: (answer) => ({
      BARE: answer({
        prepare: (args) => {
          const exactly: Check<Same<typeof args, {}>> = true
          // @ts-expect-error nor in a phase
          void args.page
          return exactly
        },
        work: (input) => String(input),
        done: (outcome, { args }) => {
          const exactly: Check<Same<typeof args, {}>> = true
          return outcome.ok && exactly ? outcome.value : ''
        },
      }),
    }),
  }),
  // and its work is handed it where no prepare says otherwise
  state<{}, never, Bare>()({
    answers: (answer) => ({
      BARE: answer({
        work: (input) => {
          const exactly: Check<Same<typeof input, {}>> = true
          return String(exactly)
        },
        done: (outcome) => (outcome.ok ? outcome.value : ''),
      }),
    }),
  }),
]

// `undefined` is written where the arguments take it, a union with it included, and handed on as it was written
// holds: handler.net-checked
export const writtenUndefined = [
  nothing({
    data,
    loads: (load) => ({
      asked: load({
        work: async (_input, { ask }) => {
          const find = await ask('svc', 'FIND', undefined)
          const name = await ask({ peer: 'remote' }, 'NAME', undefined)
          const text = await ask('svc', 'TEXT', undefined)
          return find.ok && name.ok && text.ok
        },
        done: () => {},
      }),
    }),
  }),
  sys.ask(svc, 'FIND', undefined),
  sys.ask(svc, 'NAME', undefined),
  sys.ask(svc, 'TEXT', undefined),
]

// holds: door.load-asks
// holds: handler.net-checked
export const written = [
  nothing({
    data,
    follows: (follow) => ({
      // @ts-expect-error a view whose arguments have a field that must be given is not followed without them
      list: follow({ feature: 'items', view: 'list', updated: () => {} }),
    }),
  }),
  nothing({
    data,
    follows: (follow) => ({
      // @ts-expect-error nor one whose arguments may be `undefined` or something else
      found: follow({ feature: 'items', view: 'found', updated: () => {} }),
    }),
  }),
  nothing({
    data,
    follows: (follow) => ({
      // @ts-expect-error nor one that marks them with a `?`, which is no `undefined`
      marked: follow({ feature: 'items', view: 'marked', updated: () => {} }),
    }),
  }),
  nothing({
    data,
    // @ts-expect-error nor is an ask read without them
    loads: (load) => ({ batch: load('svc', 'BATCH', { done: () => {} }) }),
  }),
  nothing({
    data,
    // @ts-expect-error nor one whose arguments are an object or `undefined`
    loads: (load) => ({ find: load('svc', 'FIND', { done: () => {} }) }),
  }),
  nothing({
    data,
    // @ts-expect-error nor text or `undefined`
    loads: (load) => ({ name: load('svc', 'NAME', { done: () => {} }) }),
  }),
  nothing({
    data,
    loads: (load) => ({
      asked: load({
        work: async (_input, { ask }) => {
          // @ts-expect-error nor asked by work without them
          await ask('svc', 'BATCH')
          // @ts-expect-error where they are an object or `undefined`
          await ask('svc', 'FIND')
          // @ts-expect-error or text or `undefined`, of a peer as well
          await ask({ peer: 'remote' }, 'NAME')
          // @ts-expect-error or text or `void`
          await ask('svc', 'TEXT')
          // @ts-expect-error and what is given where nothing need be is still what the ask declares
          await ask('svc', 'PAGE', { page: 'one' })
          // @ts-expect-error `undefined` among it, where the arguments do not take it
          await ask('svc', 'PAGE', undefined)
          // @ts-expect-error nor where the ask declares none, since it is handed `{}`
          await ask('svc', 'BARE', undefined)
          return 1
        },
        done: () => {},
      }),
    }),
  }),
  calling({
    data,
    calls: ({ single }) => ({
      bare: single('svc', 'BARE', { done: () => {} }),
      ping: single('svc', 'PING', { done: () => {} }),
      // @ts-expect-error a call that asks is held to the same: an object or `undefined` is written
      find: single('svc', 'FIND', { done: () => {} }),
      // @ts-expect-error of a peer as well
      remote: single({ peer: 'remote' }, 'FIND', { done: () => {} }),
    }),
  }),
  // @ts-expect-error so is a program's ask
  sys.ask(svc, 'FIND'),
  // @ts-expect-error of text or `undefined` as well
  sys.ask(svc, 'NAME'),
  // @ts-expect-error or of text or `void`
  sys.ask(svc, 'TEXT'),
  // @ts-expect-error and `undefined` is not written where the arguments do not take it
  sys.ask(svc, 'PING', undefined),
  // @ts-expect-error nor where the ask declares none
  sys.ask(svc, 'BARE', undefined),
  // @ts-expect-error nor are arguments that can have no value left out
  sys.ask(svc, 'NEVER'),
]

// ---- Arguments of `undefined` or `void` alone are declared nowhere ----

type Undef = { VOID: { args: undefined; answer: string } }
type Unset = { UNSET: { args: void; answer: string } }
type Either = { EITHER: { args: undefined | void; answer: string } }
type Optional = { MAYBE: { args?: undefined; answer: string } }
type Kid<A extends Record<string, { args?: unknown; answer: unknown }>> = State<{}, never, A>
declare const undefKid: Kid<Undef>
declare const unsetKid: Kid<Unset>
declare const eitherKid: Kid<Either>
type Netted<A> = { here: { svc: { events: never; asks: A } }; views: {} }
type Peered<A> = { here: {}; peers: { remote: { events: never; asks: A } }; views: {} }
type Viewed<V> = { here: {}; views: { items: { count: V } } }

// holds: door.load-asks
// holds: handler.net-checked
export const refused = [
  // The asks a state answers
  // @ts-expect-error `undefined`
  state<{}, never, Undef>()({ answers: { VOID: () => '' } }),
  // @ts-expect-error `void`
  state<{}, never, Unset>()({ answers: { UNSET: () => '' } }),
  // @ts-expect-error either
  state<{}, never, Either>()({ answers: { EITHER: () => '' } }),
  // @ts-expect-error and `undefined` declared with a `?`
  state<{}, never, Optional>()({ answers: { MAYBE: () => '' } }),
  // @ts-expect-error in a net as well
  defineNet<{ here: {}; views: {} }>().state<{}, never, Unset>()({ answers: { UNSET: () => '' } }),
  // @ts-expect-error what it does as it is entered, and holds outside, changes none of it
  state<{}, never, Undef>()({
    answers: { VOID: () => '' },
    entered: () => undefined,
    holds: (hold) => ({ h: hold(() => undefined) }),
  }),
  // The asks of a state its shape says it starts, one or one for each key, however deep in its shape
  // @ts-expect-error
  state<{ starts: { kid: typeof undefKid } }>()({ starts: (start) => ({ kid: start({ state: undefKid }) }) }),
  // @ts-expect-error
  state<{ data: { ids: string[] }; initial: 'a'; states: { a: { starts: { kid: typeof unsetKid } } } }>()({
    data: { ids: [] },
    initial: 'a',
    states: { a: { starts: (start) => ({ kid: start({ state: unsetKid }) }) } },
  }),
  // @ts-expect-error
  defineNet<{ here: {}; views: {} }>().state<{ data: { ids: string[] }; starts: { kid: Each<typeof eitherKid> } }>()({
    data: { ids: [] },
    starts: (start) => ({ kid: start({ each: 'ids', state: eitherKid }) }),
  }),
  // The asks of a state of the net, of a peer of it, and its views
  // @ts-expect-error
  defineNet<Netted<Undef>>().state<{}>()({}),
  // @ts-expect-error
  defineNet<Netted<Unset>>().state<{}>()({}),
  // @ts-expect-error
  defineNet<Peered<Either>>({ peers: { remote: true } }).state<{}>()({}),
  // @ts-expect-error
  defineNet<Peered<Optional>>({ peers: { remote: true } }).state<{}>()({}),
  // @ts-expect-error
  defineNet<Viewed<{ args: undefined; rows: number }>>().state<{}>()({}),
  // @ts-expect-error
  defineNet<Viewed<{ args: void; rows: number }>>().state<{}>()({}),
  // @ts-expect-error
  defineNet<Viewed<{ args: undefined | void; rows: number }>>().state<{}>()({}),
  // A union with anything else, `never` and `any` are declared
  state<{}, never, { A: { args: string | undefined; answer: 1 }; B: { args: never; answer: 1 } }>()({}),
  state<
    {},
    never,
    { C: { args: string | void; answer: 1 }; D: { args: any; answer: 1 }; E: { args: unknown; answer: 1 } }
  >()({}),
  defineNet<Viewed<{ args: { id: string } | undefined; rows: number }>>().state<{}>()({}),
  state<{}, never, { F: { args: string; answer: 1 } }>()({
    answers: { F: () => 1 },
    entered: () => undefined,
    holds: (hold) => ({ h: hold(() => undefined) }),
  }),
]

// Where the type of what is asked was declared outside a definition, it is refused where it is asked by name
declare const undefHandle: Handle<{}, never, Undef & Unset & Either>
declare const undefStarted: Started<Shape, never, Undef>
declare const unsetOutside: Started<Shape, never, Unset>
declare const undefOutside: Started<Shape, never, Undef>
// holds: handler.net-checked
export const refusedWhereAsked = [
  // @ts-expect-error by a program
  sys.ask(undefHandle, 'VOID'),
  // @ts-expect-error written or not
  sys.ask(undefHandle, 'UNSET', undefined),
  // @ts-expect-error either
  sys.ask(undefHandle, 'EITHER'),
  defineNet<{ here: {}; views: {} }>().state<{}>()({
    loads: (load) => ({
      asked: load({
        work: async (_input, { ask }) => {
          // @ts-expect-error by work, of a state another started
          await ask(undefStarted, 'VOID')
          // @ts-expect-error written or not
          return ask(undefStarted, 'VOID', undefined)
        },
        done: () => {},
      }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      asked: load({
        work: async (_input, { ask }) => {
          // @ts-expect-error outside a net as well
          await ask(unsetOutside, 'UNSET')
          return 1
        },
        done: () => {},
      }),
    }),
  }),
]

// The name is all that is refused: asked by a name that passes, with the ask named outright, what is asked compiles
// with its arguments left out, so the refusal is what the compiler says
declare const voidName: 'VOID' & Refused<NoArgs>
// holds: handler.net-checked
export const onlyTheName = [
  sys.ask<Undef, 'VOID'>(undefHandle, voidName),
  defineNet<{ here: {}; views: {} }>().state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      x: load({ work: async (_i, { ask }) => (await ask<Undef, 'VOID'>(undefStarted, voidName)).ok, done: () => {} }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      x: load({ work: async (_i, { ask }) => (await ask<Undef, 'VOID'>(undefOutside, voidName)).ok, done: () => {} }),
    }),
  }),
]

// What an ask declares with a `?` is read as `Required` reads it, as its progress is, so it adds no `undefined`; and
// each member of an ask whose shape is a union is given what that member declares
type Marked = { OPEN: { args?: { id: string }; answer: string } }
type Either2 = { args: { id: string }; answer: 1 } | { answer: 2 }
declare const marked: Handle<{}, never, Marked>
// holds: handler.net-checked
export const read = [
  sys.ask(marked, 'OPEN', { id: 'a' }),
  // @ts-expect-error what is marked with a `?` is still written
  sys.ask(marked, 'OPEN'),
  // @ts-expect-error and is no `undefined`
  sys.ask(marked, 'OPEN', undefined),
  (): Check<Same<ArgsOf<Either2>, { id: string } | {}>> => true,
]

// So an ask marked with a `?` is answered by forwarding to one that declares the same unmarked, and one that declares
// none by forwarding to one that declares none
type Forwarded = { here: { store: { events: never; asks: { OPEN: { args: { id: string }; answer: string } } & Bare } } }
type Forwarding = Marked & { BARE: { answer: string } }
// holds: answer.forward
export const forwarded = defineNet<Forwarded & { views: {} }>().state<{ data: { n: number } }, never, Forwarding>()({
  data: { n: 0 },
  answers: {
    OPEN: (_args, { forward }) => forward('store'),
    BARE: (_args, { forward }) => forward('store'),
  },
})

// The refusal names the fix, and what it refuses: the field a definition is held to, and the type an ask's name is
type Fix = keyof ArgsDeclared<{}, Undef & Unset>
type Named<S, A, N extends Net = never> = ArgsDeclared<S, A, N> extends { readonly [W in Fix]: infer X } ? X : never
type Why = DeclaredArgs<Unset['UNSET']> extends Refused<infer W> ? W : 'none'
type Fixed = 'an ask or a view that takes nothing declares no `args`'
type Told<R> = Extract<keyof ArgsDeclared<{}, {}, never, {}, R>, string>
type ToldFix = 'a state typed to say nothing of what it is refused for: start it as `state` made it'
// holds: handler.net-checked
export const naming = [
  (): Check<Same<Fix, Fixed>> => true,
  (): Check<Same<Why, Fixed>> => true,
  (): Check<Same<Named<{}, Undef & Unset & Either & Svc>, 'VOID' | 'UNSET' | 'EITHER'>> => true,
  (): Check<
    Same<Named<{ starts: { kid: typeof undefKid; kids: Each<typeof unsetKid> } }, {}>, 'kid.VOID' | 'kids.UNSET'>
  > => true,
  (): Check<Same<Named<{}, {}, Netted<Undef & Svc>>, 'svc.VOID'>> => true,
  (): Check<Same<Named<{}, {}, Peered<Unset & Svc>>, 'remote.UNSET'>> => true,
  (): Check<Same<Named<{}, {}, Viewed<{ args: void; rows: 1 }>>, 'items.count'>> => true,
  // and it is nothing where there is nothing to refuse
  (): Check<Same<ArgsDeclared<{ starts: { kid: State<{}, never, Svc> } }, Svc, Nothing>, unknown>> => true,
  // A state typed to say nothing of what it is refused for is held to the fix of starting it as made
  (): Check<Same<Told<unknown>, ToldFix>> => true,
  (): Check<Same<Told<any>, ToldFix>> => true,
  (): Check<Same<Told<{}>, ToldFix>> => true,
  (): Check<Same<Told<object>, ToldFix>> => true,
  (): Check<Same<Told<{ readonly names?: unknown }>, ToldFix>> => true,
  (): Check<Same<Told<{ readonly names: unknown }>, ToldFix>> => true,
  (): Check<Same<Told<never>, never>> => true,
  // nor one read as `undefined`, as a made state is where an optional property takes it
  (): Check<Same<Told<undefined>, never>> => true,
]

// A contract is held to the same, as is a state's type that was declared outside a definition, each said with the fix
type Contracted = Matches<State<{}, never, Undef>, { asks: Undef }>
type ContractOnly = Matches<
  State<{}, never, { VOID: { answer: string } }>,
  { asks: { VOID: { args: void; answer: string } } }
>
// holds: door.matches
export const contracted = [
  (): Check<Same<Contracted, `state ask "VOID": ${Fixed}` | `contract ask "VOID": ${Fixed}`>> => true,
  (): Check<Same<ContractOnly, `contract ask "VOID": ${Fixed}` | 'state ask "VOID" args do not match the contract'>> =>
    true,
  (): Check<Matches<State<{}, never, { VOID: { answer: string } }>, { asks: { VOID: { answer: string } } }>> => true,
  (): Check<
    Matches<State<{}, never, { VOID: { answer: string } }>, { asks: { VOID: { args: {}; answer: string } } }>
  > => true,
]

// Each member of an ask or a view whose shape is a union is one of its own, and is refused on its own: one member of
// `undefined` refuses the whole, beside another that declares something
type Split = { SPLIT: { args: undefined; answer: 1 } | { args: { id: string }; answer: 2 } }
type Whole = { WHOLE: { args: { id: string }; answer: 1 } | { answer: 2 } }
declare const split: Handle<{}, never, Split>
declare const splitName: 'SPLIT' & Refused<NoArgs>
// holds: handler.net-checked
export const members = [
  // @ts-expect-error by a definition
  state<{}, never, Split>()({ answers: { SPLIT: () => 1 as const } }),
  // @ts-expect-error as a view of its net
  defineNet<Viewed<{ args: undefined; rows: 1 } | { args: { id: string }; rows: 2 }>>().state<{}>()({}),
  // @ts-expect-error and by name
  sys.ask(split, 'SPLIT'),
  // and the name is all that is refused, as it is of any other
  sys.ask<Split, 'SPLIT'>(split, splitName),
  (): Check<Same<Named<{}, Split>, 'SPLIT'>> => true,
  (): Check<
    Same<
      Matches<State<{}, never, Split>, { asks: Split }>,
      `state ask "SPLIT": ${Fixed}` | `contract ask "SPLIT": ${Fixed}`
    >
  > => true,
  // A union whose every member declares arguments, or none, is declared
  state<{}, never, Whole>()({ answers: { WHOLE: () => 2 as const } }),
  defineNet<Viewed<{ args: { id: string }; rows: 1 } | { rows: 2 }>>().state<{}>()({}),
  (): Check<Matches<State<{}, never, Whole>, { asks: Whole }>> => true,
]

// A definition generic over its asks or its net is held to nothing while they are not known, as it was before any of
// this was refused; what it is made into is refused wherever its asks are named once they are known
export function genericAsks<A extends Asks>() {
  return state<{}, never, A>()({})
}
export function genericNet<N extends Net>(options: never) {
  return defineNet<N>(options).state<{}>()({})
}
export function genericAsked<A extends Asks, Q extends keyof A & string>(
  of: Handle<{}, never, A>,
  name: Q,
  args: never,
) {
  return sys.ask(of, name, args)
}
const madeUndef = genericAsks<Undef>()
type Made<T> = T extends State<{}, never, infer A> ? A : never
declare const madeHandle: Handle<{}, never, Made<typeof madeUndef>>
// holds: handler.net-checked
export const generic = [
  genericAsks<Svc>(),
  genericNet<Nothing>(undefined as never),
  // @ts-expect-error made with `undefined` arguments, it is refused where it is started
  sys.start('made', madeUndef),
  // @ts-expect-error and where it is started for an owner
  sys.startFor('owner', 'madeFor', madeUndef),
  // @ts-expect-error where it is asked by name
  sys.ask(madeHandle, 'VOID'),
  // @ts-expect-error where a shape says it is started
  state<{ starts: { kid: typeof madeUndef } }>()({ starts: (start) => ({ kid: start({ state: madeUndef }) }) }),
  (): Check<Same<Matches<typeof madeUndef, { asks: Undef }>, Contracted>> => true,
  // @ts-expect-error a net made with them is refused by each concrete definition of it
  defineNet<Netted<Undef>>().state<{}>()({}),
  // @ts-expect-error and where its system is made, with its options left out
  system<Netted<Undef>>(),
  // @ts-expect-error or given, of a peer and a view as well
  system<Peered<Unset>>({}),
  // @ts-expect-error
  system<Viewed<{ args: void; rows: 1 }>>(),
  system<Nothing>(),
  system(),
  // A function generic over the net that makes its system compiles, with its options or without; made with one, it
  // refuses nothing itself, as no generic definition does
  genericSystem<Nothing>(),
  genericSystem<Netted<Undef>>(),
  // A parent a generic function made, of a child declared with them, is refused where it is started, for an owner
  // too; one of a child that declares none is not
  // @ts-expect-error
  sys.start('parent', parentOf(undefKid)),
  // @ts-expect-error
  sys.startFor('owner', 'parentFor', parentOf(undefKid)),
  sys.start('goodParent', parentOf(genericAsks<Svc>())),
  // @ts-expect-error and a child made with them is refused where a state written without what it is refused for is
  // taken, as the generic function's parameter is
  parentOf(madeUndef),
]
export function genericSystem<N extends Net>(options?: {}) {
  const made = options === undefined ? system<N>() : system<N>(options)
  const { idle } = made
  return [made, made.start('kid', state()({})), made.settled(), idle()] as const
}
export function parentOf<A extends Asks>(kid: State<{}, never, A>) {
  return state<{ starts: { kid: State<{}, never, A> } }>()({ starts: (start) => ({ kid: start({ state: kid }) }) })
}

// What a definition starts is read from what its `starts` built where its shape says nothing of it, and what each
// started state starts in turn as its shape says, however deep; a shape that starts its own kind is read once
const midUndef = parentOf(undefKid)
type MidUndef = State<{ starts: { kid: typeof undefKid } }, never, {}>
const midSvc = parentOf(genericAsks<Svc>())
type Kin = { data: { ids: string[] }; starts: { kin: Each<State<Kin, never, Svc>> } }
type KinUndef = { data: { ids: string[] }; starts: { kin: Each<State<KinUndef, never, Undef>> } }
declare const kin: State<Kin, never, Svc>
declare const kinUndef: State<KinUndef, never, Undef>
export function quietOf<A extends Asks>(kid: State<{}, never, A>) {
  return state()({ starts: (start) => ({ kid: start({ state: kid }) }) })
}
const quietUndef = quietOf(undefKid)
export function quietIn<A extends Asks>(kid: State<{}, never, A>) {
  return defineNet<{ here: {}; views: {} }>().state<{}>()({ starts: (start) => ({ kid: start({ state: kid }) }) })
}
/** The names what `state` or `defineNet` made is refused for, as it carries them. */
type Carried<T> = T extends { readonly [W in Fix]?: infer R }
  ? R extends { readonly names: infer X }
    ? X
    : never
  : never
// holds: handler.net-checked
export const deep = [
  // @ts-expect-error a definition whose shape says nothing of what it starts
  state()({ starts: (start) => ({ kid: start({ state: madeUndef }) }) }),
  // @ts-expect-error in a state below it too
  state<{ data: { n: number }; initial: 'a'; states: { a: {} } }>()({
    data: { n: 0 },
    initial: 'a',
    states: { a: { starts: (start) => ({ kid: start({ state: madeUndef }) }) } },
  }),
  state()({ starts: (start) => ({ kid: start({ state: genericAsks<Svc>() }) }) }),
  // @ts-expect-error a grandchild, where it is defined, by a shape that names what was made
  state<{ starts: { mid: typeof midUndef } }>()({ starts: (start) => ({ mid: start({ state: midUndef }) }) }),
  // @ts-expect-error or names it as written by hand
  state<{ starts: { mid: MidUndef } }>()({ starts: (start) => ({ mid: start({ state: midUndef }) }) }),
  // @ts-expect-error and where it is started
  sys.start('grand', undefined as unknown as State<{ starts: { mid: MidUndef } }, never, {}>),
  (): Check<Same<Named<{ starts: { mid: typeof midUndef } }, {}>, 'mid.kid.VOID'>> => true,
  (): Check<Same<Named<{ starts: { mid: MidUndef } }, {}>, 'mid.kid.VOID'>> => true,
  // A chain of three that declares none compiles, defined and started
  sys.start(
    'chain',
    state<{ starts: { mid: typeof midSvc } }>()({ starts: (start) => ({ mid: start({ state: midSvc }) }) }),
  ),
  sys.start('kin', kin),
  // @ts-expect-error
  sys.start('kinUndef', kinUndef),
  (): Check<Same<Named<KinUndef, Undef>, 'VOID' | 'kin.VOID'>> => true,
  // A definition generic over what it starts, whose shape says nothing of it, is held to nothing, and what it makes
  // carries what it started is refused for: made with a state whose arguments are `undefined`, it is refused where
  // it is started, naming the state below it
  // @ts-expect-error
  sys.start('quiet', quietOf(undefKid)),
  // @ts-expect-error
  sys.startFor('owner', 'quietFor', quietOf(undefKid)),
  (): Check<Same<Carried<typeof quietUndef>, 'kid.VOID'>> => true,
  // @ts-expect-error and where it is defined, by a parent whose shape says nothing of it
  state()({ starts: (start) => ({ quiet: start({ state: quietUndef }) }) }),
  // @ts-expect-error and by a parent whose shape names it as a state that is refused for nothing
  state<{ starts: { quiet: State<{}, never, {}> } }>()({
    starts: (start) => ({ quiet: start({ state: quietUndef }) }),
  }),
  // Made with a state that declares none, it is started, and a shape that names it plainly starts it
  sys.start('quietGood', quietOf(genericAsks<Svc>())),
  sys.start(
    'plain',
    state<{ starts: { quiet: State<{}, never, {}> } }>()({
      starts: (start) => ({ quiet: start({ state: quietOf(genericAsks<Svc>()) }) }),
    }),
  ),
  (): Check<Same<Carried<ReturnType<typeof quietOf<Svc>>>, never>> => true,
  // @ts-expect-error a definition held to a net is read the same
  defineNet<{ here: {}; views: {} }>().state<{}>()({ starts: (start) => ({ kid: start({ state: madeUndef }) }) }),
  // @ts-expect-error a grandchild of a definition whose shape says nothing of what it starts
  state()({ starts: (start) => ({ mid: start({ state: midUndef }) }) }),
  // @ts-expect-error what each of its states starts, not only what they all do
  state<{ data: { n: number }; initial: 'a'; states: { a: {}; b: {} } }>()({
    data: { n: 0 },
    initial: 'a',
    states: {
      a: { starts: (start) => ({ fine: start({ state: genericAsks<Svc>() }) }) },
      b: { starts: (start) => ({ kid: start({ state: madeUndef }) }) },
    },
  }),
  // A shape that starts its own kind below the one started is read to it and once more
  (): Check<Same<Named<{ starts: { k: typeof kinUndef } }, {}>, 'k.VOID' | 'k.kin.VOID'>> => true,
]

// What `state` or `defineNet` made carries what it is refused for, so taking it as a wider state hides nothing: it is
// refused as any state, as a state written by hand, in a table of states, and as a parameter of any state, as a
// registry of systems keeps them and takes each
// @ts-expect-error
const wideUndef: AnyState = madeUndef
// @ts-expect-error
const handUndef: State<{}, never, Asks> = madeUndef
// @ts-expect-error
const plainUndef: State<{}, never, {}> = quietUndef
// @ts-expect-error what a concrete definition made is refused as well as the definition
const definedUndef = state<{}, never, Undef>()({})
// @ts-expect-error and what one held to a net made, for the net's
const nettedUndef = defineNet<Netted<Undef>>().state<{}>()({})
declare const eventedUndef: State<{}, { type: 'GO' }, Undef, { readonly names: 'VOID' }>
function anyParent(kid: AnyState) {
  return state()({ starts: (start) => ({ kid: start({ state: kid }) }) })
}
function register(entry: AnyState, ref: string) {
  return sys.start(ref, entry)
}
// holds: handler.net-checked
export const widened = [
  wideUndef,
  handUndef,
  plainUndef,
  // @ts-expect-error
  anyParent(madeUndef),
  // @ts-expect-error
  register(madeUndef, 'registered'),
  // @ts-expect-error
  register(definedUndef, 'defined'),
  // @ts-expect-error
  register(quietUndef, 'quiet'),
  // @ts-expect-error
  register(nettedUndef, 'netted'),
  // @ts-expect-error
  register(quietIn(undefKid), 'quietIn'),
  // What it is read for is still what it declares
  (): Check<Same<AsksOf<typeof madeUndef>, Undef>> => true,
  (): Check<Same<ShapeOf<typeof quietUndef>, Shape>> => true,
  (): Check<Same<EventsOf<typeof eventedUndef>, { type: 'GO' }>> => true,
  // A state refused for nothing is taken as any of them, made at once or by a generic function, alone or in a table
  anyParent(state()({})),
  register(genericAsks<Svc>(), 'generic'),
  register(quietOf(genericAsks<Svc>()), 'quietGood'),
  register(midSvc, 'mid'),
  register(undefKid, 'handWritten'),
]
// A table of states, as a registry keeps them, is refused one with them
export const registry: Readonly<Record<string, AnyState>> = {
  good: genericAsks<Svc>(),
  plain: state()({}),
  // @ts-expect-error
  made: madeUndef,
  // @ts-expect-error
  defined: definedUndef,
}
// A state made generic over its asks, its shape, its net or what it starts is refused where that function takes it as
// a state refused for nothing, since what it is refused for is not known there; returned as made, it compiles
// (`genericAsks`), and started there it is never refused, at the function or its call (`startMade`). One that takes
// the state as a parameter whose `R` is `never`, as apack's test support does through a parent whose shape names it
// (`startHosted`), refuses a made state where it is called
export function widenAsks<A extends Asks>(): AnyState {
  // @ts-expect-error
  return state<{}, never, A>()({})
}
export function widenShape<S extends Shape>(def: never): AnyState {
  // @ts-expect-error
  return state<S>()(def)
}
export function widenNet<N extends Net>(options: never): AnyState {
  // @ts-expect-error
  return defineNet<N>(options).state<{}>()({})
}
export function widenQuiet<A extends Asks>(kid: State<{}, never, A>): AnyState {
  // @ts-expect-error
  return quietOf(kid)
}
// One written by hand carries nothing, so it is taken as any state there
export function widenHand<A extends Asks>(kid: State<{}, never, A>): AnyState {
  return kid
}
export function startHosted<E extends AnyEvent, A extends Asks = Asks>(machine: State<{}, E, A, never>) {
  const host = state<{ starts: { target: typeof machine } }, AnyEvent>()({
    starts: (start) => ({ target: start({ state: machine }) }),
  })
  return [sys.start('host', host), sys.start('machine', machine)] as const
}
export function startMade<A extends Asks>() {
  return sys.start('made', state<{}, never, A>()({}))
}

// A state whose `R` is `unknown`, `any`, `{}`, `object` or any other type but `never` and a record of names says nothing
// of what it is refused for, so a refused state is taken as one; it is refused wherever it is started: by a system, for
// an owner, by a function generic over what it is, from a table of them and as an entry `starts` built. A shape cannot
// name one. One whose `R` is `never`, and one made, start
const untold: State<{}, never, Asks, unknown> = madeUndef
const bare: State<{}, never, Asks, {}> = madeUndef
const objected: State<{}, never, Asks, object> = madeUndef
const unnamed: State<{}, never, Asks, { readonly names?: unknown }> = madeUndef
const unknownNames: State<{}, never, Asks, { readonly names: unknown }> = madeUndef
const neverOrBare: State<{}, never, Asks, { readonly names: never } | {}> = madeUndef
const anyNames: State<{}, never, Asks, { readonly names: string }> = madeUndef
const bareTable: Readonly<Record<string, State<Shape, AnyEvent, Asks, {}>>> = { made: madeUndef }
const untoldTable: Readonly<Record<string, State<Shape, AnyEvent, Asks, unknown>>> = { made: madeUndef }
declare const neverKid: State<{}, never, Svc, never>
export function startUntold<E extends AnyEvent, A extends Asks>(given: State<{}, E, A, unknown>) {
  // @ts-expect-error
  return sys.start('untold', given)
}
// holds: handler.net-checked
export const untoldStarts = [
  // @ts-expect-error
  sys.start('untold', untold),
  // @ts-expect-error
  sys.startFor('owner', 'untoldFor', untold),
  // @ts-expect-error
  sys.start('fromTable', untoldTable['made']!),
  // @ts-expect-error
  sys.start('any', madeUndef as State<{}, never, Asks, any>),
  // @ts-expect-error
  state()({ starts: (start) => ({ untold: start({ state: untold }) }) }),
  // @ts-expect-error
  state<{ starts: { untold: typeof untold } }>()({ starts: (start) => ({ untold: start({ state: untold }) }) }),
  // @ts-expect-error
  sys.start('bare', bare),
  // @ts-expect-error
  sys.startFor('owner', 'bareFor', bare),
  // @ts-expect-error
  sys.start('objected', objected),
  // @ts-expect-error
  sys.start('unnamed', unnamed),
  // @ts-expect-error
  sys.start('unknownNames', unknownNames),
  // @ts-expect-error
  sys.start('neverOrBare', neverOrBare),
  // @ts-expect-error a record of any text is refused for that text
  sys.start('anyNames', anyNames),
  // @ts-expect-error
  sys.start('bareTable', bareTable['made']!),
  // @ts-expect-error
  state()({ starts: (start) => ({ bare: start({ state: bare }) }) }),
  sys.start('never', neverKid),
  sys.start('made', genericAsks<Svc>()),
  state()({ starts: (start) => ({ kid: start({ state: neverKid }) }) }),
  // A state made and started in a function generic over its asks is never refused, at the function or its call; one
  // that takes the state as a parameter whose `R` is `never` refuses a made state where it is called
  startMade<Undef>(),
  // @ts-expect-error
  startHosted(madeUndef),
  startHosted(neverKid),
]

// A factory typed without `this`, a binding or a parameter, makes a system of a net whose arguments are `undefined`
// or `void` unrefused; each of its members is refused where it is used, called on it or taken from it
type Factory = <N extends Net = never>(options?: Options) => System<N>
const make: Factory = system
const take = (factory: Factory) => factory<Netted<Undef>>()
const madeBy = make<Netted<Undef>>()
const takenBy = take(system)
const { idle: idleOf } = madeBy
declare const address: ChildAddress
// holds: handler.net-checked
export const factories = [
  // @ts-expect-error
  madeBy.start('s', state()({})),
  // @ts-expect-error
  takenBy.settled(),
  // @ts-expect-error
  madeBy.snapshot(),
  // @ts-expect-error
  idleOf(),
  // and so is every other: what is asked of each is beside the point
  // @ts-expect-error
  madeBy.startFor('owner', 's', state()({})),
  // @ts-expect-error
  madeBy.child(undefined as never, undefined as never),
  // @ts-expect-error
  madeBy.at(address),
  // @ts-expect-error
  madeBy.at('s'),
  // @ts-expect-error
  madeBy.stop(),
  // @ts-expect-error
  madeBy.drain('owner'),
  // @ts-expect-error
  madeBy.send(undefined as never, undefined as never),
  // @ts-expect-error
  madeBy.ask(undefined as never, undefined as never),
  // @ts-expect-error
  madeBy.read(undefined as never),
  // @ts-expect-error
  madeBy.subscribe(() => {}),
  // @ts-expect-error
  madeBy.attach(undefined as never),
  // @ts-expect-error
  madeBy.peer(undefined as never, () => {}),
  // @ts-expect-error
  madeBy.close(),
  // @ts-expect-error
  madeBy.closed(),
  // @ts-expect-error
  madeBy.onClose(() => {}),
  make<Nothing>().start('s', state()({})),
  make().settled(),
  // A system held to any net, to `Net` or to none is one, as a system's type is
  (made: ReturnType<typeof system>, any: System<any>, net: System<Net>) => [made.idle(), any.idle(), net.idle()],
  // Its `port` is not held, being untyped by design; and taken as a system of `Net` or of no net, a net its own is
  // assignable to, it is one, whose members declare no such arguments
  madeBy.port,
  ((asNet: System<Net>, asNone: System) => [asNet.idle(), asNone.idle()])(madeBy, madeBy),
]
