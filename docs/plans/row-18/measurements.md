# What ownership costs

Start with the [decisions and counterexamples](decisions.md). The results immediately below cover
the two display changes in [PR 291](https://github.com/apackdev/apack-state/pull/291). Later sections
preserve the earlier implementation trials, including the alternatives to the selected cache.

## Display costs and remaining tradeoffs

**Keep both display changes.** At `a47a11b9` direct sends with a mounted reader used 6.2% more CPU
than the baseline, above both controls in all six orders. At `785d1dc9` that result no longer repeated.
The [host](../../../checks/differential/host.test.mjs) saves a map on a single address. The
[Vue binding](../../../checks/package/vue-reader-cost.test.mjs) saves two enumerations when only
a field has been read. Both tests failed on both kernels before the changes.

### One counter beside 10,000 stored rows

These are local core results at `785d1dc9` on Node 24.16.0 and Vue 3.5.13. Direct and bound sends have
one mounted binding and no application watcher. Host has the binding imported but no reader.
Two fresh exports of `634de9ed` served as controls. Each row uses all six checkout orders.
Each percentage is the median paired change from the midpoint of that order's two controls.
The gap is their median absolute difference divided by their midpoint within each order.

| Path | Elapsed | Control gap | Total CPU | Control gap | CPU above both |
|---|---:|---:|---:|---:|---:|
| Kernel | −6.7% | 4.1% | +2.8% | 4.0% | 5/6 |
| Host | −4.0% | 1.4% | +2.9% | 1.3% | 5/6 |
| Direct | −7.9% | 2.1% | −2.0% | 1.7% | 1/6 |
| Bound | −20.1% | 1.5% | −14.4% | 0.8% | 0/6 |

**The host result deserved a separate check.** Neither display change should benefit an unread state.
In eight balanced orders running only the host, CPU was −0.1% versus the baseline and −1.3% versus
`a47a11b9`. The controls differed by 2.7%. The new head saved 0.450 µs on the main thread but used
0.441 µs more on other threads per update versus the baseline. The earlier head used 0.444 µs more
on other threads. Process CPU less main-thread CPU includes work other than garbage collection.

Adding a synchronous watcher on the counter gave −7.9% elapsed and −2.2% CPU for direct sends versus
the baseline. Watching the key list too gave −4.1% elapsed and +1.5% CPU. Once observed, keys still
need comparing. These checks used two opposite orders and give less precise estimates.

### Short-lived records and retained memory

An instrumented copy of `785d1dc9` tracked 10,000 updates on each kernel, with and without a mounted
field watcher. After five turns with forced collection, all observed events, patches, their tokens,
cells and snapshots, and staged publications were gone. Each mounted run kept one current display and
one cache entry. The host alone created neither. This measures turnover in a running system.

An earlier diagnostic omitted registration of new single-object sources. In one trace the host's
parallel work collecting young objects fell from 0.458 to 0.011 µs per send. That variant violates
[identity across sends](decisions.md#which-snapshot-to-reuse). It helps explain a cost but cannot
serve as a viable baseline. Keep tracing and forced collection separate from timing runs.

Live sources and pinned checkpoints are different. At `a47a11b9` a live, emptied list retained about
0.64 MB until resubmission. Holding one checkpoint through 100,000 further captures retained about
36.8 MB on either kernel. See [retention](#what-stays-live) and [versions](#versions-and-delayed-publication).

### Earlier costs that the display changes do not target

These measurements compare `a47a11b9` with `634de9ed`. They were not rerun at `785d1dc9`.
Times are elapsed per send. Fresh 20,000-row events use a dedicated six-order repeat. Other rows
use the midpoint of two process medians in opposite orders.

| Workload | Core baseline → PR | Reference baseline → PR |
|---|---:|---:|
| Direct resend of 10,000 editable rows | 7.99 µs → 10.31 ms | 14.67 µs → 10.66 ms |
| Bound resend of 10,000 editable rows | 6.53 → 11.85 ms | 5.94 → 11.78 ms |
| Direct resend of 10,000 stored rows | 7.69 → 11.63 µs | 14.01 → 16.20 µs |
| Bound resend of 10,000 stored rows | 7.23 ms → 14.19 µs | 6.20 ms → 12.76 µs |
| Direct send of 20,000 fresh rows | 18.91 → 23.16 ms | 18.55 → 22.90 ms |
| Bound send of 20,000 fresh rows | 34.30 → 19.61 ms | 35.29 → 22.02 ms |
| Composed draft, edit through a frozen alias | 21.86 → 31.15 µs | 25.11 → 34.61 µs |
| Composed draft, 1,000 fresh rows | 1.39 → 3.41 ms | 1.40 → 3.71 ms |
| Ordinary draft, 1,000 fresh rows | 1.36 → 0.99 ms | 1.37 → 1.17 ms |

The baseline froze the source on first use. An editable source requires a fresh inspection. A bound
send now resolves mirrors in the same walk. A directly composed draft also has to expose an editable
intermediate result. None of those requirements establishes the minimum time an implementation needs.

A separate four-change experiment combined both display changes with editable-copy and draft shortcuts.
It reduced fresh composition by 11% on core and 19% on reference relative to its own `a47a11b9` runs,
still 1.86× and 2.14× the baseline respectively. The replay variant failed an inherited-property probe.
These figures cannot establish the gain from any single shortcut. See the
[rejected and deferred approaches](decisions.md#deferred-optimizations).

### Repeating the display comparison

Use [separate processes](#comparing-checkouts) and [matching dependencies](#reproducing-the-comparison).
The checked-in `steady` mode times kernel and host. The longer four-path comparison used a temporary
copy of [the driver](../../../tools/ownership-bench.mjs) at `785d1dc9` with these changes.

1. Keep only `core` in the outer kernel loop. For `steady`, select `['kernel', 'host', 'direct', 'bound']`
   in that order. For the host-only repeat select `['host']` and record `process.threadCpuUsage()` too.
2. Check `env.data().n === count * 12` after each path. The five warmup batches and seven measured
   batches of 25,000 increments must all land. Use the median measured batch per process.
3. Run the three exports sequentially in all six permutations. For the host repeat add `a47a11b9` as
   the third export before the new head. Number the four exports from 0. Use the orders 0132 and 0213
   and add offsets 0, 2, 3 and 1 in turn to each digit, modulo four.
4. For active readers, select only `['direct']`. Watch `bound.state.value.data.n` with `flush: 'sync'`
   and check the last value.
   Repeat with a second sync watcher of `Reflect.ownKeys(bound.state.value.data)`. Run baseline,
   previous and new head, then reverse. The shorter `field-mounted` mode below uses different batches.

## Comparing checkouts

Run the benchmark drivers from this checkout, with the same installed dependencies available
to each build. Both drivers run the roots in command-line order, starting a fresh Node process
for each. Compatible copies share identity and change registries through `globalThis`. Loading
two revisions together can cause both to execute the first revision's draft code.

Repeat timings with the roots reversed. Each invocation writes one JSON header followed by
the samples for each root. Compare process medians in both orders. Use two copies of the
same revision to estimate variation. Earlier paired measurements below used multiple builds
in one process. Remeasure comparisons between revisions sharing those registries before
attributing a difference to a change in the shared code.

## Isolating the Vue reader

Run the following modes in separate processes. Set `base` as in
[the baseline setup](#reproducing-the-comparison). Include a second copy of the baseline when
judging a small time difference.

```sh
for mode in field-bare field-imported field-mounted effects-imported effects-mounted; do
  node --expose-gc tools/ownership-bench.mjs "$mode" "$base" .
  node --expose-gc tools/ownership-bench.mjs "$mode" . "$base"
done
```

`field-bare` runs the kernel and host without importing the binding. `field-imported` loads it
without mounting a reader. `field-mounted` compares a direct send with a bound send to a state
with one reader. Each changes a counter beside 10,000 stored rows. Compare the seven samples of
5,000 updates after 25,000 warmups on each path. Each sample reports elapsed and process CPU
microseconds per update.

The two untimed modes count distinct Vue effects and scopes first run during 100 updates after
ten warmups. On `84783b19`, each kernel recorded 300 of each in the kernel harness, 200 through
the host, 200 for direct sends and 300 for bound sends. Reusing a single empty reader brings all
four counts to zero. Reactive input, cleanup and nested reads can still require new effects.
The test checks the counts independently of machine speed. A separate check confirms that an
ordinary binding can deliver the displayed run without allocating a forwarding key.

Two further checks count work on the display path, independently of timing. The
[host test](../../../checks/differential/host.test.mjs) reads three addresses with the same data
object. The first needs no address map. The second allocates one and the third reuses it.
Each address still returns its own stable value.

The [Vue reader test](../../../checks/package/vue-reader-cost.test.mjs) watches one field and
counts enumerations of the old and new data during a direct send. A native binding skips both
until a reader first asks for the keys. A watcher that starts later sees their current order,
then tracks reordering, removal and addition. Changing a field value alone leaves that watcher
quiet. Projected readers and stand-ins keep comparing keys from the first publication.

## Direct handler composition

Set `base` to the path to a master checkout, as in [the baseline setup](#reproducing-the-comparison).

```sh
node tools/composition-bench.mjs "$base" .
node tools/composition-bench.mjs . "$base"
node tools/composition-bench.mjs --steady "$base" .
node tools/composition-bench.mjs --steady . "$base"
```

Each process alternates ordinary and composed event handlers on both kernels. It reports elapsed
and process CPU time per awaited send in microseconds. The default run discards two warmup
rounds and records seven samples. Each sample runs 5,000 sends, or ten for the fresh list.
The cases cover a plain patch, a draft counter with zero or 10,000 stored rows, an edit through
an alias in a frozen container and 1,000 newly allocated rows. The harness verifies the resulting
values, alias identity and unchanged branches outside the timed section.

`--steady` measures only the draft counter beside 10,000 stored rows. Each path gets 125,000
warmup sends followed by seven batches of 25,000. Use `--smoke` for a quick correctness check
of all five workloads.

The ordinary path can discard unused fields before capture. A direct call must return an editable
result, so it inspects newly assigned containers to resolve draft aliases. Final capture must then
validate the caller's copy. Compare both paths when evaluating the cost of that second traversal.

## One-field update after review

The [first CI comparison](https://github.com/apackdev/apack-state/actions/runs/50173712632) measured
`df0ccd80` against `634de9ed`. The core kernel used 10.8% more CPU to increment one counter beside
10,000 stored rows. All four paired increases exceeded the 1.4% maximum difference between two
copies of the baseline. Main-thread CPU stayed roughly level. Background CPU rose from 0.02 to
0.71 µs per update. Profiling pointed to source identity lookup and garbage collection.

In `f5d72ac7`, a single newly inspected object gets its source key in a separate weak map from the
objects in a larger capture. This keeps frequent insertions for short-lived events and changes out
of the table holding the rows. Definitions use the latter table. The first encounter chooses the
table. Every subsequent lookup can find the same token in either table, so a value can move between
standalone, nested and default positions. Both tables use weak keys and share the same version rules.
The tradeoff is a second lookup on misses and for sources first seen in a graph or definition.

In two local `steady` runs with opposite starting orders, core kernel CPU fell by 8.6% and 5.1%
against `634de9ed`. CPU through the host fell by 11.3% and 9.4%. Each run used seven alternating
pairs of 25,000 updates after 125,000 warmups per build and path. Each figure is the median of
the seven paired changes. See the [CI repeat](https://github.com/apackdev/apack-state/actions/runs/50177049342)
for the same test on a hosted runner, including the previous build and two baseline controls.
The paired CI result was within baseline variation (−1.6% CPU), but the separate-process
diagnostic still took 5.73 µs of CPU per step against 5.24 µs on the baseline.

In `440feb0e`, core stores incoming event fields in a fixed record as it inspects each descriptor.
It still checks every string key for enumerable getters, including keys after the last event field.
Other inputs use a dictionary as well. A step without calls, loads or timers to refresh reuses
an empty read-only map. The two local paired runs now used 12.9% and 12.0% less core CPU than
the baseline. Across four fresh processes per build the median fell from 3.79 to 3.29 µs.
The [combined CI run](https://github.com/apackdev/apack-state/actions/runs/50179977425)
also compares two identical baseline copies in separate processes.

Compare each implementation against `634de9ed` in a fresh process. Compatible copies share the
identity registry installed by the first copy. Loading `df0ccd80` first preserves identity but
selects its original single table for both builds.

## Original local comparison

The core one-field update took 4.16 µs through the host, against 4.47 µs before. In the running Vue
system, a fresh 20,000-row bound event fell from 31.9 to 17.9 ms on core and 32.7 to 17.8 ms on reference.
The bound path now resolves mirrors in the same traversal. With one row supplied by a second
binding, the core time fell from 39.6 to 18.0 ms.

**One-field CPU** increased by 0.9% in core and 1.9% through its host, using the median paired change
in the longer test. The individual results included both decreases and increases. The repeatable CPU
regression seen before tuning no longer shows up. Compared with `04d7fbf5`, the new identity index has
a measurable cost. It keeps two detached definitions consistent even when the source is collected.
The [definition trial](#where-the-identity-must-live) shows how much extra memory it can take.

**Repeated outside objects cost more.** The core direct send of the same 10,000-row list rose from
23 µs to 7.69 ms. Through the binding it rose from 5.80 to 9.61 ms. The caller is free to edit that
list now. Identity reuse requires inspecting it again, even after a one-row edit. Sending the stored list
back took 7 µs direct and 21 µs bound. For a large unchanged value that is already in state, passing
the read value or sending an identifier avoids the new cost.

Use weak source keys with strong last snapshots for ordinary sources. Updating one source 300,000
times on core took about 167 ms with a strong last snapshot and 205 ms with a weak one. The weak version
can reclaim an old copy earlier if the caller clears a large list and keeps the empty list without
sending it again. The [retention trial](#what-stays-live) shows this cost. An explicit replay checkpoint
also retains undo history proportional to the intervening changes. The live host needs no such checkpoint.

## Reproducing the comparison

The baseline is `634de9ed`, after decision 10 and before changing code. The previous implementation
is `04d7fbf5`. The branch measurements use the changes in `c97aef80`. The cache selection and
version trials use `96e034b9`, which preserves default identity after collection.
I used Node 24.16.0, Vue 3.5.13 and TypeScript 7.0.2 on an Apple M1 Pro.
These are local measurements. Absolute times will vary.

After installing dependencies once, give each checkout the same `node_modules`. Run from the branch.

```sh
base=$(mktemp -d)
git archive 634de9ed | tar -x -C "$base"
ln -s "$PWD/node_modules" "$base/node_modules"
node --expose-gc tools/ownership-bench.mjs time "$base" .
node --expose-gc tools/ownership-bench.mjs field . "$base"
node --expose-gc tools/ownership-bench.mjs steady "$base" .
node --expose-gc tools/ownership-bench.mjs defaults "$base" .
node --expose-gc tools/ownership-bench.mjs counts "$base" .
node --expose-gc tools/ownership-bench.mjs space "$base" .
node --expose-gc tools/ownership-bench.mjs live "$base" .
node --expose-gc tools/ownership-bench.mjs history .
```

The [driver](../../../tools/ownership-bench.mjs) prints one JSON object per line. The original
three-way timings also included `04d7fbf5`. For `time`, the driver warms each build for two batches
then measures seven rounds. Each operation awaits one completion.
Each timed batch starts in its own turn. Reading a weak reference can keep an object alive until
the end of that turn.

- **Kernel** drives the conformance bench without the host. **Host** uses a manual clock and the default
  memory store, with no Vue reader. **Direct** and **bound** run the same system with one Vue reader,
  using `system.send` and `Bound.send` respectively.
- **Field** increments a counter beside 10,000 stored rows. **Small** takes an event with just a type.
  **Keep** returns the stored list from a handler. **Item** sends one stored object back.
  **Constant** returns the same shared value each time.
- **Repeat** sends the same 10,000 outside rows in a new event. **Edit** changes one row before each send.
  The baseline cannot do this because it freezes the source. **Owned** resends the stored list.
  **Append** adds one item after spreading the stored list.
- **Fresh** makes 10,000 rows. **Large** makes 20,000 for
  [issue 290](https://github.com/apackdev/apack-state/issues/290).
  **Mirror** replaces the first row with a second binding's data container on the bound path, or its stored
  counterpart on the direct path. Fresh inputs include construction in the timed interval.
- **Load** returns 10,000 rows from work. **Batch** reports 100 objects before work ends in one frame.

## Does a one-field step slow down?

The first attempt to keep default identity after collection, `96e034b9`, reduced elapsed time but
increased core kernel CPU in the longer test by 5.4% (1.7 to 9.6%). I measured −1.3% to +1.5% in
the same CPU comparison using two baseline copies. To reduce allocations the branch reserves one slot
per key in each sample, compacts missing fields at the end of the read and builds the list of field
checks for each input kind once. All the original descriptor and envelope checks still run.

I ran `field` in four fresh processes, reversing the initial build order each time. I repeated the same
procedure with two independent baseline copies to estimate variation. Each path gets 25,000 warmup
operations and seven alternating batches of 5,000. Times are the median and range of the four process
medians in µs. CPU gives medians for baseline, previous and branch. Changes are computed within each
pair before summarising. Negative means faster. The shorter `time` runs include more JIT compilation.

| Kernel | Path | Baseline wall | Previous wall | Branch wall | CPU | Change from baseline | Two baselines |
|---|---|---:|---:|---:|---:|---:|---:|
| core | kernel | 3.71 (3.65–3.86) | 3.42 (3.33–3.56) | 3.52 (3.27–3.69) | 3.73 / 3.50 / 3.77 | -6.3% (-11.5 to -0.8) | -3.7% (-5.3 to +2.1) |
| core | host | 4.64 (4.54–4.76) | 4.03 (3.92–4.24) | 4.23 (4.11–4.48) | 4.92 / 4.30 / 4.81 | -9.2% (-9.5 to -5.1) | +0.8% (-4.3 to +2.5) |
| core | direct | 6.07 (5.79–6.24) | 5.19 (5.02–5.32) | 5.20 (5.16–5.33) | 6.34 / 5.58 / 5.93 | -13.6% (-17.1 to -10.0) | +0.3% (-8.5 to +26.2) |
| core | bound | 7.23 (6.90–7.75) | 5.78 (5.75–6.13) | 6.04 (5.82–6.78) | 7.82 / 6.31 / 6.72 | -15.9% (-16.8 to -12.4) | -3.5% (-7.1 to +7.2) |
| reference | kernel | 7.06 (6.93–7.57) | 5.07 (4.80–5.11) | 5.17 (4.85–5.28) | 7.08 / 5.21 / 5.40 | -26.3% (-36.0 to -24.7) | +4.4% (-3.2 to +5.3) |
| reference | host | 9.26 (9.10–9.46) | 7.10 (6.77–7.20) | 7.31 (6.83–7.52) | 9.38 / 7.46 / 7.73 | -21.0% (-26.1 to -19.3) | +0.3% (-0.8 to +4.4) |
| reference | direct | 11.21 (10.94–12.08) | 8.23 (8.08–8.31) | 8.03 (7.96–9.39) | 12.03 / 9.03 / 9.21 | -27.3% (-29.4 to -22.2) | -0.2% (-1.4 to +1.8) |
| reference | bound | 12.62 (12.54–12.71) | 8.95 (8.92–9.41) | 9.46 (9.26–9.62) | 13.41 / 9.75 / 10.71 | -25.3% (-26.2 to -23.8) | -0.7% (-1.4 to 0.0) |

With longer batches (`steady`), I warmed each build for 125,000 operations then measured seven batches
of 25,000 per path. I used four fresh processes again. The last column reports the median of
the four CPU changes within pairs. This can have a different sign from the change between the
two medians. Helper threads contribute to process CPU.

| Kernel | Path | Baseline wall | Previous wall | Branch wall | CPU | Wall change | CPU change |
|---|---|---:|---:|---:|---:|---:|---:|
| core | kernel | 3.79 (3.70–3.90) | 3.44 (3.34–3.56) | 3.51 (3.46–3.54) | 3.78 / 3.52 / 3.82 | -7.3% (-11.4 to -4.5) | +0.9% (-4.9 to +5.2) |
| core | host | 4.47 (4.33–4.63) | 4.05 (3.90–4.08) | 4.16 (4.05–4.49) | 4.55 / 4.25 / 4.49 | -5.1% (-12.4 to -0.3) | +1.9% (-5.1 to +3.7) |
| reference | kernel | 6.95 (6.82–7.23) | 4.92 (4.90–5.00) | 5.02 (4.86–5.07) | 6.94 / 5.04 / 5.27 | -28.2% (-30.7 to -27.1) | -23.8% (-27.1 to -23.0) |
| reference | host | 8.89 (8.81–9.12) | 6.69 (6.57–7.04) | 6.51 (6.47–6.87) | 9.13 / 7.10 / 7.09 | -26.4% (-27.2 to -24.7) | -22.9% (-24.9 to -12.4) |

## Same work before and after

Wall times are median microseconds per operation, with the full range across seven batches of N.
CPU gives median process microseconds, including helper threads. The CPU and allocation columns list
baseline, previous and branch in that order.
Each heap observation comes from a separate run of the same N operations with the V8 allocation sampler
at 16 KiB. Allocation estimates include collected objects. Peak is the highest observed heap increase
in MB at a completion in that batch. Live is the change in kB after one more operation and forced
collection, before the turn ends. Neither can see a transient peak between observations.
GC and table resizing can leave negative deltas. A dash means the baseline froze the editable source.

### Core

| Path | Work | N | Baseline wall | Previous wall | Branch wall | CPU | Allocated kB | Baseline peak / live | Branch peak / live |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| kernel | field | 2000 | 5.05 (3.17–5.23) | 3.98 (2.86–4.77) | 4.40 (2.98–5.15) | 7.75 / 7.26 / 5.93 | 19.75 / 14.72 / 14.57 | 8.7 / 0 | 16.9 / 0 |
| kernel | small | 2000 | 2.63 (2.13–4.03) | 1.92 (1.85–2.62) | 1.98 (1.69–3.39) | 2.83 / 2.56 / 2.45 | 13.62 / 10.99 / 10.87 | 8.7 / -51 | 16.9 / 0 |
| kernel | large | 2 | 17,961 (16,748–23,481) | 16,308 (14,529–18,764) | 17,520 (14,980–236,458) | 18,633 / 18,138 / 20,176 | 33,720 / 25,935 / 25,703 | 14.9 / 804 | 26.6 / -15 |
| host | field | 2000 | 5.20 (4.21–6.36) | 4.96 (3.44–5.66) | 4.36 (3.67–4.83) | 12.17 / 10.32 / 9.49 | 23.86 / 18.20 / 17.20 | 17.0 / 0 | 34.7 / -46 |
| host | small | 2000 | 2.56 (2.44–3.23) | 1.86 (1.81–2.86) | 2.04 (1.83–2.78) | 2.57 / 2.45 / 2.83 | 16.65 / 12.29 / 12.85 | 17.1 / -56 | 25.9 / 0 |
| host | large | 2 | 17,242 (16,259–21,852) | 15,925 (14,498–16,985) | 16,119 (15,499–123,935) | 17,612 / 16,799 / 18,702 | 33,347 / 25,919 / 26,161 | 14.6 / 805 | 52.6 / -15 |
| host | load | 3 | 8,211 (8,097–138,404) | 7,444 (6,645–9,508) | 7,244 (7,162–8,969) | 8,192 / 7,598 / 7,446 | 16,751 / 12,654 / 12,592 | 33.8 / 1 | 39.0 / -9 |
| host | batch | 30 | 119 (108–134) | 116 (104–131) | 113 (103–126) | 140 / 205 / 169 | 252 / 253 / 229 | 6.7 / -1 | 7.1 / -1 |
| direct | field | 2000 | 6.22 (5.15–7.63) | 6.43 (4.85–7.71) | 6.09 (4.58–8.56) | 10.89 / 13.48 / 12.60 | 25.14 / 19.78 / 19.46 | 33.8 / 0 | 38.6 / -8 |
| direct | small | 2000 | 2.89 (2.56–3.37) | 2.13 (2.05–3.68) | 2.29 (2.19–2.95) | 3.71 / 3.10 / 3.16 | 16.20 / 12.51 / 11.83 | 32.2 / -1 | 24.6 / -190 |
| direct | keep | 1000 | 5.60 (5.12–160) | 6.09 (4.92–6.97) | 5.83 (4.99–15.51) | 5.69 / 6.33 / 5.91 | 23.98 / 19.26 / 17.87 | 23.4 / 0 | 18.2 / 0 |
| direct | item | 1000 | 5.88 (5.11–9.47) | 5.68 (5.15–9.22) | 5.75 (5.36–7.34) | 7.08 / 6.72 / 7.13 | 23.40 / 18.82 / 17.46 | 23.8 / 0 | 18.2 / 0 |
| direct | constant | 1000 | 5.35 (4.92–7.36) | 5.39 (4.98–7.03) | 5.89 (5.35–7.29) | 5.88 / 6.04 / 5.96 | 24.21 / 20.73 / 18.84 | 23.0 / 0 | 19.4 / 0 |
| direct | repeat | 3 | 23.04 (8.71–26.97) | 6,440 (6,248–6,728) | 7,691 (7,437–8,170) | 23.33 / 6,475 / 7,753 | 32.91 / 15,482 / 14,343 | 0.1 / -1 | 43.8 / -14 |
| direct | edit | 3 | – | 5,990 (5,751–6,336) | 7,384 (6,863–8,186) | – / 5,990 / 7,374 | – / 16,014 / 13,971 | – | 43.8 / 5 |
| direct | owned | 5 | 7.42 (6.92–10.20) | 7.22 (6.42–13.28) | 7.37 (6.47–12.58) | 7.60 / 7.40 / 8.40 | 26.31 / 16.61 / 29.64 | 0.1 / -1 | 0.1 / 0 |
| direct | append | 3 | 2,397 (2,077–2,649) | 1,386 (1,335–1,455) | 1,321 (1,282–1,339) | 2,397 / 1,388 / 1,318 | 3,728 / 2,162 / 2,102 | 10.9 / 0 | 6.3 / 6 |
| direct | fresh | 3 | 8,662 (8,157–10,885) | 7,049 (6,500–8,672) | 6,882 (6,734–80,487) | 9,639 / 7,027 / 6,880 | 16,738 / 12,633 / 12,901 | 33.7 / 0 | 39.1 / 5 |
| direct | large | 2 | 17,433 (16,382–222,488) | 15,255 (14,399–17,401) | 15,799 (15,070–19,110) | 20,290 / 15,225 / 17,748 | 34,353 / 26,748 / 26,194 | 34.2 / 805 | 52.6 / -8 |
| direct | mirror | 2 | 17,413 (16,625–25,748) | 15,002 (14,279–17,848) | 16,436 (14,757–228,543) | 17,463 / 14,931 / 18,633 | 34,573 / 25,664 / 26,261 | 14.4 / 171 | 52.7 / -8 |
| bound | field | 2000 | 7.89 (6.46–8.10) | 8.57 (5.31–104) | 7.00 (5.89–9.66) | 10.44 / 14.34 / 11.02 | 25.99 / 20.41 / 20.62 | 33.8 / 0 | 40.3 / -1 |
| bound | small | 2000 | 4.11 (3.62–6.65) | 2.76 (2.44–4.65) | 2.76 (2.47–4.65) | 5.46 / 3.63 / 3.96 | 18.21 / 13.13 / 13.45 | 34.0 / 0 | 26.4 / 0 |
| bound | keep | 1000 | 6.61 (6.15–10.20) | 5.63 (5.31–8.15) | 5.74 (5.21–9.26) | 6.59 / 5.62 / 5.71 | 25.93 / 19.78 / 19.70 | 25.9 / -42 | 19.6 / -1 |
| bound | item | 1000 | 9.39 (7.23–13.20) | 6.20 (5.45–8.64) | 6.31 (5.99–7.82) | 11.30 / 6.89 / 6.27 | 27.25 / 19.22 / 20.50 | 27.5 / 0 | 20.0 / -21 |
| bound | constant | 1000 | 8.01 (6.44–12.10) | 6.26 (5.85–8.17) | 5.80 (5.61–7.70) | 9.92 / 6.74 / 5.80 | 25.14 / 20.21 / 19.95 | 25.7 / 0 | 20.9 / 0 |
| bound | repeat | 3 | 5,804 (5,669–6,235) | 7,123 (6,936–7,413) | 9,606 (9,239–9,840) | 5,767 / 7,224 / 9,566 | 14,834 / 15,641 / 14,483 | 30.9 / -16 | 43.8 / -11 |
| bound | edit | 3 | – | 6,605 (6,467–6,968) | 9,267 (8,797–9,406) | – / 6,769 / 9,274 | – / 16,027 / 13,942 | – | 43.8 / 23 |
| bound | owned | 5 | 5,687 (5,666–5,743) | 18.26 (9.90–24.72) | 20.94 (8.09–31.08) | 5,670 / 18.60 / 21.20 | 14,705 / 13.12 / 9.98 | 73.0 / 0 | 0.1 / 0 |
| bound | append | 3 | 2,580 (2,050–2,969) | 1,429 (1,375–1,490) | 1,370 (1,301–1,405) | 2,577 / 1,426 / 1,372 | 3,664 / 2,108 / 1,852 | 10.9 / 0 | 6.3 / 4 |
| bound | fresh | 3 | 15,096 (14,608–83,734) | 7,786 (7,238–9,019) | 7,527 (7,262–9,476) | 15,994 / 7,771 / 7,502 | 32,307 / 13,127 / 12,949 | 64.2 / -1 | 39.1 / -9 |
| bound | large | 2 | 31,942 (30,847–259,592) | 15,993 (15,175–20,106) | 17,858 (15,640–18,546) | 35,584 / 17,090 / 19,169 | 60,966 / 26,386 / 26,504 | 62.4 / 806 | 52.5 / -6 |
| bound | mirror | 2 | 39,555 (38,513–228,354) | 17,622 (16,361–20,641) | 17,982 (15,345–19,795) | 44,150 / 25,193 / 22,043 | 64,477 / 26,574 / 26,022 | 25.1 / 7 | 52.6 / -6 |

### Reference

| Path | Work | N | Baseline wall | Previous wall | Branch wall | CPU | Allocated kB | Baseline peak / live | Branch peak / live |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| kernel | field | 2000 | 7.38 (6.04–8.30) | 5.63 (4.70–7.04) | 5.39 (4.59–9.01) | 10.11 / 7.56 / 8.48 | 28.98 / 20.39 / 19.81 | 57.6 / -1 | 39.4 / 0 |
| kernel | small | 2000 | 5.20 (4.42–6.22) | 2.57 (2.17–3.85) | 2.54 (2.42–3.34) | 5.70 / 2.57 / 2.64 | 23.10 / 12.41 / 12.96 | 44.6 / 0 | 26.0 / -40 |
| kernel | large | 2 | 18,242 (16,832–23,833) | 18,126 (17,469–22,139) | 17,381 (16,816–152,032) | 20,988 / 20,244 / 17,327 | 33,008 / 27,122 / 27,011 | 67.9 / 803 | 55.2 / 1,276 |
| host | field | 2000 | 10.35 (8.78–11.64) | 8.93 (6.22–10.35) | 7.81 (6.83–8.91) | 14.03 / 13.16 / 12.86 | 36.60 / 23.73 / 24.78 | 69.1 / -18 | 49.4 / -9 |
| host | small | 2000 | 5.72 (5.55–6.44) | 3.34 (3.21–4.89) | 3.44 (3.15–4.41) | 5.93 / 3.58 / 3.61 | 27.27 / 16.96 / 16.39 | 53.7 / 0 | 33.3 / -20 |
| host | large | 2 | 18,384 (17,294–23,801) | 18,854 (16,992–123,576) | 17,368 (16,884–23,402) | 20,830 / 20,127 / 17,322 | 34,631 / 26,999 / 27,481 | 67.9 / 805 | 55.4 / 1,277 |
| host | load | 3 | 9,225 (8,429–163,023) | 8,745 (8,520–10,570) | 8,344 (7,788–11,712) | 10,268 / 8,735 / 8,356 | 16,488 / 13,285 / 13,403 | 50.7 / 9 | 41.0 / 2 |
| host | batch | 30 | 128 (113–143) | 152 (141–159) | 146 (134–174) | 148 / 205 / 243 | 254 / 365 / 350 | 7.4 / 0 | 10.3 / -9 |
| direct | field | 2000 | 11.97 (10.98–16.78) | 10.68 (7.95–12.06) | 8.59 (7.29–12.89) | 14.79 / 10.68 / 16.33 | 38.33 / 26.68 / 25.93 | 69.2 / 18 | 52.7 / 18 |
| direct | small | 2000 | 6.04 (5.52–6.45) | 3.33 (3.08–4.80) | 3.29 (3.12–4.05) | 6.21 / 3.32 / 3.29 | 26.25 / 15.76 / 16.21 | 53.0 / 0 | 32.7 / -12 |
| direct | keep | 1000 | 11.23 (10.45–13.14) | 8.53 (7.16–12.45) | 7.75 (7.49–11.02) | 10.97 / 9.10 / 7.65 | 37.91 / 25.57 / 25.58 | 37.7 / 0 | 25.0 / 0 |
| direct | item | 1000 | 12.77 (11.47–146) | 10.84 (8.45–165) | 8.56 (8.36–68.28) | 13.82 / 10.83 / 9.64 | 39.34 / 25.91 / 26.95 | 39.4 / 0 | 25.6 / 0 |
| direct | constant | 1000 | 11.79 (10.55–13.89) | 8.56 (7.51–10.88) | 8.43 (7.88–11.83) | 11.92 / 11.21 / 8.81 | 37.78 / 25.98 / 25.28 | 37.1 / 0 | 25.7 / -37 |
| direct | repeat | 3 | 29.19 (13.37–39.36) | 7,970 (7,609–8,300) | 9,484 (9,043–9,992) | 29.67 / 8,162 / 9,463 | 27.41 / 16,294 / 14,708 | 0.1 / -1 | 45.4 / 5 |
| direct | edit | 3 | – | 7,334 (7,109–7,553) | 8,782 (8,693–9,606) | – / 7,322 / 8,776 | – / 16,238 / 15,327 | – | 45.5 / 1 |
| direct | owned | 5 | 13.38 (11.87–16.23) | 10.07 (9.58–19.11) | 12.55 (9.60–15.79) | 13.60 / 10.20 / 12.40 | 29.55 / 26.37 / 36.19 | 0.2 / -1 | 0.1 / 1 |
| direct | append | 3 | 2,827 (2,644–2,968) | 1,477 (1,419–1,515) | 1,419 (1,375–1,479) | 2,822 / 1,472 / 1,418 | 3,380 / 2,226 / 1,961 | 10.9 / -1 | 6.3 / 4 |
| direct | fresh | 3 | 9,146 (8,200–9,644) | 8,584 (8,288–10,328) | 8,250 (7,978–9,743) | 9,688 / 9,168 / 8,239 | 16,539 / 13,196 / 13,542 | 50.4 / -1 | 40.8 / 18 |
| direct | large | 2 | 18,619 (17,570–257,714) | 18,292 (17,607–22,636) | 17,887 (17,196–24,148) | 20,649 / 19,460 / 17,746 | 33,030 / 27,668 / 27,346 | 67.9 / 806 | 55.2 / 1,277 |
| direct | mirror | 2 | 18,974 (18,300–30,356) | 19,203 (17,835–26,967) | 20,347 (17,400–441,575) | 20,016 / 19,160 / 21,853 | 34,899 / 27,110 / 26,595 | 35.1 / 5 | 55.2 / 1,278 |
| bound | field | 2000 | 13.09 (12.64–14.50) | 10.05 (8.85–10.28) | 9.84 (8.38–10.29) | 13.92 / 11.15 / 11.46 | 40.21 / 25.59 / 24.78 | 69.2 / -30 | 51.2 / 0 |
| bound | small | 2000 | 7.60 (7.06–8.09) | 4.05 (3.81–5.13) | 4.10 (4.03–4.72) | 7.61 / 4.04 / 4.09 | 29.21 / 17.37 / 17.32 | 57.9 / -103 | 35.0 / 0 |
| bound | keep | 1000 | 13.71 (11.42–14.93) | 9.10 (7.96–12.03) | 8.78 (8.36–11.27) | 15.71 / 9.06 / 8.76 | 38.59 / 25.58 / 23.74 | 39.9 / -1 | 25.5 / -4 |
| bound | item | 1000 | 13.90 (13.03–15.40) | 10.67 (8.88–12.21) | 9.21 (8.93–48.69) | 13.83 / 10.65 / 9.21 | 43.39 / 27.07 / 26.93 | 42.8 / -1 | 26.1 / -30 |
| bound | constant | 1000 | 15.09 (11.99–84.13) | 12.24 (8.96–16.84) | 10.79 (8.95–14.30) | 16.04 / 12.38 / 10.39 | 39.05 / 27.35 / 26.07 | 39.7 / -18 | 26.4 / 0 |
| bound | repeat | 3 | 5,892 (5,741–6,447) | 8,489 (7,951–8,880) | 9,953 (9,684–10,337) | 5,843 / 8,987 / 9,882 | 14,318 / 16,154 / 15,133 | 44.8 / -15 | 45.4 / 5 |
| bound | edit | 3 | – | 7,839 (7,465–56,539) | 9,343 (8,901–11,983) | – / 8,552 / 9,445 | – / 16,389 / 15,079 | – | 45.5 / 5 |
| bound | owned | 5 | 5,928 (5,778–6,147) | 28.17 (10.80–30.88) | 25.41 (11.57–28.27) | 6,020 / 28.40 / 25.60 | 14,199 / 32.85 / 33.25 | 72.8 / 6 | 0.1 / 0 |
| bound | append | 3 | 2,750 (2,408–2,866) | 1,529 (1,486–1,578) | 1,418 (1,383–1,536) | 2,724 / 1,530 / 1,420 | 3,464 / 2,173 / 2,019 | 10.9 / 0 | 6.3 / 5 |
| bound | fresh | 3 | 15,369 (14,996–16,048) | 9,541 (8,807–10,439) | 8,662 (8,201–9,999) | 16,865 / 10,015 / 8,636 | 31,494 / 13,604 / 13,663 | 64.2 / -1 | 40.8 / -8 |
| bound | large | 2 | 32,723 (30,707–39,983) | 19,350 (17,400–279,553) | 17,816 (17,039–26,243) | 36,774 / 20,710 / 17,665 | 61,757 / 28,340 / 27,044 | 62.5 / 806 | 55.2 / 1,278 |
| bound | mirror | 2 | 39,941 (37,608–48,017) | 18,300 (17,782–375,395) | 17,811 (17,147–26,141) | 42,100 / 19,452 / 17,936 | 65,054 / 26,712 / 27,705 | 66.2 / -27 | 55.2 / 1,278 |

## Choosing how to remember identity

For the policy controls, I compared three policies on `96e034b9` using the same undo algorithm.
These are scratch changes to [ownership.ts](../../../contract/ownership.ts). There is no option in the package.

1. **Strong** keeps the last snapshot in a cell indexed by system within each source’s private weak map.
2. **Weak** stores `new WeakRef(value)` instead on both insert and replacement in `put`. Read with
   `?.deref()` at the previous, cached and default lookup sites. Save and restore the reference in undo.
3. **Fresh** omits the first `put` call in `resolve` while retaining support for detached definitions.
   It still tracks aliases during one traversal. It fails identity across sends.

For this comparison I passed the baseline and all three copies together to `time` and `counts`, including
the previous branch in `time`. I used separate processes for `space` and `live`.
Each policy's cell gives median wall microseconds (range), then median CPU microseconds, estimated kB
allocated and peak MB / live kB as above.

### Core policy controls

| Path | Work | N | Strong | Weak | Fresh |
|---|---|---:|---:|---:|---:|
| kernel | field | 2000 | 4.60 (3.09–4.83) · 6.96 · 14.85 · 16.9 / 0 | 4.75 (3.43–6.38) · 7.69 · 15.22 · 16.8 / 1 | 4.07 (3.62–5.46) · 6.75 · 14.38 · 13.2 / 0 |
| kernel | small | 2000 | 1.93 (1.82–2.99) · 1.93 · 10.65 · 16.9 / 0 | 2.07 (1.80–3.09) · 2.58 · 10.77 · 16.9 / 0 | 1.89 (1.68–2.84) · 1.89 · 11.02 · 16.9 / -23 |
| kernel | large | 2 | 18,534 (18,106–23,307) · 26,916 · 28,594 · 58.4 / -11 | 20,861 (19,035–244,683) · 24,998 · 30,870 · 31.4 / 644 | 16,531 (15,442–19,841) · 16,438 · 28,606 · 57.0 / -15 |
| host | field | 2000 | 4.94 (3.59–11.48) · 11.53 · 18.11 · 35.6 / -1 | 5.21 (4.09–10.41) · 11.72 · 17.79 · 36.6 / 0 | 4.87 (3.73–9.79) · 12.18 · 18.48 · 35.7 / 0 |
| host | small | 2000 | 2.14 (1.88–2.99) · 2.49 · 13.06 · 25.7 / 0 | 2.16 (1.99–3.92) · 3.10 · 12.60 · 25.9 / -60 | 1.94 (1.82–2.76) · 2.77 · 13.12 · 25.7 / -15 |
| host | large | 2 | 19,241 (16,428–21,550) · 21,360 · 29,388 · 58.3 / -15 | 21,267 (19,395–24,868) · 27,710 · 31,099 · 62.3 / 642 | 18,033 (16,057–203,409) · 25,671 · 28,740 · 56.9 / -14 |
| host | load | 3 | 9,369 (7,710–11,205) · 11,573 · 14,518 · 43.1 / -3 | 9,976 (9,000–134,357) · 9,886 · 15,271 · 45.6 / 983 | 8,466 (7,296–11,034) · 8,311 · 13,920 · 42.4 / 5 |
| host | batch | 30 | 139 (123–200) · 216 · 240 · 7.9 / 0 | 145 (119–265) · 267 · 272 · 8.1 / 11 | 135 (118–309) · 199 · 264 · 7.7 / 0 |
| direct | field | 2000 | 6.24 (4.93–13.13) · 11.76 · 19.95 · 40.0 / 0 | 6.84 (5.06–10.51) · 12.06 · 19.54 · 40.4 / 0 | 6.83 (6.32–8.33) · 15.71 · 19.35 · 39.5 / 0 |
| direct | small | 2000 | 2.26 (2.14–3.51) · 3.37 · 12.57 · 25.5 / -105 | 3.05 (2.21–5.01) · 3.72 · 12.92 · 25.6 / -104 | 2.57 (2.26–6.98) · 3.52 · 13.01 · 24.9 / -33 |
| direct | keep | 1000 | 5.23 (4.86–9.76) · 5.18 · 18.62 · 19.0 / 0 | 5.87 (5.23–11.88) · 5.68 · 19.71 · 19.2 / 1 | 5.47 (4.54–7.84) · 5.05 · 18.12 · 18.7 / 0 |
| direct | item | 1000 | 5.84 (5.58–9.00) · 6.42 · 19.39 · 19.1 / 0 | 6.33 (6.05–12.66) · 6.38 · 19.02 · 19.2 / 1 | 8.53 (5.51–17.29) · 9.47 · 18.68 · 18.9 / 0 |
| direct | constant | 1000 | 6.42 (5.36–8.82) · 7.52 · 21.98 · 20.3 / -54 | 6.85 (5.80–10.49) · 7.26 · 20.20 · 20.4 / 0 | 5.99 (5.38–9.89) · 5.95 · 19.13 · 19.4 / 0 |
| direct | repeat | 3 | 10,466 (9,300–11,509) · 10,408 · 15,669 · 47.7 / -2 | 12,555 (11,177–13,468) · 12,293 · 15,821 · 48.5 / 327 | 10,162 (8,187–11,345) · 10,994 · 12,266 · 36.5 / -3 |
| direct | edit | 3 | 10,925 (9,673–12,111) · 11,315 · 16,130 · 47.8 / -2 | 11,615 (10,069–19,233) · 12,832 · 16,092 · 48.5 / 409 | 9,142 (8,404–14,188) · 10,606 · 11,867 · 36.5 / -12 |
| direct | owned | 5 | 13.38 (9.38–25.61) · 21.40 · 23.35 · 0.1 / -1 | 13.77 (10.33–60.55) · 14.00 · 13.37 · 0.1 / 1 | 14.38 (10.02–22.53) · 20.00 · 23.57 · 0.1 / 1 |
| direct | append | 3 | 1,549 (1,500–1,592) · 1,538 · 2,053 · 6.7 / 4 | 1,524 (1,483–1,603) · 1,521 · 2,091 · 6.7 / 5 | 1,492 (1,458–1,607) · 1,490 · 2,311 · 6.7 / 5 |
| direct | fresh | 3 | 8,676 (8,007–12,383) · 8,603 · 13,861 · 42.9 / 1 | 12,342 (11,358–14,395) · 16,153 · 14,915 · 45.1 / 326 | 7,799 (7,659–11,488) · 7,682 · 13,882 · 42.3 / 5 |
| direct | large | 2 | 20,056 (17,763–22,804) · 25,922 · 28,756 · 58.3 / -8 | 22,970 (21,379–24,898) · 29,456 · 30,934 · 62.3 / 649 | 17,059 (15,488–19,011) · 17,039 · 27,893 · 57.0 / -6 |
| direct | mirror | 2 | 19,356 (16,791–21,366) · 28,320 · 29,006 · 58.4 / -8 | 21,737 (20,798–23,508) · 26,018 · 30,894 · 62.3 / 649 | 16,656 (15,267–17,481) · 16,638 · 28,048 · 57.0 / -15 |
| bound | field | 2000 | 6.93 (5.86–144) · 10.99 · 20.75 · 41.2 / 0 | 8.09 (6.31–11.13) · 15.52 · 20.72 · 41.5 / -48 | 8.03 (5.57–9.16) · 12.50 · 20.49 · 40.7 / -4 |
| bound | small | 2000 | 2.91 (2.64–4.09) · 2.91 · 12.76 · 26.8 / -37 | 3.79 (2.84–4.85) · 5.04 · 13.83 · 27.5 / 0 | 2.91 (2.71–4.68) · 4.26 · 13.75 · 27.3 / -20 |
| bound | keep | 1000 | 6.22 (6.08–8.06) · 6.21 · 19.87 · 20.0 / -13 | 6.38 (5.75–10.90) · 6.34 · 19.70 · 20.2 / 1 | 7.61 (5.27–9.68) · 8.10 · 20.36 · 19.8 / 0 |
| bound | item | 1000 | 6.75 (6.23–7.76) · 6.75 · 20.66 · 20.5 / -35 | 7.13 (6.31–10.97) · 7.13 · 20.52 · 20.2 / -11 | 6.18 (5.83–8.03) · 6.18 · 19.42 · 19.8 / -10 |
| bound | constant | 1000 | 6.58 (6.34–8.06) · 6.80 · 20.52 · 21.2 / -35 | 6.95 (6.41–8.64) · 6.95 · 23.01 · 21.5 / -52 | 6.22 (6.05–7.80) · 6.40 · 21.07 · 20.8 / 0 |
| bound | repeat | 3 | 8,510 (8,367–27,512) · 8,506 · 15,523 · 47.7 / -2 | 9,880 (9,182–11,102) · 11,319 · 15,496 · 48.5 / 327 | 7,683 (7,325–8,033) · 7,684 · 12,122 · 36.5 / -10 |
| bound | edit | 3 | 8,715 (8,489–9,777) · 10,602 · 15,512 · 47.7 / -2 | 8,777 (8,543–9,279) · 8,775 · 16,248 · 48.5 / 407 | 7,571 (7,188–7,844) · 7,569 · 12,343 · 36.5 / -9 |
| bound | owned | 5 | 23.00 (8.16–37.72) · 23.20 · 13.14 · 0.1 / -1 | 22.16 (8.14–35.98) · 22.20 · 6.57 · 0.1 / 1 | 19.71 (7.68–35.66) · 19.80 · 42.94 · 0.1 / -1 |
| bound | append | 3 | 1,443 (1,399–1,538) · 1,437 · 2,209 · 6.8 / 5 | 1,415 (1,388–1,499) · 1,417 · 2,136 · 6.7 / 5 | 1,438 (1,352–1,516) · 1,438 · 2,171 · 6.7 / 21 |
| bound | fresh | 3 | 8,228 (7,637–9,600) · 9,249 · 14,418 · 42.9 / -17 | 8,877 (8,613–11,582) · 8,849 · 14,635 · 45.2 / 329 | 7,589 (7,236–12,821) · 7,653 · 14,051 · 42.1 / -15 |
| bound | large | 2 | 18,701 (16,750–21,414) · 23,474 · 28,982 · 58.4 / -4 | 21,334 (18,397–25,393) · 22,420 · 30,865 · 62.4 / 652 | 18,251 (15,533–21,195) · 25,476 · 28,448 · 57.1 / -15 |
| bound | mirror | 2 | 19,058 (15,733–21,544) · 21,427 · 29,127 · 58.3 / -8 | 21,070 (18,602–25,176) · 27,164 · 31,132 · 62.3 / 652 | 18,233 (15,330–22,269) · 25,730 · 29,350 · 56.9 / -12 |

### Reference policy controls

| Path | Work | N | Strong | Weak | Fresh |
|---|---|---:|---:|---:|---:|
| kernel | field | 2000 | 5.96 (4.74–9.15) · 9.13 · 20.55 · 39.4 / 0 | 5.70 (4.98–10.41) · 8.03 · 19.64 · 39.1 / 1 | 5.38 (4.38–8.76) · 8.76 · 19.68 · 39.8 / 0 |
| kernel | small | 2000 | 2.61 (2.38–3.08) · 2.77 · 12.97 · 26.3 / -40 | 2.78 (2.52–3.41) · 3.26 · 13.11 · 26.4 / 0 | 2.55 (2.29–3.43) · 2.55 · 12.64 · 26.2 / -40 |
| kernel | large | 2 | 20,535 (18,104–24,468) · 29,258 · 29,678 · 60.7 / -7 | 23,920 (20,496–26,249) · 29,256 · 32,209 · 64.6 / 649 | 20,232 (17,296–20,552) · 22,792 · 29,042 · 59.5 / 1,290 |
| host | field | 2000 | 8.55 (7.55–10.27) · 11.50 · 25.13 · 50.0 / -1 | 9.79 (6.94–11.31) · 13.62 · 24.69 · 49.6 / 0 | 8.18 (7.77–10.08) · 12.69 · 24.85 · 49.5 / 0 |
| host | small | 2000 | 3.61 (3.46–4.70) · 3.61 · 16.79 · 33.6 / -1 | 3.70 (3.48–4.34) · 4.35 · 17.28 · 34.3 / 0 | 3.41 (3.20–4.05) · 3.53 · 16.56 · 33.6 / 0 |
| host | large | 2 | 19,734 (17,612–24,461) · 20,718 · 30,339 · 60.8 / 1,299 | 23,460 (20,379–215,146) · 28,090 · 32,159 · 64.6 / 1,956 | 18,010 (17,542–22,184) · 17,946 · 30,547 · 59.4 / 1,294 |
| host | load | 3 | 9,198 (8,850–11,369) · 9,179 · 14,558 · 45.0 / 3 | 11,952 (10,400–13,312) · 15,733 · 15,702 · 47.4 / 971 | 8,880 (8,543–174,679) · 9,305 · 14,667 · 44.0 / -4 |
| host | batch | 30 | 145 (135–169) · 210 · 354 · 11.0 / -12 | 159 (151–183) · 254 · 363 · 11.3 / 0 | 145 (132–169) · 258 · 356 · 10.9 / -10 |
| direct | field | 2000 | 8.70 (7.98–9.41) · 10.99 · 26.90 · 53.3 / 18 | 8.79 (7.86–10.88) · 9.10 · 26.04 · 53.6 / 19 | 9.42 (8.45–22.73) · 18.79 · 26.65 · 53.1 / 18 |
| direct | small | 2000 | 3.79 (3.65–7.60) · 4.19 · 16.20 · 32.9 / -60 | 3.86 (3.55–7.46) · 4.27 · 16.89 · 33.1 / 0 | 3.63 (3.43–6.43) · 4.04 · 17.08 · 32.8 / -40 |
| direct | keep | 1000 | 8.88 (7.33–11.32) · 8.89 · 24.71 · 25.1 / -44 | 7.99 (7.74–9.29) · 9.00 · 26.18 · 25.4 / -22 | 9.37 (6.93–11.33) · 13.79 · 24.25 · 25.0 / 0 |
| direct | item | 1000 | 8.75 (8.39–10.13) · 9.76 · 25.18 · 25.7 / 0 | 9.07 (8.29–12.57) · 10.29 · 27.02 · 26.0 / 1 | 10.02 (8.03–11.93) · 10.02 · 25.64 · 25.6 / 0 |
| direct | constant | 1000 | 8.88 (8.16–10.00) · 8.89 · 26.01 · 25.9 / -27 | 9.68 (8.22–12.16) · 9.99 · 25.02 · 26.0 / -29 | 10.01 (8.33–12.63) · 13.00 · 26.95 · 25.6 / 0 |
| direct | repeat | 3 | 10,269 (9,763–11,007) · 11,827 · 16,377 · 49.6 / 5 | 11,209 (10,502–11,891) · 12,700 · 16,648 · 50.4 / 330 | 8,995 (8,401–10,094) · 8,969 · 12,698 · 38.4 / -1 |
| direct | edit | 3 | 9,827 (8,978–10,310) · 10,968 · 16,107 · 49.6 / 5 | 10,446 (10,037–11,182) · 11,566 · 16,767 · 50.3 / 414 | 8,904 (8,360–9,065) · 9,034 · 12,803 · 38.4 / -12 |
| direct | owned | 5 | 14.22 (12.28–25.69) · 14.60 · 19.71 · 0.1 / 0 | 17.60 (12.19–22.83) · 17.80 · 19.74 · 0.1 / 1 | 15.73 (10.85–28.57) · 16.20 · 13.12 · 0.1 / 0 |
| direct | append | 3 | 1,487 (1,417–1,607) · 1,485 · 2,099 · 6.7 / 4 | 1,513 (1,493–1,573) · 1,512 · 2,137 · 6.8 / 8 | 1,495 (1,417–1,550) · 1,496 · 2,093 · 6.8 / 5 |
| direct | fresh | 3 | 9,093 (8,313–10,237) · 9,048 · 14,908 · 44.8 / -8 | 11,239 (9,728–12,710) · 14,989 · 15,560 · 46.9 / 322 | 9,010 (8,543–10,058) · 8,995 · 14,179 · 44.1 / 2 |
| direct | large | 2 | 21,903 (18,302–32,935) · 24,629 · 30,576 · 60.5 / 1,298 | 24,373 (21,131–26,189) · 29,482 · 33,071 · 64.7 / 1,957 | 19,865 (18,566–21,382) · 21,330 · 29,716 · 59.4 / 1,294 |
| direct | mirror | 2 | 21,813 (19,659–27,182) · 24,272 · 30,179 · 60.8 / 1,299 | 24,595 (23,139–345,264) · 28,932 · 31,454 · 64.4 / 1,955 | 19,941 (17,781–25,132) · 19,298 · 29,732 · 59.7 / 1,294 |
| bound | field | 2000 | 9.33 (8.86–10.38) · 12.23 · 25.26 · 50.8 / -150 | 9.93 (9.05–10.93) · 11.93 · 25.86 · 51.3 / 1 | 9.30 (8.29–14.23) · 11.26 · 24.96 · 51.2 / 0 |
| bound | small | 2000 | 4.22 (4.00–13.08) · 4.22 · 17.92 · 35.2 / 0 | 4.27 (4.12–4.43) · 4.28 · 17.97 · 35.3 / 0 | 4.10 (3.74–4.78) · 4.10 · 17.68 · 35.1 / -31 |
| bound | keep | 1000 | 9.05 (8.25–13.45) · 8.92 · 25.05 · 25.8 / 0 | 10.10 (8.73–15.30) · 10.08 · 26.18 · 25.9 / -3 | 10.40 (8.79–13.76) · 14.11 · 24.89 · 25.5 / -1 |
| bound | item | 1000 | 10.57 (9.07–12.33) · 10.75 · 27.60 · 26.5 / 5 | 9.77 (9.09–14.38) · 12.45 · 27.80 · 26.6 / 7 | 9.60 (9.00–11.58) · 10.63 · 26.07 · 26.1 / 5 |
| bound | constant | 1000 | 10.44 (8.75–12.88) · 10.41 · 25.96 · 26.8 / 0 | 9.70 (9.48–16.21) · 9.66 · 26.24 · 26.9 / 1 | 9.34 (8.34–13.06) · 9.30 · 26.24 · 26.2 / 0 |
| bound | repeat | 3 | 10,984 (10,584–13,229) · 12,035 · 16,026 · 49.6 / 5 | 12,779 (12,235–13,032) · 14,037 · 16,511 · 50.4 / 334 | 9,647 (9,345–11,412) · 9,624 · 12,679 · 38.4 / -15 |
| bound | edit | 3 | 11,553 (10,998–18,036) · 12,936 · 16,463 · 49.6 / 5 | 12,777 (11,026–32,767) · 13,596 · 16,490 · 50.4 / 414 | 10,484 (9,352–15,499) · 10,424 · 13,092 · 38.5 / -16 |
| bound | owned | 5 | 26.12 (13.03–30.68) · 26.40 · 49.27 · 0.1 / 0 | 26.36 (12.83–40.62) · 26.80 · 29.61 · 0.1 / 1 | 24.39 (11.68–54.15) · 25.60 · 29.54 · 0.1 / 1 |
| bound | append | 3 | 1,561 (1,485–1,590) · 1,565 · 2,010 · 6.8 / 5 | 1,606 (1,537–1,667) · 1,606 · 2,011 · 6.8 / 6 | 1,589 (1,539–1,679) · 1,583 · 2,166 · 6.8 / 5 |
| bound | fresh | 3 | 9,913 (9,393–100,521) · 9,915 · 14,693 · 44.7 / -3 | 11,711 (10,517–16,179) · 11,670 · 15,941 · 46.9 / 319 | 9,189 (8,859–11,130) · 9,169 · 14,447 · 44.1 / 2 |
| bound | large | 2 | 23,793 (20,130–24,744) · 23,648 · 30,443 · 60.8 / 1,303 | 26,466 (23,992–27,571) · 27,418 · 31,760 · 64.7 / 1,942 | 19,545 (18,718–22,208) · 19,500 · 28,881 · 59.6 / 1,294 |
| bound | mirror | 2 | 22,889 (19,593–29,139) · 32,352 · 30,233 · 60.8 / 1,303 | 25,064 (21,917–251,380) · 31,400 · 32,862 · 64.6 / 1,956 | 21,356 (18,288–27,264) · 21,991 · 29,552 · 59.6 / 1,294 |

### Where the identity must live

The previous branch used one weak source index per history. When the source died, two later definitions
could no longer agree that their detached values came from it. Each source now has a private weak map.
Both the source and a definition made from it keep that map alive. Its keys identify individual
histories. A live definition cannot keep a dead system alive.

To test this, capture 10,000 rows and hold the snapshot. Make two definitions using the same outside list,
then drop the list, force collection and apply both defaults. All six trials collected the source.
The identity columns compare the first default to the held snapshot and to the other default. Heap
increases in MB are measured after collection, before applying defaults, after both and after dropping
the history and first snapshot while keeping the definitions. The released copy disappeared in all six.
I ran this part of `history` with the previous branch and both new policies loaded together.

| Kernel | Build | Held snapshot | Other default | Before | After both | Definitions alone |
|---|---|---|---|---:|---:|---:|
| Core | Previous | No | No | 4.08 | 6.28 | 3.20 |
| Core | Strong | Yes | Yes | 6.57 | 10.20 | 8.60 |
| Core | Weak | Yes | Yes | 6.89 | 11.16 | 8.60 |
| Reference | Previous | No | No | 3.48 | 5.66 | 2.57 |
| Reference | Strong | Yes | Yes | 5.69 | 9.05 | 7.44 |
| Reference | Weak | Yes | Yes | 6.01 | 10.01 | 7.45 |

This is a retention cost for applications that keep large definitions. Weak last snapshots do little
to reduce it. The detached definitions and their identity maps remain live under both policies.

### Reads and reuse

Both kernels gave the same counts. Two sends each included the same one-field proxy in two slots beside
10,000 rows. The counts give calls to its prototype, key-list and descriptor traps across both sends.
A hit means that a slot on the second send held its first snapshot by identity, with the first still
held. The last two columns use a different probe that throws on its first key list and would succeed on
retry. The constant probe watches a default returned by a handler five times and counts child argument calls.

| Builds | Path | Traps | Slot hits | Reused list | Watches / child calls | Key lists | Refused |
|---|---|---:|---:|---|---:|---:|---|
| Baseline | Direct | 3 / 3 / 3 | 10,002 | Yes | 0 / 0 | 1 | Yes |
| Baseline | Bound | 5 / 5 / 7 | 10,002 | Yes | 0 / 0 | 4 | No |
| Strong and weak | Both | 2 / 2 / 2 | 10,002 | Yes | 0 / 0 | 1 | Yes |
| Fresh | Both | 2 / 2 / 2 | 0 | No | 5 / 5 | 1 | Yes |

The source table answers a question about previous handovers. Within one walk, open ancestors must
still be distinguished from completed aliases. An ancestor means a cycle. A completed alias must
reuse the sample without another observation. Core allocates this map only on the first unowned child.
In one warmed `field` run, this took 4.27 (3.82–15.18) µs in core, compared with 4.38 (4.02–5.08) µs
when allocating a map on entry to the reader. Through the host the same comparison gave 5.33
(4.49–28.56) µs against 5.54 (4.86–7.90) µs.

### Peak live heap and retention

A separate `live` run uses a synchronous in-memory store that permits collection before and after the
kernel runs. It also samples at publication and after completion. One warmup operation precedes each
sampled one. Each pair gives the highest observed live heap increase at these boundaries and the
change after three collections in separate turns, in kB. These are heap deltas for one operation.
Resizing a table or collecting other objects can dominate small deltas. A larger temporary peak inside
a walk could go unseen.

| Kernel | Path | Work | Baseline | Strong | Weak | Fresh |
|---|---|---|---:|---:|---:|---:|
| core | host | load | 438 / 34 | 2,781 / 38 | 3,429 / 38 | 2,461 / 38 |
| core | host | batch | 54 / 40 | 18 / 7 | 63 / 41 | 319 / 37 |
| core | direct | field | 5 / 1 | 5 / 2 | 6 / 2 | 5 / 2 |
| core | direct | small | 4 / 0 | 4 / 0 | 4 / 0 | 4 / 0 |
| core | direct | keep | 12 / 12 | 421 / 8 | 9 / 8 | 8 / 8 |
| core | direct | item | 7 / 2 | 7 / 3 | 8 / 3 | 8 / 3 |
| core | direct | constant | 24 / 21 | 261 / 23 | 28 / 24 | 27 / 23 |
| core | direct | repeat | 8 / 8 | 53 / -11 | 340 / -9 | 655 / 0 |
| core | direct | edit | – | 83 / -18 | 395 / -17 | 649 / -28 |
| core | direct | owned | 5 / 1 | 9 / -3 | 9 / -2 | 5 / 1 |
| core | direct | append | 124 / 1 | 86 / -5 | 81 / -5 | 84 / 29 |
| core | direct | fresh | 928 / 525 | 2,776 / 2 | 3,377 / 2 | 2,407 / -44 |
| core | direct | large | 1,852 / 1,049 | 5,460 / -43 | 6,764 / -20 | 4,827 / -16 |
| core | direct | mirror | 2,122 / 1,073 | 5,471 / -44 | 6,755 / -23 | 4,818 / -23 |
| core | bound | field | 4 / 0 | 25 / -41 | 0 / -20 | 0 / -34 |
| core | bound | small | 3 / 4 | 4 / 0 | 5 / 0 | 4 / 0 |
| core | bound | keep | 17 / 10 | 6 / 1 | 6 / 1 | 5 / 1 |
| core | bound | item | 14 / 10 | 7 / 11 | 256 / 11 | 262 / 11 |
| core | bound | constant | 5 / 1 | 10 / 1 | 10 / 1 | 9 / 1 |
| core | bound | repeat | 17 / 9 | 43 / 1 | 339 / -14 | 661 / 1 |
| core | bound | edit | – | 137 / 0 | 402 / -13 | 659 / 0 |
| core | bound | owned | 20 / 16 | 8 / 0 | 6 / 0 | 9 / -1 |
| core | bound | append | 124 / 0 | 85 / -4 | 87 / -4 | 83 / -4 |
| core | bound | fresh | 419 / 15 | 2,730 / -26 | 3,393 / 4 | 2,396 / -8 |
| core | bound | large | 819 / 15 | 5,440 / -46 | 6,764 / -13 | 4,824 / -23 |
| core | bound | mirror | 1,001 / 24 | 5,480 / -37 | 6,772 / -19 | 4,829 / -15 |
| reference | host | load | 419 / 15 | 2,771 / 2 | 3,404 / 2 | 2,431 / 0 |
| reference | host | batch | 38 / 22 | 49 / 26 | 49 / 27 | 49 / 26 |
| reference | direct | field | 3 / 0 | 0 / -22 | 0 / -22 | 0 / -23 |
| reference | direct | small | 2 / 0 | 3 / 0 | 3 / 0 | 3 / 0 |
| reference | direct | keep | 4 / 1 | 4 / 0 | 5 / 0 | 4 / 0 |
| reference | direct | item | 16 / 12 | 13 / 9 | 14 / 9 | 13 / 9 |
| reference | direct | constant | 4 / 1 | 5 / 1 | 5 / 1 | 4 / 1 |
| reference | direct | repeat | 7 / 7 | 30 / -19 | 338 / -16 | 650 / -7 |
| reference | direct | edit | – | 78 / -21 | 391 / -21 | 636 / -14 |
| reference | direct | owned | 4 / 0 | 19 / 14 | 22 / 17 | 23 / 19 |
| reference | direct | append | 124 / 1 | 86 / 18 | 86 / 18 | 84 / 30 |
| reference | direct | fresh | 928 / 525 | 2,740 / 0 | 3,403 / 0 | 2,401 / -45 |
| reference | direct | large | 1,851 / 1,048 | 5,466 / -42 | 6,762 / -22 | 4,819 / -24 |
| reference | direct | mirror | 1,856 / 1,062 | 5,457 / -32 | 6,762 / -23 | 4,830 / -15 |
| reference | bound | field | 4 / 0 | 0 / -27 | 0 / -24 | 5 / 0 |
| reference | bound | small | 3 / 0 | 4 / 0 | 4 / 0 | 4 / 0 |
| reference | bound | keep | 4 / 0 | 5 / 0 | 6 / 0 | 4 / 0 |
| reference | bound | item | 4 / 0 | 5 / 0 | 6 / 0 | 5 / 0 |
| reference | bound | constant | 4 / 0 | 5 / 0 | 5 / 0 | 4 / 0 |
| reference | bound | repeat | 19 / 0 | 29 / 0 | 360 / 0 | 665 / -13 |
| reference | bound | edit | – | 102 / 0 | 436 / 0 | 632 / -9 |
| reference | bound | owned | 5 / 0 | 4 / -1 | 4 / -2 | 0 / -5 |
| reference | bound | append | 108 / -15 | 91 / 1 | 81 / -4 | 80 / -4 |
| reference | bound | fresh | 404 / 0 | 2,713 / -16 | 3,378 / -15 | 2,419 / 0 |
| reference | bound | large | 789 / -15 | 5,467 / -22 | 6,753 / -31 | 4,826 / -16 |
| reference | bound | mirror | 990 / 21 | 5,457 / -31 | 6,751 / -32 | 4,819 / -24 |



### What stays live

A 10,000-row source and the old snapshot remain held while the state receives another list. Then the
caller drops the snapshot and empties the original list, resubmits it, drops it, and stops the state.
The baseline keeps the original frozen list until dropped. Deltas are kB above the starting heap.
The first sample follows the send. The others follow three forced collections across turns.

| Kernel | Policy | Sent | Held | Emptied | Old copy live | Resent | Dropped | Stopped |
|---|---|---:|---:|---:|---|---:|---:|---:|
| core | Baseline | 17,007 | 396 | – | Yes | – | -4 | -114 |
| core | Strong | 14,689 | 2,741 | 662 | Yes | -10 | -8 | -128 |
| core | Weak | 15,675 | 3,060 | 0 | No | -10 | -9 | -129 |
| core | Fresh | 14,436 | 2,420 | 0 | No | -10 | -8 | -128 |
| reference | Baseline | 17,021 | 400 | – | Yes | – | 0 | -102 |
| reference | Strong | 15,270 | 2,741 | 641 | Yes | 1 | 1 | -74 |
| reference | Weak | 16,297 | 3,062 | 1 | No | 1 | 1 | -75 |
| reference | Fresh | 14,914 | 2,434 | -15 | No | -15 | -15 | -89 |

On the final core run, the strong policy retained 640 kB with an emptied source. Reference retained
641 kB. A single live source can keep the whole previous snapshot alive after the caller edits it.
Resubmitting the empty source released that tree on both kernels. Weak snapshots released it earlier.
The weak control has a cost at each write and can make the engine retain many targets until a turn ends.
An earlier implementation with a weak reference per change hit V8's limit on distinct targets in one
synchronous turn during differential testing. Ordinary cells avoid a weak reference per write.
Editable copies and delayed alternatives use weak values so an edit chain can release superseded rows.
The [identity rules](decisions.md#what-stays-alive) explain why a collected edit still counts.

## Retained direct copies

The `history` command also passes one unchanged row through 100,000 direct drafts. Keep the original
snapshot and the latest editable row. Collect after each 10,000 calls and record the ten heap deltas in
bytes. Run once with only a final capture and once with a capture after every call. The last snapshot
must still be the original. Look for growth across batches, since a single synchronous batch can keep
weak targets alive until the next turn. Live intermediate copies and pinned branches can require longer
paths. [The forced collection case](../../../checks/package/composed-history.test.mjs) keeps one live
intermediate and checks that later observations still affect the correct history.

## Versions and delayed publication

The `history` probe compares each branch to an independent model that copies the whole source index.
Each kernel and policy agreed over 16,000 branches from seed 18, including 39 exact parent reuses.
With one mutable source and two held endpoints, I then alternated between versions N changes apart,
including a return to the oldest each time. Times divide a round trip by two, in milliseconds.
Heap deltas in MB are measured with the oldest version held, then after dropping it and collecting.

| Kernel | Policy | N | Median switch (range) | Held | Released |
|---|---|---:|---:|---:|---:|
| core | Strong | 100 | 0.017 (0.016–0.037) | 0.03 | 0.00 |
| core | Strong | 10,000 | 0.304 (0.279–1.615) | 3.62 | 0.04 |
| core | Strong | 100,000 | 5.068 (4.816–6.062) | 36.02 | 0.01 |
| core | Weak | 100 | 0.017 (0.017–0.032) | 0.03 | -0.01 |
| core | Weak | 10,000 | 0.263 (0.253–1.629) | 3.43 | 0.03 |
| core | Weak | 100,000 | 13.178 (12.773–18.770) | 33.62 | 0.01 |
| reference | Strong | 100 | 0.017 (0.017–0.054) | 0.05 | 0.01 |
| reference | Strong | 10,000 | 0.303 (0.290–1.554) | 3.66 | 0.03 |
| reference | Strong | 100,000 | 5.306 (4.965–5.933) | 36.02 | 0.01 |
| reference | Weak | 100 | 0.017 (0.017–0.049) | 0.04 | 0.01 |
| reference | Weak | 10,000 | 0.305 (0.298–1.682) | 3.40 | 0.02 |
| reference | Weak | 100,000 | 13.143 (12.862–13.474) | 33.62 | 0.01 |

Each older checkpoint retains the changes needed to reach the current version. Both space and switch
cost grow with distance. With no retained older checkpoint, each of twelve batches changes one source
300,000 times and yields every 25,000 captures. The mutable control has one unbranched head. The fork
case creates a new checkpoint per capture and keeps only the newest. Times are median milliseconds per
batch. The heap columns give process totals after collection, in MB. Compare the trend within a trial.

| Kernel | Policy | Version | Median (range) | First | Last | Range |
|---|---|---|---:|---:|---:|---:|
| core | Strong | Mutable | 167.0 (164.7–176.9) | 16.27 | 16.27 | 16.27–16.27 |
| core | Strong | Fork | 220.5 (213.4–232.0) | 16.29 | 11.42 | 11.41–16.29 |
| core | Weak | Mutable | 205.1 (201.5–296.8) | 12.60 | 12.61 | 12.60–12.61 |
| core | Weak | Fork | 254.6 (249.2–265.3) | 12.62 | 12.60 | 12.60–12.62 |
| reference | Strong | Mutable | 218.1 (203.8–292.8) | 12.63 | 12.63 | 12.62–12.63 |
| reference | Strong | Fork | 263.4 (257.6–274.4) | 12.64 | 12.62 | 12.62–12.64 |
| reference | Weak | Mutable | 273.0 (253.9–691.2) | 12.65 | 12.64 | 12.64–12.65 |
| reference | Weak | Fork | 344.9 (332.7–793.0) | 12.64 | 12.63 | 12.63–12.64 |

Holding an old checkpoint while emptying and resubmitting a 10,000-row source retained 643–646 kB
with strong snapshots. The corresponding weak trials retained 1–2 kB, with the old copy gone.
Releasing the checkpoint left 4–7 kB across the four trials. The simulated undo of the old branch
gave a separate empty snapshot from the new one in every trial. The undo records refer to cells and
snapshots, so they have no direct reference to the source key. Only the reference kernel with weak
snapshots still saw the source key after these collections. No collection deadline is guaranteed.

The delayed publication probe sets both held thresholds to one. A subscriber queues 1,000 sends.
The store confirms inside each step. All builds and kernels reached 1,000 confirmed but unpublished
steps, then delivered all 1,001 updates. Publication can retain configurations for the whole batch.
The [host](../../../host/handover.ts) holds one history, with undo confined to a store attempt.
The gate receives no checkpoints. Explicit forks in replay have the distance cost above.

## Locality

For both checkouts I ran [the row 10 checks](../../../checks/package/locality.test.mjs), printing the
medians used in the assertions in a scratch copy. Ratios divide the CPU time at the larger size by that at
the smaller. The tests alternate five pairs after warmup, or three fresh pairs for cleanup. Each ratio
must stay below 3. The checks also cover publication delayed by the gate, zero sibling visits and the
draft model over 200 seeded graphs.

| Case | Sizes | Baseline ratio | Branch ratio |
|---|---|---:|---:|
| Stopped roots | 100 and 10,000 | 0.79 | 0.57 |
| Live roots | 100 and 10,000 | 1.14 | 0.87 |
| Unnamed target | 100 and 10,000 | 0.37 | 0.53 |
| Peer lookup | 100 and 10,000 | 1.28 | 1.45 |
| Peer cleanup | 100 and 5,000 | 1.74 | 0.74 |
| Draft update | 100 and 100,000 | 1.00 | 1.15 |

## Type checking

With `node node_modules/typescript/bin/tsc -b --force --extendedDiagnostics --verbose` I ran two clean
builds per column. The branch timings use the final door in `5d6f2aaf` and then the changes in `c97aef80`.
Times give individual observations in seconds. Other checks ran alongside some of the builds.
The counts were identical in both pairs.

| Project | Baseline instantiations | Baseline check | Branch instantiations | Branch check |
|---|---:|---:|---:|---:|
| Exemplars | 276,031 | 0.211 / 0.566 | 276,031 | 0.946 / 0.174 |
| Type tests | 2,288,597 | 0.757 / 3.665 | 2,291,456 | 4.417 / 0.808 |

## Shared defaults after the review of #291

The review found repeated traversal at startup when different default fields included the same list.
The new `defaults` mode measures `start` on fresh systems after building one definition per shape.
Each field has a distinct wrapper around the same list. The timed columns give the median of five
starts after one warmup. A separate start counts enumerations of the detached row objects. Every run
checks that all fields keep the same list. Both kernels gave the same counts.

| Fields | Rows | Row visits before → after | Core ms before → after | Reference ms before → after |
|---:|---:|---:|---:|---:|
| 1 | 1,000 | 1,000 → 1,000 | 1.24 → 0.90 | 1.11 → 1.14 |
| 10 | 1,000 | 10,000 → 1,000 | 6.03 → 0.98 | 5.50 → 1.03 |
| 20 | 1,000 | 20,000 → 1,000 | 9.91 → 0.87 | 10.81 → 1.05 |
| 40 | 1,000 | 40,000 → 1,000 | 19.22 → 0.87 | 21.18 → 1.14 |
| 20 | 2,000 | 40,000 → 2,000 | 20.39 → 1.67 | 23.13 → 2.04 |
| 20 | 4,000 | 80,000 → 4,000 | 45.02 → 3.40 | 49.60 → 4.41 |
| 40 | 4,000 | 160,000 → 4,000 | 86.96 → 3.35 | 120.23 → 4.57 |

The number of row visits now follows the number of distinct rows. Each wrapper and its edge to the
shared list still cost work. A successful default resolution is cached separately from an ordinary
capture of the detached field. The cache follows the same undo log as the source identities.

On the same machine the `steady` one-field test gave these medians over seven alternating batches
of 25,000 steps. The small reference differences are within the variation between batches.

| Path | Wall µs before → after | CPU µs before → after |
|---|---:|---:|
| Core kernel | 3.501 → 3.456 | 3.919 → 3.723 |
| Core host | 4.198 → 3.911 | 4.514 → 4.207 |
| Reference kernel | 5.098 → 5.104 | 5.363 → 5.352 |
| Reference host | 6.447 → 6.470 | 6.839 → 6.849 |

I compared `7e8749a8` with the review fixes using Node 24.16.0 and Vue 3.5.13. For a local repeat,
prepare `parent` as in the baseline instructions above with `git archive 7e8749a8` and run

```sh
node --expose-gc tools/ownership-bench.mjs defaults "$parent" .
node --expose-gc tools/ownership-bench.mjs steady "$parent" .
```
