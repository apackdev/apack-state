// What an answer gives, at once or by its work, checked against what the ask declares, each refusal under the
// `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import { given } from '../contract/index.ts'
import { answered, prepared, state, type AnsweredWith } from '../door/index.ts'

type Counter = { data: { count: number }; states: { open: {}; closed: { given: { reason: string } } } }
type CounterAsks = {
  READ: { args: {}; answer: number }
  ADD: { args: {}; answer: number }
  CLOSE: { args: {}; answer: 'closed' }
  ADD_LATER: { args: { after: string }; answer: 'added' }
}
const counter = state<Counter, never, CounterAsks>()
const closed = { data: { reason: given } } as const
declare const flag: boolean

// An answer given at once with `answered` is the ask's, and the change beside it is the state's
// holds: answer.typed
// holds: data.change-typed
export const atOnce = [
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: {
          READ: (_args, { data }) => answered(data.count),
          ADD: (_args, { data }) => answered(data.count, flag ? { data: { count: data.count + 1 } } : undefined),
          CLOSE: () => answered('closed' as const, { at: 'closed', data: { reason: 'done' } }),
        },
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: {
          // @ts-expect-error the answer is still checked: this ask answers with a number
          ADD: () => answered('one', { data: { count: 1 } }),
          // @ts-expect-error and so it is with nothing beside it
          READ: () => answered('not a number'),
        },
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: {
          // @ts-expect-error a change beside an answer is checked as any other
          ADD: (_args, { data }) => answered(data.count, flag ? { data: { count: 'more' } } : undefined),
        },
      },
      closed,
    },
  }),
]

// An ask that answers a `{}` takes anything that is there, whatever fields it may have, and no promise
declare const built: { id: string; constructor?: string }
declare const later: Promise<number>
// holds: answer.typed
export const anythingThere = [
  state<{ data: { count: number } }, never, { READ: { args: {}; answer: {} } }>()({
    data: { count: 0 },
    answers: { READ: () => built },
  }),
  state<{ data: { count: number } }, never, { READ: { args: {}; answer: {} } }>()({
    data: { count: 0 },
    // @ts-expect-error a promise is no answer
    answers: { READ: () => later },
  }),
]
// holds: answer.typed
export const taggedLater = <Later extends { id: string } | Promise<{ id: string }>>(later: Later & { tag: 1 }) =>
  state<{ data: { count: number } }, never, { READ: { args: {}; answer: {} } }>()({
    data: { count: 0 },
    // @ts-expect-error what is tagged may be a promise
    answers: { READ: () => later },
  })

// After a check that it is an object a `T` of a helper may still be a `null`. A `prepare` may be a helper's own too
interface User {
  id: string
}
declare const byUserIfAny: (of: User | null) => Promise<User>
declare const byText: (of: string) => Promise<User>
declare const byCount: (of: number) => Promise<User>
type Finds = { FIND: { args: {}; answer: User | null } }
// holds: answer.typed
export const answeredByAHelper = <Perhaps extends User | null, Path extends () => string>(
  perhaps: Perhaps,
  path: Path,
  user: User,
) => [
  state<{ data: { count: number } }, never, Finds>()({
    data: { count: 0 },
    answers: { FIND: () => answered(typeof perhaps === 'object' ? perhaps : user) },
  }),
  state<{ data: { count: number } }, never, Finds>()({
    data: { count: 0 },
    answers: (answer) => ({
      FIND: answer({
        prepare: () => prepared(typeof perhaps === 'object' ? perhaps : user),
        work: byUserIfAny,
        done: (outcome) => (outcome.ok ? outcome.value : null),
      }),
    }),
  }),
  state<{ data: { count: number } }, never, Finds>()({
    data: { count: 0 },
    answers: (answer) => ({
      FIND: answer({ prepare: path, work: byText, done: (outcome) => (outcome.ok ? outcome.value : null) }),
    }),
  }),
  state<{ data: { count: number } }, never, Finds>()({
    data: { count: 0 },
    answers: (answer) => ({
      // @ts-expect-error a text is no count
      FIND: answer({ prepare: path, work: byCount, done: (outcome) => (outcome.ok ? outcome.value : null) }),
    }),
  }),
]

// holds: data.follows-the-path
export const movedByAnAnswer = [
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      // @ts-expect-error a move into `closed` beside an answer gives its reason too
      open: { answers: { CLOSE: () => answered('closed' as const, { at: 'closed' }) } },
      closed,
    },
  }),
]

