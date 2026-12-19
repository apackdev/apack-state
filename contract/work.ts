import type { WorkScope } from './index.ts'

// Only the caller that made this invocation can reuse its thenable check.
// A synchronous value can still become pending while its cleanups run.
export type WorkReturn =
  | { readonly kind: 'value'; readonly value: unknown }
  | { readonly kind: 'pending'; readonly value: PromiseLike<unknown> }

export type InvokeWork = (input: unknown, scope: WorkScope, holdFailure?: (report: () => void) => void) => WorkReturn

// Rebuilding a definition in any compatible installation reuses the exact
// wrapper's entry point. No per-call state belongs to the signal or result.
const WORK = Symbol.for('@apackdev/state/work-entry/v1')
const shared = globalThis as { [WORK]?: WeakMap<object, InvokeWork> }
const entries = (shared[WORK] ??= new WeakMap<object, InvokeWork>())

export const workEntry = (fn: object): InvokeWork | undefined => entries.get(fn)

export function wrapWork(invoke: InvokeWork) {
  // A direct caller receives the value or hears the failure itself. Only a
  // launch can lose its outcome and needs the host to hold a fallback report.
  const direct = (input: unknown, scope: unknown) => invoke(input, scope as WorkScope).value
  entries.set(direct, invoke)
  return direct
}
