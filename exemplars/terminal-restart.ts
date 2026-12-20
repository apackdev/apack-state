// Transcribed from `terminal.RESTART_TERMINAL` and `restartTerminalOnce` in apack
// `packages/default-setup/src/features/code/be/features/terminal.ts` at commit `1b6afd4107`.
//
// In apack, restarting a terminal was a step-work-step-work-step async chain: `BEGIN_RESTART` -> terminate old +
// open/adopt session -> `ATTACH_RESTARTED` -> optional `session.keep(true)` -> `COMMIT_RESTARTED`. To coordinate
// that across async `await` points it maintained a `restarting` promise Map for coalescing, an `awaitRestore` promise +
// AbortSignal barrier, a `pendingSteps` cancellation Set, `dispatchStep`, and four `isActive()` guards.
//
// Here the restart is states — no sequence builder and no callback-based answers:
// - The parent `terminalSystem` starts in `booting` (postponing `RESTART_TERMINAL` until restore finishes) and moves
//   to `ready`, starting one `terminal` child per id.
// - Each `terminal` child has `running`, `crashed`, and compound `restarting` (`postpones: ['WAIT_RESTART']`) with
//   two write substates: `opening` (terminate old + open/adopt) -> optional `keeping` (`session.keep(true)`) ->
//   `running` (or `crashed`).
// - `terminalSystem.RESTART_TERMINAL` validates `terminalId` in `prepare`, and its `work` asks the child
//   `BEGIN_RESTART` (a synchronous ask that moves `running`/`crashed` into `restarting` and is a no-op if already
//   `restarting`) followed by `WAIT_RESTART`. Because `restarting` postpones `WAIT_RESTART`, every concurrent caller
//   automatically coalesces and receives the outcome the moment `restarting` settles into `running` or `crashed`. No
//   answering state ever leaves with work in flight; if the terminal is removed mid-restart, stopping the child
//   aborts its write and abandons `WAIT_RESTART`, which `done` maps to `not-found`.
import type { Kernel } from '../contract/index.ts'
import { given } from '../contract/index.ts'
import { answered, state, type Each } from '../door/index.ts'
import { equal } from '../conformance/expect.ts'
import { host } from './host.ts'

export interface TerminalInfo {
  readonly id: string
  readonly sessionId: string
  readonly pid: number
  readonly kept: boolean
}

export interface OpenedSession {
  readonly sessionId: string
  readonly pid: number
  readonly resumed: boolean
}

export interface TerminalSeed {
  readonly id: string
  readonly shell: string
  readonly cwd: string
  readonly cols: number
  readonly rows: number
  readonly keep: boolean
  readonly sessionId: string | null
  readonly pid: number | null
}

export interface TerminalOutside {
  readonly restore: () => Promise<readonly TerminalSeed[]>
  readonly terminate: (sessionId: string) => Promise<void>
  readonly openSession: (args: {
    readonly id: string
    readonly opening: number
    readonly shell: string
    readonly cwd: string
    readonly cols: number
    readonly rows: number
  }) => Promise<OpenedSession>
  readonly keepSession: (sessionId: string) => Promise<void>
  readonly commitRestarted: (info: TerminalInfo) => void
}

type ChildShape = {
  given: {
    readonly id: string
    readonly shell: string
    readonly cwd: string
    readonly cols: number
    readonly rows: number
    readonly keep: boolean
    readonly sessionId: string | null
    readonly pid: number | null
  }
  data: {
    readonly opening: number
  }
  initial: 'running'
  states: {
    running: {}
    crashed: {}
    restarting: {
      given: { readonly previousSessionId: string | null }
      data: {
        readonly openedSessionId: string | null
        readonly openedPid: number | null
        readonly resumed: boolean
      }
      initial: 'opening'
      states: {
        opening: {}
        keeping: {}
      }
    }
  }
}

type ChildEvents = { readonly type: 'SET_KEEP'; readonly keep: boolean }

type ChildAsks = {
  BEGIN_RESTART: { args: {}; answer: true }
  WAIT_RESTART: { args: {}; answer: TerminalInfo; refuses: 'crashed' }
}

