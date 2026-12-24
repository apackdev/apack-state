// What a handler is given and what is read from a state: what cannot be assigned, what is handed on as it is, and what
// a change and a definition hold each field to. Each refusal is under the `@ts-expect-error` that fails the build if
// it compiles. Nothing here runs.
import { answered, prepared, state, defineNet, type Next, type Outcome } from '../door/index.ts'
import type { System } from '../runtime/index.ts'

declare const sys: System
declare const flag: boolean

type Shelf = { data: { items: string[]; count: number } }
type ShelfEvent = { type: 'ASSIGN' } | { type: 'CHANGE' }
const shelf = state<Shelf, ShelfEvent>()({
  data: { items: [], count: 0 },
  on: {
    // @ts-expect-error a field is changed by returning a change
    ASSIGN: (_event, { data }) => void (data.count = 1),
    CHANGE: (_event, { data }) => ({ data: { count: data.count + 1 } }),
  },
})
const shown = sys.read(sys.start('shelf', shelf))

// holds: data.not-assigned
export const notAssigned = (): number => {
  if (shown === undefined) return 0
  // @ts-expect-error what is read from a state cannot be assigned
  shown.data.count = 1
  return shown.data.count
}

// And so is what is read from a state with states inside it, whichever it is in
type Staged = { data: { n: number }; states: { a: {}; b: { data: { m: number } } } }
const staged = sys.read(
  sys.start('staged', state<Staged>()({ data: { n: 0 }, initial: 'a', states: { a: {}, b: { data: { m: 0 } } } })),
)

// holds: data.not-assigned
export const notAssignedInside = (): number => {
  if (staged === undefined) return 0
  // @ts-expect-error a field of the state at the top
  staged.data.n = 1
  if (staged.at !== 'b') return staged.data.n
  // @ts-expect-error nor one of the state inside it
  staged.data.m = 1
  return staged.data.m
}

// What is read is handed on as its declared type: a helper typed for the shape takes it, and a string marked as a kind
// of id is still that string
type BookId = string & { readonly book: true }
type Book = { id: BookId; title: string; tags: string[] }
declare const first: Book
const takes = (_book: Book, _id: BookId): void => {}
const library = state<{ data: { open: Book; byId: Record<string, Book> } }, { type: 'LEND' }>()({
  data: { open: first, byId: {} },
  on: {
    LEND: (_event, { data }) => {
      takes(data.open, data.open.id)
      // @ts-expect-error and its title is no id
      takes(data.open, data.open.title)
    },
  },
})
const lent = sys.read(sys.start('library', library))

// holds: data.read-handed-on
export const handedToAHelper = (): void => {
  if (lent === undefined) return
  takes(lent.data.open, lent.data.open.id)
  const one = lent.data.byId['a']
  if (one !== undefined) takes(one, one.id)
  // @ts-expect-error a field read from a state is still no id where it was none
  takes(lent.data.open, lent.data.open.title)
}

// What is read can be handed on as it is: raised, told, given back as a change, answered, handed to work and reported
// as its progress. None of these is a write, so none asks for a copy.
type Shelved = { data: { items: string[]; picked: string[]; count: number } }
type Shelving = { type: 'TAKE'; items: string[] } | { type: 'PASS_ON' }
type Taken = { type: 'TAKEN'; items: string[] }
type ShelfAsks = {
  LIST: { args: {}; answer: string[] }
  STREAM: { args: {}; answer: string[]; progress: string[] }
}
type ShelfNet = {
  here: { other: { events: Shelving } }
  peers: Record<never, never>
  views: Record<never, never>
}
const shelved = defineNet<ShelfNet>().state<Shelved, Shelving, ShelfAsks, Taken>()

// holds: data.read-handed-on
export const handedOn = [
  shelved({
    data: { items: [], picked: [], count: 0 },
    on: {
      TAKE: ({ items }) => ({ data: { picked: items } }),
      PASS_ON: (_event, { data, raise, tell }) => {
        raise({ type: 'TAKE', items: data.items })
        raise({ type: 'TAKEN', items: data.items })
        tell('other', { type: 'TAKE', items: data.items })
        return { data: { picked: data.items } }
      },
    },
    internal: { TAKEN: () => undefined },
    answers: (answer) => ({
      LIST: (_args, { data }) => data.items,
      STREAM: answer({
        prepare: (_args, { data }) => data.items,
        work: (items, { progress }) => (progress(items), items),
        done: (outcome, { data }) => (outcome.ok ? outcome.value : data.items),
      }),
    }),
  }),
  shelved({
    data: { items: [], picked: [], count: 0 },
    on: {
      // @ts-expect-error what is handed on is still of its own type
      PASS_ON: (_event, { data, raise }) => raise({ type: 'TAKE', items: data.count }),
    },
  }),
]
const shelf2 = sys.start('shelved', shelved({ data: { items: [], picked: [], count: 0 } }))
const read = sys.read(shelf2)
// holds: data.read-handed-on
export const readHandedOn = [
  read !== undefined && sys.send(shelf2, { type: 'TAKE', items: read.data.items }),
  // @ts-expect-error and so is what a reader hands on
  read !== undefined && sys.send(shelf2, { type: 'TAKE', items: read.data.count }),
]

