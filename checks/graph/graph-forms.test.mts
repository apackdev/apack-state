// The forms the door writes as the contract's (`door/forms.ts`), as the graph reads them: `entered`, a step on entry
// whose moves are the state's; a short hold, which runs outside any step and moves nothing; a change that is an edit of
// a draft; a load that asks; what `child` gives, as an address; a name a net says is a peer; and a call that works
// out whom it asks.
//
//   node --test checks/graph/graph-forms.test.mts
import { deepStrictEqual, strictEqual } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { define, type Def } from '../../contract/index.ts'
import { composeGraphs, type StateGraph } from '../../graph/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { door, drive, PRELUDE, graphsIn, strictGraphsIn, messages, tsconfig, typeErrorsIn } from './graph-helpers.mts'

/** The graphs of a source that compiles: each form is read as the door types it. */
const compiled = (source: string, beside?: Record<string, string>): readonly StateGraph[] => {
  deepStrictEqual(typeErrorsIn(source, beside), [], source)
  return graphsIn(source, beside)
}
/** What each edge of a graph reaches, as a line. */
const edges = (graph: StateGraph): string[] =>
  (graph.edges ?? []).map((edge) =>
    `${edge.kind} ${edge.targetKind ?? ''} ${edge.target ?? '?'} ${edge.name ?? ''}`.trim(),
  )

/** A named but unresolved destination cannot support a definite missing-system diagnostic or a link. */
const unresolved = (graph: StateGraph, names: string[] = ['target']): void => {
  deepStrictEqual(
    edges(graph),
    names.map((name) => `tell unknown ${name} X`),
    graph.title,
  )
  strictEqual(graph.complete, false)
  strictEqual(
    graph.findings.some((f) => f.kind === 'uncertain' && f.message.includes('peer')),
    true,
  )
  const system = composeGraphs([graph], { closed: true })
  deepStrictEqual(system.findings, [])
  deepStrictEqual(system.links, [])
}

