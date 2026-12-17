// What a step's scope gives beside what it says, and how an answer forwards: each refusal under the
// `@ts-expect-error` that fails the build if it compiles, beside what must compile. Nothing here runs.
import { forwarding as untyped } from '../contract/index.ts'
import { type Forwarding, answered, type Each, type Started, type State, state, defineNet } from '../door/index.ts'

type S = { data: { n: number }; states: { a: {}; b: {} } }
type E = { type: 'GO' }
type A = {
  GET: { args: { by: number }; answer: number; refuses: 'missing' }
  SAVE: { args: { text: string }; answer: boolean; progress: { done: number } }
}
const define = state<S, E, A>()
const base = { data: { n: 0 }, initial: 'a', states: { a: {}, b: {} } } as const

/** A state another started, as a typed `child` gives it: reading it gives its value. */
type Kid = Started<{ data: { label: string } }>
declare const kid: Kid

/** A state this one starts, as its shape says: where it may be, what each place holds, what it answers. */
type KidShape = { data: { label: string }; initial: 'idle'; states: { idle: {}; busy: { data: { since: number } } } }
type KidAsks = {
  SAVE: { args: { text: string }; answer: boolean; progress: { done: number } }
  GET: { args: { by: number }; answer: 1 }
}
declare const kidState: State<KidShape, { type: 'POKE' }, KidAsks>
/** One that reports what no ask of this state's does as it saves. */
declare const loudState: State<
  KidShape,
  { type: 'POKE' },
  { SAVE: { args: { text: string }; answer: boolean; progress: string } }
>
/** One that answers no `SAVE`. */
declare const quietState: State<KidShape, { type: 'POKE' }, { GET: { args: { by: number }; answer: 1 } }>
/** A shape that says what it starts: one of the kid, one for each key, and the two that answer otherwise. */
type Starting = {
  data: { n: number; ids: readonly string[] }
  initial: 'a'
  states: { a: {}; b: {} }
  starts: { kid: typeof kidState; kids: Each<typeof kidState>; loud: typeof loudState; quiet: typeof quietState }
}
const starting = { data: { n: 0, ids: [] }, initial: 'a', states: { a: {}, b: {} } } as const
/** A state of that shape with no net: what `child` gives is a `Started`, typed by the shape, as in a net. */
const outside = state<Starting, E, A>()
/** Which of two addresses a program reaches, as it learns at run time. */
declare const early: boolean
/** Whether `T` is `any`, which every assignment to or from it passes. */
type IsAny<T> = 0 extends 1 & T ? true : false

// holds: handler.scope-reads-under
export const reading = [
  define({
    ...base,
    on: {
      GO: (_event, { read, ref, child, snapshot }) => {
        // What the handler was given of its own state is typed by its shape
        const n: number = snapshot.data.n
        void n
        // @ts-expect-error a field is what its shape says
        const wrong: string = snapshot.data.n
        void wrong
        // It and what runs under it may not be running by the time it is read
        void read(ref)?.at
        void read(child('kid'))?.data
        // @ts-expect-error what it reads may not be running, so it may be `undefined`
        void read(child('kid')).data
        const label: string | undefined = read(kid)?.data.label
        void label
        // @ts-expect-error a started state may not be running, so what reading it gives may be `undefined`
        const unsafe: string = read(kid).data.label
        void unsafe
        // @ts-expect-error what reading a started state gives is typed by that state
        const mistyped: number | undefined = read(kid)?.data.label
        void mistyped
        // @ts-expect-error an address is text, or what `child` gave
        void read(5)
      },
    },
  }),
  defineNet<{ here: {}; peers: {}; views: {} }>().state<S, E, A>()({
    ...base,
    on: {
      GO: (_event, { read, child }) => {
        // In a net `child` gives a `Started`, which is what is read: any value, where the shape says nothing of it
        void read(child('kid'))?.at
        void read(child('kid'))?.data['label']
        // @ts-expect-error it may not be running
        void read(child('kid')).at
      },
    },
  }),
  // What a shape says it starts is read as that state's value: where it is, and what each place holds
  defineNet<{ here: {}; peers: {}; views: {} }>().state<Starting, E, A>()({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { read, child }) => {
        const label: string | undefined = read(child('kid'))?.data.label
        const each: string | undefined = read(child('kids', 'a'))?.data.label
        const shown = read(child('kid'))
        const since: number | undefined = shown?.at === 'busy' ? shown.data.since : undefined
        void [label, each, since]
        // @ts-expect-error a place it may be is one its shape says
        void (shown?.at === 'gone')
        // @ts-expect-error a field is held where its shape says, and `since` is only `busy`'s
        void shown?.data.since
        // @ts-expect-error what it holds is of the type its shape says
        const mistyped: number | undefined = read(child('kid'))?.data.label
        // @ts-expect-error it may not be running
        void read(child('kid')).data
        // @ts-expect-error what is read is frozen through
        void (read(child('kid'))!.data.label = '')
        void mistyped
      },
    },
  }),
  // Outside a net as well, by the shape alone
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { read, child }) => {
        const shown = read(child('kid'))
        const since: number | undefined = shown?.at === 'busy' ? shown.data.since : undefined
        const label: string | undefined = read(child('kids', 'a'))?.data.label
        void [since, label]
        // @ts-expect-error a place it may be is one its shape says
        void (shown?.at === 'gone')
        // @ts-expect-error a field is held where its shape says, and `since` is only `busy`'s
        void shown?.data.since
        // @ts-expect-error what it holds is of the type its shape says
        const mistyped: number | undefined = read(child('kid'))?.data.label
        void mistyped
      },
    },
  }),
]

