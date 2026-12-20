// Each observation finishes where the value enters the host. The only part that may wait is which
// existing copy to use. A trap can submit another input before the first observation returns.
import type { Config, Input, Kernel, Stepped, Unit } from '../contract/index.ts'
import {
  type Adapter,
  execute,
  Handover,
  type Header,
  History,
  invalidEnvelope,
  refused,
  validateEnvelope,
} from '../contract/ownership.ts'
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

/** Scheduler records can inherit their protocol fields. Only inspect the two relevant
 * descriptors, sharing a walk of the prototype chain and never reading the resource. */
export const landingOf = (
  control: { parent: Landed; adapter?: Adapter },
  resource?: { kind: 'acquire' | 'release'; defect: (error: unknown) => void },
): Landed & { readonly missingHandle?: { error: unknown } } => {
  const raw = control.parent
  let parents: Map<object, object | null> | undefined
  let inherited: Map<object, Header> | undefined
  const parentOf = (source: object): object | null => {
    parents ??= new Map()
    if (parents.has(source)) return parents.get(source)!
    // A broken prototype trap must not be retried when looking for a resource.
    parents.set(source, null)
    const next: object | null = Object.getPrototypeOf(source)
    if (next && parents.has(next)) throw new TypeError('the result has a cyclic prototype chain')
    parents.set(source, next)
    return next
  }
  const field = (name: string): unknown => {
    let source: object | null = raw
    while (source !== null) {
      const held = Object.getOwnPropertyDescriptor(source, name)
      // The envelope itself is an ancestor. Its prototypes can also appear as
      // ordinary data, so carry their observations into either success or failure.
      if (source !== raw) {
        if (!inherited) {
          inherited = new Map()
          control.adapter = new Handover({ source: raw, proto: parentOf(raw), enumeration: undefined, inherited })
        }
        let header = inherited.get(source)
        if (!header) {
          const owner = source
          header = {
            source,
            get proto() {
              return parentOf(owner)
            },
            enumeration: undefined,
            partial: new Map(),
          }
          inherited.set(source, header)
        }
        header.partial!.set(name, held)
      }
      if (held) {
        if (!('value' in held)) throw new TypeError(`the result reads ${name} through a getter`)
        return held.value
      }
      source = parentOf(source)
    }
    // A scheduler has to return the handle even when the handle itself is undefined.
    if (resource?.kind === 'acquire' && name === 'value') throw new TypeError('the result has no value field')
    return undefined
  }
  let ok: unknown
  let problem: { error: unknown } | undefined
  try {
    ok = field('ok')
    if (ok === false) return { ok, error: field('error') }
    if (ok !== true) throw new TypeError('the result does not say whether it went well')
    if (!resource) return { ok, value: field('value') }
  } catch (error) {
    if (!resource || ok === false) return { ok: false, error }
    problem = { error }
  }
  // Only an explicit failure rules out an acquisition. Recover its handle before
  // notifying anyone, even if the status was unreadable. A release has no payload.
  let value: unknown
  if (resource.kind === 'acquire') {
    try {
      value = field('value')
    } catch (error) {
      // Nothing can recover the resource. Report the leak once, even if the
      // scheduler also omitted the status. The kernel still accounts for a hold.
      return { ok: true, value: undefined, missingHandle: { error } }
    }
  }
  if (problem) resource.defect(problem.error)
  return { ok: true, value }
}

// Fill the host's private body in place to preserve the identity used for receipts and starts.
// A compound input shares one traversal and either advances both fields' histories or neither.
export const observeBody = (
  history: History,
  input: Body,
  adapter: Adapter | undefined = mirrors.direct,
  parent?: object,
): Resolve | undefined => {
  const field = (key: string, value: unknown, root = key): Resolve => {
    const read = history.observe(value, root, adapter, parent)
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
      const read = history.observe({ [key]: value, origin: input.origin }, '', adapter, parent)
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

  // Undo only this attempt. A reentrant send already has its contents, but resolving
  // its identity now would change the history that the next attempt starts from.
  retry(): void {
    if (this.active) this.current.finish(false)
  }

  finish(committed: boolean): void {
    if (!this.active) return
    this.current.finish(committed)
    this.resume()
  }
}
