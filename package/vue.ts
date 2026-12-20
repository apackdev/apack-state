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
// Each binding installation stages its own mirrors and runs before notifying Vue once.
// A sync watcher spanning installations can see them publish in turn. The revision counters are plain
// so sending inside an effect never tracks them. Lazy per-field `computed` slots (held via `WeakRef` + `FinalizationRegistry` so
// unsubscribed slots and dynamic keys are collected once readers unmount) compare values by identity (`Object.is`).
// For native readers within one installation this gives:
// - zero torn snapshots and zero duplicate runs even for `{ flush: 'sync' }` watchers reading multiple fields or `within`,
// - zero needless runs of `watchEffect` or `computed` reading untouched fields (or sending without reading state),
// - exact kernel key order (`Reflect.ownKeys`) on `data`, `pending`, `armed`, and their per-key tables,
// - identity-stable read-only mirror proxies for the outer snapshot containers (`state.value`, `data`, `pending`,
//   `armed`, and per-key `pending`/`armed` tables) whose field values are handed out as the kernel froze them, never
//   copied and never deep-proxied. `Bound.send` resolves mirrors as the host captures the event,
//   leaving editable form values with the sender. For native reads, `toRaw(bound.state.value)` gives the frozen
//   snapshot for `System.send` or `structuredClone`. A projected reader exposes its provider's displayed value.
//   In a per-key table, use `Object.hasOwn(table, id)` or `id in table` for arbitrary IDs.
//   Absent `__v_isReadonly`, `__v_isShallow` and `__v_raw` read as Vue flags. An active `__v_raw` ID makes
//   `toRaw(table)` return true. In that case read the table through `toRaw(bound.state.value)`.
//   Whole-state or whole-data watches use `{ deep: true }` or a field getter (shallow `watch(bound.state, cb)` fires only on start,
//   stop, target change, or when an outer watcher observes scope disposal snapping to the frozen kernel snapshot).
import {
  computed,
  customRef,
  getCurrentScope,
  getCurrentWatcher,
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
import { outsideHandler } from '../contract/change.ts'
import { entryPoints } from '../contract/ports.ts'
import type { AnyEvent, Armed, Pending, Value } from '../contract/index.ts'
import type { AnyState, Asks, Read, Shape, State } from '../door/index.ts'
import {
  mirrors,
  mirrorKeys,
  mirrorField,
  mirrorKey,
  directCapture,
  inspectingView,
  projectedField,
  projectedKeys,
  projectedParent,
  registerMirror,
  revision,
} from '../contract/mirrors.ts'
import { eventCapture, untracked } from './vue-mirrors.ts'
import { takeDelivery } from '../host/delivery.ts'
import {
  address,
  forBinding,
  projectedRead,
  bindingKey,
  subscribeBinding,
  sendByAddress,
  sendRun,
  type ChildOf,
  type Handle,
  type Shown,
  type Binding,
  type BindingSource,
} from '../runtime/index.ts'

export type { BindingSource }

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

/** Removes collected `WeakRef` slot entries from per-record slot maps so dynamic keys never accumulate. */
const slotCleanup = new FinalizationRegistry<{
  readonly map: Map<PropertyKey, WeakRef<object>>
  readonly key: PropertyKey
  readonly ref: WeakRef<object>
}>(({ map, key, ref }) => {
  if (map.get(key) === ref) map.delete(key)
})

const asValue = (raw: Partial<Value> | undefined): Value | undefined => {
  if (raw === undefined) return undefined
  const { at, data, pending, armed } = raw
  const value =
    at !== undefined && data !== undefined && pending !== undefined && armed !== undefined
      ? (raw as Value)
      : {
          at: at ?? '',
          data: data ?? EMPTY_RECORD,
          pending: pending ?? EMPTY_RECORD,
          armed: armed ?? EMPTY_RECORD,
        }
  projectedParent(value, value === raw ? 'root' : raw)
  if (pending && typeof pending === 'object') projectedParent(pending, 'group')
  if (armed && typeof armed === 'object') projectedParent(armed, 'group')
  return value
}

// A provider owns its projection. The same raw snapshot can have different views in
// different apps, and a pending route send needs the view of its own committed step.
const readValue = outsideHandler((system: Binding, ref: string, previous?: Value): Value | undefined => {
  const { ops, views } = system
  if (!ops) return asValue(system.read({ ref }))
  let snapshot = ops.read(ref)
  if (!views) return snapshot
  for (let attempt = 0; attempt < 2; attempt++) {
    const cached = snapshot && views.get(snapshot)
    if (cached) return cached
    // During publication the host queues nested sends. On first mount a decorator can
    // synchronously replace this run before the subscription has an entry to update.
    const run = previous === undefined ? ops.run(ref) : undefined
    const view = asValue(projectedRead(system, ref, previous))
    if (previous === undefined) {
      const current = ops.read(ref)
      if (current !== snapshot || run !== ops.run(ref)) {
        snapshot = current
        continue
      }
    }
    if (snapshot && view) views.set(snapshot, view)
    else if (snapshot !== view) throw new Error('A Vue binding must preserve whether its state is running')
    return view
  }
  throw new Error(`A Vue projection keeps changing ${ref} during its first read`)
})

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

interface EachTracker {
  keysVer: number
  readonly view: Readonly<Record<string, true>>
}

interface Mirror {
  current: Value
  readonly version: ComputedRef<number>
  readonly view: Value
  dataKeysVer: number | undefined
  pendingKeysVer: number
  armedKeysVer: number
  readonly pendingEach: Map<string, EachTracker>
  readonly armedEach: Map<string, EachTracker>
  stopped: boolean
  readonly stop: () => void
}

type Transform = (prop: PropertyKey, value: unknown) => unknown

// A forwarded mirror must expose an accessor as such so capture can
// refuse it at its original path, without evaluating the projection.
const mirrorDescriptor = (prop: PropertyKey, field: PropertyDescriptor | undefined, transform?: Transform) => {
  if (!field) return undefined
  if (!('value' in field)) return { ...field, configurable: true }
  return {
    configurable: true,
    enumerable: !!field.enumerable,
    writable: false,
    value: transform ? transform(prop, field.value) : field.value,
  }
}

const trackKeys = (mirror: Mirror, describe: (prop: PropertyKey) => PropertyDescriptor | undefined) => {
  interface KeySlot {
    readonly visibility: ComputedRef<boolean | undefined>
    current: boolean | undefined | null
  }
  const keySlots = new Map<PropertyKey, WeakRef<KeySlot>>()
  const keySlot = (prop: PropertyKey): KeySlot => {
    let slot = keySlots.get(prop)?.deref()
    if (slot === undefined) {
      // Track presence and visibility only. A descriptor read supplies the field
      // to the computed too, so a projection's trap runs just once per read.
      const created: KeySlot = {
        current: null,
        visibility: computed(() => {
          void mirror.version.value
          return created.current === null ? describe(prop)?.enumerable : created.current
        }),
      }
      slot = created
      const ref = new WeakRef(slot)
      keySlots.set(prop, ref)
      slotCleanup.register(slot, { map: keySlots, key: prop, ref })
    }
    return slot
  }

  const hasOf = (prop: PropertyKey): boolean =>
    mirror.stopped ? describe(prop) !== undefined : keySlot(prop).visibility.value !== undefined

  const descriptorOf = (prop: PropertyKey): PropertyDescriptor | undefined => {
    const field = describe(prop)
    // Bound.send isolates its own effect. A proxy trap can also trigger
    // a synchronous watcher here, and that watcher still needs its keys.
    if (mirror.stopped) return field
    const slot = keySlot(prop)
    slot.current = field?.enumerable
    try {
      void slot.visibility.value
    } finally {
      slot.current = null
    }
    return field
  }

  return { hasOf, descriptorOf }
}

// A child mirror does not own its parent's fields. Traverse the parent through
// descriptors during inspection, even when the projection is a proxy.
type Container = Record<PropertyKey, unknown>
type ReadMode = 'read' | 'inspect'
const containerAt = (parent: object, key: string, mode: ReadMode, optional = false): Container => {
  let value: unknown
  if (mode === 'read') value = Reflect.get(parent, key)
  else {
    const field = projectedField(parent, key)
    if (!field && !optional) throw new Error('the projection has no descriptor for ' + key)
    if (field && !('value' in field)) throw new Error('the projection reads ' + key + ' through a getter')
    value = field?.value
  }
  return value !== null && typeof value === 'object' ? (value as Container) : EMPTY_RECORD
}

// A wrapper trap can wake a synchronous watcher of this very view. Vue
// exposes the watcher while running its callback, but not while running a
// watch source getter. In Vue 3.5 the tracking link also identifies the
// current subscriber. Reuse a probe only while idle. Once it has tracked
// an effect it belongs to that capture alone and is never triggered.
const readerProbe = () =>
  customRef<unknown>((track) => ({
    get: () => (track() as unknown as { sub?: unknown } | undefined)?.sub,
    set: deny,
  }))
let idle = readerProbe()
function outsideEffect() {
  if (getCurrentWatcher()) return false
  if (idle.value === undefined) return true
  idle = readerProbe()
  return false
}
function sameReader(): () => boolean {
  const watcher = getCurrentWatcher()
  // The callback's watcher can differ from the active subscriber. A
  // binding already knows its temporary subscriber, a direct send must
  // observe the actual one before a trap can wake a different reader.
  const expected = mirrors.effect
  if (expected) {
    let probe: ReturnType<typeof readerProbe> | undefined
    return () => {
      if (getCurrentWatcher() !== watcher) return false
      const actual = (probe ??= readerProbe()).value
      return actual === undefined || actual === expected
    }
  }
  const probe = idle
  const owner = probe.value
  if (owner === undefined && !watcher) return outsideEffect
  idle = readerProbe()
  return () => getCurrentWatcher() === watcher && probe.value === owner
}

// A facade can mount the first reader inside its ownKeys trap.
mirrors.enter ??= <T>(read: () => T, direct: boolean): T => {
  const run = () => {
    mirrors.current = sameReader()
    mirrors.effect = undefined
    return read()
  }
  // Direct inputs track reactive values as usual. Checking a handler
  // result must not subscribe the sender, even inside a watch source
  // or a bare effect, where Vue exposes no current watcher.
  return direct || mirrors.effect ? run() : untracked(run)
}
mirrors.direct ??= directCapture

function inspectWrapper(view: object): void {
  if (mirrors.probing === undefined) return
  const current = mirrors.current ?? sameReader()
  if (current()) mirrors.probing = () => view
}

const makeTracked = (
  mirror: Mirror,
  getObj: (mode: ReadMode) => Container,
  getKeysVer: () => number,
  kind: 'data' | 'group' | 'keys',
  transform?: Transform,
): Readonly<Record<string, unknown>> => {
  const proto = kind === 'data' ? Object.prototype : null
  const { hasOf, descriptorOf } = trackKeys(mirror, (prop) => Reflect.getOwnPropertyDescriptor(getObj('read'), prop))
  const valSlots = new Map<PropertyKey, WeakRef<ComputedRef<unknown>>>()
  const keysSlot = computed(() => {
    void mirror.version.value
    return getKeysVer()
  })

  const readProp = (prop: PropertyKey): unknown => {
    const obj = getObj('read')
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

  const rawCarrier = {
    get __v_isReactive(): boolean {
      return true
    },
    get __v_raw(): Record<PropertyKey, unknown> {
      return getObj('read')
    },
  }

  const view: Record<string, unknown> = new Proxy(Object.create(proto) as Record<string, unknown>, {
    get: (_, prop, receiver) => {
      // Track the key even while absent. An application key takes precedence over Vue's flag.
      const v = valOf(prop)
      if (v === MISSING) {
        if (prop === '__v_isReadonly') return true
        if (prop === '__v_isShallow') return kind !== 'group'
        if (prop === '__v_raw') return rawCarrier
        return proto !== null ? Reflect.get(proto, prop, receiver) : undefined
      }
      // Vue's deep traversal stops at its skip and ref flags. If an application
      // owns one, collect the dependencies Vue would otherwise miss. A per-key
      // table has only true entries, so its key revision covers every change.
      if (!mirror.stopped && ((prop === '__v_skip' && v) || (prop === '__v_isRef' && v === true))) {
        void keysSlot.value
        if (kind !== 'keys') {
          for (const key of Object.keys(getObj('read'))) {
            const field = valOf(key)
            if (kind === 'group' && field !== null && typeof field === 'object') Reflect.ownKeys(field)
          }
        }
      }
      return v
    },
    getPrototypeOf: () => {
      inspectWrapper(view)
      return proto
    },
    isExtensible: () => {
      inspectWrapper(view)
      return true
    },
    has: (_, prop) => hasOf(prop) || (proto !== null && prop in proto),
    ownKeys: () => {
      if (inspectingView(view)) return mirrorKeys(projectedKeys(getObj('inspect')))
      if (!mirror.stopped) void keysSlot.value
      return mirrorKeys(Reflect.ownKeys(getObj('read')))
    },
    getOwnPropertyDescriptor: (_, prop) => {
      if (prop === mirrorKey) return { configurable: true, value: view }
      const field = inspectingView(view) ? mirrorField(getObj('inspect'), prop) : descriptorOf(prop)
      return mirrorDescriptor(prop, field, transform)
    },
    set: deny,
    deleteProperty: deny,
    defineProperty: deny,
    setPrototypeOf: deny,
    preventExtensions: deny,
  })
  registerMirror(
    view,
    (track) => {
      if (track && !mirror.stopped) void mirror.version.value
      return getObj(track ? 'read' : 'inspect')
    },
    kind === 'group',
  )
  return view
}

const makeGroupView = (
  mirror: Mirror,
  group: 'pending' | 'armed',
  getKeysVer: () => number,
  eachMap: Map<string, EachTracker>,
): Readonly<Record<string, Pending | Armed>> => {
  const getGroup = (mode: ReadMode) => containerAt(revision(mirror, mode), group, mode)
  const eachOf = (name: string): Readonly<Record<string, true>> => {
    let tracker = eachMap.get(name)
    if (tracker === undefined) {
      const created: EachTracker = {
        keysVer: 0,
        view: undefined as unknown as Readonly<Record<string, true>>,
      }
      const view = makeTracked(
        mirror,
        (mode) => containerAt(getGroup(mode), name, mode, true),
        () => created.keysVer,
        'keys',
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

  return makeTracked(mirror, getGroup, getKeysVer, 'group', (prop, value) =>
    typeof prop === 'string' && value !== null && typeof value === 'object' ? eachOf(prop) : value,
  ) as Readonly<Record<string, Pending | Armed>>
}

const makeMirror = (now: Value, { version, system }: Entry): Mirror => {
  const mirror: Mirror = {
    current: now,
    version,
    view: undefined as unknown as Value,
    // Until keysSlot runs there is no observed order to invalidate. The first
    // read (including deep tracking) enables comparison for this mirror's life.
    // Skipping enumeration on providers could skip a trap or change when it throws.
    dataKeysVer: system.ops && !system.views ? undefined : 0,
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
    (mode) => containerAt(revision(mirror, mode), 'data', mode),
    () => (mirror.dataKeysVer ??= 0),
    'data',
  )
  const pendingView = makeGroupView(mirror, 'pending', () => mirror.pendingKeysVer, mirror.pendingEach)
  const armedView = makeGroupView(mirror, 'armed', () => mirror.armedKeysVer, mirror.armedEach)

  const readField = (prop: PropertyKey): unknown => {
    if (prop === 'at') return mirror.stopped ? mirror.current.at : atSlot.value
    if (prop === 'data') return dataView
    if (prop === 'pending') return pendingView
    if (prop === 'armed') return armedView
    return MISSING
  }
  const { descriptorOf } = trackKeys(mirror, (prop) => projectedField(mirror.current, prop, 'read'))
  const display: Transform = (prop, value) => (prop === 'at' ? value : readField(prop))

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
    getPrototypeOf: () => {
      inspectWrapper(stateView)
      return Object.prototype
    },
    isExtensible: () => {
      inspectWrapper(stateView)
      return true
    },
    has: (_, prop) =>
      prop === 'at' || prop === 'data' || prop === 'pending' || prop === 'armed' || prop in Object.prototype,
    ownKeys: () => {
      inspectingView(stateView)
      return mirrorKeys(['at', 'data', 'pending', 'armed'])
    },
    getOwnPropertyDescriptor: (_, prop) => {
      if (prop === mirrorKey) return { configurable: true, value: stateView }
      if (prop !== 'at' && prop !== 'data' && prop !== 'pending' && prop !== 'armed') return undefined
      const field = inspectingView(stateView) ? projectedField(revision(mirror, 'inspect'), prop) : descriptorOf(prop)
      return mirrorDescriptor(prop, field, display)
    },
    set: deny,
    deleteProperty: deny,
    defineProperty: deny,
    setPrototypeOf: deny,
    preventExtensions: deny,
  })
  registerMirror(
    stateView,
    (track) => {
      if (track && !mirror.stopped) void mirror.version.value
      return revision(mirror, track ? 'read' : 'inspect')
    },
    true,
  )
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
  if (prev === now) return
  if (mirror.dataKeysVer !== undefined && prev.data !== now.data && keysDiffer(prev.data, now.data))
    mirror.dataKeysVer += 1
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
  shown?: Mirror | undefined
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
  if (now !== undefined) entry.mirror = makeMirror(now, entry)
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
const syncEntry = (found: Entry, now: Value | undefined, run: number | undefined): void => {
  if (now === undefined) {
    found.mirror?.stop()
    found.mirror = undefined
  } else {
    if (found.mirror === undefined) found.mirror = makeMirror(now, found)
    else syncMirror(found.mirror, now)
    for (const reader of found.readers) {
      reader.run = run
      if ('shown' in reader) reader.shown = found.mirror
    }
  }
  found.run = run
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
        // A projection can inspect another binding or send a click. Finish every
        // provider's read before advancing any mirror or its readers' run numbers.
        const prepared: { entry: Entry; revision: number; value: Value | undefined; run: number | undefined }[] = []
        let failure: { error: unknown } | undefined
        for (const ref of refs) {
          const views = mine.at.get(ref)
          if (!views) continue
          for (const entry of views.values()) {
            try {
              const revision = entry.revision
              const value = readValue(entry.system, ref, entry.mirror?.current)
              prepared.push({ entry, revision, value, run: entry.system.ops?.run(ref) })
            } catch (error) {
              // One failed projection or stand-in must not prevent publication of the others.
              failure ??= { error }
            }
          }
        }
        const changed: Entry[] = []
        for (const { entry, revision, value, run } of prepared) {
          // A read can retire the entry or synchronously publish a newer value.
          if (!entry.readers.size || entry.revision !== revision) continue
          try {
            syncEntry(entry, value, run)
            changed.push(entry)
          } catch (error) {
            failure ??= { error }
          }
        }
        try {
          publish(mine, changed)
        } catch (error) {
          failure ??= { error }
        }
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
    if ('shown' in reader) reader.shown = found.mirror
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
    send: outsideHandler((event: AnyEvent) => {
      const delivery = takeDelivery(state)
      const { ref, run } = target()
      if (!system.ops) return sendByAddress(system, ref, event as never, eventCapture)
      const { views } = system
      if (!views || !delivery) return sendRun(system, { ref }, event as never, run, delivery, eventCapture)
      return sendRun(system, { ref }, event as never, run, delivery, eventCapture).then(() => {
        const receipt = delivery.published
        if (!receipt?.value) return
        if (delivery.batchEnd) delivery.batchEnd = views.get(delivery.batchEnd)
        const value = views.get(receipt.value)
        if (value) delivery.published = { ...receipt, value }
        else delete delivery.published
      })
    }),
    child: outsideHandler((name: string, key?: string) => {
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
        // Disposal can run inside a capture that still sees an older revision.
        const last = reader.shown?.current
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
        const value = frozen.value?.value ?? live?.box.value ?? reader.shown?.view
        if (value === undefined) throw new Error(`${ref} is read by a component, and no state has run there`)
        return value
      })
      // The host can call log after advancing its snapshot but before staging
      // this binding. The run must travel with the view the reader actually saw.
      return bound(system, state, () => ({ ref, run: reader.run }))
    }
    // Derive the address through a pull-based `computed` so `Bound.child` and `Bound.state` share one glitch-free
    // reactive node (zero torn reads or duplicate sync runs even for chained `useState(() => mid.child(...))` regardless
    // of mount order, no extraneous getter deps when the address stays the same, and no `watch` `oldValue` clobbering
    // on re-entrant redirects). `Bound.send` peeks `resolved.value` without subscribing the sender, switches this
    // binding if the address moved, and reads its staged run (or last shown run while stopped / after dispose).
    // A reader mounted by the address getter still belongs to the caller's scope.
    const resolved = computed(outsideHandler(() => toValue(source).ref))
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
    const peekRef = (): string => untracked(() => resolved.value)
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
          // and mid-step disposal always pairs the snapshot and run from the same published state.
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
        if (!disposed) switchTo(peekRef())
        return { ref: currentRef, run: currentReader.run }
      },
      () => (disposed ? currentRef : resolved.value),
    )
  }

  return entryPoints({
    /** Each app sees its own read projection. Stand-ins send by address and need at only for child. */
    provide: <Source extends BindingSource>(app: App, system: Source): void =>
      void app.provide(SYSTEM, forBinding(toRaw(system))),
    useState,
  })
}
