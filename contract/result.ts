// The payload and the change beside it form one plain graph. Save any header
// read while distinguishing an envelope from ordinary data for that same walk.
import {
  answered,
  cyclicHelper,
  prepared,
  isAnswered,
  isPrepared,
  markedRefusal,
  type Def,
  type Next,
  Refusal,
} from './index.ts'
import { captureField, captureMirrors, mirrors } from './mirrors.ts'
import {
  draftsOf,
  carryRefusal,
  resumeResult,
  inspectingResult,
  finalChange,
  refuseChange,
  runEdit,
  selectMove,
  unpack,
  type Change,
  type Composition,
} from './change.ts'
import {
  CaptureError,
  failedRead,
  invalid,
  enumerate,
  headerField,
  prototypeOf,
  type Adapter,
  type Header,
  Handover,
  type History,
} from './ownership.ts'

// Keep the change normalizer on this invocation, never on returned data.
export type Editing = (run: () => unknown) => unknown
type Settle = (next: unknown, editing: Editing) => Change
interface Pending {
  // Only for a helper rebuilt by direct composition in this invocation.
  controls?: WeakMap<
    object,
    { value: object; control: object; original?: Composition['original']; fields?: Composition['fields'] }
  >
  // A spread can retain the change the door made. An external payload
  // can also occur in a new helper and cannot identify a continuation.
  continuations?: WeakMap<
    object,
    { payload: unknown; control?: Header | undefined; envelope?: Header | undefined; fields?: Composition['fields'] }
  >
  settle?: Settle
  refused?: { error: unknown }
}
const EDITS = Symbol.for('@apackdev/state/answer-edits/v2')
const shared = globalThis as { [EDITS]?: WeakMap<object, Pending> }
const edits = (shared[EDITS] ??= new WeakMap<object, Pending>())

function continuedResult(call: Pending, next: Next | undefined, payload: unknown) {
  const prior = next && call.continuations?.get(next)
  return prior?.payload === payload ? prior : undefined
}

export function withEdits(key: object, raw: unknown, settle: Settle): unknown {
  const call = edits.get(key)
  // Wrappers return inside out. The outer definition owns the fields kept on a move.
  if (call) call.settle = settle
  return raw
}

// Direct calls share the outer invocation. An answer must fail before
// settlement, even if the caller catches the error and returns no draft.
export function refusedName(key: object, error: unknown): void {
  const call = edits.get(key)
  if (call) call.refused ??= { error }
  else refuseChange(key, error)
}

export interface Result {
  value: unknown
  // Rebuilding a tagged result must not erase the ancestor of both branches.
  control?: object
  change?: Change
  refusal?: Refusal
  adapter?: Handover
}
const ANSWERED = Symbol.for('@apackdev/state/answered')
const PREPARED = Symbol.for('@apackdev/state/prepared')

function read(source: object, keys: PropertyKey[] | undefined, key: PropertyKey, header?: Header): unknown {
  const d =
    (!keys || keys.includes(key)) && (header?.partial?.has(key) ? header.partial.get(key) : captureField(source, key))
  if (!d || !('value' in d)) throw new CaptureError('a result must give ' + String(key) + ' as an own value')
  header?.partial?.set(key, d)
  return d.value
}

// A stored helper still means a control at the result root. Owned snapshots
// need only direct lookups. For outside values use the keys already observed.
function control(value: object, field: string, keys?: PropertyKey[], header?: Header): Result | undefined {
  const a = keys ? keys.includes(ANSWERED) : Object.hasOwn(value, ANSWERED)
  const p = keys ? keys.includes(PREPARED) : Object.hasOwn(value, PREPARED)
  if (!a && !p) return
  const name = a ? ANSWERED : PREPARED
  const tag = header?.partial?.has(name) ? header.partial.get(name) : captureField(value, name)
  if ((a && p) || tag?.value !== true) throw new CaptureError('a result must have exactly one valid control tag')
  // A final preparation is ordinary data, including extra fields. Save the
  // tag descriptor for the data walk so even a spread proxy is opened once.
  if (header) (header.partial ??= new Map()).set(name, tag)
  if (p && field === 'answer') return
  if (keys?.includes('then') && typeof read(value, keys, 'then', header) === 'function')
    throw new CaptureError('a handler is synchronous')
  const payload = read(value, keys, a ? 'answer' : 'input', header)
  const next = read(value, keys, 'next', header) as Next | undefined
  return { value: a ? answered(payload, next) : prepared(payload, next), control: value }
}

