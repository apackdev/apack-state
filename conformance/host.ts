// What the kernel holds whatever its host does: addresses, time, limits and the log.
import { execute, History } from '../contract/ownership.ts'
import { define, given, type Def, type Input, type Output } from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const num = (value: unknown): number => value as number

export const host: readonly Case[] = [
  // holds: host.time-never-goes-back
  {
    name: 'a step is never given a time earlier than the step before it',
    run: (kernel) => {
      const seen: number[] = []
      const state = define({ on: { NOW: (_event, { now }) => void seen.push(now) } })
      const history = new History(kernel)
      let config = kernel.create()
      const at = (
        time: number,
        input: Input extends infer I ? (I extends unknown ? Omit<I, 'at'> : never) : never,
      ): readonly Output[] => {
        const stepped = execute(history, kernel, config, { ...input, at: time } as Input)
        config = stepped.config
        return stepped.outputs
      }
      at(10, { kind: 'start', ref: 's', state })
      const logs = [20, 5, 30].map((time) => logOf(at(time, { kind: 'event', to: 's', event: { type: 'NOW' } }))?.now)
      equal(seen, [20, 20, 30], 'an input stamped earlier is given the time of the step before it')
      equal(logs, [20, 20, 30], 'and logged with it')
    },
  },

  // holds: handle.is-an-address
  {
    name: 'an address reaches whatever runs there now: nothing, then one run, then the next',
    run: (kernel) => {
      const fired: string[] = []
      const state = define({
        data: { n: given },
        setup: ({ arm }) => arm('t'),
        arms: { t: { after: 5, expired: () => void fired.push('t') } },
        answers: { GET: (_args, { data }) => data['n'] },
      })
      const b = bench(kernel)
      const unavailable = (from: string): boolean => {
        const [outcome] = answersTo(b.ask('x', 'GET', from), from)
        return outcome !== undefined && !outcome.ok && outcome.failure.kind === 'unavailable'
      }
      equal(b.read('x'), undefined, 'read while nothing runs there it gives nothing')
      ok(unavailable('before'), 'and an ask to it ends as unavailable')
      equal(logOf(b.event('x', 'ANY')), undefined, 'and an event to it takes no step')

      const first = only(b.start('x', state, { n: 1 }), 'timer').timer
      equal(
        answersTo(b.ask('x', 'GET', 'first'), 'first'),
        [{ ok: true, value: 1 }],
        'it reaches what is started there',
      )
      const refused = b.start('x', state, { n: 3 })
      equal([of(refused, 'defect').length, b.read('x')?.data], [1, { n: 1 }], 'a second start there is refused')

      b.stop('x')
      equal(b.read('x'), undefined, 'once that has stopped it gives nothing again')
      ok(unavailable('between'), 'and answers nothing')

      const second = only(b.start('x', state, { n: 2 }), 'timer').timer
      equal(
        answersTo(b.ask('x', 'GET', 'second'), 'second'),
        [{ ok: true, value: 2 }],
        'and it reaches what is started there next',
      )
      b.step({ kind: 'expired', timer: first })
      equal(fired, [], 'which nothing owed to the run before reaches')
      b.step({ kind: 'expired', timer: second })
      equal(fired, ['t'], 'and what it is owed does')
    },
  },

  // holds: drain.stop-is-never-refused
  {
    name: 'a system that has taken every step its limit allows refuses what comes and still takes a stop',
    run: (kernel) => {
      const state = define({
        data: { n: 0 },
        on: { INC: (_event, { data }) => ({ data: { n: num(data['n']) + 1 } }) },
        answers: { GET: () => 1 },
      })
      const b = bench(kernel, { limits: { steps: 2 } })
      b.start('s', state)
      b.event('s', 'INC')

      const refused = b.event('s', 'INC')
      equal([logOf(refused), b.read('s')?.data], [undefined, { n: 1 }], 'an event past the limit takes no step')
      equal(of(refused, 'defect').length, 1, 'and the first refusal is reported')
      equal(of(b.event('s', 'INC'), 'defect'), [], 'and no later one')
      const [outcome] = answersTo(b.ask('s', 'GET', 'q'), 'q')
      ok(
        outcome !== undefined && !outcome.ok && outcome.failure.kind === 'unavailable',
        'an ask past the limit ends as unavailable',
      )
      equal(
        [logOf(b.start('other', state)), b.read('other')],
        [undefined, undefined],
        'a start past the limit is no step either, and nothing is started',
      )

      const stopped = b.stop()
      equal(
        logOf(stopped)?.handled,
        [{ ref: 's', kind: 'stop', name: 'stop', outcome: 'ok' }],
        'a stop is still taken, as a step',
      )
      equal(b.read('s'), undefined, 'and stops what runs')
      equal(of(stopped, 'stopped').length, 1, 'and finishes')
    },
  },

  // holds: log.one-for-each-step
  {
    name: 'every step is logged once, with what began it, what changed, what left and how it ended',
    run: (kernel) => {
      const state = define({
        data: { n: 0 },
        initial: 'a',
        answers: { GET: (_args, { data }) => data['n'] },
        states: {
          a: {
            on: {
              GO: (_event, { tell }) => {
                tell({ peer: 'p' }, { type: 'WENT' })
                tell({ peer: 'q' }, { type: 'WENT' })
                return { at: 'b', data: { n: 1 } }
              },
            },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      const steps = [b.start('s', state), b.event('s', 'GO'), b.ask('s', 'GET', 'q'), b.stop()]
      const none = b.event('s', 'GO')
      equal(of(none, 'log'), [], 'an input that takes no step is not logged')

      for (const out of steps) {
        equal(of(out, 'log').length, 1, 'a step is logged once')
        ok(out.at(-1)?.kind === 'log', 'after everything else it made')
        const left: Record<string, number> = {}
        for (const output of out) if (output.kind !== 'log') left[output.kind] = (left[output.kind] ?? 0) + 1
        equal(logOf(out)?.left, left, 'with how many of each output left')
      }
      const logs = steps.map((out) => logOf(out))
      equal(
        logs.map((log) => [log?.number, log?.began, log?.status]),
        [
          [1, 'start', 'committed'],
          [2, 'event', 'committed'],
          [3, 'ask', 'committed'],
          [4, 'stop', 'committed'],
        ],
        'numbered in order, with what began each and how it ended',
      )
      equal(logs[1]?.handled, [{ ref: 's', kind: 'event', name: 'GO', outcome: 'ok' }], 'what was handled')
      equal(
        logs[1]?.changed,
        { s: { fields: ['n'], moved: true, at: 'b', pending: false, armed: false } },
        'and what changed',
      )
      equal(logs[2]?.changed, {}, 'which may be nothing')
      equal(logs[3]?.changed['s']?.at, undefined, 'or a state that is gone')
    },
  },

  // holds: log.one-for-each-step
  {
    name: 'a step’s log names each state it changed once, with every field that changed and whether it moved',
    run: (kernel) => {
      const state = define({
        data: { n: 0, m: 0 },
        initial: 'a',
        on: {
          BOTH: (_event, { raise }) => {
            raise({ type: 'M' })
            return { data: { n: 1 } }
          },
          M: () => ({ data: { m: 1 } }),
          MOVE: (_event, { raise }) => {
            raise({ type: 'N' })
            return { at: 'b' }
          },
          N: () => ({ data: { n: 2 } }),
          EMPTY: () => ({ data: {} }),
        },
        states: { a: { data: { inA: 0 } }, b: { data: { inB: 0 } } },
      })
      const b = bench(kernel)
      b.start('s', state)
      equal(
        logOf(b.event('s', 'BOTH'))?.changed,
        { s: { fields: ['m', 'n'], moved: false, at: 'a', pending: false, armed: false } },
        'the fields two handlers changed are named together, in order, and nothing moved',
      )
      equal(
        logOf(b.event('s', 'MOVE'))?.changed,
        { s: { fields: ['inA', 'inB', 'n'], moved: true, at: 'b', pending: false, armed: false } },
        'a move names the fields of the states it left and entered, and stays a move whatever follows',
      )
      const empty = b.event('s', 'EMPTY')
      equal([logOf(empty)?.changed, of(empty, 'publish')], [{}, []], 'and a change of no field changes nothing')
    },
  },

  // holds: handle.stop-leaves-in-order
  {
    name: 'a stop leaves each path innermost first, what started last first, and says once that it has finished',
    run: (kernel) => {
      const entered: string[] = []
      const marked = (name: string): Pick<Def, 'setup' | 'arms'> => ({
        setup: ({ ref, arm }) => {
          entered.push(`${ref} ${name}`)
          arm(name)
        },
        arms: { [name]: { after: 1, expired: () => {} } },
      })
      const nested = define({ ...marked('outer'), initial: 'in', states: { in: marked('inner') } })
      const keeper = define({ postpones: ['GET'] })
      const b = bench(kernel)
      // Addresses that read as numbers, started out of their order, so nothing but when each started orders them
      const timers = [...of(b.start('2', nested), 'timer'), ...of(b.start('1', nested), 'timer')]
      const names = new Map(timers.map((timer, index) => [timer.timer, entered[index]]))
      b.start('z', keeper)
      b.ask('z', 'GET', 'asker')

      const one = b.stop('z')
      equal(of(one, 'stopped'), [{ kind: 'stopped', ref: 'z', gaveUp: [] }], 'a stop of one state finishes, naming it')
      equal(of(one, 'publish'), [{ kind: 'publish', changed: ['z'] }], 'and readers are shown it has gone')
      const [outcome] = answersTo(one, 'asker')
      ok(outcome !== undefined && !outcome.ok && outcome.failure.kind === 'unavailable', 'what it kept ends')
      equal([b.read('z'), b.read('1')?.at, b.read('2')?.at], [undefined, 'in', 'in'], 'and nothing else is stopped')

      const all = b.stop()
      equal(
        of(all, 'untimer').map((untimer) => names.get(untimer.timer)),
        ['1 inner', '1 outer', '2 inner', '2 outer'],
        'a stop of everything leaves what started last first, each innermost first',
      )
      equal(
        logOf(all)?.handled.map((handled) => handled.ref),
        ['1', '2'],
        'as one step',
      )
      equal(of(all, 'stopped'), [{ kind: 'stopped', ref: undefined, gaveUp: [] }], 'and finishes once, naming none')
      equal(kernel.snapshot(b.config), {}, 'with nothing left running')

      const none = b.stop()
      equal([of(none, 'stopped').length, logOf(none)], [1, undefined], 'a stop of nothing finishes and takes no step')
    },
  },

  // holds: host.step-limit
  {
    name: 'past the limit on steps what was launched still settles, with no handler and no step',
    run: (kernel) => {
      const ran: string[] = []
      const state = define({
        setup: ({ arm }) => arm('t'),
        arms: { t: { after: 1, expired: () => void ran.push('expired') } },
        holds: { h: { acquire: () => {}, release: () => {}, acquired: () => void ran.push('acquired') } },
        answers: { SAVE: { work: () => {}, done: () => void ran.push('done') } },
        on: { CHANGED: () => void ran.push('reported') },
      })
      const b = bench(kernel, { limits: { steps: 2 } })
      const started = b.start('s', state)
      const work = only(b.ask('s', 'SAVE', 'asker'), 'launch').work
      const late = [
        b.step({ kind: 'reported', hold: only(started, 'acquire').hold, event: { type: 'CHANGED' } }),
        b.step({ kind: 'acquired', hold: only(started, 'acquire').hold, outcome: { ok: true } }),
        b.step({ kind: 'expired', timer: only(started, 'timer').timer }),
        b.settle(work),
      ]
      equal(
        late.map((out) => logOf(out)),
        [undefined, undefined, undefined, undefined],
        'each is taken in no step',
      )
      equal(ran, [], 'and runs no handler')
      const [outcome] = answersTo(late[3] ?? [], 'asker')
      ok(
        outcome !== undefined && !outcome.ok && outcome.failure.kind === 'unavailable',
        'the asker is told unavailable',
      )

      const stopped = b.stop()
      equal(
        [of(stopped, 'release').length, of(stopped, 'untimer'), of(stopped, 'abort')],
        [1, [], []],
        'what settled is known to have: the hold is released, and no timer or work is still owed',
      )
      const released = b.step({ kind: 'released', hold: only(stopped, 'release').hold, outcome: { ok: true } })
      equal(of(released, 'stopped').length, 1, 'and the stop finishes')
    },
  },
]
