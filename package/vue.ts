// What a Vue component uses to read a running state and send it events.
//
//   const { provide, useState } = vueBinding<{ threads: typeof threads }>()
//   provide(app, system)                                   // once, where the app is made
//
//   const { state, send, child } = useState('threads')     // in a component's setup
//   const { state: thread } = useState(() => child('thread', props.id))
//
// A component reads and sends. It does not ask: an ask is work with an owner, and a component is not one.
//
// Each running state is mirrored a field at a time over the kernel's own frozen snapshot: on each publication the
// binding stages every mirror and run before notifying Vue once. The revision counters are plain
// so sending inside an effect never tracks them. Lazy per-field `computed` slots (held via `WeakRef` + `FinalizationRegistry` so
// unsubscribed slots and dynamic keys are collected once readers unmount) compare values by identity (`Object.is`).
// That guarantees:
// - zero torn snapshots and zero duplicate runs even for `{ flush: 'sync' }` watchers reading multiple fields or `within`,
// - zero needless runs of `watchEffect` or `computed` reading untouched fields (or sending without reading state),
// - exact kernel key order (`Reflect.ownKeys`) on `data`, `pending`, `armed`, and their per-key tables,
// - identity-stable read-only mirror proxies for the outer snapshot containers (`state.value`, `data`, `pending`,
//   `armed`, and per-key `pending`/`armed` tables) whose field values are handed out as the kernel froze them, never
//   copied and never deep-proxied; `Bound.send` unwraps mirror proxies automatically, `toRaw(bound.state.value)`
//   always returns the frozen kernel snapshot (and its `.data`, `.pending`, `.armed` objects) for raw `System.send`
//   or `structuredClone` (whereas `toRaw` on a child container yields to an own `__v_raw` key), and whole-state or
//   whole-data watches use `{ deep: true }` or a field getter (shallow `watch(bound.state, cb)` fires only on start,
//   stop, target change, or when an outer watcher observes scope disposal snapping to the frozen kernel snapshot).
import {
  ReactiveEffect,
  computed,
  effectScope,
  getCurrentScope,
  inject,
  onScopeDispose,
  shallowRef,
  triggerRef,
  toRaw,
  toValue,
  watchEffect,
  type App,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'
import type { AnyEvent, Armed, Pending, Value } from '../contract/index.ts'
import type { AnyState, Asks, Read, Shape, State } from '../door/index.ts'
import { takeDelivery } from '../host/delivery.ts'
import {
  address,
  forBinding,
  projectedRead,
  bindingKey,
  subscribeBinding,
  sendRun,
  shownRun,
  type ChildOf,
  type Handle,
  type Shown,
  type Binding,
  type BindingSource,
} from '../runtime/index.ts'

const SYSTEM: InjectionKey<Binding> = Symbol.for('@apackdev/state/vue/system')

/** A running state of the shape `S`, as a component has it. */
export interface Bound<V, E extends AnyEvent, S = Shape> {
  /** Where it is and the fields there, as of the last step that left. Each field is tracked apart. */
  readonly state: ComputedRef<V>
  /**
   * What is sent may be what was read from a state, as it is. Resolves when the step leaves, no step starts or the
   * system closes, even if durability is unconfirmed. Rejects with `CommitFailed` on failure of its own commit.
   * For confirmation use `ask` and check stored rows before retrying an `unconfirmed` operation.
   */
  readonly send: (event: Read<E>) => Promise<void>
  /**
   * A state it started, by the name it is declared under and the key where it is one of many, as the shape says it
   * starts: its handle is that state's.
   */
  readonly child: ChildOf<S>
}

/** What `useState` gives for a state the window runs by name. */
export type BoundTo<X> = X extends State<infer S, infer E, Asks> ? Bound<Shown<S>, E, S> : never

const EMPTY_RECORD: Readonly<Record<string, never>> = Object.freeze(Object.create(null))
const MISSING = Symbol('missing')
const deny = (): false => false

/** Maps any reactive mirror proxy back to its current frozen kernel object so `Bound.send` can forward it as-is. */
const mirrorRaw = new WeakMap<object, () => object>()
const mirrorKey = Symbol('mirror')

/** Removes collected `WeakRef` slot entries from per-record slot maps so dynamic keys never accumulate. */
const slotCleanup = new FinalizationRegistry<{
  readonly map: Map<PropertyKey, WeakRef<ComputedRef<unknown>>>
  readonly key: PropertyKey
  readonly ref: WeakRef<ComputedRef<unknown>>
}>(({ map, key, ref }) => {
  if (map.get(key) === ref) map.delete(key)
})

const asValue = (raw: Partial<Value> | undefined): Value | undefined => {
  if (raw === undefined) return undefined
  if (raw.at !== undefined && raw.data !== undefined && raw.pending !== undefined && raw.armed !== undefined) {
    return raw as Value
  }
  return {
    at: raw.at ?? '',
    data: raw.data ?? EMPTY_RECORD,
    pending: raw.pending ?? EMPTY_RECORD,
    armed: raw.armed ?? EMPTY_RECORD,
  }
}

// A provider owns its projection. The same raw snapshot can have different views in
// different apps, and a pending route send needs the view of its own committed step.
const readValue = (system: Binding, ref: string, previous?: Value): Value | undefined => {
  if (!system.ops) return asValue(system.read({ ref }))
  const snapshot = system.ops.read(ref)
  const { views } = system
  if (!views) return snapshot
  const cached = snapshot && views.get(snapshot)
  if (cached) return cached
  const view = asValue(projectedRead(system, ref, previous))
  if (snapshot && view) views.set(snapshot, view)
  else if (snapshot !== view) throw new Error('A Vue binding must preserve whether its state is running')
  return view
}

// An already disposed scope has no live reader to prepare the projection for it.
const capture = (system: Binding, ref: string) => ({
  value: readValue(system, ref),
  run: system.ops?.run(ref),
})

// Disposal and run selection must not call a decorator again or pair a failed read with a newer run.
const published = (system: Binding, ref: string) => {
  const raw = system.ops ? system.ops.read(ref) : readValue(system, ref)
  const value = raw && system.views ? system.views.get(raw) : raw
  return { value, run: value && system.ops?.run(ref) }
}

const keysDiffer = (a: object, b: object): boolean => {
  const ak = Reflect.ownKeys(a)
  const bk = Reflect.ownKeys(b)
  if (ak.length !== bk.length) return true
  for (let i = 0; i < ak.length; i++) if (ak[i] !== bk[i]) return true
  return false
}

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

// Vue wrappers forward property descriptors, even with a user field called __v_raw. A private
// descriptor lets us find our own mirrors without asking an arbitrary event proxy for Vue metadata.
const rawOf = (value: object): object | undefined => {
  const direct = mirrorRaw.get(value)
  if (direct) return direct()
  if (!isPlainObject(value)) return undefined
  let key: unknown
  try {
    key = Object.getOwnPropertyDescriptor(value, mirrorKey)?.value
  } catch {
    // Proxies may refuse unknown symbols. Their own event fields are still checked below.
    return undefined
  }
  return key !== null && typeof key === 'object' ? mirrorRaw.get(key)?.() : undefined
}

/**
 * Replace mirrors by their frozen snapshots, copying only containers on a path to a mirror. A field sent next to
 * its containing snapshot must still be the very same field. Follow reverse edges so all paths through a shared
 * container are copied together, even in a cyclic payload (which the kernel will refuse).
 */
const unwrap = (root: unknown): unknown => {
  if (root === null || typeof root !== 'object') return root
  const parents = new Map<object, object[]>([[root, []]])
  const copies = new Map<object, object>()
  for (const value of parents.keys()) {
    const raw = rawOf(value)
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
      if ('value' in desc) desc.value = copies.get(desc.value) ?? desc.value
      Object.defineProperty(dst, key, desc)
    }
  }
  return copies.get(root) ?? root
}

