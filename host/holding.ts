// What is held outside for one acquisition, and the order in which one exit gives back what it held. What outlives its
// deadline goes on from here with a handle, a way to release it once and whoever still uses it. None of that reaches
// the host or a configuration, so a promise that never settles keeps neither.
import type { revocableReport } from '../contract/ports.ts'
import { uncertain } from '../contract/selection.ts'
import type { Aborts, Instance, Loan } from './borrow.ts'
import { later } from './landing.ts'
import { safeReason } from './reasons.ts'
import { Invocation } from './resource-context.ts'
import { type Late, resourceCall, type ResourceCall, type ResourceKind, type Simulation } from './resource.ts'
import type { Timed } from './teardown.ts'

/** Reports a fault of the program's own, and never throws. */
export type Tell = (message: string, error?: unknown, ref?: string) => void

/** What was given up on, as a report names it, and its state where one is known. */
export interface Named {
  readonly what: string
  readonly ref: string | undefined
}

/** How long its borrowers are waited for before they are reported. */
export interface Grace extends Timed {
  readonly kind: 'grace'
  /** When its instance was to be given back. */
  readonly since: number
  readonly holding: Holding
}

/** What is held outside for one `acquire`. */
export interface Holding extends Instance, Timed {
  readonly kind: 'hold'
  /** The number of the generation. */
  readonly hold: number
  /** Whose it is, as every call of its adapter says, and that alone: it leads to no host. */
  readonly owner: symbol
  /**
   * What led to its end, as the last step that had to do with that said. Its adapter is told to let go within that,
   * though nobody waits for it any longer, so that what it reports then is known to come of it.
   */
  causes?: readonly number[] | undefined
  readonly simulation: Simulation
  readonly reports: ReturnType<typeof revocableReport>
  update?: ReturnType<typeof revocableReport>
  readonly retiring: Aborts
  readonly release: (held: unknown) => unknown
  operation?: ResourceCall
  /** On a published exit, what is given back just before this and just after it, until this is given back. */
  prior?: Holding
  next?: Holding
  /** A box distinguishes a real undefined from no handle. */
  handle?: { value: unknown } | 'abandoned'
  readonly fixed?: true | undefined
  /** A published step aborted or released it, and nothing more will be said of it. */
  retired?: true
  /**
   * A published step withdrew it, so its deadline is for giving it back, and holds on once an update under way has
   * ended. That can be the deadline that update had, where it was sooner.
   */
  leaving?: true
  /** Its release was asked for, and waits for whoever still uses it and for what is given back before it. */
  owed?: () => void
  /** It was given back, or given up on: nothing on its exit waits for it. */
  given?: true
  /** It was given up on. What still uses it is waited for by nobody but its own release. */
  overdue?: true
  /** What was called of it last was given up on, has not settled and may be at it still. */
  changing?: true
  /** What its borrowers have, while there are any, and what takes that back once there are none. */
  grace?: Grace
  unused?: () => void
}

/** Whether something can still wait for it to be given back. */
export const waitable = (holding: Holding | undefined): Holding | undefined => (holding?.given ? undefined : holding)

export const usable = (holding: Holding) => (holding.handle === 'abandoned' ? undefined : holding.handle)

export const revokeReports = (holding: Holding | undefined) => {
  holding?.reports.revoke()
  holding?.update?.revoke()
}

const inUse = ({ users, changing }: Holding): boolean => changing === true || (users?.size ?? 0) > 0

/**
 * Gives back what is owed and is used by nobody, and then what follows it on its exit, up to one that has to wait
 * for a borrow, for an update or for its own instruction. A release that was called is not waited for here. Nothing
 * waits for one that was given up on, which is given back itself once nobody uses it.
 */
export const settleDebts = (first: Holding | undefined): void => {
  let holding = first
  while (holding?.owed && !holding.prior && (holding.overdue || !inUse(holding))) {
    const { owed, next }: Holding = holding
    // Taken off before it is called, since its release can call back into the host, as to close it
    delete holding.next
    delete next?.prior
    holding.given = true
    if (!inUse(holding)) {
      delete holding.owed
      owed()
    }
    holding = next
  }
}

