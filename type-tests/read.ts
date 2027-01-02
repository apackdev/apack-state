// What an author is handed of data cannot be written, at any depth, and what was read can be handed on as it is. Each
// refusal is under the `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import { given } from '../contract/index.ts'
import { answered, state, defineNet, type AskShape, type CallShape, type Read } from '../door/index.ts'
import type { NonPlain, PlainDeclared } from '../door/plain.ts'
import type { Handle, System } from '../runtime/index.ts'
import { vueBinding } from '../package/vue.ts'

type Book = { title: string; tags: string[] }
type Shelf = {
  data: { items: string[]; count: number; byId: Record<string, string[]>; books: Book[] }
  states: { open: {}; shut: {} }
}
type ShelfEvent =
  | { type: 'ASSIGN' }
  | { type: 'PUSH' }
  | { type: 'SORT' }
  | { type: 'KEYED' }
  | { type: 'DEEP' }
  | { type: 'FURTHER_IN' }
const shelfData: Shelf['data'] = { items: [], count: 0, byId: {}, books: [] }
const shelf = { data: shelfData, initial: 'open', states: { open: {}, shut: {} } } as const

// Giving back a field of data keeps the exact row type, even inside a generic state factory.
export function removeRow<T extends { id: string }>(data: { rows: T[] }) {
  return state<{ data: { rows: T[] } }, { type: 'REMOVE'; id: string }>()({
    data,
    on: { REMOVE: (event, { data }) => ({ data: { rows: data.rows.filter((row) => row.id !== event.id) } }) },
  })
}

export function copyRows<T extends { tags: string[] }>(data: { rows: readonly T[] }) {
  return state<{ data: { rows: readonly T[] } }, { type: 'COPY' }>()({
    data,
    on: { COPY: (_, { data }) => ({ data: { rows: [...data.rows] } }) },
  })
}

export function keepSelection<T extends { id: string }>(data: { selected: T }) {
  return state<{ data: { selected: T } }, { type: 'KEEP' }>()({
    data,
    on: { KEEP: (_, { data }) => ({ data: { selected: data.selected } }) },
  })
}

// A generic row can move between fields, including when the destination wraps it differently.
export function pickRow<T extends { id: string }>(data: { rows: T[]; selected: T | null }) {
  return state<{ data: typeof data }, { type: 'PICK'; id: string }>()({
    data,
    on: { PICK: ({ id }, { data }) => ({ data: { selected: data.rows.find((row) => row.id === id) ?? null } }) },
  })
}

export function keepHistory<T extends { id: string }>(data: { past: T[]; now: T }) {
  return state<{ data: typeof data }, { type: 'SET'; v: T }>()({
    data,
    on: { SET: ({ v }, { data }) => ({ data: { past: [...data.past, data.now], now: v } }) },
  })
}

export function filterView<T extends { id: string }>(data: { view: { rows: T[] } }) {
  return state<{ data: typeof data }, { type: 'DEL'; id: string }>()({
    data,
    on: { DEL: ({ id }, { data }) => ({ data: { view: { rows: data.view.rows.filter((row) => row.id !== id) } } }) },
  })
}

export function compareRows<T extends { id: string; tags: string[] }>(data: {
  selected: T
  rows: Record<string, T>
  comparison: [T, T]
}) {
  return state<{ data: typeof data }, { type: 'COMPARE'; id: string }>()({
    data,
    on: { COMPARE: ({ id }, { data }) => ({ data: { comparison: [data.selected, data.rows[id]!] } }) },
  })
}

// Beyond a field, arrays retain their declared shape and their elements are still read through.
declare const brand: unique symbol
interface Entry extends Array<Entry> {
  info: { id: number }
}
type Branch = string | ([Branch, Branch] & { info: { id: number } })
type NestedLists = {
  pair: [number, string]
  rest: readonly [string, ...number[]]
  opaque: [string, ...unknown[]]
  records: [number, ...object[]]
  tagged: number[] & { readonly [brand]: true }
  extra: string[] & { source?: string; info: { name: string } }
  slot: string[] & { readonly 0?: 'first' }
  mutable: Book[]
  fixed: readonly Book[]
  children: Entry[]
  branches: [Branch, Branch]
  leaves: (string | (never[] & { info: { id: number } }))[]
}

// holds: data.read-only-through
export function nestedLists({ nested }: Read<{ nested: NestedLists }>) {
  const first: number = nested.pair[0]
  const name: string = nested.rest[0]
  const child: Branch = nested.branches[0]
  // Assignability to an element such as unknown or object does not make a tuple recursive.
  const opaque: NestedLists['opaque'] = nested.opaque
  const records: NestedLists['records'] = nested.records
  const tagged: true = nested.tagged[brand]
  const source: string | undefined = nested.extra.source
  const slot: 'first' | undefined = nested.slot[0]
  // @ts-expect-error A scalar list can carry additional object data.
  nested.extra.info.name = name
  // Elements may be assignable to their container while carrying additional fields.
  // @ts-expect-error A recursive array retains read-only metadata.
  nested.children[0]!.info.id++
  // @ts-expect-error A recursive tuple can also carry metadata.
  if (typeof nested.branches[0] !== 'string') nested.branches[0].info.id++
  // @ts-expect-error Even an empty list can carry metadata.
  if (typeof nested.leaves[0] === 'object') nested.leaves[0].info.id++
  nested.mutable.push({ title: name, tags: [] })
  // @ts-expect-error A declared readonly list stays readonly.
  nested.fixed.push({ title: name, tags: [] })
  // @ts-expect-error An element's fields stay readonly even inside a list declared mutable.
  if (nested.mutable[0]) nested.mutable[0].title = 'changed'
  return { first, name, child, opaque, records, tagged, source, slot }
}

// A type may hold itself in a list, as one for JSON does, and in a tuple
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type Folder = { name: string; folders: Folder[]; sizes: [number, Folder[]] }
type Frozen = { name: string } | readonly Frozen[]
type Sum = { name: string } | [Sum, Sum]
type Pair = { name: string } | readonly [Pair, Pair]
type Group = { name: string } | [Group, ...Group[]]
type Fixed = { name: string } | readonly [Fixed, ...Fixed[]]
type Maybe = { name: string } | [Maybe, Maybe?]
type Noted = { name: string } | (Noted[] & { readonly note?: 'a' })
type Rule = { field: string } | ['and', Rule, Rule] | ['or', Rule, Rule] | ['not', Rule] | ['any', ...Rule[]]
type Alike<A, B> = (<X>() => X extends A ? 1 : 2) extends <X>() => X extends B ? 1 : 2 ? true : false
type Nested = { json: Json; list: Json[]; fixed: readonly Json[]; folder: Folder; frozen: Frozen; sum: Sum }

// holds: data.read-only-through
export function heldInItself({ list, nested }: Read<{ list: Json[]; nested: Nested }>) {
  const whole: Json = nested.json
  const folder: Folder = nested.folder
  const frozen: Frozen = nested.frozen
  const sum: Sum = nested.sum
  nested.list.push([1, { of: null }])
  nested.folder.sizes[1].push(folder)
  // @ts-expect-error a list that a field holds is not changed in place
  list.push(1)
  // @ts-expect-error nor is one further in that was declared read-only
  nested.fixed.push(1)
  // @ts-expect-error a list further in takes only what it was declared to hold
  nested.list.push(undefined)
  // What is left until it is asked for is a list still and nothing beside it, as a mistake then says
  const plain: Alike<typeof nested.list, (typeof nested.list)[number][]> = true
  const listed = 'length' in nested.frozen ? nested.frozen : []
  const fixedPlain: Alike<typeof listed, readonly (typeof listed)[number][]> = true
  const first = nested.list[0]
  // @ts-expect-error an entry of a table is not assigned, however far in
  if (typeof first === 'object' && first !== null && !Array.isArray(first)) first['of'] = 1
  // @ts-expect-error nor is a field
  nested.folder.folders[0]!.folders[0]!.name = 'renamed'
  // @ts-expect-error nor is a list that holds itself changed where it was declared read-only
  if ('length' in nested.frozen) nested.frozen.push({ name: 'one' })
  const inner = 'length' in nested.frozen ? nested.frozen[0] : undefined
  // @ts-expect-error nor a field of what a read-only list holds
  if (inner !== undefined && 'name' in inner) inner.name = 'renamed'
  // @ts-expect-error nor of what a tuple holds
  if ('length' in nested.sum && 'name' in nested.sum[1]) nested.sum[1].name = 'renamed'
  // @ts-expect-error what is read of it is still the type that it was
  const text: string = nested.json
  return { whole, folder, frozen, sum, plain, fixedPlain, text }
}

