// What a host gives up on. A kernel is told only that nobody waits any longer for something that was told to end. It
// takes nothing back that ended, and says to whoever waited that this may not have.
import {
  type AnswerScope,
  type Covers,
  define,
  type AnyEvent,
  type Hold,
  type Input,
  type Output,
} from '../contract/index.ts'
import { answersTo, bench, logOf, of, only, type Bench, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const OK = { ok: true } as const
const WHY = 'it had not ended in 10 ms'
const nothing = (): void => {}
const thing: Hold = { acquire: nothing, release: nothing }
/** A hold that follows the field of its own name. */
const follows = (name: string, more: Partial<Hold> = {}): Hold => ({
  ...thing,
  from: [name],
  args: (data) => data[name],
  ...more,
})
const set = (name: string, value: unknown): AnyEvent => ({ type: 'SET', name, value }) as AnyEvent
const SET = {
  SET: (event: AnyEvent) => {
    const { name, value } = event as AnyEvent & { name: string; value: unknown }
    return { data: { [name]: value } }
  },
}

const giveUp = (b: Bench, id: number, operation?: number): readonly Output[] =>
  b.step({ kind: 'abandoned', id, why: WHY, ...(operation === undefined ? {} : { operation }) })
const acquired = (b: Bench, hold: number): readonly Output[] => b.step({ kind: 'acquired', hold, outcome: OK })
const messages = (outputs: readonly Output[]): string[] => of(outputs, 'defect').map(({ message }) => message)
/** Each stop, drain and child state that has finished, with what it gave up. */
const over = (outputs: readonly Output[]) =>
  outputs.flatMap((one) =>
    one.kind === 'stopped' || one.kind === 'drained' || one.kind === 'ended'
      ? [[one.kind === 'ended' ? one.ref : one.request, one.gaveUp]]
      : [],
  )
/** What is released, in order. */
const releases = (outputs: readonly Output[]): number[] => of(outputs, 'release').map(({ hold }) => hold)
const unmoved = (b: Bench, act: () => readonly Output[], why: string): void => {
  const { config } = b
  equal(act(), [], why)
  ok(b.config === config, `${why}, and nothing changed`)
}

/** Each launch by what a diagnostic calls it, without its number. */
const launched = (b: Bench, outputs: readonly Output[]): Map<string, number> =>
  new Map(
    of(outputs, 'launch').map(({ work }) => [
      (b.kernel.owed(b.config, work)?.what ?? '').replace(` (work ${work})`, ''),
      work,
    ]),
  )

export const abandoned: readonly Case[] = [
  // holds: held.abandonment-visible
  {
    name: 'work that was dropped and is given up on ends every wait for it, listed apart from the answer it dropped',
    run: (kernel) => {
      const b = bench(kernel)
      const state = define({
        write: { work: nothing, done: nothing },
        run: { work: nothing },
        calls: { fetch: { kind: 'each', work: nothing } },
        loads: { user: { args: () => 'u', work: nothing, done: nothing } },
        answers: { SAVE: { work: nothing } },
        on: { GO: (_event, { call }) => call('fetch', undefined, 'k') },
      })
      const start = { kind: 'start', ref: 's', state, owner: 'pack' } as const
      const works = launched(b, b.step(start))
      for (const [what, id] of launched(b, b.event('s', 'GO'))) works.set(what, id)
      for (const [what, id] of launched(b, b.ask('s', 'SAVE', 'me'))) works.set(what, id)
      equal([...works.keys()].sort(), ['answer SAVE', 'call fetch[k]', 'load user', 'run', 'write'], 'each is named')
      for (const id of works.values()) equal(kernel.owed(b.config, id)?.ending, false, 'nothing was told to end')
      for (const id of works.values()) unmoved(b, () => giveUp(b, id), 'what was not dropped is not given up on')

      equal(over(b.step({ kind: 'stop', ref: 's', request: 1 })), [], 'the stop waits')
      equal(over(b.step({ kind: 'drain', owner: 'pack', request: 2 })), [], 'and so does the drain')
      const save = works.get('answer SAVE') as number
      equal(
        kernel.owed(b.config, save),
        { ref: 's', where: 's', owner: 'pack', what: `answer SAVE (work ${save})`, ending: true, queued: false },
        'it is owed',
      )
      const first = giveUp(b, save)
      equal(messages(first), [`s: gave up on its answer SAVE (work ${save}) of owner pack: ${WHY}`], 'it is a defect')
      equal([only(first, 'defect').ref, logOf(first)], ['s', undefined], 'of its state, and no handler runs')
      equal(kernel.owed(b.config, save), undefined, 'nothing is owed for it')
      unmoved(b, () => giveUp(b, save), 'it is given up on once')
      unmoved(b, () => b.settle(save), 'and what comes back from it is not taken')

      const running = [`s's answer SAVE (work ${save}), still running`]
      for (const what of ['call fetch[k]', 'load user', 'run']) {
        const id = works.get(what) as number
        equal(over(giveUp(b, id)), [], 'the rest is waited for')
        running.push(`s's ${what} (work ${id}), still running`)
      }
      equal(
        over(b.settle(works.get('write') as number)),
        [
          [1, ["s's write", "s's answer SAVE", ...running]],
          [2, running],
        ],
        'both end with the last of it, which settled and is not said to be running',
      )
      ok(kernel.idle(b.config), 'nothing is in flight')
      b.step(start)
      ok(b.read('s') !== undefined, 'and the owner may start again')
    },
  },

  // holds: held.abandonment-visible
  {
    name: 'a hold that is given up on in any phase is listed once by whatever waited for it, and was not given back',
    run: (kernel) => {
      const state = define({
        data: { a: 1 },
        holds: { a: follows('a', { update: nothing }) },
        on: SET,
      })
      for (const phase of ['acquiring', 'updating', 'releasing']) {
        const b = bench(kernel)
        const hold = only(b.step({ kind: 'start', ref: 's', state, owner: 'pack' }), 'acquire').hold
        let operation: number | undefined
        if (phase !== 'acquiring') acquired(b, hold)
        if (phase === 'updating') operation = only(b.event('s', set('a', 2)), 'update').operation
        equal(kernel.owed(b.config, hold)?.ending, false, `${phase}: it was not told to end`)
        unmoved(b, () => giveUp(b, hold, operation), `${phase}: what was not told to end is not given up on`)
        b.step({ kind: 'stop', ref: 's', request: 1 })
        b.step({ kind: 'drain', owner: 'pack', request: 2 })
        unmoved(b, () => giveUp(b, hold, 99), `${phase}: nor is an update that is not the one under way`)
        if (phase === 'updating') unmoved(b, () => giveUp(b, hold), 'an update is given up on by its own number')
        const garbled = b.step({ kind: 'abandoned', id: hold, operation: 'x', why: WHY } as unknown as Input)
        equal(
          [garbled.length, messages(garbled).length],
          [1, 1],
          `${phase}: one whose operation is no number is no input`,
        )
        ok(kernel.owed(b.config, hold), 'and gives up on nothing')
        const what = `hold a (generation ${hold})`
        const owed = { ref: 's', where: 's', owner: 'pack', what, ending: true, queued: false }
        equal(kernel.owed(b.config, hold), owed, 'it is owed')
        const given = giveUp(b, hold, operation)
        equal(messages(given), [`s: gave up on ${phase} ${what} of owner pack: ${WHY}`], `${phase}: it is a defect`)
        equal(releases(given), [], `${phase}: nothing is asked to give it back`)
        const list = [`s's ${what}, not confirmed given back`]
        equal(
          over(given),
          [
            [1, list],
            [2, list],
          ],
          `${phase}: both waits end`,
        )
        ok(kernel.idle(b.config), 'nothing is in flight')
        equal(kernel.owed(b.config, hold), undefined, `${phase}: nothing is owed for it`)
        const late = [
          { kind: 'acquired', hold, outcome: OK },
          { kind: 'released', hold, outcome: OK },
          { kind: 'updated', hold, operation: operation ?? 99, outcome: OK },
          { kind: 'abandoned', id: hold, why: WHY },
        ] as const
        for (const input of late) unmoved(b, () => b.step(input), `${phase}: a late ${input.kind} is not taken`)
      }
    },
  },

  // holds: held.abandonment-visible
  {
    name: 'an update that is given up on as its state is left lets what follows it on the exit go, in order',
    run: (kernel) => {
      const names = ['a', 'b', 'c', 'd', 'e'] as const
      const enter = () => {
        const b = bench(kernel)
        const started = b.start(
          's',
          define({
            data: { a: 1, b: 1, c: 1, d: 1, e: 1 },
            holds: {
              a: follows('a', { update: nothing }),
              b: follows('b', { update: nothing }),
              c: follows('c', { update: nothing }),
              d: follows('d', { update: nothing }),
              e: { ...thing, private: true },
            },
            on: SET,
          }),
        )
        const holds = of(started, 'acquire').map(({ hold }) => hold)
        for (const hold of holds) acquired(b, hold)
        const at = (name: (typeof names)[number]) => holds[names.indexOf(name)] as number
        const update = (name: (typeof names)[number]) => only(b.event('s', set(name, 2)), 'update').operation
        return { b, at, update }
      }
      // The first and the third are being changed
      const { b, at, update } = enter()
      const [one, three] = [update('a'), update('c')]
      equal(releases(b.step({ kind: 'stop', request: 1 })), [], 'all wait for the first')
      equal(kernel.owed(b.config, at('b'))?.ending, true, 'the next was told to end as well')
      equal(releases(giveUp(b, at('a'), one)), [at('b')], 'the next goes, and what follows it waits for the third')
      equal(releases(giveUp(b, at('c'), three)), [at('d'), at('e')], 'which lets go of the rest')
      const [left, ...others] = [at('e'), at('d'), at('b')]
      for (const hold of others) equal(over(b.step({ kind: 'released', hold, outcome: OK })), [], 'one is left')
      equal(
        over(b.step({ kind: 'released', hold: left as number, outcome: OK })),
        [[1, ['a', 'c'].map((name) => `s's hold ${name} (generation ${at(name as 'a')}), not confirmed given back`)]],
        'the two that were given up on are listed, and the rest were given back',
      )

      // One in the middle is given up on first: what follows it still waits for what it waited for
      const other = enter()
      const [first, middle] = [other.update('a'), other.update('c')]
      other.b.step({ kind: 'stop', request: 1 })
      equal(releases(giveUp(other.b, other.at('c'), middle)), [], 'nothing goes ahead of the first')
      equal(
        releases(other.b.step({ kind: 'updated', hold: other.at('a'), operation: first, outcome: OK })),
        [other.at('a'), other.at('b'), other.at('d'), other.at('e')],
        'and then all go in order, without it',
      )
      // One between two that are given up on in turn, and what waited for it then waits for the one before it
      const four = bench(kernel)
      const each = follows('a', { update: nothing })
      const chain = define({ data: { a: 1 }, holds: { w: each, x: each, y: each, z: thing }, on: SET })
      const [w0, w1, w2, w3] = of(four.start('s', chain), 'acquire').map((one) => one.hold) as [
        number,
        number,
        number,
        number,
      ]
      for (const id of [w0, w1, w2, w3]) acquired(four, id)
      const [o1, o2, o3] = of(four.event('s', set('a', 2)), 'update').map((one) => one.operation)
      four.step({ kind: 'stop', request: 1 })
      equal(releases(giveUp(four, w1, o2)), [], 'one in the middle lets nothing go')
      equal(releases(giveUp(four, w2, o3)), [], 'nor does the one behind it, which waits for the one ahead of it now')
      equal(releases(giveUp(four, w0, o1)), [w3], 'and the first lets go what was behind them all')

      // One that waits its turn has no call under way, and can be given up on all the same
      for (const gone of [['b'], ['d'], ['b', 'd', 'e'], ['e']] as const) {
        const { b, at, update } = enter()
        const [one, three] = [update('a'), update('c')]
        const queued = () => names.filter((name) => kernel.owed(b.config, at(name))?.queued)
        equal(queued(), [], 'none waits while its state is there')
        b.step({ kind: 'stop', request: 1 })
        equal(queued(), ['b', 'd', 'e'], 'those that are not being changed wait for what is before them')
        for (const name of gone) {
          unmoved(b, () => giveUp(b, at(name), 99), 'it has no update to give up on')
          const given = giveUp(b, at(name))
          const what = `hold ${name} (generation ${at(name)})`
          equal([messages(given), releases(given)], [[`s: gave up on releasing ${what}: ${WHY}`], []], 'one defect')
          equal(kernel.owed(b.config, at(name)), undefined, 'nothing is owed for it')
        }
        const rest = (some: readonly (typeof names)[number][]) =>
          some.filter((name) => !(gone as readonly string[]).includes(name)).map(at)
        const landed = (name: 'a' | 'c', operation: number) =>
          releases(b.step({ kind: 'updated', hold: at(name), operation, outcome: OK }))
        equal(landed('a', one), rest(['a', 'b']), 'the others go in order, without it')
        equal(landed('c', three), rest(['c', 'd', 'e']), 'up to the last')
        const given = rest(names).map((hold) => over(b.step({ kind: 'released', hold, outcome: OK })))
        const list = gone.map((name) => `s's hold ${name} (generation ${at(name)}), not confirmed given back`)
        equal(given.flat(), [[1, list]], 'and the stop ends with the last of them')
        ok(kernel.idle(b.config), 'nothing is in flight')
      }

      // The last of an exit has nothing behind it, whichever is given up on first
      for (const reversed of [false, true]) {
        const last = bench(kernel)
        const hold = follows('a', { update: nothing })
        const state = define({ data: { a: 1 }, holds: { x: hold, y: thing, z: hold }, on: SET })
        const [x, y, z] = of(last.start('s', state), 'acquire').map((one) => one.hold) as [number, number, number]
        for (const id of [x, y, z]) acquired(last, id)
        const [early, final] = of(last.event('s', set('a', 2)), 'update').map((one) => one.operation)
        last.step({ kind: 'stop', request: 1 })
        if (reversed) equal(releases(giveUp(last, z, final)), [], 'it lets nothing go ahead of the first')
        equal(releases(giveUp(last, x, early)), [y], 'and the one between them goes with the first')
        if (!reversed) equal(releases(giveUp(last, z, final)), [], 'it has nothing to let go')
        equal(over(last.step({ kind: 'released', hold: y, outcome: OK })).length, 1, 'and that is all of it')
      }
    },
  },

  // holds: held.abandonment-visible
  // holds: answer.ends-once
  {
    name: 'an answer nobody has a use for any more ends with all that it asked, and is given up on though its state is there',
    run: (kernel) => {
      const done: unknown[] = []
      const other = define({
        answers: { PING: { work: nothing }, HEARD: { work: nothing, done: nothing }, KEPT: () => 'kept' },
        postpones: ['KEPT'],
      })
      const answers = {
        PLAIN: { work: nothing },
        DONE: { work: nothing, done: () => void done.push('done') },
        FORWARD: (_args: unknown, { forward }: AnswerScope) => forward('other'),
        THEN: { work: nothing, done: (_outcome: unknown, { forward }: AnswerScope) => forward('other') },
      }
      const begin = () => {
        const b = bench(kernel)
        b.start('other', other)
        b.step({ kind: 'start', ref: 's', state: define({ answers }), owner: 'pack' })
        return b
      }
      const leave = (b: Bench, from: string) => {
        const { config } = b
        const input = { kind: 'asker-gone', from, at: 0 } as const
        return [b.step({ kind: 'asker-gone', from }), kernel.step(config, input).discarded] as const
      }
      /** One piece of work asks a state, and that launches work of its own unless the ask is kept. */
      const asks = (b: Bench, by: number, to: string, name: string, from: string) =>
        b.step({ kind: 'ask', to, name, args: undefined, by, from })
      const kinds = (outputs: readonly Output[], from: string) =>
        answersTo(outputs, from).map((outcome) => !outcome.ok && outcome.failure.kind)
      for (const name of ['PLAIN', 'FORWARD', 'THEN']) {
        const b = begin()
        const first = only(b.ask('s', name, 'me'), 'launch').work
        const work = name === 'THEN' ? only(b.settle(first), 'launch').work : first
        const nested = only(asks(b, work, 'other', 'PING', 'nested'), 'launch').work
        const beside = only(asks(b, work, 'other', 'HEARD', 'beside'), 'launch').work
        const under = only(asks(b, nested, 's', 'PLAIN', 'under'), 'launch').work
        const kept = only(asks(b, beside, 's', 'PLAIN', 'for beside'), 'launch').work
        equal(of(asks(b, work, 'other', 'KEPT', 'kept'), 'launch'), [], `${name}: one is kept`)
        equal(kernel.owed(b.config, work)?.ending, false, `${name}: it is wanted while whoever asked is there`)
        unmoved(b, () => giveUp(b, work), `${name}: and is not given up on`)

        const [left, discarded] = leave(b, 'me')
        const told = of(left, 'abort').map(({ id }) => id)
        equal(
          told,
          [work, nested, beside, under],
          `${name}: then it is told to end, and so is all it asked, link by link`,
        )
        equal(discarded, [work, nested, under], `${name}: nobody has a use for any but the one with a done`)
        for (const from of ['nested', 'beside', 'under', 'kept'])
          equal(kinds(left, from), ['abandoned'], `${name}: ${from} ends with whoever asked it`)
        equal(
          [work, nested, under, beside, kept].map((id) => kernel.owed(b.config, id)?.ending),
          [true, true, true, false, false],
          `${name}: what one with a done asked is wanted for as long as that is`,
        )
        const more = asks(b, work, 'other', 'PING', 'more')
        equal([kinds(more, 'more'), of(more, 'launch')], [['abandoned'], []], `${name}: it can ask nothing more`)

        const what = `answer ${name} (work ${work})`
        equal(messages(giveUp(b, work)), [`s: gave up on its ${what} of owner pack: ${WHY}`], `${name}: one defect`)
        equal(kernel.owed(b.config, work), undefined, `${name}: nothing is owed for it`)
        unmoved(b, () => giveUp(b, work), `${name}: it is given up on once`)
        unmoved(b, () => b.settle(work), `${name}: and what comes back from it is not taken`)
        for (const id of [nested, under]) giveUp(b, id)
        for (const id of [beside, kept]) b.settle(id)
        ok(kernel.idle(b.config), `${name}: nothing is in flight`)
        equal(
          over(b.step({ kind: 'stop', ref: 's', request: 1 })),
          [[1, []]],
          `${name}: a later stop has nothing to say`,
        )
        equal(over(b.step({ kind: 'drain', owner: 'pack', request: 2 })), [[2, []]], `${name}: nor has a drain`)
      }

      // Asked by work that has ended, it is no more wanted than where whoever asked has left
      const a = begin()
      const asker = only(a.ask('s', 'DONE', 'me'), 'launch').work
      const under = only(
        a.step({ kind: 'ask', to: 's', name: 'PLAIN', from: 'work', args: undefined, by: asker }),
        'launch',
      ).work
      a.settle(asker)
      equal([kernel.owed(a.config, under)?.ending, done.splice(0)], [true, ['done']], 'it is told to end')
      equal(messages(giveUp(a, under)).length, 1, 'and is given up on')

      // One with a `done` has that to run, whoever is there to hear the answer
      const b = begin()
      const { work } = only(b.ask('s', 'DONE', 'me'), 'launch')
      const [left, discarded] = leave(b, 'me')
      equal([of(left, 'abort').length, discarded], [1, undefined], 'its signal is aborted, and its outcome is wanted')
      equal(kernel.owed(b.config, work)?.ending, false, 'so it is not said to be ending')
      unmoved(b, () => giveUp(b, work), 'nor given up on')
      b.settle(work)
      equal(done, ['done'], 'and its done runs')

      // Dropped as its state is left, it is waited for as any other is
      const c = begin()
      const last = only(c.ask('s', 'PLAIN', 'me'), 'launch').work
      leave(c, 'me')
      equal(over(c.step({ kind: 'stop', ref: 's', request: 1 })), [], 'a stop waits for it')
      equal(
        over(giveUp(c, last)),
        [[1, ["s's answer PLAIN", `s's answer PLAIN (work ${last}), still running`]]],
        'until it is given up on',
      )
      ok(kernel.idle(c.config), 'and that is all of it')
    },
  },

  // holds: held.confirmed-handoff
  // holds: held.abandonment-visible
  {
    name: 'nothing is acquired in place of a hold that was given up on, and its state is told where it wanted one',
    run: (kernel) => {
      const failures: unknown[] = []
      const watched = (more: Partial<Hold>) =>
        define({
          data: { a: 1 },
          holds: {
            a: follows('a', {
              args: ({ a }) => (a === 'none' ? new Map() : a),
              failed: (failure) => {
                failures.push([failure.message, (failure.error as { code?: unknown }).code])
              },
              ...more,
            }),
          },
          on: SET,
        })
      const phases = {
        // Superseded with no update, it is told to stop and another waits for it
        acquire: (b: Bench) => {
          const { hold } = only(b.start('s', watched({})), 'acquire')
          only(b.event('s', set('a', 2)), 'abort')
          return [hold] as const
        },
        release: (b: Bench) => {
          const { hold } = only(b.start('s', watched({})), 'acquire')
          acquired(b, hold)
          equal(releases(b.event('s', set('a', 2))), [hold], 'it is given back for another')
          return [hold] as const
        },
        update: (b: Bench) => {
          const { hold } = only(b.start('s', watched({ update: nothing })), 'acquire')
          acquired(b, hold)
          const { operation } = only(b.event('s', set('a', 2)), 'update')
          unmoved(b, () => giveUp(b, hold, operation), 'the update its state wants is not given up on')
          b.event('s', set('a', 3))
          return [hold, operation] as const
        },
      }
      for (const [phase, reach] of Object.entries(phases)) {
        const b = bench(kernel)
        const [hold, operation] = reach(b)
        failures.length = 0
        const given = giveUp(b, hold, operation)
        const { failure, status } = only(given, 'availability')
        equal([status, failure?.phase, failure?.cause.message], ['failed', phase, WHY], `${phase}: it is not there`)
        equal(
          failures,
          [[WHY, 'HOLD_RELEASE_UNCONFIRMED']],
          `${phase}: its state is told once, as of any uncertain one`,
        )
        equal(messages(given).length, 1, `${phase}: and it is one defect`)
        equal([of(given, 'acquire'), releases(given)], [[], []], `${phase}: nothing takes its place`)
        ok(kernel.idle(b.config), `${phase}: nothing is in flight`)
        const again = b.event('s', set('a', 9))
        equal([of(again, 'acquire'), of(again, 'update')], [[], []], `${phase}: nor does a later selection`)
        equal(only(again, 'availability').failure?.phase, phase, `${phase}: which cannot be served either`)
        equal(
          over(b.step({ kind: 'stop', request: 1 })),
          [[1, [`s's hold a (generation ${hold}), not confirmed given back`]]],
          `${phase}: a later stop says so, though nothing is owed for it`,
        )
        equal(over(b.step({ kind: 'stop', request: 2 })), [[2, []]], `${phase}: and one after that has nothing to say`)
        b.start('s', watched({}))
        ok(kernel.read(b.config, 's') !== undefined, `${phase}: another run of the state has a slot of its own`)
      }

      // Kept while it is acquired, to be changed once it is there: nobody told it to end
      const b = bench(kernel)
      const { hold } = only(b.start('s', watched({ update: nothing })), 'acquire')
      equal(of(b.event('s', set('a', 2)), 'abort'), [], 'it is not told to end')
      unmoved(b, () => giveUp(b, hold), 'so it is not given up on')
      equal(kernel.owed(b.config, hold)?.ending, false, 'and is not said to be ending')

      // Its state wants nothing there by now, since what it selects is no value, so it is told nothing more
      for (const reach of [phases.acquire, phases.release]) {
        const d = bench(kernel)
        const [gone] = reach(d)
        d.event('s', set('a', 'none'))
        failures.length = 0
        const given = giveUp(d, gone)
        equal([failures, messages(given).length], [[], 1], 'a state that wants none is not told it cannot have it')
      }

      // Told already that what it wants cannot be had, it is not told again as what was there does not come back
      const e = bench(kernel)
      const updated = only(e.start('s', watched({ update: nothing })), 'acquire').hold
      acquired(e, updated)
      const { operation } = only(e.event('s', set('a', 2)), 'update')
      failures.length = 0
      const cause = { kind: 'failed', message: 'it did not change', error: { name: 'Error' } } as const
      const out = e.step({ kind: 'updated', hold: updated, operation, outcome: { ok: false, failure: cause } })
      equal([releases(out), failures], [[updated], [['it did not change', undefined]]], 'it failed, and is given back')
      equal([messages(giveUp(e, updated)).length, failures.length], [1, 1], 'one defect more, and nothing to its state')

      // With nobody declared to be told, it is the one defect
      const c = bench(kernel)
      const silent = define({ data: { a: 1 }, holds: { a: follows('a') }, on: SET })
      const other = only(c.start('s', silent), 'acquire').hold
      c.event('s', set('a', 2))
      equal(messages(giveUp(c, other)).length, 1, 'one defect says it')
    },
  },

  // holds: held.abandonment-visible
  {
    name: 'what a state selects as it is told that a hold was given up on is caused by what superseded that hold',
    run: (kernel) => {
      const state = (more: Partial<Hold>) =>
        define({
          data: { a: 1, b: 1 },
          holds: {
            a: follows('a', { failed: () => ({ data: { b: 2 } }), ...more }),
            b: follows('b', { update: nothing }),
          },
          on: SET,
        })
      for (const [phase, more] of Object.entries({ acquire: {}, update: { update: nothing } })) {
        const b = bench(kernel)
        const [first, second] = of(b.start('s', state(more)), 'acquire').map(({ hold }) => hold) as [number, number]
        acquired(b, second)
        let operation: number | undefined
        if (phase === 'update') {
          acquired(b, first)
          operation = only(b.event('s', set('a', 2)), 'update').operation
        }
        b.event('s', set('a', 3))
        const { hold, causes } = only(giveUp(b, first, operation), 'update')
        equal([hold, causes], [second, [first, second]], `${phase}: both holds are among the causes, in order`)
      }
    },
  },

  // holds: held.abandonment-visible
  {
    name: 'a release that failed or could not be confirmed is listed once by whatever waited for it',
    run: (kernel) => {
      const failure = { kind: 'failed', message: 'no' } as const
      const unsure = { ...failure, error: { code: 'HOLD_RELEASE_UNCONFIRMED' } } as const
      const state = define({ data: { a: 1 }, holds: { a: follows('a', { update: nothing }) }, on: SET })
      const line = (hold: number) => [`s's hold a (generation ${hold}), not confirmed given back`]
      for (const [how, input] of Object.entries({
        failed: { outcome: { ok: false, failure } },
        unconfirmed: { outcome: OK, unconfirmed: true },
      } as const)) {
        const b = bench(kernel)
        const { hold } = only(b.start('s', state), 'acquire')
        acquired(b, hold)
        b.step({ kind: 'stop', request: 1 })
        equal(over(b.step({ kind: 'released', hold, ...input })), [[1, line(hold)]], `a release that ${how}`)
      }

      // An acquire that failed cleanly left nothing. One that says it could not clean up did
      for (const [outcome, listed] of [
        [failure, false],
        [unsure, true],
      ] as const) {
        const b = bench(kernel)
        const { hold } = only(b.start('s', state), 'acquire')
        b.step({ kind: 'stop', request: 1 })
        equal(
          over(b.step({ kind: 'acquired', hold, outcome: { ok: false, failure: outcome } })),
          [[1, listed ? line(hold) : []]],
          'an acquire that failed',
        )
      }

      // An update that could not clean up, and then the release that follows it fails too: one hold, one line
      const b = bench(kernel)
      const { hold } = only(b.start('s', state), 'acquire')
      acquired(b, hold)
      const { operation } = only(b.event('s', set('a', 2)), 'update')
      b.step({ kind: 'stop', request: 1 })
      equal(
        over(b.step({ kind: 'updated', hold, operation, outcome: { ok: false, failure: unsure } })),
        [],
        'one waits',
      )
      equal(over(b.step({ kind: 'released', hold, outcome: { ok: false, failure } })), [[1, line(hold)]], 'it is one')

      // Before the stop, and still being given back as it is taken
      for (const outcome of [OK, { ok: false, failure }] as const) {
        const c = bench(kernel)
        const early = only(c.start('s', state), 'acquire').hold
        acquired(c, early)
        const change = only(c.event('s', set('a', 2)), 'update').operation
        const uncertain = { kind: 'updated', hold: early, operation: change, outcome: { ok: false, failure: unsure } }
        equal(releases(c.step(uncertain as Input)), [early], 'it is given back')
        c.step({ kind: 'stop', request: 1 })
        equal(
          over(c.step({ kind: 'released', hold: early, outcome })),
          [[1, line(early)]],
          'the doubt stays, and is one',
        )
      }

      // Nor does it matter when each came to wait for it, or whether any did as it was left
      const inner = { holds: { a: follows('a', { update: nothing }) } }
      const nested = define({
        data: { a: 1 },
        on: { ...SET, GO: () => ({ at: 'out' }) },
        initial: 'in',
        states: { in: inner, out: {} },
      })
      const waits = [{ kind: 'stop' }, { kind: 'stop', ref: 's' }, { kind: 'drain', owner: 'pack' }] as const
      for (const left of ['by a stop', 'by a move'])
        for (const wait of waits) {
          if (left === 'by a move' && 'ref' in wait) continue
          const f = bench(kernel)
          const held = only(f.step({ kind: 'start', ref: 's', state: nested, owner: 'pack' }), 'acquire').hold
          acquired(f, held)
          const late = only(f.event('s', set('a', 2)), 'update').operation
          if (left === 'by a stop') f.step({ kind: 'stop', request: 1 })
          else f.event('s', { type: 'GO' })
          const uncertain = { kind: 'updated', hold: held, operation: late, outcome: { ok: false, failure: unsure } }
          equal(releases(f.step(uncertain as Input)), [held], 'it is given back')
          f.step({ ...wait, request: 2 })
          ok(kernel.awaited(f.config, 2).includes(held), 'it is waited for')
          const what = [`s:in's hold a (generation ${held}), not confirmed given back`]
          const all = left === 'by a stop' ? [1, 2] : [2]
          equal(
            over(f.step({ kind: 'released', hold: held, outcome: OK })),
            all.map((request) => [request, what]),
            `left ${left}, whoever waits for it is told`,
          )
        }

      // What is listed keeps its place, though it is in doubt again once more was given up on
      const e = bench(kernel)
      const started = e.start('s', define({ ...state, run: { work: nothing } }))
      const [kept, ran] = [only(started, 'acquire').hold, only(started, 'launch').work]
      acquired(e, kept)
      const changing = only(e.event('s', set('a', 2)), 'update').operation
      e.step({ kind: 'stop', request: 1 })
      e.step({ kind: 'updated', hold: kept, operation: changing, outcome: { ok: false, failure: unsure } })
      equal(over(giveUp(e, ran)), [], 'the hold is waited for still')
      equal(
        over(e.step({ kind: 'released', hold: kept, outcome: { ok: false, failure } })),
        [[1, [...line(kept), `s's run (work ${ran}), still running`]]],
        'in the order each was first in doubt',
      )

      // One whose acquire nobody confirmed was given back, and that is all a later stop needs to know
      const d = bench(kernel)
      const doubted = only(d.start('s', state), 'acquire').hold
      equal(releases(d.step({ kind: 'acquired', hold: doubted, outcome: OK, retire: true })), [doubted], 'it goes back')
      d.step({ kind: 'released', hold: doubted, outcome: OK })
      equal(over(d.step({ kind: 'stop', request: 1 })), [[1, []]], 'it was given back, so nothing is in doubt')
    },
  },

  // holds: held.abandonment-visible
  {
    name: 'a stop lists what was in doubt before it in the order each came to be held, after what never was',
    run: (kernel) => {
      const failure = { kind: 'failed', message: 'no', error: { code: 'HOLD_RELEASE_UNCONFIRMED' } } as const
      const kinds = { private: { ...thing, private: true }, lent: thing, follows: follows('a') } as const
      for (const [what, hold] of Object.entries(kinds))
        for (const other of [thing, kinds.private]) {
          const b = bench(kernel)
          const names = ['one', 'two', 'three', 'four']
          const holds = { one: other, two: hold, three: other, four: hold }
          const began = of(b.start('s', define({ data: { a: 1 }, holds })), 'acquire').map((output) => output.hold)
          const [one, two, three, four] = began as [number, number, number, number]
          // The last of each two lands first, and is given back last
          for (const never of [three, one])
            b.step({ kind: 'acquired', hold: never, outcome: { ok: false, failure }, retire: true })
          for (const held of [four, two])
            equal(releases(b.step({ kind: 'acquired', hold: held, outcome: OK, retire: true })), [held], 'it goes back')
          for (const held of [two, four]) b.step({ kind: 'released', hold: held, outcome: OK, unconfirmed: true })
          const lines = [one, three, four, two].map(
            (hold) => `s's hold ${names[began.indexOf(hold)]} (generation ${hold}), not confirmed given back`,
          )
          equal(over(b.step({ kind: 'stop', request: 1 })), [[1, lines]], `two that are ${what}`)
        }

      // An update that lands makes nothing anew, so it moves nothing
      const c = bench(kernel)
      const update = nothing
      const holds = { a: follows('a', { update }), b: follows('b', { update }) }
      const pair = of(c.start('s', define({ data: { a: 1, b: 1 }, holds, on: SET })), 'acquire').map(({ hold }) => hold)
      for (const hold of pair) acquired(c, hold)
      for (const [name, hold] of [
        ['b', pair[1]!],
        ['a', pair[0]!],
      ] as const) {
        const { operation } = only(c.event('s', set(name, 2)), 'update')
        c.step({ kind: 'updated', hold, operation, outcome: { ok: false, failure } })
        c.step({ kind: 'released', hold, outcome: OK })
      }
      equal(
        over(c.step({ kind: 'stop', request: 1 })),
        [[1, ['a', 'b'].map((name, at) => `s's hold ${name} (generation ${pair[at]}), not confirmed given back`)]],
        'the first to be held is first',
      )
    },
  },

  // holds: held.teardown-budget
  {
    name: 'a kernel says which stop and which drain waits for what is owed, and nothing once it is over',
    run: (kernel) => {
      const b = bench(kernel)
      const state = define({ run: { work: nothing }, holds: { h: thing } })
      const begin = (ref: string, owner: string) => {
        const started = b.step({ kind: 'start', ref, state, owner })
        const { hold } = only(started, 'acquire')
        acquired(b, hold)
        return [only(started, 'launch').work, hold] as const
      }
      const covered = (request: number, ids: readonly number[]) => {
        const awaited = kernel.awaited(b.config, request)
        const known = [...ids].sort((one, other) => one - other).filter((id) => awaited.includes(id))
        equal(awaited, known, 'each once, lowest first, and nothing else')
        return ids.map((id) => awaited.includes(id))
      }
      /** Whether that is all that one which no step has taken would wait for. */
      const would = (of: Covers, ids: readonly number[], what: string) =>
        equal(
          kernel.awaited(b.config, of),
          [...ids].sort((one, other) => one - other),
          what,
        )
      const old = begin('s', 'one')
      equal(covered(1, old), [false, false], 'nobody waits yet')
      would({ ref: 's' }, old, 'though one that is taken now would, for what runs')
      b.step({ kind: 'stop', ref: 's', request: 1 })
      would({ ref: 's' }, old, 'as for what ran where nothing does')
      const next = begin('s', 'two')
      const child = only(
        b.step({
          kind: 'start',
          ref: 'p',
          owner: 'two',
          state: define({ starts: { kid: { state: { run: { work: nothing } } } } }),
        }),
        'launch',
      ).work
      would({ ref: 's' }, next, 'what runs there is all that a stop of its address is for')
      would({ ref: 'p' }, [child], 'with what it started')
      would({ ref: 'p/kid' }, [], 'which is for no other to stop')
      would({ ref: 'q' }, [], 'nothing ran there')
      would({ owner: 'two' }, [...next, child], 'a drain is for its owner')
      would({ owner: 'three' }, [], 'and nothing is of another')
      would({}, [...old, ...next, child], 'and a stop of everything for all')
      b.step({ kind: 'stop', ref: 's', request: 2 })
      b.step({ kind: 'drain', owner: 'two', request: 3 })
      b.step({ kind: 'stop', request: 4 })
      const all = [...old, ...next, child]
      equal(covered(1, all), [true, true, false, false, false], 'a stop waits for the run it stopped')
      equal(covered(2, all), [false, false, true, true, false], 'and one of the next run for that')
      equal(covered(3, all), [false, false, true, true, true], 'a drain for all of its owner, what it started included')
      equal(covered(4, all), [true, true, true, true, true], 'a stop of everything for all of it')
      equal(
        covered(5, all),
        all.map(() => false),
        'and nobody else',
      )
      b.settle(old[0])
      equal(covered(1, all), [false, true, false, false, false], 'what has settled is waited for no more')
      b.step({ kind: 'released', hold: old[1], outcome: OK })
      equal(
        [covered(1, all), kernel.owed(b.config, old[1])],
        [all.map(() => false), undefined],
        'nor what was released',
      )

      // Whoever asks may use one token twice, and is told what either waits for
      const c = bench(kernel)
      const idle = define({ run: { work: nothing } })
      const works = ['s', 't', 'u'].map(
        (ref) => only(c.step({ kind: 'start', ref, state: idle, owner: 'one' }), 'launch').work,
      )
      c.settle(works[2]!)
      equal(kernel.awaited(c.config, 7), [], 'nothing is asked')
      equal(kernel.awaited(c.config, { ref: 'u' }), [], 'and one that runs and is owed nothing is no more than that')
      equal(kernel.awaited(c.config, {}), [works[0], works[1]], 'nor is it to a stop of everything')
      c.step({ kind: 'stop', ref: 't', request: 7 })
      c.step({ kind: 'stop', ref: 's', request: 7 })
      equal(kernel.awaited(c.config, 7), [works[0], works[1]], 'both')
      c.settle(works[0]!)
      equal(kernel.awaited(c.config, 7), [works[1]], 'and the other once one is over')
      c.settle(works[1]!)
      equal(kernel.awaited(c.config, 7), [], 'and nothing then')
      // Its owner is owed nothing though one of its states runs still, so a drain of it is over at once
      equal(of(c.step({ kind: 'drain', owner: 'one', request: 8 }), 'drained').length, 1, 'it is over')
      equal(kernel.awaited(c.config, 8), [], 'with nothing to wait for')

      // What failed to be acquired has nothing to give back
      const d = bench(kernel)
      const { hold } = only(d.step({ kind: 'start', ref: 's', state: define({ holds: { h: thing } }) }), 'acquire')
      equal(kernel.awaited(d.config, {}), [hold], 'it is waited for as it is acquired')
      d.step({ kind: 'acquired', hold, outcome: { ok: false, failure: { kind: 'failed', message: 'no' } } })
      equal(kernel.awaited(d.config, {}), [], 'and is not once that failed')
    },
  },
]
