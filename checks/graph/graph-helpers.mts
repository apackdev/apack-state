// Shared helpers for the graph checks: sources written to files of their own, read by the analyser, and run on the
// reference kernel beside what was read.
import './typescript.mjs'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-6'
import type { AnyEvent, Config, Def, Input, Kernel, Output, Setup, StepLog } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import type { StateGraph } from '../../graph/index.ts'
import { reference } from '../../reference/index.ts'
import { analyseGraphs, runGraphCli } from './analyser.mts'

export const root = join(import.meta.dirname, '..', '..')
/** What a source a check writes is compiled under: the repository's options, and the package imported by its path. */
export const tsconfig = join(import.meta.dirname, 'tsconfig.json')
/** The package, as a source a check writes imports it. */
export const door = join(root, 'package', 'index.ts').replaceAll('\\', '/')
/** Long enough for any source to be read on any machine: a reading still going then is one that does not end. */
const NEVER_ENDS = 300_000
/**
 * The tool as a process of its own, waited for: what it printed, and how it ended. It is stopped if it is still
 * reading after `NEVER_ENDS`, so a reading that does not end fails its case and the cases after it are run. The
 * process started is the one that reads, with nothing between that would be stopped in its place and leave it running.
 */
export const graph = (...args: string[]): { out: string; err: string; status: number | null } => {
  const ran = spawnSync(process.execPath, [join(import.meta.dirname, 'cli.mts'), ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: NEVER_ENDS,
    killSignal: 'SIGKILL',
  })
  return { out: ran.stdout, err: ran.stderr, status: ran.status }
}
export const runCli = (...args: string[]): { out: string; err: string; status: number } => runGraphCli(args)

/** What every source a check writes is given, first: what it defines states with. */
export const PRELUDE = `import { answered, given, prepared, state, defineNet } from '${door}'\n`

