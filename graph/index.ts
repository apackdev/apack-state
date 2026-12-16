// Static analysis of states written on the kernel. Nothing here runs one: it asks the TypeScript checker what each
// handler can return, reads the moves off those types, and reads who each state reaches off its code.
import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type * as TS from 'typescript'
import { analyseFile, findDefinitions } from './analyse.ts'
import { composeGraphs } from './compose.ts'
import { createCachedProgram, loadTs, loadTsFrom, readConfigOptions } from './program.ts'
import { createGraphEnv, type GraphEnv } from './types.ts'

export { composeGraphs } from './compose.ts'
export { STATE_KEYS, type StateEntryOptions, type StateKey } from './tables.ts'

/** Options for analysing state graphs from TypeScript source files. */
export interface GraphOptions {
  /** Path to the `tsconfig.json` whose compiler options and path aliases are used. Defaults to the nearest `tsconfig.json`. Ignored when `program` is provided. */
  readonly tsconfig?: string
  /**
   * Pre-built TypeScript `Program` to analyse instead of creating one. When provided, `tsconfig` and disk readability
   * checks are skipped, files are read directly from `program` (including in-memory virtual programs and symlinked
   * paths in either direction), and callers can reuse one `Program` and `TypeChecker` across graph analysis and their
   * own static checks. Typed structurally so consumers without `typescript` in their direct dependencies typecheck
   * cleanly; at run time, `program` must come from a compatible peer `typescript` version (`ts.isSourceFile` rejects
   * mismatched AST `SyntaxKind` versions, falling back from the file's package directory to `process.cwd()` and this
   * package's resolved `typescript` in monorepos).
   */
  readonly program?: {
    getSourceFile(fileName: string): unknown
    getSourceFiles(): readonly unknown[]
    getTypeChecker(): unknown
    isSourceFileDefaultLibrary(file: never): boolean
  }
  /** Called for each state definition skipped during analysis (for example, one suppressed by `@ts-expect-error` or `@ts-ignore`). */
  readonly onSkipped?: (skipped: GraphFinding) => void
  /**
   * When `true`, a type no value was checked against is not relied on: a value read for a move, an `initial` or an
   * `arm` that is computed, through any name, parameter, function's return, property or spread of the program's code,
   * from one declared without a value TypeScript checked (`declare`, a declaration file outside the default library
   * and this package) is unknown, with a finding naming that declaration. A property is followed by its name, since a
   * value read off an object may have been written into any object and handed on; a function written against a
   * function type is given what each call through that type passes. In `answers`, only an answer that may be
   * `answered(...)` is read for it. Without it, every static type is relied on.
   */
  readonly strict?: boolean
}

/** One finding from static graph analysis, with its 1-based source location. */
export interface GraphFinding {
  /** `'defect'` for proven dead states/timers, events or asks nothing takes, and a delivery that sets a field its declaration is asked from while its `args` always asks (a circle); `'uncertain'` for constructs the analyser could not read statically, a circle that may be among them; `'advisory'` for non-blocking structural nudges. */
  readonly kind: 'defect' | 'uncertain' | 'advisory'
  /** Absolute resolved path of the source file containing the finding (may be an imported file when the offending node lives there). */
  readonly file: string
  /** 1-based line number in `file`. */
  readonly line: number
  /** 1-based column number in `file`. */
  readonly column: number
  /** Human-readable description of the finding. */
  readonly message: string
}

