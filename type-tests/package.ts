// What a component is given of a state, and what it is refused, each refusal under the `@ts-expect-error` that
// fails the build if it compiles. Nothing here runs.
import type { Kernel } from '../contract/index.ts'
import { state, type Each } from '../door/index.ts'
import { system, within, type Options as PackageOptions } from '../package/index.ts'
import { vueBinding } from '../package/vue.ts'
import { waitFor } from '../package/testing.ts'
import { runtime, type Calls, type Clock, type System } from '../runtime/index.ts'

type S = { data: { n: number }; states: { idle: {}; busy: { data: { since: number } } } }
type E = { type: 'INC' } | { type: 'GO'; id: string }
const counter = state<S, E>()({ data: { n: 0 }, initial: 'idle', states: { idle: {}, busy: { data: { since: 0 } } } })
type P = { data: { keys: readonly string[] }; starts: { kid: Each<typeof counter>; one: typeof counter } }
const parent = state<P>()({
  data: { keys: [] },
  starts: (start) => ({ kid: start({ each: 'keys', state: counter }), one: start({ state: counter }) }),
})
const { useState } = vueBinding<{ counter: typeof counter; parent: typeof parent }>()

declare const app: import('vue').App
// Component tests can supply a structural stand-in without a runtime's branded child handles.
vueBinding().provide(app, {
  read: () => ({ data: { n: 0 } }),
  send: async () => {},
  subscribe: () => () => {},
  at: (ref: string) => ({ ref }),
})

const top = useState('counter')
// holds: handle.component-reads-and-sends
// holds: package.binding-per-field
export const named = [
  top.state.value.data.n satisfies number,
  top.send({ type: 'GO', id: 'x' }) satisfies Promise<void>,
  // @ts-expect-error a name the window does not run
  useState('nobody'),
  // @ts-expect-error an event the state does not take
  top.send({ type: 'NOPE' }),
  // @ts-expect-error a field of a state it may not be in
  top.state.value.data.since,
  // @ts-expect-error a component sends, and does not ask
  top.ask,
]

const above = useState('parent')
/** A name typed `any`, which may be any name the shape says it starts. */
declare const anyName: any
const kid = useState(() => above.child('kid', 'key'))
// holds: handle.component-reads-and-sends
// holds: door.children-typed
// holds: package.binding-per-field
export const started = [
  kid.send({ type: 'INC' }) satisfies Promise<void>,
  useState(() => above.child('one')).send({ type: 'INC' }),
  // @ts-expect-error a state started for each key is reached by its key
  above.child('kid'),
  // @ts-expect-error a state started once has no key
  above.child('one', 'key'),
  // @ts-expect-error a name the state does not start
  above.child('nobody'),
  // A name typed any may be any it starts, and is given a key or none
  above.child(anyName),
  above.child(anyName, 'key'),
  // @ts-expect-error a key is text
  above.child(anyName, 5),
  // @ts-expect-error a state another started may not be running
  kid.state.value.data.n,
  kid.state.value?.data.n satisfies number | undefined,
  // @ts-expect-error an event that state does not take
  kid.send({ type: 'NOPE' }),
]

declare const sys: System
vueBinding().provide(app, {
  ...sys,
  start: sys.start,
  read: (...args) => sys.read(...args),
  send: (...args) => sys.send(...args),
})
const handle = sys.start('c', counter)
// holds: handle.typed
export const waiting = [
  waitFor(sys, handle, (shown) => shown.at === 'busy' && shown.data.since > 0),
  // @ts-expect-error a state the shape does not have
  waitFor(sys, handle, (shown) => shown.at === 'gone'),
]

declare const shown: NonNullable<ReturnType<typeof sys.read<S>>>
// holds: handle.typed
export const inside = [
  within(shown, 'busy') && (shown.data.since satisfies number),
  // @ts-expect-error a field of a state it is not known to be in
  within(shown, 'idle') && shown.data.since,
  // @ts-expect-error a state the shape does not have
  within(shown, 'gone'),
]

declare const wide: { readonly at: string; readonly data: { readonly n: number } }
/** What is typed as being at any text is not narrowed away. */
export const anywhere = within(wide, 'a.b') && (wide.data.n satisfies number)

// A component hands on what it read as it is
const listState = state<{ data: { items: string[]; count: number } }, { type: 'SET'; items: string[] }>()({
  data: { items: [], count: 0 },
})
const listed = vueBinding<{ list: typeof listState }>().useState('list')
// holds: handle.component-reads-and-sends
export const handedOn = [
  listed.send({ type: 'SET', items: listed.state.value.data.items }),
  // @ts-expect-error and what it hands on is still of its own type
  listed.send({ type: 'SET', items: listed.state.value.data.count }),
]

// Inside a state is inside each state above it, however deep, and inside a parent is not inside one of its states
type Threads = {
  data: { n: number }
  states: {
    list: {}
    thread: {
      given: { threadId: string }
      initial: 'idle'
      states: { idle: {}; sending: { data: { documentId: string } } }
    }
  }
}
declare const threads: NonNullable<ReturnType<typeof sys.read<Threads>>>
// holds: handle.typed
export const nested = [
  within(threads, 'thread') && (threads.data.threadId satisfies string),
  within(threads, 'thread.sending') && (threads.data.documentId satisfies string) && threads.data.threadId,
  // @ts-expect-error inside `thread` is not enough to know it is sending
  within(threads, 'thread') && threads.data.documentId,
  // @ts-expect-error nor is a state inside it one it does not have
  within(threads, 'thread.gone'),
]

// Runtime options accept optional `calls`; the package's `system` options leave `calls` out
declare const kernel: Kernel
declare const clock: Clock
declare const calls: Calls
declare const packageHasCalls: 'calls' extends keyof PackageOptions ? true : false
export const runtimeCalls = [
  runtime(kernel)({ clock }),
  runtime(kernel)({ clock, calls }),
  packageHasCalls satisfies false,
  system({ clock }),
  // @ts-expect-error the package's `system` options do not expose `calls`
  system({ calls }),
]

// A stand-in for a leaf component need not implement child lookup.
vueBinding().provide(app, {
  read: () => ({ data: { n: 0 } }),
  send: async () => {},
  subscribe: () => () => {},
})
