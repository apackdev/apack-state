// What a configuration keeps, held to what is live.
import { define, type Output } from '../contract/index.ts'
import { bench, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

export const kept: readonly Case[] = [
  // holds: step.keeps-what-is-live
  {
    name: 'revoking a source leaves both the stored fields and their size unchanged',
    run: (kernel) => {
      const b = bench(kernel)
      const { proxy, revoke } = Proxy.revocable({ n: 1 }, {})
      b.start('s', define({ data: { proxy, sibling: { x: 1 } } }))
      ok(b.read('s') !== undefined, 'the state started with the proxy')
      const before = kernel.size(b.config)
      revoke()
      equal(kernel.size(b.config), before, 'no field becomes unreadable')
      equal(b.read('s')?.data['proxy'], { n: 1 }, 'the field survived revocation')

      let skip = false
      const partial = new Proxy(
        { blocked: 1, readable: { x: 1, y: 2 } },
        {
          getOwnPropertyDescriptor(target, key) {
            if (skip && key === 'blocked') throw new Error('unreadable')
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      )
      const other = bench(kernel)
      other.start('other', define({ data: { partial } }))
      const full = kernel.size(other.config)
      skip = true
      equal(kernel.size(other.config), full, 'the descriptor cannot affect size')
      equal(other.read('other')?.data['partial'], { blocked: 1, readable: { x: 1, y: 2 } }, 'the fields survived')
    },
  },

  // holds: step.keeps-what-is-live
  {
    name: 'a state entered and left again and again keeps no more, once left, than after it was left once',
    run: (kernel) => {
      const kid = define({ data: { n: 0 } })
      const state = define({
        initial: 'idle',
        on: { LATER: () => {} },
        states: {
          idle: { on: { GO: () => ({ at: 'busy' }) } },
          busy: {
            setup: ({ arm }) => {
              arm('t')
            },
            arms: { t: { after: 10, expired: () => {} } },
            starts: { kid: { state: kid } },
            run: { work: () => 0 },
            holds: { h: { acquire: () => {}, release: () => {} } },
            postpones: ['LATER'],
            on: { LEAVE: () => ({ at: 'idle' }) },
            answers: {
              Q: { work: () => 1, done: () => 1 },
              F: (_args, { forward }) => forward('other'),
            },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const size = (): number => kernel.size(b.config)
      const idle = size()
      let busy = 0
      /** Enters, keeps an event, is asked (two-phase and forwarded), holds, and leaves, with what it left settled. */
      const cycle = (): void => {
        const entered = [...b.event('s', 'GO')]
        b.event('s', 'LATER')
        entered.push(...b.ask('s', 'Q', 'q'), ...b.ask('s', 'F', 'f'))
        const hold = only(entered, 'acquire').hold
        b.step({ kind: 'acquired', hold, outcome: { ok: true } })
        busy = size()
        const left = b.event('s', 'LEAVE')
        for (const release of of(left, 'release'))
          b.step({ kind: 'released', hold: release.hold, outcome: { ok: true } })
        for (const launch of of(entered, 'launch') as Extract<Output, { kind: 'launch' }>[]) b.settle(launch.work)
      }
      cycle()
      const once = size()
      ok(busy > once && kernel.idle(b.config), 'what is live while the state is entered is measured, and is gone')
      for (let times = 0; times < 20; times++) cycle()
      equal(size(), once, 'twenty times more keeps no more than once')
      equal(once, idle, 'and no more than before it was entered')
    },
  },

  // holds: step.keeps-what-is-live
  {
    name: 'a configuration is measured by what it reaches: a field, a place or an entry each, once, and no more',
    run: (kernel) => {
      /** How much a configuration keeps with one state running whose data is `data`. */
      const keeping = (data: Record<string, unknown>): number => {
        const b = bench(kernel)
        b.start('s', define({ data }))
        return kernel.size(b.config)
      }
      const shared = { x: 1, y: 2 }
      equal(
        [
          keeping({ list: [1, 2, 3] }) - keeping({ list: [1, 2] }),
          keeping({ list: [] }) - keeping({ list: {} }),
          keeping({ a: shared, b: shared }) - keeping({ a: shared, b: null }),
        ],
        [1, 0, 0],
        'one more place keeps one more, a list keeps nothing but its places, and what is held twice is counted once',
      )
    },
  },
]
