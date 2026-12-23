// apack 1b6afd4107, code/be/git-watcher-actor.ts and code/be/features/commit.ts. A watcher and a repository there are
// opened apart, kept in two module maps by a handle, and joined by an actor that hands one the other. Staging finds
// the repository by the handle its feature has now, whichever repository the panel showed when a file was clicked.
//
// Here one state owns both as one session, held for the repository that is selected. Work that stages, checks or reads
// borrows that session, and has the one selected as its input was or none. A selection has a number of its own, so the
// same directory selected again is another. The panel sends that number with what it asks, through both states that
// pass its ask on, and marks nothing of one selection with what was asked of another.
import { given, type Kernel } from '../contract/index.ts'
import { defineNet, type Read } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Selection = { id: number; directory: string }
/** Each changed file by its path, and whether it is staged. */
type Files = Record<string, boolean>

/** What `@apackdev/git` gives, as far as this uses it. */
export interface Repository {
  /** Forgets what it read of these paths. */
  noteChanged(paths: readonly string[]): void
  /** It takes nothing to stop it with. */
  stageFiles(paths: readonly string[]): Promise<void>
  readStatus(): Promise<Files>
  close(): Promise<void>
}
export interface Subscription {
  unsubscribe(): Promise<void>
}
export type Subscribe = (directory: string, changed: (error: Error | null) => void) => Promise<Subscription>
export interface GitWatcher {
  setChangeCallback(callback: (paths: readonly string[]) => void): void
  startWatching(signal: { readonly aborted: boolean }): Promise<void>
  check(): Promise<void>
  /** It joins what it still has open. One an error had it close before is not among those, nor is how that ended. */
  stopWatching(): Promise<void>
}
export interface Git {
  repository(directory: string): Repository | Promise<Repository>
  watcher(directory: string, repository: Repository, subscribe: Subscribe): GitWatcher
  subscribe: Subscribe
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'an unreadable error')

/** Every subscription that was made, each with how its end went, whoever ended it and whether they looked. */
const accounted = (subscribe: Subscribe) => {
  const ending = new Set<Promise<void>>()
  const failures: unknown[] = []
  let open = 0
  return {
    subscribe: async (...args: Parameters<Subscribe>): Promise<Subscription> => {
      const subscription = await subscribe(...args)
      open++
      let ended: Promise<void> | undefined
      const unsubscribe = (): Promise<void> => {
        if (ended) return ended
        ended = (async () => await subscription.unsubscribe())()
        const seen: Promise<void> = ended
          .then(
            () => void open--,
            (error: unknown) => void failures.push(error),
          )
          .finally(() => ending.delete(seen))
        ending.add(seen)
        return ended
      }
      return { unsubscribe }
    },
    /** Settles once every one has ended, and throws where any did not. */
    joined: async (): Promise<void> => {
      while (ending.size > 0) await Promise.all(ending)
      if (failures.length > 0) throw new Error(`a watch was not closed: ${failures.map(messageOf).join(', ')}`)
      if (open > 0) throw new Error(`${open} watches were left open`)
    },
  }
}

type Opening = {
  readonly signal: { readonly aborted: boolean }
  readonly report: (event: { type: 'CHANGED'; selection: number }) => void
}

