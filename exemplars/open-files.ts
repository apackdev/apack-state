// apack 1b6afd4107, code/be/services/open-file-watcher.ts. OPEN, CLOSE and inode changes there reach
// into a module map to add and unwatch. CHECK reads independently of CHECK_ALL. Here only the hold
// touches the watcher, and every source of stats shares one ordering per open path.
import type { Kernel, Signal } from '../contract/index.ts'
import { prepared, state, type Read } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

type Signature = { inode: number; mtimeMs: number; size: number } | null
type Watched = Record<string, number>
// Each OPEN captures a distinct plain object. Reusing this definition in a second
// owner cannot join or cancel the first owner's scan, even at the same path and revision.
type Opening = { path: string }
type File = {
  opening: Opening
  openedAs: string
  request: number
  signature?: Signature
  failure?: string
  uncertain?: true
  changed: boolean
}
type Files = Record<string, File>
type Ticket = { opening: Opening; revision: number; request: number }
type Sample = { signature: Signature; baseline?: Signature } | { failure: string }

interface Watcher {
  /** Resolves only when the path is covered, even if the underlying add returned sooner. */
  add(path: string): Promise<void>
  /** Idempotent even when a previous add or unwatch failed after changing coverage. */
  unwatch(path: string): void | Promise<void>
  close(): void | Promise<void>
}

interface Disk {
  /** A pure resolver relative to this owner's fixed root. */
  resolve(name: string): string
  watch(changed: (path: string) => void): Watcher
  /** null means absent. Other failures leave the previous signature intact. */
  stat(path: string): Signature | Promise<Signature>
}

// A resolver may return any string, including a name inherited from Object.prototype.
const own = <T>(table: Readonly<Record<string, T>>, path: string) =>
  Object.hasOwn(table, path) ? table[path] : undefined

// Keep the physical state of this one watcher. A cancelled update may have armed only some paths.
const synchronize = (watcher: Watcher, armed: (path: string, revision: number) => void) => {
  // A rejection can follow a physical change. Clear uncertain paths before trusting coverage again.
  const current = new Map<string, number | null>()
  return async (wanted: Read<Watched>, signal: Signal) => {
    for (const [path, revision] of current) {
      if (signal.aborted) return
      if (revision !== null && own(wanted, path) === revision) continue
      current.set(path, null)
      await watcher.unwatch(path)
      current.delete(path)
    }
    for (const [path, revision] of Object.entries(wanted)) {
      if (signal.aborted) return
      if (current.has(path)) continue
      current.set(path, null)
      await watcher.add(path)
      current.set(path, revision)
      armed(path, revision)
    }
  }
}

// Even a null-prototype object or throwing conversion must not hide a teardown failure.
const describe = (error: unknown): string => {
  try {
    return String(error)
  } catch {
    return 'an unreadable error'
  }
}

// Only work joins the physical reads. A new request during a stat needs a *later* sample. All such
// requests share one trailing scan. Closing forgets both and settles callers without waiting on disk.
const scans = (disk: Disk) => {
  type Result = Promise<Sample | undefined>
  type Batch = { revision: number; active: Result; trailing?: Result; cancel: () => void }
  // null permanently closes this opening, including any jobs still queued by the scheduler.
  const pending = new WeakMap<Opening, Batch | null>()
  // The opening stat can finish after a hint has requested a trailing scan. Keep its
  // signature for comparison only. The latest ticket still owns the whole decision.
  const baseline = new WeakMap<Opening, Signature>()
  const sample = async (path: string): Promise<Sample> => {
    try {
      return { signature: await disk.stat(path) }
    } catch (error) {
      return { failure: describe(error) }
    }
  }
  const forget = (opening: Opening) => {
    const batch = pending.get(opening)
    pending.set(opening, null)
    baseline.delete(opening)
    batch?.cancel()
  }
  const read = (ticket: Ticket): Result => {
    const { opening, revision } = ticket
    const batch = pending.get(opening)
    if (batch === null) return Promise.resolve(undefined)
    if (batch) {
      if (batch.revision > revision) return Promise.resolve(undefined)
      if (batch.revision === revision) {
        return (batch.trailing ??= batch.active.then((result) => result && read(ticket)))
      }
      // A rearm cancels the previous scan but keeps the opening live.
      batch.cancel()
    }
    let cancel!: () => void
    const closed = new Promise<undefined>((done) => {
      cancel = () => done(undefined)
    })
    const active = Promise.race([sample(opening.path), closed]).then((result) => {
      if (pending.get(opening)?.active !== active) return undefined
      pending.delete(opening)
      if (result && 'signature' in result) {
        if (ticket.request === 1) baseline.set(opening, result.signature && { ...result.signature })
        else if (baseline.has(opening)) return { ...result, baseline: baseline.get(opening)! }
      }
      return result
    })
    pending.set(opening, { revision, active, cancel })
    return active
  }
  return { read, forget }
}

