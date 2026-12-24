// A drain of an owner, and a stop of a state with what it started: each ends when nothing it left is still owed.
import { define, given, prepared, type Data, type Def, type Input, type Output } from '../contract/index.ts'
import { bench, logOf, of, only, type Bench, type Body, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const work = (): void => {}
const OK = { ok: true } as const
/** Each stop that has finished, as its token and how much it gave up. */
const finishes = (outputs: readonly Output[]) => of(outputs, 'stopped').map((one) => [one.request, one.gaveUp.length])
const running = (b: Bench): string[] => Object.keys(b.kernel.snapshot(b.config)).sort()
const handledOf = (outputs: readonly Output[]): string[] =>
  (logOf(outputs)?.handled ?? []).map((handled) => `${handled.kind} ${handled.ref} ${handled.name} ${handled.outcome}`)
const startFor = (b: Bench, owner: string | undefined, ref: string, state: Def): readonly Output[] =>
  b.step({ kind: 'start', ref, state, ...(owner === undefined ? {} : { owner }) } as Body)

/** A state with work standing, something held, and a state of its own under it that writes. */
const writer: Def = { initial: 'w', states: { w: { write: { work, done: () => ({ at: 'done' }) } }, done: {} } }
const busy = define({
  run: { work },
  holds: { h: { acquire: work, release: work } },
  starts: { under: { state: writer } },
})

export const drain: readonly Case[] = [
  // holds: drain.waits-for-everything
  {
    name: 'a drain stops what its owner started, and ends when all their work has settled and all they held is released',
    run: (kernel) => {
      const b = bench(kernel)
      const mine = startFor(b, 'pack', 'a', busy)
      const other = startFor(b, 'other', 'b', busy)
      startFor(b, undefined, 'c', busy)
      const hold = only(mine, 'acquire').hold
      b.step({ kind: 'acquired', hold, outcome: OK })
      const [run, write] = of(mine, 'launch').map((launch) => launch.work) as [number, number]

      const drained = b.step({ kind: 'drain', owner: 'pack' })
      equal(
        running(b),
        ['b', 'b/under', 'c', 'c/under'],
        'every state the owner started is stopped, with what it started',
      )
      equal(handledOf(drained), ['stop a/under stop ok', 'stop a stop ok'], 'innermost first, as a step')
      equal(
        [
          of(drained, 'abort')
            .map((abort) => abort.id)
            .sort(),
          of(drained, 'release').map((release) => release.hold),
          of(drained, 'drained'),
        ],
        [[run, write].sort(), [hold], []],
        'their work is aborted and what they held released, and the drain waits',
      )
      equal(of(b.settle(run), 'drained'), [], 'for the work of the state')
      equal(of(b.step({ kind: 'released', hold, outcome: OK }), 'drained'), [], 'for what it held to be released')
      equal(
        of(b.settle(write), 'drained'),
        [{ kind: 'drained', owner: 'pack', gaveUp: ["a/under:w's write"] }],
        'and ends when the work of what it started has settled, naming the write it gave up',
      )
      equal(
        [of(other, 'launch').length, running(b)],
        [2, ['b', 'b/under', 'c', 'c/under']],
        'and what another owner started, or none, goes on',
      )

      equal(
        of(b.step({ kind: 'drain', owner: 'nobody' }), 'drained'),
        [{ kind: 'drained', owner: 'nobody', gaveUp: [] }],
        'a drain of an owner with nothing has ended',
      )

      const late = startFor(b, 'slow', 'd', define({ run: { work } }))
      b.stop('d')
      const after = b.step({ kind: 'drain', owner: 'slow' })
      equal(of(after, 'drained'), [], 'a drain waits too for what a stop before it left unsettled')
      equal(
        of(b.settle(only(late, 'launch').work), 'drained').length +
          of(b.all, 'stopped').filter((s) => s.ref === 'd').length,
        2,
        'and both end when it settles',
      )

      const reading = startFor(b, 'reader', 'e', define({ loads: { r: { work, done: () => {} } } }))
      equal(of(b.step({ kind: 'drain', owner: 'reader' }), 'drained'), [], 'and for a read that is under way')
      equal(of(b.settle(only(reading, 'launch').work), 'drained').length, 1, 'until it settles')
    },
  },

  // holds: drain.launches-nothing
  {
    name: 'nothing is started for an owner that is draining, and what settles for it runs no handler',
    run: (kernel) => {
      let ran = 0
      const state = define({
        run: { work, done: () => void ran++ },
        holds: { h: { acquire: work, release: work, acquired: () => void ran++ } },
      })
      const b = bench(kernel)
      const started = startFor(b, 'pack', 'a', state)
      const hold = only(started, 'acquire').hold
      const run = only(started, 'launch').work
      b.step({ kind: 'drain', owner: 'pack' })

      const refused = startFor(b, 'pack', 'a', state)
      equal(
        [handledOf(refused), of(refused, 'defect').length, of(refused, 'launch').length, of(refused, 'acquire').length],
        [['start a start refused'], 1, 0, 0],
        'a start for the owner is refused while it drains, and launches nothing',
      )
      equal(handledOf(startFor(b, 'other', 'z', state)), ['start z start ok'], 'a start for another owner is taken')

      const settled = b.settle(run)
      const acquired = b.step({ kind: 'acquired', hold, outcome: OK })
      equal(
        [ran, settled, acquired.map((output) => output.kind)],
        [0, [], ['release']],
        'what settles runs no handler, and what was acquired too late is released',
      )
      equal(
        of(b.step({ kind: 'released', hold, outcome: OK }), 'drained').length,
        1,
        'the drain ends when that release has settled',
      )
      equal(handledOf(startFor(b, 'pack', 'a', state)), ['start a start ok'], 'and then a start for the owner is taken')
    },
  },

  // holds: handle.stop-is-its-own
  {
    name: 'a stop of a state an input started stops it and everything it started, and nothing else',
    run: (kernel) => {
      const leaf: Def = { run: { work } }
      const branch: Def = { starts: { leaf: { state: leaf } }, holds: { h: { acquire: work, release: work } } }
      const tree = define({
        data: { keys: ['x', 'y'] },
        starts: { branch: { each: (data) => data['keys'] as string[], state: branch } },
      })
      const b = bench(kernel)
      b.start('one', tree)
      const two = b.start('two', tree)
      equal(running(b).length, 10, 'two states, each with two it started, each of those with one')

      const child = b.stop('one/branch/x')
      equal(
        [of(child, 'defect').length, of(child, 'stopped'), of(child, 'ended'), running(b).length, logOf(child)],
        [1, [{ kind: 'stopped', ref: 'one/branch/x', gaveUp: [] }], [], 10, undefined],
        'a state another started is that state’s to stop: a stop of it is a defect that stops nothing, and has finished',
      )

      const stopped = b.stop('two')
      equal(
        handledOf(stopped),
        [
          'stop two/branch/x/leaf stop ok',
          'stop two/branch/x stop ok',
          'stop two/branch/y/leaf stop ok',
          'stop two/branch/y stop ok',
          'stop two stop ok',
        ],
        'what it started is stopped with it, innermost first, in the order declared',
      )
      equal(
        running(b),
        ['one', 'one/branch/x', 'one/branch/x/leaf', 'one/branch/y', 'one/branch/y/leaf'],
        'and nothing else is',
      )
      equal(of(stopped, 'stopped'), [], 'the stop waits for what the states under it left')
      const aborted = { ok: false, failure: { kind: 'failed', message: 'its state was left' } } as const
      for (const { hold } of of(two, 'acquire'))
        equal(of(b.step({ kind: 'acquired', hold, outcome: aborted }), 'stopped'), [], 'each acquire it aborted')
      const owed = of(two, 'launch').map((launch) => launch.work)
      const last = owed.pop() as number
      for (const id of owed) equal(of(b.settle(id), 'stopped'), [], 'and each piece of their work')
      equal(
        of(b.settle(last), 'stopped'),
        [{ kind: 'stopped', ref: 'two', gaveUp: [] }],
        'and says once that it has finished, for the state the input named',
      )

      const all = b.stop()
      equal(
        [running(b), handledOf(all).at(-1), handledOf(all).length],
        [[], 'stop one stop ok', 5],
        'a stop of everything stops what each started with it',
      )
    },
  },

  // holds: host.stop-settles-its-own
  {
    name: 'a stop that finishes says whose it was, since one asked for later can finish first',
    run: (kernel) => {
      for (const ref of ['s', '', undefined]) {
        const b = bench(kernel)
        const stop = (request?: number) =>
          b.step({
            kind: 'stop',
            ...(ref === undefined ? {} : { ref }),
            ...(request === undefined ? {} : { request }),
          })
        const said = (outputs: readonly Output[]) => of(outputs, 'stopped')
        const run = only(b.start(ref ?? 's', define({ run: { work } })), 'launch').work
        equal(said(stop(7)), [], 'the first waits for the work it dropped')
        equal([said(stop(8)), said(stop())], [[], []], 'and so do two that have nothing of their own to stop')
        equal(
          said(b.settle(run)),
          [
            { kind: 'stopped', ref, gaveUp: [], request: 7 },
            { kind: 'stopped', ref, gaveUp: [], request: 8 },
            { kind: 'stopped', ref, gaveUp: [] },
          ],
          'each ends as itself, in the order asked for, one that gave no token with none',
        )
        const { config } = b
        equal(said(stop(9)), [{ kind: 'stopped', ref, gaveUp: [], request: 9 }], 'one with nothing owed ends at once')
        ok(b.config === config, 'and nothing is remembered of it')
      }
      for (const request of ['x', Number.NaN]) {
        const bad = bench(kernel).step({ kind: 'stop', request } as never as Body)
        equal(
          [of(bad, 'defect').length, of(bad, 'stopped')],
          [1, []],
          'a token is a number that is equal to itself, and anything else is no stop',
        )
      }
      // A stop of what another state started stops nothing, and is said to have ended with its own token too
      const b = bench(kernel)
      b.start('s', define({ starts: { kid: { state: { data: {} } } } }))
      equal(
        of(b.step({ kind: 'stop', ref: 's/kid', request: 9 }), 'stopped'),
        [{ kind: 'stopped', ref: 's/kid', gaveUp: [], request: 9 }],
        'so is one that was refused',
      )
    },
  },

  // holds: host.stop-settles-its-own
  {
    name: 'a stop waits for what an earlier stop, drain or move left behind, and settles alone only where nothing is',
    run: (kernel) => {
      const asked = define({ run: { work }, answers: { SAVE: { work } } })
      type Named = { readonly ref?: string }
      for (const first of [{}, { ref: 's' }] as Named[]) {
        for (const second of [{}, { ref: 's' }] as Named[]) {
          const b = bench(kernel)
          const stop = (of: Named, request: number) => finishes(b.step({ kind: 'stop', ...of, request }))
          const run = only(b.start('s', asked), 'launch').work
          const save = only(b.ask('s', 'SAVE', 'me'), 'launch').work
          equal([stop(first, 1), stop(second, 2)], [[], []], 'both wait')
          equal(finishes(b.settle(run)), [], 'for all of it')
          equal(
            finishes(b.settle(save)),
            [
              [1, 1],
              [2, 0],
            ],
            'and what the first gave up is in its list alone',
          )
        }
      }

      // One started since at the address is another run, with its own to wait for
      const b = bench(kernel)
      const stop = (of: Named, request: number) => finishes(b.step({ kind: 'stop', ...of, request }))
      const old = only(b.start('s', asked), 'launch').work
      equal(stop({ ref: 's' }, 1), [], 'the first run is stopped')
      const next = only(b.start('s', asked), 'launch').work
      equal(stop({ ref: 's' }, 2), [], 'and the second')
      equal([stop({ ref: 's' }, 3), stop({}, 4), stop({ ref: 't' }, 5)], [[], [], [[5, 0]]], 'nothing runs there now')
      const later = only(b.start('s', asked), 'launch').work
      equal(finishes(b.settle(next)), [[2, 0]], 'the stop of the second run does not wait for the first')
      equal(
        finishes(b.settle(old)),
        [
          [1, 0],
          [3, 0],
          [4, 0],
        ],
        'the two after wait for both, and for nothing started since',
      )
      equal([stop({ ref: 's' }, 6), finishes(b.settle(later))], [[], [[6, 0]]], 'which has a stop of its own')

      // A drain of its owner and a stop wait for the same, whichever comes first
      for (const drainFirst of [false, true]) {
        const c = bench(kernel)
        const work1 = only(startFor(c, 'pack', 's', asked), 'launch').work
        const asks: Body[] = [
          { kind: 'stop', ref: 's', request: 1 },
          { kind: 'drain', owner: 'pack', request: 2 },
          { kind: 'stop', request: 3 },
        ]
        if (drainFirst) asks.reverse()
        equal(
          asks.map((ask) => finishes(c.step(ask))),
          [[], [], []],
          'each waits for the work',
        )
        equal(
          c.settle(work1).map((output) => ('request' in output ? output.request : output.kind)),
          asks.map((ask) => ('request' in ask ? ask.request : undefined)),
          'and they end in the order asked for',
        )
      }

      // What a starter let go is owed too: by a stop of everything, and by one of where it ran
      const c = bench(kernel)
      const state = define({
        data: { keys: ['x'] },
        starts: { kid: { from: ['keys'], each: (data) => data['keys'] as string[], state: { run: { work } } } },
        on: { DROP: () => ({ data: { keys: [] } }) },
      })
      const kid = only(c.start('p', state), 'launch').work
      c.event('p', 'DROP')
      equal(
        [{ ref: 'p/kid/x' }, { ref: 'p' }, {}].map((named, at) =>
          finishes(c.step({ kind: 'stop', ...named, request: at })),
        ),
        [[], [], []],
        'the one that was let go, its starter, and everything',
      )
      equal(
        c.settle(kid).map((output) => ('request' in output ? output.request : output.kind)),
        ['ended', 0, 1, 2],
        'all wait for its work',
      )

      // What has settled is forgotten, however often it goes on
      const d = bench(kernel)
      const round = (ref: string, request: number) => {
        const left = only(d.start(ref, asked), 'launch').work
        d.step({ kind: 'stop', ref, request })
        d.settle(left)
        return kernel.size(d.config)
      }
      equal(round('s', 1), round('t', 2), 'a run that was stopped and is owed nothing leaves nothing behind')
    },
  },

  // holds: handle.stop-leaves-in-order
  {
    name: 'a state its starter stopped is said to have ended as the step ends, though the step drops work it launched',
    run: (kernel) => {
      const b = bench(kernel)
      const list = (field: string) => (data: Data) => data[field] as string[]
      const grown: Def = { run: { work } }
      const second: Def = {
        data: { grown: [] },
        starts: { grand: { from: ['grown'], each: list('grown'), state: grown } },
        follows: { rows: { feature: 'f', view: 'v', updated: () => {} } },
        on: { GROW: () => ({ data: { grown: ['g'] } }) },
      }
      const state = define({
        data: { first: ['a'], second: ['b'] },
        starts: {
          first: { from: ['first'], each: list('first'), state: {} },
          second: { from: ['second'], each: list('second'), state: second },
        },
        on: {
          // The second starts one more in the step that stops both, so its work is launched and dropped in one step
          DROP: (_event, { tell }) => {
            tell('s/second/b', { type: 'GROW' })
            return { data: { first: [], second: [] } }
          },
        },
      })
      b.start('s', state)
      const outputs = b.event('s', 'DROP')
      ok(handledOf(outputs).includes('start s/second/b/grand/g start ok'), 'it was started before it was stopped')
      equal(
        outputs.filter((output) => output.kind !== 'publish').map((output) => output.kind),
        ['unfollow', 'ended', 'ended', 'log'],
        'what the step takes back comes first, and then what has ended with nothing owed',
      )
      equal(
        of(outputs, 'ended').map((ended) => ended.ref),
        ['s/first/a', 's/second/b'],
        'in the order they were stopped',
      )
    },
  },

  // holds: host.stop-settles-its-own
  {
    name: 'a drain that finishes says whose it was, whether or not it had to wait',
    run: (kernel) => {
      const b = bench(kernel)
      const drain = (request?: number) =>
        of(b.step({ kind: 'drain', owner: 'o', ...(request === undefined ? {} : { request }) }), 'drained')
      equal(drain(1), [{ kind: 'drained', owner: 'o', gaveUp: [], request: 1 }], 'one with nothing to wait for')
      const run = only(b.step({ kind: 'start', ref: 's', state: define({ run: { work } }), owner: 'o' }), 'launch').work
      equal([drain(2), drain(), drain(3)], [[], [], []], 'each waits for the work it dropped')
      equal(
        of(b.settle(run), 'drained'),
        [
          { kind: 'drained', owner: 'o', gaveUp: [], request: 2 },
          { kind: 'drained', owner: 'o', gaveUp: [] },
          { kind: 'drained', owner: 'o', gaveUp: [], request: 3 },
        ],
        'and each ends as itself, one that gave no token with none',
      )
      for (const request of ['x', Number.NaN]) {
        const bad = b.step({ kind: 'drain', owner: 'o', request } as never as Body)
        equal(
          [of(bad, 'defect').length, of(bad, 'drained')],
          [1, []],
          'a token is a number that is equal to itself, and anything else is no drain',
        )
      }
    },
  },

  // holds: step.input-names-its-state
  {
    name: 'whose an input is follows from what a step reads of it: its own plain fields, and those its kind has',
    run: (kernel) => {
      const b = bench(kernel)
      const started = b.start(
        'one',
        define({ run: { work }, arms: { t: { after: 5, expired: () => {} } }, setup: ({ arm }) => arm('t') }),
      )
      b.start('two', define({ data: {} }))
      const run = only(started, 'launch').work
      const { timer } = only(started, 'timer')
      const whose = (input: unknown) => kernel.stateOf(b.config, input as Body)
      const stray = { to: 'two', ref: 'two', work: run, timer, hold: 1, follow: 1 }
      const { to: _to, ref: _ref, ...numbers } = stray
      equal(
        [
          { ...stray, kind: 'drain', owner: 'o' },
          { ...stray, kind: 'asker-gone', from: 'me' },
          { ...numbers, kind: 'stop', to: 'two' },
          { ...stray, kind: 'start', ref: 'new', state: {} },
          { ...stray, kind: 'event', to: 'one', event: { type: 'X' } },
          { ...stray, kind: 'expired' },
          { ...stray, kind: 'progress', updates: [] },
        ].map(whose),
        [undefined, undefined, undefined, 'new', 'one', 'one', 'one'],
        'a field its kind does not have says nothing',
      )

      const lie = () => {
        throw new Error('it was read through a trap')
      }
      const plain = { kind: 'stop', ref: 'one' }
      const inputs: [string, object, string | undefined][] = [
        ['a hidden field', Object.defineProperty({ kind: 'stop' }, 'ref', { value: 'one' }), undefined],
        ['a hidden getter', Object.defineProperty({ kind: 'stop' }, 'ref', { get: lie }), undefined],
        ['a proxy that says otherwise', new Proxy(plain, { get: () => 'two' }), 'one'],
        ['a proxy that throws when read', new Proxy(plain, { get: lie }), 'one'],
        ['a proxy that cannot be looked at', new Proxy(plain, { ownKeys: lie }), undefined],
        ['a getter', Object.defineProperty({ kind: 'stop' }, 'ref', { get: () => 'one', enumerable: true }), undefined],
        ['a field that is not what its kind has', { kind: 'stop', ref: 5 }, undefined],
        ['one that is not plain', Object.assign(Object.create({ kind: 'stop' }), { ref: 'one' }), undefined],
      ]
      for (const [what, input, ref] of inputs) {
        equal(whose(input), ref, what)
        const c = bench(kernel)
        c.start('one', define({ data: {} }))
        c.start('two', define({ data: {} }))
        const stopped = of(kernel.step(c.config, input as Input).outputs, 'stopped').map((one) => one.ref)
        if (stopped.length > 0) equal(stopped, [ref], `${what}: and the step stops just that`)
      }
    },
  },

  // holds: step.input-names-its-state
  {
    name: 'nothing comes back from what failed to be acquired, so no state has it, whichever try it was',
    run: (kernel) => {
      const b = bench(kernel)
      const state = define({
        data: { n: 1 },
        holds: { h: { from: ['n'], args: (data) => data['n'], acquire: work, release: work, failed: () => {} } },
        on: { TURN: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) },
      })
      const kinds = ['acquired', 'updated', 'reported', 'released']
      const whose = (hold: number) =>
        kinds.map((kind) =>
          kernel.stateOf(b.config, { kind, hold, operation: 1, outcome: OK, event: { type: 'X' } } as never as Body),
        )
      const tries = [() => b.start('s', state), () => b.event('s', 'TURN'), () => b.event('s', 'TURN')]
      for (const [at, begin] of tries.entries()) {
        const { hold } = only(begin(), 'acquire')
        equal(whose(hold), ['s', 's', 's', 's'], `try ${at + 1}: it is the state's while it is being acquired`)
        b.step({ kind: 'acquired', hold, outcome: { ok: false, failure: { kind: 'failed', message: 'no' } } })
        equal(whose(hold), [undefined, undefined, undefined, undefined], `try ${at + 1}: and nobody's once it failed`)
      }
    },
  },

  // holds: step.input-names-its-state
  {
    name: 'a kernel says which state an input is for, whoever else its step runs and whether or not it is still there',
    run: (kernel) => {
      const kid: Def = { exit: () => {} }
      const state = define({
        data: { on: 1 },
        initial: 'in',
        states: {
          in: {
            starts: { kid: { state: kid } },
            run: { work },
            arms: { t: { after: 5, expired: () => ({ at: 'out' }) } },
            loads: { poll: { work, done: () => {}, every: { ms: 5, first: 'after' } } },
            follows: { rows: { feature: 'f', view: 'v', updated: () => {} } },
            holds: {
              h: { acquire: work, release: work },
              turns: { from: ['on'], args: (data) => data['on'], acquire: work, release: work },
            },
            setup: ({ arm }) => arm('t'),
          },
          out: {},
        },
        on: { TURN: (_event, { data }) => ({ data: { on: (data['on'] as number) + 1 } }) },
      })
      const b = bench(kernel)
      const whose = (input: Body) => kernel.stateOf(b.config, input)
      const started = b.start('s', state)
      b.start('other', state)
      const work1 = only(started, 'launch').work
      const holds = of(started, 'acquire').map((acquire) => acquire.hold)
      const timers = of(started, 'timer').map((timer) => timer.timer)
      const follow = only(started, 'follow').follow
      equal([holds.length, timers.length], [2, 2], 'two holds, the timer it set and the one that polls')

      equal(
        [
          { kind: 'start', ref: 'new', state },
          { kind: 'stop', ref: 's' },
          { kind: 'stop', ref: '' },
          { kind: 'event', to: 'gone', event: { type: 'X' } },
          { kind: 'ask', to: 's', name: 'A', args: 1, from: 'me' },
        ].map((input) => whose(input as Body)),
        ['new', 's', '', 'gone', 's'],
        'the state an input names, whether or not one runs there',
      )
      const outside = (): Body[] => [
        { kind: 'progress', work: work1, updates: [] },
        { kind: 'landed', work: work1 },
        { kind: 'settled', work: work1, outcome: OK as never },
        ...holds.flatMap((hold): Body[] => [
          { kind: 'acquired', hold, outcome: OK },
          { kind: 'updated', hold, operation: 1, outcome: OK },
          { kind: 'reported', hold, event: { type: 'X' } },
          { kind: 'released', hold, outcome: OK },
        ]),
      ]
      const inside: Body[] = [
        ...timers.map((timer): Body => ({ kind: 'expired', timer })),
        { kind: 'view', follow, rows: 1 },
      ]
      for (const input of [...outside(), ...inside]) equal(whose(input), 's', `${input.kind} is for the state it is of`)

      // A hold that was replaced goes by the number of what replaced it, and by no other
      const turns = holds[1] as number
      b.step({ kind: 'acquired', hold: turns, outcome: OK })
      b.event('s', 'TURN')
      const again = only(b.step({ kind: 'released', hold: turns, outcome: OK }), 'acquire').hold
      ok(again !== turns, 'it was acquired anew')
      equal(
        [again, turns].map((hold) => whose({ kind: 'acquired', hold, outcome: OK })),
        ['s', undefined],
        'the new one is the state’s and the one given back is nobody’s',
      )
      holds[1] = again

      // Once the state is left its timers and views are gone, and what it is still owed is still its own
      b.stop('s')
      for (const input of outside()) equal(whose(input), 's', `${input.kind} is for the state that left it`)
      for (const input of inside) equal(whose(input), undefined, `${input.kind} is of nothing there is`)
      equal(
        [
          { kind: 'stop' },
          { kind: 'drain', owner: 's' },
          { kind: 'asker-gone', from: 's' },
          { kind: 'settled', work: 9999, outcome: OK },
          { kind: 'expired', timer: 9999 },
          { kind: 'view', follow: 9999, rows: 1 },
          { kind: 'acquired', hold: 9999, outcome: OK },
        ].map((input) => whose(input as Body)),
        [undefined, undefined, undefined, undefined, undefined, undefined, undefined],
        'one that is for every state, for an owner or for what is not there is for none',
      )
    },
  },

  // holds: handle.stop-is-its-own
  {
    name: 'a handler that is undone leaves what its state started running, and nothing of the stop in the log',
    run: (kernel) => {
      const kid: Def = { data: { id: given } }
      const state = define({
        initial: 'open',
        states: {
          open: {
            starts: { kid: { args: () => ({ id: 'k' }), state: kid } },
            answers: { SAVE: { prepare: () => prepared(1, { at: 'shut' }), work, done: () => 1 } },
          },
          shut: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const asked = b.ask('s', 'SAVE', 'me')
      equal(
        [handledOf(asked), running(b), of(asked, 'stopped'), b.read('s')?.at],
        [['ask s SAVE refused'], ['s', 's/kid'], [], 'open'],
        'a move that is taken back takes back the stop of what the state it left had started',
      )
    },
  },

  // holds: drain.waits-for-everything
  {
    name: 'a drain of an owner that has nothing has finished, and gives back the configuration it was given',
    run: (kernel) => {
      const b = bench(kernel)
      for (const owner of ['nobody', 'pack']) {
        const before = b.config
        equal(
          [b.step({ kind: 'drain', owner } as Body), b.config === before],
          [[{ kind: 'drained', owner, gaveUp: [] }], true],
          `${owner} has nothing: it is drained at once, and nothing is remembered of it`,
        )
        // Something of another owner’s, and of none, changes nothing of that
        startFor(b, 'other', `of-other-${owner}`, busy)
        startFor(b, undefined, `of-none-${owner}`, busy)
      }
      equal(of(startFor(b, 'pack', 'a', busy), 'defect'), [], 'and its owner starts again after it')
    },
  },

  // holds: drain.waits-for-everything
  {
    name: 'a drain of an owner stops a state of it that runs still, though all that was owed under that has ended',
    run: (kernel) => {
      const b = bench(kernel)
      const held = { holds: { h: { acquire: work, release: work } }, on: { OUT: () => ({ at: 'out' }) } }
      const state = define({ initial: 'in', states: { in: held, out: {} } })
      const hold = only(startFor(b, 'pack', 's', state), 'acquire').hold
      b.step({ kind: 'acquired', hold, outcome: OK })
      equal(of(b.event('s', 'OUT'), 'release').length, 1, 'it gives back what it held, and runs on')
      b.step({ kind: 'released', hold, outcome: OK })
      const drained = b.step({ kind: 'drain', owner: 'pack', request: 1 })
      equal(of(drained, 'drained').length, 1, 'nothing is owed, so the drain is over at once')
      equal(b.read('s'), undefined, 'and has stopped it')
    },
  },

  // holds: drain.waits-for-everything
  {
    name: 'a drain of an owner whose state has stopped waits for what that state held to be released',
    run: (kernel) => {
      const holder = define({ holds: { g: { acquire: work, release: work } } })
      const b = bench(kernel)
      const hold = only(startFor(b, 'pack', 's', holder), 'acquire').hold
      b.step({ kind: 'acquired', hold, outcome: OK })
      equal(of(b.stop('s'), 'release').length, 1, 'the stop releases what it held, and has not finished')
      equal(b.step({ kind: 'drain', owner: 'pack' }), [], 'a drain of its owner says nothing while that is under way')
      const refused = startFor(b, 'pack', 't', holder)
      equal(
        [handledOf(refused), of(refused, 'defect').length],
        [['start t start refused'], 1],
        'and its owner starts nothing until it is',
      )
      equal(
        b.step({ kind: 'released', hold, outcome: OK }).map((output) => output.kind),
        ['stopped', 'drained'],
        'the release ends the stop, and the drain with it',
      )
      equal(handledOf(startFor(b, 'pack', 't', holder)), ['start t start ok'], 'and its owner starts again')
    },
  },
]
