import type { Def } from './index.ts'
import { captureField, captureMirrors, mirrorRaw, mirrors, resumeMirrors } from './mirrors.ts'
import {
  CaptureError,
  enumerate,
  Handover,
  invalid,
  headerField,
  prototypeOf,
  observeEdit,
  ownerOf,
  rememberEdit,
  type EditReader,
  type EditNode,
  type Adapter,
  type Header,
  type stepping,
} from './ownership.ts'

// Only a call from a kernel may carry a private inspection straight to capture.
// A composing handler gets a fresh change. Even when it returns that change
// unchanged, the next call inspects it normally: the caller could have edited it.
type Position = 'change' | 'answer' | 'prepared'
interface Entry {
  readonly step: object
  readonly position: Position
}
// Incompatible draft versions must compose through the public function.
const HANDLERS = Symbol.for('@apackdev/state/step-handlers/v2')
const handlers = globalThis as { [HANDLERS]?: WeakMap<object, Entry> }
const entries = (handlers[HANDLERS] ??= new WeakMap<object, Entry>())

export function handler<T extends object>(direct: T, step: T, position: Position = 'change'): T {
  entries.set(direct, { step, position })
  return direct
}
// Installing an event as an answer makes its returned change ordinary data.
// Only the original position can consume the internal representation.
export function forStep<T extends object>(fn: T, position: Position = 'change'): T {
  const entry = entries.get(fn)
  return entry?.position === position ? (entry.step as T) : fn
}

// Scope decorators preserve the original handler's position and call path.
export function decorate<T extends object>(fn: T, wrap: (fn: T) => T): T {
  const direct = wrap(fn)
  const entry = entries.get(fn)
  return entry ? handler(direct, wrap(entry.step as T), entry.position) : direct
}

// Only the handler or draft executing at the top of the stack has a live
// scope. An empty slot during inspection keeps even a nested system from
// falling back to its caller. Direct calls share the original key, even if
// a wrapper replaces raise or calls through a second installation.
const INVOCATIONS = Symbol.for('@apackdev/state/composition/v1')
const invocations = globalThis as { [INVOCATIONS]?: (object | undefined)[] }
const calls = (invocations[INVOCATIONS] ??= [])
export function beginComposition(key: object): void {
  calls.push(key)
}
export function compositionKey(): object | undefined {
  return calls[calls.length - 1]
}

// Older doors and kernels share this inspection signal. They can still
// suspend an invocation while processing a directly composed change.
const READING = Symbol.for('@apackdev/state/inspecting-change/v1')
const scopes = globalThis as { [READING]?: object[] }
const reading = (scopes[READING] ??= [])
export const executing = (key: object): boolean => compositionKey() === key && !reading.includes(key)

function suspendHandler(key: object): void {
  calls[calls.length - 1] = undefined
  reading.push(key)
}
function resumeHandler(key: object): void {
  reading.pop()
  calls[calls.length - 1] = key
}

// A direct call hands control back to the outer handler after processing
// the entire result. Only the explicit edit within it can use the scope.
export function inspectingResult<T>(read: () => T): T {
  const key = compositionKey()
  if (!key) return read()
  suspendHandler(key)
  try {
    return read()
  } finally {
    resumeHandler(key)
  }
}

// A handler can enter a system synchronously. Neither host callbacks nor the
// runtime's argument reads may borrow its scope or draft inspections. Build
// the suspension callback only on that nested path.
function suspended<A extends unknown[], R>(run: (...args: A) => R, args: A): R {
  return inspectingResult(() => run(...args))
}
export function outsideHandler<F extends (...args: never[]) => unknown>(run: F): F {
  return ((...args: never[]) => (compositionKey() ? suspended(run, args) : run(...args))) as F
}

type Advance = Parameters<typeof stepping>[1]

// A synchronous call to another system suspends its caller until the whole
// step returns. The nested handler ends before its payload is captured.
export function isolateStep(advance: Advance): Advance {
  return (history, config, input, unit, handed) => {
    if (!calls.length) return advance(history, config, input, unit, handed)
    return inspectingResult(() => advance(history, config, input, unit, handed))
  }
}

