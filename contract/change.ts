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
  type Fields,
  type Adapter,
  type Captured,
  type Header,
  type History,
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
const HANDLERS = Symbol.for('@apackdev/state/step-handlers/v4')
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
  return calls.length === 0 ? undefined : calls[calls.length - 1]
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

export function completedReference<T>(targets: WeakMap<object, Target>, value: T): T | object {
  return typeof value === 'object' && value !== null ? (targets.get(value)?.completed ?? value) : value
}

// A send or call is a separate handover. Resolve references to finished
// edits, but read an open draft as it is now, with fresh observations.
class Completed extends Handover {
  readonly targets: WeakMap<object, Target>
  constructor(targets: WeakMap<object, Target>) {
    super()
    this.targets = targets
  }
  override resolve(value: object): object {
    return super.resolve(completedReference(this.targets, value))
  }
}

// A trap in an event or call input cannot use the handler's scope. Suspend
// it only for the read, then let the handler continue even if capture threw.
export function captureEmission<T>(history: History, key: object, value: T, root: 'event' | 'input'): Captured<T> {
  if (typeof value !== 'object' || value === null) return history.take<T>(value, root)
  const group = drafts.get(key)
  const adapter = group?.changes ? (group.completed ??= new Completed(group.targets)) : undefined
  return inspectingResult(() => history.take<T>(value, root, adapter))
}

type Observations = WeakMap<object, Header>
type LocalDrafts = ReadonlyMap<object, { readonly orig: object }>
// A handler owns draft targets and may finish an explicit result later.
// Only the selected result can supply previously inspected control fields.
// A separate call, throw or bare return cannot discover them by looking
// up a source object encountered in an earlier edit.
// Otherwise, discarding a direct call, editing its source and returning
// that source would commit the discarded call's reading.
interface Continuation {
  control?: Header | undefined
  envelope?: Header | undefined
}

interface CompletedChange {
  change: Change
  local?: LocalDrafts
}

// Most directly composed drafts change one field and never move.
type DraftFields = string | ReadonlySet<string>
type DraftMove = { at: string | WeakSet<() => unknown>; fields: DraftFields }

class Drafts implements Adapter {
  readonly targets = new WeakMap<object, Target>()
  completed?: Completed
  refused?: { error: unknown } | undefined
  selected?: Continuation
  // An original resumes its private graph. A public copy can carry only
  // an uncopyable child, and only at the field that retained it.
  branches?: WeakMap<object, Observations>
  retained?: WeakMap<object, Map<PropertyKey, Header>>
  resumed?: Observations
  // Refusal data enters capture as a root. Follow only the descriptor
  // already read on this refusal, without opening the control again.
  resumePayload(control: Header): void {
    const data: unknown = control.partial?.get('data')?.value
    if (data === null || typeof data !== 'object') return
    const fields = this.branches?.get(control.source)
    if (fields?.has(data)) this.link(data, fields)
    const edge = this.retained?.get(control.source)?.get('data')
    if (edge?.source === data) (this.resumed ??= new WeakMap()).set(data, edge)
  }
  link(root: object, fields: Observations): void {
    ;(this.branches ??= new WeakMap()).set(root, fields)
  }
  // A null entry identifies a public node that may still be edited.
  changes?: WeakMap<object, CompletedChange | null> | undefined
  // Raw handlers may forward the original move. A typed handler can also
  // choose a new destination or supply one for a patch that had none.
  originalFields?: WeakMap<object, DraftFields>
  moves?: WeakMap<object, DraftMove>
  header(source: object): Header | undefined {
    const edge = this.resumed?.get(source)
    if (edge) return edge
    const selected = this.selected
    if (selected?.envelope?.source === source) return selected.envelope
    if (selected?.control?.source === source) return selected.control
    return selected?.envelope?.inherited?.get(source) ?? this.branches?.get(source)?.get(source)
  }
  resolve(value: object, from?: object, key?: PropertyKey): object {
    const target = this.targets.get(value)
    const resolved = target?.completed ?? target?.value ?? value
    // Continue only along edges of the original graph. The answer beside
    // this patch may be a fresh handover of a previously inspected source.
    if (from && key !== undefined) {
      const edge = this.retained?.get(from)?.get(key)
      if (edge?.source === resolved) (this.resumed ??= new WeakMap()).set(resolved, edge)
    }
    const fields = from && this.branches?.get(from)
    if (fields?.has(resolved) && !this.branches!.has(resolved)) this.link(resolved, fields)
    return resolved
  }
  untracked<T>(run: () => T): T {
    return run()
  }
}
// Version these tables and Inspected together. Earlier installations
// keep completed targets and patch metadata in separate weak maps.
const DRAFTS = Symbol.for('@apackdev/state/drafts/v6')
const shared = globalThis as { [DRAFTS]?: WeakMap<object, Drafts> }
const drafts = (shared[DRAFTS] ??= new WeakMap<object, Drafts>())
// A saved table must still identify its own move after its handler returns.
// Keep names and a path or weak getter identity, never the private draft,
// the definition, or the scope captured by a destination getter.
const finished = Object.assign(new Drafts(), {
  originalFields: new WeakMap<object, DraftFields>(),
  moves: new WeakMap<object, DraftMove>(),
})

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

