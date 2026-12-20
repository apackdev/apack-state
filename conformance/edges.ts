// The edges of the contract: what a kernel does with a scope kept past its handler, a value that is not plain, a
// definition that is not one, a limit that is no count, a time that is no number and a unit that keeps a throw
// or never runs what it was given.
import { execute, History } from '../contract/ownership.ts'
import {
  answered,
  define,
  given,
  prepared,
  type AnswerScope,
  type AnyEvent,
  type Def,
  type Input,
  type Next,
  type Output,
  type StepScope,
  type WorkFailure,
  type WorkOutcome,
} from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, rows, type Case } from './bench.ts'
import { equal, ok, throws } from './expect.ts'

const work = (): void => {}
const failed = { ok: false, failure: { kind: 'failed', message: 'broke' } } as const

/** A value `await` would wait for that is a function, not an object. */
const callable = (): unknown =>
  Object.assign(() => {}, { [['th', 'en'].join('')]: (resolve: (v: unknown) => void) => resolve(1) })

export const edges: readonly Case[] = [
  // holds: handler.scope-ends-with-it
  {
    name: 'a scope is dead once its handler has returned, before the change it returned is made',
    run: (kernel) => {
      let stashed: StepScope | undefined
      let kept: AnswerScope | undefined
      const used: boolean[] = []
      const late = (use: (scope: StepScope) => void): void => {
        const scope = stashed
        if (scope !== undefined) used.push(throws(() => use(scope)))
      }
      const state = define({
        initial: 'a',
        data: { n: 0 },
        arms: { t: { after: 10, expired: () => ({ data: { n: 1 } }) } },
        internal: { LATE: () => ({ data: { n: 5 } }) },
        answers: {
          KEEP: (_args, scope) => {
            kept = scope
            return 1
          },
        },
        on: {
          GO: (event, scope): Next => {
            stashed = scope
            return { at: (event as AnyEvent & { to: string }).to }
          },
        },
        states: {
          a: {},
          b: {
            initial: () => {
              late((scope) => scope.raise({ type: 'LATE' }))
              late((scope) => scope.arm('t'))
              return 'x'
            },
            states: { x: {} },
          },
          c: {
            run: {
              args: () => {
                late((scope) => scope.arm('t'))
                late((scope) => scope.tell('s', { type: 'LATE' }))
                return 1
              },
              work,
            },
          },
          d: { initial: () => (stashed?.raise({ type: 'LATE' }), 'x'), states: { x: {} } },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const into = b.event('s', { type: 'GO', to: 'b' } as AnyEvent)
      equal(used, [true, true], 'what a move calls to choose where it starts cannot use the handler’s scope')
      equal([b.read('s')?.at, b.read('s')?.data['n']], ['b.x', 0], 'so nothing was raised through it')
      equal(of(into, 'timer'), [], 'and no timer was set through it')
      b.event('s', { type: 'GO', to: 'c' } as AnyEvent)
      equal(used, [true, true, true, true], 'nor can the args of what the move starts')
      const out = b.event('s', { type: 'GO', to: 'd' } as AnyEvent)
      equal(
        [logOf(out)?.handled[0]?.outcome, b.read('s')?.at],
        ['threw', 'c'],
        'and a use that is not caught fails the handler whose move called it',
      )

      b.ask('s', 'KEEP', 'k')
      ok(
        throws(() => kept?.refuse('k', 'm')),
        'what an answerer was given to refuse with is dead with the rest',
      )
      ok(
        throws(() => kept?.forward('s')),
        'and so is what it was given to forward with',
      )
    },
  },

  // holds: step.input-frozen
  {
    name: 'every input is frozen through before anything sees it: a failure, what a start gives, and every own key',
    run: (kernel) => {
      let failed: WorkFailure | undefined
      let received: unknown
      let wrote = false
      const state = define({
        data: { box: given },
        initial: (data) => {
          wrote = !throws(() => {
            ;(data['box'] as { n: number }).n++
          })
          return 'a'
        },
        holds: {
          g: {
            acquire: work,
            release: work,
            failed: (failure) => {
              failed = failure
              try {
                ;(failure as { message: string }).message = 'changed'
              } catch {
                // frozen, as it must be
              }
            },
          },
        },
        on: { SEE: (event) => void (received = event) },
        states: { a: {} },
      })
      const box = { n: 1 }
      const config = kernel.create()
      const input: Input = { at: 1, kind: 'start', ref: 's', state, given: { box } }
      const first = kernel.step(config, input)
      const second = kernel.step(config, input)
      equal(wrote, false, 'what a start gives cannot be written to by the initial that chooses by it')
      equal(
        [kernel.read(first.config, 's')?.data, kernel.read(second.config, 's')?.data],
        [{ box: { n: 1 } }, { box: { n: 1 } }],
        'so the same start from the same configuration starts the same state',
      )

      const b = bench(kernel)
      const hold = only(b.start('s', state, { box: { n: 1 } }), 'acquire').hold
      const failure: WorkFailure = { kind: 'failed', message: 'broke' }
      b.step({ kind: 'acquired', hold, outcome: { ok: false, failure } })
      equal(failure.message, 'broke', 'a failure handed to failed cannot be written to')
      ok(
        !Object.isFrozen(failure) && failed && Object.isFrozen(failed),
        'only the failure seen by the handler is frozen',
      )

      const mark = Symbol('mark')
      const under = { deep: [1] }
      const hidden = { deep: [2] }
      const event = { type: 'SEE', [mark]: under } as AnyEvent
      Object.defineProperty(event, 'hidden', { value: hidden, enumerable: false })
      b.event('s', event)
      const copy = received as { [mark]: typeof under; hidden: typeof hidden }
      ok(![under, under.deep, hidden, hidden.deep].some(Object.isFrozen), 'the source stays writable')
      ok(
        [copy[mark], copy[mark].deep, copy.hidden, copy.hidden.deep].every(Object.isFrozen),
        'hidden and symbol fields are frozen through',
      )
      under.deep.push(2)
      hidden.deep.push(3)
      equal([copy[mark], copy.hidden], [{ deep: [1] }, { deep: [2] }], 'the reader sees the first observation')
      ok(!Object.prototype.propertyIsEnumerable.call(copy, 'hidden'), 'hidden stays hidden')
    },
  },

  // holds: step.input-frozen
  {
    name: 'a value that reads a key through a getter is not one value, and is taken nowhere',
    run: (kernel) => {
      let read = 0
      const live = (): object => ({ deep: [Object.defineProperty({}, 'n', { get: () => ++read, enumerable: true })] })
      const seen: unknown[] = []
      const state = define({
        data: { n: 0, box: given },
        run: { work, done: (outcome) => void seen.push(outcome) },
        holds: { g: { acquire: work, release: work, failed: (failure) => void seen.push(failure) } },
        on: {
          SEE: (event) => void seen.push(event),
          LIVE: () => ({ data: { n: live() } }) as unknown as Next,
        },
        answers: { GET: (args) => (seen.push(args), 1) },
      })
      ok(
        throws(() => define({ data: { box: live() } })),
        'a definition whose data reads through a getter below its top is not defined',
      )

      const b = bench(kernel)
      const refused = b.start('r', state, { box: live() })
      equal(
        [b.read('r'), of(refused, 'defect').length, of(refused, 'launch').length],
        [undefined, 1, 0],
        'a start that gives one starts nothing',
      )
      const started = b.start('s', state, { box: 1 })
      const sent = b.event('s', { type: 'SEE', ...live() })
      equal([of(sent, 'defect').length, logOf(sent)], [1, undefined], 'an event that holds one is a defect and no step')
      const asked = b.ask('s', 'GET', 'me', live())
      equal(
        [answersTo(asked, 'me').map((outcome) => !outcome.ok && outcome.failure.kind), of(asked, 'defect').length],
        [['failed'], 1],
        'an ask whose args hold one is answered that it failed',
      )
      equal(seen, [], 'and no handler is given any of them')

      const changed = b.event('s', 'LIVE')
      equal(
        [logOf(changed)?.handled[0]?.outcome, of(changed, 'defect').length, b.read('s')?.data],
        ['refused', 1, { n: 0, box: 1 }],
        'a change whose data holds one is refused',
      )

      const settled = b.settle(only(started, 'launch').work, { ok: true, value: live() })
      const acquired = b.step({
        kind: 'acquired',
        hold: only(started, 'acquire').hold,
        outcome: { ok: false, failure: live() as WorkFailure },
      })
      equal(
        [of(settled, 'defect').length, of(acquired, 'defect').length],
        [1, 1],
        'what work ended with that holds one is a defect',
      )
      equal(
        seen.map((outcome) => {
          const failure = (outcome as { failure?: WorkFailure }).failure ?? (outcome as WorkFailure)
          return failure.kind
        }),
        ['failed', 'failed'],
        'and the work has still ended: it failed',
      )

      const held = define({ holds: { g: { acquire: work, release: work } } })
      const hold = only(b.start('t', held), 'acquire').hold
      b.step({ kind: 'acquired', hold, outcome: { ok: true } })
      b.stop('t')
      const released = b.step({ kind: 'released', hold, outcome: { ok: false, failure: live() as WorkFailure } })
      equal(
        of(released, 'stopped').map((stopped) => stopped.ref),
        ['t'],
        'nor is a release that ended with one waited for: the stop it held up is done',
      )

      const wide = define({
        initial: 'open',
        states: {
          open: {
            holds: { g: { acquire: work, release: work, failed: () => void seen.push('failed') } },
            on: { SHUT: () => ({ at: 'shut' }) },
          },
          shut: { on: { OPEN: () => ({ at: 'open' }) } },
        },
      })
      const went = (): WorkOutcome => ({ ok: true, ...live() }) as WorkOutcome
      const first = only(b.start('u', wide), 'acquire').hold
      const got = b.step({ kind: 'acquired', hold: first, outcome: went() })
      equal(
        [of(got, 'defect').length, seen.includes('failed')],
        [1, false],
        'an acquire that went well and says more that is not one value is a defect, and went well',
      )
      equal(
        of(b.event('u', 'SHUT'), 'release').map((release) => release.hold),
        [first],
        'so what it acquired is held, and released when its state is left',
      )
      const second = only(b.event('u', 'OPEN'), 'acquire').hold
      b.event('u', 'SHUT')
      equal(
        of(b.step({ kind: 'acquired', hold: second, outcome: went() }), 'release').map((release) => release.hold),
        [second],
        'and one that ends so after its state was left is released as any other',
      )

      const kept = { deep: [1] }
      const partly = { type: 'SEE', kept, ...live() } as AnyEvent
      b.event('s', partly)
      const table = { kept, more: live() }
      b.event('s', { type: 'SEE', table } as AnyEvent)
      const def = { data: { kept, more: live() } }
      ok(
        throws(() => define(def)),
        'a definition that holds one below what is plain is not defined',
      )
      ok(
        ![partly, table, kept, kept.deep, def, def.data].some(Object.isFrozen),
        'and what is not taken is left as it was: none of it is frozen',
      )
      equal(seen.length, 2, 'and no handler saw any of it')

      const input = (field: string, value: unknown): Input => {
        const whole = { at: 500, kind: 'event', to: 's', event: { type: 'SEE' } }
        return Object.defineProperty(whole, field, { get: () => (read++, value), enumerable: true }) as Input
      }
      for (const field of ['at', 'kind', 'to', 'event']) {
        const stepped = kernel.step(b.config, input(field, field === 'at' ? Number.POSITIVE_INFINITY : { type: 'SEE' }))
        equal(
          [stepped.config === b.config, of(stepped.outputs, 'defect').length, stepped.outputs.length],
          [true, 1, 1],
          `an input that reads its ${field} through a getter is not one input: a defect, and nothing else`,
        )
      }
      equal(seen.length, 2, 'which no handler is given')
      equal(read, 0, 'and no getter is called to find any of this out')
    },
  },

  // holds: step.function
  {
    name: 'how deep a value goes is no limit on it: one deeper than any stack is taken, kept and compared',
    run: (kernel) => {
      const DEEP = 200_000
      /** A table inside a table, `DEEP` times, around `at`. Each call makes one anew. */
      const nest = (at: unknown): { readonly in: unknown } => {
        let made: { readonly in: unknown } = { in: at }
        for (let depth = 1; depth < DEEP; depth += 1) made = { in: made }
        return made
      }
      /** How deep a nest goes and what is at its end, read without the stack. */
      const end = (value: unknown): [number, unknown, boolean] => {
        let [depth, under, frozen] = [0, value, true]
        while (typeof under === 'object' && under !== null && 'in' in under) {
          frozen &&= Object.isFrozen(under)
          under = under.in
          depth += 1
        }
        return [depth, under, frozen]
      }
      const state = define({
        data: { kept: null, page: 0 },
        follows: {
          rows: {
            feature: 'f',
            view: 'v',
            from: ['page'],
            args: (data) => nest(Number(data['page']) > 1),
            updated: () => {},
          },
        },
        on: {
          KEEP: (event) => ({ data: { kept: (event as { in?: unknown }).in } }),
          PAGE: (event) => ({ data: { page: (event as { page?: unknown }).page } }),
        },
        answers: { ECHO: (args) => args },
      })
      const kindsOf = (outputs: readonly Output[]): string[] => outputs.map((output) => output.kind)
      const b = bench(kernel)
      equal(kindsOf(b.start('s', state)).includes('follow'), true, 'it follows a view, given what is nested deep')
      const kept = b.event('s', { type: 'KEEP', in: nest('end') } as AnyEvent)
      equal(kindsOf(kept).includes('defect'), false, 'an event nested deeper than a stack is no defect')
      equal(end(b.read('s')?.data['kept']), [DEEP, 'end', true], 'what it held is kept whole, and frozen through')
      const answer = b.ask('s', 'ECHO', 'me', nest('asked')).find((output) => output.kind === 'answer')
      const outcome = answer?.kind === 'answer' ? answer.outcome : undefined
      equal(end(outcome?.ok === true ? outcome.value : undefined), [DEEP, 'asked', true], 'and so is what an ask gave')
      equal(
        kindsOf(b.event('s', { type: 'PAGE', page: 1 } as AnyEvent)).filter((kind) => kind.endsWith('follow')),
        [],
        'args that make the same value anew, as deep, ask for what is followed already',
      )
      equal(
        kindsOf(b.event('s', { type: 'PAGE', page: 2 } as AnyEvent)).filter((kind) => kind.endsWith('follow')),
        ['unfollow', 'follow'],
        'and args that differ only at the very end ask for another',
      )
    },
  },

  // holds: step.function
  {
    name: 'a shared table held twice is compared by what each place holds, and a cycle in declaration args is refused',
    run: (kernel) => {
      const kindsOf = (outputs: readonly Output[]): string[] => outputs.map((output) => output.kind)
      const loops = (): [object, object] => {
        const one: { p?: unknown } = {}
        one.p = one
        const two: { p?: unknown } = {}
        two.p = { p: two }
        return [one, two]
      }
      const state = define({
        data: { page: 3 },
        follows: {
          rows: {
            feature: 'f',
            view: 'v',
            from: ['page'],
            args: (data) => {
              const page = Number(data['page'])
              if (page === 0 || page === 1) return loops()[page]
              // One table twice, then two tables of which one differs: in either place
              const twice = { v: 1 }
              if (page === 3) return { x: twice, y: twice }
              if (page === 6) return { x: { v: 1 }, y: { v: 1 } }
              return page === 4 ? { x: { v: 1 }, y: { v: 2 } } : { x: { v: 2 }, y: { v: 1 } }
            },
            updated: () => {},
          },
        },
        on: { PAGE: (event) => ({ data: { page: (event as { page?: unknown }).page } }) },
      })
      const b = bench(kernel)
      b.start('s', state)
      equal(
        kindsOf(b.event('s', { type: 'PAGE', page: 6 } as AnyEvent)),
        ['publish', 'log'],
        'a table held twice is equal to two tables holding the same',
      )
      for (const page of [4, 3, 5, 3]) {
        equal(
          kindsOf(b.event('s', { type: 'PAGE', page } as AnyEvent)).filter((kind) => kind.endsWith('follow')),
          ['unfollow', 'follow'],
          'a table held twice is not the same as two tables of which one differs, wherever that one is',
        )
      }
      for (const page of [0, 1]) {
        const out = b.event('s', { type: 'PAGE', page } as AnyEvent)
        ok(
          only(out, 'defect').message.includes('holds itself'),
          `cycle page ${page}: cyclic declaration args is refused with a defect`,
        )
      }
    },
  },

  // holds: reconcile.follows-data
  {
    name: 'what a declaration is given is the same by every key it has, and non-plain args are refused',
    run: (kernel) => {
      const under = Symbol('under')
      const hidden = (h: number): object => Object.defineProperty({}, 'h', { value: h, enumerable: false })
      const bare = (v: number): object => Object.assign(Object.create(null) as Record<string, unknown>, { m: v })
      /** Pairs of args: each first and second differ, and a kernel that looked at less would take them as one. */
      const pairs: readonly (readonly [string, () => unknown, () => unknown])[] = [
        ['a key that is a symbol', () => ({ [under]: 1 }), () => ({ [under]: 2 })],
        ['a key that is not listed', () => hidden(1), () => hidden(2)],
        ['a key of another name that holds nothing', () => ({ a: undefined }), () => ({ b: undefined })],
        ['null-prototype objects with different values', () => bare(1), () => bare(2)],
        ['zero and zero below it', () => ({ n: 0 }), () => ({ n: -0 })],
      ]
      /** Pairs that are the same, made anew each time. */
      const alike: readonly (readonly [string, () => unknown])[] = [
        ['a key that is a symbol', () => ({ [under]: { v: 1 } })],
        ['a key that is not listed', () => hidden(1)],
        ['what is no number, which is the same as itself', () => ({ n: Number.NaN })],
        ['null-prototype objects with the same value', () => bare(1)],
      ]
      const followed = (first: () => unknown, second: () => unknown): string[] => {
        const state = define({
          data: { page: 0 },
          follows: {
            rows: {
              feature: 'f',
              view: 'v',
              from: ['page'],
              args: (data) => (data['page'] === 0 ? first() : second()),
              updated: () => {},
            },
          },
          on: { PAGE: () => ({ data: { page: 1 } }) },
        })
        const b = bench(kernel)
        b.start('s', state)
        return b
          .event('s', 'PAGE')
          .map((output) => output.kind)
          .filter((kind) => kind.endsWith('follow'))
      }
      for (const [what, first, second] of pairs) {
        equal(followed(first, second), ['unfollow', 'follow'], `${what}: two that differ there are asked for anew`)
      }
      for (const [what, make] of alike) equal(followed(make, make), [], `${what}: two alike go on as one`)

      // Non-plain declaration args are refused with a defect
      const badFollow = define({
        data: { page: 0 },
        follows: {
          rows: {
            feature: 'f',
            view: 'v',
            from: ['page'],
            args: () => ({ m: new Map([[1, 1]]) }),
            updated: () => {},
          },
        },
      })
      const bf = bench(kernel)
      const bfOut = bf.start('s', badFollow)
      ok(only(bfOut, 'defect').message.includes('Map'), 'non-plain follows args is refused with a defect')

      /** Whether args are asked again, and with what, when a field named in `from` goes from one value to another. */
      const asked = (one: number, other: number): unknown[] => {
        const seen: unknown[] = []
        const state = define({
          data: { x: one },
          follows: {
            rows: {
              feature: 'f',
              view: 'v',
              from: ['x'],
              args: (data) => (seen.push(Object.is(data['x'], -0) ? 'below' : data['x']), {}),
              updated: () => {},
            },
          },
          on: { SET: () => ({ data: { x: other } }) },
        })
        const b = bench(kernel)
        b.start('s', state)
        b.event('s', 'SET')
        return seen.slice(1)
      }
      equal(asked(0, -0), ['below'], 'a field named in `from` that goes from zero to zero below it has changed')
      equal(asked(-0, 0), [0], 'and from zero below it to zero')
      equal(asked(Number.NaN, Number.NaN), [], 'and one that is no number, and then no number, has not')
      equal(asked(1, 1), [], 'as one that holds what it held has not')

      /** What a delivery that sets the field it is asked from, and its args give, to `to` is handled as. */
      const delivered = (one: number, to: number): string[] => {
        const state = define({
          data: { x: one },
          follows: {
            rows: {
              feature: 'f',
              view: 'v',
              from: ['x'],
              args: (data) => ({ x: data['x'] }),
              updated: () => ({ data: { x: to } }),
            },
          },
        })
        const b = bench(kernel)
        const follow = only(b.start('s', state), 'follow').follow
        const out = b.step({ kind: 'view', follow, rows: 1 })
        return [
          ...(logOf(out)?.handled ?? []).map((h) => `${h.name} ${h.outcome}`),
          ...of(out, 'defect').map(() => 'a circle'),
        ]
      }
      equal(delivered(0, -0), ['rows ok', 'a circle'], 'a delivery that sets it to zero below it has set it: a circle')
      equal(delivered(Number.NaN, Number.NaN), ['rows ok'], 'and one that sets no number where none was has not')
    },
  },

  // holds: data.frozen
  {
    name: 'a getter hidden until freezing cannot enter a snapshot',
    run: (kernel) => {
      let read = 0
      const target = Object.defineProperty({}, 'n', { get: () => ++read, enumerable: true, configurable: true })
      // It says a plain field for as long as its target can be added to, which freezing it ends
      const box = new Proxy(target, {
        getOwnPropertyDescriptor: (inner, key) =>
          key === 'n' && Object.isExtensible(inner)
            ? { value: 1, writable: true, enumerable: true, configurable: true }
            : Reflect.getOwnPropertyDescriptor(inner, key),
      })
      const seen: unknown[] = []
      const b = bench(kernel)
      b.start('s', define({ on: { SEE: (event) => void seen.push(event) } }))
      equal(
        of(b.event('s', { type: 'SEE', box } as unknown as AnyEvent), 'defect'),
        [],
        'the first data descriptor is taken',
      )
      equal([seen, read], [[{ type: 'SEE', box: { n: 1 } }], 0], 'the handler gets the data, its getter never runs')
      ok(Object.isExtensible(target), 'the source was never frozen')
    },
  },

  // holds: data.frozen
  // holds: step.function
  {
    name: 'every key a value has is walked at every depth: one under a symbol is frozen, and a getter is refused',
    run: (kernel) => {
      const under = Symbol('under')
      const state = define({
        data: { seen: 0 },
        on: {
          GO: (event) => {
            const inner = (event as unknown as { deep: Record<symbol, { n: number }> }).deep[under]
            if (inner === undefined) return
            inner.n += 1
            return { data: { seen: inner.n } }
          },
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const input = {
        kind: 'event',
        to: 's',
        event: { type: 'GO', deep: { [under]: { n: 0 } } },
        at: 1,
      } as unknown as Input
      for (const time of ['once', 'again']) {
        const stepped = kernel.step(b.config, input)
        equal(
          [stepped.outputs.some((output) => output.kind === 'defect'), kernel.read(stepped.config, 's')?.data['seen']],
          [true, 0],
          `${time}: what is under a symbol one level down is frozen, so a handler that writes to it fails`,
        )
      }
      const hidden = Object.defineProperty({}, 'x', { get: () => 1, enumerable: false })
      const refused = b.event('s', { type: 'GO', deep: { inner: hidden } } as unknown as AnyEvent)
      equal(
        refused.map((output) => output.kind),
        ['defect'],
        'and a getter that is not listed, one level down, is refused as no one value',
      )
    },
  },

  // holds: step.function
  {
    name: 'a step does not throw, whatever it is handed as an input, and says what it did not take',
    run: (kernel) => {
      const seen: unknown[] = []
      const state = define({
        initial: 'open',
        on: { SEE: (event) => void seen.push(event) },
        states: {
          open: {
            run: { work, done: (outcome) => void seen.push(outcome) },
            holds: { g: { acquire: work, release: work, failed: () => void seen.push('failed') } },
            on: { SHUT: () => ({ at: 'shut' }) },
          },
          shut: { on: { OPEN: () => ({ at: 'open' }) } },
        },
      })
      const b = bench(kernel)
      const started = b.start('s', state)
      class Made {
        at = 1
        kind = 'event'
        to = 's'
        event = { type: 'SEE' }
      }
      const inherited = Object.create({ at: 1, kind: 'event', to: 's', event: { type: 'SEE' } }) as Input
      const none: readonly unknown[] = [
        undefined,
        null,
        7,
        'stop',
        [],
        new Made(),
        inherited,
        { at: 1 },
        { at: 1, kind: 'nope' },
        { at: 1, kind: 'event' },
        { at: 1, kind: 'ask', to: 's', name: 'GET' },
        { at: 1, kind: 'progress', work: 1, updates: 'all' },
        { at: 1, kind: 'settled', work: '1', outcome: { ok: true, value: 1 } },
        { at: 1, kind: 'acquired' },
        { at: 1, kind: 'stop', ref: 7 },
      ]
      for (const input of none) {
        const stepped = kernel.step(b.config, input as Input)
        equal(
          [stepped.config === b.config, stepped.outputs.map((output) => output.kind)],
          [true, ['defect']],
          `${JSON.stringify(input) ?? String(input)} is no input: a defect, and the configuration it was given`,
        )
      }
      // Each kind, whole, and what it must say: without any one of them, or with it of the wrong sort, it is none
      const ended = { ok: true, value: 1 }
      const kinds: Readonly<Record<string, readonly [object, readonly string[]]>> = {
        start: [{ ref: 'new', state }, ['ref']],
        event: [{ to: 's', event: { type: 'SEE' } }, ['to', 'event']],
        ask: [{ to: 's', name: 'GET', from: 'me' }, ['to', 'name', 'from']],
        progress: [{ work: 1, updates: [] }, ['work', 'updates']],
        'asker-gone': [{ from: 'me' }, ['from']],
        landed: [{ work: 1 }, ['work']],
        settled: [{ work: 1, outcome: ended }, ['work']],
        expired: [{ timer: 1 }, ['timer']],
        acquired: [{ hold: 1, outcome: { ok: true } }, ['hold']],
        reported: [{ hold: 1, event: { type: 'SEE' } }, ['hold', 'event']],
        released: [{ hold: 1, outcome: { ok: true } }, ['hold']],
        drain: [{ owner: 'pack' }, ['owner']],
        view: [{ follow: 1, rows: [] }, ['follow']],
      }
      for (const [kind, [fields, must]] of Object.entries(kinds)) {
        for (const field of must) {
          for (const wrong of [undefined, null, {}, true]) {
            const input = { at: 1, kind, ...fields, [field]: wrong }
            if (wrong === undefined) delete (input as Record<string, unknown>)[field]
            const stepped = kernel.step(b.config, input as unknown as Input)
            equal(
              [stepped.config === b.config, stepped.outputs.map((output) => output.kind)],
              [true, ['defect']],
              `a ${kind} whose ${field} is ${JSON.stringify(wrong) ?? 'missing'} is no input`,
            )
          }
        }
      }
      const owned = kernel.step(b.config, { at: 1, kind: 'start', ref: 'new', state, owner: 7 } as unknown as Input)
      equal(
        owned.outputs.map((output) => output.kind),
        ['defect'],
        'nor is a start for an owner that is no name',
      )
      class Typed {
        type = 'SEE'
      }
      const events: readonly { type?: unknown }[] = [
        { type: undefined },
        { type: 5 },
        { type: null },
        Object.assign([], { type: 'SEE' }),
        new Typed(),
      ]
      for (const event of events) {
        const type = Array.isArray(event) ? 'on a list' : event instanceof Typed ? 'on what is no table' : event.type
        const stepped = kernel.step(b.config, { at: 1, kind: 'event', to: 's', event } as unknown as Input)
        equal(
          stepped.outputs.map((output) => output.kind),
          ['defect'],
          `nor is an event whose type is ${String(type)}`,
        )
      }
      const closed = new Proxy(
        {},
        {
          ownKeys: () => {
            throw new Error('closed')
          },
        },
      )
      const thrown = kernel.step(b.config, closed as Input)
      equal(
        [thrown.config === b.config, thrown.outputs.map((output) => output.kind)],
        [true, ['defect']],
        'nor does it throw for what throws when it is looked at',
      )
      equal(seen, [], 'and no handler is given any of it')

      let read = 0
      const whole = { at: 2, kind: 'event', to: 's', event: { type: 'SEE' } }
      const counted = new Proxy(whole, { get: (target, key) => (read++, Reflect.get(target, key)) })
      kernel.step(b.config, counted as Input)
      equal([seen.length, read], [1, 0], 'an input is read once, as the fields it has, and not asked for them again')

      const holder = define({
        initial: 'open',
        states: {
          open: { holds: { g: { acquire: work, release: work } }, on: { SHUT: () => ({ at: 'shut' }) } },
          shut: {},
        },
      })
      const unsaid: readonly unknown[] = [
        undefined,
        null,
        1,
        {},
        { ok: 'yes' },
        {
          get ok() {
            read++
            return true
          },
        },
      ]
      for (const [at, outcome] of unsaid.entries()) {
        const how = `in a way that does not say how, the ${at + 1}th of these,`
        const fresh = bench(kernel)
        const id = only(fresh.start('s', holder), 'acquire').hold
        const got = fresh.step({ kind: 'acquired', hold: id, outcome } as never)
        equal(
          [of(got, 'defect').length, of(fresh.event('s', 'SHUT'), 'release').length],
          [1, 1],
          `an acquire that ended ${how} is a defect and is taken to hold, so it is released`,
        )
        equal(
          of(fresh.step({ kind: 'released', hold: id, outcome } as never), 'defect').length,
          1,
          'and a release that ended so is a defect, and has ended',
        )
        ok(fresh.kernel.idle(fresh.config), 'with nothing owed')
      }
      equal(read, 0, 'and no getter is called to find out how anything ended')
      const run = only(started, 'launch').work
      const settled = b.step({ kind: 'settled', work: run, outcome: null } as never)
      equal(
        [of(settled, 'defect').length, (seen[1] as WorkOutcome).ok],
        [1, false],
        'work that ended with no outcome is a defect, and has failed',
      )
      const again = only(b.event('s', 'SHUT').concat(b.event('s', 'OPEN')), 'launch').work
      b.step({ kind: 'settled', work: again, outcome: { ok: false, failure: 'broke' } } as never)
      equal(
        (seen[2] as { failure: WorkFailure }).failure.kind,
        'failed',
        'and work that failed without saying how failed all the same',
      )
      class Late {
        kind = 'timeout'
        message = 'late'
      }
      for (const failure of [{ kind: 'timeout' }, { message: 'late' }, { kind: 5, message: 'late' }, new Late()]) {
        const next = only(b.event('s', 'SHUT').concat(b.event('s', 'OPEN')), 'launch').work
        const out = b.step({ kind: 'settled', work: next, outcome: { ok: false, failure } } as never)
        const got = (seen.at(-1) as { failure: WorkFailure }).failure
        equal(
          [of(out, 'defect').length, got.kind, typeof got.message],
          [1, 'failed', 'string'],
          `a failure that is ${JSON.stringify(failure)} does not say how, so a handler is given one that does`,
        )
      }
    },
  },

  // holds: step.input-frozen
  {
    name: 'a value with different descriptors on later handovers is inspected separately each time',
    run: (kernel) => {
      let read = 0
      /** A value whose key reads through a getter, and which says so only the second time it is asked. */
      const lying = (): object => {
        let asked = 0
        const target = Object.defineProperty({}, 'n', { get: () => ++read, enumerable: true, configurable: true })
        return new Proxy(target, {
          getOwnPropertyDescriptor: (inner, key) =>
            key === 'n' && asked++ === 0
              ? { value: 1, writable: true, enumerable: true, configurable: true }
              : Reflect.getOwnPropertyDescriptor(inner, key),
        })
      }
      const seen: unknown[] = []
      const state = define({ on: { SEE: (event) => void seen.push(event) } })
      const b = bench(kernel)
      b.start('s', state)
      const box = lying()
      const sent = b.event('s', { type: 'SEE', box } as AnyEvent)
      equal(
        [seen, of(sent, 'defect').length],
        [[{ type: 'SEE', box: { n: 1 } }], 0],
        'the field is data on the first handover',
      )
      const again = b.event('s', { type: 'SEE', box } as AnyEvent)
      equal(
        [seen.length, of(again, 'defect').length, logOf(again)],
        [1, 1, undefined],
        'the getter is refused on the next handover',
      )
      equal(define({ data: { box: lying() } }).data.box, { n: 1 }, 'a definition captures the first data descriptor')

      const ran: unknown[] = []
      const busy = define({
        run: { work, done: (outcome) => void ran.push(outcome.ok) },
        holds: { g: { acquire: work, release: work } },
      })
      const c = bench(kernel)
      const begun = c.start('t', busy)
      const hold = only(begun, 'acquire').hold
      c.step({ kind: 'acquired', hold, outcome: { ok: true } })
      const done = c.settle(only(begun, 'launch').work, { ok: true, value: { box: lying() } })
      equal([ran, of(done, 'defect').length], [[true], 0], 'work that ended with one succeeded with the captured value')
      c.stop('t')
      const failure = { kind: 'failed', message: 'no', error: { x: lying() } } as unknown as WorkFailure
      const released = c.step({ kind: 'released', hold, outcome: { ok: false, failure } })
      equal(
        [of(released, 'stopped').length, c.kernel.idle(c.config)],
        [1, true],
        'and a release that ended with one has ended, so the stop it held up is done',
      )
      equal(read, 0, 'and its getter is never called')
    },
  },

  // holds: handler.said-in-order
  {
    name: 'what a handler says is an event, and a handler that says what is none has failed',
    run: (kernel) => {
      let read = 0
      const typed = (): object => Object.defineProperty({}, 'type', { get: () => (read++, 'SEE'), enumerable: true })
      /** A value that says its type is text for as long as it can, and holds a number. */
      const lying = (): object =>
        new Proxy(
          { type: 5 },
          {
            getOwnPropertyDescriptor: (inner, key) => {
              const held = Reflect.getOwnPropertyDescriptor(inner, key)
              return key === 'type' && held?.configurable ? { ...held, value: 'SEE' } : held
            },
          },
        )
      /** Each made anew, since a value that was looked at once is no longer what it was. */
      /** An event is a plain object: a kernel reads nothing of an instance, its type included. */
      class Typed {
        readonly type = 'SEE'
      }
      const none = (): readonly unknown[] => [undefined, null, 5, 'SEE', {}, { type: 5 }, [], typed(), new Typed()]
      const seen: unknown[] = []
      let say: unknown
      let misuse: (scope: StepScope) => void = () => {}
      const state = define({
        data: { n: 0 },
        on: {
          SEE: (event) => void seen.push(event),
          RAISE: (_event, { raise }) => (raise(say as never), { data: { n: 1 } }),
          TELL: (_event, { tell }) => (tell('s', say as never), { data: { n: 1 } }),
          CAUGHT: (_event, scope) => {
            try {
              misuse(scope)
            } catch {
              // A handler that goes on after its scope refused it has failed all the same
            }
            return { data: { n: 1 } }
          },
          SEND: (_event, { tell }) => (tell({ peer: 'p' }, say as never), { data: { n: 1 } }),
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const type of ['RAISE', 'TELL', 'SEND']) {
        for (const [at, one] of none().entries()) {
          say = one
          const out = b.event('s', type)
          equal(
            [logOf(out)?.handled.map((handled) => handled.outcome), of(out, 'defect').length, of(out, 'trace')],
            [['threw'], 1, []],
            `${type} of what is no event, the ${at + 1}th of them, fails the handler: a defect, and no trace`,
          )
          equal([b.read('s')?.data, of(out, 'send')], [{ n: 0 }, []], 'so nothing it did is kept or sent')
        }
      }
      // Whom it tells is an address, a peer or a root, each text
      const nobody: readonly unknown[] = [
        undefined,
        null,
        5,
        {},
        [],
        { peer: 5 },
        { peer: undefined },
        { started: 's' },
        { root: 5 },
        { root: undefined },
        { peer: 5, root: 's' },
      ]
      for (const [at, to] of nobody.entries()) {
        misuse = ({ tell }) => tell(to as never, { type: 'SEE' })
        const out = b.event('s', 'CAUGHT')
        equal(
          [logOf(out)?.handled.map((handled) => handled.outcome), of(out, 'defect').length, of(out, 'send')],
          [['threw'], 1, []],
          `telling what is neither an address, a peer nor a root, the ${at + 1}th of them, fails the handler, and sends nothing`,
        )
        equal([b.read('s')?.data, seen], [{ n: 0 }, []], 'so nothing it did is kept, and no state is told')
      }
      const misuses: readonly (readonly [string, (scope: StepScope) => void])[] = [
        ['raises what is no event', ({ raise }) => raise({} as never)],
        ['tells a state what is no event', ({ tell }) => tell('s', {} as never)],
        ['tells a peer what is no event', ({ tell }) => tell({ peer: 'p' }, {} as never)],
        ['sets a timer nothing declares', ({ arm }) => arm('none')],
        ['takes back a timer nothing declares', ({ disarm }) => disarm('none')],
        ['reports what is no event', ({ report }) => report({} as never)],
        ['names a state nothing starts', ({ child }) => void child('none')],
        ['reloads a read nothing declares', ({ reload }) => reload('none')],
      ]
      for (const [what, does] of misuses) {
        misuse = does
        const out = b.event('s', 'CAUGHT')
        equal(
          [logOf(out)?.handled.map((handled) => handled.outcome), of(out, 'defect').length, b.read('s')?.data],
          [['threw'], 1, { n: 0 }],
          `a handler that ${what}, and catches what that threw, has failed all the same`,
        )
      }
      misuse = (scope) => {
        try {
          scope.raise({} as never)
        } catch {
          // The first thing refused is what the handler failed with
        }
        scope.arm('none')
      }
      ok(
        only(b.event('s', 'CAUGHT'), 'defect').message.includes('what it said was not taken'),
        'and the defect says the first thing its scope refused',
      )
      // A peer's name is read once, so one that reads as text and then as something else is the text it read as
      let named = 0
      const once = Object.defineProperty({}, 'peer', { get: () => (named++ === 0 ? 'p' : 5), enumerable: true })
      misuse = ({ tell }) => tell(once as never, { type: 'SEE' })
      equal(
        [only(b.event('s', 'CAUGHT'), 'send').peer, named, b.read('s')?.data],
        ['p', 1, { n: 1 }],
        'a peer’s name is read once, and the handler that told it goes on',
      )
      for (const event of [typed(), new Typed()]) {
        const out = kernel.step(b.config, { at: 1, kind: 'event', to: 's', event } as unknown as Input)
        equal(
          [out.config === b.config, out.outputs.map((output) => output.kind)],
          [true, ['defect']],
          'an input whose event says its type is text and holds none is a defect and nothing else',
        )
      }
      equal([seen, read], [[], 0], 'no handler is given any of them, and no getter is called')
      say = lying()
      equal(of(b.event('s', 'TELL'), 'defect'), [], 'tell captures the observed text')
      b.event('s', lying() as AnyEvent)
      equal(seen, [{ type: 'SEE' }, { type: 'SEE' }], 'both events use the first observed type')
    },
  },

  // holds: timer.belongs-to-its-state
  {
    name: 'a timer belongs to the state that declares it, whichever handler under that state set it',
    run: (kernel) => {
      const state = define({
        data: { rang: 0 },
        initial: 'p',
        states: {
          p: {
            arms: { t: { after: 10, expired: (scope) => ({ data: { rang: (scope.data['rang'] as number) + 1 } }) } },
            initial: 'a',
            states: {
              a: { on: { SET: (_event, { arm }) => arm('t'), NEXT: () => ({ at: 'p.b' }) } },
              b: { on: { OUT: () => ({ at: 'q' }) } },
            },
          },
          q: {},
        },
      })
      const b = bench(kernel)
      b.start('s', state)
      const timer = only(b.event('s', 'SET'), 'timer').timer
      equal(of(b.event('s', 'NEXT'), 'untimer'), [], 'leaving the state whose handler set it does not take it back')
      b.step({ kind: 'expired', timer })
      equal(b.read('s')?.data['rang'], 1, 'and its expiry is handled by the state that declares it')

      b.event('s', { type: 'OUT' })
      const again = bench(kernel)
      again.start('s', state)
      const set = only(again.event('s', 'SET'), 'timer').timer
      again.event('s', 'NEXT')
      equal(
        of(again.event('s', 'OUT'), 'untimer'),
        [{ kind: 'untimer', timer: set }],
        'leaving the state that declares it takes it back',
      )
    },
  },

  // holds: work.unhandled-failure-is-a-defect
  {
    name: 'past the limit on steps a failure nothing was declared to handle is still a defect, and runs nothing',
    run: (kernel) => {
      let ran = 0
      const bare = define({ run: { work }, holds: { g: { acquire: work, release: work } } })
      const b = bench(kernel, { limits: { steps: 1 } })
      const started = b.start('s', bare)
      const run = only(started, 'launch').work
      const hold = only(started, 'acquire').hold
      const settled = b.settle(run, failed)
      equal(
        [of(settled, 'defect').length, logOf(settled)],
        [1, undefined],
        'a run that fails with no done is a defect and no step',
      )
      const acquired = b.step({ kind: 'acquired', hold, outcome: failed })
      equal(
        [of(acquired, 'defect').length, logOf(acquired)],
        [1, undefined],
        'and so is an acquire that fails with no failed',
      )

      const handled = define({
        run: { work, done: () => void ran++ },
        holds: { g: { acquire: work, release: work, failed: () => void ran++ } },
      })
      const c = bench(kernel, { limits: { steps: 1 } })
      const begun = c.start('s', handled)
      equal(
        [
          c.settle(only(begun, 'launch').work, failed),
          c.step({ kind: 'acquired', hold: only(begun, 'acquire').hold, outcome: failed }),
          ran,
        ],
        [[], [], 0],
        'a failure something was declared to handle is none, though its handler does not run',
      )
    },
  },

  // holds: data.definition-checked
  {
    name: 'a definition that is not one is refused as it is started, whatever is wrong with it, and nothing throws',
    run: (kernel) => {
      const expired = (): void => {}
      const broken: readonly [string, unknown, unknown?][] = [
        ['a write that is nothing', { write: null }],
        ['a run that is nothing', { run: null }],
        ['a state that is nothing', { initial: 'a', states: { a: null } }],
        ['a state that is a number', { initial: 'a', states: { a: 5 } }],
        ['states that are nothing', { initial: 'a', states: null }],
        ['holds written as a list', { holds: [] }],
        ['a table of handlers that is nothing', { on: null }],
        ['data that is no table', { data: 5 }],
        ['an initial that is neither a name nor a function', { initial: 5, states: { a: {} } }],
        ['a timer armed for no time', { arms: { t: { expired, after: 'x' } } }],
        ['a timer armed for a negative time', { arms: { t: { expired, after: -1 } } }],
        ['a timer that does neither thing when armed', { arms: { t: { expired, whenArmed: 'twice' } } }],
        ['a timer that is nothing', { arms: { t: null } }],
        ['progress that is no function', { run: { work, progress: 5 } }],
        ['a hold that is nothing', { holds: { g: null } }],
        ['an answer that is nothing', { answers: { GET: null } }],
        ['what is given that is not fields', {}, 5],
        ['what is given that is a list', {}, []],
      ]
      for (const [what, def, gives] of broken) {
        const b = bench(kernel)
        const state = define(def as Def)
        const out =
          gives === undefined ? b.start('s', state) : b.step({ kind: 'start', ref: 's', state, given: gives as never })
        equal(
          [b.read('s'), of(out, 'defect').length, logOf(out)?.handled],
          [undefined, 1, [{ ref: 's', kind: 'start', name: 'start', outcome: 'refused' }]],
          `${what}: refused, as one defect, in a step that says so`,
        )
      }
      const fine = define({ arms: { t: { expired, after: 0, whenArmed: 'ignore' } } })
      const b = bench(kernel)
      b.start('s', fine)
      equal(b.read('s')?.at, '', 'and one with nothing wrong is started')
    },
  },

  // holds: data.definition-frozen
  {
    name: 'a table that could change after it was defined is not defined, and only what define built is started',
    run: (kernel) => {
      class Table {
        X = (): void => {}
      }
      let calls = 0
      const getter = Object.defineProperty({}, 'on', { get: () => (calls++, {}), enumerable: true })
      ok(
        throws(() => define({ on: new Table() as never })),
        'a table that is an instance of a class is not defined',
      )
      ok(
        throws(() => define({ initial: 'a', states: { a: { answers: new Table() as never } } })),
        'wherever it is',
      )
      ok(
        throws(() => define(getter as Def)),
        'nor is a definition that reads a table through a getter',
      )
      ok(
        throws(() => define({ holds: { g: Object.defineProperty({}, 'acquire', { get: () => work }) as never } })),
        'nor an entry that reads a function through one',
      )
      equal(calls, 0, 'and no getter is called to find out')

      const byHand = Object.freeze({ on: Object.freeze({ X: () => {} }) })
      const b = bench(kernel)
      const out = b.start('s', byHand)
      equal([b.read('s'), of(out, 'defect').length], [undefined, 1], 'a definition frozen by hand is not started')
      ok(
        throws(() => define({ data: { when: new Date(0) }, on: { X: () => {} } })),
        'a value in data that is not plain is not defined',
      )
    },
  },

  // holds: handler.returns-a-change
  {
    name: 'the data of a change is a table of fields, and its fields are the ones it lists',
    run: (kernel) => {
      const unlisted = (fields: Record<string, unknown>): object => {
        const data = {}
        for (const [field, value] of Object.entries(fields)) Object.defineProperty(data, field, { value })
        return data
      }
      const state = define({
        data: { n: 0 },
        initial: 'a',
        on: {
          NOTHING: () => ({ data: null }) as unknown as Next,
          MAP: () => ({ data: new Map([['n', 1]]) }) as unknown as Next,
          LATER: () => ({ data: Promise.resolve({ n: 1 }) }) as unknown as Next,
          QUIET: () => ({ data: unlisted({ n: 7 }) }) as Next,
          INTO: () => ({ at: 'b', data: unlisted({ id: 'x' }) }) as Next,
          MOVED: () => ({ at: 'a', data: unlisted({ n: 7 }) }) as Next,
        },
        states: { a: {}, b: { data: { id: given } } },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const type of ['NOTHING', 'MAP', 'LATER']) {
        const out = b.event('s', type)
        equal(
          [logOf(out)?.handled[0]?.outcome, of(out, 'defect').length, b.read('s')?.data],
          ['refused', 1, { n: 0 }],
          `${type}: data that is not a table of fields is refused`,
        )
      }
      equal(
        [logOf(b.event('s', 'QUIET'))?.changed, b.read('s')?.data],
        [{}, { n: 0 }],
        'a field a change does not list is not set',
      )
      equal(logOf(b.event('s', 'INTO'))?.handled[0]?.outcome, 'refused', 'nor given to a state a move enters')
      const moved = logOf(b.event('s', 'MOVED'))
      equal(
        [moved?.changed['s']?.fields, b.read('s')?.data],
        [[], { n: 0 }],
        'and a move sets and logs the same fields: the ones listed',
      )
    },
  },

  // holds: handler.returns-a-change
  {
    name: 'a function that could be awaited is refused wherever a promise is',
    run: (kernel) => {
      const state = define({
        initial: 'a',
        answers: {
          PLAIN: () => callable(),
          BESIDE: () => answered(callable(), { at: 'b' }),
          MADE: { prepare: () => callable(), work, done: () => 1 },
          GIVEN: { prepare: () => prepared(callable(), { at: 'b' }), work, done: () => 1 },
        },
        on: { CHANGE: () => callable() as Next },
        states: { a: {}, b: {} },
      })
      const b = bench(kernel)
      b.start('s', state)
      for (const name of ['PLAIN', 'BESIDE', 'MADE', 'GIVEN']) {
        const out = b.ask('s', name, name)
        const [outcome] = answersTo(out, name)
        equal(
          [outcome?.ok === false && outcome.failure.kind, of(out, 'launch'), b.read('s')?.at],
          ['failed', [], 'a'],
          `${name}: the ask fails, nothing is launched and no change is made`,
        )
      }
      equal(logOf(b.event('s', 'CHANGE'))?.handled[0]?.outcome, 'refused', 'and it is no change either')
    },
  },

  // holds: host.limits-are-counts
  {
    name: 'a limit is a count, and a configuration is not made with one that is not',
    run: (kernel) => {
      const bad: readonly Record<string, unknown>[] = [
        { budget: 0 },
        { budget: -1 },
        { budget: 1.5 },
        { budget: Number.NaN },
        { budget: '5' },
        { asks: 0 },
        { keep: -1 },
        { steps: -1 },
        { steps: Number.NEGATIVE_INFINITY },
      ]
      for (const limits of bad) {
        ok(
          throws(() => kernel.create({ limits: limits as never })),
          `${JSON.stringify(limits)} makes no configuration`,
        )
      }
      const least = bench(kernel, { limits: { budget: 1, asks: 1, keep: 0, steps: 0 } })
      equal(of(least.start('s', define({})), 'defect').length, 1, 'the least of each does, and holds: no step is taken')
      const most = bench(kernel, {
        limits: { budget: Number.POSITIVE_INFINITY, asks: Number.POSITIVE_INFINITY, keep: Number.POSITIVE_INFINITY },
      })
      most.start('s', define({}))
      equal(most.read('s')?.at, '', 'and no limit at all is one')

      const one = bench(kernel, { limits: { budget: 1 } })
      one.start('s', define({ on: { A: (_event, { raise }) => raise({ type: 'B' }), B: () => {} } }))
      const out = one.event('s', 'A')
      equal(
        [logOf(out)?.status, logOf(out)?.handled.length, of(out, 'defect')[0]?.step],
        ['halted', 1, logOf(out)?.number],
        'so a halted step ran a handler, and its defect names a step that is logged',
      )
    },
  },

  // holds: host.time-never-goes-back
  {
    name: 'an input whose time is no finite number is given the time of the step before it, and later steps go on',
    run: (kernel) => {
      const seen: number[] = []
      const state = define({ on: { NOW: (_event, { now }) => void seen.push(now) } })
      const history = new History(kernel)
      let config = kernel.create()
      const at = (time: unknown): number | undefined => {
        const input = { at: time, kind: 'event', to: 's', event: { type: 'NOW' } } as Input
        const stepped = execute(history, kernel, config, input)
        config = stepped.config
        return logOf(stepped.outputs)?.now
      }
      config = execute(history, kernel, config, { at: 10, kind: 'start', ref: 's', state }).config
      const never = Number.POSITIVE_INFINITY
      const logged = [Number.NaN, 100, undefined, '300', never, -never, 200].map(at)
      equal(seen, [10, 100, 100, 100, 100, 100, 200], 'a time that is no finite number moves nothing')
      equal(logged, [10, 100, 100, 100, 100, 100, 200], 'and is logged as the time the step had')
    },
  },

  // holds: step.whole-or-none
  {
    name: 'a handler that throws leaves nothing whether or not the store’s unit throws on',
    run: (kernel) => {
      const store = rows()
      const state = define({
        data: { n: 0 },
        arms: { t: { after: 5, expired: () => {} } },
        on: {
          BAD: (_event, { arm, raise }) => {
            arm('t')
            raise({ type: 'MORE' })
            store.put('k', 1)
            throw new Error('boom')
          },
          MORE: () => ({ data: { n: 1 } }),
        },
      })
      // A unit that takes back its rows and keeps the throw to itself
      const quiet = bench(kernel, {
        unit: <T>(run: () => T): T => {
          try {
            return store.unit(run)
          } catch {
            return undefined as T
          }
        },
      })
      quiet.start('s', state)
      const out = quiet.event('s', 'BAD')
      equal(logOf(out)?.handled, [{ ref: 's', kind: 'event', name: 'BAD', outcome: 'threw' }], 'it is logged as thrown')
      equal(
        [of(out, 'timer'), quiet.read('s')?.data, store.all(), of(out, 'defect').length],
        [[], { n: 0 }, {}, 1],
        'and the timer it set, the event it raised and its row are gone, as a defect',
      )

      // A unit that fails by itself fails the handler
      const failing = bench(kernel, {
        unit: <T>(run: () => T): T => {
          run()
          throw new Error('the store could not commit')
        },
      })
      const started = failing.start('s', state)
      equal(
        [logOf(started)?.handled[0]?.outcome, failing.read('s')],
        ['threw', undefined],
        'and a unit that throws by itself leaves nothing of the handler it ran',
      )

      // A unit that returns without running the handler fails it, as one that threw
      let skip = false
      const skipping = bench(kernel, { unit: <T>(run: () => T): T => (skip ? (undefined as T) : store.unit(run)) })
      skipping.start(
        's',
        define({
          data: { n: 0 },
          on: { MORE: () => ({ data: { n: 1 } }) },
          answers: {
            Q: {
              work: () => 0,
              done: () => 'then',
            },
          },
        }),
      )
      skip = true
      const skipped = skipping.event('s', 'MORE')
      equal(
        [logOf(skipped)?.handled, skipping.read('s')?.data, of(skipped, 'defect').length],
        [[{ ref: 's', kind: 'event', name: 'MORE', outcome: 'threw' }], { n: 0 }, 1],
        'and a unit that never runs the handler fails it, as a defect, with nothing of it kept',
      )
      ok(
        of(skipped, 'defect')[0]?.message.includes('returned without running the handler'),
        'and the defect says the unit did not run it',
      )
      skip = false
      const launched = only(skipping.ask('s', 'Q', 'asker', undefined), 'launch').work
      skip = true
      equal(
        answersTo(skipping.settle(launched, { ok: true, value: 0 }), 'asker').map((outcome) => outcome.ok),
        [false],
        'and an ask whose answer it never ran is answered all the same, as failed',
      )

      // A store that retries inside its transaction runs the handler once, and the second run fails it
      const counting = define({
        data: { n: 0 },
        on: {
          GO: (_event, { data, tell }) => {
            tell({ peer: 'p' }, { type: 'PING' })
            store.put('ran', ((store.get('ran') as number | undefined) ?? 0) + 1)
            return { data: { n: (data['n'] as number) + 1 } }
          },
        },
      })
      let retry = false
      const retrying = bench(kernel, {
        unit: <T>(run: () => T): T =>
          retry
            ? store.unit(() => {
                run()
                return run()
              })
            : store.unit(run),
      })
      retrying.start('s', counting)
      retry = true
      const twice = retrying.event('s', 'GO')
      equal(
        [logOf(twice)?.handled[0]?.outcome, retrying.read('s')?.data, of(twice, 'send'), store.get('ran')],
        ['threw', { n: 0 }, [], undefined],
        'a unit that runs the handler twice fails it, and nothing of either run is kept',
      )
      ok(
        of(twice, 'defect')[0]?.message.includes('ran the handler twice'),
        'and the defect says the store ran it twice',
      )
      // One that keeps the second run's refusal to itself is not believed either
      let hush = false
      const hushing = bench(kernel, {
        unit: <T>(run: () => T): T => {
          if (!hush) return run()
          const value = run()
          try {
            run()
          } catch {}
          return value
        },
      })
      hushing.start('s', counting)
      hush = true
      const hushed = hushing.event('s', 'GO')
      equal(
        [logOf(hushed)?.handled[0]?.outcome, hushing.read('s')?.data, of(hushed, 'send')],
        ['threw', { n: 0 }, []],
        'a unit that runs the handler twice and keeps the refusal to itself fails it all the same',
      )
      ok(
        of(hushed, 'defect')[0]?.message.includes('ran the handler twice'),
        'and the defect says the store ran it twice',
      )

      // A call after the unit has returned runs nothing, whether or not the unit ran the handler before it returned
      for (const before of [true, false]) {
        let later: (() => unknown) | undefined
        let keep = false
        const keeping = bench(kernel, {
          unit: <T>(run: () => T): T => {
            if (!keep) return run()
            later = run
            return before ? run() : (undefined as T)
          },
        })
        keeping.start(
          's',
          define({ data: { n: 0 }, on: { GO: (_event, { data }) => ({ data: { n: (data['n'] as number) + 1 } }) } }),
        )
        keep = true
        keeping.event('s', 'GO')
        const after = keeping.read('s')?.data
        const late = (() => {
          try {
            later?.()
            return 'ran'
          } catch (error) {
            return error instanceof Error && error.constructor === Error ? error.message : String(error)
          }
        })()
        equal(
          [late, keeping.read('s')?.data, after],
          ['the store’s unit ran the handler after it had returned', after, before ? { n: 1 } : { n: 0 }],
          `a call after the unit returned is refused and changes nothing, ${before ? 'after one run' : 'with none'}`,
        )
      }
    },
  },
]
