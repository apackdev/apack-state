import { captureField, captureMirrors, capturePrototype, mirrorRaw, mirrors, resumeMirrors } from './mirrors.ts'
import { CaptureError, enumerate, Handover, invalid, type Adapter, type Header } from './ownership.ts'

// Only a call from a kernel may carry a private inspection straight to capture.
// A composing handler gets a fresh change. Even when it returns that change
// unchanged, the next call inspects it normally: the caller could have edited it.
type Position = 'change' | 'answer' | 'prepared'
interface Entry {
  readonly step: object
  readonly position: Position
}
const HANDLERS = Symbol.for('@apackdev/state/step-handlers/v1')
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

// Composed handlers can spread several edits into one change. Share the lookup
// by the invocation's raise function, even across installed copies. Neither a
// retained change nor a retained scope should keep discarded drafts alive.
class Drafts implements Adapter {
  readonly targets = new WeakMap<object, object>()
  // Keep only the original sources. Public copies can be freely changed.
  originals?: WeakMap<object, Header>
  // Source headers for comparing validated copies, never for reading them.
  copies?: WeakMap<object, Header>
  // A later direct call may receive a proxy created by an earlier edit.
  completed?: WeakMap<object, object>
  // A null entry identifies a public node that may still be edited.
  changes?: WeakMap<object, { change: Change; draft: boolean } | null>
  header(source: object): Header | undefined {
    return this.originals?.get(source)
  }
  resolve(value: object): object {
    return this.targets.get(value) ?? value
  }
  untracked<T>(run: () => T): T {
    return run()
  }
}
const DRAFTS = Symbol.for('@apackdev/state/drafts/v3')
const shared = globalThis as { [DRAFTS]?: WeakMap<object, Drafts> }
const drafts = (shared[DRAFTS] ??= new WeakMap<object, Drafts>())
// Public data tables keep only the fact that a move may filter their
// fields. Retaining a table must not retain the invocation's draft graph.
const finished = new Drafts()

export function rememberOriginal(key: object, header: Header): void {
  let group = drafts.get(key)
  if (!group) drafts.set(key, (group = new Drafts()))
  if (group.changes?.get(header.source) === null) return
  const saved = (group.originals ??= new WeakMap())
  saved.set(header.source, header)
  for (const [object, base] of header.inherited ?? []) saved.set(object, base)
}

export function registerDrafts(data: object, key?: object): WeakMap<object, object> {
  let group = key && drafts.get(key)
  if (!group) {
    group = new Drafts()
    if (key) drafts.set(key, group)
  }
  drafts.set(data, group)
  return group.targets
}

// Only a direct call needs a public copy. The kernel can continue to use
// the original graph and resolve draft references as it captures them.
export interface Composition {
  draft?: { local: ReadonlyMap<object, unknown>; owned: ((value: object) => boolean) | undefined }
  copy?: (value: unknown) => unknown
}

