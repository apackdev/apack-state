// What a handler calls, sets and reads again by name, as its shape names them, and how each is built: programs the
// door must refuse, each under the `@ts-expect-error` that fails the build if it compiles, beside ones it must take.
// Nothing here runs.
import { state, defineNet } from '../door/index.ts'
import type { Shown } from '../runtime/index.ts'

type Asks = {
  PING: { args: {}; answer: string }
  COMMIT: { args: { message: string; amend?: boolean }; answer: string }
  STAGE_HUNK: { args: { path: string; hunk: number }; answer: void }
  UPLOAD: { args: { file: string }; answer: string }
  SYNC: { args: {}; answer: string; progress: number }
  MAYBE: { args: {}; answer: string; progress?: number }
  NEVER: { args: {}; answer: string; progress: undefined }
  WIDE: { args: {}; answer: string; progress: number | undefined }
  NUL: { args: {}; answer: string; progress?: string | null }
  OPEN: { args: {}; answer: string; progress?: unknown }
  ANY: { args: {}; answer: string; progress: any }
  ANY_MAYBE: { args: {}; answer: string; progress?: any }
  UNI: { args: { a: 1 }; answer: string; progress: number } | { args: { b: 1 }; answer: string }
}
type Net = { here: { svc: { events: never; asks: Asks } }; peers: {}; views: {} }
const inNet = defineNet<Net>().state
type PeerNet = { here: {}; peers: { remote: { events: never; asks: Asks } }; views: {} }
const withPeer = defineNet<PeerNet>({ peers: { remote: true } }).state
declare const flag: boolean
/** Whether a type is `any`, which takes every value and is taken where any is. */
type IsAny<T> = 0 extends 1 & T ? true : false

// ---- Calls ----

type Jobs = {
  data: { text: string; done: string[] }
  initial: 'on'
  states: { on: { calls: { run: 'each'; save: 'single' } }; off: {} }
}
type JobsEvent = { type: 'SAVE' } | { type: 'ADD' } | { type: 'STOP' } | { type: 'DROP' }
type Typed = {
  data: { prefix: string }
  calls: {
    pingSingle: 'single'
    pingEach: 'each'
    pingMany: 'many'
    commitDirect: { single: { message: string; amend?: boolean } }
    commitMapped: { single: { msg: string } }
    primSingle: { single: string }
    hunk: { each: { hunk: number } }
    uploadDirect: { many: { file: string } }
    uploadMapped: { many: { name: string } }
  }
}
type Letters = { type: 'A' } | { type: 'B' } | { type: 'C' } | { type: 'D' } | { type: 'E' }

const commit = { args: ({ text }: Pick<Jobs['data'], 'text'>) => ({ message: text }) }

// holds: call.named-by-shape
export const calledByName = [
  inNet<Jobs, JobsEvent>()({
    data: { text: '', done: [] },
    initial: 'on',
    on: {
      // @ts-expect-error a save is declared by a state inside, so only a handler there can call it
      SAVE: (_event, { call }) => call('save'),
    },
    states: {
      on: {
        calls: ({ single, each }) => ({
          run: each('svc', 'UPLOAD', { args: (id) => ({ file: id }), done: () => {} }),
          save: single('svc', 'COMMIT', { ...commit, done: () => {} }),
        }),
        on: {
          // @ts-expect-error a job is one for each key, so calling one takes its key
          ADD: (_event, { call }) => call('run'),
          // @ts-expect-error there is one save at a time, so it is taken back with no key
          STOP: (_event, { cancel }) => cancel('save', 'a'),
          // @ts-expect-error it declares no such call
          DROP: (_event, { call }) => call('print'),
          // Taking back one for each key with no key takes back every key
          SAVE: (_event, { call, cancel }) => {
            call('save')
            call('run', 'a')
            cancel('run', 'a')
            cancel('run')
            cancel('save')
          },
        },
      },
      off: {},
    },
  }),
  inNet<Typed, Letters>()({
    data: { prefix: '' },
    calls: ({ single, each, many }) => ({
      pingSingle: single('svc', 'PING', { done: () => {} }),
      pingEach: each('svc', 'PING', { done: (_outcome, { key }) => void key.length }),
      pingMany: many('svc', 'PING', { done: () => {} }),
      commitDirect: single('svc', 'COMMIT', { done: () => {} }),
      commitMapped: single('svc', 'COMMIT', { args: (input) => ({ message: input.msg }), done: () => {} }),
      primSingle: single('svc', 'PING', { args: () => ({}), done: () => {} }),
      hunk: each('svc', 'STAGE_HUNK', { args: (path, input) => ({ path, hunk: input.hunk }), done: () => {} }),
      uploadDirect: many('svc', 'UPLOAD', { done: () => {} }),
      uploadMapped: many('svc', 'UPLOAD', { args: (input) => ({ file: input.name }), done: () => {} }),
    }),
    on: {
      A: (_event, { call }) => {
        call('pingSingle')
        call('pingEach', 'k')
        call('pingMany')
        call('commitDirect', { message: 'hi' })
        call('hunk', 'a.ts', { hunk: 1 })
        call('uploadDirect', { file: 'x.png' })
      },
      // @ts-expect-error a call whose shape names what it is called with is called with it
      B: (_event, { call }) => call('commitDirect'),
      // @ts-expect-error and one for each key with its key and that
      C: (_event, { call }) => call('hunk', 'a.ts'),
      // @ts-expect-error a many call is taken back all at once, with no key
      D: (_event, { cancel }) => cancel('uploadDirect', 'k'),
      // @ts-expect-error a bare call is called with nothing
      E: (_event, { call }) => call('pingSingle', 'extra'),
    },
  }),
  state<{ calls: { x: { single: { n: number } } | { single: { s: string } } } }, Letters>()({
    calls: ({ single }) => ({ x: single({ work: () => 1 }) }),
    on: {
      // A call whose shape names it two ways is called with what both take
      A: (_event, { call }) => call('x', { n: 1, s: '' }),
      // @ts-expect-error and not with what only one takes
      B: (_event, { call }) => call('x', { n: 1 }),
    },
  }),
]

const disagreeing = {
  args: (input: { readonly n: number }) => String(input.n),
  work: (input: { readonly n: number }) => input.n,
}

declare const measured: (path: string) => Promise<number>
declare const added: (paths: readonly string[]) => void
const pathed = state<{ data: { n: number }; calls: { one: { single: string }; all: { many: readonly string[] } } }>()
// A call that is built before it is returned is called with what its work takes, since nothing else says it there
// holds: call.built-by-kind
export const builtFirst = pathed({
  data: { n: 0 },
  calls: ({ single, many }) => {
    const one = single({ work: measured, done: (outcome) => (outcome.ok ? { data: { n: outcome.value } } : undefined) })
    const all = many({ work: added })
    return { one, all }
  },
})
// holds: call.built-by-kind
export const builtFirstWrong = pathed({
  data: { n: 0 },
  // @ts-expect-error and one whose work takes many paths is not called with one
  calls: ({ single, many }) => {
    const one = single({ work: added })
    const all = many({ work: added })
    return { one, all }
  },
})