const terminalChild = (outside: TerminalOutside) =>
  state<ChildShape, ChildEvents, ChildAsks>()({
    data: {
      id: given,
      shell: given,
      cwd: given,
      cols: given,
      rows: given,
      keep: given,
      opening: 0,
      sessionId: given,
      pid: given,
    },
    initial: 'running',
    on: {
      SET_KEEP: ({ keep }) => ({ data: { keep } }),
    },
    states: {
      running: {
        answers: {
          BEGIN_RESTART: (_args, { data }) =>
            answered(true as const, {
              at: 'restarting',
              data: { opening: data.opening + 1, previousSessionId: data.sessionId },
            }),
          WAIT_RESTART: (_args, { data }) => ({
            id: data.id,
            sessionId: data.sessionId ?? '',
            pid: data.pid ?? 0,
            kept: data.keep,
          }),
        },
      },
      crashed: {
        answers: {
          BEGIN_RESTART: (_args, { data }) =>
            answered(true as const, {
              at: 'restarting',
              data: { opening: data.opening + 1, previousSessionId: null },
            }),
          WAIT_RESTART: (_args, { refuse }) => refuse('crashed', 'Terminal restart failed'),
        },
      },
      restarting: {
        data: { previousSessionId: given, openedSessionId: null, openedPid: null, resumed: false },
        initial: 'opening',
        postpones: ['WAIT_RESTART'],
        answers: {
          BEGIN_RESTART: () => true as const,
        },
        states: {
          opening: {
            write: (write) =>
              write({
                args: (d) => ({
                  id: d.id,
                  previousSessionId: d.previousSessionId,
                  opening: d.opening,
                  shell: d.shell,
                  cwd: d.cwd,
                  cols: d.cols,
                  rows: d.rows,
                }),
                work: async (input, { signal }) => {
                  if (input.previousSessionId !== null) {
                    await outside.terminate(input.previousSessionId).catch(() => {})
                  }
                  const opened = await outside.openSession({
                    id: input.id,
                    opening: input.opening,
                    shell: input.shell,
                    cwd: input.cwd,
                    cols: input.cols,
                    rows: input.rows,
                  })
                  if (signal.aborted && !opened.resumed) {
                    await outside.terminate(opened.sessionId).catch(() => {})
                  }
                  return opened
                },
                done: (outcome, { data }) => {
                  if (!outcome.ok) {
                    return { at: 'crashed', data: { sessionId: null, pid: null } }
                  }
                  const opened = outcome.value
                  if (!opened.resumed && data.keep) {
                    return {
                      at: 'restarting.keeping',
                      data: {
                        openedSessionId: opened.sessionId,
                        openedPid: opened.pid,
                        resumed: opened.resumed,
                      },
                    }
                  }
                  const info: TerminalInfo = {
                    id: data.id,
                    sessionId: opened.sessionId,
                    pid: opened.pid,
                    kept: data.keep,
                  }
                  outside.commitRestarted(info)
                  return { at: 'running', data: { sessionId: opened.sessionId, pid: opened.pid } }
                },
              }),
          },
          keeping: {
            write: (write) =>
              write({
                args: (d) => ({ sessionId: d.openedSessionId ?? '', resumed: d.resumed }),
                work: async (input, { signal, defer }) => {
                  defer(() => {
                    if (signal.aborted && !input.resumed && input.sessionId) {
                      void outside.terminate(input.sessionId).catch(() => {})
                    }
                  })
                  await outside.keepSession(input.sessionId)
                },
                done: (_outcome, { data }) => {
                  const sessionId = data.openedSessionId ?? ''
                  const pid = data.openedPid ?? 0
                  outside.commitRestarted({ id: data.id, sessionId, pid, kept: data.keep })
                  return { at: 'running', data: { sessionId, pid } }
                },
              }),
          },
        },
      },
    },
  })

type ChildState = ReturnType<typeof terminalChild>

type ParentShape = {
  data: {
    readonly ids: readonly string[]
    readonly seeds: { readonly [id: string]: TerminalSeed }
  }
  initial: 'booting'
  states: {
    booting: {}
    ready: { starts: { readonly terminal: Each<ChildState> } }
  }
}

type ParentEvents =
  | { readonly type: 'REMOVE_TERMINAL'; readonly terminalId: string }
  | { readonly type: 'SET_KEEP'; readonly terminalId: string; readonly keep: boolean }

