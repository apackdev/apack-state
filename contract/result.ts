// The payload and the change beside it form one plain graph. Save any header
// read while distinguishing an envelope from ordinary data for that same walk.
import {
  answered,
  prepared,
  isAnswered,
  isPrepared,
  isBuiltRefusal,
  markedRefusal,
  type Next,
  Refusal,
} from './index.ts'
import { captureMirrors, mirrors } from './mirrors.ts'
import { inspectChange, unpack, type Change } from './change.ts'
import { CaptureError, failedRead, invalid, enumerate, type Header, Handover, type History } from './ownership.ts'

// Each handler invocation has its own raise function, preserved by typed scope
// adapters. Keep the change normalizer on this call, never on returned data.
export type Editing = (run: () => unknown) => unknown
type Settle = (next: unknown, editing: Editing) => Next
interface Pending {
  settle?: Settle
  refused?: { error: unknown }
}
const EDITS = Symbol.for('@apackdev/state/answer-edits/v1')
const shared = globalThis as { [EDITS]?: WeakMap<object, Pending> }
const edits = (shared[EDITS] ??= new WeakMap<object, Pending>())

export function withEdits(key: object, raw: unknown, settle: Settle): unknown {
  const call = edits.get(key)
  // Wrappers return inside out. The outer definition owns the fields kept on a move.
  if (call) call.settle = settle
  return raw
}

