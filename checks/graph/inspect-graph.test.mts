// What the graph tool reads of a state's moves, set beside the moves the kernel makes as it runs it: what began a move
// is named in a step's log by its kind and name and in a graph by a phrase, and a log read against a graph is only
// right while the two agree. So the states of `graphs/moved.mts`, which move for each reason a state can, are run on
// the reference kernel, and every move the kernel makes has to be one the tool reads from their types, named the same,
// and every move the tool reads has to be made.
//
//   node --test checks/graph/inspect-graph.test.mts
import { deepStrictEqual } from 'node:assert'
import { join } from 'node:path'
import type { Config, Def, Input, Kernel, Output, StepLog, Unit } from '../../contract/index.ts'
import { host } from '../../exemplars/host.ts'
import type { StateGraph } from '../../graph/index.ts'
import { reference } from '../../reference/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { ranUnder, root, tsconfig } from './graph-helpers.mts'
import * as moved from './graphs/moved.mts'
import { live as soundnessLive } from './graphs/soundness.mts'

const graphs = join(root, 'checks', 'graph', 'graphs')

/** One move the kernel made: where the state was, what began the move as a graph names it, and where it went. */
interface Move {
  readonly from: string
  readonly on: string
  readonly to: string
}

/**
 * What a graph calls what a step's log says began a move: an event by its type, an ask by its name answering, and
 * what a declaration heard by its name and what it heard, and a move an `entered` gave as `entered`. The log names the work of an answer `done`, under the ask's
 * name, where the graph reads it as the answer's own; and a hold that was not acquired `acquired`, where the graph
 * reads it as `failed`, which only the input the step began with says.
 */
const named = (graph: StateGraph, entry: StepLog['handled'][number], input: Input): string => {
  switch (entry.kind) {
    case 'event':
      return entry.name
    case 'entered':
      return 'entered'
    case 'ask':
      return `${entry.name} (answering)`
    case 'done':
      return graph.answers.includes(entry.name) ? `${entry.name} (answering)` : `${entry.name} (done)`
    case 'acquired':
      return input.kind === 'acquired' && !input.outcome.ok ? `${entry.name} (failed)` : `${entry.name} (acquired)`
    default:
      return `${entry.name} (${entry.kind})`
  }
}

/**
 * The reference, with a view that has its rows at once: each view a step follows is given `1` in a step of its own,
 * as soon as the step that followed it. Each step it takes is kept with the input it began with.
 */
const withViews = (steps: Array<{ readonly input: Input; readonly outputs: readonly Output[] }>): Kernel => ({
  ...reference,
  step: (config: Config, input: Input, unit?: Unit) => {
    const first = reference.step(config, input, unit)
    steps.push({ input, outputs: first.outputs })
    let next = first.config
    const outputs = [...first.outputs]
    for (const output of first.outputs) {
      if (output.kind !== 'follow') continue
      const view: Input = { kind: 'view', follow: output.follow, rows: 1, at: input.at }
      const shown = reference.step(next, view, unit)
      steps.push({ input: view, outputs: shown.outputs })
      next = shown.config
      outputs.push(...shown.outputs)
    }
    return { config: next, outputs }
  },
})

/**
 * Each move the kernel made of each state, in the order it made them, named as `graphs` names what began it. A step
 * says only where it ended, and the move an `entered` gives is made in the step that entered its state, logged by that
 * state: so it ends the move before it there, and begins one from there. It is logged inside the handler whose move
 * entered the state, as an exit is, so before that handler, and is read after it.
 */
const movesOf = (
  steps: ReadonlyArray<{ readonly input: Input; readonly outputs: readonly Output[] }>,
  graphs: Readonly<Record<string, StateGraph>>,
): Record<string, Move[]> => {
  const at: Record<string, string> = {}
  const made: Record<string, Move[]> = Object.fromEntries(Object.keys(graphs).map((ref) => [ref, []]))
  for (const { input, outputs } of steps)
    for (const output of outputs) {
      if (output.kind !== 'log') continue
      for (const [ref, changed] of Object.entries(output.step.changed)) {
        const graph = graphs[ref]
        if (graph === undefined || !changed.moved || changed.at === undefined) continue
        let from = at[ref]
        let since: string[] = []
        const inOrder: StepLog['handled'][number][] = []
        let inside: StepLog['handled'][number][] = []
        for (const entry of output.step.handled) {
          if (entry.ref !== ref) continue
          if (entry.kind === 'entered') inside.push(entry)
          else {
            inOrder.push(...(entry.kind === 'start' ? [] : [entry]), ...inside)
            inside = []
          }
        }
        for (const entry of inOrder) {
          if (entry.kind === 'entered') {
            const to = entry.name
            if (from !== undefined) for (const on of since) made[ref]!.push({ from, on, to })
            from = to
            since = []
          }
          since.push(named(graph, entry, input))
        }
        if (from !== undefined) for (const on of since) made[ref]!.push({ from, on, to: changed.at })
        at[ref] = changed.at
      }
    }
  return made
}