interface EachTracker {
  keysVer: number
  readonly view: Readonly<Record<string, true>>
}

interface Mirror {
  current: Value
  readonly version: ComputedRef<number>
  readonly view: Value
  dataKeysVer: number
  pendingKeysVer: number
  armedKeysVer: number
  readonly pendingEach: Map<string, EachTracker>
  readonly armedEach: Map<string, EachTracker>
  stopped: boolean
  readonly stop: () => void
}

const makeTracked = (
  mirror: Mirror,
  getObj: () => Record<PropertyKey, unknown>,
  getKeysVer: () => number,
  proto: object | null,
  shallow: boolean,
  transform?: (prop: PropertyKey, value: unknown) => unknown,
): Readonly<Record<string, unknown>> => {
  const valSlots = new Map<PropertyKey, WeakRef<ComputedRef<unknown>>>()
  const hasSlots = new Map<PropertyKey, WeakRef<ComputedRef<boolean>>>()
  const keysSlot = computed(() => {
    void mirror.version.value
    return getKeysVer()
  })

  const readProp = (prop: PropertyKey): unknown => {
    const obj = getObj()
    if (!Object.hasOwn(obj, prop)) return MISSING
    const raw = obj[prop]
    return transform === undefined ? raw : transform(prop, raw)
  }

  const valOf = (prop: PropertyKey): unknown => {
    if (mirror.stopped) return readProp(prop)
    let slot = valSlots.get(prop)?.deref()
    if (slot === undefined) {
      slot = computed(() => {
        void mirror.version.value
        return readProp(prop)
      })
      const ref = new WeakRef(slot)
      valSlots.set(prop, ref)
      slotCleanup.register(slot, { map: valSlots, key: prop, ref })
    }
    return slot.value
  }

  const hasOf = (prop: PropertyKey): boolean => {
    if (mirror.stopped) return Object.hasOwn(getObj(), prop)
    let slot = hasSlots.get(prop)?.deref()
    if (slot === undefined) {
      slot = computed(() => {
        void mirror.version.value
        return Object.hasOwn(getObj(), prop)
      })
      const ref = new WeakRef(slot)
      hasSlots.set(prop, ref)
      slotCleanup.register(slot, {
        map: hasSlots as unknown as Map<PropertyKey, WeakRef<ComputedRef<unknown>>>,
        key: prop,
        ref: ref as unknown as WeakRef<ComputedRef<unknown>>,
      })
    }
    return slot.value
  }

  const rawCarrier = {
    get __v_isReactive(): boolean {
      return true
    },
    get __v_raw(): Record<PropertyKey, unknown> {
      return getObj()
    },
  }

  const view: Record<string, unknown> = new Proxy(Object.create(proto) as Record<string, unknown>, {
    get: (_, prop, receiver) => {
      if (prop === '__v_isReadonly' && !Object.hasOwn(getObj(), prop)) return true
      if (prop === '__v_isShallow' && !Object.hasOwn(getObj(), prop)) return shallow
      if (prop === '__v_raw' && !Object.hasOwn(getObj(), prop)) return rawCarrier
      const v = valOf(prop)
      if (v !== MISSING) return v
      return proto !== null ? Reflect.get(proto, prop, receiver) : undefined
    },
    has: (_, prop) => hasOf(prop) || (proto !== null && prop in proto),
    ownKeys: () => {
      if (!mirror.stopped) void keysSlot.value
      return Reflect.ownKeys(getObj())
    },
    getOwnPropertyDescriptor: (_, prop) => {
      if (prop === mirrorKey) return { configurable: true, value: view }
      if (!hasOf(prop)) return undefined
      const v = readProp(prop)
      return v !== MISSING ? { configurable: true, enumerable: true, writable: false, value: v } : undefined
    },
    set: deny,
    deleteProperty: deny,
    defineProperty: deny,
    setPrototypeOf: deny,
    preventExtensions: deny,
  })
  mirrorRaw.set(view, getObj)
  return view
}