const openSession = async (git: Git, { id, directory }: Read<Selection>, { signal, report }: Opening) => {
  const watches = accounted(git.subscribe)
  let watcher: GitWatcher | undefined

  const stop = async (): Promise<void> => {
    const stopping = watcher
    watcher = undefined
    stopping?.setChangeCallback(() => {})
    await stopping?.stopWatching()
    await watches.joined()
  }
  const repository = await git.repository(directory)
  /** Joins what the watcher began before the repository is closed, and closes that whatever became of the watcher. */
  const close = async (): Promise<void> => {
    try {
      await stop()
    } finally {
      await repository.close()
    }
  }

  try {
    if (signal.aborted) throw new Error('another was selected')
    watcher = git.watcher(directory, repository, watches.subscribe)
    watcher.setChangeCallback((paths) => {
      // Noted before anyone is told, so whoever reads next reads what changed
      repository.noteChanged(paths)
      report({ type: 'CHANGED', selection: id })
    })
    try {
      await watcher.startWatching(signal)
    } catch {
      // A repository nothing watches is read each time it is asked for
      await stop()
    }
  } catch (cause) {
    try {
      await close()
    } catch (error) {
      const message = `${messageOf(cause)}, and it was not closed: ${messageOf(error)}`
      throw Object.assign(new Error(message, { cause }), { code: 'HOLD_RELEASE_UNCONFIRMED' })
    }
    throw cause
  }

  return {
    stage: (paths: readonly string[]): Promise<void> => repository.stageFiles(paths),
    readStatus: (): Promise<Files> => repository.readStatus(),
    /** Looks for what no event told of, and says whether anything watches to look. */
    check: async (): Promise<boolean> => {
      await watcher?.check()
      return watcher !== undefined
    },
    close,
  }
}
type RepositorySession = Awaited<ReturnType<typeof openSession>>

type Stage = { args: { selection: number; paths: string[] }; answer: string[]; refuses: 'superseded' | 'failed' }
type GitEvents = { type: 'SELECT'; directory: string } | { type: 'READ'; selection: number } | { type: 'CLOSE' }
type PanelEvents =
  | { type: 'SELECTED'; selection: number | null }
  | { type: 'STATUS'; selection: number; files: Files }
  | { type: 'STAGE'; paths: string[] }
type Net = {
  here: {
    git: { events: GitEvents; asks: { STAGE: Stage; CHECK: { answer: boolean } } }
    commit: { events: never; asks: { STAGE: Stage } }
    code: { events: never; asks: { STAGE: Stage } }
    panel: { events: PanelEvents; asks: {} }
  }
  peers: {}
  views: {}
}
const net = defineNet<Net>()

type OwnerShape = {
  data: { last: number }
  initial: 'closed'
  states: {
    closed: {}
    open: {
      given: { selection: Selection }
      data: { read: number; failure: string | null }
      holds: { session: RepositorySession }
    }
  }
}

/** Owns the repository that is selected: the one place that opens, uses and closes it. */
export const owner = (git: Git) =>
  net.define('git')<OwnerShape, { type: 'CHANGED'; selection: number }>()({
    data: { last: 0 },
    initial: 'closed',
    on: {
      SELECT: ({ directory }, { data, tell }) => {
        const id = data.last + 1
        tell('panel', { type: 'SELECTED', selection: id })
        return { at: 'open', data: { last: id, selection: { id, directory } } }
      },
    },
    states: {
      closed: {},
      open: {
        data: { selection: given, read: 0, failure: null },
        holds: (hold) => ({
          session: hold({
            from: ['selection'],
            args: ({ selection }) => selection,
            acquire: (selection, scope) => openSession(git, selection, scope),
            release: (session) => session.close(),
            failed: (failure) => ({ data: { failure: failure.message } }),
          }),
        }),
        on: {
          // The state is kept and only what it has selected changes, so the next is opened once this one is closed
          SELECT: ({ directory }, { data, tell }) => {
            const id = data.last + 1
            tell('panel', { type: 'SELECTED', selection: id })
            return { data: { last: id, selection: { id, directory }, failure: null } }
          },
          READ: ({ selection }, { data }) =>
            selection === data.selection.id ? { data: { read: data.read + 1 } } : undefined,
          CLOSE: (_event, { tell }) => {
            tell('panel', { type: 'SELECTED', selection: null })
            return { at: 'closed' }
          },
        },
        internal: {
          CHANGED: ({ selection }, { raise }) => raise({ type: 'READ', selection }),
        },
        loads: (load) => ({
          // The number is part of what is asked for, so another selection is read anew and by its own session
          status: load({
            from: ['selection', 'read'],
            args: ({ selection, read }) => ({ selection: selection.id, read }),
            work: (_input, { use }) => use('session', (session) => session.readStatus()),
            done: (outcome, { data, tell }) => {
              if (!outcome.ok) return { data: { failure: outcome.failure.message } }
              tell('panel', { type: 'STATUS', selection: data.selection.id, files: outcome.value })
              return undefined
            },
          }),
        }),
        answers: (answer) => ({
          STAGE: answer({
            prepare: ({ selection, paths }, { data, refuse }) => {
              if (selection !== data.selection.id) throw refuse('superseded', 'another repository was selected')
              return { selection, paths }
            },
            work: ({ paths }, { use }) => use('session', (session) => session.stage(paths)),
            done: (outcome, { input, data, refuse, raise }) => {
              // Read again however it went: a stage that failed may have staged some
              raise({ type: 'READ', selection: input.selection })
              if (outcome.ok) return [...input.paths]
              if (input.selection !== data.selection.id) return refuse('superseded', outcome.failure.message)
              return refuse('failed', outcome.failure.message)
            },
          }),
          CHECK: answer({
            prepare: (_args, { data }) => data.selection.id,
            work: (_id, { use }) => use('session', (session) => session.check()),
            // What a check finds is read after it, and is read where it failed or nothing watches too
            done: (outcome, { input, raise }) => {
              raise({ type: 'READ', selection: input })
              return outcome.ok && outcome.value
            },
          }),
        }),
      },
    },
  })

