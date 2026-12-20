// What a run of a function the analyser reads where it is written can do, read from how it is written: a handler, an
// answer and its prepare/done, an `entered`, an `exit`, and a function
// `initial`. A `return` no run ends at makes no move, a statement no run reaches tells and arms nothing, and a branch
// a condition's type decides is not taken is not read. Each handler is run on the kernel as well, which goes where the
// graph says.
//
//   node --test checks/graph/graph-runs.test.mts
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import { dirname, join } from 'node:path'
import { analyseGraphs, type StateGraph } from '../../graph/index.ts'
import { run } from './cases.mts'
import {
  dead,
  door,
  graphsIn,
  messages,
  onBothKernels,
  ranUnder,
  strictGraphsIn,
  tsconfig,
  typeErrorsIn,
  verdictOf,
  written,
} from './graph-helpers.mts'

/** What a program declares beside the state: conditions each way, and what never returns. */
const BESIDE = `
const early: boolean = new Date(0).getTime() === 0
const yes = true as const
const n: number = Number(early)
const one = 1 as const
const nought = 0n
const loose: {} = n
const obj: object = {}
const no: false = false
const nil: null = null
const big: BigInt = 0n
const str: String = ''
const pick = (): boolean => early
const key = (): string => 'k'
const kx: 'x' | 'y' = early ? 'x' : 'y'
const bn: bigint = early ? -1n : 1n
const sometimes: { yes: true } | undefined = early ? undefined : { yes: true }
const fail = (): never => {
  throw new Error('failed')
}
const touch = (): void => {}
const maybe: { go(x: unknown): void; stop(): never } | undefined = early ? undefined : { go() {}, stop: fail }
const go = () => {
  return { at: 'b' } as const
  return { at: 'c' } as const
}
const wide = (): { at: 'b' } | { at: 'c' } => ({ at: 'b' })
function settle() {
  return answered('a', { at: 'x' } as const)
  return answered('b', { at: 'y' } as const)
}
`
/** A state whose `GO` is the body given, from `a`, which may move to `b` and `c`. */
const handled = (body: string, written = 'GO: () => {'): string => `${BESIDE}
type Shape = { states: { a: {}; b: {}; c: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: {
    a: {
      on: {
        ${written}
${body}
        },
      },
    },
    b: {},
    c: {},
  },
})
`
/** A state with a two-phase answer `X`, whose `done` is the body given. */
const twoPhase = (done: string): string => `${BESIDE}
type Asks = { X: { args: {}; answer: string } }
type Net = { here: { svc: { events: never; asks: Asks } }; peers: {}; views: {} }
type Shape = { states: { idle: {}; x: {}; y: {} } }
export const asked = defineNet<Net>().state<Shape, never, Asks>()({
  initial: 'idle',
  answers: (answer) => ({
    X: answer({
      work: async () => 1,
      done: (outcome) => {
${done}
      },
    }),
  }),
  states: { idle: {}, x: {}, y: {} },
})
`
/** The graph of the one state a source declares, which compiles. */
const only = (source: string): StateGraph => {
  deepStrictEqual(typeErrorsIn(source), [], source)
  const graphs = graphsIn(source)
  strictEqual(graphs.length, 1, source)
  return graphs[0]!
}
const moves = (graph: StateGraph): string[] => graph.moves.map(({ on, to }) => `${on} → ${to.join(' | ')}`)
/** A handler's graph, held to what the kernel does when it is sent `GO`: it goes where the graph says. */
const ranHandler = async (source: string): Promise<StateGraph> => {
  const graph = only(source)
  const ran = await ranUnder(source)
  strictEqual(verdictOf(ran), 'named', `${source}\nthe kernel went to ${ran.went}`)
  return graph
}

/**
 * What a step that never returns would make, each where a run shows it: a call of `x` is its work launched, an arm of
 * `t` and a tell to the kid that arms `k` each a timer set, a raise of `UP` the call of `y` `UP` makes, and a move to
 * `got` the arm of `t` its `entered` makes. The step is `GO`'s handler, or the `entered` of `s`, which `GO` moves to.
 * The graph says each as the step's: a call or an arm listed, the tell among what it reaches, `UP` among what is
 * raised, and the move among `GO`'s or `entered`'s (`graphMakes`).
 */
const MAKES = {
  call: { does: "call('x')", ran: 'launch' },
  arm: { does: "arm('t')", ran: 'timer' },
  tell: { does: "tell(child('kid'), { type: 'PING' })", ran: 'timer' },
  raise: { does: "raise({ type: 'UP' })", ran: 'launch' },
} as const
type Made = keyof typeof MAKES | 'move'
const stepping = (step: string, by: 'GO' | 'entered'): string => `
const fail = (): never => {
  throw new Error('fails')
}
function boom(): void {
  throw new Error('booms')
}
type Kid = { arms: { k: 'single' }; states: { k: {} } }
const kid = state<Kid, { type: 'PING' }>()({
  initial: 'k',
  arms: ({ single }) => ({ k: single({ after: 5, expired: () => {} }) }),
  on: { PING: (_, { arm }) => { arm('k') } },
  states: { k: {} },
})
type Shape = {
  data: { k: boolean }
  calls: { x: 'single'; y: 'single' }
  arms: { t: 'single' }
  starts: { kid: typeof kid }
  states: { idle: {}; s: {}; got: {} }
}
export const g = state<Shape, { type: 'GO' }, {}, { type: 'UP' }>()({
  data: { k: false },
  initial: 'idle',
  calls: ({ single }) => ({ x: single({ work: async () => 1 }), y: single({ work: async () => 2 }) }),
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => {} }) }),
  starts: (start) => ({ kid: start({ state: kid }) }),
  internal: { UP: (_, { call }) => { call('y') } },
  states: {
    idle: { on: { GO: ${by === 'GO' ? `(_, { call, arm, tell, child, raise, data }) => ${step}` : "() => ({ at: 's' })"} } },
    s: {${by === 'entered' ? ` entered: ({ call, arm, tell, child, raise, data }) => ${step} ` : ''}},
    got: { entered: ({ arm }) => { arm('t') } },
  },
})
`
/** Whether the graph of `stepping` says the step makes what it is given. */
const graphMakes = (graph: StateGraph, made: Made, by: 'GO' | 'entered'): boolean =>
  made === 'call'
    ? graph.calls.some((each) => each.startsWith('x:'))
    : made === 'arm'
      ? graph.arms.some((each) => each.name === 't')
      : made === 'tell'
        ? graph.reaches.includes("tell its 'kid'")
        : made === 'raise'
          ? (graph.selfEvents ?? []).includes('UP')
          : graph.moves.some((each) => each.on === by && each.to.includes('got'))

