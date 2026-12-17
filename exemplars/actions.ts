// apack's actions surface (`packages/default-setup/src/features/actions/fe/state.ts:275-355` at 1b6afd4107):
// `list` follows the filtered actions list view while active; `detail` follows the open action by id, filling the
// edit form once per opening so live updates from another window refresh the header without clobbering unsaved form
// input, and returning to `list` if another window deletes the action.
import type { Kernel } from '../contract/index.ts'
import { defineNet } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

interface ActionRecord {
  readonly id: string
  readonly label: string
  readonly category: string
}

interface ActionListResult {
  readonly actions: readonly ActionRecord[]
  readonly totalCount: number
}

type Net = {
  here: {}
  peers: {}
  views: {
    actions: {
      list: { args: { limit: number; categories: readonly string[] }; rows: ActionListResult }
      byId: { args: { id: string }; rows: ActionRecord | null }
    }
  }
}

type Shape = {
  data: {
    listLimit: number
    selectedCategories: readonly string[]
    listActions: readonly ActionRecord[]
    listTotalCount: number
    selectedActionId: string | null
    selectedLabel: string
    formFor: string | null
    formLabel: string
  }
  initial: 'list'
  states: {
    list: {}
    detail: {}
  }
}

type Events =
  | { type: 'FILTER'; categories: readonly string[] }
  | { type: 'OPEN'; id: string }
  | { type: 'EDIT_LABEL'; label: string }
  | { type: 'BACK' }

const CLEAR_SELECTED = {
  selectedActionId: null,
  selectedLabel: '',
  formFor: null,
  formLabel: '',
} as const

const net = defineNet<Net>({ peers: {} })

export const actionsSurface = net.state<Shape, Events>()({
  initial: 'list',
  data: {
    listLimit: 20,
    selectedCategories: [],
    listActions: [],
    listTotalCount: 0,
    ...CLEAR_SELECTED,
  },
  on: {
    FILTER: ({ categories }) => ({ data: { selectedCategories: [...categories] } }),
    OPEN: ({ id }) => ({ at: 'detail', data: { selectedActionId: id } }),
    BACK: () => ({ at: 'list', data: CLEAR_SELECTED }),
  },
  states: {
    list: {
      follows: (follow) => ({
        list: follow({
          feature: 'actions',
          view: 'list',
          from: ['listLimit', 'selectedCategories'],
          args: ({ listLimit, selectedCategories }) => ({ limit: listLimit, categories: [...selectedCategories] }),
          updated: (result) => ({
            data: { listActions: result.actions, listTotalCount: result.totalCount },
          }),
        }),
      }),
    },
    detail: {
      follows: (follow) => ({
        open: follow({
          feature: 'actions',
          view: 'byId',
          from: ['selectedActionId'],
          args: ({ selectedActionId }) => (selectedActionId !== null ? { id: selectedActionId } : null),
          updated: (action, { data }) => {
            if (action === null) return { at: 'list', data: CLEAR_SELECTED }
            if (data.formFor === data.selectedActionId) {
              return { data: { selectedLabel: action.label } }
            }
            return {
              data: {
                selectedLabel: action.label,
                formFor: data.selectedActionId,
                formLabel: action.label,
              },
            }
          },
        }),
      }),
      on: {
        EDIT_LABEL: ({ label }) => ({ data: { formLabel: label } }),
      },
    },
  },
})

export const run = async (kernel: Kernel): Promise<void> => {
  interface Sub {
    readonly feature: string
    readonly view: string
    readonly args: unknown
    readonly push: (rows: unknown) => void
    active: boolean
  }
  const subs: Sub[] = []
  const h = host(kernel, undefined, {}, (feature, view, args, push) => {
    const sub: Sub = { feature, view, args, push, active: true }
    subs.push(sub)
    return () => {
      sub.active = false
    }
  })

  h.start('actions', actionsSurface)
  equal(subs.length, 1, 'entering list follows actions/list')
  equal(
    [subs[0]!.feature, subs[0]!.view, subs[0]!.args],
    ['actions', 'list', { limit: 20, categories: [] }],
    'with its initial filter arguments',
  )

  const a1: ActionRecord = { id: 'a1', label: 'Summarize', category: 'ai' }
  subs[0]!.push({ actions: [a1], totalCount: 1 })
  equal(h.read('actions')?.data['listTotalCount'], 1, 'list rows update state data')

  // Changing a `from` field unfollows the old query and follows the new one
  h.send('actions', { type: 'FILTER', categories: ['ai'] })
  equal(subs[0]!.active, false, 'changing selectedCategories unfollows the old list query')
  equal(subs.length, 2, 'and opens a new follow')
  equal(subs[1]!.args, { limit: 20, categories: ['ai'] }, 'with the updated categories')

  // Moving to detail unfollows list and follows byId
  h.send('actions', { type: 'OPEN', id: 'a1' })
  equal(subs[1]!.active, false, 'leaving list unfollows actions/list')
  equal([subs[2]!.view, subs[2]!.args], ['byId', { id: 'a1' }], 'entering detail follows actions/byId')

  subs[2]!.push(a1)
  equal(
    [h.read('actions')?.data['selectedLabel'], h.read('actions')?.data['formLabel']],
    ['Summarize', 'Summarize'],
    'first byId snapshot seeds the form once',
  )

  // User edits form, then another window updates the label: form edit is preserved
  h.send('actions', { type: 'EDIT_LABEL', label: 'My draft' })
  subs[2]!.push({ ...a1, label: 'Renamed remotely' })
  equal(
    [h.read('actions')?.data['selectedLabel'], h.read('actions')?.data['formLabel']],
    ['Renamed remotely', 'My draft'],
    'later byId updates refresh the header without clobbering unsaved form edits',
  )

  // Another window deletes the open action: returns to list, unfollows byId, re-follows list
  subs[2]!.push(null)
  equal(h.read('actions')?.at, 'list', 'null byId update returns to list')
  equal(subs[2]!.active, false, 'unfollowing byId')
  ok(subs[3]?.active === true && subs[3]?.view === 'list', 'and following list again')
  equal(h.defects(), [], 'no defects')
  ok(h.idle(), 'system is idle')
}