// holds: call.built-by-kind
export const builtByKind = [
  inNet<Typed, never>()({
    data: { prefix: '' },
    calls: ({ single, each, many }) => ({
      // What it was called with, its key and the data are given to `args`, and to its handlers as the kind says
      pingSingle: single('svc', 'PING', { args: (data) => (data.prefix, {}), done: () => {} }),
      pingEach: each('svc', 'PING', { args: (key, data) => (key + data.prefix, {}), done: () => {} }),
      pingMany: many('svc', 'PING', { done: () => {} }),
      commitDirect: single('svc', 'COMMIT', {
        done: (outcome, { input }) => void (outcome.ok ? outcome.value.length : input.message.length),
      }),
      commitMapped: single('svc', 'COMMIT', {
        args: (input, data) => ({ message: input.msg + data.prefix }),
        done: (_outcome, { input }) => void input.msg.length,
      }),
      primSingle: single('svc', 'PING', { args: () => ({}), done: (_outcome, { input }) => void input.length }),
      hunk: each('svc', 'STAGE_HUNK', {
        args: (path, input, data) => ({ path: path + data.prefix, hunk: input.hunk }),
        done: (_outcome, { key, input }) => void [key.length, input.hunk.toFixed()],
      }),
      uploadDirect: many('svc', 'UPLOAD', { done: (_outcome, { input }) => void input.file.length }),
      uploadMapped: many('svc', 'UPLOAD', {
        args: (input, data) => ({ file: data.prefix + input.name }),
        done: (_outcome, { input }) => void input.name.length,
      }),
    }),
  }),
  inNet<Typed, never>()({
    data: { prefix: '' },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error a bare call has nothing it was called with to read
      pingSingle: single('svc', 'PING', { done: (_outcome, { input }) => void input }),
      pingEach: each('svc', 'PING', { done: () => {} }),
      // @ts-expect-error a call is built as the kind its shape names
      pingMany: single('svc', 'PING', { done: () => {} }),
      commitDirect: single('svc', 'COMMIT', { done: () => {} }),
      // @ts-expect-error args is needed where what it is called with is not what the ask takes
      commitMapped: single('svc', 'COMMIT', { done: () => {} }),
      // @ts-expect-error and where what it is called with is no table at all
      primSingle: single('svc', 'PING', { done: () => {} }),
      // @ts-expect-error and where it is one for each key called with something, which args puts with the key
      hunk: each('svc', 'STAGE_HUNK', { done: () => {} }),
      uploadDirect: many('svc', 'UPLOAD', { done: () => {} }),
      // @ts-expect-error a many call as much as any
      uploadMapped: many('svc', 'UPLOAD', { done: () => {} }),
    }),
  }),
  inNet<Jobs, JobsEvent>()({
    data: { text: '', done: [] },
    initial: 'on',
    states: {
      on: {
        calls: ({ single }) => ({
          // @ts-expect-error a job is one for each key, so it is built with `each`
          run: single('svc', 'UPLOAD', { args: () => ({ file: '' }), done: () => {} }),
          // @ts-expect-error COMMIT answers with text, but done holds a list
          save: single('svc', 'COMMIT', { ...commit, done: (o) => (o.ok ? { data: { done: o.value } } : undefined) }),
        }),
      },
      off: {},
    },
  }),
  inNet<Typed, never>()({
    data: { prefix: '' },
    calls: ({ single, each, many }) => ({
      pingSingle: single('svc', 'PING', {
        done: (outcome) => void (outcome.ok ? outcome.value : (outcome.failure.kind satisfies string)),
      }),
      // @ts-expect-error what an ask answers is what the net says
      pingEach: each('svc', 'PING', { done: (outcome) => void (outcome.ok && outcome.value.toFixed()) }),
      // @ts-expect-error an ask is one the net names
      pingMany: many('svc', 'PONG', { done: () => {} }),
      // @ts-expect-error of a state it names
      commitDirect: single('nobody', 'COMMIT', { done: () => {} }),
      commitMapped: single('svc', 'COMMIT', { args: (input) => ({ message: input.msg }), done: () => {} }),
      // @ts-expect-error what args gives is what the ask takes
      primSingle: single('svc', 'COMMIT', { args: (input) => ({ message: input.length }), done: () => {} }),
      hunk: each('svc', 'STAGE_HUNK', { args: (path, input) => ({ path, hunk: input.hunk }), done: () => {} }),
      uploadDirect: many('svc', 'UPLOAD', { done: () => {} }),
      uploadMapped: many('svc', 'UPLOAD', { args: (input) => ({ file: input.name }), done: () => {} }),
    }),
  }),
  state<{ calls: { one: 'single'; many: 'many' } }>()({
    calls: ({ single, many }) => ({
      // @ts-expect-error a call that is not one for each key has no key in its handlers
      one: single({ work: () => 1, done: (_outcome, { key }) => void key }),
      // @ts-expect-error a many call neither
      many: many({ work: () => 1, done: (_outcome, { key }) => void key }),
    }),
  }),
  // @ts-expect-error a state whose shape names calls defines them
  state<{ calls: { save: 'single' } }>()({}),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error and one whose shape names none defines none
    calls: () => ({}),
  }),
  state<{ data: { text: string }; calls: { save: 'single'; run: 'each'; burst: 'many' } }>()({
    data: { text: '' },
    calls: ({ single, each, many }) => ({
      save: single({ whenPending: 'restart', work: () => 'ok', done: () => {} }),
      run: each({ whenPending: 'ignore', concurrency: 2, work: () => 'ok', done: () => {} }),
      burst: many({ concurrency: 3, work: () => 'ok', done: () => {} }),
    }),
  }),
  // A single and a call for each key each take either
  state<{ data: { text: string }; calls: { save: 'single'; run: 'each' } }>()({
    data: { text: '' },
    calls: ({ single, each }) => ({
      save: single({ whenPending: 'ignore', work: () => 'ok', done: () => {} }),
      run: each({ whenPending: 'restart', work: () => 'ok', done: () => {} }),
    }),
  }),
  state<{ data: { text: string }; calls: { save: 'single'; run: 'each'; burst: 'many' } }>()({
    data: { text: '' },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error what calling one in flight does is to ignore it or to restart it
      save: single({ whenPending: 'queue', work: () => 'ok' }),
      // @ts-expect-error how many may run at once is a number
      run: each({ concurrency: '2', work: () => 'ok' }),
      // @ts-expect-error a many call is never in flight to be called again
      burst: many({ whenPending: 'restart', work: () => 'ok' }),
    }),
  }),
  state<{ data: { text: string }; calls: { save: 'single'; run: 'each'; burst: 'many' } }>()({
    data: { text: '' },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error a single call is one at a time, so it has no number of them to hold to
      save: single({ concurrency: 2, work: () => 'ok' }),
      // @ts-expect-error what calling one in flight does is to ignore it or to restart it, for each key too
      run: each({ whenPending: 'queue', work: () => 'ok' }),
      burst: many({ work: () => 'ok' }),
    }),
  }),
  inNet<{ data: { text: string }; calls: { save: 'single'; run: 'each' } }>()({
    data: { text: '' },
    calls: ({ single, each }) => ({
      // @ts-expect-error an ask called one at a time has no number of them to hold to either
      save: single('svc', 'COMMIT', { concurrency: 2, args: (data) => ({ message: data.text }), done: () => {} }),
      // @ts-expect-error and calling one in flight ignores it or restarts it
      run: each('svc', 'UPLOAD', { whenPending: 'queue', args: (id) => ({ file: id }), done: () => {} }),
    }),
  }),
  // Work of the state's own is given what args makes, or else what it was called with, which it cannot change
  state<{
    data: { n: number }
    calls: { save: { single: { text: string } }; ping: { single: string }; batch: { many: string[] }; open: 'each' }
  }>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      save: single({
        work: async ({ text }) => text.length,
        done: (outcome, { input }) => void (outcome.ok ? outcome.value.toFixed() : input.text),
      }),
      ping: single({ work: (id) => id.length }),
      batch: many({
        progress: (update: number, { input, data }) => ({ data: { n: data.n + update + input.length } }),
        work: (ids, { progress }) => (progress(ids.length), ids.length),
      }),
      open: each({ args: (key, data) => key + data.n, work: (key) => key.length, done: (_o, { key }) => void key }),
    }),
  }),
  state<{ data: { n: number }; calls: { save: { single: { text: string } } } }>()({
    data: { n: 0 },
    // @ts-expect-error work with no args is given what it was called with, and that is no number
    calls: ({ single }) => ({ save: single({ work: (n: number) => n }) }),
  }),
  state<{ data: { n: number }; calls: { save: { single: { text: string } } } }>()({
    data: { n: 0 },
    // @ts-expect-error what it was called with is read, never written
    calls: ({ single }) => ({ save: single({ work: (input) => void (input.text = 'x') }) }),
  }),
  state<{ data: { n: number }; calls: { batch: { single: string[] } } }>()({
    data: { n: 0 },
    // @ts-expect-error a list it was called with included
    calls: ({ single }) => ({ batch: single({ work: (ids) => ids.push('x') }) }),
  }),
  state<{ data: { n: number }; calls: { save: 'single' } }>()({
    data: { n: 0 },
    calls: ({ single }) => ({
      save: single({
        work: () => 1,
        // @ts-expect-error done changes its state as any handler does
        done: () => ({ data: { n: 'one' } }),
      }),
    }),
  }),
  // What the work is handed is inferred from `args` and from what the work says it takes alike, either annotated
  state<{ calls: { e: 'each'; m: { many: { n: number } }; s: { single: { n: number } } } }>()({
    calls: ({ each, many, single }) => ({
      e: each({ args: (key) => key.length, work: (input: number) => input }),
      m: many({ args: (input) => [input.n], work: (input: readonly number[]) => input.length }),
      s: single({ args: (input: { readonly n: number }) => input.n, work: (input) => input.toFixed() }),
    }),
  }),
  state<{ calls: { e: 'each' } }>()({
    calls: ({ each }) => ({
      // @ts-expect-error and the two must agree
      e: each({ args: (key) => key.length, work: (input: string) => input }),
    }),
  }),
  state<{ calls: { f: { single: { n: number } } } }>()({
    calls: ({ single }) => ({
      // @ts-expect-error held in a constant too, where work is not handed what it was called with past its args
      f: single(disagreeing),
    }),
  }),
  inNet<{ calls: { x: 'single'; y: 'single' } }, never>()({
    calls: ({ single }) => ({
      // A bare call asks with nothing, so only of an ask that takes nothing it must be given
      x: single('svc', 'PING', { done: () => {} }),
      // @ts-expect-error and one that needs args says how it is asked
      y: single('svc', 'COMMIT', { done: () => {} }),
    }),
  }),
]

type Deep = {
  data: { ids: string[]; deep: { list: string[]; at: { n: number } } }
  calls: { save: { single: { items: string[]; at: { n: number } } }; open: { each: { items: string[] } } }
  arms: { mark: 'each' }
}

// holds: data.read-only-through
export const callsReadOnly = [
  state<Deep>()({
    data: { ids: [], deep: { list: [], at: { n: 0 } } },
    calls: ({ single, each }) => ({
      save: single({
        args: (input, data) => {
          // @ts-expect-error what a call's args is given of the data is read, never written
          data.ids.push('x')
          // @ts-expect-error however far in
          data.deep.at.n = 1
          // @ts-expect-error and what it was called with is read too, however far in
          input.at.n = 1
          // What was read is handed on as it is
          return { items: input.items, list: data.deep.list }
        },
        work: ({ items, list }) => items.length + list.length,
        done: (_outcome, { input, data }) => {
          // @ts-expect-error so is what its handlers are given
          input.items.push('x')
          // @ts-expect-error with the data
          data.ids.push('x')
        },
      }),
      open: each({
        args: (key, input) => [key, ...input.items],
        work: (items) => items.length,
        progress: (_update: never, { input }) => {
          // @ts-expect-error what one for each key was called with too
          input.items.push('x')
        },
      }),
    }),
    arms: ({ each }) => ({
      mark: each({
        after: 1,
        expired: ({ data, key }) => {
          // @ts-expect-error and what a timer's step is given of the data
          data.deep.at.n = key.length
        },
      }),
    }),
  }),
]

