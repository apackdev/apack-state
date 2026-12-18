// A wrapper can reach the same system through either send method. Both must
// identify the same mirror and compare the same fields at handover.
import type { Adapter } from './ownership.ts'

export interface MirrorFields {
  readonly bySource: WeakMap<object, Map<PropertyKey, PropertyDescriptor | undefined>>
  earlier?: MirrorFields[]
}

// A component can hand its mirror to a binding from another installation. Share
// discovery, without retaining mirrors or exposing a marker on ordinary data.
interface Mirrors {
  readonly mirrorRaw: WeakMap<object, (track: boolean) => object>
  readonly mirrorKey: symbol
  enumeration: number
  // Undefined outside capture. Allocate only if a mirror needs a descriptor.
  fields?: MirrorFields | null | undefined
  direct?: Adapter
}
const protocol = Symbol.for('@apackdev/state/vue/mirrors/1')
const shared = globalThis as { [protocol]?: Mirrors }
export const mirrors: Mirrors = (shared[protocol] ??= {
  mirrorRaw: new WeakMap(),
  mirrorKey: Symbol('mirror'),
  enumeration: 0,
})
export const { mirrorRaw, mirrorKey } = mirrors

// A projection can come from another installation. A nested send gets its own
// observations even when it reads a mirror that the outer send is still using.
export function captureMirrors<T>(read: () => T, adapter?: Adapter, earlier?: MirrorFields): T {
  const outer = mirrors.fields
  if (mirrors.direct) mirrors.fields = null
  try {
    if (earlier) resumeMirrors(earlier)
    adapter?.resume?.()
    return adapter ? adapter.untracked(read) : read()
  } finally {
    if (mirrors.direct) mirrors.fields = outer
  }
}

// The descriptor a wrapper exposes also locates its child mirror. Keep the
// first observation for both, including when the descriptor was absent.
const observations = (): MirrorFields => (mirrors.fields ??= { bySource: new WeakMap() })

function fieldsOf(source: object) {
  const observed = observations()
  let fields = observed.bySource.get(source)
  if (!fields) {
    fields = new Map()
    if (observed.earlier) {
      for (const prior of observed.earlier) {
        const saved = prior.bySource.get(source)
        if (saved) for (const [k, field] of saved) fields.set(k, field)
      }
    }
    observed.bySource.set(source, fields)
  }
  return fields
}

export function mirrorField(source: object, key: PropertyKey): PropertyDescriptor | undefined {
  if (mirrors.fields === undefined) return Reflect.getOwnPropertyDescriptor(source, key)
  const fields = fieldsOf(source)
  if (!fields.has(key)) fields.set(key, Reflect.getOwnPropertyDescriptor(source, key))
  return fields.get(key)
}

// The result or change may have opened a projected parent before the graph
// walk. Never write this walk's new observations back into that header.
export function resumeMirrors(earlier: MirrorFields): void {
  if (mirrors.fields !== undefined) (observations().earlier ??= []).push(earlier)
}

// Use the ordinary capture path until the first binding creates a mirror.
export function registerMirror(view: object, read: (track: boolean) => object, parent = false): void {
  // A state or group and its child mirrors can all occur in the same event.
  // The plain walk and a child lookup must use the same parent descriptor.
  mirrorRaw.set(
    view,
    parent
      ? (track) => {
          const source = read(track)
          if (!track && mirrors.fields !== undefined) fieldsOf(source)
          return source
        }
      : read,
  )
  mirrors.direct ??= directCapture
}

// Vue wrappers forward property descriptors, even with a user field called __v_raw. A private
// descriptor lets us find our own mirrors without asking an arbitrary event proxy for Vue metadata.
export const rawOf = (value: unknown, track: boolean): object | undefined => {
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

// Direct mirrors resolve in one lookup. Only look for a wrapper when a mirror was
// enumerated. Its raw value is a candidate: the reader must check the wrapper's own
// fields first, since a proxy can hide, replace or refuse any of them.
export function mirrorKeys(keys: (string | symbol)[]) {
  mirrors.enumeration++
  return keys
}
export const directCapture: Adapter = {
  keys(value) {
    const before = mirrors.enumeration
    const keys = Reflect.ownKeys(value)
    if (before === mirrors.enumeration) return keys
    const via = rawOf(value, false)
    return via ? { via, keys } : keys
  },
  untracked: (read) => read(),
  resolve: (value) => mirrorRaw.get(value)?.(false) ?? value,
}