/** The commit feature, which passes on what is asked of the repository to whoever owns it. */
export const commit = net.define('commit')()({
  answers: { STAGE: (_args, { forward }) => forward('git') },
})
/** What the window knows as the code system. */
export const code = net.define('code')()({
  answers: { STAGE: (_args, { forward }) => forward('commit') },
})

type PanelShape = {
  data: { selection: number | null; files: Files; staging: number; error: string | null }
  calls: { stage: { many: { selection: number; paths: string[] } } }
}

export const panel = net.define('panel')<PanelShape>()({
  data: { selection: null, files: {}, staging: 0, error: null },
  on: {
    SELECTED: ({ selection }) => ({ data: { selection, files: {}, staging: 0, error: null } }),
    // What was read before a stage that is still under way would take back what that marked
    STATUS: ({ selection, files }, { data }) =>
      selection === data.selection && data.staging === 0 ? { data: { files } } : undefined,
    STAGE: ({ paths }, { data, call }) => {
      if (data.selection === null) return undefined
      call('stage', { selection: data.selection, paths })
      const files = { ...data.files, ...Object.fromEntries(paths.map((path) => [path, true])) }
      return { data: { files, staging: data.staging + 1 } }
    },
  },
  calls: ({ many }) => ({
    stage: many('code', 'STAGE', {
      args: (asked) => asked,
      done: (outcome, { input, data, tell }) => {
        if (input.selection !== data.selection) return undefined
        // What was read since may have come while this was still under way, and was not taken
        if (data.staging === 1) tell('git', { type: 'READ', selection: input.selection })
        return { data: { staging: data.staging - 1, error: outcome.ok ? null : outcome.failure.message } }
      },
    }),
  }),
})

/** A `Git` over a table of repositories, each of whose calls is ended by whoever drives it. */
const scripted = () => {
  const log: string[] = []
  const stages: (() => void)[] = []
  let changed: ((paths: readonly string[]) => void) | undefined
  let opening: (() => void) | undefined
  const git: Git = {
    subscribe: async (directory) => {
      log.push(`watch ${directory}`)
      return { unsubscribe: async () => void log.push(`unwatch ${directory}`) }
    },
    repository: (directory) => {
      log.push(`open ${directory}`)
      opening?.()
      opening = undefined
      const files: Files = { 'a.ts': false, 'b.ts': false }
      return {
        noteChanged: (paths) => void log.push(`note ${paths.join()}`),
        stageFiles: (paths) =>
          new Promise((resolve) => {
            log.push(`stage ${paths.join()} in ${directory}`)
            stages.push(() => {
              for (const path of paths) files[path] = true
              resolve()
            })
          }),
        readStatus: async () => (log.push(`read ${directory}`), { ...files }),
        close: async () => void log.push(`close ${directory}`),
      }
    },
    watcher: (directory, _repository, subscribe) => {
      let subscription: Subscription | undefined
      return {
        setChangeCallback: (callback) => (changed = callback),
        startWatching: async () => void (subscription = await subscribe(directory, () => {})),
        check: async () => void log.push(`check ${directory}`),
        stopWatching: async () => await subscription?.unsubscribe(),
      }
    },
  }
  return {
    git,
    log,
    change: (paths: readonly string[]) => changed?.(paths),
    stages,
    /** Does this as the next repository is being opened. */
    asOpening: (then: () => void) => void (opening = then),
  }
}

