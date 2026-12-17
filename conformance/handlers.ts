// Which handler takes an event or an ask, and what one handler's failure leaves of another's.
import { answered, define, prepared, type AnyEvent, type Next, type StepScope } from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Case } from './bench.ts'
import { equal, ok, throws } from './expect.ts'

/** A record with a field named `then`, which is data: it is not a function, so nothing could await it. */
const then = (value: unknown): Record<string, unknown> => ({ [['th', 'en'].join('')]: value })

export const handlers: readonly Case[] = [
  // holds: handler.innermost-first
  {
    name: 'the innermost state on the path that handles an event or an ask takes it',
    run: (kernel) => {
      const ran: string[] = []
      const state = define({
        initial: 'a',
        on: { X: () => void ran.push('root X'), Y: () => void ran.push('root Y'), Z: () => void ran.push('root Z') },
        answers: { Q: () => 'root', R: () => 'root' },
        states: {
          a: {
            initial: 'b',
            on: { X: () => void ran.push('a X'), Y: () => void ran.push('a Y') },
            answers: { Q: () => 'a' },
            states: { b: { on: { X: () => void ran.push('b X') } } },
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      b.event('s', 'X')
      b.event('s', 'Y')
      b.event('s', 'Z')
      equal(ran, ['b X', 'a Y', 'root Z'], 'each event went to the innermost state that handles it')
      equal(
        answersTo(b.ask('s', 'Q', 'q'), 'q'),
        [{ ok: true, value: 'a' }],
        'an ask goes to the innermost state that answers it',
      )
      equal(
        answersTo(b.ask('s', 'R', 'r'), 'r'),
        [{ ok: true, value: 'root' }],
        'and outward where no inner state does',
      )
    },
  },

  // holds: handler.later-failure-keeps-earlier
  {
    name: 'a handler that fails does not undo the handler that told it',
    run: (kernel) => {
      const teller = define({
        data: { told: false },
        on: {
          GO: (_event, { tell }) => {
            tell('other', { type: 'FAIL' })
            return { data: { told: true } }
          },
        },
      })
      const other = define({
        data: { n: 0 },
        on: {
          FAIL: () => {
            throw new Error('no')
          },
        },
      })
      const b = bench(kernel)
      b.start('teller', teller)
      b.start('other', other)
      const out = b.event('teller', 'GO')
      equal(b.read('teller')?.data, { told: true }, 'the first handler’s change stands')
      equal(b.read('other')?.data, { n: 0 }, 'the failed handler changed nothing')
      equal(
        logOf(out)?.handled.map((handled) => `${handled.ref} ${handled.name} ${handled.outcome}`),
        ['teller GO ok', 'other FAIL threw'],
        'both were handled in the one step',
      )
      equal(
        of(out, 'defect').map((defect) => defect.ref),
        ['other'],
        'and the failure is reported against the state that failed',
      )
    },
  },
  // holds: handler.said-in-order
  {
    name: 'what a handler raises and tells is handled in its step, after it returns and in the order it was said',
    run: (kernel) => {
      const ran: string[] = []
      const first = define({
        on: {
          GO: (_event, { raise, tell }) => {
            raise({ type: 'A' })
            tell('second', { type: 'B' })
            raise({ type: 'C' })
            ran.push('GO')
          },
          A: (_event, { raise }) => {
            ran.push('A')
            raise({ type: 'D' })
          },
          C: () => void ran.push('C'),
          D: () => void ran.push('D'),
        },
      })
      const second = define({ on: { B: () => void ran.push('B') } })
      const b = bench(kernel)
      b.start('first', first)
      b.start('second', second)
      const out = b.event('first', 'GO')
      equal(ran, ['GO', 'A', 'B', 'C', 'D'], 'each is handled after the handler that said it, in the order said')
      equal(
        logOf(out)?.handled.map((handled) => `${handled.ref} ${handled.name}`),
        ['first GO', 'first A', 'second B', 'first C', 'first D'],
        'all in the one step',
      )
      equal(of(out, 'log').length, 1, 'which is logged once')
    },
  },

  // holds: handler.internal-is-inside-only
  {
    name: 'an internal event is handled when its state raises it and ignored from outside',
    run: (kernel) => {
      const ran: string[] = []
      const state = define({
        internal: { DONE: () => void ran.push('DONE'), BOTH: () => void ran.push('inside BOTH') },
        on: {
          GO: (_event, { raise }) => raise({ type: 'DONE' }),
          TELL: (_event, { tell }) => tell('s', { type: 'DONE' }),
          BOTH: () => void ran.push('outside BOTH'),
          RAISE_BOTH: (_event, { raise }) => raise({ type: 'BOTH' }),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      equal(logOf(b.event('s', 'DONE')), undefined, 'sent from outside it takes no step')
      b.event('s', 'TELL')
      equal(ran, [], 'and told, even by the state itself, it is not handled')
      b.event('s', 'GO')
      equal(ran, ['DONE'], 'raised by its state it is')

      b.event('s', 'BOTH')
      b.event('s', 'RAISE_BOTH')
      equal(
        ran.slice(1),
        ['outside BOTH', 'inside BOTH'],
        'and a name handled both ways is taken by where it came from',
      )
    },
  },

  // holds: handler.scope-ends-with-it
  {
    name: 'what a handler was given throws once it has returned, and does nothing',
    run: (kernel) => {
      const ran: string[] = []
      const kept: StepScope[] = []
      const state = define({
        arms: { t: { after: 1, expired: () => {} } },
        calls: { c: { kind: 'single', work: () => {} } },
        on: { KEEP: (_event, scope) => void kept.push(scope), LATE: () => void ran.push('LATE'), PING: () => {} },
      })
      const b = bench(kernel)
      b.start('s', state)
      b.event('s', 'KEEP')
      const scope = kept[0] as StepScope
      const uses = [
        () => scope.raise({ type: 'LATE' }),
        () => scope.tell('s', { type: 'LATE' }),
        () => scope.tell({ peer: 'p' }, { type: 'LATE' }),
        () => scope.arm('t'),
        () => scope.disarm('t'),
        () => scope.call('c'),
        () => scope.cancel('c'),
        () => scope.read(scope.ref),
      ]
      ok(
        uses.every((use) => throws(use)),
        'each of its members throws',
      )
      const next = b.event('s', 'PING')
      equal(ran, [], 'nothing it was used for is handled')
      equal(
        [of(next, 'send'), of(next, 'timer'), of(next, 'launch'), logOf(next)?.handled.length],
        [[], [], [], 1],
        'or leaves with a later step',
      )
    },
  },

  // holds: handler.returns-a-change
  {
    name: 'what a handler returns is a change or nothing, and anything else is refused with nothing kept',
    run: (kernel) => {
      const ran: string[] = []
      const carried = (event: AnyEvent): Next => (event as AnyEvent & { value: Next }).value
      const wrong: Record<string, unknown> = {
        text: 'b',
        'a list': [{ at: 'b' }],
        'a Map': new Map(),
        'a Set': new Set(),
        'a promise': Promise.resolve({ at: 'b' }),
        'a change with an inherited then method': Object.assign(Object.create(then(() => {})), { at: 'b', data: {} }),
        'a key that is neither at nor data': { at: 'b', to: 'b' },
        'a path that is not text': { at: 7 },
        'data that is a list': { data: [] },
        'data that is text': { data: '' },
        'a field no state on the path declares': { data: { nowhere: 1 } },
        'a field no state on the new path declares': { at: 'b', data: { nowhere: 1 } },
      }
      const state = define({
        data: { n: 0 },
        initial: 'a',
        on: {
          RETURN: (event, { raise }) => {
            raise({ type: 'SAID' })
            const what = (event as AnyEvent & { what?: string }).what
            return (what !== undefined ? wrong[what] : carried(event)) as Next
          },
          SAID: () => void ran.push('SAID'),
        },
        answers: {
          LATER: () => Promise.resolve(1),
          PLAN: () => ({ first: 'a', ...then('b') }),
          KEPT: () => answered(then(null), { data: { n: 1 } }),
          GIVES: { prepare: () => prepared(then('b')), work: () => {}, done: () => then(1) },
          SAVE: { prepare: () => Promise.resolve(1), work: () => {}, done: () => {} },
          NOW: () => answered(Promise.resolve(1), { at: 'a' }),
          EARLY: { prepare: () => answered(Promise.resolve(1), { at: 'a' }), work: () => {}, done: () => {} },
          GIVEN: { prepare: () => prepared(Promise.resolve(1), { data: { n: 2 } }), work: () => {}, done: () => {} },
          DONE: { work: () => {}, done: () => answered(Promise.resolve(1), { at: 'a' }) },
        },
        states: { a: {}, b: {} },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const what of Object.keys(wrong)) {
        const out = b.event('s', Object.assign({ type: 'RETURN' }, { what }))
        equal(
          logOf(out)?.handled,
          [{ ref: 's', kind: 'event', name: 'RETURN', outcome: 'refused' }],
          `${what}: the handler is refused, and what it raised is not handled`,
        )
        equal(of(out, 'defect').length, 1, `${what}: it is a defect`)
        equal(b.read('s'), { at: 'a', data: { n: 0 }, pending: {}, armed: {} }, `${what}: nothing changed`)
      }
      equal(ran, [], 'nothing a refused handler raised ran')

      class Move {
        readonly at = 'b'
      }
      let inherited: Next = { at: 'b' }
      for (let n = 0; n < 40; n++) inherited = Object.create(inherited) as Next
      for (const change of [new Move(), Object.create({ at: 'b' }) as Next, inherited]) {
        const other = bench(kernel)
        other.start('page', define({ initial: 'a', states: { a: {}, b: {} }, on: { GO: () => change } }))
        other.event('page', 'GO')
        equal(other.read('page')?.at, 'b', 'a change can supply its destination through a class or prototype')
      }

      const made = b.event('s', Object.assign({ type: 'RETURN' }, { value: { at: 'b', data: { n: 1 } } }))
      equal([b.read('s'), ran], [{ at: 'b', data: { n: 1 }, pending: {}, armed: {} }, ['SAID']], 'and a change is made')
      equal(logOf(made)?.handled.length, 2, 'with what its handler raised')

      for (const name of ['LATER', 'SAVE', 'NOW', 'EARLY', 'GIVEN']) {
        const out = b.ask('s', name, name)
        const [outcome] = answersTo(out, name)
        ok(outcome !== undefined && !outcome.ok && outcome.failure.kind === 'failed', `${name}: the ask ends as failed`)
        equal(
          [of(out, 'launch'), of(out, 'defect').length],
          [[], 1],
          `${name}: nothing is launched, and it is a defect`,
        )
        equal(
          b.read('s'),
          { at: 'b', data: { n: 1 }, pending: {}, armed: {} },
          `${name}: a promise is no answer and no input, and no change is made`,
        )
      }
      equal(
        [answersTo(b.ask('s', 'PLAN', 'PLAN'), 'PLAN'), answersTo(b.ask('s', 'KEPT', 'KEPT'), 'KEPT')],
        [[{ ok: true, value: { first: 'a', ...then('b') } }], [{ ok: true, value: then(null) }]],
        'a record with a field named then is data: only what could be awaited is a promise',
      )
      const gives = only(b.ask('s', 'GIVES', 'GIVES'), 'launch')
      equal(gives.input, then('b'), 'as what prepare hands its work')
      equal(answersTo(b.settle(gives.work), 'GIVES'), [{ ok: true, value: then(1) }], 'and what done gives')
      const done = b.settle(only(b.ask('s', 'DONE', 'DONE'), 'launch').work)
      const [late] = answersTo(done, 'DONE')
      ok(
        late !== undefined && !late.ok && late.failure.kind === 'failed',
        'a done that answers with a promise fails too',
      )
      equal([of(done, 'defect').length, b.read('s')?.at], [1, 'b'], 'as a defect, with its change not made')
    },
  },
]