export function runEdit(key: object, edit: () => unknown): unknown {
  resumeHandler(key)
  try {
    return edit()
  } finally {
    suspendHandler(key)
  }
}

// A standalone handler starts a fresh composition even if its caller passes
// the same scope every time, or supplies just the data for a draft.
export function standalone(key: object, fn: (...args: unknown[]) => unknown, args: unknown[]): unknown {
  beginComposition(key)
  try {
    return fn(...args)
  } finally {
    endComposition(key)
  }
}

interface Target {
  value: object
  // Later calls may encounter a proxy that belonged to a finished edit.
  completed?: object
}
class Drafts implements Adapter {
  readonly targets = new WeakMap<object, Target>()
  refused?: { error: unknown } | undefined
  // Keep only the original sources. Public copies can be freely changed.
  originals?: WeakMap<object, Header>
  // A null entry identifies a public node that may still be edited.
  changes?: WeakMap<object, { change: Change; draft: boolean; local?: ReadonlyMap<object, unknown> } | null> | undefined
  // A raw wrapper can forward a typed patch but cannot infer its destination
  // fields. Only fields already present in that patch can be discarded.
  moves?: WeakMap<object, { at: string; fields: Set<string> }>
  header(source: object): Header | undefined {
    return this.originals?.get(source)
  }
  resolve(value: object): object {
    const target = this.targets.get(value)
    return target?.completed ?? target?.value ?? value
  }
  untracked<T>(run: () => T): T {
    return run()
  }
}
// Version these tables and Inspected together. Earlier installations
// keep completed targets and patch metadata in separate weak maps.
const DRAFTS = Symbol.for('@apackdev/state/drafts/v4')
const shared = globalThis as { [DRAFTS]?: WeakMap<object, Drafts> }
const drafts = (shared[DRAFTS] ??= new WeakMap<object, Drafts>())
// Public data tables keep only the fact that a move may filter their
// fields. Retaining a table must not retain the invocation's draft graph.
const finished = new Drafts()

// The door constructs both private patches and the editable tables it
// returns. Attach their group directly without any public keys. As with
// snapshot ownership, forwarding a proxy or spreading a patch drops it.
class Plain {
  constructor(value: object) {
    return value
  }
}
class Patch extends Plain {
  readonly #group: Drafts
  constructor(value: object, group: Drafts) {
    super(value)
    this.#group = group
  }
  static of(value: object): Drafts | undefined {
    return #group in value ? value.#group : undefined
  }
}
const PATCH = Symbol.for('@apackdev/state/draft-patch/v1')
const tables = globalThis as { [PATCH]?: typeof Patch }
const DraftPatch = (tables[PATCH] ??= Patch)

function groupFor(key?: object): Drafts {
  let group = key && drafts.get(key)
  if (!group) {
    group = new Drafts()
    if (key) drafts.set(key, group)
  }
  return group
}

// A directly called handler can fail before it returns a change, even
// when no draft ran. Its caller cannot clear that failure by catching it.
export function refuseChange(key: object, error: unknown): void {
  groupFor(key).refused ??= { error }
}

export function rememberOriginal(key: object, header: Header): void {
  const group = groupFor(key)
  if (group.changes?.get(header.source) === null) return
  const saved = (group.originals ??= new WeakMap())
  saved.set(header.source, header)
  for (const [object, base] of header.inherited ?? []) saved.set(object, base)
}

export function registerDrafts(data: object, key?: object): WeakMap<object, Target> {
  const group = groupFor(key)
  new DraftPatch(data, group)
  return group.targets
}

// Only a direct call needs a public copy. The kernel can continue to use
// the original graph and resolve draft references as it captures them.
export interface Composition {
  // A private scalar patch the door just made. Never supplied by an application.
  scalar?: object
  draft?: { local: ReadonlyMap<object, unknown>; owned: ((value: object) => boolean) | undefined }
  copy?: (value: unknown) => unknown
}

