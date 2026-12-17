import { mirrors } from './mirrors.ts'
import { CaptureError, enumerate, Handover, type Adapter, type Header } from './ownership.ts'

// An edit can put draft proxies inside a caller's object. Resolve them during the
// kernel's capture, even when the state came from a second copy of the package.
// Only the fresh table of edited fields is a key, never the caller's object.
const DRAFTS = Symbol.for('@apackdev/state/drafts/v1')
const shared = globalThis as { [DRAFTS]?: WeakMap<object, Adapter> }
const drafts = (shared[DRAFTS] ??= new WeakMap<object, Adapter>())

export function registerDrafts(data: object, resolve: Adapter['resolve']): void {
  drafts.set(data, { resolve, untracked: (run) => run() })
}

export function draftsOf(data: unknown): Adapter | undefined {
  return typeof data === 'object' && data !== null ? drafts.get(data) : undefined
}

// The typed door looks for drafts before the kernel sees the change. Keep the
// observation with its result, never on the caller's source. Rebuilding a
// definition or passing it to another installed copy can wrap it again.
class Inspected {
  readonly #header: Header
  readonly at: unknown
  data: unknown
  constructor(header: Header, at: PropertyDescriptor | undefined, data: unknown) {
    this.#header = header
    this.at = at?.value
    this.data = data
    // A composed handler can spread this result. Keep the same two public
    // fields and defer a computed destination until somebody reads it.
    if (at?.get) {
      const get = at.get
      Object.defineProperty(this, 'at', { get: () => Reflect.apply(get, header.source, []) })
    }
  }
  static known(value: object): value is Inspected {
    return #header in value
  }
  get envelope(): Header {
    return this.#header
  }
  access(payload?: Handover): Handover {
    return new Handover(payload?.result, this.#header, draftsOf(this.data))
  }
}
const CHANGE = Symbol.for('@apackdev/state/inspected-change/v1')
const registry = globalThis as { [CHANGE]?: typeof Inspected }
const Change = (registry[CHANGE] ??= Inspected)
export type Change = Inspected

// A typed handler may call and spread another handler. Suspend its own
// scope only while inspecting the returned envelope, then let the explicit
// draft run normally. A trap can run another system before it returns.
const READING = Symbol.for('@apackdev/state/inspecting-change/v1')
const scopes = globalThis as { [READING]?: object[] }
const reading = (scopes[READING] ??= [])
export const inspecting = (key: object): boolean => reading.includes(key)
export function inspectChange(key: object, value: object): Change {
  reading.push(key)
  try {
    return unpack(value)
  } finally {
    reading.pop()
  }
}

// A change can also be a node in the payload. Save every descriptor by
// position, including symbols, hidden fields and keys that disappeared.
export function unpack(raw: unknown): Change {
  const invalid = 'a handler returns a change or nothing, and is synchronous'
  if (typeof raw !== 'object' || raw === null) throw new CaptureError(invalid)
  if (Change.known(raw)) return raw
  const next = mirrors.direct?.resolve(raw) ?? raw
  if (Array.isArray(next)) throw new CaptureError(invalid)
  const proto: object | null = Object.getPrototypeOf(next)
  const enumeration = enumerate(next)
  const keys = Array.isArray(enumeration) ? enumeration : enumeration.keys
  // oxlint-disable-next-line unicorn/no-new-array -- exactly one observation per key, including absences
  const fields = new Array<PropertyDescriptor | undefined>(keys.length)
  let at: PropertyDescriptor | undefined
  let data: PropertyDescriptor | undefined
  let then: PropertyDescriptor | undefined
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    const field = Object.getOwnPropertyDescriptor(next, key)
    fields[i] = field
    if (field === undefined) continue
    if (key === 'at') at = field
    else if (key === 'data') data = field
    else if (key === 'then') {
      then = field
      if (field.enumerable) throw new CaptureError(invalid)
    } else if (typeof key === 'string' && field.enumerable) throw new CaptureError(`a change has no ${key}`)
  }
  const header: Header = { source: next, proto, enumeration, fields }
  // A class can provide inherited control fields. They are never payload fields.
  if (proto !== null && proto !== Object.prototype) {
    let base: object | null = proto
    const seen = new Map<object, Header>()
    header.inherited = seen
    while (base !== null && base !== Object.prototype && (!at || !data || !then)) {
      if (base === next || seen.has(base)) throw new CaptureError(invalid)
      const source: object = base
      const partial = new Map<PropertyKey, PropertyDescriptor | undefined>()
      const read = (key: string) => {
        const field = Object.getOwnPropertyDescriptor(source, key)
        partial.set(key, field)
        return field
      }
      then ??= read('then')
      at ??= read('at')
      data ??= read('data')
      base = Object.getPrototypeOf(source)
      seen.set(source, { source, proto: base, enumeration: undefined, partial })
    }
    if (!at && !data) throw new CaptureError(invalid)
  }
  if (then && (!('value' in then) || typeof then.value === 'function')) throw new CaptureError(invalid)
  if ((data && !('value' in data)) || (at && !('value' in at) && !at.get)) throw new CaptureError(invalid)
  return new Change(header, at, data?.value)
}
