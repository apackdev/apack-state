// Private protocol between the host and a kernel. No mark, version or lookup table is part of a public value.
// See docs/plans/row-18/decisions.md for the identity, replay and retention tradeoffs.
import type { Config, Input, Kernel, Stepped, Unit, Value } from './index.ts'
import {
  captureField,
  capturePrototype,
  captureMirrors,
  mirrorField,
  forwardedView,
  projectedKeys,
  mirrors,
  resumeMirrors,
  type MirrorFields,
} from './mirrors.ts'

type Keys = (string | symbol)[]
export type Enumeration = Keys | { via: object; keys: Keys }
// A result can contain its own change envelope at any depth. Retain the
// observations on this handover only, including absent descriptors.
export interface Header {
  source: object
  proto: object | null
  enumeration: Enumeration | undefined
  observed?: MirrorFields
  fields?: (PropertyDescriptor | undefined)[]
  partial?: Map<PropertyKey, PropertyDescriptor | undefined>
  inherited?: Map<object, Header>
  unreadable?: string
}

// Reuse both present and absent descriptors when a data node later supplies
// inherited controls or an inspected result becomes the final answer.
export function headerField(header: Header, key: string | symbol): PropertyDescriptor | undefined {
  if (header.unreadable) throw new CaptureError(header.unreadable)
  if (header.partial?.has(key)) return header.partial.get(key)
  const keys = header.enumeration
  if (keys && header.fields) {
    const i = (Array.isArray(keys) ? keys : keys.keys).indexOf(key)
    if (i >= 0) return header.fields[i]
  }
  const field = captureField(header.source, key)
  ;(header.partial ??= new Map()).set(key, field)
  return field
}

// The same source can first be a child, then a control's prototype.
export function prototypeOf(source: object, header?: Header): object | null {
  return header ? header.proto : capturePrototype(source)
}

export function plainContainer(source: object, proto: object | null, header?: Header): boolean {
  return (
    !ArrayBuffer.isView(source) &&
    (!header?.fields && Array.isArray(source)
      ? proto === Array.prototype
      : proto === Object.prototype || proto === null)
  )
}

export interface Adapter {
  resume?(): void
  resumePayload?(control: Header): void
  readonly resumed?: WeakMap<object, Header>
  header?(value: object): Header | undefined
  keys?(value: object): Enumeration
  resolve(value: object, from?: object, key?: PropertyKey): object
  untracked<T>(run: () => T): T
}

// The returned value and the change (including any inherited controls)
// can already be partly inspected. Share that work and both resolvers.
export class Handover implements Adapter {
  readonly result: Header | undefined
  readonly envelope: Header | undefined
  readonly drafts: Adapter | undefined
  constructor(result?: Header, change?: Header, drafts?: Adapter) {
    this.result = result
    this.envelope = change
    this.drafts = drafts
  }
  resume(): void {
    if (this.result) this.drafts?.resumePayload?.(this.result)
    if (this.envelope?.observed) resumeMirrors(this.envelope.observed)
    if (this.result?.observed) resumeMirrors(this.result.observed)
  }
  header(value: object): Header | undefined {
    // A freshly inspected root can also occur at a previously failed edge.
    // Once the walk reaches that edge, the retained failure takes precedence.
    const edge = this.drafts?.resumed?.get(value)
    if (edge) return edge
    if (this.envelope?.source === value) return this.envelope
    if (this.result?.source === value) return this.result
    return this.envelope?.inherited?.get(value) ?? this.result?.inherited?.get(value) ?? this.drafts?.header?.(value)
  }
  resolve(value: object, from?: object, key?: PropertyKey): object {
    const resolved = this.drafts?.resolve(value, from, key) ?? value
    return mirrors.direct?.resolve(resolved) ?? resolved
  }
  keys(value: object): Enumeration {
    return enumerate(value)
  }
  untracked<T>(read: () => T): T {
    return read()
  }
}

export const enumerate = (source: object): Enumeration => mirrors.direct?.keys?.(source) ?? Reflect.ownKeys(source)

export class CaptureError extends Error {
  partial?: Readonly<Fields>
  asyncAt?: string
}

// Refusals are carried in the input position they replace. No source or throwing trap crosses the wait.
const failures = new WeakMap<object, CaptureError>()
export const refused = (value: unknown): boolean => typeof value === 'object' && value !== null && failures.has(value)
export function check(value: object): void {
  const failure = failures.get(value)
  if (failure) throw failure
}

interface Projection {
  matches: boolean
  children?: { child: Sample; target: object }[]
  followed?: boolean
}

// An observation holds only descriptors already visited, in order. Children precede parents in a completed walk.
export class Sample {
  readonly source: object
  readonly prototype: object | null
  readonly keys: (string | symbol)[]
  readonly fields: unknown[]
  count = 0
  hidden: Set<number> | undefined = undefined
  declare candidate?: object
  declare projection?: object
  declare views?: Map<object, Projection>
  declare unchanged?: symbol
  declare record?: Header
  declare parentMirror?: boolean
  declare partial?: Map<PropertyKey, PropertyDescriptor | undefined>
  declare saved?: (PropertyDescriptor | undefined)[]
  declare originalKeys?: Keys
  declare forwarded?: Map<number, object>
  value?: object
  next = 0
  length = -1
  lastIndex = -1

  constructor(source: object, prototype: object | null, keys: (string | symbol)[]) {
    this.source = source
    this.prototype = prototype
    this.keys = keys
    // oxlint-disable-next-line unicorn/no-new-array -- reserve one slot per key without visiting it twice
    this.fields = new Array<unknown>(keys.length)
  }
  descriptor(key: string | symbol): PropertyDescriptor | undefined {
    if (this.saved) return this.saved[this.next - 1]
    if (this.partial?.has(key)) return this.partial.get(key)
    if (this.parentMirror) return mirrorField(this.source, key)
    return Reflect.getOwnPropertyDescriptor(this.source, key)
  }
  // Preserve the list before the first gap is compacted. A later wrapper
  // can supply a field that the raw projection left absent.
  missing(): void {
    if (mirrors.fields !== undefined) this.originalKeys ??= this.keys.slice()
  }
  resolve(child: object, field: PropertyDescriptor, adapter?: Adapter, parent?: object): object {
    if (!adapter || child === parent) return child
    // While opening this edge a wrapper can ask for the same descriptor.
    // Use its pending slot until add() replaces it with the resolved value.
    if (mirrors.fields !== undefined) this.fields[this.count] = field
    const resolved = adapter.resolve(child, this.source, this.keys[this.next - 1])
    // A wrapper observes the actual descriptor, before the adapter follows
    // a mirror or draft. Preserve just those edges that changed identity.
    if (resolved !== child && mirrors.fields !== undefined) (this.forwarded ??= new Map()).set(this.count, child)
    return resolved
  }
  // A projected wrapper needs the observed data descriptors, with the
  // child's source so the reader can reuse its completed sample as usual.
  describe(fields: Map<PropertyKey, PropertyDescriptor | undefined>): Keys {
    if (this.originalKeys) for (let i = 0; i < this.next; i++) fields.set(this.originalKeys[i]!, undefined)
    for (let i = 0; i < this.count; i++) {
      const value = this.fields[i]
      fields.set(this.keys[i]!, {
        enumerable: !this.hidden?.has(i),
        value: this.forwarded?.get(i) ?? (value instanceof Sample ? value.source : value),
      })
    }
    if (this.count < this.keys.length) {
      // Reuse the prefix, then share any further observations in either
      // direction. The regular reader still decides whether a cycle exists.
      this.parentMirror = true
      const keys = this.originalKeys ?? this.keys.slice()
      if (Object.hasOwn(this.fields, this.count))
        fields.set(keys[this.next - 1]!, this.fields[this.count] as PropertyDescriptor)
      return keys
    }
    return this.originalKeys ?? this.keys
  }
  add(key: string | symbol, value: unknown, enumerable: boolean): void {
    if (!enumerable) (this.hidden ??= new Set()).add(this.count)
    if (this.prototype === Array.prototype && typeof key === 'string') {
      if (key === 'length') {
        if (typeof value === 'number' && Object.is(value >>> 0, value) && !enumerable) this.length = value
      } else {
        const i = Number(key) >>> 0
        if (i < 4294967295 && String(i) === key && i > this.lastIndex) this.lastIndex = i
      }
    }
    this.fields[this.count++] = value
  }
  compact(): void {
    // A trap can report a key with no descriptor. Compact once, even for a long run of missing fields.
    if (this.count < this.keys.length) {
      this.fields.length = this.count
      this.keys.length = this.count
    }
  }
  get invalidLength(): boolean {
    return this.prototype === Array.prototype && this.length <= this.lastIndex
  }
  // A fresh alias can finish before the reader reaches a retained edge
  // of a composed copy. That edge still has to pass its own inspection.
  reuse(root: string, open: readonly Sample[], adapter?: Adapter): this {
    const header = adapter?.header?.(this.source)
    if (header?.unreadable) throw invalid(root, open, header.unreadable)
    if (header && header.proto !== this.prototype && !plainContainer(this.source, header.proto, header))
      throw invalid(root, open, 'is not plain data (non-plain object)')
    return this
  }
  get lengthError(): string {
    return this.length < 0 ? 'has an invalid array length' : 'has an array length that does not cover its own indices'
  }
  finish(root: string, open: readonly Sample[]): void {
    this.compact()
    if (this.projection) this.views = projectedViews(this, this.projection)
    if (!this.invalidLength) return
    // It is the array itself that is malformed, regardless of which field was visited last.
    throw invalid(root, open.slice(0, -1), this.lengthError)
  }
}