// holds: handler.exit-changes-nothing
export const exiting = [
  define({
    ...base,
    exit: ({ tell, report }) => {
      tell({ peer: 'window' }, { type: 'BYE' })
      void report
    },
    entered: (scope) => {
      // @ts-expect-error a step has no onExit: what its state does as it is left is its exit
      void scope.onExit
    },
    on: {
      GO: (_event, scope) => {
        // @ts-expect-error a handler's neither
        void scope.onExit
      },
    },
    answers: {
      // @ts-expect-error nor an answer's
      GET: (_args, scope) => (void scope.onExit, 1),
    },
  }),
  define({
    ...base,
    // @ts-expect-error an exit is a step, and a promise is no step
    exit: async () => {},
  }),
  define({
    ...base,
    // @ts-expect-error an exit changes nothing of its state, so it gives no change
    exit: () => ({ at: 'b' }),
  }),
]

// holds: handler.no-waiting
export const notWaiting = [
  define({
    ...base,
    entered: (scope) => {
      // @ts-expect-error a step does not wait, so it is given no ask: work asks
      void scope.ask
      // @ts-expect-error nor a sleep: a timer is set and its expiry is a step
      void scope.sleep
      // @ts-expect-error nor outside work to wait for: a two-phase answer's work waits, after the step
      void scope.outside
      // @ts-expect-error nor work to defer to its end
      void scope.defer
      // @ts-expect-error nor a signal: nothing in a step waits to watch one
      void scope.signal
      // @ts-expect-error nor the system's signal: work's own is aborted when the system closes
      void scope.rootSignal
    },
    exit: (scope) => {
      // @ts-expect-error an exit is a step, and is given no ask
      void scope.ask
      // @ts-expect-error nor a sleep
      void scope.sleep
      // @ts-expect-error nor outside work
      void scope.outside
      // @ts-expect-error nor work to defer
      void scope.defer
      // @ts-expect-error nor a signal
      void scope.signal
      // @ts-expect-error nor the system's signal
      void scope.rootSignal
    },
    on: {
      GO: (_event, scope) => {
        // @ts-expect-error a handler is a step, and is given no ask
        void scope.ask
        // @ts-expect-error nor a sleep
        void scope.sleep
        // @ts-expect-error nor outside work
        void scope.outside
        // @ts-expect-error nor work to defer
        void scope.defer
        // @ts-expect-error nor a signal
        void scope.signal
        // @ts-expect-error nor the system's signal
        void scope.rootSignal
      },
    },
    answers: {
      GET: (_args, scope) => {
        // @ts-expect-error an answer is a step: work waits in a two-phase answer
        void scope.ask
        // @ts-expect-error nor a signal: work is given one
        void scope.signal
        // @ts-expect-error nor the system's signal
        void scope.rootSignal
        return 1
      },
    },
  }),
]

