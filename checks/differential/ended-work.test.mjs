// What work may still do once a step has ended it, tried from every place where a host calls out. Work can keep its
// scope, and a clock, a log, a peer, a listener or an adapter can call in, so each of them can be handed what it kept.
//
// What it may is one table, and every place has to give the same answer. A place that no way of ending reached is a
// mistake here, and is said to be.
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { define, prepared } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'

const nothing = () => {}
const never = () => new Promise(nothing)
const enough = async () => {
  for (let i = 0; i < 6; i++) await turn()
}

/** What it does by the scope it kept, and what came of that where it was let. */
const DEEDS = {
  'asks a peer': (scope) => scope.ask({ peer: 'far' }, 'LATE', {}),
  'asks a state': (scope) => scope.ask('t', 'LATE', {}),
  borrows: (scope) => scope.use('pool', () => 'borrowed'),
  'reports progress': (scope) => scope.progress('late'),
}
const MAY_ASK = ['asks a peer', 'asks a state']

/** How it ends, and what it may do from then on: where `left` says so, from when its state is no longer there. */
const ENDS = {
  'its state is stopped': { end: (h) => void h.stop('s', { withinMs: 10 }), left: true, may: [] },
  'its state is stopped, and it answers': {
    by: 'DROPPED',
    end: (h) => void h.stop('s', { withinMs: 10 }),
    left: true,
    may: [],
  },
  'its state is left': { end: (h) => void h.send('s', { type: 'OUT' }), left: true, may: [] },
  'who asked has gone': { by: 'DROPPED', end: (_h, asked) => asked.gone(), may: [] },
  'who asked has gone, and a done waits': { by: 'KEPT', end: (_h, asked) => asked.gone(), may: MAY_ASK },
  'the system is closed': { end: (h) => h.close('enough'), may: [] },
}
/** Every place where a host calls out, by what calls it. */
const PLACES = [
  'the clock is read',
  'a timer is set',
  'a timer is taken back',
  'the log is told',
  'a peer is told that whoever asked has gone',
  'its own signal aborts',
  'the signal of other work aborts',
  'an instance is told that it retires',
  'a release is called',
  'a subscriber is told',
  // By itself, once all that is over
  'nobody',
]

const systems = { core, reference }
const reached = Object.fromEntries(Object.keys(systems).map((name) => [name, new Set()]))

/** Ends the work, and has it do `deed` the first time that the host calls out at `place` after that. */
const run = async (kernel, { by, end, left = false }, deed, place) => {
  let scope
  let ending = false
  let did = false
  let gave
  let taken = 0
  let reported = 0
  const sent = []
  const handled = []
  const faults = []
  const at = (where) => {
    // A stop reads the clock for its own limit before it stops anything
    if (where !== place || !ending || did || (left && h.read('s')?.at === 'in')) return
    did = true
    gave = Promise.resolve(DEEDS[deed](scope)).then(
      (value) => value,
      (error) => error.code,
    )
  }
  const clock = manualClock()
  const h = host({
    kernel: {
      ...kernel,
      step: (config, input, ...more) => {
        if (input.kind === 'progress') reported++
        return kernel.step(config, input, ...more)
      },
    },
    store: {
      watermark: false,
      step: (take) => (take((unit) => unit()), { kind: 'committed', commit: ++taken }),
      committed: () => taken,
      durable: () => taken,
      watch: () => nothing,
    },
    clock: {
      ...clock,
      elapsed: () => (at('the clock is read'), clock.now()),
      after: (ms, fire) => {
        at('a timer is set')
        const cancel = clock.after(ms, fire)
        return () => (at('a timer is taken back'), cancel())
      },
    },
    onFault: (error) => faults.push(error),
    outside: {
      log: () => at('the log is told'),
      ask: (_peer, what) => (sent.push(what), () => at('a peer is told that whoever asked has gone')),
    },
  })
  h.subscribe(() => at('a subscriber is told'))
  const work = (_input, given) => {
    scope = given
    given.signal.addEventListener('abort', () => at('its own signal aborts'))
    void given.ask({ peer: 'far' }, 'FIRST', {})
    return never()
  }
  // Another borrows what goes with them, so that there is a grace to be taken back, and a release that waits. It asks
  // too, and begins after the work where that is what the state runs, and before it where the work answers
  const other = (_input, given) => {
    void given.ask({ peer: 'far' }, 'OTHER', {})
    given.signal.addEventListener('abort', () => at('the signal of other work aborts'))
    void given.use('pool', () => new Promise((done) => given.signal.addEventListener('abort', done))).catch(nothing)
    return never()
  }
  const answers = {
    DROPPED: { work },
    KEPT: { work, done: nothing },
    OTHER: { work: other },
  }
  h.start('t', define({ answers: { LATE: { prepare: () => (handled.push('LATE'), prepared(1)), work: () => 1 } } }))
  h.start(
    's',
    define({
      initial: 'in',
      states: {
        in: {
          holds: {
            pool: {
              acquire: (_args, { retiring } = {}) => {
                retiring?.addEventListener('abort', () => at('an instance is told that it retires'))
                return 1
              },
              release: () => at('a release is called'),
            },
          },
          run: { work: by ? other : work },
          on: { OUT: () => ({ at: 'out' }) },
          answers,
        },
        out: {},
      },
    }),
  )
  await enough()
  const asked = h.ask('s', by ?? 'OTHER', {})
  await enough()
  assert.ok(scope, 'the work began')
  ending = true
  end(h, asked)
  await enough()
  at('nobody')
  await enough()
  clock.advance(20_000)
  const borrowed = did && (await Promise.race([gave, enough()])) === 'borrowed'
  const result = did && { sent: sent.includes('LATE'), handled: handled.length > 0, borrowed, reported: reported > 0 }
  h.close('over')
  clock.advance(20_000)
  await h.settled()
  return { result, faults }
}

for (const [name, kernel] of Object.entries(systems)) {
  for (const [how, way] of Object.entries(ENDS))
    // holds: work.ask-ends-with-it
    // holds: held.borrow-lifetime
    // holds: work.progress-in-order
    test(`${name}: work does by its scope what it may once ${how}, whoever calls it`, async () => {
      for (const deed of Object.keys(DEEDS))
        for (const place of PLACES) {
          const { result, faults } = await run(kernel, way, deed, place)
          if (!result) continue
          reached[name].add(place)
          const may = way.may.includes(deed)
          assert.deepEqual(
            { ...result, faults },
            {
              sent: may && deed === 'asks a peer',
              handled: may && deed === 'asks a state',
              borrowed: false,
              reported: false,
              faults: [],
            },
            `it ${deed}, called by: ${place}`,
          )
        }
    })
}

after(() => {
  for (const name of Object.keys(systems))
    assert.deepEqual(
      PLACES.filter((place) => !reached[name].has(place)),
      [],
      name,
    )
})
