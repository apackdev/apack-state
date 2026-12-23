// What work borrows, with another selected, the work cancelled or the state left at any moment. What each borrow has
// to end as is worked out again from what was published, in order, and never from what the host decided.
import { define, prepared, type HoldBinding, type Kernel } from '../contract/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { before, every, kind, when, type Model } from './kit.ts'
import type { World } from './world.ts'

interface Handle {
  value: unknown
  open: boolean
}
interface Loan {
  readonly wanted: unknown
  /** How much had been published when it was asked for. */
  readonly from: number
  readonly bound: HoldBinding
  called?: true
  ended?: string
}

const how = (error: unknown): string => String((error as { code?: unknown }).code)

/** What the outputs that left up to `end` say a slot is. */
const standing = (w: World, slot: number, end = w.left.length) =>
  w.left
    .slice(0, end)
    .flatMap(({ output }) => (output.kind === 'availability' && output.slot === slot ? [output] : []))
    .at(-1)

/**
 * How a borrow has to end, by what was published: by what it finds as it asks, or as the first turn after that which
 * decides it left things. Steps the store is durable past at once are published in one turn, and only the last counts.
 */
const due = (w: World, turns: readonly number[], { bound: { slot, revision }, from }: Loan): string => {
  for (const end of [from, ...turns.filter((end) => end > from)]) {
    const now = standing(w, slot, end)
    if (now === undefined) continue
    if (now.status === 'left') return 'HOLD_LEFT'
    if (now.revision !== revision) return 'HOLD_SUPERSEDED'
    if (now.status === 'failed') return 'HOLD_FAILED'
    if (now.status === 'ready') return 'gave'
  }
  return 'waits'
}

/** What is selected in turn, `X` being one that cannot be, with `u` where work is asked for. */
interface Script {
  readonly steps: string
  /** Whether the hold can be updated. Both are run where nothing is said. */
  readonly updates?: boolean
  /** Who refuses `X`. */
  readonly refuses?: 'selector' | 'adapter'
  /** Whether a selection is shown only once the store is durable past it. */
  readonly later?: true
}
const SCRIPTS: readonly Script[] = [
  { steps: 'uBA' },
  { steps: 'BAu' },
  { steps: 'uBu' },
  { steps: 'BuC', updates: true },
  { steps: 'uX', refuses: 'selector' },
  { steps: 'XuA', refuses: 'selector' },
  { steps: 'Xu', refuses: 'adapter' },
  { steps: 'uB', later: true },
  { steps: 'Bu', later: true },
]

