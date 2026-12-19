// The forms the door takes that the contract does not have, each written out as the forms it does have. What a
// kernel is handed is a definition of the contract and nothing else: a kernel never learns that a change was a
// draft, that a hold was written as a short function or that a read was an ask.
//
//   `{ data: (draft) => ... }`   the fields the edit changed, on every handler's change
//   `hold((data, scope) => ...)` a contract hold whose release runs the cleanup returned by acquire
//   `entered: (scope) => ...`    a `setup`, whose change may be a draft's edit
//   `defer(fn)` in work          what runs sequentially, last first, when the work ends or is dropped
//   `load(to, NAME, options)`    a load whose work asks, and whose `done` is handed how the ask ended
import { define, type Data, type Def, type Next, noArgs, type Signal, type WorkScope } from '../contract/index.ts'
import { composedResult, withEdits, type Editing } from '../contract/result.ts'
import {
  handler,
  forStep,
  compositionKey,
  inspectingResult,
  outsideHandler,
  runEdit,
  draftTable,
  type Composition,
  finalChange,
  directChange,
} from '../contract/change.ts'
import type { InvokeWork, WorkReturn, WorkValue } from '../contract/work.ts'
import { edited } from './draft.ts'

type Table = Readonly<Record<string, unknown>>
type Fn = (...given: unknown[]) => unknown

type Inspected =
  | WorkValue
  | { readonly kind: 'then'; readonly target: unknown; readonly fn: Fn }
  | { readonly kind: 'threw'; readonly error: unknown }

const inspectThenable = (value: unknown): Inspected => {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return { kind: 'value', value }
  }
  let fn: unknown
  try {
    fn = (value as { readonly then?: unknown }).then
  } catch (error) {
    return { kind: 'threw', error }
  }
  return typeof fn === 'function' ? { kind: 'then', target: value, fn: fn as Fn } : { kind: 'value', value }
}

/** Assimilates a Promises/A+ thenable (once-semantics, cycle detection, recursive unwrapping, catching throws from `.then`). */
const adopt = (
  target: unknown,
  thenFn: Fn,
  onFulfilled: (value: unknown) => void,
  onRejected: (error: unknown) => void,
  seen: Set<unknown> = new Set([target]),
): void => {
  // Follow synchronous resolutions in this loop. A later resolution resumes on its own stack.
  let current: Extract<Inspected, { kind: 'then' }> = { kind: 'then', target, fn: thenFn }
  for (;;) {
    let calling = true
    let done = false
    let pending: typeof current | undefined
    const resolve = (value: unknown): void => {
      if (done) return
      done = true
      if (seen.has(value)) return onRejected(new TypeError('Chaining cycle detected'))
      const next = inspectThenable(value)
      if (next.kind === 'threw') return onRejected(next.error)
      if (next.kind === 'value') return onFulfilled(next.value)
      seen.add(next.target)
      if (calling) pending = next
      else adopt(next.target, next.fn, onFulfilled, onRejected, seen)
    }
    const reject = (error: unknown): void => {
      if (done) return
      done = true
      onRejected(error)
    }
    try {
      current.fn.call(current.target, resolve, reject)
    } catch (error) {
      reject(error)
    }
    calling = false
    if (pending === undefined) return
    current = pending
  }
}

interface Chainable<T> extends PromiseLike<T> {
  then<R1 = T, R2 = never>(
    onfulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): Chainable<R1 | R2>
  catch<R = never>(onrejected?: ((reason: unknown) => R | PromiseLike<R>) | null): Chainable<T | R>
}

interface DeferredBox<T> {
  readonly thenable: Chainable<T>
  readonly resolve: (value: T | PromiseLike<T>) => void
  readonly checked: (value: T) => void
  readonly reject: (error: unknown) => void
}

