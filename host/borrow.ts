// Who borrows what. The kernel says which selection each launch is bound to and what each published step makes of
// every slot. Whether a borrow is granted, waits or is refused follows from those two alone, and is decided here
// without a step. A borrow is found from its work and from its instance, never by looking through the others.
import type {
  BorrowCode,
  BorrowError,
  Borrowing,
  Borrows,
  Cancellation,
  HoldBinding,
  HoldFailure,
} from '../contract/index.ts'
import { detachError } from '../contract/ports.ts'
import { whenCalled } from './landing.ts'
import type { Timed } from './teardown.ts'

export interface Aborts {
  readonly signal: Cancellation
  readonly abort: () => void
}

/** One borrow, from just before its callback is called until what that returned has settled. */
export interface Loan extends Timed {
  readonly kind: 'loan'
  readonly name: string
  readonly user: Borrower
  readonly instance: Instance
  readonly signal: Cancellation
  readonly abort: () => void
  /** Told as it ends, once neither its work nor its instance counts it. */
  over: () => void
  /** Nobody waits for it any longer but the release of what it borrows. */
  overdue?: true
  /** Told what it failed with, once it was given up on. */
  late?: (error: unknown) => void
}

/** One instance as far as borrowing goes: who uses it now. */
export interface Instance {
  users?: Set<Loan>
}

/** One piece of launched work as far as borrowing goes, from its launch until what it borrowed last is given back. */
export interface Borrower {
  readonly work: number
  readonly ref: string
  borrows: Borrows | undefined
  /** It was cancelled or has landed, and borrows nothing more. */
  ended?: true
  waits?: Set<Wait>
  active?: Set<Loan>
  /** Of work that has landed, has what it was handed reach nothing any longer. */
  cut?: () => void
  /** Of work that was given up on, has nothing more of it say that it failed with this. Says whether something had. */
  heard?: (error: unknown) => boolean
}

interface Wait {
  readonly by: Borrower
  readonly name: string
  readonly bound: HoldBinding
  readonly grant: (instance: Instance, handle: unknown) => void
  readonly refuse: (error: Error, expected?: boolean) => void
  /** Resumes it where it was asked for. Gone once it has been, until it waits again. */
  wake: (() => void) | undefined
}

/** What a slot is, as the last step that was published left it. */
export type Standing<I extends Instance> =
  | { readonly status: 'left' }
  | { readonly status: 'pending'; readonly revision: number }
  | { readonly status: 'failed'; readonly revision: number; readonly failure: HoldFailure }
  | { readonly status: 'ready'; readonly revision: number; readonly instance: I; readonly handle: unknown }

export interface Lender<I extends Instance = Instance> {
  readonly binding: (borrows: Borrows, name: string) => HoldBinding | undefined
  readonly standing: (slot: number) => Standing<I>
  readonly controller: () => Aborts
  /** Nothing it can see is held under the name it asked for. */
  readonly unknown: (by: Borrower, message: string) => void
  /** A borrow begins, and has to be over or given up on before anything is at rest. */
  readonly began: () => void
  /** A borrow is over, and its instance has forgotten it. */
  readonly over: (loan: Loan) => void
}

const refusal = (code: BorrowCode, message: string, failure?: HoldFailure): BorrowError => {
  const error = Object.assign(new Error(message, failure && { cause: failure.cause }), {
    name: 'BorrowError',
    code,
    ...(failure && { phase: failure.phase }),
  }) as BorrowError
  // Its work can keep it for ever
  detachError(error)
  return error
}

/**
 * Calls the callback and has the borrow end before whoever asked for it is told. It is outside `lending`, so that one
 * that never settles keeps its own loan alone and nothing of who lent it.
 */
const call = <T>(
  callback: Borrowing<T>,
  handle: unknown,
  loan: Loan,
  given: Promise<Awaited<T>>,
  resolve: (value: Awaited<T>) => void,
  reject: (error: unknown) => void,
): void =>
  whenCalled(
    () => callback(handle, { signal: loan.signal }),
    (how) => {
      if (!how.ok) loan.late?.(how.error)
      ended(loan)
      // The promise it gave reads the `then` of this once more, as any would: here, where no handler runs
      if (how.ok) return resolve(how.value as Awaited<T>)
      // Aborted as its work ended, it is likely to end so, and to that work it no longer matters
      if (loan.user.ended) void given.catch(ignore)
      reject(how.error)
    },
  )

const ended = (loan: Loan): void => {
  loan.instance.users?.delete(loan)
  loan.user.active?.delete(loan)
  loan.over()
}

const loanOf = (name: string, user: Borrower, instance: Instance, controller: Aborts): Loan => ({
  kind: 'loan',
  name,
  user,
  instance,
  signal: controller.signal,
  abort: () => controller.abort(),
  over: ignore,
})

const OVER = 'the work was cancelled or has landed'
const ignore = (): void => {}

/** What work that is over is given for a borrow. It may have stopped listening, which is no error of the program. */
export const refuseUse = (name: unknown): Promise<never> => {
  const called = typeof name === 'string' ? name : `a ${typeof name}`
  const given = Promise.reject<never>(refusal('WORK_DROPPED', `cannot borrow ${called}: ${OVER}`))
  void given.catch(ignore)
  return given
}

