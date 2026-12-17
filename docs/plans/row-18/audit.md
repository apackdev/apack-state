# Row 18 audit before implementation

**Merging pull request 265 adopts decision 10 and lets row 18 start.** Each system reuses the last snapshot
of an unchanged source while the snapshot remains strongly reachable. Every successful capture counts, including
one whose result is discarded. Refusing a graph leaves the whole history unchanged.

The [history review](#history-and-replay) explains how to preserve `step.function`. The host supplies the
current version with the execution input. Keeping old versions on every configuration could retain an
[unbounded chain of changes](#how-long-the-host-holds-a-configuration) while publication waits.

**Before apack migrates**, move the five settings asks and two development asks to their own trusted
deliveries and convert `RESET_APP` to an ask. Copying the original payload breaks the eight existing
permission lookups and two surface reply tests. A queued event or an ask without a delivery can see the
outer request's scope. The [consumer inventory](identity.md) records the replacements and tests. These changes
belong to the migration. The runtime work can proceed independently once decision 10 is adopted.

| Audit at the two pinned revisions | Result |
|---|---|
| [Caller comparisons and permissions](identity.md) | 2,904 tracked source files including 341 Vue components. No shipping handler, reader or component needed a stored value to equal the original outside object for correctness. The eight permissions depend on the **incoming** object. |
| [Handlers and shared constants](handlers.md) | 660 of 1,516 synchronous callbacks in apack and 45 of 129 in exemplars refer to outside names, including pure helpers. The index names them and lists deferred work separately. Preserve shared forms and nested defaults. |
| [Assertions and instruments](assertions.md) | Of 117 executable `Object.isFrozen` references, 20 expect freezing of a caller's value. Four identity checks also change. Retarget the source-retention and late-trap probes. |
| [Cost checks](#row-10-costs) | Keep three measured claims, six timing ratios, the zero-touch check and the shared-graph model. |
| [Baseline probes](#observations-before-building) | Existing identity behaviour is a required control. Vue forms, queued input, progress and source revocation reproduce the need for capture. |

This inventory accompanies [RFC 5.8](../../rfcs/held-at-the-edge-where-next.md#58-a-kernel-holds-only-what-it-made)
and [row 18](../held-at-the-edge-execution.md#18-a-kernel-holds-only-what-it-made). The audit date is
2026-12-17. Source locations refer to [apack-state 4d5a51db][state] after pull request 284 and
[apack 1b6afd41][apack] with the installed `pkg-67142686`. This is a static census with targeted runtime
controls. It cannot establish the behaviour of third-party packs or substitute for migration tests.

[state]: https://github.com/spankyed/apack-state/tree/4d5a51db8d3d68d4794996f71dd516daedbdced3
[apack]: https://github.com/spankyed/apack/tree/1b6afd41079c0b685e53afa3e97e6a70fb277ae6

## Where the system first sees a value

Follow the entry to its first possible wait. The `take` at `host/index.ts:1629` **runs a queued step**.
Calling a new capture operation there alone would still allow the sender to edit the input first.

| Entry | Source locations | What to capture or preserve |
|---|---|---|
| State construction | `door/index.ts:2532–2612,2673–2689,2826–2832`, `contract/index.ts:700–758,810–864` | `define` reads, freezes and rechecks before a kernel exists. Detach `data` through nested `states` and `starts`. Keep the checks for declaration tables, `postpones`, `from` and `every`. Retain functions as executable entries. |
| Defaults used on entry | `core/definition.ts:305–306,422`, `core/index.ts:1028,1084`, `reference/index.ts:431,1340,1390` | Preserve immutable defaults and links between versions of the same constant. Keep a way to recognise the source without retaining or inspecting it at start. Include a default also handed to another system. |
| Binding and router | `package/vue-router.ts:854`, `package/vue.ts:690–703`, `package/vue-mirrors.ts:74–76,99–170` | The router observes delivery around `bound.send`. The binding walks the event before forwarding. Move mirror resolution into capture for a real runtime. Leave comparison of projected slices shallow. |
| Forwarding and public send | `runtime/index.ts:413–424,588–633,934–964,998–1006` | Resolve the run and validate target ownership and address. Preserve decorators and plain stand-ins. Avoid reading event type by a getter on the unnamed-address diagnostic path too. |
| Starting and asking | `runtime/index.ts:713–728,826–850,895–906` | Reserve names and pending starts. Preserve `given`, ask arguments, origin, nested delivery context and progress callbacks in their respective roles. |
| Port and peers | `runtime/index.ts:668–704,916–931,971–990` | Inbound `tell` and `ask` enter the same host. Outbound peer callbacks and view providers can call back immediately. Another receiving system owns its observations. |

## Host entries and waits

All line numbers here refer to [host/index.ts][host]. The input kinds are in `contract/index.ts:909ff`.
An admission, a wait before a step and a wait for publication are distinct. A wait for publication must
never keep the original payload available for a second inspection.

[host]: https://github.com/spankyed/apack-state/blob/4d5a51db8d3d68d4794996f71dd516daedbdced3/host/index.ts

| Inbound path | Lines | First handoff and things to keep separate |
|---|---|---|
| `start` | 1815–1825 | Definition and `given`, owner, address and start callback. `starting` uses the body as its key. |
| `send` | 1843–1869 | Event and origin, target run, tie, promise, receipt and published snapshot. `ties` and `awaited` also use the body. |
| `ask` and `gone` | 1870–1911 | Arguments and origin. Reserve `from` in `open`, associate delivery and tie, respect closed and soft-bound outcomes and abandonment. |
| Raw `input` | 1912–1921 | Every body kind, including ask name reservation. Detach the envelope as well as the fields it carries. Preserve bad-envelope diagnostics. |
| Dispatch and landing | 567–579,611,710–725,932–936 | A job can throw, settle a promise or be scheduled by `calls`. Take data once at the first host receipt. Distinguish promise assimilation from probing data for `then`. The host cannot recover edits before a producer delivers a result. |
| Work and reports | 1163–1226,1002–1030 | Capture each live `progress` before batching. Capture the settlement before `flushed` and `abandon`, while still delivering the batch first. Work's explicit defect callback is a diagnostic. |
| Nested asks | 1187–1214,1090–1144 | Local arguments enter `send` with a unique open name and work id. Remote arguments go to `outside.ask`. Its progress and answer first reach work. Take them when they enter the receiving system or are handed back as data. |
| Holds and releases | 1230–1288,938–951 | Each live `reported` event. Outcomes keep success or normalised failure. The acquired resource belongs to the host until release. Do not copy it into data. Aborts discard outstanding batches and asks. |
| Views | 1290–1307 | Take the rows on each callback for an active follow, including a synchronous call before the stop function returns. Ignore late rows. |
| Failures | 290–565,1177–1184,1218–1225,1249–1256,1274–1277 | Keep the specialised conversion of thrown values, including code, cause and stack order. Diagnostics and raw causes sent to fault hooks are distinct from values offered to handlers. |
| Control inputs | 1309–1325,1800–1813,1826–1842,1892–1895,1935–1950 | Expiry, stop, drain, asker gone and close carry identifiers or reasons. Respect their position in the queue. No user payload to copy here. |

| Wait or call out | Lines | Test the interval |
|---|---|---|
| Promise or injected scheduler | 567–579,710–725,932–936 | The first landing wins, even with a second call, throw or close. An unstarted job and a result waiting with its producer have different owners. |
| Frame | 687–690,1002–1030,1218–1225,1281–1287 | Immediate, scheduled, synchronous or throwing frame, flush before settlement, or discard on abort. Queue snapshots or refusals by work in report order. |
| Busy turn | 623,877–909,1147–1155 | One FIFO for reentry during a step, subscriber, peer, delivery, view, timer, loss or other callback. Reserve before inspecting data. Preserve asker-gone bookkeeping. Draining can ask for sync and enqueue more turns. |
| From dequeue to step | 990–998,1629–1677 | Commit read, store transaction and nested unit, delivery wrapper and clock can all run user code. Use only captured data here. Set the step time where it is set today. |
| Priority stop | 1734–1739 | Runs rejected on admission get stops pushed in front of ordinary waiting inputs. Preserve the order of those stops and the run named by a queued click. |
| Commit and publication | 1376–1474,1674–1766 | Keep receipts, causes and held output in committed order through the watermark. An interrupted publication replays the released prefix without invoking callbacks or recapturing data. Keep `watch.stepped`, logs and diagnostics clear of mutable sources. |
| Sync, failure and loss | 727–876,1477–1624,1778–1795 | Sync timers and failure callbacks, durable or lost notifications, including inside a step. Do not start another step after known loss. Preserve the confirmed prefix and settle all outstanding receipts. |
| End, stop, drain and close | 911–929,1036–1087,1326–1368,1800–1842,1935–1965 | Keep answer, publication, stop, drain, close and rest waiters distinct. Clear any unfilled reservation on shutdown. Test reentry from a callback and an input still waiting when the host closes. |

Two details deserve their own tests. An input body is used as a map key. Replacing it with a different object
after registering it can orphan a waiter. Also, `shownAs` at 959–969 keys stable reads by data and address.
A needless copy of kept data can change what the reader sees even when every field compares equal.

## How long the host holds a configuration

Keep history versions out of configurations. The host holds the current version privately.
Only an active execution or an explicit replay checkpoint needs an earlier version. The following lifetimes
are for the existing configurations. Bare line numbers refer to [host/index.ts][host] at `4d5a51db`.

| Holder | Lines | What it retains and when it lets go |
|---|---|---|
| `config` and `shown` | 616–617, 1407, 1733, 1922–1930, 1036–1072 | One latest committed configuration and one last published configuration, initially the same. Each stays until replaced. Both can outlive close while the host is reachable. |
| Gate | 618, 1747–1753, `core/gate.ts:66–90,142–158`, `reference/gate.ts:62–68,113–130` | One configuration per held step until publication or drop. The gate clears the remainder on shutdown. There is no fixed maximum queue length. |
| Publication in `into` | 1376–1380, 1398–1473 | The previous gate and the batch of `go` results can retain the whole prefix through synchronous callbacks and replay of an interrupted release. The call releases its locals on return. |
| Step in `take` | 1629–1672, 1697–1753 | One candidate result until the store verdict and host processing finish. A successful result can pass into `config` and the gate. Failed attempts must release their history too. |
| Callbacks | 990–997, 1650–1665, `core/index.ts:1852–1888,3665`, `reference/index.ts:1981–2016,3481` | The delivery callback caches the step result. A store unit callback can reach the working and saved configurations. Normally these last one call. A callback or result kept by outside code has no lifetime bound. Clear private history references on every exit. |

The waiting queue, `leaving`, progress batches, reader cache and receipts hold jobs, waiters, updates or
values (623, 654–669, 688, 959–969, 1465–1467, 1854–1863). Keep history off those objects and off the
input and outputs exposed to observers at 1723. A single old checkpoint can retain every intervening undo
record even if all intermediate checkpoints have been dropped.

**Sync bounds cannot cap this memory.** A subscriber queued 1,000 sends in one turn with `softHeld` and
`hardHeld` both set to 1. The store confirmed each commit inside its step. Both kernels held 1,000
configurations at once, then delivered all 1,001 sends including the trigger with no defects. The host
records confirmation immediately but queues publication behind waiting inputs (1599–1620). The count checks
cover only unconfirmed steps (734–735, 1754–1760). The timeout depends on the clock and a turn (772–809).
Neither limit bounds the number of captures since the oldest live version.

## History and replay

**A mutable table alone changes a step's answer.** Suppose a configuration stores snapshot A of an object
at 0. A handler raises an event carrying that same source at 0. The next handler reports whether its argument
is A. It answers true. Another branch sees the source at 1. Restore 0 and replay the original step. Looking up
the other branch's last entry would produce a fresh copy and a false answer. Replaying with the original
version preserves true. Comparing the boolean output exposes the difference even in a test that ignores
object identity.

The logical call is `step(C, (I, H)) → (C′, outputs, H′)`. C is the application configuration, I the captured
input with its time and H the history at step entry. H is immutable from the caller's perspective. Repeating
the same call gives equivalent successors, including the same identity relationships in each execution.
This preserves `step.function` and `step.takes-only-its-input` (`tools/claims.mjs:112–129`). The existing store
snapshot and deterministic handler assumptions still apply (`docs/design.md:525–539`). A handler consulting
a mutable external store or weak membership can observe a change independently of its arguments.

| Boundary at `4d5a51db` | Where the version belongs in row 18 |
|---|---|
| `contract/index.ts:909,1121–1132,1223–1227` | Pair the input privately with the version and return the successor separately from the configuration and outputs. Callers cannot supply history through event fields. Keep the public package surface unchanged. |
| `host/index.ts:889–909,1147–1155,1648–1666` | Capture the payload when handed over. Queued observations can advance history before this body runs. Supply the current version after the store, delivery and clock callbacks, just before calling the kernel. |
| `core/index.ts:3610–3644` and `reference/index.ts:3426–3460` | Both rebuild an input from enumerable fields. Carry private history explicitly past that check. A mark on a raw body can be lost during reconstruction. Both kernels must implement the same version semantics independently. |
| `core/index.ts:1896–1905` and `reference/index.ts:2023–2032` | Each restores application state and truncates outputs on a handler failure. A successful standalone capture in that execution still counts. Stage updates for a compound result until the entire graph passes. |
| `host/index.ts:1667–1733` | Keep the successor provisional through the store verdict, including reentry after the kernel returns. On commit install it and resolve pending observations in admission order before `watch.stepped`, the start callback or the no-change return. Reentry must never overwrite a newer version. |
| `host/index.ts:1456–1467,1477–1500,1685–1707` | Throw, abort, unknown outcome and lost step follow the existing close or loss path. Discard the attempted successor. Gate replay only releases the confirmed prefix. It never executes a handler or advances capture history again. |
| `conformance/bench.ts:83–94`, `conformance/step.ts:107–160` and `checks/differential/kernel.test.mjs:1824,1873` | Thread the successor for the next direct step. Checkpoint the original full input to replay. Abandoning an exploratory branch must leave its parent unchanged. |

For a nested send during capture, read before returning but do not decide identity against the predecessor
of the still-running step. Suppose that step stores x while a trap queues `REMOVE(x)`. Resolving both
independently against an empty history can create two different objects. Resolve the nested observation
against the active step's successor. The handler must then remove the stored object. This is a requirement
for the new implementation, alongside the [identity outcomes](../held-at-the-edge-execution.md#identity-outcomes).

### Candidate measurements

An outside reviewer reported the following results for a standalone prototype of Baker's rerooting over
a `WeakMap`. They have not been independently reproduced here. They are workloads to repeat in both kernels.

| Prototype check | Reported observation |
|---|---|
| Replay the comparison above | Same answer both times |
| About 16,000 random branching captures | No disagreements with the model |
| 3.6 million captures | Memory levelled off around 12 MB |
| Time | About the same as the plain weak cache |
| One old version retained across 100,000 more captures | About 42 MB retained |

An implementation must avoid retaining dead sources through undo records. If a live source's old
snapshot was collected, undo must clear the entry. Otherwise the current branch's value could remain visible.
Measure both strong and weak snapshots. Include repeated switches between distant branches and a long chain
with just one checkpoint, then release it. Compare the same histories with a simple reference model. Retained
memory and the cost of switching roots remain open measurements.

## Kernel paths

There are 21 explicit data `freeze` calls in each `index.ts` at this revision, excluding `Object.freeze` on
containers. The walkers are in `core/value.ts:29–165` and `reference/index.ts:756–906`. Each already has an
iterative traversal and a record of verified objects. A verified source frozen on entry today cannot serve as
a mark of ownership after this change. The two kernels must agree independently.

| Field or handoff | Core lines | Reference lines |
|---|---|---|
| Declaration arguments, including child inputs | 846 | 1174 |
| Handler change | 1184 | 1471 |
| Event for direct delivery, a report, raise or tell | 1513 | 919 |
| Work input | 1707 | 1854 |
| Refusal data, kind and message | 1933–1935 | 2060–2062 |
| Forward and its target | 2021, 2029 | 2142, 2150 |
| Answer, wrapped and plain | 2053, 2062 | 2174, 2183 |
| Prepared input, wrapped and plain | 2202, 2208 | 2308, 2314 |
| Outcome | 3569 | 3385 |
| Origin, ask arguments and start data | 3696, 3697, 3699 | 3508, 3509, 3511 |
| Progress and update paths | 3703, 3709, 3721 | 3515, 3521, 3533 |
| View rows | 3727 | 3539 |

Trace **before** these calls too. The envelope, handler result, tags and `thenable` probes can already have
examined the object. Examples include `core/index.ts:1173–1184,2039–2062,2201–2208,2864,3640,3695–3727` and
`reference/index.ts:1460–1471,2160–2183,2307–2314,2861,3456,3507–3539`. Inspect the observed data once.
Guarding a late freeze alone leaves two reads. Distinguish declaration functions, promise machinery, resource
handles and the data fields of the wrappers at `contract/index.ts:212,225,303`. A handler returning a draft
can retain an owned sibling. Do not walk that sibling again.

## Row 10 costs

The three claim names are in `tools/claims.mjs:1117,1409,1415`. Figures below are **test thresholds** in
[checks/package/locality.test.mjs][cost], measured using median process CPU time, alternating the two sizes.
The usual comparison uses five rounds after warmup. Cleanup uses three fresh pairs. Keep each ratio **below
3×**. Publish actual before and after measurements in the implementation review.

[cost]: https://github.com/spankyed/apack-state/blob/4d5a51db8d3d68d4794996f71dd516daedbdced3/checks/package/locality.test.mjs

| Claim | Lines | Small and large cases |
|---|---|---|
| `package.address-matched-by-depth` | 51–82, 85–104, 106–131 | 1,500 sends beside 100 and 10,000 stopped roots, then live roots. Separately, 1,000 unnamed sends beside 100 and 10,000 stopped roots. Three ratios. |
| `package.peer-check-by-name` | 135–184, 186–295 | 200 child start and stop pairs beside 100 and 10,000 children. Then start and stop 25 peer names after 100 and 5,000 stopped declarers. Two ratios. Keep the stop held at publication case. |
| `door.draft-cost-follows-touched` | 298–364, 366–440 | 1,000 edits beside 100 and 100,000 untouched objects. One ratio. The direct edit invokes zero sibling traps and changes just one path. The model compares 200 seeded graphs. |

## Observations before building

The [review probes][review] use a real system and binding with minimal handlers. On the rebased tree,
Node 24.16.0 and Vue 3.5.13, 18 of 24 proposed acceptance cases fail, nine per kernel. The failures cover
both form sends, bound ordering, both directions of queued mutation, batching, revocation, handler results
and defaults. Six controls pass. The repository suite has different expectations today.

[review]: https://github.com/spankyed/apack-state/pull/265#pullrequestreview-6385118759

- Both kernels preserve answer and prepared aliases. A getter named `then` on a returned answer ran once
  before refusal on each kernel. Require zero such reads of caller data.
- Five returns of the default object produced zero watcher callbacks. Five fresh equal objects produced five.
  The [two outcome tables](../held-at-the-edge-execution.md#identity-outcomes) distinguish existing controls
  from future acceptance cases. Both kernels passed all 96 ADD and REMOVE combinations, with no defects, on
  Vue 3.5.0, 3.5.13 and 3.5.47. The ADD, INSPECT, REMOVE sequence needs an editable source and remains unbuilt.
- In the [weak-key control](assertions.md#shared-constants-and-repeat-handovers), each strong control retained
  100 of 100 marks. Weak references alone retained zero in that run. Both outcomes meet the proposed lifetime
  guarantee. The weak-only result may vary with collection. Neither cache has been selected.

For a cost baseline, create a list of plain `{ id }` objects once per size. Send a fresh `{ type: 'SAVE', rows }`
each time to a handler storing the same list. Use one live binding, a manual clock and the memory store.
Warm each path with five sequential sends. Alternate direct and bound batches of ten awaited sends over seven
rounds. These are local median wall milliseconds per send with the range of batch means. Each list has already
been frozen by the first send. This isolates repeated sends. Measure fresh events separately for
[issue 290](https://github.com/spankyed/apack-state/issues/290).

| Kernel | Rows | Direct, ms | Bound, ms |
|---|---:|---:|---:|
| Core | 10,000 | 0.027 (0.022–0.034) | 6.071 (5.736–6.524) |
| Reference | 10,000 | 0.030 (0.023–0.033) | 5.807 (5.739–5.931) |
| Core | 20,000 | 0.017 (0.014–0.032) | 12.024 (11.882–12.680) |
| Reference | 20,000 | 0.022 (0.019–0.030) | 12.226 (11.938–13.057) |

The direct path skips verified objects today. The binding still walks the outside graph. After the change
a mutable outside graph must be inspected on both paths. An owned graph can still be skipped. These timings
establish neither the proposed cost nor a speedup. No candidate kernel or migration has been built.
