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

// What is written may be either of two, each with an `args` that makes something else
declare const either: boolean

// A helper finds its own type in what the net asks for, whichever of several asks or views it is, and is given the data
type Filled = {
  n: number
  tag?: string
  ids?: string[]
  at?: { x: string }
  kind?: 'a' | 'b'
  counts?: Record<string, number>
  naming?: (of: { id: string }) => string
}
type FilledAsks = {
  FILL: { args: Filled; answer: number }
  FIND: { args: { text: string; kind?: 'c' }; answer: number }
}
type Filling = {
  here: { svc: { events: never; asks: FilledAsks } }
  peers: { remote: { events: never; asks: FilledAsks } }
  views: { items: { filled: { args: Filled; rows: number }; found: { args: { text: string }; rows: number } } }
}
declare const cached: <T>(key: string) => T | undefined
declare const parsed: <T>(text: string) => T
declare const listed: <T>() => T[]
declare const memo: <In, Out>(make: (of: In) => Out) => (of: In) => Out
declare const memoOfTwo: <Key, In, Out>(make: (key: Key, of: In) => Out) => (key: Key, of: In) => Out
const filling = defineNet<Filling>({ peers: { remote: true } }).state<{ data: { n: number; ids: string[] } }>()
// holds: door.load-asks
// holds: handler.net-checked
export const askedByHelpers = filling({
  data: { n: 0, ids: [] },
  follows: (follow) => ({
    text: follow({
      feature: 'items',
      view: 'filled',
      args: () => ({ n: parsed('1'), tag: cached('tag') ?? '', at: { x: parsed('x') }, kind: 'a' }),
      updated: () => {},
    }),
    list: follow({
      feature: 'items',
      view: 'filled',
      args: () => ({ n: 1, ids: either ? listed() : ['a'], kind: cached('kind') ?? 'a' }),
      updated: () => {},
    }),
    wrong: follow({
      feature: 'items',
      view: 'filled',
      // @ts-expect-error the tag is no number
      args: () => ({ n: 1, tag: cached<number>('tag') }),
      updated: () => {},
    }),
    memo: follow({
      from: ['n'],
      feature: 'items',
      view: 'filled',
      args: memo(({ n }) => ({ n })),
      updated: () => {},
    }),
    each: follow({
      from: ['n'],
      each: 'ids',
      feature: 'items',
      view: 'filled',
      args: memoOfTwo((id, { n }) => ({ n: n + id.length })),
      updated: () => {},
    }),
    all: follow({
      from: ['n'],
      feature: 'items',
      view: 'filled',
      args: (...all) => ({ n: all[0].n }),
      updated: () => {},
    }),
    // A text has an `at` of its own, which is not what this one is read by
    named: follow({
      feature: 'items',
      view: 'filled',
      args: () => ({ n: 1, at: parsed('{}') }),
      updated: () => {},
    }),
    // What a method is handed the view says, also where the method uses `this`
    naming: follow({
      from: ['n'],
      feature: 'items',
      view: 'filled',
      args: ({ n }) => ({
        n,
        naming(of) {
          return of.id + this.n
        },
      }),
      updated: () => {},
    }),
    // For each key the data may be left out, as any function may leave out what it is handed
    keyed: follow({
      from: ['n'],
      each: 'ids',
      feature: 'items',
      view: 'filled',
      args: (id, of?) => ({ n: id.length + (of?.n ?? 0) }),
      updated: () => {},
    }),
  }),
  loads: (load) => ({
    own: load('svc', 'FILL', { args: () => ({ n: 1, ids: Array.of(), tag: parsed('x') }), done: () => {} }),
    text: load({ peer: 'remote' }, 'FILL', {
      args: () => ({ n: parsed('1'), tag: cached('tag') ?? '', at: { x: parsed('x') }, kind: 'a' }),
      done: () => {},
    }),
    list: load({ peer: 'remote' }, 'FILL', {
      args: () => ({ n: 1, ids: Array.of(), counts: Object.fromEntries([]) }),
      done: () => {},
    }),
    // @ts-expect-error a list of numbers is no list of texts
    wrong: load({ peer: 'remote' }, 'FILL', { args: () => ({ n: 1, ids: Array.of(1) }), done: () => {} }),
    // Another ask takes no such kind
    kind: load('svc', 'FILL', { args: () => ({ n: 1, kind: cached('kind') ?? 'a' }), done: () => {} }),
    memo: load('svc', 'FILL', { from: ['n'], args: memo(({ n }) => ({ n })), done: () => {} }),
    memoOrNone: load('svc', 'FILL', {
      from: ['n'],
      args: either ? memo(({ n }) => ({ n })) : (_data) => null,
      done: () => {},
    }),
    each: load('svc', 'FILL', {
      from: ['n'],
      each: 'ids',
      args: memoOfTwo((id, { n }) => ({ n: n + id.length })),
      done: () => {},
    }),
    all: load('svc', 'FILL', { from: ['n'], args: (...all) => ({ n: all[0].n }), done: () => {} }),
    naming: load('svc', 'FILL', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        naming(of) {
          return of.id + this.n
        },
      }),
      done: () => {},
    }),
    namingOfPeer: load({ peer: 'remote' }, 'FILL', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        naming(of) {
          return of.id + this.n
        },
      }),
      done: () => {},
    }),
    summed: load('svc', 'FILL', {
      from: ['ids'],
      args: ({ ids }) => ({ n: ids.reduce((all, one) => all + one.length, 0) }),
      done: () => {},
    }),
    keyed: load('svc', 'FILL', {
      from: ['n'],
      each: 'ids',
      args: (id, of?) => ({ n: id.length + (of?.n ?? 0) }),
      done: () => {},
    }),
    keyedOfPeer: load({ peer: 'remote' }, 'FILL', {
      from: ['n'],
      each: 'ids',
      args: (id, of = { n: 1 }) => ({ n: id.length + of.n }),
      done: () => {},
    }),
  }),
})
declare const asked: boolean
const onePage = { args: () => ({ page: 1 }), done: () => {} }
const onePgae = { args: () => ({ pgae: 1 }), done: () => {} }
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfEither = [
  nothing({
    data,
    follows: (follow) => ({
      paged: follow(
        either
          ? { feature: 'items', view: 'paged', args: () => ({ page: 1, a: 1 }), updated: () => {} }
          : { feature: 'items', view: 'paged', args: () => null, updated: () => {} },
      ),
      // Also where what comes of it is read after them
      read: follow(
        either
          ? { feature: 'items', view: 'paged', args: () => ({ page: 1, a: 1 }), updated: (rows) => void rows.toFixed() }
          : {
              feature: 'items',
              view: 'paged',
              args: () => ({ page: 1, b: 1 }),
              updated: (rows) => void rows.toFixed(),
            },
      ),
      wrong: follow(
        // @ts-expect-error the second gives nothing that the view asks for
        either
          ? { feature: 'items', view: 'paged', args: () => ({ page: 1 }), updated: () => {} }
          : { feature: 'items', view: 'paged', args: () => ({ pgae: 1 }), updated: () => {} },
      ),
    }),
    loads: (load) => ({
      // An ask that needs nothing holds each of two functions to what it takes
      wrongOfTwo: load('svc', 'PAGE', {
        from: ['rev'],
        // @ts-expect-error the page is no text
        args: either ? ({ rev }) => ({ page: rev }) : () => ({ page: 'one' }),
        done: () => {},
      }),
      page: load(
        'svc',
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: () => {} }
          : { args: () => ({ page: 1, b: 1 }), done: () => {} },
      ),
      peer: load(
        { peer: 'remote' },
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: () => {} }
          : { args: () => ({ page: 1, b: 1 }), done: () => {} },
      ),
      read: load(
        'svc',
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: (ended) => void ended.ok }
          : { args: () => ({ page: 1, b: 1 }), done: (ended) => void ended.ok },
      ),
      readPeer: load(
        { peer: 'remote' },
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: (ended) => void ended.ok }
          : { args: () => ({ page: 1, b: 1 }), done: (ended) => void ended.ok },
      ),
      // @ts-expect-error nor the ask
      wrong: load('svc', 'PAGE', either ? onePage : onePgae),
      // @ts-expect-error nor that of a peer
      wrongPeer: load({ peer: 'remote' }, 'PAGE', either ? onePage : onePgae),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    follows: (follow) => ({
      free: follow(
        either
          ? { feature: 'items', view: 'paged', args: () => ({ page: 1 }), updated: () => {} }
          : { feature: 'items', view: 'paged', args: () => null, updated: () => {} },
      ),
      withThis: follow({
        from: ['n'],
        feature: 'items',
        view: 'paged',
        args: either
          ? ({ n }) => ({
              page: n,
              next() {
                return this.page
              },
            })
          : () => ({ page: 1 }),
        updated: (rows) => void rows,
      }),
      gone: follow(
        either
          ? { feature: 'items', view: 'paged', args: () => null, updated: (rows) => void rows }
          : { feature: 'items', view: 'paged', args: () => ({ page: 1 }), updated: (rows) => void rows },
      ),
      // A method of what is made may use `this`
      either: follow({
        feature: 'items',
        view: 'paged',
        args: either
          ? () => ({
              page: 1,
              next() {
                return this.page
              },
            })
          : () => null,
        updated: () => {},
      }),
      own: follow({
        feature: 'items',
        view: 'paged',
        args: () => ({
          page: 1,
          next() {
            return this.page
          },
        }),
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      free: load(
        'svc',
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: () => {} }
          : { args: () => ({ page: 1, b: 1 }), done: () => {} },
      ),
      read: load(
        'svc',
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: (ended) => void ended.ok }
          : { args: () => ({ page: 1, b: 1 }), done: (ended) => void ended.ok },
      ),
    }),
  }),
]

