// One piece of launched work, from its launch until it lands or is given up on. Its function, the promise that gave and
// a scheduler can each keep what they were handed for ever, so all of that is made here and reaches the host through
// one link. Giving the work up cuts the link, and what the work does from then on is told to nobody but a report.
import type { Outcome, Work, WorkScope } from '../contract/index.ts'
import { outsideHandler } from '../contract/change.ts'
import { detachError, entryPoints } from '../contract/ports.ts'
import { workEntry, type WorkReturn } from '../contract/work.ts'
import { type Borrower, refuseUse } from './borrow.ts'
import { landingOf } from './handover.ts'
import type { Tell } from './holding.ts'
import type { Landed } from './index.ts'
import { safeReason } from './reasons.ts'
import type { Timed } from './teardown.ts'

// A port sees only the job's public return. The built-in scheduler can also use a door's observation. Raw work has none.
export type JobResult = WorkReturn | { readonly kind: 'unchecked'; readonly value: unknown }

/** All of the host that work can reach. */
export interface Reach extends Pick<WorkScope, 'progress' | 'defect' | 'ask' | 'use'> {
  /** Whether it may still begin. */
  readonly may: () => boolean
  /** A cleanup of its own failed, and `report` says so, unless its outcome does. */
  readonly holdFailure: (report: () => void) => void
  /** It has landed, or never will since it was never begun. It is told once. */
  readonly landed: (how: Landed) => void
  /** What it is answered with once it is over, and where what fails after that is told. */
  readonly ended: () => Outcome
  readonly tell: Tell
}

export interface Job extends Timed {
  readonly kind: 'work'
  readonly work: number
  readonly borrower: Borrower
  /** Runs it once, where it may still begin. */
  readonly run: () => JobResult
  /** As `run`, for a port, which is given what the work gave and nothing said of it. */
  readonly value: () => unknown
  readonly landed: (how: Landed) => void
  readonly begun: () => boolean
  /** It never begins, and lands as what was not run. */
  readonly skip: () => void
  /** Nobody waits for it any longer. `what` names it in what is told of how it ends. */
  readonly abandon: (what: string) => void
}

const NOTHING: JobResult = { kind: 'value', value: undefined }

// Each closure below is made where nothing it does not use can be kept with it
const scopeOf = (signal: WorkScope['signal'], now: () => Reach): WorkScope =>
  entryPoints<WorkScope>({
    signal,
    defect: (error) => now().defect(error),
    progress: (update) => now().progress(update),
    use: (name, callback) => now().use(name, callback),
    ask: (...given: Parameters<WorkScope['ask']>) => now().ask(...given),
  })

const calling = (fn: Work, input: unknown, signal: WorkScope['signal'], now: () => Reach) =>
  outsideHandler((): JobResult => {
    const scope = scopeOf(signal, now)
    const invoke = workEntry(fn)
    return invoke
      ? invoke(input, scope, (report) => now().holdFailure(report))
      : { kind: 'unchecked', value: fn(input, scope) }
  })

/** Has what reports a cleanup's failure say `heard` of the error it reports, and whoever is told of it if nothing had. */
const reporting = (reach: Reach, heard: (error: unknown) => boolean): Reach => {
  let reports = false
  return {
    ...reach,
    defect: (error) => {
      const reported = reports
      // Before anything that can call in again: reading the stack of what it is, or whoever is told
      reports = false
      if (reported && heard(error)) return
      reach.defect(error)
    },
    holdFailure: (report) =>
      reach.holdFailure(() => {
        reports = true
        report()
        reports = false
      }),
  }
}

export const jobOf = (
  { work, ref, input, fn }: { readonly work: number; readonly ref: string; readonly input: unknown; readonly fn: Work },
  borrower: Borrower,
  signal: WorkScope['signal'],
  reach: Reach,
): Job => {
  /**
   * What was reported of it already: what a cleanup of its own failed with, and once it was given up on, what it or a
   * borrow of its did. Each can fail with what another failed with. Of a text or a number nothing says whether it is
   * the same failure or another that is called the same, so each of those is told. An error can carry what was given
   * back, and work that never ends keeps all that is made here, so none is kept for having been said.
   */
  const said = new WeakSet<object>()
  const heard = (error: unknown): boolean => {
    if ((typeof error !== 'object' && typeof error !== 'function') || error === null) return false
    if (said.has(error)) return true
    said.add(error)
    // Work that is still there keeps it
    detachError(error)
    return false
  }
  let far = reporting(reach, heard)
  let begun = false
  let over = false
  let call: (() => JobResult) | undefined = calling(fn, input, signal, () => far)

  const cut = (what = ''): void => {
    far = reporting(afterwards(ref, what, far.ended(), far.tell, heard), heard)
  }
  const landed = (how: Landed): void => {
    if (over) return
    over = true
    call = undefined
    far.landed(how)
    borrower.cut = cut
    // What never began has given its scope to nobody, and a scheduler can keep it for ever
    if (!begun) cut()
    for (const loan of borrower.active ?? []) if (loan.overdue) cut()
  }
  const skip = (): void => landed({ ok: false, error: new Error('it was told to end before it began') })
  const run = (): JobResult => {
    const invoke = call
    call = undefined
    if (over || !invoke) return NOTHING
    if (!far.may()) skip()
    // Asking can read a clock, and that can call in and land it too
    if (over) return NOTHING
    begun = true
    return invoke()
  }
  return {
    kind: 'work',
    work,
    borrower,
    run,
    value: () => run().value,
    landed,
    begun: () => begun,
    skip,
    abandon: (what) => {
      borrower.heard = heard
      cut(what)
    },
  }
}

/** What work that was given up on reaches: what fails is still told, and all else is refused or heard by nobody. */
const afterwards = (
  ref: string,
  what: string,
  ended: Outcome,
  tell: Tell,
  heard: (error: unknown) => boolean,
): Reach => ({
  ended: () => ended,
  tell,
  may: () => false,
  progress: () => {},
  use: (name) => refuseUse(name),
  ask: () => Promise.resolve(ended),
  defect: (error) => tell(`the work of ${ref} failed outside its outcome: ${safeReason(error)}`, error, ref),
  // Its outcome tells nobody of this failure now
  holdFailure: (report) => report(),
  landed: (packet) => {
    // A scheduler can say anything of it, and nothing is run to hear it
    const how = landingOf({ parent: packet })
    // What a cleanup or a borrow failed with can be its outcome too, and was reported as it was given up on or since
    if (how.ok || heard(how.error)) return
    tell(`${what} was given up on, and failed later: ${safeReason(how.error)}`, how.error, ref)
  },
})