/** One structured outbound reference from a state definition, with its 1-based source location. */
export interface GraphEdge {
  /** Outbound verb or declaration kind. */
  readonly kind: 'tell' | 'ask' | 'follow' | 'load' | 'call'
  /** Static target ref, or `undefined` when dynamic or unresolvable (e.g. a handle or variable). */
  readonly target?: string
  /**
   * Whether `target` names a state of this system (`'system'`), a peer of it (`'peer'`, written `{ peer }`), which
   * is a state of another system, or a state this one starts (`'child'`), by the name it starts it under, which a
   * call that works out whom it asks may ask. An unresolved net gives `'unknown'`. Omitted for `follow`.
   */
  readonly targetKind?: 'system' | 'peer' | 'child' | 'unknown'
  /** Event type (`tell`), ask name (`ask`/`load`/`call`), or view name (`follow`), when statically known. */
  readonly name?: string
  /** State path (`''` for root) where this call or declaration appears. */
  readonly fromState: string
  /** `false` when it cannot be made: `fromState` is never entered, or for a call's ask, nothing calls the call. */
  readonly reachable?: boolean
  /** Ask name being answered when this edge is emitted inside an `answers` handler. */
  readonly fromAsk?: string
  /** For `load`/`call` `done` handlers that branch on `failure.kind`, the kinds handled (or `'exhaustive'`). */
  readonly handledRefusals?: readonly string[] | 'exhaustive'
  /** Absolute resolved path of the source file containing this edge. */
  readonly file: string
  /** 1-based line number in `file`. */
  readonly line: number
  /** 1-based column number in `file`. */
  readonly column: number
}

/** One resolved cross-state edge in a composed `SystemGraph`. */
export interface SystemLink {
  /** Registered ref (or graph title) of the state emitting this edge. */
  readonly from: string
  /** Registered ref (or graph title) of the state targeted by this edge. */
  readonly to: string
  /** Static `GraphEdge` carrying the verb, target/event/ask name, refusal info, and source location. */
  readonly edge: GraphEdge
}

/** Options for `composeGraphs`. */
export interface ComposeOptions {
  /**
   * Optional ref-to-graph-title mapping (e.g. `{ notes: 'Notes' }` or `{ 'app/notes': 'Notes' }`). A window's state
   * is wired as `surface:<name>`: a peer edge from a state wired so resolves to the state wired `<name>`, and one from
   * any other state to the state wired `surface:<name>`.
   */
  readonly wiring?: Readonly<Record<string, string>>
  /** When `true`, flag `tell`/`ask`/`load`/`call` targets of this system not registered in the composed graph set. */
  readonly closed?: boolean
  /** When `true`, flag reachable `answers` and `on` events never targeted by any state in the set (suppressed if any dynamic target exists). */
  readonly unused?: boolean
  /** Refs whose endpoints are externally reachable (skipped by `unused` checks). */
  readonly publicRefs?: readonly string[]
}

/** Whole-system static graph composed across multiple `StateGraph`s by `composeGraphs`. */
export interface SystemGraph {
  /** All individual state graphs keyed by registered ref (or graph title when unbound). */
  readonly states: ReadonlyMap<string, StateGraph>
  /** Cross-state edges resolved across all provided state definitions. */
  readonly links: readonly SystemLink[]
  /** Cross-system findings with 1-based `file:line:column` locations. */
  readonly findings: readonly GraphFinding[]
  /** Canonical human-readable whole-system summary. */
  readonly text: string
}