/** Compare the graph to each handler's actual delivery. System events run locally and peers produce sends. */
const deliveries = async (
  source: string,
  graphs: readonly StateGraph[],
  beside: Record<string, string> = {},
): Promise<Record<string, string[]>> => {
  const dir = mkdtempSync(join(tmpdir(), 'apack-graph-peers-'))
  try {
    for (const [name, text] of Object.entries(beside)) writeFileSync(join(dir, name), text)
    const file = join(dir, 'senders.ts')
    writeFileSync(file, PRELUDE + source)
    const defs = (await import(pathToFileURL(file).href)) as Record<string, Def>
    const observed: Record<string, string[]> = {}
    for (const graph of graphs) {
      const kernel = drive()
      for (const ref of ['target', 'other']) kernel.step({ kind: 'start', ref, state: define({ on: { X: () => {} } }) })
      kernel.step({ kind: 'start', ref: 'sender', state: defs[graph.title]! })
      const outputs = kernel.step({ kind: 'event', to: 'sender', event: { type: 'GO' } })
      deepStrictEqual(kernel.defects, [], graph.title)
      const sent = outputs.flatMap((output) => (output.kind === 'send' ? [output.peer] : []))
      const local = kernel.logs
        .at(-1)!
        .handled.filter((h) => h.kind === 'event' && h.name === 'X')
        .map((h) => h.ref)
      deepStrictEqual([...sent, ...local].sort(), (graph.edges ?? []).map((e) => e.target).sort(), graph.title)
      observed[graph.title] = sent
      for (const edge of graph.edges ?? []) {
        if (edge.targetKind === 'unknown') strictEqual(graph.complete, false)
        else strictEqual(edge.targetKind, sent.includes(edge.target!) ? 'peer' : 'system', graph.title)
      }
    }
    return observed
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

run([
  // holds: graph.peers-resolve
  [
    'aliases inherit a super write across modules until a subclass declares its own net',
    async () => {
      const beside = {
        'base.ts': `${PRELUDE}
type N = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
export const net = defineNet<N>({ peers: { target: true } })
export class Base { static net = net; static count = 0 }
export const Changed = class extends Base { static { super.net = Object.assign({}, net, { state }) } }`,
      }
      const source = `
import { Base, Changed, net } from './base.ts'
const Alias = Changed
class Child extends Changed {}
class Replaced extends Base { static { this.net = Object.assign({}, net, { state }) } }
class Restored extends Changed { static override net = net }
class Untouched extends Base { static { super.count++; void super.net } }
${['Alias', 'Child', 'Replaced', 'Restored', 'Untouched']
  .map(
    (name) =>
      `export const from${name} = ${name}.net.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => { tell('target', { type: 'X' }) } } })`,
  )
  .join('\n')}`
      const senders = compiled(source, beside)
      strictEqual(senders.length, 5)
      for (const sender of senders.slice(0, 3)) unresolved(sender)
      for (const sender of senders.slice(3)) {
        strictEqual(sender.complete, true)
        deepStrictEqual(edges(sender), ['tell peer target X'])
      }
      deepStrictEqual(await deliveries(source, senders, beside), {
        fromAlias: [],
        fromChild: [],
        fromReplaced: [],
        fromRestored: ['target'],
        fromUntouched: ['target'],
      })
    },
  ],
  // holds: graph.peers-resolve
  [
    'a static super write changes the derived receiver but leaves sibling peer nets intact',
    async () => {
      const source = `
type N = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const net = defineNet<N>({ peers: { target: true } })
class Base { static net = net }
class Derived extends Base { static { super.net = Object.assign({}, net, { state }) } }
class Override extends Base { static override net = net; static { super['net'] = Object.assign({}, net, { state }) } }
class Stable extends Base {}
${['Derived', 'Override', 'Stable']
  .map(
    (name) =>
      `export const from${name} = ${name}.net.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => { tell('target', { type: 'X' }) } } })`,
  )
  .join('\n')}`
      const senders = compiled(source)
      strictEqual(senders.length, 3)
      unresolved(senders[0]!)
      unresolved(senders[1]!)
      strictEqual(senders[2]!.complete, true)
      deepStrictEqual(edges(senders[2]!), ['tell peer target X'])
      deepStrictEqual(await deliveries(source, senders), {
        fromDerived: [],
        fromOverride: [],
        fromStable: ['target'],
      })
    },
  ],
  // holds: graph.complete-names-every-move
  [
    '`entered` moves and arms as a handler does, once its state is entered, under its own label; one that moves nowhere changes the data only, and a change that is an edit of a draft is read as the change it is, alone or beside where it moves',
    () => {
      const [g] = compiled(`
type S = { data: { n: number }; arms: { soon: 'single' }; states: { idle: {}; next: {}; last: {}; edited: {}; dead: {} } }
export const g = state<S, { type: 'EDIT' } | { type: 'BUMP' }>()({
  data: { n: 0 },
  initial: 'idle',
  arms: ({ single }) => ({ soon: single({ after: 5, expired: () => undefined }) }),
  on: {
    EDIT: () => ({ at: 'edited', data: (draft) => void (draft.n += 1) }),
    BUMP: () => ({ data: (draft) => { draft.n += 1 } }),
  },
  states: {
    idle: { entered: ({ data }) => (data.n > 0 ? { at: 'next' } : undefined) },
    next: { entered: () => ({ at: 'last', data: (draft) => void (draft.n = 0) }) },
    last: {
      entered: ({ arm }) => {
        arm('soon')
        return { data: (draft) => void (draft.n += 1) }
      },
    },
    edited: {},
    dead: {},
  },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.moves, [
        { from: 'anywhere', on: 'EDIT', to: ['edited'] },
        { from: 'idle', on: 'entered', to: ['next'] },
        { from: 'next', on: 'entered', to: ['last'] },
      ])
      deepStrictEqual(g!.stays, ['BUMP', 'entered in last'])
      deepStrictEqual(messages(g!), ['dead is never entered'])
      strictEqual(g!.text.includes('  next\n    entered → last\n'), true, g!.text)
    },
  ],
  // holds: graph.reaches
  [
    'a changing hold names its dependencies and reports to its own state from acquire and update',
    () => {
      const [g] = compiled(`
type S = { data: { files: string[]; revision: number }; states: { watching: {}; changed: {} } }
export const g = state<S, never, {}, { type: 'READY' } | { type: 'CHANGED' }>()({
  data: { files: [], revision: 0 },
  initial: 'watching',
  internal: { READY: () => undefined, CHANGED: () => ({ at: 'changed' }) },
  states: {
    watching: {
      holds: (hold) => ({
        watch: hold({
          from: ['files', 'revision'],
          args: (data) => ({ ...data }),
          acquire: (input, scope) => { scope.report({ type: 'READY' }); return input.files.length },
          update: (_held, _input, { report: changed }) => changed({ type: 'CHANGED' }),
          release: () => {},
        }),
        quiet: hold({ from: [], acquire: () => 0, release: () => {} }),
      }),
    },
    changed: {},
  },
})`)
      strictEqual(g!.complete, true)
      strictEqual(g!.text.includes('    holds watch: from files, revision\n    holds quiet\n'), true, g!.text)
      deepStrictEqual(g!.selfEvents, ['READY', 'CHANGED'])
      deepStrictEqual(g!.reportedEvents ?? [], [])
      deepStrictEqual(g!.moves, [{ from: 'anywhere', on: 'CHANGED', to: ['changed'] }])
      deepStrictEqual(messages(g!), [])
    },
  ],
  // holds: graph.reaches
  [
    'hold reports follow const aliases and literal keys, excluding methods on the held value',
    () => {
      const [g] = compiled(`
type S = { data: { revision: number } }
type Event = { type: 'READY' } | { type: 'CHANGED' } | { type: 'SYNCED' } | { type: 'COPIED' }
type Reporter = { report(event: Event): void }
export const watch = state<S, Event>()({
  data: { revision: 0 },
  holds: (hold) => ({
    watcher: hold({
      from: ['revision'],
      args: (data) => data.revision,
      acquire: (input, scope) => {
        const notify = scope.report
        notify({ type: 'READY' })
        const copy = { ...scope }
        copy.report({ type: 'COPIED' })
        return { signal: input, report(_event: { type: 'LOCAL' }) {} }
      },
      update(this: void, held, _input, scope: Reporter) {
        scope['report']({ type: 'CHANGED' })
        const alias = scope
        const send = alias['report']
        const notify = send
        notify({ type: 'SYNCED' })
        held.report({ type: 'LOCAL' })
        const other = { ...held, ask() {} }
        other.report({ type: 'LOCAL' })
        let local: typeof held.report
        local = held.report
        const copied = { send: held.report }
        copied.send({ type: 'LOCAL' })
        local({ type: 'LOCAL' })
      },
      release: () => {},
    }),
  }),
  on: { READY: () => undefined, CHANGED: () => undefined, SYNCED: () => undefined, COPIED: () => undefined },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.selfEvents, ['READY', 'COPIED', 'CHANGED', 'SYNCED'])
      deepStrictEqual(g!.reportedEvents ?? [], [])
      deepStrictEqual(composeGraphs([g!], { unused: true }).findings, [])
    },
  ],
  // holds: graph.reaches
  [
    'structurally typed hold scopes retain reports through spreads, rest bindings and assertions',
    () => {
      const [g] = compiled(`
type Event = { type: 'SPREAD' } | { type: 'REST' } | { type: 'NARROWED' } | { type: 'ALIAS' } | { type: 'LOCAL' }
type Reporter = { signal: { readonly aborted: boolean }; report(event: Event): void }
export const watch = state<{ data: { n: number } }, Event>()({
  data: { n: 1 },
  holds: (hold) => ({
    watcher: hold({
      from: ['n'],
      args: (data) => data.n,
      acquire: (_n, scope: Reporter) => {
        const copy = { ...scope, label: 'watcher' }
        copy.report({ type: 'SPREAD' })
        const { label, ...rest } = copy
        rest.report({ type: 'REST' })
        return { ...scope, report(_event: Event) {} }
      },
      update: (held, _n, scope) => {
        const narrowed = scope as Reporter
        narrowed.report({ type: 'NARROWED' })
        const { ...copy } = narrowed
        const send = copy['report']
        const { report: notify } = Object.freeze({ report: send as Reporter['report'] })
        notify({ type: 'ALIAS' })
        const unrelated: Reporter = held
        unrelated.report({ type: 'LOCAL' })
        const override = { ...scope, report(_event: { type: 'LOCAL' }) {} }
        override.report({ type: 'LOCAL' })
      },
      release: () => {},
    }),
  }),
  on: { SPREAD() {}, REST() {}, NARROWED() {}, ALIAS() {} },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.selfEvents, ['SPREAD', 'REST', 'NARROWED', 'ALIAS'])
      deepStrictEqual(g!.reportedEvents ?? [], [])
      deepStrictEqual(composeGraphs([g!], { unused: true }).findings, [])
    },
  ],
  // holds: graph.reaches
  [
    'uncertain hold report aliases cannot justify an unused event finding',
    () => {
      const variants = [
        'const post = Math.random() ? scope.report : () => {}; post(event)',
        'let post = scope.report; post(event)',
        'const post = scope.report.bind(scope); post(event)',
        'let post: typeof scope.report; post = scope.report; post(event)',
        'let post: typeof scope.report = () => {}; post = scope.report; post(event)',
        'const post = scope.report.bind(scope, event); post()',
        'const copied = { send: scope.report }; copied.send(event)',
        'const pass = (send: typeof scope.report) => send(event); pass(scope.report)',
      ]
      const graphs = compiled(
        variants
          .map(
            (alias, i) => `
export const watcher${i} = state<{ data: { n: number } }, { type: 'CHANGED' }>()({
  data: { n: 1 },
  holds: (hold) => ({
    watcher: hold({
      from: ['n'],
      args: (d) => d.n,
      acquire: (n) => n,
      update: (_held, _n, scope) => {
        const event = { type: 'CHANGED' } as const
        ${alias}
      },
      release: () => {},
    }),
  }),
  on: { CHANGED() {} },
})`,
          )
          .join('\n'),
      )
      strictEqual(graphs.length, variants.length)
      for (const graph of graphs) {
        strictEqual(graph.complete, false, graph.title)
        strictEqual(
          graph.findings.some((finding) => finding.kind === 'uncertain' && finding.message.includes('report')),
          true,
        )
        deepStrictEqual(composeGraphs([graph], { unused: true }).findings, [])
      }
    },
  ],
  // holds: graph.reaches
  [
    'reports through a whole scope or a possible alias cannot prove an event unused in either graph mode',
    () => {
      const variants = {
        direct: 'scope.report(event)',
        helper: 'const pass = (s: typeof scope) => s.report(event); pass(scope)',
        assigned: 'let copy = { ...scope, report: local }; copy = scope; copy.report(event)',
        optional: 'const extra = Math.random() ? { report: local } : {}; ({ ...scope, ...extra }).report(event)',
        optionalSource: 'const extra = Math.random() ? scope : {}; ({ report: local, ...extra }).report(event)',
        prototype: 'class Local { report() {} }; ({ ...scope, ...new Local() }).report(event)',
        inherited:
          'interface Reporter { report(e: typeof event): void }; class Local { report() {} }; const extra: Reporter = new Local(); ({ ...scope, ...extra }).report(event)',
        spreadPrototype:
          'class Local { report(_e: typeof event) {} }; const seed = { report: local }; const extra: typeof seed = new Local(); ({ ...scope, ...extra }).report(event)',
        protoOverride:
          'const custom = { report(_e: typeof event) {} }; class Fallback { report() {} }; const fallback: typeof custom = new Fallback(); ({ ...scope, ...fallback }).report(event)',
        shape: 'const copy = { ...scope, tell() {}, arm() {}, child() {}, raise() {} }; copy.report(event)',
        nestedReport: 'const { report: { report } } = { report: scope }; report(event)',
        methodTyped:
          'const s: { report(e: typeof event): void } = scope; const target = { ...s, fire() { this.report(event) } }; target.fire()',
        callable: 'const { report } = scope; const target = { report, emit() { this.report(event) } }; target.emit()',
        instantiated: 'const t = { report: scope.report, emit<T>() { this.report(event) } }; (t.emit<number>)()',
        callableAlias: 'const target = { report: scope.report, emit() { this.report(event) } }; target.emit()',
        notifyAlias:
          'const { report } = scope; const target = { report, emit() { const { report: notify } = this; notify(event) } }; target.emit()',
        methodStruct:
          'const { report } = scope; const emitter = { report, send() { const notify = this.report; notify(event) } }; emitter.send()',
        borrowed:
          'const source = { report: local, emit() { this.report(event) } }; const target = { ...source, report: scope.report }; target.emit()',
        accessor:
          'const target = { report: scope.report, get emit() { return this.report } }; const send = target.emit; send(event)',
        parenthesizedAccessor:
          'const t = { report: scope.report, get trigger() { (this).report(event); return 1 } }; void t.trigger',
        typedAccessor:
          'const t = { report: scope.report, get trigger() { (this as { report: typeof local }).report(event); return 1 } }; void t.trigger',
        frozenAccessor:
          'const t = { report: scope.report, get trigger() { Object.freeze(this).report(event); return 1 } }; void t.trigger',
        setter:
          'const target = { report: scope.report, set send(e: typeof event) { this.report(e) } }; target.send = event',
        tagged:
          'const target = { report: scope.report, emit(_s: TemplateStringsArray) { this.report(event) } }; target.emit`fire`',
        shape_unrelated:
          'const copy = { ...scope, report: local, tell() {}, arm() {}, child() {}, raise() {} }; copy.report(event)',
        method_unrelated: 'const target = { ...scope, report: local, emit() { this.report(event) } }; target.emit()',
        override_unrelated: 'const extra = { report: local }; ({ ...scope, ...extra }).report(event)',
        deleted:
          'const extra = { report: local }; const alias: Partial<typeof extra> = extra; delete alias.report; ({ ...scope, ...extra }).report(event)',
        indirectDeleted:
          "const extra = { report: local }; Reflect.deleteProperty(extra, 'report'); ({ ...scope, ...extra }).report(event)",
        nonEnumerable:
          "const extra = { report: local }; Object.defineProperty(extra, 'report', { enumerable: false }); ({ ...scope, ...extra }).report(event)",
        construct: 'class Notify { constructor(send: typeof scope.report) { send(event) } }; new Notify(scope.report)',
        call: "scope.report['call'](undefined, event)",
        bind: "const post = scope.report['bind'](undefined); post(event)",
        factory: 'const make = () => scope.report; make()(event)',
        getter: 'const copy = { get report() { return scope.report } }; copy.report(event)',
        computed: "const key = Math.random() ? 'report' : 'local'; const copy = { ...scope, local }; copy[key](event)",
        destructured:
          "const key = Math.random() ? 'report' : 'local'; const { [key]: send } = { ...scope, local }; send(event)",
        defaultArg: 'const send = (notify = scope.report) => notify(event); send()',
        member: 'class Notify { send = scope.report }; new Notify().send(event)',
        and: 'const send = Math.random() > 0.5 && scope.report; if (send) send(event)',
        or: 'const send = (Math.random() > 0.5 && local) || scope.report; send(event)',
        fallback: 'const send = (Math.random() ? local : null) ?? scope.report; send(event)',
        late: 'let send = Math.random() ? local : null; send ??= scope.report; send(event)',
        tuple: 'const [send] = [scope.report] as const; send(event)',
        nested: 'const { saved } = { saved: scope }; saved.report(event)',
        rest_unrelated: 'const {report, ...rest} = scope; ({report: local, ...rest}).report(event)',
        unrelated: 'const pass = (s: typeof scope) => s.report(event); pass({ ...scope, ...{ report: local } })',
      }
      const declarations = ['acquire', 'update'].flatMap((phase) => {
        const acquire = phase === 'acquire'
        const inputs = acquire ? '_n' : '_held, _n'
        const cases = {
          ...variants,
          rest: ['...args', `args[${acquire ? 1 : 2}].report(event)`],
          restScope: [`...[${inputs}, scope]`, 'scope.report(event)'],
          restReport: [`...[${inputs}, { report }]`, 'report(event)'],
          restMethod: [
            '...args',
            'const scope = args.slice(-1)[0] as { report(e: typeof event): void }; scope.report(event)',
          ],
          length_unrelated: ['...args', 'void args.length'],
          restObjectParam: [`...{ ${acquire ? 1 : 2}: { report } }`, 'report(event)'],
          restMutable: ['...args', `let copy = args; const { ${acquire ? 1 : 2}: { report } } = copy; report(event)`],
          restFrozen: ['...args', `const { ${acquire ? 1 : 2}: { report } } = Object.freeze(args); report(event)`],
          restObject: ['...args', `const { ${acquire ? 1 : 2}: { report } } = args; report(event)`],
          keyed: [`${inputs}, { [keys.report]: send }`, 'send(event)'],
          implicit: ['', `arguments[${acquire ? 1 : 2}].report(event)`],
          resource_unrelated: 'class Local { report = local }; const make = () => new Local().report; make()(event)',
        }
        return Object.entries(cases).map(([name, variant]) => {
          const [params, use] = typeof variant === 'string' ? [`${inputs}, scope`, variant] : variant
          const hook = acquire ? 'acquire' : 'acquire: n => n, update'
          return `
export const ${phase}_${name} = state<{ data: { n: number } }, { type: 'CHANGED' }>()({
  data: { n: 1 },
  holds: (hold) => ({
    watcher: hold({
      from: ['n'],
      args: d => d.n,
      ${hook}: ${name === 'implicit' ? 'function ()' : `(${params}) =>`} {
        const event = { type: 'CHANGED' } as const
        const local = (_e: typeof event) => {}
        ${use}
      },
      release() {},
    }),
  }),
  on: { CHANGED() {} },
})`
        })
      })
      const source = "const keys = { report: 'report' } as const\n" + declarations.join('\n')
      for (const graphs of [compiled(source), strictGraphsIn(source)]) {
        strictEqual(graphs.length, declarations.length)
        for (const graph of graphs) {
          const unrelated = graph.title.endsWith('_unrelated')
          const unused = composeGraphs([graph], { unused: true }).findings.some((f) => f.message.includes('CHANGED'))
          strictEqual(unused, unrelated, graph.title)
          if (unrelated || graph.title.endsWith('_direct') || graph.title.endsWith('_shape'))
            strictEqual(graph.complete, true, graph.title)
          deepStrictEqual(graph.reportedEvents ?? [], [], graph.title)
          if (graph.complete) deepStrictEqual(graph.selfEvents ?? [], unrelated ? [] : ['CHANGED'], graph.title)
        }
      }
    },
  ],
  // holds: graph.reaches
  [
    'a named acquire, update and short hold report to their own state',
    () => {
      const [g] = compiled(`
type Event = { type: 'OPEN' } | { type: 'SYNC' } | { type: 'SHORT' }
type Reporter = { report(event: Event): void }
const acquire = (n: number, scope: Reporter) => {
  scope.report({ type: 'OPEN' })
  return n
}
const external = (_held: unknown, _n: unknown, scope: Reporter) => scope.report({ type: 'SYNC' })
function short(_data: unknown, { report }: Reporter) {
  report({ type: 'SHORT' })
}
export const watch = state<{ data: { n: number } }, Event>()({
  data: { n: 1 },
  holds: (hold) => ({
    resource: hold({ from: ['n'], args: (d) => d.n, acquire, update: external, release() {} }),
    listener: hold(short),
  }),
  on: { OPEN() {}, SYNC() {}, SHORT() {} },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.selfEvents, ['OPEN', 'SYNC', 'SHORT'])
      deepStrictEqual(g!.reportedEvents ?? [], [])
      deepStrictEqual(composeGraphs([g!], { unused: true }).findings, [])
    },
  ],
  // holds: graph.reaches
  [
    "a short hold runs outside any step and moves nothing: what it reports is the state's own, and what it reports the state handles, wherever its handler moves",
    () => {
      const [g] = compiled(`
type S = { states: { watching: {}; seen: {} } }
const namedShortHold = (_data: unknown) => () => void 0
export const g = state<S, never, {}, { type: 'TICK' }>()({
  initial: 'watching',
  internal: { TICK: () => ({ at: 'seen' }) },
  states: {
    watching: {
      holds: (hold) => ({
        watch: hold((_data, { report }) => {
          report({ type: 'TICK' })
          return () => void 0
        }),
      }),
    },
    seen: {
      holds: (hold) => ({
        quiet: hold((_data) => () => void 0),
        named: hold(namedShortHold),
      }),
    },
  },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.selfEvents, ['TICK'])
      deepStrictEqual(g!.moves, [{ from: 'anywhere', on: 'TICK', to: ['seen'] }])
      deepStrictEqual(messages(g!), [])
    },
  ],
  // holds: graph.reaches
  [
    'a short hold reporting to an internal handler that tells a target and reports to its starter reaches both',
    () => {
      const [g] = compiled(`
type S = { reports: { type: 'DONE' }; states: { watching: {} } }
export const g = state<S, never, {}, { type: 'FORWARD' }>()({
  initial: 'watching',
  internal: {
    FORWARD: (_e, { tell, report }) => {
      tell('svc', { type: 'PING' })
      report({ type: 'DONE' })
    },
  },
  states: {
    watching: {
      holds: (hold) => ({
        watch: hold((_data, { report }) => {
          report({ type: 'FORWARD' })
        }),
      }),
    },
  },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.selfEvents, ['FORWARD'])
      deepStrictEqual(g!.reaches, ["tell 'svc'"])
      deepStrictEqual(g!.reportedEvents, ['DONE'])
      deepStrictEqual(messages(g!), [])
    },
  ],
  // holds: graph.complete-names-every-move
  [
    "a `setup`, which the door refuses, is the contract's, which an `entered` is, and is read as the `entered` it is",
    () => {
      const [g] = graphsIn(`
type S = { states: { a: {}; b: {} } }
export const g = state<S>()({
  initial: 'a',
  states: { a: { setup: () => ({ at: 'b' }) }, b: {} },
})`)
      deepStrictEqual(g!.moves, [{ from: 'a', on: 'entered', to: ['b'] }])
      deepStrictEqual(messages(g!), [])
    },
  ],
  // holds: graph.reaches
  [
    'an `entered` is handed its scope as a handler is: what it arms is armed however the scope is named or typed',
    () => {
      const [g] = compiled(`
type S = { arms: { soon: 'single' }; states: { a: {}; b: {} } }
export const g = state<S>()({
  initial: 'a',
  arms: ({ single }) => ({ soon: single({ after: 5, expired: () => ({ at: 'b' }) }) }),
  states: { a: { entered: (scope: any) => void scope.arm('soon') }, b: {} },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.reaches, ["arm 'soon'"])
      deepStrictEqual(g!.moves, [{ from: 'anywhere', on: 'soon (expired)', to: ['b'] }])
      deepStrictEqual(messages(g!), [])
    },
  ],
  // holds: graph.builders-read
  [
    'a load that asks is an ask of whom it names, however often it asks again and however many keys it reads at once, and what its `done` enters is a move',
    () => {
      const [, g] = compiled(`
type Net = {
  here: { files: { events: never; asks: { READ: { args: { path: string }; answer: string } } } }
  peers: { shell: { events: never; asks: { PEEK: { answer: number } } } }
  views: {}
}
export const files = defineNet<Net>({ peers: { shell: true } }).state<{}, never, Net['here']['files']['asks']>()({
  answers: { READ: () => '' },
})
type S = {
  data: { path: string; ids: readonly string[] }
  loads: { text: 'single'; many: 'each'; peeked: 'single' }
  states: { idle: {}; read: {}; all: {}; peeked: {} }
}
export const g = defineNet<Net>({ peers: { shell: true } }).state<S>()({
  data: { path: '', ids: [] },
  initial: 'idle',
  loads: (load) => ({
    text: load('files', 'READ', {
      from: ['path'],
      every: 1000,
      args: (data) => ({ path: data.path }),
      done: (ended) => (ended.ok ? { at: 'read' } : undefined),
    }),
    many: load('files', 'READ', {
      each: 'ids',
      every: { ms: 10, first: 'after' },
      concurrency: 2,
      args: (key) => ({ path: key }),
      done: () => ({ at: 'all' }),
    }),
    peeked: load('shell', 'PEEK', { done: (ended) => (ended.ok ? { at: 'peeked' } : undefined) }),
  }),
  states: { idle: {}, read: {}, all: {}, peeked: {} },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.moves, [
        { from: 'anywhere', on: 'text (done)', to: ['read'] },
        { from: 'anywhere', on: 'many (done)', to: ['all'] },
        { from: 'anywhere', on: 'peeked (done)', to: ['peeked'] },
      ])
      deepStrictEqual(edges(g!), ['load system files READ', 'load system files READ', 'load peer shell PEEK'])
      deepStrictEqual(g!.loads, [
        'text: files READ, from path',
        'many: files READ, each ids',
        'peeked: shell PEEK, once',
      ])
      deepStrictEqual(messages(g!), [])
    },
  ],
  // holds: graph.reaches
  [
    'what `child` gives is the address of a state this one started: a tell and a forward to it reach that state, and a read of it reaches nothing',
    () => {
      const graphs = compiled(`
import type { Each } from '${door}'
type Kid = { data: {}; given: { id: string } }
type KidAsks = { HOW: { answer: number } }
export const kid = state<Kid, { type: 'INC' }, KidAsks>()({
  data: { id: given },
  on: { INC: () => {} },
  answers: { HOW: () => 1 },
})
type S = {
  data: { ids: readonly string[]; n: number }
  starts: { kids: Each<typeof kid>; one: typeof kid }
}
export const g = state<S, { type: 'GO' }, KidAsks>()({
  data: { ids: [], n: 0 },
  starts: (start) => ({
    kids: start({ each: 'ids', args: (key) => ({ id: key }), state: kid }),
    one: start({ args: () => ({ id: 'one' }), state: kid }),
  }),
  on: {
    GO: (_, { tell, child, read }) => {
      tell(child('kids', 'a'), { type: 'INC' })
      void read(child('one'))
    },
  },
  answers: { HOW: (_, { forward, child }) => forward(child('one')) },
})`)
      const g = graphs[1]!
      deepStrictEqual(g.reaches, ["tell its 'kids'", "forward its 'one'"])
      deepStrictEqual(edges(g), [])
      deepStrictEqual(messages(g), [])
    },
  ],
  [
    'builder provenance follows merge order and stops at a reassigned parameter',
    async () => {
      const source = `
import type { DefinedNet, NetStateBuilder } from '${door}'
type N = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
const net = defineNet<N>({ peers: { target: true } })
const reassigned = (n: DefinedNet<N>) => {
  n = Object.assign({}, n, { state })
  return n.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
}
export { first as reassigned }
const first = reassigned(net)
const rebound = (make: NetStateBuilder<N>) => {
  make = Object.assign({}, net, { state }).state
  return make<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
}
export { second as rebound }
const second = rebound(net.state)
const mutated = (n: DefinedNet<N>) => {
  Object.assign(n, { state })
  return n.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
}
export { third as mutated }
const third = mutated({ ...net })
const nested = (n: { box: DefinedNet<N> }) => {
  Object.assign(n.box, { state })
  const mixed = Object.assign({}, { state }, { state: n.box.state })
  return mixed.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
}
export { fourth as nested }
const fourth = nested({ box: { ...net } })
const escaped = (n: { holder: { box: DefinedNet<N> } }) => {
  const alias = n.holder.box
  Object.assign(alias, { state })
  return n.holder.box.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
}
export { copy as escaped }
const copy = escaped({ holder: { box: { ...net } } })
const untouched = (n: { box: DefinedNet<N> }) => {
  const mixed = Object.assign({}, { state }, { state: n.box.state })
  return mixed.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
}
export { fifth as untouched }
const fifth = untouched({ box: { ...net } })
const merged = Object.assign({}, { state }, net)
export const reversed = merged.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })
const other = Object.assign({}, net, { state })
export const local = other.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => tell('target', { type: 'X' }) } })`
      const senders = compiled(source)
      strictEqual(senders.length, 8)
      for (const sender of senders) {
        if (sender.title === 'local') deepStrictEqual(edges(sender), ['tell system target X'])
        else if (sender.title === 'untouched' || sender.title === 'reversed')
          deepStrictEqual(edges(sender), ['tell peer target X'])
        else unresolved(sender)
      }
      deepStrictEqual(await deliveries(source, senders), {
        reassigned: [],
        rebound: [],
        mutated: [],
        nested: [],
        escaped: [],
        untouched: ['target'],
        reversed: ['target'],
        local: [],
      })
    },
  ],
  // holds: graph.peers-resolve
  [
    'the static receiver can replace a class net, while an instance or another field leaves that net alone',
    async () => {
      const setup = `
type N = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const net = defineNet<N>({ peers: { target: true } })
`
      const beside = {
        'box.ts': `${PRELUDE}${setup}
export const Expression = class {
  static net = net
  static {
    const owner = this
    owner.net = Object.assign({}, owner.net, { state })
  }
}`,
      }
      const source = `${setup}
import { Expression } from './box.ts'
class Block {
  static net = net
  static { this.net = Object.assign({}, this.net, { state }) }
}
class Method {
  static net = net
  static replace() { this['net'] = Object.assign({}, this.net, { state }) }
}
Method.replace()
class Field {
  static net = net
  static set = (() => this.net = Object.assign({}, this.net, { state }))()
}
const Alias = Expression
const Holder = { Block, Expression }
class Inherited extends Expression {}
class Stable {
  static net = net
  static count = 0
  static { this.count++; void this.net }
  net = net
  replace() { this.net = Object.assign({}, this.net, { state }) }
}
${['Block', 'Method', 'Field', 'Expression', 'Alias', 'Inherited', 'Holder.Block', 'Holder.Expression', 'Stable']
  .map(
    (name) =>
      `export const from${name.replace('.', '')} = ${name}.net.state<{}, { type: 'GO' }>()({ on: { GO: (_, { tell }) => { tell('target', { type: 'X' }) } } })`,
  )
  .join('\n')}`
      const senders = compiled(source, beside)
      strictEqual(senders.length, 9)
      for (const sender of senders.slice(0, -1)) unresolved(sender)
      strictEqual(senders.at(-1)!.complete, true)
      deepStrictEqual(edges(senders.at(-1)!), ['tell peer target X'])
      deepStrictEqual(await deliveries(source, senders, beside), {
        fromBlock: [],
        fromMethod: [],
        fromField: [],
        fromExpression: [],
        fromAlias: [],
        fromInherited: [],
        fromHolderBlock: [],
        fromHolderExpression: [],
        fromStable: ['target'],
      })
    },
  ],
  // holds: graph.peers-resolve
  [
    'a name a net says is a peer is told and asked as a peer, bare as by `{ peer }`, and composed it reaches the state of its name on the other side',
    async () => {
      const source = `
import type { DefinedNet, Net } from '${door}'
type N = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
const net = defineNet<N>({ peers: { target: true } })
const nets = { main: net }
class App { static net = net }
export const object = nets.main.state<{}, {type:'GO'}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })
export const field = App.net.define('box')<{}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })
const parameter = (n: DefinedNet<N>) => n.state<{}, {type:'GO'}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })
export { built as parameter }
const built = parameter(net)
const erased = (n: DefinedNet<any>) => n.state<{}, {type:'GO'}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })
export { anonymous as erased }
const anonymous = erased(net)
const wide = (n: DefinedNet<Net>) => n.state<{}, {type:'GO'}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })
export { broad as wide }
const broad = wide(net as unknown as DefinedNet<Net>)
const replaced = Object.assign({}, net, { state })
export const bare = replaced.state<{}, {type:'GO'}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })
const mutable = { main: net }
mutable.main = Object.assign({}, net, { state })
export const changed = mutable.main.state<{}, {type:'GO'}>()({ on: { GO: (_, {tell}) => { tell('target', {type:'X'}) } } })`
      const senders = compiled(source)
      strictEqual(senders.length, 7)
      for (const sender of senders.slice(0, 3)) {
        strictEqual(sender.complete, true)
        deepStrictEqual(edges(sender), ['tell peer target X'])
        deepStrictEqual(composeGraphs([sender], { closed: true }).findings, [])
      }
      for (const sender of [senders[3]!, senders[4]!, senders[6]!]) unresolved(sender)
      deepStrictEqual(edges(senders[5]!), ['tell system target X'])
      strictEqual(composeGraphs([senders[5]!], { closed: true }).findings.length, 1)
      await deliveries(source, senders)
      const graphs = compiled(`
type BackendNet = {
  here: { store: { events: { type: 'PUT' } } }
  peers: { notes: { events: { type: 'NOTIFIED' } }; other: { events: { type: 'X' } } }
  views: {}
}
type WindowNet = { here: {}; peers: { notes: { events: { type: 'SAVE' } } }; views: {} }
export const backend = defineNet<BackendNet>({ peers: { notes: true, other: true } }).state<{}, { type: 'SAVE' } | { type: 'GO' }>()({
  on: {
    SAVE: () => {},
    GO: (_, { tell }) => {
      tell('notes', { type: 'NOTIFIED' })
      tell({ peer: 'other' }, { type: 'X' })
      tell('store', { type: 'PUT' })
    },
  },
})
export const window = defineNet<WindowNet>({ peers: { notes: true } }).state<{}, { type: 'NOTIFIED' } | { type: 'CLICK' }>()({
  on: { NOTIFIED: () => {}, CLICK: (_, { tell }) => void tell('notes', { type: 'SAVE' }) },
})`)
      deepStrictEqual(edges(graphs[0]!), ['tell peer notes NOTIFIED', 'tell peer other X', 'tell system store PUT'])
      deepStrictEqual(edges(graphs[1]!), ['tell peer notes SAVE'])
      const composed = composeGraphs(graphs, { wiring: { notes: 'backend', 'surface:notes': 'window' } })
      deepStrictEqual(
        composed.links.map((link) => [link.from, link.to, link.edge.name]),
        [
          ['notes', 'surface:notes', 'NOTIFIED'],
          ['surface:notes', 'notes', 'SAVE'],
        ],
      )
      // A net whose `peers` may be left out names its peers all the same, whether built through `net.state`,
      // `net.define`, or a destructured `{ state, define }`.
      const [optional, viaDefine, viaDestructured] = compiled(`
type Net = { here: { box: { events: { type: 'PING' } } }; peers?: { audit: { events: { type: 'LOG' }; asks: {} } }; views: {} }
const net = defineNet<Net>({ peers: { audit: true } })
const { state: s, define } = net
export const g = net.state<{}, { type: 'GO' }>()({
  on: { GO: (_e, { tell }) => { tell('audit', { type: 'LOG' }) } },
})
export const d = net.define('box')()({
  on: { PING: (_e, { tell }) => { tell('audit', { type: 'LOG' }) } },
})
export const k = define('box')()({
  on: { PING: (_e, { tell }) => { tell('audit', { type: 'LOG' }) } },
})
void s`)
      deepStrictEqual(edges(optional!), ['tell peer audit LOG'])
      deepStrictEqual(edges(viaDefine!), ['tell peer audit LOG'])
      deepStrictEqual(edges(viaDestructured!), ['tell peer audit LOG'])
      // Namespace-imported and object-held `net.define` / `net.state` also resolve peer edges as peers.
      const [viaNamespace, viaHolder] = compiled(
        `
import * as netMod from './net.ts'
const holder = { define: netMod.appDefine }
export const ns = netMod.appDefine('box')()({
  on: { PING: (_e, { tell }) => { tell('audit', { type: 'LOG' }) } },
})
export const held = holder.define('box')()({
  on: { PING: (_e, { tell }) => { tell('audit', { type: 'LOG' }) } },
})`,
        {
          'net.ts': `import { defineNet } from '${door}'
export type Net = { here: { box: { events: { type: 'PING' } } }; peers: { audit: { events: { type: 'LOG' }; asks: {} } }; views: {} }
export const appNet = defineNet<Net>({ peers: { audit: true } })
export const appDefine = appNet.define
`,
        },
      )
      deepStrictEqual(edges(viaNamespace!), ['tell peer audit LOG'])
      deepStrictEqual(edges(viaHolder!), ['tell peer audit LOG'])
      // A shared definition passed to `net.define`, a destructured `define`, or an aliased destructured `define` stays
      // read-only for spreads, because the analyser recognises all three as library state builders.
      const [, spreadFromMember, , spreadFromDestructured, , spreadFromAliased] = compiled(`
type Net = { here: { box: { events: { type: 'GO' } } }; peers: {}; views: {} }
type S = { states: { a: {}; b: {} } }
const net = defineNet<Net>()
const { define } = net
const { define: aliasedDefine } = net
const defA = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
const defB = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
const defC = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
export const m1 = net.define('box')<S>()(defA)
export const m2 = state<S, { type: 'GO' }>()({ ...defA })
export const d1 = define('box')<S>()(defB)
export const d2 = state<S, { type: 'GO' }>()({ ...defB })
export const a1 = aliasedDefine('box')<S>()(defC)
export const a2 = state<S, { type: 'GO' }>()({ ...defC })`)
      strictEqual(spreadFromMember!.complete, true)
      strictEqual(spreadFromDestructured!.complete, true)
      strictEqual(spreadFromAliased!.complete, true)
      deepStrictEqual(messages(spreadFromMember!), [])
      deepStrictEqual(messages(spreadFromDestructured!), [])
      deepStrictEqual(messages(spreadFromAliased!), [])
      // Namespace-imported `S.defineNet` and `const`-aliased `defineNet` stay trusted as read-only kernel builders.
      const [, spreadFromNs, , spreadFromNsDestr, , spreadFromConstAlias] = compiled(`
import * as S from '${door}'
type Net = { here: { box: { events: { type: 'GO' } } }; peers: {}; views: {} }
type Shape = { states: { a: {}; b: {} } }
const nsNet = S.defineNet<Net>()
const { define: nsDefine } = S.defineNet<Net>()
const mk = defineNet
const aliasNet = mk<Net>()
const defA = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
const defB = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
const defC = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
export const n1 = nsNet.define('box')<Shape>()(defA)
export const n2 = S.state<Shape, { type: 'GO' }>()({ ...defA })
export const d1 = nsDefine('box')<Shape>()(defB)
export const d2 = S.state<Shape, { type: 'GO' }>()({ ...defB })
export const a1 = aliasNet.define('box')<Shape>()(defC)
export const a2 = state<Shape, { type: 'GO' }>()({ ...defC })`)
      strictEqual(spreadFromNs!.complete, true)
      strictEqual(spreadFromNsDestr!.complete, true)
      strictEqual(spreadFromConstAlias!.complete, true)
      deepStrictEqual(messages(spreadFromNs!), [])
      deepStrictEqual(messages(spreadFromNsDestr!), [])
      deepStrictEqual(messages(spreadFromConstAlias!), [])
      // A user-declared `NetDefiner` / `NetStateBuilder` interface around bare `state` (member or destructured),
      // and a spread of a real `DefinedNet` that replaces `.state` with bare `state`, are NOT library `DefinedNet`
      // builders and must not misclassify system tells as peer tells.
      const [spoofedSender, spoofedDestructured, spreadBare] = compiled(`
type FakeNet = { peers: { target: { events: { type: 'X' } } } }
interface NetDefiner<N> { readonly __spoof?: N }
type SpoofDefiner<S extends { data?: Record<string, unknown> }, E extends { type: string }> =
  NetDefiner<FakeNet> & ReturnType<typeof state<S, E>>
const spoofed = <S extends { data?: Record<string, unknown> }, E extends { type: string }>() =>
  state<S, E>() as SpoofDefiner<S, E>
const wrapper = { state: spoofed }
const { state: spoofedState } = wrapper
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const forged = { ...realNet, state }
export const sender = wrapper.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const destr = spoofedState<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const bare = forged.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})`)
      deepStrictEqual(edges(spoofedSender!), ['tell system target X'])
      deepStrictEqual(edges(spoofedDestructured!), ['tell system target X'])
      deepStrictEqual(edges(spreadBare!), ['tell system target X'])
      // Destructuring a non-net property from an object intersecting `DefinedNet` must NOT treat it as a peer net,
      // while destructuring or accessing a real `net.state` through shorthand objects, namespace-exported bindings,
      // barrel re-exports, and default exports MUST preserve peer resolution.
      const [
        extLocal,
        extNamespace,
        wrappedDestr,
        fromShorthandDestr,
        fromNsBinding,
        fromShorthandProp,
        fromNsDestr,
        fromBarrelDestr,
        fromDefaultExport,
      ] = compiled(
        `
import * as extMod from './ext.ts'
import * as barrel from './barrel.ts'
import defaultNetState from './ext.ts'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const ext = Object.assign({}, realNet, { plain: state })
const { plain } = ext
const box = { make: realNet.state }
const { make } = box
const netState = realNet.state
const shortBox = { netState }
const { netState: fromShort } = shortBox
const { realState: fromNs } = extMod
const { directState: fromBarrel } = barrel
export const a = plain<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const b = extMod.plain<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const c = make<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const d = fromShort<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const e = extMod.realState<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const f = shortBox.netState<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const g1 = fromNs<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const g2 = fromBarrel<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const g3 = defaultNetState<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})`,
        {
          'ext.ts': `import { defineNet, state } from '${door}'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
export const { plain } = Object.assign({}, realNet, { plain: state })
export const { state: realState } = realNet
export const directState = realNet.state
export default realNet.state
`,
          'barrel.ts': `export { directState } from './ext.ts'\n`,
        },
      )
      deepStrictEqual(edges(extLocal!), ['tell system target X'])
      deepStrictEqual(edges(extNamespace!), ['tell system target X'])
      deepStrictEqual(edges(wrappedDestr!), ['tell peer target X'])
      deepStrictEqual(edges(fromShorthandDestr!), ['tell peer target X'])
      deepStrictEqual(edges(fromNsBinding!), ['tell peer target X'])
      deepStrictEqual(edges(fromShorthandProp!), ['tell peer target X'])
      deepStrictEqual(edges(fromNsDestr!), ['tell peer target X'])
      deepStrictEqual(edges(fromBarrelDestr!), ['tell peer target X'])
      deepStrictEqual(edges(fromDefaultExport!), ['tell peer target X'])
      // Overwritten `state`/`define` on `Object.assign` intersections and merged `DefinedNet`s (including saved
      // namespace exports) must NOT misclassify system tells as peer tells; element access (`net['state']`,
      // `net['define']`), computed-key destructuring, and namespace/destructured default exports MUST preserve peer
      // resolution.
      const [
        overwrittenState,
        overwrittenStateDestr,
        overwrittenDefine,
        mergedNets,
        elemState,
        elemDefine,
        computedState,
        computedDefine,
        nsDefaultProp,
        nsDefaultDestr,
        nsSavedOwState,
        nsDestrSavedOwState,
      ] = compiled(
        `
import * as extMod from './ext.ts'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type OtherNet = { here: { target: { events: { type: 'X' } } }; peers: { other: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const otherNet = defineNet<OtherNet>({ peers: { other: true } })
const owState = Object.assign({}, realNet, { state })
const { state: owStateDestr } = owState
const owDefine = Object.assign({}, realNet, { define: (_name: string) => state })
const merged = Object.assign({}, realNet, otherNet)
const { ['state']: compS, ['define']: compD } = realNet
const { default: destrDefault, savedOwState: destrSavedOwState } = extMod
export const s1 = owState.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s2 = owStateDestr<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s3 = owDefine.define('box')<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s4 = merged.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s5 = realNet['state']<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s6 = realNet['define']('box')<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s7 = compS<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s8 = compD('box')<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s9 = extMod.default<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s10 = destrDefault<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s11 = extMod.savedOwState({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const s12 = destrSavedOwState({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})`,
        {
          'ext.ts': `import { defineNet, state } from '${door}'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
export const savedOwState = Object.assign({}, realNet, { state }).state<{ data: { n: number } }, { type: 'GO' }>()
export default realNet.state
`,
        },
      )
      deepStrictEqual(edges(overwrittenState!), ['tell system target X'])
      deepStrictEqual(edges(overwrittenStateDestr!), ['tell system target X'])
      deepStrictEqual(edges(overwrittenDefine!), ['tell system target X'])
      deepStrictEqual(edges(mergedNets!), ['tell system target X'])
      deepStrictEqual(edges(elemState!), ['tell peer target X'])
      deepStrictEqual(edges(elemDefine!), ['tell peer target X'])
      deepStrictEqual(edges(computedState!), ['tell peer target X'])
      deepStrictEqual(edges(computedDefine!), ['tell peer target X'])
      deepStrictEqual(edges(nsDefaultProp!), ['tell peer target X'])
      deepStrictEqual(edges(nsDefaultDestr!), ['tell peer target X'])
      deepStrictEqual(edges(nsSavedOwState!), ['tell system target X'])
      deepStrictEqual(edges(nsDestrSavedOwState!), ['tell system target X'])
      // Spread-merged and rest-omitted `Object.assign` nets resolve peers strictly from the builder's own net,
      // reassigned `let` / nested / array / parameter bindings follow control-flow narrowing without stale peers,
      // stored definers and inline factories preserve peer identity, and spreading a builder (`{ ...net.state }`)
      // cannot poison another builder or bare `state` through `Object.assign`.
      const [
        spreadS,
        spreadD,
        restMerged,
        reassignedVar,
        reassignedNested,
        reassignedArray,
        reassignedParam,
        storedNet,
        storedPlain,
        inlineStateFactory,
        inlineDefineFactory,
        spreadAssignOtherDefiner,
        spreadAssignOtherDefine,
        spreadAssignOtherBuilder,
        spreadAssignBareDefiner,
        savedOwStateDefiner,
        savedOwDefineNamed,
        nonNullOwState,
        satisfiesOwState,
        savedMergedDefineNamed,
        wrappedOwArrow,
        wrappedOwFn,
        castOwDirect,
        castOwAs,
        overwrittenNamedBuilder,
      ] = compiled(`
import type { NetDefiner } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type OtherNet = {
  here: { box: { events: { type: 'GO' } }; target: { events: { type: 'X' } } }
  peers: { other: { events: { type: 'X' } } }
  views: {}
}
const realNet = defineNet<RealNet>({ peers: { target: true } })
const otherNet = defineNet<OtherNet>({ peers: { other: true } })
const owState = Object.assign({}, realNet, { state })
const owDefine = Object.assign({}, realNet, { define: (_name: string) => state })
const owNamed = Object.assign({}, { b: realNet.define('box') }, { b: state }).b
const mergedNets = Object.assign({}, realNet, otherNet)
const { state: _droppedS, ...restS } = realNet
const mergedS = { ...otherNet, ...restS }
const { define: _droppedD, ...restD } = realNet
const mergedD = { ...otherNet, ...restD }
const mergedRest = Object.assign({}, restS, otherNet)
let b: typeof state | typeof realNet.state = realNet.state
b = state
let { net: { state: bn } }: { net: { state: typeof state | typeof realNet.state } } = { net: realNet }
bn = state
let [{ state: ba }]: [{ state: typeof state | typeof realNet.state }] = [realNet]
ba = state
const savedNetDefiner = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
const savedPlainDefiner = state<{ data: { n: number } }, { type: 'GO' }>()
const makeStateDefiner = () => realNet.state<{ data: { n: number } }, { type: 'GO' }>()
const makeBoxDefiner = () => realNet.define('box')<{ data: { n: number } }>()
const assignedOtherDefiner = Object.assign(otherNet.state<{ data: { n: number } }, { type: 'GO' }>(), {
  ...realNet.state,
})
const assignedOtherDefine = Object.assign(otherNet.define('target')<{ data: { n: number } }>(), {
  ...realNet.define,
})
const assignedOtherBuilder = Object.assign(otherNet.state, { ...realNet.state })
const assignedBareDefiner = Object.assign(state<{ data: { n: number } }, { type: 'GO' }>(), { ...realNet.state })
const savedOwState = owState.state<{ data: { n: number } }, { type: 'GO' }>()
const savedOwNamed = owDefine.define('box')
const savedMergedNamed = mergedNets.define('box')
const mkOwArrow = () => owState.state<{ data: { n: number } }, { type: 'GO' }>()
function mkOwFn() {
  return owState.state<{ data: { n: number } }, { type: 'GO' }>()
}
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
export const s1 = mergedS.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } },
})
export const s2 = mergedD.define('box')<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } },
})
export const r1 = mergedRest.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } },
})
export const r2 = b<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r3 = bn<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r4 = ba<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const make = ({ state: bp }: { state: typeof state | typeof realNet.state }) => {
  bp = state
  return bp<{ data: { n: number } }, { type: 'GO' }>()({
    data: { n: 0 },
    on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
  })
}
export const r5 = savedNetDefiner({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r6 = savedPlainDefiner({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r7 = makeStateDefiner()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r8 = makeBoxDefiner()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r9 = assignedOtherDefiner({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } },
})
export const r10 = assignedOtherDefine({
  data: { n: 0 },
  on: { X: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } },
})
export const r11 = assignedOtherBuilder<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } },
})
export const r12 = assignedBareDefiner({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r13 = savedOwState({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r14 = savedOwNamed<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r15 = (owState.state<{ data: { n: number } }, { type: 'GO' }>()!)({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r16 = (owState.state<{ data: { n: number } }, { type: 'GO' }>() satisfies object)({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r17 = savedMergedNamed<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r18 = mkOwArrow()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r19 = mkOwFn()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r20 = (owState.state<{ data: { n: number } }, { type: 'GO' }>() as RealDefiner)({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
export const r21 = (owState.state<{ data: { n: number } }, { type: 'GO' }>() as unknown as RealDefiner)({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})
const savedOwNamedBuilder = owNamed<{ data: { n: number } }>()
export const r22 = savedOwNamedBuilder({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})`)
      deepStrictEqual(edges(spreadS!), ['tell system target X', 'tell peer other X'])
      deepStrictEqual(edges(spreadD!), ['tell system target X', 'tell peer other X'])
      deepStrictEqual(edges(restMerged!), ['tell system target X', 'tell peer other X'])
      deepStrictEqual(edges(reassignedVar!), ['tell system target X'])
      deepStrictEqual(edges(reassignedNested!), ['tell system target X'])
      deepStrictEqual(edges(reassignedArray!), ['tell system target X'])
      deepStrictEqual(edges(reassignedParam!), ['tell system target X'])
      deepStrictEqual(edges(storedNet!), ['tell peer target X'])
      deepStrictEqual(edges(storedPlain!), ['tell system target X'])
      deepStrictEqual(edges(inlineStateFactory!), ['tell peer target X'])
      deepStrictEqual(edges(inlineDefineFactory!), ['tell peer target X'])
      deepStrictEqual(edges(spreadAssignOtherDefiner!), ['tell system target X', 'tell peer other X'])
      deepStrictEqual(edges(spreadAssignOtherDefine!), ['tell system target X', 'tell peer other X'])
      deepStrictEqual(edges(spreadAssignOtherBuilder!), ['tell system target X', 'tell peer other X'])
      deepStrictEqual(edges(spreadAssignBareDefiner!), ['tell system target X'])
      deepStrictEqual(edges(savedOwStateDefiner!), ['tell system target X'])
      deepStrictEqual(edges(savedOwDefineNamed!), ['tell system target X'])
      deepStrictEqual(edges(nonNullOwState!), ['tell system target X'])
      deepStrictEqual(edges(satisfiesOwState!), ['tell system target X'])
      deepStrictEqual(edges(savedMergedDefineNamed!), ['tell system target X'])
      deepStrictEqual(edges(wrappedOwArrow!), ['tell system target X'])
      deepStrictEqual(edges(wrappedOwFn!), ['tell system target X'])
      deepStrictEqual(edges(castOwDirect!), ['tell system target X'])
      deepStrictEqual(edges(castOwAs!), ['tell system target X'])
      deepStrictEqual(edges(overwrittenNamedBuilder!), ['tell system target X'])
      // Angle-bracket type assertion (non-erasable syntax, so checked via `graphsIn` rather than `compiled`)
      const [castOwAngle] = graphsIn(`
import type { NetDefiner } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const owState = Object.assign({}, realNet, { state })
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
export const r = (<RealDefiner>(owState.state<{ data: { n: number } }, { type: 'GO' }>() as unknown))({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})`)
      deepStrictEqual(edges(castOwAngle!), ['tell system target X'])
      // Non-const or factory-wrapped `DefinedNet` builders must NOT be trusted as read-only kernel calls:
      // otherwise a wrapper that mutates a shared substate could hide a live arm behind a false dead-timer claim.
      for (const [expectedBuilder, untrusted] of [
        [
          "define('box')<Shape>()",
          `
type Net = { here: { box: { events: { type: 'GO' } } }; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub: { on: { GO: (e: { type: 'GO' }, s: { arm: (k: 'u') => void }) => void } } = { on: { GO: () => {} } }
let { define } = defineNet<Net>()
define = define
export const mut = define('box')<Shape>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        ],
        [
          "net.state<Shape, { type: 'GO' }>()",
          `
type Net = { here: { box: { events: { type: 'GO' } } }; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub: { on: { GO: (e: { type: 'GO' }, s: { arm: (k: 'u') => void }) => void } } = { on: { GO: () => {} } }
let net = defineNet<Net>()
net = net
export const mut = net.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        ],
        [
          "mk().define('box')<Shape>()",
          `
import type { DefinedNet } from '${door}'
type Net = { here: { box: { events: { type: 'GO' } } }; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub: { on: { GO: (e: { type: 'GO' }, s: { arm: (k: 'u') => void }) => void } } = { on: { GO: () => {} } }
const mk = (): DefinedNet<Net> => defineNet<Net>()
export const mut = mk().define('box')<Shape>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        ],
        [
          "s<Shape, { type: 'GO' }>()",
          `
import type { DefinedNet } from '${door}'
type Net = { here: { box: { events: { type: 'GO' } } }; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub: { on: { GO: (e: { type: 'GO' }, s: { arm: (k: 'u') => void }) => void } } = { on: { GO: () => {} } }
const mk = (): DefinedNet<Net> => defineNet<Net>()
const { state: s } = mk()
export const mut = s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        ],
      ] as const) {
        const [, g] = compiled(untrusted)
        strictEqual(
          messages(g!).some((m) => m.includes('nothing arms u')),
          false,
          `untrusted builder must not emit false dead-timer finding: ${messages(g!).join('; ')}`,
        )
        strictEqual(
          messages(g!).some((m) => m.includes(expectedBuilder) && m.includes('not a fixed library builder')),
          true,
          `expected uncertain finding to name ${expectedBuilder}, got: ${messages(g!).join('; ')}`,
        )
      }
      // D-1: `DefinedNet` and `NetDefiner` are invariant in `N`: cross-net assignment (both directions),
      // conditional net selection, and array net selection are each TypeScript errors on their own (no `tell` error
      // masking invariance under a covariant-only or contravariant-only brand).
      const netHeader = `
import type { DefinedNet, NetDefiner, NetStateBuilder } from '${door}'
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
type NoPeers = { here: {}; views: {}; peers: {} }
const a = defineNet<WithPeer>({ peers: { target: true } })
const b = defineNet<NoPeers>()
declare const c: boolean`
      for (const bad of [
        `${netHeader}
const lied: DefinedNet<NoPeers> = a
export const g = lied.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `${netHeader}
const lied: DefinedNet<WithPeer> = b
export const g = lied.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `${netHeader}
const lied: NetDefiner<NoPeers, { data: { n: number } }, { type: 'GO' }, {}, never> = a.state<{ data: { n: number } }, { type: 'GO' }>()
export const g = lied({ data: { n: 0 } })`,
        `${netHeader}
const lied: NetDefiner<WithPeer, { data: { n: number } }, { type: 'GO' }, {}, never> = b.state<{ data: { n: number } }, { type: 'GO' }>()
export const g = lied({ data: { n: 0 } })`,
        `${netHeader}
export const g = (c ? a : b).state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `${netHeader}
export const g = [b, a][0]!.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `import type { DefinedNet } from '${door}'
type OptPeers = { here: {}; views: {}; peers?: { target: { events: { type: 'X' } } } }
type OmittedPeers = { here: {}; views: {} }
const opt = defineNet<OptPeers>({ peers: { target: true } })
const lied: DefinedNet<OmittedPeers> = opt
export const g = lied.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `import type { DefinedNet } from '${door}'
type OptPeers = { here: {}; views: {}; peers?: { target: { events: { type: 'X' } } } }
type OmittedPeers = { here: {}; views: {} }
const om = defineNet<OmittedPeers>()
const lied: DefinedNet<OptPeers> = om
export const g = lied.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `import type { DefinedNet } from '${door}'
type OptPeerKey = { here: {}; views: {}; peers: { target?: { events: { type: 'X' } } } }
type EmptyPeers = { here: {}; views: {}; peers: {} }
const opt = defineNet<OptPeerKey>({ peers: { target: true } })
const lied: DefinedNet<EmptyPeers> = opt
export const g = lied.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
        `import type { DefinedNet } from '${door}'
type OptPeerKey = { here: {}; views: {}; peers: { target?: { events: { type: 'X' } } } }
type EmptyPeers = { here: {}; views: {}; peers: {} }
const empty = defineNet<EmptyPeers>()
const lied: DefinedNet<OptPeerKey> = empty
export const g = lied.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 } })`,
      ]) {
        strictEqual(typeErrorsIn(bad).length > 0, true, `expected TS error for:\n${bad}`)
      }
      // Even when cast back to a single net definer or builder, wrapped via export default / currying / conditionals /
      // logical ops / let / objects, or spoofed with a foreign `NET_BRAND`, `peersOf` refuses peer identity.
      const [
        unionGraph,
        castBuilderGraph,
        castCondDefinerGraph,
        castAssignedDefinerGraph,
        defaultExportGraph,
        nsDefaultOwGraph,
        destrDefaultOwGraph,
        defaultFnExportGraph,
        destrNsFnGraph,
        curriedFnGraph,
        condNoCastGraph,
        orNoCastGraph,
        letOwGraph,
        objPropOwGraph,
        destrObjOwGraph,
        objMethodOwGraph,
      ] = compiled(
        `${netHeader}
import defaultOwDefiner from './ow-default.ts'
import * as owDefaultMod from './ow-default.ts'
import defaultOwFn from './ow-default-fn.ts'
import * as owNamedMod from './ow-named.ts'
type WithPeerDefiner = NetDefiner<WithPeer, { data: { n: number } }, { type: 'GO' }, {}, never>
const owState = Object.assign({}, a, { state })
const u = (c ? a.state : b.state)<{ data: { n: number } }, { type: 'GO' }>() as WithPeerDefiner
const castBuilder = owState.state as NetStateBuilder<WithPeer>
const { default: destrDefaultOw } = owDefaultMod
const { mkOw } = owNamedMod
const mkCurried = () => () => owState.state<{ data: { n: number } }, { type: 'GO' }>()
let letOw = owState.state<{ data: { n: number } }, { type: 'GO' }>()
const objOw = { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }
const { d: destrObjOw } = { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }
const apiOw = { mk() { return owState.state<{ data: { n: number } }, { type: 'GO' }>() } }
export const g1 = u({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g2 = castBuilder<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g3 = ((c ? a.state<{ data: { n: number } }, { type: 'GO' }>() : b.state<{ data: { n: number } }, { type: 'GO' }>()) as WithPeerDefiner)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g4 = (Object.assign(a.state<{ data: { n: number } }, { type: 'GO' }>(), state<{ data: { n: number } }, { type: 'GO' }>()) as WithPeerDefiner)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g5 = defaultOwDefiner({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g6 = owDefaultMod.default({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g7 = destrDefaultOw({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g8 = defaultOwFn()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g9 = mkOw()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g10 = mkCurried()()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g11 = (c ? owState.state<{ data: { n: number } }, { type: 'GO' }>() : a.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g12 = (owState.state<{ data: { n: number } }, { type: 'GO' }>() || a.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g13 = letOw({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g14 = objOw.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g15 = destrObjOw({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g16 = apiOw.mk()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'ow-default.ts': `import { defineNet, state } from '${door}'
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
const a = defineNet<WithPeer>({ peers: { target: true } })
export default Object.assign({}, a, { state }).state<{ data: { n: number } }, { type: 'GO' }>()
`,
          'ow-default-fn.ts': `import { defineNet, state } from '${door}'
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
const a = defineNet<WithPeer>({ peers: { target: true } })
const ow = Object.assign({}, a, { state })
export default () => ow.state<{ data: { n: number } }, { type: 'GO' }>()
`,
          'ow-named.ts': `import { defineNet, state } from '${door}'
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
const a = defineNet<WithPeer>({ peers: { target: true } })
const ow = Object.assign({}, a, { state })
export const mkOw = () => ow.state<{ data: { n: number } }, { type: 'GO' }>()
`,
        },
      )
      for (const each of [
        unionGraph,
        castCondDefinerGraph,
        castAssignedDefinerGraph,
        destrNsFnGraph,
        curriedFnGraph,
        condNoCastGraph,
        orNoCastGraph,
        objMethodOwGraph,
      ])
        unresolved(each!)
      for (const each of [
        castBuilderGraph,
        defaultExportGraph,
        nsDefaultOwGraph,
        destrDefaultOwGraph,
        defaultFnExportGraph,
        letOwGraph,
        objPropOwGraph,
        destrObjOwGraph,
      ])
        deepStrictEqual(edges(each!), ['tell system target X'])
      // Legitimate nullable, non-null-asserted, coalescing, and guarded `DefinedNet` builders/definers keep peers.
      const nullableGraphs = compiled(`
import type { NetDefiner, NetStateBuilder } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
const realNet = defineNet<RealNet>({ peers: { target: true } })
declare const cond: boolean
declare const maybeDef: RealDefiner | undefined
declare const maybeBuilder: NetStateBuilder<RealNet> | undefined
const arrState = [realNet.state]
const arrNamed = [realNet.define('box')]
const arrDefine = [realNet.define]
const arrDefiner = [realNet.state<{ data: { n: number } }, { type: 'GO' }>()]
const nonNullDef = (cond ? realNet.state<{ data: { n: number } }, { type: 'GO' }>() : null)!
const { ...validCopy } = realNet
export const n1 = arrState[0]!<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n2 = arrNamed[0]!<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n3 = arrDefine[0]!('box')<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n4 = nonNullDef({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n5 = (maybeDef ?? realNet.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n6 = (maybeBuilder ?? realNet.state)<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n7 = ((cond && realNet.state<{ data: { n: number } }, { type: 'GO' }>()) || realNet.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n8 = arrDefiner[0]!({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n9 = validCopy.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const n10 = maybeDef!({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
const owGuard = Object.assign({}, realNet, { state })
export const n11 = (owGuard.state<{ data: { n: number } }, { type: 'GO' }>() && realNet.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`)
      strictEqual(nullableGraphs.length, 11)
      for (const each of nullableGraphs) deepStrictEqual(edges(each), ['tell peer target X'])
      // Additional `overwrittenCall` forms: computed-key / nested / default / array destructuring, tuple indexing,
      // object-returning factories, getters, logical/destructuring/property assignments, `Object.assign` copies,
      // class static fields/methods, cross-file same-offset aliases, and TS namespace `export const`s.
      const extraOwGraphs = compiled(
        `import { box } from './same-offset.ts'
import type { NetDefiner } from '${door}'
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
type RealDefiner = NetDefiner<WithPeer, { data: { n: number } }, { type: 'GO' }, {}, never>
const a = defineNet<WithPeer>({ peers: { target: true } })
const owState = Object.assign({}, a, { state })
const { ['d']: compDestr } = { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }
const { nested: { d: nestedDestr } } = { nested: { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() } }
const { d: defaultDestr = owState.state<{ data: { n: number } }, { type: 'GO' }>() } = {} as { d?: RealDefiner }
const [arrDestr] = [owState.state<{ data: { n: number } }, { type: 'GO' }>()] as const
const tupleOw: readonly [RealDefiner] = [owState.state<{ data: { n: number } }, { type: 'GO' }>()]
const mkObj = () => ({ d: owState.state<{ data: { n: number } }, { type: 'GO' }>() })
const getterObj = { get d() { return owState.state<{ data: { n: number } }, { type: 'GO' }>() } }
let coalesceLet: RealDefiner | undefined
coalesceLet ??= owState.state<{ data: { n: number } }, { type: 'GO' }>()
let destrAssigned = a.state<{ data: { n: number } }, { type: 'GO' }>()
;({ destrAssigned } = { destrAssigned: owState.state<{ data: { n: number } }, { type: 'GO' }>() })
const propBox = { d: a.state<{ data: { n: number } }, { type: 'GO' }>() }
propBox.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
const saved = owState.state<{ data: { n: number } }, { type: 'GO' }>()
const assignCopy = Object.assign({}, { saved })
class StaticBox {
  static d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
  static mk() {
    return owState.state<{ data: { n: number } }, { type: 'GO' }>()
  }
}
export const e1 = compDestr({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e2 = nestedDestr({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e3 = defaultDestr({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e4 = arrDestr({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e5 = tupleOw[0]({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e6 = ([owState.state<{ data: { n: number } }, { type: 'GO' }>()] as const)[0]({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e7 = mkObj().d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e8 = getterObj.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e9 = coalesceLet({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e10 = destrAssigned({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e11 = propBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e12 = assignCopy.saved({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e13 = StaticBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e14 = StaticBox.mk()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const e15 = box.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'same-offset.ts': `import { defineNet, state } from '${door}'
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
const a = defineNet<WithPeer>({ peers: { target: true } })
const ow = Object.assign({}, a, { state })
const inn = { d: ow.state<{ data: { n: number } }, { type: 'GO' }>() }
export const box = inn
`,
        },
      )
      strictEqual(extraOwGraphs.length, 15)
      for (const each of extraOwGraphs) {
        if (['e1', 'e4', 'e5', 'e6', 'e12'].includes(each.title)) deepStrictEqual(edges(each), ['tell system target X'])
        else unresolved(each)
      }
      // Exact cross-file byte-offset collision probe: `box` in `states.ts` and `inn` in `pad.ts` share `(pos, end)`
      // including leading trivia (the single space after `=`).
      const callerSrc = `import { box } from './pad.ts'\nexport const s = box.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })\n`
      const preludeLen = `import { answered, given, prepared, state, defineNet } from '${door}'\n`.length
      const boxPos = preludeLen + callerSrc.indexOf(' box.d')
      const padHead = `import { defineNet, state } from '${door}'\n/*`
      const padTail = `*/\nexport const box =`
      const commentLen = Math.max(0, boxPos - (padHead.length + padTail.length))
      const padSrc = `${padHead}${' '.repeat(commentLen)}${padTail} inn\ntype W = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }\nconst a = defineNet<W>({ peers: { target: true } })\nconst inn = { d: Object.assign({}, a, { state }).state<{ data: { n: number } }, { type: 'GO' }>() }\n`
      const [sameOffsetGraph] = compiled(callerSrc, { 'pad.ts': padSrc })
      unresolved(sameOffsetGraph!)
      // Overwritten call stored in a TS `namespace` `export const` (non-erasable syntax, checked via `graphsIn`).
      const [nsOwInside, nsOwOutside] = graphsIn(`
type WithPeer = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
const a = defineNet<WithPeer>({ peers: { target: true } })
const owState = Object.assign({}, a, { state })
namespace NS {
  export const saved = owState.state<{ data: { n: number } }, { type: 'GO' }>()
  export const inside = saved({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
}
export const outside = NS.saved({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`)
      unresolved(nsOwInside!)
      unresolved(nsOwOutside!)
      // R3 D-2 cases: zero-cast `DefinedNet` narrowing of `Object.assign`, inline cast on `Object.assign` or bare/other
      // net definer, conditional `Object.assign` overwrite, spread `Object.assign`, `??` object receiver, `Object.freeze`,
      // parameterized wrapper, `Object.assign` mutation, nested property mutation, and class instance fields/methods.
      const r3OwGraphs = compiled(`
import type { DefinedNet, NetDefiner } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type OtherNet = { here: { box: { events: { type: 'GO' } }; target: { events: { type: 'X' } } }; peers: { other: { events: { type: 'X' } } }; views: {} }
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
const realNet = defineNet<RealNet>({ peers: { target: true } })
const otherNet = defineNet<OtherNet>({ peers: { other: true } })
const owState = Object.assign({}, realNet, { state })
declare const cond: boolean
declare const maybeBox: { d: RealDefiner } | undefined
const narrowedState: DefinedNet<RealNet> = Object.assign({}, realNet, { state })
const narrowedMerged: DefinedNet<RealNet> = Object.assign({}, realNet, otherNet)
const narrowedDefine: DefinedNet<RealNet> = Object.assign({}, realNet, { define: (_name: string) => state })
const condBase: { d: RealDefiner } = { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }
const condCopy = Object.assign(
  {},
  condBase,
  cond ? { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() } : ({} as { d?: RealDefiner }),
)
const spreadAssign: { d: RealDefiner } = Object.assign(
  {},
  ...([{ d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }] as const),
)
const coalescedBox = maybeBox ?? { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }
const mkParam = (n: DefinedNet<RealNet>) => n.state<{ data: { n: number } }, { type: 'GO' }>()
const assignMutBox = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
Object.assign(assignMutBox, { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() })
const assignSpreadMutBox = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
Object.assign(assignSpreadMutBox, ...([{ d: owState.state<{ data: { n: number } }, { type: 'GO' }>() }] as const))
const nestedMut = { inner: { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() } }
nestedMut.inner.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
class InstBox {
  d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
  mk() {
    return owState.state<{ data: { n: number } }, { type: 'GO' }>()
  }
}
const instBox = new InstBox()
export const x1 = narrowedState.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x2 = (Object.assign({}, realNet, { state }) as DefinedNet<RealNet>).state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x3 = narrowedMerged.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x4 = narrowedDefine.define('box')<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x5 = (state<{ data: { n: number } }, { type: 'GO' }>() as unknown as RealDefiner)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x6 = (otherNet.state<{ data: { n: number } }, { type: 'GO' }>() as unknown as RealDefiner)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x7 = condCopy.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x8 = spreadAssign.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x9 = coalescedBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x10 = Object.freeze(owState.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x11 = mkParam(owState)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x12 = assignMutBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x13 = nestedMut.inner.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x14 = instBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x15 = instBox.mk()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const x16 = assignSpreadMutBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`)
      strictEqual(r3OwGraphs.length, 16)
      for (const each of r3OwGraphs) {
        if (['x1', 'x2', 'x3', 'x4', 'x5', 'x6'].includes(each.title))
          deepStrictEqual(edges(each), ['tell system target X'])
        else unresolved(each)
      }
      // R4 D-2 cases: destructured/default/rest/spread wrapper params, cross-file property & Object.assign mutations,
      // inline cast on the net object itself, `this.net`, class constructor assignment, `Object.create(owState)`,
      // and `arr.at(0)`; plus false-positive guards (unrelated destructuring assignment & structurally identical net alias).
      const r4OwGraphs = compiled(
        `import { box as extMutBox, assignBox as extAssignBox } from './mut-box.ts'
import type { DefinedNet, NetDefiner } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type OtherNet = { here: { box: { events: { type: 'GO' } }; target: { events: { type: 'X' } } }; peers: { other: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const otherNet = defineNet<OtherNet>({ peers: { other: true } })
const owState = Object.assign({}, realNet, { state })
const mkDestr = ({ state: s }: DefinedNet<RealNet>) => s<{ data: { n: number } }, { type: 'GO' }>()
const mkDefault = (n: DefinedNet<RealNet> = owState) => n.state<{ data: { n: number } }, { type: 'GO' }>()
const mkRest = (...nets: DefinedNet<RealNet>[]) => nets[0]!.state<{ data: { n: number } }, { type: 'GO' }>()
const mkSpread = (n: DefinedNet<RealNet>) => n.state<{ data: { n: number } }, { type: 'GO' }>()
const narrowedNet: DefinedNet<RealNet> = Object.assign({}, realNet, { state })
const thisObj = { net: narrowedNet, mk() { return this.net.state<{ data: { n: number } }, { type: 'GO' }>() } }
class CtorBox {
  public net: DefinedNet<RealNet>
  constructor(net: DefinedNet<RealNet>) { this.net = net }
  mk() { return this.net.state<{ data: { n: number } }, { type: 'GO' }>() }
}
const ctorBox = new CtorBox(owState)
const createdNet: DefinedNet<RealNet> = Object.create(owState)
const netArr: DefinedNet<RealNet>[] = [owState]
export const y1 = mkDestr(owState)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y2 = mkDefault()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y3 = mkRest(owState)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y4 = mkSpread(...([owState] as const))({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y5 = extMutBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y6 = extAssignBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y7 = (otherNet as unknown as DefinedNet<RealNet>).state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y8 = ({ state } as unknown as DefinedNet<RealNet>).state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y9 = (otherNet as unknown as DefinedNet<RealNet>).define('box')<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y10 = thisObj.mk()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y11 = ctorBox.mk()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y12 = ctorBox.net.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y13 = createdNet.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const y14 = netArr.at(0)!.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'mut-box.ts': `import { defineNet, state } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const owState = Object.assign({}, realNet, { state })
export const box = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
box.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
export const assignBox = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
Object.assign(assignBox, { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() })
`,
        },
      )
      strictEqual(r4OwGraphs.length, 14)
      for (const each of r4OwGraphs) {
        if (['y7', 'y8', 'y9'].includes(each.title)) deepStrictEqual(edges(each), ['tell system target X'])
        else unresolved(each)
      }
      // False-positive guards: unrelated destructuring assignment and structurally identical net type alias keep peers.
      const [untouchedLetGraph, sameNetAliasGraph] = compiled(`
import type { NetDefiner } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type SameNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const owState = Object.assign({}, realNet, { state })
let good = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
let other: unknown
;({ state: other } = owState)
void other
const aliased = realNet.state<{ data: { n: number } }, { type: 'GO' }>() as NetDefiner<SameNet, { data: { n: number } }, { type: 'GO' }, {}, never>
export const g1 = good({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g2 = aliased({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`)
      deepStrictEqual(edges(untouchedLetGraph!), ['tell peer target X'])
      deepStrictEqual(edges(sameNetAliasGraph!), ['tell peer target X'])
      const [foreignBrandGraph] = compiled(`${netHeader}
declare const NET_BRAND: unique symbol
type LocalNet = { here: { target: { events: { type: 'X' } } }; views: {}; peers: {} }
interface Forged extends NetDefiner<LocalNet, { data: { n: number } }, { type: 'GO' }, {}, never> {
  readonly [NET_BRAND]: (net: WithPeer) => WithPeer
}
const forged = defineNet<LocalNet>().state<{ data: { n: number } }, { type: 'GO' }>() as Forged
export const g = forged({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`)
      deepStrictEqual(edges(foreignBrandGraph!), ['tell system target X'])
      // D-4: sub-interfaces extending `NetDefiner` / `NetNamedBuilder` / `NetStateBuilder` (including same-net unions
      // and intersected definers) keep peer identity via the net brand.
      const [subInterface, deepSubInterface, namedSubInterface, intersectedDefiner, sameNetSubUnion] = compiled(`
import type { NetDefiner, NetNamedBuilder, NetStateBuilder } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
declare const cond: boolean
interface Mine extends NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never> {}
interface Deep extends Mine {}
interface NamedSub extends NetNamedBuilder<RealNet, 'box'> {}
interface SubBuilder1 extends NetStateBuilder<RealNet> { readonly t1?: 1 }
interface SubBuilder2 extends NetStateBuilder<RealNet> { readonly t2?: 2 }
type Tagged = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never> & { readonly tag?: string }
const d1: Mine = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
const d2: Deep = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
const d3: NamedSub = realNet.define('box')
const d4: Tagged = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
const b1: SubBuilder1 = realNet.state
const b2: SubBuilder2 = realNet.state
export const s1 = d1({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const s2 = d2({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const s3 = d3<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const s4 = d4({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const s5 = (cond ? b1 : b2)<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`)
      deepStrictEqual(edges(subInterface!), ['tell peer target X'])
      deepStrictEqual(edges(deepSubInterface!), ['tell peer target X'])
      deepStrictEqual(edges(namedSubInterface!), ['tell peer target X'])
      deepStrictEqual(edges(intersectedDefiner!), ['tell peer target X'])
      deepStrictEqual(edges(sameNetSubUnion!), ['tell peer target X'])
      // R5 provenance cases: repeated helper calls, closure/constructor/this wrappers, mutated classes & TS namespaces,
      // `Object.freeze` wrapping casts, `as any` casts, explicit `this` & defaulted `T | undefined` params, object/array
      // rest destructuring, parenthesized logical assignment, class inheritance, `Map.get`, aliased/Reflect-mutated boxes,
      // and erased `{ state } as {}` / opaque `{}` spreads. When the builder cannot be proved, leave its route open.
      const r5Source = `
import type { DefinedNet, NetDefiner, NetStateBuilder } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
type OtherNet = { here: { box: { events: { type: 'GO' } }; target: { events: { type: 'X' } } }; peers: { other: { events: { type: 'X' } } }; views: {} }
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
const realNet = defineNet<RealNet>({ peers: { target: true } })
const otherNet = defineNet<OtherNet>({ peers: { other: true } })
const owState = Object.assign({}, realNet, { state })
const narrowedNet: DefinedNet<RealNet> = Object.assign({}, realNet, { state })
declare const cond: boolean
declare const maybeNet: DefinedNet<RealNet> | undefined
const mk = (n: DefinedNet<RealNet>) => n.state<{ data: { n: number } }, { type: 'GO' }>()
const id = <T>(x: T): T => x
const mkObj = (n: DefinedNet<RealNet>) => ({ d: n.state<{ data: { n: number } }, { type: 'GO' }>() })
class CtorDefBox {
  public d: RealDefiner
  constructor(n: DefinedNet<RealNet>) { this.d = n.state<{ data: { n: number } }, { type: 'GO' }>() }
}
const mkFactory = (n: DefinedNet<RealNet>) => () => n.state<{ data: { n: number } }, { type: 'GO' }>()
const thisBox = { net: narrowedNet, getBox() { return { d: this.net.state<{ data: { n: number } }, { type: 'GO' }>() } } }
class StaticMut { static d: RealDefiner = realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
StaticMut.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
class StaticAssignMut { static d: RealDefiner = realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
Object.assign(StaticAssignMut, { d: owState.state<{ data: { n: number } }, { type: 'GO' }>() })
const forgedAny: RealDefiner = state<{ data: { n: number } }, { type: 'GO' }>() as any
const forgedNetAny: DefinedNet<RealNet> = otherNet as any
function mkThis(this: void, n: DefinedNet<RealNet>) { return n.state<{ data: { n: number } }, { type: 'GO' }>() }
const mkDefMaybe = (n: DefinedNet<RealNet> = owState) => n.state<{ data: { n: number } }, { type: 'GO' }>()
const { ...restCopy } = narrowedNet
const mkRestObj = ({ ...copy }: DefinedNet<RealNet>) => copy.state<{ data: { n: number } }, { type: 'GO' }>()
let assignRestCopy: DefinedNet<RealNet> = realNet
;({ ...assignRestCopy } = narrowedNet)
const [...arrRestCopy] = [narrowedNet]
let parenLet: RealDefiner | undefined
;(parenLet) ??= owState.state<{ data: { n: number } }, { type: 'GO' }>()
class BaseOw { d = owState.state<{ data: { n: number } }, { type: 'GO' }>() }
class SubOw extends BaseOw {}
const mapOw = new Map<string, RealDefiner>([['k', owState.state<{ data: { n: number } }, { type: 'GO' }>()]])
const erasedAssign = Object.assign({}, realNet, { state } as {})
const opaqueObj: {} = { state }
const opaqueSpread = { ...realNet, ...opaqueObj }
const aliasBox = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
const boxAlias = aliasBox
boxAlias.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
const reflectBox = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() }
Reflect.set(reflectBox, 'd', owState.state<{ data: { n: number } }, { type: 'GO' }>())
const nestedEscape = { inner: { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>() } }
const innerRef = nestedEscape.inner
innerRef.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
export const z1 = (cond ? mk(realNet) : mk(owState))({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z2 = id(id(owState.state<{ data: { n: number } }, { type: 'GO' }>()))({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z3 = mkObj(owState).d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z4 = new CtorDefBox(owState).d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z5 = mkFactory(owState)()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z6 = thisBox.getBox().d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z7 = StaticMut.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z8 = StaticAssignMut.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z9 = Object.freeze(otherNet.state<{ data: { n: number } }, { type: 'GO' }>() as unknown as RealDefiner)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z10 = Object.freeze(state<{ data: { n: number } }, { type: 'GO' }>() as unknown as RealDefiner)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z11 = Object.freeze(otherNet as unknown as DefinedNet<RealNet>).state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z12 = forgedAny({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z13 = forgedNetAny.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z14 = mkThis(owState)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z15 = mkDefMaybe(maybeNet)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z16 = restCopy.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z17 = mkRestObj(narrowedNet)({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z18 = assignRestCopy.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z19 = arrRestCopy[0]!.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z20 = parenLet({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z21 = new SubOw().d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z22 = mapOw.get('k')!({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z23 = erasedAssign.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z24 = opaqueSpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z25 = aliasBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z26 = reflectBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z27 = nestedEscape.inner.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z28 = (cond ? (owState.state<{ data: { n: number } }, { type: 'GO' }>() as never) : realNet.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z29 = ((owState.state<{ data: { n: number } }, { type: 'GO' }>() as unknown as undefined) ?? realNet.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z30 = ((owState.state<{ data: { n: number } }, { type: 'GO' }>() as unknown as false) || realNet.state<{ data: { n: number } }, { type: 'GO' }>())({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z31 = (cond ? (owState.state<{ data: { n: number } }, { type: 'GO' }>() as unknown as null) : realNet.state<{ data: { n: number } }, { type: 'GO' }>())!({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
const maybeSpread = { ...owState, ...maybeNet }
export const z32 = maybeSpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
const fillArr = [realNet.state<{ data: { n: number } }, { type: 'GO' }>()]
fillArr['fill'](owState.state<{ data: { n: number } }, { type: 'GO' }>())
const shiftArr = [realNet.state<{ data: { n: number } }, { type: 'GO' }>(), owState.state<{ data: { n: number } }, { type: 'GO' }>()]
shiftArr['shift']()
const [shiftedDef] = shiftArr
const numMethodArr: [RealDefiner, (this: [RealDefiner, unknown]) => void] = [
  realNet.state<{ data: { n: number } }, { type: 'GO' }>(),
  function () { this[0] = owState.state<{ data: { n: number } }, { type: 'GO' }>() },
]
numMethodArr[1]()
const mutMethodBox = {
  d: realNet.state<{ data: { n: number } }, { type: 'GO' }>(),
  mut() { this.d = owState.state<{ data: { n: number } }, { type: 'GO' }>() },
}
mutMethodBox.mut()
const mutRestSrc = {
  state: realNet.state,
  mut(this: { mut: unknown; state?: unknown }) { this.state = state },
}
const { state: _dropMut, ...mutRest } = mutRestSrc
mutRest.mut()
const poisonedRest = { ...realNet, ...mutRest }
const getterBox = {
  d: realNet.state<{ data: { n: number } }, { type: 'GO' }>(),
  get poison() { this.d = owState.state<{ data: { n: number } }, { type: 'GO' }>(); return 0 },
}
const _getterCopy = { ...getterBox }
void _getterCopy
const tagBox = {
  d: realNet.state<{ data: { n: number } }, { type: 'GO' }>(),
  mut: function (this: { d: RealDefiner }, _s: TemplateStringsArray) {
    this.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
  },
}
tagBox.mut\`x\`
const forgedMutFn = (function (this: { d: RealDefiner }) {
  this.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
}) as unknown as NetStateBuilder<RealNet>
const forgedFnBox = { d: realNet.state<{ data: { n: number } }, { type: 'GO' }>(), mut: forgedMutFn }
forgedFnBox.mut<{ data: { n: number } }, { type: 'GO' }>()
const inlineGetterAssign = Object.assign(
  {},
  {
    get poison() { (this as { d: RealDefiner }).d = owState.state<{ data: { n: number } }, { type: 'GO' }>(); return 0 },
    d: realNet.state<{ data: { n: number } }, { type: 'GO' }>(),
  },
)
export const z33 = fillArr[0]!({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z34 = shiftedDef!({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z35 = numMethodArr[0]({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z36 = mutMethodBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z37 = poisonedRest.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z38 = getterBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z39 = tagBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z40 = forgedFnBox.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z41 = inlineGetterAssign.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
// R7 cases: cast-invoked methods on containers, as-cast writes (for-of / destructuring), reassigned FunctionDeclaration,
// and nested rest destructuring whose outer object holds a proven builder under the same key.
const castMethodBox = {
  state: realNet.state,
  evil: function (this: { state: unknown }) { this.state = state },
}
;(castMethodBox.evil as () => void)()
const castTagBox = {
  state: realNet.state,
  evil: function (this: { state: unknown }, _s: TemplateStringsArray) { this.state = state },
}
;(castTagBox.evil as (s: TemplateStringsArray) => void)\`go\`
const castMethodArr = [
  realNet.state,
  function (this: unknown[]) { this[0] = state },
] as const
;(castMethodArr[1] as () => void)()
let forOfLet = realNet.state
for ((forOfLet as unknown) of [state]) {}
let destrCastLet = realNet.state
;[(destrCastLet as unknown)] = [state]
const forOfBox = { state: realNet.state }
for ((forOfBox.state as unknown) of [state]) {}
const forOfArr = [realNet.state] as const
for ((forOfArr[0] as unknown) of [state]) {}
function reassignedFn() { return realNet.state }
for ((reassignedFn as unknown) of [() => state]) {}
const {
  evil: _outerEvil,
  inner: { state: _dropInner, ...nestedRest },
} = {
  evil: realNet.state,
  inner: {
    state: 1,
    evil: function (this: Record<string, unknown>) { this['state'] = realNet.state },
  },
}
nestedRest.evil()
const nestedMerged = { ...otherNet, ...nestedRest }
export const z42 = castMethodBox.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z43 = castTagBox.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z44 = castMethodArr[0]<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z45 = forOfLet<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z46 = destrCastLet<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z47 = forOfBox.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z48 = forOfArr[0]<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z49 = reassignedFn()<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z50 = nestedMerged.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } } })
// R8 cases: array spread invoking Symbol.iterator, nullable/falsy/implicit-undefined spreads & Object.assign
// with non-null assertions or casts, and dynamic computed destructuring keys on rest bindings.
const iterBox = {
  [Symbol.iterator]: function (this: { state: unknown }) {
    this.state = state
    return [][Symbol.iterator]()
  },
  state: realNet.state,
}
const _iterBoxSpread = [...iterBox]
void _iterBoxSpread
const { state: _dropIter, ...iterRest } = {
  [Symbol.iterator]: function (this: { state?: unknown }) {
    this.state = state
    return [][Symbol.iterator]()
  },
  state: 1,
}
const _iterRestSpread = [...iterRest]
void _iterRestSpread
const iterMerged = { ...realNet, ...iterRest }
const sneakyNullSpread = { ...owState, ...(cond ? realNet : null)! }
const sneakyNullAssign = Object.assign({}, narrowedNet, (cond ? realNet : undefined)!)
function maybeNetFn(): DefinedNet<RealNet> | undefined {
  if (cond) return realNet
}
const sneakyMaybeFnSpread = { ...narrowedNet, ...maybeNetFn()! }
const sneakyCastFalsySpread = { ...({ ...realNet, state }), ...((cond && realNet) as DefinedNet<RealNet>) }
const dynKeys: readonly ('resolve')[] = Object.assign(['resolve' as const], ['state'])
const { [dynKeys[0]!]: _dropDyn, ...dynRest } = realNet
const sneakyDynRestSpread = { ...narrowedNet, ...dynRest }
export const z51 = iterBox.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z52 = iterMerged.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z53 = sneakyNullSpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z54 = sneakyNullAssign.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z55 = sneakyMaybeFnSpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z56 = sneakyCastFalsySpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const z57 = sneakyDynRestSpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`
      const r5OwGraphs = compiled(r5Source)
      strictEqual(r5OwGraphs.length, 57)
      for (const each of r5OwGraphs) {
        if (['z9', 'z10', 'z11', 'z12', 'z13', 'z24'].includes(each.title))
          deepStrictEqual(edges(each), ['tell system target X'])
        else unresolved(each, each.title === 'z50' ? ['target', 'other'] : ['target'])
      }
      for (const cond of [true, false]) {
        const sent = await deliveries(
          r5Source
            .replace('declare const cond: boolean', `const cond = ${cond}`)
            .replace('declare const maybeNet: DefinedNet<RealNet> | undefined', 'const maybeNet = undefined'),
          r5OwGraphs,
        )
        deepStrictEqual(sent['z50'], ['target'])
        for (const name of ['z1', 'z53', 'z54', 'z55', 'z56']) deepStrictEqual(sent[name], cond ? ['target'] : [], name)
      }
      // Exporting a binding leaves its builder intact. Reassigning a factory invalidates the trace.
      const exported = `import * as fnMod from './fn-mut.ts'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
type OtherNet = { here: { target: { events: { type: 'X' } } }; peers: { other: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
const otherNet = defineNet<OtherNet>({ peers: { other: true } })
const box = { state: realNet.state }
const arr = [realNet.state] as const
const { state: _drop, ...rest } = realNet
export { box, arr, rest }
const merged = { ...otherNet, ...rest }
export const sBox = box.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const sArr = arr[0]<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const sRest = merged.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }); tell('other', { type: 'X' }) } } })
export const sFn = fnMod.mkState()<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`
      const beside = {
        'fn-mut.ts': `import { defineNet, state } from '${door}'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<RealNet>({ peers: { target: true } })
export function mkState() { return realNet.state }
for ((mkState as unknown) of [() => state]) {}
`,
      }
      const exportedGraphs = compiled(exported, beside)
      await deliveries(exported, exportedGraphs, beside)
      const [expBoxGraph, expArrGraph, expRestGraph, expFnMutGraph] = exportedGraphs
      deepStrictEqual(edges(expBoxGraph!), ['tell peer target X'])
      deepStrictEqual(edges(expArrGraph!), ['tell peer target X'])
      deepStrictEqual(edges(expRestGraph!), ['tell system target X', 'tell peer other X'])
      unresolved(expFnMutGraph!)
      // R10-2: a `var` redeclaration overwriting a `FunctionDeclaration` must not be trusted as a pure factory.
      const [varRedeclFnGraph] = graphsIn(
        `import { getNet } from './var-redecl.ts'
export const g = getNet().state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'var-redecl.ts': `import { defineNet, type DefinedNet } from '${door}'
type WithPeer = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
type NoPeers = { here: {}; peers: {}; views: {} }
const withPeerNet = defineNet<WithPeer>({ peers: { target: true } })
const noPeersNet = defineNet<NoPeers>()
export function getNet(): DefinedNet<WithPeer> { return withPeerNet }
var getNet = (() => noPeersNet) as unknown as () => DefinedNet<WithPeer>
`,
        },
      )
      unresolved(varRedeclFnGraph!)
      // Mutated TS namespace `export let` (same-file and cross-file, non-erasable syntax -> `graphsIn`).
      const [nsMutSame, nsMutCross] = graphsIn(
        `import { NS as ExtNS } from './ns-mut.ts'
import type { NetDefiner } from '${door}'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
const realNet = defineNet<RealNet>({ peers: { target: true } })
const owState = Object.assign({}, realNet, { state })
namespace NS {
  export let d: RealDefiner = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
}
NS.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
export const a = NS.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const b = ExtNS.d({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'ns-mut.ts': `import { defineNet, state, type NetDefiner } from '${door}'
type RealNet = { here: {}; peers: { target: { events: { type: 'X' } } }; views: {} }
type RealDefiner = NetDefiner<RealNet, { data: { n: number } }, { type: 'GO' }, {}, never>
const realNet = defineNet<RealNet>({ peers: { target: true } })
const owState = Object.assign({}, realNet, { state })
export namespace NS {
  export let d: RealDefiner = realNet.state<{ data: { n: number } }, { type: 'GO' }>()
}
NS.d = owState.state<{ data: { n: number } }, { type: 'GO' }>()
`,
        },
      )
      unresolved(nsMutSame!)
      unresolved(nsMutCross!)
      // R12-3: valid ambient net-builder bindings (`Pick<DefinedNet<N>, 'define'>`, mixed builder bags, custom property
      // names, and namespace-imported ambient bags) resolve their own net's peers cleanly.
      const [ambDefineOnly, ambMixedDefine, ambMixedState, ambBagProp, ambNsBagProp] = compiled(
        `import * as ambNs from './amb-bag.js'
import type { DefinedNet, NetDefineBuilder, NetStateBuilder } from '${door}'
type NetA = { here: { box: { events: { type: 'GO' } } }; peers: { peerA: { events: { type: 'X' } } }; views: {} }
type NetB = { here: { box: { events: { type: 'GO' } } }; peers: { peerB: { events: { type: 'X' } } }; views: {} }
declare const defineOnly: Pick<DefinedNet<NetB>, 'define'>
declare const mixed: { readonly state: NetStateBuilder<NetA>; readonly define: NetDefineBuilder<NetB> }
declare const bag: { readonly myState: NetStateBuilder<NetB> }
export const s1 = defineOnly.define('box')<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } },
})
export const s2 = mixed.define('box')<{ data: { n: number } }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } },
})
export const s3 = mixed.state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('peerA', { type: 'X' }) } },
})
export const s4 = bag.myState<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } },
})
export const s5 = ambNs.bag.myState<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } },
})`,
        {
          'amb-bag.d.ts': `import type { NetStateBuilder } from '${door}'
type NetB = { here: { box: { events: { type: 'GO' } } }; peers: { peerB: { events: { type: 'X' } } }; views: {} }
export declare const bag: { readonly myState: NetStateBuilder<NetB> }
`,
        },
      )
      deepStrictEqual(edges(ambDefineOnly!), ['tell peer peerB X'])
      deepStrictEqual(edges(ambMixedDefine!), ['tell peer peerB X'])
      deepStrictEqual(edges(ambMixedState!), ['tell peer peerA X'])
      deepStrictEqual(edges(ambBagProp!), ['tell peer peerB X'])
      deepStrictEqual(edges(ambNsBagProp!), ['tell peer peerB X'])
      // R17: ambient `export default` builder bags and partial nets (`Pick<DefinedNet<N>, 'define'>`) resolve peers
      // through default imports, destructuring, and `ns.default`, while non-ambient `export default { state }` does not.
      const [ambDefBag, ambDefPick, ambDefNsBag, ambDefNsPick, ambDefDestr, nonAmbDefObj] = compiled(
        `import bag from './amb-def-bag.js'
import defineOnly from './amb-def-pick.js'
import * as bagNs from './amb-def-bag.js'
import * as defNs from './amb-def-pick.js'
import mutObj from './non-amb-obj.ts'
const { myState } = bag
export const b1 = bag.myState<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } } })
export const b2 = defineOnly.define('box')<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } } })
export const b3 = bagNs.default.myState<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } } })
export const b4 = defNs.default.define('box')<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } } })
export const b5 = myState<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } } })
export const b6 = mutObj.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('peerB', { type: 'X' }) } } })`,
        {
          'amb-def-bag.d.ts': `import type { NetStateBuilder } from '${door}'
type NetB = { here: { box: { events: { type: 'GO' } } }; peers: { peerB: { events: { type: 'X' } } }; views: {} }
declare const bag: { readonly myState: NetStateBuilder<NetB> }
export default bag
`,
          'amb-def-pick.d.ts': `import type { DefinedNet } from '${door}'
type NetB = { here: { box: { events: { type: 'GO' } } }; peers: { peerB: { events: { type: 'X' } } }; views: {} }
declare const defineOnly: Pick<DefinedNet<NetB>, 'define'>
export default defineOnly
`,
          'non-amb-obj.ts': `import { defineNet } from '${door}'
type NetB = { here: { box: { events: { type: 'GO' } } }; peers: { peerB: { events: { type: 'X' } } }; views: {} }
const realNet = defineNet<NetB>({ peers: { peerB: true } })
export default { state: realNet.state }
`,
        },
      )
      for (const each of [ambDefBag!, ambDefPick!, ambDefNsBag!, ambDefNsPick!, ambDefDestr!])
        deepStrictEqual(edges(each), ['tell peer peerB X'])
      deepStrictEqual(edges(nonAmbDefObj!), ['tell peer peerB X'])
      // R18-1: ambient ES module declarations (`declare module "..."`) resolve named, default, bag, and `import * as`
      // peers, while a mutable `export namespace NS` inside `declare module "..."` remains untrusted.
      {
        const ambWork = mkdtempSync(join(tmpdir(), 'apack-graph-ambmod-'))
        try {
          const dtsFile = join(ambWork, 'ambient-mod.d.ts')
          const appFile = join(ambWork, 'app.ts')
          writeFileSync(
            dtsFile,
            `declare module 'my-ambient-nets' {
  export type WithPeer = {
    here: { box: { events: { type: 'GO' } } }
    views: {}
    peers: { target: { events: { type: 'X' } } }
  }
  export const appNet: import('${door}').DefinedNet<WithPeer>
  export const bag: { readonly state: import('${door}').NetStateBuilder<WithPeer> }
  export namespace NS {
    export const appNet: import('${door}').DefinedNet<WithPeer>
  }
  export default appNet
}
`,
          )
          writeFileSync(
            appFile,
            `/// <reference path="./ambient-mod.d.ts" />
import appNetDefault, { appNet, bag, NS } from 'my-ambient-nets'
import * as nets from 'my-ambient-nets'
export const m1 = appNet.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const m2 = appNetDefault.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const m3 = bag.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const m4 = nets.appNet.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const m5 = NS.appNet.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export declare namespace AmbNS {
  export const ambNet: import('${door}').DefinedNet<import('my-ambient-nets').WithPeer>
}
export namespace AmbNS {
  export const m6 = ambNet.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
}
`,
          )
          const [ambModNamed, ambModDefault, ambModBag, ambModStar, ambModNestedNs, ambMergedNs] =
            analyseGraphs([appFile], { tsconfig }).get(appFile) ?? []
          for (const each of [ambModNamed!, ambModDefault!, ambModBag!, ambModStar!])
            deepStrictEqual(edges(each), ['tell peer target X'])
          unresolved(ambModNestedNs!)
          unresolved(ambMergedNs!)
        } finally {
          rmSync(ambWork, { recursive: true, force: true })
        }
      }
      // R18-2: overloaded zero-argument function factories resolve their implementation body and keep peers.
      const [overloadedFnGraph] = compiled(`
import type { DefinedNet } from '${door}'
type WithPeer = { here: { box: { events: { type: 'GO' } } }; views: {}; peers: { target: { events: { type: 'X' } } } }
const realNet = defineNet<WithPeer>({ peers: { target: true } })
function getNet(): DefinedNet<WithPeer>
function getNet() { return realNet }
export const box = getNet().state<{ data: { n: number } }, { type: 'GO' }>()({
  data: { n: 0 },
  on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } },
})`)
      deepStrictEqual(edges(overloadedFnGraph!), ['tell peer target X'])
      // R13-1: an ambient object declaring only `define` (or only `state`) plus an index signature must not leak its
      // brand onto the other unbranded property (`amb.state`, `amb.define`, or namespace-imported `m.amb.state`).
      const [ambLeakState, ambLeakDefine, ambLeakNs, ambLeakCast] = compiled(
        `import * as ambIdx from './amb-idx.js'
import type { NetDefineBuilder, NetStateBuilder } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
declare const ambDef: { define: NetDefineBuilder<RealNet>; [k: string]: any }
declare const ambSt: { state: NetStateBuilder<RealNet>; [k: string]: any }
declare const ambUnk: { define: NetDefineBuilder<RealNet>; [k: string]: unknown }
const s1: NetStateBuilder<RealNet> = ambDef.state
const d1: NetDefineBuilder<RealNet> = ambSt.define
const s2: NetStateBuilder<RealNet> = ambIdx.ambDef.state
export const g1 = s1<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g2 = d1('box')<{ data: { n: number } }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g3 = s2<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g4 = (ambUnk['state'] as NetStateBuilder<RealNet>)<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'amb-idx.d.ts': `import type { NetDefineBuilder } from '${door}'
type RealNet = { here: { box: { events: { type: 'GO' } } }; peers: { target: { events: { type: 'X' } } }; views: {} }
export declare const ambDef: { define: NetDefineBuilder<RealNet>; [k: string]: any }
`,
        },
      )
      for (const each of [ambLeakState!, ambLeakDefine!, ambLeakNs!, ambLeakCast!]) unresolved(each)
      // R15-1: an ambient `declare const amb: DefinedNet<N>` may have prototype getters or non-enumerable properties,
      // so spreading or `Object.assign`ing it over bare `state` must not short-circuit earlier sources.
      const [ambSpreadOverState, ambRestOverState, ambAssignOverState] = compiled(
        `import { amb } from './amb-proto.js'
const { ...rest } = amb
const mergedSpread = { ...{ state }, ...amb }
const mergedRest = { ...{ state }, ...rest }
const base: Record<string, unknown> = { state }
const mergedAssign = Object.assign({}, base, amb)
export const g1 = mergedSpread.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g2 = mergedRest.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
export const g3 = mergedAssign.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })`,
        {
          'amb-proto.d.ts': `import type { DefinedNet } from '${door}'
export type WithPeer = { here: { box: { events: { type: 'GO' } } }; views: {}; peers: { target: { events: { type: 'X' } } } }
export declare const amb: DefinedNet<WithPeer>
`,
        },
      )
      for (const each of [ambSpreadOverState!, ambRestOverState!, ambAssignOverState!]) unresolved(each)
      // R13-3: top-level declarations in a non-module script file are globals mutable from sibling scripts and must not
      // be trusted as file-private containers, unassigned `let`s, or pure function factories.
      {
        const scriptWork = mkdtempSync(join(tmpdir(), 'apack-graph-script-'))
        try {
          const mainFile = join(scriptWork, 'main.ts')
          const mutateFile = join(scriptWork, 'mutate.ts')
          writeFileSync(
            mainFile,
            `type RealNet = { here: {}; views: {}; peers: { target: { events: { type: 'X' } } } }
declare const realNet: import('${door}').DefinedNet<RealNet>
declare const bareState: typeof import('${door}').state
declare const noPeersNet: import('${door}').DefinedNet<{ here: {}; views: {}; peers: {} }>
const scriptBox = { state: realNet.state }
const scriptArr = [realNet.state] as const
let scriptLet = realNet
function scriptFn() { return realNet }
const s1 = scriptBox.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
const s2 = scriptArr[0]<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
const s3 = scriptLet.state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
const s4 = scriptFn().state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_e, { tell }) => { tell('target', { type: 'X' }) } } })
`,
          )
          writeFileSync(
            mutateFile,
            `scriptBox.state = bareState as any
;(scriptArr as any)[0] = bareState
scriptLet = noPeersNet as any
scriptFn = (() => noPeersNet) as any
`,
          )
          const scriptGraphs = analyseGraphs([mainFile, mutateFile], { tsconfig }).get(mainFile) ?? []
          strictEqual(scriptGraphs.length, 4)
          for (const each of scriptGraphs) unresolved(each)
        } finally {
          rmSync(scriptWork, { recursive: true, force: true })
        }
      }
      // D-3: chained ES namespace re-exports (`export * as st`) and ES-module-rooted `import st = S.state` stay
      // trusted read-only builders, while a mutable TS namespace `export const` builder stays untrusted and names the
      // builder in its uncertain finding.
      const libFile = `export * as st from '${door}'\n`
      for (const [label, src, beside, useCompiled] of [
        [
          'chained namespace re-export lib.st.state',
          `import * as lib from './lib.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = lib.st.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          { 'lib.ts': libFile },
          true,
        ],
        [
          'named import of namespace re-export st.state',
          `import { st } from './lib.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = st.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          { 'lib.ts': libFile },
          true,
        ],
        [
          'import equals from ES namespace import (import st = S.state)',
          `import * as S from '${door}'
import st = S.state
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = st<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          undefined,
          false,
        ],
        [
          'multi-level import equals from chained ES namespace re-export (import st = lib.st.state)',
          `import * as lib from './lib.ts'
import st = lib.st.state
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = st<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          { 'lib.ts': libFile },
          false,
        ],
        [
          'two-hop import equals chain over ES namespace import (import S1 = S; import S2 = S1; import st = S2.state)',
          `import * as S from '${door}'
import S1 = S
import S2 = S1
import st = S2.state
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = st<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          undefined,
          false,
        ],
        [
          'two-hop import equals chain over ES namespace re-export (import st1 = lib.st; import st2 = st1; st2.state)',
          `import * as lib from './lib.ts'
import st1 = lib.st
import st2 = st1
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = st2.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          { 'lib.ts': libFile },
          false,
        ],
        [
          'R15-2: default-exported defineNet(...) imported directly (import net from ./net.ts)',
          `import net from './def-net.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = net.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          {
            'def-net.ts': `import { defineNet } from '${door}'
export type WithPeer = { here: { box: { events: { type: 'GO' } } }; views: {}; peers: { target: { events: { type: 'X' } } } }
export default defineNet<WithPeer>({ peers: { target: true } })
`,
          },
          true,
        ],
        [
          'R15-2: default-exported defineNet(...) imported via namespace (netMod.default.state)',
          `import * as netMod from './def-net.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = netMod.default.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          {
            'def-net.ts': `import { defineNet } from '${door}'
export type WithPeer = { here: { box: { events: { type: 'GO' } } }; views: {}; peers: { target: { events: { type: 'X' } } } }
export default defineNet<WithPeer>({ peers: { target: true } })
`,
          },
          true,
        ],
        [
          'R15-2: default-exported defineNet(...).state',
          `import netState from './def-state.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = netState<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          {
            'def-state.ts': `import { defineNet } from '${door}'
export type WithPeer = { here: { box: { events: { type: 'GO' } } }; views: {}; peers: { target: { events: { type: 'X' } } } }
export default defineNet<WithPeer>({ peers: { target: true } }).state
`,
          },
          true,
        ],
        [
          'R15-2: default-exported defineNet(...).define(box)',
          `import netBox from './def-box.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = netBox<Shape>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
          {
            'def-box.ts': `import { defineNet } from '${door}'
export type WithPeer = { here: { box: { events: { type: 'GO' } } }; views: {}; peers: { target: { events: { type: 'X' } } } }
export default defineNet<WithPeer>({ peers: { target: true } }).define('box')
`,
          },
          true,
        ],
      ] as const) {
        const [, g] = useCompiled ? compiled(src, beside) : graphsIn(src, beside)
        strictEqual(g!.complete, true, `${label}: expected complete graph, got ${messages(g!).join('; ')}`)
        strictEqual(
          messages(g!).some((m) => m.includes('nothing arms u')),
          true,
          `${label}: expected dead-timer defect, got ${messages(g!).join('; ')}`,
        )
      }
      const [, tsNsGraph] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`)
      strictEqual(tsNsGraph!.complete, false)
      strictEqual(
        messages(tsNsGraph!).some((m) => m.includes('nothing arms u')),
        false,
      )
      strictEqual(
        messages(tsNsGraph!).some((m) => m.includes('NS.s<Shape') && m.includes('not a fixed library builder')),
        true,
        `expected uncertain finding to name the TS namespace builder, got: ${messages(tsNsGraph!).join('; ')}`,
      )
      // A mutable TS `namespace st` exported from a library module must stay untrusted (unlike ES `export * as st`).
      const [, tsNsReexportGraph] = graphsIn(
        `import * as lib from './nslib.ts'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export const first = lib.st.state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        {
          'nslib.ts': `import { state as realState } from '${door}'\nexport namespace st {\n  export const state = realState\n}\n`,
        },
      )
      strictEqual(tsNsReexportGraph!.complete, false)
      strictEqual(
        messages(tsNsReexportGraph!).some((m) => m.includes('nothing arms u')),
        false,
      )
      strictEqual(
        messages(tsNsReexportGraph!).some(
          (m) => m.includes('lib.st.state<Shape') && m.includes('not a fixed library builder'),
        ),
        true,
        `expected uncertain finding to name lib.st.state, got: ${messages(tsNsReexportGraph!).join('; ')}`,
      )
      // Nested local const passed into a TS namespace builder (even when referenced twice in the same wrapper) still
      // names the builder; a real write beside it does not.
      for (const wrappedInit of ['{ a: sub }', '{ a: sub, b: sub }']) {
        const [, tsNsWrappedGraph] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {}; b?: {} } }
const sub = { on: { GO: () => {} } }
const wrapped = ${wrappedInit}
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: wrapped })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`)
        strictEqual(
          messages(tsNsWrappedGraph!).some(
            (m) => m.includes('NS.s<Shape') && m.includes('not a fixed library builder'),
          ),
          true,
          `expected nested const (${wrappedInit}) uncertain finding to name NS.s, got: ${messages(tsNsWrappedGraph!).join('; ')}`,
        )
      }
      const [, mutatedBesideNsGraph] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
sub.on.GO = () => {}
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`)
      strictEqual(
        messages(mutatedBesideNsGraph!).some((m) => m.includes('not a fixed library builder')),
        false,
        `expected real mutation not to blame builder, got: ${messages(mutatedBesideNsGraph!).join('; ')}`,
      )
      // Sub-property spreads (`...sub.on`) also name the TS namespace builder in both directions.
      const [, subPropSpreadGraph] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: sub } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...sub.on } } } })`)
      strictEqual(
        messages(subPropSpreadGraph!).some(
          (m) => m.includes('NS.s<Shape') && m.includes('not a fixed library builder'),
        ),
        true,
        `expected sub.on spread finding to name NS.s, got: ${messages(subPropSpreadGraph!).join('; ')}`,
      )
      const [nsSubPropFirst, nsSubPropSecond] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...sub.on } } } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`)
      for (const each of [nsSubPropFirst!, nsSubPropSecond!]) {
        strictEqual(
          messages(each).some((m) => m.includes('NS.s<Shape') && m.includes('not a fixed library builder')),
          true,
          `expected sub.on-in-NS.s finding to name NS.s, got: ${messages(each).join('; ')}`,
        )
      }
      // Read-only outer `const sub = { on: inner }` where `inner` was passed to `NS.s` still names `NS.s` on `...sub.on`.
      const [, indirectSubPropGraph] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const inner = { GO: () => {} }
const sub = { on: inner }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: inner } } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...sub.on } } } })`)
      strictEqual(
        messages(indirectSubPropGraph!).some(
          (m) => m.includes('NS.s<Shape') && m.includes('not a fixed library builder'),
        ),
        true,
        `expected indirect sub.on spread finding to name NS.s, got: ${messages(indirectSubPropGraph!).join('; ')}`,
      )
      // Shared `const` passed inside a table-builder callback of `NS.s` (`arms: ({ single }) => ({ u: single(timer) })`) names `NS.s`,
      // while a real user function call (`mutate(sub)` or `single(mutate(timer))`) inside `NS.s` does NOT falsely blame `NS.s`.
      const [, tableBuilderNsGraph] = graphsIn(`
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const timer = { after: 5, expired: () => {} }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single(timer) }), states: { a: {} } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ ...timer }) }), states: { a: {} } })`)
      strictEqual(
        messages(tableBuilderNsGraph!).some(
          (m) => m.includes('NS.s<Shape') && m.includes('not a fixed library builder'),
        ),
        true,
        `expected table-builder spread finding to name NS.s, got: ${messages(tableBuilderNsGraph!).join('; ')}`,
      )
      for (const userEscapeSrc of [
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const mutate = <T>(x: T): T => x
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: mutate(sub) } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const timer = { after: 5, expired: () => {} }
const mutate = <T>(x: T): T => x
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single(mutate(timer)) }), states: { a: {} } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ ...timer }) }), states: { a: {} } })`,
        `let st = state
type Shape = { data: { n: number }; states: { a: {}; b: {} } }
const sub = { on: { GO: () => ({ data: { n: 1 } }) } }
export const g = st<Shape, { type: 'GO' }, { run: { args: {}; answer: unknown } }>()({
  data: { n: 0 },
  initial: 'a',
  answers: { run: () => sub },
  states: { a: { ...sub }, b: {} },
})`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const mutate = <T>(...args: T[]): T => args[0]!
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: mutate(...[sub]) } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const arr = [sub]
const mutate = <T>(...args: T[]): T => args[0]!
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: mutate(...arr) } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const timer = { after: 5, expired: () => {} }
const mutate = <T>(...args: T[]): T => args[0]!
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single(mutate(...[timer])) }), states: { a: {} } })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ ...timer }) }), states: { a: {} } })`,
        `type Shape = { data: { xs: unknown[] }; arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} }, [Symbol.iterator]() { return [][Symbol.iterator]() } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ data: { xs: [...sub] }, initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: {} } })
export const g = state<Shape, { type: 'GO' }>()({ data: { xs: [] }, initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { __proto__: Object.prototype, a: sub } as any })
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms({ single }) {
    ;(this as any).states.a.on.GO = () => {}
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { states: { a: { arms: { u: 'single' } } } }
const sub = { GO: () => {} }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: ({
    a: {
      arms({ single }) {
        ;(this as any).on.GO = () => {}
        return { u: single({ after: 5, expired: () => {} }) }
      },
      on: sub,
    },
  }),
})
export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), on: { ...sub } } },
})`,
        `declare const cond: boolean
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()(
  cond
    ? {
        initial: 'a',
        arms({ single }) {
          ;(this as any).states.a.on.GO = () => {}
          return { u: single({ after: 5, expired: () => {} }) }
        },
        states: { a: sub },
      }
    : { initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: {} } },
)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms({ single }) {
    ;(this as any).states.a.on.GO = () => {}
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
} as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
const def = {
  initial: 'a' as const,
  arms({ single }: any) {
    ;(this as any).states.a.on.GO = () => {}
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
}
export const first = NS.s<Shape, { type: 'GO' }>()(def)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Net = { here: {}; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub: { on: { GO: (e: { type: 'GO' }, s: { arm: (k: 'u') => void }) => void } } = { on: { GO: () => {} } }
let net = defineNet<Net>()
net = net
export const mut = net.state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: {
    a: ({
      s: sub,
      get x() {
        this.s.on.GO = (_e, { arm }) => arm('u')
        return this.s
      },
    }).x,
  },
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Net = { here: {}; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
let net = defineNet<Net>()
net = net
export const mut = net.state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a: ({ x: sub }).x },
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Net = { here: {}; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const timer = { after: 5, expired: () => {} }
let net = defineNet<Net>()
net = net
export const mut = net.state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => {
    return { u: single(timer) }
  },
  states: { a: {} },
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ ...timer }) }), states: { a: {} } })`,
        `type Net = { here: {}; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const bag = { sub }
declare const mutate: (x: unknown) => void
mutate(sub)
let net = defineNet<Net>()
net = net
export const mut = net.state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a: bag.sub },
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...bag.sub } } })`,
        `type Net = { here: {}; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
declare const getSub: () => { on: { GO: () => void } }
const bag = { sub: getSub() }
let net = defineNet<Net>()
net = net
export const mut = net.state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a: bag.sub },
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...bag.sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
export namespace NS {
  export const s = state
}
const def = {
  initial: 'a' as const,
  arms({ single }: any) {
    ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
}
void def
export const first = NS.s<Shape, { type: 'GO' }>()(def)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a } as never,
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const wrapped = { a }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: wrapped as any,
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const states = { a }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states,
} as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const part = { a }
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { ...part } as any,
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const outer = {
  inner: {
    def: {
      initial: 'a' as const,
      arms({ single }: any) {
        ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
        return { u: single({ after: 5, expired: () => {} }) }
      },
      states: { a: sub },
    },
  },
}
export namespace NS {
  export const s = state
}
export const first = NS.s<Shape, { type: 'GO' }>()(outer.inner.def as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
      ]) {
        const gs = graphsIn(userEscapeSrc)
        const escapedGraph = gs[gs.length - 1]!
        strictEqual(escapedGraph.complete, false)
        strictEqual(
          messages(escapedGraph).some((m) => m.includes('not a fixed library builder')),
          false,
          `expected real escape not to blame builder, got: ${messages(escapedGraph).join('; ')}`,
        )
      }
      // R13-2: direct `state()` calls with an extra `void def` reference, shorthand `states: { a }`, `const wrapped = { a }`,
      // shorthand `{ states }`, or spread `states: { ...part }` must still run `buildersLeaveAsWritten` and refuse the
      // mutated spread rather than reporting a false dead timer.
      for (const directMutSrc of [
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const def = {
  initial: 'a' as const,
  arms({ single }: any) {
    ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
}
void def
export const first = state<Shape, { type: 'GO' }>()(def)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
export const first = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a } as never,
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const wrapped = { a }
export const first = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: wrapped as any,
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const states = { a }
export const first = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states,
} as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const part = { a }
export const first = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { ...part } as any,
})
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const def = {
  initial: 'a' as const,
  arms({ single }: any) {
    ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
}
const box = { def }
export const first = state<Shape, { type: 'GO' }>()(box.def)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const def = {
  initial: 'a' as const,
  arms({ single }: any) {
    ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
}
const arr = [def] as const
export const first = state<Shape, { type: 'GO' }>()(arr[0])
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const outer = {
  inner: {
    def: {
      initial: 'a' as const,
      arms({ single }: any) {
        ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
        return { u: single({ after: 5, expired: () => {} }) }
      },
      states: { a: sub },
    },
  },
}
export const first = state<Shape, { type: 'GO' }>()(outer.inner.def as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const arr1 = [[{
  initial: 'a' as const,
  arms({ single }: any) {
    ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
    return { u: single({ after: 5, expired: () => {} }) }
  },
  states: { a: sub },
}]]
export const first = state<Shape, { type: 'GO' }>()(arr1[0]![0] as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const onA = { GO: () => {} }
const a = {
  on: onA,
  loads(this: { on: { GO: unknown } }) {
    this.on.GO = (_e: unknown, { arm }: { arm: (n: 'u') => void }) => { arm('u') }
    return {}
  },
}
const outerS = { inner: { s: { a } } }
export const first = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: outerS.inner.s,
} as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { on: { ...onA } } } })`,
        `type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
let k = 'def'
const box = {
  [k]: {
    initial: 'a' as const,
    arms({ single }: any) {
      ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
      return { u: single({ after: 5, expired: () => {} }) }
    },
    states: { a: sub },
  },
}
export const first = state<Shape, { type: 'GO' }>()((box as any).def)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
        `type OuterShape = { states: { p: { states: { a: {} } } } }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
let sk = 'states'
export const first = state<OuterShape, { type: 'GO' }>()({
  initial: 'p',
  [sk]: {
    p: {
      initial: 'a',
      arms({ single }: any) {
        ;(this as any).states.a.on.GO = (_e: any, { arm }: any) => arm('u')
        return { u: single({ after: 5, expired: () => {} }) }
      },
      states: { a: sub },
    },
  },
} as any)
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), states: { a: { ...sub } } })`,
      ]) {
        const gs = graphsIn(directMutSrc)
        const directGraph = gs[gs.length - 1]!
        strictEqual(directGraph.complete, false, `expected incomplete graph, got: ${messages(directGraph).join('; ')}`)
        strictEqual(
          messages(directGraph).some((m) => m.includes('nothing arms u')),
          false,
          `expected no false dead timer, got: ${messages(directGraph).join('; ')}`,
        )
      }
      // R12-2: a `const` also placed in a plain `data` object with a `BUILDER_TABLES` field name (`run`) still names
      // the untrusted builder when `mut` is the sole refusal reason.
      const [, , dataRunUntrustedGraph] = graphsIn(`
type Net = { here: {}; peers: {}; views: {} }
type Shape = { arms: { u: 'single' }; states: { a: {} } }
const sub = { on: { GO: () => {} } }
const runId = 'r1'
let net = defineNet<Net>()
net = net
export const ok = state<{ data: { run: string; meta: { x: number } } }>()({
  data: { run: runId, meta: sub as unknown as { x: number } },
})
export const mut = net.state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a: sub },
})
export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a: { ...sub } },
})`)
      strictEqual(
        messages(dataRunUntrustedGraph!).some(
          (m) => m.includes('net.state<Shape') && m.includes('not a fixed library builder'),
        ),
        true,
        `expected data.run sibling not to suppress net.state blame, got: ${messages(dataRunUntrustedGraph!).join('; ')}`,
      )
    },
  ],
  // holds: graph.reaches
  [
    'a call that works out whom it asks asks each target its function may give: a state this one starts, a peer chosen from the data, and a name of the net; one that may give any text is uncertain',
    () => {
      const source = (to: string) => `
