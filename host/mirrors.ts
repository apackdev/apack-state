// A wrapper can reach the same system through either send method. Both must
// identify the same mirror and compare the same fields at handover.
import type { Adapter } from '../contract/ownership.ts'

// A component can hand its mirror to a binding from another installation. Share
// discovery, without retaining mirrors or exposing a marker on ordinary data.
interface Mirrors {
  readonly mirrorRaw: WeakMap<object, (track: boolean) => object>
  readonly mirrorKey: symbol
  enumeration: number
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

// Use the ordinary capture path until the first binding creates a mirror.
export function registerMirror(view: object, read: (track: boolean) => object): void {
  mirrorRaw.set(view, read)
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