function inspect(
  history: History | undefined,
  raw: unknown,
  field: string,
  parent?: object,
  change?: Change,
  drafts?: Adapter,
): Result {
  if (typeof raw !== 'object' || raw === null) return { value: raw }
  const direct = mirrors.direct
  return direct
    ? captureMirrors(
        () => readResult(history, direct.resolve(raw), field, parent, change, drafts),
        undefined,
        change?.envelope.observed ?? drafts?.header?.(raw)?.observed,
      )
    : readResult(history, raw, field, parent, change, drafts)
}

function readResult(
  history: History | undefined,
  value: object,
  field: string,
  parent?: object,
  change?: Change,
  drafts?: Adapter,
): Result {
  // Inspect the same source the graph walk will use. A direct mirror may
  // represent a user projection whose descriptors are observable.
  if (value === parent) throw invalid(field, [], 'holds itself, so it is not plain data')
  // A former plain change or its prototype is fresh data here, even for
  // a bare answer. Only a continued result can carry that earlier reading.
  const previous =
    drafts?.header?.(value) ??
    (change?.envelope.source === value ? change.envelope : change?.envelope.inherited?.get(value))
  if (previous?.unreadable) throw invalid(field, [], previous.unreadable)
  if (history?.has(value)) return parent || Array.isArray(value) ? { value } : (control(value, field) ?? { value })
  if (!parent && isAnswered(value)) return { value, control: value }
  if (!parent && isPrepared(value)) return field === 'prepared' ? { value, control: value } : { value }
  let proto: object | null
  try {
    proto = prototypeOf(value, previous)
  } catch {
    throw invalid(field, [], 'is not plain data (non-plain object)')
  }
  try {
    const header: Header = previous ?? { source: value, proto, enumeration: undefined }
    if (proto !== Object.prototype && proto !== null) {
      const refusal = markedRefusal(header, change?.envelope, parent)
      if (refusal === 'cycle') throw invalid(field, [], 'is not plain data (cyclic prototype)')
      if (refusal) return { value, refusal, adapter: new Handover(header) }
    } else if (!parent && !(history && header.fields) && !Array.isArray(value) && !ArrayBuffer.isView(value)) {
      const enumeration = (header.enumeration ??= enumerate(value))
      const tagged = control(value, field, Array.isArray(enumeration) ? enumeration : enumeration.keys, header)
      if (tagged) {
        if (mirrors.fields) header.observed = mirrors.fields
        tagged.adapter = new Handover(header)
        return tagged
      }
    }
    if (mirrors.fields) header.observed = mirrors.fields
    return { value, adapter: new Handover(header) }
  } catch (error) {
    return failedRead(field, [], error)
  }
}

