/** Maps any reactive mirror proxy back to its current frozen kernel object for sends and route projections. */
export const mirrorRaw = new WeakMap<object, (track: boolean) => object>()
export const mirrorKey = Symbol('mirror')

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Vue wrappers forward property descriptors, even with a user field called __v_raw. A private
// descriptor lets us find our own mirrors without asking an arbitrary event proxy for Vue metadata.
const rawOf = (value: object, track: boolean): object | undefined => {
  const direct = mirrorRaw.get(value)
  if (direct) return direct(track)
  if (!isPlainObject(value)) return undefined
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
 * Route watchers must track the revision they sample. Sending an event must never subscribe its sender.
 * Replace mirrors by their frozen snapshots, copying only containers on a path to a mirror. A field sent next to
 * its containing snapshot must still be the very same field. Follow reverse edges so all paths through a shared
 * container are copied together, even in a cyclic payload (which the kernel will refuse).
 */
export const unwrapMirrors = (root: unknown, track: boolean): unknown => {
  if (root === null || typeof root !== 'object') return root
  // Vue's reactive proxy exposes unwrapped refs and wrapped nested objects. Its raw
  // descriptors only describe the backing object. Event validation must stay untracked.
  const field = (source: object, key: PropertyKey, desc: PropertyDescriptor): unknown =>
    track ? Reflect.get(source, key) : desc.value
  const parents = new Map<object, object[]>([[root, []]])
  const copies = new Map<object, object>()
  for (const value of parents.keys()) {
    const raw = rawOf(value, track)
    if (raw !== undefined) {
      copies.set(value, raw)
      continue
    }
    if (!Array.isArray(value) && !isPlainObject(value)) continue
    for (const key of Reflect.ownKeys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key)
      if (desc === undefined || !('value' in desc)) continue
      const child = field(value, key, desc)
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
      if (Array.isArray(parent)) {
        const copy: unknown[] = []
        copy.length = parent.length
        copies.set(parent, Object.setPrototypeOf(copy, proto))
      } else {
        copies.set(parent, Object.create(proto) as object)
      }
      changed.push(parent)
    }
  }
  for (const src of changed) {
    const dst = copies.get(src)!
    const isArr = Array.isArray(src)
    for (const key of Reflect.ownKeys(src)) {
      if (isArr && key === 'length') continue
      const desc = Object.getOwnPropertyDescriptor(src, key)
      if (desc === undefined) continue
      if ('value' in desc) {
        const child = field(src, key, desc)
        desc.value = child !== null && typeof child === 'object' ? (copies.get(child) ?? child) : child
      }
      Object.defineProperty(dst, key, desc)
    }
  }
  return copies.get(root) ?? root
}
