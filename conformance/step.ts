// A step: a function of the configuration and one input, whole or not at all.
import { execute, History } from '../contract/ownership.ts'
import {
  answered,
  define,
  prepared,
  type AnyEvent,
  type Config,
  type Input,
  type Output,
  type StepScope,
} from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, rows, type Body, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const num = (value: unknown): number => value as number

export const step: readonly Case[] = [
  // holds: step.input-frozen
  {
    name: 'what an input hands a handler is frozen through, so the same input is the same input again',
    run: (kernel) => {
      const frozen: boolean[] = []
      const deep = (value: unknown): boolean => {
        const inner = (value as { inner: unknown[] }).inner
        return Object.isFrozen(value) && Object.isFrozen(inner) && Object.isFrozen(inner[0])
      }
      const write = (value: unknown): void => {
        ;(value as { n: number }).n = 9
      }
      const state = define({
        data: { n: 0 },
        on: {
          SEE: (event) => void frozen.push(deep(event)),
          BUMP: (event) => write(event),
          DEEP: (event) => write((event as never as { inner: unknown }).inner),
          RAISE: (_event, { raise, tell }) => {
            raise({ type: 'SEE', inner: [{}] } as never)
            tell('s', { type: 'SEE', inner: [{}] } as never)
          },
        },
        answers: {
          SEE: (args) => frozen.push(deep(args)),
          SAVE: { work: () => {}, done: (outcome) => frozen.push(deep(outcome.ok && outcome.value)) },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      b.event('s', { type: 'SEE', inner: [{}] } as never)
      b.ask('s', 'SEE', 'asker', { inner: [{}] })
      b.settle(only(b.ask('s', 'SAVE', 'asker'), 'launch').work, { ok: true, value: { inner: [{}] } })
      b.event('s', 'RAISE')
      equal(
        frozen,
        [true, true, true, true, true],
        'an event, an ask’s arguments, what work gave, and what is raised or told',
      )

      const inputs: Record<string, AnyEvent> = {
        'an event': { type: 'BUMP' },
        'an event frozen at its top only': Object.freeze({ type: 'DEEP', inner: { n: 0 } }),
      }
      for (const [what, event] of Object.entries(inputs)) {
        const input: Body = { kind: 'event', to: 's', event }
        const before = b.config
        const history = b.history.fork()
        const once = b.step(input)
        b.config = before
        b.history = history
        const twice = b.step(input)
        equal(logOf(once)?.handled[0]?.outcome, 'threw', `${what}: a handler that writes to it fails`)
        equal(logOf(twice)?.handled, logOf(once)?.handled, `${what}: and the same input again does the same`)
      }
    },
  },

  // holds: step.function
  {
    name: 'a step however many outputs it has does not throw, when it takes back one it made',
    run: (kernel) => {
      // More than one call takes as arguments on any stack a program is likely to be run with
      const many = 200_000
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: {},
          calls: { c: { kind: 'single', work: () => {} } },
          on: {
            GO: (_event, { tell, call, cancel }) => {
              for (let n = 0; n < many; n++) tell({ peer: 'out' }, { type: 'SENT' })
              call('c')
              cancel('c')
            },
          },
        }),
      )
      const outputs = b.event('s', 'GO')
      equal(logOf(outputs)?.handled[0]?.outcome, 'ok', 'the handler ran')
      equal(of(outputs, 'send').length, many, 'everything it told leaves')
      equal(of(outputs, 'launch').length + of(outputs, 'abort').length, 0, 'and what it took back does not')
    },
  },

  // holds: step.withdraws-what-it-ends
  {
    name: 'a read or a view that is asked anew, no longer or not at all by the step that began it is not begun',
    run: (kernel) => {
      // What a state starts is told of as it starts, and what it reports then is handled in the same step
      const kid = define({ setup: ({ report }) => report({ type: 'BUMP' }) })
      for (const [what, next, wants] of [
        ['asked anew', { data: { n: 1 } }, [1]],
        ['asked no longer', { data: { n: undefined } }, []],
        ['its state left', { at: 'off' }, []],
      ] as const) {
        const given: unknown[] = []
        const b = bench(kernel)
        const args = { from: ['n'], args: ({ n }: { n?: number | undefined }) => n } as const
        const out = b.start(
          's',
          define({
            data: { n: 0 as number | undefined },
            initial: 'on',
            states: {
              on: {
                loads: {
                  read: { ...args, work: () => {}, done: (outcome) => void given.push(outcome.ok && outcome.value) },
                },
                follows: { rows: { ...args, feature: 'far', view: 'rows', updated: () => {} } },
                starts: { kid: { state: kid } },
                on: { BUMP: () => next },
              },
              off: {},
            },
          }),
        )
        const launched = of(out, 'launch')
        equal(
          [launched.map(({ input }) => input), of(out, 'abort')],
          [wants, []],
          `${what}: only what it reads in the end is begun, and nothing is told to end`,
        )
        equal(
          [of(out, 'follow').map((one) => one.args), of(out, 'unfollow')],
          [wants, []],
          `${what}: only what it follows in the end is followed, and nothing is let go`,
        )
        for (const { work, input } of launched) b.settle(work, { ok: true, value: input })
        equal(given, wants, `${what}: and only that is ever given`)
        ok(kernel.idle(b.config), `${what}: so nothing else is owed`)
      }
    },
  },

  // holds: step.withdraws-what-it-ends
  // holds: work.ask-ends-with-it
  {
    name: 'an answer goes with the work that asked where one step leaves the state of both, or stops it, as it launches',
    run: (kernel) => {
      for (const how of ['left', 'stopped']) {
        const b = bench(kernel)
        const answers = {
          SAVE: {
            prepare: (_args: unknown, { raise, report }: StepScope) =>
              how === 'left' ? raise({ type: 'LEAVE' }) : report({ type: 'DROP' }),
            work: () => {},
          },
        }
        const both = { run: { work: () => {} }, answers }
        const kid = define({
          initial: 'on',
          states: { on: { ...both, on: { LEAVE: () => ({ at: 'off' }) } }, off: {} },
        })
        const out = b.start(
          's',
          define({
            data: { has: true },
            starts: { kid: { from: ['has'], args: ({ has }) => (has ? {} : undefined), state: kid } },
            on: { DROP: () => ({ data: { has: false } }) },
          }),
        )
        const run = only(out, 'launch').work
        const asked = b.step({ kind: 'ask', to: 's/kid', name: 'SAVE', args: undefined, from: 'asker', by: run })
        equal(b.read('s/kid')?.at, how === 'left' ? 'off' : undefined, `${how}: by what its own prepare asks for`)
        equal(
          [of(asked, 'launch'), of(asked, 'abort').map(({ id }) => id), of(asked, 'defect')],
          [[], [run], []],
          `${how}: what it launched is never begun, and only the work that asked is told to end`,
        )
        equal(
          answersTo(asked, 'asker').map((outcome) => !outcome.ok && outcome.failure.kind),
          ['abandoned'],
          `${how}: its ask ends once`,
        )
        equal(
          of(b.settle(run), 'ended').map(({ gaveUp }) => gaveUp),
          how === 'left' ? [] : [[]],
          `${how}: nor does a stop list an answer that this step had taken back already`,
        )
        ok(kernel.idle(b.config), `${how}: and nothing is owed but that`)
      }
    },
  },

  // holds: step.withdraws-what-it-ends
  {
    name: 'a stop lists an answer or a write that its own step launched, and not one that nobody waited for by then',
    run: (kernel) => {
      const work = (): void => {}
      const drops = (_args: unknown, { report }: StepScope): void => report({ type: 'DROP' })
      const kid = define({
        answers: { SAVE: { prepare: drops, work }, STORE: { prepare: drops, work, done: () => 1 } },
        run: { work },
        on: { GO: (_event, { report }) => (report({ type: 'DROP' }), { at: 'writes' }) },
        initial: 'on',
        states: { on: {}, writes: { write: { work, done: work } } },
      })
      const parent = define({
        data: { has: true },
        starts: { kid: { from: ['has'], args: ({ has }) => (has ? {} : undefined), state: kid } },
        on: { DROP: () => ({ data: { has: false } }) },
      })
      for (const [what, name, theirs, listed] of [
        ['whoever asked is there still', 'SAVE', false, ["s/kid's answer SAVE"]],
        ['whoever asked has gone', 'SAVE', true, []],
        ['whoever asked has gone, and its done waits', 'STORE', true, ["s/kid's answer STORE"]],
        ['a write has nobody else to say so', undefined, false, ["s/kid:writes's write"]],
      ] as const) {
        const b = bench(kernel)
        const run = only(b.start('s', parent), 'launch').work
        const out =
          name === undefined
            ? b.event('s/kid', 'GO')
            : b.step({ kind: 'ask', to: 's/kid', name, args: undefined, from: 'asker', ...(theirs && { by: run }) })
        equal([b.read('s/kid'), of(out, 'launch')], [undefined, []], `${what}: it is stopped, and nothing was begun`)
        equal(
          of(b.settle(run), 'ended').map(({ gaveUp }) => gaveUp),
          [listed],
          what,
        )
      }
    },
  },

  // holds: step.withdraws-what-it-ends
  {
    name: 'work a step takes back leaves nothing in the state that would have run it, however often that happens',
    run: (kernel) => {
      const b = bench(kernel)
      const started = b.start(
        's',
        define({
          initial: 'on',
          // The state itself answers, and is not left as the one under it that asked is
          answers: { SAVE: { prepare: () => prepared(1, { at: 'off' }), work: () => {} } },
          states: { on: { run: { work: () => {} } }, off: { on: { BACK: () => ({ at: 'on' }) } } },
        }),
      )
      const sizes = [1, 2, 3].map((time) => {
        const run = only(time === 1 ? started : b.event('s', 'BACK'), 'launch').work
        const asked = b.step({ kind: 'ask', to: 's', name: 'SAVE', args: undefined, from: `asker ${time}`, by: run })
        equal([b.read('s')?.at, of(asked, 'launch')], ['off', []], 'its work is taken back')
        b.settle(run)
        return kernel.size(b.config)
      })
      equal(sizes, [sizes[0], sizes[0], sizes[0]], 'so what is kept is the same each time')
    },
  },

  // holds: step.withdraws-what-it-ends
  {
    name: 'what a handler takes back in the step it made it in is not sent, after one before it made as much and failed',
    run: (kernel) => {
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: {},
          arms: { t: { each: true, after: 5, expired: () => {} } },
          calls: { c: { kind: 'each', work: () => {} }, one: { kind: 'each', concurrency: 1, work: () => {} } },
          on: {
            GO: (_event, { raise }) => {
              for (const type of ['FAILS', 'MAKES']) raise({ type })
            },
            // It takes back what it made, so what this step began has been looked for by the time it fails
            FAILS: (_event, { tell, arm, disarm, call, cancel }) => {
              for (let n = 0; n < 5; n++) tell({ peer: 'out' }, { type: 'SENT' })
              for (const key of ['a', 'b', 'c']) {
                arm('t', undefined, key)
                call('c', undefined, key)
              }
              disarm('t')
              cancel('c')
              throw new Error('it broke')
            },
            // The first call flies and the others wait for its slot: one that waits was not begun, whatever id it has
            MAKES: (_event, { arm, disarm, call, cancel }) => {
              for (const key of ['a', 'b', 'c', 'd']) call('one', undefined, key)
              for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) arm('t', undefined, key)
              disarm('t')
              cancel('one', 'b')
            },
          },
        }),
      )
      const outputs = b.event('s', 'GO')
      equal(
        logOf(outputs)?.handled.map((one) => [one.name, one.outcome]),
        [
          ['GO', 'ok'],
          ['FAILS', 'threw'],
          ['MAKES', 'ok'],
        ],
        'one failed and the next did not',
      )
      equal(
        outputs
          .map((output) => output.kind)
          .filter((kind) => kind !== 'log' && kind !== 'publish' && kind !== 'defect'),
        ['launch'],
        'only the call that flies is begun, and nothing is taken back that nobody was told of',
      )
      const flying = only(outputs, 'launch').work
      equal(Object.keys(b.read('s')?.pending['one'] as object), ['a', 'c', 'd'], 'the ones that wait are still there')
      equal(of(b.settle(flying), 'launch').length, 1, 'and the next of them is launched in its place')
    },
  },

  // holds: step.function
  {
    name: 'a step given the same configuration and input gives the same configuration and outputs',
    run: (kernel) => {
      const state = define({
        data: { n: 0 },
        initial: 'idle',
        answers: {
          SAVE: {
            work: () => {},
            done: (outcome) => answered(outcome.ok ? outcome.value : null, { data: { n: 100 } }),
          },
        },
        states: {
          idle: {
            on: {
              INC: (_event, { data, raise }) => {
                raise({ type: 'ECHO' })
                return { data: { n: num(data.n) + 1 } }
              },
              ECHO: (_event, { tell }) => tell({ peer: 'out' }, { type: 'ECHOED' }),
              BUSY: () => ({ at: 'busy' }),
            },
          },
          busy: {
            postpones: ['INC'],
            setup: ({ arm }) => arm('tick'),
            arms: { tick: { after: 5, expired: () => ({ at: 'idle' }) } },
          },
        },
      })

      // Played once to learn the identifiers its later inputs name
      const inputs: Input[] = []
      const recording = new History(kernel)
      let config = kernel.create()
      const play = (input: Input): readonly Output[] => {
        inputs.push(input)
        const stepped = execute(recording, kernel, config, input)
        config = stepped.config
        return stepped.outputs
      }
      play({ kind: 'start', at: 1, ref: 's', state })
      play({ kind: 'event', at: 2, to: 's', event: { type: 'INC' } })
      const { work } = only(play({ kind: 'ask', at: 3, to: 's', name: 'SAVE', args: 7, from: 'asker' }), 'launch')
      play({ kind: 'settled', at: 4, work, outcome: { ok: true, value: 7 } })
      const { timer } = only(play({ kind: 'event', at: 5, to: 's', event: { type: 'BUSY' } }), 'timer')
      play({ kind: 'event', at: 6, to: 's', event: { type: 'INC' } })
      play({ kind: 'expired', at: 7, timer })
      play({ kind: 'stop', at: 8 })

      const rest = (history: History, from: Config, index: number): unknown => {
        const outputs: (readonly Output[])[] = []
        let at = from
        for (const input of inputs.slice(index)) {
          const stepped = execute(history, kernel, at, input)
          outputs.push(stepped.outputs)
          at = stepped.config
        }
        return { outputs, snapshot: kernel.snapshot(at) }
      }

      const given: Config[] = []
      const history = new History(kernel)
      const versions: History[] = []
      const first: (readonly Output[])[] = []
      let at = kernel.create()
      inputs.forEach((input, index) => {
        versions.push(history.fork())
        const branch = history.fork()
        const once = execute(history, kernel, at, input)
        const again = execute(branch, kernel, at, input)
        equal(again.outputs, once.outputs, `input ${index + 1} gives the same outputs a second time`)
        equal(
          kernel.snapshot(again.config),
          kernel.snapshot(once.config),
          `input ${index + 1} gives the same states a second time`,
        )
        equal(
          rest(branch, again.config, index + 1),
          rest(history.fork(), once.config, index + 1),
          `what follows input ${index + 1} is the same from either configuration`,
        )
        given.push(at)
        first.push(once.outputs)
        at = once.config
      })
      ok(first.flat().length > 12, 'the program made outputs to compare')
      inputs.forEach((input, index) => {
        equal(
          execute(versions[index]!, kernel, given[index] as Config, input).outputs,
          first[index],
          `the configuration input ${index + 1} was given is as it was`,
        )
      })
    },
  },

  // holds: step.nothing-outside
  {
    name: 'a step launches, acquires, sets, sends and answers nothing itself: each is an output',
    run: (kernel) => {
      const called: string[] = []
      const work = (): void => void called.push('work')
      const acquire = (): void => void called.push('acquire')
      const release = (): void => void called.push('release')
      const run = (): void => void called.push('run')
      const state = define({
        holds: { thing: { acquire, release } },
        run: { work: run },
        setup: ({ arm, tell }) => {
          arm('t')
          tell({ peer: 'p' }, { type: 'HELLO' })
        },
        arms: { t: { after: 10, expired: () => {} } },
        answers: { SAVE: { work, done: () => 'saved' }, GET: () => 1 },
      })

      const globals = globalThis as Record<string, unknown>
      const names = ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask']
      const real = names.map((name) => globals[name])
      for (const name of names) globals[name] = () => void called.push(name)
      try {
        const b = bench(kernel)
        const started = b.start('s', state)
        const acquiring = only(started, 'acquire')
        ok(acquiring.fn === acquire, 'what to acquire is named in an output')
        ok(only(started, 'launch').fn === run, 'the run to launch is named in an output')
        equal(only(started, 'timer').after, 10, 'the timer to set is an output')
        equal(only(started, 'send'), { kind: 'send', peer: 'p', event: { type: 'HELLO' } }, 'what to send is an output')

        const asked = only(b.ask('s', 'SAVE', 'a', { n: 1 }), 'launch')
        ok(asked.fn === work, 'the work to launch is named in an output')
        equal(asked.input, { n: 1 }, 'with what it is given')
        equal(only(b.ask('s', 'GET', 'b'), 'answer').outcome, { ok: true, value: 1 }, 'an answer is an output')

        b.step({ kind: 'acquired', hold: acquiring.hold, outcome: { ok: true } })
        const stopped = b.stop()
        ok(only(stopped, 'release').fn === release, 'what to release with is named in an output')
        equal(of(stopped, 'abort').length, 2, 'the work in flight is aborted by an output for each')
      } finally {
        names.forEach((name, index) => {
          globals[name] = real[index]
        })
      }
      equal(called, [], 'nothing was called while the steps were worked out')
    },
  },

  // holds: step.takes-only-its-input
  {
    name: 'a step reads no clock and draws no number: its time is its input’s and its identifiers follow',
    run: (kernel) => {
      const seen: number[] = []
      const state = define({
        setup: ({ arm, now }) => {
          seen.push(now)
          arm('t')
        },
        arms: { t: { after: 3, expired: () => {} } },
        run: { work: () => {} },
        on: { NOW: (_event, { now }) => void seen.push(now) },
        answers: { SAVE: { work: () => {}, done: () => 1 } },
      })
      const play = (): unknown => {
        const b = bench(kernel)
        b.now = 40
        return [b.start('s', state), b.event('s', 'NOW'), b.ask('s', 'SAVE', 'a'), b.stop()]
      }

      const globals = globalThis as Record<string, unknown>
      const realDate = globals['Date']
      const realRandom = Math.random
      const refuse = (): never => {
        throw new Error('a step read the clock or drew a random number')
      }
      globals['Date'] = class {
        constructor() {
          refuse()
        }
        static now = refuse
      }
      Math.random = refuse
      let first: unknown
      let second: unknown
      try {
        first = play()
        second = play()
      } finally {
        globals['Date'] = realDate
        Math.random = realRandom
      }
      equal(seen, [40, 41, 40, 41], 'a handler is given the time its input carried')
      equal(second, first, 'the same inputs give the same outputs, identifiers and all')
    },
  },

  // holds: step.whole-or-none
  {
    name: 'a handler that throws or whose change is refused leaves nothing, and the handlers before it keep theirs',
    run: (kernel) => {
      const store = rows()
      const act = (name: string, scope: StepScope): void => {
        store.put(name, 1)
        scope.raise({ type: 'AFTER' })
        scope.tell({ peer: 'p' }, { type: name })
        scope.arm('t')
      }
      const state = define({
        data: { n: 0 },
        initial: 'fine',
        states: {
          fine: {},
          broken: {
            setup: (scope) => {
              act('SETUP', scope)
              throw new Error('no')
            },
          },
        },
        arms: { t: { after: 5, expired: () => {} } },
        on: {
          THROW: (_event, scope) => {
            act('THROW', scope)
            throw new Error('no')
          },
          REFUSED: (_event, scope) => {
            act('REFUSED', scope)
            return { data: { n: 1, nope: 1 } }
          },
          AFTER: () => void store.put('AFTER', 1),
          ENTER: () => ({ at: 'broken', data: { n: 3 } }),
          FIRST: (_event, { raise, tell }) => {
            store.put('FIRST', 1)
            tell({ peer: 'p' }, { type: 'FIRST' })
            raise({ type: 'THROW' })
            return { data: { n: 2 } }
          },
        },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)

      // ENTER moves to a state whose setup throws: the move is undone with it
      for (const [type, outcome] of [
        ['THROW', 'threw'],
        ['REFUSED', 'refused'],
        ['ENTER', 'threw'],
      ] as const) {
        const out = b.event('s', type)
        equal(store.all(), {}, `${type} left no row`)
        equal(of(out, 'send'), [], `${type} sent nothing`)
        equal(of(out, 'timer'), [], `${type} set no timer`)
        equal(
          b.read('s'),
          { at: 'fine', data: { n: 0 }, pending: {}, armed: { t: false } },
          `${type} changed no data and moved nowhere`,
        )
        equal([of(out, 'publish'), logOf(out)?.changed], [[], {}], `${type} shows readers nothing`)
        equal(
          logOf(out)?.handled,
          [{ ref: 's', kind: 'event', name: type, outcome }],
          `what ${type} raised was not handled`,
        )
        equal(of(out, 'defect').length, 1, `${type} is reported`)
      }

      const out = b.event('s', 'FIRST')
      equal(store.all(), { FIRST: 1 }, 'the row the first handler wrote is kept, and the failed one’s is not')
      equal(
        of(out, 'send').map((send) => send.event.type),
        ['FIRST'],
        'what the first handler said is kept',
      )
      equal(b.read('s')?.data, { n: 2 }, 'the first handler’s change is kept')
      equal(
        logOf(out)?.handled.map((handled) => `${handled.name} ${handled.outcome}`),
        ['FIRST ok', 'THROW threw'],
        'both ran in the one step',
      )
    },
  },

  // holds: step.stale-takes-none
  {
    name: 'a delivery for what its state no longer holds takes no step',
    run: (kernel) => {
      const ran: string[] = []
      const state = define({
        initial: 'a',
        states: {
          a: {
            run: { work: () => {}, done: () => void ran.push('run') },
            arms: { t: { after: 5, expired: () => void ran.push('expired') } },
            on: { ARM: (_event, { arm }) => arm('t'), LEAVE: () => ({ at: 'b' }), PING: () => {} },
          },
          b: { on: { PING: () => {} } },
        },
      })
      const b = bench(kernel)
      const run = only(b.start('s', state), 'launch').work
      const first = only(b.event('s', 'ARM'), 'timer').timer
      const armed = b.event('s', 'ARM')
      const second = only(armed, 'timer').timer
      const number = logOf(armed)?.number as number
      const before = kernel.snapshot(b.config)

      const none = [
        b.step({ kind: 'expired', timer: first }),
        b.step({ kind: 'expired', timer: 9999 }),
        b.settle(9999),
        b.step({ kind: 'acquired', hold: 9999, outcome: { ok: true } }),
        b.step({ kind: 'released', hold: 9999, outcome: { ok: true } }),
      ]
      for (const out of none) equal(logOf(out), undefined, 'nothing is logged')
      equal(ran, [], 'no handler ran')
      equal(kernel.snapshot(b.config), before, 'nothing changed')
      equal(logOf(b.event('s', 'PING'))?.number, number + 1, 'no step number was used')

      b.step({ kind: 'expired', timer: second })
      equal(ran, ['expired'], 'the timer that is still set is handled')

      // Judged when its turn comes: the work settles after its state was left
      b.event('s', 'LEAVE')
      equal(logOf(b.settle(run)), undefined, 'work whose state was left takes no step when it settles')
      equal(logOf(b.settle(run)), undefined, 'and none when it is delivered again')
      equal(ran, ['expired'], 'its done never ran')
      equal(logOf(b.event('s', 'PING'))?.number, number + 4, 'and no step number was used')
    },
  },

  // holds: step.runaway-halts
  {
    name: 'a step that passes its budget is halted with what it had accepted, and the next input is taken',
    run: (kernel) => {
      const state = define({
        data: { n: 0 },
        on: {
          LOOP: (_event, { data, raise }) => {
            raise({ type: 'LOOP' })
            return { data: { n: num(data.n) + 1 } }
          },
          SET: () => ({ data: { n: -1 } }),
        },
      })
      const b = bench(kernel, { limits: { budget: 5 } })
      b.start('s', state)
      const out = b.event('s', 'LOOP')
      equal(logOf(out)?.status, 'halted', 'the step ends as halted')
      equal(logOf(out)?.handled.length, 5, 'having run its budget of handlers')
      equal(of(out, 'defect').length, 1, 'and is reported')
      equal(b.read('s')?.data, { n: 5 }, 'what it had accepted is committed')

      const next = b.event('s', 'SET')
      equal(logOf(next)?.status, 'committed', 'a later input is taken')
      equal(b.read('s')?.data, { n: -1 }, 'and handled')
    },
  },

  // holds: step.whole-or-none
  {
    name: 'a handler that throws is reported with what it threw, and a refused change with no error',
    run: (kernel) => {
      const thrown = new Error('no')
      const state = define({
        on: {
          THROW: () => {
            throw thrown
          },
          REFUSED: () => ({ at: 'nowhere' }),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const threw = b.event('s', 'THROW')
      const reported = only(threw, 'defect')
      ok(reported.error === thrown, 'a throw is reported with what was thrown')
      equal([reported.ref, reported.step], ['s', logOf(threw)?.number], 'naming the state and the step')
      ok(
        !('error' in only(b.event('s', 'REFUSED'), 'defect')),
        'and a change that is refused is reported with no error',
      )
    },
  },

  // holds: step.stale-takes-none
  {
    name: 'an input that does nothing gives back the configuration it was given, and what is held settles once',
    run: (kernel) => {
      const told: string[] = []
      const state = define({
        initial: 'holding',
        states: {
          holding: {
            holds: { h: { acquire: () => {}, release: () => {}, acquired: () => void told.push('acquired') } },
            on: { FREE: () => ({ at: 'free' }) },
          },
          free: {},
        },
      })
      const b = bench(kernel)
      const hold = only(b.start('s', state), 'acquire').hold
      const nothing: Body[] = [
        { kind: 'event', to: 'nowhere', event: { type: 'ANY' } },
        { kind: 'event', to: 's', event: { type: 'UNHANDLED' } },
        { kind: 'expired', timer: 9999 },
        { kind: 'landed', work: 9999 },
        { kind: 'settled', work: 9999, outcome: { ok: true, value: undefined } },
        { kind: 'acquired', hold: 9999, outcome: { ok: true } },
        { kind: 'released', hold, outcome: { ok: true } },
        { kind: 'asker-gone', from: 'nobody' },
        { kind: 'stop', ref: 'nowhere' },
        { kind: 'progress', work: 9999, updates: [1] },
        { kind: 'reported', hold: 9999, event: { type: 'ANY' } },
      ]
      for (const input of nothing) {
        const stepped = kernel.step(b.config, { ...input, at: 1000 } as Input)
        ok(stepped.config === b.config, `${input.kind}: the configuration is the one given`)
        equal(of(stepped.outputs, 'log'), [], `${input.kind}: and no step is logged`)
      }
      equal(
        of(kernel.step(b.config, { kind: 'stop', ref: 'nowhere', at: 1000 }).outputs, 'stopped'),
        [{ kind: 'stopped', ref: 'nowhere', gaveUp: [] }],
        'a stop of nothing has finished as it is asked for',
      )

      b.step({ kind: 'acquired', hold, outcome: { ok: true } })
      equal(logOf(b.step({ kind: 'acquired', hold, outcome: { ok: true } })), undefined, 'acquired again takes no step')
      equal(told, ['acquired'], 'and its state is told once')
      b.step({ kind: 'released', hold, outcome: { ok: true } })
      equal(of(b.event('s', 'FREE'), 'release').length, 1, 'and what was not being released is still held')
    },
  },

  // holds: step.runaway-halts
  {
    name: 'a halted step drops what it had not reached, whatever that is, and does not throw',
    run: (kernel) => {
      const state = define({
        on: {
          GO: (_event, { raise }) => {
            raise({ type: 'GO' })
            raise({ type: 'OTHER' })
            raise({ type: 'GO' })
          },
        },
      })
      const b = bench(kernel, { limits: { budget: 1 } })
      b.start('s', state)
      const out = b.event('s', 'GO')
      equal(logOf(out)?.status, 'halted', 'the step is halted')
      equal(
        of(out, 'trace').filter((trace) => trace.about === 'dropped').length,
        3,
        'and each event it had not reached is dropped, whether or not anything handles it',
      )
      equal(logOf(b.event('s', 'GO'))?.status, 'halted', 'and the next input is taken')
    },
  },

  // holds: step.runaway-halts
  {
    name: 'an ask a halted step had not reached ends as failed',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        states: {
          a: { postpones: ['GET'], on: { GO: () => ({ at: 'b' }) } },
          b: { answers: { GET: () => 1 } },
        },
      })
      const b = bench(kernel, { limits: { budget: 1 } })
      b.start('s', state)
      b.ask('s', 'GET', 'asker')
      const out = b.event('s', 'GO')
      equal(logOf(out)?.status, 'halted', 'the step that moved had no budget left for what was kept')
      const [outcome] = answersTo(out, 'asker')
      ok(outcome !== undefined && !outcome.ok && outcome.failure.kind === 'failed', 'so the ask ends as failed')
      equal(answersTo(b.ask('s', 'GET', 'next'), 'next'), [{ ok: true, value: 1 }], 'and the next is answered')
    },
  },

  // holds: step.runaway-halts
  {
    name: 'the budget is looked at before each handler a step begins, and the exits a move runs count against it whole',
    run: (kernel) => {
      const ran: string[] = []
      const cleanup = (name: string) => () => void ran.push(name)
      const state = define({
        initial: 'a',
        on: {
          GO: () => ({ at: 'b' }),
          LOUD: (_event, { raise }) => {
            raise({ type: 'AFTER' })
            return { at: 'b' }
          },
          AFTER: () => void ran.push('after'),
          BACK: () => ({ at: 'a' }),
        },
        states: {
          a: {
            initial: 'mid',
            exit: cleanup('one'),
            states: {
              mid: {
                initial: 'leaf',
                exit: cleanup('two'),
                states: {
                  leaf: { exit: cleanup('three') },
                },
              },
            },
          },
          b: {},
        },
      })
      const b = bench(kernel, { limits: { budget: 3 } })
      b.start('s', state)
      const moved = b.event('s', 'GO')
      equal(
        [logOf(moved)?.status, logOf(moved)?.handled.length, ran, b.read('s')?.at, of(moved, 'defect')],
        ['committed', 4, ['three', 'two', 'one'], 'b', []],
        'three exits under a budget of 3: the move is not halted partway, and runs each of them whole, as a handler',
      )
      b.event('s', 'BACK')
      ran.length = 0
      const loud = b.event('s', 'LOUD')
      equal(
        [logOf(loud)?.status, logOf(loud)?.handled.length, ran, of(loud, 'defect').map((one) => one.message)],
        [
          'halted',
          4,
          ['three', 'two', 'one'],
          ['the step ran 4 handlers, and its budget is 3, so it was halted with more to handle'],
        ],
        'and once they have spent it, what the move said is not begun, and the defect counts what ran',
      )
    },
  },

  // holds: step.named-run
  {
    name: 'an event or ask naming a run is taken only by that run, never by a restarted state, a restarted child, or an invalid run',
    run: (kernel) => {
      const counter = define({
        data: { n: 0, tag: '' },
        initial: 'a',
        states: {
          a: { on: { MOVE: () => ({ at: 'b' }) } },
          b: { on: { BACK: () => ({ at: 'a' }) } },
        },
        on: { INC: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) },
        answers: { GET: (_args, { data }) => data['n'] },
      })
      const parent = define({
        data: { tag: 'first' },
        starts: {
          kid: {
            from: ['tag'],
            args: (data) => ({ tag: data['tag'] }),
            state: counter,
          },
        },
        on: { RETAG: (event) => ({ data: { tag: (event as unknown as { readonly tag: string }).tag } }) },
      })

      const b = bench(kernel)
      equal(b.run('s'), undefined, 'nothing running has no run')
      b.start('s', counter)
      const run1 = b.run('s')
      ok(typeof run1 === 'number' && run1 > 0, 'a started state has a positive run number')
      ok(!('run' in (b.read('s') ?? {})), 'Value itself is unchanged and carries no run field')

      // Moving between own states keeps the same run
      b.event('s', 'MOVE')
      equal(b.run('s'), run1, 'moving between own states keeps the run')
      const hitAfterMove = b.step({ kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
      equal(logOf(hitAfterMove)?.handled.length, 1, 'event naming the run is taken after a move')
      equal(b.read('s')?.data['n'], 1, 'counter incremented by named-run event')
      const askAfterMove = b.step({ kind: 'ask', to: 's', name: 'GET', args: {}, from: 'a1', run: run1 })
      equal(answersTo(askAfterMove, 'a1'), [{ ok: true, value: 1 }], 'ask naming the run is answered after a move')

      // Stopped: naming run1 says the run has ended (not "nothing runs there")
      b.stop('s')
      equal(b.run('s'), undefined, 'a stopped state has no run')
      const evStopped = b.step({ kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
      const evStoppedTrace = only(evStopped, 'trace')
      equal(evStoppedTrace.about, 'ignored', 'named-run event to stopped state is ignored')
      equal(
        evStoppedTrace.line,
        's: the run named for INC has ended',
        'named-run event to stopped state names the ended run, not nothing runs there',
      )
      equal(of(evStopped, 'log'), [], 'ignored named-run event logs no step')
      const askStopped = b.step({ kind: 'ask', to: 's', name: 'GET', args: {}, from: 'a2', run: run1 })
      equal(
        answersTo(askStopped, 'a2'),
        [{ ok: false, failure: { kind: 'unavailable', message: 'the run named at s to answer GET has ended' } }],
        'named-run ask to stopped state fails unavailable naming the ended run',
      )

      // Started again at the same address: a new run; run1 reaches nothing, by-place reaches run2
      b.start('s', counter)
      const run2 = b.run('s')
      ok(typeof run2 === 'number' && run2 !== run1, 'a state started again gets another run')
      const evOld = b.step({ kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
      equal(
        only(evOld, 'trace'),
        { kind: 'trace', about: 'ignored', line: 's: the run named for INC has ended' },
        'stale named-run event emits ignored trace naming the ended run',
      )
      equal(of(evOld, 'log'), [], 'stale named-run event takes no step')
      equal(b.read('s')?.data['n'], 0, 'the new run was untouched by the old run event')
      const askOld = b.step({ kind: 'ask', to: 's', name: 'GET', args: {}, from: 'a3', run: run1 })
      equal(
        answersTo(askOld, 'a3'),
        [{ ok: false, failure: { kind: 'unavailable', message: 'the run named at s to answer GET has ended' } }],
        'stale named-run ask fails unavailable naming the ended run',
      )
      equal(of(askOld, 'defect'), [], 'ended run ask is not a defect')

      // By place (no run) reaches run2
      b.event('s', 'INC')
      equal(b.read('s')?.data['n'], 1, 'an event by place reaches the new run')
      equal(
        answersTo(b.ask('s', 'GET', 'a4', {}), 'a4'),
        [{ ok: true, value: 1 }],
        'an ask by place reaches the new run',
      )

      // Invalid run values (NaN, negative, text, null, object, symbol, hostile toPrimitive) reach nothing with no defect
      const hostileRun = {
        [Symbol.toPrimitive]() {
          throw new Error('must not coerce run')
        },
      }
      const badRuns: unknown[] = [Number.NaN, -1, '1', null, {}, Symbol('run'), hostileRun]
      for (let i = 0; i < badRuns.length; i++) {
        const badRun = badRuns[i]
        const badEv = b.step({ kind: 'event', to: 's', event: { type: 'INC' }, run: badRun as number })
        equal(
          only(badEv, 'trace'),
          { kind: 'trace', about: 'ignored', line: 's: the run named for INC has ended' },
          `bad run #${i} event emits ignored trace`,
        )
        equal(of(badEv, 'defect'), [], `bad run #${i} event raises no defect`)
        equal(of(badEv, 'log'), [], `bad run #${i} event takes no step`)
        const badAsk = b.step({
          kind: 'ask',
          to: 's',
          name: 'GET',
          args: {},
          from: `bad-${i}`,
          run: badRun as number,
        })
        equal(
          answersTo(badAsk, `bad-${i}`),
          [{ ok: false, failure: { kind: 'unavailable', message: 'the run named at s to answer GET has ended' } }],
          `bad run #${i} ask fails unavailable`,
        )
        equal(of(badAsk, 'defect'), [], `bad run #${i} ask raises no defect`)
      }
      equal(b.read('s')?.data['n'], 1, 'none of the invalid runs ran a handler')

      // Child begun again with other arguments is another run
      b.start('p', parent)
      const kidRun1 = b.run('p/kid')
      ok(typeof kidRun1 === 'number' && kidRun1 > 0, 'started child has a positive run number')
      b.event('p', { type: 'RETAG', tag: 'second' } as AnyEvent)
      const kidRun2 = b.run('p/kid')
      ok(typeof kidRun2 === 'number' && kidRun2 !== kidRun1, 'a child begun again with other args gets another run')
      const staleKidEv = b.step({ kind: 'event', to: 'p/kid', event: { type: 'INC' }, run: kidRun1 })
      equal(
        only(staleKidEv, 'trace'),
        {
          kind: 'trace',
          about: 'ignored',
          line: 'p/kid: the run named for INC has ended',
        },
        'event naming the old child run emits ignored trace',
      )
      equal(b.read('p/kid')?.data['n'], 0, 'the restarted child did not take the old run event')
      b.step({ kind: 'event', to: 'p/kid', event: { type: 'INC' }, run: kidRun2 })
      equal(b.read('p/kid')?.data['n'], 1, 'the restarted child takes an event naming its new run')
    },
  },

  // holds: step.named-run
  {
    name: 'a postponed event naming a run is handled after a move in that run, and never by a later run after stop',
    run: (kernel) => {
      const def = define({
        data: { n: 0 },
        initial: 'busy',
        states: {
          busy: {
            postpones: ['INC'],
            on: { READY: () => ({ at: 'ready' }) },
          },
          ready: {
            on: { INC: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', def)
      const run1 = b.run('s')!
      // Postponed in busy, then moved to ready within the same run -> handled
      b.step({ kind: 'event', to: 's', event: { type: 'INC' }, run: run1 })
      equal(b.read('s')?.data['n'], 0, 'postponed event has not run while in busy')
      b.event('s', 'READY')
      equal(b.read('s')?.data['n'], 1, 'postponed event naming the run runs when its own run leaves busy')

      // Now restart in busy, postpone an event naming run2, stop, start run3, move run3 to ready -> never handled
      b.stop('s')
      b.start('s', def)
      const run2 = b.run('s')!
      b.step({ kind: 'event', to: 's', event: { type: 'INC' }, run: run2 })
      b.stop('s')
      b.start('s', def)
      b.event('s', 'READY')
      equal(b.read('s')?.data['n'], 0, 'postponed event from a stopped run is never handled by a later run')
    },
  },
]