/** What another ask forwards: its answer is not this one's. */
declare const another: Forwarding<A['SAVE']>

// holds: answer.forward
export const forwardingUntyped = [
  define({
    ...base,
    answers: (answer) => ({
      // A two-phase answer's prepare and done may forward too
      GET: answer({
        prepare: (args, { forward }) => (args.by > 0 ? forward('other') : args.by),
        work: async (input) => input + 1,
        done: (_outcome, { forward }) => forward('other'),
      }),
      SAVE: answer({
        prepare: (args, { forward }) => (args.text === '' ? answered(forward('other'), { at: 'b' }) : args.text),
        work: async (input) => input.length > 0,
        done: () => true,
      }),
    }),
  }),
  // Without done, prepare may also return forward(...) or answered(forward(...), next)
  define({
    ...base,
    answers: (answer) => ({
      GET: answer({
        prepare: (args, { forward }) => (args.by > 0 ? forward('other') : args.by),
        work: async (input) => input + 1,
      }),
      SAVE: answer({
        prepare: (args, { forward }) => (args.text === '' ? answered(forward('other'), { data: { n: 1 } }) : args.text),
        work: async (input) => input.length > 0,
      }),
    }),
  }),
  // Extracted two-phase answer whose done returns forward(...) or answered(forward(...), next)
  define({
    ...base,
    answers: (answer) => {
      const getShared = answer({
        work: async () => 1,
        done: (outcome, { forward }) => (outcome.ok ? outcome.value : forward('other')),
      })
      const saveShared = answer({
        work: async () => true,
        done: (outcome, { forward }) => (outcome.ok ? outcome.value : answered(forward('other'), { data: { n: 1 } })),
      })
      return { GET: getShared, SAVE: saveShared }
    },
  }),
  define({
    ...base,
    answers: (answer) => ({
      GET: answer({
        // @ts-expect-error what another ask forwards answers within that ask's answer
        prepare: () => another,
        work: async () => 1,
        done: () => 1,
      }),
    }),
  }),
  define({
    ...base,
    answers: {
      // @ts-expect-error what another ask forwards answers within that ask's answer
      GET: () => another,
    },
  }),
  define({
    ...base,
    answers: {
      // @ts-expect-error the contract's `forwarding` is typed by no ask, so it is no typed answer
      GET: () => untyped('other', 'GET', { by: 1 }),
    },
  }),
]

type Pack = {
  here: {
    store: {
      events: never
      asks: {
        GET: { args: { by: number }; answer: 1; refuses: 'missing' }
        SAVE: { args: { text: string }; answer: string }
      }
    }
    wide: { events: never; asks: { GET: { args: { by: number }; answer: number | string } } }
    picky: { events: never; asks: { GET: { args: { by: 1 }; answer: number } } }
    rude: { events: never; asks: { GET: { args: { by: number }; answer: number; refuses: 'missing' | 'other' } } }
    quiet: { events: never }
    slow: { events: never; asks: { SAVE: { args: { text: string }; answer: boolean; progress: { done: number } } } }
    chatty: { events: never; asks: { GET: { args: { by: number }; answer: 1; progress: string } } }
  }
  peers: {
    far: { events: never; asks: { SAVE: { args: { text: string }; answer: boolean; progress: { done: number } } } }
    backend: { events: never; asks: { GET: { args: { by: number }; answer: number } } }
    wrong: { events: never; asks: { GET: { args: { by: number }; answer: string } } }
  }
  views: {}
}
const inNet = defineNet<Pack>({ peers: { far: true, backend: true, wrong: true } }).state<S, E, A>()
const startingInNet = defineNet<Pack>({ peers: { far: true, backend: true, wrong: true } }).state<Starting, E, A>()

