import { prepared, state } from '../package/index.ts'

// These helpers read the given value but their public signatures require mutable arrays.
declare function many(ids: number[]): number
declare function count(ids: string[]): number
declare function save(input: { ids: string[] }): number
declare function saveRow(row: Row): number
declare function lookup(id: string): number

// Keep the callbacks inline. Each work overload must infer its input from prepare alone.
type Cases<Args> = Record<'SYNC' | 'ASYNC' | 'DONE', { args: Args; answer: number }>
type Row = { ids: string[]; trim: boolean }
type Optional = { ids?: string[] }

export const trimmed = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids, trim }) => (trim ? ids.map((i) => i.trim()) : ids), work: (ids) => count(ids) }),
    ASYNC: answer({
      prepare: ({ ids, trim }) => (trim ? ids.map((i) => i.trim()) : ids),
      work: async (ids) => count(ids),
    }),
    DONE: answer({
      prepare: ({ ids, trim }) => (trim ? ids.map((i) => i.trim()) : ids),
      work: (ids) => count(ids),
      done: () => 1,
    }),
  }),
})

export const nonempty = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids }) => (ids.length ? ids : ['all']), work: (ids) => count(ids) }),
    ASYNC: answer({ prepare: ({ ids }) => (ids.length ? ids : ['all']), work: async (ids) => count(ids) }),
    DONE: answer({ prepare: ({ ids }) => (ids.length ? ids : ['all']), work: (ids) => count(ids), done: () => 1 }),
  }),
})

export const fallback = state<{}, never, Cases<Optional>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids }) => ids ?? ['a'], work: (ids) => count(ids) }),
    ASYNC: answer({ prepare: ({ ids }) => ids ?? ['a'], work: async (ids) => count(ids) }),
    DONE: answer({ prepare: ({ ids }) => ids ?? ['a'], work: (ids) => count(ids), done: () => 1 }),
  }),
})

export const defaults = state<{}, never, Cases<Optional>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids = ['a'] }) => ids, work: (ids) => count(ids) }),
    ASYNC: answer({ prepare: ({ ids = ['a'] }) => ids, work: async (ids) => count(ids) }),
    DONE: answer({ prepare: ({ ids = ['a'] }) => ids, work: (ids) => count(ids), done: () => 1 }),
  }),
})

export const branches = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({
      prepare: ({ ids, trim }) => {
        if (trim) return ids.map((i) => i.trim())
        return ids
      },
      work: (ids) => count(ids),
    }),
    ASYNC: answer({
      prepare: ({ ids, trim }) => {
        if (trim) return ids.map((i) => i.trim())
        return ids
      },
      work: async (ids) => count(ids),
    }),
    DONE: answer({
      prepare: ({ ids, trim }) => {
        if (trim) return ids.map((i) => i.trim())
        return ids
      },
      work: (ids) => count(ids),
      done: () => 1,
    }),
  }),
})

// Selecting a single field should not expand a recursive sibling.
type Json = string | number | boolean | null | Json[] | { [k: string]: Json }
export const recursive = state<{}, never, Cases<{ id: string; j: Json }>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ id }) => id, work: (id) => lookup(id) }),
    ASYNC: answer({ prepare: ({ id }) => id, work: async (id) => lookup(id) }),
    DONE: answer({ prepare: ({ id }) => id, work: (id) => lookup(id), done: () => 1 }),
  }),
})

// Reading the recursive field in done must work whether prepare selects an id or passes everything through.
type WithJson = { args: { id: string; j: Json }; answer: number }
export const readJson = state<{}, never, { SELECT: WithJson; PASS: WithJson }>()({
  answers: (answer) => ({
    SELECT: answer({
      prepare: ({ id }) => id,
      work: (id) => lookup(id),
      done: (_, { args }) => (typeof args.j === 'string' ? args.j.length : 0),
    }),
    PASS: answer({
      prepare: (row) => row,
      work: (row) => lookup(row.id),
      done: (_, { input }) => (typeof input.j === 'string' ? input.j.length : 0),
    }),
  }),
})

