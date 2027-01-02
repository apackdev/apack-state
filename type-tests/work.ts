// What work is given and what it reports, each refusal under the `@ts-expect-error` that fails the build if it
// compiles. Nothing here runs.
import { prepared, state, type Outcome, type Work } from '../door/index.ts'

type Ids = { data: { id: string; ids: string[]; bytes: number } }
const ids = state<Ids>()
const data = { id: 'x', ids: [], bytes: 0 }

// What `args` makes is what work is given, and work is given a signal and no other
// holds: work.value-in-value-out
export const given = [
  ids({
    data,
    loads: (load) => ({
      length: load({
        from: ['id'],
        args: ({ id }) => id,
        work: (id, { signal }) => (signal.aborted ? 0 : id.length),
        done: () => {},
      }),
    }),
  }),
  ids({
    data,
    // @ts-expect-error args gives text, and the work takes a number
    loads: (load) => ({ f: load({ from: ['id'], args: ({ id }) => id, work: (n: number) => n, done: () => {} }) }),
  }),
  ids({
    data,
    loads: (load) => ({
      f: load({
        work: (_input, scope) => {
          void scope.signal.aborted
          // @ts-expect-error work has its own signal, and none that outlasts it
          return scope.rootSignal
        },
        done: () => {},
      }),
    }),
  }),
]

// What work reports is typed by its scope's annotation or by the parameter of what handles it, and work that declares
// neither reports nothing
// holds: work.progress-typed
export const reported = [
  ids({
    data,
    loads: (load) => ({
      fromHandler: load({
        from: ['ids'],
        args: ({ ids }) => ids.length,
        progress: (chunk: number, { data }) => ({ data: { bytes: data.bytes + chunk } }),
        work: async (count, { progress }) => (progress(count), 'ok' as const),
        done: (outcome) => void (outcome.ok && (outcome.value satisfies 'ok')),
      }),
      fromScope: load({
        work: (_input, { progress }: { progress: (update: string) => void }) => (progress('step'), 1),
        progress: (update, { data }) => ({ data: { bytes: data.bytes + update.length } }),
        done: () => {},
      }),
    }),
  }),
  ids({
    data,
    loads: (load) => ({
      wrong: load({
        progress: (chunk: number, { data }) => ({ data: { bytes: data.bytes + chunk } }),
        // @ts-expect-error work reports what its handler is declared to take
        work: (_input, { progress }) => (progress('step'), 1),
        done: () => {},
      }),
    }),
  }),
  ids({
    data,
    loads: (load) => ({
      plain: load({
        work: (_input, { progress }) => {
          // @ts-expect-error and a load that declares no progress reports none
          progress(1)
          return 1
        },
        done: () => {},
      }),
    }),
  }),
  ids({
    data,
    loads: (load) => ({
      plain: load({
        work: (_input, { progress }) => {
          // @ts-expect-error what it has in its place is no value to hand on either
          const leaked: string = progress
          return leaked
        },
        done: () => {},
      }),
    }),
  }),
]

// The handler of what a write or a run reports takes what its state declares
type Saving = { data: { bytes: number }; progress: number }
// holds: work.progress-typed
export const ownReported = [
  state<Saving>()({
    data: { bytes: 0 },
    write: (write) =>
      write({
        work: (_input, { progress }) => (progress(1), 1),
        progress: (update, { data }) => ({ data: { bytes: data.bytes + update } }),
        done: () => {},
      }),
  }),
  state<Saving>()({
    data: { bytes: 0 },
    run: (run) =>
      run({
        work: () => 1,
        // @ts-expect-error and no other type
        progress: (update: string) => void update,
      }),
  }),
  state<Saving>()({
    data: { bytes: 0 },
    run: (run) =>
      run({
        work: () => 1,
        progress: (update) => {
          // @ts-expect-error so what it is given is no text
          const text: string = update
          void text
        },
      }),
  }),
]

// A load for each key hands its handler of what it reports the key, and one with no key hands none
// holds: work.progress-typed
export const keyed = [
  ids({
    data,
    loads: (load) => ({
      each: load({
        each: 'ids',
        work: (_input, { progress }: { progress: (update: string) => void }) => (progress('a'), 1),
        progress: (update, { key }) => ({ data: { id: `${key}:${update}` } }),
        done: () => {},
      }),
      once: load({
        work: (_input, { progress }: { progress: (update: string) => void }) => (progress('a'), 1),
        progress: (_update, scope) => {
          // @ts-expect-error one with no key is handed none
          const text: string = scope.key
          void text
        },
        done: () => {},
      }),
    }),
  }),
]

// An answer's work reports what its ask declares, what its `prepare` took from data included
type Streaming = { STREAM: { args: { tags: string[] }; answer: undefined; progress: { items: string[] } } }
// holds: work.progress-typed
export const answering = [
  state<{ data: { items: string[] } }, never, Streaming>()({
    data: { items: ['a'] },
    answers: (answer) => ({
      STREAM: answer({
        prepare: (args, { data }) => ({ items: data.items, count: args.tags.length }),
        work: async (input, { progress }) => progress({ items: input.items }),
        done: () => undefined,
      }),
    }),
  }),
  state<{ data: { items: string[] } }, never, Streaming>()({
    data: { items: ['a'] },
    answers: (answer) => ({
      STREAM: answer({
        prepare: (args, { data }) => ({ items: data.items, count: args.tags.length }),
        // @ts-expect-error and nothing else
        work: async (input, { progress }) => progress({ items: input.count }),
        done: () => undefined,
      }),
    }),
  }),
]

// Work that declares no progress is handed none, so it is called with what it may stop on, ask, defer and report
// alone
declare const scope: Parameters<Work<string, number, unknown>>[1]
const ping: Work<string, number> = (id) => id.length
const counting: Work<string, number, number> = (id, { progress }) => (progress(1), id.length)

// holds: work.no-progress-unneeded
export const progressless = [
  ping('u1', { signal: scope.signal, ask: scope.ask, defer: scope.defer, defect: scope.defect }),
  // @ts-expect-error work that declares progress is handed somewhere to report it
  counting('u1', { signal: scope.signal, ask: scope.ask, defer: scope.defer, defect: scope.defect }),
  counting('u1', {
    signal: scope.signal,
    ask: scope.ask,
    defer: scope.defer,
    defect: scope.defect,
    progress: () => {},
  }),
  state<{ data: { id: string } }>()({
    data: { id: '' },
    loads: (load) => ({
      plain: load({
        work: (_input, { progress }) => {
          // @ts-expect-error there is no progress to report, so nothing is called
          progress(1)
          // @ts-expect-error and what stands for it is nothing, not a value of every type
          const leaked: string = progress
          return leaked
        },
        done: () => {},
      }),
      none: load({
        work: (_input, { progress }) => {
          const none: undefined = progress
          return none
        },
        done: () => {},
      }),
    }),
    run: (run) =>
      run({
        work: (_input, { progress }) => {
          // @ts-expect-error nor in a run
          progress(1)
          // @ts-expect-error nor is it anything a run could use
          const leaked: string = progress
          return leaked
        },
      }),
  }),
]

// Without args, run, write and holds pass undefined into work/acquire; done and release cannot widen Out/Held
// holds: work.value-in-value-out
export const unargued = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      // @ts-expect-error without args, run work receives undefined, not a number
      run({ work: async (wrong: number) => wrong + 1 }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) =>
      // @ts-expect-error without args, write work receives undefined, not a number
      write({ work: async (wrong: number) => wrong + 1, done: () => {} }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    holds: (hold) => ({
      // @ts-expect-error without args, acquire receives undefined, not a number
      h: hold({ acquire: (wrong: number) => wrong + 1, release: () => {} }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error without args, load work receives undefined, not a number
      bad: load({ work: async (wrong: number) => wrong + 1, done: () => {} }),
    }),
  }),
  state<{ data: { n: number }; calls: { go: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      // @ts-expect-error nor does the work of a call that is called with nothing
      go: single({ work: async (wrong: number) => wrong + 1, done: () => {} }),
    }),
  }),
  state<{ data: { n: number }; calls: { go: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error whether it says what it gives or its done does
    loads: (load) => ({ bad: load({ work: fetchedBy, done: users }) }),
    calls: ({ single }) => ({
      // @ts-expect-error of a call too
      go: single({ work: fetchedBy, done: users }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    holds: (hold) => ({
      h: hold({
        acquire: () => 1,
        // @ts-expect-error release receives what acquire returned, not a string
        release: (wrong: string) => void wrong.length,
      }),
    }),
  }),
]

// What its `args` makes has to have something in common with what it takes, though each field of that may be left out
declare const page: (of: { limit?: number }) => Promise<number>
declare const pageLength: (outcome: Outcome<number>) => void
// holds: work.value-in-value-out
export const handedNothingInCommon = [
  state<{ data: { n: number }; calls: { one: 'single'; each: 'each'; any: 'many' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({ args: () => ({ limit: 1 }), work: page, done: pageLength }),
      none: load({ args: () => (flag ? {} : null), work: page, done: pageLength }),
    }),
    holds: (hold) => ({
      it: hold({ args: () => ({ limit: 1 }), acquire: page, release: () => {} }),
      again: hold({
        from: ['n'],
        args: ({ n }) => ({ limit: n }),
        acquire: page,
        update: (_page, of) => void of.limit,
        release: () => {},
      }),
    }),
    calls: ({ single, each, many }) => ({
      one: single({ args: () => ({ limit: 1 }), work: page, done: pageLength }),
      each: each({ args: () => ({ limit: 1 }), work: page, done: pageLength }),
      any: many({ args: () => ({}), work: page, done: pageLength }),
    }),
    run: (run) => run({ args: ({ n }) => ({ limit: n }), work: page, done: pageLength }),
    write: (write) => write({ args: ({ n }) => ({ limit: n }), work: page, done: pageLength }),
  }),
  state<{ data: { n: number }; calls: { one: 'single'; each: 'each'; any: 'many' } }>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error a call takes no `limti`
      one: single({ args: () => ({ limti: 1 }), work: page, done: pageLength }),
      // @ts-expect-error one for each key
      each: each({ args: () => ({ limti: 1 }), work: page, done: pageLength }),
      // @ts-expect-error nor one of many
      any: many({ args: () => ({ limti: 1 }), work: page, done: pageLength }),
    }),
    // @ts-expect-error nor a run
    run: (run) => run({ args: ({ n }) => ({ limti: n }), work: page, done: pageLength }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error nor a write
    write: (write) => write({ args: ({ n }) => ({ limti: n }), work: page, done: pageLength }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error nor a load
      it: load({ args: () => ({ limti: 1 }), work: page, done: pageLength }),
      // @ts-expect-error of what the data has
      read: load({ from: ['n'], args: ({ n }) => ({ limti: n }), work: page, done: pageLength }),
      // @ts-expect-error nor does it take a text
      text: load({ args: () => name, work: page, done: pageLength }),
    }),
    holds: (hold) => ({
      // @ts-expect-error nor a hold
      it: hold({ args: () => ({ limti: 1 }), acquire: page, release: () => {} }),
      again: hold({
        from: ['n'],
        args: ({ n }) => ({ limti: n }),
        // @ts-expect-error that is updated
        acquire: page,
        update: () => {},
        release: () => {},
      }),
    }),
  }),
  state<{ data: { n: number } }, never, { GET: { args: string; answer: string } }>()({
    data: { n: 0 },
    answers: (answer) => ({
      // @ts-expect-error nor a `prepare`
      GET: answer({ prepare: () => ({ limti: 1 }), work: page, done: (outcome) => String(outcome.ok) }),
    }),
  }),
]

// An `args` that makes either of several things hands the work any of them, and none of what asks for nothing
declare const eitherPage: { page: number } | { all: true } | string | null | undefined | false
declare const echoed: <T>(of: T) => Promise<T>
declare const pagesOf: (outcome: Outcome<{ page: number } | { all: true } | string>) => void
// holds: work.value-in-value-out
export const selectedEither = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      generic: load({ args: () => eitherPage, work: echoed, done: pagesOf }),
      place: load({ args: () => eitherPage, work: async (of) => of, done: pagesOf }),
      read: load({ from: ['n'], args: ({ n }) => (n ? { page: n } : 'all'), work: async (of) => of, done: pagesOf }),
    }),
    follows: (follow) => ({ it: follow({ feature: 'pages', view: 'one', args: () => eitherPage, updated: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error it may be no text
      text: load({ args: () => eitherPage, work: async (of: string) => of, done: () => {} }),
      // @ts-expect-error and what comes of each is what the `done` takes
      one: load({ args: () => eitherPage, work: async (of) => of, done: (_one: Outcome<string>) => {} }),
      // @ts-expect-error a promise is no part of a step
      later: load({ args: async () => eitherPage, work: async (of) => of, done: () => {} }),
    }),
  }),
]

// What work gave is typed as what its promise settles with, in every form that is handed an outcome
type Reading = { data: { n: number; ids: string[] }; calls: { one: 'single'; keyed: { each: string }; many: 'many' } }
type ReadingAsks = { Plain: { answer: number }; Prepared: { answer: number } }
const reading = state<Reading, never, ReadingAsks>()
// holds: work.result-is-awaited
export const awaited = <T>(read: () => T) =>
  reading({
    data: { n: 0, ids: [] },
    run: (run) =>
      run({ work: () => read(), done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)) }),
    write: (write) =>
      write({ work: () => read(), done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)) }),
    loads: (load) => ({
      first: load({ work: () => read(), done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)) }),
      every: load({
        each: 'ids',
        work: () => read(),
        done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)),
      }),
    }),
    calls: ({ single, each, many }) => ({
      one: single({ work: () => read(), done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)) }),
      keyed: each({ work: () => read(), done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)) }),
      many: many({ work: () => read(), done: (outcome) => void (outcome.ok && (outcome.value satisfies Awaited<T>)) }),
    }),
    answers: (answer) => ({
      Plain: answer({
        work: () => read(),
        done: (outcome) => {
          if (outcome.ok) outcome.value satisfies Awaited<T>
          return 0
        },
      }),
      Prepared: answer({
        prepare: () => 1,
        work: () => read(),
        done: (outcome) => {
          if (outcome.ok) outcome.value satisfies Awaited<T>
          return 0
        },
      }),
    }),
  })
// holds: work.result-is-awaited
export const nested = ids({
  data,
  run: (run) =>
    run<Promise<number>>({
      work: async () => 1,
      done: (outcome) => {
        if (!outcome.ok) return
        outcome.value satisfies number
        // @ts-expect-error it is the number, and no promise of one
        void outcome.value.then
      },
    }),
})
type Told = {
  data: { n: number }
  calls: { given: { single: string }; called: { single: string }; passed: { single: string } }
}
// holds: work.result-is-awaited
export const toldOf = state<Told, never, { GET: { answer: number }; PUT: { answer: number } }>()({
  data: { n: 0 },
  // What a program says its work gives is what its `done` is handed, in each way to say so
  calls: ({ single }) => ({
    given: single<string, number, boolean>({
      args: (text) => text.length,
      work: async (length) => length > 1,
      done: (outcome) => void (outcome.ok && (outcome.value satisfies boolean)),
    }),
    called: single<string, number>({
      work: async (text) => text.length,
      done: (outcome) => void (outcome.ok && outcome.value.toFixed()),
    }),
    // And what its `args` make of what it was called with is what work that is generic in it gives
    passed: single({ args: (name) => ({ name }), work: same, done: named }),
  }),
  run: (run) =>
    run<number, string>({
      args: ({ n }) => n,
      work: async (n) => `${n}`,
      done: (outcome) => void (outcome.ok && outcome.value.trim()),
    }),
  answers: (answer) => ({
    GET: answer<'GET', string>({
      work: async () => 'a',
      done: (outcome) => (outcome.ok ? outcome.value.length : 0),
    }),
    PUT: answer<'PUT', number, string>({
      prepare: () => 1,
      work: async (n) => `${n}`,
      done: (outcome) => (outcome.ok ? outcome.value.length : 0),
    }),
  }),
})

// An outcome a program makes or passes on is of what it holds, for a program written for any
export const gave = <T>(value: T): Outcome<T> => ({ ok: true, value })
export const mapped = <T, U>(outcome: Outcome<T>, by: (value: T) => U): Outcome<U> =>
  outcome.ok ? { ok: true, value: by(outcome.value) } : outcome

// Work generic in what it gives says nothing of it, and a `done` that says it is held to it as work that does is
declare const fetched: <T>() => Promise<T>
declare const kept: <T>() => T
declare const keptFor: <T>(input: unknown) => T
declare const fetchedFor: <T>(input: unknown) => Promise<T>
declare const fetchedBy: <T>(input: number) => Promise<T>
type User = { id: string }
const users = (outcome: Outcome<User>) => (outcome.ok ? { data: { n: outcome.value.id.length } } : undefined)
export const said = reading({
  data: { n: 0, ids: [] },
  loads: (load) => ({
    fetched: load({ work: fetched, done: users }),
    kept: load({ work: kept, done: users }),
    given: load({ from: ['ids'], args: ({ ids }) => ids.length, work: fetchedFor, done: users }),
    each: load({ each: 'ids', work: fetchedFor, done: users }),
  }),
  calls: ({ single, each, many }) => ({
    one: single({ work: fetched, done: users }),
    keyed: each({ work: kept, done: users }),
    many: many({ args: () => 1, work: fetchedFor, done: users }),
  }),
})
/** Generic in what both say: its `done` is handed what a `T` settles with. */
export const paired = <T>(work: () => T, done: (outcome: Outcome<Awaited<T>>) => void) =>
  ids({ data, loads: (load) => ({ it: load({ work, done }) }) })
export const pairedLater = paired(
  async () => 1,
  (outcome) => void (outcome.ok && outcome.value.toFixed()),
)
// What it says may be wider than what the work gives, may be a record, and may have no field that has to be there
declare const list: <T>() => T[]
declare const setting: <T extends string>() => T
declare const settingFor: <T extends string>(input: unknown) => T
declare const row: <T extends User>() => T
interface Comparable {
  valueOf(): string | number
}
declare class Titled {
  // oxlint-disable-next-line unicorn/no-thenable -- what no `then` can be asked of
  private then: string
  title: string
}
declare const frozen: <T>() => Readonly<T>
declare const later: <T>() => T | Promise<T>
declare const some: <T>() => Partial<T>
declare const zeros: <K extends string>() => Record<K, number>
declare const zerosLater: <K extends string>() => Promise<Record<K, number>>
declare const usersBy: <K extends string>() => Record<K, User>
declare const someBy: <K extends string>() => Partial<Record<K, User>>
declare const mixed: () => number | Promise<string>
declare const mixedNone: () => number | null | Promise<string>
declare const mixedNothing: () => void | Promise<string>
declare const records: (outcome: Outcome<Record<string, number>>) => void
declare const named: (outcome: Outcome<{ name?: string }>) => void
declare const listed: <T extends object>(input: unknown) => Promise<T>
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
declare const table: <V>() => Promise<Record<string, V>>
declare const tableOf: <K extends string, V>() => Promise<Record<K, V>>
declare const tableAny: <K extends string>() => Promise<Record<K, unknown>>
type Kept = { id: string; secret: string }
declare const without: <K extends keyof Kept>() => Omit<Kept, K>
declare const parsed: <T extends Json>() => Promise<T>
declare const parsedText: <T extends Record<string, string>>() => Promise<T>
declare const orNull: <T>() => Promise<T | null>
declare const rowOrNone: <T extends object | null>() => Promise<T>
declare const rowsLater: <T>() => T[] | Promise<T[]>
declare const tableSoon: <V>() => Record<string, V> | Promise<Record<string, V>>
declare const readers: <T>() => Promise<{ [K in keyof T]: () => T[K] }>
declare const same: <T>(input: T) => T
declare const sameLater: <T>(input: T) => Promise<T>
declare const sameSoon: <T>(input: T) => T | Promise<T>
declare const wrapped: <T>(input: T) => Promise<{ it: T }>
declare const copied: <T>() => { [K in keyof T]: T[K] } | Promise<{ [K in keyof T]: T[K] }>
declare const someOrCount: <T>() => Partial<T> | Promise<number>
declare const someOrCountFor: <T>(input: unknown) => Partial<T> | Promise<number>
declare const copyOf: <T extends object>(input: T) => Promise<Readonly<T>>
declare const partOf: <T extends object>(input: T) => Promise<Partial<T>>
declare const answered: <K extends keyof Answers>(name: K) => Promise<Answers[K]>
type Answers = { user: User; none: null; job: Cancellable }
declare const fieldOf: <T extends { at: unknown }>(input: T) => Promise<T['at']>
declare const copiedOrCount: <T>() => { [K in keyof T]: T[K] } | Promise<number>
declare const firstOf: <T>(input: readonly T[]) => Promise<T>
/** What only may have a name or an address. */
interface Profile {
  name?: string
  email?: string
}
export const wider = reading({
  data: { n: 0, ids: [] },
  calls: ({ single, each, many }) => ({
    one: single({
      work: async (_none, { signal }) => (signal.aborted ? 0 : 1),
      done: (outcome: Outcome<{}>) => (outcome.ok ? { data: { n: outcome.value.toString().length } } : undefined),
    }),
    keyed: each({
      args: () => 1,
      work: async (_n: number): Promise<number | null> => null,
      done: (outcome: Outcome<number | string | null>) => void outcome,
    }),
    many: many({ args: () => 1, work: () => 1, done: (outcome: Outcome<{}>) => void outcome }),
    // What `args` hand work that is generic in it is what that gives
    same: single({ args: () => ({ id: 'a' }), work: same, done: users }),
    sameLater: each({ args: () => ({ id: 'a' }), work: sameLater, done: users }),
    whateverFor: single({ args: () => 1, work: fetchedFor, done: anything }),
    whateverCalled: single({ work: fetchedFor, done: anything }),
    // Though it takes that as it was called with, where there are none
    called: many({ work: sameLater, done: (outcome: Outcome<undefined>) => void outcome }),
  }),
  loads: (load) => ({
    either: load({ work: mixed, done: (outcome: Outcome<number | string>) => void outcome }),
    none: load({ work: mixedNone, done: (outcome: Outcome<number | null | string>) => void outcome }),
    nothing: load({ work: mixedNothing, done: (outcome: Outcome<void | string>) => void outcome }),
    any: load({ work: list, done: anything }),
    // A list has nothing in common with something that only may have a name, and is one of what this may be handed
    listOr: load({ work: list, done: (outcome: Outcome<{ name?: string } | User[]>) => void outcome }),
    anyText: load({ work: setting, done: anything }),
    some: load({ work: some, done: (outcome: Outcome<{ id?: string }>) => void outcome }),
    // Work generic in its keys gives those that its `done` says
    keys: load({ work: zeros, done: (outcome: Outcome<{ a: number; b: number }>) => void outcome }),
    keysOf: load({ work: usersBy, done: (outcome: Outcome<{ a: User; b: User }>) => void outcome }),
    keysMaybe: load({ work: someBy, done: (outcome: Outcome<{ a?: User; b?: User }>) => void outcome }),
    keysLater: load({ work: zerosLater, done: (outcome: Outcome<{ a: number; b: number }>) => void outcome }),
    // A `then` that is no function is a field as any other
    named: load({ work: later, done: (outcome: Outcome<{ then: string }>) => void outcome }),
    namedMaybe: load({ work: later, done: (outcome: Outcome<{ then?: string }>) => void outcome }),
    namedDeep: load({ work: later, done: (outcome: Outcome<{ then: { at: number } }>) => void outcome }),
    // One that may be handed nothing takes that at once or later too
    orNothing: load({ work: later, done: (outcome: Outcome<User | void>) => void outcome }),
    // And what gives a copy
    frozen: load({ work: frozen, done: (outcome: Outcome<{ n: number } | void>) => void outcome }),
    unfollowed: load({ work: fetched, done: (outcome: Outcome<{ then?: undefined; n: number }>) => void outcome }),
    record: load({ from: ['ids'], args: ({ ids }) => ids, work: listed, done: records }),
    optional: load({ from: ['ids'], args: ({ ids }) => ids, work: listed, done: named }),
    // What a table holds may be any too, or be held to data
    table: load({ work: table, done: (outcome: Outcome<Record<string, User>>) => void outcome }),
    tableOf: load({ work: tableOf, done: (outcome: Outcome<{ a: number }>) => void outcome }),
    tableAny: load({ work: tableAny, done: (outcome: Outcome<{ a: unknown }>) => void outcome }),
    without: load({ work: without, done: (outcome: Outcome<Omit<Kept, 'secret'>>) => void outcome }),
    parsed: load({ work: parsed, done: (outcome: Outcome<User>) => void outcome }),
    // A `T` that is held to something is any of that, and what is said is
    parsedMaybe: load({ work: parsed, done: (outcome: Outcome<{ id?: string }>) => void outcome }),
    parsedAny: load({ work: parsed, done: (outcome: Outcome<Record<string, any>>) => void outcome }),
    row: load({ work: rowOrNone, done: something }),
    rowAny: load({ work: rowOrNone, done: (outcome: Outcome<Record<string, any>>) => void outcome }),
    rows: load({ work: rowsLater, done: (outcome: Outcome<User[]>) => void outcome }),
    // What a table holds is found though it may be given at once, and where each of its fields is made of one that is
    tableSoon: load({ work: tableSoon, done: (outcome: Outcome<Record<string, User>>) => void outcome }),
    readers: load({ work: readers, done: (outcome: Outcome<{ a: () => string }>) => void outcome }),
    copied: load({ work: copied, done: named }),
    copiedAll: load({ work: copied, done: (outcome: Outcome<Record<string, number>>) => void outcome }),
    // A promise of something else beside it settles with one of these
    someOrCount: load({ work: someOrCount, done: anything }),
    someOrCountAny: load({ work: someOrCount, done: (outcome: Outcome<any>) => void outcome }),
    someOrCountFor: load({ args: () => 1, work: someOrCountFor, done: (outcome: Outcome<unknown>) => void outcome }),
    // With `args` too, a promise of what may be anything is of what is said
    whateverFor: load({ args: () => 1, work: fetchedFor, done: anything }),
    // What `args` hand work that is generic in it is what that gives, or gives in part or in more
    same: load({ args: () => ({ id: 'a' }), work: same, done: users }),
    sameAny: load({ args: () => ({ id: 'a' }), work: same, done: anything }),
    sameLater: load({ args: () => ({ id: 'a' }), work: sameLater, done: users }),
    sameSoon: load({ args: () => ({ id: 'a' }), work: sameSoon, done: users }),
    wrapped: load({ args: () => 1, work: wrapped, done: (outcome: Outcome<{ it: number }>) => void outcome }),
    firstOf: load({ from: ['ids'], args: ({ ids }) => ids, work: firstOf, done: text }),
    // As is a copy or a part of it, and what is found by it
    copyOf: load({ args: () => ({ name: 'a' }), work: copyOf, done: named }),
    partOf: load({ args: () => ({ name: 'a' }), work: partOf, done: named }),
    answered: load({ args: () => 'user' as const, work: answered, done: users }),
    // However its `done` says the outcome
    maybeTold: load({ work: fetched, done: (outcome?: Outcome<User>) => void outcome }),
    fieldsTold: load({ work: fetched, done: (outcome: { ok: boolean; value?: User }) => void outcome }),
    fieldsSame: load({
      args: () => ({ id: 'a' }),
      work: sameLater,
      done: (outcome: { ok: boolean; value?: User }) => void outcome,
    }),
    failedTold: load({ work: fetched, done: (outcome: { ok: boolean }) => void outcome }),
    parsedText: load({ work: parsedText, done: (outcome: Outcome<{ id: string }>) => void outcome }),
    // One generic in all it gives is of whatever is said, though a promise of anything would pass for these
    whatever: load({ work: fetched, done: anything }),
    object: load({ work: fetched, done: something }),
    fields: load({ work: fetched, done: (outcome: Outcome<Record<string, any>>) => void outcome }),
    orNull: load({ work: orNull, done: (outcome: Outcome<{} | null>) => void outcome }),
  }),
})
declare const promised: (outcome: Outcome<Promise<number>>) => void
declare const text: (outcome: Outcome<string>) => void
declare const anything: (outcome: Outcome<{}>) => void
declare const something: (outcome: Outcome<object>) => void
declare const promisedAny: (outcome: Outcome<Promise<any>>) => void
type Cancellable = Promise<number> & { cancel(): void }
declare const cancellable: () => Cancellable
/** Calls what it is given a little later, so what that gives is what its promise settles with, and is followed. */
declare const lazily: <T>(make: () => T) => () => Promise<T>
declare const cancelled: (outcome: Outcome<Cancellable>) => void
declare const thenable: () => { then(done: (value: number) => void): void; id: string }
declare const thenabled: (outcome: Outcome<{ then(done: (value: number) => void): void; id: string }>) => void
declare const cancel: (outcome: Outcome<{ cancel(): void }>) => void
declare const found: (input: number) => Promise<string | undefined>
declare const maybeJob: () => Cancellable | { cancel(): void }
declare const profiles: (outcome: Outcome<Profile[]>) => void
declare const cachedOrNone: () => User | Promise<User | null>
declare const cachedOther: () => User | Promise<{ name: number }>
declare const cachedAny: () => User | Promise<unknown>
declare const orNone: <T>() => T | Promise<undefined>
declare const tableOrNone: <V>() => Record<string, V> | Promise<undefined>
declare const tableOrJob: <V>() => Record<string, V> | Cancellable
declare const oneOrOther: (() => string) | (() => Promise<null>)
/** What is followed though the compiler sees no promise in it: its `then` takes one callback and gives nothing. */
declare class Query<T> {
  // oxlint-disable-next-line unicorn/no-thenable -- one that is followed is what this is of
  then(done: (rows: T) => void): void
  cancel(): void
}
declare const queried: () => Query<unknown>
/** A helper that is told what its `done` says has to have its work say so. */
export const helping = <T>(done: (outcome: Outcome<T>) => void) =>
  state<{ data: { n: number } }>()({ data: { n: 0 }, loads: (load) => ({ told: load({ work: fetched<T>, done }) }) })
