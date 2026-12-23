# Row 22 bounded teardown

[Row 22](held-at-the-edge-execution.md#22-bound-teardown-and-verify-migration-readiness) gives everything a system told
to end a time to end by. [The design](../held-finished.md#bounding-teardown) says why, and
[what is built](../design.md#teardown) says how long, from when, and what is reported.

## Who decides what

| Part | Decides |
|---|---|
| [Deadlines](../../host/teardown.ts) | Which of the times given to one thing holds, and when its time has come. It knows nothing of what it counts |
| [Host](../../host/index.ts) | What is told to end and when, what has ended, and what is given up on. It has the only clock |
| Kernel | What a stop or drain waits for (`covers`), that nothing is acquired in place of what was given up on, and what each request lists |
| Runtime and package | Which limits are none, and that a stop's own limit can only shorten the system's |

The kernel is told of no time. `abandoned` is an input as `settled` is, and a kernel ignores one for what was not told
to end.

## A change to what was merged

A second `stop` of an address used to be over at once while the first still waited for its cleanup. It now waits for
that cleanup too, as [the design](../held-finished.md#bounding-teardown) has it, and says what was given up on in it.
The answers and writes the first one dropped stay in the first one's list. This is in a commit of its own, `61e9a24f`,
and can be taken out by itself.

## Reproduce

```sh
npm run conformance
node --test checks/models/{lifecycle,models}.test.mjs checks/differential/{abandoned,teardown}.test.mjs
node --test checks/package/teardown.test.mjs checks/real/teardown.test.mjs
node --test checks/core/teardown-cost.test.mjs
npm run package:smoke
```

[The cases](../../conformance/abandoned.ts) say what a kernel does as it is told that nobody waits any longer. [A
seeded comparison](../../checks/differential/abandoned.test.mjs) has both kernels told so at any point of a program and
compares every output. [The host's tests](../../checks/differential/teardown.test.mjs) run on both kernels with a clock
that moves only when it is told to.

[The models](../../models/teardown.ts) run a system with limits under every order of a call ending, time running out
and the step between them being published. A stop and a drain of the same state overlap in 1,244 orders each way
round. Holds that one exit gives back in order take 24,570 orders over four scripts, and a hold that is replaced takes
26,361. [The lifecycle model](../../models/lifecycle.ts), which imports neither kernel nor host, can let time run out
for any call that is to end, and [its driver](../../models/changing.ts) compares 3,726 schedules with it.

[The real processes](../../checks/real/teardown.test.mjs) are sessions that one adapter owns, each a child process with
a lock on one resource. The adapter keeps for each session whether it is running, closed or not confirmed, and starts
another only over one that is closed. No test reads a defect or a line of `gaveUp` to decide that. A child that ignores
what it is told is given up on, and nothing takes its place until it has been killed and seen to end. A program that is
killed some seconds after it is told to end, as a desktop does with its server, stops with a shorter limit and has time
to say what it left.

## Cost

Node 24.16.0 counts the blocks of code that run. The counts move by a few from run to run and do not depend on how busy
the machine is. The first three columns are the head before the series and each preceding head.

| One | `1e7af99e` | `5d16c076` | `265aa956` | Here |
|---|---:|---:|---:|---:|
| Edit, no holds | 313 | 315 | 319 | 319 |
| Edit, 100 holds that do not follow it | 281 | 279 | 283 | 283 |
| Ask that work answers | 540 | 542 | 550 | 555 |
| Enter and leave, for each hold of 100 | 554.6 | 587.6 | 719.7 | 735.8 |
| Enter and leave a state with work | 1,089 | 1,098 | 1,122 | 1,147 |
| Stop with one hold | 417 | 439 | 449 | 544 |
| Drain with one hold | 425 | 450 | 460 | 540 |
| Close, for each hold of 100 | 16.2 | 23.2 | 26.2 | 38.3 |

Of what a stop gained, 66 blocks came with the change to what was merged and the rest with its time.

A stop does not look at what it does not wait for:

| Blocks for one stop | Varied | 1 | 100 | 1,000 |
|---|---|---:|---:|---:|
| Of a state with a hold | Other states that hold something | 725 | 704 | 766 |
| Of a state with a hold | Other states that hold nothing | 553 | 572 | 608 |
| Of a state with a hold | Others told to end together, still ending | 605 | 702 | 819 |

What growth there is comes from the depth of the kernel's maps. Giving back each of 100 holds takes 281 blocks, and each
of 1,000 takes 292. What one exit gives back has one timer, and what gives nothing back sets none.

Microseconds, as the median and the 10th and 90th percentiles of 30 batches. Each number is the median of five runs,
each head in a process of its own and the heads in turn. Other programs kept the machine busy, so these are weaker than
the counts:

| Kernel | One | `1e7af99e` | `5d16c076` | `265aa956` | Here |
|---|---|---:|---:|---:|---:|
| Core | Edit, no holds | 15.2 (13.7–20.7) | 16.4 (15.1–19.6) | 17.7 (15.9–22.2) | 17.6 (16.3–21.4) |
| Core | Edit beside a hold | 15.1 (13.7–17.8) | 15.4 (14.3–17.9) | 17.3 (15.4–21.0) | 16.5 (15.4–18.7) |
| Core | Stop, 1 other state | 18.8 (16.8–22.7) | 32.6 (31.0–35.7) | 34.9 (32.0–38.4) | 37.5 (34.9–42.1) |
| Core | Stop, 100 others | 17.9 (15.7–22.8) | 32.1 (30.1–36.3) | 34.6 (31.8–38.2) | 36.7 (34.0–43.1) |
| Core | Stop, 1,000 others | 17.2 (15.1–19.3) | 35.3 (32.0–42.1) | 36.1 (32.9–44.6) | 37.3 (34.6–42.4) |
| Reference | Edit, no holds | 37.3 (28.7–48.5) | 36.7 (30.9–43.1) | 39.0 (32.0–52.3) | 39.4 (31.4–58.4) |
| Reference | Edit beside a hold | 28.9 (25.6–33.2) | 32.7 (27.5–41.2) | 35.0 (30.0–48.4) | 34.9 (28.8–44.5) |
| Reference | Stop, 1 other state | 30.0 (24.6–36.6) | 55.5 (48.7–66.9) | 57.1 (48.7–72.1) | 66.2 (56.0–96.9) |
| Reference | Stop, 100 others | 77.9 (74.3–82.1) | 118.7 (103.5–133.5) | 123.6 (113.9–137.3) | 122.9 (113.6–159.4) |

`tools/holds-bench.mjs` was run six times against `265aa956`, three with each head first. Over its 22 rows the median
here is between 0.93 and 1.04 of what it was. The edit of one field with no holds is 3.9 µs on both with core, and 5.9
and 5.7 with the reference. With one order alone that row differed by a quarter, so one run of it says nothing.

Heap for each of 2,000 states that run, each with a hold and work, and what is left of each once all have stopped,
with forced GC, as the median of five:

| | `1e7af99e` | `5d16c076` | `265aa956` | Here |
|---|---:|---:|---:|---:|
| Bytes while it runs | 7,424 | 8,565 | 9,376 | 10,121 |
| Bytes once it has stopped | 68 | 54 | 47 | 53 |

What is left moves by more than that between runs of one head. With a call that never ends, and with a scheduler that
never runs what it was given, nothing of the host, its data, its clock or its handles is reachable once it was given up
on.

Instantiations by `tsc --noEmit --extendedDiagnostics` over `type-tests/*.ts`, with the settings of
`tsconfig.base.json`. The last column has the type tests this row adds.

| TypeScript | `1e7af99e` | `5d16c076` | `265aa956` | Here, the same files | Here |
|---|---:|---:|---:|---:|---:|
| 5.7.3 | 3,129,794 | 3,153,536 | 3,286,759 | 3,288,317 | 3,288,384 |
| 6.0.3 | 2,145,916 | 2,162,951 | 2,238,177 | 2,239,568 | 2,239,596 |
| 7.0.2 | 2,355,487 | 2,380,413 | 2,468,437 | 2,470,221 | 2,470,272 |

Each head has its own files. With the files of `1e7af99e` this one takes 3,219,157, 2,190,370 and 2,412,872.

## What would break these guarantees

Each was changed in a copy of the tree, and failed the check beside it.

| Claim | Change | What fails |
|---|---|---|
| `held.teardown-budget` | Let `withinMs` give more than the system's limit | `a later limit tightens…` |
| `held.teardown-budget` | Count the time of a borrow anew as its work lands | `a borrow has what is left of the time of its work…` |
| `held.teardown-budget` | Have a stop shorten the time of work it does not wait for | `work is given less time by a stop of its own state and by no other` |
| `held.teardown-budget` | Have a close give one stop's time to everything | `a close takes the time of a stop of one state for that state alone` |
| `held.teardown-budget` | Begin work that a scheduler held until the system closed | `nothing begins once a system has begun to close…` |
| `held.teardown-budget` | Look no more at a release that is asked for past its time | `a release that a step held by the store asks for too late…` |
| `held.teardown-budget` | Leave a timer for what has ended | `a borrower that returns before it is reported is not, and leaves no timer` |
| `held.abandonment-visible` | Release a handle that an update may still use | `a handle that an unreadable late end may still use is given back by nobody` |
| `held.abandonment-visible` | Keep the reason of an abort with its stack unread | `work that never ends keeps nothing of the system that gave up on it…` |

Of 88 such changes to the host, 87 fail a test. The other takes away a guard older than this row, by which a release
cannot be skipped, and nothing asks for one to be. Changes that no test could tell from what was there were
removed from the host and the kernels.

## Minimal failures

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
- Return an outcome that cannot be read, from an update that was given up on. Nobody can say that it has ended, so its
  handle is released by nobody, and one more defect says so.

## What is not known

apack has not been run with a slow unload or shutdown, so nothing here says how long either takes. That needs
[four runs in apack](../held-finished.md#evidence-for-migration): a pack reload, a normal shutdown, one in the middle of
a boot and a forced exit, each with Git and file work under way. Each has to record what it took, which borrowers were
there after their grace, what was given up on and in which phase, and what shows that it had really closed. Until then:

- 10,000 and 1,000 ms are provisional. A desktop that kills its server after 5 seconds has to pass a shorter limit, and
  leave itself time to exit. The test in that shape uses a controlled process, and not apack.
- The migration gate is open on this.
- Whether an adapter in apack can say of each session that it is closed or is not confirmed is shown here for processes
  only. The package `@apackdev/git` was not run.
