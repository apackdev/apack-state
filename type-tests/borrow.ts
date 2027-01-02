// What work may borrow is what its shape says is held, on the path of the state that declares it, and nothing else
// may borrow. Nothing here runs.
import type { BorrowError, BorrowScope, Hold, WorkScope } from '../contract/index.ts'
import { state, type Each, type InferShape, type Work } from '../door/index.ts'

interface Session {
  stage(paths: readonly string[], signal?: { readonly aborted: boolean }): Promise<number>
  close(): Promise<void>
}
interface Watcher {
  sync(paths: readonly string[]): void
  close(): void
}
/** An adapter gives more than its interface says. */
declare class RealSession implements Session {
  stage(paths: readonly string[]): Promise<number>
  close(): Promise<void>
  private secret: string
}
declare const open: (id: string) => Promise<RealSession>
declare const watch: () => Watcher
const watcher = { acquire: watch, release: (held: Watcher) => held.close() }

/** A table written as an interface is one like any other. */
interface OwnerHolds {
  readonly session: Session
}
type Child = { data: { at: number }; holds: { watcher: Watcher }; calls: { sync: 'single' } }
type Sibling = { holds: { watcher: string } }
type Lone = { holds: { own: Watcher } }
type Owner = {
  data: { id: string; ids: string[] }
  holds: OwnerHolds
  initial: 'open'
  states: { open: Child; other: Sibling }
  calls: { one: 'single'; keyed: { each: string }; many: { many: number } }
  loads: { status: 'single'; files: 'each' }
}
type OwnerAsks = {
  Stage: { args: { paths: string[] }; answer: number }
  Plain: { args: { paths: string[] }; answer: number }
  Checked: { args: { paths: string[] }; answer: number }
}

// holds: held.borrow-scope
export const owner = state<Owner, never, OwnerAsks>()({
  data: { id: 'a', ids: [] },
  initial: 'open',
  holds: (hold) => ({
    session: hold({
      from: ['id'],
      args: ({ id }) => id,
      acquire: open,
      release: (session) => session.close(),
    }),
    // A hold no shape names is held, and has no name to be borrowed by
    unlisted: hold(watcher),
    short: hold((_data, scope) => {
      // @ts-expect-error a short hold borrows nothing
      void scope.use
      return () => {}
    }),
  }),
  write: (write) => write({ work: (_input, { use }) => use('session', (session) => session.stage([])), done() {} }),
  run: (run) =>
    run({
      work: async (_input, { use }) => {
        const staged = await use('session', async (session, { signal }) => {
          signal.addEventListener('abort', () => {}, { once: true })
          return session.stage(['x'], signal)
        })
        staged satisfies number
        const plain = await use('session', () => 'text')
        plain satisfies string
        // @ts-expect-error what is held is what the shape says it is, and not what its adapter gives
        await use('session', (session) => session.secret)
        // @ts-expect-error a borrow is handed no more than a signal
        await use('session', (_session, scope) => scope.report)
        // @ts-expect-error a borrow cannot be had without a callback
        await use('session')
        // @ts-expect-error a hold the shape does not name is none to borrow
        await use('unlisted', () => 1)
        // @ts-expect-error nor is a short one
        await use('short', () => 1)
        // @ts-expect-error nor what a state inside it holds, though that is active
        await use('watcher', () => 1)
        // @ts-expect-error nor what nothing holds
        await use('missing', () => 1)
      },
      done: (_outcome, scope) => {
        // @ts-expect-error a step borrows nothing
        void scope.use
      },
    }),
  answers: (answer) => ({
    Stage: answer({
      prepare: ({ paths }, scope) => {
        // @ts-expect-error nor does what prepares an answer
        void scope.use
        return paths
      },
      work: (paths, { use }) => use('session', (session) => session.stage(paths)),
    }),
    Plain: answer({ work: ({ paths }, { use }) => use('session', (session) => session.stage(paths)) }),
    Checked: answer({
      work: ({ paths }, { use }) => use('session', (session) => session.stage(paths)),
      done: (outcome) => (outcome.ok ? outcome.value : 0),
    }),
  }),
  calls: ({ single, each, many }) => ({
    one: single({ work: (_input, { use }) => use('session', (session) => session.stage([])) }),
    keyed: each({ work: (path, { use }) => use('session', (session) => session.stage([path])) }),
    many: many({ args: (n) => [`${n}`], work: (paths, { use }) => use('session', (session) => session.stage(paths)) }),
  }),
  loads: (load) => ({
    status: load({
      from: ['id'],
      args: ({ id }) => ({ id }),
      work: ({ id }, { use }) => use('session', (session) => session.stage([id])),
      done: (outcome) => void (outcome.ok && (outcome.value satisfies number)),
    }),
    files: load({
      each: 'ids',
      work: (_input, { use }) => use('session', (session) => session.stage([])),
      done() {},
    }),
  }),
  states: {
    open: {
      data: { at: 0 },
      holds: (hold) => ({
        watcher: hold({
          args: ({ id, at }) => [id, at],
          acquire: (_input, scope) => {
            // @ts-expect-error what is held borrows nothing as it is acquired
            void scope.use
            return watch()
          },
          acquired: (scope) => {
            // @ts-expect-error nor in a step it runs
            void scope.use
          },
          release: (held) => held.close(),
        }),
      }),
      calls: ({ single }) => ({
        sync: single({
          work: async (_input, { use }) => {
            // Work of a state inside another borrows what both hold
            await use('session', (session) => session.stage([]))
            await use('watcher', (held) => held.sync([]))
          },
        }),
      }),
    },
    // A state beside it may hold another thing by the same name
    other: {
      holds: (hold) => ({ watcher: hold({ acquire: () => 'text', release: () => {} }) }),
      run: (run) => run({ work: (_input, { use }) => use('watcher', (held) => held.length) }),
    },
  },
})