// What `answered` gives says the answer and the change it was given, and it is given an answer
const single: AnsweredWith<number, undefined> = answered(1)
const conditional: AnsweredWith<number, { data: { count: number } } | undefined> = answered(
  1,
  flag ? { data: { count: 1 } } : undefined,
)
// holds: answer.typed
export const made = [
  single,
  conditional,
  // @ts-expect-error what it says it answers is what it was given
  answered(1) satisfies AnsweredWith<string, undefined>,
  // @ts-expect-error and it is given an answer
  answered(),
]

// An answer by work: its name is the key it is answered under, its `done` is given the ask's arguments, and gives the
// answer, at once or with a change
// holds: answer.typed
export const byWork = [
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          READ: (_args, { data }) => data.count,
          ADD_LATER: answer({
            prepare: (args, { data }) => ({ after: args.after, base: data.count }),
            work: async (input) => ({ next: input.base + 1, tag: input.after }),
            done: (outcome, { data, args }) => {
              if (!outcome.ok) return 'added' as const
              const after: string = args.after
              void after
              return answered('added' as const, { data: { count: data.count + outcome.value.next } })
            },
          }),
        }),
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        // @ts-expect-error an answer built for ADD cannot be placed under READ
        answers: (answer) => {
          const add = answer<'ADD'>({ work: async () => 1, done: () => 1 })
          return { READ: add }
        },
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          ADD_LATER: answer({
            work: async () => 1,
            done: (_outcome, { args }) => {
              // @ts-expect-error the arguments are the ask's, as it declares them
              const after: number = args.after
              void after
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          ADD_LATER: answer({
            work: async () => 1,
            // @ts-expect-error the change `done` gives beside its answer is checked as any other
            done: (_outcome, { data }) => answered('added' as const, { data: { count: String(data.count) } }),
          }),
        }),
      },
      closed,
    },
  }),
]

// An ask that may answer anything is answered by `answered` from its work, with `prepare` or without. What the work
// gives is a value whose type is known: one typed `unknown` may be a promise, and is refused as one would be
type UnknownAsks = { RAW: { args: {}; answer: unknown }; RAW_PREP: { args: { id: string }; answer: unknown } }
const raw = state<{ data: { n: number } }, never, UnknownAsks>()

// holds: answer.typed
export const anything = [
  raw({
    data: { n: 0 },
    answers: (answer) => ({
      RAW: answer({
        work: async () => ({ ok: true }),
        done: (out) => answered(out.ok ? out.value : null),
      }),
      RAW_PREP: answer({
        prepare: (args, { data }) => `${args.id}:${data.n}`,
        work: async (key) => ({ key }),
        done: (out) => answered(out.ok ? out.value : null),
      }),
    }),
  }),
  raw({
    data: { n: 0 },
    answers: (answer) => ({
      RAW: answer({
        work: async () => ({ ok: true }),
        // @ts-expect-error and still not with what would be awaited
        done: () => answered(Promise.resolve(1)),
      }),
    }),
  }),
]

// A refusal is kept by handing it to `answered`, from `prepare` or `done`, with a change beside it or without
type PackAsks = { DISABLE: { args: { id: string }; answer: { id: string }; refuses: { busy: {}; refused: {} } } }
const pack = state<{ data: { n: number } }, never, PackAsks>()

// holds: answer.typed
export const kept = [
  pack({
    data: { n: 0 },
    answers: (answer) => ({
      DISABLE: answer({
        prepare: ({ id }, { refuse }) => {
          if (id === '') return answered(refuse('busy', 'empty'))
          return { id }
        },
        work: async ({ id }) => id.length > 0,
        done: (out, { args, data, refuse }) => {
          if (!out.ok || !out.value) return answered(refuse('refused', 'could not stop'), { data: { n: data.n + 1 } })
          return { id: args.id }
        },
      }),
    }),
  }),
  pack({
    data: { n: 0 },
    answers: (answer) => ({
      DISABLE: answer({
        prepare: ({ id }, { refuse }) => {
          // @ts-expect-error a kind the ask does not declare is not one `prepare` refuses as
          if (id === '') return answered(refuse('gone', 'empty'))
          return { id }
        },
        work: async ({ id }) => id.length > 0,
        done: (_out, { args }) => ({ id: args.id }),
      }),
    }),
  }),
  pack({
    data: { n: 0 },
    answers: (answer) => ({
      DISABLE: answer({
        work: async ({ id }) => id.length > 0,
        // @ts-expect-error nor one `done` does
        done: (_out, { refuse }) => answered(refuse('gone', 'could not stop')),
      }),
    }),
  }),
  pack({
    data: { n: 0 },
    answers: { DISABLE: (_args, { refuse }) => answered(refuse('busy', 'kept')) },
  }),
  pack({
    data: { n: 0 },
    // @ts-expect-error an error that is no refusal is not handed to `answered`
    answers: { DISABLE: () => answered(new Error('plain')) },
  }),
  pack({
    data: { n: 0 },
    // @ts-expect-error nor given alone
    answers: { DISABLE: () => new Error('plain') },
  }),
]