// A provider can display another binding, possibly through a proxy. Collect
// each link now, while descriptor observations are live. History decides how
// far it still forwards only when this input reaches its place in the queue.
function projectedViews(node: Sample, source: object): Map<object, Projection> {
  const views = new Map<object, Projection>()
  for (;;) {
    const view: Projection = { matches: false }
    views.set(source, view)
    view.matches = matchesProjection(node, source, view)
    if (!view.matches) break
    const next = forwardedView(source)
    if (!next || next === node.source || views.has(next)) break
    source = next
  }
  return views
}

// A wrapper over an external projection has no trusted snapshot yet. Compare
// the validated sample to the projection while this capture owns its observations.
// Never invoke a getter or open a field the wrapper did not expose.
function matchesProjection(node: Sample, source: object, view: Projection): boolean {
  const store = mirrors.fields
  if (!store || source === node.source) return false
  const fields = store.bySource.get(source)
  if (!fields) return false
  let keys: Keys
  try {
    if (capturePrototype(source, true) !== node.prototype || !plainContainer(source, node.prototype)) return false
    keys = projectedKeys(source)
  } catch (error) {
    // A filtered wrapper can be readable even if the underlying view is
    // not. Keep the error for a direct occurrence of that view in this graph.
    ;(store.unreadable ??= new WeakMap()).set(source, error)
    return false
  }
  const original = node.originalKeys ?? node.keys
  if (keys.length !== original.length) return false
  let i = 0
  for (let j = 0; j < keys.length; j++) {
    const key = keys[j]!
    if (original[j] !== key || !fields.has(key)) return false
    const field = fields.get(key)
    // Missing descriptors were compacted from node.keys, but a wrapper
    // must not hide a present one or supply a field the projection lacks.
    if (!field) {
      if (node.keys[i] === key) return false
      continue
    }
    if (node.keys[i] !== key || !('value' in field) || !!field.enumerable === !!node.hidden?.has(i)) return false
    // A parent mirror exposes its child as a mirror too. The observation
    // stores the child's resolved source and, when forwarded, its original.
    const value = node.fields[i]
    if (
      !Object.is(field.value, value instanceof Sample ? value.source : value) &&
      !(node.forwarded?.has(i) && node.forwarded.get(i) === field.value)
    ) {
      // Each projected parent can expose a different link of the child's
      // chain. Save the exact target this parent needs the child to reach.
      const target: unknown = field.value
      if (!(value instanceof Sample) || !target || typeof target !== 'object') return false
      if (target !== value.candidate && !value.views?.has(target)) return false
      ;(view.children ??= []).push({ child: value, target })
    }
    i++
  }
  return true
}

// Resolving a wrapper never lets an adapter declare an arbitrary object to be owned.
// A different kernel still inspects the fields. This reader can reuse its own snapshot.
export function inspect(
  reader: Reader | undefined,
  value: object,
  prototype: object | null,
  adapter?: Adapter,
  header?: Header,
): Sample {
  if (header?.observed?.wrappers?.has(value)) resumeMirrors(header.observed)
  const found = header?.enumeration ?? adapter?.keys?.(value) ?? Reflect.ownKeys(value)
  const keys = Array.isArray(found) ? found : found.keys
  // The reader compacts missing fields in place. Leave any earlier inspection intact.
  const sample = new Sample(value, prototype, !reader || header?.fields ? keys.slice() : keys)
  if (mirrors.fields?.bySource.has(value) || header?.observed?.bySource.has(value)) sample.parentMirror = true
  if (header?.fields) sample.saved = header.fields
  else if (header?.partial) sample.partial = header.partial
  if (reader && !Array.isArray(found)) {
    if (owned(reader).has(found.via)) sample.candidate = found.via
    else sample.projection = found.via
  }
  return sample
}

// Direct calls do not belong to a particular kernel. They use the same
// field observations, but do not validate or freeze a caller's work in
// progress. Every link is resolved before a finished node is handed to
// the copy builder. Cycles remain repairable until the final handover.
export type EditNode = Sample & { record: Header; scalar: boolean; priorEdit?: Origin }
export interface EditReader extends Adapter {
  retained?: WeakMap<object, Map<PropertyKey, Header>> | undefined
  keep(source: object): boolean
  save(header: Header): void
}

export function observeEdit(source: object, edit: EditReader): EditNode[] {
  const seen = new Set<object>()
  const open: EditNode[] = []
  const done: EditNode[] = []
  let unchanged: Map<object, symbol> | undefined
  const enter = (value: object) => {
    if (seen.has(value) || edit.keep(value)) return
    seen.add(value)
    const previous = edit.header?.(value)
    const header: Header = previous ?? { source: value, proto: null, enumeration: undefined }
    if (!previous) edit.save(header)
    if (header.unreadable) return
    try {
      header.proto = prototypeOf(value, previous)
      if (mirrors.fields?.wrappers?.has(value)) header.observed = mirrors.fields
      // Leave wrappers in place for the final capture's mirror resolution.
      if (header.observed?.wrappers?.has(value) || !plainContainer(value, header.proto, header)) return
      header.enumeration ??= enumerate(value)
      if (!Array.isArray(header.enumeration)) return
      const node = inspect(undefined, value, header.proto, edit, header) as EditNode
      node.record = header
      node.scalar = node.prototype === Object.prototype
      open.push(node)
    } catch {
      // No plain copy can represent a throwing trap. Keep the offending
      // value and its failure together in case this field survives.
      header.unreadable = 'could not be read during composition'
    }
  }
  enter(source)
  while (open.length) {
    const node = open[open.length - 1]!
    if (node.next === node.keys.length) {
      open.pop()
      node.compact()
      // An impossible length could silently delete fields. Keep the
      // original and let the kernel check its saved descriptors instead.
      if (node.invalidLength) node.record.unreadable = node.lengthError
      else {
        // Verify a copy of a copy against the already observed fields.
        // Children finish first, so an edit anywhere breaks the link.
        const prior = edits.get(node.source)
        if (prior && unchangedSource(node, prior, (unchanged ??= new Map()))) {
          unchanged.set(node.source, prior.stamp)
          node.priorEdit = prior
        }
        done.push(node)
      }
      continue
    }
    const name = node.keys[node.next++]!
    let field: PropertyDescriptor | undefined
    try {
      field = headerField(node.record, name)
    } catch {
      node.record.unreadable = 'could not read ' + String(name) + ' during composition'
      open.pop()
      continue
    }
    if (!field) continue
    node.keys[node.count] = name
    const child: unknown = field.value
    if (!field.configurable || !field.writable || !field.enumerable || typeof child === 'function') node.scalar = false
    if (child !== null && typeof child === 'object') {
      node.scalar = false
      const next = node.resolve(child, field, edit)
      node.add(name, next, !!field.enumerable)
      // A previously uncopyable field remains on its public row until
      // replaced. Do not retry it or poison independent aliases.
      if (edit.retained?.get(node.source)?.get(name)?.source !== next) enter(next)
    } else node.add(name, child, !!field.enumerable)
  }
  return done
}