type Element = string | [tag: string, attributes: unknown, children: Element[]]
type Late = { name: string } | ['all', number, ...Late[]]
type Some = { name: string } | ['some', Some?, ...Some[]]
type Red = { red: string } | Blue[]
type Blue = { blue: string } | Red[]
type Low = { low: string } | Mid[]
type Mid = { mid: string } | Top[]
type Top = { mid: string } | Top[] | Low[]
type One = { one: string } | Two[]
type Two = { two: string } | Three[]
type Three = { three: string } | Four[]
type Four = { four: string } | Five[]
type Five = { five: string } | One[]
type Tuples = {
  sum: Sum
  pair: Pair
  group: Group
  fixed: Fixed
  maybe: Maybe
  element: Element
  late: Late
  some: Some
  noted: Noted
  rule: Rule
  rows: [Low[][], Red[][], One[][]]
}

// holds: data.read-only-through
export function heldInTuples({ of }: Read<{ of: Tuples }>) {
  const whole: Tuples = of
  const { sum, pair, group, fixed, maybe, noted } = of
  if ('length' in sum) {
    const [left, right]: [Sum, Sum] = sum
    // @ts-expect-error what a tuple holds is as read-only where it is gone through
    for (const each of sum) if ('name' in each) each.name = 'renamed'
    // @ts-expect-error also by its methods
    sum.forEach((each) => 'name' in each && (each.name = 'renamed'))
    void [left, right]
  }
  if ('length' in pair) {
    const [left] = pair
    // @ts-expect-error a tuple is as read-only as it was declared
    pair[0] = left
    // @ts-expect-error and has no method to change it
    pair.push(left)
    const copied: Pair = [...pair]
    // @ts-expect-error nor has it more items than it was declared with
    void [copied, pair[2]]
  }
  if ('length' in group) {
    group.push({ name: 'one' })
    // @ts-expect-error nothing that a tuple with a rest holds can be assigned
    if ('name' in group[0]) group[0].name = 'renamed'
    const [, ...rest] = group
    // @ts-expect-error nor what is in the rest
    rest.forEach((each) => 'name' in each && (each.name = 'renamed'))
  }
  if ('length' in fixed) {
    // @ts-expect-error and one that was declared read-only is not changed
    fixed.push({ name: 'one' })
    // @ts-expect-error nor what it holds
    if ('name' in fixed[0]) fixed[0].name = 'renamed'
    const [, ...rest] = fixed
    // @ts-expect-error nor what is in its rest
    rest.forEach((each) => 'name' in each && (each.name = 'renamed'))
  }
  if ('length' in maybe) {
    // @ts-expect-error what is in one with an item that may be missing is as read-only as in any
    maybe.forEach((each) => typeof each === 'object' && 'name' in each && (each.name = 'renamed'))
    const [, second]: [Maybe, Maybe?] = maybe
    // @ts-expect-error an item that may be missing may be missing still
    const given: Maybe = maybe[1]
    void [second, given]
  }
  const count: number = 'length' in of.late ? of.late[1] : 0
  const late: Late = of.late
  const some: Some = of.some
  const note: 'a' | undefined = 'length' in noted ? noted.note : undefined
  // @ts-expect-error a tuple is not taken for one that holds something else
  const other: string | [string, string] = of.sum
  return { whole, count, late, some, note, other }
}

// What one that holds itself in a tuple with a rest is given is what the tuple takes, wherever its rest is
type All = number | ['all', All, ...All[]]
type When = number | ['if', ...When[], { otherwise: When }]
type Last = number | readonly [...Last[], Last]
type Any = number | ['any', Any?, ...Any[]]
type Laws = { all: All; when: When; last: Last; any: Any; n: number }
type Laid = { data: { at: { in: Laws } }; reports: { type: 'SET'; in: Laws } }
const laid = state<Laid, { type: 'SET'; in: Laws }>()
const data: Laid['data'] = { at: { in: { all: 1, when: 1, last: 1, any: 1, n: 1 } } }
/** A change of `at.in`, by what was read there. */
const changed = (change: (laws: Read<Laid['data']>['at']['in']) => Laws) =>
  laid({ data, on: { SET: (_event, { data: { at } }) => ({ data: { at: { in: change(at.in) } } }) } })

// holds: data.tuple-given-whole
// holds: data.read-handed-on
export const givenWhole = [
  changed((laws) => laws),
  changed((laws) => ({ ...laws, n: 2 })),
  changed(({ all, when, last, any, n }) => ({
    all: ['all', 1, all, all],
    when: ['if', 1, when, { otherwise: when }],
    last: [last, 2],
    any: ['any', any, 1, ['any']],
    n,
  })),
  laid({ data, on: { SET: (_event, { data: { at } }) => ({ data: { at: { in: { ...at.in, any: ['any', 1] } } } }) } }),
  laid({
    data,
    // @ts-expect-error what is in its rest is of the rest, and not any item
    on: { SET: (_event, { data: { at } }) => ({ data: { at: { in: { ...at.in, all: ['all', 1, 'all'] } } } }) },
  }),
  // @ts-expect-error what is after its rest is there
  laid({ data, on: { SET: (_event, { data: { at } }) => ({ data: { at: { in: { ...at.in, when: ['if'] } } } }) } }),
  laid({
    data,
    on: {
      // @ts-expect-error and is the last
      SET: (_event, { data: { at } }) => ({ data: { at: { in: { ...at.in, when: ['if', { otherwise: 1 }, 1] } } } }),
    },
  }),
  // @ts-expect-error one that ends in an item is not empty
  laid({ data, on: { SET: (_event, { data: { at } }) => ({ data: { at: { in: { ...at.in, last: [] } } } }) } }),
  laid({
    data,
    // @ts-expect-error nor is what is after one that may be missing any item
    on: { SET: (_event, { data: { at } }) => ({ data: { at: { in: { ...at.in, any: ['any', 1, 'any'] } } } }) },
  }),
  laid({
    data,
    on: { SET: (event, { raise, report, data: { at } }) => (raise(event), report({ type: 'SET', in: at.in })) },
  }),
]

// holds: data.read-only-through
/** One item and then a rest is read-only through, as every other. Any other tuple with a rest is as it is declared. */
export function inTuples({ at }: Read<{ at: { group: Group } & Laws }>): [All, When, Last, Any] {
  const { group } = at
  // @ts-expect-error what is in the first is frozen, and said to be
  if ('length' in group) group.forEach((each) => 'name' in each && (each.name = 'renamed'))
  const asDeclared: Alike<[typeof at.when], [When]> = true
  void asDeclared
  return [at.all, at.when, at.last, at.any]
}

type Listed<T> = { v: T } | ['rows', ...Listed<T>[]]
type Ended<T> = { v: T } | ['rows', ...Ended<T>[], 'end']
// holds: data.tuple-given-whole
/** A helper gives back what it read of one that holds its own `T`, but of one that is as it was declared. */
export const helped = <T extends { id: string }>(data: { to: Listed<T>; of: Ended<T> }) => [
  state<{ data: typeof data }, { type: 'SET' }>()({ data, on: { SET: (_, { data }) => ({ data: { to: data.to } }) } }),
  // @ts-expect-error what is declared to hold the `T` is not what is read of it
  state<{ data: typeof data }, { type: 'SET' }>()({ data, on: { SET: (_, { data }) => ({ data: { of: data.of } }) } }),
]

type Sized =
  | { name: string }
  | [Sized]
  | readonly [Sized]
  | [Sized, Sized]
  | readonly [Sized, Sized]
  | [Sized, Sized, Sized]
  | readonly [Sized, Sized, Sized]
  | [Sized, Sized, Sized, Sized]
  | readonly [Sized, Sized, Sized, Sized]
  | [Sized, Sized, Sized, Sized, Sized]
  | readonly [Sized, Sized, Sized, Sized, Sized]
  | [Sized, Sized, Sized, Sized, Sized, Sized]
  | readonly [Sized, Sized, Sized, Sized, Sized, Sized]