/** A `Promise`-free, chainable Promises/A+ deferred so `door/` stays free of the `Promise` global. */
const deferredBox = <T>(): DeferredBox<T> => {
  type State =
    | { readonly kind: 'pending' }
    | { readonly kind: 'fulfilled'; readonly value: T }
    | { readonly kind: 'rejected'; readonly error: unknown }
  let state: State = { kind: 'pending' }
  let settled = false
  const waiters: (() => void)[] = []
  const flush = (): void => {
    while (waiters.length > 0) waiters.shift()!()
  }
  const fulfill = (value: T): void => {
    state = { kind: 'fulfilled', value }
    flush()
  }
  const fail = (error: unknown): void => {
    state = { kind: 'rejected', error }
    flush()
  }
  const checked = (value: T): void => {
    if (settled) return
    settled = true
    fulfill(value)
  }
  const resolve = (value: T | PromiseLike<T>): void => {
    if (settled) return
    settled = true
    if (value === thenable) {
      fail(new TypeError('Chaining cycle detected'))
      return
    }
    const inspected = inspectThenable(value)
    if (inspected.kind === 'threw') {
      fail(inspected.error)
      return
    }
    if (inspected.kind === 'then') {
      adopt(
        inspected.target,
        inspected.fn,
        (inner) => fulfill(inner as T),
        (error) => fail(error),
        new Set<unknown>([thenable, inspected.target]),
      )
      return
    }
    fulfill(inspected.value as T)
  }
  const reject = (error: unknown): void => {
    if (settled) return
    settled = true
    fail(error)
  }
  const thenable: Chainable<T> = {
    // oxlint-disable-next-line unicorn/no-thenable -- intentional Promise-free Promises/A+ thenable
    then<R1 = T, R2 = never>(
      onfulfilled?: ((value: T) => R1 | PromiseLike<R1>) | null,
      onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
    ): Chainable<R1 | R2> {
      const next = deferredBox<R1 | R2>()
      const deliver = (): void => {
        if (state.kind === 'fulfilled') {
          if (typeof onfulfilled !== 'function') {
            next.checked(state.value as unknown as R1)
            return
          }
          try {
            next.resolve(onfulfilled(state.value))
          } catch (error) {
            next.reject(error)
          }
          return
        }
        if (state.kind === 'rejected') {
          if (typeof onrejected !== 'function') {
            next.reject(state.error)
            return
          }
          try {
            next.resolve(onrejected(state.error))
          } catch (error) {
            next.reject(error)
          }
        }
      }
      if (state.kind === 'pending') waiters.push(deliver)
      else deliver()
      return next.thenable
    },
    catch<R = never>(onrejected?: ((reason: unknown) => R | PromiseLike<R>) | null): Chainable<T | R> {
      return thenable.then(undefined, onrejected)
    },
  }
  return { thenable, resolve, checked, reject }
}

/** The fields the states on `path` declare, read from the definition at `root`. */
const fieldsAlong = (root: Def, path: string): ReadonlySet<string> => {
  const fields = new Set<string>(Object.keys(root.data ?? {}))
  let at: Def | undefined = root
  for (const name of path === '' ? [] : path.split('.')) {
    at = at?.states?.[name]
    for (const field of Object.keys(at?.data ?? {})) fields.add(field)
  }
  return fields
}

/**
 * A change, with a draft's edit made into the fields it changed. In a move, a field of a state the move leaves is
 * edited before it is left, so it is left out. What is no change with an edit is handed on as it is, for the kernel
 * to judge.
 */
const settleNext = (
  gave: unknown,
  data: Data,
  root: Def,
  scopeKey: object,
  editing?: Editing | { parent?: object; direct: Composition },
) => {
  const composition = typeof editing === 'object' ? editing : undefined
  const change = composition ? directChange(scopeKey, gave, composition.parent) : finalChange(scopeKey, gave, true)
  if (typeof change.data === 'function') {
    if (change.envelope.proto !== Object.prototype && change.envelope.proto !== null) return change
    const edit = change.data as (draft: unknown) => unknown
    change.data = edited(
      data,
      (draft) => (typeof editing === 'function' ? editing(() => edit(draft)) : runEdit(scopeKey, () => edit(draft))),
      scopeKey,
      composition?.direct,
    )
  } else if (!draftTable(change.data)) return change
  const target: unknown = Object.getOwnPropertyDescriptor(change, 'at')?.value
  change.keep(typeof target === 'string' ? fieldsAlong(root, target) : undefined)
  return change
}

