# Handoff

Where the rewrite stands. One file, rewritten as it moves; the history is in git.

## Who does what

The owner lifted the clean room on 2026-12-07: anyone may read anything. Whoever writes a part does not review it.

| Session | Does |
|---|---|
| state (rfc) | The contract, the reference, the cases, the door, the exemplars, the models, the host, the tooling |
| core-kernel | `core/`, its check against the reference input by input, and parity with `legacy` for state authors |
| clean-room | Reviews every pull request, to break it |

## Pull requests through #229

| | Holds | State |
|---|---|---|
| 191 to 194, 196, 197, 199 to 201, 204 to 209 | Ledger, contract, reference, cases, door, exemplars, gate, progress, reconciling, models, deep values, the host and simulated ports, the runtime, the door for a net, the package | Merged |
| 195, 198, 203 | `core/`, in three slices, by core-kernel | Merged |
| 210 | What apack needs of the package: work asks a peer or a state its own started, a real `AbortSignal`, typed refusals, `within`, exports | Merged |
| 211 | The package's system is made from `core/`, and the host settles read identity and snapshot order | Merged |
| 212 | The differential marks: `checks/differential/`, each mark placed with a mutant only its check kills | Merged |
| 213 | This file as it stood before parity | Merged |
| 214 | Type-tests for the inferences the door already made | Merged |
| 215 | Door typing: readonly data, `this: void`, invariants typed by their state, field redeclaration refused, two-phase entries typed by their state, `isRefusal`, optional progress, `from` | Merged |
| 216 | The forms apack writes, expanded into the contract's own: typed children, `load(to, ASK, …)`, draft updaters, `effect`, `entered`, `tell` on both sides of a net, `Matches` and the type helpers | Merged |
| 217 | `read`, `exit` and `onExit`, `awaits` and `forward`, the step log's `cause`, `origin`, `since` and `sent`, `rootSignal` shown replaceable | Merged |
| 218 | Delivery readable after work ends, frames and `windowFrame`, awaited sends, `waitFor`, typed systems and peers, `sys.stop`, Vue template type-tests, `fromEvents` | Merged |
| 219 | The graph analyser, `@apackdev/state/graph`, reading the rewrite's definitions, held by its own checks and an oracle run on both kernels | Merged |
| 220 | `calls`, keyed timers, typed `pending` and `armed`, call-as-ask progress, load `concurrency` and `every`, typed `reload` | Merged |
| 221 | A step never begins what it ends itself | Merged |
| 222 | The inference parity table below; optional `peers`; `args` left out | Merged |
| 223 | This file, rewritten for parity | Merged |
| 224 | An ask or a view that takes nothing declares no `args`, and what a state is refused for carried as `State`'s `R` | Merged |
| 225 | One child form, `Started`, everywhere; a call that works out whom it asks; a net's name handed on as `{ root }` | Merged |
| 226 | Three lifecycle forms, `entered`, `exit` and `effect`, with `onExit` and `defer` kept where they acquire | Merged |
| 227 | The circle rule: `legacy`'s on both kernels, refused by the door where the types know and reported by the graph | Merged |
| 228 | This file, after round 2: pull requests 223 to 227, the gates, what is left | Merged |
| 229 | The graph reads a step that never returns as making nothing, as it reads a bare refusal, a move into a state that fails as it is entered and the work a `prepare` never hands on, and a draft edit by where its runs go | Merged |
| 230 | A forward resolves a name once, whatever its state declares: a peer was asked as `pack/pack/svc` where the state declared calls or timers for each key; a key given to a timer or a call not for each key reaches the kernel, which refuses it | Merged |

224 to 227 are the four author-facing changes the owner approved on 2026-12-08 against `master` a557f53; 224 and 226
depart from `legacy` where the owner said so, and the rows they change say **replaced**.

Each was merged with CI green and no finding from clean-room left open, with these exceptions in how they landed:

- 195 and 198 were not merged on their own. 203 carried their commits, and when it merged at f92cce6, with CI green,
  GitHub marked both merged. 195's last review, at 1d528bf, listed 17 defects: 16 shared with the reference, settled
  in 197, and one of core's alone, which 197's rule closed once core followed it in 203. 198's last review, at
  11b3078, listed one shared defect, how deep an input may be nested, settled in 204 and in `core/` by f0ef1bf and
  d2d8c76, which landed through 203.
- 203 has no review or comment on GitHub.
- 227's last review on GitHub is at 80ac6c6, with one finding in this file. d50bed7 answered it, and clean-room
  confirmed it closed by message, not on GitHub.
- 222's branch had d632051 pushed while `npm run check` failed lint on an unused import. c52135c removed it, and every
  later commit passed the check before it was pushed. The PR merged at f5348ee.

`master` publishes `pkg-<commit>` for each commit from 51a2439 (209), which brought the packages workflow; the merges
from 191 to 208 have no release. The table records the APIs at the time each change landed.

## Gates

| Stage | Needs | Open |
|---|---|---|
| 1, the contract and the reference | 105 | 0 |
| 2, exemplars and the typed door | 168 | 0 |
| 3, models | 192 | 0 |
| 4, the kernel and the simulated host | 304 | 0 |
| 5, the runtime | 341 | 0 |
| 6, apack moves | 357 | 0 |

`npm run gate -- 1` to `-- 6` each say every need is held, at 229's head with `master` beb1e0c merged. A stage's needs
are its own and those of the stages before it, so each count includes the one above it.

Stage 4's differential needs are held by `checks/differential/`: `kernel.test.mjs` holds `core/` to the reference
input by input, `gate.test.mjs` the two gates, and `host.test.mjs` the simulated host under every order. Each mark
there was placed with a mutant of `core/` or of the host that only its check kills.

apack's move is not a claim of this ledger and nothing here can hold it; it is the pull request left for the owner,
below, and its evidence is apack's own chain.

## Current authoring API

The [execution plan](plans/held-at-the-edge-execution.md) includes
[snapshot ownership](plans/row-18/decisions.md). The [design](design.md) and [claims](claims.md) describe
the current contract.

- Use `AskEnded<Q>` for the outcome of an ask. This replaces the duplicate `Ended<Q>` alias.
- Declare a keyed child in the parent shape as `starts: { card: Each<typeof card> }`. In Vue,
  call `child('card', id)` or `child('detail')` for a singleton. The parent declaration supplies the child
  type in place of the old third argument. Without declared starts the handle carries no specific child type.
  [Board.vue](../type-tests/vue-templates/Board.vue) and [its shape](../type-tests/vue-templates/board.mts)
  show both sides.
- Replace `effect` and `onExit` with a named hold and `stateIn<N>({ peers })` with
  `defineNet<N>({ peers }).state`. Use `answer({ work, done })` for the former `awaits` helper.

The owner's standard: nothing a state author writes is worse than with `legacy`. Each item is decided in
`docs/design.md`, held by claims on the reference and `core/` alike, typed by type-tests at legacy's inferences, and
mutation-tested on a copy.

