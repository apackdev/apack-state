// Every exemplar: something apack needs, written the way apack would write it, with a run that says what it must do.
import type { Kernel } from '../contract/index.ts'
import { run as actions } from './actions.ts'
import { run as entityOpening } from './entity-opening.ts'
import { run as flowRuns } from './flow-runs.ts'
import { run as forwarding } from './forwarding.ts'
import { run as gitOwner } from './git-owner.ts'
import { run as library } from './library.ts'
import { run as listing } from './listing.ts'
import { run as openFiles } from './open-files.ts'
import { run as packInstall } from './pack-install.ts'
import { run as saving } from './saving.ts'
import { run as staging } from './staging.ts'
import { run as surfaceData } from './surface-data.ts'
import { run as tabs } from './tabs.ts'
import { run as terminalRestart } from './terminal-restart.ts'
import { run as transaction } from './transaction.ts'

export interface Exemplar {
  readonly name: string
  readonly run: (kernel: Kernel) => Promise<void>
}

export const exemplars: readonly Exemplar[] = [
  // holds: held.declared
  // holds: held.follows-fields
  { name: 'a watcher held for as long as its state runs, reporting what changes', run: openFiles },
  // holds: held.borrow-scope
  {
    name: 'a repository and its watcher held as one session, which staging, checking and reading borrow',
    run: gitOwner,
  },
  // holds: write.is-a-state
  { name: 'a write of a state’s own, with the next one postponed and none cancelled', run: transaction },
  { name: 'a read that a newer one replaces, with no handler cancelling it', run: listing },
  { name: 'a state for each open file, started and stopped by the list of them', run: tabs },
  // holds: door.load-asks
  // holds: door.define-net
  { name: 'a surface loading what it shows by asking the state that holds it', run: surfaceData },
  // holds: door.entered-steps
  // holds: door.draft-edits
  // holds: door.short-hold
  // holds: door.work-defers
  { name: 'flows run one at a time from a queue, each followed and locked while it runs', run: flowRuns },
  { name: 'a call for each file, one at a time, and a call that a newer one replaces', run: staging },
  // holds: door.call-to-worked-out
  { name: 'a save asked of the tab for its file, and a push asked of the remote the data names', run: saving },
  // holds: door.resolved-once
  {
    name: 'an editor that saves each note after a pause, and passes on what it is asked to the system it names bare',
    run: forwarding,
  },
  // holds: answer.done-input
  {
    name: 'apack library answers declared over DB and disk without commit callbacks',
    run: library,
  },
  {
    name: 'apack pack install claiming busy in prepare and releasing atomically in done',
    run: packInstall,
  },
  {
    name: 'apack terminal restart written as states with postponed coalescing and abort cleanup',
    run: terminalRestart,
  },
  {
    name: 'apack actions surface following list and detail views across filter, edit and remote delete',
    run: actions,
  },
  {
    name: 'apack entity opening reporting finish once through exit on every way out',
    run: entityOpening,
  },
]