run([
  // holds: graph.runs-read
  [
    'a return no run of a handler ends at makes no move, and a state only it would enter is never entered',
    async () => {
      const programs: readonly (readonly [string, string, string])[] = [
        [`return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`try { return { at: 'b' } } finally { return { at: 'c' } }`, 'c', 'b'],
        [`if (true) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (!false) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (yes) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (1) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (0) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (nought) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (yes && 0) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (n || 1) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (yes ?? n) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (early ? 1 : 'x') return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if ((touch(), 0)) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`switch (one) {\ncase 1: return { at: 'b' }\ndefault: return { at: 'c' } }`, 'b', 'c'],
        [`if (!early) {\nfail()\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (!early) {\nvoid [fail()]\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [`for (;;) { if (early) return { at: 'b' } }\nreturn { at: 'c' }`, 'b', 'c'],
        [`do { if (early) return { at: 'b' } } while (true)\nreturn { at: 'c' }`, 'b', 'c'],
        [`while (0) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`for (const each of []) { void each\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [`switch (early ? 1 : 2) {\ncase 1: return { at: 'b' }\nreturn { at: 'c' } }`, 'b', 'c'],
        [`out: { if (early) break out\nreturn { at: 'b' } }\nreturn { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`try { return { at: 'b' } } catch { return { at: 'c' } }`, 'b', 'c'],
        [`if (obj) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (n && 0) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (n || {}) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (\`x\${n}\`) return { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (!early) {\nvoid (yes ? fail() : 0)\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (!early) {\nvoid (!yes || fail())\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (!early) return fail()\nreturn { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`do { return { at: 'b' } } while (0)\nreturn { at: 'c' }`, 'b', 'c'],
        [`outer: do { for (;;) { continue outer } } while (0)\nreturn { at: 'b' }\nreturn { at: 'c' }`, 'b', 'c'],
        [`switch (one) {\ncase 1:\ndefault: return { at: 'b' } }\nreturn { at: 'c' }`, 'b', 'c'],
        [`while (!early) {\nfail()\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [
          `switch (kx) {\ncase 'x': return { at: 'b' }\ncase 'x': return { at: 'c' }\ndefault: return { at: 'b' } }`,
          'b',
          'c',
        ],
        [
          `const k = 'x' as const\nswitch (k) {\ncase 'x': return { at: 'b' }\ncase 'x': return { at: 'c' } }\nreturn { at: 'c' }`,
          'b',
          'c',
        ],
        [`try { const o = 1\nreturn { at: 'b' } } catch { return { at: 'c' } }`, 'b', 'c'],
        [
          `try { const o = { ['k']: 1, [0]: 2, [\`t\`]: 3 }\nreturn { at: 'b' } } catch { return { at: 'c' } }`,
          'b',
          'c',
        ],
        [
          `const k = 'x' as const\nswitch (k) {\ncase 'x': return { at: 'b' }\ncase key(): return { at: 'c' } }\nreturn { at: 'c' }`,
          'b',
          'c',
        ],
        [`if (str ? void 0 : no) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [`for (const k in {}) { void k\nreturn { at: 'c' } }\nreturn { at: 'b' }`, 'b', 'c'],
        [`if (pick()) return { at: 'b' }\ndo {} while (fail())\nreturn { at: 'c' }`, 'b', 'c'],
        [`if (pick()) return { at: 'b' }\nwhile (fail()) { return { at: 'c' } }\nreturn { at: 'c' }`, 'b', 'c'],
        [
          `if (pick()) return { at: 'b' }\nswitch (fail()) {\ncase 1: return { at: 'c' } }\nreturn { at: 'c' }`,
          'b',
          'c',
        ],
        [`if (pick()) return { at: 'b' }\nif (fail()) return { at: 'c' }\nreturn { at: 'c' }`, 'b', 'c'],
        [
          `if (pick()) return { at: 'c' }\nswitch (kx) {\ncase fail(): return { at: 'b' } }\nreturn { at: 'c' }`,
          'c',
          'b',
        ],
        [
          `if (pick()) return { at: 'c' }\nswitch (kx) {\ndefault: return { at: 'b' }\ncase fail(): return { at: 'b' } }`,
          'c',
          'b',
        ],
        [
          `const k = 'x' as const\nif (pick()) return { at: 'b' }\nswitch (k) {\ncase null: return { at: 'c' }\ncase (fail() as 'x'): return { at: 'c' } }\nreturn { at: 'c' }`,
          'b',
          'c',
        ],
        [
          `const k = 'x' as const\nif (pick()) return { at: 'b' }\nswitch (k) {\ncase null: return { at: 'c' }\ncase (fail() as undefined): return { at: 'c' } }\nreturn { at: 'c' }`,
          'b',
          'c',
        ],
        [
          `const k = 'x' as const\nswitch (k) {\ncase 'x': return { at: 'b' }\ncase key(): return { at: 'c' }\ncase 'x': return { at: 'c' } }\nreturn { at: 'c' }`,
          'b',
          'c',
        ],
        [`if (no || nil) return { at: 'c' }\nreturn { at: 'b' }`, 'b', 'c'],
        [
          `for (const each of [early]) {\nif (!each) throw new Error('x')\nelse continue\nreturn { at: 'c' } }\nreturn { at: 'b' }`,
          'b',
          'c',
        ],
      ]
      for (const [body, to, never] of programs) {
        const graph = await ranHandler(handled(body))
        strictEqual(graph.complete, true, `${body}: ${messages(graph).join('; ')}`)
        deepStrictEqual(moves(graph), [`GO → ${to}`], body)
        deepStrictEqual(dead(messages(graph)), [`${never} is never entered`], body)
      }
    },
  ],
  // holds: graph.runs-read
  [
    'a return on a path a run may take is read: past a condition its type does not decide, in each case, round a loop and in a catch',
    async () => {
      for (const body of [
        `if (n) return { at: 'b' }\nreturn { at: 'c' }`,
        `if (early) return { at: 'b' }\nreturn { at: 'c' }`,
        `switch (early ? 1 : 2) {\ncase 1: return { at: 'b' }\ncase 2: return { at: 'c' } }`,
        `for (const each of [early]) if (each) return { at: 'b' }\nreturn { at: 'c' }`,
        `while (early) return { at: 'b' }\nreturn { at: 'c' }`,
        `try { touch() } catch { return { at: 'b' } }\nreturn { at: 'c' }`,
        `try { return { at: 'b' } } finally { if (early) return { at: 'c' } }`,
        `if (loose) return { at: 'b' }\nreturn { at: 'c' }`,
        `if (sometimes?.yes) return { at: 'b' }\nreturn { at: 'c' }`,
        `let k: boolean = true\nconst flip = () => { k = false }\nif (k) { flip()\nif (k) return { at: 'b' } }\nreturn { at: 'c' }`,
        `maybe?.go(fail())\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `maybe?.stop()\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `void (early ? 0 : fail())\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `const { w = fail() } = { w: 1 }\nvoid w\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `let u = 0\n;[u = fail()] = [1]\nvoid u\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `void class { x = fail() }\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `switch (early ? 1 : 2) {\ncase 1:\ndefault: touch() }\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `switch (early ? 1 : 2) {\ncase 1: break\ndefault: return { at: 'b' } }\nreturn { at: 'c' }`,
        `out: { if (early) break out\nreturn { at: 'b' } }\nreturn { at: 'c' }`,
        `const later = () => fail()\nvoid later\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `function later() {\nfail() }\nvoid later\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`,
        `if (big) return { at: 'b' }\nreturn { at: 'c' }`,
        `if (str) return { at: 'b' }\nreturn { at: 'c' }`,
        `if (no ?? true) return { at: 'b' }\nreturn { at: 'c' }`,
        `try { let o = { [key()]: 1 }\nreturn { at: 'b' } } catch { return { at: 'c' } }`,
        `try { using r = {} as Disposable\nreturn { at: 'b' } } catch { return { at: 'c' } }`,
        `try { for (let i = key(); false; ) {}\nreturn { at: 'b' } } catch { return { at: 'c' } }`,
        `x: y: do { if (pick()) continue x\nreturn { at: 'b' } } while (false)\nreturn { at: 'c' }`,
        `switch (bn) {\ncase 1n: return { at: 'b' }\ncase -1n: return { at: 'c' } }\nreturn { at: 'b' }`,
        `switch (kx) {\ncase 'x':\ncase 'x': return { at: 'b' }\ndefault: return { at: 'c' } }`,
        `switch (n) {\ncase n + 1: return { at: 'b' }\ncase n: return { at: 'c' } }\nreturn { at: 'b' }`,
        `x: y: z: do { if (pick()) continue x\nreturn { at: 'b' } } while (false)\nreturn { at: 'c' }`,
        `try { const o = { [key()]: 1 }\nreturn { at: 'b' } } catch { return { at: 'c' } }`,
        `const k = 'x' as const\nswitch (k) {\ncase key(): return { at: 'b' } }\nreturn { at: 'c' }`,
        `if (early) { try { fail() } finally { return { at: 'b' } } }\nreturn { at: 'c' }`,
        `if (pick()) return { at: 'b' }\nswitch (kx) {\ncase 'x':\ncase fail(): return { at: 'c' } }\nreturn { at: 'b' }`,
        `const k = 'x' as const\nif (pick()) return { at: 'b' }\nswitch (k) {\ncase 'x':\ncase (fail() as 'x'): return { at: 'c' } }`,
      ]) {
        const graph = await ranHandler(handled(body))
        strictEqual(graph.complete, true, `${body}: ${messages(graph).join('; ')}`)
        deepStrictEqual(moves(graph), ['GO → b | c'], body)
        deepStrictEqual(dead(messages(graph)), [], body)
      }
    },
  ],
  // holds: graph.runs-read
  [
    'a handler, a helper it calls and a getter it returns, read whole where each is written, move only where a run of it returns, whatever its type allows',
    async () => {
      for (const [written, body] of [
        [`GO: (): { at: 'b' } | { at: 'c' } => {`, `return { at: 'b' }`],
        [`GO: function () {`, `return { at: 'b' } as const\nreturn { at: 'c' } as const`],
        [`GO: () => {`, `return go()`],
        [`GO: () => {`, `return wide()`],
        [`GO: () => {`, `return { get at() {\nreturn 'b' as const\nreturn 'c' as const } }`],
      ] as const) {
        const graph = await ranHandler(handled(body, written))
        strictEqual(graph.complete, true, `${written}: ${messages(graph).join('; ')}`)
        deepStrictEqual(moves(graph), ['GO → b'], written)
        deepStrictEqual(dead(messages(graph)), ['c is never entered'], written)
      }
    },
  ],
  // holds: graph.runs-read
  [
    'a handler not read whole where it is written, read in part or not at all, moves where its type says as well',
    () => {
      // Read in part: under strict, the code reads `b` and not what is returned off a value TypeScript never checked.
      const part = strictGraphsIn(`${BESIDE}
declare const unchecked: { at: 'c' }
type Shape = { states: { a: {}; b: {}; c: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { GO: () => { if (early) return { at: 'b' } as const; return unchecked } } }, b: {}, c: {} },
})
`)[0]!
      strictEqual(part.complete, false)
      deepStrictEqual(moves(part), ['GO → b | c'])
      // Not read: one return of the builder makes `done` by a function written out, the other by one it is handed.
      const source = `${BESIDE}
const handed = () => (): { at: 'c' } => ({ at: 'c' })
type Shape = { states: { a: {}; b: {}; c: {} } }
export const s = state<Shape>()({
  initial: 'a',
  states: {
    a: {
      loads(load) {
        if (early) return { got: load({ work: async () => 1, done: () => ({ at: 'b' }) }) }
        return { got: load({ work: async () => 1, done: handed() }) }
      },
    },
    b: {},
    c: {},
  },
})
`
      const unread = only(source)
      strictEqual(unread.complete, false)
      deepStrictEqual(moves(unread), ['got (done) → b | c'])
      deepStrictEqual(unread.unknown, [{ from: 'a', on: 'got (done)' }])
    },
  ],
  // holds: graph.runs-read
  [
    'without strictNullChecks a name of any type may be null or undefined: only a literal is always truthy, and a ?. may stop before the call',
    () => {
      const unchecked = JSON.stringify({
        extends: tsconfig,
        compilerOptions: { strict: false, strictNullChecks: false },
        files: [],
      })
      const box = `const box: { stop(): never } = undefined as never\n`
      for (const [body, to, never] of [
        [`if (obj) return { at: 'b' }\nreturn { at: 'c' }`, ['b', 'c'], []],
        [`if (yes) return { at: 'b' }\nreturn { at: 'c' }`, ['b', 'c'], []],
        [`if (1) return { at: 'b' }\nreturn { at: 'c' }`, ['b'], ['c is never entered']],
        [`${box}box?.stop()\nif (!early) return { at: 'b' }\nreturn { at: 'c' }`, ['b', 'c'], []],
        [`${box}box.stop()\nreturn { at: 'b' }\nreturn { at: 'c' }`, [], ['b is never entered', 'c is never entered']],
      ] as const) {
        const source = handled(body)
        deepStrictEqual(typeErrorsIn(source), [], source)
        const graph = written(source, { 'tsconfig.json': unchecked }, (file) => {
          const graphs = analyseGraphs([file], { tsconfig: join(dirname(file), 'tsconfig.json') }).get(file) ?? []
          strictEqual(graphs.length, 1, body)
          return graphs[0]!
        })
        strictEqual(graph.complete, true, `${body}: ${messages(graph).join('; ')}`)
        deepStrictEqual(moves(graph), to.length ? [`GO → ${to.join(' | ')}`] : [], body)
        deepStrictEqual(dead(messages(graph)), never, body)
      }
    },
  ],
  // holds: graph.runs-read
  [
    'a two-phase answer done returns only where a run of it ends',
    () => {
      const x = `answered('a', { at: 'x' } as const)`
      const y = `answered('b', { at: 'y' } as const)`
      for (const [done, to, never] of [
        [`return ${x}\nreturn ${y}`, 'x', 'y'],
        [`try { return ${x} } finally { return ${y} }`, 'y', 'x'],
        [`if (true) return ${x}\nreturn ${y}`, 'x', 'y'],
        [`if (outcome.ok) return ${x}\nreturn settle()`, 'x', 'y'],
      ] as const) {
        const graph = only(twoPhase(done))
        strictEqual(graph.complete, true, `${done}: ${messages(graph).join('; ')}`)
        deepStrictEqual(moves(graph), [`X (answering) → ${to}`], done)
        deepStrictEqual(dead(messages(graph)), [`${never} is never entered`], done)
      }
    },
  ],
  // holds: graph.runs-read
  [
    'a statement no run reaches tells and arms nothing, in a handler, an entered, and an exit',
    () => {
      const graph = only(`${BESIDE}
type Net = {
  here: { svc: { events: { type: 'PING' }; asks: {} } }
  peers: { audit: { events: { type: 'LOG' } }; far: { events: { type: 'LOG' } } }
  views: {}
}
type Shape = { arms: { t: 'single' }; states: { a: {}; b: {} } }
export const s = defineNet<Net>({ peers: { audit: true, far: true } }).state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => {} }) }),
  entered: ({ tell }) => {
    if (false) tell({ peer: 'far' }, { type: 'LOG' })
    while (0) tell({ peer: 'far' }, { type: 'LOG' })
    try {
      return
    } catch {
      tell({ peer: 'far' }, { type: 'LOG' })
    }
  },
  states: {
    a: {
      exit: ({ tell }) => {
        throw new Error('left')
        tell({ peer: 'far' }, { type: 'LOG' })
      },
      on: {
        GO: (_, { arm, tell }) => {
          tell({ peer: 'audit' }, { type: 'LOG' })
          return { at: 'b' }
          arm('t')
          tell('svc', { type: 'PING' })
          function later(): void {
            tell('svc', { type: 'PING' })
          }
          void later
        },
      },
    },
    b: {},
  },
})
`)
      // What a function declared where no run reaches tells is still read: it may be called where it is named.
      deepStrictEqual(graph.edges.map((edge) => `${edge.kind} ${edge.target} from ${edge.fromState}`).sort(), [
        'tell audit from a',
        'tell svc from a',
      ])
      deepStrictEqual(dead(messages(graph)), ['nothing arms t'])
    },
  ],
  // holds: graph.sure-throw-makes-nothing
  [
    'a handler or an entered no run of which returns makes nothing: no call, arm, tell, raise or move, what it did before it threw included, as both kernels undo it; one that may return makes what it did',
    async () => {
      // A step that surely throws, written each way a run of it can be read never to return, and one that may not.
      const sure = (does: string): string[] => [
        `{ ${does}; throw new Error('no') }`,
        `{ ${does}; if (data.k) throw new Error('one'); else throw new Error('other') }`,
        `{ try { ${does}; throw new Error('one') } catch { throw new Error('other') } }`,
        `{ try { ${does} } finally { throw new Error('no') } }`,
        `{ ${does}; fail() }`,
        `(${does}, fail())`,
        `{ throw new Error('no'); ${does} }`,
      ]
      const may = (does: string): string[] => [
        `{ ${does}; if (data.k) throw new Error('no') }`,
        `{ ${does}; if (data.k) throw new Error('no'); return }`,
        `{ try { ${does}; throw new Error('no') } catch {} }`,
      ]
      const move = "return { at: 'got' as const }"
      const forms: Array<readonly [Made, string, boolean]> = [
        ...Object.entries(MAKES).flatMap(([made, { does }]) => [
          ...sure(does).map((step) => [made as Made, step, false] as const),
          ...may(does).map((step) => [made as Made, step, true] as const),
        ]),
        ['move', `{ try { ${move} } finally { throw new Error('no') } }`, false],
        ['move', `{ if (data.k) throw new Error('one'); else throw new Error('other'); ${move} }`, false],
        ['move', `{ if (data.k) throw new Error('no'); ${move} }`, true],
        ['move', `{ try { throw new Error('no') } catch {} ${move} }`, true],
      ]
      for (const by of ['GO', 'entered'] as const)
        for (const [made, step, makes] of forms) {
          const source = stepping(step, by)
          const said = `${by}: ${step}`
          deepStrictEqual(typeErrorsIn(source), [], said)
          const { graph, runs } = await onBothKernels(source, ['GO'])
          strictEqual(graph.complete, true, `${said}\n${messages(graph).join('; ')}`)
          strictEqual(graphMakes(graph, made, by), makes, `${said}\n${messages(graph).join('; ')}`)
          deepStrictEqual(runs.core, runs.reference, said)
          const ran = made === 'move' ? 'timer' : MAKES[made].ran
          strictEqual(runs.reference.includes(ran), makes, `${said}\n${runs.reference.join('; ')}`)
        }
    },
  ],
  // holds: graph.sure-throw-makes-nothing
  [
    'a call of a function that throws as it runs and is typed to return is not read as a sure throw: what the step did before it is made',
    async () => {
      for (const by of ['GO', 'entered'] as const) {
        const source = stepping("{ call('x'); boom() }", by)
        deepStrictEqual(typeErrorsIn(source), [], by)
        const { graph, runs } = await onBothKernels(source, ['GO'])
        strictEqual(graphMakes(graph, 'call', by), true, by)
        // The kernel runs it, and undoes the call with the step: the graph names more than is made, which is sound.
        deepStrictEqual(runs.core, runs.reference, by)
        strictEqual(runs.reference.includes('launch'), false, by)
      }
    },
  ],
  // holds: graph.sure-throw-makes-nothing
  [
    "every other function run in a step that never returns makes nothing too: an exit, a timer's expired, a call's done, an answer and its prepare and done; a hold runs outside any step, and an async exit, which the door refuses, throws nothing as it runs, so what each does is made",
    async () => {
      const program = (written: Record<string, string>): string => `
type Shape = { calls: { x: 'single'; w: 'single' }; arms: { t: 'single' }; states: { idle: {}; got: {} } }
export const g = state<Shape, { type: 'GO' }, { GET: { args: {}; answer: number } }, { type: 'UP' }>()({
  initial: 'idle',
  calls: ({ single }) => ({ x: single({ work: async () => 1 }), w: single({ work: async () => 2, done: ${written['done'] ?? '() => {}'} }) }),
  arms: ({ single }) => ({ t: single({ after: 5, expired: ${written['expired'] ?? '() => {}'} }) }),
  internal: { UP: () => {} },
  states: {
    idle: {
      on: { GO: (_, { call, arm }) => { call('w'); arm('t'); return { at: 'got' } } },${written['exit'] ? `\n      exit: ${written['exit']},` : ''}${written['holds'] ? `\n      holds: ${written['holds']},` : ''}${written['answers'] ? `\n      answers: ${written['answers']},` : ''}
    },
    got: {},
  },
})
`
      const throws = "throw new Error('no')"
      // Where each is written, as it would be written to make what it does and return.
      const sites: ReadonlyArray<readonly [string, (end: string) => Record<string, string>, string]> = [
        ['exit', (end) => ({ exit: `({ call }) => { call('x'); ${end} }` }), ''],
        ['expired', (end) => ({ expired: `({ call }) => { call('x'); ${end} }` }), ''],
        ['done', (end) => ({ done: `(_, { call }) => { call('x'); ${end} }` }), ''],
        ['answer', (end) => ({ answers: `{ GET: (_, { call }) => { call('x'); ${end} } }` }), 'return 1'],
        [
          'prepare',
          (end) => ({
            answers: `(answer) => ({ GET: answer({ prepare: (_, { call }) => { call('x'); ${end} }, work: async () => 1, done: () => 1 }) })`,
          }),
          'return prepared({})',
        ],
        [
          'answer done',
          (end) => ({
            answers: `(answer) => ({ GET: answer({ work: async () => 1, done: (_, { call }) => { call('x'); ${end} } }) })`,
          }),
          'return 1',
        ],
      ]
      const calls = (graph: StateGraph): boolean => graph.calls.some((each) => each.startsWith('x:'))
      for (const [site, write, returns] of sites) {
        for (const [end, makes] of [
          [throws, false],
          [returns, true],
        ] as const) {
          const source = program(write(end))
          const said = `${site}: ${end || 'nothing'}`
          deepStrictEqual(typeErrorsIn(source), [], said)
          const [graph] = graphsIn(source)
          strictEqual(calls(graph!), makes, `${said}\n${messages(graph!).join('; ')}`)
          strictEqual(dead(messages(graph!)).includes('nothing calls x'), !makes, said)
        }
      }
      // An exit is run on both kernels as `GO` leaves `idle`: one that throws calls nothing, and one that returns calls.
      for (const [end, ran] of [
        [throws, false],
        ['', true],
      ] as const) {
        const { runs } = await onBothKernels(program({ exit: `({ call }) => { call('x'); ${end} }` }), ['GO'])
        deepStrictEqual(runs.core, runs.reference, end)
        strictEqual(runs.reference.filter((each) => each === 'launch').length, ran ? 2 : 1, runs.reference.join('; '))
      }
      // What a short hold reports before it throws is reported.
      const held = program({
        holds: `(hold) => ({ h: hold((_, { report }) => { report({ type: 'UP' }); ${throws} }) })`,
      })
      deepStrictEqual(typeErrorsIn(held), [], held)
      deepStrictEqual(graphsIn(held)[0]!.selfEvents, ['UP'])
      // An async exit returns its throw as a promise, which a kernel drops, so what it calls is called. The door's
      // type refuses one, so only a program that lies writes it, and its call is read as made.
      // A step given by name is not read where it is written, so what it calls is not read, and it may call any call.
      const named = `const leaving = (): never => {\n  ${throws}\n}\n${program({ exit: 'leaving' })}`
      deepStrictEqual(typeErrorsIn(named), [], named)
      strictEqual(calls(graphsIn(named)[0]!), true)
      // Nor is one whose ends are not settled as written, as a `with` leaves them, which only a program that does not
      // compile writes.
      strictEqual(calls(graphsIn(program({ exit: `({ call }) => { with ({}) {} call('x'); ${throws} }` }))[0]!), true)
      const late = program({ exit: `async ({ call }) => { call('x'); ${throws} }` })
      ok(
        typeErrorsIn(late).some((error) =>
          error.includes("Type 'Promise<never>' is not assignable to type 'undefined'"),
        ),
        late,
      )
      strictEqual(calls(graphsIn(late)[0]!), true)
    },
  ],
  // holds: graph.sure-throw-makes-nothing
  [
    'a handler or an entered every run of which moves into a state that fails as it is entered makes nothing, its move included, as both kernels undo it: one whose `entered` throws, one around it, one it starts in, every child it may start in, or one whose `entered` surely moves into such a state; a move that may go elsewhere, a handler that may stay, an `entered` that may return, and one whose move one around it may make first, keep what they make',
    async () => {
      // `GO` in `idle` is the step, or moves to `s`, whose `entered` is. The step calls `x`, arms `t`, raises `UP`, which
      // calls `y`, and moves where it is given.
      const program = (moves: string, by: 'GO' | 'entered'): string => {
        const step = `{ call('x'); arm('t'); raise({ type: 'UP' }); ${moves} }`
        return `
const fail = (): never => {
  throw new Error('fails')
}
type Shape = {
  data: { k: boolean }
  calls: { x: 'single'; y: 'single' }
  arms: { t: 'single' }
  states: {
    idle: {}
    s: {}
    bad: {}
    maybe: {}
    outer: { states: { inner: {} } }
    nest: { states: { deep: {} } }
    hop: {}
    wrap: { states: { in: {} } }
    quiet: { states: { in: {} } }
    cover: { states: { in: {} } }
    heard: { states: { in: {} } }
    pick: { states: { a: {}; b: {} } }
    both: { states: { a: {}; b: {} } }
    ping: {}
    pong: {}
    got: {}
  }
}
export const g = state<Shape, { type: 'GO' }, {}, { type: 'UP' }>()({
  data: { k: false },
  initial: 'idle',
  calls: ({ single }) => ({ x: single({ work: async () => 1 }), y: single({ work: async () => 2 }) }),
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => {} }) }),
  internal: { UP: (_, { call }) => { call('y') } },
  states: {
    idle: { on: { GO: ${by === 'GO' ? `(_, { call, arm, raise, data }) => ${step}` : "() => ({ at: 's' })"} } },
    s: {${by === 'entered' ? ` entered: ({ call, arm, raise, data }) => ${step} ` : ''}},
    bad: { entered: () => { throw new Error('no') } },
    maybe: { entered: ({ data }) => { if (data.k) throw new Error('no') } },
    outer: { entered: () => fail(), initial: 'inner', states: { inner: {} } },
    nest: { initial: 'deep', states: { deep: { entered: () => { throw new Error('no') } } } },
    hop: { entered: () => ({ at: 'bad' }) },
    wrap: { entered: () => ({ at: 'got' }), initial: 'in', states: { in: { entered: () => ({ at: 'bad' }) } } },
    quiet: { entered: () => {}, initial: 'in', states: { in: { entered: () => ({ at: 'bad' }) } } },
    cover: { entered: () => ({ at: 'got' }), initial: 'in', states: { in: { entered: () => fail() } } },
    heard: { on: { GO: () => ({ at: 'got' }) }, initial: 'in', states: { in: { entered: () => ({ at: 'bad' }) } } },
    pick: {
      initial: (data) => (data.k ? 'a' : 'b'),
      states: { a: { entered: () => fail() }, b: {} },
    },
    both: {
      initial: (data) => (data.k ? 'a' : 'b'),
      states: { a: { entered: () => fail() }, b: { entered: () => fail() } },
    },
    ping: { entered: () => ({ at: 'pong' }) },
    pong: { entered: () => ({ at: 'ping' }) },
    got: {},
  },
})
`
      }
      const to = (target: string): string => `return { at: '${target}' as const }`
      // Each move, whether the graph reads the step as making what it does, and whether a kernel makes it.
      const forms: ReadonlyArray<readonly [string, boolean, boolean]> = [
        [to('bad'), false, false],
        [to('outer'), false, false],
        [to('outer.inner'), false, false],
        [to('nest'), false, false],
        [to('nest.deep'), false, false],
        [to('hop'), false, false],
        [to('quiet'), false, false],
        [to('cover'), false, false],
        [to('heard'), false, false],
        // A state that starts in either of its children fails as it is entered only where each of them does.
        [to('both'), false, false],
        [`if (data.k) ${to('bad')}; ${to('hop')}`, false, false],
        [to('maybe'), true, true],
        [to('wrap'), true, true],
        [to('wrap.in'), true, true],
        [to('got'), true, true],
        [to('pick'), true, true],
        [`if (data.k) ${to('bad')}; ${to('got')}`, true, true],
        // One that may stay is read as written: a run of it that moves fails, and the graph names more than is made.
        [`if (data.k) return; ${to('bad')}`, true, false],
        // So is a move into states whose `entered`s move into each other, which the kernel's budget refuses.
        [to('ping'), true, false],
      ]
      for (const by of ['GO', 'entered'] as const)
        for (const [moves, read, made] of forms) {
          const source = program(moves, by)
          const said = `${by}: ${moves}`
          deepStrictEqual(typeErrorsIn(source), [], said)
          const { graph, runs } = await onBothKernels(source, ['GO'])
          const shown = `${said}\n${messages(graph).join('; ')}`
          strictEqual(graph.complete, true, shown)
          strictEqual(
            graph.calls.some((each) => each.startsWith('x:')),
            read,
            shown,
          )
          strictEqual(
            graph.arms.some((each) => each.name === 't'),
            read,
            shown,
          )
          strictEqual((graph.selfEvents ?? []).includes('UP'), read, shown)
          const step = by === 'GO' ? 'idle' : 's'
          strictEqual(
            graph.moves.some((each) => each.from === step && each.on === by),
            read,
            shown,
          )
          // What `GO` moves to is `s` where its `entered` is the step, which fails with it.
          if (by === 'entered')
            strictEqual(
              graph.moves.some((each) => each.from === 'idle' && each.on === 'GO'),
              read,
              shown,
            )
          // The move an `entered` gives is read as written where one around it may move first, and is no move where it
          // fails.
          ok(
            graph.moves.some((each) => each.from === 'wrap.in' && each.on === 'entered'),
            shown,
          )
          ok(!graph.moves.some((each) => ['hop', 'quiet.in', 'heard.in'].includes(each.from)), shown)
          deepStrictEqual(runs.core, runs.reference, said)
          const ran = runs.reference
          strictEqual(ran.filter((each) => each === 'launch').length, made ? 2 : 0, `${said}\n${ran.join('; ')}`)
          strictEqual(ran.includes('timer'), made, `${said}\n${ran.join('; ')}`)
          strictEqual(
            ran.some((each) => each.startsWith('defect')),
            !made,
            `${said}\n${ran.join('; ')}`,
          )
        }
      // A move not read where it is written may go anywhere, and a handler given by name is read as its type says:
      // each makes what it does, as does a move into a state part of which is not read, whose `entered` may be another.
      const makes = (graph: StateGraph): boolean => graph.calls.some((each) => each.startsWith('x:'))
      const unread = program(`return { at: ('go' + 't') as any }`, 'GO')
      deepStrictEqual(typeErrorsIn(unread), [], unread)
      const { graph: anywhere, runs } = await onBothKernels(unread, ['GO'])
      strictEqual(makes(anywhere), true, messages(anywhere).join('; '))
      strictEqual(runs.reference.includes('launch'), true, runs.reference.join('; '))
      // Nor is a move to text, which the door refuses: it moves on every run, to where the graph does not read.
      const text = program(`return { at: String('got') }`, 'GO')
      ok(typeErrorsIn(text).length > 0, text)
      const { graph: toText, runs: textRuns } = await onBothKernels(text, ['GO'])
      strictEqual(makes(toText), true, messages(toText).join('; '))
      strictEqual(textRuns.reference.includes('launch'), true, textRuns.reference.join('; '))
      const named = program(to('bad'), 'GO').replace(
        /GO: \(_, \{ call, arm, raise, data \}\) => (\{.*\}) \} \},/,
        'GO: going } },',
      )
      const going = named.replace(
        'export const g',
        `const going = (): { at: 'bad' } => ({ at: 'bad' })\nexport const g`,
      )
      deepStrictEqual(typeErrorsIn(going), [], going)
      ok(
        only(going).moves.some((each) => each.from === 'idle' && each.to.includes('bad')),
        going,
      )
      const hidden = program(to('bad'), 'GO')
        .replace('bad: { entered:', 'bad: { ...more, entered:')
        .replace('export const g', 'declare const more: {}\nexport const g')
      deepStrictEqual(typeErrorsIn(hidden), [], hidden)
      strictEqual(makes(only(hidden)), true, messages(only(hidden)).join('; '))
    },
  ],
  // holds: graph.sure-throw-makes-nothing
  [
    'an answer, its prepare or its done every run of which returns a refusal bare makes nothing, as the kernel throws it and undoes the step, and a prepare that makes nothing, or answers the ask itself on every run, launches no work, so what the work does and its done are not made; a refusal given beside a change, and one that may not be given, keep what the step makes',
    async () => {
      // `GET` is answered at once, or by work that asks `other` and whose `done` arms `t` and moves to `got`. What
      // answers calls `x`.
      const program = (answer: string): string => `
type Shape = { data: { k: boolean }; calls: { x: 'single' }; arms: { t: 'single' }; states: { idle: {}; got: {} } }
type Asks = { GET: { args: {}; answer: number; refuses: 'no' } }
export const g = state<Shape, never, Asks>()({
  data: { k: false },
  initial: 'idle',
  calls: ({ single }) => ({ x: single({ work: async () => 1 }) }),
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => {} }) }),
  states: { idle: { answers: ${answer} }, got: {} },
})
`
      const plain = (end: string): string => `{ GET: (_, { call, refuse, data }) => { call('x'); ${end} } }`
      const prepared = (end: string, done = "arm('t'); return answered(1, { at: 'got' })"): string =>
        `(answer) => ({ GET: answer({ prepare: (_, { call, refuse, data, forward }) => { call('x'); ${end} }, work: async (_, { ask }) => { await ask('other', 'PING', {}); return 1 }, done: (_, { arm, refuse }) => { ${done} } }) })`
      const refused = "return refuse('no', 'never')"
      // What answers, whether the graph reads it as calling `x`, launching its work and arming `t` once that settles,
      // and what each kernel does as it is asked: the work it launches and how it answers.
      const forms: ReadonlyArray<readonly [string, boolean, boolean, readonly string[]]> = [
        [plain(refused), false, false, ['refused no']],
        [plain("const no = refuse('no', 'never'); return no"), false, false, ['refused no']],
        [plain(`if (data.k) ${refused}; else return refuse('no', 'other')`), false, false, ['refused no']],
        [plain(`if (data.k) ${refused}; return 1`), true, false, ['launch', 'answered']],
        [plain("return data.k ? refuse('no', 'one') : 1"), true, false, ['launch', 'answered']],
        [plain("return answered(refuse('no', 'kept'))"), true, false, ['launch', 'refused no']],
        [plain('return 1'), true, false, ['launch', 'answered']],
        [prepared(refused), false, false, ['refused no']],
        [prepared("throw new Error('no')"), false, false, ['refused failed']],
        [prepared("if (data.k) throw new Error('no'); return 1"), true, true, ['launch', 'launch']],
        [prepared('return 1'), true, true, ['launch', 'launch']],
        [prepared('if (data.k) return answered(1)'), true, true, ['launch', 'launch']],
        [prepared('if (data.k) return answered(1); return'), true, true, ['launch', 'launch']],
        [prepared("return answered(refuse('no', 'kept'))"), true, false, ['launch', 'refused no']],
        [prepared('return answered(1)'), true, false, ['launch', 'answered']],
        [prepared("return forward('other')"), true, false, ['launch', 'launch']],
        [prepared(`if (data.k) ${refused}; return answered(1)`), true, false, ['launch', 'answered']],
      ]
      for (const [answer, calls, works, ran] of forms) {
        const source = program(answer)
        deepStrictEqual(typeErrorsIn(source), [], answer)
        const { graph, runs } = await onBothKernels(source, [{ ask: 'GET' }])
        const shown = `${answer}\n${messages(graph).join('; ')}`
        strictEqual(graph.complete, true, shown)
        strictEqual(
          graph.calls.some((each) => each.startsWith('x:')),
          calls,
          shown,
        )
        strictEqual(graph.reaches.includes("ask 'other'"), works, shown)
        strictEqual(
          graph.arms.some((each) => each.name === 't'),
          works,
          shown,
        )
        strictEqual(
          graph.moves.some((each) => each.to.includes('got')),
          works,
          shown,
        )
        deepStrictEqual(runs.core, runs.reference, answer)
        deepStrictEqual(
          runs.reference.filter((each) => !each.startsWith('defect')),
          ran,
          `${answer}\n${runs.reference.join('; ')}`,
        )
      }
      // Neither is an answer whose ends are not settled as written, as a `with` leaves them, which only a program that does
      // not compile writes, nor a `prepare` an option after which may be another: each is read as written.
      const withIn = program(plain(`with ({}) {} ${refused}`))
      strictEqual(
        graphsIn(withIn)[0]!.calls.some((each) => each.startsWith('x:')),
        true,
        withIn,
      )
      const overwritten = program(prepared(refused).replace('done:', '...more, done:')).replace(
        'export const g',
        'declare const more: {}\nexport const g',
      )
      deepStrictEqual(typeErrorsIn(overwritten), [], overwritten)
      strictEqual(only(overwritten).reaches.includes("ask 'other'"), true, messages(only(overwritten)).join('; '))
      // An exit that returns a refusal, which the door refuses, returns it to a kernel that drops it: what it calls is
      // called.
      const exit = `import type { Refusal } from '${door}'\ndeclare const no: Refusal\n${program(
        "{ GET: () => 1 }, exit: ({ call }) => { call('x'); return no }",
      )}`
      ok(typeErrorsIn(exit).length > 0, exit)
      strictEqual(
        graphsIn(exit)[0]!.calls.some((each) => each.startsWith('x:')),
        true,
        exit,
      )
      // A done that refuses bare arms nothing and moves nowhere, as each kernel throws its refusal once the work settles;
      // one that gives its refusal beside a change, or may answer, arms and moves.
      for (const [done, makes, ran] of [
        [`arm('t'); ${refused}`, false, ['launch', 'launch', 'refused no']],
        [
          `arm('t'); if (data.k) ${refused}; return answered(1, { at: 'got' })`,
          true,
          ['launch', 'launch', 'timer', 'answered'],
        ],
        [
          `arm('t'); return answered(refuse('no', 'kept'), { at: 'got' })`,
          true,
          ['launch', 'launch', 'timer', 'refused no'],
        ],
      ] as const) {
        const source = program(prepared('return 1', done).replace('{ arm, refuse }', '{ arm, refuse, data }'))
        deepStrictEqual(typeErrorsIn(source), [], done)
        const { graph, runs } = await onBothKernels(source, [{ ask: 'GET' }, { settle: 'launched' }])
        const shown = `${done}\n${messages(graph).join('; ')}`
        strictEqual(
          graph.arms.some((each) => each.name === 't'),
          makes,
          shown,
        )
        strictEqual(
          graph.moves.some((each) => each.to.includes('got')),
          makes,
          shown,
        )
        deepStrictEqual(runs.core, runs.reference, done)
        deepStrictEqual(
          runs.reference.filter((each) => !each.startsWith('defect')),
          ran,
          `${done}\n${runs.reference.join('; ')}`,
        )
      }
    },
  ],
  // holds: graph.runs-read
  [
    'a finally no run reaches returns nothing: one after a try that never ends and cannot throw',
    () => {
      const graph = only(handled(`try { for (;;) {} } finally { return { at: 'c' } }`))
      strictEqual(graph.complete, true, messages(graph).join('; '))
      deepStrictEqual(moves(graph), [])
      deepStrictEqual(dead(messages(graph)), ['b is never entered', 'c is never entered'])
    },
  ],
  // holds: graph.runs-read
  [
    'a name declared without a value TypeScript checked decides no condition',
    () => {
      const graph = only(
        handled(`if (sure) return { at: 'b' }\nreturn { at: 'c' }`).replace(
          'const early',
          'declare const sure: true\nconst early',
        ),
      )
      strictEqual(graph.complete, true, messages(graph).join('; '))
      deepStrictEqual(moves(graph), ['GO → b | c'])
    },
  ],
  // holds: graph.runs-read
  [
    'a function initial starts where a run of it ends',
    () => {
      const graph = only(`${BESIDE}
type Shape = { states: { a: {}; b: {}; c: {} } }
export const s = state<Shape>()({
  initial: () => {
    if (1) return 'b'
    return 'c'
  },
  states: { a: {}, b: {}, c: {} },
})
`)
      strictEqual(graph.complete, true, messages(graph).join('; '))
      deepStrictEqual(graph.initials[''], ['b'])
      ok(dead(messages(graph)).includes('c is never entered'), messages(graph).join('; '))
    },
  ],
])
