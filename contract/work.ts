import type { Acquire, AcquireScope, WorkScope } from './index.ts'
import { outsideHandler } from './change.ts'

// Only the caller that made this invocation can reuse its thenable check.
// A synchronous value can still become pending while its cleanups run. Keep
// that value boxed through every internal then, exposing it only to a caller.
export type WorkValue = { readonly kind: 'value'; readonly value: unknown }
export type WorkReturn =
  | WorkValue
  | { readonly kind: 'pending'; readonly pending: PromiseLike<WorkValue>; readonly value: PromiseLike<unknown> }

/** Given a cleanup that failed, and what reports it as a defect, once however often it is called. */
export type HoldFailure = (report: () => void, error: unknown) => void
export type InvokeWork = (input: unknown, scope: WorkScope, holdFailure?: HoldFailure) => WorkReturn

// Rebuilding a definition in any compatible installation reuses the exact
// wrapper's entry point. No per-call state belongs to the signal or result.
const WORK = Symbol.for('@apackdev/state/work-entry/v2')
const shared = globalThis as { [WORK]?: WeakMap<object, InvokeWork> }
const entries = (shared[WORK] ??= new WeakMap<object, InvokeWork>())

export const workEntry = (fn: object): InvokeWork | undefined => entries.get(fn)

export function wrapWork(invoke: InvokeWork) {
  // A direct caller receives the value or hears the failure itself. Only a
  // launch can lose its outcome and needs the host to hold a fallback report.
  const direct = outsideHandler((input: unknown, scope: unknown) => invoke(input, scope as WorkScope).value)
  entries.set(direct, invoke)
  return direct
}

// A short hold observes its setup before the host sees the resulting cleanup.
// Only the host launching this exact function can supply its call context.
// Direct calls and ordinary acquire functions keep the two-argument contract.
export interface ResourceInvocation {
  run<T>(invoke: () => T): T
  end(): void
}
type InvokeAcquire = (input: unknown, scope: AcquireScope, call?: ResourceInvocation) => unknown
const ACQUIRE = Symbol.for('@apackdev/state/acquire-entry/v1')
const registry = globalThis as { [ACQUIRE]?: WeakMap<Acquire, InvokeAcquire> }
const acquisitions = (registry[ACQUIRE] ??= new WeakMap<Acquire, InvokeAcquire>())

export function wrapAcquire(invoke: InvokeAcquire): Acquire {
  const direct: Acquire = (input, scope) => invoke(input, scope)
  acquisitions.set(direct, invoke)
  return direct
}
export const acquireEntry = (fn: Acquire): InvokeAcquire | undefined => acquisitions.get(fn)

export const unobservedHold = (message: string, cause: unknown) =>
  Object.assign(new Error(message, { cause }), { code: 'HOLD_RELEASE_UNCONFIRMED' })

export type Then = (resolve: (value: unknown) => void, reject: (error: unknown) => void) => unknown

type Inspected =
  | WorkValue
  | { readonly kind: 'then'; readonly target: unknown; readonly fn: Then }
  | { readonly kind: 'threw'; readonly error: unknown }

export const inspectThenable = (value: unknown): Inspected => {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return { kind: 'value', value }
  }
  let fn: unknown
  try {
    fn = (value as { readonly then?: unknown }).then
  } catch (error) {
    return { kind: 'threw', error }
  }
  return typeof fn === 'function' ? { kind: 'then', target: value, fn: fn as Then } : { kind: 'value', value }
}

// Resolution can resume on an unrelated stack. Restore the issuing call for
// the entire continuation, including nested adoption and failed setup cleanup.
function continuation(call: ResourceInvocation | undefined, resume: (value: unknown) => void) {
  return call ? (value: unknown) => call.run(() => resume(value)) : resume
}

/** Assimilates a Promises/A+ thenable (once-semantics, cycle detection, recursive unwrapping, catching throws from `.then`). */
export const adopt = outsideHandler(
  (
    target: unknown,
    thenFn: Then,
    onFulfilled: (value: unknown) => void,
    onRejected: (error: unknown) => void,
    seen: Set<unknown> = new Set([target]),
    later?: (run: () => void) => void,
    // A resource can have been obtained even when inspecting its then field or
    // installing observers throws. Preserve explicit rejection separately.
    inspectionFailure?: (error: unknown) => unknown,
    call?: ResourceInvocation,
  ): void => {
    // The door may follow synchronous resolutions on this stack. The host schedules
    // each then call in a separate promise job, still reading then at resolution.
    let current: Extract<Inspected, { kind: 'then' }> = { kind: 'then', target, fn: thenFn }
    for (;;) {
      let calling = true
      let done = false
      let pending: typeof current | undefined
      // Either callback may resume on a different handler's stack. Suspend that
      // invocation before even reading the next thenable or draining cleanups.
      const resolve = continuation(call, (value: unknown): void => {
        if (done) return
        done = true
        const next = inspectThenable(value)
        if (next.kind === 'threw') return onRejected(inspectionFailure ? inspectionFailure(next.error) : next.error)
        if (next.kind === 'value') return onFulfilled(next.value)
        // A task can remove its then method and resolve to its own handle.
        // Only another callable link can close a cycle.
        if (seen.has(next.target)) {
          // The observer detected a broken resolution chain. No adapter
          // rejected the operation or confirmed it had unwound its setup.
          const cycle = new TypeError('Chaining cycle detected')
          return onRejected(inspectionFailure ? inspectionFailure(cycle) : cycle)
        }
        seen.add(next.target)
        if (later)
          later(() => adopt(next.target, next.fn, onFulfilled, onRejected, seen, later, inspectionFailure, call))
        else if (calling) pending = next
        else adopt(next.target, next.fn, onFulfilled, onRejected, seen, undefined, inspectionFailure, call)
      })
      const reject = continuation(call, (error: unknown): void => {
        if (done) return
        done = true
        onRejected(error)
      })
      try {
        Reflect.apply(current.fn, current.target, [outsideHandler(resolve), outsideHandler(reject)])
      } catch (error) {
        if (!done) reject(inspectionFailure ? inspectionFailure(error) : error)
      }
      calling = false
      if (pending === undefined) return
      current = pending
    }
  },
)