// A field's value where the state is entered first is of its type, and a value typed `any` is one like any other
declare const untypedCount: any
type Counted = { states: { editing: { data: { count: number } }; idle: {} } }

// holds: data.values-typed
export const values = [
  state<Counted>()({ initial: 'editing', states: { editing: { data: { count: untypedCount } }, idle: {} } }),
  state<Counted>()({
    initial: 'editing',
    // @ts-expect-error a value of another type is not
    states: { editing: { data: { count: 'one' } }, idle: {} },
  }),
]

// States beside each other are never active at once, so they may each have a field of one name and its own type
type Siblings = {
  data: { id: string }
  states: { idle: {}; a: { data: { note: string } }; b: { data: { note: number } } }
}
type Note = { type: 'NOTE' }

// holds: data.change-typed
export const siblings = [
  state<Siblings, Note>()({
    data: { id: 'x' },
    initial: 'idle',
    states: {
      idle: {},
      a: { data: { note: 'hi' }, on: { NOTE: (_event, { data }) => ({ data: { note: data.note.toUpperCase() } }) } },
      b: { data: { note: 1 }, on: { NOTE: (_event, { data }) => ({ data: { note: data.note + 1 } }) } },
    },
  }),
  state<Siblings, Note>()({
    data: { id: 'x' },
    initial: 'idle',
    states: {
      idle: {},
      a: { data: { note: 'hi' } },
      // @ts-expect-error each is the type its own state says
      b: { data: { note: 'hi' } },
    },
  }),
  state<Siblings, Note>()({
    data: { id: 'x' },
    initial: 'idle',
    states: {
      idle: {},
      a: { data: { note: 'hi' } },
      // @ts-expect-error and what a handler there gives it is too
      b: { data: { note: 1 }, on: { NOTE: (_event, { data }) => ({ data: { note: String(data.note) } }) } },
    },
  }),
]

// What runs when a timer expires changes its state as any handler does
// holds: data.change-typed
export const expired = [
  state<{ data: { n: number }; arms: { t: 'single' } }>()({
    data: { n: 0 },
    arms: ({ single }) => ({ t: single({ after: 1, expired: ({ data }) => ({ data: { n: data.n + 1 } }) }) }),
  }),
  state<{ data: { n: number }; arms: { t: 'single' } }>()({
    data: { n: 0 },
    // @ts-expect-error its change is checked against the state's data
    arms: ({ single }) => ({ t: single({ after: 1, expired: () => ({ data: { n: 'wrong' } }) }) }),
  }),
  state<{ data: { n: number }; arms: { t: 'single'; key: 'each'; later: { single: 'at arm' } } }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      // @ts-expect-error a field the state has not
      t: single({ after: 1, expired: () => ({ data: { m: 1 } }) }),
      // @ts-expect-error for each key, by what the step reads
      key: each({ after: 1, expired: ({ data }) => ({ data: { m: data.n } }) }),
      // @ts-expect-error of a timer that is told how long as it is set
      later: single({ expired: () => ({ data: { m: 1 } }) }),
    }),
  }),
  state<{ data: { n: number }; arms: { t: { single: 'at arm' } } }>()({
    data: { n: 0 },
    arms: ({ single }) => ({
      t: single(flag ? { expired: ({ data }) => ({ data: { n: data.n + 1 } }) } : { whenArmed: 'ignore' }),
    }),
  }),
  // What names a field it has not is taken beside what names one it has: a compiler makes the two one type
  state<{ data: { n: number }; arms: { t: 'single' } }>()({
    data: { n: 0 },
    arms: ({ single }) => ({
      t: single({ after: 1, expired: () => (flag ? { data: { n: 1 } } : { data: { m: 1 } }) }),
    }),
  }),
]

// A helper may be generic in the step it is given, or in what the step gives
// holds: data.change-typed
export const expiring = <Gives extends { data: { n: number } }, Text extends string>(
  step: () => Gives,
  text: () => Text,
) => [
  state<{ data: { n: number }; arms: { t: 'single' } }>()({
    data: { n: 0 },
    arms: ({ single }) => ({ t: single({ after: 1, expired: step }) }),
  }),
  state<{ data: { at: string }; arms: { t: 'each' } }>()({
    data: { at: '' },
    arms: ({ each }) => ({ t: each({ after: 1, expired: () => ({ data: { at: text() } }) }) }),
  }),
]

