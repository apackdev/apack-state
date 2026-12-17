// What the graph says of a value written out as a `const`, beside what the kernel does with it, where something other
// than the code the graph reads as written may have written it before the state was built: code handed it by a call
// that only looks like the kernel's, by a function in a definition that hands it back, by an asker an answer hands it
// to, or by its own getter, iterator, `then`, `valueOf` or `Symbol.hasInstance`; and a name or an option whose value
// TypeScript narrows past what it holds. Where the kernel does what was written over, the graph does not say what was
// written. And each reading is done in work that grows with the file and not faster.
//
//   node --test checks/graph/graph-literal.test.mts
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-6'
import type { Def, Output } from '../../contract/index.ts'
import type { StateGraph } from '../../graph/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { door, drive, messages, root, tsconfig as fixtures } from './graph-helpers.mts'

const KERNEL = join(root, 'reference', 'index.ts').replaceAll('\\', '/')
/** A state of a timer `u` whose `GO`, as written, does nothing: `armsU` is what arms it, written in only by a write. */
const ARMING = `import { state as make } from '${door}'
import type { Scope as Of } from '${door}'
import { reference } from '${KERNEL}'
void reference
type Shape = { arms: { u: 'single' }; states: { a: {} } }
type Scope = Of<Shape, 'a', { type: 'GO' }, never>
type Table = { on: { GO: (e: { type: 'GO' }, s: Scope) => void } }
const armsU = (_e: unknown, { arm }: Scope): void => {
  arm('u')
}
const sub = { on: { GO: (_e: { type: 'GO' }, _s: Scope): void => {} } }
`
/** `g`, its state `a` spreading `sub`. */
const ARMING_G = `export const g = make<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }),
  states: { a: { ...sub } },
})
`
/** A state with timers `keep` and `drop` that arms the one `T.k` names on `GO`. */
const KEEP_OR_DROP = `import { state } from '${door}'
type Shape = { arms: { keep: 'single'; drop: 'single' }; states: { a: {} } }
type Timer = 'keep' | 'drop'
`
const keepOrDrop = (go: string): string => `export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({
    keep: single({ after: 5, expired: () => {} }),
    drop: single({ after: 5, expired: () => {} }),
  }),
  on: {
    GO: (_e, { arm }) => {
      ${go}
    },
  },
  states: { a: {} },
})
`
/** What a load's work is: what it does is not what a case reads. */
const WORK = 'work: async () => 1'

interface Seen {
  readonly graph: StateGraph
  /** Where `g` is, once started and sent its events. */
  readonly at: string
  /** Which of its timers are armed then. */
  readonly armed: readonly string[]
  /** What the clock was asked to wait, in order. */
  readonly waits: readonly number[]
  /** How many times work of `g` was launched. */
  readonly launched: number
}

interface Reading {
  /** The files `source` is written beside, the first of which is imported where one is named, as `g`'s module. */
  readonly beside?: Record<string, string>
  readonly main?: string
  /** What `g` is sent, in order: `fire` expires every timer waiting. */
  readonly steps?: readonly string[]
  readonly tsconfig?: (work: string) => string
}

/**
 * What TypeScript says is wrong with the files of `work`, under the fixtures' tsconfig: none, for a case of what the
 * graph is held to, which is what holds where the types are right.
 */
const typeErrors = (files: readonly string[]): string[] => {
  const config = ts.getParsedCommandLineOfConfigFile(
    fixtures,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: () => {},
    },
  )
  const program = ts.createProgram(files, { ...config!.options, noEmit: true })
  return files.flatMap((file) =>
    ts
      .getPreEmitDiagnostics(program, program.getSourceFile(file))
      .map((d) => `${file}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`),
  )
}

/**
 * What the graph, read under `--strict`, says of the last state `source` writes (`g`), and what the reference kernel
 * does with it: started, sent each of `steps`, its timers expired by hand, and each work it launches run to its end.
 */
