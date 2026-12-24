// apack 1b6afd4107, code/be/git-watcher-actor.ts and code/be/features/commit.ts. A watcher and a repository there are
// opened apart, kept in two module maps by a handle, and joined by an actor that hands one the other. Staging finds
// the repository by the handle its feature has now, whichever repository the panel showed when a file was clicked.
//
// Here one state owns both as one session, held for the repository that is selected. Work that stages, checks or reads
// borrows that session, and has the one selected as its input was or none. A selection is told from every other by the
// run of its owner, its number and its directory: the same directory selected again is another, and so is what an owner
// started again selects first. Whoever starts an owner says which run it is, as no other may, since two that count from
// the beginning cannot tell. A click says the selection its files were shown with. The panel holds it to its own, and
// sends it with what it asks, through both states that pass its ask on.
//
// Each of the two says or asks what is selected as it starts, so neither is left with what the other had before. An
// owner is started again only once its stop has ended, and where neither its `unclosed` nor what was reported as it
// stopped says that a repository is open still: another run of a state waits for nothing that the one before it held.
import { given, type Kernel } from '../contract/index.ts'
import { answered, defineNet, type Read } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Selection = { id: string; directory: string }
/** Each changed file by its path, and whether it is staged. */
type Files = Record<string, boolean>
/** What a watcher saw change: these paths, git's index, or `null` where it may be anything. */
type Changed = readonly string[] | 'index' | null

