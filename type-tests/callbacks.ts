// Every function a definition gives is called unbound, as `this: void`: one that declares a `this` to read does not
// compile, wherever it goes. Each refusal is under the `@ts-expect-error` that fails the build if it compiles.
// Nothing here runs.
import { given } from '../contract/index.ts'
import { state, defineNet, type ArmBuilt, type Called, type Nothing } from '../door/index.ts'

type S = { data: { n: number; keys: string[] }; states: { a: {}; b: {} } }
type E = { type: 'GO' }
type A = { READ: { args: {}; answer: number }; LATER: { args: {}; answer: number } }
type I = { type: 'TICK' }
const define = state<S, E, A, I>()
const data: S['data'] = { n: 0, keys: [] }
const base = { data, initial: 'a', states: { a: {}, b: {} } } as const
type Bound = { readonly a: number }
const counts = (_input: undefined, { progress }: { progress: (update: number) => void }): void => progress(1)
const progressing = state<S & { progress: number }, E, A, I>()
const kid = state<{ given: { id: string } }>()({ data: { id: given } })
const quiet = state<{ data: { n: number } }>()({ data: { n: 0 } })
type Notes = {
  here: {}
  peers: {}
  views: { notes: { all: { args: { page: number }; rows: number }; count: { rows: number } } }
}
const inNet = defineNet<Notes>().state<S, E, A, I>()
const timed = state<S & { arms: { idle: 'single'; each: 'each' } }, E, A, I>()
const calling = state<S & { calls: { one: 'single'; keyed: 'each' } }, E, A, I>()
// What each builder makes, as a function declaring a `this` would return it
declare const single: () => ArmBuilt<'single', 'declared'>
declare const each: () => ArmBuilt<'each', 'declared'>
declare const one: () => Called<'single', Nothing>
declare const keyed: () => Called<'each', Nothing>
const either = state<{ data: S['data']; initial: 'a' | 'b'; states: { a: {}; b: {} } }>()