/** Static graph of one state definition, derived from its TypeScript types and AST. */
export interface StateGraph {
  readonly title: string
  readonly states: readonly string[]
  /** Declared initial child state(s) for each compound state (`''` for the root), or `'any'` when dynamic. */
  readonly initials: Readonly<Record<string, readonly string[] | 'any'>>
  readonly moves: ReadonlyArray<{ readonly from: string; readonly on: string; readonly to: readonly string[] }>
  readonly stays: readonly string[]
  /** Handlers whose move targets could not be statically determined (printed as `→ ?` in `text`). */
  readonly unknown: ReadonlyArray<{ readonly from: string; readonly on: string }>
  readonly answers: readonly string[]
  readonly starts: readonly string[]
  readonly follows: readonly string[]
  readonly loads: readonly string[]
  /**
   * The calls it may call whose entry in a `calls` table was read, each as `<name>[ in <state>]: <what>, <how>`: what is
   * `work`, or whom it asks and the ask, and how is `single`, `each` or `many` with what its options say of it. A call
   * nothing can call is not among them; its finding says so.
   */
  readonly calls: readonly string[]
  /**
   * The timers it may arm whose entry in an `arms` table was read, each naming the timer (`name`), the state path that
   * declares it (`in`, `''` for the root state), its kind (`'single'` or `'each'`), its formatted duration (`after`),
   * and whether re-arming while armed ignores or restarts (`whenArmed`). A timer nothing can arm is in neither this nor
   * `unreadArms`, and a finding says so: where the state that declares it can be entered, one names the timer after
   * `nothing arms` (`nothing arms u, so nothing arms v`); where it cannot, one names that state as never entered
   * (`b is never entered`, `p is never entered, so nothing enters p.b`), and not the timer.
   */
  readonly arms: ReadonlyArray<{
    readonly name: string
    readonly in: string
    readonly kind: 'single' | 'each'
    readonly after: string
    readonly whenArmed: 'restart' | 'ignore'
  }>
  /**
   * The timers it may arm whose entry in an `arms` table could not be read, each `{ name, in }` (`in: ''` for the root
   * state): the table is not an object literal, the entry is spread in, held in a name or computed, or the definition
   * is not an inline object literal. An `uncertain` finding says what was not read.
   */
  readonly unreadArms: ReadonlyArray<{ readonly name: string; readonly in: string }>
  readonly reaches: readonly string[]
  /** Structured outbound references with source locations, used by `composeGraphs`. */
  readonly edges?: readonly GraphEdge[]
  /** Declared external `on` event handlers with their declaring state path and reachability. */
  readonly events?: ReadonlyArray<{ readonly name: string; readonly in: string; readonly reachable: boolean }>
  /** Declared `answers` handlers with their declaring state path and reachability. */
  readonly answerHandlers?: ReadonlyArray<{ readonly name: string; readonly in: string; readonly reachable: boolean }>
  /** Named refusal kinds declared on each ask's `refuses` type, keyed by ask name. */
  readonly askRefuses?: Readonly<Record<string, readonly string[]>>
  /** Titles / bindings of child state definitions referenced in `starts`. */
  readonly startedChildren?: readonly string[]
  /** Static event types raised to self via `raise(...)` (`'*'` when a dynamic `raise` is present). */
  readonly selfEvents?: readonly string[]
  /** Static event types reported to a starter via `report(...)` (`'*'` when a dynamic `report` is present). */
  readonly reportedEvents?: readonly string[]
  /** 1-based source location of the state definition itself. */
  readonly location?: { readonly file: string; readonly line: number; readonly column: number }
  /** Static analysis findings for this state, each with its 1-based `file`, `line`, and `column`. */
  readonly findings: readonly GraphFinding[]
  /**
   * `true` when every handler, move target, table, arm target and `initial` was read without uncertainty: every move,
   * initial, arm and start the graph names covers what the kernel can do, as far as TypeScript's static types are
   * right at run time. A type is not read as saying more than it does: a result typed `void`, one whose `at` is
   * optional or only an index signature's (`at?: never` included), one that declares no `at`, an answer of a type
   * `answered(...)` is assignable to, and what `Object.assign` or a merge of type parameters makes where a source says
   * nothing of `at`, each leaves the graph incomplete with a finding naming the value, its type and one fix (an `at`
   * its type requires, `at: undefined` where it stays, `answered(answer)` for an ambiguous answer, or an object
   * written out). So does a definition held in a name,
   * which is not read where it is written. A value whose static type is wrong at run time is outside it, whether a lie
   * made it so (a cast that lies, `any`, `eval`, a Proxy, a write through a wider name or one the type does not allow,
   * a getter that writes, `__proto__`) or one of TypeScript's own holes: a narrowing kept past a call that undoes it
   * (and what is made from the narrowed name), `in` on a union, a spread or a merge of type parameters typed as if
   * what is spread held nothing more, an `answered(...)` merged with fields a type requires and, under `strict`, a
   * function called through a function type it is not written against. Nothing at run time catches what such a value
   * does that the graph does not name.
   */
  readonly complete: boolean
  readonly text: string
}

