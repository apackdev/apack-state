// What a state that says what it can reach may tell, ask and follow, and what it is refused, each refusal under
// the `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import { state, defineNet, type Started, type Work } from '../door/index.ts'

type Pack = {
  here: {
    notes: {
      events: { type: 'SAVE'; text: string } | { type: 'CLEAR' }
      asks: { COUNT: { args: { of: string }; answer: number } }
    }
    logs: { events: { type: 'LINE'; line: string } }
  }
  peers: {
    window: { events: { type: 'CHANGED'; n: number } }
    other: { events: { type: 'BYE' } }
    backend: { events: never; asks: { READ: { args: { path: string }; answer: string } } }
  }
  views: {
    notes: { all: { args: { page: number }; rows: readonly string[] }; count: { rows: number } }
  }
}
type S = { data: { n: number; rows: readonly string[] } }
type E = { type: 'GO' }
const peers = { window: true, other: true, backend: true } as const
const define = defineNet<Pack>({ resolve: (name) => `pack/${name}`, peers }).state<S, E>()
const data = { n: 0, rows: [] } as const

// holds: handler.net-checked
export const telling = [
  define({
    data,
    on: {
      GO: (_event, { tell, child, data }) => {
        tell('notes', { type: 'SAVE', text: '' })
        tell('notes', { type: 'CLEAR' })
        tell({ peer: 'window' }, { type: 'CHANGED', n: 1 })
        // A state this one started is told by the address `child` gave
        tell(child('kid'), { type: 'ANY' })
        // @ts-expect-error a name the net does not have
        tell('nobody', { type: 'CLEAR' })
        // @ts-expect-error an event that state does not take
        tell('notes', { type: 'LINE', line: '' })
        // @ts-expect-error an event without what it carries
        tell('notes', { type: 'SAVE' })
        // @ts-expect-error a peer the net does not have
        tell({ peer: 'nobody' }, { type: 'CHANGED', n: 1 })
        // @ts-expect-error an event that peer does not take
        tell({ peer: 'window' }, { type: 'CLEAR' })
        // @ts-expect-error an event without what it carries, told to a peer
        tell({ peer: 'window' }, { type: 'CHANGED' })
        // @ts-expect-error a state of this system is not told as a peer
        tell({ peer: 'notes' }, { type: 'CLEAR' })
        // One of several names is refused, since the event would be held to what any of them takes
        const to = data.n > 0 ? 'notes' : 'logs'
        // @ts-expect-error a name that may be either of two states
        tell(to, { type: 'LINE', line: '' })
        const peer = data.n > 0 ? 'window' : 'other'
        // @ts-expect-error a peer that may be either of two
        tell({ peer }, { type: 'BYE' })
        // @ts-expect-error text that `child` did not give is a name, and is held to the net
        tell('pack/kid' as string, { type: 'ANY' })
        // @ts-expect-error an address is what `child` gave, and nothing a handler can write
        tell({ started: 'pack/kid' }, { type: 'ANY' })
      },
    },
  }),
]

// holds: handler.net-checked
export const asking = [
  define({
    data,
    loads: (load) => ({
      count: load({
        work: async (_input: undefined, { ask }) => {
          const counted = await ask('notes', 'COUNT', { of: 'all' })
          // @ts-expect-error an ask that state does not answer
          void ask('notes', 'DROP', {})
          // @ts-expect-error the arguments of the ask are what it declares
          void ask('notes', 'COUNT', { of: 1 })
          // @ts-expect-error a state that answers nothing
          void ask('logs', 'COUNT', { of: 'all' })
          // @ts-expect-error a name the net does not have
          void ask('nobody', 'COUNT', { of: 'all' })
          const either = Math.random() > 0.5 ? ('notes' as const) : ('logs' as const)
          // @ts-expect-error a name that may be either of two states
          void ask(either, 'COUNT', { of: 'x' })
          // @ts-expect-error an answer is read only once it is known to be one
          void counted.value
          // A peer that says what it answers is asked as a peer
          const read = await ask({ peer: 'backend' }, 'READ', { path: 'a' })
          if (read.ok) read.value satisfies string
          // @ts-expect-error an ask that peer does not answer
          void ask({ peer: 'backend' }, 'COUNT', { of: 'all' })
          // @ts-expect-error the arguments of a peer's ask are what it declares
          void ask({ peer: 'backend' }, 'READ', { path: 1 })
          // @ts-expect-error a peer that answers nothing
          void ask({ peer: 'window' }, 'READ', { path: 'a' })
          // A peer is asked by its name, as a state of this system is
          const named = await ask('backend', 'READ', { path: 'a' })
          if (named.ok) named.value satisfies string
          // @ts-expect-error what a peer answers is what it declares, asked by its name or as a peer
          void ask('backend', 'READ', { path: 1 })
          // @ts-expect-error a state of this system is not asked as a peer
          void ask({ peer: 'notes' }, 'COUNT', { of: 'all' })
          const peer = Math.random() > 0.5 ? ('backend' as const) : ('window' as const)
          // @ts-expect-error a peer that may be either of two
          void ask({ peer }, 'READ', { path: 'a' })
          // @ts-expect-error an address is what `child` gave, and nothing work can write
          void ask({ started: 'pack/kid' }, 'READ', { path: 'a' })
          return counted.ok ? (counted.value satisfies number) : 0
        },
        done: (outcome) => ({ data: { n: outcome.ok ? outcome.value : 0 } }),
      }),
    }),
  }),
]

