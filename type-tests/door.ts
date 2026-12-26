// Programs the door must refuse, each under the `@ts-expect-error` that fails the build if it compiles, beside ones
// it must take. Nothing here runs.
import { type Def, given } from '../contract/index.ts'
import { answered, prepared, state } from '../door/index.ts'

type S = {
  data: { n: number }
  states: {
    a: { data: { c: number } }
    b: { given: { id: string }; states: { x: { given: { tag: string } } } }
  }
}
type E = { type: 'INC' } | { type: 'GO'; id: string }
type A = {
  GET: { args: { by: number }; answer: number }
  SAVE: { args: { text: string }; answer: boolean }
}
const define = state<S, E, A>()
// A state whose own work says how far it is
const counting = state<S & { progress: number }, E, A>()
// An ask whose work tells whoever asked how far it is
type Reporting = A & { SAVE: { progress: { done: number } } }
// Asks whose answers are declared as any value at all
type Loose = { GET: { answer: unknown }; SAVE: { answer: any } }
const loose = state<S, E, Loose>()
const a = { data: { c: 0 } } as const
const b = { data: { id: given }, initial: 'x', states: { x: { data: { tag: given } } } } as const
const base = { data: { n: 0 }, initial: 'a', states: { a, b } } as const

// holds: handler.synchronous
export const synchronous = [
  define({
    ...base,
    // @ts-expect-error a handler of an event gives a change or nothing, and a promise is neither
    on: { INC: async () => {} },
  }),
  define({
    ...base,
    // @ts-expect-error a handler of an ask gives its answer, and a promise of one is not one
    answers: { GET: async () => 1 },
  }),
  define({
    ...base,
    // @ts-expect-error what a state does as it is entered is done when it returns
    entered: async () => {},
  }),
  define({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        work: async ({ text }) => text.length,
        // @ts-expect-error done is a step, and work is where a promise goes
        done: async () => true,
      }),
    }),
  }),
  loose({
    ...base,
    // @ts-expect-error an answer declared as any value is still not a promise of one
    answers: { GET: async () => 1 },
  }),
  loose({
    ...base,
    // @ts-expect-error nor is one declared as `any`
    answers: { SAVE: async () => 1 },
  }),
  loose({
    ...base,
    answers: (answer) => ({
      GET: answer({
        work: async () => 1,
        // @ts-expect-error nor is what done gives
        done: async () => 1,
      }),
    }),
  }),
  loose({
    ...base,
    // @ts-expect-error nor is a promise an answer given at once, whatever the answer is declared as
    answers: { GET: () => answered(Promise.resolve(1)) },
  }),
  loose({
    ...base,
    // A field named `then` is data: nothing treats a value whose `then` is not a function as a promise
    answers: {
      GET: () => answered({ first: 'a', ['then' as const]: 'b' }),
      SAVE: () => ({ ['then' as const]: { after: 1 } }),
    },
  }),
  loose({
    ...base,
    // @ts-expect-error and a value whose `then` is a function is what would be awaited
    answers: { GET: () => answered({ ['then' as const]: () => {} }) },
  }),
  loose({
    ...base,
    answers: (answer) => ({
      GET: answer({
        // @ts-expect-error nor is one what prepare hands its work
        prepare: () => prepared(Promise.resolve(1)),
        work: (input) => input,
        done: () => 1,
      }),
    }),
  }),
  loose({
    ...base,
    answers: (answer) => ({
      GET: () => ({ rows: [1] }),
      SAVE: answer({ work: async () => 1, done: (outcome) => (outcome.ok ? outcome.value : null) }),
    }),
  }),
  define({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        // @ts-expect-error prepare is a step, so what it hands the work is not a promise
        prepare: async ({ text }) => text.length,
        work: (length) => length,
        done: () => true,
      }),
    }),
  }),
  define({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        prepare: ({ text }) => text.length,
        work: (length) => length + 1,
        done: (outcome) => outcome.ok && outcome.value > 1,
      }),
    }),
  }),
  state<S, E, A, { type: 'TICK' }>()({
    ...base,
    // @ts-expect-error a handler of what the state raised is a step as any other
    internal: { TICK: async () => {} },
  }),
  state<S & { arms: { idle: 'single' } }, E, A>()({
    ...base,
    // @ts-expect-error and so is what runs when a timer expires
    arms: ({ single }) => ({ idle: single({ after: 1, expired: async () => {} }) }),
  }),
  state<S & { calls: { save: 'single' } }, E, A>()({
    ...base,
    // @ts-expect-error and what runs when a call is done
    calls: ({ single }) => ({ save: single({ work: () => 1, done: async () => {} }) }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      // @ts-expect-error and what runs when something is held
      w: hold({ acquire: () => 1, release: () => {}, acquired: async () => {} }),
    }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      // @ts-expect-error or could not be
      w: hold({ acquire: () => 1, release: () => {}, failed: async () => {} }),
    }),
  }),
  define({
    ...base,
    // @ts-expect-error and the done of a write
    write: (write) => write({ work: () => 1, done: async () => {} }),
  }),
  define({
    ...base,
    // @ts-expect-error what a run is given is made in a step
    run: (run) => run({ args: async (data) => data.n, work: (input) => input }),
  }),
  define({
    ...base,
    // @ts-expect-error and so is what a write is given
    write: (write) => write({ args: async (data) => data.n, work: (input) => input, done: () => {} }),
  }),
  define({
    ...base,
    holds: (hold) => ({
      // @ts-expect-error and what acquiring is given
      w: hold({ args: async (data) => data.n, acquire: (input) => input, release: () => {} }),
    }),
  }),
  define({
    ...base,
    run: (run) => run({ args: (data) => data.n, work: (n) => n + 1 }),
    holds: (hold) => ({
      w: hold({ args: (data) => ({ n: data.n }), acquire: (input) => input.n, release: () => {} }),
    }),
    states: {
      b,
      a: { ...a, write: (write) => write({ args: (data) => data.c, work: (c) => c + 1, done: () => {} }) },
    },
  }),
  define({
    ...base,
    on: { INC: () => {}, GO: () => ({ data: { n: 1 } }) },
    answers: (answer) => ({
      GET: ({ by }, { data }) => data.n + by,
      SAVE: answer({
        work: async ({ text }) => text.length,
        done: (outcome) => outcome.ok && outcome.value > 0,
      }),
    }),
  }),
]

