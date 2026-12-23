// The least a host does, so that an exemplar runs as it would in apack: it does what each output asks, and hands
// back what that brings as the next input. One input at a time, a clock moved by hand, and nothing durable.
import {
  targetOf,
  type AnyEvent,
  type BorrowCode,
  type BorrowScope,
  type Cancellation,
  type Config,
  type Data,
  type Def,
  type HoldFailure,
  type Input,
  type Kernel,
  type Outcome,
  type Output,
  type Unit,
  type Value,
} from '../contract/index.ts'

import { History, execute } from '../contract/ownership.ts'

declare const AbortController: new () => { readonly signal: Cancellation; readonly abort: () => void }

type Body = Input extends infer I ? (I extends unknown ? Omit<I, 'at'> : never) : never

export interface Host {
  readonly start: (ref: string, state: Def, given?: Data) => void
  readonly stop: (ref?: string) => void
  readonly send: <E extends AnyEvent>(to: string, event: E) => void
  /** Asks, and settles with what the ask ends with. */
  readonly ask: (to: string, name: string, args?: unknown) => Promise<Outcome>
  readonly read: (ref: string) => Value | undefined
  /** Settles once whatever was ready to go on has gone on, with what still waits left waiting. */
  readonly turn: () => Promise<void>
  /** Settles once nothing launched, acquired or released is still on its way. */
  readonly settled: () => Promise<void>
  /** Moves the clock on, expiring the timers that come due, in order. */
  readonly advance: (ms: number) => void
  /** Every output so far. */
  readonly outputs: Output[]
  readonly defects: () => string[]
  readonly idle: () => boolean
}

/** The peers a host joins: each answers what it is asked with what it gives, and one not here is unavailable. */
export type Peers = Readonly<Record<string, (name: string, args: unknown) => unknown>>

/** What a host calls when a state follows a view: returns a cleanup called on unfollow. */
export type Views = (feature: string, view: string, args: unknown, push: (rows: unknown) => void) => (() => void) | void

type Slot = Pick<Extract<Output, { kind: 'availability' }>, 'hold' | 'revision' | 'status' | 'failure'>

const refused = (code: BorrowCode, name: string, failure?: HoldFailure) =>
  Object.assign(new Error(`cannot borrow ${name}: ${code}`), { code, ...failure })

