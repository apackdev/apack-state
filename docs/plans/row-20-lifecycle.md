# Row 20 lifecycle model and operation ownership

This is the first part of [row 20](held-at-the-edge-execution.md#20-reconcile-held-resources).
The [design](../held-finished.md) covers more than this implementation. Both kernels now account
for skipped or quarantined acquisitions. The host retains the result of each invocation until
the scheduler acknowledges it or the host takes responsibility. The rest of row 20 remains open,
including changing selectors, updates, feedback, replacement and the watcher trial.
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