// holds: answer.forward
export const forwarding = [
  inNet({ ...base, answers: { GET: (_args, { forward }) => forward('store') } }),
  inNet({ ...base, answers: { GET: (_args, { forward }) => forward({ peer: 'backend' }) } }),
  // A peer by its name, as a state of this system is
  inNet({ ...base, answers: { GET: (_args, { forward }) => forward('backend') } }),
  // A state this one started that its shape says nothing of answers any ask
  inNet({ ...base, answers: { GET: (_args, { forward, child }) => forward(child('kid')) } }),
  // Without a net, any address
  define({ ...base, answers: { GET: (_args, { forward }) => forward('anything') } }),
  inNet({
    ...base,
    answers: {
      GET: (_args, { forward }) => {
        // @ts-expect-error a state whose answer is not within this ask's
        void forward('wide')
        // @ts-expect-error one that does not take this ask's args
        void forward('picky')
        // @ts-expect-error one that may refuse as a kind this ask does not
        void forward('rude')
        // @ts-expect-error one that answers nothing of this name
        void forward('quiet')
        // @ts-expect-error a name the net does not have
        void forward('nobody')
        // @ts-expect-error one that reports what this ask does not, which forwarding would report as this ask's
        void forward('chatty')
        // @ts-expect-error a peer whose answer is another
        void forward({ peer: 'wrong' })
        return forward('store')
      },
      // @ts-expect-error what a state answers under this name is not this ask's answer
      SAVE: (_args, { forward }) => forward('store'),
    },
  }),
  // A state this one started answers what the shape that started it says it answers
  startingInNet({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      GET: (_args, { forward, child }) => forward(child('kid')),
      SAVE: (_args, { forward, child }) => forward(child('kids', 'a')),
    },
  }),
  startingInNet({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error one whose shape says it answers no ask of this name
      SAVE: (_args, { forward, child }) => forward(child('quiet')),
    },
  }),
  // Outside a net, a state this one started answers what the shape that started it says, as in one
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: { GET: (_args, { forward, child }) => forward(child('quiet')) },
  }),
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error one whose shape says it answers no ask of this name
      SAVE: (_args, { forward, child }) => forward(child('quiet')),
    },
  }),
]

// holds: answer.forward-progress
export const passing = [
  // What the other reports is reported again as this ask's, which is what forwarding does in one line
  inNet({ ...base, answers: { SAVE: (_args, { forward }) => forward('slow') } }),
  inNet({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        work: async (args, { ask, progress }) => {
          const ended = await ask('slow', 'SAVE', args, (updates) => {
            for (const update of updates) progress(update)
          })
          return ended.ok ? ended.value : false
        },
      }),
    }),
  }),
  // And so is what a state this one started reports, as the shape that started it says
  startingInNet({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: { SAVE: (_args, { forward, child }) => forward(child('kid')) },
  }),
  startingInNet({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error one that reports what this ask does not, which forwarding would report as this ask's
      SAVE: (_args, { forward, child }) => forward(child('loud')),
    },
  }),
  // Work that asks a state this one started hears what that state's ask reports, as the shape that started it says
  startingInNet({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: (answer) => ({
      SAVE: answer({
        prepare: (args, { child }) => ({ args, kid: child('kid') }),
        work: async ({ args, kid }, { ask, progress }) => {
          const ended = await ask(kid, 'SAVE', args, (updates) => {
            for (const update of updates) progress({ done: update.done })
          })
          // @ts-expect-error what is reported is of the type the started state's ask declares
          await ask(kid, 'SAVE', args, (updates) => updates.map((update) => update.percent))
          // @ts-expect-error what it is asked with is what the shape that started it says the ask takes
          await ask(kid, 'SAVE', { text: 1 })
          // @ts-expect-error how it ends is what the shape that started it says the ask answers
          const wrong: { nope: 1 } = await ask(kid, 'SAVE', args)
          // and it is no `any`, which every assignment passes
          const typed: IsAny<typeof ended> = false
          void [wrong, typed]
          return ended.ok ? ended.value : false
        },
      }),
    }),
  }),
  // And so is what a peer's ask reports, or a state's this one started that its shape says nothing of
  inNet({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        work: async (args, { ask, progress }) => {
          const ended = await ask({ peer: 'far' }, 'SAVE', args, (updates) => {
            for (const update of updates) progress({ done: update.done })
          })
          const started = await ask(kid, 'SAVE', args, (updates) => void updates.length)
          return ended.ok && started.ok ? ended.value : false
        },
      }),
    }),
  }),
  inNet({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        work: async (args, { ask }) => {
          // @ts-expect-error what is reported is of the type the ask declares
          const ended = await ask('slow', 'SAVE', args, (updates) => updates.map((update) => update.percent))
          return ended.ok ? ended.value : false
        },
      }),
    }),
  }),
  // Outside a net as well
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: { SAVE: (_args, { forward, child }) => forward(child('kid')) },
  }),
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error one that reports what this ask does not, which forwarding would report as this ask's
      SAVE: (_args, { forward, child }) => forward(child('loud')),
    },
  }),
]

