// What a system held to a net takes of its peers, what a system's stop takes, and what a run of events needs, each refusal under the
// `@ts-expect-error` that fails the build if it compiles. Nothing here runs.
import { given } from '../contract/index.ts'
import { type Each, state } from '../door/index.ts'
import {
  address,
  system,
  windowFrame,
  type ChildOf,
  type Handle,
  type Port,
  type Shape,
  type Store,
  type System,
} from '../package/index.ts'
import type * as PkgRoot from '../package/index.ts'
import type * as PkgVue from '../package/vue.ts'
import type * as PkgTesting from '../package/testing.ts'
import { checkStore, connect, defectGuard, fromEvents, waitFor } from '../package/testing.ts'

type App = {
  here: {}
  peers: {
    runHistory: {
      events:
        | { type: 'STEP_RECORDED'; id: string; detail: string; tags: string[]; by: { name: string } }
        | { type: 'CLEARED' }
    }
    audit: { events: { type: 'NOTE'; text: string } }
  }
  views: {}
}
type Alone = { here: {}; views: {} }
type Empty = { here: {}; peers: {}; views: {} }
type Optional = { here: {}; peers?: { audit: { events: { type: 'NOTE'; text: string } } }; views: {} }

const typed = system<App>()
const window = system<App>()
const untyped = system()
const alone = system<Alone>()
const empty = system<Empty>()
const optional = system<Optional>()

/** A port written as a class, whose members read the port they are called on. */
class Recorder {
  readonly seen: string[] = []
  tell(this: Recorder, to: string, event: { readonly type: string }): void {
    this.seen.push(`${to} ${event.type}`)
  }
  ask(this: Recorder, to: string, name: string): () => void {
    this.seen.push(`${to} ${name}`)
    return () => {}
  }
  follow(this: Recorder, feature: string, view: string): () => void {
    this.seen.push(`${feature} ${view}`)
    return () => {}
  }
}

// holds: package.typed-peers
export const peers = [
  // A peer is told what its net says it takes, each event narrowed by its type
  typed.peer('runHistory', (event) => {
    if (event.type === 'STEP_RECORDED') {
      const detail: string = event.detail
      // @ts-expect-error what a peer is told is readonly
      event.detail = 'changed'
      // @ts-expect-error a list it holds is not changed in place
      event.tags.push('x')
      // @ts-expect-error nor is anything further in
      event.by.name = 'changed'
      return detail
    }
    // @ts-expect-error an event of another type carries none of its fields
    return event.detail
  }),
  // As a port, told the name and how it was sent too
  typed.peer('audit', { tell: (_name, event, how) => [event.text satisfies string, how?.origin?.step] }),
  // @ts-expect-error a name the net does not declare
  typed.peer('unknown', () => {}),
  // @ts-expect-error a peer that takes other events than its net says
  typed.peer('audit', (_event: { type: 'STEP_RECORDED'; id: string; detail: string }) => {}),
  // @ts-expect-error a peer is called unbound, so it declares no `this`
  typed.peer('audit', function (this: { n: number }) {
    void this.n
  }),
  // A port is an object whose members are called as its methods, so one written as a class is a peer
  typed.peer('audit', new Recorder()),
  // @ts-expect-error a net that says nothing of peers has none, and takes no peer
  alone.peer('runHistory', () => {}),
  // @ts-expect-error as one that declares none takes none
  empty.peer('runHistory', () => {}),
  // A net may write its peers as optional, and they are its peers all the same
  optional.peer('audit', (event) => event.text satisfies string),
  optional.peer('audit', { tell: (_name, event) => event.text satisfies string }),
  // @ts-expect-error and a name it does not declare is still none
  optional.peer('unknown', () => {}),
  // @ts-expect-error as a net whose peers can only be left out declares none
  system<{ here: {}; peers?: never; views: {} }>().peer('audit', () => {}),
  // A system held to no net takes any name, as a callback or a port
  untyped.peer('anything', (event) => event.type satisfies string),
  untyped.peer('anything', { tell: (name, event) => [name, event.type] }),
]

// holds: package.called-unbound
export const ports = [
  // A port written as a class is attached as it is, its members reading the port as `this`
  untyped.attach(new Recorder()),
  new Recorder() satisfies Port,
]

// holds: package.typed-system-is-a-system
export const asSystems = [
  // A system held to a net is a system, for whatever takes one
  typed satisfies System,
  connect(window, typed),
  connect(untyped, typed),
]

const kid = state<{ data: { n: number } }, { type: 'INC' }>()({ data: { n: 0 } })
const parent = state<{ data: { keys: readonly string[] } }>()({
  data: { keys: [] },
  starts: (start) => ({ kid: start({ each: 'keys', state: kid }) }),
})
declare const sys: System
/** What a component has as `child` of a state whose shape says nothing of what it starts. */
declare const child: ChildOf<Shape>
const componentChild = child('kid', 'a')
const top = sys.start('parent', parent)
const owned = sys.at(address(top.ref, 'kid', 'a'), kid)

