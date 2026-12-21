// The host owns the adapter's actual result. The port can delay invocation and
// acknowledge that result, but never supplies a handle or decides success.
import { outsideHandler } from '../contract/change.ts'
import { adopt, inspectThenable } from '../contract/work.ts'
import { landingOf } from './handover.ts'
import type { Calls, Landed } from './index.ts'

export interface ResourceCall {
  start: () => void
  skip: () => void
  takeOver: () => void
}

// The simulator can inject an adapter throw at entry and observe whether a
// queued job was skipped. Neither the receipt nor the handle escapes here.
export interface Simulation {
  begin?: (kind: 'acquire' | 'release') => Error | undefined
  ended?: (kind: 'acquire' | 'release', success: boolean) => void
}
const simulations = new WeakMap<() => unknown, Simulation>()
export function simulateResource(job: () => unknown): Simulation | undefined {
  return simulations.get(job)
}

export function resourceCall(
  kind: 'acquire' | 'release',
  id: number,
  dispatch: Calls | undefined,
  simulation: Simulation,
  adapter: (() => unknown) | undefined,
  closed: () => boolean,
  abort: () => void,
  finish: ((actual: Landed, confirmed: () => boolean) => void) | undefined,
  fault: (error: unknown, threw: boolean) => void,
): ResourceCall {
  const receipt = Symbol()
  let started = false
  let actual: Landed | undefined
  let takeover = false
  let ended = false
  let broken = false
  let direct = false

  function complete(confirm?: () => boolean) {
    if (ended || !actual || (!confirm && !takeover)) return
    ended = true
    // A scheduler can retain either callback long after the operation.
    const value = actual
    const done = finish!
    actual = undefined
    adapter = undefined
    finish = undefined
    simulation.ended?.(kind, value.ok)
    done(value, confirm ?? (() => direct || (!broken && started)))
  }

  function settle(result: Landed) {
    actual = result
    complete()
    return receipt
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
      if (read.kind === 'threw') return settle({ ok: false, error: read.error })
      // Only the receipt travels through promise resolution. Install both
      // observers now, even if the port throws as soon as the job returns.
      return new Promise<symbol>((resolve) => {
        const success = outsideHandler((value: unknown) => resolve(settle({ ok: true, value })))
        const failure = outsideHandler((error: unknown) => resolve(settle({ ok: false, error })))
        if (read.fn === Promise.prototype.then) {
          try {
            Reflect.apply(read.fn, read.target, [success, failure])
          } catch (error) {
            failure(error)
          }
        } else {
          const later = (run: () => void) => {
            void Promise.resolve().then(run)
          }
          later(() => adopt(read.target, read.fn, success, failure, undefined, later))
        }
      })
    } catch (error) {
      return settle({ ok: false, error })
    }
  })

  const job = outsideHandler(() => {
    if (started || ended || takeover || closed()) return
    return enter()
  })

  function skip() {
    if (kind !== 'acquire' || started || ended) return
    takeover = true
    settle({ ok: false, error: 'acquire skipped' })
  }

  function takeOver() {
    if (ended) return
    takeover = true
    if (started) complete()
    else if (kind === 'release') {
      direct = true
      enter()
    } else skip()
  }

  function fail(error: unknown, threw: boolean) {
    if (broken) return
    broken = true
    // Revoke the scheduler's entry before calling a single listener.
    if (!ended) {
      takeover = true
      if (kind === 'acquire' && started) abort()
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
      if (kind === 'acquire') abort()
      fail(result.ok ? new Error('invalid receipt') : result.error, false)
      return false
    })
  })

  const start = outsideHandler(() => {
    if (closed()) return takeOver()
    if (dispatch) {
      simulations.set(job, simulation)
      try {
        dispatch(kind, id, job, landed)
      } catch (error) {
        fail(error, true)
      }
    } else {
      const result = job()
      void Promise.resolve(result).then((value) => landed({ ok: true, value }))
    }
  })

  return { start, skip, takeOver }
}
