import { effectScope, isRef, ReactiveEffect } from 'vue'
import type { Adapter } from '../contract/ownership.ts'

import { directCapture, mirrors, rawOf } from '../contract/mirrors.ts'

// Keep at most one empty effect per installation. Construct it outside the
// caller's scope, but run the read in that scope so a watcher created in a
// proxy trap still belongs to its caller.
const empty = () => undefined
const reader = () => effectScope(true).run(() => new ReactiveEffect<unknown>(empty))!
let idle: ReactiveEffect<unknown> | undefined

// Even enumerating the keys of a reactive array subscribes the surrounding
// effect. Nested reads must never borrow the effect currently running.
export const untracked = <T>(read: () => T): T => {
  const effect = idle ?? reader()
  idle = undefined
  const initial = 'flags' in effect ? effect.flags : undefined
  const before = mirrors.effect
  mirrors.effect = effect
  effect.fn = read
  try {
    return effect.run() as T
  } finally {
    mirrors.effect = before
    effect.fn = empty
    // A trap can stop its own subscriber, which also clears its dependencies.
    // Reuse only a still-active, empty Vue 3.5 effect. Unknown layouts and
    // reads that registered any cleanup go through Vue's normal disposal.
    if (
      !idle &&
      typeof initial === 'number' &&
      'flags' in effect &&
      effect.flags === initial &&
      'deps' in effect &&
      effect.deps === undefined &&
      'cleanup' in effect &&
      effect.cleanup === undefined
    )
      idle = effect
    else effect.stop()
  }
}

/**
 * A selector may place the binding's data anywhere in its result. Give it this revision's immutable snapshot,
 * so the watcher never has to walk through the caller's objects to find that data again. A selector can also
 * capture another live view directly, or return it as a field of a record or an item of a list.
 */
export const routeProjection = <V, S>(value: V, select: (value: V) => S): S => {
  const input = rawOf(value, true)
  const slice = select((input ?? value) as V)
  if (slice === null || typeof slice !== 'object' || slice === input) return slice
  const raw = rawOf(slice, true)
  if (raw !== undefined) return raw as S

  let fields: PropertyDescriptorMap
  let array: boolean
  let proto: object | null
  try {
    array = Array.isArray(slice)
    proto = Object.getPrototypeOf(slice) as object | null
    if (!array && proto !== Object.prototype && proto !== null) return slice
    fields = untracked(() => Object.getOwnPropertyDescriptors(slice))
  } catch {
    // An opaque value (even a revoked proxy) can still be compared by identity.
    return slice
  }
  const parts = input && Object.values(Object.getOwnPropertyDescriptors(input))
  let changed = false
  let includesSnapshot = false
  const siblings: (string | symbol)[] = []
  for (const key of Reflect.ownKeys(fields)) {
    const desc = fields[key]!
    const child: unknown = desc.value
    if (child === null || typeof child !== 'object') continue
    const snapshot = rawOf(child, true)
    if (snapshot !== undefined) {
      desc.value = snapshot
      changed = true
    } else if (child === input || parts?.some((part) => part.value === child)) {
      includesSnapshot = true
    } else siblings.push(key)
  }
  // A page returned by identity is opaque, even if Vue would unwrap one of its fields.
  // Only a record combining a binding snapshot and other fields needs Vue's visible
  // sibling values (including unwrapped refs) from the same revision.
  if (!changed && !includesSnapshot) return slice
  for (const key of siblings) {
    const desc = fields[key]!
    try {
      const visible: unknown = Reflect.get(slice, key)
      if (!changed && visible !== desc.value && isRef(desc.value)) changed = true
      desc.value = visible
    } catch {
      // A sibling may itself be opaque to Vue. Keep its original descriptor.
    }
  }
  if (!changed) return slice
  const copy: object = array ? Object.setPrototypeOf([], proto) : Object.create(proto)
  return Object.defineProperties(copy, fields) as S
}

// The binding also isolates the capture walk from the sender's dependencies.
export const eventCapture: Adapter = { ...directCapture, untracked }
