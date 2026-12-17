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
  type Refusal,
} from './index.ts'
import { CaptureError, failedRead, invalid, type Adapter, type History } from './ownership.ts'

interface Pending {
  raw: object
  settle: (next: unknown) => Next
}
const EDITS = Symbol.for('@apackdev/state/answer-edits/v1')
const shared = globalThis as { [EDITS]?: WeakMap<object, Pending> }
const edits = (shared[EDITS] ??= new WeakMap<object, Pending>())

// A one-call token passes through scope decorators. Never mark caller data or
// use a handler's identity to infer which definition supplied the edit.
export function withEdits(raw: unknown, settle: Pending['settle']): unknown {
  if (typeof raw !== 'object' || raw === null) return raw
  const token = {}
  edits.set(token, { raw, settle })
  return token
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

export type FinishResult = (raw: unknown, field: 'answer' | 'prepared') => Result

export function resultOf(history: History, raw: unknown, field: 'answer' | 'prepared', editing: () => void): Result {
  const pending = typeof raw === 'object' && raw !== null ? edits.get(raw) : undefined
  const result = inspect(history, pending?.raw ?? raw, field)
  const { value } = result
  if (!isAnswered(value) && !isPrepared(value)) return result
  const settle = pending?.settle
  if (settle && value.next !== undefined) {
    editing()
    const next = settle(value.next)
    result.value = isAnswered(value) ? answered(value.answer, next) : prepared(value.input, next)
  }
  return result
}

// Inside answered(), only a refusal is special. Otherwise the answer is data.
export const payloadOf = (history: History, value: unknown): Result => inspect(history, value, 'answer', true)