type Starter = {
  data: { keys: string[] }
  holds: { session: Session }
  starts: { one: typeof owner; lone: Each<typeof lone> }
}
export const lone = state<Lone>()({
  holds: (hold) => ({ own: hold(watcher) }),
  run: (run) =>
    run({
      work: async (_input, { use }) => {
        await use('own', (held) => held.sync([]))
        // @ts-expect-error what starts a state lends it nothing
        await use('session', () => 1)
      },
    }),
})
export const starter = state<Starter>()({
  data: { keys: [] },
  starts: (start) => ({ one: start({ state: owner }), lone: start({ each: 'keys', state: lone }) }),
  holds: (hold) => ({ session: hold({ acquire: () => open('a'), release: (session) => session.close() }) }),
  run: (run) =>
    run({
      work: async (_input, { use }) => {
        await use('session', (session) => session.stage([]))
        // @ts-expect-error nor does what it starts lend anything back
        await use('own', () => 1)
      },
    }),
})

type Simple = { holds: { session: Session } }
const simple = state<Simple>()

// holds: held.borrow-scope
export const declared = [
  // @ts-expect-error what a shape names is held
  simple({}),
  // @ts-expect-error by its name
  simple({ holds: (hold) => ({ other: hold(watcher) }) }),
  // @ts-expect-error as what the shape says it is
  simple({ holds: (hold) => ({ session: hold(watcher) }) }),
  // @ts-expect-error and in full, since a short hold has nothing to lend
  simple({ holds: (hold) => ({ session: hold(() => () => {}) }) }),
  simple({ holds: (hold) => ({ session: hold({ acquire: () => open('a'), release: (held) => held.close() }) }) }),
]

type Shadowing = { holds: { session: Session }; initial: 'inner'; states: { inner: { data: { n: number } } } }
type Twice = { initial: 'inner'; states: { inner: { holds: { session: Session } } } }
type Both = { holds: { session: Session }; initial: 'inner'; states: { inner: { holds: { session: Session } } } }
const session = { acquire: () => open('a'), release: (held: RealSession) => held.close() }
// holds: held.borrow-scope
export const once = [
  state<Shadowing>()({
    holds: (hold) => ({ session: hold(session) }),
    initial: 'inner',
    states: {
      inner: {
        data: { n: 0 },
        // @ts-expect-error a state above holds that name
        holds: (hold) => ({ session: hold(session) }),
      },
    },
  }),
  state<Twice>()({
    // @ts-expect-error a state inside it holds that name
    holds: (hold) => ({ session: hold(() => () => {}) }),
    initial: 'inner',
    states: { inner: { holds: (hold) => ({ session: hold(session) }) } },
  }),
  state<Both>()({
    // @ts-expect-error a shape that names it twice on one path is no state's
    holds: (hold) => ({ session: hold(session) }),
    initial: 'inner',
    states: {
      inner: {
        // @ts-expect-error from either end
        holds: (hold) => ({ session: hold(session) }),
      },
    },
  }),
]