/** A name typed `any`, which may be any name the shape says it starts. */
declare const anyName: any
/** Any text, which a shape that names what it starts by an index signature takes as one of them. */
declare const text: string

// A name typed any may be any of them: it is given a key or none, and gives an address typed as no state in particular
// holds: door.children-typed
export const childByAny = [
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { child, tell, read }) => {
        const one: Started = child(anyName)
        const each: Started = child(anyName, 'k')
        tell(one, { type: 'ANYTHING' })
        void read(each)?.data
        const typed: IsAny<typeof one> = false
        void typed
        // @ts-expect-error a key is text
        void child(anyName, 5)
        // @ts-expect-error and nothing follows it
        void child(anyName, 'k', 'more')
        // A name the shape says still takes only what it takes
        // @ts-expect-error one for each key needs its key
        void child('kids')
        // @ts-expect-error and one that is one takes none
        void child('kid', 'k')
      },
    },
  }),
  defineNet<{ here: {}; peers: {}; views: {} }>().state<Starting, E, A>()({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { child, tell }) => {
        const one: Started = child(anyName)
        const each: Started = child(anyName, 'k')
        tell(each, { type: 'ANYTHING' })
        const typed: IsAny<typeof one> = false
        void typed
        // @ts-expect-error a key is text
        void child(anyName, 5)
      },
    },
  }),
  // Where the shape names what it starts by an index signature, any text is one of them, of the kind it declares
  state<{ data: { ids: readonly string[] }; starts: Record<string, typeof kidState> }, E, A>()({
    data: { ids: [] },
    starts: (start) => ({ kid: start({ state: kidState }) }),
    on: {
      GO: (_event, { child }) => {
        void child(text)
        void child(anyName)
        // @ts-expect-error so one that is one takes no key
        void child(text, 'k')
        // @ts-expect-error nor where the name is typed any
        void child(anyName, 'k')
      },
    },
  }),
  state<{ data: { ids: readonly string[] }; starts: Record<string, Each<typeof kidState>> }, E, A>()({
    data: { ids: [] },
    starts: (start) => ({ kids: start({ each: 'ids', state: kidState }) }),
    on: {
      GO: (_event, { child }) => {
        void child(text, 'k')
        void child(anyName, 'k')
        // @ts-expect-error and one for each key needs its key
        void child(text)
      },
    },
  }),
]