// The protocol envelope has already been opened when a graph walk starts.
// It is an active ancestor, even though it isn't a node in the copied data.
export type Reader = (value: object, root: string, adapter?: Adapter, parent?: object) => Sample[]
// A private field identifies only containers built by this reader. It creates no own key,
// changes no prototype and cannot be read through a proxy or inherited by a different object.
// The derived constructor installs it on the new plain container returned by the base.
class Container {
  constructor(value: object) {
    return value
  }
}
interface Marks {
  has(value: object): boolean
  add(value: object): void
}
const brand = (): Marks =>
  class OwnedCopy extends Container {
    // oxlint-disable-next-line no-unused-private-class-members -- the presence check below is the only read
    #made = true
    static has(value: object): boolean {
      return #made in value
    }
    static add(value: object): void {
      if (!(#made in value)) new OwnedCopy(value)
    }
  }
// Direct composition can run in a different installation from the kernel.
// Share only membership tests. Knowing which branches are frozen lets the
// draft reuse them, but grants no right to skip another kernel's capture.
const BRANDS = Symbol.for('@apackdev/state/ownership-tests/v1')
type Test = Marks['has']
const registry = globalThis as { [BRANDS]?: Set<WeakRef<Test>> }
const tests = (registry[BRANDS] ??= new Set<WeakRef<Test>>())
export function ownerOf(value: object): Test | undefined {
  for (const test of tests) {
    const has = test.deref()
    if (!has) tests.delete(test)
    else if (has(value)) return has
  }
}
const owners = new WeakMap<Reader, Marks>()
export const owned = (reader: Reader): Marks => {
  let set = owners.get(reader)
  if (!set) {
    owners.set(reader, (set = brand()))
    tests.add(new WeakRef(set.has))
  }
  return set
}
// Private evidence, like the runtime mark above, does not survive a spread.
declare class Ownership {
  // oxlint-disable-next-line no-unused-private-class-members -- nominal evidence only, erased on emit
  #checked
}
export type Owned<T> = T & Ownership
type Primitive = string | number | boolean | null | undefined | symbol | bigint
export type Checked = Primitive | Ownership
export type Captured<T = unknown> = T extends object
  ? Owned<T & { readonly [K in keyof T]: Checked }>
  : T & (Primitive | Owned<Readonly<Fields>>)
export type OwnedValue = Owned<{ [K in keyof Value]: Captured<Value[K]> }>
export type Fields = Record<string, Checked>

/** Assemble a new kernel record. Every object it keeps must have crossed capture already. */
export const own = <T extends Record<PropertyKey, Checked>>(reader: Reader, value: T): Owned<T & Readonly<Fields>> => {
  owned(reader).add(value)
  return Object.freeze(value) as Owned<T & Readonly<Fields>>
}

// Private metadata on a freshly constructed copy survives neither
// spread nor wrapping. Only the token can outlive the copy, so a chain
// of edits cannot keep the chain of previous origins alive.
class Editable extends Container {
  readonly #edit: Origin
  constructor(copy: object, edit: Origin) {
    super(copy)
    this.#edit = edit
  }
  static of(copy: object): Origin | undefined {
    return #edit in copy ? copy.#edit : undefined
  }
}

// Single-object captures (often events and handler results) turn over rapidly.
// Keep their insertions from repeatedly resizing a table full of long-lived rows.
// The first encounter selects storage only. A later capture can put the same
// source anywhere, so always look in both tables before allocating a token.
// Even an event the handler ignores can be the intervening edit in
// ADD(x), INSPECT(x), REMOVE(x). Its short lifetime cannot justify a miss.
class SourceIndex {
  // Compatible installations share this pair of operations. Only the
  // fresh plain copies made by the direct builder receive private fields.
  readonly edits = {
    get: Editable.of,
    set: (copy: object, origin: Origin) => new Editable(copy, origin),
  }
  private readonly single = new WeakMap<object, Token>()
  private readonly graph = new WeakMap<object, Token>()

  get(source: object): Token | undefined {
    return Editable.of(source)?.token ?? this.single.get(source) ?? this.graph.get(source)
  }

  set(source: object, token: Token, single = false): void {
    const index = single ? this.single : this.graph
    index.set(source, token)
  }
}

// A default may outlive its source. Remember the source's identity without keeping
// it alive. The weak reference is needed only to recognise a live owned snapshot.
// A definition can cross compatible installations. Share the weak origin links only.
// The table used to dereference each token belongs to a single execution history.
interface DefaultSource {
  token: Token
  source: WeakRef<object>
  anchor?: object
  lineage?: Lineage
}
interface Sources {
  deliveryKeys?: WeakMap<object, object>
  original: WeakMap<object, DefaultSource>
  identities: SourceIndex
  edits?: { get(source: object): Origin | undefined; set(copy: object, origin: Origin): unknown }
}
const SOURCES = Symbol.for('@apackdev/state/sources/v1')
const shared = globalThis as { [SOURCES]?: Sources }
const sources = (shared[SOURCES] ??= {
  original: new WeakMap(),
  identities: new SourceIndex(),
} as Sources)
const { original, identities } = sources
const edits = (sources.edits ??= identities.edits ?? new WeakMap<object, Origin>())

// A queued handle can cross installations or kernels. Carry only its
// routing identity through copies. The token itself must never enter
// history or it can keep every subsequent copy of the key alive.
const deliveryKeys = (sources.deliveryKeys ??= new WeakMap<object, object>())

export function deliveryKey(): object {
  const key = Object.freeze({})
  deliveryKeys.set(key, {})
  return key
}

export const deliveryToken = (key: object): object => deliveryKeys.get(key) ?? key

function copyDeliveryKey(copy: object, source: object): void {
  const key = deliveryKeys.get(source)
  if (key) deliveryKeys.set(copy, key)
}

export function remember(copy: object, value: object): void {
  copyDeliveryKey(copy, value)
  const prior = original.get(value)
  const source: DefaultSource = prior ?? { token: identity(value), source: new WeakRef(value) }
  if (!prior && source.token.editable) {
    source.anchor = anchor(source.token)
    const edit = edits.get(value)
    if (edit) {
      // The definition has finished this node and its children. Compare
      // the detached fields now, without another read of any live source.
      const node = new Sample(copy, Object.getPrototypeOf(copy), Reflect.ownKeys(copy))
      for (const key of node.keys) {
        const field = Object.getOwnPropertyDescriptor(copy, key)!
        const child = original.get(field.value)
        node.add(
          key,
          child ? stamp(child.lineage?.source ?? child.token) : fieldIdentity(field.value),
          !!field.enumerable,
        )
      }
      if (unchangedSource(node, edit)) source.lineage = lineage(edit)
    }
  }
  original.set(copy, source)
}

export function pathOf(root: string, open: readonly Sample[], limit = open.length): string {
  let path = root
  for (let i = 0; i < limit; i++) {
    const frame = open[i]!
    const key = frame.keys[frame.next - 1]!
    if (typeof key === 'symbol') path += '[' + String(key) + ']'
    else if (frame.prototype === Array.prototype && /^\d+$/.test(key)) path += '[' + key + ']'
    else if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) path += (path ? '.' : '') + key
    else path += '[' + JSON.stringify(key) + ']'
  }
  return path
}

type DiagnosticField = (source: object, key: string) => PropertyDescriptor | undefined
export const kindOf = (
  value: object,
  proto: unknown,
  descriptor: DiagnosticField = Object.getOwnPropertyDescriptor,
): string => {
  if (proto === Object.prototype || proto === null) {
    if (ArrayBuffer.isView(value)) return 'ArrayBufferView'
    if (Array.isArray(value)) return 'Array'
  }
  if (typeof proto === 'object' && proto !== null) {
    try {
      const ctor = descriptor(proto, 'constructor')?.value
      if (typeof ctor === 'function') {
        const name = Object.getOwnPropertyDescriptor(ctor, 'name')?.value
        if (typeof name === 'string' && name) return name
      }
    } catch {
      /* The prototype cannot say what it is. */
    }
  }
  return 'non-plain object'
}

// A rejected value can inherit from its change, the change's prototype, or
// another part of this graph. Even explaining the refusal uses the first read.
export function nonPlain(
  root: string,
  open: readonly Sample[],
  value: object,
  proto: object | null,
  adapter?: Adapter,
  visited?: ReadonlyMap<object, Sample | number>,
  parent?: object,
): CaptureError {
  const descriptor = (source: object, key: string) => {
    if (source === parent) return undefined
    const header = adapter?.header?.(source)
    if (header?.fields && header.enumeration) {
      const keys = Array.isArray(header.enumeration) ? header.enumeration : header.enumeration.keys
      const index = keys.indexOf(key)
      return index < 0 ? undefined : header.fields[index]
    }
    if (header?.partial?.has(key)) return header.partial.get(key)
    const prior = visited?.get(source)
    const node = typeof prior === 'number' ? open[prior] : prior
    // A field already passed by the reader cannot be callable. A function
    // there would have ended the walk before it reached this value.
    if (node && !node.keys.includes(key, node.next)) return undefined
    return Object.getOwnPropertyDescriptor(source, key)
  }
  const kind = kindOf(value, proto, descriptor)
  let async = kind === 'Promise'
  try {
    if (proto && !async) async = typeof descriptor(proto, 'then')?.value === 'function'
  } catch {
    // An unreadable prototype cannot establish that the handler was async.
  }
  return invalid(root, open, 'is not plain data (' + kind + ')', async)
}

export const invalid = (root: string, open: readonly Sample[], reason: string, async = false): CaptureError => {
  const path = pathOf(root, open)
  const error = new CaptureError('a value' + (path ? ' at ' + path : '') + ' ' + reason)
  if (async) error.asyncAt = !reason.endsWith('(function)') ? path : pathOf(root, open, open.length - 1)
  return error
}

export function failedRead(root: string, open: readonly Sample[], cause: unknown): never {
  let error: CaptureError
  try {
    if (cause instanceof CaptureError) error = cause
    else throw cause
  } catch {
    let why = '[unprintable]'
    try {
      why = String(cause instanceof Error ? cause.message : cause)
    } catch {
      /* No printable cause. */
    }
    error = invalid(root, open, 'could not be read: ' + why)
  }
  const top = open[0]
  if (top) {
    const i = top.keys.indexOf('ok')
    if (i >= 0 && typeof top.fields[i] === 'boolean') error.partial = Object.freeze({ ok: top.fields[i] })
  }
  throw error
}
// Baker's rerooting. Only one version holds the table. To switch to a checkpoint, walk its
// outgoing edges, then apply the saved changes backwards, reversing each edge in place.
// No current version holds a previous one. Even a pinned checkpoint cannot pin a source.
// Each weak source key points to one cell. Undo stores the cell, never the source.
// Ordinary cells keep the latest snapshot strongly. An emptied but still live source can
// retain its last tree until resubmission. A WeakRef per write would instead keep every
// new target until the end of this turn, which can contain millions of distinct sources.
type Snapshot = object
interface Cell {
  permanent?: boolean
  replay?: WeakRef<object>
  value: Snapshot | undefined
  mirrored: boolean
}
// A source can participate in several independent systems. Retain a cell only while
// both the system and the source (or a definition made from it) are reachable.
// Keying in this order also handles a definition made after the first ordinary send.
type Token = WeakMap<Entries, Cell> & {
  editable?: boolean
  stamp?: symbol
  derived?: true
  // Only intermediate copies need these hints for pruning. A detached
  // definition or a new chain starting at this token can outlive the row.
  owner?: WeakRef<object>
  anchor?: WeakRef<object>
  systems?: WeakRef<Entries> | Set<WeakRef<Entries>>
}

// A copy can outlive its source. It holds the source token, never the source
// or that source's own edit record. Weak values for editable tokens let an
// otherwise discarded revision go even when the next copy keeps its token.
// Keep the WeakRef itself in undo records. A collected value still
// counts as an observation and cannot fall back to the original identity.
function previous(token: Token, cell: Cell | undefined): Snapshot | undefined {
  return token.editable ? (cell?.value as WeakRef<Snapshot> | undefined)?.deref() : cell?.value
}

// A direct call knows which unchanged sources it copied, but cannot know
// which system, branch or intervening observations will precede handover.
// Share only identity tokens between paths. Never retain another Origin,
// its descriptors, its field values or the editable object itself.
interface Lineage {
  source: Token
  earlier?: Lineage
  anchor?: object
}

interface Origin extends Lineage {
  budget?: number
  token?: Token
  stamp: symbol
  prototype: object | null
  keys: Keys
  hidden: Set<number> | undefined
  values: unknown[]
}
function identity(source: object, single = false): Token {
  let token = identities.get(source)
  if (!token) identities.set(source, (token = new WeakMap()), single)
  return token
}
class Entries implements Adapter {
  readonly key = new WeakRef(this)
  // A detached field sent in an ordinary event has its own identity. Only a
  // successful default resolution can skip the same field on a later descent.
  readonly defaults = new WeakMap<object, Cell>()
  // A delayed copy may represent a different revision from the source's
  // last capture. It can match a future handover but cannot replace it.
  alternatives?: WeakMap<Token, Cell>
  resolve(source: object): object {
    return this.defaults.get(source)?.value ?? source
  }
  untracked<T>(run: () => T): T {
    return run()
  }
  get(source: object): Cell | undefined {
    return identities.get(source)?.get(this)
  }
}
interface Undo extends Cell {
  cell: Cell
  anchor?: object
}

function restore(change: Undo): void {
  const { cell, value, mirrored } = change
  change.value = cell.value
  change.mirrored = cell.mirrored
  cell.value = value
  cell.mirrored = mirrored
}

interface Version {
  branched?: boolean
  table: Entries | undefined
  next?: Version | undefined
  undo?: Undo[] | undefined
}

function current(version: Version): Entries {
  if (version.table) return version.table
  const path: Version[] = []
  let here: Version = version
  while (!here.table) {
    path.push(here)
    here = here.next!
  }
  const table = here.table
  for (let i = path.length - 1; i >= 0; i--) {
    const older = path[i]!
    const undo = older.undo!
    for (let j = undo.length - 1; j >= 0; j--) restore(undo[j]!)
    undo.reverse()
    turn(here, older, undo)
    older.next = undefined
    older.undo = undefined
    older.table = table
    here = older
  }
  return table
}

function turn(from: Version, to: Version, undo: Undo[]) {
  from.table = undefined
  from.next = to
  from.undo = undo
}

function put<K extends object>(
  key: K,
  index: WeakMap<K, Cell>,
  entry: Cell | undefined,
  value: object | undefined,
  log: Undo[] | undefined,
  mirrored = false,
): Cell {
  const cell = entry ?? { value: undefined, mirrored: false }
  log?.push({ cell, value: cell.value, mirrored: cell.mirrored })
  cell.value = value
  cell.mirrored = mirrored
  if (!entry) index.set(key, cell)
  return cell
}

function record(
  table: Entries,
  token: Token,
  prior: Cell | undefined,
  copy: Snapshot,
  log: Undo[] | undefined,
  mirrored = false,
): void {
  if (!token.editable) {
    put(table, token, prior, copy, log, mirrored)
    return
  }
  const cell = put(table, token, prior, new WeakRef(copy), log, mirrored)
  rememberObservation(table, token, cell, log)
}

function rememberObservation(table: Entries, token: Token, cell: Cell, log: Undo[] | undefined): void {
  cell.permanent ||= !log
  if (log && !cell.permanent) {
    // A discarded attempt or unreachable replay branch must not keep
    // the entire chain alive. Undo is the only way it can return. Anchor
    // now because the first fork may happen after this write but before
    // abort. A flag read from the undo array can also hit an inherited getter.
    let keep = cell.replay?.deref()
    if (!keep) cell.replay = new WeakRef((keep = {}))
    log[log.length - 1]!.anchor = keep
  }
  const seen = token.systems
  if (!seen) token.systems = table.key
  else if (seen instanceof Set) {
    if (!seen.has(table.key)) {
      for (const key of seen) if (!key.deref()) seen.delete(key)
      seen.add(table.key)
    }
  } else if (seen !== table.key) token.systems = new Set([seen, table.key])
}

// A handover can include the original, copies and copies of copies.
// Their observations must all see the same incoming history. Group only
// related nodes, never independently created objects with equal contents.
interface Family {
  direct?: Snapshot
  mirrored?: boolean
  delayed?: Snapshot | null
  index?: Revisions
  added?: Delayed
}

// Only a second distinct delayed revision needs an index. Walk the
// detached descriptors, including resolved child identities, once per
// revision instead of comparing all pairs. Map combines +0 and -0.
const negativeZero = Symbol()
class Revisions {
  private next?: Map<unknown, Revisions>
  private value?: Snapshot
  private at(key: unknown, add: boolean): Revisions | undefined {
    if (!add) return this.next?.get(key)
    const entries = (this.next ??= new Map<unknown, Revisions>())
    let node = entries.get(key)
    if (!node) entries.set(key, (node = new Revisions()))
    return node
  }
  match(copy: Snapshot, add: boolean): Snapshot {
    let edge = this.at(Object.getPrototypeOf(copy), add)
    for (const key of Reflect.ownKeys(copy)) {
      const field = Object.getOwnPropertyDescriptor(copy, key)!
      edge = edge
        ?.at(key, add)
        ?.at(field.enumerable, add)
        ?.at(Object.is(field.value, -0) ? negativeZero : field.value, add)
      if (!edge) return copy
    }
    if (edge && add) edge.value ??= copy
    return edge?.value ?? copy
  }
}

function family(groups: Map<Token, Family>, token: Token): Family {
  let group = groups.get(token)
  if (!group) groups.set(token, (group = {}))
  return group
}

// A copy can still resolve to its ancestor after a child was replaced
// with another copy or an owned snapshot. If y links to x and a sibling
// selects y, give y first choice of x's identity before either parent
// freezes. Use the incoming history for every link, including long chains.
// Only a handover involving an editable intermediate needs this pass.
// Reorder finished samples, never user reads.
function orderCopies(
  graph: Sample[],
  start: number,
  table: Entries,
  memo: Map<Lineage, Token>,
  defaults: boolean,
): void {
  const selected = new Map<Sample, Token>()
  const linked = new Map<Token, Sample[]>()
  const used = new Set<Token>()
  let reorder = false
  for (let i = start; i < graph.length; i++) {
    const node = graph[i]!
    const origin = defaults ? original.get(node.source) : undefined
    const token = origin?.token ?? identities.get(node.source)
    if (!token?.editable) continue
    const edit = !origin ? edits.get(node.source) : undefined
    const path = edit && unchangedSource(node, edit) ? edit : origin?.lineage
    const owner =
      path && !token.get(table)?.value && !table.alternatives?.get(token)?.value ? nearest(path, table, memo) : token
    if (owner !== token) {
      let copies = linked.get(token)
      if (!copies) linked.set(token, (copies = []))
      copies.push(node)
      reorder ||= used.has(token)
    }
    if (owner.editable) {
      used.add(owner)
      selected.set(node, owner)
    }
  }
  if (!reorder) return
  const done = new Set<Sample>()
  const open = [graph[graph.length - 1]!]
  while (open.length) {
    const node = open[open.length - 1]!
    if (node.value || done.has(node)) {
      open.pop()
      continue
    }
    const owner = selected.get(node)
    const earlier = owner && linked.get(owner)
    if (earlier && earlier.length) {
      // Consume each preference once. Even if an earlier revision
      // contains another as a child, actual data dependencies win.
      for (let i = earlier.length - 1; i >= 0; i--) open.push(earlier[i]!)
      earlier.length = 0
      continue
    }
    const depth = open.length
    for (let i = node.fields.length - 1; i >= 0; i--) {
      const child = node.fields[i]
      if (child instanceof Sample && !child.value && !done.has(child)) open.push(child)
    }
    if (open.length !== depth) continue
    graph[start++] = node
    done.add(node)
    open.pop()
  }
}

// A delayed copy cannot replace a live observation of its source.
// Keep weak matches for the intervening revisions until the source
// itself arrives. Undo can point at the prior list without copying it.
interface Delayed {
  snapshot: WeakRef<Snapshot>
  older?: Delayed
  index?: WeakRef<Revisions>
}

// Build the index for this handover. A detached default can contribute
// a local candidate without extending an existing history at publication.
function revision(group: Family, prior: Delayed | undefined, copy: Snapshot, add: boolean): Snapshot {
  if (!group.index && prior) {
    // Transfer the temporary index to a single writer. A fork or an
    // undo must rebuild from its own immutable sequence of weak matches.
    const cached = prior.index?.deref()
    if (cached) {
      delete prior.index
      group.index = cached
      group.added = prior
    } else {
      const index = (group.index = new Revisions())
      for (let link: Delayed | undefined = prior; link; link = link.older) {
        const held = link.snapshot.deref()
        if (!held) continue
        index.match(held, true)
        const next: Delayed = { snapshot: link.snapshot }
        if (group.added) next.older = group.added
        group.added = next
      }
    }
  }
  if (group.index) copy = group.index.match(copy, add)
  return copy
}

function propose(group: Family, prior: Delayed | undefined, copy: Snapshot): Snapshot {
  if (group.delayed === copy) return copy
  if (!prior && !group.index && !group.delayed) {
    group.delayed = copy
    return copy
  }
  if (!group.index && group.delayed) {
    group.added = { snapshot: new WeakRef(group.delayed) }
    group.index = new Revisions()
    group.index.match(group.delayed, true)
  }
  const found = revision(group, prior, copy, true)
  if (found === copy) {
    const older = group.added
    const next: Delayed = { snapshot: new WeakRef(copy) }
    if (older) next.older = older
    group.added = next
  }
  if (group.delayed !== found) group.delayed = group.delayed === undefined ? found : null
  return found
}

function publishFamilies(groups: Map<Token, Family>, table: Entries, log: Undo[] | undefined, defaults: boolean): void {
  for (const [token, group] of groups) {
    const prior = token.get(table)
    // Without a direct observation only an unambiguous version can seed
    // a first identity. Keep multiple revisions eligible for a later match.
    const alt = table.alternatives?.get(token)
    // Related defaults can match one another in this graph. They can
    // seed a new family but never choose or extend an existing history.
    if (defaults && (prior?.value || alt?.value)) continue
    const copy = group.direct ?? (!prior?.value && !alt?.value ? group.delayed : undefined)
    if (copy && (copy !== previous(token, prior) || !!group.mirrored !== prior?.mirrored))
      record(table, token, prior, copy, log, group.mirrored)
    if (copy) {
      if (alt?.value) put(token, table.alternatives!, alt, undefined, log)
    } else if (group.added || group.delayed) {
      const next: Delayed = group.added ?? { snapshot: new WeakRef(group.delayed!) }
      if (group.index) next.index = new WeakRef(group.index)
      if (next !== alt?.value) {
        const cell = put(token, (table.alternatives ??= new WeakMap()), alt, next, log)
        if (token.editable) rememberObservation(table, token, cell, log)
      }
    }
  }
}

// A proxy may interleave symbols and strings or return integer keys out of order. The copy obeys
// ordinary own-key ordering. Ask the same kind of container for that order only on a mismatch.
function inCopyOrder(keys: (string | symbol)[], previous: (string | symbol)[], array: boolean): boolean {
  const shape = array ? [] : Object.create(null)
  for (const key of keys) Object.defineProperty(shape, key, {})
  return Reflect.ownKeys(shape).every((key, i) => key === previous[i])
}

// A direct result can leave via raise, tell or another system before its
// final return. Store only field identities on the copy. A strong chain of
// source tokens would retain all preceding versions of a repeatedly edited
// row. The live source or detached definition already anchors its history.
const stamp = (token: Token): symbol => (token.stamp ??= Symbol())
const fieldIdentity = (value: unknown): unknown =>
  typeof value === 'object' && value !== null ? stamp(identity(value)) : value

// A default or an edited copy can submit this token even after its
// original editable object has been collected. Share their lifetime
// marker, without retaining any of the values or the definitions.
function anchor(source: Token): object {
  const live = source.anchor?.deref()
  if (live) return live
  const marker = {}
  source.anchor = new WeakRef(marker)
  return marker
}

// Only compact after adding at least as many links as the preceding
// scan retained. Never rewrite the suffix another descendant still uses.
// A dead intermediate can matter only to a system that already saw it,
// and only until a closer observation is present on every branch there.
function compactLineage(origin: Origin, path: Lineage): Lineage {
  const keep: Token[] = []
  const covered = new Set<WeakRef<Entries>>()
  while (path.earlier) {
    const { source } = path
    let needed = !source.owner || !!source.owner.deref() || !!source.anchor?.deref()
    const seen = source.systems
    if (seen) {
      for (const key of seen instanceof Set ? seen : [seen]) {
        const table = key.deref()
        if (!table || covered.has(key)) continue
        const observation = source.get(table)
        const alternatives = table.alternatives?.get(source)
        if (observation?.value || alternatives?.value || observation?.replay?.deref() || alternatives?.replay?.deref())
          needed = true
        if (observation?.permanent || alternatives?.permanent) covered.add(key)
      }
    }
    if (needed) keep.push(source)
    path = path.earlier
  }
  origin.budget = Math.max(64, keep.length)
  for (let i = keep.length - 1; i >= 0; i--) path = { source: keep[i]!, earlier: path }
  return path
}

// Select from the version at the start of the handover. Path compression
// belongs to this graph alone, since later observations can change the answer.
function nearest(path: Lineage, table: Entries, memo: Map<Lineage, Token>): Token {
  let cursor = path
  for (;;) {
    const { source, earlier } = cursor
    const known = memo.get(cursor)
    if (known || !earlier || source.get(table)?.value || table.alternatives?.get(source)?.value) {
      const found = known ?? source
      while (path !== cursor) {
        memo.set(path, found)
        path = path.earlier!
      }
      return found
    }
    cursor = earlier
  }
}

function lineage(prior: Origin): Lineage {
  const link: Lineage = { source: prior.source }
  if (prior.earlier) link.earlier = prior.earlier
  if (prior.anchor) link.anchor = prior.anchor
  return link
}

export function rememberEdit(copy: object, node: EditNode): void {
  if (!node.keys.length) copyDeliveryKey(copy, node.source)
  // This object was just allocated by the builder. Its public identity
  // and its link to the source are distinct.
  const token: Token = new WeakMap()
  token.editable = true
  // An older installation may have provisioned two separate weak maps.
  if (edits !== identities.edits) identities.set(copy, token)
  const source = identity(node.source)
  // Even two keys can change order. A proxy array can report ['tag', 'length'],
  // but the copy puts length first. Saving the input order would detach an unchanged copy.
  // The walk is finished with its arrays. Keep scalar fields verbatim
  // and replace all object references with stamps before retaining them.
  const keys = node.keys.length <= 1 ? node.keys : Reflect.ownKeys(copy)
  let values = node.fields
  let hidden = node.hidden
  if (keys.some((key, i) => key !== node.keys[i])) {
    const positions = new Map(node.keys.map((key, i) => [key, i]))
    hidden = undefined
    values = keys.map((key, i) => {
      const index = positions.get(key)!
      if (node.hidden?.has(index)) (hidden ??= new Set()).add(i)
      return node.fields[index]
    })
  }
  if (!node.scalar) for (let i = 0; i < values.length; i++) values[i] = fieldIdentity(values[i])
  const origin: Origin = { token, source, stamp: stamp(source), prototype: node.prototype, keys, hidden, values }
  source.derived = true
  const prior = node.priorEdit
  if (prior) {
    const link = lineage(prior)
    source.owner ??= new WeakRef(node.source)
    origin.budget = (prior.budget ?? 64) - 1
    origin.earlier = origin.budget ? link : compactLineage(origin, link)
  } else if (source.editable) origin.anchor = anchor(source)
  edits.set(copy, origin)
}

// Compare only after a successful read of the entire graph. Children
// precede parents, so changing one breaks the match all the way up.
function unchangedSource(node: Sample, edit: Origin, unchanged?: Map<object, symbol>): Token | undefined {
  const { keys, values, hidden } = edit
  if (edit.prototype !== node.prototype || keys.length !== node.keys.length) return
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] !== node.keys[i] || !!hidden?.has(i) !== !!node.hidden?.has(i)) return
    const field = node.fields[i]
    // Raw fields may be proxies. Only the kernel's finished walk supplies
    // trusted Sample objects on which instanceof is safe.
    const value = unchanged
      ? ((typeof field === 'object' && field !== null ? unchanged.get(field) : undefined) ?? fieldIdentity(field))
      : field instanceof Sample
        ? (field.unchanged ?? fieldIdentity(field.source))
        : fieldIdentity(field)
    if (!Object.is(values[i], value)) return
  }
  node.unchanged = edit.stamp
  return edit.source
}