type Been = Read<{ at: { sized: Sized } }>['at']['sized']
type OfLength<N> = Extract<Been, { length: N }>
type Pushed<T> = T extends unknown[] ? 'pushed' : 'fixed'

// holds: data.read-only-through
/** A tuple of up to five items is a tuple of what is read of each, and a longer one has each at its place. */
export const sized: [
  Alike<OfLength<1>, [Been] | readonly [Been]>,
  Alike<OfLength<2>, [Been, Been] | readonly [Been, Been]>,
  Alike<OfLength<3>, [Been, Been, Been] | readonly [Been, Been, Been]>,
  Alike<OfLength<4>, [Been, Been, Been, Been] | readonly [Been, Been, Been, Been]>,
  Alike<OfLength<5>, [Been, Been, Been, Been, Been] | readonly [Been, Been, Been, Been, Been]>,
  Alike<OfLength<6>[5], Been>,
  Alike<Pushed<OfLength<6>>, 'pushed' | 'fixed'>,
] = [true, true, true, true, true, true, true]
export function longer(of: OfLength<6>, pushed: Extract<OfLength<6>, unknown[]>): Sized[] {
  // @ts-expect-error what a longer one holds is as read-only by its methods
  of.forEach((each) => 'name' in each && (each.name = 'renamed'))
  // @ts-expect-error also where it can be added to
  pushed.forEach((each) => 'name' in each && (each.name = 'renamed'))
  return [of, pushed]
}

// A type with several tuples that hold it does not keep the compiler busy, though nothing here reads it
export const ruled = state<{ data: { shown: { rule: Rule }; count: number } }>()({
  data: { shown: { rule: ['not', { field: 'name' }] }, count: 1 },
  run: (run) => run({ args: ({ count }) => count, work: (count) => count, done: () => {} }),
})

// One of a helper's own `T` beside lists of itself has no end that the compiler could tell
type Nest<T> = T | Nest<T>[]
// @ts-expect-error so it is too deep in the helper
export const nestOf = <T extends { id: string }>(of: Read<{ at: { nest: Nest<T> } }>) => of.at.nest
export const knownNest = (of: Read<{ at: { nest: Nest<string> } }>): Nest<string> => of.at.nest

// Nor does one that is declared within a function
export function declaredWithin() {
  type Step = 'a' | readonly Step[][]
  const stepOf = (of: Read<{ at: { step: Step } }>): Step => of.at.step
  const kept = state<{ data: { step: Step } }>()({ data: { step: 'a' } })
  void [stepOf, kept]
}

// An interface that holds another of itself, and that another, is what it was declared
interface Grown<T> extends Array<Grown<T[]>> {
  last: T
}
export const grownOf = (of: Read<{ at: { grown: Grown<string>; all: Grown<string>[] } }>): Grown<string>[] => [
  of.at.grown,
  ...of.at.all,
]

// One that holds a longer list of itself each time has no last one, which is told at once
type Longer<T> = { last: T } | Longer<T[]>[]
// @ts-expect-error so it is too deep
export const longerOf = (of: Read<{ at: { longer: Longer<string> } }>) => of.at.longer
// @ts-expect-error also where it is given back as what it was declared
export const longerBack = (of: Read<{ at: { longer: Longer<number> } }>): Longer<number> => of.at.longer

// Four hundred kinds of tuple, each with lists of its own, are no deeper than one
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
type Kind = `${0 | 1 | 2 | 3}${Digit}${Digit}`
type Command = { [K in Kind]: [kind: K, at: `x${K}`[], options: `y${K}`[]] }[Kind]
export const commandOf = (of: Read<{ at: { all: Command[] } }>): Command | undefined => of.at.all[0]

type Grid<Id> = { cells: { id: Id }[][][]; loose: ({ id: Id } | {}[])[][][][] }

// holds: data.read-only-through
export function cellsOf(of: Read<{ at: Grid<number> }>) {
  const same: Read<{ at: Grid<number> }> = of
  // @ts-expect-error what three lists in each other hold is compared as what one holds
  const cells: Read<Grid<string>>['cells'] = of.at.cells
  // @ts-expect-error also where a list in them would take each of them
  const loose: Read<Grid<string>>['loose'] = of.at.loose
  return { same, cells, loose }
}

// Its declaration can be written, which the compiler refuses where it is too long
export function rowsOf<T extends { id: string }>(of: Read<{ rows: T[] }>) {
  return of.rows
}

// A helper's own rows are given back as they are, though one of their fields holds itself
export function keepRows<T extends { json: Json }>(data: { rows: T[]; first: T }) {
  return state<{ data: { rows: T[]; first: T } }, { type: 'KEEP' }>()({
    data,
    on: {
      KEEP: (_event, { data }) => ({ data: { rows: data.rows.filter((row) => row.json !== null), first: data.first } }),
    },
  })
}

interface Rows<T> extends Array<T> {}
export function flatRows<T extends { id: string }>(data: { groups: T[][]; all: T[]; page: { rows: Rows<T> } }) {
  return state<{ data: { groups: T[][]; all: T[]; page: { rows: Rows<T> } } }, { type: 'FLAT' }>()({
    data,
    on: { FLAT: (_event, { data }) => ({ data: { all: data.groups.flat(), page: data.page } }) },
  })
}

export function mixRows<T extends { json: Json }>(data: { first: T }) {
  // @ts-expect-error a row is not what one of its fields holds
  return state<{ data: { first: T } }, { type: 'MIX' }>()({
    data,
    on: { MIX: (_event, { data }) => ({ data: { first: data.first.json } }) },
  })
}

type Saving = {
  here: { files: { events: { type: 'SAVED'; json: Json }; asks: { SAVE: { args: { json: Json }; answer: number } } } }
  peers: { window: { events: never; asks: { SHOW: { args: { json: Json }; answer: number } } } }
  views: { files: { like: { args: { json: Json }; rows: number } } }
}
type Saved = { data: { doc: { json: Json } } }
type SavedEvent = { type: 'SET'; json: Json } | { type: 'TELL' }
const saved: Saved = { data: { doc: { json: [1, { of: null }] } } }
const saving = defineNet<Saving>({ peers: { window: true } }).state<Saved, SavedEvent>()
declare const save: (of: { json: Json }) => Promise<number>
declare const late: () => Json