/** What a component has as `child` of states that name what they start by an index signature. */
declare const childOfOne: ChildOf<{ data: {}; starts: Record<string, typeof kid> }>
declare const childOfEach: ChildOf<{ data: { keys: readonly string[] }; starts: Record<string, Each<typeof kid>> }>
declare const text: string
declare const anyName: any
declare const optionalKey: string | undefined
// A wrapper over an undeclared child can forward its optional key without narrowing the name.
export const resolveChild = (name: string, key?: string) => child(name, key)
export const optionalChild: (name: string, key?: string) => unknown = child
export const unkeyedChild = child(text, undefined)
const byKey = child.bind(null, text)
export const boundChildren = [byKey(), byKey('kid'), byKey(optionalKey)]

// Any text is a name of such a shape, of the kind it declares, and takes that kind's key alone, typed any or not
// holds: door.children-typed
export const childByIndex = [
  childOfOne(text),
  childOfOne(anyName),
  childOfEach(text, 'k'),
  childOfEach(anyName, 'k'),
  // @ts-expect-error a state that is one has no key
  childOfOne(text, 'k'),
  // @ts-expect-error nor where the name is typed any
  childOfOne(anyName, 'k'),
  // @ts-expect-error and one for each key needs its key
  childOfEach(text),
  // @ts-expect-error a possibly absent key still cannot select a keyed child
  childOfEach(text, optionalKey),
  // @ts-expect-error a declared singleton takes no key, even an explicit undefined
  childOfOne(text, undefined),
]

// holds: package.stop-takes-its-own
export const stopping = [
  sys.stop(top),
  sys.stop(sys.at('parent', parent)),
  sys.stop(),
  // A state another started is read and sent to as any is
  sys.send(owned, { type: 'INC' }),
  sys.read(owned)?.data.n satisfies number | undefined,
  // @ts-expect-error and is its starter's to stop
  sys.stop(owned),
  child('kid'),
  // @ts-expect-error even without declared starts a component cannot supply a child definition
  child('kid', 'a', kid),
  // @ts-expect-error the component's child is its starter's to stop
  sys.stop(componentChild),
  // @ts-expect-error and one a system reaches by the state that started it
  sys.stop(sys.child(top, 'kid', 'a')),
  // which is read as any is
  sys.read(sys.child(top, 'kid', 'a')),
]

const labelled = state<{ given: { label: string }; data: { label: string; count: number } }, { type: 'INC' }>()({
  data: { label: given, count: 0 },
  on: { INC: (_event, { data }) => ({ data: { count: data.count + 1 } }) },
})
const runs = { always: () => {}, steps: 1, runs: 1, seed: 1 } as const

// holds: package.from-events-given
export const drawn = [
  fromEvents({ ...runs, state: labelled, given: { label: 'a' }, events: { INC: () => ({ type: 'INC' }) } }),
  fromEvents({ ...runs, state: kid, events: { INC: () => ({ type: 'INC' }) } }),
  // @ts-expect-error a state that is given something is not run without it
  fromEvents({ ...runs, state: labelled, events: { INC: () => ({ type: 'INC' }) } }),
  // @ts-expect-error nor with something else
  fromEvents({ ...runs, state: labelled, given: { label: 1 }, events: { INC: () => ({ type: 'INC' }) } }),
  // @ts-expect-error a state that is given nothing is run with nothing
  fromEvents({ ...runs, state: kid, given: { label: 'a' }, events: { INC: () => ({ type: 'INC' }) } }),
  // @ts-expect-error a way to make an event is a way to make one of that type
  fromEvents({ ...runs, state: kid, events: { INC: () => ({ type: 'DEC' }) } }),
  // @ts-expect-error each event the state takes has a way to be made
  fromEvents({ ...runs, state: kid, events: {} }),
  fromEvents({
    ...runs,
    state: labelled,
    given: { label: 'a' },
    events: { INC: () => ({ type: 'INC' }) },
    // What holds is read of the state as it shows, which may be nothing
    always: (shown, sent) => [shown?.data.count satisfies number | undefined, sent.map((event) => event.type)],
  }),
]

type Bound = { readonly n: number }
const counted = state<{ data: { n: number } }, { type: 'INC' }>()({ data: { n: 0 } })
const running = sys.start('counted', counted)