function matchesSnapshot(node: Sample, candidate: object, order: 'exact' | 'copy'): boolean {
  if (Object.getPrototypeOf(candidate) !== node.prototype) return false
  const keys = Reflect.ownKeys(candidate)
  if (keys.length !== node.keys.length) return false
  let reordered = false
  for (let i = 0; i < keys.length; i++) {
    const key = node.keys[i]!
    if (!reordered && key !== keys[i]) {
      // Transparent mirrors must forward the exact sequence. Ordinary
      // copies put indices first and symbols last, just like materialize.
      if (order === 'exact' || !inCopyOrder(node.keys, keys, node.prototype === Array.prototype)) return false
      reordered = true
    }
    const held = Object.getOwnPropertyDescriptor(candidate, key)!
    const field = node.fields[i]
    if (
      held.enumerable === !!node.hidden?.has(i) ||
      !Object.is(held.value, field instanceof Sample ? field.value : field)
    )
      return false
  }
  return true
}

// Only captured, frozen fields are read here. Assignment through __proto__ would change the prototype.
function materialize(node: Sample, previous: object | undefined): object {
  const { fields, keys, hidden, prototype } = node
  let old = previous && Object.getPrototypeOf(previous) === prototype ? Reflect.ownKeys(previous) : undefined
  // A tag-only event, a single changed field or a row with just an id. No container walk remains.
  if (prototype === Object.prototype && keys.length === 1 && !hidden) {
    const key = keys[0]!
    const field = fields[0]
    const value = field instanceof Sample ? field.value : field
    if (
      old?.length === 1 &&
      old[0] === key &&
      Object.prototype.propertyIsEnumerable.call(previous, key) &&
      Object.is((previous as Record<PropertyKey, unknown>)[key], value)
    )
      return previous!
    return key === 'type' ? { type: value } : { [key]: value }
  }
  // For a dense, ordinary array, fields is already a detached array in index order
  // with one extra entry for length. Sparse or unusual arrays take the descriptor path.
  let dense =
    prototype === Array.prototype &&
    hidden?.size === 1 &&
    keys.length === node.length + 1 &&
    keys[node.length] === 'length'
  let same = old !== undefined && old.length === keys.length
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]
    const value = field instanceof Sample ? field.value : field
    fields[i] = value
    const key = keys[i]!
    if (dense && i < node.length && key !== String(i)) dense = false
    if (same && old![i] !== key) {
      same = Object.hasOwn(previous!, key) && inCopyOrder(keys, old!, prototype === Array.prototype)
      old = keys
    }
    if (
      same &&
      (!Object.is((previous as Record<PropertyKey, unknown>)[key], value) ||
        Object.prototype.propertyIsEnumerable.call(previous, key) === !!hidden?.has(i))
    )
      same = false
  }
  if (same) return previous!
  if (dense) {
    fields.length = node.length
    return fields
  }
  if (prototype === Object.prototype && !hidden && keys.length === 2)
    return { [keys[0]!]: fields[0], [keys[1]!]: fields[1] }
  const copy = prototype === Array.prototype ? [] : Object.create(prototype)
  if (!keys.length) copyDeliveryKey(copy, node.source)
  for (let i = 0; i < fields.length; i++) {
    const key = keys[i]!
    if (prototype === Array.prototype && key === 'length') copy.length = node.length
    else Object.defineProperty(copy, key, { enumerable: !hidden?.has(i), value: fields[i] })
  }
  return copy
}

