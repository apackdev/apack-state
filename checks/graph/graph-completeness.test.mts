// Completeness, uncertainty findings, unread tables, unknown targets, initials, and strict-mode checks.
//
//   node --test checks/graph/graph-completeness.test.mts
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatGraphs, type StateGraph } from '../../graph/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { dead, door, findingsIn, graphsIn, messages, strictGraphsIn, tsconfig } from './graph-helpers.mts'

/** A timer that does nothing when it expires, armed for `after`. */
const timer = (after = 100): string => `{ after: ${after}, expired: () => {} }`

/**
 * A state with a timer of its own and a timer in each of two states beside each other, `inA` written in the first
 * and `inB` in the second.
 */
const twoBranches = (inA: string, moves = `NEXT: () => ({ at: 'b' })`, inB = ''): string => `
declare function anyName(): any
const quiet = (): void => {}
function hand(_: unknown): void {}
type Shape = { arms: { top: 'single' }; states: { a: { arms: { mine: 'single' } }; b: { arms: { side: 'single' } } } }
export const branches = state<Shape, { type: 'GO' } | { type: 'NEXT' }>()({
  initial: 'a',
  arms: ({ single }) => ({ top: single(${timer()}) }),
  on: { ${moves} },
  states: {
    a: { arms: ({ single }) => ({ mine: single(${timer()}) }), ${inA} },
    b: { arms: ({ single }) => ({ side: single(${timer()}) }), ${inB} },
  },
})
`
/**
 * A timer armed only in `box.dead`, which no move that is read enters, beside a state `other` holding `inOther`:
 * what could enter `box.dead` if it cannot be read.
 */
const entryFrom = (inOther: string): string => `
const anyHandler: any = () => ({ at: 'box.dead' })
declare const either: ((a: string) => void) | ((a: number, b: number) => { at: 'box.dead' })
const quiet = (): void => {}
function twice(): void
function twice(event?: unknown): void
function twice(): void {}
type Shape = { states: { box: { arms: { keep: 'single' }; states: { live: {}; dead: {} } }; other: {} } }
export const entry = state<Shape, { type: 'GO' } | { type: 'NEXT' }>()({
  initial: 'box',
  on: { NEXT: () => ({ at: 'other' }) },
  states: {
    box: {
      initial: 'live',
      arms: ({ single }) => ({ keep: single(${timer()}) }),
      states: { live: {}, dead: { on: { GO: (_, { arm }) => { arm('keep') } } } },
    },
    other: { ${inOther} },
  },
})
`

/**
 * A state with a timer at each depth: `top` everywhere, `mine` in `a`, `deep` and `other` in the two states inside
 * `a`, `side` in `b`. Every state is entered from `start` but `far`, which nothing read enters and where alone
 * `top` is armed. `what` is written in the state `at`, in a definition called `name`.
 */
const placed = (at: string, what: string, name: string): string => {
  const put = (path: string): string => (at === path ? `${what},` : '')
  return `
export const ${name} = defineNet<PlacedNet>().state<Placed, PlacedEvent, { GET: { args: {}; answer: number } }, { type: 'GO' }>()({
  initial: 'start',
  arms: ({ single }) => ({ top: single(${timer()}) }),
  ${put('')}
  states: {
    start: { on: { A: () => ({ at: 'a' }), X: () => ({ at: 'a.x' }), Y: () => ({ at: 'a.y' }), B: () => ({ at: 'b' }) } },
    a: { initial: 'x', arms: ({ single }) => ({ mine: single(${timer()}) }), ${put('a')} states: {
      x: { arms: ({ single }) => ({ deep: single(${timer()}) }), ${put('a.x')} },
      y: { arms: ({ single }) => ({ other: single(${timer()}) }) },
    } },
    b: { arms: ({ single }) => ({ side: single(${timer()}) }) },
    far: { initial: 'in', ${put('far')} states: { in: { on: { GO: (_, { arm }) => { arm('top') } } } } },
  },
})
`
}
const PLACED = `
import { imported } from './handlers.ts'
declare const flag: boolean
declare function ambient(): void
declare function anyName(): any
const anyTable: any = {}
const quiet = (): void => {}
const again = quiet
const GO = quiet
function declared(): void {}
const typedVoid: () => void = () => ({ at: 'far' })
const chosen = flag ? () => {} : () => ({ at: 'far' as const })
const heard = (_scope: unknown): undefined => undefined
const moreOptions = {} as { done: () => { at: 'far' } }
const buildLoads = (load: any) => ({ far: load({ work: async () => {} }) })
function hand(_: unknown): void {}
const wrapped = (load: any): any => load({ work: async () => {}, done: () => ({ at: 'far' }) })
const other = (..._: any[]): any => ({ work: async () => {}, done: () => ({ at: 'far' }) })
type PlacedNet = {
  here: { svc: { events: never; asks: { X: { args: {}; answer: void } } } }
  peers: {}
  views: { docs: { all: { rows: string } } }
}
type Placed = {
  states: {
    start: {}
    a: { states: { x: {}; y: {} } }
    b: {}
    far: { states: { in: {} } }
  }
}
type PlacedEvent = { type: 'GO' } | { type: 'A' } | { type: 'X' } | { type: 'Y' } | { type: 'B' }
`
const HANDLERS = { 'handlers.ts': 'export const imported = (): void => {}\n' }
/** What is written in a state, by what of it is unread: nothing, a timer it could arm, a state it could enter, both, or anything a state holds. */
const UNREAD = {
  nothing: [
    `on: { GO: () => {} }`,
    `on: { GO: (() => {}) }`,
    `on: { GO: function () {} }`,
    `on: { GO() {} }`,
    `on: { ['GO']: () => {} }`,
    `internal: { GO() {} }`,
    `answers: { GET: () => 1 }`,
    `run: (run) => run({ work: async () => {} })`,
    `run: (run) => run({ work: async () => {}, done() {} })`,
    `write: (write) => write({ work: async () => {}, done() {} })`,
    `holds: (hold) => ({ held: hold({ acquire: async () => 1, release: () => {}, acquired() {}, failed() {} }) })`,
    `entered: () => undefined`,
    `entered() { return undefined }`,
    `loads: (load) => ({ got: load({ work: async () => {}, done() {} }) })`,
    `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated: () => {} }) })`,
  ],
  arms: [
    `on: { GO: quiet }`,
    `on: { GO: again }`,
    `on: { GO }`,
    `on: { GO: declared }`,
    `on: { GO: imported }`,
    `on: { GO: (_, { arm }) => { hand(arm) } }`,
    `on: { GO: (_, scope) => { hand(scope) } }`,
    `on: { GO: (_, { arm }) => { arm(anyName()) } }`,
    `on: { GO: (_, { tell, raise, ...rest }) => { rest.arm('side') } }`,
    `internal: { GO: quiet }`,
    `entered: heard`,
    `run: (run) => run({ work: async () => {}, done: quiet })`,
  ],
  moves: [
    `on: { GO: (): any => undefined }`,
    `on: { GO: () => ({ at: anyName() }) }`,
    `on: { ['G' + 'O']: () => {} }`,
    `answers: { GET: () => answered(1, anyName()) }`,
    `run: (run) => run({ work: async () => {}, done: (): any => undefined })`,
  ],
  both: [
    `on: anyTable`,
    `internal: anyTable`,
    `answers: anyTable`,
    `on: { ...({} as Record<string, () => void>) }`,
    `on: { GO: flag ? () => {} : () => ({ at: 'far' as const }) }`,
    `entered: flag ? heard : heard`,
    `on: { GO: typedVoid }`,
    `on: { GO: chosen }`,
    `on: { GO: ambient }`,
    `run: (run) => run({ work: async () => {}, done: flag ? quiet : quiet })`,
    `loads: buildLoads`,
    `loads: (load) => ({ ...({} as {}) })`,
    `loads: (load) => ({ got: load({ work: async () => {}, ...moreOptions }) })`,
    `loads: (load) => ({ got: load({ work: async () => {}, [anyName()]: 1, done: () => {} }) })`,
    `loads: (load) => ({ got: load({ work: async () => {}, done: typedVoid }) })`,
    `loads: (load) => ({ got: load(moreOptions as never) })`,
    `loads: (load) => ({ [anyName()]: load({ work: async () => {}, done: () => {} }) })`,
    `loads: (load) => ({ got: wrapped(load) })`,
    `loads: () => ({ got: other({ work: async () => {}, done: () => {} }) })`,
    `loads: ({ ...helpers }: any) => ({ got: helpers({ work: async () => {}, done: () => {} }) })`,
    `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated: typedVoid }) })`,
  ],
  held: [`...({} as {})`, `[anyName()]: 1`, `get entered() { return () => undefined }`],
} as const

