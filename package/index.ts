// What a program imports: the door it writes states through, and the system that runs them.
import { outsideHandler } from '../contract/change.ts'
import { core } from '../core/index.ts'
import type { Net, NetArgsDeclared } from '../door/index.ts'
import {
  checkTransactionOption,
  runtime,
  type Clock,
  type Defect,
  type Options as RuntimeOptions,
  type System,
} from '../runtime/index.ts'

export {
  defined,
  given,
  isRefusal,
  type Answered,
  type AnyEvent,
  type Armed,
  type AskFailure,
  type Data,
  type Limits,
  type Pending,
  type Refusal,
  type StepLog,
  type Unit,
} from '../contract/index.ts'
export {
  answered,
  defineNet,
  givenOf,
  prepared,
  state,
  type AllStarts,
  type AnyNet,
  type AnyState,
  type AnswerScope,
  type AnsweredWith,
  type ArgsRefused,
  type ArmShape,
  type AskEnded,
  type AskFailed,
  type AskShape,
  type Asks,
  type AsksOf,
  type CallShape,
  type DefinedNet,
  type Draft,
  type Dropped,
  type Each,
  type EventsOf,
  type Every,
  type GivenField,
  type InFlight,
  type InferShape,
  type LoadShape,
  type Net,
  type NetDefineBuilder,
  type NetDefiner,
  type NetNamedBuilder,
  type NetOptions,
  type NetStateBuilder,
  type Outcome,
  type PreparedWith,
  type Read,
  type Scope,
  type Shape,
  type ShapeOf,
  type Started,
  type State,
  type Unanswered,
  type Work,
} from '../door/index.ts'
export {
  address,
  CommitFailed,
  type Asking,
  type ChildAddress,
  type ChildOf,
  type Clock,
  type Defect,
  type Giving,
  type Delivering,
  type Handle,
  type HandleOf,
  type Owned,
  type Peer,
  type PeerEvent,
  type PeerName,
  type Port,
  type Sending,
  type Shown,
  type StepEnded,
  type StopOptions,
  type Store,
  type System,
  type TeardownOptions,
  type Tie,
  type ViewHost,
} from '../runtime/index.ts'

export type { Matches, StateContract } from './types.ts'

/**
 * Work that was given up before it finished: what a program throws, or tests for, where work it waits on was
 * dropped. A signal that is aborted says so too, and this is what a program makes of it where it has to throw.
 */
export class Cancelled extends Error {
  constructor(what: string) {
    super(`${what} was cancelled before it finished`)
    this.name = 'Cancelled'
  }
}

// What a frame is in a window
export { windowFrame, type WindowFrames } from './window-frame.ts'

/** Every state a path passes through: `a` and `a.b` for `a.b`. */
type Through<A> = A extends `${infer H}.${infer T}` ? H | `${H}.${Through<T>}` : A

/**
 * Whether what a reader was shown is at a state or anywhere inside it. It narrows what was shown to the places
 * under that state, so the fields that are there can be read. What is typed as being at any text is left as it is.
 */
export const within = <V extends { readonly at: string }, P extends Through<V['at']>>(
  shown: V,
  state: P,
): shown is string extends V['at'] ? V : Extract<V, { readonly at: P | `${P}.${string}` }> =>
  shown.at === state || shown.at.startsWith(`${state}.`)

/**
 * The timers and console of every place a program runs, named as far as they are used, since this layer is compiled
 * against no one of them.
 */
declare const performance: { readonly now: () => number } | undefined
declare const setTimeout: (run: () => void, ms: number) => unknown
declare const clearTimeout: (timer: unknown) => void
declare const console:
  | {
      readonly error?: (...args: readonly unknown[]) => void
      readonly warn?: (...args: readonly unknown[]) => void
    }
  | undefined

/** Reports a fault when no sink is given or when a sink itself throws: what was called, then the error. */
const reportFault = (error: unknown, what: string): void => {
  try {
    console?.warn?.(what, error)
  } catch {
    // What reports a fault has thrown too, and there is nobody left to tell
  }
}

/** Reports a defect when no sink is given: message, ref where present, and error with its stack where present. */
const reportDefect = (defect: Defect): void => {
  const args: unknown[] = [defect.message]
  if (defect.ref !== undefined) args.push(defect.ref)
  if (defect.error !== undefined) args.push(defect.error)
  try {
    console?.error?.(...args)
  } catch (thrown) {
    reportFault(thrown, 'console.error')
  }
}

/** The longest a timer waits in one go: a longer wait is run in parts, since a longer one would run at once. */
const LONGEST = 2 ** 31 - 1

/** The clock of the place the program runs. */
const realClock: Clock = {
  now: () => Date.now(),
  ...(typeof performance === 'undefined' ? {} : { elapsed: performance.now.bind(performance) }),
  after: (ms, run) => {
    let timer: unknown
    const wait = (left: number): void => {
      timer = setTimeout(() => (left > LONGEST ? wait(left - LONGEST) : run()), Math.min(left, LONGEST))
    }
    wait(ms)
    return () => clearTimeout(timer)
  },
}

/** What a system is made with: what the runtime takes without its `calls` port, with the clock the real one where none is given. */
export type Options = Omit<RuntimeOptions, 'clock' | 'calls'> & { readonly clock?: Clock }

const made = runtime(core)

/**
 * Makes a system: the states a program starts, on the store, the clock and the views it is given. Held to a net `N`,
 * its peers are the ones `N` declares. A net that declares arguments of `undefined` or `void` alone is refused where it
 * is named, with the fix: the refusal is what `this` must be, since the net is named by the type argument alone, its
 * options may be left out, and a bound on `N` that named it would be one `N` is circular in.
 */
export const system: <N extends Net = never>(this: NetArgsDeclared<N>, options?: Options) => System<N> = outsideHandler(
  <N extends Net = never>(options: Options = {}): System<N> => {
    checkTransactionOption(options)
    const {
      calls: _calls,
      onDefect: givenDefect,
      onFault: givenFault,
      ...rest
    } = options as Options & {
      readonly calls?: unknown
    }
    void _calls
    const onFault = (error: unknown, what: string): void => {
      if (givenFault === undefined) {
        reportFault(error, what)
        return
      }
      try {
        givenFault(error, what)
      } catch (thrown) {
        reportFault(thrown, 'onFault')
      }
    }
    const onDefect = (defect: Defect): void => {
      if (givenDefect === undefined) {
        reportDefect(defect)
        return
      }
      try {
        givenDefect(defect)
      } catch (thrown) {
        onFault(thrown, 'onDefect')
      }
    }
    return made<N>({ ...rest, clock: options.clock ?? realClock, onDefect, onFault })
  },
)