type Run = (history: History, config: Config, input: Input, unit?: Unit, handed?: boolean) => Stepped
type Validate = (fields: Readonly<Record<string, unknown>>) => string | undefined
// Spreading a kernel carries its execution with it even when a decorator
// wraps every method. No input, configuration or snapshot carries this key.
const execution = Symbol('kernel execution')
interface Execution {
  readonly reader: Reader
  readonly validate: Validate
  readonly run: Run
  readonly step: Kernel['step']
}
interface KernelExecution {
  readonly [execution]?: Execution
}

// Method-only decorators written before the execution key can still
// identify their kernel by either method if they leave it intact.
const methods = new WeakMap<Kernel['create'] | Kernel['step'], Execution>()
function executionOf(kernel: Kernel & KernelExecution): Execution {
  const capability = methods.get(kernel.step) ?? methods.get(kernel.create) ?? kernel[execution]
  if (!capability) throw new Error('a kernel decorator must preserve the kernel’s execution capability')
  return capability
}

// Only a synchronous instrumented call needs to find its execution again. A decorator
// can copy the envelope, so match the kernel and configuration. Only the original
// envelope, if already checked by the host, may take the validation shortcut.
interface Delegation {
  readonly execution: Execution
  readonly config: Config
  readonly history: History
  readonly checked: Input | undefined
  readonly branches: Map<Stepped, History>
}
let delegation: Delegation | undefined