// The door's scope wrapper has already returned when a draft calls tell or
// forward. Keep its first failed name lookup on the live invocation instead.
export function refusedName(key: object, error: unknown): void {
  const call = edits.get(key)
  if (call) call.refused ??= { error }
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

function read(source: object, keys: PropertyKey[] | undefined, key: PropertyKey): unknown {
  const d = (!keys || keys.includes(key)) && Object.getOwnPropertyDescriptor(source, key)
  if (!d || !('value' in d)) throw new CaptureError('a result must give ' + String(key) + ' as an own value')
  return d.value
}

// A stored helper still means a control at the result root. Owned snapshots
// need only direct lookups. For outside values use the keys already observed.
function control(value: object, keys?: PropertyKey[]): Result | undefined {
  const a = keys ? keys.includes(ANSWERED) : Object.hasOwn(value, ANSWERED)
  const p = keys ? keys.includes(PREPARED) : Object.hasOwn(value, PREPARED)
  if (!a && !p) return
  if ((a && p) || read(value, keys, a ? ANSWERED : PREPARED) !== true)
    throw new CaptureError('a result must have exactly one valid control tag')
  if (keys?.includes('then') && typeof read(value, keys, 'then') === 'function')
    throw new CaptureError('a handler is synchronous')
  const payload = read(value, keys, a ? 'answer' : 'input')
  const next = read(value, keys, 'next') as Next | undefined
  return { value: a ? answered(payload, next) : prepared(payload, next), control: value }
}

function inspect(history: History, raw: unknown, field: string, parent?: object, change?: Change): Result {
  if (typeof raw !== 'object' || raw === null) return { value: raw }
  const direct = mirrors.direct
  return direct
    ? captureMirrors(
        () => readResult(history, direct.resolve(raw), field, parent, change),
        undefined,
        change?.envelope.observed,
      )
    : readResult(history, raw, field, parent, change)
}

function readResult(history: History, value: object, field: string, parent?: object, change?: Change): Result {
  // Inspect the same source the graph walk will use. A direct mirror may
  // represent a user projection whose descriptors are observable.
  if (value === parent) throw invalid(field, [], 'holds itself, so it is not plain data')
  if (change?.envelope.source === value || change?.envelope.inherited?.has(value)) return { value }
  if (history.has(value)) return parent || Array.isArray(value) ? { value } : (control(value) ?? { value })
  if (isBuiltRefusal(value)) return { value, refusal: value }
  if (!parent && isAnswered(value)) return { value, control: value }
  if (!parent && isPrepared(value)) return field === 'prepared' ? { value, control: value } : { value }
  let proto: object | null
  try {
    proto = Object.getPrototypeOf(value)
  } catch {
    throw invalid(field, [], 'is not plain data (non-plain object)')
  }
  try {
    const header: Header = { source: value, proto, enumeration: undefined }
    if (proto !== Object.prototype && proto !== null) {
      const refusal = markedRefusal(header, change?.envelope, parent)
      if (refusal === 'cycle') throw invalid(field, [], 'is not plain data (cyclic prototype)')
      if (refusal) return { value, refusal, adapter: new Handover(header) }
    } else if (!parent && !Array.isArray(value) && !ArrayBuffer.isView(value)) {
      const enumeration = (header.enumeration = enumerate(value))
      const tagged = control(value, Array.isArray(enumeration) ? enumeration : enumeration.keys)
      if (tagged) return tagged
    }
    if (mirrors.fields) header.observed = mirrors.fields
    return { value, adapter: new Handover(header) }
  } catch (error) {
    return failedRead(field, [], error)
  }
}

export type FinishResult = (run: () => unknown, field: 'answer' | 'prepared') => Result

export function resultOf(
  history: History,
  key: object,
  run: () => unknown,
  field: 'answer' | 'prepared',
  active: (live: boolean) => void,
): Result {
  const call: Pending = {}
  edits.set(key, call)
  let raw: unknown
  try {
    raw = run()
  } finally {
    edits.delete(key)
    active(false)
  }
  const result = inspect(history, raw, field)
  const { value } = result
  if (!isAnswered(value) && !isPrepared(value)) return result
  // A preparation returned as the final answer is data. Its next is inspected
  // by the plain walk, never executed as a change.
  if (value.next === undefined || (field === 'answer' && isPrepared(value))) return result
  const change = inspectChange(key, value.next, result.control)
  if (call.settle) {
    const next = call.settle(change, (edit) => {
      edits.set(key, call)
      active(true)
      let changed: unknown
      try {
        changed = edit()
      } catch (error) {
        call.refused ??= { error }
      } finally {
        edits.delete(key)
        active(false)
      }
      if (call.refused) throw call.refused.error
      return changed
    })
    result.change = unpack(next)
  } else result.change = unpack(change)
  return result
}

// Carry the inspection across the throw only on the fresh rollback copy.
// Never associate it with the caller's refusal, which could be used again.
const rollingBack = new WeakMap<Refusal, Handover>()
export function rollback(refusal: Refusal, adapter?: Handover): Refusal {
  if (isBuiltRefusal(refusal)) return refusal
  const copy = new Refusal('', '')
  for (const name of ['kind', 'message', 'data']) {
    const field = Object.getOwnPropertyDescriptor(refusal, name)
    if (field) Object.defineProperty(copy, name, field)
    else Reflect.deleteProperty(copy, name)
  }
  if (adapter) rollingBack.set(copy, adapter)
  return copy
}

export interface CaughtRefusal {
  refusal: Refusal
  adapter: Handover | undefined
}

// A thrown wrapper bypasses inspect(). Recognise it and retain its prototype
// chain in the same pass, before examining the fields of its failure.
export function caught(error: unknown): { error: unknown; declared?: CaughtRefusal } {
  if (typeof error !== 'object' || error === null) return { error }
  if (isBuiltRefusal(error)) {
    const adapter = rollingBack.get(error)
    if (adapter) rollingBack.delete(error)
    return { error, declared: { refusal: error, adapter } }
  }
  try {
    const header: Header = { source: error, proto: Object.getPrototypeOf(error), enumeration: undefined }
    const refusal = markedRefusal(header)
    if (refusal === 'cycle') return { error: invalid('refusal', [], 'is not plain data (cyclic prototype)') }
    if (refusal) return { error, declared: { refusal, adapter: new Handover(header) } }
  } catch {
    // An unreadable exception is still the original, undeclared error.
  }
  return { error }
}

// Inside answered(), only a refusal is special. Otherwise the answer is data.
export const payloadOf = (history: History, value: unknown, parent: object, change?: Change): Result =>
  inspect(history, value, 'answer', parent, change)