// holds: data.follows-the-path
export const followsThePath = [
  define({
    ...base,
    // @ts-expect-error a handler reads no field of a state below its own
    on: { INC: (_event, { data }) => ({ data: { n: data.c } }) },
  }),
  define({
    ...base,
    states: {
      b,
      // @ts-expect-error a handler writes no field of a state off its path
      a: { ...a, on: { INC: () => ({ data: { id: 'other' } }) } },
    },
  }),
  define({
    ...base,
    // @ts-expect-error a move into a state gives the field it marks as given
    on: { INC: () => ({ at: 'b' }) },
  }),
  define({
    ...base,
    // @ts-expect-error and the fields of every state it enters on the way
    on: { GO: (event) => ({ at: 'b.x', data: { id: event.id } }) },
  }),
  define({
    ...base,
    // @ts-expect-error nor without the fields of the states below it, one of which is entered with it
    on: { GO: (event) => ({ at: 'b', data: { id: event.id } }) },
  }),
  define({
    ...base,
    on: { INC: () => ({ at: 'a' }), GO: (event) => ({ at: 'b', data: { id: event.id, tag: 't' } }) },
  }),
  define({
    ...base,
    // @ts-expect-error a move names a state there is
    on: { INC: () => ({ at: 'c' }) },
  }),
  define({
    ...base,
    states: {
      a,
      // @ts-expect-error a field marked as given has no value to start with
      b: { ...b, data: { id: 'x' } },
    },
  }),
  define({
    ...base,
    on: { GO: (event) => ({ at: 'b.x', data: { id: event.id, tag: 't' } }) },
    states: {
      // A state above the one entered is not entered, so its field is not given again
      b: { ...b, on: { INC: () => ({ at: 'b.x', data: { tag: 't' } }) } },
      a: { ...a, on: { INC: (_event, { data }) => ({ data: { c: data.c + data.n } }) } },
    },
  }),
]

