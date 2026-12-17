# apack-state assertions and shared values

At `4d5a51db` the audit found **20 checks of freezing on caller objects** and **four identity comparisons** to change.
No exemplar needs to compare a stored value with an outside object. The cases below use the current code as the
baseline. The proposed expectations are for row 18, still to be built.

I checked the syntax trees of all 118 TypeScript and JavaScript files under `checks/`, `conformance/` and
`exemplars/`, then followed the values through the tests. I checked fixture text separately. Below,
`C/name` means `checks/name.test.mjs`, `F/name` means `conformance/name.ts` and `E/name` means `exemplars/name.ts`.
Numbers are source lines. A multiplier counts several references on one line.

## What is frozen

There are 117 executable references to `Object.isFrozen` in 21 files, 115 direct calls and two uses as a predicate.
The table accounts for all of them. The 20 in the last column expect a mutable source to become frozen.
Each must instead check that it stays writable. Where the kernel gives out a value, check that its copy is frozen
through and unaffected by a later write. For rejected changes, check that the state stays as it was.

| File | Keep the check or comparison | Change from true to false on the source |
|---|---|---|
| C/core/deep | 27, 107, 141 | 254×2 tracked object and child, 266 inner under a frozen shell |
| C/differential/host | 352, 1220 | |
| C/differential/kernel | 1549, 1571, 1832 | |
| C/door/calls | 460, 603 | |
| C/door/forms | 274, 467, 472, 479, 487, 716, 726, 1276, 1277, 2564 | |
| C/door/net | 240, 731, 748, 749 | |
| C/package/package | 1107–1109, 1111, 1114, 1116, 1162, 1164, 1168, 3524, 3540 | |
| C/real/system | 1949 | |
| C/runtime/system | 374 | |
| F/asks | 705, 713, 724 | |
| F/calls | 127, 912–914 | 69 fresh call argument (result at 135), 128 event input |
| F/data | 26×3, 40×2, 45×3, 59×2, 67×3, 139, 146, 243, 287×2 | 88×2 rejected field and list |
| F/data | 577, 585, 590, 600, 613, 625, 703, 784, 1031, 1047, 1052, 1079 | 1183×2 null-prototype input and child |
| F/data | 1187, 2191, 2213, 2978 | 1186×2 rejected move and list |
| F/edges | 287, 324 | 154 failure, 162×2 symbol value and child, 163×2 hidden value and child |
| F/forward | 147, 159, 160, 374, 388, 401, 501, 502 | 402 forwarded arguments |
| F/held | 262 | |
| F/log | 115 | 96 origin, its `at` and its path, all three tested by one callback |
| F/progress | 33 | |
| F/reconcile | | 262×2 view rows and first row |
| F/roots | 135 | |
| F/step | 24×3 | |
| E/surface-data | 76, 77 | |

The other 97 include negative checks on refused values, frozen declaration options, addresses, reader and handler
values, and direct draft tests. C/differential/kernel 1549 is a fixture copier. Its shortcut for already frozen
fixtures gives no proof of kernel ownership. At 1571, 1832 and 1847–1854 retain parity and add an independent
expectation for each side's input and handler-created objects. Two kernels can agree while both freeze the sender.
The extra textual hit in `checks/graph/graph-spread-escapes.test.mts` 1150 tests a shared handler table in generated
source. Its declaration rule stays.

## Identity

The scan found 4,024 comparisons using equality operators, `Object.is` or strict assertion calls. Of those, 3,488
have a literal, a primitive sentinel or a `typeof` operand. I checked the other 536 for the provenance of both sides.
I also checked uses of `Object.is` as a callback, collection lookups, weak references and equality helper imports.
`equal` from F/expect and Node's `deepStrictEqual` test plain values structurally. They cannot establish sharing.

