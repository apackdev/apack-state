// apack's note editor is a surface in a window, and its pack writes the names of its features bare: the window knows
// the pack's notes system as `<pack>/<feature>`, a peer of it. The editor saves each note a moment after its last
// edit, tells the system which note is open, and answers what a component asks of the notes by passing the ask on to
// the system.
//
// Here the editor declares a call for each note and a timer for each note, and forwards a search to the system by
// its name and as `{ peer }`. Each send to the system, the forwards, the tell and what work asks, reaches the peer at
// the name `resolve` gave it, resolved once whatever the editor declares.
import type { Kernel } from '../contract/index.ts'
import { defineNet } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Search = { args: { text: string }; answer: readonly string[] }
type System = {
  events: { type: 'OPENED'; id: string }
  asks: {
    SEARCH: Search
    FIND: Search
    SAVE: { args: { id: string; text: string }; answer: string }
    COUNT: { answer: number }
  }
}
type Net = { here: {}; peers: { notes: System }; views: {} }

type Shape = {
  data: { drafts: Readonly<Record<string, string>>; saved: readonly string[]; count: number | null }
  calls: { save: 'each' }
  arms: { pause: 'each' }
}
type Events = { type: 'OPEN'; id: string } | { type: 'EDIT'; id: string; text: string }
type Asks = { SEARCH: Search; FIND: Search }

export const editor = defineNet<Net>({ resolve: (bare) => `notes-pack/${bare}`, peers: { notes: true } }).state<
  Shape,
  Events,
  Asks
>()({
  data: { drafts: {}, saved: [], count: null },
  on: {
    OPEN: ({ id }, { tell }) => tell('notes', { type: 'OPENED', id }),
    EDIT: ({ id, text }, { arm }) => {
      arm('pause', id)
      return { data: (draft) => void (draft.drafts = { ...draft.drafts, [id]: text }) }
    },
  },
  answers: {
    SEARCH: (_args, { forward }) => forward('notes'),
    FIND: (_args, { forward }) => forward({ peer: 'notes' }),
  },
  calls: ({ each }) => ({
    save: each({ peer: 'notes' }, 'SAVE', {
      args: (id, data) => ({ id, text: data.drafts[id] ?? '' }),
      done: (ended) => (ended.ok ? { data: (draft) => void draft.saved.push(ended.value) } : undefined),
    }),
  }),
  loads: (load) => ({
    count: load({
      work: async (_input, { ask }) => {
        const asked = await ask('notes', 'COUNT')
        return asked.ok ? asked.value : -1
      },
      done: (ended) => ({ data: { count: ended.ok ? ended.value : null } }),
    }),
  }),
  arms: ({ each }) => ({ pause: each({ after: 300, expired: ({ key, call }) => call('save', key) }) }),
})

export const run = async (kernel: Kernel): Promise<void> => {
  const asked: (readonly [string, unknown])[] = []
  const notes = (name: string, args: unknown): unknown => {
    asked.push([name, args])
    if (name === 'SEARCH' || name === 'FIND') return [`found ${(args as { text: string }).text}`]
    if (name === 'SAVE') return (args as { id: string }).id
    return 2
  }
  // The system is joined at the name the window knows it by, and at no other
  const h = host(kernel, undefined, { 'notes-pack/notes': notes })
  h.start('notes-pack/editor', editor)
  await h.settled()
  equal(
    [asked, h.read('notes-pack/editor')?.data['count']],
    [[['COUNT', undefined]], 2],
    'the editor loads how many notes there are, its work asking the system at its name',
  )

  asked.length = 0
  equal(
    await h.ask('notes-pack/editor', 'SEARCH', { text: 'todo' }),
    { ok: true, value: ['found todo'] },
    'a search forwarded to the system by its name is answered by it',
  )
  equal(
    await h.ask('notes-pack/editor', 'FIND', { text: 'idea' }),
    { ok: true, value: ['found idea'] },
    'and one forwarded to it as a peer',
  )

  h.send('notes-pack/editor', { type: 'OPEN', id: 'a' })
  equal(
    h.outputs.flatMap((output) => (output.kind === 'send' ? [[output.peer, output.event]] : [])),
    [['notes-pack/notes', { type: 'OPENED', id: 'a' }]],
    'telling the system which note is open tells it at its name',
  )

  h.send('notes-pack/editor', { type: 'EDIT', id: 'a', text: 'first' })
  h.send('notes-pack/editor', { type: 'EDIT', id: 'a', text: 'second' })
  h.advance(300)
  await h.settled()
  equal(
    [asked, h.read('notes-pack/editor')?.data['saved']],
    [
      [
        ['SEARCH', { text: 'todo' }],
        ['FIND', { text: 'idea' }],
        ['SAVE', { id: 'a', text: 'second' }],
      ],
      ['a'],
    ],
    'each was asked of the system, and a note is saved at it once its edits pause',
  )
  ok(h.idle() && h.defects().length === 0, 'with nothing owed and nothing reported')
}