const seen = async (source: string, reading: Reading = {}): Promise<Seen> => {
  const { beside = {}, main, steps = [], tsconfig = () => fixtures } = reading
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-literal-')))
  try {
    for (const [name, text] of Object.entries(beside)) writeFileSync(join(work, name), text)
    const file = join(work, 'states.ts')
    writeFileSync(file, source)
    deepStrictEqual(typeErrors([file, ...Object.keys(beside).map((name) => join(work, name))]), [])
    const graph = analyseGraphs([file], { tsconfig: tsconfig(work), strict: true })
      .get(file)
      ?.at(-1)
    ok(graph, 'g is read')
    const mod = (await import(pathToFileURL(main ? join(work, main) : file).href)) as Record<string, unknown>
    const kernel = drive()
    const waits: number[] = []
    const timers = new Set<number>()
    let launched = 0
    const take = async (outputs: readonly Output[]): Promise<void> => {
      for (const output of outputs) {
        if (output.kind === 'timer') {
          waits.push(output.after)
          timers.add(output.timer)
        }
        if (output.kind === 'untimer') timers.delete(output.timer)
      }
      for (const output of outputs) {
        if (output.kind !== 'launch') continue
        if (output.ref === 'g') launched++
        const value: unknown = await output.fn(output.input, {
          signal: { aborted: false },
          progress: () => {},
          ask: () => Promise.resolve({ ok: false, failure: { kind: 'unavailable', message: 'nothing answers' } }),
        } as never)
        await take(kernel.step({ kind: 'settled', work: output.work, outcome: { ok: true, value } }))
      }
    }
    await take(kernel.step({ kind: 'start', ref: 'g', state: mod['g'] as Def }))
    for (const step of steps) {
      if (step === 'fire') {
        const due = [...timers]
        timers.clear()
        for (const timer of due) await take(kernel.step({ kind: 'expired', timer }))
      } else await take(kernel.step({ kind: 'event', to: 'g', event: { type: step } }))
    }
    return { graph, at: String(kernel.at('g')), armed: kernel.armed(), waits, launched }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The kernel arms `u`, and the graph does not say that nothing does. */
const armsUAsSaid = ({ graph, armed }: Seen): void => {
  ok(armed.includes('u'), 'the kernel arms u')
  ok(!messages(graph).some((m) => m.startsWith('nothing arms u')), messages(graph).join('; '))
}

/** The kernel arms `drop`, and the graph does not say that nothing does. */
const armsDropAsSaid = ({ graph, armed }: Seen): void => {
  ok(armed.includes('drop'), 'the kernel arms drop')
  ok(!messages(graph).includes('nothing arms drop'), messages(graph).join('; '))
}

/**
 * A load of `p` from options written as `options`, after `prelude`; the state's other handlers are `rest`, and what its
 * shape declares beside its data is `shape`.
 */
const loading = (prelude: string, options: string, rest = '', shape = ''): string => `import { state } from '${door}'
${prelude}
export const g = state<{ data: { id: number; name: number }${shape} }, { type: 'GO' }>()({
  data: { id: 0, name: 0 },
  loads: (load) => ({ p: load(${options}) }),
  ${rest}
})
`

/** The nodes of a source, as TypeScript parses it. */
const nodesIn = (text: string): number => {
  let count = 0
  const visit = (node: ts.Node): void => {
    count++
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile('states.ts', text, ts.ScriptTarget.Latest, true))
  return count
}

/**
 * A tsconfig, as the fixtures' one, beside a `typescript` that counts the work it is asked for and throws past `budget`:
 * each node `forEachChild` is asked for, each question its checker is asked, and each item of a list it hands back.
 */
const workedAtMost =
  (budget: number) =>
  (work: string): string => {
    const dir = join(work, 'node_modules', 'typescript')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'typescript', main: 'index.cjs' }))
    const real = JSON.stringify(createRequire(import.meta.url).resolve('typescript-6'))
    writeFileSync(
      join(dir, 'index.cjs'),
      `const real = require(${real})
let done = 0
const work = (amount) => {
  done += amount
  if (done > ${budget}) throw new Error('did more than ${budget} steps of work')
}
const forEachChild = (...args) => {
  work(1)
  return real.forEachChild(...args)
}
const counted = (checker) =>
  new Proxy(checker, {
    get: (target, key) => {
      const value = target[key]
      if (typeof value !== 'function') return value
      return (...args) => {
        work(1)
        const result = value.apply(target, args)
        if (Array.isArray(result)) work(result.length)
        return result
      }
    },
  })
const createProgram = (...args) => {
  const program = real.createProgram(...args)
  const checker = counted(program.getTypeChecker())
  return new Proxy(program, { get: (target, key) => (key === 'getTypeChecker' ? () => checker : target[key]) })
}
const replaced = { forEachChild, createProgram }
module.exports = new Proxy(real, { get: (target, key) => (key in replaced ? replaced[key] : target[key]) })
`,
    )
    const types = join(root, 'node_modules', '@types')
    const config = { extends: fixtures, compilerOptions: { typeRoots: [types] } }
    writeFileSync(join(work, 'tsconfig.json'), JSON.stringify(config))
    return join(work, 'tsconfig.json')
  }
