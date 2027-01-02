// The forms the door takes that the contract does not have, each written out as the forms it does have. What a
// kernel is handed is a definition of the contract and nothing else: a kernel never learns that a change was a
// draft, that a hold was written as a short function or that a read was an ask.
//
//   `{ data: (draft) => ... }`   the fields the edit changed, on every handler's change
//   `hold((data, scope) => ...)` a contract hold whose release runs the cleanup returned by acquire
//   `entered: (scope) => ...`    a `setup`, whose change may be a draft's edit
//   `defer(fn)` in work          what runs sequentially, last first, when the work ends or is dropped
//   `load(to, NAME, options)`    a load whose work asks, and whose `done` is handed how the ask ended
import { type Data, type Def, noArgs, type Signal, type WorkScope } from '../contract/index.ts'
import { composedResult, withEdits, type Editing } from '../contract/result.ts'
import {
  handler,
  decorate,
  forStep,
  compositionKey,
  inspectingResult,
  outsideHandler,
  runEdit,
  type Composition,
  finalChange,
  directChange,
} from '../contract/change.ts'
import {
  adopt,
  inspectThenable,
  unobservedHold,
  wrapAcquire,
  type Then,
  type InvokeWork,
  type WorkReturn,
  type WorkValue,
} from '../contract/work.ts'
import { detachError, revocableReport } from '../contract/ports.ts'
import { edited } from './draft.ts'

type Table = Readonly<Record<string, unknown>>
type Fn = (...given: unknown[]) => unknown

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
      // Pending listeners run under the resolver. An already settled result
      // can be observed immediately from an unrelated handler instead.
      if (state.kind === 'pending') waiters.push(deliver)
      else inspectingResult(deliver)
      return next.thenable
    },
    catch<R = never>(onrejected?: ((reason: unknown) => R | PromiseLike<R>) | null): Chainable<T | R> {
      return thenable.then(undefined, onrejected)
    },
  }
  return { thenable, resolve, checked, reject }
}

// Resolve the edit once. Only the definition running the final handler
// knows which fields are local to the state the move leaves.
const settleNext = (
  gave: unknown,
  data: Data,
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
  }
  return change
}

type EditScope = { data: Data }
const answerStep = (fn: unknown, field: 'answer' | 'prepared' = 'answer'): unknown => {
  if (typeof fn !== 'function') return fn
  const run = forStep(fn as Fn, field)
  return handler(
    (value: unknown, scope: EditScope) => {
      const key = compositionKey()!
      const data = scope.data
      const gave = (fn as Fn)(value, scope)
      return inspectingResult(() =>
        composedResult(key, gave, field, (next, parent, direct) => settleNext(next, data, key, { parent, direct })),
      )
    },
    (value: unknown, scope: EditScope) => {
      const key = compositionKey()!
      const data = scope.data
      return withEdits(key, run(value, scope), (next, editing) => settleNext(next, data, key, editing))
    },
    field,
  )
}