// holds: work.result-is-awaited
export const saidWrong = reading({
  data: { n: 0, ids: [] },
  loads: (load) => ({
    // @ts-expect-error a `done` is handed no promise, whatever it says
    generic: load({ work: fetched, done: promised }),
    // @ts-expect-error nor where its work says what it gives
    plain: load({ work: async () => 1, done: promised }),
    // @ts-expect-error nor is it handed text by work that gives a number
    other: load({ work: async () => 1, done: text }),
    // @ts-expect-error nor a promise with more to it
    more: load({ work: cancellable, done: cancelled }),
    // @ts-expect-error nor one that work which may give anything is said to
    genericMore: load({ work: kept, done: cancelled }),
    // @ts-expect-error with `args` too
    genericGiven: load({ from: ['ids'], args: ({ ids }) => ids, work: keptFor, done: cancelled }),
    // @ts-expect-error nor what only may be followed
    genericMaybe: load({ work: kept, done: (outcome: Outcome<{ then?: () => void }>) => void outcome }),
    // @ts-expect-error nor what may be a function, though it is not said to be one
    genericObject: load({ work: kept, done: (outcome: Outcome<{ then: object }>) => void outcome }),
    // @ts-expect-error nor one that is made with `new`
    genericNew: load({ work: kept, done: (outcome: Outcome<{ then: new () => User }>) => void outcome }),
    // @ts-expect-error nor what only the promise has
    only: load({ work: cancellable, done: cancel }),
    // @ts-expect-error with `args` too
    onlyGiven: load({ from: ['ids'], args: ({ ids }) => ids.length, work: cancellable, done: cancel }),
    // @ts-expect-error or may have, though what is handed is told apart from that by nothing
    onlyMaybe: load({ work: cancellable, done: (outcome: Outcome<{ cancel?(): void }>) => void outcome }),
    // @ts-expect-error nor may what it says have nothing in common with what the work gives
    unlike: load({ work: async () => ({ data: 1 }), done: named }),
    // @ts-expect-error whether that is an object or not
    unlikeText: load({ work: async () => 'x', done: named }),
    // @ts-expect-error nor be said an object where all it gives is text, of whatever kind
    limited: load({ work: setting, done: users }),
    // @ts-expect-error with `args` too
    limitedGiven: load({ from: ['ids'], args: ({ ids }) => ids, work: settingFor, done: users }),
    // @ts-expect-error nor what has a `then` that is no function
    limitedThen: load({ work: setting, done: (outcome: Outcome<{ then: string; id: string }>) => void outcome }),
    // @ts-expect-error nor what has one that is not for others
    limitedPrivate: load({ work: setting, done: (outcome: Outcome<Titled>) => void outcome }),
    // @ts-expect-error nor may it say what text and numbers have in common of work that gives neither
    common: load({ work: () => ({ q: 1 }), done: (outcome: Outcome<Comparable>) => void outcome }),
    // @ts-expect-error nor a list where it gives a row
    limitedRow: load({ work: row, done: (outcome: Outcome<User[]>) => void outcome }),
    // @ts-expect-error nor one that a promise settles with, which is followed too
    twice: load({ work: lazily(cancellable), done: cancel }),
    // @ts-expect-error with `args` too
    twiceGiven: load({ from: ['ids'], args: ({ ids }) => ids.length, work: lazily(cancellable), done: cancel }),
    // @ts-expect-error whatever that is said to be
    twiceSome: load({ work: lazily(async () => null), done: (outcome: Outcome<{}>) => void outcome }),
    // @ts-expect-error and for any object
    twiceObject: load({ work: lazily(cancellable), done: (outcome: Outcome<object>) => void outcome }),
    // @ts-expect-error nor may it say what may be a promise of anything
    maybe: load({ work: kept, done: (outcome: Outcome<string | Promise<any>>) => void outcome }),
    // @ts-expect-error nor what else can be followed
    followed: load({ work: thenable, done: thenabled }),
    // @ts-expect-error nor may work that gives nothing be said to give something
    nothing: load({ work: async () => {}, done: (outcome: Outcome<{}>) => void (outcome.ok && outcome.value) }),
    // @ts-expect-error nor a number be said an object where it is said
    inline: load({ work: async () => 1, done: (outcome: Outcome<object>) => void (outcome.ok && outcome.value) }),
    // @ts-expect-error nor a promise of what may be anything
    loose: load({ work: fetched, done: promisedAny }),
    // @ts-expect-error nor may it say what the promise is, where what that gives is not
    missing: load({ from: ['ids'], args: ({ ids }) => ids.length, work: found, done: anything }),
    // @ts-expect-error which goes for an object
    number: load({ work: async () => 1, done: something }),
    // @ts-expect-error and with `args`, where a promise is said
    given: load({ from: ['ids'], args: ({ ids }) => ids.length, work: fetchedFor, done: promised }),
    // @ts-expect-error nor what a promise of anything passes for, where that may be nothing
    orNothing: load({ work: orNull, done: anything }),
    // @ts-expect-error or is not known
    unknown: load({ work: async (): Promise<unknown> => null, done: something }),
    // @ts-expect-error however late it is
    unknownLater: load({ work: lazily(async (): Promise<unknown> => null), done: anything }),
    // @ts-expect-error nor what a promise passes for, beside something that is one
    besides: load({ work: maybeJob, done: cancel }),
    // @ts-expect-error nor what a promise settles with that may be one
    besidesLater: load({ work: lazily(maybeJob), done: cancel }),
    unlikeNone: load({
      // @ts-expect-error nor what it has nothing in common with, though it may be handed nothing too
      work: async () => ({ data: 1 }),
      done: (outcome: Outcome<{ name?: string } | null>) => void outcome,
    }),
    unlikeMissing: load({
      // @ts-expect-error or may find it missing
      work: async () => ({ data: 1 }),
      done: (outcome: Outcome<{ name?: string } | undefined>) => void outcome,
    }),
    unlikeNothing: load({
      // @ts-expect-error or that nothing is given
      work: async () => ({ data: 1 }),
      done: (outcome: Outcome<{ name?: string } | void>) => void outcome,
    }),
    // @ts-expect-error nor where that is in a list, though all it says need not be there
    unlikeListed: load({ work: async () => [1, 2], done: profiles }),
    // @ts-expect-error or where the list is given at once
    unlikeRows: load({ work: () => [1, 2], done: profiles }),
    // @ts-expect-error with `args` too
    unlikeGiven: load({ from: ['ids'], args: ({ ids }) => ids.length, work: async (n) => [n], done: profiles }),
    unlikeField: load({
      // @ts-expect-error or in a field of what it gives
      work: async () => ({ id: 1, owner: 7 }),
      done: (outcome: Outcome<{ owner: Profile }>) => void outcome,
    }),
    unlikeEither: load({
      // @ts-expect-error or is one of what may be handed
      work: async () => 1,
      done: (outcome: Outcome<Profile | string>) => void outcome,
    }),
    // @ts-expect-error nor may what is given at once speak for what a promise of nothing settles with
    cachedOrNone: load({ work: cachedOrNone, done: named }),
    // @ts-expect-error or for one of something else
    cachedOther: load({ work: cachedOther, done: named }),
    // @ts-expect-error or of what is not known
    cachedAny: load({ work: cachedAny, done: anything }),
    // @ts-expect-error whether that has to be an object
    cachedObject: load({ work: cachedAny, done: something }),
    // @ts-expect-error or where what is given at once may be anything
    orNone: load({ work: orNone, done: anything }),
    // @ts-expect-error or a table of anything
    tableOrNone: load({ work: tableOrNone, done: (outcome: Outcome<Record<string, User>>) => void outcome }),
    // @ts-expect-error or where the promise has all that such a table is said to
    tableOrJob: load({ work: tableOrJob, done: (outcome: Outcome<Record<string, () => void>>) => void outcome }),
    // @ts-expect-error or where all it says may be missing, though the compiler finds a `T` of nothing
    someOrCount: load({ work: someOrCount, done: named }),
    // @ts-expect-error with `args` too
    someOrCountFor: load({ args: () => 1, work: someOrCountFor, done: records }),
    // @ts-expect-error or is any table of what its `T` says
    copiedOrCount: load({ work: copiedOrCount, done: records }),
    // @ts-expect-error nor may work be said to give another thing than its `args` hand it
    same: load({ args: () => ({ id: 1 }), work: same, done: users }),
    // @ts-expect-error or than a promise of that settles with
    sameLater: load({ args: () => ({ id: 1 }), work: sameLater, done: users }),
    // @ts-expect-error whatever a promise of it passes for
    sameObject: load({ args: () => 1, work: sameLater, done: something }),
    // @ts-expect-error nor may a copy of that, though all its `done` says may be missing
    copyOf: load({ args: () => ({ name: 1 }), work: copyOf, done: named }),
    // @ts-expect-error or part of one
    partOf: load({ from: ['n'], args: ({ n }) => ({ name: n }), work: partOf, done: named }),
    // @ts-expect-error nor what is found by what it is handed, where that is nothing
    answered: load({ args: () => 'none' as const, work: answered, done: anything }),
    // @ts-expect-error or is a promise with more to it
    answeredJob: load({ args: () => 'job' as const, work: answered, done: cancel }),
    // @ts-expect-error nor a field of what it is handed
    fieldOf: load({ args: () => ({ at: null }), work: fieldOf, done: anything }),
    // @ts-expect-error nor is a `done` told less where it says its outcome in another way: as one there may not be
    maybeTold: load({ work: someOrCount, done: (outcome?: Outcome<{ name?: string }>) => void outcome }),
    // @ts-expect-error as one beside another thing
    orTold: load({ work: someOrCount, done: (outcome: Outcome<{ name?: string }> | null) => void outcome }),
    // @ts-expect-error or as what an outcome has
    fieldsTold: load({ work: someOrCount, done: (outcome: { ok: boolean; value?: Profile }) => void outcome }),
    // @ts-expect-error in each of its two
    bothTold: load({ work: someOrCount, done: (told: { ok: true; value: Profile } | { ok: false }) => void told }),
    copyTold: load({
      args: () => ({ name: 1 }),
      // @ts-expect-error where what it is handed is a copy too
      work: copyOf,
      done: (told: { ok: true; value: Profile } | { ok: false }) => void told,
    }),
    // @ts-expect-error nor is one of a promise that says it so
    promiseTold: load({ work: kept, done: (outcome?: Outcome<Promise<number>>) => void outcome }),
    // @ts-expect-error nor may one work speak for another that is given in its place
    oneOrOther: load({ work: oneOrOther, done: anything }),
    // @ts-expect-error nor what cancels speak for what it is followed to
    queried: load({ work: queried, done: cancel }),
  }),
  calls: ({ single, each, many }) => ({
    // @ts-expect-error a `done` is handed no promise, whatever it says
    one: single({ work: fetched, done: promised }),
    // @ts-expect-error nor where its work says what it gives
    keyed: each({ args: () => 1, work: async () => 1, done: promised }),
    // @ts-expect-error nor is it handed text by work that gives a number
    many: many({ work: async () => 1, done: text }),
    // @ts-expect-error nor a promise of what may be anything
    loose: single({ args: () => 1, work: fetchedFor, done: promisedAny }),
    // @ts-expect-error nor may it say what the promise is, where what that gives is not
    missing: single({ args: () => 1, work: found, done: anything }),
    // @ts-expect-error which goes for an object
    number: single({ work: async () => 1, done: something }),
    // @ts-expect-error nor a promise with more to it
    more: single({ work: cancellable, done: cancelled }),
    // @ts-expect-error with `args` too
    moreGiven: single({ args: () => 1, work: cancellable, done: cancelled }),
    // @ts-expect-error nor be said an object where all it gives is text, of whatever kind
    limited: single({ work: setting, done: users }),
    // @ts-expect-error nor one that work which may give anything is said to
    genericMore: single({ work: kept, done: cancelled }),
    // @ts-expect-error with `args` too
    genericGiven: single({ args: () => 1, work: keptFor, done: cancelled }),
    // @ts-expect-error nor what only the promise has
    only: single({ work: cancellable, done: cancel }),
    // @ts-expect-error with `args` too
    onlyGiven: many({ args: () => 1, work: cancellable, done: cancel }),
    // @ts-expect-error nor may a promise of a number be said to settle with fields, though all may be missing
    someOrCountFor: single({ args: () => 1, work: someOrCountFor, done: named }),
    // @ts-expect-error nor may work be said to give another thing than its `args` hand it
    same: single({ args: () => ({ id: 1 }), work: same, done: users }),
    // @ts-expect-error or than it was called with
    called: many({ work: sameLater, done: users }),
    // @ts-expect-error nor may a copy of what its `args` hand it, though all its `done` says may be missing
    copyOf: single({ args: () => ({ name: 1 }), work: copyOf, done: named }),
    // @ts-expect-error nor what is found by that, where it is nothing
    answered: many({ args: () => 'none' as const, work: answered, done: anything }),
    // @ts-expect-error nor may work that gives nothing be said to give something
    nothing: single({ work: async () => {}, done: (outcome: Outcome<{}>) => void (outcome.ok && outcome.value) }),
    nothingGiven: single({
      args: () => 1,
      // @ts-expect-error with `args` too, where what is done is a block
      work: async (_n) => {},
      done: (outcome: Outcome<{}>) => {
        if (outcome.ok) outcome.value.toString()
      },
    }),
    nothingHeld: single({
      // @ts-expect-error and without, where what is done looks at its state
      work: async (_none) => {},
      done: (outcome: Outcome<{}>, { data }) => {
        if (outcome.ok && data.n === 0) outcome.value.toString()
      },
    }),
  }),
})

// Work may settle with a value or a promise of one, which is followed as any is: what a `done` is handed is neither
// typed as that promise nor said to be what only the promise is
declare const cachedUser: () => User | Promise<User | null>
const settledUser = lazily(cachedUser)
// holds: work.result-is-awaited
export const settledWith = state<{ data: { n: number }; calls: { go: 'single' } }>()({
  data: { n: 0 },
  write: (write) =>
    write({
      work: settledUser,
      done: (outcome) => {
        if (!outcome.ok) return
        const value: User | null = outcome.value
        // @ts-expect-error it may be `null`, which the promise settles with
        void value.id
      },
    }),
  loads: (load) => ({
    inferred: load({
      work: settledUser,
      done: (outcome) => {
        if (!outcome.ok) return
        const value: User | null = outcome.value
        // @ts-expect-error it may be `null`, which the promise settles with
        void value.id
      },
    }),
    // @ts-expect-error nor is that something
    said: load({ work: settledUser, done: anything }),
    // @ts-expect-error nor what only the promise has
    only: load({ work: lazily(maybeJob), done: (outcome: Outcome<{ cancel(): void }>) => void outcome }),
  }),
  calls: ({ single }) => ({
    // @ts-expect-error which goes for a call
    go: single({ work: settledUser, done: anything }),
  }),
})
export const answeredWith = state<
  { data: { n: number } },
  { type: 'GO' },
  { GET: { answer: string; refuses: 'none' } }
>()({
  data: { n: 0 },
  answers: (answer) => ({
    GET: answer({
      work: settledUser,
      done: (outcome, { refuse }) => {
        if (!outcome.ok || !outcome.value) return refuse('none', 'there is none')
        const value: User = outcome.value
        return value.id
      },
    }),
  }),
})

// Work may give either of two promises, one of which is a promise of what the other is besides: of what may be
// cancelled, and of a download that may be, which is followed too and has no `cancel` once it is
declare const jobOrDownload: () => Promise<{ cancel(): void }> | Promise<Cancellable>
declare const jobOrSoon: (input: number) => Promise<{ cancel(): void }> | Cancellable
declare const jobOrMore: () => Promise<{ cancel(): void }> | Promise<{ cancel(): void; id: string }>
declare const counted: (outcome: Outcome<{ cancel(): void }>) => number
type Either = { data: { n: number }; calls: { go: 'single'; each: 'each' } }
// holds: work.result-is-awaited
export const eitherPromise = state<Either, never, { GET: { answer: number }; PUT: { answer: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    // Which is what a `done` may be handed, whatever it says
    more: load({ work: jobOrMore, done: cancel }),
    // @ts-expect-error the download is no job by when it is handed
    one: load({ work: jobOrDownload, done: cancel }),
    // @ts-expect-error with `args` too, where that is given at once
    given: load({ args: () => 1, work: jobOrSoon, done: cancel }),
    inferred: load({
      work: jobOrDownload,
      done: (outcome) => {
        if (!outcome.ok || typeof outcome.value === 'number') return
        outcome.value.cancel()
        // @ts-expect-error it is what each settles with, and has nothing that only a promise has
        void outcome.value.then
      },
    }),
  }),
  calls: ({ single, each }) => ({
    // @ts-expect-error which goes for a call
    go: single({ work: jobOrDownload, done: cancel }),
    // @ts-expect-error with `args` too
    each: each({ args: () => 1, work: jobOrSoon, done: cancel }),
  }),
  // @ts-expect-error and for a write
  write: (write) => write({ work: jobOrDownload, done: cancel }),
  answers: (answer) => ({
    // @ts-expect-error and for an answer
    GET: answer({ work: jobOrDownload, done: counted }),
    // @ts-expect-error with `prepare` too
    PUT: answer({ prepare: () => 1, work: jobOrSoon, done: counted }),
  }),
})
// holds: work.result-is-awaited
export const eitherRun = state<{ data: { n: number } }>()({
  data: { n: 0 },
  // @ts-expect-error and for a run, with `args` too
  run: (run) => run({ args: ({ n }) => n, work: jobOrSoon, done: cancel }),
})

