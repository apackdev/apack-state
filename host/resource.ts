// The host owns the adapter's actual result. The port can delay invocation and
// acknowledge that result, but never supplies a handle or decides success.
import { outsideHandler } from '../contract/change.ts'
import type { Settled } from '../contract/index.ts'
import { adopt, inspectThenable, unobservedHold } from '../contract/work.ts'
import { landingOf } from './handover.ts'
import type { Invocation } from './resource-context.ts'
import type { Calls, Landed } from './index.ts'

type ResourceResult = Extract<Landed, { ok: true }> | Extract<Settled, { ok: false }>

export type ResourceKind = 'acquire' | 'update' | 'release'
export interface ResourceCall {
  readonly kind: ResourceKind
  readonly id: number
  start: () => void
  skip: () => void
  takeOver: () => void
  /** Whether the adapter was called and has not settled, whatever the scheduler has said of it. */
  running: () => boolean
  /** Whether how it settled is being read, which can call out. It ends as that returns, and is not to be given up on. */
  settling: () => boolean
  /**
   * Nobody waits for it any longer: `late` is told how it settles, if it does, and whether that could be read. It
   * keeps nothing of what waited.
   */
  abandon: (late: Late) => void
}
export type Late = (result: Landed, unreadable: boolean) => void

// The simulator can inject an adapter throw at entry and observe whether a
// queued job was skipped. Neither the receipt nor the handle escapes here.
export interface Simulation {
  begin?: (kind: ResourceKind) => Error | undefined
  ended?: (kind: ResourceKind, success: boolean) => void
}
const simulations = new WeakMap<() => unknown, Simulation>()
export function simulateResource(job: () => unknown): Simulation | undefined {
  return simulations.get(job)
}

// A scheduler may retain both callbacks indefinitely. Give them a separate
// scope so disarming them releases the entire operation, including its host.
function scheduled(invoke: (() => unknown) | undefined, accept: ((packet: Landed) => void) | undefined) {
  const job = () => invoke?.()
  const landed = (packet: Landed) => accept?.(packet)
  const detach = () => {
    invoke = undefined
    accept = undefined
  }
  return { job, landed, detach }
}

