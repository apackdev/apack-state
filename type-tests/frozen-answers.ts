import { answered, defineNet, prepared, state } from '../package/index.ts'

// An external API can require the declared type even when it only reads the input.
declare function count(value: { ids: number[] }): number

type Questions = {
  IMMEDIATE: { args: { ids: readonly number[] }; answer: number }
  DIRECT: { args: { ids: number[] }; answer: number }
  PREPARED: { args: { readonly id: number }; answer: number }
  WORK: { args: { ids: number[] }; answer: number }
  PREPARED_WORK: { args: { id: number }; answer: number }
}

export const frozenAnswers = state<{}, never, Questions>()({
  answers: (answer) => ({
    IMMEDIATE: ({ ids }) => {
      // @ts-expect-error The ask declares a readonly list.
      ids.sort()
      return ids.length
    },
    DIRECT: answer({
      work: (input) => count(input),
      done: (_, { args, input }) => count(args) + count(input),
    }),
    PREPARED: answer({
      prepare: (args) => ({ ids: [args.id] }),
      work: (input) => count(input),
      done: (_, { args, input }) => {
        // @ts-expect-error The original argument field is declared readonly.
        args.id++
        return count(input)
      },
    }),
    WORK: answer({
      work: (input) => count(input),
    }),
    PREPARED_WORK: answer({
      prepare: ({ id }) => ({ ids: [id] }),
      work: (input) => count(input),
    }),
  }),
})

// A readonly result declared by work stays readonly in done, including across an await.
type ReadonlyAnswer = { answer: readonly number[] }
export const frozenResults = state<{}, never, { DIRECT: ReadonlyAnswer; PREPARED: ReadonlyAnswer }>()({
  answers: (answer) => ({
    DIRECT: answer({
      work: async (): Promise<readonly number[]> => [1, 2],
      done: (outcome) => {
        if (!outcome.ok) return []
        // @ts-expect-error Work declares a readonly result.
        outcome.value.push(2)
        return outcome.value
      },
    }),
    PREPARED: answer({
      prepare: () => 1,
      work: (id): readonly number[] => [id],
      done: (outcome) => {
        if (!outcome.ok) return []
        // @ts-expect-error Prepared work also declares a readonly result.
        outcome.value.push(2)
        return outcome.value
      },
    }),
  }),
})

// Specifying just the key leaves the prepared input and the work result to their defaults.
type Count = { args: { ids: number[] }; answer: number }
export const keyedAnswers = state<{}, never, { HELP: Count; WRAPPED: Count; DIRECT: Count; PASS: Count }>()({
  answers: (answer) => ({
    HELP: answer<'HELP'>({
      prepare: (args) => args,
      work: (input) => count(input),
      done: (_, { input }) => input.ids.length,
    }),
    WRAPPED: answer<'WRAPPED'>({
      prepare: (args) => prepared(args),
      work: async (input) => count(input),
    }),
    DIRECT: answer<'DIRECT'>({ work: (input) => count(input) }),
    PASS: answer({ prepare: (args) => args, work: (input) => count(input), done: () => 1 }),
  }),
})

const removed = { data: { n: 0 }, effect: () => () => {} }
// @ts-expect-error A removed effect belongs in holds, including on a definition written separately.
state<{ data: { n: number } }>()(removed)

const net = defineNet<{ here: { app: { events: never } }; views: {} }>()
// @ts-expect-error A nested state in a net also refuses effect.
net.define('app')<{ states: { child: { data: { n: number } } } }>()({ initial: 'child', states: { child: removed } })

type Row = { id: string; tags: string[] }
declare function saveRow(row: Row): number
export const saving = state<{}, never, { SAVE: { args: Row; answer: number } }>()({
  answers: (answer) => ({ SAVE: answer({ work: (row) => saveRow(row) }) }),
})

export const savingCopy = state<{}, never, { SAVE: { args: Row; answer: number } }>()({
  answers: (answer) => ({
    SAVE: answer<'SAVE'>({
      prepare: (args) => ({ ...args, tags: [...args.tags] }),
      work: (row) => saveRow(row),
      done: (_, { input }) => saveRow(input),
    }),
  }),
})

