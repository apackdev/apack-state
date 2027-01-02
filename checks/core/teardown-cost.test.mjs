// What a deadline costs, by how often code runs and how many timers are set. One exit sets one timer whatever it gives
// back, and neither an exit nor a stop, whatever its limit, looks through what it has nothing to do with.
//
//   node --test checks/core/teardown-cost.test.mjs
import { deepStrictEqual as equal, ok } from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { sim } from '../../sim/index.ts'

const session = new Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })

const OURS = /\/(core|contract|host)\/[a-z-]+\.ts$/
/** How many times a block of the kernel or the host ran while `run` did. */
const blocksRun = async (run) => {
  await session.post('Profiler.takePreciseCoverage')
  await run()
  const { result } = await session.post('Profiler.takePreciseCoverage')
  let count = 0
  for (const { url, functions } of result)
    if (OURS.test(url)) for (const { ranges } of functions) for (const range of ranges) count += range.count
  return count
}
const settle = async () => {
  for (let i = 0; i < 3; i++) await turn()
}

const make = (t) => {
  const timers = { set: 0, open: 0 }
  const clock = {
    now: () => 0,
    after: (_ms, _run, purpose) => {
      if (purpose !== 'teardown') return () => {}
      timers.set++
      timers.open++
      return () => void timers.open--
    },
  }
  const { store } = sim({ clock, later() {} })
  const defects = []
  const h = host({ kernel: core, clock, store, outside: { defect: ({ message }) => defects.push(message) } })
  t.after(() => h.close('test ended'))
  return { h, timers, defects }
}

const nothing = () => {}
const quick = { acquire: () => ({}), release: nothing }
const slow = { acquire: () => ({}), release: () => new Promise(nothing) }
const holds = (many, one) =>
  define({ holds: Object.fromEntries(Array.from({ length: many }, (_, at) => [`h${at}`, one])) })

const flat = async (t, costOf) => {
  await costOf(1)
  const costs = []
  for (const n of [1, 100, 1000]) costs.push(await costOf(n))
  t.diagnostic(`1, 100 and 1000: ${costs.join(', ')} blocks`)
  ok(costs[0] > 20, 'the count sees the work')
  // One look at each of a thousand is a thousand blocks more or several
  ok(costs[2] - costs[0] < 700, `a thousand cost ${costs[2] - costs[0]} blocks more than one`)
}

for (const [what, one] of [
  ['hold something', quick],
  ['hold nothing', undefined],
])
  test(`a stop of one state costs the same however many others ${what}`, (t) =>
    flat(t, async (others) => {
      const { h, timers } = make(t)
      for (let at = 0; at < others; at++) h.start(`other ${at}`, one ? holds(1, one) : define({}))
      h.start('s', holds(1, quick))
      await settle()
      const set = timers.set
      const cost = await blocksRun(async () => {
        equal(await h.stop('s'), [])
        await settle()
      })
      equal([timers.set - set, timers.open], [1, 0])
      h.close('done')
      return cost
    }))

test('a stop costs the same however many others were told to end together and have not', (t) =>
  flat(t, async (others) => {
    const { h, timers } = make(t)
    for (let at = 0; at < others; at++) h.start(`other ${at}`, holds(1, slow), undefined, 'others')
    h.start('s', holds(1, quick))
    await settle()
    void h.drain('others')
    await settle()
    equal(timers.open, 1, 'they share one timer')
    const cost = await blocksRun(async () => {
      equal(await h.stop('s'), [])
      await settle()
    })
    equal(timers.open, 1)
    return cost
  }))

// A stop with less time than what is ending already has to find what of that it waits for, and nothing else
for (const [what, others] of [
  ['by a stop of its own', (h, ref) => void h.stop(ref)],
  ['each a little sooner than the last', (h, ref, at) => void h.stop(ref, { withinMs: 9_000 - at })],
])
  for (const way of ['stop', 'drain'])
    test(`a ${way} with a shorter limit costs the same however many others are ending, ${what}`, (t) =>
      flat(t, async (many) => {
        const { h, timers } = make(t)
        for (let at = 0; at < many; at++) h.start(`other ${at}`, holds(1, slow))
        h.start('s', holds(1, quick), undefined, 'mine')
        await settle()
        for (let at = 0; at < many; at++) others(h, `other ${at}`, at)
        await settle()
        const open = timers.open
        const cost = await blocksRun(async () => {
          equal(await (way === 'stop' ? h.stop('s', { withinMs: 5 }) : h.drain('mine', { withinMs: 5 })), [])
          await settle()
        })
        equal(timers.open, open)
        return cost
      }))

