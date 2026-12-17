// What a step's log says of where what it handled came from, and of what it sent.
import { define, Refusal, type Handled } from '../contract/index.ts'
import { bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

/** The log's entries as `kind name`, with the place of each one's cause where it names one. */
const lines = (handled: readonly Handled[] | undefined): string[] =>
  (handled ?? []).map((one) => `${one.kind} ${one.name}${one.cause === undefined ? '' : ` <- ${one.cause}`}`)

export const log: readonly Case[] = [
  // holds: log.cause
  {
    name: 'an event a handler said names that handler’s entry in the log of the step that handles it',
    run: (kernel) => {
      const kid = define({ on: { PING: (_event, { report }) => report({ type: 'PONG' }) } })
      const state = define({
        initial: 'open',
        starts: { kid: { state: kid } },
        on: {
          GO: (_event, { raise, tell, child }) => {
            raise({ type: 'RAISED' })
            tell(child('kid'), { type: 'PING' })
          },
          RAISED: () => {},
          PONG: () => {},
          HOLD: (_event, { raise }) => {
            raise({ type: 'HELD' })
            raise({ type: 'MOVE' })
          },
          MOVE: () => ({ at: 'b' }),
          HELD: () => {},
          FAIL: (_event, { raise }) => {
            raise({ type: 'RAISED' })
            throw new Error('no')
          },
        },
        states: { open: { postpones: ['HELD'] }, b: {} },
      })
      const b = bench(kernel)
      b.start('s', state)
      equal(
        lines(logOf(b.event('s', 'GO'))?.handled),
        ['event GO', 'event RAISED <- 0', 'event PING <- 0', 'event PONG <- 2'],
        'each names the entry of the handler that raised, told or reported it, and what came from outside names none',
      )
      equal(
        lines(logOf(b.event('s', 'HOLD'))?.handled),
        ['event HOLD', 'event MOVE <- 0', 'event HELD <- 0'],
        'what was kept and handled in the same step still names it',
      )
      equal(
        lines(logOf(b.event('s', 'FAIL'))?.handled),
        ['event FAIL'],
        'what a failed handler said is not handled, so nothing names it',
      )
      const later = bench(kernel)
      const once = define({
        initial: 'a',
        on: { GO: (_event, { raise }) => raise({ type: 'HELD' }), HELD: () => {}, ON: () => ({ at: 'b' }) },
        states: { a: { postpones: ['HELD'] }, b: {} },
      })
      later.start('s', once)
      later.event('s', 'GO')
      equal(
        lines(logOf(later.event('s', 'ON'))?.handled),
        ['event ON', 'event HELD'],
        'what was said in an earlier step and kept names nothing in this one',
      )
    },
  },

  // holds: log.origin
  {
    name: 'the origin an event or an ask is given is carried by the entry of what takes it, frozen if it is plain',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        on: { GO: (_event, { raise }) => raise({ type: 'NEXT' }), NEXT: () => {}, MOVE: () => ({ at: 'b' }) },
        answers: { Q: () => 1 },
        states: { a: { postpones: ['LATE'] }, b: { on: { LATE: () => {} } } },
      })
      const b = bench(kernel)
      b.start('s', state)
      const origin = { system: 'window', step: 3, at: { path: ['a', 'b'] } }
      const out = b.step({ kind: 'event', to: 's', event: { type: 'GO' }, origin })
      const handled = logOf(out)?.handled ?? []
      equal(
        handled.map((one) => [one.name, one.origin]),
        [
          ['GO', origin],
          ['NEXT', undefined],
        ],
        'an event’s, and not what its handler said',
      )
      equal(
        [origin, origin.at, origin.at.path].map((one) => Object.isFrozen(one)),
        [false, false, false],
        'the original remains mutable',
      )
      const recorded = handled[0]?.origin as typeof origin
      origin.at.path.push('c')
      equal(recorded.at.path, ['a', 'b'], 'the log keeps the snapshot')
      ok([recorded, recorded.at, recorded.at.path].every(Object.isFrozen), 'the log origin is frozen through')
      // Non-plain origins are refused as defects without invoking getters and left unfrozen
      class Tie {
        get secret(): never {
          throw new Error('an origin was read')
        }
      }
      const nonPlain = [new Map([['k', 1]]), new Tie(), () => {}]
      for (const one of nonPlain) {
        const badOut = b.step({ kind: 'event', to: 's', event: { type: 'NEXT' }, origin: one })
        equal(
          [of(badOut, 'defect').length, logOf(badOut)],
          [1, undefined],
          'a non-plain origin is refused with a defect and takes no step',
        )
      }
      equal(Object.isFrozen(nonPlain[0]), false, 'and left as it was')
      const primitiveOrigins = [Symbol('tie'), 10n]
      const carried = primitiveOrigins.map(
        (one) => logOf(b.step({ kind: 'event', to: 's', event: { type: 'NEXT' }, origin: one }))?.handled[0],
      )
      equal(
        carried.map((one, at) => [one?.outcome, one?.origin === primitiveOrigins[at]]),
        primitiveOrigins.map(() => ['ok', true]),
        'primitive origins are carried as given',
      )
      const asked = logOf(b.step({ kind: 'ask', to: 's', name: 'Q', args: 1, from: 'x', origin: 'tie' }))?.handled
      equal(asked?.[0]?.origin, 'tie', 'an ask’s')
      b.step({ kind: 'event', to: 's', event: { type: 'LATE' }, origin: 'kept' })
      equal(logOf(b.event('s', 'MOVE'))?.handled.at(-1)?.origin, 'kept', 'and what was kept keeps it')
    },
  },

  // holds: log.since
  {
    name: 'what handles what work gave or a timer says the step the work was launched or the timer set in',
    run: (kernel) => {
      const state = define({
        arms: { t: { after: 5, expired: () => {} } },
        run: { work: () => 0, progress: () => {}, done: () => {} },
        loads: { r: { work: () => 0, done: () => {} } },
        answers: { Q: { work: () => 0, done: () => 1 } },
        on: { ARM: (_event, { arm }) => arm('t') },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const [run, load] = started.filter((output) => output.kind === 'launch').map((launch) => launch.work)
      const armed = b.event('s', 'ARM')
      const asked = b.ask('s', 'Q', 'a', undefined)
      const answer = only(asked, 'launch').work
      const timer = only(armed, 'timer').timer
      const sinceOf = (out: ReturnType<typeof b.step>) => logOf(out)?.handled.map((one) => [one.kind, one.since])
      const first = logOf(started)?.number
      equal(
        sinceOf(b.step({ kind: 'progress', work: run as number, updates: [1] })),
        [['progress', first]],
        'own work’s progress',
      )
      equal(sinceOf(b.settle(run as number)), [['done', first]], 'its done')
      equal(sinceOf(b.settle(load as number)), [['done', first]], 'a read’s done')
      equal(sinceOf(b.settle(answer)), [['done', logOf(asked)?.number]], 'an answer’s done')
      equal(sinceOf(b.step({ kind: 'expired', timer })), [['expired', logOf(armed)?.number]], 'and a timer’s expiry')
    },
  },

  // holds: log.sent
  {
    name: 'a step’s log lists what it sent out and answered, in order, with no payload, and progress takes no step',
    run: (kernel) => {
      const state = define({
        on: {
          GO: (_event, { tell }) => {
            const shown = { type: 'SHOWN', secret: 1 }
            tell({ peer: 'window' }, shown)
            tell({ peer: 'store' }, { type: 'SAVED' })
          },
          QUIET: () => {},
        },
        answers: {
          OK: () => 'yes',
          NO: () => new Refusal('busy', 'later'),
          SLOW: { work: () => 0, done: () => 0 },
          LONG: { work: () => 0 },
          TELLS: (_args, { tell }) => {
            tell({ peer: 'window' }, { type: 'SHOWN' })
            return 'told'
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      equal(
        logOf(b.event('s', 'GO'))?.sent,
        [
          { kind: 'send', to: 'window', name: 'SHOWN' },
          { kind: 'send', to: 'store', name: 'SAVED' },
        ],
        'each send, with its peer and its event’s type',
      )
      equal(logOf(b.ask('s', 'OK', 'a', undefined))?.sent, [{ kind: 'answer', to: 'a', outcome: 'ok' }], 'an answer')
      equal(logOf(b.ask('s', 'NO', 'b', undefined))?.sent, [{ kind: 'answer', to: 'b', outcome: 'busy' }], 'a refusal')
      equal(
        logOf(b.ask('s', 'TELLS', 'e', undefined))?.sent,
        [
          { kind: 'send', to: 'window', name: 'SHOWN' },
          { kind: 'answer', to: 'e', outcome: 'ok' },
        ],
        'what one handler sent and answered, in the order of its outputs',
      )
      const slow = only(b.ask('s', 'SLOW', 'c', undefined), 'launch').work
      equal(logOf(b.settle(slow))?.sent, [{ kind: 'answer', to: 'c', outcome: 'ok' }], 'what an answer’s done answers')
      const long = only(b.ask('s', 'LONG', 'd', undefined), 'launch').work
      const reported = b.step({ kind: 'progress', work: long, updates: [{ secret: 1 }] })
      equal(
        [of(reported, 'progress').length, logOf(reported)],
        [1, undefined],
        'progress handed to an asker is no step, so no step’s log lists it',
      )
      equal(logOf(b.event('s', 'QUIET'))?.sent, [], 'and a step that sent nothing lists nothing')
    },
  },
]