// holds: package.called-unbound
export const unbound = [
  system({
    // @ts-expect-error what a system runs a step inside is called unbound, so it declares no `this`
    deliver: function <T>(this: Bound, _delivery: unknown, run: () => T) {
      void this.n
      return run()
    },
  }),
  system({
    // @ts-expect-error nor does its frame
    frame(this: Bound) {
      void this.n
    },
  }),
  // @ts-expect-error nor what is told it closed
  sys.onClose(function (this: Bound) {
    void this.n
  }),
  // @ts-expect-error nor what a wait asks of a state
  waitFor(sys, running, function (this: Bound) {
    return this.n > 0
  }),
  fromEvents({
    ...runs,
    state: kid,
    events: {
      // @ts-expect-error nor how a run makes an event
      INC(this: Bound) {
        void this.n
        return { type: 'INC' }
      },
    },
  }),
  fromEvents({
    ...runs,
    state: kid,
    events: { INC: () => ({ type: 'INC' }) },
    // @ts-expect-error nor what holds after each step
    always(this: Bound) {
      void this.n
    },
  }),
  fromEvents({
    ...runs,
    state: kid,
    events: { INC: () => ({ type: 'INC' }) },
    // @ts-expect-error nor what a run is set up with
    around(this: Bound) {
      void this.n
    },
  }),
  windowFrame({
    hidden: () => false,
    later: () => {},
    onHidden: () => {},
    // @ts-expect-error nor what a window gives a frame
    frame(this: Bound) {
      void this.n
    },
  }),
  fromEvents({
    ...runs,
    state: kid,
    events: { INC: () => ({ type: 'INC' }) },
    // What a run has sent is read, as every event a program is handed is
    always: (_shown, sent) => {
      // @ts-expect-error so the list is not changed in place
      sent.push({ type: 'INC' })
    },
  }),
]

// A system has no hook after a step commits: what a store sends from its own commit hook is taken in turn after that
// step, which `checks/package/package.test.mjs` runs, so a system is given no `afterTransact`
export const noCommitHook = [
  system({ onDefect: () => {} }),
  // @ts-expect-error a system takes no hook to run after a step commits
  system({ afterTransact() {} }),
]

// holds: package.called-unbound
export const loudDefects = [
  defectGuard(),
  defectGuard({ expects: (defect) => defect.message.includes('expected') }),
  defectGuard({
    // @ts-expect-error `expects` is called unbound
    expects(this: Bound) {
      return this.n > 0
    },
  }),
  fromEvents({
    ...runs,
    state: kid,
    events: { INC: () => ({ type: 'INC' }) },
    expects: (defect) => defect.ref === 'under test',
  }),
  fromEvents({
    ...runs,
    state: kid,
    events: { INC: () => ({ type: 'INC' }) },
    // @ts-expect-error `expects` is called unbound
    expects(this: Bound) {
      return this.n > 0
    },
  }),
]

declare const someStore: Store
const harness = {
  store: someStore,
  put: () => {},
  get: () => undefined,
  sync: () => {},
  drain: () => {},
  crash: () => 0,
  crashBetweenHandlers: () => {},
  loseTail: () => {},
  close: () => {},
}
function needsReceiver(this: Bound) {
  void this.n
}
function readsReceiver(this: Bound) {
  return this.n
}

// holds: package.called-unbound
export const storeChecksUnbound = [
  checkStore({ create: () => harness }),
  checkStore({
    // @ts-expect-error `create` is called unbound
    create(this: Bound) {
      void this.n
      return harness
    },
  }),
  // @ts-expect-error `put` is called unbound
  checkStore({ create: () => ({ ...harness, put: needsReceiver }) }),
  // @ts-expect-error `get` is called unbound
  checkStore({ create: () => ({ ...harness, get: readsReceiver }) }),
  // @ts-expect-error `sync` is called unbound
  checkStore({ create: () => ({ ...harness, sync: needsReceiver }) }),
  // @ts-expect-error `drain` is called unbound
  checkStore({ create: () => ({ ...harness, drain: needsReceiver }) }),
  // @ts-expect-error `crash` is called unbound
  checkStore({ create: () => ({ ...harness, crash: readsReceiver }) }),
  // @ts-expect-error `crashBetweenHandlers` is called unbound
  checkStore({ create: () => ({ ...harness, crashBetweenHandlers: needsReceiver }) }),
  // @ts-expect-error `loseTail` is called unbound
  checkStore({ create: () => ({ ...harness, loseTail: needsReceiver }) }),
  // @ts-expect-error `close` is called unbound
  checkStore({ create: () => ({ ...harness, close: needsReceiver }) }),
]

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
type SystemKeys =
  | 'start'
  | 'startFor'
  | 'child'
  | 'at'
  | 'stop'
  | 'drain'
  | 'send'
  | 'ask'
  | 'read'
  | 'snapshot'
  | 'subscribe'
  | 'port'
  | 'attach'
  | 'peer'
  | 'idle'
  | 'settled'
  | 'close'
  | 'closed'
  | 'onClose'

