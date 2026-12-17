// What a kernel keeps: plain data with no cycle. Plain objects (`Object.prototype` or `Object.create(null)`) and
// plain arrays (`Array.isArray` with `Array.prototype`) are read and frozen through every own key, and any getter,
// non-plain object, function, or cycle at any depth is refused, naming the path.

/** What a kernel will not take: a handler that threw it was refused, and the message says why. */
export class Refused extends Error {}

/**
 * Whether an object is plain data: a plain object (`Object.prototype` or `Object.create(null)`) or a plain array
 * (`Array.isArray` with `Array.prototype`). A null-prototype object is plain data; any class instance (including an
 * `Array` subclass), built-in object (`Map`, `Set`, `Date`, `Error`, `RegExp`, `Promise`, typed arrays / buffers), or
 * object from another realm is not.
 */
export const plain = (value: object): boolean => {
  if (ArrayBuffer.isView(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return Array.isArray(value) ? proto === Array.prototype : proto === null || proto === Object.prototype
}

/** A table of declarations or fields: a plain object that is no array. */
export const table = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && plain(value)

/** Whether a table has a field of its own that is listed: the only fields of a change or of what is given. */
export const lists = (fields: object, field: string): boolean =>
  Object.prototype.propertyIsEnumerable.call(fields, field)

/** Plain objects and arrays whose entire reachable plain subgraph has been frozen and verified plain, acyclic, and getter-free. */
const verifiedFrozen = new WeakSet<object>()

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/

const kindOf = (value: object, proto: unknown): string => {
  if (proto === Object.prototype || proto === null) {
    if (ArrayBuffer.isView(value)) return 'ArrayBufferView'
    if (Array.isArray(value)) return 'Array'
  }
  if (typeof proto === 'object' && proto !== null) {
    try {
      const ctor = Object.getOwnPropertyDescriptor(proto, 'constructor')
      if (ctor !== undefined && 'value' in ctor && typeof ctor.value === 'function') {
        const named = Object.getOwnPropertyDescriptor(ctor.value, 'name')
        if (named !== undefined && 'value' in named && typeof named.value === 'string' && named.value.length > 0) {
          return named.value
        }
      }
    } catch {
      return 'non-plain object'
    }
  }
  return 'non-plain object'
}

/** An object being walked: its own keys, and how many of them have been looked at. */
interface Open {
  readonly value: object
  readonly keys: readonly PropertyKey[]
  next: number
}

const pathOf = (open: readonly Open[], root?: string): string => {
  let out = root ?? ''
  for (let i = 0; i < open.length; i++) {
    const frame = open[i] as Open
    const key = frame.keys[frame.next - 1] as PropertyKey
    if (Array.isArray(frame.value) && typeof key === 'string' && /^\d+$/.test(key)) {
      out += `[${key}]`
    } else if (typeof key === 'string' && IDENT.test(key)) {
      out += out.length === 0 ? key : `.${key}`
    } else if (typeof key === 'symbol') {
      out += `[${String(key)}]`
    } else {
      out += `[${JSON.stringify(String(key))}]`
    }
  }
  return out
}

const safePlain = (value: object, open: readonly Open[] | undefined, root?: string): void => {
  let ok: boolean
  let proto: unknown
  try {
    proto = Object.getPrototypeOf(value)
    ok =
      !ArrayBuffer.isView(value) &&
      (Array.isArray(value) ? proto === Array.prototype : proto === null || proto === Object.prototype)
  } catch {
    const at = open !== undefined ? ` at ${pathOf(open, root)}` : root === undefined ? '' : ` at ${root}`
    throw new Refused(`a value${at} is not plain data (non-plain object)`)
  }
  if (!ok) {
    const at = open !== undefined ? ` at ${pathOf(open, root)}` : root === undefined ? '' : ` at ${root}`
    throw new Refused(`a value${at} is not plain data (${kindOf(value, proto)})`)
  }
}

/**
 * Walks a value's plain objects and arrays, each once, in the order a walk that went into each field as it met it
 * would: `enter` for an object as it is come to, then each of its fields in turn. Every own key is looked at,
 * whatever it is and whether or not it is listed, and no getter is called to look: one is `Refused`. Any non-plain
 * object, function, or cycle at any depth is `Refused`, naming its path. A shared acyclic value reached twice is
 * walked once and kept. Plain values already frozen and verified by `freeze` are skipped in O(1). What is still to
 * walk is kept on a list and not on the stack, so how deep a value goes is no limit on it.
 */
const walk = (value: object, enter: (value: object) => void, root?: string, collect?: object[]): void => {
  safePlain(value, undefined, root)
  const seen = new Set<object>([value])
  const onStack = new Set<object>([value])
  enter(value)
  // Re-check prototype after freezing so a Proxy over a non-plain target that lied before freeze is refused before caching
  if (enter !== nothing) safePlain(value, undefined, root)
  collect?.push(value)
  const open: Open[] = [{ value, keys: Reflect.ownKeys(value), next: 0 }]
  while (open.length > 0) {
    const top = open[open.length - 1] as Open
    if (top.next === top.keys.length) {
      open.pop()
      onStack.delete(top.value)
      continue
    }
    const key = top.keys[top.next++] as PropertyKey
    const held = Object.getOwnPropertyDescriptor(top.value, key)
    if (held === undefined) continue
    // A getter may answer differently each time it is read, which freezing does not end
    if (!('value' in held))
      throw new Refused(
        `a value at ${pathOf(open, root)} reads ${String(key)} through a getter, so it is not one value`,
      )
    // A Proxy that posed an own key as an accessor during Object.freeze leaves that data property writable
    if (enter !== nothing && held.writable)
      throw new Refused(`a value at ${pathOf(open, root)} could not be frozen, so it is not one value`)
    const inner: unknown = held.value
    if (typeof inner === 'function') throw new Refused(`a value at ${pathOf(open, root)} is not plain data (function)`)
    if (typeof inner !== 'object' || inner === null) continue
    if (verifiedFrozen.has(inner)) continue
    if (onStack.has(inner)) throw new Refused(`a value at ${pathOf(open, root)} holds itself, so it is not plain data`)
    if (seen.has(inner)) continue
    safePlain(inner, open, root)
    seen.add(inner)
    onStack.add(inner)
    enter(inner)
    if (enter !== nothing) safePlain(inner, open, root)
    collect?.push(inner)
    open.push({ value: inner, keys: Reflect.ownKeys(inner), next: 0 })
  }
}

const nothing = (): void => {}

/**
 * Freezes a value through its plain objects and arrays, or throws `Refused` for one that reads a key through a
 * getter, holds a non-plain object or function, or holds itself in a cycle at any depth, leaving it as it was: all
 * of it is read before any of it is frozen. Each key and prototype is looked at again once frozen, so a Proxy made
 * to hide a getter, non-plain target, or cycle from the first look is refused then, in exact depth-first order. Plain
 * values previously frozen and verified by this function are skipped in O(1), while externally frozen values are
 * still walked so unfrozen or non-plain children inside them are checked and frozen too.
 */
export const freeze = (value: unknown, root?: string): void => {
  const atRoot = root === undefined ? '' : ` at ${root}`
  if (typeof value === 'function') throw new Refused(`a value${atRoot} is not plain data (function)`)
  if (typeof value !== 'object' || value === null || verifiedFrozen.has(value)) return
  walk(value, nothing, root)
  // Once it is frozen a value cannot say of a key or prototype what is not so, so a liar is found here
  const frozen: object[] = []
  walk(value, Object.freeze, root, frozen)
  for (let i = 0; i < frozen.length; i++) verifiedFrozen.add(frozen[i] as object)
}

/** Whether a value is what `await` would wait for: an object or a function whose `then` is a function. */
export const thenable = (value: unknown): boolean =>
  ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function'