| Item | Current form | PR |
|---|---|---|
| The graph analyser | `@apackdev/state/graph` reads builders, `Started`, peers, `calls`, keyed `arms`, `holds`, `entered`, `exit`, draft moves and ask loads | 219, 225, 226, 284 |
| `calls` with a readable `pending` | `calls` are a declaration of the contract: `single`, `each`, `many`, `whenPending`, `concurrency`, `call`, `cancel`; `Value.pending` | 220 |
| Children typed | `Shape.starts` types `child(name, key)`, and `tell`, `ask` and `read` of one | 216, 225 |
| Keyed timers | `Arm.each`; `arm(name, key, ms?)`, `disarm(name, key?)`; `expired` is handed the key | 220 |
| Typed `pending` | `pending` and `armed` typed from `Shape.calls`, `Shape.loads`, `Shape.arms` | 220 |
| The step log | `sent`, `cause`, `origin`, `since`; `Changed` says `pending` and `armed` | 217, 220 |
| `Matches`, `AnyState`, `EventsOf`, `Read`, `Cancelled` | In the package, with `AsksOf`, `ShapeOf`, `HandleOf`; `Matches` names the mismatch | 216 |
| An answer with work or forwarding | `answer({ work, done })` or `forward(to)` | 217, 284 |
| `load(to, ASK, …)` whose `done` gets the outcome | The door's ask load, and the call form `single/each/many(to, ASK, …)` | 216, 220 |
| Draft updaters | `{ data: (draft) => void }` on every `Next` | 216 |
| Cleanup | `holds` for external resources, `exit` in the leaving step, `defer` in work | 216, 217, 226, 284 |
| A sync entry step that may move | `entered`, the contract's `setup`: run inside the move that enters its state, its move made once the states are entered | 216, 226 |
| A handler reads a state its own started | `read(ref)`, typed by the child's shape | 217 |
| Every scope member of `legacy` | Restored, or replaced at no cost with the claim that restoring it would break (design.md, Legacy's scope, member by member) | 217 |
| `tell` on both sides of a net | `tell('name', e)` takes a name of `here` or `peers` from `defineNet<N>({ peers })` | 216, 284 |
| Testing | `await sys.ask(…)`, `await sys.send(…)` then `sys.read`, bounded `waitFor`, a system with no clock | 218 |
| Progress batched per frame | `Options.frame`, `windowFrame` | 218 |
| Delivery readable after work ends | `Options.deliver`, wrapping each step an ask's delivery or its work's settling began | 218 |

## What is left

- For the apack migration, test a published `master` tarball with the SDK and pack generator, host, server,
  renderer, built-in packs and cross-feature tests. Run apack's chain before switching the pin. Move both pack
  validators to [the graph API](design.md#the-graph-analyser). In particular, use `findStateDefinitions` and
  `STATE_KEYS` in the handler checker. Looking for `def` and `_` on a state misses the new definitions.
- A `{ ref }` is not typed from its text against a system's states, which the owner asked for. What blocks it is outside
  the package: apack sends through a `System` held to no net (`apack-sdk/src/runtime/fe-host.ts:63`,
  `apack-sdk/src/fe/navigation.ts:19`, `apack-sdk/src/fe/shell.ts:111`,
  `apack-host/src/features/application/fe/machine.ts:145`), so there is no root to check a name against, and a net's
  `here` gives each state's events and asks but not its shape, so a `<name>/<key>` has no `starts` to be checked
  against. These are the lines at apack's `feat/state-cutover-hardening` 1b6afd4. Typing it needs apack to hold its
  window system to a declared set of roots and a net to carry each root's shape; a root such as `host/application` holds
  a `/`, so the whole text is tried as a root first. None of it lengthens a use. A ref that names no running state is
  reported as undeliverable, naming it (`package.undeliverable-is-reported`).

## Decided for the owner

Each is in `docs/design.md` with its reason. The ones most worth a second look:

- What a handler returns as data is frozen whether or not the change is made. This replaced a claim that a refused
  change leaves its values unfrozen, which cannot hold without copying every value.
- A kernel keeps only plain data with no cycles: primitives, plain arrays, and plain objects (including
  `Object.create(null)`). Any getter, non-plain object (`Map`, `Set`, `Date`, bytes, `Error`, `RegExp`, `Promise`,
  function, class instance), or cycle is refused at any depth, naming the path.
- What is no input is a defect, and `step` does not throw for it. Work that does not say how it ended failed; an
  ambiguous acquisition or release counts as success in the kernel. The host releases every readable handle,
  including an explicit `undefined`. If the scheduler lost the handle, the host reports a possible leak once.
- A handler that raises or tells what is no event has failed.
- An ask made by work is answered `abandoned` when that work ends or is dropped.
- A loss at the gate is measured against the last step that left, not what the store said after the gate closed.
- A write beside an answer with work is not refused in the definition: the order they settle in decides.
- A timer belongs to the state that declares it, not the state whose handler set it.
- `create` throws for a limit that is no count, and `define` throws for a table it cannot settle.
- A state another started is stopped only by its starter's data; a `stop` naming it is a defect that has finished.
  Its own stop is said as `ended`, which nothing waits for.
- A program's `send` or `stop` of an address no state could ever run at is a defect naming it. One of a place a
  state ran or may run, while nothing runs there, is a no-op: a send traced as ignored, a stop finished.
- A drain waits for everything under its owner, whichever stop left it, and refuses that owner's starts meanwhile.
- A circle is `legacy`'s rule whole: a step that heard a follow's or a load's delivery and would ask it again, or ask
  again what led to it, keeps its change, and the declaration goes on and is asked again only for a later change. The
  one departure, strictly more permissive: a change after which `args` gives what it gave is no defect, where
  `legacy` reported one and did the same. The fix the message names is a call's `done`, which a later step takes, or,
  where no field it is asked from changed, an `args` that reads only them. The door refuses no declaration for each
  key, whose change may drop its key; the graph reads those.
- A key of a started state is any text, a file's path for one. Its `%` and `/` are written `%25` and `%2F` in the
  address.
- Only a state that `state` made is started through the door, and it is given its fields and no other.
- Where a shape does not say where a state starts and the states under it are given different fields, a move into
  it does not compile: it names the child.
- A stop is modelled with a store durable as far as it said, and with one flushed as it closes.
- The host is one program over ports, and the model host is that program on simulated ports.
- The per-input check of `core/` against the reference is core-kernel's, in `checks/differential/`. No second one is
  written.
- A value is as deep as it is: no limit on depth in the contract, and a kernel walks a value without the stack.
- An ask made of a system that has closed ends at once, as the kind its close was.
- What `child` gives is a value of its own (`Started`) and not text, in a net and outside one. In a net all text is a
  name and is resolved. Addresses are compared by what they hold.
- A name `resolve` refuses fails the handler or the work that used it, though it caught what was thrown.
- What is told is an address, a root or a peer: anything else fails the handler.
- A name of a net is handed to the kernel as a root, `{ root }`, and reaches only a state an input started: told to
  a state another started it is a defect, and asked of one it is `unavailable`.
- The runtime reads what may run at an address from the definitions the kernel took: a start the kernel refuses
  changes nothing it knows, and the host tells it whether each start was taken. Both hosts read whom work asks with
  the contract's `targetOf`: a peer first, then a root, each text.
- An asker's name is one open ask's, and is kept from when the asker goes until its answer can no longer leave.
- A system attached twice is told once, and parted when each join is taken back.
- A system is made for a kernel, `runtime(kernel)`, and the package's is `core/`.
- The host settles read identity and snapshot order, so `core/` and the reference give the same reads.
- A component reads a whole state, and a wait ends only by the state being so.
- A clock moved by hand never goes back.
- A signal stays in the host's table until its work or acquire lands, aborted if the work was dropped or the system
  closed, so `signal(id)` answers for work that has not ended. What a listener of it throws is the program's
  uncaught error, as it is of any signal.
- A read gives the value it gave before while the state holds the same data at the same place, kept for each state
  apart, and a snapshot lists its states in the one order an object can keep them: array indices first, as numbers,
  then the rest in code-unit order.
- The package is packed from each `master` commit as `legacy`'s are, under the same tag form, `pkg-<commit>`.
- Work asks a peer as it tells one, and the first system joined is asked; the kernel has no part in it.
- A view that fails is the program's to say in its rows: apack's rows are its own envelope.
- A state declares no call, load or timer a state above or below it declares, and any two states that share a name
  declare it as the same kind with the same cardinality; a call and a timer may share a name, being read apart. The
  one exception is `legacy`'s: loads beside each other may share a name as one load and as a load for each key. The
  kernel refuses a definition that does otherwise as it starts, and the door refuses the shape.
- **A step never begins what it ends itself** (`step.withdraws-what-it-ends`): a call, a read, a view, a `run`, a hold,
  a timer or an answer's work that the same step cancels, restarts, asks anew or leaves is never begun, rather than
  begun and told to end. An answer whose `done` waits still is launched and aborted where that step ends whoever asked.
  An exit's call launches if its state stays.
- `pending` lists its keys in launch order. A call-as-ask relays its answer's progress, one step per batch the host
  hands on, one per frame under a frame.
- Progress is typed by the ask's `progress` as `Required` reads it: `progress?: number` reports `number`, marking it
  optional adding no `undefined`; a type that includes `undefined`, or is `unknown` or `any`, is kept as declared; an
  ask that names no progress, or names only `undefined`, reports nothing.
- `entered` and `exit` run in the step that enters or leaves a state. `entered` maps to the contract's `setup`.
  Its move runs after all entries, outermost first. A named `hold` acquires an external resource once the
  entering step leaves the durability gate. It can report to an internal handler that tells a peer.
- A field an `entered` sets chooses its state's initial child: a compound state's `initial` is read once the state is
  entered, from its fields as its `entered` left them, and the states it starts in are entered one at a time. `legacy`
  chose the path first, but its `setup` could change no field, so nothing apack writes depends on the order.
- The moves `entered`s give are made from a list, not by recursion, so the budget bounds them however deep the kernel is
  called, and never the stack. With a budget of `Infinity` nothing bounds them, as nothing bounds handlers that raise
  each other.
- A short hold returns its cleanup function. A long hold declares `acquire` and `release`. Leaving the state
  gives the resource back. Work uses `defer` for cleanup when it ends or is dropped.
- A port is an object, so `peer` and `attach` call its members as methods; a bare function peer is called unbound.
- `child` gives one value, a `Started`, in a net and outside one, and text is never taken for a child: `StartedText`
  is gone. Outside a net text is still an address held to nothing, and the door adds no refusal at run time.
- A call-as-ask may work out whom it asks as it is made, `kind((from) => to, ASK, { … })`, from the data the
  handler's change left, the key, the input and `child`; it is typed against every target `to` may give, and one
  naming nothing is `unavailable`. It is worked out with `args`, in the step that called it.
- `isRefusal` narrows to `Refusal`, an `Error` at run time, where `legacy`'s gave a `boolean`.
- `rootSignal` is not restored: each work's own `signal` aborts when the system closes, and a step does not wait.
- There is no hook after a step commits: `afterTransact` is refused, and apack's sources do not call it.
- A net's `peers` may be written optional.
- `args` may be left out where `{}` is a value of the arguments, as of none declared; a union with `undefined` or
  `void` is written. Left out, or written as an `args` function of `undefined`, the asker hands `{}`; `undefined`
  written as what work's `ask` or `sys.ask` asks with is handed on as it is.
- **An ask or a view that takes nothing declares no `args`**, a departure from `legacy` the owner approved. Its answer
  is handed `{}`, typed `{}`, so it reads no field. Arguments of `undefined` or `void` alone, or both, are refused
  wherever they are declared, and the refusal names the fix: a state's asks, those of a state its shape starts, a net's,
  a peer's and its views as a field the definition lacks; a contract's in `Matches`; and, where the type was declared
  outside a definition (a `Handle`, a `Started`), the ask's name. So no value an answer is handed disagrees with its
  type. An ask or a view whose shape is a union is refused for one member that declares them, and a program's `start`
  refuses a state whose asks, or those of any state it starts however deep, do; a definition is refused for what its
  `starts` built where its shape says nothing of it, too. A definition generic over its asks or its net is held to none
  of it until they are known, and is refused where what it made is started, asked by name, started by a shape and in
  `Matches`. A net is refused where it is named, by `system<N>()` too, and a system held to it wherever it is used, as
  what each one's `this` must be. A state made by `state` or `net.state` carries its refused names and what each
  state it started carries, as one mechanism (`State`'s `R`), so it is refused wherever it is taken as a state refused
  for nothing: as `AnyState`, as one written by hand, in a table of them as apack's registry of pack systems keeps them,
  or by a parameter of one, and in a function generic over its asks, shape, net or what it starts, until they are known.
  Taken as a state whose `R` is any type but the two a made `R` has, `never` and a record of text names (`unknown`,
  `any`, `{}`, `object`, a record whose names may be absent or are not text), it is refused wherever it is started, by
  `start`, `startFor` and an entry `starts` built, naming the fix, and no shape names one. The limits are named: a
  function generic over a net refuses nothing itself, as no generic definition does; a state made in a function generic
  over its asks, shape, net or what it starts, and started there, is never refused, at the function or at its call,
  while one that takes the state as a parameter whose `R` is `never`, as apack's test support does, refuses a made state
  where it is called; a state written by hand carries no names, so it is refused where it is started and nowhere it is
  widened; a `starts` whose builder is typed `any` carries nothing; and a factory typed without `system`'s `this` makes
  a system of such a net unrefused, each member of which but `port`, untyped by design, is refused at its first use, and
  which is taken as a system of any net its own is assignable to.
  `Written` stays: a union with `void`, as text or `void`, could otherwise be left out and handed `{}`.
- The graph says a call or a timer is never made only when the step surely leaves its declaring state by a move that
  cannot be halted: the handler's own move, the move whose exits made it, or the move an `entered` of the state it
  enters always gives, when no outer state's `entered` may move first. A leave that goes through the queue (a raise,
  what an `entered` raises, an exit's raise) may be cut by the step's budget, which the graph cannot read, so what it
  would have taken back is held as made and the graph says why.
- The graph does not follow a tell into another system: what it sends back is read as an event from outside, as
  any the environment sends.

## Working in the repo

- `typescript`, `typescript-6` (which `vue-tsc` runs on) and `typescript-5.7` each declare a `tsc` bin, so which one
  `node_modules/.bin/tsc` is depends on the install. A script names its compiler by the package's own path;
  `tools/scripts-check.mjs`, part of `npm run check`, refuses a bare `tsc` in `package.json`'s scripts.
- `npm run check` exits 0 before every commit and push. Mutation runs go on a copy outside the checkout.

## Not verified

- Two of apack's uses are not written in the three forms, and are not the lifecycle's: `git-watcher-actor.ts:209`,
  `stopping`'s work `defer`, needs the data as it is at the leaving, whether the leaving is the hand-off, and to be
  outside work, which neither master's members nor these give; and the `run`s around `terminal.ts:1592` and
  `git-watcher-actor.ts:209` read `scope.data` after an `await`, which work cannot. Each needs restructuring in apack.

- The Vue binding was run in a scope with no page: no component was mounted in a browser. Its templates are
  type-checked by `vue-tsc`.
- Nothing of apack has run on the new package, and apack's two pack validators have not run on
  `@apackdev/state/graph`.
- The simulated store is written to by one process. Commits from another process are not modelled.
- The ledger reads a suite's list and a project's files with a reader of its own, not the compiler.
- The door cannot tell an instance of a class with fields alone from a table; the kernel refuses it when given.
- clean-room wrote `/tmp/tsconfig.json` during a pass and removed it; whether a file of that name was there before
  is not known.

## Historical inference parity

This table records the comparison through #229. Names, line numbers and examples refer to those revisions.
See [Current authoring API](#current-authoring-api) for the forms to use today.

Every type inference `legacy`'s type-tests hold, one row each, against the type-test on `master` that holds it. 210
rows are **held**, the same or stronger; 5 are **better**, a form the rewrite decided is better, with the line of
`docs/design.md` that decides it; 20 are **replaced**, the legacy form gone, with the form that replaces it and the
type-test that holds that. No row is without a type-test.

Legacy citations are of `legacy`'s `type-tests/` at 491fb47. Master citations are of `type-tests/` unless a path says
otherwise: for a refusal the line of its `@ts-expect-error`, for a case that must compile the line of the case.

Two inferences legacy held that `master` refused, both found by this table and both now held:

- **A net whose `peers` is written optional** (rows 107 and 108). `master` took its peers as none: `keyof` of a
  type that may be `undefined` is `never`. Every reader of a net's peers now reads them through `PeersOf`
  (`door/index.ts`), the runtime's `PeerName` and `PeerEvent` included, and `docs/design.md` says a net's `peers`
  may be optional.
- **`args` left out of an ask or a view that takes `{}`** (rows 151 and 154). `master` let `args` be left out only
  where `undefined` fits the arguments, for a follow, a load that asks and work's `ask`, and where `{}` does for a
  call that asks. Every form now takes one rule, a program's `sys.ask` included: `args` may be left out where `{}`
  is a value of the arguments, so of none declared, `{}`, an object whose every field is optional and
  `Record<string, never>`; a union with `undefined` or `void` is written. Left out, or written as an `args` function
  of `undefined`, which is no function, the asker hands `{}`; `undefined` written as what work's `ask` or `sys.ask`
  asks with is handed on as it is (`checks/door/forms.test.mjs`, a case for each form).

One inference legacy held that `master` replaces, in two rows that were held:

- **An ask or a view that takes nothing declares no `args`** (rows 151 and 154). Legacy took arguments declared
  `undefined` or `void` alone and handed `{}` where they were left out, a value that is not of their type. They are
  refused wherever they are declared, the refusal naming the fix, and an ask or a view that declares none is asked
  with them left out and its answer handed `{}`, typed `{}` (design.md:777; `checks/door/forms.test.mjs`, a case on
  both kernels pinning what the answer is handed by every form). The rows' other cases were written on fixtures that
  declared such arguments, as `count` at `type-tests/net.ts:134` did; each now declares none on the same line: `count`
  and `all` (`net.ts`, `callbacks.ts`, `from.ts`), `LIST`, `PEEK`, `OPEN` and `COUNT` (`forms.ts`), `LIST` and `PING`
  (`net.ts`), and `GET` and `SAVE` (`door.ts`), and the asks of them that wrote `undefined` (`forms.ts:594`,
  `net.ts:321`) leave it out. Not every citation is where it was: a declaration in `forms.ts` that the formatter writes
  on one line once it declares none moved every line of that file after 615 up by 4, and the decision's own lines in
  design.md moved those after it down by 10, so 26 rows were renumbered, 20 for `forms.ts` and 6 for design.md; its
  lines on unions, generic definitions, starts, the net and what a made state carries (design.md:788-833) moved those
  after 690 down by 46 more, in rows 4, 7, 45, 152, 196 and 212. Those rows hold what they held.

Sampled by mutation: for each of rows 1, 8, 22, 37, 49, 67, 70, 82, 85, 100, 106, 107, 109, 126, 139, 145, 151, 157,
172, 175, 186, 205 and 217, the line of `door/`, `runtime/` or `package/` its test depends on was changed, and the
type-tests failed at the row's cited lines.

| # | Inference (legacy) | Legacy | Master type-test | Status |
|---|---|---|---|---|
| 1 | An `on` handler's event is narrowed to its `type`, so its fields are readable | data.ts:56; loads.ts:355 | raising.ts:17 `PICK` reads `event.id`; door.ts:241 `GO` reads `event.id` in a move | held |
| 2 | `setup` must be synchronous | setup-and-stop.ts:113-114 | door.ts:44 what a state does as it is entered is done when it returns | replaced by `entered`, which must be synchronous (design.md:874, 1456) |
| 3 | `setup` returns no move | setup-and-stop.ts:105-106 | forms.ts:59 a state has no setup; forms.ts:28 `entered` moves, and changes its fields as it does; forms.ts:69 nor does it give a function; forms.ts:110-113 each refusal says why | replaced by `entered`, which may move (design.md:874, 1456) |
| 4 | `setup` may return a cleanup (async, or nothing) | setup-and-stop.ts:33, 40 | forms.ts:133 an effect's cleanup may finish later; forms.ts:136 an effect gives nothing; forms.ts:144 nor a value; forms.ts:149 nor a promise | replaced by `effect` (design.md:288, 1456) |
| 5 | `setup`'s scope can `raise` the state's events and its internal ones, `tell` a system of the net, and read `data` | setup-and-stop.ts:25-31 | raising.ts:129 `entered` raises, tells and reads data; raising.ts:140 what it raises there is what it raises anywhere; raising.ts:148 what it tells is held to the net | replaced by `entered`'s scope, a handler's (design.md:874) |
| 6 | `setup`'s scope has `onExit(fn)` | setup-and-stop.ts:32 | scope.ts:167 a step has no `onExit`; scope.ts:172 a handler's neither; scope.ts:177 nor an answer's; scope.ts:195 the refusal says why; forms.ts:129 an effect is given `onExit` | replaced by the state's `exit`, and the effect scope's `onExit` for what is outside (design.md:1464, 305) |
| 7 | `setup`'s scope has `signal` | setup-and-stop.ts:27 | forms.ts:127 an effect reads its own `signal`; forms.ts:164 a step has no signal; scope.ts:211 nor `entered`'s scope | replaced by `effect`'s signal (design.md:311, 846) |
| 8 | A step (event handler, `setup`) is not given `ask` | leaving.ts:15-16; setup-and-stop.ts:73-74 | scope.ts:203 `entered` is given no ask; scope.ts:232 a handler is given no ask | held |
| 9 | A step is not given `sleep` | clock.ts:16-17; setup-and-stop.ts:81-82 | scope.ts:205 `entered`, nor a sleep; scope.ts:234 a handler, nor a sleep | held |
| 10 | A step is not given `outside` | clock.ts:26-27; setup-and-stop.ts:89-90 | scope.ts:207 `entered`, nor outside work; scope.ts:236 a handler, nor outside work | held |
| 11 | A step is not given `defer` | clock.ts:36-37; setup-and-stop.ts:97-98 | scope.ts:209 `entered`, nor work to defer; scope.ts:238 a handler, nor work to defer; forms.ts:170 nor does it defer | held |
| 12 | Every callback is `this: void`: `initial`, `setup`, `run`, `failed`, `on`, `internal`, `answers`, table builders, invariants | setup-and-stop.ts:118-144; invariants.ts:86-94 | callbacks.ts:38 `initial`; callbacks.ts:45 `entered`; callbacks.ts:245 the run builder; callbacks.ts:267 a run's done; callbacks.ts:54 an event handler; callbacks.ts:63 an internal handler; callbacks.ts:72 an answer; callbacks.ts:80 a table builder; callbacks.ts:428 an invariant | held |
| 13 | An invariant is typed by its state: `data` narrowed to the state's path (ancestor and own fields), `at` that path, a compound state sees its children's union | invariants.ts:22-57 | invariants.ts:67 `ready` is at `ready` and reads its own and its ancestors' fields; invariants.ts:76 a compound state is at one of its children; invariants.ts:94 a state is at no other; invariants.ts:107 no field off its path; invariants.ts:121 a child's field only once it knows which | held |
| 14 | An invariant reads `pending` typed | invariants.ts:27-29 | calls.ts:1276 an invariant reads `pending.save` and `pending.burst`; calls.ts:1277 typed as a reader reads them | held |
| 15 | An invariant's data is deeply readonly | invariants.ts:63-64 | invariants.ts:131 a list it holds is not changed in place; invariants.ts:140 nor a field of an object it holds assigned | held |
| 16 | An invariant takes the snapshot only, no scope | invariants.ts:73-74 | invariants.ts:19 no scope to act in; invariants.ts:149 the value alone, and no scope | held |
| 17 | An invariant returns `boolean` or `string` | invariants.ts:32, 81-82 | invariants.ts:12-13 a boolean, or a reason as text; invariants.ts:26 and nothing else; invariants.ts:158 nor a number | held |
| 18 | `on` takes only the events others send; an internal event under `on` is refused | internal.ts:23-24 | raising.ts:28 a tick is what it raises, and is taken under `internal` | held |
| 19 | `internal` takes only what the state raises; an outside event under `internal` is refused | internal.ts:33-34 | raising.ts:35 what others may send it is taken under `on` | held |
| 20 | `raise` takes the state's events and its internal events and nothing else | internal.ts:29-30; setup-and-stop.ts:28-29 | raising.ts:17 raises a tick and an event of its own; raising.ts:19 and nothing else; raising.ts:65, 71, 80, 90, 99 the same in every other step; raising.ts:140 and in `entered` | held |
| 21 | A handler cannot assign a field of `data` | data.ts:19-20 | read.ts:28 a field is changed by returning a change; data.ts:14 the same | held |
| 22 | A list a field holds cannot be pushed or sorted in place | data.ts:21-24 | read.ts:30 not changed in place; read.ts:32 nor sorted in place; read.ts:50 at any depth of the path | held |
| 23 | An entry of a record a field holds, or a field of an object however deep, cannot be assigned | data.ts:25-28 | read.ts:34 nor an entry of a table a field holds; read.ts:38 nor a field of an object, however far in | held |
| 24 | What is read from a state cannot be assigned | data.ts:41-42 | data.ts:24 what is read from a state cannot be assigned; data.ts:38, 41 at the top and inside; read.ts:209 the same | held |
| 25 | A list read from a state cannot be changed in place | data.ts:43-44 | read.ts:211 a list it holds cannot be changed in place; read.ts:457 with no states inside it either | held |
| 26 | A read value is handed to a helper typed for the mutable shape, and a branded id stays branded | data.ts:34-40 | data.ts:67 a read value and its id handed to a helper; data.ts:69 one from a table; data.ts:70 a title is still no id; data.ts:56 the same in a handler; read.ts:215-216 the same of `Read` | held |
| 27 | A read value is handed on as is: sent, raised, given back as a change, answered, reported as progress | data.ts:47-62, 70-73 | data.ts:96-110 raised, told, a change, answered, progress; data.ts:125 sent; data.ts:116 and 126 still of its own type; read.ts:178-193 the same with report and run | held |
| 28 | A draft's fields are typed writable, so a readonly read value is not assigned into one | data.ts:67-68 | forms.ts:273 a draft's field is typed writable, and what is read is not; forms.ts:249-255 a draft is written at any depth; forms.ts:1200 a read list given as a field is not assigned into a draft | held |
| 29 | A move into a state gives that state's `given` fields | answers.ts:21-22 | answers.ts:71 a move into `closed` beside an answer gives its reason too; answers.ts:29 the move that does; door.ts:226 a move from a handler; given.ts:79 the same | held |
| 30 | A child state cannot declare again a field an ancestor declares (direct, deep, `any`-typed, each named) | starts.ts:123-176 | shadow.ts:27 direct; shadow.ts:36 whatever the value is typed; shadow.ts:45 each field named; shadow.ts:58 however far in; shadow.ts:130 three states in; shadow.ts:138 the refusal names the field | held |
| 31 | Sibling states may share a field name | starts.ts:179-192 | shadow.ts:83 siblings declare one name; data.ts:153 each with its own type; data.ts:168 each the type its own state says | held |
| 32 | A state with data of its own may be the one entered first | starts.ts:211-220 | initial.ts:9 at the top; initial.ts:10 in a state inside | held |
| 33 | `initial` names a state there is | starts.ts:221-225 | initial.ts:15 a name that is no state; initial.ts:21 and so one inside | held |
| 34 | A value typed `any` is a field's value in the initial state like any other | starts.ts:227-232 | data.ts:136 a value typed `any`; data.ts:139 a value of another type is not | held |
| 35 | A function `initial` returns a declared child name | starts.ts:265-275 | initial.ts:41 a function gives a name the state has | held |
| 36 | A function `initial` cannot return a widened `string` | starts.ts:276-286 | initial.ts:47 and not any text; initial.ts:62 where the shape says one of several too | held |
| 37 | `initial(data)` cannot assign a field | starts.ts:290-292 | initial.ts:73 what initial is given is read; read.ts:117 the same; read.ts:442, 451 where it may start in one of several | held |
| 38 | `initial(data)` cannot change a list in place | starts.ts:293-294 | read.ts:119 a list it holds is not changed in place | held |
| 39 | A nested function `initial` is given its ancestors' and its own data | starts.ts:303-333 | initial.ts:99 reads `rootFlag` and `focusId`; initial.ts:111 none of a state beside its own; initial.ts:124 nor of one below it | held |
| 40 | The state a state starts in cannot mark a field `given` (direct or nested) | starts.ts:93-121 | door.ts:342 a move into `p` gives the field of the state it starts in; door.ts:349 and with its type; door.ts:749 a start gives the fields of the states it starts in | better (design.md:743) |
| 41 | A child a function `initial` may pick cannot mark a field `given` (nested, and a function returning `any`) | starts.ts:254-264, 334-361 | door.ts:300, 314 a move names the child it enters; door.ts:320 children given the same fields are entered with them; door.ts:284, 292, 307, 327 children given different fields leave nothing a move could give | better (design.md:747) |
| 42 | `sys.start` of a state with given fields refuses no third argument | starts.ts:70-71 | runtime.ts:32 not started without what it is given | held |
| 43 | `sys.start` needs every given field | starts.ts:72-73 | runtime.ts:37 nor with some of what it is given and not the rest; runtime.ts:34 nor with something else | held |
| 44 | `sys.start` of a state with no given fields takes no third argument | starts.ts:74-75 | runtime.ts:39 a state that is given nothing is started with nothing | held |
| 45 | An optional field marked `given` must still be given (as `undefined` if so) | starts.ts:77-82 | given.ts:27 given though the shape writes it with `?`; given.ts:29 not `undefined` unless the type says so; given.ts:31 `undefined` where it does; given.ts:32 still given; door.ts:604 a move gives it too | better (design.md:1014) |
| 46 | A started state is given every field it marks given | starts.ts:56-57 | door.ts:652 a state started is given the fields its shape marks as given; given.ts:47 the same, a field written with `?` | held |
| 47 | A started state with given fields cannot be named bare | starts.ts:60-61 | door.ts:657 its args is needed where there are any | held |
| 48 | `answered(answer, next?)` is checked against the ask's declared answer, with a change beside it or without | answers.ts:23-26, 39-40 | answers.ts:27 answers given at once compile; answers.ts:41 wrong answer beside a change; answers.ts:43 wrong answer alone | held |
| 49 | `answered()` needs an answer | answers.ts:54-55 | answers.ts:90 "it is given an answer" | held |
| 50 | The answered type takes a conditional change (`Answered<T, N>`) | answers.ts:47-53 | answers.ts:79-83 `AnsweredWith<number, undefined>` and the conditional `AnsweredWith<number, {..} \| undefined>`; answers.ts:88 what it says it answers is what it was given | held |
| 51 | A synchronous answer gives `answered(value, change \| undefined)` | answers.ts:59-72 | answers.ts:28 `ADD` with `flag ? {..} : undefined` compiles; answers.ts:56 a change beside an answer is checked | held |
| 52 | An async answer changes data after an `await` by a draft, not by fields worked out before it | answers.ts:19-20 | door.ts:39 an async ask handler is refused; scope.ts:271-279 `awaits(work, then)` whose `then` is a step given the state's `data` | replaced by `awaits(work, then)`, `then` a step with the data as it is then (design.md:308, 314-316) |
| 53 | After an `await`, a move's given data takes read-only values from `data` | answers.ts:74-88 | read.ts:472 a list read from data given to the state a handler moves into; read.ts:474 by an answer that moves; read.ts:478 by the step its awaited work ends in; read.ts:490 what it gives is what the state entered takes | held |
| 54 | A two-phase answer: what `prepare` gives is `work`'s input, what `work` gives is `done`'s outcome | answers.ts:100-121 | answers.ts:105-114 `byWork` `ADD_LATER`; door.ts:124-133 `prepare` length into `work` into `done` | held |
| 55 | A two-phase `done` may answer with a change, `answered(v, { data })` | answers.ts:111-115 | answers.ts:112 `answered('added', { data })` from `done` compiles; answers.ts:161 the change `done` gives is checked | held |
| 56 | A two-phase answer's name matches its key | answers.ts:123-138 | answers.ts:125 "an answer by work is answered under its own name" | held |
| 57 | A two-phase `done` is synchronous and gives the declared answer | answers.ts:140-155 | door.ts:52 "done is a step, and work is where a promise goes"; door.ts:72 nor where the answer is `unknown` | held |
| 58 | A two-phase `prepare` is synchronous | answers.ts:157-173 | door.ts:117 "prepare is a step, so what it hands the work is not a promise"; door.ts:128 synchronous `prepare` compiles | held |
| 59 | An answer's work reports the ask's declared `progress`, read-only data accepted | answers.ts:175-188 | work.ts:172-173 `prepare` hands `data.items` to work that reports it; work.ts:183 "and nothing else" | held |
| 60 | `answered(..)` with an `unknown` answer works in both two-phase forms | answers.ts:190-208 | answers.ts:178-191 `RAW` and `RAW_PREP` with `answered(..)` from `done`; answers.ts:197 still not a promise | held |
| 61 | A two-phase entry built for one state cannot be used in a state of another shape | answers.ts:210-227 | answers.ts:297 another shape; answers.ts:304 another state of the same root; answers.ts:349 a shape it extends; answers.ts:361 other events taken; answers.ts:366 other events raised | held |
| 62 | A plain `answers` table refuses a two-phase entry | answers.ts:228-240 | answers.ts:311 "a table written as it is takes steps, and a two-phase entry only through the builder" | held |
| 63 | `prepare` and `done` have `refuse`, and `answered(refuse(..), change)` keeps a refusal with a change | answers.ts:251-289 | answers.ts:214-221 `kept` from `prepare` and `done`, beside a change; answers.ts:231 `prepare` refuses only declared kinds; answers.ts:245 nor does `done` | held |
| 64 | `done`'s scope has the ask's `args`, typed | answers.ts:279-282 | answers.ts:108-110 `args.after` read in `done`; answers.ts:142 "the arguments are the ask's, as it declares them" | held |
| 65 | An answer's work asks typed by the net | answers.ts:275-278 | net.ts:440-442 an answer's work asks `bus` `STOPPED`; net.ts:453 the arguments of the ask are what it declares | held |
| 66 | A bare `return refuse(..)` is refused: throw it, or keep it with `answered` | answers.ts:291-298 | net.ts:290 bare `return refuse(..)` compiles; answers.ts:252 kept as `answered(refuse('busy', 'kept'))` | replaced by the bare return read as a thrown refusal, kept only as `answered(refuse(..))` (design.md:290; claims.md:147) |
| 67 | `answered(new Error(..))` is refused | answers.ts:299-305 | answers.ts:256 an error that is no refusal is not handed to `answered`; answers.ts:261 nor given alone | held |
| 68 | A refusal of a kind that carries data needs it | refusals.ts:20-28 | net.ts:290 `refuse('missing', .., { path })` compiles; net.ts:294 a refusal without what its kind carries; net.ts:296 of the declared type | held |
| 69 | A refusal of a kind that carries nothing takes nothing | refusals.ts:30-38 | net.ts:291 `refuse('busy', ..)` compiles; net.ts:298 a kind that carries nothing is given nothing | held |
| 70 | A failure's fields are read once its kind is known | refusals.ts:40-43 | net.ts:316 `failure.path` after `kind === 'missing'` compiles; net.ts:317 what one kind carries is not there to read of another | held |
| 71 | `isRefusal` returns `boolean`: `unknown` is not narrowed to `Error` | refusals.ts:45-53 | refusals.ts:47-50 `isRefusal(unknown)` narrows to `Refusal` and `Error`; refusals.ts:54 the false branch stays `unknown`, not `Error` | better (design.md:669) |
| 72 | After `isRefusal` is false, `Error`, `Error \| string` and `TypeError \| RangeError` stay as they were | refusals.ts:54-79 | refusals.ts:23, 27, 29, 33 `leftAsItWas`; refusals.ts:60, 67, 74, 80 `refusals` | held |
| 73 | Work with no progress type is callable without `progress` (legacy: with `{ signal, ask }` alone) | own-work.ts:11-13 | work.ts:199 `ping` called with `signal`, `ask`, `defer`, `defect` and no `progress`; work.ts:200 work that declares progress is handed somewhere to report it | held |
| 74 | Work's parameter is inferred from `args`, or from the call's input where there is no `args` | own-work.ts:14-50 | work.ts:15-18 load `args` into `work`; door.ts:187-189 `run` and `holds`; door.ts:636-639 load; calls.ts:291-295 a call's input with no `args`; calls.ts:331-333 inferred either way | held |
| 75 | What `args` gives must be what `work` takes | own-work.ts:58-63 | work.ts:25 args gives text, the work takes a number; calls.ts:305 a call's input that is no number; calls.ts:338 args and work must agree | held |
| 76 | `done`'s outcome is what `work` gave | own-work.ts:22, 34, 64-69 | door.ts:641 load `done` reads `outcome.value` as the work's list; work.ts:55 `outcome.value satisfies 'ok'`; door.ts:697 "done is given what the work gave" | held |
| 77 | What work is given from `data` is read-only (a load's input) | own-work.ts:38, 76-86 | read.ts:134 a load's work cannot push a list from data; read.ts:142 nor assign a field of an object from data; read.ts:127 nor a run's; read.ts:151-152 a copy is the work's own, a read list is read | held |
| 78 | An `args` that gives `null`, `undefined` or `false` asks for nothing (loads, follows; keyed too) | own-work.ts:24-29, follows.ts:47-62 | entries.ts:218-241 `askedForNothing` loads giving `null`, `false`, `undefined`, keyed `null`; entries.ts:247-259 follows, keyed too; entries.ts:271 nothing else | held |
| 79 | Progress's type is inferred from the work scope's annotation | own-work.ts:103-125, 143-154 | work.ts:57-60 `fromScope`; door.ts:639-640 annotated `progress` types the handler | held |
| 80 | Progress's type is inferred from the progress handler's annotated parameter | own-work.ts:126-142 | work.ts:50-54 `fromHandler`; work.ts:69 work reports what its handler is declared to take | held |
| 81 | The progress handler is given a batch, `readonly P[]` | own-work.ts:123, 129, 149-151; loads.ts:310, 321 | work.ts:53 handler takes one `chunk: number`; work.ts:112 `write`'s handler takes one `update` | replaced by a handler of one update, run once for each update of a batch in one step (design.md:380-381) |
| 82 | Work whose state or load declares no progress cannot report | own-work.ts:190-238 | work.ts:80 a load; work.ts:233 a run; door.ts:509 a write; answers.ts:437 an answer whose ask declares progress `undefined`; door.ts:527 one that names none; calls.ts:1535-1537 a call's own work, single, each and many, with none; calls.ts:1543, 1545, 1547 reports none | held |
| 83 | With no progress declared, `progress` is no usable value (legacy: `undefined`) | own-work.ts:201-203, 214-216 | work.ts:93 no value to hand on; work.ts:216 "what stands for it is nothing, not a value of every type"; work.ts:224 `const none: undefined = progress` compiles | held |
| 84 | What work reports is checked against the declared progress | own-work.ts:240-253 | work.ts:69 a load; door.ts:502 a run; door.ts:536 an answer; work.ts:183 an answer with `prepare` | held |
| 85 | A keyed load's progress handler has `key` | own-work.ts:149-152; loads.ts:321-324 | work.ts:145-148 `each` load's handler reads `key`; work.ts:154 one with no key is handed none; door.ts:800 likewise | held |
| 86 | Work's scope carries `signal` and not `rootSignal` | setup-and-stop.ts:169-177 | work.ts:32-33 `scope.signal.aborted`; work.ts:34 "work has its own signal, and none that outlasts it" | held |
| 87 | `rootSignal` is a read-only `AbortSignal` on setup, run and answer scopes | setup-and-stop.ts:146-168 | scope.ts:213 none on `entered`; scope.ts:242 on a handler; scope.ts:252 on an answer; work.ts:32-34 work's own `signal` | replaced by work's own `signal`, aborted when the system closes (design.md:312) |
| 88 | Work that awaits says where its state goes if it fails (`failed`) | failure.ts:11-21 | door.ts:487-496 `run` whose `done` is handed the outcome and may move; door.ts:572 `run({ work })` with no `done` | replaced by `run`, standing work with an optional `done` given how it ended (design.md:290, 341) |
| 89 | `outside(fn, { defer \| onExit \| onCancel })`: a callback, one cleanup | clock.ts:42-63 | scope.ts:269-279 an answer `awaits` work given `{ signal, progress }`; scope.ts:286-291 `then` and `failed`; scope.ts:207 a step has no `outside` | replaced by `awaits(work, then?, failed?)` (design.md:308) |
| 90 | `defer(fn)` in work returns a way to take it back | clock.ts:47-49 | forms.ts:184-187 `const takeBack: () => void = defer(..)`; forms.ts:218 what work defers is a function | held |
| 91 | `run`'s scope is a handler's after an await (`ask`, `reload`) | setup-and-stop.ts:41, loads.ts:350-353 | door.ts:487-491 a run's work asks; entries.ts:332-336 its `progress` and `done` steps reload; entries.ts:384 work has no `reload` | replaced by `run({ work, done })`, work that asks and steps after it (design.md:308-309, 341) |
| 92 | `child(name)` of a keyed start needs its key | starts.ts:23-24 | forms.ts:390-391 `child('kids', 'a')` and `child('one')` compile; forms.ts:412 "a state started for each key is reached by its key"; forms.ts:425 one started once has none | held |
| 93 | `child(name)` refuses a name nothing starts | starts.ts:25-26 | forms.ts:438 "a name nothing starts" | held |
| 94 | `child` reaches only a start declared on this state or one above | starts.ts:27-28, 33-36 | forms.ts:399-400 reached from inside `open`; forms.ts:451 not from the state around it; forms.ts:464 nor from a state beside it | held |
| 95 | `report` is typed by the shape's `reports`, and refused where it declares none | starts.ts:29-30 | door.ts:584 `report({ type: 'READY', .. })` compiles; door.ts:844 a state reports what its shape says; door.ts:849 one whose shape names nothing reports nothing; forms.ts:1315 an effect reports what its shape says; forms.ts:1329 and nothing else; forms.ts:1334 nor where it names nothing | held |
| 96 | A shape that declares `starts` has to define them | starts.ts:41-42 | forms.ts:469 "a shape that says what a state starts has it define them"; forms.ts:555 each one it says | held |
| 97 | A keyed start's `each` names a list or keyed record | starts.ts:43-51 | entries.ts:56-57 a list and a table compile; entries.ts:73 a title; entries.ts:78 a number; entries.ts:83 a list of numbers; entries.ts:88 a function | held |
| 98 | `read(child(..))` is typed by the child and may be `undefined` | starts.ts:194-209 | scope.ts:112-113 read as `string \| undefined`, keyed too; scope.ts:121 typed by the child's shape; scope.ts:123 it may not be running | held |
| 99 | `tell(name, e)` to a state of the net, typed by its events | setup-and-stop.ts:30 | net.ts:34-35 tells a state of the net by name; forms.ts:699 tell('log') in `entered`; net.ts:39 name the net does not have; net.ts:41 event that state does not take; net.ts:43 event without what it carries | held |
| 100 | `tell({ surface }, e)` refuses a surface there is not, and an event it does not take | internal.ts:25-28 | net.ts:45 a peer the net does not have; net.ts:47 an event that peer does not take; forms.ts:786 a peer told by its name is told what it takes | replaced by `tell` of a peer: the net names states, peers and views, and has no surfaces (design.md:310, design.md:677-678) |
| 101 | `tell({ peer }, e)` refuses a peer the net does not declare | peers.ts:34-35 | net.ts:45 a peer the net does not have | held |
| 102 | `tell({ peer }, e)` refuses an event the peer does not take | peers.ts:36-37 | net.ts:47 an event that peer does not take | held |
| 103 | `tell({ peer }, e)` refuses an event without a field it carries | peers.ts:38-39 | net.ts:49 an event without what it carries, told to a peer | held |
| 104 | A net that declares no peers refuses every peer | peers.ts:44-51 | net.ts:356 a peer of a net that says nothing of peers; net.ts:376 a peer of a net that declares none | held |
| 105 | `broadcast(surface, e)` is typed (setup, prepare, done) | setup-and-stop.ts:31, answers.ts:268-280 | forms.ts:699 a peer told by name in `entered`; forms.ts:702 in prepare; forms.ts:704 in done; forms.ts:1308-1309 in an effect, by its name or as a peer; forms.ts:786 `entered` told what it takes; forms.ts:1319 and an effect; forms.ts:793 in prepare as anywhere; forms.ts:805 and in its done | replaced by `tell` of a peer, by its name (design.md:310, design.md:682) |
| 106 | Work's `ask(system, ASK, args)` is typed by the net | answers.ts:275-277, setup-and-stop.ts:41 | net.ts:76 ask typed, answer read at 111; net.ts:77 an ask that state does not answer; net.ts:79 arguments of the ask; net.ts:81 a state that answers nothing; net.ts:83 a name the net does not have; net.ts:441 an answer's work asks; net.ts:453 its arguments are what the ask declares | held |
| 107 | A typed system's `peer(name, ..)` refuses a name its net does not declare (none declared, `peers?` optional) | peers.ts:69-82 | systems.ts:66 a name the net does not declare; systems.ts:76 a net that says nothing of peers takes no peer; systems.ts:78 one that declares none takes none; systems.ts:83 one whose `peers` is optional takes no name it does not declare; systems.ts:85 nor one whose peers can only be left out; net.ts:403 a definition held to an optional `peers` tells no peer it does not declare; net.ts:420, 422 and lists each it declares | held |
| 108 | A typed system's `peer` callback gets that peer's events, narrowed by `type` | peers.ts:53-57, 62-67, 71-72, 77-80 | systems.ts:50-52 told its net's events, narrowed by type; systems.ts:61 an event of another type carries none of its fields; systems.ts:65 a port told the event; systems.ts:68 a peer that takes other events than its net says; systems.ts:81-82 one whose `peers` is written optional, told that peer's events; net.ts:399-400 a definition tells such a peer by its name and as a peer; net.ts:401 an event it does not take | held |
| 109 | A peer's events are readonly | peers.ts:58-59 | systems.ts:53 what a peer is told is readonly; systems.ts:55 a list it holds; systems.ts:57 nor anything further in | held |
| 110 | An untyped system takes any peer name, as a callback or a `{ tell }` port | peers.ts:27-29 | systems.ts:88 callback; systems.ts:89 port | held |
| 111 | A typed system is a `System`, and `connect` takes it | peers.ts:22-25 | systems.ts:102 typed satisfies System; systems.ts:103-104 connect(window, typed), connect(untyped, typed) | held |
| 112 | `Shape.arms` declares each timer's kind (`'single'`, `'each'`, a duration given at arm), built by `arms: ({ single, each }) => ..` | arms.ts:7-49 | calls.ts:574-584 TimersShape arms; calls.ts:604-611 built by `arms: ({ single, each })` | held |
| 113 | `arm` on a single timer: `ms` optional where declared, required where given at arm | arms.ts:51-55, 71-72 | calls.ts:614-617 arm with and without ms; calls.ts:633 BAD_2 set with how long | held |
| 114 | `arm` on a keyed timer needs its key, and `ms` where given at arm | arms.ts:56-58, 75-78 | calls.ts:618-621 keyed arms; calls.ts:637 BAD_4 set with its key; calls.ts:639 BAD_5 and with how long | held |
| 115 | `arm` takes no argument past key and `ms` | arms.ts:73-74, 79-80, 85-86 | calls.ts:635 BAD_3; calls.ts:641 BAD_6; calls.ts:647 BAD_9; calls.ts:649 BAD_10 a single timer set with no key | held |
| 116 | `disarm` of a single timer takes no key; of a keyed one, a key or none | arms.ts:61-68, 81-82 | calls.ts:623-630 DISARM_ALL; calls.ts:643 BAD_7 a timer that is one taken back with no key | held |
| 117 | `arm` refuses a timer nothing declares | arms.ts:83-84 | calls.ts:645 BAD_8 no such timer | held |
| 118 | A timer declared inside is armed only from inside | arms.ts:69-70, 94-98 | calls.ts:631 BAD_1 inner timer; calls.ts:657-660 armed from inside | held |
| 119 | A shape that declares arms has to define them; one that declares none cannot | arms.ts:104-106, 260-264 | calls.ts:679 a shape that names timers defines them; calls.ts:683 one that names none defines none | held |
| 120 | The builder's kind matches the shape (`after` required on a declared duration, refused on one given at arm; `each` for a keyed one) | arms.ts:108-120 | calls.ts:698 built with after; calls.ts:700 built without; calls.ts:702 keyed built with each; calls.ts:704 whether or not it says how long; calls.ts:706 keyed at-arm built without after | held |
| 121 | Timer options: a misspelt key, a `whenArmed` other than `'restart' \| 'ignore'`, a bare number or function, refused (in literals, held constants and unions) | arms.ts:122-169, 224-258 | calls.ts:723-728 optional expired/whenArmed compile, misspelt key refused; calls.ts:756-770 misspelt after/whenArmed, bad whenArmed, bare number, bare function; calls.ts:850-858 held constant, either of two objects, may be undefined, a key holding undefined; calls.ts:873-879 after's type, whenArmed, bare number on a declared duration | held |
| 122 | Options that may be `undefined`, an `after` that may be `undefined` or left out, and options of type `any` declare no duration | arms.ts:171-222 | calls.ts:803-813 compiling forms; calls.ts:814-834 options or after that may be undefined or left out, options of type any | held |
| 123 | `expired`'s change is checked against the state's data | arms.ts:137-145 | calls.ts:735 expiring changes its state as any handler does; calls.ts:737 for each key too | held |
| 124 | `expired` is given `key` (keyed timers) and a scope that can `arm` | arms.ts:46-47, 192 | calls.ts:608 expired given key and data; calls.ts:609 key and arm; calls.ts:807 arm in expired | held |
| 125 | `Value.armed`: `boolean` for a single timer, `Readonly<Record<string, true>>` for a keyed one, readonly, absent where no arms are declared | arms.ts:266-283 | calls.ts:1243-1247 armed typed by kind; calls.ts:1258 single not keys; calls.ts:1260 keyed not boolean; calls.ts:1264 no timer, no armed; calls.ts:1268 read, never written | held |
| 126 | Sibling states may share a timer name of the same kind | arms.ts:285-302 | calls.ts:1387-1393 SameKindArms compiles; calls.ts:1556 its timer read as one on `armed`; calls.ts:1557 armed or not, and nothing else | held |
| 127 | A timer name with conflicting kinds across states is refused | arms.ts:304-322 | calls.ts:1398 states that share a timer name declare it alike; calls.ts:1402 each of them | held |
| 128 | A state cannot declare again a timer an ancestor declares (direct, deep) | arms.ts:324-375 | calls.ts:1412 a timer a state above declares; calls.ts:1416 whatever kind; calls.ts:1434 however far above | held |
| 129 | A call and a timer may share a name (`pending` and `armed` apart) | arms.ts:327-354, calls.ts:206-234 | calls.ts:1364-1367 a timer beside a call of its name; calls.ts:1419-1422 a call beside a timer of its name | held |
| 130 | `call(name)` only from the declaring state or one inside it | calls.ts:14-16 | calls.ts:60 a save declared inside is called only there; calls.ts:77-79 called inside | held |
| 131 | A keyed call needs its key | calls.ts:25-26, 130-131 | calls.ts:70 calling a job takes its key; calls.ts:113 one for each key with its key and input | held |
| 132 | `cancel` of a single or a many call takes no key | calls.ts:27-28, 132-133 | calls.ts:72 one save at a time is taken back with no key; calls.ts:115 a many call taken back with no key | held |
| 133 | `call` refuses a name nothing declares | calls.ts:29-30 | calls.ts:74 no such call | held |
| 134 | `cancel` of a keyed call without a key is all of them | calls.ts:31-32 | calls.ts:76-81 cancel('run') with no key | held |
| 135 | The builder's kind matches `Shape.calls` (`single`, `each`, `many`) | calls.ts:44-45, 146-147 | calls.ts:171 built as the kind its shape names; calls.ts:191 a job is built with each | held |
| 136 | A call's `done` outcome is the ask's answer | calls.ts:46-47 | calls.ts:195 done is given how the ask ended; calls.ts:207 outcome read; calls.ts:209 what an ask answers is what the net says | held |
| 137 | A shape that declares calls has to define them | calls.ts:53-54 | calls.ts:231 a shape that names calls defines them; calls.ts:235 one that names none defines none | held |
| 138 | A call with a typed input needs it (`single` the input, `each` key and input); a bare `single` takes no argument | calls.ts:120-129, 134-135 | calls.ts:103-110 calls with their input; calls.ts:111 called with it; calls.ts:113 key and input; calls.ts:117 a bare call is called with nothing | held |
| 139 | `scope.input` is typed in a call's `done` and `progress`, and absent on a bare call | calls.ts:88-118, 143-144; own-work.ts:46, 162-176 | calls.ts:146-162 input typed in done; calls.ts:168 a bare call has nothing to read; calls.ts:297 input in a many call's progress; calls.ts:391-393 input in an each call's progress; calls.ts:1578 `input` in an ask-form call's progress; calls.ts:1594 a bare ask call's progress has none | held |
| 140 | A call's `args` maps (input, data) or (key, input) to the ask's args; omitted where the input is the args; required otherwise (a primitive input, a keyed call) | calls.ts:99-117, 139-158 | calls.ts:141-162 args given input, key and data, omitted where the input is the args; calls.ts:174 args needed where the input is not the ask's; calls.ts:176 no table at all; calls.ts:178 keyed call with input; calls.ts:181 many call; calls.ts:352 an ask that needs args | held |
| 141 | `pending[name]`: `number` for a many call, `boolean` for a single one, the same across states sharing a kind | calls.ts:161-165, 182-184 | calls.ts:1248-1251 many number, each keys, single boolean, shared name boolean; calls.ts:1262 a many call as how many, not whether | held |
| 142 | Sibling states may share a call name of the same kind | calls.ts:167-184 | calls.ts:1332-1338 SameKind compiles | held |
| 143 | A call name with conflicting kinds across states is refused | calls.ts:186-204 | calls.ts:1343 states that share a call name declare it alike; calls.ts:1347 each of them | held |
| 144 | A state cannot declare again a call an ancestor declares (direct, deep) | calls.ts:206-255 | calls.ts:1357 a call a state above declares; calls.ts:1361 whatever kind; calls.ts:1380 however far above | held |
| 145 | `whenPending` is `'ignore' \| 'restart'` and `concurrency` a number | calls.ts:257-322, 332-337, 355-360 | calls.ts:238-253 whenPending and concurrency compile; calls.ts:257 whenPending ignore or restart; calls.ts:259 concurrency a number; calls.ts:270 for each key too; calls.ts:280 an ask call for each key; calls.ts:1586-1587 ask-form `concurrency` and `whenPending`; calls.ts:1598 an ask-form `concurrency` is a number; calls.ts:1605 an ask-form `single` `whenPending` is ignore or restart | held |
| 146 | A many call takes no `whenPending`, a single call no `concurrency` (ask and own-work forms) | calls.ts:315-320, 323-345, 346-354 | calls.ts:261 a many call is never in flight to be called again; calls.ts:268 a single call has no number to hold to; calls.ts:278 an ask called one at a time neither; calls.ts:1596 an ask-form `many` takes no `whenPending` | held |
| 147 | Own-work calls `single/each/many({ args?, work, progress?, done })`: work's input from the call's input or from `args` | own-work.ts:45-50, 70-75, 156-187 | calls.ts:285-302 own work given what args makes, or what it was called with; calls.ts:305 work with no args given the input; calls.ts:329-335 inferred from args or work; calls.ts:338 the two must agree; calls.ts:344 held in a constant too | held |
| 148 | A call's input is readonly in its work | own-work.ts:87-96 | calls.ts:310 input read, never written; calls.ts:315 a list it was called with | held |
| 149 | `follow` refuses a view the net does not have | follows.ts:15-16 | net.ts:137-138 a view that feature does not have; net.ts:135-136 a feature the net does not have | held |
| 150 | A view's `args` are what it declares | follows.ts:17-18 | net.ts:144-145 what it is given is what the view declares | held |
| 151 | `args` is required where the view takes some, and may be left out where it takes none | follows.ts:86-89 | net.ts:139-140 a view that is given something is not followed without it; net.ts:134 `count`, which declares no `args`, followed with none; from.ts:72 `allFrom`, of a view that declares none, with no `args`; args.ts:75-76 a view that declares no `args` followed with none, one or one for each key; args.ts:77-79 one whose args are `{}` or all optional the same; args.ts:205 one with a field that must be given is not; args.ts:212 nor one whose args are a value or `undefined`; args.ts:219 nor one that marks them with a `?`; args.ts:341, 343, 345 a view whose args are `undefined`, `void` or both is refused where its net declares it; args.ts:468 the refusal names the view and the fix; args.ts:510 a view whose shape is a union is refused for one member of `undefined`, and args.ts:525 one whose every member declares `args` or none is not; args.ts:534-536, 550 a definition generic over its net compiles; args.ts:560 a net made with `undefined` arguments is refused by a concrete definition of it, and args.ts:562, 564, 566 by `system<N>()`, with its options left out or given, for a state, a peer or a view of it; args.ts:568-569 a net that declares none, or no net, is not; args.ts:572-573, 585-589 a function generic over the net that makes its system and uses its members compiles, and made with one refuses nothing itself; args.ts:839-845, 848, 850, 852, 854 a system a factory typed without `this` makes of such a net is refused at each member's use, called on it or taken from it, args.ts:857-885 every other member too, and args.ts:887-890 one of a net that declares none, of no net, of any or of `Net` is not; args.ts:891-894 its `port` is not held, and taken as a system of `Net` or of no net it is one | replaced by declaring no `args`, for legacy's `args: undefined` left out (design.md:777) |
| 152 | `updated` is given the view's rows, and its change is checked against data | follows.ts:32-33 | net.ts:132 `updated: (rows) => ({ data: { rows } })`; net.ts:151-152 the rows are what the view declares; circle.ts:84-85, 175-176 a change that surely sets a field it is asked from, where its `args` always asks, does not compile; circle.ts:298 a change to another field does; circle-apack.ts each of apack's follows compiles | better (design.md:1454, design.md:948) |
| 153 | A load that asks refuses a system or an ask the net does not have | loads.ts:15-18; own-work.ts:55-56 | forms.ts:710-711 a name the net does not have; forms.ts:715-716 an ask that state does not answer; forms.ts:720-721 a state that answers nothing | held |
| 154 | An asking load's `args` are the ask's, required unless the ask takes none | loads.ts:19-20, 74-81 | forms.ts:725-726 what it asks with is the ask's arguments; forms.ts:730-731 a page is a number; forms.ts:745-746 an ask that takes something is asked with it; forms.ts:683 `list`, of an ask that declares no `args`, with none; forms.ts:686 `saveAll` asks `undefined`, written; args.ts:82-84 an asking load of an ask that declares no `args` with none, of a state of the net, one for each key, and of a peer; args.ts:85-89 one whose args are `{}`, all optional or `Record<string, never>` the same; args.ts:92-96 work's ask the same, of a state another started too, and args.ts:118 outside a net; args.ts:106-107, 109 a call that asks the same, of a peer too; args.ts:125-127 a program's ask the same; args.ts:135-174 what the answer is handed is `{}`, typed `{}`, and reads no field, as a step, in each phase and as its work's input; args.ts:438-449 an ask marked with a `?` answered by forwarding to one that declares the same unmarked, and one that declares none to one that declares none; args.ts:185-187, 194-196 `undefined` written where the args take it; args.ts:225, 230, 235 a load of one with a field that must be given, or a value or `undefined`, is not; args.ts:243, 245, 247, 249 nor work's ask, of text or `void` as well; args.ts:268, 270 nor a call that asks, of a peer too; args.ts:274, 276, 278 nor a program's ask; args.ts:251, 253, 255, 280, 282 what is given is still the ask's, and `undefined` only where it takes it; args.ts:306-345 arguments of `undefined`, `void`, both, or `undefined` with a `?`, refused where they are declared: a state's asks, a net's, a peer's and those of a state its shape starts; args.ts:369-393 and by name where their type was declared outside a definition; args.ts:460-468 each refusal names the fix and what it refuses, and args.ts:471-477 a state typed to say nothing of what it is refused for, `unknown`, `any`, `{}`, `object` or a record whose names may be absent or are not text, is held to starting it as made and to nothing else, and args.ts:478-480 one refused for nothing, or read as `undefined` where an optional property takes it, to nothing; args.ts:508, 512, 516-522 an ask whose shape is a union is refused for one member of `undefined`, by a definition, by name and in `Matches`, args.ts:515 the name alone, and args.ts:524, 526 one whose every member declares `args` or none is not; args.ts:531-543, 549 a definition generic over its asks, and a program's ask generic over them, compile; args.ts:551, 553, 555, 557, 559 what one is made into with `undefined` arguments is refused where it is started, started for an owner, asked by name and started by a shape, and `Matches` names it; args.ts:576, 578 a parent a generic function made of a child declared with them is refused where it is started, for an owner too, and args.ts:580 one of a child that declares none is not; args.ts:581-583 a child made with them is refused where the generic function's parameter, a state written by hand, takes it; args.ts:618-625 a definition whose shape says nothing of what it starts is refused for what its `starts` built, in a state below it too, and args.ts:626 one that builds a start of a child that declares none is not; args.ts:627-634 a grandchild is refused where its grandparent is defined, by a shape that names what was made or names it as written by hand, and where it is started, named `mid.kid.VOID`; args.ts:635-639 a chain of three that declares none is defined and started; args.ts:640-643 a shape that starts its own kind is read once, and refused naming `VOID` and `kin.VOID`; args.ts:644-651 a definition generic over what it starts, whose shape says nothing of it, makes a state that carries what it started is refused for, refused where it is started, for an owner too, and named `kid.VOID`; args.ts:652-657 and refused where a parent is defined whose shape says nothing of it or names it as a state refused for nothing; args.ts:658-666 made with a state that declares none, it is started, a shape that names it plainly starts it, and it carries nothing; args.ts:667-668 a definition held to a net is read the same; args.ts:669-670 a grandchild of a definition whose shape says nothing of what it starts is refused, args.ts:671-679 and what each of its states starts, and args.ts:680-681 a shape that starts its own kind below the one started is read to it and once more; args.ts:687-694 what `state` or `stateIn` made with them, generic or concrete, is refused as any state, as a state written by hand and as one a plain shape names; args.ts:709-720 and by a parameter of any state, as a parent's and a registry's, as is what was made under a net that declares them (args.ts:695-696) and what a definition held to a net built; args.ts:721-724 what it is read for is still what it declares; args.ts:725-730 one refused for nothing is taken by each, made at once or generic, as one written by hand is; args.ts:732-740 a table of states, as apack's registry of pack systems keeps them, is refused one with them; args.ts:741-761 a state made generic over its asks, its shape, its net or what it starts is refused where that function takes it as any state, and args.ts:531-533 returned as made it compiles; args.ts:762-765 one written by hand is taken; args.ts:776-825 a refused state taken as one whose `R` is `unknown`, `any`, `{}`, `object`, a record whose names may be absent, are not text or are any text, or a union with `{}`, is refused where it is started, by a system, for an owner, by a function generic over what it is, from a table of them and as an entry `starts` built, and no shape names it; args.ts:826-828 one whose `R` is `never`, and one made, start; args.ts:766-774, 829-834 a state made and started in a function generic over its asks is never refused, at the function or its call, and one that takes it as a parameter whose `R` is `never`, as apack's test support does, refuses a made state where it is called | replaced by declaring no `args`, for legacy's `args: undefined` left out (design.md:777) |
| 155 | An asking load's `done` outcome is the ask's answer | loads.ts:25-26 | forms.ts:751-756 what done is handed is the ask's answer; forms.ts:671-680 `done` reads the answer and the refusal kinds | held |
| 156 | `from` names fields the state has | follows.ts:23-24, 36-37; loads.ts:27-28 | from.ts:243-244 the state has no such field to ask from; from.ts:250-251 one for each key, no locale; forms.ts:1141-1142 asking load, a field the state does not have; from.ts:727-728 a start | held |
| 157 | `args` sees only the fields `from` names | follows.ts:21-22, 38-39; loads.ts:23-24, 29-30 | from.ts:234-235 it reads the note, which it did not name; from.ts:262-263 one for each key reads the note; from.ts:614-615 own-work load; forms.ts:1125-1126 asking load | held |
| 158 | A keyed entry's `args` is given its key, typed `string`, then the fields named | follows.ts:34-35; loads.ts:38-39, 77-78 | from.ts:76-83 `both` (key first, `key.toUpperCase()` in `updated`); from.ts:560-566 own-work load `both`; from.ts:635-636 key first, which is text; forms.ts:1149-1154 asking load `(key, from)` | held |
| 159 | A keyed entry that names no fields is given its key alone | follows.ts:40-41; loads.ts:31-32 | from.ts:275-276 one for each key that names no fields; from.ts:628-629 own-work load; from.ts:546-547 untyped follow | held |
| 160 | `from: []` gives an empty object, none of whose fields can be read | follows.ts:90-93; loads.ts:82-85 | from.ts:93-100 `eachNone`; from.ts:323-324 names none, has none to read; from.ts:568-574 own-work load `eachNone`; forms.ts:1227 asking load `from: []`; forms.ts:1241 has none to read | held |
| 161 | `from: undefined` is no `from` | follows.ts:101-104, 141-143; loads.ts:93-96, 133-135 | from.ts:102-109 `eachUndefined`; from.ts:337-338 `from` undefined names no fields; from.ts:191-197 `undefinedFrom`; from.ts:575, 606 own-work loads | held |
| 162 | A `from` that may be `undefined` gives the fields or `undefined`, and they are not read unasked | follows.ts:105-111, 145-147; loads.ts:97-103, 137-139 | from.ts:111-126 `eachMaybe`, `eachMaybeAlone`; from.ts:351-352 not read unasked; from.ts:365-366 not read as though there; from.ts:211-217 `maybe`; from.ts:495-496 may each not be there; from.ts:576-582 own-work load | held |
| 163 | A `from` held in a constant gives those fields; one that may be `undefined` may give none; its names are held to the state's fields | follows.ts:112-118; loads.ts:104-110 | from.ts:128-143 `eachHeld`, `eachMaybeHeld`; from.ts:379-380 a constant that may be `undefined` may not be given; from.ts:392-393 held to the fields the state has; from.ts:583-589 own-work load | held |
| 164 | A `from` of type `any` gives no fields | follows.ts:121-124; loads.ts:113-116 | from.ts:145-152 `eachUntyped`; from.ts:406-407 none are read; from.ts:420-421 nothing given after the key; from.ts:590 own-work load; from.ts:663-664 unkeyed own-work load | held |
| 165 | A `from` written `as const` is taken | follows.ts:125-126; loads.ts:117-118 | from.ts:154-161 `eachFixed` (follow); from.ts:591-597 `eachFixed` (load) | held |
| 166 | Options held in a typed constant are taken as typed, what they leave out included | follows.ts:127-133; loads.ts:119-125 | from.ts:163-166 `eachOptions`, `eachOptionsFrom`, `eachOptionsMaybeFrom`, `options`; from.ts:429-430 options whose `from` may be left out; forms.ts:1228 asking load given held options | held |
| 167 | Type arguments given outright to `follow`/`load` (feature, view, fields, key field) | follows.ts:94-96, 134-140; loads.ts:86-88, 126-132 | from.ts:168-189 `eachOutrightNamed`, `eachOutrightAlone`, `outright`; from.ts:455-456 not given the field its keys come from; from.ts:468-469 none to be given; from.ts:481-482 `undefined` would give none; from.ts:599-605 own-work `load<In, Out, P, Fields, Each>`; from.ts:680-681; forms.ts:1229 asking load `load<'files', 'READ', 'path', 'tags'>` | held |
| 168 | A misspelt option is refused | follows.ts:97-98; loads.ts:89-90 | from.ts:441-442 a view has no such option; from.ts:670-671 a read has no such option; forms.ts:1248 asking load, no such option | held |
| 169 | A keyed entry is not also asked again from the field its keys come from | follows.ts:42-43, 99-100, 119-120; loads.ts:33-34, 91-92, 111-112 | from.ts:284-285 `eachTwice`; from.ts:291-292 where worked out; from.ts:302-303 where they may be `undefined`; from.ts:642-643 own-work load; from.ts:734-735 a start; forms.ts:1255 asking load | held |
| 170 | Whether an entry is keyed cannot go by a value | follows.ts:44-46; loads.ts:35-37 | from.ts:311-312 one view or one for each key cannot go by a value; from.ts:649-650 one read or one for each key; from.ts:760, 763 `each: undefined` is one view and one read; forms.ts:1235 one asking load; from.ts:769 with no key | held |
| 171 | A keyed entry's `each` gives a list or keyed record | follows.ts:19-20; loads.ts:21-22 | from.ts:73-74 `allEach` (list), `allTable` (table); from.ts:223-224 a note is neither a list nor a table; from.ts:507-508 a list of numbers gives no keys; from.ts:621-622 own-work load; forms.ts:1160-1161 asking load; door.ts:834-835 a start | held |
| 172 | An entry with no key has no `key` in `done` | loads.ts:40-41 | door.ts:791-792 no key to read in a read's handlers; door.ts:800-801 nor in `progress`; door.ts:810 nor for a view; forms.ts:1262 nor an asking load's | held |
| 173 | `concurrency` on a keyed load, refused on a single one (ask and own-work forms) | loads.ts:42-48, 297-332 | forms.ts:830-836 asking load each with `concurrency`; forms.ts:842-843 one read holds to no number; forms.ts:884-885 outside a net; forms.ts:905-906 asking a peer; calls.ts:1180 own-work keyed `concurrency`; calls.ts:1195-1196 own-work single refused | held |
| 174 | `every` polls a load (`ms` or `{ ms, first }`, checked) | loads.ts:140-154; own-work.ts:40-43, 97-101 | calls.ts:1186-1188 `every` as ms, `{ ms, first }`, `undefined`; calls.ts:1189-1194 bad `every`, bad `first`, missing `ms`; forms.ts:823, 833 asking load; forms.ts:859-860 asking load, `every` is milliseconds; forms.ts:1275 asking load, a bad `first`; forms.ts:1283 a missing `ms` | held |
| 175 | `reload(name, key?)` is typed by `Shape.loads`: a single load takes no key, a name nothing declares or a child's or sibling's load is refused, unions of names work | loads.ts:162-240, 355-358 | calls.ts:1100-1101 one is launched with no key; calls.ts:1104-1105 no such read; calls.ts:1106-1107 a state inside; calls.ts:1108-1111 union names; calls.ts:1125-1126 a state beside; calls.ts:1135-1136 single in siblingA; calls.ts:1144-1148 siblingB; calls.ts:1211 union names in a handler | held |
| 176 | Without `Shape.loads`, `reload` takes nothing | loads.ts:242-267 | calls.ts:1160-1161 a read whose shape does not name it is not launched again; calls.ts:1175-1177 with `loads` named | held |
| 177 | `reload`'s key is a string | loads.ts:184-185 | calls.ts:1102-1103 a key is text | held |
| 178 | `reload` is there in `setup`, answers, `done`, `progress` and `expired` | loads.ts:334-393 | calls.ts:1209 `entered`; calls.ts:1213 answers; calls.ts:1215 `expired`; calls.ts:1220 `progress`; calls.ts:1221 `done` | held |
| 179 | A definition's loads match `Shape.loads` in name and cardinality (ask and own-work forms) | loads.ts:269-289 | calls.ts:1167-1170 own-work, built with no `each` / with one; forms.ts:851-852 asking load the shape names for each key; forms.ts:1291 asking load the shape names as one, built for each key | held |
| 180 | A shape that declares loads has to define them | loads.ts:291-295 | calls.ts:1173-1174 a state whose shape names reads defines them | held |
| 181 | A state cannot declare again a load an ancestor declares | loads.ts:395-408 | calls.ts:1446-1447 a state declares no read a state above it declares | held |
| 182 | A keyed own-work load's `done` has `key: string` | own-work.ts:37 | from.ts:565 `done: (_outcome, { key }) => void key.toUpperCase()`; door.ts:816-820 `keyed` load's `done` | held |
| 183 | `sys.send` refuses an event the state only raises | internal.ts:13-19 | raising.ts:161-162 only the list raises a tick | held |
| 184 | `sys.child(handle, name)` of a keyed start needs its key, and refuses a name the state does not start | children.ts:9-18 | forms.ts:612-613 reached by its key; forms.ts:614-615 a name the state does not start; forms.ts:608-611 typed handles | held |
| 185 | `sys.stop` takes a handle `start` gave and refuses one a starter owns | setup-and-stop.ts:48-67 | systems.ts:140-142 `stop(top)`, `stop(at(...))`, `stop()`; systems.ts:146-151 its starter's to stop (by `at`, a component's `child`, `sys.child`); forms.ts:618-619 | held |
| 186 | `system(..)` takes `afterTransact` | setup-and-stop.ts:146-148 | systems.ts:267 `system({ afterTransact })` is refused; checks/package/package.test.mjs:703 `package.commit-hook-sends-in-turn`, what a store's own commit hook sends is taken in turn after the step | replaced by sends taken in turn after the step, from the store's own commit hook (design.md:224) |
| 187 | A field of one state is not read before the reader knows it is there | within.ts:11-13 | runtime.ts:72-73 a field of one state is not read before the reader knows; package.ts:28-29 a component; package.ts:74-75 after `within` another state | held |
| 188 | `within(value, path)` narrows to that state and those inside it, nested paths included | within.ts:14-15 | package.ts:73 `within(shown, 'busy')`; package.ts:111-112 `thread` and `thread.sending` | held |
| 189 | `within` refuses a state the shape does not have | within.ts:16-17 | package.ts:76-77 a state the shape does not have; package.ts:115-116 nor a state inside it | held |
| 190 | Inside a parent is not enough to read a child's field | within.ts:18-19 | package.ts:113-114 inside `thread` is not enough to know it is sending | held |
| 191 | `useState` refuses a name the window does not run | vue.ts:18-19 | package.ts:24-25 a name the window does not run | held |
| 192 | `send` refuses an event the state does not take | vue.ts:20-21 | package.ts:26-27 an event the state does not take | held |
| 193 | `child(name)` of a keyed start needs its key | vue.ts:22-23 | package.ts:43-44 a state started for each key is reached by its key; package.ts:45-48 no key for one, no such name | held |
| 194 | A started state's value may be `undefined` | vue.ts:24-27 | package.ts:54-55 a state another started may not be running; package.ts:56 read with `?.` | held |
| 195 | A component has no `ask` | vue.ts:28-29 | package.ts:30-31 a component sends, and does not ask | held |
| 196 | `BoundTo<typeof state>` and `Child<starts>` are exported types | vue.ts:10-13 | forms.ts:625, 630-633 `BoundTo<typeof kid>`; forms.ts:624, 627-629 `ChildOf<ParentShape>` | replaced by `ChildOf<Shape>` for `Child<starts>`, `BoundTo` held (design.md:1539) |
| 197 | `send` takes readonly values read from `state.value.data` | vue.ts:33-39 | package.ts:90-91 `send` with `state.value.data.items`; package.ts:92-93 still of its own type | held |
| 198 | Template: a destructured `state` reads without `.value`; a record field iterates in `v-for` | Board.vue:13-14, 20-21, 34-36 | Board.vue:14, 20-21 `board.data.title`, `board.at`; Board.vue:34-36 `v-for` over `board.data.items` | held |
| 199 | Template: `v-if` on `within(..)` or `at ===` narrows | Board.vue:23-25, 46-47 | Board.vue:24-25 both narrow; Board.vue:46-47 `openId` exists only at `open` | held |
| 200 | Template: a started state's fields read only under `v-if` or with `?.` | Board.vue:27-32, 49-50 | Board.vue:29-31 under `v-if`, with `?.`; Board.vue:49-50 a card may not be running | held |
| 201 | Template: `send` refuses an event the state does not take and one missing its fields | Board.vue:38-39, 52-56 | Board.vue:38-39 `RETITLE`, `OPEN`; Board.vue:52-53 the board takes no such event; Board.vue:55-56 an event has to carry what it declares | held |
| 202 | Template: a field the state has not, and `within` a state there is not, are refused | Board.vue:58-62 | Board.vue:58-59 no such field; Board.vue:61-62 no such state to be inside | held |
| 203 | `fromEvents` needs `given` for a state with given fields, and refuses it otherwise | starts.ts:84-91 | systems.ts:164-165 with and without `given`; systems.ts:166-167 not run without it; systems.ts:168-169 nor with something else; systems.ts:170-171 a state given nothing is run with nothing | held |
| 204 | `ShapeOf<State>` gives the declared shape | answers.ts:90-91 | matches.ts:101 `_shapeOf` Exact to `FullShape`; matches.ts:108 `_notAStateHasNoShape` | held |
| 205 | `EventsOf<State>` gives exactly the declared events | answers.ts:92, 94-95 | matches.ts:102 `_eventsOf` Exact to `PingEvent \| HostEvent`; matches.ts:107 `_eventsOfEmpty` is `never` | held |
| 206 | `AsksOf<State>` gives the asks with their exact answers | answers.ts:93, 96-97 | matches.ts:103 `_asksOf` Exact to `CounterAsks`; matches.ts:104 `answerOf` answer is number; matches.ts:105 what an ask answers is what it declares, exactly | held |
| 207 | `StateContract` is `{ events?, asks?, allow?, reports?, given? }` | matches.ts:95-99 | matches.ts:137 `_contractShape` | held |
| 208 | A state matches a contract of exactly its events and asks, `allow` covering the rest | matches.ts:100 | matches.ts:142 `_full` | held |
| 209 | An event in both `events` and `allow` matches | matches.ts:101-103 | matches.ts:143 `_eventAllowOverlap` | held |
| 210 | An empty state matches `{}` and an all-`never` contract | matches.ts:104-105 | matches.ts:146 `_empty`; matches.ts:147 `_explicitNever` | held |
| 211 | A union of states each matching the contract matches | matches.ts:106-108 | matches.ts:150 `_matchingUnion` | held |
| 212 | The reports of states it starts (one name, different reports in sibling states, keyed starts) are not counted as events the contract must list | matches.ts:47-53, 78-86, 100, 109 | matches.ts:142 `_full` over `fullState` (matches.ts:49, reports in the fourth parameter); matches.ts:153 `_siblingStarts` over `siblingStartState` (matches.ts:83) | replaced by the started states' reports declared as events the state raises for itself, the fourth type parameter `I`, never among its events (design.md:1029-1031) |
| 213 | `refuses` written as a union of names matches one written as a record | matches.ts:110-123 | matches.ts:154 `_refusesNormalized` | held |
| 214 | `reports` and `given` are checked when the contract names them, and not when it does not | matches.ts:124-127 | matches.ts:168 `_reportsAndGiven`; matches.ts:171 `_reportsAndGivenLeftOut` | held |
| 215 | A value that is not a state (an object, `never`, `any`, `unknown`) fails, as `'value is not a State'` | matches.ts:131-146 | matches.ts:175 an object is not a state; matches.ts:178 nor `never`; matches.ts:181 nor `any`; matches.ts:184 nor `unknown` (each with its `_msg` Exact on the next line) | held |
| 216 | `AnyState`, or a state with `any` events, asks, shape or given, fails as untyped | matches.ts:148-177 | matches.ts:188 any state; matches.ts:193 `any` event; matches.ts:201 `any` ask; matches.ts:210 any ask at all (`Asks`); matches.ts:217 `any` shape; matches.ts:223 given `any` (each with its `_msg` Exact) | held |
| 217 | A contract with `any` events, asks or allow fails as untyped (any) | matches.ts:179-187 | matches.ts:229 events `any`; matches.ts:234 asks; matches.ts:237 allowed events; matches.ts:240 a contract that is `any` (Exact at 231, 236, 239) | held |
| 218 | A `never` contract fails as untyped (never) | matches.ts:189-191 | matches.ts:242 nor `never`; matches.ts:244 `_msgNeverContract` | held |
| 219 | A state whose shape starts an `AnyState` does not hide an extra event | matches.ts:193-200 | matches.ts:246 a state that starts any state still takes no event its contract does not name; matches.ts:248 Exact | held |
| 220 | A union of states that each match half the contract fails, naming each missing event | matches.ts:202-210 | matches.ts:257 union of states each taking half; matches.ts:259 Exact | held |
| 221 | A contract event the state does not take fails, naming it | matches.ts:212-220 | matches.ts:264 a contract event the state does not take; matches.ts:266 Exact | held |
| 222 | An event the state takes that the contract does not list or allow fails, naming each | matches.ts:222-229 | matches.ts:270 events the contract neither names nor allows; matches.ts:272 Exact | held |
| 223 | An event whose fields differ from the contract's fails (listed or allowed) | matches.ts:231-250 | matches.ts:280 an event whose fields differ; matches.ts:290 and an allowed one (Exact at 282, 292) | held |
| 224 | An allowed event the state declares with a field more fails (both ways) | matches.ts:252-259 | matches.ts:296 an allowed event the state takes with a field more (Exact at 298); matches.ts:302 one the contract allows with a field more | held |
| 225 | A contract ask the state does not answer fails, naming it | matches.ts:261-266 | matches.ts:305 a contract ask the state does not answer; matches.ts:307 Exact | held |
| 226 | An ask the state answers that the contract does not list fails, naming it | matches.ts:268-278 | matches.ts:315 an ask the contract does not name; matches.ts:317 Exact | held |
| 227 | An ask's args differing (or `any`) fail, naming it | matches.ts:280-294, 352-359 | matches.ts:325 arguments differ; matches.ts:352 arguments `any` match no arguments (Exact at 327, 354) | held |
| 228 | An ask's answer differing fails, naming it | matches.ts:296-310 | matches.ts:331 an ask whose answer differs; matches.ts:333 Exact | held |
| 229 | An ask's refuses differing fail, naming it | matches.ts:312-330 | matches.ts:337 an ask whose refusals differ; matches.ts:339 Exact | held |
| 230 | An ask's progress differing fails, naming it | matches.ts:332-350 | matches.ts:346 an ask whose progress differs; matches.ts:348 Exact | held |
| 231 | A contract report the state does not declare fails, naming it | matches.ts:361-366 | matches.ts:361 a contract report the state does not declare; matches.ts:363 Exact | held |
| 232 | A report the state declares under `reports: never` fails, naming it | matches.ts:368-372 | matches.ts:366 a report where the contract says it reports nothing; matches.ts:368 Exact | held |
| 233 | A report whose fields differ fails, naming it | matches.ts:374-381 | matches.ts:375 a report whose fields differ; matches.ts:377 Exact | held |
| 234 | A given field under `given: never` fails, naming it | matches.ts:383-388 | matches.ts:381 a field the state must be given where the contract says nothing; matches.ts:383 Exact | held |
| 235 | A contract given field the state does not mark fails, naming it | matches.ts:390-397 | matches.ts:389 a field the contract says it is given that the state does not ask for; matches.ts:391 Exact | held |
