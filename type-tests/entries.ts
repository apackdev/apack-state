// What a state starts, follows and loads, declared against its data, and the `reload` every step is given, each
// refusal under the `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import { state, defineNet } from '../door/index.ts'

type Board = {
  data: { keys: string[]; page: number; title: string; rows: string[]; counts: number[]; byId: Record<string, string> }
}
const board = state<Board>()
const data = { keys: [], page: 0, title: '', rows: [], counts: [], byId: {} }
const quiet = state<{ data: { n: number } }>()({ data: { n: 0 } })
declare const some: boolean

// What it is asked from is fields the state has, however the list of them is written
// holds: reconcile.entries-typed
export const askedFrom = [
  board({
    data,
    starts: (start) => ({ kid: start({ from: ['page'] as const, state: quiet }) }),
    follows: (follow) => ({
      rows: follow({ from: ['page'], args: (data) => data.page, feature: 'f', view: 'v', updated: () => {} }),
      fixed: follow({ from: ['page'] as const, args: (data) => data.page, feature: 'f', view: 'v', updated: () => {} }),
    }),
    loads: (load) => ({
      read: load({ from: ['page'], args: (data) => data.page, work: (page: number) => page, done: () => {} }),
      fixed: load({ from: ['page'] as const, args: (data) => data.page, work: (page: number) => page, done: () => {} }),
    }),
  }),
  board({
    data,
    follows: (follow) => ({
      // @ts-expect-error a view is followed from fields the state has
      rows: follow({ from: ['nope'], feature: 'f', view: 'v', updated: () => {} }),
    }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error and a read is read from them
      read: load({ from: ['nope'], work: () => 1, done: () => {} }),
    }),
  }),
  board({
    data,
    // @ts-expect-error written as a list that cannot be changed, the names are held to them all the same
    starts: (start) => ({ kid: start({ from: ['nope'] as const, state: quiet }) }),
  }),
]

// One for each key is declared by an `each` that names a field holding them, a list of text or a table, or is not
// there: whether an entry is one of many cannot go by a value
// holds: reconcile.entries-typed
export const each = [
  board({
    data,
    starts: (start) => ({
      kid: start({ each: 'keys', state: quiet }),
      byId: start({ each: 'byId', state: quiet }),
      one: start({ each: undefined, state: quiet }),
    }),
    follows: (follow) => ({
      rows: follow({ each: 'keys', feature: 'f', view: 'v', updated: () => {} }),
      byId: follow({ each: 'byId', feature: 'f', view: 'v', updated: () => {} }),
      one: follow({ each: undefined, feature: 'f', view: 'v', updated: () => {} }),
    }),
    loads: (load) => ({
      read: load({ each: 'keys', work: () => 1, done: () => {} }),
      byId: load({ each: 'byId', work: () => 1, done: () => {} }),
      one: load({ each: undefined, work: () => 1, done: () => {} }),
    }),
  }),
  board({
    data,
    // @ts-expect-error a title is no list, so it cannot say which there are
    starts: (start) => ({ kid: start({ each: 'title', state: quiet }) }),
  }),
  board({
    data,
    // @ts-expect-error nor is a number
    starts: (start) => ({ kid: start({ each: 'page', state: quiet }) }),
  }),
  board({
    data,
    // @ts-expect-error nor a list of anything but text
    starts: (start) => ({ kid: start({ each: 'counts', state: quiet }) }),
  }),
  board({
    data,
    // @ts-expect-error nor a function: the field is named
    starts: (start) => ({ kid: start({ each: (data: Board['data']) => data.keys, state: quiet }) }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error a read's `each` names a list of text too
      read: load({ each: 'counts', work: () => 1, done: () => {} }),
    }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error and a field the state has
      read: load({ each: 'nope', work: () => 1, done: () => {} }),
    }),
  }),
  board({
    data,
    follows: (follow) => ({
      // @ts-expect-error for a view
      rows: follow({ each: 'title', feature: 'f', view: 'v', updated: () => {} }),
    }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error and for a read
      read: load({ each: 'title', work: () => 1, done: () => {} }),
    }),
  }),
  board({
    data,
    // @ts-expect-error one that may or may not be there is not a start
    starts: (start) => ({ kid: start({ each: some ? 'keys' : undefined, state: quiet }) }),
  }),
  board({
    data,
    follows: (follow) => ({
      // @ts-expect-error nor a view
      rows: follow({ each: some ? 'keys' : undefined, feature: 'f', view: 'v', updated: () => {} }),
    }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error nor a read
      read: load({ each: some ? 'keys' : undefined, work: () => 1, done: () => {} }),
    }),
  }),
]

