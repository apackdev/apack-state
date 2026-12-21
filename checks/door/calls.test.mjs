// What the door's builders of calls and timers hand a kernel, on both kernels: a timer of each kind with and without
// options, a call's handlers given what it was called with or nothing, a call written as an ask, whose `done` is given
// how the ask ended, and one that works out whom it asks as it is made. An `args` that is no function, a call's or any
// declaration's, is handed on to be refused.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal } from 'node:assert'
import { test } from 'node:test'
import { bench, of, only } from '../../conformance/bench.ts'
import { define, given } from '../../contract/index.ts'
import { state } from '../../door/index.ts'
import { host } from '../../host/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

/** What a reader is shown, as plain objects: it keeps its keys in tables with no prototype. */
const plain = (value) => JSON.parse(JSON.stringify(value))

const kernels = [
  ['the reference', reference],
  ['core', core],
]

/**
 * A host with a state `svc` that answers `SYNC` with work reporting 1 then 2, `MAYBE`, whose progress its shape
 * would mark optional, with work reporting 3, and `OPEN`, whose progress it would mark optional and `unknown`, with
 * work reporting `undefined` then 5; and a state `s` whose calls ask them, and a peer. `steps` is the updates
 * of each step that progress of the work of `s`'s calls began, as the host hands them on.
 */
const asking = (kernel, ports = {}) => {
  const seen = []
  const steps = []
  const asked = new Set()
  const h = host({
    kernel,
    store: {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    },
    clock: { now: () => 0, after: () => () => {} },
    watch: {
      stepped: ({ input, outputs }) => {
        for (const output of outputs) if (output.kind === 'launch' && output.ref === 's') asked.add(output.work)
        // A step is what is logged: an input of progress for work whose call has no step for it takes none
        const step = outputs.some((output) => output.kind === 'log')
        if (input.kind === 'progress' && asked.has(input.work) && step) steps.push(input.updates)
      },
    },
    ...ports,
  })
  const answering = (work) => ({ prepare: () => undefined, work, done: (outcome) => outcome.ok && outcome.value })
  h.start(
    'svc',
    state()({
      answers: {
        SYNC: answering((_input, { progress }) => (progress(1), progress(2), 'synced')),
        MAYBE: answering((_input, { progress }) => (progress(3), 'maybe')),
        OPEN: answering((_input, { progress }) => (progress(undefined), progress(5), 'open')),
      },
    }),
  )
  const told = { progress: (update) => void seen.push(update), done: (outcome) => void seen.push(outcome) }
  h.start(
    's',
    state()({
      calls: ({ single }) => ({
        sync: single('svc', 'SYNC', told),
        quiet: single('svc', 'SYNC', { done: told.done }),
        maybe: single('svc', 'MAYBE', told),
        open: single('svc', 'OPEN', told),
        peer: single({ peer: 'remote' }, 'GET', told),
      }),
      on: {
        GO: (_event, { call }) => call('sync'),
        QUIET: (_event, { call }) => call('quiet'),
        MAYBE: (_event, { call }) => call('maybe'),
        OPEN: (_event, { call }) => call('open'),
        PEER: (_event, { call }) => call('peer'),
      },
    }),
  )
  return { h, seen, steps }
}