// Resume a result returned by a direct call, including a spread that kept
// its patch. Copies get validated anew. An original finishes the exact
// observation that produced it, including any unreadable fields.
export function resumeResult(key: object, selected: Continuation, payload: unknown, fields?: Observations): void {
  const group = drafts.get(key)
  if (!group) return
  group.selected = selected
  if (fields && typeof payload === 'object' && payload !== null && fields.has(payload)) group.link(payload, fields)
}

// An unreadable value cannot be copied. Keep the failed observation
// on the door's own refusal, never on the external object.
export function carryRefusal(key: object, control: object, source: unknown, fields?: Observations): void {
  const group = drafts.get(key)
  const edge = typeof source === 'object' && source !== null ? fields?.get(source) : undefined
  if (group && edge) (group.retained ??= new WeakMap()).set(control, new Map([['data', edge]]))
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
  original?: CompletedChange
  draft?: { local: LocalDrafts; owned: ((value: object) => boolean) | undefined }
  copy?: (value: unknown, refusal?: object) => unknown
  fields?: Observations
  control?: Header | undefined
  envelope?: Header
}

// Allocate before filling so aliases and repairable cycles share a single
// destination. Reuse a caller's earlier row unless a locked link actually
// needs replacing. The walk returns children before their parents.
// This is the caller's editable result. Borrowing a fresh input row would
// let a discarded edit change its source. Trusting this pass at commit
// would miss a getter installed by the caller. See docs/plans/row-18/decisions.md.
function buildEdit(graph: EditNode[], copies: WeakMap<object, object>, group: Drafts, records: Observations) {
  const changes = group.changes!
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
    let carried: Map<PropertyKey, Header> | undefined
    for (let i = 0; i < keys.length; i++) {
      const name = keys[i]!
      const desc = headerField(record, name)!
      if (name === 'length' && node.prototype === Array.prototype) {
        length = desc
        continue
      }
      // A retained failure belongs to this edge, even when a fresh
      // alias was copied successfully elsewhere in the same draft.
      const retained = group.retained?.get(source)?.get(name)
      const intact = retained && retained.source === fields[i]
      const value = intact ? fields[i] : copied(fields[i])
      if (intact) (carried ??= new Map()).set(name, retained)
      // A failed read, malformed array or wrapper could not be copied.
      // Its observation survives only along the edge that retained it.
      else if (value === fields[i] && value !== null && typeof value === 'object' && !copies.has(value)) {
        const prior = records.get(value)
        if (prior) (carried ??= new Map()).set(name, prior)
      }
      if (!('value' in desc) || typeof value === 'function') plain = false
      if (source === copy && Object.is(value, desc.value)) continue
      Object.defineProperty(copy, name, 'value' in desc ? { ...desc, value } : desc)
    }
    if (carried) (group.retained ??= new WeakMap()).set(copy, carried)
    else if (source === copy) group.retained?.delete(copy)
    if (source === copy) {
      // A previous public row can be reused by this edit. Its caller
      // may still change it. No later return may trust its old fields.
      records.delete(source)
      continue
    }
    if (length) Object.defineProperty(copy, 'length', length)
    if (plain) rememberEdit(copy, node)
  }
}