// A helper that gives a change may be generic in what its state holds, or be written for any state. So the compiler
// takes any change where it knows of no field, and the kernel refuses it as it runs
// holds: data.change-typed
export const changing = <T extends object>(some: Partial<T>, whole: T): Next<{ data: T }, ''>[] => [
  { data: some },
  { data: whole },
]
// holds: data.change-typed
export const opening = <T extends object>(some: Partial<T>): Next<{ states: { open: { data: T } } }, ''> => ({
  at: 'open',
  data: some,
})
// holds: data.change-typed
export const changingAny = (): Next<any, ''> => ({ data: { n: 1 } })

// So does what is done with what came of work, which gives nothing back where it names only what the state does not
// have: every field of a change may be left out, so nothing else would say that it changes nothing
const fails = (): never => {
  throw new Error('it always does')
}
type CountAsks = { GET: { args: string; answer: number }; PUT: { args: string; answer: number } }
type Counts = { data: { count: number }; calls: { go: 'single'; keyed: 'each' } }
// holds: data.change-typed
export const finished = [
  state<Counts>()({
    data: { count: 0 },
    loads: (load) => ({
      it: load({ work: async () => 1, done: () => ({ data: { count: 1 } }) }),
      fails: load({ work: fails, done: () => ({ data: { count: 1 } }) }),
      // @ts-expect-error a field the state has not
      wrong: load({ work: async () => 1, done: () => ({ data: { cuont: 1 } }) }),
      // @ts-expect-error where the `done` says what it takes
      wrongSaid: load({ work: async () => 1, done: (_one: Outcome<number>) => ({ data: { cuont: 1 } }) }),
      // @ts-expect-error with `args`
      wrongArgs: load({ args: () => 1, work: async (n) => n, done: () => ({ data: { cuont: 1 } }) }),
      // @ts-expect-error of work that never gives anything
      wrongFails: load({ work: fails, done: () => ({ data: { cuont: 1 } }) }),
      // @ts-expect-error where the `done` looks at how it failed
      wrongFailed: load({ work: fails, done: (_failed) => ({ data: { cuont: 1 } }) }),
      // @ts-expect-error and says that it is handed no value
      wrongNever: load({ work: fails, done: (_failed: Outcome<never>) => ({ data: { cuont: 1 } }) }),
    }),
    calls: ({ single, each }) => ({
      // @ts-expect-error a call
      go: single({ work: async () => 1, done: () => ({ data: { cuont: 1 } }) }),
      // @ts-expect-error a call with `args`
      keyed: each({ args: () => 1, work: async (n) => n, done: () => ({ data: { cuont: 1 } }) }),
    }),
  }),
  state<Counts>()({
    data: { count: 0 },
    run: (run) => run({ work: fails, done: () => ({ data: { count: 1 } }) }),
    write: (write) => write({ work: async () => 1, done: () => ({ data: { count: 1 } }) }),
    calls: ({ single, each }) => ({
      go: single({ work: async () => 1, done: () => ({ data: { count: 1 } }) }),
      // @ts-expect-error a call of work that never gives anything
      keyed: each({ work: fails, done: (_failed) => ({ data: { cuont: 1 } }) }),
    }),
  }),
  state<{ data: { count: number } }>()({
    data: { count: 0 },
    // @ts-expect-error a run
    run: (run) => run({ work: async () => 1, done: () => ({ data: { cuont: 1 } }) }),
    // @ts-expect-error a write
    write: (write) => write({ work: async () => 1, done: () => ({ data: { cuont: 1 } }) }),
  }),
  state<{ data: { count: number } }>()({
    data: { count: 0 },
    // @ts-expect-error a run of work that never gives anything
    run: (run) => run({ work: fails, done: (_failed) => ({ data: { cuont: 1 } }) }),
    // @ts-expect-error a write of it
    write: (write) => write({ args: () => 1, work: fails, done: (_failed) => ({ data: { cuont: 1 } }) }),
  }),
  state<{ data: { count: number } }, never, CountAsks>()({
    data: { count: 0 },
    answers: (answer) => ({
      GET: answer({
        prepare: (at) => prepared(at, { data: { count: 1 } }),
        work: async (at) => at.length,
        done: () => answered(1, { data: { count: 1 } }),
      }),
      PUT: answer({
        // @ts-expect-error what an answer hands its work on with
        prepare: (at) => prepared(at, { data: { cuont: 1 } }),
        work: async (at) => at.length,
        done: () => 1,
      }),
    }),
  }),
  state<{ data: { count: number } }, never, CountAsks>()({
    data: { count: 0 },
    answers: (answer) => ({
      // @ts-expect-error and what it ends with
      GET: answer({ work: async () => 1, done: () => answered(1, { data: { cuont: 1 } }) }),
      PUT: answer({
        prepare: (at) => prepared(at),
        work: async (at) => at.length,
        // @ts-expect-error with a `prepare` too
        done: () => answered(1, { data: { cuont: 1 } }),
      }),
    }),
  }),
]