type ParentAsks = {
  RESTART_TERMINAL: {
    args: { readonly terminalId: string }
    answer: TerminalInfo
    refuses: 'not-found' | 'crashed'
  }
}

export const terminalSystem = (outside: TerminalOutside) => {
  const childDef = terminalChild(outside)
  return state<ParentShape, ParentEvents, ParentAsks>()({
    data: { ids: [], seeds: {} },
    initial: 'booting',
    states: {
      booting: {
        postpones: ['RESTART_TERMINAL'],
        write: (write) =>
          write({
            work: () => outside.restore(),
            done: (outcome) => {
              const list = outcome.ok ? outcome.value : []
              const seeds: Record<string, TerminalSeed> = {}
              for (const seed of list) seeds[seed.id] = seed
              return { at: 'ready', data: { ids: list.map((s) => s.id), seeds } }
            },
          }),
      },
      ready: {
        starts: (start) => ({
          terminal: start({
            each: 'ids',
            args: (id, data) => {
              const seed = data.seeds[id]!
              return {
                id: seed.id,
                shell: seed.shell,
                cwd: seed.cwd,
                cols: seed.cols,
                rows: seed.rows,
                keep: seed.keep,
                sessionId: seed.sessionId,
                pid: seed.pid,
              }
            },
            state: childDef,
          }),
        }),
        on: {
          REMOVE_TERMINAL: ({ terminalId }) => ({
            data: (draft) => {
              draft.ids = draft.ids.filter((id) => id !== terminalId)
              delete draft.seeds[terminalId]
            },
          }),
          SET_KEEP: ({ terminalId, keep }, { data, tell, child }) => {
            if (data.ids.includes(terminalId)) tell(child('terminal', terminalId), { type: 'SET_KEEP', keep })
          },
        },
        answers: (answer) => ({
          RESTART_TERMINAL: answer({
            prepare: ({ terminalId }, { data, child, refuse }) => {
              if (!data.ids.includes(terminalId)) return refuse('not-found', `No terminal ${terminalId}`)
              return { target: child('terminal', terminalId), terminalId }
            },
            work: async ({ target }, { ask }) => {
              const begun = await ask(target, 'BEGIN_RESTART', {})
              if (!begun.ok) return begun
              return ask(target, 'WAIT_RESTART', {})
            },
            done: (outcome, { input, refuse }) => {
              if (!outcome.ok) return refuse('crashed', outcome.failure.message)
              const inner = outcome.value
              if (!inner.ok) {
                if (inner.failure.kind === 'abandoned' || inner.failure.kind === 'unavailable') {
                  return refuse('not-found', `No terminal ${input.terminalId}`)
                }
                return refuse('crashed', inner.failure.message)
              }
              return inner.value
            },
          }),
        }),
      },
    },
  })
}