// Rebuilding a locked draft or a retained parent must not silently repair
// an invalid array prototype before the kernel can check it at handover.
export function draftShell(source: object): Record<PropertyKey, unknown> {
  const proto = Object.getPrototypeOf(source) as object | null
  if (!Array.isArray(source)) return Object.create(proto) as Record<PropertyKey, unknown>
  const shell: unknown[] = []
  if (proto !== Array.prototype) Object.setPrototypeOf(shell, proto)
  shell.length = source.length
  return shell as unknown as Record<PropertyKey, unknown>
}

// The public patch contains only changed fields. A saved reference to the
// full draft root or a detached parent also needs its links to edited rows.
class SavedParent implements Target {
  readonly value: object
  readonly copies: WeakMap<object, object>
  parents?: WeakMap<object, SavedParent>
  private resolved?: object
  constructor(value: object, copies: WeakMap<object, object>, first?: SavedParent) {
    this.value = value
    this.copies = copies
    if (first) {
      first.parents ??= new WeakMap([[first.value, first]])
      this.parents = first.parents
      this.parents.set(value, this)
    }
  }
  private shell(todo: SavedParent[]): object {
    if (!this.resolved) {
      this.resolved = draftShell(this.value)
      todo.push(this)
    }
    return this.resolved
  }
  get completed(): object {
    if (this.resolved) return this.resolved
    // Follow private shells only. The other children stay unopened, even
    // when several detached ancestors lead to one edited row.
    const todo: SavedParent[] = []
    const root = this.shell(todo)
    for (let next = todo.pop(); next; next = todo.pop()) {
      const fields: Record<PropertyKey, PropertyDescriptor> = Object.getOwnPropertyDescriptors(next.value)
      for (const key of Reflect.ownKeys(fields)) {
        const field = fields[key]!
        if ('value' in field)
          field.value = this.copies.get(field.value) ?? this.parents?.get(field.value)?.shell(todo) ?? field.value
      }
      Object.defineProperties(next.resolved!, fields)
    }
    return root
  }
  set completed(value: object) {
    this.resolved = value
  }
}

function complete(group: Drafts, local: LocalDrafts, copies?: WeakMap<object, object>) {
  let first: SavedParent | undefined
  for (const proxy of local.keys()) {
    const target = group.targets.get(proxy)!
    const copy = copies?.get(target.value)
    if (!copy && copies && target.value !== local.get(proxy)!.orig) {
      const parent = new SavedParent(target.value, copies, first)
      group.targets.set(proxy, parent)
      first ??= parent
    } else target.completed = copy ?? target.value
  }
}