| Source compared with a read-back value today | Required check after the change |
|---|---|
| C/door/forms 1407, `after.deep === deep` | Save `before` from `sys.read`. Require `after.deep === before.deep` and `before.deep !== deep`. |
| C/package/vue-delivery 559, `received[2].payload === payload` | After locking the source, direct and bound retries each refuse once. Reuse the first received copy successfully beside the live mirror. |
| C/package/vue-delivery 753, `received.untouched === untouched` | The wrapper is a copy. Its `obj` still equals the owned field by identity. |
| C/package/vue-publication 869, `received.item === item` | A distinct plain item has the same id. Preserve zero metadata reads and the identical snapshot at 870. |

At C/package/vue-delivery 512–561, test all three inspection traps on both kernels. The locked original gets a
fresh inspection on each send. An owned copy needs none. A trap reading a Vue ref must still add no dependency.
An ordinary unlocked resend must reuse the first snapshot, even when the two sends use different APIs.

| Identity that must survive | Sites |
|---|---|
| Within a single value, retained subtrees and unchanged state on refusal | F/data 59, 86, 600. C/door/forms 726, 1274–1281, 1439. E/flow-runs 130 |
| Stable reads, fresh changed snapshots, per-address wrappers | C/differential/host 661–688, 727–760. C/real/system 67–74 |
| Vue mirrors, raw state, pending and armed tables | C/package/package 260, 617–654, 742, 1107–1116, 1162–1168. C/package/vue-router 1161–1168 |
| Sending a mirror, same owned leaf or shared branch | C/package/vue-delivery 448, 560, 603, 748–752, 754. C/package/vue-publication 274–289, 331–341, 870 |
| Caller-only page projections and map keys | C/package/vue-delivery 194, 225, 334–335, 353, 385–386 |
| Direct draft sharing, before any kernel handover | C/door/forms 81, 117, 126, 141–142, 203, 274, 363, 458, 467–487, 541–559, 604–620, 706 |
| Gate inputs and configurations returned unchanged | C/differential/gate 93–97. C/differential/kernel 1863. F/gate 96, F/drain 223, F/edges 299, 658, 686, 728, 998, F/step 484 |
| Callable entries including shared forward work | F/asks 258, F/calls 21, 947, 1198, 1215, F/held 146–157, F/path 321, F/step 194–206, F/work 61. C/differential/kernel 1618, 1686, C/exemplars/forms 44 |
| Shared parts of a converted error, original diagnostic or store cause | C/exemplars/exemplars 324, C/package/package 3551, C/door/forms 2083, F/step 444, C/differential/host 2078, 4714, 4891, C/real/system 2107, 2147 |

Other comparisons concern scalar values, prototypes, declaration identities, map internals, graph
analysis, handles, subscriptions and navigation tokens or errors. None relies on passing caller data through.

The real import in `checks/real/import/feature.ts` 59–67 calls `save(doc)` before returning
`answered(doc, { data: { revision, document: doc } })`. C/real/import/import 46–49, 60–65 and 88–130 observe
the saved argument, Vue reader, reply and SQLite row. Require the reply and visible document to share one snapshot.
The argument retained by `save` stays independent. The SQLite read checks content.

Keep the separate structural rule for declaration arguments in F/edges 371–541 and F/reconcile 1500–1515.
Separate equal objects stay distinct even where they select the same work.

## Checks that would pass for the wrong reason or expect a second look

A trap that fires only on a later read or on freezing the source no longer causes a refusal. Test the first
observable descriptors and add a separate source that actually fails during capture. Keep the path, reason,
zero getter calls and settlement assertions for a real refusal. The cases below need explicit coverage.