// Work gives a promise only where there is something to wait for, and what its `done` is handed may be either
declare const socket: { close(): Promise<number> } | undefined
declare const flag: boolean
declare const save: () => Promise<number>
declare const cache: ReadonlyMap<string, User>
declare const absent: () => Promise<null>
declare const refused: () => true | Promise<false>
const sometimes = state<Either, never, { GET: { answer: number }; PUT: { answer: number } }>()
// holds: work.result-is-awaited
export const givenSometimes = sometimes({
  data: { n: 0 },
  run: (run) => run({ work: () => socket?.close() }),
  write: (write) =>
    write({
      work: () => (flag ? save() : undefined),
      done: (outcome) => (outcome.ok ? { data: { n: outcome.value ?? 0 } } : undefined),
    }),
  loads: (load) => ({
    closed: load({
      work: () => socket?.close(),
      done: (outcome) => (outcome.ok ? { data: { n: outcome.value ?? 0 } } : undefined),
    }),
    given: load({
      args: () => 1,
      work: (n) => (n ? save() : undefined),
      done: (outcome) => (outcome.ok ? { data: { n: outcome.value ?? 0 } } : undefined),
    }),
    // One promise that is another's beside a number settles with a number, whatever is said
    late: load({ work: (): number | Promise<Cancellable> => 1, done: anything }),
    query: load({ work: (): Query<never> => queried() as Query<never>, done: anything }),
  }),
  calls: ({ single, each }) => ({
    go: single({ work: () => socket?.close(), done: (outcome: Outcome<number | undefined>) => void outcome }),
    each: each({ args: () => 1, work: () => refused(), done: (outcome: Outcome<boolean>) => void outcome }),
  }),
  answers: (answer) => ({
    GET: answer({ work: () => socket?.close(), done: (outcome) => (outcome.ok ? (outcome.value ?? 0) : 0) }),
    PUT: answer({
      prepare: () => 1,
      work: (n) => (n ? save() : undefined),
      done: (outcome) => (outcome.ok ? (outcome.value ?? 0) : 0),
    }),
  }),
})
// holds: work.result-is-awaited
export const runSometimes = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run({
        work: () => {
          if (flag) return save()
        },
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run({
        work: () => cache.get('a') ?? absent(),
        done: (outcome) => {
          if (!outcome.ok) return
          const value: User | null = outcome.value
          // @ts-expect-error it may be `null`, which the promise settles with
          void value.id
        },
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) => run({ work: refused, done: (outcome: Outcome<boolean>) => void outcome }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error nor may its `done` say that it is always handed what there is to wait for
    run: (run) => run({ work: () => socket?.close(), done: (outcome: Outcome<number>) => void outcome }),
  }),
]

// Work may be either of two functions, whichever is at hand, and what its `done` is handed is what either gives
declare const works: { fetch: () => Promise<User>; peek: () => User }
declare const which: 'fetch' | 'peek'
declare const atHand: User | undefined
declare const fetchUser: () => Promise<User>
declare const cancelOrJob: (() => { cancel(): void }) | (() => Cancellable)
declare const cancelOrJobLater: (() => Promise<{ cancel(): void }>) | (() => Promise<Cancellable>)
declare const idOf: (outcome: Outcome<User>) => void
declare const countOrJob: (() => number) | (() => Promise<Cancellable>)
// holds: work.result-is-awaited
export const eitherWork = sometimes({
  data: { n: 0 },
  run: (run) => run({ work: atHand ? () => atHand : fetchUser }),
  write: (write) =>
    write({
      work: flag ? fetchUser : absent,
      done: (outcome) => {
        if (outcome.ok) outcome.value satisfies User | null
        // @ts-expect-error it may be `null`, which one of the two settles with
        if (outcome.ok) void outcome.value.id
      },
    }),
  loads: (load) => ({
    told: load({ work: works[which], done: idOf }),
    given: load({ args: () => 1, work: works[which], done: (outcome) => void (outcome.ok && outcome.value.id) }),
    counted: load({ work: countOrJob, done: lengthOf }),
    unlike: load({
      work: flag ? save : async () => 'none',
      done: (outcome) => void (outcome.ok && (outcome.value satisfies string | number)),
    }),
  }),
  calls: ({ single, each }) => ({
    go: single({ work: atHand ? () => atHand : () => fetchUser(), done: idOf }),
    each: each({
      args: () => 1,
      work: flag ? fetchUser : absent,
      done: (outcome: Outcome<User | null>) => void outcome,
    }),
  }),
  answers: (answer) => ({
    GET: answer({ work: flag ? () => 1 : save, done: (outcome) => (outcome.ok ? outcome.value : 0) }),
    PUT: answer({
      prepare: () => 1,
      work: flag ? () => 1 : save,
      done: (outcome: Outcome<number>) => (outcome.ok ? outcome.value : 0),
    }),
  }),
})
declare const anyOrCount: (() => Promise<{}>) | (() => Promise<{ name: number }>)
declare const profileOrCount: (() => Promise<Profile>) | (() => Promise<number>)
// holds: work.result-is-awaited
export const eitherWorkWrong = sometimes({
  data: { n: 0 },
  // @ts-expect-error one of the two may give no user
  run: (run) => run({ args: ({ n }) => n, work: flag ? fetchUser : absent, done: idOf }),
  // @ts-expect-error what one gives has a `cancel`, and what the other settles with has none
  write: (write) => write({ work: cancelOrJob, done: cancel }),
  loads: (load) => ({
    // @ts-expect-error for a load
    told: load({ work: cancelOrJob, done: cancel }),
    // @ts-expect-error with `args` too, where both give a promise
    given: load({ args: () => 1, work: cancelOrJobLater, done: cancel }),
    // @ts-expect-error nor does one that fits speak for the other, which passes for it
    counted: load({ work: anyOrCount, done: named }),
    // @ts-expect-error nor for one that gives nothing like it
    number: load({ work: profileOrCount, done: named }),
  }),
  calls: ({ single, each }) => ({
    // @ts-expect-error for a call
    go: single({ work: cancelOrJob, done: cancel }),
    // @ts-expect-error with `args` too
    each: each({ args: () => 1, work: cancelOrJobLater, done: cancel }),
  }),
  answers: (answer) => ({
    // @ts-expect-error for an answer
    GET: answer({ work: cancelOrJob, done: counted }),
    // @ts-expect-error with `prepare` too
    PUT: answer({ prepare: () => 1, work: cancelOrJobLater, done: counted }),
  }),
})

// Work written in place with what it is handed is read before its `done` is, whatever that says it takes
declare const lengthOf: (outcome: Outcome<number>) => void
declare const counts: (outcome: Outcome<number>) => number
type Lengths = { data: { n: number; at: string }; calls: { go: 'single'; each: 'each' } }
const lengths = state<
  Lengths,
  never,
  { GET: { args: string; answer: number }; PUT: { args: string; answer: number } }
>()
// holds: work.result-is-awaited
export const inPlace = lengths({
  data: { n: 0, at: 'a' },
  run: (run) => run({ work: async (_none, { signal }) => (signal.aborted ? 0 : 1), done: lengthOf }),
  write: (write) => write({ args: ({ at }) => at, work: async (at) => at.length, done: lengthOf }),
  loads: (load) => ({
    scoped: load({ work: async (_none, { signal }) => (signal.aborted ? 0 : 1), done: lengthOf }),
    given: load({ from: ['at'], args: ({ at }) => at, work: async (at) => at.length, done: lengthOf }),
  }),
  calls: ({ single, each }) => ({
    go: single({ work: async (_none, { signal }) => (signal.aborted ? 0 : 1), done: lengthOf }),
    each: each({ args: (_key, { at }) => at, work: async (at) => at.length, done: lengthOf }),
  }),
  answers: (answer) => ({
    GET: answer({ work: async (at) => at.length, done: counts }),
    PUT: answer({ prepare: (at) => at.length, work: async (n) => n + 1, done: counts }),
  }),
})
// holds: work.result-is-awaited
export const inPlaceWrong = lengths({
  data: { n: 0, at: 'a' },
  // @ts-expect-error it is handed text, where that says a number
  run: (run) => run({ work: async (_none, { signal }) => String(signal.aborted), done: lengthOf }),
  // @ts-expect-error with `args` too
  write: (write) => write({ args: ({ at }) => at, work: async (at) => at, done: lengthOf }),
  loads: (load) => ({
    // @ts-expect-error for a load
    given: load({ from: ['at'], args: ({ at }) => at, work: async (at) => at, done: lengthOf }),
  }),
  calls: ({ single, each }) => ({
    // @ts-expect-error for a call
    go: single({ work: async (_none, { signal }) => String(signal.aborted), done: lengthOf }),
    // @ts-expect-error with `args` too
    each: each({ args: (_key, { at }) => at, work: async (at) => at, done: lengthOf }),
  }),
  answers: (answer) => ({
    // @ts-expect-error for an answer
    GET: answer({ work: async (at) => at, done: counts }),
    // @ts-expect-error with `prepare` too
    PUT: answer({ prepare: (at) => at.length, work: async (n) => String(n), done: counts }),
  }),
})
/** What it calls may be generic in what that gives, which is then what the `done` says it takes. */
declare const getFrom: <T>(path: string) => Promise<T>
declare const getUser: (path: string) => Promise<User>
declare const listFrom: <T>(path: string) => Promise<T[]>
declare const usersOf: (outcome: Outcome<User[]>) => void
// holds: work.result-is-awaited
export const calledInPlace = lengths({
  data: { n: 0, at: 'a' },
  run: (run) => run({ work: (_none, { signal }) => getFrom(String(signal.aborted)), done: idOf }),
  write: (write) => write({ args: ({ at }) => at, work: async (at) => getFrom(at), done: idOf }),
  loads: (load) => ({
    scoped: load({ work: (_none, { signal }) => getFrom(String(signal.aborted)), done: idOf }),
    given: load({ from: ['at'], args: ({ at }) => at, work: (at) => getFrom(at), done: idOf }),
    later: load({ from: ['at'], args: ({ at }) => at, work: async (at) => getFrom(at), done: idOf }),
    listed: load({ from: ['at'], args: ({ at }) => at, work: (at) => listFrom(at), done: usersOf }),
  }),
  calls: ({ single, each }) => ({
    go: single({ work: (_none, { signal }) => getFrom(String(signal.aborted)), done: idOf }),
    each: each({ args: (_key, { at }) => at, work: (at) => getFrom(at), done: idOf }),
  }),
  answers: (answer) => ({
    GET: answer({ work: (at) => getFrom(at), done: (outcome: Outcome<User>) => (outcome.ok ? 1 : 0) }),
    PUT: answer({
      prepare: (at) => at,
      work: async (at) => getFrom(at),
      done: (outcome: Outcome<User>) => (outcome.ok ? 1 : 0),
    }),
  }),
})
// holds: work.result-is-awaited
export const calledInPlaceWrong = lengths({
  data: { n: 0, at: 'a' },
  // @ts-expect-error what it gives a list of is no user
  run: (run) => run({ work: (_none, { signal }) => listFrom(String(signal.aborted)), done: idOf }),
  // @ts-expect-error with `args` too
  write: (write) => write({ args: ({ at }) => at, work: (at) => listFrom(at), done: idOf }),
  loads: (load) => ({
    // @ts-expect-error for a load
    given: load({ from: ['at'], args: ({ at }) => at, work: (at) => listFrom(at), done: idOf }),
    // @ts-expect-error nor is a promise what it is of, whatever its `done` says
    promise: load({ from: ['at'], args: ({ at }) => at, work: (at) => getFrom(at), done: promised }),
  }),
  calls: ({ single, each }) => ({
    // @ts-expect-error for a call
    go: single({ work: (_none, { signal }) => listFrom(String(signal.aborted)), done: idOf }),
    // @ts-expect-error with `args` too
    each: each({ args: (_key, { at }) => at, work: (at) => listFrom(at), done: idOf }),
  }),
  answers: (answer) => ({
    // @ts-expect-error for an answer
    GET: answer({ work: (at) => listFrom(at), done: (outcome: Outcome<User>) => (outcome.ok ? 1 : 0) }),
    // @ts-expect-error with `prepare` too
    PUT: answer({ prepare: (at) => at, work: (at) => getFrom(at), done: (_outcome: Outcome<Promise<User>>) => 1 }),
  }),
})
/** So a helper that reads by a schema may be generic in what that gives. */
interface Schema<T> {
  parse(input: unknown): T
}
// holds: work.result-is-awaited
export const schemas = <T, U extends User>(schema: Schema<T>, users: Schema<U>, done: (outcome: Outcome<T>) => void) =>
  lengths({
    data: { n: 0, at: 'a' },
    write: (write) => write({ args: ({ at }) => at, work: async (at) => schema.parse(at), done }),
    loads: (load) => ({
      scoped: load({ work: async (_none, { signal }) => schema.parse(signal.aborted), done }),
      given: load({ from: ['at'], args: ({ at }) => at, work: async (at) => schema.parse(at), done }),
      limited: load({
        args: () => 'a',
        work: async (at) => users.parse(at),
        done: (outcome: Outcome<U>) => void (outcome.ok && outcome.value.id),
      }),
    }),
    calls: ({ single, each }) => ({
      go: single({ work: async (_none, { signal }) => schema.parse(signal.aborted), done }),
      each: each({ args: (_key, { at }) => at, work: async (at) => schema.parse(at), done }),
    }),
  })

// What tells of a failure says nothing of the value a success has, though it names one
type Outcomes<T, None> = { ok: true; value: T; failure?: undefined } | { ok: false; value?: None; failure: unknown }
declare const toldAny: (outcome: Outcomes<{}, undefined>) => void
declare const toldAnyOrNull: (outcome: Outcomes<{}, null>) => void
declare const toldObject: (outcome: Outcomes<object, number>) => void
declare const nameOf: <T extends { name?: string }>(outcome: Outcome<T>) => void
/** What it gives is by what its scope is, which it is handed as any work is. */
declare const stopped: <S extends { signal: { aborted: boolean } }>(
  input: unknown,
  scope: S,
) => Promise<S['signal']['aborted']>
declare const makeOne: <T extends object>() => Promise<T>
// holds: work.result-is-awaited
export const saidInFull = reading({
  data: { n: 0, ids: [] },
  loads: (load) => ({
    any: load({ work: async () => 1, done: toldAny }),
    object: load({ work: fetchUser, done: toldObject }),
    stopped: load({ work: stopped, done: (outcome: Outcome<boolean>) => void outcome }),
    named: load({ args: () => ({ name: 'a' }), work: copyOf<{ name: string }>, done: nameOf }),
    // @ts-expect-error work that gives nothing gives no value of a success
    none: load({ work: async () => undefined, done: toldAny }),
    // @ts-expect-error nor does one that gives `null`
    absent: load({ work: absent, done: toldAnyOrNull }),
    // @ts-expect-error nor is a number an object, though a failure may have one
    count: load({ work: async () => 1, done: toldObject }),
    // @ts-expect-error nor is what its scope says it gives
    stoppedObject: load({ work: stopped, done: something }),
    // @ts-expect-error nor what is generic, by a `done` that is too: nothing says what a copy is of, here a number
    unnamed: load({ args: () => ({ name: 1 }), work: copyOf, done: nameOf }),
    // @ts-expect-error nor what is made of nothing
    unmade: load({ work: makeOne, done: nameOf }),
  }),
  calls: ({ single, each, many }) => ({
    one: single({ work: stopped, done: (outcome: Outcome<boolean>) => void outcome }),
    // @ts-expect-error nor what is generic, by a `done` that is too, in a call
    keyed: each({ args: () => ({ name: 1 }), work: copyOf, done: nameOf }),
    // @ts-expect-error nor what its scope says it gives
    many: many({ work: stopped, done: something }),
  }),
})

// holds: work.result-is-awaited
export const saidInFullCalled = reading({
  data: { n: 0, ids: [] },
  calls: ({ single, each, many }) => ({
    one: single({ work: async () => 1, done: toldAny }),
    // @ts-expect-error for a call that gives nothing
    keyed: each({ work: async () => undefined, done: toldAny }),
    many: many({ args: () => ({ name: 'a' }), work: copyOf<{ name: string }>, done: nameOf }),
  }),
})

// What work is handed is what its `args` makes, or what it is called with where there is none, and never what the work
// itself would take
declare const nameIn: (input: { name: string }) => Promise<User>
declare const mayMake: { args?: () => { name: string }; work: typeof nameIn; done: typeof idOf }
declare const makes: { args: () => { name: string }; work: typeof nameIn; done: typeof idOf }
type Counted = {
  data: { n: number }
  calls: {
    text: { single: { name: string } }
    count: { each: { name: number } }
    counted: { many: { name: number } }
    none: 'single'
    many: 'many'
  }
}
const handing = state<Counted>()
// holds: work.result-is-awaited
export const handed = handing({
  data: { n: 0 },
  loads: (load) => ({
    made: load(makes),
    any: load({ from: ['n'], args: ({ n }) => String(n), work: getFrom, done: anything }),
    // @ts-expect-error what may have no `args` may hand it nothing
    may: load(mayMake),
  }),
  calls: ({ single, each, many }) => ({
    text: single({ work: copyOf, done: named }),
    // @ts-expect-error a copy of what it is called with has a number for a name
    count: each({ work: copyOf, done: named }),
    // @ts-expect-error and nothing says what it is of, where the `done` is generic too
    counted: many({ work: copyOf, done: nameOf }),
    // @ts-expect-error what may have no `args` may hand it nothing here too
    none: single(mayMake),
    many: many(makes),
  }),
})
declare const getNone: <T>() => Promise<T>
declare const noArgs: { args: undefined; work: typeof getNone; done: typeof idOf }
declare const orNoArgs: { args: (() => string) | undefined; work: typeof getFrom; done: typeof idOf }
// holds: work.result-is-awaited
export const handedNothing = state<{ data: { n: number }; calls: { none: 'single'; text: { single: string } } }>()({
  data: { n: 0 },
  calls: ({ single }) => ({
    none: single({ args: undefined, work: getNone, done: idOf }),
    // with no `args` it is what the call is called with, as where none is named
    text: single({ args: undefined, work: getFrom, done: idOf }),
  }),
})
// holds: work.result-is-awaited
export const handedNothingWrong = state<{
  data: { n: number }
  calls: { none: 'single'; every: 'many'; key: 'each' }
}>()({
  data: { n: 0 },
  calls: ({ single, each, many }) => ({
    none: single(noArgs),
    // @ts-expect-error which is nothing, for a call that is called with none
    every: many({ args: undefined, work: getFrom, done: idOf }),
    // @ts-expect-error and may be nothing, where there may be no `args`
    key: each(orNoArgs),
  }),
})

// A call that is called with nothing takes work that is generic in what it gives and may be handed something, and is
// not read as called with that
declare const getMaybe: <T>(path?: string) => Promise<T>
// holds: work.result-is-awaited
export const handedMaybe = state<{ data: { n: number }; calls: { none: 'single'; every: 'many' } }>()({
  data: { n: 0 },
  loads: (load) => ({ it: load({ work: getMaybe, done: idOf }) }),
  calls: ({ single, many }) => ({
    none: single({ work: getMaybe, done: idOf }),
    every: many({ args: undefined, work: getMaybe, done: idOf }),
  }),
})

// An `args` that makes what the work does not take is no `undefined`, though the work may be handed nothing
declare const makesCount: { args: () => number; work: typeof getMaybe; done: typeof idOf }
// holds: work.handed-fits
export const handedCount = state<{ data: { n: number }; calls: { one: 'single' } }>()({
  data: { n: 0 },
  // @ts-expect-error a number is no path
  loads: (load) => ({ it: load(makesCount) }),
  // @ts-expect-error for a call
  calls: ({ single }) => ({ one: single(makesCount) }),
})

// What work gives may be by what it is handed, though its `done` says a type of its own
interface ByKey {
  user: User
  gone: null
}
declare const pickMaybe: <K extends keyof ByKey = 'gone'>(key?: K) => Promise<ByKey[K]>
declare const makesUser: { args: () => 'user'; work: typeof pickMaybe; done: typeof idOf }
declare const makesGone: { args: () => 'gone'; work: typeof pickMaybe; done: typeof idOf }
// holds: work.handed-fits
export const handedKey = state<{ data: { n: number }; calls: { one: 'single'; none: 'single' } }>()({
  data: { n: 0 },
  loads: (load) => ({
    it: load(makesUser),
    // @ts-expect-error what that key has is nothing
    gone: load(makesGone),
  }),
  calls: ({ single }) => ({
    one: single(makesUser),
    // @ts-expect-error for a call
    none: single(makesGone),
  }),
})

// A helper may be generic in what makes what its work is handed
// holds: work.handed-fits
export const handedBy = <Path extends () => string, Count extends () => number>(path: Path, count: Count) => [
  state<{ data: { n: number }; calls: { one: 'single'; key: 'each' } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: path, work: getFrom, done: idOf }) }),
    calls: ({ single, each }) => ({
      one: single({ args: path, work: getFrom, done: idOf }),
      key: each({ args: path, work: getFrom, done: idOf }),
    }),
    write: (write) => write({ args: path, work: getUser, done: idOf }),
    run: (run) => run({ args: path, work: getUser, done: idOf }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error a number is no path
    loads: (load) => ({ it: load({ args: count, work: getFrom, done: idOf }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: count, work: getFrom, done: idOf }) }),
    // @ts-expect-error for a write
    write: (write) => write({ args: count, work: getUser, done: idOf }),
    // @ts-expect-error for a run
    run: (run) => run({ args: count, work: getUser, done: idOf }),
  }),
]
// holds: work.result-is-awaited
export const handedAnyBy = <Thing extends () => {}, Untold extends () => any, Later extends () => Promise<User>>(
  thing: Thing,
  untold: Untold,
  later: Later,
) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: thing, work: byThing, done: idOf }) }),
    write: (write) => write({ args: thing, work: byThing, done: idOf }),
    run: (run) => run({ done: idOf, work: byThing, args: thing }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: untold, work: byAnyKind, done: idOf }) }),
    run: (run) => run({ args: untold, work: byAnyKind, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error what is promised is not there yet
    loads: (load) => ({ it: load({ args: later, work: byThing, done: idOf }) }),
    // @ts-expect-error for a run
    run: (run) => run({ args: later, work: byThing, done: idOf }),
  }),
]

// Or in what is in that
declare const getNamed: <T>(from: { name: string }) => Promise<T>
// holds: work.handed-fits
export const handedNamed = <Name extends string, Count extends number>(name: Name, count: Count) => [
  state<{ data: { n: number }; calls: { one: 'single'; key: 'each' } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: () => ({ name }), work: getNamed, done: idOf }) }),
    calls: ({ single, each }) => ({
      one: single({ args: () => ({ name }), work: getNamed, done: idOf }),
      key: each({ args: () => ({ name }), work: getNamed, done: idOf }),
    }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error a number is no name
    loads: (load) => ({ it: load({ args: () => ({ name: count }), work: getNamed, done: idOf }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => ({ name: count }), work: getNamed, done: idOf }) }),
  }),
]

// Or say nothing of what it gives, which its `done` alone says
declare const zerosNamed: <K extends string>(from: { name: string }) => Record<K, number>
declare const zerosAt: <From, At extends keyof From, K extends string>(from: { of: From; at: At }) => Record<K, number>
declare const twoCounts: (outcome: Outcome<{ a: number; b: number }>) => void
declare const twoTexts: (outcome: Outcome<{ a: string; b: string }>) => void
// holds: work.result-is-awaited
export const handedUnsaid = <Name extends string>(name: Name) => [
  state<{ data: { n: number }; calls: { one: 'single'; key: 'each' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({ args: () => ({ name }), work: zerosNamed, done: twoCounts }),
      at: load({ args: () => ({ of: { name }, at: 'name' as const }), work: zerosAt, done: twoCounts }),
    }),
    calls: ({ single, each }) => ({
      one: single({ args: () => ({ name }), work: zerosNamed, done: twoCounts }),
      key: each({ args: () => ({ name }), work: zerosNamed, done: twoCounts }),
    }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error numbers are no texts
    loads: (load) => ({ it: load({ args: () => ({ name }), work: zerosNamed, done: twoTexts }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => ({ name }), work: zerosNamed, done: twoTexts }) }),
  }),
]

// What it is handed says some of what it gives, and its `done` the rest
declare const saveAll: <Item, Reply>(items: readonly Item[]) => Promise<{ saved: Item[]; reply: Reply }>
declare const parseBy: <Body, Reply>(from: { parse: (raw: string) => Body }) => Promise<{ body: Body; reply: Reply }>
declare const tellEach: <Item, Reply>(from: { tell: (item: Item) => void }) => Promise<{ last: Item; reply: Reply }>
declare const someUser: User
declare const countOf: (outcome: Outcome<number>) => void
declare const savedAll: (outcome: Outcome<{ saved: User[]; reply: string }>) => void
declare const savedCounts: (outcome: Outcome<{ saved: number[]; reply: string }>) => void
// holds: work.result-is-awaited
export const handedSome = [
  state<{ data: { n: number }; calls: { one: 'single'; key: 'each' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({ args: () => [someUser], work: saveAll, done: savedAll }),
      parsed: load({
        args: () => ({ parse: () => someUser }),
        work: parseBy,
        done: (outcome: Outcome<{ body: User; reply: string }>) => void outcome,
      }),
      told: load({
        args: () => ({ tell: (user: User) => void user }),
        work: tellEach,
        done: (outcome: Outcome<{ last: User; reply: string }>) => void outcome,
      }),
    }),
    calls: ({ single, each }) => ({
      one: single({ args: () => [someUser], work: saveAll, done: savedAll }),
      key: each({ args: () => [someUser], work: saveAll, done: savedAll }),
    }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error a list of users is none of numbers
    loads: (load) => ({ it: load({ args: () => [someUser], work: saveAll, done: savedCounts }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => [someUser], work: saveAll, done: savedCounts }) }),
  }),
]

// Or it says which of several it gives, by a key of what else it is handed
declare const keyOf: <From, Key extends keyof From>(from: { of: From; key: Key }) => Promise<From[Key]>
declare const several: { user: User; gone: null; count: number; job: Cancellable }
declare const mayCancel: (outcome: Outcome<{ cancel?(): void }>) => void
// holds: work.result-is-awaited
export const handedOneOf = [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      user: load({ args: () => ({ of: several, key: 'user' as const }), work: keyOf, done: idOf }),
      any: load({ args: () => ({ of: several, key: 'user' as const }), work: keyOf, done: anything }),
      job: load({ args: () => ({ of: several, key: 'job' as const }), work: keyOf, done: countOf }),
    }),
    calls: ({ single }) => ({
      one: single({ args: () => ({ of: several, key: 'user' as const }), work: keyOf, done: idOf }),
    }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error a `null` is no `{}`
      gone: load({ args: () => ({ of: several, key: 'gone' as const }), work: keyOf, done: anything }),
      // @ts-expect-error nor has a number a `cancel`, though the job that is followed to it has
      job: load({ args: () => ({ of: several, key: 'job' as const }), work: keyOf, done: cancel }),
      // @ts-expect-error nor has it anything in common with what may have one
      count: load({ args: () => ({ of: several, key: 'count' as const }), work: keyOf, done: mayCancel }),
    }),
    calls: ({ single }) => ({
      // @ts-expect-error for a call
      one: single({ args: () => ({ of: several, key: 'gone' as const }), work: keyOf, done: anything }),
    }),
  }),
]

// Or by the signature that a call of it picks, which is the first that takes what it is handed
type Stop = { cancel(): void }
declare const bySignature: {
  (key: 'gone'): Promise<null>
  (key: 'job'): Promise<Cancellable>
  (key: 'user' | 'other'): Promise<User>
  (key: string): Promise<Stop>
}
declare const userOr: (key: string) => 'user' | 'other'
declare const askedCount: (outcome: Outcome<number>) => string
declare const askedStop: (outcome: Outcome<Stop>) => string
declare const byNothing: () => Promise<Stop>
type Asking = { data: { key: string }; calls: { one: 'single'; key: 'each'; said: { single: 'user' } } }
const asking = state<Asking, never, { GET: { args: 'job'; answer: string }; PUT: { args: string; answer: string } }>()
// holds: work.result-is-awaited
export const handedOneSignature = [
  asking({
    data: { key: '' },
    loads: (load) => ({
      user: load({ args: () => 'user' as const, work: bySignature, done: idOf }),
      gone: load({ args: () => 'gone' as const, work: bySignature, done: idOrNone }),
      job: load({ args: () => 'job' as const, work: bySignature, done: countOf }),
      either: load({ from: ['key'], args: ({ key }) => userOr(key), work: bySignature, done: idOf }),
      read: load({ from: ['key'], args: ({ key }) => key, work: bySignature, done: cancel }),
    }),
    calls: ({ single, each }) => ({
      one: single({ args: ({ key }) => userOr(key), work: bySignature, done: idOf }),
      key: each({ args: (_key, { key }) => key, work: bySignature, done: cancel }),
      said: single({ work: bySignature, done: idOf }),
    }),
    run: (run) => run({ args: ({ key }) => key, work: bySignature, done: cancel }),
    write: (write) => write({ args: ({ key }) => key, work: bySignature, done: cancel }),
    answers: (answer) => ({
      GET: answer({ work: bySignature, done: askedCount }),
      PUT: answer({ prepare: (key) => key, work: bySignature, done: askedStop }),
    }),
  }),
  asking({
    data: { key: '' },
    loads: (load) => ({
      // @ts-expect-error that one gives a `null`
      gone: load({ args: () => 'gone' as const, work: bySignature, done: anything }),
      // @ts-expect-error and that one a job, which is followed to a number
      job: load({ args: () => 'job' as const, work: bySignature, done: cancel }),
      // @ts-expect-error whatever else the work may be
      either: load({ args: () => 'job' as const, work: flag ? bySignature : byNothing, done: cancel }),
      // @ts-expect-error and of any text there is only what the last gives
      read: load({ from: ['key'], args: ({ key }) => key, work: bySignature, done: idOf }),
    }),
    calls: ({ single, each }) => ({
      // @ts-expect-error for a call
      one: single({ args: () => 'job' as const, work: bySignature, done: cancel }),
      // @ts-expect-error for each key
      key: each({ args: (_key, { key }) => key, work: bySignature, done: idOf }),
      // @ts-expect-error for one whose shape says what it is called with
      said: single({ work: bySignature, done: cancel }),
    }),
    // @ts-expect-error for a run
    run: (run) => run({ args: ({ key }) => key, work: bySignature, done: idOf }),
    // @ts-expect-error for a write
    write: (write) => write({ args: ({ key }) => key, work: bySignature, done: idOf }),
    answers: (answer) => ({
      // @ts-expect-error for an answer
      GET: answer({ work: bySignature, done: askedStop }),
      // @ts-expect-error with `prepare` too
      PUT: answer({ prepare: (key) => key, work: bySignature, done: askedCount }),
    }),
  }),
]

// What an `args` with a parameter gives is as narrow as the work asks for: a literal, and a field that is one symbol
declare const only: unique symbol
declare const byOnly: (of: typeof only) => Promise<User>
declare const byUserKey: (key: 'user' | 'other') => Promise<User>
declare const byLevelOne: (level: 1) => Promise<User>
type HasOnly = { data: { only: typeof only }; calls: { one: 'single'; key: 'each' } }
// holds: work.handed-fits
export const handedLiteral = [
  state<HasOnly>()({
    data: { only },
    loads: (load) => ({
      only: load({ from: ['only'], args: (from) => from.only, work: byOnly, done: idOf }),
      user: load({ from: ['only'], args: (_from) => 'user', work: byUserKey, done: idOf }),
      either: load({ from: ['only'], args: (_from) => (atHand ? 'user' : 'other'), work: bySignature, done: idOf }),
      none: load({ from: ['only'], args: (_from) => (atHand ? 1 : null), work: byLevelOne, done: idOf }),
    }),
    calls: ({ single, each }) => ({
      one: single({ args: (data) => data.only, work: byOnly, done: idOf }),
      key: each({ args: (_key) => 'user', work: byUserKey, done: idOf }),
    }),
    write: (write) => write({ args: (data) => data.only, work: byOnly, done: idOf }),
    run: (run) => run({ args: (_data) => 'user', work: byUserKey, done: idOf }),
  }),
  state<HasOnly>()({
    data: { only },
    loads: (load) => ({
      // @ts-expect-error a key that the work does not take
      user: load({ from: ['only'], args: (_from) => 'gone', work: byUserKey, done: idOf }),
    }),
    calls: ({ single, each }) => ({
      // @ts-expect-error for a call
      one: single({ args: (_data) => 'gone', work: byUserKey, done: idOf }),
      key: each({ args: (_key) => 1, work: byLevelOne, done: idOf }),
    }),
    // @ts-expect-error in a write
    write: (write) => write({ args: (_data) => 2, work: byLevelOne, done: idOf }),
    // @ts-expect-error in a run
    run: (run) => run({ args: (_data) => 'gone', work: byUserKey, done: idOf }),
  }),
]

// What that one gives may be a promise of a promise, where the last does not take the input
declare const jobOf: {
  (key: string): Promise<Cancellable>
  (count: number): Promise<string>
}
// holds: work.result-is-awaited
export const handedEarlier = [
  asking({
    data: { key: '' },
    loads: (load) => ({ job: load({ from: ['key'], args: ({ key }) => key, work: jobOf, done: countOf }) }),
    calls: ({ single, each }) => ({
      one: single({ args: ({ key }) => key, work: jobOf, done: countOf }),
      key: each({ args: (_key, { key }) => key, work: jobOf, done: countOf }),
      said: single({ work: () => jobOf('user'), done: countOf }),
    }),
    run: (run) => run({ args: ({ key }) => key, work: jobOf, done: countOf }),
    write: (write) => write({ args: ({ key }) => key, work: jobOf, done: countOf }),
    answers: (answer) => ({
      GET: answer({ work: jobOf, done: askedCount }),
      PUT: answer({ prepare: (key) => key, work: jobOf, done: askedCount }),
    }),
  }),
  asking({
    data: { key: '' },
    loads: (load) => ({
      // @ts-expect-error the job is followed to a number
      job: load({ from: ['key'], args: ({ key }) => key, work: jobOf, done: cancel }),
    }),
    calls: ({ single, each }) => ({
      // @ts-expect-error for a call
      one: single({ args: ({ key }) => key, work: jobOf, done: cancel }),
      key: each({ args: (_key, { key }) => key, work: jobOf, done: countOf }),
      said: single({ work: () => jobOf('user'), done: countOf }),
    }),
    // @ts-expect-error in a run
    run: (run) => run({ args: ({ key }) => key, work: jobOf, done: cancel }),
  }),
]

// A `done` that says nothing of what it takes is told what that one gives, once what its work is handed is known
const askingOnce = state<
  Omit<Asking, 'calls'> & { calls: { one: 'single' } },
  never,
  { PUT: { args: string; answer: string } }