// Wherever it is read it is handed on: to a change, an event, a call, an ask and a view
// holds: data.read-only-through
export const jsonHandedOn = [
  saving({
    ...saved,
    on: {
      SET: (event) => ({ data: { doc: { json: event.json } } }),
      TELL: (_event, { data, tell }) => tell('files', { type: 'SAVED', json: data.doc.json }),
    },
  }),
  saving({
    ...saved,
    on: {
      // @ts-expect-error a value that is not one for JSON is no change
      SET: (event) => ({ data: { doc: { json: () => event.json } } }),
      // @ts-expect-error nor is it told
      TELL: (_event, { data, tell }) => tell('files', { type: 'SAVED', json: () => data.doc.json }),
    },
  }),
  saving({
    ...saved,
    loads: (load) => ({
      own: load({ from: ['doc'], args: ({ doc }) => ({ json: doc.json }), work: save, done: () => {} }),
      asked: load('files', 'SAVE', { from: ['doc'], args: ({ doc }) => ({ json: doc.json }), done: () => {} }),
      shown: load({ peer: 'window' }, 'SHOW', {
        from: ['doc'],
        args: ({ doc }) => ({ json: doc.json }),
        done: () => {},
      }),
    }),
    follows: (follow) => ({
      like: follow({
        feature: 'files',
        view: 'like',
        from: ['doc'],
        args: ({ doc }) => ({ json: doc.json }),
        updated: () => {},
      }),
    }),
  }),
  saving({
    ...saved,
    loads: (load) => ({
      // @ts-expect-error a value that is not one for JSON is not asked with
      asked: load('files', 'SAVE', { from: ['doc'], args: () => ({ json: late }), done: () => {} }),
      // @ts-expect-error nor of a peer
      shown: load({ peer: 'window' }, 'SHOW', { args: () => ({ json: late }), done: () => {} }),
    }),
    follows: (follow) => ({
      // @ts-expect-error nor is a view followed with it
      like: follow({ feature: 'files', view: 'like', args: () => ({ json: late }), updated: () => {} }),
    }),
  }),
  state<Saved & { calls: { save: 'single' } }>()({
    ...saved,
    calls: ({ single }) => ({
      save: single({ args: () => saved.data.doc, work: save, done: () => {} }),
    }),
  }),
  state<Saved & { calls: { save: 'single' } }>()({
    ...saved,
    calls: ({ single }) => ({
      // @ts-expect-error what a call's args gives is what its work takes
      save: single({ args: () => ({ json: late }), work: save, done: () => {} }),
    }),
  }),
  state<Saved>()({
    ...saved,
    run: (run) => run({ args: ({ doc }) => ({ json: doc.json }), work: save, done: () => {} }),
  }),
  state<Saved>()({
    ...saved,
    // @ts-expect-error and so is what the args of a run gives
    run: (run) => run({ args: ({ doc }) => ({ json: () => doc.json }), work: save, done: () => {} }),
  }),
  state<Saved, never, { PUT: { args: { json: Json }; answer: Json } }>()({
    ...saved,
    answers: { PUT: ({ json }, { data }) => ({ answer: [json, data.doc.json] }) },
  }),
  state<Saved, never, { PUT: { args: { json: Json }; answer: Json } }>()({
    ...saved,
    // @ts-expect-error an answer is of the type that its ask declares
    answers: { PUT: ({ json }) => ({ answer: () => json }) },
  }),
]

// holds: data.read-only-through
export const handled = [
  state<Shelf, ShelfEvent>()({
    ...shelf,
    on: {
      // @ts-expect-error a field is changed by returning a change
      ASSIGN: (_event, { data }) => void (data.count = 1),
      // @ts-expect-error a list a field holds is not changed in place
      PUSH: (_event, { data }) => void data.items.push('pushed'),
      // @ts-expect-error nor sorted in place
      SORT: (_event, { data }) => void data.items.sort(),
      // @ts-expect-error nor is an entry of a table a field holds assigned
      KEYED: (_event, { data }) => void (data.byId['a'] = []),
      DEEP: (_event, { data }) => {
        const book = data.books[0]
        // @ts-expect-error nor a field of an object, however far in
        if (book !== undefined) book.title = 'renamed'
      },
      // A list further in than a field is typed as it was declared, and is frozen when it runs
      FURTHER_IN: (_event, { data }) => void data.byId['a']?.push('further in'),
    },
  }),
  state<Shelf, ShelfEvent>()({
    ...shelf,
    states: {
      shut: {},
      // A state's handlers are handed the same, whichever state on the path declares them
      // @ts-expect-error at any depth of the path
      open: { on: { PUSH: (_event, { data }) => void data.items.push('pushed') } },
    },
  }),
]

// What an exit, `read`, `snapshot` and a two-phase answer's done are handed cannot be written either, and what
// was read is an answer as it is
type Lists = { LIST: { args: {}; answer: string[] } }

// holds: data.read-only-through
export const leaving = [
  state<Shelf, ShelfEvent>()({
    ...shelf,
    // @ts-expect-error an exit is handed data it cannot change in place
    exit: ({ data }) => void data.items.push('pushed'),
  }),
  state<Shelf, ShelfEvent>()({
    ...shelf,
    on: {
      // @ts-expect-error nor is a handler's snapshot
      PUSH: (_event, { snapshot }) => void snapshot.data.items.push('pushed'),
      SORT: (_event, { read }) => {
        const shown = read('s')
        // @ts-expect-error nor where what it reads of a running state is
        if (shown !== undefined) shown.at = 'moved'
      },
    },
  }),
  state<Shelf, ShelfEvent, Lists>()({
    ...shelf,
    answers: (answer) => ({
      LIST: answer({
        work: () => 1,
        done: (_outcome, { data }) => {
          // @ts-expect-error nor is a two-phase answer's done
          data.items.push('pushed')
          return data.items
        },
      }),
    }),
  }),
  state<Shelf, ShelfEvent, Lists>()({
    ...shelf,
    answers: (answer) => ({
      // What was read answers as it is, whether prepare hands it to work or done returns it
      LIST: answer({
        prepare: (_args, { data }) => data.items,
        work: (items) => items,
        done: (outcome, { data }) => (outcome.ok ? outcome.value : data.items),
      }),
    }),
  }),
]

// What `initial` is given, what each `args` is given, and so what work is given from data, cannot be written either
type Feed = { data: { id: string | null; tags: string[]; box: { n: number } }; states: { live: {}; detail: {} } }
const feedData: Feed['data'] = { id: null, tags: [], box: { n: 0 } }
const feed = { data: feedData, states: { live: {}, detail: {} } } as const

// holds: data.read-only-through
export const given_ = [
  state<Feed>()({
    ...feed,
    initial: (data) => {
      // @ts-expect-error data passed to initial cannot be assigned
      data.id = null
      // @ts-expect-error and a list it holds is not changed in place
      data.tags.push('x')
      return 'live'
    },
  }),
  state<Feed>()({
    ...feed,
    initial: 'live',
    // @ts-expect-error what is read is what work is given, and work cannot change a list from data in place
    run: (run) => run({ args: (data) => data.tags, work: (tags) => tags.push('x') }),
  }),
  state<Feed>()({
    ...feed,
    initial: 'live',
    loads: (load) => ({
      // @ts-expect-error nor a load's work, given the list a field holds
      tags: load({ from: ['tags'], args: ({ tags }) => tags, work: (tags) => tags.push('x'), done: () => {} }),
    }),
  }),
  state<Feed>()({
    ...feed,
    initial: 'live',
    loads: (load) => ({
      // @ts-expect-error nor a field of an object from data
      box: load({ from: ['box'], args: ({ box }) => box, work: (box) => void (box.n = 1), done: () => {} }),
    }),
  }),
  state<Feed>()({
    ...feed,
    initial: 'live',
    loads: (load) => ({
      // What is copied is the work's own to change
      copied: load({ from: ['tags'], args: ({ tags }) => [...tags], work: (tags) => tags.push('x'), done: () => {} }),
      read: load({ from: ['tags'], args: ({ tags }) => tags, work: (tags) => tags.length, done: () => {} }),
    }),
  }),
  state<Feed>()({
    ...feed,
    initial: 'live',
    holds: (hold) => ({
      // @ts-expect-error and nor is what acquiring is given
      w: hold({ args: (data) => data.tags, acquire: (tags) => tags.push('x'), release: () => {} }),
    }),
  }),
]

// What is read can be handed on as it is: raised, told, reported, given back as a change, answered, reported as
// progress, sent and started with. None of these is a write, so none asks for a copy.
type Picks = { data: { items: string[]; picked: string[] }; progress: string[]; reports: Taken }
type Taken = { type: 'TAKEN'; items: string[] }
type Take = { type: 'TAKE'; items: string[] } | { type: 'PASS_ON' }
type Listing = { LIST: { args: {}; answer: string[]; progress: string[] }; NOW: { args: {}; answer: string[] } }

// holds: data.read-only-through
export const handedOn = [
  state<Picks, Take, Listing, Taken>()({
    data: { items: [], picked: [] },
    on: {
      TAKE: ({ items }) => ({ data: { picked: items } }),
      PASS_ON: (_event, { data, raise, report }) => {
        raise({ type: 'TAKE', items: data.items })
        raise({ type: 'TAKEN', items: data.items })
        report({ type: 'TAKEN', items: data.items })
        return { data: { picked: data.items } }
      },
    },
    answers: (answer) => ({
      NOW: (_args, { data }) => data.items,
      LIST: answer({
        prepare: (_args, { data }) => data.items,
        work: (items, { progress }) => (progress(items), items),
        done: (outcome, { data }) => (outcome.ok ? outcome.value : data.items),
      }),
    }),
    run: (run) => run({ args: (data) => data.items, work: (items, { progress }) => progress(items) }),
  }),
]