function scoped(frame: Delegation | undefined, invoke: () => Stepped): Stepped {
  const before = delegation
  delegation = frame
  try {
    return invoke()
  } finally {
    delegation = before
  }
}

// A raw host input must pass the selected kernel's envelope check before its payload
// contributes to history. The fields here have already been collected by the host.
export function validateEnvelope(kernel: Kernel, fields: Readonly<Record<string, unknown>>): string | undefined {
  return executionOf(kernel).validate(fields)
}

export function stepping(
  reader: Reader,
  run: Run,
  create: Kernel['create'],
  validate: Validate,
): KernelExecution & Pick<Kernel, 'step'> {
  // Only bare step callers use configurations as replay checkpoints. An executing
  // host owns its history separately, even when a gate holds many configurations.
  const checkpoints = new WeakMap<Config, History>()
  const bare: Kernel['step'] = (config, input, unit) => {
    const branch = checkpoints.get(config)?.fork() ?? new History(reader)
    const next = run(branch, config, input, unit)
    if (next.config !== config) checkpoints.set(next.config, branch)
    return next
  }
  const step: Kernel['step'] = (config, input, unit) => {
    const frame = delegation
    if (!frame) return bare(config, input, unit)
    // Code inside a step can run another step from this very configuration.
    return scoped(undefined, () => {
      if (frame.execution !== capability || frame.config !== config) return bare(config, input, unit)
      // A decorator can run the same input several ways and discard all but one.
      // Each attempt starts at the caller's checkpoint, never at a sibling's result.
      const branch = frame.history.fork()
      const result = run(branch, config, input, unit, frame.checked === input)
      frame.branches.set(result, branch)
      return result
    })
  }
  const capability = Object.freeze({ reader, validate, run, step })
  methods.set(create, capability)
  methods.set(step, capability)
  return { [execution]: capability, step }
}