| Site | Baseline and required expectation |
|---|---|
| C/core/deep 244–327 | Repeated external input used to be skipped. Inspect it each time, skip owned subtrees and keep the first plain view. On a later handover refuse an exposed getter in depth-first order. |
| F/data 148–182, 368–497 | Later Map, cycle, prototype, extensibility or freeze traps on definition data used to reject. Take the initial plain data. Keep handler-table and declaration-option checks separate. |
| F/data 659–677, 887–976 | A hidden Map or accessor lie used to reject at every entry. Keep the observed plain fields, with no hidden target. A later visible Date or Map still fails. |
| F/data 994–1005, 1193–1330 | Replace trap counts of 4/5/5 at definition and 3/3/3 on entry with 1/1/1 per one-key source per handover. Count the next external send again. Count no extra reads for a shared edge or returned snapshot. |
| F/data 1332–1349, 2256–2318 | A later read or reconciliation used to throw. Read `x = 7`, commit `n = 107` and replace changed load or child arguments without trap defects. |
| F/data 1639–1699, 1720–1754, 1826–1856, 2230–2254 | A valid own event type survives a throwing `get`. The fourth prototype read of given data disappears. Keep delivery, postponement, drops and budget behavior. |
| F/data 1700–1719, 1756–1824, 2144–2199, 2399–2431, 2923–2979 | Ignore fake entries, iterators and indexed gets. Read the captured array, preserve holes and never deliver fabricated updates. Still refuse invalid own data and subclasses. |
| F/data 1858–1966, 2052–2088 | Fourth and fifth descriptor reads cannot corrupt a failure or lose the successful value 42. Keep actual failures and finish work and releases. |
| F/data 2320–2397, 2563–2609, 2884–2910 | For data, only a first inspection failure counts. Revocation during enumeration still fails if a required descriptor cannot be read. Keep declaration validation separate. |
| F/edges 546–566, 811–860, 867–930 | A delayed accessor or masked type used to reject. Capture the first data field or `SEE`, never the getter. Retain actual invalid event and refusal cases. |
| F/kept 9–34 | Revocation or blocking one source descriptor used to subtract one from `size`. Both counts stay unchanged and the data remains readable. |
| C/differential/kernel 936–978, 1775–1863, 2513–2581, 4023–4056 | Keep separate proxy factories and compare the captured contents. Arm after capture and check that reading even nested defaults cannot consult the originals. |
| C/differential/kernel 2316–2405 | Four misleading proxies used to yield defects at ten entries and leave `n = 0`. Assert agreement on the observed plain copies instead, including `SIDE` after `RAISE` setting `n = 4`. Keep the ordinary refusals at 2269–2314. |
| C/differential/kernel 2583–3408 | Remove comparison defects invented by late `get` traps. Preserve genuine evaluation failures. Replace those traps with comparison counts in the test harness for loads, follows, starts, reloads and siblings. |
| C/package/package 4021–4152 | Valid own `PING` delivers despite a throwing `get`. Unknown addresses and colliding or absent peers still report, using the captured name. Expect zero calls to `get` instead of one. |
| C/package/package 942, 2088–2108 | The field and pending progress probes currently watch the originals. Observe the owned field and buffered update instead. Track release of originals independently. Keep delivery and listener controls at 2065 and 2094. |

More precisely, in C/differential/kernel the trap defect counts at 2657, 2826, 3055, 3142 and 3338 fall from one
to zero. At 2726 two defects become one when evaluation itself still throws. The zero-defect checks at 2966, 3252
and 3408 need a positive control that proves the harness would detect comparing a clean sibling or key.

Keep the 200,000-level checks in C/core/deep, the diamond in F/data 243, the no-write and replay checks in F/step
19–68 and the symbol test in F/edges 572–606. Replay the same captured input after the sender edits the original.
In C/package/vue-delivery 566–660, still reject an invalid array length or a length inconsistent with an own index.
C/package/locality 338–395 measures direct edits and sibling isolation. Preserve it and measure full system sends
separately. The work-error conversion tests exercise a separate diagnostic path. Preserve their
own checks, including C/exemplars/exemplars 439–531 and C/package/package 3794–3948. A store sync promise
in C/differential/host 4066–4100 still needs its own thenable handling. The peer and root address checks in
F/edges 986–993 and C/runtime/system 421–434 still concern routing metadata.

## Shared constants and repeat handovers

