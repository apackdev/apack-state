// Calls: work a handler names, launched once the handler has returned, and what a reader sees in flight.
import { define, type AnyEvent, type Def, type Output } from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Bench, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const work = (): void => {}
const other = (): void => {}

/** An event that carries what a case gives it. */
const carrying = (type: string, value: unknown): AnyEvent => Object.assign({ type }, { value })
const carried = (event: AnyEvent): unknown => (event as AnyEvent & { value: unknown }).value
const outcomes = (outputs: readonly Output[]): string[] =>
  (logOf(outputs)?.handled ?? []).map((handled) => `${handled.kind} ${handled.name} ${handled.outcome}`)
const launched = (outputs: readonly Output[]): unknown[] => of(outputs, 'launch').map((launch) => launch.input)
const aborted = (outputs: readonly Output[]): number[] => of(outputs, 'abort').map((abort) => abort.id)
const works = (outputs: readonly Output[]): number[] => of(outputs, 'launch').map((launch) => launch.work)
const ran =
  (fn: unknown) =>
  (outputs: readonly Output[]): unknown[] =>
    of(outputs, 'launch')
      .filter((launch) => launch.fn === fn)
      .map((launch) => launch.input)
const pending = (b: Bench, name: string): unknown => b.read('s')?.pending[name]
const armed = (b: Bench, name: string): unknown => b.read('s')?.armed[name]
const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('expected a value')
  return value
}

/** Whether a kernel refuses to start a definition, with a defect whose message holds `says`. */
const refuses =
  (b: Bench) =>
  (def: Def, says: string): boolean => {
    const ref = `r${b.now}`
    const out = b.start(ref, define(def))
    return b.read(ref) === undefined && of(out, 'defect').some((defect) => defect.message.includes(says))
  }