export const lending = <I extends Instance>(lender: Lender<I>) => {
  /** What waits for each slot to be decided. */
  const waiting = new Map<number, Set<Wait>>()

  const unpark = (wait: Wait): void => {
    wait.by.waits?.delete(wait)
    const { slot } = wait.bound
    const others = waiting.get(slot)
    if (others?.delete(wait) && others.size === 0) waiting.delete(slot)
  }

  const refuse = (wait: Wait, code: BorrowCode, why: string, failure?: HoldFailure, expected?: boolean): void => {
    unpark(wait)
    wait.refuse(refusal(code, `cannot borrow ${wait.name}: ${why}`, failure), expected)
  }

  const park = (wait: Wait): void => {
    const { by, bound } = wait
    ;(by.waits ??= new Set()).add(wait)
    const others = waiting.get(bound.slot)
    if (others) others.add(wait)
    else waiting.set(bound.slot, new Set([wait]))
    // Resumed by a promise made here, so that what it calls belongs to the work and not to whoever published
    void new Promise<void>((resolve) => {
      wait.wake = resolve
    }).then(() => {
      // It may have been refused since it was woken, as where its work has ended
      if (by.waits?.has(wait)) decide(wait)
    })
  }

  /** Refuses it, where it can no longer be served. */
  const refused = (wait: Wait, now: Standing<I>): boolean => {
    if (now.status === 'left') refuse(wait, 'HOLD_LEFT', 'the state that held it was left')
    else if (now.revision !== wait.bound.revision)
      refuse(wait, 'HOLD_SUPERSEDED', 'another was selected since the input of this work was')
    else if (now.status === 'failed')
      refuse(wait, 'HOLD_FAILED', `its ${now.failure.phase} failed: ${now.failure.cause.message}`, now.failure)
    else return false
    return true
  }

  /** Everything is looked at again each time, and nothing comes between the last look and the call. */
  const decide = (wait: Wait): void => {
    const { by } = wait
    const now = lender.standing(wait.bound.slot)
    if (refused(wait, now)) return
    if (now.status === 'ready') {
      unpark(wait)
      wait.grant(now.instance, now.handle)
    } else if (by.active?.size) refuse(wait, 'HOLD_BUSY', 'this work would wait for it while it borrows something')
    else park(wait)
  }

  const use = <T>(by: Borrower, name: string, callback: Borrowing<T>): Promise<Awaited<T>> => {
    let resolve!: (value: Awaited<T>) => void
    let reject!: (error: unknown) => void
    const given = new Promise<Awaited<T>>((yes, no) => {
      resolve = yes
      reject = no
    })
    const refuseWith: Wait['refuse'] = (error, expected) => {
      // Work that is over may have stopped listening, which is no error of the program
      if (expected) void given.catch(ignore)
      reject(error)
    }
    // What is no name is not printed, since printing it could call out
    const called = typeof name === 'string' ? name : `a ${typeof name}`
    if (typeof callback !== 'function') {
      const error = new TypeError(`borrowing ${called} takes a function to call with it`)
      detachError(error)
      reject(error)
      return given
    }
    if (by.ended) return refuseUse(name)
    const bound = by.borrows && typeof name === 'string' ? lender.binding(by.borrows, name) : undefined
    if (!bound) {
      const message = `cannot borrow ${called}: this work can see no full hold of that name`
      lender.unknown(by, message)
      refuseWith(refusal('HOLD_UNKNOWN', message))
      return given
    }
    const grant = (instance: Instance, handle: unknown): void => {
      const loan = loanOf(called, by, instance, lender.controller())
      loan.over = () => lender.over(loan)
      const users = (instance.users ??= new Set())
      const active = (by.active ??= new Set())
      const first = active.size === 0
      users.add(loan)
      active.add(loan)
      lender.began()
      // What still waits could now be waiting for this. One that was woken is ready, and is looked at again. While
      // something is borrowed nothing begins to wait, so only the first of what is borrowed together finds any
      if (first) {
        for (const other of by.waits ?? []) {
          if (other.wake) refuse(other, 'HOLD_BUSY', 'this work borrows something while it would wait for it')
        }
      }
      call(callback, handle, loan, given, resolve, reject)
    }
    decide({ by, name, bound, refuse: refuseWith, wake: undefined, grant })
    return given
  }

  /** It is over: what it waits for is refused, and it borrows nothing more. */
  const end = (by: Borrower, code: 'WORK_DROPPED' | 'HOLD_LEFT' = 'WORK_DROPPED'): void => {
    by.ended = true
    by.borrows = undefined
    const why = code === 'HOLD_LEFT' ? 'the system has stopped' : OVER
    for (const wait of by.waits ?? []) refuse(wait, code, why, undefined, true)
  }

  /** Looks again at what waits for a slot a published step decided. What is ready is resumed in a turn of its own. */
  const review = (slot: number): void => {
    const now = lender.standing(slot)
    for (const wait of waiting.get(slot) ?? []) {
      if (refused(wait, now) || now.status !== 'ready') continue
      const { wake } = wait
      wait.wake = undefined
      wake?.()
    }
  }

  return { use, end, review }
}