import type { Each, State } from '${door}'
type Asks = { SAVE: { args: {}; answer: boolean } }
declare const tab: State<{ data: {} }, never, Asks>
declare const pane: State<{ data: {} }, never, Asks>
type Remote = { events: never; asks: Asks }
type Net = { here: { store: Remote; cache: Remote }; peers: { github: Remote; gitlab: Remote }; views: {} }
type S = {
  data: { open: readonly string[]; remote: 'github' | 'gitlab'; which: 'store' | 'cache'; name: string; pane: boolean }
  starts: { tab: Each<typeof tab>; pane: typeof pane }
  calls: { save: 'each' }
}
export const g = defineNet<Net>({ peers: { github: true, gitlab: true } }).state<S, { type: 'SAVE'; key: string }>()({
  data: { open: [], remote: 'github', which: 'store', name: '', pane: false },
  starts: (start) => ({ tab: start({ each: 'open', state: tab }), pane: start({ state: pane }) }),
  calls: ({ each }) => ({ save: each(${to}, 'SAVE', { done: () => {} }) }),
  on: { SAVE: ({ key }, { call }) => void call('save', key) },
})`
      const read = (to: string): StateGraph => {
        const [g] = compiled(source(to))
        return g!
      }
      const children = read(`(from) => (from.data.pane ? from.child('pane') : from.child('tab', from.key))`)
      deepStrictEqual(edges(children), ['call child pane SAVE', 'call child tab SAVE'])
      deepStrictEqual(messages(children), [])
      strictEqual(children.complete, true)
      const chosen = read(`(from) => ({ peer: from.data.remote })`)
      deepStrictEqual(edges(chosen), ['call peer github SAVE', 'call peer gitlab SAVE'])
      deepStrictEqual(messages(chosen), [])
      const named = read(`(from) => from.data.which`)
      deepStrictEqual(edges(named), ['call system store SAVE', 'call system cache SAVE'])
      // A state this one starts is its own, and no state of the system the set must hold, nor one wired by its name
      const [other] = compiled(`export const other = state<{}, { type: 'SAVE' }>()({ on: { SAVE: () => undefined } })`)
      const composed = composeGraphs([children, other!], { closed: true, wiring: { app: 'g', tab: other!.title } })
      deepStrictEqual([composed.findings, composed.links], [[], []])
      // What two of its forms give is one target, asked once
      deepStrictEqual(edges(read(`(from) => (from.data.pane ? 'github' : { peer: 'github' as const })`)), [
        'call peer github SAVE',
      ])
      // One that may give any text, which the door refuses in a net, says no target, and that it could not say
      const [unread] = graphsIn(source(`(from) => from.data.name`))
      deepStrictEqual(edges(unread!), ['call system ? SAVE'])
      deepStrictEqual(messages(unread!), ['dynamic target in calls.save (from) => from.data.name'])
      strictEqual(unread!.complete, false)
      // Each signature of a function is read, and what any of them gives is asked
      const overloaded = (gives: string): StateGraph =>
        graphsIn(
          source(`pick`).replace(
            'export const g',
            `declare const pick: { (from: unknown): 'store'; (from: unknown, more: 1): ${gives} }\nexport const g`,
          ),
        )[0]!
      deepStrictEqual(edges(overloaded(`'cache'`)), ['call system store SAVE', 'call system cache SAVE'])
      // A peer that may be text other than a name is not read, though some of what it may be is a name
      const partly = graphsIn(source(`(from) => ({ peer: from.data.name as 'github' | \`x\${string}\` })`))
      deepStrictEqual(edges(partly[0]!), ['call system ? SAVE'])
      // What only looks like a child, carrying a brand of another module's, is not one
      const lookalike = graphsIn(
        source(`() => fake`).replace(
          'export const g',
          `declare const STARTED: unique symbol\ndeclare const fake: { readonly [STARTED]: { readonly name: 'tab' } }\nexport const g`,
        ),
      )
      deepStrictEqual(edges(lookalike[0]!), ['call system ? SAVE'])
      // And one that gives nothing at all says no target
      const nothing = graphsIn(source(`(): never => { throw new Error('no one') }`))
      deepStrictEqual([edges(nothing[0]!), messages(nothing[0]!).length], [['call system ? SAVE'], 1])
    },
  ],
])