>()
declare const byUser: {
  (key: 'first'): Promise<User & { first: true }>
  (key: string): Promise<User>
}
const askingNone = state<{ data: { key: string } }>()
// holds: work.result-is-awaited
export const toldOneSignature = [
  askingOnce({
    data: { key: '' },
    loads: (load) => ({
      job: load({ args: () => 'job' as const, work: bySignature, done: (job) => void (job.ok && job.value.toFixed()) }),
      first: load({ done: (user) => void (user.ok && user.value.id), args: () => 'user' as const, work: bySignature }),
      maybe: load({
        args: () => (flag ? ('user' as const) : null),
        work: bySignature,
        done: (user) => void (user.ok && user.value.id),
      }),
      unset: load({
        args: () => (flag ? ('user' as const) : undefined),
        work: bySignature,
        done: (user) => void (user.ok && user.value.id),
      }),
      off: load({
        args: () => (flag ? ('user' as const) : false),
        work: bySignature,
        done: (user) => void (user.ok && user.value.id),
      }),
      read: load({ done: (outcome) => void outcome, from: ['key'], args: ({ key }) => key, work: bySignature }),
    }),
    calls: ({ single }) => ({
      one: single({ args: ({ key }) => key, work: bySignature, done: (it) => void (it.ok && it.value.cancel()) }),
    }),
    run: (run) => run({ args: ({ key }) => key, work: bySignature, done: (it) => void (it.ok && it.value.cancel()) }),
    write: (write) =>
      write({ args: ({ key }) => key, work: bySignature, done: (it) => void (it.ok && it.value.cancel()) }),
    answers: (answer) => ({
      PUT: answer({
        prepare: (key, { data }) => prepared(key, { data }),
        work: bySignature,
        done: (it) => (it.ok ? String(it.value.cancel()) : ''),
      }),
    }),
  }),
  askingNone({
    data: { key: '' },
    run: (run) => run({ done: (outcome) => void outcome, args: ({ key }) => key, work: bySignature }),
    write: (write) => write({ done: (user) => void (user.ok && user.value.id), args: ({ key }) => key, work: byUser }),
  }),
  askingNone({
    data: { key: '' },
    loads: (load) => ({
      // @ts-expect-error a number has no `cancel`
      job: load({ args: () => 'job' as const, work: bySignature, done: (job) => void (job.ok && job.value.cancel()) }),
      read: load({
        // @ts-expect-error nor is it known what comes of a key that is read after the `done` is
        done: (it) => void (it.ok && it.value.cancel()),
        from: ['key'],
        args: ({ key }) => key,
        work: bySignature,
      }),
    }),
    // @ts-expect-error nor is it known which of them it is
    run: (run) => run({ done: (it) => void (it.ok && it.value.first), args: ({ key }) => key, work: byUser }),
    write: (write) =>
      // @ts-expect-error nor what comes of one that takes its scope for something else
      write({ done: (it) => void (it.ok && it.value.id), args: ({ key }) => userOr(key), work: byOption }),
  }),
]

// The compiler looks first at one that names a literal, but not where that goes by a name of its own. A type does not
// tell which, so what either gives has to fit. It passes over one that takes a field which is not there for a later one
declare const byLiteral: {
  (key: string): Promise<User>
  (key: 'gone' | 'other'): Promise<null>
  (key: `go${string}`): Promise<null>
  (key: 'job'): Promise<Cancellable>
}
declare const byMaybe: {
  (key: string): Promise<User>
  (key?: 'job'): Promise<Cancellable>
}
declare const byMore: {
  (key: string): Promise<User>
  (key: string, more?: 'all'): Promise<null>
}
declare const byNumber: {
  (key: number): Promise<User>
  (key: 1): Promise<null>
}
declare const byLong: {
  (key: bigint): Promise<User>
  (key: 1n): Promise<null>
}
declare const byFlag: {
  (key: boolean): Promise<User>
  (key: true): Promise<null>
}
declare const byNull: {
  (key: string | null): Promise<User>
  (key: null): Promise<null>
}
declare const byField: {
  (of: { name: string; times?: number }): Promise<Cancellable>
  (of: { name: string }): Promise<Stop>
  (of: { name: unknown }): Promise<null>
}
declare const byScope: {
  (key: string, scope: { signal: unknown; every?: number }): Promise<Cancellable>
  (key: string, scope: { signal: unknown }): Promise<Stop>
}
declare const byNeither: {
  (key: string, scope: { signal: unknown; every?: number }): Promise<User>
  (key: 'job', scope: { signal: unknown; times?: number }): Promise<null>
}
declare const byOneOnly: {
  (key: string, scope: { signal: unknown }): Promise<User>
  (key: 'job', scope: { signal: unknown; every?: number }): Promise<User>
  (key: string, scope: { signal: unknown }): Promise<null>
}
declare const orCount: (outcome: Outcome<User | number>) => void
declare const stopOrCount: (outcome: Outcome<Stop | number>) => void
declare const name: string
declare const nameTimes: { name: string; times?: number }
// holds: work.result-is-awaited
export const handedEitherSignature = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      other: load({ args: () => 'gone' as const, work: byLiteral, done: idOf }),
      literal: load({ args: () => 'job' as const, work: byLiteral, done: orCount }),
      only: load({ args: () => 'job' as const, work: byOneOnly, done: idOf }),
      neither: load({ args: () => 'job' as const, work: byNeither, done: idOrNone }),
      missing: load({ args: () => ({ name }), work: byField, done: stopOrCount }),
      without: load({ args: () => ({ name }), work: byField, done: cancel }),
      there: load({ args: () => nameTimes, work: byField, done: countOf }),
      scope: load({ args: () => name, work: byScope, done: cancel }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error the one that names it gives a job
      literal: load({ args: () => 'job' as const, work: byLiteral, done: idOf }),
      // @ts-expect-error and one that does not name it a user
      either: load({ args: () => 'job' as const, work: byLiteral, done: countOf }),
      // @ts-expect-error or where it passes over all of them
      neither: load({ args: () => 'job' as const, work: byNeither, done: idOf }),
      // @ts-expect-error nor where the literal may be missing
      maybe: load({ args: () => 'job' as const, work: byMaybe, done: idOf }),
      // @ts-expect-error or is of what else it takes
      more: load({ args: () => 'job' as const, work: byMore, done: idOf }),
      // @ts-expect-error and a number may be one
      number: load({ args: () => 1 as const, work: byNumber, done: idOf }),
      // @ts-expect-error a long one too
      long: load({ args: () => 1n as const, work: byLong, done: idOf }),
      // @ts-expect-error and a `true`
      flag: load({ args: () => true as const, work: byFlag, done: idOf }),
      // @ts-expect-error the one without the field that is not there gives no job
      without: load({ args: () => ({ name }), work: byField, done: countOf }),
      // @ts-expect-error and the one with it does, where it only may be missing
      there: load({ args: () => nameTimes, work: byField, done: cancel }),
      // @ts-expect-error of its scope as well
      scope: load({ args: () => name, work: byScope, done: countOf }),
    }),
    // @ts-expect-error and a `null`
    run: (run) => run({ args: () => null, work: byNull, done: idOf }),
  }),
]

// So it does with a field that is not there further in, with an `any`, and with a number for one of an enum, and it
// picks the first where it passes over all. One of an enum is no literal that is written out
declare enum Word {
  low = 'low',
}
declare enum Level {
  low = 1,
  high = 2,
}
declare const byNested: {
  (of: { of: { name: string; times?: number } }): Promise<null>
  (of: { of: { name: string } }): Promise<User>
}
declare const byNestedList: {
  (of: readonly { name: string; times?: number }[]): Promise<null>
  (of: readonly { name: string }[]): Promise<User>
}
declare const byNestedScope: {
  (key: string, scope: { signal: { aborted: boolean; every?: number } }): Promise<null>
  (key: string, scope: { signal: { aborted: boolean } }): Promise<User>
}
declare const byText: {
  (key: string): Promise<null>
  (key: unknown): Promise<User>
}
declare const byLevel: {
  (level: Level): Promise<null>
  (level: number): Promise<User>
}
declare const byLow: {
  (level: Level): Promise<User>
  (level: Level.low): Promise<null>
}
declare const byWord: {
  (word: string): Promise<User>
  (word: Word.low): Promise<null>
}
declare const byMissing: {
  (of: { name: string; times?: number }): Promise<User>
  (of: { name: string; every?: number }): Promise<null>
}
declare const byRows: {
  (of: { rows: { name: string }[][] }): Promise<User>
  (of: { rows: unknown }): Promise<null>
}
declare const byLockedDeep: {
  (of: { any: { all: { name: string }[][][] }[][] }): Promise<User>
  (of: { any: unknown }): Promise<null>
}
declare const byMoreDeep: {
  (of: { any: { all: { name: string; times?: number }[][][] }[][] }): Promise<null>
  (of: { any: { all: { name: string }[][][] }[][] }): Promise<User>
}
declare const readDeep: { any: { all: { readonly name: string }[][][] }[][] }
declare const plainDeep: { any: { all: { name: string }[][][] }[][] }
declare const byRowsOrMore: {
  (of: { rows: { name: string; times?: number }[][] }): Promise<null>
  (of: { rows: { name: string }[][] }): Promise<User>
}
declare const byTableBeside: {
  (of: { any: unknown; by: { [key: string]: string } }): Promise<null>
  (of: { any: unknown }): Promise<User>
}
declare const readRows: { rows: { readonly name: string }[][] }
declare const itsName: { name: string }
declare const byMade: {
  (of: () => { name: string; times?: number }): Promise<null>
  (of: () => { name: string }): Promise<User>
}
declare const anyKey: any
declare const noneOf: (outcome: Outcome<null>) => void
// holds: work.result-is-awaited
export const handedOnePassedOver = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      nested: load({ args: () => ({ of: { name } }), work: byNested, done: idOf }),
      list: load({ args: () => [{ name }], work: byNestedList, done: idOf }),
      scope: load({ args: () => name, work: byNestedScope, done: idOf }),
      any: load({ args: () => anyKey, work: byText, done: idOf }),
      level: load({ args: () => name.length, work: byLevel, done: idOf }),
      low: load({ args: () => Level.low as const, work: byLow, done: idOf }),
      word: load({ args: () => Word.low as const, work: byWord, done: idOf }),
      all: load({ args: () => ({ name }), work: byMissing, done: idOf }),
      rows: load({ args: () => readRows, work: byRows, done: idOf }),
      lockedDeep: load({ args: () => readDeep, work: byLockedDeep, done: idOf }),
      moreDeep: load({ args: () => plainDeep, work: byMoreDeep, done: idOf }),
      rowsOrMore: load({ args: () => ({ rows: [[{ name }]] }), work: byRowsOrMore, done: idOf }),
      made: load({ args: () => () => ({ name }), work: byMade, done: idOrNone }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error the one without the field further in gives a user
      nested: load({ args: () => ({ of: { name } }), work: byNested, done: noneOf }),
      // @ts-expect-error in a list
      list: load({ args: () => [{ name }], work: byNestedList, done: noneOf }),
      // @ts-expect-error of its scope
      scope: load({ args: () => name, work: byNestedScope, done: noneOf }),
      // @ts-expect-error an `any` passes for a text
      any: load({ args: () => anyKey, work: byText, done: noneOf }),
      // @ts-expect-error and a number for one of an enum
      level: load({ args: () => name.length, work: byLevel, done: noneOf }),
      // @ts-expect-error which gives a user though another names this one
      low: load({ args: () => Level.low as const, work: byLow, done: noneOf }),
      // @ts-expect-error of a text too
      word: load({ args: () => Word.low as const, work: byWord, done: noneOf }),
      // @ts-expect-error the first of two that lack a field gives a user
      all: load({ args: () => ({ name }), work: byMissing, done: noneOf }),
      // @ts-expect-error a table takes what has names, which the compiler does not say is one, so either may be picked
      beside: load({ args: () => ({ any: null, by: itsName }), work: byTableBeside, done: idOf }),
      // @ts-expect-error of what a function gives a type does not tell which it is, so what either gives has to fit
      made: load({ args: () => () => ({ name }), work: byMade, done: noneOf }),
      // @ts-expect-error a `null` too
      madeNone: load({ args: () => () => ({ name }), work: byMade, done: idOf }),
    }),
  }),
]

// Whichever signature takes what its `args` makes, the first as well as the last
declare const byShape: {
  (of: { name: string }): Promise<User>
  (of: number): Promise<null>
}
// holds: work.result-is-awaited
export const handedFirst = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      first: load({ args: () => ({ name }), work: byShape, done: idOf }),
      last: load({ args: () => 1, work: byShape, done: noneOf }),
      told: load({ args: () => ({ name }), work: byShape, done: (outcome) => void (outcome.ok && outcome.value.id) }),
    }),
    run: (run) => run({ args: () => ({ name }), work: byShape, done: idOf }),
    write: (write) => write({ args: ({ n }) => ({ name: String(n) }), work: byShape, done: idOf }),
  }),
  state<{ data: { n: number }; calls: { go: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      go: single({
        args: () => ({ name }),
        work: byShape,
        done: (outcome) => void (outcome.ok && outcome.value.id),
      }),
    }),
    run: (run) => run({ args: ({ n }) => n, work: byShape, done: noneOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error which gives a user
      first: load({ args: () => ({ name }), work: byShape, done: noneOf }),
      // @ts-expect-error and is no `null`
      told: load({ args: () => 1, work: byShape, done: (outcome) => void (outcome.ok && outcome.value.id) }),
    }),
    // @ts-expect-error in what is run
    run: (run) => run({ args: () => ({ name }), work: byShape, done: noneOf }),
    // @ts-expect-error and none of them takes a text
    write: (write) => write({ args: () => name, work: byShape, done: () => {} }),
  }),
]

// An `any` is known: a call with one picks a signature, whether the `args` makes it, is it, or a `prepare` does
declare const idOfText: (outcome: Outcome<User>) => string
declare const noneOfText: (outcome: Outcome<null>) => string
declare const rowsOfText: (outcome: Outcome<{ rows: string[] }>) => string
type Asks = { GET: { args: string; answer: string } }
// holds: work.result-is-awaited
export const handedAny = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: anyKey, work: byText, done: idOf }) }),
    run: (run) => run({ args: anyKey, work: byText, done: idOf }),
    write: (write) => write({ args: anyKey, work: byText, done: idOf }),
  }),
  state<{ data: { n: number }; calls: { go: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({ go: single({ args: anyKey, work: byText, done: idOf }) }),
  }),
  state<{ data: { n: number } }, never, Asks>()({
    data: { n: 0 },
    answers: (answer) => ({ GET: answer({ prepare: anyKey, work: byText, done: idOfText }) }),
  }),
  state<{ data: { n: number } }, never, Asks>()({
    data: { n: 0 },
    answers: (answer) => ({ GET: answer({ prepare: (text) => JSON.parse(text), work: byText, done: idOfText }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error an `any` passes for a text, and the one that takes it gives a user
    loads: (load) => ({ it: load({ args: anyKey, work: byText, done: noneOf }) }),
    // @ts-expect-error in what is run
    run: (run) => run({ args: anyKey, work: byText, done: noneOf }),
    // @ts-expect-error in what is written
    write: (write) => write({ args: anyKey, work: byText, done: noneOf }),
  }),
  state<{ data: { n: number }; calls: { go: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error in what is called
    calls: ({ single }) => ({ go: single({ args: anyKey, work: byText, done: noneOf }) }),
  }),
  state<{ data: { n: number } }, never, Asks>()({
    data: { n: 0 },
    // @ts-expect-error where it is a `prepare`, which may be none too, and the work is handed the text that was asked
    answers: (answer) => ({ GET: answer({ prepare: anyKey, work: byText, done: rowsOfText }) }),
  }),
  state<{ data: { n: number } }, never, Asks>()({
    data: { n: 0 },
    // @ts-expect-error and where a `prepare` makes it
    answers: (answer) => ({ GET: answer({ prepare: (text) => JSON.parse(text), work: byText, done: noneOfText }) }),
  }),
]

// It is called with its input and its scope. Where none takes both, work leaves out the scope, or the input too
declare const byBoth: {
  (key: string): Promise<null>
  (key: string, scope: { signal: unknown }): Promise<User>
}
declare const byNone: {
  (): Promise<User>
  (key: 'gone'): Promise<null>
}
declare const byKeyAlone: (key: string) => Promise<User>
declare const byKeyOrNothing: typeof byKeyAlone | (() => Promise<User>)
declare const byNothingEither: typeof byNoneLast | (() => Promise<User>)
declare const byTextOrNone: {
  (key: string): Promise<null>
  (): Promise<User>
}
declare const byNoneOrText: {
  (): Promise<User>
  (key: string): Promise<null>
}
declare const byNoneLast: {
  (key: 'gone'): Promise<null>
  (): Promise<User>
}
declare const byNoInput: {
  (): Promise<Cancellable>
  (): Promise<Stop>
}
declare const byAnything: {
  (from: unknown): Promise<User>
  (from: undefined): Promise<null>
}
declare const byOption: {
  (key: 'user', of?: { fresh: boolean }): Promise<User>
  (key: string): Promise<User>
}
declare const byNoText: {
  (key: 'user'): Promise<User>
  (key: 'job'): Promise<Cancellable>
  (key: 'timer'): Promise<Stop>
}
declare const askedUser: (outcome: Outcome<User>) => string
declare const askedAny: () => string
type Keyed = { GET: { args: 'gone'; answer: string }; PUT: { args: 'job'; answer: string }; ALL: { answer: string } }
type JobOrKey = { GET: { args: 'job'; answer: string }; PUT: { args: string; answer: string; refuses: 'none' } }
// holds: work.result-is-awaited
export const handedAsItIsCalled = [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      both: load({ args: () => name, work: byBoth, done: idOf }),
      gone: load({ args: () => 'gone' as const, work: byNone, done: idOrNone }),
      none: load({ work: byNone, done: idOf }),
      nothing: load({ work: byAnything, done: idOf }),
      unused: load({ args: () => 'user' as const, work: byNoInput, done: countOf }),
      other: load({ args: () => 'other' as const, work: byOption, done: idOf }),
      user: load({ args: () => 'user' as const, work: byNoText, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ work: byNone, done: idOf }) }),
    write: (write) => write({ args: () => {}, work: byNone, done: idOf }),
    run: (run) => run({ args: () => undefined, work: byNoneLast, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // Where the work may be either of two that take nothing too
    run: (run) => run({ args: () => undefined, work: byNothingEither, done: idOf }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error the one that takes the key as well gives none
      gone: load({ args: () => 'gone' as const, work: byNone, done: idOf }),
      // @ts-expect-error its scope says nothing of `fresh`
      option: load({ args: () => 'user' as const, work: byOption, done: idOf }),
      // @ts-expect-error one takes another key, and the one that takes nothing is not for a wrong one
      left: load({ args: () => 'user' as const, work: byNone, done: idOf }),
      // @ts-expect-error in either order
      last: load({ args: () => 'user' as const, work: byNoneLast, done: idOf }),
      // @ts-expect-error neither takes every text
      text: load({ args: () => name, work: byNoText, done: cancel }),
    }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => 'gone' as const, work: byNone, done: idOf }) }),
    // @ts-expect-error one takes the key and one takes nothing, and neither what may be either
    write: (write) => write({ args: () => (flag ? ('gone' as const) : undefined), work: byNoneLast, done: idOrNone }),
    // @ts-expect-error with a `done` that says nothing too
    run: (run) => run({ args: () => (flag ? ('gone' as const) : undefined), work: byNoneLast, done: () => {} }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error for a call the one that takes nothing is not for a wrong key either
    calls: ({ single }) => ({ one: single({ args: () => 'user' as const, work: byNone, done: idOf }) }),
    // @ts-expect-error and nothing is not a key
    write: (write) => write({ args: () => undefined, work: byKeyAlone, done: idOf }),
    // @ts-expect-error for work that may be either, one of which needs the key
    run: (run) => run({ args: () => undefined, work: byKeyOrNothing, done: idOf }),
  }),
  state<{ data: { n: number } }, never, JobOrKey>()({
    data: { n: 0 },
    answers: (answer) => ({
      GET: answer({ prepare: () => 'job' as const, work: byNoInput, done: askedCount }),
      PUT: answer({
        prepare: (key, { refuse }) => (flag ? key : refuse('none', 'has none')),
        work: bySignature,
        done: askedStop,
      }),
    }),
  }),
  state<{ data: { n: number } }, never, JobOrKey>()({
    data: { n: 0 },
    answers: (answer) => ({
      // @ts-expect-error nor what an answer is asked with
      GET: answer({ work: byNone, done: askedUser }),
      // @ts-expect-error or prepares
      PUT: answer({ prepare: () => 'user' as const, work: byNone, done: askedUser }),
    }),
  }),
  // Where the `done` says nothing of it too
  state<{ data: { n: number }; calls: { one: { single: 'gone' } } }, never, Keyed>()({
    data: { n: 0 },
    answers: (answer) => ({
      GET: answer({ work: byNoneLast, done: askedAny }),
      PUT: answer({ prepare: () => 'gone' as const, work: byNoneLast, done: askedAny }),
      ALL: answer({ work: () => byNoneLast(), done: askedUser }),
    }),
    calls: ({ single }) => ({ one: single({ work: byNoneLast, done: () => {} }) }),
  }),
  state<{ data: { n: number }; calls: { one: { single: 'job' } } }, never, Keyed>()({
    data: { n: 0 },
    answers: (answer) => ({
      // @ts-expect-error what is prepared is no key
      GET: answer({ prepare: () => 'job' as const, work: byNoneLast, done: askedAny }),
      // @ts-expect-error nor what is asked with
      PUT: answer({ work: byNoneLast, done: askedAny }),
      // @ts-expect-error an ask that declares no `args` hands on a table with nothing in it, which is no key either
      ALL: answer({ work: byNoneLast, done: askedUser }),
    }),
    // @ts-expect-error nor what a call is called with
    calls: ({ single }) => ({ one: single({ work: byNoneLast, done: () => {} }) }),
  }),
]

// What an `args` makes is one thing to a run and a write, where it may be either of two as well
type OneOrNone = { kind: 'one'; id: string } | { kind: 'none' }
declare const eitherOf: OneOrNone
declare const findEither: <Of extends OneOrNone>(of: Of) => Promise<Of extends { kind: 'none' } ? null : User>
// holds: work.result-is-awaited
export const handedEitherInRun = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) => write({ args: () => eitherOf, work: findEither, done: idOrNone }),
    run: (run) => run({ args: () => eitherOf, work: findEither, done: (outcome) => void outcome }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error it may give a `null`
    run: (run) => run({ args: () => eitherOf, work: findEither, done: idOf }),
  }),
]

// And in a helper that is generic in its data: a field of it, or that or nothing, whatever the field is limited to, for
// work that has to be handed something and for work that need not
declare const byOwner: (of: Readonly<User>) => Promise<null>
declare const byOwnerOrNull: (of: User | null) => Promise<null>
declare const byOwnerOrName: {
  (of: User | null): Promise<User>
  (of: string): Promise<null>
}
// holds: work.handed-fits
export const handedOwnField = <
  Name extends string,
  Owner extends User,
  Perhaps extends User | null,
  Is extends boolean,
>(data: {
  own: Name
  owner: Owner
  perhaps: Perhaps
  is: Is
}) => [
  state<{ data: { own: Name; owner: Owner; perhaps: Perhaps; is: Is } }>()({
    data,
    loads: (load) => ({
      own: load({ from: ['own'], args: ({ own }) => own, work: byKeyAlone, done: idOf }),
      owner: load({
        from: ['is', 'owner'],
        args: ({ is, owner }) => (is ? owner : null),
        work: byOwner,
        done: idOrNone,
      }),
      perhaps: load({
        from: ['is', 'perhaps'],
        args: ({ is, perhaps }) => (is ? perhaps : null),
        work: byOwnerOrNull,
        done: idOrNone,
      }),
      typed: load({ from: ['own'], args: ({ own }) => own, work: byTextOrNone, done: idOrNone }),
    }),
    write: (write) => write({ args: ({ own }) => own, work: byNoneOrText, done: idOrNone }),
    run: (run) => run({ args: ({ own }) => own, work: byTextOrNone, done: () => {} }),
  }),
  state<{ data: { own: Name; owner: Owner; perhaps: Perhaps; is: Is } }>()({
    data,
    write: (write) => write({ args: ({ is, owner }) => (is ? owner : null), work: byOwnerOrNull, done: idOrNone }),
    run: (run) => run({ args: ({ is, owner }) => (is ? owner : null), work: byOwnerOrName, done: idOf }),
  }),
  state<{ data: { own: Name; owner: Owner; perhaps: Perhaps; is: Is } }>()({
    data,
    loads: (load) => ({
      // @ts-expect-error a length is no text
      own: load({ from: ['own'], args: ({ own }) => own.length, work: byKeyAlone, done: idOf }),
      owner: load({
        from: ['is', 'owner'],
        args: ({ is, owner }) => (is ? owner : null),
        // @ts-expect-error an owner is none
        work: byTextOrNone,
        done: idOrNone,
      }),
      // @ts-expect-error what is promised is not there yet
      later: load({ from: ['own'], args: ({ own }) => Promise.resolve(own), work: byTextOrNone, done: idOrNone }),
    }),
    // @ts-expect-error in a write
    write: (write) => write({ args: ({ own }) => own.length, work: byNoneOrText, done: idOrNone }),
    // @ts-expect-error in either order
    run: (run) => run({ args: ({ own }) => own.length, work: byTextOrNone, done: () => {} }),
  }),
]

// A field that may be nothing by what its `T` is limited to, as it is, and one for work whose signatures name a literal
declare const byAny: (of: any) => Promise<User>
declare const byKeyIfAny: (key?: string) => Promise<User>
declare const byAnyKey: {
  (key: 'gone'): Promise<null>
  (key: string): Promise<User>
}
type HeldAsIs<Key, Perhaps, None> = { data: { key: Key; perhaps: Perhaps; none: None }; calls: { one: 'single' } }
// holds: work.result-is-awaited
export const handedFieldAsIs = <
  Key extends string,
  Perhaps extends User | null,
  None extends string | undefined,
>(data: {
  key: Key
  perhaps: Perhaps
  none: None
}) => [
  state<HeldAsIs<Key, Perhaps, None>>()({
    data,
    loads: (load) => ({
      perhaps: load({ from: ['perhaps'], args: ({ perhaps }) => perhaps, work: byOwnerOrNull, done: idOrNone }),
      any: load({ from: ['perhaps'], args: ({ perhaps }) => perhaps, work: byAny, done: idOf }),
      key: load({ from: ['key'], args: ({ key }) => key, work: byAnyKey, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: ({ key }) => key, work: byAnyKey, done: idOf }) }),
    write: (write) => write({ args: ({ perhaps }) => perhaps, work: byOwnerOrNull, done: idOrNone }),
    run: (run) => run({ args: ({ none }) => none, work: byKeyIfAny, done: idOf }),
  }),
  state<HeldAsIs<Key, Perhaps, None>>()({
    data,
    calls: ({ single }) => ({ one: single({ args: ({ perhaps }) => perhaps, work: byOwnerOrNull, done: idOrNone }) }),
    write: (write) => write({ args: ({ perhaps }) => perhaps, work: byAny, done: idOf }),
    run: (run) => run({ args: ({ key }) => key, work: byAnyKey, done: idOf }),
  }),
  state<HeldAsIs<Key, Perhaps, None>>()({
    data,
    loads: (load) => ({
      // @ts-expect-error of any text the work gives a user
      key: load({ from: ['key'], args: ({ key }) => key, work: byAnyKey, done: noneOf }),
    }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: ({ key }) => key, work: byAnyKey, done: noneOf }) }),
    // @ts-expect-error the user may be none
    write: (write) => write({ args: ({ perhaps }) => perhaps, work: byOwner, done: idOrNone }),
    // @ts-expect-error in a run
    run: (run) => run({ args: ({ perhaps }) => perhaps, work: byOwner, done: idOrNone }),
  }),
]

// For work that takes anything but nothing, in a load, which hands on no `null` that a field may be
declare const byThing: (of: {}) => Promise<User>
declare const byThingIfAny: (of?: {}, scope?: { signal: unknown }) => Promise<User>
// holds: work.handed-fits
export const handedThing = <
  Perhaps extends User | null,
  Text extends string | undefined,
  Later extends Promise<User> | null,
>(data: {
  perhaps: Perhaps
  text: Text
  later: Later
}) => [
  state<{ data: { perhaps: Perhaps; text: Text; later: Later } }>()({
    data,
    loads: (load) => ({
      perhaps: load({ from: ['perhaps'], args: ({ perhaps }) => perhaps, work: byThing, done: idOf }),
      made: load({ args: () => data.perhaps, work: byThing, done: () => {} }),
      text: load({ from: ['text'], args: ({ text }) => text, work: byThing, done: idOf }),
      ifAny: load({ from: ['perhaps'], args: ({ perhaps }) => perhaps, work: byThingIfAny, done: idOf }),
      // @ts-expect-error what is promised is not there yet
      later: load({ from: ['later'], args: ({ later }) => later, work: byThing, done: idOf }),
      // @ts-expect-error nor for work that may be handed nothing
      laterIfAny: load({ from: ['later'], args: ({ later }) => later, work: byThingIfAny, done: idOf }),
    }),
    // @ts-expect-error a run hands on the `null`
    run: (run) => run({ args: ({ perhaps }) => perhaps, work: byThing, done: idOf }),
  }),
]