// A handler of an ask is given the arguments the ask declares
// holds: answer.typed
export const argued = [
  pack({ data: { n: 0 }, answers: { DISABLE: ({ id }) => ({ id }) } }),
  pack({
    data: { n: 0 },
    answers: {
      // @ts-expect-error and no field it does not declare
      DISABLE: (args) => ({ id: args.name }),
    },
  }),
]

// A two-phase answer is the state's it was built for: its shape, its path and its events
type Phased = { data: { count: number }; states: { open: {}; closed: { given: { reason: string } } } }
type PhasedEvent = { type: 'CLOSE' }
type PhasedAsks = { READ: { args: {}; answer: number } }
type PhasedLabel = { data: { label: string } }
const phased = state<Phased, PhasedEvent, PhasedAsks>()
const phasedCounter = { data: { count: 0 }, initial: 'open' } as const

// holds: answer.two-phase-is-its-states
export const twoPhase = [
  phased({
    ...phasedCounter,
    states: {
      open: {
        answers: (answer) => {
          const entry = answer({ work: async () => 1, done: (outcome) => (outcome.ok ? outcome.value : 0) })
          state<PhasedLabel, never, PhasedAsks>()({
            data: { label: 'x' },
            // @ts-expect-error an entry built for one state is no entry of a state of another shape
            answers: () => ({ READ: entry }),
          })
          phased({
            ...phasedCounter,
            states: {
              open: {},
              // @ts-expect-error nor of another state of the same root, whose data its steps were not written for
              closed: { data: { reason: given }, answers: () => ({ READ: entry }) },
            },
          })
          phased({
            ...phasedCounter,
            states: {
              // @ts-expect-error a table written as it is takes steps, and a two-phase entry only through the builder
              open: { answers: { READ: entry } },
              closed: { data: { reason: given } },
            },
          })
          return { READ: entry }
        },
      },
      closed: { data: { reason: given } },
    },
  }),
  // What the builder made for a state goes in that state's table, beside a step
  phased({
    ...phasedCounter,
    states: {
      open: {
        answers: (answer) => ({
          READ: answer({ work: async () => 1, done: (outcome) => (outcome.ok ? outcome.value : 0) }),
        }),
      },
      closed: { data: { reason: given }, answers: (_answer) => ({ READ: (_args, { data }) => data.reason.length }) },
    },
  }),
]

// An entry built for one shape is no entry of a shape it extends, nor of one that takes or raises other events
type Wide = { data: { count: number; extra: string } }
type Narrow = { data: { count: number } }
type ReadAsk = { READ: { args: {}; answer: number } }

// holds: answer.two-phase-is-its-states
export const twoPhaseApart = [
  state<Wide, never, ReadAsk>()({
    data: { count: 0, extra: '' },
    answers: (answer) => {
      const entry = answer({ work: async () => 1, done: (outcome) => (outcome.ok ? outcome.value : 0) })
      state<Narrow, never, ReadAsk>()({
        data: { count: 0 },
        // @ts-expect-error built for a shape that extends this one
        answers: () => ({ READ: entry }),
      })
      return { READ: entry }
    },
  }),
  state<Narrow, { type: 'A' }, ReadAsk>()({
    data: { count: 0 },
    answers: (answer) => {
      const entry = answer({ work: async () => 1, done: (outcome) => (outcome.ok ? outcome.value : 0) })
      state<Narrow, { type: 'B' }, ReadAsk>()({
        data: { count: 0 },
        // @ts-expect-error built for a state that takes other events
        answers: () => ({ READ: entry }),
      })
      state<Narrow, { type: 'A' }, ReadAsk, { type: 'INNER' }>()({
        data: { count: 0 },
        // @ts-expect-error or raises other ones
        answers: () => ({ READ: entry }),
      })
      return { READ: entry }
    },
  }),
]

