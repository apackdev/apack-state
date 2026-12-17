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
import { mirrors } from './mirrors.ts'
import type { Change } from './change.ts'
import { CaptureError, failedRead, invalid, enumerate, type Enumeration, Handover, type History } from './ownership.ts'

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
  if (call) call.settle ??= settle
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
  return { value: a ? answered(payload, next) : prepared(payload, next) }
}

function inspect(history: History, raw: unknown, field: string, inner = false, change?: Change): Result {
  if (typeof raw !== 'object' || raw === null) return { value: raw }
  // Inspect the same source the graph walk will use. A direct mirror may
  // represent a user projection whose descriptors are observable.
  const value = mirrors.direct?.resolve(raw) ?? raw
  if (change?.header(value)) return { value }
  if (history.has(value)) return inner || Array.isArray(value) ? { value } : (control(value) ?? { value })
  if (isBuiltRefusal(value)) return { value, refusal: value }
  if (!inner && (isAnswered(value) || isPrepared(value))) return { value }
  let proto: object | null
  try {
    proto = Object.getPrototypeOf(value)
  } catch {
    throw invalid(field, [], 'is not plain data (non-plain object)')
  }
  try {
    let enumeration: Enumeration | undefined
    if (proto !== Object.prototype && proto !== null) {
      if (markedRefusal(value, proto)) return { value, refusal: value }
    } else if (!inner && !Array.isArray(value) && !ArrayBuffer.isView(value)) {
      enumeration = enumerate(value)
      const tagged = control(value, Array.isArray(enumeration) ? enumeration : enumeration.keys)
      if (tagged) return tagged
    }
    return {
      value,
      adapter: new Handover({ source: value, proto, enumeration }),
    }
  } catch (error) {
    return failedRead(field, [], error)
  }
}

export type FinishResult = (run: () => unknown, field: 'answer' | 'prepared') => Result

// Typed changes are opened after their handler returns. Carry the normalizer
// on a private wrapper, so the common case needs no scope registry entry.
class Deferred {
  // oxlint-disable-next-line no-unused-private-class-members -- brand check only
  #pending = true
  readonly value: object
  readonly settle: Settle
  constructor(value: object, settle: Settle) {
    this.value = value
    this.settle = settle
  }
  static known(value: unknown): value is Deferred {
    return typeof value === 'object' && value !== null && #pending in value
  }
}
const DEFER = Symbol.for('@apackdev/state/deferred-change/v1')
const registry = globalThis as { [DEFER]?: typeof Deferred }
const DeferredChange = (registry[DEFER] ??= Deferred)

export function deferChange(raw: unknown, settle: Settle): unknown {
  if (typeof raw !== 'object' || raw === null || DeferredChange.known(raw)) return raw
  return new DeferredChange(raw, settle)
}

export function finishChange<T>(key: object, raw: T, active: (live: boolean) => void): T {
  if (!DeferredChange.known(raw)) return raw
  active(false)
  return editedChange(key, {}, raw.settle, raw.value, active) as T
}

function editedChange(key: object, call: Pending, settle: Settle, raw: unknown, active: (live: boolean) => void): Next {
  return settle(raw, (edit) => {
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
}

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
  if (call.settle && value.next !== undefined) {
    const next = editedChange(key, call, call.settle, value.next, active)
    result.value = isAnswered(value) ? answered(value.answer, next) : prepared(value.input, next)
  }
  return result
}

// A returned refusal rolls back by throwing. Preserve the observed tag for the
// catch path without permanently branding a caller's proxy or invoking a getter.
export function rollback(refusal: Refusal): Refusal {
  if (isBuiltRefusal(refusal)) return refusal
  const copy = new Refusal('', '')
  for (const name of ['kind', 'message', 'data']) {
    const field = Object.getOwnPropertyDescriptor(refusal, name)
    if (field) Object.defineProperty(copy, name, field)
    else Reflect.deleteProperty(copy, name)
  }
  return copy
}

// Inside answered(), only a refusal is special. Otherwise the answer is data.
export const payloadOf = (history: History, value: unknown, change?: Change): Result =>
  inspect(history, value, 'answer', true, change)
