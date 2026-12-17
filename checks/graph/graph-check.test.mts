// Core static graph extraction: states, moves, tables, reachability, timers, aliases, titles, the outline the text
// is, and the bounds a reading is held to.
//
//   node --test checks/graph/graph-check.test.mts
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { formatGraphs, type StateGraph } from '../../graph/index.ts'
import { graphText } from '../../graph/text.ts'
import { analyseGraphs, readWithoutEnd } from './analyser.mts'
import { run } from './cases.mts'
import {
  dead,
  door,
  findingsIn,
  graphsIn,
  messages,
  onBothKernels,
  root,
  runCli,
  strictGraphsIn,
  tsconfig,
  written,
} from './graph-helpers.mts'

/**
 * A state `s` declaring a call `x` and a timer `t`, entered from `idle` by `GO`, with `events` beside `GO`, what `s`
 * holds written into it, the states `inner` inside it, the `internal` events of the definition and the handlers `on`
 * the root holds.
 */
const inS = (events: string, s: string, inner = '{ a: {}, b: {} }', internal = 'never', on = ''): string => `
type T = {
  data: { k: boolean }
  states: { idle: {}; s: { calls: { x: 'single' }; arms: { t: 'single' }; states: { a: {}; b: {} } }; got: {}; late: {} }
}
export const g = state<T, { type: 'GO' } | ${events}, {}, ${internal}>()({
  data: { k: false },
  initial: 'idle',${on ? `\n  on: { ${on} },` : ''}
  states: {
    idle: { on: { GO: () => ({ at: 's' }) } },
    s: {
      initial: 'a',
      calls: ({ single }) => ({ x: single({ work: async () => 1, done: () => ({ at: 'got' }) }) }),
      arms: ({ single }) => ({ t: single({ after: 5, expired: () => ({ at: 'late' }) }) }),
      ${s}
      states: ${inner},
    },
    got: {},
    late: {},
  },
})`