// An ask whose progress is marked optional may still report it, and the work that answers it reports that type
// without the `undefined` the mark adds; a type it declares is kept as declared; an ask that declares its progress
// `undefined` has work that reports nothing
type Reporting = {
  MAYBE: { args: {}; answer: number; progress?: number }
  NEVER: { args: {}; answer: number; progress: undefined }
  WIDE: { args: {}; answer: number; progress: number | undefined }
  NUL: { args: {}; answer: number; progress?: string | null }
  NULL: { args: {}; answer: number; progress?: null }
  OPEN: { args: {}; answer: number; progress?: unknown }
  ANY: { args: {}; answer: number; progress: any }
  ANY_MAYBE: { args: {}; answer: number; progress?: any }
  UNI: { args: { a: 1 }; answer: number; progress: number } | { args: { b: 1 }; answer: number }
}
const reporting = state<{ data: { count: number } }, never, Reporting>()
// holds: work.progress-typed
export const optionalProgress = [
  reporting({
    data: { count: 0 },
    answers: (answer) => ({
      MAYBE: answer({
        work: (_input, { progress }) => (progress(1), 1),
        done: (outcome) => (outcome.ok ? 1 : 0),
      }),
      NEVER: answer({ work: () => 1, done: () => 1 }),
    }),
  }),
  reporting({
    data: { count: 0 },
    answers: (answer) => ({
      // A two-phase answer without done reports progress the same way
      MAYBE: answer({
        work: (_input, { progress }) => (progress(1), 1),
      }),
    }),
  }),
  reporting({
    data: { count: 0 },
    answers: (answer) => ({
      MAYBE: answer({
        // @ts-expect-error never undefined, in work without done
        work: (_input, { progress }) => (progress(undefined), 1),
      }),
    }),
  }),
  reporting({
    data: { count: 0 },
    answers: (answer) => ({
      MAYBE: answer({
        // @ts-expect-error what it reports is the declared type without undefined
        work: (_input, { progress }) => (progress(undefined), 1),
        done: () => 1,
      }),
      NEVER: answer({
        // @ts-expect-error and there is nothing to report through
        work: (_input, { progress }) => (progress(1), 1),
        done: () => 1,
      }),
    }),
  }),
  reporting({
    data: { count: 0 },
    answers: (answer) => ({
      // undefined where it is required and includes it
      WIDE: answer({ work: (_input, { progress }) => (progress(undefined), progress(1), 1), done: () => 1 }),
      // null where it is optional and includes it
      NUL: answer({ work: (_input, { progress }) => (progress(null), progress('x'), 1), done: () => 1 }),
      // and null where that is all it declares, which is a report as any other value is
      NULL: answer({ work: (_input, { progress }) => (progress(null), 1), done: () => 1 }),
      // and anything at all where it is optional and unknown, undefined included
      OPEN: answer({ work: (_input, { progress }) => (progress(undefined), progress(5), 1), done: () => 1 }),
      // An ask whose shape is a union reports what the members that declare a progress declare
      UNI: answer({ work: (_input, { progress }) => (progress(1), 1), done: () => 1 }),
      // Where it is any, optional or not, the work may report anything at all
      ANY: answer({ work: (_input, { progress }) => (progress(1), progress(undefined), 1), done: () => 1 }),
      ANY_MAYBE: answer({ work: (_input, { progress }) => (progress(1), 1), done: () => 1 }),
    }),
  }),
  reporting({
    data: { count: 0 },
    answers: (answer) => ({
      NUL: answer({
        // @ts-expect-error but not the undefined the mark adds
        work: (_input, { progress }) => (progress(undefined), 1),
        done: () => 1,
      }),
    }),
  }),
]