/** One selection after another, of a hold that is replaced or updated, with work asked for between them. */
export const target: Model['run'] = async (kernel) => {
  let orders = 0
  for (const script of SCRIPTS)
    for (const updates of [false, true]) {
      if (script.updates === !updates) continue
      const { refuses, later: watermark = false } = script
      orders += await every(kernel, { watermark }, (w, schedule) => {
        const loans: Loan[] = []
        const turns: number[] = []
        w.leaving(() => void Promise.resolve().then(() => turns.push(w.left.length)))
        // Each writes a row, so what it changes is shown once the store is durable past it
        const to = (value: string) => () => {
          w.put('value', value)
          return { data: { value } }
        }
        const check = (value: unknown): void => {
          if (value === 'X') throw new Error('not this one')
        }
        const state = define({
          data: { value: 'A' },
          holds: {
            h: {
              from: ['value'],
              args: ({ value }) => {
                if (refuses === 'selector') check(value)
                return value
              },
              acquire: (value): Handle => {
                check(value)
                return { value, open: true }
              },
              ...(updates && {
                update: (held: unknown, value: unknown) => {
                  // An update that fails may have done some of what it was to do
                  ;(held as Handle).value = value
                  check(value)
                },
              }),
              release: (held) => void ((held as Handle).open = false),
            },
          },
          on: { A: to('A'), B: to('B'), C: to('C'), X: to('X') },
          answers: {
            USE: {
              prepare: (_args, { data }) => prepared({ wanted: data['value'] }),
              work: (input, { use }) => {
                const { wanted } = input as { wanted: unknown }
                const { borrows } = w.of('launch').find((launch) => launch.input === input)!
                const bound = kernel.binding(borrows!, 'h')!
                const loan: Loan = { wanted, from: w.left.length, bound }
                loans.push(loan)
                return use('h', (given) => {
                  const handle = given as Handle
                  loan.called = true
                  equal([handle.value, handle.open], [wanted, true], 'it is given what its input was chosen with')
                  const now = standing(w, bound.slot)
                  equal([now?.status, now?.revision], ['ready', bound.revision], 'and only while that is shown')
                }).then(
                  () => void (loan.ended = 'gave'),
                  (error: unknown) => void (loan.ended = how(error)),
                )
              },
              done: () => undefined,
            },
          },
        })
        w.start('s', state)
        let asks = 0
        schedule.does(
          'user',
          ...[...script.steps].map(
            (what) =>
              [
                what,
                () => {
                  if (what === 'u') w.ask('s', 'USE', `asker ${asks++}`)
                  else w.event('s', what)
                },
              ] as const,
          ),
        )
        return () => {
          equal(loans.length, asks, 'whatever was asked for ran')
          for (const loan of loans) {
            equal(loan.called === true, loan.ended === 'gave', 'it is called where it is granted, and nowhere else')
            equal(loan.ended, due(w, turns, loan), `what became of ${String(loan.wanted)}`)
          }
          ok(w.idle(), 'and nothing is owed')
        }
      })
    }
  return orders
}

/** One borrow that takes a while, with its state left and the system stopped at any moment of it. */
const left = (kernel: Kernel): Promise<number> =>
  every(kernel, {}, (w, schedule) => {
    let retirements = 0
    let using = false
    let ended: string | undefined
    let released = false
    let signal: { readonly aborted: boolean } | undefined
    let retiring: { readonly aborted: boolean } | undefined
    const state = define({
      initial: 'a',
      states: {
        a: {
          holds: {
            h: {
              acquire: (_input, scope) => {
                retiring = scope.retiring
                scope.retiring.addEventListener('abort', () => {
                  ok(!released, 'it is told to stop before it is released')
                  retirements++
                })
                return 'held'
              },
              release: (held) => {
                equal([held, using, retiring?.aborted], ['held', false, true], 'it is released once nobody uses it')
                released = true
              },
            },
          },
          run: {
            work: (_input, { use }) =>
              use('h', async (held, scope) => {
                equal(
                  [held, released, w.read('s')?.at],
                  ['held', false, 'a'],
                  'it is given what is held, and only then',
                )
                using = true
                signal = scope.signal
                const value = await schedule.work('the borrower is done', 'read')
                using = false
                return value
              }).then(
                (value) => {
                  ok(!released, 'what was borrowed is still there as the work hears that it is given back')
                  ended = value
                },
                (error: unknown) => void (ended = how(error)),
              ),
          },
          on: { LEAVE: () => ({ at: 'b' }) },
        },
        b: {},
      },
    })
    w.start('s', state)
    schedule.does('user', ['leaves', () => w.event('s', 'LEAVE')], ['stops', () => w.send({ kind: 'stop' })])
    w.always(() => {
      if (!using) return
      ok(!w.idle(), 'the system is not idle while something is borrowed')
      equal(w.of('stopped'), [], 'nor has a stop finished')
      const gone = w.read('s')?.at !== 'a'
      equal([signal?.aborted, retiring?.aborted], [gone, gone], 'both are told as soon as the state is seen to be left')
    })
    return () => {
      ok(!using, 'whatever was borrowed was given back')
      // Work that was skipped never asked
      if (signal !== undefined) equal(ended, 'read', 'a borrow that began gives what it read, whatever happened since')
      else ok(ended === undefined || ended === 'WORK_DROPPED', `one that did not is refused: ${ended}`)
      equal([retirements, released], retiring ? [1, true] : [0, false], 'it is told once, and released once')
      equal([w.of('stopped').length, w.idle()], [1, true], 'the stop finishes, and nothing is owed')
    }
  })

