# Row 22 bounded teardown

[Row 22](held-at-the-edge-execution.md#22-bound-teardown-and-verify-migration-readiness) gives everything a system told
to end a time to end by. [The design](../held-finished.md#bounding-teardown) says why, and
[what is built](../design.md#teardown) says how long, from when, and what is reported.

## Who decides what

| Part | Decides |
|---|---|
| [Deadlines](../../host/teardown.ts) | Which of the times given to one thing holds, and when its time has come. It knows nothing of what it counts |
| [Host](../../host/index.ts) | What is told to end and when, what has ended, and what is given up on. It has the only clock |
| Kernel | What a stop or drain waits for (`awaited`), that nothing is acquired in place of what was given up on, and what each request lists |
| Runtime and package | Which limits are none, and that a stop's own limit can only shorten the system's |

The kernel is told of no time. `abandoned` is an input as `settled` is, and a kernel ignores one for what was not told
to end.

What is given for either set of limits is refused where it is no object, or is a list. A key that names no limit is
ignored, as it is in every other option of a system. The compiler refuses a misspelt one written in place, and a stop
is not to fail for an object that has more in it.

## A change to what was merged

A second `stop` of an address used to be over at once while the first still waited for its cleanup. It now waits for
that cleanup too, as [the design](../held-finished.md#bounding-teardown) has it, and says what was given up on in it.
The answers and writes the first one dropped stay in the first one's list.

This was made in a commit of its own, `61e9a24f`, but `git revert` does not take it out: what came after it conflicts in
both kernels, `host/index.ts`, `contract/index.ts` and `conformance/drain.ts`. In the reference the behaviour is one
line of `stopOf`, the one that adds what is `departing` to what a stop waits for. Core has it in two places: `covered`
in its `stop`, and the two lines of its `awaited` that read `departing` and `departed`, for a stop that no step took.
With `departing` empty in the one, and `covered` empty and those two lines gone in the other, a second stop settles
alone again and the kernels agree. This was tried in a copy. Then what `61e9a24f` changed in the claims, in
`conformance/drain.ts` and in `checks/differential/host.test.mjs` goes back by hand, and so do the later cases that fail
without it, in which one stop joins or shortens another: in `conformance/abandoned.ts`, `models/teardown.ts`,
`checks/package/teardown.test.mjs` and `checks/differential/teardown.test.mjs`.

## Reproduce

```sh
npm run conformance
node --test checks/models/{lifecycle,models}.test.mjs checks/differential/{abandoned,teardown,teardown-random}.test.mjs
node --test checks/package/teardown.test.mjs checks/real/teardown.test.mjs
node --test checks/core/teardown-cost.test.mjs
npm run package:smoke
```

[The cases](../../conformance/abandoned.ts) say what a kernel does as it is told that nobody waits any longer. [A
seeded comparison](../../checks/differential/abandoned.test.mjs) has both kernels told so at any point of a program and
compares every output. [The host's tests](../../checks/differential/teardown.test.mjs) run on both kernels with a clock
that moves only when it is told to. [Programs drawn from a seed](../../checks/differential/teardown-random.test.mjs)
stop, drain, restart and close states whose adapters and work may never end, over a store that is slow to be durable and
a scheduler that is late. Each wait has to end by its limit, each handle to go back once and never in use, and both
kernels to say the same. 2,800 seeds pass, and 150 of them are run with the checks.

[The models](../../models/teardown.ts) run a system with limits under every order of a call ending, time running out
and the step between them being published. A stop and a drain of the same state overlap in 643 orders each way
round. Holds that one exit gives back in order take 18,441 orders over four scripts, and a hold that is replaced takes
6,054 over two. [The lifecycle model](../../models/lifecycle.ts), which imports neither kernel nor host, can let time
run out for any call that is to end, and [its driver](../../models/changing.ts) compares 3,726 schedules with it.

[The real processes](../../checks/real/teardown.test.mjs) are sessions that one adapter owns, each a child process with
a lock on one resource. The adapter keeps for each session whether it is running, closed or not confirmed, and starts
another only over one that is closed. No test reads a defect or a line of `gaveUp` to decide that. A child that ignores
what it is told is given up on, and nothing takes its place until it has been killed and seen to end. A program that is
killed some seconds after it is told to end, as a desktop does with its server, stops with a shorter limit and has time
to say what it left.

[The Git owner](../../checks/real/git-owner.test.mjs) is asked for another repository while `git add` still runs past
the limit, at once and after it was closed. The write is given up on and its session is not closed under it. Neither
the other repository nor the same one opens for as long as that owner runs, though git ends and the session is then
closed. An owner started anew opens it. The ask that staged is wanted still where nothing closed the repository
between, so it goes on, and `settled()` waits for it.

## Cost

Node 24.16.0 counts the blocks of code that run. The counts move by a few from run to run and do not depend on how busy
the machine is. The first three columns are the head before the series and each preceding head.

| One | `1e7af99e` | `5d16c076` | `60dcd74a` | Here |
|---|---:|---:|---:|---:|
| Edit, no holds | 313 | 315 | 319 | 319 |
| Edit, 100 holds that do not follow it | 281 | 279 | 283 | 283 |
| Ask that work answers | 540 | 542 | 550 | 586 |
| Enter and leave, for each hold of 100 | 554.6 | 587.6 | 719.7 | 734.8 |
| Enter and leave a state with work | 1,089 | 1,095 | 1,124 | 1,167 |
| Stop with one hold | 417 | 439 | 449 | 590 |
| Drain with one hold | 425 | 450 | 460 | 576 |
| Close, for each hold of 100 | 16.2 | 23.2 | 26.2 | 37.3 |
| Launch and its binding, 100 holds in sight | – | – | 179 | 184 |
| Borrow and give back, 100 others borrowing the same | – | – | 647 | 696 |
| Cancel work that waits, 100 others waiting | – | – | 501 | 563 |
| Each more that one piece of work borrows at once | – | – | 35.9 | 37.9 |

Of what a stop gained, 66 blocks came with the change to what was merged, and about 45 with keeping what is owed under
each run by its number. That is how a stop finds what it waits for, and the rest is its time.

A stop that gives no less time than all that is ending has looks at none of it. One that gives less looks at what it
waits for and at nothing else:

| Blocks for one stop | Varied | 1 | 100 | 1,000 |
|---|---|---:|---:|---:|
| Of a state with a hold | Other states that hold something | 786 | 760 | 813 |
| Of a state with a hold | Other states that hold nothing | 579 | 621 | 658 |
| Of a state with a hold | Others told to end together, still ending | 669 | 784 | 884 |
| With 5 ms for it | Others still ending, each by a stop of its own | 835 | 1,006 | 1,228 |
| With 5 ms for it | The same, each with a little less time than the last | 829 | 1,000 | 1,225 |

What growth there is comes from the depth of the kernel's maps. Giving back each of 100 holds takes 304 blocks, and each
of 1,000 takes 343. A stop of everything with less time takes 25 for each hold of one state that is ending already, and
122 to 133 for each of as many states. What one exit gives back has one timer, and what gives nothing back sets none.
What a stop lists is kept by its name, so one more release that fails makes it keep as much anew after 2,000 of them
as after one.

Microseconds, as the median and the 10th and 90th percentiles of 30 batches. Each number is the median of five runs,
each head in a process of its own and the heads in turn. Other programs kept the machine busy, so these are weaker than
the counts:

| Kernel | One | `1e7af99e` | `5d16c076` | `60dcd74a` | Here |
|---|---|---:|---:|---:|---:|
| Core | Edit, no holds | 14.7 (13.3–19.4) | 16.8 (15.2–19.4) | 19.6 (16.0–24.1) | 17.6 (15.5–21.2) |
| Core | Edit beside a hold | 14.6 (13.9–16.6) | 16.5 (14.6–20.4) | 17.2 (15.1–19.4) | 16.5 (15.4–19.9) |
| Core | Stop, 1 other state | 17.9 (16.6–20.6) | 34.3 (32.1–37.6) | 36.1 (34.0–43.7) | 37.4 (34.4–42.4) |
| Core | Stop, 100 others | 17.9 (16.3–20.0) | 32.7 (31.0–36.1) | 36.5 (32.3–42.5) | 39.9 (35.0–47.1) |
| Core | Stop, 1,000 others | 17.5 (16.1–19.6) | 34.8 (32.9–39.2) | 39.8 (34.5–47.1) | 37.0 (35.7–40.4) |
| Reference | Edit, no holds | 37.2 (31.0–51.2) | 37.2 (30.2–47.7) | 41.6 (32.0–58.0) | 38.2 (31.3–52.2) |
| Reference | Edit beside a hold | 31.4 (26.4–46.9) | 31.1 (27.8–40.7) | 36.9 (29.9–51.2) | 33.8 (28.1–51.0) |
| Reference | Stop, 1 other state | 32.7 (25.8–39.5) | 56.1 (45.7–73.0) | 61.3 (51.5–80.4) | 62.3 (52.8–74.8) |
| Reference | Stop, 100 others | 81.2 (73.1–96.5) | 116.4 (104.6–128.0) | 135.4 (118.2–157.8) | 122.8 (111.4–147.1) |

`tools/holds-bench.mjs` was run six times against `60dcd74a`, three with each head first. Over its 22 rows the median
here is between 0.94 and 1.02 of what it was. The edit of one field with no holds is 3.8 µs there and 3.6 here with
core, and 5.8 and 5.6 with the reference.

Heap for each of 2,000 states that run, each with a hold and work, and what is left of each once all have stopped,
with forced GC, as the median of five:

| | `1e7af99e` | `5d16c076` | `60dcd74a` | Here |
|---|---:|---:|---:|---:|
| Bytes while it runs | 7,426 | 8,565 | 9,403 | 10,445 |
| Bytes once it has stopped | 31 | 32 | 57 | 57 |

What is left moves by more than that between runs of one head. With a call that never ends, and with a scheduler that
never runs what it was given, nothing of the host, its data, its clock or its handles is reachable once it was given up
on. A borrow's callback is tried with six kinds of what it can return: a promise, one of another class, a thenable, and
three in which one leads to another.

Instantiations by `tsc --noEmit --extendedDiagnostics` over `type-tests/*.ts`, with the settings of
`tsconfig.base.json`. The last column has the type tests this row adds.

| TypeScript | `1e7af99e` | `5d16c076` | `60dcd74a` | Here, the same files | Here |
|---|---:|---:|---:|---:|---:|
| 5.7.3 | 3,129,794 | 3,153,536 | 3,286,673 | 3,288,042 | 3,288,109 |
| 6.0.3 | 2,145,916 | 2,162,951 | 2,238,100 | 2,239,331 | 2,239,359 |
| 7.0.2 | 2,355,487 | 2,380,413 | 2,467,194 | 2,468,687 | 2,468,738 |

Each head has its own files. With the files of `1e7af99e` this one takes 3,218,882, 2,190,133 and 2,411,855. All of it
is this row alone: what was fixed in row 21 since is counted in [its record](row-21-borrowing.md).

## What would break these guarantees

Each was changed in a copy of the tree, and failed the check beside it.

| Claim | Change | What fails |
|---|---|---|
| `held.teardown-budget` | Let `withinMs` give more than the system's limit | `a later limit tightens…` |
| `held.teardown-budget` | Count the time of a borrow anew as its work lands | `a borrow has what is left of the time of its work…` |
| `held.teardown-budget` | Have a stop shorten the time of work it does not wait for | `work is given less time by a stop of its own state and by no other` |
| `held.teardown-budget` | Have a close give one stop's time to everything | `a close takes the time of a stop of one state for that state alone` |
| `held.teardown-budget` | Begin work that a scheduler held until the system closed | `nothing begins once a system has begun to close…` |
| `held.teardown-budget` | Give up on a release in the turn it is first called in | `a release first called as what is before it is given up on…` |
| `held.teardown-budget` | Look at every unfinished stop to find one by its token | `a stop with a shorter limit costs the same…` |
| `held.teardown-budget` | Have every stop look at all it waits for | `stopping everything costs a host the same…` |
| `held.teardown-budget` | Compare a stop with the last deadline given, not the latest | `a stop shortens what has longer though…` |
| `held.teardown-budget` | Look no more at a release that is asked for past its time | `a release that a step held by the store asks for too late…` |
| `held.teardown-budget` | Leave a timer for what has ended | `a borrower that returns before it is reported is not, and leaves no timer` |
| `held.abandonment-visible` | Have what follows a borrow's callback reach what lends | `a borrow that gives a thenable that never ends keeps nothing…`, and with each other thing it can give |
| `held.abandonment-visible` | List what was in doubt as it was declared, not as it came to be held | `a stop lists what was in doubt before it in the order…` |
| `held.abandonment-visible` | Release a handle that an update may still use | `a handle that an unreadable late end may still use is given back by nobody` |
| `held.abandonment-visible` | Keep the reason of an abort with its stack unread | `work that never ends keeps nothing of the system that gave up on it…` |
| `held.teardown-budget` | Take back a timer before what waits on it has its new time | `what ends as its timer is taken back for a sooner one…` |
| `held.abandonment-visible` | Listen for a late end only once what waits for it was told to go | `an update that ends as it is told that its instance goes…` |
| `held.abandonment-visible` | Say nothing of a borrow that failed once its work had landed | `a borrow that fails once it was given up on is said once…` |
| `held.abandonment-visible` | Leave the state out of a report made after a close | `each report of what was given up on is of the state it was in…` |
| `held.teardown-budget` | Give an answer nobody has a use for no deadline | `an answer whose asker has gone has a deadline where nothing is done with it…` |
| `held.teardown-budget` | Wait for what is before a hold on its exit past its own limit | `what waits behind an update on its exit is given up on by its own limit…` |
| `held.abandonment-visible` | Say a late failure also where its work is told of it | `a borrow that fails once it was given up on is said once…` |
| `held.abandonment-visible` | Move what a stop lists as it is in doubt again | `a release that failed or could not be confirmed is listed once…` |
| `held.abandonment-visible` | Copy what a stop lists for each more it lists | `one more release that fails makes a stop keep as much anew…` |
| `held.abandonment-visible` | Forget that an update could not say that it cleaned up, once its hold is being given back | `a release that failed or could not be confirmed is listed once…` |
| `held.abandonment-visible` | Give back a handle whose update could not be read | `a handle whose update could not be read is given back by nobody…` |
| `held.abandonment-visible` | Report what was given up on once more though it ended well | `what was given up on and ends well after all is not said again` |
| `held.teardown-budget` | Read a clock for a deadline without catching what it throws | `a clock that cannot say the time costs a deadline…` |
| `held.teardown-budget` | Take a clock that cannot say the time to say that there is none left | `a clock that fails some of the times it is read never…` |
| `held.teardown-budget` | Go by the clock alone and not by a timer that has fired | `a timer that fires before the clock has come that far…` |
| `held.teardown-budget` | Give up on what one exit gives back from the last to the first | `what one exit gives back runs out of time in its order…` |
| `held.teardown-budget` | Give a deadline to an acquire that is wanted still | `an acquire that is wanted still has no deadline…` |
| `held.teardown-budget` | Report no borrower once one of two has returned | `of two borrowers the one that is there after their grace…` |
| `answer.ends-once` | Leave what was asked for an answer nobody wants until that is given up on | `what was asked for an answer that nobody wants is told to end with it…` |
| `answer.ends-once` | Let an answer nobody wants ask more | `an answer nobody has a use for any more ends with all that it asked…` |
| `held.abandonment-visible` | Take back a borrower's timer before anyone hears how what is given up on ends | `an update that ends as its borrower's timer is taken back…` |
| `held.abandonment-visible` | Say what a borrow failed with where its work was said to fail with that | `a borrow that fails once it was given up on is said once…` |
| `held.abandonment-visible` | Take two failures that are one text for one | The same |
| `held.abandonment-visible` | Say only the first half of why a late acquire may have left something held | `what ends late settles nothing again…` |
| `held.teardown-budget` | Keep the deadline of what no timer could be set for | `a deadline that no timer could be set for bounds nothing…` |
| `step.function` | End what was asked for an answer by a call for each link | `a step that ends a very long chain of asks does not throw` |
| `work.ask-ends-with-it` | Take an ask from the queue though the work that asked has ended | `an ask in the queue of a step as the work that asked ends…` |
| `work.ask-ends-with-it` | Leave what an answer launched whose own change ended the work that asked | The same |
| `work.asks-a-peer` | Give up what work asked of a peer as it is told to end, though a `done` waits for it | `work told to end as its asker left keeps what it asked of a peer…` |
| `work.asks-a-peer` | Give it up only as the work is told to end, and not as it is dropped after that | The same |
| `step.withdraws-what-it-ends` | Launch the work of an answer whose asker the same step ended | `an ask in the queue of a step as the work that asked ends…` |
| `step.withdraws-what-it-ends` | Launch a read, or follow a view, that the same step asks for anew or no longer | `a read or a view that is asked anew, no longer or not at all…` |
| `step.withdraws-what-it-ends` | Let a stop leave out an answer or a write that its own step launched, though somebody still waited for it | `a stop lists an answer or a write that its own step launched…` |
| `step.withdraws-what-it-ends` | Keep the name of work that was taken back in the state that would have run it | `work a step takes back leaves nothing in the state…` |
| `held.teardown-budget` | Let work borrow that the step that launches it tells to end | `work whose own step ends who asked never runs…` |
| `held.borrow-lifetime` | Refuse a borrow of cancelled work for what became of its hold | `work that one step cancels as it replaces what the work waits for…` |
| `answer.forward` | Launch a forward of a `done` whose asker has gone | `a done that forwards once its asker has left asks nobody…` |

Of 103 such changes to the host, 102 fail a test. The other takes away a guard older than this row, by which a release
cannot be skipped, and nothing asks for one to be. All 18 to how the kernels find what a stop waits for fail one, and
so do 11 to how a borrow's callback is called and followed. 15 more were made to what a later review had changed, and
each fails one. So do all 29 to what the review after that had changed. The next review made its own, found 11 that no
test noticed, and each of those fails one now, as do 12 to what was changed for it, and 13 to what was changed for the
one after. So do 18 to what was changed in the host for the last, and 39 to what was changed in the kernels and the host
after it. Lines of the host and the kernels whose absence no test could tell were removed.

## Minimal failures

- Hold two things, the first of them private, have the second land first and both be given back unconfirmed, and stop.
  Core listed them in the order they came to be held and the reference in the order they were declared, as it gave the
  private one back before it had moved it to its place. Both now list the order they came to be held. No order of up to
  five things that can come back for two or three holds of five kinds tells the kernels apart, whether a stop, a drain
  or a move ends it.
- Stop a hundred times everything that a thousand earlier stops still wait for. With the shorter way for a stop that
  shortens nothing left out, each of the hundred looked at all thousand. The full check found it by the counted cost.
- Borrow a hold for ever, with two more behind it whose release is `async () => {}`, and stop. At the deadline the
  first was given up on and the other two were called, and then given up on in the same instant though each ended a
  microtask later. One that is called with no time left has that turn, whichever way it came to be called.
- Stop 1,000 states whose release hangs, then 1,000 others with a shorter limit. It took 19.5 s: each stop asked the
  kernel of everything that was ending whether it waited for that, and each answer looked through every unfinished
  stop. The kernel now lists what a request waits for, and the same takes 34 ms.
- Have a stop shorten the time of a hold that is in use. Its borrower was reported as there for as long as the new
  limit gave, and not for as long as it had been.
- Stop a state while the store has not made durable the step that ends its update, and let the deadline pass. The
  release is asked for by a step that comes only after that. With a borrower still there it was called for by nobody
  again, and the stop never ended. It is looked at once more as it is asked for.
- Give up on work whose signal was aborted. The abort's reason is an `Error`, and one keeps every function it was made
  under until its stack is read. So a program that kept its signal kept the host. The stack is read as the work is
  given up on.
- Have a scheduler keep a launch it never runs, and stop. The work landed as skipped, and what the scheduler kept led to
  the clock and to the launch's input. What never began is now cut from its host as it lands.
- Let a borrow outlive its work past its time, then let the work land. It was given a second timer.
- Give a system a clock whose cancel throws. The throw came out of `stop`.
- Stop everything within 300 ms, and have the store fail in that step. The system closed and gave everything 10,000 ms,
  as the kernel had nothing under a request it never took. It says now what such a request would have waited for.
- Have a scheduler land work as the clock is read for its deadline. The deadline was given to what had ended: 10 s later
  it was given up on, and `settled()` never resolved. An update that was wanted could be given up on so.
- Keep the signal of an acquire, an update or a borrow that was aborted and ended in time, or the error of a `use` or an
  `ask` that was refused as it was made. Each kept the clock, and some the host. A stack is
  read as its error is made or its signal aborted, which adds about 5 µs to an abort's 4.
- Raise `Error.stackTraceLimit`. With the 10 it is by default a cleanup's error stops short of the host, so a test at
  the default does not find that it keeps it. The tests raise it.
- Give up on an update whose thenable settles as the signal of its instance is aborted. That was before anything
  listened for its late end, so its handle was given back by nobody.
- Have a clock's cancel land what its timer was for, as a stop gives it less time. The deadline was given to what had
  ended, as it was once by a clock that was read.
- Have a borrow fail after both it and its work were given up on, or after its work had landed. Nothing said so. Two
  borrows of one state had the same words too, so each says the number of its work now.
- Keep the signal of a short hold. The door makes that one, and its reason kept the clock with a longer stack limit.
- Ask for a stop with the token `NaN`. Core threw, as no wait asked for with it is found again. Neither kernel takes
  one.
- Return an outcome that cannot be read, from an update that was given up on. Nobody can say that it has ended, so its
  handle is released by nobody, and one more defect says so.
- Ask for an answer that has work and no `done`, and leave. The work was told to end, and was reported at its deadline.
  The kernel did not take that it was given up on, so `settled()` waited for it for ever.
- Have such an answer forward to another state, and leave. The work it was forwarded to was told to end only once the
  answer was given up on, 10 s later and 10 s more for each link, and the defect blamed an answer that had nothing in
  it to end. What was asked for an answer that nobody wants ends in the step that lets the answer go.
- Stop a state with less time while one before it on the same exit is updated. What waits its turn there had a deadline
  that did nothing as it came, so the stop took as long as the other did.
- Give up on a hold with a borrower. Its borrowers were reported once more after their grace, and that kept a timer.
- Have whoever hears that a hold was given up on end what is before it. The hold was released as it was being given up
  on, and once more after.
- Have a clock that calls in as a superseded update ends close the system. What the update had was given back twice. A
  stop asked for there had the system's limit, and not its own.
- Have a clock whose cancel ends an update, as the timer of its borrower is taken back to give up on it. Nobody heard
  how the update ended, so its handle was given back by nobody.
- Give up on work and a borrow of its that wait for one read, and have the read fail. The same error was said of both
  where the work failed first.
- Update a hold, stop its state, and have the update fail saying that its cleanup is uncertain. The hold is given back
  then. A second stop asked for before that ends waited for it and listed nothing, where the first listed it.
- Have a clock's `elapsed()` throw as a state is left. The step stopped half taken: the move was refused though it was
  committed, and what the state held was never given back. From a `stop` or a `drain` it was thrown to the caller.
- Give a system `teardown: 500`, or a stop `5`. Each meant the default, and nothing said so. Both are refused now, as
  `withinMs: null` was.
- Have a clock's `after` throw once, as a stop sets its deadline, and stop again. What was to end by the first deadline
  had none, and was taken to have one: every later stop, drain and close waited for it without end. It is let go of
  now, so whatever gives it a deadline next does.
- Have two borrows of work that was given up on fail with the text `timeout`. The second was taken for the first and
  said by nobody. Only an object is the same failure now.
- Have a borrow and then a cleanup of such work fail with one error. It was said twice, and in the other order once.
- Give up on an acquire that then fails unable to say whether it left something held. Its report left out why.
- Fail 20,000 releases of one stop. Each more that it listed copied the list, so the stop took 3.6 s, and takes 1.3 s.
- Have each of 3,000 asks be made by the work of the one before, and have the first asker leave. Core threw a
  `RangeError` out of `step`, and the reference did at 6,000, as each link was ended by a call inside the last.
- Keep an ask behind an event that leaves the state whose work asked, and let both be handled in one step. The ask was
  taken after its asker had ended: its work was launched for nobody, and nothing told it to end.
- Have the `prepare` of an answer, or a change beside its forward, leave the state whose work asked. The same followed.
- Have work with a `done` ask another system, and have its asker leave. What it asked was given up, so its `done` heard
  a failure. Asked of its own system it went on, as the design says that it does.
- Give a system `teardown: []`, or a stop `[]`. Each meant the default, and nothing said so.
- Have the change beside an ask end the work that asked, where the answer has no `done`. Its work was launched and told
  to end by one step, and had no deadline, since it was not there yet as those were given out. It is not launched now.
- Have a state start another that reports as it starts, and have that report change what a read of the first goes by.
  The read was launched and told to end by one step, though a step is to begin nothing that it ends itself, and so was a
  view followed and let go. Both kernels had done that since before this row.
- Cancel work that waits for a hold, and replace that hold, in one step. Nothing asked that the work hears it was
  cancelled, and not that its hold was replaced. It did, and now a test asks.
- Have a `done` forward once its asker has gone. The forward was launched for nobody, and nothing told it to end.

## What is not known

apack has not been run with a slow unload or shutdown, so nothing here says how long either takes. That needs
[four runs in apack](../held-finished.md#evidence-for-migration): a pack reload, a normal shutdown, one in the middle of
a boot and a forced exit, each with Git and file work under way. Each has to record what it took, which borrowers were
there after their grace, what was given up on and in which phase, and what shows that it had really closed. Until then:

- 10,000 and 1,000 ms are provisional. A desktop that kills its server after 5 seconds has to pass a shorter limit, and
  leave itself time to exit. The test in that shape uses a controlled process, and not apack.
- The migration gate is open on this.
- Whether an adapter in apack can say of each session that it is closed or is not confirmed is shown here for processes
  only. The package `@apackdev/git` was not run with a deadline.