// Without prepare, work receives the ask's declared args; done cannot widen work's output type
// holds: answer.typed
export const directInput = [
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          // @ts-expect-error without prepare, work is handed the ask's args, not a number
          ADD_LATER: answer({
            work: async (wrong: number) => wrong + 1,
            done: () => 'added' as const,
          }),
        }),
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          ADD_LATER: answer({
            work: async () => 1,
            // @ts-expect-error done receives the output of work, not an incompatible outcome
            done: (outcome: { readonly ok: true; readonly value: string } | { readonly ok: false }) => {
              void outcome
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
]

// holds: answer.done-optional
export const optionalDone = [
  // Omitting `done` (with and without `prepare`): work's return type is the ask's answer type
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          READ: answer({ work: async () => 42 }),
          ADD_LATER: answer({
            prepare: ({ after }, { data }) => ({ next: `${after}:${data.count}` }),
            work: async ({ next }) => {
              const s: string = next
              void s
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
  // Wrong ask name in key-less answers table (even beside a valid ask)
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        // @ts-expect-error NOPE is not a declared ask
        answers: (answer) => ({
          READ: () => 0,
          NOPE: answer({ work: async () => 1 }),
        }),
      },
      closed,
    },
  }),
  // Named form answer('READ', { ... }) is removed
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          // @ts-expect-error named two-phase form is removed; omit the repeated ask name
          READ: answer('READ', { work: async () => 1, done: () => 1 }),
        }),
      },
      closed,
    },
  }),
  // Without `done`, work returning a wrong answer type is refused (both without and with `prepare`)
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        // @ts-expect-error READ answers number, not string
        answers: (answer) => ({
          READ: answer({
            work: async () => 'wrong',
          }),
        }),
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        // @ts-expect-error READ answers number, not string (with prepare, without done)
        answers: (answer) => ({
          READ: answer({
            prepare: () => 1,
            work: async (n) => String(n),
          }),
        }),
      },
      closed,
    },
  }),
  // Without `done`, literal answers (sync string literal, sync and async object with literal-union field) compile without `as const`
  state<
    { states: { open: {} } },
    never,
    { CLOSE: { args: {}; answer: 'closed' }; OBJ: { args: {}; answer: { kind: 'a' | 'b'; items: number[] } } }
  >()({
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          CLOSE: answer({ work: () => 'closed' }),
          OBJ: answer({ work: async () => ({ kind: 'a', items: [1, 2] }) }),
        }),
      },
    },
  }),
  state<{ states: { open: {} } }, never, { OBJ: { args: {}; answer: { kind: 'a' | 'b'; items: number[] } } }>()({
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          OBJ: answer({ work: () => ({ kind: 'a', items: [1, 2] }) }),
        }),
      },
    },
  }),
  state<{}, never, CounterAsks>()({
    answers: (answer) => ({
      CLOSE: answer({ work: async () => 'closed' }),
      ADD_LATER: answer({
        prepare: ({ after }) => after.length,
        work: async (length) => {
          const count: number = length
          void count
          return 'added'
        },
      }),
    }),
  }),
  state<{}, never, CounterAsks>()({
    // @ts-expect-error a literal that answers ADD_LATER cannot answer CLOSE
    answers: (answer) => ({ CLOSE: answer({ work: async () => 'added' }) }),
  }),
  // Answer built outside the table literal compiles in a multi-ask state and rejects mismatched asks
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => {
          const read = answer({ work: async () => 1 })
          const add = answer({ work: async () => 1, done: () => 1 })
          return { READ: read, ADD: add }
        },
      },
      closed,
    },
  }),
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        // @ts-expect-error an extracted answer returning number cannot answer CLOSE ('closed')
        answers: (answer) => {
          const read = answer({ work: async () => 1 })
          return { CLOSE: read }
        },
      },
      closed,
    },
  }),
  // Wrong `prepare` return when used with `work` (without `done`)
  counter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          ADD_LATER: answer({
            prepare: ({ after }) => ({ count: after.length }),
            // @ts-expect-error prepare returns { count: number }, not { text: string }
            work: async ({ text }: { text: string }) => {
              void text
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
  // Without done, prepare may still return bare refuse(...) beside prepared(...) or alone
  state<Counter, never, { PREP: { args: { after: string }; answer: 'added'; refuses: 'empty' } }>()({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: ({ after }, { data, refuse }) => {
              if (after === '') return refuse('empty', 'need text')
              return prepared({ label: after, before: data.count }, { data: { count: data.count + 1 } })
            },
            work: async (input) => {
              const label: string = input.label
              void label
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
  state<Counter, never, { PREP: { args: { after: string }; answer: 'added'; refuses: 'empty' } }>()({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: (_args, { refuse }) => refuse('empty', 'always refused'),
            work: async (input) => {
              const impossible: never = input
              return impossible
            },
          }),
        }),
      },
      closed,
    },
  }),
]