type EditScope = { data: Data }
const answerStep = (fn: unknown, root: Def, field: 'answer' | 'prepared' = 'answer'): unknown => {
  if (typeof fn !== 'function') return fn
  const run = forStep(fn as Fn, field)
  return handler(
    (value: unknown, scope: EditScope) => {
      const key = compositionKey()!
      const data = scope.data
      const gave = (fn as Fn)(value, scope)
      return inspectingResult(() =>
        composedResult(key, gave, field, (next, parent, direct) =>
          settleNext(next, data, root, key, { parent, direct }),
        ),
      )
    },
    (value: unknown, scope: EditScope) => {
      const key = compositionKey()!
      const data = scope.data
      return withEdits(key, run(value, scope), (next, editing) => settleNext(next, data, root, key, editing) as Next)
    },
    field,
  )
}

/** A handler whose scope is the argument at `at`, whose change may be a draft's edit. */
const step = (fn: unknown, at: number, root: Def): unknown => {
  if (typeof fn !== 'function') return fn
  const run = forStep(fn as Fn)
  const invoke = (given: unknown[], direct: boolean) => {
    const scope = given[at] as EditScope
    const data = scope.data
    const key = compositionKey()!
    const gave = (direct ? (fn as Fn) : run)(...given)
    if (typeof gave !== 'object' || gave === null) return gave
    return inspectingResult(() => {
      if (!direct) return settleNext(gave, data, root, key)
      const composition: Composition = {}
      return settleNext(gave, data, root, key, { direct: composition }).plain(key, composition)
    })
  }
  return handler(
    (...given: unknown[]) => invoke(given, true),
    (...given: unknown[]) => invoke(given, false),
  )
}

interface Threw {
  readonly threw: true
  readonly error: unknown
}

/**
 * A list of cleanups, run one after another, last first, once. Each cleanup is awaited before the next begins.
 * One that throws or rejects does not keep the rest from running, and the first failure is handed on once all have
 * settled (never as an unhandled rejection).
 */