/** Why a call of an adapter failed. What cannot say whether it left something held says why in its cause. */
const whyFailed = (error: unknown): string => {
  const why = safeReason(error)
  try {
    const { cause } = error as { readonly cause?: unknown }
    if (cause !== undefined && uncertain({ kind: 'failed', message: why, error })) return `${why}: ${safeReason(cause)}`
  } catch {
    // It has no cause that can be read
  }
  return why
}

/** Releases a handle that nothing waits for, once, and reports it where that fails. */
export const releaseLate = (holding: Holding, { what, ref }: Named, tell: Tell): void => {
  const { hold, owner, causes, simulation, release } = holding
  const handle = usable(holding)
  // One whose update could not be read may be in use still, by whoever nobody can ask
  if (!handle) return
  const said = (error: unknown): void =>
    tell(`${what} was given up on, and its release failed: ${whyFailed(error)}`, error, ref)
  resourceCall(
    'release',
    new Invocation(owner, hold, hold, causes),
    undefined,
    simulation,
    () => release(handle.value),
    // Called at once and by no scheduler, as by a system that has closed
    () => true,
    () => {},
    ({ error }) => {
      said(error)
      return { ok: false, failure: { kind: 'failed', message: '' } }
    },
    () => {},
    said,
  ).start()
}

/** Nobody waits for it any longer. What follows it on its exit goes on, and it is given back when it can be. */
export const giveUpOn = (holding: Holding, named: Named, tell: Tell): void => {
  holding.overdue = true
  holding.owed = () => releaseLate(holding, named, tell)
  settleDebts(holding)
}

/**
 * What becomes of a call that was given up on once it settles, if it ever does. It can settle as it is given up on, by
 * what that aborts, and is heard of once whoever gave it up is done.
 */
export const late =
  (holding: Holding, kind: ResourceKind, { what, ref }: Named, tell: Tell): Late =>
  (result, unreadable) =>
    later(() => {
      if (!result.ok)
        tell(`${what} was given up on, and its ${kind} failed later: ${whyFailed(result.error)}`, result.error, ref)
      delete holding.changing
      if (kind === 'acquire' && result.ok) holding.handle = { value: result.value }
      if (unreadable) delete holding.handle
      settleDebts(holding)
    })

/** Of a borrow that has ended: its instance is given back where that waited for this alone. */
export const returned = ({ instance }: Loan): void => {
  const holding = instance as Holding
  if (holding.users?.size === 0) holding.unused?.()
  settleDebts(holding)
}

/**
 * Nobody waits for this borrow any longer but the release of what it borrows. Says whether anybody did. Its callback
 * can have been made where the scope of its work can be reached, and is kept for as long as it does not settle.
 */
export const giveUpOnLoan = (loan: Loan, { what, ref }: Named, tell: Tell): boolean => {
  if (loan.overdue) return false
  loan.overdue = true
  loan.over = () => returned(loan)
  loan.late = (error) => {
    const { cut, heard } = loan.user
    // Work that is waited for still is told of it, and what it makes of that is its outcome
    if (!cut && !heard) return
    // Its work can have failed with that first, as where both wait for one read
    if (heard?.(error)) return
    tell(`${what} was given up on, and failed later: ${safeReason(error)}`, error, ref)
  }
  loan.user.cut?.()
  return true
}

/** Of what is to be looked at together, each after what its exit gives back before it. */
export const inExitOrder = (those: Iterable<Holding>): Set<Holding> => {
  const all = new Set(those)
  const ordered = new Set<Holding>()
  for (const one of all) {
    const line: Holding[] = []
    for (let at: Holding | undefined = one; at && all.has(at) && !ordered.has(at); at = at.prior) line.push(at)
    for (const each of line.reverse()) ordered.add(each)
  }
  return ordered
}