// A value no program can make is of every type: only what the follow is named for refuses it
declare const anything: never

// holds: handler.net-checked
export const following = [
  define({
    data,
    follows: (follow) => ({
      all: follow({
        feature: 'notes',
        view: 'all',
        from: ['n'],
        args: (d) => ({ page: d.n }),
        updated: (rows) => ({ data: { rows } }),
      }),
      count: follow({ feature: 'notes', view: 'count', updated: (rows) => ({ data: { n: rows } }) }),
      // @ts-expect-error a feature the net does not have
      nobody: follow({ feature: 'nobody', view: 'all', updated: () => {} }),
      // @ts-expect-error a view that feature does not have
      none: follow({ feature: 'notes', view: 'none', updated: () => {} }),
      // @ts-expect-error a view that is given something is not followed without it
      bare: follow({ feature: 'notes', view: 'all', updated: () => {} }),
      wrong: follow({
        feature: 'notes',
        view: 'all',
        // @ts-expect-error what it is given is what the view declares
        args: () => ({ page: 'one' }),
        updated: () => {},
      }),
      rows: follow({
        feature: 'notes',
        view: 'count',
        // @ts-expect-error the rows are what the view declares
        updated: (rows) => ({ data: { rows } }),
      }),
      // @ts-expect-error and a feature named outright is one the net has, whatever entry it is given
      named: follow<'nobody', 'all'>(anything),
    }),
  }),
]

// Work written for no net asks any name, so a state in a net does not take it
const untyped: Work<undefined, number> = async (_input, { ask }) => {
  await ask('nobody', 'DROP', {})
  return 0
}
// holds: handler.net-checked
export const foreign = [
  define({
    data,
    // @ts-expect-error work of no net is not work of this one
    loads: (load) => ({ count: load({ work: untyped, done: () => {} }) }),
  }),
]

// Where two states answer an ask of one name, a name that may be either is still refused
type Both = {
  here: {
    notes: { events: never; asks: { COUNT: { args: { of: string }; answer: number } } }
    logs: { events: never; asks: { COUNT: { args: { since: number }; answer: number } } }
  }
  peers: Record<never, never>
  views: Record<never, never>
}
// holds: handler.net-checked
export const either = [
  defineNet<Both>().state<S, E>()({
    data,
    loads: (load) => ({
      count: load({
        work: async (_input: undefined, { ask }) => {
          await ask('logs', 'COUNT', { since: 0 })
          const to = Math.random() > 0.5 ? ('notes' as const) : ('logs' as const)
          // @ts-expect-error a name that may be either of two states that answer it
          await ask(to, 'COUNT', { of: 'x' })
        },
        done: () => {},
      }),
    }),
  }),
]

