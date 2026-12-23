// Install the tarball into three independent projects and run and compile their programs. The bare project has
// no optional peers. The explore project adds only @apackdev/orderings. The full project uses every export and
// the installed graph command with all peers present, and checks two copies of the package together.
//
//   node tools/package-smoke.mjs [tarball]   (without one, packs this checkout: `prepack` builds dist/ first)
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import compiler from 'typescript-6/package.json' with { type: 'json' }

// npm's own script, run by this Node, so that no shell reads a path
const npmCli = process.env.npm_execpath?.endsWith('.js')
  ? process.env.npm_execpath
  : path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')
const root = path.resolve(import.meta.dirname, '..')
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const node = (args, cwd) =>
  execFileSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const npm = (args, cwd) => node([npmCli, ...args], cwd)

const RUNS = `
import { state, system } from '@apackdev/state'
import { defectGuard, manualClock, waitFor } from '@apackdev/state/testing'
const guard = defectGuard()
const clock = manualClock()
const sys = system({ clock, onDefect: guard.onDefect })
const counter = state()({
  data: { n: 0 },
  arms: { later: { after: 10, expired: (_scope) => ({ data: { n: 100 } }) } },
  on: { ADD: (_event, { data, arm }) => (arm('later'), { data: { n: data.n + 1 } }) },
})
const handle = sys.start('counter', counter)
sys.send(handle, { type: 'ADD' })
if ((await waitFor(sys, handle, (shown) => shown.data.n === 1)).data.n !== 1) throw new Error('it did not count')
clock.advance(10)
if ((await waitFor(sys, handle, (shown) => shown.data.n === 100)).data.n !== 100) throw new Error('no timer ran')
guard.check()
sys.close()
`
const TYPES = `
import {
  defineNet,
  givenOf,
  state,
  system,
  type Asks,
  type Handle,
  type InferShape,
  type Options,
  type Started,
  type State,
  type Store,
} from '@apackdev/state'
import { checkStore, manualClock, waitFor, type StoreCaseResult } from '@apackdev/state/testing'
export const sync = (options: Options) => options.sync
const syncCount = (current: number, target: number) => { void current; void target }
export const counterWithHold = state<{ data: { n: number } }>()({
  data: { n: 0 },
  holds: hold => ({
    counter: hold({ from: ['n'], args: d => d.n, acquire: n => n, update: syncCount, release() {} }),
  }),
})
export type Net = { here: { log: { events: { type: 'LINE'; line: string } } }; peers: {}; views: {} }
export const net = defineNet<Net>()
export const ext = { ...net, name: 'app' }
export const { state: netState, define: netDefine } = net
export const logNamed = net.define('log')
export const logDefiner = net.define('log')<{ data: { n: number } }>()
export const stateDefiner = net.state<{ data: { n: number } }>()
const counter = state<{ data: { n: number } }, { type: 'ADD' }>()({
  data: { n: 0 },
  on: { ADD: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
})
export const literalAnswers = state<{}, never, {
  CLOSE: { answer: 'closed' }
  LOAD: { args: { id: number }; answer: { kind: 'ok' | 'empty'; items: number[] } }
}>()({
  answers: (answer) => ({
    CLOSE: answer({ work: () => 'closed' }),
    LOAD: answer({ prepare: ({ id }) => id, work: async (id) => ({ kind: 'ok', items: [id] }) }),
  }),
})
export const inferredData = { id: givenOf<string>(), count: 0 }
type Inferred = InferShape<{ data: typeof inferredData }>
export const inferred = state<Inferred>()({ data: inferredData })
export const watcher = state<{ data: { path: string; note: string } }>()({
  data: { path: '', note: '' },
  holds: (hold) => ({
    watch: hold({
      from: ['path'],
      args: (data) => {
        // @ts-expect-error note is absent from this selector
        void data.note
        return data.path
      },
      acquire: async (path, { retiring }) => {
        const signal: AbortSignal = retiring
        const close = () => signal.removeEventListener('abort', close)
        retiring.addEventListener('abort', close, { once: true })
        return { path, close }
      },
      update: (handle, path, { signal }) => { if (!signal.aborted) handle.path = path.toUpperCase() },
      release: (handle) => handle.close(),
    }),
  }),
})
type Page = { load: (url: string, options: { signal: AbortSignal }) => Promise<string> }
export const borrower = state<{ holds: { page: Page } }>()({
  holds: (hold) => ({ page: hold({ acquire: (): Page => ({ load: async (url) => url }), release() {} }) }),
  run: (run) => run({
    // What work is given to stop a borrow with is what the platform's own calls take
    work: (_input, { use }) => use('page', (page, { signal }) => page.load('/', { signal })),
  }),
})
export const told = net.state<{ data: { kid: Started | null } }, { type: 'GO' }>()({
  data: { kid: null },
  on: { GO: (_event, { tell }) => tell('log', { type: 'LINE', line: '' }) },
})
const sys = system({ clock: manualClock() })
export const netSys = system<Net>({ clock: manualClock() })
const handle: Handle<{ data: { n: number } }, { type: 'ADD' }> = sys.start('counter', counter)
sys.send(handle, { type: 'ADD' })
// @ts-expect-error an event the state does not take
sys.send(handle, { type: 'NOPE' })
export const n: Promise<number> = waitFor(sys, handle, (shown) => shown.data.n === 1).then((shown) => shown.data.n)
// What a function generic over what it makes returns is written in its declarations by names the package exports
export const made = <A extends Asks>() => state<{}, never, A>()({})
export const parentOf = <A extends Asks>(kid: State<{}, never, A>) =>
  state()({ starts: (start) => ({ kid: start({ state: kid }) }) })
export const checked = (store: Store): Promise<readonly StoreCaseResult[]> =>
  checkStore({ create: () => ({ store, put: () => {}, get: () => undefined, sync: () => {} }) })
`
// Compile and run the same typed program so a tagged object cannot pass as a numeric reply.
const ANSWERS = `
import { answered, prepared, state, system } from '@apackdev/state'
import { manualClock } from '@apackdev/state/testing'
export const counter = state<{ data: { n: number } }, never, {
  GET: { answer: number }
  SAVE: { answer: number }
  FROM_WORK: { answer: number }
  DENY: { answer: number; refuses: 'denied' }
}>()({
  data: { n: 0 },
  answers: (answer) => ({
    GET: () => ({ ...answered(7, { data: { n: 1 } }) }),
    SAVE: answer({ prepare: () => ({ ...prepared(12, { data: { n: 2 } }) }), work: (n) => n }),
    FROM_WORK: answer({ work: () => answered(9, { data: { n: 3 } }), done: (o) => o.ok ? o.value : 0 }),
    DENY: (_, { refuse }) => new Proxy(refuse('denied', 'no'), {}),
  }),
})
const sys = system({ clock: manualClock() })
const h = sys.start('counter', counter)
for (const [name, expected, n] of [['GET', 7, 1], ['SAVE', 12, 2], ['FROM_WORK', 9, 3]] as const) {
  const reply = await sys.ask(h, name)
  if (!reply.ok || reply.value !== expected || sys.read(h)?.data.n !== n)
    throw new Error(name + ' lost its numeric answer or state change')
}
const denied = await sys.ask(h, 'DENY')
if (denied.ok || denied.failure.kind !== 'denied') throw new Error('wrapped refusal lost its declared kind')
sys.close()
`
// Compiled with the libraries a project has by default and with those of the language alone, and run.
const BORROW = `
import { state, system, type InferShape } from '@apackdev/state'
import { defectGuard, manualClock } from '@apackdev/state/testing'
interface Reader { read(path: string): Promise<string>; close(): void }
const log: string[] = []
const open = (root: string): Reader => ({
  read: async (path) => root + path,
  close: () => { log.push('closed ' + root) },
})
const data = { root: '/a' }
export const files = state<InferShape<{ data: typeof data }> & { holds: { reader: Reader } }, { type: 'MOVE'; root: string }, {
  READ: { args: { path: string }; answer: string }
}>()({
  data,
  holds: (hold) => ({
    reader: hold({
      from: ['root'],
      args: ({ root }) => root,
      acquire: async (root, { retiring }) => {
        retiring.addEventListener('abort', () => { log.push('retiring ' + root) }, { once: true })
        return open(root)
      },
      release: (reader) => reader.close(),
    }),
  }),
  on: { MOVE: ({ root }) => ({ data: { root } }) },
  answers: (answer) => ({
    READ: answer({
      work: ({ path }, { use }) => use('reader', async (reader, { signal }) => {
        const stop = () => { log.push('told') }
        signal.addEventListener('abort', stop, { once: true })
        const text: string = await reader.read(path)
        signal.removeEventListener('abort', stop)
        // @ts-expect-error the handle has the type its shape gives
        void reader.write
        return text
      }),
    }),
  }),
  run: (run) => run({
    work: async (_input, { use }) => {
      // @ts-expect-error nothing is held under this name
      const refused = await use('writer', () => 'lent').catch((error: { code: string }) => error.code)
      log.push(refused)
    },
  }),
})
const guard = defectGuard()
const sys = system({ clock: manualClock(), onDefect: guard.onDefect })
const at = sys.start('files', files)
const first = await sys.ask(at, 'READ', { path: '/x' })
await sys.send(at, { type: 'MOVE', root: '/b' })
const second = await sys.ask(at, 'READ', { path: '/x' })
if (!first.ok || !second.ok || first.value + second.value !== '/a/x/b/x') throw new Error('it did not borrow what was selected')
await sys.stop(at)
sys.close()
if (log.join() !== 'HOLD_UNKNOWN,retiring /a,closed /a,retiring /b,closed /b') throw new Error(log.join())
`
const VUE = `
import { createApp, effectScope, nextTick, ref } from 'vue'
import { state, system } from '@apackdev/state'
import { manualClock } from '@apackdev/state/testing'
import { vueBinding } from '@apackdev/state/vue'
import { useRouteSync } from '@apackdev/state/vue-router'
const sys = system({ clock: manualClock() })
const counter = state()({ data: { n: 0 }, on: { ADD: (_event, { data }) => ({ data: { n: data.n + 1 } }), SET: (event) => ({ data: { n: event.n } }) } })
sys.start('counter', counter)
const app = createApp({ render: () => null })
const binding = vueBinding()
binding.provide(app, sys)
const scope = effectScope()
const bound = scope.run(() => app.runWithContext(() => binding.useState('counter')))
const currentRoute = ref({ n: 0 })
const router = {
  currentRoute,
  push: async (n) => { currentRoute.value = { n } },
  replace: async (n) => { currentRoute.value = { n } },
}
scope.run(() => useRouteSync(router, bound, {
  readRoute: (r) => r.n,
  readState: (v) => v.data.n,
  toEvent: (n) => ({ type: 'SET', n }),
  toLocation: (n) => n,
}))
await bound.send({ type: 'ADD' })
await nextTick()
await sys.settled()
if (bound.state.value.data.n !== 1 || currentRoute.value.n !== 1) throw new Error('a component did not read or sync what it sent')
const h = sys.start('form', state()({ data: { saved: null }, on: { SAVE: (e) => ({ data: { saved: e.v } }) } }))
const view = scope.run(() => app.runWithContext(() => binding.useState('form')))
const form = ref({ name: 'b', tags: ['x'] })
form.value.tags.push('y')
await view.send({ type: 'SAVE', v: form.value })
form.value.tags.push('z')
const saved = sys.read(h).data.saved
if (saved.tags.join() !== 'x,y' || !Object.isFrozen(saved.tags) || form.value.tags.join() !== 'x,y,z')
  throw new Error('sending a Vue form must keep the source editable and the snapshot independent')
scope.stop()
sys.close()
`
const TWO_INSTALLS = `
import assert from 'node:assert/strict'
import { createApp, effectScope, reactive, watchSyncEffect } from 'vue'
import * as first from '@apackdev/state'
import * as second from 'state-other'
import { manualClock } from '@apackdev/state/testing'
import { vueBinding as firstBinding } from '@apackdev/state/vue'
import { vueBinding as secondBinding } from 'state-other/vue'
assert.notEqual(first.system, second.system)
assert.notEqual(firstBinding, secondBinding)
for (const [runtime, author, binding, local] of [[first, second, secondBinding, firstBinding], [second, first, firstBinding, secondBinding]]) {
  const faults = []
  const sys = runtime.system({ clock: manualClock(), onFault: (error) => faults.push(error) })
  let reads = 0
  const result = new Proxy({ ok: true }, {
    get(target, key) {
      if (key === 'then' && ++reads > 1) throw Error('work return inspected twice across installations')
      return Reflect.get(target, key)
    },
  })
  const original = author.state()({ answers: (a) => ({ GET: a({ work: () => result }) }) })
  const rebuilt = sys.start('rebuilt', runtime.state()({ ...original }))
  assert.deepEqual(await sys.ask(rebuilt, 'GET'), { ok: true, value: { ok: true } })
  assert.equal(reads, 1)

  // The short hold is defined by one installation and observed by the other.
  // An external resolver must still be able to close the original feedback loop.
  const defects = [], updates = []
  const live = runtime.system({ clock: manualClock(), onDefect: d => defects.push(d.message) })
  let resume, notify
  const owner = live.start('owner', author.state()({
    data: { n: 0 }, initial: 'off',
    on: { START: () => ({ data: { n: 1 } }) },
    internal: { ENTER: () => ({ at: 'on' }), CHANGE: () => ({ data: { n: 2 } }) },
    holds: hold => ({
      receiver: hold((_, { report }) => { notify = () => report({ type: 'CHANGE' }) }),
      source: hold({
        from: ['n'], args: d => d.n, acquire() {}, release() {},
        update(_, n, { report }) { updates.push(n); if (n === 1) report({ type: 'ENTER' }) },
      }),
    }),
    states: { off: {}, on: { holds: hold => ({
      entry: hold(() => ({ then(resolve) { resume = () => resolve({ then(done) { notify(); done() } }) } })),
    }) } },
  }))
  await live.settled()
  await live.send(owner, { type: 'START' })
  resume()
  await live.settled()
  assert.deepEqual(updates, [1])
  assert.equal(live.read(owner).data.n, 2)
  assert.equal(defects.length, 1)
  assert.match(defects[0], /circle/)
  await live.stop(owner)
  live.close()

  const item = { n: 1 }
  const received = []
  const def = author.state()({
    data: { item, items: [item] },
    on: {
      RESET: () => ({ data: { item } }),
      REMOVE: (e, { data }) => ({ data: { items: data.items.filter((i) => i !== e.item) } }),
      SAVE: (e) => void received.push(e),
    },
  })
  const h = sys.start('doc', def)
  const initial = sys.read(h).data.item
  assert.equal(sys.read(h).data.items[0], initial)
  await sys.send(h, { type: 'RESET' })
  assert.equal(sys.read(h).data.item, initial)
  await sys.send(h, { type: 'REMOVE', item })
  assert.deepEqual(sys.read(h).data.items, [])

  const scope = effectScope()
  const mount = (source, install = binding) => {
    const app = createApp({})
    const { provide, useState } = install()
    provide(app, source)
    return scope.run(() => app.runWithContext(() => useState('doc')))
  }
  const failure = new Error('cannot project the edited item')
  const projected = mount({ ...sys, read(handle) {
    const value = sys.read(handle)
    if (value?.data.item.n === 2) throw failure
    return value
  } }, local)
  const bound = mount(sys)
  item.n = 2
  await sys.send(h, { type: 'RESET' })
  assert.equal(projected.state.value.data.item.n, 1)
  assert.equal(bound.state.value.data.item.n, 2)
  assert.deepEqual(faults, [failure])
  item.n = 1
  await sys.send(h, { type: 'RESET' })
  const form = reactive({ n: 1 })
  const view = bound.state.value
  const data = view.data
  const sends = []
  const stop = scope.run(() => watchSyncEffect(() => {
    sends.push(bound.send({ type: 'SAVE', view, data, form }))
  }))
  await sends[0]
  assert.equal(received[0].view, sys.read(h))
  assert.equal(received[0].data, sys.read(h).data)
  form.extra = true
  assert.equal(sends.length, 1)
  stop()

  const other = author.system({ clock: manualClock() })
  const wrong = mount({ ...sys, send: (to, e) => sys.send({ ...to, ref: 'other' }, e) })
  const crossed = mount({ ...sys, send: (to, e) => other.send({ ...to }, e) })
  assert.throws(() => wrong.send({ type: 'SAVE' }), /original system and address/)
  assert.throws(() => crossed.send({ type: 'SAVE' }), /original system and address/)
  let forward
  const delayed = mount({ ...sys, send: (to, e) => {
    forward = () => sys.send({ ...to }, e)
    return Promise.resolve()
  } })
  await delayed.send({ type: 'SAVE' })
  await sys.stop(h)
  sys.start('doc', def)
  await forward()
  assert.equal(received.length, 1)
  scope.stop()
  other.close()
  sys.close()
}
`
const VUE_TYPES = `
import { vueBinding } from '@apackdev/state/vue'
import { useRouteSync, type RouteSyncBound, type RouteSyncRouter, type RouteSyncSpec } from '@apackdev/state/vue-router'
import { state, type Each } from '@apackdev/state'
const counter = state<{ data: { n: number } }, { type: 'ADD' } | { type: 'SET'; n: number }>()({
  data: { n: 0 },
  on: {
    ADD: (_event, { data }) => ({ data: { n: data.n + 1 } }),
    SET: (event) => ({ data: { n: event.n } }),
  },
})
const card = state<{ data: { label: string } }, { type: 'PING' }>()({ data: { label: '' }, on: { PING() {} } })
const board = state<{
  data: { items: Record<string, string> }
  starts: { detail: typeof counter; card: Each<typeof card> }
}, { type: 'OPEN' }>()({
  data: { items: {} },
  starts: (start) => ({
    detail: start({ state: counter }),
    card: start({ state: card, each: 'items' }),
  }),
})
export const binding = vueBinding<{ counter: typeof counter; board: typeof board }>()
export const { provide, useState } = binding
// Generated facades infer the child from the parent, even across a package boundary.
const parent = useState('board')
const detail = useState(() => parent.child('detail'))
const item = useState(() => parent.child('card', 'k1'))
detail.send({ type: 'ADD' })
item.send({ type: 'PING' })
export const label = (): string | undefined => item.state.value?.data.label
// @ts-expect-error a keyed child needs its key
parent.child('card')
// @ts-expect-error a sibling's event is not a card event
item.send({ type: 'ADD' })
export const read = (): number => useState('counter').state.value.data.n
// @ts-expect-error a name the window does not run
export const none = () => useState('nobody')
export const sync = (router: RouteSyncRouter<{ readonly n: number }, { n: number }>) =>
  useRouteSync(router, useState('counter'), {
    readRoute: (r) => r.n,
    readState: (v) => v.data.n,
    toEvent: (n) => ({ type: 'SET', n }),
    toLocation: (n) => ({ n }),
  })
export const checkTypes = (
  b: RouteSyncBound<{ readonly n: number }, number>,
  s: RouteSyncSpec<{ readonly n: number }, number, number, { readonly n: number }, number>,
) => [b, s] as const
`
const BARE_NO_ORDERINGS = `
let code
try {
  await import('@apackdev/state/explore')
} catch (error) {
  code = error?.code
}
if (code !== 'ERR_MODULE_NOT_FOUND') throw new Error(\`expected ERR_MODULE_NOT_FOUND without @apackdev/orderings, got \${code}\`)
`
const EXPLORE = `
import { state } from '@apackdev/state'
import { everyOrder, explore, formatExplored, replay } from '@apackdev/state/explore'
const racy = state()({
  data: { n: 0 },
  calls: ({ single }) => ({
    a: single({ args: (d) => d.n, work: (n) => n + 1, done: (o, { data }) => ({ data: { n: o.ok ? o.value : data.n } }) }),
    b: single({ args: (d) => d.n, work: (n) => n + 10, done: (o, { data }) => ({ data: { n: o.ok ? o.value : data.n } }) }),
  }),
  on: { A: (_e, { call }) => void call('a'), B: (_e, { call }) => void call('b') },
})
const scenario = ({ system, schedule }) => {
  const h = system.start('racy', racy)
  schedule.does('uA', ['A', () => { void system.send(h, { type: 'A' }) }])
  schedule.does('uB', ['B', () => { void system.send(h, { type: 'B' }) }])
  return () => {
    if (system.read(h)?.data.n !== 11) throw new Error(\`lost update: \${system.read(h)?.data.n}\`)
  }
}
const failed = await explore(scenario)
if (failed.complete || failed.reduced !== false || failed.scope !== 'one-system' || !failed.failure) {
  throw new Error(\`expected race failure: \${formatExplored(failed)}\`)
}
const replayed = await replay(scenario, failed.failure.choices)
if (!(replayed.error instanceof Error) || !replayed.error.message.includes('lost update')) {
  throw new Error('replay did not reproduce failure')
}
const fixed = state()({
  data: { n: 0 },
  calls: ({ single }) => ({
    a: single({ work: () => 1, done: (o, { data }) => ({ data: { n: data.n + (o.ok ? o.value : 0) } }) }),
    b: single({ work: () => 10, done: (o, { data }) => ({ data: { n: data.n + (o.ok ? o.value : 0) } }) }),
  }),
  on: { A: (_e, { call }) => void call('a'), B: (_e, { call }) => void call('b') },
})
const passed = await everyOrder(({ system, schedule }) => {
  const h = system.start('fixed', fixed)
  schedule.does('uA', ['A', () => { void system.send(h, { type: 'A' }) }])
  schedule.does('uB', ['B', () => { void system.send(h, { type: 'B' }) }])
  return () => {
    if (system.read(h)?.data.n !== 11) throw new Error(\`bad total: \${system.read(h)?.data.n}\`)
  }
})
if (!passed.complete || passed.orderings <= 1 || passed.reduced !== false || passed.scope !== 'one-system') {
  throw new Error(\`expected complete explore pass: \${formatExplored(passed)}\`)
}
`
const EXPLORE_TYPES = `
import { defineNet, state } from '@apackdev/state'
import {
  everyOrder,
  explore,
  formatExplored,
  replay,
  sample,
  type CompleteExplored,
  type Explored,
  type Replayed,
  type Run,
  type SimStore,
} from '@apackdev/state/explore'
export type Net = { here: {}; peers: { audit: { events: { type: 'LOG'; line: string } } }; views: {} }
const net = defineNet<Net>({ peers: { audit: true } })
const counter = net.state<{ data: { n: number } }, { type: 'INC' }>()({
  data: { n: 0 },
  on: { INC: (_e, { data, tell }) => (tell('audit', { type: 'LOG', line: 'ok' }), { data: { n: data.n + 1 } }) },
})
export const runScenario = (run: Run<Net>) => {
  run.system.peer('audit', () => {})
  const h = run.system.start('counter', counter)
  run.schedule.does('u', ['inc', () => { void run.system.send(h, { type: 'INC' }) }])
}
export const e: Promise<Explored> = explore<Net>(runScenario, { faults: { store: ['aborted'] } })
export const all: Promise<CompleteExplored> = everyOrder<Net>(runScenario)
export const s: Promise<Explored> = sample<Net>(runScenario, { seed: 1, runs: 5 })
export const r: Promise<Replayed> = replay<Net>(runScenario, [0])
export const text = (x: Explored): string => formatExplored(x)
export const flag = (x: Explored): false => x.reduced
export const scope = (x: Explored): 'one-system' => x.scope
export const getStoreStep = (run: Run) => run.store.step
export const getStoreWatch = (run: Run) => run.store.watch
export const getStore = (store: SimStore) => store.step
`
const GRAPH = `
import { state } from '@apackdev/state'
import { analyseGraphs, type StateGraph } from '@apackdev/state/graph'
export const lamp = state<{ states: { off: {}; lit: {} } }, { type: 'LIGHT' }>()({
  initial: 'off',
  states: { off: { on: { LIGHT: () => ({ at: 'lit' }) } }, lit: {} },
})
const [graphs] = analyseGraphs(['graph.run.ts']).values()
export const graph: StateGraph = graphs[0]
if (graphs.length !== 1 || graph.title !== 'lamp' || !graph.complete || graph.moves[0]?.to[0] !== 'lit')
  throw new Error('the packed graph analyser missed the transition to lit')
`
const TSCONFIG = {
  compilerOptions: {
    module: 'nodenext',
    target: 'es2022',
    strict: true,
    declaration: true,
    emitDeclarationOnly: true,
    outDir: 'declared',
    skipLibCheck: false,
    types: [],
  },
  include: ['*.ts'],
}