/** Versioned JSON envelope emitted by `apack-state-graph --json`. */
export interface GraphJson {
  /** Envelope schema version (always `1`). */
  readonly version: 1
  /** Analysed source files and the static `StateGraph`s discovered in each. */
  readonly files: ReadonlyArray<{
    readonly file: string
    readonly graphs: readonly StateGraph[]
  }>
  /** Optional whole-system composition result emitted when `--compose`, `--closed`, or `--unused` is passed. */
  readonly composed?: {
    readonly states: readonly string[]
    readonly links: readonly SystemLink[]
    readonly findings: readonly GraphFinding[]
  }
}

/** Formats a file's analysed state graphs into the canonical text form used by `etc/graphs/*.txt`. */
export function formatGraphs(graphs: readonly StateGraph[]): string {
  const joined = graphs.map((graph) => graph.text).join('\n\n')
  return joined ? `${joined}\n` : ''
}

const checkReadableFile = (file: string, kind: 'file' | 'tsconfig' = 'file'): string | undefined => {
  try {
    const stat = statSync(file)
    if (stat.isDirectory()) return `${file} is a directory`
    if (!stat.isFile()) return `${file} is not a file`
    accessSync(file, constants.R_OK)
    return undefined
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return `No such ${kind}: ${file}`
    return `${file} cannot be read: ${code}`
  }
}

const realPathIndex = (program: TS.Program): (() => ReadonlyMap<string, TS.SourceFile>) => {
  let index: Map<string, TS.SourceFile> | undefined
  return () =>
    (index ??= (() => {
      const next = new Map<string, TS.SourceFile>()
      const programDir = typeof program.getCurrentDirectory === 'function' ? program.getCurrentDirectory() : undefined
      for (const sf of program.getSourceFiles()) {
        if (!isAbsolute(sf.fileName) && !programDir) continue
        const candidate = isAbsolute(sf.fileName) ? sf.fileName : resolve(programDir!, sf.fileName)
        try {
          next.set(realpathSync.native(candidate), sf)
        } catch {
          // Virtual source file with no on-disk target.
        }
      }
      return next
    })())
}

const findProgramSourceFile = (
  program: TS.Program,
  file: string,
  raws: readonly string[],
  byRealPath: () => ReadonlyMap<string, TS.SourceFile>,
): TS.SourceFile | undefined => {
  for (const candidate of [file, ...raws]) {
    const direct = program.getSourceFile(candidate)
    if (direct) return direct
  }
  let real: string | undefined
  try {
    real = realpathSync.native(file)
  } catch {
    // Virtual or missing file not present in `program` — reported below.
  }
  if (real !== undefined) return program.getSourceFile(real) ?? byRealPath().get(real)
}

const loadMatchingTs = (baseDir: string, sample: TS.SourceFile | undefined): ReturnType<typeof loadTs> => {
  try {
    return loadTsFrom(
      [join(baseDir, 'package.json'), join(process.cwd(), 'package.json'), import.meta.url],
      (candidate) => !sample || candidate.isSourceFile(sample),
    )
  } catch (error) {
    if (!sample) throw error
    throw new Error(
      'options.program was created with a different TypeScript version than the one loaded by @apackdev/state/graph',
      { cause: error },
    )
  }
}

/** The files asked for, each with its source in the program it is read in, and what reads that program. */
interface ReadFiles {
  readonly env: GraphEnv
  readonly sources: ReadonlyArray<readonly [file: string, source: TS.SourceFile]>
}