// Each of two functions is handed the data, whether the other one is, has a type written to it, takes nothing or uses
// `this`: in one `args`, and in either of two whole options
declare const pageOf: (this: void, of: { rev: number }) => { page: number; b: number }
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfDataOrNot = [
  nothing({
    data,
    follows: (follow) => ({
      none: follow({
        from: ['rev'],
        feature: 'items',
        view: 'paged',
        args: either ? (of) => ({ page: of.rev }) : () => null,
        updated: () => {},
      }),
      typed: follow({
        from: ['rev'],
        feature: 'items',
        view: 'paged',
        args: either ? (of) => ({ page: of.rev }) : (of: { rev: number }) => ({ page: of.rev, b: 1 }),
        updated: (it) => void it,
      }),
      whole: follow(
        either
          ? {
              from: ['rev'],
              feature: 'items',
              view: 'paged',
              args: () => ({
                page: 1,
                up() {
                  return this.page
                },
              }),
              updated: (it) => void it,
            }
          : {
              from: ['rev'],
              feature: 'items',
              view: 'paged',
              args: (of) => ({ page: of.rev }),
              updated: (it) => void it,
            },
      ),
      typedGetter: follow({
        from: ['rev'],
        feature: 'items',
        view: 'paged',
        args: (of: { rev: number }) => ({
          page: of.rev,
          get up() {
            return this.page
          },
        }),
        updated: () => {},
      }),
      typedBesideThis: follow({
        from: ['rev'],
        feature: 'items',
        view: 'paged',
        args: either
          ? (of: { rev: number }) => ({ page: of.rev })
          : (of) => ({
              page: of.rev,
              up() {
                return this.page
              },
            }),
        updated: () => {},
      }),
      typedBesideWrong: follow({
        from: ['rev'],
        feature: 'items',
        view: 'paged',
        args: either
          ? (of: { rev: number }) => ({ page: of.rev })
          : (of) => ({
              page: of.rev,
              up() {
                // @ts-expect-error neither of the two makes one
                return this.gone
              },
            }),
        updated: () => {},
      }),
      wrong: follow({
        from: ['rev'],
        feature: 'items',
        view: 'paged',
        // @ts-expect-error the data that it is asked from has no such field
        args: either ? (of) => ({ page: of.ids.length }) : () => null,
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      none: load('svc', 'PAGE', {
        from: ['rev'],
        args: either ? ({ rev }) => ({ page: rev }) : () => null,
        done: () => {},
      }),
      typedGetter: load('svc', 'PAGE', {
        from: ['rev'],
        args: (of: { rev: number }) => ({
          page: of.rev,
          get up() {
            return this.page
          },
        }),
        done: () => {},
      }),
      typedBesideThis: load('svc', 'PAGE', {
        from: ['rev'],
        args: either
          ? (of: { rev: number }) => ({ page: of.rev })
          : (of) => ({
              page: of.rev,
              up() {
                return this.page
              },
            }),
        done: () => {},
      }),
      typedBesideWrong: load('svc', 'PAGE', {
        from: ['rev'],
        args: either
          ? (of: { rev: number }) => ({ page: of.rev })
          : (of) => ({
              page: of.rev,
              up() {
                // @ts-expect-error neither of the two makes one
                return this.gone
              },
            }),
        done: () => {},
      }),
      declared: load('svc', 'PAGE', {
        from: ['rev'],
        args: either ? (of) => ({ page: of.rev }) : pageOf,
        done: () => {},
      }),
      both: load(
        'svc',
        'PAGE',
        either
          ? { from: ['rev'], args: (of) => ({ page: of.rev }), done: (it) => void it.ok }
          : { from: ['rev'], args: (of) => ({ page: of.rev, b: 1 }), done: (it) => void it.ok },
      ),
      whole: load(
        'svc',
        'PAGE',
        either
          ? {
              args: () => ({
                page: 1,
                a: 1,
                up() {
                  return this.a
                },
              }),
              done: (it) => void it.ok,
            }
          : { args: () => ({ page: 1, a: 1 }), done: (it) => void it.ok },
      ),
      thisOfEach: load(
        'svc',
        'PAGE',
        either
          ? {
              args: () => ({
                page: 1,
                b: 1,
                up(): number {
                  return this.b
                },
              }),
              done: (it) => void it,
            }
          : {
              args: () => ({
                page: 1,
                a: 1,
                up(): number {
                  return this.a
                },
              }),
              done: (it) => void it,
            },
      ),
      wrong: load('svc', 'PAGE', {
        from: ['rev'],
        // @ts-expect-error for an ask
        args: either ? (of) => ({ page: of.ids.length }) : () => null,
        done: () => {},
      }),
    }),
  }),
]

// A literal that one of two functions makes is held to what is asked for, also where the other says nothing of it, and
// is one that the ask or the view takes wherever the net has more of them, also one that takes anything
type Picks = { n: number; by?: 'a' | 'b'; on?: true; big?: 1n | 2n; of?: { size: 1 | 2 }; in?: { of: ('a' | 'b')[] }[] }
type Picking = { args: Picks; answer: string }
type Kinds = {
  here: {
    svc: { events: never; asks: { GET: Picking; TAG: { args: 'x' | 'y'; answer: string } } }
    other: { events: never; asks: { NAME: { args: string; answer: string }; ANY: { args: any; answer: string } } }
  }
  peers: { remote: { events: never; asks: { GET: Picking; NAME: { args: string; answer: string } } } }
  views: {
    items: {
      picked: { args: Picks; rows: number }
      counted: { args: { count: number }; rows: number }
      numbered: { args: { n: number }; rows: number }
      tagged: { args: 'x' | 'y'; rows: number }
      said: { args: string; rows: number }
      several: { args: ('x' | 'y')[]; rows: number }
    }
    others: { named: { args: { name: string }; rows: string }; loose: { args: any; rows: string } }
  }
}
declare const done: () => void
declare const isRead: (rows: number) => void
declare const text: string
const far = { peer: 'remote' } as const
const kinds = defineNet<Kinds>({ peers: { remote: true } }).state<{ data: { n: number } }>()
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfKind = [
  kinds({
    data: { n: 0 },
    loads: (load) => ({
      right: load('svc', 'GET', {
        from: ['n'],
        args: either ? () => ({ n: 1, by: 'a' }) : ({ n }) => ({ n }),
        done: () => {},
      }),
      nothing: load(
        'svc',
        'GET',
        either
          ? { from: ['n'], args: (_data) => null, done: (it) => void it.ok }
          : { from: ['n'], args: ({ n }) => ({ n, by: 'a' }), done: (it) => void it.ok },
      ),
      kept: load('svc', 'GET', {
        args: () =>
          ({
            n: 1,
            by: 'a',
            up() {
              return this.n
            },
          }) as const,
        done: (it) => void it.ok,
      }),
      memo: load('svc', 'GET', { from: ['n'], args: memo(({ n }) => ({ n, by: 'a' as const })), done: () => {} }),
      // What is asked for may be no table at all
      tag: load('svc', 'TAG', { args: () => 'x', done: () => {} }),
      tagOfEither: load('svc', 'TAG', {
        from: ['n'],
        args: either ? ({ n }) => (n > 1 ? 'x' : 'y') : () => 'y',
        done: () => {},
      }),
      // @ts-expect-error it is none of the two
      wrongTag: load('svc', 'TAG', { from: ['n'], args: either ? (_data) => 'x' : () => 'z', done: () => {} }),
      orFalse: load('svc', 'GET', {
        from: ['n'],
        args: either ? (_data) => false : () => ({ n: 1, by: 'a' }),
        done: (it) => void it.ok,
      }),
      // Both may have one of the same name there, a method and a getter
      both: load('svc', 'GET', {
        from: ['n'],
        args: either
          ? (of: { n: number }) => ({
              n: of.n,
              up() {
                return this.n
              },
            })
          : () => ({
              n: 1,
              get up() {
                return this.n
              },
            }),
        done: () => {},
      }),
      // @ts-expect-error the ask takes no such kind
      bad: load('svc', 'GET', either ? { args: () => ({ n: 1, by: 'c' }), done } : { args: (_n) => ({ n: 1 }), done }),
      peer: load({ peer: 'remote' }, 'GET', {
        from: ['n'],
        args: either ? () => ({ n: 1, by: 'b' }) : ({ n }) => ({ n }),
        done: () => {},
      }),
      none: load({ peer: 'remote' }, 'GET', {
        args: either ? () => ({ n: 1, by: 'b', on: true, big: 1n, of: { size: 1 } }) : () => null,
        done: () => {},
      }),
      // @ts-expect-error nor does that of a peer
      unlike: load(far, 'GET', either ? { args: () => ({ n: 1, by: 'c' }), done } : { args: (_n) => ({ n: 1 }), done }),
    }),
    follows: (follow) => ({
      right: follow({
        from: ['n'],
        feature: 'items',
        view: 'picked',
        args: either ? () => ({ n: 1, by: 'a' }) : ({ n }) => ({ n }),
        updated: () => {},
      }),
      none: follow({
        feature: 'items',
        view: 'picked',
        args: either ? () => ({ n: 1, by: 'a', on: true, big: 1n, of: { size: 1 } }) : () => null,
        updated: () => {},
      }),
      wrong: follow(
        // @ts-expect-error nor does the view
        either
          ? { from: ['n'], feature: 'items', view: 'picked', args: () => ({ n: 1, by: 'c' }), updated: () => {} }
          : { from: ['n'], feature: 'items', view: 'picked', args: ({ n }) => ({ n }), updated: () => {} },
      ),
      tag: follow({ feature: 'items', view: 'tagged', args: either ? () => 'x' : () => null, updated: () => {} }),
      list: follow({ feature: 'items', view: 'several', args: () => ['x'], updated: () => {} }),
      within: follow({
        feature: 'items',
        view: 'picked',
        args: () => ({ n: 1, in: [{ of: ['a'] }] }),
        updated: () => {},
      }),
      tagOrOther: follow(
        either
          ? { feature: 'items', view: 'tagged', args: () => 'x', updated: () => {} }
          : { feature: 'items', view: 'numbered', args: () => ({ n: 1 }), updated: () => {} },
      ),
      // What comes of it is read after what a getter gives, which hangs on what is asked for
      getting: follow({
        feature: 'items',
        view: 'picked',
        args: () => ({
          n: 1,
          get up() {
            return this.n
          },
        }),
        updated: (rows) => void rows.toFixed(),
      }),
      reading: follow({
        from: ['n'],
        feature: 'items',
        view: 'picked',
        args: either
          ? (data: { n: number }) => ({
              n: data.n,
              e: 1,
              get up() {
                return this.e
              },
            })
          : (data: { n: number }) => ({ n: data.n, b: 1 }),
        updated: () => {},
      }),
      views: follow(
        either
          ? { from: ['n'], feature: 'items', view: 'picked', args: () => ({ n: 1, by: 'a' }), updated: () => {} }
          : { from: ['n'], feature: 'items', view: 'counted', args: ({ n }) => ({ count: n }), updated: () => {} },
      ),
      // Beside a method the compiler reads an `'a'` as any text
      viewsKept: follow(
        either
          ? { feature: 'items', view: 'numbered', args: () => ({ n: 1 }), updated: () => {} }
          : {
              feature: 'items',
              view: 'picked',
              args: () => ({
                n: 1,
                by: 'a',
                up() {
                  return this.n
                },
              }),
              updated: () => {},
            },
      ),
      wrongText: follow(
        // @ts-expect-error with no method there, any text is none that the view takes
        either
          ? { from: ['n'], feature: 'items', view: 'numbered', args: ({ n }) => ({ n }), updated: () => {} }
          : { from: ['n'], feature: 'items', view: 'picked', args: ({ n }) => ({ n, by: text }), updated: () => {} },
      ),
      wrongTag: follow(
        // @ts-expect-error nor is it one of the two that another takes
        either
          ? { feature: 'items', view: 'said', args: () => text, updated: () => {} }
          : { feature: 'items', view: 'tagged', args: () => text, updated: () => {} },
      ),
      wrongBeside: follow(
        // @ts-expect-error and with one, a number is none
        either
          ? { feature: 'items', view: 'numbered', args: () => ({ n: 1 }), updated: () => {} }
          : {
              feature: 'items',
              view: 'picked',
              args: () => ({
                n: 1,
                by: 2,
                up() {
                  return this.n
                },
              }),
              updated: () => {},
            },
      ),
      wrongView: follow(
        // @ts-expect-error nor does either of two
        either
          ? { from: ['n'], feature: 'items', view: 'picked', args: () => ({ n: 1, by: 'c' }), updated: () => {} }
          : { from: ['n'], feature: 'items', view: 'counted', args: ({ n }) => ({ count: n }), updated: () => {} },
      ),
      wrongViews: follow(
        // @ts-expect-error each makes what the view of the other takes
        either
          ? { from: ['n'], feature: 'items', view: 'counted', args: () => ({ n: 1, by: 'a' }), updated: () => {} }
          : { from: ['n'], feature: 'items', view: 'picked', args: ({ n }) => ({ count: n }), updated: () => {} },
      ),
    }),
  }),
]

// What the two functions make may be unlike in a field that the ask names, may be a list of any kind that it takes, and
// may be named as in another ask of the net, which has no say in it. What of these is refused is in
// `checks/door/refusals.test.mjs`, since TypeScript 5.7 takes some of it
type Askings = {
  BY: { args: { by: 'a' | 'b' | null; n?: number }; answer: number }
  IDS: { args: { ids: ('a' | 'b')[]; n?: number }; answer: number }
  FRESH: { args: { tags: ('new' | 'old')[] }; answer: number }
  TAGS: { args: { tags: string[]; by?: string }; answer: number }
  SEEN: { args: { n: number; seen?: Set<string>; of?: (one: User) => string }; answer: number }
  WHEN: { args: { n: number; seen?: Map<string, number>; of?: (one: number) => string }; answer: number }
  KIND: { args: { n: number; by?: 'a' | 'b'; on?: true; at?: [number, number] }; answer: number }
}
type User = { id: string }
type Beside = {
  here: { svc: { events: never; asks: Askings } }
  peers: { remote: { events: never; asks: Askings } }
  views: { items: { [K in keyof Askings]: { args: Askings[K]['args']; rows: number } } }
}
const beside = defineNet<Beside>({ peers: { remote: true } }).state<{ data: { n: number; words: string[] } }>()
// holds: door.load-asks
// holds: handler.net-checked
export const argsBesideOthers = beside({
  data: { n: 0, words: [] },
  loads: (load) => ({
    none: load('svc', 'BY', {
      from: ['n'],
      args: either ? () => ({ by: null }) : ({ n }) => ({ by: 'a', n }),
      done: () => {},
    }),
    noneOfPeer: load(far, 'BY', {
      from: ['n'],
      args: either ? () => ({ by: null }) : ({ n }) => ({ by: 'a', n }),
      done: () => {},
    }),
    empty: load('svc', 'IDS', {
      from: ['n'],
      args: either ? () => ({ ids: [] }) : ({ n }) => ({ ids: ['a'], n }),
      done: () => {},
    }),
    emptyOfPeer: load(far, 'IDS', {
      from: ['n'],
      args: either ? () => ({ ids: [] }) : ({ n }) => ({ ids: ['a'], n }),
      done: () => {},
    }),
    named: load('svc', 'FRESH', {
      from: ['words'],
      args: ({ words }) => ({ tags: words.map(() => 'new') }),
      done: () => {},
    }),
    up: load('svc', 'KIND', {
      from: ['n'],
      args: either
        ? (data: { n: number }) => ({
            n: data.n,
            e: 1,
            get up() {
              return this.e
            },
          })
        : (data: { n: number }) => ({ n: data.n, b: 1 }),
      done: () => {},
    }),
    made: load('svc', 'SEEN', { args: () => ({ n: 1, seen: new Set() }), done: () => {} }),
    given: load('svc', 'SEEN', { args: () => ({ n: 1, of: (one) => one.id }), done: () => {} }),
    all: load('svc', 'KIND', { from: ['n'], args: (...given) => ({ n: given[0].n }), done: () => {} }),
    // The one of two that may ask for nothing may stand first
    whole: load(
      'svc',
      'KIND',
      either
        ? { from: ['n'], args: ({ n }) => n > 1 && { n }, done: (it) => void it.ok }
        : { from: ['n'], args: ({ n }) => ({ n }), done: (it) => void it.ok },
    ),
  }),
  follows: (follow) => ({
    none: follow({
      from: ['n'],
      feature: 'items',
      view: 'BY',
      args: either ? ({ n }) => ({ by: 'a', n }) : () => ({ by: null }),
      updated: () => {},
    }),
    empty: follow({
      from: ['n'],
      feature: 'items',
      view: 'IDS',
      args: either ? () => ({ ids: [] }) : ({ n }) => ({ ids: ['a'], n }),
      updated: () => {},
    }),
    named: follow({
      from: ['words'],
      feature: 'items',
      view: 'FRESH',
      args: ({ words }) => ({ tags: words.map(() => 'new') }),
      updated: () => {},
    }),
    made: follow({ feature: 'items', view: 'SEEN', args: () => ({ n: 1, seen: new Set() }), updated: () => {} }),
    given: follow({ feature: 'items', view: 'SEEN', args: () => ({ n: 1, of: (one) => one.id }), updated: () => {} }),
    all: follow({
      from: ['n'],
      feature: 'items',
      view: 'KIND',
      args: (...given) => ({ n: given[0].n }),
      updated: () => {},
    }),
    whole: follow(
      either
        ? { from: ['n'], feature: 'items', view: 'KIND', args: ({ n }) => (n > 1 ? { n } : null), updated: isRead }
        : { from: ['n'], feature: 'items', view: 'KIND', args: ({ n }) => ({ n }), updated: isRead },
    ),
  }),
})

// Each of two functions is read by the one thing that is asked for. So what the other makes has no say in what it is
// handed or gives, and a helper finds its own type in that alone, also where the net asks for no literal
type Reads = {
  WHEN: { args: { when: { at: number }; page?: { ids: string[] }; seen?: Set<string> }; answer: number }
  DEEP: {
    args: { n: number; by?: 'a' | 'b'; of?: { of: { of: { by: 'a' | 'b' } } }; on?: OnText; title?: string }
    answer: number
  }
  PORT: { args: `port-${number}`; answer: number }
  PICK: { args: 'x' | 'y'; answer: number }
  ANY: { args: unknown; answer: number }
}
type OnText = (of: string) => void
type Reading = {
  here: { svc: { events: never; asks: Reads }; two: { events: never; asks: Reads } }
  peers: { remote: { events: never; asks: Reads } }
  views: {
    items: {
      when: { args: Reads['WHEN']['args']; rows: number }
      deep: { args: Reads['DEEP']['args']; rows: number }
      port: { args: Reads['PORT']['args']; rows: number }
      pick: { args: Reads['PICK']['args']; rows: number }
      text: { args: string; rows: number }
      any: { args: unknown; rows: number }
      // It names a kind as another does, and takes others
      other: { args: { n: number; by?: 'c' | 'd' }; rows: number }
    }
  }
}
const reading = defineNet<Reading>({ peers: { remote: true } }).state<{ data: { n: number; ids: string[] } }>()
// holds: door.load-asks
// holds: handler.net-checked
export const readAsAsked = reading({
  data: { n: 0, ids: [] },
  loads: (load) => ({
    when: load('svc', 'WHEN', {
      args: () => ({ when: parsed('{}'), page: { ids: parsed('[]') }, seen: cached('seen') ?? new Set() }),
      done: () => {},
    }),
    whenOfPeer: load({ peer: 'remote' }, 'WHEN', {
      from: ['n'],
      args: either
        ? ({ n }) => ({ when: { at: n }, seen: new Set() })
        : () => ({ when: parsed('{}'), page: { ids: parsed('[]') } }),
      done: () => {},
    }),
    seen: load('svc', 'WHEN', {
      from: ['n'],
      args: either ? ({ n }) => ({ when: { at: n } }) : () => ({ when: { at: 1 }, seen: new Set() }),
      done: () => {},
    }),
    wrongSeen: load('svc', 'WHEN', {
      from: ['n'],
      // @ts-expect-error a set of numbers is none of texts
      args: either ? ({ n }) => ({ when: { at: n }, seen: new Set([1]) }) : () => ({ when: { at: 1 } }),
      done: () => {},
    }),
    // What a function is handed is known beside one that makes nothing
    on: load('svc', 'DEEP', {
      args: either ? () => ({ n: 1, on: (of) => void of.length }) : () => null,
      done: () => {},
    }),
    onOfPeer: load({ peer: 'remote' }, 'DEEP', {
      from: ['n'],
      args: either ? ({ n }) => ({ n, on: (of) => void of.length }) : () => false,
      done: () => {},
    }),
    wrongOn: load('svc', 'DEEP', {
      // @ts-expect-error it is handed a text
      args: either ? () => ({ n: 1, on: (of) => void of.toFixed() }) : () => null,
      done: () => {},
    }),
    deep: load('svc', 'DEEP', {
      from: ['n'],
      args: either ? ({ n }) => ({ n, of: { of: { of: { by: 'a' } } } }) : () => ({ n: 1, by: 'b' }),
      done: () => {},
    }),
    wrongDeep: load('svc', 'DEEP', {
      from: ['n'],
      // @ts-expect-error a `'c'` is none that the ask takes, however deep it is
      args: either ? ({ n }) => ({ n, of: { of: { of: { by: 'c' } } } }) : () => ({ n: 1, by: 'b' }),
      done: () => {},
    }),
    port: load('svc', 'PORT', { from: ['n'], args: either ? ({ n }) => `port-${n}` : () => 'port-1', done: () => {} }),
    // @ts-expect-error it is no port
    wrongPort: load('svc', 'PORT', { from: ['n'], args: either ? ({ n }) => `port-${n}` : () => '1', done: () => {} }),
    // One that can do without what it is given is handed it
    may: load('svc', 'DEEP', {
      from: ['n'],
      args: either ? (of?) => ({ n: of ? of.n : 0 }) : () => ({ n: 1, by: 'a' }),
      done: () => {},
    }),
    all: load({ peer: 'remote' }, 'DEEP', {
      from: ['n'],
      args: either ? (...all) => ({ n: all[0].n }) : () => ({ n: 1, by: 'a' }),
      done: () => {},
    }),
    allOfEach: load('svc', 'DEEP', { from: ['n'], each: 'ids', args: (...all) => ({ n: all[1].n }), done: () => {} }),
    // What is asked, of which state or peer and by what, may be written out
    outright: load<'remote', 'DEEP', 'n', 'ids'>({ peer: 'remote' }, 'DEEP', {
      each: 'ids',
      from: ['n'],
      args: (id, { n }) => ({ n: n + id.length }),
      done: (_ended, { key }) => void key.length,
    }),
    // @ts-expect-error an ask is of one state, and not of either of two
    ofEither: load(either ? 'svc' : 'two', 'PORT', { args: () => 'port-1', done: () => {} }),
    // @ts-expect-error nothing waits for a promise
    promised: load('svc', 'DEEP', { args: async () => ({ n: 1 }), done: () => {} }),
    // Both may have a method and a getter of one name
    both: load('svc', 'DEEP', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            up() {
              return this.n
            },
            get tag() {
              return this.n
            },
          })
        : () => ({
            n: 1,
            up() {
              return this.n
            },
            get tag() {
              return this.n
            },
          }),
      done: () => {},
    }),
  }),
  follows: (follow) => ({
    when: follow({
      feature: 'items',
      view: 'when',
      args: () => ({ when: parsed('{}'), page: { ids: parsed('[]') }, seen: cached('seen') ?? new Set() }),
      updated: () => {},
    }),
    on: follow({
      feature: 'items',
      view: 'deep',
      args: either ? () => ({ n: 1, on: (of) => void of.length }) : () => null,
      updated: () => {},
    }),
    port: follow({
      feature: 'items',
      view: 'port',
      from: ['n'],
      args: either ? ({ n }) => `port-${n}` : () => 'port-1',
      updated: () => {},
    }),
    may: follow({
      feature: 'items',
      view: 'deep',
      from: ['n'],
      args: either ? (of?) => ({ n: of ? of.n : 0 }) : () => ({ n: 1, by: 'a' }),
      updated: () => {},
    }),
    deepOrOther: follow(
      either
        ? { feature: 'items', view: 'deep', args: () => ({ n: 1, by: cached('by') ?? 'a' }), updated: () => {} }
        : { feature: 'items', view: 'other', args: () => ({ n: 1, by: 'c' }), updated: () => {} },
    ),
    wrongOther: follow(
      // @ts-expect-error a `'c'` is what the other view takes
      either
        ? { feature: 'items', view: 'deep', args: () => ({ n: 1, by: 'c' }), updated: () => {} }
        : { feature: 'items', view: 'other', args: () => ({ n: 1, by: 'a' }), updated: () => {} },
    ),
  }),
})

