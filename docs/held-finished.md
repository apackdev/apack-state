# What is held, finished: `update` and `use`

Design note for [RFC section 6.4](rfcs/held-at-the-edge-where-next.md#64-what-is-held-finished) and row 11 of
[the execution plan](plans/held-at-the-edge-execution.md#11-what-is-held-finished-design-only). No layer code changes
here; this document settles the contract, configuration, kernel–host protocol, door typing, `graph/` impact, proposed
claims and named cases, and sketches `exemplars/open-files.ts` against them for owner review before an implementation
row is planned.

## 1. Problem and scope

Today a state declares a resource outside the kernel with `holds` ([design.md](design.md#what-the-contract-has-so-far)):
`args` runs on entry, `acquire` returns a handle kept by the host, `report` sends internal events back to the state,
and `release` runs when the state is left. Two gaps remain open in [design.md](design.md#open) and keep apack holding
17 side-table variables beside its states
([RFC appendix A.8](rfcs/held-at-the-edge-where-next.md#a8-what-apack-keeps-beside-a-state)):

1. **Live reconfiguration without release (`update`).** When `args(data)` changes while the state stays entered — as
   when apack's open-file watcher adds or removes a watched path — nothing updates the live resource. Today
   `exemplars/open-files.ts` watches the whole directory and filters events in a step; apack's real
   `open-file-watcher.ts` keeps a module-level `Map` and calls `watcher.add`/`unwatch` inside step handlers.
2. **Borrowing a held value from work (`use`).** Work running on a state or a state below it cannot reach a resource
   that state holds without storing an id in state data and looking it up in a module-level map.

Everything below preserves the three kernel rules: steps remain pure and rollbackable, the kernel configuration holds
only plain data and never a held handle, and every side effect leaves only after its step commits and passes the
durability gate.

## 2. How `update` is ordered and cancelled

### 2.1. Contract `Hold` and when `args` reconciles

A contract `Hold` gains optional `update` and `reconcile` fields beside `acquire` and `release`:

```ts
export interface Hold {
  readonly args?: (data: Data) => unknown
  /** `'change'` (default): reconcile when `args` changes; `'never'`: evaluate `args` once on entry only. */
  readonly reconcile?: 'change' | 'never'
  readonly acquire: Acquire
  readonly update?: (held: unknown, input: unknown, scope: HoldScope) => unknown
  readonly release: (held: unknown) => unknown
  readonly acquired?: (scope: StepScope) => Next | void
  readonly failed?: (failure: WorkFailure, scope: StepScope) => Next | void
}
```

- **Definition check (`data.definition-checked`).** `update` must be a function when given; `reconcile` must be
  `'change'` or `'never'` when given. Passing `update` together with `reconcile: 'never'` is refused as a definition
  error (an update callback would never run).
- **Why `reconcile?: 'change' | 'never'` is a contract capability (not a door flag).** Per `door/forms.ts`, the kernel
  never knows whether a hold was written as a short function or a contract object. A contract hold that snapshots its
  entry arguments once (e.g. a session id) sets `reconcile: 'never'`; `door/forms.ts`'s `shortHold` lowers to
  `{ args: (data) => data, reconcile: 'never', acquire, release }` so unrelated data changes (such as `LINE` events in
  `exemplars/flow-runs.ts`) do not tear down and re-acquire a short hold, while contract holds with `args` reconcile
  whenever `args(data)` changes, matching `loads`, `follows` and `starts`.
- **When reconciliation runs and how `args` errors behave.**
  - On entry (`enter()` in `reference/index.ts`): evaluate `hold.args(data)` synchronously and check plainness,
    acyclicity and non-thenability (`held.declared`). If `args` throws or returns a non-plain value, cycle or thenable,
    report a defect, create the `HoldEntry` in `status: 'failed'` (with `failure` set and `hasArgs: false`), record
    `hold.id` in `Working.enteredHolds`, and emit `{ kind: 'dropHold', hold: id, reason: 'failed', failure }` so `use`
    rejects with `HOLD_FAILED` rather than `HOLD_UNKNOWN` and a later valid data change can recover the hold.
  - **After the `drain` / `reconcile` loop quiesces** (`reference/index.ts:3426-3432`, once no further handlers or
    `starts`/`follows`/`loads` changes remain — hold reconciliation is pure and never queues handlers or mutates state
    data, so running it once after the loop avoids multi-iteration hold transitions in a single step): reconcile a hold
    ONLY when any field of `visible(r, depth)` (`reference/index.ts:849-854, 1080`, the frozen view of fields declared
    at depths `0..depth` that `hold.args` actually receives) differs by `Object.is` from `hold.lastVisible` (persisted
    on `HoldEntry` in `Cfg` and updated whenever `hold.args(visible(r, depth))` is evaluated, matching `Decl.values` at
    `reference/index.ts:267, 2729-2730`). Comparing visible fields solves three problems at once:
    1. **Compound states:** entering a child state or editing child-only fields below `depth` replaces `r.data` without
       changing any key in `visible(r, depth)`, so `hold.args` is never double-evaluated on `start` or re-run on
       child-only steps.
    2. **Budget-halted steps (`w.halted === true`):** if step 1 mutates a visible field and hits `limits.budget` before
       hold reconciliation runs (`reference/index.ts:3430`), `hold.lastVisible` still holds the pre-step visible
       values, so step 2 sees the difference and finishes the owed hold reconciliation (matching
       `starts`/`follows`/`loads`).
    3. **Throwing `args` (`reconcile.args-that-throw`):** once hold reconciliation evaluates a throwing or non-plain
       `args(visible(r, depth))`, it updates `hold.lastVisible`, reports one defect, and leaves the hold's existing
       status and `args` untouched — so subsequent unrelated or child-only steps never re-throw or spam defects.
  - Compare `nextArgs` against the hold's current target (`hasPending ? pendingArgs : args` when `hasArgs`, otherwise
    always changed) using the kernel's structural equality `same`.
- **Same-step `launch` vs hold-reconciliation ordering (two-pass host dispatch):** Because `enter()`, `dispatch()`, and
  `launchAnswer()` emit `launch` outputs before post-loop hold reconciliation (`reference/index.ts:1175, 1449, 2015,
  3426-3432`) and `host/`'s default `direct` `Calls` runs `work` synchronously inside `act(launch)`
  (`host/index.ts:468-475, 1061-1064`), `host/` dispatches each step's output batch in two strict passes:
  - **Pass 1 (sole state-transition pass):** walks the step's outputs in order to create/update `Holding.state` for
    `acquire` (`'acquiring'`), `reacquireHold` (`'reacquiring'`), `release` (`'reacquiring'` or `'releasing'`), and
    `dropHold` (`'failed'`, `'left'`, or `'releasing'` if this batch or an earlier step started/queued a release for
    `hold`), rejecting `waiters` on terminal transitions.
  - **Pass 2 (execution pass, never mutates `Holding.state`):** walks the step's outputs in order to invoke `calls`
    (`work`, `acquire`, `update`, `release`), abort signals, arm timers, and run the `dropHold('leave')`
    immediate-deletion check once Pass 2 completes.
  Kernel output order stays unchanged, Pass 2 can never clobber a later same-batch transition (such as
  `[dropHold(h, 'failed'), launch(w), acquire(h, gen=2)]` when `entered` repairs an entry-failed `args`), and
  synchronous `use()` on a same-step `launch` always observes the step's final `Holding.state`.
- **Same-step mutations, `run()` rollback, and `step.withdraws-what-it-ends`.** `Working` (ephemeral to `step()`,
  never in `Cfg`) tracks four rollback-safe records — represented as append-only arrays truncated by saved length inside
  `run()`'s rollback boundary (`reference/index.ts:1861-1915`, matching `w.withdrawn`) so a rolled-back handler that
  reuses a rolled-back `cfg.ids` id (`reference/index.ts:277`, `core/index.ts:363`) never sees stale entries:
  - `enteredHolds`: every `hold.id` created by `enter()` in this step (whether initial status is `'acquiring'` or
    `'failed'`).
  - `withdrawnHolds`: holds in `enteredHolds` whose state was also left in this step (`unsent` strips every `acquire`,
    `updateHold`, `reacquireHold`, `dropHold` and `abort` for these hold ids).
  - `withdrawnAcquires` (`${hold}:${gen}`): `acquire(hold, gen)` outputs started in this step on a pre-existing hold
    (e.g. recovery from an earlier step's `'failed'` with `gen > 1`) and cancelled before the step ends. When such a
    pre-existing hold is left in the same step, `unsent` strips only `acquire(hold, gen)` and **keeps**
    `dropHold(hold, 'leave')` so the host deletes the pre-existing `Holding` with no leak.
  - `updatedHere` (`{ hold, preStepArgs, preStepHasArgs }`): recorded whenever **any** `updateHold` is emitted in this
    step — both `held -> updating` during `reconcile` AND `acquiring -> updating` inside `acquired()` (with
    `preStepArgs = hold.args`, `preStepHasArgs = true`), so if `declared.acquired` leaves or edits `data` in the same
    step, `leave()` / `reconcile` withdraws or rewrites the unsent `updateHold` cleanly (popped/truncated on rollback or
    revert).
  - **Same-step `args` changes:**
    - If `args` changes in the same step that emitted `acquire(hold, gen)` (`begunHere`): update `HoldEntry.args =
      nextArgs` and rewrite the unsent `acquire` output's `input` in place (no `pendingArgs`, no `reacquireHold`).
    - If `args` changes again in the same step that emitted `updateHold(hold, gen, updateId)`:
      - If `preStepHasArgs && same(nextArgs, preStepArgs)`: push `updateId` to `w.withdrawn`, restore `HoldEntry` back
        to `status: 'held'`, `args: preStepArgs`, `updateId: undefined`, `updateAborted: false`, `hasPending: false`,
        `pendingArgs: undefined`, and delete `hold.id` from `updatedHere` (`unsent` strips `updateHold(updateId)`).
      - Otherwise: update `HoldEntry.args = nextArgs` and rewrite the unsent `updateHold` output's `input` in place.
  - **Same-step `updateHold` + `leave()`:** If `leave()` sees `status === 'updating'` AND `updatedHere.has(hold.id)`,
    push `hold.updateId` to `w.withdrawn` (stripping the unsent `updateHold` in `unsent`), clear `updateId`, emit
    `release(hold, gen, fn, reason: 'leave')` immediately, and set `status = 'releasing'` (never entering
    `leaving-update` for an update that never left the step).

### 2.2. Full state machine: serialisation, overtaking, cancellation and state exit

**Core invariant:** at most one lifecycle operation (`acquire`, `update` or `release`) and at most one live instance
is in flight for a given hold slot at any time.

`HoldEntry.status` has nine explicit states so no two lifecycle phases are ever conflated:

- `acquiring`: `acquire(gen)` in flight, state entered.
- `held`: `gen` live, nothing in flight.
- `updating`: `gen` live, `updateHold(gen, updateId)` in flight.
- `reacquiring-abort`: no `update`, `args` changed while `acquiring(gen)`; `reacquireHold(hold, gen)` and `abort(hold)`
  emitted, awaiting `acquired(hold, gen)` before releasing (if `ok`) or acquiring `gen + 1` (if failed).
- `reacquiring-release`: no `update`, `args` changed while `held` (or after `reacquiring-abort` landed `ok`, or after
  an overtaken `update` timed out); `release(hold, gen, reason: 'reacquire')` emitted, awaiting `released(hold, gen)`
  before acquiring `gen + 1`.
- `leaving-acquire`: state left while `acquiring` or `reacquiring-abort`; `dropHold(hold, 'leave')` and `abort(hold)`
  emitted, awaiting `acquired(hold, gen)` (if `ok` -> emit `release(reason: 'leave')` and move to `releasing`; if
  failed -> delete entry and `joined(w)`).
- `leaving-update`: state left while an earlier step's `updating` is in flight; `dropHold(hold, 'leave')` and
  `abort(updateId)` emitted, awaiting `updated(hold, updateId)` before emitting `release(reason: 'leave')` and moving
  to `releasing`.
- `releasing`: `release(hold, gen, reason: 'leave')` in flight; awaiting `released(hold, gen)` -> delete entry and
  `joined(w)`.
- `failed`: `acquire` failed, entry `args` failed, or `reacquiring-release`'s `release` failed/timed out; nothing in
  flight, kept while state stays entered.

#### Transitions on `args` change (when `reconcile !== 'never'`)

| Status | With `update` declared | Without `update` declared |
|---|---|---|
| `acquiring` | Keep `acquire` running; store `pendingArgs = nextArgs`, `hasPending = true` (overwriting any earlier queued value). When `acquired` lands `ok`: if `!same(pendingArgs, args)` record `updatedHere` and emit `updateHold(pendingArgs)` (entering `updating`); if reverted to `args`, skip `update` and enter `held`. When `acquired` lands `failed`: if `hasPending && !same(pendingArgs, args)` (superseded by new `pendingArgs`), clear pending, allocate `gen + 1`, set `args = pendingArgs`, stay in `acquiring`, and emit `acquire(gen + 1, pendingArgs)` (host keeps `waiters` queued for `gen + 1`); otherwise clear pending, enter `failed`, emit `dropHold(hold, 'failed', failure)` (so host moves to `'failed'` and rejects `waiters` with `HOLD_FAILED` only after commit/gate), and run `declared.failed` / defect. | Emit `reacquireHold(hold, gen)` and `abort(hold)`, set `pendingArgs = nextArgs`, `hasPending = true`, enter `reacquiring-abort`. When `acquired` lands `ok`, emit `release(gen, reason: 'reacquire')` and enter `reacquiring-release`; when `acquired` fails, allocate `gen + 1` and emit `acquire(pendingArgs)` immediately. |
| `held` | Allocate `updateId`, record `updatedHere`, store `args = nextArgs`, enter `updating`, emit `updateHold(hold, gen, updateId, fn, nextArgs)`. | Store `pendingArgs = nextArgs`, `hasPending = true`, enter `reacquiring-release`, emit `release(hold, gen, fn, reason: 'reacquire')`. Once `released` lands `ok`, allocate `gen + 1`, set `args = pendingArgs`, clear pending, enter `acquiring`, emit `acquire`. |
| `updating` | Store `pendingArgs = nextArgs`, `hasPending = true` (skipping any earlier unstarted update). If `!updateAborted`, emit `abort(updateId)` and set `updateAborted = true`. Wait for `updated(updateId)` before starting replacement `updateHold`. | Unreachable. |
| `reacquiring-abort` / `reacquiring-release` | Overwrite `pendingArgs = nextArgs`, `hasPending = true` (reachable after an overtaken `update` timeout transitions to `reacquiring-release`). | Overwrite `pendingArgs = nextArgs`, `hasPending = true` (coalescing intermediate values while old generation finishes). |
| `failed` | Allocate `gen + 1`, set `args = nextArgs`, `hasArgs = true`, `failure = undefined`, enter `acquiring`, emit `acquire`. | Same: allocate `gen + 1`, enter `acquiring`, emit `acquire`. |
| `leaving-*` / `releasing` | Ignored. | Ignored. |

#### Transitions on state exit (`leave()`)

Leaving a state runs innermost first, aborting work on and under the state before leaving its holds. Existing
`{ kind: 'abort', id }` outputs are preserved for every still-acquiring hold and still-updating `updateId` so
`contract/index.ts:990` and `conformance/held.ts` (`held.released-in-order`, `held.release-is-awaited`) keep their
exact `abort` semantics: still-acquiring and still-updating holds are aborted in declaration order, then `held` holds
are released in acquisition order.

| Status at `leave()` | Outputs emitted (when `!enteredHolds.has(hold.id)`) | Next status |
|---|---|---|
| `acquiring` (begun in an earlier step) | `dropHold(hold, 'leave')`, `abort(hold)` | `leaving-acquire` |
| `acquiring` (recovered from `failed` in this step, `gen > 1`) | Withdraw `acquire(hold, gen)` in `withdrawnAcquires`; emit `dropHold(hold, 'leave')` | Removed immediately from `Cfg.holds` |
| `reacquiring-abort` | `dropHold(hold, 'leave')`, clear `pendingArgs` (`abort(hold)` was already emitted when entering `reacquiring-abort`) | `leaving-acquire` |
| `updating` (begun in an earlier step) | `dropHold(hold, 'leave')`, plus `abort(updateId)` only when `!hold.updateAborted` (so an already-overtaken update is never aborted twice), clear `pendingArgs` (no `release` yet — preserves single-in-flight invariant) | `leaving-update` |
| `updating` (begun in this step, `updatedHere.has(hold.id)`) | Withdraw `updateId` in `w.withdrawn`; emit `release(hold, gen, fn, reason: 'leave')` | `releasing` |
| `reacquiring-release` | `dropHold(hold, 'leave')`, clear `pendingArgs` (`release` is already in flight; host transitions `Holding.state` from `reacquiring` to `releasing` and rejects queued `use` waiters with `HOLD_LEFT`) | `releasing` |
| `held` | `release(hold, gen, fn, reason: 'leave')` | `releasing` |
| `failed` | `dropHold(hold, 'leave')` (host deletes `Holding`, preventing leaks) | Removed immediately from `Cfg.holds` |

*(If `enteredHolds.has(hold.id)` — newly created by `enter()` in this same step, whether `acquiring` or `failed` —
`leave()` adds `hold.id` to `withdrawnHolds` and removes the entry with zero outputs leaving the step.)*

#### Four subtleties pinned by this state machine

1. **An aborted update always runs its replacement (or releases on leave).**
   - If `args` was `A`, changed to `B` (starting `update(B)`), then changed back to `A` before `update(B)` settled, the
     aborted `update(B)` may have partially mutated `held`, so `update(A)` still runs once `updated` lands (unless
     `update(B)` timed out — see section 5.1).
   - In `leaving-update`, the handle is already live: when `updated(hold, updateId)` lands — whether `ok`, `failed`, or
     `timedOut` — the kernel ALWAYS emits `release(hold, gen, fn, reason: 'leave')` and moves to `releasing`.
2. **Scope, `report`, `acquired`, and return value.**
   - `update(held, input, scope)` receives `HoldScope` (`{ signal, report }`). Its `signal` aborts if overtaken or on
     state exit and ends when `update` settles (matching the single rule that a signal lives as long as the call it was
     handed to). `update` reconfigures `held` in place and returns `void | PromiseLike<void>`.
   - `reported` carries `gen` (`{ kind: 'reported', hold, gen, event }`), and queued `Item` records
     (`reference/index.ts:182`, including those postponed in `Cfg.kept`) carry `readonly holdGen?: number` beside
     `hold?: number`. Both `reported()` and `takeEvent()` (when delivering a postponed/re-queued report at
     `reference/index.ts:2110`) check `reporting(w, id, gen)`, which accepts events only when `hold.gen === gen` and
     `hold.status` is `'acquiring'`, `'held'`, or `'updating'`, and drops reports from stale generations (including
     reports postponed across a re-acquire) or from `reacquiring-*`, `leaving-*`, `releasing`, or `failed`.
   - `declared.acquired` runs whenever `acquired(hold, gen, ok)` lands for an entered hold — including after a
     re-acquire (`gen > 1`) or recovery from `'failed'` — because a fresh resource instance has been acquired.
3. **Failure handling.**
   - An **aborted** update's non-timeout failure (`updateAborted === true` or `leaving-update`) is dropped (no `failed`
     handler, no defect). For a **timed-out** overtaken update, see section 5.1.
   - An **un-aborted** update's failure runs `failed(failure, scope)` or reports a defect if undeclared, leaving the
     hold in `status: 'held'` with `args = attemptedArgs` so unrelated steps do not loop-retry it.
   - During `reacquiring-release`, if `release` fails or times out, do **not** launch `acquire(gen + 1)` on top of a
     failed teardown: move to `status: 'failed'`, set `args = pendingArgs`, `hasArgs = true`, `hasPending = false`,
     `pendingArgs = undefined`, `lastVisible = visible(r, depth)` (so the next unrelated `data` edit, including inside
     `declared.failed`, does not re-attempt `pendingArgs` on top of the un-released handle), emit
     `dropHold(hold, 'failed', failure)` (so host rejects queued `reacquiring` `use` waiters with `HOLD_FAILED`),
     report the defect, and run `failed` if declared.
4. **Past `limits.steps` (`w.refusing === true`, `host.step-limit`).** Teardown of already-leaving holds still completes
   (`leaving-acquire` on `acquired(ok)` and `leaving-update` on `updated` still emit `release(reason: 'leave')` ->
   `releasing`, and `releasing` deletes its entry on `released`, keeping `drain.stop-is-never-refused` intact).
   Non-leaving entries never launch new `acquire(gen + 1)` or `updateHold` past `limits.steps` (matching
   `reference/index.ts:2278, 2302`):
   - `acquiring` clears `hasPending` and settles to `held` on `acquired(ok)` (no `updateHold`, no `declared.acquired`),
     or to `failed` with `dropHold(hold, 'failed', failure)` on `acquired(failed)` (raising a defect only when
     `declared.failed === undefined`, matching `reference/index.ts:2490`).
   - `updating` on `updated`:
     - if `updateAborted && outcome.failure?.timedOut`: reports the timeout defect, clears `updateId`/`updateAborted`,
       transitions to `reacquiring-release`, and emits `release(hold, gen, fn, reason: 'reacquire')` (settling via the
       `reacquiring-release` rule below so a wedged handle is not left marked `held`);
     - if `!updateAborted && !outcome.ok && declared.failed === undefined`: raises the unhandled-failure defect
       (`work.unhandled-failure-is-a-defect`, matching `acquiring` and `reference/index.ts:2490`) before settling to
       `held`;
     - otherwise clears `hasPending`/`updateId`/`updateAborted` and settles to `held` (no replacement `updateHold`, no
       `declared.failed`).
   - `reacquiring-abort` emits `release(gen, reason: 'reacquire')` -> `reacquiring-release` on `acquired(ok)`, or clears
     `hasPending` and moves to `failed` + `dropHold(hold, 'failed', failure)` on `acquired(failed)`.
   - `reacquiring-release` on `released` (`ok` or failed) reports the release failure/timeout defect when `!outcome.ok`
     (`work.unhandled-failure-is-a-defect`, `reference/index.ts:2530-2531`), sets `args = pendingArgs`,
     `hasArgs = true`, clears `hasPending`, moves to `failed`, and emits `dropHold(hold, 'failed', failure)` (using
     `outcome.failure` when `!outcome.ok`, or synthesising `{ kind: 'failed', message: 'the system takes no more steps,
     so re-acquiring <name> was not started' }` matching `reference/index.ts:2316` when `outcome.ok`) so `kernel.idle`
     becomes `true` and a subsequent `stop()` completes cleanly.
5. **Durability gate.** `updateHold`, `reacquireHold`, `dropHold` and `dropWork` are kernel outputs and wait at the
   durability gate like `acquire` and `release`.

## 3. What `use` gives, how a borrow ends, and when it rejects

### 3.1. Scoped `use(name, fn)` rather than bare `await use(name)`

Work receives a scoped borrow function on its contract `WorkScope` (`contract/index.ts:260-284`, untyped) and its typed
door scope `WorkGiven<P, N, Holds>` (`door/index.ts:1049`, passed into `Work<In, Out, P, N, Holds = None>`):

```ts
export interface BorrowScope {
  /** Aborts when work is aborted/dropped (including `asker-gone`) or the hold begins releasing. */
  readonly signal: Dropped
}

export type UseHeld<Holds = None> = <K extends keyof Holds & string, T>(
  name: K,
  fn: (held: Holds[K], scope: BorrowScope) => T | PromiseLike<T>,
) => Promise<T>
```

**Why scoped `use(name, fn)` only (no bare `await use(name)`):**

- A bare `const h = await use('watcher')` gives the runtime no boundary for when the borrow ends short of the whole
  work function settling, pinning `release` across unrelated later awaits.
- Scoped `use(name, fn)` makes the borrow lifetime lexical and automatic: the host inserts the borrow into
  `Holding.borrows` on entry and removes it in `finally` strictly before the returned promise settles — whether `fn`
  returns synchronously, resolves, throws or rejects.
- Per RFC section 4 rule 2 (one form for each thing meant), bare `await use(name)` is **not** offered beside it.
- **Honest limit:** JavaScript cannot stop a buggy callback from stashing `held` in an outer variable and calling it
  after `fn` returns, just as it cannot stop stashing a database handle past `transact(fn)`. Scoped `use` makes the
  intended boundary visible and automatically tracked; leaking the reference past `fn` is a caller bug.

### 3.2. Visibility and door typing (`Shape.holds`)

In `door/index.ts:70-91`, every path-scoped form (`calls`, `arms`, `loads`, `starts`) is declared on `Shape` so sibling
properties (`answers`, `run`, `write`, `calls`, `loads`, `states`) can type against it without circular sibling
inference across one object literal. Borrowable holds follow the exact same pattern:

- **`Shape.holds` and `InferShape`:** `Shape` gains optional `readonly holds?: object` (matching `data?: object` and
  `given?: object` at `door/index.ts:71-72` so `interface` hold tables without an implicit string index signature are
  accepted without `TS2344`, extracted in `HoldsOf<S>` via `S extends { readonly holds: infer H extends object } ? H :
  None`), mapping each borrowable contract hold name to its held handle type (e.g. `holds: { watcher: Watcher }`).
  `InferShape<T>` (`door/index.ts:2212`) adds `'holds'` to its `Pick` so inferred shapes preserve `holds`.
- **`PlainDeclared` exemption (`door/plain.ts`):** `PlainDeclared` validates `data`, `given`, `progress`, `reports`,
  `calls`, events and asks; it explicitly does **not** apply `HeldPlain` to `Shape['holds']`, because held values live
  exclusively in the host and are intentionally non-plain handles (`Watcher`, sockets, clients).
- **`HoldsKey<R, H, S, E, I>` (mirroring `CallsKey` / `ArmsKey` / `LoadsKey`):**
  - Every name declared in `S['holds']` must be declared in `holds: (hold) => ({ ... })` as a contract hold whose
    `acquire` returns `S['holds'][K] | PromiseLike<S['holds'][K]>`; its `update` and `release` automatically receive
    `held: S['holds'][K]`. Short holds (`ShortHold`) are not assignable to a `Shape.holds` entry.
  - Holds **not** listed in `Shape.holds` (all short holds and any contract hold that work never borrows) continue to
    compile with no `Shape.holds` declaration — zero existing exemplars or states need to change.
  - **`HoldsAt<R, H>` shadowing:** merges `holds` from root `R` down state path `H` with `Omit<Outer, keyof Inner> &
    Inner` (not `DeclaredAt`'s plain `&`, which would intersect shadowed handle types into `Outer & Inner`).
  - `WorkGiven<P, N, Holds = None>` (passed to `Work<In, Out, P, N, Holds = None>`, re-exported by `package/index.ts`)
    receives `readonly use: UseHeld<Holds>` (accepting `never` when `Holds` is `None`; `UseHeld` leaves `Holds`
    unconstrained so generic `HoldsAt<R, H>` and `interface` hold tables satisfy it without `TS2344`).
    `DirectPhasesNoDone` (`door/index.ts:1185`) and `AnswerBuilder` (`door/index.ts:1221`) thread `H extends string` so
    `HoldsAt<R, H>` reaches `answer({ work })` as well.
- **Work only, never step handlers.** Step scopes (`on`, `internal`, `entered`, `exit`, `prepare`, `done`, `progress`,
  `expired`, `updated`, `acquired`, `failed`, `args`) never receive `use`.
- **Started children excluded.** A child state started via `starts` is an independent state machine with its own
  address and lifetime; its work cannot `use` holds of its starter.
- **Short hold isolation at run time.** Even if an untyped JS caller invokes `use` on a short hold, `door/forms.ts`'s
  `shortHold` keys its `{ abort, cleanup }` record in a module-private `WeakMap` on a frozen empty token (`{}`), so
  internal cleanup closures are never exposed through `use`.

### 3.3. Resolution and rejection table

Every runtime rejection uses an `Error` with a stable `code` (`HOLD_LEFT`, `HOLD_FAILED`, `HOLD_UNKNOWN`,
`WORK_DROPPED`). If work does not catch it, the host normalises the thrown `Error` into `WorkFailure`
(`{ kind: 'failed', message, error: { name, message, code, ... } }`) under row 4's rule (`host/index.ts:445-466`).

| Situation when `use(name, fn)` is called | Behaviour |
|---|---|
| `fn` is not a function | Rejects with `TypeError`. |
| Work has already settled, been aborted (including `asker-gone`), or been dropped (`!live.has(work)`, matching `host/index.ts:704, 791, 970`) | Rejects immediately with `Error` (`code: 'WORK_DROPPED'`); `fn` never runs. |
| `name` is not in the work's `launch.holds` map | Raises a defect and rejects immediately with `Error` (`code: 'HOLD_UNKNOWN'`). |
| `Holding.state` is `'held'` (covers kernel `held` and `updating`) | Adds borrow to `Holding.borrows` for current `gen`, runs `fn(kept, { signal: borrowSignal })`, removes borrow in `finally`, resolves/rejects with `fn`'s outcome. |
| `Holding.state` is `'acquiring'` or `'reacquiring'` | Enqueues waiter on `Holding.waiters`. If `case 'abort'` runs for `work` (from `asker-gone` or `leave()`/`drop()`, matching `host/index.ts:970-973`) while waiting, removes waiter and rejects with `WORK_DROPPED` (and aborts any active `borrowSignal`, while `releaseTimeoutMs` remains armed strictly on `dropWork`). Only while `Holding.state === 'acquiring'` (neither `'reacquiring'` nor `'left'`/`'releasing'`): `acquire` landing `ok` wakes waiters; after resuming from the waiter promise, `use()` re-checks `closed === undefined && live.has(work) && holdings.get(holdId) === holding && holding.state === 'held'` before inserting the `Borrow` and invoking `fn(kept, { signal })` (re-queuing if `'reacquiring'`/`'acquiring'`, or rejecting with `WORK_DROPPED`/`HOLD_LEFT`/`HOLD_FAILED` if `declared.acquired` or a synchronous step left or failed the hold before the microtask resumed — preventing use-after-release). When `acquire` fails in `'acquiring'` or `'reacquiring'`, the host clears `acquiringGen`/`acquireTimer` and keeps `Holding.state` and `waiters` intact while delivering `acquired(failed)` to the kernel: the kernel then drives Pass 1 uniformly — either emitting `acquire(gen + 1, pendingArgs)` (keeping waiters queued) or emitting `dropHold('failed', failure)` (moving `Holding.state` to `'failed'` and rejecting waiters with `HOLD_FAILED` only after the step commits and passes the durability gate). If `dropHold('leave')`, `release(reason: 'leave')`, or gate close arrives first, rejects waiters with `HOLD_LEFT` (and when a still-acquiring hold later fails in `'left'`/`'releasing'` or `closed !== undefined`, host deletes `Holding`). |
| `Holding.state` is `'failed'` | Rejects immediately with `Error` (`code: 'HOLD_FAILED'`, carrying `failure.message`). |
| `Holding.state` is `'releasing'`, `'left'`, deleted, or gate is closed | Rejects immediately with `Error` (`code: 'HOLD_LEFT'`). Never grants a new borrow once leaving starts. |

**Why `use` does not block behind `updating`:** RFC section 6.4 specifies that `use` resolves at once when the hold is
live. Blocking `use` on `updating` while blocking `update` on active borrows deadlocks nested `use('a', () => use('a',
...))` and cross-hold `use('a')`/`use('b')`. Because `update` mutates `held` in place and preserves identity,
concurrent and nested borrows are deadlock-free; any resource needing mutual exclusion with its own `update` queues
internally.

## 4. `release` while borrowed, and borrowers blocked on a call only `release` unblocks

### 4.1. Normal borrow-draining protocol

When the host receives `{ kind: 'release', hold, gen, fn, reason }`:

1. **Transition `Holding.state` (in Pass 1 of the step's batch):**
   - If `reason === 'leave'`: set `Holding.state = 'releasing'` (terminal), reject any remaining `waiters` with
     `HOLD_LEFT`, and refuse all future `use` calls with `HOLD_LEFT`.
   - If `reason === 'reacquire'`: set `Holding.state = 'reacquiring'` so future `use` calls queue in `waiters` for
     `gen + 1` instead of borrowing the departing `gen`. (If `dropHold(hold, 'leave')` arrives later while this
     `release` is still running, Pass 1 transitions `Holding.state` from `'reacquiring'` to `'releasing'` and rejects
     all queued `waiters` with `HOLD_LEFT`.)
2. **Abort active borrows on `gen` (in Pass 2):** abort the `borrowSignal` of every `Borrow` in `Holding.borrows`. (On
   state exit, the work's own `signal` was also aborted in the same step; aborting `borrowSignal` notifies borrowers on
   re-acquire while the state stays active too.)
3. **Wait for borrows, then release (in Pass 2), and clean up when `release` ends:**
   - If `Holding.borrows.size === 0`, set `releaseStarted = true` and invoke `fn(kept)` immediately.
   - If `Holding.borrows.size > 0`, set `releaseQueued = true` and defer invoking `fn(kept)` until the last active
     borrow's `finally` runs (which clears `borrowTimer`, clears `releaseQueued = false`, and sets
     `releaseStarted = true`), bounded by `borrowTimeoutMs` (section 4.2).
   - When `release` settles (`ok` or failed) or `releaseTimeoutMs` expires (for both `'leave'` and `'reacquire'`): clear
     `releaseTimer = undefined`, `releaseStarted = false`, `hasKept = false`, and `kept = undefined`, and delete
     `Holding` from `holdings` iff `Holding.state === 'releasing' || closed !== undefined` (retaining `Holding` in
     `'reacquiring'` until `acquire(gen + 1)` or `dropHold` arrives, and never leaving stale `hasKept`/`releaseStarted`
     for a later `gen + 1` or `close()`).
4. **Host deletion rule on `dropHold(hold, 'leave')`:** In Pass 1, the host sets `Holding.state` to `'releasing'` (if
   `releaseStarted || releaseQueued` or this batch initiates a `release` for `hold`) or `'left'` (otherwise) and
   rejects all queued `waiters` with `HOLD_LEFT`. After Pass 2 completes, it deletes `Holding` immediately **only**
   when `!hasKept && acquiringGen === undefined && updateInFlight === undefined && !releaseStarted && !releaseQueued`;
   otherwise it retains `Holding` until the in-flight operation or gated `release` finishes (preventing watermark races
   where `acquire`/`update` settled before the leaving commit left the gate).
5. **Host tracks borrows, not the kernel.** Keeping `borrows` in `host/` avoids two store-committed kernel steps on
   every `use()` call and keeps ephemeral in-process borrows out of durable state.

### 4.2. Borrowers blocked on a call that only `release` unblocks

Some external handles (a PTY, socket, file descriptor or stream) have blocking operations that accept no `AbortSignal`
and unblock only when closed. Two layers prevent deadlock without adding a fourth lifecycle callback to `Hold`:

1. **Immediate clean path (zero defects):** `use(name, (held, { signal }) => ...)` passes `borrowSignal`, which aborts
   as soon as leaving or re-acquisition begins. An author wrapping a close-to-unblock handle cancels pending I/O from
   `signal` (or triggers an idempotent close/destroy on abort, since every borrower on the departing generation is
   being aborted). The blocked call rejects at once, `use` unwinds, `borrows.size` reaches `0`, and `release(held)`
   runs immediately with zero defects.
2. **Mandatory safety net (bounded borrow wait):** When `borrows.size > 0` at `release` time, the host schedules a
   timer via its injected `Clock` for `borrowTimeoutMs` (default `5_000` ms, configurable on host/runtime/package
   options; deterministic under `manualClock()` and `sim/` with zero wall-clock sleeps).
   - If all borrows finish before `borrowTimeoutMs`: the timer is cancelled and `release(held)` runs cleanly.
   - If `borrowTimeoutMs` expires while `borrows.size > 0`:
     1. The host reports a **defect** naming the hold, its ref and the count of stuck borrows (`"<where>'s hold <name>
        still had <k> active borrow(s) after <ms> ms: releasing anyway"`), fulfilling RFC section 6.4 ("a borrower that
        does not let go is a defect").
     2. The host clears `borrowTimer = undefined`, clears `releaseQueued = false`, clears `Holding.borrows` (so a
        wedged `gen` borrow never lingers into `gen + 1` after a re-acquire), sets `releaseStarted = true`, and
        **proceeds to call `release(held)` anyway**. If the borrower was blocked on a call only `release` unblocks,
        calling `release` unblocks it; if wedged forever, the external resource is still released.
     3. In `use()`'s `finally`, the host triggers deferred release ONLY when
        `holding.borrows.delete(borrow) && holding.gen === borrow.gen && holding.releaseQueued && holding.borrows.size
        === 0`. Because `borrowTimeoutMs` cleared `Holding.borrows`, `holding.borrows.delete(borrow)` returns `false`
        for any late stuck borrow — even in the `'reacquiring'` window after `release(gen)` cleared `releaseStarted` —
        so it does nothing, never double-releasing and never touching `gen + 1`.

## 5. Bounding a `release` or cleanup that never settles, and what `drain` says

Today `held.release-is-awaited`, `drain.waits-for-everything` and `door.cleanup-waited` wait without bound: a
`release`, short-hold cleanup, `defer` cleanup, or uncooperative aborted `acquire`/`update` whose promise never settles
hangs `stop()` and `drain(owner)` forever.

### 5.1. Bounded teardown via the host `Clock`

The host gains one teardown bound option, `releaseTimeoutMs` (default `10_000` ms, driven by the host's `Clock` so
tests advance time deterministically; `Infinity` opts out explicitly):

- **Applies to all four teardown waits once leaving/aborting begins:**
  1. **Any `release(held)` call** (covering contract `release` and short-hold returned cleanups). Timer starts when
     `fn(kept)` is invoked (after any borrow wait finishes).
  2. **Any dropped `work`** after `{ kind: 'dropWork', work }` leaves the gate (emitted by `leave()`/`drop()` whenever
     `work.flying` becomes `false`, regardless of whether an earlier `asker-gone` already set `work.aborted = true`,
     and withdrawn by `unsent` if begun and dropped in the same step). Arming on `dropWork` — never on advisory
     `asker-gone` `abort(workId)` — keeps `answer.done-while-active` (`conformance/asks.ts:333-342`) intact while
     still bounding uncooperative aborted work and `defer` cleanups after an earlier `asker-gone` (started only if the
     work is still landing and has no teardown timer yet).
  3. **Any aborted `acquire`** after `reacquireHold(hold, gen)` (started **only if** `holding.acquiringGen === gen &&
     holding.acquireTimer === undefined`) or `dropHold(hold, 'leave')` (started **only if**
     `holding.acquiringGen !== undefined && holding.acquireTimer === undefined`) leaves the gate — guarding against
     both an already-settled `acquire` behind the gate and duplicate timers.
  4. **Any aborted `update`** after `abort(updateId)` leaves the gate (whether overtaken or leaving) — started **only
     if** `holding.updateInFlight === updateId && holding.updateTimer === undefined` (still in flight and not already
     timed).
- **Normal case (settles before `releaseTimeoutMs`):** `drain` and `stop` wait for every operation and report zero
  defects — `held.release-is-awaited`, `drain.waits-for-everything` and `door.cleanup-waited` hold unchanged.
- **Timeout case (still pending at `releaseTimeoutMs`):**
  1. The host stops waiting on that call. Late rejections are caught and reported as defects (never unhandled
     rejections). If an abandoned `acquire` ever resolves late with a resource value, the host immediately invokes
     `release(lateValue)` bounded by a **local** timer (never reusing `holding.releaseTimer`, so it cannot collide with
     `gen + 1`) with any error or timeout reported as a defect.
  2. The host delivers the matching kernel input with `WorkFailure` (`kind: 'failed'`, `timedOut: true`):
     - `released`: `{ kind: 'released', hold, gen, outcome: { ok: false, failure: { kind: 'failed', message, timedOut:
       true } } }`
     - `settled`: `{ kind: 'settled', work, outcome: { ok: false, failure: { kind: 'failed', message, timedOut:
       true } } }`
     - `acquired`: `{ kind: 'acquired', hold, gen, outcome: { ok: false, failure: { kind: 'failed', message, timedOut:
       true } } }`
     - `updated`: `{ kind: 'updated', hold, update, outcome: { ok: false, failure: { kind: 'failed', message,
       timedOut: true } } }`
  3. The kernel:
     - Emits a **defect** naming the state, hold/work name, phase and timeout.
     - Appends a distinct entry to every matching pending `Stopping`'s `gaveUp` list:
       - `"<where>'s hold <name> (release timed out)"` / `"(acquire timed out)"` / `"(update timed out)"`;
       - `"<where>'s <kind> (cleanup timed out)"` for `write` and `run` (whose `kind === name`, matching
         `reference/index.ts:1028`) or `"<where>'s <kind> <name> (cleanup timed out)"` for named work (`answer`,
         `call`, `load`), appended even if an answer was already listed in `gaveUp` for its dropped `done` so callers
         can distinguish a hung teardown from an ordinary dropped ask.
     - Advances the state machine while preserving the single-in-flight invariant so `stop()` and `drain(owner)` settle:
       - `releasing` / `leaving-acquire` / dropped `work`: removes entry and calls `joined(w)`.
       - `leaving-update`: emits `release(hold, gen, fn, reason: 'leave')` and moves to `releasing` (so the live handle
         is still released, bounded by its own `releaseTimeoutMs`).
       - `updating` (`updateAborted === true`, overtaken while entered): **never** launches the replacement `updateHold`
         concurrently on the wedged handle. Clears `updateId`/`updateAborted`, keeps `pendingArgs`, transitions to
         `reacquiring-release`, and emits `release(hold, gen, fn, reason: 'reacquire')` so `release` closes the wedged
         handle and (only if `release` succeeds) acquires a fresh `gen + 1` with `pendingArgs`.
       - `reacquiring-release`: moves to `failed` with `args = pendingArgs`, `hasArgs = true`, `hasPending = false`,
         `pendingArgs = undefined`, `lastVisible = visible(r, depth)`, and emits `dropHold(hold, 'failed', failure)` —
         never acquires on top of an un-released handle.
       - `reacquiring-abort`: proceeds to `acquire(gen + 1, pendingArgs)` (any late resolution of `gen` is released by
         the host as above).
- **What `drain` returns:** `drain(owner)` and `stop()` keep their existing return type `Promise<readonly string[]>`.
  Timed-out teardowns surface loudly as defects and visibly in `gaveUp` with no public signature change.
- **Closed gate (`close()` and `settled()`):** `close()` remains synchronous (`void`, `host/index.ts:243`,
  `runtime/index.ts:335`). It kicks off outside teardown with no further kernel steps using `Holding`'s explicit
  in-flight flags (`acquiringGen`, `updateInFlight`, `hasKept`, `releaseQueued`, `releaseStarted`):
  - Aborts every `acquire`, `update`, `work` and `borrow` signal and rejects all `use` waiters with `HOLD_LEFT`.
  - **In-flight `work` / `defer` cleanups:** for every still-landing `work` that does not yet have a teardown timer,
    arms `releaseTimeoutMs`; on expiry, decrements `landing` once, ignores late resolution, catches any late rejection
    as a defect, and reports a teardown-timeout defect — so `settled()` never hangs on hung `work` or `defer` cleanups
    after a direct `close()`.
  - **`quiet()` / `landing` accounting for `releaseQueued`:** `host/index.ts:575-580`'s `quiet()` check requires not
    only `landing === 0` but also zero `Holding` entries with `releaseQueued || releaseStarted || acquiringGen !==
    undefined || updateInFlight !== undefined` (or increments `landing` when setting `releaseQueued` and transfers it
    into `release`), so `settled()` never resolves prematurely while a borrow-draining `release` is still waiting on
    `borrowTimer`.
  - Dispatches each `Holding` through four **mutually exclusive** branches:
    1. `if (releaseStarted || releaseQueued)`: set `Holding.state = 'releasing'` (so an in-progress `reacquire` release
       cleans up `Holding`) and do nothing extra — never double-releasing or overwriting an active `borrowTimer` /
       `releaseTimer`.
    2. `else if (acquiringGen !== undefined)`: arm `acquireTimer` for `releaseTimeoutMs` only if `acquireTimer ===
       undefined`; if `acquire` lands `ok`, set `releaseStarted = true` and call `release(kept)` bounded by
       `releaseTimeoutMs`.
    3. `else if (updateInFlight !== undefined)`: arm `updateTimer` for `releaseTimeoutMs` only if `updateTimer ===
       undefined`; once `update` settles **or `updateTimer` fires**, wait for any active borrows (setting
       `releaseQueued = true`, bounded by `borrowTimeoutMs`), then clear `releaseQueued`, set `releaseStarted = true`,
       and call `release(kept)` bounded by `releaseTimeoutMs` (never running `update` and `release` concurrently, and
       never leaking `kept` if `update` hangs).
    4. `else if (hasKept)`: wait for any active borrows (setting `releaseQueued = true`, bounded by `borrowTimeoutMs`),
       then clear `releaseQueued`, set `releaseStarted = true`, and call `release(kept)` bounded by `releaseTimeoutMs`.
  - Per RFC section 5.6, `settled()` awaits completion of those teardowns after `close()`.

## 6. What each looks like in the configuration (and what stays outside)

### 6.1. Kernel configuration (`Cfg`, plain data only)

The held value itself **never** appears in `Cfg`, `Snapshot`, store rows or `StepLog`. `HoldEntry` in `Cfg.holds`
holds only identifiers, status, plain `args` data, plain `WorkFailure` data, and the definition's `release` reference
(allowed by RFC section 6.1 table row 1):

```ts
interface HoldEntry {
  readonly id: number
  /** Monotonic generation of this hold slot: 1 on initial acquire, +1 on each re-acquire or recovery from failed. */
  readonly gen: number
  readonly run: number
  readonly ref: string
  readonly entry: number
  readonly where: string
  readonly name: string
  readonly status:
    | 'acquiring'
    | 'held'
    | 'updating'
    | 'reacquiring-abort'
    | 'reacquiring-release'
    | 'leaving-acquire'
    | 'leaving-update'
    | 'releasing'
    | 'failed'
  /** Plain `args` currently acquired or being acquired/updated to (never the held handle). */
  readonly args: unknown
  /** False only when entry `args` failed before any valid value existed. */
  readonly hasArgs: boolean
  /** Frozen `visible(r, depth)` last passed to `hold.args`, so child steps skip re-eval and halted steps catch up. */
  readonly lastVisible: Data
  /** Latest plain `args` queued while `acquiring`, `updating` or `reacquiring-*`. */
  readonly pendingArgs: unknown
  /** Distinguishes `pendingArgs === undefined` from no queued update. */
  readonly hasPending: boolean
  /** Operation id of the in-flight `updateHold` output, or `undefined` when idle. */
  readonly updateId: number | undefined
  /** Whether `abort(updateId)` was already emitted for the in-flight update. */
  readonly updateAborted: boolean
  /** Plain failure summary kept while `status === 'failed'` so `use` reports `HOLD_FAILED` with its reason. */
  readonly failure: WorkFailure | undefined
  readonly release: Hold['release']
  readonly line: readonly number[]
  readonly owner: string | undefined
}
```

- **`Item` (`Cfg.kept`, `reference/index.ts:182`):** gains `readonly holdGen?: number` beside `readonly hold?: number`
  so `takeEvent()` re-checks `reporting(w, item.hold, item.holdGen)` on postponed/re-queued reports and drops reports
  postponed across a re-acquire.
- **`kernel.idle(config)`:** `cfg.work.length === 0 && cfg.holds.every((h) => h.status === 'held' || h.status ===
  'failed')`. Every other hold status keeps `idle` `false`.
- **`kernel.size(config)`:** When a state leaves, `failed` entries are deleted immediately (with `dropHold('leave')`),
  so `size` returns to baseline once states leave.

### 6.2. Kernel inputs, outputs and `WorkScope` (`contract/index.ts`)

```ts
// WorkFailure preserves `kind: 'failed'` and `error?: unknown` (contract/index.ts:332-336), adding only `timedOut`:
export interface WorkFailure {
  readonly kind: 'failed'
  readonly message: string
  readonly error?: unknown
  readonly timedOut?: true
}

// WorkScope (contract/index.ts:260-284) gains untyped `use`:
//   readonly use: <T>(
//     name: string,
//     fn: (held: unknown, scope: { readonly signal: WorkScope['signal'] }) => T | PromiseLike<T>,
//   ) => Promise<T>

// Inputs (added/updated):
| { readonly kind: 'acquired'; readonly hold: number; readonly gen: number; readonly outcome: Settled }
| { readonly kind: 'updated'; readonly hold: number; readonly update: number; readonly outcome: Settled }
| { readonly kind: 'reported'; readonly hold: number; readonly gen: number; readonly event: AnyEvent }
| { readonly kind: 'released'; readonly hold: number; readonly gen: number; readonly outcome: Settled }

// Outputs (added/updated):
| {
    readonly kind: 'acquire'
    readonly hold: number
    readonly gen: number
    readonly ref: string
    readonly fn: Acquire
    readonly input: unknown
    readonly release: Hold['release']
  }
| {
    readonly kind: 'updateHold'
    readonly hold: number
    readonly gen: number
    readonly update: number
    readonly fn: UpdateHold
    readonly input: unknown
  }
| { readonly kind: 'reacquireHold'; readonly hold: number; readonly gen: number }
| {
    readonly kind: 'release'
    readonly hold: number
    readonly gen: number
    readonly fn: Hold['release']
    readonly reason: 'leave' | 'reacquire'
  }
| {
    readonly kind: 'dropHold'
    readonly hold: number
    readonly reason: 'leave' | 'failed'
    readonly failure?: WorkFailure
  }
| { readonly kind: 'dropWork'; readonly work: number }
// `launch` gains:
//   readonly holds?: Readonly<Record<string, number>>
// mapping every hold name declared along the work's state path (innermost winning) to its stable `HoldEntry.id`.
```

### 6.3. Host-only state, `Calls` port and `sim/` (`host/index.ts`, `sim/index.ts`)

```ts
interface Borrow {
  readonly work: number
  /** Generation this borrow holds, checked in `use()`'s `finally` so a late wedged borrow skips `gen + 1`. */
  readonly gen: number
  /** Uses `host/index.ts:33-34`'s `Aborts` alias (not DOM `AbortController`, absent under `lib: ["es2022"]`). */
  readonly controller: Aborts
}

interface Holding {
  readonly hold: number
  gen: number
  /** `undefined` only when created by `dropHold('failed')` after entry `args` failed before any `acquire`. */
  release: Hold['release'] | undefined
  state: 'acquiring' | 'held' | 'reacquiring' | 'releasing' | 'failed' | 'left'
  /** Explicit in-flight flags so `close()` never runs concurrent acquire/update/release or double-releases. */
  acquiringGen: number | undefined
  updateInFlight: number | undefined
  /** True while a `release` is waiting for active borrows to drain before invoking `fn(kept)`. */
  releaseQueued: boolean
  releaseStarted: boolean
  hasKept: boolean
  kept: unknown
  failure: WorkFailure | undefined
  readonly borrows: Set<Borrow>
  readonly waiters: Set<{
    readonly work: number
    readonly resolve: () => void
    readonly reject: (error: Error) => void
  }>
  borrowTimer: (() => void) | undefined
  acquireTimer: (() => void) | undefined
  updateTimer: (() => void) | undefined
  releaseTimer: (() => void) | undefined
}
```

- Every non-plain object (`kept`, `Aborts` controllers, waiter closures, timer cancel handles) lives exclusively in
  `host/`'s `holdings: Map<number, Holding>`, outside `Cfg` and outside every snapshot.
- In `host/`'s `go` dispatch loop, Pass 1 is the sole pass that creates/updates `Holding.state` and rejects `waiters`
  for a step's output batch (`acquire`, `reacquireHold`, `release`, `dropHold`), while Pass 2 never mutates
  `Holding.state` and executes `calls` (`work`, `acquire`, `update`, `release`), signal aborts, timers, and post-pass
  `dropHold('leave')` deletion checks — ensuring synchronous `direct` `Calls` always observe the step's final
  `Holding.state` without Pass 2 clobbering later same-batch transitions.
- `live` event-reporting checks match the exact `(hold, gen)` pair so stale callbacks from `gen - 1` cannot report
  under `gen`.
- **`Calls` port (`host/index.ts:94-99`) and `sim/index.ts:27, 423-438`:** `Calls` widens its `what` parameter from
  `'work' | 'acquire' | 'release'` to `'work' | 'acquire' | 'update' | 'release'`. For `updateHold`, `host/` passes
  `output.hold` as `id` (`calls('update', output.hold, ...)`) so every lifecycle call for one hold stays on
  `lane(\`hold ${hold}\`)` in `sim/index.ts:423-438`. Per RFC section 5.2 (simulated ports fail every way a real port
  can), `sim/index.ts`'s `CallsFault` adds `'update-throws'` and `'update-rejects'`, and `sim/` tracks `Kept.owed` via
  an in-flight counter rather than a single boolean so late settlement of an abandoned timed-out call never clears
  `owed` for a live `release` or `gen + 1` `acquire`.

### 6.4. Surface and `graph/` impact

- **Zero new top-level state keys:** `update` and `reconcile` are optional fields inside `holds`, and `use` is a method
  on `WorkScope` / `WorkGiven`. The ledger of forms (`tools/forms.mjs`) stays at 15 forms.
- **`graph/` (`graph/tables.ts:86-90`):** RFC section 12 freezes `graph/`'s analyser logic, while
  `checks/graph/graph-definitions.test.mts` (`graph.keys-said`) checks `graph/tables.ts` directly against
  `contract/index.ts`'s `Def`. Adding `update` and `reconcile` to `Hold` therefore requires one mechanical table-row
  update in `graph/tables.ts:89`:
  `options: { steps: { acquired: 0, failed: 1 }, ofData: ['args'], outside: ['acquire', 'update', 'release'], values:
  ['reconcile'] }`.
  Because `graph/analyse.ts:2491-2493` already walks every `outside` option of `holds` with `scan(item.node, here)` to
  collect `report(...)` edges, `update`'s `report` calls are discovered automatically with zero changes to
  `graph/analyse.ts`.

## 7. Alternatives considered and turned down

| Considered | Why turned down | What would reopen it |
|---|---|---|
| Bare `await use(name)` alongside or instead of `use(name, fn)` | Gives no borrow boundary short of work settling, holding `release` across unrelated later awaits; two spellings violate RFC section 4 rule 2 | A counted real apack use where work must interleave borrowing with an external coroutine that cannot be structured inside a callback |
| Separate `interrupt?: (held) => void` hook on `Hold` for close-to-unblock handles | Adds a fourth lifecycle callback before any real apack hold proves `borrowSignal` + `borrowTimeoutMs` insufficient | A real apack hold with a non-idempotent close that must unblock multiple concurrent borrowers before an async `release` runs |
| Tracking active borrows in `Cfg` via kernel `borrow`/`unborrow` steps | Writes two store steps per `use()` call and stalls borrows behind the durability gate | A need for durable, crash-surviving borrow records (impossible anyway since held handles do not survive process crash) |
| Blocking `use` behind an in-flight `update` (read-write lock) | Deadlocks nested `use('a', () => use('a', ...))` and cross-hold `use('a')`/`use('b')` when an update arrives between them | Never as a bare lock; a resource needing mutual exclusion between its own update and calls queues internally |
| Returning a new `held` value from `update` | Splits handle identity across concurrent borrowers; replacing a handle is already what omitting `update` (release + re-acquire) expresses | A real apack resource that is immutable-handle-on-update and cannot wrap a mutable box inside `acquire` |

## 8. Sketch of `exemplars/open-files.ts` against this design

`exemplars/open-files.ts` on the tree is **not** modified by this design note so the repository continues to compile.
Below is how `exemplars/open-files.ts` reads under this design, matching `tsconfig.base.json` (`"lib": ["es2022"],
"types": []` using `Dropped` rather than DOM `AbortSignal`) and `exemplars/host.ts` (`ask` returning `Promise<Outcome>`,
`stop` returning `void`, `settled()` awaiting teardown). `OPEN` and `CLOSE` update plain `data.open`, `update`
reconciles watched paths on the live `Watcher` without releasing it, `FS_EVENT` reports disk events, and `CHECK`
borrows the live `Watcher` via scoped `use('watcher', ...)`.

```ts
// Sketch against docs/held-finished.md — not compiled on the tree until the implementation row.
import { given, type Kernel } from '../contract/index.ts'
import { answered, state, type Dropped } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

interface Watcher {
  readonly sync: (paths: readonly string[]) => void | Promise<void>
  readonly checkOpen: (signal: Dropped) => Promise<readonly string[]>
  readonly close: () => void | Promise<void>
}
type Watch = (root: string, changed: (path: string) => void) => Watcher

type Shape = {
  given: { root: string }
  data: { open: readonly string[]; changed: readonly string[] }
  holds: { watcher: Watcher }
}
type Events = { type: 'OPEN'; path: string } | { type: 'CLOSE'; path: string }
type Asks = { CHECK: { answer: void } }
type Raised = { type: 'FS_EVENT'; path: string }

export const openFiles = (watch: Watch) =>
  state<Shape, Events, Asks, Raised>()({
    data: { root: given, open: [], changed: [] },
    holds: (hold) => ({
      watcher: hold({
        args: (data) => ({ root: data.root, open: data.open }),
        acquire: ({ root, open }, { report }) => {
          const watcher = watch(root, (path) => report({ type: 'FS_EVENT', path }))
          void watcher.sync(open)
          return watcher
        },
        update: (watcher, { open }) => watcher.sync(open),
        release: (watcher) => watcher.close(),
      }),
    }),
    on: {
      OPEN: ({ path }, { data }) =>
        data.open.includes(path) ? undefined : { data: { open: [...data.open, path] } },
      CLOSE: ({ path }, { data }) => ({
        data: {
          open: data.open.filter((other) => other !== path),
          changed: data.changed.filter((other) => other !== path),
        },
      }),
    },
    internal: {
      FS_EVENT: ({ path }, { data }) =>
        data.open.includes(path) && !data.changed.includes(path)
          ? { data: { changed: [...data.changed, path] } }
          : undefined,
    },
    answers: (answer) => ({
      CHECK: answer({
        work: (_args, { use }) => use('watcher', (watcher, { signal }) => watcher.checkOpen(signal)),
        done: (outcome, { data }) => {
          if (!outcome.ok) return answered(undefined)
          const added = outcome.value.filter(
            (path) => data.open.includes(path) && !data.changed.includes(path),
          )
          return answered(
            undefined,
            added.length === 0 ? undefined : { data: { changed: [...data.changed, ...added] } },
          )
        },
      }),
    }),
  })

export const run = async (kernel: Kernel): Promise<void> => {
  const events: string[] = []
  const listeners = new Map<string, (path: string) => void>()
  let watched: readonly string[] = []
  let checkSignal: Dropped | undefined
  let resolveCheck: ((paths: readonly string[]) => void) | undefined
  const watch: Watch = (root, changed) => {
    events.push(`acquire:${root}`)
    listeners.set(root, changed)
    return {
      sync: (paths) => {
        watched = [...paths]
        events.push(`sync:${paths.join(',')}`)
      },
      checkOpen: (signal) =>
        new Promise((resolve) => {
          checkSignal = signal
          resolveCheck = resolve
        }),
      close: () => {
        events.push(`close:${root}`)
      },
    }
  }
  const h = host(kernel)
  h.start('files', openFiles(watch), { root: '/repo' })
  await h.settled()
  equal(events, ['acquire:/repo', 'sync:'], 'acquired once with empty open list')

  h.send('files', { type: 'OPEN', path: 'a.ts' })
  await h.settled()
  equal(watched, ['a.ts'], 'OPEN updates the live watcher in place without releasing it')
  equal(events, ['acquire:/repo', 'sync:', 'sync:a.ts'], 'no second acquire or close')

  const disk = listeners.get('/repo') as (path: string) => void
  disk('a.ts')
  disk('b.ts')
  equal(h.read('files')?.data['changed'], ['a.ts'], 'live watcher still reports FS_EVENT for open files')

  h.send('files', { type: 'OPEN', path: 'b.ts' })
  await h.settled()
  const checking = h.ask('files', 'CHECK', {})
  await h.turn()
  resolveCheck?.(['b.ts'])
  await checking
  equal(h.read('files')?.data['changed'], ['a.ts', 'b.ts'], 'CHECK borrowed watcher via use()')

  // Stopping while CHECK is borrowing aborts the borrow signal and waits before calling close()
  const second = h.ask('files', 'CHECK', {})
  await h.turn()
  h.stop('files')
  await h.turn()
  ok(checkSignal?.aborted === true, 'leaving aborted the active borrow signal')
  ok(!events.includes('close:/repo'), 'watcher is not closed while a borrow is still unwinding')
  resolveCheck?.([])
  await second
  await h.settled()
  equal(events.at(-1), 'close:/repo', 'watcher closed once the borrow unwound')
  ok(h.idle() && h.defects().length === 0, 'clean shutdown with zero defects')
}
```

## 9. Proposed claims and named cases

Each rule above is stated as a falsifiable claim that the implementation row will add to `tools/claims.mjs`, with
every listed `Needs` kind mapped 1-to-1 to a named case in the matching `KINDS` directory (`tools/claims.mjs:24-51`).
(In addition, `door.short-hold` — whose runtime `real: 5` evidence lives in `checks/real/system.test.mjs` — gains a
marked case confirming `reconcile: 'never'` ignores unrelated data changes, alongside unit coverage in
`checks/door/forms.test.mjs`.)

| Proposed claim id | Claim | Needs | Named cases (one per `Needs` kind) |
|---|---|---|---|
| `held.update-in-place` | When a hold's `args` changes while its state stays entered and `reconcile !== 'never'`, the runtime calls `update(held, nextArgs, scope)` after the commit is durable without releasing or re-acquiring; when no `update` is declared, it releases the old generation and acquires `gen + 1` once that release settles, keeping at most one lifecycle call in flight and dropping reports from stale generations. A hold with `reconcile: 'never'` evaluates `args` once on entry only. | `conformance`, `model`, `differential`, `exemplar` | `conformance/held.ts`: "changing args calls update in place when declared, releases before re-acquiring when not, and ignores changes under reconcile never"; `models/held.ts`: "hold update and re-acquire preserve single-in-flight invariant across every ordering"; `checks/differential/host.test.mjs`: "hold update and re-acquire agree with reference under durability gate and stale-gen reports"; `exemplars/open-files.ts`. |
| `held.update-serialised` | Updates for a hold run one at a time. An update overtaken before it starts is skipped so only the latest `args` runs; one overtaken while running has its signal aborted and its replacement runs after it settles (even if matching pre-update `args`); an `args` change while `acquiring` queues one update after `acquired` unless reverted to acquired `args`; same-step `updateHold` reverts or exits withdraw cleanly; leaving while an earlier `update` runs waits for `updated` before emitting `release`. Aborted update failures are dropped; un-aborted update failures run `failed` or report a defect while keeping the hold live. | `conformance`, `model`, `differential` | `conformance/held.ts`: "updates are serialised, skipped when overtaken queued, aborted when overtaken running, withdrawn on same-step revert or leave, wait before release on leave, and route un-aborted failures to failed or defect"; `models/held.ts`: "hold update under every interleaving with acquire, overtake, failure and leave"; `checks/differential/host.test.mjs`: "serialised hold updates and overtaken aborts match reference". |
| `held.launch-names-holds` | Every `launch` output carries `holds` mapping every hold name declared along the work's state path (innermost winning) to its stable `HoldEntry.id`, and every `failed` hold remains tracked until state exit (emitting `dropHold('leave')` on exit unless newly created and withdrawn in the same step) without carrying any held handle in `Cfg` or snapshots. | `conformance`, `differential` | `conformance/held.ts`: "launch carries path holds map, failed hold recovers on args change and emits dropHold on leave"; `checks/differential/host.test.mjs`: "host deletes failed Holding on dropHold and leaks nothing on state exit". |
| `held.use-borrows` | Work on a state or a state below it may borrow a hold declared in `Shape.holds` on its path via scoped `use(name, (held, { signal }) => ...)` and never in a step handler; `use` runs immediately while `held` or `updating`, waits while `acquiring` or `reacquiring`, rejects with `HOLD_FAILED` when failed or when re-acquire release fails, `HOLD_LEFT` when leaving/left/closed, `WORK_DROPPED` after work settles or drops, and `HOLD_UNKNOWN` (with a defect) for an undeclared name; the held value never appears in `Cfg` or any snapshot. | `types`, `differential`, `real`, `exemplar` | `type-tests/holds.ts`: "use accepts Shape.holds on state path with inner shadowing, preserves holds in InferShape, exempts held handles from PlainDeclared, and refuses short holds, unknown names and step scopes"; `checks/differential/host.test.mjs`: "work borrows a hold with scoped use across acquiring, live, reacquiring, failed, left and dropped states"; `checks/real/holds.test.mjs`: "runtime system work borrows held handles via use() and normalises uncaught UseError into failure.error.code"; `exemplars/open-files.ts`. |
| `held.release-waits-borrows` | When a hold begins releasing (on leave, close or re-acquire), new `use` calls on the departing generation are refused or queued for `gen + 1`, active borrow signals abort, and `release` waits for active borrows to unwind up to `borrowTimeoutMs` on the host clock; if borrows remain past `borrowTimeoutMs`, a defect is reported and `release` proceeds so a borrower blocked on a call only `release` unblocks does not deadlock. | `model`, `differential`, `real` | `models/held.ts`: "release waits for active borrows and aborts their signals before teardown"; `checks/differential/host.test.mjs`: "borrower unwinding on borrowSignal delays release cleanly, and a stuck borrower past borrowTimeoutMs reports a defect and proceeds to release"; `checks/real/holds.test.mjs`: "real clock and AbortSignal borrow drain and timeout release". |
| `drain.teardown-bounded` | Any `release`, short-hold cleanup, dropped work (including its `defer` cleanups), aborted `acquire`, or aborted `update` that does not settle within `releaseTimeoutMs` on the host clock is abandoned with a defect (`WorkFailure.timedOut: true`) and appended to `stop()` / `drain()`'s `gaveUp` list rather than hanging forever; late rejections report a defect with no unhandled rejection, late abandoned acquires are released under an isolated timer, an overtaken `update` timeout transitions through `reacquiring-release` rather than overlapping two updates, and a `reacquiring-release` timeout moves to `failed` without acquiring on top of the un-released handle. | `conformance`, `model`, `differential`, `real` | `conformance/drain.ts`: "timed-out release, acquire, update and dropped-work cleanup raise a defect, finish stop and drain, and append to gaveUp"; `models/held.ts`: "bounded teardown completes drain and close under every hang and late-settlement schedule"; `checks/differential/host.test.mjs`: "hung release, short-hold cleanup, defer cleanup, acquire and update settle drain and close/settled at releaseTimeoutMs with defect and gaveUp"; `checks/real/holds.test.mjs`: "real async hung release and defer cleanup settle drain at releaseTimeoutMs with no unhandled rejection". |

## 10. Open questions for owner review

Before planning the implementation row, confirm these four calls:

1. **Default bounds:** `borrowTimeoutMs = 5_000` ms and `releaseTimeoutMs = 10_000` ms on host/runtime/package options
   (with `manualClock()` driving both in tests). Are these defaults right for apack's pack unload (`drain(packId)`)?
2. **`use` on `reacquiring` holds:** Section 3.3 queues `use` during `reacquiring` so work sees `gen + 1` once acquired
   rather than failing transiently on an `args` change. Confirm this is preferred over rejecting `use` with
   `HOLD_LEFT` during re-acquisition.
3. **Recovery from `failed` on `args` change:** Section 2.2 keeps a failed hold entry in `status: 'failed'` while its
   state stays entered so `use` reports `HOLD_FAILED` with its real reason and a later `args` change retries `acquire`.
   Confirm this is preferred over requiring the state to leave and re-enter to retry a failed hold.
4. **No `interrupt` hook for now:** Section 4.2 relies on `borrowSignal` + `borrowTimeoutMs` without adding a fourth
   lifecycle callback to `Hold`, and section 6.4 notes the required one-line `graph/tables.ts` table update (`outside`
   and `values`) so `graph.keys-said` stays green while `graph/analyse.ts` stays untouched. Confirm both calls.
