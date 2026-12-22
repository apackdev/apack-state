// What a case drives a kernel with: the configuration carried from step to step, a time that moves on, every output
// kept, and a store of rows with the unit a kernel runs its handlers in. It does nothing an output asks for: a case
// reads the outputs and says itself what came back.
import { execute, History } from '../contract/ownership.ts'
import type {
  AnyEvent,
  Config,
  Data,
  Def,
  Input,
  Kernel,
  Limits,
  Output,
  StepLog,
  Unit,
  Value,
  WorkOutcome,
} from '../contract/index.ts'

/** One case: it throws where the kernel it is given does not do what the contract says. */
export interface Case {
  readonly name: string
  readonly run: (kernel: Kernel) => void
}

/** An input without its time, which the bench gives. */
export type Body = Input extends infer I ? (I extends unknown ? Omit<I, 'at'> : never) : never

export const of = <K extends Output['kind']>(outputs: readonly Output[], kind: K): Extract<Output, { kind: K }>[] =>
  outputs.filter((output): output is Extract<Output, { kind: K }> => output.kind === kind)

/** The log of the step the outputs are of, or `undefined` where no step was taken. */
export const logOf = (outputs: readonly Output[]): StepLog | undefined => of(outputs, 'log')[0]?.step

/** The outcomes sent to one asker. */
export const answersTo = (outputs: readonly Output[], to: string) =>
  of(outputs, 'answer')
    .filter((answer) => answer.to === to)
    .map((answer) => answer.outcome)

/** Rows, with the unit that takes back what a failed handler wrote. */
export interface Rows {
  readonly put: (key: string, value: unknown) => void
  readonly get: (key: string) => unknown
  readonly all: () => Record<string, unknown>
  readonly unit: Unit
}

export const rows = (): Rows => {
  let held = new Map<string, unknown>()
  return {
    put: (key, value) => void held.set(key, value),
    get: (key) => held.get(key),
    all: () => Object.fromEntries(held),
    unit: (run) => {
      const before = new Map(held)
      try {
        return run()
      } catch (error) {
        held = before
        throw error
      }
    },
  }
}

export interface Bench {
  readonly kernel: Kernel
  config: Config
  history: History
  /** The time the next input is given. It moves on by one with each. */
  now: number
  /** Every output of every step so far. */
  readonly all: Output[]
  readonly step: (input: Body) => readonly Output[]
  readonly start: (ref: string, state: Def, given?: Data) => readonly Output[]
  readonly stop: (ref?: string) => readonly Output[]
  readonly event: (to: string, event: string | AnyEvent) => readonly Output[]
  readonly ask: (to: string, name: string, from: string, args?: unknown) => readonly Output[]
  readonly settle: (work: number, outcome?: WorkOutcome) => readonly Output[]
  readonly read: (ref: string) => Value | undefined
  readonly run: (ref: string) => number | undefined
}

export const bench = (kernel: Kernel, options: { limits?: Partial<Limits>; unit?: Unit } = {}): Bench => {
  const b: Bench = {
    kernel,
    history: new History(kernel),
    config: kernel.create(options.limits === undefined ? {} : { limits: options.limits }),
    now: 1,
    all: [],
    step: (input) => {
      const stepped = execute(b.history, kernel, b.config, { ...input, at: b.now++ } as Input, options.unit)
      b.config = stepped.config
      for (const output of stepped.outputs) b.all.push(output)
      return stepped.outputs
    },
    start: (ref, state, given) =>
      b.step(given === undefined ? { kind: 'start', ref, state } : { kind: 'start', ref, state, given }),
    stop: (ref) => b.step(ref === undefined ? { kind: 'stop' } : { kind: 'stop', ref }),
    event: (to, event) => b.step({ kind: 'event', to, event: typeof event === 'string' ? { type: event } : event }),
    ask: (to, name, from, args) => b.step({ kind: 'ask', to, name, from, args }),
    settle: (work, outcome = { ok: true, value: undefined }) => b.step({ kind: 'settled', work, outcome }),
    read: (ref) => kernel.read(b.config, ref),
    run: (ref) => kernel.run(b.config, ref),
  }
  return b
}

/** The one output of a kind among `outputs`: a case that expects one and finds none, or several, has failed. */
export const only = <K extends Output['kind']>(outputs: readonly Output[], kind: K): Extract<Output, { kind: K }> => {
  const found = of(outputs, kind)
  if (found.length !== 1) throw new Error(`expected one ${kind} among the outputs, and there are ${found.length}`)
  return found[0] as Extract<Output, { kind: K }>
}