// A method finds in its `this` the fields of the table that it is in. Of two functions that make unlike tables none is
// what the other alone makes, whether a field tells the compiler which of the two it reads or not
declare const size: () => number
// holds: door.load-asks
// holds: handler.net-checked
export const thisOfUnlike = reading({
  data: { n: 0, ids: [] },
  loads: (load) => ({
    own: load('svc', 'DEEP', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            wide: size(),
            up() {
              return this.wide
            },
          })
        : ({ n }) => ({
            n,
            tall: size(),
            up() {
              return this.tall
            },
          }),
      done: (it) => void it.ok,
    }),
    ownOfPeer: load({ peer: 'remote' }, 'DEEP', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            wide: 1,
            get up() {
              return this.wide
            },
          })
        : () => ({
            n: 1,
            tall: 1,
            get up() {
              return this.tall
            },
          }),
      done: () => {},
    }),
    others: load('svc', 'DEEP', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            wide: 1,
            up(): number {
              // @ts-expect-error the other makes that
              return this.tall
            },
          })
        : ({ n }) => ({ n, tall: 1 }),
      done: (it) => void it.ok,
    }),
    othersOfPeer: load({ peer: 'remote' }, 'DEEP', {
      from: ['n'],
      args: either
        ? () => ({ n: 1, wide: size() })
        : ({ n }) => ({
            n,
            tall: size(),
            get up(): number {
              // @ts-expect-error the other makes that
              return this.wide
            },
          }),
      done: () => {},
    }),
    // One of three may take the data that makes none of what the two before it do
    three: load('svc', 'DEEP', {
      from: ['n'],
      args: either ? () => ({ n: 1, wide: 1 }) : asked ? () => ({ n: 1, tall: 1 }) : ({ n }) => ({ n }),
      done: () => {},
    }),
    // The parameter of a `done` is read before the method is, and may not have it read too early
    whole: load(
      'svc',
      'DEEP',
      either
        ? {
            from: ['n'],
            args: ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            }),
            done: (it) => void it.ok,
          }
        : {
            from: ['n'],
            args: ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            }),
            done: (it) => void it.ok,
          },
    ),
    wholeOfPeer: load(
      { peer: 'remote' },
      'DEEP',
      either
        ? {
            args: () => ({
              n: 1,
              wide: 1,
              up() {
                return this.wide
              },
            }),
            done: (it) => void it.ok,
          }
        : {
            args: () => ({
              n: 1,
              up() {
                return this.n
              },
            }),
            done: (it) => void it.ok,
          },
    ),
    // What a getter gives is asked for, and it hangs on the `this`
    getter: load({ peer: 'remote' }, 'DEEP', {
      from: ['n'],
      args: either
        ? () => ({ n: 1 })
        : ({ n }) => ({
            n,
            by: 'a',
            get title() {
              return `${this.n}`
            },
          }),
      done: (it) => void it.ok,
    }),
    wrongGetter: load('svc', 'DEEP', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        // @ts-expect-error it is a text that is asked for
        get title() {
          return this.n
        },
      }),
      done: (it) => void it.ok,
    }),
  }),
  follows: (follow) => ({
    own: follow({
      feature: 'items',
      view: 'deep',
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            wide: size(),
            up() {
              return this.wide
            },
          })
        : ({ n }) => ({
            n,
            tall: size(),
            up() {
              return this.tall
            },
          }),
      updated: (rows) => void rows.toFixed(),
    }),
    others: follow({
      feature: 'items',
      view: 'deep',
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            wide: 1,
            up(): number {
              // @ts-expect-error the other makes that
              return this.tall
            },
          })
        : ({ n }) => ({ n, tall: 1 }),
      updated: () => {},
    }),
    whole: follow(
      either
        ? {
            feature: 'items',
            view: 'deep',
            from: ['n'],
            args: ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            }),
            updated: (rows) => void rows.toFixed(),
          }
        : {
            feature: 'items',
            view: 'deep',
            from: ['n'],
            args: ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            }),
            updated: (rows) => void rows.toFixed(),
          },
    ),
    getter: follow({
      feature: 'items',
      view: 'deep',
      from: ['n'],
      args: ({ n }) => ({
        n,
        by: 'a',
        get title() {
          return `${this.n}`
        },
      }),
      updated: (rows) => void rows.toFixed(),
    }),
  }),
})

