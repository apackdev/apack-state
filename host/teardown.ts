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

const duration = (name: string, value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  throw new TypeError(
    `${name} is ${typeof value === 'number' ? value : typeof value}, and must be a finite number of ms from 0`,
  )
}

export const teardownOf = (given: TeardownOptions | undefined): Required<TeardownOptions> => ({
  timeoutMs: duration('teardown.timeoutMs', given?.timeoutMs ?? 10_000),
  borrowGraceMs: duration('teardown.borrowGraceMs', given?.borrowGraceMs ?? 1_000),
})

/** The limit one stop or one drain has, or a throw for one that is none. */
export const limitOf = (options: StopOptions | undefined, timeoutMs: number): number => {
  const within = options?.withinMs
  return within === undefined ? timeoutMs : Math.min(duration('withinMs', within), timeoutMs)
}

/** When something has to have ended, and the limit that gave it that. */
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
  /** Its time has come, whatever a clock says. */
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
  /** All that have longer than until `at`. */
  readonly after: (at: number) => T[]
}

export const deadlines = <T extends Timed>(
  elapsed: () => number,
  /** Runs something once in so many ms, and gives a way to take that back. */
  timer: (ms: number, run: () => void) => (() => void) | undefined,
  /** The time of all of these has come, in the order each was told. */
  come: (those: readonly T[]) => void,
): Deadlines<T> => {
  const dues = new Map<number, Due<T>>()

  const leave = (one: T): void => {
    const { due } = one
    if (!due) return
    delete one.due
    due.on.delete(one)
    if (due.on.size > 0) return
    dues.delete(due.at)
    due.cancel?.()
  }

  const wait = (one: T, { at, ms }: Deadline): void => {
    const shared = dues.get(at)
    if (shared) {
      one.due = shared
      shared.on.add(one)
      return
    }
    const due: Due<T> = { at, on: new Set([one]) }
    one.due = due
    dues.set(at, due)
    const left = at - elapsed()
    let fired = false
    // A clock that ran backwards gives no more than the limit was
    const cancel = timer(left > 0 ? Math.min(left, ms) : 0, () => {
      if (fired) return
      fired = true
      if (dues.get(at) === due) dues.delete(at)
      const those = [...due.on]
      due.on.clear()
      for (const each of those) {
        each.past = true
        delete each.due
      }
      if (those.length > 0) come(those)
    })
    // It can fire before it has given a way to take it back
    if (!fired) due.cancel = cancel
  }

  return {
    give: (one, deadline) => {
      if (one.until && one.until.at <= deadline.at) return
      leave(one)
      one.until = deadline
      if (!one.past) wait(one, deadline)
    },
    again: (one) => {
      if (one.until && !one.due) wait(one, one.until)
    },
    over: (one) => {
      leave(one)
      delete one.until
      delete one.past
    },
    passed: (one) => one.past === true || (one.until !== undefined && elapsed() >= one.until.at),
    after: (at) => [...dues.values()].filter((due) => due.at > at).flatMap((due) => [...due.on]),
  }
}
