// apack's editor saves a file by asking the tab that holds it, and a pack pushes what was saved to whichever remote
// its settings name. Neither is known as the definition is built: the tab is the one the call is made for, and the
// remote is the one the data names when the call is made.
//
// Here a call that asks works out whom it asks as it is made: the tab started for the call's key, and the peer the
// data names. A file no tab holds is asked of a tab that does not run, and the ask is unavailable, as any ask of
// nothing is.
import { given, type Kernel } from '../contract/index.ts'
import { defineNet, type Each, state } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type TabAsks = { SAVE: { args: { text: string }; answer: { path: string; bytes: number } } }
type TabShape = { data: { path: string }; given: { path: string } }

const tab = (write: (path: string, text: string) => void) =>
  state<TabShape, never, TabAsks>()({
    data: { path: given },
    answers: (answer) => ({
      SAVE: answer({
        prepare: (args, { data }) => ({ path: data.path, text: args.text }),
        work: (saving) => {
          write(saving.path, saving.text)
          return { path: saving.path, bytes: saving.text.length }
        },
        done: (outcome) => (outcome.ok ? outcome.value : { path: '', bytes: 0 }),
      }),
    }),
  })

type Remote = { events: never; asks: { PUSH: { args: { paths: readonly string[] }; answer: string } } }
type Net = { here: {}; peers: { github: Remote; gitlab: Remote }; views: {} }

type EditorShape = {
  data: {
    open: readonly string[]
    drafts: Readonly<Record<string, string>>
    remote: 'github' | 'gitlab'
    saved: readonly string[]
    unsaved: readonly string[]
    pushed: string | null
  }
  starts: { tab: Each<ReturnType<typeof tab>> }
  calls: { save: 'each'; push: 'single' }
}
type Events =
  | { type: 'OPEN'; path: string }
  | { type: 'EDIT'; path: string; text: string }
  | { type: 'SAVE'; path: string }
  | { type: 'USE'; remote: 'github' | 'gitlab' }
  | { type: 'PUSH' }

export const editor = (write: (path: string, text: string) => void) =>
  defineNet<Net>({ peers: { github: true, gitlab: true } }).state<EditorShape, Events>()({
    data: { open: [], drafts: {}, remote: 'github', saved: [], unsaved: [], pushed: null },
    starts: (start) => ({ tab: start({ each: 'open', args: (path) => ({ path }), state: tab(write) }) }),
    calls: ({ single, each }) => ({
      save: each((from) => from.child('tab', from.key), 'SAVE', {
        args: (path, data) => ({ text: data.drafts[path] ?? '' }),
        done: (ended, { key }) =>
          ended.ok
            ? { data: (draft) => void draft.saved.push(ended.value.path) }
            : { data: (draft) => void draft.unsaved.push(`${key}: ${ended.failure.kind}`) },
      }),
      push: single((from) => ({ peer: from.data.remote }), 'PUSH', {
        args: (data) => ({ paths: data.saved }),
        done: (ended) => ({ data: { pushed: ended.ok ? ended.value : ended.failure.kind } }),
      }),
    }),
    on: {
      OPEN: ({ path }) => ({ data: (draft) => void draft.open.push(path) }),
      EDIT: ({ path, text }, { data }) => ({ data: { drafts: { ...data.drafts, [path]: text } } }),
      SAVE: ({ path }, { call }) => call('save', path),
      USE: ({ remote }) => ({ data: { remote } }),
      PUSH: (_event, { call }) => call('push'),
    },
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const written: (readonly [string, string])[] = []
  const pushes: (readonly [string, unknown])[] = []
  const remote = (name: string) => (ask: string, args: unknown) => {
    pushes.push([name, args])
    return `${ask} to ${name}`
  }
  const h = host(kernel, undefined, { github: remote('github'), gitlab: remote('gitlab') })
  h.start(
    'editor',
    editor((path, text) => void written.push([path, text])),
  )
  h.send('editor', { type: 'OPEN', path: 'a.ts' })
  h.send('editor', { type: 'OPEN', path: 'src/b.ts' })
  h.send('editor', { type: 'EDIT', path: 'src/b.ts', text: 'export {}' })
  h.send('editor', { type: 'SAVE', path: 'src/b.ts' })
  await h.settled()
  equal(written, [['src/b.ts', 'export {}']], 'the save asked the tab started for its key, given the draft')
  equal(h.read('editor')?.data['saved'], ['src/b.ts'], 'and how the ask ended reached done')

  h.send('editor', { type: 'SAVE', path: 'c.ts' })
  await h.settled()
  equal(
    [written.length, h.read('editor')?.data['unsaved']],
    [1, ['c.ts: unavailable']],
    'a file no tab holds is asked of nothing, and the ask is unavailable',
  )

  h.send('editor', { type: 'PUSH' })
  await h.settled()
  h.send('editor', { type: 'USE', remote: 'gitlab' })
  h.send('editor', { type: 'PUSH' })
  await h.settled()
  equal(
    [pushes, h.read('editor')?.data['pushed']],
    [
      [
        ['github', { paths: ['src/b.ts'] }],
        ['gitlab', { paths: ['src/b.ts'] }],
      ],
      'PUSH to gitlab',
    ],
    'each push asked the remote the data named as it was made',
  )
  ok(h.idle() && h.defects().length === 0, 'with nothing owed and nothing reported')
}