const readWithProgram = (files: readonly string[], program: TS.Program): ReadFiles | undefined => {
  const byResolved = new Map<string, string[]>()
  for (const raw of files) {
    const abs = resolve(raw)
    const raws = byResolved.get(abs)
    if (raws) raws.push(raw)
    else byResolved.set(abs, [raw])
  }
  const resolved = [...byResolved.keys()]
  const byReal = realPathIndex(program)
  const sources = resolved.map(
    (file) => [file, findProgramSourceFile(program, file, byResolved.get(file)!, byReal)] as const,
  )
  const notSource = sources.filter(([, sf]) => !sf).map(([file]) => file)
  if (notSource.length)
    throw new Error(
      notSource.map((file) => `${file} is not a file TypeScript reads as source under its compiler options`).join('\n'),
    )
  const ts = loadMatchingTs(
    resolved[0] ? dirname(resolved[0]) : process.cwd(),
    sources[0]?.[1] ?? program.getSourceFiles()[0],
  )
  if (!sources.length) return undefined
  return { env: createGraphEnv(ts, program), sources: sources.map(([file, sf]) => [file, sf!] as const) }
}

const readFiles = (files: readonly string[], options: GraphOptions | undefined): ReadFiles | undefined => {
  if (options?.program) return readWithProgram(files, options.program as TS.Program)
  const resolved = [...new Set(files.map((file) => resolve(file)))]
  // A path that is not a file it can read is refused, each one named: read as a file with no states in it, it would
  // pass for one.
  const unread = resolved.flatMap((file) => {
    const why = checkReadableFile(file)
    return why ? [why] : []
  })
  if (unread.length) throw new Error(unread.join('\n'))

  const baseDir = options?.tsconfig
    ? dirname(resolve(options.tsconfig))
    : resolved[0]
      ? dirname(resolved[0])
      : process.cwd()
  const ts = loadTs(baseDir)

  const configPath = options?.tsconfig
    ? resolve(options.tsconfig)
    : resolved[0]
      ? ts.findConfigFile(dirname(resolved[0]), ts.sys.fileExists, 'tsconfig.json')
      : undefined
  const explicit = Boolean(options?.tsconfig)
  if (explicit) {
    const why = checkReadableFile(configPath!, 'tsconfig')
    if (why) throw new Error(why)
  }

  const configOptions = configPath ? readConfigOptions(ts, configPath, explicit) : undefined
  const program = createCachedProgram(ts, resolved, { ...configOptions, noEmit: true })
  const env = createGraphEnv(ts, program)

  const notSource = resolved.filter((file) => !program.getSourceFile(file))
  if (notSource.length)
    throw new Error(
      notSource.map((file) => `${file} is not a file TypeScript reads as source under its compiler options`).join('\n'),
    )
  return { env, sources: resolved.map((file) => [file, program.getSourceFile(file)!] as const) }
}

/**
 * Analyses one or more TypeScript files and returns the state graphs found in each (keyed by unique `resolve(file)`
 * path). Detects state definitions by their resolved `State<S, E, A, G>` return type, so `state`, `hostState`,
 * `forNet<Net>()`, or any alias all work identically. When `options.program` is omitted, throws naming each path that
 * is not there, is a directory, cannot be read, or is not read as source under the compiler options; when
 * `options.program` is supplied, files are looked up directly in `program` (throwing for any file absent from it, or
 * if `program` was created by an incompatible TypeScript version).
 */
export function analyseGraphs(
  files: readonly string[],
  options?: GraphOptions,
): ReadonlyMap<string, readonly StateGraph[]> {
  const read = readFiles(files, options)
  const results = new Map<string, readonly StateGraph[]>()
  for (const [file, sf] of read?.sources ?? []) results.set(file, analyseFile(read!.env, file, sf, options))
  return results
}