// What is left of a `T` after a `!`, a `??` or an `if` may still be a promise, where the limit of the `T` says so
declare const byThingInPart: (of: Partial<User>) => Promise<User>
declare const byThingOrText: (of: {} | string) => Promise<User>
declare const isObject: (of: unknown) => of is object
type HeldLeft<Perhaps, Later> = { data: { perhaps: Perhaps; later: Later }; calls: { one: 'single' } }
// holds: work.handed-fits
export const handedWhatIsLeft = <
  Perhaps extends User | null,
  Later extends User | Promise<User> | null,
  Mine extends User,
>(
  data: { perhaps: Perhaps; later: Later },
  user: User,
  part: Partial<Mine>,
) => [
  state<HeldLeft<Perhaps, Later>>()({
    data,
    loads: (load) => ({
      sure: load({ from: ['perhaps'], args: ({ perhaps }) => perhaps!, work: byThing, done: idOf }),
      either: load({ args: () => data.perhaps ?? user, work: byThing, done: () => {} }),
      part: load({ args: () => part, work: byThingInPart, done: idOf }),
      checked: load({ args: () => (typeof data.perhaps === 'object' ? data.perhaps : user), work: byAny, done: idOf }),
      orText: load({ from: ['perhaps'], args: ({ perhaps }) => perhaps, work: byThingOrText, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: () => data.perhaps!, work: byThing, done: idOf }) }),
    write: (write) => write({ done: (outcome) => void outcome.ok, work: byThing, args: (own) => own.perhaps! }),
    run: (run) =>
      run({
        args: ({ perhaps }) => {
          if (!perhaps) return user
          return perhaps
        },
        work: byThing,
        done: idOf,
      }),
  }),
  state<HeldLeft<Perhaps, Later>>()({
    data,
    loads: (load) => ({
      // @ts-expect-error what is promised is not there yet
      sure: load({ from: ['later'], args: ({ later }) => later!, work: byThing, done: idOf }),
      // @ts-expect-error nor beside something else
      either: load({ args: () => data.later ?? user, work: byThing, done: () => {} }),
      // @ts-expect-error nor for one of several things
      orNone: load({ args: () => (data.later ? data.later : null), work: byThing, done: () => {} }),
      // @ts-expect-error nor for what is an object, as a promise is
      checked: load({ args: () => (isObject(data.later) ? data.later : user), work: byThing, done: () => {} }),
    }),
    // @ts-expect-error in a call
    calls: ({ single }) => ({ one: single({ args: () => data.later!, work: byThing, done: idOf }) }),
    // @ts-expect-error in a write, where the `args` is last
    write: (write) => write({ done: (outcome) => void outcome.ok, work: byThing, args: (own) => own.later! }),
    run: (run) =>
      run({
        // @ts-expect-error in a run, after an `if`
        args: ({ later }) => {
          if (!later) return user
          return later
        },
        work: byThing,
        done: idOf,
      }),
  }),
]

// After a check that it is an object a `T` may still be a `null`, which is no promise, or a promise, which is an object
// holds: work.handed-fits
export const handedWhatIsObject = <Perhaps extends User | null, Later extends User | Promise<User> | null>(
  data: { perhaps: Perhaps; later: Later },
  user: User,
) => [
  state<HeldLeft<Perhaps, Later>>()({
    data,
    loads: (load) => ({
      it: load({ args: () => (typeof data.perhaps === 'object' ? data.perhaps : user), work: byThing, done: idOf }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: () => (typeof data.perhaps === 'object' ? data.perhaps : user),
        work: byOwnerOrNull,
        done: idOrNone,
      }),
    }),
    run: (run) =>
      run({
        args: ({ perhaps }) => (typeof perhaps === 'object' ? perhaps : user),
        work: byOwnerOrNull,
        done: idOrNone,
      }),
  }),
  state<HeldLeft<Perhaps, Later>>()({
    data,
    calls: ({ single }) => ({
      // @ts-expect-error what is promised is not there yet
      one: single({ args: () => (isObject(data.later) ? data.later : user), work: byThing, done: idOf }),
    }),
    run: (run) =>
      run({
        // @ts-expect-error for a run
        args: ({ later }) => (typeof later === 'object' && later ? later : user),
        work: byThing,
        done: idOf,
      }),
  }),
  state<{ data: { later: Later } }>()({
    data,
    loads: (load) => ({
      // @ts-expect-error for a load, which by a `null` asks for nothing
      it: load({ args: () => (typeof data.later === 'object' ? data.later : user), work: byThing, done: idOf }),
    }),
  }),
]

// A field may be declared as what is left of a `T`, and so may one further in
type HeldAsLeft<Of> = {
  data: { own: NonNullable<Of>; at: { own: NonNullable<Of> }; object: Of & object }
  calls: { one: 'single' }
}
declare const byAnyKind: <Of>(of: Of) => Promise<User>
// holds: work.handed-fits
export const handedDeclaredLeft = <Perhaps extends User | null, Later extends User | Promise<User> | null>(
  data: HeldAsLeft<Perhaps>['data'],
  later: HeldAsLeft<Later>['data'],
) => [
  state<HeldAsLeft<Perhaps>>()({
    data,
    loads: (load) => ({
      own: load({ from: ['own'], args: ({ own }) => own, work: byThing, done: idOf }),
      further: load({ from: ['at'], args: ({ at }) => at.own, work: byAnyKind, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: ({ object }) => object, work: byThing, done: idOf }) }),
    write: (write) => write({ args: ({ own }) => own, work: byAnyKind, done: idOf }),
    run: (run) => run({ args: ({ own }) => own, work: byThing, done: idOf }),
  }),
  state<HeldAsLeft<Later>>()({
    data: later,
    loads: (load) => ({
      // @ts-expect-error what is promised is not there yet
      own: load({ from: ['own'], args: ({ own }) => own, work: byThing, done: idOf }),
      // @ts-expect-error nor further in
      further: load({ from: ['at'], args: ({ at }) => at.own, work: byAnyKind, done: idOf }),
    }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: ({ object }) => object, work: byThing, done: idOf }) }),
    // @ts-expect-error for a write
    write: (write) => write({ args: ({ own }) => own, work: byAnyKind, done: idOf }),
    // @ts-expect-error for a run
    run: (run) => run({ args: ({ own }) => own, work: byThing, done: idOf }),
  }),
]

// A table of what a `T` has is that table, whatever the `T` is, and what is made may hold itself
type HoldsItself = string | number | null | HoldsItself[] | { [key: string]: HoldsItself }
declare const holdsItself: HoldsItself
declare const logAll: (...of: unknown[]) => Promise<User>
export const handedTable = <Of>(own: Partial<Of>, texts: { [K in keyof Of]: string }) =>
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load({ args: () => own, work: byThing, done: idOf }),
      texts: load({ args: () => texts, work: byAnyKind, done: idOf }),
      nested: load({ args: () => holdsItself, work: logAll, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: () => texts, work: byThing, done: idOf }) }),
    write: (write) => write({ args: () => holdsItself, work: logAll, done: idOf }),
    run: (run) => run({ args: () => own, work: (of: Partial<Of>) => byThing(of), done: idOf }),
  })

// What is beside a `{}` still says what a function in it is given, and what a `{}` has may be asked to be of a type
declare const byThingOrEach: (of: {} | { each: (n: number) => void }) => Promise<User>
declare const bySaying: (of: { toString(): string }) => Promise<User>
// holds: work.handed-fits
export const handedBesideThing = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      each: load({ args: () => ({ each: (n) => void n.toFixed() }), work: byThingOrEach, done: idOf }),
      says: load({ args: () => 'a text', work: bySaying, done: idOf }),
    }),
    run: (run) => run({ args: () => ({ each: (n) => void n.toFixed() }), work: byThingOrEach, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error it says a number
    loads: (load) => ({ it: load({ args: () => ({ toString: () => 5 }), work: bySaying, done: idOf }) }),
    // @ts-expect-error for a run
    run: (run) => run({ args: () => ({ toString: () => 5 }), work: bySaying, done: idOf }),
  }),
]

// What an `args` makes may have a function in it, also where the work is written first
export const handedAfterWork = state<{ data: { n: number }; calls: { one: { single: number } } }>()({
  data: { n: 0 },
  calls: ({ single }) => ({
    one: single({ work: (of) => byAnyKind(of), args: (n) => ({ n, stop() {} }), done: idOf }),
  }),
})

// What is made may have a method that uses `this`, which is what was made, and in a table within it that table
declare const byTextOrThing: { (of: string): Promise<User>; (of: {}): Promise<User> }
declare const byStopping: (of: { stop?: () => void }) => Promise<User>
// holds: work.handed-fits
export const handedThis = [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load({
        args: () => ({
          up() {
            return this.now() + 1
          },
          now() {
            return 1
          },
        }),
        work: byThing,
        done: idOf,
      }),
      read: load({
        from: ['n'],
        args: ({ n }) => ({
          n,
          get next() {
            return this.n + 1
          },
        }),
        work: byAnyKind,
        done: idOf,
      }),
      none: load({
        from: ['n'],
        args: ({ n }) =>
          n
            ? {
                n,
                next() {
                  return this.n + 1
                },
              }
            : null,
        work: byThing,
        done: idOf,
      }),
      left: load({
        from: ['n'],
        args: ({ n }) =>
          n
            ? {
                n,
                next() {
                  return this.n + 1
                },
              }
            : undefined,
        work: byThing,
        done: idOf,
      }),
      within: load({
        args: () => ({
          at: {
            n: 1,
            next() {
              return this.n + 1
            },
          },
        }),
        work: byThing,
        done: idOf,
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: () => ({
          n: 1,
          next() {
            return this.n + 1
          },
        }),
        work: byTextOrThing,
        done: (of) => void of.ok,
      }),
    }),
    write: (write) =>
      write({
        args: () => ({
          n: 1,
          next() {
            return this.n + 1
          },
        }),
        work: byTextOrThing,
        done: (of) => void of.ok,
      }),
    run: (run) =>
      run({
        args: () => ({
          n: 1,
          next() {
            return this.n + 1
          },
        }),
        work: byTextOrThing,
        done: (of) => void of.ok,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({
        args: () => ({
          n: 1,
          next(): number {
            // @ts-expect-error it has no such field
            return this.gone
          },
        }),
        work: byThing,
        done: idOf,
      }),
      within: load({
        args: () => ({
          n: 1,
          at: {
            next(): number {
              // @ts-expect-error nor has the table that the method is in
              return this.n
            },
          },
        }),
        work: byThing,
        done: idOf,
      }),
      // @ts-expect-error a method that the work asks for is misspelt
      misspelt: load({ args: () => ({ stpo: (): void => {} }), work: byStopping, done: idOf }),
    }),
    // @ts-expect-error for a run
    run: (run) => run({ args: () => ({ stpo: () => {} }), work: byStopping, done: idOf }),
  }),
]

// What is made may be a function, and in a helper a field that is what is left of a `T`
declare const byTexts: (of: readonly string[]) => Promise<User>
declare const byLimit: (of: { limit?: number }) => Promise<User>
declare const byLimitWithin: (of: { at: { limit?: number } }) => Promise<User>
declare const byTextOrLimit: { (of: string): Promise<User>; (of: { limit?: number }): Promise<User> }
// holds: work.handed-fits
export const handedLeftOver = <
  Texts extends string | string[],
  Own extends User | null,
  Later extends string | Promise<string> | null,