// Work written for a smaller net is not work of a larger one, nor the other way
type Small = { here: Pick<Pack['here'], 'notes'>; peers: Record<never, never>; views: Record<never, never> }
const small: Work<undefined, number, never, Small> = async (_input, { ask }) => {
  const counted = await ask('notes', 'COUNT', { of: 'all' })
  return counted.ok ? counted.value : 0
}
const whole: Work<undefined, number, never, Pack> = async () => 0
// holds: handler.net-checked
export const sized = [
  define({
    data,
    // @ts-expect-error work of a smaller net is not work of this one
    loads: (load) => ({ count: load({ work: small, done: () => {} }) }),
  }),
  defineNet<Small>().state<S, E>()({
    data,
    // @ts-expect-error work of a larger net is not work of this one
    loads: (load) => ({ count: load({ work: whole, done: () => {} }) }),
  }),
  define({ data, loads: (load) => ({ count: load({ work: whole, done: () => {} }) }) }),
]

// An address `child` gave may be kept, and told from a later handler
type Keeps = { data: { kid: Started | null } }
export const kept = [
  defineNet<Pack>({ peers }).state<Keeps, { type: 'KEEP' } | { type: 'TELL' }>()({
    data: { kid: null },
    on: {
      KEEP: (_event, { child }) => ({ data: { kid: child('kid') } }),
      TELL: (_event, { tell, data }) => {
        if (data.kid !== null) tell(data.kid, { type: 'ANY' })
      },
    },
  }),
]

// What a started state refuses as is read by its kind, which its address does not say
export const refusedByAStarted = defineNet<Pack>({ peers }).state<Keeps, { type: 'KEEP' }>()({
  data: { kid: null },
  loads: (load) => ({
    read: load({
      from: ['kid'],
      args: (data) => data.kid,
      work: async (kid: Started, { ask }) => {
        const read = await ask(kid, 'READ', { path: 'a' })
        return !read.ok && read.failure.kind === 'busy' ? 1 : 0
      },
      done: () => {},
    }),
  }),
})

// A state that says nothing of what it can reach is held to nothing, but what `child` gives is no text there either
export const open = [
  state<{ data: { n: number } }, { type: 'GO' }>()({
    data: { n: 0 },
    on: {
      GO: (_event, { child, tell }) => {
        let to = child('kid')
        // @ts-expect-error so text is not put in its place, outside a net as in one
        if (Math.random() > 0.5) to = 'elsewhere'
        tell(to, { type: 'X' })
      },
    },
  }),
]

// An ask says the kinds it may refuse as, and what a refusal of each carries; whoever asked reads it by its kind
type Filed = {
  here: {
    files: {
      events: never
      asks: {
        READ: { args: { path: string }; answer: string; refuses: { missing: { path: string }; busy: {} } }
        LIST: { answer: readonly string[]; refuses: 'denied' | 'busy' }
        PING: { answer: true }
      }
    }
  }
  peers: {}
  views: {}
}
type FileAsks = Filed['here']['files']['asks']
// holds: answer.refusals-typed
export const refusing = [
  defineNet<Filed>().state<{ data: { n: number } }, never, FileAsks>()({
    data: { n: 0 },
    answers: {
      READ: (args, { refuse }) => {
        if (args.path === '') return refuse('missing', 'no such file', { path: args.path })
        if (args.path === 'x') return refuse('busy', 'it is being written')
        // @ts-expect-error a kind the ask does not declare
        void refuse('denied', 'no')
        // @ts-expect-error a refusal without what its kind carries
        void refuse('missing', 'no such file')
        // @ts-expect-error what a refusal of that kind carries is what it declares
        void refuse('missing', 'no such file', { path: 1 })
        // @ts-expect-error a kind that carries nothing is given nothing
        void refuse('busy', 'it is being written', { path: '' })
        return 'text'
      },
      LIST: (_args, { refuse }) => {
        // @ts-expect-error a kind the ask does not name
        void refuse('missing', 'no')
        return refuse('denied', 'no')
      },
      // @ts-expect-error an ask that declares no refusal refuses as nothing
      PING: (_args, { refuse }) => (refuse('busy', 'no'), true as const),
    },
    loads: (load) => ({
      text: load({
        work: async (_input: undefined, { ask }) => {
          const read = await ask('files', 'READ', { path: 'a' })
          if (read.ok) return read.value
          const { failure } = read
          if (failure.kind === 'missing') return failure.path satisfies string
          // @ts-expect-error what one kind carries is not there to read of another
          void failure.path
          // @ts-expect-error a kind the ask does not declare and no ask ends as
          if (failure.kind === 'denied') return ''
          const listed = await ask('files', 'LIST')
          if (!listed.ok)
            listed.failure.kind satisfies
              | 'denied'
              | 'busy'
              | 'failed'
              | 'abandoned'
              | 'unavailable'
              | 'gone'
              | 'unconfirmed'
              | 'lost'
          return failure.kind satisfies
            | 'busy'
            | 'failed'
            | 'abandoned'
            | 'unavailable'
            | 'gone'
            | 'unconfirmed'
            | 'lost'
        },
        done: () => undefined,
      }),
    }),
  }),
]