| Shared value and uses | Consequence |
|---|---|
| E/actions 56, 72, 77, 101, `CLEAR_SELECTED` | Spread into defaults, returned by BACK and by an absent action. Its fields are scalars. Keep the shared input usable. |
| `checks/graph/graphs/soundness.mts` 15–16, 20, 41, 76–84 | The helper returns `toB` and a guard returns `sharedBox.next`. State selection compares a string. Resetting the source cannot change an earlier capture. |
| C/door/circle 21, 33, 36. C/door/net 16, 86, 125, 132, 357, 363, 416, 740, 742 | Reused `ROWS` and `OK` in deliveries, settlements and work. Checks are structural. |
| F/drain 7, 32, 54, 113, 120, 242, 252. F/held 6, 151, 184, 191, 202, 205, 247, 254, 282 | Repeated `OK` hold outcomes. No caller identity test. |
| F/edges 23, 1056–1078. F/reconcile 8, 325–346, 968, 1135–1328, 1592–1623, 1687, 1740–1751 | `failed` and `DONE` reused as outcomes. The comparison at 328 checks contents. |
| C/differential/kernel 443–455, 839–923, 1142, 1161, 1266 | `LEAF` shares definition data. Input and target pools supply fixtures. `OVERRIDING` is spread at 158 and 219. Promises, callable thenables and opaque values exercise refusals. |
| F/data 21, 33, 1168–1186, 1225–1246. F/forward 402. F/handlers 199–219. F/reconcile 827–835 | Captured test-local change, answer, refusal, forwarding and invalid-result fixtures. Frozen readers and mutable sources need independent checks. |
| C/package/vue-delivery 175–194, 299–386, 1265–1293 | Projected page references never cross the boundary. A direct and bound send reuse `event` with handle checks still in force. |

F/gate 15, 67–113 and 192–567 reuse the `publish` output. It stays a gate fixture. F/exits 145–153 selects scalar
state names from `NAMES`. F/refusals 8–29 uses a symbol, preserved as a key. E/library 98–108 looks up a scalar
failure kind. The other module-level tables hold configurations, definitions, test cases, functions, expected
results and generators. No comparison of a stored object with a module constant needs replacing here.

A baseline probe on Node 24.16.0 passed on both kernels, each through direct and bound sends. Five returns of
the same object used as a definition default caused zero synchronous watcher callbacks. An ADD followed by REMOVE
using `!==` removed the same source across separate sends. A separately created equal object did not remove it.
A read-back item did. The default, event item and object in a rejected change all became frozen on the caller's
side. Preserve those watcher and removal results, reverse that last effect and exercise edited sources too.

For the cache comparison include a weak-key observer. Store a token under a read-back snapshot in a `WeakMap`,
drop state and all other strong references to the snapshot, retain the source and run collection across turns.
Resend the unchanged source and look up the token using the new read. Record the result. Weak membership
alone is outside the guarantee. Repeat with a strong reference to the last snapshot and require the token
to survive. Check a child retained without its parent too. Test that the index releases an abandoned source
and measure what stays live when a caller empties a large source list without resending it.

I checked that observation outside the kernel on Node 24.16.0. I kept 100 sources per group, marked a separate
frozen copy of each in a second `WeakMap`, then forced collection on eight successive turns with `--expose-gc`.
For each source I looked up its copy, remaking it with the same id if collected, then checked for the mark.

| Value held under each live source in a `WeakMap` | Marks found out of 100 |
|---|---:|
| Copy | 100 |
| `WeakRef` to copy, with an independent strong holder | 100 |
| `WeakRef` to copy alone | 0 |

Both cache candidates pass this control. Only the first two groups must keep all marks. Collection timing
varies for the third. Even if a later snapshot dies, a miss cannot restore a superseded identity. The
[INSPECT cases](../held-at-the-edge-execution.md#identity-outcomes) test that separately. The probe gives no
cost or retention estimate for a kernel.

[Return to the row 18 audit](audit.md)