>(
  own: Exclude<Texts, string>,
  user: Own,
  later: Later,
) => [
  state<{ data: { own: Exclude<Texts, string> }; calls: { one: 'single' } }>()({
    data: { own },
    loads: (load) => ({
      own: load({ from: ['own'], args: (d) => d.own, work: byTexts, done: idOf }),
      makes: load({ args: () => () => 1, work: byAnyKind, done: idOf }),
      either: load({ from: ['own'], args: (d) => (d.own.length ? () => 'a' : null), work: byAnyKind, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: (d) => d.own, work: byTextOrThing, done: idOf }) }),
    write: (write) => write({ args: ({ own: texts }) => texts, work: byTextOrThing, done: idOf }),
    run: (run) => run({ args: (d) => d.own, work: byTextOrThing, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error a user has none of what the work asks for
      own: load({ args: () => user!, work: byLimit, done: idOf }),
      // @ts-expect-error nor with a field that is misspelt
      misspelt: load({ args: () => ({ ...user, limti: 1 }), work: byLimit, done: idOf }),
    }),
    // @ts-expect-error for a write
    write: (write) => write({ args: () => user!, work: byTextOrLimit, done: idOf }),
    // @ts-expect-error a promise has none of it either
    run: (run) => run({ args: () => later!, work: byLimit, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error nor has a user in a table
    run: (run) => run({ args: () => ({ at: user! }), work: byLimitWithin, done: idOf }),
  }),
]

// In a helper what is made may have a `T` in it, beside a method or a getter that uses `this` or with none
interface Linked {
  n: number
  next?: Linked
}
declare const linked: Linked
declare const byCountWithin: (of: { at: { n: number } }) => Promise<User>
declare const byTextOrLimitWithin: { (of: string): Promise<User>; (of: { at: { limit?: number } }): Promise<User> }
declare const byDeeper: (of: { a: { b: { c: { limit?: number } } } }) => Promise<User>
// holds: work.handed-fits
export const handedWithin = <
  Own extends User | null,
  Later extends string | Promise<string> | null,
  Works extends (of: { limit?: number }) => Promise<User>,
>(
  own: Own,
  later: Later,
  work: Works,
) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load({
        args: () => ({
          own,
          name() {
            return this.own
          },
        }),
        work: byThing,
        done: idOf,
      }),
      read: load({
        args: () => ({
          own,
          get name() {
            return this.own
          },
        }),
        work: byThing,
        done: idOf,
      }),
      within: load({
        args: () => ({
          own,
          at: {
            n: 0,
            more: 1,
            next() {
              return this.more
            },
          },
        }),
        work: byCountWithin,
        done: idOf,
      }),
      readWithin: load({
        args: () => ({
          own,
          at: {
            n: 0,
            more: 1,
            get next() {
              return this.more
            },
          },
        }),
        work: byCountWithin,
        done: idOf,
      }),
      listed: load({
        args: () => [
          {
            own,
            name() {
              return this.own
            },
          },
        ],
        work: byTextOrThing,
        done: (outcome) => void outcome.ok,
      }),
      set: load({
        args: () => ({
          n: 0,
          list: [1],
          get now() {
            return this.n
          },
          set now(to: number) {},
        }),
        work: byThing,
        done: idOf,
      }),
      linked: load({ args: () => ({ linked }), work: byThing, done: idOf }),
      any: load({
        args: () =>
          flag
            ? {
                id: 'a',
                name() {
                  return this.id
                },
              }
            : JSON.parse('1'),
        work: byThing,
        done: idOf,
      }),
    }),
    write: (write) =>
      write({
        args: () =>
          flag
            ? { own }
            : {
                n: 0,
                get next() {
                  return this.n
                },
              },
        work: byTextOrThing,
        done: (outcome) => void outcome.ok,
      }),
    run: (run) =>
      run({
        args: () =>
          flag
            ? {
                id: 'a',
                name() {
                  return this.id
                },
              }
            : JSON.parse('1'),
        work: byTextOrThing,
        done: idOf,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error a user has none of what the work asks for there
    loads: (load) => ({ it: load({ args: () => ({ at: own! }), work: byLimitWithin, done: idOf }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error nor three tables deep
    loads: (load) => ({ it: load({ args: () => ({ a: { b: { c: own! } } }), work: byDeeper, done() {} }) }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error for a call of work with several signatures
    calls: ({ single }) => ({ one: single({ args: () => ({ at: own! }), work: byTextOrLimitWithin, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error for a write, also beside a method in another table
    write: (write) => write({ args: () => ({ at: own!, in: { stop() {} } }), work: byTextOrLimitWithin, done() {} }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error a promise has none of it either
    run: (run) => run({ args: () => ({ at: later! }), work: byTextOrLimitWithin, done: () => {} }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error for work with one signature beside a method of its own too
    run: (run) => run({ args: () => ({ at: own!, stop() {} }), work: byLimitWithin, done: () => {} }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error work of a helper may ask for a field that is misspelt here
    calls: ({ single }) => ({ one: single({ args: () => ({ limti: 1 }), work, done: idOf }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error or for a table and not for a text
    write: (write) => write({ args: () => 'a', work, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error for a run
    run: (run) => run({ args: () => ({ limti: 1 }), work, done: idOf }),
  }),
]

// The type of what is in what is made may hang on itself, or never end
type Seven = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g'
type Growing<At extends string> = { [K in `${Seven}${Seven}`]: Growing<`${At}.${K}`> }
declare const byGrowing: { (of: string): Promise<User>; (of: { all: Growing<''> }): Promise<User> }
declare const byLimits: { (of: string): Promise<User>; (of: { limit?: number }[]): Promise<User> }
declare const byId: (of: { id: string }) => Promise<User>
declare const byTextOrObject: { (of: string): Promise<User>; (of: object): Promise<User> }
// holds: work.handed-fits
export const handedUnasked = <
  Own extends User | null,
  Works extends (of: { n: number }) => Promise<User>,
  Limit,
  Pages extends (of: { limit?: number }) => Promise<User>,
>(
  own: Own,
  work: Works,
  pages: Pages,
  all: Growing<''>,
  byOwnLimit: (of: { limit?: Limit }) => Promise<User>,
) => [
  state<{ data: { n: number }; calls: { one: 'single'; two: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      set: load({
        args: () => ({
          at: {
            n: 1,
            get now() {
              return this.n
            },
            set now(to) {},
          },
        }),
        work: byThing,
        done: idOf,
      }),
      spread: load({
        args: () => ({
          ...own!,
          up() {
            return this.id
          },
        }),
        work: byId,
        done: idOf,
      }),
      generic: load({
        args: () => ({
          n: 1,
          by<Of>(of: Of) {
            return [this.n, of] as const
          },
        }),
        work: byAnyKind,
        done: idOf,
      }),
      ofHelper: load({
        args: () => ({
          n: 1,
          next() {
            return this.n
          },
        }),
        work,
        done: idOf,
      }),
      listed: load({
        args: () => [
          [
            {
              own,
              name() {
                return this.own
              },
            },
          ],
        ],
        work: byTextOrThing,
        done: (outcome) => void outcome.ok,
      }),
      all: load({ args: () => ({ all }), work: byGrowing, done: idOf }),
      whole: load({
        args: () => ({
          ...own!,
          up() {
            return this.id
          },
        }),
        work: byObject,
        done: idOf,
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: () => ({
          ...own!,
          up() {
            return this.id
          },
        }),
        work: byTextOrThing,
        done: idOf,
      }),
      two: single({
        args: () =>
          ({
            n: 1,
            next() {
              return this.n
            },
          }) as const,
        work: byTextOrObject,
        done: (outcome) => void outcome.ok,
      }),
    }),
    write: (write) =>
      write({
        args: () => ({
          n: 1,
          get now() {
            return this.n
          },
          set now(to) {},
        }),
        work: byTextOrThing,
        done: idOf,
      }),
    run: (run) =>
      run({
        args: () => ({
          n: 1,
          by<Of>(of: Of) {
            return [this.n, of] as const
          },
        }),
        work: byTextOrThing,
        done: idOf,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error a user has none of what the work asks for in a list
    loads: (load) => ({ it: load({ args: () => [own!], work: byLimits, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error for a run
    run: (run) => run({ args: () => [own!], work: byLimits, done: () => {} }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error what the work asks for may be of a `T` of the helper too
    loads: (load) => ({ it: load({ args: () => ({ limti: 1 }), work: byOwnLimit, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error and the work a `T` itself
    loads: (load) => ({ it: load({ args: () => ({ limti: 1 }), work: pages, done: () => {} }) }),
  }),
]

// A `T` that fits stands beside a method that uses `this`, and one that the work asks for nothing of is refused
declare const byLimitIfAny: (of?: { limit?: number }) => Promise<User>
declare const byLimitOrCount: (of: { at: { limit?: number } | { n: number } }) => Promise<User>
declare const byLimitOrOther: (of: { at: { limit?: number } } | { n: number }) => Promise<User>
declare const byAnyOf: {
  (of: string): Promise<User>
  (of: ({ at: { limit?: number } } | { n: number })[]): Promise<User>
}
// holds: work.handed-fits
export const handedBeside = <
  Own extends { limit: number },
  Other extends User | null,
  Table extends { at: User } | null,
>(
  own: Own,
  other: Other,
  table: Table,
  held: { at: Other & {} },
  count: { n: number },
) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      perhaps: load({
        from: ['n'],
        args: ({ n }) =>
          n
            ? {
                at: own,
                more: 1,
                next() {
                  return this.more
                },
              }
            : null,
        work: byLimitWithin,
        done: idOf,
      }),
      nothing: load({
        from: ['n'],
        args: ({ n }) =>
          n
            ? {
                at: own,
                more: 1,
                next() {
                  return this.more
                },
              }
            : undefined,
        work: byLimitWithin,
        done: idOf,
      }),
      generic: load({
        args: () => ({
          at: own,
          more: 1,
          by<Of>(of: Of) {
            return [this.more, of] as const
          },
        }),
        work: byLimitWithin,
        done: idOf,
      }),
    }),
    run: (run) =>
      run({
        args: () => [
          { at: own },
          {
            n: 0,
            more: 1,
            by<Of>(of: Of) {
              return [this.more, of] as const
            },
          },
        ],
        work: byAnyOf,
        done: (outcome) => void outcome.ok,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error a user has none of what the work asks for in a table of a `T`
    loads: (load) => ({ it: load({ args: () => table!, work: byLimitWithin, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error nor of what it asks for as one of two
    loads: (load) => ({ it: load({ args: () => ({ at: other! }), work: byLimitOrCount, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error nor in one of two that are made
    loads: (load) => ({ it: load({ args: () => (flag ? held : count), work: byLimitOrOther, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error what may be left out is asked for as well
    loads: (load) => ({ it: load({ args: () => ({ limti: 1 }), work: byLimitIfAny, done: () => {} }) }),
  }),
]

// What is made is held to all that the work takes, wherever that is asked for and however what is made is written
declare const saved: () => void | Promise<User>
declare const byNoneOrLimit: { (): Promise<User>; (of: { limit?: number }): Promise<User> }
declare const byLimitOrNone: { (of: { limit?: number }): Promise<User>; (): Promise<User> }
declare const byLimitGiven: { (of: string): Promise<User>; (of: { at: () => { limit?: number } }): Promise<User> }
declare const byLimitMap: { (of: string): Promise<User>; (of: Map<string, { limit?: number }>): Promise<User> }
declare const byDeepest: (of: { a: { b: { c: { d: { e: { limit?: number } } } } } }) => Promise<User>
declare const user: User
declare const paged: { readonly at: User }
// holds: work.handed-fits
export const handedHeldTo = [
  state<{ data: { n: number }; calls: { one: 'single'; two: 'single'; read: 'single'; later: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      none: load({ args: () => ({ limit: 1 }), work: byNoneOrLimit, done: idOf }),
      // @ts-expect-error a signature that takes nothing does not take what the other has nothing of
      first: load({ args: () => ({ limti: 1 }), work: byNoneOrLimit, done: idOf }),
      // @ts-expect-error wherever it stands
      last: load({ args: () => ({ limti: 1 }), work: byLimitOrNone, done: idOf }),
      // @ts-expect-error nor does it take a text
      text: load({ args: () => 'a', work: byNoneOrLimit, done: idOf }),
      // @ts-expect-error what cannot be written is asked for as well
      fixed: load({ args: () => ({ at: { limti: 1 } }) as const, work: byTextOrLimitWithin, done: idOf }),
      // @ts-expect-error and what is in as many tables as there are
      deepest: load({ args: () => ({ a: { b: { c: { d: { e: { limti: 1 } } } } } }), work: byDeepest, done: idOf }),
    }),
    calls: ({ single }) => ({
      // @ts-expect-error for a call
      one: single({ args: () => ({ limti: 1 }), work: byNoneOrLimit, done: idOf }),
      read: single({
        args: () =>
          // @ts-expect-error also beside a method that uses `this`, in what is `as const`
          ({
            limti: 1,
            up() {
              return typeof this
            },
          }) as const,
        work: page,
        done: (it) => void it.ok,
      }),
      // @ts-expect-error a promise that may be made is not there yet, whatever the work takes
      later: single({ args: (_n) => saved(), work: byAny, done: idOf }),
      // @ts-expect-error what a map has in it is asked for
      two: single({ args: () => new Map([['a', user]]), work: byLimitMap, done: idOf }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error for a run
    run: (run) => run({ args: () => ({ limti: 1 }), work: byNoneOrLimit, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error for a write
    write: (write) => write({ args: () => ({ limti: 1 }), work: byLimitOrNone, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error what a table that is only read has in it is asked for
    run: (run) => run({ args: () => paged, work: byTextOrLimitWithin, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error and what a function gives
    write: (write) => write({ args: () => ({ at: () => user }), work: byLimitGiven, done: idOf }),
  }),
]

// What is made is read as the work takes it, beside a method that uses `this`: a text as it is, and a list as a pair.
// It may have a field more than the work names, wherever it is, and the `done` may stand before it
type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
type Rows = `${'a' | 'b' | 'c' | 'd'}${Digit}${Digit}`
type Row = { [K in Rows]: { kind: K } & { [F in `${K}${Digit}`]: number } }[Rows]
declare const byRow: (of: Row) => Promise<User>
declare const byAnyKeys: (of: Record<string, any>) => Promise<User>
declare const byTextOrAny: { (of: string): Promise<User>; (of: any): Promise<User> }
declare const byEitherKind: (of: { kind: 'a' | 'b' }) => Promise<User>
type EitherKind = { kind: 'a' | 'b' }
declare const byNamedKind: (of: EitherKind) => Promise<User>
declare const byPairIn: (of: { at: [number, string] }) => Promise<User>
declare const byCount: (of: { n: number }) => Promise<User>
declare const byCounting: (of: { at: { n: number; up(): number } }) => Promise<User>
declare const byAsManyAs: <Of extends { n: number }>(of: Of) => Promise<User>
// holds: work.handed-fits
export const handedAsTaken = <Own extends User | null>(
  own: Own,
  row: Row,
  all: Growing<''>,
  byOwn: (of: { own: User | null }) => Promise<User>,
) => [
  state<{ data: { n: number }; calls: { one: 'single'; again: 'single'; two: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      row: load({ args: () => row, work: byRow, done: idOf }),
      all: load({ args: () => all, work: byAny, done: idOf }),
      any: load({
        args: () => ({
          n: 1,
          get now() {
            return this.n
          },
          set now(to) {},
        }),
        work: byAny,
        done: idOf,
      }),
      keys: load({
        args: () => ({
          n: 1,
          get now() {
            return this.n
          },
          set now(to) {},
        }),
        work: byAnyKeys,
        done: idOf,
      }),
      beside: load({
        args: () => ({
          own,
          n: 1,
          get now() {
            return this.n
          },
          set now(to: number) {},
        }),
        work: byOwn,
        done: idOf,
      }),
      kind: load({
        args: () => ({
          kind: 'a',
          more: 1,
          up() {
            return this.more
          },
        }),
        work: byEitherKind,
        done: idOf,
      }),
      // So it is where the type that the work takes has a name
      named: load({
        args: () => ({
          kind: 'a',
          more: 1,
          up() {
            return this.more
          },
        }),
        work: byNamedKind,
        done: idOf,
      }),
      wrong: load({
        args: () => ({
          kind: 'c',
          more: 1,
          up() {
            // @ts-expect-error and with it goes what `this` is
            return this.more
          },
        }),
        // @ts-expect-error it is none of the two
        work: byEitherKind,
        done: idOf,
      }),
      pair: load({
        args: () => ({
          at: [1, 'a'],
          more: 1,
          up() {
            return this.more
          },
        }),
        work: byPairIn,
        done: idOf,
      }),
      in: load({
        args: () => ({
          at: {
            n: 1,
            more: 1,
            up() {
              return this.more
            },
          },
        }),
        work: byCounting,
        done: idOf,
      }),
      perhaps: load({
        args: () =>
          flag && {
            n: 1,
            up() {
              return this.n
            },
          },
        work: byTextOrThing,
        done: idOf,
      }),
      later: load({
        done: (it) => void it.ok,
        args: () => ({
          n: 1,
          up() {
            return this.n
          },
        }),
        work: byCount,
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: () => ({
          kind: 'a',
          more: 1,
          up() {
            return this.more
          },
        }),
        work: byEitherKind,
        done: idOf,
      }),
      again: single({
        args: () => ({
          kind: 'a',
          more: 1,
          up() {
            return this.more
          },
        }),
        work: byNamedKind,
        done: idOf,
      }),
      two: single({
        done: (it) => void it.ok,
        args: () => ({
          n: 1,
          up() {
            return this.n
          },
        }),
        work: byCount,
      }),
    }),
    write: (write) =>
      write({
        done: (it) => void it.ok,
        args: () => ({
          n: 1,
          up() {
            return this.n
          },
        }),
        work: byAsManyAs,
      }),
    run: (run) =>
      run({
        args: () => ({
          n: 1,
          get now() {
            return this.n
          },
          set now(to) {},
        }),
        work: byTextOrAny,
        done: idOf,
      }),
  }),
]

// Beside types that are written out nothing is found, and the `args` is held to what they say
// holds: work.handed-fits
export const handedOutright = state<{
  data: { n: number }
  calls: { one: { single: number }; two: { single: number } }
}>()({
  data: { n: 0 },
  loads: (load) => ({
    right: load<number, User>({ args: () => 1, work: byAny, done: idOf }),
    // @ts-expect-error it makes a promise, which an `any` does not hide
    later: load<any, User>({ args: () => Promise.resolve(1), work: byAny, done: idOf }),
    // @ts-expect-error it makes no number
    wrong: load<number, User>({ args: () => 'a', work: byAny, done: idOf }),
  }),
  calls: ({ single }) => ({
    // @ts-expect-error for a call
    one: single<number, any, User>({ args: () => Promise.resolve(1), work: byAny, done: idOf }),
    two: single<number, number, User>({ args: (n) => n, work: byAny, done: idOf }),
  }),
})

// What is written may be either of two, each with an `args` that makes something else, and each is asked for what the
// work takes. Neither stands for the other, nor for what work made by a helper takes
declare const either: boolean
declare const byAtMost: (of: { limit?: number }) => Promise<User>
declare const noted: <Of, Gives>(work: (of: Of) => Gives) => (of: Of) => Gives
declare const as: <Made>(made: Made) => Made
declare const byCountTo: <Gives>(of: { n: number }) => Promise<Gives>
// holds: work.handed-fits
export const handedByEither = [
  state<{ data: { n: number }; calls: { one: 'single'; two: 'single'; three: 'single'; read: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      either: load(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: idOf }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: idOf },
      ),
      // Also where the `done` is read after the `args`, or the work is generic in what it gives
      reads: load(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: (it) => void it.ok }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: (it) => void it.ok },
      ),
      gone: load(
        either
          ? { args: () => ({ n: 1 }), work: byCountTo, done: (it) => void it.ok }
          : { args: () => null, work: byCountTo, done: (it) => void it.ok },
      ),
      goneOutright: load(
        either
          ? { args: () => ({ n: 1 }), work: byCountTo, done: () => {} }
          : { args: () => null, work: byCountTo, done: () => {} },
      ),
      from: load({
        from: ['n'],
        ...(either ? { args: () => ({ n: 1 }) } : { args: ({ n }: { n: number }) => ({ n, b: 1 }) }),
        work: byCount,
        done: idOf,
      }),
      wrong: load(
        // @ts-expect-error the second makes nothing that the work asks for
        either
          ? { args: () => ({ limit: 1 }), work: byAtMost, done: idOf }
          : { args: () => ({ limti: 1 }), work: byAtMost, done: idOf },
      ),
      // @ts-expect-error nor does this, for work made by a helper
      noted: load({ args: () => ({ limti: 1 }), work: noted(byAtMost), done: (it) => void it.ok }),
    }),
    calls: ({ single }) => ({
      one: single(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: idOf }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: idOf },
      ),
      read: single(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: (it) => void it.ok }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: (it) => void it.ok },
      ),
      // What the `args` makes may be made by a helper, and use `this`
      two: single({
        args: () =>
          as({
            n: 1,
            up() {
              return this.n
            },
          }),
        work: byCount,
        done: idOf,
      }),
      // @ts-expect-error for a call
      three: single({ args: () => ({ limti: 1 }), work: noted(byAtMost), done: (it) => void it.ok }),
    }),
    run: (run) =>
      run(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: idOf }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: idOf },
      ),
    // @ts-expect-error in a write
    write: (write) => write({ args: () => ({ limti: 1 }), work: noted(byAtMost), done: (it) => void it.ok }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single(
        // @ts-expect-error for a call
        either
          ? { args: () => ({ limit: 1 }), work: byAtMost, done: idOf }
          : { args: () => ({ limti: 1 }), work: byAtMost, done: idOf },
      ),
    }),
    // @ts-expect-error in a run
    run: (run) => run({ args: () => ({ limti: 1 }), work: noted(byAtMost), done: (it) => void it.ok }),
    write: (write) =>
      write(
        // @ts-expect-error in a write
        either
          ? { args: () => ({ limit: 1 }), work: byAtMost, done: idOf }
          : { args: () => ({ limti: 1 }), work: byAtMost, done: idOf },
      ),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: (it) => void it.ok }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: (it) => void it.ok },
      ),
    write: (write) =>
      write(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: (it) => void it.ok }
          : { args: () => ({ n: 1, b: 1 }), work: byCount, done: (it) => void it.ok },
      ),
  }),
]
// A helper's own `args` is held to what the work takes as well
// holds: work.handed-fits
export const handedByOwn = <Path extends () => string>(path: Path) =>
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error a text has nothing that the work asks for
    loads: (load) => ({ it: load({ args: path, work: byAtMost, done: idOf }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: path, work: byAtMost, done: idOf }) }),
    // @ts-expect-error for a run
    run: (run) => run({ args: path, work: byAtMost, done: idOf }),
    write: (write) => write({ args: path, work: byText, done: idOf }),
  })

// So is what is left of its own `T`, also where the work may be handed nothing
// holds: work.handed-fits
export const handedOwnOrNone = <T extends User | null>(own: T) =>
  state<{ data: { n: number }; calls: { one: 'single'; two: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      // @ts-expect-error a `User` has nothing that the work asks for
      one: single({ args: () => own!, work: byNoneOrLimit, done: () => {} }),
      // @ts-expect-error whichever of the two is written first
      two: single({ args: () => own!, work: byLimitOrNone, done: idOf }),
    }),
    // @ts-expect-error for a run
    run: (run) => run({ args: () => own!, work: byLimitIfAny, done: () => {} }),
    // @ts-expect-error for a write
    write: (write) => write({ args: () => own!, work: byNoneOrLimit, done: idOf }),
  })

// A getter that uses `this` may be in one of two that an `args` may be, or that are written with one each
// holds: work.handed-fits
export const handedByGetter = [
  state<{ data: { n: number }; calls: { one: 'single'; two: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: () => {} }
          : {
              args: () => ({
                n: 1,
                get up() {
                  return this.n
                },
              }),
              work: byCount,
              done: () => {},
            },
      ),
      two: single({
        args: either
          ? () => ({ n: 1, a: 1 })
          : ({ n }) => ({
              n,
              get up() {
                return this.n
              },
            }),
        work: byCount,
        done: idOf,
      }),
    }),
    run: (run) =>
      run(
        either
          ? { args: () => ({ n: 1, a: 1 }), work: byCount, done: (it) => void it.ok }
          : {
              args: () => ({
                n: 1,
                get up() {
                  return this.n
                },
              }),
              work: byCount,
              done: (it) => void it.ok,
            },
      ),
    write: (write) =>
      write({
        args: either
          ? () => ({ n: 1, a: 1 })
          : ({ n }) => ({
              n,
              get up() {
                return this.n
              },
            }),
        work: byCount,
        done: (it) => void it.ok,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run({
        args: either
          ? () => ({ n: 1, a: 1 })
          : () => ({
              n: 1,
              get up() {
                // @ts-expect-error neither of the two has this
                return this.gone
              },
            }),
        work: byCount,
        done: idOf,
      }),
  }),
]

// What the work asks for may be what that getter gives, also where the `args` and the `done` are both handed something
declare const byUp: (of: { readonly up: number }) => Promise<User>
declare const byOwnUp: <Of extends { readonly up: number }>(of: Of) => Promise<User>
// holds: work.handed-fits
export const handedWhatGetterGives = [
  state<{ data: { n: number }; calls: { one: 'single'; wrong: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({
        from: ['n'],
        args: ({ n }) => ({
          n,
          get up() {
            return this.n
          },
        }),
        work: byUp,
        done: (it) => void it.ok,
      }),
      own: load({
        args: () => ({
          n: 1,
          get up() {
            return this.n
          },
        }),
        work: byOwnUp,
        done: (it) => void it.ok,
      }),
      text: load({
        from: ['n'],
        args: ({ n }) => ({
          n,
          get up() {
            return `${this.n}`
          },
        }),
        // @ts-expect-error a text is no number
        work: byUp,
        done: (it) => void it.ok,
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: ({ n }) => ({
          n,
          get up() {
            return this.n
          },
        }),
        work: byUp,
        done: (it) => void it.ok,
      }),
      wrong: single({
        args: ({ n }) => ({
          n,
          get up() {
            return `${this.n}`
          },
        }),
        // @ts-expect-error for a call
        work: byUp,
        done: (it) => void it.ok,
      }),
    }),
    write: (write) =>
      write({
        args: ({ n }) => ({
          n,
          get up() {
            return this.n
          },
        }),
        work: byUp,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: ({ n }) => ({
          n,
          get up() {
            return this.n
          },
        }),
        work: byUp,
        done: (it) => void it.ok,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) =>
      write({
        args: ({ n }) => ({
          n,
          // @ts-expect-error for a write
          get up() {
            return `${this.n}`
          },
        }),
        work: byUp,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: ({ n }) => ({
          n,
          // @ts-expect-error for a run
          get up() {
            return `${this.n}`
          },
        }),
        work: byUp,
        done: (it) => void it.ok,
      }),
  }),
]

// One `args` may give either of two, and each may use `this` for what it has itself
// holds: work.handed-fits
export const handedEitherMade = [
  state<{ data: { n: number }; calls: { one: 'single'; wrong: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({
        args: () =>
          either
            ? {
                n: 1,
                a: 1,
                up() {
                  return this.a
                },
              }
            : ({
                n: 1,
                up() {
                  return this.n
                },
              } as const),
        work: byCount,
        done: idOf,
      }),
      perhaps: load({
        args: () =>
          either &&
          (atHand
            ? {
                n: 1,
                up() {
                  return this.n
                },
              }
            : ({
                n: 1,
                up() {
                  return this.n
                },
              } as const)),
        work: byCount,
        done: idOf,
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: () =>
          either
            ? {
                n: 1,
                a: 1,
                up() {
                  return this.a
                },
              }
            : ({
                n: 1,
                up() {
                  return this.n
                },
              } as const),
        work: byCount,
        done: idOf,
      }),
      wrong: single({
        args: () =>
          either
            ? { n: 1, a: 1 }
            : {
                n: 1,
                up(): number {
                  // @ts-expect-error neither of the two has this
                  return this.gone
                },
              },
        work: byCount,
        done: idOf,
      }),
    }),
    write: (write) =>
      write({
        args: () =>
          either
            ? {
                n: 1,
                a: 1,
                up() {
                  return this.a
                },
              }
            : ({
                n: 1,
                up() {
                  return this.n
                },
              } as const),
        work: byCount,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: () =>
          either
            ? {
                n: 1,
                get up() {
                  return this.n
                },
              }
            : ({
                n: 1,
                get up() {
                  return this.n
                },
              } as const),
        work: byCount,
        done: () => {},
      }),
  }),
]

// Each of the two that an `args` may be is held to what the work takes, whatever the other one is: one that gives
// nothing of what is asked for does not hide that the other gives something else. One of them may be generic
declare const madeBefore: <Made>(made: Made) => () => Made
// holds: work.handed-fits
export const handedByEach = [
  state<{ data: { n: number }; calls: { one: 'single'; wrong: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({
        args: either
          ? () => ({
              n: 1,
              up() {
                return this.n
              },
            })
          : madeBefore({ n: 1, a: 1 }),
        work: byCount,
        done: () => {},
      }),
      generic: load({
        args: either ? () => ({ n: 1, a: 1 }) : <Of>(of: Of) => ({ n: 1, of }),
        work: byCount,
        done: () => {},
      }),
      misspelt: load({
        from: ['n'],
        // @ts-expect-error the first makes nothing that the work asks for
        args: either ? ({ n }) => ({ limti: n }) : () => ({}),
        work: byAtMost,
        done: idOf,
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: either ? () => ({ n: 1, a: 1 }) : <Of>(of: Of) => ({ n: 1, of }),
        work: byCount,
        done: () => {},
      }),
      // @ts-expect-error for a call
      wrong: single({ args: either ? () => ({}) : ({ n }) => ({ limti: n }), work: byAtMost, done: () => {} }),
    }),
    // @ts-expect-error for a write
    write: (write) => write({ args: either ? ({ n }) => ({ limit: `${n}` }) : () => ({}), work: byAtMost, done: idOf }),
    // @ts-expect-error for a run
    run: (run) => run({ args: either ? ({ n }) => ({ limti: n }) : () => ({}), work: byAtMost, done: () => {} }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) =>
      write({
        args: either ? () => ({ n: 1, a: 1 }) : <Of extends { n: number }>(of: Of) => of,
        work: byCount,
        done: idOf,
      }),
    run: (run) =>
      run({
        args: either
          ? () => ({
              n: 1,
              up(): number {
                // @ts-expect-error an `any` beside it does not hide that this is not there
                return this.gone
              },
            })
          : (): any => 1,
        work: byCount,
        done: () => {},
      }),
  }),
]

// What a helper makes of a type that nothing says is taken in a field that only one of the two makes. In one that both
// make an unknown thing is refused, as is anything else that does not fit
type Filled = {
  n: number
  seen?: Set<string>
  tag?: string
  said?: string | null
  ids?: string[]
  texts?: readonly string[]
  sets?: Set<string>[]
  of?: () => string
  at?: { x: string }
  tree?: Tree
  on?: (of: string) => void
  each?: (to: (one: 'a' | 'b') => void) => void
  later?: Promise<string>
  by?: Map<string, 'a' | 'b'>
}
interface Tree {
  readonly kids: Tree[]
  readonly up: Tree | null
  graft(of: Tree): Tree
}
declare const byFilled: (of: Filled) => Promise<User>
declare const fieldsMissing: { x?: number }
declare const ofFilled: (of: Filled) => { close(): void }
declare const tree: Tree
declare const cached: <T>(key: string) => T | undefined
declare const parsedAs: <T>(text: string) => T
declare const emptyList: <T>() => T[]
declare const emptyToRead: <T>() => readonly T[]
// holds: work.handed-fits
export const handedUnfound = [
  state<{ data: { n: number }; calls: { one: 'single'; wrong: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single({
        args: either ? ({ n }) => ({ n, sets: [new Set()], of: () => parsedAs('x') }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      wrong: single({
        // @ts-expect-error a set of numbers is no set of texts
        args: either ? ({ n }) => ({ n, seen: new Set([1]) }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
    }),
    write: (write) =>
      write({
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, tag: cached('tag') ?? '', at: { x: parsedAs('x') } }),
        work: byFilled,
        done: () => {},
      }),
    run: (run) =>
      run({
        args: either ? ({ n }) => ({ n, seen: new Set(), tag: parsedAs('x'), ids: emptyList() }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
  }),
  state<{ data: { n: number; told: unknown }; calls: { wrong: 'single' } }>()({
    data: { n: 0, told: 1 },
    calls: ({ single }) => ({
      wrong: single({
        args: either ? ({ told }) => ({ n: told }) : () => ({ n: 1 }),
        // @ts-expect-error what the data has may be no number
        work: byFilled,
        done: () => {},
      }),
    }),
    write: (write) =>
      // @ts-expect-error there is no `x` in it
      write({ args: either ? ({ n }) => ({ n, at: {} }) : () => ({ n: 1 }), work: byFilled, done: () => {} }),
  }),
  // Nor does it matter what a helper finds nothing for stands beside, as an empty list. A `{}` that is written out is a
  // table with no fields, and passes for neither a list nor a text
  state<{
    data: { n: number }
    calls: {
      one: 'single'
      text: 'single'
      none: 'single'
      missing: 'single'
      list: 'single'
      fields: 'single'
      numbers: 'single'
    }
  }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single({
        args: either ? ({ n }) => ({ n, ids: cached('ids') ?? [], at: cached('at')! }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      text: single({
        // @ts-expect-error a table is no text
        args: either ? ({ n }) => ({ n, tag: {} }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      none: single({
        // @ts-expect-error also where there may be none
        args: either ? ({ n }) => ({ n, said: either ? {} : null }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      missing: single({
        // @ts-expect-error or where all that it has may be missing
        args: either ? ({ n }) => ({ n, tag: fieldsMissing }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      list: single({
        // @ts-expect-error nor a list
        args: either ? ({ n }) => ({ n, ids: {} }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      fields: single({
        // @ts-expect-error nor a function
        args: either ? ({ n }) => ({ n, of: { a: 1 } }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      numbers: single({
        // @ts-expect-error and a list of numbers is none of texts
        args: either ? ({ n }) => ({ n, ids: [1] }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
    }),
    holds: (hold) => ({
      one: hold({
        args: either
          ? ({ n }) => ({ n, sets: cached('sets') ?? [], at: cached('at') ?? { x: 'x' } })
          : () => ({ n: 1 }),
        acquire: ofFilled,
        release: () => {},
      }),
      // @ts-expect-error for a hold
      wrong: hold({
        args: either ? ({ n }) => ({ n, tag: {} }) : () => ({ n: 1 }),
        acquire: ofFilled,
        release: () => {},
      }),
    }),
    write: (write) =>
      write({
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, seen: cached('seen') ?? new Set(), at: parsedAs('x') }),
        work: byFilled,
        done: () => {},
      }),
    // A type that hangs on itself is no trouble beside one that nothing says
    run: (run) =>
      run({
        args: either ? ({ n }) => ({ n, tree, ids: parsedAs('[]') }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
  }),
  // What a function takes is held to what it is handed, and so is what a promise is of
  state<{
    data: { n: number }
    calls: { one: 'single'; later: 'single'; each: 'single'; by: 'single' }
  }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single({
        args: either
          ? ({ n }) => ({
              n,
              on: (_of: string) => {},
              each: (to: (one: 'a' | 'b') => void) => to('a'),
              later: Promise.resolve('x'),
              by: new Map([['x', 'a']]),
            })
          : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      later: single({
        // @ts-expect-error a promise of a number is none of a text
        args: either ? ({ n }) => ({ n, later: Promise.resolve(1) }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      each: single({
        // @ts-expect-error what it is handed takes no number
        args: either ? ({ n }) => ({ n, each: (_to: (one: number) => void) => {} }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
      by: single({
        // @ts-expect-error nor is one of numbers a map of texts
        args: either ? ({ n }) => ({ n, by: new Map([['x', 1]]) }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
    }),
    run: (run) =>
      run({
        args: either ? ({ n }) => ({ n, on: (_of: number) => {} }) : () => ({ n: 1 }),
        // @ts-expect-error it is handed a text, for a run
        work: byFilled,
        done: () => {},
      }),
  }),
  // A list that is only read is taken where the work reads it, and not where it may change it
  state<{ data: { n: number; texts: readonly string[] } }>()({
    data: { n: 0, texts: [] },
    write: (write) =>
      write({
        args: either ? ({ n }) => ({ n, texts: emptyToRead() }) : () => ({ n: 1 }),
        work: byFilled,
        done: () => {},
      }),
    run: (run) =>
      run({
        args: either ? ({ n, texts }) => ({ n, ids: texts }) : () => ({ n: 1 }),
        // @ts-expect-error the work may change the list
        work: byFilled,
        done: () => {},
      }),
  }),
]

// What is declared an `object` is not what a helper finds nothing for, and a table is no class
type Opens = { n: number; ids?: string[]; wire?: new (path: string) => { close(): void } }
declare class Wire {
  constructor(path: string)
  close(): void
}
declare const byOpens: (of: Opens) => Promise<User>
declare const anyObject: object
// holds: work.handed-fits
export const handedObject = state<{
  data: { n: number }
  calls: { one: 'single'; object: 'single'; table: 'single' }
}>()({
  data: { n: 0 },
  calls: ({ single }) => ({
    one: single({ args: either ? ({ n }) => ({ n, wire: Wire }) : () => ({ n: 1 }), work: byOpens, done: () => {} }),
    object: single({
      // @ts-expect-error it may be no list
      args: either ? ({ n }) => ({ n, ids: anyObject }) : () => ({ n: 1 }),
      work: byOpens,
      done: () => {},
    }),
    table: single({
      // @ts-expect-error nothing can be made by it
      args: either ? ({ n }) => ({ n, wire: { path: 'a' } }) : () => ({ n: 1 }),
      work: byOpens,
      done: () => {},
    }),
  }),
})

declare const byTextOrAtMost: { (of: string): Promise<User>; (of: { limit?: number }): Promise<User> }
// A load asks for nothing by a `false` too, whichever of two functions makes it, and one makes no other flag
// holds: work.handed-fits
export const handedOrFalse = state<{ data: { n: number } }>()({
  data: { n: 0 },
  loads: (load) => ({
    first: load({ from: ['n'], args: either ? ({ n }) => ({ limit: n }) : () => false, work: byAtMost, done: idOf }),
    second: load({ from: ['n'], args: either ? () => false : ({ n }) => ({ limit: n }), work: byAtMost, done: idOf }),
    several: load({
      from: ['n'],
      args: either ? ({ n }) => ({ limit: n }) : () => false,
      work: byTextOrAtMost,
      done: (it) => void (it.ok && it.value.id),
    }),
    // @ts-expect-error a `true` asks for nothing that the work takes
    wrong: load({ from: ['n'], args: either ? ({ n }) => ({ limit: n }) : () => true, work: byAtMost, done: () => {} }),
  }),
})

// What a follow with no net asks for a helper may make, with a `this` in it, where no type is written out for it
// holds: work.handed-fits
export const askedByHelper = state<{ data: { n: number } }>()({
  data: { n: 0 },
  follows: (follow) => ({
    it: follow({
      feature: 'items',
      view: 'paged',
      args: madeBefore({
        n: 1,
        up() {
          return this.n
        },
      }),
      updated: () => {},
    }),
    written: follow<{ n: number }>({
      feature: 'items',
      view: 'paged',
      // @ts-expect-error it is no `{ n: number }`
      args: () => ({ m: 1 }),
      updated: () => {},
    }),
    later: follow({
      feature: 'items',
      view: 'paged',
      // @ts-expect-error a follow is asked with no promise
      args: madeBefore(Promise.resolve(1)),
      updated: () => {},
    }),
  }),
})

// Each of two functions is handed the data, whether the other one is, has a type written to it, takes nothing or uses
// `this`: in one `args`, and in either of two whole options, also by work that has several signatures
declare const byFlagOrCount: { (of: boolean): Promise<User>; (of: { n: number }): Promise<User> }
declare const anyByPage: <T>(of: { limit?: number }) => Promise<T>
declare const countOfData: (this: void, data: { n: number }) => { n: number; b: number }
// holds: work.handed-fits
export const handedDataByEach = [
  // Only the `args` may be either of two there, spread into the rest
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single({
        ...(either ? { args: ({ n }) => ({ n, a: 1 }) } : { args: () => ({ n: 1, b: 1 }) }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
    }),
  }),
  state<{ data: { n: number; rev: number }; calls: { one: 'single'; two: 'single'; gone: 'single' } }>()({
    data: { n: 0, rev: 0 },
    loads: (load) => ({
      none: load({ from: ['n'], args: either ? (data) => ({ n: data.n }) : () => null, work: byCount, done: () => {} }),
      typed: load({
        from: ['n'],
        args: either ? (data) => ({ n: data.n }) : (data: { n: number }) => ({ n: data.n, b: 1 }),
        work: byCount,
        done: (it) => void it.ok,
      }),
      typedOfTwo: load({
        from: ['n', 'rev'],
        args: either ? (data) => ({ n: data.n }) : (data: { n: number }) => ({ n: data.n, b: 1 }),
        work: byCount,
        done: (it) => void it.ok,
      }),
      typedGetter: load({
        from: ['n'],
        args: (data: { n: number }) => ({
          n: data.n,
          get up() {
            return this.n
          },
        }),
        work: byCount,
        done: () => {},
      }),
      typedBesideThis: load({
        from: ['n'],
        args: either
          ? (data: { n: number }) => ({ n: data.n })
          : (data) => ({
              n: data.n,
              up() {
                return this.n
              },
            }),
        work: byCount,
        done: () => {},
      }),
      typedBesideWrong: load({
        from: ['n'],
        args: either
          ? (data: { n: number }) => ({ n: data.n })
          : (data) => ({
              n: data.n,
              up() {
                // @ts-expect-error neither of the two makes one
                return this.gone
              },
            }),
        work: byCount,
        done: () => {},
      }),
      declared: load({
        from: ['n'],
        args: either ? (data) => ({ n: data.n }) : countOfData,
        work: byCount,
        done: () => {},
      }),
      whole: load(
        either
          ? { from: ['n'], args: (data) => ({ n: data.n }), work: byCount, done: (it) => void it.ok }
          : { from: ['n'], args: ({ n }) => ({ n, b: 1 }), work: byCount, done: (it) => void it.ok },
      ),
      thisAndData: load(
        either
          ? {
              from: ['n'],
              args: (data) => ({
                n: data.n,
                up() {
                  return this.n
                },
              }),
              work: byCount,
              done: (it) => void it.ok,
            }
          : {
              from: ['n'],
              args: () => ({
                n: 1,
                b: 1,
                up() {
                  return this.n
                },
              }),
              work: byCount,
              done: (it) => void it.ok,
            },
      ),
      own: load({
        from: ['n'],
        args: either
          ? (data: { n: number }) => ({ n: data.n, b: 1 })
          : () => ({
              n: 1,
              up() {
                return this.n
              },
            }),
        work: byCount,
        done: () => {},
      }),
      wrong: load({
        from: ['n'],
        // @ts-expect-error the data has no such field
        args: either ? (data) => ({ n: data.m }) : () => ({ n: 1, b: 1 }),
        work: byCount,
        done: () => {},
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: either ? (data) => ({ n: data.n }) : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: () => {},
      }),
      two: single(
        either
          ? { args: (data) => ({ n: data.n, a: 1 }), work: byFlagOrCount, done: (it) => void it.ok }
          : { args: (data) => ({ n: data.n, b: 1 }), work: byFlagOrCount, done: (it) => void it.ok },
      ),
      gone: single({
        // @ts-expect-error for a call
        args: either ? (data) => ({ n: data.m }) : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: () => {},
      }),
    }),
    write: (write) =>
      write({
        args: either ? (data) => ({ n: data.n }) : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run(
        either
          ? { args: (data) => ({ n: data.n }), work: byFlagOrCount, done: () => {} }
          : { args: () => ({ n: 1, b: 1 }), work: byFlagOrCount, done: () => {} },
      ),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) =>
      write(
        either
          ? {
              args: () => ({
                n: 1,
                up() {
                  return this.n
                },
              }),
              work: byFlagOrCount,
              done: (it) => void it.ok,
            }
          : { args: (data) => ({ n: data.n }), work: byFlagOrCount, done: (it) => void it.ok },
      ),
    run: (run) =>
      run({
        // @ts-expect-error for a run
        args: either ? (data) => ({ n: data.m }) : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: () => {},
      }),
  }),
]

// So may a method and a getter of what one of them makes use `this`, whatever the other makes, beside a `done` that has
// a parameter with no type: for work with one signature and for work with several
declare const alwaysOne: () => { n: number }
declare const alikeOfData: (data: { n: number }) => { n: number }
declare function ofAnyThis(this: any, data: { n: number }): { n: number; b: number }
// holds: work.handed-fits
export const handedThisByEach = [
  // In options that are either of two each may have a getter of its own
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load(
        either
          ? {
              from: ['n'],
              args: (data: { n: number }) => ({
                n: data.n,
                get up() {
                  return this.n
                },
              }),
              work: byCount,
              done: (it) => void it.ok,
            }
          : {
              from: ['n'],
              args: (data: { n: number }) => ({
                n: data.n,
                get down() {
                  return this.n
                },
              }),
              work: byCount,
              done: (it) => void it.ok,
            },
      ),
    }),
  }),
  // Each may have a method of its own, for work with several signatures too
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({
        from: ['n'],
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : ({ n }) => ({
              n,
              down() {
                return this.n
              },
            }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
      generic: load({
        from: ['n'],
        args: either
          ? ({ n }) => ({
              limit: n,
              up() {
                return this.limit
              },
            })
          : () => ({}),
        work: anyByPage,
        done: (it) => void it.ok,
      }),
    }),
    run: (run) =>
      run({
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : ({ n }) => ({
              n,
              get down() {
                return this.n
              },
            }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run({
        args: either ? (_data) => ({ limti: 1 }) : () => ({}),
        // @ts-expect-error it names no such field, whatever it is found to give
        work: anyByPage,
        done: (it) => void it.ok,
      }),
  }),
  // Each has a type written to its parameter there, and one makes a field that the other does not
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run({
        args: either
          ? (data: { n: number }) => ({ n: data.n, b: 1 })
          : (data: { n: number }) => ({
              n: data.n,
              get up() {
                return this.n
              },
            }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      one: single({
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : () => ({
              n: 1,
              get twice() {
                return this.n
              },
            }),
        work: byCount,
        done: (it) => void it.ok,
      }),
    }),
    write: (write) =>
      write({
        args: either
          ? (data: { n: number }) => ({
              n: data.n,
              up() {
                return this.n
              },
            })
          : ({ n }) => ({
              n,
              get twice() {
                return this.n
              },
            }),
        work: byCount,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : () => ({
              n: 1,
              get twice() {
                return this.n
              },
            }),
        work: byCount,
        done: (it) => void it.ok,
      }),
  }),
  state<{
    data: { n: number }
    calls: { getter: 'single'; method: 'single'; declared: 'single'; spread: 'single'; wrong: 'single' }
  }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      getter: single({
        args: either
          ? ({ n }) => ({
              n,
              get up() {
                return this.n
              },
            })
          : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
      method: single({
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
      declared: single({
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : countOfData,
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
      spread: single({
        ...(either ? { args: alwaysOne } : { args: alikeOfData }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
      wrong: single({
        args: either
          ? ({ n }) => ({
              n,
              up(): number {
                // @ts-expect-error neither of the two makes one
                return this.gone
              },
            })
          : countOfData,
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
    }),
    write: (write) =>
      write({
        args: either
          ? ({ n }) => ({
              n,
              get up() {
                return this.n
              },
            })
          : () => ({ n: 1, b: 1 }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: either
          ? ({ n }) => ({
              n,
              up() {
                return this.n
              },
            })
          : countOfData,
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
  }),
  // One of the same name in both, which uses the field that only its own function makes
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) =>
      write({
        args: either
          ? () => ({
              n: 1,
              up() {
                return this.n
              },
            })
          : ({ n }) => ({
              n,
              b: 1,
              up() {
                return this.b
              },
            }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: either
          ? ({ n }) => ({
              n,
              b: 1,
              up() {
                return this.b
              },
            })
          : () => ({
              n: 1,
              b: 1,
              get up(): number {
                return this.b
              },
            }),
        work: byFlagOrCount,
        done: (it) => void it.ok,
      }),
  }),
  // One whose parameter has a type written to it uses what it makes itself, and not what one that takes nothing does
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      own: load({
        from: ['n'],
        args: either
          ? (data: { n: number }) => ({
              n: data.n,
              b: 1,
              get twice() {
                return this.b
              },
            })
          : () => ({ n: 1, c: 1 }),
        work: byCount,
        done: () => {},
      }),
      other: load({
        from: ['n'],
        args: either
          ? (data: { n: number }) => ({
              n: data.n,
              b: 1,
              get twice(): number {
                // @ts-expect-error it is the other that makes it
                return this.c
              },
            })
          : () => ({ n: 1, c: 1 }),
        work: byCount,
        done: () => {},
      }),
    }),
  }),
  // And the other may be a function that says its own `this` may be anything
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) => run({ args: either ? ({ n }) => ({ n }) : ofAnyThis, work: byFlagOrCount, done: () => {} }),
  }),
]

// Where only one of the two takes something, an `'a'`, a `1` or a pair in it is still one that the work takes, also
// within a set or from a function, and what is of another kind is not
type Kinded = {
  n: number
  kind?: 'a' | 'b'
  of?: 1 | 2
  on?: true
  at?: [number, 'a' | 'b']
  in?: { kind: 'a' | 'b' }
  id?: string & { readonly brand: 'id' }
  up?: () => void
  tags?: Set<'a' | 'b'>
  give?: (of: 'a') => 'a' | 'b'
  first?: [number, string?]
  only?: ReadonlySet<'a' | 'b'>
  by?: ReadonlyMap<string, 'a' | 'b'>
  big?: 1n | 2n
  pairs?: [{ kind: 'a' | 'b' }, number]
  mark?: typeof aMark
  size?: 1 | 2
}
declare const otherKind: 'x' | 'y'
declare const aMark: unique symbol
declare const byKinded: (of: Kinded) => Promise<User>
declare const byEitherText: (of: 'a' | 'b') => Promise<User>
declare const byNumberOrText: (of: number | 'a') => Promise<User>
declare const byFlagOrKinded: { (of: boolean): Promise<User>; (of: Kinded): Promise<User> }
// holds: work.handed-fits
export const handedLiteralByEach = [
  // In a run of either of two whole ones too
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    run: (run) =>
      run(
        either
          ? { args: () => ({ n: 1 }), work: byKinded, done: () => {} }
          : { args: ({ n }) => ({ n, kind: 'a', first: [n] }), work: byKinded, done: () => {} },
      ),
  }),
  state<{
    data: { n: number; name: string }
    calls: { one: 'single'; wrong: 'single'; others: 'single'; map: 'single' }
  }>()({
    data: { n: 0, name: '' },
    loads: (load) => ({
      it: load({
        from: ['n'],
        args: either
          ? () => ({ n: 1 })
          : ({ n }) => ({ n, kind: 'b', of: 2, on: true, at: [n, 'a'], in: { kind: 'a' } }),
        work: byKinded,
        done: () => {},
      }),
      within: load({
        from: ['n'],
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, tags: new Set(['a']), give: () => 'a' }),
        work: byKinded,
        done: () => {},
      }),
      // Beside a `null` for work that takes no table
      alone: load({
        from: ['n'],
        args: either ? (_data) => 'a' : (_data: { n: number }) => null,
        work: byEitherText,
        done: () => {},
      }),
      unlike: load({
        from: ['n'],
        // @ts-expect-error the work takes others for it
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, kind: otherKind }),
        work: byKinded,
        done: () => {},
      }),
      typed: load({
        from: ['n'],
        args: either ? (data: { n: number }) => ({ n: data.n, up: () => {} }) : () => ({ n: 1 }),
        work: byKinded,
        done: () => {},
      }),
      gives: load({
        from: ['n'],
        // @ts-expect-error nor a function that gives a number where one of two texts is asked for
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, give: () => n }),
        work: byKinded,
        done: () => {},
      }),
      // Of two whole options nothing is read as what another one says
      whole: load(
        // @ts-expect-error so any text is told from an `'a'` there
        either
          ? { from: ['n', 'name'], args: ({ n, name }) => ({ n, kind: name }), work: byKinded, done: () => {} }
          : { from: ['n', 'name'], args: () => ({ n: 1 }), work: byKinded, done: () => {} },
      ),
      wholeFlag: load(
        // @ts-expect-error and a `false` from a `true`
        either
          ? { from: ['n', 'name'], args: ({ n }) => ({ n, on: false }), work: byKinded, done: () => {} }
          : { from: ['n', 'name'], args: () => ({ n: 1 }), work: byKinded, done: () => {} },
      ),
      text: load({
        from: ['n'],
        // @ts-expect-error the work takes no number for it
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, kind: n }),
        work: byKinded,
        done: () => {},
      }),
      number: load({
        from: ['n'],
        // @ts-expect-error nor a text for a number
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, of: 'a' }),
        work: byKinded,
        done: () => {},
      }),
      flag: load({
        from: ['n'],
        // @ts-expect-error nor a text for a flag
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, on: 'a' }),
        work: byKinded,
        done: () => {},
      }),
      pair: load({
        from: ['n'],
        // @ts-expect-error nor a list of something else
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, at: [n, true] }),
        work: byKinded,
        done: () => {},
      }),
      inner: load({
        from: ['n'],
        // @ts-expect-error nor anything of this within a table
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, in: { kind: n } }),
        work: byKinded,
        done: () => {},
      }),
      brand: load({
        from: ['n'],
        // @ts-expect-error nor a text for one with a brand
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, id: `${n}` }),
        work: byKinded,
        done: () => {},
      }),
      made: load({
        from: ['n'],
        // @ts-expect-error nor a number for a function
        args: either ? () => ({ n: 1 }) : ({ n }) => ({ n, up: n }),
        work: byKinded,
        done: () => {},
      }),
    }),
    calls: ({ single }) => ({
      one: single({
        args: either ? (data) => ({ n: data.n, kind: 'b' }) : () => ({ n: 1 }),
        work: byFlagOrKinded,
        done: () => {},
      }),
      wrong: single({
        // @ts-expect-error for a call
        args: either ? (data) => ({ n: data.n, kind: 1 }) : () => ({ n: 1 }),
        work: byFlagOrKinded,
        done: () => {},
      }),
      map: single({
        args: either ? (data) => ({ n: data.n, by: new Map([['x', 'a']]) }) : () => ({ n: 1 }),
        work: byKinded,
        done: () => {},
      }),
      others: single({
        args: either ? ({ n }) => ({ n, kind: 'a' }) : ({ n }) => ({ n, kind: otherKind }),
        // @ts-expect-error for a call, by both
        work: byKinded,
        done: () => {},
      }),
    }),
    write: (write) =>
      write({
        args: either
          ? () => ({ n: 1 })
          : (data) => ({
              n: data.n,
              kind: 'b',
              on: true,
              give: () => 'a',
              first: [1],
              only: new Set(['a']),
              big: 1n,
              pairs: [{ kind: 'a' }, 1],
              mark: aMark,
              size: 1,
            }),
        work: byKinded,
        done: (it) => void it.ok,
      }),
    run: (run) =>
      run({
        args: either ? () => ({ n: 1 }) : (data) => ({ n: data.n, kind: 'b', on: true, give: () => 'a' }),
        work: byFlagOrKinded,
        done: () => {},
      }),
  }),
  // In a call nothing else tells a text from an `'a'` that was read as one
  state<{
    data: { n: number; name: string }
    calls: { right: 'single'; said: 'single'; text: 'single'; within: 'single'; pair: 'single' }
  }>()({
    data: { n: 0, name: '' },
    calls: ({ single }) => ({
      right: single({
        args: either ? (data) => data.n : (_data) => 'a',
        work: byNumberOrText,
        done: () => {},
      }),
      said: single({
        args: either ? () => ({ n: 1, other: 1 }) : ({ n }) => ({ n, kind: 'b' as const }),
        work: byKinded,
        done: () => {},
      }),
      text: single({
        // @ts-expect-error the work takes an `'a'` and no other text
        args: either ? (data) => data.n : (data) => data.name,
        work: byNumberOrText,
        done: () => {},
      }),
      within: single({
        // @ts-expect-error nor any in a table
        args: either ? () => ({ n: 1, other: 1 }) : ({ n, name }) => ({ n, kind: name }),
        work: byKinded,
        done: () => {},
      }),
      pair: single({
        // @ts-expect-error nor a list for a pair, which may be the other way round
        args: either ? () => ({ n: 1, other: 1 }) : ({ n }) => ({ n, at: ['a', n] }),
        work: byKinded,
        done: () => {},
      }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) =>
      write({
        args: either ? () => ({ n: 1 }) : (data) => ({ n: data.n, kind: 1 }),
        // @ts-expect-error for a write
        work: byKinded,
        done: () => {},
      }),
    run: (run) =>
      run({
        // @ts-expect-error a run is not left out, and it is this that is wrong with it
        args: ({ n }) => n > 1 && { n },
        work: byKinded,
        done: () => {},
      }),
  }),
]

// A load is left out by a `false`, which may be all that its `args` gives, or stand beside something with a `this`
declare const leftOut: false
// holds: work.handed-fits
export const handedOrLeftOut = state<{ data: { n: number }; calls: { one: 'single' } }>()({
  data: { n: 0 },
  loads: (load) => ({
    always: load({ args: () => leftOut, work: byCount, done: idOf }),
    perhaps: load({
      args: () =>
        either
          ? {
              n: 1,
              a: 1,
              up() {
                return this.a
              },
            }
          : false,
      work: byCount,
      done: () => {},
    }),
  }),
  calls: ({ single }) => ({
    // @ts-expect-error a call is not left out
    one: single({ args: () => (either ? { n: 1 } : leftOut), work: byCount, done: idOf }),
  }),
  // @ts-expect-error and nor is a write
  write: (write) => write({ args: () => (either ? { n: 1 } : leftOut), work: byCount, done: idOf }),
  // @ts-expect-error or a run
  run: (run) => run({ args: () => (either ? { n: 1 } : leftOut), work: byCount, done: idOf }),
})

// In a helper, generic work may be handed a list of the helper's own or none, and not a field that it does not name
declare const byAtMostOf: <Of extends { limit?: number }>(of: Of) => Promise<User>
// holds: work.handed-fits
export const handedOwnList = <Own extends User, Perhaps extends User | null, Gone extends null>(
  own: Own[],
  perhaps: Perhaps,
  gone: Gone | User,
) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    write: (write) => write({ args: () => (either ? own : null), work: byAnyKind, done: idOf }),
    run: (run) => run({ args: () => (either ? own : null), work: byAnyKind, done: idOf }),
    // A `null` of its own leaves a load out, and nothing of it is handed on
    loads: (load) => ({ it: load({ args: () => gone, work: byObject, done: () => {} }) }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error what is spread may be none, and the rest has nothing that the work asks for
    write: (write) => write({ args: () => ({ ...perhaps, limti: 1 }), work: byAtMostOf, done: () => {} }),
    // @ts-expect-error for a run
    run: (run) => run({ args: () => ({ ...perhaps, limti: 1 }), work: byAtMostOf, done: () => {} }),
  }),
]

// What a call is given may be either of two that were written before, with work that is generic in what it gives
const oneBefore = { args: () => ({ n: 1, a: 1 }), work: byCountTo, done: idOf }
const otherBefore = { args: () => ({ n: 1, b: 1 }), work: byCountTo, done: idOf }
const wrongBefore = { args: () => ({ limti: 1 }), work: byCountTo, done: idOf }
// holds: work.handed-fits
export const handedBefore = state<{ data: { n: number }; calls: { one: 'single'; wrong: 'single' } }>()({
  data: { n: 0 },
  calls: ({ single }) => ({
    one: single(either ? oneBefore : otherBefore),
    // @ts-expect-error the second makes nothing that the work asks for
    wrong: single(either ? oneBefore : wrongBefore),
  }),
})

// What every object has may be declared as something else, and as what may be missing
interface Built {
  id: string
  constructor?: string
}
export const handedBuilt = <Own extends Built, Perhaps extends Built | null>(
  own: Own,
  perhaps: Perhaps,
  byOwnOrCount: (of: Own | number) => Promise<User>,
) =>
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: () => own, work: byOwnOrCount, done: idOf }) }),
    write: (write) => write({ args: () => perhaps!, work: byThing, done: idOf }),
    run: (run) => run({ args: ({ n }) => n, work: byOwnOrCount, done: idOf }),
  })

// A helper's own text or list may be made of a `T`, or be anything that is an object
declare const byUpper: (of: string) => Promise<User>
declare const byList: (of: readonly unknown[]) => Promise<User>
declare const byObjectIfAny: (of: object | null) => Promise<User>
declare const promisedList: User[] & Promise<User[]>
type HeldMade<Name extends string, Rest extends unknown[], Wide> = {
  data: { name: Uppercase<Name>; list: [User, ...Rest]; wide: Wide }
  calls: { one: 'single' }
}
// holds: work.handed-fits
export const handedMade = <Name extends string, Rest extends unknown[], Wide extends object | null>(data: {
  name: Uppercase<Name>
  list: [User, ...Rest]
  wide: Wide
}) => [
  state<HeldMade<Name, Rest, Wide>>()({
    data,
    loads: (load) => ({
      name: load({ from: ['name'], args: ({ name }) => name, work: byUpper, done: idOf }),
      nameOrNone: load({ args: () => (data.wide ? data.name : null), work: byUpper, done: idOf }),
      list: load({ args: () => data.list, work: byList, done: idOf }),
      wide: load({ args: () => data.wide, work: byObjectIfAny, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: ({ list }) => list, work: byList, done: idOf }) }),
    write: (write) => write({ args: () => (data.wide ? data.name : undefined), work: byKeyIfAny, done: idOf }),
    run: (run) => run({ args: ({ list }) => list, work: byList, done: idOf }),
  }),
  state<HeldMade<Name, Rest, Wide>>()({
    data,
    loads: (load) => ({
      // @ts-expect-error a list is no text
      list: load({ args: () => data.list, work: byUpper, done: idOf }),
      // @ts-expect-error a list that is a promise too is one
      promised: load({ args: () => promisedList, work: byList, done: idOf }),
    }),
    // @ts-expect-error nor is a text a list
    calls: ({ single }) => ({ one: single({ args: () => data.name, work: byList, done: idOf }) }),
  }),
]

// What is a promise as well as a `T` is a promise, and so is what a `T` may be by its limit
declare const byObject: (of: object) => Promise<User>
// holds: work.handed-fits
export const handedNoPromise = <Owner extends User, Later extends Promise<string> | null, Key extends string>(
  owner: Owner,
  both: Owner & Promise<string>,
  later: Later,
  key: Key & Promise<string>,
) => [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      owner: load({ args: () => owner, work: byOwner, done: idOrNone }),
      object: load({ args: () => owner, work: byObject, done: idOf }),
    }),
    calls: ({ single }) => ({ one: single({ args: () => owner, work: byOwner, done: idOrNone }) }),
    write: (write) => write({ args: () => owner, work: byOwner, done: idOrNone }),
    run: (run) => run({ args: () => owner, work: byObject, done: idOf }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error a promise that is an owner
      owner: load({ args: () => both, work: byOwner, done: idOrNone }),
      // @ts-expect-error for work that takes any object
      object: load({ args: () => both, work: byObject, done: idOf }),
      // @ts-expect-error a promise or none
      later: load({ args: () => later, work: byObject, done: idOf }),
      // @ts-expect-error a promise that is a text
      key: load({ args: () => key, work: byAny, done: idOf }),
      // @ts-expect-error or nothing
      none: load({ args: () => (atHand ? both : null), work: byAny, done: idOf }),
    }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => both, work: byOwner, done: idOrNone }) }),
    // @ts-expect-error in a write
    write: (write) => write({ args: () => both, work: byOwner, done: idOrNone }),
    // @ts-expect-error in a run
    run: (run) => run({ args: () => both, work: byObject, done: idOf }),
  }),
]

// What can only be nothing is no promise either
export const handedOnlyNothing = <Gone extends null, Missing extends undefined, Perhaps extends User | null>(data: {
  gone: Gone
  missing: Missing
  without: Extract<Perhaps, null>
}) => [
  state<{ data: { gone: Gone; missing: Missing; without: Extract<Perhaps, null> }; calls: { one: 'single' } }>()({
    data,
    calls: ({ single }) => ({ one: single({ args: ({ gone }) => gone, work: byOwnerOrNull, done: idOrNone }) }),
    write: (write) => write({ args: ({ missing }) => missing, work: byAny, done: idOf }),
    run: (run) => run({ args: ({ without }) => without, work: byOwnerOrNull, done: idOrNone }),
  }),
]

// The same where the `done` is written first, and is read before an `args` that takes the data
declare const fetching: () => Promise<string>
// holds: work.handed-fits
export const handedNoPromiseLast = <Key extends string, Later extends PromiseLike<string>>(
  key: Key,
  both: Key & Promise<string>,
  later: Later,
) => [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      key: load({ from: ['n'], done: (outcome) => void outcome.ok, work: byAny, args: (_data) => key }),
      none: load({
        from: ['n'],
        done: (outcome) => void outcome.ok,
        work: byAny,
        args: (_data) => (atHand ? key : null),
      }),
    }),
    calls: ({ single }) => ({
      one: single({ done: (outcome) => void outcome.ok, work: (of: any) => Promise.resolve(of), args: (_data) => key }),
    }),
    write: (write) => write({ done: (outcome) => void outcome.ok, work: byAny, args: (_data) => key }),
    run: (run) => run({ done: (outcome) => void outcome.ok, work: byKeyIfAny, args: (_data) => key }),
  }),
  state<{ data: { n: number }; calls: { one: 'single'; more: 'each' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error a promise of a text
      text: load({ done: (outcome) => void outcome.ok, work: byAny, args: () => fetching() }),
      // @ts-expect-error that a helper is generic in
      later: load({ from: ['n'], done: (outcome) => void outcome.ok, work: byAny, args: (_data) => later }),
      // @ts-expect-error that is a text as well
      both: load({ from: ['n'], done: (outcome) => void outcome.ok, work: byAny, args: (_data) => both }),
    }),
    calls: ({ single, each }) => ({
      one: single({
        done: (outcome) => void outcome.ok,
        work: (of: any) => Promise.resolve(of),
        // @ts-expect-error for a call, of work written in place
        args: (_data) => fetching(),
      }),
      more: each({
        done: (outcome) => void outcome.ok,
        work: (of: any) => Promise.resolve(of),
        // @ts-expect-error of one that a helper is generic in
        args: (_key, { n }) => (n ? later : null),
      }),
    }),
    // @ts-expect-error in a write
    write: (write) => write({ done: (outcome) => void outcome.ok, work: byAny, args: (_data) => both }),
    // @ts-expect-error in a run
    run: (run) => run({ done: (outcome) => void outcome.ok, work: byKeyIfAny, args: (_data) => both }),
  }),
]

