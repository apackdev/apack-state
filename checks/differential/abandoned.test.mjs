// What a host gives up on, on programs drawn from a seed: both kernels say the same of it, whatever else is under way,
// and what they say adds up. Every stop and every drain that waited for something given up on lists it once, no other
// does, and all of them end.
import { deepStrictEqual as equal, ok } from 'node:assert'
import { test } from 'node:test'
import { bench, of } from '../../conformance/bench.ts'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

const nothing = () => {}
const SEEDS = Number(process.env.SEQUENCES ?? 600)
const FIRST = Number(process.env.SEED ?? 1)
const failure = { kind: 'failed', message: 'no' }
const unsure = { ...failure, error: { code: 'HOLD_RELEASE_UNCONFIRMED' } }

const changing = (name, more) => ({
  acquire: nothing,
  release: nothing,
  from: [name],
  args: (data) => data[name],
  ...more,
})
const kid = define({
  data: { a: 0 },
  run: { work: nothing },
  holds: { k: changing('a', { update: nothing }) },
  on: { SET: (event) => ({ data: { [event.name]: event.value } }) },
})
const state = define({
  data: { a: 0, b: 0, c: 0, kids: ['x'] },
  run: { work: nothing },
  answers: { SAVE: { work: nothing } },
  holds: {
    a: changing('a', { update: nothing, failed: nothing }),
    b: changing('b', { failed: () => ({ data: { c: 9 } }) }),
    c: changing('c', { update: nothing }),
    d: { acquire: nothing, release: nothing },
    e: { acquire: nothing, release: nothing, private: true },
  },
  starts: { kid: { from: ['kids'], each: (data) => data.kids, state: kid } },
  on: {
    SET: (event) => ({ data: { [event.name]: event.value } }),
    KIDS: (event) => ({ data: { kids: event.kids } }),
  },
})

