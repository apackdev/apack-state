// What a system told to end has to end by. One deadline is shared by everything told at once, and each is given the
// earliest that applies to it. Nothing here knows what it counts: a host says when a thing was told to end and when it
// has, and is given back those whose time has come.

/** How long a system waits for what it told to end. */
export interface TeardownOptions {
  /**
   * The most, in ms, that a stop or a drain waits for cleanup from the moment it is asked for, and that anything dropped
   * or given back without one is waited for from the step that lets it go. What has not ended by then is reported and
   * no longer waited for. Default `10_000`. With `0` nothing is waited for that has not ended at once.
   */
  readonly timeoutMs?: number
  /**
   * How long, in ms, a borrower is waited for after what it borrows is to be given back, before it is reported. It is
   * waited for still, up to `timeoutMs`. Default `1_000`.
   */
  readonly borrowGraceMs?: number
}

/** A limit on one stop or one drain. */
export interface StopOptions {
  /** The most, in ms, that it waits for cleanup. It can only shorten `teardown.timeoutMs`. */
  readonly withinMs?: number
}

/** What `name` was given, where that is options at all: a number given for them would mean the default in silence. */
const optionsOf = <T extends object>(name: string, value: T | undefined): Partial<T> => {
  if (value === undefined) return {}
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value
  const what = value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value
  throw new TypeError(`${name} is ${what}, and must be an object`)
}

const duration = (name: string, value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  throw new TypeError(
    `${name} is ${typeof value === 'number' ? value : typeof value}, and must be a finite number of ms from 0`,
  )
}

export const teardownOf = (given: TeardownOptions | undefined): Required<TeardownOptions> => {
  const { timeoutMs = 10_000, borrowGraceMs = 1_000 } = optionsOf('teardown', given)
  return {
    timeoutMs: duration('teardown.timeoutMs', timeoutMs),
    borrowGraceMs: duration('teardown.borrowGraceMs', borrowGraceMs),
  }
}

/** The limit one stop or one drain has, or a throw for one that is none. */
export const limitOf = (options: StopOptions | undefined, timeoutMs: number): number => {
  const { withinMs } = optionsOf('the limit of a stop or a drain', options)
  return withinMs === undefined ? timeoutMs : Math.min(duration('withinMs', withinMs), timeoutMs)
}

/** When something has to have ended, and the limit that gave it that. At `Infinity` where no clock could say when. */
export interface Deadline {
  readonly at: number
  readonly ms: number
}

/** One timer, for all that have to end by then. */
interface Due<T> {
  readonly at: number
  readonly on: Set<T>
  cancel?: (() => void) | undefined
}

/** Something that can be told to end. */
export interface Timed {
  /** The earliest that was given to it, until it has ended. */
  until?: Deadline
  /** The timer it waits on, until that has fired. */
  due?: Due<Timed>
  /** Its time has come, whatever a clock says, and it has not ended. */
  past?: true
}

export interface Deadlines<T extends Timed> {
  /** Has it end by then, where it has not to end sooner already. */
  readonly give: (one: T, deadline: Deadline) => void
  /** Its time has come and something more was begun for it: whether that ended at once is looked at in a turn. */
  readonly again: (one: T) => void
  /** It has ended. */
  readonly over: (one: T) => void
  /** Whether its time has come, though its timer may be late. */
  readonly passed: (one: T) => boolean
  /** Whether anything can have longer than until `at`. Where it says not, nothing has. */
  readonly longer: (at: number) => boolean
}

export const deadlines = <T extends Timed>(
  /** What the clock says, or nothing where it could not. */
  elapsed: () => number | undefined,
  /** Runs something once in so many ms, and gives a way to take that back, or nothing where it could not. */
  timer: (ms: number, run: () => void) => (() => void) | undefined,
  /** The time of all of these has come, in the order each was told. */
  come: (those: readonly T[]) => void,
): Deadlines<T> => {
  const dues = new Map<number, Due<T>>()
  /** No deadline given so far was later. */
  let latest = -Infinity
  /** What is looked at once more has a timer apart from the deadlines, as one of those can fire in the same turn. */
  let looks: Due<T> | undefined

  const forget = (due: Due<T>): void => {
    if (looks === due) looks = undefined
    else dues.delete(due.at)
  }

  const leave = (one: T): void => {
    const { due } = one
    if (!due) return
    delete one.due
    due.on.delete(one)
    if (due.on.size > 0) return
    forget(due as Due<T>)
    due.cancel?.()
  }

  const wait = (one: T, due: Due<T>): void => {
    one.due = due
    due.on.add(one)
  }

  const begin = (due: Due<T>, ms: number): void => {
    const cancel = timer(ms, () => {
      const those = [...due.on]
      forget(due)
      due.on.clear()
      for (const each of those) {
        each.past = true
        delete each.due
      }
      come(those)
    })
    // It can have fired before it gave a way to take it back, or a clock called in and all that waited on it has ended
    if (due.on.size === 0) return cancel?.()
    due.cancel = cancel
    if (cancel) return
    // Nothing will say when their time has come, so they have as long as they take until something gives them less
    latest = Infinity
    for (const one of due.on) {
      delete one.until
      leave(one)
    }
  }

  return {
    give: (one, deadline) => {
      if (deadline.at === Infinity) latest = Infinity
      if ((one.until?.at ?? Infinity) <= deadline.at) return
      one.until = deadline
      leave(one)
      // Taking a timer back can call in too, so it can have ended by now, or have less time still
      if (one.until !== deadline || one.due) return
      const { at, ms } = deadline
      const shared = dues.get(at)
      if (shared) return wait(one, shared)
      const due: Due<T> = { at, on: new Set() }
      wait(one, due)
      dues.set(at, due)
      latest = Math.max(latest, at)
      const now = elapsed()
      const left = now === undefined ? ms : at - now
      // A clock that ran backwards gives no more than the limit was
      begin(due, left > 0 ? Math.min(left, ms) : 0)
    },
    again: (one) => {
      leave(one)
      if (looks) return wait(one, looks)
      wait(one, (looks = { at: -Infinity, on: new Set() }))
      begin(looks, 0)
    },
    over: (one) => {
      delete one.until
      delete one.past
      // Last, since taking a timer back can call in, and what that has it end by from then on holds
      leave(one)
    },
    passed: (one) => {
      const { until } = one
      return one.past === true || (until !== undefined && (elapsed() ?? -Infinity) >= until.at)
    },
    longer: (at) => latest > at,
  }
}