// What a reader is shown of a running state cannot be written, and is sent on as it is
declare const sys: System
const shelved = state<Shelf, { type: 'KEEP'; items: string[] }>()({ ...shelf })
const handle = sys.start('shelf', shelved)
const shown = sys.read(handle)

type Owned = { id: string & { readonly book: true }; title: string; tags: string[] }
declare const owned: Read<{ open: Owned; byId: Record<string, Owned> }>
const takes = (_book: Owned, _id: Owned['id']): void => {}

// holds: data.read-only-through
export const shownAs = [
  // @ts-expect-error what is read from a state cannot be assigned
  () => shown !== undefined && (shown.data.count = 1),
  // @ts-expect-error and a list it holds cannot be changed in place
  () => shown?.data.items.sort(),
  () => shown !== undefined && sys.send(handle, { type: 'KEEP', items: shown.data.items }),
  // What is read is handed on as its declared type wherever that asks only for an object, and an id stays its kind
  () => takes(owned.open, owned.open.id),
  () => owned.byId['a'] !== undefined && takes(owned.byId['a'], owned.byId['a'].id),
]

const { useState } = vueBinding<{ shelf: typeof shelved }>()
const bound = useState('shelf')
export const component = [
  // @ts-expect-error nor what a component is shown
  () => bound.state.value.data.items.push('x'),
  () => bound.send({ type: 'KEEP', items: bound.state.value.data.items }),
]

// A state that starts another gives it what it read
type Kid = { given: { ids: string[] } }
const kid = state<Kid>()({ data: { ids: given } })
export const starting = [
  state<{ data: { ids: string[] } }>()({
    data: { ids: [] },
    starts: (start) => ({ kid: start({ from: ['ids'], args: ({ ids }) => ({ ids }), state: kid }) }),
  }),
  sys.start('kid', kid, { ids: shown?.data.items ?? [] }),
]

// Non-plain kinds (Map, Set, WeakMap, WeakSet, Date, RegExp, Error, Promise, bytes, functions, class instances with
// private members) are refused at the door in data, given, nested states, events, internal events, and asks.
class Conn {
  #socket = 1
  send(): number {
    return this.#socket
  }
}
type IndexedCalls = { [key: string]: { single: unknown }; save: { single: Date } }
type Tree = { readonly n: number; readonly children: readonly Tree[] }
type PlainData = {
  counts: Record<string, number>
  tags: string[]
  whenMs: number
  bytesHex: string
  tree: Tree
  point: { x: number }
}
const plainData: PlainData = {
  counts: {},
  tags: [],
  whenMs: 0,
  bytesHex: '',
  tree: { n: 0, children: [] },
  point: { x: 0 },
}

// holds: data.plain-values
export const plainOnly = [
  // Plain data, recursive plain types, branded strings, and optional fields compile cleanly
  state<
    { data: PlainData; initial: 'a'; states: { a: { given: { id: string } } } },
    { type: 'PING'; at?: number },
    { GET: { args: { key: string }; answer: PlainData } }
  >()({
    data: plainData,
    initial: 'a',
    states: { a: { data: { id: given } } },
    answers: { GET: () => plainData },
  }),
  // Every refused kind in data
  state<{ data: { byName: Map<string, number> } }>()({
    // @ts-expect-error Map is refused in data
    data: { byName: new Map() },
  }),
  state<{ data: { names: Set<string> } }>()({
    // @ts-expect-error Set is refused in data
    data: { names: new Set() },
  }),
  state<{ data: { weak: WeakMap<object, number> } }>()({
    // @ts-expect-error WeakMap is refused in data
    data: { weak: new WeakMap() },
  }),
  state<{ data: { seen: WeakSet<object> } }>()({
    // @ts-expect-error WeakSet is refused in data
    data: { seen: new WeakSet() },
  }),
  state<{ data: { when: Date } }>()({
    // @ts-expect-error Date is refused in data
    data: { when: new Date(0) },
  }),
  state<{ data: { pattern: RegExp } }>()({
    // @ts-expect-error RegExp is refused in data
    data: { pattern: /x/ },
  }),
  state<{ data: { failure: Error } }>()({
    // @ts-expect-error Error is refused in data
    data: { failure: new Error('x') },
  }),
  state<{ data: { later: Promise<number> } }>()({
    // @ts-expect-error Promise is refused in data
    data: { later: Promise.resolve(1) },
  }),
  state<{ data: { bytes: Uint8Array } }>()({
    // @ts-expect-error Uint8Array is refused in data
    data: { bytes: new Uint8Array(1) },
  }),
  state<{ data: { buf: ArrayBuffer } }>()({
    // @ts-expect-error ArrayBuffer is refused in data
    data: { buf: new ArrayBuffer(4) },
  }),
  state<{ data: { call: () => number } }>()({
    // @ts-expect-error function is refused in data
    data: { call: () => 1 },
  }),
  state<{ data: { conn: Conn | null } }>()({
    // @ts-expect-error class instance with private member is refused in data
    data: { conn: null },
  }),
  state<{ data: { secret: Secret | null } }>()({
    // @ts-expect-error private-field-only class instance (no methods) is refused in data
    data: { secret: null },
  }),
  // Nested inside objects, arrays, given, and nested states
  state<{ data: { nested: { items: Date[] } } }>()({
    // @ts-expect-error nested Date inside array is refused in data
    data: { nested: { items: [] } },
  }),
  state<{ given: { when: Date } }>()({
    // @ts-expect-error Date in given is refused
    data: { when: given },
  }),
  state<{ initial: 'a'; states: { a: { data: { m: Map<string, number> } } } }>()({
    initial: 'a',
    states: {
      a: {
        // @ts-expect-error Map in nested state data is refused
        data: { m: new Map() },
      },
    },
  }),
  // Refused in events, internal events, ask args, and ask answers
  // @ts-expect-error function in event is refused
  state<{}, { type: 'SET'; fn: () => number }>()({}),
  // @ts-expect-error Date in internal event is refused
  state<{}, never, Record<never, never>, { type: 'TICK'; when: Date }>()({}),
  // @ts-expect-error Set in ask args is refused
  state<{}, never, { SAVE: { args: { tags: Set<string> }; answer: number } }>()({
    answers: { SAVE: () => 1 },
  }),
  // @ts-expect-error Error in ask answer is refused
  state<{}, never, { CHECK: { args: {}; answer: Error } }>()({
    answers: { CHECK: () => new Error('no') },
  }),
  // @ts-expect-error Date in shape progress is refused
  state<{ progress: Date }>()({}),
  // @ts-expect-error Date in shape calls.single input is refused
  state<{ calls: { save: { single: Date } } }>()({
    calls: (call) => ({ save: call.single({ work: (d: Date) => d.getTime() }) }),
  }),
  // @ts-expect-error Map in shape calls.each input is refused
  state<{ calls: { sync: { each: Map<string, number> } } }>()({
    calls: (call) => ({ sync: call.each({ work: () => 1 }) }),
  }),
  // @ts-expect-error Set in shape calls.many input is refused
  state<{ calls: { run: { many: Set<string> } } }>()({
    calls: (call) => ({ run: call.many({ work: () => 1 }) }),
  }),
  // @ts-expect-error Date in ask progress is refused
  state<{}, never, { STREAM: { args: {}; answer: number; progress: Date } }>()({
    answers: { STREAM: () => 1 },
  }),
  // @ts-expect-error Date in optional ask args is refused
  state<{}, never, { OPT_ARGS: { args?: Date; answer: number } }>()({
    answers: { OPT_ARGS: () => 1 },
  }),
  // @ts-expect-error Date in optional ask progress is refused
  state<{}, never, { OPT_PROG: { answer: number; progress?: Date } }>()({
    answers: { OPT_PROG: () => 1 },
  }),
  // @ts-expect-error Date in optional ask refuses is refused
  state<{}, never, { OPT_REF: { answer: number; refuses?: { no: { when: Date } } } }>()({
    answers: { OPT_REF: () => 1 },
  }),
  // @ts-expect-error Date in one arm of a union AskShape with optional args is refused (pins BadAsk distribution)
  state<{}, never, { UNION_OPT: { args?: Date; answer: number } | { answer: string } }>()({
    answers: { UNION_OPT: () => 1 },
  }),
  // @ts-expect-error Date in ask refuses payload is refused
  state<{}, never, { DENY: { args: {}; answer: number; refuses: { no: { when: Date } } } }>()({
    answers: { DENY: () => 1 },
  }),
  defineNet<{ here: {}; peers: {}; views: {} }>().state<{ data: { d: Date } }>()({
    // @ts-expect-error Date in defineNet data is refused
    data: { d: new Date() },
  }),
  // Strict Error identity (under required `lib: es2022`): Error, TypeError, RangeError, EvalError, SyntaxError,
  // and mutable { name; message; stack?; cause? } are refused; AggregateError, Error & { code }, Readonly<Error>,
  // Partial<Error>, and { name; message; stack? } records compile and are checked at run time.
  state<{ data: { failure: Error | null } }>()({
    // @ts-expect-error Error | null is refused in data
    data: { failure: null },
  }),
  state<{ data: { failure: TypeError | null } }>()({
    // @ts-expect-error TypeError is refused in data (identical shape to Error)
    data: { failure: null },
  }),
  state<{ data: { failure: RangeError | null } }>()({
    // @ts-expect-error RangeError is refused in data
    data: { failure: null },
  }),
  state<{ data: { failure: EvalError | null } }>()({
    // @ts-expect-error EvalError is refused in data
    data: { failure: null },
  }),
  state<{ data: { failure: SyntaxError | null } }>()({
    // @ts-expect-error SyntaxError is refused in data
    data: { failure: null },
  }),
  state<{ data: { failure: { name: string; message: string; stack?: string; cause?: unknown } | null } }>()({
    // @ts-expect-error mutable { name; message; stack?; cause? } is identical to ES2022 Error
    data: { failure: null },
  }),
  // Depth cap boundary: depth 16 (16 nested hops from declared root) is refused; depth 17 is accepted (caught at run time)
  state<{ data: Depth16Date }>()({
    // @ts-expect-error Date at depth 16 (just inside cap) is refused
    data: null as unknown as Depth16Date,
  }),
  state<{ data: Depth16Fn }>()({
    // @ts-expect-error Function at depth 16 (just inside cap) is refused directly by LeafBad
    data: null as unknown as Depth16Fn,
  }),
  // Explicit fields must be checked even when an index signature accepts anything.
  state<{ data: { [key: string]: unknown; when: Date } }>()({
    // @ts-expect-error the string index cannot hide when
    data: { when: new Date() },
  }),
  state<{ data: { [key: number]: unknown; 0: Date } }>()({
    // @ts-expect-error the numeric index cannot hide 0
    data: { 0: new Date() },
  }),
  state<{ data: { [key: `meta${string}`]: unknown; metaWhen?: Date } }>()({
    // @ts-expect-error the template index cannot hide an optional field
    data: {},
  }),
  // @ts-expect-error the named call has a non-plain input even though the index is wider
  {} satisfies PlainDeclared<{ calls: IndexedCalls }, never, {}, never>,
  // @ts-expect-error the named ask has a non-plain answer even though the index is wider
  state<{}, never, { [key: string]: { answer: unknown }; GET: { answer: Date } }>()({}),
  // Number-keyed properties and extra non-plain properties on Array subclasses / intersected arrays are refused
  state<{ data: { byNum: Record<number, Date> } }>()({
    // @ts-expect-error Date in Record<number, Date> is refused
    data: { byNum: {} },
  }),
  state<{ data: { 0: Date } }>()({
    // @ts-expect-error Date on literal numeric key 0 is refused
    data: { 0: new Date() },
  }),
  state<{ data: { a: ArrWithDate } }>()({
    // @ts-expect-error Array subclass holding Date / method is refused
    data: { a: new ArrWithDate() },
  }),
  state<{ data: { a: number[] & { when: Date } } }>()({
    // @ts-expect-error intersected array holding Date is refused
    data: { a: Object.assign([1], { when: new Date() }) },
  }),
  state<{ data: { a: unknown[] & { 42: Date } } }>()({
    // @ts-expect-error intersected array holding literal numeric key with Date is refused
    data: { a: Object.assign([], { 42: new Date() }) },
  }),
  state<{ data: { a: ArrNum } }>()({
    // @ts-expect-error Array subclass holding literal numeric key with Date is refused
    data: { a: new ArrNum() },
  }),
  state<{ data: { a: readonly number[] & { push: Date } } }>()({
    // @ts-expect-error readonly array with non-plain property named after mutable-only method is refused
    data: { a: Object.assign([], { push: new Date() }) as readonly number[] & { push: Date } },
  }),
  state<{ data: { a: readonly [string, number] & { push: Date } } }>()({
    // @ts-expect-error readonly tuple with non-plain property named after mutable-only method is refused
    data: { a: Object.assign(['a', 1], { push: new Date() }) as unknown as readonly [string, number] & { push: Date } },
  }),
]