export function resourceCall(
  kind: ResourceKind,
  invocation: Invocation,
  dispatch: Calls | undefined,
  simulation: Simulation,
  adapter: (() => unknown) | undefined,
  closed: () => boolean,
  abort: () => void,
  capture:
    | ((result: Extract<Landed, { ok: false }>, unobserved: boolean) => Extract<Settled, { ok: false }>)
    | undefined,
  finish: ((actual: ResourceResult, confirmed: () => boolean, skipped: boolean) => void) | undefined,
  fault: (error: unknown, threw: boolean) => void,
  endReports?: () => void,
): ResourceCall {
  const receipt = Symbol()
  const { hold, id } = invocation
  let started = false
  let settling = false
  let actual: ResourceResult | undefined
  let unobserved = false
  let takeover = false
  let ended = false
  let broken = false
  let direct = false
  let detach: (() => void) | undefined
  let late: Late | undefined

  function complete(confirm?: () => boolean) {
    if (ended || !actual || (!confirm && !takeover)) return
    ended = true
    detach?.()
    const value = actual
    const done = finish!
    actual = undefined
    adapter = undefined
    finish = undefined
    simulation.ended?.(kind, value.ok)
    done(value, confirm ?? (() => direct || !broken), !started)
  }

  function settle(result: Landed) {
    // Formatting a failure can reenter through its getters. End reports first
    // and keep the normalized failure private until its receipt is acknowledged.
    invocation.end()
    if (late) {
      const tell = late
      late = undefined
      simulation.ended?.(kind, result.ok)
      tell(result, unobserved)
      return receipt
    }
    settling = true
    endReports?.()
    actual = result.ok ? result : invocation.immediate(() => capture!(result, unobserved))
    settling = false
    complete()
    return receipt
  }

  // Only an explicit rejection (or a throw by the adapter itself) establishes
  // failure. An observer can throw before it attaches to a still-running call,
  // including a bound or foreign promise. Never infer settlement from its identity.
  function unreadable(cause: unknown) {
    if (kind === 'release') return cause
    unobserved = true
    const risk = kind === 'update' ? ', handle may still be in use and cannot be released' : ''
    return unobservedHold(`unreadable ${kind} result for hold ${hold}${risk}`, cause)
  }

  const enter = outsideHandler(() => {
    started = true
    const invoke = adapter!
    adapter = undefined
    try {
      const injected = simulation.begin?.(kind)
      if (injected) throw injected
      const read = inspectThenable(invoke())
      if (read.kind === 'value') return settle({ ok: true, value: read.value })
      if (read.kind === 'threw') return settle({ ok: false, error: unreadable(read.error) })
      // Only the receipt travels through promise resolution. Install both
      // observers now, even if the port throws as soon as the job returns.
      return new Promise<symbol>((resolve) => {
        const success = outsideHandler((value: unknown) => resolve(settle({ ok: true, value })))
        const failure = outsideHandler((error: unknown) => resolve(settle({ ok: false, error })))
        // Attach the intrinsic immediately. Custom thenables run in a separate
        // promise job. Both paths use the same uncertainty rule.
        if (read.fn === Promise.prototype.then) {
          try {
            Reflect.apply(read.fn, read.target, [success, failure])
          } catch (error) {
            failure(unreadable(error))
          }
        } else {
          // A resolver can be called from a different task. Both the next
          // getter (now) and the then method (later) belong to this call.
          const later = (run: () => void) => {
            void Promise.resolve().then(() => invocation.run(run))
          }
          later(() => adopt(read.target, read.fn, success, failure, undefined, later, unreadable, invocation))
        }
      })
    } catch (error) {
      return settle({ ok: false, error })
    }
  })

  const job = outsideHandler(() => {
    if (started || ended || takeover || closed()) return
    // Include adoption of a custom thenable. The token expires at actual
    // settlement, even if the scheduler still holds the acknowledgement.
    return invocation.run(enter)
  })

  function skip() {
    if (kind === 'release' || started || ended) return
    takeover = true
    settle({ ok: false, error: kind + ' skipped' })
  }

  function takeOver() {
    if (ended) return
    takeover = true
    if (started) complete()
    else if (kind === 'release') {
      direct = true
      invocation.run(enter)
    } else skip()
  }

  const running = () => started && !settling && !actual && !ended

  function abandon(then: Late) {
    late = then
    ended = true
    // A call that never settles keeps this scope. Leave nothing in it that leads back to the host.
    adapter = undefined
    finish = undefined
    capture = undefined
    endReports = undefined
    closed = () => true
    abort = fault = () => {}
  }

  function fail(error: unknown, threw: boolean) {
    if (broken) return
    broken = true
    // Revoke the scheduler's entry before calling a single listener.
    if (!ended) {
      takeover = true
      if (kind !== 'release' && started) invocation.immediate(abort)
      takeOver()
    }
    fault(error, threw)
  }

  const landed = outsideHandler((packet: Landed) => {
    if (takeover || ended) return
    if (!actual) return fail(new Error('early receipt'), false)
    // Inspect only inside the host's reservation. A descriptor trap may send
    // another event, or even call landed() again, before inspection finishes.
    complete(() => {
      const result = landingOf({ parent: packet })
      if (result.ok && result.value === receipt) return true
      if (kind !== 'release') invocation.immediate(abort)
      fail(result.ok ? new Error('invalid receipt') : result.error, false)
      return false
    })
  })

  const start = outsideHandler(() => {
    if (closed()) return takeOver()
    if (dispatch) {
      const callbacks = scheduled(job, landed)
      const task = outsideHandler(callbacks.job)
      detach = () => {
        simulations.delete(task)
        callbacks.detach()
      }
      simulations.set(task, simulation)
      try {
        dispatch(kind, hold, task, outsideHandler(callbacks.landed))
      } catch (error) {
        fail(error, true)
      }
    } else {
      const result = job()
      void Promise.resolve(result).then((value) => landed({ ok: true, value }))
    }
  })

  return { kind, id, start, skip, takeOver, running, settling: () => settling, abandon }
}