export const host = (kernel: Kernel, unit?: Unit, peers: Peers = {}, views?: Views): Host => {
  const history = new History(kernel)
  let config: Config = kernel.create()
  let now = 0
  let asked = 0
  const outputs: Output[] = []
  const signals = new Map<number, { aborted: boolean }>()
  const retiring = new Map<number, InstanceType<typeof AbortController>>()
  const queued = new Set<number>()
  /** What each slot was last said to be, by the first hold in it. */
  const slots = new Map<number, Slot>()
  /** Who borrows each hold, each by what settles as its borrow is over, with how it is told to stop. */
  const users = new Map<number, Map<Promise<void>, () => void>>()
  /** What each hold is given back after, where its exit says so before its release does. */
  const behind = new Map<number, number>()
  /** When each hold that is to be given back is free to be: nobody borrows it, nor what is given back before it. */
  const free = new Map<number, Promise<void>>()
  /** How each piece of work has what it borrows stopped. */
  const stops = new Map<number, () => void>()
  /** Each borrow that waits, as a way to look again. */
  let waiting: (() => void)[] = []
  const held = new Map<number, unknown>()
  const timers = new Map<number, number>()
  const follows = new Map<number, () => void>()
  const askers = new Map<string, (outcome: Outcome) => void>()
  /** What each asker is handed of what the work answering it reports, where it asked to be. */
  const hearing = new Map<string, (updates: readonly unknown[]) => void>()
  const flying = new Set<Promise<void>>()

  const makePlainContainer = (value: object): object | undefined => {
    if (ArrayBuffer.isView(value)) return undefined
    const proto: unknown = Object.getPrototypeOf(value)
    if (Array.isArray(value)) {
      if (proto !== Array.prototype) return undefined
      const lengthDesc = Object.getOwnPropertyDescriptor(value, 'length')
      const len: unknown = lengthDesc !== undefined && 'value' in lengthDesc ? lengthDesc.value : undefined
      if (typeof len !== 'number' || !Number.isInteger(len) || len < 0 || len > 0xffffffff) return undefined
      const arr: unknown[] = []
      arr.length = len
      return arr
    }
    if (proto === null) return Object.create(null) as object
    if (proto === Object.prototype) return {}
    return undefined
  }

  const clonePlainAcyclic = (
    root: unknown,
  ): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
    if (typeof root === 'function') return { ok: false }
    if (typeof root !== 'object' || root === null) return { ok: true, value: root }
    try {
      const rootClone = makePlainContainer(root)
      if (rootClone === undefined) return { ok: false }
      const seen = new Map<object, object>([[root, rootClone]])
      const onStack = new Set<object>([root])
      const open: {
        readonly value: object
        readonly clone: object
        readonly keys: readonly PropertyKey[]
        next: number
      }[] = [{ value: root, clone: rootClone, keys: Reflect.ownKeys(root), next: 0 }]
      while (open.length > 0) {
        const top = open[open.length - 1]!
        if (top.next === top.keys.length) {
          open.pop()
          onStack.delete(top.value)
          continue
        }
        const key = top.keys[top.next++]!
        const desc = Object.getOwnPropertyDescriptor(top.value, key)
        if (desc === undefined) continue
        if (!('value' in desc)) return { ok: false }
        const inner: unknown = desc.value
        if (typeof inner === 'function') return { ok: false }
        let copied: unknown
        if (typeof inner !== 'object' || inner === null) {
          copied = inner
        } else if (onStack.has(inner)) {
          return { ok: false }
        } else {
          const existing = seen.get(inner)
          if (existing !== undefined) {
            copied = existing
          } else {
            const innerClone = makePlainContainer(inner)
            if (innerClone === undefined) return { ok: false }
            seen.set(inner, innerClone)
            onStack.add(inner)
            open.push({ value: inner, clone: innerClone, keys: Reflect.ownKeys(inner), next: 0 })
            copied = innerClone
          }
        }
        if (Array.isArray(top.clone) && key === 'length') continue
        Object.defineProperty(top.clone, key, {
          value: copied,
          writable: true,
          enumerable: Boolean(desc.enumerable),
          configurable: true,
        })
      }
      return { ok: true, value: rootClone }
    } catch {
      return { ok: false }
    }
  }

  const isErrorLike = (value: unknown): value is Error => {
    if (typeof value !== 'object' || value === null) return false
    try {
      let proto: unknown = Object.getPrototypeOf(value)
      for (let depth = 0; typeof proto === 'object' && proto !== null && depth < 64; depth++) {
        if (proto === Error.prototype) return true
        const name = Object.getOwnPropertyDescriptor(proto, 'name')
        const message = Object.getOwnPropertyDescriptor(proto, 'message')
        if (
          name !== undefined &&
          'value' in name &&
          name.value === 'Error' &&
          message !== undefined &&
          'value' in message &&
          message.value === ''
        ) {
          return true
        }
        proto = Object.getPrototypeOf(proto)
      }
    } catch {
      return false
    }
    return false
  }

  const safeText = (value: unknown): string => {
    try {
      return String(value)
    } catch {
      try {
        return Object.prototype.toString.call(value)
      } catch {
        return '[unprintable]'
      }
    }
  }

  const normaliseError = (
    thrown: unknown,
    seen = new Set<object>(),
    depth = 0,
  ): { readonly plain: unknown; readonly message: string } => {
    if (isErrorLike(thrown)) {
      if (seen.has(thrown)) return { plain: { name: 'Thrown', message: '[Circular]' }, message: '[Circular]' }
      if (depth >= 16) {
        const message = safeText(thrown)
        return { plain: { name: 'Thrown', message }, message }
      }
      seen.add(thrown)
      try {
        let name = 'Error'
        let message = ''
        let hasStringMessage = false
        let hasRawMessage = false
        let rawMessage: unknown
        let code: string | number | undefined
        let hasCause = false
        let rawCause: unknown
        try {
          const rawName: unknown = thrown.name
          if (typeof rawName === 'string') name = rawName
        } catch {
          // ignore throwing name getter
        }
        try {
          rawMessage = thrown.message
          if (typeof rawMessage === 'string') {
            message = rawMessage
            hasStringMessage = true
          } else if (rawMessage !== undefined) {
            hasRawMessage = true
          }
        } catch {
          // ignore throwing message getter
        }
        try {
          const c: unknown = (thrown as { readonly code?: unknown }).code
          if (typeof c === 'string' || typeof c === 'number') code = c
        } catch {
          // ignore throwing code getter
        }
        try {
          rawCause = (thrown as { readonly cause?: unknown }).cause
          if (rawCause !== undefined) hasCause = true
        } catch {
          // ignore throwing cause getter
        }
        let summary: string
        if (hasStringMessage) {
          summary = message
        } else if (hasRawMessage) {
          const text =
            typeof rawMessage === 'object' && rawMessage !== null && seen.has(rawMessage)
              ? '[Circular]'
              : safeText(rawMessage)
          summary = name === '' ? text : text === '' ? name : `${name}: ${text}`
        } else {
          summary = name
        }
        const plain = {
          name,
          message,
          ...(code === undefined ? {} : { code }),
          ...(hasCause ? { cause: normaliseError(rawCause, seen, depth + 1).plain } : {}),
        }
        try {
          // Native stack formatting can run other getters again. Keep the failure as captured above.
          const stack: unknown = thrown.stack
          if (typeof stack === 'string') return { plain: { ...plain, stack }, message: summary }
        } catch {
          // The rest of the failure is still usable.
        }
        return { plain, message: summary }
      } finally {
        seen.delete(thrown)
      }
    }
    const cloned = clonePlainAcyclic(thrown)
    if (cloned.ok) return { plain: cloned.value, message: safeText(cloned.value) }
    const message = safeText(thrown)
    return { plain: { name: 'Thrown', message }, message }
  }

  const failed = (error: unknown) => {
    const { plain, message } = normaliseError(error)
    return {
      ok: false,
      failure: {
        kind: 'failed',
        message,
        error: plain,
      },
    } as const
  }

  /** Runs `job` later, and takes what it gives or throws as an input. */
  const later = (job: () => unknown, then: (value: unknown) => Body, otherwise: (error: unknown) => Body): void => {
    const flight: Promise<void> = Promise.resolve()
      .then(job)
      .then(
        (value) => step(then(value)),
        (error: unknown) => step(otherwise(error)),
      )
      .finally(() => flying.delete(flight))
    flying.add(flight)
  }

  /** Lets each borrow that waits look again at what it waits for. */
  const look = (): void => {
    const again = waiting
    waiting = []
    for (const resume of again) resume()
  }

  const retire = (hold: number): void => {
    retiring.get(hold)?.abort()
    for (const stop of users.get(hold)?.values() ?? []) stop()
  }

  /** A hold that never changes is left where it is aborted or released, with nothing more said. */
  const ends = (hold: number): void => {
    const slot = slots.get(hold)
    if (slot?.revision === 1) slots.set(hold, { ...slot, status: 'left' })
  }

  const act = (output: Output): void => {
    switch (output.kind) {
      case 'launch': {
        const signal = { aborted: false }
        signals.set(output.work, signal)
        const { borrows } = output
        const borrowed = new Set<() => void>()
        let landed = false
        const land = <T>(value: T): T => {
          landed = true
          stops.delete(output.work)
          for (const stop of borrowed) stop()
          look()
          return value
        }
        stops.set(output.work, () => {
          for (const stop of borrowed) stop()
        })
        const use = async <T>(
          name: string,
          callback: (held: unknown, scope: BorrowScope) => T,
        ): Promise<Awaited<T>> => {
          const bound = borrows && kernel.binding(borrows, name)
          for (;;) {
            if (signal.aborted || landed) throw refused('WORK_DROPPED', name)
            if (!bound) throw refused('HOLD_UNKNOWN', name)
            const now = slots.get(bound.slot)
            if (!now || now.status === 'left') throw refused('HOLD_LEFT', name)
            if (now.revision !== bound.revision) throw refused('HOLD_SUPERSEDED', name)
            if (now.status === 'failed') throw refused('HOLD_FAILED', name, now.failure)
            if (now.status === 'ready') {
              const controller = new AbortController()
              const stop = () => controller.abort()
              // Counted before it is called, since what it calls may retire what it is lent
              let over!: () => void
              const using = new Promise<void>((resolve) => (over = resolve))
              const others = users.get(now.hold) ?? new Map<Promise<void>, () => void>()
              users.set(now.hold, others.set(using, stop))
              borrowed.add(stop)
              look()
              try {
                return await callback(held.get(now.hold), { signal: controller.signal })
              } finally {
                over()
                others.delete(using)
                borrowed.delete(stop)
              }
            }
            if (borrowed.size > 0) throw refused('HOLD_BUSY', name)
            await new Promise<void>((resolve) => waiting.push(resolve))
          }
        }
        later(
          () =>
            output.fn(output.input, {
              signal,
              use,
              defect: (error) =>
                void outputs.push({
                  kind: 'defect',
                  ref: output.ref,
                  message: `the work of ${output.ref} failed outside its outcome: ${error instanceof Error ? error.message : String(error)}`,
                }),
              progress: (update) => step({ kind: 'progress', work: output.work, updates: [update] }),
              ask: (to, name, args, progress) => {
                // Read once, as the system's host reads it: a peer first, then a root, each text, or the work fails
                const target = typeof to === 'string' ? to : targetOf(to)
                if (target === undefined) {
                  throw new Error(`work ${output.work}: what it asked is neither a name, a peer nor a root`)
                }
                return new Promise((resolve) => {
                  // A peer this host does not join is one nothing asks
                  if (typeof target !== 'string' && 'peer' in target) {
                    const peer = Object.hasOwn(peers, target.peer) ? peers[target.peer] : undefined
                    if (peer !== undefined) return resolve({ ok: true, value: peer(name, args) })
                    const message = `${target.peer} is a peer nothing asks`
                    return resolve({ ok: false, failure: { kind: 'unavailable', message } })
                  }
                  const from = `asker ${++asked}`
                  askers.set(from, resolve)
                  if (progress !== undefined) hearing.set(from, progress)
                  // A state an input started, asked so, is asked at its address, and answered only if one runs there
                  if (typeof target !== 'string') {
                    return step({ kind: 'ask', to: target.root, root: true, name, args, from, by: output.work })
                  }
                  step({ kind: 'ask', to: target, name, args, from, by: output.work })
                })
              },
            }),
          (value) => land({ kind: 'settled', work: output.work, outcome: { ok: true, value } }),
          (error) => land({ kind: 'settled', work: output.work, outcome: failed(error) }),
        )
        break
      }
      case 'acquire':
      case 'update': {
        const { hold } = output
        const acquire = output.kind === 'acquire'
        const id = acquire ? hold : output.operation
        if (acquire) {
          retiring.set(hold, new AbortController())
          // One that never changes is pending from here, and one that does is said to be
          if (!slots.has(hold)) slots.set(hold, { hold, revision: 1, status: 'pending' })
        }
        const signal = { aborted: false }
        signals.set(id, signal)
        queued.add(id)
        const landing = acquire
          ? ({ kind: 'acquired', hold } as const)
          : ({ kind: 'updated', hold, operation: id } as const)
        let skipped = false
        later(
          () => {
            queued.delete(id)
            if (signal.aborted) {
              skipped = true
              return
            }
            if (acquire) {
              const report = (event: AnyEvent) => {
                if (retiring.get(hold)?.signal.aborted === false) step({ kind: 'reported', hold, event })
              }
              return output.fn(output.input, { signal, retiring: retiring.get(hold)!.signal, report })
            }
            const report = (event: AnyEvent) => {
              if (signals.has(id) && !signal.aborted) step({ kind: 'reported', hold, event, operation: id })
            }
            return output.fn(held.get(hold), output.input, { signal, report })
          },
          (value) => {
            signals.delete(id)
            if (skipped) {
              if (acquire) retiring.delete(hold)
              return { ...landing, outcome: failed('skipped'), skipped: true }
            }
            if (acquire) held.set(hold, value)
            return { ...landing, outcome: { ok: true } }
          },
          (error) => {
            signals.delete(id)
            if (acquire) retiring.delete(hold)
            return { ...landing, outcome: failed(error) }
          },
        )
        break
      }
      case 'availability': {
        const { hold, supersede } = output
        slots.set(output.slot, output)
        if (output.after !== undefined) behind.set(hold, output.after)
        if (output.retiring) retire(hold)
        if (supersede !== undefined && (supersede !== hold || queued.has(hold))) {
          const signal = signals.get(supersede)
          if (signal) signal.aborted = true
        }
        break
      }
      case 'release': {
        const { hold } = output
        ends(hold)
        retire(hold)
        const after = output.after ?? behind.get(hold)
        const ready = (async () => {
          if (after !== undefined) await free.get(after)
          await Promise.all(users.get(hold)?.keys() ?? [])
        })()
        free.set(hold, ready)
        later(
          async () => {
            await ready
            const value = held.get(hold)
            for (const kept of [held, retiring, users]) kept.delete(hold)
            return output.fn(value)
          },
          () => ({ kind: 'released', hold: output.hold, outcome: { ok: true } }),
          (error) => ({ kind: 'released', hold: output.hold, outcome: failed(error) }),
        )
        break
      }
      case 'abort': {
        ends(output.id)
        retire(output.id)
        const signal = signals.get(output.id)
        if (signal !== undefined) signal.aborted = true
        stops.get(output.id)?.()
        break
      }
      case 'timer':
        timers.set(output.timer, now + output.after)
        break
      case 'untimer':
        timers.delete(output.timer)
        break
      case 'follow': {
        if (views !== undefined) {
          const id = output.follow
          let unfollowed = false
          let stop: (() => void) | undefined
          follows.set(id, () => {
            if (unfollowed) return
            unfollowed = true
            stop?.()
          })
          stop =
            views(output.feature, output.view, output.args, (rows) => {
              if (!unfollowed) step({ kind: 'view', follow: id, rows })
            }) ?? undefined
          if (unfollowed) {
            follows.delete(id)
            stop?.()
          }
        }
        break
      }
      case 'unfollow': {
        follows.get(output.follow)?.()
        follows.delete(output.follow)
        break
      }
      case 'answer':
        askers.get(output.to)?.(output.outcome)
        askers.delete(output.to)
        hearing.delete(output.to)
        break
      case 'progress': {
        const hear = hearing.get(output.to)
        // Heard once this step's outputs are done, as an input of its own would be
        if (hear !== undefined) void Promise.resolve().then(() => hear(output.updates))
        break
      }
      default:
        break
    }
  }

  const step = (input: Body): void => {
    const stepped = execute(history, kernel, config, { ...input, at: now } as Input, unit)
    config = stepped.config
    outputs.push(...stepped.outputs)
    for (const output of stepped.outputs) act(output)
    look()
  }

  return {
    start: (ref, state, given) =>
      step(given === undefined ? { kind: 'start', ref, state } : { kind: 'start', ref, state, given }),
    stop: (ref) => step(ref === undefined ? { kind: 'stop' } : { kind: 'stop', ref }),
    send: (to, event) => step({ kind: 'event', to, event }),
    ask: (to, name, args) =>
      new Promise((resolve) => {
        const from = `asker ${++asked}`
        askers.set(from, resolve)
        step({ kind: 'ask', to, name, args, from })
      }),
    read: (ref) => kernel.read(config, ref),
    turn: async () => {
      for (let turns = 0; turns < 16; turns++) await Promise.resolve()
    },
    settled: async () => {
      while (flying.size > 0) await Promise.all(flying)
    },
    advance: (ms) => {
      const until = now + ms
      for (;;) {
        const due = [...timers].filter(([, at]) => at <= until).sort((a, b) => a[1] - b[1] || a[0] - b[0])[0]
        if (due === undefined) break
        timers.delete(due[0])
        now = due[1]
        step({ kind: 'expired', timer: due[0] })
      }
      now = until
    },
    outputs,
    defects: () => outputs.flatMap((output) => (output.kind === 'defect' ? [output.message] : [])),
    idle: () => kernel.idle(config),
  }
}
