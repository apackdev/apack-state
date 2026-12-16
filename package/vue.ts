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
// mirror swaps `current` atomically and bumps one step version (via a write-only counter so sending inside an effect
// never tracks the version), while lazy per-field `computed` slots (held via `WeakRef` + `FinalizationRegistry` so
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
  toRaw,
  toValue,
  watch,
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
  /** What is sent may be what was read from a state, as it is. Resolves once the step leaves, or rejects if its commit fails. */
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
  readonly version: ShallowRef<number>
  versionNum: number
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

const makeMirror = (now: Value): Mirror => {
  const version = shallowRef(0)
  const mirror: Mirror = {
    current: now,
    version,
    versionNum: 0,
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
  // Swap the backing snapshot atomically BEFORE triggering so no synchronous watcher ever sees a torn step.
  // Write a plain counter into `version.value` (never `+= 1`) so an effect that calls `bound.send` never tracks it.
  mirror.current = now
  mirror.versionNum += 1
  mirror.version.value = mirror.versionNum
}

/** Per-component reader state: tracks the run last shown to THIS binding at its current address. */
interface Reader {
  run: number | undefined
}

interface Entry {
  readonly ref: string
  readonly box: ShallowRef<Value | undefined>
  mirror: Mirror | undefined
  readonly readers: Set<Reader>
}

/** What every component reading one address shares: one mirror, told by one subscription for the whole system. */
interface Boxes {
  readonly at: Map<string, Entry>
  readonly stop: () => void
}
const boxes = new WeakMap<Binding, Boxes>()

const applyEntry = (found: Entry, now: Value | undefined): void => {
  if (now === undefined) {
    if (found.mirror === undefined) return
    // Stop tracking on the previous mirror while keeping its last snapshot readable for named readers.
    // Each reader keeps its own `r.run` so a click while shown nothing still names the ended run it last saw.
    found.mirror.stop()
    found.mirror = undefined
    found.box.value = undefined
  } else if (found.mirror === undefined) {
    const mirror = makeMirror(now)
    found.mirror = mirror
    found.box.value = mirror.view
  } else {
    syncMirror(found.mirror, now)
  }
}

const syncEntry = (system: Binding, found: Entry, ref: string): void => {
  const now = readValue(system, ref, found.mirror?.current)
  const nowRun = system.ops?.run(ref)
  if (now !== undefined) {
    if (nowRun !== undefined) {
      for (const r of found.readers) r.run = nowRun
    }
  }
  applyEntry(found, now)
}

const reading = (
  system: Binding,
  ref: string,
  reader: Reader,
): {
  readonly box: ShallowRef<Value | undefined>
  readonly view: Value | undefined
  readonly done: () => void
} => {
  // If an entry already exists for `ref` while an in-flight step has not yet updated it (inside a sync watcher on a
  // sibling address or an early `system.subscribe`), sync its readers' runs and mirror to `shown` BEFORE mutating
  // any box tables or adding `reader` so a throwing or unmounting watcher can never leak `reader` or orphan it.
  // Initial reads can throw, mount, or release the last reader. Finish them before taking ownership.
  readValue(system, ref)
  const existing = boxes.get(system)?.at.get(ref)
  if (existing !== undefined) syncEntry(system, existing, ref)
  let all = boxes.get(system)
  if (all === undefined) {
    const at: Boxes['at'] = new Map()
    // Observe the runtime that supplied the run, even when a decorator substitutes another subscription.
    const subscribe = system.ops?.subscribe ?? system.subscribe
    const off = system.subscribe === subscribe ? undefined : system.subscribe(() => {})
    const unsubscribe = subscribe((refs) => {
      let firstError: unknown
      let hasError = false
      for (const changed of refs) {
        const found = at.get(changed)
        if (found === undefined) continue
        try {
          syncEntry(system, found, changed)
        } catch (error) {
          if (!hasError) {
            firstError = error
            hasError = true
          }
        }
      }
      if (hasError) throw firstError
    })
    all = {
      at,
      stop: () => {
        unsubscribe()
        off?.()
      },
    }
    boxes.set(system, all)
  }
  const { value: liveNow, run: liveRun } = published(system, ref)
  let found = all.at.get(ref)
  if (found === undefined) {
    const mirror = liveNow === undefined ? undefined : makeMirror(liveNow)
    found = { ref, box: shallowRef<Value | undefined>(mirror?.view), mirror, readers: new Set() }
    all.at.set(ref, found)
  }
  if (liveRun !== undefined) reader.run = liveRun
  found.readers.add(reader)
  const mine = all
  let finished = false
  return {
    box: found.box,
    view: found.mirror?.view,
    done: () => {
      if (finished) return
      finished = true
      found.readers.delete(reader)
      if (found.readers.size > 0) return
      found.mirror?.stop()
      if (mine.at.get(ref) === found) mine.at.delete(ref)
      if (mine.at.size > 0) return
      if (boxes.get(system) === mine) {
        boxes.delete(system)
        mine.stop()
      }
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
      const reader: Reader = { run: undefined }
      let disposed = scope !== undefined && !scope.active
      let done: (() => void) | undefined
      let last: ShallowRef<Value | undefined> | undefined
      let lastShown: Value | undefined
      if (!disposed) {
        onScopeDispose(() => {
          disposed = true
          const finish = done
          done = undefined
          finish?.()
          const { value: liveNow, run: live } = published(system, ref)
          if (live !== undefined) reader.run = live
          const snap =
            liveNow ?? (lastShown === undefined ? undefined : (mirrorRaw.get(lastShown)?.() as Value | undefined))
          if (last !== undefined) last.value = snap
        })
      }
      if (disposed) {
        const { value: liveNow, run: live } = capture(system, ref)
        if (live !== undefined) reader.run = live
        last = shallowRef<Value | undefined>(liveNow)
      } else {
        const attached = reading(system, ref, reader)
        if (disposed) {
          attached.done()
          last = shallowRef<Value | undefined>(published(system, ref).value)
        } else {
          // A component that is being taken down still reads what it last drew. Use `view` (plain field, not
          // `box.value`) so calling `useState(name)` inside an active effect never tracks `box`.
          lastShown = attached.view
          last = shallowRef<Value | undefined>(attached.view)
          done = attached.done
          watch(
            attached.box,
            (now) => {
              if (now === undefined) return
              lastShown = now
              last!.value = now
            },
            { flush: 'sync' },
          )
        }
      }
      const state = computed(() => {
        if (last!.value === undefined) throw new Error(`${ref} is read by a component, and no state has run there`)
        return last!.value
      })
      return bound(
        system,
        state,
        () => {
          if (!disposed) {
            const live = system.views ? published(system, ref).run : shownRun(system, { ref })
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
    const boxRef = shallowRef<{ readonly box: ShallowRef<Value | undefined> } | undefined>(undefined)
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
        const live = system.views ? published(system, currentRef).run : shownRun(system, { ref: currentRef })
        if (live !== undefined) currentReader.run = live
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
