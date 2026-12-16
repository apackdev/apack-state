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
// binding stages every mirror and run before publishing all changed versions in one write. The counters are plain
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
  shallowReactive,
  toRaw,
  toValue,
  watchEffect,
  type App,
  type ComputedRef,
  type InjectionKey,
  type MaybeRefOrGetter,
} from 'vue'
import type { AnyEvent, Armed, Pending, Value } from '../contract/index.ts'
import type { AnyState, Asks, Read, Shape, State } from '../door/index.ts'
import { takeDelivery } from '../host/delivery.ts'
import {
  address,
  forBinding,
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

/** Removes collected `WeakRef` slot entries from per-record slot maps so dynamic keys never accumulate. */
const slotCleanup = new FinalizationRegistry<{
  readonly map: Map<PropertyKey, WeakRef<ComputedRef<unknown>>>
  readonly key: PropertyKey
  readonly ref: WeakRef<ComputedRef<unknown>>
}>(({ map, key, ref }) => {
  if (map.get(key) === ref) map.delete(key)
})

// Check a forwarding read on attachment. Keep user callbacks out of the runtime's publication path.
const readValue = (system: Binding, ref: string): Value | undefined => {
  const raw = system.read({ ref }) as Partial<Value> | undefined
  if (system.ops) {
    const snapshot = system.ops.read(ref)
    if (!Object.is(raw, snapshot)) throw new Error('A Vue binding must forward the original system snapshot')
    return snapshot
  }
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

const published = (system: Binding, ref: string) => ({
  value: system.ops ? system.ops.read(ref) : readValue(system, ref),
  run: system.ops?.run(ref),
})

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

/** Resolves a mirror proxy (or Vue wrapper over one) to its frozen kernel object without touching opaque objects or invoking getters. */
const rawOf = (value: object): object | undefined => {
  let cur: object = value
  for (let depth = 0; depth < 8; depth++) {
    const direct = mirrorRaw.get(cur)
    if (direct !== undefined) return direct()
    if (!isPlainObject(cur)) return undefined
    const desc = Object.getOwnPropertyDescriptor(cur, '__v_raw')
    if (desc !== undefined && !('value' in desc)) return undefined
    const next: unknown = (cur as { readonly __v_raw?: unknown }).__v_raw
    if (desc !== undefined && Object.is(next, desc.value)) return undefined
    if (next === null || typeof next !== 'object' || next === cur) return undefined
    cur = next
  }
  return undefined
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

  const view = new Proxy(Object.create(proto) as Record<string, unknown>, {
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

  const stateView = new Proxy({} as Value, {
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

interface Entry {
  readonly version: ComputedRef<number>
  readonly box: ComputedRef<Value | undefined>
  readonly readers: Set<Reader>
  readonly advance: () => void
  readonly slot: number
  mirror: Mirror | undefined
}

interface Boxes {
  readonly at: Map<string, Entry>
  readonly slots: number[]
  next: number
  readers: number
  stop?: () => void
}
const boxes = new WeakMap<object, Boxes>()

// A Vue splice notifies every affected index together. Bound the argument count and storage even for
// very large or constantly changing reader sets. Entries sharing a slot compare their own revisions.
const slotCount = 512

const publication = (slots: number[], slot: number) => {
  let revision = 0
  const version = computed(() => {
    void slots[slot]
    return revision
  })
  return {
    version,
    slot,
    advance: () => {
      revision += 1
    },
  }
}

const entryFor = (now: Value | undefined, slots: number[], slot: number): Entry => {
  const signal = publication(slots, slot)
  const entry: Entry = {
    ...signal,
    box: computed(() => {
      void signal.version.value
      return entry.mirror?.view
    }),
    mirror: now === undefined ? undefined : makeMirror(now, signal.version),
    readers: new Set(),
  }
  return entry
}

/** Stage all data, running status, remembered named views and run numbers without writing any Vue ref. */
const syncEntry = (system: Binding, found: Entry, ref: string): void => {
  const { value: now, run } = published(system, ref)
  if (now === undefined) {
    found.mirror?.stop()
    found.mirror = undefined
  } else {
    if (found.mirror === undefined) found.mirror = makeMirror(now, found.version)
    else syncMirror(found.mirror, now)
    for (const reader of found.readers) {
      reader.run = run
      if ('shown' in reader) reader.shown = found.mirror.view
    }
  }
  found.advance()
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
  const existing = boxes.get(key)
  const mine: Boxes = existing ?? {
    at: new Map(),
    slots: shallowReactive(Array.from({ length: slotCount }, () => 0)),
    next: 0,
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
      const { at, slots } = mine
      const revisions = Array.from({ length: slotCount }, () => 0)
      const subscription = subscribeBinding(system, (refs) => {
        let first = slotCount
        let last = -1
        for (const changed of refs) {
          const found = at.get(changed)
          if (found === undefined) continue
          syncEntry(system, found, changed)
          const slot = found.slot
          revisions[slot] = revisions[slot]! + 1
          first = Math.min(first, slot)
          last = Math.max(last, slot)
        }
        if (last < 0) return
        if (first === last) slots[first] = revisions[first]!
        else slots.splice(first, last - first + 1, ...revisions.slice(first, last + 1))
      })
      // Install cleanup first. If a wrapper throws, a nested mount can still own this subscription.
      mine.stop = subscription.stop
      subscription.start()
    }
    const current = mine.at.get(ref)
    if (current) found = current
    else {
      const now = readValue(system, ref)
      // A nested first read can have installed the same address in the meantime.
      // Allocate downward so Vue schedules earlier mounts first when adjacent slots change.
      found = mine.at.get(ref) ?? entryFor(now, mine.slots, slotCount - 1 - (mine.next++ % slotCount))
      mine.at.set(ref, found)
    }
  } catch (error) {
    release()
    throw error
  }
  if (found.mirror !== undefined) {
    reader.run = shownRun(system, { ref })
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
        if (mine.at.get(ref) === found) mine.at.delete(ref)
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
      return sendRun(system, { ref }, unwrapped, run, delivery)
    },
    child: ((name: string, key?: string) => system.at(address(childRef(), name, key))) as ChildOf<Shape>,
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
      if (disposed) freeze()
      else {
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
          if (!disposed) {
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
      const { value: liveNow, run: live } = published(system, target)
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
        const live = shownRun(system, { ref: currentRef })
        if (live !== undefined) currentReader.run = live
        return { ref: currentRef, run: currentReader.run }
      },
      () => (disposed ? currentRef : resolved.value),
    )
  }

  return {
    /** Gives an app the system its components read. */
    /** Opaque wrappers and stand-ins subscribe normally and send by address, without runtime run tracking. */
    provide: (app: App, system: BindingSource): void => void app.provide(SYSTEM, forBinding(toRaw(system))),
    useState,
  }
}
