// What a tool that walks definitions asks the analyser for: where each definition in a file is, and what each key of
// one holds.
//
//   node --test checks/graph/graph-definitions.test.mts
import './typescript.mjs'
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import { join, resolve } from 'node:path'
import type * as TS from 'typescript'
// Direct import: a `ts.Program` and the nodes of one cannot be cloned to the thread `./analyser.mts` reads on.
import {
  analyseGraphs,
  findStateDefinitions,
  STATE_KEYS,
  type GraphFinding,
  type StateDefinition,
} from '../../graph/index.ts'
import { loadTs, readConfigOptions } from '../../graph/program.ts'
import { run } from './cases.mts'
import { door, root, tsconfig, written } from './graph-helpers.mts'

const ts = loadTs(root)

/** Where each definition is, and the directive it is skipped by, as a line of text. */
const at = (each: StateDefinition): string =>
  `${each.line}:${each.column}${each.suppressed ? ` ${each.suppressed}` : ''}`
/** The line of a source that holds `text`, 1-based. */
const lineOf = (source: string, text: string): number => {
  const index = source.split('\n').findIndex((line) => line.includes(text))
  ok(index >= 0, `no line holds ${text}`)
  return index + 1
}

/**
 * Definitions handed what a program makes them with besides a table written out: a handler a factory makes from what
 * it is given, a table spread in, the definition held in a name, and a child defined where it is started. Beside them,
 * calls that are not definitions: a factory of the program's that returns one, a function of the program's named
 * `state`, and the builder not yet handed a definition.
 */
const HANDED = `
import { makeSave, extra, held, type Held } from './made.ts'
type Net = { here: { box: { events: { type: 'PING' } } }; peers: {}; views: {} }
type Ev = { type: 'SAVE'; title: string } | { type: 'PING' }
const net = defineNet<Net>()
const state_ = net.state
const { define } = net
function makeCounter(n: number) {
  return state<{ data: { n: number } }>()({ data: { n } })
}
const local = () => {
  const state = (def: unknown) => def
  return state({ on: {} })
}
export const injected = state_<{}, Ev>()({
  on: { ...extra, SAVE: makeSave({ persist: (title: string) => title.length }) },
})
export const viaDefine = net.define('box')()({ on: { PING: () => {} } })
export const viaDestructured = define('box')()({ on: { PING: () => {} } })
export const named = state<Held, { type: 'GO' }>()(held)
export const parent = state<{ states: { a: {} } }>()({
  initial: 'a',
  states: { a: { starts: (start) => ({ kid: start({ state: state<{ data: { k: number } }>()({ data: { k: 1 } }) }) }) } },
})
export const counted = makeCounter(1)
export const other = local()
export const unmade = state<{}>()
// @ts-expect-error: the shape names a field the definition does not give
export const silenced = state<{ data: { n: number } }>()({ data: {} , inner: state<{}>()({}) })
`
const MADE = {
  'made.ts': `import { state } from '${door}'
export const makeSave = (deps: { persist: (title: string) => number }) => (ev: { title: string }) => {
  deps.persist(ev.title)
}
export const extra = { PING: () => {} }
export type Held = { states: { a: {}; b: {} } }
export const held = { initial: 'a' as const, on: { GO: () => ({ at: 'b' as const }) }, states: { a: {}, b: {} } }
`,
}

