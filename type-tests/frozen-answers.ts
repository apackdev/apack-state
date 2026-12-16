import { defineNet, prepared, state } from '../package/index.ts'

type Questions = {
  IMMEDIATE: { args: { ids: number[] }; answer: number }
  DIRECT: { args: { ids: number[] }; answer: number }
  PREPARED: { args: { id: number }; answer: number }
  WORK: { args: { ids: number[] }; answer: number }
  PREPARED_WORK: { args: { id: number }; answer: number }
}

export const frozenAnswers = state<{}, never, Questions>()({
  answers: (answer) => ({
    IMMEDIATE: ({ ids }) => {
      // @ts-expect-error An immediate answer receives frozen arguments too.
      ids.sort()
      return ids.length
    },
    DIRECT: answer({
      work: ({ ids }) => {
        // @ts-expect-error Direct work receives the frozen arguments.
        ids.sort()
        return [...ids].sort().length
      },
      done: (_, { args, input }) => {
        // @ts-expect-error The same frozen arguments are also in scope as args.
        args.ids.sort()
        // @ts-expect-error The kernel froze the arguments before handing them to work.
        input.ids.sort()
        return input.ids.length
      },
    }),
    PREPARED: answer({
      prepare: (args) => {
        // @ts-expect-error The original arguments are already frozen in prepare.
        args.id++
        return { ids: [args.id] }
      },
      work: ({ ids }) => {
        // @ts-expect-error Work receives a frozen prepared input.
        ids.sort()
        return ids.length
      },
      done: (_, { args, input }) => {
        // @ts-expect-error The original arguments remain frozen after prepare.
        args.id++
        // @ts-expect-error A prepared input is frozen too.
        input.ids.sort()
        return input.ids.length
      },
    }),
    WORK: answer({
      work: ({ ids }) => {
        // @ts-expect-error Direct arguments are frozen even without done.
        ids.sort()
        return ids.length
      },
    }),
    PREPARED_WORK: answer({
      prepare: ({ id }) => ({ ids: [id] }),
      work: ({ ids }) => {
        // @ts-expect-error A prepared input is frozen even without done.
        ids.sort()
        return ids.length
      },
    }),
  }),
})

// A work result is frozen before done sees it, even when work inferred a tuple from a literal.
export const frozenResults = state<{}, never, { DIRECT: { answer: number[] }; PREPARED: { answer: number[] } }>()({
  answers: (answer) => ({
    DIRECT: answer({
      work: async () => [1, 2],
      done: (outcome) => {
        if (!outcome.ok) return []
        // @ts-expect-error A literal tuple cannot be mutated in done.
        outcome.value.push(2)
        return outcome.value
      },
    }),
    PREPARED: answer({
      prepare: () => 1,
      work: (id) => [id],
      done: (outcome) => {
        if (!outcome.ok) return []
        // @ts-expect-error The result of prepared work is frozen too.
        outcome.value.push(2)
        return outcome.value
      },
    }),
  }),
})

// Specifying just the key leaves the prepared input and the work result to their defaults.
type Count = { args: { ids: number[] }; answer: number }
export const keyedAnswers = state<{}, never, { HELP: Count; WRAPPED: Count; DIRECT: Count }>()({
  answers: (answer) => ({
    HELP: answer<'HELP'>({
      prepare: (args) => args,
      work: ({ ids }) => ids.length,
      done: (_, { input }) => input.ids.length,
    }),
    WRAPPED: answer<'WRAPPED'>({
      prepare: (args) => prepared(args),
      work: async ({ ids }) => ids.length,
    }),
    DIRECT: answer<'DIRECT'>({ work: ({ ids }) => ids.length }),
  }),
})

const removed = { data: { n: 0 }, effect: () => () => {} }
// @ts-expect-error A removed effect belongs in holds, including on a definition written separately.
state<{ data: { n: number } }>()(removed)

const net = defineNet<{ here: { app: { events: never } }; views: {} }>()
// @ts-expect-error A nested state in a net also refuses effect.
net.define('app')<{ states: { child: { data: { n: number } } } }>()({ initial: 'child', states: { child: removed } })