export function genericSaving<T>(save: (value: T) => number) {
  return state<{}, never, { SAVE: { args: T; answer: number } }>()({
    answers: (answer) => ({ SAVE: answer({ work: (value) => save(value) }) }),
  })
}

declare function many(ids: number[]): number
type Save = { args: Row; answer: number }
type Lists = { ids: number[]; fixed: readonly number[] }
type Both = { args: Lists; answer: number }
export const preparedRows = state<{}, never, { COPY: Save; EDIT: Save }>()({
  answers: (answer) => ({
    COPY: answer({ prepare: (row) => ({ ...row }), work: (row) => saveRow(row) }),
    EDIT: answer({
      prepare: (row) => ({ ...row, id: row.id.trim() }),
      work: (row) => saveRow(row),
      done: (_, { input }) => saveRow(input),
    }),
  }),
})

export const preparedLists = state<{}, never, { LIST: Both; PICK: Both; FIXED: Both; AS_LIST: Both; AS_ROW: Both }>()({
  answers: (answer) => ({
    LIST: answer({ prepare: ({ ids }) => ids, work: (ids) => many(ids) }),
    PICK: answer({ prepare: ({ ids }) => ({ ids }), work: ({ ids }) => many(ids) }),
    FIXED: answer({
      prepare: (args) => args.fixed,
      // @ts-expect-error The original declaration is readonly.
      work: (ids) => many(ids),
    }),
    AS_LIST: answer({
      prepare: (args): readonly number[] => args.ids,
      // @ts-expect-error An explicit readonly return type wins.
      work: (ids) => many(ids),
    }),
    AS_ROW: answer({
      prepare: (args): { readonly ids: readonly number[]; readonly fixed: readonly number[] } => args,
      // @ts-expect-error Even a whole record shaped like the frozen arguments can declare a readonly list.
      work: (args) => many(args.ids),
    }),
  }),
})

export const optionalLists = state<{}, never, { MAYBE: { args: { ids?: number[] }; answer: number } }>()({
  answers: (answer) => ({
    MAYBE: answer({ prepare: ({ ids }) => ids ?? [], work: (ids) => many(ids) }),
  }),
})

// A keyed answer defaults to the declared argument type. Inference must not turn an explicitly
// readonly return into a mutable list to satisfy that default.
type ReadonlyRow = { readonly ids: readonly number[] }
export const explicitReadonly = state<{}, never, { SAVE: Count }>()({
  answers: (answer) => {
    answer<'SAVE'>({
      // @ts-expect-error A readonly result cannot satisfy the default { ids: number[] } input.
      prepare: (args): ReadonlyRow => args,
      work: (input) => count(input),
    })
    return {
      SAVE: answer<'SAVE', ReadonlyRow>({
        prepare: (args): ReadonlyRow => args,
        work: (input) => count({ ids: [...input.ids] }),
        done: (_, { input }) => {
          // @ts-expect-error The declared prepared input stays readonly.
          input.ids.sort()
          return input.ids.length
        },
      }),
    }
  },
})

export const declaredReadonly = state<{}, never, { SAVE: { args: ReadonlyRow; answer: number } }>()({
  answers: (answer) => ({
    SAVE: answer<'SAVE'>({
      prepare: (args) => args,
      // @ts-expect-error A readonly list declared by the ask stays readonly in work.
      work: (input) => count(input),
    }),
  }),
})

// A refusal or a call can forward the frozen fields that an answer has just read.
type Tags = { tags: string[] }
type CheckTags = { args: Tags; answer: number; refuses: { bad: Tags } }
export const forwardingTags = state<
  { calls: { save: { single: Tags } } },
  never,
  Record<'NOW' | 'DONE' | 'PREPARED', CheckTags>