// Children that mark one field with two types: which of them a move into their parent enters is what its type says
type Two = { states: { idle: {}; p: { states: { a: { given: { id: string } }; b: { given: { id: number } } } } } }
type First = { states: { idle: {}; p: { initial: 'a'; states: Two['states']['p']['states'] } } }
type Missing = { states: { idle: {}; p: { initial: 'aa'; states: Two['states']['p']['states'] } } }
type PartlyMissing = { states: { idle: {}; p: { initial: 'a' | 'aa'; states: Two['states']['p']['states'] } } }
type Either = { states: { idle: {}; p: { initial: 'a' | 'b'; states: Two['states']['p']['states'] } } }
const p = { initial: 'a', states: { a: { data: { id: given } }, b: { data: { id: given } } } } as const
// Children given different fields, the same fields, and one of them none
type Apart = { states: { idle: {}; p: { states: { a: { given: { x: string } }; b: { given: { y: number } } } } } }
type Alike = { states: { idle: {}; p: { states: { a: { given: { id: string } }; b: { given: { id: string } } } } } }
type Bare = { states: { idle: {}; p: { states: { a: { given: { x: string } }; b: {} } } } }
const apart = { initial: () => 'a' as const, states: { a: { data: { x: given } }, b: { data: { y: given } } } } as const
const bare = { initial: () => 'a' as const, states: { a: { data: { x: given } }, b: {} } } as const
export const startsIn = [
  state<Apart, E>()({
    initial: 'idle',
    states: {
      // @ts-expect-error a state is given the fields of the states entered and no other, so not those of both
      idle: { on: { INC: () => ({ at: 'p', data: { x: 'a', y: 1 } }) } },
      p: apart,
    },
  }),
  state<Apart, E>()({
    initial: 'idle',
    states: {
      // @ts-expect-error nor those of one, which may not be the one it starts in
      idle: { on: { INC: () => ({ at: 'p', data: { x: 'a' } }) } },
      p: apart,
    },
  }),
  state<Apart, E>()({
    initial: 'idle',
    states: {
      idle: { on: { INC: () => ({ at: 'p.a', data: { x: 'a' } }), GO: () => ({ at: 'p.b', data: { y: 1 } }) } },
      p: apart,
    },
  }),
  state<Bare, E>()({
    initial: 'idle',
    states: {
      // @ts-expect-error where one of them is given nothing, giving nothing is as wrong
      idle: { on: { INC: () => ({ at: 'p' }) } },
      p: bare,
    },
  }),
  state<Bare, E>()({
    initial: 'idle',
    states: { idle: { on: { INC: () => ({ at: 'p.b' }), GO: () => ({ at: 'p.a', data: { x: 'a' } }) } }, p: bare },
  }),
  state<Alike, E>()({
    initial: 'idle',
    states: {
      // States given the same fields are entered with them, whichever it starts in
      idle: { on: { INC: () => ({ at: 'p', data: { id: 'x' } }) } },
      p: { ...p, initial: () => 'b' as const },
    },
  }),
  state<Two, E>()({
    initial: 'idle',
    states: {
      // @ts-expect-error a shape that does not say where p starts leaves no value both of its states take
      idle: { on: { INC: () => ({ at: 'p', data: { id: 'x' } }) } },
      p,
    },
  }),
  state<Two, E>()({
    initial: 'idle',
    states: {
      idle: { on: { INC: () => ({ at: 'p.a', data: { id: 'x' } }), GO: () => ({ at: 'p.b', data: { id: 1 } }) } },
      p,
    },
  }),
  state<First, E>()({
    initial: 'idle',
    states: {
      idle: { on: { INC: () => ({ at: 'p', data: { id: 'x' } }), GO: () => ({ at: 'p.b', data: { id: 1 } }) } },
      p,
    },
  }),
  state<First, E>()({
    initial: 'idle',
    states: {
      // @ts-expect-error a shape that says where p starts asks for what that state is given
      idle: { on: { INC: () => ({ at: 'p', data: { id: 1 } }) } },
      p,
    },
  }),
  state<First, E>()({
    initial: 'idle',
    states: {
      idle: {},
      // @ts-expect-error and its definition starts where its shape says
      p: { ...p, initial: 'b' },
    },
  }),
  state<First, E>()({
    initial: 'idle',
    states: {
      idle: {},
      // @ts-expect-error and not wherever a function picks
      p: { ...p, initial: () => 'a' as const },
    },
  }),
  state<Either, E>()({
    initial: 'idle',
    states: {
      // @ts-expect-error a shape that says one of two says neither, so a move names the one it enters
      idle: { on: { INC: () => ({ at: 'p', data: { id: 'x' } }) } },
      p: { ...p, initial: 'b' },
    },
  }),
  state<Either, E>()({
    initial: 'idle',
    states: {
      idle: { on: { INC: () => ({ at: 'p.a', data: { id: 'x' } }) } },
      p: { ...p, initial: (): 'a' | 'b' => 'b' },
    },
  }),
  state<Missing, E>()({
    initial: 'idle',
    states: {
      idle: {},
      // @ts-expect-error a shape that starts in a state it does not have defines nothing, whatever is written
      p: { ...p, initial: 'a' },
    },
  }),
  state<PartlyMissing, E>()({
    initial: 'idle',
    states: {
      idle: {},
      // @ts-expect-error nor does one that names a state it has beside one it does not
      p: { ...p, initial: 'a' },
    },
  }),
]

