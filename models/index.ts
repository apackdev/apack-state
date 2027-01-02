// Every model: a small system run under every order its parts can land in, with what must hold in each.
import { lifetime, target } from './borrow.ts'
import { changing } from './changing.ts'
import { ended, ends, kept } from './asks.ts'
import { clockAndCallsFaults, storeMemberFaults, storeStepFaults, watcherAnomalies } from './faults.ts'
import { loss, prefixEquivalence, stop, watermark, watermarkOrder } from './gate.ts'
import type { Model } from './kit.ts'
import { coherent, drain, follows, reentry } from './observed.ts'
import { stale, timers } from './stale.ts'
import { outOfTime } from './teardown.ts'
import { dropped, held, standing, write } from './work.ts'

export type { Model } from './kit.ts'

export const models: readonly Model[] = [
  // holds: step.stale-takes-none
  { name: 'what comes back after its state was left takes no step, in whatever order it comes', run: stale },
  // holds: timer.belongs-to-its-state
  {
    name: 'a timer goes with the state that declares it, and one taken back or set again is never handled',
    run: timers,
  },
  // holds: work.dropped-is-awaited
  { name: 'work that is dropped is aborted, gives nothing, and is waited for until it settles', run: dropped },
  // holds: work.standing-or-settled
  {
    name: 'standing work ends with its state, and settled work has its done run while its state is active',
    run: standing,
  },
  // holds: write.is-a-state
  { name: 'a write holds its state until its done has run, whatever tries to leave it and whenever', run: write },
  // holds: held.serial-updates
  // holds: held.confirmed-handoff
  // holds: held.abandonment-visible
  {
    name: 'each published operation agrees with the independent slot model through mutation, failure, time running out and exit',
    run: changing,
  },
  // holds: held.borrow-target
  {
    name: 'work borrows the very selection its input was chosen with, or is refused as what was published says',
    run: target,
  },
  // holds: held.borrow-lifetime
  {
    name: 'a borrow is waited for before its instance is released, and work never waits for one while it has another',
    run: lifetime,
  },
  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  // holds: held.borrow-lifetime
  {
    name: 'whenever the time of what was told to end runs out, no wait is longer, and all it held goes back once',
    run: outOfTime,
  },
  // holds: held.declared
  // holds: held.release-is-awaited
  // holds: held.operation-owner
  { name: 'what a state holds is acquired once it is entered, released once it is left, and waited for', run: held },
  // holds: answer.ends-once
  // holds: answer.done-while-active
  { name: 'an ask ends once, and its done runs for as long as the state that answers is active', run: ends },
  // holds: postpone.keeps
  // holds: postpone.handled-in-order
  { name: 'what a state postpones is kept, and handled in the order it came once the path moves on', run: kept },
  // holds: postpone.ends-with-the-parent
  { name: 'what a state kept ends when its parent is left: an ask as unavailable, an event dropped', run: ended },
  // holds: gate.nothing-leaves-above-the-watermark
  // holds: gate.in-commit-order
  // holds: gate.read-only-step-waits-for-what-it-read
  {
    name: 'nothing of a step leaves before the store is durable past it, and steps leave in the order they committed',
    run: watermark,
  },
  // holds: gate.loss-is-reported
  // holds: answer.lost-commit-says-so
  {
    name: 'a commit the store lost leaves nothing: its ask ends as lost, its work is never launched, and the system stops',
    run: loss,
  },
  // holds: gate.stop-keeps-what-is-durable
  { name: 'a stop lets go what is durable as it was, and drops the rest with why', run: stop },
  // holds: gate.prefix-equivalence
  {
    name: 'under every schedule of syncs and crashes, every output that left came from a kept commit and is a prefix of durable-on-return',
    run: prefixEquivalence,
  },
  // holds: gate.watermark-order
  // holds: gate.host-asks-sync
  {
    name: 'left <= durable <= committed holds monotonically and the host asks for syncs only on held output or quiescence',
    run: watermarkOrder,
  },
  // holds: publish.coherent
  // holds: publish.rows-before-messages
  { name: 'a reader sees a step whole or not at all, and a window is sent its rows before its message', run: coherent },
  // holds: publish.reentry-waits
  {
    name: 'an input sent while a step’s outputs are leaving is taken as a later step, once they have left',
    run: reentry,
  },
  // holds: reconcile.follows-data
  { name: 'what runs, what is followed and what is read follow from data after every step', run: follows },
  // holds: drain.waits-for-everything
  // holds: drain.launches-nothing
  {
    name: 'a drain ends only when everything under its owner has settled, and nothing is launched under it meanwhile',
    run: drain,
  },
  // holds: host.simulated-ports-fail
  {
    name: 'a store step fault chosen by the schedule closes the host with one defect and leaves no uncommitted output',
    run: storeStepFaults,
  },
  // holds: host.simulated-ports-fail
  {
    name: 'a throw from committed, durable or watch chosen by the schedule closes the host as unknown',
    run: storeMemberFaults,
  },
  // holds: host.simulated-ports-fail
  {
    name: 'duplicate and out-of-order store watcher notifications preserve watermark order and single defects',
    run: watcherAnomalies,
  },
  // holds: host.simulated-ports-fail
  {
    name: 'schedule-driven clock and calls faults stay contained and let the host come to rest',
    run: clockAndCallsFaults,
  },
]
