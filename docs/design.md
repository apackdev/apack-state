# Design

What the kernel is. [claims.md](claims.md) is everything it says of itself that could be false, and what holds each.
[The paper](paper/state-system-programming.md) is the model it implements.

This was written from three documents and from no code: the paper, and on the `legacy` branch `docs/guarantees.md` and
the settled writes RFC (`docs/rfcs/settled-writes.md`, sections 2, 4, 5 and 11). Where it goes past them it says so,
under [Open](#open).

## Three rules

1. **A step is a function.** It takes the configuration and one input, and gives back a new configuration and a list
   of outputs. Nothing outside the kernel happens while it runs.
2. **Everything outside is declared on a state and reconciled by the kernel.** After a step, the kernel starts what
   the new configuration asks for, and stops and waits for what it no longer does.
3. **Work is a function.** A value in, a value out. It does not reach its state.

## The parts

| Part | Is | May see |
|---|---|---|
| The kernel | The step, reconciliation and the gate, as functions over plain data | Nothing: no promise, timer, clock, random number or store |
| The reference | The same contract as the simplest program that meets it | Nothing |
| The host | The loop that drives a kernel over a store, a clock and what is outside, each handed to it as a port | The contract |
| The simulated ports | A store that confirms late or loses a commit, a clock, and work that lands when a schedule says | The contract and the host |
| The runtime | The host on a real store, clock and transport | The kernel, and the host |

Each part is a TypeScript project of its own in one package, so an import that crosses a layer the wrong way does not
compile. Every project is compiled with no library but the language's own, so `setTimeout`, `process` and `fetch` are
absent from these projects' ambient types. The host optionally detects async context on `globalThis`
to identify the adapter invoking a listener. Neither kernel consults it. In the layers a step runs in,
the linter refuses `Promise`, `async`, `Date` and `Math.random`,
which the language's library has. `tools/layers.mjs` is the table of layers, what each may import and which a step
runs in.

Nine layers are here: the contract (`contract/`), the reference (`reference/`), the contract as cases
(`conformance/`), which `checks/reference/` runs against the reference, the typed door (`door/`), programs that
must or must not compile through it (`type-tests/`), exemplars (`exemplars/`), which `checks/exemplars/` runs on
the reference, the host (`host/`), the simulated ports (`sim/`), and the models (`models/`), which `checks/models/`
runs on the two. [What the contract has so far](#what-the-contract-has-so-far) is what the first three cover,
[the door and the exemplars](#the-door-and-the-exemplars) the next three, and [the models](#the-models) the rest.
The graph analyser (`graph/`), which `checks/graph/` runs, is a layer that sees none of them:
[the graph analyser](#the-graph-analyser).

## The configuration

Plain data, and all the kernel remembers:

- **The states.** For each one running: where it is (its address and which run of that address it is), its active
  path, and its data.
- **What each state has asked for.** Children started, views followed, reads under way, work in flight, timers set
  and what is held. Each is an entry with its owner, the name it was declared under, its key where it has one, and a
  generation. The entry is what a delivery is checked against when its turn comes.
- **Asks.** Those awaiting an answer, with who asked. Those a state is keeping because it postpones them.
- **Owners that are draining.**
- **Counters.** The step number, and what the next identifier of each kind is made from.

Rows are not in it. They are the store's, and a handler reads and writes them through the host's transaction
([below](#what-a-step-takes-from-outside)).

## An input

One thing that happened, with the time it happened at. The kinds:

| From | Inputs |
|---|---|
| The host | start a state, stop one or all, drain an owner, an event, an ask, an ask given up |
| Another system | an event, an ask, an answer, an asker gone, a peer connected or gone |
| What the kernel launched | work landed or settled, a batch of progress, an acquire, update or release settled, a view's update, a timer expired |

## An output

One thing for the runtime to do, once the step that made it may leave:

- launch a piece of work, or abort one's signal;
- acquire, update or release something, and publish the availability of a changing hold,
- set a timer, or take one back;
- follow a view, or stop following it;
- send another system an event, an ask, an answer, or that an ask was given up;
- answer an ask the host made;
- show readers and subscribers the new configuration;
- write the step's log, report a defect, trace a line;
- say that a drain or a stop has finished.

## A step

In the paper's words (section 5.2), with what this kernel adds:

1. **A stale delivery takes no step.** Work that settled, progress, a view's update and a timer's expiry each belong
   to one entry of the configuration. If the entry is gone, or is another generation, nothing runs.
2. **A postponed name is kept.** If an active state postpones the event or ask, it is added to what is kept under
   that state's parent, and that is not a step either.
3. **The handler runs**, the innermost on the active path. It is synchronous. It gives a change to its data, a move,
   and what it says; one that throws or is refused leaves nothing of itself. What it was given to say with throws
   once it has returned.
4. **Where it changed the path, what was kept is handled next**, oldest first and before anything the handler said.
5. **What it said to states of the same system is handled**, in order, until nothing is left or the budget is passed.
6. **Declarations are reconciled** against the data as it now is. Starting a child can queue more, so 5 and 6
   alternate until both are quiet.
7. The new configuration and the outputs are the result.

**An input is a step when a handler ran, a state was stopped, or it is a start**, taken or refused, and a step is
what is numbered and
logged. An input that is not one may still change what the kernel keeps count of and still gives outputs: an ask
that finds nobody is answered `unavailable`, a kept event is traced, work that was dropped is crossed off when it
settles. An input that does nothing gives back the configuration it was given.

The outputs of a step are in a fixed order: what readers are shown, if anything changed, then everything else in the
order it was made, then the step's log.

## The gate

A second function beside the step, of the same kind: it holds the outputs of steps that have committed and are not
yet durable, and lets them go in commit order.

Its inputs are a step committed (with the commit's number, or for a step that wrote nothing the number its snapshot
was read at), the store durable up to a number, a commit lost (with why), and a stop. Its outputs are the steps'
outputs, or for a step that is dropped, the failure each of its asks ends with.

It is `Kernel.gate` in the contract, with a configuration of its own:

- **A step leaves when the store is durable up to its commit and every step committed before it has left.** So a
  refused ask, whose step wrote nothing and read a commit already durable, still waits behind a step that is not.
- **A loss says how far the store kept.** What is held up to there leaves as it was. Each step after is dropped:
  none of its outputs is done, and the asker whose ask it took and every asker it answered is told `lost`, with the
  store's reason. Then a defect, then `halt`, which tells the runtime to stop the system.
- **A stop says how far the store is durable**, as the runtime found it. What is held up to there leaves; the rest
  is dropped the same way with `unconfirmed`: it committed, and nobody learned whether it was kept.
- **After a halt or a stop the gate holds nothing.** A step committed after is dropped as it arrives.
- **A reader is given the configuration of the last step that left.** A step is committed with its configuration,
  and the gate gives it back when the step goes. Between a commit and its durability a reader sees the one before.
- **A closed gate takes no step to clean up.** A dropped step may have asked to release what an earlier, durable
  step acquired, and the kernel's configuration is by then ahead of what left. So after a halt, or after it tells
  the gate to stop, the runtime gives back what it has outside by itself: it aborts every signal, releases what it
  holds that no release that left has given back, takes back every timer. For that an `acquire` output carries its
  `release`.
- **A closed gate's runtime ends the asks still open.** An ask a durable step took may be waiting on work in flight
  or be kept by `postpones`, and no step is left to answer it. The runtime knows every ask it delivered, every
  answer that left or was dropped, and every asker it told the kernel had gone, so it ends the rest: `lost` after a
  halt, `unconfirmed` after a stop. An ask whose asker left has ended already, with nothing sent, and is not ended
  again. The gate
  does not name them, since it never learns that an asker has gone.
- **A stop of the gate need not follow a stop of the kernel.** Where the kernel was stopped first and that step
  left, its asks were answered by it.
- **A store that kept less than a step that left on its word needed is a loss whenever it says so.** A stop that
  finds it so is told as a loss is. After the gate has closed it is still a defect, and halts a gate that had only
  stopped. A later, deeper loss of a confirmed step raises another defect. Future asks fail as `lost`.
  Cleanup and each `onClose` callback run only once.
- **Another writer can extend the retained prefix.** A finite loss report, through the watcher or the return
  from `step`, immediately prevents new transactions. An open host checks `committed()` at most once, only
  when the reported prefix exceeds every commit it has seen. This is the only store operation allowed after
  a loss. A verified prefix releases held steps through that number. If verification throws or returns a
  nonfinite or lower number, only previously confirmed steps leave. The remaining held steps are dropped as
  `unconfirmed`. The interrupted send and future asks still fail as `lost`. Repeated reports never repeat
  the read or shutdown. A nonfinite watermark is invalid and never establishes a retained prefix.
- **A known loss limits what can still leave.** If a watcher confirms commit 2 inside a step and the
  same step returns a loss retaining only commit 1, the host releases only the retained prefix. The same
  rule applies to successive loss reports and to a read of a commit that was previously confirmed.
  If a peer reports a loss while a step is being published, the host finishes that step and checks
  the retained prefix again before starting the next one. This also applies while closing. A dropped
  step publishes no snapshot, successful reply or peer event. A read of an older snapshot still
  depends on earlier steps of this host, including those already published. Another writer's
  commit alone creates no such dependency.
- **Confirmation and publication can differ.** Suppose the store confirmed commit 2, but a peer
  reports a loss to 0 while the first step is leaving. The diagnostic records confirmation through 2
  and publication through 1. The host replays the confirmation on the original gate with the number
  of steps that actually left. This keeps a later read waiting even if it shares a commit with that
  first step. Replay runs no callbacks. Each interruption accounts for newly published steps,
  even if the next loss reports an equal or lower watermark. An ordinary repeated confirmation
  releases nothing.
- **A loss during close still ends the system once.** A watermark verified by `close()` counts as a
  confirmation even before the watcher reports it. If the store later becomes unreadable, the host
  keeps that confirmation. A second loss beyond the known commits can supersede the first without
  another store read. It must still finish the interrupted shutdown and settle all pending asks.
- **A loss is measured against the last step that left.** The gate keeps that beside what the store said. A stop
  below what the store said and not below any step that left is a stop. What the store says is durable after the
  gate closed lets nothing go, so losing it is no loss of what left.
- **A loss of what left is said in the defect**, with what the store had said and how far the steps that left on
  its word go.
- **A step is told who made the ask it took** (`asked`), by the runtime, since a step that only launched an ask's
  work has no output that names the asker.

With a store that only commits the gate is made with `watermark: false`, holds nothing, and a step's outputs leave
when its commit returns.

### Checking a store

`checkStore` from `@apackdev/state/testing` runs seven cases with a fresh harness for each. For a watermark store,
supply a harness `sync()` that advances durability and delivers the corresponding watcher notifications before it
returns or resolves. When the store exposes `Store.sync(upTo)`, Case 4 checks it independently. The host requests
durability for an extra write and the harness leaves that write to the store.

The kit tracks calls to the harness's `put`. A writing step must return the current commit of the
isolated store. A read-only step may identify an earlier snapshot. Neither may return a nonfinite
commit or one ahead of the store.

Supply `drain()` if the store needs a manual scheduler, a timer, or more than a microtask to deliver queued
callbacks. It should run pending callbacks without requesting another flush. Cases 5 and 7 withhold the host's sync
request for the second write to test a crash or loss of the unsynced tail. A watermark store already durable on
return has no such window, so the result reports that check as skipped. A drain that flushes the tail before the
crash fails the check. Case 7 queues two more writes in the same turn as the first attempt after loss. A
watcher reporting loss inside that step must prevent both writes, even when the step also returns `lost`.

## The runtime

The host (`host/`) is this loop, written once over ports: a store, a clock, the calls outside, and what it calls
back. It knows nothing of which ports it has. `sim/` gives it ports a schedule of `@apackdev/orderings` runs, so a
check runs it under every order, under orders drawn from a seed, or under one order again; the runtime gives it real
ones. So what the models and the host's own checks hold is held of the program a runtime runs, and what is left to
stage 5 is the ports.

A system (`runtime/`) is the host with names on it: a state is reached by a handle that carries its shape, a peer
is told by its name, and two systems are joined by their ports, which a transport carries between a backend and its
windows. A system is given its store, or a function that runs a handler as one unit where the store says nothing of
how far it is durable. `checks/real/` runs it on SQLite in write-ahead mode, where a commit returns before a
checkpoint has made it durable, on the clock, and on promises.

What a program imports is `package/`: the door, `system`, a binding for Vue components (`useState` reads a state by
name or by a handle and mirrors it a field at a time over identity-stable read-only container proxies for
`state.value`, `data`, `pending`, `armed`, and per-key tables, while handing out each field value as the kernel froze
it; a watcher tracking a field or using `{ deep: true }` runs when a step that changed it leaves, `Bound.send` unwraps
mirror proxies automatically and names the run last shown at that address so a click never reaches a state started
after the snapshot it was drawn from — keeping that run while shown nothing until the last reader unmounts, and sending
by place before the first run — for direct bindings, `toRaw(bound.state.value)` gives the frozen snapshot and its
`.data`, `.pending`, and `.armed` objects for raw `System.send` or `structuredClone` — whereas `toRaw` on a child
container yields to an own `__v_raw` key — readers of one address through the same provider share one box),
`windowFrame`, and what a test uses (a clock moved by hand, a wait for a state to be some way, a record of defects,
two systems joined as a backend and its window are, and runs of events drawn from a seed). The package
is built by `tsc -b` and holds the layers a program runs, and none a check does.

The [ownership decisions](plans/row-18/decisions.md) explain which values can be reused, which have
to be read again and why the host and Vue keep different records.

A Vue form holding plain data can be sent directly. For example, after
`const form = ref({ name: 'b', tags: ['x'] })`, call `bound.send({ type: 'SAVE', v: form.value })`.
Even if the event waits for another step, editing `form.value.tags` afterwards leaves the saved tags alone.
The form remains writable. Sending the same value through `system.send` also captures its contents.

`Bound.send` resolves displayed mirrors to their frozen snapshots during capture. It neither calls getters
nor subscribes the sender to what it visits. A refusal takes the event's place in the queue. Only the walk
is isolated from tracking. A synchronous subscriber can still add a dependency to the sending effect.
A reader or watcher created by a proxy trap or a dynamic address getter belongs to the caller's Vue
scope. The binding runs each isolated read in a detached effect. It clears the callback on return
or throw and stops the effect if the read collected dependencies or registered cleanup. This leaves
the caller's readers active. Each installation can keep one empty effect for the next read. A nested
read cannot borrow an effect still in use.
The binding isolates every runtime capture made synchronously by a provider's `send`, even if it
forwards more than once or rebuilds both the address and event. The provider's own reads still
track. A nested provider restores the enclosing call's tracking rules when it returns or throws.
When the provider uses this installation's original runtime `send`, the binding passes the
displayed run and delivery receipt straight to that runtime. A decorator or a different installation
receives a marked handle so the run and receipt can follow a queued send. Both paths use the same
address checks and host delivery. A provider that exposes run information must register its binding
with the reader's delivery protocol. If the versions cannot share the target mark, the reader refuses
the send before the provider can forward it to another address or a restarted state.
A decorator that waits before forwarding owns that wait. Forward the original handle to preserve
isolation after returning. Capture begins when the decorator calls the runtime.
A stand-in implementing its own `send` decides how to handle its argument.

A projected snapshot can inherit its root fields. Enumerable ones appear in `Object.keys` on the
displayed view and participate in deep watches. Capture refuses an own or inherited getter without
invoking it, including on a partial projection and through a transparent wrapper. Sending an entire
outside object still requires a plain prototype. A parent and its displayed child share one observation
in either order, including a keyed table in `pending` or `armed`. The same applies to a raw projected
object sent alongside a transparent wrapper of its view. A facade can use a separate target
and forward the view's keys and descriptors. It must forward the private descriptor too, even
when asked from inside its own key or descriptor trap. The reader still checks the fields the
facade actually exposes. Within one send, the first observation
of a mirror selects the revision for its root, data, pending and armed tables, even if another
system publishes an update during inspection. This applies to direct and bound sends even if a
proxy trap mounts the first reader halfway through the event. Previously observed keys,
including absent keys, and aliases still describe the same revision. A nested send makes its
own observations. Subscribers in the nested system see its current values, keys and property
descriptors.

Ordinary component reads may still evaluate getters. A synchronous watcher triggered by a proxy trap
keeps its usual view, even when it reads the same fields being captured. Vue exposes the current watcher
during callbacks. To tell a watch source getter apart from the enclosing capture, the binding also
checks the subscriber on Vue 3.5's tracking link when available. That link is an implementation detail.
For a direct `system.send` in an effect, Vue's development `onTrack` hook can see the reader
check with no field key. That check never triggers an update. A direct send still tracks reactive
inputs. A bound send isolates the check along with the event. A handler's returned change is
inspected outside the sender's tracking scope, including inside watch source getters and standalone
effects. Editing a reactive result later cannot repeat the send. Reusing an idle effect also depends
on Vue 3.5's internal status flags, dependency list and cleanup field. The binding stops the effect if
those fields are missing or its flags changed, including when a trap stopped the subscriber itself.
Run `vue-reader-cost.test.mjs`, `vue-capture.test.mjs` and `vue-forwarding.test.mjs` when upgrading Vue.

Both send methods resolve a registered mirror in constant time. For a proxy around a mirror the visible fields
decide what is sent. A filtered or changed field stays filtered or changed. Only a matching prototype,
key list in the same order, enumerability and resolved values allow reuse of the underlying snapshot.
A transparent proxy and Vue's `readonly()` can follow the mirror as it changes. When the display
comes from a projection or another kernel, the receiving system validates and copies it locally.
A matching wrapper and the view share that copy in either order, so an item added through one can
be removed through the other by identity. The comparison reuses the fields observed during capture.
A different nested view breaks forwarding for the parent too. A projection may display another
binding's mirror. At each level a parent needs its child's exact projected target. A transparent
wrapper can follow several such levels in either field order. If the inner
wrapper changes, an outer wrapper that still matches follows that change. Once a wrapper supplies
a different view, that system tracks the wrapper as an ordinary source, even if the two views later
agree. A constant projection keeps its identity when only the displayed data changes. Direct sends,
bound sends, ask arguments, progress, work results and handler results use the same lookup and history.
That includes a mirror returned directly as an answer or as input to work, and one nested in a draft.
When a handler observes a projection that differs from the mirror, changing it back later cannot restore
the earlier identity. A wrapper that hides the mirror descriptor starts its own history, since the host
cannot verify that it forwards the mirror.
Aborting a step or replaying another branch restores both the snapshot and how the wrapper was treated.

Compatible package installations in the same realm share target checks and route receipts. Each
installation publishes its own readers together. A synchronous watcher spanning two installations can
see one update before the other. If a projection or synchronous effect throws, publication continues
in the other installations before the host reports the first failure.

Vue captures the methods at each `provide`. Keeping any original runtime method among `read`, `send` and
`subscribe` identifies the system. Forward the original handle when decorating `send` so a click stays with
the run the reader saw. A queue can store the handle in state, even in another compatible installation
in the same JavaScript realm. Copies keep the association with the original run. A stopped run
ignores a late click. Forwarding to a different system or address throws. Rebuilding a handle
from its address alone loses that association.

A decorated `read` can project a snapshot, for example to format its data.
Return a stable view for each snapshot, preserve whether the state is running, and read the same
address on the same system. Apps can display different views of one address. Each view is cached
by the original snapshot, including for a route send that settles after another change. Mixing methods
from different known systems is an error. If a projection fails after reading a replacement snapshot,
the binding reports the error and keeps the last displayed run. A forwarded handle can pass through a
proxy that refuses either symbol reads or descriptor lookup. If both throw, delivery fails because the
runtime cannot verify the original target.

A component test can provide just `read`, `send` and `subscribe`. Add `at` if the component calls
`child`. When all three identifying methods
are wrapped or supplied by a stand-in, Vue reads through the wrapper and updates on its notifications.
Sends go by address. A synchronous forwarder can rebuild both the address and event while runtime
capture stays isolated from Vue tracking. To preserve that isolation after returning, forward the
original handle. This alone gives a stand-in no knowledge of the displayed run.
The binding does not suppress tracking in the provider's own code or in subscribers.
A replacement run can receive a delayed click, and route synchronization has no
host receipt for the exact step that handled a send.

With a known runtime, a click names the run staged with the displayed snapshot. A step's `log` callback can
run after the host has advanced to a replacement and before the binding has shown it. A click from
that callback still names the earlier run, so the replacement ignores it.
On first mount, a projected read may synchronously restart the state before the reader is installed.
The binding checks the snapshot and run together and retries the projection once if either changed.
If the projection changes that address again on the retry, mounting fails with an error naming the
address. An unrelated state change does not trigger a retry.

The binding finishes reading all provider projections before advancing any existing reader. A projection
can inspect another binding or send a click without seeing a mixture of the old and new runs. The binding
then stages every changed snapshot and run before notifying Vue. If a stand-in publishes again during
a read, the newer value for each affected address takes precedence. A single address has its own signal.
Joint changes use one notification for the common address root, or for the system across roots.
Each address remembers up to four joint signals so recurring groups can notify just their own readers.
Computed fields whose values stay the same keep their readers from running again.

For native reads, the binding starts comparing data keys when a reader first observes them, including
through deep tracking. The first reader gets the current order. Later changes to order or membership
invalidate that observation for the rest of this mirror's life. Projections and stand-ins can run traps
during enumeration, so they compare from the beginning. Pending and armed tables keep their own checks.

Application keys such as `__v_skip` and `__v_isRef` keep their values. Vue reads these names to
decide whether to traverse a container. When a value would stop traversal, the binding tracks the
container for that read so deep watchers still see sibling changes. An explicit read of the same
flag can also subscribe to those changes. Other keys retain their individual dependencies.

In a keyed `pending` or `armed` table, use `Object.hasOwn(table, id)` or `id in table` to test any
application ID. Both track activation and removal. For example, `watch(() => id in table, callback)`
works even when the ID is a Vue flag. A direct lookup returns `true` for an active ID. Absent IDs
return `undefined` except for `__v_raw`, `__v_isReadonly` and `__v_isShallow`, which expose Vue's own
values. The last two read as `true` whether or not the ID is active.

These tables reject writes. Normally `isReadonly(table)` and `isReactive(table)` both return `true`,
and `structuredClone(toRaw(table))` copies the frozen snapshot. While an ID named `__v_raw` is active,
`toRaw(table)` returns `true` and `isReactive(table)` returns `false`. You can always get the frozen
table through the parent snapshot, for example `toRaw(bound.state.value).armed.byKey`.

A reader that switches addresses remembers the last run shown at each address until its scope ends. This costs
one map entry per distinct address seen. Forgetting a previously displayed run could send a stale click to its
replacement while the store still holds the new snapshot. An address never shown can receive a send by place.

What a system adds for a program, each held by a claim:

- **An ask is delivered as something, and its answer is done inside it.** `ask` and a port's `ask` take a
  `delivery`, and the system's `deliver(delivery, run)` runs inside it each step the ask begins and each step the
  settling of its answer's work begins, so what an answer reads of its delivery, the client that asked say, is
  the same in its `prepare` and its `done`. The kernel says whose work it is: a `launch` names the ask it answers
  as `asked`, which no host could work out, since a kept ask's work is launched in the step another input began.
  That `prepare` is run inside that input's delivery, not its own ask's; its work is done in its own.
- **Progress is handed over once a frame, by the host.** Given `frame(run)`, the host gathers what each piece of
  work reports until the frame comes into one `progress` input, so a state takes it in one step. The kernel is not
  told of frames: a frame decides only how updates are grouped, which is the host's to do. Without `frame`, each
  update is an input. `windowFrame` is the frame of a window: a paint while it shows, a turn while it is hidden.
- **What is sent and asked can be awaited.** `send` resolves when the step leaves, no step starts or the system
  closes. If the send's own commit fails, it rejects with `CommitFailed`. Closure can drop a committed step before
  the store confirms durability. Its rows may survive recovery. For confirmation, use `ask` and check stored rows
  before retrying an `unconfirmed` operation. `onClose` says when the system stops and why.
- **Writes sync when the input queue drains.** A silent write can finish while unrelated work is running.
  In a long turn the host also requests sync for waiting outputs every `sync.turnSteps` steps, and for all
  pending writes at the soft count limit. Only one wait runs at a time. A partial watermark preserves the
  wait and its deadline. Once the store confirms the target, the next batch can request sync even while
  publication of the first batch is queued. Subscribers still see the commits in order. If `sync` confirms
  and then throws, the host publishes confirmed steps and stops. `settled()` still waits for outstanding work.
- **A system may be held to a net**, `system<N>()`: its peers are then the names `N` declares, none where it declares
  none or says nothing of peers, each told that peer's events as `Read` types them. One held to no net takes any name.
  A peer is a function or a port, so the port of a transport is a peer as it is. A system held to a net is a `System`
  for whatever takes one.
- **A net's `peers` may be written optional.** The names it declares are its peers all the same, for a system as for
  `defineNet` and every form that tells or asks a peer, as `legacy` took them.
- **Every function a program gives the system is called unbound**, as every function a definition gives is: what a
  step is run inside, the frame, a peer that is a function, what is told the system closed, and in the testing kit
  what a wait asks, how a run makes its events, what it is set up with and what holds after each step, and what a
  window gives `windowFrame`. Each is typed `this: void` and called through a local. **A port is an object, not a
  function**: `peer` and `attach` alike call its members as its methods, so a port written as a class is one, and
  `Port`'s members declare no `this`.
- **`stop` takes only what an input started.** `address` makes the address of a state another started, `at` gives
  for one a handle its starter owns, as a component's `child` does, and `stop` does not compile with it. A handle
  made from text, `{ ref }` or `at(text)`, is no owned handle, so `stop` compiles with it. At run time, on both
  kernels, a stop of a state another started stops nothing and is reported as a defect naming it:
  "`p/kid` was started by `p`, which alone stops it".
- **A program's send or stop that reaches nothing is reported, unless it may be a place a state ran or will run.**
  `send` and `stop` take an address in one of three cases (`package.undeliverable-is-reported`).
  - A state runs there, and it is taken.
  - Nothing runs there, but a state could have. An input started one there, now or before, or a state an input
    started declares it in its `starts`: on any path of its definition, with a key where it starts one for each.
    Here the send or stop is taken as a no-op, and the send is traced as ignored, as the kernel traces a tell to an
    address nothing runs at. It is correct because a handle names a place, not one run of it
    (`handle.is-an-address`): what ran there may have stopped, a keyed child may have left its starter's data, and
    a child may not have started yet.
  - What could run is read from the definitions the kernel took. A start the kernel refuses, as it refuses one
    where a state runs already, changes none of it: what the running state may start, and what a state it starts is
    held to, stay that state's. A start the kernel has yet to take counts as one that may run, until it is taken.
  - No state could ever run there, so nothing it was sent was ever deliverable. It is a defect naming the address,
    "`<ref>` was sent `<type>`" or "`<ref>` was stopped", "and no state was ever started there or could be". The
    send or stop goes no further. A closed system takes nothing, and reports nothing for it.
- **There is no hook after a step commits.** `legacy` had `afterTransact` because a send made while a store ran
  what waited on a commit entered the kernel inside the step, so apack queued such sends and flushed them on a
  microtask. Here a send made while a step runs waits its turn: the host takes it after that step and before the
  call that began the step returns (`package.commit-hook-sends-in-turn`). So the store's own commit hook does what
  `afterTransact` was for, with no step more and nothing scheduled later. apack's sources do not call
  `afterTransact`; the queue in its window shell is the code this makes unnecessary.
- **The package's `system` runs on the real clock unless given one.** The runtime layer is compiled against no
  platform, so `runtime(kernel)` keeps requiring a clock; the package, which runs on one, gives it.
  A watermark store reports durability through `watch` even if it omits `sync`. By default the host warns at
  one second or 1,024 held steps and closes a stalled system at about 30 seconds or 16,384 held steps.
  Check watcher delivery or implement `Store.sync` to request a flush. Increase `sync.hardMs` or
  `sync.hardHeld` for slower stores.
  When the soft timer fires, the host arms a second timer for `hardMs - softMs` before calling `onDefect`.
  A slow warning handler consumes that interval. A late soft timer shifts the hard deadline by the same delay,
  so a store paused with the host still has time to finish. For example, with 100 ms and 300 ms limits, a
  warning delivered at 1,000 ms schedules the timeout for 1,200 ms. After the warning, a pause can still leave
  that timer due on resume. Equal bounds use one timer without a warning. Ordinary sync uses relative timers
  and never measures the interval from wall time, even on a clock without `elapsed()`.
  A whole-system `stop()` shares one soft time budget across durability waits, pausing it during cleanup.
  For that stop budget, a custom clock can omit `elapsed()` if `now()` advances in step with its timers.
  If wall time can jump, supply `elapsed()` in monotonic milliseconds so the host can measure a wait
  before cancelling its timer for cleanup.
  If the measured interval is negative, the next sync gets no extra wait. A smaller clock correction can go
  undetected because it looks like a shorter wait.
- **A test waits for a state, bounded.** `waitFor` is given up at once when the state is not running, as legacy's
  was, and later when it stops, the system closes, a signal aborts or a number of that state's own steps pass, so
  a test is not left waiting for its own deadline and how busy other states are does not decide it. A wait begun
  before its state starts is given up, since it could not tell a state not yet started from one that has stopped.
  `fromEvents` sends a state runs of events drawn from a seed, each once the step the one before began has left,
  so work that settles at once lands between two events, and holds what must hold after each. It runs that one
  order: the package does not see `@apackdev/orderings`, which a test that wants every order uses on the
  simulated host.
- **A component's template is checked.** `type-tests/vue-templates` is a component as the app writes one, and
  vue-tsc refuses each line marked as an error. vue-tsc reads a template through the compiler's JavaScript API,
  which TypeScript 7 does not have, so it runs on TypeScript 6, installed beside it (`tools/templates.mjs`).

A loop, and the only code that awaits:

1. Take an input and stamp it with the time.
2. Inside the store's transaction, run the step.
3. Give the step's outputs and the commit's number to the gate.
4. Do what the gate lets go. What that brings back, work settling, a timer expiring, is an input.

### Teardown

What a system told to end has a deadline to end by (`held.teardown-budget`, `held.abandonment-visible`). That is
work that was dropped, the work of an answer with no `done` once whoever asked has gone, an acquire that was aborted, an
update that was superseded, a borrow that outlived its work, and a release with whatever it waits for. What a state
wants still has none, however long it takes, and an answer that has a `done` is wanted for that.

| Limit | Where | Counted from | Default |
|---|---|---|---|
| `teardown.timeoutMs` | an option of the system | the stop or drain that asked, or else the step that let it go | 10,000 ms |
| `withinMs` | `stop(of, { withinMs })` and `drain(owner, { withinMs })` | the call | the system's, which it can only shorten |
| `teardown.borrowGraceMs` | an option of the system | the step that retires the instance | 1,000 ms, or what is left |

- **One deadline is shared by all that was told to end at once**, through each phase, and has one timer. Of two that
  apply to one thing the earlier holds. A later request, another phase and a close can bring it forward and never
  put it back. A later stop brings it forward for what that stop waits for and for nothing else. One that no step took
  before the system closed, as where the store failed in it, does so for what it would have waited for.
- **A clock can call in as it is read, and as a timer is taken back.** What ends then has no deadline and leaves no
  timer.
- **A deadline is measured on the clock's `elapsed()`**, and on its `now()` only where it has none. A clock that throws
  as it is read for one, or as its timer is set, costs that deadline: a fault says so, and what it was for is waited for
  as long as it takes, or until something with a deadline waits for it too. What bounds a wait for the store
  (`gate.sync-bounds`) is lost the same way, and nothing else is.
- **What a step ends is told so as the step leaves, before anybody outside is called for it.** Work can keep its scope,
  and a clock, a log, a peer whose ask is given up, a listener and an adapter can each call in. So all that the step
  drops can ask, borrow and report nothing before the first of them is called. Until the step leaves, that work has not
  been told, as where a store confirms late, or in `Outside.runs`, which is called as the step is taken. It can still
  borrow then and ask a peer. What it asks a state ends as abandoned, and what it reports is ignored.
  `checks/differential/ended-work.test.mjs` is the table of what ended work may do, and tries it from each place.
- **At the deadline each thing is looked at again.** What never began never will, and is not reported. What has ended
  and was not acknowledged is taken as it ended. A release that is called with no time left, as one that was queued or
  that waited behind a hold given up on just now, is called without its scheduler and has the turn it is called in to
  end. It is looked at once after that and never again. Anything else is given up on. A clock moved by hand past the
  deadline has no such turn, so what ends only in a later microtask is given up on by it.
- **To give up is to stop waiting.** One defect names the state, its owner, what it is with its number, the phase and
  why. Each stop and drain that waited for it lists it once in what it gives, beside the answers and writes it dropped.
  The kernel is told by the input `abandoned`, and acquires nothing in place of that hold. What was in doubt before a
  stop is listed as it leaves each state: what never came to be held, as declared, and then the rest in the order each
  did. A hold whose update could not say that it cleaned up stays in doubt until it is given back, and is listed by
  whatever waits for it then, whenever that was asked for.
- **What nobody has a use for has none for what it asked.** An answer whose asker has gone, with no `done` to run, ends
  what its work asked as it is told to end itself: each of those asks is `abandoned`, and the work that answers it is
  told to end in the same step, link by link, however many there are. A forward is such an answer. It can ask nothing
  after that. Work that has a `done` keeps what it asked, which that `done` can need, and can ask more until its state
  is left. The host does the same with what was asked of another system.
- **An ask is looked at again as it is taken**, and once more after its `prepare` or its forward has made its change.
  The work that asked can have ended while the ask was kept, by what the step handled before it, or by that very change.
  Then nobody has a use for the answer, unless its `done` waits for it, and nothing is launched for it. An answer that
  needs no work is given, though it ends the work that asked. A `done` that forwards once whoever asked has gone asks
  nobody.
- **Work is launched and told to end by one step only for a `done`.** A step never begins what it ends itself
  (`step.withdraws-what-it-ends`), a read, a view and the work of an answer included. An answer whose `done` waits still
  is the one exception: its work is begun and told to end where the step that launches it ends whoever asked. It borrows
  nothing and its progress is ignored, from its first line, whenever its scheduler begins it. It has no deadline, as
  nothing has that a `done` waits for.
- **What was given up on before a stop or a drain was asked for is owed by nobody**, so that one does not wait for it.
  A hold of a state that is there still is in doubt, and is listed by what leaves that state. Work, and a hold whose
  state was left before, are not, so a stop can give `[]` though one of those has not ended. The defect of when it was
  given up on is what says so.
- **What is in use is never released**, even then. What its exit gives back after it goes on, in order. It is
  released once, when the last borrow or update that has it returns, and nothing waits for that.
- **One that waits its turn on an exit is given up on by its own limit**, though its release was not asked for yet. The
  kernel says which those are, as `queued`. Those before and after it go on in order without it.
- **What lets go late does so within what led to its end.** An edit that an adapter reports then is known to come of
  that, so two holds that feed each other stop at one circle then too.
- **What comes late settles nothing.** A handle is given back once. A failure is one more defect, `… was given up on,
  and failed later: …`. So is that of an acquire which fails because it was told to end: the first report said that it
  had not ended, and this one says that it has, with nothing held. A borrow that fails late is told to its work where
  that is waited for, and what the work makes of it is how the work ends. Where the work has ended or was given up on,
  the borrow is the defect. An error is said once of one piece of work that was given up on: what it, a cleanup or a
  borrow of its fails with after that, where that is the same error, is not one more. A text or a number that is thrown
  is told each time, since nothing says whether it is the same failure.
  What ends late and well is not reported: a handle that comes is given back, and a release is over. So a report with no
  other after it does not say that what it names is still open.
- **What never settles is handed nothing that keeps the system**: neither the host, a configuration, the clock nor a
  handle is reached from it, from a signal it was given, or from an error the host gave as the reason for one or as an
  answer to `use` or `ask`. An error made while work runs is another matter, whether work made it or misused what it
  was given. An engine keeps what it was made under until its stack is read, and that can be the host.
- **A borrower that is there after its grace** is reported once with how many there are, and is waited for still. One
  that ends in time after all leaves that defect and no entry in a list.
- **What `stop` and `drain` give is for a person to read.** It says what the host did not see end. It does not say
  that something exclusive is free. The adapter that owns it has to, as
  [the owner of real processes](../checks/real/teardown.test.mjs) does for each session.
- **`settled()`** resolves once everything has ended or was given up on. What is still wanted has no limit, and it
  waits for that, as for work whose borrow alone was given up on. After a `close()`, which ends nothing by a step, the
  defects are the only account of what did not end.

The limits bound what the host waits for, and nothing else. A store that is not durable yet spends them and is not
cut short by them, since nothing is released before the step that lets it go has left: its own bounds are `sync`'s.
Code that never returns to the event loop is not interrupted. A deadline that has not come keeps a Node process
alive, and is taken back once nothing waits for it.

A `stop` can be over before a cleanup that returned nothing to wait for has been heard of by its state, though it has
been called.

### Route synchronization

Use one `useRouteSync` per router in component setup or after the router is ready. Independent pushes in one
tick can cancel each other and roll back an earlier edit. Combine all URL-owned fields in one projection.
For example, when two bound states share a URL, the first can handle a `ROUTE` event and tell the second
its new value in the same step. The router then sees both edits in one navigation.

```ts
const pair = {
  state: computed(() => ({ x: x.state.value.data.id, y: y.state.value.data.id })),
  send: x.send,
}
useRouteSync(router, pair, {
  readState: (value) => value,
  readRoute: ({ query }) => ({ x: String(query.x ?? ''), y: String(query.y ?? '') }),
  toEvent: (slice) => ({ type: 'ROUTE' as const, ...slice }),
  toLocation: (slice, route) => ({ path: route.path, query: { ...route.query, ...slice }, hash: route.hash }),
})
```

The default comparison accepts primitives, flat arrays and flat records, including query fields such as
`{ tag: ['a', 'b'] }`. Supply `equal` for nested slices. With a custom comparator you can return `v.data`
directly or include it in a plain record or array. The watcher reads the binding's current snapshot before
running `readState`, so even a nested projection retains the values from that revision.

Read refs and computed values inside `readState` and return plain values. For example, use
`readState: (v) => ({ selection: v.data, lang: lang.value })`. This also works for nested selections such
as `{ page: { selection: v.data }, lang: lang.value }`. Relying on `reactive({ selection, lang })` to
unwrap refs later can leave the URL stale when those refs change.

If the projection also captures a view from another binding, return that view directly or in a direct
field or array item. Sync does not walk through objects owned by the application. For example, comparing
`a.page === b.page` keeps the original page identities without subscribing to each page's children.
An invalid initial projection throws before either watcher starts. A later one stops both watchers and
reports the problem once.

Sync reports an active navigation error once and keeps running. Suppose a push to `/b` is waiting in a
guard when state requests `/c`. If the router reports that `/c` failed before sync observes a redirect from
`/b`, sync reports the error even if the redirect later succeeds, fails or returns to the current URL.
A redirect that already displaced `/c` when it failed keeps the error quiet. Sync uses the router's error
hook because the push promise can reject later. Duplicate navigations and ordinary cancellations stay quiet.

A click and a state change can start in the same tick. For direct navigations, sync uses the order in which
the guards become visible. An earlier click that fails cannot hide the later state push's error. Each
redirect destination can supersede another navigation. For example, if `/c` redirects to `/k` after a
click to `/d`, a failure at `/k` still belongs to the push of `/c`. A duplicate has no guard of its own.
Vue Router exposes its completion but not its start. Both push orders in the same tick can produce
identical hooks. If sync sees the duplicate finish and then sees the failing guard start, it reports
the error. If the duplicate finishes between that start and the failure, sync treats the push as
displaced. A guard installed before sync can throw before sync sees the start at all. In that case
a same-tick duplicate can suppress `onError` even if the duplicate started first.

Sync waits for observed guards that could redirect over recovery. A guard that never finishes can delay
both rollback and the error report until the next state move or a new click that changes the URL. That move
releases the pending notification exactly once and supersedes the earlier rollback. A click can itself
redirect or change only the query while the projected page stays the same. Sync still applies the final
URL if state differs. A redirect from a guard already waiting when the error occurred cannot take the
place of a new click. For example, an earlier click can redirect to `/login` after `/c` fails. While
another guard hangs, the URL can show `/login` and the state can still show `c`. A fresh click through
a redirect to `/x` releases the report and brings the state to `x`.

Call `takeOver()` synchronously inside `onError(error, takeOver)` before starting a recovery navigation.
Otherwise sync reconciles against the visible route. A state change made inside a router error hook
survives a concurrent commit of an older page. Stopping sync discards pending notifications and
removes its hooks. A failed route-driven send normally rolls the URL back. Without a handler, errors
go to `console.error`.

The built-in Vue binding captures the route event's own publication even if a watcher sends another event
before the first send returns. Keep the original `state` ref and forward immediately to `bound.send(event)`.
An async wrapper may return a different promise. A projection or a wrapper that defers dispatch until after
an await relies on the visible snapshots.

When a later navigation cancels a push, Vue Router's `afterEach` and `onError` hooks tell sync when the later
navigation ends, including failure without a route change. Two URLs can share a projection, so sync matches
a failed navigation with the result of its push. A redirect to the current URL can finish a replacement
without changing that URL. A redirect blocked before it reaches sync can also finish the replacement.
If the cancelled push returns last, sync still reconciles after checking for another pending navigation.
The same check delays a correction from a pending route event until the new navigation settles.
An older failure cannot release that wait. A duplicate of the current URL can end it without a route change.
When the last observed navigation settles, sync compares state and URL again. A cancelled normalization
allows one final correction after queued redirects settle. An ignored event, `takeOver()` or disposal
still stops that correction.

A later state change published alongside a delayed route event gets its own navigation and recovery.
When another navigation is in a guard, the route event's own normalization or rollback waits for that
guard. An independent move to a different projected state takes precedence, whether it was confirmed
in the same batch or later. For example, after a click to `/d` starts saving, a guard can start waiting
on `/guard`. If the save finishes and the user opens `x`, sync navigates to `/x` without waiting for
the older guard. Editing an unrelated field leaves the guard in control.

If the save fails while the guard is waiting, a later state move supersedes the rollback. Sync reports
the failure once before navigating. This includes a rejection observed before the state watcher runs
in the same tick. A send superseded before it rejects stays quiet.

Suppose the save for `/d` fails, `/guard` aborts and an `afterEach` hook moves state to `x`. The hook
can move state immediately or after `nextTick()`. If the failure resumes before Vue runs the state
watcher, sync compares the visible page with the page the watcher last observed. In either order,
`onError` runs once and the new move pushes `/x` by default, preserving the history entry for `/d`.
If a guard blocks `/x`, sync reapplies `/d`. If it redirects to `/a`, sync applies `/a`.

Calling `takeOver()` cancels automatic rollback and still lets the new move proceed. If the handler
selects a page synchronously, that page wins. Selecting `d` again keeps `/d` and cancels the older guard.
Stopping sync inside the handler cancels the move. Calling `stop()` or disposing the scope inside
`equal` discards the pending notification and navigation.

If the new page is blocked, sync reapplies the visible route and lets the state normalize it.
If a synchronous subscriber keeps moving state away from the route and each move is blocked, sync stops
after four route sends. State and URL can then differ. If the subscriber stops after up to three moves,
the stable state can still normalize the URL. A redirect from that normalization can require a fifth
send to apply the destination. A change published after recovery looks like fresh user input.

Install sync before asynchronous guards when possible. Earlier guards can hide a navigation or reverse the
order in which two guards reach sync. For external clicks, the router exposes no start time or push promise
to recover the original order. A duplicate can first become visible in `afterEach`. If sync sees no evidence
of a replacement, it reconciles against the visible route and a normalization can supersede the hidden move.
A router without hooks can only reconcile against the route visible when the push settles and later changes.

Use valid redirect destinations. For example, redirecting to an unknown route name can reject a push
without firing either `afterEach` or `onError`. Sync can use its own rejected push promise to release a
uniquely identifiable guard. For an external push with neither hook, sync cannot observe the failure.
The guard can continue to delay automatic recovery. A later state move or successful click still gets
through, and stopping sync releases the tracking hooks.

## What a step takes from outside

A step is a function only if this list is complete. It is drawn from the documents; **a reference that needs
something not on it is a finding**, to be added here before the kernel is written.

| Taken | How a step gets it |
|---|---|
| What happened | Its input |
| The time | Stamped on the input by the runtime. A step is given the later of its input's time and the time of the step before it |
| Identifiers: of a run of a state, an entry of one, a piece of work, a timer, what is held | Made from one counter in the configuration, so none is taken from outside |
| Who asked | An ask names its asker by a token of the asker's own, and its answer is addressed to that token |
| Which system this is, where another system has to tell | Given once, when the configuration is made |
| The definitions, and how a name is resolved | Given once, when a state is started. Resolving a name must be pure |
| Limits: steps allowed, the budget of one step, how many a state may keep, how deep asks may nest | Given once, when the configuration is made |
| Rows | Read and written by handlers through the host's transaction. The kernel never sees them |
| History at execution | The input privately carries the current version of this system’s snapshot history. The step gives its successor back to the host. |
| The unit of that transaction | Given with the input, as `step(config, input, unit)`. The kernel runs each handler inside it, so the rows a failed handler wrote are undone with everything else it did |

The last row was not on this list when the reference was begun. It is the finding the list asks for: a step that
keeps the handlers before a failed one, and undoes the failed one's rows, cannot do it without a way to mark where
that handler began.

Two things follow from the rows being the store's.

- **A step is a function of the configuration, the input and the snapshot it reads.** Run again on the same three it
  gives the same result, including which values compare equal. A waiting event keeps its captured contents.
  Immediately before the step runs, the host pairs it with the history after every intervening handover.
  Replay takes that same version. A speculative branch cannot change its parent. A committed attempt keeps
  successful captures even if one handler rolled back. A store abort, unknown result or loss discards the
  attempted successor. Neither the gate nor a published configuration keeps a history checkpoint.
  Internal callers use `execute` with an explicit history when replaying or instrumenting steps.
  To instrument a kernel, spread it and replace the methods being observed. The spread keeps its
  private execution key even when both `create` and `step` are wrapped. A decorator that copies
  only string keys must leave at least one of those methods intact to identify the kernel.
  A decorator may copy the input and try several branches. Return the chosen step result so its history
  is the one kept. Bare `kernel.step` remembers a checkpoint for each new configuration. A stale input
  returns the identical configuration and cannot advance that checkpoint. Use `execute` to keep all
  handovers including ones that take no step.
- **The kernel cannot hold a handler to it.** A handler that reads a clock or draws a random number of its own is
  outside what the kernel can see. A step's scope gives it the time so that it has no need to.

Not on the list, because each arrives as an input, to the step or to the gate: what work gave, a timer's expiry, how
far the store is durable, a frame in which progress is handed over, and anything a window or another system sent.

## What goes, what stays, what is new

Against the kernel on `legacy`:

| | |
|---|---|
| **Goes** | An `async` handler, and the scopes it was given after an `await`. `outside` and `sleep`. Acquiring something outside in `setup` and giving it back in `onExit`, which a `holds` entry does. A step's `onExit`, which its state's `exit` does. `invariants`, which no state in apack declares |
| **Stays** | `on`, `internal`, `answers`, `calls` with `call` and `cancel`, `starts`, `follows`, `loads`, `arms` (one to a name or one to a key), and an answer written `{ prepare?, work, done? }` |
| **Changes** | `setup` is written `entered` at the door, and may move. A call is launched once its handler has returned, and undone with a handler that fails. `prepare` is a step with all a step may do. `done` runs whenever the answering state is active. A refusal is kept when it is returned as `answered(refuse(...))`. `run` is standing work, declared, with its cleanup in its own `finally` |
| **New** | `postpones` on a state. What a state holds, declared as an acquire and a release, an optional in-place update or a short hold function. A write of a state's own, declared on a state that is left only by its `done`. A drain of an owner. `exit` on a state. An answer that is `forward`ed (as plain data). A two-phase answer's `done` receives `scope.input`. A log that says what caused each handler, where it came from, since when its work ran, and what the step sent. At the door: a load that asks, a change written as an edit of a draft, `entered`, `defineNet`, `givenOf`, what a state starts in its shape, and a peer told by its name |

### Legacy's scope, member by member

Legacy gave an event handler everything but `ask`, `sleep`, `outside` and `defer`, and gave those four to `run` and to
an ask's handler, which were `async`. Here a handler of any kind is a step and does not wait, so what waits is declared
work: a state's `run`, a read, a two-phase answer's `work`, or a `forward`. Each member, what is written for it
here, and the claim that restoring it as legacy had it would break:

| Legacy | Here | Restored as legacy had it, it breaks |
|---|---|---|
| `snapshot` | The same: the handler's own state as it was given it | Nothing: it is restored (`handler.scope-reads-under`) |
| `armed` | On `Value`, beside `at` and `data` | Nothing: it is restored, by the track that adds `calls` |
| `read(child(...))` | The same, a value or `undefined`, as the step has it at the moment it is read. Legacy's read of a `Handle` gave `V` and never `undefined`; an address does not say its state is running, so here it is always `V \| undefined` | Nothing: it is restored (`handler.scope-reads-under`) |
| `onExit(fn)` | Inside the system, its state's `exit`, which its handlers leave what it needs in the state's data for: a step run in every leaving that is attempted, one taken back included, and what it did is taken back with the move (`handler.exit-as-left`); neither the contract's `StepScope` nor the door's step scope has `onExit`. Of apack's 8 `onExit` sites at `1b6afd4107`, the 6 that clean up outside resources — `notify.clearErrorPage(UNREACHABLE)` (`application/fe/machine.ts:361`), `releaseRepository` (`code/be/features/commit.ts:545`), the flow's flag and trigger disposers (`brain/be/flow-system.ts:615`, `647`, `655`), and `services.runHistory.stopActive()` (`brain/be/system.ts:274`) — move to a hold's `release` or a short hold's returned cleanup (run once, at release, after the commit, and only when the state really is left); the other 2 (`code/be/features/commit.ts:1108`, `library/be/system.ts:142`) are `commitInStep` cancellation callbacks that disappear when `async` answers become declared two-phase answers | `handler.no-waiting`: legacy's `fn` could return a promise, and ran at once when work called it after its state had gone, so it was outside every step. `handler.exit-as-left` places it in one, and `step.no-runtime-functions` keeps runtime closures out of the configuration |
| `defer(fn)` | In work, work's `defer`, as legacy's `run` and an ask's handler had it (`door.work-defers`). A step has none: what its state does as it is left is its `exit`, and what a state holds outside is a `holds` entry | Nothing: it is kept in work, where legacy gave it. A step has none, as legacy's event handler had none (`handler.no-waiting`) |
| `sleep(ms)` | A timer: `arms: { t: { after, expired } }` and `arm('t')` | `handler.no-waiting` and `step.takes-only-its-input`: a step that slept would read a clock, and a step cannot be resumed |
| `outside(work)` | `answer({ prepare?, work, done? })` for an ask, and `run` for a state's own work | `handler.no-waiting` and `step.function`: a handler resumed after an `await` is a function of when it resumed |
| `ask` | In an answer, `answer({ prepare?, work: async (input, { ask }) => ..., done? })`, or `forward(to)` for the same ask; for a state, a read | `handler.no-waiting` and `step.nothing-outside`: an ask made in a step is outside it before the step has left |
| `broadcast(to, e)` | `tell` of a peer | Nothing: it is the same send under the name every other send has |
| `signal` | None on a step; work has its own | `handler.no-waiting`: a step's signal could be aborted only after the step had left, when nothing in it could read it |
| `rootSignal` | Work's own `signal`, aborted when the system closes as well as when what launched the work is dropped | `handler.no-waiting` on a step; in work, `work.signal-aborts-on-close` shows there is nothing left for it to abort |

Legacy's `async ({ outside }) => { const v = await outside(fetching); return v }` is
`answer({ work: (_input, { signal }) => fetching(signal) })`, and an answer whose result needs a step after its work
is `answer({ prepare?, work, done })`, where `done` receives `scope.input` from `prepare` (or the ask's `args`) and
runs inside a step transaction. An answer that is another's ask, three lines in legacy, is `forward(to)`. A `sleep`
was a line in an `async` function and is a timer's entry and an `arm`, which a handler can also take back. What is
written as `read` and `snapshot` is written as legacy wrote it. An `onExit` that does nothing outside the system is its
state's `exit`; of apack's 8 `onExit` sites, the 6 outside cleanups move to a hold's cleanup and the 2 `commitInStep`
cancellation hooks disappear under two-phase answers. A `rootSignal` is the `signal` the same
work already has.

## What the contract has so far

`contract/index.ts` is the contract, and the reference meets all of it. A kernel exposes eight functions
over an immutable configuration. They are `create`, `step`, `read`, `run`, `stateOf`, `snapshot`, `idle` and `size`.
`run` identifies the current run at an address. `stateOf` says which state an input is for
(`step.input-names-its-state`). `size` measures what a configuration keeps
(`step.keeps-what-is-live`).

A state declares:

| Key | Is |
|---|---|
| `data`, with `given` | Its fields. Each belongs to the state that declares it: it starts as declared when that state is entered and is gone when it is left. A field marked `given` must be given |
| `initial`, `states` | The states inside it and the one it starts in |
| `on`, `internal` | Handlers of events. `internal` takes only what the state itself raised |
| `answers` | A function, or `{ prepare?, work, done? }`. `prepare` may return `prepared(input, change)` to change its state as it launches, `answered(...)` or a bare `refuse(...)` to end at once and launch nothing, or `forward(...)` to forward instead of launching its own `work`; without `done`, `work`’s value is the answer |
| `postpones` | Names kept while the state is active |
| `arms` | Timers a handler may set, one to a name, or with `each` one to a key |
| `calls` | Work a handler may call by name, each `{ kind, whenPending?, concurrency?, args?, work, progress?, done? }`: a `single` one at a time, an `each` one at a time for each key, a `many` as many as are called |
| `holds` | What it holds outside, each `{ from?, args?, acquire, update?, release, acquired?, failed? }`. `acquire` is given a `report` |
| `write` | A write of its own, `{ args?, work, done }`, launched when it is entered |
| `run` | Standing work, `{ args?, work, done? }`, dropped when it is left |
| `setup` | What it raises, tells, arms and calls as it is entered, inside the move that enters it, and the change it gives |
| `exit` | What it tells, raises, reports, calls and writes as it is left |

Settled in it, each a claim in [claims.md](claims.md):

- **What is kept** is kept under the parent of the state that postpones it, the run itself for the root, and ends
  when that parent is left: an ask as `unavailable`, an event as a trace. How many one parent keeps is bounded.
- **An entry-only hold** selects its arguments once. A short hold and a full hold with missing or empty
  `from` are entry-only. Leaving before scheduler invocation withdraws the acquisition. Leaving during
  acquisition signals cancellation and waits for release of any handle obtained.
- **Entering a nested path** installs each level's declarations in order. A parent's `entered` change
  can update a hold on an active ancestor. Descendant holds and loads see the new value on their first
  selection, whether the move names the full path or reaches the child through `initial`.
- **A changing hold** requires `args` and a nonempty `from`. The selector receives exactly these fields.
  An undeclared read is a defect. To serialize the selected fields use `JSON.stringify({ ...data })`.
  Calling `JSON.stringify(data)` directly probes `toJSON`, which can be an undeclared field.
  The selector runs on entry and when the final tuple of named values
  changes by `Object.is`. It runs once per affected step after all handlers, even on a budget halt.
  Its argument is captured as plain data. Structurally equal arguments keep the same target.
- **Updates are serial.** With `update(handle, args, scope)`, an in-flight acquisition can finish and catch up.
  A newer change skips a queued update or aborts a running one. Wait for settlement before the next call.
  Only a skipped call is known to have made no change. A started one can require restoration even on A → B → A.
  Without `update` the old generation retires. After retirement begins, even A requires a fresh acquisition
  and a confirmed release first. State exit never starts a replacement.
- **The host owns the handle.** An argument may be `undefined`. Construct sockets and other non-plain objects
  in `acquire`. The kernel knows only the slot, generation, selection, operation and plain outcome.
  The host installs published availability and revocations before any observer sees that step.
  A clean failure waits for structurally different valid arguments. Invalid selections do not enable
  a retry. Uncertain setup or teardown blocks that slot until exit.
  If an adapter cannot unwind partial setup, throw with `code: 'HOLD_RELEASE_UNCONFIRMED'`.
  Return an observable promise or explicitly reject it. If observation itself fails, setup or an update
  may still be running. The host reports uncertain cleanup, blocks the slot, and abandons a handle
  that an update might still be using. Calling `release` could race that update. Confirm cleanup
  externally before restarting an exclusive resource.
  The host preserves a cleanup failure until publication. It reports the failure if the landing is lost
  or if a store unit skips the handler. A log entry or an unrelated defect cannot discharge it.
- **Reports are internal events.** The `report` passed to `acquire` lasts until failure or retirement.
  Only the adapter's callback can submit a live report. A delayed receipt does not extend its lifetime.
  An update can report only while running. Delivery checks ownership again after postponement.
  A report from a successful update can still be handled for that applied revision.
  A listener installed by `acquire` keeps its generation lifetime even when an update calls it.
  When one resource calls another's listener, the report also carries the cause of that call.
  Cancellation follows the edit that superseded the operation. Retirement and release follow
  the exit, replacement or failure that initiated cleanup. A later selection cannot change
  that cause, even if publication, ordered release or the release failure itself must wait.
  For example, leaving a state by a user action can safely trigger a new selection through
  a cleanup listener, even when an earlier report caused entry into that state.
  Short and full holds follow the same rule when another task settles setup. The runtime
  restores the initiating call while inspecting nested thenables, validating the result and
  notifying abort listeners. A notification after setup resolves or rejects starts independently,
  even if the host has yet to receive the result.
  Another task can use the same listener independently while the call waits. The host tracks
  synchronous calls and follows async calls where the platform supplies async context
  (`AsyncContext.Variable` or Node's `AsyncLocalStorage` via `process.getBuiltinModule`).
  **Use the update's own `report` after `await` for portable feedback detection.** Without async
  context a saved listener invoked there looks like an independent notification. A task that
  inherits the caller's context can contribute its cause until the call settles. Later callbacks
  and notifications from another system start independently. Each distinct edit that closes a
  circle produces a defect, including a second edit from cleanup.
  A callback or report
  feeding its own selection, directly or through other holds, revokes availability and reports one defect.
  This includes entry-only holds and children begun after postponed events run. Only the actual
  triggering edits and entry contribute to the cause. A departed slot cannot be selected again.
  An independent edit can recover. See [the watcher example](../exemplars/open-files.ts) for how an
  external hint requests a separate stat without directly changing the files being watched.
- **A state with a write is left only by the write's `done`.** Until the write settles, any other move out of the
  state is refused, entering it again included. A stop is not refused: it gives the write up, and says so when it
  has finished.
- **An answering state left with its work unsettled** is a defect that names it, the work is aborted, and its asker
  is told `abandoned`. A stop does the same with no defect.
- **A `prepare` that launches work may not leave the state that answers.** The change it returns is refused if it
  does, since the work's `done` needs its state. One that answers at once launches nothing, and may move as any
  answerer may.
- **A path has at most one write.** A definition with a write under a state that declares one is not started.
- **A write whose `done` fails is over.** The failure is reported, and the state is then left as any other is.
- **Every start is a step**, logged as taken, refused or failed, so the log has a line for each one asked for. Past
  the limit on steps nothing but a stop is a step: a start is refused with the limit's one defect and no log.
- **An answer's `done` beside a write is a move like any other.** Where it would leave a state whose write has not
  settled it is refused, a defect, and its ask ends `failed`; where the write's `done` leaves a state whose answer's
  work has not settled, that is the defect of an answering state left. Which happens is decided by which settles
  first, and no definition is refused for it: what a `done` will do cannot be read from a definition. A state that
  must not depend on the order postpones the ask while its write is in flight.
- **A promise is no value a handler gives.** `answered(promise)` and `prepared(promise)` are refused as an `async`
  handler is. A callable `then` makes an object awaitable. A tagged result with a callable `then` or a
  `then` accessor is refused before the edit runs. The accessor is never invoked. A non-callable data
  field named `then` is allowed.
- **An outside value with a frozen top is still checked through.** Only a kernel’s own snapshots pass straight in.
- **What a handler is handed is frozen through**: an event, an ask's arguments, what work gave.
- **A definition is checked for what it is called by** before it is started: work with no `work`, a hold with no
  `release`, a handler that is no function.
- **Progress.** The host takes a snapshot on each call. Set `p.n` to 1, 2 and 3 in turn and call
  `progress(p)` each time. The asker sees 1, 2 and 3, even in one frame. Work can keep editing `p`.
  Each batch is one input. Answer progress reaches the asker as an output without a logged step.
  For a state's own work, the `progress` handler declared on its `write` or `run` runs once per
  update in the batch's step.
  A handler of progress that drops the work ends the batch. The host captures a result as it lands,
  then waits for every progress batch with outputs to leave the durability gate before settling the work.
  A log, subscriber, synchronous Vue watcher or ask progress callback can cancel the work while those
  outputs leave. The host processes their inputs and delivers any resulting abort before settlement.
  This covers synchronous and asynchronous work, including a final batch flushed at landing.
  Watchers scheduled for a later tick have no such ordering guarantee.
  Stopping the answering state abandons the ask and skips `done`. Calling `gone()` gives up the
  answer, and `done` still runs once if the answering state remains active. Both abort the signal
  when cancellation leaves the durability gate, or at close if cancellation is still held.
  Progress is ignored past the limit on steps or once the work has settled or was dropped.
  Each progress handler counts against the step's budget. Exceeding it halts the step and drops
  the rest of the batch along with what the step queued.
- **An ask made by work** belongs to that work (`by`). As soon as the work returns a result to the host,
  it gives up its outstanding asks. The host refuses queued asks and any later use of the saved `ask`,
  including local, root and peer targets. An unanswered ask ends as `abandoned`. A postponed ask leaves
  its queue and an answering job receives an abort. An answer already committed keeps its place in the
  durability gate. Dropping work also gives up its asks.
  When progress delays settlement, the host can send `landed` separately to retire outstanding asks
  before that progress releases a postponed request. This can cost an extra store step even if every
  answer already committed. Only the kernel can distinguish those held replies from unfinished asks.
  The later `settled` delivers the outcome to `done` if the answering state is still active.
- **Depth.** An ask made by the work of an answer is one deeper than the ask that work answers. At `limits.asks`
  deep the next is failed, as a defect that names the cycle from the ask it comes back to, or the whole chain.
- **What only a host does is held on a host.** A kernel is a function: it queues no input, calls nothing back and
  reaches no other system. So that an input sent while outputs leave waits, that a callback of the host's that
  throws ends nothing early, and that what ties two systems' logs carries no payload are held on the simulated host
  at stage 4 and the real one at stage 5, not by a case of the suite, which could only be vacuous.
- **The order holds are given back in.** Leaving a state aborts what it was still acquiring, in the order declared,
  then releases what it holds, in the order each came to be held. States are left innermost first, so across states
  what was entered last is given back first. An outstanding update or a borrow delays its own release and every later
  one on that exit. Retirement is immediate for all of them. Once the update settles or skips and the borrow ends,
  each release that is ready is called in order, without waiting for earlier ones to complete. What a change had let go
  before the exit, and is still borrowed, keeps its place in that order. If the gate closes, the host preserves the
  order of a published exit. An unpublished exit imposes no ordering on emergency cleanup, whether what is held is being
  updated, borrowed or neither. Separate exits can make progress independently.

  The kernel does not know of borrows. Each `release`, or the `availability` that says its slot was left, names in
  `after` what its exit gives back just before it, and the host waits for that one's release to be called.

  Acquisitions still open at an exit have no release order between them, nor with what was held: each is released as it
  lands. A state stopped in the turn it started can so give back what is held above before what is held inside. Nothing
  is lent of them after the exit, so no borrower sees it. And only what one exit lets go of is ordered. A state that is
  given the id of a handle another started state holds is promised no order between the two. One that has to use it
  safely borrows it, from the state that holds it or from inside that.
- **Limits.** The budget is looked at before each handler a step begins, from its queue or a batch of progress,
  and a move's exits run whole. A step that has a handler to begin once it has run `budget` handlers is halted, and
  its defect says how many it ran. The exits a move runs count against the budget, but a move is not halted partway,
  so what a step runs past its budget is bounded by what its last handler leaves. Past `steps`, no handler runs and
  only a stop is taken.
- **What a configuration keeps is bounded by what is live.** A state entered and left any number of times keeps no
  more once it is left than after it was left once: nothing it set, launched, kept, held or started is kept past its
  leaving. And a configuration holds no function made at run time (`step.no-runtime-functions`): every function
  reachable from it is a definition's own, read by name, and each work entry holds the plain input its work was given.
- **A limit is a count.** `budget` and `asks` are whole numbers of at least 1, `keep` and `steps` of at least 0, or
  no limit at all. `create` throws for one that is not, so no step is halted before it ran a handler.
- **A scope dies when its handler returns**, before the change the handler returned is made. An `initial`, an
  `args` or a `setup` the move calls cannot raise, tell, arm or refuse through a scope kept from the handler.
- **The kernel owns the copy.** Capture happens when an input is handed over, work settles, a handler
  returns a change or uses its scope to pass data. The source stays with its caller and remains editable.
  The snapshot is frozen through before any handler sees it, even if the change is later discarded.
  A start uses the defaults detached by `define`, even if their original source has since been revoked.
  A definition used as data must itself be plain. An executable field there fails immediately, before
  any later sibling is inspected. A valid definition used both as data and as a child stays startable.
  Only the defaults used on entry are resolved. Shared subtrees are visited once in that history.
  Sending a detached definition field as an ordinary event does not resolve the original source's default.
  The built-in scheduler captures a synchronous work result before a queued progress listener can
  edit it. Rebuilding a state from another definition reuses its work wrapper. A synchronous result
  with synchronous cleanup gets one `then` check per call. A user callback that calls other work checks
  its own return. Delivery still follows progress in the usual microtask. A promise or an injected scheduler
  hands a value over when it delivers it. A scheduler can supply `ok`, `value` and `error` as own
  or inherited data properties. The host never calls their getters. Acquisition handles remain opaque.
  A resource job returns a private receipt or a promise of it, including on adapter failure.
  The scheduler must acknowledge that receipt with `{ ok: true, value: receipt }`. Only the host
  observes the actual handle. Even `undefined` owes a release when the adapter returned it.
  A port fault before acquisition or update revokes entry and fails the selected target. A later
  distinct target can retry. After invocation it quarantines the generation and the host
  awaits its actual settlement. A `retire` input flag suppresses application handlers and requests a
  release only if a handle was obtained. The release still waits for publication. If the scheduler
  fails before invoking release, the host claims it directly. Once started, release is never retried.
  A bad acknowledgement after release starts leaves handoff unconfirmed even on adapter success.
  The host diagnoses the port fault once. A separate adapter failure is still reported.
  Before classifying a resource error the host saves the own cleanup code, even on a proxy.
  Expired report callbacks detach from their operation and cannot retain the handle through a signal.
  Close takes responsibility for pending calls and any late handle without another kernel step.
  The low-level host input rejects synthetic `reported`, `acquired`, `updated` and `released` messages.
  Replay them against the kernel directly. See [the lifecycle model](plans/row-20-lifecycle.md) for the bounds checked.
  Table builders run before this handover. A computed destination (`get at()`) is executable too. It
  runs once after the handler scope closes and the change data has been captured. A getter on `data`
  or inside it is refused without being called. With a literal destination the kernel can skip draft
  fields the move discards. With a computed destination every changed field must pass capture first,
  since the getter can return `undefined` and keep the current state. A failed capture skips the getter.
  The destination filters only the fields applied to state. An answer or prepared input sharing the
  draft table keeps its full snapshot, even if the getter edits the original table.
- **Compare snapshots with snapshots.** After `ADD(x)` the item in state is distinct from the outside `x`.
  Compare a value read back from the state or use a domain identifier. A weak table keyed by `x` misses
  when queried with its snapshot. Two distinct equal sources remain distinct. An owned value sent back
  passes through by identity at any depth. A different kernel copies it.
- **The same source can be handed over again.** Each system reuses its last snapshot of that source while
  the snapshot is strongly reachable and the contents are unchanged. Weak membership alone gives no guarantee.
  Shape, key order, enumerability, primitives by `Object.is` and child identities determine a match.
  Editing a child replaces the path to that child and keeps the other branches. This applies to module
  constants, including a default later returned by a handler. A detached definition keeps a private
  identity for the original, so starting a second definition still recognises a shared default after
  collection. While a source or such a definition lives, each live system can keep one latest snapshot,
  even if that snapshot differs from the default.
  A handler returning `answered(x, { data: { value: x } })` shares one snapshot in the answer and the
  change. So does `prepared` for work and its change. A draft may put that same value into a field
  or embed another draft node inside it. Capture resolves those references in the same traversal.
  Spreading `answered` or `prepared` preserves the meaning of the result. A helper returned directly from
  ask arguments, work or stored data still supplies its payload and change. A helper nested inside an
  answer payload remains data. Only `prepare` acts on `prepared`. As a final answer it is data
  and its change never runs. Forwarding proxies can wrap either helper or a declared refusal.
  A helper's control fields must be own data properties. A malformed helper fails the ask before any
  change is applied. The change itself can supply inherited fields. Inspection runs with the handler
  scope closed, including refusal recognition and construction of the editable copy. A declared
  refusal keeps its meaning when the caller returns the original helper after discarding the
  copy. Only the draft body can use that scope again.
- **A handler can hand over data more than once.** The invocation owns the right to use its scope,
  even if a wrapper replaces or reuses `raise`. Each direct call, emission and independent return
  gets a fresh reading. Suppose a direct edit copies a local row at 1. Discard that result, set
  the source to 2 and return the source. The answer is 2. A new getter instead fails the answer
  without running the getter. Calling the same handler explicitly a second time also sees the edit.
  Returning an original helper finishes that helper’s most recent call without running its draft
  again. Two helpers can use the same change and still keep the results of their own calls.
  An answer beside a continued change still reads its own new data. A discarded change or
  its prototype returned alone as answer data or work input gets a fresh reading too.
  In `answered(item, item)`, the answer and change share one reading. Returning just the
  original item later hands it over again. The same rule applies to a new change that inherits
  fields from an earlier prototype. An unopened plain table reads its children when handed over,
  even if a separate draft copied them earlier. Returning or throwing an independent refusal
  checks its current mark, prototype and data.
  Forwarding a helper through several handlers, including by spreading it, keeps one observation
  while the same payload travels with the returned change. This applies to answers and preparations.
  A new draft reads its inputs anew. An unreadable field left in a forwarded copy
  fails at its own path, even when a fresh alias succeeds first. Replacing the field removes
  that earlier observation. A public row reused by another draft stays editable. The final
  handover checks those edits, including a newly installed getter, without running the getter.
- **Callbacks have their own scope.** A synchronous call into another system suspends the outer handler before
  inspecting the input. Work, subscribers, cleanup and injected schedulers run outside that handler.
  Each direct call they make starts with fresh observations. The outer invocation resumes on return
  or throw. This also applies to a queued input on a busy system, late cleanup, callbacks kept
  by a peer, and both the updates and the disposer of a followed view.
  The host, runtime and work scopes install their methods together, before any argument is
  inspected. Store registration and binding providers cross the same boundary. A store reporting
  durability or loss also runs outside its caller, including the check of `committed()` before
  publication. A timer leaves the host’s timer table on arrival even when its input must wait,
  including when a clock fires before returning its cancellation function.
  A thenable can settle synchronously in a different handler. Resolving, rejecting, following
  another thenable, notifying an immediate listener and draining cleanup on abort all suspend
  that handler. Typed and raw work, what a borrow's callback returns, acquisition and release share
  this rule. The host keeps each then call in its own promise job. A direct call can follow
  synchronous links immediately. The promise `use` gives reads the `then` of what it is settled with
  once more, as every promise does, in a job no handler runs in. The borrow is over by then, so an
  object whose `then` is a function only on that second read is followed as the language follows it.
  A thenable that removes its `then` method can resolve to itself as a plain value or handle.
  The tools check uses TypeScript declarations to flag unguarded calls and callbacks at these
  interfaces. Tests exercise synchronous reentry, including calls through dynamic providers.
  Only the currently executing handler or its explicit draft body may use the scope. Check this before
  resolving a name, including when a trap runs during result inspection or a spread evaluates a
  computed destination.
  A direct call returns a fresh ordinary change with the draft applied, including in `next.data`.
  A changed row is a fresh plain object. For example, after `d.alias = { row: d.row }` and
  `d.row.n++`, both references point to the same editable row, even through a frozen container.
  Assigning a saved draft reference to a field in a later edit links it to the returned row.
  A writable or configurable property defined with `Object.defineProperty` follows the same rule.
  A locked property keeps the supplied reference until handover, as JavaScript requires.
  In a caller-created container, such as `{ row: saved }`, the link resolves at handover.
  A saved parent also follows its edited children, even after detachment. This does not rewrite
  an outside object inside a container the direct call never opened.
  Make further edits through the returned row. Returning the original change instead discards
  edits to its public copy, including edits through an alias.
  Unchanged rows and their children keep the state's frozen identity. A write to one throws.
  Replace the child on a changed parent to edit that branch. Only a reference to the caller's
  own open draft can still be a live draft when the inner call returns.
  `raise`, `tell`, `report` and `call` resolve completed references at the time of the call.
  If a row is 42 then and becomes 43 before return, the receiver gets 42 through both the
  returned row and its saved reference. State gets 43. An open draft contributes its current
  contents on each call. During inspection a proxy trap cannot use the handler's scope.
  A direct call can inspect newly assigned containers once to resolve these references, including
  a field the caller later drops. Core and reference walk graphs independently. Direct calls use
  the same rules for prototypes, descriptors and aliases as the kernels. They visit children
  depth first and build an editable copy. They leave invalid values in place for the caller to
  replace. Even after an accessor they preserve the remaining fields without invoking the getter.
  Final capture validates the copy from scratch. A surviving getter or cycle fails capture before
  the change commits or any new work starts.
  A draft that changes one existing scalar field on the root without opening a child has no
  aliases to resolve in its patch. The door can copy that patch directly. A payload that
  refers to the draft still gets its own resolved copy, and final capture checks both.
  Returning the original change reuses its inspection and the original draft result. A discarded
  copy cannot change that result. An unchanged copy can share the source snapshot through
  `raise`, `tell` and later sends, even after the source is collected if its snapshot is still
  reachable. Editing the copy after a raise leaves the raised value intact. The copy has its own
  history and cannot overwrite a newer observation of the source. A failed capture advances neither.
  Passing an unchanged row through several direct calls before handing it over preserves its
  original identity. The first successful handover selects the nearest intermediate this
  system already observed on this branch, even if it observed that intermediate after the
  last direct call. Editing a copy breaks its link to the source. A refused or aborted capture
  and a different system's observations cannot break that link.
  For example, make unchanged copies `x → a → b → c`, then send an edit of `a` and restore
  its contents. Sending `[b, c]` or `[c, b]` now shares a new snapshot. Neither restores
  the identity of `x`. All related values in a single handover consult the same incoming history.
  A direct observation determines the source's next snapshot. Until then the runtime can
  match any live delayed revision without choosing a winner among different revisions.
  Each copy keeps its own successful observation. After the direct observation the source
  cannot recover an earlier identity by restoring old fields. Starting from a detached
  default can reuse a matching delayed version without adding one to an existing history.
  This holds even when the system has seen several copies and has never seen the source directly.
  A definition records which editable copies still match at definition time. Changing or dropping
  a copy later leaves that decision intact. On entry the kernel resolves the defaults in use at
  that level together, stopping at the first missing required field. Putting a row in a separate
  field or changing the order of the selected fields preserves sharing.
  For example, take defaults from an object at revisions 1 and 2. Start a list with both
  defaults and the object at 2. Removing the object by identity leaves only revision 1, in
  every field order. Making and discarding an editable copy cannot affect that result.
  The same rule applies through intermediate copies and children that resolve to the same
  snapshot. The system reads user fields in their original order before resolving these links.
  An unchanged copy used as the first default can therefore match a later removal by source identity.
  The runtime keeps identity tokens, without retaining earlier editable objects. A long chain
  periodically drops dead intermediates that no reachable history needs. A closer observation
  can hide an older one permanently only if it applies on every branch of the relevant history.
  The [independent model](../checks/differential/composed-history.test.mjs) compares identity in
  both directions and checks field permutations, rollback, replay and independent systems.
  The kernel checks the change it actually receives. Calling a typed handler does not enable drafts
  in a raw handler.
  Only the change's own enumerable fields spread. An absent field leaves
  an earlier field alone, while an explicit `undefined` replaces it. The outer answer, `prepare`
  or `done` decides which draft fields survive a move. The same applies when a handler spreads
  another handler's change and changes the destination. A raw handler can forward a typed patch
  immediately or save it for a later call. It drops departing fields only with the original path or
  the original destination getter. Spreading a computed change evaluates the getter and replaces it
  with a path. A raw caller can preserve the getter by returning the change unchanged or copying its
  descriptors. The running definition decides which fields survive, even if the inner handler declares
  fewer. Only fields the draft produced can be dropped. If the caller adds `next.data.count`, the destination
  must declare `count` or the change fails before any prepared work starts. This holds even when a later handler
  chooses the destination or returns a saved patch. Cancelling the move keeps the local edits.
  Spreading the fields of `data` itself creates an explicit update, so each field must be valid.
  Merging several edits from one invocation preserves references to their edited rows, even inside
  another object.
- **Every successful capture counts.** A handler filtering by `!==` in `REMOVE(x)` removes an unchanged
  item added by `ADD(x)`. Edit `x`, send `INSPECT(x)`, then restore it before `REMOVE(x)` and the item stays,
  even when `INSPECT` stored nothing. If only another system saw the edit, removal succeeds. A refusal
  anywhere in the graph also leaves the whole history unchanged, including children already visited.
  [Both tables](plans/held-at-the-edge-execution.md#identity-outcomes) apply to direct and bound sends.
- **A draft can throw a refusal.** If the draft increments a row, then throws a refusal carrying
  that row, the recipient sees the increment and the state stays unchanged. Attached and detached
  rows in the refusal share the same finished edits. A getter, cycle or non-plain value in that
  payload fails the ask with a defect at the offending field. An unrelated discarded field stays closed.
- **A refusal waits its turn.** Send `{ type: 'SAVE', v: { bad: new Map() } }` during publication, then
  replace `bad` with a string. The defect still names `event.v.bad` and `Map`. A good value edited to
  become bad likewise arrives as first observed. A send from a proxy trap completes its own observation
  before returning. Its position and the identities it receives follow the enclosing handover or step.
- **What is plain.** A kernel keeps only plain data with no cycles: primitives (`null`, `undefined`, booleans, numbers,
  text, bigints, symbols), plain arrays (`Array.isArray` with `Array.prototype`), and plain objects (`Object.prototype`
  or `Object.create(null)`). It copies and freezes plain objects and arrays through every own key, text or symbol,
  listed or not, and calls no getter. Any getter, non-plain object or function (such as a `Map`, `Set`, `Date`, bytes,
  `Error`, `RegExp`, `Promise`, or class instance — including an `Array` subclass — from any realm), or cycle, at any
  depth, is refused with a message naming its path. A plain value reached twice without holding itself is kept as the
  same frozen object. A definition holding a getter, non-plain value, or cycle in its data is not defined; a change or
  answer holding one is refused; an event, an ask, or a start holding one is a defect that runs no handler, with the
  ask answered `failed`; and work that ended with one has still ended, so it is settled as `failed` and never left in
  flight. The host normalises whatever work threw into plain data before handing it to the kernel: an `Error` becomes
  `{ name, message, stack? }` with its `code` (text or number) and `cause` normalised the same way, an acyclic plain
  value is cloned into fresh plain objects and arrays (so no lying Proxy enters the kernel), and anything else becomes
  `{ name: 'Thrown', message }`. The kernel receives the status of each acquisition or release.
  It treats an ambiguous outcome as success so it requests release for anything that may be held.
  The host owns the actual handle and reports any scheduler defect as described above.
- **One observation per outside node per handover.** Inspect its prototype, then its own keys, then each
  own descriptor in order, descending into a child as it is met. A compound result is one handover.
  For example, in `answered({ saved: change }, change)`, the answer and the state use the same reading
  of `change.data`. The same applies to `prepared(change, change)`. The data walk reuses descriptors
  already inspected as controls, including fields found on a prototype. A reference back to the
  enclosing input, scheduler result or tagged helper is a cycle. Refuse it where the reference occurs,
  before a second read could hide it. Even a diagnostic that names a bad prototype in a definition
  uses the constructor descriptor already seen. Keep symbols, hidden fields, `__proto__`,
  array lengths and holes. A proxy can report indices or symbols in an order no plain object can reproduce.
  Visit them as reported and store them in ordinary JavaScript key order. A trap can affect a field still
  to be visited. The kernel never freezes the source or looks again for a lie visible only on a second read
  or a write. No source proxy enters state. Sending the same outside list again costs a full inspection.
  Sending a stored list back requires only an identity check.
- **Type limits.** At the door, the types refuse concrete non-plain kinds on string/number-keyed
  properties up to depth 16 (depth 0 = declared root, depth 16 = 16 nested property/array hops; deeper positions,
  symbol-keyed properties, and unresolved type parameters are checked at run time). Under the required TypeScript 5.7+
  and `lib: es2022` floor (also required by source use of `Object.hasOwn`), strict identity refuses `Error` and
  built-ins with the exact `Error` shape (`TypeError`, `RangeError`, `EvalError`, `SyntaxError`, `ReferenceError`,
  `URIError`, and mutable `{ name: string; message: string; stack?: string; cause?: unknown }`), while
  `AggregateError`, `DOMException`, subclasses with extra fields, `Error & { ... }`, `Readonly<Error>`,
  `Partial<Error>`, and `{ name; message; stack? }` records compile and are checked by prototype at run time.
- **The fields of a change are the ones its data lists.** A field that is not enumerable is no field of it, with a
  move or without. Data that is no plain table, `null` included, is refused.
- **What could be awaited** is an object or a function whose `then` is a function.
- **A timer belongs to the state that declares it**, whichever handler on or under that state set it. Its
  `expired` runs as that state's handler, so it lives as long as that state does. One declared with `each` is a timer
  for each key it is set for, each restarted or left as its `whenArmed` says, and its `expired` is given the key.
- **A call is launched once its handler has returned** and the change it returned is made, so its `args` is given the
  data as the change left it, and it is launched as the step leaves. A handler that fails takes its calls with it.
  What the step itself takes back, by a `cancel` or by a `restart`, is never launched: no work runs for a call its
  own step ended, and only what the step leaves in flight is launched, in the order it was called. A step that leaves
  the state of a call it made, by a handler it raised, takes that call back the same way; one launched before is
  aborted.
- **A step never begins outside what it ends itself.** What holds for a call holds for everything a step begins: the
  work of an answer whose state a handler the step goes on to run leaves, whether a `prepare` launched it or a
  `forward`, the `run` of a state it enters and leaves, a read or a view it asks for anew or no longer, a timer it sets
  and takes back, and what a state it enters and leaves holds. None of it is sent, neither its beginning nor its end, so
  no work runs, nothing is acquired and no timer is set. An asker whose answer's work it was is answered `abandoned`,
  and that is no defect, since nothing of the answer is left in flight: work that ran before has settled, and the `done`
  it settled into may be what left, and work begun in the leaving step is withdrawn before it runs. A defect is for a
  state left while work a step before launched is still in flight, and is not withdrawn.
- **A call belongs to the state that declares it.** Leaving that state, or entering it again, takes back what it has
  in flight and drops what waits for a slot, and their `done` never runs. A `cancel` does the same for the call it
  names, in the order the handler wrote it among its calls, and is undone with the handler as a call is.
- **What a call does while one is pending** is its `whenPending`: a `single`, or an `each` under one key, called
  again while one is in flight or waiting does nothing and says so in a trace, or with `'restart'` takes that one back
  and launches anew. An `each` or a `many` with a `concurrency` runs that many at once, and the rest wait in the order
  called; a `loads` with an `each` takes `concurrency` the same way.
- **A load may poll**, `every: ms` or `{ ms, first: 'after' }`: it is asked again `ms` after each read settles, with
  what it was asked, by a timer of its own for each key that its `done` sets, for as long as it is asked for.
- **A name is declared alike wherever it is.** Calls and loads are read under one `pending`, and timers under
  `armed`. A state declares no call, load or timer whose name a state above or below it declares, and two states
  that share a name declare it as the same kind with the same cardinality; a call and a timer may share a name, as
  they are read apart. A definition that does otherwise is not started. The one exception is legacy's: loads beside
  each other may share a name as one load and as a load for each key, since a load is never worse for it, and such a
  name is shown as the state that has it in flight declares it, and with nothing in flight as the first state to
  declare it does. `pending` and `armed` name everything the definition declares, and what a state that is not
  active declared has nothing in flight.
- **Keys are shown in the order they were called, asked or set**, by every kernel alike, so a reader that serializes
  what is in flight, or compares two by their text, gets one answer. A key called, asked or set anew, by a restart or
  a timer set again, counts from then and goes last, and a reader is told its `pending` or `armed` changed, since what
  it is shown did. Keys that are indices of an array come first, smallest first, as any table orders them.
- **Past the limit on steps a failure nothing handles is still a defect.** No handler runs for it.
- **A definition is checked whole before anything is started**: every table is a table, every function a
  function, a timer's `after` a time to wait. A start of one that is wrong is a step that says it was refused, and
  no definition makes `step` throw.
- **`define` refuses what it cannot settle**: a table that is not a plain object, and one that reads a field through a
  getter, in its tables or anywhere in its data. A kernel starts only what `define` built, which `defined` tells; a
  definition frozen by hand is refused. Keep the value `define` returns. Its declarations and default data
  are detached from the caller’s containers.
  The typed door checks state declarations and builder options before it copies their fields. Use an
  object literal or a table with a null prototype. A Map used as a substate or a Date passed to a timer
  builder fails at construction, before its fields could disappear. Class instances also need converting
  to plain tables. Declaration builders still receive the author's object as `this`. Each call checks the
  options as they are at that call, so the author can edit and reuse them. The completed declaration is
  detached in a separate pass.
- **Both kernels read the same frozen declarations.** On first use, the contract builds private tables
  of enumerable names with no inherited entries. This leaves the public value intact even when a declaration
  also appears in data with hidden fields. A shared child or recursive start points to the same tables.
  Within one walk, siblings reuse a list or table when its source and interpretation agree. For example,
  two states that postpone the same list of events share one indexed copy. A table used for both data and
  child starts needs two views because only the latter resolves child definitions. The temporary lookups
  are discarded after the walk.
  The tables stay available while their definition lives. A shared child alone cannot keep its parent alive
  unless the child itself refers to that parent.
  Each kernel checks the declarations at the requested address on every top-level start. Core builds its
  own indexes and the reference scans the tables. Runs and diagnostics belong to each start.
- **What is no input is a defect.** One that is not a plain object, is of no kind, or does not say what its kind must
  (where an event goes and the event itself, a table whose `type` is text; which work settled; who asks) takes no step
  and gives back the configuration it was given. `step` does not throw for it. Work that ended without saying how has
  failed. A refusal while capturing the outcome still ends the work as failed.
- **An event is a table whose `type` is text**, and it is looked at once it is frozen, when it can no longer say of
  its type what is not so. An input whose event is none is a defect. A handler that raises or tells what is none has
  failed, as one that sets a timer for no time has: a trace that nothing handles `undefined` would hide the mistake.
- **Whatever a handler's scope refuses to do fails the handler**, whether or not the handler catches what was
  thrown: what is no event, a timer nothing declares, a time that is none. A handler that could catch it and keep
  its change would have a step that did part of what it said.
- **An event is a plain object.** An instance of a class whose `type` is text is no event: a kernel reads nothing
  of an instance, so it could not tell what it was handed, freeze it, or hand the same one on to a peer.
- **Time.** An input whose `at` is no finite number is given the time of the step before it. An infinite time
  would be one no later input could pass, so it is no time.
- **A unit is not believed.** A kernel sees for itself whether a handler threw. A unit that takes its rows back
  and does not throw on leaves the handler failed, and a unit that throws by itself fails the handler it ran.
- **A handler reads what runs under it.** `read(ref)` gives its own state, or one running under its address, as the
  step has it at that moment, what a reader would be shown, and `undefined` where nothing runs there. Any other
  address fails the handler. `snapshot` is its own state as the handler was given it. What it reads is in the
  configuration, so a step is still a function of that and its input.
- **A `setup` is part of the move that enters its state, and may give a change.** It runs once what the state holds,
  writes and runs is begun and before the states inside it are entered, so what it arms, calls and tells is made
  inside that move and is never halted. A change of its fields alone is made at once, so what is entered after it sees
  it, the state it starts in included: a compound state's `initial` is read once the state is entered, from its fields
  as its `setup` left them, and the states it starts in are entered one at a time, each once the one above it is. A
  move it gives is made once the move that entered the state has entered everything, the states inside it and
  their setups included, the outermost state's first: a move is made whole before another begins. One whose state a
  move made so before it has left is not made, and a trace says so, as it does of a call its state's handler left.
- **A move a `setup` gives counts against the budget as a handler run does.** A move is not halted partway, so the
  moves its setups give are made whole, up to the budget in one move. A move whose setups would move more times than
  that is refused, and the handler that made it fails as a defect that names the budget. Halting it instead would keep
  a state entered without the move its setup gave, which no handler could tell from one whose setup moved nowhere.
  The moves are made from a list, not by recursion: a move made among them puts what its own entering gave in front,
  so each is still made whole before the next. So the budget bounds them, and never the stack, however deep the
  kernel is called. With a budget of `Infinity` nothing bounds them: setups that move to each other move for as long
  as the step runs, and the step does not end, as a step with no budget whose handlers raise each other does not.
- **A state is left through its exits.** As a state is left, its `exit` runs: innermost first, after what it started
  has been stopped, and before its timers, work and holds are taken down; in a move, before what the move enters is
  entered. Each sees its state as it was. Each is a handler of its own, logged as `exit` under the state's path, in a
  unit inside the unit of whatever left the state, and counts against the step's budget. It may tell, raise, report,
  call and write rows. What it returns is not looked at, and setting or taking back a timer and reloading are refused,
  since the state is going. One that fails is a defect and is taken back alone, and the leaving goes on. Past the
  limit on steps none runs. A move whose entering fails has run the exits of what it left, and takes back what they
  did with the rest of it, so an exit runs once in what is kept, and does nothing outside the system.
- **A store's unit is not believed.** A handler fails as one that threw where its unit throws by itself, keeps the
  handler's throw to itself, returns without running the handler, or runs it twice: `run` runs the handler on its
  first call alone, and a second call throws. A call after the unit has returned throws and runs nothing, since it
  is outside every step. A store that retries calls its unit afresh, from a new step.
- **A two-phase answer's `done` is handed what its work was given** (`answer.done-input`): `scope.input` holds what
  `prepare` returned (unwrapped from `prepared`), or the ask's `args` where there is no `prepare`, frozen and stored
  on the work entry in the configuration. The ask's declared argument type reaches `prepare` unchanged.
  Its prepared value reaches `work` with the inferred or explicitly declared type, so an external API can
  accept a list declared mutable. Both inputs are frozen at runtime. Copy a list before sorting or editing it.
  A one-step answer receives the declared argument type. In `done`, the arguments, prepared input and
  successful work result retain their declared or inferred types, including explicit `readonly` modifiers.
  These values are also frozen. If `ids` is declared as `string[]`, `args.ids.sort()` compiles but throws.
  Use `[...args.ids].sort()` to sort a copy.
- **`forward(to)` answers with another's answer**: it stores `{ to, ask, args }` as plain data on the work entry
  (carrying no runtime closure), launches `FORWARD_WORK` to ask `to` the same name with the same arguments, and
  answers with the outcome, a refusal kept with its kind and what it carries. It may be returned from an answerer, a
  `prepare` or a `done`, bare or beside a change via `answered(forward(to), next)` that stays in the answering state.
  What is neither an address, a root nor a peer fails the handler.
- **The log says where each handler's input came from.** An entry names, by its place, the entry of the handler that
  raised, told or reported what it handled in the same step (`cause`). An event or an ask may be given an `origin`,
  which the runtime sets to the tie of what arrived from another system, and the entry that takes it carries it: plain
  data frozen through with the input (a non-plain or cyclic `origin` is refused with the input). What handles work's
  result or a timer's expiry says the step the work was launched or the timer set in (`since`). And a step's log lists
  what the step sent and answered, in the order of its outputs, with no payload (`sent`). Progress handed to an asker
  is no step, so no step's log lists it.

Reconciling, in the contract and the reference:

- **What a state starts, follows and loads is asked of its data.** Each declaration is asked when its state is entered
  and again after a step that set a field named in its `from` to another value; without `from` it is asked once.
  `each` gives its keys and `args` what each is given. What it asked for before and asks for still, under the same key
  with args that hold the same, goes on as it is.
- **Three passes, in this order, each only when the one before has nothing left and the step has nothing queued**:
  begin what is asked for and not there; end what is asked for with other args or was told to reload, for the first
  pass to begin anew; end what is no longer asked for. Starting a state can queue more, so a key a later handler of
  the step puts back was never ended. This is what `reconcile.kept-identity` needs, and a single pass does not give
  it.
- **A state another started** runs at `<ref>/<name>`, or `<ref>/<name>/<key>`. A name and a key are each one part of
  that address. A name holds no `/`, and a definition with such a name is refused. A key is any text, a file's path
  for one, so its `%` is written `%25` and its `/` is written `%2F`: no two keys share a part, and `child` gives the
  address. Its `report` reaches its starter as an event the starter raised. It is stopped with the state that declares
  it, as part of that move or stop, and a `stop` input naming it is a defect that stops nothing and has finished,
  as a stop of nothing has: it follows from its starter's data.
- **A state its starter stopped says `ended`, not `stopped`**, once nothing it left is owed, naming what it gave up.
  `stopped` answers a stop an input asked for, and a runtime may wait for it. Nothing asked for this one, and another
  run may be at the same address by then, so it is said as what it is and nothing waits for it.
- **A start counts against the step's budget**, as any handler run does. A step halted while starting begins the rest
  in a later step. A state that cannot be started is a defect and is not tried again until what it is asked from
  changes.
- **The addresses under a state an input started are that state's**, for what it starts. So an input starts nothing
  at an address under such a state, nor a state above one: either is a defect that starts nothing. Two states an
  input started never share an address a declaration could ask for, so a state's starts are never refused for an
  address an input took. `a/b` and `a/c` are apart, and so are `p` and `pq`.
- **A declaration that cannot be asked** (its `each` or `args` throws, gives keys that are not text or one twice,
  gives what could be awaited, or gives a state what is not its fields) is one defect; what it has live goes on, and
  it is not asked again for the same values. A reload that cannot be asked launches nothing again.
- **A circle.** A step that hears a delivery of a declaration, a follow's `updated` or a load's `done` or `progress`,
  and would ask that declaration again for the key it delivered while its state stays active, is a circle. The whole
  step hears it: the delivery's change and that of every event the step handles after it, an internal event the
  handler raises among them. So is a step that would ask again a declaration whose asking led to the one delivered:
  what each read was begun or asked by is kept with it (`because`), so a declaration asked from `x` that sets `y`,
  beside one asked from `y` that sets `x`, is a circle where it would close. Asking again is what the reconcile does
  where a field the declaration is asked from changed and `args` now gives something other than what the key was
  asked with (`Object.is` of the fields, `same` of what `args` gives). A circle is one defect, which names the
  declaration, the fields the step changed, against what the same run of the state held as the step began, the
  delivery that led to it where that is another's, and the fix: set the field in the `done` of a call, which a later
  step takes and so hears nothing (`reconcile.circle-kept`). Where the step changed none of them, its `args` gave
  something else for the same fields, reading what it is not asked from, and the defect says to make it read only
  those. What the step changed is kept, what the declaration has live goes on, and it is taken to be asked for what
  `args` now gives, so it is asked again only when a later step gives something else. A change that leaves `args`
  giving `null`, `undefined` or `false` ends what it has, as it would anywhere; one that drops the key from `each`
  ends that key's; one where `each` or `args` throws is a declaration that cannot be asked. A start delivers nothing,
  so it is never one. This is legacy's rule (`settle`, whose `hearing` is the delivery until the step ends and whose
  `because` follows what led to what), which apack's uses need: a reword cleared where its message could not be read,
  a flow cleared where it was deleted, a tab dropped where its thread is gone. It departs from legacy in one way,
  which is strictly more permissive and changes no behaviour: a change after which `args` gives what it gave, as a
  declaration with no `args` always does, is no defect, where legacy reported one for any change to a field the
  declaration is asked from. Legacy kept that change too and did not ask again for it, so only the defect differs. It
  is kept because the reconcile compares what `args` gives and never asks the same again, so nothing could go round,
  and reporting it would mean comparing the fields beside `args` for a defect that names nothing to fix. None of
  apack's declarations relies on it: every one that sets a field it is asked from, as `type-tests/circle-apack.ts`
  writes it, is kept with no defect under legacy's reporting as under this. The door refuses at compile time each
  circle its types can see, and the graph says what it can read of the rest (The door and the exemplars; The graph
  analyser).
- **A reload** asks `args` again and launches the read again once the step has handled everything; with a key, that
  key alone. Several of one read in one step are one. A read the step itself launched has not begun to run, so a
  reload leaves it be. A handler that fails takes its reload with it.
- **What a halted step did not get to begin**, a state to start or a read to launch again, is kept and begun by the
  next step. An input that takes no step begins nothing, so nothing is launched outside a step. It is not in flight,
  so `idle` does not count it: it was reported with the halt.
- **A drain** stops every state its owner's start inputs began, with what they started, and ends when no work and
  nothing held under that owner is left, whichever stop left it. Until then a start for that owner is refused. An
  owner is a name the host gives a start; the kernel reads nothing into it.
- **A stop waits for everything under the states it stopped**, the work and holds of what they started included. One
  that finds an address empty waits for what still leaves it, and a stop of everything for all that is owed when it is
  taken. Each finishes once, with what it gave up.
- **`abandoned` says that a host waits no longer** for work that was dropped, or for the call under way of a hold that
  is being given back. It is owed no more, every stop and drain that waited for it lists it, and its slot is blocked
  until its state is left. A kernel ignores it for what was not told to end. `Kernel.owed` names what is owed under a
  number, and `Kernel.awaited` lists all that a stop or drain waits for by those numbers, lowest first.

Not there yet: peers beyond an event sent to one. A change written as an edit of the data is the door's, and the
kernel is given the fields the edit changed.

## The door and the exemplars

`door/index.ts` is what a pack writes a state through: `state<Shape, Events, Asks, Input>()(definition)` gives the
contract's definition back, having checked it. The shape says the fields of each state and which of them are given.

Builders finish before the door detaches their declarations. Then one pass adapts the handlers, wraps work
and collects call and timer kinds across the whole tree. Follow names are resolved in order once every form
has passed that check. Only the finished definition is registered for startup. The graph analyser and the
door are tested together for each handler's scope position and each option that runs work.

- **A handler reads and writes the fields of its own path.** A move into a state must give the fields that state
  marks `given`, and a field of a state the handler is not in does not compile.
- **A handler is synchronous.** An `async` function where one goes does not compile.
- **`postpones` takes the names of the state's events and asks**, and no other string.
- **A table whose work has types of its own is written through a builder it is given**: `answers: (answer) => ...`,
  `holds: (hold) => ...`, `write: (write) => write({...})`, `run: (run) => run({...})`. That is what lets the value
  `args` gives reach `work`, and the value `work` gives reach `done`, with neither written twice.
- **Work is given its input, a signal, a way to report progress and a way to ask, and nothing of its state.** What
  it may report is a type its shape names: a state's `progress` for its own work, an ask's `progress` for the work
  that answers it. Work that is named none reports nothing: its `progress` is `undefined`, and it is called with a
  signal and a way to ask alone.
- **What a builder gives cannot be written by hand.** An entry of `write`, `run`, `holds` or a two-phase answer is
  what its builder returned, and `{}` in its place does not compile.
- **A two-phase answer is the answer of the state it was built for.** Its type carries the root's shape, the
  state's path, the events it takes and raises, and the ask, so it is no answer of a state of another shape, one it
  extends included, of another state of the same root, or of a state that takes or raises other events, whose data
  and scope its steps were not written for. A table of answers written as it is takes steps
  only; a two-phase answer goes in the table the builder's function returns.
- **State data is read-only.** `Read<T>` describes the state data seen by handlers, `initial`, input selectors,
  readers and components. It protects object fields at every depth and prevents in-place changes to lists
  and tables held directly in a field. Deeper lists keep their declared type. All are frozen at runtime.
  A generic handler can return its own filtered rows as a state change. When a helper, `call` or `refuse`
  requires a mutable list, copy a list read from state data, for example `{ tags: [...data.tags] }`.
- **What the kernel keeps is plain data, so `Read` types plain objects and arrays as frozen.** A `Map`, a `Set`, a
  `WeakMap`, a `WeakSet`, a `Date`, a `RegExp`, bytes, a `Promise`, an `Error`, a function, an instance of a class,
  and a cycle are refused at run time naming the path; the door's types refuse non-plain kinds where declared (and
  `Error` only where declared as `Error`, since plain records may carry `name`, `message`, and `stack`). A field
  declared `unknown` or `any` is read as declared: neither is taken to be an object, since one may hold `null`. An
  instance of a class whose members are all public has the structural type of a table of them, so the compiler cannot
  tell it from a plain object; the kernel refuses it at run time.
- **Every function a definition gives is called unbound.** Each is typed `this: void`, so one that declares a
  `this` to read does not compile, whichever table it is in, and both kernels and the host call each through a
  local, so none is called as a method of the table it was declared in. So is the cleanup a short hold returns.
- **A field is the one state's that declares it.** A state that declares a field, as data or as given, that a state
  around it declares does not compile, and the error names the field as `Refused<'the field ... is declared by a
  state around this one'>`. The kernel refuses the same definition when it is started.
- **`isRefusal` is a guard**: it says its value is a `Refusal`, which is an `Error`, and so narrows what was caught.
  That is sound because it takes only an `Error` that carries the mark: a value that carries it and is no `Error` is
  no refusal, and the conformance suite holds every value it takes to be one. Legacy returned `boolean` and so
  narrowed nothing. The guard lets a `catch` read a refusal's `kind` without a cast. The guard and
  the kernel both check the current prototype chain and own mark, even on a refusal made by the system.
  Deleting the mark or replacing it with a getter disqualifies the value without invoking the getter.
- **`prepare` and `args` are synchronous**, as a handler is, whatever type the ask's answer has. So is what
  `answered(...)` and `prepared(...)` are given: a promise in either does not compile.
  A promise is a value whose `then` is a function. A field named `then` that holds anything else is data, and
  compiles.
- **A net is declared once with `defineNet<Net>({ resolve?, peers })`**: it returns `{ state, define, peers, resolve }`,
  where `net.state` builds a state in that net and `net.define(name)<S, I>()(def)` binds to a state named in
  `Net['here']` so its events and asks come from the net. The net names the states of its system with the events and
  asks each takes, the peers of its system, which a net with none need not name, and the views it may follow. What a
  handler tells, what its work asks and what it follows are then held to it: a name the net does not have, an event
  that state does not take and rows of another type do not compile. Neither does a name that may be one of several, nor
  work written for no net, which could ask any name.
  Use `AnyNet` to read `peers` and `resolve` across different nets. A concrete `DefinedNet<N>` keeps the builders
  tied to that net. The explicit `DefinedNet<any>` annotation opts out of that check.
- **Typed `given` fields**: `givenOf<T>()` returns the contract's own `given` symbol typed as `GivenField<T>`, so a
  data literal carries its `given` types directly and `InferShape<{ data: typeof data, ... }>` derives the shape's
  `data` and `given` fields without repeating them.
- **A peer is told and asked by its name, as a state of the system is**: `tell('backend', e)` and work's
  `ask('backend', ASK, args)`, as well as `{ peer: 'backend' }`. The door tells the two apart by the names given as
  `peers`, which a net with peers is given: a record of every peer's name and no other, `{ backend: true }`, since a
  peer left out would be a name told as a state of the system and fail where it is run. A net that names one name
  both as a state and as a peer is refused, since it says nothing of which is meant. The name is resolved the same
  way whichever it is.
- **An address `child` gave is not a name, and is no text, in a net or outside one.** `child` gives a `Started`, a
  value that holds the address as `started`, which a field may hold, an event may carry and any handler may tell, and
  it gives the same value whether the state has a net or not. Text is a name in a net, whoever is handed it and
  however it is spelled, so at the door the two are told apart by what they are and never by how they read. At run
  time a name is handed to the kernel as a `{ root }` at the address it spells, so a name of the net that spells a
  child's address never reaches the child, as the boundary below says. Only `child` makes
  one: its type has a key no handler can write. Where the shape says what the state starts, the address is typed as
  that state, by the shape alone, `Started<shape, events, asks, name>`: what is told it is held to its events, what
  work asks of it and what `forward` hands it to its asks, and what reading it gives to its value. Where the shape
  says nothing, it takes any event, since an address does not carry its definition.
- **Where a child is meant, text is refused; where an address is meant, text may be one.** The boundary, exactly:
  - In a definition, what holds a child holds only what `child` gave. Text assigned to it, and a child given where
    text is typed, do not compile.
  - Outside a net, a definition's `tell`, `read`, `forward` and work's `ask` take any text as an address held to
    nothing. That is how a definition writes its own system's addresses and other states' (`tell('s/kid', …)`, a
    system's `tell(handle, …)`). Text that spells a child's address is taken too, and reaches that child, held to
    nothing: what it is told is not held to the child's events, and reading it gives any value. A program that means
    a child's address as text writes `child('kid').started`.
  - In a net, text is a name of the net, and a name of the net reaches a root, a state an input started, and nothing
    else. A net's names are text, so one may spell a child's address, `'p/kid'`, and a definition held to that net
    tells, asks and forwards to it by that name, typed by what the net says of it. The door hands the kernel each
    such name as a target of its own, `{ root: 'p/kid' }`, which both kernels deliver only to a state an input
    started that runs at that address. Where a state another started runs there, a tell is a defect, "`p/kid` was
    told SEE as a state an input started, and `p` started it, so it was not taken", and an ask, the work's or a
    `forward`'s, is `unavailable` saying the same; the child takes nothing. A root is never started under or over a
    running state, "`q` and `q/kid` would share the addresses under one of them" or "`p/kid`: a state runs there
    already", so a name an input started is never a running child's address, and what reaches a child by a net's
    name is only ever a name an input has not started. The kernel does not fall back to the child because the
    contract says whom a name means: text alone cannot, and a name that reached a child silently would be a
    different state from the one the net types it as. Names holding a `/` are not refused, because apack's are
    `<packId>/<featureId>`, each a root an input started, so its text reaches what it always reached.
  - At run time the door adds no refusal of its own. Outside a net, text is handed to the kernel as it is, which
    takes it as the address it spells; in a net, as a root. A tell to an address nothing runs at is ignored and
    traced, and an ask of one is `unavailable`, whichever it was handed as.
  - On a program's side, `sys.child` and a window's `child` give a child's handle typed by the shape that started
    it, and `sys.at(address(…), of)` one typed by the definition `of` names, which `stop` does not compile with.
    Text reaches a child there too, by three routes, each typed by the caller: a handle is any `{ ref }`, its brand
    being optional, so `{ ref: 'p/kid' }` is a handle of whatever type it is given; `sys.at(text, of)` is typed by
    the `of` named with it, and by no state without one; and `address` takes text for both its parts, so
    `sys.at(address(text, text), of)` is typed by `of` too, though `stop` refuses it. Sent to, read or asked
    through any of them, the child is reached on both kernels. `stop`'s types refuse only the third, and a stop
    through either of the others stops nothing and is reported as a defect naming the child. A send or stop through
    any of them, to an address no state could ever run at, is a defect too, as "The runtime" says.
- **`resolve` makes the name a definition writes the name its system knows**, as where a pack writes its own
  features bare. It is given each name a handler tells, each name its work asks and each feature it follows.
  A name `resolve` refuses by throwing has failed its handler, whether or not the handler caught it, as what a
  scope refuses does, and the defect says what `resolve` said of the first it refused. This includes a draft
  edit in an answer, `prepare` or `done`. A directly called handler shares this rule with its caller.
  Catching a lookup error and returning an ordinary result, a draft or nothing still fails the invocation.
  Queued effects and edits roll back. A failed `prepare` starts no work.
  In work the ask throws, and the first lookup failure fails the work even if it caught the error. The kernel
  knows nothing of it: the door hands each handler a copy of its scope that resolves, which costs one object for
  each handler run.
- **A name is resolved once, wherever it is handed on and whatever its state declares.** `resolve` is given a name as
  the definition writes it, and what it gives is a name the system knows, which it is not written to be given:
  `pack/svc` resolved again is `pack/pack/svc`, a peer nothing joins. So the door resolves a name where a handler or
  its work hands it on and nowhere after, and a `forward`, whose name is resolved as the answer gives it, reaches the
  kernel as it was made, under every layer of the door a state's calls and timers add (`door.resolved-once`).
- **A shape may say where a state starts**, as `initial: 'name'`. A move into that state then gives the given fields
  of the state it starts in, and its definition starts there and nowhere a function picks.
  A shape that says one of several names, `initial: 'a' | 'b'`, says none: the definition may start in either, so
  a move is asked as if the shape had not said.
- **Where a shape does not say, a move into a state compiles only where the states under it are all given the same
  fields**, and gives those. Any of them may be the one entered, and a state is given the fields of the states entered
  and no other, so where they differ nothing a move could give is right for each: the move names the child, or the
  shape says where the state starts.

`type-tests/` holds each of these as a program that must not compile beside one that must.

### The forms the door expands

Each of these is written on the door and given to the kernel as a form the contract already has, so neither kernel,
the conformance cases nor the differential has any of it. `door/forms.ts` does the expanding, and
`checks/door/forms.test.mjs` runs each form on both kernels.

- **A load that asks** is `load(to, ASK, { from?, each?, args?, progress?, done })`: the door writes the work, which
  asks `to` with what `args` made. `done` is handed how the ask ended, the answer or the refusal, typed by the ask,
  rather than work that ended with an ask that ended. `progress` is handed what the answer reports, which the
  contract's work `ask` takes as a fourth argument and the host forwards from the answering work while the asker is
  live. Every form that asks takes one rule for leaving its arguments out, a load that asks, work's `ask`, a call
  that asks, a follow and a program's `sys.ask` alike: they may be left out where `{}` is a value of them, as of
  none declared, of `{}` and of an object whose every field may be left out, and are written everywhere else. Left
  out, the asker hands `{}`: the door where a load's or a call's `args` is no function or its `ask` was given no
  argument, the kernel where a follow's `args` is none, and the package where `sys.ask` was given none. A
  declaration's `args` written `undefined` is no function, as one left out is, and its ask is made with `{}`, where
  `undefined` written as what work's `ask` or `sys.ask` asks with is a value, and is handed on as it was written, on
  both kernels and across a net. Every form reads a declaration's `args` by its value, through one test (`noArgs`,
  the contract's), so none can read the key where another reads the value. `undefined` is written only where the
  arguments take it, and `void` among them is written as `undefined`, since a place that takes `void` may be left out
  where it stands last (`Written`): a union of either with anything else, an object or text, is written, since `{}`
  is a value of neither. So what an answer is handed is always a value of its arguments. A read's own work asks
  nothing, and is given nothing, as is the work of a call of the state's own called with nothing.
- **An ask or a view that takes nothing declares no `args`**, and that is the one way to say it. What its answer is
  handed is `{}`, typed `{}` (`ArgsOf`), the value every asker hands where `args` is left out, which a kernel hands
  without knowing the type, and an answer to it reads no field of it, there being none. Arguments of `undefined` or
  `void` alone, or of both, are refused wherever they are declared, with the fix as the refusal: a definition's own
  asks, the asks of each state its shape says it starts, and the asks of each state and peer of its net and its views
  are a field the definition is held to and has not, named for the fix and holding each ask or view that declares them
  (`ArgsDeclared`); a contract's are a sentence of `Matches`; and where the type of what is asked was declared outside a
  definition, a `Handle` or a `Started`, the ask's name is refused where it is asked (`DeclaredArgs`). `legacy` took
  them, and handed `{}` where they were left out, which is no value of them: since nothing at run time knows the type an
  answer declared, the only form under which no value disagrees with its type is the one that declares nothing. `never`
  and `any` are not refused, and arguments of `never` are never left out.
  An ask or a view whose shape is a union is each of its members, and one member that declares them refuses the whole,
  beside members that declare something (`UndeclaredAsk`); a union whose every member declares arguments, or none, is
  declared. What a state starts is read as far as it goes (`UndeclaredStarted`): what its shape says it starts, and,
  where its shape says nothing of it, what its definition's `starts` built, wherever in it (`DefinedStarts`); then
  what each of those starts in turn, as its shape says, however deep, a shape that starts its own kind being read
  once. A definition is refused for any of them, and a program's `start` and `startFor` for any its shape reaches. A
  definition generic over its asks or its net is held to none of this while they are not known: the refusal is a
  branch the compiler does not take while the names hang on a type parameter (`HeldToFix`), and it is made where they
  are known, where what the definition made is started, where its asks are named, where a shape says it starts it, and
  in `Matches`. A net is refused where it is named, by each definition held to it and by `system<N>()`, and a system
  held to it wherever it is used, each as what its `this` must be (`NetArgsDeclared`): the net is named by the type
  argument alone, the options may be left out, and a bound on `N` that named it would be one `N` is circular in. What
  `state` and `defineNet` make carries the names it is refused for, under the same field, as a record of them, and
  `never` where there are none (`State`'s `R`, written by `ArgsRefused` and read by `NamesIn`). It is one mechanism,
  not a table of starts beside it: an entry `starts` built carries what its state is refused for (`BuiltStart`), and
  what the definition built is read with it (`DefinedStarts`), so a parent is refused for what a child it was given
  was made with, however its shape names the child. A table of starts would say what was built; only the names make a
  refused state disagree with `AnyState` and with any state written by hand, whose `R` is `never`. So widening hides
  nothing. Taken as a state refused for nothing, as any state, as one written by hand, in a table of them or by a
  parameter of one, it is refused and the names are given. apack's registry of pack systems is that table
  (`PackSystemLogic`, a `Record` of `AnyState`). That holds in a function generic over the state's asks, shape, net or
  what it starts: there what it is refused for is a record whose names are not yet read, and a record is not `never`,
  so the state is refused until they are known; returned as made, it compiles. A made `R` has two forms, `never` and a
  record of names that are text, read with `undefined` beside them where an optional property takes it (without
  `exactOptionalPropertyTypes`), and a state whose `R` is any other type a made `R` is assignable to says nothing of
  what it is refused for: `unknown` or `any`, which is how a type says any state at all, `{}`, `object`, or a record
  whose names may be absent or are not text. A refused state taken as one is not refused there; it is refused wherever
  it is started instead, by `start`, by `startFor` and as an entry `starts` built, naming the fix (`Untold`), and a
  shape cannot name it, so no parent starts it. What is read is written under one name, `ArgsRefused`, so a function
  that returns one still emits its declarations. That leaves these limits, each named where it is met.
  - A function generic over a net is held to nothing, as any generic definition is, so made with one it refuses
    nothing itself.
  - A state made in a function generic over its asks, shape, net or what it starts, and started there, is never
    refused, at the function or at its call. A function that takes the state as a parameter whose `R` is `never`, as
    apack's test support does, refuses a made state where it is called. The hand-written state such a parameter still
    takes is the next limit.
  - A state written by hand, a declared type or a cast, carries no names, since no value made it. It is refused
    where it is started, and nowhere it is widened.
  - A `starts` whose builder is typed `any` builds what carries nothing, as `any` checks nothing.
  - A factory typed without `system`'s `this`, a binding or a parameter, makes a system of such a net unrefused,
    since `this` is compared only where the target declares one. Each of its members but `port` is refused where
    it is used, called on the system or taken from it, so its first use is. Its `port` is not held: it is the
    system as another reaches it, untyped by design, its `ask` taking arguments `unknown`, which are always written.
    And a system is covariant in its net, so it is taken as a system of any net its own is assignable to, `Net` and
    no net among them; where that net declares no such arguments, as those two do not, none of its members declares
    them, and none is refused.
- **A change may be an edit of a draft**: `{ data: (draft) => { draft.runs[id].status = 'done' } }`, wherever a
  change goes and with a move into a state that needs nothing given. The door wraps plain objects and arrays lazily
  along each accessed path, runs the edit, and finishes from the paths written without walking untouched subtrees,
  giving the kernel the top-level fields that changed, each sharing every untouched part with the value it had. A value
  reached twice is a value, not a cell: an edit through one place changes that place alone. Every walk uses a list and
  never the stack. An edit that gives something back, a promise included, or removes a field, fails its handler. In a
  move, what the edit made of a field of a state the move leaves is gone with that state. A draft's fields are typed
  writable at every depth, so a list that was read, which is not, is not assigned into one; a change given as fields
  takes it, as `Givable` says, so the two forms sit side by side. An object that was read is assigned, since a
  read-only object goes wherever a writable one does, and it is frozen: changing it in that edit fails the handler,
  and the next edit is handed a copy. Each callback of these forms is called unbound, is handed data it cannot write,
  and a load that asks is given the fields its `from` names, as every other load is.
- **Full holds get two cancellation scopes.** An update receives a signal for that call. Acquisition
  also gets `retiring` for the generation, so a watcher can stay live across canceled updates.
  A full hold can keep one handle up to date or release and replace it. See
  [the lifetime protocol](held-finished.md#lifecycle-protocol). [A deadline](#teardown) bounds how long
  either is waited for once it is told to end.
- **Work borrows what is held with `use(name, callback)`** (`held.borrow-scope`, `held.borrow-target`,
  `held.borrow-lifetime`). The callback is given the handle and a signal, and a release waits until what it
  returned has settled. Every kind of work has `use`: an answer's, a call's, a load's, a run's and a write's. No step,
  selector, lifecycle handler or adapter has it.
  - **It borrows the selection its input was chosen with**, and never a later one. The kernel says with each
    launch what that was, and the host asks it by name through `Kernel.binding`. So a file staged as the user switches
    repository is staged where it was clicked, or is refused as `HOLD_SUPERSEDED`.
  - **Whether it is granted, waits or is refused** follows from that and from what each published step said of the
    slot. It takes no step, writes no row and gives the kernel no input. Nothing says in a log that it happened.
  - **A name is one hold along a path.** A state below may not hold a name one above it holds, a short hold's
    included, so there is no shadowing for the types and the runtime to disagree on. States beside each other may.
  - **What can be borrowed is typed by `Shape.holds`**, which names each full hold's handle. A full hold that is not
    listed there works as before and has no typed name. A short hold is `private` in the contract, and no name reaches
    it.
  - **One piece of work never waits for a hold while it has another**: that is `HOLD_BUSY`, since each could wait for
    the other. What is ready is lent beside what is already borrowed.
  - **A borrower that does not finish holds up the release of what it has**, and so a stop, a drain and the next
    acquire, up to [the deadline](#teardown). It is told by its signal. Past that its instance is released once it
    returns, and never before.
- **A short hold is a function in `holds`**: `hold((data, { signal, report }) => cleanup)` compiles into a contract
  `Hold` whose `args` hands the state's data, whose `acquire` checks that the sync or async return is a cleanup
  function or `undefined`, and whose `release` aborts its signal once, then calls that cleanup and returns its result
  so the host waits on an asynchronous cleanup. Both hold forms follow one signal rule: a signal lives as long as the
  call it was handed to — a contract hold's `acquire` signal ends when `acquire` lands (held by
  `checks/differential/host.test.mjs`), while a short hold's function is the whole hold so its signal lives until the
  hold retires. Its signal aborts once on published retirement, `close()`, setup failure or exit while
  still acquiring. An earlier update can delay cleanup, but listeners receive cancellation immediately.
  A failed setup revokes its own report callback before reading the error or running abort
  listeners. If either operation synchronously notifies a different hold, its report carries
  the failure's cause. A task scheduled by an error getter runs independently, even while the
  scheduler still owes the failed call an acknowledgement.
  It has `report` (to its own state) and no `tell`: a hold that needs to tell a peer reports to an `internal` handler,
  which tells. Being a hold, one on a state left in the step that enters it is withdrawn with the rest of what that
  step began: it never runs, and nothing of it is undone.
- **What is held is released where it was acquired, and asynchronous cleanups are waited for (`door.cleanup-waited`).**
  What a state holds outside the system is released by its hold's `release` (or its short hold's returned cleanup) when
  the state is left, and the host waits on any promise returned. What work holds is released by work's `defer`, when
  the work ends or is dropped, whichever is first: cleanups run one after another, last first, each awaited before the
  next. On a normal end, work settles only once every deferred cleanup has settled, and a cleanup that throws or
  rejects fails the work once every other has settled; when work is dropped, `drain`, `settled`, and `idle` wait until
  every registered cleanup settles or is given up on at [its deadline](#teardown), and a throwing or rejecting
  cleanup is reported as a defect, never an unhandled rejection. An abort alone does not determine who handles a
  cleanup error. For example, after `gone()`
  the active state's `done` can still receive it. A step records work whose outcome loses its consumer
  in `discarded`. The host reports a cleanup failure once when that loss takes effect, including when
  a final progress callback cancels the job or shutdown prevents delivery. Once `done` receives
  the cleanup error, a later abort, loss or unknown commit still reports the store failure
  without reporting the cleanup again. If `done` was absent or skipped, an answer or defect
  must reach its recipient before the host can drop the fallback report.
  Each call owns its return check and cleanup failure. Calling another piece of work directly
  with the same signal lets the caller handle its failure. Only the work the host launched can
  register a fallback for that launch. The host checks a raw caller's actual return even if
  an inner typed call already checked an object the caller later edits. Awaiting cleanup
  preserves the return check. If a scheduler begins work after cancellation, a cleanup
  registered on the already aborted signal runs immediately. Its failure can still reach
  an active `done` until work and pending cleanups have settled. After settlement a new
  cleanup reports its own failure directly.
- **`entered` is the contract's `setup`, at the door**: it runs as its state is entered, inside the move that enters
  it, on every entry, and what it gives is the change `setup` gives, which may be an edit of a draft. A change of the
  fields alone is made at once; a move is made once the move has entered everything, the outermost state's first, and
  not where a move made so before it has left the state; each counts against the budget (the contract's `setup`,
  above). It gives no function: what is undone as a state is left is given by its `holds`. One that is written to
  does not compile, the compiler saying so, and one that gives one as it runs fails the step that entered its state.
  A state has no `setup` at the door: one written does not compile, and the door refuses it as the definition is made,
  each naming `entered` and `holds`. A move the kernel makes for an `entered` is logged as a handled entry of kind
  `entered`, naming its state, as an exit is.
- **What changes for an `entered` written before**, which was the internal handler of an event `setup` raised: it
  ran once the step that entered its state had handled what it had queued before, and not for a state left before
  its turn came. Now it runs inside the move, before the states inside its state are entered and before anything
  the step queued, so it sees the data as the move left it, and it runs for a state the step goes on to leave. A
  move it gives is made before what the step queued is taken, where before it came after. A change of its fields it
  gives is made before its state's `initial` is read, so a function `initial` chooses by it.
- **Work is given `defer(fn)`**: what it defers runs one after another, last first, each awaited before the next, once,
  when the work ends or is dropped, whichever is first. A cleanup that throws or rejects fails the work once every
  other has settled. One that throws or rejects as the work is dropped is a defect of its state, reported through the
  work's `defect`, since nothing hears how dropped work ends. A step has no `defer` and no signal: it is over before
  anything could abort it, and what is undone as a state is left is in `holds`.
- **A shape may say what a state starts**: `starts: { name: State | Each<State> }`. A definition of that shape
  defines each of them and no other, as the state the shape says, one for each key where it says `Each` and one where
  it does not.
  `child(name, key)` then takes the names started on this state or one above it, with a key where it is one of many
  and none where it is one, and a system's `sys.child(handle, name, key)` and a window's `child(name, key)` take the
  same and give a handle typed as that state. Where no shape on the path says, `child` takes any name.

An exemplar is something apack does today, written on the door and run on both kernels by the system's own host.
`exemplars/host.ts` gives that a store that keeps nothing, a clock moved by hand, and peers and views that are
functions. It does nothing a host does: it was once a second host, which had to be told again of each rule the first
had, and was found behind it more than once. Some of them, and what each settled:

| Exemplar | apack today | Here |
|---|---|---|
| `open-files.ts` | A watcher made in `setup`, kept in a module map, pushing events back with `raise`, closed in the function `setup` returns | The watcher is held: acquired and released as declared, reporting through `report` |
| `transaction.ts` | A second transaction cancels the first's call and takes its place; the first still commits and its result is lost | The write is a state. A second is postponed while one is in flight, so each commits, in order, and each result is seen |
| `listing.ts` | A handler cancels the read in flight and calls again | The read is standing work of a state the event enters again: the old read is dropped, and no handler cancels anything |
| `tabs.ts` | A surface spawns a state for each open file and keeps it among its children, so whatever changes which files are open starts and stops them | Which tabs run follows from the list of open files, and nothing starts or stops a tab but the list |
| `staging.ts` | Staging is a call for each file, asking the repository; a commit cancels the one before it | Staging is an `each` call with a `concurrency` of one, the mark a timer for each file, and a commit a `single` that restarts |
| `surface-data.ts` | Every window load asks another state, `load('brain', 'REQUEST_SURFACE_DATA', …)` | The same load, made into work by the door; `done` is handed the ask's answer or its refusal, and `progress` what the answer reported |
| `flow-runs.ts` | The next run started from every handler that ends one, each change a spread of the map, a lock released in `finally`, a log subscription made in `setup` | The state that waits picks the next run as it is entered, a run changes by an edit, the lock is deferred, and the log is followed by a short hold |

What reading apack for them found:

- **About 45 handlers cancel a call to start another**, in 15 files, and 28 more calls say `whenPending: 'restart'`.
  Nearly all are reads: listings, queries, checks against GitHub. A read that follows a state's data is standing work
  entered again, as `listing.ts` is; one a handler asks for with what the event carried is a call, and a `single`
  that restarts says at its declaration what the handlers said at each place. A few are writes to git, disk or a
  database, where the first still happens and only its answer is lost: those are a `write` with the next one
  postponed.
- **About 17 `setup`s hold something outside**: watchers, broker sessions, subscriptions, listeners. Each is a
  `holds` entry (or a short hold where nothing but its cleanup reads what it holds). Most push events back, which
  `report` is for.
- **About 15 states run their own work as they are entered** and handle its failure, which `run` and `write` are.

- **`starts`, `follows` and `loads` are written through builders**, as `holds`, `write` and `run` are, so the types of
  one entry are those of one call: what `args` gives is what the work or the started state is given, and what the work
  gives is what `done` takes.
- **A view's or a read's `args` is given the fields `from` names and no other**, since what it asks with is what it
  asks for, and a field it read and did not name could change without its being asked again. One with no `from` is
  asked once and given an empty table; `from: []` is the same, and a `from` of `undefined` is none. One that may be
  `undefined` gives `Partial` fields, and one typed `any` gives none, since it says nothing of there being any.
- **A start's `args` is given its starter's data, all of it, read once**, as legacy's `given` was: what a state starts
  with is given to it once, and a change to the data its starter read does not start it again. Its `from` names only
  what does: a field named there that changes ends the state and starts it again, given anew. One started for each
  key is given the key first, `(key, data)`, and the field of its keys starts and ends them by itself. Where that
  field changes, a key that stays is asked again, and kept where what it is given holds the same; legacy kept it
  whatever it would have been given.
- **`each` is the name of a field**, a list of text or a table by its keys, as legacy had it, and the entry is
  declared once for each key. A view's or a read's `args` is given the key first and then the fields `from` names, or
  the key alone where there is no `from`, so a keyed `args` reads `(key, from)` and an unkeyed one `(from)`. Its
  `from` does not name the `each` field, which asks it again by itself, and `each` cannot be a value that may be
  `undefined`, since whether there is one or one for each key is what the entry is. The door makes the contract's
  declaration of it (`door/from.ts`): `each` a function of the data giving the field's keys, `from` that field and
  the ones named, and `args` given the data and the key as the kernel calls it. A function as `each` is not taken at
  the door.
- **What a follow or a load delivers may not surely set a field it is asked from, where its `args` always asks.** The
  kernel reports a step that asks its own declaration again as a circle (A circle, above), and the door refuses the
  delivery its types can say surely does: the change a follow's `updated` or a load's `done` or `progress` returns, a
  load that asks included, has among the required keys of its `data` a field the declaration's `from` names, with no
  move, a move inside the declaring state, or any move of a declaration of the root, which is never left; and the
  `args` written returns a type that holds none of `null`, `undefined`, `false` and `void` (`AlwaysAsks`). A move
  that leaves, or enters the declaring state again, is not held to it: entering asks anew. Nor is a declaration for
  each key (`Circling` is none where `each` is written): a change that sets a field it is asked from may drop the key
  it was delivered for too, as `({ keys: keys.filter((k) => k !== key), page: page + 1 })` does, which the kernel
  keeps with no defect, and the types cannot tell it from one that keeps the key; the graph reads it. The error names
  the declaration by its kind and the key it is written under, the field, and the fix: `Refused<"follow rows is asked
  from the field 'page', so what it delivers may not set 'page' while its state stays active, which the kernel
  reports as a circle and does not ask it again for: set 'page' in the done of a call instead, which a later step
  takes">`. The name is read off the table the builder's entry is written in (`WrittenAs`), and a builder called
  outside one is named `this follow` or `this load`. The handler's return is inferred and the verdict sits beside it
  (`Delivering`, `Circles`), so what a change may hold is checked as it was, excess fields refused, and a draft is
  typed as it was. `type-tests/circle.ts` holds each form, and what the message names.
- **Everything else compiles, since the kernel may take it.** A change whose field may be left out, a `Partial`
  helper's included; a draft edit; an `args` that may ask for nothing, or none written; a declaration for each key; a
  change that drops or adds a key of `each`, which `from` does not name and which the reconcile asks or ends by
  itself; a change to another field, or to a field another declaration is asked from; a move that leaves or enters
  again; a call whose `done` sets the field, which is the fix the door names; and an internal event the delivery
  raises whose handler sets the field, which the kernel reports as a circle, since the step that heard the delivery
  handles it, and which neither the door nor the graph follows. The kernel keeps such a change, reporting it where it
  asks the declaration again by value, which no type says. `type-tests/circle-apack.ts` writes each of apack's
  follows and loads asked from a field through the door, every one compiling, and `checks/door/circle.test.mjs` runs
  those whose delivery sets that field on the reference and on `core/`, which keep it with no defect.
- **The door refuses no more than the kernel reports, but for two programs**: a change that gives a field it is asked
  from the very value it has, and one whose `args` gives what it gave though the field changed. The kernel takes both
  with no defect, since neither asks anything new (the one departure from legacy, A circle, above). The types cannot
  tell one value from another, so refusing the field is the only way to refuse every other value, and leaving out a
  change that asks nothing new loses nothing. A declaration for each key is not a third: the door refuses none, so
  the change that drops the key it was delivered for compiles. `checks/door/circle.test.mjs` runs each program of
  `type-tests/circle.ts` on the reference and on `core/`: the kernel reports as a circle what the door refuses, but
  for those two, keeping what the step changed, and takes what it takes with no defect.
- **Where the types cannot say, the door takes the program and the graph says it.** A `from` that may be `undefined`,
  may be one list or another, is a list whose length is not fixed or is typed `any`, or has a place typed to be one
  field or another, or any text, as data whose fields are any text gives; fields given outright as type arguments,
  which leave `args` unread; an `args` typed `any`; a change typed `any`, cast to a type without the field, or given
  by a `Partial` helper that sets it; a draft written, or cast to `any`; an `args` whose return type swallows the
  `false` beside it, as `{} | false` is `{}`; and a declaration for each key. Each compiles, and the kernel reports
  what of it asks again. `@apackdev/state/graph` says it where it can read it (The graph analyser). Refusing these by
  their types would refuse programs the kernel takes, which no program may be.
- **Nothing else delivers what could be a circle.** A start delivers nothing: what its state reports is an event, and
  that event's handler may set what the start is asked from, which starts it anew in the same step. What ends that is
  the step's budget: a state whose setup reports `X`, and whose parent handles `X` by setting `x` to `x + 1` with no
  guard, is started again and reports again within the one step until the step has run `limits.budget` handlers, 1000
  unless `create` is given another, and is halted, a defect that says how many it ran. Each round is two handlers,
  the start and the event, so `x` has risen by about 500 when it halts. A call is called, not asked from fields, so
  its `done` and `progress` may set what its `args` read. Holds, `write`, `run` and timers are asked from no field.
  An `args` that reads the data whole asks nothing again where there is no `from`: a follow's or a load's is given
  only what `from` names, and a start's reads its starter's data once. The door refuses none of them, and the graph
  says none.
- **TypeScript 7 says an ask load's circle as the error of its last overload.** A load that asks is two overloads, a
  system's and a peer's, and TypeScript 7 reports a circle in either as "No overload matches this call" with the last
  overload's error, which is the peer's. TypeScript 6 names the circle under the overload it is of. The refusal is
  the same; only the message is the compiler's.
- **The type arguments after a builder's own are legacy's**: the fields that may be named, then the field of keys,
  then what `from` was written as. A view the net names is `follow<Feature, View, Fields, Each>`, and a read of the
  state's own `load<In, Out, Progress, Fields, Each>`, each as legacy wrote it. A view of a definition that says
  nothing of its net is `follow<Args, Rows, Fields, Each>`, which legacy had no form of, and a start is
  `start<Shape, Events, Asks, Gives, Fields, Each>`, since the started state's types come first.
- **Options held in a constant are taken as they are typed.** This package compiles with
  `exactOptionalPropertyTypes`, which legacy did not, and under it an optional `from` written `from?: X` says it is
  `X` where it is there, so inference cannot see that it may be left out and requires it. A constant whose `from`
  may be left out writes `from?: X | undefined`, and is then taken as legacy took it.
- **A field marked as given is given.** A shape that writes one with a `?` is read as if it had not: a move, a
  start and `sys.start` give it, and a handler reads it as there. Under `exactOptionalPropertyTypes` a field written
  `note?: string` holds text where it is there, so it is given text, and one that may be given `undefined` is written
  `note?: string | undefined`. Legacy compiled without the flag, where the first form took `undefined` as well.
- **A started state is given the fields its shape marks as given**, its own and those of the states it starts in, by
  `args`, which is needed where it marks any. `args` gives those fields and no other, written there or not: a table
  with a field more, a promise, text and a list each do not compile. `from` names fields the state has.
- **A state that is started is one `state` made.** A definition built by `define` alone carries no shape, so the door
  has nothing to hold its `args` to, and it does not compile as one to start.
- **`key` is text where there is an `each`, and there is none to read where there is not**: `args` is not given
  one, and the scope of a view's or a read's handlers has no `key`. A field that holds neither a list of text nor a
  table does not compile as `each`.
- **The door cannot tell what a class made from a table with the same fields.** An instance with a method has more
  than its fields and does not compile; one with fields alone has the type of a table, and the kernel refuses it when
  it is given. The same is so of every place the door takes data.
- **A shape says what its state reports to the state that started it**, as `reports`, and `report` takes that and
  nothing else. A state may start only a state whose reports are events it raises for itself, since that is how they
  are handled.
- **The names `call`, `cancel`, `arm`, `disarm` and `reload` take are the shape's**, from its `calls`, `arms` and
  `loads`, and each takes a key where the name's cardinality says it is for each key and no key where it does not.
  A name the shape does not declare, or one only a state below declares, does not compile. Those `child` takes are the
  starts the shape says, where it says them.
- **`calls` and `arms` are written through builders**, `({ single, each, many }) => ...` and `({ single, each }) =>
  ...`, chosen by the shape. A call's own work takes what `args` gives, or the input it was called with; one written as
  an ask names whom it asks and the ask, and its `done` is given the ask's answer or how it failed. Whom it asks is
  named as the definition is built, or worked out as the call is made (below). Work's `ask` passes on what the ask
  reports, so a call written as one has a `progress`, typed as the ask's progress. Each update reaches it in the order
  it was reported, in one step for each batch the host hands on, so a host with a frame gives one step a frame, and each
  is handed on as it was reported, `undefined` included. The ask's progress is its `progress` as `Required` reads it:
  marking it optional adds no `undefined`, and a type that includes `undefined`, or is `unknown` or `any`, is kept as
  declared. An ask that names none, or names only `undefined`, reports nothing and gives its call no `progress`. A call
  has no `from` and no `each` field: it is asked by a handler rather than by a field changing, and its key is what the
  handler names, so its `args` reads the data whole, through `Read`, and what it was called with as read too. `pending`
  and `armed` are typed by the shape: a reader of a state that declares none sees neither.
- **A call that asks may work out whom it asks as it is made**, `each((from) => from.child('tab', from.key), 'SAVE',
  { … })`. `from` gives the data as the change of the handler that called it left it, read-only, the key of one for
  each key, what it was called with where the shape names something, and `child`, which gives what a handler's `child`
  gives for a state this state or one above it starts. It is worked out with `args`, once the handler has returned and
  its change is made, in the step that called it, because only a step has the data the handler left; a call that
  waits for a slot asks whom it worked out then. What it gives is asked as a fixed `to` is, so one naming nothing
  running is `unavailable`, as any ask of nothing is; `child` given a name none starts, and a `to` that throws, fail
  the handler that called it, as an `args` that throws does. The ask is typed against every target `to` may give: its
  name is one each of them answers, what it is given a value each takes, and it ends and reports as any of them does,
  so two children of different shapes, or two peers, may both be asked what both answer. What would be unsound is
  refused, as it is for a fixed `to`: a child beside text or a peer outside a net, where one target carries types and
  the other none, and in a net text that may be any text, which is no name of it. A fixed `to` is written as before.
  **A target whose asks are `any` is held to nothing**, as `any` is anywhere: what it is asked, with what and for
  what answer is not checked. Beside a typed target it does not loosen what the typed one takes while the targets
  stay a union. But TypeScript reduces the type of a `? :` by subtypes, and `any` makes two targets each the other's
  subtype, so where it folds them into the `any` one the typed target is no target at all, and a value it does not
  take compiles. That reaches only through an `any` in a definition's asks; the typing is left as it is.
- **A name is declared alike wherever it is**, at the door as in the kernel: a shape that declares a call, load or
  timer a state above it declares, or declares one name as two kinds, does not compile, and says which. Loads beside
  each other that share a name as one and for each key compile, and `pending` types that name as either. Loads on a
  state whose shape names none are free of the shape, so they are checked against it as they are built: one named as
  a call anywhere, or as a load above or below, does not compile. Two such loads are not checked against each other;
  the kernel refuses that pair as it starts.
- **A step's scope has no way to wait.** A handler's, an `entered`'s and an `exit`'s scope have no `ask`, `sleep`,
  `outside`, `defer`, `signal` or `rootSignal`, and an answer's scope has none of them either: using one does not
  compile. `exit` is synchronous, as a handler is.
- **`read` of what `child` gave is typed as that state's value**, or `undefined`, in a net or outside one: where it
  is, as a path of the shape that started it, and the fields that shape gives each, so `since` is read only once
  `at` says it is `busy`. One whose starter's shape says nothing of it reads as any value. `snapshot` is the
  handler's own state.
- **A forwarded answer is typed through the answer.** `forward(to)` on the answer's scope compiles only to a state or
  peer of the net, or a state this one started, whose ask of that name takes this ask's arguments and answers, refuses
  and reports within what this ask may. A `forwarding(...)` from the contract, which is held to no ask, does not
  compile as an answer. What a two-phase answer's `prepare` forwards, bare or beside a change, is held to the ask in
  the same way and is no input of its work's: the work's input (and `done`'s `scope.input`) is what `prepare` hands on
  otherwise. What `child` gave carries the asks of the state the shape that started it says runs there, in a net or
  outside one, so `forward(child(...))` holds that state's ask to this one, its progress included, and an ask that
  state does not declare does not compile. One whose starter's shape says nothing of it may be forwarded to whatever
  it answers.

## The models

A model is a small system on a model host, run by `@apackdev/orderings` under every order its parts can land in: when
each piece of work runs and settles, when what is held is acquired and released, when a timer expires, when the store
says a commit is durable or lost, and when each input from outside comes. What must hold is checked after every step
and at rest, and a failure names the order that broke it.

- **The kernel in a model is the reference**, and later `core/`: `models/index.ts` gives each model the kernel to run.
  A model of the protocol alone, written apart from any kernel, would be a second statement of the contract to keep
  true.
- **The model host is the host** (`host/`) on the simulated ports (`sim/`), and `models/world.ts` is what a model
  reads of it: one input at a time, an input sent while outputs leave queued behind them, a step's outputs done only
  when the gate lets it go, and a reader shown the configuration of the last step that left. Stage 5 gives the same
  host real ports.
- **What only a host can hold is checked on it** in `checks/differential/host.test.mjs`, under every order: that a
  gate that closes gives back what is outside and ends every ask, that a callback that throws ends nothing early,
  and that what ties two systems' logs names a system and a step and nothing they said.
- **The store can confirm a single commit or a group.** Prompt responses use their own lane and can land before
  or after an application timer. Only delayed or absent answers can trip a simulated sync deadline.
- **A timer that was taken back still expires in a model.** Its expiry was on its way, and the kernel is to take none
  of it.
- **A step commits to the store when a handler wrote a row.** A step that wrote none carries the commit it read at.
- **A stop is modelled with two stores**: one durable as far as it had said, and one flushed as it closes, which is
  durable up to all it was given, further than its word had reached.
- **The host ends an ask the gate did not, in words of its own**, so a model can tell which of them ended one.
- **What a model checks is said from the order the inputs were taken in**, not from what the kernel logged: whether a
  handler ran is asked of the handler, and what should have run of the order.
- **Every order is run, with no reduction**: nothing in a model is marked as tracked, so the search is the plain one.
  A model is kept small enough for that, and one that ran a single order is refused by its check.

## The graph analyser

`@apackdev/state/graph` (`graph/`, and the `apack-state-graph` command) reads a definition off its source with the
TypeScript checker and never runs it. For each definition it says where it starts, every move each of its handlers
can make and what began it, the timers and calls it declares and who arms and calls them, the children it starts, who
it reaches, what is dead, and what it could not read. Composed, the graphs of several files say the cycles of asks
between systems, an event or ask taken only in a state that cannot be entered, a refusal an asker does not handle,
and, when asked, a system told or asked that is not in the set and an event or ask no state in it sends. apack's pack
validators are built on it.

It is a layer that sees none of the others: it imports Node and `typescript`, and reads the door only as the types a
program it is given was checked against. It needs the compiler API of a TypeScript from 5.7 up to 7 (with `lib` at
least `es2022`, the package's compiler floor, matching `Object.hasOwn` in source and ES2022 `Error` in the door), a
peer dependency, since TypeScript 7 has none. It loads the one beside the files it reads, then the one the working
directory resolves, then its own, and passes over one with no compiler API; a program handed to it has to be one the
TypeScript it loaded made.

What it reads:

- **A definition is found by its type**: a `State` of the door, whose brand is declared in the door's library file,
  whichever call made it, `state`, `defineNet<Net>().state`, `defineNet<Net>().define`, an alias, a factory or a
  builder held in a variable.
- **The shape's states and `initial`**, written out or as a function of data.
- **Every handler's moves, from what it returns, read by its declared type**: `{ at }`, `answered(answer, next)` and
  `prepared(input, next)`. A handler of `on` and `internal` is named by its event; an answer's by its ask,
  `GET (answering)`; and a builder's by the name of its entry and the handler, `slow (progress)`, `slow (done)`,
  `lock (acquired)`, `lock (failed)`, `docs (updated)`, a timer's `patience (expired)`. These are the names a step's
  log gives what began it, which `checks/graph/inspect-graph.test.mts` holds against the reference. A handler read
  where it is written moves only where a run of it returns (below); what its type says it returns, which TypeScript
  makes of every `return` in it and of a return type annotated wider, is a move only of one not read whole there,
  read in part or not at all; a helper it calls whose code is followed is read by its code likewise.
- **A forwarded answer**: `forward(to)` moves nowhere, and `answered(forward(to), next)` moves to `next`; a `prepare`
  whose every run returns `forward(to)` launches neither its `work` nor its `done`.
- **`exit`**: moves nowhere, and reaches whom it tells. An `arm`
  in an `exit` arms nothing, since the kernel refuses to set a timer there, so a timer
  armed nowhere else is said never to be armed. A `call` there of what the state left, or a state inside it,
  declares calls nothing either, since its step leaves that state. A call there of what a state around it declares is
  called where some move out of the state left stays in the one that declares it, and not where every move out of it
  leaves that one too; where some may and some may not, it is called and said as uncertain. What could not be read of
  a call there may be any around it, as in a handler.
- **Nothing a declaration releases is listed**: a hold is listed without its `release`, and a work without its
  `finally` or what it gives `defer`. A release moves nothing: what a work's `defer` asks is in `reaches`, and what a
  hold's `acquire` or cleanup reports is in the state's own events. Listing one kind of release, a work's `defer`s,
  beside its work would make the graph say some releases and not others.
- **What a step takes back is not begun** (`step.withdraws-what-it-ends`): a timer or a call that a handler, an
  `entered` or an `exit` arms or calls, and that a state the same step then leaves declares, by
  a move out of it or into it again, is never set or launched, and what its `expired` or `done` does is not done from
  there. A step leaves by the handler's own move; by the move an `entered` gives, made once the move that entered its
  state has entered everything; by the moves out of the state an `exit` runs as it is left; and by what the handler,
  `entered` or `exit` raises, taken in the same step by a handler that leaves, or that raises what one that leaves
  takes. Only the first three cannot be halted: a move is made whole, the moves its `entered`s give and its exits with
  it, a move whose `entered`s would move past the budget being refused whole, while what a step queued is taken only
  until its budget halts it, and a halted step keeps what it ran (**Limits**, under
  [What the contract has so far](#what-the-contract-has-so-far)). The budget is the kernel's, set at `create`, and
  nothing in a definition says it. So where every run leaves by its own move, by the move its `entered` gives where no
  `entered` around its state may move first, or by the move that leaves an `exit`'s state, it neither arms nor calls;
  an `entered` around it that may move may leave its state first, and its move then is not made. Where every run
  leaves by what it queued, whichever state inside the declaring one is the case when that is taken, and no handler
  on the way throws, it is read as armed or called and said as uncertain, for the budget. Where some run may leave,
  by any of those or by what the states the step enters and leaves raise, what was raised or postponed before it, or
  what a state machine it started sends back, which of them arms or calls is not read: it is read as armed or called,
  and said as uncertain. A tell to another system is not followed into that system: what it sends back is read as an
  event from outside, as any the environment sends.
- **The forms the door expands** (`door/forms.ts`), as what the door makes of them: `entered` is the contract's
  `setup`, run inside the move that enters its state, which raises, arms and calls as a `setup` does and moves as a
  handler does, under the label `entered`, the name the log's `entered` entry for its move is read as. A state that
  enters a state whose `entered` may move out of the one being left may go on to leave it. A short hold
  (`hold((data, { signal, report }) => ...)`) runs outside any step: it moves nothing, and what it reports is its
  state's own. A change that is an edit of a draft, `{ data: (draft) => … }`, alone or beside `at`, is the change
  it is. A load that asks, `load(to, ASK, { … })`, however often it asks again and however many keys it reads at once,
  is an ask edge, and its `done` moves as any load's does. What `child` gives is the address of a state this one
  started, told and forwarded to as one, and a `read` of it is no edge. In a net, a name its `peers` lists is a peer's,
  told and asked bare as by `{ peer }`, and every other name is a root's, told and asked as by `{ root }`.
  `STATE_KEYS` says `entered` beside the contract's keys.
- **The builder tables**: `answers` as a plain table or `(answer) => ({ X: answer({ prepare?, work, done? }) })`,
  and `holds`, `starts`, `follows`, `loads`, `calls`, `arms`, `write` and `run`, each a builder written as an arrow
  whose body is the table or, for `write` and `run`, the call, or as an arrow with a body, a method or a function whose
  every return a run can end at is one. What it returns in more than one place is each read, and an entry written the
  same way in two is listed once. A `return` no run ends at is not read, as below. An entry of `calls` and of `arms`
  is read where the helper the builder is handed makes it: `single`, `each` or `many` with its options, or for a call
  that asks, `single(to, ASK, options)`, whose ask is an edge. One whose `to` is a function asks each target the type
  of what it gives allows: a name or a peer, an edge to it, and a state this one starts, an edge to that child by the
  name it starts it under, which composing leaves inside the state. One whose type allows what names none, as text
  that may be any text, is an edge with no target, said as uncertain. An `each` timer is keyed.
- **What `call` and `arm` name**: a call's `args`, `progress` and `done` run once something that can run calls it,
  and a timer's `expired` once something arms it, named as the shape names them; `cancel` and `disarm` reach the call
  or the timer and make nothing run. A call or a timer named by a value that could not be read may be any the state
  or one around it declares, and one handed on in the scope (`helper({ call })`) any at all, each said as uncertain.
- **Where a run ends**: every function read where it is written (a handler, an answer, its `prepare` and its `done`, a
  builder, `entered`, `exit`, a function `initial`, a helper it calls and a getter it returns) is
  read by the `return`s a run of it can end at and the statements a run of it reaches (`graph/flow.ts`). A `return` no
  run ends at moves nowhere and names no state, so a state only it would move to is said never to be entered, and a
  statement no run reaches tells and arms nothing; a function declared there is still read, since it is called where it
  is named. No run reaches what follows a statement that always returns, throws, breaks, continues or calls what is
  typed `never` other than on one branch of a condition or past a `?.`; a branch whose condition is decided the other
  way; a loop's body whose condition is always falsy, or what follows a loop that never ends but by a `break` and has
  none (`while (true)`, `for (;;)`, `do … while (1)`); a `catch` around what cannot throw, which is a `try` that
  evaluates only what is written out (a key computed from a literal included), calls nothing and declares nothing with
  `using`; a `case` that is neither what the `switch` is on nor fallen into, where what it is on is one literal and so
  is every label before the one that matches; one whose value an earlier `case` has, which the `switch` never takes and
  only falling into it enters; every `case` of a `switch` where a label every run works out calls what is typed `never`:
  the first label, and in a `switch` decided that way each label up to the one that matches, or every label where none
  does; and a `return` that a `finally` always ending otherwise overrides. A condition is decided by its type as
  TypeScript gives it: always truthy where every member is `true`, a number other than `0`, a string other than `""`, a
  bigint other than `0n` or an object type no falsy value is assignable to; always falsy where every member is `false`,
  `0`, `""`, `0n`, `null` or `undefined`. A name is read by the type it is declared with, not the one it is narrowed to,
  and not at all where it is declared without a value TypeScript checked, and `!`, `&&`, `||`, `??`, `?:`, `,` and `=`
  from their operands. Without `strictNullChecks` a name of any type may hold `null` or `undefined`, so only a value
  written out is always truthy. Any other condition takes either branch, so `if (n)` with `const n: number` reads both.
  A value made by `?:`, `||`, `&&` or `??` is read on each side, as a value is.
- **What never returns makes nothing** (`graph.sure-throw-makes-nothing`): a function run in a step no run of which
  returns (`neverReturns`: every run throws, calls what is typed `never` or never ends) calls, arms, tells, raises and
  moves nowhere, what it did before the throw included, since the kernel undoes a handler that throws, and a draft edit
  that never returns sets nothing; a throw on a condition, one a `catch` swallows, a call of a function typed to return,
  an async function and a hold keep what came before. An answer, `prepare` or `done` that always returns a refusal
  bare is thrown, and makes nothing too. A handler or an `entered` that always moves into a state that fails as it is
  entered, one whose `entered` never returns or always moves where that fails, or each child it may start in does, makes
  nothing and moves nowhere (`failingIn`); a `prepare` that never hands its work on launches none and runs no `done`.
- **Who it reaches**: `tell` to a name, to `{ peer }` or to a child it started, an `ask` that work makes, a
  `forward(to)`, which is an ask of the same name as the one it answers, a `reload`, an `arm` and a `disarm`. Each is an
  edge that names its target, and whether that is a state of this system, a peer of it or, for a call that works out
  whom it asks, a state this one starts (`targetKind`). Composed, a peer is the state wired as `surface:<name>` from a
  backend, and the backend wired as `<name>` from a window.
- **A circle** (`graph/circle.ts`): a follow's `updated` and a load's `done` and `progress` that set a field the
  declaration is asked from while its state stays active, where its `args` asks for something whatever it is given,
  which the kernel reports as a circle. Read as written, it is a `defect`, which fails `--check`, said as the door
  says it, by the declaration (`load list in a`), the field and the fix. What it reads as written: each value a
  handler returns, through `?:`, `&&`, `||`, `??` and `,`, past a cast or `any`, and a handler held in a name by the
  type it returns; a spread by the type it has; a draft's field assigned, counted, deleted, or changed in place by a
  method of a list, a map or a set; a `from` written out, held in a constant nothing writes, or of a tuple type; and
  a move inside the declaring state, or any move of the root's. A change that gives a field its own value is one, as
  at the door. A declaration for each key is one where the change surely leaves the field `each` names alone. What
  may be a circle is `uncertain`, saying what could not be read: a `from` that may name the field or not, a change
  whose type may hold the field or not, a draft handed on or written at a key worked out where it runs, a method on a
  draft's field not known to leave it as it is, an `at` that may stay or leave, an `args` whose type does not say
  what it gives, and a declaration for each key whose change may set the field `each` names, or whose `each` could
  not be read, and so may drop the key it was delivered for. Of an `args` that may give `null`, `undefined` or
  `false`, read by its type and, where it is written there, by each value it returns, and of a declaration with none,
  it says nothing: whether the kernel reports the change is the value it gives, which no reading of the program has.
  Nor of the field `each` names alone, whose keys the reconcile asks and ends by itself. It reads the handler of a
  delivery alone: an event that handler raises and a second declaration whose delivery asks this one again are the
  kernel's to report. A circle finding leaves the graph as complete as it was, since it says what is set and not
  where a handler goes. `checks/graph/graph-circle.test.mts` holds a case of each, and reads `type-tests/circle.ts`:
  each program there the types cannot see, it says, nothing the kernel takes is a defect, and of one the kernel
  reports by a value, or by an event raised, it says nothing. It reads `type-tests/circle-apack.ts` too, where it
  finds apack's one change it cannot read, the open folder's, `uncertain`: `folderShown` is typed `Partial` of every
  field.

**What it says is complete is sound.** A graph that says it is complete names every move the kernel can make of its
definition, as long as the program's values are what their types say. What it cannot read it says, as an `uncertain`
finding where it is, and the graph is then not complete; what that hides is what it could do from where it is. Two
checks hold it to the reference: `inspect-graph.test.mts` runs states that move for every reason a state can and
sets each move beside the graph, and `graph-oracle.test.mts` writes programs from seeds, reads each strictly and runs
it, settling the work of each call it launches, and fails where a complete graph of a program that does not lie misses
where the kernel went, a timer it armed or a call it launched, or where any graph says the kernel never does what it
did. A value whose type is wrong at run time is outside it, and nothing catches it where it runs.

The API is the one apack calls: `analyseGraphs`, `composeGraphs`, `formatGraphs`, `runGraphCli`, and the types
`StateGraph`, `GraphFinding`, `GraphEdge`, `SystemGraph`, `GraphOptions` and `ComposeOptions`. Two answers a tool that
walks definitions itself needs are the analyser's, so it asks for them rather than keeping copies:

- **`findStateDefinitions(files, { tsconfig | program })`** lists the definitions in each file, each with where it is
  (where its graph's `location` is), the call that makes it, a node of the program read, and the directive that skips
  it where one does. They are the definitions `analyseGraphs` reads and skips: a call is one by what it makes, the
  door's `State`, and by what it calls, the door's `state` or `defineNet` or a function a declaration file says takes a
  definition. What it is handed does not decide it. The door's mark that says a type is a `State` is the door's
  private key, and nothing outside the analyser reads it.
- **`STATE_KEYS`** says what each key of a definition holds, as the door reads it: a value, a step, handlers by name,
  entries of options, the state's own work or the states inside it, which keys a builder may give, and, for each kind
  of entry, which options run in a step (with where each is handed its scope), which are functions of the state's
  data, which run outside a step, and which are values. The analyser reads what each table hears with from it, and
  `graph-definitions.test.mts` holds it to the contract's `Def` and the entries' types: what each key holds, where a
  step is handed its scope by the parameter typed as one, and each option's group by its type (a function handed a
  scope runs in a step, one of the state's data first is of the data, any other function runs outside, and the rest
  are values).

Where a field no longer means what it did:

- **`GraphEdge.kind` has no `broadcast`**: a broadcast is a tell of a peer.
- **`GraphEdge.targetKind`** distinguishes `'system'`, `'peer'` and `'child'`. When the net's type and origin leave
  a name ambiguous, the analyser reports `'unknown'` and marks the graph incomplete. Closed composition skips
  the missing-system diagnostic for that edge. A peer is resolved through the wiring.
- **`StateGraph.calls` lists only the calls that can be called**, as `arms` lists only the timers that can be armed:
  a call nothing calls is a finding, said by its cause, and the ask it makes is an edge that cannot be made.

What it no longer reads, because the rewrite has no such form: `broadcast`, surfaces as a kind of their own, a
`failed` handler, `run` as a method of the definition, async handlers and what they wait on, `sleep` and `outside`.
What is not brought across: the inspector (`createInspector`), which caught at run time a move a graph did not name,
the mutants workflow, and the recorded graphs of examples.

What it does not read yet, each where it would go:

- **A builder the door may not call as it is written to be read**, which is not read and is said as uncertain: one
  that names its own `this` or `super`, which is called on the definition before it is frozen and may write any table
  of it; an async one or a generator, which gives the door no table; one with a return that is not a table written
  out (a call, for `write` and `run`), a return of nothing, or no return; one a run of which can reach the end of its
  body, which returns nothing, as the door's type refuses; and one no run of which returns, because it always throws,
  calls what is typed `never` on every run or loops for ever.

The analyser reads `entered` and the ask form of a load. A load's `every` is a value and adds no move.
The analyser advises when a handler cancels many calls. Its pass-through advisory checks event handlers
that forward to a child. A `read(ref)` adds no delivery edge.

apack's two validators run on it from a copy, outside this repository, of `validate-graphs.ts` and
`validate-machine-handlers.ts`, over fixtures in the rewrite's forms that mirror the validators' own cases:

- **`validate-graphs.ts`** relies on `analyseGraphs` with `tsconfig` and `onSkipped`, a graph's `title`, `location`,
  `events`, `startedChildren` and findings with their file, line and column, and `composeGraphs` wired by feature id
  and `surface:<id>`. All of it holds.
- **`validate-machine-handlers.ts` finds no machine** as it is. Its `stateTypeDeclFile` looks for a type named `State`
  with the properties `def` and `_`, which the rewrite's `State` does not have, and its walk knows legacy's keys:
  `holds` and `write` are not walked, `run` is taken as a handler, an `answers` builder is scanned whole, work
  included, and `prepare` and `acquired` are not handlers it knows. Copied as it is, 18 of the 21 cases pass.
- **With the validator asking the analyser**, all 21 pass: it takes its definitions from `findStateDefinitions` over
  the program it builds, in place of its own test for a `State`, and walks each by `STATE_KEYS`, holding to the
  handler rules each option `STATE_KEYS` says runs in a step or is a function of the state's data, and nothing it says
  runs outside one. Its message still names `scope.broadcast`, which the rewrite has not got; no case reads it.

## Built and awaiting evidence

[Resource lifetimes](held-finished.md) specifies when a live hold follows its inputs, how work borrows
a resource and how long teardown waits. All three are built. The defaults of teardown, 10,000 and 1,000 ms, are
provisional: apack has not been run with a slow unload or shutdown, and
[the record of row 22](plans/row-22-teardown.md#what-is-not-known) says what that run has to show.

## Open

Decided by nobody yet. The exemplars are where each is settled: an exemplar that is awkward to write is a finding
about one of these.

- **A handler above a state has to give that state's given fields** whenever it moves, since the door cannot tell
  whether the move enters the state or stays in it.
- **What a borrow is told as the system closes.** One that waits is refused as `HOLD_LEFT`, and one asked for after that
  as `WORK_DROPPED`, since its work was dropped. The [table](held-finished.md#grant-or-wait) read from the top gives
  `WORK_DROPPED` for both.
- **A hold's name that no shape lists.** One path declares a name once, and the types refuse a second only where
  `Shape.holds` names it. Where a state and one inside it both hold an unlisted `x`, it compiles, and is refused as it
  is started.
- **An adapter whose handle has no type.** `acquire: () => JSON.parse(text)` gives nothing a shape's handle can be
  told from, so a hold the shape names is refused until what it acquires is given a type.
- **A borrow that ends badly once its work is over.** Its promise rejects with the callback's own error for whoever
  listens, and is no unhandled rejection where nobody does, as with one that still waited. An error that has nothing to
  do with the cancellation is as quiet.
- **An abort listener that returns a promise.** `retiring.addEventListener('abort', close)` returns what `close`
  does, and Node throws what such a promise rejects with where no caller can catch it. It is written
  `() => void close()`, and the types do not refuse the other, since a function that gives something is taken where
  one that gives nothing is asked for.
- **What waits behind a hold that is in use.** On one exit it waits up to the whole deadline, and goes on as the hold in
  use is given up on. It could go on once the grace for borrowers is over, which gives it time of its own to end in
  and gives up the order sooner.
- **An entry for what one stop gave up, in a later one.** A stop lists what it waited for itself, and what was in doubt
  in a state that it stops. So one that is asked for after another gave up on something mentions it where the state
  that held it is there still, and does not where that has been left or stopped.
- **A borrow that outlives its work.** It is reported as a defect of its own when its time is over, and its instance
  stays as it was for whoever else borrows it. A stop of the state that did the work waits for the instance and not
  for that borrow by itself.
- **Whether a stop should give more than lines of text.** The type stays `readonly string[]`. No case here had to read
  one to decide on exclusive reuse, since the adapter could say for itself.
- **Timer names are plain strings at the door**, where the names in `postpones` are checked.

## Decided while the owner was away

Each was the owner's to decide, was needed to go on, and can be reversed:

- **The gate is a second function with a configuration of its own**, `Kernel.gate`, not part of the step's.
- **A loss and a stop each carry how far the store is durable**, so the gate lets go what was kept and drops only
  the rest.
- **An ask dropped at a stop fails as `unconfirmed`, and at a loss as `lost`.** Neither says nothing changed.
- **When the gate closes, the runtime cleans up outside by itself**, with no step, and `acquire` carries `release`.
- **Review settled these in the reference**: a path has one write; a write whose `done` fails is over; every start
  is a step; what a handler is handed is frozen; a `prepare` that answers at once may move.
- **What is held reports through `report`**, given to `acquire` and `update`.
- **`@apackdev/orderings` is a development dependency, installed from its release** by the tarball's address, as apack
  installs what other repositories supply. It is the one library a layer sees, and only `models/` sees it.
- **A state its starter stopped says `ended`**, a stop naming it is a defect that has finished, and `idle` does not
  count what a halted step left to begin. Each is above, under what the contract has so far.
- **An event is a plain object, and what a scope refuses fails its handler** though the handler catches it.
- **A value is as deep as it is**: the contract has no limit on depth, and a kernel walks a value without the stack.
- **Two values are the same as `Object.is` says, through their plain objects and arrays**: `NaN` is the same as
  `NaN`, and `0` is not `-0`. A field named in `from` has changed by the same rule.
- **Work is told to stop once.** An asker that left aborts the work of its ask, and leaving its state later says
  nothing more to it, though it is still waited for.
- **A reload names a key by its text**, and one given a key that is no text is refused, which fails its handler.
- **A state is a declaration's own only where that declaration started it.** A second declaration that gives the
  same address is a defect and holds nothing. It is one that could not be started, so it is asked again when what
  it is asked from changes, and not when the address is free.
- **What `child` gives is a value of its own and not text, in a net and outside one.** An address and a name are
  both text to a kernel, and no rule over the text tells a state's address from a name once one is handed to another
  state: the door would resolve a sibling's address. So the door gives a handler the address in a value only `child`
  makes, and in a net resolves all text. Outside a net no text is resolved, but text given for a child would let text
  stand where a child is meant, and a definition would hold another value for the same child once it moved into a
  net. One value everywhere costs a definition with no net a copy of its scope for each handler run, as a net's does.
- **Addresses are compared by what they hold.** `child` makes a value each time it is asked, so two of one state
  are equal by `started` and not by `===`. One value for each address would hold only for as long as nothing
  copied it, and what an event carries to another system is a copy.
- **What is told is an address, a root or a peer, and anything else fails the handler.** A kernel took whatever was
  not text as a peer and sent to no name.
- **A root is a target of its own, `{ root }`, and reaches only a state an input started.** A net's name is text,
  which may spell the address of a state another started; handed to the kernel as text it reached that state, which
  the net types as a different one, and nothing said so. Handed as a root, the kernel holds it to the state an input
  started there: a tell to a state another started is a defect naming the address and its starter, and an ask is
  `unavailable` saying the same. The kernel decides it, since only the kernel knows who started what runs at an
  address; the door decides only that a net's name is a root. apack's names are each a feature an input started, so
  what they reach is unchanged (`handle.root-is-a-root`).
- **A name `resolve` refuses fails the work that asked it, as it fails a handler.** A name there is none of is a
  mistake in the definition and no way an ask ends, so it is not an outcome work could take a fallback from: the
  ask throws, and work that catches it has failed all the same once it ends. An ask that was made always ends
  with an outcome; this one was never made.
- **Names are resolved in the door, and the contract has none of it.** A resolver a kernel applied would cost
  nothing for each handler run, and would be one more thing both kernels and the cases hold; the door's costs an
  object and touches neither.
- **The session that proposed the clean room had read the old kernel**, so it reviews and a fresh session writes
  `core/`. The owner lifted the clean room on 2026-12-07: anyone may read anything, and what stays is that whoever
  writes a part does not review it.
- **The host is one program over ports**, and the simulated host is that program on simulated ports. A model host
  apart from it would be a second driver to keep true, and the first to be wrong unseen.
- **The kernel is held to the reference input by input in `checks/differential/`**, by the session that writes
  `core/`, on programs drawn from a seed. That check is measured with the mutants of the reference before any claim
  is marked held by it, and no second generator of programs is written.
- **A value is as deep as it is**: the contract has no limit on depth, and a kernel walks a value without the stack.
- **An ask made of a system that has closed ends at once**, as the kind its close was.
- **An asker's name is one open ask's.** The kernel answers an ask by the name of whoever asked, so the host
  refuses a second ask under a name that has one open, by throwing. An ask given no name, and one work makes, is
  given a name no open ask has. Inputs reserve their order before the host reads an ask's options
  or a raw input's fields. A throwing option releases its place and leaves nested asks intact.
  A nested departure can cancel the enclosing ask, but an earlier departure cannot give up a later ask.
  If a nested duplicate is discovered only after its call returns, the host ends that ask as
  `unavailable` or reports a defect for a raw input. Neither duplicate reaches the kernel.
- **A name whose asker has gone is that ask's until its answer can no longer leave.** The answer to an ask that
  was given up may be held for the store still, and it leaves by the name. So the host keeps the name until the
  store is durable to the commit by which the kernel was told the asker had gone, and refuses an ask under it
  until then; on a store that holds nothing back, and where nothing is held, the name is free once the kernel has
  been told. It is kept from when the asker goes, not from when the kernel is told: an asker that goes while
  outputs leave is told to the kernel after them, and what tells it would give up an ask made under the name
  in between.
- **Rows a view hands as it is followed are rows of it.**
- **The package's kernel is `core/`**, in one line of `package/index.ts`. The reference stays the kernel the cases
  and the differentials hold `core/` to.
- **The host stabilises reads across kernels.** A kernel can construct a value on every read or keep a data
  object across a move. For each address sharing that object the host reuses its view while the destination,
  pending work and armed timers still match. The first address needs no map. A snapshot lists array indices
  first in numeric order, then the remaining names in code-unit order. The kernels can represent values
  differently while components see the same changes in identity.
- **Each installation of the Vue binding publishes a whole step before ordinary subscribers run.**
  It stages the running status, run number and data of every changed address before updating reactive
  versions together. A synchronous watcher reading a parent and child sees the same step even through
  cached computed fields. A reader of an unchanged
  field keeps its previous value without running again. Watchers spanning separate installations can see
  those installations publish in turn.
- **A system is made for a kernel**, `runtime(kernel)`, which is given a clock; the package's `system` is
  `runtime(core)` on the real clock unless it is given one.
- **What is told to a name no peer has goes to every system attached**, and with none attached it is a defect.
- **A step is one transaction of a real store, and each handler a savepoint in it**: the store is told a step is
  over when it is asked for its commit.
- **Work asks a peer as it tells one, `ask({ peer }, name, args)`**, and the first system joined is asked. It is
  what a window state asking a backend system needs, which is most of what apack's windows do. The kernel has no
  part in it: work is outside a step, so the host hands the ask to what is outside with the step that launched the
  work, and gives it up when the work ends, is dropped or the system closes. Work whose asker has left is told to end
  but not dropped while a `done` waits for it, so what it asked goes on. A peer that is told never answers,
  and with no system joined a peer is `unavailable`, as a name nothing runs under is.
- **Work asks a state its own started by the `Started` it was handed**, as a handler tells one.
- **Work and an acquire are given a real `AbortSignal`**, typed as one where the program is compiled against one.
  What listens to it is the program's: a listener that throws is its uncaught error, as it is of any signal, and
  no fault of the host's, which cannot catch it. A signal is kept while what it was given to runs: work that ended
  and what was acquired are told nothing when the system closes, and what was dropped is no longer live as its
  listeners run, so one that asks a peer asks nothing.
- **`defined` is the package's too**: apack tells a state the door built from a table that looks like one.
- **A view that fails is the program's to say in its rows**: apack's rows are its own envelope, ok or not.
- **`within` is the package's**, since every component that reads a state needs it.
- **An author writes lifecycle forms as `entered`, `exit` and `holds`.** `entered` and `exit` are steps: what a
  state does as it is entered, which may move, and as it is left. `holds` (including its short function form) is for
  what is outside, undone as the state is left. The door has no `setup`: `entered` is the contract's `setup` under the
  name an author reads, so there is one form for a step on entry and not two that differ only in whether they move, and
  a `setup` that gave a cleanup, as legacy's did, is not written as an `entered` that gives one. The door expands a
  short hold into a contract `Hold`, so a kernel has only one hold form. A move an `entered` gives is the contract's
  `setup`'s (**A `setup` is part of the move that enters its state**), so it keeps every guarantee a `setup` has: it
  runs inside the move that enters its state and is never halted.
- **A step has no `onExit`.** Neither the contract's `StepScope` nor the door's step scope carries `onExit`. What a
  state does inside the system as it is left is its `exit`, and what is undone outside is given by its `holds`
  (a hold's `release` or a short hold's returned cleanup). What a handler would have given `onExit`, it writes into its
  state's data for the `exit` to read, which a handler that fails takes back. A handler that leaves the state in the
  change that writes it is leaving anyway, and an exit sees its state as it was, so it does the work itself.
- **An exit may raise**, and what it raises is handled in the step that leaves its state, by whatever is then active
  to handle it. It is refused only what needs its state to stay: a timer and a reload. Its log entry is
  named by the state's path, the root's empty.
- **An exit may call**, as a handler does, once it has returned: what a state that stays declares is launched, what a
  state it leaves declares is never launched, since the step leaves it, and an exit that fails has called nothing.
- **A step's exits see the state they leave.** A move leaves before it records where it went, so an exit reads its
  state where it was.
- **`since` is said for what work gave and for a timer's expiry**, and not for an acquire's: what is held is not
  launched by a handler that could be the cause.
- **`cause` is said only within a step.** What was kept in an earlier step and is handled now names no cause, since
  the entry it would name is in another step's log; `origin` is what carries across.
- **Progress handed to an asker is no step, so `sent` does not list it**, though it leaves the system as a send
  does. Logging it would make each batch a step that runs no handler: a step number, a count against `steps`, and a
  pass through the gate, which is durability work for something that writes nothing. `sent` lists what a step
  sends: tells of peers and answers.
- **A forwarded ask's progress is passed on** to whoever asked, in order, as legacy's forwarding through work's `ask`
  did: work's `ask` takes a `progress` sink, and `forward`'s work reports what it is handed as its own. Where the
  target's asks are known, a state or a peer of the net, or a state this one started that its starter's shape says,
  whether or not there is a net, `forward(to)` compiles only to an ask the target declares whose progress is within
  this ask's.
- **An exit is a step, and does nothing outside.** It runs in every leaving that is attempted, one taken back
  included, and what it did is taken back with it. Running it only once a leaving is known to be kept would part it
  from the step that leaves, where it tells and raises. Outside work at a leaving is a hold's `release` (or a short
  hold's returned cleanup).
- **A unit runs its handler once, while it runs.** One that returns without running it, or runs it twice, fails
  it, as one that throws does; a call after it returned is refused and runs nothing.
- **What a configuration keeps is held by a measure**: `Kernel.size`, one for each field, place and entry of what it
  keeps, which each kernel counts in its own representation. Two kernels need not measure alike; each must keep no
  more for a state left many times than for one left once.
- **`rootSignal` is not restored.** Every piece of work's own `signal` is aborted when the system closes
  (`work.signal-aborts-on-close`), so it would be a second name for the same signal on work, and a signal on a step
  would be aborted only after the step left. apack uses it nowhere.
- **`read` of a started state is typed by its value**, which what `child` gives carries from the shape that started
  it, a `Started` in a net and outside one, or `undefined`. One whose starter's shape says nothing of it
  reads as the contract's `Value`.
- **What `child` gave, beside text or a peer, is refused, even where the state it started would take it.** A call is
  held to one target's types, and `early ? child('kid') : 'x'` is two targets, one of which carries none. A net
  refuses the same union, since none of its overloads takes it, and outside one it is refused rather than taken as
  any address. Two children are refused as well where the form is held to one target, as a tell and a `forward`
  are; a call that works out whom it asks is held to each of them instead. A program that means text says so,
  `child('kid').started`, and is then held to nothing, as any text is.
- **A peer is listed to `defineNet` as a record, `{ backend: true }`**, and not as a list. A record of exactly the
  net's peers is a type a compiler checks in one step; a list of exactly them would have to be every order of them. A
  net with no peers need not be given the record, and one given it names none. A record is a value, and one wider than
  the compiler sees reaches `defineNet` as it is, so a name is a peer only where it is listed as `true`, and a system
  refuses to run a name as both a state of its own and a peer: `defineNet` cannot, since what the system's states are
  is a type it is never given. The runtime refuses it in two places. Where a caller starts a state, `start` throws.
  Where a state starts another, the kernel has started it within a step, which only its starter can undo, so the
  host tells the runtime of every running address a step changed as it takes that step (`Outside.runs`): a state
  may be started again at an address another ran at, under another definition. The runtime finds the definition
  through the `starts` of the states on its starter's path, from the one a caller started down, and where it may
  not run, that is a defect and the state the caller started is stopped, with what is under it, ahead of every
  input waiting. Several stops one step asks for are taken in the order the step changed what was refused.
  A tell or an ask of a peer under a running state's name reaches neither, which covers what such a state told
  in the step that started it. What another state told it by its address in that same step reached it.
- **A definition is inferred whole, to be held to what its shape says it starts.** A `starts` builder gives a table
  its definition writes, and a compiler checks what a function gives by assignability alone, so a start the shape does
  not say would pass. `state` and `defineNet` take the definition as a type of its own, bounded by what the shape
  allows, and refuse one whose `starts`, at any depth, names a start its shape does not. Once any state of the shape
  says what it starts, `child` is typed by what they say, so a state whose shape says nothing starts nothing. A builder
  whose result is typed as the shape's table and holds another name besides is beyond it: the type it gives has no
  other name, and what a state starts is not known at run time.
- **A load that asks hands its `progress` what the answer reports**, one update at a time, through the `progress`
  sink work's `ask` takes, so nothing in the contract moved for it.
- **Work is given `defect(error)`, in the contract's work scope and the door's `WorkGiven`**, for what went wrong
  that no outcome of it can carry. The host reports it as a defect of the state the work is of, whether or not the
  work is still live. A cleanup that `defer` ran as the work was dropped is what needs it: the kernels discard what
  dropped work ends with, so its failure had nowhere to go, where a hold's cleanup has the hold's release.
- **A window's `child` is `child(name, key?)`**, typed by the shape of the state it is asked of, and takes no
  definition.
- **`Cancelled` is the package's error for what was given up before it finished**, for a program to throw and test
  for. The host does not abort with it: a signal's reason is the platform's.
- **A circle is legacy's: a step that asks again a declaration whose delivery it heard** (A circle), as the owner
  approved for apack's uses: the whole step, what led to what, the change kept and the declaration asked again only
  for a later change. A change that asks for nothing, drops its key, or asks the same is kept with no defect, the
  last where legacy reported one, since no behaviour differs.
- **The door refuses only a circle its types say is sure** (The door and the exemplars): a required field the
  declaration is asked from, where its `args` cannot ask for nothing and it is not declared for each key, as the
  owner approved. Every follow and load apack declares compiles as it is written. Where the types cannot say, the
  graph says it, rather than the door refusing programs the kernel takes.

## Not in the first build

Three things the RFC decides as the direction and does not schedule. Each is a `proposed` claim, which needs no
evidence until somebody decides it is built:

- a step replayed after a write conflict, and a system started from the rows a crash left (RFC section 11.1);
- a state that holds the launches under its parent while it is active (section 11.3);
- a paused schedule that owes one run for each trigger (section 11.4).

What is brought across from `legacy` and not rewritten, the inspector, the Vue binding and the testing kit, brings its
own claims when it arrives.
