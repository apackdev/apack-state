import type { Signal } from './index.ts'

// The default scheduler opens this slot only while calling work. A door from any
// compatible installation can tell it exactly which return already passed the
// thenable check. Never cache a decision on the caller's object across calls.
const RETURNING = Symbol.for('@apackdev/state/returning/v1')
const shared = globalThis as { [RETURNING]?: WeakMap<Signal, unknown> }
export const returning = (shared[RETURNING] ??= new WeakMap<Signal, unknown>())
