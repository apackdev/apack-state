// Teardown with its time running out at any moment: before what it bounds has begun, as that ends, and after. Whatever
// was called ends in every order here, so each also says what becomes of an end that comes too late.
import { define, type Kernel } from '../contract/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { before, every, kind, type Model, when } from './kit.ts'
import type { World } from './world.ts'

/** What an adapter was asked for, which it takes any time to do, and whether anybody uses what it gave. */
interface Adapter {
  /** The holds that have a handle now, by the number each was made with. */
  readonly open: Set<number>
  readonly made: () => number
  readonly given: readonly string[]
  /** What it was asked to do that it should not have been. */
  readonly wrong: readonly string[]
  readonly using: Map<number, number>
}

const adapter = (): Adapter & { make: () => number; give: (id: number, name: string) => void } => {
  let made = 0
  const open = new Set<number>()
  const given: string[] = []
  const wrong: string[] = []
  const using = new Map<number, number>()
  return {
    open,
    given,
    wrong,
    using,
    made: () => made,
    make: () => {
      open.add(++made)
      return made
    },
    give: (id, name) => {
      given.push(name)
      // What a release throws is only that it failed, so what it finds is looked at in the end
      if (!open.delete(id)) wrong.push(`${name} was given back twice`)
      if (using.get(id)) wrong.push(`${name} was given back while it is used`)
    },
  }
}

const GAVE_UP = /gave up on (?!a borrow)/

/** What holds in every order once all of it has ended, whatever was given up on before it had. */
const atRest = (w: World, a: Adapter, lists: readonly (readonly string[] | undefined)[], covers = lists): void => {
  equal(a.wrong, [], 'nothing is given back twice, or while it is used')
  equal([...a.open], [], 'and all of it is given back')
  equal(a.given.length, a.made(), 'once')
  ok(
    lists.every((list) => list !== undefined),
    'every wait is over',
  )
  equal(w.faults, [], 'and nothing broke')
  const said = w.defects.filter((defect) => GAVE_UP.test(defect))
  equal(new Set(said).size, said.length, 'what was given up on is said once')
  for (const list of covers)
    equal(list!.length, said.length, `and is listed by whoever waited for it: ${said.join('; ')}`)
}

/** One hold that takes a while both ways, stopped twice, of which the second leaves less time. */
const overlapping = (kernel: Kernel, first: 'stop' | 'drain'): Promise<number> =>
  every(kernel, { teardown: { timeoutMs: 10, borrowGraceMs: 5 } }, (w, schedule) => {
    const a = adapter()
    const lists: (readonly string[] | undefined)[] = [undefined, undefined]
    const began: number[] = []
    const over: number[] = []
    const wait = (n: number, ended: Promise<readonly string[]>) => {
      began[n] = schedule.clock.now()
      void ended.then((list) => {
        equal(lists[n], undefined, 'it is over once')
        lists[n] = list
        over[n] = schedule.clock.now()
      })
    }
    w.start(
      's',
      define({
        holds: {
          h: {
            acquire: () => schedule.work('it is made', undefined).then(a.make),
            release: (id) => schedule.work('it is given back', undefined).then(() => a.give(id as number, 'h')),
          },
        },
      }),
      undefined,
      'me',
    )
    schedule.does(
      'user',
      ['waits for it', () => wait(0, first === 'stop' ? w.stop('s') : w.drain('me'))],
      ['has less time', () => wait(1, w.stop(undefined, { withinMs: 4 }))],
    )
    return () => {
      // The second finds nothing to wait for where all of it was over by then, and lists nothing
      const late = w.defects.length > 0 && over[0]! <= began[1]! && lists[1]!.length === 0
      atRest(w, a, lists, late ? [lists[0]] : lists)
      ok(over[0]! - began[0]! <= 10, `the first took ${over[0]! - began[0]!} ms`)
      ok(over[1]! - began[1]! <= 4, `the second took ${over[1]! - began[1]!} ms`)
      ok(w.idle(), 'nothing is owed')
    }
  })

