// What work may borrow is decided where its input is, by two kernels that keep it in unlike ways. Here programs drawn
// from a seed edit, move, raise, call, ask, poll and fail in one step or over several, and every launch has to be
// bound alike. A binding is never worked out by running a selector, so those are counted with work and without.
import { deepStrictEqual as equal, ok } from 'node:assert'
import { test } from 'node:test'
import { bench, of } from '../../conformance/bench.ts'
import { answered, define, prepared } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { readBindings } from './bindings.mjs'

const NAMES = ['whole', 'half', 'both', 'secret', 'inner', 'broken', 'nothing']
const CALLS = ['bare', 'chosen', 'unpacked', 'keyed', 'inside']

/** Does what a script says, and gives the change it asks for. What it names that is not there throws, as it should. */
const act = (script, scope, tries = false) => {
  for (const name of script.calls ?? []) {
    const call = () => (name === 'keyed' ? scope.call(name, 1, script.key ?? 'k') : scope.call(name, 1))
    if (name !== 'inside' || scope.at === 'one' || tries) call()
  }
  if (script.reload) scope.reload('polled')
  for (const next of script.raise ?? []) scope.raise({ type: 'DO', script: next })
  if (script.throws) throw new Error('thrown')
  if (!script.set && !script.at) return undefined
  return { ...(script.at && { at: script.at }), ...(script.set && { data: script.set }) }
}

const none = () => {}
const program = (selected) => {
  const hold = (name, args, more = {}) => ({
    acquire: none,
    release: none,
    failed: none,
    args: (data) => (selected(name), args(data)),
    ...more,
  })
  const follow = (name, from, args, more = {}) => hold(name, args, { from, ...more })
  const refuses = (value) => {
    if (value === 3) throw new Error('no such selection')
    return value
  }
  const work = none
  return define({
    data: { a: 0, b: 0 },
    initial: 'one',
    holds: {
      whole: hold('whole', ({ a }) => a),
      // Two values of its field in a row select the same
      half: follow('half', ['a'], ({ a }) => refuses(a) >> 1),
      both: follow('both', ['a', 'b'], ({ a, b }) => [a, b], { update: none }),
      secret: hold('secret', ({ a }) => a, { private: true }),
    },
    run: { args: ({ a }) => a, work, done: (_outcome, scope) => act({ calls: ['bare'] }, scope) },
    calls: {
      bare: { kind: 'single', whenPending: 'restart', work, done: none },
      chosen: { kind: 'many', concurrency: 1, args: (input, { a }) => [input, refuses(a)], work, done: none },
      unpacked: { kind: 'many', concurrency: 1, bare: true, args: (input) => [input], work, done: none },
      keyed: { kind: 'each', args: (_input, { b }) => b, work, done: none },
    },
    loads: {
      polled: { from: ['a'], every: 5, args: ({ a }) => a >> 1, work, done: none },
      each: {
        from: ['b'],
        each: ({ b }) => ['x', 'y'].slice(0, b),
        args: (key) => key,
        concurrency: 1,
        work,
        done: none,
      },
    },
    answers: {
      Plain: { work },
      Prepared: {
        prepare: ({ script }, scope) => {
          if (script.answers) return answered(1, act(script, scope))
          const next = act(script, scope)
          return next ? prepared(scope.data.a, next) : scope.data.a
        },
        work,
        done: () => 1,
      },
    },
    on: { DO: ({ script }, scope) => act(script, scope) },
    states: {
      one: {
        data: { c: 0 },
        holds: { inner: follow('inner', ['a', 'c'], ({ a, c }) => [a >> 1, c]) },
        run: { args: ({ c }) => c, work, done: none },
        calls: { inside: { kind: 'single', whenPending: 'restart', work, done: none } },
        exit: ({ call }) => call('bare', 2),
      },
      two: {
        data: { d: 0 },
        holds: {
          inner: follow('inner', ['b'], ({ b }) => refuses(b), { update: none }),
          broken: hold('broken', () => {
            throw new Error('never')
          }),
        },
        setup: ({ data, call }) => {
          call('unpacked', 3)
          return data.b === 2 ? { data: { a: 1 } } : undefined
        },
        write: { args: ({ d }) => d, work, done: () => ({ at: 'one' }) },
      },
    },
  })
}

const OK = { ok: true }
const NO = { ok: false, failure: { kind: 'failed', message: 'adapter failed' } }

const drawn = (seed) => {
  let word = seed
  return (n) => ((word = (Math.imul(word, 1664525) + 1013904223) >>> 0) >>> 8) % n
}

/** A script, which may raise others: what is set and set back within one step is most of what there is to get wrong. */
const script = (draw, depth = 0) => ({
  ...(draw(4) > 0 && { set: { [['a', 'a', 'b'][draw(3)]]: draw(4) } }),
  ...(draw(2) === 0 && { calls: Array.from({ length: 1 + draw(2) }, () => CALLS[draw(CALLS.length)]) }),
  ...(draw(7) === 0 && { at: ['one', 'two'][draw(2)] }),
  ...(draw(12) === 0 && { reload: true }),
  ...(draw(12) === 0 && { throws: true }),
  ...(draw(8) === 0 && { answers: true }),
  key: ['x', 'y'][draw(2)],
  ...(depth < 3 && draw(2) === 0 && { raise: Array.from({ length: 1 + draw(2) }, () => script(draw, depth + 1)) }),
})

