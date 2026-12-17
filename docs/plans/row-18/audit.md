# Row 18 audit before implementation

**Hold implementation for a compatibility decision.** Eight apack handlers use the original request as a key
for permission to act. Handing them a copy breaks legitimate requests. Keeping the same copy between sends
cannot fix a lookup made with the original. Two surface delivery tests also associate a reply with the exact
incoming event. The [consumer inventory](identity.md) gives each use, its replacement and tests to run.

I recommend keeping the ownership rule and carrying authority with a single trusted delivery in apack.
Look up the service or permission when handling that delivery, including after a wait. Check revocation,
cancellation, nested sends and forwarding. Prove that equal or reused payloads cannot inherit authority.
The [delivery control](identity.md#what-the-current-runtime-can-carry) worked for asks on both kernels.
Ordinary events have no equivalent hook. Evaluate a host-internal ask for the reset command.
Settle the adapter design and author cost before adopting decision 10. Keep changes to apack separate.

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
- Five returns of the default object produced zero watcher callbacks, five fresh equal objects produced five.
  All four combinations of direct and bound ADD and REMOVE worked with the same source or the stored item
  on both kernels. A distinct equal source left the item in the list.
- In the [weak-key control](assertions.md#shared-constants-and-repeat-handovers), collection erased all 100
  observable marks when only weak references held the snapshots. Each strong control preserved 100. This
  rules out a weak reference alone for the proposed guarantee. It does not choose a cache.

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
