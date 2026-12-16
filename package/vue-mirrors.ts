import { effectScope, isRef, ReactiveEffect } from 'vue'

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

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Vue wrappers forward property descriptors, even with a user field called __v_raw. A private
// descriptor lets us find our own mirrors without asking an arbitrary event proxy for Vue metadata.
const rawOf = (value: unknown, track: boolean): object | undefined => {
  if (value === null || typeof value !== 'object') return undefined
  const direct = mirrorRaw.get(value)
  if (direct) return direct(track)
  if (!track && !isPlainObject(value)) return undefined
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

/**
 * Sending an event must never subscribe its sender.
 * Replace mirrors by their frozen snapshots, copying only containers on a path to a mirror. A field sent next to
 * its containing snapshot must still be the very same field. Follow reverse edges so all paths through a shared
 * container are copied together, even in a cyclic payload (which the kernel will refuse).
 */
export const unwrapMirrors = (root: unknown): unknown => {
  if (root === null || typeof root !== 'object') return root
  return untracked(() => unwrapEvent(root))
}

const unwrapEvent = (root: object): object => {
  const parents = new Map<object, object[]>([[root, []]])
  const copies = new Map<object, object>()
  for (const value of parents.keys()) {
    const raw = rawOf(value, false)
    if (raw !== undefined) {
      copies.set(value, raw)
      continue
    }
    if (!Array.isArray(value) && !isPlainObject(value)) continue
    for (const key of Reflect.ownKeys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc === undefined || !('value' in desc)) continue
      const child: unknown = desc.value
      if (child === null || typeof child !== 'object') continue
      const incoming = parents.get(child)
      if (incoming === undefined) parents.set(child, [value])
      else incoming.push(value)
    }
  }

  const changed: object[] = []
  for (const child of copies.keys()) {
    for (const parent of parents.get(child)!) {
      if (copies.has(parent)) continue
      const proto = Object.getPrototypeOf(parent) as object | null
      copies.set(parent, Array.isArray(parent) ? Object.setPrototypeOf([], proto) : Object.create(proto))
      changed.push(parent)
    }
  }
  for (const src of changed) {
    const dst = copies.get(src)!
    for (const key of Reflect.ownKeys(src)) {
      const desc = Object.getOwnPropertyDescriptor(src, key)
      if (desc === undefined) continue
      if ('value' in desc) {
        const child: unknown = desc.value
        desc.value = child !== null && typeof child === 'object' ? (copies.get(child) ?? child) : child
      }
      Object.defineProperty(dst, key, desc)
    }
  }
  return copies.get(root) ?? root
}
