# Row 21 scoped borrowing

[Row 21](held-at-the-edge-execution.md#21-borrow-a-resource-in-work) lets work use what a state holds. [The
design](../held-finished.md#borrowing) says what a borrow is, and [what is built](../design.md) how it is kept.
Teardown budgets and `borrowGraceMs` are [the next row's](row-22-teardown.md): a borrow that never ends holds up the
release of what it has, and is waited for up to a deadline.

## Who decides what

| Part | Decides |
|---|---|
| Kernel | Which selection each launch is bound to (`borrows`, read by `binding`), and what each slot is (`availability`) |
| [Host](../../host/borrow.ts) | Whether a borrow is granted, waits or is refused, from those two alone |
| Door | Which names a piece of work can ask for, and the type of each handle |

The host takes no step for a borrow. An acquire of what never changes is marked `fixed`, since a kernel past its limit
on steps says nothing of one that failed, and whoever acquired it then has to.

A borrow delays what its exit gives back after it, as an update does. The kernel does not know of borrows, and one step
can hold several exits, so each `release` names in `after` what its exit gives back just before it. The host keeps what
one exit gives back in a line, and calls the next once nothing is before it and nobody borrows it.

## Reproduce

```sh
npm run conformance
node --test checks/differential/{borrow-bindings,borrow-orders,host-borrow}.test.mjs
node --test checks/core/borrow-cost.test.mjs checks/real/git-owner.test.mjs
npm run package:smoke
```

[The cases](../../conformance/borrow.ts) say what a launch is bound to and what is said of a slot, on each kernel. [A
seeded comparison](../../checks/differential/borrow-bindings.test.mjs) draws 1,500 programs and compares the binding
of every launch and every output. [The host's tests](../../checks/differential/host-borrow.test.mjs) run on both
kernels.

[Every order of five acts](../../checks/differential/borrow-orders.test.mjs), 59,049 of them, is run over what lends
alone. One piece of work asks for either of two holds, or for one while it has the other, or gives one back. Each hold
becomes ready or stops being so, and turns pass between. After every act, work that borrows has nothing left to wait
for that was not woken.

[The models](../../models/borrow.ts) run every order of publishing, settling and waking for each short script. In
`target` the work is launched before, between and after selections of A, B and C, with an update or a replacement, and
with the store's watermark behind. In `lifetime` it borrows as its state is left, inside another hold that is left with
it, beside another borrower, and across two holds. What should happen is worked out from the published trace and not
asked of the host. They visit 65,082 and 25,949 orders on each kernel.

[The Git owner](../../exemplars/git-owner.ts) keeps a repository and its watcher as one session. It was written without
widening the door. The session is held by neither `closed` nor `open` but by what both are in, and is nothing while none
is selected. So one that is selected after another was closed waits for that to have closed, and nothing is opened after
one that could not be. Both hold for one run of the owner. Another run of a state waits for nothing the one before it
held, so an owner is started again only once its stop has ended with no failure to close reported. [Its
tests](../../checks/real/git-owner.test.mjs) run it over disposable repositories with real Git. A filter that waits for
a file holds `git add` in the middle, so a switch can come before dispatch, during it and after it. They read each index
to see which repository a write reached. The watcher there is a controlled one. It does as the pinned `@apackdev/git`
does where that matters: an error closes a watch, and how closing went is dropped. [Its other
tests](../../checks/exemplars/git-owner.test.mjs) end a session whose parts fail, are late or cannot be read, over a
table in place of Git. The package itself is not run here. The owner was run over version 0.1.0 of it from an apack
checkout, on both kernels and with both of its ways to watch a tree: it staged where it was clicked, its watch went on
through a check that changed what is ignored, and every watch was closed before its repository. The exemplar's session
has no queue of its own, so a switch inside such a queue is not tried.

An abort listener is written `() => void close()`. One that returns the promise of `close` has its rejection thrown by
Node, where no caller can catch it.

## Cost

Node 24.16.0 counts the blocks of code that run. The counts move by a few from run to run, and do not depend on how
fast or busy the machine is. Each row is one borrow or one step, with 1, 100 and 1,000 of what is varied. A scan would
add at least one block for each.

| Counted | Varied | 1 | 100 | 1,000 |
|---|---|---:|---:|---:|
| Launch and its binding | Holds in sight | 168 | 179 | 171 |
| Grant and return | Holds in sight | 585 | 567 | 547 |
| Grant and return | Others borrowing the same | 593 | 647 | 733 |
| Grant and return | Others borrowing another | 579 | 633 | 733 |
| Cancel one that waits | Others waiting | 416 | 501 | 554 |
| A step that decides one hold | Others waiting for another | 509 | 560 | 613 |

One piece of work that asks for one hold many times at once runs 36 blocks for each, of 100 as of 2,000: 72,484 for
2,000. Work begins to wait only while it borrows nothing, so what it has waiting is looked through as the first of what
it borrows together begins, and not again. What waits by then is refused, and what was woken looks again in its own
turn, so each wait is looked at once. For all 531,441 orders of six acts the outcome after every act is the one it is
where each grant looks through them.

What growth there is comes from the depth of the kernel's maps. The same work takes 91 store transactions with a
borrow and 91 without. The kernel's configuration is as large after 1,000 selections as after one. With forced GC
nothing of a borrow is reachable after success, rejection, cancellation, waiting, retirement, drain or close. No map
or set of the host grows as states are entered and left.

A step of a program without holds runs one block more for an edit (203 to 204), 13 more for a call (1,666 to 1,679)
and four more for an ask (154 to 158) than at base `5d16c076`. With a hold that follows a field, an edit of that field
goes from 255 to 280 blocks, and an edit of another from 185 to 188. Leaving a state runs as many blocks for each hold
as before: 34.1 of 100 and 35.1 of 1,000 at the base, and 35.0 and 34.1 here.

Instantiations by `tsc --noEmit --extendedDiagnostics` over `type-tests/*.ts`, with the settings of
`tsconfig.base.json`, first with the base's own files and then with [the new one](../../type-tests/borrow.ts):

| TypeScript | Base | Here, the same files | With the new file |
|---|---:|---:|---:|
| 5.7.3 | 3,153,593 | 3,234,490 | 3,286,781 |
| 6.0.3 | 2,162,987 | 2,201,087 | 2,238,183 |
| 7.0.2 | 2,380,449 | 2,429,772 | 2,468,443 |

What `use` and a `done` are typed as was fixed after this row was merged as `b7072fe0`. That has a cost of its own, with
the type tests of that commit and then with those it adds, most of them in [`work.ts`](../../type-tests/work.ts),
[`args.ts`](../../type-tests/args.ts), [`rows.ts`](../../type-tests/rows.ts), [`kinds.ts`](../../type-tests/kinds.ts),
[`spread.ts`](../../type-tests/spread.ts), [`beside.ts`](../../type-tests/beside.ts),
[`found.ts`](../../type-tests/found.ts) and [`apart.ts`](../../type-tests/apart.ts):

| TypeScript | `b7072fe0` | Fixed, the same files | With what it adds, in four groups |
|---|---:|---:|---:|
| 5.7.3 | 3,286,673 | 6,395,142 | 89,434,571 |
| 6.0.3 | 2,238,100 | 3,967,084 | 49,806,494 |
| 7.0.2 | 2,467,194 | 4,449,205 | 51,841,127 |

TypeScript 5.7 and 6.0 need more memory for all of those tests at once than Node allows them, so `npm run check`
compiles them in four groups. The largest takes 2.8 GB. A system with 450 loads and 450 follows of a net with 200 asks
and 200 views, each with an `args` that makes a literal, takes TypeScript 7.0.2 some 2.4 s, where it took 0.6 s on
`ef0dc2c5`, and one with 45 of each 0.36 s, where it took 0.12 s.

## What would break these guarantees

Each of these was changed in a copy of the tree, and failed the check beside it.

| Claim | Change | What fails |
|---|---|---|
| `held.borrow-scope` | Bind work to what is held below its own state | `work sees what the state that declared it holds and those above…` |
| `held.borrow-target` | Bind a bare call at dispatch | `prepare binds before its change…` |
| `held.borrow-target` | Give each launch of a poll a new binding | `a poll borrows what its input was selected with…` |
| `held.borrow-target` | Treat a selection made only within a step as the one that recurred | `what was selected only within a step is lent to nobody…` |
| `held.borrow-target` | Keep what a handler changed though it was taken back | `a handler that is taken back leaves no binding…` |
| `held.borrow-target`, `reconcile.args-that-throw` | Read the message again for the reason a hold failed | `args that throws what says another thing each time it is read has one reason…` |
| `held.borrow-target` | Grant what was woken without looking whether its work is over | `a borrow that was woken looks again…` |
| `held.borrow-lifetime` | Leave a borrow registered once it is over | `work that borrows never waits for another…` |
| `held.borrow-lifetime` | Abort only the acquire's signal at close | `closing refuses what waits…` |
| `held.borrow-lifetime` | Hand what a callback returned to a native promise | `what a callback returned is followed outside the handler that settles it…` |
| `held.borrow-lifetime` | Call each `then` on the stack that settled the last | `neither whoever asks nor whoever settles what a callback returned calls what comes of it` |
| `held.borrow-lifetime` | Refuse nothing that waits as the first borrow begins | `work that borrows waits for nothing else, in whatever order…` |
| `held.borrow-lifetime` | Look through what waits at every grant | The same, and `what one piece of work asks for at once costs each the same…` |
| None, the Git owner | Hold the Git owner's session in `open` | `one that was closed is confirmed closed before the next is opened…`, and the exemplar |
| `held.released-in-order` | Give back whatever nobody borrows, whatever is before it | `what is borrowed or updated delays what a stop gives back after it…`, and the same for a drain and a move |
| `held.released-in-order` | Follow nothing where what an exit names was given back already | `one that a change let go and gave back delays nothing…` |
| `held.released-in-order` | Name a private hold that was given back unconfirmed | `one that was given back unconfirmed hides nobody's place…` |

## Minimal failures

- Hold `parent` in a state and `child` in one inside it, borrow `child` and stop. `parent` was released at once, while
  `child` was still used. With both in one state, the second was released before the first. A borrow held back its own
  release and none that its exit gives back after it.

- Return from a callback a thenable whose resolver a handler calls, with an object whose `then` raises an event. A
  native promise read that `then` on the handler's stack, and the event it raised was committed. What work returns
  had always been followed outside any handler, and what a callback returns now is by the same code. A thenable that
  settles with itself was followed for ever, and is now refused as a cycle.
- Throw from `args` an error whose message is another each time it is read. The defect and the reason a borrow was
  refused each read it, so the two differed, for a write and a run too. It is read once, and both say that. The error is
  handed on as it was thrown.
- Close the Git owner's repository and select another while the first still closes. The session was held by `open`, so
  entering that state again opened a second beside the first, also where the first had failed to close. Two exits of a
  state are independent, and so are the holds each entry makes.
- Stop a state from inside a borrow's callback, before it first waits. The host the exemplars run on counted a borrower
  once its callback had returned, so the handle was given back before its last use and its signal never aborted. The
  system's host counts it before. The host of their own also gave back a hold before one ahead of it that was still
  borrowed, where that one was to be replaced, and read what a callback returned inside the handler that settled it.
  They run on the system's host now.
- Select another repository, and click a file of the first while it is still on the screen. The panel sent the click
  with the selection it had by then, so a file of the same name was staged in the other. A click now says the selection
  its files were shown with.
- Give up on a watch before it has opened, then close its repository. The watch was counted only once it had opened, so
  the repository was closed under it and the next was opened. It is counted from when it is asked for, and ended as it
  lands. A stop that failed was forgotten, so its session was closed as if nothing had been left.
- Ask the Git owner to stage from elsewhere than the panel, and have it fail once some of it is staged. The owner
  raised a read and returned a refusal, which took the read back, so what was staged was not shown. The refusal is kept
  now.
- Let a watcher's own loop go on checking its subscription after its stop. A check was still taken, so its repository
  was never closed, or was closed under one. None is begun once the session is closing.
- Watch through `@apackdev/git` with a directory newly ignored. A subscription was handed on without its `check`, so
  the watcher closed the watch and opened another, and heard nothing between.
- Return an asynchronous callback's result from a helper generic in it. `use` and `done` were typed as giving a promise
  of what they give, so calling `then` on it compiled and failed.
- Give a `done` that takes something to `cancel` to work that settles with a promise that can be cancelled. That is
  followed too, so `cancel` was called on a number. The compiler refuses it now, also where only one of the things the
  work may settle with is such a promise, and where only one of two promises the work may give settles with one. An
  answer that has no `done` is not held to that last, and nor is what a hold acquires. A helper that is generic in what
  it gives is taken beside a `done` that says it, and is refused where what it gives is such a promise that it is
  handed, as `({ job }) => job` is.
- Give a `done` that takes `{}` to work that finds what it gives by the key its `args` hand it, where that key's is
  `null`. The work was read with nothing put for the key, a promise passes for `{}`, and `toString` was called on
  `null`. It is asked with what it will be handed now, so a copy of `{ name: 1 }` is no `{ name?: string }` either.
- Give a load work that may be either of two functions, one that gives something to `cancel` and one that gives a
  promise that can be cancelled. The compiler takes what one of the two gives for both, so `cancel` was called on a
  number. What each gives is read out of the work now, as far as the compiler knows it as either. Where it sees the two
  chosen between, as `flag ? job : timer`, it keeps only the one that the other passes for, in place or in a `const`,
  and so it does with a function that returns either, as `() => (flag ? job() : timer())`. Those are still taken.
- Say that a `done` may be handed no outcome, `(outcome?: Outcome<Profile>)`, beside work that gives a part of a profile
  or a promise of a number. What it takes was read only of one that is an `Outcome` as it stands, so the work was held
  to nothing and the `done` was handed `1`.
- Misspell the field that a timer's `expired` changes. That compiled, where in a `done` it did not, and the kernel
  refused it as it ran. It does not compile now. One still may where the state has no field, where the change does not
  say which it names, as `{ [key]: 1 }`, and beside a right one that is written in the same place, as
  `() => (late ? { data: { n: 1 } } : { data: { m: 1 } })`: the compiler makes the two one type. So may one from a
  handler, from an `entered` or beside an answer in a helper that is generic in the shape of its state, in its events,
  internal ones too, or in its asks, and one beside an answer where the asks are `any`, as before.
- Select a directory, start the Git owner again and select it again, then click what was on the screen from before. The
  owner counts from the beginning, so both were its first selection, and the file was staged. The panel then counted
  what it had shown, which said nothing to the owner of a click already on its way, nor once both were started again.
  Whoever starts an owner says which run it is now, and a selection says that too. It did so in text that a run and a
  directory with the same text in their names could give too, and is now told apart whatever they are called.
- Start the panel again. It showed nothing until another repository was selected, and an owner that was started again
  left what the last one had on the screen. The panel asks as it starts, and the owner says that it has none.
- Change files, click or check faster than a status is read. Each began the read anew, so nothing was shown until they
  stopped. The session then read in a loop of its own, which clicks and checks still began anew, and which said nothing
  of a read that failed while files changed. The owner has one read under way now. What asks meanwhile is remembered,
  and one more read follows it for all of that. So one that never ends hides every change of that selection after it.
  It holds up the next repository that is selected too, which is opened once nobody borrows the last. Nothing here says
  so.
- Have a repository fail to close as it is opened, then select another and close that in one turn. What said that the
  first was open still was cleared as the second was selected, and nothing said it again, so the owner looked as if it
  could be started again. The owner keeps that for as long as it runs, apart from what went wrong last.
- Give `@apackdev/git` no watch. Its watcher starts all the same and logs that, so `CHECK` said that it was watched. It
  said so too where Git's own files were watched and the tree was not. What the repository says of its watches counts
  now, beside whether any is open.
- Ask for one hold 2,000 times at once. Every grant looked at all that still waited, which was 2,001,000 looks.
- Select again while a hold's acquire fails, then leave. The host recorded the failure under the generation's number,
  though the kernel says it under the slot's, and kept that record for good. The same was left behind by a `failed`
  handler that leaves its state, and by an acquire that failed after the system had closed. A failure is now kept only
  for what never changes, and only until the step that takes it is published.
- Declare a full hold whose `acquired` takes no parameters and moves to another state. With the short hold as the
  builder's first overload the compiler typed that state as any string, and the graph no longer had the move. The full
  hold's overload comes first.
- Forge the receipt of an acquire past the limit on steps. The kernel gives back what was acquired and says no more, and
  work that waited for it waited until its state was left. It is now refused as `HOLD_FAILED`, as below the limit.
- Let work fail while a borrow it did not await is open. The borrow is aborted with it, and its rejection was one that
  nobody handled, which ends a Node process.
- Refresh the status before the answer to a stage has arrived. The first panel ignored what it was told and showed the
  old list for good. It now asks again once its last stage is done, as apack does.
- Remove a repository's directory while `git add` still waits in it. The test hung about one run in two. What was made
  last is now taken down first.