const cleanups = (
  onLateError: (error: unknown) => void,
  onFailure: (failure: Threw) => void,
): {
  readonly add: (fn: unknown) => () => void
  readonly run: () => void
  readonly wait: () => Chainable<void> | undefined
} => {
  const list: (() => unknown)[] = []
  let ran = false
  let draining = false
  let pending: Chainable<void> | undefined

  const drainAsync = (
    firstTarget: unknown,
    firstThen: Fn,
    initial: Threw | undefined,
  ): Chainable<Threw | undefined> => {
    const box = deferredBox<Threw | undefined>()
    let first = initial
    draining = true
    let waiting = false
    const advance = (): void => {
      if (waiting) return
      for (;;) {
        const fn = list.pop()
        if (fn === undefined) {
          draining = false
          box.resolve(first)
          return
        }
        let result: unknown
        try {
          result = fn()
        } catch (error) {
          first ??= { threw: true, error }
          continue
        }
        const inspected = inspectThenable(result)
        if (inspected.kind === 'threw') {
          first ??= { threw: true, error: inspected.error }
          continue
        }
        if (inspected.kind === 'then') {
          waiting = true
          let syncDone = false
          let syncResumed = false
          adopt(
            inspected.target,
            inspected.fn,
            () => {
              waiting = false
              if (syncDone) advance()
              else syncResumed = true
            },
            (error) => {
              first ??= { threw: true, error }
              waiting = false
              if (syncDone) advance()
              else syncResumed = true
            },
          )
          syncDone = true
          if (syncResumed) continue
          return
        }
      }
    }
    waiting = true
    let syncDone = false
    let syncResumed = false
    adopt(
      firstTarget,
      firstThen,
      () => {
        waiting = false
        if (syncDone) advance()
        else syncResumed = true
      },
      (error) => {
        first ??= { threw: true, error }
        waiting = false
        if (syncDone) advance()
        else syncResumed = true
      },
    )
    syncDone = true
    if (syncResumed) advance()
    return box.thenable
  }

  const run = (): void => {
    if (ran) return
    ran = true
    if (list.length === 0) return
    // Reserve `pending` before running any cleanup so re-entrant work settlement during the initial sync pass
    // (or during `drainAsync`'s synchronous `adopt`) waits until the entire drain finishes.
    const gate = deferredBox<void>()
    pending = gate.thenable
    let first: Threw | undefined
    draining = true
    for (let fn = list.pop(); fn !== undefined; fn = list.pop()) {
      let result: unknown
      try {
        result = fn()
      } catch (error) {
        first ??= { threw: true, error }
        continue
      }
      const inspected = inspectThenable(result)
      if (inspected.kind === 'threw') {
        first ??= { threw: true, error: inspected.error }
        continue
      }
      if (inspected.kind === 'then') {
        const p = drainAsync(inspected.target, inspected.fn, first)
        p.then(
          (failure) => {
            if (failure) onFailure(failure)
            gate.resolve(undefined)
          },
          () => gate.resolve(undefined),
        )
        return
      }
    }
    draining = false
    if (first) onFailure(first)
    if (pending === gate.thenable) pending = undefined
    gate.resolve(undefined)
  }

  return {
    add: outsideHandler((fn) => {
      if (typeof fn !== 'function') throw new TypeError('what is deferred is a function, to run as it is let go')
      const one = (): unknown => (fn as () => unknown)()
      // One added while cleanups are draining joins the active LIFO pass
      if (draining) {
        list.push(one)
        return () => {
          const at = list.indexOf(one)
          if (at >= 0) list.splice(at, 1)
        }
      }
      // One added once all have run runs at once, chained sequentially after any prior pending cleanup.
      // Reserve `slot` and update `pending` BEFORE invoking `prev.then` / `runOne` so a nested `defer`
      // registered synchronously inside `one` chains AFTER `slot` and can never be clobbered.
      if (ran) {
        const slot = deferredBox<void>()
        const prev = pending
        pending = slot.thenable
        let cancelled = false
        const runOne = (): void => {
          if (cancelled) {
            slot.resolve(undefined)
            return
          }
          let result: unknown
          try {
            result = one()
          } catch (error) {
            onLateError(error)
            slot.resolve(undefined)
            return
          }
          const inspected = inspectThenable(result)
          if (inspected.kind === 'threw') {
            onLateError(inspected.error)
            slot.resolve(undefined)
            return
          }
          if (inspected.kind === 'then') {
            adopt(
              inspected.target,
              inspected.fn,
              () => slot.resolve(undefined),
              (error) => {
                onLateError(error)
                slot.resolve(undefined)
              },
            )
            return
          }
          slot.resolve(undefined)
        }
        if (prev !== undefined) prev.then(runOne)
        else runOne()
        return () => {
          cancelled = true
        }
      }
      list.push(one)
      return () => {
        const at = list.indexOf(one)
        if (at >= 0) list.splice(at, 1)
      }
    }),
    run,
    wait: () => pending,
  }
}

/** A nested call can finish long before the signal shared with its caller. */
const onAbort = (signal: ListenableSignal, then: () => void) => {
  // A port can delay calling the job until its owner has already stopped.
  if (signal.aborted) {
    then()
    return
  }
  const listen = signal.addEventListener
  if (typeof listen !== 'function') return
  listen.call(signal, 'abort', then, { once: true })
  return () => signal.removeEventListener?.('abort', then)
}