export function execute(
  history: History,
  kernel: Kernel,
  config: Config,
  input: Input,
  unit?: Unit,
  handed = false,
): Stepped {
  const capability = executionOf(kernel)
  if (kernel.step === capability.step) {
    const { run } = capability
    if (!delegation) return run(history, config, input, unit, handed)
    return scoped(undefined, () => run(history, config, input, unit, handed))
  }
  // Keep candidate histories only for this call. No gate-held configuration
  // needs a checkpoint, even if the decorator keeps its results for tracing.
  const branches = new Map<Stepped, History>()
  const frame = { execution: capability, config, history, checked: handed ? input : undefined, branches }
  let selected: History | undefined
  try {
    const result = scoped(frame, () => kernel.step(config, input, unit))
    selected = branches.get(result)
    if (!selected && branches.size) {
      // A spread keeps the configuration. Outputs distinguish no-step results
      // that all returned the unchanged configuration.
      const { config: returned, outputs } = result
      for (const [candidate, branch] of branches) {
        if (candidate.config !== returned) continue
        selected = branch
        if (candidate.outputs === outputs) break
      }
    }
    return result
  } finally {
    history.adopt(selected)
  }
}

// A descriptor trap may register the first mirror. Until an adapter is
// installed, an empty Handover checks again at each edge of the walk.
const beforeFirstMirror = new Handover()

type Resolve<T> = (history: History) => T
export class History {
  private version: Version
  private readonly reader: Reader
  private readonly ours: Marks

  constructor(kernel: Kernel | Reader, version?: Version) {
    const reader = typeof kernel === 'function' ? kernel : executionOf(kernel).reader
    this.reader = reader
    this.ours = owned(reader)
    this.version = version ?? { table: new Entries() }
  }

  has(value: object): boolean {
    return this.ours.has(value)
  }

  fork(): History {
    // A first checkpoint inside an attempt makes its provisional changes replayable too.
    // Move them onto the edge from the parent so abort can rewind without changing the fork.
    if (!this.version.branched && this.attempt?.length) {
      const head = { table: current(this.version) }
      this.version.branched = true
      turn(this.version, head, this.attempt)
      this.version = head
      this.attempt = []
    }
    this.version.branched = true
    return new History(this.reader, this.version)
  }

  // Reroot even when the decorator threw. The caller then retains no path to a
  // discarded execution, and its own transaction still decides commit or abort.
  adopt(selected: History | undefined): void {
    if (selected) this.version = selected.version
    current(this.version)
  }

  // A live host has only one writer and cannot replay an earlier call. Keep an undo list just
  // until the store decides. No rollback record survives the store verdict.
  private attempt: Undo[] | undefined
  private start: Version | undefined
  begin(): void {
    this.attempt = []
    this.start = this.version
  }
  finish(committed: boolean): void {
    const changes = this.attempt
    if (!committed && this.start && changes) {
      this.version = this.start
      current(this.version)
      for (let i = changes.length - 1; i >= 0; i--) restore(changes[i]!)
    }
    // Before the first fork a committed observation is on every branch.
    if (committed && !this.version.branched && changes)
      for (const { cell } of changes) if (cell.permanent === false) cell.permanent = true
    this.attempt = undefined
    this.start = undefined
  }
  own<T extends Record<PropertyKey, Checked>>(value: T): Owned<T & Readonly<Fields>> {
    return own(this.reader, value)
  }

  take<T>(value: T, root?: string, adapter?: Adapter, parent?: object): Captured<T>
  take<T>(value: T, root = '', adapter: Adapter = mirrors.direct ?? beforeFirstMirror, parent?: object): T {
    if (typeof value === 'function') throw invalid(root, [], 'is not plain data (function)')
    if (typeof value !== 'object' || value === null || this.ours.has(value)) return value
    return captureMirrors(() => {
      adapter.resume?.()
      const source = value !== parent ? adapter.resolve(value) : value
      if (source !== value && this.ours.has(source)) return source as T
      return this.resolve(this.reader(source, root, adapter, parent)) as T
    })
  }

  input<T>(parent: object, value: T, root?: string): Captured<T> {
    return this.take(value, root, undefined, parent)
  }

