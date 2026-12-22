// Graph CLI (--check, --strict, --, the tool as a process of its own), @ts-expect-error directive scoping, and
// skipped/empty files.
//
//   node --test checks/graph/graph-cli.test.mts
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
// Direct import bypasses `./analyser.mts` worker threads because `ts.Program` cannot be structured-cloned.
import { analyseGraphs as analyseGraphsDirect, composeGraphs, type GraphFinding } from '../../graph/index.ts'
import { loadTs, loadTsFrom, readConfigOptions } from '../../graph/program.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { door, findingsIn, graph, graphOf, graphsIn, root, runCli, tsconfig, written } from './graph-helpers.mts'

await run([
  [
    'a state entered at one inside it, and then itself, is entered at what it starts at too',
    () => {
      const { out, status } = graph('checks/graph/graphs/entered.mts')
      strictEqual(status, 0)
      ok(out.includes('findings: none'), out)
    },
  ],
  [
    'who a state reaches through a call with nothing passed, and fields a read is from written short, are read',
    () => {
      const { out, err, status } = graph('checks/graph/graphs/written-short.mts')
      strictEqual(status, 0, err)
      ok(out.includes('reaches: tell where()'), out)
      ok(out.includes('loads lookup: work, from query'), out)
    },
  ],
  [
    'one for each key that is also from fields says both, and one that names no fields says its keys alone',
    () => {
      const { out, err, status } = graph('checks/graph/graphs/keyed-from.mts')
      strictEqual(status, 0, err)
      ok(out.includes('loads diff: work, each (data) => Object.keys(data.open), from rev, depth'), out)
      ok(out.includes('once: work, each (data) => Object.keys(data.open)\n'), out)
      ok(out.includes('follows blame: repo blame, each (data) => Object.keys(data.open), from rev'), out)
      ok(out.includes('findings: none'), out)
    },
  ],
  [
    'given nothing to read, bad flags, or missing files/tsconfig, it says so and fails',
    () => {
      const none = graph()
      ok(none.status !== 0 && none.err.includes('Name a file'), none.err)
      const missing = graph('checks/graph/graphs/no-such.mts')
      ok(missing.status !== 0 && missing.err.includes('No such file'), missing.err)
      const noTsconfigArg = runCli('--tsconfig')
      ok(noTsconfigArg.status !== 0 && noTsconfigArg.err.includes('Missing path'), noTsconfigArg.err)
      const emptyTsconfigEq = runCli('--tsconfig=')
      ok(emptyTsconfigEq.status !== 0 && emptyTsconfigEq.err.includes('Missing path'), emptyTsconfigEq.err)
      const unknownFlag = runCli('--bogus', 'checks/graph/graphs/entered.mts')
      ok(unknownFlag.status !== 0 && unknownFlag.err.includes('Unknown option'), unknownFlag.err)
      const missingTsconfig = runCli('--tsconfig', 'no-such-tsconfig.json', 'checks/graph/graphs/entered.mts')
      ok(missingTsconfig.status !== 0 && missingTsconfig.err.includes('No such tsconfig'), missingTsconfig.err)

      const work = mkdtempSync(join(tmpdir(), 'apack-graph-tsconfig-bad-'))
      try {
        const dirPath = join(work, 'sub')
        mkdirSync(dirPath)
        const dirTsconfig = runCli('--tsconfig', dirPath, 'checks/graph/graphs/entered.mts')
        ok(dirTsconfig.status !== 0 && dirTsconfig.err.includes('is a directory'), dirTsconfig.err)

        const badJson = join(work, 'bad.json')
        writeFileSync(badJson, '{ broken')
        const invalidTsconfig = runCli('--tsconfig', badJson, 'checks/graph/graphs/entered.mts')
        ok(invalidTsconfig.status !== 0 && invalidTsconfig.err.includes('Invalid tsconfig'), invalidTsconfig.err)

        // Direct readConfigOptions on a missing explicit tsconfig hits unrecoverable diagnostic handling,
        // and normalizes Windows backslashes and tolerates undefined parsed result without unrecoverable diagnostic.
        throws(() => readConfigOptions(loadTs(root), join(work, 'no-such.json'), true), /Invalid tsconfig.*TS5083/)
        let normalizedPath = ''
        const fakeTs = {
          sys: loadTs(root).sys,
          getParsedCommandLineOfConfigFile: (p: string) => {
            normalizedPath = p
            return undefined
          },
        } as unknown as ReturnType<typeof loadTs>
        strictEqual(readConfigOptions(fakeTs, 'C:\\fake\\tsconfig.json', false), undefined)
        strictEqual(normalizedPath, 'C:/fake/tsconfig.json')

        const arrayRoot = join(work, 'array.json')
        writeFileSync(arrayRoot, '[]')
        const arrayTsconfig = runCli('--tsconfig', arrayRoot, 'checks/graph/graphs/entered.mts')
        ok(arrayTsconfig.status !== 0 && arrayTsconfig.err.includes('Invalid tsconfig'), arrayTsconfig.err)

        const badBase = join(work, 'bad-base.json')
        const extBad = join(work, 'ext-bad.json')
        writeFileSync(badBase, '{ broken')
        writeFileSync(extBad, JSON.stringify({ extends: './bad-base.json' }))
        const extBadRes = runCli('--tsconfig', extBad, 'checks/graph/graphs/entered.mts')
        ok(extBadRes.status !== 0 && extBadRes.err.includes('Invalid tsconfig'), extBadRes.err)

        const circA = join(work, 'circ-a.json')
        const circB = join(work, 'circ-b.json')
        writeFileSync(circA, JSON.stringify({ extends: './circ-b.json' }))
        writeFileSync(circB, JSON.stringify({ extends: './circ-a.json' }))
        const circRes = runCli('--tsconfig', circA, 'checks/graph/graphs/entered.mts')
        ok(circRes.status !== 0 && circRes.err.includes('Invalid tsconfig'), circRes.err)

        // An invalid auto-discovered tsconfig.json does not throw when --tsconfig is not given explicitly,
        // and calling analyseGraphs without options works both with an invalid auto-discovered tsconfig and with none.
        const autoDir = join(work, 'auto')
        mkdirSync(autoDir)
        const autoTsconfig = join(autoDir, 'tsconfig.json')
        writeFileSync(autoTsconfig, '{ broken')
        const autoFile = join(autoDir, 'empty.ts')
        writeFileSync(autoFile, 'export const x = 1\n')
        const autoRes = runCli(autoFile)
        strictEqual(autoRes.status, 0, autoRes.err)
        deepStrictEqual(analyseGraphs([autoFile]).get(autoFile), [])
        // Explicitly passing that same bad tsconfig still throws after in-process auto-discovery caching.
        throws(() => analyseGraphs([autoFile], { tsconfig: autoTsconfig }), /Invalid tsconfig/)
        const autoExplicit = runCli('--tsconfig', autoTsconfig, autoFile)
        ok(autoExplicit.status !== 0 && autoExplicit.err.includes('Invalid tsconfig'), autoExplicit.err)
        // Without options and with no tsconfig above the file, analyseGraphs does not validate an absent tsconfig.
        const noCfgDir = join(work, 'nocfg')
        mkdirSync(noCfgDir)
        const noCfgFile = join(noCfgDir, 'empty.ts')
        writeFileSync(noCfgFile, 'export const y = 1\n')
        deepStrictEqual(analyseGraphs([noCfgFile]).get(noCfgFile), [])

        if (process.platform !== 'win32') {
          const nonFile = runCli('/dev/null')
          ok(nonFile.status !== 0 && nonFile.err.includes('is not a file'), nonFile.err)
          const nonFileTsconfig = runCli('--tsconfig', '/dev/null', 'checks/graph/graphs/entered.mts')
          ok(nonFileTsconfig.status !== 0 && nonFileTsconfig.err.includes('is not a file'), nonFileTsconfig.err)

          if (typeof process.getuid === 'function' && process.getuid() !== 0) {
            const locked = join(work, 'locked.json')
            writeFileSync(locked, '{}')
            chmodSync(locked, 0o000)
            try {
              const unreadableTsconfig = runCli('--tsconfig', locked, 'checks/graph/graphs/entered.mts')
              ok(
                unreadableTsconfig.status !== 0 && unreadableTsconfig.err.includes('cannot be read'),
                unreadableTsconfig.err,
              )
            } finally {
              chmodSync(locked, 0o600)
            }
          }
        }
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'a state that starts at itself is read to an end, and one live around another is still entered at what it starts at',
    () => {
      // A state named by nothing, which the state everything is in starts at.
      const empty = graphOf(`
const net = state
export const named = net<{ states: { '': {}; a: {} } }>()({ initial: '', states: { '': {}, a: {} } })
`)
      strictEqual(empty.status, 0, empty.err)
      ok(empty.out.includes("  initial → ''\n  ''\n  a\n"), empty.out)
      ok(empty.out.includes('findings: a is never entered\n'), empty.out)
      // Half written, with nothing yet where it starts.
      const halfWritten = graphOf(`
const net = state
export const half = net<{ states: { a: {}; b: {} } }>()({ initial: '', states: { a: {}, b: {} } })
`)
      strictEqual(halfWritten.status, 0, halfWritten.err)
      ok(halfWritten.out.includes('  initial → ?\n  a\n  b\n'), halfWritten.out)
      // `box` is first live as the state around `box.second`, and is entered itself after: `box.first` and what that starts at are entered then.
      const entered = (moves: string): string[] =>
        findingsIn(`
type Shape = { states: { idle: {}; box: { states: { first: { states: { deep: {}; never: {} } }; second: {} } } } }
export const nested = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: {
    idle: { on: { GO: () => (${moves}) } },
    box: { initial: 'first', states: { first: { initial: 'deep', states: { deep: {}, never: {} } }, second: {} } },
  },
})
`)[0]!
      deepStrictEqual(entered(`Math.random() > 0.5 ? { at: 'box.second' as const } : { at: 'box' as const }`), [
        'box.first.never is never entered',
      ])
      deepStrictEqual(entered(`Math.random() > 0.5 ? { at: 'box' as const } : { at: 'box.second' as const }`), [
        'box.first.never is never entered',
      ])
      deepStrictEqual(entered(`{ at: 'box.second' as const }`), [
        'box.first is never entered, so nothing enters box.first.deep, box.first.never',
      ])
    },
  ],
  // holds: graph.skipped-is-said
  [
    '@ts-expect-error inside a handler, in prose, blocked by a standalone block comment, or in multiline JSDoc does not skip the definition',
    () => {
      const gs = graphsIn(`
type InnerShape = { states: { a: {}; b: {} } }
type ProseShape = { states: { a: {}; b: {} } }
type BlockedByCommentShape = { states: { a: {}; b: {} } }
type JsdocShape = { states: { a: {}; b: {} } }
export const innerDirective = state<InnerShape, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: () => { // @ts-expect-error deliberate inner suppression
    const x: number = 'bad'; void x; return { at: 'b' } } },
  states: { a: {}, b: {} },
})
// Note: @ts-expect-error is only for type-tests
export const proseMention = state<ProseShape, { type: 'GO' }>()({
  initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} },
})
// @ts-expect-error standalone block comment below stops tsc from applying this directive
/* note */
export const blockedByComment = state<BlockedByCommentShape, { type: 'GO' }>()({
  initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} },
})
/**
 * @ts-expect-error inside multiline JSDoc is not a TS directive
 */
export const multilineJsdoc = state<JsdocShape, { type: 'GO' }>()({
  initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} },
})`)
      deepStrictEqual(
        gs.map((g) => g.title),
        ['InnerShape', 'ProseShape', 'BlockedByCommentShape', 'JsdocShape'],
      )
      for (const g of gs) deepStrictEqual(g.moves, [{ from: 'anywhere', on: 'GO', to: ['b'] }])
    },
  ],
  [
    '@ts-expect-error above a const, blank line, stacked // comment, same-line block note, trailing line, or export default skips the definition',
    () => {
      const gs = graphsIn(`
type S = { states: { a: {}; b: {} } }
const def = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
// @ts-expect-error directly targeting this definition
export const skipped = state<S, { type: 'GO' }>()(def)
// @ts-expect-error blank line below still targets the definition in tsc

export const skippedBlankLine = state<S, { type: 'GO' }>()(def)
// @ts-expect-error stacked above a regular comment
// still targets the definition below
export const skippedStacked = state<S, { type: 'GO' }>()(def)
// @ts-expect-error above a line with a same-line block comment
/* note */ export const skippedInlineNote = state<S, { type: 'GO' }>()(def)
const prev = 1 // @ts-expect-error trailing directive on previous code line
export const skippedTrailing = state<S, { type: 'GO' }>()(def)
void prev
// @ts-expect-error same-line second declarator
export const other = 1, skippedSecond = state<S, { type: 'GO' }>()(def)
void other
// @ts-expect-error parenthesized call
;(state<S, { type: 'GO' }>()(def))
// @ts-ignore targeting definition
export const skippedIgnore = state<S, { type: 'GO' }>()(def)
// @ts-expect-error targeting default export
export default state<S, { type: 'GO' }>()(def)`)
      deepStrictEqual(gs, [])
    },
  ],
  [
    '@ts-expect-error on a definition field or table-builder entry outside handler bodies skips the definition',
    () => {
      const gs = graphsIn(`
type S = { states: { a: {}; b: {} } }
export const badInitial = state<S, { type: 'GO' }>()({
  // @ts-expect-error deliberate bad initial field
  initial: 'z', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} },
})
export const badHandler = state<S, { type: 'GO' }>()({
  initial: 'a',
  on: {
    // @ts-expect-error deliberate bad handler key
    NOPE: () => ({ at: 'b' }),
  },
  states: { a: {}, b: {} },
})
export const badArm = state<{ arms: { t: 'single' }; states: { a: {} } }>()({
  initial: 'a',
  arms: ({ single }) => ({
    // @ts-expect-error deliberate bad arm option
    t: single({ after: 'soon', expired: () => {} }),
  }),
  states: { a: {} },
})
export const badTable = state<{ states: { a: {} } }>()({
  initial: 'a',
  loads: (load) => ({
    // @ts-expect-error deliberate bad load option
    t: load({ work: async () => 1 }),
  }),
  states: { a: {} },
})
export const badHold = state<{ data: { path: string } }>()({
  data: { path: '' },
  holds: (hold) => ({
    // @ts-expect-error a dependency must name a field of this state
    watch: hold({ from: ['unknown'], args: () => 1, acquire: () => 1, release: () => {} }),
  }),
})`)
      deepStrictEqual(gs, [])
    },
  ],
  // holds: graph.skipped-is-said
  [
    'skipped definitions are reported via onSkipped as GraphFinding and CLI stderr, and empty files warn on stderr',
    () => {
      const skipped: GraphFinding[] = []
      const gs = written(
        `type S = { states: { a: {}; b: {} } }
// @ts-expect-error deliberate negative test
export const s = state<S>()({ initial: 'z', states: { a: {}, b: {} } })`,
        {},
        (file) =>
          analyseGraphs([file], {
            tsconfig: tsconfig,
            onSkipped: (entry) => skipped.push(entry),
          }).get(file) ?? [],
      )
      deepStrictEqual(gs, [])
      strictEqual(skipped.length, 1)
      strictEqual(skipped[0]!.kind, 'uncertain')
      ok(skipped[0]!.message.includes('@ts-expect-error'), skipped[0]!.message)

      const skippedCli = written(
        `type S = { states: { a: {}; b: {} } }
// @ts-expect-error deliberate negative test
export const s = state<S>()({ initial: 'z', states: { a: {}, b: {} } })`,
        {},
        (file) => runCli('--tsconfig', tsconfig, file),
      )
      strictEqual(skippedCli.status, 0)
      ok(skippedCli.err.includes('Skipped ') && skippedCli.err.includes('@ts-expect-error'), skippedCli.err)

      const emptyCli = written(`export const n = 1`, {}, (file) => runCli('--tsconfig', tsconfig, file))
      strictEqual(emptyCli.status, 0)
      ok(emptyCli.err.includes('No state definitions found in '), emptyCli.err)
    },
  ],
  // holds: graph.exits
  [
    'CLI --check exits 1 only on defect findings while --strict exits 1 on uncertain, incomplete, or empty files',
    () => {
      const deadSource = `
type S = { states: { a: {}; b: {} } }
export const s = state<S>()({ initial: 'a', states: { a: {}, b: {} } })`
      const uncertainSource = `
type S = { states: { a: {}; b: {} } }
export const s = state<S, { type: 'GO' }>()({ initial: 'a', on: { GO: (): any => ({ at: 'b' }) }, states: { a: {}, b: {} } })`
      const cleanSource = `
type S = { states: { a: {}; b: {} } }
export const s = state<S, { type: 'GO' }>()({ initial: 'a', on: { GO: () => ({ at: 'b' }) }, states: { a: {}, b: {} } })`
      const portSource = `
declare function ext(): { data: { n: number } }
type S = { data: { n: number }; states: { a: {} } }
export const s = state<S, { type: 'GO' }>()({ data: { n: 0 }, initial: 'a', on: { GO: () => ext() }, states: { a: {} } })`
      const unreadOnSource = `
declare const handlers: Record<string, () => void>
type S = { states: { a: {} } }
export const s = state<S, { type: 'GO' }>()({ initial: 'a', states: { a: { on: { ...handlers } } } })`
      const emptySource = `export const empty = 1`
      const cli = (src: string, ...flags: string[]): { out: string; status: number; err: string } =>
        written(src, {}, (file) => runCli('--tsconfig', tsconfig, ...flags, file))
      strictEqual(cli(deadSource).status, 0)
      strictEqual(cli(deadSource, '--check').status, 1)
      strictEqual(cli(deadSource, '--strict').status, 1)
      strictEqual(cli(uncertainSource).status, 0)
      strictEqual(cli(uncertainSource, '--check').status, 0)
      strictEqual(cli(uncertainSource, '--strict').status, 1)
      const unreadCheck = cli(unreadOnSource, '--check')
      strictEqual(unreadCheck.status, 0)
      ok(!unreadCheck.out.includes('nothing takes GO'), unreadCheck.out)
      strictEqual(cli(unreadOnSource, '--strict').status, 1)
      strictEqual(cli(cleanSource, '--check').status, 0)
      strictEqual(cli(cleanSource, '--strict').status, 0)
      strictEqual(cli(portSource, '--check').status, 0)
      strictEqual(cli(portSource, '--strict').status, 1)
      strictEqual(cli(emptySource).status, 0)
      strictEqual(cli(emptySource, '--check').status, 0)
      const strictEmpty = cli(emptySource, '--strict')
      strictEqual(strictEmpty.status, 1)
      ok(strictEmpty.err.includes('No state definitions found in '), strictEmpty.err)
      const multiStrict = written(cleanSource, { 'empty.ts': emptySource }, (cleanFile) =>
        runCli('--tsconfig', tsconfig, '--strict', cleanFile, join(cleanFile, '..', 'empty.ts')),
      )
      strictEqual(multiStrict.status, 1)
      ok(multiStrict.err.includes('No state definitions found in '), multiStrict.err)
    },
  ],
  [
    'skipped parent does not analyse or double-skip inline child, reports exact directive, and deduplicates duplicate files',
    () => {
      const skipped: GraphFinding[] = []
      const src = `
type Child = { states: { x: {}; y: {} } }
type Parent = { states: { a: {}; b: {} } }
// @ts-expect-error deliberate skipped parent
export const parent = state<Parent>()({
  initial: 'z',
  starts: (start) => ({ child: start({ state: state<Child>()({ initial: 'x', states: { x: {}, y: {} } }) }) }),
  states: { a: {}, b: {} },
})
// @ts-ignore deliberate ts-ignore skip
export const ignored = state<Child>()({ initial: 'z', states: { x: {}, y: {} } })`
      const gs = written(
        src,
        {},
        (file) =>
          analyseGraphs([file, file], {
            tsconfig: tsconfig,
            onSkipped: (entry) => skipped.push(entry),
          }).get(file) ?? [],
      )
      deepStrictEqual(gs, [])
      deepStrictEqual(
        skipped.map((entry) => [entry.kind, entry.message]),
        [
          ['uncertain', 'suppressed by @ts-expect-error directive'],
          ['uncertain', 'suppressed by @ts-ignore directive'],
        ],
      )
      const cli = written(src, {}, (file) => runCli('--tsconfig', tsconfig, file, file))
      strictEqual(cli.status, 0)
      strictEqual(cli.err.trim().split('\n').length, 2, cli.err)
    },
  ],
  // holds: graph.exits
  [
    'CLI --strict fails on skipped definitions while --check stays 0, supports --, and the tool as a process of its own delegates --check/--strict',
    () => {
      const skippedSrc = `
type S = { states: { a: {}; b: {} } }
// @ts-expect-error deliberate skip
export const s = state<S>()({ initial: 'z', states: { a: {}, b: {} } })`
      const defaultSkipped = written(skippedSrc, {}, (file) => runCli('--tsconfig', tsconfig, file))
      strictEqual(defaultSkipped.status, 0)
      ok(defaultSkipped.err.includes('Skipped '), defaultSkipped.err)
      const checkSkipped = written(skippedSrc, {}, (file) => runCli('--tsconfig', tsconfig, '--check', file))
      strictEqual(checkSkipped.status, 0)
      ok(checkSkipped.err.includes('Skipped '), checkSkipped.err)
      const strictSkipped = written(skippedSrc, {}, (file) => runCli('--tsconfig', tsconfig, '--strict', file))
      strictEqual(strictSkipped.status, 1)
      ok(strictSkipped.err.includes('Skipped '), strictSkipped.err)

      const deadSrc = `
type S = { states: { a: {}; b: {} } }
export const s = state<S>()({ initial: 'a', states: { a: {}, b: {} } })`
      const endOpts = written(deadSrc, {}, (file) => runCli('--tsconfig', tsconfig, '--check', '--', file))
      strictEqual(endOpts.status, 1)
      ok(endOpts.out.includes('b is never entered'), endOpts.out)

      const literalDashFile = runCli('--', '--check')
      strictEqual(literalDashFile.status, 1)
      ok(literalDashFile.err.includes('No such file:'), literalDashFile.err)
      ok(literalDashFile.err.includes('--check'), literalDashFile.err)

      const toolCheck = written(deadSrc, {}, (file) => graph('--tsconfig', tsconfig, '--check', file))
      strictEqual(toolCheck.status, 1, toolCheck.err)
      ok(toolCheck.out.includes('b is never entered'), toolCheck.out)

      const toolStrictUsage = graph('--strict')
      strictEqual(toolStrictUsage.status, 1)
      ok(
        toolStrictUsage.err.includes('[--strict] [--json] [--compose] [--closed] [--unused] <file...>'),
        toolStrictUsage.err,
      )
    },
  ],
  [
    'CLI --json emits a versioned { version: 1, files } envelope and --strict --json writes a 1-line stderr summary on failure',
    () => {
      const cleanSrc = `
type Alpha = { states: { idle: {}; done: {} } }
export const alpha = state<Alpha, { type: 'GO' }>()({
  initial: 'idle',
  on: { GO: () => ({ at: 'done' }) },
  states: { idle: {}, done: {} },
})`
      const deadSrc = `
import { state } from '${door}'
type Beta = { states: { a: {}; b: {} } }
export const beta = state<Beta>()({ initial: 'a', states: { a: {}, b: {} } })`
      const uncertainSrc = `
type Gamma = { states: { a: {}; b: {} } }
export const gamma = state<Gamma, { type: 'GO' }>()({
  initial: 'a',
  on: { GO: (): any => ({ at: 'b' }) },
  states: { a: {}, b: {} },
})`
      const skippedSrc = `
type Skipped = { states: { a: {}; b: {} } }
// @ts-expect-error deliberate skip
export const skipped = state<Skipped>()({ initial: 'z', states: { a: {}, b: {} } })`

      type JsonEnvelope = {
        version: number
        files: Array<{
          file: string
          graphs: Array<{
            title: string
            states: string[]
            moves: Array<{ from: string; on: string; to: string[] }>
            findings: Array<{ kind: string; message: string }>
            complete: boolean
          }>
        }>
      }

      // Single-file --json + --strict on a clean file exits 0 with empty stderr and versioned envelope.
      const singleClean = written(cleanSrc, {}, (file) => ({
        file,
        res: runCli('--tsconfig', tsconfig, '--strict', '--json', file),
      }))
      strictEqual(singleClean.res.status, 0, singleClean.res.err)
      strictEqual(singleClean.res.err, '')
      const singleParsed = JSON.parse(singleClean.res.out) as JsonEnvelope
      strictEqual(singleParsed.version, 1)
      strictEqual(singleParsed.files.length, 1)
      strictEqual(singleParsed.files[0]!.file, singleClean.file)
      deepStrictEqual(
        singleParsed.files[0]!.graphs.map((g) => g.title),
        ['Alpha'],
      )

      // Multi-file --json preserves per-file grouping and order.
      const multi = written(cleanSrc, { 'beta.ts': deadSrc }, (alphaFile) => {
        const betaFile = join(alphaFile, '..', 'beta.ts')
        return {
          alphaFile,
          betaFile,
          res: runCli('--tsconfig', tsconfig, '--json', '--', alphaFile, betaFile),
        }
      })
      strictEqual(multi.res.status, 0, multi.res.err)
      strictEqual(multi.res.err, '')
      const parsed = JSON.parse(multi.res.out) as JsonEnvelope
      strictEqual(parsed.version, 1)
      deepStrictEqual(
        parsed.files.map((entry) => [entry.file, entry.graphs.map((g) => g.title)]),
        [
          [multi.alphaFile, ['Alpha']],
          [multi.betaFile, ['Beta']],
        ],
      )
      deepStrictEqual(parsed.files[0]!.graphs[0]!.moves, [{ from: 'anywhere', on: 'GO', to: ['done'] }])
      strictEqual(parsed.files[1]!.graphs[0]!.findings[0]!.kind, 'defect')

      // --json + --check exits 1 on defect while stdout remains valid JSON.
      const jsonCheck = written(cleanSrc, { 'beta.ts': deadSrc }, (alphaFile) =>
        runCli('--tsconfig', tsconfig, '--check', '--json', join(alphaFile, '..', 'beta.ts')),
      )
      strictEqual(jsonCheck.status, 1)
      const checkParsed = JSON.parse(jsonCheck.out) as JsonEnvelope
      strictEqual(checkParsed.version, 1)
      strictEqual(checkParsed.files.length, 1)
      strictEqual(checkParsed.files[0]!.graphs.length, 1)

      // --strict --json on a failing file writes a concise 1-line summary to stderr and keeps stdout valid JSON.
      const jsonStrictDead = written(cleanSrc, { 'beta.ts': deadSrc }, (alphaFile) =>
        runCli('--tsconfig', tsconfig, '--strict', '--json', alphaFile, join(alphaFile, '..', 'beta.ts')),
      )
      strictEqual(jsonStrictDead.status, 1)
      strictEqual(jsonStrictDead.err, 'apack-state-graph --strict failed: 1 finding(s) in 1 file(s)\n')
      const strictDeadParsed = JSON.parse(jsonStrictDead.out) as JsonEnvelope
      strictEqual(strictDeadParsed.version, 1)
      strictEqual(strictDeadParsed.files.length, 2)

      // --strict --json on an incomplete/uncertain graph reports findings and incomplete graph count on stderr.
      const jsonStrictUncertain = written(uncertainSrc, {}, (file) =>
        runCli('--tsconfig', tsconfig, '--strict', '--json', file),
      )
      strictEqual(jsonStrictUncertain.status, 1)
      strictEqual(
        jsonStrictUncertain.err,
        'apack-state-graph --strict failed: 1 finding(s), 1 incomplete graph(s) in 1 file(s)\n',
      )
      const strictUncertainParsed = JSON.parse(jsonStrictUncertain.out) as JsonEnvelope
      strictEqual(strictUncertainParsed.version, 1)
      strictEqual(strictUncertainParsed.files[0]!.graphs[0]!.findings.length, 1)
      strictEqual(strictUncertainParsed.files[0]!.graphs[0]!.complete, false)

      // Skipped and empty files write warnings to stderr and preserve the file entry with empty graphs on stdout.
      const jsonSkipped = written(skippedSrc, {}, (file) => ({
        file,
        res: runCli('--tsconfig', tsconfig, '--json', file),
      }))
      strictEqual(jsonSkipped.res.status, 0)
      deepStrictEqual(JSON.parse(jsonSkipped.res.out), {
        version: 1,
        files: [{ file: jsonSkipped.file, graphs: [] }],
      })
      ok(jsonSkipped.res.err.includes('Skipped '), jsonSkipped.res.err)

      const jsonStrictSkipped = written(skippedSrc, {}, (file) => ({
        file,
        res: runCli('--tsconfig', tsconfig, '--strict', '--json', file),
      }))
      strictEqual(jsonStrictSkipped.res.status, 1)
      deepStrictEqual(JSON.parse(jsonStrictSkipped.res.out), {
        version: 1,
        files: [{ file: jsonStrictSkipped.file, graphs: [] }],
      })
      ok(jsonStrictSkipped.res.err.includes('Skipped '), jsonStrictSkipped.res.err)
      ok(
        jsonStrictSkipped.res.err.includes('apack-state-graph --strict failed: 1 skipped definition(s) in 1 file(s)\n'),
        jsonStrictSkipped.res.err,
      )

      const jsonEmpty = written('export const x = 1', {}, (file) => ({
        file,
        res: runCli('--tsconfig', tsconfig, '--json', file),
      }))
      strictEqual(jsonEmpty.res.status, 0)
      deepStrictEqual(JSON.parse(jsonEmpty.res.out), {
        version: 1,
        files: [{ file: jsonEmpty.file, graphs: [] }],
      })
      ok(jsonEmpty.res.err.includes('No state definitions found in '), jsonEmpty.res.err)

      const jsonStrictEmpty = written('export const x = 1', {}, (file) => ({
        file,
        res: runCli('--tsconfig', tsconfig, '--strict', '--json', file),
      }))
      strictEqual(jsonStrictEmpty.res.status, 1)
      deepStrictEqual(JSON.parse(jsonStrictEmpty.res.out), {
        version: 1,
        files: [{ file: jsonStrictEmpty.file, graphs: [] }],
      })
      ok(
        jsonStrictEmpty.res.err.includes('apack-state-graph --strict failed: 1 empty file(s) in 1 file(s)\n'),
        jsonStrictEmpty.res.err,
      )

      // The tool as a process of its own delegates --json cleanly.
      const toolJson = graph('--json', 'checks/graph/graphs/entered.mts')
      strictEqual(toolJson.status, 0, toolJson.err)
      const toolParsed = JSON.parse(toolJson.out) as JsonEnvelope
      strictEqual(toolParsed.version, 1)
      strictEqual(toolParsed.files.length, 1)
      strictEqual(toolParsed.files[0]!.graphs.length, 1)
      ok(toolParsed.files[0]!.graphs[0]!.title.length > 0)
    },
  ],
  [
    'analyseGraphs reuses a pre-built ts.Program, ignores tsconfig, and rejects files absent from it',
    () => {
      const ts = loadTs(root)
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      written(
        `
type Shape = { states: { idle: {}; done: {}; dead: {} } }
export const machine = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { GO: () => ({ at: 'done' as const }) } }, done: {}, dead: {} },
})`,
        {},
        (file) => {
          const program = ts.createProgram([file], configOptions)
          const expected = analyseGraphsDirect([file], { tsconfig: tsconfig }).get(file)!
          const shared = analyseGraphsDirect([file], {
            program,
            tsconfig: join(root, 'does-not-exist.tsconfig.json'),
          }).get(file)!
          deepStrictEqual(shared, expected)
          strictEqual(shared.length, 1)
          deepStrictEqual(
            shared[0]!.findings.map((f) => [f.kind, f.message]),
            [['defect', 'dead is never entered']],
          )
          const missing = join(root, 'not-in-program.ts')
          throws(
            () => analyseGraphsDirect([missing], { program }),
            /not-in-program\.ts is not a file TypeScript reads as source under its compiler options/,
          )
        },
      )
    },
  ],
  [
    'analyseGraphs with a pre-built ts.Program resolves symlinked paths in both directions',
    () => {
      const ts = loadTs(root)
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      const base = mkdtempSync(join(tmpdir(), 'apack-state-sym-'))
      try {
        const realDir = join(base, 'real')
        const linkDir = join(base, 'link')
        mkdirSync(realDir)
        symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir')
        const realFile = join(realpathSync(realDir), 'machine.ts')
        const linkFile = join(linkDir, 'machine.ts')
        writeFileSync(
          realFile,
          `import { state } from ${JSON.stringify(door)}\n` +
            `type Shape = { states: { idle: {}; done: {}; dead: {} } }\n` +
            `export const m = state<Shape, { type: 'GO' }>()({\n` +
            `  initial: 'idle',\n` +
            `  states: { idle: { on: { GO: () => ({ at: 'done' as const }) } }, done: {}, dead: {} },\n` +
            `})\n`,
        )
        // Direction 1: program holds canonical path, caller passes symlinked path.
        const canonicalProg = ts.createProgram([realFile], configOptions)
        const fromLink = analyseGraphsDirect([linkFile], { program: canonicalProg }).get(resolve(linkFile))!
        strictEqual(fromLink.length, 1)
        deepStrictEqual(
          fromLink[0]!.findings.map((f) => [f.kind, f.message]),
          [['defect', 'dead is never entered']],
        )
        // Direction 2: program holds symlinked path, caller passes canonical path (both real ts.Program and minimal structural wrapper without getCurrentDirectory).
        const linkProg = ts.createProgram([linkFile], configOptions)
        const fromReal = analyseGraphsDirect([realFile], { program: linkProg }).get(resolve(realFile))!
        strictEqual(fromReal.length, 1)
        deepStrictEqual(
          fromReal[0]!.findings.map((f) => [f.kind, f.message]),
          [['defect', 'dead is never entered']],
        )
        const minimalLinkProg = {
          getSourceFile: (f: string) => linkProg.getSourceFile(f),
          getSourceFiles: () => linkProg.getSourceFiles(),
          getTypeChecker: () => linkProg.getTypeChecker(),
          isSourceFileDefaultLibrary: (sf: never) => linkProg.isSourceFileDefaultLibrary(sf),
        }
        strictEqual(analyseGraphsDirect([realFile], { program: minimalLinkProg }).get(resolve(realFile))!.length, 1)
        // Direction 2 with relative symlinked root path (`link/machine.ts`) resolved via `program.getCurrentDirectory()`.
        const relBaseHost = ts.createCompilerHost(configOptions, true)
        const relPath = (name: string) => (name === 'link/machine.ts' ? join(base, name) : name)
        const relLinkProg = ts.createProgram(['link/machine.ts'], configOptions, {
          ...relBaseHost,
          getCurrentDirectory: () => base,
          fileExists: (name) => relBaseHost.fileExists(relPath(name)),
          readFile: (name) => relBaseHost.readFile(relPath(name)),
          getSourceFile: (name, langOrOpts, onError, shouldCreateNew) => {
            const text = name === 'link/machine.ts' ? relBaseHost.readFile(join(base, name)) : undefined
            return text !== undefined
              ? ts.createSourceFile(name, text, langOrOpts, true)
              : relBaseHost.getSourceFile(name, langOrOpts, onError, shouldCreateNew)
          },
        })
        const fromRelReal = analyseGraphsDirect([realFile], { program: relLinkProg }).get(resolve(realFile))!
        strictEqual(fromRelReal.length, 1)
        deepStrictEqual(
          fromRelReal[0]!.findings.map((f) => [f.kind, f.message]),
          [['defect', 'dead is never entered']],
        )
        // Minimal wrapper without getCurrentDirectory ignores relative virtual source files safely.
        const minimalRelProg = {
          getSourceFile: () => undefined,
          getSourceFiles: () => relLinkProg.getSourceFiles(),
          getTypeChecker: () => relLinkProg.getTypeChecker(),
          isSourceFileDefaultLibrary: (sf: never) => relLinkProg.isSourceFileDefaultLibrary(sf),
        }
        throws(
          () => analyseGraphsDirect([realFile], { program: minimalRelProg }),
          /machine\.ts is not a file TypeScript reads as source under its compiler options/,
        )
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
  ],
  [
    'analyseGraphs supports strict mode, onSkipped, and Object.freeze with a pre-built ts.Program',
    () => {
      const ts = loadTs(root)
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      written(
        `
type Shape = { data: { n: number }; states: { idle: {}; done: {}; dead: {} } }
export const machine = state<Shape, { type: 'GO' }>()({
  data: { n: 0 },
  initial: 'idle',
  states: {
    idle: { on: { GO: () => Object.freeze({ at: 'done' as const }) } },
    done: {},
    dead: {},
  },
})
// @ts-expect-error deliberate skip
export const skipped = state<{ states: { a: {} } }>()({ initial: 'z', states: { a: {} } })`,
        {},
        (file) => {
          const program = ts.createProgram([file], configOptions)
          const skipped: GraphFinding[] = []
          const graphs = analyseGraphsDirect([file], {
            program,
            strict: true,
            onSkipped: (finding) => skipped.push(finding),
          }).get(file)!
          strictEqual(graphs.length, 1)
          strictEqual(graphs[0]!.complete, true)
          deepStrictEqual(
            graphs[0]!.findings.map((f) => [f.kind, f.message]),
            [['defect', 'dead is never entered']],
          )
          strictEqual(skipped.length, 1)
          ok(skipped[0]!.message.includes('@ts-expect-error'))
        },
      )
    },
  ],
  [
    'analyseGraphs accepts an in-memory virtual ts.Program (including raw virtual paths) and empty file lists',
    () => {
      const ts = loadTs(root)
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      const virtualFile = join(root, '__virtual__', 'in-memory-machine.ts')
      const virtualPosix = virtualFile.replaceAll('\\', '/')
      const sourceText = `
import { state } from '../package/index.ts'
type Shape = { states: { idle: {}; done: {}; unreachable: {} } }
export const virtualMachine = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { GO: () => ({ at: 'done' as const }) } }, done: {}, unreachable: {} },
})
`
      const baseHost = ts.createCompilerHost(configOptions, true)
      const isVirtual = (name: string) => name.replaceAll('\\', '/') === virtualPosix || name === 'in-memory-machine.ts'
      const host = {
        ...baseHost,
        getCurrentDirectory: () => dirname(virtualFile),
        fileExists: (name: string) => isVirtual(name) || baseHost.fileExists(name),
        readFile: (name: string) => (isVirtual(name) ? sourceText : baseHost.readFile(name)),
        getSourceFile: (
          name: string,
          langOrOpts: Parameters<typeof baseHost.getSourceFile>[1],
          onError?: Parameters<typeof baseHost.getSourceFile>[2],
          shouldCreateNew?: boolean,
        ) =>
          isVirtual(name)
            ? ts.createSourceFile(name, sourceText, langOrOpts, true)
            : baseHost.getSourceFile(name, langOrOpts, onError, shouldCreateNew),
      }
      const program = ts.createProgram([virtualFile], configOptions, host)
      const graphs = analyseGraphsDirect([virtualFile], { program }).get(resolve(virtualFile))!
      strictEqual(graphs.length, 1)
      strictEqual(graphs[0]!.complete, true)
      deepStrictEqual(
        graphs[0]!.findings.map((f) => [f.kind, f.message]),
        [['defect', 'unreachable is never entered']],
      )
      // Raw relative virtual path held in a program with custom getCurrentDirectory(), including duplicate spellings in either order.
      const rawProgram = ts.createProgram(['in-memory-machine.ts'], configOptions, host)
      const rawAbs = resolve('in-memory-machine.ts')
      strictEqual(analyseGraphsDirect(['in-memory-machine.ts'], { program: rawProgram }).get(rawAbs)!.length, 1)
      strictEqual(analyseGraphsDirect([rawAbs, 'in-memory-machine.ts'], { program: rawProgram }).get(rawAbs)!.length, 1)
      strictEqual(analyseGraphsDirect(['in-memory-machine.ts', rawAbs], { program: rawProgram }).get(rawAbs)!.length, 1)
      // A relative virtual file name in a program with a different cwd must never collide with an on-disk file of the same name in process.cwd().
      const collideHost = {
        ...baseHost,
        getCurrentDirectory: () => dirname(virtualFile),
        fileExists: (name: string) => name === 'package.json' || baseHost.fileExists(name),
        readFile: (name: string) => (name === 'package.json' ? sourceText : baseHost.readFile(name)),
        getSourceFile: (
          name: string,
          langOrOpts: Parameters<typeof baseHost.getSourceFile>[1],
          onError?: Parameters<typeof baseHost.getSourceFile>[2],
          shouldCreateNew?: boolean,
        ) =>
          name === 'package.json'
            ? ts.createSourceFile(name, sourceText, langOrOpts, true)
            : baseHost.getSourceFile(name, langOrOpts, onError, shouldCreateNew),
      }
      const collideProgram = ts.createProgram(['package.json'], { ...configOptions, allowJs: true }, collideHost)
      throws(
        () => analyseGraphsDirect([join(process.cwd(), 'package.json')], { program: collideProgram }),
        /package\.json is not a file TypeScript reads as source under its compiler options/,
      )
      strictEqual(analyseGraphsDirect([], { program }).size, 0)
      strictEqual(analyseGraphsDirect([], { program: ts.createProgram([], { ...configOptions, noLib: true }) }).size, 0)
      strictEqual(analyseGraphsDirect([]).size, 0)
      // Slashless virtual library `.d.ts` (and directory-scoped `.d.ts`) stay trusted under `--strict` while untrusted user `declare` is flagged.
      const bareLibText = `declare const TYPED: unique symbol
export type State<S, E, A> = { readonly def: unknown } & { readonly [TYPED]: readonly [S, E, A] }
export declare const libStay: { at: undefined }
export declare const state: <S, E = never, A = {}>() => (def: unknown) => State<S, E, A>
`
      const bareUserText = `import { libStay, state } from './state.d.ts'
declare const extStay: { at: undefined }
type Shape = { states: { idle: {} } }
export const trusted = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { GO: () => libStay } } },
})
export const untrusted = state<Shape, { type: 'GO' }>()({
  initial: 'idle',
  states: { idle: { on: { GO: () => extStay } } },
})
`
      for (const libName of ['state.d.ts', 'pkg/state.d.ts']) {
        const bareHost = {
          ...baseHost,
          fileExists: (name: string) => name === libName || name === 'machine.ts' || baseHost.fileExists(name),
          readFile: (name: string) =>
            name === libName ? bareLibText : name === 'machine.ts' ? bareUserText : baseHost.readFile(name),
          resolveModuleNames: (names: string[]) =>
            names.map((n) =>
              n === './state.d.ts'
                ? { resolvedFileName: libName, extension: ts.Extension.Dts, isExternalLibraryImport: false }
                : undefined,
            ),
          getSourceFile: (
            name: string,
            langOrOpts: Parameters<typeof baseHost.getSourceFile>[1],
            onError?: Parameters<typeof baseHost.getSourceFile>[2],
            shouldCreateNew?: boolean,
          ) =>
            name === libName
              ? ts.createSourceFile(name, bareLibText, langOrOpts, true)
              : name === 'machine.ts'
                ? ts.createSourceFile(name, bareUserText, langOrOpts, true)
                : baseHost.getSourceFile(name, langOrOpts, onError, shouldCreateNew),
        }
        const bareProg = ts.createProgram(['machine.ts'], configOptions, bareHost)
        const bareGraphs = analyseGraphsDirect(['machine.ts'], { program: bareProg, strict: true }).get(
          resolve('machine.ts'),
        )!
        strictEqual(bareGraphs.length, 2, libName)
        strictEqual(bareGraphs[0]!.complete, true, `${libName}: ${JSON.stringify(bareGraphs[0]!.findings)}`)
        strictEqual(bareGraphs[1]!.complete, false, libName)
      }
    },
  ],
  [
    'analyseGraphs with a pre-built ts.Program supports multi-file reuse + composeGraphs, validates before getTypeChecker, and keeps non-program symlink rejection strict',
    () => {
      const ts = loadTs(root)
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      const base = mkdtempSync(join(tmpdir(), 'apack-state-multi-'))
      try {
        const aFile = join(base, 'a.ts')
        const bFile = join(base, 'b.ts')
        const idx = JSON.stringify(door)
        writeFileSync(
          aFile,
          `import { defineNet } from ${idx}\n` +
            `type Net = { here: { b: { events: { type: 'PING' }; asks: {} } }; peers: {}; views: {} }\n` +
            `const s = defineNet<Net>({ resolve: (n) => n }).state\n` +
            `export const a = s<{ states: { on: {} } }, { type: 'GO' }>()({\n` +
            `  initial: 'on', states: { on: { on: { GO: (_, { tell }) => { tell('b', { type: 'PING' }) } } } },\n` +
            `})\n`,
        )
        writeFileSync(
          bFile,
          `import { state } from ${idx}\n` +
            `export const b = state<{ states: { ready: {} } }, { type: 'PING' }>()({\n` +
            `  initial: 'ready', states: { ready: { on: { PING: () => {} } } },\n` +
            `})\n`,
        )
        const program = ts.createProgram([aFile, bFile], configOptions)
        let checkerCalls = 0
        const trackedProgram = {
          getSourceFile: (f: string) => {
            strictEqual(typeof f, 'string')
            return program.getSourceFile(f)
          },
          getSourceFiles: () => program.getSourceFiles(),
          getTypeChecker: () => {
            checkerCalls += 1
            return program.getTypeChecker()
          },
          isSourceFileDefaultLibrary: (sf: never) => program.isSourceFileDefaultLibrary(sf),
        }
        // Missing files and directories fail with newline-separated errors before creating the TypeChecker.
        const missing1 = join(base, 'missing-1.ts')
        const missing2 = join(base, 'missing-2.ts')
        throws(
          () => analyseGraphsDirect([missing1, missing2, base], { program: trackedProgram }),
          (err: unknown) => {
            ok(err instanceof Error)
            strictEqual(
              err.message,
              `${missing1} is not a file TypeScript reads as source under its compiler options\n` +
                `${missing2} is not a file TypeScript reads as source under its compiler options\n` +
                `${base} is not a file TypeScript reads as source under its compiler options`,
            )
            return true
          },
        )
        strictEqual(checkerCalls, 0)
        // Empty file list returns early before initializing the TypeChecker.
        strictEqual(analyseGraphsDirect([], { program: trackedProgram }).size, 0)
        strictEqual(checkerCalls, 0)
        // Reusing one program across repeated calls and composing multi-file graphs works cleanly.
        const first = analyseGraphsDirect([aFile, bFile], { program: trackedProgram })
        const second = analyseGraphsDirect([bFile], { program: trackedProgram })
        strictEqual(first.size, 2)
        strictEqual(second.size, 1)
        const composed = composeGraphs([...first.values()].flat(), { wiring: { a: 'a', b: 'b' }, closed: true })
        strictEqual(composed.links.length, 1)
        deepStrictEqual(composed.findings, [])
        // Without options.program, a `.txt` symlink to a `.ts` file is still rejected rather than analysed via symlink fallback.
        const txtAlias = join(base, 'alias.txt')
        symlinkSync(bFile, txtAlias)
        throws(
          () => analyseGraphsDirect([txtAlias, bFile], { tsconfig: tsconfig }),
          /alias\.txt is not a file TypeScript reads as source under its compiler options/,
        )
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
  ],
  // holds: graph.typescript-range
  [
    'a typescript without a compiler API is passed over, and none with one is refused naming the versions found',
    () => {
      const base = mkdtempSync(join(tmpdir(), 'apack-state-no-api-'))
      try {
        const own = join(base, 'node_modules', 'typescript')
        mkdirSync(own, { recursive: true })
        writeFileSync(
          join(own, 'package.json'),
          JSON.stringify({ name: 'typescript', version: '7.0.2', main: 'index.cjs' }),
        )
        writeFileSync(join(own, 'index.cjs'), `module.exports = { version: '7.0.2' }`)
        throws(
          () => loadTsFrom([join(base, 'package.json')]),
          /^Error: @apackdev\/state\/graph needs typescript's compiler API, from a version >=5\.7\.0 <7; found 7\.0\.2 \(no compiler API\)$/,
        )
        strictEqual(loadTsFrom([join(base, 'package.json'), join(root, 'package.json')]).version, loadTs(root).version)
        ok(typeof loadTsFrom([join(base, 'package.json'), join(root, 'package.json')]).createProgram === 'function')
      } finally {
        rmSync(base, { recursive: true, force: true })
      }
    },
  ],
  // holds: graph.typescript-range
  [
    'analyseGraphs rejects mismatched TypeScript versions (including empty files, without calling getTypeChecker) and resolves monorepo TS versions',
    () => {
      const req = createRequire(join(root, 'package.json'))
      const tsRoot = loadTs(root)
      const ts57 = req('typescript-5.7') as ReturnType<typeof loadTs>
      // The options TypeScript 5.7 knows of the ones the checks' tsconfig gives, the floor `typescript` is held to.
      const config57 = {
        ...ts57.convertCompilerOptionsFromJson(
          {
            strict: true,
            target: 'es2022',
            module: 'esnext',
            moduleResolution: 'bundler',
            allowImportingTsExtensions: true,
            skipLibCheck: true,
            types: ['node'],
          },
          root,
        ).options,
        noEmit: true,
      }
      const configRoot = { ...readConfigOptions(tsRoot, tsconfig, true), noEmit: true }
      const entry = join(root, 'checks', 'graph', 'graphs', 'entered.mts')
      const program57 = ts57.createProgram([entry], config57)
      let checkerCalls = 0
      const tracked57 = {
        getSourceFile: (f: string) => program57.getSourceFile(f),
        getSourceFiles: () => program57.getSourceFiles(),
        getTypeChecker: () => {
          checkerCalls += 1
          return program57.getTypeChecker()
        },
        isSourceFileDefaultLibrary: (sf: never) => program57.isSourceFileDefaultLibrary(sf),
      }
      throws(
        () => analyseGraphsDirect([entry], { program: tracked57 }),
        /options\.program was created with a different TypeScript version/,
      )
      throws(
        () => analyseGraphsDirect([], { program: tracked57 }),
        /options\.program was created with a different TypeScript version/,
      )
      // Minimal structural wrapper whose getSourceFiles() is empty still validates resolved sources[0] against ts.isSourceFile.
      const minimal57 = {
        getSourceFile: (f: string) => program57.getSourceFile(f),
        getSourceFiles: () => [],
        getTypeChecker: () => {
          checkerCalls += 1
          return program57.getTypeChecker()
        },
        isSourceFileDefaultLibrary: (sf: never) => program57.isSourceFileDefaultLibrary(sf),
      }
      throws(
        () => analyseGraphsDirect([entry], { program: minimal57 }),
        /options\.program was created with a different TypeScript version/,
      )
      strictEqual(checkerCalls, 0)
      // Monorepo subpackage with its own older `node_modules/typescript` (TS 5.7):
      // subpackage TS 5.7 program (primary), root TS program from root cwd (cwd fallback), and root TS program
      // while cwd is inside the TS 5.7 subpackage (package-own `import.meta.url` fallback) all succeed.
      const base = mkdtempSync(join(tmpdir(), 'apack-state-monorepo-'))
      const bareTmp = mkdtempSync(join(tmpdir(), 'apack-state-no-ts-'))
      const origCwd = process.cwd
      try {
        const nmDir = join(base, 'node_modules')
        mkdirSync(nmDir)
        symlinkSync(
          join(root, 'node_modules', 'typescript-5.7'),
          join(nmDir, 'typescript'),
          process.platform === 'win32' ? 'junction' : 'dir',
        )
        const subFile = join(base, 'machine.ts')
        writeFileSync(
          subFile,
          `import { state } from ${JSON.stringify(door)}\n` +
            `export const m = state<{ states: { a: {}; b: {} } }, { type: 'GO' }>()({\n` +
            `  initial: 'a', states: { a: { on: { GO: () => ({ at: 'b' as const }) } }, b: {} },\n` +
            `})\n`,
        )
        const subProg57 = ts57.createProgram([subFile], config57)
        const subProgRoot = tsRoot.createProgram([subFile], configRoot)
        strictEqual(analyseGraphsDirect([subFile], { program: subProg57 }).get(resolve(subFile))!.length, 1)
        strictEqual(analyseGraphsDirect([subFile], { program: subProgRoot }).get(resolve(subFile))!.length, 1)
        process.cwd = () => base
        strictEqual(analyseGraphsDirect([subFile], { program: subProgRoot }).get(resolve(subFile))!.length, 1)
        // Directory with no ancestor node_modules/typescript falls back to package-own TS cleanly (even with empty program).
        process.cwd = () => bareTmp
        const emptyProg = tsRoot.createProgram([], { ...configRoot, noLib: true })
        strictEqual(analyseGraphsDirect([], { program: emptyProg }).size, 0)
      } finally {
        process.cwd = origCwd
        rmSync(base, { recursive: true, force: true })
        rmSync(bareTmp, { recursive: true, force: true })
      }
    },
  ],
])