export const tuple = state<{}, never, Cases<[number[], string]>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ([ids]) => ids, work: (ids) => many(ids) }),
    ASYNC: answer({ prepare: ([ids]) => ids, work: async (ids) => many(ids) }),
    DONE: answer({ prepare: ([ids]) => ids, work: (ids) => many(ids), done: () => 1 }),
  }),
})

export const matrix = state<{}, never, Cases<number[][]>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: (rows) => rows[0]!, work: (ids) => many(ids) }),
    ASYNC: answer({ prepare: (rows) => rows[0]!, work: async (ids) => many(ids) }),
    DONE: answer({ prepare: (rows) => rows[0]!, work: (ids) => many(ids), done: () => 1 }),
  }),
})

export const selected = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids }) => ({ ids }), work: (row) => save(row) }),
    ASYNC: answer({ prepare: ({ ids }) => ({ ids }), work: async (row) => save(row) }),
    DONE: answer({ prepare: ({ ids }) => ({ ids }), work: (row) => save(row), done: () => 1 }),
  }),
})

export const identity = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: (row) => row, work: (row) => saveRow(row) }),
    ASYNC: answer({ prepare: (row) => row, work: async (row) => saveRow(row) }),
    DONE: answer({ prepare: (row) => row, work: (row) => saveRow(row), done: () => 1 }),
  }),
})

export const spread = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: (row) => ({ ...row, trim: false }), work: (row) => saveRow(row) }),
    ASYNC: answer({ prepare: (row) => ({ ...row, trim: false }), work: async (row) => saveRow(row) }),
    DONE: answer({ prepare: (row) => ({ ...row, trim: false }), work: (row) => saveRow(row), done: () => 1 }),
  }),
})

export const wrapped = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids }) => prepared(ids), work: (ids) => count(ids) }),
    ASYNC: answer({ prepare: ({ ids }) => prepared(ids), work: async (ids) => count(ids) }),
    DONE: answer({ prepare: ({ ids }) => prepared(ids), work: (ids) => count(ids), done: () => 1 }),
  }),
})

export const wrappedConditional = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids, trim }) => prepared(trim ? ids : ids.slice(1)), work: (ids) => count(ids) }),
    ASYNC: answer({ prepare: ({ ids, trim }) => prepared(trim ? ids : ids.slice(1)), work: async (ids) => count(ids) }),
    DONE: answer({
      prepare: ({ ids, trim }) => prepared(trim ? ids : ids.slice(1)),
      work: (ids) => count(ids),
      done: () => 1,
    }),
  }),
})

export const conditionalRecord = state<{}, never, Cases<Row>>()({
  answers: (answer) => ({
    SYNC: answer({ prepare: ({ ids, trim }) => (trim ? { ids } : { ids: ['a'] }), work: (row) => save(row) }),
    ASYNC: answer({ prepare: ({ ids, trim }) => (trim ? { ids } : { ids: ['a'] }), work: async (row) => save(row) }),
    DONE: answer({
      prepare: ({ ids, trim }) => (trim ? { ids } : { ids: ['a'] }),
      work: (row) => save(row),
      done: () => 1,
    }),
  }),
})

type List = { args: string[]; answer: number }
export const lists = state<
  {},
  never,
  { DIRECT: List; WRAPPED: List; MAYBE: { args: string[] | null; answer: number } }
>()({
  answers: (answer) => ({
    DIRECT: answer({ prepare: (ids) => ids, work: (ids) => count(ids) }),
    WRAPPED: answer({ prepare: (ids) => ({ ids }), work: (row) => save(row) }),
    MAYBE: answer({ prepare: (ids) => ids ?? ['a'], work: (ids) => count(ids) }),
  }),
})

// A recursively nested pair must be readable without expanding it eagerly in done.
type Pair = string | [Pair, Pair]
export const readPair = state<{}, never, { SAVE: { args: { id: string; pair: Pair }; answer: number } }>()({
  answers: (answer) => ({
    SAVE: answer({
      prepare: ({ id }) => id,
      work: async (id) => lookup(id),
      done: (_, { args }) => (typeof args.pair === 'string' ? args.pair.length : 0),
    }),
  }),
})