// holds: call.built-by-kind
export const askProgress = [
  inNet<{ data: { seen: number }; calls: { sync: 'single'; ping: 'single' } }, never>()({
    data: { seen: 0 },
    calls: ({ single }) => ({
      // What the ask reports is given to the call's `progress`, as the ask says it is
      sync: single('svc', 'SYNC', {
        progress: (update, { data }) => ({ data: { seen: data.seen + update } }),
        done: () => {},
      }),
      ping: single('svc', 'PING', { done: () => {} }),
    }),
  }),
  inNet<{ calls: { sync: 'single' } }, never>()({
    calls: ({ single }) => ({
      // @ts-expect-error and nothing else
      sync: single('svc', 'SYNC', { progress: (_update: string) => {}, done: () => {} }),
    }),
  }),
  inNet<{ calls: { ping: 'single' } }, never>()({
    calls: ({ single }) => ({
      // @ts-expect-error an ask that reports nothing gives its call no progress
      ping: single('svc', 'PING', { progress: () => {}, done: () => {} }),
    }),
  }),
  inNet<{ data: { seen: number }; calls: { sync: 'single' } }, never>()({
    data: { seen: 0 },
    calls: ({ single }) => ({
      // @ts-expect-error what it returns is a change of its state, as any step's is
      sync: single('svc', 'SYNC', { progress: () => ({ at: 'nowhere' }), done: () => {} }),
    }),
  }),
  inNet<{ data: { seen: number }; calls: { sync: 'single' } }, never>()({
    data: { seen: 0 },
    calls: ({ single }) => ({
      sync: single('svc', 'SYNC', {
        progress: (_update, scope) => {
          const typed: IsAny<typeof scope> = false
          // @ts-expect-error and its scope is its state's, which has no such field
          void scope.data.nope
          void typed
        },
        done: () => {},
      }),
    }),
  }),
  inNet<{ data: { seen: number }; calls: { maybe: 'single'; never: 'single' } }, never>()({
    data: { seen: 0 },
    calls: ({ single }) => ({
      // An ask whose progress is marked optional may still report it, typed without the undefined the mark adds
      maybe: single('svc', 'MAYBE', { progress: (update) => ({ data: { seen: update } }), done: () => {} }),
      // @ts-expect-error one that declares its progress undefined reports nothing
      never: single('svc', 'NEVER', { progress: () => {}, done: () => {} }),
    }),
  }),
  inNet<{ calls: { wide: 'single'; nul: 'single'; open: 'single' } }, never>()({
    calls: ({ single }) => ({
      // A type the ask declares is kept as declared: undefined where it is required and includes it
      wide: single('svc', 'WIDE', {
        progress: (update) => {
          const declared: number | undefined = update
          // @ts-expect-error which it may report
          const defined: number = update
          void [declared, defined]
        },
        done: () => {},
      }),
      // null where it is optional and includes it
      nul: single('svc', 'NUL', {
        progress: (update) => {
          const declared: string | null = update
          // @ts-expect-error which it may report
          const defined: string = update
          void [declared, defined]
        },
        done: () => {},
      }),
      // and unknown, which undefined is a value of, where it is optional and unknown
      open: single('svc', 'OPEN', {
        progress: (update) => {
          // @ts-expect-error so the call may be given undefined
          const defined: {} | null = update
          void defined
        },
        done: () => {},
      }),
    }),
  }),
  inNet<{ calls: { any: 'single'; anyMaybe: 'single'; anyTyped: 'single' } }, never>()({
    calls: ({ single }) => ({
      // Where the ask's progress is any, optional or not, the call's update is any
      any: single('svc', 'ANY', {
        progress: (update) => {
          const typed: IsAny<typeof update> = true
          void typed
        },
        done: () => {},
      }),
      anyMaybe: single('svc', 'ANY_MAYBE', {
        progress: (update) => {
          const typed: IsAny<typeof update> = true
          void typed
        },
        done: () => {},
      }),
      anyTyped: single('svc', 'ANY', { progress: (_update: any) => {}, done: () => {} }),
    }),
  }),
  inNet<{ calls: { uni: 'single' } }, never>()({
    calls: ({ single }) => ({
      // An ask whose shape is a union reports what the members that declare a progress declare
      uni: single('svc', 'UNI', {
        args: () => ({ a: 1 as const }),
        progress: (update) => {
          const declared: number = update
          void declared
        },
        done: () => {},
      }),
    }),
  }),
  withPeer<{ calls: { sync: 'single'; ping: 'single' } }, never>()({
    calls: ({ single }) => ({
      // A peer's ask is typed the same
      sync: single({ peer: 'remote' }, 'SYNC', { progress: (update) => void update.toFixed(), done: () => {} }),
      // @ts-expect-error and gives nothing where it reports nothing
      ping: single({ peer: 'remote' }, 'PING', { progress: () => {}, done: () => {} }),
    }),
  }),
  // A state whose net is not known takes a progress of whatever its ask reports
  state<{ calls: { sync: 'single' } }>()({
    calls: ({ single }) => ({ sync: single('svc', 'SYNC', { progress: (update) => void update, done: () => {} }) }),
  }),
]

// holds: call.built-by-kind
export const callsAskedByHandlers = [
  state<Deep>()({
    data: { ids: [], deep: { list: [], at: { n: 0 } } },
    calls: ({ single, each }) => ({
      save: single({
        // @ts-expect-error a call is asked by its handler, not by a field changing, so it names no `from`
        from: ['ids'],
        work: () => 1,
      }),
      open: each({ work: () => 1 }),
    }),
    arms: ({ each }) => ({ mark: each({ after: 1 }) }),
  }),
  state<Deep>()({
    data: { ids: [], deep: { list: [], at: { n: 0 } } },
    calls: ({ single, each }) => ({
      save: single({ work: () => 1 }),
      open: each({
        // @ts-expect-error and its key is what the handler names, so it names no field as `each`
        each: 'ids',
        work: () => 1,
      }),
    }),
    arms: ({ each }) => ({ mark: each({ after: 1 }) }),
  }),
]

// ---- Timers ----

type TimersShape = {
  data: { count: number; lastKey: string | null }
  arms: {
    pulse: 'single'
    backoff: { single: 'at arm' }
    readonly fixedReadonly: { readonly single: 'at arm' }
    flash: 'each'
    retry: { each: 'at arm' }
    readonly retryReadonly: { readonly each: 'at arm' }
  }
  states: { idle: {}; active: { arms: { inner: 'single' } } }
}
type TimersEvent =
  | { type: 'ARM_ALL' }
  | { type: 'DISARM_ALL' }
  | { type: 'BAD_1' }
  | { type: 'BAD_2' }
  | { type: 'BAD_3' }
  | { type: 'BAD_4' }
  | { type: 'BAD_5' }
  | { type: 'BAD_6' }
  | { type: 'BAD_7' }
  | { type: 'BAD_8' }
  | { type: 'BAD_9' }
  | { type: 'BAD_10' }

// holds: timer.named-by-shape
export const setByName = state<TimersShape, TimersEvent>()({
  data: { count: 0, lastKey: null },
  initial: 'idle',
  arms: ({ single, each }) => ({
    pulse: single({ after: 300 }),
    backoff: single({ expired: ({ data }) => ({ data: { count: data.count + 1 } }) }),
    fixedReadonly: single({ whenArmed: 'ignore', expired: () => ({ at: 'idle' }) }),
    flash: each({ after: 500, expired: ({ key, data }) => ({ data: { lastKey: key, count: data.count + 1 } }) }),
    retry: each({ whenArmed: 'ignore', expired: ({ key, arm }) => (arm('pulse'), { data: { lastKey: key } }) }),
    retryReadonly: each(),
  }),
  on: {
    ARM_ALL: (_event, { arm }) => {
      arm('pulse')
      arm('pulse', 100)
      arm('backoff', 250)
      arm('fixedReadonly', 50)
      arm('flash', 'k1')
      arm('flash', 'k1', 200)
      arm('retry', 'k2', 400)
      arm('retryReadonly', 'k3', 10)
    },
    DISARM_ALL: (_event, { disarm }) => {
      disarm('pulse')
      disarm('backoff')
      disarm('flash', 'k1')
      disarm('flash')
      disarm('retry')
      disarm('retry', 'k2')
    },
    // @ts-expect-error an inner timer is declared by a state inside, so only a handler there can set it
    BAD_1: (_event, { arm }) => arm('inner'),
    // @ts-expect-error a timer each setting of which says how long it waits is set with how long
    BAD_2: (_event, { arm }) => arm('backoff'),
    // @ts-expect-error a timer is set with how long it waits and nothing more
    BAD_3: (_event, { arm }) => arm('pulse', 100, { payload: true }),
    // @ts-expect-error a timer for each key is set with its key
    BAD_4: (_event, { arm }) => arm('flash'),
    // @ts-expect-error and with how long, where each setting of it says
    BAD_5: (_event, { arm }) => arm('retry', 'k1'),
    // @ts-expect-error and nothing more
    BAD_6: (_event, { arm }) => arm('flash', 'k1', 100, { payload: true }),
    // @ts-expect-error a timer that is one is taken back with no key
    BAD_7: (_event, { disarm }) => disarm('pulse', 'k1'),
    // @ts-expect-error it declares no such timer
    BAD_8: (_event, { arm }) => arm('unknown'),
    // @ts-expect-error a timer set for how long it waits is set with nothing more
    BAD_9: (_event, { arm }) => arm('backoff', 250, 'extra'),
    // @ts-expect-error and a timer that is one is set with no key
    BAD_10: (_event, { arm }) => arm('pulse', 10, 'k'),
  },
  states: {
    idle: {},
    active: {
      arms: ({ single }) => ({ inner: single({ after: 100, whenArmed: 'restart', expired: () => ({ at: 'idle' }) }) }),
      on: {
        ARM_ALL: (_event, { arm }) => {
          arm('pulse')
          arm('inner')
        },
      },
    },
  },
})

const heldOptions = { after: 100, whenArmed: 'ignore' as const }
const heldBare = { whenArmed: 'ignore' as const }
const heldMisspelled = { after: 100, whenArmd: 'ignore' as const }
declare const duration: number
declare const maybeDuration: number | undefined
declare const maybeOptions: { readonly after: number } | undefined
declare const optionalAfter: { readonly after?: number }
declare const untypedOptions: any
declare const eitherOptions: { readonly after: number; readonly whenArmd?: 'ignore' } | { readonly after: number }
declare const heldAny: {
  after?: number | undefined
  whenArmed?: 'restart' | 'ignore' | undefined
  expired?: (() => any) | undefined
}
declare const heldOrNone: { whenArmed: 'ignore' } | undefined
declare const heldAfter: { after: number } | undefined
declare const eitherOrNone: { readonly whenArmd?: 'ignore' } | undefined