// What stands beside a `T` of a helper in what work takes is taken from an `args` that is given the data
// holds: work.handed-fits
export const handedBesideOwn = <Own, Key extends string>(
  byOwnOrNull: (of: Own | null) => Promise<User>,
  byOwnOrCount: (of: Own | number) => Promise<User>,
  byPartOrNull: (of: Partial<Key> | null) => Promise<User>,
) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      count: load({ from: ['n'], args: ({ n }) => n, work: byOwnOrCount, done: idOf }),
      countLast: load({ from: ['n'], done: idOf, work: byOwnOrCount, args: ({ n }) => n }),
    }),
    write: (write) => write({ args: (_data) => null, work: byPartOrNull, done: idOf }),
    run: (run) => run({ args: (_data) => null, work: byOwnOrNull, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      count: load({
        from: ['n'],
        args: ({ n }) => n.toFixed(),
        // @ts-expect-error a text is neither
        work: byOwnOrCount,
        done: idOf,
      }),
    }),
    // @ts-expect-error nor is a number for one that takes a `null`
    run: (run) => run({ args: ({ n }) => n, work: byOwnOrNull, done: idOf }),
  }),
]

// An `args`, a `prepare` or a `done` made by a function that is generic itself is given what one written in place is
declare const memo: <Of extends unknown[], Made>(select: (...of: Of) => Made) => (...of: Of) => Made
declare const memoOne: <Of, Made>(select: (of: Of) => Made) => (of: Of) => Made
declare const retried: <Of, Gives>(work: (of: Of) => Promise<Gives>) => (of: Of) => Promise<Gives>
declare const byPath: (path: string) => Promise<User>
type Made = { data: { n: number; path: string; paths: string[] }; calls: { open: 'single' } }
// holds: work.handed-fits
export const handedByMaker = [
  // Work that is made and stands beside no `args` is given what the call is made with
  state<{ calls: { open: { single: string } } }>()({
    calls: ({ single }) => ({ open: single({ work: retried(async (path) => path.length), done: countOf }) }),
  }),
  state<{ calls: { open: { single: string } } }>()({
    // @ts-expect-error which is no number
    calls: ({ single }) => ({ open: single({ work: retried(async (path) => path.toFixed()), done: () => {} }) }),
  }),
  state<Made>()({
    data: { n: 0, path: '', paths: [] },
    calls: ({ single }) => ({
      open: single({
        args: ({ path }) => path,
        work: byPath,
        done: memo((ended) => void (ended.ok && ended.value.id)),
      }),
    }),
    write: (write) => write({ done: memo((ended) => void ended.ok), work: byPath, args: memo(({ path }) => path) }),
    run: (run) => run({ args: ({ path }) => path, work: byPath, done: memo((ended) => void ended.ok) }),
  }),
  state<{ data: Made['data'] }>()({
    data: { n: 0, path: '', paths: [] },
    // @ts-expect-error a user has no such number
    run: (run) => run({ work: () => byPath(''), done: memo((ended) => void (ended.ok && ended.value.n)) }),
  }),
  state<Made, never, { GET: { args: number; answer: boolean }; OPEN: { args: { path: string }; answer: boolean } }>()({
    data: { n: 0, path: '', paths: [] },
    loads: (load) => ({
      one: load({ from: ['path'], args: memo((data) => data.path), work: byPath, done: idOf }),
      ended: load({ from: ['path'], args: ({ path }) => path, work: byPath, done: memo((ended) => void ended.ok) }),
      last: load({ from: ['path'], done: idOf, work: byPath, args: memoOne(({ path }) => path) }),
      each: load({
        each: 'paths',
        from: ['path'],
        args: memo((key, { path }) => path + key),
        work: byPath,
        done: idOf,
      }),
    }),
    calls: ({ single }) => ({ open: single({ args: memo((data) => data.path), work: byPath, done: idOf }) }),
    write: (write) => write({ done: idOf, work: byPath, args: memo(({ path }) => path) }),
    run: (run) => run({ args: memo((data) => data.path), work: byPath, done: idOf }),
    // Beside work that is made as well, and is handed what the `prepare` makes and not what this is given
    answers: (answer) => ({
      GET: answer({ prepare: memo((n) => `${n}`), work: retried(async (of) => [of]), done: (outcome) => outcome.ok }),
      OPEN: answer({ prepare: memoOne(({ path }) => path), work: byPath, done: (outcome) => outcome.ok }),
    }),
  }),
  state<Made>()({
    data: { n: 0, path: '', paths: [] },
    loads: (load) => ({
      // @ts-expect-error a number is no path
      one: load({ from: ['n'], args: memo((data) => data.n), work: byPath, done: idOf }),
      // @ts-expect-error nor is the path given to one that is not asked from it
      unnamed: load({ from: ['n'], args: memo((data) => data.path), work: byPath, done: idOf }),
    }),
    // @ts-expect-error a number is none in a call
    calls: ({ single }) => ({ open: single({ args: memo((data) => data.n), work: byPath, done: idOf }) }),
    // @ts-expect-error nor has the data a field of that name
    write: (write) => write({ args: memo((data) => data.pth), work: byPath, done: idOf }),
    // @ts-expect-error a number is none in a run either
    run: (run) => run({ args: memo((data) => data.n), work: byPath, done: idOf }),
  }),
]