// holds: postpone.names-checked
export const postponed = [
  define({
    ...base,
    // @ts-expect-error a postponed name is one of the state's events or asks
    postpones: ['NOPE'],
  }),
  define({ ...base, postpones: ['INC', 'SAVE'] }),
]

// holds: write.not-cancelled-for-another
export const notCancelled = [
  define({
    ...base,
    // @ts-expect-error a handler cancels only a call its shape names, and a write is none
    on: { INC: (_event, scope) => void scope.cancel('save') },
  }),
  define({
    ...base,
    // @ts-expect-error and calls only those, so it starts no work beside what its state declares
    on: { INC: (_event, scope) => void scope.call('save') },
  }),
  define({
    ...base,
    states: {
      b,
      a: {
        ...a,
        write: (write) =>
          write({
            work: async () => 1,
            // @ts-expect-error nor is the done of a write
            done: (_outcome, scope) => void scope.cancel('save'),
          }),
      },
    },
  }),
]

// holds: work.value-in-value-out
export const workIsAFunction = [
  define({
    ...base,
    answers: (answer) => ({
      SAVE: answer({
        // @ts-expect-error work is given a value and a signal, and nothing of its state
        work: (_input, { data }) => data,
        done: () => true,
      }),
    }),
  }),
  define({
    ...base,
    states: {
      a,
      b: {
        ...b,
        holds: (hold) => ({
          // @ts-expect-error what acquires is work too
          watcher: hold({ args: (data) => data.id, acquire: (_id, { data }) => data, release: () => {} }),
        }),
      },
    },
  }),
  define({
    ...base,
    states: {
      a,
      b: {
        ...b,
        // What args makes is what acquire is given, and what acquire gives is what release is given
        holds: (hold) => ({
          watcher: hold({
            args: (data) => data.id,
            acquire: (id) => ({ close: () => id.length }),
            release: (watcher) => watcher.close(),
          }),
        }),
      },
    },
  }),
  counting({
    ...base,
    // What work reports is what its state's progress is given, and it asks and is told how the ask ended
    run: (run) =>
      run({
        work: async (_input, { progress, ask, signal }) => {
          progress(1)
          const outcome = await ask('other', 'PING', { n: 1 })
          return outcome.ok && !signal.aborted
        },
        progress: (update, { data }) => ({ data: { n: data.n + update } }),
        done: (outcome) => (outcome.ok && outcome.value ? { at: 'a' } : undefined),
      }),
  }),
  counting({
    ...base,
    run: (run) =>
      run({
        // @ts-expect-error work reports what the shape of its state says it does
        work: (_input, { progress }) => progress('one'),
        progress: (update, { data }) => ({ data: { n: data.n + update } }),
      }),
  }),
  define({
    ...base,
    // @ts-expect-error and work whose state declares no progress reports none
    write: (write) => write({ work: (_input, { progress }) => progress(1), done: () => {} }),
  }),
  counting({
    ...base,
    run: (run) =>
      run({
        work: (_input, { progress }) => progress(1),
        // @ts-expect-error progress is a step, and a promise is no change
        progress: async () => {},
      }),
  }),
  state<S, E, Reporting>()({
    ...base,
    answers: (answer) => ({
      // What an answer's work reports is what its ask says whoever asked is told
      SAVE: answer({ work: (_args, { progress }) => progress({ done: 1 }), done: () => true }),
      GET: answer({
        // @ts-expect-error and an ask that names no progress has work that reports none
        work: (_args, { progress }) => progress({ done: 1 }),
        done: () => 1,
      }),
    }),
  }),
  state<S, E, Reporting>()({
    ...base,
    answers: (answer) => ({
      // @ts-expect-error nor anything but what the ask names
      SAVE: answer({ work: (_args, { progress }) => progress('half'), done: () => true }),
    }),
  }),
]