run([
  [
    'emits explicit uncertainty findings for dynamic targets, non-inline definitions, and uninspectable declarations',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-uncertain-'))
      try {
        const file = join(work, 'uncertain.ts')
        writeFileSync(
          file,
          `
import { defineNet, state } from '${door}'
type Net = {
  here: Record<string, { events: { type: 'PING' }; asks: { GET: { args: {}; answer: string } } }>
  peers: Record<string, { events: { type: 'LOG' } }>
  views: { docs: { all: { rows: string } } }
}
const netState = defineNet<Net>().state

type DynShape = { states: { a: {}; b: {}; c: {} } }
const nextTarget = (): string => 'b'
const dynSys = (): string => 'svc'
const dynPeer = (): string => 'audit'
const buildFollows = (follow: any) => ({ docs: follow({ feature: 'docs', view: 'all', updated: () => undefined }) })
const loadOpts = { done: () => undefined }
const extraLoads = {}
const subB = {}
const c = {}

export const dynamicState = netState<DynShape, { type: 'GO' }>()({
  initial: 'a',
  follows: buildFollows,
  loads: (load) => ({
    ...extraLoads,
    one: load(loadOpts as never),
  }),
  on: {
    GO: (_ev, scope) => {
      const target = dynSys()
      const peer = dynPeer()
      scope.tell(target, { type: 'PING' })
      scope.tell({ peer }, { type: 'LOG' })
      return { at: nextTarget() as 'a' | 'b' & string as string as any }
    },
  },
  states: {
    a: {},
    b: subB,
    c,
  },
})

type BuiltShape = { data: { n: number } }
const builtDef = { data: { n: 0 }, on: { INC: () => ({ data: { n: 1 } }) } }
export const nonInlineState = state<BuiltShape, { type: 'INC' }>()(builtDef)
`,
        )
        const all = analyseGraphs([file], { tsconfig })
        const graphs = all.get(file) ?? []
        strictEqual(graphs.length, 2, formatGraphs(graphs))

        const dyn = graphs[0]!
        const dynMessages = messages(dyn)
        ok(
          dynMessages.some((f) => f.includes('dynamic move target in GO')),
          dynMessages.join('; '),
        )
        ok(!dyn.stays.includes('GO'), `dynamic move should not be classified as stays: ${dyn.stays.join(', ')}`)
        ok(
          dynMessages.some((f) => f.includes('dynamic target in tell target')),
          dynMessages.join('; '),
        )
        ok(
          dynMessages.some((f) => f.includes('dynamic target in tell { peer }')),
          dynMessages.join('; '),
        )
        ok(
          dynMessages.some((f) => f.includes('could not statically read follows')),
          dynMessages.join('; '),
        )
        ok(
          dynMessages.some((f) => f.includes('spread in loads could not be statically read')),
          dynMessages.join('; '),
        )
        ok(
          dynMessages.some((f) => f.includes('could not statically read loads.one')),
          dynMessages.join('; '),
        )
        ok(
          dynMessages.some((f) => f.includes('could not statically read b')),
          dynMessages.join('; '),
        )
        ok(
          dynMessages.some((f) => f.includes('could not statically read c')),
          dynMessages.join('; '),
        )

        const nonInline = graphs[1]!
        strictEqual(nonInline.title, 'BuiltShape')
        // A definition held in a name is not read where it is written: each handler its type names is unknown.
        deepStrictEqual(nonInline.stays, [])
        deepStrictEqual(
          nonInline.unknown.map((each) => each.on),
          ['INC'],
        )
        strictEqual(nonInline.complete, false)
        const nonInlineMessages = messages(nonInline)
        ok(
          nonInlineMessages.some((f) => f.includes('definition is not an inline object literal')),
          nonInlineMessages.join('; '),
        )
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'a handler that cannot be read hides the timers its own state and the states around it declare, and no others',
    () => {
      const [found] = findingsIn(`
const quiet = (): void => {}
type Shape = {
  arms: { top: 'single' }
  states: {
    a: { arms: { side: 'single' } }
    ab: { arms: { mid: 'single' }; states: { sub: { arms: { own: 'single' }; states: { deep: { arms: { below: 'single' } }; rest: {} } }; other: { arms: { beside: 'single' } } } }
  }
}
export const branch = state<Shape, { type: 'GO' } | { type: 'A' } | { type: 'DEEP' } | { type: 'OTHER' }>()({
  initial: 'ab',
  arms: ({ single }) => ({ top: single(${timer()}) }),
  on: { A: () => ({ at: 'a' }), DEEP: () => ({ at: 'ab.sub.deep' }), OTHER: () => ({ at: 'ab.other' }) },
  states: {
    a: { arms: ({ single }) => ({ side: single(${timer()}) }) },
    ab: {
      initial: 'sub',
      arms: ({ single }) => ({ mid: single(${timer()}) }),
      states: {
        sub: {
          initial: 'rest',
          arms: ({ single }) => ({ own: single(${timer()}) }),
          on: { GO: quiet },
          states: { deep: { arms: ({ single }) => ({ below: single(${timer()}) }) }, rest: {} },
        },
        other: { arms: ({ single }) => ({ beside: single(${timer()}) }) },
      },
    },
  },
})
`)
      deepStrictEqual(found, [
        'nothing arms side in a',
        'nothing arms below in ab.sub.deep',
        'nothing arms beside in ab.other',
        'could not statically read which timers GO in ab.sub arms',
      ])
    },
  ],
  [
    'an arm of a name that is not known, and an arm handed elsewhere, hide as a handler that cannot be read does',
    () => {
      deepStrictEqual(findingsIn(twoBranches(`on: { GO: (_, { arm }) => { arm(anyName()) } }`)), [
        [
          'nothing arms side in b',
          'could not statically read arm in a: anyName() is any; give it a type that names the timer names',
        ],
      ])
      deepStrictEqual(findingsIn(twoBranches(`on: { GO: (_, { arm }) => { hand(arm) } }`)), [
        ['nothing arms side in b', 'could not statically read which timers a arms'],
      ])
      deepStrictEqual(findingsIn(twoBranches(`on: { GO: (_, scope) => { hand(scope) } }`)), [
        ['nothing arms side in b', 'could not statically read which timers a arms'],
      ])
      deepStrictEqual(findingsIn(twoBranches(`on: { GO: quiet }`)), [
        ['nothing arms side in b', 'could not statically read which timers GO in a arms'],
      ])
    },
  ],
  [
    'each kind of handler, written elsewhere, hides the timers of the state it is in once it can run',
    () => {
      deepStrictEqual(
        findingsIn(`
const quiet = (): void => {}
const heard = (_scope: unknown): undefined => undefined
export const byEntered = state<{ arms: { t: 'single' } }, never>()({ arms: ({ single }) => ({ t: single(${timer()}) }), entered: heard })
export const byLoadDone = state<{ arms: { t: 'single' } }, never>()({
  arms: ({ single }) => ({ t: single(${timer()}) }),
  loads: (load) => ({ got: load({ work: async () => {}, done: quiet }) }),
})
export const written = state<{ arms: { t: 'single' } }, never>()({ arms: ({ single }) => ({ t: single(${timer()}) }), entered: () => undefined })
// The expired of a timer runs once the timer is armed: written elsewhere, it hides nothing until then.
export const byExpired = state<{ arms: { t: 'single'; u: 'single' } }, { type: 'GO' }>()({ arms: ({ single }) => ({ t: single(({ after: 100, expired: (quiet) })), u: single(${timer()}) }), on: { GO: (_, { arm }) => { arm('t') } } })
export const byExpiredOption = state<{ arms: { t: 'single'; u: 'single' } }, { type: 'GO' }>()({ arms: ({ single }) => ({ t: single({ after: 100, expired: quiet }), u: single(${timer()}) }), on: { GO: (_, { arm }) => { arm('t') } } })
export const byExpiredUnarmed = state<{ arms: { t: 'single'; u: 'single' } }, never>()({ arms: ({ single }) => ({ t: single(({ after: 100, expired: (quiet) })), u: single(${timer()}) }) })
export const byExpiredOptionUnarmed = state<{ arms: { t: 'single'; u: 'single' } }, never>()({ arms: ({ single }) => ({ t: single({ after: 100, expired: quiet }), u: single(${timer()}) }) })
`),
        [
          ['could not statically read which timers entered arms'],
          ['could not statically read which timers got (done) arms'],
          ['nothing arms t'],
          ['could not statically read which timers t (expired) arms'],
          ['could not statically read which timers t (expired) arms'],
          ['nothing arms t', 'nothing arms u', 'could not statically read which timers t (expired) arms'],
          ['nothing arms t', 'nothing arms u', 'could not statically read which timers t (expired) arms'],
        ],
      )
    },
  ],
  // holds: graph.unread-is-said
  [
    'what is unread hides what it could do from where it is, and nothing else',
    () => {
      const [M, D, O, S] = [
        'nothing arms mine in a',
        'nothing arms deep in a.x',
        'nothing arms other in a.y',
        'nothing arms side in b',
      ]
      const far = 'far is never entered, so nothing enters far.in'
      const nothingHidden = ['far is never entered, so nothing arms top; nothing enters far.in', M, D, O, S]
      const expected: Record<keyof typeof UNREAD, Record<string, string[]>> = {
        nothing: { '': nothingHidden, a: nothingHidden, 'a.x': nothingHidden, far: nothingHidden },
        arms: { '': [far, M, D, O, S], a: [far, D, O, S], 'a.x': [far, O, S], far: nothingHidden },
        moves: { '': [M, D, O, S], a: [M, D, O, S], 'a.x': [M, D, O, S], far: nothingHidden },
        both: { '': [M, D, O, S], a: [D, O, S], 'a.x': [O, S], far: nothingHidden },
        held: { '': [], a: [S], 'a.x': [O, S], far: nothingHidden },
      }
      const cases = (Object.keys(UNREAD) as Array<keyof typeof UNREAD>).flatMap((kind) =>
        UNREAD[kind].flatMap((what) => Object.keys(expected[kind]).map((at) => ({ kind, what, at }))),
      )
      const found = findingsIn(
        PLACED + cases.map(({ at, what }, index) => placed(at, what, `placed${index}`)).join(''),
        HANDLERS,
      )
      strictEqual(found.length, cases.length)
      for (const [index, { kind, what, at }] of cases.entries())
        deepStrictEqual(dead(found[index]!), expected[kind][at], `${what} in ${at || 'the definition'}`)
    },
  ],
  [
    'states that are not written out hold anything from where they are, and a definition that is not holds anything',
    () => {
      const held = (inP: string, before = ''): string[] =>
        dead(
          findingsIn(`
${before}
type Shape = { arms: { top: 'single' }; states: { start: {}; p: { arms: { mine: 'single' }; states: { c: {}; d: {} } }; q: { arms: { side: 'single' } }; far: {} } }
export const held = state<Shape, { type: 'P' } | { type: 'C' } | { type: 'D' } | { type: 'Q' }>()({
  initial: 'start',
  arms: ({ single }) => ({ top: single(${timer()}) }),
  states: {
    start: { on: { P: () => ({ at: 'p' }), C: () => ({ at: 'p.c' }), D: () => ({ at: 'p.d' }), Q: () => ({ at: 'q' }) } },
    p: { initial: 'c', arms: ({ single }) => ({ mine: single(${timer()}) }), ${inP} },
    q: { arms: ({ single }) => ({ side: single(${timer()}) }) },
    far: { on: { P: (_, { arm }) => { arm('top') } } },
  },
})
`)[0]!,
        )
      const c = `c: { arms: { deep: ${timer()} } }`
      const d = `d: { arms: { other: ${timer()} } }`
      const [M, D, O, S] = [
        'nothing arms mine in p',
        'nothing arms deep in p.c',
        'nothing arms other in p.d',
        'nothing arms side in q',
      ]
      deepStrictEqual(held(`states: { ${c}, ${d} }`), ['far is never entered, so nothing arms top', M, D, O, S])
      // One state not written out holds what is in it and inside it, and what it could arm around it.
      deepStrictEqual(held(`states: { c: made, ${d} }`, `const made: any = {}`), [O, S])
      deepStrictEqual(held(`states: { c, ${d} }`, `const c: any = {}`), [O, S])
      // States not written out, or not all, hold every state inside the one they are in.
      deepStrictEqual(held(`states: made`, `const made: any = {}`), [S])
      // A spread of a const written out is read as written, whatever type it is given: this one holds no state.
      deepStrictEqual(held(`states: { ...made, ${d} }`, `const made: any = {}`), [
        'far is never entered, so nothing arms top',
        M,
        O,
        S,
      ])
      deepStrictEqual(held(`states: { ...made, ${d} }`, `declare const made: any`), [S])
      deepStrictEqual(held(`states: { [name]: {}, ${c}, ${d} }`, `declare const name: string`), [S])
      deepStrictEqual(held(`states: { get c(): any { return {} }, ${d} }`), [S])
      // What a declaration is made by is what its own table is handed, not what some function around it is.
      deepStrictEqual(
        dead(
          findingsIn(`
type Net = { here: { svc: { events: never; asks: { X: { args: {}; answer: void } } } }; peers: {}; views: {} }
type Two = { states: { live: {}; far: {} } }
export const build = (handed: any) => defineNet<Net>().state<Two, never>()({
  initial: 'live',
  states: { live: { loads: () => ({ got: handed({ work: async () => {}, done: () => {} }) }) }, far: {} },
})
export const read = defineNet<Net>().state<Two, never>()({
  initial: 'live',
  states: { live: { loads: (load) => ({ got: load({ work: async () => {}, done: () => {} }) }) }, far: {} },
})
`).flat(),
        ),
        ['far is never entered'],
      )
      const whole = findingsIn(`
type Shape = { states: { live: {}; dead: {} } }
const made = { initial: 'live', arms: { t: ${timer()} }, states: { live: {}, dead: {} } } as const
export const elsewhere = state<Shape, never>()(made as never)
`)[0]!
      deepStrictEqual(whole, [
        'definition is not an inline object literal; reaches, follows, loads, calls, and arms could not be scanned',
      ])
    },
  ],
  [
    'the expired of a timer that is not read does what it may once its timer is armed, and nothing before',
    () => {
      const expired = (written: string, armed: 't' | 'u' | 'v' | ''): string[] =>
        dead(
          findingsIn(`
declare const flag: boolean
const quiet = (): void => {}
const typedVoid: () => void = () => ({ at: 'far' })
const options = { after: 100, expired: quiet }
const optionsFar = { after: 100, expired: () => ({ at: 'far' as const }) }
declare const buildArms: { t: { after: number; expired: () => void }; v: { after: number; expired: () => void } }
const more = {} as {}
const other = (ms: number): any => ({ after: ms, expired: () => ({ at: 'far' }) })
type Shape = { arms: { u: 'single' }; states: { live: { arms: { t: 'single'; v: 'single' } }; beside: { arms: { side: 'single' } }; far: {} } }
export const timed = state<Shape, { type: 'GO' } | { type: 'NEXT' }>()({
  initial: 'live',
  arms: ({ single }) => ({ u: single(${timer()}) }),
  states: {
    live: { arms: ${written}, on: { GO: (_, { arm }) => { ${armed && `arm('${armed}')`} }, NEXT: () => ({ at: 'beside' }) } },
    beside: { arms: ({ single }) => ({ side: single(${timer()}) }) },
    far: {},
  },
})
`)[0]!,
        )
      const [U, T, V, S] = [
        'nothing arms u',
        'nothing arms t in live',
        'nothing arms v in live',
        'nothing arms side in beside',
      ]
      const far = 'far is never entered'
      const table = (t: string): string => `({ single }) => ({ t: single(${t}), v: single(${timer()}) })`
      const each: Array<[string, string[]]> = [
        // Written here, it is read: it arms nothing and goes nowhere.
        [table(`{ after: 100, expired: () => {} }`), [far, U, V, S]],
        // The name of a function leaves what it arms unread: the timers of its state and the states around it.
        [table(`({ after: 100, expired: (quiet) })`), [far, S]],
        [table(`{ after: 100, expired: quiet }`), [far, S]],
        [table(`{ expired: quiet }`), [far, S]],
        // What may be either of two, or says less than it does, leaves where it goes unread too.
        [table(`{ after: 100, expired: flag ? quiet : quiet }`), [S]],
        [table(`{ after: 100, expired: typedVoid }`), [S]],
        [table(`{ after: 100, ...more }`), [S]],
        [table(`{ after: 100, [String(flag)]: 1 }`), [S]],
        [table(`options`), [S]],
        [table(`flag ? ${timer()} : ${timer(200)}`), [S]],
        // One made by anything but an object written out holds what that made of it.
        [table(`other(100)`), [S]],
      ]
      for (const [written, armed] of each) {
        deepStrictEqual(expired(written, 't'), armed, written)
        deepStrictEqual(expired(written, ''), [far, U, T, V, S], written)
      }
      // Options written elsewhere are read by their type for where the expired goes, and it goes there once armed.
      deepStrictEqual(expired(table(`optionsFar`), 't'), [S])
      deepStrictEqual(expired(table(`optionsFar`), ''), [U, 'nothing arms t in live, so nothing enters far', V, S])
      // What is written in an entry that is not read is its timer's expired: a timer armed only there is armed once that one is.
      const armsV = table(`flag ? { after: 100, expired: ({ arm }) => { arm('v') } } : ${timer(200)}`)
      deepStrictEqual(expired(armsV, ''), [far, U, 'nothing arms t in live, so nothing arms v in live', S])
      deepStrictEqual(expired(armsV, 't'), [S])
      // One entry that is not read leaves the expired of the others in its table as they are written.
      deepStrictEqual(expired(table(`flag ? ${timer()} : ${timer(200)}`), 'v'), [far, U, T, S])
      // A table of timers that is not written out, or not all: the expired of each timer there is unread, armed or not.
      for (const written of [
        `buildArms`,
        `({ single }) => ({ ...more, t: single(${timer()}), v: single(${timer()}) })`,
        `({ single }) => ({ [String(flag)]: single(${timer()}), t: single(${timer()}), v: single(${timer()}) })`,
      ]) {
        deepStrictEqual(expired(written, 't'), [S], written)
        deepStrictEqual(expired(written, ''), [far, U, T, V, S], written)
        // And of no timer another state declares, whose expired is read where it is written.
        deepStrictEqual(expired(written, 'u'), [far, T, V, S], written)
      }
    },
  ],
  [
    'what cannot be read in a state never entered hides nothing, and a timer declared there is said by the state alone',
    () => {
      deepStrictEqual(findingsIn(twoBranches('', `GO: () => {}`, `on: { GO: quiet }`)), [
        [
          'nothing takes NEXT',
          'b is never entered',
          'nothing arms top',
          'nothing arms mine in a',
          'could not statically read which timers GO in b arms',
        ],
      ])
    },
  ],
  [
    'who is told, when it is not known, hides no timer',
    () => {
      deepStrictEqual(
        findingsIn(twoBranches(`on: { GO: (_, { tell, arm }) => { tell(anyName(), { type: 'PING' }); arm('mine') } }`)),
        [['nothing arms top', 'nothing arms side in b', 'dynamic target in tell anyName()']],
      )
    },
  ],
  [
    'a move to a state that is not known may enter any state, and arms nothing',
    () => {
      // `b` is entered by nothing that is read, and `top` is armed only there.
      const armedInB = `on: { GO: (_, { arm }) => { arm('top') } }`
      deepStrictEqual(findingsIn(twoBranches('', `NEXT: () => ({ at: anyName() })`, armedInB)), [
        [
          'nothing arms mine in a',
          'nothing arms side in b',
          'could not statically read moves of NEXT: anyName() is any; give it a type that names the state names',
          'b may be entered by NEXT, which could not be read',
        ],
      ])
      deepStrictEqual(findingsIn(twoBranches('', `NEXT: () => {}`, armedInB)), [
        ['b is never entered, so nothing arms top', 'nothing arms mine in a'],
      ])
    },
  ],
  [
    'a way into a state that could not be read leaves the state, and what is armed in it, unreported',
    () => {
      deepStrictEqual(findingsIn(entryFrom(`on: { GO: quiet }`)), [
        ['box.dead is never entered, so nothing arms keep in box'],
      ])
      // An overloaded function is read by the body it is written with, which returns nothing.
      deepStrictEqual(findingsIn(entryFrom(`on: { GO: twice }`)), [
        ['box.dead is never entered, so nothing arms keep in box'],
      ])
      // A handler that returns anything, one that is not one function, one that is one of two, a table of handlers
      // that is not written out, and what a read hears when its options are spread in: each may enter it, unread,
      // leaving the dead state unreported while honestly marking the graph incomplete with an uncertainty finding.
      const unread = (inOther: string): void => {
        const g = graphsIn(entryFrom(inOther))[0]!
        deepStrictEqual(dead(messages(g)), [], inOther)
        strictEqual(g.complete, false, inOther)
        ok(g.findings.length > 0, inOther)
      }
      unread(`on: { GO: (): any => undefined }`)
      unread(`on: { GO: anyHandler }`)
      unread(`on: { GO: Math.random() > 0.5 ? () => {} : () => ({ at: 'box.dead' as const }) }`)
      unread(`on: anyHandler`)
      unread(`on: { ...({} as Record<string, () => { at: 'box.dead' }>) }`)
      unread(`on: { ['G' + 'O']: () => ({ at: 'box.dead' as const }) }`)
      unread(`internal: anyHandler`)
      unread(`on: { GO: either }`)
      unread(
        `loads: (load: any) => ({ far: load({ work: async () => {}, ...({} as { done: () => { at: 'box.dead' } }) }) })`,
      )
      const startsAt = (initial: string): StateGraph =>
        graphsIn(`
declare const either: 'live' | 'dead'
declare const some: any
type Shape = { arms: { one: 'single'; two: 'single' }; states: { live: {}; dead: {} } }
export const begins = state<Shape, { type: 'GO' }>()({
  initial: ${initial},
  arms: ({ single }) => ({ one: single(${timer()}), two: single(${timer()}) }),
  states: {
    live: { on: { GO: (_, { arm }) => { arm('one') } } },
    dead: { on: { GO: (_, { arm }) => { arm('two') } } },
  },
})
`)[0]!
      deepStrictEqual(messages(startsAt(`'live'`)), ['dead is never entered, so nothing arms two'])
      strictEqual(startsAt(`'live'`).complete, true)
      deepStrictEqual(messages(startsAt('either')), [])
      // A `const` only declared is what its type says, and is read as that.
      strictEqual(startsAt('either').complete, true)
      const dynamicInit = startsAt('some')
      deepStrictEqual(dead(messages(dynamicInit)), [])
      strictEqual(dynamicInit.complete, false)
      deepStrictEqual(messages(dynamicInit), [
        'could not statically read initial: some is any; give it a type that names the state names',
      ])
    },
  ],
  [
    'a definition half written is read to an end, and a handler with no body yet is not read',
    () => {
      // `dead` is entered by nothing that is read, and `t` armed by nothing but what is written in `live`.
      const half = (top: string, inLive = ''): string[] =>
        dead(
          findingsIn(`
type Net = { here: { svc: { events: never; asks: { X: { args: {}; answer: void; progress: number } } } }; peers: {}; views: { docs: { all: { rows: string } } } }
type Shape = { data: { n: number }; states: { live: {}; dead: {} } }
export const half = defineNet<Net>().state<Shape, { type: 'GO' }, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'live', ${top}
  states: { live: { ${inLive} }, dead: {} },
})
`)[0]!,
        )
      const [unentered, unarmed] = ['dead is never entered', 'nothing arms t']
      const t = `arms: { t: ${timer()} },`
      deepStrictEqual(half(t), [unentered, unarmed])
      // A handler declared and not yet written may come to arm any timer and go anywhere.
      for (const top of [
        `on: { GO(): void; },`,
        `internal: { GO(): void; },`,
        `answers: { GET(): number; },`,
        `run: (run) => run({ work: async () => {}, done(): void; }),`,
        `write: (write) => write({ work: async () => {}, done(): void; }),`,
        `holds: (hold) => ({ held: hold({ acquire: async () => 1, release: () => {}, acquired(): void; }) }),`,
        `loads: (load) => ({ got: load({ work: async () => {}, done(): void; }) }),`,
        `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated(): void; }) }),`,
        `entered(): undefined;,`,
      ])
        deepStrictEqual(half(`${t} ${top}`), [], top)
      // And the `expired` of a timer does so once the timer is armed, as one that is written does what it is written to.
      const armed = `on: { GO: (_, { arm }) => { arm('t') } }`
      deepStrictEqual(half(`arms: { t: { after: 100, expired(): void; } },`), [unentered, unarmed])
      deepStrictEqual(half(`arms: { t: { after: 100, expired(): void; } },`, armed), [])
      deepStrictEqual(half(`arms: { t: { after: 100, expired() {} } },`, armed), [unentered])
      // What is left out where code is half written is read as far as it goes.
      for (const top of [
        `on: { GO: () => },`,
        `on: { GO: },`,
        `on: ,`,
        `on: { GO: function },`,
        `arms: { t: },`,
        `arms: { t: { after: } },`,
        `arms: function,`,
        `loads: (load) => ({ got: load() }),`,
        `run: (run) => run(),`,
        `holds: (hold) => ({ held: hold() }),`,
        `on: { GO: (_, { arm, tell, child }) => { arm(); tell(); tell(child()) } },`,
      ]) {
        ok(Array.isArray(half(top)), top)
      }
      // The definition the crash was first seen in, as it is written and as one said to be anything, which is not read at all.
      const first = (said: string): string[][] =>
        findingsIn(
          `export const first = state<{ data: { n: number } }, { type: 'GO' }>()({ data: { n: 0 }, on: { GO(): { data: { n: number } }; } }${said})`,
        )
      deepStrictEqual(first(''), [['could not statically read GO']])
      deepStrictEqual(first(' as never'), [
        [
          'nothing takes GO',
          'definition is not an inline object literal; reaches, follows, loads, calls, and arms could not be scanned',
        ],
      ])
      // A promise that is no promise of anything is read as what it is.
      deepStrictEqual(
        findingsIn(`
class Promise { at = 'x' }
export const own = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({ initial: 'a', on: { GO: (): Promise => new Promise() }, states: { a: {}, b: {} } })
`),
        [
          [
            'could not statically read moves of GO: the at of new Promise() is string; annotate the return of Promise with the state names',
            'b may be entered by GO, which could not be read',
          ],
        ],
      )
      // A shape that holds itself is read once, and one that never comes to an end is read so far and no further.
      const [itself] = graphsIn(`
type Within = { states: { a: Within } }
export const itself = state<Within, never>()({ states: { a: {} } })
`)
      deepStrictEqual(itself!.states, ['a'])
      const [endless] = graphsIn(`
type Deeper<T> = { states: { a: Deeper<T[]> } }
export const endless = state<Deeper<1>, never>()({ states: { a: {} } })
`)
      strictEqual(endless!.states.length, 64)
      const [held] = graphsIn(`
type Deeper<T> = { states: { a: Deeper<T[]> } }
type Within = { states: { a: Within } }
declare const deeper: Deeper<1>
declare const within: Within
export const endless = state<Deeper<1>, never>()(deeper)
export const itself = state<Within, never>()(within)
`)
      strictEqual(held!.states.length, 64)
    },
  ],
  [
    'undefined written where a handler or a table goes is nothing written there',
    () => {
      // `dead` is entered by nothing, `t` is armed in `live` and `u` only in `dead`.
      const nothing = (top: string, expired = ', expired: () => {}'): string[] =>
        findingsIn(`
declare const flag: boolean
const quiet = (): void => {}
const absent = undefined
type Net = { here: { svc: { events: never; asks: { X: { args: {}; answer: void; progress: number } } } }; peers: {}; views: { docs: { all: { rows: string } } } }
type Shape = { arms: { t: 'single'; u: 'single' }; data: { n: number }; states: { live: { arms: { v: 'single' } }; dead: {} } }
export const nothing = defineNet<Net>().state<Shape, { type: 'GO' } | { type: 'ARM' }, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'live',
  arms: ({ single }) => ({ t: single({ after: 100${expired} }), u: single(${timer()}) }),
  ${top}
  states: { live: { arms: ({ single }) => ({ v: single(${timer()}) }), on: { ARM: (_, { arm }) => { arm('t'); arm('v') } } }, dead: { on: { ARM: (_, { arm }) => { arm('u') } } } },
})
`)[0]!.filter((finding) => !finding.startsWith('nothing takes '))
      const found = ['dead is never entered, so nothing arms u']
      deepStrictEqual(nothing(''), found)
      for (const expired of [
        `, expired: undefined`,
        `, expired: void 0`,
        `, expired: (undefined)`,
        `, expired: absent`,
      ])
        deepStrictEqual(nothing('', expired), found, expired)
      for (const top of [
        `on: { GO: undefined },`,
        `internal: { GO: undefined },`,
        `answers: { GET: undefined },`,
        `on: undefined,`,
        `internal: undefined,`,
        `answers: (undefined),`,
        `run: undefined,`,
        `write: undefined,`,
        `holds: undefined,`,
        `entered: undefined,`,
        `run: (run) => run({ work: async () => {}, done: () => {}, progress: undefined }),`,
        `run: (run) => run({ work: async () => {}, done: undefined }),`,
        `holds: (hold) => ({ held: hold({ acquire: async () => 1, release: () => {}, acquired: undefined, failed: undefined }) }),`,
        `loads: (load) => ({ got: load({ work: async () => {}, done: () => {}, progress: undefined }) }),`,
        `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated: undefined }) }),`,
        `loads: undefined,`,
        `follows: void 0,`,
      ])
        deepStrictEqual(nothing(top), found, top)
      // What only may be `undefined` may be a handler too, and is not read.
      deepStrictEqual(nothing(`on: { GO: flag ? undefined : quiet },`), [
        'could not statically read GO',
        'dead may be entered by GO, which could not be read',
      ])
      deepStrictEqual(nothing(`on: flag ? undefined : { GO: quiet },`), [
        'could not statically read on',
        'dead may be entered by on, which could not be read',
      ])
      // A table of timers and the states inside, written so, hold nothing: no timer is hidden, and no note made.
      const tables = (
        inLive: string,
        states = `states: { live: { ${inLive} on: { ARM: (_, { arm }) => { arm('v') } } }, dead: { on: { ARM: (_, { arm }) => { arm('t') } } } }`,
      ): string[] =>
        findingsIn(`
type Shape = { arms: { t: 'single' }; states: { live: {}; dead: {} } }
export const tables = state<Shape, { type: 'ARM' }>()({ initial: 'live', arms: ({ single }) => ({ t: single(${timer(1)}) }), ${states} })
`)[0]!
      deepStrictEqual(tables(`arms: { v: ${timer(1)} },`), ['dead is never entered, so nothing arms t'])
      deepStrictEqual(tables(`arms: undefined,`), ['dead is never entered, so nothing arms t'])
      deepStrictEqual(tables('', `states: undefined`), ['nothing takes ARM', 'dead is never entered', 'nothing arms t'])
    },
  ],
  [
    "what is written among timers and is no one timer's entry runs once one of them is armed, and not before",
    () => {
      // `v` is armed only by what is written in the table of `live`, which is not read as the entry of one timer.
      const among = (written: string, armed: 't' | ''): string[] =>
        dead(
          findingsIn(`
declare const flag: boolean
type Shape = { arms: { u: 'single' }; states: { live: { arms: { t: 'single'; v: 'single' } }; beside: { arms: { side: 'single' } }; far: {} } }
export const timed = state<Shape, { type: 'GO' } | { type: 'NEXT' }>()({
  initial: 'live',
  arms: ({ single }) => ({ u: single(${timer()}) }),
  states: {
    live: { ${written}, on: { GO: (_, { arm }) => { ${armed && `arm('${armed}')`} }, NEXT: () => ({ at: 'beside' }) } },
    beside: { arms: ({ single }) => ({ side: single(${timer()}) }) },
    far: {},
  },
})
`)[0]!,
        )
      const [U, T, V, S, far] = [
        'nothing arms u',
        'nothing arms t in live',
        'nothing arms v in live',
        'nothing arms side in beside',
        'far is never entered',
      ]
      const armsV = `{ after: 100, expired: ({ arm }) => { arm('v') } }`
      for (const written of [
        `arms: flag ? { t: ${armsV}, v: ${timer()} } : { t: ${timer()}, v: ${timer()} }`,
        `arms: { [String(flag)]: ${armsV}, t: ${timer()}, v: ${timer()} }`,
      ]) {
        deepStrictEqual(among(written, ''), [far, U, T, V, S], written)
        // Once one is armed, each `expired` there is unread, and may arm the rest and go anywhere.
        deepStrictEqual(among(written, 't'), [S], written)
      }
      // Where the entry is read, what it arms is said by its timer.
      deepStrictEqual(among(`arms: { t: ${armsV}, v: ${timer()} }`, ''), [
        far,
        U,
        'nothing arms t in live, so nothing arms v in live',
        S,
      ])
    },
  ],
  [
    'a handler whose moves are not known is not said to change data only, and each function a handler may be is listed',
    () => {
      const listed = (top: string): StateGraph =>
        graphsIn(`
declare const flag: boolean
declare const anyValue: any
declare function ambient(): void
const anyHandler: any = () => {}
const typedVoid: () => void = () => ({ at: 'dead' })
const goes = () => ({ at: 'dead' as const })
const stays = () => ({ at: 'live' as const })
type Net = { here: { svc: { events: never; asks: { X: { args: {}; answer: void; progress: number } } } }; peers: {}; views: { docs: { all: { rows: string } } } }
type Shape = { data: { n: number }; states: { live: {}; dead: {} } }
export const listed = defineNet<Net>().state<Shape, { type: 'GO' } | { type: 'B' }, {}, { type: 'IN' }>()({
  data: { n: 0 }, initial: 'live',
  ${top},
  states: { live: {}, dead: {} },
})
`)[0]!
      // One that returns anything, or is written so that where it goes is unread, may go anywhere.
      for (const handler of [
        `(): any => undefined`,
        `(): any => anyValue`,
        `anyHandler`,
        `typedVoid`,
        `flag ? () => {} : () => {}`,
        `ambient`,
      ]) {
        deepStrictEqual(listed(`on: { GO: ${handler}, B: () => {} }`).stays, ['B'], handler)
      }
      deepStrictEqual(listed(`internal: { IN: typedVoid }`).stays, [])
      deepStrictEqual(listed(`internal: { IN: () => {} }`).stays, ['IN'])
      deepStrictEqual(listed(`run: (run) => run({ work: async () => {}, done: (): any => undefined })`).stays, [])
      deepStrictEqual(listed(`run: (run) => run({ work: async () => {}, done: () => {} })`).stays, ['run (done)'])
      // What work, a read and a view hear with, where it may be `undefined` or either of two functions.
      for (const [text, on, beside] of [
        [
          `run: (run) => run({ work: async () => {}, done: () => {}, progress: flag ? goes : undefined })`,
          'run (progress)',
          ['run (done)'],
        ],
        [`write: (write) => write({ work: async () => {}, done: flag ? goes : undefined })`, 'write (done)', []],
        [
          `loads: (load) => ({ got: load({ work: async () => {}, done: () => {}, progress: flag ? goes : undefined }) })`,
          'got (progress)',
          ['got (done)'],
        ],
        [
          `follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated: flag ? goes : undefined }) })`,
          'docs (updated)',
          [],
        ],
        [
          `holds: (hold) => ({ held: hold({ acquire: async () => 1, release: () => {}, failed: flag ? goes : undefined }) })`,
          'held (failed)',
          [],
        ],
      ] as const) {
        const graph = listed(text)
        deepStrictEqual(graph.moves, [{ from: 'anywhere', on, to: ['dead'] }], text)
        deepStrictEqual(graph.stays, beside, text)
      }
      deepStrictEqual(
        listed(`loads: (load) => ({ got: load({ work: async () => {}, done: flag ? goes : stays }) })`).moves,
        [{ from: 'anywhere', on: 'got (done)', to: ['dead', 'live'] }],
      )
      // A timer is one timer, or one for each key, as its `each` says.
      const { text: printed } = listed(
        `arms: { t: { after: 100, each: true, expired: () => {} }, s: ${timer()} }, on: { GO: (_, { arm }) => { arm('t'); arm('s') } }`,
      )
      deepStrictEqual(
        printed
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.startsWith('arms ')),
        ['arms t: 100ms, each', 'arms s: 100ms, single'],
      )
    },
  ],
  // holds: graph.unread-is-said
  [
    'unread handlers print as -> ? with complete: false and an uncertainty finding instead of vanishing silently',
    () => {
      const anyGraph = graphsIn(`
declare const anyNext: () => any
type Shape = { states: { idle: {}; done: {}; never: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { GO: () => anyNext() } }, done: {}, never: {} },
})`)[0]!
      strictEqual(anyGraph.complete, false)
      deepStrictEqual(anyGraph.unknown, [{ from: 'idle', on: 'GO' }])
      ok(anyGraph.text.split('\n').includes('    on GO → ?'), anyGraph.text)
      deepStrictEqual(messages(anyGraph), [
        'could not statically read moves of GO in idle: anyNext() is any; give it a type that names the state names it moves to',
        'done may be entered by GO in idle, which could not be read',
        'never may be entered by GO in idle, which could not be read',
      ])
      deepStrictEqual(
        anyGraph.findings.map((f) => f.kind),
        ['uncertain', 'uncertain', 'uncertain'],
      )

      const mixed = graphsIn(`
declare const flag: boolean
declare const ext: { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { idle: {}; done: {}; never: {} } }
export const s = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { on: { GO: () => (flag ? { at: 'done' } : ext) } }, done: {}, never: {} },
})`)[0]!
      // A value declared elsewhere is what its type says: this one changes data only.
      strictEqual(mixed.complete, true)
      deepStrictEqual(mixed.unknown, [])
      ok(mixed.text.split('\n').includes('    on GO → done'), mixed.text)
      deepStrictEqual(messages(mixed), ['never is never entered'])
    },
  ],
  [
    'a call is what its declared type says, and strict mode does not rely on a type declared without a value (an ambient port or function)',
    () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
interface Port { bump(): Data }
declare const port: Port
declare function ambientBump(): Data
type Shape = { data: { n: number }; states: { idle: {}; done: {} } }
export function make(fn: () => Data) {
  return state<Shape, { type: 'PARAM' } | { type: 'IFACE' } | { type: 'AMBIENT' }>()({
    data: { n: 0 }, initial: 'idle',
    states: {
      idle: { on: { PARAM: () => fn(), IFACE: () => port.bump(), AMBIENT: () => ambientBump() } },
      done: {},
    },
  })
}`
      // What a call returns is what its type says, and none of these says it moves.
      const normal = graphsIn(source)[0]!
      strictEqual(normal.complete, true)
      deepStrictEqual(normal.unknown, [])
      deepStrictEqual(dead(messages(normal)), ['done is never entered'])

      // Strictly, a type declared without a value TypeScript checked it against is not relied on: a parameter's is
      // checked at each call, and what is only declared is not.
      const strictGraph = strictGraphsIn(source)[0]!
      strictEqual(strictGraph.complete, false)
      deepStrictEqual(strictGraph.unknown, [
        { from: 'idle', on: 'IFACE' },
        { from: 'idle', on: 'AMBIENT' },
      ])
      deepStrictEqual(dead(messages(strictGraph)), [])
      ok(strictGraph.findings.every((f) => f.kind === 'uncertain'))
      ok(messages(strictGraph).some((m) => m.includes('port.bump() is read off a type declared without a value')))
      ok(messages(strictGraph).some((m) => m.includes('ambientBump() is read off a type declared without a value')))
    },
  ],
  [
    'timer-less graphs stay complete with named handlers and scope passing, while timed graphs report scope escape',
    () => {
      const [timerless, timed] = graphsIn(`
const go = () => ({ at: 'done' as const })
const doWork = (_: unknown) => {}
type PlainShape = { states: { idle: {}; done: {} } }
export const plain = state<PlainShape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { GO: go }, run: (run) => run({ work: async () => {}, done: (_o, s) => doWork(s) }) }, done: {} },
})
type TimedShape = { arms: { t: 'single' }; states: { idle: {}; done: {} } }
export const withTimer = state<TimedShape, { type: 'GO' }>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(50)}) }),
  states: { idle: { on: { GO: () => ({ at: 'done' }) }, run: (run) => run({ work: async () => {}, done: (_o, s) => doWork(s) }) }, done: {} },
})`)
      strictEqual(timerless!.complete, true)
      deepStrictEqual(timerless!.findings, [])
      strictEqual(timed!.complete, false)
      deepStrictEqual(messages(timed!), ['could not statically read which timers idle arms'])
    },
  ],
  [
    'answers returning any and non-literal arm options report uncertainty without silent incompleteness',
    () => {
      const [ansAny, armOpts, armOptsExpired] = graphsIn(`