// A shape read from a specification keeps what it lends, at every depth
type Inferred = InferShape<{
  data: { id: string }
  holds: { session: Session }
  initial: 'inner'
  states: { inner: { data: {}; holds: { watcher: Watcher } } }
}>
// holds: held.borrow-scope
export const inferred = state<Inferred>()({
  data: { id: 'a' },
  initial: 'inner',
  holds: (hold) => ({ session: hold(session) }),
  states: {
    inner: {
      holds: (hold) => ({ watcher: hold(watcher) }),
      run: (run) =>
        run({
          work: async (_input, { use }) => {
            await use('session', (held) => held.stage([]))
            await use('watcher', (held) => held.sync([]))
            // @ts-expect-error and nothing else
            await use('id', () => 1)
          },
        }),
    },
  },
})

// Work written on its own says what it borrows, and is work of any state that lends that
const stages: Work<undefined, number, never, never, { session: Session }> = (_input, { use }) =>
  use('session', (held) => held.stage([]))
const mistaken: Work<undefined, number, never, never, { session: string }> = (_input, { use }) =>
  use('session', (held) => held.length)
type Bare = { data: { n: number } }
const bare = { data: { n: 0 } }
const nothing: Work<undefined, number> = () => 1
// holds: held.borrow-scope
export const apart = [
  simple({ holds: (hold) => ({ session: hold(session) }), run: (run) => run({ work: stages }) }),
  simple({ holds: (hold) => ({ session: hold(session) }), run: (run) => run({ work: nothing }) }),
  // @ts-expect-error the state lends another thing under that name
  simple({ holds: (hold) => ({ session: hold(session) }), run: (run) => run({ work: mistaken }) }),
  state<Bare>()({ ...bare, run: (run) => run({ work: nothing }) }),
  // @ts-expect-error and this one lends nothing
  state<Bare>()({ ...bare, run: (run) => run({ work: stages }) }),
  state<Bare>()({
    ...bare,
    holds: (hold) => ({ session: hold(session) }),
    // @ts-expect-error what no shape names is not lent, whatever is held
    run: (run) => run({ work: (_input, { use }) => use('session', () => 1) }),
  }),
]

// A kernel is handed work whose handles nothing says the type of
// holds: held.borrow-scope
export const raw = (scope: WorkScope): PromiseLike<number> =>
  scope.use('session', async (held, { signal }) => {
    // @ts-expect-error a handle is unknown until it is said what it is
    void held.stage
    const stop = () => {}
    signal.addEventListener('abort', stop, { once: true })
    signal.removeEventListener('abort', stop)
    return (held as Session).stage([])
  })
export const privately: Hold = { acquire: () => {}, release: () => {}, private: true }
export const why = (error: BorrowError): string => (error.code === 'HOLD_FAILED' ? `${error.phase}` : error.code)
// @ts-expect-error a refusal says why with one of its codes
export const unknownWhy = (error: BorrowError): boolean => error.code === 'HOLD_GONE'

type Item = { holds: { item: number } }
// What a borrow gives is what its callback's promise settles with, for a callback of any result too
// holds: work.result-is-awaited
export const flattened = state<Item>()({
  holds: (hold) => ({ item: hold({ acquire: () => 4, release: () => {} }) }),
  run: (run) =>
    run({
      work: async (_input, { use }) => {
        const withItem = <T>(read: (item: number) => T) => use('item', read)
        const next = await withItem(async (item) => item + 1).then((value) => value + 1)
        next satisfies number
        const generic = <T>(read: (item: number) => T): Promise<Awaited<T>> => use('item', read)
        await generic(() => 'text').then((value) => value.length)
        // @ts-expect-error it is a number by then, and no promise of one
        return withItem(async (item) => item + 1).then((value) => value.then((n) => n * 2))
      },
    }),
})

// What stands in for `use`, to time it or in a test, hands on the promise it is given
type Lent = Parameters<Work<undefined, unknown, never, never, { item: number }>>[1]
declare const lent: Omit<Lent, 'use'>
declare const scope: BorrowScope
export const timed = (given: Lent, took: () => void): Lent => ({
  ...given,
  use: (name, callback) => given.use(name, callback).finally(took),
})
export const fake: Lent = {
  ...lent,
  use: (_name, callback) => Promise.resolve(callback(4 as never, scope)),
}
// @ts-expect-error an `async` one is typed as a promise of what the callback returned, which may be a promise
export const asynchronous: Lent['use'] = async (_name, callback) => await callback(4 as never, scope)