/** A state definition, where it is written. */
export interface StateDefinition {
  /** 1-based location of the call that makes it, which is where its graph's `location` is. */
  readonly file: string
  readonly line: number
  readonly column: number
  /**
   * The call that makes it, `state<S>()(definition)` or `net.state<S>()(definition)` / `net.define(name)<S>()(definition)`:
   * a `CallExpression` of the program it was found in, whose one argument is the definition. Typed structurally, as
   * `GraphOptions.program` is.
   */
  readonly call: unknown
  /**
   * The directive written before it that silences the compiler there (`@ts-expect-error` or `@ts-ignore`), where one
   * is. Its graph is not read, `onSkipped` is told of it, and no definition inside it is listed.
   */
  readonly suppressed?: string
}

/**
 * The state definitions in each file (keyed as `analyseGraphs` keys them), in the order they are written, each one
 * `analyseGraphs` reads a graph of, and each one it skips. A call is a definition when what it makes is the package's
 * `State` and what it calls is the package's `state` or `defineNet`, or a function a declaration file says takes a
 * definition: what it is handed does not decide it. Reads the files and throws as `analyseGraphs` does.
 */
export function findStateDefinitions(
  files: readonly string[],
  options?: Pick<GraphOptions, 'tsconfig' | 'program'>,
): ReadonlyMap<string, readonly StateDefinition[]> {
  const read = readFiles(files, options)
  const results = new Map<string, readonly StateDefinition[]>()
  for (const [file, sf] of read?.sources ?? []) {
    results.set(
      file,
      findDefinitions(read!.env, sf).map(({ node, suppressed }) => {
        const pos = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        return {
          file,
          line: pos.line + 1,
          column: pos.character + 1,
          call: node,
          ...(suppressed ? { suppressed } : {}),
        }
      }),
    )
  }
  return results
}