// What each of several functions makes is held to what is asked for, however the compiler joins them
// holds: door.load-asks
// holds: handler.net-checked
export const madeByEach = <T extends { n: number }>(own: T) =>
  reading({
    data: { n: 0, ids: [] },
    loads: (load) => ({
      nothing: load('svc', 'DEEP', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            })
          : asked
            ? () => ({ n: 1, tall: 1 })
            : () => null,
        done: () => {},
      }),
      noValue: load('svc', 'DEEP', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            })
          : asked
            ? () => ({ n: 1, tall: 1 })
            : () => undefined,
        done: () => {},
      }),
      orFalse: load('svc', 'DEEP', {
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              wide: 1,
              up() {
                return this.wide
              },
            })
          : asked
            ? () => ({ n: 1, tall: 1 })
            : () => false,
        done: () => {},
      }),
      ofHelper: load('svc', 'DEEP', { from: ['n'], args: (data: { n: number }) => data.n > 1 && own, done: () => {} }),
      parsed: load('svc', 'WHEN', {
        from: ['n'],
        args: either ? () => ({ when: { at: 1 } }) : ({ n }) => ({ when: { at: n }, page: parsed('{}') }),
        done: (it) => void it.ok,
      }),
      // An ask that takes anything takes no promise
      any: load('svc', 'ANY', { args: () => 1, done: () => {} }),
      // @ts-expect-error nothing waits for it
      later: load('svc', 'ANY', { args: () => Promise.resolve(1), done: () => {} }),
      laterOfThree: load('svc', 'ANY', {
        from: ['n'],
        // @ts-expect-error nor of one of three
        args: either ? ({ n }) => ({ n, wide: 1 }) : asked ? () => ({ n: 1, tall: 1 }) : () => Promise.resolve(1),
        done: () => {},
      }),
    }),
    follows: (follow) => ({
      literal: follow({
        feature: 'items',
        view: 'deep',
        from: ['n'],
        args: () =>
          either && {
            n: 1,
            by: 'a',
            up() {
              return this.by
            },
          },
        updated: () => {},
      }),
      ofEach: follow({
        feature: 'items',
        view: 'deep',
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              by: 'a',
              up() {
                return this.by
              },
            })
          : ({ n }) => ({ n }),
        updated: () => {},
      }),
      getter: follow({
        feature: 'items',
        view: 'deep',
        args: () =>
          either
            ? {
                n: 1,
                get title() {
                  return `${this.n}`
                },
              }
            : null,
        updated: (rows) => void rows.toFixed(),
      }),
      ofEither: follow(
        either
          ? { feature: 'items', view: 'pick', from: ['n'], args: (_data) => 'x', updated: () => {} }
          : { feature: 'items', view: 'text', from: ['n'], args: (_data) => 'x', updated: () => {} },
      ),
      besideNothing: follow({
        feature: 'items',
        view: 'deep',
        from: ['n'],
        args: either
          ? () => ({
              n: 1,
              up() {
                return this.by === 'a' ? 1 : 2
              },
            })
          : () => null,
        updated: () => {},
      }),
      orNothing: follow({
        feature: 'items',
        view: 'deep',
        from: ['n'],
        args: ({ n }) =>
          either
            ? {
                n,
                up() {
                  return this.by === 'a' ? 1 : 2
                },
              }
            : null,
        updated: () => {},
      }),
      besideAFlag: follow({
        feature: 'items',
        view: 'deep',
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              title: 'own',
              up() {
                return this.title.length
              },
            })
          : ({ n }) => n > 1 && { n },
        updated: () => {},
      }),
      literalOfEither: follow(
        either
          ? {
              feature: 'items',
              view: 'deep',
              args: () => ({
                n: 1,
                of: { of: { of: { by: 'a' } } },
                up() {
                  return this.of
                },
              }),
              updated: () => {},
            }
          : { feature: 'items', view: 'other', args: () => ({ n: 1 }), updated: () => {} },
      ),
      textOfEither: follow(
        // @ts-expect-error a text is not the literal that its view takes, whatever the other takes
        either
          ? {
              feature: 'items',
              view: 'deep',
              args: () => ({
                n: 1,
                of: { of: { of: { by: text } } },
                up() {
                  return this.n
                },
              }),
              updated: () => {},
            }
          : { feature: 'items', view: 'other', args: () => ({ n: 1 }), updated: () => {} },
      ),
      // @ts-expect-error nor one that a view has
      later: follow({ feature: 'items', view: 'any', args: () => Promise.resolve(1), updated: () => {} }),
    }),
  })