// Only direct callers and injected schedulers read value. Deliver what was
// already inspected to their callback without resolving the raw object again.
export const pendingWork = (pending: PromiseLike<WorkValue>): WorkReturn => ({
  kind: 'pending',
  pending,
  get value() {
    const box = deferredBox<unknown>()
    pending.then((result) => box.checked(result.value), box.reject)
    return box.thenable
  },
})

const checkedWork = (result: WorkReturn): WorkValue | PromiseLike<WorkValue> =>
  result.kind === 'value' ? result : result.pending

/**
 * Run each invocation's cleanups last first, awaiting each in turn when work ends or is dropped.
 * The first cleanup failure reaches the caller once every cleanup has settled. On a launch,
 * the host can report that failure if its outcome loses its consumer.
 */
export const deferring =
  (fn: Fn): InvokeWork =>
  (input, scope, holdFailure) => {
    // An asker's departure aborts the signal but may still leave done active.
    // Keep the first failure available to that outcome, whoever began the drain.
    let failure: Threw | undefined
    let reported = false
    const report = (): void => {
      if (!failure || reported) return
      reported = true
      scope.defect(failure.error)
    }
    // An abort can precede the first registration, even the launch.
    // A cleanup added after that drain still has an outcome to fail
    // until the work and all of its pending cleanups have settled.
    let settled = false
    const failed = (threw: Threw) => {
      if (failure) return
      failure = threw
      holdFailure?.(report)
    }
    const deferred = cleanups((error) => (settled ? scope.defect(error) : failed({ threw: true, error })), failed)
    const unlisten = onAbort(scope.signal, deferred.run)
    const settleAll = (then: () => WorkValue): WorkReturn => {
      const p = deferred.wait()
      if (p === undefined) return then()
      return pendingWork(p.then(() => (deferred.wait() === p ? then() : checkedWork(settleAll(then)))))
    }
    type End = Exclude<Inspected, { kind: 'then' }>
    const finish = (result: End): WorkReturn => {
      deferred.run()
      unlisten?.()
      return settleAll(() => {
        settled = true
        if (result.kind === 'threw') {
          // The work's own failure already occupies its outcome.
          report()
          throw result.error
        }
        if (failure) throw failure.error
        return result
      })
    }
    let gave: unknown
    try {
      gave = fn(input, { ...scope, defer: deferred.add })
    } catch (error) {
      return finish({ kind: 'threw', error })
    }
    const inspected = inspectThenable(gave)
    if (inspected.kind !== 'then') return finish(inspected)
    const box = deferredBox<WorkValue>()
    const complete = (result: End) => {
      try {
        box.resolve(checkedWork(finish(result)))
      } catch (error) {
        box.reject(error)
      }
    }
    adopt(
      inspected.target,
      inspected.fn,
      (value) => complete({ kind: 'value', value }),
      (error) => complete({ kind: 'threw', error }),
    )
    return pendingWork(box.thenable)
  }

type ListenableSignal = Signal & {
  readonly addEventListener?: (type: 'abort', listener: () => void, options?: { once: boolean }) => void
  readonly removeEventListener?: (type: 'abort', listener: () => void) => void
}

/**
 * A short hold's own signal, linked to the host's acquire signal so leaving while acquiring aborts immediately, and
 * kept alive until `abort()` runs on release, close, or acquire failure — aborting once and never twice.
 */
const holdSignal = (
  hostSignal: ListenableSignal | undefined,
): { readonly signal: Signal; readonly abort: () => void } => {
  const Controller = (globalThis as { readonly AbortController?: new () => { signal: Signal; abort: () => void } })
    .AbortController
  let signal: Signal
  let rawAbort: () => void
  if (Controller !== undefined) {
    const controller = new Controller()
    signal = controller.signal
    rawAbort = () => controller.abort()
  } else {
    const fallback = { aborted: false }
    signal = fallback
    rawAbort = () => void (fallback.aborted = true)
  }
  let aborted = false
  let unlisten: (() => void) | undefined
  const abort = (): void => {
    if (aborted) return
    aborted = true
    const detach = unlisten
    unlisten = undefined
    detach?.()
    rawAbort()
  }
  if (hostSignal !== undefined) {
    if (hostSignal.aborted) {
      abort()
    } else if (typeof hostSignal.addEventListener === 'function') {
      hostSignal.addEventListener('abort', abort)
      unlisten = () => hostSignal.removeEventListener?.('abort', abort)
    }
  }
  return { signal, abort }
}