// What a builder makes is made by calling it: nothing written by hand stands in for it
export const builtByItsBuilder = [
  define({
    ...base,
    // @ts-expect-error a write is what its builder made
    write: () => ({}),
  }),
  define({
    ...base,
    // @ts-expect-error and so is a run
    run: () => ({}),
  }),
  define({
    ...base,
    // @ts-expect-error and each thing held
    holds: () => ({ w: {} }),
  }),
  define({
    ...base,
    // @ts-expect-error an answer is a handler or what the builder made, and an object is neither
    answers: { SAVE: {} },
  }),
  define({
    ...base,
    // @ts-expect-error in a table the builder is given as in one it is not
    answers: () => ({ SAVE: {} }),
  }),
  define({
    ...base,
    answers: (answer) => ({ SAVE: answer({ work: ({ text }) => text.length, done: () => true }) }),
    run: (run) => run({ work: () => 1 }),
    holds: (hold) => ({ w: hold({ acquire: () => 1, release: () => {} }) }),
    states: { b, a: { ...a, write: (write) => write({ work: () => 1, done: () => {} }) } },
  }),
]

// ---- What a state starts, follows and reads ----

type Ready = { type: 'READY'; id: string }
type KidShape = { data: { n: number }; given: { id: string }; reports: Ready }
const kid = state<KidShape>()({
  data: { n: 0, id: given },
  entered: ({ report, data }) => void report({ type: 'READY', id: data.id }),
})
const quiet = state<{ data: { n: number } }>()({ data: { n: 0 } })
class Fields {
  readonly id = 'a'
  other(): string {
    return this.id
  }
}
const more = { id: 'a', nope: 1 }
type NestedShape = { initial: 'a'; states: { a: { given: { x: string } } } }
const nested = state<NestedShape>()({ initial: 'a', states: { a: { data: { x: given } } } })
const untyped: Def = { data: { id: given } }
const apartKid = state<Apart['states']['p']>()(apart)
// A field marked as given is given, whether or not its shape writes it with a `?`
type MaybeShape = { given: { id?: string }; initial: 'on'; states: { on: {}; off: { given: { why?: string } } } }
const maybe = state<MaybeShape, E>()({
  data: { id: given },
  initial: 'on',
  states: {
    // @ts-expect-error a move gives a field marked as given, though its shape writes it as one that may be left out
    on: { on: { INC: () => ({ at: 'off', data: {} }) } },
    off: {
      data: { why: given },
      on: { INC: (_event, { data }) => ({ at: 'off', data: { why: data.why + data.id } }) },
    },
  },
})
declare const anyField: any
declare const traced: <Then extends (...of: any[]) => unknown>(then: Then) => Then
/** What makes an `args`, and is generic itself. */
declare const memo: <Of extends unknown[], Made>(select: (...of: Of) => Made) => (...of: Of) => Made
type ParentShape = { data: { keys: string[]; page: number; rows: string[] } }
const parent = state<ParentShape, never, {}, Ready>()
const reading = state<ParentShape & { loads: { read: 'single' } }, never, {}, Ready>()
const fields = { data: { keys: [] as string[], page: 0, rows: [] as string[] } }

