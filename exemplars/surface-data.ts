// apack's surfaces load what they show from the system that holds it: every one of the 23 loads apack writes asks
// another state, `load('brain', 'REQUEST_SURFACE_DATA', { from, args, done })`, and asks again when the surface it is
// for changes. Its `done` is handed how the ask ended.
//
// Here the load says what it asks and of whom, and the door makes the work that asks: no load writes `ask` by hand,
// and `done` is handed the ask's answer or its refusal, not work that ended with an ask that ended. What the answer
// reports while it is worked out reaches `progress`. The surface tells the brain it opened by its name, as it would
// tell a state of the window it runs in.
import type { Kernel } from '../contract/index.ts'
import { defineNet } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Rows = readonly { readonly id: string; readonly title: string }[]
type Brain = {
  events: { type: 'SURFACE_OPENED'; surfaceId: string }
  asks: {
    REQUEST_SURFACE_DATA: {
      args: { surfaceId: string }
      answer: { rows: Rows }
      refuses: { 'unknown-surface': { surfaceId: string } }
      progress: { read: number }
    }
  }
}
type Surface = { events: { type: 'SHOW'; surfaceId: string } }
type Net = { here: { brain: Brain; notes: Surface }; peers: Record<never, never>; views: Record<never, never> }
const net = defineNet<Net>()

type BrainShape = { data: { opened: readonly string[] } }
export const brain = (rows: (surfaceId: string) => Promise<Rows | undefined>) =>
  net.define('brain')<BrainShape>()({
    data: { opened: [] },
    on: {
      SURFACE_OPENED: ({ surfaceId }) => ({
        data: (draft) => void draft.opened.push(surfaceId),
      }),
    },
    answers: (answer) => ({
      REQUEST_SURFACE_DATA: answer({
        prepare: (args, { refuse }) => {
          if (args.surfaceId === '') throw refuse('unknown-surface', 'which surface is not said', args)
          return args.surfaceId
        },
        work: async (surfaceId, { progress }) => {
          const found = await rows(surfaceId)
          progress({ read: found?.length ?? 0 })
          return found ?? []
        },
        done: (outcome) => (outcome.ok ? { rows: outcome.value } : { rows: [] }),
      }),
    }),
  })

type NotesShape = {
  data: { surfaceId: string; rows: Rows; read: number; refused: string | null }
}
export const notes = net.define('notes')<NotesShape>()({
  data: { surfaceId: 'notes', rows: [], read: 0, refused: null },
  entered: ({ tell, data }) => void tell('brain', { type: 'SURFACE_OPENED', surfaceId: data.surfaceId }),
  on: { SHOW: ({ surfaceId }) => ({ data: { surfaceId } }) },
  loads: (load) => ({
    surface: load('brain', 'REQUEST_SURFACE_DATA', {
      from: ['surfaceId'],
      args: (data) => ({ surfaceId: data.surfaceId }),
      progress: (update) => ({ data: { read: update.read } }),
      done: (ended) =>
        ended.ok
          ? { data: { rows: ended.value.rows, refused: null } }
          : { data: { rows: [], refused: ended.failure.kind } },
    }),
  }),
})

export const run = async (kernel: Kernel): Promise<void> => {
  ok(Object.isFrozen(net), 'defineNet returns a frozen net')
  ok(Object.isFrozen(net.peers), 'defineNet returns a frozen peer list')
  const stored = new Map<string, Rows>([
    ['notes', [{ id: 'n1', title: 'first' }]],
    [
      'logs',
      [
        { id: 'l1', title: 'boot' },
        { id: 'l2', title: 'ready' },
      ],
    ],
  ])
  const h = host(kernel)
  h.start(
    'brain',
    brain(async (surfaceId) => stored.get(surfaceId)),
  )
  h.start('notes', notes)
  await h.settled()
  equal(h.read('brain')?.data['opened'], ['notes'], 'the surface told the brain it opened, by the brain’s name')
  equal(h.read('notes')?.data['rows'], stored.get('notes'), 'and what it asked for reached done as the answer')
  equal(h.read('notes')?.data['read'], 1, 'with what the answer reported on the way reaching progress')

  h.send('notes', { type: 'SHOW', surfaceId: 'logs' })
  await h.settled()
  equal(h.read('notes')?.data['rows'], stored.get('logs'), 'a change of what it asks with asks again')

  h.send('notes', { type: 'SHOW', surfaceId: '' })
  await h.settled()
  equal(
    [h.read('notes')?.data['rows'], h.read('notes')?.data['refused']],
    [[], 'unknown-surface'],
    'and a refusal reaches done as the kind it was refused as',
  )
  ok(h.idle() && h.defects().length === 0, 'with nothing owed and nothing reported')
}