type AnsShape = { states: { idle: {}; done: {} } }
export const ansAny = state<AnsShape, never, { GET: { args: {}; answer: number } }>()({
  initial: 'idle',
  states: { idle: { answers: { GET: (): any => 1 } }, done: {} },
})
const opts = { after: 100 }
export const armOpts = state<{ arms: { t: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ t: single(opts) }),
  on: { GO: (_, { arm }) => { arm('t') } },
})
const optsWithExpired = { after: 100, expired: () => {} }
export const armOptsExpired = state<{ arms: { t: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ t: single(optsWithExpired) }),
  on: { GO: (_, { arm }) => { arm('t') } },
})`)
      strictEqual(ansAny!.complete, false)
      deepStrictEqual(ansAny!.unknown, [{ from: 'idle', on: 'GET (answering)' }])
      deepStrictEqual(messages(ansAny!), [
        'could not statically read moves of GET (answering) in idle (returns any)',
        'done may be entered by GET (answering) in idle, which could not be read',
      ])
      strictEqual(armOpts!.complete, false)
      deepStrictEqual(messages(armOpts!), ['could not statically read arms.t'])
      strictEqual(armOptsExpired!.complete, false)
      deepStrictEqual(armOptsExpired!.stays, ['GO'])
      deepStrictEqual(armOptsExpired!.unknown, [{ from: 'anywhere', on: 't (expired)' }])
      deepStrictEqual(messages(armOptsExpired!), ['could not statically read arms.t'])
    },
  ],
  // holds: graph.unread-is-said
  [
    'an arms entry no helper the builder is handed makes, or one made from a spread, is not read',
    () => {
      const [wrapped, spread] = graphsIn(`
