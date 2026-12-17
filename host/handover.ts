// Each observation finishes where the value enters the host. The only part that may wait is which
// existing copy to use. A trap can submit another input before the first observation returns.
import type { Config, Input, Kernel, Stepped, Unit } from '../contract/index.ts'
import { type Adapter, execute, History, invalidEnvelope, refused, validateEnvelope } from '../contract/ownership.ts'
import type { Body, Landed } from './index.ts'
import { mirrors } from '../contract/mirrors.ts'

type Resolve = (history: History) => void

/** Copy the envelope itself before a busy turn can let the caller change its destination
 * or replace a field. Keep only the diagnostic if any inspection fails. */
export const envelope = (kernel: Kernel, raw: Body, reason: (error: unknown) => string): Body => {
  if (!raw || typeof raw !== 'object') return invalidEnvelope('it is not a plain object')
  try {
    const proto: unknown = Object.getPrototypeOf(raw)
    if (Array.isArray(raw) || (proto !== null && proto !== Object.prototype))
      return invalidEnvelope('it is not a plain object')
    const fields: Record<string, unknown> = Object.create(null)
    for (const key of Reflect.ownKeys(raw)) {
      if (typeof key !== 'string') continue
      const held = Object.getOwnPropertyDescriptor(raw, key)
      if (!held?.enumerable) continue
      if (!('value' in held)) return invalidEnvelope(`it reads ${key} through a getter, so it is not one input`)
      fields[key] = held.value
    }
    const issue = validateEnvelope(kernel, fields)
    return issue === undefined ? (fields as unknown as Body) : invalidEnvelope(issue)
  } catch (error) {
    return invalidEnvelope(`it could not be read: ${reason(error)}`)
  }
}

/** A scheduler supplies the outcome envelope. Inspect just its protocol fields, leaving an
 * acquired resource opaque and thrown errors to the host's specialised conversion. */
export const landingOf = (raw: Landed): Landed => {
  const field = (name: string): unknown => {
    const held = Object.getOwnPropertyDescriptor(raw, name)
    if (held && !('value' in held)) throw new TypeError(`the result reads ${name} through a getter`)
    return held?.value
  }
  try {
    const ok = field('ok')
    if (ok === true) return { ok, value: field('value') }
    if (ok === false) return { ok, error: field('error') }
    throw new TypeError('the result does not say whether it went well')
  } catch (error) {
    return { ok: false, error }
  }
}

// Fill the host's private body in place to preserve the identity used for receipts and starts.
// A compound input shares one traversal and either advances both fields' histories or neither.
export const observeBody = (
  history: History,
  input: Body,
  adapter: Adapter | undefined = mirrors.direct,
): Resolve | undefined => {
  const field = (key: string, value: unknown, root = key): Resolve => {
    const read = history.observe(value, root, adapter)
    return (h) => {
      const copy = read(h)
      Object.assign(input, { [key]: key === 'updates' && refused(copy) ? [copy] : copy })
    }
  }
  switch (input.kind) {
    case 'event':
    case 'ask': {
      const key = input.kind === 'event' ? 'event' : 'args'
      const value = input.kind === 'event' ? input.event : input.args
      if (input.origin === undefined) return field(key, value)
      const read = history.observe({ [key]: value, origin: input.origin }, '', adapter)
      return (h) => {
        const pair = read(h)
        Object.assign(input, refused(pair) ? { [key]: pair, origin: undefined } : pair)
      }
    }
    case 'start':
      return input.given === undefined ? undefined : field('given', input.given)
    case 'view':
      return field('rows', input.rows)
    case 'reported':
      return field('event', input.event)
    case 'progress':
      return field('updates', input.updates, 'progress')
    case 'settled':
    case 'acquired':
    case 'released':
      return field('outcome', input.outcome)
  }
}

/** The host keeps just the head. No waiting input or published configuration needs to pin a history. */
export class Handovers {
  private readonly kernel: Kernel
  private readonly current: History
  private active = false
  private readonly pending: (Resolve | undefined)[] = []

  constructor(kernel: Kernel) {
    this.kernel = kernel
    this.current = new History(kernel)
  }

  body(input: Body, adapter: Adapter | undefined = mirrors.direct): void {
    // Ordinary sends need no delayed assignment or compound root. Keep the private envelope as the
    // reservation key even if a trap entered a second send.
    if (!this.active && input.kind === 'event' && input.origin === undefined) {
      this.active = true
      try {
        const body: { event: typeof input.event } = input
        body.event = this.current.observe(body.event, 'event', adapter)(this.current)
      } finally {
        this.resume()
      }
    } else this.observe((history) => observeBody(history, input, adapter))
  }

  observe(read: (history: History) => Resolve | undefined): void {
    if (this.active) {
      // Reserve before inspecting. A third send can enter from the second one's trap.
      const at = this.pending.length
      this.pending.push(undefined)
      this.pending[at] = read(this.current)
      return
    }
    this.active = true
    try {
      read(this.current)?.(this.current)
    } finally {
      this.resume()
    }
  }

  private resume(): void {
    this.active = false
    if (this.pending.length === 0) return
    for (const resolve of this.pending) resolve?.(this.current)
    this.pending.length = 0
  }

  /** Bind the version after the last call out before execution. Keep it provisional through the store verdict. */
  step(config: Config, input: Input, unit: Unit): Stepped {
    this.current.begin()
    this.active = true
    return execute(this.current, this.kernel, config, input, unit, true)
  }

  finish(committed: boolean): void {
    if (!this.active) return
    this.current.finish(committed)
    this.resume()
  }
}
