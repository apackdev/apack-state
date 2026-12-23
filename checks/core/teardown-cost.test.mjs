// What a deadline costs, by how often code runs and how many timers are set. One exit sets one timer whatever it gives
// back, and neither an exit nor a stop looks through what it has nothing to do with.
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
  ok(costs[2] - costs[0] < 400, `a thousand cost ${costs[2] - costs[0]} blocks more than one`)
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
