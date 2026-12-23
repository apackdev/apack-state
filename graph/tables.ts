// A definition's keys as the door reads them: what each holds, which a builder may give, and for each kind of entry,
// which of its options run in a step, which are functions of the state's data, which run outside any step and which
// are values. The analyser reads definitions by this, and so may anything else that walks one.

/** The options of one kind of entry, each in one group. */
export interface StateEntryOptions {
  /** Options that run in a step, each with the place of the argument it is handed its scope in. */
  readonly steps: Readonly<Record<string, number>>
  /** Options that are functions of the state's data, called as the kernel asks for what they say. */
  readonly ofData: readonly string[]
  /** Options that run outside any step, including work and the lifecycle of a held resource. */
  readonly outside: readonly string[]
  /** Options that are values. */
  readonly values: readonly string[]
}

/** What a key of a definition holds. */
export type StateKey =
  /** A value: nothing in it runs. */
  | { readonly holds: 'value' }
  /** A value, or a function of the state's data. */
  | { readonly holds: 'value or of data' }
  /** The states inside this one, by name, each a definition. */
  | { readonly holds: 'states' }
  /** A function that runs in a step, handed its scope at `scope`. */
  | { readonly holds: 'step'; readonly scope: number }
  /**
   * Handlers by an event's type or an ask's name, each run in a step and handed its scope at `scope`. Where `options`
   * is given, an entry may be options of that kind instead.
   */
  | {
      readonly holds: 'handlers'
      readonly scope: number
      readonly built?: true
      readonly options?: StateEntryOptions
    }
  /** Entries by name, each options of one kind. */
  | { readonly holds: 'entries'; readonly built?: true; readonly options: StateEntryOptions }
  /** One entry, options of one kind: the state's own work. */
  | { readonly holds: 'entry'; readonly built: true; readonly options: StateEntryOptions }

/** Work a state declares for itself, as its `write` and its `run` take it. */
const OWN_WORK = {
  steps: { done: 1, progress: 1 },
  ofData: ['args'],
  outside: ['work'],
  values: [],
} as const satisfies StateEntryOptions

/**
 * Every key of a definition the door reads: the contract's, and `entered`, which the door writes as a key the contract
 * has (`door/forms.ts`). Where `built` is set, the key's value may instead be a builder: a function the door calls
 * once, with what makes each entry, before the definition is frozen, and whose result is the table or the entry.
 */
export const STATE_KEYS = {
  data: { holds: 'value' },
  initial: { holds: 'value or of data' },
  states: { holds: 'states' },
  setup: { holds: 'step', scope: 0 },
  entered: { holds: 'step', scope: 0 },
  exit: { holds: 'step', scope: 0 },
  on: { holds: 'handlers', scope: 1 },
  internal: { holds: 'handlers', scope: 1 },
  answers: {
    holds: 'handlers',
    scope: 1,
    built: true,
    options: { steps: { prepare: 1, done: 1 }, ofData: [], outside: ['work'], values: [] },
  },
  postpones: { holds: 'value' },
  arms: {
    holds: 'entries',
    built: true,
    options: { steps: { expired: 0 }, ofData: [], outside: [], values: ['after', 'each', 'whenArmed'] },
  },
  calls: {
    holds: 'entries',
    built: true,
    options: {
      steps: { done: 1, progress: 1 },
      ofData: [],
      outside: ['args', 'work'],
      values: ['concurrency', 'kind', 'whenPending', 'bare'],
    },
  },
  holds: {
    holds: 'entries',
    built: true,
    options: {
      steps: { acquired: 0, failed: 1 },
      ofData: ['args'],
      outside: ['acquire', 'update', 'release'],
      values: ['from', 'private'],
    },
  },
  write: { holds: 'entry', built: true, options: OWN_WORK },
  run: { holds: 'entry', built: true, options: OWN_WORK },
  starts: {
    holds: 'entries',
    built: true,
    options: { steps: {}, ofData: ['each', 'args'], outside: [], values: ['state', 'from'] },
  },
  follows: {
    holds: 'entries',
    built: true,
    options: { steps: { updated: 1 }, ofData: ['each', 'args'], outside: [], values: ['feature', 'view', 'from'] },
  },
  loads: {
    holds: 'entries',
    built: true,
    options: {
      steps: { done: 1, progress: 1 },
      ofData: ['each', 'args'],
      outside: ['work'],
      values: ['concurrency', 'every', 'from'],
    },
  },
} as const satisfies Readonly<Record<string, StateKey>>
