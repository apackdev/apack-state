import { defineNet, state } from '../package/index.ts'

type Questions = {
  DIRECT: { args: { ids: number[] }; answer: number }
  PREPARED: { args: { id: number }; answer: number }
}

export const frozenAnswers = state<{}, never, Questions>()({
  answers: (answer) => ({
    DIRECT: answer({
      work: ({ ids }) => ids.length,
      done: (_, { input }) => {
        // @ts-expect-error The kernel froze the arguments before handing them to work.
        input.ids.sort()
        return input.ids.length
      },
    }),
    PREPARED: answer({
      prepare: ({ id }) => ({ ids: [id] }),
      work: ({ ids }) => ids.length,
      done: (_, { input }) => {
        // @ts-expect-error A prepared input is frozen too.
        input.ids.sort()
        return input.ids.length
      },
    }),
  }),
})

const removed = { data: { n: 0 }, effect: () => () => {} }
// @ts-expect-error A removed effect belongs in holds, including on a definition written separately.
state<{ data: { n: number } }>()(removed)

const net = defineNet<{ here: { app: { events: never } }; views: {} }>()
// @ts-expect-error A nested state in a net also refuses effect.
net.define('app')<{ states: { child: { data: { n: number } } } }>()({ initial: 'child', states: { child: removed } })
