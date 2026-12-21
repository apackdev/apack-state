// What a system takes of a handle, and what it must refuse, each refusal under the `@ts-expect-error` that fails
// the build if it compiles. Nothing here runs.
import { given } from '../contract/index.ts'
import { state, type AskEnded } from '../door/index.ts'
import type { System } from '../runtime/index.ts'

declare const sys: System

type S = { data: { n: number }; states: { idle: {}; busy: { data: { since: number } } } }
type E = { type: 'INC' } | { type: 'GO'; id: string }
type A = {
  GET: { args: { by: number }; answer: number }
  SAVE: { args: { text: string }; answer: boolean; progress: { done: number } }
}
const counter = state<S, E, A>()({
  data: { n: 0 },
  initial: 'idle',
  states: { idle: {}, busy: { data: { since: 0 } } },
  answers: { GET: () => 1, SAVE: () => true },
})
const handle = sys.start('counter', counter)

type Named = { given: { id: string }; data: { n: number } }
const named = state<Named, E>()({ data: { id: given, n: 0 } })
type Labelled = { given: { id: string; label: string } }
const labelled = state<Labelled>()({ data: { id: given, label: given } })

// holds: handle.typed
export const starting = [
  sys.start('a', named, { id: 'a' }),
  sys.startFor('pack', 'b', named, { id: 'b' }),
  // @ts-expect-error a state that is given something is not started without it
  sys.start('c', named),
  // @ts-expect-error nor with something else
  sys.start('d', named, { id: 1 }),
  sys.start('f', labelled, { id: 'f', label: 'F' }),
  // @ts-expect-error nor with some of what it is given and not the rest
  sys.start('g', labelled, { id: 'g' }),
  // @ts-expect-error a state that is given nothing is started with nothing
  sys.start('e', counter, { id: 'e' }),
]

// holds: handle.typed
export const sending = [
  sys.send(handle, { type: 'INC' }),
  sys.send(handle, { type: 'GO', id: 'x' }),
  // @ts-expect-error an event the state does not take
  sys.send(handle, { type: 'NOPE' }),
  // @ts-expect-error an event without what it carries
  sys.send(handle, { type: 'GO' }),
]

const got: Promise<AskEnded<A['GET']>> = sys.ask(handle, 'GET', { by: 1 }).outcome
// holds: handle.typed
export const asking = [
  got,
  sys.ask(handle, 'SAVE', { text: '' }, (updates) => updates.map((update) => update.done satisfies number)),
  // @ts-expect-error what it reports is what the ask declares
  sys.ask(handle, 'SAVE', { text: '' }, (updates) => updates.map((update) => update.gone)),
  // @ts-expect-error an ask the state does not answer
  sys.ask(handle, 'DROP', {}),
  // @ts-expect-error an ask with the arguments of another
  sys.ask(handle, 'GET', { text: '' }),
  // @ts-expect-error an answer is what the ask declares
  sys.ask(handle, 'GET', { by: 1 }).outcome satisfies Promise<AskEnded<A['SAVE']>>,
]

const shown = sys.read(handle)
// holds: handle.typed
export const reading = (): number => {
  if (shown === undefined) return 0
  // @ts-expect-error a field of one state is not read before the reader knows the state is there
  void shown.data.since
  // @ts-expect-error a state the shape does not have
  if (shown.at === 'gone') return 1
  return shown.at === 'busy' ? shown.data.since + shown.data.n : shown.data.n
}

// The handle of a state another state started takes what the definition named with it takes
const child = sys.at('counter/kid', counter)
// holds: handle.typed
export const reached = [
  sys.send(child, { type: 'INC' }),
  // @ts-expect-error and nothing else
  sys.send(child, { type: 'NOPE' }),
]