// A typed answer called by another handler must finish its own draft before
// that caller can read next.data. An unrelated raw answer acquires no editor.
export function composedResult(
  key: object,
  raw: unknown,
  field: 'answer' | 'prepared',
  settle: (next: unknown, parent: object, direct: Composition) => Change,
): unknown {
  if (typeof raw !== 'object' || raw === null) return raw
  // A plain payload can still be edited by the caller. Do not open it
  // until capture. Only helpers have a change to finish before returning.
  if (!(ANSWERED in raw) && (field !== 'prepared' || !(PREPARED in raw))) return raw
  const tagged = inspect(undefined, raw, field)
  if (!tagged.control) return raw
  const { value } = tagged
  if (!isAnswered(value) && !isPrepared(value)) return raw
  const call = edits.get(key)
  const control = call?.controls?.get(tagged.control)?.control ?? tagged.control
  const direct: Composition = { control: tagged.adapter?.result }
  const original = value.next === undefined ? undefined : settle(value.next, control, direct)
  const next = original?.plain(key, direct) as Next | undefined
  const finish = (payload: unknown) => {
    const copy = direct.copy
    if (!copy || typeof payload !== 'object' || payload === null) return payload
    const completed = copy(payload)
    const header = direct.fields?.get(payload)
    if (!header || header.unreadable) return completed
    const refusal = markedRefusal(header, original?.envelope, control, direct.fields)
    if (!refusal || refusal === 'cycle') return completed
    return refusalCopy(header, (data, refusal) => {
      const built = copy(data, payload)
      if (built === data) carryRefusal(key, refusal, data, direct.fields)
      return built
    })
  }
  const payload = finish(isAnswered(value) ? value.answer : value.input)
  const copy =
    payload === control
      ? cyclicHelper(isAnswered(value), next)
      : isAnswered(value)
        ? answered(payload, next)
        : prepared(payload, next)
  // The helper is fresh, but its payload and change still descend from
  // the original. A back edge must fail before observing the source again.
  if (call) {
    // Each wrapper inspects its editable change anew. Carry the payload's
    // first reading through those copies unless this call ran a new draft.
    if (next) {
      const prior = direct.draft ? undefined : continuedResult(call, value.next, payload)
      ;(call.continuations ??= new WeakMap()).set(
        next,
        prior ?? { payload, control: direct.control, envelope: direct.envelope, fields: direct.fields },
      )
    }
    const seen = (call.controls ??= new WeakMap())
    seen.set(copy, { value: copy, control: payload === control ? copy : control })
    // The latest explicit call owns the original. A copy passed through
    // another direct handler must still be inspected for caller edits.
    if (tagged.control === control)
      seen.set(control, { value, control, original: direct.original, fields: direct.fields })
  }
  return copy
}

export type FinishResult = (run: () => unknown, field: 'answer' | 'prepared') => Result

function refusalCopy(header: Header, copyData: (value: unknown, copy: Refusal) => unknown): Refusal {
  const copy = new Refusal('', '')
  for (const name of ['kind', 'message', 'data']) {
    const field = headerField(header, name)
    if (!field) Reflect.deleteProperty(copy, name)
    else if (name === 'data' && 'value' in field)
      Object.defineProperty(copy, name, { ...field, value: copyData(field.value, copy) })
    else Object.defineProperty(copy, name, field)
  }
  return copy
}

// A returned refusal has already been inspected. A thrown error can carry
// fields observed by a draft. Preserve either set of observations on a
// unique throw, never on an exception the caller can reuse.
const rollingBack = new WeakMap<object, { error: object; adapter: Handover }>()
export function rollback(error: object, adapter?: Handover): object {
  if (!adapter) return error
  const thrown = {}
  rollingBack.set(thrown, { error, adapter })
  return thrown
}

function rollbackThrown(key: object, error: unknown): unknown {
  const drafts = draftsOf(key)
  if (!drafts || typeof error !== 'object' || error === null) return error
  return rollback(error, new Handover(undefined, undefined, drafts))
}

// Keep the observation token inside the kernel. The store's transaction
// still receives exactly the exception thrown by the handler.
export function unitError(thrown: unknown): unknown {
  return typeof thrown === 'object' && thrown !== null ? (rollingBack.get(thrown)?.error ?? thrown) : thrown
}

function invoke(key: object, call: Pending, run: () => unknown): unknown {
  edits.set(key, call)
  let raw: unknown
  try {
    raw = run()
  } catch (error) {
    call.refused ??= { error }
  } finally {
    edits.delete(key)
  }
  if (call.refused) throw rollbackThrown(key, call.refused.error)
  return raw
}