/** One borrow of what is replaced at any moment, by work that goes on whatever is selected. */
const replaced = (kernel: Kernel): Promise<number> =>
  every(kernel, {}, (w, schedule) => {
    const log: string[] = []
    let borrowed: { readonly aborted: boolean } | undefined
    let using = false
    let ended: string | undefined
    const state = define({
      data: { key: 'A' },
      holds: {
        h: {
          from: ['key'],
          args: ({ key }) => key,
          acquire: (key) => (log.push(`acquire ${String(key)}`), key),
          release: (held) => {
            ok(!using, 'nothing is released while it is used')
            log.push(`release ${String(held)}`)
          },
        },
      },
      run: {
        work: (_input, { signal, use }) =>
          use('h', async (held, scope) => {
            equal([held, signal.aborted], ['A', false], 'it is given what its input was chosen with')
            borrowed = scope.signal
            using = true
            const value = await schedule.work('the borrower is done', 'read')
            using = false
            return value
          }).then(
            (value) => void (ended = value),
            (error: unknown) => void (ended = how(error)),
          ),
      },
      on: { SELECT: () => ({ data: { key: 'B' } }) },
    })
    w.start('s', state)
    schedule.does('user', ['selects', () => w.event('s', 'SELECT')])
    w.always(() => {
      if (using)
        equal(borrowed?.aborted, w.read('s')?.data['key'] === 'B', 'it is told once another is seen to be selected')
    })
    return () => {
      equal(ended, borrowed ? 'read' : 'HOLD_SUPERSEDED', 'what began is waited for, and nothing else begins')
      equal(log.at(-1), 'acquire B', 'the next is acquired')
      equal(log.includes('release A'), log.includes('acquire A'), 'once the one before is given back')
      ok(w.idle(), 'with nothing owed')
    }
  })

/** One held inside another, borrowed and perhaps updated as its state is left, with the other let go behind it. */
const ordered = (kernel: Kernel, updates: boolean): Promise<number> =>
  every(kernel, {}, (w, schedule) => {
    // What a release throws is only that it failed, so what it finds is looked at in the end
    const given: string[] = []
    let using = false
    let changing = false
    const hold = (name: string) => ({
      acquire: () => name,
      release: () => void given.push(using || changing ? `${name} too early` : name),
    })
    const state = define({
      data: { key: 'A' },
      holds: { outer: hold('outer') },
      initial: 'in',
      states: {
        in: {
          holds: {
            inner: {
              ...hold('inner'),
              from: ['key'],
              args: ({ key }) => key,
              update: async () => {
                changing = true
                await schedule.work('the update is done', undefined)
                changing = false
              },
            },
          },
          run: {
            work: (_input, { use }) =>
              use('inner', async () => {
                using = true
                // With an update as well, there are too many orders for the state to be left at any moment
                if (updates) {
                  w.event('s', 'SELECT')
                  w.send({ kind: 'stop' })
                }
                await schedule.work('the borrower is done', undefined)
                using = false
              }).then(undefined, (error: unknown) => ok(how(error) !== 'undefined', 'it is refused with a code')),
          },
        },
      },
      on: { SELECT: () => ({ data: { key: 'B' } }) },
    })
    w.start('s', state)
    if (!updates) schedule.does('user', ['stops', () => w.send({ kind: 'stop' })])
    return () => {
      ok(!using && !changing, 'whatever was begun is over')
      equal(given.length, w.of('release').length, 'each is given back once')
      ok(!given.includes('inner too early'), 'the inner one is not given back while it is used or updated')
      const outer = w.of('acquire').find(({ input }) => input === undefined)?.hold
      const held = when(w, (input) => input.kind === 'acquired' && input.hold === outer)
      // One still being acquired as its state is left is given back as it lands
      if (before(held, when(w, kind('stop')))) ok(!given.includes('outer too early'), 'nor is the one around it')
      equal([w.of('stopped').length, w.idle()], [1, true], 'the stop finishes, and nothing is owed')
    }
  })