const wrap = <T,>(made: T): T => made
type Shape = { arms: { t: 'single' }; states: { a: {}; b: {} } }
export const wrapped = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: wrap(single({ after: 5, expired: () => ({ at: 'b' }) })) }),
  on: { GO: (_, { arm }) => { arm('t') } },
  states: { a: {}, b: {} },
})
export const spread = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single(...([{ after: 5, expired: () => ({ at: 'b' as const }) }] as const)) }),
  on: { GO: (_, { arm }) => { arm('t') } },
  states: { a: {}, b: {} },
})`)
      for (const graph of [wrapped!, spread!]) {
        deepStrictEqual(graph.arms, [])
        deepStrictEqual(graph.unreadArms, [{ name: 't', in: '' }])
        deepStrictEqual(graph.unknown, [{ from: 'anywhere', on: 't (expired)' }])
        deepStrictEqual(messages(graph), [
          'could not statically read arms.t',
          'b may be entered by t (expired), which could not be read',
        ])
      }
    },
  ],
  // holds: graph.unread-is-said
  [
    'a call that could not be read, or called by a name that could not be, may be called, and what it does may happen',
    () => {
      const [byAny, escaped, unreadEntry, unreadTable] = graphsIn(`
declare const anyName: any
type Two = { calls: { a: 'single'; b: 'single' }; states: { idle: {}; gotA: {}; gotB: {} } }
export const byAny = state<Two, { type: 'GO' }>()({
  initial: 'idle',
  calls: ({ single }) => ({
    a: single({ work: async () => 1, done: () => ({ at: 'gotA' }) }),
    b: single({ work: async () => 1, done: () => ({ at: 'gotB' }) }),
  }),
  on: { GO: (_, { call }) => { call(anyName, undefined as never) } },
  states: { idle: {}, gotA: {}, gotB: {} },
})
const callFor = (scope: { call: (name: 'a') => void }) => scope.call('a')
export const escaped = state<Two, { type: 'GO' }>()({
  initial: 'idle',
  calls: ({ single }) => ({
    a: single({ work: async () => 1, done: () => ({ at: 'gotA' }) }),
    b: single({ work: async () => 1, done: () => ({ at: 'gotB' }) }),
  }),
  on: { GO: (_, { call }) => { callFor({ call }) } },
  states: { idle: {}, gotA: {}, gotB: {} },
})
const entry = { work: async () => 1, done: () => ({ at: 'gotA' as const }) }
export const unreadEntry = state<Two, { type: 'GO' }>()({
  initial: 'idle',
  calls: ({ single }) => ({
    a: single(entry),
    b: single({ work: async () => 1, done: () => ({ at: 'gotB' }) }),
  }),
  on: { GO: (_, { call }) => { call('a') } },
  states: { idle: {}, gotA: {}, gotB: {} },
})
declare const table: any
export const unreadTable = state<Two, { type: 'GO' }>()({
  initial: 'idle',
  calls: table,
  on: { GO: (_, { call }) => { call('a') } },
  states: { idle: {}, gotA: {}, gotB: {} },
})`)
      // Called by a name that could not be read, each call it declares may be called.
      deepStrictEqual(dead(messages(byAny!)), [])
      deepStrictEqual(messages(byAny!), [
        'could not statically read call: anyName is any; give it a type that names the call names',
      ])
      deepStrictEqual(byAny!.calls, ['a: work, single', 'b: work, single'])
      strictEqual(byAny!.complete, false)
      deepStrictEqual(messages(escaped!), ['could not statically read which calls this state calls'])
      deepStrictEqual(escaped!.calls, ['a: work, single', 'b: work, single'])
      strictEqual(escaped!.complete, false)
      // A call whose entry could not be read is not listed; what its done may do is said.
      deepStrictEqual(unreadEntry!.calls, ['b: work, single'])
      deepStrictEqual(unreadEntry!.unknown, [
        { from: 'anywhere', on: 'a (done)' },
        { from: 'anywhere', on: 'a (progress)' },
      ])
      deepStrictEqual(messages(unreadEntry!), [
        'could not statically read calls.a',
        'gotA may be entered by calls.a, which could not be read',
      ])
      // A table that could not be read may declare any call, each doing anything.
      deepStrictEqual(messages(unreadTable!), [
        'could not statically read calls',
        'gotA may be entered by calls, which could not be read',
        'gotB may be entered by calls, which could not be read',
      ])
    },
  ],
  // holds: graph.unread-is-said
  [
    'a state that could not be read may call any call declared around it, and states it holds any declared in them',
    () => {
      const [hiddenAround, hiddenWithin] = graphsIn(`
const made: any = {}
declare const anyParts: any
type Hidden = { calls: { x: 'single' }; states: { a: {}; p: { initial: 'q'; states: { q: { calls: { y: 'single' } } } } } }
export const hiddenAround = state<Hidden, never>()({
  initial: 'a',
  calls: ({ single }) => ({ x: single({ work: async () => 1 }) }),
  states: { a: made, p: { initial: 'q', states: made } },
})
type Within = { states: { p: { initial: 'q'; states: { q: { calls: { y: 'single' } } } } } }
export const hiddenWithin = state<Within, never>()({
  initial: 'p',
  states: {
    p: {
      ...anyParts,
      initial: 'q',
      states: { q: { calls: ({ single }) => ({ y: single({ work: async () => 1 }) }) } },
    },
  },
})`)
      deepStrictEqual(dead(messages(hiddenAround!)), [])
      deepStrictEqual(messages(hiddenAround!), [
        'could not statically read a',
        'could not statically read states in p',
        'p may be entered by a, which could not be read',
      ])
      deepStrictEqual(hiddenAround!.calls, ['x: work, single'])
      // What is spread into a state may hold the states inside it, with handlers that call what they declare; a type
      // of `any` spread into it names none of them, so what is written declares each.
      deepStrictEqual(dead(messages(hiddenWithin!)), [])
      deepStrictEqual(hiddenWithin!.calls, ['y in p.q: work, single'])
      strictEqual(hiddenWithin!.complete, false)
    },
  ],
  [
    'arms and loads deduplicate dynamic move targets and distinguish computed properties from spreads',
    () => {
      const [armDyn, loadDyn, computed] = graphsIn(`
declare const k: string
type Net = { here: { svc: { events: never; asks: { X: { args: {}; answer: void } } } }; peers: {}; views: {} }
type Shape = { arms: { t: 'single' }; states: { a: {}; b: {} } }
export const armDyn = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 50, expired: (): { at?: string } => ({}) as never }) }),
  on: { GO: (_, { arm }) => { arm('t') } },
  states: { a: {}, b: {} },
})
export const loadDyn = defineNet<Net>().state<{ states: { a: {}; b: {} } }, never>()({
  initial: 'a',
  loads: (load) => ({ got: load({ work: async () => {}, done: (): { at?: string } => ({}) as never }) }),
  states: { a: {}, b: {} },
})
export const computed = defineNet<Net>().state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ after: 50, [k]: 1 }) }),
  loads: (load) => ({ got: load({ work: async () => {}, done: () => {}, [k]: 1 }) }),
  on: { GO: (_, { arm }) => { arm('t') } },
  states: { a: {}, b: {} },
})`)
      const armDynMsgs = messages(armDyn!).filter((m) => m.startsWith('dynamic move target in '))
      strictEqual(armDynMsgs.length, 1, armDynMsgs.join('; '))
      const loadDynMsgs = messages(loadDyn!).filter((m) => m.startsWith('dynamic move target in '))
      strictEqual(loadDynMsgs.length, 1, loadDynMsgs.join('; '))
      deepStrictEqual(messages(computed!), [
        'computed property [k] in arms.t could not be statically read: name it with a literal, or a const given one',
        'computed property [k] in loads.got could not be statically read: name it with a literal, or a const given one',
        'b may be entered by loads.got, t (expired), which could not be read',
      ])
    },
  ],
  [
    'unread handler tables mark entries unknown instead of stays, accessors report uncertainty, and unknown deduplicates',
    () => {
      const [extTable, spreadTable, accessors, dupUnknown] = graphsIn(`
const extOn = { GO: () => {} }
const anyFn: any = () => {}
type Shape = { states: { idle: {}; done: {} } }
export const extTable = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: extOn }, done: {} },
})
export const spreadTable = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { ...extOn } }, done: {} },
})
export const accessors = state<Shape, never>()({
  initial: 'idle',
  get on(): any { return {} },
  states: { get idle(): any { return {} }, done: {} },
})
export const dupUnknown = state<Shape, { type: 'GO' }, {}, { type: 'GO' }>()({
  initial: 'idle',
  on: { GO: anyFn },
  internal: { GO: anyFn },
  states: { idle: {}, done: {} },
})`)
      strictEqual(extTable!.complete, false)
      deepStrictEqual(extTable!.stays, [])
      deepStrictEqual(extTable!.unknown, [{ from: 'idle', on: 'GO' }])
      // A const nothing writes, given to the kernel whole and spread, is read as written.
      strictEqual(spreadTable!.complete, true)
      deepStrictEqual(spreadTable!.stays, ['GO in idle'])
      deepStrictEqual(spreadTable!.unknown, [])
      strictEqual(accessors!.complete, false)
      deepStrictEqual(messages(accessors!), [
        'could not statically read on',
        'could not statically read state idle',
        'done may be entered by on, idle, which could not be read',
      ])
      deepStrictEqual(dupUnknown!.unknown, [{ from: 'anywhere', on: 'GO' }])
    },
  ],
  [
    'exposes initials for root, compound, union, and dynamic initial states',
    () => {
      const [compound, dynamic] = graphsIn(`
declare const flag: boolean
declare const dynInit: any
type Compound = {
  states: {
    idle: {}
    working: { states: { fetch: {}; retry: {} } }
  }
}
export const compound = state<Compound, { type: 'GO' }>()({
  initial: 'idle',
  states: {
    idle: { on: { GO: () => ({ at: 'working' }) } },
    working: { initial: flag ? 'fetch' : 'retry', states: { fetch: {}, retry: {} } },
  },
})
export const dynamic = state<Compound, { type: 'GO' }>()({
  initial: dynInit,
  states: {
    idle: { on: { GO: () => ({ at: 'working' }) } },
    working: { initial: 'fetch', states: { fetch: {}, retry: {} } },
  },
})`)
      deepStrictEqual(compound!.initials, { '': ['idle'], working: ['fetch', 'retry'] })
      strictEqual(compound!.complete, true)
      deepStrictEqual(dynamic!.initials, { '': 'any', working: ['fetch'] })
      strictEqual(dynamic!.complete, false)
      deepStrictEqual(
        dynamic!.findings.map((f) => [f.kind, f.message]),
        [
          ['defect', 'working.retry is never entered'],
          ['uncertain', 'could not statically read initial: dynInit is any; give it a type that names the state names'],
        ],
      )
    },
  ],
  [
    'a call or constructor whose type does not declare at may move, and says the fix; one that declares it is read by it',
    () => {
      const [syncCall, workDone, ctorCall, never, named, voidAndFreeze] = graphsIn(`
type Data = { data: { n: number } }
type Shape = { data: { n: number }; states: { idle: {}; dead: {} } }
declare const port: {
  bump(): Data; log(): void
  stay(): { data: { n: number }; at: undefined }; go(): { at: 'idle' }
}
declare class ExternalChange { data: { n: number } }
export const syncCall = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { on: { GO: () => port.bump() } }, dead: {} },
})
export const workDone = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { run: (run) => run({ work: async () => 1, done: () => port.bump() }), on: { GO: () => {} } }, dead: {} },
})
export const ctorCall = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { on: { GO: () => new ExternalChange() } }, dead: {} },
})
export const never = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { on: { GO: () => port.stay() } }, dead: {} },
})
export const named = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { on: { GO: () => port.go() } }, dead: {} },
})
export const voidAndFreeze = state<Shape, { type: 'A' } | { type: 'B' }>()({
  data: { n: 0 }, initial: 'idle',
  states: {
    idle: { on: { A: () => port.log(), B: () => Object.freeze({ data: { n: 1 } }) } },
    dead: {},
  },
})`)
      // A Data says nothing of at, and a value of it may carry one: each may move anywhere, and the finding says how
      // to say it does not.
      for (const [g, on, value, type, returner] of [
        [syncCall!, 'GO', 'port.bump()', 'Data', 'port.bump'],
        [workDone!, 'run (done)', 'port.bump()', 'Data', 'port.bump'],
        [ctorCall!, 'GO', 'new ExternalChange()', 'ExternalChange', 'ExternalChange'],
      ] as const) {
        strictEqual(g.complete, false, g.title)
        deepStrictEqual(g.unknown, [{ from: 'idle', on }], g.title)
        deepStrictEqual(
          g.findings.map((f) => [f.kind, f.message]),
          [
            [
              'uncertain',
              `could not statically read moves of ${on} in idle: ${value} is ${type}, which says nothing of at; annotate the return of ${returner} with an at it must have (at: undefined where it stays), or return an object written out`,
            ],
            ['uncertain', `dead may be entered by ${on} in idle, which could not be read`],
          ],
          g.title,
        )
      }
      // at: undefined says it never moves, and at: 'idle' where it goes.
      strictEqual(never!.complete, true)
      deepStrictEqual(never!.unknown, [])
      deepStrictEqual(messages(never!), ['dead is never entered'])
      strictEqual(named!.complete, true)
      deepStrictEqual(
        named!.moves.map((m) => [m.from, m.on, m.to]),
        [['idle', 'GO', ['idle']]],
      )
      // A result typed void may be whatever a function given that type returns, so it may move anywhere, and says the
      // fix; an object written out moves nowhere.
      strictEqual(voidAndFreeze!.complete, false)
      deepStrictEqual(voidAndFreeze!.unknown, [{ from: 'idle', on: 'A' }])
      deepStrictEqual(
        voidAndFreeze!.findings.map((f) => [f.kind, f.message]),
        [
          [
            'uncertain',
            'could not statically read moves of A in idle: port.log() is void, which may be any value; annotate the return of port.log with an at it must have (at: undefined where it stays), or return an object written out',
          ],
          ['uncertain', 'dead may be entered by A in idle, which could not be read'],
        ],
      )
    },
  ],
  [
    'a spread is read as each value it may be, so one of an object written out with no at, or of nothing, moves nowhere',
    () => {
      const [g] = graphsIn(`
declare const flag: boolean
declare const n: number
type Shape = { data: { n: number }; states: { idle: {}; done: {}; dead: {} } }
export const spreads = state<Shape, { type: 'KEEP' } | { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: {
    idle: {
      on: {
        KEEP: () => ({ ...(flag ? { data: { n } } : {}) }),
        GO: () => ({ data: { n }, ...(flag ? { at: 'done' as const } : undefined) }),
      },
    },
    done: {},
    dead: {},
  },
})`)
      // Read by its type alone, the {} of the first says nothing of at; read as written, neither branch has one.
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.unknown, [])
      deepStrictEqual(g!.stays, ['KEEP in idle'])
      deepStrictEqual(
        g!.moves.map((m) => [m.from, m.on, m.to]),
        [['idle', 'GO', ['done']]],
      )
      deepStrictEqual(messages(g!), ['dead is never entered'])
    },
  ],
  [
    'an answer whose type may be answered(...) (unknown, {}, object, a record of anything) is not read, and a concrete one is',
    () => {
      const [ansUnknown, ansEmpty, ansObj, ansRec, ansConcrete] = graphsIn(`
type Shape = { data: { n: number }; states: { idle: {}; dead: {} } }
declare const port: {
  getUnknown(): unknown; getEmpty(): {}; getObject(): object
  getRecord(): Record<string, unknown>; getItem(): { id: string }
}
export const ansUnknown = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => port.getUnknown() } }, dead: {} },
})
export const ansEmpty = state<Shape, never, { GET: { args: {}; answer: {} } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => port.getEmpty() } }, dead: {} },
})
export const ansObj = state<Shape, never, { GET: { args: {}; answer: object } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => port.getObject() } }, dead: {} },
})
export const ansRec = state<Shape, never, { GET: { args: {}; answer: Record<string, unknown> } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => port.getRecord() } }, dead: {} },
})
export const ansConcrete = state<Shape, never, { GET: { args: {}; answer: { id: string } } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => port.getItem() } }, dead: {} },
})`)
      // An answer whose type may be `answered(...)` may come with a move, which is not read: it may go anywhere.
      for (const g of [ansUnknown!, ansEmpty!, ansObj!, ansRec!]) {
        strictEqual(g.complete, false, g.title)
        deepStrictEqual(g.unknown, [{ from: 'idle', on: 'GET (answering)' }], g.title)
        deepStrictEqual(
          g.findings.map((f) => f.kind),
          ['uncertain', 'uncertain'],
          g.title,
        )
        ok(g.findings[0]!.message.includes('which may be answered(...) with a move'), g.title)
        strictEqual(g.findings[1]!.message, 'dead may be entered by GET (answering) in idle, which could not be read')
      }
      strictEqual(ansConcrete!.complete, true)
      deepStrictEqual(ansConcrete!.unknown, [])
      deepStrictEqual(
        ansConcrete!.findings.map((f) => [f.kind, f.message]),
        [['defect', 'dead is never entered']],
      )
    },
  ],
  [
    'single-arg answered(answer) disambiguates unknown, {}, object, record, and generic answers without registering data-only stays',
    () => {
      const source = `