// holds: timer.built-by-kind
export const timersBuilt = [
  // @ts-expect-error a state whose shape names timers defines them
  state<{ arms: { pulse: 'single' } }>()({}),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error and one whose shape names none defines none
    arms: () => ({}),
  }),
  state<{
    data: { n: number }
    arms: {
      fixed: 'single'
      dynamic: { single: 'at arm' }
      keyed: 'each'
      dynKeyed: { each: 'at arm' }
      dynEach: { each: 'at arm' }
    }
  }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      // @ts-expect-error a timer whose shape says how long it waits is built with `after`
      fixed: single(),
      // @ts-expect-error and one each setting of which says is built without
      dynamic: single({ after: 100 }),
      // @ts-expect-error a timer for each key is built with `each`
      keyed: single({ after: 100 }),
      // @ts-expect-error whether or not it says how long
      dynKeyed: single(),
      // @ts-expect-error and one for each key each setting of which says how long is built without
      dynEach: each({ after: 100 }),
    }),
  }),
  state<{
    data: { n: number }
    arms: {
      optExpired: 'single'
      optWhen: 'single'
      optDyn: { single: 'at arm' }
      optEach: 'each'
      optNone: { single: 'at arm' }
      optStep: { single: 'at arm' }
      optHeld: { single: 'at arm' }
      badOptUnion: 'single'
    }
  }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      optExpired: single({ after: 100, expired: flag ? ({ data }) => ({ data: { n: data.n + 1 } }) : undefined }),
      optWhen: single({ after: 100, whenArmed: flag ? 'ignore' : undefined }),
      optDyn: single({ whenArmed: flag ? 'ignore' : 'restart' }),
      optEach: each({ after: 100, expired: flag ? ({ key }) => void key : undefined }),
      optNone: single(undefined),
      optStep: single(flag ? { whenArmed: 'ignore', expired: ({ data }) => ({ data: { n: data.n + 1 } }) } : undefined),
      optHeld: single(
        flag ? { whenArmed: 'ignore', expired: ({ data }) => ({ data: { n: data.n + 1 } }) } : heldOrNone,
      ),
      // @ts-expect-error a key that is no option is refused where expired may be left out too
      badOptUnion: single({ after: 100, whenArmd: 'ignore', expired: flag ? () => {} : undefined }),
    }),
  }),
  state<{ data: { n: number }; arms: { badExpired: 'single'; badEachExpired: 'each' } }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      // @ts-expect-error what expiring does changes its state as any handler does
      badExpired: single({ after: 100, expired: () => ({ data: { n: 'wrong' } }) }),
      // @ts-expect-error for each key too
      badEachExpired: each({ after: 100, expired: () => ({ data: { n: 'wrong' } }) }),
    }),
  }),
  state<{
    data: { n: number }
    arms: {
      badAfter: { single: 'at arm' }
      badWhenArmed: 'single'
      badAfterEach: { each: 'at arm' }
      badWhenArmedEach: { each: 'at arm' }
      badAfterAlone: { single: 'at arm' }
      badWhenArmedValue: { single: 'at arm' }
      badPositional: { single: 'at arm' }
      badPositionalExpired: { single: 'at arm' }
      badSaid: 'single'
      badSaidNone: { single: 'at arm' }
      badSaidNothing: { single: 'at arm' }
      badSaidMaybe: { single: 'at arm' }
      badSaidOpen: { single: 'at arm' }
      badSaidMissing: { single: 'at arm' }
      badHeldAny: 'single'
      badHeldAnyAtArm: { single: 'at arm' }
      badStep: { single: 'at arm' }
      badStepAfter: { single: 'at arm' }
      badHeldAfter: { single: 'at arm' }
    }
  }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      // @ts-expect-error a misspelt `after` is refused beside `expired`
      badAfter: single({ afer: 100, expired: () => {} }),
      // @ts-expect-error and a misspelt `whenArmed`
      badWhenArmed: single({ after: 100, whenArmd: 'ignore', expired: () => {} }),
      // @ts-expect-error for each key too
      badAfterEach: each({ afer: 100, expired: () => {} }),
      // @ts-expect-error both of them
      badWhenArmedEach: each({ whenArmd: 'ignore', expired: () => {} }),
      // @ts-expect-error and where it is the only option
      badAfterAlone: single({ afer: 100 }),
      // @ts-expect-error what setting it while it is set does is to restart it or to ignore it
      badWhenArmedValue: single({ whenArmed: 'reset' }),
      // @ts-expect-error options that may or may not say how long it waits are neither
      badHeldAny: single(heldAny),
      // @ts-expect-error for one that each setting times too
      badHeldAnyAtArm: single(heldAny),
      // @ts-expect-error how long it waits is given as `after`, not on its own
      badPositional: single(100),
      // @ts-expect-error and what expiring does as `expired`
      badPositionalExpired: single(() => {}),
      // @ts-expect-error it has the `after` that a program says it has
      badSaid: single<{ after: number }>({ whenArmed: 'ignore' }),
      // @ts-expect-error and none where a program says that it has none
      badSaidNone: single<{ whenArmed: 'ignore' }>({ after: 100 }),
      // @ts-expect-error nor where it says that there are no options
      badSaidNothing: single<undefined>({ after: 100 }),
      // @ts-expect-error nor where it says that there may be none
      badSaidMaybe: single<{ whenArmed: 'ignore' } | undefined>({ after: 100 }),
      // @ts-expect-error whatever else it says may be missing
      badSaidOpen: single<{ whenArmed?: 'ignore' | 'restart' | undefined } | undefined>({ after: 100 }),
      // @ts-expect-error the `after` too
      badSaidMissing: single<{ after?: undefined; whenArmed?: 'ignore'; expired?(): void } | undefined>({ after: 1 }),
      // @ts-expect-error a step that may be given is held to its state's data
      badStep: single(flag ? { whenArmed: 'ignore', expired: ({ data }) => ({ data: { m: data.n } }) } : undefined),
      // @ts-expect-error and no `after` may be given beside it
      badStepAfter: single(flag ? { after: 1, expired: ({ data }) => ({ data: { n: data.n } }) } : undefined),
      // @ts-expect-error nor in its place
      badHeldAfter: single(flag ? { whenArmed: 'ignore', expired: ({ data }) => ({ data }) } : heldAfter),
    }),
  }),
  state<{
    data: { n: number }
    arms: {
      literal: 'single'
      fromNumber: 'single'
      held: 'single'
      heldEach: 'each'
      typedExpired: 'single'
      ignoring: 'single'
      bare: { single: 'at arm' }
      expiredOnly: { single: 'at arm' }
      heldAtArm: { single: 'at arm' }
      noAfter: { single: 'at arm' }
      maybeNothing: { single: 'at arm' }
      maybeNone: 'single'
      maybeNoneEach: 'each'
      maybeHeld: 'single'
      maybeAfter: 'single'
      maybeAfterEach: 'each'
      optional: 'single'
      maybeAfterAtArm: { single: 'at arm' }
      maybeAfterAtArmEach: { each: 'at arm' }
      optionalAtArm: { single: 'at arm' }
      untyped: 'single'
      untypedAtArm: { single: 'at arm' }
    }
  }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      literal: single({ after: 100 }),
      fromNumber: single({ after: duration }),
      held: single(heldOptions),
      heldEach: each(heldOptions),
      typedExpired: single({ after: 100, expired: ({ data, arm }) => (arm('literal'), { data: { n: data.n + 1 } }) }),
      ignoring: single({ after: 100, whenArmed: 'ignore' }),
      bare: single(),
      expiredOnly: single({ expired: ({ data }) => ({ data: { n: data.n + 1 } }) }),
      heldAtArm: single(heldBare),
      noAfter: single({ after: undefined }),
      maybeNothing: single(flag ? { expired: () => {} } : undefined),
      // @ts-expect-error options that may be `undefined` declare no time to wait
      maybeNone: single(flag ? { after: 100 } : undefined),
      // @ts-expect-error for each key too
      maybeNoneEach: each(flag ? { after: 100 } : undefined),
      // @ts-expect-error nor do options held in a constant that may be `undefined`
      maybeHeld: single(maybeOptions),
      // @ts-expect-error nor an `after` that may be `undefined`
      maybeAfter: single({ after: flag ? 100 : undefined }),
      // @ts-expect-error for each key too
      maybeAfterEach: each({ after: maybeDuration }),
      // @ts-expect-error nor one that may be left out
      optional: single(optionalAfter),
      // @ts-expect-error and a timer each setting of which says how long takes no `after` that may be one
      maybeAfterAtArm: single({ after: flag ? 100 : undefined }),
      // @ts-expect-error for each key too
      maybeAfterAtArmEach: each({ after: maybeDuration }),
      // @ts-expect-error nor one that may be there
      optionalAtArm: single(optionalAfter),
      // @ts-expect-error options of type `any` say nothing of how long, so they declare no time to wait
      untyped: single(untypedOptions),
      // @ts-expect-error and may hold an `after`, which a timer each setting of which says takes none of
      untypedAtArm: single(untypedOptions),
    }),
  }),
  state<{
    data: { n: number }
    arms: {
      badHeld: 'single'
      badEither: 'single'
      badEitherEach: 'each'
      badEitherOrNone: { single: 'at arm' }
      badUndefinedKey: 'single'
    }
  }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      // @ts-expect-error a key that is no option is refused in options held in a constant
      badHeld: single(heldMisspelled),
      // @ts-expect-error and where only one of the objects the options may be has it
      badEither: single(eitherOptions),
      // @ts-expect-error for each key too
      badEitherEach: each(eitherOptions),
      // @ts-expect-error and in options that may be `undefined`
      badEitherOrNone: single(eitherOrNone),
      // @ts-expect-error whatever it holds
      badUndefinedKey: single({ after: 100, afer: undefined }),
    }),
  }),
  state<{
    data: { n: number }
    arms: {
      badAfterType: 'single'
      badAfterTypeAtArm: { each: 'at arm' }
      badWhenArmedFixed: 'single'
      badPositionalFixed: 'single'
    }
  }>()({
    data: { n: 0 },
    arms: ({ single, each }) => ({
      // @ts-expect-error `after` is a number of milliseconds
      badAfterType: single({ after: '100' }),
      // @ts-expect-error on a timer that takes none as on one that does
      badAfterTypeAtArm: each({ after: '100' }),
      // @ts-expect-error and `whenArmed` restarts or ignores, on a timer that says how long too
      badWhenArmedFixed: single({ after: 100, whenArmed: 'reset' }),
      // @ts-expect-error and a number on its own is no options for it either
      badPositionalFixed: single(100),
    }),
  }),
]

// A helper may build a timer that is generic in how long it waits, or hand on the options it is given
declare const handOn: <T>(given: T) => T
// holds: timer.built-by-kind
export const timersHelped = [
  state<{ data: { n: number }; arms: { fixed: 'single'; handed: 'single'; keyed: 'each' } }>()({
    data: { n: 0 },
    arms: ({ single, each }) => {
      const waiting = <Wait extends number>(wait: Wait) => single({ after: wait, expired: () => ({ data: { n: 1 } }) })
      return {
        fixed: waiting(100),
        handed: single(handOn({ after: 100, expired: ({ data }) => ({ data: { n: data.n + 1 } }) })),
        keyed: each(handOn({ after: 100, expired: ({ data }) => ({ data: { n: data.n + 1 } }) })),
      }
    },
  }),
  state<{ data: { n: number }; arms: { fixed: { single: 'at arm' } } }>()({
    data: { n: 0 },
    // @ts-expect-error a timer each setting of which says how long takes no `after` from one either
    arms: ({ single }) => {
      const waiting = <Wait extends number>(wait: Wait) => single({ after: wait })
      return { fixed: waiting(100) }
    },
  }),
]

