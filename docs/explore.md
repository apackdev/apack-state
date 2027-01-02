# `explore`: running one system under every ordering

Design note for [RFC section 8, item 1](rfcs/held-at-the-edge-where-next.md#8-the-dividend) and row 13 of
[the execution plan](plans/held-at-the-edge-execution.md#13-explore-for-one-system).

## 1. Scope and boundary

`@apackdev/state/explore` runs **one system** — `runtime(core)` wired over `sim/`'s store, clock and calls ports —
under `@apackdev/orderings`. A test starts its states, injects scheduled fakes for external work, holds, timers and
external peer ports, and checks what must hold once the schedule reaches rest. Every interleaving the schedule allows
(or a seeded sample of them) runs in isolation, and any failure returns plain `choices` that reproduce that exact
ordering.

**Explicitly one system (`scope: 'one-system'`).** Two real systems joined by a transport require every message
between them to be placed on the schedule, which is not designed here. Every result carries `scope: 'one-system'` and
every formatted report states `one system`.

**Not in scope:**

- Two systems joined by a scheduled transport.
- Recording and replaying a production session (RFC section 8, item 2).
- Equivalent-ordering folding (`reduced` is always `false` in this row).
- Any change to `@apackdev/state/testing`, which stays installable with no optional peers (`package/` never sees
  `sim/` or `explore/`).

## 2. What a test hands `explore`

```ts
export type ExploreScenario<N extends Net = never> = (
  this: void,
  run: Run<N>,
) => ((this: void) => void | Promise<void>) | void
```

Each ordering receives a fresh `Run<N>` built from a fresh `sim(schedule)` and a fresh `runtime(core)` system:

| Member | What it is |
|---|---|
| `system` | `System<N>` running `core` on `sim`'s store, clock and calls ports |
| `schedule` | `@apackdev/orderings` `Schedule` (`does`, `later`, `work`, `breaks`, `clock`) |
| `store` | `SimStore` (`put`, `get`, `durableGet`, `count`, `durableCount`, `sync`, `flush`, `crash`, `failNext`) |
| `defects` | Every `Defect` reported by the system in this ordering |
| `faults` | Every callback fault (`onFault`) reported in this ordering |
| `traces` | Every trace line emitted in this ordering |
| `sendRejections` | Every error that rejected `system.send(...)` (e.g. `CommitFailed` under store faults) |
| `works` | Read-only view of launched work (`ran`, `ended`) from `sim/` |
| `holds` | One record per generation (`acquired`, `released`, `owed`) from `sim/` |
| `holdCalls` | Individual acquires, updates and releases in issue order (`hold`, `kind`, `ran`, `ended`). A skipped operation ends without running. |
| `closedWhy` | Function `() => string \| undefined` returning the reason passed to `onClose`, or `undefined` while open |

`system.send(...)` records any rejection into `sendRejections` via a side branch while still returning the original
rejecting promise to callers that `await` it. An unawaited `void system.send(...)` inside `schedule.does(...)` under
store faults therefore never triggers an unhandled rejection, while an awaited `await system.send(...)` still observes
`CommitFailed`.

### Options

All runners accept `RunOptions`:

- **Simulated port options** (forwarded to `sim/`): `watermark`, `syncsLater`, `loses`, `lateTimers`, and `faults`
  (Row 2's `Faults`: store `aborted`, `unknown`, `throw-before`, `throw-after`, `throw-committed`, `throw-durable`,
  `throw-watch`; watch `duplicate`, `out-of-order`, `both`; clock `cancel-throws`, `duplicate-expiry`; calls
  `work-throws`, `work-rejects`, `acquire-throws`, `update-throws`, `release-throws`). Each resource operation also
  accepts `-early-receipt` and `-invalid-receipt` to exercise scheduler faults. For example, `update-throws`
  fails the adapter with a valid receipt, `update-early-receipt` lands before invocation and
  `update-invalid-receipt` sends the wrong receipt after settlement. Each fault has a schedule lane so
  `choices` can replay the ordering. When startup
  store faults (`throw-watch` or `throw-durable`) are enabled, system boot runs on a `boot` lane so the schedule
  explores both startup failure and clean boot.
- **Durability timing.** A prompt store response runs on its own lane and can race application timers. The model
  assumes that response meets its sync deadline. To test a deadline, set `store.setSyncAnswer({ kind: 'never' })`
  or choose `{ kind: 'late', afterMs: 1500 }`. A cancelled application timer can still fire with `lateTimers: true`.
- **`teardown`**: the limits on teardown, on the schedule's clock. Only where it is given does time run out for what was
  told to end, at any moment from the start of the wait. Without it nothing is given up on, and a fake that never lets
  go is reported as pending. A `withinMs` that a scenario gives a stop or a drain counts for nothing then.
- **Runtime options:** `name`, `limits`, `deliver`, `frame`, `views`, `log`.
- **Defect and fault gates:**
  - `expects?: (this: void, defect: Defect) => boolean`: defects for which `expects` returns `true` are permitted; any
    other defect fails the ordering loudly (default: no defects permitted).
  - `expectsFault?: (this: void, error: unknown, what: string) => boolean`: callback faults for which `expectsFault`
    returns `true` are permitted; any other fault fails the ordering loudly (default: no faults permitted).

Runner-specific options:

- `explore(scenario, options?)` and `everyOrder(scenario, options?)`: `RunOptions` plus `limit?: number` (positive
  safe integer or `Infinity`, default `50_000`). Reduction is always disabled (`reduce: false`).
- `sample(scenario, options)`: `RunOptions` plus required `seed: number` (32-bit unsigned integer) and `runs: number`
  (positive safe integer).
- `replay(scenario, choices, options?)`: `RunOptions` plus the plain `choices: readonly number[]` from a failure.

## 3. What a fake may and may not do

In `explore`, the schedule chooses when work, acquisitions, updates, releases, timers and external peers land.
Simulations use neither wall-clock time nor real I/O.

**Allowed in fakes:**

1. **Return a plain value or throw synchronously.** Each work item has its own lane. An acquire, all updates
   on that generation and its release share one hold lane. Even a synchronous fake has separate tasks for
   invocation and landing, so timers and store commits can interleave with each.
2. **Return a settled promise** (`Promise.resolve(value)` or `Promise.reject(error)`).
3. **Wait on the schedule:** `schedule.work(label, value)`, `schedule.breaks(label, error)`, `schedule.later(lane, fn)`
   or `schedule.clock.sleep(ms, { signal })`.
4. **External peer ports (`system.attach(fakePort)` or `system.peer(name, fn)`):** answer asks through
   `schedule.later(lane, ...)` or `schedule.work(...)`, honouring the returned `gone` cancel callback.
5. **Report events from a hold.** Schedule `report(event)` through `schedule.later(lane, ...)` or
   `schedule.clock.after(...)`. An acquire can report until `retiring.aborted`. An update can report only
   during that call, until its own `signal.aborted` or settlement.

**Not allowed in fakes (and what happens):**

- A fake must **not** use a real timer (`setTimeout`, `setInterval`) or real I/O (`fetch`, filesystem, sockets).
- Because `@apackdev/orderings` does not own wall-clock timers or OS I/O, the schedule drains all ready lanes and
  reaches rest before the real timer or I/O completes.
- At rest, before running the test's post-condition, `explore` inspects `sim/`'s `works` and `holds`. If any launched
  work ran without ending (`ran && !ended`) or any hold still has an operation owed (`owed`), `explore` fails
  the ordering loudly with an error naming the pending work or hold and explaining that fakes must return a value, a
  settled promise, or wait on `schedule`.

### What clock coverage means

A run is **complete for the scheduled model** when every ordering the model allows ran and passed. Time advances
only when a timer fires. The same lane can run before or after a timer, and there is no clock reading between
successive deadlines unless a timer introduces one. `times` lists the distinct simulated clock readings across all
orderings, in milliseconds, sorted from earliest to latest. The report prints them on their own line. An action may
have run at only a subset of those times.

For example, a countdown ends at 100 ms. Leave the click on an independent lane. In the first run it can land at
0 or 100 ms. Add a timer at 50 ms to test the middle of the countdown.

```ts
import { explore, replay, type ExploreScenario } from '@apackdev/state/explore'

const countdown = (middle: boolean): ExploreScenario => ({ schedule }) => {
  schedule.clock.after(100, () => {})
  if (middle) schedule.clock.after(50, () => {})
  schedule.does('user', [
    'click',
    () => {
      const now = schedule.clock.now()
      if (0 < now && now < 100) throw new Error('clicked during countdown')
    },
  ])
}

const endpoints = await explore(countdown(false)) // 2 orderings passed, times [0, 100]
const during = await explore(countdown(true)) // fails at 50 ms
const again = await replay(countdown(true), [0, 1]) // 50 ms timer, then click
```

If the click itself sets a timer 50 ms later, the two original orderings visit 0, 50, 100 and 150 ms between them.
The click still runs only at 0 and 100 ms. Record the time inside the click handler to measure its own coverage.

Build the same scenario anew on every run. Exploration checks the labels and ready lanes along each repeated
choice prefix. Divergence makes coverage unreliable and fails the check. Give distinct labels to different actions.
A divergence compares two runs. Fix the unstable setup before trying to replay a failure.

The ready list follows the order in which lanes first received work. An empty shared lane leaves the list and
returns to its original position when it receives more work. The same rule applies to the clock. Each check
visits one head per ready lane, so a chain with only one ready step at a time takes one visit per step.

### Postconditions

A postcondition can inspect the system and await promises that settle through microtasks. If it waits for another
scheduled action, exploration reports the unsupported wait. For example, stopping a state that holds a resource
may need a release step. Schedule the stop while the scheduler is active, then check its result at rest.
The runner also checks unexpected defects and callback faults raised during the postcondition. For a void
postcondition it checks after the microtasks queued directly by that callback have run. Return or await the
promise for longer chains so the runner knows when to check.

```ts
let stopped: Promise<readonly string[]> | undefined
schedule.does('user', ['close', () => { stopped = system.stop(handle) }])
return async () => {
  await stopped
  if (system.read(handle) !== undefined) throw new Error('still running')
}
```

## 4. What comes back, and how completeness is preserved

```ts
export interface Failure {
  readonly choices: readonly number[]
  readonly taken: readonly string[]
  readonly error: unknown
}

export interface CompleteExplored {
  readonly scope: 'one-system'
  readonly times: readonly number[]
  readonly orderings: number
  readonly complete: true
  readonly reduced: false
  readonly stoppedBy?: never
  readonly seed?: never
  readonly failure?: never
}

export interface IncompleteExplored {
  readonly scope: 'one-system'
  readonly times: readonly number[]
  readonly orderings: number
  readonly complete: false
  readonly reduced: false
  readonly stoppedBy: 'failure' | 'limit' | 'sampled'
  readonly seed?: number
  readonly failure?: Failure
}

export type Explored = CompleteExplored | IncompleteExplored

export interface Replayed {
  readonly scope: 'one-system'
  readonly times: readonly number[]
  readonly choices: readonly number[]
  readonly taken: readonly string[]
  readonly error?: unknown
}
```

- **Every exploration result** includes `times`, `orderings`, `complete`, `reduced: false`, and `scope: 'one-system'`.
- **An incomplete run cannot be read, printed or asserted as complete:**
  - Stopping at `limit` returns `{ scope: 'one-system', orderings: limit, complete: false, reduced: false,
    stoppedBy: 'limit' }`.
  - `sample({ seed, runs })` always returns `complete: false`, `reduced: false`, and `stoppedBy: 'sampled'` (or
    `'failure'` when a sampled ordering fails), carrying `seed`.
  - `everyOrder(scenario, options?)` returns `CompleteExplored` only when `result.complete === true`; it throws on
    either a failure or hitting `limit`, with `formatExplored(result)` as its message.
  - `formatExplored(result)` always prints the ordering count, `complete for the scheduled model` or
    `INCOMPLETE (<reason>)`, `unreduced`, and `one system`.

## 5. How a failure is run again

When `explore`, `sample` or `everyOrder` finds a failing ordering, `failure.choices` is a plain array of integers (for
example `[0, 1, 0]`). Passing it back to `replay(scenario, choices, options?)` runs that single ordering
deterministically and returns `{ scope: 'one-system', times, choices, taken, error }` with the same trace and error.

```ts
const result = await explore(scenario, options)
if (result.failure !== undefined) {
  const again = await replay(scenario, result.failure.choices, options)
  // Paste `result.failure.choices` directly into a regression test.
}
```

Invalid, out-of-range, or stale `choices` (when the scenario has changed) throw `RangeError` directly from
`@apackdev/orderings`.

## 6. Layers and packaging

- `explore` is a layer in [tools/layers.mjs](../tools/layers.mjs) seeing `contract`, `core`, `door`, `host`, `runtime`,
  and `sim`.
- `package` does not see `sim` or `explore`.
- `package.json` exports `./explore` pointing to `./dist/explore/index.js` and `./dist/explore/index.d.ts`, ships
  `dist/sim/**` and `dist/explore/**` in `files`, and declares `"@apackdev/orderings": "^0.1.0"` as an optional peer
  dependency alongside `vue` and `typescript`.
- `tools/package-smoke.mjs` checks a bare consumer with no optional peers, an explore consumer with
  `@apackdev/orderings` and without `vue`, and a full consumer with all peers, including TypeScript for the
  graph API and the installed CLI.