const SEQUENCES = Number(process.env.SEQUENCES ?? 1500)
const FIRST = Number(process.env.SEED ?? 1)

// holds: held.borrow-target
test(`both kernels bind every launch alike over ${SEQUENCES} programs drawn from a seed`, () => {
  const met = { launches: 0, superseded: 0, later: 0, older: 0, halted: 0, answers: 0, polls: 0 }
  for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
    const draw = drawn(seed)
    const limits = draw(4) === 0 ? { budget: 1 + draw(4) } : draw(12) === 0 ? { steps: 4 + draw(10) } : {}
    const sides = [core, reference].map((kernel) => {
      const selections = []
      return { b: bench(kernel, { limits }), selections, state: program((name) => selections.push(name)) }
    })
    const owed = new Map()
    const polled = new Set()
    const revisions = new Map()
    const take = (make, turn) => {
      const [ours, theirs] = sides.map((side) => {
        const input = make(side)
        const before = side.b.config
        const outputs = readBindings(side.b.kernel, side.b.step(input), NAMES)
        return { outputs, same: before === side.b.config, input }
      })
      const where = `seed ${seed}, turn ${turn}, ${JSON.stringify({ ...ours.input, state: undefined })}`
      equal(ours.outputs, theirs.outputs, where)
      equal(ours.same, theirs.same, `one gave back the configuration it was given: ${where}`)
      equal(sides[0].selections, sides[1].selections, `what was selected differs: ${where}`)
      equal(core.idle(sides[0].b.config), reference.idle(sides[1].b.config), where)
      equal(core.snapshot(sides[0].b.config), reference.snapshot(sides[1].b.config), where)
      const { outputs } = ours
      for (const { slot, revision } of of(outputs, 'availability')) revisions.set(slot, revision)
      for (const launch of of(outputs, 'launch')) {
        met.launches++
        if (launch.asked) met.answers++
        const bound = Object.fromEntries(launch.borrows ?? [])
        equal([bound.secret, bound.nothing], [undefined, undefined], where)
        for (const one of Object.values(bound)) {
          if (!one) continue
          equal(Object.keys(one).toSorted(), ['frozen', 'revision', 'slot'], `no more is kept of a binding: ${where}`)
          ok(one.frozen, `a binding is final once its step is: ${where}`)
          if (one.revision === 0) met.superseded++
          else if (one.revision > 1) met.later++
          const now = revisions.get(one.slot)
          if (now !== undefined && one.revision > 0 && one.revision < now) met.older++
          ok(now === undefined || one.revision <= now, `bound to what is not selected yet: ${where}`)
        }
      }
      if (of(outputs, 'log')[0]?.step.status === 'halted') met.halted++
      for (const output of outputs) {
        if (output.kind === 'launch') owed.set(output.work, { kind: 'settled', work: output.work })
        if (output.kind === 'acquire') owed.set(output.hold, { kind: 'acquired', hold: output.hold })
        if (output.kind === 'release') owed.set(output.hold, { kind: 'released', hold: output.hold })
        if (output.kind === 'update')
          owed.set(output.operation, { kind: 'updated', hold: output.hold, operation: output.operation })
        if (output.kind === 'timer') {
          owed.set(output.timer, { kind: 'expired', timer: output.timer })
          polled.add(output.timer)
        }
        if (output.kind === 'untimer') owed.delete(output.timer)
      }
    }
    take(({ state }) => ({ kind: 'start', ref: 's', state }), 0)
    for (let turn = 1; turn <= 24; turn++) {
      const what = draw(10)
      if (what < 4) {
        const event = { type: 'DO', script: script(draw) }
        take(() => ({ kind: 'event', to: 's', event }), turn)
      } else if (what < 5) {
        const args = { script: script(draw) }
        const name = ['Plain', 'Prepared', 'Prepared'][draw(3)]
        take(() => ({ kind: 'ask', to: 's', name, from: `q${turn}`, args }), turn)
      } else if (owed.size > 0) {
        const [id, back] = [...owed][draw(owed.size)]
        owed.delete(id)
        if (polled.has(id)) met.polls++
        const outcome = draw(6) === 0 ? NO : OK
        const odd = draw(14)
        const more =
          back.kind === 'acquired' || back.kind === 'updated'
            ? { ...(odd === 0 && { retire: true }), ...(odd === 1 && { skipped: true }) }
            : back.kind === 'released' && odd === 0
              ? { unconfirmed: true }
              : {}
        take(() => (back.kind === 'expired' ? back : { ...back, outcome, ...more }), turn)
      }
    }
    take(() => ({ kind: 'stop' }), 25)
    for (let turn = 26; owed.size > 0; turn++) {
      ok(turn < 200, `seed ${seed} did not drain`)
      const [id, back] = [...owed][0]
      owed.delete(id)
      take(() => (back.kind === 'expired' ? back : { ...back, outcome: OK }), turn)
    }
    for (const { b } of sides) ok(b.kernel.idle(b.config), `seed ${seed} still owes something`)
  }
  for (const [what, count] of Object.entries(met)) ok(count > SEQUENCES / 20, `only ${count} ${what} were met`)
})