// ---- Names typed any ----

type AnyNamed = {
  data: { ids: string[] }
  arms: { once: 'single'; keyed: 'each' }
  calls: { one: 'single'; keyedCall: 'each' }
  loads: { read: 'single'; keyedRead: 'each' }
}
declare const anyName: any
// holds: timer.named-by-shape
// holds: call.named-by-shape
// holds: reconcile.reload-named-by-shape
export const namedByAny = state<AnyNamed, { type: 'GO' }>()({
  data: { ids: [] },
  arms: ({ single, each }) => ({
    once: single({ after: 1, expired: () => {} }),
    keyed: each({ after: 1, expired: () => {} }),
  }),
  calls: ({ single, each }) => ({ one: single({ work: () => {} }), keyedCall: each({ work: () => {} }) }),
  loads: (load) => ({
    read: load({ work: () => 1, done: () => {} }),
    keyedRead: load({ each: 'ids', work: () => 1, done: () => {} }),
  }),
  on: {
    GO: (_event, { arm, disarm, call, cancel, reload }) => {
      // A name typed any may be any name, so it takes what any of them takes: a timer's how long, or a key first
      arm(anyName)
      arm(anyName, 5)
      arm(anyName, 'k')
      arm(anyName, 'k', 5)
      disarm(anyName)
      disarm(anyName, 'k')
      // and a call's input, or a key first
      call(anyName)
      call(anyName, { n: 1 })
      call(anyName, 'k')
      call(anyName, 'k', { n: 1 })
      cancel(anyName)
      cancel(anyName, 'k')
      reload(anyName)
      reload(anyName, 'k')
      // @ts-expect-error but how long is a number
      arm(anyName, 'k', 'soon')
      // @ts-expect-error and a timer is given nothing more
      arm(anyName, 'k', 5, 6)
      // @ts-expect-error nor a call
      call(anyName, 'k', 1, 2)
      // @ts-expect-error and a key is text
      arm(anyName, 5, 6)
      // @ts-expect-error how long is a number without a key too
      arm(anyName, true)
      // @ts-expect-error and a call's key is text
      call(anyName, 5, { n: 1 })
      // A name the shape declares still takes only what it takes
      arm('keyed', 'k', 5)
      call('keyedCall', 'k')
      // @ts-expect-error a timer that is one takes no key
      arm('once', 'k')
      // @ts-expect-error and one for each key needs one
      arm('keyed')
      // @ts-expect-error a call for each key needs its key
      call('keyedCall')
      // @ts-expect-error and one that is one takes no input
      call('one', 'k')
    },
  },
})

// ---- Names a shape gives by an index signature ----

/** Any text, which a shape that names its calls and timers by an index signature takes as one of them. */
declare const str: string
type Open = {
  data: { ids: string[] }
  arms: Record<string, 'single'>
  calls: Record<string, 'single'>
}
/** One whose calls alone are named by an index signature, and whose timers are named one by one. */
type OpenCalls = { arms: { soon: 'each' }; calls: Record<string, 'single'> }
/** One whose timers alone are, and whose calls are named one by one. */
type OpenArms = { arms: Record<string, 'single'>; calls: { one: 'each' } }
type OpenReads = { data: { ids: string[] }; loads: Record<string, 'single'> }
type OpenEach = {
  data: { ids: string[] }
  arms: Record<string, 'each'>
  calls: Record<string, 'each'>
}
type OpenEachReads = { data: { ids: string[] }; loads: Record<string, 'each'> }
// Any text is a name of such a shape, and of the kind its signature declares, so it takes that kind's form alone,
// whether it is typed as text or as any
// holds: timer.named-by-shape
// holds: call.named-by-shape
// holds: reconcile.reload-named-by-shape
export const namedByIndex = [
  state<Open, { type: 'GO' }>()({
    data: { ids: [] },
    arms: ({ single }) => ({ t: single({ after: 1, expired: () => {} }) }),
    calls: ({ single }) => ({ x: single({ work: () => {} }) }),
    on: {
      GO: (_event, { arm, disarm, call, cancel }) => {
        arm(str)
        arm(str, 5)
        arm(anyName, 5)
        disarm(str)
        call(str)
        cancel(str)
        // @ts-expect-error a call that is one takes no key, nor an input its shape does not name
        call(str, 'k', 1)
        // @ts-expect-error nor where the name is typed any
        call(anyName, 'k', 1)
        // @ts-expect-error a timer that is one takes no key
        arm(str, 'k')
        // @ts-expect-error nor with how long
        arm(str, 'k', 5)
        // @ts-expect-error nor where the name is typed any
        arm(anyName, 'k', 5)
        // @ts-expect-error and is taken back with none
        disarm(str, 'k')
        // @ts-expect-error as a call is
        cancel(str, 'k')
      },
    },
  }),
  state<OpenEach, { type: 'GO' }>()({
    data: { ids: [] },
    arms: ({ each }) => ({ t: each({ after: 1, expired: () => {} }) }),
    calls: ({ each }) => ({ x: each({ work: () => {} }) }),
    on: {
      GO: (_event, { arm, disarm, call, cancel }) => {
        arm(str, 'k')
        arm(str, 'k', 5)
        disarm(str)
        disarm(str, 'k')
        call(str, 'k')
        cancel(str, 'k')
        // @ts-expect-error a timer for each key needs its key
        arm(str)
        // @ts-expect-error and how long is no key
        arm(str, 5)
        // @ts-expect-error nor where the name is typed any
        arm(anyName)
        // @ts-expect-error a call for each key needs its key
        call(str)
        // @ts-expect-error nor where the name is typed any
        call(anyName)
        // @ts-expect-error and its shape names no input
        call(str, 'k', 1)
      },
    },
  }),
  // Each table is read for its own names: what names the timers says nothing of what names the calls
  state<OpenCalls, { type: 'GO' }>()({
    arms: ({ each }) => ({ soon: each({ after: 1, expired: () => {} }) }),
    calls: ({ single }) => ({ x: single({ work: () => {} }) }),
    on: {
      GO: (_event, { arm, call }) => {
        arm(anyName)
        // @ts-expect-error a call that is one takes no key, nor an input its shape does not name
        call(str, 'k', 1)
      },
    },
  }),
  state<OpenArms, { type: 'GO' }>()({
    arms: ({ single }) => ({ t: single({ after: 1, expired: () => {} }) }),
    calls: ({ each }) => ({ one: each({ work: () => {} }) }),
    on: {
      GO: (_event, { arm, call }) => {
        call(anyName, 'k', 1)
        // @ts-expect-error a timer that is one takes no key
        arm(str, 'k', 5)
      },
    },
  }),
  state<OpenReads, { type: 'GO' }>()({
    data: { ids: [] },
    loads: (load) => ({ r: load({ work: () => 1, done: () => {} }) }),
    on: {
      GO: (_event, { reload }) => {
        reload(str)
        // @ts-expect-error a read that is one is launched again with no key
        reload(str, 'k')
      },
    },
  }),
  state<OpenEachReads, { type: 'GO' }>()({
    data: { ids: [] },
    loads: (load) => ({ r: load({ each: 'ids', work: () => 1, done: () => {} }) }),
    on: { GO: (_event, { reload }) => (reload(str), reload(str, 'k')) },
  }),
]

// ---- Reads launched again ----

type Loading = {
  data: { ids: string[]; rev: number }
  loads: { status: 'single'; item: 'each' }
  initial: 'child'
  states: {
    child: { loads: { local: 'single' } }
    siblingA: { loads: { shared: 'single' } }
    siblingB: { loads: { shared: 'each'; keyed: 'each' } }
  }
}
type Union = { type: 'UNION'; singleName: 'status' | 'backup'; eachName: 'itemA' | 'itemB' }