export const calls: readonly Case[] = [
  // holds: call.after-the-handler
  {
    name: 'a call is launched once the handler has returned and its change is made, and undone with a handler that fails',
    run: (kernel) => {
      const seen: unknown[] = []
      const state = define({
        data: { n: 0 },
        initial: 'a',
        calls: {
          save: { kind: 'single', args: (input, data) => ({ input, n: data['n'] }), work },
          bare: { kind: 'many', work: other },
          bad: {
            kind: 'single',
            args: () => {
              throw new Error('no args')
            },
            work,
          },
        },
        on: {
          GO: (event, { call, raise }) => {
            call('save', carried(event))
            raise({ type: 'AFTER' })
            return { data: { n: 1 } }
          },
          BARE: (event, { call }) => call('bare', carried(event)),
          FRESH: (_event, { call }) => {
            const sent = { path: '/b' }
            call('bare', sent)
            seen.push(Object.isFrozen(sent))
          },
          THROW: (_event, { call }) => {
            call('save', 'x')
            throw new Error('no')
          },
          BAD: (_event, { call }) => {
            call('bad')
            return { data: { n: 9 } }
          },
        },
        internal: { AFTER: () => void seen.push('after') },
        states: {
          a: {
            calls: { below: { kind: 'single', work } },
            on: {
              AWAY: (_event, { call }) => {
                call('below')
                return { at: 'b' }
              },
            },
            initial: 'deep',
            states: {
              deep: {
                calls: {
                  deeper: { kind: 'single', work },
                  climb: { kind: 'many', concurrency: 1, work, done: () => ({ at: 'b' }) },
                },
                on: {
                  CLIMB: (_event, { call }) => call('climb'),
                  UP: (_event, { call, cancel }) => {
                    call('deeper')
                    cancel('deeper')
                    return { at: 'b' }
                  },
                },
              },
            },
          },
          b: { on: { BACK: () => ({ at: 'a' }) } },
        },
      })
      const b = bench(kernel)
      b.start('s', state)

      const thrown = b.event('s', 'THROW')
      equal([launched(thrown), pending(b, 'save')], [[], false], 'a handler that throws launches nothing it called')

      const bad = b.event('s', 'BAD')
      equal(
        [outcomes(bad), launched(bad), b.read('s')?.data['n'], of(bad, 'defect').length],
        [['event BAD threw'], [], 0, 1],
        'args that throw fail the handler that called, and nothing it did is kept',
      )

      const input = { path: '/a' }
      const go = b.event('s', carrying('GO', input))
      equal(launched(go), [{ input: { path: '/a' }, n: 1 }], 'its args is given the input and the data the change left')
      ok(Object.isFrozen(launched(go)[0]), 'and what it gives the work is frozen')
      ok(!Object.isFrozen(input), 'the caller keeps the input')
      input.path = '/edited'
      equal(launched(go), [{ input: { path: '/a' }, n: 1 }], 'later edits do not reach work')
      equal(seen, ['after'], 'what the handler raised was handled in the same step')
      equal(pending(b, 'save'), true, 'a reader sees it in flight')
      equal(only(go, 'launch').fn, work, 'its work is what it declares')

      equal(launched(b.event('s', carrying('BARE', 7))), [7], 'without args its work is given what it was called with')
      const fresh = b.event('s', 'FRESH')
      equal(seen.at(-1), false, 'what a handler calls with remains writable')
      ok(Object.isFrozen(only(fresh, 'launch').input), 'its snapshot is frozen at the call')

      const away = b.event('s', 'AWAY')
      equal(
        [launched(away), of(away, 'trace').some((trace) => trace.line.includes('below'))],
        [[], true],
        'a call whose state the handler’s change left is not made, and says so',
      )
      b.event('s', 'BACK')
      const up = b.event('s', 'UP')
      equal(
        [outcomes(up), launched(up), of(up, 'trace').map((trace) => trace.line)],
        [
          ['event UP ok'],
          [],
          ['s: deeper was called by a state its handler left', 's: deeper was cancelled by a state its handler left'],
        ],
        'nor is one from a state deeper than any the change left on the path, called or cancelled',
      )
      b.event('s', 'BACK')
      const climbing = works(b.event('s', 'CLIMB'))
      b.event('s', 'CLIMB')
      const climbed = b.settle(climbing[0] as number)
      equal(
        [outcomes(climbed), launched(climbed), b.read('s')?.at],
        [['done climb ok'], [], 'b'],
        'a done that leaves its call’s state launches nothing that waited',
      )
    },
  },

  // holds: call.when-pending
  {
    name: 'calling one in flight again does nothing, or takes it back and launches anew, and a many is launched each time',
    run: (kernel) => {
      const done: unknown[] = []
      const state = define({
        calls: {
          once: { kind: 'single', work, done: (outcome) => void done.push(['once', outcome]) },
          ignores: { kind: 'each', whenPending: 'ignore', work },
          again: {
            kind: 'single',
            whenPending: 'restart',
            work,
            done: (outcome) => void done.push(['again', outcome]),
          },
          each: { kind: 'each', work },
          many: { kind: 'many', work },
        },
        on: {
          ONCE: (_event, { call }) => call('once'),
          AGAIN: (event, { call }) => call('again', carried(event)),
          EACH: (event, { call }) => call('each', undefined, carried(event) as string),
          MANY: (_event, { call }) => call('many'),
          IGNORES: (_event, { call }) => call('ignores', undefined, 'k'),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      b.event('s', 'IGNORES')
      equal(launched(b.event('s', 'IGNORES')), [], 'one that says to ignore a second call does so')
      const first = works(b.event('s', 'ONCE'))
      const ignored = b.event('s', 'ONCE')
      equal(
        [launched(ignored), of(ignored, 'trace').some((trace) => trace.about === 'ignored')],
        [[], true],
        'a single in flight is not called again, and that is traced',
      )
      b.settle(first[0] as number, { ok: true, value: 1 })
      equal(launched(b.event('s', 'ONCE')).length, 1, 'once it has settled it is called again')

      const one = works(b.event('s', carrying('AGAIN', 1)))
      const restarted = b.event('s', carrying('AGAIN', 2))
      equal(
        [aborted(restarted), launched(restarted)],
        [one, [2]],
        'one that restarts takes back the first and launches',
      )
      b.settle(one[0] as number, { ok: true, value: 'first' })
      equal(
        done.filter((entry) => (entry as unknown[])[0] === 'again'),
        [],
        'and the first one’s done never runs',
      )
      b.settle(works(restarted)[0] as number, { ok: true, value: 'second' })
      equal(
        done.filter((entry) => (entry as unknown[])[0] === 'again'),
        [['again', { ok: true, value: 'second' }]],
        'the one launched anew settles into done',
      )

      b.event('s', carrying('EACH', 'a'))
      equal(launched(b.event('s', carrying('EACH', 'b'))).length, 1, 'an each is one in flight for each key')
      equal(launched(b.event('s', carrying('EACH', 'a'))), [], 'and a key in flight is not called again')
      equal(pending(b, 'each'), { a: true, b: true }, 'a reader sees the keys in flight')

      b.event('s', 'MANY')
      equal(launched(b.event('s', 'MANY')).length, 1, 'a many is launched each time it is called')
      equal(pending(b, 'many'), 2, 'and a reader sees how many are in flight')
    },
  },

  // holds: call.concurrency
  {
    name: 'a call with a concurrency runs that many at once, and the rest wait their turn in the order called',
    run: (kernel) => {
      const ran: string[] = []
      const state = define({
        calls: {
          many: { kind: 'many', concurrency: 2, work, done: (_outcome, { input }) => void ran.push(`done ${input}`) },
          each: { kind: 'each', concurrency: 1, work },
          restarts: { kind: 'each', concurrency: 1, whenPending: 'restart', work },
        },
        on: {
          MANY: (event, { call }) => call('many', carried(event)),
          EACH: (event, { call }) => call('each', undefined, carried(event) as string),
          RESTART: (event, { call }) => {
            const [key, input] = carried(event) as [string, unknown]
            call('restarts', input, key)
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const first = works(b.event('s', carrying('MANY', 1)))
      b.event('s', carrying('MANY', 2))
      const third = b.event('s', carrying('MANY', 3))
      b.event('s', carrying('MANY', 4))
      equal(
        [launched(third), pending(b, 'many')],
        [[], 4],
        'past its concurrency one waits, and is in flight to a reader',
      )
      const settled = b.settle(first[0] as number)
      equal(
        [ran, launched(settled), pending(b, 'many')],
        [['done 1'], [3], 3],
        'when one settles, the first to wait is launched once its done has run',
      )

      b.event('s', carrying('EACH', 'a'))
      const b2 = b.event('s', carrying('EACH', 'b'))
      equal(
        [launched(b2), pending(b, 'each')],
        [[], { a: true, b: true }],
        'the slots of an each are shared by its keys',
      )

      const flying = works(b.event('s', carrying('RESTART', ['a', 1])))
      b.event('s', carrying('RESTART', ['b', 1]))
      const again = b.event('s', carrying('RESTART', ['b', 2]))
      equal(
        [aborted(again), launched(again), pending(b, 'restarts')],
        [[], [], { a: true, b: true }],
        'a key that waits and restarts is taken out of line and waits again',
      )
      equal(launched(b.settle(flying[0] as number)), [2], 'so it is launched once, with what it was called with last')
    },
  },

  // holds: call.cancel
  {
    name: 'a call its own step cancels is never launched, and only what is left runs',
    run: (kernel) => {
      const state = define({
        calls: {
          many: { kind: 'many', concurrency: 2, work },
          one: { kind: 'single', work: other },
          line: { kind: 'each', concurrency: 1, work: other },
          kept: { kind: 'single', work },
          bad: {
            kind: 'single',
            args: () => {
              throw new Error('no args')
            },
            work,
          },
        },
        on: {
          MANY: (_event, { call, cancel }) => (call('many', 'a'), call('many', 'b'), call('many', 'c'), cancel('many')),
          ONE: (_event, { call, raise }) => (call('one', 'a'), raise({ type: 'TAKE_BACK' })),
          LINE: (_event, { call, cancel }) => (call('line', 'a', 'a'), call('line', 'b', 'b'), cancel('line', 'a')),
          KEEP: (_event, { call, raise }) => (call('kept', 'k'), raise({ type: 'FAIL' })),
        },
        internal: {
          TAKE_BACK: (_event, { cancel }) => cancel('one'),
          FAIL: (_event, { cancel, call }) => (cancel('kept'), call('bad')),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const many = b.event('s', 'MANY')
      equal(
        [of(many, 'launch').length, of(many, 'abort').length, pending(b, 'many')],
        [0, 0, 0],
        'calls cancelled in the handler that made them launch nothing and abort nothing, those waiting for a slot too',
      )
      ok(kernel.idle(b.config), 'and leave nothing to wait for')
      const one = b.event('s', 'ONE')
      equal(
        [of(one, 'launch').length, of(one, 'abort').length, pending(b, 'one')],
        [0, 0, false],
        'and so is one cancelled by a handler of what its step raised',
      )
      const line = b.event('s', 'LINE')
      equal(
        [ran(other)(line), of(line, 'abort').length],
        [['b'], 0],
        'the key a cancel takes back gives its slot to the next in line, in the same step',
      )
      equal(Object.keys(pending(b, 'line') as object), ['b'], 'which alone is in flight')
      const kept = b.event('s', 'KEEP')
      equal(
        [ran(work)(kept), of(kept, 'abort').length, pending(b, 'kept')],
        [['k'], 0, true],
        'a cancel by a handler that fails is undone with it, and the call it took back is launched',
      )
    },
  },

  // holds: call.after-the-handler
  {
    name: 'a call its own step leaves the state of is never launched, and one launched by a step before is aborted',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        on: { BACK: () => ({ at: 'a' }) },
        states: {
          a: {
            calls: {
              one: { kind: 'single', work },
              keyed: { kind: 'each', concurrency: 1, work },
              more: { kind: 'many', work: other },
            },
            on: {
              GO: (_event, { call, raise }) => (call('one', 'a'), raise({ type: 'AWAY' })),
              KEYED: (_event, { call, raise }) => (
                call('keyed', 1, 'k'),
                call('keyed', 2, 'j'),
                call('more', 'm'),
                call('more', 'n'),
                raise({ type: 'AWAY' })
              ),
              CALL: (_event, { call }) => call('one', 'b'),
              LEAVE: (_event, { call, raise }) => (call('more', 'o'), raise({ type: 'AWAY' })),
            },
            internal: { AWAY: () => ({ at: 'b' }) },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const go = b.event('s', 'GO')
      equal(
        [of(go, 'launch').length, of(go, 'abort').length, b.read('s')?.at],
        [0, 0, 'b'],
        'a call whose state a handler its step raised leaves is neither launched nor aborted',
      )
      ok(kernel.idle(b.config), 'and leaves nothing to wait for')
      b.event('s', 'BACK')
      const keyed = b.event('s', 'KEYED')
      equal(
        [of(keyed, 'launch').length, of(keyed, 'abort').length, kernel.idle(b.config)],
        [0, 0, true],
        'nor is a call for each key, those waiting for a slot too, nor a many call',
      )
      b.event('s', 'BACK')
      const called = b.event('s', 'CALL')
      const before = must(works(called)[0])
      const left = b.event('s', 'LEAVE')
      equal(
        [of(left, 'launch').length, aborted(left)],
        [0, [before]],
        'and a call launched by a step before is aborted by a step that leaves its state, beside its own, which is not',
      )
    },
  },

  // holds: call.after-the-handler
  {
    name: 'an exit calls what a state that stays declares, once it has returned, and nothing of what it leaves or when it fails',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        calls: { top: { kind: 'single', work }, keyed: { kind: 'each', work }, late: { kind: 'single', work } },
        on: { BACK: () => ({ at: 'a' }) },
        states: {
          a: {
            initial: 'deep',
            calls: { mid: { kind: 'single', work: other } },
            on: { OUT: () => ({ at: 'b' }), SIDE: () => ({ at: 'a.other' }) },
            states: {
              deep: {
                calls: { mine: { kind: 'single', work: other } },
                exit: ({ call }) => (
                  call('mine', 'gone'),
                  call('mid', 'mid'),
                  call('top', 'top'),
                  call('keyed', 1, 'k')
                ),
              },
              other: {
                exit: ({ call }) => {
                  call('late', 'thrown')
                  throw new Error('no')
                },
              },
            },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const side = b.event('s', 'SIDE')
      equal(
        [ran(work)(side), ran(other)(side), of(side, 'abort').length],
        [['top', 1], ['mid'], 0],
        'what the states that stay declare is launched, and what the state it leaves declares is not',
      )
      equal(
        [pending(b, 'top'), pending(b, 'keyed'), pending(b, 'mid')],
        [true, { k: true }, true],
        'and is in flight once the step is done',
      )
      const failed = b.event('s', 'OUT')
      equal(
        [launched(failed), aborted(failed).length, outcomes(failed), b.read('s')?.at],
        [[], 1, ['exit a.other threw', 'event OUT ok'], 'b'],
        'an exit that fails has called nothing, though the step it is in goes on and aborts what it leaves',
      )
      b.start('t', state)
      const out = b.event('t', 'OUT')
      equal(
        [launched(out), b.read('t')?.at],
        [['top', 1], 'b'],
        'an exit as deep as the path it leaves calls what the root declares, as the path is left',
      )
    },
  },

  // holds: handler.scope-reads-under
  {
    name: 'a handler reads what its step has set, taken back and called so far, as a reader would be shown it',
    run: (kernel) => {
      const seen: unknown[] = []
      const state = define({
        arms: { t: { after: 5, expired: () => {} }, k: { each: true, after: 5, expired: () => {} } },
        calls: { c: { kind: 'single', work } },
        on: {
          GO: (_event, { arm, disarm, call, raise, read, ref }) => {
            arm('t')
            seen.push(read(ref)?.armed)
            disarm('t')
            arm('k', 1, 'x')
            call('c')
            seen.push(read(ref)?.armed, read(ref)?.pending)
            raise({ type: 'LOOK' })
          },
        },
        internal: { LOOK: (_event, { snapshot }) => void seen.push(snapshot.armed, snapshot.pending) },
      })
      const b = bench(kernel)
      b.start('s', state)
      b.event('s', 'GO')
      equal(
        seen,
        [{ t: true, k: {} }, { t: false, k: { x: true } }, { c: false }, { t: false, k: { x: true } }, { c: true }],
        'a timer as it is set or taken back, a call once its handler has returned, and a later handler given the same',
      )
    },
  },

  // holds: call.when-pending
  {
    name: 'a call restarted in its own step is launched once, with what it was called with last',
    run: (kernel) => {
      const state = define({
        calls: {
          keyed: { kind: 'each', whenPending: 'restart', work },
          one: { kind: 'single', whenPending: 'restart', work: other },
          more: { kind: 'many', work: other },
        },
        on: {
          KEYED: (_event, { call }) => (call('keyed', 1, 'k'), call('keyed', 2, 'k'), call('keyed', 3, 'j')),
          ONE: (_event, { call }) => (call('one', 1), call('one', 2), call('one', 3)),
          AGAIN: (_event, { call, cancel }) => (
            call('more', 'm'),
            call('keyed', 4, 'k'),
            call('keyed', 5, 'k'),
            call('more', 'n'),
            cancel('more')
          ),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const keyed = b.event('s', 'KEYED')
      equal(
        [ran(work)(keyed), of(keyed, 'abort').length],
        [[2, 3], 0],
        'a key restarted in its own step launches only its last, and aborts none',
      )
      const one = b.event('s', 'ONE')
      equal([ran(other)(one), of(one, 'abort').length, pending(b, 'one')], [[3], 0, true], 'and a single the same')
      const launchedBefore = must(works(keyed)[0])
      const again = b.event('s', 'AGAIN')
      equal(
        [ran(work)(again), ran(other)(again), aborted(again)],
        [[5], [], [launchedBefore]],
        'one launched by a step before is aborted by a restart beside what its own step takes back, which is not',
      )
    },
  },

  // holds: call.when-pending
  {
    name: 'a call ignored in its own step is launched once, with what it was called with first',
    run: (kernel) => {
      const state = define({
        calls: {
          keyed: { kind: 'each', work },
          one: { kind: 'single', work: other },
        },
        on: {
          KEYED: (_event, { call }) => (call('keyed', 1, 'k'), call('keyed', 2, 'k'), call('keyed', 3, 'j')),
          ONE: (_event, { call }) => (call('one', 1), call('one', 2), call('one', 3)),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const keyed = b.event('s', 'KEYED')
      equal([ran(work)(keyed), of(keyed, 'abort').length], [[1, 3], 0], 'a key ignores what its own step asks again')
      const one = b.event('s', 'ONE')
      equal([ran(other)(one), of(one, 'abort').length, pending(b, 'one')], [[1], 0, true], 'and a single the same')
    },
  },

  // holds: call.cancel
  {
    name: 'a cancel takes back what is in flight and drops what waits, in the order written, and no done runs',
    run: (kernel) => {
      const done: unknown[] = []
      const state = define({
        calls: {
          each: { kind: 'each', concurrency: 2, work, done: (_outcome, { key }) => void done.push(key) },
          many: { kind: 'many', work },
        },
        on: {
          EACH: (event, { call }) => call('each', undefined, carried(event) as string),
          CANCEL: (event, { cancel }) => cancel('each', carried(event) as string | undefined),
          MANY: (_event, { call }) => call('many'),
          ALL: (_event, { cancel }) => cancel('many'),
          THEN: (_event, { call, cancel }) => {
            cancel('many')
            call('many')
          },
          THROW: (_event, { cancel }) => {
            cancel('each')
            throw new Error('no')
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const a = works(b.event('s', carrying('EACH', 'a')))
      const c = works(b.event('s', carrying('EACH', 'c')))
      b.event('s', carrying('EACH', 'd'))
      b.event('s', carrying('EACH', 'e'))
      equal(aborted(b.event('s', 'THROW')), [], 'a cancel in a handler that fails does nothing')

      const waits = b.event('s', carrying('CANCEL', 'd'))
      equal(
        [aborted(waits), launched(waits), pending(b, 'each')],
        [[], [], { a: true, c: true, e: true }],
        'a cancel of a key that waits takes it out of line',
      )
      const one = b.event('s', carrying('CANCEL', 'a'))
      equal(
        [aborted(one), launched(one).length],
        [a, 1],
        'a cancel of one key takes it back and frees its slot, for the next that waits',
      )
      equal(pending(b, 'each'), { c: true, e: true }, 'and the key taken out of line is not launched')
      b.settle(a[0] as number)
      equal(done, [], 'and its done never runs')

      const all = b.event('s', carrying('CANCEL', undefined))
      equal(aborted(all).length, 2, 'a cancel of no key takes back every key')
      equal([pending(b, 'each'), done], [{}, []], 'and nothing is left in flight')
      ok(c.length === 1, 'the keys were launched')

      b.event('s', 'MANY')
      b.event('s', 'MANY')
      equal(
        [aborted(b.event('s', 'ALL')).length, pending(b, 'many')],
        [2, 0],
        'a cancel of a many takes back all of it',
      )
      b.event('s', 'MANY')
      const then = b.event('s', 'THEN')
      const kinds = then.filter((output) => output.kind === 'abort' || output.kind === 'launch').map((o) => o.kind)
      equal([kinds, pending(b, 'many')], [['abort', 'launch'], 1], 'cancel and call happen in the order written')

      b.start('slow', define({ answers: { PING: { work: other, done: () => 'pinged' } } }))
      const asking = works(then).at(-1) as number
      const nested = only(
        b.step({ kind: 'ask', to: 'slow', name: 'PING', from: 'm', args: undefined, by: asking }),
        'launch',
      )
      const given = b.event('s', 'ALL')
      equal(
        [aborted(given), answersTo(given, 'm').map((outcome) => (outcome.ok ? 'ok' : outcome.failure.kind))],
        [[asking, nested.work], ['abandoned']],
        'a call taken back gives up what its work asked, which is aborted and answered as abandoned',
      )
    },
  },

  // holds: call.belongs-to-its-state
  {
    name: 'a call belongs to the state that declares it: its done and progress run while that is active, and leaving it takes the call back',
    run: (kernel) => {
      const seen: unknown[] = []
      const state = define({
        initial: 'a',
        on: { LEAVE: () => ({ at: 'b' }), BACK: () => ({ at: 'a' }) },
        states: {
          a: {
            calls: {
              fetch: {
                kind: 'each',
                concurrency: 1,
                work,
                progress: (update, { key, input }) => void seen.push(['progress', key, input, update]),
                done: (outcome, { key, input }) => void seen.push(['done', key, input, outcome]),
              },
              bare: { kind: 'single', work: other },
            },
            on: {
              FETCH: (event, { call }) => call('fetch', 'in', carried(event) as string),
              BARE: (_event, { call }) => call('bare'),
            },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const x = works(b.event('s', carrying('FETCH', 'x')))[0] as number
      b.step({ kind: 'progress', work: x, updates: [1, 2] })
      const settled = b.settle(x, { ok: true, value: 'v' })
      equal(
        seen,
        [
          ['progress', 'x', 'in', 1],
          ['progress', 'x', 'in', 2],
          ['done', 'x', 'in', { ok: true, value: 'v' }],
        ],
        'what it reports and how it ends are handed to its state, with its key and what it was called with',
      )
      equal(outcomes(settled), ['done fetch ok'], 'its done is a step of its own')

      const bare = works(b.event('s', 'BARE'))[0] as number
      const failed = b.settle(bare, { ok: false, failure: { kind: 'failed', message: 'down' } })
      equal(
        of(failed, 'defect').map((defect) => defect.message.includes('its bare failed and it declares no done: down')),
        [true],
        'one that fails with no done is a defect that names it',
      )

      const y = works(b.event('s', carrying('FETCH', 'y')))
      b.event('s', carrying('FETCH', 'z'))
      const left = b.event('s', 'LEAVE')
      equal(
        [aborted(left), pending(b, 'fetch')],
        [y, {}],
        'leaving its state takes back what is in flight and what waits',
      )
      seen.length = 0
      b.settle(y[0] as number)
      b.event('s', 'BACK')
      equal([seen, launched(b.all.slice(-1))], [[], []], 'and none of it is handed to the state, or launched later')
    },
  },

  // holds: call.declared
  {
    name: 'a handler calls what its state or one above declares, by a key where it is one for each key, and a call is declared whole',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        calls: { one: { kind: 'single', work }, each: { kind: 'each', work }, many: { kind: 'many', work } },
        on: {
          CALL: (event, { call }) => call(...(carried(event) as [string, unknown?, string?])),
          CANCEL: (event, { cancel }) => cancel(...(carried(event) as [string, string?])),
        },
        states: { a: { states: { inner: { calls: { below: { kind: 'single', work } } } }, initial: 'inner' } },
      })
      const b = bench(kernel)
      b.start('s', state)
      const wrong: Record<string, readonly [string, unknown[]]> = {
        'a call nothing declares': ['CALL', ['none']],
        'a call a state below declares': ['CALL', ['below']],
        'an each with no key': ['CALL', ['each', 1]],
        'an each with a key that is not text': ['CALL', ['each', 1, 7]],
        'a single with a key': ['CALL', ['one', 1, 'k']],
        'a many with a key': ['CALL', ['many', 1, 'k']],
        'a cancel of a single with a key': ['CANCEL', ['one', 'k']],
        'a cancel of nothing declared': ['CANCEL', ['none']],
      }
      for (const [what, [type, value]] of Object.entries(wrong)) {
        const out = b.event('s', carrying(type, value))
        equal(
          [outcomes(out), launched(out), of(out, 'defect').length],
          [[`event ${type} threw`], [], 1],
          `${what}: the handler fails`,
        )
      }
      equal(
        outcomes(b.event('s', carrying('CANCEL', ['each']))),
        ['event CANCEL ok'],
        'a cancel of an each needs no key',
      )

      const refused = refuses(bench(kernel))
      const declared = (call: unknown): Def => ({ calls: { c: call } }) as unknown as Def
      const definitions: Record<string, [Def, string]> = {
        'one that is nothing': [declared(null), 'calls c with what is not a declaration'],
        'one of no kind': [declared({ kind: 'some', work }), 'calls c as some'],
        'one with no work': [declared({ kind: 'single' }), 'calls c with no work'],
        'one whose done is no function': [declared({ kind: 'single', work, done: 1 }), 'calls c with an args'],
        'one whose args is no function': [declared({ kind: 'single', work, args: 1 }), 'calls c with an args'],
        'one whose progress is no function': [declared({ kind: 'single', work, progress: 1 }), 'calls c with an args'],
        'a many that says what to do when pending': [
          declared({ kind: 'many', whenPending: 'ignore', work }),
          'a many call',
        ],
        'one pending some other way': [
          declared({ kind: 'each', whenPending: 'queue', work }),
          'neither restart nor ignore',
        ],
        'a single with a concurrency': [declared({ kind: 'single', concurrency: 2, work }), 'a single call does not'],
        'a concurrency of none': [declared({ kind: 'many', concurrency: 0, work }), 'not a whole number'],
        'a concurrency in part': [declared({ kind: 'each', concurrency: 1.5, work }), 'not a whole number'],
        'calls that are no table': [{ calls: [] } as unknown as Def, 'declares calls that is not a table'],
      }
      for (const [what, [def, says]] of Object.entries(definitions)) {
        ok(refused(def, says), `${what}: the definition is not started`)
      }
    },
  },

  // holds: timer.keyed
  {
    name: 'a timer for each key is one timer for each key it is set for, taken back by key or all at once',
    run: (kernel) => {
      const fired: unknown[] = []
      const state = define({
        arms: {
          t: { each: true, after: 5, expired: ({ key }) => void fired.push(key) },
          once: { each: true, after: 5, whenArmed: 'ignore', expired: () => {} },
          one: { after: 1, expired: ({ key }) => void fired.push(['one', key]) },
        },
        on: {
          ARM: (event, { arm }) => arm(...(carried(event) as [string, number?, string?])),
          DISARM: (event, { disarm }) => disarm(...(carried(event) as [string, string?])),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const arm = (...value: unknown[]) => b.event('s', carrying('ARM', value))
      const disarm = (...value: unknown[]) => b.event('s', carrying('DISARM', value))
      const a = only(arm('t', undefined, 'a'), 'timer').timer
      const bt = only(arm('t', 9, 'b'), 'timer')
      equal([bt.after, armed(b, 't')], [9, { a: true, b: true }], 'each key is a timer of its own')
      const again = arm('t', undefined, 'a')
      equal(of(again, 'untimer'), [{ kind: 'untimer', timer: a }], 'setting one key again takes back that key alone')
      const a2 = only(again, 'timer').timer
      arm('once', undefined, 'x')
      equal(
        of(arm('once', undefined, 'x'), 'timer'),
        [],
        'a key set already is set again only where the timer restarts',
      )
      equal(of(arm('once', undefined, 'y'), 'timer').length, 1, 'and another key is set')

      b.step({ kind: 'expired', timer: a2 })
      equal([fired, armed(b, 't')], [['a'], { b: true }], 'its expired is given the key it was set for')

      arm('t', undefined, 'c')
      equal(of(disarm('t', 'c'), 'untimer').length, 1, 'taking back a key takes back that one')
      arm('t', undefined, 'd')
      const all = disarm('t')
      equal(
        [of(all, 'untimer').map((untimer) => untimer.timer), armed(b, 't')],
        [[bt.timer, (of(b.all, 'timer').at(-1) as { timer: number }).timer], {}],
        'taking back with no key takes back every key, in the order they were set',
      )

      b.step({ kind: 'expired', timer: only(arm('one'), 'timer').timer })
      equal([fired.at(-1), armed(b, 'one')], [['one', undefined], false], 'a timer for no key is given none')
      arm('one')
      disarm('one')
      equal(armed(b, 'one'), false, 'and one taken back is not set')

      const wrong: Record<string, readonly [string, unknown[]]> = {
        'a timer for each key set with none': ['ARM', ['t']],
        'a timer for each key set with a key that is not text': ['ARM', ['t', 1, 7]],
        'a timer for no key set with one': ['ARM', ['one', 1, 'k']],
        'a timer for no key taken back with one': ['DISARM', ['one', 'k']],
      }
      for (const [what, [type, value]] of Object.entries(wrong)) {
        const out = b.event('s', carrying(type, value))
        equal(
          [outcomes(out), of(out, 'timer'), of(out, 'untimer')],
          [[`event ${type} threw`], [], []],
          `${what}: the handler fails`,
        )
      }
      const refused = refuses(bench(kernel))
      ok(
        refused(
          { arms: { t: { each: 'yes', expired: () => {} } } } as unknown as Def,
          'for each key as yes, which is not true',
        ),
        'a timer for each key is declared so with true',
      )
    },
  },

  // holds: publish.in-flight
  {
    name: 'a reader sees each call, load and timer a state declares, by name, and what of it is in flight',
    run: (kernel) => {
      const state = define({
        data: { keys: ['k'] },
        initial: 'a',
        calls: { one: { kind: 'single', work }, each: { kind: 'each', work }, many: { kind: 'many', work: other } },
        loads: {
          page: { work, done: () => {} },
          rows: { from: ['keys'], each: (data) => data['keys'] as string[], work, done: () => {} },
        },
        arms: { t: { after: 1, expired: () => {} }, k: { each: true, after: 1, expired: () => {} } },
        on: {
          GO: (_event, { call, arm }) => {
            call('one')
            call('each', undefined, 'x')
            call('many')
            call('many')
            arm('t')
            arm('k', undefined, 'y')
          },
          MANY: (_event, { call }) => call('many'),
          ARM: (_event, { arm }) => arm('t'),
        },
        states: {
          a: {},
          b: { calls: { later: { kind: 'single', work } }, arms: { after: { after: 1, expired: () => {} } } },
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const value = b.read('s')
      equal(
        [value?.pending, value?.armed],
        [
          { one: false, each: {}, many: 0, page: true, rows: { k: true }, later: false },
          { t: false, k: {}, after: false },
        ],
        'every name its states declare is there, the active ones or not, with nothing in flight but its reads',
      )
      ok(
        Object.getPrototypeOf(value?.pending) === null &&
          Object.getPrototypeOf(value?.armed) === null &&
          Object.getPrototypeOf(value?.pending['rows']) === null &&
          Object.isFrozen(value?.pending) &&
          Object.isFrozen(value?.armed) &&
          Object.isFrozen(value?.pending['rows']),
        'and its tables have no prototype and are frozen',
      )
      equal(
        logOf(started)?.changed['s'],
        { fields: ['keys'], moved: true, at: 'a', pending: true, armed: false },
        'the start’s log says so',
      )

      const go = b.event('s', 'GO')
      equal(
        [b.read('s')?.pending, b.read('s')?.armed],
        [
          { one: true, each: { x: true }, many: 2, page: true, rows: { k: true }, later: false },
          { t: true, k: { y: true }, after: false },
        ],
        'what is called and set is in flight',
      )
      equal(
        [logOf(go)?.changed, of(go, 'publish')],
        [
          { s: { fields: [], moved: false, at: 'a', pending: true, armed: true } },
          [{ kind: 'publish', changed: ['s'] }],
        ],
        'and the step’s log and readers are told, though no field changed',
      )
      const rearmed = b.event('s', 'ARM')
      equal(
        [logOf(rearmed)?.changed, of(rearmed, 'publish')],
        [{}, []],
        'a timer set again is as it was to a reader, and nobody is told',
      )

      const many = of(go, 'launch').filter((launch) => launch.fn === other)
      const settled = b.settle((many[0] as { work: number }).work)
      equal(
        [settled.map((output) => output.kind), b.read('s')?.pending['many']],
        [['publish'], 1],
        'work that settles with no done to run is shown to readers, in a step that logs nothing',
      )

      const quiet = define({
        calls: { e: { kind: 'each', work } },
        arms: { k: { each: true, after: 1, expired: () => {} } },
        on: {
          ARM: (_event, { arm }) => arm('k', undefined, 'x'),
          DISARM: (_event, { disarm }) => disarm('k', 'x'),
        },
      })
      const blinks = define({
        arms: { k: { each: true, after: 1, expired: () => {} } },
        setup: ({ arm, disarm }) => {
          arm('k', undefined, 'x')
          disarm('k', 'x')
        },
      })
      const q = bench(kernel)
      const still = (outputs: readonly Output[], ref: string): unknown => {
        const changed = logOf(outputs)?.changed[ref]
        return [changed?.pending, changed?.armed]
      }
      equal(
        still(q.start('idle', quiet), 'idle'),
        [false, false],
        'a state started with nothing in flight says none is',
      )
      equal(still(q.stop('idle'), 'idle'), [false, false], 'and so does one stopped with nothing in flight')
      q.start('busy', quiet)
      q.event('busy', 'ARM')
      equal(still(q.stop('busy'), 'busy'), [false, true], 'one stopped with a timer set says it is taken back')
      equal(
        still(q.start('blink', blinks), 'blink'),
        [false, false],
        'one set and taken back as it starts says none is',
      )
      q.start('was', quiet)
      q.event('was', 'ARM')
      q.event('was', 'DISARM')
      equal(still(q.stop('was'), 'was'), [false, false], 'and one stopped once its timer was taken back says none is')

      const keyed = define({ calls: { c: { kind: 'each', work } } })
      const called = define({ calls: { c: { kind: 'single', work } }, setup: ({ call }) => call('c') })
      const parent = define({
        initial: 'a',
        states: {
          a: { starts: { kid: { state: keyed } }, on: { GO: () => ({ at: 'b' }) } },
          b: { starts: { kid: { state: called } } },
        },
      })
      const p = bench(kernel)
      p.start('p', parent)
      equal(p.read('p/kid')?.pending, { c: {} }, 'a child started for each key shows its call so')
      equal(
        [logOf(p.event('p', 'GO'))?.changed['p/kid']?.pending, p.read('p/kid')?.pending],
        [true, { c: true }],
        'and one started in its place that declares the name as one call, and calls it, says its pending changed',
      )
    },
  },

  // holds: publish.in-flight
  {
    name: 'a reader is shown the keys in flight in the order they were called, asked or set, the same by either kernel',
    run: (kernel) => {
      const state = define({
        data: { keys: ['k3', 'k1', 'k2'] },
        calls: {
          line: { kind: 'each', concurrency: 1, work: other },
          restarts: { kind: 'each', whenPending: 'restart', work: other },
          numbers: { kind: 'each', work: other },
        },
        loads: {
          rows: { from: ['keys'], each: (data) => data['keys'] as string[], concurrency: 1, work, done: () => {} },
        },
        arms: {
          t: { each: true, after: 1, expired: () => {} },
          once: { each: true, after: 1, whenArmed: 'ignore', expired: () => {} },
        },
        on: {
          LINE: (_event, { call }) => (call('line', 'c', 'c'), call('line', 'a', 'a'), call('line', 'b', 'b')),
          CALL: (_event, { call }) => (call('restarts', 1, 'k1'), call('restarts', 2, 'k2'), call('restarts', 3, 'k3')),
          RESTART: (_event, { call }) => call('restarts', 4, 'k1'),
          ARM: (_event, { arm }) => (
            arm('t', undefined, 'b'),
            arm('t', undefined, 'a'),
            arm('once', undefined, 'b'),
            arm('once', undefined, 'a')
          ),
          REARM: (_event, { arm }) => (arm('t', undefined, 'b'), arm('once', undefined, 'b')),
          NUMBERS: (_event, { call }) => (call('numbers', 1, 'b'), call('numbers', 2, '10'), call('numbers', 3, '9')),
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      const keys = (under: 'pending' | 'armed', name: string): string[] =>
        Object.keys((b.read('s')?.[under][name] ?? {}) as object)
      equal(keys('pending', 'rows'), ['k3', 'k1', 'k2'], 'the keys of a read are in the order they were asked')
      b.settle(must(works(started)[0]))
      equal(keys('pending', 'rows'), ['k1', 'k2'], 'and one that settles leaves the rest in their order')

      const line = b.event('s', 'LINE')
      equal(keys('pending', 'line'), ['c', 'a', 'b'], 'those of a call in the order called, in flight or waiting')
      b.settle(must(works(line)[0]))
      equal(keys('pending', 'line'), ['a', 'b'], 'and the next given a slot keeps its place')

      b.event('s', 'CALL')
      equal(keys('pending', 'restarts'), ['k1', 'k2', 'k3'], 'in the order called whatever the keys are')
      const restarted = b.event('s', 'RESTART')
      equal(
        [keys('pending', 'restarts'), logOf(restarted)?.changed['s']?.pending],
        [['k2', 'k3', 'k1'], true],
        'a key restarted is called anew, and goes last, which readers are told',
      )

      b.event('s', 'ARM')
      equal(
        [keys('armed', 't'), keys('armed', 'once')],
        [
          ['b', 'a'],
          ['b', 'a'],
        ],
        'a timer’s keys in the order set',
      )
      const rearmed = b.event('s', 'REARM')
      equal(
        [keys('armed', 't'), keys('armed', 'once'), logOf(rearmed)?.changed['s']?.armed],
        [['a', 'b'], ['b', 'a'], true],
        'one set again goes last, and one that ignores it keeps its place',
      )

      b.event('s', 'NUMBERS')
      equal(
        keys('pending', 'numbers'),
        ['9', '10', 'b'],
        'keys that are indices of an array come first, smallest first, as a table orders them',
      )
    },
  },

  // holds: data.names-shared-alike
  {
    name: 'a state declares no call, load or timer a state above it declares, and states that share a name declare it alike',
    run: (kernel) => {
      const refused = refuses(bench(kernel))
      const one = { kind: 'single', work } as const
      const load = { work, done: () => {} }
      const timer = { after: 1, expired: () => {} }
      const wrong: Record<string, [Def, string]> = {
        'a call declared again below': [
          { calls: { x: one }, initial: 'a', states: { a: { calls: { x: one } } } },
          '.a declares x under calls, which r',
        ],
        'a load declared again below': [
          { loads: { x: load }, initial: 'a', states: { a: { loads: { x: load } } } },
          'declares already under pending',
        ],
        'a load named as a call above': [
          { calls: { x: one }, initial: 'a', states: { a: { initial: 'b', states: { b: { loads: { x: load } } } } } },
          '.a.b declares x under loads, which r',
        ],
        'a call and a load of one state': [{ calls: { x: one }, loads: { x: load } }, 'which it declares already'],
        'a timer declared again below': [
          { arms: { x: timer }, initial: 'a', states: { a: { arms: { x: timer } } } },
          'declares already under armed',
        ],
        'states beside each other that call a name two ways': [
          { initial: 'a', states: { a: { calls: { x: one } }, b: { calls: { x: { kind: 'many', work } } } } },
          '.b declares x as a many call, and r',
        ],
        'states beside each other that call a name one and for each key': [
          { initial: 'a', states: { a: { calls: { x: one } }, b: { calls: { x: { kind: 'each', work } } } } },
          '.b declares x as an each call, and r',
        ],
        'states beside each other that call and load a name': [
          { initial: 'a', states: { a: { calls: { x: one } }, b: { loads: { x: load } } } },
          '.b declares x as a load, and r',
        ],
        'states beside each other that set a timer two ways': [
          { initial: 'a', states: { a: { arms: { x: timer } }, b: { arms: { x: { ...timer, each: true } } } } },
          '.b declares x as a timer for each key, and r',
        ],
      }
      for (const [what, [def, says]] of Object.entries(wrong)) {
        ok(refused(def, says), `${what}: not started`)
      }

      const state = define({
        initial: 'a',
        arms: { save: timer },
        on: { A: () => ({ at: 'a' }), B: () => ({ at: 'b' }) },
        states: {
          a: { calls: { save: { kind: 'single', work } }, on: { SAVE: (_event, { call }) => call('save') } },
          b: { calls: { save: { kind: 'single', work: other } }, on: { SAVE: (_event, { call }) => call('save') } },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      ok(
        b.read('s') !== undefined,
        'states beside each other share a name they declare alike, and a call shares one with a timer',
      )
      equal(only(b.event('s', 'SAVE'), 'launch').fn, work, 'a call is the active state’s')
      equal(
        [pending(b, 'save'), armed(b, 'save')],
        [true, false],
        'and a reader sees it under pending, apart from the timer',
      )
      b.event('s', 'B')
      equal(pending(b, 'save'), false, 'the state left took its call back')
      equal(only(b.event('s', 'SAVE'), 'launch').fn, other, 'and the state now active calls its own')
    },
  },

  // holds: data.names-shared-alike
  {
    name: 'states beside each other may load a name one in one and for each key in the other, shown as the active one has it',
    run: (kernel) => {
      const state = define({
        data: { keys: ['k1', 'k2'] },
        initial: 'a',
        on: { A: () => ({ at: 'a' }), B: () => ({ at: 'b' }) },
        states: {
          a: { loads: { x: { work, done: () => {} } } },
          b: {
            loads: {
              x: {
                from: ['keys'],
                each: (data) => data['keys'] as string[],
                args: (_data, key) => key,
                work: other,
                done: () => {},
              },
            },
          },
        },
      })
      const b = bench(kernel)
      const read = only(b.start('s', state), 'launch')
      ok(b.read('s') !== undefined, 'a definition whose states beside each other load a name two ways is started')
      equal(pending(b, 'x'), true, 'the one read for no key is shown as one')
      b.settle(read.work, { ok: true, value: 1 })
      equal(pending(b, 'x'), false, 'and as none once it has settled')
      const each = of(b.event('s', 'B'), 'launch')
      equal(
        each.map((one) => [one.fn === other, one.input]),
        [
          [true, 'k1'],
          [true, 'k2'],
        ],
        'the state beside it reads for each key',
      )
      equal(
        Object.keys(pending(b, 'x') as object).sort(),
        ['k1', 'k2'],
        'and what it has in flight is shown by its keys',
      )
      b.settle(must(each[0]).work, { ok: true, value: 1 })
      equal(Object.keys(pending(b, 'x') as object), ['k2'], 'one key settling takes that key out')
      b.settle(must(each[1]).work, { ok: true, value: 1 })
      equal(pending(b, 'x'), false, 'and with none in flight the name is shown as the first state to declare it does')
      const again = only(b.event('s', 'A'), 'launch')
      equal([again.fn === work, pending(b, 'x')], [true, true], 'going back reads for no key again')
    },
  },

  // holds: reconcile.loads-take-turns
  {
    name: 'a read for each key with a concurrency reads that many keys at once, and the rest wait their turn',
    run: (kernel) => {
      const state = define({
        data: { keys: ['a', 'b', 'c'] },
        loads: {
          rows: {
            from: ['keys'],
            each: (data) => data['keys'] as string[],
            args: (_data, key) => key,
            concurrency: 1,
            work,
            done: () => {},
          },
        },
        on: { SET: (event) => ({ data: { keys: carried(event) } }) },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      equal(
        [launched(started), pending(b, 'rows')],
        [['a'], { a: true, b: true, c: true }],
        'one key is read, and the rest wait',
      )
      const unasked = b.event('s', carrying('SET', ['a', 'c']))
      equal([launched(unasked), aborted(unasked)], [[], []], 'a key no longer asked for is dropped while it waits')
      equal(launched(b.settle(works(started)[0] as number)), ['c'], 'when a read settles the next to wait is read')
      equal(pending(b, 'rows'), { c: true }, 'and a reader sees what is in flight')

      const refused = refuses(bench(kernel))
      ok(
        refused({ loads: { x: { work, done: () => {}, concurrency: 2 } } }, 'a load for no key'),
        'a read for no key takes no concurrency',
      )
      ok(
        refused({ loads: { x: { each: () => [], work, done: () => {}, concurrency: 0 } } }, 'not a whole number'),
        'and a concurrency is a whole number of at least 1',
      )
    },
  },

  // holds: reconcile.loads-poll
  {
    name: 'a read that polls is read again a while after each settles, for as long as its state asks for it',
    run: (kernel) => {
      const done: unknown[] = []
      const state = define({
        data: { q: 1 },
        initial: 'a',
        on: { LEAVE: () => ({ at: 'b' }), SET: (event) => ({ data: { q: carried(event) } }) },
        states: {
          a: {
            loads: {
              now: {
                from: ['q'],
                args: (data) => data['q'],
                every: 10,
                work,
                done: (outcome) => void done.push(outcome),
              },
              later: { args: () => 'later', every: { ms: 20, first: 'after' }, work: other, done: () => {} },
            },
            on: { RELOAD: (_event, { reload }) => reload('later') },
          },
          b: {},
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      equal(launched(started), [1], 'a read that polls is read at once, unless it waits first')
      const waits = only(started, 'timer')
      equal(
        [waits.after, pending(b, 'later')],
        [20, false],
        'one that waits first sets its timer, and is not in flight',
      )

      const settled = b.settle(works(started)[0] as number, { ok: true, value: 'v' })
      const next = only(settled, 'timer')
      equal(
        [next.after, done.length, pending(b, 'now')],
        [10, 1, false],
        'once it settles its timer is set, as its done runs',
      )
      const again = b.step({ kind: 'expired', timer: next.timer })
      equal(
        [launched(again), pending(b, 'now'), logOf(again)],
        [[1], true, undefined],
        'and when it expires it is read again',
      )

      const first = b.step({ kind: 'expired', timer: waits.timer })
      equal(launched(first), ['later'], 'one that waited is read when its timer expires')
      b.settle(works(first)[0] as number)
      const reloaded = b.event('s', 'RELOAD')
      equal(
        [of(reloaded, 'untimer').length, launched(reloaded)],
        [1, ['later']],
        'a reload takes back its timer and reads at once',
      )

      b.settle(works(again)[0] as number)
      const changed = b.event('s', carrying('SET', 2))
      equal(
        [launched(changed), of(changed, 'untimer').length],
        [[2], 1],
        'args that change read at once, and take its timer back',
      )
      const polling = only(b.settle(works(changed)[0] as number), 'timer').timer
      const left = b.event('s', 'LEAVE')
      equal(of(left, 'untimer'), [{ kind: 'untimer', timer: polling }], 'leaving its state takes back its timer')

      const refused = refuses(bench(kernel))
      const polls = (every: unknown): Def => ({ loads: { x: { work, done: () => {}, every } } }) as unknown as Def
      ok(refused(polls(0), 'x every 0'), 'a read is polled at least 1 apart')
      ok(!refused(polls(1), 'every'), 'and 1 apart is so')
      ok(refused(polls('5'), 'x every 5'), 'by a number')
      ok(refused(polls({ ms: 5, first: 'later' }), 'first later'), 'that is first read at once or after')
    },
  },
]
