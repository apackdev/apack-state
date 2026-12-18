import { captureField, captureMirrors, capturePrototype, mirrors } from './mirrors.ts'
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
  parent?: Drafts
  // Keep only the original sources. Public copies can be freely changed.
  originals?: WeakMap<object, Header>
  // A null entry identifies a public change that may still be edited.
  changes?: WeakMap<object, { change: Change; draft: boolean } | null>
  header(source: object): Header | undefined {
    return this.originals?.get(source) ?? this.parent?.header(source)
  }
  resolve(value: object): object {
    return this.targets.get(value) ?? this.parent?.resolve(value) ?? value
  }
  untracked<T>(run: () => T): T {
    return run()
  }
}
const DRAFTS = Symbol.for('@apackdev/state/drafts/v3')
const shared = globalThis as { [DRAFTS]?: WeakMap<object, Drafts> }
const drafts = (shared[DRAFTS] ??= new WeakMap<object, Drafts>())

export function rememberOriginal(key: object, header: Header): void {
  let group = drafts.get(key)
  if (!group) drafts.set(key, (group = new Drafts()))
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

// If the caller returns the original helper instead of the editable copy,
// use the rows as this draft left them. Other edits in the same invocation
// (including an enclosing draft still in progress) keep their usual lookup.
export function retainDraft(data: object, original: object): WeakMap<object, object> {
  const group = new Drafts()
  group.parent = drafts.get(data)!
  drafts.set(original, group)
  return group.targets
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
  plain(key: object, saved?: object): object {
    // A composing handler may use the original envelope as answer data.
    // Its descriptors have already been observed in this invocation.
    // A public copy can pass through a second handler and still be
    // edited before its final return, even when returned as payload.
    if (key && !drafts.get(key)?.changes?.has(this.#header.source)) rememberOriginal(key, this.#header)
    const out = {}
    for (const key of ['at', 'data']) {
      const descriptor = Object.getOwnPropertyDescriptor(this, key)
      if (descriptor) Object.defineProperty(out, key, { ...descriptor, configurable: true })
    }
    if (key) {
      const changes = (drafts.get(key)!.changes ??= new WeakMap())
      changes.set(out, null)
      // A spread can lose the helper while keeping the original change.
      // Never associate its caller's edits with that original identity.
      if (!changes.has(this.#header.source)) {
        const draft = draftTable(saved)
        if (draft) this.data = saved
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
    drafts.set(selected, drafts.get(data)!)
    return new Inspected(change.#header, Object.getOwnPropertyDescriptor(change, 'at'), selected)
  }
  get envelope(): Header {
    return this.#header
  }
  access(payload?: Handover): Handover {
    return new Handover(payload?.result, this.#header, draftsOf(this.data) ?? drafts.get(this))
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
    const change = inspect(value, parent)
    const group = drafts.get(key)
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
  if (group?.changes) delete group.changes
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
function inspect(raw: unknown, parent?: object): Change {
  if (typeof raw !== 'object' || raw === null) throw new CaptureError(badChange)
  if (Change.known(raw)) return raw
  const direct = mirrors.direct
  return direct ? captureMirrors(() => readChange(direct.resolve(raw), parent)) : readChange(raw, parent)
}

function readChange(next: object, parent?: object): Change {
  if (next === parent) throw invalid('next', [], 'holds itself, so it is not plain data')
  if (Array.isArray(next)) throw new CaptureError(badChange)
  const proto: object | null = capturePrototype(next)
  const enumeration = enumerate(next)
  const keys = Array.isArray(enumeration) ? enumeration : enumeration.keys
  // oxlint-disable-next-line unicorn/no-new-array -- exactly one observation per key, including absences
  const fields = new Array<PropertyDescriptor | undefined>(keys.length)
  let at: PropertyDescriptor | undefined
  let data: PropertyDescriptor | undefined
  let then: PropertyDescriptor | undefined
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]!
    const field = captureField(next, key)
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