type ExactKind<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
class ArrWithDate extends Array<number> {
  when = new Date()
  helper() {
    return 1
  }
}
class ArrNum extends Array<unknown> {
  0: Date = new Date()
}
class Secret {
  #id = 1
  readonly label = 'x'
  readonly tag = this.#id
}
// Pin exact refused kind strings for every LeafBad arm (prevents method-bearing built-ins and supertypes from falling through to 'a function')
export const pinnedNonPlainKinds: readonly [
  ExactKind<NonPlain<() => number>, 'a function'>,
  ExactKind<NonPlain<Function>, 'a function'>,
  ExactKind<NonPlain<new () => { x: number }>, 'a function'>,
  ExactKind<NonPlain<Map<string, number>>, 'a Map'>,
  ExactKind<NonPlain<ReadonlyMap<string, number>>, 'a Map'>,
  ExactKind<NonPlain<Set<string>>, 'a Set'>,
  ExactKind<NonPlain<ReadonlySet<string>>, 'a Set'>,
  ExactKind<NonPlain<WeakMap<object, number>>, 'a WeakMap'>,
  ExactKind<NonPlain<WeakSet<object>>, 'a WeakSet'>,
  ExactKind<NonPlain<Date>, 'a Date'>,
  ExactKind<NonPlain<RegExp>, 'a RegExp'>,
  ExactKind<NonPlain<Error>, 'an Error'>,
  ExactKind<NonPlain<Promise<number>>, 'a Promise'>,
  ExactKind<NonPlain<PromiseLike<number>>, 'a Promise'>,
  ExactKind<NonPlain<Uint8Array>, 'bytes'>,
  ExactKind<NonPlain<ArrayBuffer>, 'bytes'>,
  ExactKind<NonPlain<SharedArrayBuffer>, 'bytes'>,
  ExactKind<NonPlain<Secret>, 'a class instance'>,
] = [true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true, true]

export const indexedKinds: readonly [
  ExactKind<NonPlain<{ [key: string]: unknown; [n: number]: Date }>, 'a Date'>,
  ExactKind<NonPlain<{ [key: string]: unknown; [tag: `meta${string}`]: Date }>, 'a Date'>,
  ExactKind<NonPlain<{ [key: symbol]: Date; id: string }>, never>,
  ExactKind<NonPlain<{ [key: string]: unknown; when: number }>, never>,
] = [true, true, true, true]

// Plain records that structurally resemble Error (name, message, stack?) and Error variants outside strict identity
// are NOT refused by the types (runtime prototype checks still refuse real Error instances)
interface Contact {
  id: string
  name: string
  email: string
  message: string
}
type NamedMessage = { name: string; message: string }
type MutableErrorRecord = { name: string; message: string; stack?: string }
type NormalizedWorkError = {
  readonly name: string
  readonly message: string
  readonly stack?: string
  readonly code?: string | number
  readonly cause?: unknown
}
type PlainTree = { readonly value: number; readonly children: readonly PlainTree[] }
type PlainJson = null | boolean | number | string | readonly PlainJson[] | { readonly [k: string]: PlainJson }
type Grow<T> = { readonly v: T; readonly next: Grow<readonly T[]> | null }
type Nest4<X> = { a: { b: { c: { d: X } } } }
type Depth16Date = Nest4<Nest4<Nest4<Nest4<Date | null>>>>
type Depth16Fn = Nest4<Nest4<Nest4<Nest4<Function>>>>
type Depth17Date = { a: Depth16Date }