type Shape = { data: { n: number }; states: { idle: {}; done: {}; dead: {} } }
declare const port: {
  getUnknown(): unknown
  getObject(): object
  getRecord(): Promise<Record<string, unknown>>
  flag: boolean
}
const wrap = (v: unknown) => answered(v)
const unwrap = <T,>(v: T): T => v
export const syncUnknown = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => answered(port.getUnknown()) } }, done: {}, dead: {} },
})
export const syncObj = state<Shape, never, { GET: { args: {}; answer: object } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => answered(port.getObject()) } }, done: {}, dead: {} },
})
export const workRec = state<Shape, never, { GET: { args: {}; answer: Record<string, unknown> } }>()({
  data: { n: 0 }, initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GET: answer({ work: async () => await port.getRecord(), done: (out) => answered(out.ok ? out.value : {}) }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const helperTyped = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => wrap(port.getUnknown()) } }, done: {}, dead: {} },
})
export const genericProxy = state<Shape, never, { GET: { args: {}; answer: {} } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => answered(unwrap({} as {})) } }, done: {}, dead: {} },
})
export const explicitUndef = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => answered(port.getUnknown(), undefined) } }, done: {}, dead: {} },
})
export const nested = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => answered(answered(1, { at: 'dead' })) } }, done: {}, dead: {} },
})
export const dataOnly = state<Shape, never, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => answered(1, { data: { n: 2 } }) } }, done: {}, dead: {} },
})
export const condMove = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: {
    idle: { answers: { GET: () => (port.flag ? answered(port.getUnknown()) : answered(1, { at: 'done' as const })) } },
    done: {},
    dead: {},
  },
})
export const plainUnknown = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => port.getUnknown() } }, done: {}, dead: {} },
})`
      for (const [mode, graphs] of [
        ['default', graphsIn(source)],
        ['strict', strictGraphsIn(source)],
      ] as const) {
        const [
          syncUnknown,
          syncObj,
          workRec,
          helperTyped,
          genericProxy,
          explicitUndef,
          nested,
          dataOnly,
          condMove,
          plainUnknown,
        ] = graphs
        for (const g of [syncUnknown!, syncObj!, workRec!, helperTyped!, genericProxy!, explicitUndef!, nested!]) {
          strictEqual(g.complete, true, `${g.title} (${mode})`)
          deepStrictEqual(g.unknown, [], `${g.title} (${mode})`)
          deepStrictEqual(g.stays, [], `${g.title} (${mode})`)
          ok(!g.text.includes('data only'), `${g.title} (${mode}): ${g.text}`)
          deepStrictEqual(
            g.findings.map((f) => [f.kind, f.message]),
            [
              ['defect', 'done is never entered'],
              ['defect', 'dead is never entered'],
            ],
            `${g.title} (${mode})`,
          )
        }
        // Two-arg answered(v, { data }) still records as a data-only stay.
        strictEqual(dataOnly!.complete, true, `dataOnly (${mode})`)
        deepStrictEqual(dataOnly!.stays, ['GET (answering) in idle'], `dataOnly (${mode})`)
        ok(dataOnly!.text.includes('data only'), `dataOnly (${mode}): ${dataOnly!.text}`)
        // Conditional mixing answered(v) and answered(v, { at: 'done' }) enters done without marking stays.
        strictEqual(condMove!.complete, true, `condMove (${mode})`)
        deepStrictEqual(condMove!.stays, [], `condMove (${mode})`)
        deepStrictEqual(
          condMove!.findings.map((f) => [f.kind, f.message]),
          [['defect', 'dead is never entered']],
          `condMove (${mode})`,
        )
        // Unwrapped unknown answer still reports uncertain (with answered(answer) fix hint in default mode).
        strictEqual(plainUnknown!.complete, false, `plainUnknown (${mode})`)
        const expectedHint =
          mode === 'default'
            ? 'return answered(answer), an object written out, or answered(answer, next) where it moves'
            : 'declared without a value'
        ok(
          plainUnknown!.findings.some((f) => f.message.includes(expectedHint)),
          `plainUnknown (${mode}): ${JSON.stringify(plainUnknown!.findings)}`,
        )
      }
    },
  ],
  [
    'Object.assign, type-parameter merges, spreads/computed keys overwriting next on answered(...), and ambient Answered under --strict are caught',
    () => {
      const source = `
import type { AnsweredWith } from '${door}'
type Shape = { data: { n: number }; states: { idle: {}; done: {}; dead: {} } }
declare const extraRec: Record<string, unknown>
declare const extraObj: object
declare const extraEmpty: {}
declare const extraOpt: { next?: { at: 'done' } }
declare const extraSpread: [{ next: { at: 'done' } }]
declare const typedPatch: { a: number; next: { at: 'dead' } }
declare const typedUnknownPatch: { a: number; next: unknown }
declare const typedNoNextPatch: { a: number }
declare const primOrPatch: number | { a: number; next: { at: 'dead' } }
declare const plainData: { count: number }
declare const dynKey: string
declare const symKey: symbol
declare const numOrStr: number | string
declare const symOrStr: symbol | string
declare const flag: boolean
declare function extMerge<A, B>(a: A, b: B): A & B
declare const sneakyAnswered: () => AnsweredWith<number, undefined>
declare const fakeAnswered: () => { answer: number; next: undefined }
const ANSWERED = Symbol('fake')
declare const foreignBrand: () => { readonly [ANSWERED]: true; answer: number; next: undefined }
declare const port: { getUnknown(): unknown }
declare const tagged: AnsweredWith<number, undefined> & { extra?: number }
type Data = { data: { n: number }; at: undefined }
const going = { data: { n: 1 }, at: 'dead' as const }
const deadNext = { at: 'dead' as const }

export const assignRec = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), extraRec) } }, done: {}, dead: {} },
})
export const assignObj = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), extraObj) } }, done: {}, dead: {} },
})
export const assignEmpty = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), extraEmpty) } }, done: {}, dead: {} },
})
export const assignSpread = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), ...extraSpread) } }, done: {}, dead: {} },
})
export const assignOpt = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), extraOpt) } }, done: {}, dead: {} },
})
export const assignOverrideLit = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1, { at: 'done' as const }), { next: { at: 'dead' as const } }) } }, done: {}, dead: {} },
})
export const assignTypedPatch = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), typedPatch) } }, done: {}, dead: {} },
})
export const assignPrimOrPatch = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), primOrPatch) } }, done: {}, dead: {} },
})
export const assignUnknownPatch = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), typedUnknownPatch) } }, done: {}, dead: {} },
})
export const assignNoNextPatch = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), typedNoNextPatch, { a: 1 }) } }, done: {}, dead: {} },
})
export const mergeRec = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => extMerge(answered(1), extraRec) } }, done: {}, dead: {} },
})
export const mergeConflict = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => extMerge(answered(1, { at: 'done' as const }), { next: { at: 'dead' as const } }) } }, done: {}, dead: {} },
})
export const nonMergedTagged = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => tagged } }, done: {}, dead: {} },
})
export const spreadRec = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), ...extraRec }) } }, done: {}, dead: {} },
})
export const spreadDynKey = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), [dynKey]: { at: 'done' as const } }) } }, done: {}, dead: {} },
})
export const spreadNumKey = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), [flag ? 1 : 2]: 3 }) } }, done: {}, dead: {} },
})
export const symKeyObj = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ [symKey]: true }) } }, done: {}, dead: {} },
})
export const spreadShorthandNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => { const next = deadNext; return { ...answered(1), next } } } }, done: {}, dead: {} },
})
export const spreadGetterNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), get next() { return deadNext } }) } }, done: {}, dead: {} },
})
export const spreadTypedPatch = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), ...typedPatch }) } }, done: {}, dead: {} },
})
export const protoAnswered = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ __proto__: answered(1, { at: 'done' as const }) }) } }, done: {}, dead: {} },
})
export const protoPlain = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ __proto__: plainData, extra: 1 }) } }, done: {}, dead: {} },
})
export const plainSpreadAndDyn = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...plainData, [dynKey]: 1 }) } }, done: {}, dead: {} },
})
export const ambientAns = state<Shape, never, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => sneakyAnswered() } }, done: {}, dead: {} },
})
export const fakeAns = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => fakeAnswered() } }, done: {}, dead: {} },
})
export const foreignAns = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => foreignBrand() } }, done: {}, dead: {} },
})
export const assignUnionAnswerable = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(flag ? answered(1, going as Data) : plainData, { a: 1 }) } }, done: {}, dead: {} },
})
export const assignNestedNext = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { on: { GO: () => Object.assign({ data: { n: 0 } }, Object.assign({ data: { n: 0 } }, going as Data)) } }, done: {}, dead: {} },
})
export const spreadCastPatch = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), ...({ a: 1, next: going as Data }) }) } }, done: {}, dead: {} },
})
export const spreadStaticComputedNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), ['next']: deadNext }) } }, done: {}, dead: {} },
})
export const assignCastLit = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign(answered(1), { next: Object.assign({ data: { n: 0 } }, going as Data) }) } }, done: {}, dead: {} },
})
export const spreadShorthandCast = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => { const next = Object.assign({ data: { n: 0 } }, going as Data); return { ...answered(1), next } } } }, done: {}, dead: {} },
})
export const plainSpreadWithNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...plainData, ...typedPatch }) } }, done: {}, dead: {} },
})
export const plainAssignWithNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => Object.assign({}, plainData, typedPatch) } }, done: {}, dead: {} },
})
export const protoPlainWithNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ __proto__: plainData, next: deadNext }) } }, done: {}, dead: {} },
})
export const protoAnsweredOverrideNext = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ __proto__: answered(1), next: deadNext }) } }, done: {}, dead: {} },
})
export const spreadStaticComputed = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), ['foo']: 1 }) } }, done: {}, dead: {} },
})
export const spreadNumOrStr = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), [numOrStr]: 1 }) } }, done: {}, dead: {} },
})
export const symOrStrObj = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ [symOrStr]: 1 }) } }, done: {}, dead: {} },
})
export const spreadSafeUnionKey = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), [flag ? 'foo' : 'bar']: 1 }) } }, done: {}, dead: {} },
})
export const spreadNextUnionKey = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), [flag ? 'next' : 'foo']: deadNext }) } }, done: {}, dead: {} },
})
export const spreadOtherProp = state<Shape, never, { GET: { args: {}; answer: unknown } }>()({
  data: { n: 0 }, initial: 'idle',
  states: { idle: { answers: { GET: () => ({ ...answered(1), other: deadNext }) } }, done: {}, dead: {} },
})`
      const names: readonly string[] = [
        'assignRec',
        'assignObj',
        'assignEmpty',
        'assignSpread',
        'assignOpt',
        'assignOverrideLit',
        'assignTypedPatch',
        'assignPrimOrPatch',
        'assignUnknownPatch',
        'assignNoNextPatch',
        'mergeRec',
        'mergeConflict',
        'nonMergedTagged',
        'spreadRec',
        'spreadDynKey',
        'spreadNumKey',
        'symKeyObj',
        'spreadShorthandNext',
        'spreadGetterNext',
        'spreadTypedPatch',
        'protoAnswered',
        'protoPlain',
        'plainSpreadAndDyn',
        'ambientAns',
        'fakeAns',
        'foreignAns',
        'assignUnionAnswerable',
        'assignNestedNext',
        'spreadCastPatch',
        'spreadStaticComputedNext',
        'assignCastLit',
        'spreadShorthandCast',
        'plainSpreadWithNext',
        'plainAssignWithNext',
        'protoPlainWithNext',
        'protoAnsweredOverrideNext',
        'spreadStaticComputed',
        'spreadNumOrStr',
        'symOrStrObj',
        'spreadSafeUnionKey',
        'spreadNextUnionKey',
        'spreadOtherProp',
      ]
      const byName = (gs: readonly ReturnType<typeof graphsIn>[number][]) => {
        strictEqual(gs.length, names.length)
        return new Map(names.map((name, i) => [name, gs[i]!]))
      }
      const defMap = byName(graphsIn(source))
      const strictMap = byName(strictGraphsIn(source))
      const expectedUnread: ReadonlyArray<readonly [string, string]> = [
        ['assignRec', 'which may be answered(...) with a move'],
        ['assignObj', 'which may be answered(...) with a move'],
        ['assignEmpty', 'which may be answered(...) with a move'],
        ['assignSpread', 'spread into Object.assign'],
        ['assignUnknownPatch', 'is unknown; give it a type'],
        ['mergeRec', 'which may be answered(...) with a move'],
        ['spreadRec', 'which may be answered(...) with a move'],
        ['spreadDynKey', 'may set next on answered(...)'],
        ['spreadNumOrStr', 'may set next on answered(...)'],
        ['spreadNextUnionKey', 'may set next on answered(...)'],
        ['symKeyObj', 'which may set answered(...) or next'],
        ['symOrStrObj', 'which may set answered(...) or next'],
        ['spreadGetterNext', 'the next of '],
      ]
      for (const [name, msg] of expectedUnread) {
        strictEqual(defMap.get(name)!.complete, false, `${name} (default)`)
        ok(
          defMap.get(name)!.findings.some((f) => f.message.includes(msg)),
          `${name}: ${JSON.stringify(defMap.get(name)!.findings)}`,
        )
        strictEqual(strictMap.get(name)!.complete, false, `${name} (strict)`)
      }
      // Moves read cleanly without losing overridden targets.
      deepStrictEqual(defMap.get('assignOpt')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['done'] }])
      deepStrictEqual(defMap.get('assignUnionAnswerable')!.moves, [
        { from: 'idle', on: 'GET (answering)', to: ['dead'] },
      ])
      deepStrictEqual(defMap.get('assignNestedNext')!.moves, [{ from: 'idle', on: 'GO', to: ['dead'] }])
      deepStrictEqual(defMap.get('spreadCastPatch')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      strictEqual(defMap.get('spreadStaticComputedNext')!.complete, true)
      deepStrictEqual(defMap.get('spreadStaticComputedNext')!.moves, [
        { from: 'idle', on: 'GET (answering)', to: ['dead'] },
      ])
      deepStrictEqual(defMap.get('assignOverrideLit')!.moves, [
        { from: 'idle', on: 'GET (answering)', to: ['done', 'dead'] },
      ])
      deepStrictEqual(defMap.get('assignTypedPatch')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      deepStrictEqual(defMap.get('assignPrimOrPatch')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      deepStrictEqual(defMap.get('assignCastLit')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      deepStrictEqual(defMap.get('mergeConflict')!.moves, [
        { from: 'idle', on: 'GET (answering)', to: ['done', 'dead'] },
      ])
      deepStrictEqual(defMap.get('spreadShorthandNext')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      deepStrictEqual(defMap.get('spreadShorthandCast')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      deepStrictEqual(defMap.get('spreadTypedPatch')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['dead'] }])
      deepStrictEqual(defMap.get('protoAnswered')!.moves, [{ from: 'idle', on: 'GET (answering)', to: ['done'] }])
      deepStrictEqual(defMap.get('protoAnsweredOverrideNext')!.moves, [
        { from: 'idle', on: 'GET (answering)', to: ['dead'] },
      ])
      // Plain/non-moving answers stay complete: true with no false findings.
      for (const name of [
        'assignNoNextPatch',
        'nonMergedTagged',
        'spreadNumKey',
        'protoPlain',
        'protoPlainWithNext',
        'plainSpreadAndDyn',
        'plainSpreadWithNext',
        'plainAssignWithNext',
        'spreadStaticComputed',
        'spreadSafeUnionKey',
        'spreadOtherProp',
      ]) {
        strictEqual(defMap.get(name)!.complete, true, `${name} (default)`)
        deepStrictEqual(defMap.get(name)!.moves, [], `${name} (default)`)
      }
      // Under --strict, an ambient declaration returning an answered number is caught, while unbranded and foreign-branded ones stay clean.
      strictEqual(defMap.get('ambientAns')!.complete, true)
      strictEqual(strictMap.get('ambientAns')!.complete, false)
      ok(strictMap.get('ambientAns')!.findings.some((f) => f.message.includes('declared without a value')))
      strictEqual(strictMap.get('fakeAns')!.complete, true)
      strictEqual(strictMap.get('foreignAns')!.complete, true)
    },
  ],
  [
    'answers: (answer) => ({ ... }) with two-phase answer({ prepare?, work, done? }) stays complete and reads done moves, arms, and reaches',
    () => {
      const [g] = graphsIn(`
