// What work may borrow: which holds it can see, and which selection of each its input was chosen with. A kernel
// grants nothing. It says what a launch is bound to and what each published step makes of every slot, and a host
// grants from those two alone.
import {
  define,
  type AnyEvent,
  type Call,
  type Def,
  type Hold,
  type HoldBinding,
  type Kernel,
  type Loads,
  type Output,
  prepared,
} from '../contract/index.ts'
import { bench, of, only, type Bench, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

type Launch = Extract<Output, { kind: 'launch' }>
type Availability = Extract<Output, { kind: 'availability' }>

const OK = { ok: true } as const
const no = (message: string) => ({ ok: false, failure: { kind: 'failed', message } }) as const
const nothing = (): void => {}
const thing: Hold = { acquire: nothing, release: nothing }
/** A hold that follows the field `key`. */
const follows: Hold = { ...thing, from: ['key'], args: (data) => data['key'] }

const bound = (kernel: Kernel, launch: Launch, name: string): HoldBinding | undefined =>
  launch.borrows && kernel.binding(launch.borrows, name)

type Said = Pick<Availability, 'revision' | 'status' | 'failure'>
/** What a host has of a slot, of everything the bench has seen: an acquire is of the first selection of its slot. */
const last = (b: Bench, slot: number): Said | undefined => {
  let now: Said | undefined
  for (const out of b.all) {
    if (out.kind === 'availability' && out.slot === slot) now = out
    else if (out.kind === 'acquire' && out.hold === slot) now = { revision: 1, status: 'pending' }
    else if ((out.kind === 'abort' && out.id === slot) || (out.kind === 'release' && out.hold === slot))
      now = { revision: now?.revision ?? 1, status: 'left' }
  }
  return now
}

/** What a host would do with a borrow of `name` by `launch` now. */
const standing = (b: Bench, launch: Launch, name: string): string => {
  const binding = bound(b.kernel, launch, name)
  if (!binding) return 'unknown'
  const now = last(b, binding.slot)
  if (!now || now.status === 'left') return 'left'
  if (now.revision !== binding.revision) return 'superseded'
  return now.status
}

const set = (key: unknown): AnyEvent => ({ type: 'SET', key }) as AnyEvent
const keyOf = (event: AnyEvent): unknown => (event as AnyEvent & { key: unknown }).key
const moves = { SET: (event: AnyEvent) => ({ data: { key: keyOf(event) } }) }

export const borrow: readonly Case[] = [
  // holds: held.borrow-scope
  {
    name: 'work sees what the state that declared it holds and those above, whatever is active below, by any position',
    run: (kernel) => {
      const work = nothing
      const own = (extra: Partial<Def> = {}): Def => ({
        holds: { own: thing, secret: { ...thing, private: true } },
        run: { work },
        write: { work, done: nothing },
        loads: { read: { work, done: nothing } },
        ...extra,
      })
      const calls: Record<string, Call> = { top: { kind: 'many', work } }
      const b = bench(kernel)
      const child = define({ run: { work } })
      const first = b.start(
        's',
        define({
          holds: { outer: thing },
          calls,
          run: { work },
          answers: { ASK: { work }, PREPARED: { prepare: () => 1, work } },
          on: { CALL: (_, { call }) => call('top') },
          initial: 'left',
          states: {
            left: own({
              calls: { deep: { kind: 'single', work } },
              starts: { child: { state: child } },
              on: {
                GO: () => ({ at: 'right' }),
                DEEP: (_, { call }) => call('deep'),
              },
            }),
            right: own(),
          },
        }),
      )
      const slots = of(first, 'acquire').map(({ hold }) => hold)
      const [outer, own1] = slots
      const seen = (launch: Launch) =>
        ['outer', 'own', 'secret', 'other', 'toString', '__proto__'].map((name) => bound(kernel, launch, name)?.slot)
      const parent = [outer, undefined, undefined, undefined, undefined, undefined]
      const inner = [outer, own1, undefined, undefined, undefined, undefined]
      const launches = of(first, 'launch')
      equal(
        launches.filter(({ ref }) => ref === 's').map(seen),
        [parent, inner, inner, inner],
        'a run of the parent sees none of what its child holds, and a run, a write and a read of the child see both',
      )
      const started = launches.filter(({ ref }) => ref === 's/child')
      equal(
        started.map(({ borrows }) => borrows),
        [undefined],
        'a state it starts holds nothing and sees nothing of its starter',
      )
      ok(Object.isFrozen(bound(kernel, launches[0]!, 'outer')), 'what a launch is bound to is the kernel’s own')
      const secretive = bench(kernel).start('s', define({ holds: { own: { ...thing, private: true } }, run: { work } }))
      ok(!('borrows' in only(secretive, 'launch')), 'work that sees only what is private has nothing to borrow')
      equal(seen(only(b.event('s', 'CALL'), 'launch')), parent, 'a parent’s call, with the child active')
      equal(seen(only(b.event('s', 'DEEP'), 'launch')), inner, 'the child’s own call')
      equal(seen(only(b.ask('s', 'ASK', 'q'), 'launch')), parent, 'an answer without prepare')
      equal(seen(only(b.ask('s', 'PREPARED', 'p'), 'launch')), parent, 'and one with')
      // The write has to end before its state can be left
      for (const { work: id } of launches) b.settle(id)
      const moved = b.event('s', 'GO')
      const own2 = of(moved, 'acquire')[0]?.hold
      ok(own2 !== undefined && own2 !== own1, 'the state beside it holds one of its own under the same name')
      equal(
        of(moved, 'launch').map((launch) => seen(launch)[1]),
        [own2, own2, own2],
        'which its work sees, and not the one its sibling held',
      )
    },
  },
  // holds: held.borrow-scope
  {
    name: 'one path declares a hold name once, private or not, and states beside each other may share one',
    run: (kernel) => {
      const inside = (outer: Hold, inner: Hold): Def => ({
        holds: { conn: outer },
        initial: 'a',
        states: { a: { initial: 'b', states: { b: { holds: { conn: inner } } } } },
      })
      const secret: Hold = { ...thing, private: true }
      for (const [outer, inner] of [
        [thing, thing],
        [thing, secret],
        [secret, thing],
        [secret, secret],
      ] as const) {
        const b = bench(kernel)
        const refused = b.start('s', define(inside(outer, inner)))
        const line = only(refused, 'defect').message
        ok(line.includes('conn') && line.includes('a.b'), `the refusal names the hold and the state: ${line}`)
        equal([b.read('s'), of(refused, 'acquire')], [undefined, []], 'and nothing is started')
      }
      const b = bench(kernel)
      const beside = { holds: { conn: thing } }
      equal(
        of(b.start('s', define({ initial: 'a', states: { a: beside, b: beside } })), 'defect'),
        [],
        'states beside each other each hold their own',
      )
      const wrong = define({ holds: { conn: { ...thing, private: false } as unknown as Hold } })
      ok(only(b.start('t', wrong), 'defect').message.includes('private'), 'private is true or left out')
      const bare = define({ calls: { c: { kind: 'single', work: nothing, bare: 1 } as unknown as Call } })
      ok(only(b.start('u', bare), 'defect').message.includes('bare'), 'and so is bare')
    },
  },

  // holds: held.borrow-target
  {
    name: 'a slot is pending, ready, failed with its phase and cause, or left, for a hold that never changes too',
    run: (kernel) => {
      const said = ({ slot, hold, revision, status, failure }: Availability) => [slot, hold, revision, status, failure]
      const broken = new Error('no key')
      for (const changing of [false, true]) {
        const args: Hold['args'] = (data) => {
          if (data['key'] === '!') throw broken
          return data['key']
        }
        const hold: Hold = { ...thing, args, failed: nothing, ...(changing ? { from: ['key'] } : {}) }
        const begin = (key: string) => {
          const b = bench(kernel)
          const first = b.start('s', define({ data: { key }, holds: { hold }, run: { work: nothing } }))
          return { b, first, launch: only(first, 'launch') }
        }
        const { b, first, launch } = begin('A')
        const { hold: slot } = only(first, 'acquire')
        equal(bound(kernel, launch, 'hold'), { slot, revision: 1 }, 'work is bound to the slot and its revision')
        equal(
          of(first, 'availability').map(said),
          changing ? [[slot, slot, 1, 'pending', undefined]] : [],
          'one that changes is said to be pending, and one that does not is so from its acquire',
        )
        equal(standing(b, launch, 'hold'), 'pending', 'either way')
        const got = b.step({ kind: 'acquired', hold: slot, outcome: OK })
        equal(said(only(got, 'availability')), [slot, slot, 1, 'ready', undefined], 'ready once a step says so')
        equal(of(b.stop('s'), 'availability').length, changing ? 1 : 0, 'a release says that the other is left')
        equal(standing(b, launch, 'hold'), 'left', 'and both are')

        const failing = begin('A')
        const other = only(failing.first, 'acquire').hold
        const failed = failing.b.step({ kind: 'acquired', hold: other, outcome: no('refused') })
        const refused = { phase: 'acquire', cause: { kind: 'failed', message: 'refused' } }
        equal(said(only(failed, 'availability')), [other, other, 1, 'failed', refused], 'a failed acquire says so')
        equal(standing(failing.b, failing.launch, 'hold'), 'failed', 'to work bound to it')
        failing.b.settle(failing.launch.work)
        ok(kernel.idle(failing.b.config), 'nothing is owed for it')
        equal(only(failing.b.stop('s'), 'availability').status, 'left', 'and it is there until its state is left')

        const invalid = begin('!')
        equal(of(invalid.first, 'acquire'), [], 'what its args cannot select is not acquired')
        const why = only(invalid.first, 'availability')
        equal([why.status, why.failure?.phase], ['failed', 'select'], 'and has failed to be selected')
        ok(why.failure?.cause.error === broken, 'with what was thrown')
        equal(standing(invalid.b, invalid.launch, 'hold'), 'failed', 'so work never waits for it')
        invalid.b.settle(invalid.launch.work)
        ok(kernel.idle(invalid.b.config), 'nor does anything else')
        equal(only(invalid.b.stop('s'), 'availability').status, 'left', 'and it too is left with its state')
      }

      // Nothing is owed for what was never acquired, though its state was entered and left within the step
      const brief = bench(kernel)
      const args = () => {
        throw broken
      }
      const passing = define({
        initial: 'out',
        on: { PASS: (_event, { raise }) => (raise({ type: 'SHUT' }), { at: 'in' }) },
        states: { out: {}, in: { holds: { hold: { ...thing, args } }, internal: { SHUT: () => ({ at: 'out' }) } } },
      })
      brief.start('s', passing)
      const passed = brief.event('s', 'PASS')
      equal([brief.read('s')?.at, of(passed, 'availability')], ['out', []], 'one passed through is not spoken of')
      ok(kernel.idle(brief.config), 'and nothing is owed for it')

      const quiet = bench(kernel)
      const secret = quiet.start('s', define({ holds: { hold: { ...thing, private: true } } }))
      const { hold: kept } = only(secret, 'acquire')
      const told = (hold: Hold) =>
        only(bench(kernel).start('s', define({ data: { key: 1 }, holds: { hold } })), 'acquire').fixed
      equal(told(thing), true, 'whoever acquires one that never changes has to say that it failed, past the limit')
      const others: Hold[] = [{ ...thing, private: true }, follows]
      equal(others.map(told), [undefined, undefined], 'and of no other')
      quiet.step({ kind: 'acquired', hold: kept, outcome: OK })
      quiet.stop('s')
      equal(of(quiet.all, 'availability'), [], 'nothing is said of what no work can borrow')
    },
  },
  // holds: held.borrow-target
  {
    name: 'an acquired handler that leaves is never shown as ready, and a quarantined acquire is failed until it is left',
    run: (kernel) => {
      const state = define({
        initial: 'on',
        states: {
          on: { holds: { hold: { ...thing, acquired: () => ({ at: 'off' }) } }, run: { work: nothing } },
          off: {},
        },
      })
      const b = bench(kernel)
      const hold = only(b.start('s', state), 'acquire').hold
      const left = b.step({ kind: 'acquired', hold, outcome: OK })
      equal([of(left, 'availability'), only(left, 'release').hold], [[], hold], 'only given back')

      const f = bench(kernel)
      const gone = define({
        initial: 'on',
        states: { on: { holds: { hold: { ...thing, failed: () => ({ at: 'off' }) } } }, off: {} },
      })
      const lost = only(f.start('s', gone), 'acquire').hold
      const none = f.step({ kind: 'acquired', hold: lost, outcome: no('refused') })
      equal(only(none, 'availability').status, 'left', 'one that failed has nothing to give back, so it is said')

      const s = bench(kernel)
      const never = only(s.start('s', define({ holds: { hold: thing }, run: { work: nothing } })), 'acquire').hold
      const skipped = s.step({ kind: 'acquired', hold: never, outcome: no('never called'), skipped: true })
      const { status, failure } = only(skipped, 'availability')
      equal([status, failure?.phase], ['failed', 'acquire'], 'one never called is failed, since nothing calls it again')
      equal(standing(s, only(s.all, 'launch'), 'hold'), 'failed', 'and nothing waits for it')

      const q = bench(kernel)
      const held = only(q.start('s', define({ holds: { hold: thing }, run: { work: nothing } })), 'acquire').hold
      const launch = only(q.all, 'launch')
      only(q.step({ kind: 'acquired', hold: held, outcome: OK, retire: true }), 'release')
      equal(standing(q, launch, 'hold'), 'failed', 'what is given back at once was never ready')
      equal(of(q.all, 'availability').at(-1)?.failure?.phase, 'acquire', 'and it was its acquire that failed')
      q.step({ kind: 'released', hold: held, outcome: OK })
      q.settle(launch.work)
      equal([standing(q, launch, 'hold'), kernel.idle(q.config)], ['failed', true], 'nor once it is gone')
      only(q.stop('s'), 'stopped')
      equal(standing(q, launch, 'hold'), 'left', 'and then it is left')
    },
  },
  // holds: held.borrow-target
  {
    name: 'prepare binds before its change, a bare call as it is issued, and a call with args at dispatch',
    run: (kernel) => {
      let selected = 0
      const work = nothing
      const calls: Record<string, Call> = {
        issued: { kind: 'single', work },
        unpacked: { kind: 'single', work, bare: true, args: (input) => input },
        given: { kind: 'single', work, args: (_input, data) => data['key'] },
      }
      const launchAll = (b: Bench, type: string) => of(b.event('s', type), 'launch')
      const start = () => {
        const b = bench(kernel)
        b.start(
          's',
          define({
            data: { key: 'A' },
            holds: { hold: { ...follows, args: (data) => (selected++, data['key']) } },
            calls,
            on: {
              ...moves,
              MOVE: (_, { call }) => {
                for (const name of Object.keys(calls)) call(name)
                return { data: { key: 'B' } }
              },
              AWAY: (_, { call, raise }) => {
                for (const name of Object.keys(calls)) call(name)
                raise({ type: 'BACK' })
                return { data: { key: 'B' } }
              },
            },
            internal: { BACK: () => ({ data: { key: 'A' } }) },
            answers: {
              PLAIN: { work },
              PREPARED: { prepare: () => prepared(1, { data: { key: 'C' } }), work },
            },
          }),
        )
        return b
      }
      const revisions = (launches: readonly Launch[]) =>
        launches.map((launch) => bound(kernel, launch, 'hold')?.revision)

      const moved = start()
      equal(revisions(launchAll(moved, 'MOVE')), [1, 1, 2], 'the two bare calls have A and the other B')
      equal(selected, 2, 'and the selector ran once for each')
      const prepares = moved.ask('s', 'PREPARED', 'p')
      equal(revisions(of(prepares, 'launch')), [2], 'an answer has what its prepare saw')
      equal(last(moved, only(prepares, 'availability').slot)?.revision, 3, 'though its change selected another')
      equal(revisions(of(moved.ask('s', 'PLAIN', 'a'), 'launch')), [3], 'and one without prepare what is there')
      equal(selected, 3, 'none of which selected anything')

      selected = 0
      const away = start()
      const launches = launchAll(away, 'AWAY')
      equal(selected, 1, 'what a step puts back is not selected again')
      equal(
        launches.map((launch) => standing(away, launch, 'hold')),
        ['pending', 'pending', 'superseded'],
        'the bare calls may borrow A, and the call that took B may not, in the step that put A back or later',
      )
    },
  },
  // holds: held.borrow-target
  {
    name: 'a call that waits for a slot keeps its binding, and arguments that recur after another selection are not it',
    run: (kernel) => {
      const work = nothing
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: { key: 'A' },
          holds: { hold: follows },
          calls: {
            issued: { kind: 'many', concurrency: 1, work },
            given: { kind: 'many', concurrency: 1, work, args: (_input, data) => data['key'] },
          },
          on: { ...moves, CALL: (_, { call }) => (call('issued'), call('given'), undefined) },
        }),
      )
      const flying = of(b.event('s', 'CALL'), 'launch')
      equal(of(b.event('s', 'CALL'), 'launch'), [], 'the second of each waits')
      b.event('s', set('B'))
      equal(of(b.event('s', 'CALL'), 'launch'), [], 'and so does a third')
      b.event('s', set('A'))
      const next = flying.flatMap(({ work: id }) => of(b.settle(id), 'launch'))
      const later = next.flatMap(({ work: id }) => of(b.settle(id), 'launch'))
      const revision = (launch: Launch) => bound(kernel, launch, 'hold')?.revision
      equal(
        [next.map(revision), later.map(revision)],
        [
          [1, 1],
          [2, 2],
        ],
        'each has what was selected as it was called',
      )
      const slot = bound(kernel, next[0] as Launch, 'hold')?.slot as number
      equal(last(b, slot)?.revision, 3, 'and A is another selection now')
      equal(
        next.map((launch) => standing(b, launch, 'hold')),
        ['superseded', 'superseded'],
        'than the A they had',
      )
    },
  },
  // holds: held.borrow-target
  {
    name: 'an intermediate selection is superseded, a halted step’s last one is kept, and equal arguments keep theirs',
    run: (kernel) => {
      const work = nothing
      const calls: Record<string, Call> = { c: { kind: 'many', work, args: (_input, data) => data['key'] } }
      const b = bench(kernel, { limits: { budget: 3 } })
      b.start(
        's',
        define({
          data: { key: 'A' },
          holds: { hold: { ...follows, args: (data) => String(data['key']).toUpperCase() } },
          calls,
          on: {
            ...moves,
            THROUGH: (_, { raise }) => (raise({ type: 'LAST' }), { data: { key: 'C' } }),
            SAME: (_, { call }) => (call('c'), { data: { key: 'a' } }),
          },
          internal: {
            LAST: (_, { call, raise }) => (call('c'), raise({ type: 'ON' }), { data: { key: 'B' } }),
            ON: (_, { call, raise }) => (call('c'), raise({ type: 'ON' }), { data: { key: 'D' } }),
          },
        }),
      )
      const through = b.event('s', 'THROUGH')
      equal(only(through, 'log').step.status, 'halted', 'the step ran out')
      const [first, second] = of(through, 'launch')
      ok(first && second, 'after making both calls')
      equal(
        [bound(kernel, first, 'hold')?.revision, bound(kernel, second, 'hold')?.revision],
        [0, 2],
        'the call for B has no selection, and the call for D the one that was published',
      )
      equal(standing(b, first, 'hold'), 'superseded', 'so the first never waits')

      b.event('s', set('A'))
      const same = only(b.event('s', 'SAME'), 'launch')
      equal(bound(kernel, same, 'hold')?.revision, 3, 'a field that selects equal arguments is the same selection')
      equal(standing(b, same, 'hold'), 'pending', 'which it may borrow')
    },
  },
  // holds: held.borrow-target
  {
    name: 'a selection that failed fails what is bound to it alone, whether or not it was made in the same step',
    run: (kernel) => {
      const b = bench(kernel)
      const work = nothing
      b.start(
        's',
        define({
          data: { key: 'A' },
          holds: {
            hold: {
              ...follows,
              args: (data) => {
                if (data['key'] === '!') throw new Error('no such key')
                return data['key']
              },
            },
          },
          calls: {
            given: { kind: 'many', work, args: (_input, data) => data['key'] },
            issued: { kind: 'many', work },
          },
          on: { SET: (event, { call }) => (call('given'), call('issued'), { data: { key: keyOf(event) } }) },
        }),
      )
      const [given, issued] = of(b.event('s', set('!')), 'launch')
      ok(given && issued, 'both were called')
      equal(
        [standing(b, given, 'hold'), standing(b, issued, 'hold')],
        ['failed', 'superseded'],
        'the call for what cannot be selected failed, and the call for A was overtaken',
      )
      const [next, before] = of(b.event('s', set('B')), 'launch')
      ok(next && before, 'both were called again')
      equal(
        [given, before, next].map((launch) => standing(b, launch, 'hold')),
        ['superseded', 'superseded', 'pending'],
        'and a selection that can be served is another',
      )

      // An update that failed is tried again, and a release that failed is in the way of whatever is selected next
      const phases = (hold: Hold, ends: (b: Bench, slot: number) => void) => {
        const b = bench(kernel)
        const args: Hold['args'] = (data) => {
          if (data['key'] === '!') throw new Error('no such key')
          return data['key']
        }
        const on = { SET: (event: AnyEvent) => ({ data: { key: keyOf(event) } }) }
        const { hold: slot } = only(
          b.start('s', define({ data: { key: 'A' }, holds: { hold: { ...hold, args } }, on })),
          'acquire',
        )
        b.step({ kind: 'acquired', hold: slot, outcome: OK })
        b.event('s', set('B'))
        ends(b, slot)
        b.event('s', set('!'))
        return of(b.all, 'availability')
          .filter(({ status }) => status === 'failed')
          .map(({ failure }) => failure?.phase)
      }
      equal(
        phases({ ...follows, update: nothing }, (b, hold) => {
          const { operation } = only(b.all, 'update')
          b.step({ kind: 'updated', hold, operation, outcome: no('refused') })
          b.step({ kind: 'released', hold, outcome: OK })
        }).at(-1),
        'select',
        'what cannot be selected is why, and not the update that failed for the one before',
      )
      equal(
        phases(follows, (b, hold) => {
          b.step({ kind: 'released', hold, outcome: no('stuck') })
        }).at(-1),
        'release',
        'but what was not given back stays why',
      )
    },
  },
  // holds: held.borrow-target
  // holds: reconcile.args-that-throw
  {
    name: 'args that throws what says another thing each time it is read has one reason, whoever is told of it',
    run: (kernel) => {
      const work = nothing
      let reads = 0
      const thrown = Object.defineProperty(new Error(), 'message', { get: () => `reason ${++reads}` })
      const args = (data: { readonly [field: string]: unknown }): never | unknown => {
        if (data['key'] === '!') throw thrown
        return data['key']
      }
      const from = ['key']
      const declared: Record<string, Partial<Def>> = {
        'a hold': { holds: { it: { ...thing, args } } },
        'a hold that follows': { holds: { it: { ...follows, args } } },
        'a write': { write: { args, work, done: nothing } },
        'a run': { run: { args, work } },
        'a load': { loads: { it: { from, args, work, done: nothing } } },
        'a follow': { follows: { it: { from, args, feature: 'f', view: 'v', updated: nothing } } },
        'a start': { starts: { it: { from, args: (data) => (args(data), {}), state: define({}) } } },
        'a call': { calls: { it: { kind: 'many', args: (_input, data) => args(data), work } } },
      }
      for (const [what, parts] of Object.entries(declared)) {
        for (const later of [false, true]) {
          const b = bench(kernel)
          reads = 0
          b.start(
            's',
            define({
              data: { key: later ? 'A' : '!' },
              on: { ...moves, CALL: (_event, { call }) => void call('it') },
              ...parts,
            }),
          )
          if (later) b.event('s', set('!'))
          if (what === 'a call') b.event('s', 'CALL')
          // These are asked for their args as they are entered, and not again
          const asked = !later || !['a hold', 'a write', 'a run'].includes(what)
          const said = of(b.all, 'defect').map(({ message }) => message.slice(message.indexOf('reason')))
          equal([reads, said], asked ? [1, ['reason 1']] : [0, []], `${what}, ${later ? 'later' : 'at once'}`)
          for (const { failure } of of(b.all, 'availability').filter(({ status }) => status === 'failed')) {
            equal([failure?.phase, failure?.cause.message], ['select', 'reason 1'], `why ${what} cannot be borrowed`)
            ok(failure?.cause.error === thrown, 'with what was thrown, as it was')
          }
          const holds = asked && what.startsWith('a hold') ? 1 : 0
          equal(of(b.all, 'availability').filter(({ status }) => status === 'failed').length, holds, 'and it is said')
        }
      }
    },
  },
  // holds: held.borrow-target
  {
    name: 'a poll borrows what its input was selected with, and only another input or a reload selects again',
    run: (kernel) => {
      const work = nothing
      for (const named of [false, true]) {
        let runs = 0
        const load: Loads = {
          from: ['key'],
          every: { ms: 10 },
          args: (data) => (runs++, named ? { id: data['key'] } : {}),
          work,
          done: nothing,
        }
        const b = bench(kernel)
        const first = b.start(
          's',
          define({
            data: { key: 'A' },
            holds: { hold: { ...follows, update: nothing } },
            loads: { page: load },
            on: { ...moves, RELOAD: (_, { reload }) => reload('page') },
          }),
        )
        const revision = (outputs: readonly Output[]) => bound(kernel, only(outputs, 'launch'), 'hold')?.revision
        equal(revision(first), 1, 'the first read has A')
        const timer = only(b.settle(only(first, 'launch').work), 'timer').timer
        const moved = b.event('s', set('B'))
        equal(runs, 2, 'it was asked again')
        if (named) {
          equal(revision(moved), 2, 'another input is read at once, with B')
          equal(of(b.step({ kind: 'expired', timer }), 'launch'), [], 'and the timer of the one for A reads nothing')
          continue
        }
        equal(of(moved, 'launch'), [], 'an equal input goes on as it was')
        for (const at of [timer, undefined]) {
          const poll = b.step({ kind: 'expired', timer: at ?? only(b.all.slice(-3), 'timer').timer })
          equal(revision(poll), 1, 'each poll has the A its input was selected with')
          equal(standing(b, only(poll, 'launch'), 'hold'), 'superseded', 'and may not borrow B')
          b.settle(only(poll, 'launch').work)
        }
        equal(revision(b.event('s', 'RELOAD')), 2, 'a reload selects again, and has B')
      }
    },
  },
  // holds: held.borrow-target
  {
    name: 'a write and a run are bound as their args are read, before their state’s setup changes what is selected',
    run: (kernel) => {
      const run = { work: nothing, args: (data: Readonly<Record<string, unknown>>) => data['key'] }
      const b = bench(kernel)
      const first = b.start(
        's',
        define({
          data: { key: 'A' },
          holds: { hold: follows, once: thing },
          run,
          setup: () => ({ data: { key: 'B' } }),
          initial: 'on',
          states: { on: { run } },
        }),
      )
      const [outer, inner] = of(first, 'launch')
      ok(outer && inner, 'both run')
      equal([outer.input, inner.input], ['A', 'B'], 'each with what its state was entered with')
      equal(
        [outer, inner].map((launch) => ['hold', 'once'].map((name) => bound(kernel, launch, name)?.revision)),
        [
          [0, 1],
          [1, 1],
        ],
        'and each with the selection that goes with it',
      )
    },
  },
  // holds: held.borrow-target
  {
    name: 'a handler that is taken back leaves no binding, and what is called after it has what it put back',
    run: (kernel) => {
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: { key: 'A' },
          holds: { hold: follows },
          calls: {
            c: { kind: 'many', work: nothing, args: (_input, data) => data['key'] },
            broken: {
              kind: 'many',
              work: nothing,
              args: () => {
                throw new Error('no args')
              },
            },
          },
          on: {
            // Its change is made and the first call is bound to B by the time the second cannot be made
            FAIL: (_, { call }) => (call('c'), call('broken'), { data: { key: 'B' } }),
            PASS: (_, { call }) => call('c'),
          },
        }),
      )
      const failed = b.event('s', 'FAIL')
      equal([of(failed, 'launch'), of(failed, 'availability')], [[], []], 'nothing is called and nothing selected')
      const launch = only(b.event('s', 'PASS'), 'launch')
      equal([launch.input, bound(kernel, launch, 'hold')?.revision], ['A', 1], 'and A is the only selection there was')
      equal(standing(b, launch, 'hold'), 'pending', 'which what is called now can wait for')
    },
  },
]