export const declared = [
  reading({
    ...fields,
    internal: { READY: (event, { child }) => void child('kid', event.id) },
    starts: (start) => ({
      kid: start({ each: 'keys', args: (key) => ({ id: key }), state: kid }),
      // The same through what gives the `args` back
      traced: start({ each: 'keys', args: traced((key) => ({ id: key })), state: kid }),
      quiet: start({ state: quiet }),
      sometimes: start({ from: ['page'], args: (data) => (data.page > 0 ? { id: 'one' } : false), state: kid }),
      any: start({ each: anyField, args: (key: string) => ({ id: key }), state: kid }),
    }),
    follows: (follow) => ({
      made: follow({ from: ['page'], args: memo((data) => data.page), feature: 'f', view: 'v', updated: () => {} }),
      // An `each` typed `any` may name a field, and the kernel gives a key wherever it does
      any: follow({ each: anyField, args: (key: string) => key.length, feature: 'f', view: 'v', updated: () => {} }),
      rows: follow({
        from: ['page'],
        args: (data) => data.page,
        feature: 'f',
        view: 'v',
        updated: (rows: string[], { reload }) => (reload('read'), { data: { rows } }),
      }),
    }),
    loads: (load) => ({
      read: load({
        from: ['page'],
        args: (data) => data.page,
        work: (page: number, { progress }: { progress: (update: number) => void }) => (progress(page), [String(page)]),
        progress: (update, { data }) => ({ data: { rows: [...data.rows, update.toFixed()] } }),
        done: (outcome) => (outcome.ok ? { data: { rows: outcome.value } } : undefined),
      }),
    }),
  }),
  parent({
    ...fields,
    // @ts-expect-error a field it is asked from is one the state has
    starts: (start) => ({ kid: start({ from: ['nope'], args: () => ({ id: 'a' }), state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error a state started is given the fields its shape marks as given
    starts: (start) => ({ kid: start({ args: () => ({}), state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error and its args is needed where there are any
    starts: (start) => ({ kid: start({ state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error with the type each is declared with
    starts: (start) => ({ kid: start({ args: () => ({ id: 5 }), state: kid }) }),
  }),
  state<ParentShape>()({
    ...fields,
    // @ts-expect-error what a started state reports is an event its starter raises for itself
    starts: (start) => ({ kid: start({ args: () => ({ id: 'a' }), state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error an entry is what the builder made, and an object is not
    starts: () => ({ kid: {} }),
  }),
  parent({
    ...fields,
    // @ts-expect-error for a view
    follows: () => ({ rows: {} }),
  }),
  parent({
    ...fields,
    // @ts-expect-error and for a read
    loads: () => ({ read: {} }),
  }),
  parent({
    ...fields,
    loads: (load) => ({
      // @ts-expect-error args is a part of a step, so it gives nothing that could be awaited
      read: load({ args: async (data) => data.page, work: (page: number) => page, done: () => {} }),
    }),
  }),
  parent({
    ...fields,
    loads: (load) => ({
      read: load({
        work: () => 1,
        // @ts-expect-error done is given what the work gave
        done: (outcome) => (outcome.ok ? { data: { rows: outcome.value } } : undefined),
      }),
    }),
  }),
  parent({
    ...fields,
    follows: (follow) => ({
      // @ts-expect-error updated changes its state as any handler does
      rows: follow({ feature: 'f', view: 'v', updated: () => ({ data: { rows: 5 } }) }),
    }),
  }),
  parent({
    ...fields,
    starts: (start) => ({
      nested: start({ args: () => ({ x: 'a' }), state: nested }),
      empty: start({ args: () => ({}), state: quiet }),
      none: start({ from: ['page'], args: (data) => data.page > 0 && {}, state: quiet }),
    }),
  }),
  parent({
    ...fields,
    // @ts-expect-error a state that is given nothing is started with no fields, and a promise of none is not that
    starts: (start) => ({ quiet: start({ args: async () => ({}), state: quiet }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error nor is text
    starts: (start) => ({ quiet: start({ args: () => 'x', state: quiet }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error nor a field it does not have
    starts: (start) => ({ quiet: start({ args: () => ({ nope: 1 }), state: quiet }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error a state is given its fields and no other
    starts: (start) => ({ kid: start({ args: () => ({ id: 'a', nope: 1 }), state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error whether they are written there or come from elsewhere
    starts: (start) => ({ kid: start({ args: () => more, state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error and what a class made has more than its fields
    starts: (start) => ({ kid: start({ args: () => new Fields(), state: kid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error a state is given the fields of the states it starts in as well as its own
    starts: (start) => ({ nested: start({ state: nested }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error and so does a start
    starts: (start) => ({ maybe: start({ args: () => ({}), state: maybe }) }),
  }),
  parent({
    ...fields,
    starts: (start) => ({ maybe: start({ args: () => ({ id: 'a' }), state: maybe }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error one that may start in states given different fields cannot be given the right ones
    starts: (start) => ({ apart: start({ args: () => ({ x: 'a', y: 1 }), state: apartKid }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error and with their types
    starts: (start) => ({ nested: start({ args: () => ({ x: 1 }), state: nested }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error a state started is one `state` made, whose shape says what it is given
    starts: (start) => ({ kid: start({ state: untyped }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error what is declared once has no key
    starts: (start) => ({ kid: start({ args: (_from, key) => ({ id: key }), state: kid }) }),
  }),
  parent({
    ...fields,
    loads: (load) => ({
      // @ts-expect-error in its args
      read: load({ args: (_from, key) => key.length, work: (size: number) => size, done: () => {} }),
    }),
  }),
  parent({
    ...fields,
    loads: (load) => ({
      // @ts-expect-error or in its handlers, where there is no key to read at all
      read: load({ work: () => 1, done: (_outcome, { key }) => void key }),
    }),
  }),
  parent({
    ...fields,
    loads: (load) => ({
      read: load({
        work: (_input: undefined, { progress }: { progress: (update: number) => void }) => progress(1),
        // @ts-expect-error nor where it reports progress
        progress: (_update, { key }) => void key,
        done: () => {},
      }),
    }),
  }),
  parent({
    ...fields,
    follows: (follow) => ({
      // @ts-expect-error and so for a view
      rows: follow({ feature: 'f', view: 'v', updated: (_rows, { key }) => void key }),
    }),
  }),
  parent({
    ...fields,
    loads: (load) => ({
      keyed: load({
        each: 'keys',
        args: (key) => key.length,
        work: (size: number) => size,
        done: (_outcome, { key }) => ({ data: { rows: [key] } }),
      }),
    }),
    follows: (follow) => ({
      keyed: follow({
        each: 'keys',
        feature: 'f',
        view: 'v',
        updated: (_rows, { key }) => ({ data: { rows: [key] } }),
      }),
    }),
  }),
  parent({
    ...fields,
    // @ts-expect-error each names a field that holds the keys, a list of text or a table by key, and a number is neither
    starts: (start) => ({ quiet: start({ each: 'page', state: quiet }) }),
  }),
  parent({
    ...fields,
    // @ts-expect-error and is a field's name, not what gives the keys
    starts: (start) => ({ quiet: start({ each: (data: { keys: string[] }) => data.keys, state: quiet }) }),
  }),
  state<KidShape>()({
    data: { n: 0, id: given },
    // @ts-expect-error a state reports what its shape says it reports
    entered: ({ report }) => void report({ type: 'OTHER' }),
  }),
  state<{ data: { n: number } }>()({
    data: { n: 0 },
    // @ts-expect-error and one whose shape names nothing reports nothing
    entered: ({ report }) => void report({ type: 'READY', id: 'a' }),
  }),
]