// holds: data.plain-values
export const plainErrorLikeAndRecursive = [
  state<{ data: { contacts: Contact[] } }>()({ data: { contacts: [] } }),
  state<{ data: { note: NamedMessage } }, { type: 'LOG'; note: NamedMessage }>()({
    data: { note: { name: 'a', message: 'b' } },
  }),
  state<{ data: { err: MutableErrorRecord | null } }>()({ data: { err: null } }),
  state<{ data: { lastError: NormalizedWorkError | null } }>()({ data: { lastError: null } }),
  // Error-shaped plain records are read-only through `Read<T>` (not exempted by `Left<T>`):
  (errRec: Read<MutableErrorRecord>) => {
    // @ts-expect-error error-shaped plain record fields are read-only
    errRec.message = 'mutated'
  },
  // Plain bigint and symbol primitives compile cleanly:
  state<{ data: { big: bigint; sym: symbol } }>()({ data: { big: 1n, sym: Symbol('x') } }),
  // Error variants outside strict identity compile and are checked by prototype at run time:
  state<{ data: { agg: AggregateError | null } }>()({ data: { agg: null } }),
  state<{ data: { coded: (Error & { code: number }) | null } }>()({ data: { coded: null } }),
  state<{ data: { ro: Readonly<Error> | null } }>()({ data: { ro: null } }),
  state<{ data: { part: Partial<Error> | null } }>()({ data: { part: null } }),
  // Regular recursive and expanding recursive types compile with no TS2589 and no wrong refusal:
  state<{ data: { tree: PlainTree; json: PlainJson } }>()({
    data: { tree: { value: 1, children: [] }, json: { ok: [1, 'two', null] } },
  }),
  state<
    { data: { g: Grow<number> } },
    { type: 'GROW'; g: Grow<string> },
    { ECHO: { args: { g: Grow<number> }; answer: Grow<string> } }
  >()({
    data: { g: { v: 1, next: null } },
    answers: { ECHO: () => ({ v: 'ok', next: null }) },
  }),
  // Depth 17 (just outside depth cap 16) compiles and is caught at run time:
  state<{ data: Depth17Date }>()({
    data: null as unknown as Depth17Date,
  }),
]

// Generic state factories: unresolved type parameters compile cleanly (V-10 includes generic event forms),
// while concrete non-plain siblings beside a generic T are still refused (V-3).
// holds: data.plain-values
export const genericStateFactories = [
  <T extends { id: string }>() => state<{ data: { items: T[] } }>()({ data: { items: [] } }),
  <T>() => state<{ data: { current: T | null } }>()({ data: { current: null } }),
  <T>() => state<{ data: { [key: string]: unknown; current: T | null } }>()({ data: { current: null } }),
  <T>() =>
    // @ts-expect-error neither a generic sibling nor an index signature may hide a concrete Date
    state<{ data: { [key: string]: unknown; current: T | null; when: Date | null } }>()({
      data: { current: null, when: null },
    }),
  <T extends string>() => state<{ data: { tags: T[] } }>()({ data: { tags: [] } }),
  <E extends { type: string }>() => state<{ data: { n: number } }, E>()({ data: { n: 0 } }),
  <E extends { type: 'PING' } | { type: 'PONG' }>() => state<{ data: { n: number } }, E>()({ data: { n: 0 } }),
  <T>() =>
    // @ts-expect-error concrete Date sibling beside generic T is refused
    state<{ data: { cur: T | null; when: Date | null } }>()({ data: { cur: null, when: null } }),
  <T>() =>
    // @ts-expect-error concrete nested Date sibling beside generic T is refused
    state<{ data: { w: { x: T; d: Date } | null } }>()({ data: { w: null } }),
  <T>() =>
    // @ts-expect-error concrete Date in given beside generic T in data is refused
    state<{ data: { cur: T | null }; given: { when: Date | null } }>()({ data: { cur: null, when: given } }),
  <T>() =>
    // @ts-expect-error concrete Date inside nested array union beside generic T[] is refused
    state<{ data: { x: (T[] | Date)[] } }>()({ data: { x: [] } }),
  <T>(x: {
    readonly data: unknown
  }): PlainDeclared<{ data: { a: number[] & { ok: T; bad: Date } } }, never, Record<never, never>, never> =>
    // @ts-expect-error concrete Date extra property on intersected array beside generic T extra property is refused
    x,
  <D extends object>(x: {
    readonly data: unknown
  }): PlainDeclared<{ data: D; given: { when: Date } }, never, Record<never, never>, never> =>
    // @ts-expect-error concrete Date in given beside bare generic D in data is refused
    x,
  <G extends object>(x: {
    readonly data: unknown
  }): PlainDeclared<{ data: { when: Date }; given: G }, never, Record<never, never>, never> =>
    // @ts-expect-error concrete Date in data beside bare generic G in given is refused
    x,
  <T>() =>
    // @ts-expect-error concrete Date in reports beside generic T in progress is refused
    state<{ reports: { type: 'R'; when: Date }; progress: T }>()({}),
  <R extends { type: string }>() =>
    // @ts-expect-error concrete Date in progress beside generic R in reports is refused
    state<{ reports: R; progress: Date }>()({}),
  <T>() =>
    // @ts-expect-error concrete Date in calls.b beside generic T in calls.a is refused
    state<{ calls: { a: { single: T }; b: { single: Date } } }>()({
      calls: (call) => ({ a: call.single({ work: () => 1 }), b: call.single({ work: () => 1 }) }),
    }),
  <C extends Record<string, CallShape>>(x: {}): PlainDeclared<
    { calls: C; progress: Date },
    never,
    Record<never, never>,
    never
  > =>
    // @ts-expect-error concrete Date in progress beside generic calls map C is refused
    x,
  <CallA extends CallShape>(x: {}): PlainDeclared<
    { calls: { a: CallA; b: { single: Date } } },
    never,
    Record<never, never>,
    never
  > =>
    // @ts-expect-error concrete Date in calls.b beside generic CallShape CallA is refused
    x,
  <Q extends AskShape>(x: {}): PlainDeclared<{}, never, { A: Q; B: { args: Date; answer: number } }, never> =>
    // @ts-expect-error concrete Date in ask B beside generic AskShape Q is refused
    x,
  // Union CallShape with a generic arm beside a concrete non-plain arm (pins Definite in BadCall single/each/many):
  <T>(x: {}): PlainDeclared<{ calls: { c: { single: T } | { each: Date } } }, never, Record<never, never>, never> =>
    // @ts-expect-error concrete Date in each arm beside generic single arm is refused
    x,
  <T>(x: {}): PlainDeclared<{ calls: { c: { each: T } | { single: Date } } }, never, Record<never, never>, never> =>
    // @ts-expect-error concrete Date in single arm beside generic each arm is refused
    x,
  <T>(x: {}): PlainDeclared<{ calls: { c: { many: T } | { single: Date } } }, never, Record<never, never>, never> =>
    // @ts-expect-error concrete Date in single arm beside generic many arm is refused
    x,
  // Pure generic calls / CallShape / AskShape with plain siblings still compile:
  <C extends Record<string, CallShape>>(x: {}): PlainDeclared<
    { calls: C; progress: number },
    never,
    Record<never, never>,
    never
  > => x,
  <Q extends AskShape>(x: {}): PlainDeclared<{}, never, { A: Q; B: { args: number; answer: string } }, never> => x,
  <T>() =>
    // @ts-expect-error concrete Date in ask answer beside generic T in ask args is refused
    state<{}, never, { FETCH: { args: T; answer: Date } }>()({ answers: { FETCH: () => new Date() } }),
  <T>() =>
    // @ts-expect-error concrete Date in ask args beside generic T in ask answer is refused
    state<{}, never, { FETCH: { args: Date; answer: T; refuses: 'no' } }>()({
      answers: { FETCH: (_a, { refuse }) => refuse('no', 'nope') },
    }),
  <T>() =>
    // @ts-expect-error concrete Date in ask args beside generic T in ask progress is refused
    state<{}, never, { FETCH: { args: Date; answer: number; progress: T } }>()({
      answers: { FETCH: () => 1 },
    }),
  <F extends Record<string, object>>() =>
    // @ts-expect-error concrete Date in ask args beside generic F in ask refuses is refused
    state<{}, never, { FETCH: { args: Date; answer: number; refuses: F } }>()({
      answers: { FETCH: () => 1 },
    }),
  <T>() =>
    // @ts-expect-error concrete Date in ask B beside generic T in ask A is refused
    state<{}, never, { A: { args: T; answer: number }; B: { args: Date; answer: number } }>()({
      answers: { A: () => 1, B: () => 2 },
    }),
  <T>() =>
    // @ts-expect-error concrete Date in event arm beside generic T in sibling event arm is refused
    state<{}, { type: 'A'; x: T } | { type: 'B'; when: Date }>()({}),
]