const makeGroupView = (
  mirror: Mirror,
  getGroup: () => Readonly<Record<string, Pending | Armed>>,
  getKeysVer: () => number,
  eachMap: Map<string, EachTracker>,
): Readonly<Record<string, Pending | Armed>> => {
  const eachOf = (name: string): Readonly<Record<string, true>> => {
    let tracker = eachMap.get(name)
    if (tracker === undefined) {
      const created: EachTracker = {
        keysVer: 0,
        view: undefined as unknown as Readonly<Record<string, true>>,
      }
      const view = makeTracked(
        mirror,
        () => {
          const entry = getGroup()[name]
          return entry !== null && typeof entry === 'object' ? (entry as Record<PropertyKey, unknown>) : EMPTY_RECORD
        },
        () => created.keysVer,
        null,
        true,
      ) as Readonly<Record<string, true>>
      tracker = {
        get keysVer() {
          return created.keysVer
        },
        set keysVer(v: number) {
          created.keysVer = v
        },
        view,
      }
      eachMap.set(name, tracker)
    }
    return tracker.view
  }

  return makeTracked(
    mirror,
    () => getGroup() as Record<PropertyKey, unknown>,
    getKeysVer,
    null,
    false,
    (prop, value) => (typeof prop === 'string' && value !== null && typeof value === 'object' ? eachOf(prop) : value),
  ) as Readonly<Record<string, Pending | Armed>>
}

