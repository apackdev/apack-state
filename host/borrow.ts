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
import { whenCalled } from './landing.ts'

export interface Aborts {
  readonly signal: Cancellation
  readonly abort: () => void
}

/** One instance as far as borrowing goes: who uses it now. */
export interface Instance {
  users?: Set<Aborts>
}

/** One piece of launched work as far as borrowing goes, from its launch until what it borrowed last is given back. */
export interface Borrower<I extends Instance = Instance> {
  readonly ref: string
  readonly borrows: Borrows | undefined
  /** It was cancelled or has landed, and borrows nothing more. */
  ended?: true
  waits?: Set<Wait<I>>
  active?: Set<Aborts>
}

interface Wait<I extends Instance> {
  readonly by: Borrower<I>
  readonly name: string
  readonly bound: HoldBinding
  readonly grant: (instance: I, handle: unknown) => void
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

export interface Lender<I extends Instance> {
  readonly binding: (borrows: Borrows, name: string) => HoldBinding | undefined
  readonly standing: (slot: number) => Standing<I>
  readonly controller: () => Aborts
  /** Nothing it can see is held under the name it asked for. */
  readonly unknown: (by: Borrower<I>, message: string) => void
  /** A borrow begins, and has to be over before anything is at rest. */
  readonly began: () => void
  readonly over: (instance: I) => void
}

const refusal = (code: BorrowCode, message: string, failure?: HoldFailure): BorrowError =>
  Object.assign(new Error(message, failure && { cause: failure.cause }), {
    name: 'BorrowError',
    code,
    ...(failure && { phase: failure.phase }),
  }) as BorrowError

const OVER = 'the work was cancelled or has landed'
const ignore = (): void => {}

export const lending = <I extends Instance>(lender: Lender<I>) => {
  /** What waits for each slot to be decided. */
  const waiting = new Map<number, Set<Wait<I>>>()

  const unpark = (wait: Wait<I>): void => {
    wait.by.waits?.delete(wait)
    const { slot } = wait.bound
    const others = waiting.get(slot)
    if (others?.delete(wait) && others.size === 0) waiting.delete(slot)
  }

  const refuse = (wait: Wait<I>, code: BorrowCode, why: string, failure?: HoldFailure, expected?: boolean): void => {
    unpark(wait)
    wait.refuse(refusal(code, `cannot borrow ${wait.name}: ${why}`, failure), expected)
  }

  const park = (wait: Wait<I>): void => {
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
  const refused = (wait: Wait<I>, now: Standing<I>): boolean => {
    if (now.status === 'left') refuse(wait, 'HOLD_LEFT', 'the state that held it was left')
    else if (now.revision !== wait.bound.revision)
      refuse(wait, 'HOLD_SUPERSEDED', 'another was selected since the input of this work was')
    else if (now.status === 'failed')
      refuse(wait, 'HOLD_FAILED', `its ${now.failure.phase} failed: ${now.failure.cause.message}`, now.failure)
    else return false
    return true
  }

  /** Everything is looked at again each time, and nothing comes between the last look and the call. */
  const decide = (wait: Wait<I>): void => {
    const { by } = wait
    const now = lender.standing(wait.bound.slot)
    if (refused(wait, now)) return
    if (now.status === 'ready') {
      unpark(wait)
      wait.grant(now.instance, now.handle)
    } else if (by.active?.size) refuse(wait, 'HOLD_BUSY', 'this work would wait for it while it borrows something')
    else park(wait)
  }

  const use = <T>(by: Borrower<I>, name: string, callback: Borrowing<T>): Promise<Awaited<T>> => {
    let resolve!: (value: Awaited<T>) => void
    let reject!: (error: unknown) => void
    const given = new Promise<Awaited<T>>((yes, no) => {
      resolve = yes
      reject = no
    })
    const refuseWith: Wait<I>['refuse'] = (error, expected) => {
      // Work that is over may have stopped listening, which is no error of the program
      if (expected) void given.catch(ignore)
      reject(error)
    }
    // What is no name is not printed, since printing it could call out
    const called = typeof name === 'string' ? name : `a ${typeof name}`
    if (typeof callback !== 'function') {
      reject(new TypeError(`borrowing ${called} takes a function to call with it`))
      return given
    }
    if (by.ended) {
      refuseWith(refusal('WORK_DROPPED', `cannot borrow ${called}: ${OVER}`), true)
      return given
    }
    const bound = by.borrows && typeof name === 'string' ? lender.binding(by.borrows, name) : undefined
    if (!bound) {
      const message = `cannot borrow ${called}: this work can see no full hold of that name`
      lender.unknown(by, message)
      refuseWith(refusal('HOLD_UNKNOWN', message))
      return given
    }
    const grant = (instance: I, handle: unknown): void => {
      const loan = lender.controller()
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
      const over = (): void => {
        users.delete(loan)
        active.delete(loan)
        lender.over(instance)
      }
      whenCalled(
        () => callback(handle, { signal: loan.signal }),
        (how) => {
          over()
          // The promise it gave reads the `then` of this once more, as any would: here, where no handler runs
          if (how.ok) return resolve(how.value as Awaited<T>)
          // Aborted as its work ended, it is likely to end so, and to that work it no longer matters
          if (by.ended) void given.catch(ignore)
          reject(how.error)
        },
      )
    }
    decide({ by, name, bound, refuse: refuseWith, wake: undefined, grant })
    return given
  }

  /** It is over: what it waits for is refused, and it borrows nothing more. */
  const end = (by: Borrower<I>, code: 'WORK_DROPPED' | 'HOLD_LEFT' = 'WORK_DROPPED'): void => {
    by.ended = true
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