// Allocate before filling so aliases and repairable cycles share a single
// destination. Reuse a caller's earlier row unless a locked link actually
// needs replacing. The walk returns children before their parents.
function buildEdit(graph: EditNode[], copies: Map<object, object>, changes: NonNullable<Drafts['changes']>) {
  const copied = (value: unknown) =>
    typeof value === 'object' && value !== null ? (copies.get(value) ?? value) : value
  let members: Set<object> | undefined
  for (const node of graph) {
    const { source, keys, record, fields } = node
    if (
      changes.get(source) === null &&
      !keys.some((key, i) => {
        const field = headerField(record, key)!
        if (field.configurable || field.writable || !('value' in field)) return false
        const child = fields[i]
        if (!Object.is(field.value, copied(child))) return true
        // Postorder leaves only back edges unresolved. A locked one may
        // need to point at a rebuilt ancestor before the caller repairs it.
        if (typeof child !== 'object' || child === null || copies.has(child)) return false
        members ??= new Set(graph.map((item) => item.source))
        return members.has(child)
      })
    ) {
      copies.set(source, source)
    } else {
      let copy: object
      if (node.scalar && (keys.length === 1 || keys.length === 2)) {
        // These descriptors already have ordinary literal attributes.
        // Computed keys also preserve an own __proto__ without a setter.
        copy = keys.length === 1 ? { [keys[0]!]: fields[0] } : { [keys[0]!]: fields[0], [keys[1]!]: fields[1] }
        node.value = copy
        rememberEdit(copy, node)
      } else copy = node.prototype === Array.prototype ? [] : Object.create(node.prototype)
      changes.set(copy, null)
      copies.set(source, copy)
    }
  }
  for (const node of graph) {
    if (node.value) continue
    const { source, record, keys, fields } = node
    const copy = copies.get(source)!
    let length: PropertyDescriptor | undefined
    let plain = true
    for (let i = 0; i < keys.length; i++) {
      const name = keys[i]!
      const desc = headerField(record, name)!
      if (name === 'length' && node.prototype === Array.prototype) {
        length = desc
        continue
      }
      const value = copied(fields[i])
      if (!('value' in desc) || typeof value === 'function') plain = false
      if (source === copy && Object.is(value, desc.value)) continue
      Object.defineProperty(copy, name, 'value' in desc ? { ...desc, value } : desc)
    }
    if (source === copy) continue
    if (length) Object.defineProperty(copy, 'length', length)
    if (plain) rememberEdit(copy, node)
  }
}

function complete(group: Drafts, local: ReadonlyMap<object, unknown>, copies?: Map<object, object>) {
  for (const proxy of local.keys()) {
    const target = group.targets.get(proxy)!
    target.completed = copies?.get(target.value) ?? target.value
  }
}

// A change and its payload share the same editable rows. Only proxies of
// an enclosing draft that is still open may cross this return.
function editable(key: object, group: Drafts, { local, owned }: NonNullable<Composition['draft']>) {
  const copies = new Map<object, object>()
  const changes = (group.changes ??= new WeakMap())
  const outer = (value: object) => !local.has(value) && group.targets.has(value)
  const edit: EditReader = {
    header: (value) => group.header(value),
    save: (header) => rememberOriginal(key, header),
    // A standalone caller's scope can be plain or belong to a different
    // kernel. A frozen row still keeps the identity of its actual owner.
    keep: (source) =>
      !!owned?.(source) || mirrorRaw.has(source) || outer(source) || copies.has(source) || !!ownerOf(source),
    resolve: (value) => {
      const target = group.targets.get(value)
      if (!target) return value
      // A payload and its patch both enter through the same private graph.
      // A saved reference from a previous call follows the public row.
      return local.has(value) ? target.value : (target.completed ?? value)
    },
    untracked: (read) => read(),
  }
  // Older callers of the shared change class enter this copy with a live scope.
  return (root: unknown) =>
    inspectingResult(() =>
      captureMirrors(() => {
        if (typeof root !== 'object' || root === null) return root
        const source = edit.resolve(root)
        buildEdit(observeEdit(source, edit), copies, changes)
        complete(group, local, copies)
        return copies.get(source) ?? source
      }),
    )
}