// holds: held.abandonment-visible
// holds: held.confirmed-handoff
// holds: drain.waits-for-everything
test('both kernels agree on what is given up on, and each wait lists what it waited for that was, once', () => {
  let abandoned = 0
  let finished = 0
  const phases = new Set()
  for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
    let word = seed
    const draw = (n) => ((word = (Math.imul(word, 1664525) + 1013904223) >>> 0) >>> 8) % n
    const pick = (list) => list[draw(list.length)]
    const limits = seed % 7 === 0 ? { steps: 10 + draw(20) } : {}
    const pair = [bench(core, { limits }), bench(reference, { limits })]
    /** What is under way, by its number: how it can end, and by which operation. */
    const flight = new Map()
    const ids = new Set()
    /** Each stop and each drain not finished, with what it is to list of what was given up on. */
    const waits = new Map()
    let requests = 0
    const step = (input) => {
      const replay = `SEED=${seed}, ${JSON.stringify(input)}`
      const covering = [...waits.keys()].filter((request) => {
        const [one, other] = pair.map((b) => b.kernel.awaited(b.config, request))
        equal(one, other, `${replay}: what is waited for`)
        for (const id of one) ok(core.owed(pair[0].config, id)?.ending, `${replay}: ${id} was told to end`)
        return one.includes(input.id ?? input.hold)
      })
      // What each would wait for if it was taken now, and does once it is
      const would = [{}, { ref: 's' }, { ref: 't' }, { ref: 's/kid/x' }, { owner: 'one' }, { owner: 'two' }].map(
        (of) => {
          const [one, other] = pair.map((b) => b.kernel.awaited(b.config, of))
          equal(one, other, `${replay}: what ${JSON.stringify(of)} would wait for`)
          return [JSON.stringify(of), one]
        },
      )
      const asked = input.kind === 'drain' ? { owner: input.owner } : input.kind === 'stop' && { ref: input.ref }
      // What work may borrow is each kernel's own to read
      const [outputs, others] = pair.map((b) => b.step(input).map((output) => ({ ...output, borrows: undefined })))
      equal(outputs, others, replay)
      equal(core.idle(pair[0].config), reference.idle(pair[1].config), replay)
      const before = asked && new Map(would).get(JSON.stringify(asked))
      if (before && !of(outputs, 'halt').length) {
        const still = before.filter((id) => core.owed(pair[0].config, id))
        equal(core.awaited(pair[0].config, input.request), still, `${replay}: as it was to`)
      }
      const lost = of(outputs, 'defect').find(({ message }) => message.includes('gave up on'))
      if (input.kind === 'abandoned' && lost) {
        abandoned++
        phases.add(/gave up on (its|\w+)/.exec(lost.message)[1])
        flight.delete(input.id)
        for (const request of covering) waits.get(request).push(input.id)
      }
      for (const out of outputs) {
        if (out.kind === 'launch') flight.set(out.work, { kind: 'settled', work: out.work })
        if (out.kind === 'acquire') flight.set(out.hold, { kind: 'acquired', hold: out.hold })
        if (out.kind === 'release') flight.set(out.hold, { kind: 'released', hold: out.hold })
        if (out.kind === 'update') flight.set(out.hold, { kind: 'updated', hold: out.hold, operation: out.operation })
        const id = out.work ?? out.hold
        if (id !== undefined) ids.add(id)
        if (out.kind !== 'stopped' && out.kind !== 'drained') continue
        const listed = out.gaveUp.flatMap(
          (line) => /\((?:work|generation) (\d+)\)/.exec(line)?.slice(1).map(Number) ?? [],
        )
        equal(new Set(listed).size, listed.length, `${replay}: nothing is listed twice`)
        for (const one of waits.get(out.request) ?? [])
          ok(listed.includes(one), `${replay}: ${out.request} waited for ${one}, which was given up on`)
        waits.delete(out.request)
        finished++
      }
      for (const id of ids) {
        const [one, other] = pair.map((b) => b.kernel.owed(b.config, id))
        equal(one, other, `${replay}: what is owed as ${id}`)
      }
    }
    const start = (ref, owner) => step({ kind: 'start', ref, state, ...(owner && { owner }) })
    const land = (id) => {
      const how = flight.get(id)
      flight.delete(id)
      const roll = draw(8)
      const outcome =
        roll === 0
          ? { ok: false, failure }
          : roll === 1 && how.kind !== 'settled'
            ? { ok: false, failure: unsure }
            : { ok: true, value: undefined }
      step({ ...how, outcome })
    }
    start('s', 'one')
    start('t', 'two')
    for (let turn = 0; turn < 40; turn++) {
      const roll = draw(20)
      const known = [...ids]
      if (roll < 6)
        step({
          kind: 'event',
          to: pick(['s', 't', 's/kid/x']),
          event: { type: 'SET', name: pick('abc'), value: draw(4) },
        })
      else if (roll < 7)
        step({ kind: 'event', to: pick(['s', 't']), event: { type: 'KIDS', kids: pick([[], ['x'], ['x', 'y']]) } })
      else if (roll < 8) step({ kind: 'ask', to: pick(['s', 't']), name: 'SAVE', args: {}, from: `asker ${turn}` })
      else if (roll < 9) start(pick(['s', 't']), pick(['one', 'two', undefined]))
      else if (roll < 11) {
        const request = ++requests
        waits.set(request, [])
        if (draw(3) === 0) step({ kind: 'drain', owner: pick(['one', 'two']), request })
        else step({ kind: 'stop', request, ...pick([{}, { ref: 's' }, { ref: 't' }]) })
      } else if (roll < 16 && flight.size > 0) land(pick([...flight.keys()]))
      else {
        // Of anything ever under way, whether it was told to end or not
        const id = pick(known)
        const operation = flight.get(id)?.operation
        step({ kind: 'abandoned', id, why: 'late', ...(operation && draw(9) > 0 ? { operation } : {}) })
      }
    }
    const request = ++requests
    waits.set(request, [])
    step({ kind: 'stop', request })
    while (flight.size > 0) {
      const id = pick([...flight.keys()])
      if (draw(2) === 0) land(id)
      else {
        const { operation } = flight.get(id)
        step({ kind: 'abandoned', id, why: 'late', ...(operation && { operation }) })
      }
    }
    equal([waits.size, core.idle(pair[0].config)], [0, true], `SEED=${seed}: everything that waited has ended`)
  }
  equal([...phases].sort(), ['acquiring', 'its', 'releasing', 'updating'], 'every phase was given up on')
  ok(abandoned > SEEDS && finished > SEEDS, `${abandoned} given up on under ${finished} waits`)
})