type Change = { path: string; changeType: 'add' | 'change' | 'unlink'; mtimeMs: number }
type Shape = {
  data: { next: number; watched: Watched; files: Files; watchFailure: string | null }
  calls: { read: { each: Ticket }; forget: { many: Opening } }
  reports: { type: 'FILE_CHANGED'; change: Change }
}
type Events =
  | { type: 'OPEN'; path: string }
  | { type: 'CLOSE'; path: string }
  | { type: 'REOPEN'; path: string }
  | { type: 'CHECK_ALL' }
type Raised =
  | { type: 'FS_EVENT'; path: string; revision?: number }
  | { type: 'SAMPLED'; ticket: Ticket; result: Sample }
type Asks = { CHECK: { answer: undefined } }

const issue = (data: Read<Shape['data']>, paths = Object.keys(data.watched)) => {
  const files = { ...data.files }
  const tickets = paths.map((path) => {
    const file = own(files, path)!
    const request = file.request + 1
    files[path] = { ...file, request }
    return { opening: file.opening, request, revision: own(data.watched, path)! }
  })
  return { tickets, files }
}

export const openFiles = (disk: Disk, initial: readonly string[] = []) => {
  const { read, forget } = scans(disk)
  return state<Shape, Events, Asks, Raised>()({
    data: { next: 0, watched: {}, files: {}, watchFailure: null },
    entered: ({ raise }) => {
      for (const path of initial) raise({ type: 'OPEN', path })
    },
    holds: (hold) => ({
      watcher: hold({
        from: ['watched'],
        args: (data) => data.watched,
        acquire: async (wanted, { signal, report, retiring }) => {
          const watcher = disk.watch((path) => {
            if (!retiring.aborted) report({ type: 'FS_EVENT', path })
          })
          const sync = synchronize(watcher, (path, revision) => report({ type: 'FS_EVENT', path, revision }))
          try {
            await sync(wanted, signal)
            return { sync, close: () => watcher.close() }
          } catch (cause) {
            try {
              await watcher.close()
            } catch (error) {
              throw Object.assign(new Error(`${describe(cause)}. Cleanup failed with ${describe(error)}`, { cause }), {
                code: 'HOLD_RELEASE_UNCONFIRMED',
              })
            }
            throw cause
          }
        },
        update: (watcher, wanted, { signal }) => watcher.sync(wanted, signal),
        release: (watcher) => watcher.close(),
        acquired: () => ({ data: { watchFailure: null } }),
        failed: (failure) => ({ data: { watchFailure: failure.message } }),
      }),
    }),
    on: {
      OPEN: ({ path: openedAs }, { data, call }) => {
        const path = disk.resolve(openedAs)
        const file = own(data.files, path)
        if (file) return { data: { files: { ...data.files, [path]: { ...file, openedAs } } } }
        const revision = data.next + 1
        const opening = { path }
        call('read', path, { opening, revision, request: 1 })
        return {
          data: {
            next: revision,
            watched: { ...data.watched, [path]: revision },
            files: { ...data.files, [path]: { opening, openedAs, request: 1, changed: false } },
          },
        }
      },
      CLOSE: ({ path: name }, { data, cancel, call }) => {
        const path = disk.resolve(name)
        if (!Object.hasOwn(data.watched, path) || !Object.hasOwn(data.files, path)) return
        const { [path]: _, ...watched } = data.watched
        const { [path]: closed, ...files } = data.files
        cancel('read', path)
        call('forget', closed!.opening)
        return { data: { watched, files } }
      },
      REOPEN: ({ path }, { raise }) => {
        raise({ type: 'CLOSE', path })
        raise({ type: 'OPEN', path })
      },
      CHECK_ALL: (_event, { data, call }) => {
        const { tickets, files } = issue(data)
        for (const ticket of tickets) call('read', ticket.opening.path, ticket)
        return { data: { files } }
      },
    },
    answers: (answer) => ({
      CHECK: answer({
        prepare: (_args, { data }) => {
          const { tickets, files } = issue(data)
          return prepared(tickets, { data: { files } })
        },
        work: (tickets: Ticket[]) => Promise.all(tickets.map(read)),
        done: (outcome, { input, raise }) => {
          if (!outcome.ok) throw new Error(outcome.failure.message)
          outcome.value.forEach((result, index) => {
            if (result) raise({ type: 'SAMPLED', ticket: input[index]!, result })
          })
          return undefined
        },
      }),
    }),
    calls: ({ each, many }) => ({
      forget: many({ work: forget }),
      read: each({
        whenPending: 'restart',
        // A queued call may start after CLOSE but before its forget job.
        work: (ticket, { signal }) => (signal.aborted ? undefined : read(ticket)),
        done: (outcome, { input, raise }) => {
          if (outcome.ok && outcome.value) raise({ type: 'SAMPLED', ticket: input, result: outcome.value })
        },
      }),
    }),
    internal: {
      FS_EVENT: ({ path, revision }, { data, call }) => {
        const file = own(data.files, path)
        if (!file || (revision !== undefined && own(data.watched, path) !== revision)) return
        const { tickets, files } = issue(data, [path])
        // A native hint before the first signature can mean the inode was replaced
        // before either stat sampled it. Only the latest successful read may rearm.
        if (revision === undefined && file.signature === undefined)
          files[path] = { ...own(files, path)!, uncertain: true }
        call('read', path, tickets[0]!)
        return { data: { files } }
      },
      SAMPLED: ({ ticket: { opening, request, revision }, result }, { data, report, now }) => {
        const { path } = opening
        const file = own(data.files, path)
        if (own(data.watched, path) !== revision || file?.opening !== opening || file.request !== request) return
        if ('failure' in result)
          return { data: { files: { ...data.files, [path]: { ...file, failure: result.failure } } } }
        const { signature: before = result.baseline, openedAs } = file
        const { signature } = result
        const changed =
          before !== undefined &&
          (before?.inode !== signature?.inode ||
            before?.mtimeMs !== signature?.mtimeMs ||
            before?.size !== signature?.size)
        const files = {
          ...data.files,
          [path]: { opening, openedAs, request, signature, changed: changed || file.changed },
        }
        if (changed)
          report({
            type: 'FILE_CHANGED',
            change: {
              path: openedAs,
              mtimeMs: signature?.mtimeMs ?? now,
              changeType: signature === null ? 'unlink' : before === null ? 'add' : 'change',
            },
          })
        const replaced = changed && before?.inode !== signature?.inode
        if (!signature || (!file.uncertain && !replaced)) return { data: { files } }
        const next = data.next + 1
        return { data: { files, next, watched: { ...data.watched, [path]: next } } }
      },
    },
  })
}

