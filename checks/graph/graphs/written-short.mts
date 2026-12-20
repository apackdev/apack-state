// Who a state tells, named by a call with nothing passed, and a read whose fields it is from written short.
import { defineNet } from '../../../package/index.ts'

type Net = {
  here: { library: { events: { type: 'SHELVED' }; asks: { LOOKUP: { args: { query: string }; answer: string } } } }
  peers: {}
  views: {}
}
const state = defineNet<Net>().state
const where = (): 'library' => 'library'
const from = ['query'] as const
export const reader = state<{ data: { query: string; found: string } }, { type: 'SHELVE' }>()({
  data: { query: '', found: '' },
  on: {
    SHELVE: (_, { tell }) => {
      tell(where(), { type: 'SHELVED' })
    },
  },
  loads: (load) => ({
    lookup: load({
      from: [...from],
      args: ({ query }) => query !== '' && { query },
      work: async (input: { query: string }, { ask }) => ask('library', 'LOOKUP', input),
      done: (outcome) => (outcome.ok && outcome.value.ok ? { data: { found: outcome.value.value } } : undefined),
    }),
  }),
})