// holds: answer.done-input
type InputAsks = {
  PREP: { args: { after: string }; answer: 'added'; refuses: 'empty' }
  DIRECT: { args: { by: number }; answer: number }
}
const inputCounter = state<Counter, never, InputAsks>()
export const doneInput = [
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          // With prepare: scope.input in done is typed as prepare's result (unwrapped from prepared(...) and excluding early answers/refusals)
          PREP: answer({
            prepare: ({ after }, { data, refuse }) => {
              if (after === '') return refuse('empty', 'need text')
              if (after === 'skip') return answered('added' as const)
              return prepared({ label: after, before: data.count }, { data: { count: data.count + 1 } })
            },
            work: async (input) => input.label.length + input.before,
            done: (outcome, { args, input }) => {
              const label: string = input.label
              const before: number = input.before
              const raw: string = args.after
              // @ts-expect-error input is prepare's result ({ label: string; before: number }), not a number
              const bad: number = input.label
              void [label, before, raw, bad, outcome]
              return 'added' as const
            },
          }),
          // Without prepare: scope.input in done is typed as the ask's args
          DIRECT: answer({
            work: async (input) => input.by * 2,
            done: (outcome, { args, input }) => {
              const by: number = input.by
              const same: number = args.by
              // @ts-expect-error input is the ask's args ({ by: number }), not string
              const bad: string = input.by
              void [by, same, bad]
              return outcome.ok ? outcome.value : 0
            },
          }),
        }),
      },
      closed,
    },
  }),
  // A prepare that always returns refuse(...) infers `never` for work's input and done's scope.input
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: (_args, { refuse }) => refuse('empty', 'always refused'),
            work: async (input) => {
              const impossible: never = input
              return impossible
            },
            done: (_outcome, { input }) => {
              const impossible: never = input
              void impossible
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
]

// Bare return refuse(...) from a sync handler, prepare (with or without done), and done (with or without prepare)
// compiles and excludes Refusal from work/done input; undeclared refusal kinds do not compile.
// holds: answer.typed
export const prepareBareRefusal = [
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: {
          PREP: ({ after }, { refuse }) => (after === '' ? refuse('empty', 'need text') : ('added' as const)),
        },
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: {
          // @ts-expect-error undeclared refusal kind in bare return from sync handler
          PREP: (_args, { refuse }) => refuse('other', 'not declared'),
        },
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: ({ after }, { refuse }) => (after === '' ? refuse('empty', 'need text') : after.length),
            work: async (input) => {
              const len: number = input
              return len
            },
            done: (outcome, { input, refuse }) => {
              const len: number = input
              void len
              return outcome.ok ? ('added' as const) : refuse('empty', 'failed')
            },
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            work: async (args) => args.after.length,
            done: (outcome, { refuse }) =>
              outcome.ok && outcome.value > 0 ? ('added' as const) : refuse('empty', 'empty'),
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: ({ after }, { refuse }) => (after === '' ? refuse('empty', 'need text') : after.length),
            work: async (input) => {
              const len: number = input
              void len
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: (_args, { refuse }) => refuse('empty', 'always refused'),
            work: async (input) => {
              const impossible: never = input
              return impossible
            },
            done: (_outcome, { input }) => {
              const impossible: never = input
              void impossible
              return 'added' as const
            },
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            // @ts-expect-error undeclared refusal kind in bare return from prepare (with done)
            prepare: (_args, { refuse }) => refuse('other', 'not declared'),
            work: async () => 1,
            done: () => 'added' as const,
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            // @ts-expect-error undeclared refusal kind in bare return from prepare (without done)
            prepare: (_args, { refuse }) => refuse('other', 'not declared'),
            work: async () => 'added' as const,
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            prepare: ({ after }) => after.length,
            work: async (n) => n,
            // @ts-expect-error undeclared refusal kind in bare return from done (with prepare)
            done: (_outcome, { refuse }) => refuse('other', 'not declared'),
          }),
        }),
      },
      closed,
    },
  }),
  inputCounter({
    data: { count: 0 },
    initial: 'open',
    states: {
      open: {
        answers: (answer) => ({
          PREP: answer({
            work: async (args) => args.after.length,
            // @ts-expect-error undeclared refusal kind in bare return from done (without prepare)
            done: (_outcome, { refuse }) => refuse('other', 'not declared'),
          }),
        }),
      },
      closed,
    },
  }),
]