// What is told a state this one started, and what its work asks of it, outside a net as in one
// holds: door.children-typed
export const reachingOutside = [
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { tell, child }) => {
        tell(child('kid'), { type: 'POKE' })
        // Text that `child` did not give is any address, told any event
        tell('anyone', { type: 'ANYTHING' })
        tell({ peer: 'window' }, { type: 'ANYTHING' })
        // @ts-expect-error what is told a state this one started is what the shape that started it says it takes
        tell(child('kid'), { type: 'NOPE' })
        // @ts-expect-error what `child` gave beside text is held to no one state's types, so it is refused, as in a net
        tell(early ? child('quiet') : 'x', { type: 'NOPE' })
        // @ts-expect-error and so beside a peer
        tell(early ? child('quiet') : { peer: 'far' }, { type: 'NOPE' })
        // @ts-expect-error even where the state it started takes the event
        tell(early ? child('kid') : 'x', { type: 'POKE' })
      },
    },
    answers: (answer) => ({
      SAVE: answer({
        prepare: (args, { child }) => ({ args, kid: child('kid'), to: early ? child('quiet') : 'x' }),
        work: async ({ args, kid, to }, { ask, progress }) => {
          const ended = await ask(kid, 'SAVE', args, (updates) => {
            for (const update of updates) progress({ done: update.done })
          })
          // @ts-expect-error what it is asked with is what the shape that started it says the ask takes
          void (await ask(kid, 'SAVE', { text: 1 }))
          // @ts-expect-error how it ends is what the shape that started it says the ask answers
          const wrong: { nope: 1 } = await ask(kid, 'SAVE', { text: 'x' })
          // and it is no `any`, which every assignment passes
          const typed: IsAny<typeof ended> = false
          void [wrong, typed]
          // @ts-expect-error what `child` gave beside text is held to no one state's types, so it is refused
          void (await ask(to, 'SAVE', { text: 'x' }))
          const one: 1 | undefined = await ask(kid, 'GET', { by: 1 }).then((got) => (got.ok ? got.value : undefined))
          void one
          void (await ask('anyone', 'ANY', 1))
          // @ts-expect-error an ask the shape that started it does not say it answers
          void (await ask(kid, 'NOPE', args))
          // @ts-expect-error what is reported is of the type the started state's ask declares
          void (await ask(kid, 'SAVE', args, (updates) => updates.map((update) => update.percent)))
          return ended.ok ? ended.value : false
        },
      }),
    }),
  }),
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error what `child` gave beside text is held to no one state's types, so it is refused, as in a net
      SAVE: (_args, { forward, child }) => forward(early ? child('quiet') : 'other'),
    },
  }),
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error and so beside a peer
      SAVE: (_args, { forward, child }) => forward(early ? child('quiet') : { peer: 'far' }),
    },
  }),
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    answers: {
      // @ts-expect-error even where the state it started answers the ask
      GET: (_args, { forward, child }) => forward(early ? child('quiet') : 'other'),
      // A program that means text says so, by the address it holds, and is then held to nothing, as any text is
      SAVE: (_args, { forward, child }) => forward(early ? child('quiet').started : 'other'),
    },
  }),
]

/**
 * A state another started, as `child` gives it. No definition is handed one as it is built: this is what a program
 * would hold were it to try.
 */
declare const kidStarted: Started<KidShape, { type: 'POKE' }, KidAsks, 'kid'>
/** A shape that calls one thing, written as an ask. */
type Calling = { data: { n: number }; calls: { save: 'single' } }
const calling = state<Calling, E, A>()
const callingInNet = defineNet<Pack>({ peers: { far: true, backend: true, wrong: true } }).state<Calling, E, A>()

// A call or a load whose `to` is written as a value names whom it asks as it is built, where there is no `child`:
// neither asks a state another started that way. What `child` gave is no text, so it is refused there, as by every
// address held to nothing, and in a net whom it asks is a name of the net or a peer, and so no state another started.
// A call that asks one works out whom it asks as it is made, from a function (calls.ts)
// holds: door.children-typed
export const callingNoChild = [
  calling({
    data: { n: 0 },
    calls: ({ single }) => ({
      // @ts-expect-error what `child` gave is refused where whom a call asks is written as a value and held to nothing
      save: single(kidStarted, 'SAVE', { done: () => {} }),
    }),
  }),
  calling({
    data: { n: 0 },
    calls: ({ single }) => ({
      // The address it holds, as text, is any address, asked any ask, and how it ends is no `any`
      save: single(kidStarted.started, 'SAVE', {
        done: (ended) => {
          const typed: IsAny<typeof ended> = false
          const answer: IsAny<typeof ended extends { readonly value: infer V } ? V : never> = false
          void [typed, answer]
        },
      }),
    }),
  }),
  calling({
    data: { n: 0 },
    calls: ({ single }) => ({ save: single({ work: () => 1 }) }),
    // @ts-expect-error and so is it where a load asks
    loads: (load) => ({ kid: load(kidStarted, 'GET', { args: () => ({ by: 1 }), done: () => {} }) }),
  }),
  callingInNet({
    data: { n: 0 },
    calls: ({ single }) => ({
      save: single('store', 'GET', {
        args: () => ({ by: 1 }),
        // In a net it asks a name, and its answer is what that name's ask answers, and no `any`
        done: (ended) => {
          const answer: 1 | undefined = ended.ok ? ended.value : undefined
          const typed: IsAny<typeof ended extends { readonly value: infer V } ? V : never> = false
          void [answer, typed]
        },
      }),
    }),
  }),
  callingInNet({
    data: { n: 0 },
    calls: ({ single }) => ({
      // @ts-expect-error a state another started is no name of the net
      save: single(kid, 'GET', { args: () => ({ by: 1 }), done: () => {} }),
    }),
  }),
  callingInNet({
    data: { n: 0 },
    calls: ({ single }) => ({ save: single({ work: () => 1 }) }),
    // @ts-expect-error nor where a load asks
    loads: (load) => ({ kid: load(kid, 'GET', { args: () => ({ by: 1 }), done: () => {} }) }),
  }),
]