interface ShortHeld {
  readonly abort: () => void
  readonly cleanup: (() => unknown) | undefined
}

/**
 * A short hold written as a function, turned into the contract `Hold` it is: `args` hands the state's data, `acquire`
 * runs the function with `(data, { signal, report })` on a signal that lives until the hold is let go and checks that
 * it gives a cleanup function or nothing, and `release` aborts that signal once before calling the returned cleanup
 * and returning its result so the host waits on an asynchronous cleanup.
 */
const shortHold = (acquire: Fn): Table => ({
  args: (data: Data) => data,
  acquire: (input: unknown, scope: unknown): unknown => {
    const hostScope = scope as { readonly signal?: ListenableSignal; readonly report: unknown }
    const own = holdSignal(hostScope.signal)
    const check = (value: unknown): ShortHeld => {
      if (value === undefined) return { abort: own.abort, cleanup: undefined }
      if (typeof value !== 'function') {
        throw new TypeError('a hold gives what lets go of it, a function, or nothing')
      }
      return { abort: own.abort, cleanup: value as () => unknown }
    }
    let gave: unknown
    try {
      gave = acquire(input, { signal: own.signal, report: hostScope.report })
    } catch (error) {
      own.abort()
      throw error
    }
    const inspected = inspectThenable(gave)
    if (inspected.kind === 'threw') {
      own.abort()
      throw inspected.error
    }
    if (inspected.kind === 'value') {
      try {
        return check(inspected.value)
      } catch (error) {
        own.abort()
        throw error
      }
    }
    const box = deferredBox<ShortHeld>()
    adopt(
      inspected.target,
      inspected.fn,
      (value) => {
        try {
          box.resolve(check(value))
        } catch (error) {
          own.abort()
          box.reject(error)
        }
      },
      (error) => {
        own.abort()
        box.reject(error)
      },
    )
    return box.thenable
  },
  release: (held: unknown) => {
    const { abort, cleanup } = held as ShortHeld
    abort()
    return cleanup !== undefined ? cleanup() : undefined
  },
})