/** One hold borrowed, perhaps updated or inside another, and left as the system stops or closes. */
const ordered = (kernel: Kernel, updates: boolean, closes: boolean): Promise<number> =>
  // One that is stopped has its borrower reported as its time runs out, so that there is one timer to order
  every(kernel, { teardown: { timeoutMs: 10, borrowGraceMs: closes ? 5 : 10 }, lateTimers: false }, (w, schedule) => {
    const a = adapter()
    const names = new Map<number, string>()
    let list: readonly string[] | undefined
    let settled = false
    let early = false
    const hold = (name: string) => ({
      acquire: () => {
        const id = a.make()
        names.set(id, name)
        return id
      },
      release: (id: unknown) => {
        if (name === 'outer' && [...a.using.values()].some((by) => by > 0)) early = true
        a.give(id as number, name)
      },
    })
    const use = (id: number, by: number): void => void a.using.set(id, (a.using.get(id) ?? 0) + by)
    w.start(
      's',
      define({
        data: { key: 'A' },
        // With both, there are too many orders to run
        holds: updates && !closes ? {} : { outer: hold('outer') },
        initial: 'in',
        states: {
          in: {
            holds: {
              inner: {
                ...hold('inner'),
                from: ['key'],
                args: ({ key }) => key,
                update: async (id: unknown) => {
                  use(id as number, 1)
                  await schedule.work('the update is done', undefined)
                  use(id as number, -1)
                },
              },
            },
            run: {
              work: (_input, scope) =>
                scope.use('inner', async (id) => {
                  use(id as number, 1)
                  if (updates) w.event('s', 'SELECT')
                  if (closes) w.close('over')
                  else void w.stop('s').then((lines: readonly string[]) => (list = lines))
                  void w.settled().then(() => (settled = true))
                  await schedule.work('the borrower is done', undefined)
                  use(id as number, -1)
                }),
            },
          },
        },
        on: { SELECT: () => ({ data: { key: 'B' } }) },
      }),
    )
    return () => {
      equal(
        [a.wrong, [...a.open], a.given.length],
        [[], [], a.made()],
        'each is given back once, and none while it is used',
      )
      equal([settled, w.faults], [true, []], 'nothing is waited for any longer')
      const said = w.defects.filter((defect) => GAVE_UP.test(defect))
      if (!closes) equal(list?.length, said.length, `what was given up on is listed: ${said.join('; ')}`)
      // One still being acquired as its state is left is given back as it lands, and a close orders nothing
      const outer = w.of('acquire').find(({ input }) => input === undefined)?.hold
      const held = when(w, (input) => input.kind === 'acquired' && input.hold === outer)
      if (!closes && before(held, when(w, kind('stop'))))
        ok(
          !early || said.some((defect) => defect.includes('hold inner')),
          'what is behind one in use waits until its time',
        )
    }
  })

/** What is replaced and what replaces it, with the time of the state it is of running out. */
const replaced = (kernel: Kernel, updates: boolean): Promise<number> =>
  every(kernel, { teardown: { timeoutMs: 10, borrowGraceMs: 5 }, lateTimers: false }, (w, schedule) => {
    const a = adapter()
    let list: readonly string[] | undefined
    const starts: string[] = []
    w.start(
      's',
      define({
        data: { key: 'A' },
        holds: {
          h: {
            from: ['key'],
            args: ({ key }) => key,
            acquire: (key) => {
              starts.push(`${String(key)} with ${a.open.size} open`)
              return a.make()
            },
            ...(updates && {
              update: async (id: unknown) => {
                a.using.set(id as number, 1)
                await schedule.work('the update is done', undefined)
                a.using.delete(id as number)
              },
            }),
            release: (id) => schedule.work('it is given back', undefined).then(() => a.give(id as number, 'h')),
          },
        },
        on: { B: () => ({ data: { key: 'B' } }) },
      }),
    )
    schedule.does(
      'user',
      ['selects another', () => w.event('s', 'B')],
      ['stops', () => void w.stop('s').then((lines: readonly string[]) => (list = lines))],
    )
    return () => {
      equal(
        starts.filter((start) => !start.endsWith('with 0 open')),
        [],
        'nothing is acquired before what it replaces is known to be gone',
      )
      equal([a.wrong, [...a.open], a.given.length], [[], [], a.made()], 'each is given back once')
      const said = w.defects.filter((defect) => GAVE_UP.test(defect))
      ok(said.length <= 1, 'the state goes on without what it could not get back, so there is one at most')
      equal(list?.length, said.length, `and the stop that left it lists it: ${said.join('; ')}`)
      ok(w.idle(), 'nothing is owed')
    }
  })

export const outOfTime: Model['run'] = async (kernel) =>
  (await overlapping(kernel, 'stop')) +
  (await overlapping(kernel, 'drain')) +
  (await ordered(kernel, false, false)) +
  (await ordered(kernel, true, false)) +
  (await ordered(kernel, false, true)) +
  (await ordered(kernel, true, true)) +
  (await replaced(kernel, false)) +
  (await replaced(kernel, true))
