// What a state takes from others, what it raises for itself, and what each is handled under, each refusal under the
// `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import { state, defineNet } from '../door/index.ts'
import type { System } from '../runtime/index.ts'

type List = { data: { picked: string | null; ticks: number } }
type ListEvent = { type: 'PICK'; id: string } | { type: 'REFRESH' }
type Tick = { type: 'TICK' }
const list = state<List, ListEvent, {}, Tick>()
const data = { picked: null, ticks: 0 }

// holds: handler.events-apart
export const apart = [
  list({
    data,
    on: {
      PICK: (event, { raise }) => (raise({ type: 'TICK' }), raise({ type: 'REFRESH' }), { data: { picked: event.id } }),
      REFRESH: (_event, { raise }) => {
        // @ts-expect-error it raises a tick, or what others may send it, and nothing else
        raise({ type: 'TOCK' })
      },
    },
    internal: { TICK: (_event, { data }) => ({ data: { ticks: data.ticks + 1 } }) },
  }),
  list({
    data,
    on: {
      // @ts-expect-error a tick is what it raises, and is taken under `internal`
      TICK: () => ({ data: { ticks: 1 } }),
    },
  }),
  list({
    data,
    internal: {
      // @ts-expect-error what others may send it is taken under `on`
      PICK: () => ({ data: { picked: null } }),
    },
  }),
]

// Every other step raises the same: the handler of what it raised, an answer, a timer, and the handlers of a view's
// rows and a read's outcome. What a hold reports to its state is one of them too.
type Get = { GET: { args: {}; answer: number } }
const answering = state<List & { arms: { t: 'single' } }, ListEvent, Get, Tick>()

// holds: handler.events-apart
export const everywhere = [
  answering({
    data,
    internal: { TICK: (_event, { raise }) => void raise({ type: 'REFRESH' }) },
    answers: { GET: (_args, { raise }) => (raise({ type: 'TICK' }), 1) },
    arms: ({ single }) => ({ t: single({ after: 1, expired: ({ raise }) => void raise({ type: 'TICK' }) }) }),
    follows: (follow) => ({
      rows: follow({ feature: 'f', view: 'v', updated: (_rows, { raise }) => void raise({ type: 'TICK' }) }),
    }),
    loads: (load) => ({ read: load({ work: () => 1, done: (_outcome, { raise }) => void raise({ type: 'TICK' }) }) }),
    holds: (hold) => ({
      socket: hold({ acquire: (_input, { report }) => (report({ type: 'TICK' }), 1), release: () => undefined }),
    }),
  }),
  answering({
    data,
    internal: {
      TICK: (_event, { raise }) => {
        // @ts-expect-error what the handler of a raised event raises is held the same
        raise({ type: 'TOCK' })
      },
    },
    answers: {
      GET: (_args, { raise }) => {
        // @ts-expect-error and what an answer raises
        raise({ type: 'TOCK' })
        return 1
      },
    },
    arms: ({ single }) => ({
      t: single({
        after: 1,
        expired: ({ raise }) => {
          // @ts-expect-error and what a timer raises
          raise({ type: 'TOCK' })
        },
      }),
    }),
    follows: (follow) => ({
      rows: follow({
        feature: 'f',
        view: 'v',
        updated: (_rows, { raise }) => {
          // @ts-expect-error and what the handler of a view's rows raises
          raise({ type: 'TOCK' })
        },
      }),
    }),
    loads: (load) => ({
      read: load({
        work: () => 1,
        done: (_outcome, { raise }) => {
          // @ts-expect-error and what the handler of a read's outcome raises
          raise({ type: 'TOCK' })
        },
      }),
    }),
    holds: (hold) => ({
      socket: hold({
        acquire: (_input, { report }) => {
          // @ts-expect-error and what a hold reports
          report({ type: 'TOCK' })
          return 1
        },
        release: () => undefined,
      }),
    }),
  }),
]

// What a state does as it is entered raises, tells and reads as a handler does
type Net = {
  here: { logs: { events: { type: 'LINE'; line: string } } }
  peers: Record<never, never>
  views: Record<never, never>
}
const listIn = defineNet<Net>().state<List, ListEvent, {}, Tick>()

// holds: handler.events-apart
export const entered = [
  listIn({
    data,
    entered: ({ raise, tell, data }) => {
      raise({ type: 'TICK' })
      raise({ type: 'REFRESH' })
      tell('logs', { type: 'LINE', line: String(data.ticks) })
      return undefined
    },
    internal: { TICK: () => undefined },
  }),
  listIn({
    data,
    entered: ({ raise }) => {
      // @ts-expect-error what it raises there is what it raises anywhere
      raise({ type: 'TOCK' })
      return undefined
    },
  }),
  listIn({
    data,
    entered: ({ tell }) => {
      // @ts-expect-error and what it tells is held to the net
      tell('logs', { type: 'LINE' })
      return undefined
    },
  }),
]

// What it raises for itself is nothing a system sends it
declare const sys: System
const running = sys.start('list', list({ data, internal: { TICK: () => undefined } }))
// holds: handler.events-apart
export const sent = [
  sys.send(running, { type: 'PICK', id: 'a' }),
  // @ts-expect-error only the list raises a tick
  sys.send(running, { type: 'TICK' }),
]