// The caller may retain the result, clone it, or edit it and return the
// original instead. Copy only this edit's new graph, once across both the
// change and its payload. Original descriptors belong to the source alone.
function editable(key: object, group: Drafts, { local, owned }: NonNullable<Composition['draft']>) {
  const copies = new Map<object, object>()
  const changes = (group.changes ??= new WeakMap())
  const queue: { copy: object; source: object; header: Header }[] = []
  const visit = (value: unknown): unknown => {
    if (typeof value !== 'object' || value === null) return value
    // Leave any still-open outer draft in the caller's hands.
    if (!local.has(value) && group.targets.has(value)) return group.completed?.get(value) ?? value
    const source = group.resolve(value)
    if (owned?.(source) || mirrorRaw.has(source)) return source
    const known = copies.get(source)
    if (known) return known
    const seen = group.header(source)
    const header: Header = seen ?? { source, proto: capturePrototype(source), enumeration: undefined }
    const proto = header.proto
    const array = Array.isArray(source)
    if (!seen) rememberOriginal(key, header)
    if (mirrors.fields?.wrappers?.has(source)) header.observed = mirrors.fields
    if (header.observed?.wrappers?.has(source)) return source
    if (
      ArrayBuffer.isView(source) ||
      (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
    )
      return source
    // A mirror wrapper keeps its own identity history. Preserve the candidate
    // and its observed keys for validation in the kernel.
    const enumeration = (header.enumeration ??= enumerate(source))
    if (!Array.isArray(enumeration)) return source
    // Another direct call can put a reference to this draft in an earlier
    // public result. Resolve it in place where possible. A locked edge
    // requires rebuilding the container, even when it is already public.
    const previous = changes.get(source) === null
    const locked =
      previous &&
      enumeration.some((name) => {
        const field = Object.getOwnPropertyDescriptor(source, name)
        return (
          field && !field.configurable && !field.writable && field.value !== null && typeof field.value === 'object'
        )
      })
    const copy: object = previous && !locked ? source : array ? [] : (Object.create(proto) as object)
    if (copy !== source) {
      changes.set(copy, null)
      ;(group.copies ??= new WeakMap()).set(copy, header)
    }
    copies.set(source, copy)
    queue.push({ copy, source, header })
    return copy
  }
  return (root: unknown) =>
    inspectingResult(key, () =>
      captureMirrors(() => {
        const result = visit(root)
        for (let item = queue.pop(); item; item = queue.pop()) {
          const { source, copy, header } = item
          const enumeration = (header.enumeration ??= enumerate(source))
          const keys = Array.isArray(enumeration) ? enumeration : enumeration.keys
          const fields = (header.partial ??= new Map())
          let length: PropertyDescriptor | undefined
          for (let i = 0; i < keys.length; i++) {
            const name = keys[i]!
            if (!header.fields && !fields.has(name)) fields.set(name, captureField(source, name))
            const desc = header.fields ? header.fields[i] : fields.get(name)
            if (!desc) continue
            if (name === 'length' && Array.isArray(copy)) {
              length = desc
              continue
            }
            const field = 'value' in desc ? { ...desc, value: visit(desc.value) } : desc
            if (source !== copy || !Object.is(field.value, desc.value)) Object.defineProperty(copy, name, field)
          }
          // Applying a short length can silently delete even invalid fields.
          // Let the indices set the lower bound first, in any key order.
          if (Array.isArray(copy)) {
            const n: unknown = length?.value
            if (typeof n !== 'number' || !Object.is(n >>> 0, n) || n < copy.length)
              throw new CaptureError('a draft assigned an array with an invalid length')
            if (copy !== source) Object.defineProperty(copy, 'length', length!)
          }
        }
        const completed = (group.completed ??= new WeakMap())
        for (const proxy of local.keys()) {
          const source = group.resolve(proxy)
          completed.set(proxy, copies.get(source) ?? source)
        }
        return result
      }),
    )
}

export function draftsOf(data: unknown): Adapter | undefined {
  return (typeof data === 'object' && data !== null) || typeof data === 'function' ? drafts.get(data) : undefined
}

// The typed door looks for drafts before the kernel sees the change. Keep the
// observation with its result, never on the caller's source. Rebuilding a
// definition or passing it to another installed copy can wrap it again.
class Inspected {
  readonly #header: Header
  #kept: ReadonlySet<string> | undefined
  declare readonly at: unknown
  declare data: unknown
  constructor(header: Header, at: PropertyDescriptor | undefined, data: unknown, enumerable?: boolean) {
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
    const out = {}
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
        direct.copy = editable(key, drafts.get(this.data as object)!, direct.draft)
        data.value = direct.copy(data.value)
        drafts.set(data.value as object, finished)
      }
      Object.defineProperty(out, 'data', { ...data, configurable: true })
    }
    if (key) {
      const changes = (drafts.get(key)!.changes ??= new WeakMap())
      changes.set(out, null)
      // A spread can lose the helper while keeping the original change.
      // Never associate its caller's edits with that original identity.
      if (!changes.has(this.#header.source)) {
        const draft = direct.draft !== undefined
        changes.set(this.#header.source, { change: this, draft })
      }
    }
    return out
  }
  // The last typed wrapper decides which fields survive. Until the kernel
  // takes the change, a caller may still spread it or select another target.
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
    drafts.set(selected, drafts.get(change) ?? drafts.get(data)!)
    return new Inspected(change.#header, Object.getOwnPropertyDescriptor(change, 'at'), selected)
  }
  get envelope(): Header {
    return this.#header
  }
  access(payload?: Handover): Handover {
    return new Handover(payload?.result, this.#header, drafts.get(this) ?? draftsOf(this.data))
  }
}
const CHANGE = Symbol.for('@apackdev/state/inspected-change/v3')
const registry = globalThis as { [CHANGE]?: typeof Inspected }
const Change = (registry[CHANGE] ??= Inspected)
export type Change = Inspected

export const draftTable = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && drafts.has(value) && !Change.known(value)

// A typed handler may call and spread another handler. Suspend its own
// scope only while inspecting the returned envelope, then let the explicit
// draft run normally. A trap can run another system before it returns.
const READING = Symbol.for('@apackdev/state/inspecting-change/v1')
const scopes = globalThis as { [READING]?: object[] }
const reading = (scopes[READING] ??= [])
export const inspecting = (key: object): boolean => reading.includes(key)
export function inspectingResult<T>(key: object, read: () => T): T {
  reading.push(key)
  try {
    return read()
  } finally {
    reading.pop()
  }
}

export function inspectChange(key: object, value: unknown, parent?: object): Change {
  reading.push(key)
  try {
    const group = drafts.get(key)
    const change = inspect(value, parent, group)
    if (group && change !== value) drafts.set(change, group)
    return change
  } finally {
    reading.pop()
  }
}

// Returning a scope or a different composed change can keep the group
// alive. No consumer needs its discarded alternatives past this invocation.
export function endComposition(key: object): void {
  const group = drafts.get(key)
  if (group) {
    drafts.delete(key)
    delete group.changes
  }
}

// Only the final return may reuse a completed edit. Direct calls still
// produce independent copies, and raw handlers cannot return a draft.
export function finalChange(key: object, value: unknown, typed: boolean, parent?: object): Change {
  const entry = typeof value === 'object' && value !== null ? drafts.get(key)?.changes?.get(value) : undefined
  if (!entry) return inspectChange(key, value, parent)
  if (value === parent) throw invalid('next', [], 'holds itself, so it is not plain data')
  if (!typed && entry.draft) throw invalid('data', [], 'is not plain data (function)')
  return entry.change
}

// A raw event can spread a typed edit into a new data table. Hand over
// that invocation's draft aliases without granting permission to run edits.
export function composedChange<T>(key: object, next: T): T {
  if (typeof next !== 'object' || !next || Change.known(next) || !drafts.has(key)) return next
  return finalChange(key, next, false) as T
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
  const proto: object | null = previous ? previous.proto : capturePrototype(next)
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
      const partial = new Map<PropertyKey, PropertyDescriptor | undefined>()
      const read = (key: string) => {
        const field = Object.getOwnPropertyDescriptor(source, key)
        partial.set(key, field)
        // Inherited controls work on a direct return but never spread.
        return field?.enumerable ? { ...field, enumerable: false } : field
      }
      // The tagged parent was already checked for a thenable and has a
      // plain prototype. Only its own change fields remain to be read.
      if (source !== parent) then ??= read('then')
      at ??= read('at')
      data ??= read('data')
      if (source === parent) break
      base = Object.getPrototypeOf(source)
      seen.set(source, { source, proto: base, enumeration: undefined, partial })
    }
    if (!at && !data) throw new CaptureError(badChange)
  }
  if (then && (!('value' in then) || typeof then.value === 'function')) throw new CaptureError(badChange)
  if ((data && !('value' in data)) || (at && !('value' in at) && !at.get)) throw new CaptureError(badChange)
  return new Change(header, at, data?.value, data?.enumerable)
}