const makeMirror = (now: Value, version: ComputedRef<number>): Mirror => {
  const mirror: Mirror = {
    current: now,
    version,
    view: undefined as unknown as Value,
    dataKeysVer: 0,
    pendingKeysVer: 0,
    armedKeysVer: 0,
    pendingEach: new Map(),
    armedEach: new Map(),
    stopped: false,
    stop: () => {
      mirror.stopped = true
    },
  }

  const atSlot = computed(() => {
    void version.value
    return mirror.current.at
  })
  const dataView = makeTracked(
    mirror,
    () => mirror.current.data as Record<PropertyKey, unknown>,
    () => mirror.dataKeysVer,
    Object.prototype,
    true,
  )
  const pendingView = makeGroupView(
    mirror,
    () => mirror.current.pending,
    () => mirror.pendingKeysVer,
    mirror.pendingEach,
  )
  const armedView = makeGroupView(
    mirror,
    () => mirror.current.armed,
    () => mirror.armedKeysVer,
    mirror.armedEach,
  )

  const readField = (prop: PropertyKey): unknown => {
    if (prop === 'at') return mirror.stopped ? mirror.current.at : atSlot.value
    if (prop === 'data') return dataView
    if (prop === 'pending') return pendingView
    if (prop === 'armed') return armedView
    return MISSING
  }

  const stateRawCarrier = {
    get __v_isReactive(): boolean {
      return true
    },
    get __v_raw(): Value {
      return mirror.current
    },
  }

  const stateView: Value = new Proxy({} as Value, {
    get: (_, prop, receiver) => {
      if (prop === '__v_isReadonly') return true
      if (prop === '__v_isShallow') return false
      if (prop === '__v_raw') return stateRawCarrier
      const v = readField(prop)
      if (v !== MISSING) return v
      return Reflect.get(Object.prototype, prop, receiver)
    },
    has: (_, prop) =>
      prop === 'at' || prop === 'data' || prop === 'pending' || prop === 'armed' || prop in Object.prototype,
    ownKeys: () => ['at', 'data', 'pending', 'armed'],
    getOwnPropertyDescriptor: (_, prop) => {
      if (prop === mirrorKey) return { configurable: true, value: stateView }
      if (prop === 'at') return { configurable: true, enumerable: true, writable: false, value: mirror.current.at }
      if (prop === 'data') return { configurable: true, enumerable: true, writable: false, value: dataView }
      if (prop === 'pending') return { configurable: true, enumerable: true, writable: false, value: pendingView }
      if (prop === 'armed') return { configurable: true, enumerable: true, writable: false, value: armedView }
      return undefined
    },
    set: deny,
    deleteProperty: deny,
    defineProperty: deny,
    setPrototypeOf: deny,
    preventExtensions: deny,
  })
  mirrorRaw.set(stateView, () => mirror.current)
  ;(mirror as { view: Value }).view = stateView
  return mirror
}

