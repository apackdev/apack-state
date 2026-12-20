// A wrapper can reach the same system through either send method. Both must
// identify the same mirror and compare the same fields at handover.
import type { Value } from './index.ts'
import type { Adapter, Sample } from './ownership.ts'

type Inspection = () => object | undefined

export interface MirrorFields {
  readonly bySource: WeakMap<object, Map<PropertyKey, PropertyDescriptor | undefined>>
  revisions?: WeakMap<object, Value>
  keys?: WeakMap<object, (string | symbol)[]>
  views?: WeakMap<object, object>
  unreadable?: WeakMap<object, unknown>
  wrappers?: WeakMap<object, Inspection>
  markers?: WeakMap<object, object | null>
  parents?: WeakMap<object, object | null>
  earlier?: MirrorFields[]
}

// A component can hand its mirror to a binding from another installation. Share
// discovery, without retaining mirrors or exposing a marker on ordinary data.
interface Mirrors {
  readonly mirrorRaw: WeakMap<object, (track: boolean) => object>
  readonly mirrorKey: symbol
  enumeration: number
  effect?: object | undefined
  discovering?: object | undefined
  enter?: <T>(read: () => T, direct: boolean) => T
  current?: (() => boolean) | undefined
  probing?: Inspection | null | undefined
  inspecting?: Inspection | undefined
  projections?: WeakMap<object, 'root' | 'group' | object>
  samples?: ReadonlyMap<object, Sample | number> | undefined
  open?: readonly Sample[] | undefined
  // Undefined outside capture. Allocate only when observing a mirror.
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
  const { probing, inspecting, samples, open, enumeration, discovering, current } = mirrors
  mirrors.discovering = mirrors.current = undefined
  mirrors.probing = mirrors.inspecting = undefined
  mirrors.samples = mirrors.open = undefined
  // Even the first reader can mount in a descriptor trap. Reserve the
  // scope now, but leave the tables unallocated until a mirror is seen.
  mirrors.fields = null
  try {
    if (earlier) resumeMirrors(earlier)
    adapter?.resume?.()
    const enter = mirrors.enter
    if (!enter) return adapter ? adapter.untracked(read) : read()
    if (adapter === directCapture) return enter(read, adapter === mirrors.direct)
    return adapter ? adapter.untracked(() => enter(read, adapter === mirrors.direct)) : enter(read, false)
  } finally {
    mirrors.discovering = discovering
    mirrors.current = current
    mirrors.probing = probing
    mirrors.inspecting = inspecting
    mirrors.samples = samples
    mirrors.open = open
    mirrors.enumeration = enumeration
    mirrors.fields = outer
  }
}

// A trap can synchronously run another host. That turn's handlers,
// publications and subscribers read live views, outside the trap's walk.
export function suspendMirrors(): () => void {
  const { fields, probing, inspecting, enumeration, discovering, current, effect } = mirrors
  mirrors.effect = undefined
  mirrors.discovering = mirrors.current = undefined
  mirrors.probing = mirrors.inspecting = mirrors.fields = undefined
  return () => {
    mirrors.effect = effect
    mirrors.fields = fields
    mirrors.discovering = discovering
    mirrors.current = current
    mirrors.probing = probing
    mirrors.inspecting = inspecting
    mirrors.enumeration = enumeration
  }
}

// A wrapper can reveal that an ordinary source already visited by the
// reader backs a projection. Borrow its index for this capture only.
export function shareSamples(
  samples: ReadonlyMap<object, Sample | number> | undefined,
  open?: readonly Sample[],
): void {
  if (mirrors.fields === undefined) return
  mirrors.samples = samples
  mirrors.open = open
}

// The descriptor a wrapper exposes also locates its child mirror. Keep the
// first observation for both, including when the descriptor was absent.
const observations = (): MirrorFields => (mirrors.fields ??= { bySource: new WeakMap() })

// The root, data and keyed views all belong to one mirror. A trap may
// publish a new revision between them, or send again with that revision.
// Only inspection uses this cache. Watchers always see the live value.
export function revision(mirror: { readonly current: Value }, mode: 'read' | 'inspect'): Value {
  if (mode === 'read' || mirrors.fields === undefined) return mirror.current
  const fields = observations()
  const revisions = (fields.revisions ??= new WeakMap())
  let value = revisions.get(mirror)
  if (value) return value
  if (fields.earlier)
    for (const earlier of fields.earlier) {
      value = earlier.revisions?.get(mirror)
      if (value) break
    }
  value ??= mirror.current
  revisions.set(mirror, value)
  return value
}