>()({
  calls: ({ single }) => ({ save: single({ work: ({ tags }) => tags.length }) }),
  answers: (answer) => ({
    NOW: (args, { call, refuse }) => {
      call('save', { tags: args.tags })
      // @ts-expect-error A call still checks the input's element type.
      call('save', { tags: [1] })
      // @ts-expect-error A refusal still requires the declared fields.
      refuse('bad', 'no', {})
      return refuse('bad', 'no', { tags: args.tags })
    },
    DONE: answer({
      work: () => 0,
      done: (_, { args, call, refuse }) => {
        call('save', { tags: args.tags })
        return refuse('bad', 'no', { tags: args.tags })
      },
    }),
    PREPARED: answer({
      prepare: ({ tags }) => ({ tags }),
      work: ({ tags }) => tags.length,
      done: (_, { input, call, refuse }) => {
        call('save', input)
        return refuse('bad', 'no', input)
      },
    }),
  }),
})

// A handler can pass the original argument to an outside helper or wrap it in an answer, event or change.
declare function exportRows(ids: string[]): number
export const exportState = state<{}, never, { EXPORT: { args: { ids: string[] }; answer: number } }>()({
  answers: { EXPORT: ({ ids }) => exportRows(ids) },
})

type Wrapped = { row: Tags }
type SetRow = { type: 'SET'; row: Tags }
type StoreRow = { args: Tags; answer: number; refuses: { rejected: Wrapped } }
export const wrapRow = state<
  { calls: { save: { single: Wrapped } }; reports: SetRow },
  SetRow,
  { SAVE: { args: Tags; answer: Wrapped }; CHECK: StoreRow }
>()({
  calls: ({ single }) => ({ save: single({ work: ({ row }) => row.tags.length }) }),
  answers: {
    SAVE: (row) => ({ row }),
    CHECK: (row, { call, refuse, raise, report }) => {
      raise({ type: 'SET', row })
      report({ type: 'SET', row })
      call('save', { row })
      return refuse('rejected', 'bad', { row })
    },
  },
})

export const appendRow = state<{ data: { rows: Tags[] } }, never, { SAVE: StoreRow; LATER: StoreRow }>()({
  data: { rows: [] },
  answers: (answer) => ({
    SAVE: (row, { data }) => answered(1, { data: { rows: [...data.rows, row] } }),
    LATER: answer({
      work: (row) => row,
      done: (outcome, { data }) => (outcome.ok ? answered(1, { data: { rows: [...data.rows, outcome.value] } }) : 0),
    }),
  }),
})

export function answerRows<T extends { id: string }>() {
  return state<{}, never, { GET: { args: { v: T[] }; answer: T[] } }>()({
    answers: (answer) => ({ GET: answer({ work: () => 0, done: (_, { args }) => args.v }) }),
  })
}

export function wrapGenericRow<T extends { id: string }>() {
  return state<{}, never, { GET: { args: T; answer: { row: T } } }>()({
    answers: { GET: (row) => ({ row }) },
  })
}

// The handler reads state through Read. When the destination requires a mutable list, copy it.
export const tagsFromState = state<{ data: Tags; calls: { save: { single: Tags } } }, never, { SAVE: CheckTags }>()({
  data: { tags: [] },
  calls: ({ single }) => ({ save: single({ work: ({ tags }) => tags.length }) }),
  answers: {
    SAVE: (_, { data, call, refuse }) => {
      // @ts-expect-error State supplies a readonly list.
      call('save', { tags: data.tags })
      // @ts-expect-error The refusal also declares a mutable list.
      refuse('bad', 'no', { tags: data.tags })
      const tags = [...data.tags]
      call('save', { tags })
      return refuse('bad', 'no', { tags })
    },
  },
})

// Forwarding the whole argument into a refusal must not expand recursive fields.
type Json = string | number | boolean | null | Json[] | { [key: string]: Json }
type SaveJson = { args: { v: Json }; answer: number; refuses: { bad: { v: Json } } }
export const rejectJson = state<{}, never, { SAVE: SaveJson }>()({
  answers: { SAVE: (args, { refuse }) => refuse('bad', 'invalid', args) },
})