/** Runs the `apack-state-graph` CLI (`[--tsconfig <path>] [--check] [--strict] [--json] [--compose] [--closed] [--unused] <file...>`), returning the exit code. */
export function runGraphCli(
  argv: readonly string[],
  io: { readonly out?: (text: string) => void; readonly err?: (text: string) => void } = {},
): number {
  const out =
    io.out ??
    ((text: string) => {
      process.stdout.write(text)
    })
  const err =
    io.err ??
    ((text: string) => {
      process.stderr.write(text)
    })
  let tsconfig: string | undefined
  let check = false
  let strict = false
  let json = false
  let compose = false
  let closed = false
  let unused = false
  const files: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--') {
      files.push(...argv.slice(i + 1))
      break
    } else if (arg === '--tsconfig') {
      const next = argv[++i]
      if (!next) {
        err('Missing path after --tsconfig\n')
        return 1
      }
      tsconfig = next
    } else if (arg.startsWith('--tsconfig=')) {
      const value = arg.slice('--tsconfig='.length)
      if (!value) {
        err('Missing path after --tsconfig=\n')
        return 1
      }
      tsconfig = value
    } else if (arg === '--check') {
      check = true
    } else if (arg === '--strict') {
      strict = true
    } else if (arg === '--json') {
      json = true
    } else if (arg === '--compose') {
      compose = true
    } else if (arg === '--closed') {
      closed = true
    } else if (arg === '--unused') {
      unused = true
    } else if (arg.startsWith('--')) {
      err(`Unknown option: ${arg}\n`)
      return 1
    } else {
      files.push(arg)
    }
  }
  if (!files.length) {
    err(
      'Name a file to print its graphs, or give [--tsconfig <path>] [--check] [--strict] [--json] [--compose] [--closed] [--unused] <file...>.\n',
    )
    return 1
  }
  try {
    const skippedByFile = new Map<string, GraphFinding[]>()
    const all = analyseGraphs(files, {
      ...(tsconfig ? { tsconfig } : {}),
      ...(strict ? { strict } : {}),
      onSkipped: (entry) => {
        const list = skippedByFile.get(entry.file) ?? []
        list.push(entry)
        skippedByFile.set(entry.file, list)
      },
    })
    const isBlockingFinding = (finding: GraphFinding): boolean => finding.kind !== 'advisory'
    let failed = false
    let checkFailingFiles = 0
    let checkDefects = 0
    let strictFailingFiles = 0
    let strictFindings = 0
    let strictIncomplete = 0
    let strictSkipped = 0
    let strictEmpty = 0
    const collected: Array<{ readonly file: string; readonly graphs: readonly StateGraph[] }> = []
    for (const [file, graphs] of all) {
      const skipped = skippedByFile.get(file) ?? []
      for (const entry of skipped) err(`Skipped ${entry.file}:${entry.line}:${entry.column}: ${entry.message}\n`)
      const isEmpty = !graphs.length && !skipped.length
      if (isEmpty) err(`No state definitions found in ${file}\n`)
      let fileStrictFailed = strict && (Boolean(skipped.length) || isEmpty)
      if (strict) {
        strictSkipped += skipped.length
        if (isEmpty) strictEmpty++
      }
      const fileDefects = check
        ? graphs.reduce((sum, graph) => sum + graph.findings.filter((finding) => finding.kind === 'defect').length, 0)
        : 0
      if (fileDefects) {
        failed = true
        checkDefects += fileDefects
        checkFailingFiles++
      }
      for (const graph of graphs) {
        if (!strict) continue
        const blocking = graph.findings.filter(isBlockingFinding).length
        if (blocking || !graph.complete) fileStrictFailed = true
        strictFindings += blocking
        if (!graph.complete) strictIncomplete++
        if (!graph.complete && !blocking) err(`Incomplete graph: ${graph.title} in ${file}\n`)
      }
      if (fileStrictFailed) {
        failed = true
        strictFailingFiles++
      }
      if (json) collected.push({ file, graphs })
      else out(formatGraphs(graphs))
    }
    const composed = compose || closed || unused ? composeGraphs(all, { closed, unused }) : undefined
    let composeBlocking = 0
    if (composed) {
      const composeDefects = composed.findings.filter((f) => f.kind === 'defect').length
      composeBlocking = composed.findings.length
      if (composeDefects || (strict && composeBlocking)) {
        failed = true
      }
      if (!json) out(`${composed.text}\n`)
    }
    // A failing exit under --json says why in one line, so that a log of it is never blank: --strict fails on all
    // that --check does, and says it all.
    if (json && failed && strict) {
      const fileReasons: string[] = []
      if (strictFindings) fileReasons.push(`${strictFindings} finding(s)`)
      if (strictIncomplete) fileReasons.push(`${strictIncomplete} incomplete graph(s)`)
      if (strictSkipped) fileReasons.push(`${strictSkipped} skipped definition(s)`)
      if (strictEmpty) fileReasons.push(`${strictEmpty} empty file(s)`)
      const parts: string[] = []
      if (fileReasons.length) parts.push(`${fileReasons.join(', ')} in ${strictFailingFiles} file(s)`)
      if (composeBlocking) parts.push(`${composeBlocking} composed finding(s)`)
      err(`apack-state-graph --strict failed: ${parts.join('; ')}\n`)
    } else if (json && failed) {
      if (checkDefects) {
        err(`apack-state-graph --check failed: ${checkDefects} defect finding(s) in ${checkFailingFiles} file(s)\n`)
      }
      if (composed && composed.findings.some((f) => f.kind === 'defect')) {
        const composeDefects = composed.findings.filter((f) => f.kind === 'defect').length
        err(`apack-state-graph --compose failed: ${composeDefects} cross-system defect finding(s)\n`)
      }
    }
    if (json) {
      const envelope = composed
        ? {
            version: 1,
            files: collected,
            composed: {
              states: [...composed.states.keys()],
              links: composed.links,
              findings: composed.findings,
            },
          }
        : { version: 1, files: collected }
      out(`${JSON.stringify(envelope, null, 2)}\n`)
    }
    return failed ? 1 : 0
  } catch (error) {
    err(`${error instanceof Error ? error.message : String(error)}\n`)
    return 1
  }
}
