# What is held, finished

**Design for [RFC §6.4](rfcs/held-at-the-edge-where-next.md#64-what-is-held-finished).**
[Row 19](plans/held-at-the-edge-execution.md#19-resource-lifetimes) settles the design. Rows 20–22 build it.
The examples below show the proposed API. [Today's runtime](design.md) still acquires on entry and releases
on exit. Its handles already live in the host.

A file watcher needs to change what it watches without losing events. A Git operation needs to borrow
the repository it was prepared for, even if the user switches projects while it waits. These problems
share a lifetime rule. The state decides what should be live. The host lends the handle to authorized work.
Failed commits and replay cannot launch application work. The host still owns emergency cleanup.

## Four decisions

| Question | Decision | What would falsify it |
|---|---|---|
| How long can teardown wait? | One deadline. Start with 10 s total and a 1 s borrower grace period inside it. A caller can shorten it. | Sequential waits restart the clock, or measured pack unload cannot finish within the available time. |
| What if work needs a replacement? | Queue for the requested target only. Check again at grant. | A request for A sees B or a later A, or holds up the release it is waiting for. |
| Can a failed hold recover? | Retry a clean acquisition failure on a later, distinct target. An uncertain teardown blocks replacement. | An unrelated edit retries, a callback retries itself indefinitely, or two instances overlap. |
| Do we need an `interrupt` callback? | No. Separate cancellation of one operation from retirement of the resource. | A real adapter cannot unblock all users on retirement and then release exactly once. |

The deadline policy is settled. The numbers are provisional until measured in apack. Changing a number
does not change the meaning of a successful drain.

## What an author writes

| Declaration | On entry | While entered |
|---|---|---|
| `hold((data, scope) => cleanup)` | Run once | Keep until exit, await cleanup on release |
| Full hold without `from`, or with `from: []` | Evaluate optional `args` once | Keep until exit |
| Full hold with `from` and `args` | Acquire with captured input | Changed arguments retire the instance and request a fresh one |
| The same with `update` | Acquire with captured input | Changed arguments reconfigure the same resource |

This replaces the draft's implicit re-evaluation and `reconcile: 'change' | 'never'`. Follow the existing
[`from` convention](../contract/index.ts) of starts, loads and follows. Existing entry-only declarations
keep their meaning. Require `args` with nonempty `from`, and nonempty `from` with `update`. Check the names
against fields visible at the declaring depth. An invalid definition fails before any external call.
As for today's holds, a valid `undefined` input is a value. There is no conditional absence convention.

```ts
// Inside the owner's definition
holds: hold => ({
  repository: hold({
    from: ['selection'],
    args: data => data.selection,
    acquire: selection => openRepository(selection.path),
    release: repository => repository.close(),
  }),
})
```

The shape of this owner includes `holds: { repository: Repository }`. Its work can write

```ts
work: (input, { use }) =>
  use('repository', (repository, { signal }) => repository.stageFiles(input.paths, { signal }))
```

Use a replacement for a different repository. Use an in-place update for the paths of one watcher.
A live update must tolerate calls already using the resource. If it cannot, choose replacement.
The adapter owns coordination inside its handle. The runtime never holds a lock across user code.

### Visibility and typing

- `Shape.holds` maps borrowable names to handle types. Preserve it through `InferShape`. Check that each
  named declaration is a full hold, that its awaited acquire result matches and that `update`, `release`
  and `use` receive the same type. Preserve the handle type through the hold builder's result so this
  check can actually be made. Plain-data checks apply to arguments, reports and work results only.
- Short holds and unlisted full holds still require no extra shape annotations. A short hold is always
  private. Keep its cleanup inaccessible even through an untyped call. An unlisted full hold has no
  typed borrow name. A raw full hold can be borrowed by its declared name. Type erasure supplies no
  runtime access control.
- Refuse duplicate hold names along one lexical path, including a short or unlisted inner hold.
  Separate sibling paths may reuse a name. Use the depth that **declared the work**, including a
  parent's handler running with a child active. A machine started by `starts` has its own address and
  lifetime. Callers outside the owner ask it for a typed operation.
- Add `use` only to work scopes, including answer work, loads, calls, run and write. The raw scope sees
  unknown handles. The typed scope accepts only names visible at that depth. Preserve existing generic
  defaults. Give no step, selector, lifecycle handler or short hold a borrow capability.
- Check direct and inferred shapes, omitted tables, interfaces, shadowing, nested and independently
  started states, missing names, invalid updates and all work positions. Test the packed declarations
  with TypeScript 5.7, 6 and 7. Keep the existing form count. Register the scope of `update` at parameter
  index 2 and the new scope members in [the forms checker](../tools/forms.mjs). The graph reads `from`
  dependencies and report edges in both acquire and update. Extend its tables, dependency collection
  and parity tests only as required for holds.

## What travels where

Three identities answer three different questions.

| Identity | Allocated by the kernel | Purpose |
|---|---|---|
| Slot | Once per declaration per state entry in a run | A restarted address cannot inherit a previous hold or its waiters. |
| Target revision | Once per distinct **transition** of requested arguments, after same-step coalescing | A → B → A across steps gives three revisions. A request for the first A cannot follow the third. |
| Generation | Once per attempt to acquire a physical instance | Late landings and reports belong to exactly one instance. An in-place update keeps the generation. |

Use a unique operation id for each individual lifecycle call. All ids come from rollback-safe kernel
state. Slot, target, generation and operation are internal. Authors name a hold, never an id.

**Kernel.** Keep declaration references, ownership and ordering, the current desired revision and captured
arguments, the applied revision when known, the outstanding operation and any plain failure. Represent
absence explicitly. A valid `undefined` differs from no input or a missing handle. Keep enough information
to distinguish an entry that left from one awaiting a replacement. Use distinct alternatives for failures
that permit retry and failures that block it. Keep an operation's id and arguments until its matching input.
Keep only the latest target alongside that operation. Never queue a history of edits.

**Host.** Keep the actual handle, controllers, active callback records, waiters, timer cancellations and
the right to finish each external call. Keep a separate indication of what the gate has published for
borrowing. The host tracks physical ownership and executes published instructions. The kernel alone decides
what to request next. Neither side infers the other's state from a promise settling.

**Boundary.** No handle, controller, waiter, cleanup closure or borrowed value goes into a snapshot, a
store row, a log or an input to a kernel. Normalize failures as for work. The acquire outcome carries
success or failure only. Never send the handle through the ordinary result copier. Keep the existing
distinction in [the host](../host/index.ts) between an explicit result of `undefined` and a scheduler
that lost the result. The former is released with `undefined`. The latter is a possible leak. Report it
once, never lend it or call release with a fabricated value, and block automatic replacement.

## Computing one decision per affected hold

1. Validate and compile the dependencies once using the [frozen declaration views](../core/definition.ts).
   Index `from` fields by declaration and depth. In core, use the same write index and persistent dirty
   set discipline as [ordinary reconciliation](../core/index.ts). Keep an independent scanning reference
   implementation so the differential suite can catch a missed dependency.
2. On entry take entry-only arguments at the existing point. For a changing hold record the initial intent
   and resolve it from the final visible data. After ordinary handlers, raises and reconciliation quiesce,
   visit only affected slots, in deterministic declaration order. Compare declared field identities with
   `Object.is`. A child-only edit cannot re-evaluate a parent's selector. Keep the last observed dependency
   values even if evaluation failed. Carry unfinished dirty entries across a budget halt.
3. Run a relevant selector synchronously at its declaring depth. Capture once with the kernel's ordinary
   argument operation and [versioned history](plans/row-18/decisions.md). Use the existing structural
   equality on captured values, with the identity fast path. Retain neither a whole extra visible view
   per hold nor a second cache. Replay starts from the same configuration and execution input.
4. Compare the final desired state with the operation already in flight. Derive at most one next
   lifecycle call per slot, plus the required publication or cancellation instructions. Restore all
   tentative edits, dependencies, identity history and allocated ids on rollback. Withdraw an entry
   created and left in the same step. Do not cancel a real operation for a change undone within the step.
5. Preserve debt for any live handle and operation through exit. Keep busy, idle and owner accounting
   consistent with existing work. A clean failure awaiting new arguments has no live resource to drain.
   Keep the innermost-first exit order, declaration order for aborting acquisitions and acquisition
   order for giving back live handles. A blocked borrower can delay completion of its own release.

A selector that throws, returns a thenable or supplies invalid data reports a defect once per changed
dependency tuple. At entry remember a failed request so `use` can explain the failure. On re-evaluation
retain the old instance only for safe recovery or release. Invalidate old waiters. Fail requests for
the invalid selection with `HOLD_FAILED`. Never lend A because selecting B failed. Republish availability
only after valid selection on a later relevant change, even when that selection returns to A. Assign a
fresh revision after invalidation. A failed capture leaves history unchanged.

Extend the existing circle check to causal lifecycle deliveries. A callback changing its own inputs
directly or through another hold must not start an unbounded chain. Report the declaration and fields
involved. Apply the same admission block as for invalid selection until a later independent input
requests recovery. A halt or step limit must still admit teardown and late settlements.

## Lifecycle protocol

The following names describe effects and observations at the contract boundary. Use the existing
`acquire`, `acquired`, `release`, `released`, `reported` and `abort` paths. Add a scheduled update with
its own completion, and an explicit published decision for availability, replacement, failure or exit.
A decision can share an output with a call. A change of availability with no call still needs to reach
the host. Each landing names the slot, generation and operation it completes. Reject stale or repeated
landings before changing state, paying debt or running a handler.

### From desired state to effects

| Observation | Action |
|---|---|
| Enter with a valid target | Request one acquire. If the entry leaves before publication in the same step, withdraw it. |
| Target becomes equal to the applied arguments before any update starts | Keep the instance. Publish the latest revision once the skipped operation is accounted for. |
| Target changes during acquisition | With in-place updates, let a running acquire finish and apply only the latest adjustment. For replacement, abort the old attempt once. A late success must be released before starting the next instance. |
| Ready, changed arguments | With `update`, start an update. Otherwise retire, release and only after confirmed success acquire the latest target. |
| An update is waiting to start | Replace the desired target. A superseded job acknowledges that it skipped without calling the adapter. |
| An update is executing | Abort it once. Remember only the latest target. Wait for settlement. A started call may have changed the handle even if it rejected on abort. Restore the latest configuration, including A → B → A. |
| An up-to-date acquire succeeds | Run `acquired` once for the new instance. Reconcile its effects before publishing readiness. Never invoke it for an obsolete instance being returned. |
| Current update succeeds | Record the applied revision. Publish readiness if it is still wanted. An update never replaces the handle or re-runs `acquired`. |
| Exit | Stop grants, reject waiters, abort outstanding operations and borrowers. Cancel a queued start. Return each obtained instance once when safe. Preserve any release already running. |
| Release completes successfully | Pay the old instance's debt once. If still entered with a replacement requested, acquire only the latest target. Otherwise finish retirement. |

Changes during acquisition that keep the instance run `acquired` for that instance and reconcile its
effects before the first update or grant. A failed obsolete acquire that obtained nothing can move
straight to the latest target. A queued acquire skipped before invocation has nothing to return.
Distinguish skipped from invoked operations explicitly in the landing. A skipped B in A → B → A can
save a call. A B that ran might have partially applied. The next update must converge from that state.
If the adapter cannot restore arbitrary partial changes, select replacement.

### Failure and recovery

| Failure | Consequence |
|---|---|
| Acquire fails cleanly | Keep the cause while entered. Reject waiters for that target. A later distinct target can acquire again. |
| Current update fails | Revoke access, record the failed target and retire the possibly altered instance. Only confirmed teardown and a later distinct target allow a new acquisition. |
| Superseded update settles after cancellation | Suppress the obsolete application failure. Restore the latest target or finish retirement. Observe all promise rejections. |
| Release fails, an acquire result is unreadable, or a teardown deadline expires | Record uncertainty separately. Refuse grants and automatic retries on this slot, even on a later argument change. Keep responsibility for late results. |

Deliver current acquisition and update failures to `failed`, or emit a defect if absent. Always report
a release failure, including during replacement. If the state is active and waiting for a replacement,
also deliver that failure to its `failed` handler. Preserve the cause and phase. A resource adapter must
unwind partial setup before reporting a clean acquisition failure. If its unwind fails, treat ownership
as uncertain. The design requires an explicit way for an adapter to indicate this case. Use a reserved
failure code `HOLD_RELEASE_UNCONFIRMED` on the thrown error, preserved by work failure normalization.
The host itself classifies protocol errors and timeouts independently of adapter errors.

Only an explicit, well-formed success for the matching release permits replacement. The existing
[landing logic](../host/handover.ts) tries to recover a handle even when the status cannot be read.
Keep that precaution. An unreadable acquire status with a recovered handle still owes one release
and grants no access. A malformed update cannot confer readiness. A malformed release blocks replacement.
Apply the same rules at raw kernel input and at the scheduler boundary. Amend the resource outcome
part of `data.plain-values` in row 20 and retain coverage for legitimate `undefined`.

A failed slot stays unavailable until exit unless the rules above expressly permit recovery. A release
failure is never cleared by changing arguments. A new state entry receives a new slot. Handles are
opaque, so independent slots or processes cannot guarantee exclusive access to the same external object.
An owner of an exclusive resource must serialize handoff and refuse a new owner after uncertain teardown.

### Publication and scheduling

Use the gate's existing publication order. A store abort, unknown commit, loss or closed gate cannot make
an unpublished handle borrowable. A replayed step may describe a call many times. Only a released batch
can schedule it.

1. Keep a valid incoming handle immediately, even while the `acquired` step waits behind a watermark.
   The handler may leave, the commit may fail, or the system may close. In all three cases the host
   must still return the handle. No waiter wakes on the scheduler's raw success.
2. Install the final availability and revocations of **one published step** before any synchronous
   subscriber, abort listener or work launch can call `use`. Preserve execution order for the effects
   themselves. Stage no facts from a later step. A batch with an early launch and a later replacement
   must already deny the departing target. Recheck after reentrant calls and before granting a waiter.
3. The [Calls port](../host/index.ts) may independently delay invocation and landing. Guard actual
   acquire and update entry by operation identity and current intent. An obsolete queued call returns
   one skipped landing. Never skip a release still owed. Use the same hold lane in [simulation](../sim/index.ts)
   for acquire, update and release. Count outstanding operations individually. Inject throws, rejections,
   malformed landings, cancellation before entry and delayed settlement.
4. An acquire's `report` is tied to the generation, including while acquiring. An update's `report` is
   additionally tied to its operation and target. Accept new update reports only during that call.
   Recheck authority when receiving **and delivering** an event, including postponed events. A queued
   update report may outlive successful completion while its revision is still applied. Cancellation,
   failure, supersession or retirement invalidates it. Capture the event at handover. Ignore old reports
   even if a new holder has the same address, name and arguments.
5. At the step limit, accept outstanding landings, release obtained handles and preserve stop and drain.
   Never launch new application work or a replacement past the limit. End unresolved waiters with a cause.
   When the gate closes, the host takes over cleanup without requiring a further kernel input.

## Borrowing

The only form is `use(name, callback)`. It returns a promise of the callback's awaited result.
A bare `await use(name)` would pin the handle across every later await.
Track each actual borrow in the host from just before callback invocation through a `finally`
that runs before the returned promise settles. Propagate the callback's value or original error.
The callback must finish all uses of the handle before returning. JavaScript cannot revoke a reference
that application code deliberately saved. Never return it as work data.

### Binding the request

- Resolve a work declaration against its lexical path. Share immutable name lookups between launches
  from that path. Bind to the inputs visible to `prepare` **before** applying its change. Bind a call
  when the handler issues it, before later edits or queueing. For entry work and loads use the inputs
  that selected the work. For an answer without `prepare`, use the request at dispatch.
  Carry the slot and target revision through launch. Looking up the current
  target by name at `use` would silently redirect work prepared for A when its own change selects B.
- For a request made while a hold is dirty, remember the requested dependency values until final
  reconciliation. Bind the final target only if those inputs still match. If inputs changed after the
  request and the intended target cannot be established, fail that borrow as superseded. Never evaluate
  `args` again just to bind work. Drop temporary values after the step. If the budget halted reconciliation,
  keep the unresolved request tied to its inputs until resolved or cancelled.
- A caller outside the state sends a plain selection id with a sensitive operation. The owner checks it
  when accepting the ask. This closes the earlier window while an ask was queued before its work existed.
  Check the same selection in `done` before applying a late result.

### Grant or wait

| At `use` or on resumption | Result |
|---|---|
| Work cancelled, dropped or already landed | Reject `WORK_DROPPED`. Never invoke the callback. |
| Unknown or private name | Reject `HOLD_UNKNOWN` and diagnose the invalid request. |
| Slot left, run gone or host closed | Reject `HOLD_LEFT`. |
| Target revision superseded | Reject `HOLD_SUPERSEDED`, even if the old arguments recur. |
| Current request failed or retirement uncertain | Reject `HOLD_FAILED` with the phase and cause. |
| Matching target acquiring, being replaced or still applying its update | Wait for that revision only. Never fall back to a departing or partially updated handle. |
| Matching target published ready | Register a borrow against the exact generation and invoke the callback. |

Check for a callable callback before registration. Reject an invalid callback with `TypeError`. Other
rejections are errors with stable `code` fields. Check work, slot, revision, generation and readiness
again in the resuming microtask. Register without yielding between the final check and the call.
While A is releasing, B's work can wait for B. Publishing C rejects B's waiters immediately.

An update can run while existing borrowers finish. It never waits for their release. New grants wait
until the selected revision is ready. Nested calls to an already ready resource are allowed. A work item
with an active borrow must never queue a second request that would block. Reject such a wait with
`HOLD_BUSY`. If a concurrent request becomes a borrow while another would still wait, reject the
outstanding wait as well. This prevents cycles within one work item, even across holds.
End a borrow before awaiting a dependent ask or other work that
might need the same owner to retire a resource. The host cannot infer dependencies inside arbitrary
promises. Use sequential borrows when another resource may need to start.

Maintain reverse membership by work and by instance. Remove pending grants as soon as work lands, even
if the last progress batch delays `done`. Cancel outstanding borrow callbacks on work cancellation or
landing and continue tracking them until they settle. A last progress callback may still cancel the
result. Preserve [the host's work retirement](../host/index.ts) and cleanup reporting. An asker going
away signals its work but can leave the answer's `done` active. Only an actual drop starts its teardown
budget. Do not infer drop from an aborted signal or a discarded reply alone.

## Bounding teardown

### Two cancellation scopes

A borrow callback receives `{ signal }`. It aborts for cancellation of that work or retirement of
the instance. Stop just that operation on this signal. Closing the shared handle here would break
other work still using it.

A full acquire receives `{ signal, report, retiring }`. Its ordinary signal covers the acquisition.
`retiring` is a distinct, generation-long signal. The host aborts it once, after closing admission
and before waiting for borrowers, even if some work already stopped. The adapter can register an
idempotent action to unblock I/O that only closing a socket or stream can unblock. If this closes
the resource, `release` joins the same close operation. Its result still matters. Unregister listeners
when setup fails or disposal finishes. No per-operation cancellation should trigger this action.
An update receives its own `{ signal, report }`. Superseding an update leaves `retiring` untouched.

### One budget

Expose optional `teardown: { timeoutMs?, borrowGraceMs? }` through host, runtime and package options.
The defaults are 10,000 ms total and 1,000 ms for borrower grace. Use finite non-negative durations,
clamp grace to the remaining total, and reject invalid options at construction. Zero permits no waiting.
Allow `stop(of, { withinMs })` and `drain(owner, { withinMs })` to shorten the budget. Use
`stop(undefined, { withinMs })` for the whole system. Existing call sites and return types stay valid.

- Use the [injected clock](../host/index.ts) with monotonic elapsed time and cancellable timers. Compute
  an absolute deadline once at the stop or drain request. For autonomous retirement or a superseded
  operation, start it when the corresponding cancellation or retirement leaves the gate. Use the earliest
  applicable deadline when requests overlap. Closing inherits any earlier deadline. Nothing resets it.
- Correlate each stop and drain completion to its request and the runs and obligations it covers.
  A repeat stop of the same departing run joins its outstanding cleanup. A restart at that address
  has distinct obligations. Tighten only shared deadlines. An empty or faster later request cannot
  complete an earlier promise. Carry request identity through the gate instead of matching by name
  and completion order. Test both orders for repeated stops and overlapping owner drains.
- Cover aborted acquisitions and updates, borrowers, release (including short cleanup), dropped work
  (including writes and deferred cleanup) and direct close. A normal long-running task has no such timer.
  A work drop must reach the host even if the work received an earlier advisory abort. Keep cleanup
  last-in-first-out. Never deliver an extra outcome or duplicate a cleanup defect.
- Cancel outstanding I/O promptly. Let borrowers unwind concurrently. At grace expiry diagnose the
  remaining borrowers with owner, address, name, generation and count. Begin release as soon as a handle
  is safe to return. Do not start an arbitrary destructive release on top of active users or an unfinished
  update. The adapter's retirement action is what can safely unblock them. At the total deadline record
  any remaining obligations as abandoned. Timer callbacks recheck the operation and pay its debt at most
  once. Cancel every unused timer.
- A deadline cannot bypass publication. If durability consumes the entire interval, begin required
  teardown when authorized and give it no fresh waiting budget. Store synchronization keeps its own
  bounds. The teardown budget limits the host's cleanup waits, **not** end-to-end stop latency under
  a stalled store or a callback that blocks the JavaScript thread.

For example, with a 4 s caller budget, a 2 s wait for an aborted update and 500 ms of further borrower
drain leave at most 1.5 s to wait on release. A second stop cannot buy another 4 seconds.

### Accounting after the deadline

A timeout ends the host's wait. It does not stop a promise, establish successful release or authorize
another acquire. In particular a timed-out update may still be mutating the instance. Deny further
borrows, retire that generation and block replacement. Preserve one owner of late cleanup. No business
callback may resume through that owner.

| Path | Observable result |
|---|---|
| Ordinary stop, state end or owner drain | Wait for actual settlement. Preserve the existing entries for abandoned work. |
| Open gate, failure or timeout leaves release uncertain | Report a defect naming the owner, resource or work, phase and reason. Through a matching terminal input, include a distinct entry in each affected `gaveUp` list. Resolve after publication. A dropped answer and a timed-out cleanup are separate facts. |
| A borrower exceeds grace but later finishes within budget | Report the grace overrun once. A confirmed release needs no abandonment entry. |
| Direct close or gate loss | `close()` remains synchronous. End asks, revoke grants, cancel calls and waiters, and take responsibility for live and late handles without more kernel steps. A closed system's stop or drain does not attest to cleanup. `settled()` waits until host obligations settle or are reported abandoned. |
| Late result after abandonment | Observe rejection and report a distinct late failure once. A late handle with a readable value still gets one release. When the last overdue borrower or update returns, start any release still owed. Never settle a second time, pay another generation's debt or reopen a finished drain. |

Give overdue operations a minimal continuation with the right to release once. Cut links to configuration,
old runs, waiters, work and listeners as soon as possible. A promise that never settles can keep its own
closure alive. Bound host accounting and test retention without claiming JavaScript can reclaim a handle
still used by outside code. Never silently treat a timed-out generation as free for exclusive reuse.

The host supplies phase and timeout facts on completion, independently of user-returned data. Preserve
`WorkFailure.kind` and the existing `Promise<readonly string[]>` result of stop and drain. A clean drain
means all obligations settled with no abandoned cleanup. Inspect defects too. A caller replacing an
exclusive resource must verify handoff with its adapter. Parsing human-readable strings cannot prove it.

## Two applications that decide the design

These are implementation requirements drawn from apack at `1b6afd4107`. The repository paths below
are relative to `packages/default-setup/src/features/code/be/` in that checkout. Both examples must run
through the public package on both kernels, with controlled promises and a real consumer test.

### Open files

In `services/open-file-watcher.ts`, `OPEN` and `CLOSE` reach a module map to call `add` and `unwatch`.
A save can replace the inode while leaving the path unchanged. The watcher then points at a file no one
will write again. Looking only at a list of paths misses this case.

Replace the map and instance id with a hold. Keep a plain `watched` table mapping resolved paths to
monotonically allocated watch revisions. Advance the revision on reopen and replacement. Keep the
counter across removal so even coalesced close and reopen change the target. Keep signatures, presentation
names, modification times in milliseconds and change badges separate. Construct dates at the app edge.

```ts
// Fragment of the proposed exemplars/open-files.ts. root is fixed for this state entry.
holds: hold => ({
  watcher: hold({
    from: ['watched'],
    args: data => data.watched,
    acquire: async (wanted, { signal, report }) => {
      const watcher = watch(root, path => report({ type: 'FS_EVENT', path }))
      try {
        await watcher.sync(wanted, signal)
        return watcher
      } catch (error) {
        await closeAfterFailedSetup(watcher, error)
        throw error
      }
    },
    update: (watcher, wanted, { signal }) => watcher.sync(wanted, signal),
    release: watcher => watcher.close(),
  }),
})
```

`closeAfterFailedSetup` is adapter code. It awaits close, preserving the initial cause and indicating
unconfirmed release if cleanup fails. Synchronization compares the desired revisions with what the
adapter actually armed. Unwatch and re-add changed revisions. On successful arming, arrange a second
stat to catch writes in the gap. Treat filesystem events as hints to stat the current path. Check
the path and watch revision before applying every result. An old event must never restore a closed file.
A full check stats each open file, as apack does today. It needs no borrowed watcher method.

Extend [open-files.ts](../exemplars/open-files.ts). Drive a delayed first sync, failure after partial setup,
a missed write during rearm, two inode replacements at the same path, close and reopen in one step,
stale stat results, unrelated edits and shutdown during update. Verify order, one live watcher and one
close. Compare actual paths armed with the final desired table. No module-side map or effects in a step.

### Git operations

`system.ts` starts repository owner, watcher and commit as separate machines. Today the parent reaches
into the Git watcher for `check()`, and `features/commit.ts` obtains a handle before staging paths.
Keep ownership local. Make the watcher owner answer a check, borrow its watcher and wait for the check
before asking for a refresh. Make the repository owner accept a stage request. Other machines send data.

```ts
// Inside the owner's two-phase STAGE answer. A selection id changes even on A → B → A.
prepare: (args, { data, refuse }) => {
  if (args.selection !== data.selection.id) throw refuse('stale', 'Repository changed')
  return { selection: args.selection, paths: args.paths }
},
work: (input, { use }) =>
  use('repository', (repo, { signal }) => repo.stageFiles(input.paths, { signal })),
done: (outcome, { data, input }) => finishStage(outcome, input.selection, data.selection.id)
```

The owner compares the expected selection at dispatch. Binding the work to its hold target protects
the interval through grant. `finishStage` reports what actually happened, including failure, and
refreshes only the still-current selection. Cancellation cannot undo a write that already happened.

Use an instrumented adapter with distinct repositories. Queue a stale request before dispatch, delay
a borrow until after switching, hold B's acquire while C supersedes it and return to the same path.
Also let A finish after switching to B. Assert which repository received each write and which selection
was refreshed. Cancel one of two concurrent users, then retire the instance while the other is blocked
on a read that only closing unblocks. The first cancellation must leave the second operation running.

## Evidence for migration

[The implementation plan](plans/held-at-the-edge-execution.md#19-resource-lifetimes) assigns these checks.
No claim below is held merely because this document names it.

| Workload | Acceptance criterion |
|---|---|
| Edit an unrelated field with many holds | Zero selector calls or argument captures. No scan of unrelated holds in core. |
| Edit one dependency | Cost follows affected declarations and selected values. Capture each relevant argument once. Compare structurally only after the identity fast path. |
| Launch and borrow a ready resource | Shared path lookup, expected constant-time grant and removal, no kernel transactions per borrow. |
| Cancel one work among many | Visit only its own requests and borrows. |
| Churn one target while a call is pending | One active lifecycle call and one latest target. Count scheduler starts separately from invocations. |
| Retire repeatedly | After confirmed cleanup no surviving waiters, controllers, timers, obsolete handles or old configurations. Test with forced GC as well as counters. |

Record work counts and isolated time distributions against the preceding head with 1, 100 and 1,000
unrelated holds or borrowers. Include no-hold systems and the existing one-field benchmark. A slowdown
on unaffected paths needs investigation before changing a default. Measure fresh inputs separately
from already owned snapshots. Record both kernels and the three compiler versions.

In apack, `packages/apack-host/src/bus/bus.ts` currently requests stop without awaiting it, and
`packages/server/src/server.ts` exits immediately afterwards. Desktop gives the API 5 seconds before
a hard kill (`packages/main/src/modules/api-server/config.ts`). This is a process deadline. Pack reload
has its own workload. Measure normal and slow unload with in-flight Git and file work. Record elapsed
time, grace overruns, abandoned phases and evidence of actual closure. Pass the remaining deadline,
reserve time for process exit and await teardown before replacing the pack. Verify forced shutdown
and ordinary reload separately before choosing the final defaults. The apack changes belong to its
migration, outside the three package implementation rows.