// It may be one of two that are written, in what one `args` gives or as one each, and of a net as well
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithThisOrNot = [
  nothing({
    data,
    follows: (follow) => ({
      paged: follow({
        feature: 'items',
        view: 'paged',
        args: either
          ? () => ({
              page: 1,
              up() {
                return this.page
              },
            })
          : () => ({ page: 1, a: 1 }),
        updated: () => {},
      }),
      made: follow({
        feature: 'items',
        view: 'paged',
        args: () =>
          either
            ? {
                page: 1,
                a: 1,
                up() {
                  return this.a
                },
              }
            : ({
                page: 1,
                up() {
                  return this.page
                },
              } as const),
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      page: load('svc', 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              get up() {
                return this.page
              },
            })
          : () => ({ page: 1, a: 1 }),
        done: () => {},
      }),
      whole: load(
        'svc',
        'PAGE',
        either
          ? { args: () => ({ page: 1, a: 1 }), done: () => {} }
          : {
              args: () => ({
                page: 1,
                up() {
                  return this.page
                },
              }),
              done: () => {},
            },
      ),
      made: load('svc', 'PAGE', {
        args: () =>
          either
            ? {
                page: 1,
                a: 1,
                up() {
                  return this.a
                },
              }
            : ({
                page: 1,
                up() {
                  return this.page
                },
              } as const),
        done: () => {},
      }),
      peer: load({ peer: 'remote' }, 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              get up() {
                return this.page
              },
            })
          : () => ({ page: 1, a: 1 }),
        done: () => {},
      }),
      wrong: load('svc', 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              up(): number {
                // @ts-expect-error neither of the two has this
                return this.gone
              },
            })
          : () => ({ page: 1, a: 1 }),
        done: () => {},
      }),
    }),
  }),
  nothing({
    data,
    follows: (follow) => ({
      // Each may be the follow of a view of its own, and makes what that one takes
      either: follow(
        either
          ? {
              feature: 'items',
              view: 'list',
              args: () => ({
                ids: [],
                up() {
                  return this.ids
                },
              }),
              updated: () => {},
            }
          : { feature: 'items', view: 'paged', args: () => ({ page: 1 }), updated: () => {} },
      ),
      off: follow({
        feature: 'items',
        view: 'paged',
        args: either
          ? () => ({
              page: 1,
              up() {
                return this.page
              },
            })
          : () =>
              asked && {
                page: 1,
                up() {
                  return this.page
                },
              },
        updated: () => {},
      }),
      crossed: follow(
        // @ts-expect-error and not what the view of the other takes
        either
          ? { feature: 'items', view: 'found', args: () => ({ ids: [] }), updated: () => {} }
          : { feature: 'items', view: 'list', args: () => ({ id: 'a' }), updated: () => {} },
      ),
    }),
    loads: (load) => ({
      // A field that is not declared, beside one that asks for nothing
      gone: load('svc', 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              more: 2,
              up() {
                return this.more
              },
            })
          : () => null,
        done: () => {},
      }),
      both: load(
        'svc',
        'PAGE',
        either
          ? {
              args: () => ({
                page: 1,
                up() {
                  return this.page
                },
              }),
              done: (ended) => void ended.ok,
            }
          : {
              args: () => ({
                page: 2,
                up() {
                  return this.page
                },
              }),
              done: (ended) => void ended.ok,
            },
      ),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      page: load('svc', 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              up() {
                return this.page
              },
            })
          : () => ({ page: 1, a: 1 }),
        done: () => {},
      }),
      gone: load('svc', 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              up() {
                return this.page
              },
            })
          : () => null,
        done: (ended) => void ended.ok,
      }),
    }),
  }),
]