// One for each key is handed its key, as text, first, whether the field holds a list of them or a table
// holds: reconcile.entries-typed
export const keyed = [
  board({
    data,
    starts: (start) => ({
      kid: start({ each: 'byId', args: (key, data) => (data.byId[key] === undefined ? null : {}), state: quiet }),
    }),
    follows: (follow) => ({
      rows: follow({ each: 'byId', args: (key) => key.toUpperCase(), feature: 'f', view: 'v', updated: () => {} }),
    }),
    loads: (load) => ({
      read: load({ each: 'byId', args: (key) => key.toUpperCase(), work: (key: string) => key, done: () => {} }),
    }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error a key of a table is text as well
      read: load({ each: 'byId', args: (key) => key * 2, work: (n: number) => n, done: () => {} }),
    }),
  }),
  board({
    data,
    starts: (start) => ({
      kid: start({ each: 'keys', args: (key, _data) => (key.length > 0 ? {} : null), state: quiet }),
    }),
    follows: (follow) => ({
      rows: follow({
        each: 'keys',
        args: (key) => key.toUpperCase(),
        feature: 'f',
        view: 'v',
        updated: () => {},
      }),
    }),
    loads: (load) => ({
      read: load({
        each: 'keys',
        args: (key) => key.toUpperCase(),
        work: (key: string) => key,
        done: () => {},
      }),
    }),
  }),
  board({
    data,
    follows: (follow) => ({
      rows: follow({
        each: 'keys',
        // @ts-expect-error a key is text, and no number
        args: (key) => key * 2,
        feature: 'f',
        view: 'v',
        updated: () => {},
      }),
    }),
  }),
  board({
    data,
    loads: (load) => ({
      // @ts-expect-error for a read too
      read: load({ each: 'keys', args: (key) => key * 2, work: (n: number) => n, done: () => {} }),
    }),
  }),
]

// An `args` that gives `null`, `undefined` or `false` asks for nothing under that key
type Viewed = {
  here: Record<never, never>
  peers: Record<never, never>
  views: { shop: { page: { args: { page: number }; rows: readonly string[] } } }
}
// holds: reconcile.entries-typed
export const askedForNothing = [
  board({
    data,
    loads: (load) => ({
      maybe: load({
        from: ['page'],
        args: ({ page }) => (page > 0 ? page : null),
        work: (page: number) => page,
        done: () => {},
      }),
      unless: load({
        from: ['page'],
        args: ({ page }) => page > 0 && page,
        work: (page: number) => page,
        done: () => {},
      }),
      absent: load({
        from: ['page'],
        args: ({ page }) => (page > 0 ? page : undefined),
        work: (page: number) => page,
        done: () => {},
      }),
      keyed: load({
        each: 'keys',
        args: (key) => (key === '' ? null : key),
        work: (key: string) => key,
        done: () => {},
      }),
    }),
  }),
  defineNet<Viewed>().state<Board>()({
    data,
    follows: (follow) => ({
      maybe: follow({
        feature: 'shop',
        view: 'page',
        from: ['page'],
        args: ({ page }) => (page > 0 ? { page } : null),
        updated: () => {},
      }),
      keyed: follow({
        each: 'keys',
        feature: 'shop',
        view: 'page',
        from: ['page'],
        args: (key, { page }) => key !== '' && { page },
        updated: () => {},
      }),
    }),
  }),
  defineNet<Viewed>().state<Board>()({
    data,
    follows: (follow) => ({
      zero: follow({
        feature: 'shop',
        view: 'page',
        from: ['page'],
        // @ts-expect-error what else it gives is what is asked for, and nothing else
        args: ({ page }) => (page > 0 ? { page } : 0),
        updated: () => {},
      }),
    }),
  }),
]