const syncEachKeys = (
  prev: Readonly<Record<string, Pending | Armed>>,
  next: Readonly<Record<string, Pending | Armed>>,
  eachMap: Map<string, EachTracker>,
): void => {
  for (const [name, tracker] of eachMap) {
    const p = prev[name]
    const n = next[name]
    const prevObj = p !== null && typeof p === 'object' ? p : EMPTY_RECORD
    const nextObj = n !== null && typeof n === 'object' ? n : EMPTY_RECORD
    if (prevObj !== nextObj && keysDiffer(prevObj, nextObj)) tracker.keysVer += 1
  }
}

const syncMirror = (mirror: Mirror, now: Value): void => {
  const prev = mirror.current
  if (prev.at === now.at && prev.data === now.data && prev.pending === now.pending && prev.armed === now.armed) return
  if (prev.data !== now.data && keysDiffer(prev.data, now.data)) mirror.dataKeysVer += 1
  if (prev.pending !== now.pending) {
    if (keysDiffer(prev.pending, now.pending)) mirror.pendingKeysVer += 1
    syncEachKeys(prev.pending, now.pending, mirror.pendingEach)
  }
  if (prev.armed !== now.armed) {
    if (keysDiffer(prev.armed, now.armed)) mirror.armedKeysVer += 1
    syncEachKeys(prev.armed, now.armed, mirror.armedEach)
  }
  mirror.current = now
}

/** A named reader remembers the last view even when its address has stopped. */
interface Reader {
  run: number | undefined
  shown?: Value | undefined
}

type Signal = ShallowRef<undefined>

interface Entry {
  readonly system: Binding
  run: number | undefined
  readonly version: ComputedRef<number>
  readonly box: ComputedRef<Value | undefined>
  readonly readers: Set<Reader>
  readonly own: Signal
  readonly family: Family
  groups?: { readonly signal: Signal; readonly size: number }[]
  revision: number
  mirror: Mirror | undefined
}

interface Family {
  readonly root: string
  readonly signal: Signal
  size: number
}

interface Boxes {
  // The runtime supplies one publication. Ordinary readers share a mirror, while each
  // provider with a decorated read owns a separate projection at the same address.
  readonly at: Map<string, Map<object, Entry>>
  readonly families: Map<string, Family>
  readonly all: Signal
  readers: number
  stop?: () => void
}
const boxes = new WeakMap<object, Boxes>()

const entryFor = (system: Binding, now: Value | undefined, mine: Boxes, ref: string): Entry => {
  const slash = ref.indexOf('/')
  const root = slash < 0 ? ref : ref.slice(0, slash)
  let family = mine.families.get(root)
  if (!family) {
    family = { root, signal: shallowRef(undefined), size: 0 }
    mine.families.set(root, family)
  }
  family.size++
  const { all } = mine
  const entry: Entry = {
    system,
    run: system.ops?.run(ref),
    family,
    own: shallowRef(undefined),
    revision: 0,
    version: computed(() => {
      void all.value
      void entry.family.signal.value
      if (entry.groups) for (const group of entry.groups) void group.signal.value
      void entry.own.value
      return entry.revision
    }),
    box: computed(() => {
      void entry.version.value
      return entry.mirror?.view
    }),
    mirror: undefined,
    readers: new Set(),
  }
  if (now !== undefined) entry.mirror = makeMirror(now, entry.version)
  return entry
}

// A publication sends exactly one notification, after all revisions have advanced. A single
// address has its own signal. On the first joint change, notify just the common address root
// (or the system across roots). Keep a bounded set of shared signals per address so alternating
// groups can publish independently. Membership checks and storage stay linear in the changed
// and mounted addresses respectively, even as groups come and go.
const recentGroups = 4
const publish = (mine: Boxes, changed: readonly Entry[]): void => {
  const first = changed[0]
  if (!first) return
  if (changed.length === 1) return triggerRef(first.own)
  const shared = first.groups?.find(
    (group) => group.size === changed.length && changed.every((entry) => entry.groups?.includes(group)),
  )
  if (shared) return triggerRef(shared.signal)
  const sameFamily = changed.every((entry) => entry.family === first.family)
  if (!sameFamily || first.family.size !== changed.length) {
    const together = { signal: shallowRef(undefined), size: changed.length }
    for (const entry of changed) {
      const groups = (entry.groups ??= [])
      if (groups.length === recentGroups) groups.shift()
      groups.push(together)
    }
  }
  triggerRef(sameFamily ? first.family.signal : mine.all)
}

