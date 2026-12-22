// Moving: which states a move leaves and enters, and what becomes of their fields.
import { define, given, type AnyEvent, type Data, type Def, type Output } from '../contract/index.ts'
import { bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const num = (value: unknown): number => value as number
const carrying = (type: string, value: unknown): AnyEvent => Object.assign({ type }, { value })
const carried = (event: AnyEvent): Record<string, unknown> =>
  (event as AnyEvent & { value: Record<string, unknown> }).value

export const path: readonly Case[] = [
  // holds: path.leaves-then-enters
  {
    name: 'a move leaves what its new path does not share, innermost first, and enters the rest, outermost first',
    run: (kernel) => {
      const entered: string[] = []
      // Each state sets a timer of its own as it is entered, so the timers taken back are the states left, in order
      const marked = (name: string): Pick<Def, 'setup' | 'arms'> => ({
        setup: ({ arm }) => {
          entered.push(name)
          arm(name)
        },
        arms: { [name]: { after: 1, expired: () => {} } },
      })
      const state = define({
        ...marked('root'),
        data: { pick: 'y' },
        initial: 'a',
        on: {
          TO_DEEP: () => ({ at: 'a.x' }),
          TO_A: () => ({ at: 'a' }),
          TO_B: () => ({ at: 'b' }),
          TO_ROOT: () => ({ at: '' }),
          TO_NOWHERE: () => ({ at: 'a.z' }),
        },
        states: {
          a: {
            ...marked('a'),
            initial: (data) => data['pick'] as string,
            states: {
              x: { ...marked('a.x'), initial: 'deep', states: { deep: marked('a.x.deep') } },
              y: marked('a.y'),
            },
          },
          b: marked('b'),
        },
      })
      const b = bench(kernel)
      const names = new Map<number, string>()
      /** The states an input entered and left, each in order, and where the path is after. */
      const move = (out: readonly Output[]): unknown => {
        const came = entered.splice(0)
        const order = out.map((output) => output.kind).filter((kind) => kind === 'timer' || kind === 'untimer')
        const first = order.indexOf('timer')
        ok(first === -1 || order.lastIndexOf('untimer') < first, 'every state left is left before any is entered')
        of(out, 'timer').forEach((timer, index) => names.set(timer.timer, came[index] as string))
        return {
          entered: came,
          left: of(out, 'untimer').map((untimer) => names.get(untimer.timer)),
          at: b.read('s')?.at,
        }
      }

      equal(
        move(b.start('s', state)),
        { entered: ['root', 'a', 'a.y'], left: [], at: 'a.y' },
        'a start enters down to the state each starts in',
      )
      equal(
        move(b.event('s', 'TO_DEEP')),
        { entered: ['a.x', 'a.x.deep'], left: ['a.y'], at: 'a.x.deep' },
        'a move leaves only what the new path does not share, and goes on to where its target starts',
      )
      equal(
        move(b.event('s', 'TO_A')),
        { entered: ['a', 'a.y'], left: ['a.x.deep', 'a.x', 'a'], at: 'a.y' },
        'naming a state the path is under leaves it, innermost first, and enters it again, outermost first',
      )
      equal(
        move(b.event('s', 'TO_B')),
        { entered: ['b'], left: ['a.y', 'a'], at: 'b' },
        'and a move across leaves one side and enters the other',
      )

      for (const type of ['TO_ROOT', 'TO_NOWHERE']) {
        const out = b.event('s', type)
        equal(move(out), { entered: [], left: [], at: 'b' }, `${type} moves nowhere`)
        equal(logOf(out)?.handled, [{ ref: 's', kind: 'event', name: type, outcome: 'refused' }], `${type} is refused`)
        equal(of(out, 'defect').length, 1, `${type} is reported`)
      }
    },
  },

  // holds: data.goes-with-its-state
  {
    name: 'a field starts as declared each time its state is entered, is gone when it is left, and is read from inside it',
    run: (kernel) => {
      const saw: Record<string, string[]> = {}
      const state = define({
        data: { root: 0 },
        initial: 'a',
        run: { args: (data) => Object.keys(data), work: () => {} },
        on: {
          WHERE: (_event, { ref, at }) => void (saw['where'] = [ref, at]),
          A: () => ({ at: 'a' }),
          B: () => ({ at: 'b' }),
          BUMP: (_event, { data }) => ({ data: { root: num(data['root']) + 1 } }),
          SEE: (_event, { data }) => void (saw['root'] = Object.keys(data)),
        },
        states: {
          a: {
            data: { count: 0 },
            on: {
              INC: (_event, { data }) => ({ data: { count: num(data['count']) + 1 } }),
              SEE_A: (_event, { data }) => void (saw['a'] = Object.keys(data).sort()),
            },
          },
          b: { data: { other: 'x' } },
        },
      })
      const b = bench(kernel)
      equal(
        only(b.start('s', state), 'launch').input,
        ['root'],
        'the args of what a state declares are made of its fields',
      )
      b.event('s', 'WHERE')
      equal(saw['where'], ['s', 'a'], 'a handler is told where it runs and where the path is')
      delete saw['where']
      b.event('s', 'INC')
      b.event('s', 'INC')
      b.event('s', 'BUMP')
      equal(b.read('s')?.data, { root: 1, count: 2 }, 'the fields of every state on the path are its data')
      b.event('s', 'SEE')
      b.event('s', 'SEE_A')
      equal(
        saw,
        { root: ['root'], a: ['count', 'root'] },
        'a handler reads its own state’s fields and those above, and none below',
      )

      b.event('s', 'B')
      equal(
        b.read('s')?.data,
        { root: 1, other: 'x' },
        'a field is gone when its state is left, and the state entered brings its own',
      )
      b.event('s', 'A')
      equal(b.read('s')?.data, { root: 1, count: 0 }, 'and starts as declared when its state is entered again')
      b.event('s', 'INC')
      b.event('s', 'A')
      equal(b.read('s')?.data, { root: 1, count: 0 }, 'as it does when its state is left and entered in one move')
    },
  },

  // holds: data.given-is-given
  {
    name: 'a state is not started or entered without the fields it marks as given',
    run: (kernel) => {
      const state = define({
        data: { id: given },
        initial: 'a',
        on: { UNSET: () => ({ data: { id: given } }) },
        states: {
          a: { on: { IN: (event) => ({ at: 'b', data: carried(event) }) } },
          b: { data: { name: given }, on: { OUT: () => ({ at: 'a' }) } },
        },
      })
      const b = bench(kernel)
      const ungiven = b.start('s', state)
      equal(
        [b.read('s'), of(ungiven, 'defect').length],
        [undefined, 1],
        'a start that does not give the field starts nothing',
      )
      b.start('s', state, { id: 7 })
      equal(b.read('s'), { at: 'a', data: { id: 7 }, pending: {}, armed: {} }, 'and one that gives it starts')

      const refused = b.event('s', carrying('IN', {}))
      equal(
        [b.read('s')?.at, of(refused, 'defect').length],
        ['a', 1],
        'a move that does not give the entered state’s field is refused',
      )
      b.event('s', carrying('IN', { name: 'n' }))
      equal(
        b.read('s'),
        { at: 'b', data: { id: 7, name: 'n' }, pending: {}, armed: {} },
        'and one that gives it is made',
      )

      const unset = b.event('s', 'UNSET')
      equal([b.read('s')?.data['id'], of(unset, 'defect').length], [7, 1], 'and a field is not set back to the mark')
    },
  },

  // holds: data.definition-checked
  {
    name: 'a definition that shadows a field, has nowhere to start or misnames a state is not started',
    run: (kernel) => {
      const wrong: Record<string, Def> = {
        'a field a state above declares': define({ data: { n: 0 }, initial: 'a', states: { a: { data: { n: 1 } } } }),
        'states and no initial': define({ states: { a: {} } }),
        'an initial and no states': define({ initial: 'a' }),
        'an initial that is none of its states': define({ initial: 'b', states: { a: {} } }),
        'the same, deeper': define({ initial: 'a', states: { a: { initial: 'c', states: { b: {} } } } }),
        'a field a state two above declares': define({
          data: { n: 0 },
          initial: 'a',
          states: { a: { initial: 'b', states: { b: { data: { n: 1 } } } } },
        }),
        'a field named __proto__': define({ data: { ['__proto__']: 0 } }),
        'states with no state among them': define({ initial: () => 'a', states: {} }),
        'a state whose name holds a dot': define({ initial: 'a.b', states: { 'a.b': {} } }),
        'a state with no name': define({ initial: '', states: { '': {} } }),
        'a write under a write': define({
          write: { work: () => {}, done: () => {} },
          initial: 'a',
          states: { a: { initial: 'b', states: { b: { write: { work: () => {}, done: () => {} } } } } },
        }),
        'postpones that is not a list': define({ postpones: 'PING' as never, on: { IN: () => {} } }),
        'postpones that lists what is not a name': define({ postpones: ['A', 1] as never }),
        'a write with no work': define({ write: {} as never }),
        'a write with no done': define({ write: { work: () => {} } as never }),
        'standing work with no work': define({ run: {} as never }),
        'standing work whose done is no function': define({ run: { work: () => {}, done: 1 } as never }),
        'work whose args is no function': define({ run: { work: () => {}, args: 1 } as never }),
        'a hold with no acquire': define({ holds: { h: { release: () => {} } as never } }),
        'a hold with no release': define({ holds: { h: { acquire: () => {} } as never } }),
        'a hold whose failed is no function': define({
          holds: { h: { acquire: () => {}, release: () => {}, failed: 1 } as never },
        }),
        'an answer that is no function and has no work': define({ answers: { A: {} as never } }),
        'an answer whose done is no function': define({ answers: { A: { work: () => {}, done: 1 } as never } }),
        'an answer with no work': define({ answers: { A: { done: () => {} } as never } }),
        'an answer whose prepare is no function': define({
          answers: { A: { prepare: 1, work: () => {}, done: () => {} } as never },
        }),
        'a handler that is no function': define({ on: { X: 1 as never } }),
        'an internal handler that is no function': define({ internal: { X: 1 as never } }),
        'a timer with no expired': define({ arms: { t: { after: 1 } as never } }),
        'a setup that is no function': define({ setup: 1 as never }),
        'an exit that is no function': define({ initial: 'a', states: { a: { exit: 1 as never } } }),
        'a state inside with one of these': define({ initial: 'a', states: { a: { run: {} as never } } }),
      }
      const b = bench(kernel)
      for (const [what, state] of Object.entries(wrong)) {
        const out = b.start('s', state)
        equal(b.read('s'), undefined, `${what}: nothing is started`)
        equal(of(out, 'defect').length, 1, `${what}: it is a defect`)
        equal(
          logOf(out)?.handled,
          [{ ref: 's', kind: 'start', name: 'start', outcome: 'refused' }],
          `${what}: in a step that says the start was refused`,
        )
      }
      b.start('s', define({ data: { n: 0 }, initial: 'a', states: { a: { data: { m: 1 } } } }))
      equal(b.read('s'), { at: 'a', data: { n: 0, m: 1 }, pending: {}, armed: {} }, 'and one with nothing wrong is')
      const beside = define({
        initial: 'w',
        states: {
          w: {
            postpones: ['X'],
            write: { work: () => {}, done: () => {} },
            answers: { B: { work: () => {}, done: () => 1 } },
          },
          x: {},
        },
      })
      equal(
        [of(b.start('t', beside), 'defect'), b.read('t')?.at],
        [[], 'w'],
        'as is one that postpones a list of names, and one that answers with work beside its write',
      )
      const again = b.start('s', define({ data: { other: 1 } }))
      equal(
        [of(again, 'defect').length, logOf(again)?.handled, b.read('s')?.at],
        [1, [{ ref: 's', kind: 'start', name: 'start', outcome: 'refused' }], 'a'],
        'a start where a state runs already is refused the same way, and what runs there is as it was',
      )
    },
  },

  // holds: path.enters-in-order
  {
    name: 'entering a state acquires what it holds, launches its work and runs its setup, and leaving undoes each',
    run: (kernel) => {
      const write = (): void => {}
      const standing = (): void => {}
      const entry: Pick<Def, 'setup' | 'arms' | 'holds'> = {
        setup: ({ arm, tell }) => {
          arm('t')
          tell({ peer: 'p' }, { type: 'UP' })
        },
        arms: { t: { after: 1, expired: () => {} } },
        holds: { h: { acquire: () => {}, release: () => {} } },
      }
      const state = define({
        initial: 'a',
        on: { B: () => ({ at: 'b' }) },
        states: {
          a: { ...entry, run: { work: standing } },
          b: { ...entry, run: { work: standing }, write: { work: write, done: () => {} } },
        },
      })
      /** What a step made, without what every step makes. */
      const made = (out: readonly Output[]): string[] =>
        out.map((output) => output.kind).filter((kind) => kind !== 'publish' && kind !== 'log')
      const b = bench(kernel)
      const started = b.start('s', state)
      equal(made(started), ['acquire', 'launch', 'timer', 'send'], 'what is held, then the work, then its setup')
      b.step({ kind: 'acquired', hold: only(started, 'acquire').hold, outcome: { ok: true } })

      const moved = b.event('s', 'B')
      equal(
        made(moved),
        ['untimer', 'abort', 'release', 'acquire', 'launch', 'launch', 'timer', 'send'],
        'a move takes back the timers, drops the work and releases what was held, and then enters',
      )
      ok(
        of(moved, 'launch').every((launch, index) => launch.fn === [write, standing][index]),
        'and a write is launched before standing work',
      )
    },
  },
  // holds: path.setup-changes
  {
    name: 'a setup may change its fields at once, and moves once everything its move enters has been entered',
    run: (kernel) => {
      const seen: string[] = []
      const state = define({
        data: { n: 0 },
        initial: 'a',
        on: { GO: () => ({ at: 'b' }) },
        states: {
          a: {},
          b: {
            setup: ({ data, arm, tell }) => {
              seen.push(`b sees ${num(data['n'])}`)
              arm('t')
              tell({ peer: 'p' }, { type: 'B' })
              return { data: { n: num(data['n']) + 1 } }
            },
            arms: { t: { after: 1, expired: () => {} } },
            initial: 'x',
            states: {
              x: {
                setup: ({ data, tell }) => {
                  seen.push(`x sees ${num(data['n'])}`)
                  tell({ peer: 'p' }, { type: 'X' })
                  return { at: 'b.y', data: { n: num(data['n']) + 10 } }
                },
              },
              y: { setup: ({ data }) => void seen.push(`y sees ${num(data['n'])}`) },
            },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const out = b.event('s', 'GO')
      equal(
        seen,
        ['b sees 0', 'x sees 1', 'y sees 11'],
        'a change of its fields is made at once, so what is entered after it sees it, and a move once all is entered',
      )
      equal(b.read('s')?.at, 'b.y', 'the move its setup gave was made')
      equal(
        of(out, 'send').map((send) => send.event.type),
        ['B', 'X'],
        'what each setup told was told inside the move, the setup of what the move left included',
      )
      equal(of(out, 'timer').length, 1, 'and what it armed on a state the move stays in is set')
      equal(
        logOf(out)?.handled.map((one) => [one.kind, one.name, one.outcome]),
        [
          ['entered', 'b.x', 'ok'],
          ['event', 'GO', 'ok'],
        ],
        'one handler ran, a setup being part of the move that enters its state, and the move its setup gave is logged',
      )
    },
  },

  // holds: path.setup-changes
  {
    name: 'a setup change updates a hold that stays and supplies the holds and loads of the state entered next',
    run: (kernel) => {
      const reads = { from: ['n'], args: (data: Data) => data['n'] }
      const hold = { ...reads, acquire() {}, release() {} }
      for (const at of ['outer', 'outer.inner']) {
        const b = bench(kernel)
        const state = define({
          data: { n: 0 },
          holds: { root: { ...hold, update() {} } },
          initial: 'idle',
          on: { GO: () => ({ at }) },
          states: {
            idle: {},
            outer: {
              setup: () => ({ data: { n: 1 } }),
              initial: 'inner',
              states: {
                inner: {
                  holds: { child: hold },
                  loads: { page: { ...reads, work() {}, done() {} } },
                },
              },
            },
          },
        })
        const root = only(b.start('s', state), 'acquire')
        b.step({ kind: 'acquired', hold: root.hold, outcome: { ok: true } })
        const out = b.event('s', 'GO')
        equal(of(out, 'defect'), [], `moving to ${at} succeeds`)
        equal(b.read('s')?.at, 'outer.inner', 'the child is entered')
        const update = only(out, 'update')
        equal([update.hold, update.input], [root.hold, 1], 'the root hold sees the change')
        equal([only(out, 'acquire').input, only(out, 'launch').input], [1, 1], 'both child declarations start once')
      }
    },
  },

  // holds: path.setup-changes
  {
    name: 'the moves setups give are made outermost first, and one whose state an earlier one left is not made',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        on: { GO: () => ({ at: 'b' }) },
        states: {
          a: {},
          b: {
            setup: () => ({ at: 'c' }),
            initial: 'x',
            states: { x: { setup: () => ({ at: 'b.y' }) }, y: {} },
          },
          c: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const out = b.event('s', 'GO')
      equal(b.read('s')?.at, 'c', 'the outer move was made first, and left the inner state')
      equal(
        logOf(out)
          ?.handled.filter((one) => one.kind === 'entered')
          .map((one) => one.name),
        ['b'],
        'and only the move made is logged',
      )
      ok(
        of(out, 'trace').some(
          (trace) => trace.about === 'dropped' && trace.line.startsWith('s:b.x: the move its setup gave was not made'),
        ),
        'the inner one was not made, and a trace says so',
      )
      equal(of(out, 'defect'), [], 'which is no defect')
    },
  },

  // holds: path.setup-changes
  {
    name: 'a compound state starts in the state its initial names from the fields its setup changed',
    run: (kernel) => {
      const seen: string[] = []
      const state = define({
        data: { pick: 'x' },
        initial: 'a',
        on: { GO: () => ({ at: 'p' }) },
        states: {
          a: {},
          p: {
            setup: () => ({ data: { pick: 'y' } }),
            initial: (data) => String(data['pick']),
            states: {
              x: { setup: ({ data }) => void seen.push(`x sees ${String(data['pick'])}`) },
              y: { setup: ({ data }) => void seen.push(`y sees ${String(data['pick'])}`) },
            },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const out = b.event('s', 'GO')
      equal(b.read('s')?.at, 'p.y', 'it starts in the state the changed field names')
      equal(b.read('s')?.data['pick'], 'y', 'which is the field it is in')
      equal(seen, ['y sees y'], 'and only that state is entered')
      equal(of(out, 'defect'), [], 'which is no defect')
    },
  },

  // holds: path.setup-moves-bounded
  {
    name: 'each move a setup gives counts against the budget, and a move whose setups move past it is refused',
    run: (kernel) => {
      const told: string[] = []
      const state = define({
        data: { left: 0 },
        initial: 'a',
        on: { GO: (event) => ({ at: 'b', data: { left: num((event as AnyEvent & { n: number }).n) } }) },
        states: {
          a: {},
          b: {
            setup: ({ data, tell }) => {
              told.push('b')
              tell({ peer: 'p' }, { type: 'B' })
              const left = num(data['left'])
              return left > 0 ? { at: 'b', data: { left: left - 1 } } : undefined
            },
          },
        },
      })
      const b = bench(kernel, { limits: { budget: 3 } })
      b.start('s', state)
      const kept = b.event('s', { type: 'GO', n: 3 } as AnyEvent)
      equal(b.read('s')?.data['left'], 0, 'a move that enters again as many times as the budget is made whole')
      equal(of(kept, 'send').length, 4, 'each setup ran, and what it told was told')
      equal(of(kept, 'defect'), [], 'none of it is halted')

      told.length = 0
      const refused = b.event('s', { type: 'GO', n: 4 } as AnyEvent)
      equal(b.read('s')?.at, 'b', 'one more is refused')
      equal(b.read('s')?.data['left'], 0, 'and nothing of the handler that moved is kept')
      equal(of(refused, 'send'), [], 'what its setups told was taken back with it')
      equal(logOf(refused)?.handled[0]?.outcome, 'refused', 'the handler that made the move is refused')
      ok(
        of(refused, 'defect').some((defect) => defect.message.includes("the step's budget")),
        'a defect that names the budget',
      )

      // A move its setup gives counts as a handler run, so the step is halted before the next
      const counted = define({
        initial: 'a',
        on: { GO: (_event, { raise }) => (raise({ type: 'NEXT' }), { at: 'b' }), NEXT: () => {} },
        states: { a: {}, b: { setup: () => ({ at: 'c' }) }, c: {} },
      })
      const c = bench(kernel, { limits: { budget: 2 } })
      c.start('s', counted)
      const halted = c.event('s', 'GO')
      equal(c.read('s')?.at, 'c', 'the move its setup gave was made')
      equal(logOf(halted)?.status, 'halted', 'and counted, so the raised event had no budget left')
    },
  },

  // holds: path.setup-moves-bounded
  {
    name: 'setups that move to each other are refused by the budget, whatever the budget and however deep the call',
    run: (kernel) => {
      const state = define({
        initial: 'idle',
        on: { GO: () => ({ at: 'a' }) },
        // Each is left through an exit, a handler run inside the move
        states: {
          idle: {},
          a: { setup: () => ({ at: 'b' }), exit: () => undefined },
          b: { setup: () => ({ at: 'a' }), exit: () => undefined },
        },
      })
      const deep = (frames: number, call: () => readonly Output[]): readonly Output[] =>
        frames === 0 ? call() : deep(frames - 1, call)
      for (const [budget, frames] of [
        [undefined, 0],
        [100000, 0],
        [undefined, 1000],
      ] as const) {
        const b = bench(kernel, budget === undefined ? {} : { limits: { budget } })
        b.start('s', state)
        const out = deep(frames, () => b.event('s', 'GO'))
        const said = `at ${budget === undefined ? 'the default budget' : `a budget of ${budget}`}, ${frames} frames deep`
        equal(b.read('s')?.at, 'idle', `the move is taken back, ${said}`)
        equal(logOf(out)?.handled.at(-1)?.outcome, 'refused', `the handler that made it is refused, ${said}`)
        ok(
          of(out, 'defect').some((defect) => defect.message.includes("the step's budget")),
          `by a defect that names the budget, ${said}`,
        )
      }
    },
  },
]
