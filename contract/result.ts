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
import { CaptureError, failedRead, invalid, type Adapter, type History } from './ownership.ts'

// Each handler invocation has its own raise function, preserved by typed scope
// adapters. Keep the change normalizer on this call, never on returned data.
export type Editing = (run: () => unknown) => unknown
type Settle = (next: unknown, editing: Editing) => Next
interface Pending {
  settle?: Settle
}
const EDITS = Symbol.for('@apackdev/state/answer-edits/v1')
const shared = globalThis as { [EDITS]?: WeakMap<object, Pending> }
const edits = (shared[EDITS] ??= new WeakMap<object, Pending>())

export function withEdits(key: object, raw: unknown, settle: Settle): unknown {
  const call = edits.get(key)
  if (call) call.settle ??= settle
  return raw
}

export interface Result {
  value: unknown
  refusal?: Refusal
  adapter?: Adapter
}
const ANSWERED = Symbol.for('@apackdev/state/answered')
const PREPARED = Symbol.for('@apackdev/state/prepared')

function read(source: object, keys: PropertyKey[], key: PropertyKey): unknown {
  const d = keys.includes(key) && Object.getOwnPropertyDescriptor(source, key)
  if (!d || !('value' in d)) throw new CaptureError('a result must give ' + String(key) + ' as an own value')
  return d.value
}

function inspect(history: History, value: unknown, field: string, inner = false): Result {
  if (typeof value !== 'object' || value === null || history.has(value)) return { value }
  if (isBuiltRefusal(value)) return { value, refusal: value }
  if (!inner && (isAnswered(value) || isPrepared(value))) return { value }
  let proto: object | null
  try {
    proto = Object.getPrototypeOf(value)
  } catch {
    throw invalid(field, [], 'is not plain data (non-plain object)')
  }
  try {
    let keys: (string | symbol)[] | undefined
    if (proto !== Object.prototype && proto !== null) {
      if (markedRefusal(value, proto)) return { value, refusal: value }
    } else if (!inner && !Array.isArray(value) && !ArrayBuffer.isView(value)) {
      keys = Reflect.ownKeys(value)
      const a = keys.includes(ANSWERED)
      const p = keys.includes(PREPARED)
      if (a || p) {
        if ((a && p) || read(value, keys, a ? ANSWERED : PREPARED) !== true)
          throw new CaptureError('a result must have exactly one valid control tag')
        const payload = read(value, keys, a ? 'answer' : 'input')
        const next = read(value, keys, 'next') as Next | undefined
        return { value: a ? answered(payload, next) : prepared(payload, next) }
      }
    }
    return {
      value,
      adapter: {
        head: { source: value, proto, keys },
        resolve: (source) => source,
        untracked: (run) => run(),
      },
    }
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
  if (call.settle && value.next !== undefined) {
    const next = call.settle(value.next, (edit) => {
      active(true)
      try {
        return edit()
      } finally {
        active(false)
      }
    })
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
export const payloadOf = (history: History, value: unknown): Result => inspect(history, value, 'answer', true)