// Nothing a program imports names a run: System, Handle, and package exports stay unchanged.
// holds: step.named-run
export const noPublicRunSurface = [
  true satisfies Exact<keyof System, SystemKeys>,
  true satisfies Exact<keyof Handle & string, 'ref'>,
  true satisfies Exact<Extract<keyof typeof PkgRoot, 'shownRun' | 'sendRun' | 'askRun' | 'ShownRun'>, never>,
  true satisfies Exact<Extract<keyof typeof PkgVue, 'shownRun' | 'sendRun' | 'askRun' | 'ShownRun'>, never>,
  true satisfies Exact<Extract<keyof typeof PkgTesting, 'shownRun' | 'sendRun' | 'askRun' | 'ShownRun'>, never>,
  // @ts-expect-error System has no shown or run reader publicly
  sys.shown,
  // @ts-expect-error System has no run method publicly
  sys.run,
  // @ts-expect-error Handle carries no run field publicly
  running.run,
  // @ts-expect-error System.send takes no run argument publicly
  sys.send(running, { type: 'INC' }, 1),
  // @ts-expect-error Delivering carries no run field publicly
  { run: 1 } satisfies PkgRoot.Delivering,
]

// holds: package.transact-wraps-step
const legacyOptions = { name: 'editor', transact: <T>(run: () => T): T => run() }
export const volatileOption = [
  // @ts-expect-error a shared options object must not silently lose rollback
  system(legacyOptions),
  system({ volatile: (run) => run() }),
  system({
    // @ts-expect-error `volatile` is called unbound
    volatile<T>(this: Bound, run: () => T): T {
      void this.n
      return run()
    },
  }),
  checkStore({
    create: () => ({
      // @ts-expect-error `StoreHarness.volatile` is called unbound
      volatile<T>(this: Bound, run: () => T): T {
        void this.n
        return run()
      },
      put: () => {},
      get: () => undefined,
    }),
  }),
  // @ts-expect-error `transact` was renamed to `volatile` so the caller writes the word
  system({ transact: (run: () => unknown) => run() }),
]

// holds: held.teardown-budget
export const teardownLimits = [
  system({ teardown: { timeoutMs: 5_000, borrowGraceMs: 0 } }),
  system({ teardown: {} }),
  { timeoutMs: 1 } satisfies PkgRoot.TeardownOptions,
  { withinMs: 1 } satisfies PkgRoot.StopOptions,
  // @ts-expect-error a limit is a number of ms
  system({ teardown: { timeoutMs: '5000' } }),
  // @ts-expect-error and an unknown one is refused
  system({ teardown: { withinMs: 1 } }),
  sys.stop(top, { withinMs: 1_000 }),
  // All of them, with a limit
  sys.stop(undefined, { withinMs: 1_000 }),
  sys.stop(top, {}) satisfies Promise<readonly string[]>,
  sys.drain('pack', { withinMs: 1_000 }) satisfies Promise<readonly string[]>,
  sys.drain('pack') satisfies Promise<readonly string[]>,
  // @ts-expect-error a limit is not a state, so a stop of one thing is never one of all
  sys.stop({ withinMs: 1_000 }),
  // @ts-expect-error the system has the limit of all it does, and one stop its own
  sys.stop(top, { timeoutMs: 1_000 }),
  // @ts-expect-error nor is a bare number one
  sys.drain('pack', 1_000),
]

// holds: gate.sync-bounds
export const syncBoundsAndStoreTypes = [
  system({
    sync: {
      turnSteps: 64,
      softMs: 1_000,
      hardMs: 30_000,
      softHeld: 1_024,
      hardHeld: 16_384,
    },
  }),
  system({ sync: { softMs: 250 } }),
  // @ts-expect-error unknown sync bound key is refused
  system({ sync: { unknownBound: 1 } }),
  // @ts-expect-error sync bound values are numbers
  system({ sync: { softMs: '1000' } }),
  {
    watermark: true,
    step: (run) => {
      run((fn) => fn())
      return { kind: 'committed', commit: 1 }
    },
    committed: () => 1,
    durable: () => 1,
    watch: () => () => {},
    sync: (_upTo: number) => {},
  } satisfies Store,
  {
    watermark: true,
    step: () => ({ kind: 'lost', durable: 0, why: 'tail lost' }),
    committed: () => 0,
    durable: () => 0,
    watch: () => () => {},
    sync: async (_upTo: number) => {},
  } satisfies Store,
  // @ts-expect-error StepEnded 'lost' requires a finite durable number and why
  { kind: 'lost', why: 'missing durable' } satisfies PkgRoot.StepEnded,
  true satisfies Exact<PkgRoot.CommitFailed['kind'], 'aborted' | 'unknown' | 'lost'>,
]