export function draftsOf(data: unknown): Adapter | undefined {
  return (typeof data === 'object' && data !== null) || typeof data === 'function'
    ? (DraftPatch.of(data) ?? drafts.get(data))
    : undefined
}

// The typed door looks for drafts before the kernel sees the change. Keep the
// observation with its result, never on the caller's source. Rebuilding a
// definition or passing it to another installed copy can wrap it again.
class Inspected {
  readonly #header: Header
  readonly #context: Drafts | undefined
  #kept: ReadonlySet<string> | undefined
  declare readonly at: unknown
  declare data: unknown
  constructor(
    header: Header,
    at: PropertyDescriptor | undefined,
    data: unknown,
    enumerable?: boolean,
    context?: Drafts,
  ) {
    this.#context = context
    this.#header = header
    // An absent field must not overwrite an earlier field in a spread. Keep
    // hidden fields hidden and defer a computed destination until it is read.
    if (at?.get) {
      const get = at.get
      Object.defineProperty(this, 'at', {
        enumerable: at.enumerable === true,
        get: () => Reflect.apply(get, header.source, []),
      })
    } else if (at?.enumerable) this.at = at.value
    else if (at) Object.defineProperty(this, 'at', { value: at.value })
    if (enumerable === false) Object.defineProperty(this, 'data', { value: data, writable: true })
    else if (enumerable || data !== undefined) this.data = data
  }
  static known(value: object): value is Inspected {
    return #header in value
  }
  // Keep hidden and inherited fields out of spreads. A computed destination
  // stays deferred, and the caller can still replace either field.
  plain(key: object, direct: Composition): object {
    // A composing handler may use the original envelope as answer data.
    // Its descriptors have already been observed in this invocation.
    // A public copy can pass through a second handler and still be
    // edited before its final return, even when returned as payload.
    if (key && !drafts.get(key)?.changes?.has(this.#header.source)) rememberOriginal(key, this.#header)
    let out = {}
    const at = Object.getOwnPropertyDescriptor(this, 'at')
    if (at) {
      if ('value' in at) Object.defineProperty(out, 'at', { ...at, writable: true, configurable: true })
      else
        Object.defineProperty(out, 'at', {
          ...at,
          configurable: true,
          set(value: unknown) {
            Object.defineProperty(this, 'at', {
              value,
              enumerable: !!at.enumerable,
              writable: true,
              configurable: true,
            })
          },
        })
    }
    const data = Object.getOwnPropertyDescriptor(this, 'data')
    if (data) {
      if (direct.draft) {
        const group = DraftPatch.of(this.data as object)!
        const draft = direct.draft
        if (direct.scalar && direct.scalar === data.value) {
          // Keep the original intact in case the caller discards its edits.
          const copy = { ...direct.scalar }
          data.value = copy
          ;(group.changes ??= new WeakMap()).set(copy, null)
          complete(group, draft.local)
          // A separate answer or prepared payload can still hold the draft.
          direct.copy = (value) => {
            const copyPayload = editable(key, group, draft)
            direct.copy = copyPayload
            return copyPayload(value)
          }
        } else {
          direct.copy = editable(key, group, draft)
          data.value = direct.copy(data.value)
        }
        new DraftPatch(data.value as object, finished)
      }
      if (!at && data.enumerable && data.writable) out = { data: data.value as unknown }
      else Object.defineProperty(out, 'data', { ...data, configurable: true })
    }
    if (key) {
      const group = drafts.get(key)!
      const changes = (group.changes ??= new WeakMap())
      if (direct.draft && typeof at?.value === 'string' && draftTable(data?.value)) {
        const fields = new Set(Object.keys(data.value))
        ;(group.moves ??= new WeakMap()).set(data.value, { at: at.value, fields })
      }
      changes.set(out, null)
      // A spread can lose the helper while keeping the original change.
      // Never associate its caller's edits with that original identity.
      if (!changes.has(this.#header.source)) {
        changes.set(
          this.#header.source,
          direct.draft ? { change: this, draft: true, local: direct.draft.local } : { change: this, draft: false },
        )
      }
    }
    return out
  }
  // Only the final destination can decide which fields survive.
  keep(fields: ReadonlySet<string> | undefined): void {
    this.#kept = fields
  }
  static finish(change: Inspected): Inspected {
    const kept = change.#kept
    if (!kept) return change
    const data = change.data
    if (!draftTable(data)) return change
    const keys = Reflect.ownKeys(data)
    if (keys.every((key) => typeof key !== 'string' || kept.has(key))) return change
    // The table may be reused or frozen. Copy descriptors without opening
    // values or invoking an accessor, even on a field the move drops.
    const selected = Object.create(Object.getPrototypeOf(data) as object | null) as object
    for (const key of keys) {
      const field = Object.getOwnPropertyDescriptor(data, key)!
      if (!field.enumerable || typeof key !== 'string' || kept.has(key)) Object.defineProperty(selected, key, field)
    }
    new DraftPatch(selected, change.#context ?? DraftPatch.of(data)!)
    return new Inspected(change.#header, Object.getOwnPropertyDescriptor(change, 'at'), selected)
  }
  get envelope(): Header {
    return this.#header
  }
  access(payload?: Handover): Handover {
    return new Handover(payload?.result, this.#header, this.#context ?? draftsOf(this.data))
  }
}
const CHANGE = Symbol.for('@apackdev/state/inspected-change/v4')
const registry = globalThis as { [CHANGE]?: typeof Inspected }
const Change = (registry[CHANGE] ??= Inspected)
export type Change = Inspected

export const draftTable = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !!DraftPatch.of(value)

// A direct call can cache the original before a later draft observes one
// of its rows. Give that original the shared group from the first read.
export function directChange(key: object, value: unknown, parent?: object): Change {
  return inspect(value, parent, groupFor(key))
}

// Returning a scope or a different composed change can keep the group
// alive. No consumer needs its discarded alternatives past this invocation.
export function endComposition(key: object): void {
  calls.pop()
  const group = drafts.get(key)
  if (group) {
    drafts.delete(key)
    group.changes = undefined
    // The first failed lookup wins even if a later call threw. Drop the
    // error before returning control to anyone who retained a draft patch.
    if (group.refused) {
      const failure = group.refused
      group.refused = undefined
      throw failure.error
    }
  }
}

/** The fields the states on `path` declare, read from the definition at `root`. */
const fieldsAlong = (root: Def, path: string): Set<string> => {
  const fields = new Set<string>(Object.keys(root.data ?? {}))
  let at: Def | undefined = root
  for (const name of path === '' ? [] : path.split('.')) {
    at = at?.states?.[name]
    for (const field of Object.keys(at?.data ?? {})) fields.add(field)
  }
  return fields
}

// Only the final return may reuse a completed edit. Direct calls still
// produce independent copies, and raw handlers cannot return a draft.
export function finalChange(key: object, value: unknown, typed: boolean, parent?: object): Change {
  const group = drafts.get(key)
  const entry = typeof value === 'object' && value !== null ? group?.changes?.get(value) : undefined
  if (!entry) return inspect(value, parent, group)
  if (value === parent) throw invalid('next', [], 'holds itself, so it is not plain data')
  if (!typed && entry.draft) throw invalid('data', [], 'is not plain data (function)')
  // Returning the original explicitly discards the public edits to this
  // draft. Saved references from other completed calls still follow theirs.
  if (entry.local) complete(group!, entry.local)
  return entry.change
}

// Use the active definition for both installed and forwarded moves. A
// direct call can come from a definition with a different set of fields.
export function selectMove(key: object, change: Change, root: Def, typed: boolean): Change {
  if (!draftTable(change.data)) return change
  const at: unknown = Object.getOwnPropertyDescriptor(change, 'at')?.value
  if (typeof at !== 'string') return change
  if (typed) change.keep(fieldsAlong(root, at))
  else {
    // In a raw handler only the original patch can drop fields. A spread
    // of its data and any newly added keys are explicit updates.
    const move = drafts.get(key)?.moves?.get(change.data)
    if (move?.at === at) {
      const kept = fieldsAlong(root, at)
      for (const field of Object.keys(change.data)) if (!move.fields.has(field)) kept.add(field)
      change.keep(kept)
    }
  }
  return change
}

export function composedChange<T>(key: object, next: T, root: Def): T {
  if (typeof next !== 'object' || !next) return next
  if (Change.known(next)) return selectMove(key, next, root, true) as T
  if (!drafts.has(key)) return next
  return inspectingResult(() => selectMove(key, finalChange(key, next, false), root, false)) as T
}

export function unpack(raw: unknown): Change {
  return Change.finish(inspect(raw))
}

const badChange = 'a handler returns a change or nothing, and is synchronous'

// A change can also be a node in the payload. Save every descriptor by
// position, including symbols, hidden fields and keys that disappeared.
function inspect(raw: unknown, parent?: object, group?: Drafts): Change {
  if (typeof raw !== 'object' || raw === null) throw new CaptureError(badChange)
  if (Change.known(raw)) return raw
  const direct = mirrors.direct
  return direct ? captureMirrors(() => readChange(direct.resolve(raw), parent, group)) : readChange(raw, parent, group)
}

function readChange(next: object, parent?: object, group?: Drafts): Change {
  if (next === parent) throw invalid('next', [], 'holds itself, so it is not plain data')
  if (Array.isArray(next)) throw new CaptureError(badChange)
  const previous = group?.header(next)
  if (previous?.observed) resumeMirrors(previous.observed)
  if (previous?.unreadable) throw new CaptureError(previous.unreadable)
  const proto = prototypeOf(next, previous)
  const enumeration = previous?.enumeration ?? enumerate(next)
  const keys = Array.isArray(enumeration) ? enumeration : enumeration.keys
  // oxlint-disable-next-line unicorn/no-new-array -- exactly one observation per key, including absences
  const fields = new Array<PropertyDescriptor | undefined>(keys.length)
  let at: PropertyDescriptor | undefined
  let data: PropertyDescriptor | undefined
  let then: PropertyDescriptor | undefined
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    const field = previous?.fields
      ? previous.fields[i]
      : previous?.partial?.has(key)
        ? previous.partial.get(key)
        : captureField(next, key)
    fields[i] = field
    if (field === undefined) continue
    if (key === 'at') at = field
    else if (key === 'data') data = field
    else if (key === 'then') {
      then = field
      if (field.enumerable) throw new CaptureError(badChange)
    } else if (typeof key === 'string' && field.enumerable) throw new CaptureError(`a change has no ${key}`)
  }
  const header: Header = { source: next, proto, enumeration, fields }
  if (mirrors.fields) header.observed = mirrors.fields
  // A class can provide inherited control fields. They are never payload fields.
  if (proto !== null && proto !== Object.prototype) {
    let base: object | null = proto
    const seen = new Map<object, Header>()
    header.inherited = seen
    while (base !== null && base !== Object.prototype && (!at || !data || !then)) {
      if (base === next || seen.has(base)) throw new CaptureError(badChange)
      const source: object = base
      const prior = group?.header(source)
      const record: Header = prior ?? { source, proto: null, enumeration: undefined }
      const read = (key: string) => {
        const field = headerField(record, key)
        // Inherited controls work on a direct return but never spread.
        return field?.enumerable ? { ...field, enumerable: false } : field
      }
      // The tagged parent was already checked for a thenable and has a
      // plain prototype. Only its own change fields remain to be read.
      if (source !== parent) then ??= read('then')
      at ??= read('at')
      data ??= read('data')
      if (source === parent) break
      base = prototypeOf(source, prior)
      record.proto = base
      seen.set(source, record)
    }
    if (!at && !data) throw new CaptureError(badChange)
  }
  if (then && (!('value' in then) || typeof then.value === 'function')) throw new CaptureError(badChange)
  if ((data && !('value' in data)) || (at && !('value' in at) && !at.get)) throw new CaptureError(badChange)
  // A spread can force the destination inside another handler. Guard it
  // here even when an older installation supplied the shared Change class.
  if (at?.get) {
    const get = at.get
    at = { ...at, get: () => inspectingResult(() => Reflect.apply(get, next, [])) }
  }
  return new Change(header, at, data?.value, data?.enumerable, group)
}
