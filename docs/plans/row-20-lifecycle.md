# Row 20 lifecycle model and operation ownership

[Row 20](held-at-the-edge-execution.md#20-reconcile-held-resources) has two reviewable parts.
PR 296 introduced the model and made the host responsible for scheduler acknowledgements and late
acquisitions. Its follow-up implements changing holds, feedback, replacement and the watcher.
[The design](../held-finished.md) also describes the next two rows.
Borrowing and teardown budgets appear only in the model.

## Reproduce

Run `node --test checks/models/lifecycle.test.mjs checks/differential/host-resource.test.mjs`
from the repository root. The [oracle](../../models/lifecycle.ts) imports neither kernel.
Its gate queues decisions in commit order. Adapter invocation, mutation, settlement and acknowledgement
can all occur separately from publication. A slot can have one outstanding operation and the latest
target. The host knows separately whether it has the handle and whether users may access it.

The [schedule tests](../../checks/models/lifecycle.test.mjs) use one ordered adapter lane per slot,
one publication lane and a user lane. Unreduced enumeration starts with an unpublished entry for A.
The user selects B, returns to A and stops, in that order. All adapter calls in this enumeration
succeed. It visits 13,417 orders for in-place updates and 19,297 for replacement.
The checker counts invocations and terminal accounting by operation and compares every acquired
generation to the set of releases. The first failure includes its choices for replay.

The two-slot sample uses seed 295 and 256 schedules in each of four runs. Each slot has one user.
The other slot stops independently. One pair of runs starts at entry and another with both users
already borrowing. Each pair tests loss or a possible expiry during retirement or cancellation.
Of the 512 ready-start schedules, 188 invoked at least one update. The tests check that both users
actually obtained grants and that update and abandonment paths ran. A failed sample replays its
choices and prints the trace. A separate test changes the input 10,000 times during one acquisition
and counts the model's live slots, operations, pending facts and requests.

Named cases exercise a failed selector's representation, handler rollback, a budget halt,
port failure, callbacks during close, both orders of expiry and settlement, overlapping stops and restart.
A failed commit and a loss are modelled as closure after the retained prefix has published.
A halt commits the final selection. These are abstractions of the store and handler queue.
The model contains no real timer, interpreter, file watcher or work API. Deadline ticks, grace,
work cancellation, report causality, general fairness and heap retention are outside these bounds.
The [comparison against both kernels](../../checks/differential/host-resource.test.mjs) covers
release ownership and receipt faults. No production comparison is claimed for future features.

## Production comparisons

[The driver](../../models/changing.ts) compares the next operation, arguments and readiness with the
independent model at every publication. The 810 schedules per kernel cover two reconciliation policies,
zero to two selections in each of four intervals and either no failure or one of four fault positions.
Here every issued operation starts. [The host cases](../../checks/differential/host-updates.test.mjs)
separately delay entry, acknowledgement and durability. They also force observer installation to
fail on local, bound and foreign promises. A late update must never run against an already released
handle, even if the state exits immediately. The [failure cases](../../checks/differential/hold-failures.test.mjs)
check whether the handler actually heard the failure when a store unit skips or throws. The
[short hold cases](../../checks/door/forms.test.mjs) make an earlier update wait for the later hold's
abort signal and delay the cleanup itself at the scheduler.

The host tests also close the gate during a published exit with pending updates. They check release
issue order within each exit, independent cleanup across exits and loss before publication.
A rejection that deletes its cleanup marker during prototype inspection must still block replacement.
Forced GC keeps expired report functions alive, including reports with signal listeners, and checks
that released handles disappear.

The [graph cases](../../checks/graph/graph-forms.test.mts) cover both hooks in both graph modes,
including methods that receive the scope through `this` and spreads that may skip an override.
The [selector cases](../../type-tests/holds.ts) check common fields across tuples, rest positions
and entry-only alternatives, and reject an update whenever the list might be empty.

[A seeded comparison](../../checks/differential/changing-holds.test.mjs)
runs 160 schedules with two declarations, duplicate landings and skips, comparing every output and idle
decision. With forced GC, 32 replacements keep only the last handle and retirement signal. Neither
remains after stop. Keeping completed scheduler callbacks alive also leaves no operation signals
or released handles reachable. After 256 alternating exits triggered by reports, the measured
configuration size stayed at 185 in core and 69 in reference. The feedback cases separately
exercise live ancestors through entry-only holds and deferred child starts. The
[listener cases](../../checks/differential/hold-feedback.test.mjs) distinguish an update calling a
saved listener from an external notification while that update waits.
The [cleanup cases](../../checks/differential/hold-cleanup.test.mjs) reverse which action comes
from the user. Only a real feedback loop may stop the next update. Exercise the same distinction
[behind a watermark or another update](../../checks/differential/delayed-cleanup.test.mjs) and
[when a release fails after reselection](../../checks/differential/release-cause.test.mjs).

Reproduce the targeted checks with the following commands in addition to the full check.

```sh
node --expose-gc --test checks/differential/{changing-holds,hold-feedback,host-updates,hold-failures}.test.mjs
node --expose-gc --test checks/door/forms.test.mjs checks/real/open-files.test.mjs
npm run package:smoke
node --expose-gc tools/holds-bench.mjs /path/to/base .
```

At apack `1b6afd4107`, `code/be/services/open-file-watcher.ts` reaches through a module map to add
and unwatch paths. The previous example watched one directory and filtered notifications in state.
[The new version](../../exemplars/open-files.ts) names the paths and their watch revisions in data.
The adapter knows when coverage is effective and performs a post-arm read to close the observation gap.
Every opening gets a plain object shared by its tickets. The scan adapter keys pending reads by
that object, so two owners of one definition can close the same path independently. This uses
[the existing handover identity guarantee](row-18/decisions.md#which-snapshot-to-reuse).
Only own properties are paths. The tests open, resample and close relative filenames such as
`constructor`, `toString` and `__proto__` and check that a late hint cannot reopen them.
The state checks both the opening revision and the order of requests across single and batch reads.
An opening sample delivered late is useful only for comparison. A hint while that baseline is
unknown requires a fresh registration on the next successful sample, even if both stats saw the
replacement. Tests check the next physical write as well as the recorded inode. A rejected
`add` or `unwatch` can have changed coverage already, so synchronization clears uncertain paths
through idempotent removal. Closing a path cancels its own reads. Once the cleanup job runs,
no queued check can restart a scan for that opening. Tests run the jobs in both orders.
Application migration and deadline trials are separate work.

### What would break these guarantees

Three changes to a disposable reference checkout each failed the corresponding named conformance case.

| Claim | Change | Observed failure |
|---|---|---|
| `held.follows-fields` | Keep the old target on a budget halt | Missing update for B |
| `held.serial-updates` | Treat a superseded mutation as a skip | No restoration of A |
| `held.confirmed-handoff` | Accept a malformed release as confirmation | Unexpected acquisition |

## Cost of a changing declaration

On Node 24.16.0 the following are median microseconds per edit from seven samples in separate
processes for base `1e7af99e` and this implementation. The first update stays in flight through
the edit loop. No extra operation is issued. One settlement then requests exactly the last input.
Configuration size stays constant after warm-up. Unrelated edits make zero selector and capture
calls. An affected edit makes one of each. The reference deliberately scans to check the core index.

| Edit | Other holds | Core | Reference |
|---|---:|---:|---:|
| Unrelated | 1 | 6.82 | 9.66 |
| Unrelated | 100 | 7.26 | 39.64 |
| Unrelated | 1,000 | 7.71 | 220.86 |
| Selected | 1 | 12.49 | 16.95 |
| Selected | 100 | 13.15 | 51.63 |
| Selected | 1,000 | 13.51 | 266.21 |
| Selected with 100 owned entries | 1 | 15.35 | 17.48 |
| Selected with 100 fresh entries | 1 | 36.77 | 48.63 |
| Selected with 1,000 owned entries | 1 | 15.56 | 17.56 |
| Selected with 1,000 fresh entries | 1 | 241.87 | 250.54 |

The selector in the fresh cases allocates a new list. Its contents must be captured every time.
Keep a selection in data when it can be reused. The driver prints all seven timings and checks
counts independently of elapsed time.

Short one-field samples were noisy in both directions. To investigate, we ran
`node --expose-gc tools/ownership-bench.mjs steady BASE . . BASE` with 25,000 edits per sample,
14 samples per checkout and no holds. The core kernel median went from 3.42 to 3.44 µs and its
host from 4.43 to 4.41. The reference went from 5.42 to 5.49 and its host from 6.97 to 7.17.
The largest shift here was 0.20 µs on the reference host. Compare operation counts separately
from these timings. One run cannot resolve small performance differences.

With the full type-test file list, `--noEmit --extendedDiagnostics` and the same compiler settings
as the check, instantiations grew from 3,129,851 to 3,142,974 on TypeScript 5.7.3, from 2,145,952
to 2,157,176 on 6.0.3 and from 2,355,523 to 2,374,589 on 7.0.2. These counts include the new cases.

## Report analysis

The [graph cases](../../checks/graph/graph-forms.test.mts) type-check the same patterns in
`acquire` and `update`, then check both graph modes. Follow a direct report to its internal event.
When its path escapes through another object, an argument, a callback or a dynamic property,
withhold the unused-event finding. Controls distinguish genuine scope copies from a resource
method, a definite local override and a rest object with the report removed.

## Minimal failures

- Publish entry, publish exit, run the queued acquire. Previously both hold forms invoked their
  adapters after exit. Each must now make zero calls and owe zero cleanups.
- Invoke an async acquire, throw from the port, resolve the adapter. Previously the host lost the
  handle. It must now release exactly once, even if the port calls back again.
- Borrow a handle, stop, try to run release, return the handle. A first version of the model
  stranded the release. The last return now dispatches it without another input.
- Close from the acquisition settlement or accounting callback. The model originally paid twice
  or issued two releases. Rechecking operation identity prevents both.
- While a receipt descriptor is read, send an event leaving the state. The original landing must
  keep its earlier place. The host reserves it before inspecting the envelope.
- Enter a nested destination directly. Parent setup changes a dependency of a descendant hold
  or load. Notify live ancestors and select the descendant once from the resulting data.
- Let two updates call listeners saved by `acquire` and change each other's input. Previously
  each listener lost the calling update's cause. Expect one circle defect, then recovery on an
  independent edit. Include a postponed listener, async updates and thenables resolved elsewhere.
- Connect separate holds through an event bus. Acquire, update, retire or replace one hold
  while the other owns the listener. Preserve the caller's cause even when the listener belongs
  to another update. Identical numeric IDs in two hosts must remain independent.
- Send a report through the next entry's listener on twelve consecutive exits. Each delivery
  carries one copy of the triggering slot. In the [failure cases](../../checks/differential/failed-retirement.test.mjs),
  abort listeners and error getters can close a circle. A later notification from a task
  scheduled in a getter must still start independently, even before acknowledgement.
