// apack's brain runs flows one at a time from a queue, keeps each run's status and log lines under its id, and
// follows the log of the run under way. In apack the next run is started from every handler that can end one, each
// change to a run is a spread of the map, the run's lock is released in a `finally`, and the log subscription is made
// in `setup` and closed by the function it returns.
//
// Here the state that waits for a run picks the next one as it is entered, so nothing that ends a run starts the
// next. A change to one run is an edit of a draft. The lock the work takes is deferred to its end, and released
// whether the run finished, failed or was dropped. The log is followed by a short hold of the state a run is under way
// in, and stops being followed as that state is left.
import type { Kernel } from '../contract/index.ts'
import { given } from '../contract/index.ts'
import { state } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Status = 'queued' | 'running' | 'done' | 'failed'
interface Run {
  readonly status: Status
  readonly lines: readonly string[]
}
interface Outside {
  /** Takes the lock a run holds while it is under way, and gives what releases it. */
  readonly lock: (runId: string) => () => void
  readonly execute: (runId: string) => Promise<void>
  /** Follows the lines a run logs, and gives what stops following them. */
  readonly follow: (runId: string, line: (text: string) => void) => () => void
}

type Shape = {
  data: { queue: readonly string[]; runs: { readonly [runId: string]: Run } }
  initial: 'idle'
  states: { idle: {}; running: { given: { current: string } } }
}
type Events = { type: 'QUEUE'; runId: string }
type Raised = { type: 'LINE'; text: string }

export const flows = (outside: Outside) =>
  state<Shape, Events, {}, Raised>()({
    data: { queue: [], runs: {} },
    initial: 'idle',
    on: {
      QUEUE: ({ runId }) => ({
        data: (draft) => {
          draft.queue.push(runId)
          draft.runs[runId] = { status: 'queued', lines: [] }
        },
      }),
    },
    states: {
      idle: {
        entered: ({ data }) => {
          const [next, ...rest] = data.queue
          return next === undefined ? undefined : { at: 'running', data: { current: next, queue: rest } }
        },
        on: {
          QUEUE: ({ runId }, { data }) => ({
            at: 'running',
            data: { current: runId, runs: { ...data.runs, [runId]: { status: 'running', lines: [] } } },
          }),
        },
      },
      running: {
        data: { current: given },
        entered: ({ data }) => ({
          data: (draft) => {
            const run = draft.runs[data.current]
            if (run !== undefined) run.status = 'running'
          },
        }),
        holds: (hold) => ({
          log: hold((data, { report }) => outside.follow(data.current, (text) => report({ type: 'LINE', text }))),
        }),
        internal: {
          LINE: ({ text }, { data }) => ({
            data: (draft) => void draft.runs[data.current]?.lines.push(text),
          }),
        },
        run: (run) =>
          run({
            args: (data) => data.current,
            work: async (runId, { defer }) => {
              defer(outside.lock(runId))
              await outside.execute(runId)
            },
            done: (outcome, { data }) => ({
              at: 'idle',
              data: (draft) => {
                const ended = draft.runs[data.current]
                if (ended !== undefined) ended.status = outcome.ok ? 'done' : 'failed'
              },
            }),
          }),
      },
    },
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const locked = new Set<string>()
  const following = new Map<string, (text: string) => void>()
  const finish = new Map<string, { resolve: () => void; reject: (error: Error) => void }>()
  const outside: Outside = {
    lock: (runId) => (locked.add(runId), () => void locked.delete(runId)),
    execute: (runId) => new Promise((resolve, reject) => void finish.set(runId, { resolve, reject })),
    follow: (runId, line) => (following.set(runId, line), () => void following.delete(runId)),
  }
  const h = host(kernel)
  h.start('brain', flows(outside))
  h.send('brain', { type: 'QUEUE', runId: 'a' })
  h.send('brain', { type: 'QUEUE', runId: 'b' })
  await h.turn()
  equal(h.read('brain')?.at, 'running', 'the first run queued starts')
  equal([[...locked], [...following.keys()]], [['a'], ['a']], 'holding its lock, with its log followed')

  following.get('a')?.('compiled')
  following.get('a')?.('tested')
  const runs = (): Record<string, Run> => h.read('brain')?.data['runs'] as Record<string, Run>
  equal(runs()['a'], { status: 'running', lines: ['compiled', 'tested'] }, 'what it logs is kept under its id')

  finish.get('a')?.resolve()
  await h.turn()
  equal(runs()['a']?.status, 'done', 'a run that ends is marked as it ended')
  equal(
    [h.read('brain')?.data['current'], runs()['b']?.status],
    ['b', 'running'],
    'and the next is picked up as the brain waits again',
  )
  equal([[...locked], [...following.keys()]], [['b'], ['b']], 'its lock released, and its log no longer followed')
  const doneA = runs()['a']
  following.get('b')?.('started')
  ok(runs()['a'] === doneA, 'a change to one run leaves every other as the very value it was')

  finish.get('b')?.reject(new Error('the step failed'))
  await h.settled()
  equal([h.read('brain')?.at, runs()['b']?.status], ['idle', 'failed'], 'a run that fails is marked failed')
  equal([[...locked], [...following.keys()]], [[], []], 'and what it held is let go of all the same')
  ok(h.idle() && h.defects().length === 0, 'with nothing owed and nothing reported')
}