function fieldsOf(source: object) {
  const observed = observations()
  let fields = observed.bySource.get(source)
  if (!fields) {
    fields = new Map()
    const prior = mirrors.samples ? mirrors.samples.get(source) : mirrors.open?.[0]?.source === source ? 0 : undefined
    const sample = typeof prior === 'number' ? mirrors.open?.[prior] : prior
    if (sample) {
      ;(observed.keys ??= new WeakMap()).set(source, sample.describe(fields))
      ;(observed.parents ??= new WeakMap()).set(source, sample.prototype)
    }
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
  if (!fields.has(key)) {
    const projection = mirrors.projections?.get(source)
    // A partial reader is padded for display. Its defaults must not turn
    // an accessor on the original projection into a permitted data field.
    const supplied =
      typeof projection === 'object' && typeof key === 'string' ? projectedField(projection, key) : undefined
    const field = supplied && !('value' in supplied) ? supplied : captureField(source, key)
    fields.set(key, field)
    // A proxy's descriptor can project a different group from the one observed
    // when mounted. Open it once even if the child's mirror comes later.
    const child: unknown = field?.value
    if (child && typeof child === 'object') {
      if (key === 'pending' || key === 'armed') projectedParent(child, 'group')
      if (projection === 'group' || key === 'data' || key === 'pending' || key === 'armed') fieldsOf(child)
    }
  }
  return fields.get(key)
}

// A projection can be supplied as a raw parent before the mirror pointing
// into it. Recognise that parent before reading any of its descriptors.
export function projectedParent(source: object, origin: 'root' | 'group' | object = 'root'): void {
  const parents = (mirrors.projections ??= new WeakMap())
  if (typeof origin === 'object') parents.set(origin, 'root')
  parents.set(source, origin)
}

// A facade over an ordinary target may only forward keys and descriptors.
// Discover the view *inside* either trap. Even the key list can open a
// projected getter. A nested read must restore the enclosing facade.
function discover(source: object): (string | symbol)[]
function discover(source: object, key: PropertyKey): PropertyDescriptor | undefined
function discover(source: object, key?: PropertyKey) {
  const before = mirrors.discovering
  mirrors.discovering = source
  try {
    return key === undefined ? Reflect.ownKeys(source) : Reflect.getOwnPropertyDescriptor(source, key)
  } finally {
    mirrors.discovering = before
  }
}

export function inspectingView(view: object): boolean {
  // A later walk may resume the wrapper under a new tracking effect.
  // Carry the view forward and check the reader of the active walk.
  if (mirrors.inspecting?.() === view) return mirrors.current?.() ?? true
  const { discovering: source, current } = mirrors
  if (!source || !current?.() || source === view) return false
  const fields = observations()
  let marker = fields.markers?.get(source)
  if (marker === undefined) {
    // The private descriptor can itself run user code. Read it just once,
    // even if the facade consults several views or hides its marker.
    mirrors.discovering = undefined
    marker = markerOf(source)
    mirrors.discovering = source
    ;(fields.markers ??= new WeakMap()).set(source, marker)
  }
  if (marker !== view) return false
  if (!fields.wrappers?.has(source)) {
    fieldsOf(source)
    ;(fields.wrappers ??= new WeakMap()).set(source, () => view)
  }
  return true
}

// A wrapper can enumerate a table before or after its parent. The walker
// compacts missing fields in place, so it receives a fresh list below.
export function projectedKeys(source: object): (string | symbol)[] {
  const store = observations()
  fieldsOf(source)
  let keys = store.keys?.get(source)
  if (keys) return keys
  if (store.earlier)
    for (const prior of store.earlier) {
      keys = prior.keys?.get(source)
      if (keys) return keys
    }
  const view = projectedWrapper(source)
  const before = mirrors.enumeration
  keys = view ? through(view, () => Reflect.ownKeys(source)) : discover(source)
  if (before !== mirrors.enumeration) {
    const via = rawOf(source, false)
    if (via) (store.views ??= new WeakMap()).set(source, via)
  }
  ;(store.keys ??= new WeakMap()).set(source, keys)
  return keys
}

// Reading a field through a mirror uses normal prototype lookup, except
// that an accessor must be returned without ever calling it.
export function projectedField(
  source: object,
  key: PropertyKey,
  mode: 'read' | 'inspect' = 'inspect',
): PropertyDescriptor | undefined {
  // Display reads can happen in a watcher triggered by another capture.
  // They must use the current projection, outside that capture's cache.
  const describe = mode === 'inspect' ? mirrorField : Reflect.getOwnPropertyDescriptor
  const own = describe(source, key)
  if (own) return own
  const seen = new Set<object>()
  let at: object | null = source
  while (at !== null) {
    if (seen.has(at)) throw new TypeError('the projection has a cyclic prototype chain')
    seen.add(at)
    at = mode === 'inspect' ? capturePrototype(at, true) : Reflect.getPrototypeOf(at)
    if (at) {
      const field = describe(at, key)
      if (field) return field
    }
  }
  return undefined
}

// The result or change may have opened a projected parent before the graph
// walk. Never write this walk's new observations back into that header.
export function resumeMirrors(earlier: MirrorFields): void {
  if (mirrors.fields !== undefined) (observations().earlier ??= []).push(earlier)
}

// A proxy around a mirror forwards the prototype check. If it substitutes a
// prototype instead, the engine checks the target's extensibility. Either
// way, the corresponding key and descriptor reads can be scoped to this
// mirror, even for wrappers that hide the private symbol.
export function capturePrototype(source: object, inherit = false): object | null {
  // A lazy wrapper can mount the very first reader in getPrototypeOf.
  if (mirrors.fields === undefined) return Object.getPrototypeOf(source) as object | null
  const parent = inherit || mirrors.projections?.has(source) || mirrors.fields?.bySource.has(source)
  if (parent) {
    const failed = mirrors.fields?.unreadable
    if (failed?.has(source)) throw failed.get(source)
    const saved = mirrors.fields?.parents?.get(source)
    if (saved !== undefined) return saved
    if (mirrors.fields?.earlier)
      for (const earlier of mirrors.fields.earlier) {
        if (earlier.unreadable?.has(source)) throw earlier.unreadable.get(source)
        const proto = earlier.parents?.get(source)
        if (proto !== undefined) {
          fieldsOf(source)
          return proto
        }
      }
  }
  const before = mirrors.probing
  mirrors.probing = null
  try {
    const proto = Reflect.getPrototypeOf(source)
    if (mirrors.probing) {
      fieldsOf(source)
      ;(observations().wrappers ??= new WeakMap()).set(source, mirrors.probing)
    }
    if (parent || mirrors.probing) {
      fieldsOf(source)
      ;(observations().parents ??= new WeakMap()).set(source, proto)
    }
    return proto
  } finally {
    mirrors.probing = before
  }
}

function wrapper(source: object): Inspection | undefined {
  const current = mirrors.fields?.wrappers?.get(source)
  if (current || !mirrors.fields?.earlier) return current
  for (const prior of mirrors.fields.earlier) {
    const view = prior.wrappers?.get(source)
    if (view) {
      // The door, result reader and graph walk may resume one another.
      // Carry the wrapper forward without retaining a chain of old walks.
      fieldsOf(source)
      ;(mirrors.fields.wrappers ??= new WeakMap()).set(source, view)
      return view
    }
  }
}

// Another binding's mirror can itself be the projection. The graph reader
// has not probed that intermediate object. Scope its own descriptor reads
// to that view too, even when a transparent proxy is between the mirrors.
function projectedWrapper(source: object): Inspection | undefined {
  const known = wrapper(source)
  if (known || !mirrors.fields?.bySource.has(source) || mirrors.fields.parents?.has(source)) return known
  capturePrototype(source, true)
  return wrapper(source)
}

// A watcher woken by an unrelated trap still reads its own projection normally.
function through<T>(view: Inspection, read: () => T): T {
  const before = mirrors.inspecting
  mirrors.inspecting = view
  try {
    return read()
  } finally {
    mirrors.inspecting = before
  }
}

export function captureField(source: object, key: PropertyKey): PropertyDescriptor | undefined {
  if (mirrors.fields === undefined) return Reflect.getOwnPropertyDescriptor(source, key)
  const view = projectedWrapper(source)
  return view ? through(view, () => Reflect.getOwnPropertyDescriptor(source, key)) : discover(source, key)
}

// The binding installs direct capture at import. Registration can happen inside an
// ongoing capture, so the first reader must join the observations reserved at entry.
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
  const saved = track ? undefined : mirrors.fields?.markers?.get(value)
  const key = saved === undefined ? markerOf(value) : saved
  return key ? mirrorRaw.get(key)?.(track) : undefined
}

