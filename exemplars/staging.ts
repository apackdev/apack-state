// apack's git panel stages a hunk of a file when it is clicked, one file at a time and each at most once at a time,
// and marks each file it staged for a moment. It commits with the message as typed when the commit is asked for,
// and a commit asked for while one is under way takes the place of that one.
//
// Here staging is a call for each file, asking the repository, which takes one at a time; the mark is a timer for
// each file; and committing is a call of the panel's own that restarts when it is pending.
import type { Kernel } from '../contract/index.ts'
import { defineNet, state } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Stage = (path: string, hunk: number) => Promise<void>
type Commit = (message: string, aborted: () => boolean) => Promise<string>

type RepoAsks = { STAGE_HUNK: { args: { path: string; hunk: number }; answer: string } }
type Net = { here: { repo: { events: never; asks: RepoAsks } }; peers: {}; views: {} }

export const repo = (stage: Stage) =>
  state<{}, never, RepoAsks>()({
    answers: (answer) => ({
      STAGE_HUNK: answer({
        work: async ({ path, hunk }) => (await stage(path, hunk), path),
        done: (outcome) => (outcome.ok ? outcome.value : ''),
      }),
    }),
  })

type Shape = {
  data: { staged: readonly string[]; committed: string | null }
  calls: { stage: { each: { hunk: number } }; commit: { single: { message: string } } }
  arms: { flash: 'each' }
}
type Events = { type: 'STAGE'; path: string; hunk: number } | { type: 'COMMIT'; message: string }

export const panel = (commit: Commit) =>
  defineNet<Net>().state<Shape, Events>()({
    data: { staged: [], committed: null },
    on: {
      STAGE: ({ path, hunk }, { call }) => call('stage', path, { hunk }),
      COMMIT: ({ message }, { call }) => call('commit', { message }),
    },
    calls: ({ single, each }) => ({
      stage: each('repo', 'STAGE_HUNK', {
        concurrency: 1,
        args: (path, { hunk }) => ({ path, hunk }),
        done: (outcome, { key, data, arm }) => {
          if (!outcome.ok) return undefined
          arm('flash', key)
          return { data: { staged: [...data.staged, key] } }
        },
      }),
      commit: single({
        whenPending: 'restart',
        work: ({ message }, { signal }) => commit(message, () => signal.aborted),
        done: (outcome, { input }) => ({
          data: { committed: outcome.ok ? `${input.message}: ${outcome.value}` : null },
        }),
      }),
    }),
    arms: ({ each }) => ({ flash: each({ after: 500 }) }),
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const staging: string[] = []
  const stagedOne = new Map<string, () => void>()
  const stage: Stage = (path, hunk) =>
    new Promise((resolve) => {
      staging.push(`${path}#${hunk}`)
      stagedOne.set(path, resolve)
    })
  const commits = new Map<string, { readonly finish: (sha: string) => void; readonly aborted: () => boolean }>()
  const commit: Commit = (message, aborted) => new Promise((finish) => void commits.set(message, { finish, aborted }))

  const h = host(kernel)
  h.start('repo', repo(stage))
  h.start('panel', panel(commit))
  h.send('panel', { type: 'STAGE', path: 'a.ts', hunk: 1 })
  h.send('panel', { type: 'STAGE', path: 'b.ts', hunk: 2 })
  h.send('panel', { type: 'STAGE', path: 'a.ts', hunk: 3 })
  await h.turn()
  equal(staging, ['a.ts#1'], 'one file is staged at a time, and a file being staged is not staged again')
  equal(h.read('panel')?.pending['stage'], { 'a.ts': true, 'b.ts': true }, 'and a reader sees both under way')

  stagedOne.get('a.ts')?.()
  await h.turn()
  equal(staging, ['a.ts#1', 'b.ts#2'], 'the file that waited is staged once the first is done')
  stagedOne.get('b.ts')?.()
  await h.settled()
  const staged = h.read('panel')
  equal(staged?.data['staged'], ['a.ts', 'b.ts'], 'each staged file is listed')
  equal(staged?.armed['flash'], { 'a.ts': true, 'b.ts': true }, 'and marked')
  h.advance(500)
  equal(h.read('panel')?.armed['flash'], {}, 'for a moment')

  h.send('panel', { type: 'COMMIT', message: 'first' })
  h.send('panel', { type: 'COMMIT', message: 'second' })
  await h.turn()
  ok(commits.get('first')?.aborted() === true, 'a commit asked for while one is under way takes its place')
  commits.get('second')?.finish('abc123')
  commits.get('first')?.finish('fff000')
  await h.settled()
  equal(
    h.read('panel')?.data['committed'],
    'second: abc123',
    'its done is given the message it was called with, and what the one taken back gives is never seen',
  )
  ok(h.idle() && h.defects().length === 0, 'with nothing owed and nothing reported')
}