// Known limit (C-8): unions or intersections of an unconstrained type parameter with a non-plain type compile today
// and are enforced at run time (conformance/data.ts). Kept without @ts-expect-error so a future TypeScript version
// or type-level improvement that refuses them is noticed immediately.
// holds: data.plain-values
export const unconstrainedGenericNonPlainKnownLimits = [
  <T>() => state<{ data: { cur: T | Date } }>()({ data: { cur: null as unknown as T | Date } }),
  <T>() => state<{ data: { cur: T | Map<string, number> | null } }>()({ data: { cur: null } }),
  <T>() => state<{ data: { xs: (T | Date)[] } }>()({ data: { xs: [] } }),
  <T>() => state<{ data: { x: T & { d: Date } } }>()({ data: { x: null as unknown as T & { d: Date } } }),
  <T>() => state<{}, never, { F: { args: T | Date; answer: number } }>()({ answers: { F: () => 1 } }),
]

// What is declared `unknown` or `any` is read as it was declared: neither is taken to be an object
declare const loose: Read<{ v: unknown; w: any; p: { x: number } }>
// holds: data.read-only-through
export const undeclared = [
  // @ts-expect-error a field declared unknown may hold null, so it is not taken to be an object
  () => Object.keys(loose.v),
  (): number => loose.w,
  (): string => loose.w.toFixed(2),
  // @ts-expect-error a plain field beside them stays read-only
  () => void (loose.p.x = 1),
]

// A plain object whose fields may all be left out is frozen as any other is, and a field typed `object`, which has no
// field to assign, is still taken where an object is
declare const optional: Read<{ p: { x?: number }; o: object }>
// holds: data.read-only-through
export const leftOut = [
  // @ts-expect-error a field that may be left out is not assigned either
  () => void (optional.p.x = 1),
  (): number | undefined => optional.p.x,
  (): object => optional.o,
]

// A class whose members are all public has the structural type of a table of them, so the compiler cannot tell an
// instance of it from a plain object; the kernel refuses it at run time
class Open {
  x = 0
}
type OpenShape = { data: { open: Open } }
export const publicOnly = [
  state<OpenShape, { type: 'SET' }>()({
    data: { open: new Open() },
    on: {
      // @ts-expect-error its fields are typed as frozen as a plain object's are
      SET: (_event, { data }) => void (data.open.x = 1),
    },
  }),
  state<OpenShape, { type: 'PASS' }>()({
    data: { open: new Open() },
    on: { PASS: (_event, { data }) => void ((open: Open) => open)(data.open) },
  }),
]

// What was read is told, asked with and followed with as it is, wherever a net names where it goes
type Reaching = {
  here: {
    notes: { events: { type: 'TAGS'; tags: string[] }; asks: { FIND: { args: { tags: string[] }; answer: number } } }
  }
  peers: {
    window: { events: { type: 'TAGS'; tags: string[] }; asks: { SHOW: { args: { tags: string[] }; answer: number } } }
  }
  views: { notes: { by: { args: { tags: string[] }; rows: number } } }
}
type MaybeReaching = {
  here: {}
  peers: {}
  views: { notes: { by: { args: { tags: string[] } | undefined; rows: number } } }
}
type Tagged = { data: { tags: string[] } }
const tagged: Tagged['data'] = { tags: [] }
const reaching = defineNet<Reaching>({ peers: { window: true } }).state<Tagged, { type: 'GO' }>()
declare const finder: Handle<Tagged, never, { FIND: { args: { tags: string[] }; answer: number } }>

// holds: data.read-only-through
export const reached = [
  reaching({
    data: tagged,
    on: {
      GO: (_event, { data, tell }) => {
        tell('notes', { type: 'TAGS', tags: data.tags })
        tell({ peer: 'window' }, { type: 'TAGS', tags: data.tags })
      },
    },
  }),
  reaching({
    data: tagged,
    loads: (load) => ({
      n: load({
        from: ['tags'],
        args: ({ tags }) => tags,
        work: (tags, { ask }) => ask('notes', 'FIND', { tags }),
        done: () => {},
      }),
      shown: load({
        from: ['tags'],
        args: ({ tags }) => tags,
        work: (tags, { ask }) => ask({ peer: 'window' }, 'SHOW', { tags }),
        done: () => {},
      }),
    }),
  }),
  reaching({
    data: tagged,
    follows: (follow) => ({
      by: follow({ feature: 'notes', view: 'by', from: ['tags'], args: ({ tags }) => ({ tags }), updated: () => {} }),
    }),
  }),
  defineNet<MaybeReaching>().state<Tagged>()({
    data: tagged,
    follows: (follow) => ({
      by: follow({ feature: 'notes', view: 'by', from: ['tags'], args: ({ tags }) => ({ tags }), updated: () => {} }),
    }),
  }),
  () => {
    const shownTags = sys.read(finder)?.data.tags ?? []
    return sys.ask(finder, 'FIND', { tags: shownTags })
  },
]

// What `initial` reads cannot be written, whether the shape says no state to start in or one of several
declare const flat: Handle<{ data: { items: string[] } }, never>
// holds: data.read-only-through
export const initialRead = [
  state<{ data: { n: number }; states: { a: {}; b: {} } }>()({
    data: { n: 0 },
    initial: (data) => {
      // @ts-expect-error data given to initial is not assigned
      data.n = 1
      return 'a'
    },
    states: { a: {}, b: {} },
  }),
  state<{ data: { n: number }; initial: 'a' | 'b'; states: { a: {}; b: {} } }>()({
    data: { n: 0 },
    initial: (data) => {
      // @ts-expect-error where it may start in one of several too
      data.n = 1
      return 'a'
    },
    states: { a: {}, b: {} },
  }),
  // @ts-expect-error and what a reader is shown of a state with no states inside it is frozen as any other
  () => sys.read(flat)?.data.items.push('x'),
]

// A move gives the state it enters what was read as it is: a list read from data is given to a state that takes it,
// from a handler, from an answer that moves, and from a two-phase answer's `done`
type Moved = { data: { items: string[] }; states: { open: {}; done: { given: { snapshot: string[] } } } }
type MoveAsks = { FINISH: { args: {}; answer: 'done' }; LATER: { args: {}; answer: 'done' } }
// holds: data.read-only-through
export const movedWith = [
  state<Moved, { type: 'CLOSE' }, MoveAsks>()({
    data: { items: [] },
    initial: 'open',
    states: {
      open: {
        on: { CLOSE: (_event, { data }) => ({ at: 'done', data: { snapshot: data.items } }) },
        answers: (answer) => ({
          FINISH: (_args, { data }) => answered('done' as const, { at: 'done', data: { snapshot: data.items } }),
          LATER: answer({
            work: async () => 1,
            done: (_outcome, { data }) => answered('done' as const, { at: 'done', data: { snapshot: data.items } }),
          }),
        }),
      },
      done: { data: { snapshot: given } },
    },
  }),
  state<Moved, { type: 'CLOSE' }>()({
    data: { items: [] },
    initial: 'open',
    states: {
      open: {
        // @ts-expect-error and what it gives is still what the state entered takes
        on: { CLOSE: (_event, { data }) => ({ at: 'done', data: { snapshot: data.items.length } }) },
      },
      done: { data: { snapshot: given } },
    },
  }),
]