/** Whether a move the graph reads is from where the kernel was: there, a state around it, or anywhere. */
const fromThere = (read: string, was: string): boolean =>
  read === 'anywhere' || read === was || was.startsWith(`${read}.`)

/** What of a graph's moves and a run's disagree: moves made the graph does not read, and moves read never made. */
const disagreement = (graph: StateGraph, made: readonly Move[]): { unread: Move[]; unmade: string[] } => ({
  unread: made.filter(
    (move) =>
      !graph.moves.some((read) => read.on === move.on && read.to.includes(move.to) && fromThere(read.from, move.from)),
  ),
  unmade: graph.moves.flatMap((read) =>
    read.to.flatMap((to) =>
      made.some((move) => move.on === read.on && move.to === to && fromThere(read.from, move.from))
        ? []
        : [`${read.from} ${read.on} ${to}`],
    ),
  ),
})

run([
  // holds: graph.complete-names-every-move
  [
    'every move the kernel makes of a state is one the graph tool reads from its types, named the same, and each it reads is made',
    async () => {
      const file = join(graphs, 'moved.mts')
      const read = analyseGraphs([file], { tsconfig }).get(file)!
      // In the order the file declares them, which is the order the tool reads them in.
      const names = read.map((graph) => graph.title)
      deepStrictEqual([...names].sort(), Object.keys(moved).sort())
      const byName = Object.fromEntries(names.map((name, index) => [name, read[index]!]))
      const steps: Array<{ readonly input: Input; readonly outputs: readonly Output[] }> = []
      const system = host(withViews(steps))
      for (const [name, state] of Object.entries(moved)) system.start(name, state as Def)
      system.send('sent', { type: 'WAIT' })
      system.send('drafting', { type: 'EDIT' })
      await system.ask('shifting', 'SHIFT', {})
      await system.ask('shifting', 'LATER', {})
      await system.ask('settling', 'OK', {})
      await system.ask('settling', 'FAIL', {})
      await system.ask('settling', 'EARLY', {})
      await system.settled()
      system.advance(100)
      await system.settled()
      deepStrictEqual(system.defects(), [])
      const made = movesOf(steps, byName)
      deepStrictEqual(
        Object.fromEntries(names.map((name) => [name, disagreement(byName[name]!, made[name]!)])),
        Object.fromEntries(names.map((name) => [name, { unread: [], unmade: [] }])),
      )
      // Each state was visited, and each graph is complete: nothing it reads is left unknown.
      for (const name of names) {
        deepStrictEqual(byName[name]!.unknown, [])
        deepStrictEqual(
          byName[name]!.states.filter(
            (state) => state !== byName[name]!.initials['']?.[0] && !made[name]!.some((move) => move.to === state),
          ),
          [],
        )
      }
      deepStrictEqual(made['reading'], [
        { from: 'idle', on: 'slow (progress)', to: 'hearing' },
        { from: 'hearing', on: 'slow (done)', to: 'heard' },
      ])
      deepStrictEqual(made['refused'], [{ from: 'taking', on: 'lock (failed)', to: 'without' }])
      deepStrictEqual(made['entering'], [
        { from: 'idle', on: 'entered', to: 'next' },
        { from: 'next', on: 'entered', to: 'last' },
      ])
      deepStrictEqual(made['drafting'], [
        { from: 'idle', on: 'EDIT', to: 'edited' },
        { from: 'edited', on: 'RAISED', to: 'raised' },
      ])
      deepStrictEqual(made['asking']!.map((move) => move.on).sort(), ['keyed (done)', 'once (done)'])
      deepStrictEqual(made['shifting'], [
        { from: 'idle', on: 'SHIFT (answering)', to: 'shifted' },
        { from: 'shifted', on: 'LATER (answering)', to: 'later' },
      ])
      deepStrictEqual(made['settling'], [
        { from: 'idle', on: 'OK (answering)', to: 'got' },
        { from: 'got', on: 'FAIL (answering)', to: 'lost' },
        { from: 'lost', on: 'EARLY (answering)', to: 'early' },
      ])
    },
  ],
  [
    'the moves of graphs/soundness.mts are the moves the graph tool reads of it, each time it is run',
    () => {
      const file = join(graphs, 'soundness.mts')
      const graph = analyseGraphs([file], { tsconfig }).get(file)![0]!
      const events = [
        'LET',
        'HELPER',
        'PROP_CLOSURE',
        'PROP_ALIAS',
        'PROP_MUTATOR',
        'PROP_ASSIGN',
        'PROP_GUARD',
      ] as const
      // Twice, so that what one run leaves at module level (as `PROP_GUARD`'s box) is shown to be put back.
      for (let pass = 0; pass < 2; pass++) {
        const steps: Array<{ readonly input: Input; readonly outputs: readonly Output[] }> = []
        const system = host(withViews(steps))
        for (const type of events) {
          system.start('live', soundnessLive)
          system.send('live', { type })
          system.stop('live')
        }
        deepStrictEqual(system.defects(), [])
        const made = movesOf(steps, { live: graph })['live']!
        deepStrictEqual(
          made,
          events.map((on) => ({ from: 'a', on, to: 'b' })),
        )
        // The graph reads each may also go to `a`, which a run from `a` does not do.
        deepStrictEqual(disagreement(graph, made).unread, [])
      }
    },
  ],
  [
    'a timer whose arms entry the graph tool could not read is listed as unread where it may be armed, and arming it there is read',
    async () => {
      // `t` is armed by `GO`, `B` moves to `b`, which declares `u`, and `LIE` arms `u` where its type says `t`.
      const source = (arms: (timer: string) => string): string => `
type Shape = { states: { a: {}; b: {} } }
type Sent = { type: 'GO' } | { type: 'B' } | { type: 'LIE' }
const lie = (): { readonly k: 't' } => JSON.parse('{"k":"u"}')
${arms('t')}
${arms('u')}
export const s = state<Shape, Sent>()({
  initial: 'a',
  arms: armsOf_t(),
  on: {
    GO: (_, { arm }) => {
      arm('t')
    },
    B: () => ({ at: 'b' }),
  },
  states: {
    a: {},
    b: {
      arms: armsOf_u(),
      on: {
        LIE: (_, { arm }) => {
          arm(lie().k)
        },
      },
    },
  },
})
`
      const send = ['GO', 'B', 'LIE']
      const block = await ranUnder(
        source(
          (timer) =>
            `const armsOf_${timer} = () => {\n  const made = { ${timer}: { after: 5, expired: () => undefined } }\n  return made\n}`,
        ),
        { send },
      )
      const named = await ranUnder(
        source(
          (timer) => `function armsOf_${timer}() {\n  return { ${timer}: { after: 5, expired: () => undefined } }\n}`,
        ),
        { send },
      )
      // Where `t`'s entry is not read, its `expired` may be anything a state holds, which arms nothing in `b`; `u` is
      // armed by a lie, which no type says, and is what the run reads the graph does not name.
      for (const ran of [block, named]) {
        deepStrictEqual(ran.failures, [])
        deepStrictEqual([ran.graph.arms, ran.graph.unreadArms], [[], [{ name: 't', in: '' }]])
        deepStrictEqual(ran.undeclared, ['b (arm) u'])
      }
    },
  ],
  [
    'a timer the graph tool reads as declared by a state is read armed in a state inside it',
    async () => {
      const ran = await ranUnder(
        `
export const s = state<{ states: { p: { arms: { t: 'single' }; states: { c: {} } } } }, { type: 'T' }>()({
  initial: 'p',
  states: {
    p: {
      arms: ({ single }) => ({ t: single({ after: 5, expired: () => undefined }) }),
      initial: 'c',
      states: {
        c: {
          on: {
            T: (_, { arm }) => {
              arm('t')
            },
          },
        },
      },
    },
  },
})
`,
        { send: ['T'] },
      )
      deepStrictEqual(ran.failures, [])
      deepStrictEqual(
        [ran.graph.arms, ran.graph.unreadArms],
        [[{ name: 't', in: 'p', kind: 'single', after: '5ms', whenArmed: 'restart' }], []],
      )
      deepStrictEqual(ran.undeclared, [])
    },
  ],
])