// An option nothing has does not compile
// holds: reconcile.entries-typed
export const misspelt = [
  board({
    data,
    loads: (load) => ({ read: load({ work: () => 1, done: () => {} }) }),
    follows: (follow) => ({ rows: follow({ feature: 'f', view: 'v', updated: () => {} }) }),
    starts: (start) => ({ kid: start({ state: quiet }) }),
  }),
  board({
    data,
    // @ts-expect-error a read has no such option
    loads: (load) => ({ read: load({ work: () => 1, dnoe: () => {}, done: () => {} }) }),
  }),
  board({
    data,
    // @ts-expect-error nor has a view
    follows: (follow) => ({ rows: follow({ feature: 'f', view: 'v', udpated: () => {}, updated: () => {} }) }),
  }),
  board({
    data,
    // @ts-expect-error nor a start
    starts: (start) => ({ kid: start({ state: quiet, arg: () => ({}) }) }),
  }),
]

// `reload` is in the scope of every step, and its key is text
type Reloads = {
  data: { keys: string[] }
  progress: number
  states: { on: {} }
  loads: { read: 'single'; each: 'each' }
  arms: { retry: 'single' }
}
type Reload = { type: 'RELOAD' }
type Refresh = { REFRESH: { args: {}; answer: number }; LATER: { args: {}; answer: number } }
// holds: reconcile.reload-in-every-step
export const reloading = [
  state<Reloads, Reload, Refresh, { type: 'TICK' }>()({
    data: { keys: [] },
    initial: 'on',
    entered: ({ reload }) => (reload('read'), undefined),
    on: { RELOAD: (_event, { reload }) => (reload('read'), reload('each', 'k1'), undefined) },
    internal: { TICK: (_event, { reload }) => void reload('read') },
    answers: (answer) => ({
      REFRESH: (_args, { reload }) => (reload('read'), 1),
      LATER: answer({
        prepare: (_args, { reload }) => (reload('read'), 1),
        work: (n) => n,
        done: (_outcome, { reload }) => (reload('read'), 1),
      }),
    }),
    arms: ({ single }) => ({ retry: single({ after: 100, expired: ({ reload }) => void reload('read') }) }),
    run: (run) =>
      run({
        work: () => 1,
        progress: (_update, { reload }) => void reload('read'),
        done: (_o, { reload }) => void reload('read'),
      }),
    follows: (follow) => ({
      rows: follow({ feature: 'f', view: 'v', updated: (_rows, { reload }) => void reload('read') }),
    }),
    loads: (load) => ({
      read: load({
        work: (_input, { progress }: { progress: (update: string) => void }) => (progress('p'), 1),
        progress: (_update, { reload }) => void reload('each', 'k1'),
        done: (_outcome, { reload }) => void reload('each'),
      }),
      each: load({ each: 'keys', work: () => 1, done: () => {} }),
    }),
    states: { on: { on: { RELOAD: (_event, { reload }) => void reload('read') } } },
  }),
  state<Reloads>()({
    data: { keys: [] },
    initial: 'on',
    loads: (load) => ({
      read: load({ work: () => 1, done: () => {} }),
      each: load({ each: 'keys', work: () => 1, done: () => {} }),
    }),
    arms: ({ single }) => ({ retry: single({ after: 1, expired: () => {} }) }),
    write: (write) =>
      write({
        work: () => 1,
        progress: (_update, { reload }) => void reload('read'),
        done: (_outcome, { reload }) => void reload('read'),
      }),
    states: { on: {} },
  }),
  state<Reloads, Reload>()({
    data: { keys: [] },
    initial: 'on',
    loads: (load) => ({
      read: load({ work: () => 1, done: () => {} }),
      each: load({ each: 'keys', work: () => 1, done: () => {} }),
    }),
    arms: ({ single }) => ({ retry: single({ after: 1, expired: () => {} }) }),
    // @ts-expect-error a key is text
    on: { RELOAD: (_event, { reload }) => void reload('each', 1) },
    states: { on: {} },
  }),
  state<Reloads, Reload>()({
    data: { keys: [] },
    initial: 'on',
    loads: (load) => ({
      read: load({
        // @ts-expect-error and work is no step, so it has none
        work: (_input, scope) => scope.reload,
        done: () => {},
      }),
      each: load({ each: 'keys', work: () => 1, done: () => {} }),
    }),
    arms: ({ single }) => ({ retry: single({ after: 1, expired: () => {} }) }),
    states: { on: {} },
  }),
]