function markerOf(value: object): object | null {
  try {
    const key: unknown = Object.getOwnPropertyDescriptor(value, mirrorKey)?.value
    return key !== null && typeof key === 'object' ? key : null
  } catch {
    // A refused private descriptor leaves the facade's visible fields to be checked.
    return null
  }
}

// Direct mirrors resolve in one lookup. Only look for a wrapper when a mirror was
// enumerated. Its raw value is a candidate: the reader must check the wrapper's own
// fields first, since a proxy can hide, replace or refuse any of them.
export function mirrorKeys(keys: (string | symbol)[]) {
  if (!mirrors.discovering || !mirrors.current || mirrors.current()) mirrors.enumeration++
  return keys
}
// The key list can be reused by a projection of a projection. Preserve
// its forwarding target without probing the private descriptor again.
export function forwardedView(source: object): object | undefined {
  const fields = mirrors.fields
  if (!fields) return
  if (fields.keys?.has(source)) return fields.views?.get(source)
  for (const prior of fields.earlier ?? []) if (prior.keys?.has(source)) return prior.views?.get(source)
}
export const directCapture: Adapter = {
  keys(value) {
    if (mirrors.fields?.bySource.has(value) || (mirrors.fields && wrapper(value))) {
      const keys = projectedKeys(value).slice()
      const via = forwardedView(value)
      return via ? { via, keys } : keys
    }
    const before = mirrors.enumeration
    const keys = discover(value)
    if (before === mirrors.enumeration) return keys
    const via = rawOf(value, false)
    return via ? { via, keys } : keys
  },
  untracked: (read) => read(),
  resolve: (value) => mirrorRaw.get(value)?.(false) ?? value,
}
