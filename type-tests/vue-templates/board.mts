// The states the component files in this folder read, and the `useState` typed for them. In the app a pack's
// generated facade would give both.
import { given, state, type Each } from '../../package/index.ts'
import { vueBinding } from '../../package/vue.ts'

type Card = { given: { id: string; label: string }; data: { bumps: number } }
export const card = state<Card, { type: 'BUMP' }>()({
  data: { id: given, label: given, bumps: 0 },
  on: { BUMP: (_event, { data }) => ({ data: { bumps: data.bumps + 1 } }) },
})

type Board = {
  data: { title: string; items: Readonly<Record<string, string>> }
  starts: { card: Each<typeof card> }
  states: { list: {}; open: { given: { openId: string } } }
}
export type BoardEvent =
  | { type: 'ADD'; id: string; label: string }
  | { type: 'RETITLE'; title: string }
  | { type: 'OPEN'; id: string }
  | { type: 'CLOSE' }
export const board = state<Board, BoardEvent>()({
  data: { title: 'Board', items: {} },
  initial: 'list',
  starts: (start) => ({
    card: start({ each: 'items', args: (key, data) => ({ id: key, label: data.items[key] ?? '' }), state: card }),
  }),
  on: {
    ADD: ({ id, label }, { data }) => ({ data: { items: { ...data.items, [id]: label } } }),
    RETITLE: ({ title }) => ({ data: { title } }),
    OPEN: ({ id }) => ({ at: 'open', data: { openId: id } }),
    CLOSE: () => ({ at: 'list' }),
  },
  states: { list: {}, open: { data: { openId: given } } },
})

export const { provide, useState } = vueBinding<{ board: typeof board }>()
