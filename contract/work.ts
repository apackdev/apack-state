import type { Signal } from './index.ts'

// The default scheduler opens this slot only while calling work. A door from any
// compatible installation can tell it exactly which return already passed the
// thenable check. Never cache a decision on the caller's object across calls.
const RETURNING = Symbol.for('@apackdev/state/returning/v1')
const WRAPPED = Symbol.for('@apackdev/state/wrapped-work/v1')
const CLEANUP = Symbol.for('@apackdev/state/cleanup-failure/v1')
const shared = globalThis as {
  [RETURNING]?: WeakMap<Signal, unknown>
  [WRAPPED]?: WeakSet<object>
  [CLEANUP]?: WeakMap<Signal, (report: () => void) => void>
}
export const returning = (shared[RETURNING] ??= new WeakMap<Signal, unknown>())

// A rebuilt definition may reuse a work function from another installation.
// Only an exact wrapper already supplies defer and checks the returned value.
export const wrappedWork = (shared[WRAPPED] ??= new WeakSet<object>())

// A cleanup error can fail the work even after its signal was aborted. Let the
// host hold the fallback report until it knows that no outcome can carry it.
export const cleanupFailure = (shared[CLEANUP] ??= new WeakMap<Signal, (report: () => void) => void>())
