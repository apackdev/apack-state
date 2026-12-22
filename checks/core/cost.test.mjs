// What a step of the core costs, by how often its code runs. A count is the same on a busy computer as on an idle
// one, so it says how a cost grows where a time could only suggest it. `core/README.md` says what each is to be.
// It counts the core's own code and the callbacks it gives, and does not see how long a built-in such as `includes`
// looks inside one call. The last counts a host's own code the same way.
//
//   node --test checks/core/cost.test.mjs
import { ok } from 'node:assert'
import { Session } from 'node:inspector/promises'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { sim } from '../../sim/index.ts'

const session = new Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })

/** How many times a block of the core or of what it imports ran while `run` did, or of what else `of` names. */
const blocksRun = async (run, of = /\/(core|contract)\/[a-z-]+\.ts$/) => {
  await session.post('Profiler.takePreciseCoverage')
  run()
  const { result } = await session.post('Profiler.takePreciseCoverage')
  let count = 0
  for (const { url, functions } of result) {
    if (!of.test(url)) continue
    for (const { ranges } of functions) for (const range of ranges) count += range.count
  }
  return count
}

const each = (event, run) => {
  for (let n = 0; n < event.n; n++) run(`k${n}`)
}
const state = define({
  data: {},
  initial: 'in',
  states: {
    in: {
      arms: { t: { each: true, after: 5, expired: () => {} } },
      calls: { c: { kind: 'each', work: () => {} } },
      on: {
        ARM: (event, { arm }) => each(event, (key) => arm('t', undefined, key)),
        CALL: (event, { call }) => each(event, (key) => call('c', undefined, key)),
        DISARM: (_event, { disarm }) => disarm('t'),
        CANCEL: (_event, { cancel }) => cancel('c'),
        // Takes back in the step that made them, so each is looked for among what this step sends
        BOTH: (event, { arm, disarm }) => {
          each(event, (key) => arm('t', undefined, key))
          disarm('t')
        },
        LEAVE: () => ({ at: 'out' }),
      },
    },
    out: {},
  },
})

/** A state that holds `n` things for as long as it is in `in`. */
const holding = (n) =>
  define({
    data: {},
    initial: 'in',
    states: {
      in: {
        holds: Object.fromEntries(
          Array.from({ length: n }, (_, at) => [`h${at}`, { acquire: () => {}, release: () => {} }]),
        ),
        on: { LEAVE: () => ({ at: 'out' }) },
      },
      out: {},
    },
  })

/** What `then` costs a state that has `n` of what `first` makes. */
const costOf = async (first, then, n) => {
  let config = core.create()
  let at = 0
  const step = (input) => {
    const stepped = core.step(config, { ...input, at: ++at })
    const defect = stepped.outputs.find((output) => output.kind === 'defect')
    ok(defect === undefined, defect?.message)
    config = stepped.config
    return stepped.outputs
  }
  step({ kind: 'start', ref: 's', state: first === 'HOLDS' ? holding(n) : state })
  if (first !== undefined && first !== 'HOLDS') step({ kind: 'event', to: 's', event: { type: first, n } })
  let outputs
  const cost = await blocksRun(() => {
    outputs = step({ kind: 'event', to: 's', event: { type: then, n } })
  })
  if (first !== undefined) ok(outputs.length >= n, 'each of them is taken back')
  return cost
}

for (const [first, then, what] of [
  ['ARM', 'LEAVE', 'leaving a state with timers set'],
  ['ARM', 'DISARM', 'disarming every key of a timer'],
  ['CALL', 'LEAVE', 'leaving a state with calls in flight'],
  ['CALL', 'CANCEL', 'cancelling every key of a call'],
  ['HOLDS', 'LEAVE', 'leaving a state with things held'],
  [undefined, 'BOTH', 'setting timers and disarming them in one step'],
]) {
  test(`${what} costs by how many there are`, async (t) => {
    const few = await costOf(first, then, 300)
    const more = await costOf(first, then, 1200)
    t.diagnostic(`300: ${few} blocks, 1200: ${more}, ${(more / few).toFixed(2)} times`)
    ok(few > 300, 'the count sees the work')
    // Four times as many is four times the cost, and a little for the depth of a map. Looking at each for each is 16
    ok(more / few < 7, `four times as many cost ${(more / few).toFixed(2)} times as much`)
  })
}

const HOST = /\/host\/[a-z-]+\.ts$/
test('stopping everything costs a host the same however many stops still wait', async (t) => {
  const waiting = define({ data: {}, run: { work: () => {} } })
  const costOfStops = async (n) => {
    const clock = { now: () => 0, after: () => () => {} }
    const s = sim({ later: () => {}, clock })
    const h = host({ kernel: core, clock, store: s.store, calls: s.calls })
    for (let at = 0; at < n; at++) {
      h.start(`s${at}`, waiting)
      void h.stop(`s${at}`)
    }
    const cost = await blocksRun(() => {
      for (let at = 0; at < 100; at++) void h.stop()
    }, HOST)
    h.close('done')
    return cost
  }
  const few = await costOfStops(300)
  const more = await costOfStops(1200)
  t.diagnostic(`300: ${few} blocks, 1200: ${more}, ${(more / few).toFixed(2)} times`)
  ok(few > 100, 'the count sees the work')
  ok(more / few < 1.5, `with four times as many waiting they cost ${(more / few).toFixed(2)} times as much`)
})

test('closing a host costs the same however many stops and drains have finished', async (t) => {
  const costOfClose = async (n) => {
    const clock = { now: () => 0, after: () => () => {} }
    const h = host({ kernel: core, clock, store: sim({ later: () => {}, clock }).store })
    for (let at = 0; at < n; at++) await Promise.all([h.stop('s'), h.stop(), h.drain('o')])
    return blocksRun(() => h.close('done'), HOST)
  }
  const few = await costOfClose(100)
  const more = await costOfClose(400)
  t.diagnostic(`100: ${few} blocks, 400: ${more}`)
  ok(few > 0, 'the count sees the work')
  ok(more / few < 1.5, 'nothing is kept of one that has finished')
})