/** Stage all data, running status, remembered named views and run numbers without writing any Vue ref. */
const syncEntry = (found: Entry, ref: string): void => {
  const now = readValue(found.system, ref, found.mirror?.current)
  found.run = found.system.ops?.run(ref)
  if (now === undefined) {
    found.mirror?.stop()
    found.mirror = undefined
  } else {
    if (found.mirror === undefined) found.mirror = makeMirror(now, found.version)
    else syncMirror(found.mirror, now)
    for (const reader of found.readers) {
      reader.run = found.run
      if ('shown' in reader) reader.shown = found.mirror.view
    }
  }
  found.revision++
}

const reading = (
  system: Binding,
  ref: string,
  reader: Reader,
): {
  readonly box: ComputedRef<Value | undefined>
  readonly done: () => void
} => {
  const key = bindingKey(system)
  const provider = system.views ?? key
  const existing = boxes.get(key)
  const mine: Boxes = existing ?? {
    at: new Map(),
    families: new Map(),
    all: shallowRef(undefined),
    readers: 0,
  }
  // A wrapper may synchronously mount or dispose a second reader while registering, reading or
  // unsubscribing. Count this attachment first and retire the entry before calling out on last release.
  mine.readers++
  const release = (): void => {
    if (--mine.readers > 0 || boxes.get(key) !== mine) return
    boxes.delete(key)
    mine.stop?.()
  }
  let found: Entry
  try {
    if (existing === undefined) {
      boxes.set(key, mine)
      const subscription = subscribeBinding(system, (refs) => {
        const changed: Entry[] = []
        let failure: { error: unknown } | undefined
        for (const ref of refs) {
          const views = mine.at.get(ref)
          if (!views) continue
          for (const entry of views.values()) {
            try {
              syncEntry(entry, ref)
              changed.push(entry)
            } catch (error) {
              // One failed projection or stand-in must not prevent publication of the others.
              failure ??= { error }
            }
          }
        }
        publish(mine, changed)
        if (failure) throw failure.error
      })
      // Install cleanup first. If a wrapper throws, a nested mount can still own this subscription.
      mine.stop = subscription.stop
      subscription.start()
    }
    const current = mine.at.get(ref)?.get(provider)
    if (current) found = current
    else {
      const now = readValue(system, ref)
      // A nested first read can have installed the same address in the meantime.
      const views = mine.at.get(ref) ?? new Map<object, Entry>()
      found = views.get(provider) ?? entryFor(system, now, mine, ref)
      views.set(provider, found)
      mine.at.set(ref, views)
    }
  } catch (error) {
    release()
    throw error
  }
  if (found.mirror !== undefined) {
    reader.run = found.run
    if ('shown' in reader) reader.shown = found.mirror.view
  }
  found.readers.add(reader)
  let finished = false
  return {
    box: found.box,
    done: () => {
      if (finished) return
      finished = true
      found.readers.delete(reader)
      if (found.readers.size === 0) {
        found.mirror?.stop()
        const views = mine.at.get(ref)!
        views.delete(provider)
        if (!views.size) mine.at.delete(ref)
        if (--found.family.size === 0) mine.families.delete(found.family.root)
      }
      release()
    },
  }
}

/**
 * `Top` is what the window runs at its outermost, by the name each is started under, so that a name that does not
 * run there does not compile. `resolve` makes the name a component writes the address its system knows; it is not
 * given the address of a state another started.
 */