// What an `args` makes is held to the type of the helper that the work takes, and to no wider one
declare const quietly: (outcome: Outcome<User>) => void
// holds: work.handed-fits
export const handedOwn = <Owner extends User, Other extends User, Key extends string>(
  owner: Owner,
  other: Other,
  key: Key,
  keyOrNothing: () => Key | void,
  byOwn: (of: Owner) => Promise<User>,
  byOwnKey: (of: Key) => Promise<User>,
  byOwnKeyOrNothing: (of: Key | void) => Promise<User>,
) => [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      owner: load({ args: () => owner, work: byOwn, done: quietly }),
      key: load({ args: () => key, work: byOwnKey, done: quietly }),
      nothing: load({ args: keyOrNothing, work: byOwnKeyOrNothing, done: quietly }),
      any: load({ args: keyOrNothing, work: byAny, done: quietly }),
    }),
    calls: ({ single }) => ({ one: single({ args: () => key, work: byOwnKey, done: quietly }) }),
    write: (write) => write({ args: () => owner, work: byOwn, done: quietly }),
    run: (run) => run({ args: keyOrNothing, work: byOwnKeyOrNothing, done: quietly }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error a user, who need not be that owner
      user: load({ args: () => ({ id: 'a' }), work: byOwn, done: quietly }),
      // @ts-expect-error of another type
      owner: load({ args: () => other, work: byOwn, done: quietly }),
      // @ts-expect-error any text
      key: load({ args: () => 'a', work: byOwnKey, done: quietly }),
    }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => 'a', work: byOwnKey, done: quietly }) }),
    // @ts-expect-error in a write
    write: (write) => write({ args: () => other, work: byOwn, done: quietly }),
    // @ts-expect-error in a run
    run: (run) => run({ args: () => other, work: byOwn, done: quietly }),
  }),
]

// What an `args` makes beside nothing, in each way to say nothing, for work that says so
declare const byUserIfAny: (of: User | undefined) => Promise<null>
declare const byCountIfAny: (of: number | void | null) => Promise<User>
declare const countIfAny: () => number | void | null
// holds: work.handed-fits
export const handedIfAny = <Maybe extends User | undefined>(maybe: Maybe) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ count: load({ args: countIfAny, work: byCountIfAny, done: idOf }) }),
    write: (write) => write({ args: () => maybe, work: byUserIfAny, done: idOrNone }),
    run: (run) => run({ args: countIfAny, work: byCountIfAny, done: idOf }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error a text is no object
    write: (write) => write({ args: () => 'x', work: byObject, done: idOf }),
    // @ts-expect-error in a run
    run: (run) => run({ args: () => 'x', work: byObject, done: idOf }),
  }),
]

// An answer hands its work what its `prepare` makes, which need not be what it is asked with
declare const byCountOrNone: {
  (key: number): Promise<null>
  (): Promise<User>
}
type ById = { GET: { args: { id: string }; answer: string } }
// holds: work.result-is-awaited
export const handedByPrepare = <Name extends string, Names extends string[]>(data: { own: Name; all: Names }) => [
  state<{ data: { own: Name; all: Names } }, never, ById>()({
    data,
    answers: (answer) => ({ GET: answer({ prepare: ({ id }) => id, work: byTextOrNone, done: askedAny }) }),
  }),
  state<{ data: { own: Name; all: Names } }, never, ById>()({
    data,
    answers: (answer) => ({
      GET: answer({ prepare: (_, { data }) => data.own, work: byTextOrNone, done: askedAny }),
    }),
  }),
  state<{ data: { own: Name; all: Names } }, never, ById>()({
    data,
    // @ts-expect-error a length is no text
    answers: (answer) => ({ GET: answer({ prepare: ({ id }) => id.length, work: byTextOrNone, done: askedAny }) }),
  }),
  // With the `done` first the compiler does not know in time what is written, to tell the outcome by
  state<{ data: { own: Name; all: Names } }, never, ById>()({
    data,
    answers: (answer) => ({
      GET: answer({ done: (outcome) => String(outcome.ok), prepare: ({ id }) => id, work: byTextOrNone }),
    }),
  }),
  state<{ data: { own: Name; all: Names } }, never, ById>()({
    data,
    answers: (answer) => ({
      GET: answer({
        // @ts-expect-error a length is no text, which is said here too
        done: (outcome) => String(outcome.ok),
        prepare: ({ id }) => {
          const size = id.length
          return size
        },
        // @ts-expect-error a length is no text
        work: byTextOrNone,
      }),
    }),
  }),
  state<{ data: { n: number } }, never, { GET: { args: string; answer: string } }>()({
    data: { n: 0 },
    answers: (answer) => ({
      GET: answer({
        // @ts-expect-error a text is no number, though it is what the ask is asked with
        done: (outcome) => String(outcome.ok),
        prepare: (text) => text.trim(),
        // @ts-expect-error a text is no number
        work: byCountOrNone,
      }),
    }),
  }),
  state<{ data: { own: Name; all: Names } }, never, ById>()({
    data,
    answers: (answer) => ({
      // @ts-expect-error nor are several
      GET: answer({ prepare: (_, { data }) => data.all, work: byTextOrNone, done: askedAny }),
    }),
  }),
]

// Right work is taken in a helper that is generic in what is handed, or in the work
// holds: work.result-is-awaited
export const handedByHelper = <Name extends string, Work extends typeof byNoneLast>(work: Work) => [
  state<{ data: { n: number }; calls: { one: { single: Name } } }, never, { GET: { args: Name; answer: string } }>()({
    data: { n: 0 },
    answers: (answer) => ({ GET: answer({ work: byTextOrNone, done: askedAny }) }),
    calls: ({ single }) => ({ one: single({ work: byTextOrNone, done: () => {} }) }),
  }),
  state<{ data: { n: number }; calls: { one: { single: 'gone' } } }, never, Keyed>()({
    data: { n: 0 },
    answers: (answer) => ({
      GET: answer({ work, done: askedAny }),
      PUT: answer({ prepare: () => 'gone' as const, work, done: askedAny }),
      ALL: answer({ work: () => byNoneLast(), done: askedUser }),
    }),
    calls: ({ single }) => ({ one: single({ work, done: () => {} }) }),
  }),
  state<
    { data: { n: number }; calls: { one: { single: Name[] } } },
    never,
    { GET: { args: Name[]; answer: string } }
  >()({
    data: { n: 0 },
    // @ts-expect-error several names are no text
    answers: (answer) => ({ GET: answer({ work: byTextOrNone, done: askedAny }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ work: byTextOrNone, done: () => {} }) }),
  }),
]

// In a helper too, by what its own types are limited to
declare const byName: {
  (of: { other: string }): Promise<null>
  (of: { name: string }): Promise<User>
  (of: { name: unknown }): Promise<null>
}
// holds: work.result-is-awaited
export const handedInHelper = <Name extends string>(own: Name) => [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: () => ({ name: own }), work: byName, done: idOf }) }),
    calls: ({ single }) => ({ one: single({ args: () => ({ name: own }), work: byName, done: idOf }) }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error the one that takes it gives a user
    loads: (load) => ({ it: load({ args: () => ({ name: own }), work: byName, done: cancel }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => ({ name: own }), work: byName, done: cancel }) }),
  }),
]

// A type that refers to itself through a list is looked into as far as it takes, in what work is handed and what it
// gives
type Listing = string | Listing[]
type Listed = null | Listed[]
declare const listing: { of: Listing }
declare const byListing: {
  (of: { of: Listing; more?: 1 }): Promise<null>
  (of: { of: Listing }): Promise<User>
}
declare const byListed: {
  (key: 'none'): Promise<null>
  <Key extends string>(key: Key): Promise<Listed>
}
declare const listedOf: (outcome: Outcome<Listed>) => void
// holds: work.result-is-awaited
export const handedListings = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({ args: () => listing, work: byListing, done: idOf }),
      gives: load({ args: () => name, work: byListed, done: listedOf }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error the one that asks for no more gives a user
    loads: (load) => ({ it: load({ args: () => listing, work: byListing, done: noneOf }) }),
  }),
]

// And work that a helper is generic in, or what that work gives, by the one of its signatures that a call picks
type ByText = {
  (key: 'gone'): Promise<null>
  (key: string): Promise<User>
}
// holds: work.result-is-awaited
export const workInHelper = <W extends ByText>(work: W) => [
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    loads: (load) => ({
      it: load({ args: () => name, work, done: idOf }),
      untyped: load({ args: () => name, work, done: (it) => void (it.ok && it.value.id) }),
    }),
    calls: ({ single }) => ({ one: single({ args: () => name, work, done: idOf }) }),
    run: (run) => run({ args: () => name, work, done: idOf }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error the one that takes it gives a user
    loads: (load) => ({ it: load({ args: () => name, work, done: noneOf }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => name, work, done: noneOf }) }),
    // @ts-expect-error and a run
    run: (run) => run({ args: () => name, work, done: noneOf }),
  }),
]
// holds: work.result-is-awaited
export const givenInHelper = <T>(
  work: { (key: 'gone'): Promise<null>; (key: string): Promise<T> },
  done: (outcome: Outcome<Awaited<T>>) => void,
) => [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: () => name, work, done }) }),
    run: (run) => run({ args: () => name, work, done }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error which may be no user
    loads: (load) => ({ it: load({ args: () => name, work, done: idOf }) }),
  }),
]

// However many it has. They are read sixteen at a time
interface Many {
  (key: 'gone'): Promise<null>
  (key: 'job'): Promise<Cancellable>
  (key: 'user'): Promise<User>
  (key: 'a'): Promise<Stop>
  (key: 'b'): Promise<Stop>
  (key: 'c'): Promise<Stop>
  (key: 'd'): Promise<Stop>
  (key: 'e'): Promise<Stop>
  (key: 'f'): Promise<Stop>
  (key: 'g'): Promise<Stop>
  (key: 'h'): Promise<Stop>
  (key: 'i'): Promise<Stop>
  (key: 'j'): Promise<Stop>
  (key: 'k'): Promise<Stop>
  (key: 'l'): Promise<Stop>
  (key: 'm'): Promise<Stop>
  (key: 'n'): Promise<Stop>
  (key: 'o'): Promise<Stop>
  (key: 'p'): Promise<Stop>
}
declare const byManyKeys: Many
declare const byMany: Many & ((key: string) => Promise<Stop>)
declare const byManyKinds: Many & { (key: string): Promise<Stop>; <T extends Date>(from: T): Promise<T> }
// holds: work.result-is-awaited
export const handedOneOfMany = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      gone: load({ args: () => 'gone' as const, work: byMany, done: idOrNone }),
      job: load({ args: () => 'job' as const, work: byMany, done: countOf }),
      user: load({ args: () => 'user' as const, work: byMany, done: idOf }),
      last: load({ args: () => 'p' as const, work: byMany, done: cancel }),
      text: load({ args: () => name, work: byMany, done: cancel }),
    }),
    // The sixteenth from the last is the first that is looked at for an input
    run: (run) => run({ args: () => 'a' as const, work: byManyKeys, done: cancel }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error the first gives a `null`
      gone: load({ args: () => 'gone' as const, work: byMany, done: anything }),
      // @ts-expect-error and the second a job
      job: load({ args: () => 'job' as const, work: byMany, done: cancel }),
      // @ts-expect-error which is not read before one with a `T` of its own
      kinds: load({ args: () => 'job' as const, work: byManyKinds, done: cancel }),
    }),
  }),
]

// One with a `T` of its own is taken to give all that it may for any, and where it is called it gives what it does
declare const keptNamed: {
  (from: { other: string }): Promise<null>
  <K extends keyof Kept>(from: { name: string }): Omit<Kept, K>
}
declare const byItsKey: {
  (key: 'none'): Promise<null>
  <Key extends keyof typeof several>(key: Key): Promise<(typeof several)[Key]>
}
declare const idAlone: (outcome: Outcome<Omit<Kept, 'secret'>>) => void
declare const byJobs: {
  (key: 'none'): Promise<null>
  <Key extends 'job' | 'timer'>(key: Key): Promise<Stop & { key: Key }>
}
declare const orNoneOrCount: (outcome: Outcome<User | number | null>) => void
declare const byPart: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<Pick<Kept, Key>>
}
declare const byEither: {
  (key: 'none'): Promise<null>
  <Key extends 'job' | 'stop'>(key: Key): Key extends 'job' ? Promise<Cancellable> : Promise<Stop>
}
declare const byTable: {
  (key: 'none'): Promise<null>
  <Key extends 'a' | 'b'>(key: Key): { [At in Key]: 1 }
  (key: string): Promise<User>
}
declare const byCached: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<ReadonlyMap<string, Pick<Kept, Key>>>
}
declare const byGiving: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<{ get: () => Pick<Kept, Key> }>
}
declare const byBrandGiving: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<Brands & { get: () => Pick<Kept, Key> }>
}
declare const byMarkGiving: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<string & { readonly of: Pick<Kept, Key> }>
}
declare const byStarting: {
  (key: 'none'): Promise<null>
  <Key extends string>(key: Key): Promise<Key extends 'job' ? Cancellable : { cancel(): void }>
}
declare const byStartingNow: {
  (key: 'none'): Promise<null>
  <Key extends string>(key: Key): Key extends 'job' ? Cancellable : { cancel(): void }
}
declare const byThen: {
  (key: 'none'): Promise<null>
  <Key extends string>(key: Key): Promise<{ then: number }>
}
declare const byHanding: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<{ on: (handle: (of: Pick<Kept, Key>) => void) => void }>
}
declare const byLeaving: {
  (key: 'none'): Promise<null>
  <Key extends string>(key: Key): Promise<{ of: User; exit: (code: number) => never }>
}
declare const byLists: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<{ of: Pick<Kept, Key>[][][] }[][][]>
}
declare const byOthers: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<{ other: Exclude<keyof Kept, Key> }>
}
declare const byKind: {
  (key: 'none'): Promise<null>
  <Key extends 'a' | 'b'>(key: Key): Promise<ReadonlyMap<string, User>>
}
// What a `T` has nothing to do with is told, a text with a brand and what takes a type guard too
type UserId = string & { readonly brand: 'user' }
type Brands = {
  id: UserId
  age: number & { readonly brand: 'age' }
  size: bigint & { readonly brand: 'size' }
  seen: boolean & { readonly brand: 'seen' }
  key: symbol & { readonly brand: 'key' }
}
interface Bytes {
  id: UserId
  find<Is extends string>(is: (of: string) => of is Is): Is | undefined
  exit(code: number): never
}
declare const byBytes: {
  (key: 'none'): Promise<null>
  <Key extends string>(key: Key): Promise<Bytes>
}
declare const byBytesAndPart: {
  (key: 'none'): Promise<null>
  <Key extends keyof Kept>(key: Key): Promise<{ bytes: Bytes; of: Pick<Kept, Key> }>
}
declare const bytesOf: (outcome: Outcome<Bytes>) => void
declare const keptBytesOf: (outcome: Outcome<{ bytes: Bytes; of: Kept }>) => void
declare const allCached: (outcome: Outcome<ReadonlyMap<string, Kept>>) => void
declare const allGiven: (outcome: Outcome<{ get: () => Kept }>) => void
declare const allBrandGiven: (outcome: Outcome<Brands & { get: () => Kept }>) => void
declare const allMarkGiven: (outcome: Outcome<string & { readonly of: Kept }>) => void
declare const stoppedOf: (outcome: Outcome<{ cancel(): void }>) => void
declare const thenOf: (outcome: Outcome<{ then: number }>) => void
declare const allHanded: (outcome: Outcome<{ on: (handle: (of: Kept) => void) => void }>) => void
declare const leavingOf: (outcome: Outcome<{ of: User; exit: (code: number) => never }>) => void
declare const allListed: (outcome: Outcome<{ of: Kept[][][] }[][][]>) => void
declare const usersCached: (outcome: Outcome<ReadonlyMap<string, User>>) => void
declare const otherOf: (outcome: Outcome<{ other: 'neither' }>) => void
declare const bySame: {
  <Of>(of: { name: Of; again: Of }): Promise<null>
  (of: { name: string; again: number }): Promise<User>
}
declare const byCountOrName: {
  (of: number): Promise<null>
  <Of extends { name: string }>(of: Of): Promise<User>
}
declare const bySaving: {
  <Draft extends { name: string; times?: number }>(draft: Draft): Promise<null>
  (draft: { name: string }): Promise<User>
}
declare const bothOf: (outcome: Outcome<{ a: 1; b: 1 }>) => void
declare const secretOf: (outcome: Outcome<Pick<Kept, 'secret'>>) => void
// holds: work.result-is-awaited
export const handedOneWithItsOwn = [
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      any: load({ args: () => 'user' as const, work: byItsKey, done: orNoneOrCount }),
      user: load({ args: () => 'user' as const, work: (key) => byItsKey(key), done: idOf }),
      kept: load({ args: () => ({ name }), work: (from) => keptNamed<'secret'>(from), done: idAlone }),
      part: load({ args: () => 'secret' as const, work: (key) => byPart(key), done: secretOf }),
      either: load({ args: () => 'stop' as const, work: (key) => byEither(key), done: cancel }),
      after: load({ args: () => name, work: byTable, done: idOf }),
      kind: load({ args: () => 'a' as const, work: byKind, done: usersCached }),
      bytes: load({ args: () => name, work: byBytes, done: bytesOf }),
      leaving: load({ args: () => name, work: byLeaving, done: leavingOf }),
      ownThen: load({ args: () => name, work: byThen, done: thenOf }),
      saved: load({ args: () => ({ name }), work: bySaving, done: idOrNone }),
      early: load({
        from: ['n'],
        done: (outcome) => {
          const all: User | null | false = outcome.ok && outcome.value
          void all
        },
        work: byCountOrName,
        args: ({ n }) => ({ name: String(n) }),
      }),
      once: load({ args: () => ({ name }), work: (draft) => bySaving(draft), done: noneOf }),
    }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      // @ts-expect-error for another key it gives a `null`
      gone: load({ args: () => 'gone' as const, work: byItsKey, done: anything }),
      // @ts-expect-error and none takes this one, though the compiler lets it pass for the last
      other: load({ args: () => 'user' as const, work: byJobs, done: cancel }),
      // @ts-expect-error whether a call finds one `T` in two things is not told, so what the next one gives has to fit
      same: load({ args: () => ({ name, again: name.length }), work: bySame, done: noneOf }),
      // @ts-expect-error a call finds its `T` in a draft that lacks a field, and does not pass it over
      saved: load({ args: () => ({ name }), work: bySaving, done: idOf }),
      // @ts-expect-error it gives a part of what its limit says
      part: load({ args: () => 'secret' as const, work: byPart, done: idAlone }),
      // @ts-expect-error or that part beside what takes a type guard
      bytes: load({ args: () => 'secret' as const, work: byBytesAndPart, done: keptBytesOf }),
      // @ts-expect-error or that part in what a method gives
      cached: load({ args: () => 'secret' as const, work: byCached, done: allCached }),
      // @ts-expect-error or a function
      gives: load({ args: () => 'secret' as const, work: byGiving, done: allGiven }),
      // @ts-expect-error beside what has a brand too
      brand: load({ args: () => 'secret' as const, work: byBrandGiving, done: allBrandGiven }),
      // @ts-expect-error or in the brand
      mark: load({ args: () => 'secret' as const, work: byMarkGiving, done: allMarkGiven }),
      // @ts-expect-error or what is a promise for one key alone, which gives a number and nothing to stop
      starting: load({ args: () => 'job' as const, work: byStarting, done: stoppedOf }),
      // @ts-expect-error by itself too
      startingNow: load({ args: () => 'job' as const, work: byStartingNow, done: stoppedOf }),
      // @ts-expect-error or hands on
      hands: load({ args: () => 'secret' as const, work: byHanding, done: allHanded }),
      // @ts-expect-error or in lists of what has lists
      lists: load({ args: () => 'secret' as const, work: byLists, done: allListed }),
      // @ts-expect-error or what is left of its limit, which is nothing where the whole is taken from it
      others: load({ args: () => 'secret' as const, work: byOthers, done: otherOf }),
      // @ts-expect-error or a job for one key
      either: load({ args: () => 'job' as const, work: byEither, done: cancel }),
      // A `done` that says nothing, and is read before the `args`, is not told so either
      early: load({
        from: ['n'],
        done: (outcome) => {
          // @ts-expect-error it may be a part of that
          const all: Kept | null | false = outcome.ok && outcome.value
          void all
        },
        work: byPart,
        args: ({ n }) => (n ? 'id' : 'secret'),
      }),
      // @ts-expect-error or one of two fields
      table: load({ args: () => 'a' as const, work: byTable, done: bothOf }),
      // @ts-expect-error and the ones beside it give what they do
      beside: load({ args: () => 'none' as const, work: byTable, done: idOf }),
      // @ts-expect-error of what its `done` alone says it keeps nothing
      kept: load({ args: () => ({ name }), work: keptNamed, done: idAlone }),
    }),
  }),
]

// What it is handed may hold something that is followed, and a promise of that is followed to what it settles with
declare const unwrap: <T>(from: { it: T }) => Promise<T>
// holds: work.result-is-awaited
export const handedJob = [
  state<{ data: { n: number }; calls: { one: 'single'; key: 'each' } }>()({
    data: { n: 0 },
    loads: (load) => ({ it: load({ args: () => ({ it: cancellable() }), work: unwrap, done: countOf }) }),
    calls: ({ single, each }) => ({
      one: single({ args: () => ({ it: cancellable() }), work: unwrap, done: countOf }),
      key: each({ args: () => ({ it: cancellable() }), work: unwrap, done: countOf }),
    }),
  }),
  state<{ data: { n: number }; calls: { one: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error a number has no `cancel`
    loads: (load) => ({ it: load({ args: () => ({ it: cancellable() }), work: unwrap, done: cancel }) }),
    // @ts-expect-error for a call
    calls: ({ single }) => ({ one: single({ args: () => ({ it: cancellable() }), work: unwrap, done: cancel }) }),
  }),
]

// What work gives may be by which of two it is handed, and is what it gives for each where it may be handed either
type Ask = { kind: 'one'; id: string } | { kind: 'none' }
declare const find: <Q extends Ask>(ask: Q) => Promise<Q extends { kind: 'none' } ? null : User>
declare const askAny: Ask
declare const idOrNone: (outcome: Outcome<User | null>) => void
type Finds = { data: { n: number }; calls: { one: { single: Ask }; key: { each: Ask }; every: 'many' } }
// holds: work.result-is-awaited
export const handedEither = [
  state<Finds>()({
    data: { n: 0 },
    loads: (load) => ({
      asked: load({ args: () => ({ kind: 'one', id: 'a' }) as const, work: find, done: idOf }),
      // @ts-expect-error a load that asks for none is given none
      wrong: load({ args: () => ({ kind: 'none' }) as const, work: find, done: idOf }),
    }),
    calls: ({ single, each, many }) => ({
      one: single({ work: find, done: idOrNone }),
      key: each({ work: find, done: idOrNone }),
      every: many({ args: () => askAny, work: find, done: idOrNone }),
    }),
  }),
  state<Finds>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error and so may a call that is called with either
      one: single({ work: find, done: idOf }),
      // @ts-expect-error nor is a `null` of any type a `{}` is
      key: each({ work: find, done: anything }),
      // @ts-expect-error or whose `args` makes either
      every: many({ args: () => askAny, work: find, done: idOf }),
    }),
  }),
]

// So is what work gives that says nothing of what it may be handed
declare const findBy: <Q>(ask: Q) => Promise<Q extends { kind: 'none' } ? null : User>
// holds: work.result-is-awaited
export const handedFreely = [
  state<Finds>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      one: single({ work: findBy, done: idOrNone }),
      key: each({ work: findBy, done: idOrNone }),
      every: many({ args: () => askAny, work: findBy, done: idOrNone }),
    }),
  }),
  state<Finds>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error it may be handed what it gives a `null` for
      one: single({ work: findBy, done: idOf }),
      // @ts-expect-error and a `null` is no `{}`
      key: each({ work: findBy, done: anything }),
      // @ts-expect-error nor is one from what `args` makes
      every: many({ args: () => askAny, work: findBy, done: anything }),
    }),
  }),
]

// A `done` that says what it takes tells work written in place after it, which has no parameter, what to be of
// holds: work.result-is-awaited
export const doneFirst = state<{ data: { n: number }; calls: { none: 'single'; made: 'each' } }>()({
  data: { n: 0 },
  loads: (load) => ({
    it: load({ done: (outcome: Outcome<User>) => idOf(outcome), work: () => getFrom('/me') }),
    // @ts-expect-error and holds what it gives to that
    wrong: load({ done: (outcome: Outcome<User>) => idOf(outcome), work: () => listFrom('/me') }),
  }),
  calls: ({ single, each }) => ({
    none: single({ done: (outcome: Outcome<User>) => idOf(outcome), work: () => getFrom('/me') }),
    made: each({ args: () => 1, done: (outcome: Outcome<User>) => idOf(outcome), work: () => getFrom('/me') }),
  }),
  run: (run) => run({ done: (outcome: Outcome<User>) => idOf(outcome), work: () => getFrom('/me') }),
  write: (write) => write({ done: (outcome: Outcome<User>) => idOf(outcome), work: () => getFrom('/me') }),
})

// What is done may be either of two as well, and is handed what both take
declare const anyOrObject: ((outcome: Outcome<{}>) => void) | ((outcome: Outcome<object>) => void)
// holds: work.result-is-awaited
export const doneEither = state<{ data: { n: number }; calls: { one: 'single'; made: 'many' } }>()({
  data: { n: 0 },
  loads: (load) => ({
    it: load({ work: fetchUser, done: anyOrObject }),
    // @ts-expect-error a number is no object, though one of the two takes any `{}`
    wrong: load({ work: async () => 1, done: anyOrObject }),
  }),
  calls: ({ single, many }) => ({
    // @ts-expect-error for a call
    one: single({ work: async () => 1, done: anyOrObject }),
    // @ts-expect-error with `args` too
    made: many({ args: () => 1, work: async (n) => n, done: anyOrObject }),
  }),
})

// A helper generic in a function that it is handed says what that gives, and its `done` is handed what comes of it
// holds: work.result-is-awaited
export const ofWhatItGives = <F extends () => unknown>(
  given: F,
  done: (outcome: Outcome<Awaited<ReturnType<F>>>) => void,
  wrong: (outcome: Outcome<string>) => void,
) =>
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      its: load({ work: () => given() as ReturnType<F>, done }),
      // @ts-expect-error which nobody knows to be text
      text: load({ work: () => given() as ReturnType<F>, done: wrong }),
    }),
    run: (run) => run({ work: () => given() as ReturnType<F>, done }),
    // @ts-expect-error nor in a write
    write: (write) => write({ work: () => given() as ReturnType<F>, done: wrong }),
  })
// holds: work.result-is-awaited
export const laterOfWhatItGives = <F extends () => unknown>(
  work: () => Promise<ReturnType<F>>,
  done: (outcome: Outcome<Awaited<ReturnType<F>>>) => void,
  wrong: (outcome: Outcome<string>) => void,
) =>
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    loads: (load) => ({
      its: load({ work, done }),
      // @ts-expect-error which nobody knows to be text
      text: load({ work, done: wrong }),
    }),
    run: (run) => run({ work, done }),
  })