run([
  // holds: graph.definitions-found
  [
    'a definition is found however it is handed what it is made of, where its graph is, and nothing else is one',
    () => {
      written(HANDED, MADE, (file) => {
        const source = ts.sys.readFile(file)!
        const found = findStateDefinitions([file], { tsconfig }).get(file)!
        const skipped: GraphFinding[] = []
        const graphs = analyseGraphs([file], { tsconfig, onSkipped: (each) => skipped.push(each) }).get(file)!
        // Each found and not skipped is a graph, where the graph is.
        deepStrictEqual(
          found.filter((each) => !each.suppressed).map((each) => [each.file, each.line, each.column]),
          graphs.map((graph) => [graph.location?.file, graph.location?.line, graph.location?.column]),
        )
        deepStrictEqual(
          found.filter((each) => each.suppressed).map((each) => [each.line, each.column]),
          skipped.map((each) => [each.line, each.column]),
        )
        const column = (line: number, text: string): string =>
          `${line}:${source.split('\n')[line - 1]!.indexOf(text) + 1}`
        deepStrictEqual(found.map(at), [
          column(lineOf(source, 'return state<'), 'state<'),
          column(lineOf(source, 'export const injected'), 'state_<'),
          column(lineOf(source, 'export const viaDefine'), 'net.define('),
          column(lineOf(source, 'export const viaDestructured'), 'define('),
          column(lineOf(source, 'export const named'), 'state<'),
          column(lineOf(source, 'export const parent'), 'state<'),
          column(lineOf(source, 'kid: start'), 'state<'),
          `${column(lineOf(source, 'export const silenced'), 'state<')} @ts-expect-error`,
        ])
        // What makes each is the call found, handed its definition.
        const handed = found.map((each) => (each.call as TS.CallExpression).arguments.map((arg) => arg.getText()))
        ok(handed[1]![0]!.includes('makeSave({ persist'), handed[1]![0])
        deepStrictEqual(handed[4], ['held'])
      })
    },
  ],
  // holds: graph.definitions-found
  [
    'the definitions of a program it is handed are found in that program, each call one of its nodes',
    () => {
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      written(HANDED, MADE, (file) => {
        const program = ts.createProgram([file], configOptions)
        const found = findStateDefinitions([file], { program }).get(file)!
        deepStrictEqual(found.map(at), findStateDefinitions([file], { tsconfig }).get(file)!.map(at))
        const source = program.getSourceFile(file)
        for (const each of found) strictEqual((each.call as TS.CallExpression).getSourceFile(), source)
      })
    },
  ],
  // holds: graph.definitions-found
  [
    'the definitions of a program it is handed are what that program holds, even where nothing on disk does',
    () => {
      const configOptions = { ...readConfigOptions(ts, tsconfig, true), noEmit: true }
      // A file only the program holds: one read from anywhere else is not there.
      const file = join(root, '__virtual__', 'definitions.ts')
      const text = `import { state } from '../package/index.ts'
export const first = state<{ data: { n: number } }>()({ data: { n: 1 } })
export const second = state<{ data: { m: number } }>()({ data: { m: 2 } })
`
      const base = ts.createCompilerHost(configOptions, true)
      const held = (name: string): boolean => resolve(name) === file
      const program = ts.createProgram([file], configOptions, {
        ...base,
        fileExists: (name) => held(name) || base.fileExists(name),
        readFile: (name) => (held(name) ? text : base.readFile(name)),
        getSourceFile: (name, version, onError, fresh) =>
          held(name)
            ? ts.createSourceFile(name, text, version, true)
            : base.getSourceFile(name, version, onError, fresh),
      })
      const source = program.getSourceFile(file)
      ok(source, 'the program holds the file')
      const found = findStateDefinitions([file], { program }).get(file)!
      deepStrictEqual(found.map(at), ['2:22', '3:23'])
      for (const each of found) strictEqual((each.call as TS.CallExpression).getSourceFile(), source)
    },
  ],
  // holds: graph.keys-said
  [
    'every key of a definition the contract has is said as the contract types it: what it holds, where a step hands it its scope, and the group of each option of each entry; and each key the door takes that the contract has not, as the door types it',
    () => {
      // The contract, read by the compiler: `Def`, and what a step's scope and the state's data are; and the door's
      // `Typed`, what a definition written on the door is.
      const contract = `${root}/contract/index.ts`
      const forms = `${root}/door/index.ts`
      const program = ts.createProgram([contract, forms], { ...readConfigOptions(ts, tsconfig, true), noEmit: true })
      const checker = program.getTypeChecker()
      const declared = (name: string, file = contract): TS.Type => {
        const symbol = checker
          .getExportsOfModule(checker.getSymbolAtLocation(program.getSourceFile(file)!)!)
          .find((each) => each.name === name)
        ok(symbol, `${file} declares ${name}`)
        return checker.getDeclaredTypeOfSymbol(symbol)
      }
      const def = declared('Def')
      const stepScope = declared('StepScope')
      const data = declared('Data')
      const same = (a: TS.Type, b: TS.Type): boolean =>
        checker.isTypeAssignableTo(a, b) && checker.isTypeAssignableTo(b, a)
      const typeOf = (symbol: TS.Symbol): TS.Type => checker.getNonNullableType(checker.getTypeOfSymbol(symbol))
      const parameters = (fn: TS.Type): TS.Type[] => {
        const [signature, ...others] = fn.getCallSignatures()
        ok(signature && !others.length, checker.typeToString(fn))
        return signature.getParameters().map(typeOf)
      }
      // A function runs in a step where one of its parameters is a step's scope, of any kind: that is where it is
      // handed it.
      const scopeAt = (fn: TS.Type): number | undefined => {
        const at = parameters(fn).findIndex((each) => checker.isTypeAssignableTo(each, stepScope))
        return at < 0 ? undefined : at
      }
      const ofData = (fn: TS.Type): boolean => {
        const [first] = parameters(fn)
        return first !== undefined && same(first, data)
      }
      const sorted = (names: string[]): string[] => names.sort()
      const groupsOf = (options: TS.Type): unknown => {
        const steps: Record<string, number> = {}
        const groups = { ofData: [] as string[], outside: [] as string[], values: [] as string[] }
        for (const option of options.getProperties()) {
          const type = typeOf(option)
          const at = type.getCallSignatures().length ? scopeAt(type) : undefined
          if (at !== undefined) steps[option.name] = at
          else if (!type.getCallSignatures().length) groups.values.push(option.name)
          else (ofData(type) ? groups.ofData : groups.outside).push(option.name)
        }
        return { steps, ofData: sorted(groups.ofData), outside: sorted(groups.outside), values: sorted(groups.values) }
      }
      const fail = (key: string, type: TS.Type): never => {
        throw new Error(`${key}: no reading of ${checker.typeToString(type)}`)
      }
      const holdsOf = (key: string, type: TS.Type): unknown => {
        if (checker.isArrayType(type)) return { holds: 'value' }
        if (type.isUnion()) {
          const fn = type.types.find((each) => each.getCallSignatures().length)
          return fn && ofData(fn) && type.types.length === 2 ? { holds: 'value or of data' } : fail(key, type)
        }
        if (type.getCallSignatures().length) return { holds: 'step', scope: scopeAt(type) ?? fail(key, type) }
        const index = checker.getIndexInfosOfType(type).find((info) => info.keyType.flags & ts.TypeFlags.String)?.type
        if (!index) return { holds: 'entry', options: groupsOf(type) }
        if (index.flags & ts.TypeFlags.Unknown) return { holds: 'value' }
        if (same(index, def)) return { holds: 'states' }
        if (index.isUnion()) {
          const fn = index.types.find((each) => each.getCallSignatures().length)
          const options = index.types.find((each) => !each.getCallSignatures().length)
          if (!fn || !options || index.types.length !== 2) return fail(key, type)
          return { holds: 'handlers', scope: scopeAt(fn) ?? fail(key, fn), options: groupsOf(options) }
        }
        if (index.getCallSignatures().length) {
          return { holds: 'handlers', scope: scopeAt(index) ?? fail(key, type) }
        }
        return { holds: 'entries', options: groupsOf(index) }
      }
      // A key the door takes and the contract has not is a function the door writes as keys the contract has. It runs
      // outside any step where what it is handed has a signal, as what waits has and no step's scope has, and in a step
      // where it has none.
      const doorOnly = (key: string, type: TS.Type): unknown => {
        const handed = parameters(type)
        const at = handed.findIndex((each) => each.getProperty('raise'))
        if (at < 0) return fail(key, type)
        return { holds: handed[at]!.getProperty('signal') ? 'outside' : 'step', scope: at }
      }
      const typed = declared('Typed', forms)
      const refusedSymbol = declared('Refused', forms).symbol
      const isRefused = (type: TS.Type): boolean =>
        refusedSymbol !== undefined && (type.symbol === refusedSymbol || type.aliasSymbol === refusedSymbol)
      const fromDoor = typed.getProperties().filter((key) => !def.getProperty(key.name) && !isRefused(typeOf(key)))
      ok(fromDoor.length, 'the door takes keys the contract has not')
      const derived = Object.fromEntries([
        ...def.getProperties().map((key) => [key.name, holdsOf(key.name, typeOf(key))] as const),
        ...fromDoor.map((key) => [key.name, doorOnly(key.name, typeOf(key))] as const),
      ])
      ok(Object.keys(derived).length, 'Def has keys')
      // What `STATE_KEYS` says of each, but for which may be a builder, which the contract does not say.
      const said = Object.fromEntries(
        Object.entries(STATE_KEYS).map(([key, read]) => {
          const { built: _built, ...rest } = read as typeof read & { readonly built?: true }
          if (!('options' in rest)) return [key, rest]
          const { steps, ofData, outside, values } = rest.options
          return [
            key,
            {
              ...rest,
              options: {
                steps,
                ofData: sorted([...ofData]),
                outside: sorted([...outside]),
                values: sorted([...values]),
              },
            },
          ]
        }),
      )
      deepStrictEqual(said, derived)
    },
  ],
])
