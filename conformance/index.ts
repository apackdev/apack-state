// The conformance suite: the contract as cases. Each takes a kernel and throws where it does not do what the
// contract says; `// holds:` above a case names the claim it is evidence for. The reference is run against it first,
// and every kernel after.
import { abandoned } from './abandoned.ts'
import { asks } from './asks.ts'
import type { Case } from './bench.ts'
import { borrow } from './borrow.ts'
import { calls } from './calls.ts'
import { data } from './data.ts'
import { drain } from './drain.ts'
import { edges } from './edges.ts'
import { exits } from './exits.ts'
import { forwarding } from './forward.ts'
import { gate } from './gate.ts'
import { handlers } from './handlers.ts'
import { held } from './held.ts'
import { host } from './host.ts'
import { kept } from './kept.ts'
import { log } from './log.ts'
import { observed } from './observed.ts'
import { owned } from './owned.ts'
import { path } from './path.ts'
import { postpone } from './postpone.ts'
import { progress } from './progress.ts'
import { reconcile } from './reconcile.ts'
import { refusals } from './refusals.ts'
import { roots } from './roots.ts'
import { unbound } from './unbound.ts'
import { step } from './step.ts'
import { timers } from './timers.ts'
import { work } from './work.ts'

export type { Case } from './bench.ts'

export const cases: readonly Case[] = [
  ...step,
  ...handlers,
  ...path,
  ...data,
  ...observed,
  ...owned,
  ...work,
  ...asks,
  ...refusals,
  ...unbound,
  ...postpone,
  ...held,
  ...borrow,
  ...timers,
  ...calls,
  ...host,
  ...gate,
  ...progress,
  ...edges,
  ...reconcile,
  ...drain,
  ...abandoned,
  ...exits,
  ...forwarding,
  ...kept,
  ...log,
  ...roots,
]