test('a shorter limit costs the same for each of what is ending that it is for, however many there are', async (t) => {
  for (const [what, many, begin] of [
    ['holds of one state', (n) => [['s', holds(n, slow)]], (h) => void h.stop('s')],
    [
      'states',
      (n) => Array.from({ length: n }, (_, at) => [`s${at}`, holds(1, slow)]),
      (h, n) => {
        for (let at = 0; at < n; at++) void h.stop(`s${at}`)
      },
    ],
  ]) {
    const costs = []
    for (const n of [100, 100, 1000]) {
      const { h, timers } = make(t)
      for (const [ref, def] of many(n)) h.start(ref, def)
      await settle()
      begin(h, n)
      await settle()
      const cost = await blocksRun(async () => {
        void h.stop(undefined, { withinMs: 5_000 })
        await settle()
      })
      equal(timers.open, 1, 'they have one deadline again, and one timer')
      costs.push(cost / n)
    }
    t.diagnostic(`${what}, of 100 and 1000: ${costs[1].toFixed(1)} and ${costs[2].toFixed(1)} blocks each`)
    ok(costs[2] < costs[1] * 1.3)
  }
})

test('what one exit gives back shares one timer, and what gives back nothing sets none', async (t) => {
  const { h, timers } = make(t)
  h.start('s', holds(500, slow))
  h.start('t', holds(500, quick))
  h.start('u', define({ on: { GO: () => ({}) } }))
  await settle()
  await h.send('u', { type: 'GO' })
  await h.stop('u')
  equal(timers, { set: 0, open: 0 })
  equal(await h.stop('t'), [])
  equal(timers, { set: 1, open: 0 })
  void h.stop('s')
  await settle()
  equal(timers, { set: 2, open: 1 })
})

test('each of what an exit gives back costs the same however many there are', async (t) => {
  const costs = []
  for (const many of [100, 100, 1000]) {
    const { h } = make(t)
    h.start('s', holds(many, quick))
    await settle()
    const cost = await blocksRun(async () => {
      equal(await h.stop('s'), [])
      await settle()
    })
    costs.push(cost / many)
  }
  t.diagnostic(`of 100 and 1000: ${costs[1].toFixed(1)} and ${costs[2].toFixed(1)} blocks each`)
  ok(costs[2] < costs[1] * 1.3)
})

test('work of a state deep under others is not counted anew under each of them, where something is owed there already', async (t) => {
  const costOf = async (deep) => {
    let state = define({ holds: { h: quick }, answers: { DO: { work: () => 1 } } })
    for (let at = 0; at < deep; at++) {
      const under = state
      state = define({
        data: { kids: ['x'] },
        starts: { k: { from: ['kids'], each: ({ kids }) => kids, state: under } },
      })
    }
    const { h } = make(t)
    h.start('s', state)
    await settle()
    const ref = `s${'/k/x'.repeat(deep)}`
    equal(await h.ask(ref, 'DO').outcome, { ok: true, value: 1 })
    return blocksRun(async () => {
      await h.ask(ref, 'DO').outcome
      await settle()
    })
  }
  await costOf(1)
  const costs = []
  for (const deep of [1, 10, 40]) costs.push(await costOf(deep))
  t.diagnostic(`1, 10 and 40 deep: ${costs.join(', ')} blocks`)
  // The step takes about 20 blocks for each state on the way, and keeping what is owed under each anew would take 60
  const each = (costs[2] - costs[0]) / 39
  ok(each < 40, `each state on the way costs ${each} blocks`)
})

/** How many fields and entries a step made: all that the configuration after it reaches and the one before does not. */
const madeBy = (before, after) => {
  const known = new Set()
  const reach = (from) => {
    let made = 0
    const todo = [from]
    while (todo.length > 0) {
      const value = todo.pop()
      if (value === null || typeof value !== 'object' || known.has(value)) continue
      known.add(value)
      const inside = Reflect.ownKeys(value).map((key) => value[key])
      made += inside.length
      for (const one of inside) todo.push(one)
    }
    return made
  }
  reach(before)
  return reach(after)
}

// The blocks above do not see how long a list is that one of them copies
test('one more release that fails makes a stop keep as much anew however many failed before it, and each is listed', (t) => {
  const costOf = (many) => {
    let config = core.create()
    const step = (input) => {
      const stepped = core.step(config, { ...input, at: 0 })
      const made = madeBy(config, stepped.config)
      ;({ config } = stepped)
      return { made, outputs: stepped.outputs }
    }
    const ids = step({ kind: 'start', ref: 's', state: holds(many + 2, quick) }).outputs.flatMap((output) =>
      output.kind === 'acquire' ? [output.hold] : [],
    )
    for (const hold of ids) step({ kind: 'acquired', hold, outcome: { ok: true } })
    step({ kind: 'stop', ref: 's', request: 1 })
    const outcome = { ok: false, failure: { kind: 'failed', message: 'no' } }
    const last = ids.pop()
    let made
    for (const hold of ids) ({ made } = step({ kind: 'released', hold, outcome }))
    const { gaveUp } = step({ kind: 'released', hold: last, outcome }).outputs.find(({ kind }) => kind === 'stopped')
    equal(
      gaveUp,
      [...ids, last].map((hold, at) => `s's hold h${at} (generation ${hold}), not confirmed given back`),
    )
    return made
  }
  const costs = [1, 100, 2000].map(costOf)
  t.diagnostic(`1, 100 and 2000: ${costs.join(', ')} fields`)
  ok(costs[2] - costs[0] < 1000, `after two thousand it makes ${costs[2] - costs[0]} more than after one`)
})