export const run = async (kernel: Kernel): Promise<void> => {
  const h = host(kernel)
  const a = '/repo/a.ts'
  const b = '/repo/b.ts'
  const live = new Set<string>()
  const added: string[] = []
  let watches = 0
  let closes = 0
  let inode = 1
  let hint!: (path: string) => void
  let resume!: () => void
  const pause = () =>
    new Promise<void>((done) => {
      resume = done
    })
  let arming = pause()
  const files = openFiles(
    {
      resolve: (name) => '/repo/' + name.replace(/^\.\//, ''),
      stat: (path) => ({ inode: path === a ? inode : 10, mtimeMs: 0, size: 1 }),
      watch: (changed) => {
        ok(h.read('files'), 'it is acquired once the step that enters the state is kept')
        watches++
        hint = changed
        return {
          add: async (path) => {
            added.push(path)
            await arming
            ok(!live.has(path), 'the old descriptor has been unwatched')
            live.add(path)
          },
          unwatch: (path) => {
            live.delete(path)
          },
          close: () => {
            closes++
            live.clear()
          },
        }
      },
    },
    ['a.ts'],
  )
  const watched = () => h.read('files')?.data['watched']
  const updates = () => h.outputs.filter((output) => output.kind === 'update').length
  h.start('files', files)
  await h.turn()
  equal(added, [a], 'first sync includes paths opened on entry')
  h.send('files', { type: 'OPEN', path: 'b.ts' })
  equal([watches, updates(), [...live]], [1, 0, []], 'a delayed acquire is allowed to finish')
  resume()
  await h.settled()
  equal([[...live], watched(), updates()], [[a, b], { [a]: 1, [b]: 2 }, 1], 'sync catches up on that watcher')
  h.send('files', { type: 'OPEN', path: './a.ts' })
  hint(b)
  await h.settled()
  equal(updates(), 1, 'a presentation name and a read leave the selection alone')

  arming = pause()
  inode = 2
  hint(a)
  await h.turn()
  equal([watched(), [...live]], [{ [a]: 3, [b]: 2 }, [b]], 'a new inode needs a fresh descriptor')
  inode = 3
  hint(a)
  await h.turn()
  equal([watched(), updates()], [{ [a]: 4, [b]: 2 }, 2], 'another external change is independent even during rearming')
  resume()
  await h.settled()
  hint(a)
  hint(a)
  await h.settled()
  equal([added, [...live], updates()], [[a, b, a, a], [b, a], 3], 'one rearm per replacement, none for duplicate hints')
  h.send('files', { type: 'REOPEN', path: 'a.ts' })
  await h.settled()
  equal([watched(), updates()], [{ [a]: 5, [b]: 2 }, 4], 'even a same-step close and reopen gets a fresh revision')

  arming = pause()
  h.send('files', { type: 'REOPEN', path: 'b.ts' })
  await h.turn()
  h.stop('files')
  await h.turn()
  equal([[...live], closes], [[a], 0], 'shutdown waits for an update that already unarmed one file')
  resume()
  await h.settled()
  equal([watches, closes, [...live]], [1, 1, []], 'one watcher and one close, including the late addition')
  const before = h.outputs.length
  hint(a)
  equal(h.outputs.length, before, 'no report after retirement')
  ok(h.idle() && h.defects().length === 0, 'no circle and no outstanding operations')
}