/** The same with no library but the language's own, so nothing names a DOM or a Node type. */
const ES_TSCONFIG = {
  compilerOptions: { ...TSCONFIG.compilerOptions, lib: ['es2022'], outDir: 'declared-es' },
  include: ['borrow.run.ts'],
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'apack-state-consumer-'))
try {
  let tarball = process.argv[2] && path.resolve(process.argv[2])
  if (!tarball) {
    const [packed] = JSON.parse(npm(['pack', '--json', '--pack-destination', work], root))
    tarball = path.join(work, packed.filename)
  }
  if (!fs.existsSync(tarball)) throw new Error(`No tarball at ${tarball}`)
  const consumer = (name, installs, files, checkDeclared = ['types.d.ts']) => {
    const dir = path.join(work, name)
    fs.mkdirSync(dir)
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, private: true, type: 'module' }))
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify(TSCONFIG))
    fs.writeFileSync(path.join(dir, 'tsconfig.es.json'), JSON.stringify(ES_TSCONFIG))
    npm(['install', '--no-audit', '--no-fund', '--no-package-lock', ...installs], dir)
    for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text)
    for (const file of Object.keys(files)) if (file.endsWith('.mjs') || file.endsWith('.run.ts')) node([file], dir)
    // Check literal inference and declaration emit on each supported compiler.
    for (const compiler of ['typescript-5.7', 'typescript-6', 'typescript']) {
      const tsc = path.join(root, 'node_modules', compiler, 'bin', 'tsc')
      node([tsc, '-p', '.'], dir)
      if (files['borrow.run.ts']) node([tsc, '-p', 'tsconfig.es.json'], dir)
      for (const decl of checkDeclared) {
        const emitted = fs.readFileSync(path.join(dir, 'declared', decl), 'utf8')
        if (emitted.includes('/dist/'))
          throw new Error(`non-portable internal path in ${compiler} ${decl}:\n${emitted}`)
      }
    }
    return dir
  }
  const bare = consumer(
    'bare',
    ['--omit=peer', tarball],
    {
      'runs.mjs': RUNS,
      'no-orderings.mjs': BARE_NO_ORDERINGS,
      'types.ts': TYPES,
      'answers.run.ts': ANSWERS,
      'borrow.run.ts': BORROW,
    },
    ['types.d.ts', 'answers.run.d.ts', 'borrow.run.d.ts'],
  )
  if (fs.existsSync(path.join(bare, 'node_modules', 'vue'))) throw new Error('the bare consumer was given vue')
  if (fs.existsSync(path.join(bare, 'node_modules', 'typescript')))
    throw new Error('the bare consumer was given typescript')
  if (fs.existsSync(path.join(bare, 'node_modules', '@apackdev', 'orderings')))
    throw new Error('the bare consumer was given @apackdev/orderings')
  const orderingsDir = path.join(root, 'node_modules', '@apackdev', 'orderings')
  const [packedOrderings] = JSON.parse(
    npm(['pack', '--ignore-scripts', '--json', '--pack-destination', work], orderingsDir),
  )
  const orderingsTarball = path.join(work, packedOrderings.filename)
  const withOrderings = consumer(
    'explore',
    ['--omit=peer', tarball, orderingsTarball],
    {
      'runs.mjs': RUNS,
      'explore.mjs': EXPLORE,
      'types.ts': TYPES,
      'explore-types.ts': EXPLORE_TYPES,
    },
    ['types.d.ts', 'explore-types.d.ts'],
  )
  if (fs.existsSync(path.join(withOrderings, 'node_modules', 'vue')))
    throw new Error('the explore consumer was given vue')
  // Install the compiler API under its peer name. The compiler used to build the package has no such API.
  const full = consumer(
    'full',
    [
      tarball,
      `state-other@file:${tarball}`,
      `vue@${manifest.devDependencies.vue}`,
      orderingsTarball,
      `typescript@${compiler.version}`,
    ],
    {
      'runs.mjs': RUNS,
      'vue.mjs': VUE,
      'two-installs.mjs': TWO_INSTALLS,
      'explore.mjs': EXPLORE,
      'types.ts': TYPES,
      'vue-types.ts': VUE_TYPES,
      'explore-types.ts': EXPLORE_TYPES,
      'graph.run.ts': GRAPH,
    },
    ['types.d.ts', 'vue-types.d.ts', 'explore-types.d.ts', 'graph.run.d.ts'],
  )
  const cli = JSON.parse(
    npm(['exec', '--offline', '--call', 'node_modules/.bin/apack-state-graph --strict --json graph.run.ts'], full),
  )
  if (cli.version !== 1 || cli.files[0]?.graphs[0]?.title !== 'lamp')
    throw new Error('the installed apack-state-graph command did not report the lamp')
  console.log(`${path.basename(tarball)} passed the bare, explore and full projects, including apack-state-graph`)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