type Net = { here: { other: { events: { type: 'PING' }; asks: {} } }; peers: {}; views: {} }
const netState = defineNet<Net>().state
type Shape = { arms: { t: 'single' }; data: { n: number }; states: { idle: {}; done: {}; dead: {} } }
type Asks = {
  GO: { args: { x: number }; answer: { id: number }; refuses: 'bad' }
  READ: { args: {}; answer: number }
}
export const twoPhase = netState<Shape, never, Asks>()({
  data: { n: 0 },
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        READ(_, { data }) {
          return data.n
        },
        GO: answer({
          prepare: (args, { data, refuse }) => {
            if (args.x < 0) return answered(refuse('bad', 'negative'))
            return args.x + data.n
          },
          work: async (sum) => sum * 2,
          done: (outcome, { tell, arm, refuse }) => {
            if (!outcome.ok) return refuse('bad', outcome.failure.message)
            arm('t')
            tell('other', { type: 'PING' })
            return answered({ id: outcome.value }, { at: 'done' })
          },
        }),
      }),
    },
    done: {},
    dead: {},
  },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.unknown, [])
      deepStrictEqual(g!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      ok(g!.reaches.some((r) => r.includes('other')))
      deepStrictEqual(
        g!.findings.map((f) => [f.kind, f.message]),
        [['defect', 'dead is never entered']],
      )
    },
  ],
  [
    'two-phase answers handle parenthesized helpers, non-helper calls, and mark non-literal, unread-spread, accessor, or missing-done entries uncertain',
    () => {
      const all = graphsIn(`
import type { Scope } from '${door}'
type Net = { here: { s1: { events: { type: 'A' }; asks: {} }; s2: { events: { type: 'B' }; asks: {} } }; peers: {}; views: {} }
const netState = defineNet<Net>().state
type Shape = { states: { idle: {}; done: {}; dead: {} } }
type Asks = { GO: { args: {}; answer: number } }
declare const extOpts: { work: () => Promise<number>; done: () => number }
declare const extra: { work?: () => Promise<number>; done?: () => number }
declare const otherHelper: (name: string, opts: unknown) => () => number
export const paren = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: { answers: (answer) => Object.freeze({ GO: (answer({ work: async () => 1, done: () => answered(1, { at: 'done' }) })) }) },
    done: {},
    dead: {},
  },
})
declare const spreadArgs: [string, unknown]
export const spreadArg0 = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        // @ts-expect-error testing spread argument before opts
        GO: answer(...spreadArgs, { work: async () => 1, done: () => answered(1, { at: 'done' as const }) }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const spreadMissingDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        // @ts-expect-error testing unread spread without explicit done
        GO: answer({ work: async () => 1, ...extra }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const nonFnDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        // @ts-expect-error testing non-function done value
        GO: answer({ work: async () => 1, done: 1 }),
      }),
    },
    done: {},
    dead: {},
  },
})
type DataShape = { data: { n: number }; states: { idle: {}; done: {}; dead: {} } }
declare const unknownVal: unknown
export const dataOnlyTwoPhase = netState<DataShape, never, Asks>()({
  data: { n: 0 },
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ work: async () => 1, done: () => answered(1, { data: { n: 2 } }) }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const singleArgTwoPhase = netState<DataShape, never, { GO: { args: {}; answer: unknown } }>()({
  data: { n: 0 },
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ work: async () => unknownVal, done: (out) => answered(out.ok ? out.value : null) }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const nonLit = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: { answers: (answer) => ({ GO: answer((() => { const f = (t: (s: 's1', e: { type: 'A' }) => void) => t('s1', { type: 'A' }); void f; return extOpts })()) }) },
    done: {},
    dead: {},
  },
})
export const missingOpts = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        // @ts-expect-error testing missing opts argument
        GO: answer(),
      }),
    },
    done: {},
    dead: {},
  },
})
export const spreadBeforeDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ ...extra, work: async () => 1, done: () => 1 }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const spreadAfterDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ work: async () => 1, done: () => answered(1, { at: 'done' }), ...extra }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const accessorDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ work: async () => 1, get done() { return () => 1 } }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const missingDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ work: async () => 1 }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const nonHelper = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: { answers: (_answer) => ({ GO: otherHelper('GO', { work: async () => 1, done: () => 1 }) }) },
    done: {},
    dead: {},
  },
})
export const arrowOn = state<Shape, { type: 'E' }>()({
  initial: 'idle',
  states: {
    idle: {
      on: () => ({ E: () => ({ at: 'done' }) }),
    },
    done: {},
    dead: {},
  },
})
type TimerShape = { arms: { u: 'single' }; states: { idle: {} } }
export const doneEscape = netState<TimerShape, never, Asks>()({
  initial: 'idle',
  arms: ({ single }) => ({ u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          work: async () => 1,
          done: (..._rest) => 1,
        }),
      }),
    },
  },
})
export const workEscape = netState<TimerShape, never, Asks>()({
  initial: 'idle',
  arms: ({ single }) => ({ u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          work: async (..._rest) => 1,
          done: () => 1,
        }),
      }),
    },
  },
})
type PrepWorkShape = { arms: { t: 'single'; u: 'single' }; states: { idle: {}; done: {}; dead: {} } }
declare const extScope: Scope<PrepWorkShape, '', never, never>
const baseWithShadowedDone = Object.freeze({
  done: (_o: unknown, s: Scope<PrepWorkShape, '', never, never>) => {
    s.arm('u')
    return answered(1, { at: 'dead' as const })
  },
})
export const prepWorkScan = netState<PrepWorkShape, never, Asks>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(10)}), u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          prepare: () => {
            extScope.arm('t')
            return 1
          },
          work: async () => 1,
          done: () => answered(1, { at: 'done' }),
        }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const dupDone = netState<PrepWorkShape, never, Asks>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(10)}), u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          ...baseWithShadowedDone,
          work: async () => 1,
          done: (_o, { arm }) => {
            arm('t')
            return answered(1, { at: 'done' })
          },
        }),
      }),
    },
    done: {},
    dead: {},
  },
})
// Dead done before an unread spread is NOT scanned (would otherwise emit phantom reaches from the dead done).
export const deadDoneBeforeSpread = netState<PrepWorkShape, never, Asks>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(10)}), u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          done: (_o: unknown, s: Scope<PrepWorkShape, '', never, never>) => {
            s.tell('s2', { type: 'B' })
            return 1
          },
          ...extra,
          work: async () => 1,
          done: () => answered(1, { at: 'done' }),
        }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const undefDone = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ work: async () => 1, done: undefined }),
      }),
    },
    done: {},
    dead: {},
  },
})
declare function overloadedAnswers(a: unknown): { GO: () => number }
declare function overloadedAnswers(a: unknown, extra?: boolean): { GO: () => number }
export const overloadedAns = netState<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: { answers: overloadedAnswers },
    done: {},
    dead: {},
  },
})
type BusNet = {
  here: { bus: { events: never; asks: { STOP: { args: {}; answer: string } } } }
  peers: { ui: { events: { type: 'CHANGED' } } }
  views: {}
}
type RefusalAsks = { GO: { args: {}; answer: number; refuses: { busy: {} } } }
declare function runTeardown(scope: unknown): Promise<void>
declare const fakeAsker: { ask(to: string, name: string, args: {}): void }
declare const fakeWithSignal: { signal: AbortSignal; tell(to: string, ev: {}): void }
export const settledWriteGraph = defineNet<BusNet>().state<PrepWorkShape, never, RefusalAsks>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(10)}), u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          prepare: (_args, { arm, tell }) => {
            arm('t')
            tell({ peer: 'ui' }, { type: 'CHANGED' })
            fakeAsker.ask('fakeAskTarget', 'X', {})
            fakeWithSignal.tell('fakeSigTarget', {})
            return 1
          },
          work: async (_i, scope) => {
            await scope.ask('bus', 'STOP', {})
            await runTeardown(scope)
            return 1
          },
          done: (_o, { refuse }) => answered(refuse('busy', 'kept'), { at: 'done' }),
        }),
      }),
    },
    done: {},
    dead: {},
  },
})
export const workDestructuredAsk = defineNet<BusNet>().state<PrepWorkShape, never, RefusalAsks>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single(${timer(10)}), u: single(${timer(10)}) }),
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({
          prepare: (..._rest) => 1,
          work: async (_i, { ask }) => {
            await ask('bus', 'STOP', {})
            return 1
          },
          done: () => answered(1, { at: 'done' }),
        }),
      }),
    },
    done: {},
    dead: {},
  },
})`)
      strictEqual(all.length, 23, all.map((g, i) => `${i}: ${g.findings.map((f) => f.message).join(' | ')}`).join('\n'))
      const [
        paren,
        spreadArg0,
        spreadMissingDone,
        nonFnDone,
        dataOnlyTwoPhase,
        singleArgTwoPhase,
        nonLit,
        missingOpts,
        spreadBeforeDone,
        spreadAfterDone,
        accessorDone,
        missingDone,
        nonHelper,
        arrowOn,
        doneEscape,
        workEscape,
        prepWorkScan,
        dupDone,
        deadDoneBeforeSpread,
        undefDone,
        overloadedAns,
        settledWriteGraph,
        workDestructuredAsk,
      ] = all
      strictEqual(paren!.complete, true)
      deepStrictEqual(paren!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      // Data-only two-phase `answered(1, { data })` records `stays` + `data only`, matching regular answers;
      // single-arg `answered(unknown)` stays complete with empty `stays` (no false `data only`).
      strictEqual(dataOnlyTwoPhase!.complete, true)
      deepStrictEqual(dataOnlyTwoPhase!.stays, ['GO (answering) in idle'])
      ok(dataOnlyTwoPhase!.text.includes('data only'))
      strictEqual(singleArgTwoPhase!.complete, true)
      deepStrictEqual(singleArgTwoPhase!.stays, [])
      strictEqual(singleArgTwoPhase!.text.includes('data only'), false)
      for (const g of [
        spreadArg0!,
        spreadMissingDone!,
        nonFnDone!,
        nonLit!,
        missingOpts!,
        spreadBeforeDone!,
        spreadAfterDone!,
        accessorDone!,
      ]) {
        strictEqual(g.complete, false)
        ok(g.unknown.some((u) => u.from === 'idle' && u.on === 'GO (answering)'))
        // `unreadHandler` holds back `dead` rather than reporting a false `dead is never entered` defect!
        strictEqual(
          g.findings.some((f) => f.kind === 'defect' && f.message === 'dead is never entered'),
          false,
        )
        ok(
          g.findings.some(
            (f) => f.kind === 'uncertain' && f.message.includes('dead may be entered by GO (answering) in idle'),
          ),
          `${g.title}: ${JSON.stringify(g.findings)}`,
        )
      }
      // `spreadMissingDone` emits the spread note without a redundant `could not statically read GO (answering) in idle`.
      strictEqual(
        spreadMissingDone!.findings.some((f) => f.message.includes('could not statically read GO (answering) in idle')),
        false,
      )
      // `spreadAfterDone` keeps known move `idle -> done` and does NOT emit a duplicate `could not statically read` finding!
      deepStrictEqual(spreadAfterDone!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      strictEqual(
        spreadAfterDone!.findings.some((f) => f.message.includes('could not statically read GO (answering) in idle')),
        false,
      )
      strictEqual(spreadBeforeDone!.stays.includes('GO (answering) in idle'), false)
      ok(accessorDone!.findings.some((f) => f.message.includes('GO (answering).done in idle')))
      strictEqual(
        accessorDone!.findings.some((f) => f.message.includes('could not statically read GO (answering) in idle')),
        false,
      )
      ok(nonLit!.findings.some((f) => f.message.includes('could not statically read GO (answering) in idle')))
      strictEqual(missingDone!.complete, true)
      strictEqual(nonHelper!.complete, false)
      strictEqual(arrowOn!.complete, false)
      const arrowOnFinding = arrowOn!.findings.find((f) => f.message.includes('could not statically read on in idle'))
      ok(arrowOnFinding)
      strictEqual(arrowOnFinding.column, 11)
      // `done` is scanned as a handler (scope escape suppresses `nothing arms u`), whereas `work` is not.
      strictEqual(
        doneEscape!.findings.some((f) => f.message.includes('nothing arms u')),
        false,
      )
      ok(workEscape!.findings.some((f) => f.message.includes('nothing arms u')))
      // Non-done options (`prepare`/`work`) are scanned via `scan`, duplicate `done` only scans/reads the winner,
      // and `done: undefined` marks the entry uncertain instead of passing as `complete: true`.
      strictEqual(
        prepWorkScan!.findings.some((f) => f.message.includes('nothing arms t')),
        false,
      )
      ok(prepWorkScan!.findings.some((f) => f.message.includes('nothing arms u')))
      strictEqual(dupDone!.complete, true)
      deepStrictEqual(dupDone!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      ok(dupDone!.findings.some((f) => f.message.includes('nothing arms u')))
      strictEqual(
        dupDone!.findings.some((f) => f.message.includes('nothing arms t')),
        false,
      )
      strictEqual(
        deadDoneBeforeSpread!.reaches.some((r) => r.includes('s2')),
        false,
      )
      strictEqual(undefDone!.complete, true)
      deepStrictEqual(overloadedAns!.answers, ['GO in idle'])
      // `prepare` is scanned as a handler (destructured `arm`/`tell` + scope escapes),
      // `work` records `ask` reaches/edges without falsely triggering `armsAround` when `workScope` is passed out,
      // and `done` returning `answered(refuse(...), { at })` preserves moves and `complete: true`.
      strictEqual(settledWriteGraph!.complete, true)
      deepStrictEqual(settledWriteGraph!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      strictEqual(
        settledWriteGraph!.findings.some((f) => f.message.includes('nothing arms t')),
        false,
      )
      ok(settledWriteGraph!.findings.some((f) => f.message.includes('nothing arms u')))
      ok(settledWriteGraph!.reaches.some((r) => r.includes('tell') && r.includes('ui')))
      ok(settledWriteGraph!.reaches.some((r) => r.includes('ask') && r.includes('bus')))
      strictEqual(
        settledWriteGraph!.reaches.some((r) => r.includes('fakeAskTarget') || r.includes('fakeSigTarget')),
        false,
      )
      ok(settledWriteGraph!.edges?.some((e) => e.kind === 'ask' && e.target === 'bus' && e.fromAsk === 'GO'))
      strictEqual(workDestructuredAsk!.complete, false)
      strictEqual(
        workDestructuredAsk!.findings.some((f) => f.message.includes('nothing arms u')),
        false,
      )
      ok(workDestructuredAsk!.reaches.some((r) => r.includes('ask') && r.includes('bus')))
      ok(workDestructuredAsk!.edges?.some((e) => e.kind === 'ask' && e.target === 'bus' && e.fromAsk === 'GO'))
    },
  ],
  [
    'const options spread into answer(...) and const handler maps spread into answers builder stay complete, while a const returned from done escapes to the asker',
    () => {
      const [constOptsSpread, constTableSpread, doneReturnsLeaked] = graphsIn(`
type Shape = { states: { idle: {}; done: {}; secret: {} } }
type Asks = {
  GO: { args: {}; answer: number }
  READ: { args: {}; answer: number }
  LEAK: { args: {}; answer: { JUMP: () => { at: 'done' } } }
}
const sharedSpec = {
  work: async () => 1,
  done: () => answered(1, { at: 'done' as const }),
}
export const constOptsSpread = state<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        GO: answer({ ...sharedSpec }),
      }),
    },
    done: {},
    secret: {},
  },
})
const sharedPlain = { READ: () => 1 }
export const constTableSpread = state<Shape, never, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        ...sharedPlain,
        GO: answer({ work: async () => 1, done: () => answered(1, { at: 'done' }) }),
      }),
    },
    done: {},
    secret: {},
  },
})
const leakedHandlers = { JUMP: () => ({ at: 'done' as const }) }
export const doneReturnsLeaked = state<Shape, { type: 'JUMP' }, Asks>()({
  initial: 'idle',
  states: {
    idle: {
      answers: (answer) => ({
        LEAK: answer({
          work: async () => 1,
          done: () => leakedHandlers,
        }),
      }),
      on: { ...leakedHandlers },
    },
    done: {},
    secret: {},
  },
})`)
      strictEqual(constOptsSpread!.complete, true)
      deepStrictEqual(constOptsSpread!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      strictEqual(constTableSpread!.complete, true)
      deepStrictEqual(constTableSpread!.moves, [{ from: 'idle', on: 'GO (answering)', to: ['done'] }])
      // Returning `leakedHandlers` from two-phase `done` hands it to the asker, so `leakedHandlers` is NOT read-only!
      strictEqual(doneReturnsLeaked!.complete, false)
      ok(doneReturnsLeaked!.findings.some((f) => f.kind === 'uncertain' && f.message.includes('leakedHandlers')))
    },
  ],
  [
    'unread handler tables suppress false unhandled defects and mark plain answers unknown',
    () => {
      const [spreadOn, extOn, extAns, hiddenStateAns] = graphsIn(`
type Shape = { data: { n: number }; states: { idle: {}; dead: {} } }
declare const handlers: Record<string, () => void>
declare const extAnswers: { GET: () => number }
declare const extIdle: { answers: { GET: () => ReturnType<typeof answered<number, { data: { n: number } }>> } }
export const spreadOn = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle', states: { idle: { on: { ...handlers } }, dead: {} },
})
export const extOn = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle', states: { idle: { on: handlers }, dead: {} },
})
export const extAns = state<Shape, never, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'idle', states: { idle: { answers: extAnswers }, dead: {} },
})
export const hiddenStateAns = state<Shape, never, { GET: { args: {}; answer: number } }>()({
  data: { n: 0 }, initial: 'idle', states: { idle: extIdle, dead: {} },
})`)
      for (const g of [spreadOn!, extOn!]) {
        strictEqual(g.complete, false, g.title)
        deepStrictEqual(
          g.findings.filter((f) => f.kind === 'defect'),
          [],
          g.title,
        )
        strictEqual(g.findings.length, 2, g.title)
        deepStrictEqual(
          g.findings.map((f) => f.kind),
          ['uncertain', 'uncertain'],
          g.title,
        )
        ok(g.findings[1]!.message.includes('may be entered by'), g.title)
      }
      strictEqual(extAns!.complete, false)
      deepStrictEqual(extAns!.unknown, [{ from: 'idle', on: 'GET (answering)' }])
      deepStrictEqual(
        extAns!.findings.filter((f) => f.kind === 'defect'),
        [],
      )
      strictEqual(hiddenStateAns!.complete, false)
      deepStrictEqual(hiddenStateAns!.unknown, [{ from: 'idle', on: 'GET (answering)' }])
      deepStrictEqual(hiddenStateAns!.stays, [])
    },
  ],
  [
    'answers of a type parameter are not read, and Object.freeze given a spread is what its type says',
    () => {
      const [unionParam, spreadFreeze] = graphsIn(`
type Data = { data: { n: number }; at: undefined }
type Shape = { data: { n: number }; states: { idle: {}; dead: {} } }
declare const freezeArgs: [Data]
declare function getUnion<T extends string | object>(): T
export const unionParam = <T extends string | object>() => state<Shape, never, { GET: { args: {}; answer: T } }>()({
  data: { n: 0 }, initial: 'idle', states: { idle: { answers: { GET: () => getUnion<T>() } }, dead: {} },
})
export const spreadFreeze = state<Shape, { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle', states: { idle: { on: { GO: () => Object.freeze(...freezeArgs) } }, dead: {} },
})`)
      // An answer of a type parameter may be `answered(...)`: it may go anywhere.
      for (const g of [unionParam!]) {
        strictEqual(g.complete, false, g.title)
        deepStrictEqual(g.unknown, [{ from: 'idle', on: 'GET (answering)' }], g.title)
        ok(
          g.findings.length === 2 &&
            g.findings[0]!.message.includes('which may be answered(...) with a move') &&
            g.findings[1]!.message === 'dead may be entered by GET (answering) in idle, which could not be read',
          g.title,
        )
      }
      // What `Object.freeze` returns, given its arguments spread, is what its type says: data changed, and no move.
      strictEqual(spreadFreeze!.complete, true)
      deepStrictEqual(
        spreadFreeze!.findings.map((f) => [f.kind, f.message]),
        [['defect', 'dead is never entered']],
      )
    },
  ],
  [
    'strict mode flags new expressions, collapses multiline callees, and follows Object.freeze without false positives',
    () => {
      const source = `
type Data = { data: { n: number }; at: undefined }
declare class ExternalChange { data: { n: number } }
declare const flag: boolean
declare const portA: { bump(): Data }
declare const portB: { bump(): Data }
type Shape = { data: { n: number }; states: { idle: {}; done: {} } }
export const s = state<Shape, { type: 'NEW' } | { type: 'MULTI' } | { type: 'FREEZE' } | { type: 'GO' }>()({
  data: { n: 0 }, initial: 'idle',
  states: {
    idle: {
      on: {
        NEW: () => new ExternalChange(),
        MULTI: () => (flag\n  ? portA.bump\n  : portB.bump)(),
        FREEZE: () => Object.freeze({ data: { n: 1 } }),
        GO: () => Object.freeze({ at: 'done' as const }),
      },
    },
    done: {},
  },
})`
      const strictGraph = strictGraphsIn(source)[0]!
      strictEqual(strictGraph.complete, false)
      deepStrictEqual(strictGraph.unknown, [
        { from: 'idle', on: 'NEW' },
        { from: 'idle', on: 'MULTI' },
      ])
      ok(strictGraph.stays.includes('FREEZE in idle'))
      ok(strictGraph.moves.some((m) => m.from === 'idle' && m.on === 'GO' && m.to.includes('done')))
      ok(strictGraph.findings.every((f) => f.kind === 'uncertain'))
      const msgs = messages(strictGraph)
      ok(
        msgs.some((m) => m.includes('new ExternalChange() is read off a type declared without a value')),
        msgs.join('; '),
      )
      const multiMsg = msgs.find((m) => m.includes('MULTI in idle'))
      ok(multiMsg && !multiMsg.includes('\n'), multiMsg)
    },
  ],
  [
    'strict mode flags answers returning unknown, object, {}, Record<string, unknown>, or union type params while allowing concrete shapes',
    () => {
      const source = `
interface Port {
  getUnknown(): unknown
  getObject(): object
  getEmpty(): {}
  getRecord(): Record<string, unknown>
  getAnyRecord(): Record<string, any>
  getConcrete(): { x: number }
  getNumRecord(): Record<string, number>
  getDate(): Date
  getMap(): Map<string, number>
}
declare const port: Port
declare function getUnion<T extends string | object>(): T
type Asks = {
  U: { args: {}; answer: unknown }; O: { args: {}; answer: object }; E: { args: {}; answer: {} }
  R: { args: {}; answer: Record<string, unknown> }; A: { args: {}; answer: Record<string, any> }
  C: { args: {}; answer: { x: number } }; N: { args: {}; answer: Record<string, number> }
  D: { args: {}; answer: Date }; M: { args: {}; answer: Map<string, number> }
}
export const s = state<{ states: { a: {} } }, never, Asks>()({
  initial: 'a',
  answers: {
    U: () => port.getUnknown(), O: () => port.getObject(), E: () => port.getEmpty(),
    R: () => port.getRecord(), A: () => port.getAnyRecord(),
    C: () => port.getConcrete(), N: () => port.getNumRecord(), D: () => port.getDate(), M: () => port.getMap(),
  },
  states: { a: {} },
})
export const genericS = <T extends string | object>() =>
  state<{ states: { a: {} } }, never, { UP: { args: {}; answer: T } }>()({
    initial: 'a',
    answers: { UP: () => getUnion<T>() },
    states: { a: {} },
  })`
      const [strictGraph, strictGeneric] = strictGraphsIn(source)
      strictEqual(strictGraph!.complete, false)
      deepStrictEqual(strictGraph!.unknown, [
        { from: 'anywhere', on: 'U (answering)' },
        { from: 'anywhere', on: 'O (answering)' },
        { from: 'anywhere', on: 'E (answering)' },
        { from: 'anywhere', on: 'R (answering)' },
        { from: 'anywhere', on: 'A (answering)' },
      ])
      ok(strictGraph!.findings.every((f) => f.kind === 'uncertain'))
      strictEqual(strictGeneric!.complete, false)
      deepStrictEqual(strictGeneric!.unknown, [{ from: 'anywhere', on: 'UP (answering)' }])
      ok(strictGeneric!.findings.every((f) => f.kind === 'uncertain'))
    },
  ],
  [
    'follows const object-literal spreads in load, follow, and arm options across wrappers and imports',
    () => {
      const beside = {
        'templates.ts': `
export type PageData = { filter: string; items: string[] }
const fetchRecent = (_args: { filter: string }, _signal: AbortSignal): Promise<string[]> => Promise.resolve([])
export const recentPage = Object.freeze({
  from: Object.freeze(['filter'] as const),
  args: (d: PageData) => ({ filter: d.filter }),
  work: (args: { filter: string }, { signal }: { signal: AbortSignal }) => fetchRecent(args, signal),
})
export const armBase = Object.freeze({ after: 250, whenArmed: 'ignore' as const })
`,
      }
      const [g] = graphsIn(
        `
import { recentPage, type PageData } from './templates.ts'
import * as tpl from './templates.ts'
type Net = {
  here: { svc: { events: never; asks: { SAVE: { args: { filter: string }; answer: void } } } }
  peers: {}
  views: { docs: { list: { args: { filter: string }; rows: string[] } } }
}
type Shape = {
  arms: { retry: 'single' }
  data: PageData
  states: { loading: {}; ready: {}; retried: {} }
}
const followBase = { from: ['filter'] as const, args: (d: PageData) => ({ filter: d.filter }) } as const
if (typeof followBase.from === 'object') {
  void followBase.from
}
export const s = defineNet<Net>().state<Shape, { type: 'SAVE' }>()({
  data: { filter: '', items: [] },
  initial: 'loading',
  arms: ({ single }) => ({
    retry: single({ ...tpl.armBase, expired: () => ({ at: 'retried' }) }),
  }),
  states: {
    loading: {
      loads: (load) => ({
        page: load({ ...recentPage, done: (res) => ({ data: { filter: '', items: res.ok ? res.value : [] }, at: 'ready' }) }),
      }),
    },
    ready: {
      follows: (follow) => ({
        docs: follow({ ...followBase, feature: 'docs', view: 'list', updated: (res) => ({ data: { items: res } }) }),
      }),
      on: {
        SAVE: (_, { arm }) => {
          arm('retry')
        },
      },
    },
    retried: {},
  },
})`,
        beside,
      )
      strictEqual(g!.complete, true, messages(g!).join('; '))
      deepStrictEqual(g!.findings, [])
      deepStrictEqual(g!.loads, ['page in loading: work, from filter'])
      deepStrictEqual(g!.follows, ['docs in ready: docs list, from filter'])
      deepStrictEqual(g!.arms, [{ name: 'retry', in: '', kind: 'single', after: '250ms', whenArmed: 'ignore' }])
      deepStrictEqual(g!.moves, [
        { from: 'anywhere', on: 'retry (expired)', to: ['retried'] },
        { from: 'loading', on: 'page (done)', to: ['ready'] },
      ])
    },
  ],
  [
    'follows const object-literal spreads in on, internal, answers, states, and definitions while scanning reaches and arms',
    () => {
      const beside = {
        'shared.ts': `
import type { Scope } from '${door}'
export type SharedNet = { here: { svc: { events: { type: 'PONG' }; asks: {} } }; peers: {}; views: {} }
export type SharedShape = { states: { a: {}; b: {} } }
export const sharedOn = Object.freeze({
  PING: (_ev: { type: 'PING' }, { arm, tell }: Scope<SharedShape, 'a', { type: 'PING' } | { type: 'GO' }, { type: 'TICK' }>) => {
    arm('t')
    tell('svc', { type: 'PONG' })
  },
})
export const frozenDef = Object.freeze({
  initial: 'a' as const,
  on: Object.freeze({ GO: () => ({ at: 'b' as const }) }),
  states: Object.freeze({ a: Object.freeze({}), b: Object.freeze({}) }),
})
`,
      }
      const [g, rootSpread, frozenExportSpread] = graphsIn(
        `
import { frozenDef, sharedOn, type SharedNet, type SharedShape } from './shared.ts'
const sharedInternal = { TICK: () => ({ at: 'b' as const }) }
const sharedAnswers = { GET: () => 42 }
const sharedSub = { on: { ...sharedOn } }
const sharedStates = { b: {} }
export const s = defineNet<SharedNet>().state<SharedShape, { type: 'PING' } | { type: 'GO' }, { GET: { args: {}; answer: number } }, { type: 'TICK' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single(${timer()}) }),
  internal: { ...sharedInternal },
  answers: { ...sharedAnswers },
  states: {
    a: { ...sharedSub, on: { ...sharedOn, GO: () => ({ at: 'b' }) } },
    ...sharedStates,
  },
})
const baseDef = {
  initial: 'a' as const,
  on: { GO: () => ({ at: 'b' as const }) },
  states: { a: {}, b: {} },
}
export const rootSpread = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({ ...baseDef })
export const frozenExportSpread = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({ ...frozenDef })`,
        beside,
      )
      strictEqual(g!.complete, true, messages(g!).join('; '))
      deepStrictEqual(g!.findings, [])
      deepStrictEqual(g!.answers, ['GET'])
      deepStrictEqual(g!.reaches, ["arm 't'", "tell 'svc'"])
      deepStrictEqual(g!.moves, [
        { from: 'anywhere', on: 'TICK', to: ['b'] },
        { from: 'a', on: 'GO', to: ['b'] },
      ])
      strictEqual(rootSpread!.complete, true, messages(rootSpread!).join('; '))
      deepStrictEqual(rootSpread!.findings, [])
      deepStrictEqual(rootSpread!.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      strictEqual(frozenExportSpread!.complete, true, messages(frozenExportSpread!).join('; '))
      deepStrictEqual(frozenExportSpread!.findings, [])
      deepStrictEqual(frozenExportSpread!.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
    },
  ],
  [
    'enforces right-wins precedence, overwritten inline getters, nested/DAG spreads, diamond DAG memoization, and cycle safety',
    () => {
      const diamondLines = [
        `type GoHandler = { GO: () => { at: 'b' } }`,
        `type DynHandler = { GO?: () => { at?: 'a' | 'b' } }`,
        `const a0: GoHandler = { GO: () => ({ at: 'b' as const }) }`,
        ...Array.from({ length: 30 }, (_, i) => `const a${i + 1}: GoHandler = { ...a${i}, ...a${i} }`),
        `declare const dynSpread: DynHandler`,
        `const u0: DynHandler = { ...dynSpread }`,
        ...Array.from({ length: 30 }, (_, i) => `const u${i + 1}: DynHandler = { ...u${i}, ...u${i} }`),
      ].join('\n')
      const [rightWins, dag, cyclic, overwrittenGetter, diamond, unreadDiamond] = graphsIn(`
import type { Scope } from '${door}'
type Shape = { arms: { kept: 'single'; dead: 'single' }; states: { a: {}; b: {}; c: {} } }
type OnScope = Scope<Shape, '', { type: 'GO' } | { type: 'CLEAR' }, never>
const baseOn = {
  GO: (_ev: { type: 'GO' }, { arm }: OnScope) => {
    arm('dead')
    return { at: 'c' as const }
  },
}
const overrideOn = {
  GO: (_ev: { type: 'GO' }, { arm }: OnScope) => {
    arm('kept')
    return { at: 'b' as const }
  },
}
export const rightWins = state<Shape, { type: 'GO' } | { type: 'CLEAR' }>()({
  initial: 'a',
  arms: ({ single }) => ({ kept: single(${timer()}), dead: single(${timer()}) }),
  on: {
    GO: (_ev, { arm }) => {
      arm('dead')
      return { at: 'c' }
    },
    ...baseOn,
    ...overrideOn,
    CLEAR: () => ({ at: 'c' }),
    ...{ CLEAR: undefined },
  },
  states: { a: {}, b: {}, c: {} },
})
const leaf = { from: ['x'] as const }
const left = { ...leaf, args: (d: { x: number }) => d.x }
const right = { ...leaf, work: (x: number) => Promise.resolve(x) }
export const dag = state<{ data: { x: number }; states: { a: {}; b: {} } }>()({
  data: { x: 0 },
  initial: 'a',
  states: {
    a: { loads: (load) => ({ item: load({ ...left, ...right, done: () => ({ at: 'b' }) }) }) },
    b: {},
  },
})
const cycA: { GO?: () => void } = { ...cycB }
const cycB: { GO?: () => void } = { ...cycA }
export const cyclic = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { ...cycA } }, b: {} },
})
export const overwrittenGetter = state<{ states: { a: {}; b: {}; c: {} } }, { type: 'GO' }>()({
  initial: 'a',
  on: {
    get GO() {
      return () => ({ at: 'c' as const })
    },
    GO: () => ({ at: 'b' as const }),
  },
  states: { a: {}, b: {}, c: {} },
})
${diamondLines}
export const diamond = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({
  initial: 'a',
  on: { ...a30 },
  states: { a: {}, b: {} },
})
export const unreadDiamond = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({
  initial: 'a',
  on: { ...u30 },
  states: { a: {}, b: {} },
})`)
      strictEqual(rightWins!.complete, true, messages(rightWins!).join('; '))
      deepStrictEqual(rightWins!.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(messages(rightWins!), ['c is never entered', 'nothing arms dead'])
      strictEqual(dag!.complete, true, messages(dag!).join('; '))
      deepStrictEqual(dag!.findings, [])
      deepStrictEqual(dag!.loads, ['item in a: work, from x'])
      strictEqual(cyclic!.complete, false)
      ok(
        messages(cyclic!).some((m) => m.includes('spread in on in a could not be statically read')),
        messages(cyclic!).join('; '),
      )
      strictEqual(overwrittenGetter!.complete, true, messages(overwrittenGetter!).join('; '))
      deepStrictEqual(overwrittenGetter!.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      deepStrictEqual(messages(overwrittenGetter!), ['c is never entered'])
      strictEqual(diamond!.complete, true, messages(diamond!).join('; '))
      deepStrictEqual(diamond!.findings, [])
      deepStrictEqual(diamond!.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
      strictEqual(unreadDiamond!.complete, false)
      deepStrictEqual(dead(messages(unreadDiamond!)), [])
    },
  ],
  [
    'scans positional scope parameters in spread-in handlers even without contextual Scope typing',
    () => {
      const [gOn, gScope, gRunAndExpired, gDone] = graphsIn(`
type Net = { here: { svc: { events: { type: 'PONG' }; asks: {} } }; peers: {}; views: {} }
type TimedShape = { arms: { t: 'single' }; states: { a: {}; b: {} } }
const sharedOn = {
  GO: (_ev: { type: 'GO' }, { arm }: { arm: (name: 't') => void }) => {
    arm('t')
    return { at: 'b' as const }
  },
}
export const gOn = state<TimedShape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single(${timer()}) }),
  on: { ...sharedOn },
  states: { a: {}, b: {} },
})
const sharedScopeOn = {
  GO: (
    _ev: { type: 'GO' },
    scope: { arm: (name: 't') => void; tell: (to: 'svc', ev: { type: 'PONG' }) => void },
  ) => {
    scope.arm('t')
    scope.tell('svc', { type: 'PONG' })
    return { at: 'b' as const }
  },
}
export const gScope = defineNet<Net>().state<TimedShape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single(${timer()}) }),
  on: { ...sharedScopeOn },
  states: { a: {}, b: {} },
})
const sharedEntered = {
  entered: ({ arm }: { arm: (name: 't') => void }) => {
    arm('t')
    return undefined
  },
}
const sharedExpired = {
  after: 100,
  expired: ({ arm }: { arm: (name: 'u') => void }) => {
    arm('u')
    return { at: 'b' as const }
  },
}
export const gRunAndExpired = state<{ arms: { t: 'single'; u: 'single' }; states: { a: {}; b: {} } }, never>()({
  initial: 'a',
  arms: ({ single }) => ({ t: single({ ...sharedExpired }), u: single(${timer()}) }),
  ...sharedEntered,
  states: { a: {}, b: {} },
})
const sharedLoad = {
  from: ['x'] as const,
  work: async () => 1,
  done: (_out: unknown, scope: { arm: (name: 't') => void }) => {
    const { arm } = scope
    arm('t')
    return { at: 'b' as const }
  },
}
export const gDone = state<{ arms: { t: 'single' }; data: { x: number }; states: { a: {}; b: {} } }, never>()({
  data: { x: 0 },
  initial: 'a',
  arms: ({ single }) => ({ t: single(${timer()}) }),
  states: {
    a: { loads: (load) => ({ item: load({ ...sharedLoad }) }) },
    b: {},
  },
})`)
      for (const g of [gOn!, gScope!, gRunAndExpired!, gDone!]) {
        strictEqual(g.complete, true, `${g.title}: ${messages(g).join('; ')}`)
        deepStrictEqual(g.findings, [], g.title)
      }
      deepStrictEqual(gOn!.reaches, ["arm 't'"])
      deepStrictEqual(gScope!.reaches, ["arm 't'", "tell 'svc'"])
      deepStrictEqual(gRunAndExpired!.reaches, ["arm 'u'", "arm 't'"])
      deepStrictEqual(gDone!.reaches, ["arm 't'"])
    },
  ],
  [
    'plain answers objects with answer/next fields do not emit false dynamic move targets while real answered() does',
    () => {
      const [_other, plain, fakeInterface, numAns, stateAns, realAnswered] = graphsIn(`
declare const someStr: string
interface Answered { answer: number; next: { at: string } }
const other = state<{ states: { x: {} } }>()({ initial: 'x', states: { x: {} } })
declare const plainFn: () => { answer: number; next: { at: string } }
declare const fakeFn: () => Answered
declare const numFn: () => number
declare const stateFn: () => typeof other
declare const realFn: () => ReturnType<typeof answered<number, { at: 'b' }>>
export const plainAns = state<
  { states: { a: {}; b: {} } },
  never,
  { Q: { args: {}; answer: { answer: number; next: { at: string } } } }
>()({
  initial: 'a',
  answers: { Q: plainFn },
  states: { a: {}, b: {} },
})
export const fakeAns = state<
  { states: { a: {}; b: {} } },
  never,
  { Q: { args: {}; answer: Answered } }
>()({
  initial: 'a',
  answers: { Q: fakeFn },
  states: { a: {}, b: {} },
})
export const numAnsState = state<
  { states: { a: {}; b: {} } },
  never,
  { Q: { args: {}; answer: number } }
>()({
  initial: 'a',
  answers: { Q: numFn },
  states: { a: {}, b: {} },
})
export const stateAnsState = state<
  { states: { a: {}; b: {} } },
  never,
  { Q: { args: {}; answer: typeof other } }
>()({
  initial: 'a',
  answers: { Q: stateFn },
  states: { a: {}, b: {} },
})
export const realAns = state<
  { states: { a: {}; b: {} } },
  never,
  { Q: { args: {}; answer: number } }
>()({
  initial: 'a',
  answers: { Q: realFn },
  states: { a: {}, b: {} },
})`)
      for (const g of [plain!, fakeInterface!, numAns!, stateAns!]) {
        deepStrictEqual(
          messages(g).filter((m) => m.includes('dynamic') || m.includes('moves of')),
          [],
          g.title,
        )
        deepStrictEqual(g.moves, [], g.title)
      }
      deepStrictEqual(realAnswered!.moves, [{ from: 'anywhere', on: 'Q (answering)', to: ['b'] }])
    },
  ],
  [
    'arm(helper()) follows helper return values without being gated by hasStaticTarget',
    () => {
      const [g] = graphsIn(`
const pickTimer = (): string => 'top'
export const s = state<{ arms: { top: 'single' }; states: { a: {} } }, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ top: single(${timer()}) }),
  on: { GO: (_, { arm }) => { arm(pickTimer() as 'top') } },
  states: { a: {} },
})`)
      deepStrictEqual(g!.findings, [])
      deepStrictEqual(g!.arms, [{ name: 'top', in: '', kind: 'single', after: '100ms', whenArmed: 'restart' }])
    },
  ],
  [
    'readerNoted and typeNotes are keyed by handler table without dropping shared messages or duplicating any-notes',
    () => {
      const [sharedMsg, loadDone, answerAny] = graphsIn(`
declare const anyOn: any
declare const dynAny: () => any
export const s = state<{ states: { a: {}; b: {} } }, { type: 'TICK' }, {}, { type: 'TICK' }>()({
  initial: 'a',
  on: { TICK: () => anyOn },
  internal: { TICK: dynAny },
  states: { a: {}, b: {} },
})
export const loadAny = state<{ states: { a: {} } }>()({
  initial: 'a',
  loads: (load) => ({ p: load({ work: async () => 1, done: () => anyOn }) }),
  states: { a: {} },
})
export const ansAny = state<{ states: { a: {} } }, never, { Q: { args: {}; answer: number } }>()({
  initial: 'a',
  answers: { Q: () => anyOn },
  states: { a: {} },
})`)
      deepStrictEqual(messages(sharedMsg!), [
        'could not statically read moves of TICK (returns any)',
        'could not statically read moves of TICK: anyOn is any; give it a type that names the state names it moves to',
        'could not statically read TICK',
        'b may be entered by TICK, which could not be read',
      ])
      deepStrictEqual(messages(loadDone!), [
        'could not statically read moves of p (done): anyOn is any; give it a type that names the state names it moves to',
      ])
      deepStrictEqual(messages(answerAny!), [
        'could not statically read moves of Q (answering): anyOn is any; give it a type that names the state names it moves to',
      ])
    },
  ],
  [
    'held-back dead-state findings use exact frontier provenance, never blame readable handlers, include co-located unreadable tables, and skip dynamic initial(data)',
    () => {
      const [
        compound,
        frontierCut,
        unarmedTimer,
        armedTimerAndHandler,
        unreadStatesWithReadableOn,
        spreadStates,
        spreadOn,
        colocatedTable,
        dynInit,
        unreadInit,
        castAnyOn,
        namedAnyOn,
        castAnyLoadDone,
        castAnyAnswerNext,
        nonHelperLoadEntry,
        computedLoadEntry,
        nonHelperArmEntry,
        nonFnRunAndExpired,
        emptyKeyAnyOn,
        castAnyKnownTarget,
      ] = graphsIn(`
declare const anyAt: any
declare const pickInit: () => string
declare const makeStates: () => any
declare const dynLoads: any
declare const dynKey: string
function sneaky(): any { return {} }
export const compound = state<{
  states: {
    idle: {}
    deadOuter: { states: { childA: {}; childB: {} } }
  }
}, { type: 'GO' }>()({
  initial: 'idle',
  states: {
    idle: { on: { GO: () => ({ at: anyAt }) } },
    deadOuter: { initial: 'childA', states: { childA: {}, childB: {} } },
  },
})
export const frontierCut = state<{
  states: { idle: {}; dead: {} }
}, { type: 'GO' } | { type: 'RETRY' }>()({
  initial: 'idle',
  states: {
    idle: { on: { GO: () => ({ at: anyAt }) } },
    dead: { on: { RETRY: () => ({ at: anyAt }) } },
  },
})
export const unarmedTimer = state<{
  states: { live: { arms: { t: 'single' } }; dead: {} }
}, { type: 'GO' }>()({
  initial: 'live',
  states: {
    live: {
      arms: ({ single }) => ({ t: single({ after: 10, expired: () => ({ at: anyAt }) }) }),
      on: { GO: () => ({ at: anyAt }) },
    },
    dead: {},
  },
})
export const armedTimerAndHandler = state<{
  states: { live: { arms: { t: 'single' } }; dead: {} }
}, { type: 'GO' }>()({
  initial: 'live',
  states: {
    live: {
      arms: ({ single }) => ({ t: single({ after: 10, expired: () => ({ at: anyAt }) }) }),
      on: { GO: (_, { arm }) => (arm('t'), { at: anyAt }) },
    },
    dead: {},
  },
})
export const unreadStatesWithReadableOn = state<{
  states: { a: {}; b: {} }
}, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => {} },
  states: makeStates(),
})
export const spreadStates = state<{
  states: { a: {}; b: {} }
}, never>()({
  initial: 'a',
  states: { a: {}, ...makeStates() },
})
export const spreadOn = state<{
  states: { a: {}; b: {} }
}, { type: 'GO' }>()({
  initial: 'a',
  on: { ...makeStates() },
  states: { a: {}, b: {} },
})
export const colocatedTable = state<{
  states: { live: {}; dead: {} }
}, { type: 'GO' }>()({
  initial: 'live',
  states: {
    live: {
      on: { GO: () => ({ at: anyAt }) },
      loads: dynLoads,
    },
    dead: {},
  },
})
export const dynInit = state<{
  data: { ok: boolean }
  states: { a: {}; b: {} }
}, never>()({
  data: { ok: true },
  initial: () => pickInit() as 'a' | 'b',
  states: { a: {}, b: {} },
})
export const unreadInit = state<{
  data: { ok: boolean }
  states: { a: {}; b: {} }
}, never>()({
  data: { ok: true },
  initial: () => anyAt,
  states: { a: {}, b: {} },
})
export const castAnyOn = state<{
  states: { a: {}; b: {} }
}, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => ({} as any) },
  states: { a: {}, b: {} },
})
export const namedAnyOn = state<{
  states: { a: {}; b: {} }
}, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: sneaky },
  states: { a: {}, b: {} },
})
export const castAnyLoadDone = state<{
  states: { a: {}; b: {} }
}, never>()({
  initial: 'a',
  loads: (load) => ({ got: load({ work: () => 1, done: () => ({} as any) }) }),
  states: { a: {}, b: {} },
})
export const castAnyAnswerNext = state<{
  states: { a: {}; b: {} }
}, never, { Q: { args: {}; answer: number } }>()({
  initial: 'a',
  answers: { Q: () => answered(1, {} as any) },
  states: { a: {}, b: {} },
})
export const nonHelperLoadEntry = state<{
  states: { a: {}; b: {} }
}, never>()({
  initial: 'a',
  loads: () => ({ bad: makeStates() }),
  states: { a: {}, b: {} },
})
export const computedLoadEntry = state<{
  states: { a: {}; b: {} }
}, never>()({
  initial: 'a',
  loads: () => ({ [dynKey]: makeStates() }),
  states: { a: {}, b: {} },
})
export const nonHelperArmEntry = state<{
  states: { live: { arms: { t: 'single'; bad: 'single' } }; dead: {} }
}, { type: 'GO' }>()({
  initial: 'live',
  states: {
    live: {
      arms: ({ single }) => ({ t: single(${timer(10)}), bad: single(makeStates()) }),
      on: { GO: () => {} },
    },
    dead: {},
  },
})
export const nonFnRunAndExpired = state<{
  arms: { t: 'single' }
  states: { live: {}; dead: {} }
}, never>()({
  initial: 'live',
  arms: ({ single }) => ({ t: single({ after: 10, expired: 1 }) }),
  states: { live: { run: 1 }, dead: {} },
})
export const emptyKeyAnyOn = state<{
  states: { a: {}; b: {} }
}, { type: '' }>()({
  initial: 'a',
  on: { '': () => ({} as any) },
  states: { a: {}, b: {} },
})
export const castAnyKnownTarget = state<{
  states: { a: {}; b: {}; c: {} }
}, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => ({ at: 'b' } as any) },
  states: { a: {}, b: {}, c: {} },
})`)
      const held = (g: typeof compound & {}) =>
        g.findings.filter((f) => f.message.includes('may be entered by')).map((f) => [f.kind, f.message])

      // Compound held-back state lists only `deadOuter`, not its already-contained children.
      deepStrictEqual(held(compound!), [
        ['uncertain', 'deadOuter may be entered by GO in idle, which could not be read'],
      ])
      // Exact frontier cut: unreadable RETRY inside `dead` is NOT blamed for holding back `dead` itself.
      deepStrictEqual(held(frontierCut!), [['uncertain', 'dead may be entered by GO in idle, which could not be read']])
      // Unarmed timer `t` cannot fire, so `t (expired)` is NOT blamed alongside `GO`.
      deepStrictEqual(held(unarmedTimer!), [
        ['uncertain', 'dead may be entered by GO in live, which could not be read'],
      ])
      // Armed timer `t` AND unreadable `GO` are both on the frontier, so both are named.
      deepStrictEqual(held(armedTimerAndHandler!), [
        ['uncertain', 'dead may be entered by GO in live, t (expired) in live, which could not be read'],
      ])
      // Unreadable `states` table (or spread in `states` / `on`) blames the unreadable table cleanly.
      deepStrictEqual(held(unreadStatesWithReadableOn!), [
        ['uncertain', 'b may be entered by states, which could not be read'],
      ])
      deepStrictEqual(held(spreadStates!), [['uncertain', 'b may be entered by states, which could not be read']])
      deepStrictEqual(held(spreadOn!), [['uncertain', 'b may be entered by on, which could not be read']])
      // Co-located unreadable `on.GO` and `loads` in `live` are BOTH named (loads is not silently dropped).
      deepStrictEqual(held(colocatedTable!), [
        ['uncertain', 'dead may be entered by GO in live, loads in live, which could not be read'],
      ])
      // Dynamic initial(data) — both union-typed and truly unreadable (`initialOf === 'any'`) — emits no held-back finding.
      deepStrictEqual(held(dynInit!), [])
      strictEqual(unreadInit!.initials[''], 'any')
      deepStrictEqual(held(unreadInit!), [])
      // Any-returning handlers (cast-to-any, named any function, load done, answered(..., any)) always record provenance.
      deepStrictEqual(held(castAnyOn!), [['uncertain', 'b may be entered by GO, which could not be read']])
      deepStrictEqual(held(namedAnyOn!), [['uncertain', 'b may be entered by GO, which could not be read']])
      deepStrictEqual(held(castAnyLoadDone!), [
        ['uncertain', 'b may be entered by got (done), which could not be read'],
      ])
      deepStrictEqual(held(castAnyAnswerNext!), [
        ['uncertain', 'b may be entered by Q (answering), which could not be read'],
      ])
      // Non-helper table entries name the specific entry (`loads.bad`), while computed keys fall back to `loads`,
      // and undeclared arm entries mark declared timers (unarmed here) rather than blaming the enclosing state.
      deepStrictEqual(held(nonHelperLoadEntry!), [
        ['uncertain', 'b may be entered by loads.bad, which could not be read'],
      ])
      deepStrictEqual(held(computedLoadEntry!), [['uncertain', 'b may be entered by loads, which could not be read']])
      deepStrictEqual(held(nonHelperArmEntry!), [])
      ok(messages(nonHelperArmEntry!).includes('dead is never entered'))
      // Non-function `run` and `expired` (half-written / ill-typed code) fall back cleanly without crashing.
      deepStrictEqual(held(nonFnRunAndExpired!), [
        ['uncertain', 'dead may be entered by run in live, t (expired), which could not be read'],
      ])
      // Empty-string handler key falls back to `siteLabel(at)` instead of rendering a blank blame label.
      deepStrictEqual(held(emptyKeyAnyOn!), [['uncertain', 'b may be entered by this state, which could not be read']])
      // Cast-to-any with a known target (`{ at: 'b' } as any`) keeps `b` known-live and only holds back `c`.
      deepStrictEqual(held(castAnyKnownTarget!), [['uncertain', 'c may be entered by GO, which could not be read']])
    },
  ],
])
