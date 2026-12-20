// What a state does as it is left, and where forwarded and two-phase answers go: an `exit` reaches whom it tells, and
// arms nothing, since setting a timer there is refused; a `forward` moves nowhere unless paired with a change via
// `answered`, and reaches whom it forwards to.
//
//   node --test checks/graph/graph-leaving-awaiting.test.mts
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import type { StateGraph } from '../../graph/index.ts'
import { run } from './cases.mts'
import { dead, graphsIn, messages, typeErrorsIn } from './graph-helpers.mts'

const leaving = `
type Net = {
  here: { svc: { events: { type: 'PING' }; asks: {} } }
  peers: { audit: { events: { type: 'LOG' } } }
  views: {}
}
type Shape = { arms: { late: 'single'; later: 'single' }; states: { a: {}; b: {} } }
export const left = defineNet<Net>({ peers: { audit: true } }).state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ late: single({ after: 5, expired: () => {} }), later: single({ after: 5, expired: () => {} }) }),
  states: {
    a: {
      exit: ({ tell, arm }) => {
        tell({ peer: 'audit' }, { type: 'LOG' })
        tell('svc', { type: 'PING' })
        arm('late')
        return undefined
      },
      on: { GO: () => ({ at: 'b' }) },
    },
    b: {},
  },
})
`

const answeringOf = (answers: string): string => `
type Asks = { X: { args: {}; answer: string }; L: { args: {}; answer: string } }
type Net = { here: { svc: { events: never; asks: Asks } }; peers: {}; views: {} }
type Shape = { states: { idle: {}; x: {}; y: {}; z: {} } }
export const asked = defineNet<Net>().state<Shape, never, Asks>()({
  initial: 'idle',
  ${answers},
  states: { idle: {}, x: {}, y: {}, z: {} },
})
`
/** The graph of the last state a source declares, which compiles. */
const only = (source: string): StateGraph => {
  deepStrictEqual(typeErrorsIn(source), [], source)
  const graphs = graphsIn(source)
  ok(graphs.length, source)
  return graphs.at(-1)!
}
const movesOf = (graph: StateGraph): string[] =>
  graph.moves.map(({ on, to }) => `${on} → ${[...to].sort().join(' | ')}`)

run([
  // holds: graph.reaches
  // holds: graph.dead-is-said
  [
    'an exit reaches whom it tells, and arms nothing',
    () => {
      const graph = only(leaving)
      strictEqual(graph.complete, true, messages(graph).join('; '))
      ok(graph.reaches.includes("tell { peer: 'audit' }"), graph.reaches.join(', '))
      ok(graph.reaches.includes("tell 'svc'"), graph.reaches.join(', '))
      deepStrictEqual(
        (graph.edges ?? [])
          .filter((edge) => edge.kind === 'tell')
          .map((edge) => `${edge.target} from ${edge.fromState}`),
        ['audit from a', 'svc from a'],
      )
      deepStrictEqual(dead(messages(graph)).sort(), ['nothing arms late', 'nothing arms later'])
    },
  ],
  // holds: graph.complete-names-every-move
  [
    'a two-phase answer moves where its prepare and done move, and a forward moves nowhere unless paired with a change',
    () => {
      const programs: ReadonlyArray<readonly [string, readonly string[]]> = [
        [
          `answers: (answer) => ({
    X: answer({
      work: async () => 1,
      done: (outcome) =>
        outcome.ok ? answered(\`\${outcome.value}\`, { at: 'x' }) : answered('failed', { at: 'y' }),
    }),
  })`,
          ['X (answering) → x | y'],
        ],
        [
          `answers: {
    X: (_, { forward }) => answered(forward('svc'), { at: 'y' }),
  }`,
          ['X (answering) → y'],
        ],
        [
          `answers: (answer) => ({
    L: answer({
      work: async () => 1,
      done: (_outcome, { forward }) => forward('svc'),
    }),
  })`,
          [],
        ],
        [
          `answers: (answer) => ({
    L: answer({
      prepare: (_, { forward }) => forward('svc'),
      work: async () => 1,
      done: () => answered('done', { at: 'z' }),
    }),
  })`,
          [],
        ],
        [`answers: { X: (_, { forward }) => forward('svc') }`, []],
      ]
      for (const [answers, moves] of programs) {
        const graph = only(answeringOf(answers))
        strictEqual(graph.complete, true, `${answers}: ${messages(graph).join('; ')}`)
        deepStrictEqual(movesOf(graph), moves, answers)
      }
    },
  ],
  // holds: graph.reaches
  [
    'a forward asks whom it is given the ask it answers, a state, a peer or a child',
    () => {
      const graph = only(`
type Ask = { args: {}; answer: string }
type Net = {
  here: { svc: { events: never; asks: { X: Ask } } }
  peers: { far: { events: never; asks: { Y: Ask; W: Ask } } }
  views: {}
}
const inNet = defineNet<Net>({ peers: { far: true } }).state
const kid = inNet<{}, never, { Z: Ask }>()({ answers: { Z: () => 'kid' } })
export const asked = inNet<{}, never, { X: Ask; Y: Ask; Z: Ask; W: Ask }>()({
  starts: (start) => ({ kid: start({ state: kid }) }),
  answers: {
    X: (_, { forward }) => forward('svc'),
    Y: (_, { forward }) => forward({ peer: 'far' }),
    Z: (_, { forward, child }) => forward(child('kid')),
    W: (_, { forward }) => forward('far'),
  },
})
`)
      strictEqual(graph.complete, true, messages(graph).join('; '))
      deepStrictEqual(
        graph.reaches.filter((each) => each.startsWith('forward')),
        ["forward 'svc'", "forward { peer: 'far' }", "forward its 'kid'", "forward 'far'"],
      )
      deepStrictEqual(
        (graph.edges ?? [])
          .filter((edge) => edge.kind === 'ask')
          .map((edge) => `${edge.name} → ${edge.target} (${edge.targetKind})`),
        ['X → svc (system)', 'Y → far (peer)', 'W → far (peer)'],
      )
    },
  ],
])
