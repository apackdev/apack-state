// What a handler reads of the states under it, and what runs as a state is left.
import { define, type Next, type StepScope, type Value } from '../contract/index.ts'
import { bench, logOf, of, rows, type Case } from './bench.ts'
import { equal } from './expect.ts'

export const exits: readonly Case[] = [
  // holds: handler.scope-reads-under
  {
    name: 'a handler reads its own state and what runs under it as the step has them, and nothing else',
    run: (kernel) => {
      const seen: unknown[] = []
      const kid = define({
        data: { n: 0 },
        on: { BUMP: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) },
      })
      const state = define({
        data: { k: 0 },
        initial: 'a',
        starts: { kid: { state: kid } },
        on: {
          GO: (_event, { tell, raise, read, snapshot, child, ref }) => {
            seen.push(snapshot, read(child('kid')))
            tell(child('kid'), { type: 'BUMP' })
            raise({ type: 'LOOK' })
            seen.push(read(child('kid')), read(`${ref}/nobody`))
            return { data: { k: 1 } }
          },
          LOOK: (_event, { read, ref, snapshot }) => void seen.push(read(child(ref)), read(ref), snapshot),
          FAR: (_event, { read }) => void read('elsewhere'),
          UP: (_event, { read, ref }) => void read(ref.slice(0, -1)),
        },
        states: { a: { data: { inner: 'x' } } },
      })
      const child = (ref: string): string => `${ref}/kid`
      const b = bench(kernel)
      b.start('s', state)
      b.start('elsewhere', kid)
      b.event('s', 'GO')
      const value = (at: string, data: Record<string, unknown>): Value => ({ at, data, pending: {}, armed: {} })
      equal(
        seen,
        [
          value('a', { k: 0, inner: 'x' }),
          value('', { n: 0 }),
          value('', { n: 0 }),
          undefined,
          value('', { n: 1 }),
          value('a', { k: 1, inner: 'x' }),
          value('a', { k: 1, inner: 'x' }),
        ],
        'its snapshot as it was given, what runs under it as the step has it at each moment, and nothing where none runs',
      )
      for (const type of ['FAR', 'UP']) {
        const out = b.event('s', type)
        equal(
          [logOf(out)?.handled[0]?.outcome, of(out, 'defect').length],
          ['threw', 1],
          `${type}: an address that is not its own or under it is refused, which fails the handler`,
        )
      }
    },
  },

  // holds: handler.exit-as-left
  {
    name: 'a state is left with what it started first, then its exit, innermost first',
    run: (kernel) => {
      const ran: string[] = []
      const note =
        (what: string) =>
        ({ at, data }: StepScope): void =>
          void ran.push(`${what} at ${at} n ${String(data['n'])}`)
      const kid = define({ exit: note('kid exit') })
      const state = define({
        data: { n: 0 },
        initial: 'a',
        exit: note('root exit'),
        on: { GO: (): Next => ({ at: 'b', data: { n: 1 } }) },
        states: {
          a: {
            on: { GO: (): Next => ({ at: 'b', data: { n: 1 } }) },
            starts: { kid: { state: kid } },
            exit: note('a exit'),
          },
          b: { setup: note('b setup'), exit: note('b exit') },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const moved = b.event('s', 'GO')
      equal(
        ran,
        ['kid exit at  n undefined', 'a exit at a n 0', 'b setup at b n 1'],
        'a move leaves innermost first, each exit seeing its state as it was, before what it enters is entered',
      )
      equal(
        logOf(moved)?.handled.map((handled) => `${handled.kind} ${handled.ref} ${handled.name}`),
        ['exit s/kid ', 'stop s/kid stop', 'exit s a', 'event s GO'],
        'each exit a handler of its own in the log',
      )
      ran.length = 0
      b.event('s', 'GO')
      equal(ran, ['b exit at b n 1', 'b setup at b n 1'], 're-entering runs its exit and setup once')
      ran.length = 0
      b.stop('s')
      equal(ran, ['b exit at b n 1', 'root exit at b n 1'], 'a stop leaves innermost first, the root last')

      const spent = bench(kernel, { limits: { steps: 1 } })
      ran.length = 0
      spent.start('s', state)
      spent.stop('s')
      equal(ran, [], 'past the limit on steps no exit runs')
    },
  },

  // holds: handler.exit-changes-nothing
  {
    name: 'an exit tells, reports and writes rows, changes nothing of its state, and fails alone',
    run: (kernel) => {
      const store = rows()
      const told: string[] = []
      const other = define({ on: { BYE: (event) => void told.push(String((event as { from?: unknown }).from)) } })
      const exits: Record<string, (scope: StepScope) => unknown> = {
        writes: () => void store.put('wrote', true),
        returns: (): Next => ({ data: { n: 9 } }),
        arms: ({ arm }) => arm('t', 5),
        disarms: ({ disarm }) => disarm('t'),
        reloads: ({ reload }) => reload('r'),
        throws: () => {
          store.put('thrown', true)
          throw new Error('no')
        },
        tells: ({ tell, raise }) => {
          const bye = { type: 'BYE', from: 'exit' }
          tell('other', bye)
          raise({ type: 'AFTER' })
        },
      }
      const leaf = (name: string) => ({ exit: exits[name] as (scope: StepScope) => void })
      const state = define({
        data: { n: 0, after: 0 },
        initial: 'writes',
        arms: { t: { after: 5, expired: () => {} } },
        loads: { r: { work: () => 1, done: () => {} } },
        on: { NEXT: (_event, { at }) => ({ at: NAMES[NAMES.indexOf(at) + 1] as string }) },
        internal: { AFTER: (_event, { data }) => ({ data: { after: (data['after'] as number) + 1 } }) },
        states: Object.fromEntries(NAMES.map((name) => [name, leaf(name)])),
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('other', other)
      b.start('s', state)
      const outcomes: unknown[] = []
      for (const name of NAMES.slice(0, -1)) {
        const out = b.event('s', 'NEXT')
        const exit = logOf(out)?.handled.find((handled) => handled.kind === 'exit')
        outcomes.push(`${name} ${String(exit?.outcome)} ${of(out, 'defect').length} ${b.read('s')?.at}`)
      }
      equal(
        outcomes,
        [
          'writes ok 0 returns',
          'returns ok 0 arms',
          'arms threw 1 disarms',
          'disarms threw 1 reloads',
          'reloads threw 1 throws',
          'throws threw 1 tells',
        ],
        'a change it returns is not looked at; setting or taking back a timer and reloading fail it; the leaving goes on each time',
      )
      equal([b.read('s')?.data['n'], of(b.all, 'timer').length], [0, 0], 'and none of it changed the state')
      equal(store.all(), { wrote: true }, 'what one wrote is kept, and what one that failed wrote is taken back alone')
      b.stop('s')
      equal([told, b.read('other')?.at], [['exit'], ''], 'what it tells is handled in the step that leaves it')
    },
  },

  // holds: handler.exit-as-left
  {
    name: 'what exits did in a move that is taken back is taken back with it, so they run once in what is kept',
    run: (kernel) => {
      const store = rows()
      const state = define({
        initial: 'a',
        on: { GO: () => ({ at: 'b' }), ELSEWHERE: () => ({ at: 'c' }) },
        states: {
          a: {
            initial: 'inner',
            exit: ({ tell }) => {
              tell({ peer: 'outside' }, { type: 'EXITED' })
              store.put('exited', true)
            },
            states: {
              inner: {
                exit: ({ tell }) => {
                  tell({ peer: 'outside' }, { type: 'CLEANED' })
                  store.put('cleaned', true)
                },
              },
            },
          },
          b: {
            setup: () => {
              throw new Error('b cannot be entered')
            },
          },
          c: {},
        },
      })
      const b = bench(kernel, { unit: store.unit })
      b.start('s', state)
      const refused = b.event('s', 'GO')
      equal(
        [of(refused, 'send'), store.all(), b.read('s')?.at, of(refused, 'defect').length],
        [[], {}, 'a.inner', 1],
        'a move whose entering fails sends nothing its exits told and keeps no row they wrote',
      )
      const moved = b.event('s', 'ELSEWHERE')
      equal(
        [of(moved, 'send').map((send) => send.event.type), store.all(), b.read('s')?.at],
        [['CLEANED', 'EXITED'], { exited: true, cleaned: true }, 'c'],
        'and the move that is kept runs them once, innermost first',
      )
    },
  },
]

const NAMES = ['writes', 'returns', 'arms', 'disarms', 'reloads', 'throws', 'tells']