/** What the door adds to a state at `path` and the states inside it, under the root `root`. */
const formsOf = (typed: Table, path: string, root: Def): Table => {
  const made: Record<string, unknown> = { ...typed }
  const handlers = (key: string): void => {
    const table = typed[key]
    if (table === null || typeof table !== 'object') return
    made[key] = Object.fromEntries(Object.entries(table as Table).map(([type, fn]) => [type, step(fn, 1, root)]))
  }
  handlers('on')
  handlers('internal')

  if ('setup' in typed) {
    throw new TypeError(
      `the state at '${path}' has a setup: what it does as it is entered is its entered, and what it holds outside its holds`,
    )
  }
  if ('effect' in typed) {
    throw new TypeError(`the state at '${path}' has an effect: what it holds outside is its holds`)
  }
  if ('invariants' in typed) {
    throw new TypeError(`the state at '${path}' has invariants: invariants were removed from the door`)
  }
  const entered = typed['entered']
  if (entered !== undefined) {
    delete made['entered']
    if (typeof entered !== 'function') throw new TypeError(`the state at '${path}' is entered with what is no function`)
    const entering = (scope: unknown): unknown => {
      const gave = (entered as Fn)(scope)
      if (typeof gave === 'function') {
        throw new TypeError(
          `the entered of the state at '${path}' gives a function: what is undone as the state is left is given by its holds`,
        )
      }
      return gave
    }
    made['setup'] = step(entering, 0, root)
  }

  const answers = typed['answers']
  if (answers !== null && typeof answers === 'object') {
    made['answers'] = Object.fromEntries(
      Object.entries(answers as Table).map(([name, entry]) => {
        if (typeof entry === 'function') return [name, answerStep(entry, root)]
        if (entry === null || typeof entry !== 'object') return [name, entry]
        const phases = entry as Table
        return [
          name,
          {
            ...phases,
            ...('prepare' in phases ? { prepare: answerStep(phases['prepare'], root, 'prepared') } : {}),
            ...('done' in phases ? { done: answerStep(phases['done'], root) } : {}),
          },
        ]
      }),
    )
  }

  /** Each entry of a table, with its handlers' changes made plain. */
  const entries = (key: string, steps: Readonly<Record<string, number>>): void => {
    const table = typed[key]
    if (table === null || typeof table !== 'object') return
    made[key] = Object.fromEntries(
      Object.entries(table as Table).map(([name, entry]) => [
        name,
        key === 'holds' && typeof entry === 'function' ? shortHold(entry as Fn) : one(entry, steps),
      ]),
    )
  }
  const one = (entry: unknown, steps: Readonly<Record<string, number>>): unknown => {
    if (entry === null || typeof entry !== 'object') return entry
    const own: Record<string, unknown> = { ...(entry as Table) }
    for (const [key, at] of Object.entries(steps)) if (key in own) own[key] = step(own[key], at, root)
    return own
  }
  entries('arms', { expired: 0 })
  entries('calls', { progress: 1, done: 1 })
  entries('holds', { acquired: 0, failed: 1 })
  entries('follows', { updated: 1 })
  entries('loads', { progress: 1, done: 1 })
  for (const key of ['write', 'run']) if (key in typed) made[key] = one(typed[key], { progress: 1, done: 1 })

  const states = typed['states']
  if (states !== null && typeof states === 'object') {
    made['states'] = Object.fromEntries(
      Object.entries(states as Table).map(([name, state]) => [
        name,
        state !== null && typeof state === 'object'
          ? formsOf(state as Table, path === '' ? name : `${path}.${name}`, root)
          : state,
      ]),
    )
  }
  return made
}

/** A definition with every form the door takes written as the contract's. */
export const forms = (def: Def): Def => {
  // Draft filtering may need the declared fields long after a start. Its closure must
  // never need to enumerate the caller's (possibly revoked) default data again.
  const declarations = define(def)
  return formsOf(declarations as Table, '', declarations) as Def
}

/**
 * A load whose work asks `name` of `to`, given what `args` makes, and whose `done` is handed how the ask ended. Work
 * that failed, as one whose name `resolve` refused does, ended the ask as failed. What the answer reports while it
 * is worked out is the load's progress. The rest of what it is given, how often it is read again among it, is the
 * load's as it is.
 */
export const askLoad = (to: unknown, name: string, options: Table): Table => {
  const { done, progress, ...rest } = options
  // One whose `args` is no function, left out or written `undefined`, asks with `{}`, as every form that has none does
  const given = noArgs(options['args']) ? (): unknown => ({}) : (input: unknown): unknown => input
  return {
    ...rest,
    work: (input: unknown, scope: WorkScope) =>
      progress === undefined
        ? scope.ask(to as string, name, given(input))
        : scope.ask(to as string, name, given(input), (updates) => {
            for (const update of updates) scope.progress(update)
          }),
    // What is no function is handed on as it is, for the kernel to refuse
    done:
      typeof done === 'function'
        ? (outcome: { readonly ok: boolean; readonly value?: unknown; readonly failure?: unknown }, scope: unknown) =>
            (done as Fn)(outcome.ok ? outcome.value : { ok: false, failure: outcome.failure }, scope)
        : done,
    ...(progress === undefined ? {} : { progress }),
  }
}
