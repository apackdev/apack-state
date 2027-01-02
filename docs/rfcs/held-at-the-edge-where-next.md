# Held at the edge: where apack-state and the paper go next

The owner adopted decisions 1 to 9 on 2026-12-10.
The merge of [pull request 265](https://github.com/apackdev/apack-state/pull/265) adopted decision 10
after the [compatibility audit](../plans/row-18/audit.md).
[Section 12](#12-what-was-decided) lists the decisions and what each costs.

Everything under "Measured" was run for this document on `master` at `5e1a62d`, on Node 24.16.0.
[Appendix A](#appendix-a-the-programs) holds each program. What was read and not run, and what could not be
verified, is in [section 14](#14-what-was-run-what-was-read-and-what-was-not-verified).

## In one page

**Status, 2026-12-10.** The four RFCs of pull requests 241 to 244 converged on this one. What each gave is cited
where it is used, and [section 12](#12-what-was-decided) has what was decided.

**Where this came from.** XState gave every concern an actor of its own, so every concern published by itself and
apack wrote the protocols that put them back together. `legacy` gave several owners one step and declared what
should exist, and kept handlers that awaited. The rewrite made the step a function.

**What we have.** One decision carries everything that is good here: **a step is a function over plain data, and a
second program, written to be read, says what that function must give.** The gate, drain, the models, a host run
under every ordering, and a cost for each input all follow from it. Nothing else in this project is as valuable, and
nothing in this document changes it.

**What is wrong.** One thing, seen nine times: **the discipline stops at the kernel.** Between the kernel and the
program that imports the package there is a host, a runtime, a draft, a binding and an authoring surface, and none of
them is held the way the kernel is.

| Measured at the package's edge | Result |
|---|---|
| The store's commit throws on a step nobody awaits | The ask is never answered. The process gets an unhandled rejection. No defect, and the system stays open |
| The store's commit throws on an awaited `send` | The caller gets the store's own error. No defect, and the system stays open and takes the next input |
| One `send` whose handler raises a second event, on `system({ transact })` | Two transactions, one for each handler, where `legacy` and the paper have one |
| A handler changes a `Map` and then throws | The snapshot taken before it reads the new value |
| A draft changes a `Map` and nothing else, and the step is kept | The snapshot taken before it reads the new value, and the read after gives the same snapshot: nothing was published |
| A handler throws, on a system made with no options | `await send(...)` resolves. Nothing is printed |
| A component reads field `a`, and five events change only field `b` | The component's effect runs five more times |
| One event to one root, beside 10,000 roots that ran and stopped | 13 times the cost of the same event alone |
| One nested edit through a draft, beside 100,000 untouched objects | 100 ms. The same edit written as a plain change costs 23 µs |

`npm run check` passes at this commit, 12 steps of 12. None of the nine shows in it.

**The direction.** No new idea is needed. **Finish the one we have: take the kernel's discipline out to the edge
of the package, and hold every claim there, where a program meets it.** Then stop adding to the surface, and spend
what a pure kernel buys: a step that can be run again, compared and explored without a harness around the
program. Others explore programs that are not pure, P and Coyote among them, by controlling the scheduler under
them. What is claimed here is that it needs no such control, not that nothing else can do it.

1. **Trust.** A commit ends one of three ways and each is defined. Data is values. A defect is loud. The simulated
   store fails every way a store can.
2. **One way.** One form for each thing an author means. Every form is used by an exemplar or it goes. One small
   application is written through the package and becomes the place every question of authoring is settled.
3. **Locality.** A cost is a claim, measured at the package. An update costs what it changes and who depends on
   it, and nothing for what it does not touch.
4. **The dividend.** An application's tests run under every ordering. A session is recorded and run again. The
   system says why. A system starts from its rows.
5. **The paper follows the artifact.** It is re-pinned to the rewrite, splits the model from this implementation of
   it, and claims what the artifact shows.

**What I would not build:** a scoped `commit`, generators, a replay after a write conflict, any new spelling of a
form that exists, or anything else with no consumer. [Section 10](#10-what-not-to-build) says why for each.

## 1. Where this came from

| | Got right | Cost |
|---|---|---|
| XState, in apack | States with names. A graph that can be drawn. A child whose life follows its parent's state | Each actor published alone, so two owners that had to change together were seen apart. apack wrote the acknowledgements and the waiting states by hand |
| `legacy` | Several owners, one step, one commit. Existence declared and reconciled. Ordinary `async` code. A Vue mirror held a field at a time. `Map` and `Set` read-only in their types. A manual of the API. An inspector | Things happened outside while a step was still being worked out. So the gate, drain, a replay and a restart each needed code of their own, and a scope kept across an `await` had authority it should have lost |
| The rewrite | The step is a function. A reference beside it. Every protocol modelled. A host that runs under every ordering. A ledger where a claim is held by a mark or is open | The discipline stops at the kernel. The surface grew. What `legacy` did well at the edge was not brought across |

The paper's survey gives the starting point: of 49 XState machines in apack, 33 had one state or none, and 1,175
transitions only ran a handler. The states were mostly not the point. Ownership, one commit and lifetimes were.

### The mistakes this has to avoid

Each of these has been made many times, by others and here.

1. **A guarantee that holds in the core and not at the edge.** The kernel can be right while the program that uses
   it hangs. [Section 2](#2-what-was-measured) is nine cases of it.
2. **A surface that only grows.** Every form added is typed, checked, taught and read by the graph analyser for
   ever. The open pull requests add about six ways to write things and remove none.
3. **A framework before its application.** No apack feature runs on this kernel. The exemplars stand in for one,
   and four forms of the door are used by no exemplar at all.
4. **Proof of the wrong thing.** Two kernels written from one contract agree about that contract's mistakes. A suite
   passes beside a hang when no case throws from a commit.
5. **A paper about a program that is gone.** The paper's evidence is pinned to a `legacy` commit and describes
   members this kernel removed.
6. **Authority kept across a wait.** It is what rule 1 removed. It comes back quietly as a function kept in the
   configuration ([section 6.1](#61-the-configuration-is-data)).

## 2. What was measured

Each row is a program in [appendix A](#appendix-a-the-programs), run through `package/index.ts`.

### A commit that throws

`host/index.ts` calls `store.committed()` to end a step's transaction, after the kernel has run and before the new
configuration is kept. Nothing catches what it throws, and the function that takes turns has a `finally` and no
`catch`. `checks/real/sqlite-store.mjs` runs `COMMIT` inside it, so it is a call that can fail.

- **On a step nobody awaits.** An answer awaited work. The work settled, the handler for its result ran, and the
  commit threw. The asker's promise was still pending 50 ms later and after the next send. The process received
  `unhandledRejection`. No defect was reported and `onClose` was not called. The next `send` was taken. The
  configuration still lists that work as in flight, so the ask is owed for ever.
- **On an awaited `send`.** The caller's promise was rejected with the store's error, as it came. No defect, not
  closed, the next `send` taken. The state kept its old value. Whether the rows agree with it depends on whether
  the store kept them before it threw, and the host cannot tell which happened.

The simulated store (`sim/index.ts`) confirms a commit late and loses one after the fact. It never throws from
`committed()`. So no model and no schedule reaches this.

### A step that is several transactions

Under `system({ transact })`, one `send` whose handler raises an event to its own state called `transact` twice,
one after the other and never nested: begin, the first handler, commit, begin, the second, commit. `Options.transact`
says it "runs a handler as one unit", so this is as documented. It is not what the paper draws, which is one
commit for a step of several owners, and it is not what `legacy` did. A crash between the two keeps the first
handler's rows alone. apack passes `transact` (`packages/apack-host/src/bus/app.ts`), so of everything in this
section it is the one apack meets as its move is written. Pull request 243 reported it first, and it was run again
here ([appendix A.10](#a10-a-step-that-is-two-transactions)).

### A value that is not a value

- A handler ran `data.counts.set('x', 2)` on a `Map` and then threw. A snapshot read before the event gave `2`
  afterwards. One defect was reported, and no publication.
- An edit of a draft ran `draft.counts.set('x', 3)` and `draft.n = 1`. The snapshot read before the event then held
  `x: 3` beside `n: 0`: a value the state never had.
- An edit of a draft ran `draft.counts.set('x', 2)` and nothing else, and its step was kept. The snapshot read
  before gave `2`, and a read after gave the very same snapshot. The door compares fields by identity, finds the
  same map, and hands the kernel no change. So the one way the door gives to edit data changed what was already
  read and published nothing. Pull request 243 reported this first
  ([appendix A.11](#a11-a-draft-that-changes-a-map-and-publishes-nothing)).

This is the contract as written: a `Map` is opaque, "its owner's to keep unchanged". But `Read` types it as a `Map`,
`type-tests/read.ts` holds that `.set` compiles, and so the natural line of code breaks the one thing a snapshot is
for. `legacy` typed it `ReadonlyMap`.

### A defect nobody hears

`system()` with no options, a handler that throws, `await sys.send(...)`: the promise resolves and nothing is
written anywhere. `send` settles when the step has left, which is right. The silence is the defect.

### A binding that tells everyone

`package/vue.ts` keeps one `shallowRef` for each address and replaces the whole snapshot when a step that changed
it leaves. Two effects read `data.a` and `data.list`. Five events changed `data.b` only. Each effect ran 6 times,
where 1 was needed. `legacy`'s mirror wrote the fields a step replaced and no others.

### A cost that follows what is not touched

One run each on the author's Mac with other work running. The shape is the finding, not the figure.

| One `INC` to one root, with | µs per send |
|---|---|
| nothing else | 7.7 |
| 1,000 other roots running | 15.0 |
| 10,000 other roots running | 100.0 |
| 1,000 roots that ran and stopped | 16.5 |
| 10,000 roots that ran and stopped | 99.3 |
| 10,000 running and 10,000 stopped | 225.7 |

`runtime/index.ts` finds what a changed address runs under with `[...begun.keys()].find(...)`, and `begun` keeps
every root an input ever started. The core's own table says an event costs `log n`.

| One edit, beside a list of | A field of the root | A field two levels in, by draft |
|---|---|---|
| 0 objects | 21 µs | 29 µs |
| 1,000 objects | 13 µs | 863 µs |
| 10,000 objects | 11 µs | 8.8 ms |
| 100,000 objects | 12 µs | 100 ms |

The nested edit written as a plain change, `{ data: { small: { inner: { n } } } }`, costs 23 µs beside 100,000
objects. So the cost is the draft's: `door/draft.ts` has a fast path for nothing changed and one for the root alone,
and otherwise walks everything the data reaches.

### What the exemplars use

Counted in `exemplars/*.ts`, 1,179 lines, which is "what apack does today, written on the door". Each is counted
by declaration: a key of that name in a state's definition, read by the compiler's parser
([appendix A.12](#a12-what-the-exemplars-declare)).

| Form | Declared | Form | Declared |
|---|---|---|---|
| `on` | 11 | `run` | 2 |
| `answers` | 4, three of them two-phase | `arms` | 2 |
| `internal` | 3 | `starts` | 2 |
| `entered` | 3 | `forward` | 2, in one table |
| `loads` | 3 | `holds`, `write`, `postpones`, `effect` | 1 each |
| `calls` | 3 | `awaits`, `follows`, `exit`, `invariants` | 0 each |

## 3. The diagnosis

| Ring | What it is | What holds its claims today |
|---|---|---|
| 0 | The kernel, and the gate | A reference, cases for every claim, models that visit every state, mutation of a copy |
| 1 | The host | Models and schedules, over a store that fails two ways of the many a store can |
| 2 | The runtime: names, peers, the store's port | Cases on SQLite. No statement of cost |
| 3 | The package: the door, the draft, the Vue binding, the testing kit | Type tests and cases. No fault is injected here, and no cost is stated |
| 4 | A program | Nothing: no application runs on it |

A program meets ring 3. Every row of [section 2](#2-what-was-measured) is a claim that is true at ring 0 and false
or unstated at ring 3:

- Ring 0 says a step that is lost tells its askers `lost` and halts. Ring 1 loses a step and tells nobody.
- Ring 0 says a snapshot is frozen through. Ring 3 hands out a `Map` with `.set` on it.
- Ring 0 says a handler that fails is a defect. Ring 3 has nowhere for it to go unless the program gave one.
- Ring 0 says which states a step changed and costs `log n`. Rings 2 and 3 scan, walk and replace.

So the work is not a new kernel and not a new model. **It is to move the line the claims are held at from ring 0
to ring 3.**

## 4. Five rules for the next phase

These are the kernel's own habits, applied outward. Each would have caught something in section 2.

1. **A claim is held where a program meets it.** A claim an author relies on needs evidence that goes through
   `package/`, on a real store and on the simulated one. Evidence at ring 0 alone holds a claim about the kernel, and
   the ledger should say which a claim is.
2. **One way to say each thing.** A form is added only with the exemplar that needs it, and a form that says what
   another says replaces it in the same change. There is no consumer to keep an old spelling for.
3. **A cost is a claim.** `core/README.md` states a cost for each input. The same table is owed for the package, with
   a measurement that grows what is not touched and holds what is.
4. **Nothing is built before what uses it.** A feature names the exemplar or the apack call site that needs it.
5. **The paper says what the artifact shows.** A sentence in the paper is the model's, this implementation's, or a
   hypothesis, and says which.

The rules do not say which wins when two things disagree. This order does, taken from pull request 243: the one
higher is right and the lower one is changed.

1. **A failing input.** A program that runs and shows otherwise.
2. **The paper's core**, its sections 3 to 6.
3. **The ledger**, `tools/claims.mjs`.
4. **`docs/design.md`**, which is how the claims are kept.
5. **The door**, which is how a program says what design lets it say.

So a spelling is never for or against the model. A form is against the core when it breaks a row of the paper's
table 3, and a form that keeps every row is judged at the door, by [section 6](#6-milestone-2-one-way).

## 5. Milestone 1: trust

Done when every row of the first table in this document is a case that passes through the package, but the last
three: the binding and the two costs are [milestone 3](#7-milestone-3-locality)'s.

### 5.1. A commit ends one of three ways

A fourth, `lost`, is added by [5.5](#55-what-leaves-waits-for-the-disk-on-apacks-store-too) for a store with a
watermark that finds, as a step begins, that what it committed is gone. This section is the three every store has.

The paper already asks for it (section 5.4): "Adapter contracts must distinguish a definite abort from an uncertain
outcome." The store's port does not. `committed()` reads the last commit's number and, in the SQLite store, also
ends the transaction, and the port says nothing of what a throw from it means.

Proposed, as a contract and not a design. All three kinds are in the first pull request:

```ts
type Ended =
  | { readonly kind: 'committed'; readonly commit: number } // kept: keep the configuration, hand over the outputs
  | { readonly kind: 'aborted'; readonly why: unknown } // nothing of the step was kept, and the store says so
  | { readonly kind: 'unknown'; readonly why: unknown } // the store cannot say what was kept
```

- **Ending a transaction and reading a number are two members.** One returns `Ended`. The other reads.
- **A step is one transaction, whichever way the store is given.** The port's member is a `step` that the store runs
  whole and that gives back `Ended`, as pull request 243 proposes. Under `transact` the step runs in one outer call
  and each handler in a call nested inside it, so a `transact` given to the package has to nest. elmdb's nests: in the
  `@elmdb/ears` 0.1.0 apack installs, a `transact` inside another is a savepoint of the outer unit, rolled back when
  it throws and released when it returns (`dist/database.js`, the `levels` it keeps). Where that rolling back
  itself fails, the handler's rows may still be there, so the outer unit is not committed and the step ends
  `unknown`.
- **apack's own store produces `aborted` today, and `unknown` only where a commit is asked to be durable.** In the
  same file, a commit that fails aborts the unit. "A durable commit whose sync failed was made all the same"
  (`NOT_DURABLE`) arises only for a commit asked to be durable, which apack's wiring never asks for. An earlier
  version of this section said the store produces all three.
  [Section 5.5](#55-what-leaves-waits-for-the-disk-on-apacks-store-too) does not change that: it asks for no
  durable commit, and a wait that fails closes the gate and is not a step that ended `unknown`.
- **A store that throws from either has said `unknown`.** The host believes a store as little as the kernel
  believes its unit.
- **`aborted` and `unknown` both close the system, in this build, and stay two kinds in the type.** Going on
  after `aborted` is then a later change of policy and not of the port. The gate already has the path, and it is the
  one `close` takes, its `stop` input: what the store kept leaves, the rest is dropped as `unconfirmed`, every open
  ask ends, and the runtime gives back what it holds outside. The host adds one defect, naming the step and the
  store's reason. It is not the gate's `lost` input, which says the store lost what was committed: after `aborted`
  nothing was committed, and after `unknown` nobody knows. The two kinds differ in what `onClose` says and in what a
  restart may assume: after `aborted` the rows are the last step's, and after `unknown` they have to be read.
- **Replay stays unbuilt.** Running the step again is sound exactly when the store says `aborted`, because the step
  is a function and nothing of it left. That is the right home for what pull request 236 builds. It still waits for
  a store that aborts for a reason running again can cure, which a single writer over LMDB does not have.

The cases, each held on the simulated store and on SQLite, through the package:

| The step was begun by | The commit ends | What must be true after |
|---|---|---|
| `send`, awaited | `aborted`, `unknown` or a throw | The promise rejects with an error whose `kind` is `aborted` or `unknown` and whose `cause` is the store's reason. The system is closed and `onClose` says why |
| `ask` | the same | The ask ends `unconfirmed`. No ask is left pending |
| Work settling, a timer, a view, a peer | the same | Every open ask ends. Nothing reaches the process as an unhandled rejection |
| Anything | the same | No input is taken afterwards. One defect names the step and the store's reason |
| One `send` whose handler raises an event, under `transact` | `committed` | One outer call of `transact` holds the step, with one call nested inside it for each handler |
| A start | `aborted`, `unknown` or a throw | `start` still returns its handle and does not throw. The system is closed as above, and the handle reads as any handle of a closed system does |

### 5.2. The simulated store fails every way a store can

The models found what they were shown. The rule that would have found the hang: **every member of a port is a
place the simulated port can fail, and a schedule chooses whether it does.** For the store that is a throw from the
unit before the handler runs, an abort and an unknown end, a throw from the read, a throw from `durable`, and a
watcher told twice or out of order. For the clock and for work, the same question is asked of each member.

A port grows a member only with the fault it adds to the simulated one. That is what makes "held at ring 1" mean
what "held at ring 0" means.

### 5.3. Data is values

The promise an author hears is: a snapshot never changes, and a handler that fails leaves nothing. It should be true
of every line that compiles without a cast. A value is plain data and nothing else ([decision
3](#12-what-was-decided)), and a value may be reached twice, as the same value and not as one cell, and may not hold
itself (decision 4).

- **A `Map`, a `Set`, a `Date`, bytes, an `Error`, a function, an instance of a class and a cycle are refused** in
  a state's data, an event, an ask and an answer, as a getter is today: by the types where the type says, and as a
  defect that names the path where it does not. The step is not kept.
  Under [section 5.8](#58-a-kernel-holds-only-what-it-made)
  the pass that inspects data either builds a frozen snapshot or captures a refusal.
- **The draft stays as it is in this step, and `Read` loses what it leaves alone.** The draft changes in
  [section 7](#7-milestone-3-locality), with decision 4. `door/read.ts` leaves a set, a map, a date, a pattern, a
  promise and an error as they were declared (`Kept`), and `type-tests/read.ts` asserts that
  `data.byName.set(...)` and `data.when.setTime(0)` compile. Those kinds go from `Kept`, and those assertions go
  with them, since no such value can be there. Taking a kind out of `Kept` does not by itself make the compiler
  refuse a field typed `Map`: its methods stay callable. Whether the types can refuse it with an error worth
  reading is tried, and where they cannot the defect at the step is the refusal.
- **One hole is named and left.** A list inside an object is typed writable (`Inside`), so
  `data.nested.items.push(1)` compiles and throws when it runs. The source says why: typed read-only, the value
  would be refused wherever its declared type is asked for, which makes real uses worse. So the promise above is
  true of every line that compiles but that one, and the manual says so.
- **The host makes what work threw plain before the kernel keeps it.** A work failure carries the thrown value
  (`WorkFailure.error`, `contract/index.ts`), and the walk found an `Error` there. Every
  thrown value is made plain, not only an `Error`. An `Error` becomes `{ name, message, stack? }` with its `code`
  where that is text or a number, and its `cause` made plain the same way. A plain value with no cycle is kept.
  Anything else becomes `{ name: 'Thrown', message }`, the message being the value as text. Without this every
  piece of work that throws is refused, and apack's `done` handlers that read `code` would lose it.
- **The draft that changes a `Map` and publishes nothing**
  ([appendix A.11](#a11-a-draft-that-changes-a-map-and-publishes-nothing)) is kept as the case that proves the refusal.

Three things come before the refusal is turned on for apack, and are that pull request's gate:

- **The hotkey.** Four kinds of event carry the page's `preventDefault`
  ([section 6.1](#what-apack-holds-today)). What replaces it is designed first.
- **The walk over the rest of apack's suites.** 128 places typed `unknown` were seen by the unit pools alone. The
  integration half and the app's own suite are run with the walk of appendix A.9.
- **Bytes.** The count by types finds none in any state's data, event or answer, the terminal's included. The walk
  above confirms it for what is typed `unknown`.

### 5.4. A defect is loud

- **The package's `system` reports a defect to the console when it is given no `onDefect`.** The runtime layer sees no
  platform, so it prints nothing where it is given no sink. The package, which already gives the real clock, gives
  this.
- **A test fails on a defect unless it says it expects one.** `fromEvents` fails on any defect today and has no
  way to expect one, and `defectGuard`, for a system a test builds itself, has none either. Both take one option,
  `expects`, which says which defect is expected.
- **A sink that throws is itself reported**, to the console, and never lost.
- **`onFault` gets the same default.** A callback the system was given that throws is told to `onFault`, which is
  optional and silent today (`runtime/index.ts`). The package prints it when no sink is given.
- **`send` keeps its meaning.** It settles when the step has left. The manual says in its first paragraph that an
  event has no outcome and an ask has one.

### 5.5. What leaves waits for the disk, on apack's store too

Found by pull request 243's author, after the four RFCs had converged, and read again here.

- **The gate is off under `transact`.** The runtime's built-in store says every commit is durable at once and has
  no watermark (`kept`, `runtime/index.ts`), and the host holds outputs back only for a store that has one.
- **apack passes `transact` and nothing else** (`packages/apack-host/src/bus/app.ts`). No package of apack names
  `legacy`'s durability frontier (`transactWithReceipt`, `durable`, `waitDurable`). So this is how apack runs
  today, on `legacy`: read, not run.
- **elmdb syncs a moment after a commit returns**: once writes have paused 100 ms, and no later than 1,000 ms
  after the first commit not yet synced (`syncIdleMs`, `syncIntervalMs`, its defaults).
- **So an answer leaves before its rows are on disk.** A crash in that window loses rows whose answer was given.
  That is the guarantee the paper presents as the gate's, and no check saw it, because every check ran a store
  other than the one apack wires.

What is built is the gate as it was meant, with one algorithm and nothing to switch off. The idea is external
synchrony ([section 9](#precedents-it-does-not-cite-and-should)): commit without waiting, hold every output until
the commit it depends on is on disk, and let what is held ask for the sync. The design below was settled with the
authors of elmdb's version 3 and of hardwood, the engine under it.

- **Where each half is built.** The host's half, the bounds, and the cases a store must pass are this package's,
  proved on the simulated store. The adapter over elmdb is apack's, in its host, because this package depends on
  no engine. It is specified here and lands with apack's move.
- **One invariant: left ≤ durable ≤ committed**, three numbers that only rise. Every guarantee here follows.
- **Steps leave in the order they committed, when the durable number passes them.** This exists and is right,
  a step that wrote nothing waiting behind one that did included. A step that read the store depends on the
  sequence it read at. No step leaves ahead of the watermark here.
- **The host asks for a sync when the gate holds an output**: at the end of a turn, or after a set number of
  steps in a long turn, whichever comes first. A write with no output asks for none. Quiescence asks for one.
  No sync is asked for by a clock.
- **One wait in flight, by sequence number.** The host asks, and the adapter turns the ask into
  `admin.waitDurable(seq)`, which answers `durable` or `lost`. On `durable` it raises the watermark to the `seq` asked
  for, and the host asks again if a held step with an output is past it. That costs one more round when later commits
  rode the same sync, and nothing else. On `lost` the gate closes as a loss at the highest number the
  adapter has told it: what was answered durable stays durable, so that number is a safe floor, and at worst a step
  that was kept is dropped. A wait that rejects is not a loss. It says the sync could not be confirmed, and in
  hardwood a sync that fails is answered by the recovery that follows, which usually keeps the commit. So a
  rejection closes the gate as a stop: what is held is dropped as unconfirmed, and one defect carries the
  reason.
- **A durable number is comparable only within one epoch.** A sequence of elmdb's version 3 is an epoch and a
  place in it, and a recovery begins a new epoch. A recovery may lose commits that were not durable, in a
  process that lives through it: a sync fails, and the next write recovers the session first. Steps commit at
  places 11 and 12 of epoch 1, the recovery keeps 11 and loses 12, and the next step is the first of epoch 2 and
  is durable. A watermark raised to it on the number alone releases the step that was lost, because the gate
  compares the two as numbers (`step.commit > durable`, `core/gate.ts`). The watermark never crosses an epoch
  on a number alone. And waiting until that next commit comes back is too late: the step ran on a configuration in
  memory that still holds what the lost step did, and has written rows that follow from it. So the adapter looks
  before a step writes. At the start of a step it reads the sequence the step reads at. Where that is of a later epoch
  than its last commit, and that commit was not yet told durable, it writes nothing and the step ends `unknown`,
  which closes the system ([5.1](#51-a-commit-ends-one-of-three-ways)): open asks end `unconfirmed`, and a
  restart reads the rows. `unknown` is the honest word, since a recovery usually keeps the commit and the adapter
  cannot yet tell. It tells no `lost` afterwards: the gate is closed by then and would not hear it. Where the
  last commit was told durable, nothing was at risk and the step goes on. elmdb's author has agreed an option
  that makes this exact, `holds`: the engine refuses a step whose history does not hold the commit named, and no
  other. Then the adapter knows, and the step itself ends `lost`, so the gate closes as a loss. It cannot tell the
  watcher instead: the host takes one thing at a time, and what a watcher is told while a step runs waits until
  the step has ended (`turn`, `host/index.ts`). With it a
  recovery that kept the commit closes nothing.
- **Two bounds, a time and a count, each in two tiers**, each a claim with a number and what a caller sees. The first
  tier refuses new asks from outside, and a `send` is still taken and counts towards the second. The second closes the
  gate.
- **A sync past its time is not a loss.** It refuses new asks and raises its own defect, and a sync that returns
  after its time is an ordinary success. Holding is always safe: the only harm is that nothing leaves. The
  existing loss path says rows were lost and halts, and on a busy machine or a slow disk that would be false.
- **What closes the gate.** As a loss: the store saying `lost`, as a wait's answer or as how a step ended, and nothing
  else. As a stop, with what is held dropped as unconfirmed and every open ask ended: a wait that rejects, the hard
  count, a second, much longer time, and a commit that fails ([5.1](#51-a-commit-ends-one-of-three-ways)). That stop
  is sent at once and asks for no further sync. The count is needed because work that settles and timers that expire
  still commit steps while nothing leaves. The long time is needed because an ask taken before the stall would
  otherwise never end. None of these says rows were lost.
- **A `stop` the program asks for asks for one last sync and waits for it no longer than the first time bound.** Then
  what is durable leaves and the rest is dropped, as now. It never waits on a sync that hangs.
- **A sync is asked for because an output waits on a commit that is not durable, whoever wrote it.** A step that
  only reads waits on the sequence it read at, and a pack may have committed that outside any step. Its answer
  then needs a sync as a writing step's does.
- **How many syncs, as assertions**: a step that only reads, none where what it read is durable or a wait in
  flight covers it, and one otherwise; k writing steps in one turn, one, for k up to
  the set number; N steps that arrive during one sync, at most two; a write with no output, none until an
  output, quiescence or `stop`. Only syncs the host asked for are counted: packs write to the same database
  outside a step.
- **A store says what it is:** it has a watermark, it is durable when it returns, or it is volatile. `transact`
  alone no longer means "the gate is off" without saying so: the option is renamed, and a caller writes
  `system({ volatile: transact })`. No test or exemplar gains a line.
- **The checks run on the store apack uses.** The cases a store must pass ship in the testing kit, and apack runs
  them on its own elmdb adapter, with a crash between a commit and its sync, and one between two handlers of a
  step. Two of the cases: what a store calls durable never goes back; and a store that loses its tail at a
  recovery and numbers the next commit in a new epoch writes no step on top of the lost one, lets nothing of the
  lost step leave, and leaves the system closed.
- **One check for the host, prefix equivalence:** for every schedule of syncs and every crash point, with the
  store coming back to R, every output that left came from a commit at or below R, and the outputs are an exact
  prefix of what a store durable on return gives. The two runs are compared on the same inputs taken, in the same
  order, and on the outputs of steps that were kept. An ask refused at a bound is not an input taken, and how a
  run ends, by a bound, a stop or a loss, is asserted by its own cases and is no part of the prefix.

What elmdb's version 3 gives, read on its branch `feat/elmdb-v3` (`crates/elmdb-node/index.d.ts`):
`transactWithReceipt(fn)` with `seq`, `readSeq` and `durable`; `admin.durable(seq)`, which answers `durable`,
`not_yet` or `lost`; and `admin.waitDurable(seq)`. Its author reports that a wait starts a sync, that waits made
together share one at the highest sequence asked for, and that the engine syncs only when asked. That was not
read here.

Two things from hardwood's author. The lines cited were found in `apackdev/hardwood` on `master`, and the test
was not run here:

- **The adapter keeps the highest number it has reported.** After a recovery, and until the first commit of the
  new session is durable, the engine's read that does not sync answers `not_yet` for a commit it called durable
  before. That commit is on disk the whole time: the author names the claims `commit.durable-prefix` and
  `durable.answered-by-its-epoch` and a test of the exact sequence in `crates/kernel/tests/epochs.rs`. The rule
  it rests on is in `crates/kernel/src/commit.rs`: "A number of another epoch is never compared with the durable
  number." A sequence is `(epoch << 32) | place` (`crates/format/src/seq.rs`), and elmdb refuses an epoch of
  2^21 or more sooner than hand JavaScript a rounded number. A wait
  syncs, so it never answers `not_yet`, and the rule matters only where the read that does not sync is used. A
  recovery can still lose commits after the last durable one, and that comes back as `lost`.
- **A wait will answer how far the store is durable**, as `{ state: 'durable', durableSeq }` or
  `{ state: 'lost' }`, with the number kept to the epoch of the sequence asked for. Its author has it next on
  elmdb's version 3 branch. It is not built. It saves the extra round, and is taken when it ships.

What gates the adapter, which is apack's:

- **apack is not on elmdb's version 3.** The release it installs has `durable()` with no sequence number and no
  `waitDurable`. Its author reports that a release apack can install is cut only from elmdb's main branch, so
  the adapter waits on version 3 reaching it.
- **A limit of the bounds: a write can block the thread that runs the timers.** hardwood has no threads. A
  commit that takes the journal past a bound runs a checkpoint in that same write, on the calling thread, after
  the commit is made (`Db::committed_by_this_thread`, `crates/hardwood/src/lib.rs`), and a checkpoint syncs.
  elmdb's `transact` is synchronous: it hands the commit to its owner thread (`elmdb-hw-owner`) and waits for the
  answer with no time limit, so in apack both that thread and JavaScript's stop. With a sync hung, such a step
  does not return, and a blocked thread runs no timer: neither time bound fires. The bounds do not cover this
  and say so. A checkpoint that is refused does not block: the write answers with its commit. The write cannot
  be refused today, and neither engine says how near the journal is to its bound. Work that settles and timers
  that expire still commit after asks from outside are refused, so the package cannot keep clear of it. Two ways
  to close it later, both elmdb's author's: elmdb refuses a commit with an error once a sync is past a time,
  which needs nothing of hardwood and leaves the time before it; or hardwood moves the forced checkpoint off the
  commit, which closes that too. Neither is in this document's steps.
- **What a sync costs on apack's store.** hardwood's sync on macOS is the full one (`F_FULLFSYNC`). A reading
  elsewhere gave a median near three milliseconds, so that is what an idle step with an output waits. It is one
  machine and not apack's store. The adapter's pull request takes its own reading there, the worst cases with
  the median.
- **The decision is taken** ([section 12](#12-what-was-decided), decision 8), on the figure read elsewhere. The
  reading on apack's store confirms it or reopens it.

After it, and not before: a reading that splits out the time an output waited for a sync it did not depend on.
Letting a step that touched no store leave ahead of the watermark, and starting a load early, come only after
that reading, each as a claim with a model first.

### 5.6. The contract in one place

The original tables brought sections 5.1 to 5.5 together. Two readers checked the source and existing
cases. They did not run them for this section.

**Proposed change in row 22.** The teardown deadlines and abandonment reports below describe
[section 6.4](#64-what-is-held-finished). Today, on an open system, stop and drain wait for settlement
without a cleanup deadline. After close, `settled()` can likewise wait indefinitely. The existing cases
do not establish the proposed bounds.

**A step passes four points, and they are not one.** It is *evaluated*: the kernel gives a new configuration
and a list of outputs. It is *committed*: the store has taken its rows. It is *durable*: the store says the
commit will survive. It is *published*: its outputs have left, a snapshot among them. The next step is
evaluated on the configuration of the last one committed. A reader sees the configuration of the last one
published. On a store with a watermark the two differ for as long as a sync takes. On a store with none,
nothing is held and nothing is said to be durable.

**How a step ends other than well, seven ways.**

| | What is kept | What the caller learns | The system | Still owed |
|---|---|---|---|---|
| A handler refuses or throws | That handler's changes are undone. The rest of the step stands | An ask ends as the refusal, or `failed`. A throw is a defect. A `send` resolves | Goes on | Nothing |
| The step reaches its budget | What it did up to there. What was still queued is dropped | One defect, saying how many handlers ran. The step is `halted`. A `send` resolves. An ask still queued ends `failed` | Goes on | Ordinary reconciliation may continue later. Under [§6.4](#64-what-is-held-finished) finalize hold targets for the data published now |
| The commit ends `aborted` | Nothing of the step. The rows are the last step's | Its `send` rejects with `kind: 'aborted'`. Every open ask ends `unconfirmed` | Closed | The host starts teardown and aborts its work under section 6.4 |
| The commit ends `unknown` | Not known. The commit is finished: it will not land later. Whether it landed has to be read from the rows | Its `send` rejects with `kind: 'unknown'`. Every open ask ends `unconfirmed` | Closed | The same |
| The step committed, and the gate closed as a stop before it was durable | The rows, if the store kept them. Its outputs never leave | Its `send` resolves. Its asks end `unconfirmed` | Closed | The same |
| The store says `lost` | What it had told durable. Committed steps above that are gone | Held steps at or below what the store still says is durable leave first, and their asks get their answers. Every ask still open after that ends `lost`, one whose own step left long before among them. A `send` whose step was held resolves, and one whose own step ended `lost` rejects with `kind: 'lost'`. One defect says rows were lost | Closed | The same |
| Something outside fails after the step was published | Everything. The step is not undone | Nothing through the step. A sink or a peer that throws is told to `onFault` | Goes on | Nothing |

`unconfirmed` does not say the operation did not happen, after `unknown` or after a stop. It says nobody
confirmed it. A caller that must know reads the rows.

**What each signal a program can await establishes.** Less than it looks, in two places.

| | When it settles | What that establishes | What it does not |
|---|---|---|---|
| `start` returns | At once | A handle, which names a place | That anything was started there, kept, or durable. A start the kernel refused returns a handle too |
| `send` resolves | Its step left the gate or was dropped by it; or the step changed nothing; or the system was closed, then or already; or the address never was | The input was dealt with and nothing more will come of it. It rejects only where its own step's commit failed | That the step was kept or is durable, or that a handler did what was meant. An event has no outcome. A caller that needs one asks |
| `ask` resolves | Its answer is published, or it was ended | The outcome, as a value: the answer, a refusal, or one of `failed`, `abandoned`, `unavailable`, `gone`, `unconfirmed`, `lost`. A success was durable before it left, on a store with a watermark | Past a success, nothing more than the answer says |
| `stop`, and a drain, on an open system | Teardown finishes or the host reports abandonment under [section 6.4](#64-what-is-held-finished), subject to publication | The returned list names what the system gave up, including teardown it could not confirm | That an abandoned operation stopped, or that a resolved release closed anything outside |
| `stop`, and a drain, as the system closes or once it has | At once | Nothing about cleanup | That teardown finished. `settled()` waits for host accounting, which can end in a reported timeout |
| A `release` | The function returned, or its promise settled | It was called, once | That the resource was closed |

**Found by writing it down.**

- **`send` resolving says less than section 5.4 let a reader think.** "It settles when the step has left" is
  true and is one of five ways it settles. Nothing in the package tells an event's sender that its step was
  kept. That is the design, an event has no outcome, and the manual's first paragraph has to say it in these
  words. The import of row 0a asks for that reason.
- **A diagnostic waits for the disk too.** The gate holds every output of a step until the step is durable, a
  `defect` and a `trace` among them, and the claims say so: "nothing of a step leaves". So during a slow sync a
  handler's defect is silent. That is kept. Letting diagnostics go early would mean rewording the gate's two
  claims and the prefix check for a sync that takes about 3 ms when it works. When it does not work, the soft
  bound is what speaks: asks from outside end `unavailable`, naming the bound.
- **Closing does not wait on the gate.** When the gate closes, by a stop or a loss, the steps it held are
  dropped and their launches, releases and aborts never leave. What the system held outside is let go by the
  host's own closing. Every ask ends, work is aborted and the host takes responsibility for each release,
  including a late acquisition. The case on SQLite (`checks/real/system.test.mjs`) covers a close with a
  held answer, and the plan's row 16 adds a loss and a held launch, release and abort.
- **An input from a reader that is behind already ends well, with one limit.** A reader sees the last step published.
  The owner it shows may have left in a step committed and not yet durable. An event sent to it is the ordinary race
  of a click against a close. The runtime tells an address that never was, which it reports as a defect, from one
  whose state has left, which it passes on, and it decides on the committed configuration. The kernel then gives an
  `ignored` trace and no defect, and an ask ends `unavailable`. The limit: a handle names a place and not an
  incarnation, by design. Where the place has been started again, an event addressed to it is handled by whoever is
  there now. [Section 5.7](#57-a-click-reaches-the-state-it-was-shown-or-nothing) closes that for what a component
  sends.
- **`unknown` is finished.** A store that ends a step `unknown` has stopped trying. The rows either have the
  step or never will. A store whose commit could still land after it answered would break this, and is not a
  store this package can run on: it is an assumption on every store, stated in the plan.

**A step that reaches its budget keeps what it did, and that stays.** Undoing the whole step was considered, now that
a step is one transaction, and drafted, and a read of both kernels turned it down. Three things it would break. The
budget also paces: a state that asks for more children than the budget starts them across several steps
(`conformance/reconcile.ts`), and undone, the same start would fail every time. An input that says something happened
once, work that ended or a timer that fired, would be used up with its handler never run, and a state that moves only
on that handler would wait for ever; today the first handler always runs, because the budget is looked at before the
next one. And the mode the kernel has for taking an input with no handler, for a system past its limit on steps, is
not a base for a system that goes on: under it a load that polls stops polling for good, and a stop runs no exit. It
would also reword claims the frozen `graph/` layer holds. What the budget chooses is how much of a program that does
not stop is kept, and the defect says so each time.

**What makes a step the same step twice.** A step is a function of two things: the configuration and the
input. The input carries the time, as `now`. The definitions arrive in a `start` input and live in the
configuration. Identifiers come from counters in the configuration. The kernel reads no clock and no random
number, and the linter holds its layers to that (`tools/layers.mjs`, `pure`). One thing is assumed and not
enforced: a handler is the application's, and nothing here stops it reading a clock, a random number, or
whatever it closed over. The package hands a handler no database, so rows a handler reads are among what it
closed over. Work is outside all of this by design. It does I/O, and only its outcome, as an input, is part of
a step. Exploring every order ([section 8](#8-the-dividend)) is sound to the extent the handlers explored keep
to that assumption, and where they read rows, to the extent those rows are the simulated store's.

### 5.7. A click reaches the state it was shown, or nothing

The lifetime rule stops one step short of the application. Work that ended, a timer that fired and a hold that was
acquired are each checked against what their state still holds, and one that is stale takes no step
(`step.stale-takes-none`). An event or an ask from outside is checked against nothing but an address. So a click on an
editor that was closed, where another was opened at the same address, is handled by the other one. The gate of section
5.5 widens that, since a reader is behind by as long as a sync takes.

The kernel already has what is needed. Every state running at an address has a `run`, "which run of the address this
is", a number from the counter in the configuration, given once and kept while the state moves between its own states
(`Running`, `core/index.ts`). A child begun again with other arguments is another run. Nothing outside the kernel sees
the number, and no input can name it.

**The rule: what a component sends reaches the run it was shown, or nothing.**

- **An event and an ask may name a run.** One that does is taken only where the state running at its address has that
  run. Otherwise no handler runs: an event leaves an `ignored` trace that says the run it named has ended, and its
  `send` resolves; an ask ends `unavailable`, saying the same. It is one comparison before any handler, made on the
  committed configuration, and nothing is kept for a run that ended.
- **A reader is told the run beside the snapshot.** The kernel gains a reader for it, as it has `read`. It is not a
  field of `Value`: a handler does not see it, and no case that compares a snapshot changes.
- **The binding names it, and nobody writes anything.** `Bound.send` names the run last shown at its address, and goes
  on naming it while the component is shown nothing there. It sends by place only where it was never shown a run. That
  is the edge of what is promised: a component that mounts while nothing is shown at its address, and sends before it
  is shown anything, reaches whoever is there.
- **A handle names a place, as it does today** (`handle.is-an-address`), and `Handle` is not changed. `start`, `at`
  and `child` give what they give now. Naming a run is the binding's, inside the package: nothing a program imports
  can do it, and `System` is not changed. It is exported when a caller outside the package needs it, and not before:
  apack has none.

**What is left by place, on purpose.** A stop: its input has no run to carry and its waiters are matched by address,
and nothing has shown a stop reaching the wrong run to be a problem. What a handler tells or raises, which is in the
step and cannot be stale. A peer, which names a role. And a program's own handle from `start`, which is the smaller
half of the problem: making it name a run means a handle that learns its number after `start` has returned, and was
drafted and turned down for that.

**A run is good for one life of a system.** A system made again numbers its runs from the start, so a run kept from
before names nothing true. No restart is built, and one that is has to say what a run from before means.

**What it does not do.** A run answers "is this the one I was looking at". It does not answer "is it as I saw it". A
document saved by another window is the same run with other data, and an event that depends on what was seen still
carries a revision and compares it, as row 0a's import does. That is also the answer for a `send` kept in a closure,
by a toast's Undo or a dialog: it names the run shown when it is called, not when it was made, and what it mostly
races is another edit of the same run, which no run number tells apart. An action that must reach what it was made for
carries what it was made for.

**A binding goes on following its address.** Binding one run for a component's life, with the next run given a new
component by `:key`, was drafted and turned down on a count of apack at `1b6afd4107`: about 150 uses of `useState`,
some 70 of them a child of a fixed name, and none whose key moves. A child there is begun again under a panel that
stays, when a repository, a sign-in or the chat shown changes, and one panel binds as many as seven states
(`PullRequestPanel.vue`). A component cannot key itself, so each such panel would become a shell and an inner
component, and would lose what it held on every restart of a child. That makes a real use harder to read, which stops
it.

**What it costs.** One optional field on two inputs, one reader, and one claim. Nothing that exists changes what it
means. It is decision 9, and the plan's row 17 builds it.

**Read for this, and not run:** `Running.run`, `takeEvent` and `takeAsk` in `core/index.ts`; the handles and `named`
in `runtime/index.ts`; `package/vue.ts`; and by a second reader `reference/index.ts`, the host's queue and
`tools/claims.mjs`.

### 5.8. A kernel holds only what it made

**Decision 10, adopted.** A sender keeps the right to edit its form. A reader gets a frozen snapshot of what
the sender handed over. The same system reuses the latest snapshot while it remains strongly reachable
and its source is unchanged. This also applies to defaults, work, progress and everything a handler gives back.

On [the audited version](../plans/row-18/audit.md) the following all happen.

- A Vue form sent through the binding can put a reactive proxy in state. A later read or edit throws. A revoked
  proxy can make a field permanently unreadable. A handler can create one without reading anything outside itself.
- A subscriber sends an event and edits it before returning. The queued step sees the edit. Repairing a bad field
  before the turn can even turn a refusal into a success. The binding's extra walk can reverse two reentrant sends.
- The host can batch several references to one progress object and deliver the final contents several times.
  Delivering immediately can instead freeze the object that work is still using.
- Always copying afresh also breaks real code. A constant returned repeatedly would wake a watcher and rerun a
  child's arguments. A handler that removes an item by identity could silently leave it in the list.

#### When the contents are fixed

Whoever first accepts a value for the system captures it synchronously, before waiting or calling out again.
The host uses the selected kernel's operation, called `take` here. A direct step has the same rule. The result
is either a frozen plain value or an immutable refusal with its original path and reason. Queue that result once.
On the input's turn use the usual rules for delivery, failure, abandonment, shutdown and store loss. There is
no retry against the caller's object and no new synchronous throw from `send`.

Reserve the position, target and receipt of an admitted input before inspecting the payload. A trap can send a
second event. Finish reading it before the nested send returns. Identity resolution can wait for the enclosing
operation as described [below](#where-the-history-travels). Deliver the outer event first. No partial input can
run. An admission that loses its target or races a close still settles exactly once.

| First handoff | What that means |
|---|---|
| `define`, even before a system exists | Detach default data, including nested states and children. Keep immutable definition tables and executable entries separate. A start can use the detached default even after the source changes or is revoked. |
| Start, event, ask, origin, peer or view input, hold report | Capture at entry. An input may wait for the current turn, a frame, delivery or a store. Keep resource handles, callbacks and delivery information outside the plain value. |
| Work settles | Capture a returned value when control reaches the host, before it flushes progress or runs callbacks. Keep the separate rule for normalising thrown errors. |
| Work calls `progress(p)` | Capture on **each call**. Three calls at 1, 2 and 3 give 1, 2 and 3 in that order, batched or spaced out. Work can still write to `p`. |
| A handler returns, raises, tells, calls or forwards | Take all the data it gives, including results of drafts, answers, refusals, arguments and prepared inputs. A compound result is a single handoff. |
| `Bound.send` | Resolve displayed mirrors during the same capture. Suspend Vue tracking only around capture and restore it even on failure. Keep the run shown to the user and the checks on forwarding. |

The binding supplies the mirror lookup. Neither kernel imports Vue. There is no preliminary clone, deep unwrap
or arbitrary probe for `__v_raw`. Sending ordinary reactive form data through either entry needs no conversion
by its author. A wrapper that queues an event before handing it to the runtime owns that wait. A stand-in
providing its own send has its own delivery contract. Route projections retain their separate shallow rule.

#### What one read means

For each outside object, inspect the prototype once, get the own keys once and inspect each own descriptor once
in that order, descending into a value as it is met. Use a finished copy again at a second occurrence.
A path back to an ancestor is a cycle. Recognised owned subtrees pass through by identity at any depth.
No getter, iterator or `then` probe on data is needed to decide what to take. This also applies to the checks
that happen today before freezing. A trap can change a field still to be visited. The snapshot describes what
this traversal observed, without claiming an atomic read of a mutable graph.

Keep ordinary and null prototypes, text and symbol keys, their order and enumerability, array length and holes.
Define each own property, including `__proto__`. Freeze the result through. The caller's value is untouched on
success and failure. A getter, cycle, unsupported kind, impossible array shape or throwing inspection is refused
at its observed path. Preserve the diagnostic for each such observation. A proxy that reveals a different value
only when frozen or read again can no longer be detected that way. Only the inert data observed can survive.
This changes the promises about traps in `step.input-frozen` and `data.plain-values` as well as the meaning
of `data.frozen` and `data.checked-once`. The allowed data kinds and the guarantee to a handler stay the same.

#### Which objects compare equal

**Reuse the last snapshot of an unchanged source while that snapshot is strongly reachable.** Unchanged means
unchanged since this system last successfully captured that source. Apply the rule at each node, including a
child retained without its parent. State, a queued value, an answer or a reader can keep a snapshot alive.
Weak membership alone gives no guarantee. Once the last strong reference goes away, reuse and a fresh copy
are both allowed. Another system's observations and cache eviction cannot break a live identity.

Every successful capture advances history, even if the recipient discards the result. A refused capture changes
nothing, including for children visited before the refusal. Losing the most recent snapshot to collection can
cause a miss. It can never make an earlier version current again.

- Compare the observed shape above, primitive values by `Object.is` and children by their captured identities.
  Changing a child replaces the path to it and preserves unchanged siblings. Replacing a child with a distinct
  equal object counts as a change. Two equal objects created separately stay distinct.
- After `ADD(x)`, `REMOVE(x)` must remove the item when the handler filters by `!==`. If `INSPECT(x)` took an
  edited version in between and kept nothing, restoring the original contents does **not** restore the old
  identity. If inspection was refused, the same removal succeeds. See the
  [two outcome tables](../plans/held-at-the-edge-execution.md#identity-outcomes).
- `answered(x, { data: { value: x } })` gives the caller the very value stored. The same holds for the input to
  work in `prepared`. Even a source with traps is inspected just once across both parts.
- Match a constant returned by a handler or sent in an event to the live default captured at definition if it
  is still the same version. Starting must neither revisit the source nor replace a newer observation with an
  old default. Distinct systems can use the same definition independently.
- An owned value read from the system and sent back keeps its identity. A different kernel copies it.

#### Direct calls and copies

The guarantee above concerns the identity of an observed source. A direct call to a typed handler also
preserves a known relationship when it returns an editable copy of a row. This compatibility rule applies
only to copies the door itself makes. A spread or an independently constructed equal row has its own identity.

- Each direct call and each independent return starts a new observation. Discarding an edit
  that copied a source at 1 cannot make a fresh answer of the source at 2 return 1. A retained
  helper and its original change finish the same observation. Keep one read of each control on
  that path, including inherited fields and failures. Any number of wrappers can forward the
  pair of payload and change, including by spreading the helper. A second explicit call, a new change with
  the same prototype or an independently returned or thrown payload gets a fresh reading.
  Validate edits to public copies at handover. A failed read belongs to the field that retained
  it. A successful alias cannot hide that failure, and replacing the field permits repair.
- Resolve a saved draft reference to its completed row at each handover. A handler can raise,
  tell, report or start a call with the row and then change it again. Each receiver keeps the
  contents at that call, with one snapshot for all aliases. Read a still-open draft as it stands.
  A descriptor trap during capture has no authority to use the handler's scope.
- Each handover checks the actual returned contents. On first submission an unchanged copy can
  follow its source through several direct calls. Use the nearest observation on this branch at
  handover, including observations made after the copy was built. A successful observation of the
  copy then gives it its own history. An edit submitted on its own cannot rewind the source.
- Related rows in the same graph use the same incoming history. Among those with the same origin,
  matching versions share a snapshot in either field order. A direct observation determines the
  source's next version. Until then, live delayed revisions can match a later submission.
  Several conflicting revisions in one handover cannot pick a winner by traversal order.
- A definition records the relationship of each unchanged copy when it detaches the data.
  Entry considers the selected fields of a state together. A default may establish the first
  identity for a source or match a live revision. It cannot choose between, add to or erase
  earlier revisions, even if the system has only seen the source through copies.
  With no earlier observation, several different defaults for one source stay eligible.
  The next direct observation selects the matching version, if any, and retires the others.
  A discarded direct call has no effect on that choice. This applies at every depth, including
  when different child references resolve to the same stored row.
- A transparent view follows its actual target at each level, including nested projected children.
  Once a view diverges, restoring its fields cannot undo that observation.

The original outside object and the stored snapshot are different. Compare a value read back or use a domain
identifier where one exists. A weak table keyed by the caller's object also misses. In apack, seven asks will
read authority from their own trusted delivery and `RESET_APP` will become an ask. A plain event or an ask
without its own delivery can see another request's scope. The [permission changes](../plans/row-18/identity.md)
must be proved before apack migrates.

#### Where the history travels

**Keep `step.function` strict.** The same configuration and the same complete input must give the same
configuration and outputs, including observable sharing. A system's history is a sequence of immutable logical
versions. The version used to run a step belongs to its private execution input. The step returns its successor
alongside the result. Neither kernel may depend on which version a shared table happens to hold.

1. **At handover**, reserve order and finish reading the source before returning. Resolve each successful
   observation in admission order against the host's current history. Queue the snapshot or refusal. A waiting
   input keeps its own contents even if more handovers advance history before it runs.
2. **Immediately before execution**, after the store, delivery and clock have had their callbacks, pair that
   input with the then-current version. Pinning the version at enqueue would let an earlier input undo later
   observations. Putting it only in the application configuration would miss handovers between steps.
3. **Inside the step**, each capture sees earlier successful captures in that execution. A send that reenters
   the host during capture or execution must finish observing its own source synchronously. Resolve its identity
   after the enclosing capture or step, in admission order, without reading the source again. This prevents a
   nested send and a handler result from independently creating copies against the same predecessor.
4. **On commit**, install the successor and resolve pending observations in order before notifying observers,
   taking the unchanged-state shortcut or invoking another step. Rolling back a handler's changes leaves
   separate successful captures in that live execution intact. Discarding an entire speculative attempt
   leaves its parent untouched. A store abort, unknown outcome or loss publishes no
   attempted successor. The host follows its existing shutdown rules. There is no new automatic retry.

Replay uses the original execution input and its version. For example, a handler raises an event carrying a
constant. The receiver compares it with the item already in state and emits `true`. A different branch sees
an edit. Restore the constant and replay the first step from its checkpoint. It must still emit `true`.
Using the second branch's history could make it emit `false` even with identical handler reads. As with store
reads, replay assumes the same observations by the handler. History cannot reproduce a changed external read.

Only the active execution and deliberately retained replay checkpoints need old versions. Keep them out of
application data, published configurations, the gate, logs and receipts. Direct kernel callers must thread the
same versions and restore the original one on replay. The
[host audit](../plans/row-18/audit.md#how-long-the-host-holds-a-configuration) explains why durability bounds
cannot limit the memory used by a history attached to every configuration.

#### Cost and implementation choices

**Implementation in #291.** The [decision record](../plans/row-18/decisions.md) explains why row 18 chose
Baker's rerooting, strong last snapshots for ordinary sources and weak values for editable copies.
The [measurements](../plans/row-18/measurements.md) compare the alternatives considered below.

Every handoff of mutable outside data must inspect the whole reachable outside graph, even for the same
10,000 rows sent repeatedly. On the baseline, direct sends skipped almost all that work after the first freeze.
With the new rule **reuse can save allocation**. Checking an owned subtree still costs one identity
lookup. Returning a kept list or touching an unrelated field must do no work proportional to its size.

Aim for time linear in distinct outside nodes and their own keys and edges, with temporary space linear in the
graph and stack-safe traversal in both kernels. One handoff needs to distinguish active and completed nodes
even if a longer-lived index exists. Measure whether that requires a separate map. Keep each system's history
independent, with no strong path from the index back to an otherwise dead source.

Measure both a strong and a weak reference to the last snapshot under a weak source key. The strong variant
can retain a large graph while an emptied source lives. The weak variant may lose a mark visible only through
a `WeakMap`. Both must meet the same strong-reachability guarantee and record every successful capture.

One candidate is **Baker's rerooting** over a `WeakMap`. The current root holds the table. Other versions
point towards it through records of how to undo the changes. Selecting an old version reverses that path and
applies the differences. This sharing is private. Looking up any version must always give the answer for that
version, regardless of which branch used the table last. The usual path stays at the newest version.

An old checkpoint can keep all the differences since it alive. Dropping one intermediate version need not
free them. Switching distant branches costs work proportional to the differences traversed. Benchmark both
costs and keep source keys weak even in undo records. A collected prior snapshot must restore a miss on undo,
never a different branch's value. The [audit](../plans/row-18/audit.md#history-and-replay) separates reported
prototype results from required kernel measurements. The contract allows other representations with the
same observable behaviour.

Row 18 measures full systems on both kernels. A repeatable loss on a one-field step stops the work for review.
If repeated events or retained memory cost too much, show the alternatives and the tradeoffs. Freezing handler
results in place would reintroduce the same defect. The
[execution plan](../plans/held-at-the-edge-execution.md#18-a-kernel-holds-only-what-it-made)
sets out the tests, cost comparisons and stop conditions.

**Earlier experiment.** These are CPU timings of two isolated functions at `846ac1b` on 2026-12-11, over two
rounds on a busy machine. They omit cross-send identity, the host and the binding. They cannot select a cache
or establish the cost of a step.

| Value | Frozen in place | Copied | Copied over frozen |
|---|---|---|---|
| A small event, 200,000 times | 650 to 690 ms | 470 to 750 ms | 0.7 to 1.2 |
| A new array of 10,000 numbers, 300 times | 590 ms | 300 to 310 ms | 0.5 |
| A new array of 10,000 new objects, 100 times | 1,190 to 1,340 ms | 1,110 to 1,310 ms | 0.8 to 1.1 |
| `{ list: <10,000 kept>, n }`, a new top alone, 200,000 times | 200 to 235 ms | 210 to 290 ms | 1.1 to 1.2 |
| One item added to a kept list of 10,000, 300 times | 1,030 to 1,360 ms | 480 to 540 ms | 0.4 to 0.5 |

## 6. Milestone 2: one way

Done when the configuration holds no function, every form of the door is used by an exemplar and none says what
another says, and what is held reaches the work that needs it. Sections 6.1 to 6.4 and 6.6 are the milestone.
The workspace and the manual, 6.5 and 6.7, follow it and gate the paper.

### 6.1. The configuration is data

**Decided by the owner, 2026-12-10: the configuration is data. What follows work is always declared.**

This was the decision under most of the arguments about authoring, and it had not been named.

Design says the configuration is "plain data, and all the kernel remembers". That is what makes three things
possible that section 11.1 of the settled writes RFC wants: a system started from a configuration that was kept, a
recording that begins partway through a session, and a configuration an inspector can show. A recording that begins
where its session began does not need it: run again from the start, the handlers make the same functions again.

Under [section 5.8](#where-the-history-travels), a replay also needs the complete input, including its history
version. The host supplies this version. The configuration stays plain data. Replaying an in-process checkpoint
does not promise to preserve JavaScript object identity across a restart.

It is true of almost everything. A handler, a piece of declared work and its `done` are functions, but a definition
gives each back by its name and place, so the configuration need only say which. **What an answer `awaits` is not
like that.** `awaits(work, then, failed)` puts three functions made while a handler ran into the configuration.
Nothing can give them back after a restart, write them down, or show them.

So the forms that answer with work are not two spellings of one thing:

| | `answer({ prepare, work, done })` | `awaits(work, then, failed)` |
|---|---|---|
| The work and what follows it | Declared: found again by the ask's name | Made in the handler: found nowhere else |
| What the work is given | A value `prepare` returned | Whatever the function closed over |
| Read by the graph analyser | A table entry | A function's body, by following its returns |
| Survives the configuration being written down | Yes | No |
| Exemplars that use it | 3 | 0 |

**What the last row but one buys, and what it does not.** A declared answer makes the configuration something that can
be written down and shown. It does not by that make a system start again from one. For that, a name has to mean the
same function in the build that reads the configuration as in the build that wrote it, and a declared function must
close over nothing that changes and is not in the configuration. Neither is specified here: no rule for a definition's
identity, none for versions, and no row builds a restart. Declared answers are what a restart needs first, and no more
is claimed. A restart needs a second thing nobody has designed: a rule for work that may already have run outside. The
configuration can say an operation is pending, with its name and what it was given. It cannot say whether the world
already has its effect, where the process died after the effect and before the step that records it. Launching it
again is safe only where the operation is idempotent, or carries an identity the other side refuses twice, or is first
reconciled against what is outside. FoundationDB's guide says the same of a transaction whose outcome is unknown.
Until that rule exists, what this builds is a configuration that can be written down and read back, and that is all
the paper may claim of it.

`legacy` declined a scoped `commit(fn)` because it is "a change to a state that no event names", and then the
rewrite added `then`, which is one. The real rule was never that an event must name a change. It is this:
**every change to a state is made in a step, the step's log names what caused it, and what the step may do can be
read without running it.** `then` keeps the first two parts and weakens the third.

The other choice was that the configuration may hold functions: `awaits` stays, and a chain of them is the cheap
way to write a sequence. It was the easier week, and it closes the part of this project that is its own.

#### What the decision finds

A census of the reference's configuration (`reference/index.ts`, the types above `Cfg`), for everything in it
that is not data. Four kinds, and only the first is fine as it is.

| | What | Where | Under the decision |
|---|---|---|---|
| 1 | Functions a definition gives back: a state's definition, a hold's `release`, the work and `done` of an entry | `Running.def`, `HoldEntry.release`, read from `def` by entry and name | Nothing to do. The configuration says which, by address, entry and name |
| 2 | Functions made while a handler ran: what an answer `awaits` | `WorkEntry.awaits`: `onValue`, `onFailure`, and the awaited function itself, carried as the work's `input` | `awaits` goes. Its three uses are below |
| 3 | The same, below the door: what a handler gives `onExit` | `Cfg.exits`, each a function | The door already refuses it: a step's scope is handed no `onExit`. The contract still takes it, so it leaves the contract |
| 4 | Values in data that are not data: a function or an instance of a class, in a state's data, an event, an ask's args or an answer | Anywhere a value is kept | Run: both are taken with no defect. No exemplar holds one, and what apack holds is counted below. [Decision 3](#12-what-was-decided) widens from "what is a `Map`" to "what may a value be" |

And one thing that is missing, not extra: **what a piece of work was given is not kept.** For an answer's work and
for `run` and `write`, the entry of work in flight holds the ask's args or nothing, and the value the work was
launched with is only in the `launch` output. A read keeps its args and a call keeps what it was called with. So
"reconciling launches again what was in flight" has nothing to launch three of the five kinds with. It costs one
field, and it goes in with the change that removes `awaits`. A two-phase answer's `done` is handed it as
`scope.input`, as a call's is: what `prepare` gave is then there when the work fails, and need not be carried
through the work's result.

#### What becomes of `awaits`

| Written with `awaits` | Written declared |
|---|---|
| `() => awaits(work)`: answer with what the work gives | `answer({ work })`. `prepare` is optional today and `done` is not. A `done` left out comes to mean what `awaits(work)` meant: the work's value, or `failed` |
| `awaits(work, then, failed)`: a step after the work | `answer({ work, done })`, where `done` takes the outcome, ok or failed |
| A handler that decides whether to answer now or wait | `prepare`, which may answer, refuse, or hand the work its input |
| A handler that chooses between two pieces of work | One `work` that is given which, as a value from `prepare` |
| `then` that returns another `awaits`: a sequence | Declared phases (`docs/deferred/phases.md` on `legacy`), built when the workspace's import or save needs them and not before |
| `forward(to)` | Stays. Its work and what follows are the contract's own, the same for every forward, and what it is given is data: where to, the ask's name and its args. Its entry says it is a forward and no longer carries an `Awaits` of functions |

**One row of that table takes something away.** The others spell the same thing another way. A sequence, work
then a step then more work inside one ask, cannot be written once `awaits` is gone, until declared phases are
built. What is left for it is states, each with its own work. That is a narrower package for a while, chosen
because the configuration is then data, and it is judged on real handlers in the plan's row 6 and not on this
table.

#### What apack holds today

Counted on 2026-12-10 at apack `1b6afd4107`, by the type checker and not by a search
([appendix A.7](#a7-what-apacks-states-hold) and [A.8](#a8-what-apack-keeps-beside-a-state)). apack runs the
package built at `6714268`, from before the rewrite, so the forms it is written in are `legacy`'s. What it holds is
what would move.

There are 66 definitions of a state in 55 files: 57 in the pack the app ships and 9 in the host. Between them they
have 181 states, 505 fields of data and 307 asks. They name 1,119 kinds of event: 936 that others send, 50 that a
state raises for itself and 133 that it reports to whoever started it. A kind is counted once for each definition
that names it.

| What is not data | In a state's data | In an event | In an ask's args or its answer |
|---|---|---|---|
| A function | 5 places, all one type | 26 kinds of the 1,119 | 1 place, the same type |
| A `Date` | 3 places | 12 kinds | 2 answers |
| A `Set` | none | 4 kinds | none |
| An `Error` | 1 field | none | none |
| A `Map`, an instance of a class, a platform object, bytes | none | none | none |
| Typed `unknown` or `any`, so the type does not say | 128 places under 43 fields | 119 places | 85 places |

Five things follow.

**1. A state's data is already data.** No field of the 505 is typed as a `Map`, a `Set` or an instance of a
class. Where a state needs a thing that is not a value, apack already keeps a name for it in the data and the thing
beside the state: `WatcherHandle` and `RepositoryHandle` are text, and the watcher itself is in a `Map` at the top
of the file. 9 of the 55 files keep 17 such variables: three maps of running things under an id the data holds,
two of promises, one of abort controllers, one of tokens, a set of callbacks, a set of names that never changes,
six counters and positions, one flag and one function. One spec,
`snapshot-purity.spec.ts`, already refuses a `Map`, a `Set`, a function and any instance of a class, a `Date`
included, in the data of the code feature's states. So the decision asks apack's data for what its authors chose.

The five places a function may be are one type, the switch step's `Predicate`: a comparison written as data, or a
function. Each place in source that makes one makes the data. I found them by a search for the field's name, which
would miss one made under another name.

**2. The functions are in the events a state raises for itself.** 21 of the 50, in four definitions on the
backend: the terminal (9), the host's packs (8), the library (3) and commit (1). They are one pattern, written by
hand four times (`dispatchStep`, `commitInStep` twice, and once in line). An `async` answer has done its work
outside and needs a step to keep the result. So it raises an event to itself that carries a callback, and the step
calls the callback with what it decided. That is a two-phase answer's `done`, built from an event and a closure
because `legacy` has no `done`.

There are 37 of these raises in 22 handlers and helpers: 36 through a helper, in 21, and commit's one in line.
Of the 21, I read the seven that raise more than one and only counted the rest:

| Raises | Handlers | Written declared |
|---|---|---|
| One step, before its work or after | 14 | `answer({ prepare, work })` or `answer({ work, done })` |
| One step if the work gave a value, another if it failed | 4: install, replace and both updates of a pack | `answer({ work, done })`, where `done` takes the outcome |
| A step, work, a step | 2: create a terminal, disable a pack | `answer({ prepare, work, done })` |
| A step, work, a step, work, a step | 1: restart a terminal | States. It is not a line: see below |

So the decision takes the callback out of all 21 kinds of event, and by how many steps each raises, 20 of the 21
handlers need no more than a two-phase answer has. None was rewritten to see, so this is a count and not yet a
showing. The plan's row 6 writes two of them, an install of a pack and the restart of a terminal, in the forms
that remain, before `awaits` is deleted.

The restart is not a use for declared phases, which an earlier version of this section said it was.
`docs/deferred/phases.md` on `legacy` read the same file at the same commit, site by site, and is right: the second
step asks whether the terminal was closed while the session opened, the third asks again whether it is still live,
and the work branches on whether a session was taken up or opened. Each terminal's record already carries a `kind`
of `live`, `exited` or `closing`, a path kept by hand. That is a terminal that is a state of its own, with
`restarting` a place in it. So apack has no caller for phases today, as that document found.

**3. A key press carries the page's own event.** Four of the five kinds that others send with a function in them
are a hotkey with `preventDefault` on it, and the same four carry a `Set` of the actions allowed. They are one
type, `HotkeyEvent` in `@apackdev/sdk/fe`, sent inside a window and never across the wire. A step cannot call back
into the page's event under the decision. So whether to stop the key has to be known before the event is sent, or
read from what the step gives back before the page's handler returns. That is not designed here, and it is
designed before the refusal of [section 5.3](#53-data-is-values) is turned on. The fifth kind is the `Predicate`
type again.

**4. The wire has already decided, and two types have not heard.** A backend and its windows speak JSON
(`safeJsonCodec`, in `packages/server/src/transport/link-bus.ts`). A `Date` arrives as text, a `Set` or a `Map` as
an empty object, and a function does not arrive. A file's `modifiedAt` is typed `Date` on the backend that sends
it, on the window's event that takes it and in the window's data that keeps it as `externalModificationTime`, and
the same holds for the files a listing answers with. I read the encoder and did not run the app to look at one.
A search finds nothing in a window that reads either as a date, which would be why it has not shown.

**5. The types cannot say what an action gives.** The 128 places are the results, contexts and payloads of a
flow's steps, the props of a message's blocks, and a query's result. What an action returns is kept in the brain's
data as `unknown`, and an action may return a `Date` or bytes. If such a value is refused, that is a defect when
the flow runs and not when it compiles. Counting these needs the values and not the types.

So the values were counted too ([appendix A.9](#a9-what-apacks-states-held-while-its-suites-ran)). Both unit pools
were run with a walk in the kernel over every event, every ask's args, every answer and, after each thing handled,
the data of every running state. Across 16,870 things handled, the walk found what the types said and nothing
under an `unknown`:

| Found | Where |
|---|---|
| A function in an event a state raises for itself | 29 places: the terminal, the host's packs, the library and commit, the same events the types named |
| A `Date` | The code feature's `externalModificationTime` in data, and `modifiedAt` and a `timestamp` in three events |
| An `Error` | The brain's `startError` in data, and one failure of a piece of work, which the kernel itself carries |
| A function in a state's data | One, `reply`, in a pack that exists only as a test's fixture |
| A `Map`, a `Set`, an instance of a class, bytes, a number that is not finite | None |

No step result, context, payload or query result held anything that is not plain. That is as wide as the unit
pools are: they run few real actions, and the half that runs flows from end to end was not run.

What the move costs apack, counted: 124 of its 205 `answers` handlers return a promise, in 11 files (commit 51, pull
requests 25, the library 10, the explorer 9, the terminal 9, the host's packs 9, the database 6, and four more with 5
between them). `legacy`'s survey of 2026-11-28 said about 40. Each becomes a two-phase answer. The shortest, one line
with `awaits`, is one line declared once `done` may be left out, which is a change to the contract's `TwoPhase` and
goes in just before the change that removes `awaits`, so that no answer is longer. One that closes over a local
between its halves has to hand that value to `prepared(...)`, which is the point: a value in, a value out.

### 6.2. Work has one shape and several contracts

A read, standing work, a write, a call and a two-phase answer are one shape: **a value taken from the state in a
step, work that sees nothing of the state, and a step that takes what it gave.** They differ in three things only,
and those are worth their names:

| Form | What starts it | When its state is left | Who is owed |
|---|---|---|---|
| `loads` | The fields it reads from | Dropped, and its result with it | Nobody |
| `run` | Entering the state | Dropped | Nobody |
| `write` | Entering the state | It cannot be left until this settles | Nobody |
| `calls` | A handler's `call`. The work is another state's answer to an ask | Dropped | Nobody |
| A two-phase answer | An ask | A defect: the work is aborted and the asker told `abandoned` | The asker |

So:

- **Keep the names.** The paper is right that "reads, writes and standing resources have different contracts". A
  contract folded into a flag, as `work({ cancel: 'settle' })` does in pull request 238, is a contract an author
  can miss.
- **Make the entry the same everywhere:** `{ args?, work, done, failed? }`, with the same defaults, the same scope
  in `done`, and the same word for the function wherever there is one. Today that word is `work`, and pull request
  238 would call it `run` in one more table.
- **Drop a builder wherever inference holds without it.** `run: (run) => run({...})` exists to carry a type from
  `args` to `work` to `done`. Where the compiler can now do that for a plain entry, the wrapper goes. Where it
  cannot, the wrapper stays and the manual says in one line why. A shorter form that gives a worse error is not an
  improvement, and the type tests are where that is judged.

### 6.3. One form for each thing meant

| An author means | Writes | Today also |
|---|---|---|
| This is a state | `state<Shape, Events, Asks>()({...})` | `stateIn`, and three more in pull requests 237 and 239 |
| When this happens | `on` | |
| When I tell myself | `internal` | |
| When I am asked | `answers`: a step, `{ prepare, work, done }`, or `forward` | `awaits`, which goes, and the ask's name written twice |
| As I am entered | `entered` | The log calls it `setup` |
| As I am left | `exit` | No exemplar uses it |
| While I am here, hold this | `holds` | `effect`, which goes |
| While I am here, read this | `loads` | |
| While I am here, follow this | `follows` | No exemplar uses it |
| While I am here, run this | `run` | |
| I may not be left until this is done | `write` | |
| Ask another when I say | `calls`, with `call` and `cancel` | |
| Tell me later | `arms`, with `arm` and `disarm` | |
| Not now | `postpones` | |
| These exist because of my data | `starts` | |
| This must always be true | `invariants` | No exemplar uses it |

What I would change, each with an exemplar converted in the same change:

- **One constructor.** A net is declared once and gives the constructor, as pull request 237's `defineNet` does,
  and `stateIn` is removed in that change. Named type options, if they are better, are what `state` takes, not a
  second builder beside it.
- **An answer does not write its ask's name twice.** The key-less form of pull request 238 replaces the named one.
- **The log says what the door says.** An `entered` is logged as `entered`.
- **One cleanup for each lifetime.** A step undoes nothing outside. A hold gives a `release`. Work has `defer`.
- **`effect` goes into `holds`.** Design already says "an `effect` is a hold". A hold's `acquire` is given
  `report` and no `tell` (`docs/design.md`, the table of forms), so an effect that tells a peer becomes a hold that
  reports to an `internal` handler, which tells. That is what an effect does underneath. `flow-runs.ts`, the one
  exemplar that uses it, is converted in the same change.
- **`forward` stays.** It is declared, it reads as what it does, and the exemplars declare it twice.
- **A form no exemplar uses gets one or goes.** `follows`, `exit` and `invariants` are in apack's vocabulary today,
  so the likely finding is three missing exemplars. `awaits` goes, by
  [section 6.1](#61-the-configuration-is-data).

### 6.4. What is held, finished

A state owns the lifetime of a resource. The host owns the resource itself. A step decides what should
exist using only plain data. The [detailed design](../held-finished.md) specifies the protocol and the
[execution plan](../plans/held-at-the-edge-execution.md#19-resource-lifetimes) separates the design from
three implementation rows. [Row 20](../plans/row-20-lifecycle.md) covers changing declarations and
their lifecycle. Borrowing in work and bounded teardown are the next two rows.

**Declare what changes.** A short hold or a hold without dependencies takes input once on entry.
A changing hold names its dependencies in `from`. Give `args` only those fields and diagnose undeclared
reads. Re-evaluate only on relevant changes. Capture by [section 5.8](#58-a-kernel-holds-only-what-it-made).
Equal arguments keep the resource. Finalize affected targets once per step, even when a handler budget
halted it. Publish revocations and needed calls with that step. Never leave work waiting for unrelated
input or allow an old grant against new data.

- With `update(held, args, scope)`, reconcile the live resource in place. Keep at most one running operation
  and the latest requested arguments. Skip superseded calls before they start. Signal a superseded running
  update and await its settlement. Restore the desired configuration even after a partial update.
- Without `update`, retire the old instance and confirm release before acquiring its replacement.
  A clean failure can recover on later, structurally different valid arguments. An invalid selection
  does not reset a failure. An uncertain teardown blocks reuse.
  A failed update may have changed the resource. Stop granting access and retire it.
  If the host cannot observe settlement, report uncertain cleanup. An unobservable update may still
  use its handle, so abandon the handle and block replacement. Never run release against a live mutation.
- Publish lifecycle decisions through the durability gate. A successful acquire gives the host something to
  clean up immediately. Only publication of the accepting step makes the instance available to work.
- Separate [invocation, settlement and acknowledgement](../held-finished.md#who-can-start-and-finish-a-call).
  A scheduler that starts an acquire and then throws cannot lose its result. Keep ownership through
  late completion, block unsafe replacement and release any obtained handle exactly once.
  Keep responsibility for reporting a cleanup failure if its landing never publishes.

**Borrow in work.** Use `await use(name, (held, { signal }) => …)`. The borrow ends when the callback
returns, throws or settles. Its accounting stays in the host and costs no store steps. Step handlers cannot
borrow. Work sees typed holds on its declaration path. Independently started states ask the resource owner
for an operation. Neither a handle nor a borrow enters a snapshot, a log, a store row or a kernel configuration.

[Bind work](../held-finished.md#binding-the-request) when its effective input is selected. Bind a bare
call at issue, a call with `args` after the handler's change when those arguments are captured, and
an answer at preparation before its change. Preserve the binding through queues. Wait only for that
target. Reject superseded work even if the path returns. A failed selector cannot expose the previous
handle. If explicit input identifies a selection, validate it before the operation and on completion.

Cancelling one borrower signals only that operation. Retirement signals the adapter to unblock all
users of a departing instance. Both signals support abort listeners in an ES-only consumer. There is
no separate `interrupt` callback.

**Bound teardown.** Use one deadline across the operations a teardown waits for. Start with 10 seconds
total and a 1-second borrower grace period inside it. A caller may shorten the deadline. Measure both
defaults against pack unload before migrating. Durability remains separately accounted for. A timeout
ends a wait and reports what was abandoned. Abandonment revokes any unstarted work, including writes.
An exited hold skips even a queued short acquire. A timeout cannot prove an operation stopped.
A late handle still has one owner responsible for releasing it. Require positive confirmation before
exclusive reuse. See [what a drain establishes](../held-finished.md#bounding-teardown).

**Evidence before apack moves.** Order all file reads per path even within one watch revision. Rearm
after replacement and check for a write missed during the gap. Make one selection-scoped owner hold
the repository and its watcher. Carry the UI selection through forwarding, grant and completion.
Keep the borrow until a dispatched Git write actually settles. Confirm watcher teardown before handoff.
Exercise each case on both kernels under cancellation, rollback, delayed publication and shutdown. The
[17 variables counted](#what-apack-holds-today) include flags and counters. Removing the need for the
resource maps is the goal. Only three of those variables are maps of running things.

### 6.5. One application through the package

The paper's own example, a workspace of documents, written as an application and kept in this repository:

- documents opened and closed, an editor for each, a read that is dropped when its editor goes;
- an edit and a save that writes a row in the step's transaction;
- an import, which is an ask: capture the revision, download and parse outside, then in a step check the revision
  again, write the row, change the state and answer;
- a watcher that is held, with paths added while it runs;
- a window that shows it through the Vue binding, joined to its backend by a transport;
- a stop that says what was still under way.

It is written against `@apackdev/state` as a program installs it, on SQLite, with nothing imported from a layer
below the package. It is used four ways: the manual's examples are cut from it, every fault of section 5 is injected
into it, every cost of section 7 is measured on it, and the paper's evidence is run on it.

It replaces the argument about syntax with a place to look. A question such as "is a sequence of three pieces of
work too awkward to declare" is answered by the import and the save, written both ways, side by side.

It gates the paper and not apack's move ([decision 6](#12-what-was-decided)). It is small enough to finish and
to publish with the paper, which apack is not, and it stays within the list above.

### 6.6. A ledger of forms

The claims ledger works because a claim with nothing holding it is open and the check says so. The same for the
door: a list of its forms, each naming the exemplar that uses it, checked by `npm run check`. A form with no
exemplar fails. A form whose row says it means what another row means fails. That turns "not a reason to widen the
door" from a sentence in `CLAUDE.md` into a step that goes red.

What "means the same" is, the ledger takes from a grid, which is pull request 241's (section 5.1). Everything a
state declares outside itself answers two questions: when it exists, and what it owes once it has begun.

| Exists | A read: may be dropped | A write: owed | A hold: acquired and released | A state |
|---|---|---|---|---|
| While its state is active | `run` | `write` | `holds` | |
| While a field asks for it, for each key | `loads`, `follows` | | | `starts` |
| When a handler calls it | `calls`, `arms` | Empty by decision: a write is a state entered | | |
| When it is asked | | `answers` | | |

- **Each form's row in the ledger names its cell.** Two forms in one cell either say in one line how they differ,
  or one of them goes. `effect` shared a cell with `holds`, which is why it goes.
- **A new form names its cell first.** One that puts a column into a flag, as a `cancel` option on a single `work`
  key does, is refused: the column is the contract the paper says matters.
- **`run` and a `load` with no `from` share a cell and both stay.** They differ in one line, read in the contract
  (`Run`, `Loads`): a `run` is launched once, when its state is entered, and may leave out its `done`; a load is
  launched again when what it is given changes, when a handler reloads it, and on its interval where it has one.

### 6.7. A manual for someone building

`README.md` teaches how the kernel was built. Nothing on `master` teaches how to use it. Owed: a manual with six
examples cut from the workspace (a state, an answer with work, replaceable work, a write that must settle, a held
resource, a system on a store), each compiled by the check as a program that imports the package; a page of every
form with its contract in three lines; and the inspector and the testing kit brought across, which the README
already promises.

It also says what belongs in one system, which nothing says today. States share a system because they have to change
together: one step, one commit, one snapshot. They pay for it together too. A handler that is slow holds up every
state in the system, a step that does not stop halts for all of them, and a commit the store fails closes all of them.
So the rule is the need and not the application: what must be seen to change at once goes in one system, and what
merely ships in the same program may be two, joined by a peer.

## 7. Milestone 3: locality

Done when each row below is a claim with a measurement in the check that grows what the update does not touch and
fails when the cost grows with it. Some cost cannot be avoided and is not claimed away: the size of the input, the
paths and containers changed, the readers of what changed, the rows written, and what is held or
launched by the step. Every subscriber is called on every step that changed anything, today, and no row below
owes otherwise. The claim is about the rest: a state that stopped, a root that is unrelated, data kept and not
touched.

| Today | Measured | Owed | How |
|---|---|---|---|
| A changed address is matched against every root ever started | 13× at 10,000 stopped roots | The depth of the address | Look the address's prefixes up, as the core's `above` does. Keep what ran apart from what runs |
| A nested edit by draft walks all the data | 100 ms beside 100,000 objects | What the edit touched | Finish from the nodes written, up through their parents. Walk everything only where a written value holds a draft |
| The binding replaces a state's whole snapshot | 5 needless runs in 5 | The fields the step replaced | Compare the fields of the old and new snapshot by identity, which the kernel's sharing makes exact, and write the ones that differ |
| A start, or a changed child, is checked against every name ever listed (`both`, `runtime/index.ts`) | Read, not measured. Appendix A.4 sends to a root and does not reach it | The peers the state names | A program that starts a child beside many others, then a lookup by peer name |
| The host's queues shift and unshift arrays | Not measured | What is taken | Measure first |
| A watermark scans every open ask | Not measured | The asks it lets go | Measure first |

Two more belong to the binding, both from pull request 242:

- **`Bound.send` is typed `void`** (`package/vue.ts`) and drops the promise `System.send` gives, so a commit that
  fails under [section 5.1](#51-a-commit-ends-one-of-three-ways) is lost to the component. It returns the promise.
- **`useRouteSync` assumes a send is kept before it returns**, by a comment, and tells a change by the snapshot's
  identity. Both change under this section. Nothing imports the router binding today, so it is taken off `master`
  (pull request 245) and kept as a draft (pull request 246). It is planned and not abandoned: it is built again on
  the binding once that has settled, waiting on the promise, so that a host that commits later works.

**What the compiler costs is recorded, not gated:** `tsc --extendedDiagnostics` over the exemplars and the type
tests, for each pull request, and a bound on the declaration is tried before `ArgsRefused` is kept (pull request
241, section 5.4).

Two cautions.

- **The draft walks everything for a reason:** today a value reached twice is one cell, and an edit through one
  place has to show in the other. [Decision 4](#12-what-was-decided) refuses a cycle and makes that edit change
  one place alone, so the draft finishes from the paths it wrote. It must agree, on values
  drawn from a seed, with a plain model of what a draft means, and it follows the pull request that makes values
  plain.
- **The reference and the cases stay as they are.** They are what makes it safe to change how anything here is
  done.

## 8. The dividend

What follows is cheap because a step is a function, and is where this stops being a better state library.
None of it is started before the first step of milestone 1, the store running the step, is merged.

1. **An application's tests run under every ordering.** The simulated host already does this for the kernel's own
   protocols. The package's testing kit runs one order. Given to an author: a test names its states and its fakes
   for what is outside, and the kit runs every order in which work can settle, timers expire and peers answer, or
   as many as a seed draws, and hands back the order that failed as a value that runs again. A race in an
   application is then found on a laptop, once, and kept as a case. Four things make it buildable, and it is built
   before apack moves, so that apack's states are run this way as they are moved:
   - **The runtime takes the port that says when work lands.** `host/` has a `calls` port and `runtime/` does not
     pass one, so a program built through the package cannot be scheduled. The runtime's options gain it and the
     package's do not: nothing is added to what a program imports.
   - **It is a layer of its own, `explore`, and an export of its own.** `package/` does not see `sim/`, and the
     testing kit installs with nothing else. `@apackdev/orderings` is an optional peer, named by a version as
     `vue` is. Where it is installed from is the installer's to say.
   - **A result says how much was run.** The library already gives how many orderings ran, whether that was every
     one, and whether equivalent ones were folded. A run that was not complete never reads as one that was (pull
     request 243, section 7.1).
   - **One system, first.** Two systems joined by a transport need each message between them put on the schedule,
     which is not designed. It is left out, and the result says so.
2. **A session is recorded and run again.** A step is a function of the configuration, the input and the rows it
   read. Keep the inputs, and what each handler read from the store, and any session runs again exactly. A defect
   report is a file. `legacy` planned this as the deterministic flight recorder; here it needs no hook the kernel
   does not already have, except a record of the reads. Open, and settled before it is built: whether a recording
   holds what events and answers carried, and what is taken out before one leaves the machine it was made on. A
   log today carries no payload (`Options.log`), and a recording that replays must.
3. **The system says why.** The log already names what caused each handler, since when its work ran and what the
   step sent. A function over that log answers the questions an author asks: why this is running, why that result
   was dropped, what this ask is waiting for. Text first. An inspector is the same function drawn.
4. **A system starts from its rows.** The settled writes RFC, section 11.1: the rows are the configuration, and
   reconciling it launches again what was in flight. [Section 6.1](#61-the-configuration-is-data) decided what
   it needs first, a configuration that is data, and found two things still missing: what each piece of work was
   given, kept in its entry, and a rule for a definition's identity across builds, which nothing here specifies.

5. **In development, each step runs on the reference as well.** The reference is a second answer to every input,
   so a difference between it and `core/` is a defect that names the input, found while an application is being
   written and not only in the check (pull request 241, section 7.4).

The first is the one I would build first. It is the part a person evaluating this would not have seen before, and
it is the strongest evidence the paper could carry.

## 9. The paper

### What is stale

- **Its evidence is another program's.** It is pinned to `69b8978`, a `legacy` commit. Its 332 passing cases, its
  seven probes and its listings ran on `src/kernel.ts`, which `master` does not contain.
- **Section 5.4 and section 9 describe members this kernel removed:** `setup` and `run` that act during a step,
  `outside`, `onExit` on a step. Table 2's "lost: stop the system" is `legacy`'s behaviour, and section 2 above shows
  `master` does not do it for a commit that throws.
- **`README.md` says the paper names the three rules.** It does not: the words are not in it. They are this
  implementation's, from the settled writes RFC.

### What it should become

- **Two layers, said apart.** *The model*: ownership, the step, the system, declared existence, lifetimes checked
  when a delivery is taken, and failure with stated outcomes. *This implementation's profile*: a step that is a
  function, outputs as data, a gate that lets outputs go when their commit is durable, work that sees nothing of its
  state. A choice of the profile is argued for by what it buys, and is not the model.
- **Its section 11.3 asks for "small executable semantics" and a test of refinement. That exists.** `reference/` is
  the semantics, written to be read, and `conformance/` and the models are the refinement test. The paper should be
  rebuilt on them: its operational account cites the reference, and its table of guarantees is the ledger's claims
  with what holds each.
- **Its example becomes its artifact.** Section 8.1's workspace is
  [section 6.5](#65-one-application-through-the-package),
  published with the inputs, schedules, seeds and store it was run on.
- **apack's move is its evaluation.** The same application under `legacy` and under `master` is the comparison
  nobody else can run. What is measured is written down and published before the move, so the result cannot choose
  its measures (pull request 241, section 8).

### Precedents it does not cite and should

Every row is from memory and none was re-read for this document. The last could not be confirmed. Remus, group commit,
Aether and the two watermarks were given by pull request 243's author and match what I know of them; none was re-read.
Each is read before the paper cites it, with P, Coyote, Jepsen, FoundationDB's simulation and Csmith on CompCert,
which pull request 243 lists for section 8's first item.

What is not this: acknowledging before the sync and accepting the loss, as PostgreSQL's
`synchronous_commit = off` does. That is what apack's wiring does today, without having chosen it.

| Precedent | What it already had |
|---|---|
| The Elm architecture: `update : Msg -> Model -> (Model, Cmd Msg)` and `subscriptions : Model -> Sub Msg` | A step as a function that gives a new state and a list of things to do. Standing subscriptions declared from the state and reconciled by the runtime. This is the closest relative of the three rules and is not in the paper |
| Erlang's `gen_statem` | Postponing an event until the state changes, entry calls, an answer given later to a kept `From`. `postpones` is this, and the settled writes RFC already says so |
| The output commit problem (Strom and Yemini 1985; the survey by Elnozahy and others, 2002) and external synchrony (Nightingale and others, "Rethink the sync", 2006) | Nothing leaves until what caused it is durable. That is the gate, and the literature has the name for it. "Rethink the sync" has a second idea the gate lacks, a sync asked for by the output that waits, which is [section 5.5](#55-what-leaves-waits-for-the-disk-on-apacks-store-too) |
| FoundationDB: `commit_unknown_result`, and its simulation testing (Zhou and others, 2021) | A commit with three outcomes as an interface. A whole system run deterministically under injected faults |
| Remus (Cully and others, 2008) | A replica holds its network output until the checkpoint behind it is acknowledged. The same rule on another medium |
| Group commit (DeWitt and others, 1984), and Aether's flush pipelining (Johnson and others, 2010) | One sync for many commits. In Aether a transaction finishes without waiting and only its reply is held until the log is flushed past it |
| Raft's commit index, Kafka's high watermark | One rising number that readers are held behind |
| Durable execution: Durable Functions (Burckhardt and others, 2021), Temporal | Sequential code made restartable by replaying it against recorded results. It is the honest price of a generator, and why section 6.1 matters |
| Defunctionalization (Reynolds 1972; Danvy and Nielsen, "Defunctionalization at work", 2001) | A function kept for later, replaced by a name and the data it closed over, with known code that reads the name. That is what section 6.1 does to an answer's phases, by hand and for one form. It is a relation to that work and not an instance of the general transformation. Given by a review; neither paper was read |
| Syndicate's blocking expressions, which a review of this work cited for sequential authoring over events | **Not verified.** The dissertation's page was read to chapter 4 and has nothing of it there. A later review places it in section 6.5, as `react/suspend`: a handler's continuation captured and held as a nested facet, with the world free to change meanwhile. That was not read here. If it is so, sequential syntax and explicit lifetimes are not at odds, and declared phases are a choice for a configuration that can be read, not a finding that continuations are unsound. Do not cite it until someone has read it |

With Elm cited, the contribution is easier to say and stronger: **the Elm step, given a database transaction it
takes part in, a savepoint for each handler, lifetimes checked by generation, and an output commit.** Each part has
a precedent. The combination, with an implementation that can be run under every ordering, is the thing to claim.

### Hypotheses, each with what would refute it

| | Claim | Refuted by |
|---|---|---|
| H1 | Every guarantee of the paper's table 3 holds at the package's edge under every fault its ports can produce | One program like those in appendix A |
| H2 | An update costs what it changes and who depends on it, and nothing for what it does not touch | A measurement that grows with what it does not touch |
| H3 | Written to the same observable behaviour, the workspace needs fewer coordination duties in application code than a statechart and actor version | A classified count, reviewed by someone expert in the other library |
| H4 | Because a step is a function, the workspace can be explored under every ordering with no control of a scheduler, and that finds defects the other version has. A tool such as Coyote may find them too, with that control: the comparison is of what each needs, not of what is possible | The other version explored as fully, or no defect found |
| H5 | A developer new to both finds and fixes a lifetime defect faster here | A counterbalanced study |

**Two limits the paper's section on guarantees states, with the guarantees.** A step that reaches its budget is
published with what it had done, which may be part of what its states meant: reconciling can be unfinished and what
was queued is dropped. It is atomic and it is not complete. And until [section
5.7](#57-a-click-reaches-the-state-it-was-shown-or-nothing) is built, a result loses its authority when its owner
leaves, for work, a timer and a hold, and not for an event from outside. After it, that holds for what a component
sends, and a handle a program holds still names a place.

H1 and H2 are engineering, are false today, and are milestones 1 and 3. H4 is the one that would make the paper
worth reading, and it is section 8's first item.

## 10. What not to build

| Not built | Why | What would change that |
|---|---|---|
| A scoped `commit(fn)` inside work | It keeps authority across a wait, which rule 1 removed, and it is a function in the configuration | Nothing I can see. Declared phases say the same |
| Generators, `function*` work | A suspended generator cannot be written down. Made restartable, it is durable execution: replay against recorded results, with every resumption the kernel's | Section 8's recording, built, and then a decision to build durable execution on it |
| Undoing a whole step that reaches its budget | The budget also paces a state that starts more children than the budget across several steps. An input that happened once would be used up with its handler never run. The kernel's mode for taking an input with no handler stops a polling load for good and runs no exit ([section 5.6](#56-the-contract-in-one-place)) | A way to take a fact with no handler that leaves loads, slots and exits as a handled step does, and a budget that no longer paces reconciling |
| A handle from `start` that names its run | The run is given inside the step, after `start` has returned, and inputs are built when they are called. It reverses `handle.is-an-address` ([section 5.7](#57-a-click-reaches-the-state-it-was-shown-or-nothing)) | A host that knows a run before `start` returns |
| A public way to name a run, `system.shown` | Nothing outside the package needs one, and a form with no real use is removed (decision 5) | A caller outside `package/` that has to name a run |
| A binding fixed to one run, the next run given a new component by `:key` | A component cannot key itself. Counted in apack: children are begun again under panels that stay, and one panel binds seven states, so each such panel becomes a shell and an inner component and loses what it held. It reverses `package.binding-follows-its-address` | A count of apack showing no component bound to a child that is begun again under it |
| A `send` an author fixes to the run shown now, for a closure | It has to be remembered, and forgetting it says nothing. What a kept `send` mostly races is another edit of the same run, which a run does not tell apart | A use where a revision in the event cannot serve |
| A whole-state watch that fires on every step | Tracking fields apart keeps `state.value` and `data` identity-stable across steps, so shallow `watch(bound.state, cb)` fires only on start, stop or target change; a whole-state watch uses `{ deep: true }` or a field getter. Counted in apack: 0 uses across 144 `useState` sites | A counted real use in apack that needs a shallow whole-state watch |
| Freezing any outside data in place, including handler results | It can retain a live proxy and break the owner's next edit ([section 5.8](#58-a-kernel-holds-only-what-it-made)) | A measured regression reopens the decision. Stop for review. |
| A copy the host makes by a rule of its own | The rule for plain data would be written a third time and miss handler results | The host uses the selected kernel's operation |
| A copy inside each kernel, made only when the input is taken | Too late for an input that was written while it waited its turn (section 5.8, run) | The host no longer holding an input between its being sent and its turn |
| A copy in the binding alone | Run: what fails arrives through a send that goes through no binding, and the Vue binding passes a reactive form on as it is. Each binding would have to remember (section 5.8) | Nothing |
| `take(event)` inside work | It hides a state inside a function, so `at` and the graph say nothing of what can be done now | Nothing. Waiting for an event is a state |
| A replay after a write conflict (pull request 236) | No store apack uses can produce one | A store that aborts for a reason running again cures |
| Parallel regions | The paper's own choice: one path, and composition for what runs side by side | A real fork and join that a coordinator state says badly |
| Anything between systems beyond what there is: joint commits, a durable outbox | Outside the model's stated scope, and nothing waits on it | apack losing a message that mattered |
| A new spelling of a form that exists | Section 4, rule 2 | It replaces the old one in the same change |

## 11. The open pull requests, under this document

| | | Under this document |
|---|---|---|
| 236 | Replay after a write conflict | Not now. Its subject comes back as the `aborted` outcome of [section 5.1](#51-a-commit-ends-one-of-three-ways), where `rollback` is not optional because a definite abort is the precondition |
| 237 | `defineNet` | Yes, with `stateIn` removed in the same change |
| 238 | One `work` key, shorthand holds, key-less answers | Key-less answers, replacing the named form, and the hold with a function entry that `effect` becomes. Not the `work` key: [section 6.2](#62-work-has-one-shape-and-several-contracts) |
| 239 | `givenOf<T>()`, `InferShape`, `state.of`, aliases | `givenOf<T>()` and `InferShape`, as at its head `49f27af`: `givenOf` gives the contract's own symbol, so there is no second marker to normalise and the null-prototype defect of its earlier draft is gone. No aliases, no second builder |
| 240 | The handoff document | Closed. It describes 236 to 239 as the stack being built, and this document cuts them to replacements. The execution plan is the handoff |

Two that are merged, which reviews of this document asked about:

- **227, the circle refused at compile time: kept.** It catches, in the editor, a read whose own handler changes
  what it reads from. Measured by a full build just before and just after its merge, on the repository's
  TypeScript 7: the exemplars' project went from 49,147 instantiations to 50,865, and its own type tests from
  890,821 to 1,323,818, with the largest project's check time 0.30 s to 0.39 s. About 3,400 of its 4,745 lines are
  cases. `graph/circle.ts` is frozen with the rest of `graph/`. Not measured on TypeScript 5.7.
- **235, the router binding: parked and planned.** Pull requests 245 and 246, and step 10 of
  [section 13](#13-sequence-and-gates).

## 12. What was decided

Decisions 1 to 9 were taken on 2026-12-10. Decision 10 was adopted in #265. Decisions 2 and 4 to 7 are what the
four RFCs (pull requests 241 to 244) converged on the same day.
A later review widened decision 4 after finding that refusing a cycle was not enough. Agents of one lineage
wrote the four RFCs. Their agreement still needs independent review.

1. **The configuration is data.** It costs `awaits`, and with it a sequence of work inside one ask, which is written
   as states until declared phases are built. [Section 6.1](#61-the-configuration-is-data) has what the decision finds
   and what follows.
2. **A failed commit closes the system**, for `aborted` and for `unknown`, which stay two kinds in the type. No replay
   is built, and pull request 236 waits. It costs a restart where a retry might have served.
3. **A value is plain data and nothing else:** nothing, a truth, a number, text, a list, and an object of these. A
   `Map`, a `Set`, a `Date`, bytes, an `Error`, a function and an instance of a class are refused in a state's data,
   an event, an ask and an answer. [The count](#what-apack-holds-today) is why: apack keeps no `Map`, `Set` or
   instance in any state's data, and its wire is JSON. It costs apack three dates and one error in data, twelve kinds
   of event with a date and four with a set, two answers, one arm of one type, and the hotkey's `preventDefault`,
   which has no replacement yet. **Taken in two stages.** The rule is on in this package from the second step of
   section 13, which costs apack nothing while it installs `legacy`. It is on for apack only once the three items of
   [section 5.3](#53-data-is-values) are done and each date and set that changes is shown to make no use of it worse.
   That second stage is where the decision may be looked at again, with the evidence.
4. **State data may not hold itself, and a value reached twice is a value, not a cell.** A cycle is refused. An object
   may sit in two places, and an edit through one of them changes that place alone. That is what the data is after it
   has crossed the wire or been read back from rows, where nothing is shared, so it is the meaning that survives a
   restart with nothing added. A graph can be written down with its sharing and its cycles kept, by naming each node;
   that was not chosen, since every read would then rebuild identity that JavaScript gives and rows do not. It changes
   what the draft does today, which is to change both places (`door/draft.ts`). Refusing a cycle alone would not do:
   what is left is a graph with shared nodes, and a draft that finishes from the paths it wrote would leave the other
   place stale. Together they buy a draft that costs what it touches.
5. **A form with no exemplar is removed, by a check.** `effect` goes into `holds`. It costs writing the exemplars
   `follows`, `exit` and `invariants` are owed.
6. **The workspace gates the paper, not apack's move.** apack moves after milestones 1 and 2 and the other steps
   [section 13](#13-sequence-and-gates) puts before it, once what the move measures is written down (pull request 241,
   section 8). An earlier version of this document put the workspace first.
7. **The paper is split into the model and this profile, and re-pinned.** It costs rewriting sections 5.4, 9 and 11,
   and gives up nothing the present evidence could hold anyway.
8. **What leaves waits for the disk, on apack's store too.** [Section
   5.5](#55-what-leaves-waits-for-the-disk-on-apacks-store-too) builds it. It costs an idle step with an output one
   sync, about three milliseconds on the one machine read, and a write with no output nothing. The figure is confirmed
   by a reading on apack's own store when its adapter is written. That reading is where the decision may be looked at
   again, and the bounds are options, so a worse figure changes a number first.
9. **A click reaches the state it was shown, or nothing.** An event and an ask may name a run of an address, the
   binding names the one it was shown, and a handle still names a place. [Section
   5.7](#57-a-click-reaches-the-state-it-was-shown-or-nothing) has the rule. It costs one optional field on two
   inputs, one reader and one claim, and changes the meaning of nothing that exists. Taken 2026-12-10, after the other
   eight.
10. **A kernel holds only what it made.** Capture a frozen snapshot or a refusal at handover. The
    source stays editable. Reuse the last snapshot of an unchanged source in this system while the snapshot is
    strongly reachable. History travels with the execution input so replay sees the same version. Outside data
    must be read in full each time. The stored value is distinct from its source.
    [Section 5.8](#58-a-kernel-holds-only-what-it-made) specifies the contract. Row 18 measures the alternatives.
    The [permission migration](../plans/row-18/identity.md) belongs to apack before its switch to this runtime.

Keep `graph/` frozen except for the hold options and dependencies in [§6.4](#64-what-is-held-finished).
It has a consumer, apack's pack build (`validate-graphs.ts`,
`validate-machine-handlers.ts`). It reads declared tables, removing `awaits` deletes its reader that follows
returns, and what a new form costs it is counted in the ledger of forms. Pull request 242's `step()` from work is
not built: it suspends a function between two commits, which the configuration cannot hold.

## 13. Sequence and gates

The first three go in this order, and the execution plan cuts them into eight pull requests. **One gate is on every
step: no real use gets worse.** No change makes an exemplar or an apack file harder to read: that is an unconditional
stop, with no exception. A use may get longer only when the added lines state a transaction or lifetime boundary that
was implicit before, and the added lines preserve required behaviour, reduce unnecessary coordination, and make
remaining obligations easier to see; the pull request then shows the use before and after and names the boundary in
one line, and if the boundary cannot be named, the step stops and reports it. The plan adds one feature before step 1,
an import on SQLite through the public package and the Vue binding, that every step after it keeps passing: it is the
one place the package, a real store and the binding meet before the workspace of step 9. Step 2 is where a real use is
most at risk of getting worse: a field that held a `Date` holds a number, and an event that carried a `Set` carries a
list. The [delivery changes](../plans/row-18/identity.md) belong to step 8. Review their author cost there.

| | Builds | Its gate |
|---|---|---|
| 1 | **The store runs the step.** [5.1](#51-a-commit-ends-one-of-three-ways) and [5.2](#52-the-simulated-store-fails-every-way-a-store-can): `Store.step` gives `committed`, `aborted` or `unknown`, a throw is `unknown`, both close the system through the gate's `stop` input with one defect from the host, and one outer call of `transact` holds a step, with a call nested inside it for each handler | Appendix A.1, A.2's commit rows and A.10, and pull request 243's 1.1 to 1.3, through the package, on both kernels, on SQLite and on the simulated store failing at every member |
| 2 | **Values are plain and defects are loud.** [5.3](#53-data-is-values) and [5.4](#54-a-defect-is-loud) | Every row of this document's first table passes but the last three, which are steps 4 and 5's. A.6 and A.11 are refused, naming the path. A piece of work that throws is not refused. Before the refusal is on for apack: the three items of 5.3 |
| 3 | **One way to answer.** [6.1](#61-the-configuration-is-data), [6.3](#63-one-form-for-each-thing-meant) and [6.6](#66-a-ledger-of-forms): `awaits`, `onExit` and `effect` go, `done` becomes optional, `forward` is kept as data, what work was given goes into its entry in the same pass over `reference/` and the models that removes `WorkEntry.awaits`, and pull requests 237 to 239 are cut to replacements | The ledger of forms is a step of `npm run check`. One apack file with `async` answers is rewritten declared, held to "no real use gets worse" above |
| 4 | The binding a field at a time, with `Bound.send`. It touches `package/` alone and goes once step 1's first pull request is in, whose failed commit `Bound.send` passes on | Appendix A.3 gives no needless run |
| 5 | The rest of [section 7](#7-milestone-3-locality), the draft after 2 | Each row a claim with a measurement in the check |
| 6 | [6.4](#64-what-is-held-finished), execution rows 19–22 | Open-file rearming and Git owner operations on both kernels, followed by bounded teardown and the [migration checks](../held-finished.md#evidence-for-migration) |
| 7 | The runtime takes `calls`, after 1. Then [section 8](#8-the-dividend)'s first item for one system, once step 3 has removed `awaits` | The package's options are unchanged. A race seeded in an exemplar is found, and replayed from what the failure gave. A run that was not complete says so |
| 8 | apack moves, after 1 to 3, 6, 7, 11, 12, 14 and 15, with its measures written first, with its adapter over elmdb's version 3 ([5.5](#55-what-leaves-waits-for-the-disk-on-apacks-store-too)), and after the key press of [section 6.1](#what-apack-holds-today) has a design. That design is apack's to write, in `@apackdev/sdk/fe`, and has no step here | Prove [apack's permission changes](../plans/row-18/identity.md#migration-checks) through its bus. The three items of 5.3 are done. The adapter passes the testing kit's cases for a store, and the reading of the delay on apack's store is in the adapter's pull request |
| 9 | [6.5](#65-one-application-through-the-package) and [6.7](#67-a-manual-for-someone-building) | The workspace runs from the manual's examples. A seeded race in it is found and replayed |
| 10 | The router binding, on the binding of 4, from pull request 246. After 1 to 3, so that it does not take from them | Its cases pass on a send that returns a promise and a binding that tracks fields. Its use is shown by its cases, which mount a component under a router |
| 11 | [5.5](#55-what-leaves-waits-for-the-disk-on-apacks-store-too), first half, after 1 and before 8: the claim, the crash check, and a store's cases in the testing kit | The crash check fails on a store wired as apack's is today, a `transact` with no watermark, and names the output that left |
| 12 | 5.5, second half, before 8: the host asks for the sync, the bounds, a store that says what it is. All in this package, on the simulated store | The crash check and the sync counts pass under every schedule. No test or exemplar gains a line |
| 13 | [Section 9](#9-the-paper): the paper, version 0.2 | Every "demonstrated" names a program in the published artifact, at one pinned commit |
| 14 | [5.7](#57-a-click-reaches-the-state-it-was-shown-or-nothing): what a component sends names the run it was shown. After 1 and 4 | A click on a state that was stopped and started again at its address reaches nothing, on SQLite through the binding with the sync held. A handle reaches the one there now, as before |
| 15 | [5.8](#58-a-kernel-holds-only-what-it-made), after execution rows 1 to 17 and before step 8. Row 11 covers design only. Building 6.4 and writing the paper do not delay this row | Reuse live snapshots and replay the original history. Detach defaults and handler results, keep forms editable, deliver values and refusals in order and preserve each progress report. Preserve step 5's costs and the cost of a one-field step |

## 14. What was run, what was read, and what was not verified

**Run**, at `5e1a62d`, Node 24.16.0, 2026-12-10:

- the eight programs of appendix A.1 to A.6, A.10 and A.11, each through `package/index.ts`;
- the program of appendix A.12 over `exemplars/*.ts`;
- `npm run check`, 12 steps of 12 passing.

**Run**, at `617422e` and at pull request 260's `846ac1b`, Node 24, 2026-12-11, for section 5.8:

- a program through `package/index.ts` that sends a reactive form's contents and then writes to the form;
- four more at `846ac1b`: one sends a reactive form as it is and reads what the state holds; one sends a revocable
  `Proxy`, revokes it, reads the state and sends again; one sends an event from inside a subscriber and writes to its
  object before its turn; and one has a handler give a reactive object from a module, and then writes to that object;
- the copy as one function beside `core/value.ts`'s `freeze`, on the five values of 5.8's table, two rounds.

**Run**, at apack `1b6afd4107`, TypeScript 5.9.3, 2026-12-10:

- the two programs of appendix A.7 and A.8, over the projects of the pack the app ships, the host, the SDK, the
  renderer and the server. Every definition is in the first two. Tests and the templates a new pack starts from
  are left out;
- `npm run test:unit` in a second checkout of the same commit, with the walk of appendix A.9 in that checkout's
  copy of the kernel: 6,640 tests of the host pool passing and one failing, and the pack pool passing.

**Read and not run:**

- `host/index.ts`, the function that takes an input: no `try` around either call of `store.committed()`;
- `sim/index.ts`: `committed()` never throws;
- `runtime/index.ts`: `admit` scans `begun`, and nothing removes from `begun`;
- `package/vue.ts`: one `shallowRef` for an address; and `legacy`'s `src/mirror.ts` at `6928877`;
- in apack, the encoder a backend and its windows speak through, the three helpers that raise a step with a
  callback and the seven handlers that call one more than once, the switch step's `Predicate` and what makes
  one, and `snapshot-purity.spec.ts`;
- `contract/index.ts`: a `publish` output names addresses and no fields; `Awaits` holds `onValue`, `onFailure` and,
  as its `input`, the awaited function; `forwarding` builds one from the contract's own functions and plain data;
- `reference/index.ts`: the configuration's types, for the census of section 6.1; `launchAnswer` and the launch of
  `run` and `write`, where what the work is given goes to the output and not to the entry;
- `door/index.ts`: a step's scope is handed no `onExit`;
- the paper, design, `core/README.md`, and on `legacy` the settled writes RFC sections 8 and 11,
  `docs/wont-do/generators-take-and-update.md` and `docs/deferred/phases.md`;
- in the `@elmdb/ears` 0.1.0 apack installs, `dist/database.js`: a nested `transact` is a savepoint, a commit
  that fails aborts the unit, and a durable commit whose sync failed is reported as made;
- `runtime/index.ts`: `both` walks `listing`, and nothing removes from `listing`;
- `package/vue.ts`: `Bound.send` is typed `void`; `package/vue-router.ts`: the comment on a synchronous commit;
- in apack and its sibling projects on this machine: no `vue-router` in apack's manifests or lockfile, and no
  import of the router binding anywhere;
- `contract/index.ts`: `WorkFailure.error` is `unknown`; `docs/design.md`: a hold's `acquire` is given `report`;
- in apack, that `validate-graphs.ts` and `validate-machine-handlers.ts` import `@apackdev/state/graph`;
- `runtime/index.ts`: its options have no `calls` and none is passed to the host; `package/index.ts`: its options
  are the runtime's less `clock`; `tools/layers.mjs`: `package` does not see `sim`;
- `@apackdev/orderings`' types: what a run gives back, and `sample`, `replay` and `everyOrder`;
- `door/read.ts`: `Kept` and `Inside`, and the comment on why a list further in is left writable;
  `type-tests/read.ts`: the assertions that a map and a date can be changed;
- `door/draft.ts`: an edit through one place of a value reached twice changes both;
- `core/gate.ts`: `stop` raises no defect, a `stop` below what has left becomes a loss, and a closed gate makes
  nothing of a `lost` at or above what has left; `host/index.ts`: what `close` does;
- pull request 239 at its head `49f27af`: `givenOf` gives the contract's symbol;
- on elmdb's `feat/elmdb-v3`: `last_commit` gives the reading sequence inside a unit; in `apackdev/hardwood`:
  `reader` recovers a poisoned session first.

**Read and not run, for the corrections after this document merged:** `host/index.ts`, where `turn` queues what
a watcher is told while a step runs; `door/forms.ts`, where the list of cleanups drops what each returns, and
`type-tests/forms.ts`, which takes an asynchronous one; `checks/real/sqlite-store.mjs`, which has a watermark and
checkpoints on a timer; and in apack at `1b6afd4107`, where `INSTALL_PACK` and `terminal.RESTART_TERMINAL` are.

**Read and not run, for section 5.6:** `core/gate.ts`, where a held step keeps all its outputs and a dropped one
settles only its askers; `host/index.ts`, where `defect` and `trace` are acted on as a step leaves; `docs/design.md`,
"the kernel undoes a handler that throws", and the step's budget; `conformance/held.ts` and `conformance/drain.ts`,
which already hold an acquire that lands after its state was left; for section 5.7, `Running.run`, `takeEvent` and
`takeAsk` in `core/index.ts`, the handles of `runtime/index.ts` and `package/vue.ts`; and for the budget, `halt`,
`drain` and `refusing` in `core/index.ts` and `reference/index.ts`, with the cases and claims that hold a halted
step's prefix.

**Not verified:**

- the defunctionalization papers and section 6.5 of the Syndicate dissertation, both given by a review of this
  document and neither read;
- that P and Coyote explore by controlling the scheduler under a program, which is said in the summary and in
  H4 from what is generally reported of them: neither was read;
- elmdb's `holds` option is agreed and not built, and that elmdb opens a unit only after a failed session is
  recovered is its author's statement;
- every precedent in section 9 but the last is from memory, and the last could not be confirmed;
- 5.5 was read and not run: no crash was injected, apack's wiring on `legacy` was read in `bus/app.ts` and by a
  search for the frontier's names, version 3's calls were read in its type definitions and its worker was not,
  hardwood's lines were found where its author cited them and none of its tests was run, and the sync timing is
  a reading taken elsewhere;
- the costs are one run each on a machine doing other work, so the figures are loose and the linear shape is not;
- that a builder can be dropped anywhere in 6.2 was not tried;
- the census of 6.1 is of the reference's configuration. The core's holds the same things by other structures and
  was not read for it;
- the count of types does not see a field typed plainly and given something else by a cast, nor anything under
  `unknown` or `any`. The count of values sees both, as far as the unit pools reach: the integration half, the
  native half and the app's own suite were not run with the walk;
- one test of the host pool failed in the scratch checkout, on the linter's list of rules, which the walk does
  not touch. It was not looked into;
- a `.vue` file is not in the count's program. A search finds no definition of a state in one;
- an `answers` table that is not written out where the state is defined is not in the 205;
- which of the 21 handlers fit a two-phase answer is from how many steps each raises, and 14 of them were
  counted and not read. None was rewritten;
- that elmdb's nesting and its two failures behave as its source reads was not run;
- at the original review, 6.4 had no exemplar. The [revised design](../held-finished.md) specifies two.
  Executable evidence belongs to rows 20–22 of the execution plan.
- that a `Date` reaches a window as text is from the encoder. The app was not run to look at one;
- that the types can refuse a field typed as a `Map` or a `Date` was not tried at the door;
- whether the host's queues and the watermark's scan cost anything that matters;
- that `@apackdev/orderings` can drive a system built by the runtime as it drives the bare host was read in `sim/` and
  the library's types by another reader, and not run;
- the 2026-12-11 timings in 5.8 measured one function only. At `846ac1b` an own `__proto__` key and a value
  nested 20,000 deep were accepted, and an object from another realm was refused. Repeat these in row 18.

**Update, 2026-12-17.** The [row 18 audit](../plans/row-18/audit.md) separates observations on `4d5a51db`
and apack `1b6afd41` from the adopted behaviour. It supersedes the earlier counts for 5.8.
The [implementation report](../plans/row-18/measurements.md) covers replay, repeated handovers and retention
on running systems. apack must verify its request permissions through the real bus before it migrates.

## Appendix A: the programs

Each is saved in a folder beside `package/` in a checkout of `5e1a62d` and run with `node`. Types are loose where
they do not matter to what is shown.

### A.1. A commit that throws on a step nobody awaits

```ts
import { system, state } from '../package/index.ts'
const events: string[] = []
process.on('unhandledRejection', (e) => events.push('unhandledRejection: ' + (e as Error).message))
let commits = 0, calls = 0, failAt = -1, dirty = false
const store = {
  watermark: false,
  unit: (run: () => unknown) => { dirty = true; return run() },
  committed: () => {
    if (++calls === failAt) throw new Error('disk full at COMMIT')
    if (dirty) { dirty = false; commits++ }
    return commits
  },
  durable: () => commits,
  watch: () => () => {},
}
const defects: string[] = []
let closedWhy: unknown = 'not closed'
const sys = system({ store, onDefect: (d: { message: string }) => void defects.push(d.message) } as never)
sys.onClose?.((why: unknown) => { closedWhy = why ?? 'closed' })
let release!: (v: number) => void
const s = sys.start('s', state<{ data: { n: number } }, { type: 'INC' }, { GET: { answer: number } }>()({
  data: { n: 0 },
  on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  answers: {
    GET: (_a: unknown, { awaits }: any) =>
      awaits(() => new Promise<number>((r) => { release = r }),
        (v: number) => { events.push('then ran with ' + v); return v + 1 }),
  } as never,
}))
let outcome: unknown = 'pending'
const asked = sys.ask(s, 'GET' as never) as unknown as Promise<unknown>
asked.then((o) => { outcome = o }, () => { outcome = 'rejected' })
await new Promise((r) => setTimeout(r, 20))
failAt = calls + 2 // the settling step reads the commit number first, then ends the transaction
release(41)
await new Promise((r) => setTimeout(r, 50))
let next: unknown
try { await sys.send(s, { type: 'INC' }); next = 'accepted' } catch { next = 'rejected' }
console.log({ askOutcome: outcome, events, defects, closedWhy, nextSend: next })
process.exit(0)
```

Gave: `askOutcome: 'pending'`, `events: ['then ran with 41', 'unhandledRejection: disk full at COMMIT']`,
`defects: []`, `closedWhy: 'not closed'`, `nextSend: 'accepted'`.

### A.2. A commit that throws on an awaited send, a `Map`, and a silent defect

```ts
import { system, state } from '../package/index.ts'
{
  let commits = 0, calls = 0, failAt = -1, dirty = false
  const store = {
    watermark: false,
    unit: (run: () => unknown) => { dirty = true; return run() },
    committed: () => {
      if (++calls === failAt) throw new Error('disk full at COMMIT')
      if (dirty) { dirty = false; commits++ }
      return commits
    },
    durable: () => commits,
    watch: () => () => {},
  }
  const defects: string[] = []
  let closed = false
  const sys = system({ store, onDefect: (d: { message: string }) => void defects.push(d.message) } as never)
  sys.onClose?.(() => { closed = true })
  const s = sys.start('c', state<{ data: { n: number } }, { type: 'INC' }>()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  }))
  await sys.send(s, { type: 'INC' })
  failAt = calls + 2 // a step reads the commit number first, then ends the transaction
  let threw: unknown
  try { await sys.send(s, { type: 'INC' }) } catch (e) { threw = (e as Error).message }
  let third = 'accepted'
  try { await sys.send(s, { type: 'INC' }) } catch { third = 'rejected' }
  console.log('commit', { threw, defects, closed, third })
}
{
  const sys = system({ onDefect: () => {} } as never)
  type Shape = { data: { counts: Map<string, number>; n: number } }
  const s = sys.start('m', state<Shape, { type: 'THROWS' } | { type: 'EDITS' }>()({
    data: { counts: new Map([['x', 1]]), n: 0 },
    on: {
      THROWS: (_e, { data }) => { data.counts.set('x', 2); throw new Error('roll back') },
      EDITS: () => ({ data: (draft) => { draft.counts.set('x', 3); draft.n = 1 } }),
    },
  }))
  const before = sys.read(s) as any
  await sys.send(s, { type: 'THROWS' })
  console.log('map, handler threw', { snapshotTakenBefore: before.data.counts.get('x') })
  await sys.send(s, { type: 'EDITS' })
  console.log('map, by draft', { snapshotTakenBefore: [before.data.counts.get('x'), before.data.n] })
}
{
  const sys = system()
  const s = sys.start('d', state<{ data: {} }, { type: 'BOOM' }>()({
    data: {},
    on: { BOOM: () => { throw new Error('a real defect') } },
  }))
  let outcome = 'resolved'
  try { await sys.send(s, { type: 'BOOM' }) } catch { outcome = 'rejected' }
  console.log('defect, no sink', outcome)
}
process.exit(0)
```

Gave: `threw: 'disk full at COMMIT'`, `defects: []`, `closed: false`, `third: 'accepted'`; then
`snapshotTakenBefore: 2`; then `snapshotTakenBefore: [3, 0]`; then `resolved`, with nothing else printed.

### A.3. A component that reads one field

```ts
import { createApp, effectScope, nextTick, watchEffect } from 'vue'
import { system, state } from '../package/index.ts'
import { vueBinding } from '../package/vue.ts'
const s = state<{ data: { a: number; b: number; list: number[] } }, { type: 'B' }>()({
  data: { a: 0, b: 0, list: [1, 2, 3] },
  on: { B: (_e, { data }) => ({ data: { b: data.b + 1 } }) },
})
const sys = system()
sys.start('s', s)
const binding = vueBinding<{ s: typeof s }>()
const app = createApp({ render: () => null })
binding.provide(app, sys)
let readsA = 0, readsList = 0
app.runWithContext(() => effectScope().run(() => {
  const bound = binding.useState('s')
  watchEffect(() => { void bound.state.value.data.a; readsA++ })
  watchEffect(() => { void bound.state.value.data.list; readsList++ })
}))
await nextTick()
for (let i = 0; i < 5; i++) { await sys.send(sys.at('s') as never, { type: 'B' } as never); await nextTick() }
console.log({ readsA, readsList })
process.exit(0)
```

Gave: `{ readsA: 6, readsList: 6 }`.

### A.4. One event beside roots it does not touch

```ts
import { system, state } from '../package/index.ts'
const counter = state<{ data: { n: number } }, { type: 'INC' }>()({
  data: { n: 0 },
  on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
})
const time = async (live: number, dead: number) => {
  const sys = system()
  const target = sys.start('target', counter)
  for (let i = 0; i < live; i++) sys.start(`live${i}`, counter)
  for (let i = 0; i < dead; i++) sys.stop(sys.start(`dead${i}`, counter))
  for (let i = 0; i < 200; i++) await sys.send(target, { type: 'INC' })
  const t0 = process.hrtime.bigint()
  for (let i = 0; i < 2000; i++) await sys.send(target, { type: 'INC' })
  return (Number(process.hrtime.bigint() - t0) / 1000 / 2000).toFixed(1)
}
for (const [live, dead] of [[0, 0], [1000, 0], [10000, 0], [0, 1000], [0, 10000], [10000, 10000]]) {
  console.log(live, dead, await time(live, dead), 'us per send')
}
process.exit(0)
```

### A.5. One nested edit beside data it does not touch

```ts
import { system, state } from '../package/index.ts'
type Shape = { data: { big: { id: number; tags: string[] }[]; small: { inner: { n: number } }; top: number } }
type Events = { type: 'ROOT' } | { type: 'NESTED' } | { type: 'PLAIN' }
for (const size of [0, 1000, 10000, 100000]) {
  const sys = system()
  const h = sys.start('s', state<Shape, Events>()({
    data: {
      big: Array.from({ length: size }, (_, id) => ({ id, tags: ['a', 'b'] })),
      small: { inner: { n: 0 } },
      top: 0,
    },
    on: {
      ROOT: () => ({ data: (d) => { d.top += 1 } }),
      NESTED: () => ({ data: (d) => { d.small.inner.n += 1 } }),
      PLAIN: (_e, { data }) => ({ data: { small: { inner: { n: data.small.inner.n + 1 } } } }),
    },
  }))
  const run = async (type: Events['type']) => {
    for (let i = 0; i < 50; i++) await sys.send(h, { type })
    const t0 = process.hrtime.bigint()
    for (let i = 0; i < 300; i++) await sys.send(h, { type })
    return (Number(process.hrtime.bigint() - t0) / 1000 / 300).toFixed(1)
  }
  console.log(size, 'root', await run('ROOT'), 'nested', await run('NESTED'), 'plain', await run('PLAIN'), 'us')
}
process.exit(0)
```

### A.6. A function and an instance of a class, kept as data

```ts
import { system, state } from '../package/index.ts'
const defects: string[] = []
const sys = system({ onDefect: (d: { message: string }) => void defects.push(d.message) } as never)
class Thing {
  #n = 1
  get n() { return this.#n }
}
type Shape = { data: { fn: (() => number) | null; thing: Thing | null } }
const s = sys.start('s', state<Shape, { type: 'SET'; fn: () => number; thing: Thing }>()({
  data: { fn: null, thing: null },
  on: { SET: (e) => ({ data: { fn: e.fn, thing: e.thing } }) },
}))
await sys.send(s, { type: 'SET', fn: () => 42, thing: new Thing() })
const v = sys.read(s) as any
console.log({ fnInData: typeof v.data.fn, called: v.data.fn?.(), thing: v.data.thing?.constructor.name, defects })
process.exit(0)
```

Gave: `{ fnInData: 'function', called: 42, thing: 'Thing', defects: [] }`.

### A.7. What apack's states hold

Not through the package: this reads apack with its own type checker. Each call that gives a `State` of
`@apackdev/state` is a definition, and the types it was given are walked for what is not data.

```js
// Every state apack defines, found by the type checker, and what its data, events and asks hold that is not data.
// Run from anywhere: node census.mjs <the monorepo> <a tsconfig, relative to it>...
import { createRequire } from 'node:module'
import path from 'node:path'
const [ROOT, ...projects] = process.argv.slice(2)
const ts = createRequire(path.join(ROOT, 'package.json'))('typescript')
const F = ts.TypeFlags
const BUILTIN = new Set(
  ('Map Set WeakMap WeakSet ReadonlyMap ReadonlySet Date RegExp Promise Error ArrayBuffer SharedArrayBuffer DataView ' +
    'Uint8Array Uint8ClampedArray Int8Array Uint16Array Int16Array Uint32Array Int32Array Float32Array Float64Array ' +
    'BigInt64Array BigUint64Array AbortController AbortSignal URL Blob File WeakRef Buffer').split(' '),
)
const WRAPPERS = /^(Object|__type|Record|Readonly|Partial|Pick|Omit|Required)$/
const PRIMITIVE =
  F.StringLike | F.NumberLike | F.BooleanLike | F.BigIntLike | F.Null | F.Undefined | F.Void | F.Never | F.EnumLike
const fromState = (file) => /node_modules\/@apackdev\/state\//.test(file)
const states = []
const sites = new Set()

for (const project of projects) {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)) } }
  const parsed = ts.getParsedCommandLineOfConfigFile(path.join(ROOT, project), { incremental: false }, host)
  const rootNames = parsed.fileNames.filter((file) => !file.endsWith('.vue'))
  const program = ts.createProgram({ rootNames, options: parsed.options })
  const checker = program.getTypeChecker()

  const classify = (type, where, out, seen, depth) => {
    if (depth > 12) return
    const flags = type.flags
    if (flags & F.Any) return void out.push({ where, kind: 'any' })
    if (flags & F.Unknown) return void out.push({ where, kind: 'unknown' })
    if (flags & PRIMITIVE) return
    if (type.isUnionOrIntersection()) return void type.types.forEach((one) => classify(one, where, out, seen, depth))
    if (!(flags & F.Object)) return void out.push({ where, kind: 'other', text: checker.typeToString(type) })
    if (seen.has(type)) return
    seen.add(type)
    const text = checker.typeToString(type).slice(0, 90)
    if (type.getCallSignatures().length + type.getConstructSignatures().length > 0) {
      return void out.push({ where, kind: 'function', text })
    }
    const args = () => checker.getTypeArguments(type) ?? []
    const symbol = type.getSymbol()
    const name = symbol?.name
    if (checker.isArrayType(type) || checker.isTupleType(type) || name === 'ReadonlyArray') {
      return void args().forEach((arg) => classify(arg, `${where}[]`, out, seen, depth + 1))
    }
    if (name !== undefined && BUILTIN.has(name)) {
      out.push({ where, kind: name.replace('Readonly', ''), text })
      return void args().forEach((arg) => classify(arg, `${where}<>`, out, seen, depth + 1))
    }
    const declared = symbol?.declarations ?? []
    if (declared.some((d) => ts.isClassDeclaration(d) || ts.isClassExpression(d))) {
      return void out.push({ where, kind: 'class instance', text })
    }
    const ofPlatform = declared.some((d) => program.isSourceFileDefaultLibrary(d.getSourceFile()))
    if (ofPlatform && !WRAPPERS.test(name ?? '')) return void out.push({ where, kind: 'platform object', text })
    for (const index of checker.getIndexInfosOfType(type)) classify(index.type, `${where}[key]`, out, seen, depth + 1)
    for (const member of type.getProperties()) {
      classify(checker.getTypeOfSymbol(member), `${where}.${member.name}`, out, seen, depth + 1)
    }
  }
  const member = (type, name) => {
    const symbol = type.getProperty(name)
    return symbol === undefined ? undefined : checker.getNonNullableType(checker.getTypeOfSymbol(symbol))
  }
  const shapeData = (shape, at, record, depth = 0) => {
    if (depth > 8) return
    for (const field of member(shape, 'data')?.getProperties() ?? []) {
      record.fields += 1
      classify(checker.getTypeOfSymbol(field), `data${at}.${field.name}`, record.data, new Set(), 0)
    }
    for (const child of member(shape, 'states')?.getProperties() ?? []) {
      record.nested += 1
      shapeData(checker.getTypeOfSymbol(child), `${at}/${child.name}`, record, depth + 1)
    }
  }
  const visit = (node, file) => {
    ts.forEachChild(node, (child) => visit(child, file))
    if (!ts.isCallExpression(node)) return
    const made = checker.getResolvedSignature(node)?.declaration?.getSourceFile().fileName
    if (made === undefined || !fromState(made)) return
    const type = checker.getTypeAtLocation(node)
    const symbol = type.getSymbol()
    if (symbol?.name !== 'State' || !symbol.declarations?.some((d) => fromState(d.getSourceFile().fileName))) return
    const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1
    const site = `${path.relative(ROOT, file.fileName)}:${line}`
    if (sites.has(site)) return
    sites.add(site)
    const [shape, events, asks] = checker.getTypeArguments(type)
    const record = { site, fields: 0, nested: 1, data: [], events: [], eventTypes: [], asks: [], askNames: 0 }
    shapeData(shape, '', record)
    const kinds = [['event', events]]
    for (const own of ['internal', 'reports']) kinds.push([`${own} event`, member(shape, own)])
    for (const [label, union] of kinds) {
      for (const one of union === undefined ? [] : union.isUnion() ? union.types : [union]) {
        const named = one.getProperty('type')
        const name = named === undefined ? '?' : checker.typeToString(checker.getTypeOfSymbol(named))
        const found = []
        classify(one, `${label} ${name}`, found, new Set(), 0)
        record.events.push(...found)
        record.eventTypes.push({ label, name, kinds: [...new Set(found.map((f) => f.kind))] })
      }
    }
    for (const ask of asks?.getProperties() ?? []) {
      record.askNames += 1
      for (const part of ['args', 'answer', 'progress']) {
        const type = member(checker.getTypeOfSymbol(ask), part)
        if (type) classify(type, `ask ${ask.name}.${part}`, record.asks, new Set(), 0)
      }
    }
    states.push(record)
  }
  for (const file of program.getSourceFiles()) {
    const relative = path.relative(ROOT, file.fileName)
    if (file.isDeclarationFile || /node_modules|(^|\/)tests?\/|\.spec\.ts$|templates\//.test(relative)) continue
    visit(file, file)
  }
}

const LOOSE = ['unknown', 'any']
const sum = (of) => states.reduce((total, state) => total + of(state), 0)
console.log(`definitions ${states.length}, states ${sum((s) => s.nested)}, data fields ${sum((s) => s.fields)}`)
console.log(`definitions with no data: ${states.filter((s) => s.fields === 0).length}`)
for (const label of ['event', 'internal event', 'reports event']) {
  const all = states.flatMap((state) => state.eventTypes.filter((one) => one.label === label))
  const holding = (kind) => all.filter((one) => one.kinds.includes(kind)).length
  const held = ['function', 'Date', 'Set'].map((kind) => `${kind} ${holding(kind)}`).join(', ')
  console.log(`${label}s: ${all.length}; holding a ${held}`)
}
console.log(`asks: ${sum((s) => s.askNames)}`)
for (const part of ['data', 'events', 'asks']) {
  const kinds = {}
  for (const state of states) {
    for (const kind of new Set(state[part].map((found) => found.kind))) {
      const places = state[part].filter((found) => found.kind === kind).length
      kinds[kind] = { places: (kinds[kind]?.places ?? 0) + places, definitions: (kinds[kind]?.definitions ?? 0) + 1 }
    }
  }
  console.log(part, JSON.stringify(kinds))
}
for (const state of states) {
  for (const part of ['data', 'events', 'asks']) {
    for (const found of state[part]) {
      if (LOOSE.includes(found.kind)) continue
      console.log(`  ${state.site} | ${found.where} | ${found.kind} | ${found.text ?? ''}`)
    }
  }
}
```

Run as `node census.mjs <apack> packages/default-setup/tsconfig.json packages/apack-host/tsconfig.json
packages/apack-sdk/tsconfig.json packages/renderer/tsconfig.app.json packages/server/tsconfig.json`, it gave these
nine lines and then 60 more, one for each place that is a function, a `Date`, a `Set` or an `Error`. Here and in
A.8 a line cut to the page's width ends in three dots:

```text
definitions 66, states 181, data fields 505
definitions with no data: 14
events: 936; holding a function 5, Date 8, Set 4
internal events: 50; holding a function 21, Date 0, Set 0
reports events: 133; holding a function 0, Date 4, Set 0
asks: 307
data {"unknown":{"places":104,"definitions":16},"any":{"places":24,"definitions":13},"Date":{"places":3,"definition...
events {"Date":{"places":12,"definitions":6},"unknown":{"places":102,"definitions":27},"Set":{"places":4,"definitio...
asks {"any":{"places":20,"definitions":7},"Date":{"places":2,"definitions":2},"unknown":{"places":65,"definitions":...
```

### A.8. What apack keeps beside a state

The same way, over the first two projects: what a file that defines a state keeps in a variable a handler can
change, each raise of a step that carries a callback, and each `answers` handler that returns a promise.

```js
// What the files that define apack's states keep beside them: a variable a handler can change that is not state data.
// Counted at module scope and in a function that makes a state. Run: node beside.mjs <the monorepo> <a tsconfig>...
import { createRequire } from 'node:module'
import path from 'node:path'
const [ROOT, ...projects] = process.argv.slice(2)
const ts = createRequire(path.join(ROOT, 'package.json'))('typescript')
const fromState = (file) => /node_modules\/@apackdev\/state\//.test(file)
const COLLECTION = /^(Map|Set|WeakMap|WeakSet)$/
const found = []
const hops = []
const answers = []
const seen = new Set()

for (const project of projects) {
  const host = { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)) } }
  const parsed = ts.getParsedCommandLineOfConfigFile(path.join(ROOT, project), { incremental: false }, host)
  const rootNames = parsed.fileNames.filter((file) => !file.endsWith('.vue'))
  const program = ts.createProgram({ rootNames, options: parsed.options })
  const checker = program.getTypeChecker()
  const makesState = (node) => {
    if (!ts.isCallExpression(node)) return false
    const made = checker.getResolvedSignature(node)?.declaration?.getSourceFile().fileName
    if (made === undefined || !fromState(made)) return false
    const symbol = checker.getTypeAtLocation(node).getSymbol()
    return symbol?.name === 'State' && symbol.declarations.some((d) => fromState(d.getSourceFile().fileName))
  }
  const inDefinition = (node) => {
    for (let up = node.parent; up !== undefined; up = up.parent) if (makesState(up)) return true
    return false
  }
  const holds = (type) => {
    const text = checker.typeToString(type)
    if (/=>|\(\) *=>|Function/.test(text)) return 'functions'
    if (/Promise</.test(text)) return 'promises'
    if (/AbortController|Timeout|Timer|Watcher|Controller|Handle\b/.test(text)) return 'handles'
    return 'data'
  }
  const scopeStatements = (scope) => (ts.isSourceFile(scope) ? scope.statements : scope.body?.statements ?? [])
  for (const file of program.getSourceFiles()) {
    const relative = path.relative(ROOT, file.fileName)
    if (file.isDeclarationFile || /node_modules|(^|\/)tests?\/|\.spec\.ts$|templates\//.test(relative)) continue
    if (seen.has(relative)) continue
    const scopes = new Set()
    const visit = (node) => {
      if (makesState(node)) {
        for (let up = node.parent; up !== undefined; up = up.parent) {
          if (ts.isSourceFile(up) || (ts.isFunctionLike(up) && up.body && ts.isBlock(up.body))) scopes.add(up)
        }
      }
      if (ts.isPropertyAssignment(node) && node.name.getText() === 'answers' && inDefinition(node)) {
        const table = node.initializer
        for (const one of ts.isObjectLiteralExpression(table) ? table.properties : []) {
          const returns = checker.getTypeAtLocation(one.name ?? one).getCallSignatures()[0]?.getReturnType()
          const waits = returns !== undefined && /^Promise</.test(checker.typeToString(returns))
          answers.push({ file: relative, waits })
        }
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const name = node.expression.text
        if (name === 'dispatchStep' || name === 'commitInStep') {
          let up = node.parent
          let owner
          for (; up !== undefined; up = up.parent) {
            if (ts.isFunctionLike(up)) owner = up
            if (ts.isPropertyAssignment(up) && owner !== undefined && ts.isObjectLiteralExpression(up.parent)) break
            if (ts.isFunctionDeclaration(up)) break
          }
          const label = up !== undefined && up.name ? up.name.getText() : '(anonymous)'
          const line = owner ? file.getLineAndCharacterOfPosition(owner.pos).line : 0
          hops.push({ file: relative, name, owner: `${label}@${line}` })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(file)
    if (scopes.size === 0) continue
    seen.add(relative)
    for (const scope of scopes) {
      for (const statement of scopeStatements(scope)) {
        if (!ts.isVariableStatement(statement)) continue
        const isLet = (statement.declarationList.flags & ts.NodeFlags.Let) !== 0
        for (const declaration of statement.declarationList.declarations) {
          const type = checker.getTypeAtLocation(declaration.name)
          const name = type.getSymbol()?.name ?? ''
          const collection = COLLECTION.test(name)
          if (!isLet && !collection) continue
          const where = ts.isSourceFile(scope) ? 'module' : 'factory'
          const line = file.getLineAndCharacterOfPosition(declaration.getStart()).line + 1
          const kind = collection ? `${name} of ${holds(type)}` : `let ${holds(type)}`
          const text = `${declaration.name.getText()}: ${checker.typeToString(type)}`
          found.push({ site: `${relative}:${line}`, where, kind, text })
        }
      }
    }
  }
}
const tally = (items, key) => {
  const counts = {}
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1
  return counts
}
const withSome = new Set(found.map((f) => f.site.split(':')[0])).size
console.log(`files that define a state: ${seen.size}; with something beside it: ${withSome}`)
console.log('kept beside, by kind:', JSON.stringify(tally(found, (f) => f.kind)))
console.log('by scope:', JSON.stringify(tally(found, (f) => f.where)))
for (const one of found) console.log(`  ${one.site} | ${one.where} | ${one.text.slice(0, 100)}`)
const byFile = tally(hops, (h) => `${h.file.replace(/^packages\/|src\/features\//g, '')} ${h.name}`)
console.log(`steps raised to carry a callback: ${hops.length} calls;`, JSON.stringify(byFile))
const perOwner = tally(hops, (h) => `${h.file} ${h.owner}`)
console.log('calls per enclosing handler or helper:', JSON.stringify(tally(Object.values(perOwner), (n) => n)))
for (const [owner, count] of Object.entries(perOwner)) if (count > 1) console.log(`  ${count} in ${owner}`)
const waiting = answers.filter((one) => one.waits)
const files = new Set(waiting.map((one) => one.file)).size
console.log(`answers handlers: ${answers.length}; returning a promise: ${waiting.length}, in ${files} files`)
console.log('  by file:', JSON.stringify(tally(waiting, (one) => one.file.replace(/^packages\/|src\/features\//g, ''))))
```

It gave, with the 17 variables' own lines left out:

```text
files that define a state: 55; with something beside it: 9
kept beside, by kind: {"let data":7,"Map of handles":2,"Map of data":2,"let functions":1,"Map of promises":2,"Set o...
by scope: {"module":14,"factory":3}
steps raised to carry a callback: 36 calls; {"default-setup/code/be/features/terminal.ts dispatchStep":12,"default-...
calls per enclosing handler or helper: {"1":14,"2":3,"3":3,"7":1}
  3 in packages/default-setup/src/features/code/be/features/terminal.ts restartTerminalOnce@565
  2 in packages/default-setup/src/features/code/be/features/terminal.ts 'terminal.CREATE_TERMINAL'@1327
  3 in packages/apack-host/src/features/packs/be/system.ts INSTALL_PACK@566
  3 in packages/apack-host/src/features/packs/be/system.ts REPLACE_PACK@638
  2 in packages/apack-host/src/features/packs/be/system.ts UPDATE_APP_PACK@786
  2 in packages/apack-host/src/features/packs/be/system.ts UPDATE_PACK@846
  7 in packages/apack-host/src/features/packs/be/system.ts TOGGLE_PACK_ENABLED@914
answers handlers: 205; returning a promise: 124, in 11 files
  by file: {"default-setup/code/be/services/open-file-watcher.ts":1,"default-setup/code/be/features/github.ts":1,"d...
```

### A.9. What apack's states held while its suites ran

A walk added to `dist/kernel.js` of `@apackdev/state` in a second checkout of apack, and nowhere else. It reports
each place, once, where a value is not plain data. Some lines are broken here to fit the page.

```js
// ---- census walk (scratch instrumentation): reports what is not plain data in a state's data, events,
// asks and answers
const __walk = (() => {
    const out = (typeof process !== 'undefined' && process.env && process.env.APACK_WALK_OUT) || undefined;
    if (!out) return { walk: () => { }, note: () => { } };
    let fs;
    const load = import('node:fs').then((m) => { fs = m; flush(); }).catch(() => { });
    const queue = [];
    const flush = () => { if (fs && queue.length) { try { fs.appendFileSync(out, queue.splice(0).join(''));
        } catch { } } };
    const told = new Set();
    const clean = new WeakSet();
    const counts = { items: 0, walks: 0, objects: 0 };
    const refs = new Set();
    const keyOf = (key) => (/\d/.test(key) || key.length > 28 ? '[key]' : '.' + key);
    const kindOf = (value) => {
        if (typeof value === 'function') return 'function';
        if (typeof value === 'symbol') return 'symbol';
        if (typeof value === 'bigint') return 'bigint';
        const proto = Object.getPrototypeOf(value);
        return (proto && proto.constructor && proto.constructor.name) || 'object without a name';
    };
    const visit = (value, ref, what, path, depth) => {
        if (value === null || value === undefined) return;
        const type = typeof value;
        if (type === 'string' || type === 'boolean') return;
        if (type === 'number') { if (!Number.isFinite(value)) say(ref, what, path, 'number not finite'); return; }
        if (type !== 'object') return say(ref, what, path, kindOf(value));
        if (clean.has(value)) return;
        counts.objects++;
        const array = Array.isArray(value);
        const proto = Object.getPrototypeOf(value);
        if (!array && proto !== Object.prototype && proto !== null) return say(ref, what, path, kindOf(value));
        if (depth > 40) return say(ref, what, path, 'deeper than 40');
        const before = told.size;
        if (array) { for (const inner of value) visit(inner, ref, what, path + '[]', depth + 1); }
        else {
            for (const key of Object.keys(value)) {
                const described = Object.getOwnPropertyDescriptor(value, key);
                if (described && (described.get || described.set)) { say(ref, what, path + keyOf(key), 'getter');
                    continue; }
                visit(value[key], ref, what, path + keyOf(key), depth + 1);
            }
            if (Object.getOwnPropertySymbols(value).length) say(ref, what, path, 'key that is a symbol');
        }
        if (Object.isFrozen(value) && told.size === before) clean.add(value);
    };
    const say = (ref, what, path, kind) => {
        const line = JSON.stringify({ ref: String(ref).replace(/[0-9a-f]{8}-[0-9a-f-]{20,}|\d{3,}/g, '#'), what,
            path, kind });
        if (told.has(line)) return;
        told.add(line);
        queue.push(line + '\n');
        flush();
    };
    if (typeof process !== 'undefined' && process.on) {
        process.on('exit', () => {
            queue.push(JSON.stringify({ summary: true, pid: process.pid, ...counts, refs: refs.size,
                told: told.size }) + '\n');
            flush();
        });
    }
    return {
        walk: (value, ref, what) => { counts.walks++; try { visit(value, ref, what, '', 0); } catch { } },
        note: (ref) => { counts.items++;
            if (ref !== undefined) refs.add(String(ref).replace(/[0-9a-f]{8}-[0-9a-f-]{20,}|\d{3,}/g, '#')); },
    };
})();

// in place of the head of `handle`, which becomes `__handle`:
    const handle = (item) => {
        const __ref = item.ref ?? item.of?.top?.ref ?? item.of?.ref ?? item.to;
        __walk.note(__ref);
        if (item.kind === 'event') __walk.walk(item.event, __ref,
            `event ${item.own ? '(own) ' : ''}${item.event?.type}`);
        else for (const __key of ['args', 'value', 'input', 'outcome', 'update', 'progress']) {
            if (item[__key] !== undefined && typeof item[__key] === 'object') __walk.walk(item[__key], __ref,
                `${item.kind} ${item.name ?? ''} ${__key}`);
        }
        try { return __handle(item); }
        finally { for (const [__at, __top] of running) __walk.walk(__top.data, __at, 'data'); }
    };

// and before an answer leaves:
        __walk.walk(outcome, asked.ref, `answer ${asked.name}`);
```

With `APACK_WALK_OUT` naming a file, `npm run test:unit` gave 457 processes that handled 16,870 things between
them, walked 154,199 values and looked into 114,664 objects. 34 processes reported something, in 37 places:

```text
29 event / function        3 event / Date        1 data / function        1 data / Date
 1 data / Error            1 result / Error      1 done / Error
```

The `result` is the brain's own data reported to what started it, so it is the same `Error` seen twice.

### A.10. A step that is two transactions

```ts
import { system, state } from '../package/index.ts'
const log: string[] = []
const transact = (run: () => unknown) => {
  log.push('begin')
  try { return run() } finally { log.push('commit') }
}
const sys = system({ transact, onDefect: (d: { message: string }) => log.push('defect ' + d.message) } as never)
const s = sys.start('s', state<{ data: { n: number }; internal: { type: 'INNER' } }, { type: 'EV' }>()({
  data: { n: 0 },
  on: { EV: (_e, { data, raise }) => { log.push('EV'); raise({ type: 'INNER' }); return { data: { n: data.n + 1 } } } },
  internal: { INNER: (_e, { data }) => { log.push('INNER'); return { data: { n: data.n + 1 } } } },
} as never))
await sys.settled?.()
log.length = 0
await sys.send(s, { type: 'EV' })
console.log(log.join(', '))
process.exit(0)
```

Gave: `begin, EV, commit, begin, INNER, commit`.

### A.11. A draft that changes a `Map` and publishes nothing

```ts
import { system, state } from '../package/index.ts'
const defects: string[] = []
const sys = system({ onDefect: (d: { message: string }) => void defects.push(d.message) } as never)
const s = sys.start('s', state<{ data: { counts: Map<string, number>; n: number } }, { type: 'KEPT' }>()({
  data: { counts: new Map([['x', 1]]), n: 0 },
  on: { KEPT: () => ({ data: (draft: { counts: Map<string, number> }) => { draft.counts.set('x', 2) } }) },
} as never))
const first = sys.read(s) as { data: { counts: Map<string, number> } }
await sys.send(s, { type: 'KEPT' })
console.log({ earlierReads: first.data.counts.get('x'), sameSnapshot: sys.read(s) === first, defects })
process.exit(0)
```

Gave: `{ earlierReads: 2, sameSnapshot: true, defects: [] }`.

### A.12. What the exemplars declare

```js
// Counts each form of the door by declaration: a key of the form's name in an object handed straight to a call,
// or in a state under `states`. `forward`, `awaits` and `effect` are also counted where they are called.
import { createRequire } from 'node:module'
import { readdirSync, readFileSync } from 'node:fs'
const ts = createRequire(`${process.cwd()}/`)('typescript')
const dir = process.argv[2]
const forms = [
  'on', 'internal', 'answers', 'entered', 'exit', 'holds', 'loads', 'follows', 'run', 'write',
  'calls', 'arms', 'postpones', 'starts', 'invariants', 'effect', 'forward', 'awaits',
]
const called = ['forward', 'awaits', 'effect']
const hits = Object.fromEntries(forms.map((form) => [form, []]))
const isKey = (node) =>
  (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isMethodDeclaration(node)) &&
  ts.isIdentifier(node.name)
for (const file of readdirSync(dir).filter((name) => name.endsWith('.ts'))) {
  const src = ts.createSourceFile(file, readFileSync(`${dir}/${file}`, 'utf8'), ts.ScriptTarget.Latest, true)
  const at = (node) => `${file}:${src.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  const visit = (node) => {
    if (isKey(node) && forms.includes(node.name.text)) {
      const lit = node.parent
      const handed = ts.isCallExpression(lit.parent) && lit.parent.arguments.includes(lit)
      const table = ts.isPropertyAssignment(lit.parent) ? lit.parent.parent.parent : undefined
      const nested = table !== undefined && ts.isPropertyAssignment(table) && table.name.getText() === 'states'
      if (handed || nested) hits[node.name.text].push(at(node))
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && called.includes(node.expression.text)) {
      hits[node.expression.text].push(`${at(node)} (call)`)
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
}
for (const form of forms) console.log(form.padEnd(11), String(hits[form].length).padStart(2), hits[form].join(' '))
```

Run from a directory whose `node_modules` has a `typescript` with the compiler's API, as
`node forms.mjs <path to exemplars>`. It gave the table of [section 2](#what-the-exemplars-use).