export const run = async (kernel: Kernel): Promise<void> => {
  const { git, log, change, stages, asOpening } = scripted()
  const h = host(kernel)
  h.start('panel', panel)
  h.start('git', owner(git))
  h.start('commit', commit)
  h.start('code', code)
  const shown = () => h.read('panel')?.data
  const taken = () => log.splice(0)
  /** Ends the write that git is at, once it is at one. */
  const staged = async () => {
    while (stages.length === 0) await h.turn()
    stages.shift()!()
  }

  h.send('git', { type: 'SELECT', directory: '/a' })
  await h.settled()
  equal(taken(), ['open /a', 'watch /a', 'read /a'], 'one session opens a repository and watches it')
  equal(
    shown(),
    { selection: 1, files: { 'a.ts': false, 'b.ts': false }, staging: 0, error: null },
    'and the panel shows it',
  )

  change(['a.ts'])
  await h.settled()
  equal(taken(), ['note a.ts', 'read /a'], 'what changed is forgotten, and read again')

  equal(await h.ask('git', 'CHECK'), { ok: true, value: true }, 'whoever thinks it moved asks its owner to look')
  await h.settled()
  equal(taken(), ['check /a', 'read /a'], 'and it is read once that is done')

  h.send('panel', { type: 'STAGE', paths: ['a.ts'] })
  await h.turn()
  equal(taken(), ['stage a.ts in /a'], 'a file is staged through both states that pass the ask on')
  equal(shown()?.['files'], { 'a.ts': true, 'b.ts': false }, 'and marked before it is')
  // Another repository, and the first again, while git still writes to it
  h.send('git', { type: 'SELECT', directory: '/b' })
  h.send('git', { type: 'SELECT', directory: '/a' })
  h.send('panel', { type: 'STAGE', paths: ['b.ts'] })
  await h.turn()
  equal(taken(), [], 'a write that cannot be stopped is waited for, and nothing is closed or opened under it')
  equal(shown()?.['files'], { 'b.ts': true }, 'and what was marked in the first is no mark in the next')
  await staged()
  await staged()
  await h.settled()
  equal(
    shown(),
    { selection: 3, files: { 'a.ts': false, 'b.ts': true }, staging: 0, error: null },
    'which has only its own',
  )
  const handed = ['unwatch /a', 'close /a', 'open /a', 'watch /a']
  equal(taken().slice(0, 4), handed, 'opened once the one before was closed, with none opened between them')

  const old = await h.ask('code', 'STAGE', { selection: 1, paths: ['a.ts'] })
  equal([old.ok, taken()], [false, []], 'an ask for a selection before is refused, though it was of this directory')

  h.send('git', { type: 'CLOSE' })
  await h.settled()
  equal(taken(), ['unwatch /a', 'close /a'], 'its watch is confirmed closed before the repository is')

  asOpening(() => h.send('git', { type: 'SELECT', directory: '/b' }))
  h.send('git', { type: 'SELECT', directory: '/a' })
  await h.settled()
  const opened = ['open /a', 'close /a', 'open /b', 'watch /b', 'read /b']
  equal(taken(), opened, 'one that is replaced as it opens is closed again, with no watch begun')
  ok(h.idle() && h.defects().length === 0, `with nothing owed and nothing reported: ${h.defects().join()}`)
}