/** Two that borrow one thing at once, of which one is cancelled at any moment. */
const beside = (kernel: Kernel): Promise<number> =>
  every(kernel, {}, (w, schedule) => {
    const signals = new Map<string, { readonly aborted: boolean }>()
    const ended = new Map<string, string>()
    let gone = false
    let calledAfter = false
    const state = define({
      holds: { h: { acquire: () => 'held', release: () => undefined } },
      answers: {
        USE: {
          work: (args, { use }) => {
            const { who } = args as { who: string }
            return use('h', (_held, { signal }) => {
              signals.set(who, signal)
              if (who === 'one' && gone) calledAfter = true
              return schedule.work(`${who} is done`, 'read')
            }).then(
              (value) => void ended.set(who, value),
              (error: unknown) => void ended.set(who, how(error)),
            )
          },
          done: () => 'answered',
        },
      },
    })
    w.start('s', state)
    w.ask('s', 'USE', 'one', { who: 'one' })
    w.ask('s', 'USE', 'two', { who: 'two' })
    schedule.does('user', [
      'gives one up',
      () => {
        gone = true
        w.send({ kind: 'asker-gone', from: 'one' })
      },
    ])
    w.always(() => {
      if (gone && signals.has('one') && !ended.has('one'))
        ok(signals.get('one')?.aborted, 'the one that was given up is told')
      ok(signals.get('two')?.aborted !== true || ended.has('two'), 'and the one beside it is not')
    })
    return () => {
      ok(!calledAfter, 'nothing is lent to work that was given up')
      if (signals.has('one')) equal(ended.get('one'), 'read', 'one that had begun is waited for')
      else ok(!ended.has('one') || ended.get('one') === 'WORK_DROPPED', 'one that had not is refused')
      equal([ended.get('two'), w.ends.get('two')], ['read', [{ ok: true, value: 'answered' }]], 'the other goes on')
      equal(w.of('release'), [], 'and what they borrow stays')
      ok(w.idle(), 'with nothing owed')
    }
  })

/** Work that borrows each of two things while it asks for the other, with each ready at any moment. */
const crossed = (kernel: Kernel): Promise<number> =>
  every(kernel, {}, (w, schedule) => {
    const ends: string[] = []
    let open = 0
    const state = define({
      holds: {
        a: { acquire: () => 'a', release: () => undefined },
        b: { acquire: () => 'b', release: () => undefined },
      },
      run: {
        work: (_input, { use }) => {
          const both = (first: string, second: string) =>
            use(first, async (held) => {
              equal(held, first, 'it is given the first')
              open++
              await use(second, (inner) => equal(inner, second, 'and the second')).then(
                () => void ends.push('both'),
                (error: unknown) => void ends.push(how(error)),
              )
              open--
            }).then(
              () => undefined,
              (error: unknown) => void ends.push(how(error)),
            )
          return Promise.all([both('a', 'b'), both('b', 'a')])
        },
      },
    })
    w.start('s', state)
    schedule.does('user', ['waits', () => undefined])
    return () => {
      // It never waits for one while it has the other: each of the two is lent both, or is refused one
      equal(ends.length, 2, 'each of them ends')
      ok(
        ends.every((end) => end === 'both' || end === 'HOLD_BUSY'),
        ends.join(),
      )
      equal(open, 0, 'and gives back what it had')
      ok(w.idle(), 'and the work with them')
    }
  })

export const lifetime: Model['run'] = async (kernel) =>
  (await left(kernel)) +
  (await replaced(kernel)) +
  (await ordered(kernel, false)) +
  (await ordered(kernel, true)) +
  (await beside(kernel)) +
  (await crossed(kernel))
