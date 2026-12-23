# Held at the edge: execution plan

For whoever implements [the RFC](../rfcs/held-at-the-edge-where-next.md) (pull request 244). It says what each
pull request holds, what must stay true, where it goes wrong, and how a reviewer will know it is right. It does not
say how to write the code. Where this plan and the RFC disagree, the RFC is right and this plan has a defect:
stop and say so.

Section numbers below are the RFC's. "Appendix A.n" is a program printed in it.

## Rules for every pull request

- **Read first:** `CLAUDE.md`, the RFC sections the pull request names, and `docs/design.md` for the form touched.
- **Target `master`.** Never touch `legacy`. Start after pull request 244 is merged.
- **All ten decisions are taken.** Pull request 265 adopted decision 10.
  The [permission checks](row-18/identity.md#migration-checks) gate apack's migration.
- **One pull request does one row of the table below.** If the work needs something a later row owns, stop and
  report. Do not widen the scope and do not add a form, an option or an export the row does not name.
- **What RFC section 10 lists as not built is not proposed again by argument.** Each row says what would change it:
  bring that, measured. And what an existing form means is not changed until its real uses are counted, in the
  exemplars and in apack, with the count in the pull request. A reviewer from outside is given section 10 first.
- **Order inside a pull request:** the claim (`tools/claims.mjs`), the failing case, the reference, then `core/`.
  The reference stays readable: every lookup a scan, every change a copy.
- **Both kernels agree.** A change to what a step gives is made in `reference/` and `core/` in the same pull
  request, and the differential check passes.
- **A case earns its mark by a mutant.** Copy the tree outside the checkout, break what the case claims, and see
  the case fail. Say in the pull request which mutant was tried. Never mutate the checkout itself.
- **No backward compatibility.** Nothing is published. A removed form is removed everywhere in the same change:
  contract, reference, core, door, graph, models, conformance, type tests, exemplars, documents.
- **No real use gets worse.** No change makes a real use harder to read: that is an unconditional stop, with no
  exception. A use may get longer only when the added lines state a transaction or lifetime boundary that was
  implicit before, and the added lines preserve required behaviour, reduce unnecessary coordination, and make
  remaining obligations easier to see. When a use gets longer, the pull request shows the use before and after and
  names the boundary in one line; if the boundary cannot be named, it is not the exception: stop and report it as a
  finding. This holds for every row, not only a change of spelling: where a value changes kind, as a `Date` to a
  number in row 4, show the use before and after in the pull request.
- **Passing means `npm run check` passes**, all of it, on the branch. `node tools/docs-check.mjs` run by itself
  prints nothing and checks nothing.
- **Never weaken a case, a deadline or a claim to get a pass.** A case that now seems wrong is a finding.
- **Each pull request's description lists:** what was run, what was read and not run, and what was not verified.
- **A pull request that touches `door/` or `type-tests/` records what the compiler costs**: `tsc -b --force
  --extendedDiagnostics`, the instantiations and check time for the exemplars and the type tests, before and
  after. It is recorded and not gated (RFC section 7).

## Stop and ask

Stop, and report the question with what was found, when:

- a row's "Unsure" item turns out to decide the design;
- the reference and `core/` cannot be made to agree without changing a claim;
- an exemplar cannot be written in the forms that remain;
- a case outside the row's scope starts failing.

## Sequence

| # | Pull request | Needs | Layers touched |
|---|---|---|---|
| 0 | Housekeeping | 244 merged | none |
| 0a | One feature, run whole | 0 | none: `checks/real/import/`, and `tools/` for its compile step |
| 1 | The store runs the step | 0a | `host/`, `runtime/`, `sim/`, `checks/real/`, `checks/package/`, `package/`, `tools/` |
| 2 | The simulated ports fail every way | 1 | `sim/`, `models/`, `checks/` |
| 3 | A defect is loud | 0 | `package/` |
| 4 | Values are plain | 1 | `contract/`, `reference/`, `core/`, `door/`, `host/`, `type-tests/`, `conformance/`, `exemplars/` |
| 5 | An answer is declared once | 0 | `contract/`, `reference/`, `core/`, `conformance/`, `door/`, `type-tests/`, `exemplars/` |
| 6 | `awaits` and `onExit` go | 1, 5 | every layer |
| 7 | `effect` goes into `holds`, one constructor | 5 | `door/`, `graph/`, `contract/`, `reference/`, `core/`, `conformance/`, `type-tests/`, `exemplars/`, `docs/` |
| 8 | The ledger of forms | 6, 7 | `tools/`, `exemplars/`, and every layer a removed form is in |
| 9 | The binding, a field at a time | 1 | `package/` |
| 10 | A cost follows what is touched | 4 | `runtime/`, `door/`, `checks/` |
| 11 | What is held, finished: design only | 8 | `docs/` |
| 12 | The runtime takes `calls` | 1 | `runtime/`, `package/` |
| 13 | `explore`, for one system | 2, 6, 12 | `tools/`, a new `explore/`, `package.json` |
| 14 | The router binding | 9, and 1 to 8 merged | `package/`, `checks/`, `type-tests/` |
| 15 | The gate is checked on a store that syncs later | 1 | `sim/`, `models/`, `checks/`, `tools/`, `package/testing.ts` |
| 16 | The host asks for the sync, and a store says what it is | 15 | `host/`, `runtime/`, `sim/`, `models/`, `checks/`, `package/`, `type-tests/` |
| 17 | A click reaches the state it was shown | 1, 9 | `contract/`, `reference/`, `core/`, `conformance/`, `host/`, `runtime/`, `package/`, `type-tests/` |
| 18 | A kernel holds only what it made | 1 to 17 merged, decision 10 adopted by merging 265 | `contract/`, `reference/`, `core/`, `door/`, `host/`, `runtime/`, `package/`, `conformance/`, `type-tests/`, `exemplars/`, `docs/` |
| 19 | Resource lifetimes, revised design | Rows 11 and 18, PRs 293 and 294 | `docs/` only |
| 20 | Reconcile held resources | 19 | `contract/`, `reference/`, `core/`, `door/`, `host/`, `sim/`, `runtime/`, `explore/`, `package/`, `graph/`, `tools/` |
| 21 | Borrow a resource in work | 20 | `contract/`, `reference/`, `core/`, `door/`, `host/`, `sim/`, `runtime/`, `package/`, `tools/` |
| 22 | Bound teardown and verify migration readiness | 21 | `contract/`, `reference/`, `core/`, `door/`, `host/`, `sim/`, `runtime/`, `package/`, `tools/` |

Implementation rows also include their cases under `checks/` and the applicable `conformance/`, `models/`,
`exemplars/`, `type-tests/`, claims and documentation changes.

0a, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16 and 17 are merged (pull requests 252, 247, 256, 249, 260,
250, 267, 268, 272, 257, 274, 275, 258, 281, 282, 259, 283 and 273, with follow-up fixes 261, 262, 263, 264, 266, 269,
270, 271, 276, 277, 278, 279 and 280). Whatever merges after 0a keeps its feature passing. 15 and 16 are taken straight
after 1. 12, 13, 15, 16 and 17 land before apack moves.

Pull request 284 integrated the later fixes. PR 291 implemented [row 18](row-18/decisions.md) after
the [audit](row-18/audit.md). PRs 293 and 294 simplified the API and shared declaration processing.
The next four PRs are [rows 19–22](#19-resource-lifetimes), in order. [Row 20](row-20-lifecycle.md),
[row 21](row-21-borrowing.md) and [row 22](row-22-teardown.md) each have a record of what they were checked by.

**Not in this plan**, each needing a plan of its own once 1 to 8 are merged: the workspace, the manual, the rest of
section 8, the paper, and apack's move. Four items precede the move.

- [apack's changes to permission checks](row-18/identity.md#migration-checks), including making `RESET_APP` an ask.
- RFC §6.4 through row 22, including the evidence on pack unload and shutdown in apack.
- apack's adapter over elmdb's version 3. It is specified after row 16, and it is apack's.
- A design for the key press that replaces `HotkeyEvent`'s `preventDefault`. It is apack's, in
  `@apackdev/sdk/fe`.

**The RFC's steps and these rows.** RFC section 13 numbers steps, and this plan numbers pull requests:

| RFC step | Rows |
|---|---|
| 1 | 1, 2 |
| 2 | 3, 4 |
| 3 | 5, 6, 7, 8 |
| 4 | 9 |
| 5 | 10 |
| 6 | 11 (initial design), 19 (revised design), 20–22 (implementation and verification) |
| 7 | 12, 13 |
| 10 | 14 |
| 11 | 15 |
| 12 | 16 |
| 14 | 17 |
| 15 | 18 |
| 8, 9, 13 | none: apack's move, the workspace and manual, the paper |
| none | 0a: one feature run whole, kept passing by every row after it |

## 0. Housekeeping

- Close pull requests 241, 242 and 243 with a link to 244. Leave 236 open and unmerged. Close 240: it describes
  236 to 239 as the stack being built, and this plan replaces it as the handoff (RFC section 11).
- Merge 245, which takes the router binding off `master`. 246 stays a draft until row 14.
- Pull requests 237, 238 and 239 are not merged as they are. Rows 5 and 7 take what is kept from them.
- This is the owner's to do, or to tell an agent to do. It is listed so that row 0a does not start before it.

## 0a. One feature, run whole

No RFC section: an outside review asked for it, and RFC section 13 names it. It gates nothing in the RFC and
replaces nothing: the workspace still gates the paper (decision 6), and apack's adapter keeps its own cases.

**Why.** No row below runs the public package, a real store and the Vue binding together as one feature. An
exemplar cannot: `exemplars/` sees only the contract, the door and the conformance cases. So a change could pass
every row and still be awkward end to end, and that would first show at apack's move. This feature is the early
reader of each change.

**Scope.** One small feature, importing a document, under `checks/real/import/`:

- `feature.ts`, the definition, written through `package/index.ts` alone, as an application would write it. It is
  compiled, so the compiler checks it against the package.
- `import.test.mjs`, which runs it on `checks/real/sqlite-store.mjs`, a real clock and real promises, and reads
  it through `package/vue.ts` as `checks/package/package.test.mjs` does.

It is written in the forms on `master` when it is written, which has rows 3 and 5: an answer is declared without
its name, and `done` may be left out. The work is a real `async` function that reads a file the test
wrote. The read is real and no clock is faked. A case may hold the work's return on a promise it settles, so
that what happens while the work runs is sequenced and not raced.

**Must stay true.** Four behaviours, each a case:

- An import of a document succeeds: its ask ends `done`, its row is in SQLite, and the answer leaves only once
  the store has said the commit is durable.
- An import whose document's revision changed while the work ran is refused: the ask ends as a refusal that
  names the revision, and no row is written.
- A completion that lands after its owner was stopped changes nothing: the system is stopped while the import's
  work runs, the ask ends as a stop ends it, and when the work then settles there is no row, no output and no
  defect. The owner is stopped and not left by an event: an answering state left with its work in flight is a
  defect that tells the asker `abandoned` (`docs/design.md`), which is another case and not this one.
- A Vue reader shows the accepted document, and is not run again by a step that changed no state it reads. Row 9
  narrows that to a field, and tightens this case when it does.

**Not in scope.** A surfaced failed commit: that is row 1's, which adds the case here. A second feature. A
router. Anything in a layer: this row changes no layer's source.

**The rule it adds to every later row.** It is on the tree, so `npm run check` fails until it compiles and
passes. A row that changes a form it uses rewrites it in the same pull request and shows `feature.ts` before and
after in the description, under "no real use gets worse" above: if it breaks that rule, stop and report.

**Verify.** The four cases pass on both kernels. Mutants tried: write the row before the revision is compared;
let a late completion through; answer before the store says durable. Each fails a case.

**Decided.** `feature.ts` has a `tsconfig.json` of its own beside it and is compiled by a step the `types` step of
`npm run check` runs. It is not a reference of the root `tsconfig.json`: `tools/layers.mjs` holds those to the
layers' names, and `checks/` holds no layer. Do not move the feature into a layer, and do not leave it unchecked
by the compiler.

## 1. The store runs the step

RFC 5.1. Appendix A.1, A.2 (the commit rows), A.10.

**Scope.** The store's port gains one member that runs a whole step and says how it ended: `committed` with its
number, `aborted`, or `unknown`. Reading the last commit's number becomes a member that only reads. The host calls
the new member once for each step and acts on what it gives. `Options.transact` keeps its name and now wraps the
whole step, with each handler's unit nested inside. `checks/real/sqlite-store.mjs` and `sim/` implement the new
port. `package/vue.ts` is not touched here.

**Not in scope.** Replay or retry after `aborted`. Any change to `kernel.step`, the gate, or the contract. Faults
chosen by a schedule (row 2): here the simulated store is told by the case how one step ends.

**Must stay true.**

- A throw from any member of the store is `unknown`. The host trusts no member not to throw.
- A handler that throws has its nested call rolled back and is refused as today. Where the rolling back itself
  throws, the handler's rows may still be there: the outer call is not committed and the step ends `unknown`. It
  is never treated as a handler cleanly refused. A case holds it, with a `transact` whose nested call fails to
  undo.
- `aborted` and `unknown` both close the system: every open ask ends `unconfirmed`, exactly one defect names the
  step and the store's reason, `onClose` is told a reason that begins `aborted: ` or `unknown: `, and no input is
  taken afterwards. They stay two kinds in
  the type.
- An awaited `send` rejects with an error whose `kind` is `'aborted'` or `'unknown'` and whose `cause` is the
  store's reason. It is one exported class, so a caller can test for it. Row 16 adds a third kind, `'lost'`.
- A `start` whose commit fails still returns its handle and does not throw. The host's `taken` is told `false`,
  the system is closed as above, and the handle reads as any handle of a closed system does.
- After a step that did not commit, the configuration in memory is the one from before the step, and none of the
  step's outputs (answers, publications, launched work, timers) has left.
- A step begun by nothing that awaits it (work settling, a timer, a view, a peer) fails the same way. Nothing
  reaches the process as an unhandled rejection.
- Under `transact`, one outer call holds the step, and each handler runs in a call nested inside it. A handler
  that throws takes back its own rows and not the rows of the handlers before it in the same step. So a
  `transact` given to the package has to nest, and its documentation says so.
- A step that writes no rows still behaves as before: commit numbers are monotonic and the durability gate sees
  the same sequence it sees today for a store that commits. Under `transact` that means the gate is still off,
  as it is today: row 16 turns it on, and this row does not claim it.
- An adapter over a real engine makes a whole step one transaction. Today `kept()` calls `transact` once for each
  handler and counts each as a commit, so a crash between two handlers leaves half a step on disk.

**Pitfalls.**

- The function in `host/index.ts` that takes turns has a `finally` and no `catch`. Fixing only the awaited path
  leaves A.1 hanging. Write A.1 as a case first.
- Do not close the system by throwing out of the turn. Close it the way `close` does in `host/index.ts`: the
  gate's `stop` input, then `shut('unconfirmed', ...)`. The host raises the one defect, because `stop` raises none.
- Give that `stop` the number the host was last told is durable, which it already keeps, and not a fresh
  `store.durable()`. The store has just failed, so its read may throw. A number below what has left turns the
  `stop` into a loss (`core/gate.ts`), with a second defect and asks ended `lost`.
- Do not use the gate's `lost` input for a failed commit. Its defect says "the store lost what was committed",
  which is false after `aborted` and unknown after `unknown`. `lost` is for a store that says it lost.
- The kernel calls the unit once per handler today, and a handler that throws is a refusal or a defect, not a
  failed commit. Keep those two apart: a handler's throw is still rolled back and reported as it is now.
- `kept()` in `runtime/index.ts` counts a commit per handler. After this change it counts one per step. Check
  every reader of that number.

**Verify.**

- A.1 and A.2's commit rows are cases under `checks/package/`, through `package/index.ts`, on SQLite and on the
  simulated store, for each of: awaited `send`, `ask`, a `start`, work settling, a timer, a view and a peer. Each ends
  as the table in 5.1 says.
- Row 0a's feature gains its fifth case: a commit that SQLite refuses during an import closes the system, the
  ask ends `unconfirmed`, `onClose` is told a reason that begins `aborted: `, and the Vue reader still shows the
  last accepted document. The binding has no way to say a system closed, and this row does not give it one.
- A.10 gives `begin, begin, EV, commit, begin, INNER, commit, commit`: one outer pair around the step, and a
  nested pair around each handler. Today it gives two pairs side by side.
- Pull request 243's cases 1.1 to 1.3 pass on both kernels. Read them in 243: RFC section 13 makes them part of
  this step's gate.
- A case where the second handler of a step throws: the first handler's rows are kept or not exactly as the
  kernel's result says, and the store agrees with the configuration.
- New claims in `tools/claims.mjs`, each held by a case. `npm run claims:update` run.
- Mutants tried: remove the catch on the unawaited path; treat `unknown` as `committed`; drop the outer call, so
  that each handler's `transact` stands alone. Each fails a case.

**Not verified.** elmdb's nesting and its two failures were read in `@elmdb/ears` 0.1.0 and not run. apack is not
touched here, so this does not block; do not claim it as tested.

## 2. The simulated ports fail every way

RFC 5.2.

**Scope.** `sim/`'s store can end a step each way the port allows, at each member: `aborted`, `unknown`, a throw
before the commit, a throw after it, a throw from the read, a throw from the read of what is durable, and a
watcher told twice or out of order. The same question is asked of each member of the simulated clock and of
simulated work, and each answer is a fault or a line saying why that member cannot fail. The models and schedules
that run a host under every ordering take those as choices.

**Must stay true.**

- Every fault is a choice of the schedule, drawn from the seed, so a failing run replays from its seed.
- With no fault chosen, every existing schedule gives exactly what it gives today.
- The state space stays bounded: say in the pull request how many more schedules each model now runs.

**Pitfalls.** A fault added as a random draw outside the schedule cannot be replayed. A model that got slower by
an order of magnitude is a finding to report, not something to trim quietly.

**Verify.** A model or schedule reaches row 1's failure paths with no hand-written case. Revert row 1's catch on a
copy of the tree: the simulated host finds it.

**Unsure.** Which models should take the fault. `models/` was not read for this plan.

## 3. A defect is loud

RFC 5.4. Appendix A.2 (the silent row). Small, and independent of everything else.

**Scope.** `package/`'s `system` reports a defect to the console when given no `onDefect`. The testing kit's
`fromEvents` fails a test on any defect today. It gains an option, `expects`, a function given each defect that returns
true for one the test expects. `defectGuard`, which a test uses on a system it builds itself, takes the same option:
`defectGuard({ expects })`, and its `check` throws only for a defect not expected. A sink that throws is itself
reported. `onFault` gets the same default: the package prints a fault when given no sink for one.

**Must stay true.**

- The runtime layer still requires nothing of a platform: the console is reached only in `package/`.
- A given `onDefect` is the only thing called. Nothing is printed beside it.
- `send` keeps its meaning: it settles when the step has left, and does not reject because a handler threw.

**Pitfalls.** Do not make `send` reject on a defect; that was proposed and withdrawn. Do not print in `runtime/`
or `host/`, which the layer table forbids.

**Verify.** A.2's silent row prints. A test in the kit with an unexpected defect fails, and with an expected one
passes. A sink that throws produces a report. `npm run package:smoke` passes.

**What is printed.** One `console.error` call for a defect, with what a `Defect` carries (`runtime/index.ts`), in
this order: its `message`, its `ref` where it has one, and its `error` with the stack where it has one. A fault is
one `console.warn` call: what was being called, then the error. The `Defect` type is not widened.

## 4. Values are plain

RFC 5.3, decisions 3 and 4. Appendix A.6, A.11, and A.2 (the `Map` row).

**Scope.** A value kept by the kernel is plain data: nothing, a truth, a number, text, a list, and an object of these.
A `Map`, a `Set`, a `Date`, bytes, an `Error`, a function, an instance of a class and a cycle are refused, in a
state's data, an event, an ask's args and an answer. The types refuse where a type says, and a defect that names the
path refuses where it does not. The host makes whatever work threw plain before the kernel keeps it: an `Error`
becomes `{ name, message, stack? }` with its `code` where that is text or a number and its `cause` made plain the same
way, a plain value with no cycle is kept, and anything else becomes `{ name: 'Thrown', message }`. `door/read.ts`
stops leaving a set, a map, a date, a pattern, a promise and an error alone (`Kept`), and the assertions in
`type-tests/read.ts` that `data.byName.set(...)` and `data.when.setTime(0)` compile are removed, since no such value
can be there. Removing a kind from `Kept` does not make the compiler refuse a field typed `Map`, because its methods
stay callable: see Unsure for the type-level refusal. `Inside` is not changed: a list inside an object stays typed
writable and throws when it is pushed to, because typing it read-only would refuse the value wherever its declared
type is asked for (`door/read.ts` says so, and `type-tests/read.ts` `FURTHER_IN` and `takes(owned.open, ...)` hold
it).

**Not in scope.** `ReadonlyMap`, a draft that copies a `Map`, an `opaque()` wrapper: none is built. The draft's
cost (row 10). Anything in apack: the rule is on for this package here, and for apack only later, once the three
items of RFC 5.3 are done (decision 3, taken in two stages).

**Must stay true.**

- Row 4 freezes accepted data in place. Row 18 replaces that operation with a single pass that captures a
  frozen value or its refusal. Owned data still skips the walk. The costs in `core/README.md` still hold.
- A value reached twice is allowed, as a value: the two places hold the same frozen object. Only a value that
  holds itself is refused. What an edit through one place does is row 10's.
- A refused value means the step is not kept: same outcome as a handler that throws.
- The reference and `core/` refuse the same values with the same path. A conformance case holds it for both.
- A piece of work that throws an `Error` is still an ordinary failed outcome, never a defect.

**Pitfalls.**

- Checking the prototype only at the top level. The refusal names the path to a nested value.
- An object made with `Object.create(null)`. Pull request 239 had a defect here. Decide once whether it is plain,
  say so in the contract, and hold it with a case on both kernels.
- Refusing by `instanceof`. A value from another realm (a window's `Date`) fails `instanceof`. Use a test that
  does not depend on the realm.
- Forgetting the three other places a value enters: an event, an ask's args, an answer. And a work's result.
- An exemplar or a case that uses a `Date` or a `Map` today. Convert it in the same change; do not exempt it.

**Verify.**

- A.6 and A.11 are refused with a defect naming the path. A.2's `Map` row cannot be written.
- A type test for each refused kind beside one that compiles, with the error read once by removing the mark.
- A conformance case for each refused kind and for a cycle, and one showing a shared value is kept.
- The work-error cases, each a failed outcome whose error is plain: `new Error('x')`; an error with a `code` that
  is text, kept; one with a `cause`, made plain the same way; a thrown instance of a class, which becomes
  `{ name: 'Thrown', message }`; a thrown plain object, kept as it is.
- Mutants tried: skip the refusal for nested values; treat a cycle as shared; drop the error normalisation; drop `code`.

**Unsure.**

- Exactly what "plain" is at the edges: `undefined` as a field's value, a `bigint`, a symbol key, a sparse list,
  `NaN` and `-0`. Follow what `core/value.ts` does today for each, change nothing that is not in the list of
  refused kinds above, and list in the pull request what each does.
- Whether the types can refuse a field typed `Map` or `Date` cleanly at the door. This was not tried. If the error
  it gives is poor, report it rather than adding type machinery.
- Where events and ask args are frozen today. The RFC's census read `reference/`; `core/` was not read for it.

## 5. An answer is declared once

RFC 6.3 (the `answers` row), 6.1 (the optional `done`), and what is kept of pull request 238.

**Scope.** In a two-phase answer, `done` becomes optional: without it the answer is what the work gave, and a failure
answers `failed`. That is a change to the contract's `TwoPhase`, so both kernels take it. The answer no longer writes
its ask's name twice: the key-less form replaces `answer('NAME', {...})`. Every exemplar and type test moves to it.

**Not in scope.** Pull request 238's single `work` key and its `cancel` flag. `awaits` (row 6).

**Must stay true.** The contract a two-phase answer has today is unchanged: an asker is owed, and leaving the
state while it is in flight is a defect that tells the asker `abandoned`. Inference from `prepare` to `work` to
`done` holds with no annotation in the exemplars.

**Pitfalls.** Keeping the named form "for now". It is removed in this change. A shorter form that gives a worse
compiler error is not an improvement: compare the error for a wrong `done` before and after.

**Verify.** `exemplars/saving.ts` and the others compile with no named answer left. A type test shows a wrong
ask name, a wrong `prepare` result and a wrong `done` argument each fail where expected. No exemplar got longer.

**Unsure.** Whether inference holds without the builder. The RFC says this was not tried. If it does not, keep
the builder and say in one line why.

## 6. `awaits` and `onExit` go

RFC 6.1, decision 1. The largest row. Read 6.1 whole before starting, including its census table.

**Scope.** `awaits` leaves the contract, both kernels, the door, the graph analyser, `conformance/` (`awaits.ts`) and
the type tests. `onExit` leaves the contract, and with it its cases in `conformance/` (`step.ts`, `kept.ts`,
`unbound.ts`, `exits.ts`, `handlers.ts`) and `type-tests/` (`scope.ts`, `forms.ts`). `forward` stays, kept as data:
where to, the ask's name and its args. What a piece of work was given goes into its entry in the configuration, in the
same pass that removes the entry's `awaits`.

**Also in scope.** A two-phase answer's `done` is handed what its work was given, as `scope.input`, from the entry
this row adds it to: what `prepare` gave, or the ask's args where there is no `prepare`. A type test shows it typed
as `prepare`'s result.

**Must stay true.**

- After this change the configuration holds no function made at run time. The only functions reachable from it
  are a definition's own, read by name. A check walks a configuration after a varied run and finds none.
- Every guarantee `conformance/awaits.ts` held that still means something is held by a case on the two-phase
  answer or on `forward`. List each old case and where it went, or why it no longer applies.
- `forward` behaves as it does today for an asker: same answers, same failures, same cancellation.
- The graph analyser reads declared tables. Its reader that follows a function's returns is deleted, not adapted.

**Pitfalls.**

- Leaving `Awaits` as an internal type that `forward` still builds. `forward`'s entry says it is a forward and
  carries data; it does not carry the contract's functions.
- Adding the work's input to the entry in a second pass. The reference and the models are changed once.
- Deleting cases to make the suite pass. Each removed `// holds:` mark reopens a claim; the claim is then either
  re-held or removed from `tools/claims.mjs` with the reason in the pull request.
- A sequence of two pieces of work. Declared phases are not built. If an exemplar needs one, stop and report.
  The restart of a terminal is not one: it is written as states (see Decided).

**Verify.**

- `grep -r awaits` over the source finds nothing but history in `docs/`. Row 1's case for appendix A.1 uses
  `awaits`: write it again declared, and keep what it shows.
- The walk for functions in a configuration is a case, and a mutant that stores a closure in an entry fails it.
- The differential check and every model pass. `npm run gate` shows no claim newly open without a reason.
- One apack file is written in the declared form (see Decided) and held to "no real use gets worse" above.
- The two handlers Decided names are written in the forms this row leaves, each shown beside apack's in the pull
  request. If either breaks "no real use gets worse" above, stop and report it as a finding and do not merge the
  row: `awaits` is then still on `master`, and the owner has the evidence.

**Decided.**

- **The rewritten apack file is an exemplar.** apack installs `legacy`, so the file cannot be changed in apack.
  `exemplars/library.ts` transcribes `packages/default-setup/src/features/library/be/system.ts` at apack's
  `1b6afd4107`, which has ten `async` answers and the callback helper, and names that source and commit in its
  first comment.
- **Two more handlers are transcribed, the ones the RFC's census could only count**, both at apack's
  `1b6afd4107`, each naming its source and commit in its first comment:
  - `INSTALL_PACK` of `packages/apack-host/src/features/packs/be/system.ts`, which refuses `busy` before
    any work, then takes one step if its work gave a value and another if it failed. It becomes
    `answer({ prepare, work, done })` in `exemplars/pack-install.ts`, with the refusal in `prepare`.
  - `terminal.RESTART_TERMINAL` of `packages/default-setup/src/features/code/be/features/terminal.ts`, the one
    handler that is a step, work, a step, work, a step. It becomes states, with `restarting` one of them, in
    `exemplars/terminal-restart.ts`. It is not written as a sequence, and declared phases are not built for it.
    The handler answers its asker only when the whole restart is done, and a state that answers may not be left
    with its work unsettled (`docs/design.md`). How the asker is answered across the states is what this
    transcription is to find. If it cannot be done without a use worse than apack's, that is the finding.
  Each keeps what its handler does and leaves out what is apack's alone, as `exemplars/library.ts` does.
- **`forward`'s entry is `{ to, ask, args }`**: the address forwarded to, the ask's name, and its args.

**Not read.** Whether anything in `sim/` depends on `onExit`. Search before removing it.

## 7. `effect` goes into `holds`, and one constructor

RFC 6.3, decision 5, and what is kept of pull requests 237 and 239.

**Scope.** `effect` is removed, from the door and from the analyser that reads it (`graph/tables.ts`,
`graph/analyse.ts`, and their cases under `checks/graph/`). `flow-runs.ts`, the one exemplar that uses it, becomes a
hold. A net is declared once and gives the constructor (`defineNet`), and `stateIn` is removed. `givenOf<T>()` and
`InferShape` are kept from 239 at its head `49f27af`, where `givenOf` gives the contract's own symbol. Do not bring
back its earlier draft's second marker or the pass that normalised it. The log says `entered` where the door says
`entered`: its kind is `'setup'` today in `contract/` and both kernels, and is asserted in `conformance/path.ts` and
read in `checks/graph/inspect-graph.test.mts`.

**Not in scope.** `state.of`, the aliases of 239, a second builder. A hold's `update` or `use` (rows 20–21).

**Must stay true.** A hold's `acquire` is given `report` and no `tell`. An effect that told a peer becomes a hold
that reports to an `internal` handler, which tells. Nothing an effect could do is lost, and nothing is added to
what `acquire` is given.

**Cleanup that is asynchronous is waited for.** Today it is not, in the forms the door wraps: the list of
cleanups in `door/forms.ts` calls each one and drops what it returns, so an effect's cleanup, its `onExit`, its
`defer` and a work's `defer` may each return a promise that nothing waits on, while the types take one
(`type-tests/forms.ts`, `defer(async () => {})`). A drain resolves and the system reads as idle with the cleanup
still running. A hold's own `release` is right: the host waits on what it returns (`giveBack`, `host/index.ts`).
This row makes the wrapped forms the same, since it is the row that rewrites them:

- The short hold's `release`, the one the door supplies, returns what the cleanup returned, so the host waits on
  it as on any `release`.
- A work's `defer`: the cleanups run one after another, last first, each awaited before the next, and the work's
  result is passed on once the last has settled. Where the work is dropped, the drain waits for them.
- A cleanup that rejects is treated as one that throws is today, and is never an unhandled rejection: a hold's
  cleanup is a defect; a deferred cleanup of work that ended fails the work; a deferred cleanup of work that was
  dropped is a defect.
- When a drain resolves, every cleanup that was registered has settled. This is a claim, held by cases.
- No bound is added. A cleanup that never settles holds the drain open, as a `release` that never settles does
  today. Row 22 adds a separate, reported abandonment path.

**Pitfalls.** Giving `acquire` a `tell` to make the conversion shorter. Keeping `effect` as an alias. Refusing an
asynchronous cleanup in place of waiting for it: closing a handle is asynchronous, and the host already waits.

**Verify.** `flow-runs.ts` behaves as before under its existing cases. No exemplar uses `stateIn` or `effect`.
Type tests for `defineNet` cover a wrong peer name and a wrong ask. Three cases each hold a cleanup open on a
promise the case settles: a short hold's cleanup as its state is left, a work's `defer` as the work ends, and a
work's `defer` as the work is dropped. In each, the drain's promise and `settled` stay pending, and `idle` stays
false, until the cleanup settles. Three more reject the cleanup: the first and third raise one defect, the
second fails the work, and none is an unhandled rejection. Mutant tried: drop the promise a cleanup returns.

**Decided.** Pull request 238's hold with a function entry is taken: it is the short form `effect` becomes, as the
RFC's table for 238 says. It is the same hold, not a second form: the contract's `Hold` still requires `release`, and
the door gives it one that calls what `acquire` returned. That is where `flow-runs.ts`'s cleanup runs.

## 8. The ledger of forms

RFC 6.6, decision 5.

**Scope.** A list of the door's forms, each naming the exemplar that uses it, checked as a step of
`npm run check`. A form no exemplar declares fails. Each form's row names its cell in the grid of RFC 6.6 (when
it exists, what it owes), and two forms in one cell either say how they differ or one goes. The grid is for what
a state declares outside itself. A form that is not that (`on`, `internal`, `entered`, `exit`, `postpones`,
`invariants`, `forward`) has no cell, and its row says so. Each row also says whether `graph/` has to read the
form, which is what a new form costs the frozen analyser. Exemplars are written
for `follows`, `exit` and `invariants`, each something apack does today.

**Must stay true.** The count is by declaration, read from the syntax tree, as appendix A.12 does. A search for
the word is not a count: it found `run` 12 times where 2 are declared. The check derives the list of forms from
the door's own types, so a form added to the door without a row fails.

**Pitfalls.** A hand-written list of forms that can drift from the door. An exemplar invented to satisfy the
check that apack does not do: that form is removed instead.

**Verify.** Remove an exemplar's use of a form on a copy: the check fails and names the form. Add a key to the
door's definition type on a copy: the check fails.

**Decided.**

- **`run` and a `load` with no `from` share a cell and both stay.** Their rows say how they differ, as the contract
  has it (`Run`, `Loads`): a `run` is launched once, when its state is entered, and may leave out its `done`; a load
  is launched again when what it is given changes, when a handler reloads it, and on its interval where it has one.
- **`follows`, `exit` and `invariants` get exemplars**, each transcribing a real use in apack at `1b6afd4107` and
  naming it. A form with no real use there is removed in this row, from every layer it is in, which is what the
  check is for. `invariants` has 0 uses in apack and is removed. `exit` stays: `exemplars/entity-opening.ts`
  transcribes `packages/apack-host/src/features/application/fe/entity-opening.ts:137-307` in full (including
  `UNLOADED`, `RUNTIMES_UPDATED`, `CHANGED`, `READY`, and both `DELIVER` refusals) under a compound `opening` state
  whose single `exit` replaces all 15 `ENTITY_OPEN_FINISHED` leave-reports (lines `144`, `148`, `153`, `162`, `177`,
  `183`, `189`, `196`, `204`, `217`, `224`, `247`, `255`, `277`, `301`).

## 9. The binding, a field at a time

RFC 7 (the binding row and the two bullets after the table). Appendix A.3. `package/` only.

**Scope.** `package/vue.ts` tracks the fields of a state's data separately, so a change to `data.b` does not
re-run what read only `data.a`. `Bound.send` returns the promise `System.send` gives.

**Not in scope.** The router binding. Row 0 merges pull request 245, which takes it off `master`, and row 14
builds it again. If `package/vue-router.ts` is still on the tree, row 0 is not done: stop.

**Must stay true.** `useState`'s call signature and return shape are unchanged. Tracking fields apart keeps the outer
snapshot containers (`state.value`, `data`, `pending`, `armed`, and per-key tables) as identity-stable read-only mirror
proxies while field values stay frozen kernel values: a shallow `watch(bound.state, cb)` or
`watch(() => bound.state.value.data, cb)` no longer fires on per-field steps (use a field getter or `{ deep: true }`),
`Bound.send` unwraps mirror proxies automatically, and `toRaw(bound.state.value)` always returns the frozen kernel
snapshot (and its `.data`, `.pending`, `.armed` objects) for raw `System.send` or `structuredClone` while `toRaw` on a
child container yields to an own `__v_raw` key (0 shallow whole-state watches and 0 whole-container `structuredClone` /
raw `System.send` uses across 144 `useState` sites in apack). Fields are compared by identity, which the kernel's
sharing makes exact. A field read for the first time after a publication sees the current value. Nothing is leaked when
a component is unmounted.

**Pitfalls.** Deep reactivity: only the top-level fields of `data` are tracked apart, unless measurement says
otherwise. Tracking `at`, pending work and armed timers must still work. `legacy`'s `src/mirror.ts` did this and
may be read.

**Verify.** A.3 gives no needless run, for a `watchEffect` and for a `computed`. A case where `Bound.send`'s
commit fails (row 1) reaches the caller.

## 10. A cost follows what is touched

RFC 7. Appendix A.4, A.5. After row 4, because the draft relies on values having no cycle.

**Scope.** Three costs become claims with a measurement in the check: a changed address is matched by its own
depth and not against every root ever started; `both` checks the peers a state names and not every name ever
listed; a nested edit by draft costs what it touched.

**Must stay true.**

- Each measurement grows what the update does not touch and holds the update fixed, and fails on the shape of the
  growth, not on a time. It counts operations or compares two sizes on the same run.
- **An edit through one place of a value reached twice changes that place alone** (decision 4). Today's draft changes
  both (`door/draft.ts`, "preserving shared references"). This row changes that, with the cases that assert the old
  meaning turned round and the claim reworded. They are in `checks/door/forms.test.mjs`: "what holds a value that
  changed is changed with it", the cases on shared and cyclic identity, and the fuzz against the canonical oracle over
  shared and cyclic graphs, whose cyclic half goes with decision 4. Without it, finishing from the paths written is
  wrong: `{ a: { ref: shared }, b: { ref: shared } }` with `draft.a.ref.n = 1` leaves `b.ref` as it was, which is now
  what is meant.
- The draft agrees with a plain model of what a draft means, on values drawn from a seed, including a value
  reached twice. The model is a deep copy, the edit, and a freeze, and the two agree by value. That
  what was not touched is the same object as before is a separate assertion, the claim `door.draft-edits`.
- The reference is not changed for speed.

**Pitfalls.** A check that compares against a recorded duration: it will fail on a busy machine. An index that
is not cleaned up when a root stops. Changing the draft before the model of it exists.

**Verify.** A.4 at 100 and at 10,000 stopped roots costs the same within the check's tolerance. A.5 the same at
100 and 100,000 untouched objects. A program that starts a child beside many others covers `both`, which A.4
does not reach.

**Decided.** The check bounds noise by comparing a ratio and never a time with a fixed number: at the two sizes
Verify names for A.4 and A.5, and at 100 and 10,000 other children for the program that covers `both`, the cost at
the larger is less than three times the cost at the smaller.

**Unsure.** The host's queues and the watermark's scan were not measured. Measure them and report; change them only if
the measurement says so.

## 11. What is held, finished: design only

Row 11 recorded the initial proposal for RFC §6.4 in PR 275. It sketched a watcher,
live updates, borrowing, cancellation and teardown without changing the layers or executable exemplars.
[Row 19](#19-resource-lifetimes) revises that design against the merged runtime and real callers.
[The detailed design](../held-finished.md) holds the decisions for implementation.

## 12. The runtime takes `calls`

RFC 8, item 1 (its first bullet). Small and mechanical.

**Scope.** `runtime/`'s options gain the host's optional `calls` port and pass it to `host()`. `package/index.ts`
leaves it out of its own options, as it leaves out `clock`'s requirement today.

**Must stay true.** What a program imports from `@apackdev/state` does not change: `npm run package:smoke` and
the type tests give what they gave. With no `calls` given, every existing case gives what it gives today.

**Pitfalls.** Adding `calls` to the package's public options. Giving it a default in the runtime: the host
already has one.

**Verify.** A case under `checks/runtime/` builds a system through `runtime(core)` on `sim/`'s store, clock and
calls, and a piece of work
lands only when the schedule says. A type test shows `system({ calls })` from the package does not compile.

## 13. `explore`, for one system

RFC 8, item 1. A design note first, reviewed, and then the code.

**Scope.** A new layer, `explore`, and an export, `@apackdev/state/explore`: a test names its states and its
fakes for what is outside, and is run under every ordering, or under as many as a seed draws, on the runtime over
`sim/`'s ports. A failure comes back as a value that runs again.

**Not in scope.** Two systems joined by a transport. Recording a session (section 8, item 2). Any change to
`@apackdev/state/testing`, which stays installable with nothing else.

**Order of work.**

1. The design note, under `docs/`: what a test hands `explore`, what a fake for work or an acquire may do, what
   comes back, and how a failure is run again. Stop there for review.
2. The row in `tools/layers.mjs`, then the folder and its `tsconfig.json`.
3. The export, the `files` entries for `sim` and `explore`, the peer, and the smoke test.

**Must stay true.**

- **A result says how much was run.** It carries how many orderings ran, whether that was every one, and whether
  equivalent ones were folded, as `@apackdev/orderings` gives them. A run that was not complete cannot be read,
  printed or asserted as one that was.
- **A failure replays.** The choices a failure comes back with, given back, reach the same failure.
- **The store's faults of row 2 are choices here too**, so an application is run under a commit that fails.
- **`@apackdev/orderings` is an optional peer named by a version range**, `^0.1.0`, as `vue` is. No URL in
  `peerDependencies`. `devDependencies` keeps what it has: the tarball's version satisfies the range. apack
  installs it through its root `overrides`, as it does its other sibling packages. This is not a blocker.
- **`package/` does not come to see `sim/`.** Only the new layer does.
- It says, where an author will read it, that it runs one system.

**Pitfalls.**

- A fake that uses a real timer or real I/O. Work lands when the schedule says, so a fake gives a value, a
  settled promise, or what the schedule offers. The design note says this and a case shows what happens otherwise.
- Reporting "N orderings passed" with nothing beside it.
- Letting the smoke test's install pull `@apackdev/orderings` into `@apackdev/state/testing`.
- Building the scheduled transport for two systems because it looks close. It is not designed.

**Verify.**

- An exemplar with a seeded race: `explore` finds it, and the failure replays. Remove the race: it passes and
  says it was complete.
- A scenario too wide to run whole reports that it was not complete.
- `npm run package:smoke` covers the new export, with and without the peer installed.
- The layer table and the folders agree (`npm run check`).

**Unsure.**

- That `@apackdev/orderings` drives a system built by the runtime as it drives the bare host. It was read in
  `sim/`, `models/world.ts` and the library's types, and not run. Prove it with the first case before the rest.

**Decided.** The design note states the shape of what a test hands `explore`, and is reviewed before code.
Equivalent orderings are not folded in this row: `reduced` is `false` in every result.

## 14. The router binding

RFC 7 (the second bullet after the table). Planned, and certain to be built. It waits so that it takes nothing
from rows 1 to 8.

**Scope.** `@apackdev/state/vue-router` comes back from the draft of pull request 246, rebuilt on the binding of
row 9: `useRouteSync`, its cases, its type tests, the export and the smoke test's section.

**Must stay true.**

- It no longer assumes a send is kept before it returns. It waits on the promise `Bound.send` gives, so a host
  that commits later works.
- A send whose commit fails (row 1) puts the route back to what the state says.
- How a change made by the route is told is re-proved against a binding that tracks fields. Today it is the
  snapshot's identity.
- The state's definition stays free of the router, and the package still has no `vue-router` peer.

**Pitfalls.** Merging the draft as it stands: its cases passed on a binding that no longer exists. Changing row
9's binding to suit the router.

**Verify.** The cases of pull request 246 pass, with each one that had to change listed and why. A new case for a
commit that fails, and one for a host that commits later. A case shows what `bound.state.value !== beforeValue`
sees once fields are tracked apart. Its use is shown by those cases, which mount a component under a
router. `exemplars/` sees only the contract, the door and `conformance/`, so there is no exemplar of it. No
application is needed for this row.

## 15. The gate is checked on a store that syncs later

RFC 5.5, first half. Small, and it is the part that stops this kind of gap from coming back. All of it is in this
repository. This package depends on no engine, so nothing here runs elmdb.

**Scope.**

- A claim, prefix equivalence: for every schedule of syncs and every crash point, with the store coming back to
  R, every output that left came from a commit at or below R, and the outputs are an exact prefix of what a
  store durable on return gives. Compare the two runs on the same inputs taken, in the same order, and on the
  outputs of steps that were kept. An ask refused at a bound (row 16) is not an input taken, so the reference
  run is not given it. How a run ends, by a bound, a stop or a loss, is asserted by its own cases and is no part
  of the prefix.
- `sim/`'s store gains a way to sync later: a commit is durable only once a sync has run, a schedule chooses when
  one runs, and a crash drops what was not synced. It can be set to be durable on return.
- `sim/` gains a `transact` of the same kind, for the runtime's built-in store (`kept`, `runtime/index.ts`):
  what it wrote is kept only once a sync has run. That is apack's wiring today, simulated.
- A check that runs a host on that store with a crash between a commit and its sync, and between two handlers of
  one step.
- The cases a store must pass, shipped in `package/testing.ts`. They take a store and, for the cases that need one, a
  way to crash it. Here they all run on `sim/`'s store, and the ones that need no crash run on
  `checks/real/sqlite-store.mjs` too. One case: what a store calls durable never goes back.

**Not in scope.** Turning the gate on (row 16). Any change to apack. A store over elmdb: apack runs the kit's
cases on its own adapter when it moves.

**Must stay true.**

- The crash check **fails** on a store wired as apack's is today: the runtime's built-in store over a `transact`
  that syncs later, with no watermark. It names an output that left ahead of its rows. A check that passes here
  has looked at nothing.
- That failure is kept as a case that asserts it, the firing case, and the claim is recorded open. No step of
  `npm run check` is left red.
- The store's cases use no engine of their own.
- The kit still installs with nothing else.

**Pitfalls.** Marking the failing check as expected and moving on without recording it as an open claim. Killing
a process to stand for a crash between a commit and its sync: the operating system keeps what was written, so
nothing is lost and the case passes for the wrong reason. That crash is simulated here.

**Verify.** The check fails on the built-in store over `sim/`'s `transact` that syncs later, and passes on `sim/`'s
store set to be durable on return. `npm run gate` shows the claim open, with the reason. A mutant that lets an output
go before its commit is durable fails the host's check under every schedule of syncs.

**Decided.** The crash between two handlers is simulated here too, on `sim/`'s store. No process is started or
killed by a test in this row. A real crash on a real engine is apack's, on its adapter.

## 16. The host asks for the sync, and a store says what it is

RFC 5.5, second half, and 5.6. All of it is in this repository, proved on `sim/`'s store. It needs row 15 and nothing of
elmdb.

**Words used below.** A **turn** is one run of the host's loop over the inputs waiting. A step is **held** when it
has committed and its outputs have not left. The **watermark** is the highest commit the store has said is
durable. Each bound has two **tiers**: past the soft one the system refuses new asks from outside and raises a
defect naming the bound, and past the hard one the gate closes.

**Scope.**

- A store says what it is, one of three. The port's `watermark` (`host/index.ts`) stays: `true` is a store with a
  watermark, `false` is one that is durable when it returns. The third, volatile, is the runtime's built-in
  store and nothing else, written `system({ volatile: transact })`. A `system()` given neither a `store` nor
  `volatile` keeps nothing outside memory, as today, and is volatile.
- A store with a watermark keeps telling the host as it does today, through the watcher in `host/index.ts`:
  `durable(upTo)` and `lost(durable, why)`. It gains one member, which the host calls to ask that a commit be
  made durable. The answer comes through the watcher, as `durable` or `lost`. The member returns nothing or a
  promise: a throw from it, or a promise it returns that rejects, says the ask could not be made or confirmed.
- The host calls that member when the gate holds an output.
- Two bounds, a time and a count.
- `sim/`'s store can answer that ask each way: `durable`, `lost`, a throw, a rejection, never, and late. It can also
  lose its tail at a recovery and number the next commit in a new epoch.

**Must stay true.**

- **left ≤ durable ≤ committed**, each only rising. This is a claim, with a model.
- The host asks for a sync at the end of a turn, or after a set number of steps in a long turn, whichever comes
  first. A write with no output asks for none. Quiescence asks for one. No sync is asked for by a clock: the two
  time bounds below are the only timers this row adds.
- One ask in flight. When the store tells `durable`, the watermark rises to the number it gives, and the host asks
  again if a held step with an output is past it. On `lost` the gate closes through the loss path, at the
  highest number the gate has been told. That number is kept, as the floor: it is not discarded.
- A step that read the store depends on the number it read at. No step leaves ahead of the watermark in this row.
- **A diagnostic waits too** (RFC 5.6). A `defect` and a `trace` are outputs of their step and are held with it.
  Do not let them go early: the gate's claims say nothing of a step leaves, and they are not reworded here.
- **An input from a reader that is behind** (RFC 5.6). With the sync held, a step removes an owner that a reader
  still shows. An event sent to it through `System.send` gives an `ignored` trace and no defect, and `send`
  resolves. An ask of it ends `unavailable`. An event to an address that never was is still a defect. All three
  are what the runtime and kernel do today (`runtime/index.ts`, `named` and `running`); the case holds them with
  the sync held, where a reader is behind. A handle names a place. Row 17 is where what a component sends names a run.
- **Closing does not wait on the gate** (RFC 5.6). With steps held that carry a launch, a release and an abort,
  the system is closed two ways, by `close` and by the store saying `lost`. In each, every ask ends, the work's
  signal is aborted, each hold's `release` is called once, and `settled()` resolves once those have settled. A
  `write` that never settles holds `settled()` open. On an open system it holds `stop()` open. Neither is
  bounded in row 16. Row 22 adds one deadline for teardown and distinguishes abandonment from settlement.
- **The time bound.** Soft: a sync that has not answered in a set time. Hard: a second, much longer time. A sync
  that answers after the soft time is an ordinary success.
- **The count bound.** Soft and hard: a number of held steps. Work that settles and timers that expire still
  commit steps during a stall, which is why a count is needed beside the time.
- The gate closes as a loss when the store says `lost`, as a wait's answer or as how a step ended, and on nothing
  else. An ask for a sync that throws or rejects closes it as a stop, with one defect that carries the reason: it
  says the sync could not be confirmed, not that rows went. A commit that fails closes it as a
  stop (row 1), and a bound never closes it as a loss.
- **A step can end `lost`.** The store's `step` may give back `{ kind: 'lost', durable, why }` beside row 1's
  `aborted` and `unknown`, for a store that finds, as the step begins, that what it committed is gone. The host gives
  the gate its `lost` input with that number in the same turn, in place of row 1's stop, and the step's `send` rejects
  with `kind: 'lost'`. A store cannot tell the watcher instead: the host takes one thing at a time (`turn`,
  `host/index.ts`), so what the watcher is told while a step runs is taken after the step has ended, by which time
  `unknown` has closed the system as unconfirmed. A case holds it: a loss found inside `step` ends open asks `lost`,
  raises the loss defect, and not the defect of a failed commit. The exported error class's `kind` gains
  `'lost'`, `onClose` is told a reason that begins `lost: `, and a `start` whose step ends `lost` returns its
  handle with `taken(false)`, as row 1's failed `start` does.
- Past a hard bound the host sends the gate's `stop`
  input at once (`core/gate.ts`), asking for no further sync: what the store has told durable leaves, the rest is
  dropped as `unconfirmed`, and open asks end. Nothing is said to be lost.
- A `stop` the program asks for is different: it asks for one last sync and waits for it no longer than the soft
  time. Then what is durable leaves and the rest is dropped, as now.
- A sync is asked for because an output waits on a commit that is not durable, whoever wrote it. A step that
  only reads waits on the sequence it read at, which a pack may have committed outside any step. `sim/`'s store
  gains a way for a case to commit beside the system, so that this is tested.
- How many syncs, asserted: a step that only reads, 0 where what it read is durable or a wait in flight covers
  it, and 1 where it read a commit made beside the system that is not durable; k writing steps in one turn, 1,
  for k up to the set
  number; N steps arriving during one sync, at most 2; a write with no output, 0 until an output, quiescence or
  `stop`.
- A store that loses its tail at a recovery and numbers the next commit in a new epoch writes no step on top of
  the lost one, lets nothing of the lost step leave, and leaves the system closed. This is a case in the kit,
  added here, and it asserts those three things and no more, so that a store which knows of the loss and one
  which only suspects it both pass.
- `sim/`'s store knows: the step that would be written on top ends `lost`, so the gate closes as a loss and asks
  end `lost`. A case of this row's own asserts that.
- Under any schedule of syncs, the outputs are the sequence a store durable on return gives.
- `checks/real/sqlite-store.mjs` checkpoints when the host asks, and no longer on a timer of its own. Row 0a's
  feature passes on it, so the ask is exercised on a real store before apack's adapter exists.
- No test or exemplar that uses the `transact` shortcut today gains a line by this change.

**Pitfalls.**

- Asking for a sync for every held step, which is a sync for each commit under load. One at a time, and again
  only if more is held when it ends.
- In a store, telling `durable` up to the last commit at the time a sync **ends**. It is the commit the sync was
  **asked for**, unless the engine says how far it got.
- Sending a sync past its time down the loss path. That path says rows were lost and halts, which is false on a
  busy machine or a slow disk.
- Telling `durable` with a number of a later epoch before the earlier epoch is settled. The gate compares a
  commit with the watermark as two numbers (`step.commit > durable`, `core/gate.ts`) and is not changed here, so
  the rule is held in the store. In this repository that store is `sim/`'s: where its tail went, the next
  step ends `lost` and writes nothing, and so no number of the later epoch is told.
- Leaving `transact` meaning "volatile" without the word appearing where the caller writes it.

**One case of the three together, on `sim/`'s store.** It needs a sync that answers `lost` and one that rejects, which
SQLite's store cannot give, and a hold, which row 0a's feature has none of. So it is a small program of its own under
`checks/`: a state with a hold acquired, a piece of work running, and a save. The save commits and its sync is held.
Then one of four things happens while it is held, and the work settles after it. The sync answers `durable`: the save
is published, its ask gets its answer, and the work's result is taken as any is. The sync answers `lost`: the system
closes as `lost`. The sync rejects: the system closes as a stop and the save's ask ends `unconfirmed`. The system is
closed by `close`: the same, and a sync that answers afterwards changes nothing, since a closed gate takes no more
from the store. For each of the four, the case reads all of these at once: the snapshot a reader has, the rows, what
each ask ended as, that a result landing after a close changed nothing, and that the hold was released once. No
assertion in it is new; that they hold together is what it shows.

**Verify.** Row 15's crash check passes with the gate on, for a store with a watermark and for one durable on return,
and the claim is recorded held for those two. Row 15's firing case stays: it now runs on a store that says it is
volatile, and shows the output leaving early, which is what volatile means. The prefix check passes on the simulated
store under every schedule, with every answer the ask can get. The sync counts hold. Mutants tried: raise the
watermark to the commit at resolve time; ask for a sync on a step with nothing to send; drop a bound; close the gate
as a loss on the soft time; close it as a loss when the ask rejects; treat a step that ends `lost` as `unknown`; close
it as a loss on the hard time; make `stop` wait for a sync without limit; raise the watermark across an epoch on the
number, in `sim/`'s store, which the kit's case then fails.

**Decided.**

- **The bounds' starting values**, each an option of the runtime with this default, each a claim:

  | Bound | Soft | Hard |
  |---|---|---|
  | Time since a sync was asked for | 1,000 ms | 30,000 ms |
  | Held steps | 1,024 | 16,384 |

  A long turn asks for a sync after 64 steps. Past a soft bound an ask from outside ends `unavailable`,
  naming the bound. A `send` is still taken, and counts towards the hard count. The values are the owner's to
  change once the reading on apack's store exists.
- **The option is renamed: `system({ volatile: transact })`.** Row 1 keeps `transact`, and this row renames it in
  `runtime/` and `package/`, with every test that names it. No exemplar does. `system({ transact })` no longer
  compiles. Nothing new is exported, and a store with a watermark is still given as `store`.
- **The epoch rule is the store's**, held by the kit's case. The host's port is given no epoch.

**After this row, not in it.** A reading that splits out the time an output waited for a sync it did not depend
on. Letting a step that touched no store leave early, and starting a load early, wait for that reading, each as a
claim with a model first.

## 17. A click reaches the state it was shown

RFC 5.7 and decision 9. It needs row 1, and row 9, which is where `Bound.send` is. It changes what a kernel takes, so
the order is the rule's: the claim, the failing case, `reference/`, then `core/`.

**The rule.**

- The `event` and `ask` inputs gain an optional `run`. One that names a run is taken only where the state running at
  `to` has that run. Where it has another, or nothing runs there, no handler runs. An event gives one `ignored` trace
  whose line says the run it named has ended, and an ask ends `unavailable` with that reason. The words are the same
  in both kernels, and are not the words for an address where nothing runs: so in `takeEvent` and `takeAsk` the run is
  looked at before "nothing runs there" is. The comparison is `===` against the number of the run there, with nothing
  validated first: a `run` that is no number, or none any run has, has ended.
- An input that names no run is by place, as today. The `stop` input is not changed. What a handler tells or raises,
  what a peer sends, and what work, a timer or a hold gives are not changed.
- `Kernel` gains `run(config, address)`, the run of what runs there or `undefined`. `Value` is not changed. The host
  gives it beside `read`, from the configuration a reader is shown.
- `Handle` and `System` are not changed, and `start`, `startFor`, `at` and `child` give what they give today. Nothing
  `package/index.ts` exports can name a run. `package/index.ts` gives `System` as `runtime/` types it, so the run a
  reader is shown at an address, and a send and an ask that name one, are not members of `System`: `runtime/index.ts`
  exports them as functions of a system, which `package/vue.ts` imports and `package/index.ts` does not pass on.
- The defect for an address no state was ever started at is decided as it is today, by `named`, whether or not a run
  is named.
- The binding keeps, for each address it reads, the run beside the snapshot, taken at the same moment, in the one box.
  `Bound.send` takes the address and the run from that one box, so that a component whose source moved to another
  address never sends a new address with an old run. It names the run last shown at its address, and goes on naming it
  while it is shown nothing there. It sends by place only where it was never shown a run there, which a component that
  mounts while nothing is shown is: the box of an address nobody reads is dropped, so what an earlier component was
  shown does not count. Row 9's mirror carries the run beside it.
- A `Bound.send` that reached nothing resolves as any send does. Row 14 waits on it and reads nothing from it
  resolving.
- A run is not kept across a system made again: nothing here writes one down.

**The claim.** One is added: an event or an ask that names a run is taken by that run or by none. No claim is
reworded, and `handle.is-an-address` and `package.binding-follows-its-address` stay true and held.

**Cases**, in `conformance/` for both kernels and through the package on SQLite:

- A state is stopped and started again at its address. An event and an ask that name the first run reach nothing, with
  the trace and the reason above, and the same two by place reach the second.
- A child begun again with other arguments is another run: an event naming the first reaches nothing.
- A state that moves between its own states keeps its run: an event naming it is taken after the move.
- An event naming a run is postponed, and its state is left: it is not handled by a later run. What is kept is dropped
  with its run already, so this holds without the new comparison and kills none of the mutants below. It is here so
  that it stays so.
- Through the binding, on row 0a's feature: the component is shown a run, the state is stopped and started again with
  the sync held, and the click reaches nothing. Then the component is given the new snapshot and the click is taken.
- Through the binding, for a keyed child: it is removed and that is published, it is added again and that is held, and
  the click reaches nothing. This is the case a binding that forgets the run when shown nothing fails.
- A component never shown a run at its address sends by place.
- A type test: nothing `package/index.ts` exports takes or gives a run, and `System` has the members it had.
- A source that moves from one address to another, in the binding: the next send names the new address's run.
- An event whose `run` is `NaN`, a negative number or text reaches nothing, in both kernels alike.
- A handle from `start` and one from `at` reach whoever is there, before and after a stop and a start.

**Mutants** the cases must kill: compare nothing; give a moved state a new run; let `Bound.send` send by place; let it
send by place once it is shown nothing; compare the run a reader is shown and not the one committed.

**Verify.** `npm run check` passes with the new claim held, and no case that existed before the row is changed. What
wraps a `Kernel` gains `run` with it, `checks/differential/host.test.mjs` among them.

## 18. A kernel holds only what it made

[RFC 5.8](../rfcs/held-at-the-edge-where-next.md#58-a-kernel-holds-only-what-it-made), decision 10.
PR 291 landed this row after row 17, including the Vue form fix. The paper and building RFC §6.4
were independent of this row.

The [decision record](row-18/decisions.md) explains the choices made in #291, alternatives that failed
and what a future optimization must preserve. The [measurements](row-18/measurements.md) cover the
one-field check, repeated outside sends, composition and memory retained by live sources and replay.

### Before writing code

Read the [audit at 4d5a51db and apack 1b6afd41](row-18/audit.md). The implementation pull request must link
the inventories below, give the two revisions and add every difference up to its base.

- [Assertions and instruments](row-18/assertions.md) cover frozen values, sent versus stored identity, weak
  retention tests and proxies in checks, conformance and exemplars. Show the old and new expectation for each
  change. Keep tests of the original guarantee where it still applies.
- [Inputs, waits and costs](row-18/audit.md) list where capture must happen and what row 10 measures.
- [Handlers](row-18/handlers.md) identify reads outside arguments, including definitions, shared constants and
  work. [Comparisons](row-18/identity.md) separate handlers, readers and components, including indirect keys.
  The audit gives replacements at the affected apack call sites.

**Before apack switches runtimes**, prove the seven existing asks and the new `RESET_APP` ask each use their
own trusted delivery. Deny missing or mismatched authority. Never authorise an ordinary event from the
surrounding scope. Exercise the [migration checks](row-18/identity.md#migration-checks) through the real bus.
This work belongs to apack. The permission change does not delay decision 10 or row 18.

### Order of work

1. Write the claims and failing cases first. Make the first failure at each entry observable through the public
   path as well as the kernel. Establish the current timings, memory and operation counts before changing code.
2. Separate default data from executable declarations in `contract/` and the door. Capture at `define` for
   plain, nested, started and named definitions, including data shared by more than one. A defined state stays
   immutable and recognisable by `defined`. An invalid definition throws a diagnostic `TypeError` and leaves
   its source alone. Never freeze the original by following another path through a definition table.
3. Implement the reference, then `core/` independently. Each replaces the in-place data freeze with an
   operation that returns the value to keep or a path and reason. Both traversals must be stack safe.
   The host uses its selected kernel's operation. Keep the distinction between ordinary and owned values
   private. Type-test that an unchecked value cannot enter a configuration. Check the packed declarations and
   stop if this needs a public export, option, author annotation or wider `Kernel` contract for consumers.
4. Integrate the host, including queued refusals and per-call progress. Keep a single current history version
   per system. Supply it privately with the input just before the kernel runs. Thread the successor through
   direct kernel callers too. Preserve reservations, receipts, delivery, gate behaviour and failure channels.
5. **In its own commit after the kernels**, integrate `runtime/` and `package/`. Replace the event pre-walk
   with mirror resolution during capture. Test real `Bound.send`, decorators, stand-ins and the packed consumer.
   No Vue dependency in either kernel. Measure [#290](https://github.com/spankyed/apack-state/issues/290) again.

### Claims to hold together

| Claim in `tools/claims.mjs` | Requirement for this row |
|---|---|
| New ownership claim | The kernel keeps only its own frozen values. The first observation or refusal is final. Each handoff leaves the source untouched. State the per-system identity rule and the separate rule for owned values. |
| `data.frozen` | The kernel's copy stays frozen, including when a change is discarded. The original can still be edited. |
| `data.definition-frozen` | The definition and its detached defaults stay frozen. Construction cannot freeze caller data or depend on a live caller proxy at start. |
| `step.input-frozen` | Keep the frozen view before the first handler, the rules for bad envelopes, failure outcomes and release of resources. Replace the sentence requiring a getter exposed only by freezing to be found. |
| `data.plain-values` | Preserve kinds, observed refusals, paths, aliases, type limits and error normalisation. Specify what a descriptor walk can observe. No promise to catch a lie visible only on a write or second read. |
| `data.checked-once` | Check an outside node once per handoff, including on a repeated send. Skip an owned subtree at any depth. Remove dependence on freezing or later invoking a source proxy. |
| `step.function` and `step.takes-only-its-input` | Keep the strict claims. Include the history version in the complete execution input and return its successor. A branch cannot alter any earlier input. |
| `step.keeps-what-is-live` and `step.no-runtime-functions` | Keep history out of application configurations and published values. Measure retained history separately, including undo records and checkpoints. |
| `package.binding-per-field` | Unchanged live versions cause no extra watch or child work. Retain run targeting and forwarding checks. |

Regenerate the claims document with the implementation. Keep the full identity and refusal examples in the
design guide. Show the new meaning of comparing an outside value with a stored one.

### Failing cases and controls

Run the following matrix on both kernels. Each probe records what was delivered, the defect or outcome, the
order and number of observations, which values are identical, and whether the original can still be written.

**Data and delivery**

- Cover every entry and wait in the audit. Edit and revoke immediately after handoff. A valid value made bad
  stays valid. A bad value repaired before delivery keeps the original path and reason. A trap throwing only
  once cannot make a retry succeed. Include a failure late in a graph and a queued refusal followed by a good
  input. Check direct steps, a failed ask, bad work, abandonment, store loss, mid-capture close and stop.
- Count prototype, key and descriptor requests in traversal order, including a changing trap. Use zero
  getter calls for `then`, event type, outcome, iterator, refusal and answer recognition. Check existing
  asynchronous diagnostics. Never use source values after the walk, even in logging or a later defect.
- Test symbols, non-enumerable keys, null prototypes, array holes and length, an impossible array shape, an
  own `__proto__`, a frozen outside object and nesting 20,000 deep. Keep cross-realm and non-plain refusals.
  Exercise observed invalid descriptors, cycles and throwing traps separately from freeze-only surprises.
- A trap inside an admitted event or ask sends another event. Both observations are complete before their
  respective calls return. The outer position runs first. Include the same source in both, a rejected outer
  value and nested close. Resolve versions in admission order within this pair, without rereading either
  observation or committing a partial graph.
- Work returns a shared object that a flush callback edits. Capture before flushing. For progress, reuse a
  writable object at 1, 2 and 3, edit it again afterwards and assert exactly 1, 2, 3 both within one frame
  and over separate frames. Repeat with a hold report and queued view rows.

### Identity outcomes

**ADD and REMOVE.** Start empty. Append the item in `ADD` and filter by `!==` in `REMOVE`. Each cell counts
items remaining after two separate sends. D means `system.send` and B means `Bound.send`. The first letter
is the ADD path. Test both kernels on Vue 3.5.0, 3.5.13 and 3.5.47.

| What REMOVE receives | D → D | B → B | D → B | B → D |
|---|---:|---:|---:|---:|
| Same unchanged source as ADD | 0 | 0 | 0 | 0 |
| Item read back from the system or displayed binding | 0 | 0 | 0 | 0 |
| Distinct object with equal contents | 1 | 1 | 1 | 1 |
| Separate plain clones made for ADD and REMOVE | 1 | 1 | 1 | 1 |

All 48 same-path and 48 mixed-path controls passed on the existing runtime with zero defects. Require the
same outcomes after implementation. Independent clones show why a fresh copy on every send breaks removal.

**ADD, INSPECT, REMOVE.** Send `ADD(x)` with `x.v = 0`. Keep its stored snapshot A alive. Edit `x.v` to 1,
run the middle operation, restore `x.v` to 0 and send `REMOVE(x)`. INSPECT stores nothing.

| Middle operation | Items remaining | Why |
|---|---:|---|
| `INSPECT(x)` succeeds and discards its result | 1 | The edit advanced history. Restoring 0 creates a new version. |
| Same, then the intermediate snapshot is collected | 1 | A miss cannot resurrect A. |
| Capture reads x, then refuses a later sibling in the same graph | 0 | A remains current for x. The handler never runs. |
| No handover of the edit, or only a different system sees it | 0 | This system still recognises A. |

These are acceptance criteria for row 18. The baseline froze the source, so it could not exercise the
edit sequence end to end. Cover all four paths and both kernels. For a refused graph also check a nested
child independently. For the collection case force a cache miss deterministically in the test harness.

Also check the following sharing rules.

- Use `includes` to acknowledge the first of two failures with identical text. The second remains.
- Start with a module constant, return it five times and also send it. Count zero extra watcher firings
  and zero reruns of the child's arguments. Test a shared nested constant in a fresh parent, and both a
  mutation and a revocation between definition and start. Starting again uses the detached default.
- A single source in multiple positions, in `answered(x, { data: { value: x } })` or in the corresponding
  `prepared` result is read once and stays shared. An owned object at the top and three levels down passes
  through untouched. Pass a value between kernels in both directions and require an equal, distinct copy.
- Edit one leaf and keep its sibling identical. Replace a child with a distinct equal one. Include key order,
  enumerability, a hole versus `undefined`, `NaN` and signed zero.

### Replay, ordering and lifetime

Use [the execution input in RFC 5.8](../rfcs/held-at-the-edge-where-next.md#where-the-history-travels).
Run the same tests with an independent reference model and with `core/`. Compare observable identities within
each run, configurations, outputs and the results of subsequent inputs. Separate executions need not allocate
the same JavaScript objects.

- **Replay.** From a configuration holding A, raise an event with the constant that supplied A. Report the
  identity comparison as a boolean. Run a branch observing an edit and restore the source. Replay the original
  input from its original checkpoint and require `true` both times. A fresh handover on the edited branch
  must give `false`. Interleave a second system and repeat from intermediate checkpoints in both directions.
- **Queue.** Capture two inputs while a subscriber holds the turn. Mutate their shared source between sends.
  Each receives its original contents. When the first runs, its handler captures against the latest history,
  including the second handover. Neither a stale version nor recapturing the first input can undo the second.
- **Reentry.** While a handler captures a constant to store, have a trap enqueue `REMOVE` of that same source.
  Guard the trap against recursion. The nested call finishes reading before returning. The active step goes
  first and the removal succeeds against its successor. Include a reentrant store callback, a no-op step and
  an observer that sends immediately after commit. Reject any attempt to overwrite a newer observation.
- **Rollback.** Capture an event successfully, then throw in the handler. Require the discarded event to
  advance history if its enclosing step commits. Contrast a refused capture, which advances no node. Abort a
  complete speculative step and check its parent is unchanged. For store abort, unknown outcome and loss,
  preserve shutdown and the confirmed prefix. Replaying gate publication never repeats a capture.
- **Lifetime.** Retain just a nested snapshot or an answer and require reuse under collection pressure.
  Retain only weak membership and allow either outcome. When undoing a change whose old snapshot has died,
  restore a miss. Release abandoned sources even while copies live. Check release of old copies and undo
  records once their last owners and checkpoints go away.

### Binding and callers

- Use a real Vue `ref({ name: 'b', tags: ['x'] })`. Append a tag, send its value nested in an event, store it,
  read it and edit the form again. The read stays frozen and unchanged. Also test a revoked draft, a proxy
  made inside a pure handler and a reactive object returned from a module.
- Run inside a Vue effect on the minimum, pinned and latest supported Vue. Include nested displayed mirrors,
  repeated aliases, own Vue metadata names and a proxy refusing metadata reads. Count zero added dependencies
  and verify that the effect still tracks its next read after success and failure. Keep projections shallow.
- Repeat the ordering test with bound and direct sends. Preserve displayed-run targeting through restart,
  delayed forwarding, spread and wrapped handles, wrong system and wrong address, projected readers and
  stand-ins. Document where a wrapper takes custody before the runtime ever sees an event.

**Mutants the tests must catch.** Keep an outside array or handler result, trust a frozen proxy, read a key
twice, lose a symbol or an alias, copy an owned value, capture at dequeue or frame flush, retry a refusal,
omit work or definition data, publish part of a rejected graph, share history between systems, collapse equal
objects, forget a discarded version, resurrect a superseded version, use a later history during replay,
overwrite a nested capture, let a mirror walk reorder events or read different keys in the two kernels.

### Measurements before selecting a cache

Publish paired results on the same machine and versions, with warmup, repeated alternating runs, spread and
sample counts. Use running systems on both kernels, direct and bound where applicable. Compare current master,
a fresh-copy control, a weak key with a strong last snapshot and a weak key with a weak reference to that
snapshot. A control that fails identity is for costing only. Measure wall and processor time, allocations,
peak live bytes and retained bytes after collection. Include operation counts for walks, hits and retries.

| Workload | What to separate |
|---|---|
| Change one field beside 10,000 kept items, hand back the list, append one item | Work on the changed path, a reused subtree and a new container |
| Small events, an event carrying one stored item, repeated constant result | Lookup overhead, watcher firings and child argument calls |
| The same 10,000-row source sent repeatedly, fresh rows, a single edit, a stored list sent back | Full outside inspection versus the owned fast path |
| #290's plain 20,000-row event and the same shape with mirrors | Kernel, host and binding costs, including any remaining second walk |
| Work returning 10,000 objects, batched progress, an emptied long-lived source | Peak, retained after drain and after stop, with source live, resubmitted or dropped and old copies held or dropped |

Measure whether a separate per-handoff map is needed. Distinguish ancestors, completed aliases and the last
successful version. Record every successful capture, including results that nobody keeps. Run both cache
policies against the same strong-reachability contract. Do not require a weak mark to survive collection.

Compare Baker's rerooting with an independent, simple versioned model. Treat a single mutable table as a timing
control only. Reproduce the [reported prototype workloads](row-18/audit.md#history-and-replay) in the
implementation review. Include seeded random branches, alternating distant checkpoints, the newest version
alone, and one old checkpoint held across 100,000 further captures. Measure switching cost by the number of
changes traversed. Measure retained memory with that checkpoint held and again after release. Include weak
source keys, both snapshot policies, oldest-branch undo and collection of intermediate versions. Keep the walk
stack safe over a long version chain.

Repeat the [host retention probe](row-18/audit.md#how-long-the-host-holds-a-configuration) with publication
delayed, and check that old versions are retained only for active execution or explicit replay. Recheck every
[row 10 measurement](row-18/audit.md#row-10-costs) and publish both figures even where both pass.

**Stop** on a reproducible slowdown beyond run-to-run variation for the one-field step, a lost locality
guarantee or a worse real use in this row. If event or retention costs are unacceptable, report the options before
selecting one. No partial version that freezes a handler's value in place is authorised.

**Verify** with `npm run check -- --all`, the packed import and SQLite paths, all supported type-test versions,
the real Vue matrix, differential and replay cases and CI. Require independent review of capture, identity,
host order and the binding. Leave the public package surface unchanged. No new data kinds, zero-copy API,
apack changes or unrelated draft, subscription or timer fixes belong here.

## 19. Resource lifetimes

**PR 1, design only.** [RFC §6.4](../rfcs/held-at-the-edge-where-next.md#64-what-is-held-finished)
and [the revised design](../held-finished.md) replace the proposal of row 11. The baseline is
`c36e2b1b` after PRs 291, 293 and 294, with apack callers at `1b6afd4107`. Merging this row approves
the contract for implementation. It adds no runtime feature, claim mark or completed exemplar.

- Reuse `from` and preserve entry-only selection. Finalize changed targets even on a handler budget halt.
- Bind a scoped borrow when its effective input is selected. Queue only for that target. Reject stale
  work and circular waits. No binding can keep an old configuration alive.
- Separate permission to invoke, actual settlement and scheduler acknowledgement. Keep one owner of
  cleanup when a port fails. Exit skips queued acquisitions, including short holds.
- Retry a clean failure on a later distinct target. Uncertain teardown prevents automatic replacement.
- Cancel one user's work separately from retirement of the handle. No fourth lifecycle callback.
- Budget teardown once, starting with 10 seconds total and 1 second for borrowers inside it. Distinguish
  settlement from abandonment. Verify the numbers on real pack unload before migration.

**Review.** Trace [the two real cases](../held-finished.md#two-applications-that-decide-the-design)
through both kernels, the gate, scheduler, types and graph. Check links and anchors, build the package and
run `npm run check -- --all`. Keep [the current contract](../design.md) separate until implementation.

### Rules for rows 20–22

Each row is one independently reviewed PR. Start with claims and failing cases. Write the small executable
model below before choosing internal records. Implement the reference and core independently. Record a mutant
killed by each new claim's case. Include type costs, public examples and measured hot paths. Run
`npm run check -- --all` and the packed consumer checks at every implementation head. Keep existing
release order, owner debt, step budgets, purity, history replay and durability cases green on both kernels.
Use controlled promises, the simulated scheduler and a manual clock. Only claim delays actually explored.

Register the proposed claims below with cases in each suite's exported list or type project as required
by [the ledger](../../tools/claims.mjs). Refresh the generated claims and current design as each guarantee
becomes true. Each row supplies its own correctness tests.

### Review the model first

In PR 2, have the executable model independently reviewed **before** finalizing production storage
or transitions. Model one decision per slot and separate physical ownership in the host. Include
two slots, two borrowers and three revisions with returning arguments. Distinguish a generation from
each of its operations. Keep this oracle independent of either kernel. Use the same model to judge
both as each row becomes executable.

Enumerate bounded schedules. Separate issue, input capture, invocation, mutation, actual settlement,
acknowledgement, publication and grant. Include a handler halt, failed commit, rollback, loss,
reentry, overlapping stops, restart and deadline expiry. Explore both orders of ties. Publish bounds,
counts, exclusions and minimal counterexamples. Extend with seeded schedules and replay failures.
A transition that needs another unrelated user event to make progress fails when all authorized
operations have settled and publication can proceed.

Assert one owner per obtained handle, at most one invocation and terminal accounting per operation,
no use outside the requested target and no unsafe release or replacement. After abandonment only
owed cleanup may start. Require eventual release when users leave and adapters settle. Check safety
separately when they never settle. Measure live records under churn. Rows 21 and 22 add the concrete
borrower and deadline comparisons to the model.

## 20. Reconcile held resources

**PR 2.** The implementation is split for review. PR 296 covers the model and scheduler ownership.
Its follow-up adds changing holds and the watcher. [Evidence and limits](row-20-lifecycle.md) cover both.

Implement [dependency selection](../held-finished.md#computing-one-decision-per-affected-hold)
and the [lifecycle protocol](../held-finished.md#lifecycle-protocol). Keep waiting for real settlement
until row 22 supplies the bounded path. No borrow API yet.

- Extend full holds with typed `from` and `update(held, args, scope)`. Give acquire a generation
  retirement signal. Add the update job and matching completion to the contract, host, runtime call
  scheduler, simulated ports and testing surface. Register options and scopes in the existing forms
  and graph tables. Verify dependencies and report edges, including literal keys, aliases, copied
  scopes, ambiguous calls and lookalike handles. Add no new top-level form.
- Restrict changing selectors to their named fields. Test an undeclared read through both the typed
  and raw doors. Reject asynchronous selectors even for a `void` input. Preserve full entry-only
  input and capture through the existing ownership operation.
  Test rollback, same-step withdrawal and replay. Finalize affected holds after a budget halt with
  no later user input. With budget two, select B, raise a call for B and raise again. Check the
  published revision, stale A waiters in the model, withheld publication and a later return to A.
  Leave ordinary load reconciliation alone.
- Implement [invocation and receipt rules](../held-finished.md#who-can-start-and-finish-a-call) across
  host, simulation and exploration. Test a throw before invocation, after invocation and after landing
  for each operation. Include duplicate entry, early and repeated landing, a later promise resolution
  or rejection, a thenable read once and a port that never calls back. Assert actual adapter counts.
  A port throwing after starting async acquire must never lose a late handle. Update malformed
  scheduler cases and `data.plain-values` to preserve the result the host actually observed. A valid
  release control must also return its receipt. Separate simulated port faults from adapter failures.
  Include a callable resolution cycle, close or loss before a cleanup diagnostic publishes,
  reporting during a failed acquisition and retained scheduler callbacks after cleanup.
- With B waiting for A, inject an invalid release receipt before invocation. Report one port fault.
  The host must release A once, ignore the late job and start B only after publishing confirmed
  success. Repeat with a failed fallback and with a bad first receipt after invocation. In both
  cases block B and never repeat the release. Check the deadline variant in row 22.
- Update the [queued short-hold test](../../checks/door/forms.test.mjs) and the
  [full-hold model](../../models/work.ts). Exit before entry means zero invocations and zero cleanups.
  After entry, abort and await cleanup for each success. Preserve entry order and permit a skipped
  terminal landing without a handler.
- Reconfigure in place or release before replacement. Distinguish skipped calls from started calls.
  Cover partial mutation, cleanup of a failed setup, unconfirmed release, missing handles and delayed
  reports. Preserve handle recovery in `data.plain-values` while requiring explicit success before
  granting access or replacing an instance. Cover the adapter error code `HOLD_RELEASE_UNCONFIRMED`.
  Prove restoration after a started update and fresh acquisition once retirement begins. Check
  feedback through entry-only holds, delayed release and children started after postponement.
  Exercise an independent edit too. Bound retained causes under repeated exits. Land simultaneous
  updates in both orders during stop. Confirm that invalidation cannot retry failed arguments.
  Distinguish handler rollback from store abort for capture history.
- Rewrite [open-files.ts](../../exemplars/open-files.ts) using the [watcher case](../held-finished.md#open-files).
  Compare current apack code to the exemplar. Exercise a real filesystem adapter as well as the model.
  Delay arming beyond `add()`, miss a write, then rearm after a same-path replacement. Order all
  stat sources. Force `CHECK_ALL` to apply 2 before `CHECK` returns 1 on the same inode. Observe only
  2, then silence on an unchanged check. Cover close, failure, a decreasing mtime and a bounded rescan.
  Delay the initial stat through a replacement hint, fail the initial stat, queue a read behind
  close and reject an obsolete update after it changes physical coverage.
- On one watcher generation, confirm two external inode replacements, the second during rearming.
  Expect one revision advance per confirmed change, no circle defect and no extra update from duplicate
  hints or an unchanged stat. Then have `update` report an edit to its own inputs. Test immediate
  delivery and delivery after success. Expect one defect naming the hold and fields and no recursive
  update. When the step detecting the cycle publishes, revoke any readiness already published by the
  successful update. Keep the hold unavailable until an independent change permits recovery.

| Claim | Failing cases and controls | Evidence |
|---|---|---|
| `held.follows-fields` | Entry only, repeated equal arguments, invisible child edit, rolled-back change, halted step, invalid selector then recovery, external rearm versus self and cross-hold feedback | conformance, types, differential, exemplar |
| `held.serial-updates` | Overtake before start and after mutation, A → B → A, exit during acquisition or update, late and postponed reports within and across generations | model, conformance, differential |
| `held.operation-owner` | Entry twice, port throw in each phase, skipped short hold, late success and rejection, release claimed directly, no double invocation or accounting | model, differential, simulation |
| `held.confirmed-handoff` | Withheld readiness, unknown commit, close, successful fallback after a port fault, failed or malformed release then changed arguments, late acquire, real undefined versus missing handle | model, differential, real |

**Cost gate.** Vary unrelated holds and selected input size separately. Count selector evaluations, captures,
invocations and retained targets. No scan of unrelated holds in core, no additional evaluation on an
edit to a field the hold does not read, no queue growing with the number of changes. Check the no-hold case.

## 21. Borrow a resource in work

**PR 3.** Implement [scoped borrowing](../held-finished.md#borrowing) and both cancellation scopes.
Use the grant decisions from row 20. A borrow introduces no durable input or output of its own.

- Extend `Shape.holds`, inferred shapes, typed builders, the work scope and package declarations.
  Keep full and short hold syntax for existing consumers. Verify all work positions, lexical depth and
  the absence of borrowing from step scopes. Require runtime and typed lookup to agree on shadowing.
  Test the packed consumer on the supported compiler matrix. Exercise listener registration and
  removal with native types and with ES libraries alone. Test early abort, close rejection before
  release joins, and work cancellation winning over simultaneous slot exit.
- [Bind at input selection](../held-finished.md#binding-the-request). Start on A. Issue a call, select B
  and restore A via a raise. A call with `args` sees B and cannot borrow A. A bare call for A still
  can. Repeat without restoration, with an explicit selection mismatch, in a concurrency queue and
  across a budget halt. Run equivalent raw and typed calls, including generated unboxing functions.
  Count hold selector evaluations and captures in each kernel. Binding work must add none.
- Switch from A to B after a polling load settles and before its timer fires. Name the selection in
  `from` in both cases. With equal arguments, let two polls attempt `use`. Both must reject with
  `HOLD_SUPERSEDED` without invoking the callback. With the selection id in `args`, expect a fresh
  load for B, no launch from A's old timer and a successful borrow of B once ready.
- Reject a superseded or circular wait. Call `use` from a log hook during revocation. Remove waiters
  at work landing even while progress delays settlement. Preserve `answer.done-while-active`. Check
  admission again after every wake and suspend any enclosing handler during host callbacks.
- Add a [Git owner exemplar](../held-finished.md#git-operations) with one session owning both watcher
  and repository. Carry the UI selection through both forwarding hops. Use disposable repositories.
  Check invalidation before reports, refresh on check failure or absent watcher, actual write target
  and optimistic edits across A → B → A. Cancel before dispatch and during a real one-argument
  `stageFiles`. Join watcher checks and confirm every unsubscribe before repository handoff, including
  a failure after a prior watch error removed the subscription. Exercise close-to-unblock separately
  on a controlled adapter. No handle in data, answers, rows or logs.

| Claim | Failing cases and controls | Evidence |
|---|---|---|
| `held.borrow-scope` | Parent work with a child active, hidden name, shadowing, started sibling, short hold, no borrow from a handler, valid interface handle | types, conformance, exemplar |
| `held.borrow-target` | Prepare for A and move to B, invalid B selector, queued call for A, polling with equal or changed arguments, B overtaken by C, A → B → A, release while a waiter wakes, leave from acquired before publication | model, differential, real |
| `held.borrow-lifetime` | Callback returns, throws or rejects, two borrowers with one cancellation, retirement unblocks a read, delayed progress, same-slot and cross-slot circular waits in one work item | model, differential, real |

**Cost gate.** Count store transactions with and without borrowing inside the same work. They must match.
Vary visible holds and unrelated borrowers independently. No scan or copy per launch. Require expected
constant-time ready grant and removal. Cancel through the affected work's own records only.
Run forced-GC checks after success, rejection, cancellation, drain and close.

## 22. Bound teardown and verify migration readiness

**PR 4.** Implement [the deadline and reporting rules](../held-finished.md#bounding-teardown).
Add `teardown.timeoutMs`, `teardown.borrowGraceMs` and the optional `withinMs` limit on stop and drain.
Keep the stop and drain result types. Document the exact meaning of `gaveUp`, defects and `settled()`.
Update the existing held, cleanup and drain claims with explicit cases for ordinary completion and
reported abandonment. Do not count a timed-out cleanup as successful.

- Share a monotonic deadline across resources, phases and overlapping requests. Keep store sync bounds
  independent. Include pending release, dropped write or work, short cleanup, deferred cleanup after
  advisory abort, blocked acquisition, superseded update and borrower grace. A later stop cannot extend it.
- Exercise close and loss during each phase, including a result behind a watermark. Late resolutions
  and rejections cannot double-release, swallow a failure, recreate host debt or authorize a new owner.
  Verify a late valid handle still gets exactly one release.
- Keep [work starting aborted](../../checks/runtime/work-invocation.test.mjs) before abandonment.
  Delay first invocation until the deadline and after close. Work, writes, acquisition and update must
  never start once revoked, even if the timer is late. Claim a queued release directly when safe and
  never retry an invoked release. Let a direct fallback release time out and succeed late. The
  abandoned handoff stays blocked. An overdue borrower cannot take down unrelated users of a live slot.
- Exercise a per-session `closed` or `unconfirmed` acknowledgement from the adapter. Confirm that
  no caller needs to parse diagnostics to decide on exclusive reuse. Compare structured drain results
  if the adapter cannot make this decision safe. Include respawn, mid-boot shutdown and forced exit.
- Extend the lifecycle model through deadlines. Enumerate small schedules and run seeded differential
  tests with delayed invocation, separate landing, publication, state exit, loss and late completion.
  Include ticks just before, at and after the deadline, with each legal ordering of completion and timeout.

| Claim | Failing cases and controls | Evidence |
|---|---|---|
| `held.teardown-budget` | Slow update then borrower then release, concurrent drains, repeated stop, same-address restart, reverse completion, shorter caller limit, store wait, wall-clock change | model, differential, real |
| `held.abandonment-visible` | Forced close, cleanup timeout during owner drain, late handle and rejection, two generations, no duplicate defect or release, no reuse without confirmed teardown | conformance, model, differential, real |

**Exit gate.** Repeat [the measurements](../held-finished.md#evidence-for-migration) against the pre-series
head and each preceding head. Publish distributions, counters, retained memory and compiler costs. Record
the apack unload and shutdown evidence separately. If unavailable, leave the numbers provisional and
the migration gate open. Do not change apack's dependency pin in this series. The permission changes,
elmdb adapter and key press design remain separate prerequisites.

## The adapter over elmdb: apack's, specified here

Not a row of this plan, and not built in this repository. It is written in apack's host
(`packages/apack-host/src/bus/`), as part of apack's move, and is here so that the rule and its reasons are in one
place.

**Gates.**

1. apack installs a release of elmdb's version 3. One is cut only from elmdb's main branch, once version 3 is
   merged there. The release apack installs today has `durable()` with no sequence number and no `waitDurable`.
2. A reading of what an idle step with an output waits on apack's own store, the worst cases with the median,
   with its conditions. A reading from another machine gave about three milliseconds for the full sync, which is
   the one hardwood does on macOS. Decision 8 is taken on that figure, and apack's reading confirms it or
   reopens it.

**What it does.**

- A step is one `transactWithReceipt`, with each handler nested inside. Its receipt gives the commit's `seq` and
  the `readSeq` it read at.
- The host's ask becomes `admin.waitDurable(seq)`, one in flight, and its answer is told to the host's watcher. Read
  it in the installed type definitions before writing against it. On `feat/elmdb-v3` it is `Promise<'durable' |
  'lost'>`, and it is to become `{ state: 'durable', durableSeq }` or `{ state: 'lost' }`. When it carries
  `durableSeq`, take that number: it is of the asked sequence's epoch.
- **No step is written on top of one that may be lost.** Looking only when a commit comes back is too late: the
  step has run on a configuration that holds what the lost step did. The check is one function, called at the top
  of the step's `transactWithReceipt` callback, before a handler runs. Its body is one of two, by what the
  installed elmdb offers.
- **Today, on `feat/elmdb-v3`: compare epochs.** Inside the callback `lastCommit()` gives the sequence the unit
  reads at (`last_commit`, `crates/elmdb/src/db.rs`), and opening the unit has already recovered a failed
  session. The epoch of a sequence is `Math.floor(seq / 2**32)`. Where it differs from the epoch of the adapter's
  last commit, and that commit was not told durable, throw: nothing is written, the throw makes the step end
  `unknown` (row 1), and the system closes with open asks ended `unconfirmed`. Tell no `lost` afterwards: the
  gate is closed and makes nothing of it (`afterClosing`, `core/gate.ts`). An epoch that changed means a
  recovery happened, not that the commit went, so `unknown` is the honest end. Do not call `lastCommit()` outside a
  transaction for this: there it does not recover a failed session first.
- **Once elmdb ships it: `holds`.** `transactWithReceipt(fn, { holds: seq })`, with the adapter's last commit. The
  engine checks under its writer lock, before the callback, that the history holds that commit, and throws a
  typed error where it does not. On that error the step ends `lost` (row 16), with the highest number the adapter
  has told as its floor: the gate closes as a loss and asks end `lost`. Do not tell the watcher from inside a
  step: it is taken after the step has ended.
  This refuses only a step whose base is really gone,
  so a recovery that kept the commit closes nothing, and the adapter no longer reads a sequence's layout. Read
  the error's name in the installed types. The option is refused on a nested call, so it goes on the outer one.
- **The step is not run again.** elmdb's author suggests waiting on the commit and running the step again where
  it was kept. Decision 2 builds no replay, so the system closes and a restart reads the rows. `holds` removes
  the case.
- The adapter keeps the highest number it has reported. Where it uses the read that does not sync (`admin.durable`), a
  `not_yet` for a number at or below that is not a loss. hardwood's author reports that the commit is on disk, and
  names `crates/kernel/tests/epochs.rs` in `spankyed/hardwood`. Read that test first. A `lost` is always reported,
  whatever number is kept, and a rejection of the wait is passed on as the ask's own promise rejecting: the host
  closes as a stop on it (row 16).
- It passes the kit's cases for a store. Losing writes that were not synced needs a filesystem that drops them,
  which a killed process does not give.
- Count only the syncs the host asked for: packs write to the same database outside a step.

**A limit to state, not to fix.** hardwood runs a checkpoint, which syncs, inside the write that takes its journal
past a bound, on the calling thread (`Db::committed_by_this_thread`, `crates/hardwood/src/lib.rs`). elmdb's
`transact` is synchronous and waits on its owner thread with no time limit, so the JavaScript thread stops too.
With a sync hung, such a step does not return and no timer runs, so neither time bound fires. Nothing says how
near the journal is to its bound, and work that settles still commits after asks are refused, so the package
cannot keep clear of it. State this beside the bounds as what they do not cover. Do not add a watchdog thread or a
worker to reach it. Two ways to close it later are elmdb's and hardwood's: elmdb refuses a commit once a sync is
past a time, or hardwood moves the forced checkpoint off the commit.

**A case the adapter's pull request owes.** The epoch compare rests on a unit being opened after a failed session
is recovered. hardwood's half was read: its `reader` recovers a poisoned session before it gives a snapshot
(`crates/hardwood/src/lib.rs`). That elmdb's unit opens through it before the callback is elmdb's author's
statement. Settle it with a case on the adapter: fail a sync, then assert that `lastCommit()` at the top of the
next step's callback is of a later epoch.

**Assumed of every store, and so of this one.** A step that ended `unknown` is finished: its commit will not
land later (RFC 5.6). elmdb's
`transactWithReceipt` returns or throws within the call, and nothing was read that would let a commit land after
a throw; that was not tested. The adapter's pull request says how it knows.

**Not verified for this plan.** That a wait starts a sync and folds waits made together into one: elmdb's author
reports it. Which journal bound elmdb sets, and how often a step would reach it.