/** What `child` gives a handler of a state that starts `kid` and `kids`, with no net or in one: the same value. */
type GivenChild = Started<KidShape, { type: 'POKE' }, KidAsks, 'kid'>
type GivenChildren = Started<KidShape, { type: 'POKE' }, KidAsks, 'kids'>

// `child` gives one value, in a net and outside one: what the shape says runs there, and never text, which is never
// put in its place
// holds: door.children-typed
export const oneChild = [
  outside({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { child }) => {
        const kid: GivenChild = child('kid')
        const kids: GivenChildren = child('kids', 'a')
        // @ts-expect-error what `child` gives is no text
        const text: string = child('kid')
        let held = child('kids', 'b')
        // @ts-expect-error and text is no child
        held = 'outside/kids/b'
        // @ts-expect-error nor is a child started under another name, though its state is the same
        held = child('kid')
        void [kid, kids, text, held]
      },
    },
  }),
  startingInNet({
    ...starting,
    starts: (start) => ({
      kid: start({ state: kidState }),
      kids: start({ each: 'ids', state: kidState }),
      loud: start({ state: loudState }),
      quiet: start({ state: quietState }),
    }),
    on: {
      GO: (_event, { child }) => {
        const kid: GivenChild = child('kid')
        const kids: GivenChildren = child('kids', 'a')
        // @ts-expect-error what `child` gives is no text
        const text: string = child('kid')
        let held = child('kids', 'b')
        // @ts-expect-error and text is no child
        held = 'outside/kids/b'
        // @ts-expect-error nor is a child started under another name, though its state is the same
        held = child('kid')
        void [kid, kids, text, held]
      },
    },
  }),
]

/** An answer of a state whose shape says nothing, `{}`, beside one whose shape says what it starts. */
type Runs = { RUN: { args: { text: string }; answer: boolean } }
type StartsKid = { data: {}; starts: { kid: typeof kidState } }

// Work asks what `child` gave as it is, whether the shape says nothing, `state<{}>()`, or says what it starts
// holds: door.children-typed
export const workAsksAChild = [
  state<{}, never, Runs>()({
    answers: (answer) => ({
      RUN: answer({
        prepare: (args, { child }) => ({ args, kid: child('anything') }),
        work: async ({ args, kid }, { ask }) => {
          // A child its shape says nothing of answers any ask, and how it ends is no `any`
          const ended = await ask(kid, 'ANY', args)
          const typed: IsAny<typeof ended> = false
          void typed
          // @ts-expect-error what `child` gave beside text is held to no one target, here as anywhere
          void (await ask(early ? kid : 'other', 'ANY', args))
          return ended.ok
        },
      }),
    }),
  }),
  state<StartsKid, never, Runs>()({
    starts: (start) => ({ kid: start({ state: kidState }) }),
    answers: (answer) => ({
      RUN: answer({
        prepare: (args, { child }) => ({ args, kid: child('kid') }),
        work: async ({ args, kid }, { ask }) => {
          const ended = await ask(kid, 'SAVE', args)
          // @ts-expect-error and one its shape says is held to what that state answers
          void (await ask(kid, 'NOPE', args))
          return ended.ok ? ended.value : false
        },
      }),
    }),
  }),
]
