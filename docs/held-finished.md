# What is held, finished: `update` and `use`

Design note for [RFC section 6.4](rfcs/held-at-the-edge-where-next.md#64-what-is-held-finished) and row 11 of
[the execution plan](plans/held-at-the-edge-execution.md#11-what-is-held-finished-design-only). No layer code changes
here; this document settles the contract, configuration, host protocol, proposed claims and named cases, and sketches
`exemplars/open-files.ts` against them for owner review before an implementation row is planned.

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

### 2.1. What declares `update`, and when `args` reconciles

A contract `Hold` gains an optional `update` callback beside `acquire` and `release`:

```ts
export interface Hold {
  readonly args?: (data: Data) => unknown
  readonly acquire: Acquire
  readonly update?: (held: unknown, input: unknown, scope: HoldScope) => unknown
  readonly release: (held: unknown) => unknown
  readonly acquired?: (scope: StepScope) => Next | void
  readonly failed?: (failure: WorkFailure, scope: StepScope) => Next | void
  /** Internal to door lowering (`shortHold`): evaluate `args` on entry only, never reconcile on later steps. */
  readonly once?: true
}
```

- **Why `once?: true` exists (`shortHold` compatibility).** Today `door/forms.ts` lowers a short hold
  `hold((data, { signal, report }) => cleanup)` into `{ args: (data) => data, acquire, release }`. Without `once`,
  every unrelated data change in a state with a short hold — such as `LINE` events appending log lines in
  `exemplars/flow-runs.ts` — would tear down and re-acquire the short hold. Setting `once: true` inside `shortHold`
  (not exposed on the door's `HoldOptions` type) preserves `door.short-hold` while letting `args` mean the same thing
  on contract holds as on `loads`, `follows` and `starts`: reconciled whenever its value changes.
- **Reconciliation point.** At the end of each step (during `reconcile`, alongside `loads`, `follows` and `starts`),
  for every active hold on an entered state with `args !== undefined` and `!once`:
  - Call `args(data)` synchronously and check plainness, acyclicity and non-thenability by the same rule as
    `held.declared`. If `args` throws or returns a non-plain value, cycle or thenable, report a defect and leave the
    hold untouched with its previous `args`.
  - Compare `nextArgs` against the hold's target `args` (`hasPending ? pendingArgs : args`) with the kernel's
    structural equality `same`. If equal, do nothing.
  - Because reconciliation runs once at the end of a step after all handlers and `entered` steps finish, a step that
    both enters a state and mutates `data` passes the final `args` directly to `acquire` with no extra `update`.

### 2.2. Serialisation, overtaking and cancellation

**Core invariant:** at most one lifecycle operation (`acquire`, `update` or `release`) and at most one live instance
is in flight for a given hold slot at any time.

| Hold status when `args` changes | With `update` declared | Without `update` declared |
|---|---|---|
| `acquiring` | Keep `acquire` running; store `pendingArgs = nextArgs`, `hasPending = true` (overwriting any earlier queued `pendingArgs`). When `acquired` lands `ok`, if `!same(pendingArgs, args)` start `updateHold` with `pendingArgs`; if reverted back to `args`, skip `update` and enter `held`. | Abort the in-flight `acquire` and enter `reacquiring` with `pendingArgs = nextArgs`, `hasPending = true`. When `acquired` lands `ok`, release the old generation, then acquire the latest `pendingArgs` once `released` lands. If `acquired` failed, acquire `pendingArgs` immediately. |
| `held` | Emit `updateHold` with fresh `updateId`, store `args = nextArgs`, enter `updating`. | Emit `release` for current generation (respecting borrow wait, section 4), enter `reacquiring` with `pendingArgs = nextArgs`, `hasPending = true`. Once `released` lands `ok` and state is still entered, allocate `gen + 1` and emit `acquire` with latest `pendingArgs`. |
| `updating` | Store `pendingArgs = nextArgs`, `hasPending = true` (skipping any previously queued update that had not started). If `!updateAborted`, emit `abort(updateId)` and set `updateAborted = true`. Wait for `updated(updateId)` before starting the replacement `updateHold`. | Not reachable (`updating` requires `update`). |
| `reacquiring` | Not reachable. | Overwrite `pendingArgs = nextArgs`, `hasPending = true` (intermediate values coalesced while old generation finishes releasing). |
| `failed` | Reset to `acquiring` with `gen + 1`, `args = nextArgs`, and emit a fresh `acquire` (a valid new `args` recovers a failed hold). | Same: reset to `acquiring` with `gen + 1`, `args = nextArgs`, and emit a fresh `acquire`. |
| `leaving` / `releasing` | Ignored (state has left). | Ignored (state has left). |

Three subtleties are pinned by this table:

1. **An aborted update always runs its replacement.** Suppose `args` is `A`, changes to `B` (starting `update(B)`),
   then changes back to `A` before `update(B)` settles. Because `update(B)` was aborted mid-flight and may have
   partially mutated the handle before noticing `signal`, the kernel must still run `update(A)` after `updated` lands
   rather than skipping it as equal to the pre-update `A`. By contrast, while `acquiring(A)` is still running, changing
   `B` then back to `A` never started `update(B)`, so comparing `pendingArgs` against `args` (`A`) skips the update.
2. **Scope and return value of `update`.** `update(held, input, scope)` receives the same `HoldScope` (`{ signal,
   report }`) as `acquire`. Its `signal` aborts if this update is overtaken or if the state is left (and ends when the
   update settles, matching the single rule that a signal lives as long as the call it was handed to). `update`
   reconfigures `held` in place and returns `void | PromiseLike<void>` — it never replaces the `held` reference, so
   concurrent borrowers never see a split identity.
3. **Failure handling.**
   - If an update was **aborted** (either overtaken or because its state left), its error or rejection is dropped:
     neither `failed` nor a defect runs. If overtaken and still entered, the queued `pendingArgs` launches next.
   - If an **un-aborted** update throws or rejects, the error goes to the hold's `failed(failure, scope)` handler, or
     reports a defect when `failed` is not declared. The held resource remains alive (`status: 'held'`) with
     `args = attemptedArgs` so unrelated steps do not loop-retry the failed update; `failed` may leave the state (which
     releases the resource cleanly) or keep it so a later `args` change can update again.
   - During `reacquiring` (no `update`), if `release` fails or times out, do **not** launch a new `acquire` on top of a
     failed teardown: move the hold to `status: 'failed'`, report the defect (and run `failed` if declared), and leave
     recovery to a later step or state exit.
4. **Durability gate.** `updateHold` is a kernel output of the step that changed `args`, so it waits at the durability
   gate just like `acquire` and runs only after the step's commit is durable.

## 3. What `use` gives, how a borrow ends, and when it rejects

### 3.1. Scoped `use(name, fn)` rather than bare `await use(name)`

Work receives a scoped borrow function on its `WorkScope`:

```ts
export interface BorrowScope {
  /** Aborts when either the work itself is dropped or the borrowed hold begins releasing (leave, close, re-acquire). */
  readonly signal: Dropped
}

export type UseHeld<Holds extends Record<string, unknown>> = <K extends keyof Holds & string, T>(
  name: K,
  fn: (held: Holds[K], scope: BorrowScope) => T | PromiseLike<T>,
) => Promise<T>
```

**Why scoped `use(name, fn)` only (no bare `await use(name)`):**

- A bare `const h = await use('watcher')` gives the runtime no boundary for when the borrow ends other than the work
  function settling. Work that borrows a handle briefly (e.g. reads a git ref) and then spends seconds doing network
  I/O would pin `release` for the entire work lifetime.
- Scoped `use(name, fn)` makes the borrow lifetime lexical and automatic: the runtime increments the instance's active
  borrow count on entry and decrements it in `finally` strictly before the returned promise settles — whether `fn`
  returns synchronously, resolves, throws or rejects.
- Per RFC section 4 rule 2 (one form for each thing meant), bare `await use(name)` is **not** offered beside it.
- **Honest limit:** JavaScript cannot stop a buggy callback from stashing `held` in an outer variable and calling it
  after `fn` returns, just as it cannot stop stashing a database handle past `transact(fn)`. Scoped `use` makes the
  intended boundary visible and automatically tracked; leaking the reference past `fn` is a caller bug.

### 3.2. Visibility and typing

- **Work only, never step handlers.** `use` is provided on `WorkScope` (`run`, `write`, `load`, `call` and two-phase
  `answer.work`). Step handlers (`on`, `internal`, `entered`, `exit`, `prepare`, `done`, `progress`, `expired`,
  `updated`, `acquired`, `failed`, `args`) never receive `use`, so rolling back a throwing handler never needs to undo
  a call on an external handle.
- **Lexical state path.** Work declared on state `S` may `use` any contract hold declared on `S` or on an ancestor of
  `S` along `S`'s own path (`chain`), with the innermost declaration winning on name collision.
- **Excluded holds.** Short holds (`hold((data, scope) => cleanup)`) have no resource value of their own and are
  excluded from `use` at compile time (and rejected as `HOLD_UNKNOWN` at run time). Started child states (`starts`) are
  separate state machines with independent addresses and lifetimes, so work in a started child cannot `use` holds of
  its starter.

### 3.3. Resolution and rejection table

Every rejection from the runtime itself uses an `Error` with a stable `code` (`HOLD_LEFT`, `HOLD_FAILED`,
`HOLD_UNKNOWN`, `WORK_DROPPED`). If work does not catch it, the host normalises it into `WorkFailure` (`{ message,
code }`) by the existing row 4 rule.

| Situation when `use(name, fn)` is called | Behaviour |
|---|---|
| `fn` is not a function | Rejects with `TypeError`. |
| Work has already settled or been dropped (`work.signal.aborted`) | Rejects immediately with `Error` (`code: 'WORK_DROPPED'`); `fn` never runs. |
| `name` is not a contract hold on the work's state path | Raises a defect and rejects immediately with `Error` (`code: 'HOLD_UNKNOWN'`). |
| Hold is `held` or `updating` (live instance exists) | Increments borrow count on `(hold, gen)`, runs `fn(kept, { signal: borrowSignal })`, decrements in `finally`, resolves/rejects with `fn`'s outcome. |
| Hold is `acquiring` or `reacquiring` | Enqueues a waiter on `hold`. If the work is dropped while waiting, removes the waiter and rejects with `WORK_DROPPED`. When `acquire` succeeds, runs `fn(kept, { signal })` on the newly live generation. If `acquire` fails, rejects with `HOLD_FAILED`. If the state leaves or closes first, rejects with `HOLD_LEFT`. |
| Hold is `failed` | Rejects immediately with `Error` (`code: 'HOLD_FAILED'`, carrying the acquire failure message). |
| Hold is `leaving`, `releasing`, already left, or system is closed | Rejects immediately with `Error` (`code: 'HOLD_LEFT'`). Never grants a new borrow once leaving starts. |

**Why `use` does not block behind `updating`:** RFC section 6.4 specifies that `use` resolves at once when the hold is
live. Blocking `use` on `updating` while blocking `update` on active borrows would create a classic reader-writer
deadlock on nested `use('a', () => use('a', ...))` or cross-hold `use('a', () => use('b', ...))`. Because `update`
mutates `held` in place and keeps its identity stable, concurrent borrows and nested borrows are always deadlock-free.
If a specific external resource cannot tolerate concurrent calls during its own `update`, that resource encapsulates
its own internal queue.

## 4. `release` while borrowed, and borrowers blocked on a call only `release` unblocks

### 4.1. Normal borrow-draining protocol

When the kernel leaves a state (or begins `reacquiring` a hold without `update`):

1. **Leaving order is preserved (`held.released-in-order`).** Innermost states are left first; every piece of work on
   or under the left state has `abort(workId)` emitted before the state's holds are left; still-acquiring and
   in-flight-updating holds are aborted in declaration order; then `release(hold, gen, fn)` outputs are emitted in
   acquisition order.
2. **Host gate on `release(hold, gen, fn)`:**
   - Marks generation `(hold, gen)` as `releasing` so no new `use` call can borrow it (new calls reject with
     `HOLD_LEFT` on leave/close, or wait for `gen + 1` on `reacquiring`).
   - Aborts the `borrowSignal` of every active borrow on `(hold, gen)`. (If the state left, the work's own `signal` was
     already aborted in the same step; aborting `borrowSignal` also notifies borrowers when a hold re-acquires while the
     state stays active.)
   - If `borrows.size === 0`, invokes `fn(kept)` immediately.
   - If `borrows.size > 0`, defers calling `fn(kept)` until the last active borrow's `finally` runs, bounded by
     `borrowTimeoutMs` (section 4.2).
3. **Host tracks borrows, not the kernel.** Tracking active borrows inside the host's `Holding` record avoids taking
   two database-committed kernel steps on every `use(name, fn)` call and keeps ephemeral in-process borrows out of
   durable state.

### 4.2. Borrowers blocked on a call that only `release` unblocks

Some external handles (a PTY, socket, file descriptor or stream) have blocking operations that accept no `AbortSignal`
and unblock only when the handle is closed. If `release` waited without bound for such a borrower, leaving the state
would deadlock permanently. Two layers handle this without adding a fourth lifecycle callback to `Hold`:

1. **Immediate clean path (zero defects):** `use(name, (held, { signal }) => ...)` gives every borrow a `borrowSignal`
   that aborts as soon as leaving or re-acquisition begins. An author wrapping a close-to-unblock handle either cancels
   the pending operation from `signal.addEventListener('abort', ...)` (or triggers an idempotent close/destroy on
   abort, since every borrower on the departing generation is being aborted). The blocked call rejects at once, `use`
   unwinds, `borrows.size` reaches `0`, and `release(held)` runs immediately with zero defects.
2. **Mandatory safety net (bounded borrow wait):** When `borrows.size > 0` at `release` time, the host schedules a
   timer via its injected `Clock` for `borrowTimeoutMs` (default `5_000` ms, configurable on host/runtime/package
   options; deterministic under `manualClock()` and `sim/` with zero wall-clock sleeps).
   - If all borrows finish before `borrowTimeoutMs`: the timer is cancelled and `release(held)` runs cleanly.
   - If `borrowTimeoutMs` expires while `borrows.size > 0`:
     1. The host reports a **defect** naming the hold, its ref and the count of stuck borrows (`"<where>'s hold <name>
        still had <k> active borrow(s) after <ms> ms: releasing anyway"`), fulfilling RFC section 6.4 ("a borrower that
        does not let go is a defect").
     2. The host **proceeds to call `release(held)` anyway**. If the borrower was blocked on a call that only `release`
        unblocks, calling `release` now unblocks it instead of deadlocking forever; if the borrower is wedged forever,
        the external resource is still released.
     3. Any stuck borrow that settles later sees the instance is already released and does nothing (never double
        releasing).

## 5. Bounding a `release` or cleanup that never settles, and what `drain` says

Today `held.release-is-awaited`, `drain.waits-for-everything` and `door.cleanup-waited` wait without bound: a
`release`, short-hold cleanup, or work `defer` cleanup whose promise never settles hangs `stop()` and `drain(owner)`
forever (blocking pack unload or application shutdown in apack).

### 5.1. Bounded teardown via the host `Clock`

The host gains one teardown bound option, `releaseTimeoutMs` (default `10_000` ms, driven by the host's `Clock` so
tests advance time deterministically; `Infinity` opts out explicitly if a caller ever wants unbounded waits):

- **Applies to two host teardown waits:**
  1. **Any `release(held)` call** (which covers both contract hold `release` and short-hold returned cleanups, since
     `door/forms.ts` runs short-hold cleanups inside `release`). The timer starts when `fn(kept)` is invoked (after any
     borrow wait finishes).
  2. **Any dropped work settling** (after `abort(workId)` leaves the gate, covering both an uncooperative aborted work
     function and a work `defer` cleanup that never settles).
- **Normal case (settles before `releaseTimeoutMs`):** `drain` and `stop` wait for every release and cleanup to settle
  and report zero defects — `held.release-is-awaited`, `drain.waits-for-everything` and `door.cleanup-waited` remain
  fully intact.
- **Timeout case (still pending at `releaseTimeoutMs`):**
  1. The host stops waiting on that call. If the abandoned promise resolves later, the late result is ignored; if it
     rejects later, the host catches it and reports a defect (never an unhandled rejection).
  2. The host delivers `{ kind: 'released', hold, gen, outcome: { ok: false, failure: { kind: 'timedOut', message } } }`
     (or `{ kind: 'settled', work, outcome: { ok: false, failure: { kind: 'timedOut', message } } }`) to the kernel.
  3. The kernel:
     - Emits a **defect** naming the state, hold/work name and timeout.
     - Appends an entry to every matching pending `Stopping`'s `gaveUp` list:
       - `"<where>'s hold <name> (release timed out)"` for a hung release or short-hold cleanup;
       - `"<where>'s <kind> <name> (cleanup timed out)"` for a dropped work or `defer` cleanup that timed out (if the
         dropped work was an answer already listed in `gaveUp`, appends the timeout entry alongside it or replaces with
         the timeout note so callers can tell a hung teardown from an ordinary dropped answer).
     - Removes the `HoldEntry` / `WorkEntry` (or marks a `reacquiring` hold `failed` without re-acquiring on top of the
       abandoned handle) and calls `joined(w)` so `stop()` and `drain(owner)` settle and return `gaveUp`.
- **What `drain` returns:** `drain(owner)` and `stop()` keep their exact existing return type
  `Promise<readonly string[]>`. Callers already inspect `gaveUp` for work whose `done` was given up; a timed-out
  release or cleanup surfaces both loudly as a defect and visibly in `gaveUp`, without changing the public signature.
- **Closed gate (`close()`):** When the durability gate is closed (by `close()`, commit failure or loss), the host
  cleans up outside with no kernel steps. It aborts every `acquire`, `update`, `work` and `borrow` signal, waits up to
  `borrowTimeoutMs` for active borrows and any in-flight `update` to unwind (reporting a defect if exceeded), then
  invokes `release(kept)` bounded by `releaseTimeoutMs` (reporting a defect on timeout or throw) before `close()`
  resolves.

## 6. What each looks like in the configuration (and what stays outside)

### 6.1. Kernel configuration (`Cfg`, plain data only)

The held value itself **never** appears in `Cfg`, `Snapshot`, store rows or `StepLog`. `HoldEntry` in `Cfg.holds`
carries only identifiers, lifecycle status, plain `args` data and the definition's `release` reference (already allowed
by RFC section 6.1 table row 1):

```ts
interface HoldEntry {
  readonly id: number
  /** Monotonic generation of this hold slot: 1 on initial acquire, +1 on each re-acquire without `update`. */
  readonly gen: number
  readonly run: number
  readonly ref: string
  readonly entry: number
  readonly where: string
  readonly name: string
  readonly status: 'acquiring' | 'held' | 'updating' | 'reacquiring' | 'leaving' | 'releasing' | 'failed'
  /** Plain `args` value currently acquired or being acquired/updated to (never the held handle). */
  readonly args: unknown
  /** Latest plain `args` queued while `acquiring`, `updating` or `reacquiring`. */
  readonly pendingArgs: unknown
  /** Distinguishes `pendingArgs === undefined` from no queued update. */
  readonly hasPending: boolean
  /** Operation id of the in-flight `updateHold` output, or `undefined` when idle. */
  readonly updateId: number | undefined
  /** Whether `abort(updateId)` was already emitted for the in-flight update. */
  readonly updateAborted: boolean
  /** True for `shortHold` lowering: `args` is evaluated once on entry and never reconciled. */
  readonly once: boolean
  /** Plain failure summary kept while `status === 'failed'` so `use` reports `HOLD_FAILED` with its reason. */
  readonly failure: WorkFailure | undefined
  readonly release: Hold['release']
  readonly line: readonly number[]
  readonly owner: string | undefined
}
```

- **`kernel.idle(config)`:** `cfg.work.length === 0 && cfg.holds.every((h) => h.status === 'held' || h.status ===
  'failed')`. Any hold that is `acquiring`, `updating`, `reacquiring`, `leaving` or `releasing` keeps `idle` `false`.
- **`kernel.size(config)`:** When a state leaves, any `failed` entries on it are dropped immediately with no outputs,
  so `size` returns to baseline once states leave.

### 6.2. Kernel inputs and outputs (`contract/index.ts`)

New/updated protocol messages (all plain data except definition functions already carried on `acquire`/`release`):

```ts
// Inputs (added/updated):
| { readonly kind: 'acquired'; readonly hold: number; readonly gen: number; readonly outcome: Settled }
| { readonly kind: 'updated'; readonly hold: number; readonly update: number; readonly outcome: Settled }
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
| { readonly kind: 'release'; readonly hold: number; readonly gen: number; readonly fn: Hold['release'] }
// `launch` gains:
//   readonly holds?: Readonly<Record<string, number>>
// mapping each visible contract hold name along the work's state path (innermost winning, excluding `once` short holds)
// to its stable `HoldEntry.id`.
```

`WorkFailure` gains `readonly timedOut?: true` (plain boolean) so `released` and `settled` tell the kernel cleanly when
the host's `releaseTimeoutMs` bound expired rather than the callback throwing promptly.

### 6.3. Host-only state (`host/index.ts`, never in `Cfg`)

```ts
interface Borrow {
  readonly work: number
  readonly controller: AbortController
}

interface Holding {
  readonly hold: number
  gen: number
  release: Hold['release']
  state: 'acquiring' | 'held' | 'releasing' | 'failed' | 'left'
  kept: unknown
  failure: WorkFailure | undefined
  readonly borrows: Set<Borrow>
  readonly waiters: Set<{
    readonly work: number
    readonly resolve: () => void
    readonly reject: (error: Error) => void
  }>
  borrowTimer: (() => void) | undefined
  releaseTimer: (() => void) | undefined
  releaseFn: Hold['release'] | undefined
}
```

Every non-plain object (`kept`, `AbortController`, waiter closures, timer cancel handles) lives exclusively in `host/`'s
`holdings: Map<number, Holding>`, outside `Cfg` and outside every snapshot.

### 6.4. Surface and `graph/` impact

- **Zero new top-level state keys:** `update` is an optional property inside `holds` (`HoldOptions`), and `use` is a
  method on `WorkScope`. The ledger of forms (`tools/forms.mjs`) stays at 15 forms.
- **`graph/`:** Unchanged. `graph/` reads declared tables and does not walk `update` or `use` closures (just as it does
  not walk `acquire` or `release`).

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
Below is how `exemplars/open-files.ts` reads under this design: `OPEN` and `CLOSE` update plain `data.open`, `update`
reconciles the watched paths on the live `Watcher` without releasing it, and `CHECK` borrows the live `Watcher` via
scoped `use('watcher', ...)` — eliminating the side-table `Map` and step-handler side effects in apack's real
`open-file-watcher.ts`.

```ts
// Sketch against docs/held-finished.md — not compiled on the tree until the implementation row.
import { given, type Kernel } from '../contract/index.ts'
import { answered, state } from '../door/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { host } from './host.ts'

interface Watcher {
  readonly sync: (paths: readonly string[]) => void | Promise<void>
  readonly checkOpen: (signal: AbortSignal) => Promise<readonly string[]>
  readonly close: () => void | Promise<void>
}
type Watch = (root: string, changed: (path: string) => void) => Watcher

type Shape = {
  given: { root: string }
  data: { open: readonly string[]; changed: readonly string[] }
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
  let watched: readonly string[] = []
  let resolveCheck: ((paths: readonly string[]) => void) | undefined
  let checkAborted = false
  const watch: Watch = (root, changed) => {
    events.push(`acquire:${root}`)
    return {
      sync: (paths) => {
        watched = [...paths]
        events.push(`sync:${paths.join(',')}`)
      },
      checkOpen: (signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            checkAborted = true
            reject(new Error('aborted'))
          })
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

  const checking = h.ask('files', 'CHECK', {})
  await Promise.resolve()
  resolveCheck?.(['a.ts'])
  await checking.outcome
  equal(h.read('files')?.data['changed'], ['a.ts'], 'CHECK borrowed watcher via use() and recorded change')

  // Stopping while CHECK is borrowing aborts the borrow signal and waits before calling close()
  const second = h.ask('files', 'CHECK', {})
  await Promise.resolve()
  const stopping = h.stop('files')
  await Promise.all([second.outcome, stopping])
  ok(checkAborted, 'leaving aborted the active borrow signal')
  equal(events.at(-1), 'close:/repo', 'watcher closed once the borrow unwound')
  ok(h.idle() && h.defects().length === 0, 'clean shutdown with zero defects')
}
```

## 9. Proposed claims and named cases

Each rule above is stated as a falsifiable claim that the implementation row will add to `tools/claims.mjs`, together
with the evidence kinds it needs and the named cases that will hold it.

| Proposed claim id | Claim | Needs | Named cases |
|---|---|---|---|
| `held.update-in-place` | When a contract hold's `args` changes while its state stays entered and it declares `update`, the runtime calls `update(held, nextArgs, scope)` after the commit is durable without releasing or re-acquiring; when it declares no `update` (and is not a `once` short hold), it releases the old generation and acquires again once that release settles, keeping at most one lifecycle call in flight. A `shortHold` (`once: true`) does not reconcile `args` on later data changes. | `conformance`, `model`, `differential`, `exemplar` | `conformance/held.ts`: "changing args calls update in place when declared, and releases before re-acquiring when not"; `checks/door/forms.test.mjs`: "short hold ignores unrelated data changes"; `exemplars/open-files.ts`. |
| `held.update-serialised` | Updates for a hold run one at a time. An update overtaken before it starts is skipped so only the latest `args` runs; one overtaken while running has its signal aborted and its replacement runs after it settles (even if the replacement matches pre-update `args`); an `args` change while `acquiring` queues one update after `acquired` unless reverted to the acquired `args`. An aborted update's failure is dropped; an un-aborted update's failure runs `failed` or reports a defect while leaving the hold alive. | `conformance`, `model`, `differential` | `conformance/held.ts`: "updates are serialised, skipped when overtaken queued, aborted when overtaken running, and route un-aborted failures to failed or defect"; `models/held.ts`: "hold update under every interleaving with acquire, overtake and leave". |
| `held.use-borrows` | Work on a state or a state below it may borrow a contract hold on its path via scoped `use(name, (held, { signal }) => ...)` and never in a step handler; `use` resolves immediately while `held` or `updating`, waits while `acquiring` or `reacquiring`, rejects with `HOLD_FAILED` when acquire failed, `HOLD_LEFT` when leaving/left/closed, `WORK_DROPPED` after work settles or drops, and `HOLD_UNKNOWN` (with a defect) for an undeclared or short hold; the held value never appears in `Cfg` or any snapshot. | `conformance`, `types`, `differential`, `exemplar` | `checks/differential/host.test.mjs`: "work borrows a hold with scoped use across acquiring, live, reacquiring, failed, left and dropped states"; `type-tests/holds.ts`: "use accepts path contract holds, refuses short holds, unknown names and step scopes"; `exemplars/open-files.ts`. |
| `held.release-waits-borrows` | When a hold begins releasing (on state exit, close or re-acquire), new `use` calls on the departing generation are refused, active borrow signals abort, and `release` waits for active borrows to unwind up to `borrowTimeoutMs` on the host clock; if borrows remain past `borrowTimeoutMs`, a defect is reported and `release` proceeds so a borrower blocked on a call only `release` unblocks does not deadlock. | `model`, `differential`, `real` | `models/held.ts`: "release waits for active borrows and aborts their signals"; `checks/differential/host.test.mjs`: "borrower unwinding on borrowSignal delays release cleanly, and a stuck borrower past borrowTimeoutMs reports a defect and proceeds to release". |
| `drain.teardown-bounded` | A `release`, short-hold cleanup, or dropped work (including its `defer` cleanups) that does not settle within `releaseTimeoutMs` on the host clock is abandoned with a defect and recorded in `stop()` / `drain()`'s `gaveUp` list rather than hanging forever; any late settlement is ignored and any late rejection is reported as a defect with no unhandled rejection. A `reacquiring` hold whose old `release` times out moves to `failed` and does not acquire on top of the un-released handle. | `conformance`, `model`, `differential`, `real` | `conformance/drain.ts`: "a timed-out release or dropped-work cleanup raises a defect, finishes stop and drain, and names itself in gaveUp"; `checks/differential/host.test.mjs`: "hung release, hung short-hold cleanup and hung defer cleanup settle drain at releaseTimeoutMs with defect and gaveUp, and late rejection is caught". |

## 10. Open questions for owner review

Before planning the implementation row, confirm these four calls:

1. **Default bounds:** `borrowTimeoutMs = 5_000` ms and `releaseTimeoutMs = 10_000` ms on host/runtime/package options
   (with `manualClock()` driving both in tests). Are these defaults right for apack's pack unload (`drain(packId)`)?
2. **`use` on `reacquiring` holds:** Section 3.3 queues `use` during `reacquiring` so work sees the next generation once
   acquired rather than failing transiently on an `args` change. Confirm this is preferred over rejecting `use` with
   `HOLD_LEFT` during re-acquisition.
3. **Recovery from `failed` on `args` change:** Section 2.2 keeps a failed hold entry in `status: 'failed'` while its
   state stays entered so both `use` reports the real failure reason and a later `args` change retries `acquire`.
   Confirm this is preferred over requiring the state to leave and re-enter to retry a failed hold.
4. **No `interrupt` hook for now:** Section 4.2 relies on `borrowSignal` + `borrowTimeoutMs` without adding a fourth
   lifecycle callback to `Hold`. Confirm we wait for a counted real apack hold before adding `interrupt`.
