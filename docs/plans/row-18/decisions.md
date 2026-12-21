# Snapshot ownership decisions

**Keep the caller's values editable and give the kernel its own frozen snapshots.** This is
[decision 10](../../rfcs/held-at-the-edge-where-next.md#58-a-kernel-holds-only-what-it-made).
[PR 291](https://github.com/spankyed/apack-state/pull/291) stops after reducing the cost of displaying
snapshots. We kept the identity records, the separate validation of editable results and the general
draft comparison. The [measurements](measurements.md#display-costs-and-remaining-tradeoffs) explain why.

For a large list already in state, send its stored value back or send the relevant ID. For a form the
user is still editing, send the form directly. A component can use `bound.send({ type: 'SAVE', v: form.value })`
and keep editing the same form. The receiver sees the contents at handover, even if the send waits.

| Question | Where to look |
|---|---|
| Can the runtime trust a source it has seen before? | [What must be read again](#what-must-be-read-again) |
| Why pay for short-lived identity records? | [Which snapshot to reuse](#which-snapshot-to-reuse) |
| Why does a step need history and why can work cost another step? | [Execution and publication](#execution-and-publication) |
| Why inspect a composed draft twice? | [An editable result is another boundary](#an-editable-result-is-another-boundary) |
| Why do native and decorated Vue readers differ? | [What the display can skip](#what-the-display-can-skip) |
| Which shortcuts failed, and which could still work? | [Deferred optimizations](#deferred-optimizations) |

## What must be read again

Freezing a caller's object in place made a second send cheap. It also froze live Vue form data and could
leave both the form and the saved state unreadable. A shallow copy leaves nested arrays exposed. Even
`Object.isFrozen` on an outside root says nothing about its children or what a proxy will report.

- Inspect the reachable outside graph on each handover, including the last descriptor. A list can keep
  the same reference, length and first 9,999 rows while its last field changes or becomes a getter.
  Reusing an unchanged snapshot saves allocation. The inspection still costs a walk. A subtree already
  owned by the receiving kernel passes through by identity. A different kernel validates its own copy.
- Within one handover, reuse prototype, key and descriptor observations across aliases, the control
  envelope and its payload. Walk depth first, distinguish a completed alias from an active cycle and
  preserve the first failure's path and reason. Accessors in plain data fail without running. A proxy
  can run traps during inspection. There is no second read or attempt to freeze it to expose a later lie.
- Reserve the input and any ask name before a trap can submit another input. Capture the contents or
  refusal now, even in a nested send. Only resolution against earlier observations can wait. Capturing
  again at dequeue would let the sender change the result or move a later request ahead of it.

See [host admission](../../../checks/differential/host-admission.test.mjs),
[handover](../../../checks/differential/host-ownership.test.mjs) and
[plain values](../../../checks/package/ownership.test.mjs).

## Which snapshot to reuse

Suppose `REMOVE` filters a list by `!==`. A fresh copy on every send breaks removal. Interning by
contents removes a different equal item. Keeping every past version eligible can resurrect an old item.
Start with `x = { n: 1 }`. The list retains its first snapshot. Edit `x.n` in the examples below and
send the final removal to the system that received `ADD`.

| After `ADD(x)`, before `REMOVE(x)` | Is the item removed? | Reason |
|---|---|---|
| Nothing, or edit to 2 and restore without a handover | Yes | The last observation still matches. |
| Capture `x` at 2 in `INSPECT(x)`, discard its result, then restore 1 | No | Every successful capture counts, even if the handler stores nothing. |
| Send `x` at 2 beside an invalid sibling, then restore 1 | Yes | A refused capture changes no history, even for children read before the failure. |
| Only another system observes 2, then restore 1 | Yes | The systems have independent histories. |
| Remove a separately constructed equal item instead | No | Its source is distinct. |

The [full tables](../held-at-the-edge-execution.md#identity-outcomes) cover both kernels and both send
methods. Identity is guaranteed while the previous snapshot is strongly reachable. Weak membership alone
does not extend that guarantee. Match shape, key order, enumerability, scalars by `Object.is` and resolved
children. Replace the edited path and keep unchanged children. This also avoids waking watchers and
recomputing child arguments for a repeated module constant.

### What stays alive

- [SourceIndex](../../../contract/ownership.ts) shares opaque source tokens between compatible installations.
  Each token keys a separate cell by system history. The first sighting selects a weak table for a single
  object or for a larger graph. Later lookups check both, since a standalone event can become a nested row
  or a default. The second lookup buys less churn in the table containing long-lived rows.
- Ordinary cells hold the latest snapshot strongly. Emptying a source while keeping it alive can retain its
  old tree until resubmission. Weak values everywhere released it sooner, but added work on every write
  and kept many targets alive in the same turn. An early implementation hit V8's distinct-target limit.
  Grouping weak tables or moving the index into each system showed no consistent overall benefit.
- Definitions detach data before a kernel exists. Two definitions can outlive their shared source. They
  keep its token without retaining the caller's object. Resolve related defaults against one incoming
  history. A default can seed a new history or reuse a match. It cannot overwrite a newer direct observation
  or pick a winner between conflicting delayed revisions.
- Editable copies and delayed alternatives use weak snapshot references. Otherwise a succession of edits
  could retain every earlier row. A collected edit still counts as observed. Falling back to an earlier
  identity after collection would make an old item removable again. Retain only the information needed
  to resolve related copies, including across a fork.

See the [policy controls](measurements.md#choosing-how-to-remember-identity),
[default cases](../../../checks/package/composed-defaults.test.mjs) and
[independent history model](../../../checks/differential/composed-history.test.mjs).

The stored snapshot differs from the caller's object. A permission keyed by the original message will
miss. Before apack migrates, seven asks must check their own trusted deliveries and `RESET_APP` must
become an ask. A queued plain event can see another message's delivery scope. See the
[caller inventory and migration checks](identity.md). That application migration is separate from this PR.

## Execution and publication

The host captures content at admission and supplies the current history immediately before execution.
An earlier input can still be waiting while a later handover advances history. Putting history only in the
configuration would miss that handover. Sharing one mutable table across replays would let branch B
change branch A's answer. Replay needs the original execution version and the same external observations.

[History](../../../contract/ownership.ts) uses Baker's rerooting. One version has the table. Selecting an
older checkpoint applies its undo records and reverses the path. This avoids copying the whole table per
step. Keeping an old checkpoint can retain every intervening change and switching distant branches pays
for the path traversed. The [live host](../../../host/handover.ts) keeps one head and undo for the store
attempt. Waiting inputs, published configurations and the durability gate carry no replay checkpoint.

A committed attempt keeps successful captures, even when a handler rolled back. Abort, unknown outcome
or loss discards the attempted successor. Instrumentation that tries several steps must return the chosen
result. A fork taken inside an attempt must survive its parent's abort. See
[execution](../../../checks/core/execution.test.mjs) and
[history checkpoints](../../../checks/core/history.test.mjs).

**Work can land before it is safe to run `done`.** Capture the outcome at landing. Each progress call
already captured its own value. Wait for progress outputs and resulting cancellations to leave the gate.
A synchronous subscriber, Vue watcher or progress callback can cancel the work. A batch with no outputs
needs no such wait.

Retire unfinished asks at landing, including postponed ones, and reject further use of that work's
`ask`. A separate `landed` input can cost an extra store step. Only the kernel can distinguish a
postponed ask from a committed answer waiting for durability. Waiting until `done` risks launching work
after its owner left. Stopping the answering state suppresses `done`. Giving up the reply with `gone()`
can leave `done` active. Report a cleanup failure once when it loses its consumer. An aborted signal
alone cannot decide that.

For an acquisition, only `ok: false` rules out a resource. Even if the status is unreadable, recover
a readable handle for release, including an inherited value or an explicit `undefined`. A missing or
unreadable handle in that situation requires one potential leak defect and no release call.

See [progress](../../../checks/package/progress-order.test.mjs),
[landing](../../../checks/package/work-landing.test.mjs),
[cleanup](../../../checks/package/cleanup-verdict.test.mjs) and the [runtime rules](../../design.md#the-runtime).

## An editable result is another boundary

With a literal destination, capture can skip a discarded draft field. A caller invoking a handler
directly can read, edit, forward or discard its result. The draft runs once. The caller receives finished
data, which may require inspecting a newly assigned container even if the caller later discards it.
Both kernels keep independent traversals. The [editable builder](../../../contract/change.ts) shares
field observations with them so prototypes, descriptors, aliases and refusal order agree.

| What the caller does | What must happen |
|---|---|
| Edits a changed row through an alias inside a frozen container | Both paths reach the same fresh row. An untouched state row stays frozen. No inner draft proxy escapes. |
| Raises a row at 42, then edits it to 43 and returns it | The event keeps 42. The change commits 43. A saved draft reference resolves at each emission. |
| Edits the copy but returns the original helper | Continue the selected helper's observation and finished draft. Ignore the discarded copy's edits. |
| Discards the helper, edits the source and returns the source independently | Read it again, including any newly installed getter. A cache keyed only by source or invocation would give stale data. |
| Forwards the same payload and patch through another handler | Keep their observations together. An unreadable retained field still fails at its own path. Replacing it permits repair. |
| Returns an editable copy after installing a getter, cycle or `Map` | Validate the graph actually returned. Refuse before committing the change or launching work. A repair before return can succeed. |

A [saved move](../../../checks/package/draft-saved-move.test.mjs) can outlive the handler that made it.
The table keeps its field names and original destination. Getter identity is weak so keeping just the
table cannot retain the handler scope. A raw caller can forward that move. A typed caller can also
choose a new destination. Both must validate fields added by the caller.

A [computed destination](../../../checks/package/draft-destination.test.mjs) can cancel a move or
mutate the data. Reading it early would let that mutation change the snapshot. Capture all changed
fields first, read the getter once, then select the assignments from the captured values. An invalid
field therefore fails before the getter runs, even if the move would have dropped it. Filtering the
assignments separately preserves an answer that shares the table.

Control meaning depends on position. A spread `answered` can still answer. Only `prepare` consumes
`prepared` as a control. Nested payloads remain data. A declared refusal can carry the finished state of a
draft without committing that draft. Scope access ends during inspection, including refusal recognition.
A caught name lookup failure still fails the handler. Calls into another system, callbacks and cleanup
suspend the caller's scope. Restore it on return or throw.

An unchanged validated copy can share the source's identity even when emitted before the final return.
An edited copy gets its own history. Resolve related copies together so changing field order cannot
change the match. See [field traces](../../../checks/differential/composition.test.mjs),
[independent handovers](../../../checks/package/independent-handover.test.mjs),
[emissions](../../../checks/package/draft-emissions.test.mjs) and
[forwarding](../../../checks/package/forwarded-results.test.mjs).

## What the display can skip

**Keep source identity, stable reads and delivery targets separate.** The first answers which snapshot to
reuse. The second keeps an unchanged read stable. The third tells a click which run it belongs to.

- The [host](../../../host/index.ts) stores the first address and view under a weak data key. Sharing
  the data adds a map for other addresses. A live key can retain one view per address. Comparing data alone
  would conflate states and miss changes to the destination, pending work or armed timers.
- A [native Vue reader](../../../package/vue.ts) that only reads a field needs no comparison of old and
  new data keys. The first key observation starts tracking the current order for that mirror's remaining
  life. This includes deep tracking when application fields shadow Vue flags. Always compare keys for
  projections and stand-ins, where enumeration can trigger a trap or throw. Pending and armed tables keep
  their own comparisons. [Cost tests](../../../checks/package/vue-reader-cost.test.mjs) count the operations.
- Resolve mirrors in the capture walk. A preliminary unwrap would read inputs before admission and could
  let a nested send overtake the outer one. Pin the first revision seen across all containers, even when
  the first reader mounts in a trap. Nested sends observe independently. A wrapper must match the visible
  fields and child targets. Once it diverges, later equality cannot merge its history back into the view.
- Isolate only the binding's runtime captures. Pausing tracking around the whole provider call would
  hide legitimate reads in subscribers and providers. Direct sends still track reactive inputs.
  [Reuse one idle effect](../../../package/vue-mirrors.ts) per installation only after clearing its callback
  and checking flags, dependencies and cleanup. A trap can stop an effect and clear its dependencies.
  Discard an unfamiliar layout. Test the Vue tracking link and effect internals on upgrades.
- The original local runtime send takes the displayed run and receipt directly. Decorators and compatible
  installations get a marked handle. Preserve it across queues. Reconstructing an address can lose the
  run even though synchronous capture stays isolated. A stand-in sends by address. Stage publication per
  installation and continue after a binding throws. A sync watcher spanning installations can see a
  partial update. Sharing publication globally would couple independent Vue installations.

See [first mount](../../../checks/package/vue-capture-cold.test.mjs),
[facades](../../../checks/package/vue-forwarding.test.mjs), [delivery](../../../checks/package/vue-delivery.test.mjs)
and [installed copies](../../../checks/package/vue-installations.test.mjs).

## Installed copies

Two copies using the same private protocol can exchange a definition, a finished draft and a queued
Vue handle. They share the invocation stack. Clearing its active slot suspends the scope for inspection.
A finished patch carries its own move and the source index owns editable identities. Earlier layouts tried
during development have no readers in the released protocol.

When a shared layout becomes incompatible, version its registry and exercise both load orders.
Keep the public composition path for handlers from a different protocol. Test against a packed
consumer with two copies. The loader must never let one copy use a different copy's incompatible class.
The [version isolation case](../../../checks/package/draft-versions.test.mjs) checks this explicitly.

## Deferred optimizations

The [experiments](measurements.md#display-costs-and-remaining-tradeoffs) left measurable costs. They do
not establish a lower bound. Keep the following counterexamples when evaluating a narrower change.

| Candidate | Why we stopped | Evidence needed to revisit |
|---|---|---|
| Copy dense arrays directly and reuse the observed order of small objects | A proxy array can list `tag` before `length`. Its ordinary copy lists `length` first. Reusing the two-key order broke identity on both kernels. | Restrict any shortcut to proven shapes. Preserve holes, descriptors, failed edges, back references and locked aliases. Compare the actual copy order. |
| Attach replay markers only on the first fork | A fork can follow provisional writes. Reading `replayable` on an undo array invoked an inherited getter. Setting it threw because the getter had no setter. | Anchoring at edge creation passed that probe alone. Verify fork inside an attempt, abort, actual collection of an intermediate copy, long-chain pruning and replay of both branches. |
| Compare only written fields in a draft | A delete followed by reinsertion can change order. A child can change through another alias. The isolated gain was inconsistent. | Prove which assignments preserve structure. Keep the general comparison for arrays and structural edits. Test reverted edits across all holders and measure both kernels. |
| Skip identity records for apparently disposable inputs | A successful observation can matter even when none of its fields are stored. Collection timing cannot decide a later comparison. | Any replacement must pass the identity tables, branching model and forced collection with the same semantics. |

For performance work, compare the specific change in isolated processes against both the previous
implementation and two copies of the baseline. Report elapsed and process CPU, collection and retention
separately. Use the [row 18 criteria](../held-at-the-edge-execution.md#measurements-before-selecting-a-cache)
and [locality checks](../../../checks/package/locality.test.mjs). A repeatable one-field slowdown outside
control variation, loss of locality or worse real use warrants review. Keep the measured cost visible
even when a different workload improves.