// holds: reconcile.reload-named-by-shape
export const reloadedByName = [
  state<Loading, { type: 'GO' }>()({
    data: { ids: [], rev: 0 },
    initial: 'child',
    on: {
      GO: (_event, { reload }) => {
        reload('status')
        reload('item', 'k1')
        reload('item')
        // @ts-expect-error a read that is one is launched again with no key
        reload('status', 'extra')
        // @ts-expect-error and a key is text
        reload('item', 123)
        // @ts-expect-error it declares no such read
        reload('missing')
        // @ts-expect-error a read declared by a state inside is launched again only from inside it
        reload('local')
        const mixed: 'status' | 'item' = flag ? 'status' : 'item'
        reload(mixed)
        // @ts-expect-error a name that may be a read that is one takes no key
        reload(mixed, 'k1')
      },
    },
    loads: (load) => ({
      status: load({ from: ['rev'], args: (data) => data.rev, work: (rev) => rev, done: () => {} }),
      item: load({ each: 'ids', work: () => 1, done: () => {} }),
    }),
    states: {
      child: {
        on: {
          GO: (_event, { reload }) => {
            reload('status')
            reload('item', 'k1')
            reload('local')
            // @ts-expect-error a read of a state beside it is not
            reload('shared')
          },
        },
        loads: (load) => ({ local: load({ work: () => 'ok', done: () => {} }) }),
      },
      siblingA: {
        on: {
          GO: (_event, { reload }) => {
            reload('shared')
            // @ts-expect-error here it is a read that is one
            reload('shared', 'k1')
          },
        },
        loads: (load) => ({ shared: load({ work: () => 'ok', done: () => {} }) }),
      },
      siblingB: {
        // States beside each other may declare one name as a read that is one and as one for each key
        on: {
          GO: (_event, { reload }) => (
            reload('shared'),
            reload('shared', 'k1'),
            reload('keyed', 'k1'),
            reload('keyed')
          ),
        },
        loads: (load) => ({
          shared: load({ each: 'ids', work: () => 'ok', done: () => {} }),
          keyed: load({ each: 'ids', work: () => 'ok', done: () => {} }),
        }),
      },
    },
  }),
  state<{ data: { ids: string[] } }, { type: 'GO' }>()({
    data: { ids: [] },
    // @ts-expect-error a read whose shape does not name it is not launched again
    on: { GO: (_event, { reload }) => reload('status') },
    loads: (load) => ({ status: load({ work: () => 1, done: () => {} }) }),
  }),
  state<{ data: { ids: string[] }; loads: { status: 'single'; item: 'each' } }>()({
    data: { ids: [] },
    loads: (load) => ({
      // @ts-expect-error a read that is one is built with no `each`
      status: load({ each: 'ids', work: () => 1, done: () => {} }),
      // @ts-expect-error and one for each key with one
      item: load({ work: () => 1, done: () => {} }),
    }),
  }),
  // @ts-expect-error a state whose shape names reads defines them
  state<{ data: { ids: string[] }; loads: { status: 'single' } }>()({ data: { ids: [] } }),
  state<{ data: { ids: string[] }; loads: { single: 'single'; keyed: 'each' } }, { type: 'GO' }>()({
    data: { ids: [] },
    on: { GO: (_event, { reload }) => (reload('single'), reload('keyed'), reload('keyed', 'k1')) },
    loads: (load) => ({
      single: load({ args: () => 1, work: (n) => n, every: { ms: 1000, first: 'after' }, done: () => {} }),
      keyed: load({ each: 'ids', concurrency: 1, every: 250, work: () => 1, done: () => {} }),
    }),
  }),
  state<{ data: { ids: string[] } }>()({
    data: { ids: [] },
    loads: (load) => ({
      pollOnce: load({ every: 1000, work: () => 1, done: () => {} }),
      pollImmediate: load({ every: { ms: 1000, first: 'immediately' }, work: () => 1, done: () => {} }),
      pollOff: load({ every: undefined, work: () => 1, done: () => {} }),
      // @ts-expect-error how often is a number of milliseconds, or `{ ms, first }`
      pollBadEvery: load({ every: '1000', work: () => 1, done: () => {} }),
      // @ts-expect-error whose first read is at once or after
      pollBadFirst: load({ every: { ms: 1000, first: 'later' }, work: () => 1, done: () => {} }),
      // @ts-expect-error and which says how often
      pollMissingMs: load({ every: { first: 'after' }, work: () => 1, done: () => {} }),
      // @ts-expect-error a read that is one is one at a time, so it has no number of them to hold to
      capped: load({ concurrency: 2, work: () => 1, done: () => {} }),
    }),
  }),
  state<
    {
      data: { ids: string[] }
      loads: { status: 'single'; backup: 'single'; itemA: 'each'; itemB: 'each' }
      arms: { retry: 'single' }
    },
    Union,
    { REFRESH: { args: {}; answer: undefined } }
  >()({
    data: { ids: [] },
    entered: ({ reload }) => (reload('status'), reload('itemA'), reload('itemA', 'k1'), undefined),
    on: {
      UNION: ({ singleName, eachName }, { reload }) => (reload(singleName), reload(eachName), reload(eachName, 'k1')),
    },
    answers: { REFRESH: (_args, { reload }) => (reload('status'), reload('itemA', 'k1'), undefined) },
    arms: ({ single }) => ({
      retry: single({ after: 100, expired: ({ reload }) => (reload('status'), reload('itemB')) }),
    }),
    loads: (load) => ({
      status: load({
        work: (_input, { progress }: { progress: (update: string) => void }) => (progress('p'), 'ok'),
        progress: (_update, { reload }) => reload('backup'),
        done: (_outcome, { reload }) => reload('itemA', 'k1'),
      }),
      backup: load({ work: () => 1, done: () => {} }),
      itemA: load({ each: 'ids', work: () => 1, done: () => {} }),
      itemB: load({ each: 'ids', work: () => 1, done: () => {} }),
    }),
  }),
]

// ---- What a reader is shown in flight ----

declare const timers: Shown<TimersShape>
declare const typed: Shown<Typed>
declare const plain: Shown<{ data: { n: number } }>
declare const sharing: Shown<{
  states: { a: { calls: { save: 'single' } }; b: { calls: { save: { single: { message: string } } } } }
}>
declare const loading: Shown<Loading>
declare const keyed: Shown<{ calls: { x: 'each' } }>

// holds: publish.in-flight-typed
export const shownInFlight = (): unknown[] => [
  timers.armed.pulse satisfies boolean,
  timers.armed.backoff satisfies boolean,
  timers.armed.inner satisfies boolean,
  timers.armed.flash satisfies Readonly<Record<string, true>>,
  timers.armed.retry satisfies Readonly<Record<string, true>>,
  typed.pending.uploadDirect satisfies number,
  typed.pending.pingEach satisfies Readonly<Record<string, true>>,
  typed.pending.pingSingle satisfies boolean,
  sharing.pending.save satisfies boolean,
  loading.pending.item satisfies Readonly<Record<string, true>>,
  loading.pending.shared satisfies boolean | Readonly<Record<string, true>>,
  // @ts-expect-error a read states beside each other declare as one and for each key is shown as either, not one
  loading.pending.shared satisfies boolean,
  // @ts-expect-error nor the other
  loading.pending.shared satisfies Readonly<Record<string, true>>,
  // @ts-expect-error a timer that is one is shown as whether it is set, not as keys
  timers.armed.pulse satisfies Readonly<Record<string, true>>,
  // @ts-expect-error and one for each key as the keys it is set for, not as whether
  timers.armed.flash satisfies boolean,
  // @ts-expect-error a many call as how many it has, not as whether
  typed.pending.uploadDirect satisfies boolean,
  // @ts-expect-error a state whose shape names no timer shows none
  plain.armed,
  // @ts-expect-error nor any call or read
  plain.pending,
  // @ts-expect-error and what it shows is read, never written
  (timers.armed.pulse = true),
  // @ts-expect-error nor its keys
  (keyed.pending.x['k'] = true),
]

// ---- Names a definition declares once ----

type SameKind = {
  states: { a: { calls: { save: 'single' } }; b: { calls: { save: { single: { message: string } } } } }
}
type Conflicting = { states: { a: { calls: { save: 'single' } }; b: { calls: { save: 'each' } } } }
type DirectShadow = {
  calls: { save: 'single' }
  states: {
    a: { calls: { save: 'single' } }
    b: { calls: { save: 'each' } }
    c: { calls: { other: 'single' }; arms: { save: 'single' } }
  }
}
type DeepShadow = {
  calls: { save: 'single' }
  states: { mid: { states: { idle: {}; leaf: { calls: { save: 'single' } } } } }
}
type SameKindArms = { states: { a: { arms: { retry: 'single' } }; b: { arms: { retry: { single: 'at arm' } } } } }
type ConflictingArms = { states: { a: { arms: { retry: 'single' } }; b: { arms: { retry: 'each' } } } }
type DirectShadowArms = {
  arms: { retry: 'single' }
  states: {
    a: { arms: { retry: 'single' } }
    b: { arms: { retry: 'each' } }
    c: { arms: { other: 'single' }; calls: { retry: 'single' } }
  }
}
type DeepShadowArms = {
  arms: { retry: 'single' }
  states: { mid: { states: { idle: {}; leaf: { arms: { retry: 'single' } } } } }
}
type ShadowLoads = { loads: { status: 'single' }; states: { child: { loads: { status: 'single' } } } }
type CallAndLoad = { calls: { status: 'single' }; loads: { status: 'single' } }
type CallBesideLoad = { states: { a: { calls: { status: 'single' } }; b: { loads: { status: 'single' } } } }
type CallsOnly = { calls: { x: 'single' }; states: { a: {} } }
type CallInA = { states: { a: { calls: { x: 'single' } }; b: {} } }
type LoadAbove = { loads: { x: 'single' }; states: { a: {} } }
type LoadBeside = {
  data: { ids: readonly string[] }
  states: { a: {}; b: { loads: { x: 'each' } } }
}
type LoadBelow = {
  data: { ids: readonly string[] }
  states: { a: { states: { inner: { loads: { x: 'single' } } } }; b: { loads: { x: 'each' } } }
}