// A net that says nothing of peers has none: its states are told by name, and no peer is
type Bare = { here: { logs: { events: { type: 'LINE'; line: string } } }; views: {} }
// holds: handler.net-checked
export const bare = [
  defineNet<Bare>().state<S, E>()({
    data,
    on: {
      GO: (_event, { tell }) => {
        tell('logs', { type: 'LINE', line: 'x' })
        // @ts-expect-error a peer of a net that has none
        tell({ peer: 'logs' }, { type: 'LINE', line: 'x' })
      },
    },
  }),
]

// A net that declares no peers has none to tell
type Alone = {
  here: { logs: { events: { type: 'LINE'; line: string } } }
  peers: Record<never, never>
  views: Record<never, never>
}
// holds: handler.net-checked
export const alone = [
  defineNet<Alone>().state<S, E>()({
    data,
    on: {
      GO: (_event, { tell }) => {
        tell('logs', { type: 'LINE', line: '' })
        // @ts-expect-error a peer, whatever its name
        tell({ peer: 'runHistory' }, { type: 'ANY' })
      },
    },
  }),
]

// A net may write its peers as optional: they are told and asked as peers all the same, and a name it does not declare
// is no peer
type Optional = {
  here: { logs: { events: { type: 'LINE'; line: string } } }
  peers?: {
    window: { events: { type: 'CHANGED'; n: number } }
    backend: { events: never; asks: { READ: { args: { path: string }; answer: string } } }
  }
  views: Record<never, never>
}
// holds: handler.net-checked
export const optional = [
  defineNet<Optional>({ peers: { window: true, backend: true } }).state<S, E>()({
    data,
    on: {
      GO: (_event, { tell }) => {
        tell('window', { type: 'CHANGED', n: 1 })
        tell({ peer: 'window' }, { type: 'CHANGED', n: 1 })
        // @ts-expect-error an event that peer does not take
        tell('window', { type: 'LINE', line: '' })
        // @ts-expect-error a peer it does not declare
        tell({ peer: 'runHistory' }, { type: 'ANY' })
      },
    },
    loads: (load) => ({
      read: load({
        work: async (_input, { ask }) => {
          const read = await ask('backend', 'READ', { path: '/' })
          return read.ok ? read.value : ''
        },
        done: () => {},
      }),
    }),
  }),
]
// holds: handler.net-checked
export const listsEachPeer = (): void => {
  // @ts-expect-error what the definition says it can reach lists each peer it declares
  void defineNet<Optional>({ peers: { window: true } }).state
  // @ts-expect-error and is given wherever the net declares a peer, written optional or not
  void defineNet<Optional>().state
}

// What an answer's work asks is held to the net as what a read's work asks is
type Stops = { STOP: { args: { id: string }; answer: { id: string } } }
type Bus = {
  here: { bus: { events: never; asks: { STOPPED: { args: { id: string }; answer: boolean } } } }
  peers: Record<never, never>
  views: Record<never, never>
}
const bus = defineNet<Bus>().state<S, E, Stops>()
// holds: handler.net-checked
export const answering = [
  bus({
    data,
    answers: (answer) => ({
      STOP: answer({
        work: async ({ id }, { ask }) => {
          const stopped = await ask('bus', 'STOPPED', { id })
          return stopped.ok && stopped.value
        },
        done: (_outcome, { args }) => ({ id: args.id }),
      }),
    }),
  }),
  bus({
    data,
    answers: (answer) => ({
      STOP: answer({
        work: async ({ id }, { ask }) => {
          // @ts-expect-error the arguments of the ask are what it declares
          const stopped = await ask('bus', 'STOPPED', { id: id.length })
          return stopped.ok && stopped.value
        },
        done: (_outcome, { args }) => ({ id: args.id }),
      }),
    }),
  }),
]