// A method of what is written may use `this`, for a field that is not declared as well
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithThis = [
  nothing({
    data,
    follows: (follow) => ({
      paged: follow({
        feature: 'items',
        view: 'paged',
        args: () => ({
          page: 1,
          more: 2,
          up() {
            return this.more
          },
        }),
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      page: load('svc', 'PAGE', {
        args: () => ({
          page: 1,
          more: 2,
          up() {
            return this.more
          },
        }),
        done: () => {},
      }),
      later: load('svc', 'PAGE', {
        done: (ended) => void ended.ok,
        args: () => ({
          page: 1,
          more: 2,
          up() {
            return this.more
          },
        }),
      }),
      peer: load({ peer: 'remote' }, 'PAGE', {
        from: ['rev'],
        args: ({ rev }) => ({
          page: rev,
          more: 2,
          up() {
            return this.more
          },
        }),
        done: () => {},
      }),
      // @ts-expect-error and has something in common with what is declared
      wrong: load('svc', 'PAGE', { args: () => ({ pgae: 1, stop() {} }), done: () => {} }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      free: load('svc', 'PAGE', {
        args: () => ({
          page: 1,
          up() {
            return this.page
          },
        }),
        done: () => {},
      }),
    }),
  }),
  // Also where what is declared may be changed and what is handed may only be read, or is a `T` of a helper
  nothing({
    data: { ids: [], rev: 0 },
    follows: (follow) => ({
      list: follow({
        feature: 'items',
        view: 'list',
        from: ['ids'],
        args: ({ ids }) => ({
          ids,
          up() {
            return this.ids
          },
        }),
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      batch: load('svc', 'BATCH', {
        from: ['ids'],
        args: ({ ids }) => ({
          ids,
          up() {
            return this.ids
          },
        }),
        done: () => {},
      }),
      // One that makes a `false` as well
      some: load('svc', 'PAGE', {
        from: ['rev'],
        args: (of: { rev: number }) =>
          of.rev > 1 && {
            page: of.rev,
            up() {
              return this.page
            },
          },
        done: (ended) => void ended.ok,
      }),
    }),
  }),
]

// holds: door.load-asks
// holds: handler.net-checked
export const argsWithThisOrOwn = <Own extends { page: number }>(own: Own) =>
  nothing({
    data,
    follows: (follow) => ({
      paged: follow({
        feature: 'items',
        view: 'paged',
        args: either
          ? () => ({
              page: 1,
              up() {
                return this.page
              },
            })
          : () => own,
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      page: load('svc', 'PAGE', {
        args: either
          ? () => ({
              page: 1,
              up() {
                return this.page
              },
            })
          : () => own,
        done: (ended) => void ended.ok,
      }),
    }),
  })

// holds: door.load-asks
// holds: handler.net-checked
export const argsWithThisOf = <T>(own: T) =>
  defineNet<{
    here: { svc: { events: never; asks: { OF: { args: { of: T }; answer: number } } } }
    views: { items: { of: { args: { of: T }; rows: number } } }
  }>().state<{ data: { n: number } }>()({
    data: { n: 0 },
    follows: (follow) => ({
      of: follow({
        feature: 'items',
        view: 'of',
        args: () => ({
          of: own,
          up() {
            return this.of
          },
        }),
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      of: load('svc', 'OF', {
        args: () => ({
          of: own,
          up() {
            return this.of
          },
        }),
        done: () => {},
      }),
    }),
  })

// In a helper an `args` may make a `false`, or either of two unlike tables, with what has a `T` of the helper in it
// holds: door.load-asks
// holds: handler.net-checked
export const argsUnlikeOf = <T>(own: T) => {
  type Row = { row: T; n?: number }
  const rows = defineNet<{
    here: { svc: { events: never; asks: { PUT: { args: Row; answer: 1 } } } }
    views: { items: { of: { args: Row; rows: 1 } } }
  }>().state<{ data: { n: number } }>()
  return rows({
    data: { n: 0 },
    follows: (follow) => ({
      orFalse: follow({
        feature: 'items',
        view: 'of',
        from: ['n'],
        args: ({ n }) => n > 1 && { row: own },
        updated: () => {},
      }),
      unlike: follow({
        feature: 'items',
        view: 'of',
        from: ['n'],
        args: either ? ({ n }) => ({ row: own, n }) : () => ({ row: own }),
        updated: () => {},
      }),
      wrong: follow({
        feature: 'items',
        view: 'of',
        from: ['n'],
        // @ts-expect-error the `n` that one makes is a text
        args: either ? ({ n }) => ({ row: own, n: `${n}` }) : () => ({ row: own }),
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      orFalse: load('svc', 'PUT', { from: ['n'], args: ({ n }) => n > 1 && { row: own }, done: () => {} }),
      unlike: load('svc', 'PUT', {
        from: ['n'],
        args: either ? ({ n }) => ({ row: own, n }) : () => ({ row: own }),
        done: () => {},
      }),
      wrong: load('svc', 'PUT', {
        from: ['n'],
        // @ts-expect-error a number is no `T`
        args: ({ n }) => n > 1 && { row: n },
        done: () => {},
      }),
    }),
  })
}

// Of either of two tables that one function makes, a method and a getter find in their `this` what their own has
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithThisOfEither = nothing({
  data,
  follows: (follow) => ({
    getter: follow({
      feature: 'items',
      view: 'paged',
      from: ['rev'],
      args: ({ rev }) =>
        rev > 1
          ? {
              page: rev,
              wide: 1,
              get up(): number {
                return this.wide
              },
            }
          : { page: rev },
      updated: () => {},
    }),
  }),
  loads: (load) => ({
    getter: load('svc', 'PAGE', {
      from: ['rev'],
      args: ({ rev }) =>
        rev > 1
          ? {
              page: rev,
              wide: 1,
              get up(): number {
                return this.wide
              },
            }
          : { page: rev, tall: 1 },
      done: () => {},
    }),
    method: load('svc', 'PAGE', {
      from: ['rev'],
      args: ({ rev }) =>
        rev > 1
          ? {
              page: rev,
              wide: 1,
              up() {
                return this.wide.toFixed()
              },
            }
          : { page: rev },
      done: () => {},
    }),
    wrong: load('svc', 'PAGE', {
      from: ['rev'],
      args: ({ rev }) =>
        rev > 1
          ? {
              page: rev,
              wide: 1,
              get up(): number {
                // @ts-expect-error the other has it, and this one may not
                return this.tall
              },
            }
          : { page: rev, tall: 1 },
      done: () => {},
    }),
  }),
})

// A method of a table within what an `args` makes finds in its `this` that table, and not the one that it is in
type Stored = { id: string; go?(): string | number; inner?: Stored }
type Saved = {
  n: number
  kind?: 'a' | 'b'
  row?: Stored
  rows?: Stored[]
  pair?: [number, Stored]
  beside?: [number[], Stored]
  grid?: number[][]
  byId?: Record<string, unknown>
  rest?: unknown
}
type Saving = {
  here: { svc: { events: never; asks: { SAVE: { args: Saved; answer: number } } } }
  views: { items: { saved: { args: Saved; rows: number } } }
}
const saving = defineNet<Saving>().state<{ data: { n: number } }>()
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithTablesWithin = saving({
  data: { n: 0 },
  follows: (follow) => ({
    row: follow({
      feature: 'items',
      view: 'saved',
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: {
          id: 'a',
          size: 1,
          go(): number {
            return this.size
          },
        },
      }),
      updated: () => {},
    }),
    wrong: follow({
      feature: 'items',
      view: 'saved',
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: {
          id: 'a',
          go(): number {
            // @ts-expect-error the outer table has it, and the row has not
            return this.n
          },
        },
      }),
      updated: () => {},
    }),
  }),
  loads: (load) => ({
    within: load('svc', 'SAVE', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: {
          id: 'a',
          inner: {
            id: 'b',
            size: 1,
            go(): number {
              return this.size
            },
          },
        },
      }),
      done: () => {},
    }),
    listed: load('svc', 'SAVE', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        rows: [
          {
            id: 'a',
            size: 1,
            go(): number {
              return this.size
            },
          },
        ],
        pair: [
          1,
          {
            id: 'a',
            size: 1,
            go(): number {
              return this.size
            },
          },
        ],
        beside: [
          [1],
          {
            id: 'a',
            size: 1,
            go(): number {
              return this.size
            },
          },
        ],
      }),
      done: () => {},
    }),
    anything: load('svc', 'SAVE', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        byId: {
          a: {
            size: 1,
            go(): number {
              return this.size
            },
          },
          b: { name: 'b' },
        },
        rest: {
          size: 1,
          go(): number {
            return this.size
          },
        },
      }),
      done: () => {},
    }),
    // Of a field that the ask does not name, and that only one of two tables has
    unnamed: load('svc', 'SAVE', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              n,
              more: {
                size: 1,
                go(): number {
                  return this.size
                },
              },
            }
          : { n },
      done: () => {},
    }),
    unnamedGetter: load('svc', 'SAVE', {
      from: ['n'],
      args: (of: { readonly n: number }) =>
        of.n > 1
          ? {
              n: of.n,
              more: {
                size: 1,
                get up(): number {
                  return this.size
                },
              },
            }
          : { n: of.n },
      done: () => {},
    }),
    // And of the outer table a method finds a row that the other table has not
    ofOuter: load('svc', 'SAVE', {
      from: ['n'],
      args: (of: { readonly n: number }) =>
        of.n > 1
          ? {
              n: of.n,
              row: { id: 'a' },
              up(): string {
                return this.row.id
              },
            }
          : { n: of.n },
      done: () => {},
    }),
    ofOneOfTwo: load('svc', 'SAVE', {
      from: ['n'],
      args: either
        ? ({ n }) => ({
            n,
            row: {
              id: 'a',
              go() {
                return this.id
              },
            },
          })
        : () => ({ n: 1, more: 1 }),
      done: () => {},
    }),
    // What a helper gives whose type nothing says is what is asked for still
    ofHelper: load('svc', 'SAVE', {
      from: ['n'],
      args: ({ n }) => ({ n, row: parsed('{}'), rows: parsed('[]'), grid: parsed('[]'), byId: parsed('{}') }),
      done: () => {},
    }),
    wrong: load('svc', 'SAVE', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        row: {
          id: 'a',
          go(): number {
            // @ts-expect-error the outer table has it, and the row has not
            return this.n
          },
        },
        rest: {
          go(): number {
            // @ts-expect-error nor has this one
            return this.n
          },
        },
      }),
      done: () => {},
    }),
  }),
})