  // Read before returning, including when called from a trap in another capture. Only the
  // lookup of a previous identity can wait. No part of a failed walk is entered in history.
  observe<T>(value: T, root: string, adapter?: Adapter, parent?: object): Resolve<T> {
    try {
      if (typeof value === 'function') throw invalid(root, [], 'is not plain data (function)')
      if (typeof value !== 'object' || value === null || this.ours.has(value)) return () => value
      const read = () => {
        const source = adapter && value !== parent ? adapter.resolve(value) : value
        return this.ours.has(source) ? source : this.reader(source, root, adapter ?? beforeFirstMirror, parent)
      }
      const observed = captureMirrors(read, adapter)
      if (this.ours.has(observed)) return () => observed as T
      return (history) => history.resolve(observed as Sample[]) as T
    } catch (error) {
      const token = Object.freeze(Object.create(null))
      failures.set(token, error instanceof CaptureError ? error : invalid(root, [], 'could not be read'))
      return () => token as T
    }
  }

  // The kernels enter one field at a time. Resolve multiple cold roots
  // together so related rows see one incoming history, in either order.
  // Never descend into defaults replaced by explicit input or prior entry.
  primeDefaults(
    names: readonly string[],
    data: Readonly<Record<string, unknown>> | undefined,
    give: Fields,
    required: symbol,
  ): void {
    if (names.length < 2 || !data) return
    const table = current(this.version)
    let first: object | undefined
    let roots: object[] | undefined
    for (const key of names) {
      // The kernel refuses entry at the first missing field. No later
      // default has been observed, even if other roots could share it.
      const supplied = Object.prototype.propertyIsEnumerable.call(give, key)
      const value = supplied ? give[key] : data[key]
      if (value === required) break
      if (supplied || typeof value !== 'object' || value === null) continue
      if (this.ours.has(value) || table.defaults.get(value)?.value) continue
      if (!first) first = value
      else (roots ??= [first]).push(value)
    }
    if (roots) this.defaults(roots)
  }

  defaults<T>(data: T): T & Checked
  defaults<T>(data: T): T {
    if (typeof data !== 'object' || data === null || this.ours.has(data)) return data
    const table = current(this.version)
    const previous = table.defaults.get(data)?.value
    if (previous) return previous as T
    return this.resolve(this.reader(data, '', table), true) as T
  }

  private resolve(graph: Sample[], defaults = false): object {
    const table = current(this.version)
    const undo: Undo[] | undefined = this.version.branched ? [] : undefined
    const log = undo ?? this.attempt
    // When an original is also present, do not let visiting it first
    // change which lineage each copy sees. Detached defaults can also
    // carry several revisions of one source. Ordinary events need no maps.
    let pending: Map<Token, Family> | undefined
    let memo: Map<Lineage, Token> | undefined
    let ordered = false
    for (let i = 0; i < graph.length; i++) {
      const node = graph[i]!
      if (node.value) continue
      const origin = defaults ? original.get(node.source) : undefined
      // Forward only the matching prefix. A change in an inner proxy
      // breaks its link to its source, while the outer view still follows it.
      let observed = node.source
      let candidate = node.candidate
      let aliases: Token[] | undefined
      let divergent = false
      if (node.views) {
        for (const [source, view] of node.views) {
          const wrapper = identity(observed)
          const prior = wrapper.get(table)
          if (prior?.value && !prior.mirrored) break
          if (this.ours.has(source)) {
            candidate = source
            break
          }
          // Children finish first. A previous divergence can shorten a
          // child's forwarding chain even when its fields now match again.
          if (
            !view.matches ||
            view.children?.some(({ child, target }) => child.value !== target && !child.views?.get(target)?.followed)
          ) {
            divergent = true
            break
          }
          view.followed = true
          ;(aliases ??= []).push(wrapper)
          observed = source
        }
      }
      const token = origin?.token ?? identity(observed, graph.length === 1)
      const entry = token.get(table)
      const edit = token.editable && !origin ? edits.get(observed) : undefined
      const related = edit ? unchangedSource(node, edit) : origin?.lineage?.source
      const path = edit ?? origin?.lineage
      // Even a set of conflicting defaults establishes an editable row's
      // own history. Later edits of its ancestor cannot hide these matches.
      const alternatives = table.alternatives?.get(token)?.value
      const shared =
        entry?.value || alternatives
          ? undefined
          : related && path?.earlier
            ? nearest(path, table, (memo ??= new Map()))
            : related
      if (!ordered && (shared?.editable || (origin && !shared && token.editable)) && i + 1 < graph.length) {
        ordered = true
        orderCopies(graph, i, table, (memo ??= new Map()), defaults)
        if (node !== graph[i]) {
          i--
          continue
        }
      }
      const prior = shared?.get(table)
      const held = previous(token, entry)
      const before = shared ? previous(shared, prior) : held
      const staged = pending?.get(shared ?? token)
      const delayed = (shared ? table.alternatives?.get(shared)?.value : alternatives) as Delayed | undefined
      // A definition built from a read already has a snapshot for this kernel. Its detached
      // data remains usable when the original is gone or belongs to another kernel.
      const source = origin?.source.deref()
      // Only a wrapper that has always forwarded its mirror can still follow
      // it. Losing the private descriptor must not erase a previous projection.
      const following = !before || entry?.mirrored
      const match = candidate && following && matchesSnapshot(node, candidate, 'exact') ? candidate : undefined
      let copy: Snapshot
      if (source && this.ours.has(source)) copy = source
      else if (match) copy = match
      else if (entry?.mirrored && before) {
        // The projection may have stayed constant while the mirror moved. Require
        // exact key order here, before ordinary copying normalises integer keys.
        copy = matchesSnapshot(node, before, 'exact') ? before : materialize(node, undefined)
      } else if (staged?.direct && matchesSnapshot(node, staged.direct, 'copy')) copy = staged.direct
      else if (staged?.delayed && matchesSnapshot(node, staged.delayed, 'copy')) copy = staged.delayed
      else copy = materialize(node, before)
      if (copy !== before && (shared || origin))
        copy = propose(family((pending ??= new Map()), shared ?? token), delayed, copy)
      else if (copy !== before && (delayed || staged?.index))
        copy = revision(family((pending ??= new Map()), token), delayed, copy, false)
      node.value = copy
      if (copy !== before) {
        this.ours.add(copy)
        Object.freeze(copy)
      }
      // Only an observed mismatch breaks forwarding. A plain handler can return
      // the same fields without any binding metadata. A different live mirror
      // with those fields, on the other hand, proves a constant projection.
      const mirrored = !!match || (!candidate && !divergent && copy === before && !!entry?.mirrored)
      if (aliases)
        for (const wrapper of aliases) {
          const prior = wrapper.get(table)
          if (prior?.value !== copy) record(table, wrapper, prior, copy, log, true)
        }
      if (origin) {
        // A default is a candidate, never a direct observation. An unchanged
        // editable copy also establishes a possible match for its own token.
        if (shared) propose(family((pending ??= new Map()), token), undefined, copy)
        put(node.source, table.defaults, table.defaults.get(node.source), copy, log)
      } else if (token.derived || delayed) {
        // A direct handover retires every earlier candidate, even if
        // those revisions came solely from definitions of this source.
        const group = family((pending ??= new Map()), token)
        group.direct = copy
        group.mirrored = mirrored
      } else if ((!defaults || !entry?.value) && (copy !== held || mirrored !== entry?.mirrored))
        record(table, token, entry, copy, log, mirrored)
    }
    if (pending) publishFamilies(pending, table, log, defaults)
    if (undo?.length) {
      const next = { table, branched: true }
      turn(this.version, next, undo)
      this.version = next
    }
    return graph[graph.length - 1]!.value!
  }
}

// A raw host envelope can fail before a payload field exists. The absent kind lets each kernel
// report the original reason through its normal bad-input path without reopening the envelope.
export function invalidEnvelope(reason: string): Input {
  const token = Object.freeze(Object.create(null)) as Input
  failures.set(token, new CaptureError(reason))
  return token
}

export const envelopeFailure = (input: object): string | undefined => failures.get(input)?.message
