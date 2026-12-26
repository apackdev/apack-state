// One wide or deep program on one kernel, run by `wide.test.mjs` in a process of its own with a small stack. It says as JSON
// how many a call could still be spread over and how many of what it made came out.
import { define, given } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

const kernel = { core, reference }[process.argv[2]]

/** The most a call takes as arguments here, to within a hundred. */
const spread = () => {
  let [takes, throws] = [1, 1_000_000]
  while (throws - takes > 100) {
    const middle = (takes + throws) >> 1
    try {
      ;[].push(...Array(middle).fill(0))
      takes = middle
    } catch {
      throws = middle
    }
  }
  return takes
}
const limit = spread()
const many = Math.ceil(limit * 1.15)

/** How many asks deep a chain is, each made by the work of the one before: more than calls fit on the stack here. */
const links = 1_000

let config = kernel.create({ limits: { keep: many, budget: many * 2, asks: links } })
let at = 0
const step = (input) => {
  const stepped = kernel.step(config, { ...input, at: ++at })
  config = stepped.config
  const defect = stepped.outputs.find((output) => output.kind === 'defect')
  if (defect !== undefined) throw new Error(defect.message)
  return stepped.outputs
}
const times = (input) => {
  for (let n = 0; n < many; n++) step(input(n))
}
const work = () => {}

/** How many states deep a tree is, each started by the one above it: far more than calls fit on the stack here. */
const levels = 600

/** Grows a tree that deep and ends it by `end`. It gives how many were stopped, where the deepest went first. */
const deep = (end) => {
  const link = { data: { below: given }, on: { SHRINK: () => ({ data: { below: 0 } }) } }
  const args = ({ below }) => (below > 0 ? { below: below - 1 } : null)
  link.starts = { x: { from: ['below'], args, state: link } }
  step({ kind: 'start', ref: 's', owner: 'o', state: define(link), given: { below: levels } })
  const { handled } = step(end).find((output) => output.kind === 'log').step
  const depths = handled.filter((one) => one.kind === 'stop').map((one) => one.ref.split('/').length)
  if (depths.some((depth, at) => at > 0 && depth >= depths[at - 1]))
    throw new Error('one was stopped before what it started')
  return depths.length
}

/** Asks that far, each by the work of the one before, and ends the first by `end`. It gives how many were told to end. */
const chain = (end) => {
  step({ kind: 'start', ref: 's', state: define({ answers: { SLOW: { work } } }) })
  const works = []
  for (let n = 0; n < links; n++) {
    const by = n === 0 ? {} : { by: works[n - 1] }
    const asked = step({ kind: 'ask', to: 's', name: 'SLOW', from: `q${n}`, args: {}, ...by })
    works.push(asked.find((output) => output.kind === 'launch').work)
  }
  return step(end(works[0])).filter((output) => output.kind === 'abort').length
}

const programs = {
  /** Work that lands gives up what it asked, and so what was asked for that in turn, to the end. */
  landed: () => 1 + chain((work) => ({ kind: 'landed', work })),
  /** So does an asker that leaves. */
  gone: () => chain(() => ({ kind: 'asker-gone', from: 'q0' })),
  /** So does a stop of what answers them. */
  stopped: () => chain(() => ({ kind: 'stop', ref: 's' })),
  /** A stop takes down the state it names and all that was started under it. */
  stop: () => deep({ kind: 'stop', ref: 's' }),
  /** So does a drain of its owner. */
  drain: () => deep({ kind: 'drain', owner: 'o' }),
  /** And so does a state that no longer asks for what it started, which goes on itself. */
  unstart: () => 1 + deep({ kind: 'event', to: 's', event: { type: 'SHRINK' } }),
  /** What a state postponed is handled in one step, once it moves. */
  kept: () => {
    const state = define({
      data: {},
      initial: 'shut',
      states: { shut: { postpones: ['X'], on: { OPEN: () => ({ at: 'open' }) } }, open: { on: { X: () => {} } } },
    })
    step({ kind: 'start', ref: 's', state })
    times(() => ({ kind: 'event', to: 's', event: { type: 'X' } }))
    const outputs = step({ kind: 'event', to: 's', event: { type: 'OPEN' } })
    return outputs.find((output) => output.kind === 'log').step.handled.filter((one) => one.name === 'X').length
  },
  /** Drains that wait for one hold all finish in the step it is released in. */
  drains: () => {
    const state = define({ data: {}, holds: { h: { acquire: () => 1, release: () => {} } } })
    const started = step({ kind: 'start', ref: 's', owner: 'o', state })
    const { hold } = started.find((output) => output.kind === 'acquire')
    times(() => ({ kind: 'drain', owner: 'o' }))
    step({ kind: 'acquired', hold, outcome: { ok: true, value: 1 } })
    const outputs = step({ kind: 'released', hold, outcome: { ok: true, value: undefined } })
    return outputs.filter((output) => output.kind === 'drained').length
  },
  /** Every step a gate held leaves once the store has them all. */
  gate: () => {
    let gate = kernel.gate.create({ watermark: true })
    const tell = (input) => {
      const told = kernel.gate.step(gate, input)
      gate = told.gate
      return told.outputs
    }
    for (let commit = 1; commit <= many; commit++) tell({ kind: 'committed', commit, config, outputs: [] })
    return tell({ kind: 'durable', upTo: many }).filter((output) => output.kind === 'go').length
  },
  /** A child gives up everything it had in flight when what started it is stopped. */
  gaveUp: () => {
    const child = define({ data: {}, answers: { SLOW: { work } } })
    const state = define({ data: {}, starts: { kid: { state: child } } })
    step({ kind: 'start', ref: 's', state })
    times((n) => ({ kind: 'ask', to: 's/kid', name: 'SLOW', from: `q${n}`, args: {} }))
    return step({ kind: 'stop', ref: 's' }).filter((output) => output.kind === 'abort').length
  },
}

const got = (() => {
  try {
    return programs[process.argv[3]]()
  } catch (error) {
    return String(error)
  }
})()
console.log(JSON.stringify({ limit, many, levels, links, got }))