export function resultOf(
  history: History,
  key: object,
  run: () => unknown,
  field: 'answer' | 'prepared',
  root: Def,
): Result {
  const call: Pending = {}
  const raw = invoke(key, call, run)
  return inspectingResult(() => settleResult(history, key, raw, field, call, root))
}

function settleResult(
  history: History,
  key: object,
  raw: unknown,
  field: 'answer' | 'prepared',
  call: Pending,
  root: Def,
): Result {
  const source = typeof raw === 'object' && raw !== null ? raw : undefined
  const observed = source && call.controls?.get(source)
  const result: Result =
    observed && (field === 'prepared' || !isPrepared(observed.value))
      ? observed
      : inspect(history, raw, field, undefined, undefined, draftsOf(key))
  const { value } = result
  let edited = false
  // A preparation returned as the final answer is data. Its next is inspected
  // by the plain walk, never executed as a change.
  if ((isAnswered(value) || (field === 'prepared' && isPrepared(value))) && value.next !== undefined) {
    const change = finalChange(key, value.next, !!call.settle, result.control, observed?.original)
    const next = call.settle
      ? call.settle(change, (edit) => {
          edited = true
          return invoke(key, call, () => runEdit(key, edit))
        })
      : change
    result.change = unpack(selectMove(key, next, root, !!call.settle))
  }
  // A new draft in the final handler also starts a fresh handover.
  if (!edited && call.controls && (isAnswered(value) || isPrepared(value))) {
    const payload = isAnswered(value) ? value.answer : value.input
    const prior = continuedResult(call, value.next, payload)
    if (observed?.fields) resumeResult(key, {}, payload, observed.fields)
    else if (prior) resumeResult(key, prior, payload, prior.fields)
  }
  // The last edit can itself compose a handler. Hand over its observations
  // after settlement, even if all that survives is the answer payload.
  const drafts = draftsOf(key)
  if (drafts) result.adapter = new Handover(result.adapter?.result, undefined, drafts)
  return result
}

export interface CaughtRefusal {
  refusal: Refusal
  adapter: Handover | undefined
}

// A thrown wrapper bypasses inspect(). Recognise it and retain its prototype
// chain in the same pass, before examining the fields of its failure.
export function caught(thrown: unknown): { error: unknown; declared?: CaughtRefusal } {
  if (typeof thrown !== 'object' || thrown === null) return { error: thrown }
  const saved = rollingBack.get(thrown)
  if (saved) rollingBack.delete(thrown)
  const error = saved?.error ?? thrown
  const adapter = saved?.adapter
  const previous = adapter?.header(error)
  if (previous?.unreadable) return { error: invalid('refusal', [], previous.unreadable) }
  try {
    const header: Header = previous ?? { source: error, proto: Object.getPrototypeOf(error), enumeration: undefined }
    const refusal = markedRefusal(header)
    if (refusal === 'cycle') return { error: invalid('refusal', [], 'is not plain data (cyclic prototype)') }
    if (refusal) return { error, declared: { refusal, adapter: new Handover(header, undefined, adapter?.drafts) } }
  } catch {
    // An unreadable exception is still the original, undeclared error.
  }
  return { error }
}

// Inside answered(), only a refusal is special. Otherwise the answer is data.
export function payloadOf(
  history: History,
  value: unknown,
  parent: object,
  change?: Change,
  adapter?: Handover,
): Result {
  // A direct edit may already have opened this payload. It can still be a
  // refusal, including when the caller returned the original helper.
  const payload = inspect(history, value, 'answer', parent, change, adapter?.drafts)
  if ((!change || payload.refusal) && adapter?.drafts)
    payload.adapter = new Handover(payload.adapter?.result, undefined, adapter.drafts)
  return payload
}