// A change and its payload share the same editable rows. Only proxies of
// an enclosing draft that is still open may cross this return.
function editable(group: Drafts, direct: Composition) {
  const { local, owned } = direct.draft!
  const fields = (direct.fields = new WeakMap<object, Header>())
  const copies = new WeakMap<object, object>()
  group.changes ??= new WeakMap()
  const outer = (value: object) => !local.has(value) && group.targets.has(value)
  const edit: EditReader = {
    header: (value) =>
      fields.get(value) ??
      (value === direct.envelope?.source
        ? direct.envelope
        : value === direct.control?.source
          ? direct.control
          : undefined),
    save: (header) => fields.set(header.source, header),
    // A standalone caller's scope can be plain or belong to a different
    // kernel. A frozen row still keeps the identity of its actual owner.
    keep: (source) =>
      !!owned?.(source) || mirrorRaw.has(source) || outer(source) || copies.has(source) || !!ownerOf(source),
    retained: group.retained,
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
  return (root: unknown, refusal?: object) =>
    inspectingResult(() =>
      captureMirrors(() => {
        if (typeof root !== 'object' || root === null) return root
        const retained = refusal && group.retained?.get(refusal)?.get('data')
        if (retained?.source === root) {
          fields.set(root, retained)
          return root
        }
        const source = edit.resolve(root)
        buildEdit(observeEdit(source, edit), copies, group, fields)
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
    // A public copy can pass through a second handler and still be
    // edited before its final return, even when returned as payload.
    direct.envelope = this.#header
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
        if (direct.scalar && direct.scalar === data.value) {
          // Keep the original intact in case the caller discards its edits.
          const copy = { ...direct.scalar }
          data.value = copy
          ;(group.changes ??= new WeakMap()).set(copy, null)
          complete(group, direct.draft.local)
          // A separate answer or prepared payload can still hold the draft.
          let copyPayload: typeof direct.copy
          direct.copy = (value, refusal) => (copyPayload ??= editable(group, direct))(value, refusal)
        } else {
          direct.copy = editable(group, direct)
          data.value = direct.copy(data.value)
          group.link(this.data as object, direct.fields!)
        }
        const table = data.value as object
        new DraftPatch(table, finished)
        const names = Object.keys(table)
        const fields = names.length === 1 ? names[0]! : new Set(names)
        if (at?.get) finished.moves.set(table, { at: new WeakSet([at.get]), fields })
        else if (typeof at?.value === 'string') finished.moves.set(table, { at: at.value, fields })
        else finished.originalFields.set(table, fields)
      }
      if (!at && data.enumerable && data.writable) out = { data: data.value as unknown }
      else Object.defineProperty(out, 'data', { ...data, configurable: true })
    }
    if (key) {
      const group = drafts.get(key)!
      const changes = (group.changes ??= new WeakMap())
      changes.set(out, null)
      // A spread can lose the helper while keeping the original change.
      // Never associate its caller's edits with that original identity.
      if (changes.get(this.#header.source) !== null) {
        direct.original = direct.draft ? { change: this, local: direct.draft.local } : { change: this }
        changes.set(this.#header.source, direct.original)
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
    const group = change.#context ?? DraftPatch.of(data)!
    const fields = group.branches?.get(data)
    if (fields) group.link(selected, fields)
    const retained = group.retained?.get(data)
    if (retained) group.retained!.set(selected, retained)
    new DraftPatch(selected, group)
    return new Inspected(change.#header, Object.getOwnPropertyDescriptor(change, 'at'), selected)
  }
  get envelope(): Header {
    return this.#header
  }
  access(payload?: Handover): Handover {
    const group = this.#context
    return new Handover(payload?.result, this.#header, group ?? draftsOf(this.data))
  }
}
const CHANGE = Symbol.for('@apackdev/state/inspected-change/v6')
const registry = globalThis as { [CHANGE]?: typeof Inspected }
const Change = (registry[CHANGE] ??= Inspected)
export type Change = Inspected

export const draftTable = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !!DraftPatch.of(value)

// Calling the same handler again starts another observation, even when
// it returns the same envelope. Only a final return can resume that work.
export function directChange(key: object, value: unknown, parent?: object): Change {
  return inspect(value, parent, groupFor(key), true)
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
export function finalChange(
  key: object,
  value: unknown,
  typed: boolean,
  parent?: object,
  original?: CompletedChange,
): Change {
  const group = drafts.get(key)
  // Two different helpers can use the same change. A retained helper knows
  // which call finished its draft. A bare change selects its latest call.
  const entry = original ?? (typeof value === 'object' && value !== null ? group?.changes?.get(value) : undefined)
  if (!entry) return inspect(value, parent, group)
  if (value === parent) throw invalid('next', [], 'holds itself, so it is not plain data')
  if (!typed && entry.local) throw invalid('data', [], 'is not plain data (function)')
  // Returning the original explicitly discards the public edits to this
  // draft. Saved references from other completed calls still follow theirs.
  if (entry.local) complete(group!, entry.local)
  return entry.change
}

// A caller's additions are explicit updates. The kernel must validate
// them even when the move leaves a state declaring the same name.
function keepFields(root: Def, at: string, data: object, original: DraftFields | undefined): Set<string> {
  const kept = fieldsAlong(root, at)
  if (original !== undefined) {
    for (const field of Object.keys(data)) {
      if (typeof original === 'string' ? original !== field : !original.has(field)) kept.add(field)
    }
  }
  return kept
}

// Only the selected change needs its running definition, and only until
// capture. A getter can still cancel a move or edit its source.
const computed = new WeakMap<Change, { root: Def; original: DraftFields | undefined }>()

export function selectMove(key: object, change: Change, root: Def, typed: boolean): Change {
  if (!draftTable(change.data)) return change
  const at = Object.getOwnPropertyDescriptor(change, 'at')
  if (!at || (!at.get && typeof at.value !== 'string')) return change
  const patch = DraftPatch.of(change.data)!
  // An earlier compatible installation recorded the move on the call.
  const move = patch.moves?.get(change.data) ?? drafts.get(key)?.moves?.get(change.data)
  const original = move?.fields ?? patch.originalFields?.get(change.data)
  if (at.get) {
    if (typed || (move && typeof move.at !== 'string' && move.at.has(at.get))) {
      computed.set(change, { root, original })
    }
  } else if (typed || move?.at === at.value) {
    change.keep(keepFields(root, at.value as string, change.data, original))
  }
  return change
}

// Both kernels read the destination once, after capturing the entire graph.
// Filter only the assignments. An answer or prepared input can be the very
// same table and must keep all its fields and shared children.
export function assignments(change: Change, at: unknown, data: Fields): Fields {
  if (typeof at !== 'string') return data
  const plan = computed.get(change)
  if (!plan) return data
  const kept = keepFields(plan.root, at, data, plan.original)
  const selected: Fields = Object.create(null)
  for (const key of Object.keys(data)) if (kept.has(key)) selected[key] = data[key]
  return selected
}

export function composedChange<T>(key: object, next: T, root: Def): T {
  if (typeof next !== 'object' || !next) return next
  if (Change.known(next)) return selectMove(key, next, root, true) as T
  // A raw handler may return a patch from an earlier or standalone call.
  return inspectingResult(() => selectMove(key, finalChange(key, next, false), root, false)) as T
}

export function unpack(raw: unknown): Change {
  return Change.finish(inspect(raw))
}

const badChange = 'a handler returns a change or nothing, and is synchronous'

// A change can also be a node in the payload. Save every descriptor by
// position, including symbols, hidden fields and keys that disappeared.
function inspect(raw: unknown, parent?: object, group?: Drafts, fresh = false): Change {
  if (typeof raw !== 'object' || raw === null) throw new CaptureError(badChange)
  if (Change.known(raw)) return raw
  const direct = mirrors.direct
  return direct
    ? captureMirrors(() => readChange(direct.resolve(raw), parent, group, fresh))
    : readChange(raw, parent, group, fresh)
}

function readChange(next: object, parent?: object, group?: Drafts, fresh = false): Change {
  if (next === parent) throw invalid('next', [], 'holds itself, so it is not plain data')
  if (Array.isArray(next)) throw new CaptureError(badChange)
  const previous = fresh ? undefined : group?.header(next)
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
      const prior = fresh ? undefined : group?.header(source)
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
  const get = at?.get
  if (get) at = { ...at, get: () => inspectingResult(() => Reflect.apply(get, next, [])) }
  const change = new Change(header, at, data?.value, data?.enumerable, group)
  // Wrapping the original getter to close its scope preserves forwarding
  // rights. A replacement getter supplied by a raw caller does not.
  if (get && draftTable(change.data)) {
    const original = DraftPatch.of(change.data)?.moves?.get(change.data)?.at
    if (original && typeof original !== 'string' && original.has(get)) {
      original.add(Object.getOwnPropertyDescriptor(change, 'at')!.get!)
    }
  }
  return change
}