// An `args` of several signatures is asked for by the one that takes what it is given, wherever that stands
declare const pageFirst: { (of: { readonly rev: number }): { page: number }; (of: string): string }
declare const pageLast: { (of: string): string; (of: { readonly rev: number }): { page: number } }
declare const pageOfText: { (of: { readonly rev: number }): { page: string }; (of: string): { page: number } }
declare const pageText: (of: { readonly rev: number }) => { page: string }
// holds: door.load-asks
// holds: handler.net-checked
export const argsOfSeveral = nothing({
  data,
  follows: (follow) => ({
    first: follow({ feature: 'items', view: 'paged', from: ['rev'], args: pageFirst, updated: () => {} }),
    last: follow({ feature: 'items', view: 'paged', from: ['rev'], args: pageLast, updated: () => {} }),
    // @ts-expect-error what it makes of a `rev` is a text
    wrong: follow({ feature: 'items', view: 'paged', from: ['rev'], args: pageOfText, updated: () => {} }),
  }),
  loads: (load) => ({
    first: load('svc', 'PAGE', { from: ['rev'], args: pageFirst, done: () => {} }),
    last: load('svc', 'PAGE', { from: ['rev'], args: pageLast, done: () => {} }),
    beside: load('svc', 'PAGE', {
      from: ['rev'],
      args: either ? pageFirst : ({ rev }) => ({ page: rev }),
      done: () => {},
    }),
    // @ts-expect-error what it makes of a `rev` is a text
    wrong: load('svc', 'PAGE', { from: ['rev'], args: pageOfText, done: () => {} }),
    // @ts-expect-error and so is what another makes beside it
    wrongBeside: load('svc', 'PAGE', { from: ['rev'], args: either ? pageFirst : pageText, done: () => {} }),
  }),
})