await run([
  // holds: graph.found-by-type
  [
    'detects states built with hostState, inline defineNet<Net>().state, and bare state() by resolved State return type',
    () => {
      const file = join(root, 'checks', 'graph', 'graphs', 'custom-alias.mts')
      const all = analyseGraphs([file], { tsconfig })
      const graphs = all.get(file) ?? []
      strictEqual(graphs.length, 3, formatGraphs(graphs))
      deepStrictEqual(
        graphs.map((g) => g.title),
        ['SettingsShape', 'InlineShape', 'Shape'],
      )
      deepStrictEqual(graphs[0]!.states, ['ready', 'saving'])
      deepStrictEqual(graphs[0]!.answers, ['GET'])
      deepStrictEqual(graphs[0]!.findings, [])
      deepStrictEqual(graphs[1]!.reaches, ["tell 'host/settings'"])
      deepStrictEqual(graphs[1]!.findings, [])
      deepStrictEqual(graphs[2]!.findings, [])
    },
  ],
  [
    'a reading that does not end fails the case it is read in, saying why and where it was, and the reading after it is answered',
    () => {
      const bounds = { cpuCeilingMs: 2_000, idleMs: 2_000 }
      throws(
        () => readWithoutEnd('spin', bounds),
        (error: Error) => {
          ok(
            /^reading one that goes round without end spent \d+s of CPU without coming to an end\n {2}it was at:\n/.test(
              error.message,
            ),
            error.message,
          )
          ok(error.message.includes('analyser.mts'), error.message)
          return true
        },
      )
      throws(
        () => readWithoutEnd('block', bounds),
        /^Error: reading one that waits without end did no work for 2s: it is waiting on what never comes$/,
      )
      throws(
        () => analyseGraphs([join(root, 'does-not-exist.ts')]),
        (error: Error) => {
          ok(error.message.includes('No such file'), error.message)
          ok(error.stack?.includes('graph/index.ts'), error.stack)
          return true
        },
      )
      deepStrictEqual(runCli(), {
        out: '',
        err: 'Name a file to print its graphs, or give [--tsconfig <path>] [--check] [--strict] [--json] [--compose] [--closed] [--unused] <file...>.\n',
        status: 1,
      })
    },
  ],
  [
    '--tsconfig resolves custom path aliases in external projects',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-tsconfig-'))
      try {
        writeFileSync(
          join(work, 'net.ts'),
          `import { defineNet } from '${door}'\nexport const hostState = defineNet<{ here: { 'host/a': { events: { type: 'PING' } } }; peers: {}; views: {} }>().state\n`,
        )
        writeFileSync(
          join(work, 'machine.ts'),
          `import { hostState } from '#generated/net'\ntype Panel = { data: { n: number } }\nexport const panel = hostState<Panel, { type: 'GO' }>()({ data: { n: 0 }, on: { GO: (_, { tell }) => { tell('host/a', { type: 'PING' }) } } })\n`,
        )
        writeFileSync(
          join(work, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              strict: true,
              target: 'ES2023',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              allowImportingTsExtensions: true,
              noEmit: true,
              skipLibCheck: true,
              paths: { '#generated/net': ['./net.ts'] },
            },
            include: ['*.ts'],
          }),
        )
        const r1 = runCli('--tsconfig', join(work, 'tsconfig.json'), join(work, 'machine.ts'))
        strictEqual(r1.status, 0, r1.err)
        ok(
          r1.out.includes('Panel') && r1.out.includes("reaches: tell 'host/a'") && r1.out.includes('findings: none'),
          r1.out,
        )
        const r2 = runCli(`--tsconfig=${join(work, 'tsconfig.json')}`, join(work, 'machine.ts'))
        strictEqual(r2.status, 0, r2.err)
        strictEqual(r2.out, r1.out)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  // holds: graph.reaches
  [
    'recognizes scope.<verb>(...) and scope.child(...) without false positives on Function.prototype.call',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-scope-verbs-'))
      try {
        const file = join(work, 'scope-verbs.ts')
        writeFileSync(
          file,
          `
import { defineNet } from '${door}'
type Net = {
  here: { svc: { events: { type: 'PING' }; asks: { GET: { args: {}; answer: string } } } }
  peers: { audit: { events: { type: 'LOG' } } }
  views: {}
}
const state = defineNet<Net>().state
const kid = state<{}, { type: 'HI' }>()({ on: { HI: () => {} } })
type PanelShape = { arms: { t: 'single' }; data: { flag: boolean } }
export const panel = state<PanelShape, { type: 'GO' } | { type: 'STOP' }>()({
  data: { flag: false },
  starts: (start) => ({ kid: start({ state: kid }) }),
  loads: (load) => ({ got: load({ work: async () => 1, done: () => {} }) }),
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => {} }) }),
  run: (run) =>
    run({
      work: async (_, { ask }) => {
        await ask('svc', 'GET', {})
      },
    }),
  on: {
    GO: (_ev, scope) => {
      void Object.prototype.hasOwnProperty.call(scope.data, 'flag')
      const kidHandle = scope.child('kid')
      scope.tell('svc', { type: 'PING' })
      scope.tell(kidHandle, { type: 'HI' })
      scope.tell({ peer: 'audit' }, { type: 'LOG' })
      scope.reload('got')
      scope.arm('t')
    },
    STOP: (_ev, scope) => {
      scope.disarm('t')
    },
  },
})
`,
        )
        const all = analyseGraphs([file], { tsconfig })
        const graphs = all.get(file) ?? []
        strictEqual(graphs.length, 2, formatGraphs(graphs))
        const panelGraph = graphs[1]!
        deepStrictEqual(panelGraph.reaches, [
          "ask 'svc'",
          "tell 'svc'",
          "tell its 'kid'",
          "tell { peer: 'audit' }",
          "reload 'got'",
          "arm 't'",
          "disarm 't'",
        ])
        deepStrictEqual(panelGraph.findings, [])
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'inspects entered at root and in substates, recording reaches with findings: none',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-setup-'))
      try {
        const file = join(work, 'setup.ts')
        writeFileSync(
          file,
          `
import { defineNet } from '${door}'
type Net = {
  here: { svc: { events: { type: 'PING' } } }
  peers: { audit: { events: { type: 'LOG' } } }
  views: {}
}
const state = defineNet<Net>().state
type WatcherShape = {
  arms: { idle: 'single' }
  states: { active: {}; paused: {} }
}
export const watcher = state<WatcherShape, { type: 'PAUSE' } | { type: 'RESUME' }>()({
  initial: 'active',
  arms: ({ single }) => ({ idle: single({ after: 10, expired: () => {} }) }),
  entered({ tell }) {
    tell('svc', { type: 'PING' })
    return undefined
  },
  on: {
    PAUSE: () => ({ at: 'paused' }),
    RESUME: () => ({ at: 'active' }),
  },
  states: {
    active: {
      entered: (scope) => {
        scope.tell({ peer: 'audit' }, { type: 'LOG' })
        scope.arm('idle')
        return undefined
      },
    },
    paused: {},
  },
})
`,
        )
        const all = analyseGraphs([file], { tsconfig })
        const graphs = all.get(file) ?? []
        strictEqual(graphs.length, 1, formatGraphs(graphs))
        const g = graphs[0]!
        deepStrictEqual(g.reaches, ["tell 'svc'", "tell { peer: 'audit' }", "arm 'idle'"])
        deepStrictEqual(g.findings, [])
        ok(g.text.includes('findings: none'), g.text)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    "inspects timers (with and without a move, whenArmed: 'ignore', keyed, transitions) and flags unused timers",
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-arms-'))
      try {
        const file = join(work, 'arms.ts')
        writeFileSync(
          file,
          `
import { state } from '${door}'
type Shape = {
  data: { count: number }
  arms: { pulse: 'single'; timeout: 'single'; backoff: { single: 'at arm' }; flash: 'each'; unused: 'single' }
  states: { active: {}; timedOut: {} }
}
export const timed = state<Shape, { type: 'GO' } | { type: 'STOP' }>()({
  data: { count: 0 },
  initial: 'active',
  arms: ({ single, each }) => ({
    pulse: single({ after: 300, expired: () => {} }),
    timeout: single({ after: 5000, expired: () => ({ at: 'timedOut' }) }),
    backoff: single({ whenArmed: 'ignore', expired: ({ data }) => ({ data: { count: data.count + 1 } }) }),
    flash: each({ after: 200, expired: ({ data }) => ({ data: { count: data.count + 1 } }) }),
    unused: single({ after: 100, expired: () => {} }),
  }),
  on: {
    GO: (_, { arm }) => {
      arm('pulse')
      arm('timeout')
      arm('backoff', 250)
      arm('flash', 'k')
    },
    STOP: (_, { disarm }) => {
      disarm('pulse')
      disarm('flash', 'k')
    },
  },
  states: {
    active: {},
    timedOut: {},
  },
})
`,
        )
        const all = analyseGraphs([file], { tsconfig })
        const graphs = all.get(file) ?? []
        strictEqual(graphs.length, 1, formatGraphs(graphs))
        const g = graphs[0]!
        // `unused`, which nothing arms, is not among what the state arms: its finding says so.
        deepStrictEqual(g.arms, [
          { name: 'pulse', in: '', kind: 'single', after: '300ms', whenArmed: 'restart' },
          { name: 'timeout', in: '', kind: 'single', after: '5000ms', whenArmed: 'restart' },
          { name: 'backoff', in: '', kind: 'single', after: 'ms at arm', whenArmed: 'ignore' },
          { name: 'flash', in: '', kind: 'each', after: '200ms', whenArmed: 'restart' },
        ])
        deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'timeout (expired)', to: ['timedOut'] }])
        ok(g.stays.includes('backoff (expired)'), g.stays.join(', '))
        ok(g.stays.includes('flash (expired)'), g.stays.join(', '))
        deepStrictEqual(g.reaches, [
          "arm 'pulse'",
          "arm 'timeout'",
          "arm 'backoff'",
          "arm 'flash'",
          "disarm 'pulse'",
          "disarm 'flash'",
        ])
        // `timedOut` is entered by `timeout (expired)`, so only `unused` is flagged as never armed.
        deepStrictEqual(messages(g), ['nothing arms unused'])
        ok(g.text.split('\n').includes('  arms pulse: 300ms, single'), g.text)
        ok(g.text.split('\n').includes('  arms backoff: ms at arm, single, ignored while armed'), g.text)
        ok(g.text.split('\n').includes('  arms flash: 200ms, each'), g.text)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'reads a timer whose options are in parentheses or under satisfies as it reads one written plainly, so a timer nothing arms is still found',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-arms-written-'))
      try {
        const file = join(work, 'arms.ts')
        writeFileSync(
          file,
          `
import { state } from '${door}'
type Arm = { after?: number; whenArmed?: 'restart' | 'ignore'; expired: () => void }
export const none = state<{ arms: { bare: { single: 'at arm' }; dead: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ bare: single({ expired: () => {} }), dead: single({ after: 100, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { arm('bare', 10) } },
})
export const wrapped = state<{ arms: { inParens: 'single'; twice: { single: 'at arm' }; dead: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({
    inParens: single(({ after: 100, expired: () => {} })),
    twice: single(((({ whenArmed: 'ignore', expired: () => {} }) satisfies Arm))),
    dead: single({ after: 100, expired: () => {} }),
  }),
  on: { GO: (_, { arm }) => { arm('inParens'); arm('twice', 10) } },
})
`,
        )
        const graphs = analyseGraphs([file], { tsconfig }).get(file) ?? []
        strictEqual(graphs.length, 2, formatGraphs(graphs))
        // A timer nothing arms is not among what the state arms: its finding says so.
        deepStrictEqual(graphs[0]!.arms, [
          { name: 'bare', in: '', kind: 'single', after: 'ms at arm', whenArmed: 'restart' },
        ])
        deepStrictEqual(messages(graphs[0]!), ['nothing arms dead'])
        deepStrictEqual(graphs[1]!.arms, [
          { name: 'inParens', in: '', kind: 'single', after: '100ms', whenArmed: 'restart' },
          { name: 'twice', in: '', kind: 'single', after: 'ms at arm', whenArmed: 'ignore' },
        ])
        deepStrictEqual(messages(graphs[1]!), ['nothing arms dead'])
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'reads the moves of an expired that is one of two functions, one of which may return nothing',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-arms-maybe-expired-'))
      try {
        const file = join(work, 'arms.ts')
        writeFileSync(
          file,
          `
import { state } from '${door}'
declare const flag: boolean
type Shape = { arms: { retry: 'single'; flash: 'single'; either: 'single' }; states: { idle: {}; next: {}; last: {}; left: {}; right: {} } }
export const maybe = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  arms: ({ single }) => ({
    retry: single({ after: 100, expired: flag ? () => ({ at: 'next' }) : () => undefined }),
    flash: single({ after: 100, expired: flag ? () => undefined : () => ({ at: 'last' }) }),
    either: single({ after: 100, expired: flag ? () => ({ at: 'left' }) : () => ({ at: 'right' }) }),
  }),
  on: { GO: (_, { arm }) => { arm('retry'); arm('flash'); arm('either') } },
  states: { idle: {}, next: {}, last: {}, left: {}, right: {} },
})
`,
        )
        const graphs = analyseGraphs([file], { tsconfig }).get(file) ?? []
        strictEqual(graphs.length, 1, formatGraphs(graphs))
        deepStrictEqual(graphs[0]!.moves, [
          { from: 'anywhere', on: 'retry (expired)', to: ['next'] },
          { from: 'anywhere', on: 'flash (expired)', to: ['last'] },
          { from: 'anywhere', on: 'either (expired)', to: ['left', 'right'] },
        ])
        deepStrictEqual(dead(messages(graphs[0]!)), [])
        strictEqual(graphs[0]!.complete, false)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'reads whenArmed written short as ignoring only where that is all it can be, an after of undefined as a duration given at arm, and one written short that holds a duration as that duration',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-arms-short-'))
      try {
        const file = join(work, 'arms.ts')
        writeFileSync(
          file,
          `
import { state } from '${door}'
const whenArmed = 'ignore'
const after = undefined
declare const flag: boolean
const restarting = { whenArmed: 'restart' as const }
const expired = () => {}
export const short = state<{ arms: { quiet: 'single'; loud: 'single'; maybeQuiet: 'single'; later: 'single'; laterShort: 'each'; laterVoid: 'single' } }, { type: 'GO' }>()({
  arms: ({ single, each }) => ({
    quiet: single({ after: 100, whenArmed, expired }),
    loud: single({ after: 100, whenArmed: restarting.whenArmed, expired }),
    maybeQuiet: single({ after: 100, whenArmed: flag ? 'ignore' : undefined, expired }),
    later: single({ after: undefined, expired }),
    laterShort: each({ after, expired }),
    laterVoid: single({ after: void 0, expired }),
  }),
  on: { GO: (_, { arm }) => { arm('quiet'); arm('loud'); arm('maybeQuiet'); arm('later', 10); arm('laterShort', 10); arm('laterVoid', 10) } },
})
`,
        )
        const graphs = analyseGraphs([file], { tsconfig }).get(file) ?? []
        strictEqual(graphs.length, 1, formatGraphs(graphs))
        deepStrictEqual(graphs[0]!.arms, [
          { name: 'quiet', in: '', kind: 'single', after: '100ms', whenArmed: 'ignore' },
          { name: 'loud', in: '', kind: 'single', after: '100ms', whenArmed: 'restart' },
          { name: 'maybeQuiet', in: '', kind: 'single', after: '100ms', whenArmed: 'restart' },
          { name: 'later', in: '', kind: 'single', after: 'ms at arm', whenArmed: 'restart' },
          { name: 'laterShort', in: '', kind: 'each', after: 'ms at arm', whenArmed: 'restart' },
          { name: 'laterVoid', in: '', kind: 'single', after: 'ms at arm', whenArmed: 'restart' },
        ])
        // Written short with a duration in it, `after` is that duration, said by its name.
        const held = join(work, 'held.ts')
        writeFileSync(
          held,
          `
import { state } from '${door}'
const after = 250
export const heldShort = state<{ arms: { held: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ held: single({ after, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { arm('held') } },
})
`,
        )
        deepStrictEqual(
          (analyseGraphs([held], { tsconfig }).get(held) ?? []).map((g) => [...g.arms]),
          [[{ name: 'held', in: '', kind: 'single', after: 'after', whenArmed: 'restart' }]],
        )
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'handles destructured arm aliases and suppresses unused-timer findings when arm or scope leaves the literal',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-arms-helpers-'))
      try {
        const file = join(work, 'helpers.ts')
        writeFileSync(
          file,
          `
import { state, type Scope } from '${door}'

export const withAlias = state<{ arms: { viaAlias: 'single'; dead: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ viaAlias: single({ after: 100, expired: () => {} }), dead: single({ after: 200, expired: () => {} }) }),
  on: {
    GO: (_, { arm: startTimer }) => { startTimer('viaAlias') },
  },
})

function armViaHelper(schedule: (name: 'viaArm') => void) { schedule('viaArm') }
export const withArmEscape = state<{ arms: { viaArm: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ viaArm: single({ after: 50, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { armViaHelper(arm) } },
})

type ScopeEv = { type: 'GO' }
const armViaScope = (s: Pick<Scope<{}, '', ScopeEv, never>, 'arm'>) => { s.arm('viaScope') }
export const withScopeEscape = state<{ arms: { viaScope: 'single' } }, ScopeEv>()({
  arms: ({ single }) => ({ viaScope: single({ after: 50, expired: () => {} }) }),
  on: { GO: (_, scope) => { armViaScope(scope) } },
})

const onGo = (_: { type: 'GO' }, { arm }: Scope<{}, '', { type: 'GO' }, never>) => { arm('t') }
export const withExternalHandler = state<{ arms: { t: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ t: single({ after: 50, expired: () => {} }) }),
  on: { GO: onGo },
})

const onTable = { GO: onGo }
export const withExternalOnTable = state<{ arms: { t: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ t: single({ after: 50, expired: () => {} }) }),
  on: onTable,
})
`,
        )
        const all = analyseGraphs([file], { tsconfig })
        const graphs = all.get(file) ?? []
        strictEqual(graphs.length, 5, formatGraphs(graphs))

        deepStrictEqual(graphs[0]!.reaches, ["arm 'viaAlias'"])
        deepStrictEqual(messages(graphs[0]!), ['nothing arms dead'])
        strictEqual(graphs[0]!.complete, true)
        deepStrictEqual(dead(messages(graphs[1]!)), [])
        deepStrictEqual(messages(graphs[1]!), ['could not statically read which timers this state arms'])
        strictEqual(graphs[1]!.complete, false)
        deepStrictEqual(dead(messages(graphs[2]!)), [])
        deepStrictEqual(messages(graphs[2]!), ['could not statically read which timers this state arms'])
        strictEqual(graphs[2]!.complete, false)
        deepStrictEqual(dead(messages(graphs[3]!)), [])
        deepStrictEqual(messages(graphs[3]!), ['could not statically read which timers GO arms'])
        strictEqual(graphs[3]!.complete, false)
        deepStrictEqual(messages(graphs[4]!), ['could not statically read on'])
        strictEqual(graphs[4]!.complete, false)
        deepStrictEqual(graphs[4]!.stays, [])
        deepStrictEqual(graphs[4]!.unknown, [{ from: 'anywhere', on: 'GO' }])
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'tracks timer reachability from non-expired sources and resolves arm by declaring path',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-arms-reachability-'))
      try {
        const file = join(work, 'reachability.ts')
        writeFileSync(
          file,
          `
import { state } from '${door}'

export const selfLoop = state<{ arms: { loop: 'single' } }, never>()({
  arms: ({ single }) => ({
    loop: single({ after: 100, expired: ({ arm }) => { arm('loop') } }),
  }),
})

export const deadChain = state<{ arms: { first: 'single'; second: 'single'; ping: 'single'; pong: 'single' } }, never>()({
  arms: ({ single }) => ({
    first: single({ after: 100, expired: ({ arm }) => { arm('second') } }),
    second: single({ after: 100, expired: ({ arm }) => { arm('second') } }),
    ping: single({ after: 100, expired: ({ arm }) => { arm('pong') } }),
    pong: single({ after: 100, expired: ({ arm }) => { arm('ping') } }),
  }),
})

export const liveChain = state<{ arms: { step2: 'single'; step1: 'single'; step3: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({
    // Declared out of topological order so reachability must propagate across multiple hops (step1 -> step2 -> step3).
    step2: single({ after: 100, expired: ({ arm }) => { arm('step3') } }),
    step1: single({ after: 100, expired: ({ arm }) => { arm('step2') } }),
    step3: single({ after: 100, expired: ({ arm }) => { arm('step3') } }),
  }),
  on: { GO: (_, { arm }) => { arm('step1') } },
})

type SiblingsShape = {
  states: {
    a: { arms: { t: 'single' } }
    b: { arms: { t: 'single' } }
  }
}
export const siblingTimers = state<SiblingsShape, { type: 'GO' } | { type: 'NEXT' }>()({
  initial: 'a',
  states: {
    a: {
      arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
      on: {
        GO: (_, { arm }) => { arm('t') },
        NEXT: () => ({ at: 'b' }),
      },
    },
    b: {
      arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
    },
  },
})

type ParentArmedFromChildShape = {
  arms: { keepalive: 'single' }
  states: { active: {}; idle: {} }
}
export const parentArmedFromChild = state<ParentArmedFromChildShape, { type: 'GO' } | { type: 'STOP' }>()({
  initial: 'active',
  arms: ({ single }) => ({ keepalive: single({ after: 100, expired: () => {} }) }),
  states: {
    active: {
      on: {
        GO: (_, { arm }) => { arm('keepalive') },
        STOP: () => ({ at: 'idle' }),
      },
    },
    idle: {},
  },
})

export const quotedTimers = state<{ arms: { "live-first": 'single'; "live-next": 'single'; "dead-first": 'single'; "dead-next": 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({
    'live-first': single({ after: 100, expired: ({ arm }) => { arm('live-next') } }),
    'live-next': single({ after: 100, expired: () => {} }),
    'dead-first': single({ after: 100, expired: ({ arm }) => { arm('dead-next') } }),
    'dead-next': single({ after: 100, expired: () => {} }),
  }),
  on: { GO: (_, { arm }) => { arm('live-first') } },
})

const SUB = 'active' as const
const W = 'pulse' as const
type ComputedNamesShape = {
  states: {
    [SUB]: { arms: { [W]: 'single' } }
    idle: {}
  }
}
export const computedNames = state<ComputedNamesShape, { type: 'GO' } | { type: 'STOP' }>()({
  initial: SUB,
  states: {
    [SUB]: {
      arms: ({ single }) => ({ [W]: single({ after: 100, expired: () => {} }) }),
      on: {
        GO: (_, { arm }) => { arm(W) },
        STOP: () => ({ at: 'idle' }),
      },
    },
    idle: {},
  },
})

type UnenteredArmShape = {
  arms: { keepalive: 'single' }
  states: { live: {}; dead: { arms: { inner: 'single' } } }
}
export const unenteredArm = state<UnenteredArmShape, { type: 'GO' }>()({
  initial: 'live',
  arms: ({ single }) => ({ keepalive: single({ after: 100, expired: () => {} }) }),
  states: {
    live: ({ on: { GO: () => {} } }),
    dead: ({
      arms: ({ single }) => ({ inner: single({ after: 50, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('keepalive'); arm('inner') } },
    }),
  },
})

type LocalArmVarShape = {
  arms: { dead: 'single' }
  data: { arm: number }
}
export const localArmVar = state<LocalArmVarShape, { type: 'SET'; arm: number }>()({
  data: { arm: 0 },
  arms: ({ single }) => ({ dead: single({ after: 100, expired: () => {} }) }),
  on: {
    SET: ({ arm }) => ({ data: { arm } }),
  },
})

function armFromBox(box: { arm: (name: 'viaBox') => void }) { box.arm('viaBox') }
export const shorthandScopeArmEscape = state<{ arms: { viaBox: 'single' } }, { type: 'GO' }>()({
  arms: ({ single }) => ({ viaBox: single({ after: 100, expired: () => {} }) }),
  on: {
    GO: (_, { arm }) => { armFromBox({ arm }) },
  },
})
`,
        )
        const all = analyseGraphs([file], { tsconfig })
        const graphs = all.get(file) ?? []
        strictEqual(graphs.length, 10, formatGraphs(graphs))

        deepStrictEqual(messages(graphs[0]!), ['nothing arms loop except its own expiry'])
        deepStrictEqual(messages(graphs[1]!), [
          'nothing arms first, so nothing arms second',
          'nothing arms ping except the expiry of pong, so nothing arms pong',
        ])
        deepStrictEqual(graphs[2]!.findings, [])
        deepStrictEqual(messages(graphs[3]!), ['nothing arms t in b'])
        deepStrictEqual(graphs[4]!.findings, [])
        deepStrictEqual(messages(graphs[5]!), ['nothing arms dead-first, so nothing arms dead-next'])
        deepStrictEqual(graphs[6]!.arms, [
          { name: 'pulse', in: 'active', kind: 'single', after: '100ms', whenArmed: 'restart' },
        ])
        ok(graphs[6]!.text.split('\n').includes('    arms pulse: 100ms, single'), graphs[6]!.text)
        deepStrictEqual(graphs[6]!.findings, [])
        deepStrictEqual(messages(graphs[7]!), ['dead is never entered, so nothing arms keepalive'])
        // An unrelated event/data field named `arm` does not suppress unused-timer findings,
        // while escaping `scope.arm` via `{ arm }` shorthand still suppresses them with an uncertainty finding.
        deepStrictEqual(messages(graphs[8]!), ['nothing arms dead'])
        deepStrictEqual(dead(messages(graphs[9]!)), [])
        deepStrictEqual(messages(graphs[9]!), ['could not statically read which timers this state arms'])
        strictEqual(graphs[9]!.complete, false)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'an arm counts only in a state that can be entered, and a timer armed only where none can is said by that state',
    () => {
      const [deadOnly, alsoLive, fromDeadExpired, mixed] = findingsIn(`
type Shape = { arms: { t: 'single'; keep: 'single' }; states: { live: {}; dead: { arms: { b: 'single' } } } }
export const deadOnly = state<Shape, { type: 'GO' }>()({
  initial: 'live',
  arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { on: { GO: (_, { arm }) => { arm('t') } } } },
})
export const alsoLive = state<Shape, { type: 'GO' }>()({
  initial: 'live',
  arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: {
    live: { on: { GO: (_, { arm }) => { arm('t') } } },
    dead: { on: { GO: (_, { arm }) => { arm('t') } } },
  },
})

export const fromDeadExpired = state<Shape, never>()({
  initial: 'live',
  arms: ({ single }) => ({ keep: single({ after: 100, expired: () => {} }) }),
  states: {
    live: {},
    dead: { arms: ({ single }) => ({ b: single({ after: 100, expired: ({ arm }) => { arm('keep') } }) }) },
  },
})

type MixedShape = { arms: { t: 'single'; u: 'single' }; states: { live: {}; dead: {}; gone: {} } }
export const mixed = state<MixedShape, { type: 'GO' }>()({
  initial: 'live',
  arms: ({ single }) => ({
    t: single({ after: 100, expired: ({ arm }) => { arm('t'); arm('u') } }),
    u: single({ after: 100, expired: () => {} }),
  }),
  states: {
    live: {},
    dead: { on: { GO: (_, { arm }) => { arm('t'); arm('u') } } },
    gone: { on: { GO: (_, { arm }) => { arm('u') } } },
  },
})
`)
      deepStrictEqual(deadOnly, ['dead is never entered, so nothing arms t'])
      deepStrictEqual(alsoLive, ['dead is never entered'])
      deepStrictEqual(fromDeadExpired, ['dead is never entered, so nothing arms keep'])
      // What two causes each lead to is said once, by the first of them.
      deepStrictEqual(mixed, ['dead is never entered, so nothing arms t, u', 'gone is never entered'])
    },
  ],
  [
    'what only a handler that cannot run enters or arms is dead, and is said by what stops the handler',
    () => {
      const found = findingsIn(`
type Net = { here: {}; peers: {}; views: { docs: { all: { rows: string } } } }
const net = defineNet<Net>().state
type Three = { arms: { t: 'single' }; states: { live: {}; dead: {}; beyond: {} } }
type Event = { type: 'GO' }
export const byHandler = state<Three, Event>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { on: { GO: () => {} } }, dead: { on: { GO: () => ({ at: 'beyond' }) } }, beyond: { on: { GO: (_, { arm }) => { arm('t') } } } },
})
export const byInternal = state<Three, never, {}, Event>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { internal: { GO: (_, { arm }) => { arm('t'); return { at: 'beyond' } } } }, beyond: {} },
})
export const byAnswer = state<Three, never, { GET: { args: {}; answer: number } }>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { answers: { GET: () => 1 } }, dead: { answers: { GET: (_, { arm }) => { arm('t'); return answered(1, { at: 'beyond' }) } } }, beyond: {} },
})
export const byPrepare = state<Three, never, { GET: { args: {}; answer: number } }>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { answers: (answer) => ({ GET: answer({ prepare: (_, { arm }) => { arm('t'); return prepared({}, { at: 'beyond' }) }, work: async () => 1, done: () => 1 }) }) }, beyond: {} },
})
export const byAnswerDone = state<Three, never, { GET: { args: {}; answer: number } }>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { answers: (answer) => ({ GET: answer({ work: async () => 1, done: (_, { arm }) => { arm('t'); return answered(1, { at: 'beyond' }) } }) }) }, beyond: {} },
})
type Late = { arms: { never: 'single'; then: 'single' }; states: { live: {}; late: {} } }
export const byExpired = state<Late, never>()({
  initial: 'live',
  arms: ({ single }) => ({ never: single({ after: 100, expired({ arm }) { arm('then'); return { at: 'late' } } }), then: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, late: {} },
})
export const byExpiredOption = state<Late, never>()({
  initial: 'live',
  arms: ({ single }) => ({ never: single({ after: 100, expired: ({ arm }) => { arm('then'); return { at: 'late' } } }), then: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, late: {} },
})
export const byRun = state<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { run: (run) => run({ work: async () => 1, done: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }, beyond: {} },
})
export const byProgress = state<Three & { progress: number }, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { run: (run) => run({ work: async () => 1, progress: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }, beyond: {} },
})
export const byWrite = state<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { write: (write) => write({ work: async () => 1, done: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }, beyond: {} },
})
export const bySetup = state<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { entered: ({ arm }) => { arm('t'); return undefined } }, beyond: {} },
})
export const byAcquired = state<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { holds: (hold) => ({ h: hold({ acquire: async () => 1, release: () => undefined, acquired: ({ arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
export const byHoldFailed = state<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { holds: (hold) => ({ h: hold({ acquire: async () => 1, release: () => undefined, failed: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
export const byLoad = state<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { loads: (load) => ({ got: load({ work: async () => 1, done: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
export const byFollow = net<Three, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: {}, dead: { follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
`)
      const all = 'dead is never entered, so nothing arms t; nothing enters beyond'
      deepStrictEqual(found.map(dead), [
        [all],
        [all],
        [all],
        [all],
        [all],
        ['nothing arms never, so nothing arms then; nothing enters late'],
        ['nothing arms never, so nothing arms then; nothing enters late'],
        [all],
        [all],
        [all],
        ['dead is never entered, so nothing arms t', 'beyond is never entered'],
        [all],
        [all],
        [all],
        [all],
      ])
    },
  ],
  [
    'each kind of handler, in a state that can be the case, enters what it moves to and arms what it arms',
    () => {
      const found = findingsIn(`
type Net = { here: {}; peers: {}; views: { docs: { all: { rows: string } } } }
const net = defineNet<Net>().state
type Two = { arms: { t: 'single' }; states: { live: {}; beyond: {} } }
type Event = { type: 'GO' }
export const byHandler = state<Two, Event>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { on: { GO: (_, { arm }) => { arm('t'); return { at: 'beyond' } } } }, beyond: {} },
})
export const byInternal = state<Two, never, {}, Event>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { internal: { GO: (_, { arm }) => { arm('t'); return { at: 'beyond' } } } }, beyond: {} },
})
export const byAnswer = state<Two, never, { GET: { args: {}; answer: number } }>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { answers: { GET: (_, { arm }) => { arm('t'); return answered(1, { at: 'beyond' }) } } }, beyond: {} },
})
export const byPrepare = state<Two, never, { GET: { args: {}; answer: number } }>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { answers: (answer) => ({ GET: answer({ prepare: (_, { arm }) => { arm('t'); return prepared({}, { at: 'beyond' }) }, work: async () => 1, done: () => 1 }) }) }, beyond: {} },
})
export const byAnswerDone = state<Two, never, { GET: { args: {}; answer: number } }>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { answers: (answer) => ({ GET: answer({ work: async () => 1, done: (_, { arm }) => { arm('t'); return answered(1, { at: 'beyond' }) } }) }) }, beyond: {} },
})
type Then = { arms: { first: { single: 'at arm' }; then: 'single' }; states: { live: {}; beyond: {} } }
export const byExpired = state<Then, Event>()({
  initial: 'live',
  arms: ({ single }) => ({ first: single({ after: 100, expired: ({ arm }) => { arm('then'); return { at: 'beyond' } } }), then: single({ after: 100, expired: () => {} }) }),
  states: { live: { on: { GO: (_, { arm }) => { arm('first') } } }, beyond: {} },
})
export const byExpiredOption = state<Then, Event>()({
  initial: 'live',
  arms: ({ single }) => ({ first: single({ expired: ({ arm }) => { arm('then'); return { at: 'beyond' } } }), then: single({ after: 100, expired: () => {} }) }),
  states: { live: { on: { GO: (_, { arm }) => { arm('first', 10) } } }, beyond: {} },
})
export const byRun = state<Two, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { run: (run) => run({ work: async () => 1, done: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }, beyond: {} },
})
export const byProgress = state<Two & { progress: number }, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { run: (run) => run({ work: async () => 1, progress: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }, beyond: {} },
})
export const byWrite = state<Two, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { write: (write) => write({ work: async () => 1, done: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }, beyond: {} },
})
export const bySetup = state<{ arms: { t: 'single' } }, never>()({ arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }), entered: ({ arm }) => { arm('t'); return undefined } })
export const byAcquired = state<Two, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { holds: (hold) => ({ h: hold({ acquire: async () => 1, release: () => undefined, acquired: ({ arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
export const byHoldFailed = state<Two, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { holds: (hold) => ({ h: hold({ acquire: async () => 1, release: () => undefined, failed: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
export const byLoad = state<Two, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { loads: (load) => ({ got: load({ work: async () => 1, done: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
export const byFollow = net<Two, never>()({
  initial: 'live', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { live: { follows: (follow) => ({ docs: follow({ feature: 'docs', view: 'all', updated: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }) }) }, beyond: {} },
})
// A state inside one that can be the case is under the handlers of that one.
type Under = { arms: { t: 'single' }; states: { box: { states: { in: {} } }; beyond: {} } }
export const byAround = state<Under, Event>()({
  initial: 'box', arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
  states: { box: { initial: 'in', on: { GO: (_, { arm }) => { arm('t'); return { at: 'beyond' } } }, states: { in: {} } }, beyond: {} },
})
`)
      deepStrictEqual(
        found.map(dead),
        found.map(() => []),
      )
      strictEqual(found.length, 16)
    },
  ],
  [
    'a chain of states and timers, each reached from the one before, can all happen, and none of it without its first link',
    () => {
      const chain = (first: string): string => `
type Chain = { arms: { first: 'single' }; states: { a: {}; b: { arms: { second: 'single' } }; c: { arms: { third: 'single' } }; d: {} } }
export const chain = state<Chain, { type: 'GO' }>()({
  initial: 'a',
  // Declared against the order they happen in, so each is found from the one before whatever is read first.
  arms: ({ single }) => ({ first: single({ after: 100, expired: () => ({ at: 'b' }) }) }),
  states: {
    d: {},
    c: { arms: ({ single }) => ({ third: single({ after: 100, expired: () => ({ at: 'd' }) }) }), entered: ({ arm }) => { arm('third'); return undefined } },
    b: { arms: ({ single }) => ({ second: single({ after: 100, expired: () => ({ at: 'c' }) }) }), on: { GO: (_, { arm }) => { arm('second') } } },
    a: { on: { GO: ${first} } },
  },
})
`
      deepStrictEqual(findingsIn(chain(`(_, { arm }) => { arm('first') }`)), [[]])
      deepStrictEqual(findingsIn(chain(`() => {}`)), [['nothing arms first, so nothing enters b, c, d']])
    },
  ],
  // holds: graph.dead-is-said
  [
    'what is dead is said once, by its cause, with what is dead because of it',
    () => {
      const [whole, apart, circle, between, ownAndOther, inside, shared, into] = findingsIn(`
type Event = { type: 'GO' }
type Whole = { arms: { keepalive: 'single'; unused: 'single' }; states: { live: {}; dead: { arms: { inner: 'single' }; states: { sub: { arms: { own: 'single' } }; side: {} } } } }
export const whole = state<Whole, Event>()({
  initial: 'live',
  arms: ({ single }) => ({ keepalive: single({ after: 100, expired: () => {} }), unused: single({ after: 100, expired: () => {} }) }),
  states: {
    live: { on: { GO: () => {} } },
    dead: {
      initial: 'sub',
      arms: ({ single }) => ({ inner: single({ after: 100, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('keepalive'); arm('inner') } },
      states: { sub: { arms: ({ single }) => ({ own: single({ after: 100, expired: () => {} }) }) }, side: {} },
    },
  },
})
type Apart = { arms: { wy: 'single'; wx: 'single' }; states: { live: {}; x: {}; y: {} } }
export const apart = state<Apart, Event>()({
  initial: 'live',
  arms: ({ single }) => ({ wy: single({ after: 100, expired: () => {} }), wx: single({ after: 100, expired: () => {} }) }),
  states: { live: { on: { GO: () => {} } }, x: { on: { GO: (_, { arm }) => { arm('wx') } } }, y: { on: { GO: (_, { arm }) => { arm('wy') } } } },
})
type Circle = { states: { live: {}; a: {}; b: {}; c: {} } }
export const circle = state<Circle, Event>()({
  initial: 'live',
  states: { live: { on: { GO: () => {} } }, a: { on: { GO: () => ({ at: 'b' }) } }, b: { on: { GO: () => ({ at: 'c' }) } }, c: { on: { GO: () => ({ at: 'a' }) } } },
})
type Between = { arms: { w: 'single' }; states: { live: {}; s: {} } }
export const between = state<Between, Event>()({
  initial: 'live',
  arms: ({ single }) => ({ w: single({ after: 100, expired: () => ({ at: 's' }) }) }),
  states: { live: { on: { GO: () => {} } }, s: { on: { GO: (_, { arm }) => { arm('w') } } } },
})
export const ownAndOther = state<{ arms: { p: 'single'; q: 'single'; r: 'single' } }, never>()({
  arms: ({ single }) => ({
    p: single({ after: 100, expired: ({ arm }) => { arm('p'); arm('q') } }),
    q: single({ after: 100, expired: ({ arm }) => { arm('p'); arm('r') } }),
    r: single({ after: 100, expired: () => {} }),
  }),
})
// A move from inside a state to it, or to another inside it, is no way into it.
type Inside = { states: { live: {}; dead: { states: { x: {}; y: {} } } } }
export const inside = state<Inside, Event>()({
  initial: 'live',
  states: {
    live: { on: { GO: () => {} } },
    dead: { initial: 'x', states: { x: { on: { GO: () => ({ at: 'dead.y' }) } }, y: { on: { GO: () => ({ at: 'dead' }) } } } },
  },
})
// What the expired of a timer in a state never entered leads to is said by that state, as the timer is.
type Shared = { arms: { keep: 'single' }; states: { live: {}; dead: { arms: { b: 'single' } }; late: {}; gone: {} } }
export const shared = state<Shared, Event>()({
  initial: 'live',
  arms: ({ single }) => ({ keep: single({ after: 100, expired: () => {} }) }),
  states: {
    live: { on: { GO: () => {} } },
    dead: { arms: ({ single }) => ({ b: single({ after: 100, expired: ({ arm }) => { arm('keep'); return { at: 'late' } } }) }) },
    late: {},
    gone: { on: { GO: () => ({ at: 'late' }) } },
  },
})
// A move to a state inside another enters that other too.
type Into = { states: { live: {}; q: {}; p: { states: { c: {}; d: {} } } } }
export const into = state<Into, Event>()({
  initial: 'live',
  states: { live: { on: { GO: () => {} } }, q: { on: { GO: () => ({ at: 'p.d' }) } }, p: { initial: 'c', states: { c: {}, d: {} } } },
})
`)
      deepStrictEqual(whole, [
        'dead is never entered, so nothing arms keepalive; nothing enters dead.sub, dead.side',
        'nothing arms unused',
      ])
      deepStrictEqual(apart, ['x is never entered, so nothing arms wx', 'y is never entered, so nothing arms wy'])
      deepStrictEqual(circle, ['a is never entered except from c, so nothing enters b, c'])
      deepStrictEqual(between, ['s is never entered except by the expiry of w, so nothing arms w'])
      deepStrictEqual(ownAndOther, ['nothing arms p except its own expiry and the expiry of q, so nothing arms q, r'])
      deepStrictEqual(inside, ['dead is never entered, so nothing enters dead.x, dead.y'])
      deepStrictEqual(shared, [
        'dead is never entered, so nothing arms keep; nothing enters late',
        'gone is never entered',
      ])
      deepStrictEqual(into, ['q is never entered, so nothing enters p, p.c, p.d'])
    },
  ],
  // holds: graph.dead-is-said
  // holds: graph.reaches
  [
    'a call nothing calls is said by its cause, and what only its args, progress and done do is dead with it',
    () => {
      const source = `
type Net = { here: { svc: { events: never; asks: { PING: { args: {}; answer: string } } } }; peers: {}; views: {} }
const net = defineNet<Net>().state
type Called = {
  calls: { one: 'single'; per: 'each'; all: 'many'; ping: 'single'; next: 'single' }
  states: { idle: {}; got: {}; each: {}; many: {}; pinged: {} }
}
export const called = net<Called & { progress: number }, { type: 'GO' } | { type: 'STOP' }>()({
  initial: 'idle',
  calls: ({ single, each, many }) => ({
    one: single({ work: async () => 1, done: (_, { call }) => { call('next'); return { at: 'got' } } }),
    per: each({ work: async () => 1, done: () => ({ at: 'each' }) }),
    all: many({ work: async () => 1, progress: () => ({ at: 'many' }) }),
    ping: single('svc', 'PING', { done: () => ({ at: 'pinged' }) }),
    next: single({ work: async () => 1 }),
  }),
  on: {
    GO: (_, { call }) => { call('one'); call('per', 'k'); call('all'); call('ping') },
    STOP: (_, { cancel }) => { cancel('one'); cancel('per') },
  },
  states: { idle: {}, got: {}, each: {}, many: {}, pinged: {} },
})
type Dead = {
  calls: { never: 'single'; loop: 'single'; first: 'single'; second: 'single'; inDead: 'single'; ping: 'single' }
  states: { idle: {}; got: {}; dead: {}; pinged: {}; gone: { calls: { inGone: 'single' } } }
}
export const dead = net<Dead, { type: 'GO' }>()({
  initial: 'idle',
  calls: ({ single }) => ({
    never: single({ work: async () => 1, done: () => ({ at: 'got' }) }),
    loop: single({ work: async () => 1, done: (_, { call }) => { call('loop') } }),
    first: single({ work: async () => 1, done: (_, { call }) => { call('second') } }),
    second: single({ work: async () => 1 }),
    inDead: single({ work: async () => 1 }),
    ping: single('svc', 'PING', { done: () => ({ at: 'pinged' }) }),
  }),
  states: {
    idle: {},
    got: {},
    dead: { on: { GO: (_, { call }) => { call('inDead') } } },
    pinged: {},
    gone: { calls: ({ single }) => ({ inGone: single({ work: async () => 1 }) }) },
  },
})
type Cycles = {
  arms: { t: 'single'; u: 'single' }
  calls: { inS: 'single'; c1: 'single'; c2: 'single'; byT: 'single'; armsT: 'single'; byU: 'single' }
  states: { idle: {}; s: {} }
}
export const cycles = state<Cycles, { type: 'GO' }>()({
  initial: 'idle',
  arms: ({ single }) => ({
    t: single({ after: 5, expired: ({ call }) => { call('byT') } }),
    u: single({ after: 5, expired: ({ call }) => { call('byU') } }),
  }),
  calls: ({ single }) => ({
    inS: single({ work: async () => 1, done: () => ({ at: 's' }) }),
    c1: single({ work: async () => 1, done: (_, { call }) => { call('c2') } }),
    c2: single({ work: async () => 1, done: (_, { call }) => { call('c1') } }),
    byT: single({ work: async () => 1, done: (_, { arm }) => { arm('t') } }),
    armsT: single({ work: async () => 1 }),
    byU: single({ work: async () => 1 }),
  }),
  states: { idle: {}, s: { on: { GO: (_, { call }) => { call('inS') } } } },
})
`
      const [called, dead, cycles] = graphsIn(source)
      /** The line of the file read where `text` is first written in the definition of `dead`, past the prelude. */
      const lineOf = (text: string): number => {
        const lines = source.split('\n')
        return (
          lines.findIndex(
            (line, i) => i > lines.indexOf("export const dead = net<Dead, { type: 'GO' }>()({") && line.includes(text),
          ) + 2
        )
      }
      // Each kind of call, and the ask one, called where a run can be: what its done and progress do can happen.
      deepStrictEqual(called!.calls, [
        'one: work, single',
        'per: work, each',
        'all: work, many',
        'ping: svc PING, single',
        'next: work, single',
      ])
      deepStrictEqual(
        called!.moves.map((move) => `${move.on} → ${move.to.join(', ')}`),
        ['one (done) → got', 'per (done) → each', 'all (progress) → many', 'ping (done) → pinged'],
      )
      deepStrictEqual(called!.reaches, [
        "call 'next'",
        "call 'one'",
        "call 'per'",
        "call 'all'",
        "call 'ping'",
        "cancel 'one'",
        "cancel 'per'",
      ])
      deepStrictEqual(
        called!.edges.map(({ kind, target, name, reachable }) => ({ kind, target, name, reachable })),
        [{ kind: 'call', target: 'svc', name: 'PING', reachable: undefined }],
      )
      deepStrictEqual(called!.findings, [])
      /** The lines of a graph's text that list a call. */
      const callsIn = (graph: StateGraph): string[] =>
        graph.text.split('\n').filter((line) => line.trimStart().startsWith('calls '))
      deepStrictEqual(callsIn(called!), [
        '  calls one: work, single',
        '  calls per: work, each',
        '  calls all: work, many',
        '  calls ping: svc PING, single',
        '  calls next: work, single',
      ])
      strictEqual(called!.complete, true)
      // A call nothing can call is not among what the state calls, and the ask it makes is not made.
      deepStrictEqual(dead!.calls, [])
      deepStrictEqual(callsIn(dead!), [])
      deepStrictEqual(messages(dead!), [
        'dead is never entered, so nothing calls inDead',
        'gone is never entered',
        'nothing calls never, so nothing enters got',
        'nothing calls loop except its own result',
        'nothing calls first, so nothing calls second',
        'nothing calls ping, so nothing enters pinged',
      ])
      // Each is said where what it says is declared.
      deepStrictEqual(
        dead!.findings.map((finding) => finding.line),
        ['dead: {', 'gone: {', 'never: single(', 'loop: single(', 'first: single(', 'ping: single('].map(lineOf),
      )
      deepStrictEqual(
        dead!.edges.map(({ kind, name, reachable }) => ({ kind, name, reachable })),
        [{ kind: 'call', name: 'PING', reachable: false }],
      )
      strictEqual(dead!.complete, true)
      // What leads only to itself through calls, timers and states is said by the first of them declared.
      deepStrictEqual(messages(cycles!), [
        's is never entered except by the result of inS, so nothing calls inS',
        'nothing arms t except the result of byT, so nothing calls byT',
        'nothing arms u, so nothing calls byU',
        'nothing calls c1 except the result of c2, so nothing calls c2',
        'nothing calls armsT',
      ])
    },
  ],
  // holds: graph.dead-is-said
  [
    'what a step takes back by leaving the state that declares it is never begun: a call an exit makes of its own state, and a call or a timer of a handler every run of which leaves; one made where a run stays is begun, and one where a run may do either is begun and said',
    () => {
      const leaving = (events: string, handlers: string): string => `
type Leaves = {
  data: { k: boolean }
  states: { idle: {}; s: { calls: { x: 'single' }; arms: { t: 'single' }; states: { in: {} } }; got: {}; late: {} }
}
export const g = state<Leaves, { type: 'GO' } | ${events}>()({
  data: { k: false },
  initial: 'idle',
  on: { GO: () => ({ at: 's' }) },
  states: {
    idle: {},
    s: {
      initial: 'in',
      calls: ({ single }) => ({ x: single({ work: async () => 1, done: () => ({ at: 'got' }) }) }),
      arms: ({ single }) => ({ t: single({ after: 5, expired: () => ({ at: 'late' }) }) }),
      on: { ${handlers} },
      states: { in: {} },
    },
    got: {},
    late: {},
  },
})`
      const [exits] = graphsIn(`
type Exits = {
  calls: { r: 'single' }
  states: { idle: {}; s: { calls: { x: 'single' } }; s2: { calls: { y: 'single' } }; got: {}; gotR: {}; got2: {} }
}
export const exits = state<Exits, { type: 'GO' } | { type: 'TWO' } | { type: 'BACK' }>()({
  initial: 'idle',
  calls: ({ single }) => ({ r: single({ work: async () => 1, done: () => ({ at: 'gotR' }) }) }),
  on: { GO: () => ({ at: 's' }), TWO: () => ({ at: 's2' }), BACK: () => ({ at: 'idle' }) },
  states: {
    idle: {},
    s: {
      calls: ({ single }) => ({ x: single({ work: async () => 1, done: () => ({ at: 'got' }) }) }),
      exit: ({ call }) => { call('x'); call('r') },
    },
    s2: {
      calls: ({ single }) => ({ y: single({ work: async () => 1, done: () => ({ at: 'got2' }) }) }),
      exit: ({ call }) => { call('y') },
    },
    got: {},
    gotR: {},
    got2: {},
  },
})`)
      // What the root declares is launched from an exit; what the state left declares is not.
      deepStrictEqual(exits!.calls, ['r: work, single'])
      deepStrictEqual(messages(exits!), [
        'nothing calls x in s, so nothing enters got',
        'nothing calls y in s2, so nothing enters got2',
      ])
      strictEqual(exits!.complete, true)
      // Every run leaves `s`, or enters it again, which leaves it too.
      const [leaves] = graphsIn(
        leaving(
          "{ type: 'LEAVE' } | { type: 'AGAIN' }",
          `LEAVE: (_, { call, arm }) => { call('x'); arm('t'); return { at: 'idle' } },
        AGAIN: (_, { arm }) => { arm('t'); return { at: 's' } },`,
        ),
      )
      deepStrictEqual(leaves!.calls, [])
      deepStrictEqual(leaves!.arms, [])
      deepStrictEqual(messages(leaves!), [
        'nothing arms t in s, so nothing enters late',
        'nothing calls x in s, so nothing enters got',
      ])
      strictEqual(leaves!.complete, true)
      // The same call made where every run stays, and a timer armed by a move inside `s`, are begun.
      const [stays] = graphsIn(
        leaving(
          "{ type: 'LEAVE' } | { type: 'STAY' } | { type: 'INSIDE' }",
          `LEAVE: (_, { call }) => { call('x'); return { at: 'idle' } },
        STAY: (_, { call }) => { call('x') },
        INSIDE: (_, { arm }) => { arm('t'); return { at: 's.in' } },`,
        ),
      )
      deepStrictEqual(stays!.calls, ['x in s: work, single'])
      deepStrictEqual(
        stays!.arms.map((timer) => `${timer.name} in ${timer.in}`),
        ['t in s'],
      )
      deepStrictEqual(messages(stays!), [])
      strictEqual(stays!.complete, true)
      // Where a run may leave and another may stay, which of them calls is not read.
      const [either] = graphsIn(
        leaving(
          "{ type: 'MAYBE' } | { type: 'FALLS' }",
          `MAYBE: (_, { call, data }) => { call('x'); return data.k ? { at: 'idle' } : undefined },
        FALLS: (_, { arm, data }) => { arm('t'); if (data.k) return { at: 'idle' } },`,
        ),
      )
      deepStrictEqual(either!.calls, ['x in s: work, single'])
      deepStrictEqual(
        either!.arms.map((timer) => `${timer.name} in ${timer.in}`),
        ['t in s'],
      )
      deepStrictEqual(messages(either!), [
        'could not statically read whether MAYBE in s leaves s where it calls x, which s declares: leaving it takes x back',
        'could not statically read whether FALLS in s leaves s where it arms t, which s declares: leaving it takes t back',
      ])
      strictEqual(either!.complete, false)
      // A change of the data only stays, as does a move whose `at` may be `undefined`.
      const [partly] = graphsIn(
        leaving(
          "{ type: 'DATA' } | { type: 'OPT' }",
          `DATA: (_, { call, data }) => { call('x'); if (data.k) return { at: 'idle' }; return { data: { k: true } } },
        OPT: (_, { arm, data }) => { arm('t'); return { at: data.k ? ('idle' as const) : undefined, data: { k: true } } },`,
        ),
      )
      deepStrictEqual(partly!.calls, ['x in s: work, single'])
      deepStrictEqual(
        partly!.arms.map((timer) => `${timer.name} in ${timer.in}`),
        ['t in s'],
      )
      deepStrictEqual(messages(partly!), [
        'could not statically read whether DATA in s leaves s where it calls x, which s declares: leaving it takes x back',
        'could not statically read whether OPT in s leaves s where it arms t, which s declares: leaving it takes t back',
      ])
      // Where a run goes somewhere not read, what it calls is called.
      const [unread] = strictGraphsIn(
        `declare const away: 'idle'\n${leaving(
          "{ type: 'ANY' }",
          `ANY: (_, { call, data }) => { call('x'); return data.k ? { at: 'idle' } : { at: away } },`,
        )}`,
      )
      deepStrictEqual(unread!.calls, ['x in s: work, single'])
      strictEqual(unread!.complete, false)
    },
  ],
  // holds: graph.dead-is-said
  [
    'an exit of a state inside the one that declares a call calls it where some move out of the state stays in the declaring one; where every move out leaves that one too it is never launched, where some may it is called and said, and where what the exit raises is taken by a handler that leaves it, it is called and said for the budget, which may halt the step first',
    () => {
      const exitIn = (place: string, on: string, idle: string, events: string, done = 'got'): string => `
type T = { states: { idle: {}; p: { calls: { x: 'single' }; states: { s: {}; t: {} } }; got: {} } }
export const g = state<T, { type: 'GO' } | ${events}>()({
  initial: 'idle',
  on: { ${on} },
  states: {
    idle: ${idle},
    p: {
      initial: 's',
      calls: ({ single }) => ({ x: single({ work: async () => 1, done: () => ({ at: '${done}' }) }) }),
      ${place}
    },
    got: {},
  },
})`
      const read = (source: string): [readonly string[], string[], boolean] => {
        const [g] = graphsIn(source)
        return [g!.calls, messages(g!).filter((said) => said.includes(' x')), g!.complete]
      }
      const dead: [readonly string[], string[], boolean] = [[], ['nothing calls x in p, so nothing enters got'], true]
      // Every move out of `p.s` leaves `p`, which declares `x`, by moving to `idle` or entering `p` again.
      const leaves = "GO: () => ({ at: 'p' }), BACK: () => ({ at: 'idle' })"
      deepStrictEqual(
        read(exitIn("states: { s: { exit: ({ call }) => { call('x') } }, t: {} },", leaves, '{}', "{ type: 'BACK' }")),
        dead,
      )
      // An exit that raises what leaves `p` is taken back with the move that leaves `p.s`, where that move leaves `p` too.
      deepStrictEqual(
        read(
          exitIn(
            "states: { s: { exit: ({ call, raise }) => { call('x'); raise({ type: 'AWAY' }) } }, t: {} },",
            `${leaves}, AWAY: () => ({ at: 'idle' })`,
            '{}',
            "{ type: 'BACK' } | { type: 'AWAY' }",
          ),
        ),
        dead,
      )
      // A move to `p.t` stays in `p`, and a move to `idle` does not.
      const next = "states: { s: { exit: ({ call }) => { call('x') }, on: { NEXT: () => ({ at: 'p.t' }) } }, t: {} },"
      const enters = "{ on: { GO: () => ({ at: 'p' }) } }"
      deepStrictEqual(
        read(exitIn(next, "BACK: () => ({ at: 'idle' })", enters, "{ type: 'BACK' } | { type: 'NEXT' }")),
        [
          ['x in p: work, single'],
          [
            'could not statically read whether leaving p.s leaves p where exit in p.s calls x, which p declares: leaving it takes x back',
          ],
          false,
        ],
      )
      // Where every move out of `p.s` stays in `p`, the exit calls `x`.
      deepStrictEqual(read(exitIn(next, '', enters, "{ type: 'NEXT' }", 'p.t')), [['x in p: work, single'], [], true])
      // A move out of `p.s` that is not read may stay in `p`; a move to `p.t` from inside `p.s` stays in it.
      deepStrictEqual(
        read(
          `declare const anyNext: () => any\n${exitIn(next, 'ANY: () => anyNext()', enters, "{ type: 'NEXT' } | { type: 'ANY' }", 'p.t')}`,
        ).slice(0, 2),
        [
          ['x in p: work, single'],
          [
            'could not statically read whether leaving p.s leaves p where exit in p.s calls x, which p declares: leaving it takes x back',
          ],
        ],
      )
      deepStrictEqual(
        read(
          exitIn(
            "states: { s: { initial: 'in', exit: ({ call }) => { call('x') }, states: { in: { on: { NEXT: () => ({ at: 'p.t' }) } } } }, t: {} },",
            "BACK: () => ({ at: 'idle' })",
            enters,
            "{ type: 'BACK' } | { type: 'NEXT' }",
          ).replace('states: { s: {}; t: {} }', 'states: { s: { states: { in: {} } }; t: {} }'),
        ),
        [
          ['x in p: work, single'],
          [
            'could not statically read whether leaving p.s leaves p where exit in p.s calls x, which p declares: leaving it takes x back',
          ],
          false,
        ],
      )
      // Where every other move out of `p.s` leaves `p`, one that is not read, or a part of `p.s` that is not, may stay.
      for (const source of [
        `declare const anyNext: () => any\n${exitIn("states: { s: { exit: ({ call }) => { call('x') } }, t: {} },", `${leaves}, ANY: () => anyNext()`, '{}', "{ type: 'BACK' } | { type: 'ANY' }")}`,
        `declare const more: {}\n${exitIn("states: { s: { exit: ({ call }) => { call('x') }, ...more }, t: {} },", leaves, '{}', "{ type: 'BACK' }")}`,
      ])
        deepStrictEqual(
          read(source),
          [
            ['x in p: work, single'],
            [
              'could not statically read whether leaving p.s leaves p where exit in p.s calls x, which p declares: leaving it takes x back',
            ],
            false,
          ],
          source,
        )
      // Where every move out of `p.s` stays in `p`, what the step that leaves it raises may still leave `p`, from `p.t`.
      deepStrictEqual(
        read(
          exitIn(
            "states: { s: { exit: ({ call }) => { call('x') }, on: { NEXT: (_, { raise }) => { raise({ type: 'AWAY' }); return { at: 'p.t' } } } }, t: { on: { AWAY: () => ({ at: 'idle' }) } } },",
            '',
            enters,
            "{ type: 'NEXT' } | { type: 'AWAY' }",
            'p.t',
          ),
        ),
        [
          ['x in p: work, single'],
          [
            'could not statically read whether the step in which exit in p.s calls x goes on to leave p, which declares it: leaving it takes x back',
          ],
          false,
        ],
      )
      // The same exit, raising what `p` leaves by, takes it back whichever state in `p` takes what it raised, unless
      // the step is halted before that is taken.
      deepStrictEqual(
        read(
          exitIn(
            "on: { AWAY: () => ({ at: 'idle' }) },\n      states: { s: { exit: ({ call, raise }) => { call('x'); raise({ type: 'AWAY' }) }, on: { NEXT: () => ({ at: 'p.t' }) } }, t: {} },",
            '',
            enters,
            "{ type: 'NEXT' } | { type: 'AWAY' }",
          ),
        ),
        [
          ['x in p: work, single'],
          [
            'could not statically read whether the step in which exit in p.s calls x is halted by its budget before it leaves p, which declares it: leaving it takes x back',
          ],
          false,
        ],
      )
    },
  ],
  // holds: graph.dead-is-said
  [
    'a timer or a call a step arms or calls is begun and said for its budget where the step raises what is taken, whichever state inside the one that declares it is the case, by a handler that leaves that one, or that raises what one that leaves takes: a halted step keeps it; where the handler that takes it stays, it is begun',
    () => {
      const raising = (handlers: string): string =>
        inS("{ type: 'LEAVE' } | { type: 'AWAY' } | { type: 'TWO' }", `on: { ${handlers} },`)
      const raised = (source: string): [readonly string[], readonly string[], string[], boolean] => {
        const [g] = graphsIn(source)
        return [
          g!.calls,
          g!.arms.map((timer) => timer.name),
          messages(g!).filter((said) => / (x|t) /.test(said)),
          g!.complete,
        ]
      }
      const halted = (by = 'LEAVE'): [readonly string[], readonly string[], string[], boolean] => [
        ['x in s: work, single'],
        ['t'],
        [
          `could not statically read whether the step in which ${by} in s calls x is halted by its budget before it leaves s, which declares it: leaving it takes x back`,
          `could not statically read whether the step in which ${by} in s arms t is halted by its budget before it leaves s, which declares it: leaving it takes t back`,
        ],
        false,
      ]
      deepStrictEqual(
        raised(
          raising(
            "LEAVE: (_, { call, arm, raise }) => { call('x'); arm('t'); raise({ type: 'AWAY' }) }, AWAY: () => ({ at: 'idle' })",
          ),
        ),
        halted(),
      )
      // Raised before the call, and taken after the handler's own move inside `s`.
      deepStrictEqual(
        raised(
          raising(
            "LEAVE: (_, { call, arm, raise }) => { raise({ type: 'AWAY' }); call('x'); arm('t'); return { at: 's.b' } }, AWAY: () => ({ at: 'idle' })",
          ),
        ),
        halted(),
      )
      // Taken by a handler that raises what a handler that leaves takes.
      deepStrictEqual(
        raised(
          raising(
            "LEAVE: (_, { call, arm, raise }) => { call('x'); arm('t'); raise({ type: 'AWAY' }) }, AWAY: (_, { raise }) => { raise({ type: 'TWO' }) }, TWO: () => ({ at: 'idle' })",
          ),
        ),
        halted(),
      )
      // However each is written: after a function that returns, as `void`, by an arrow, and entering `s` again, which
      // leaves it, past a function that throws.
      deepStrictEqual(
        raised(
          raising(
            "LEAVE: (_, { call, arm, raise }) => { const kept = [1].map((n) => { return n }); call('x'); arm('t'); void raise({ type: 'AWAY' }) }, AWAY: (_, { raise }) => void raise({ type: 'TWO' }), TWO: () => { const later = () => { throw new Error('later') }; void later; return { at: 's' as const } }",
          ),
        ),
        halted(),
      )
      // In a state with no state inside it.
      const [alone] = graphsIn(`
type Alone = { states: { idle: {}; s: { calls: { x: 'single' } }; got: {} } }
export const g = state<Alone, { type: 'GO' } | { type: 'LEAVE' } | { type: 'AWAY' }>()({
  initial: 'idle',
  on: { GO: () => ({ at: 's' }) },
  states: {
    idle: {},
    s: {
      calls: ({ single }) => ({ x: single({ work: async () => 1, done: () => ({ at: 'got' }) }) }),
      on: { LEAVE: (_, { call, raise }) => { call('x'); raise({ type: 'AWAY' }) }, AWAY: () => ({ at: 'idle' }) },
    },
    got: {},
  },
})`)
      deepStrictEqual(alone!.calls, ['x in s: work, single'])
      deepStrictEqual(
        messages(alone!).filter((said) => said.includes(' x ')),
        [halted()[2][0]],
      )
      // Where the handler that takes it stays in `s`, the call is launched, and an `internal` one takes what is raised
      // before an `on` one of the same state.
      const stays: [readonly string[], readonly string[], string[], boolean] = [
        ['x in s: work, single'],
        [],
        ['nothing arms t in s, so nothing enters late'],
        true,
      ]
      deepStrictEqual(
        raised(
          raising("LEAVE: (_, { call, raise }) => { call('x'); raise({ type: 'AWAY' }) }, AWAY: () => ({ at: 's.b' })"),
        ),
        stays,
      )
      deepStrictEqual(
        raised(
          inS(
            "{ type: 'LEAVE' } | { type: 'AWAY' }",
            "on: { LEAVE: (_, { call, raise }) => { call('x'); raise({ type: 'AWAY' }) }, AWAY: () => ({ at: 'idle' }) },\n      internal: { AWAY: () => ({ at: 's.b' }) },",
            undefined,
            "{ type: 'AWAY' }",
          ),
        ),
        stays,
      )
      // Where what is raised is taken by handlers that only raise each other, nothing leaves.
      deepStrictEqual(
        raised(
          raising(
            "LEAVE: (_, { call, raise }) => { call('x'); raise({ type: 'AWAY' }) }, AWAY: (_, { raise }) => { raise({ type: 'TWO' }) }, TWO: (_, { raise }) => { raise({ type: 'AWAY' }) }",
          ),
        ),
        stays,
      )
    },
  ],
  // holds: graph.complete-names-every-move
  [
    'where what a step raises may be taken on some runs and not on others by a handler that leaves the state that declares what it armed or called, that is begun and said',
    () => {
      const said = (source: string): [readonly string[], string[], boolean] => {
        const [g] = graphsIn(source)
        return [g!.calls, messages(g!).filter((each) => each.includes(' x ')), g!.complete]
      }
      const maybe: [readonly string[], string[], boolean] = [
        ['x in s: work, single'],
        [
          'could not statically read whether the step in which LEAVE in s calls x goes on to leave s, which declares it: leaving it takes x back',
        ],
        false,
      ]
      const away = "AWAY: () => ({ at: 'idle' })"
      const raises = "LEAVE: (_, { call, raise }) => { call('x'); raise({ type: 'AWAY' }) }"
      const leaving = "{ type: 'LEAVE' } | { type: 'AWAY' } | { type: 'TWO' }"
      const declared = `declare const later: ('LEAVE' | 'AWAY' | 'TWO')[]
declare const more: {}
declare const fail: () => never
declare const anyNext: () => any
function onAway(_: unknown, { raise }: { raise: (event: { type: 'TWO' }) => void }): void {
  raise({ type: 'TWO' })
}`
      for (const [handlers, inner] of [
        // The handler that takes it leaves on some runs, or throws on some, which keeps nothing it did.
        [`${raises}, AWAY: (_, { data }) => (data.k ? { at: 'idle' as const } : undefined)`, undefined],
        [
          `${raises}, AWAY: (_, { data }) => { if (!data.k) throw new Error('kept'); return { at: 'idle' as const } }`,
          undefined,
        ],
        // It is raised on some runs.
        [`LEAVE: (_, { call, raise, data }) => { call('x'); if (data.k) raise({ type: 'AWAY' }) }, ${away}`, undefined],
        [
          `LEAVE: (_, { call, raise, data }) => { call('x'); if (!data.k) return; raise({ type: 'AWAY' }) }, ${away}`,
          undefined,
        ],
        // A state inside `s` takes it, and stays, or postpones it.
        [`${raises}, ${away}`, '{ a: { on: { AWAY: () => {} } }, b: {} }'],
        [`${raises}, ${away}`, "{ a: { postpones: ['AWAY'] }, b: {} }"],
        [`${raises}, ${away}`, '{ a: { postpones: later }, b: {} }'],
        // A state inside `s` whose handlers, or part of it, are not read may take it, and leave or stay.
        [`${raises}, ${away}`, '{ a: { on: { ...more } }, b: {} }'],
        [`${raises}, AWAY: () => ({ at: 's.b' })`, '{ a: { on: { ...more } }, b: {} }'],
        [`${raises}, ${away}`, '{ a: { ...more }, b: {} }'],
        // What takes it calls what never returns on some runs, or goes where it is not read.
        [`${raises}, AWAY: (_, { data }) => { if (!data.k) fail(); return { at: 'idle' as const } }`, undefined],
        [`${raises}, AWAY: () => anyNext()`, undefined],
        // What takes it raises what leaves on some runs, raises what is not read, or moves into a state whose `entered`
        // leaves.
        [
          `${raises}, AWAY: (_, { raise, data }) => { if (data.k) raise({ type: 'TWO' }) }, TWO: () => ({ at: 'idle' })`,
          undefined,
        ],
        [`${raises}, AWAY: onAway, TWO: () => ({ at: 'idle' })`, undefined],
        [`${raises}, AWAY: () => ({ at: 's.b' })`, "{ a: {}, b: { entered: () => ({ at: 'idle' }) } }"],
      ] as const)
        deepStrictEqual(said(`${declared}\n${inS(leaving, `on: { ${handlers} },`, inner)}`), maybe, handlers)
      // An event raised by a type that is not one name may be one a handler that leaves takes, or not.
      deepStrictEqual(
        said(
          `declare const pick: () => '*' | 'TWO'\n${inS("{ type: 'LEAVE' } | { type: '*' } | { type: 'TWO' }", "on: { LEAVE: (_, { call, raise }) => { call('x'); raise({ type: pick() }) }, '*': () => ({ at: 'idle' }) },")}`,
        ),
        maybe,
      )
      // A `postpones` whose names are not read may postpone it, as may one whose type is no list.
      deepStrictEqual(
        said(
          `declare const later: string[]\n${inS("{ type: 'LEAVE' } | { type: 'AWAY' } | { type: string }", `on: { ${raises}, ${away} },`, '{ a: { postpones: later }, b: {} }')}`,
        ),
        maybe,
      )
      deepStrictEqual(
        said(
          `declare const later: any\n${inS("{ type: 'LEAVE' } | { type: 'AWAY' }", `on: { ${raises}, ${away} },`, '{ a: { postpones: later }, b: {} }')}`,
        ),
        maybe,
      )
    },
  ],
  // holds: graph.dead-is-said
  [
    'what an `entered` arms or calls, where the move it gives leaves the state that declares it on every run and no `entered` around it may move first, is never made; where what it always raises is taken by a handler that leaves, it is begun and said for the budget, which may halt the step before that is taken; where its move stays, it is begun, and where it may do either, or an `entered` around it may move first, begun and said; and one that always throws, which keeps nothing the move did, begins nothing',
    () => {
      const entered = (s: string, inner?: string): [readonly string[], readonly string[], string[], boolean] => {
        const [g] = graphsIn(inS("{ type: 'AWAY' }", s, inner))
        return [
          g!.calls,
          g!.arms.map((timer) => timer.name),
          messages(g!).filter((said) => / (x|t) /.test(said)),
          g!.complete,
        ]
      }
      const halted = (by: string): [readonly string[], readonly string[], string[], boolean] => [
        ['x in s: work, single'],
        ['t'],
        [
          `could not statically read whether the step in which ${by} in s calls x is halted by its budget before it leaves s, which declares it: leaving it takes x back`,
          `could not statically read whether the step in which ${by} in s arms t is halted by its budget before it leaves s, which declares it: leaving it takes t back`,
        ],
        false,
      ]
      // The move it gives is made inside the move that entered it, and is not halted partway
      deepStrictEqual(entered("entered: ({ call, arm }) => (call('x'), arm('t'), { at: 'idle' as const }),"), [
        [],
        [],
        ['nothing arms t in s, so nothing enters late', 'nothing calls x in s, so nothing enters got'],
        true,
      ])
      deepStrictEqual(
        entered(
          "entered: ({ call, arm, raise }) => { call('x'); arm('t'); raise({ type: 'AWAY' }) },\n      on: { AWAY: () => ({ at: 'idle' }) },",
        ),
        halted('entered'),
      )
      deepStrictEqual(entered("entered: ({ call }) => (call('x'), { at: 's.b' as const }),"), [
        ['x in s: work, single'],
        [],
        ['nothing arms t in s, so nothing enters late'],
        true,
      ])
      const said = (by: string): string =>
        `could not statically read whether entered in ${by} leaves s where it calls x, which s declares: leaving it takes x back`
      deepStrictEqual(
        entered("entered: ({ call, data }) => (call('x'), data.k ? { at: 'idle' as const } : undefined),"),
        [['x in s: work, single'], [], ['nothing arms t in s, so nothing enters late', said('s')], false],
      )
      deepStrictEqual(
        entered("entered: ({ call, data }) => (call('x'), data.k ? { at: 'idle' as const } : { at: 's.b' as const }),"),
        [['x in s: work, single'], [], ['nothing arms t in s, so nothing enters late', said('s')], false],
      )
      // And so where a move it may give could not be read, though every one that could leaves
      deepStrictEqual(
        entered(
          "entered: ({ call, data }) => { call('x'); if (data.k) return { at: 'idle' as const }; return { at: data.where as string } },",
        ),
        [['x in s: work, single'], [], ['nothing arms t in s', said('s')], false],
      )
      deepStrictEqual(entered("entered: ({ call, data }) => (call('x'), { at: data.where as string }),"), [
        ['x in s: work, single'],
        [],
        ['nothing arms t in s', said('s')],
        false,
      ])
      // One that always throws keeps nothing the move did, and fails the move into s, which is never entered
      const throwing = "entered: ({ call }) => { call('x'); throw new Error('no') },"
      deepStrictEqual(entered(throwing), [[], [], [], true])
      ok(
        messages(graphsIn(inS("{ type: 'AWAY' }", throwing))[0]!).some((said) => said.startsWith('s is never entered')),
      )
      // Where one around it moves first and leaves its state, the move it gives is not made
      deepStrictEqual(
        entered(
          "entered: () => ({ at: 's.b' as const }),",
          "{ a: { entered: ({ call }) => (call('x'), { at: 'idle' as const }) }, b: {} }",
        ),
        [['x in s: work, single'], [], ['nothing arms t in s, so nothing enters late', said('s.a')], false],
      )
      // An `entered` around it that moves nowhere does not move first
      deepStrictEqual(
        entered(
          'entered: () => undefined,',
          "{ a: { entered: ({ call }) => (call('x'), { at: 'idle' as const }) }, b: {} }",
        ),
        [[], [], ['nothing arms t in s, so nothing enters late', 'nothing calls x in s, so nothing enters got'], true],
      )
      // And so where one around it could not be read, which may move first, and arm anything
      deepStrictEqual(
        entered(
          'entered: ({} as any),',
          "{ a: { entered: ({ call }) => (call('x'), { at: 'idle' as const }) }, b: {} }",
        ),
        [['x in s: work, single'], ['t'], [said('s.a')], false],
      )
    },
  ],
  // holds: graph.dead-is-said
  [
    'a function `initial` that reads a field the `entered` of its state sets may start in what that field may be',
    () => {
      const [g] = graphsIn(`
type T = { data: { pick: 'x' | 'y' }; states: { idle: {}; p: { states: { x: {}; y: {} } } } }
export const g = state<T, { type: 'GO' }>()({
  data: { pick: 'x' },
  initial: 'idle',
  states: {
    idle: { on: { GO: () => ({ at: 'p' }) } },
    p: {
      entered: () => ({ data: { pick: 'y' as const } }),
      initial: (data) => data.pick,
      states: { x: {}, y: {} },
    },
  },
})`)
      deepStrictEqual(messages(g!), [], 'neither state inside p is said never to be entered')
      strictEqual(g!.complete, true)
    },
  ],
  // holds: graph.dead-is-said
  [
    'a step halted by its budget keeps what it armed and called before what it queued could leave: the graph says each such timer and call is begun, and both kernels arm and launch',
    async () => {
      const program = (events: string, s: string, idle = "{ on: { GO: () => ({ at: 's' }) } }"): string => `
type T = { states: { idle: {}; s: { calls: { x: 'single' }; arms: { t: 'single' }; states: { a: {}; b: {} } }; got: {}; late: {} } }
export const g = state<T, { type: 'GO' } | ${events}>()({
  initial: 'idle',
  states: {
    idle: ${idle},
    s: {
      initial: 'a',
      calls: ({ single }) => ({ x: single({ work: async () => 1, done: () => ({ at: 'got' }) }) }),
      arms: ({ single }) => ({ t: single({ after: 5, expired: () => ({ at: 'late' }) }) }),
      ${s}
      states: { a: {}, b: {} },
    },
    got: {},
    late: {},
  },
})`
      const halt = (budget: number): string =>
        `defect the step ran ${budget} handlers, and its budget is ${budget}, so it was halted with more to handle`
      const said = (by: string, does: string, name: string): string =>
        `could not statically read whether the step in which ${by} in s ${does} ${name} is halted by its budget before it leaves s, which declares it: leaving it takes ${name} back`
      for (const [source, send, setup, by, ran] of [
        // A thousand raised before the one that leaves: the default budget is spent first.
        [
          program(
            "{ type: 'EV' } | { type: 'E' } | { type: 'F' }",
            "on: { EV: (_, { arm, call, raise }) => { arm('t'); call('x'); for (let i = 0; i < 1000; i++) raise({ type: 'F' }); raise({ type: 'E' }) }, E: () => ({ at: 'got' }), F: () => {} },",
          ),
          ['GO', 'EV'],
          {},
          'EV',
          ['timer', 'launch', halt(1000)],
        ],
        // The move into `s` raised a thousand before what its `entered` raises, which leaves.
        [
          program(
            "{ type: 'F' } | { type: 'E' }",
            "entered: ({ arm, call, raise }) => { arm('t'); call('x'); raise({ type: 'E' }) },\n      on: { E: () => ({ at: 'got' }), F: () => {} },",
            "{ on: { GO: (_, { raise }) => { for (let i = 0; i < 1000; i++) raise({ type: 'F' }); return { at: 's' } } } }",
          ),
          ['GO'],
          {},
          'entered',
          ['timer', 'launch', halt(1000)],
        ],
        // A budget of one handler halts the step before what it raised is taken.
        [
          program(
            "{ type: 'EV' } | { type: 'E' }",
            "on: { EV: (_, { arm, call, raise }) => { arm('t'); call('x'); raise({ type: 'E' }) }, E: () => ({ at: 'got' }) },",
          ),
          ['GO', 'EV'],
          { limits: { budget: 1 } },
          'EV',
          ['timer', 'launch', halt(1)],
        ],
      ] as const) {
        const { graph, runs } = await onBothKernels(source, send, setup)
        deepStrictEqual(graph.calls, ['x in s: work, single'], source)
        deepStrictEqual(
          graph.arms.map((timer) => timer.name),
          ['t'],
          source,
        )
        deepStrictEqual(
          messages(graph).filter((each) => / (x|t) /.test(each)),
          [said(by, 'arms', 't'), said(by, 'calls', 'x')],
          source,
        )
        strictEqual(graph.complete, false)
        deepStrictEqual(runs, { reference: ran, core: ran }, source)
      }
      // An exit that raises what leaves, run by a move that stays in `s`: the move runs the exit whole, and a budget of
      // one halts the step before what the exit raised is taken.
      const exiting = program("{ type: 'NEXT' } | { type: 'AWAY' }", "on: { AWAY: () => ({ at: 'got' }) },").replace(
        'states: { a: {}, b: {} },',
        "states: { a: { exit: ({ call, raise }) => { call('x'); raise({ type: 'AWAY' }) }, on: { NEXT: () => ({ at: 's.b' }) } }, b: {} },",
      )
      const { graph, runs } = await onBothKernels(exiting, ['GO', 'NEXT'], { limits: { budget: 1 } })
      deepStrictEqual(graph.calls, ['x in s: work, single'])
      deepStrictEqual(
        messages(graph).filter((each) => each.includes(' x ')),
        [
          'could not statically read whether the step in which exit in s.a calls x is halted by its budget before it leaves s, which declares it: leaving it takes x back',
        ],
      )
      strictEqual(graph.complete, false)
      // The exit counts against the budget, so the step is halted having run two.
      const ranExit = [
        'launch',
        'defect the step ran 2 handlers, and its budget is 1, so it was halted with more to handle',
      ]
      deepStrictEqual(runs, { reference: ranExit, core: ranExit })
    },
  ],
  // holds: graph.complete-names-every-move
  [
    'what may leave the state that declares a call later in the step that calls it is said: what was raised before it, what the states its move enters and leaves raise, what they postponed, and what a state machine it tells or starts sends back',
    () => {
      const kid = `
const kid = state<{ reports: { type: 'HELLO' } | { type: 'AWAY' }; states: { k: {} } }, { type: 'PING' }>()({
  initial: 'k',
  entered: ({ report }) => { report({ type: 'HELLO' }) },
  on: { PING: (_, { report }) => { report({ type: 'AWAY' }) } },
  states: { k: {} },
})`
      const reported = "{ type: 'HELLO' } | { type: 'AWAY' }"
      const into = "IN: (_, { call }) => { call('x'); return { at: 's.b' } }"
      const away = "AWAY: () => ({ at: 'idle' })"
      for (const [by, source] of [
        // `MAKE` is raised beside `AWAY`, which leaves.
        [
          'MAKE',
          inS(
            "{ type: 'BOTH' } | { type: 'AWAY' }",
            `on: { BOTH: (_, { raise }) => { raise({ type: 'MAKE' }); raise({ type: 'AWAY' }) }, ${away} },\n      internal: { MAKE: (_, { call }) => { call('x') } },`,
            undefined,
            "{ type: 'MAKE' }",
          ),
        ],
        // What leaves is taken by the root.
        [
          'MAKE',
          inS(
            "{ type: 'BOTH' } | { type: 'AWAY' }",
            "on: { BOTH: (_, { raise }) => { raise({ type: 'MAKE' }); raise({ type: 'AWAY' }) } },\n      internal: { MAKE: (_, { call }) => { call('x') } },",
            undefined,
            "{ type: 'MAKE' }",
            away,
          ),
        ],
        // `s.a` is entered once the `entered` of `s` is raised, and its `entered` leaves.
        [
          'entered',
          inS(
            "{ type: 'NONE' }",
            "entered: ({ call }) => { call('x') },",
            "{ a: { entered: () => ({ at: 'idle' }) }, b: {} }",
          ),
        ],
        // `s.b` is entered, and its `entered` leaves, may move where it is not read, raises what leaves, or is not
        // written out; `s.a` is left, and its exit raises what leaves.
        ['IN', inS("{ type: 'IN' }", `on: { ${into} },`, "{ a: {}, b: { entered: () => ({ at: 'idle' }) } }")],
        [
          'IN',
          `declare const where: string\n${inS("{ type: 'IN' }", `on: { ${into} },`, '{ a: {}, b: { entered: () => ({ at: where }) } }')}`,
        ],
        [
          'IN',
          inS(
            "{ type: 'IN' } | { type: 'AWAY' }",
            `on: { ${into}, ${away} },`,
            "{ a: {}, b: { entered: ({ raise }) => { raise({ type: 'AWAY' }) } } }",
          ),
        ],
        [
          'IN',
          `const setupB = (scope: { raise: (event: { type: 'AWAY' }) => void }): void => { scope.raise({ type: 'AWAY' }) }\n${inS(
            "{ type: 'IN' } | { type: 'AWAY' }",
            `on: { ${into}, ${away} },`,
            '{ a: {}, b: { entered: setupB } }',
          )}`,
        ],
        [
          'IN',
          inS(
            "{ type: 'IN' } | { type: 'AWAY' }",
            `on: { ${into}, ${away} },`,
            "{ a: { exit: ({ raise }) => { raise({ type: 'AWAY' }) } }, b: {} }",
          ),
        ],
        // What `s.a` postponed is taken once the move leaves it.
        [
          'IN',
          inS(
            "{ type: 'HOLD' } | { type: 'IN' } | { type: 'AWAY' }",
            `on: { HOLD: (_, { raise }) => { raise({ type: 'AWAY' }) }, ${into}, ${away} },`,
            "{ a: { postpones: ['AWAY'] }, b: {} }",
          ),
        ],
        // A state machine `s` started reports what leaves, told to or once started by the move.
        [
          'POKE',
          `${kid}\n${inS(
            "{ type: 'POKE' } | { type: 'AWAY' } | { type: 'HELLO' }",
            `starts: (start) => ({ kid: start({ state: kid }) }),\n      on: { POKE: (_, { call, tell, child }) => { call('x'); tell(child('kid'), { type: 'PING' }) }, ${away} },`,
            undefined,
            reported,
          )}`,
        ],
        [
          'IN',
          `${kid}\n${inS(
            "{ type: 'IN' } | { type: 'AWAY' } | { type: 'HELLO' }",
            `on: { ${into}, HELLO: () => ({ at: 'idle' }) },`,
            '{ a: {}, b: { starts: (start) => ({ kid: start({ state: kid }) }) } }',
            reported,
          )}`,
        ],
        [
          'entered',
          `${kid}\n${inS(
            "{ type: 'AWAY' } | { type: 'HELLO' }",
            "entered: ({ call }) => { call('x') },\n      on: { HELLO: () => ({ at: 'idle' }) },",
            '{ a: { starts: (start) => ({ kid: start({ state: kid }) }) }, b: {} }',
            reported,
          )}`,
        ],
        // What takes what it raises tells a state machine it started, which reports what leaves.
        [
          'POKE',
          `${kid}\n${inS(
            "{ type: 'POKE' } | { type: 'PASS' } | { type: 'AWAY' } | { type: 'HELLO' }",
            `starts: (start) => ({ kid: start({ state: kid }) }),\n      on: { POKE: (_, { call, raise }) => { call('x'); raise({ type: 'PASS' }) }, PASS: (_, { tell, child }) => { tell(child('kid'), { type: 'PING' }) }, ${away} },`,
            undefined,
            reported,
          )}`,
        ],
        // An `entered` tells a state machine started outside `s`, which reports what leaves.
        [
          'entered',
          `${kid}\n${inS(
            "{ type: 'AWAY' } | { type: 'HELLO' }",
            "entered: ({ call, tell, child }) => { call('x'); tell(child('kid'), { type: 'PING' }) },",
            undefined,
            reported,
            away,
          ).replace("initial: 'idle',", "initial: 'idle',\n  starts: (start) => ({ kid: start({ state: kid }) }),")}`,
        ],
        // What leaves was raised before `s` was entered, by the move into it.
        [
          'entered',
          inS(
            "{ type: 'JUMP' } | { type: 'AWAY' }",
            `entered: ({ call }) => { call('x') },\n      on: { ${away} },`,
            undefined,
            'never',
            "JUMP: (_, { raise }) => { raise({ type: 'AWAY' }); return { at: 's' } }",
          ),
        ],
        // What `s.a` postponed, by names that are not read, may be taken once the move leaves it.
        [
          'IN',
          `declare const later: any\n${inS(
            "{ type: 'HOLD' } | { type: 'IN' } | { type: 'AWAY' }",
            `on: { HOLD: (_, { raise }) => { raise({ type: 'AWAY' }) }, ${into}, ${away} },`,
            '{ a: { postpones: later }, b: {} }',
          )}`,
        ],
      ] as const) {
        const g = graphsIn(source).at(-1)!
        deepStrictEqual(g.calls, ['x in s: work, single'], source)
        deepStrictEqual(
          messages(g).filter((said) => said.includes(' x ')),
          [
            `could not statically read whether the step in which ${by} in s calls x goes on to leave s, which declares it: leaving it takes x back`,
          ],
          source,
        )
        strictEqual(g.complete, false)
      }
      // Where nothing is raised, a part of a state inside `s` that is not read takes nothing in the step.
      const [quiet] = graphsIn(
        `declare const more: {}\n${inS("{ type: 'IN' }", "on: { IN: (_, { call }) => { call('x') } },", '{ a: { ...more }, b: {} }')}`,
      )
      deepStrictEqual(quiet!.calls, ['x in s: work, single'])
      deepStrictEqual(
        messages(quiet!).filter((said) => said.includes(' x ')),
        [],
      )
      // A handler whose moves are not all read is said for its moves, and not again for what it calls.
      const [unreadMoves] = strictGraphsIn(
        `declare const toB: { at: 's.b' }\n${inS("{ type: 'LEAVE' }", "on: { LEAVE: (_, { call, data }) => { call('x'); return data.k ? { at: 'idle' as const } : toB } },")}`,
      )
      deepStrictEqual(unreadMoves!.calls, ['x in s: work, single'])
      deepStrictEqual(
        messages(unreadMoves!).filter((said) => said.includes(' x ')),
        [],
      )
      strictEqual(unreadMoves!.complete, false)
    },
  ],
  // holds: graph.complete-names-every-move
  [
    'a handler that calls what its state declares and leaves it on some runs is said: one that may move inside it, an answer that may answer with no move, one that may return nothing, and one whose `at` may be left out, read under `exactOptionalPropertyTypes`',
    () => {
      const maybe = (by: string): string[] => [
        `could not statically read whether ${by} in s leaves s where it calls x, which s declares: leaving it takes x back`,
      ]
      const said = (g: StateGraph): [readonly string[], string[], boolean] => [
        g.calls,
        messages(g).filter((each) => each.includes(' x ')),
        g.complete,
      ]
      const on = (handler: string): string => inS("{ type: 'MAYBE' }", `on: { MAYBE: ${handler} },`)
      deepStrictEqual(
        said(
          graphsIn(
            on(
              "(_, { call, data }) => { call('x'); return data.k ? { at: 'idle' as const } : { at: 's.b' as const } }",
            ),
          )[0]!,
        ),
        [['x in s: work, single'], maybe('MAYBE'), false],
      )
      deepStrictEqual(
        said(
          graphsIn(on("(_, { call, data }) => { call('x'); if (data.k) return; return { at: 'idle' as const } }"))[0]!,
        ),
        [['x in s: work, single'], maybe('MAYBE'), false],
      )
      const answers = inS(
        "{ type: 'NONE' }",
        "answers: { Q: (_args, { call, data }) => { call('x'); return data.k ? answered(1, { at: 'idle' as const }) : 1 } },",
      ).replace("{ type: 'NONE' }, {}, never>", "{ type: 'NONE' }, { Q: { args: {}; answer: number } }, never>")
      deepStrictEqual(said(graphsIn(answers)[0]!), [['x in s: work, single'], maybe('Q (answering)'), false])
      // Under `exactOptionalPropertyTypes`, `at?: 'idle'` is `'idle'`, and the property may still be left out.
      const exact = JSON.stringify({ extends: tsconfig, compilerOptions: { exactOptionalPropertyTypes: true } })
      const [optional] = written(
        on(
          "(_, { call, data }) => { call('x'); const next: { at?: 'idle' } = data.k ? { at: 'idle' } : {}; return next }",
        ),
        { 'tsconfig.json': exact },
        (file) => analyseGraphs([file], { tsconfig: join(dirname(file), 'tsconfig.json') }).get(file) ?? [],
      )
      deepStrictEqual(said(optional!), [['x in s: work, single'], maybe('MAYBE'), false])
    },
  ],
  // holds: graph.unread-is-said
  [
    'a call an exit makes by a name that could not be read, or by a scope handed on, may be any around it, and an exit not read arms nothing',
    () => {
      const two = (name: string, place: string): string => `
export const ${name} = state<Two, { type: 'GO' } | { type: 'BACK' }>()({
  initial: 'idle',
  calls: ({ single }) => ({
    a: single({ work: async () => 1, done: () => ({ at: 'gotA' }) }),
    b: single({ work: async () => 1, done: () => ({ at: 'gotB' }) }),
  }),
  on: { GO: () => ({ at: 's' }), BACK: () => ({ at: 'idle' }) },
  states: { idle: {}, s: { ${place} }, gotA: {}, gotB: {} },
})`
      const graphs = graphsIn(`
declare const anyName: any
declare const callFor: (scope: { call: (...args: never[]) => void }) => void
type Two = { calls: { a: 'single'; b: 'single' }; states: { idle: {}; s: {}; gotA: {}; gotB: {} } }
${two('named', 'exit: ({ call }) => { call(anyName, undefined as never) }')}
${two('handed', 'exit: ({ call }) => { callFor({ call }) }')}
`)
      // An exit not read calls what a call by a name not read may, and arms nothing.
      const [notRead] = graphsIn(`
declare const makeExit: () => (scope: any) => undefined
type E = { arms: { t: 'single' }; calls: { a: 'single' }; states: { idle: {}; s: {}; late: {}; gotA: {} } }
export const e = state<E, { type: 'GO' } | { type: 'BACK' }>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => ({ at: 'late' }) }) }),
  calls: ({ single }) => ({ a: single({ work: async () => 1, done: () => ({ at: 'gotA' }) }) }),
  on: { GO: () => ({ at: 's' }), BACK: () => ({ at: 'idle' }) },
  states: { idle: {}, s: { exit: makeExit() }, late: {}, gotA: {} },
})`)
      deepStrictEqual(notRead!.calls, ['a: work, single'])
      deepStrictEqual(messages(notRead!), [
        'nothing arms t, so nothing enters late',
        'could not statically read which calls exit in s calls',
      ])
      const named = 'could not statically read call in s: anyName is any; give it a type that names the call names'
      const handed = 'could not statically read which calls s calls'
      deepStrictEqual(
        graphs.map((graph) => [graph.calls, messages(graph), graph.complete]),
        [named, handed].map((said) => [['a: work, single', 'b: work, single'], [said], false]),
      )
    },
  ],
  // holds: graph.unread-is-said
  [
    'what could not be read of a handler is what it may do and no more: one not read may call any call around it, a call handed on hides no timer, and a timer handed on hides no call',
    () => {
      const [notRead, callHanded, armHanded] = graphsIn(`
declare const makeHandler: () => (event: { type: 'GO' }, scope: any) => undefined
declare const callFor: (scope: { call: (...args: never[]) => void }) => void
declare const armFor: (scope: { arm: (...args: never[]) => void }) => void
type NotRead = { states: { s: { calls: { a: 'single' } } } }
export const notRead = state<NotRead, { type: 'GO' }>()({
  initial: 's',
  states: { s: { calls: ({ single }) => ({ a: single({ work: async () => 1 }) }), on: { GO: makeHandler() } } },
})
type CallHanded = { arms: { t: 'single' }; calls: { a: 'single' }; states: { idle: {}; late: {} } }
export const callHanded = state<CallHanded, { type: 'GO' }>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => ({ at: 'late' }) }) }),
  calls: ({ single }) => ({ a: single({ work: async () => 1 }) }),
  on: { GO: (_, { call }) => { callFor({ call }) } },
  states: { idle: {}, late: {} },
})
type ArmHanded = { arms: { t: 'single' }; calls: { a: 'single' }; states: { idle: {} } }
export const armHanded = state<ArmHanded, { type: 'GO' }>()({
  initial: 'idle',
  arms: ({ single }) => ({ t: single({ after: 5, expired: () => undefined }) }),
  calls: ({ single }) => ({ a: single({ work: async () => 1 }) }),
  on: { GO: (_, { arm, call }) => { armFor({ arm }); call('a') } },
  states: { idle: {} },
})`)
      deepStrictEqual(notRead!.calls, ['a in s: work, single'])
      deepStrictEqual(messages(notRead!), ['could not statically read GO in s'])
      deepStrictEqual(messages(callHanded!), [
        'nothing arms t, so nothing enters late',
        'could not statically read which calls this state calls',
      ])
      deepStrictEqual(messages(armHanded!), ['could not statically read which timers this state arms'])
    },
  ],
  // holds: graph.builders-read
  [
    'a call a `calls` builder returns in two ways is listed for each',
    () => {
      const [twoWays] = graphsIn(`
declare const pick: () => boolean
type Net = { here: { svc: { events: never; asks: { PING: { args: {}; answer: string } } } }; peers: {}; views: {} }
type TwoWays = { calls: { a: 'single' } }
export const twoWays = defineNet<Net>().state<TwoWays, { type: 'GO' }>()({
  calls: ({ single }) => {
    if (pick()) return { a: single({ work: async () => 1 }) }
    return { a: single('svc', 'PING', { done: () => undefined }) }
  },
  on: { GO: (_, { call }) => { call('a') } },
})`)
      deepStrictEqual(twoWays!.calls, ['a: work, single', 'a: svc PING, single'])
      deepStrictEqual(messages(twoWays!), [])
    },
  ],
  // holds: graph.dead-is-said
  [
    'a call written where the shape names none, which TypeScript refuses, is read as written',
    () => {
      const [untyped] = graphsIn(`
type Untyped = { states: { idle: {}; got: {} } }
export const untyped = state<Untyped, { type: 'GO' }>()({
  initial: 'idle',
  calls: ({ single }) => ({ x: single({ work: async () => 1, done: (): { at: 'got' } => ({ at: 'got' }) }) }),
  on: { GO: (_, { call }) => { call('x') } },
  states: { idle: {}, got: {} },
})`)
      deepStrictEqual(untyped!.calls, ['x: work, single'])
      deepStrictEqual(untyped!.moves, [{ from: 'anywhere', on: 'x (done)', to: ['got'] }])
      deepStrictEqual(untyped!.findings, [])
    },
  ],
  [
    'a state is entered at what it starts at only when it is entered itself, and at any state inside it where that is not a name',
    () => {
      const starts = (initial: string): string[] =>
        findingsIn(`
declare const some: any
declare const either: 'x' | 'y'
type Shape = { states: { idle: {}; p: { states: { x: {}; y: { states: { z: {}; z2: {} } }; w: {} } }; q: { states: { v: {} } } } }
export const begins = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: {
    idle: { on: { GO: () => ({ at: ${initial === 'none' ? `'p.w'` : `'p'`} }) } },
    p: { initial: ${initial === 'none' ? `'x'` : initial}, states: { x: {}, y: { initial: 'z', states: { z: {}, z2: {} } }, w: {} } },
    q: { initial: 'v', states: { v: {} } },
  },
})
`)[0]!
      const q = 'q is never entered, so nothing enters q.v'
      deepStrictEqual(starts(`'x'`), [
        'p.y is never entered, so nothing enters p.y.z, p.y.z2',
        'p.w is never entered',
        q,
      ])
      deepStrictEqual(starts('either'), ['p.y.z2 is never entered', 'p.w is never entered', q])
      deepStrictEqual(starts('some'), [
        'p.y.z2 is never entered',
        q,
        'could not statically read initial in p: some is any; give it a type that names the state names',
      ])
      // Entered only at a state inside it, it is not entered at what it starts at.
      deepStrictEqual(starts('none'), [
        'p.x is never entered',
        'p.y is never entered, so nothing enters p.y.z, p.y.z2',
        q,
      ])
    },
  ],
  [
    "a read or a write of the state's own work is listed as that",
    () => {
      const [graph] = graphsIn(`
declare const read: (id: string) => Promise<string>
export const s = state<{ data: { id: string; ids: string[] } }>()({
  data: { id: '', ids: [] },
  loads: (load) => ({
    one: load({ from: ['id'], args: ({ id }) => id, work: read, done: () => {} }),
    each: load({ from: ['ids'], each: ({ ids }) => ids, args: (_, key) => key, work: read, done: () => {} }),
  }),
  write: (write) => write({ work: async () => 1, done: () => {} }),
})`)
      deepStrictEqual(
        [graph!.loads, graph!.calls, graph!.findings],
        [['one: work, from id', 'each: work, each ({ ids }) => ids, from ids'], [], []],
      )
    },
  ],
  [
    'each finding carries its 1-based file, line, and column',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-locations-'))
      try {
        const file = join(work, 'located.ts')
        writeFileSync(
          file,
          [
            `import { state } from '${door}'`,
            `declare const dynTarget: string`,
            `declare const anyAt: any`,
            `declare const extra: Record<string, never>`,
            `export const located = state<`,
            `  { states: { live: {}; orphan: {} } },`,
            `  { type: 'GO' } | { type: 'UNHANDLED' }`,
            `>()({`,
            `  initial: 'live',`,
            `  arms: {`,
            `    unused: { after: 100, expired: () => {} },`,
            `  },`,
            `  on: {`,
            `    GO: (_, { tell }) => { tell(dynTarget, { type: 'X' }) },`,
            `  },`,
            `  states: {`,
            `    live: {},`,
            `    orphan: {},`,
            `  },`,
            `})`,
            `export const dyn = state<{ states: { live: {}; orphan: {} } }, { type: 'GO' }>()({`,
            `  initial: 'live',`,
            `  ...extra,`,
            `  on: {`,
            `    GO: () => ({ at: anyAt }),`,
            `  },`,
            `  states: { live: {}, orphan: {} },`,
            `})`,
          ].join('\n'),
        )
        const graphs = analyseGraphs([file], { tsconfig }).get(file) ?? []
        strictEqual(graphs.length, 2, formatGraphs(graphs))
        const [first, second] = graphs
        deepStrictEqual(first!.findings, [
          { kind: 'defect', message: 'nothing takes UNHANDLED', file, line: 5, column: 24 },
          { kind: 'defect', message: 'orphan is never entered', file, line: 18, column: 5 },
          { kind: 'defect', message: 'nothing arms unused', file, line: 11, column: 5 },
          { kind: 'uncertain', message: 'dynamic target in tell dynTarget', file, line: 14, column: 28 },
        ])
        // What a return could not be read as is said where the value is, with what to do about it.
        deepStrictEqual(second!.findings, [
          {
            kind: 'uncertain',
            message:
              'spread in definition could not be statically read: extra is not an object literal written out, or a const one nothing writes; spread one, or write its entries out',
            file,
            line: 23,
            column: 3,
          },
          {
            kind: 'uncertain',
            message: 'could not statically read moves of GO: anyAt is any; give it a type that names the state names',
            file,
            line: 25,
            column: 22,
          },
          {
            kind: 'uncertain',
            message: 'orphan may be entered by GO, definition, which could not be read',
            file,
            line: 27,
            column: 23,
          },
        ])
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  // holds: graph.found-by-type
  [
    'curried builders (including compiled .d.ts facades and stored variables) are detected without double-counting non-Def factories',
    () => {
      const doorSource = join(root, 'door', 'index.ts').replaceAll('\\', '/')
      const beside = {
        'facade.d.ts': `import type { AnyEvent } from '${door}'\nimport type { Asks, Shape, State, Typed } from '${doorSource}'\nexport declare const packState: <S extends Shape, E extends AnyEvent = never, A extends Asks = {}>() => (def: Typed<S, '', S, E, A, never>) => State<S, E, A>\n`,
      }
      const gs = graphsIn(
        `
import { packState } from './facade'
type StoredShape = { states: { a: {}; b: {} } }
type BoundShape = { states: { a: {}; b: {} } }
type FacadeDirectShape = { states: { a: {}; b: {} } }
type FacadeCurriedShape = { states: { a: {}; b: {} } }
type FactoryShape = { data: { n: number }; states: { a: {}; b: {} } }
type Net = { here: {}; peers: {}; views: {} }
const makeStored = state<StoredShape, { type: 'GO' }>()
export const stored = makeStored({ initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} } })
const builders = { make: defineNet<Net>().state<BoundShape, { type: 'GO' }>() }
export const bound = builders.make({ initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} } })
export const facadeDirect = packState<FacadeDirectShape, { type: 'GO' }>()({ initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} } })
const makeFromFacade = packState<FacadeCurriedShape, { type: 'GO' }>()
export const facadeCurried = makeFromFacade({ initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} } })
const makeFactory = (n: number) =>
  state<FactoryShape, { type: 'GO' }>()({ data: { n }, initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} } })
export const built = makeFactory(1)`,
        beside,
      )
      deepStrictEqual(
        gs.map((g) => g.title),
        ['StoredShape', 'BoundShape', 'FacadeDirectShape', 'FacadeCurriedShape', 'FactoryShape'],
      )
      for (const g of gs) {
        deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
        deepStrictEqual(g.findings, [])
      }
    },
  ],
  [
    'program and tsconfig caches invalidate when package.json types change or an extended tsconfig appears',
    () => {
      const work = mkdtempSync(join(tmpdir(), 'apack-graph-cache-'))
      try {
        const pkgDir = join(work, 'node_modules', 'demo-pkg')
        mkdirSync(pkgDir, { recursive: true })
        writeFileSync(join(pkgDir, 'a.d.ts'), `export declare const next: { at: 'a' }\n`)
        writeFileSync(join(pkgDir, 'b.d.ts'), `export declare const next: { at: 'b' }\n`)
        writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'demo-pkg', types: './a.d.ts' }))
        writeFileSync(
          join(work, 'tsconfig.json'),
          JSON.stringify({
            extends: './base',
            compilerOptions: {
              module: 'NodeNext',
              moduleResolution: 'NodeNext',
              allowImportingTsExtensions: true,
              noEmit: true,
            },
          }),
        )
        const file = join(work, 'states.ts')
        writeFileSync(
          file,
          `import { state } from '${door}'\nimport { next } from 'demo-pkg'\nexport const s = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({ initial: 'a', on: { GO: () => next }, states: { a: {}, b: {} } })\n`,
        )
        const read = () => analyseGraphs([file], { tsconfig: join(work, 'tsconfig.json') }).get(file)![0]!
        deepStrictEqual(read().moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])

        // Updating package.json "types" while a.d.ts still exists must not reuse a stale module resolution.
        writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name: 'demo-pkg', types: './b.d.ts' }))
        deepStrictEqual(read().moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])

        // Creating a previously missing extended tsconfig must invalidate cached tsconfig options.
        writeFileSync(join(work, 'alias.ts'), `export const target = { at: 'a' as const }\n`)
        writeFileSync(
          join(work, 'alias-state.ts'),
          `import { state } from '${door}'\nimport { target } from '@alias'\nexport const s = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({ initial: 'a', on: { GO: () => target }, states: { a: {}, b: {} } })\n`,
        )
        const readAlias = () =>
          analyseGraphs([join(work, 'alias-state.ts')], { tsconfig: join(work, 'tsconfig.json') }).get(
            join(work, 'alias-state.ts'),
          )![0]!
        strictEqual(readAlias().complete, false)
        writeFileSync(
          join(work, 'base.json'),
          JSON.stringify({ compilerOptions: { paths: { '@alias': ['./alias.ts'] } } }),
        )
        deepStrictEqual(readAlias().moves, [{ from: 'anywhere', on: 'GO', to: ['a'] }])
        strictEqual(readAlias().complete, true)
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'getter-written arms, loads, and follows options print their property name on one line',
    () => {
      const [g] = graphsIn(`
type Net = {
  here: {}
  peers: {}
  views: { docs: { item: { args: { id: string }; rows: string } } }
}
const net = defineNet<Net>().state
type Shape = { arms: { pulse: 'single' }; data: { n: number; ids: string[] } }
export const s = net<Shape, never>()({
  data: { n: 0, ids: [] },
  arms: ({ single }) => ({
    pulse: single({
      get after() {
        return 300
      },
      expired: () => {},
    }),
  }),
  loads: (load) => ({
    got: load({
      get from() {
        return ['n'] as const
      },
      args: (d) => ({ n: d.n }),
      work: async (input: { n: number }) => input.n,
      done: () => {},
    }),
  }),
  follows: (follow) => ({
    items: follow({
      feature: 'docs',
      view: 'item',
      get each() {
        return (d: { ids: string[] }) => d.ids
      },
      args: (_, id) => ({ id }),
      updated: () => {},
    }),
  }),
})`)
      deepStrictEqual(g!.arms, [{ name: 'pulse', in: '', kind: 'single', after: 'after', whenArmed: 'restart' }])
      deepStrictEqual(g!.loads, ['got: work, from what from names'])
      // A getter beside them may write the feature and the view as it is read, so they are not read as written.
      deepStrictEqual(g!.follows, ['items: ? ?, each each'])
      for (const line of [...g!.arms.map((a) => a.after), ...g!.loads, ...g!.follows]) ok(!line.includes('\n'), line)
    },
  ],
  [
    'unwraps cast, satisfies, frozen, and immutable const array literals in from labels',
    () => {
      const beside = {
        'frozen-keys.ts': `export const frozenExport = Object.freeze(['q'] as const)\n`,
      }
      const [g] = graphsIn(
        `
import { frozenExport } from './frozen-keys.ts'
type Shape = { data: { q: string; r: string } }
declare const get: (input: { q: string; r?: string }) => Promise<string>
const localKeys = ['q'] as const
const extra = ['r'] as const
const frozenLocal = Object.freeze(['q'] as 'q'[])
export const s = state<Shape, never>()({
  data: { q: '', r: '' },
  loads: (load) => ({
    castOne: load({ from: ['q'] as 'q'[], args: (d) => ({ q: d.q }), work: get, done: () => {} }),
    castTwo: load({ from: ['q', 'r'] as ('q' | 'r')[], args: (d) => ({ q: d.q, r: d.r }), work: get, done: () => {} }),
    sat: load({ from: ['q'] as const satisfies readonly ('q')[], args: (d) => ({ q: d.q }), work: get, done: () => {} }),
    angle: load({ from: <'q'[]>['q'], args: (d) => ({ q: d.q }), work: get, done: () => {} }),
    empty: load({ from: [] as ('q')[], args: () => ({ q: '' }), work: get, done: () => {} }),
    viaConst: load({ from: localKeys, args: (d) => ({ q: d.q }), work: get, done: () => {} }),
    viaFrozenExport: load({ from: frozenExport, args: (d) => ({ q: d.q }), work: get, done: () => {} }),
    viaFrozenLocal: load({ from: frozenLocal, args: (d) => ({ q: d.q }), work: get, done: () => {} }),
    viaSpread: load({ from: [...localKeys, ...extra], args: (d) => ({ q: d.q, r: d.r }), work: get, done: () => {} }),
  }),
})`,
        beside,
      )
      strictEqual(g!.complete, true, messages(g!).join('; '))
      deepStrictEqual(g!.findings, [])
      deepStrictEqual(g!.loads, [
        'castOne: work, from q',
        'castTwo: work, from q, r',
        'sat: work, from q',
        'angle: work, from q',
        'empty: work, once',
        'viaConst: work, from q',
        'viaFrozenExport: work, from q',
        'viaFrozenLocal: work, from q',
        'viaSpread: work, from q, r',
      ])
    },
  ],
  [
    'follows local const load template spreads inside exported factory functions',
    () => {
      const [fnFactory, arrowFactory] = graphsIn(`
type Shape = { data: { q: string }; states: { a: {}; b: {} } }
declare const get: (input: [string, string]) => Promise<string>
export function make(param: string) {
  const template = {
    from: ['q'] as 'q'[],
    args: (d: { q: string }): [string, string] => [param, d.q],
    work: get,
    done: () => undefined,
  }
  return state<Shape, { type: 'NEXT' }>()({
    data: { q: '' },
    initial: 'a',
    on: { NEXT: () => ({ at: 'b' }) },
    states: {
      a: { loads: (load) => ({ got: load({ ...template }) }) },
      b: { loads: (load) => ({ got: load({ ...template }) }) },
    },
  })
}
export const makeArrow = (param: string) => {
  const template = {
    from: ['q'] as const,
    args: (d: { q: string }): [string, string] => [param, d.q],
    work: get,
    done: () => undefined,
  }
  const built = state<Shape, { type: 'NEXT' }>()({
    data: { q: '' },
    initial: 'a',
    on: { NEXT: () => ({ at: 'b' }) },
    states: {
      a: { loads: (load) => ({ got: load({ ...template }) }) },
      b: { loads: (load) => ({ got: load({ ...template }) }) },
    },
  })
  return built
}`)
      for (const g of [fnFactory!, arrowFactory!]) {
        strictEqual(g.complete, true, messages(g).join('; '))
        deepStrictEqual(g.findings, [])
        deepStrictEqual(g.loads, ['got in a: work, from q', 'got in b: work, from q'])
      }
    },
  ],
  [
    'function initial marks all returned branches live, keeps unreachable siblings dead, and stays complete',
    () => {
      const [g] = graphsIn(`
type Feed = {
  data: { id: string | null; mode: 'x' | 'y' }
  states: {
    around: { states: { x: {}; y: {}; z: {} } }
    live: {}
    orphan: {}
  }
}
export const feed = state<Feed>()({
  data: { id: null, mode: 'x' },
  initial: (d) => (d.id ? 'around' : 'live'),
  states: {
    around: {
      initial: ({ mode }) => mode,
      states: { x: {}, y: {}, z: {} },
    },
    live: {},
    orphan: {},
  },
})`)
      strictEqual(g!.complete, true)
      deepStrictEqual(g!.initials, { '': ['around', 'live'], around: ['x', 'y'] })
      deepStrictEqual(
        g!.findings.map((f) => [f.kind, f.message]),
        [
          ['defect', 'around.z is never entered'],
          ['defect', 'orphan is never entered'],
        ],
      )
    },
  ],
  [
    'function initial written as method, const arrow, or calling a local helper is statically read',
    () => {
      const graphs = graphsIn(`
type S = { data: { flag: boolean }; states: { a: {}; b: {}; c: {} } }
const pickConst = (d: { readonly flag: boolean }) => (d.flag ? 'a' : 'b')
function pickHelper(flag: boolean) { return flag ? 'a' : 'b' }
export const byMethod = state<S>()({
  data: { flag: false },
  initial(d) { return d.flag ? 'a' : 'b' },
  states: { a: {}, b: {}, c: {} },
})
export const byConst = state<S>()({
  data: { flag: false },
  initial: pickConst,
  states: { a: {}, b: {}, c: {} },
})
export const byHelper = state<S>()({
  data: { flag: false },
  initial: (d) => pickHelper(d.flag),
  states: { a: {}, b: {}, c: {} },
})`)
      for (const g of graphs) {
        strictEqual(g.complete, true, g.title)
        deepStrictEqual(g.initials, { '': ['a', 'b'] })
        deepStrictEqual(
          g.findings.map((f) => f.message),
          ['c is never entered'],
        )
      }
    },
  ],
  [
    'function initial passing data to a helper that reads properties stays complete',
    () => {
      const graphs = graphsIn(`
type S = { data: { mode: 'a' | 'b' }; states: { a: {}; b: {}; c: {} } }
const pick = (x: { mode: 'a' | 'b' }) => x.mode
const wrap = (y: { mode: 'a' | 'b' }) => pick(y)
const pickDestruct = ({ mode }: { mode: 'a' | 'b' }) => mode
export const directHelper = state<S>()({
  data: { mode: 'a' },
  initial: (d) => pick(d),
  states: { a: {}, b: {}, c: {} },
})
export const chainedHelper = state<S>()({
  data: { mode: 'a' },
  initial: (d) => wrap(d),
  states: { a: {}, b: {}, c: {} },
})
export const destructuredHelper = state<S>()({
  data: { mode: 'a' },
  initial: (d) => pickDestruct(d),
  states: { a: {}, b: {}, c: {} },
})`)
      for (const g of graphs) {
        strictEqual(g.complete, true, g.title)
        deepStrictEqual(g.initials, { '': ['a', 'b'] }, g.title)
        deepStrictEqual(
          g.findings.map((f) => f.message),
          ['c is never entered'],
          g.title,
        )
      }
    },
  ],
  [
    'function initial with nullish coalescing or logical OR fallback stays complete and marks both branches live',
    () => {
      const [byNullish, byOr] = graphsIn(`
type Feed = {
  data: { id: 'around' | null; alt: 'around' | '' | null }
  states: { around: {}; live: {}; orphan: {} }
}
export const feedNullish = state<Feed>()({
  data: { id: null, alt: null },
  initial: (d) => d.id ?? 'live',
  states: { around: {}, live: {}, orphan: {} },
})
export const feedOr = state<Feed>()({
  data: { id: null, alt: null },
  initial: (d) => d.alt || 'live',
  states: { around: {}, live: {}, orphan: {} },
})`)
      for (const g of [byNullish!, byOr!]) {
        strictEqual(g.complete, true, g.title)
        deepStrictEqual(g.initials, { '': ['around', 'live'] })
        deepStrictEqual(
          g.findings.map((f) => [f.kind, f.message]),
          [['defect', 'orphan is never entered']],
        )
      }
    },
  ],
  [
    'function initial with optional-chain or record nullish fallback and reused alias in helper branches stays complete',
    () => {
      const [optNullish, recNullish, helperOptNullish, aliasBranches] = graphsIn(`
type D = {
  flag: boolean
  mode: 'a' | 'b'
  nested?: { mode: 'a' }
  rec: Record<string, 'a'>
}
type S = { data: D; states: { a: {}; b: {}; c: {} } }
const base: D = { flag: false, mode: 'a', rec: {} }
const pick = (x: D) => x.mode
const pickOpt = (x: D) => x.nested?.mode
export const sOptNullish = state<S>()({
  data: base,
  initial: (d) => d.nested?.mode ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sRecNullish = state<S>()({
  data: base,
  initial: (d) => d.rec['missing'] ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sHelperOptNullish = state<S>()({
  data: base,
  initial: (d) => pickOpt(d) ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sAliasBranches = state<S>()({
  data: base,
  initial: (d) => {
    const alias = d
    return pick(d.flag ? alias : alias)
  },
  states: { a: {}, b: {}, c: {} },
})`)
      for (const [label, g] of [
        ['optNullish', optNullish!],
        ['recNullish', recNullish!],
        ['helperOptNullish', helperOptNullish!],
        ['aliasBranches', aliasBranches!],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials, { '': ['a', 'b'] }, label)
        deepStrictEqual(
          g.findings.map((f) => [f.kind, f.message]),
          [['defect', 'c is never entered']],
          label,
        )
      }
    },
  ],
  [
    'graph.text prints data-dependent initial choices for root, compound, nested compound, and unknown initials',
    () => {
      const [nested, unknownInit] = graphsIn(`
declare const openChoice: string
type Flow = {
  data: { id: string | null; flag: boolean; step: 'one' | 'two' }
  states: {
    idle: {}
    outer: {
      states: {
        a: { states: { one: {}; two: {} } }
        b: { states: { x: {} } }
      }
    }
  }
}
export const flow = state<Flow>()({
  data: { id: null, flag: false, step: 'one' },
  initial: (d) => (d.id ? 'outer' : 'idle'),
  states: {
    idle: {},
    outer: {
      initial: (d) => (d.flag ? 'a' : 'b'),
      states: {
        a: {
          initial: ({ step }) => step,
          states: { one: {}, two: {} },
        },
        b: {
          initial: 'x',
          states: { x: {} },
        },
      },
    },
  },
})
type UnknownInit = { data: {}; states: { a: {}; b: {} } }
export const dyn = state<UnknownInit>()({
  data: {},
  // A cast is what the value is said to be, and is read as that; \`any\` says nothing of which state it is.
  initial: () => openChoice as any,
  states: { a: {}, b: {} },
})`)
      const lines = nested!.text.split('\n')
      // Each compound state's initial is written first under it, a static one as well as one worked out from data.
      ok(lines.includes('  initial → outer | idle'), nested!.text)
      ok(lines.includes('    initial → outer.a | outer.b'), nested!.text)
      ok(lines.includes('      initial → outer.a.one | outer.a.two'), nested!.text)
      ok(lines.includes('      initial → outer.b.x'), nested!.text)
      ok(unknownInit!.text.split('\n').includes('  initial → ?'), unknownInit!.text)
    },
  ],
  [
    'function initial keeps destructured params, provably truthy && LHS, and optional mid-chain dynamic lookups complete',
    () => {
      const [destrMode, destrOpt, litAnd, paramAnd, optMidTable] = graphsIn(`
type D = {
  mode: 'a' | 'b'
  nested?: { mode: 'a' }
  k: 'x' | 'y'
}
type S = { data: D; states: { a: {}; b: {}; c: {} } }
const base: D = { mode: 'a', k: 'x' }
const table: Record<string, { p: 'a' } | undefined> = { x: { p: 'a' } }
export const sDestrMode = state<S>()({
  data: base,
  initial: ({ mode }) => mode,
  states: { a: {}, b: {}, c: {} },
})
export const sDestrOpt = state<S>()({
  data: base,
  initial: ({ nested }) => nested?.mode ?? 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sLitAnd = state<S>()({
  data: base,
  initial: () => 'nonempty' && 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sParamAnd = state<S>()({
  data: base,
  initial: (d) => d.mode && 'b',
  states: { a: {}, b: {}, c: {} },
})
export const sOptMidTable = state<S>()({
  data: base,
  initial: (d) => table[d.k]?.p ?? 'b',
  states: { a: {}, b: {}, c: {} },
})`)
      for (const [label, g] of [
        ['destrMode', destrMode!],
        ['destrOpt', destrOpt!],
        ['optMidTable', optMidTable!],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials, { '': ['a', 'b'] }, label)
        deepStrictEqual(
          g.findings.map((f) => [f.kind, f.message]),
          [['defect', 'c is never entered']],
          label,
        )
      }
      for (const [label, g] of [
        ['litAnd', litAnd!],
        ['paramAnd', paramAnd!],
      ] as const) {
        strictEqual(g.complete, true, label)
        deepStrictEqual(g.initials, { '': ['b'] }, label)
        deepStrictEqual(
          g.findings.map((f) => [f.kind, f.message]),
          [
            ['defect', 'a is never entered'],
            ['defect', 'c is never entered'],
          ],
          label,
        )
      }
    },
  ],
  [
    'derives titles for inline shape type literals from enclosing bindings, exports, properties, and factory functions',
    () => {
      const gs = graphsIn(`
type MyShape = { states: { a: {}; b: {} } }
type Box<T> = { data: { value: T } }
const named = state<MyShape>()({ initial: 'a', states: { a: {}, b: {} } })
const genericNamed = state<Box<number>>()({ data: { value: 1 } })
const counter = state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } })
export const exportedDef = state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } })
export function makeWidget() {
  return state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } })
}
const makeArrow = () => state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } })
export const wrapped = (state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } }) as const)
const bag = {
  myDef: state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } }),
  'str-def': state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } }),
}
class Holder {
  propDef = state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } })
}
void [named, genericNamed, counter, makeArrow, bag, Holder]
export default state<{ states: { a: {}; b: {} } }>()({ initial: 'a', states: { a: {}, b: {} } })`)
      deepStrictEqual(
        gs.map((g) => g.title),
        [
          'MyShape',
          'Box<number>',
          'counter',
          'exportedDef',
          'makeWidget',
          'makeArrow',
          'wrapped',
          'myDef',
          'str-def',
          'propDef',
          'default',
        ],
      )
    },
  ],
  [
    'falls back cleanly for bare inline shapes and handles parenthesized, satisfies, method, and anonymous non-const builders',
    () => {
      const gs = graphsIn(`
interface IfaceShape { states: { a: {} } }
type AliasShape = { states: { a: {} } }
state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
const parenShape = state<({ states: { a: {} } })>()({ initial: 'a', states: { a: {} } })
export const satisfiesDef = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } }) satisfies object
let anonBuilder = state<{ states: { a: {} } }>()
export const fromLet = anonBuilder({ initial: 'a', states: { a: {} } })
let ifaceBuilder = state<IfaceShape>()
export const fromIface = ifaceBuilder({ initial: 'a', states: { a: {} } })
let aliasBuilder = state<AliasShape>()
export const fromAlias = aliasBuilder({ initial: 'a', states: { a: {} } })
const methodHost = {
  makeMethod() {
    return state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  },
  get getterDef() {
    return state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  },
}
const fnExpr = function () {
  return state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
}
void function namedOnly() {
  return state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
}
const dynamicKey = 'k'
const computedBag = {
  [dynamicKey]: state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } }),
}
void [parenShape, methodHost, fnExpr, computedBag]
export default function () {
  return state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
}`)
      deepStrictEqual(
        gs.map((g) => g.title),
        [
          '{ states: { a: {} } } (1)',
          'parenShape',
          'satisfiesDef',
          'fromLet',
          'IfaceShape',
          'AliasShape',
          'makeMethod',
          'getterDef',
          'fnExpr',
          'namedOnly',
          '{ states: { a: {} } } (2)',
          'default',
        ],
      )
    },
  ],
  [
    'disambiguates colliding inline-derived titles by enclosing scope and keeps matching text headers',
    () => {
      const gs = graphsIn(`
export function makeA() {
  const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  return def
}
export function makeB() {
  const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  return def
}
class MyClass {
  makeC() {
    const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
    return def
  }
}
const makeD = () => {
  const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  return def
}
const bag = {
  makeE: {
    def: state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } }),
  },
}
void [MyClass, makeD, bag]`)
      deepStrictEqual(
        gs.map((g) => g.title),
        ['makeA.def', 'makeB.def', 'MyClass.makeC.def', 'makeD.def', 'bag.makeE.def'],
      )
      deepStrictEqual(
        gs.map((g) => g.text.split('\n')[0]),
        ['makeA.def', 'makeB.def', 'MyClass.makeC.def', 'makeD.def', 'bag.makeE.def'],
      )
    },
  ],
  [
    'disambiguates colliding inline-derived titles in anonymous blocks with deterministic numeric suffixes',
    () => {
      const gs = graphsIn(`
{
  const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  void def
}
{
  const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  void def
}
export function make() {
  {
    const inner = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
    void inner
  }
  {
    const inner = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
    void inner
  }
}`)
      deepStrictEqual(
        gs.map((g) => g.title),
        ['def (1)', 'def (2)', 'make.inner (1)', 'make.inner (2)'],
      )
      deepStrictEqual(
        gs.map((g) => g.text.split('\n')[0]),
        ['def (1)', 'def (2)', 'make.inner (1)', 'make.inner (2)'],
      )
    },
  ],
  [
    'keeps unique factory-local inline titles short and rejects blank or multiline string literal property keys',
    () => {
      const gs = graphsIn(`
export function makeOnly() {
  const def = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } })
  return def
}
const bag = {
  '   ': state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } }),
  'bad\\nkey': state<{ states: { a: {} } }>()({ initial: 'a', states: { a: {} } }),
}
void bag`)
      deepStrictEqual(
        gs.map((g) => g.title),
        ['def', '{ states: { a: {} } } (1)', '{ states: { a: {} } } (2)'],
      )
      strictEqual(gs[0]!.text.split('\n')[0], 'def')
    },
  ],
  [
    'graph.text is an outline: each state nested in its parent, with all it holds written under it',
    () => {
      const [graph] = graphsIn(`
declare const read: (id: string) => Promise<string>
type Shape = {
  data: { id: string }
  states: { idle: {}; busy: { arms: { late: 'single' }; states: { fetching: {}; saving: {} } }; failed: {} }
}
export const s = state<Shape, { type: 'GO' } | { type: 'BACK' } | { type: 'NOTE' }>()({
  data: { id: '' },
  initial: 'idle',
  on: { BACK: () => ({ at: 'idle' }), NOTE: () => {} },
  states: {
    idle: { on: { GO: () => ({ at: 'busy' }) } },
    busy: {
      initial: 'fetching',
      arms: ({ single }) => ({ late: single({ after: 100, expired: () => ({ at: 'failed' }) }) }),
      on: { BACK: () => ({ at: 'busy.fetching' }) },
      states: {
        fetching: {
          loads: (load) => ({ got: load({ from: ['id'], args: ({ id }) => id, work: read, done: (_, { arm }) => { arm('late'); return { at: 'busy.saving' } } }) }),
        },
        saving: { run: (run) => run({ work: async () => 1, done: (outcome) => ({ at: outcome.ok ? 'idle' : 'failed' }) }) },
      },
    },
    failed: {},
  },
})`)
      strictEqual(
        graph!.text,
        [
          'Shape',
          '  initial → idle',
          '  on BACK → idle',
          '  on NOTE: data only',
          '  idle',
          '    on GO → busy',
          '  busy',
          '    initial → busy.fetching',
          '    on BACK → busy.fetching',
          '    arms late: 100ms, single',
          '      expired → failed',
          '    fetching',
          '      loads got: work, from id',
          '        done → busy.saving',
          '    saving',
          '      run: work',
          '        done → idle | failed',
          '  failed',
          "  reaches: arm 'late'",
          '  findings: none',
        ].join('\n'),
      )

      // Internal handlers, entries written out of KINDS order, on/internal events shaped like `<name> (<heard>)`,
      // colliding names across kinds, starts (root + nested each), loads progress, unarmed-timer expiry, mixed known + ?,
      // '' state, leaf with initial, stray states (multiple handlers + placed-only), and CRLF normalization.
      const [, rich, strayGraph, leafWithInit] = graphsIn(`
declare const flag: boolean
declare const anyNext: () => any
declare const read: (v: number) => Promise<number>
type Child = { data: { v: number } }
const child = state<Child>()({ data: { v: 0 } })
type Net = {
  here: { svc: { events: never; asks: { PING: { args: {}; answer: number } } } }
  peers: {}
  views: { svc: { v: { rows: number } } }
}
const net = defineNet<Net>().state
type Rich = {
  arms: { drop: 'single'; pulse: 'each' }
  data: { v: number }
  states: { '': {}; ready: {}; done: {} }
}
export const r = net<
  Rich,
  { type: 'GO' } | { type: 'got (done)' },
  { GET: { args: {}; answer: number } },
  { type: 'STEP' } | { type: 'got (done)' }
>()({
  data: { v: 0 },
  initial: '',
  arms: ({ single, each }) => ({
    drop: single({ after: 50, expired: () => ({ at: 'done' }) }),
    pulse: each({ after: 100, whenArmed: 'ignore', expired: () => ({ at: 'ready' }) }),
  }),
  loads: (load) => ({
    got: load({ from: ['v'], args: ({ v }) => v, work: read, done: () => ({ at: 'done' }), progress: () => {} }),
  }),
  follows: (follow) => ({ watch: follow({ feature: 'svc', view: 'v', updated: () => ({ at: 'done' }) }) }),
  starts: (start) => ({ ping: start({ state: child }) }),
  answers: { GET: () => answered(1, { at: 'done' }) },
  internal: { STEP: () => ({ at: 'done' }), 'got (done)': () => ({ at: 'ready' }) },
  on: {
    GO: (_, { arm, disarm }) => {
      arm('pulse')
      disarm('pulse')
      if (flag) return { at: 'ready' }
      return anyNext()
    },
    'got (done)': () => ({ at: 'done' }),
  },
  states: { '': {}, ready: { starts: (start) => ({ kid: start({ state: child, each: () => ['k'] }) }) }, done: {} },
})
type Stray = { states: { a: {} } }
export const st = net<Stray, { type: 'GO' } | { type: 'BACK' }>()({
  initial: 'a',
  states: {
    a: {},
    ghost: { on: { GO: () => ({ at: 'a' as const }), BACK: () => {} } },
    ghost2: { follows: (follow) => ({ w: follow({ feature: 'svc', view: 'v' }) }) },
  },
})
export const leaf = state<{}>()({ initial: 'a' })`)
      deepStrictEqual(rich!.starts, ['ping', 'kid (each) in ready'])
      strictEqual(
        rich!.text,
        [
          'Rich',
          "  initial → ''",
          '  internal STEP → done',
          '  internal got (done) → ready',
          '  on GO → ready | ?',
          '  on got (done) → done',
          '  drop (expired) → done',
          '  answers GET',
          '    answering → done',
          '  starts ping',
          '  follows watch: svc v, once',
          '    updated → done',
          '  loads got: work, from v',
          '    done → done',
          '    progress: data only',
          '  arms pulse: 100ms, each, ignored while armed',
          '    expired → ready',
          "  ''",
          '  ready',
          '    starts kid (each)',
          '  done',
          "  reaches: arm 'pulse', disarm 'pulse'",
          '  findings: nothing arms drop; could not statically read moves of GO: anyNext() is any; give it a type that names the state names it moves to',
        ].join('\n'),
      )
      strictEqual(
        strayGraph!.text,
        [
          'Stray',
          '  initial → a',
          '  a',
          '  ghost',
          '    on GO → a',
          '    on BACK: data only',
          '  ghost2',
          '    follows w: svc v, once',
          '  findings: none',
        ].join('\n'),
      )
      ok(!leafWithInit!.text.includes('initial →'), leafWithInit!.text)
      const [crlf, crlfState] = graphsIn(
        [
          'void state<{',
          '  states: { a: {} }',
          '}>()({ initial: "a", states: { a: {} } })',
          "export const crlfState = state<{ states: { 'a\\r\\nb': {} } }>()({ initial: 'a\\r\\nb', states: { 'a\\r\\nb': {} } })",
        ].join('\r\n'),
      )
      ok(crlf!.text.startsWith('{ states: { a: {} } }\n'), crlf!.text)
      ok(!crlf!.text.includes('\r'), crlf!.text)
      ok(crlfState!.text.includes('  a\nb\n'), crlfState!.text)
      ok(!crlfState!.text.includes('\r'), crlfState!.text)
    },
  ],
  [
    'on and internal handlers with the same event keep separate dynamic-note ownership',
    () => {
      const [g] = graphsIn(`
type S = { states: { a: {}; b: {} } }
declare const ext: () => { at: string }
export const s = state<S, { type: 'TICK' }, {}, { type: 'TICK' }>()({
  initial: 'a',
  on: { TICK: () => ({ at: 'b' as string }) },
  internal: { TICK: ext },
  states: { a: {}, b: {} },
})`)
      strictEqual(g!.complete, false)
      ok(
        g!.findings.some((f) => f.message.includes('dynamic move target in TICK (at is string)')),
        JSON.stringify(g!.findings),
      )
      const dyn = g!.findings.find((f) => f.message.includes('dynamic move target in TICK (at is string)'))!
      // Points to the surviving internal.TICK handler (line 7) rather than the overwritten on.TICK (line 6).
      strictEqual(dyn.line, 7)
    },
  ],
  [
    'answers recognizes wrapped, intersected, and extended answered types while ignoring plain objects and fake ones',
    () => {
      const [g] = graphsIn(`
import type { AnsweredWith } from '${door}'
type S = { states: { a: {}; b: {}; c: {}; d: {} } }
const ANSWERED = Symbol('fake')
interface FakeSym { readonly [ANSWERED]: true; readonly answer: number; readonly next: { at: 'b' } }
type FakeRec = Record<typeof ANSWERED, true> & { readonly answer: number; readonly next: { at: 'b' } }
type LibNoBrand = Pick<AnsweredWith<number, { at: 'b' }>, 'answer' | 'next'>
type Asks = {
  RO: { args: {}; answer: number }
  INTER: { args: {}; answer: number }
  SUB: { args: {}; answer: number }
  PLAIN: { args: {}; answer: { answer: number; next: { at: 'b' } } }
  FAKE: { args: {}; answer: FakeAnswered<number, { at: 'b' }> }
  FAKE_SYM: { args: {}; answer: FakeSym }
  FAKE_REC: { args: {}; answer: FakeRec }
  LIB_NO_BRAND: { args: {}; answer: LibNoBrand }
}
type Sub = AnsweredWith<number, { at: 'd' }>
interface SubAnswered extends Sub {}
interface FakeAnswered<V, X> { answer: V; next: X }
declare const ans: {
  RO: () => Readonly<AnsweredWith<number, { at: 'b' }>>
  INTER: () => AnsweredWith<number, { at: 'c' }> & { tag: true }
  SUB: () => SubAnswered
  PLAIN: () => { answer: number; next: { at: 'b' } }
  FAKE: () => FakeAnswered<number, { at: 'b' }>
  FAKE_SYM: () => FakeSym
  FAKE_REC: () => FakeRec
  LIB_NO_BRAND: () => LibNoBrand
}
export const s = state<S, never, Asks>()({
  initial: 'a',
  answers: ans,
  states: { a: {}, b: {}, c: {}, d: {} },
})
void answered`)
      deepStrictEqual(g!.moves, [
        { from: 'anywhere', on: 'RO (answering)', to: ['b'] },
        { from: 'anywhere', on: 'INTER (answering)', to: ['c'] },
        { from: 'anywhere', on: 'SUB (answering)', to: ['d'] },
      ])
    },
  ],
  [
    'arms table uses right-wins deduplication, reads options written elsewhere by their type, and drops into unreadArms what a spread or computed key may overwrite',
    () => {
      const [dedup, unreadOverwrite, unreadSpread, unreadComputed, multiline, nestedUnknowns] = graphsIn(`
type S = { arms: { t: 'single'; u: 'single' }; states: { a: { arms: { sub: 'single' } }; b: { arms: { sib: 'single' } } } }
declare const bad: () => unknown
declare const more: Record<string, unknown>
declare const k: string
declare const cond: boolean
declare const optsA: { after: number; expired: () => void }
declare const optsB: { after: number; expired: () => void }
declare const noAfterOpts: { whenArmed?: 'ignore'; expired: () => void }
declare const hiddenState: { loads: () => { hiddenLoad: never } }
export const dedup = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    t: single({ after: 100, expired: () => {} }),
    ['t']: single({ after: 200, whenArmed: 'ignore', expired: () => {} }),
    u: single({ after: 300, expired: () => {} }),
  }),
  loads: (load) => ({
    ...(more as Record<string, never>),
    t: bad() as never,
  }),
  on: { GO: (_e, { arm }) => { arm('t'); arm('u') } },
  states: {
    a: { arms: ({ single }) => ({ sub: single({ after: 50, expired: () => {} }) }), on: { GO: (_e, { arm }) => { arm('sub') } } },
    b: { arms: ({ single }) => ({ sib: single({ after: 60, expired: () => {} }) }), on: { GO: (_e, { arm }) => { arm('sib') } } },
  },
})
export const unreadOverwrite = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    t: single({ after: 100, expired: () => {} }),
    u: single({ after: 300, expired: () => {} }),
    ['t']: single(bad() as never),
  }),
  on: { GO: (_e, { arm }) => { arm('t'); arm('u') } },
  states: {
    a: { arms: ({ single }) => ({ sub: single({ after: 50, expired: () => {} }) }), on: { GO: (_e, { arm }) => { arm('sub') } } },
    b: {},
  },
})
export const unreadSpread = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    t: single({ after: 100, expired: () => {} }),
    u: single({ after: 300, expired: () => {} }),
  }),
  on: { GO: (_e, { arm }) => { arm('t'); arm('u') } },
  states: {
    a: {
      arms: ({ single }) => ({
        sub: single({ after: 50, expired: () => {} }),
        ...(more as Record<string, never>),
      }),
      on: { GO: (_e, { arm }) => { arm('sub') } },
    },
    b: {},
  },
})
export const unreadComputed = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    t: single({ after: 100, expired: () => {} }),
    [k]: single({ after: 200, expired: () => {} }),
  }),
  on: { GO: (_e, { arm }) => { arm('t') } },
  states: { a: {}, b: {} },
})
export const multiline = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    t: single({
      after: cond
        ? 100
        : 200,
      expired: () => {},
    }),
    u: single((
      cond
        ? optsA
        : optsB
    )),
  }),
  on: { GO: (_e, { arm }) => { arm('t'); arm('u') } },
  states: {
    a: {
      arms: ({ single }) => ({ sub: single(noAfterOpts) }),
      on: { GO: (_e, { arm }) => { arm('sub') } },
    },
    b: {},
  },
})
export const nestedUnknowns = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    t: single({
      after: 10,
      get expired() {
        return () => ({ at: 'b' as const })
      },
    }),
    u: single({
      after: 20,
      expired: () => ({ at: 'b' as const }),
      ...(more as Record<string, never>),
    }),
  }),
  loads: (load) => ({
    getDone: load({
      work: async () => 1,
      get done() {
        return () => ({ at: 'b' as const })
      },
    }),
    overDone: load({
      work: async () => 1,
      done: () => ({ at: 'b' as const }),
      ...(more as Record<string, unknown>),
    }),
    dynDone: load({
      work: async () => 1,
      done: () => ({ at: k }),
    }),
  }),
  on: { GO: (_e, { arm }) => { arm('t'); arm('u') } },
  states: {
    a: {
      ...(hiddenState as typeof hiddenState),
      arms: ({ single }) => ({ sub: single({ after: 50, expired: () => {} }) }),
      on: { GO: (_e, { arm }) => { arm('sub') } },
    },
    b: {
      arms: ({ single }) => ({ sib: single({ after: 60, expired: () => ({ at: 'a' }) }) }),
      on: { GO: (_e, { arm }) => { arm('sib') } },
    },
  },
})`)
      deepStrictEqual(dedup!.arms, [
        { name: 't', in: '', kind: 'single', after: '200ms', whenArmed: 'ignore' },
        { name: 'u', in: '', kind: 'single', after: '300ms', whenArmed: 'restart' },
        { name: 'sub', in: 'a', kind: 'single', after: '50ms', whenArmed: 'restart' },
        { name: 'sib', in: 'b', kind: 'single', after: '60ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(dedup!.unreadArms, [])
      // An entry whose options are written elsewhere is a timer of that name, read by what its type says.
      deepStrictEqual(unreadOverwrite!.arms, [
        { name: 'u', in: '', kind: 'single', after: '300ms', whenArmed: 'restart' },
        { name: 't', in: '', kind: 'single', after: 'ms at arm', whenArmed: 'restart' },
        { name: 'sub', in: 'a', kind: 'single', after: '50ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(unreadOverwrite!.unreadArms, [])
      ok(messages(unreadOverwrite!).includes('could not statically read arms.t'), messages(unreadOverwrite!).join('; '))
      deepStrictEqual(unreadSpread!.arms, [
        { name: 't', in: '', kind: 'single', after: '100ms', whenArmed: 'restart' },
        { name: 'u', in: '', kind: 'single', after: '300ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(unreadSpread!.unreadArms, [{ name: 'sub', in: 'a' }])
      deepStrictEqual(unreadComputed!.arms, [])
      deepStrictEqual(unreadComputed!.unreadArms, [{ name: 't', in: '' }])
      deepStrictEqual(multiline!.arms, [
        { name: 't', in: '', kind: 'single', after: 'cond ? 100 : 200', whenArmed: 'restart' },
        { name: 'u', in: '', kind: 'single', after: 'cond ? optsA : optsB.after', whenArmed: 'restart' },
        { name: 'sub', in: 'a', kind: 'single', after: 'ms at arm', whenArmed: 'restart' },
      ])
      for (const arm of multiline!.arms) ok(!arm.after.includes('\n'), arm.after)
      // Verify table-tagged unknown outcomes nest under their arms/loads entries, hidden state marks only its own timers/loads.
      ok(nestedUnknowns!.text.includes('  arms t: 10ms, single\n    expired → b | ?'), nestedUnknowns!.text)
      ok(nestedUnknowns!.text.includes('  arms u: after ?, single\n    expired → b | ?'), nestedUnknowns!.text)
      ok(nestedUnknowns!.text.includes('    arms sub: 50ms, single\n      expired → ?'), nestedUnknowns!.text)
      ok(nestedUnknowns!.text.includes('  loads getDone: work, once\n    done → b | ?'), nestedUnknowns!.text)
      ok(nestedUnknowns!.text.includes('  loads overDone: work, from ?\n    done → b | ?'), nestedUnknowns!.text)
      ok(
        nestedUnknowns!.unknown.some((u) => u.from === 'a' && u.on === 'hiddenLoad (done)'),
        JSON.stringify(nestedUnknowns!.unknown),
      )
      ok(
        nestedUnknowns!.unknown.some((u) => u.from === 'a' && u.on === 'sub (expired)'),
        JSON.stringify(nestedUnknowns!.unknown),
      )
      ok(
        !nestedUnknowns!.unknown.some((u) => u.from === 'b' && u.on === 'sib (expired)'),
        JSON.stringify(nestedUnknowns!.unknown),
      )
      // Reader-noted dynamic return on dynDone must not also emit a duplicate type-level dynamic move target note.
      ok(
        !nestedUnknowns!.findings.some((f) => f.message.includes('dynamic move target in dynDone')),
        JSON.stringify(nestedUnknowns!.findings),
      )
    },
  ],
  [
    'text formatter keeps same-named loads and holds distinct, events named like what a table hears separate, and guards malformed/duplicate strays',
    () => {
      const [g] = graphsIn(`
type S = { states: { a: {}; b: {}; c: {} } }
declare const sideEffect: () => void
export const s = state<S, { type: 'ping (done)' } | { type: 'ping (acquired)' }>()({
  initial: 'a',
  on: {
    'ping (done)': (() => {
      void (async () => {
        await Promise.resolve()
        sideEffect()
      })
      return { at: 'b' }
    }),
    'ping (acquired)': () => ({ at: 'c' }),
  },
  loads: (load) => ({
    ping: load({ work: async () => 1, done: () => ({ at: 'b' }) }),
  }),
  holds: (hold) => ({
    ping: hold({ acquire: async () => 1, release: () => undefined, acquired: () => ({ at: 'c' }) }),
  }),
  states: { a: {}, b: {}, c: {} },
})`)
      strictEqual(
        g!.text,
        [
          'S',
          '  initial → a',
          '  on ping (done) → b',
          '  on ping (acquired) → c',
          '  holds ping',
          '    acquired → c',
          '  loads ping: work, once',
          '    done → b',
          '  a',
          '  b',
          '  c',
          '  findings: none',
        ].join('\n'),
      )
      // Direct graphText guard checks: malformed labels, empty-name entry, starts entry (no HEARS), and parent+child strays.
      const direct = graphText({
        title: 'Direct',
        childrenOf: new Map([
          ['', new Set(['a'])],
          ['orphan', new Set(['child'])],
        ]),
        initialOf: new Map([['', ['a']]]),
        handled: [
          { path: '', on: 'xdone)', table: 'loads', to: new Set(['a']), unknown: false },
          { path: '', on: 'bare (doneX', table: 'loads', to: new Set(['a']), unknown: false },
          { path: '', on: ' (done)', table: 'loads', to: new Set(['a']), unknown: false },
          { path: '', on: 'bare (done)', table: 'starts', to: new Set(['a']), unknown: false },
          { path: 'orphan', on: 'GO', table: 'on', to: new Set(['a']), unknown: false },
          { path: 'orphan.child', on: 'BACK', table: 'on', to: new Set(['a']), unknown: false },
        ],
        placed: [
          { path: '', kind: 'starts', name: 'bare', detail: '' },
          { path: '', kind: 'loads', name: 'xdone', detail: 'work, once' },
          { path: '', kind: 'loads', name: 'bare', detail: 'work, once' },
          { path: '', kind: 'loads', name: '', detail: 'work, once' },
        ],
        arms: [],
        reaches: [],
        findings: [],
      })
      strictEqual(
        direct,
        [
          'Direct',
          '  initial → a',
          '  xdone) → a',
          '  bare (doneX → a',
          '  bare (done) → a',
          '  starts bare',
          '  loads xdone: work, once',
          '  loads bare: work, once',
          '  loads : work, once',
          '    done → a',
          '  a',
          '  orphan',
          '    on GO → a',
          '    child',
          '      on BACK → a',
          '  findings: none',
        ].join('\n'),
      )
    },
  ],
  [
    'property-access spread at the flattening depth cap does not poison the leaf literal cache for later shallow reads',
    () => {
      const chain = Array.from({ length: 62 }, (_, i) => `const c${i} = { ...${i === 0 ? 'leaf' : `c${i - 1}`} }`).join(
        '\n',
      )
      const [g] = graphsIn(`
type S = { states: { a: {}; b: {} } }
const box = { inner: { GO: () => ({ at: 'b' as const }) } }
const leaf = { ...box.inner }
${chain}
export const s = state<S, { type: 'GO' }>()({
  initial: 'a',
  states: {
    a: { on: { ...c61 } },
    b: { on: { ...leaf } },
  },
})`)
      strictEqual(g!.complete, false)
      deepStrictEqual(g!.unknown, [{ from: 'a', on: 'GO' }])
      ok(
        g!.findings.some((f) => f.message.includes('on in a')),
        JSON.stringify(g!.findings),
      )
      ok(!g!.findings.some((f) => f.message.includes('on in b')), JSON.stringify(g!.findings))
      ok(
        g!.moves.some((m) => m.from === 'b' && m.on === 'GO' && m.to.includes('b')),
        JSON.stringify(g!.moves),
      )
      // A shallow property-access spread caches cleanly so a diamond DAG of spreads stays linear.
      const dag = Array.from({ length: 22 }, (_, i) => {
        const prev = i === 0 ? 'leaf' : `d${i - 1}`
        return `const d${i} = { ...${prev}, ...${prev} }`
      }).join('\n')
      const [dagGraph] = graphsIn(`
type S = { states: { a: {}; b: {} } }
const box = { inner: { GO: () => ({ at: 'b' as const }) } }
const leaf = { ...box.inner }
${dag}
export const s = state<S, { type: 'GO' }>()({
  initial: 'a',
  states: { a: { on: { ...d21 } }, b: {} },
})`)
      strictEqual(dagGraph!.complete, true)
    },
  ],
  [
    'trailing unread spreads and computed keys after arms or states drop overwritten timers into unreadArms without touching unaffected scopes',
    () => {
      const [spreadAfter] = graphsIn(`
type S = {
  states: {
    b: { arms: { kept: 'single' } }
    a: { arms: { t: 'single' }; states: { sub: { arms: { inner: 'single' } } } }
  }
}
declare const override: Record<string, unknown>
export const s = state<S, { type: 'GO' }>()({
  initial: 'a',
  states: {
    b: {
      arms: ({ single }) => ({ kept: single({ after: 25, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('kept') } },
    },
    a: {
      initial: 'sub',
      arms: ({ single }) => ({ t: single({ after: 100, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('t'); return { at: 'b' as const } } },
      states: {
        sub: {
          arms: ({ single }) => ({ inner: single({ after: 50, expired: () => {} }) }),
          on: { GO: (_, { arm }) => { arm('inner') } },
        },
      },
      ...(override as {}),
    },
  },
})`)
      strictEqual(spreadAfter!.complete, false)
      deepStrictEqual(spreadAfter!.arms, [
        { name: 'kept', in: 'b', kind: 'single', after: '25ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(spreadAfter!.unreadArms, [
        { name: 't', in: 'a' },
        { name: 'inner', in: 'a.sub' },
      ])

      const [spreadInStates] = graphsIn(`
type S = {
  arms: { rootT: 'single' }
  states: {
    b: { arms: { bT: 'single' } }
    a: { arms: { aT: 'single' }; states: { sub: { arms: { subT: 'single' } } } }
  }
}
declare const override: Record<string, unknown>
export const s = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ rootT: single({ after: 200, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { arm('rootT') } },
  states: {
    b: {
      arms: ({ single }) => ({ bT: single({ after: 25, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('bT') } },
    },
    a: {
      initial: 'sub',
      arms: ({ single }) => ({ aT: single({ after: 100, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('aT'); return { at: 'b' as const } } },
      states: {
        sub: {
          arms: ({ single }) => ({ subT: single({ after: 50, expired: () => {} }) }),
          on: { GO: (_, { arm }) => { arm('subT') } },
        },
        ...(override as {}),
      },
    },
  },
})`)
      strictEqual(spreadInStates!.complete, false)
      deepStrictEqual(spreadInStates!.arms, [
        { name: 'rootT', in: '', kind: 'single', after: '200ms', whenArmed: 'restart' },
        { name: 'bT', in: 'b', kind: 'single', after: '25ms', whenArmed: 'restart' },
        { name: 'aT', in: 'a', kind: 'single', after: '100ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(spreadInStates!.unreadArms, [{ name: 'subT', in: 'a.sub' }])

      const [protoTrailing] = graphsIn(`
type S = {
  arms: { rootT: 'single' }
  states: { a: { arms: { subT: 'single' } } }
}
export const s = state<S, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ rootT: single({ after: 200, expired: () => {} }) }),
  on: { GO: (_, { arm }) => { arm('rootT') } },
  states: {
    a: {
      arms: ({ single }) => ({ subT: single({ after: 50, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('subT') } },
    },
    ...({}),
    __proto__: Object.prototype,
  },
  __proto__: Object.prototype,
})`)
      strictEqual(protoTrailing!.complete, false)
      deepStrictEqual(protoTrailing!.arms, [
        { name: 'rootT', in: '', kind: 'single', after: '200ms', whenArmed: 'restart' },
        { name: 'subT', in: 'a', kind: 'single', after: '50ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(protoTrailing!.unreadArms, [])

      const [computedInArms] = graphsIn(`
type S = {
  states: {
    b: { arms: { kept: 'single' } }
    a: { arms: { t: 'single' } }
  }
}
declare const dynKey: string
export const s = state<S, { type: 'GO' } | { type: 'ON' }>()({
  initial: 'a',
  states: {
    b: {
      arms: ({ single }) => ({ kept: single({ after: 25, expired: () => {} }) }),
      on: { GO: (_, { arm }) => { arm('kept') } },
    },
    a: {
      arms: ({ single }) => ({
        t: single({ after: 100, expired: () => {} }),
        [dynKey]: single({ after: 50, expired: () => {} }),
      }),
      on: { GO: (_, { arm }) => { arm('t') }, ON: () => ({ at: 'b' as const }) },
    },
  },
})`)
      strictEqual(computedInArms!.complete, false)
      deepStrictEqual(computedInArms!.arms, [
        { name: 'kept', in: 'b', kind: 'single', after: '25ms', whenArmed: 'restart' },
      ])
      deepStrictEqual(computedInArms!.unreadArms, [{ name: 't', in: 'a' }])
    },
  ],
  [
    'graph scans reload calls into reaches',
    () => {
      const [g] = graphsIn(`
export const s = state<{ states: { a: {} } }, { type: 'REFRESH' }>()({
  initial: 'a',
  loads: (load) => ({ status: load({ work: async () => 'ok', done: () => {} }) }),
  on: { REFRESH: (_, { reload }) => { reload('status') } },
  states: { a: {} },
})`)
      ok(g!.reaches.includes("reload 'status'"), JSON.stringify(g!.reaches))
      deepStrictEqual(g!.findings, [])
    },
  ],
])
