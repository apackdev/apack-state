// The ledger counts declarations by syntax tree. Check separately that each named case uses the form it declares.
import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { define, FORWARD_WORK } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { entityOpening } from '../../exemplars/entity-opening.ts'
import { host } from '../../exemplars/host.ts'
import { exemplars } from '../../exemplars/index.ts'
import { reference } from '../../reference/index.ts'
import { FORMS } from '../../tools/forms.mjs'

const mapTable = (table, visit) => Object.fromEntries(Object.entries(table).map(([key, entry]) => [key, visit(entry)]))

// Step logs group on and internal as events. Launches likewise share a kind across work forms.
// Mark the actual callbacks, preserving each state's original data, arguments, and results.
const observe = (def, used) => {
  const mark =
    (name, fn) =>
    (...args) => {
      used.add(name)
      return fn(...args)
    }
  const work = (name, entry) => ({ ...entry, work: mark(name, entry.work) })
  const copy = { ...def }
  for (const name of ['on', 'internal']) if (def[name]) copy[name] = mapTable(def[name], (fn) => mark(name, fn))
  for (const name of ['run', 'write']) if (def[name]) copy[name] = work(name, def[name])
  for (const name of ['loads', 'calls']) if (def[name]) copy[name] = mapTable(def[name], (entry) => work(name, entry))
  if (def.setup) copy.setup = mark('entered', def.setup)
  if (def.states) copy.states = mapTable(def.states, (child) => observe(child, used))
  if (def.starts) copy.starts = mapTable(def.starts, (entry) => ({ ...entry, state: observe(entry.state, used) }))
  return copy
}

const checkForms = async (kernel, run, expected) => {
  const used = new Set()
  await run({
    ...kernel,
    step(config, input, unit) {
      const next = input.kind === 'start' ? { ...input, state: define(observe(input.state, used)) } : input
      const step = kernel.step(config, next, unit)
      for (const output of step.outputs) {
        if (output.kind === 'trace' && output.about === 'kept') used.add('postpones')
        if (output.kind === 'launch' && output.fn === FORWARD_WORK) used.add('forward')
        if (output.kind === 'acquire') used.add('holds')
        if (output.kind !== 'log') continue
        for (const handled of output.step.handled) {
          if (handled.outcome !== 'ok') continue
          if (handled.kind === 'start' && (input.kind !== 'start' || handled.ref !== input.ref)) used.add('starts')
          if (handled.kind === 'exit') used.add('exit')
          if (handled.kind === 'ask') used.add('answers')
          if (handled.kind === 'expired') used.add('arms')
          if (handled.kind === 'updated') used.add('follows')
        }
      }
      return step
    },
  })
  for (const name of expected) ok(used.has(name), `form '${name}' did not execute in its named exemplar`)
}

for (const [label, kernel] of [
  ['reference', reference],
  ['core', core],
]) {
  const cases = new Map()
  for (const [name, row] of Object.entries(FORMS)) {
    if (!cases.has(row.case)) cases.set(row.case, [])
    cases.get(row.case).push(name)
  }
  for (const [name, expected] of cases) {
    test(`${label} executes ${expected.join(', ')} in ${name}`, async () => {
      const example = exemplars.find((candidate) => candidate.name === name)
      ok(example, `missing case for ${expected.join(', ')}`)
      await checkForms(kernel, example.run, expected)
    })
  }

  test(`${label} refuses an unused exit even when the case constructs its state`, async () => {
    const run = (observed) => {
      const unused = state()({
        exit() {
          throw new Error('never started')
        },
      })
      void unused
      const h = host(observed)
      h.start('s', state()({ initial: 'active', states: { active: {}, unused: { exit() {} } } }))
      h.stop('s')
    }
    await rejects(checkForms(kernel, run, ['exit']), /form 'exit' did not execute/)
  })

  test(`${label} aborts the entity check when its request is cancelled`, async () => {
    const check = Promise.withResolvers()
    let signal
    const opener = entityOpening({
      entityExists: (_id, given) => {
        signal = given
        return check.promise
      },
      catalogStatus: () => 'ready',
      selectDestination: () => ({ status: 'declared', destination: { featureRef: 'notes', packId: 'pack' } }),
      bindingFor: () => undefined,
      isEligible: () => true,
      isConnected: () => true,
      hasSurface: () => true,
    })
    const h = host(kernel)
    const finished = []
    h.start(
      'shell',
      state()({
        starts: (start) => ({ opener: start({ state: opener }) }),
        internal: { ENTITY_OPEN_FINISHED: ({ token }) => void finished.push(token) },
      }),
    )
    h.send('shell/opener', { type: 'OPEN_ENTITY', id: 'note-1', token: 'request' })
    await h.turn()
    equal(signal?.aborted, false)
    h.send('shell/opener', { type: 'CANCEL' })
    equal(signal.aborted, true)
    check.resolve(true)
    await h.settled()
    equal(h.read('shell/opener').at, 'idle')
    equal(finished, ['request'])
    equal(h.defects(), [])
  })
}