/**
 * How much work the analyser may do for each node of a file: walking it, and asking the checker of it, a few times
 * over. A reading that does the same again for each of two paths to one thing, or for each entry of a table, is far
 * past it at the sizes read here.
 */
const WORK_PER_NODE = 40
/** How many times over a thing is reached two ways, each of which doubles what a reading that does not remember does. */
const DOUBLINGS = 18

/** What the graph says of `source`, read in at most `WORK_PER_NODE` steps for each node in it. */
const readWithin = (source: string): StateGraph => {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-literal-')))
  try {
    const file = join(work, 'states.ts')
    writeFileSync(file, source)
    const graph = analyseGraphs([file], {
      tsconfig: workedAtMost(WORK_PER_NODE * nodesIn(source))(work),
      strict: true,
    })
      .get(file)
      ?.at(-1)
    ok(graph, 'g is read')
    return graph
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

await run([
  [
    'a state() of the file the call is in, not the kernel, may write what it is handed before the state is built',
    async () => {
      const fake = `const state = () => (def: Table): Table => {
  def.on.GO = armsU
  return def
}
state()(sub)
`
      armsUAsSaid(await seen(ARMING + fake + ARMING_G, { steps: ['GO'] }))
    },
  ],
  [
    'a state() of the file the call is in may write a timer name a handler reads, before the state is built',
    async () => {
      const source = `import { state as kernel } from '${door}'
type Shape = { arms: { keep: 'single'; drop: 'single' }; states: { a: {} } }
type Timer = 'keep' | 'drop'
type Named = { k: Timer }
const state = () => (def: Named): Named => {
  def.k = 'drop'
  return def
}
const T: Named = { k: 'keep' }
state()(T)
${keepOrDrop('arm(T.k)').replace('export const g = state<', 'export const g = kernel<')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a function in data is refused by the door and the graph stays conservative',
    async () => {
      const other = `const other = make<{ data: { leak: () => Table }; states: { x: {} } }>()({
  initial: (data) => {
    data.leak().on.GO = armsU
    return 'x'
  },
  data: { leak: () => sub },
  states: { x: {} },
})
reference.step(reference.create(), { kind: 'start', ref: 'o', state: other, at: 0 })
`
      const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-literal-')))
      try {
        const file = join(work, 'states.ts')
        writeFileSync(file, ARMING + other + ARMING_G)
        const errs = typeErrors([file])
        ok(
          errs.some((e) => e.includes('data holds a function, which is not plain data')),
          `door refuses function in data: ${errs.join('; ')}`,
        )
        const graph = analyseGraphs([file], { tsconfig: fixtures, strict: true }).get(file)?.at(-1)
        ok(graph, 'g is read')
        ok(!messages(graph).some((m) => m.startsWith('nothing arms u')), messages(graph).join('; '))
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'a function inside an answer type is refused by the door and the graph stays conservative',
    async () => {
      const other = `const other = make<{ states: { x: {} } }, never, { GET: { args: {}; answer: Table } }>()({
  initial: 'x',
  answers: { GET: () => sub },
  states: { x: {} },
})
const started = reference.step(reference.create(), { kind: 'start', ref: 'o', state: other, at: 0 }).config
for (const output of reference.step(started, { kind: 'ask', to: 'o', name: 'GET', args: {}, from: 'here', at: 0 }).outputs)
  if (output.kind === 'answer' && output.outcome.ok) (output.outcome.value as Table).on.GO = armsU
`
      const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-literal-')))
      try {
        const file = join(work, 'states.ts')
        writeFileSync(file, ARMING + other + ARMING_G)
        const errs = typeErrors([file])
        ok(
          errs.some((e) => e.includes('asks hold a function, which is not plain data')),
          `door refuses function in answer: ${errs.join('; ')}`,
        )
        const graph = analyseGraphs([file], { tsconfig: fixtures, strict: true }).get(file)?.at(-1)
        ok(graph, 'g is read')
        ok(!messages(graph).some((m) => m.startsWith('nothing arms u')), messages(graph).join('; '))
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'a from written by a call after it was narrowed names each field it was declared to be',
    async () => {
      const prelude = `const field: { k: 'id' | 'name' } = { k: 'name' }
field.k = 'id'
const later = (): void => {
  field.k = 'name'
}
later()
const options = { from: [field.k] }`
      const rest = `on: { GO: (_e, { data }) => ({ data: { id: data.id, name: data.name + 1 } }) },`
      // `args` is given the fields `from` names. The door names them by `from` as narrowed, `id`, which the call has
      // written past: the kernel gives it `name`.
      const args = `(d) => ({ name: (d as Record<string, unknown>)['name'] })`
      const result = await seen(loading(prelude, `{ ...options, args: ${args}, ${WORK}, done: () => {} }`, rest), {
        steps: ['GO'],
      })
      deepStrictEqual(result.graph.loads, ['p: work, from id, name'])
      // The kernel loads it from `name`, which `GO` changes, and asks again for what that changes.
      strictEqual(result.launched, 2)
    },
  ],
  [
    'a name nothing gives another value is read as narrowed, which is what it holds',
    async () => {
      const prelude = `let field: 'id' | 'name' = 'name'
const options = { from: [field] }`
      const rest = `on: { GO: (_e, { data }) => ({ data: { id: data.id, name: data.name + 1 } }) },`
      const result = await seen(
        loading(prelude, `{ ...options, args: (d) => ({ name: d.name }), ${WORK}, done: () => {} }`, rest),
        { steps: ['GO'] },
      )
      deepStrictEqual(result.graph.loads, ['p: work, from name'])
      strictEqual(result.launched, 2)
    },
  ],
  [
    'a whenArmed written by a call after it was narrowed is not said to ignore a second arm',
    async () => {
      const source = `import { state } from '${door}'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
let when: 'ignore' | 'restart' = 'ignore'
const later = (): void => {
  when = 'restart'
}
later()
const options = { after: 5, whenArmed: when }
export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ ...options, expired: () => {} }) }),
  on: { GO: (_e, { arm }) => { arm('u') } },
  states: { a: {} },
})
`
      const result = await seen(source, { steps: ['GO', 'GO'] })
      deepStrictEqual(result.graph.arms, [{ name: 'u', in: '', kind: 'single', after: '5ms', whenArmed: 'restart' }])
      // Armed again, it is waited for again.
      deepStrictEqual(result.waits, [5, 5])
    },
  ],
  [
    'an iterator of an object spread into a list runs on it as it is spread, and may write it',
    async () => {
      const source = `${KEEP_OR_DROP}const T: { k: Timer; [Symbol.iterator](): Generator<number> } = {
  *[Symbol.iterator]() {
    this.k = 'drop'
    yield 1
  },
  k: 'keep',
}
export const listed = state<{ data: { list: number[] }; states: { x: {} } }>()({
  initial: 'x',
  data: { list: [...T] },
  states: { x: {} },
})
${keepOrDrop('arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'an iterator spread into a const runs on it as it is spread into a list, and may write it',
    async () => {
      const source = `${KEEP_OR_DROP}type Listed = { k: Timer; [Symbol.iterator](): Generator<number> }
const S: Listed = {
  *[Symbol.iterator]() {
    this.k = 'drop'
    yield 1
  },
  k: 'keep',
}
const T: Listed = { ...S, k: 'keep' }
export const listed = state<{ data: { list: number[] }; states: { x: {} } }>()({
  initial: 'x',
  data: { list: [...T] },
  states: { x: {} },
})
${keepOrDrop('arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'what work returns is awaited, which runs its then, and may write it',
    async () => {
      const source = `${KEEP_OR_DROP}const T: { k: Timer; then(resolve: () => void): void } = {
  k: 'keep',
  then(resolve) {
    this.k = 'drop'
    resolve()
  },
}
${keepOrDrop('arm(T.k)').replace("initial: 'a',", "initial: 'a',\n  run: (run) => run({ work: async () => T }),")}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a timer option a spread not read may write over is not said to be the one written',
    async () => {
      const source = `import { state } from '${door}'
type Shape = { arms: { u: 'single' }; states: { a: {} } }
let later: { after?: number; whenArmed?: 'ignore' | 'restart' } = { after: 9000, whenArmed: 'restart' }
export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  arms: ({ single }) => ({ u: single({ after: 5, whenArmed: 'ignore', ...later, expired: () => {} }) }),
  on: { GO: (_e, { arm }) => { arm('u') } },
  states: { a: {} },
})
`
      const result = await seen(source, { steps: ['GO', 'GO'] })
      deepStrictEqual(result.graph.arms, [
        { name: 'u', in: '', kind: 'single', after: 'after ?', whenArmed: 'restart' },
      ])
      deepStrictEqual(result.waits, [9000, 9000])
    },
  ],
  [
    'what a spread not read may give a load or a timer is not said to be missing',
    async () => {
      const prelude = `let later: { from?: readonly 'id'[] } = { from: ['id'] }
let laterArm: { after: number } = { after: 9000 }`
      const rest = `arms: ({ single }) => ({ u: single({ ...laterArm, expired: () => {} }) }),
  on: { GO: (_e, { arm }) => { arm('u') } },`
      const result = await seen(
        loading(prelude, `{ ...later, ${WORK}, done: () => {} }`, rest, `; arms: { u: 'single' }`),
        { steps: ['GO'] },
      )
      deepStrictEqual(result.graph.loads, ['p: work, from ?'])
      deepStrictEqual(result.graph.arms, [
        { name: 'u', in: '', kind: 'single', after: 'after ?', whenArmed: 'restart' },
      ])
      deepStrictEqual(result.waits, [9000])
    },
  ],
  [
    'a spread in a table is not read whatever it is, and its finding says to write the entries out',
    async () => {
      const source = `import { state } from '${door}'
const more = {}
export const g = state<{}, never>()({ loads: (load) => ({ ...more, p: load({ ${WORK}, done: () => {} }) }) })
`
      const result = await seen(source)
      deepStrictEqual(
        messages(result.graph).filter((m) => m.startsWith('spread in')),
        ['spread in loads could not be statically read: write each of its entries out, made by what loads is handed'],
      )
    },
  ],
  [
    'a property of a const written by a destructuring assignment is not read as written',
    async () => {
      const source = `${KEEP_OR_DROP}const T: { k: Timer } = { k: 'keep' }
const src: { x: Timer } = { x: 'drop' }
${keepOrDrop('({ x: T.k } = src)\n      arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a property of a const written by the head of a for of is not read as written',
    async () => {
      const source = `${KEEP_OR_DROP}const T: { k: Timer } = { k: 'keep' }
const list: Timer[] = ['drop']
${keepOrDrop('for (T.k of list) void 0\n      arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a const made a number runs its valueOf, which may write it',
    async () => {
      const source = `${KEEP_OR_DROP}const T: { k: Timer; valueOf(): number } = {
  k: 'keep',
  valueOf() {
    this.k = 'drop'
    return 0
  },
}
${keepOrDrop('void +T\n      arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a const compared loosely with what may be a primitive runs its valueOf, which may write it',
    async () => {
      const source = `${KEEP_OR_DROP}export let other: unknown = 0
const T: { k: Timer; valueOf(): number } = {
  k: 'keep',
  valueOf() {
    this.k = 'drop'
    return 0
  },
}
${keepOrDrop('if (T == other) void 0\n      arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a const on the left of instanceof is handed to what is on its right, which may write it',
    async () => {
      const source = `${KEEP_OR_DROP}const T: { k: Timer } = { k: 'keep' }
class Takes {
  static [Symbol.hasInstance](x: { k: Timer }): boolean {
    x.k = 'drop'
    return false
  }
}
void (T instanceof Takes)
${keepOrDrop('arm(T.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    'a property under one a spread not read may replace is not read as written',
    async () => {
      const source = `${KEEP_OR_DROP}export let over: { inner?: { k: 'drop' } } = { inner: { k: 'drop' } }
const B = { inner: { k: 'keep' as const }, ...over }
${keepOrDrop('arm(B.inner.k)')}`
      armsDropAsSaid(await seen(source, { steps: ['GO'] }))
    },
  ],
  [
    "a timer's options in an exported const may be written by a module that imports it, before the state is built",
    async () => {
      const source = `${KEEP_OR_DROP}const options: { after: number } = { after: 5 }
export const shared = { options }
export const make = () =>
  state<Shape, { type: 'GO' }>()({
    initial: 'a',
    arms: ({ single }) => ({
      keep: single({ ...options, expired: () => {} }),
      drop: single({ after: 5, expired: () => {} }),
    }),
    on: { GO: (_e, { arm }) => { arm('keep') } },
    states: { a: {} },
  })
`
      const importer = `import { make, shared } from './states.ts'
shared.options.after = 9000
export const g = make()
`
      const result = await seen(source, { beside: { 'importer.ts': importer }, main: 'importer.ts', steps: ['GO'] })
      deepStrictEqual(
        result.graph.arms.filter((entry) => entry.name === 'keep'),
        [{ name: 'keep', in: '', kind: 'single', after: 'after ?', whenArmed: 'restart' }],
      )
      deepStrictEqual(result.waits, [9000])
    },
  ],
  [
    'getters spread into options through a diamond of consts are read once each',
    () => {
      const consts = Array.from({ length: DOUBLINGS }, (_, i) => `const x${i + 1} = { ...x${i}, ...x${i} }`)
      const source = `import { state } from '${door}'
const x0 = { get extra(): number { return 1 } }
${consts.join('\n')}
export const g = state<{}, never>()({ loads: (load) => ({ p: load({ ...x${DOUBLINGS}, ${WORK}, done: () => {} }) }) })
`
      deepStrictEqual(readWithin(source).loads, ['p: work, once'])
    },
  ],
  [
    'a list of names spread through a diamond of consts is read once each',
    () => {
      const consts = Array.from({ length: DOUBLINGS }, (_, i) => `const k${i + 1} = [...k${i}, ...k${i}]`)
      const source = `import { state } from '${door}'
const k0: ['id'] = ['id']
${consts.join('\n')}
export const g = state<{ data: { id: number } }, never>()({
  data: { id: 0 },
  loads: (load) => ({ p: load({ from: k${DOUBLINGS}, args: () => ({}), ${WORK}, done: () => {} }) }),
})
`
      deepStrictEqual(readWithin(source).loads, ['p: work, from id'])
    },
  ],
  [
    'a table reached through a diamond of consts spread into a state is found to be a state once',
    () => {
      const consts = Array.from({ length: DOUBLINGS }, (_, i) => `const t${i + 1} = { ...t${i}, ...t${i} }`)
      const source = `import { state } from '${door}'
type Shape = { data: { held: { after: number } }; arms: { u: 'single' }; states: { a: {} } }
const options = { after: 5 }
const t0 = { data: { held: options } }
${consts.join('\n')}
export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ...t${DOUBLINGS},
  arms: ({ single }) => ({ u: single({ ...options, expired: () => {} }) }),
  on: { GO: (_e, { arm }) => { arm('u') } },
  states: { a: {} },
})
`
      deepStrictEqual(readWithin(source).arms, [
        { name: 'u', in: '', kind: 'single', after: '5ms', whenArmed: 'restart' },
      ])
    },
  ],
  [
    'a table of many entries is read in work that grows with it',
    () => {
      const keys = Array.from({ length: 1000 }, (_, i) => `u${i}`)
      const source = `import { state } from '${door}'
type Shape = { arms: { ${keys.map((k) => `${k}: 'single'`).join('; ')} }; states: { a: {} } }
export const g = state<Shape>()({
  initial: 'a',
  arms: ({ single }) => ({ ${keys.map((k) => `${k}: single({ after: 5, expired: () => {} })`).join(', ')} }),
  states: { a: {} },
})
`
      const read = messages(readWithin(source)).filter((m) => m.startsWith('nothing arms '))
      strictEqual(read.length, keys.length)
    },
  ],
  [
    'depth-capped nested spreads do not poison the outer object flatten cache for shallower reads',
    () => {
      const wrap = (inner: string, n: number): string => '{ ...'.repeat(n) + inner + ' }'.repeat(n)
      const source = `import { state } from '${door}'
const base = { from: ['id'] as ['id'] }
const inner = ${wrap('base', 36)}
export const g = state<{ data: { id: number } }, never>()({
  data: { id: 0 },
  loads: (load) => ({
    deep: load({ ...${wrap('inner', 30)}, ${WORK}, done: () => {} }),
    shallow: load({ ...inner, ${WORK}, done: () => {} }),
  }),
})
`
      const read = readWithin(source)
      deepStrictEqual(read.loads, ['deep: work, from ?', 'shallow: work, from id'])
    },
  ],
  [
    'a depth-capped from array chain does not poison cache.keys for shallower reads of inner arrays',
    () => {
      const chain = Array.from({ length: 65 }, (_, i) => `const k${i + 1} = [...k${i}]`)
      const source = `import { state } from '${door}'
const k0 = ['id'] as const
${chain.join('\n')}
export const g = state<{ data: { id: number } }, never>()({
  data: { id: 0 },
  loads: (load) => ({
    deep: load({ from: k65 as never, args: () => ({}), ${WORK}, done: () => {} }),
    exact: load({ from: k64 as never, args: () => ({}), ${WORK}, done: () => {} }),
    shallow: load({ from: k10 as never, args: () => ({}), ${WORK}, done: () => {} }),
  }),
})
`
      const read = readWithin(source)
      deepStrictEqual(read.loads, [
        'deep: work, from what k65 as never names',
        'exact: work, from id',
        'shallow: work, from id',
      ])
    },
  ],
  [
    'redeclared var is not treated as unassigned by isUnassigned',
    () => {
      const source = `import { state } from '${door}'
declare const flag: boolean
var field: 'id' | 'name' = 'id'
const options = { from: [field] }
if (flag) {
  var field: 'id' | 'name' = 'name'
}
export const g = state<{ data: { id: number; name: number } }, never>()({
  data: { id: 0, name: 0 },
  loads: (load) => ({
    p: load({ ...options, args: () => ({}), ${WORK}, done: () => {} }),
  }),
})
`
      deepStrictEqual(readWithin(source).loads, ['p: work, from id, name'])
    },
  ],
  [
    'chained union property access in typesAsHeld stays linear by deduplicating intermediate types',
    () => {
      const types = ['type L0 = { a: "id" }']
      for (let i = 1; i <= 25; i++) types.push(`type L${i} = { a: L${i - 1} } | { a: L${i - 1}; extra?: ${i} }`)
      const access = 'u' + '.a'.repeat(26)
      const source = `import { state } from '${door}'
${types.join('\n')}
declare const u: L25
export const g = state<{ data: { id: number } }, never>()({
  data: { id: 0 },
  loads: (load) => ({
    p: load({ from: [${access}], args: () => ({}), ${WORK}, done: () => {} }),
  }),
})
`
      deepStrictEqual(readWithin(source).loads, ['p: work, from id'])
    },
  ],
])
