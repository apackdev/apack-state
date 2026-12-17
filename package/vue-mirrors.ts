import { effectScope, isRef, ReactiveEffect } from 'vue'
import type { Adapter } from '../contract/ownership.ts'

/** Maps any reactive mirror proxy back to its current frozen kernel object for sends and route projections. */
export const mirrorRaw = new WeakMap<object, (track: boolean) => object>()
export const mirrorKey = Symbol('mirror')

// Even enumerating the keys of a reactive array subscribes the surrounding effect.
// Isolate that bookkeeping, then release its dependencies even if a proxy throws.
const untracked = <T>(read: () => T): T => {
  const scope = effectScope(true)
  try {
    return scope.run(() => new ReactiveEffect(read).run())!
  } finally {
    scope.stop()
  }
}

// Vue wrappers forward property descriptors, even with a user field called __v_raw. A private
// descriptor lets us find our own mirrors without asking an arbitrary event proxy for Vue metadata.
const rawOf = (value: unknown, track: boolean): object | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  const direct = mirrorRaw.get(value)
  if (direct) return direct(track)
  let key: unknown
  try {
    key = Object.getOwnPropertyDescriptor(value, mirrorKey)?.value
  } catch {
    // Proxies may refuse unknown symbols. Their own event fields are still checked below.
    return undefined
  }
  return key !== null && typeof key === 'object' ? mirrorRaw.get(key)?.(track) : undefined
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

// Most mirrors are known directly. A transparent wrapper can hide that identity, but
// enumerating it also enumerates its mirror. Verify the private descriptor only when a
// mirror participated in this key read. A trap may have enumerated an unrelated mirror.
let enumeration = 0
export function mirrorKeys(keys: (string | symbol)[]) {
  enumeration++
  return keys
}
export const eventCapture: Adapter = {
  keys(value) {
    const before = enumeration
    const keys = Reflect.ownKeys(value)
    if (before === enumeration) return keys
    const via = rawOf(value, false)
    return via ? { via, keys } : keys
  },
  untracked,
  resolve: (value) => mirrorRaw.get(value)?.(false) ?? value,
}
