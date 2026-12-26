// How what a call outside gave is followed until it is there. A native promise reads the next `then` on the stack of
// whoever settles the last, which can be another handler's. So each link is read outside any handler and called in a
// promise job of its own.
import { adopt, inspectThenable, type Then } from '../contract/work.ts'
import type { Landed } from './index.ts'

export const later = (run: () => void): void => {
  void Promise.resolve().then(run)
}

/**
 * Lands what a thenable settles with, in the order a native promise would and with its original receiver. One that
 * never settles keeps `landed` and nothing beside it.
 */
export const whenThere = (
  { target, fn }: { readonly target: unknown; readonly fn: Then },
  landed: (how: Landed) => void,
): void => {
  const success = (value: unknown) => landed({ ok: true, value })
  const failure = (error: unknown) => landed({ ok: false, error })
  const native = Promise.prototype.then
  if (fn === native) {
    try {
      if ((target as object).constructor === Promise) {
        Reflect.apply(native, target, [success, failure])
        return
      }
    } catch (error) {
      return later(() => failure(error))
    }
  }
  later(() =>
    adopt(
      target,
      fn,
      (value) => later(() => success(value)),
      (error) => later(() => failure(error)),
      undefined,
      later,
    ),
  )
}

/** Calls this and lands what it gives or throws, in a job after this one. */
export const whenCalled = (run: () => unknown, landed: (how: Landed) => void): void => {
  let gave: unknown
  try {
    gave = run()
  } catch (error) {
    return later(() => landed({ ok: false, error }))
  }
  const read = inspectThenable(gave)
  if (read.kind === 'then') return whenThere(read, landed)
  later(() => landed(read.kind === 'threw' ? { ok: false, error: read.error } : { ok: true, value: read.value }))
}