export const run = async (kernel: Kernel): Promise<void> => {
  const terminated: string[] = []
  const keptSessions: string[] = []
  const committed: TerminalInfo[] = []
  let openCalls = 0
  let resolveRestore!: (seeds: readonly TerminalSeed[]) => void
  const opens = new Map<string, { resolve: (s: OpenedSession) => void; reject: (e: Error) => void }>()
  const keeps = new Map<string, { resolve: () => void; reject: (e: Error) => void }>()

  const outside: TerminalOutside = {
    restore: () => new Promise((resolve) => (resolveRestore = resolve)),
    terminate: async (sessionId) => void terminated.push(sessionId),
    openSession: ({ id }) => {
      openCalls++
      return new Promise((resolve, reject) => void opens.set(`${id}#${openCalls}`, { resolve, reject }))
    },
    keepSession: (sessionId) =>
      new Promise((resolve, reject) => {
        keptSessions.push(sessionId)
        keeps.set(sessionId, { resolve, reject })
      }),
    commitRestarted: (info) => void committed.push(info),
  }

  const h = host(kernel)
  h.start('terminals', terminalSystem(outside))
  await h.turn()
  equal(h.read('terminals')?.at, 'booting', 'starts in booting while restoring')

  const waitFor = async (predicate: () => boolean): Promise<void> => {
    for (let i = 0; i < 20 && !predicate(); i++) await h.turn()
  }

  // 1. Ask arriving during restore is postponed until restore finishes, then runs restart
  const earlyAsk = h.ask('terminals', 'RESTART_TERMINAL', { terminalId: 't1' })
  // Second concurrent ask during booting coalesces into the exact same restart once ready
  const earlyCoalesced = h.ask('terminals', 'RESTART_TERMINAL', { terminalId: 't1' })
  resolveRestore([
    { id: 't1', shell: '/bin/zsh', cwd: '/repo', cols: 80, rows: 24, keep: true, sessionId: 's0', pid: 10 },
    { id: 't2', shell: '/bin/zsh', cwd: '/repo', cols: 80, rows: 24, keep: false, sessionId: 's20', pid: 20 },
  ])
  await waitFor(() => opens.has('t1#1'))
  equal(h.read('terminals')?.at, 'ready', 'moves to ready after restore')
  equal(h.read('terminals/terminal/t1')?.at, 'restarting.opening', 't1 enters restarting.opening')
  equal(openCalls, 1, 'concurrent RESTART_TERMINAL asks coalesce to one openSession call')
  equal(terminated, ['s0'], 'previous session terminated before opening new one')

  // Complete opening -> moves to keeping because keep === true and !resumed
  opens.get('t1#1')?.resolve({ sessionId: 's1', pid: 101, resumed: false })
  await waitFor(() => keeps.has('s1'))
  equal(h.read('terminals/terminal/t1')?.at, 'restarting.keeping', 'enters keeping when keep is true')
  equal(keptSessions, ['s1'], 'calls keepSession on newly opened session')

  // Complete keeping -> commits and answers BOTH coalesced callers with the same TerminalInfo
  keeps.get('s1')?.resolve()
  const [r1, r2] = await Promise.all([earlyAsk, earlyCoalesced])
  const expected = { ok: true, value: { id: 't1', sessionId: 's1', pid: 101, kept: true } }
  equal([r1, r2], [expected, expected], 'both coalesced callers receive the restarted terminal info')
  equal(h.read('terminals/terminal/t1')?.at, 'running', 'returns to running once committed')
  equal(committed, [{ id: 't1', sessionId: 's1', pid: 101, kept: true }], 'commitRestarted called once')

  // 2. Unknown terminal is refused `not-found` immediately in prepare
  const missing = await h.ask('terminals', 'RESTART_TERMINAL', { terminalId: 'nope' })
  equal([missing.ok, !missing.ok && missing.failure.kind], [false, 'not-found'], 'unknown terminal refused not-found')

  // 3. Broker failure during opening moves child to `crashed` and refuses caller `crashed`
  const crashing = h.ask('terminals', 'RESTART_TERMINAL', { terminalId: 't2' })
  await waitFor(() => opens.has('t2#2'))
  opens.get('t2#2')?.reject(new Error('broker died'))
  const crashedOut = await crashing
  equal(
    [crashedOut.ok, !crashedOut.ok && crashedOut.failure.kind],
    [false, 'crashed'],
    'broker failure refuses crashed',
  )
  equal(h.read('terminals/terminal/t2')?.at, 'crashed', 't2 moves to crashed on broker failure')

  // 4. Terminal removed mid-restart while in `keeping`: aborts write, terminates uncommitted session, answers `not-found`
  const midRemoved = h.ask('terminals', 'RESTART_TERMINAL', { terminalId: 't1' })
  await waitFor(() => opens.has('t1#3'))
  opens.get('t1#3')?.resolve({ sessionId: 's2', pid: 102, resumed: false })
  await waitFor(() => keeps.has('s2'))
  equal(h.read('terminals/terminal/t1')?.at, 'restarting.keeping', 't1 is in keeping before removal')
  h.send('terminals', { type: 'REMOVE_TERMINAL', terminalId: 't1' })
  const removedOut = await midRemoved
  equal(
    [removedOut.ok, !removedOut.ok && removedOut.failure.kind],
    [false, 'not-found'],
    'removal mid-restart answers not-found',
  )
  keeps.get('s2')?.resolve()
  await h.settled()
  equal(terminated.includes('s2'), true, 'uncommitted session terminated via defer when removed mid-restart')
  equal(h.defects(), [], 'zero defects across restore, coalesce, keep, crash, and mid-restart removal')
}