/** What `@apackdev/git` gives, as far as this uses it. */
export interface Repository {
  /** Whether a watch of it that there should be could not be had, or has failed. */
  readonly hasWatchFailed: boolean
  /** Forgets what it read of this. */
  noteChanged(changed: Changed): void
  /** It takes nothing to stop it with. */
  stageFiles(paths: readonly string[]): Promise<void>
  readStatus(): Promise<Files>
  close(): Promise<void>
}
export interface Subscription {
  unsubscribe(): Promise<void>
  /** Brings it in line with what is there now. A watcher closes one that has none and opens it again. */
  check?(options: { readonly ignore: readonly string[] }): Promise<void>
}
/** A watcher gives it more than this, which is handed on. */
export type Subscribe = (directory: string, changed: (error: Error | null) => void) => Promise<Subscription>
export interface GitWatcher {
  setChangeCallback(callback: (changed: Changed) => void): void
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

/** What went wrong, in words whatever was thrown: an error may fail as it is read. */
const messageOf = (error: unknown): string => {
  try {
    return error instanceof Error ? `${error.message}` : String(error)
  } catch {
    return 'an unreadable error'
  }
}

/** The code by which a hold is told that what it held is open still, so that nothing is opened after it. */
const UNCLOSED = 'HOLD_RELEASE_UNCONFIRMED'
const saysUnclosed = ({ error }: { readonly error?: unknown }): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === UNCLOSED

/** Does each in turn, whatever became of those before, and throws what went wrong with any. */
const inTurn = async (...steps: (() => unknown)[]): Promise<void> => {
  const failures: unknown[] = []
  for (const step of steps) {
    try {
      await step()
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length > 0) throw new Error(failures.map(messageOf).join(', and '))
}

/**
 * Every subscription from when it is asked for, each with how its end went, whoever ended it and whether they looked.
 * A watcher may give up on one that has not been made yet, or drop how the end of one went.
 */
const accounted = (subscribe: Subscribe) => {
  /** Those that were made and that nobody has ended. */
  const open = new Set<Subscription>()
  /** What was begun and has not settled: a subscribe, a check or an unsubscribe. None rejects. */
  const begun = new Set<Promise<void>>()
  const failures: unknown[] = []
  let closed = false

  const following = <T>(doing: Promise<T>): Promise<T> => {
    const settled: Promise<void> = doing
      .then(
        () => {},
        () => {},
      )
      .finally(() => begun.delete(settled))
    begun.add(settled)
    return doing
  }
  /** Begins nothing of what is being closed, whoever still asks and whether they look at how it went. */
  const begin = <T>(job: () => Promise<T>): Promise<T> => {
    if (!closed) return following(job())
    const refused = Promise.reject<T>(new Error('its repository is being closed'))
    refused.catch(() => {})
    return refused
  }
  const make = async (...args: Parameters<Subscribe>): Promise<Subscription> => {
    const made = await subscribe(...args)
    let ended: Promise<void> | undefined
    const end = async (): Promise<void> => {
      try {
        await made.unsubscribe()
      } catch (error) {
        failures.push(error)
        throw error
      }
    }
    const subscription: Subscription = {
      unsubscribe: () => {
        open.delete(subscription)
        if (ended) return ended
        // Kept before it is begun, so one that says something as it ends is not ended by that again. And begun at once, so
        // that one asked for next is asked for after it
        let settle!: (how: Promise<void>) => void
        ended = following(new Promise<void>((resolve) => (settle = resolve)))
        settle(end())
        return ended
      },
    }
    open.add(subscription)
    // Whoever asked for it may have stopped waiting, and then nobody else ends it
    if (closed) void subscription.unsubscribe()
    // Looked at last, so one that cannot be is accounted for and ended all the same
    const { check } = made
    if (check) subscription.check = (options) => begin(async () => await check.call(made, options))
    return subscription
  }
  return {
    /** How each end that failed did, in the order they were said. */
    failures: failures as readonly unknown[],
    subscribe: (...args: Parameters<Subscribe>): Promise<Subscription> => begin(() => make(...args)),
    /** Whether anything watches. */
    any: (): boolean => open.size > 0,
    /** Begins no more. */
    close: (): void => void (closed = true),
    /** Ends what is left, settles once every one has ended, and throws where any did not. */
    joined: async (): Promise<void> => {
      for (const subscription of open) void subscription.unsubscribe()
      while (begun.size > 0) await Promise.all(begun)
      if (failures.length > 0) throw new Error(`a watch was not closed: ${failures.map(messageOf).join(', ')}`)
    },
  }
}

type Opening = {
  readonly signal: { readonly aborted: boolean }
  readonly retiring: { addEventListener(type: 'abort', listener: () => void): void }
  readonly report: (event: { type: 'CHANGED'; selection: string }) => void
}

const openSession = async (git: Git, { id, directory }: Read<Selection>, { signal, retiring, report }: Opening) => {
  const repository = await git.repository(directory)
  const watches = accounted(git.subscribe)
  let watcher: GitWatcher | undefined
  let watching = true
  let stopped: Promise<void> | undefined

  /** Begins and notes nothing more. Work may still borrow it, and what was begun is joined as it is closed. */
  const retire = (): void => {
    watching = false
    watches.close()
  }
  retiring.addEventListener('abort', retire)
  const stopWatcher = async (): Promise<void> => {
    try {
      await watcher?.stopWatching()
    } catch (error) {
      // What a watch ended with is said as it is joined, and once. What its watcher makes of that is said beside it
      if (!watches.failures.includes(error)) throw error
    }
  }
  /** Stops the watcher once, and says to whoever asks how that went. */
  const stop = (): Promise<void> => {
    if (stopped) return stopped
    retire()
    stopped = inTurn(stopWatcher, watches.joined)
    // It is joined as the repository is closed, and is no error of the program meanwhile
    stopped.catch(() => {})
    return stopped
  }
  /**
   * Joins what the watcher began before the repository is closed, and closes that whatever became of the watcher. Where
   * it cannot be, it says so after what it was closed for.
   */
  const close = async (why = ''): Promise<void> => {
    try {
      await inTurn(stop, () => repository.close())
    } catch (error) {
      throw Object.assign(new Error(why + messageOf(error)), { code: UNCLOSED })
    }
  }

  try {
    if (signal.aborted) throw new Error('it was let go before it was watched')
    watcher = git.watcher(directory, repository, watches.subscribe)
    watcher.setChangeCallback((changed) => {
      // It may say so still, while it stops and after
      if (!watching) return
      // Noted before anyone is told, so whoever reads next reads what changed
      repository.noteChanged(changed)
      report({ type: 'CHANGED', selection: id })
    })
    try {
      await watcher.startWatching(signal)
    } catch {
      // A repository nothing watches is read each time it is asked for. What was begun may take its time to end, or
      // fail to, and it is closing that waits for it and says so
      void stop()
    }
  } catch (cause) {
    await close(`${messageOf(cause)}, and it was not closed: `)
    throw cause
  }

  return {
    stage: (paths: readonly string[]): Promise<void> => repository.stageFiles(paths),
    readStatus: (): Promise<Files> => repository.readStatus(),
    /**
     * Looks for what no event told of, and says whether all of it is watched once that is done: a watcher may start
     * without a watch it could not have, and whoever started it is not told. Its repository is.
     */
    check: async (): Promise<boolean> => {
      if (watching) await watcher?.check()
      return watching && watches.any() && !repository.hasWatchFailed
    },
    close,
  }
}
type RepositorySession = Awaited<ReturnType<typeof openSession>>

type Stage = { args: { selection: string; paths: string[] }; answer: string[]; refuses: 'superseded' | 'failed' }
type GitEvents =
  | { type: 'SELECT'; directory: string }
  | { type: 'READ'; selection: string }
  | { type: 'CLOSE' }
  /** Asked by a panel that has just started, and shows nothing yet. */
  | { type: 'SHOW' }
type PanelEvents =
  | { type: 'SELECTED'; selection: string | null }
  | { type: 'STATUS'; selection: string; files: Files }
  /** With the selection its files were shown with, which may not be the last by when it is handled. */
  | { type: 'STAGE'; selection: string; paths: string[] }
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
  /** The last selection and how many there were, with its directory until it is closed. */
  data: {
    run: string
    count: number
    selection: string
    directory: string | null
    /** What went wrong with the last selection, until something of it goes well. */
    failure: string | null
    /** Why a repository could not be closed. It stays, whatever is selected since: that one is open still. */
    unclosed: string | null
  }
  /** Which run of its owner this is, as no other is. */
  given: { run: string }
  holds: { session: RepositorySession | null }
  initial: 'closed'
  states: {
    closed: {}
    open: { data: Reading; loads: { status: 'single' } }
  }
}
/**
 * Whether it is being read, and once more after that, with what was staged since that read began. Where the read ends
 * well, that is shown as staged beside what it read, until another ends well. Where it fails, neither is shown, and it
 * is the next that says what was staged.
 */
type Reading = { reading: 'no' | 'once' | 'again'; staged: string[] }
const begun: Reading = { reading: 'once', staged: [] }

const selecting = (directory: string, { run, count }: { readonly run: string; readonly count: number }) => ({
  count: count + 1,
  // Told apart whatever a run and a directory are called, as no text put between the three would do
  selection: JSON.stringify([run, count + 1, directory]),
  directory,
  failure: null,
})
/** Only an open state borrows, and it is bound to what was selected then. */
const opened = (session: RepositorySession | null): RepositorySession => {
  if (!session) throw new Error('no repository is selected')
  return session
}

/** Owns the repository that is selected: the one place that opens, uses and closes it. */
export const owner = (git: Git) =>
  net.define('git')<OwnerShape, { type: 'CHANGED'; selection: string }>()({
    data: { run: given, count: 0, selection: '', directory: null, failure: null, unclosed: null },
    initial: 'closed',
    // A panel may show what an owner before this one had open
    entered: ({ tell }) => void tell('panel', { type: 'SELECTED', selection: null }),
    // Held by neither state but by what both are in, so one is closed before the next is opened whatever came between
    // them, and this owner opens nothing after one that could not be closed
    holds: (hold) => ({
      session: hold({
        from: ['selection', 'directory'],
        args: ({ selection, directory }) => (directory === null ? null : { id: selection, directory }),
        acquire: async (selection: Selection | null, scope) => selection && (await openSession(git, selection, scope)),
        release: (session) => session?.close(),
        failed: (failure) => {
          const { message } = failure
          return { data: saysUnclosed(failure) ? { failure: message, unclosed: message } : { failure: message } }
        },
      }),
    }),
    on: {
      SELECT: ({ directory }, { data, tell }) => {
        const selected = selecting(directory, data)
        tell('panel', { type: 'SELECTED', selection: selected.selection })
        return { at: 'open', data: selected }
      },
    },
    states: {
      closed: {},
      open: {
        data: begun,
        on: {
          // The state is kept, so what was asked of the last selection still ends as it would have
          SELECT: ({ directory }, { data, tell }) => {
            const selected = selecting(directory, data)
            tell('panel', { type: 'SELECTED', selection: selected.selection })
            return { data: { ...selected, ...begun } }
          },
          SHOW: (_event, { data, tell, raise }) => {
            tell('panel', { type: 'SELECTED', selection: data.selection })
            raise({ type: 'READ', selection: data.selection })
          },
          // One that is under way may have begun before what this follows. It is shown all the same, as this may come
          // more often than a read ends, and is followed by another. So a read has to end: what reads a repository
          // does one thing after another, and one that never does would hold up the next in there too
          READ: ({ selection }, { data, reload }) => {
            if (selection !== data.selection) return undefined
            if (data.reading !== 'no') return { data: { reading: 'again' } }
            reload('status')
            return { data: begun }
          },
          CLOSE: (_event, { tell }) => {
            tell('panel', { type: 'SELECTED', selection: null })
            return { at: 'closed', data: { directory: null } }
          },
        },
        internal: {
          CHANGED: ({ selection }, { raise }) => raise({ type: 'READ', selection }),
        },
        loads: (load) => ({
          // Another selection is read anew, and by its own session
          status: load({
            from: ['selection'],
            args: ({ selection }) => selection,
            work: (_selection, { use }) => use('session', (session) => opened(session).readStatus()),
            done: (outcome, { data, tell, reload }) => {
              const next: Reading = data.reading === 'again' ? begun : { reading: 'no', staged: [] }
              if (data.reading === 'again') reload('status')
              if (!outcome.ok) return { data: { ...next, failure: outcome.failure.message } }
              const files = { ...outcome.value, ...staged(data.staged) }
              tell('panel', { type: 'STATUS', selection: data.selection, files })
              return { data: { ...next, failure: null } }
            },
          }),
        }),
        answers: (answer) => ({
          STAGE: answer({
            prepare: ({ selection, paths }, { data, refuse }) => {
              if (selection !== data.selection) throw refuse('superseded', 'another repository was selected')
              return { selection, paths }
            },
            work: ({ paths }, { use }) => use('session', (session) => opened(session).stage(paths)),
            done: (outcome, { input, data, refuse, raise }) => {
              // Read again however it went: a stage that failed may have staged some
              raise({ type: 'READ', selection: input.selection })
              const last = input.selection === data.selection
              if (outcome.ok)
                return answered(
                  [...input.paths],
                  last ? { data: { staged: [...data.staged, ...input.paths] } } : undefined,
                )
              if (!last) return refuse('superseded', outcome.failure.message)
              // Kept, since a refusal that is thrown takes the read back with it
              return answered(refuse('failed', outcome.failure.message))
            },
          }),
          CHECK: answer({
            prepare: (_args, { data }) => data.selection,
            work: (_id, { use }) => use('session', (session) => opened(session).check()),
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
  data: {
    selection: string | null
    /** What was last read, and what was staged since. */
    files: Files
    /** The path of each file that is being staged, once for each click. */
    staging: string[]
    /**
     * Why the last click to end failed. It stays until another ends or is selected, whatever is read since: one that
     * was given up on by a state that passes it on may have staged its files all the same.
     */
    error: string | null
  }
  calls: { stage: { many: { selection: string; paths: string[] } } }
}

export const panel = net.define('panel')<PanelShape>()({
  data: { selection: null, files: {}, staging: [], error: null },
  entered: ({ tell }) => void tell('git', { type: 'SHOW' }),
  on: {
    // It may be told of one more than once: as that is selected, and because it asked as it started
    SELECTED: ({ selection }, { data }) =>
      selection === data.selection ? undefined : { data: { selection, files: {}, staging: [], error: null } },
    STATUS: ({ selection, files }, { data }) => (selection === data.selection ? { data: { files } } : undefined),
    // What was clicked is of what was on the screen: it is not of another selection, whose files may have the same
    // names, nor of the same directory selected again, by this owner or by one started since
    STAGE: ({ selection, paths }, { data, call }) => {
      if (selection !== data.selection) return undefined
      call('stage', { selection, paths })
      return { data: { staging: [...data.staging, ...paths] } }
    },
  },
  calls: ({ many }) => ({
    stage: many('code', 'STAGE', {
      done: (outcome, { input, data, tell }) => {
        if (input.selection !== data.selection) return undefined
        const staging = [...data.staging]
        for (const path of input.paths) staging.splice(staging.indexOf(path), 1)
        // One that failed may have staged some, and says nothing of any until they are read, which may fail too
        if (!outcome.ok) return { data: { staging, error: outcome.failure.message } }
        // What its owner read after it may have come before this, which then writes over it
        tell('git', { type: 'READ', selection: input.selection })
        return { data: { files: { ...data.files, ...staged(input.paths) }, staging, error: null } }
      },
    }),
  }),
})
const staged = (paths: readonly string[]): Files => Object.fromEntries(paths.map((path) => [path, true]))
/** Each file as the panel shows it: what is being staged is marked before it is, until the last click on it ends. */
export const marked = ({ files, staging }: Read<Pick<PanelShape['data'], 'files' | 'staging'>>): Files => ({
  ...files,
  ...staged(staging),
})

/** A `Git` over a table of repositories, each of whose calls is ended by whoever drives it. */
const scripted = () => {
  const log: string[] = []
  const stages: (() => void)[] = []
  let changed: ((of: Changed) => void) | undefined
  let opening: (() => void) | undefined
  let unwatching: Promise<void> | undefined
  const git: Git = {
    subscribe: async (directory) => {
      log.push(`watch ${directory}`)
      return {
        unsubscribe: async () => {
          log.push(`unwatch ${directory}`)
          await unwatching
        },
      }
    },
    repository: (directory) => {
      log.push(`open ${directory}`)
      const then = opening
      opening = undefined
      then?.()
      const files: Files = { 'a.ts': false, 'b.ts': false }
      return {
        hasWatchFailed: false,
        noteChanged: (changed) => void log.push(`note ${String(changed)}`),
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
    change: (of: Changed) => changed?.(of),
    stages,
    /** Does this as the next repository is being opened. */
    asOpening: (then: () => void) => void (opening = then),
    /** Has no watch end until what this gives is called. */
    slowly: () => {
      let end!: () => void
      unwatching = new Promise((resolve) => (end = resolve))
      return end
    },
  }
}

export const run = async (kernel: Kernel): Promise<void> => {
  const { git, log, change, stages, asOpening, slowly } = scripted()
  const h = host(kernel)
  h.start('panel', panel)
  h.start('git', owner(git), { run: '1' })
  h.start('commit', commit)
  h.start('code', code)
  const shown = () => {
    const { selection, files, staging, error } = h.read('panel')!.data as PanelShape['data']
    return { selection, files: marked({ files, staging }), staging: staging.length, error }
  }
  /** What a click says of the screen it is made on. */
  const screen = () => ({ selection: (h.read('panel')!.data as PanelShape['data']).selection })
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
    { selection: '["1",1,"/a"]', files: { 'a.ts': false, 'b.ts': false }, staging: 0, error: null },
    'and the panel shows it',
  )

  change(['a.ts'])
  await h.settled()
  equal(taken(), ['note a.ts', 'read /a'], 'what changed is forgotten, and read again')

  equal(await h.ask('git', 'CHECK'), { ok: true, value: true }, 'whoever thinks it moved asks its owner to look')
  await h.settled()
  equal(taken(), ['check /a', 'read /a'], 'and it is read once that is done')

  const first = screen()
  h.send('panel', { type: 'STAGE', ...first, paths: ['a.ts'] })
  await h.turn()
  equal(taken(), ['stage a.ts in /a'], 'a file is staged through both states that pass the ask on')
  equal(shown().files, { 'a.ts': true, 'b.ts': false }, 'and marked before it is')
  // Another repository, and the first again, while git still writes to it
  h.send('git', { type: 'SELECT', directory: '/b' })
  h.send('git', { type: 'SELECT', directory: '/a' })
  h.send('panel', { type: 'STAGE', ...first, paths: ['a.ts'] })
  equal(shown().files, {}, 'what is clicked as the first is still on the screen marks nothing in the last')
  h.send('panel', { type: 'STAGE', ...screen(), paths: ['b.ts'] })
  await h.turn()
  equal(taken(), [], 'a write that cannot be stopped is waited for, and nothing is closed or opened under it')
  equal(shown().files, { 'b.ts': true }, 'and what was marked in the first is no mark in the next')
  await staged()
  await staged()
  await h.settled()
  equal(
    shown(),
    { selection: '["1",3,"/a"]', files: { 'a.ts': false, 'b.ts': true }, staging: 0, error: null },
    'which has only its own',
  )
  const handed = ['unwatch /a', 'close /a', 'open /a', 'watch /a']
  equal(taken().slice(0, 4), handed, 'opened once the one before was closed, with none opened between them')

  const old = await h.ask('code', 'STAGE', { selection: '["1",1,"/a"]', paths: ['a.ts'] })
  equal([old.ok, taken()], [false, []], 'an ask for a selection before is refused, though it was of this directory')

  h.send('git', { type: 'CLOSE' })
  await h.settled()
  equal(taken(), ['unwatch /a', 'close /a'], 'its watch is confirmed closed before the repository is')

  h.send('git', { type: 'SELECT', directory: '/a' })
  await h.settled()
  taken()
  const end = slowly()
  h.send('git', { type: 'CLOSE' })
  equal(shown(), { selection: null, files: {}, staging: 0, error: null }, 'the panel is told that none is selected')
  const none = [
    await h.ask('git', 'STAGE', { selection: '["1",4,"/a"]', paths: ['b.ts'] }),
    await h.ask('git', 'CHECK'),
  ]
  equal(
    none.map((outcome) => outcome.ok || outcome.failure.kind),
    ['unavailable', 'unavailable'],
    'and nobody answers for it',
  )
  h.send('git', { type: 'SELECT', directory: '/b' })
  await h.turn()
  equal(taken(), ['unwatch /a'], 'one that is selected while the last still closes waits for it as any other does')
  end()
  await h.settled()
  equal(taken(), ['close /a', 'open /b', 'watch /b', 'read /b'], 'and is opened then')
  h.send('git', { type: 'CLOSE' })
  await h.settled()
  taken()

  asOpening(() => h.send('git', { type: 'SELECT', directory: '/b' }))
  h.send('git', { type: 'SELECT', directory: '/a' })
  await h.settled()
  const opened = ['open /a', 'close /a', 'open /b', 'watch /b', 'read /b']
  equal(taken(), opened, 'one that is replaced as it opens is closed again, with no watch begun')

  asOpening(() => {
    throw new Error('no such repository')
  })
  h.send('git', { type: 'SELECT', directory: '/c' })
  await h.settled()
  const failure = () => h.read('git')?.data['failure']
  ok(failure(), 'one that could not be opened says so')
  h.send('git', { type: 'SELECT', directory: '/a' })
  equal(failure(), null, 'until another is selected')
  await h.settled()
  equal(taken().slice(-3), ['open /a', 'watch /a', 'read /a'], 'which is opened, since nothing was left open')
  ok(h.idle() && h.defects().length === 0, `with nothing owed and nothing reported: ${h.defects().join()}`)
}