for (const [name, kernel] of kernels) {
  test(`${name}: a timer built with no options, or with some, is armed by its kind`, () => {
    const timers = state()({
      arms: ({ single, each }) => ({ bare: single(), keyed: each(), slow: single({ after: 3, expired: undefined }) }),
      on: {
        GO: (_event, { arm }) => (arm('bare', 1), arm('keyed', 'x', 2), arm('slow')),
      },
    })
    const b = bench(kernel)
    b.start('s', timers)
    const out = b.event('s', 'GO')
    equal(
      [plain(b.read('s')?.armed), of(out, 'timer').map((timer) => timer.after), of(out, 'defect')],
      [{ bare: true, keyed: { x: true }, slow: true }, [1, 2, 3], []],
      'one with no key and one for each key, waiting as long as it is armed for or its options say',
    )
    const expired = b.step({ kind: 'expired', timer: of(out, 'timer')[0].timer })
    equal(
      [b.read('s')?.armed.bare, of(expired, 'defect')],
      [false, []],
      'and one whose options say nothing more of it is taken back as it expires',
    )
  })

  test(`${name}: a key handed to a timer that is not for each key fails the handler, whatever the state declares`, () => {
    const declares = {
      neither: {},
      calls: { calls: ({ single }) => ({ go: single({ work: () => 1 }) }) },
      'timers for each key': { arms: ({ single, each }) => ({ one: single({ after: 1 }), keyed: each({ after: 1 }) }) },
      both: {
        calls: ({ single }) => ({ go: single({ work: () => 1 }) }),
        arms: ({ single, each }) => ({ one: single({ after: 1 }), keyed: each({ after: 1 }) }),
      },
    }
    for (const [declared, more] of Object.entries(declares)) {
      const timers = state()({
        data: { n: 0 },
        arms: ({ single }) => ({ one: single({ after: 1 }) }),
        ...more,
        on: {
          KEY: (_event, { arm }) => (arm('one', 2, 'k'), { data: { n: 1 } }),
          NONE: (_event, { arm }) => (arm('one', 2), { data: { n: 2 } }),
        },
      })
      const b = bench(kernel)
      b.start('s', timers)
      const keyed = b.event('s', 'KEY')
      equal(
        [b.read('s')?.data.n, of(keyed, 'timer').length, of(keyed, 'defect').length],
        [0, 0, 1],
        `${declared}: the handler fails, and nothing is armed or changed`,
      )
      const none = b.event('s', 'NONE')
      equal(
        [b.read('s')?.data.n, of(none, 'timer').map((timer) => timer.after), of(none, 'defect')],
        [2, [2], []],
        `${declared}: and one armed with no key is armed`,
      )
    }
  })

  test(`${name}: a key handed to a call that is not for each key fails the handler, whatever else the state declares`, () => {
    const declares = {
      'that call alone': {},
      'a call for each key': {
        calls: ({ single, each }) => ({ one: single({ work: () => 1 }), keyed: each({ work: () => 1 }) }),
      },
      'timers for each key': { arms: ({ each }) => ({ keyed: each({ after: 1 }) }) },
    }
    for (const [declared, more] of Object.entries(declares)) {
      const calling = state()({
        data: { n: 0 },
        calls: ({ single }) => ({ one: single({ work: () => 1 }) }),
        ...more,
        on: {
          KEY: (_event, { call }) => (call('one', 1, 'k'), { data: { n: 1 } }),
          NONE: (_event, { call }) => (call('one', 2), { data: { n: 2 } }),
        },
      })
      const b = bench(kernel)
      b.start('s', calling)
      const keyed = b.event('s', 'KEY')
      equal(
        [b.read('s')?.data.n, of(keyed, 'launch').length, of(keyed, 'defect').length],
        [0, 0, 1],
        `${declared}: the handler fails, and nothing is called or changed`,
      )
      const none = b.event('s', 'NONE')
      equal(
        [b.read('s')?.data.n, of(none, 'launch').length, of(none, 'defect')],
        [2, 1, []],
        `${declared}: and one called with no key is called`,
      )
    }
  })

  test(`${name}: what is no table of options, or not where the builder reads it, is handed on to the kernel, which refuses it`, () => {
    const started = []
    for (const [what, build] of [
      ['a timer', { arms: ({ single }) => ({ t: single(5) }) }],
      ['an array of timers', { arms: [] }],
      ['an array with an expired handler', { arms: { t: Object.assign([], { expired() {} }) } }],
      ['an array of single timer options', { arms: ({ single }) => ({ t: single([]) }) }],
      ['an array of keyed timer options', { arms: ({ each }) => ({ t: each([]) }) }],
      ['a call', { calls: ({ single }) => ({ c: single(5) }) }],
      ['an array with work', { calls: ({ single }) => ({ c: single(Object.assign([], { work() {} })) }) }],
      ['a call with invalid progress', { calls: ({ single }) => ({ c: single({ work() {}, progress: false }) }) }],
      ['an array as the root', []],
      ['an array of states', { initial: '0', states: [{}] }],
      ['an array as a state', { initial: 'inner', states: { inner: [] } }],
      ['an array as a run', { run: Object.assign([], { work() {} }) }],
      ['an array as a start', { starts: (start) => ({ c: start(Object.assign([], { state: state()({}) })) }) }],
      [
        'an array as a follow',
        { follows: (follow) => ({ f: follow(Object.assign([], { feature: 'f', view: 'v', updated() {} })) }) },
      ],
      ['an array as a load', { loads: (load) => ({ l: load(Object.assign([], { work() {}, done() {} })) }) }],
      ['an array as an ask load', { loads: (load) => ({ l: load('svc', 'GET', Object.assign([], { done() {} })) }) }],
      ['an ask', { calls: ({ single }) => ({ c: single('svc', 'GET', 5) }) }],
      // Its own work is built from one argument and an ask from three: two are neither, whatever the first is
      ['two arguments', { calls: ({ single }) => ({ c: single({ work: () => {} }, 'GET') }) }],
    ]) {
      const b = bench(kernel)
      const out = b.start('s', state()(build))
      if (b.read('s') !== undefined || of(out, 'defect').length !== 1) started.push(what)
    }
    equal(started, [], 'none of them is started')
  })

  /**
   * Each kind of declaration that takes an `args`, given everything else it needs, so that what `args` is decides
   * alone whether it is refused.
   */
  const declaring = [
    ['a call', (args) => ({ calls: ({ single }) => ({ c: single({ args, work: () => {} }) }) })],
    ['an ask', (args) => ({ calls: ({ single }) => ({ c: single('svc', 'GET', { args, done: () => {} }) }) })],
    [
      'a follow',
      (args) => ({ follows: (follow) => ({ f: follow({ feature: 'f', view: 'v', args, updated: () => {} }) }) }),
    ],
    ['a load', (args) => ({ loads: (load) => ({ l: load({ args, work: () => {}, done: () => {} }) }) })],
    ['a load that asks', (args) => ({ loads: (load) => ({ l: load('svc', 'GET', { args, done: () => {} }) }) })],
    ['a start', (args) => ({ starts: (start) => ({ c: start({ state: state()({}), args }) }) })],
  ]

  test(`${name}: an args that is no function, null among them, is handed on to the kernel, which refuses it for that`, () => {
    const wrong = []
    for (const [what, build] of declaring) {
      // `null` is a value, and no function, where `undefined` alone is none
      for (const args of [5, null]) {
        const b = bench(kernel)
        const defects = of(b.start('s', state()(build(args))), 'defect')
        if (b.read('s') !== undefined || defects.length !== 1 || !/\bargs\b/.test(defects[0].message))
          wrong.push([what, args, defects.map((defect) => defect.message)])
      }
    }
    equal(wrong, [], 'each is not started, and the one defect is its args')
  })

  test(`${name}: the same declarations, with args written undefined or a function, are started`, () => {
    const wrong = []
    for (const [what, build] of declaring) {
      for (const [how, args] of [
        ['undefined', undefined],
        ['a function', () => ({})],
      ]) {
        const b = bench(kernel)
        const defects = of(b.start('s', state()(build(args))), 'defect')
        if (b.read('s') === undefined || defects.length !== 0) wrong.push([what, how, defects.map((d) => d.message)])
      }
    }
    equal(wrong, [], 'each is started, with no defect')
  })

  test(`${name}: a start and a follow declared with args written undefined, not through the door, are asked with {}`, () => {
    const kid = define({ data: { n: 0 } })
    const b = bench(kernel)
    const out = b.start(
      'p',
      define({
        starts: { k: { state: kid, args: undefined } },
        follows: { rows: { feature: 'f', view: 'v', args: undefined, updated: () => {} } },
      }),
    )
    equal(of(out, 'defect'), [], 'with no defect')
    equal(plain(b.read('p/k')?.data), { n: 0 }, 'p/k is started, given {}, which a start takes as the fields it gives')
    equal(
      of(out, 'follow').map(({ view, args }) => [view, args]),
      [['v', {}]],
      'and the view is followed with {}',
    )
  })

  test(`${name}: a call's handlers are given what it was called with, under input, or nothing`, () => {
    const seen = []
    const look = (what) => (_update, scope) => void seen.push([what, 'input' in scope, scope.input])
    const work = () => {}
    const calls = state()({
      calls: ({ single, each }) => ({
        one: single({ work, progress: look('progress'), done: look('done') }),
        keyed: each({ work, done: look('keyed done') }),
      }),
      on: {
        NONE: (_event, { call }) => call('one'),
        SOME: (_event, { call }) => call('one', { n: 1 }),
        KEYED: (_event, { call }) => call('keyed', 'k', 2),
      },
    })
    const b = bench(kernel)
    b.start('s', calls)
    for (const type of ['NONE', 'SOME', 'KEYED']) {
      const launched = only(b.event('s', type), 'launch')
      b.step({ kind: 'progress', work: launched.work, updates: ['u'] })
      b.settle(launched.work)
    }
    equal(
      seen,
      [
        ['progress', false, undefined],
        ['done', false, undefined],
        ['progress', true, { n: 1 }],
        ['done', true, { n: 1 }],
        ['keyed done', true, 2],
      ],
      'a call called with nothing is given no input, and one called with something is given it as it was called',
    )
  })

  test(`${name}: a call written as an ask asks with what it was called with, or with nothing, and is given how it ended`, () => {
    const ended = []
    const asks = state()({
      calls: ({ single }) => ({
        get: single('svc', 'GET', { done: (outcome) => void ended.push(outcome) }),
      }),
      on: {
        NONE: (_event, { call }) => call('get'),
        SOME: (_event, { call }) => call('get', { id: 1 }),
      },
    })
    const b = bench(kernel)
    b.start('s', asks)
    const bare = only(b.event('s', 'NONE'), 'launch')
    b.settle(bare.work, { ok: true, value: { ok: true, value: 5 } })
    const given = only(b.event('s', 'SOME'), 'launch')
    const failure = { kind: 'failed', message: 'no' }
    b.settle(given.work, { ok: false, failure })
    equal(
      [bare.input, given.input, ended],
      [
        {},
        { id: 1 },
        [
          { ok: true, value: 5 },
          { ok: false, failure },
        ],
      ],
      'an ask called with nothing asks with {}, and its done is given the answer, or the work’s failure as the ask’s',
    )
  })

  test(`${name}: the work of a call of the state's own, called with nothing, is given nothing, where an ask's asks with {}`, async () => {
    const inputs = []
    const h = host({
      kernel,
      store: {
        watermark: false,
        step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
        committed: () => 0,
        durable: () => 0,
        watch: () => () => {},
      },
      clock: { now: () => 0, after: () => () => {} },
    })
    h.start(
      's',
      state()({
        calls: ({ single }) => ({
          own: single({ work: (input) => void inputs.push(['own', input]) }),
          written: single({ args: undefined, work: (input) => void inputs.push(['written', input]) }),
        }),
        on: {
          OWN: (_event, { call }) => call('own'),
          WRITTEN: (_event, { call }) => call('written'),
        },
      }),
    )
    await h.send('s', { type: 'OWN' })
    await h.send('s', { type: 'WRITTEN' })
    await h.settled()
    equal(
      inputs,
      [
        ['own', undefined],
        ['written', undefined],
      ],
      'its work is handed undefined, its args left out or written undefined',
    )
  })

  test(`${name}: a call written as an ask is given every update the ask reports, in order, before how it ended`, async () => {
    const { h, seen, steps } = asking(kernel)
    await h.send('s', { type: 'GO' })
    await h.settled()
    await h.send('s', { type: 'QUIET' })
    await h.settled()
    equal(
      [seen, steps],
      [
        [1, 2, { ok: true, value: 'synced' }, { ok: true, value: 'synced' }],
        [[1], [2]],
      ],
      'each a handler run, in one step for each batch the host hands on, and one with no progress given its end alone',
    )
  })

  test(`${name}: under a frame, what the ask reports in one frame is given in order, in one step`, async () => {
    const { h, seen, steps } = asking(kernel, { frame: (run) => void setImmediate(run) })
    await h.send('s', { type: 'GO' })
    await h.settled()
    equal(
      [seen, steps],
      [[1, 2, { ok: true, value: 'synced' }], [[1, 2]]],
      'every update of the frame, first to last, in the step the frame hands on',
    )
  })

  test(`${name}: a call written as an ask of a peer is given every update of a batch the peer hands it, in order`, async () => {
    const { h, seen } = asking(kernel, {
      outside: {
        ask: (_peer, _name, _args, done, _tie, progress) => {
          progress?.(['x', 'y'])
          progress?.(['z'])
          done({ ok: true, value: 'asked' })
          return () => {}
        },
      },
    })
    await h.send('s', { type: 'PEER' })
    await h.settled()
    equal(seen, ['x', 'y', 'z', { ok: true, value: 'asked' }], 'each update of each batch, as the peer reported them')
  })

  test(`${name}: an ask whose progress is marked optional reports it, to the call that asks it`, async () => {
    const { h, seen } = asking(kernel)
    await h.send('s', { type: 'MAYBE' })
    await h.settled()
    equal(seen, [3, { ok: true, value: 'maybe' }], 'what its work reports reaches the call, before its end')
  })

  test(`${name}: what an ask reports is handed on as it was reported, undefined included`, async () => {
    const { h, seen } = asking(kernel)
    await h.send('s', { type: 'OPEN' })
    await h.settled()
    equal(seen, [undefined, 5, { ok: true, value: 'open' }], 'an undefined it reports is an update like any other')
  })

  test(`${name}: a call that works out whom it asks asks the child for its key, the peer its data names, or nothing`, async () => {
    const ended = []
    const peers = []
    const froms = []
    const h = host({
      kernel,
      store: {
        watermark: false,
        step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
        committed: () => 0,
        durable: () => 0,
        watch: () => () => {},
      },
      clock: { now: () => 0, after: () => () => {} },
      outside: {
        ask: (peer, ask, args, done) => {
          peers.push([peer, ask, args])
          done({ ok: true, value: `${ask} of ${peer}` })
          return () => {}
        },
      },
    })
    const tab = state()({
      data: { title: given },
      answers: {
        SAVE: {
          prepare: (args, { data }) => ({ title: data.title, args }),
          work: (prepared) => prepared,
          done: (outcome) => outcome.ok && outcome.value,
        },
      },
    })
    const told = (what) => ({ done: (outcome) => void ended.push([what, outcome]) })
    const look = (from) => void froms.push(['key' in from, 'input' in from, from.input, Object.isFrozen(from.data)])
    h.start(
      's',
      state()({
        data: { tabs: { a: 'A', 'x/y': 'XY', '5%': 'P' }, remote: 'github' },
        starts: (start) => ({
          tab: start({ each: 'tabs', args: (key, data) => ({ title: data.tabs[key] }), state: tab }),
        }),
        calls: ({ single, each }) => ({
          save: each((from) => (look(from), from.child('tab', from.key)), 'SAVE', {
            args: (key, n) => ({ key, n }),
            ...told('save'),
          }),
          push: single((from) => (look(from), { peer: from.data.remote }), 'PUSH', told('push')),
          gone: single((from) => from.child('tab', 'nope'), 'SAVE', told('gone')),
        }),
        on: {
          SAVE: (event, { call }) => call('save', event.key, 3),
          // The data the call works out whom it asks from is the data as the handler's change left it
          PUSH: (event, { call }) => (
            'n' in event ? call('push', event.n) : call('push'),
            { data: { remote: event.remote } }
          ),
          GONE: (_event, { call }) => call('gone'),
        },
      }),
    )
    await h.settled()
    for (const event of [
      { type: 'SAVE', key: 'x/y' },
      { type: 'SAVE', key: 'a' },
      { type: 'SAVE', key: '5%' },
      { type: 'PUSH', remote: 'gitlab', n: 1 },
      { type: 'PUSH', remote: 'github' },
      { type: 'GONE' },
    ]) {
      await h.send('s', event)
      await h.settled()
    }
    equal(
      ended,
      [
        ['save', { ok: true, value: { title: 'XY', args: { key: 'x/y', n: 3 } } }],
        ['save', { ok: true, value: { title: 'A', args: { key: 'a', n: 3 } } }],
        ['save', { ok: true, value: { title: 'P', args: { key: '5%', n: 3 } } }],
        ['push', { ok: true, value: 'PUSH of gitlab' }],
        ['push', { ok: true, value: 'PUSH of github' }],
        ['gone', { ok: false, failure: { kind: 'unavailable', message: 'nothing runs at s/tab/nope to answer SAVE' } }],
      ],
      'each asked the child started for its key, the peer the data named as the change left it, or nothing running',
    )
    equal(
      peers,
      [
        ['gitlab', 'PUSH', 1],
        ['github', 'PUSH', {}],
      ],
      'asking with what it was called with, or with {} where it was called with nothing, as every ask does',
    )
    equal(
      froms,
      [
        [true, true, 3, true],
        [true, true, 3, true],
        [true, true, 3, true],
        [false, true, 1, true],
        [false, false, undefined, true],
      ],
      'and it was given the key for each key alone, what it was called with only where it was, and the data frozen',
    )
  })

  test(`${name}: a call that works out a child none starts fails the handler that called it, and launches nothing`, () => {
    const b = bench(kernel)
    b.start(
      's',
      state()({
        data: { n: 0 },
        calls: ({ single }) => ({
          wrong: single((from) => from.child('nothing'), 'SAVE', { done: () => {} }),
          throws: single(
            () => {
              throw new Error('no one')
            },
            'SAVE',
            { done: () => {} },
          ),
        }),
        on: {
          WRONG: (_event, { call }) => (call('wrong'), { data: { n: 1 } }),
          THROWS: (_event, { call }) => (call('throws'), { data: { n: 1 } }),
        },
      }),
    )
    for (const [type, said] of [
      ['WRONG', 's: it starts no nothing, and nor does a state above it'],
      ['THROWS', 'no one'],
    ]) {
      const out = b.event('s', type)
      equal(
        [of(out, 'launch').length, of(out, 'defect').length, of(out, 'defect')[0]?.message.endsWith(said)],
        [0, 1, true],
        `${type}: a defect, which says why`,
      )
    }
    equal(b.read('s')?.data.n, 0, 'and nothing the handler did was kept')
  })

  test(`${name}: a call works out a child of its own state or one above it, as an address it cannot change`, () => {
    const gave = []
    const kid = state()({})
    const b = bench(kernel)
    b.start(
      's',
      state()({
        data: { keys: ['a'] },
        initial: 'outer',
        starts: (start) => ({ top: start({ state: kid }) }),
        states: {
          outer: {
            starts: (start) => ({ mid: start({ each: 'keys', state: kid }) }),
            initial: 'inner',
            states: {
              inner: {
                calls: ({ single }) => ({
                  up: single((from) => (gave.push(from.child('top'), from.child('mid', 'a')), 'nobody'), 'GET', {
                    done: () => {},
                  }),
                }),
                starts: (start) => ({ low: start({ state: kid }) }),
                on: { UP: (_event, { call }) => call('up') },
              },
            },
            calls: ({ single }) => ({
              below: single((from) => from.child('low'), 'GET', { done: () => {} }),
            }),
            on: { BELOW: (_event, { call }) => call('below') },
          },
        },
      }),
    )
    equal(of(b.event('s', 'UP'), 'launch').length, 1, 'a call inside reaches what the states above it start')
    equal(
      [gave, gave.every((address) => Object.isFrozen(address))],
      [[{ started: 's/top' }, { started: 's/mid/a' }], true],
      'each the address of that child, frozen',
    )
    const below = b.event('s', 'BELOW')
    equal(
      [of(below, 'launch').length, of(below, 'defect').length],
      [0, 1],
      'and a call above does not reach what a state inside it starts, though that state is active',
    )
  })

  test(`${name}: what a call works out that is no address is asked as it is, and the ask fails`, async () => {
    const ended = []
    const h = host({
      kernel,
      store: {
        watermark: false,
        step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
        committed: () => 0,
        durable: () => 0,
        watch: () => () => {},
      },
      clock: { now: () => 0, after: () => () => {} },
    })
    h.start(
      's',
      state()({
        calls: ({ single }) => ({ odd: single(() => 5, 'SAVE', { done: (outcome) => void ended.push(outcome) }) }),
        on: { GO: (_event, { call }) => call('odd') },
      }),
    )
    await h.send('s', { type: 'GO' })
    await h.settled()
    equal(
      ended.map((outcome) => [outcome.ok, outcome.failure?.kind]),
      [[false, 'failed']],
      'its done is handed the failure',
    )
  })
}