// A state of the net is no peer of it, whether the net has any peers or none
const alone = defineNet<{ here: { svc: { events: never; asks: Svc } }; views: {} }>().state<{ data: { n: number } }>()
// holds: door.load-asks
export const statesAreNoPeers = [
  alone({
    data: { n: 0 },
    loads: (load) => ({
      ofState: load('svc', 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
      // @ts-expect-error
      ofPeer: load({ peer: 'svc' }, 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
      // @ts-expect-error
      outright: load<'svc', 'PAGE'>({ peer: 'svc' }, 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
    }),
  }),
  nothing({
    data,
    loads: (load) => ({
      ofPeer: load({ peer: 'remote' }, 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
      outright: load<'remote', 'PAGE'>({ peer: 'remote' }, 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
      // @ts-expect-error
      ofState: load({ peer: 'svc' }, 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
      // @ts-expect-error
      stateOutright: load<'svc', 'PAGE'>({ peer: 'svc' }, 'PAGE', { args: () => ({ page: 1 }), done: () => {} }),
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

// A table within may be one of very many kinds, and what is made may be any of them
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
type Coded = { [K in `${1 | 2 | 3 | 4}${Digit}${Digit}`]: { code: K; size: number; go?(): number } }
type AnyCoded = Coded[keyof Coded]
type NumberOf<K> = K extends `${infer N extends number}` ? N : never
type AnyNumbered = { [K in keyof Coded]: { code: NumberOf<K>; size: number } }[keyof Coded]
type Round = { radius: number; area?(): number }
type Square = { side: number; area?(): number }
declare class Purse {
  private cents: number
}
type Holding = {
  n: number
  spare?: number
  one?: AnyCoded
  all?: AnyCoded[]
  numbered?: AnyNumbered
  byName?: Record<string, AnyCoded>
  held?: { one: AnyCoded; all: AnyCoded[]; byName: Record<string, AnyCoded> }
  shape?: Round | Square
  named?: Record<string, unknown> | { size: number; go?(): number }
  purse?: Purse
  leaf?:
    | { kind: 'a'; side: 'left'; one: number; go?(): number }
    | { kind: 'a'; side: 'right'; two: number; go?(): number }
    | { kind: 'b'; side: 'left'; three: number; go?(): number }
    | { kind: 'b'; side: 'right'; four: number; go?(): number }
}
type HoldingNet = {
  here: {
    svc: { events: never; asks: { HOLD: { args: Holding; answer: number }; CODE: { args: AnyCoded; answer: number } } }
  }
  views: {}
}
declare const coded: AnyCoded, extra: { more?: number }
const holding = defineNet<HoldingNet>().state<{ data: { n: number } }>()
// holds: door.load-asks
// holds: handler.net-checked
export const argsWithKindsWithin = holding({
  data: { n: 0 },
  loads: (load) => ({
    written: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        one: {
          code: '142',
          size: 1,
          go() {
            return this.size
          },
        },
        all: [
          {
            code: '143',
            size: 1,
            go() {
              return this.size
            },
          },
        ],
        byName: {
          a: {
            code: '144',
            size: 1,
            go() {
              return this.size
            },
          },
        },
        held: {
          one: { code: '145', size: 1 },
          all: [{ code: '146', size: 1 }],
          byName: { a: { code: '147', size: 1 } },
        },
      }),
      done: () => {},
    }),
    ready: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        one: coded,
        all: [coded],
        byName: { a: coded },
        held: { one: coded, all: [coded], byName: { a: coded } },
      }),
      done: () => {},
    }),
    whole: load('svc', 'CODE', {
      from: ['n'],
      args: ({ n }) =>
        n > 1
          ? {
              code: '142',
              size: n,
              go() {
                return this.size
              },
            }
          : coded,
      done: () => {},
    }),
    // Which of two kinds a table is, the fields say that it has and the other has not
    byField: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        shape: either
          ? {
              radius: 1,
              area() {
                return this.radius
              },
            }
          : {
              side: 1,
              area() {
                return this.side
              },
            },
        named: {
          size: 1,
          go() {
            return this.size
          },
        },
      }),
      done: () => {},
    }),
    // Each of two that are made finds a field of its own, which the ask does not name
    ofTheirOwn: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        shape: either
          ? {
              radius: 1,
              wide: 2,
              area(): number {
                return this.wide
              },
            }
          : {
              side: 1,
              tall: 2,
              area(): number {
                return this.tall
              },
            },
        one: either
          ? {
              code: '142',
              size: 1,
              wide: 2,
              go(): number {
                return this.wide
              },
            }
          : {
              code: '143',
              size: 1,
              tall: 2,
              go(): number {
                return this.tall
              },
            },
        named: either
          ? {
              size: 1,
              go(): number {
                return this.size
              },
            }
          : {
              wide: 1,
              go(): number {
                return this.wide
              },
            },
      }),
      done: () => {},
    }),
    // One of the two may be either of two kinds itself
    ofTwoKinds: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        one:
          n > 1
            ? {
                code: either ? '142' : '143',
                size: 1,
                wide: 2,
                go(): number {
                  return this.wide
                },
              }
            : { code: '144', size: 1 },
      }),
      done: () => {},
    }),
    // By two fields together: each value of either is in two of the kinds
    ofTwoFields: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        leaf: either
          ? {
              kind: 'a',
              side: 'left',
              one: 1,
              go() {
                return this.one
              },
            }
          : {
              kind: 'b',
              side: 'left',
              three: 1,
              go() {
                return this.three
              },
            },
      }),
      done: () => {},
    }),
    // A class with a private field is more than the fields that can be written out of it
    ofHelper: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({ n, purse: parsed('{}'), all: parsed('[]'), one: parsed('{}') }),
      done: () => {},
    }),
    numbered: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({ n, numbered: parsed('{}') }),
      done: () => {},
    }),
    // A field that may be missing does not make two tables of one: the method finds what the ask takes besides
    mayBeMissing: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        ...extra,
        up() {
          return this.spare
        },
      }),
      done: () => {},
    }),
    wrong: load('svc', 'HOLD', {
      from: ['n'],
      args: ({ n }) => ({
        n,
        shape: {
          radius: 1,
          area() {
            // @ts-expect-error it is a `Square` that has it
            return this.side
          },
        },
      }),
      done: () => {},
    }),
  }),
})
type FlagNet<T> = {
  here: { svc: { events: never; asks: { FLAG: { args: { n: number; of: T }; answer: number } } } }
  views: {}
}
// holds: door.load-asks
// In a helper the compiler cannot tell of a flag of its `T` whether it is either of two tables
export const argsWithAFlag = <T extends boolean>(own: T) =>
  defineNet<FlagNet<T>>().state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load('svc', 'FLAG', {
        args: () =>
          either && {
            n: 1,
            of: own,
            up() {
              return this.of
            },
          },
        done: () => {},
      }),
    }),
  })