// holds: handler.called-unbound
export const unbound = [
  define({
    ...base,
    // @ts-expect-error `initial` is called unbound, so it cannot declare a `this`
    initial(this: Bound) {
      return this.a > 0 ? 'a' : 'b'
    },
  }),
  define({
    ...base,
    // @ts-expect-error nor can `entered`
    entered(this: Bound) {
      void this.a
      return undefined
    },
  }),
  define({
    ...base,
    on: {
      // @ts-expect-error nor a handler of an event
      GO(this: Bound) {
        void this.a
      },
    },
  }),
  define({
    ...base,
    internal: {
      // @ts-expect-error nor of one the state raised
      TICK(this: Bound) {
        void this.a
      },
    },
  }),
  define({
    ...base,
    answers: {
      // @ts-expect-error nor an answer
      READ(this: Bound) {
        return this.a
      },
    },
  }),
  define({
    ...base,
    // @ts-expect-error nor the function a table is built in
    answers(this: Bound) {
      void this.a
      return {}
    },
  }),
  define({
    ...base,
    answers: (answer) => ({
      READ: answer({
        // @ts-expect-error nor the phases of a two-phase answer
        prepare(this: Bound) {
          return this.a
        },
        work: (input) => input,
        done: () => 1,
      }),
      LATER: answer({
        // @ts-expect-error its work
        work(this: Bound) {
          return this.a
        },
        done: () => 1,
      }),
    }),
  }),
  define({
    ...base,
    answers: (answer) => ({
      READ: answer({
        work: () => 1,
        // @ts-expect-error or its done
        done(this: Bound) {
          return this.a
        },
      }),
    }),
  }),
  timed({
    ...base,
    // @ts-expect-error nor the function timers are built in
    arms(this: Bound) {
      void this.a
      return { idle: single(), each: each() }
    },
  }),
  timed({
    ...base,
    arms: (arm) => ({
      idle: arm.single({
        after: 1,
        // @ts-expect-error nor what runs when a timer expires
        expired(this: Bound) {
          void this.a
        },
      }),
      each: arm.each({ after: 1 }),
    }),
  }),
  timed({
    ...base,
    arms: (arm) => ({
      idle: arm.single({ after: 1 }),
      each: arm.each({
        after: 1,
        // @ts-expect-error or one for each key
        expired(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  calling({
    ...base,
    // @ts-expect-error nor the function calls are built in
    calls(this: Bound) {
      void this.a
      return { one: one(), keyed: keyed() }
    },
  }),
  calling({
    ...base,
    calls: (call) => ({
      one: call.single({
        // @ts-expect-error nor what a call hands its work
        args(this: Bound) {
          return this.a
        },
        work: (n) => n,
      }),
      keyed: call.each({ work: () => 1 }),
    }),
  }),
  calling({
    ...base,
    calls: (call) => ({
      one: call.single({
        work: counts,
        // @ts-expect-error nor what takes what a call's work reports
        progress(this: Bound) {
          void this.a
        },
      }),
      keyed: call.each({ work: () => 1 }),
    }),
  }),
  calling({
    ...base,
    calls: (call) => ({
      one: call.single({ work: () => 1 }),
      keyed: call.each({
        work: () => 1,
        // @ts-expect-error nor a call's done
        done(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  calling({
    ...base,
    calls: (call) => ({
      one: call.single<Nothing>('peer', 'READ', {
        // @ts-expect-error nor the done of a call that asks
        done(this: Bound) {
          void this.a
        },
      }),
      keyed: call.each({ work: () => 1 }),
    }),
  }),
  define({
    ...base,
    // @ts-expect-error nor the function what is held is built in
    holds(this: Bound) {
      void this.a
      return {}
    },
  }),
  define({
    ...base,
    holds: (hold) => ({
      w: hold({
        // @ts-expect-error nor what acquires
        acquire(this: Bound) {
          return this.a
        },
        release: () => {},
      }),
    }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      w: hold({
        acquire: () => 1,
        // @ts-expect-error or releases
        release(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  define({
    ...base,
    // @ts-expect-error nor the function a run is built in
    run(this: Bound) {
      void this.a
      return undefined as never
    },
  }),
  define({
    ...base,
    run: (run) =>
      run({
        // @ts-expect-error nor its args
        args(this: Bound) {
          return this.a
        },
        work: (n) => n,
      }),
  }),
  define({
    ...base,
    run: (run) =>
      run({
        work: () => 1,
        // @ts-expect-error nor its done
        done(this: Bound) {
          void this.a
        },
      }),
  }),
  define({
    ...base,
    write: (write) =>
      write({
        // @ts-expect-error nor the work of a write
        work(this: Bound) {
          return this.a
        },
        done: () => {},
      }),
  }),
  define({
    ...base,
    // @ts-expect-error nor the function a table of starts is built in
    starts(this: Bound) {
      void this.a
      return {}
    },
  }),
  define({
    ...base,
    // @ts-expect-error nor the function views are followed in
    follows(this: Bound) {
      void this.a
      return {}
    },
  }),
  define({
    ...base,
    follows: (follow) => ({
      v: follow({
        feature: 'f',
        view: 'v',
        // @ts-expect-error nor what is given the rows
        updated(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  define({
    ...base,
    // @ts-expect-error nor the function a table of reads is built in
    loads(this: Bound) {
      void this.a
      return {}
    },
  }),
  define({
    ...base,
    loads: (load) => ({
      read: load({
        from: ['n'],
        // @ts-expect-error nor a read's args
        args(this: Bound) {
          return this.a
        },
        work: (n) => n,
        done: () => {},
      }),
    }),
  }),
  define({
    ...base,
    loads: (load) => ({
      read: load({
        work: () => 1,
        // @ts-expect-error nor its done
        done(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      w: hold({
        acquire: () => 1,
        release: () => {},
        // @ts-expect-error nor what runs once it is held
        acquired(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      w: hold({
        acquire: () => 1,
        release: () => {},
        // @ts-expect-error or could not be
        failed(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  progressing({
    ...base,
    run: (run) =>
      run({
        work: (_input, { progress }) => progress(1),
        // @ts-expect-error nor what takes what work reports
        progress(this: Bound) {
          void this.a
        },
      }),
  }),
  define({
    ...base,
    starts: (start) => ({
      kid: start({
        from: ['n'],
        // @ts-expect-error nor what a started state is given
        args(this: Bound) {
          return { id: String(this.a) }
        },
        state: kid,
      }),
    }),
  }),
  define({
    ...base,
    follows: (follow) => ({
      v: follow({
        feature: 'f',
        view: 'v',
        from: ['n'],
        // @ts-expect-error nor what a view is given
        args(this: Bound) {
          return this.a
        },
        updated: () => {},
      }),
    }),
  }),
  define({
    ...base,
    loads: (load) => ({
      read: load({
        work: counts,
        // @ts-expect-error nor what takes what a read reports
        progress(this: Bound) {
          void this.a
        },
        done: () => {},
      }),
    }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      w: hold({
        // @ts-expect-error nor what acquiring is given
        args(this: Bound) {
          return this.a
        },
        acquire: () => 1,
        release: () => {},
      }),
    }),
  }),
  define({
    ...base,
    // @ts-expect-error nor the function a write is built in
    write(this: Bound) {
      void this.a
      return undefined as never
    },
  }),
  define({
    ...base,
    write: (write) =>
      write({
        work: () => 1,
        // @ts-expect-error nor a write's done
        done(this: Bound) {
          void this.a
        },
      }),
  }),
  define({
    ...base,
    starts: (start) => ({
      quiet: start({
        // @ts-expect-error nor what a state that is given nothing is started with
        args(this: Bound) {
          void this.a
          return {}
        },
        state: quiet,
      }),
    }),
  }),
  inNet({
    ...base,
    follows: (follow) => ({
      v: follow({
        feature: 'notes',
        view: 'all',
        // @ts-expect-error nor what a view the net names is given
        args(this: Bound) {
          return { page: this.a }
        },
        updated: () => {},
      }),
    }),
  }),
  inNet({
    ...base,
    follows: (follow) => ({
      v: follow({
        feature: 'notes',
        view: 'count',
        // @ts-expect-error where what it is given may be left out
        args(this: Bound) {
          void this.a
          return undefined
        },
        updated: () => {},
      }),
    }),
  }),
  inNet({
    ...base,
    follows: (follow) => ({
      v: follow({
        feature: 'notes',
        view: 'count',
        // @ts-expect-error nor what is given its rows
        updated(this: Bound) {
          void this.a
        },
      }),
    }),
  }),
  either({
    data,
    // @ts-expect-error nor `initial` where the shape says it may start in one of several
    initial(this: Bound) {
      return this.a > 0 ? 'a' : 'b'
    },
    states: { a: {}, b: {} },
  }),
  define({
    ...base,
    // @ts-expect-error nor an exit
    exit(this: Bound) {
      void this.a
      return undefined
    },
  }),
  // A method that declares no `this` is taken wherever a function goes
  define({
    ...base,
    initial(data) {
      return data.n > 0 ? 'a' : 'b'
    },
    on: {
      GO() {
        return { at: 'b' }
      },
    },
    answers: {
      READ(_args, { data }) {
        return data.n
      },
    },
    exit() {
      return undefined
    },
  }),
]