// holds: data.names-checked-by-door
export const declaredOnce = [
  inNet<SameKind, never>()({
    initial: 'a',
    states: {
      a: { calls: ({ single }) => ({ save: single('svc', 'PING', { done: () => {} }) }) },
      b: { calls: ({ single }) => ({ save: single('svc', 'COMMIT', { done: () => {} }) }) },
    },
  }),
  inNet<Conflicting, never>()({
    initial: 'a',
    states: {
      a: {
        // @ts-expect-error states that share a call name declare it alike
        calls: ({ single }) => ({ save: single('svc', 'PING', { done: () => {} }) }),
      },
      b: {
        // @ts-expect-error each of them
        calls: ({ each }) => ({ save: each('svc', 'PING', { done: () => {} }) }),
      },
    },
  }),
  inNet<DirectShadow, never>()({
    initial: 'a',
    calls: ({ single }) => ({ save: single('svc', 'PING', { done: () => {} }) }),
    states: {
      a: {
        // @ts-expect-error a state declares no call a state above it declares
        calls: ({ single }) => ({ save: single('svc', 'PING', { done: () => {} }) }),
      },
      b: {
        // @ts-expect-error and that is said of the state below, whatever kind it declares it as
        calls: ({ each }) => ({ save: each('svc', 'PING', { done: () => {} }) }),
      },
      c: {
        // A timer is shown apart from calls, so it may share a name with one
        calls: ({ single }) => ({ other: single('svc', 'PING', { done: () => {} }) }),
        arms: ({ single }) => ({ save: single({ after: 100 }) }),
      },
    },
  }),
  inNet<DeepShadow, never>()({
    initial: 'mid',
    calls: ({ single }) => ({ save: single('svc', 'PING', { done: () => {} }) }),
    states: {
      mid: {
        initial: 'idle',
        states: {
          idle: {},
          leaf: {
            // @ts-expect-error however far above it is declared
            calls: ({ single }) => ({ save: single('svc', 'PING', { done: () => {} }) }),
          },
        },
      },
    },
  }),
  state<SameKindArms>()({
    initial: 'a',
    states: {
      a: { arms: ({ single }) => ({ retry: single({ after: 100 }) }) },
      b: { arms: ({ single }) => ({ retry: single() }) },
    },
  }),
  state<ConflictingArms>()({
    initial: 'a',
    states: {
      a: {
        // @ts-expect-error states that share a timer name declare it alike
        arms: ({ single }) => ({ retry: single({ after: 100 }) }),
      },
      b: {
        // @ts-expect-error each of them
        arms: ({ each }) => ({ retry: each({ after: 100 }) }),
      },
    },
  }),
  inNet<DirectShadowArms>()({
    initial: 'a',
    arms: ({ single }) => ({ retry: single({ after: 100 }) }),
    states: {
      a: {
        // @ts-expect-error a state declares no timer a state above it declares
        arms: ({ single }) => ({ retry: single({ after: 100 }) }),
      },
      b: {
        // @ts-expect-error whatever kind it declares it as
        arms: ({ each }) => ({ retry: each({ after: 100 }) }),
      },
      c: {
        arms: ({ single }) => ({ other: single({ after: 100 }) }),
        calls: ({ single }) => ({ retry: single('svc', 'PING', { done: () => {} }) }),
      },
    },
  }),
  state<DeepShadowArms>()({
    initial: 'mid',
    arms: ({ single }) => ({ retry: single({ after: 100 }) }),
    states: {
      mid: {
        initial: 'idle',
        states: {
          idle: {},
          leaf: {
            // @ts-expect-error however far above it is declared
            arms: ({ single }) => ({ retry: single({ after: 100 }) }),
          },
        },
      },
    },
  }),
  state<ShadowLoads>()({
    initial: 'child',
    loads: (load) => ({ status: load({ work: () => 1, done: () => {} }) }),
    states: {
      child: {
        // @ts-expect-error a state declares no read a state above it declares
        loads: (load) => ({ status: load({ work: () => 1, done: () => {} }) }),
      },
    },
  }),
  state<CallAndLoad>()({
    // @ts-expect-error a call and a read are shown under one name, so a state declares no call named as its read
    calls: ({ single }) => ({ status: single({ work: () => 1 }) }),
    // @ts-expect-error nor a read named as its call
    loads: (load) => ({ status: load({ work: () => 1, done: () => {} }) }),
  }),
  state<CallBesideLoad>()({
    initial: 'a',
    states: {
      a: {
        // @ts-expect-error and states that share a name declare it as a call both or a read both
        calls: ({ single }) => ({ status: single({ work: () => 1 }) }),
      },
      b: {
        // @ts-expect-error each of them
        loads: (load) => ({ status: load({ work: () => 1, done: () => {} }) }),
      },
    },
  }),
  state<CallsOnly>()({
    calls: ({ single }) => ({ x: single({ work: () => 1 }) }),
    // @ts-expect-error a read its shape does not name is checked all the same: none is named as a call beside it
    loads: (load) => ({ x: load({ work: () => 1, done: () => {} }), y: load({ work: () => 1, done: () => {} }) }),
    initial: 'a',
    states: {
      a: {
        // @ts-expect-error nor as one above it
        loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }),
      },
    },
  }),
  state<CallInA>()({
    initial: 'a',
    states: {
      a: { calls: ({ single }) => ({ x: single({ work: () => 1 }) }) },
      b: {
        // @ts-expect-error nor as one in a state beside it
        loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }),
      },
    },
  }),
  state<LoadAbove>()({
    loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }),
    initial: 'a',
    states: {
      a: {
        // @ts-expect-error nor as a read above it
        loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }),
      },
    },
  }),
  state<LoadBelow>()({
    data: { ids: [] },
    // @ts-expect-error nor as a read below it
    loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }),
    initial: 'a',
    states: {
      a: {
        initial: 'inner',
        states: { inner: { loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }) } },
      },
      b: { loads: (load) => ({ x: load({ each: 'ids', work: () => 1, done: () => {} }) }) },
    },
  }),
  state<LoadBeside>()({
    data: { ids: [] },
    initial: 'a',
    states: {
      a: {
        // A read beside one the shape names may share its name, one or for each key, as the kernel allows
        loads: (load) => ({ x: load({ work: () => 1, done: () => {} }) }),
      },
      b: { loads: (load) => ({ x: load({ each: 'ids', work: () => 1, done: () => {} }) }) },
    },
  }),
]

// A call's own work reports only where its state declares what it reports, single, for each key and many alike
type Quiet = { data: { n: number }; calls: { run: 'single'; runEach: 'each'; runMany: 'many' } }
// holds: call.built-by-kind
export const quietWork = [
  state<Quiet>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      run: single({ work: () => 1, done: () => {} }),
      runEach: each({ work: () => 1, done: () => {} }),
      runMany: many({ work: () => 1, done: () => {} }),
    }),
  }),
  state<Quiet>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error work whose state declares no progress has none to report
      run: single({ work: (_input, { progress }) => (progress(1), 1), done: () => {} }),
      // @ts-expect-error for each key
      runEach: each({ work: (_input, { progress }) => (progress(1), 1), done: () => {} }),
      // @ts-expect-error nor many at once
      runMany: many({ work: (_input, { progress }) => (progress(1), 1), done: () => {} }),
    }),
  }),
]

// Sibling states that share a timer of one kind show it as one, armed or not
// holds: publish.in-flight-typed
export const sharedArmed = (shown: Shown<SameKindArms>): boolean => {
  const armed = shown.armed.retry
  // @ts-expect-error it is armed or not, and nothing else
  armed satisfies number
  return armed
}

// An ask that is called reports with what it was called with, and a bare one has nothing it was called with
type Reporting = {
  SAVE: { args: { message: string }; answer: string; progress: number }
  FLUSH: { args: {}; answer: string; progress: number }
}
type ReportingNet = { here: { svc: { events: never; asks: Reporting } }; peers: {}; views: {} }
type ReportingShape = {
  data: { n: number }
  calls: { save: { single: { message: string } }; flush: 'single'; burst: 'many'; byKey: 'each' }
}
// holds: call.built-by-kind
export const askedProgress = [
  defineNet<ReportingNet>().state<ReportingShape>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      save: single('svc', 'SAVE', {
        progress: (update, { input, data }) => ({ data: { n: data.n + update + input.message.length } }),
        done: () => {},
      }),
      flush: single('svc', 'FLUSH', {
        progress: (update, { data }) => ({ data: { n: data.n + update } }),
        done: () => {},
      }),
      // Calling one in flight ignores it or restarts it, and how many may run at once is a number, for an ask too
      burst: many('svc', 'FLUSH', { concurrency: 2, done: () => {} }),
      byKey: each('svc', 'FLUSH', { whenPending: 'restart', concurrency: 2, done: () => {} }),
    }),
  }),
  defineNet<ReportingNet>().state<ReportingShape>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      save: single('svc', 'SAVE', { done: () => {} }),
      // @ts-expect-error a bare call has nothing it was called with to read where it reports
      flush: single('svc', 'FLUSH', { progress: (_update, { input }) => void input, done: () => {} }),
      // @ts-expect-error an ask called many at once is never in flight to be called again
      burst: many('svc', 'FLUSH', { whenPending: 'restart', done: () => {} }),
      // @ts-expect-error how many asks may run at once is a number
      byKey: each('svc', 'FLUSH', { concurrency: '2', done: () => {} }),
    }),
  }),
  defineNet<ReportingNet>().state<ReportingShape>()({
    data: { n: 0 },
    calls: ({ single, each, many }) => ({
      // @ts-expect-error and calling an ask in flight one at a time ignores it or restarts it
      save: single('svc', 'SAVE', { whenPending: 'queue', done: () => {} }),
      flush: single('svc', 'FLUSH', { whenPending: 'ignore', done: () => {} }),
      burst: many('svc', 'FLUSH', { done: () => {} }),
      byKey: each('svc', 'FLUSH', { done: () => {} }),
    }),
  }),
]

// ---- A call whose ask works out whom it asks ----

type TabAsks = {
  SAVE: { args: { text: string }; answer: boolean; progress: number }
  CLOSE: { args: {}; answer: void }
  PIN: { args: {}; answer: void }
}
type PaneAsks = {
  SAVE: { args: { text: string; at: number }; answer: string; refuses: 'busy'; progress: string }
  CLOSE: { args: {}; answer: void }
}
/** A state started for each tab, and one pane, which answer some of the same asks in other shapes. */
declare const tabState: import('../door/index.ts').State<{ data: { title: string } }, { type: 'POKE' }, TabAsks>
declare const paneState: import('../door/index.ts').State<{ data: { side: string } }, never, PaneAsks>
type Workspace = {
  data: { tabs: Readonly<Record<string, string>>; focused: string; pane: boolean; far: 'remote' | 'backup' }
  starts: { tab: import('../door/index.ts').Each<typeof tabState>; pane: typeof paneState }
  calls: { saveTab: { each: { text: string } }; save: { single: { text: string } }; close: 'single'; pin: 'each' }
}
const workspace = { data: { tabs: {}, focused: '', pane: false, far: 'remote' } } as const
const outsideAny = state<Workspace>()
type FarAsks = { GET: { args: { id: number }; answer: string }; PUT: { args: {}; answer: void } }
type BackupAsks = { GET: { args: { id: number; fresh?: boolean }; answer: number; refuses: 'stale' } }
type FarNet = {
  here: { store: { events: never; asks: FarAsks }; cache: { events: never; asks: BackupAsks } }
  peers: { remote: { events: never; asks: FarAsks }; backup: { events: never; asks: BackupAsks } }
  views: {}
}
type Peering = Workspace & { data: { which: 'store' | 'cache' }; calls: { get: 'single'; put: 'single' } }
const peering = defineNet<FarNet>({ peers: { remote: true, backup: true } }).state<Peering>()
const peered = { data: { ...workspace.data, which: 'store' } } as const