/** A source as a file of its own, with the files it is written `beside`, for as long as `read` takes. */
export const written = <T,>(source: string, beside: Record<string, string>, read: (file: string) => T): T => {
  const work = mkdtempSync(join(tmpdir(), 'apack-graph-findings-'))
  try {
    const file = join(work, 'states.ts')
    for (const [name, text] of Object.entries(beside)) writeFileSync(join(work, name), text)
    writeFileSync(file, `${PRELUDE}${source}`)
    return read(file)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
/**
 * What TypeScript says is wrong with a source: an honest one compiles. The checks read sources whose types are wrong on
 * purpose too (a lie, as `@ts-expect-error` would make it), so nothing asks this of a source but the case it matters to.
 */
export const typeErrorsIn = (source: string, beside: Record<string, string> = {}): string[] =>
  written(source, beside, (file) => {
    const { config } = ts.readConfigFile(tsconfig, ts.sys.readFile) as { config: unknown }
    const { options } = ts.parseJsonConfigFileContent(config, ts.sys, import.meta.dirname)
    const program = ts.createProgram([file], { ...options, noEmit: true, noUnusedLocals: false })
    const read = program.getSourceFile(file)!
    return [...program.getSyntacticDiagnostics(read), ...program.getSemanticDiagnostics(read)].map((each) =>
      ts.flattenDiagnosticMessageText(each.messageText, ' '),
    )
  })
/** The graph of each state a source declares, in the order they are written. */
export const graphsIn = (source: string, beside: Record<string, string> = {}): readonly StateGraph[] =>
  written(source, beside, (file) => analyseGraphs([file], { tsconfig }).get(file) ?? [])
/** The graph of each state a source declares, analysed in strict mode. */
export const strictGraphsIn = (source: string): readonly StateGraph[] =>
  written(source, {}, (file) => analyseGraphs([file], { tsconfig, strict: true }).get(file) ?? [])
/** What the tool finds in each state a source declares, in the order they are written, with the files it is written `beside`. */
export const messages = (g: StateGraph): string[] => g.findings.map((f) => f.message)
export const findingsIn = (source: string, beside: Record<string, string> = {}): string[][] =>
  graphsIn(source, beside).map(messages)
/** The tool run on a source as a process of its own (`graph`). */
export const graphOf = (source: string): { out: string; err: string; status: number | null } =>
  written(source, {}, (file) => graph('--tsconfig', tsconfig, file))
/** What is said of what cannot happen, without the notes of what could not be read and the events nothing takes. */
export const dead = (found: readonly string[]): string[] =>
  found.filter(
    (finding) =>
      finding.includes(' is never entered') ||
      finding.startsWith('nothing arms ') ||
      finding.startsWith('nothing calls '),
  )

/**
 * A kernel driven one input at a time, with every output kept: what a run reads where a state went, what it armed and
 * what the kernel said went wrong. A timer is never expired by the clock, which does not move.
 */
export interface Driven {
  readonly step: (input: Input extends infer I ? (I extends unknown ? Omit<I, 'at'> : never) : never) => Output[]
  readonly at: (ref: string) => string | undefined
  /** The name of each timer armed and not yet expired or disarmed, by expiring it on a configuration set aside. */
  readonly armed: () => string[]
  readonly logs: StepLog[]
  readonly defects: string[]
}
export const drive = (): Driven => {
  let config: Config = reference.create()
  const timers = new Set<number>()
  const logs: StepLog[] = []
  const defects: string[] = []
  return {
    step: (input) => {
      const { config: next, outputs } = reference.step(config, { ...input, at: 0 } as Input)
      config = next
      for (const output of outputs) {
        if (output.kind === 'timer') timers.add(output.timer)
        if (output.kind === 'untimer') timers.delete(output.timer)
        if (output.kind === 'log') logs.push(output.step)
        if (output.kind === 'defect') defects.push(output.message)
      }
      return [...outputs]
    },
    at: (ref) => reference.read(config, ref)?.at,
    armed: () =>
      [...timers].flatMap((timer) =>
        reference
          .step(config, { kind: 'expired', timer, at: 0 })
          .outputs.flatMap((output) =>
            output.kind === 'log'
              ? output.step.handled.flatMap((each) => (each.kind === 'expired' ? [each.name] : []))
              : [],
          ),
      ),
    logs,
    defects,
  }
}

/**
 * A source's state `name` (the `index`th the tool reads in it) as the tool reads it, and as the reference kernel runs
 * it: started, sent each event of `send` and asked `ask`, if any, and read where it is. `started` is where it was
 * before anything was sent, `undeclared` each thing the kernel did that the graph does not name, as `from on to`: a
 * move (`a GO b`), a placement (` (start) b`) or a timer armed (`a (arm) keep`), and `failures` what the kernel said
 * went wrong as it ran (each defect), and why the ask failed, if it did. What the source only declares (`declare const
 * flag: boolean`) is what `ambient` gives it, as a global for as long as the run: a declaration says the value is there
 * as the program runs, and a run without it never reaches what it reads. A run whose module throws as it loads is no
 * run, and fails the case that asked for it.
 */
export interface RanUnder {
  readonly graph: StateGraph
  readonly started: string
  readonly went: string
  readonly undeclared: readonly string[]
  readonly failures: readonly string[]
}
/** The compiler options a `tsconfig.json` written beside a source says, for compiling it to run. */
const besideOptions = (beside: Record<string, string>): ts.CompilerOptions => {
  const text = beside['tsconfig.json']
  if (text === undefined) return {}
  const { compilerOptions } = JSON.parse(text) as { compilerOptions?: unknown }
  return ts.convertCompilerOptionsFromJson(compilerOptions ?? {}, import.meta.dirname).options
}
/** Where a graph says `on` moves to: for `(start)`, where the root starts. */
const namesOf = (graph: StateGraph, on: string): readonly string[] =>
  on === '(start)'
    ? graph.initials[''] === 'any'
      ? []
      : (graph.initials[''] ?? [])
    : graph.moves.filter((move) => move.on === on).flatMap((move) => move.to)
/** Whether where a state started is named: each state on its path is one the state around it starts in. */
const startNamed = (graph: StateGraph, to: string): boolean => {
  const path = to.split('.')
  return path.every((name, i) => {
    const read = graph.initials[path.slice(0, i).join('.')]
    return read === 'any' || (read ?? []).includes(name)
  })
}
/** Whether the graph names where `on` went: a move it reads, or where it says the state starts. */
const named = (graph: StateGraph, on: string, to: string): boolean =>
  on === '(start)' ? startNamed(graph, to) : namesOf(graph, on).includes(to)
/** What the graph does not name of one step: where it went, for `on`, from `from`. */
const unnamed = (graph: StateGraph, from: string, on: string, to: string | undefined): string[] => {
  if (to === undefined || (on !== '(start)' && to === from)) return []
  if (on !== '(start)' && graph.unknown.some((each) => each.on === on)) return []
  return named(graph, on, to) ? [] : [`${from} ${on} ${to}`]
}
/**
 * A source's last state `g` as the tool reads it, and as each kernel runs it, created with `setup`: started, then sent
 * each of `send`, an event by its type, an ask with no args (`{ ask }`), or every work launched and not yet settled settling
 * with `1`, in the order it was launched (`{ settle: 'launched' }`). Each run is what the kernel did, in order:
 * each timer it set or cleared (`timer`, `untimer`), each work it launched or aborted (`launch`, `abort`), each defect,
 * and each answer to an ask it was sent (`answered`, or `refused` and the kind).
 */
export const onBothKernels = async (
  source: string,
  send: readonly (string | { readonly ask: string } | { readonly settle: 'launched' })[],
  setup: Setup = {},
): Promise<{ readonly graph: StateGraph; readonly runs: Record<'reference' | 'core', readonly string[]> }> => {
  const work = mkdtempSync(join(tmpdir(), 'apack-graph-kernels-'))
  try {
    const file = join(work, 'states.ts')
    writeFileSync(file, `${PRELUDE}${source}`)
    const graph = (analyseGraphs([file], { tsconfig }).get(file) ?? []).at(-1)!
    const compiled = join(work, 'states.run.mjs')
    writeFileSync(
      compiled,
      ts.transpileModule(`${PRELUDE}${source}`, {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    )
    const mod = (await import(pathToFileURL(compiled).href)) as { g: Def }
    const runOn = (kernel: Kernel): string[] => {
      let config = kernel.create(setup)
      const did: string[] = []
      let launched: number[] = []
      const step = (input: Record<string, unknown>): void => {
        const { config: next, outputs } = kernel.step(config, { ...input, at: 0 } as Input)
        config = next
        for (const output of outputs) {
          if (['timer', 'untimer', 'launch', 'abort'].includes(output.kind)) did.push(output.kind)
          if (output.kind === 'launch') launched.push(output.work)
          if (output.kind === 'defect') did.push(`defect ${output.message}`)
          if (output.kind === 'answer')
            did.push(output.outcome.ok ? 'answered' : `refused ${output.outcome.failure.kind}`)
        }
      }
      step({ kind: 'start', ref: 'g', state: mod.g })
      for (const each of send)
        if (typeof each === 'string') step({ kind: 'event', to: 'g', event: { type: each } })
        else if ('ask' in each) step({ kind: 'ask', to: 'g', name: each.ask, args: {}, from: 'the check' })
        else {
          const settling = launched
          launched = []
          for (const work of settling) step({ kind: 'settled', work, outcome: { ok: true, value: 1 } })
        }
      return did
    }
    return { graph, runs: { reference: runOn(reference), core: runOn(core) } }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
export const ranUnder = async (
  source: string,
  {
    name = 's',
    index = 0,
    send = ['GO'],
    ask,
    beside = {},
    strict = false,
    ambient = {},
  }: {
    readonly name?: string
    readonly index?: number
    readonly send?: readonly string[]
    readonly ask?: string
    readonly beside?: Record<string, string>
    readonly strict?: boolean
    readonly ambient?: Record<string, unknown>
  } = {},
): Promise<RanUnder> => {
  const work = mkdtempSync(join(tmpdir(), 'apack-graph-ran-'))
  const globals = globalThis as Record<string, unknown>
  for (const [each, value] of Object.entries(ambient)) {
    if (each in globals) throw new Error(`${each} is a global already, and is not the source's to declare`)
    globals[each] = value
  }
  try {
    const file = join(work, 'states.ts')
    for (const [each, text] of Object.entries(beside)) writeFileSync(join(work, each), text)
    writeFileSync(file, `${PRELUDE}${source}`)
    const graph = (analyseGraphs([file], { tsconfig, strict }).get(file) ?? [])[index]!
    let mod: Record<string, unknown>
    try {
      // Node strips types and runs nothing else of TypeScript, so what runs is the source compiled: an angle-bracket
      // cast, an enum and a decorator run as they would in a program built from it.
      const compiled = join(work, 'states.run.mjs')
      writeFileSync(
        compiled,
        ts.transpileModule(`${PRELUDE}${source}`, {
          compilerOptions: { ...besideOptions(beside), module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      )
      mod = (await import(pathToFileURL(compiled).href)) as Record<string, unknown>
    } catch (error) {
      throw new Error(`the program never ran: its module threw as it loaded: ${String(error)}`, { cause: error })
    }
    if (!graph || mod[name] === undefined) throw new Error(`no state ${name} (graph ${index}) in the source`)
    const kernel = drive()
    const undeclared: string[] = []
    const failures = kernel.defects
    const armedBefore = new Set<string>()
    const see = (from: string, on: string): void => {
      const to = kernel.at(name)
      undeclared.push(...unnamed(graph, from, on, to))
      for (const timer of kernel.armed()) {
        if (armedBefore.has(timer)) continue
        armedBefore.add(timer)
        if (![...graph.arms, ...graph.unreadArms].some((each) => each.name === timer))
          undeclared.push(`${to ?? from} (arm) ${timer}`)
      }
    }
    kernel.step({ kind: 'start', ref: name, state: mod[name] as Def })
    const started = kernel.at(name)
    if (started === undefined) return { graph, started: '(refused)', went: '(refused)', undeclared, failures }
    see('', '(start)')
    for (const type of send) {
      const from = kernel.at(name) ?? '(stopped)'
      kernel.step({ kind: 'event', to: name, event: { type } as AnyEvent })
      see(from, type)
    }
    if (ask !== undefined) {
      const from = kernel.at(name) ?? '(stopped)'
      const outputs = kernel.step({ kind: 'ask', to: name, name: ask, args: {}, from: 'the check' })
      for (const output of outputs)
        if (output.kind === 'answer' && !output.outcome.ok)
          failures.push(`the ask ${ask} failed: ${output.outcome.failure.kind}: ${output.outcome.failure.message}`)
      see(from, `${ask} (answering)`)
    }
    return { graph, started, went: kernel.at(name) ?? '(stopped)', undeclared, failures }
  } finally {
    for (const each of Object.keys(ambient)) delete globals[each]
    rmSync(work, { recursive: true, force: true })
  }
}
/**
 * The kernel refusing a value a state was given as where to be, which is what a lie about one comes to where it names
 * no state: a move or an `initial` that names no state there is.
 */
const KERNEL_REFUSED_THE_STATE = /(?:has no state \S+|starts in .*, which is not one of its states)$/
/**
 * What a run says of what the graph reads for `on` (`(start)` for where it starts): the graph names where the kernel
 * went (`named`), the kernel stayed where it started (`stayed`), the kernel went where the graph does not name
 * (`missed`, which only a source whose values are not what their types say may come to), the kernel refused the state
 * it was given (`refused`, `KERNEL_REFUSED_THE_STATE`), or the graph says it cannot read where `on` goes (`unread`). A
 * run refused for any other reason throws: it never reached what the graph says.
 */
export type Verdict = 'named' | 'stayed' | 'missed' | 'refused' | 'unread'
export const verdictOf = ({ graph, started, went, failures }: RanUnder, on = 'GO'): Verdict => {
  const other = failures.find((each) => !KERNEL_REFUSED_THE_STATE.test(each))
  if (other !== undefined) throw new Error(`the run never reached what the graph reads of ${on}: ${other}`)
  if (failures.length || went === '(refused)') return 'refused'
  if (on === '(start)' ? graph.initials[''] === 'any' : graph.unknown.some((each) => each.on === on)) return 'unread'
  if (named(graph, on, went)) return 'named'
  if (on !== '(start)' && went === started) return 'stayed'
  return 'missed'
}
/**
 * What the graph tool is held to of a run, by its contract, where a program's values are what their types say: a
 * graph that says where `on` goes names where the kernel went, or the kernel refused the state it was given. One that
 * says it cannot read where `on` goes (`unknown`) says nothing wrong (`verdictOf`).
 */
export const notMissed = (ran: RanUnder, on = 'GO'): void => {
  const verdict = verdictOf(ran, on)
  if (verdict === 'missed')
    throw new Error(
      `the graph reads ${on} → ${namesOf(ran.graph, on).join(' | ') || 'nothing'}, and the kernel went to ${ran.went}`,
    )
}