export const vueBinding = <Top extends Readonly<Record<string, AnyState>>>(resolve?: (name: string) => string) => {
  const bound = (
    system: Binding,
    state: ComputedRef<unknown>,
    target: () => { readonly ref: string; readonly run: number | undefined },
    childRef: () => string = () => target().ref,
  ): Bound<unknown, AnyEvent> => ({
    state,
    send: (event) => {
      const delivery = takeDelivery(state)
      const { ref, run } = target()
      const unwrapped = unwrap(event) as never
      if (!system.ops) return system.send<AnyEvent>({ ref }, unwrapped)
      const { views } = system
      if (!views || !delivery) return sendRun(system, { ref }, unwrapped, run, delivery)
      return sendRun(system, { ref }, unwrapped, run, delivery).then(() => {
        const receipt = delivery.published
        if (!receipt?.value) return
        const value = views.get(receipt.value)
        if (value) delivery.published = { ...receipt, value }
        else delete delivery.published
      })
    },
    child: ((name: string, key?: string) => {
      if (!system.at) throw new Error('Bound.child requires the provided system to implement at(ref)')
      return system.at(address(childRef(), name, key))
    }) as ChildOf<Shape>,
  })

  /** Reads a state the window runs, by name. It keeps the last it read through a stop, until the state runs again. */
  function useState<K extends keyof Top & string>(name: K): BoundTo<Top[K]>
  /**
   * Reads a state another started. Given as a function, it is followed: when the handle it gives changes, as when a
   * prop does, this reads the other state from then on. It reads as nothing while that state is not running.
   */
  function useState<S extends Shape, E extends AnyEvent, A extends Asks>(
    of: MaybeRefOrGetter<Handle<S, E, A>>,
  ): Bound<Shown<S> | undefined, E, S>
  function useState(source: string | MaybeRefOrGetter<{ readonly ref: string }>): Bound<unknown, AnyEvent> {
    const system = inject(SYSTEM)
    if (system === undefined) {
      throw new Error('No system was provided to this app. Call `provide(app, system)` where the app is made')
    }
    const scope = getCurrentScope()
    if (typeof source === 'string') {
      const ref = resolve === undefined ? source : resolve(source)
      const reader: Reader = { run: undefined, shown: undefined }
      let disposed = scope !== undefined && !scope.active
      let live: ReturnType<typeof reading> | undefined
      const frozen = shallowRef<{ value: Value | undefined }>()
      const freeze = (): void => {
        disposed = true
        live?.done()
        live = undefined
        const { value: snap, run } = published(system, ref)
        if (snap !== undefined) reader.run = run
        const last = reader.shown === undefined ? undefined : (mirrorRaw.get(reader.shown)?.() as Value)
        delete reader.shown
        frozen.value = { value: snap ?? last }
      }
      if (disposed) {
        const { value, run } = capture(system, ref)
        reader.run = run
        frozen.value = { value }
      } else {
        onScopeDispose(freeze)
        live = reading(system, ref, reader)
        if (disposed) freeze()
      }
      const state = computed(() => {
        const value = frozen.value?.value ?? live?.box.value ?? reader.shown
        if (value === undefined) throw new Error(`${ref} is read by a component, and no state has run there`)
        return value
      })
      return bound(
        system,
        state,
        () => {
          if (!disposed && !system.views) {
            const live = shownRun(system, { ref })
            if (live !== undefined) reader.run = live
          }
          return { ref, run: reader.run }
        },
        () => ref,
      )
    }
    // Derive the address through a pull-based `computed` so `Bound.child` and `Bound.state` share one glitch-free
    // reactive node (zero torn reads or duplicate sync runs even for chained `useState(() => mid.child(...))` regardless
    // of mount order, no extraneous getter deps when the address stays the same, and no `watch` `oldValue` clobbering
    // on re-entrant redirects). `Bound.send` peeks `resolved.value` inside a detached `effectScope(true)` + isolated
    // `ReactiveEffect` stopped in `finally`, switches this binding if the address moved, and reads its live shown run
    // (or last shown run while stopped / after dispose) while tracking zero Vue refs and leaking nothing into any
    // active caller `EffectScope`.
    const resolved = computed(() => toValue(source).ref)
    // A source can return to an address while its replacement is still behind the durability gate.
    // Remember run numbers for this reader only, without keeping inactive boxes or snapshots alive.
    const previousRuns = new Map<string, number>()
    let currentReader: Reader = { run: undefined }
    let currentRef = ''
    const boxRef = shallowRef<{ readonly box: { readonly value: Value | undefined } } | undefined>(undefined)
    let currentDone: (() => void) | undefined
    let hasTarget = false
    let disposed = scope !== undefined && !scope.active
    const captureDisposed = (target: string, nextReader: Reader): void => {
      const { value: liveNow, run: live } = capture(system, target)
      if (live !== undefined) nextReader.run = live
      hasTarget = true
      currentRef = target
      currentReader = nextReader
      boxRef.value = { box: shallowRef<Value | undefined>(liveNow) }
    }
    const switchTo = (ref: string): void => {
      let target = ref
      for (;;) {
        if (disposed) {
          if (!hasTarget) captureDisposed(target, { run: undefined })
          return
        }
        if (currentDone !== undefined && currentRef === target) return
        const nextReader: Reader = { run: previousRuns.get(target) }
        const next = reading(system, target, nextReader)
        // Re-check `source` after `reading()` (skipping `peekRef()` if `reading()` already disposed us) so a
        // redirect or a throwing/self-disposing getter never leaks `nextReader` or `system.subscribe`.
        let latest: string | undefined
        if (!disposed) {
          try {
            latest = peekRef()
          } catch (error) {
            next.done()
            throw error
          }
        }
        if (disposed) {
          next.done()
          if (!hasTarget) captureDisposed(target, nextReader)
          return
        }
        if (latest !== target) {
          next.done()
          target = latest!
          continue
        }
        if (currentDone !== undefined && currentRef === target) {
          next.done()
          return
        }
        const prevDone = currentDone
        if (currentReader.run !== undefined) previousRuns.set(currentRef, currentReader.run)
        hasTarget = true
        currentRef = target
        currentReader = nextReader
        currentDone = next.done
        prevDone?.()
        boxRef.value = { box: next.box }
        return
      }
    }
    const peekRef = (): string => {
      const detached = effectScope(true)
      try {
        return detached.run(() => new ReactiveEffect(() => resolved.value).run())!
      } finally {
        detached.stop()
      }
    }
    if (disposed) {
      switchTo(peekRef())
    } else {
      onScopeDispose(() => {
        disposed = true
        previousRuns.clear()
        const hadTarget = currentDone !== undefined
        const finish = currentDone
        currentDone = undefined
        finish?.()
        if (hadTarget) {
          const { value: liveNow, run: live } = published(system, currentRef)
          if (live !== undefined) currentReader.run = live
          // Snap `boxRef` to a private ref holding the frozen kernel snapshot from `shown` at dispose time so a
          // co-mounted reader mutating the shared mirror (including same-step restarts) cannot advance `state.value`,
          // and mid-step disposal always pairs the snapshot with `shownRun` taken from the same `shown` state.
          boxRef.value = { box: shallowRef<Value | undefined>(liveNow) }
        }
      })
      watchEffect(
        () => {
          switchTo(resolved.value)
        },
        { flush: 'sync' },
      )
    }
    return bound(
      system,
      computed(() => {
        if (!disposed) switchTo(resolved.value)
        return boxRef.value?.box.value
      }),
      () => {
        if (disposed) return { ref: currentRef, run: currentReader.run }
        switchTo(peekRef())
        if (disposed) return { ref: currentRef, run: currentReader.run }
        if (!system.views) {
          const live = shownRun(system, { ref: currentRef })
          if (live !== undefined) currentReader.run = live
        }
        return { ref: currentRef, run: currentReader.run }
      },
      () => (disposed ? currentRef : resolved.value),
    )
  }

  return {
    /** Each app sees its own read projection. Stand-ins send by address and need at only for child. */
    provide: <Source extends BindingSource>(app: App, system: Source): void =>
      void app.provide(SYSTEM, forBinding(toRaw(system))),
    useState,
  }
}