/** Whether two types are each the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

// holds: door.call-to-worked-out
export const workedOut = [
  outsideAny({
    ...workspace,
    starts: (start) => ({ tab: start({ each: 'tabs', state: tabState }), pane: start({ state: paneState }) }),
    calls: ({ single, each }) => ({
      // A child by the call's key: its ask, what it is given, how it ends and what it reports are the child's
      saveTab: each((from) => from.child('tab', from.key), 'SAVE', {
        args: (key, input, data) => ({ text: `${key}${input.text}${data.focused}` }),
        progress: (update) => void update.toFixed(),
        done: (ended) => {
          const answer: boolean | undefined = ended.ok ? ended.value : undefined
          const typed: IsAny<typeof ended> = false
          void [answer, typed]
        },
      }),
      // One of two children of other shapes, from the data: an ask both answer, given a value both take, ends as
      // either ends it and reports what either reports
      save: single(
        (from) => (from.input.text === '' ? from.child('pane') : from.child('tab', from.data.focused)),
        'SAVE',
        {
          args: (input) => ({ text: input.text, at: 1 }),
          progress: (update) => {
            const either: Same<typeof update, number | string> = true
            void either
          },
          done: (ended) => {
            const either: Same<Extract<typeof ended, { readonly ok: true }>['value'], boolean | string> = true
            void either
            const answer: boolean | string | undefined = ended.ok ? ended.value : undefined
            const busy: 'busy' | undefined = !ended.ok && ended.failure.kind === 'busy' ? ended.failure.kind : undefined
            void [answer, busy]
          },
        },
      ),
      // What it was called with is read under `input`, where it is called with something
      close: single((from) => (from.data.pane ? from.child('pane') : from.child('tab', from.data.focused)), 'CLOSE', {
        done: () => {},
      }),
      pin: each((from) => from.child('tab', from.key), 'PIN', { done: () => {} }),
    }),
  }),
  peering({
    ...peered,
    starts: (start) => ({ tab: start({ each: 'tabs', state: tabState }), pane: start({ state: paneState }) }),
    calls: ({ single, each }) => ({
      saveTab: each((from) => from.child('tab', from.key), 'SAVE', { args: (_k, input) => input, done: () => {} }),
      save: single((from) => from.child('pane'), 'SAVE', { args: (input) => ({ ...input, at: 0 }), done: () => {} }),
      close: single((from) => from.child('pane'), 'CLOSE', { done: () => {} }),
      pin: each((from) => from.child('tab', from.key), 'PIN', { done: () => {} }),
      // A peer chosen from the data: the ask's args are a value each peer takes, and it ends as either ends it
      get: single((from) => ({ peer: from.data.far }), 'GET', {
        args: () => ({ id: 1 }),
        done: (ended) => {
          const answer: string | number | undefined = ended.ok ? ended.value : undefined
          void answer
        },
      }),
      // And a state of the net named from the data, by its name
      put: single((from) => (from.data.which === 'store' ? from.data.which : 'store'), 'PUT', { done: () => {} }),
    }),
  }),
]

// holds: door.call-to-worked-out
export const workedOutRefused = [
  outsideAny({
    ...workspace,
    starts: (start) => ({ tab: start({ each: 'tabs', state: tabState }), pane: start({ state: paneState }) }),
    calls: ({ single, each }) => ({
      // @ts-expect-error an ask is one every target it may give answers: the pane answers no PIN
      saveTab: each((from) => (from.data.pane ? from.child('pane') : from.child('tab', from.key)), 'PIN', {
        args: () => ({}),
        done: () => {},
      }),
      // @ts-expect-error and is given a value every one of them takes: the pane takes no SAVE without `at`
      save: single((from) => (from.data.pane ? from.child('pane') : from.child('tab', from.data.focused)), 'SAVE', {
        args: (input) => ({ text: input.text }),
        done: () => {},
      }),
      // @ts-expect-error a call that is no `each` has no key to read
      close: single((from) => from.child('tab', from.key), 'CLOSE', { done: () => {} }),
      // @ts-expect-error nor what it was called with, where it is called with nothing
      pin: each((from) => from.child('tab', String(from.input)), 'PIN', { done: () => {} }),
    }),
  }),
  outsideAny({
    ...workspace,
    starts: (start) => ({ tab: start({ each: 'tabs', state: tabState }), pane: start({ state: paneState }) }),
    calls: ({ single, each }) => ({
      // @ts-expect-error a child is one the state starts, by the name it starts it under
      saveTab: each((from) => from.child('tabs', from.key), 'SAVE', { args: (_key, input) => input, done: () => {} }),
      // @ts-expect-error what is started for each key is named with its key
      save: single((from) => from.child('tab'), 'SAVE', { done: () => {} }),
      // @ts-expect-error what `child` gave beside text is held to no one target's types, as for every such form
      close: single((from) => (from.data.pane ? from.child('pane') : from.data.focused), 'CLOSE', { done: () => {} }),
      pin: each(
        (from) => {
          // @ts-expect-error the data is read and never written
          from.data.focused = ''
          return from.child('tab', from.key)
        },
        'PIN',
        { done: () => {} },
      ),
    }),
  }),
  peering({
    ...peered,
    starts: (start) => ({ tab: start({ each: 'tabs', state: tabState }), pane: start({ state: paneState }) }),
    calls: ({ single, each }) => ({
      saveTab: each((from) => from.child('tab', from.key), 'SAVE', { args: (_key, input) => input, done: () => {} }),
      // @ts-expect-error in a net, text that may be any text is no name of it
      save: single((from) => from.data.focused, 'SAVE', { done: () => {} }),
      // @ts-expect-error nor is a name that is none of the net's
      close: single(() => 'nobody', 'CLOSE', { done: () => {} }),
      pin: each((from) => from.child('tab', from.key), 'PIN', { done: () => {} }),
      // @ts-expect-error the peers chosen from asks some of them answer: the backup answers no PUT
      get: single((from) => ({ peer: from.data.far }), 'PUT', { done: () => {} }),
      // @ts-expect-error and is given what every one of them takes: each takes an `id`
      put: single((from) => ({ peer: from.data.far }), 'GET', { args: () => ({ fresh: true }), done: () => {} }),
    }),
  }),
]

// Two peers that each answer GO, given args of their own: a `{ peer }` whose name may be either is a target for each
type GoA = { GO: { args: { a: string }; answer: 'a'; refuses: 'busy' }; ONLY_A: { args: {}; answer: null } }
type GoB = { GO: { args: { b: number }; answer: 'b'; refuses: 'gone' }; ONLY_B: { args: {}; answer: null } }
type GoNet = {
  here: { sa: { events: never; asks: GoA }; sb: { events: never; asks: GoB } }
  peers: { pa: { events: never; asks: GoA }; pb: { events: never; asks: GoB } }
  views: {}
}
type Going = {
  data: { which: 'pa' | 'pb'; name: 'sa' | 'sb' }
  calls: { go: 'single'; named: 'single'; first: 'single'; second: 'single' }
}
const going = defineNet<GoNet>({ peers: { pa: true, pb: true } }).state<Going>()

// holds: door.call-to-worked-out
export const peerOfSeveral = [
  going({
    data: { which: 'pa', name: 'sa' },
    calls: ({ single }) => ({
      // Given a value each peer takes, it ends as either ends it, answered or refused
      go: single((from) => ({ peer: from.data.which }), 'GO', {
        args: () => ({ a: 'x', b: 1 }),
        done: (ended) => {
          const sure: Same<Extract<typeof ended, { ok: true }>['value'], 'a' | 'b'> = true
          void sure
          if (!ended.ok) void (ended.failure.kind === 'busy' || ended.failure.kind === 'gone')
        },
      }),
      named: single((from) => from.data.name, 'GO', { args: () => ({ a: 'x', b: 1 }), done: () => {} }),
      first: single((from) => from.data.name, 'GO', { args: () => ({ a: 'y', b: 2 }), done: () => {} }),
      second: single((from) => ({ peer: from.data.which }), 'GO', { args: () => ({ a: 'y', b: 2 }), done: () => {} }),
    }),
  }),
]

// holds: door.call-to-worked-out
export const peerOfSeveralRefused = [
  going({
    data: { which: 'pa', name: 'sa' },
    calls: ({ single }) => ({
      // @ts-expect-error each peer the name may be is given what it takes: `pb` takes no `{ a }` without `b`
      go: single((from) => ({ peer: from.data.which }), 'GO', { args: () => ({ a: 'x' }), done: () => {} }),
      // @ts-expect-error as each state of the net a name may be is
      named: single((from) => from.data.name, 'GO', { args: () => ({ a: 'x' }), done: () => {} }),
      // @ts-expect-error whichever of them the other is: `sa` takes no `{ b }` without `a`
      first: single((from) => from.data.name, 'GO', { args: () => ({ b: 1 }), done: () => {} }),
      // @ts-expect-error nor does `pa`
      second: single((from) => ({ peer: from.data.which }), 'GO', { args: () => ({ b: 1 }), done: () => {} }),
    }),
  }),
  going({
    data: { which: 'pa', name: 'sa' },
    calls: ({ single }) => ({
      // @ts-expect-error an ask is one each of them answers: `pb` answers no ONLY_A
      go: single((from) => ({ peer: from.data.which }), 'ONLY_A', { done: () => {} }),
      // @ts-expect-error nor `pa` ONLY_B
      named: single((from) => ({ peer: from.data.which }), 'ONLY_B', { done: () => {} }),
      // @ts-expect-error nor `sb` ONLY_A, of the names
      first: single((from) => from.data.name, 'ONLY_A', { done: () => {} }),
      // @ts-expect-error nor `sa` ONLY_B, even with args that never return, which every args type takes
      second: single((from) => from.data.name, 'ONLY_B', {
        args: () => {
          throw new Error('no')
        },
        done: () => {},
      }),
    }),
  }),
]

// ---- A target whose asks are `any` ----

/** Two states of one shape: one that answers GO given `{ a }`, and one whose asks are `any`. */
declare const kaState: import('../door/index.ts').State<
  { data: { s: string } },
  never,
  { GO: { args: { a: string }; answer: null } }
>
declare const kzState: import('../door/index.ts').State<{ data: { s: string } }, never, any>
type Loosely = { data: { f: boolean }; starts: { ka: typeof kaState; kz: typeof kzState }; calls: { go: 'single' } }
const loosely = defineNet<{ here: {}; views: {} }>().state<Loosely>()

// holds: door.call-to-worked-out
export const anyTarget = [
  loosely({
    data: { f: false },
    starts: (start) => ({ ka: start({ state: kaState }), kz: start({ state: kzState }) }),
    calls: ({ single }) => ({
      // A target whose asks are `any` holds what it is asked to nothing, as `any` does anywhere
      go: single((f) => f.child('kz'), 'GO', { args: () => ({ b: 1 }), done: () => {} }),
    }),
  }),
  loosely({
    data: { f: false },
    starts: (start) => ({ ka: start({ state: kaState }), kz: start({ state: kzState }) }),
    calls: ({ single }) => ({
      // Beside a typed one, given by a `? :` this program's types keep as a union, a value `ka` does not take is
      // refused. Where TypeScript's subtype reduction folds the two into the `any` one, `ka` is no target at all
      // @ts-expect-error
      go: single((f) => (f.data.f ? f.child('ka') : f.child('kz')), 'GO', { args: () => ({ b: 1 }), done: () => {} }),
    }),
  }),
  loosely({
    data: { f: false },
    starts: (start) => ({ ka: start({ state: kaState }), kz: start({ state: kzState }) }),
    calls: ({ single }) => ({
      go: single((f) => (f.data.f ? f.child('ka') : f.child('kz')), 'GO', { args: () => ({ a: 'x' }), done: () => {} }),
    }),
  }),
]
