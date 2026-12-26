# What is held, finished

**Design for [RFC §6.4](rfcs/held-at-the-edge-where-next.md#64-what-is-held-finished).**
[Row 19](plans/held-at-the-edge-execution.md#19-resource-lifetimes) settles the design. Rows 20–22 build it.
[Row 20](plans/row-20-lifecycle.md) implements changing holds, serial updates and confirmed replacement.
[Row 21](plans/row-21-borrowing.md) implements `use` and `Shape.holds`. [Row 22](plans/row-22-teardown.md) bounds
teardown. [Today's runtime](design.md#teardown) keeps handles in the host. The defaults below are provisional until
apack has been run with them.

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
| `hold((data, scope) => cleanup)` | Schedule once. Skip if the state exits before invocation. | Keep until exit, await cleanup on release |
| Full hold without `from`, or with `from: []` | Evaluate optional `args` once | Keep until exit |
| Full hold with `from` and `args` | Acquire with captured input | Changed arguments retire the instance and request a fresh one |
| The same with `update` | Acquire with captured input | Changed arguments reconfigure the same resource |

Follow the [`from` convention](../door/from.ts) for loads. An entry-only hold still sees all visible
data once. For a changing hold, require `args` and give it a read-only projection of the named fields.
Reject unknown dependencies at definition time. In both kernels diagnose an undeclared data read
even in a raw definition. Support spreading the projection. An explicit `undefined` input is a value.
There is no conditional absence convention.

Type the selector with the names guaranteed by every changing alternative. In `[] | ['files']`,
both branches supply `files` because the empty list reads the whole state. An omitted list does too.
Required tuple positions before or after a rest count. A wide array guarantees no particular field.
Allow `update` only if every alternative is nonempty, so the example above cannot declare one.
For inference write `args` before `acquire`, or annotate the input of `acquire` if it comes first.
A named `update` can be passed directly. Check its first two parameters against the awaited
handle from `acquire` and the value from `args`, just as for an inline callback. With an
overloaded callback, one overload must accept the pair together. A named `release`
receives the same handle. Keep rejecting asynchronous selectors.

```ts
// Inside the owner's definition
holds: hold => ({
  repository: hold({
    from: ['selection'],
    args: data => data.selection,
    acquire: (selection, scope) => openSession(selection, scope),
    release: session => session.close(),
  }),
})
```

The shape of this owner includes `holds: { repository: RepositorySession }`. Its work can write

```ts
work: (input, { use }) =>
  use('repository', (session, { signal }) => session.stage(input.selection, input.paths, signal))
```

The [session adapter](#git-operations) checks the intended selection and owns both Git and its watcher.
Only the owner has to know how to stop them in order.

Use a replacement for a different repository. Use an in-place update for the paths of one watcher.
A live update must tolerate calls already using the resource. If it cannot, choose replacement.
The adapter owns coordination inside its handle. The runtime never holds a lock across user code.

### Visibility and typing

- `Shape.holds` maps borrowable names to handle types. Preserve it through `InferShape`. Check that each
  named declaration is a full hold, that its awaited acquire result matches and that `update`, `release`
  and `use` receive the same type. Preserve the handle type through the hold builder's result so this
  check can actually be made. Plain-data checks apply to arguments, reports and work results only.
  A selector must be synchronous even if acquire explicitly declares its input as `void`.
  A selector returning no value is valid. A promise resolving to no value is still asynchronous.
- Short holds and unlisted full holds still require no extra shape annotations. A short hold is always
  private. Keep its cleanup inaccessible even through an untyped call. An unlisted full hold has no
  typed borrow name. A raw full hold can be borrowed by its declared name. Type erasure supplies no
  runtime access control. Preserve a short hold's privacy through [lowering](../door/forms.ts)
  and the frozen declaration view. Copy its declaration metadata and a changing hold's `from`
  list with the [definition machinery](../contract/definition.ts).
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
  dependencies and report edges in both acquire and update. Follow the scope parameter through
  rest parameters, literal keys, constant aliases, destructuring, type assertions and simple copies.
  A spread masks an earlier report only when it definitely supplies its own enumerable property.
  A structural type can describe an inherited method that a spread will skip. Check the literal and
  how its aliases are used. A method, tagged template or accessor can also receive the whole scope
  through `this`. A resource's own `report` method does not establish an edge.
  When a report or the scope itself reaches code the analyzer cannot follow, mark the graph
  uncertain. For example, a helper passed the scope can send any event through it. In both graph
  modes, withhold unused-event warnings when a mutable alias or dynamic key could call the report.
  This includes computed parameter keys, untracked rest tuple destructuring and implicit `arguments`.
  Treat a possible deletion or change of enumerability as uncertainty about the override.

## What travels where

Four identities separate the decisions that can go stale.

| Identity | Allocated by the kernel | Purpose |
|---|---|---|
| Slot | Once per declaration per state entry in a run | A restarted address cannot inherit a previous hold or its waiters. |
| Target revision | Once per distinct **transition** of requested arguments, after same-step coalescing | A → B → A across steps gives three revisions. A request for the first A cannot follow the third. |
| Generation | Once per attempt to acquire a physical instance | Late landings and reports belong to exactly one instance. An in-place update keeps the generation. |
| Operation | Once per lifecycle call, including each update | Authorize one invocation and match its completion even when the generation stays the same. |

All ids come from rollback-safe kernel state. Authors name a hold, never an id. In row 20 the first
generation shares the slot number. Acquire and release each occur at most once per generation, so their
operation keys are the kind and generation together. Repeated updates get their own operation numbers.

**Kernel.** Give each slot one transition function in each kernel. Keep declaration references, ownership,
ordering, desired revision and captured arguments, applied revision when known, outstanding operation
and any plain failure. Represent absence explicitly. A valid `undefined` differs from no input or a
missing handle. Distinguish an entry that left from one awaiting a replacement. Separate failures
that permit retry from failures that block it. Keep an operation's id and arguments until its matching input.
Keep at most one reliably applied argument snapshot, one outstanding operation and the latest target.
The applied snapshot permits an equality check after a skipped update. A potentially partial invocation
invalidates that knowledge. Never queue a history of edits.

**Host.** Keep the actual handle, controllers, active callback records, waiters, timer cancellations and
the right to finish each external call. Keep a separate indication of what the gate has published for
borrowing. The host tracks physical ownership and executes published instructions. The kernel alone decides
what to request next. Neither side infers the other's state from a promise settling.

**Boundary.** No handle, controller, waiter, cleanup closure or borrowed value goes into a snapshot, a
store row, a log or an input to a kernel. Normalize failures as for work. The acquire outcome carries
success or failure only. Never send the handle through the ordinary result copier. A real acquire
returning `undefined` owes one `release(undefined)`. A missing result must never manufacture that obligation. The host's
[observation of the adapter](#who-can-start-and-finish-a-call) determines which case occurred.

## Computing one decision per affected hold

1. Validate and compile the dependencies once using the [frozen declaration views](../core/definition.ts).
   Index `from` fields by declaration and depth. In core, use the same write index and persistent dirty
   set discipline as [ordinary reconciliation](../core/index.ts). Keep an independent scanning reference
   implementation so the differential suite can catch a missed dependency.
2. Keep the [entry order](../conformance/path.ts) of entry-only acquisitions. Reserve the place
   of a changing hold at entry and resolve its input from the final visible data. After handlers,
   raises and reconciliation quiesce, visit affected slots in declaration order. Compare field identities with
   `Object.is`. A child-only edit cannot re-evaluate a parent's selector. Keep the last observed dependency
   values even if evaluation failed. Apply the halt rule below.
3. Run a relevant selector synchronously at its declaring depth. Capture once with the kernel's ordinary
   argument operation and [versioned history](plans/row-18/decisions.md). Use the existing structural
   equality on captured values, with the identity fast path. Retain neither a whole extra visible view
   per hold nor a second cache. Replay starts from the same configuration and execution input.
4. Compare the final desired state with the operation already in flight. Derive at most one next
   lifecycle call per slot, plus the required publication or cancellation instructions. Restore all
   tentative edits, dependencies, bindings and allocated ids on handler rollback. Preserve
   [row 18 history](plans/row-18/decisions.md#execution-and-publication). A committed attempt keeps
   successful captures even when a handler rolled back. A refused capture changes no history. Abort,
   unknown outcome or loss discards the attempted successor. Withdraw a same-step entry and exit.
   Do not cancel a real operation for a change undone within the step.
5. Preserve debt for any live handle and operation through exit. Keep busy, idle and owner accounting
   consistent with existing work. A clean failure awaiting new arguments has no live resource to drain.
   Keep the innermost-first exit order, declaration order for aborting acquisitions and acquisition
   order for giving back live handles. If an update still owns the next handle, retire every
   generation on exit but withhold later releases on that exit until the update settles or skips.
   Signal short holds at retirement. Their listeners may be what lets the earlier update finish.
   A short hold revokes reporting before aborting on setup failure. Its wrapper observes the
   cleanup result before the host can see it. Restore the issuing context for each continuation,
   including nested thenables, validation and abort listeners. Expire it before forwarding
   the outcome, even on synchronous settlement. Direct calls keep the ordinary two arguments.
   Apply the same observation failure rules to its cleanup result as to any other acquisition.
   Issue the ready releases in order without waiting for each to complete. Independent exits do
   not share this queue. A blocked borrower can delay completion of its own release.

An exit names each release's predecessor in the `after` field of its `release` output or, where an
update delays the instruction, of its `left` availability output. This is a generation id, which can differ
from the slot after a retry. Stage these links only when the exit publishes. Calling a release
or accounting for an abandoned handle clears its successor's wait. A release that waits for a borrow
has not been called, so it delays its successors as an update does. If the gate closes, including
on store loss, the host continues each published exit in order without another step. It uses the
actual settlement of each update, even if the landing has yet to publish. A hung update can
delay its own exit, while cleanup from another exit proceeds independently. A dropped exit never
installs a dependency. The ordering applies to release instructions. An injected scheduler may
start already issued calls in any order, and their completion order is independent.

### When a step runs out of budget

Finalize the hold decisions on **every step that can publish changed data**, including a step that
ran out of handlers. Perform the same bounded pass over dirty holds before finishing the step.
This pass runs selectors and records effects. It runs no additional handler. At publication invalidate
old revisions, revoke their waiters and schedule the required operations as usual. The next lifecycle
landing can make progress on its own. No borrow waits for an unrelated input to finish reconciliation.
Do not change [the existing rule for loads](../core/index.ts) or bypass the separate system step limit.

With a budget of two, let the first handler select B and raise `STAGE`. Let the second launch work
for B and raise one more event. The step halts and publishes B. A pending grant for A must fail.
B's work can use B when ready, even with no more user input. If a later step selects A, work for
the first A stays stale. Withhold the halted step behind a watermark and check both publication and
rollback. An unpublished selection leaves the published target intact.

### Invalid selections and feedback

A selector that throws, returns a thenable or supplies invalid data reports a defect once per changed
dependency tuple. At entry remember a failed request so `use` can explain the failure. On re-evaluation
retain the old instance only for safe recovery or release. Invalidate old waiters. Fail requests for
the invalid selection with `HOLD_FAILED`. Never lend A because selecting B failed. Republish availability
only after valid selection on a later relevant change, even when that selection returns to A. Assign a
fresh revision after invalidation. A failed capture leaves history unchanged.

Extend the existing circle check to causal lifecycle deliveries. A callback changing its own inputs
directly or through another hold must not start an unbounded chain. Report the declaration and fields
involved. Preserve the causal chain on the desired target through asynchronous operations and
postponed reports. Test A's `acquired` changing B, then B releasing, reacquiring and changing A.
Record the cause when a lifecycle call reports. If an update reports an edit to its own inputs,
delaying delivery until after success cannot turn that edit into an independent change. Diagnose
the cycle before launching another update. Block grants as for invalid selection until recovery.
Carry the initiating cause through entry-only holds, including short holds. A child started during
reconciliation inherits the cause of entry and the last actual edits to its changed dependencies.
A pending child keeps its cause per key across evaluations that return equal arguments, even
when another child changes. A pending removal keeps the cause that dropped that key until exit
or restoration. An unrelated postponed event can neither add nor erase that cause.
Only still-entered slots can participate in another selection. Drop departed identifiers as
the chain advances.
An independent later input starts a new chain. The [file watcher](#open-files) illustrates why
the distinction depends on what caused the change, even when an update is in flight.
A halt or step limit must still admit teardown and late settlements.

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
| Target equals the applied arguments before any update starts | Keep a healthy instance once any skip is accounted for. Never revive a retiring instance or trust a partially applied update. |
| A → B → A after retirement began | Finish releasing A even if release is still queued. Acquire a fresh A only after confirmed release. |
| Target changes during acquisition | Skip a queued acquire. With in-place updates, let a running acquire finish and apply only the latest adjustment. For replacement, abort the old attempt once. A late success must be released before starting the next instance. |
| Ready, changed arguments | With `update`, start an update. Otherwise retire, release and only after confirmed success acquire the latest target. |
| An update is waiting to start | Replace the desired target. The host revokes entry and acknowledges the skip immediately, even if the scheduler never runs the job. |
| An update is executing | Abort it once. Remember only the latest target. Wait for settlement. A started call may have changed the handle even if it rejected on abort. Restore the latest configuration, including A → B → A. |
| An up-to-date acquire succeeds | Run `acquired` once for the new instance. Reconcile its effects before publishing readiness. Never invoke it for an obsolete instance being returned. |
| Current update succeeds | Record the applied revision. Publish readiness if it is still wanted. An update never replaces the handle or re-runs `acquired`. |
| Exit | Stop grants, reject waiters, abort outstanding operations and borrowers. Cancel a queued start. Return each obtained instance once when safe. Preserve any release already running. |
| Release completes successfully | Pay the old instance's debt once. If still entered with a replacement requested, acquire only the latest target. Otherwise finish retirement. |

Changes during acquisition that keep the instance run `acquired` for that instance and reconcile its
effects before the first update or grant. A failed obsolete acquire that obtained nothing can move
straight to the latest target. A queued acquire skipped before invocation has nothing to return.
The host records a skip as soon as it revokes entry. A late job cannot undo that skip.
A skipped B in A → B → A can save a call. A B that ran might have partially applied. The next update
must converge from that state. If the adapter cannot restore arbitrary partial changes, select replacement.

### Failure and recovery

| Failure | Consequence |
|---|---|
| Acquire fails cleanly | Keep the cause while entered. Reject waiters for that target. A later distinct target can acquire again. |
| Current update fails | Revoke access, record the failed target and retire the possibly altered instance. Only confirmed teardown and a later distinct target allow a new acquisition. |
| Superseded update settles after cancellation | Suppress the obsolete application failure. Restore the latest target or finish retirement. Observe all accessible promise rejections. |
| Release fails, an acquire result is unreadable, or the generation's teardown or superseded update times out | Record uncertainty separately. Refuse grants and automatic retries on this slot, even on a later argument change. Keep responsibility for late results. |

A distinct target requires structurally different valid arguments. A failed B followed by an
invalid selection and another B stays failed. A valid C permits retry after confirmed cleanup.
This is independent of revision numbers. Returning to a healthy A after invalidation still gets
a fresh revision so a stale waiter cannot claim the new selection.

Deliver current acquisition and update failures to `failed`, or emit a defect if absent. Always report
a release failure, including during replacement. If the state is active and waiting for a replacement,
also deliver that failure to its `failed` handler. Preserve the cause and phase. A resource adapter must
unwind partial setup before reporting a clean acquisition failure. If its unwind fails, treat ownership
as uncertain. The design requires an explicit way for an adapter to indicate this case. Use a reserved
failure code `HOLD_RELEASE_UNCONFIRMED` on the thrown error. On a plain rejection object, use an own
data property. For an Error, give it an own data property too. The host saves its descriptor once,
before even reading the prototype. Classification and formatting can trigger traps that change or
remove the code. An unreadable attribute elsewhere cannot authorize a replacement.

A throw from the adapter body or an explicit rejection ends the operation. A throw while reading
`then`, installing an observer or following a nested thenable leaves its outcome unknown. So does
a cycle of callable thenables. Method identity cannot distinguish a clean rejection from a failed
attachment. This applies equally to bound methods and promises from another realm. A thenable
should call its rejection callback to indicate failure. An object that removes its `then` before
resolving to itself is still a valid handle.

An unobservable acquire blocks replacement. An unobservable update can still be mutating its handle.
Revoke reports, signal cancellation and retirement, and report `HOLD_RELEASE_UNCONFIRMED`. The host
abandons the handle and accounts for its release as unconfirmed. It cannot safely invoke even
`release`. No further update, readiness or replacement is possible for that slot before exit.
This can leak an external resource. An exclusive owner must establish cleanup out of band before
restarting. Return ordinary, observable promises. If an adapter prevents observer installation,
only the adapter can guard against a later unhandled rejection. An observable operation that merely
takes a long time still waits for settlement.

Keep a diagnostic for a failed release or uncertain cleanup until that landing publishes its
handler or defect. The kernel records whether the matching failure handler ran or the step emitted
the corresponding diagnostic. A skipped handler, a log entry or an unrelated defect leaves the
obligation open. A handler that was entered still heard the failure if its store unit then threw.
If delivery or publication fails, the host reports the failure once, even on a late landing after
close. A separate scheduler fault cannot pay this obligation. A call to `settled()` from
that diagnostic must wait for any release the landing still owes.

Require an explicit, matching success for release before replacement. A malformed update cannot
confer readiness. An unconfirmed release blocks automatic replacement. Validate raw kernel inputs
and scheduler acknowledgements. Distinguish a [fault before release](#who-can-start-and-finish-a-call)
from an invalid acknowledgement after release starts. Neither can erase a handle the host obtained.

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
2. Install the final availability and revocations of **one published step** before any external
   callback, including logs, `watch.leaves`, subscribers, abort listeners and work launches. Any of
   them could call a retained `use`. Keep effects in order. Stage no facts from a later step. An
   early launch and a later replacement in the same step must already deny the departing target.
   Recheck after reentrant calls and before granting a waiter.
3. The [Calls port](../host/index.ts) can delay invocation and landing independently. Use the same
   hold lane in [simulation](../sim/index.ts) for acquire, update and release. Count operations
   individually and apply the rules below even to a synchronous adapter.
4. An acquire's `report` is tied to the generation, including while acquiring. A failed acquisition
   loses it before error capture, even when acknowledgement is delayed. The live host accepts
   reports only through the adapter's callback. Recorded reports can still replay in the kernel.
   Freeze the issuing decision's slot IDs on the instruction (`causes`). When a resource calls
   a different listener, record those IDs on the report (`via`). Only the listener's own
   generation and revision authorize delivery. The live host reuses the instruction's frozen
   IDs when handing over the event. Raw replay captures both fields together, since they may
   share outside objects. Validate the IDs on both paths and take the union of live slots.
   Repeated exits can otherwise double a shared chain on every hop. Preserve the result
   through postponement and replay. Supersession follows the new edit, including a
   selection that failed. Capture retirement once, including an independent exit's empty chain.
   Use it for retirement listeners, delayed release and its failure handler. Looking up the
   generation or latest target later can invent or erase feedback.
   Settlement ends the adapter's association even if the scheduler still holds the receipt.
   Use a fresh synchronous scope for error conversion and abort listeners, including a port
   fault. End that scope on return or throw. It cannot renew a report or give a task scheduled
   by a getter the failed call's cause. A pending call alone cannot establish causation.
   The host follows synchronous calls, its own thenable resolution and continuations with
   platform async context. Use the update's own `report` after `await` for portable attribution.
   This reporter is tied to the operation and target. Accept new reports only during that call.
   Recheck authority when receiving **and delivering** an event, including postponed events. A queued
   update report may outlive successful completion while its revision is still applied. Cancellation,
   failure, supersession or retirement invalidates it. Capture the event at handover. Ignore old reports
   even if a new holder has the same address, name and arguments. At revocation detach the report
   callback from the host, its signal listeners and any result, including a short hold's cleanup.
   A listener that keeps only the expired function must not keep a released handle alive.
5. At the [system step limit](../conformance/host.ts), accept landings without handlers. Keep a
   still-wanted instance until exit. Return obsolete or departing instances. Permit stop and drain.
   Forbid new application work and replacement. End unresolved waiters with a cause. When the gate
   closes, the host takes over cleanup without requiring a further kernel input.

### Who can start and finish a call

For each operation keep three facts separate. Has anyone claimed invocation? What did the adapter
actually return or throw? Has the scheduler acknowledged that result? A single flag on
[`landed`](../host/index.ts) cannot tell these apart.

- Claim entry once **before** calling user code. Check the operation, current published authority and
  deadline at entry, even on a reentrant call. A queued acquire or update that became obsolete is
  skipped. A repeated job cannot invoke again. Close the logical operation once, with a matching
  acknowledgement, a skip or an explicit failure. Ignore duplicate or stale completions.
  Detach the job and acknowledgement from the operation at completion so a scheduler retaining
  either callback cannot keep a handle, listener or host alive through it.
- Observe the actual return, synchronous throw or asynchronous settlement in the host, starting at
  invocation. Assimilate a thenable once and attach rejection handling immediately. Retain any handle
  as soon as it arrives, including `undefined`. Never send a handle through another promise chain.
  Return a private receipt from the resource job for both success and adapter failure. Return it
  directly for a synchronous result or fulfill a promise with it on settlement. The port chooses
  when to call `landed({ ok: true, value: receipt })`. Only that operation's receipt acknowledges the
  result the host holds. Acknowledged adapter rejection follows the ordinary failure rules.
  A scheduler's `ok: false` is a port fault.
- A port fault gets one diagnostic. A throw after a valid acknowledgement cannot rewrite the result.
  Treat an early, missing or contradictory receipt as a protocol failure when the port attempts to
  land it. A port that simply delays delivery remains pending until it responds or teardown intervenes.

| Port fails before acknowledgement | Host action |
|---|---|
| Before invocation | Revoke the queued entry atomically. A skipped acquire obtained nothing. A skipped update changed nothing. In either case fail the affected target. For an owed release, claim it directly once when safe. |
| After starting acquire or update | Quarantine the generation. Abort once. Admit no users or replacement. Await actual settlement or account for abandonment. A late successful acquire still owes one release. Join a started update before releasing. |
| After starting release | Observe its actual settlement. Never retry it. A missing or invalid acknowledgement leaves handoff unconfirmed. |

Suppose B is waiting for A's release and the port sends a bogus receipt **before** invoking it.
Report the port fault once. The host revokes the queued job, invokes release directly when safe
and acknowledges its actual result. A confirmed success published while B is still wanted permits
B to start. A late scheduler callback does nothing. A failed or timed-out fallback blocks replacement.
If the port already started release when it sends the invalid receipt, observe that invocation,
block replacement and never retry release.

Initiate a release only with published authority or when taking responsibility on closure.
Expiry can transfer an already authorized release to a continuation. Keep a single owner through
that transfer.

If a port starts an async acquire, throws and later calls `landed`, the throw cannot masquerade
as a clean acquire failure. No grants, no overlapping acquisition, one release if it succeeds,
one observation of any rejection and no second payment of the obligation.

This changes the internal scheduler contract for resource jobs. Update the simulator and explorer
together. Keep [plain-value checks](../host/handover.ts) for work separate. Retain tests for inherited
data fields, inaccessible getters, a genuinely missing result and a real `undefined`. Replace the
[old expectation](../checks/differential/host-admission.test.mjs) that a malformed landing can discard
a known handle, including [contradictory status](../checks/differential/host-ownership.test.mjs).

## Borrowing

The only form is `use(name, callback)`. It returns a promise of the callback's awaited result.
A bare `await use(name)` would pin the handle across every later await.
Track each actual borrow in the host from just before callback invocation through a `finally`
that runs before the returned promise settles. Propagate the callback's value or original error.
The callback must finish all uses of the handle before returning. JavaScript cannot revoke a reference
that application code deliberately saved. Never return it as work data.

### Binding the request

Bind each job to the hold selection visible when the kernel chooses its effective input. Preserve
that binding through concurrency queues, delayed launch and every later `use`. The host may check a
binding against current availability. It may never move the binding to the latest target.

| Work | Take the binding |
|---|---|
| Two-phase answer | With the input selected by `prepare`, before applying its change. Without `prepare`, at dispatch. |
| Call without `args` | At issue alongside the explicit input, before a handler's change. |
| Call with `args` | At [dispatch](../core/index.ts) with the effective arguments, after applying the handler's change and before queueing. Both kernels already evaluate `args` there. |
| Entry work, write or load | When its input is selected. Keep that selection while queued. |

The distinction is whether the author supplied `args`. The [typed door](../door/index.ts) can
generate an unboxing function even for an omitted selector. Preserve that distinction during
lowering and definition processing. For a [load](../core/index.ts), store the binding with the
selected input in `Wanted`, including across halts and concurrency limits. Pair it with the same
arguments in `Live`. A poll reusing those arguments reuses their binding. A new selection binds anew.

For a polling load that should follow a repository switch, include the selection in `from` and
return its id in `args`, for example `args: ({ selection }) => ({ id: selection.id })`. Naming a
dependency alone reruns the selector. If the result still compares equal, the live load keeps its
original input and binding. After A → B, each such poll's `use` rejects with `HOLD_SUPERSEDED`
until the load is selected anew. Including the id starts a fresh load for B and retires A's timer.

An explicit selection carried in earlier input needs an application check too. Reject a mismatch
before issuing the operation, including in `args` if it joins explicit input with post-change data.
The kernel cannot infer a repository from arbitrary arguments. For a sensitive ask, check the
selection on dispatch and again in `done` before changing the currently displayed result.

For example, start on A. Issue a call, select B in the same handler and raise an event restoring A.
A call with `args` reading the selection takes B. The step publishes A, so that borrow fails with
`HOLD_SUPERSEDED` even if the job starts much later. A bare call issued for A can use A. If the step
instead publishes B, the bare call for A is stale and the call that took B may wait for B.

Share one immutable name index per declaration path and a persistent map of slot bindings. A launch
retains a root, with no copy or scan of the holds in scope. For a dirty slot, keep a token for its
observed dependency tuple in that step. Resolve tokens against the final tuple before finishing the
step. Bind a matching request to the final target. Reject an unmatched intermediate selection as
superseded, even if a fresh evaluation might have produced equal arguments. Never run a selector a
second time to resolve a token. A request already bound to a revision keeps it when the selected
arguments remain equal. Preserve same-step restoration of the original tuple.

Retain only slot and revision information or an explicit failure in queued jobs. Use step-local
records for unresolved tokens, finalize them once, and discard temporary data and dependency views.
No binding may pin an old configuration. Rollback discards tentative bindings along with tentative
work. A queued job from a previous step never acquires a new binding.

### Grant or wait

| At `use` or on resumption | Result |
|---|---|
| Work cancelled, dropped or already landed, including cancellation simultaneous with exit | Reject `WORK_DROPPED`. Never invoke the callback. |
| Unknown or private name | Reject `HOLD_UNKNOWN` and diagnose the invalid request. |
| Slot left, run gone or host closed | Reject `HOLD_LEFT`. |
| Target revision superseded | Reject `HOLD_SUPERSEDED`, even if the old arguments recur. |
| Current request failed or retirement uncertain | Reject `HOLD_FAILED` with the phase and cause. |
| Matching target acquiring, being replaced or still applying its update | Wait for that revision only. Never fall back to a departing or partially updated handle. |
| Matching target published ready | Register a borrow against the exact generation and invoke the callback. |

Check for a callable callback before registration. Reject an invalid callback with `TypeError`. Other
rejections have stable `code` fields. Apply the table top to bottom. When both are visible at the
check, work cancellation wins over slot exit. Keep a rejection already delivered. Recheck work,
slot, revision, generation and readiness in the resuming microtask. Register without yielding
between the final check and the call. While A is releasing, B's work can wait for B. Publishing C
rejects B's waiters immediately.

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

Give the new scopes an abort signal with listener support even in an ES-only consumer. Today's
[`Signal`](../contract/index.ts) and the fallback for [`Dropped`](../door/index.ts) promise only
`aborted`. Keep existing work callers compatible. Expose the native type where available and at least
this structural surface for retirement and borrow cancellation, including in the raw contract.

```ts
interface Cancellation {
  readonly aborted: boolean
  addEventListener(type: 'abort', listener: () => void, options?: { once?: boolean }): void
  removeEventListener(type: 'abort', listener: () => void): void
}
```

Check an already aborted signal on registration. Make the action idempotent under reentry. If the
listener initiates a close, retain its one result and observe rejection immediately, even if release
will join much later. Propagate that same failure at release. Test early abort, synchronous throw,
early rejection, listener removal and a second cancellation.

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

### When permission to start ends

A signal can be advisory. An actual drop starts a budget. Abandonment permanently withdraws the
right to start. Keep the [delayed work case](../checks/runtime/work-invocation.test.mjs) in which
already scheduled work starts after stop with an aborted signal and `defer` runs immediately.
At the deadline revoke every **unstarted** work item, including a write, acquire or update, before
resolving a wait. Direct close revokes them immediately. An entry attempt must check the deadline
itself even if a timer has yet to fire. A late job can acknowledge a skip but cannot run user code
or settle anything twice. Already running code can only be signalled and observed.

For holds, exit or supersession already withdraws an unstarted acquire or update at publication.
Apply this uniformly to short and full holds. Deliberately revise the
[queued short-hold case](../checks/door/forms.test.mjs) to expect zero invocations and zero cleanups
after exit before entry. Keep a separate case for exit **after** invocation. Abort the short hold's
private signal once and run any cleanup returned later exactly once.

Release remains owed. If still queued on expiry or direct close, revoke the scheduler's copy and
claim the release directly once it is safe. If already invoked, join that invocation. A dropped
borrower timing out on an otherwise healthy generation does not retire it or abort another user.
Keep that overdue user in the safety check for a later release until its callback really settles.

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
requires all obligations to settle without abandoned cleanup. Inspect defects too. A caller replacing an
exclusive resource must verify handoff with its adapter. Parsing human-readable strings cannot prove it.

For the apack trial require an adapter acknowledgement keyed by the actual session. Distinguish
`closed` from `unconfirmed` with a phase and cause. A missing acknowledgement, timeout or failed
unsubscribe prevents exclusive reuse. A late success can inform a separate recovery decision without
changing the completed drain. Exercise this from the real owner. If it cannot decide safely, compare a
structured drain result with the adapter acknowledgement before changing the public return type.

## Two applications that decide the design

These are implementation requirements drawn from apack at `1b6afd4107`. The repository paths below
are relative to `packages/default-setup/src/features/code/be/` in that checkout. Both examples must run
through the public package on both kernels, with controlled promises and a real consumer test.

### Open files

In `services/open-file-watcher.ts`, `OPEN` and `CLOSE` reach a module map to call `add` and `unwatch`.
A save can replace the inode while leaving the path unchanged. The watcher then points at a file no one
will write again. Looking only at a list of paths misses this case.

Replace the map and instance id with a hold. Keep a plain `watched` table mapping resolved paths to
watch revisions. Allocate from a single increasing counter per owner so even a coalesced close and
reopen gets a new revision. Advance on replacement too. Keep signatures, presentation names, modification
times in milliseconds, read ordering and change badges separate. Construct dates at the app edge.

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
adapter actually armed. Unwatch and re-add changed revisions. Confirm arming before the follow-up
stat that catches a write in the gap. Chokidar 3's `add()` returns immediately and its initial
`ready` event does not repeat for each addition. Require an adapter with an observable arming
boundary or keep checking across the gap until coverage is established. Test a write after
`add()` returns and before the watch is effective. The filesystem test gives Node a poll turn
after registration on macOS. That turn is specific to the test adapter, not a readiness protocol.

Mark a path uncertain **before** attempting to add or remove it. An adapter can throw after
changing coverage. A later sync must remove any uncertain registration before it can trust or
re-add the path. This requires idempotent `unwatch`. If that is unavailable, replace the watcher
after confirmed teardown.

**Order reads separately from watch revisions.** A stable watch can still get an old result last.
Use one sequence per open path across the initial stat, `FS_EVENT`, `CHECK`, `CHECK_ALL` and the
post-arm stat. A full check requests one read for each open path. It needs no borrowed watcher.
Never use modification time as a sequence number.

[The executable example](../exemplars/open-files.ts) uses one ticket per path for both single and
batch reads. [The real tests](../checks/real/open-files.test.mjs) include a filesystem-backed adapter.
The listener installed by `acquire` reports `FS_EVENT` as a hint to read the path. The hint alone
never edits `watched`. A fresh stat from a separate work completion can confirm a new inode and
advance that path's watch revision once, even during rearming. Duplicate hints and an unchanged
post-arm stat cause no further update. Keep the [feedback check](#invalid-selections-and-feedback)
for a report that directly changes the watcher's inputs.

- Record path, watch revision and request number at issue. Apply a result or failure only if all
  three still match the latest request. A newer failure cannot authorize an old success. Drop the
  read state on removal. CLOSE cancels the path's own read immediately. The `forget` job closes
  that opening to future scans. A CHECK spanning several paths can start a stat until `forget`
  runs. The scheduler must let cleanup start while a stat is pending to release CHECK without
  waiting on disk. A new watch revision keeps the opening live. A reopen uses a new identity.
- Prefer one stat in flight with one trailing rescan per path. Repeated hints update the trailing
  request. A check joins a read issued to cover it or a later request. Settle its callers on success,
  failure, supersession or close. Do not let a superseded read decide a badge or rearm the watcher.
  Keep sequencing out of `watched` so a stat cannot trigger its own update.
- Establish a baseline signature first. The initial stat is silent. A delayed first sample can
  supply a comparison baseline. Only the newest successful request may publish a change or
  rearm. A native hint before a baseline is known makes coverage uncertain. Rearm once on the
  next successful sample of an existing file, even if the opening stat failed or both samples
  saw the new inode. Without a hint, two identical samples cannot reveal which inode was armed.
- Inject a late `CHECK` result
  sampled at 1 after `CHECK_ALL` applied 2 on the **same inode**.
  The only notification is 2. Checking unchanged data again is quiet. Test the acceptance rule with
  inverted deliveries even when the adapter serializes reads. Also test a lower timestamp for a real
  new change, a late failure and coalesced checks under load.

Extend [open-files.ts](../exemplars/open-files.ts). Drive a delayed first sync, failure after partial
setup, two inode replacements, same-step reopen, unrelated edits and shutdown during update. Verify
the paths actually armed, one live watcher and one close. No module-side map or effects in a step.

### Git operations

In apack, `git-watcher-actor.ts` gives the watcher a repository with `setGitRepository`. The
watcher retains it and can still use it during a check. The change callback calls
`repository.noteChanged(paths)` before notifying readers. A borrow from a sibling cannot last
for that watcher's lifetime.

Give one owner a selection-scoped `RepositorySession` that owns the repository and its watcher.
Hold it where neither closing nor selecting leaves it, with a selection that can be nothing. A hold of
the state that has one selected is let go as that state is left, and entering it again acquires
another beside the one still closing.
Pass the whole acquire scope to `openSession`. Use `signal` for setup, `retiring` to stop admission
and `report` to notify after invalidation. Use the same repository for staging, invalidation and
refresh. The parent asks this owner to check. The commit machine asks it to stage. Both pass
only data. Preserve check-before-refresh
on success and failure and the refresh fallback without a watcher. On teardown deny new commands,
disable reports, stop and join watcher checks, verify unsubscribe, then close the repository.
Unwind partial setup in reverse order.

Track every unsubscribe through settlement, including one started by an earlier watch error. The
pinned Git watcher can remove a subscription and swallow that unsubscribe's rejection before
`stopWatching()`. Joining the final stop alone cannot prove closure. Require the adapter to account
for those subscriptions and surface failures. If the underlying watcher cannot supply that evidence,
report unconfirmed teardown and block exclusive handoff.

Today the UI in `../fe/features/commit/state.ts` sends paths and refreshes status on completion.
Add the selection id at the UI action. Keep it through both forwarding hops and use it for
optimistic edits, late completions and refreshes on both ends. Allocate a fresh id even on A → B → A.

```ts
// Inside the owner's two-phase STAGE answer
prepare: (args, { data, refuse }) => {
  if (args.selection !== data.selection.id) throw refuse('stale', 'Repository changed')
  return { selection: args.selection, paths: args.paths }
},
work: (input, { use }) =>
  use('repository', (session, { signal }) => session.stage(input.selection, input.paths, signal)),
done: (outcome, { data, input }) => finishStage(outcome, input.selection, data.selection.id)
```

The adapter checks the id, admission and cancellation immediately before dispatch, including after
an internal queue wait. The pinned Git API takes `repository.stageFiles([...paths])` with no signal
argument. Keep the borrow through actual settlement. Racing it with abort could free the resource
during a write. Git's `close()` waits for queued commands and allows later reuse, so the session
itself must enforce retirement. Report what actually happened. A user switching away cannot undo a
write already dispatched or authorize refreshing the new selection with the old result.

Use disposable repositories and record which one received each write. Switch before dispatch, while
waiting to borrow, inside the session queue and after dispatch. Overtake B's acquire with C and
return to the same path. Delay a check through teardown and inject an unsubscribe failure both
before and during shutdown.

Separately use an instrumented resource with a read that only closing can unblock. Cancel one of
two borrowers and then retire the instance. Verify that only retirement disrupts the second user.

## Evidence for migration

[The implementation plan](plans/held-at-the-edge-execution.md#19-resource-lifetimes) assigns these checks.
No claim below is held merely because this document names it.

| Workload | Acceptance criterion |
|---|---|
| Edit an unrelated field with many holds | Zero selector calls or argument captures. No scan of unrelated holds in core. |
| Edit one dependency | Cost follows affected declarations and selected values. Capture each relevant argument once. Compare structurally only after the identity fast path. |
| Launch and borrow a ready resource | No per-launch scan or copy of visible holds. Shared path index, expected constant-time grant and removal, zero extra store transactions. |
| Cancel one work among many | Visit only its own requests and borrows. |
| Churn one target while a call is pending | One active lifecycle call and one latest target. Constant incremental work per slot beyond dependency lookup, selection, comparison and notifying affected waiters. Count scheduling, invocation and settlement separately. |
| Retire repeatedly | After confirmed cleanup no surviving waiters, controllers, timers, obsolete handles or old configurations. Test with forced GC as well as counters. |

Record work counts and isolated time distributions against the preceding head with 1, 100 and 1,000
unrelated holds or borrowers. Include no-hold systems and the existing one-field benchmark. A slowdown
on unaffected paths needs investigation before changing a default. Measure fresh inputs separately
from already owned snapshots. Record both kernels and the three compiler versions.

At the pinned apack revision, `packages/apack-host/src/bus/bus.ts` calls a void stop and can
respawn immediately. `packages/server/src/server.ts` exits after stopping the bus. Desktop allows
5 seconds before escalating to a hard kill (`packages/main/src/modules/api-server/config.ts`) and
still waits for exit. Measure normal and slow unload with in-flight Git and file work. Record
elapsed time, grace overruns, abandoned phases and evidence of actual closure. Pass the remaining
deadline, reserve time for process exit and await confirmed handoff before replacing the pack.
Test pack reload, normal shutdown, mid-boot shutdown and forced exit separately before choosing
the defaults. The apack changes belong to its migration, outside the three package implementation rows.