/** A handler whose scope is the argument at `at`, whose change may be a draft's edit. */
const step = (fn: unknown, at: number): unknown => {
  if (typeof fn !== 'function') return fn
  const run = forStep(fn as Fn)
  const invoke = (given: unknown[], direct: boolean) => {
    const scope = given[at] as EditScope
    const data = scope.data
    const key = compositionKey()!
    const gave = (direct ? (fn as Fn) : run)(...given)
    if (typeof gave !== 'object' || gave === null) return gave
    return inspectingResult(() => {
      if (!direct) return settleNext(gave, data, key)
      const composition: Composition = {}
      return settleNext(gave, data, key, { direct: composition }).plain(key, composition)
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
    firstThen: Then,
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
      if (!failure) return
      const { error } = failure
      // An error can carry what was given back. Work that never ends would keep it, for an outcome nobody waits for
      failure = undefined
      reported = true
      scope.defect(error)
    }
    // An abort can precede the first registration, even the launch.
    // A cleanup added after that drain still has an outcome to fail
    // until the work and all of its pending cleanups have settled.
    let settled = false
    const failed = (threw: Threw) => {
      if (failure || reported) return
      failure = threw
      holdFailure?.(report)
    }
    const deferred = cleanups((error) => (settled ? scope.defect(error) : failed({ threw: true, error })), failed)
    const unlisten = onAbort(scope.signal, outsideHandler(deferred.run))
    const settleAll = (then: () => WorkValue): WorkReturn => {
      const p = deferred.wait()
      if (p === undefined) return then()
      return pendingWork(p.then(() => (deferred.wait() === p ? then() : checkedWork(settleAll(then)))))
    }
    type End = Exclude<ReturnType<typeof inspectThenable>, { kind: 'then' }>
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
 * A short hold spans the whole generation. Retirement can unblock an earlier update that must settle before
 * the host can schedule this hold's cleanup. The local signal also aborts on setup failure and direct release.
 */
const holdSignal = (
  hostSignal: ListenableSignal | undefined,
  revoke: () => void,
): { readonly signal: Signal; readonly abort: () => void } => {
  const Controller = (
    globalThis as {
      readonly AbortController?: new () => { signal: Signal & { readonly reason?: unknown }; abort: () => void }
    }
  ).AbortController
  let signal: Signal
  let rawAbort: () => void
  if (Controller !== undefined) {
    const controller = new Controller()
    signal = controller.signal
    rawAbort = () => {
      controller.abort()
      // Whoever keeps the signal keeps why it was aborted, and not what aborted it
      detachError(controller.signal.reason)
    }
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
    revoke()
    const detach = unlisten
    unlisten = undefined
    detach?.()
    rawAbort()
  }
  if (hostSignal !== undefined) unlisten = onAbort(hostSignal, abort)
  return { signal, abort }
}

interface ShortHeld {
  readonly abort: () => void
  readonly cleanup: (() => unknown) | undefined
}

/**
 * A short hold written as a function, turned into the contract `Hold` it is: `args` hands the state's data, `acquire`
 * runs the function with `(data, { signal, report })` on a signal that lives until the hold is let go and checks that
 * it gives a cleanup function or nothing, and `release` ensures the signal has aborted before calling the cleanup
 * and returning its result so the host waits on an asynchronous cleanup.
 */
const shortHold = (acquire: Fn): Table => ({
  // Its handle is only its own cleanup, which no work may be lent
  private: true,
  args: (data: Data) => data,
  acquire: wrapAcquire((input, hostScope, call) => {
    // Setup can fail before the host learns of it. Detach before notifying listeners.
    const { report, revoke } = revocableReport((event) => hostScope.report?.(event))
    const own = holdSignal(hostScope.retiring ?? hostScope.signal, revoke)
    const unreadable = (cause: unknown) => unobservedHold('unreadable short hold result', cause)
    const check = (value: unknown): ShortHeld => {
      if (value === undefined) return { abort: own.abort, cleanup: undefined }
      if (typeof value !== 'function') {
        throw new TypeError('a hold gives what lets go of it, a function, or nothing')
      }
      return { abort: own.abort, cleanup: value as () => unknown }
    }
    let gave: unknown
    try {
      gave = acquire(input, { signal: own.signal, report })
    } catch (error) {
      own.abort()
      throw error
    }
    const inspected = inspectThenable(gave)
    if (inspected.kind === 'threw') {
      own.abort()
      throw unreadable(inspected.error)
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
    // The adapter can settle synchronously, before the host can observe the
    // box. Include abort listeners, then expire the cause before publishing.
    const fail = (error: unknown) => {
      try {
        own.abort()
      } finally {
        call?.end()
      }
      box.reject(error)
    }
    adopt(
      inspected.target,
      inspected.fn,
      (value) => {
        let held: ShortHeld
        try {
          held = check(value)
        } catch (error) {
          return fail(error)
        }
        call?.end()
        box.checked(held)
      },
      fail,
      undefined,
      undefined,
      unreadable,
      call,
    )
    return box.thenable
  }),
  release: (held: unknown) => {
    const { abort, cleanup } = held as ShortHeld
    abort()
    return cleanup !== undefined ? cleanup() : undefined
  },
})

// Keep malformed tables and options intact for the kernel to diagnose.
export const isTable = (value: unknown): value is Table =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

type Transform = (value: unknown) => unknown

/** Only the named options are executable in this kind of declaration. */
const entry = (options: Readonly<Record<string, Transform>>): Transform => {
  const fields = Object.entries(options)
  return (raw) => {
    if (!isTable(raw)) return raw
    const made = { ...raw }
    for (const [key, transform] of fields) if (Object.hasOwn(made, key)) made[key] = transform(made[key])
    return made
  }
}

interface Adapters {
  readonly scoped: (fn: Fn, at: number) => Fn
  readonly work: (fn: Fn) => Fn
  readonly resolve: ((name: string) => string) | undefined
  readonly declare: (key: 'calls' | 'arms', name: string, options: Table) => void
}

/** Lower the detached declarations once. Scope decoration surrounds both the direct and kernel entry points. */
export const forms = (def: Def, { scoped, work, resolve, declare }: Adapters): Def => {
  const scope = (fn: unknown, at: number): unknown =>
    typeof fn === 'function' ? decorate(fn as Fn, (original) => scoped(original, at)) : fn
  const change =
    (at: number): Transform =>
    (fn) =>
      scope(step(fn, at), at)
  const answer = (fn: unknown) => scope(answerStep(fn), 1)
  const prepare = (fn: unknown) => scope(answerStep(fn, 'prepared'), 1)
  const outside = (fn: unknown) => (typeof fn === 'function' ? work(fn as Fn) : fn)
  const scopeOnly = change(0)
  const withValue = change(1)
  const phases = entry({ prepare, done: answer, work: outside })
  const task = entry({ progress: withValue, done: withValue, work: outside })
  const timer = entry({ expired: scopeOnly })
  const hold = entry({ acquired: scopeOnly, failed: withValue })
  const follow = entry({ updated: withValue })
  const follows: Record<string, unknown>[] = []

  const state = (typed: Table, path: string): Table => {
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
    const made = { ...typed }
    const entered = typed['entered']
    if (entered !== undefined) {
      delete made['entered']
      if (typeof entered !== 'function')
        throw new TypeError(`the state at '${path}' is entered with what is no function`)
      const entering = (scope: unknown): unknown => {
        const gave = (entered as Fn)(scope)
        if (typeof gave === 'function') {
          throw new TypeError(
            `the entered of the state at '${path}' gives a function: what is undone as the state is left is given by its holds`,
          )
        }
        return gave
      }
      made['setup'] = scopeOnly(entering)
    }

    if (Object.hasOwn(typed, 'exit')) made['exit'] = scope(typed['exit'], 0)

    const named = (key: string, transform: (raw: unknown, name: string) => unknown): void => {
      const table = typed[key]
      if (!isTable(table)) return
      made[key] = Object.fromEntries(Object.entries(table).map(([name, raw]) => [name, transform(raw, name)]))
    }
    named('on', withValue)
    named('internal', withValue)
    named('answers', (raw) => (typeof raw === 'function' ? answer(raw) : phases(raw)))
    named('arms', (raw, name) => {
      if (isTable(raw)) declare('arms', name, raw)
      return timer(raw)
    })
    named('calls', (raw, name) => {
      if (isTable(raw)) declare('calls', name, raw)
      return task(raw)
    })
    named('holds', (raw) => (typeof raw === 'function' ? shortHold(raw as Fn) : hold(raw)))
    named('follows', (raw) => {
      const next = follow(raw)
      if (resolve && isTable(next)) follows.push(next)
      return next
    })
    named('loads', task)
    for (const key of ['write', 'run']) if (Object.hasOwn(typed, key)) made[key] = task(typed[key])
    const states = typed['states']
    if (isTable(states)) {
      const children: [string, unknown][] = []
      for (const [name, child] of Object.entries(states)) {
        children.push([name, isTable(child) ? state(child, path === '' ? name : `${path}.${name}`) : child])
      }
      made['states'] = Object.fromEntries(children)
    }
    return made
  }

  const lowered = state(def as Table, '')
  // A resolver is user code. Run it in declaration order only after every form passed validation.
  if (resolve) {
    for (const next of follows) {
      const feature = next['feature']
      if (typeof feature === 'string') next['feature'] = resolve(feature)
    }
  }
  return lowered as Def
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
