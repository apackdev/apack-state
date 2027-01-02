// A system, a host and the capabilities handed to jobs are collections of
// entry points. Install them as a whole, before a caller can supply arguments
// (even destructuring a handle can invoke its getter). Only use this on our
// own fresh method tables. External methods keep their receiver and are read
// lazily on the far side of the boundary.
import type { HoldScope } from './index.ts'
import { outsideHandler } from './change.ts'

// Keep forwarded methods intact. In particular the runtime and its host
// share one subscribe function, which distinguishes a binding from a facade.
const installed = new WeakSet<object>()

export function entryPoints<T extends object>(methods: T): T {
  for (const key of Object.keys(methods) as (keyof T)[]) {
    const member = methods[key]
    if (typeof member !== 'function' || installed.has(member)) continue
    const entry = outsideHandler(member as (...args: never[]) => unknown)
    installed.add(entry)
    methods[key] = entry as T[keyof T]
  }
  return methods
}

// A listener may keep report indefinitely. Give it a single removable link
// to the adapter's call, including its signals, return value and host.
export function revocableReport(forward: HoldScope['report'] | undefined) {
  const report: HoldScope['report'] = (event) => forward?.(event)
  const revoke = () => {
    forward = undefined
  }
  return { report, revoke }
}

/**
 * Has an error keep nothing but its text. An engine keeps every function an error was made under until the stack is
 * first read, and whoever is handed one can keep it for ever.
 */
export const detachError = (error: unknown): void => {
  try {
    void (error as { readonly stack?: unknown } | null | undefined)?.stack
  } catch {
    // What formats a stack is the program's to replace, and it can throw
  }
}
