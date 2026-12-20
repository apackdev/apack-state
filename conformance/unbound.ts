// Every function a definition gives that a kernel calls is called unbound: with `this` undefined, whichever table it
// is in. What it gives the host to call, work, an acquire and a release, the host calls the same way.
import { define, type Def } from '../contract/index.ts'
import { bench, of, type Case } from './bench.ts'
import { equal } from './expect.ts'

export const unbound: readonly Case[] = [
  // holds: handler.called-unbound
  {
    name: 'every function a definition gives is called with no this, in every table it may be in',
    run: (kernel) => {
      const seen: Record<string, string> = {}
      const see = <T = undefined>(what: string, gives?: T) =>
        function (this: unknown): T {
          seen[what] = this === undefined ? 'unbound' : 'bound'
          return gives as T
        }
      const work = (): number => 1
      const kid: Def = define({ data: {} })
      const state = define({
        data: { keys: ['a'] },
        initial: see('initial', 'on'),
        setup: see('setup'),
        on: {
          PING: see('on'),
          RAISE: (_event, { raise }) => raise({ type: 'IN' }),
          ARM: (_event, { arm }) => (arm('t'), arm('k', undefined, 'x')),
          CALL: (_event, { call }) => call('c', 'in', 'x'),
          LEAVE: () => ({ at: 'off' }),
        },
        internal: { IN: see('internal') },
        arms: {
          t: { after: 1, expired: see('expired') },
          k: { each: true, after: 1, expired: see('keyed expired') },
        },
        calls: {
          c: {
            kind: 'each',
            args: see('call args', 1),
            work,
            progress: see('call progress'),
            done: see('call done'),
          },
        },
        holds: {
          held: { args: see('hold args', 1), acquire: work, release: work, acquired: see('acquired') },
          lost: { acquire: work, release: work, failed: see('failed') },
        },
        run: { args: see('run args', 1), work, progress: see('run progress'), done: see('run done') },
        starts: { kid: { each: see('each', ['a']), from: ['keys'], args: see('start args', {}), state: kid } },
        follows: { rows: { feature: 'f', view: 'v', args: see('follow args', 1), updated: see('updated') } },
        loads: { read: { args: see('load args', 1), work, progress: see('load progress'), done: see('load done') } },
        answers: {
          NOW: see('answer', 1),
          LATER: { prepare: see('prepare', 1), work, done: see('two-phase done', 1) },
        },
        states: {
          on: {
            exit: see('exit'),
            write: { args: see('write args', 1), work, done: see('write done') },
          },
          off: {},
        },
      })
      const b = bench(kernel)
      const all = [...b.start('s', state)]
      all.push(...b.event('s', 'PING'), ...b.event('s', 'RAISE'), ...b.event('s', 'CALL'))
      all.push(...b.ask('s', 'NOW', 'now'), ...b.ask('s', 'LATER', 'later'))
      for (const { work: id } of of(all, 'launch')) {
        b.step({ kind: 'progress', work: id, updates: [1] })
        b.settle(id, { ok: true, value: 1 })
      }
      const holds = of(all, 'acquire').map(({ hold }) => hold)
      holds.forEach((hold, at) =>
        b.step({
          kind: 'acquired',
          hold,
          outcome: at === 0 ? { ok: true } : { ok: false, failure: { kind: 'failed', message: 'not had' } },
        }),
      )
      for (const { follow } of of(all, 'follow')) b.step({ kind: 'view', follow, rows: [1] })
      for (const { timer } of of(b.event('s', 'ARM'), 'timer')) b.step({ kind: 'expired', timer })
      b.event('s', 'LEAVE')
      const called = [
        'acquired',
        'answer',
        'call args',
        'call done',
        'call progress',
        'each',
        'exit',
        'expired',
        'failed',
        'follow args',
        'hold args',
        'initial',
        'internal',
        'keyed expired',
        'load args',
        'load done',
        'load progress',
        'on',
        'prepare',
        'run args',
        'run done',
        'run progress',
        'setup',
        'start args',
        'two-phase done',
        'updated',
        'write args',
        'write done',
      ]
      equal(Object.keys(seen).sort(), called, 'each is called')
      equal(
        called.filter((what) => seen[what] !== 'unbound'),
        [],
        'and with no this',
      )
    },
  },
]
