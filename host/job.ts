// One piece of launched work, from its launch until it lands or is given up on. Its function, the promise that gave and
// a scheduler can each keep what they were handed for ever, so all of that is made here and reaches the host through
// one link. Giving the work up cuts the link, and what the work does from then on is told to nobody but a report.
import type { Outcome, Work, WorkScope } from '../contract/index.ts'
import { outsideHandler } from '../contract/change.ts'
import { entryPoints } from '../contract/ports.ts'
import { type HoldFailure, workEntry, type WorkReturn } from '../contract/work.ts'
import { type Borrower, refuseUse } from './borrow.ts'
import { landingOf } from './handover.ts'
import type { Tell } from './holding.ts'
import type { Landed } from './index.ts'
import { detachError, detachReason, safeReason } from './reasons.ts'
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

const calling = (fn: Work, input: unknown, signal: WorkScope['signal'], now: () => Reach, holdFailure: HoldFailure) =>
  outsideHandler((): JobResult => {
    const scope = scopeOf(signal, now)
    const invoke = workEntry(fn)
    return invoke ? invoke(input, scope, holdFailure) : { kind: 'unchecked', value: fn(input, scope) }
  })

type Failure = { readonly report: () => void; readonly error: unknown }

export const jobOf = (
  { work, ref, input, fn }: { readonly work: number; readonly ref: string; readonly input: unknown; readonly fn: Work },
  borrower: Borrower,
  signal: WorkScope['signal'],
  reach: Reach,
): Job => {
  let far = reach
  let begun = false
  let over = false
  /** The cleanup of its own that failed. Its outcome fails with it too, unless the work itself did. */
  let failure: Failure | undefined
  let call: (() => JobResult) | undefined = calling(
    fn,
    input,
    signal,
    () => far,
    (report, error) => {
      failure = { report, error }
      far.holdFailure(report)
    },
  )

  const cut = (what = ''): void => {
    far = afterwards(ref, what, far.ended(), far.tell, () => failure)
    detachReason(signal)
    // Work that is still there keeps it too
    detachError(failure?.error)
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
    if (!far.may()) {
      skip()
      return NOTHING
    }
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
    abandon: cut,
  }
}

/** What work that was given up on reaches: what fails is still told, and all else is refused or heard by nobody. */
const afterwards = (
  ref: string,
  what: string,
  ended: Outcome,
  tell: Tell,
  failed: () => Failure | undefined,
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
    if (how.ok) return
    const failure = failed()
    // Reported before it was given up on, or since, that is all there is to say of it
    if (failure && Object.is(failure.error, how.error)) failure.report()
    else tell(`${what} was given up on, and failed later: ${safeReason(how.error)}`, how.error, ref)
  },
})
