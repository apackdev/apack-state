// What the graph says of a state whose table may not stay as it is written, beside what the kernel does with it: a
// state `g` whose `GO` handler, as written, does nothing, and which arms its timer `u` only where something has put
// another handler in its place. Where the kernel arms `u`, the graph may not say that nothing does; where it does not,
// the graph still says so. And the reading ends, in an amount of work that grows with the file and not faster.
//
//   node --test checks/graph/graph-spread-escapes.test.mts
import { ok, strictEqual } from 'node:assert'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runInThisContext } from 'node:vm'
import ts from 'typescript-6'
import type { Config, Def, Input } from '../../contract/index.ts'
import type { StateGraph } from '../../graph/index.ts'
import { reference } from '../../reference/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { door, messages, root, tsconfig } from './graph-helpers.mts'

const HEAD = `import { state, defineNet } from '${door}'
import type { Scope } from '${door}'
type Shape = { states: { a: {} } }
type Sc = Scope<Shape, 'a', { type: 'GO' }, never>
type On = { GO: unknown }
type Tabled = { on: On }
const armsU = (_e: unknown, { arm }: Sc): void => {
  arm('u')
}
export const wrote = { threw: false }
`
/** A handler, written where it is used, that arms nothing. */
const QUIET = `(_e: { type: 'GO' }, _s: Sc): void => {}`
/** The timer `g` declares, as it is written where nothing else is said. */
const ARMS = `arms: { u: { after: 5, expired: () => {} } },`
/** `g`, whose state `a` is written as `a`, its timer as `arms`, and what else its definition has as `top`. */
const stateWith = (a: string, { arms = ARMS, top = '' } = {}): string => `
export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ${arms}${top}
  states: { a: ${a} },
})
`
/** A table, as written, that arms nothing. */
const SUB = `const sub = { on: { GO: ${QUIET} } }\n`
/** A spread source, the same object under another name, and, through that name, a table changed before `g` is made. */
const ALIASED = `const good = { on: { GO: ${QUIET} } }
const alias = good
alias.on.GO = armsU
`
/**
 * A state of two, `a` with the timer `u` and `b` where it starts, each spreading one table: `MOVE` goes to `a`, and
 * `GO`, as written, does nothing. What `b` adds is in `b`, and what is written before the state in `before`.
 */
const twoSharing = (b: string, before = ''): string => `type Moves = { type: 'GO' } | { type: 'MOVE' }
type Two = { states: { a: { arms: { u: 'single' } }; b: {} } }
const armsInA = (_e: unknown, { arm }: Scope<Two, 'a', Moves, never>): void => {
  arm('u')
}
const shared = { on: { GO: (_e: Moves, _s: unknown): void => {}, MOVE: (): { at: 'a' } => ({ at: 'a' }) } }
${before}
export const g = state<Two, Moves>()({
  initial: 'b',
  states: {
    a: { arms: ({ single }) => ({ u: single({ after: 5, expired: () => {} }) }), ...shared },
    b: { ...shared, ${b} },
  },
})
`
/** What `b` declares of its own timer. */
const V = `arms: { v: { after: 5, expired: () => {} } }`
/** `b` is left for `a`, where `GO` is then sent. */
const MOVE_THEN_GO = { events: ['MOVE', 'GO'] }
/** A child a state starts, which does nothing. */
const CHILD = `const child = state<{ states: { x: {} } }>()({ initial: 'x', states: { x: {} } })\n`
/** `g`, starting `child` from the entry `entry`, and spreading the table `sub` into `a`. */
const startingWith = (entry: string): string => `${SUB}export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ${ARMS}
  starts: (start) => ({ kid: start(${entry}) }),
  states: { a: { ...sub } },
})
`
/** A state the other name is spread into, so that it is read first or last. */
const ALIAS_STATE = `export const other = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: { ...alias } } })\n`
/**
 * What, written after the state `holder` names is made, puts `armsU` in place of the `GO` of its state `a` through its
 * definition, which throws, as the definition is frozen: `wrote` says it did.
 */
const armedThrough = (holder: string): string => `try {
  ;(${holder} as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU
} catch {
  wrote.threw = true
}`
/** `g` written in a namespace, spreading `sub`, which is written outside it. */
const IN_NAMESPACE = `export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: { ...sub } } })`
/** A key that says it is `other` and is `to`: changed through a name of a wider type, which TypeScript allows. */
const lyingKey = (to: string, says = 'other'): string => `const keys: { k: '${says}' } = { k: '${says}' }
const wider: { k: string } = keys
wider.k = '${to}'
`
/** A net with a view to follow, for the table entries that hear it. */
const OPTIONS_NET = `type Heard = { here: {}; peers: {}; views: { docs: { all: { rows: number } } } }
type Arming = { arm: (k: 'u') => void }
`

type G = Def

interface Seen {
  readonly graph: StateGraph
  /** Whether the kernel, having started `g` and sent it its events, has `u` armed. */
  readonly armed: boolean
  /** Where `g` is then. */
  readonly at: string
  /** The module `g` was run from, as its exports are once it has run. */
  readonly mod: Record<string, unknown>
  /** What running the module threw, where it did: building a state that throws as it is built leaves none to run. */
  readonly refused?: unknown
}

interface Reading {
  /** The files `source` is written beside. */
  readonly beside?: Record<string, string>
  /** The tsconfig it is read under, given the directory it is written in. */
  readonly tsconfig?: (work: string) => string
  /** Which of the states it writes, in the order written, is `g`: the last where this is not said. */
  readonly g?: number
  /** The events `g` is sent, in order: `GO` where this is not said. */
  readonly events?: readonly string[]
  /** Whether each timer armed as `g` starts expires before the events are sent (or how many rounds to expire). */
  readonly expire?: boolean | number
  /** Picks `g` from the imported module when it is not exported directly as `g`. */
  readonly pick?: (mod: Record<string, unknown>) => G
  /** Whether to transpile `states.ts` to `.mjs` before importing (for non-erasable TypeScript syntax like `namespace`). */
  readonly transpile?: boolean
  /** How many times each view `g` follows is handed rows, one after another, before its events are sent. */
  readonly updates?: number
}

/**
 * The reference kernel running one state, with a host that does what each output asks: work and holds run and are
 * waited for, timers expire only when `expire` says, and a view is handed rows only when `update` says. What is armed
 * is read by expiring each timer on a configuration set aside.
 */
const runOn = (def: G) => {
  let config: Config = reference.create()
  const timers = new Set<number>()
  const follows = new Set<number>()
  const flying = new Set<Promise<void>>()
  const failed = (error: unknown) => ({ ok: false, failure: { kind: 'failed', message: String(error) } }) as const
  const later = (job: () => unknown, then: (value: unknown) => Input, otherwise: (error: unknown) => Input): void => {
    const flight: Promise<void> = Promise.resolve()
      .then(job)
      .then(
        (value) => step(then(value)),
        (error: unknown) => step(otherwise(error)),
      )
      .finally(() => flying.delete(flight))
    flying.add(flight)
  }
  const step = (input: Input): void => {
    const { config: next, outputs } = reference.step(config, input)
    config = next
    for (const output of outputs) {
      if (output.kind === 'timer') timers.add(output.timer)
      if (output.kind === 'untimer') timers.delete(output.timer)
      if (output.kind === 'follow') follows.add(output.follow)
      if (output.kind === 'unfollow') follows.delete(output.follow)
      if (output.kind === 'launch')
        later(
          () =>
            output.fn(output.input, {
              signal: { aborted: false },
              progress: (update) => step({ kind: 'progress', work: output.work, updates: [update], at: 0 }),
              ask: () => Promise.resolve({ ok: false, failure: { kind: 'unavailable', message: 'nothing answers' } }),
            }),
          (value) => ({ kind: 'settled', work: output.work, outcome: { ok: true, value }, at: 0 }),
          (error) => ({ kind: 'settled', work: output.work, outcome: failed(error), at: 0 }),
        )
      if (output.kind === 'acquire')
        later(
          () =>
            output.fn(output.input, {
              signal: { aborted: false },
              retiring: new AbortController().signal,
              report: () => {},
            }),
          () => ({ kind: 'acquired', hold: output.hold, outcome: { ok: true }, at: 0 }),
          (error) => ({ kind: 'acquired', hold: output.hold, outcome: failed(error), at: 0 }),
        )
    }
  }
  step({ kind: 'start', ref: 'g', state: def, at: 0 })
  return {
    send: (type: string) => step({ kind: 'event', to: 'g', event: { type }, at: 0 }),
    expire: () => {
      // The timers armed before this round: one an expired arms again waits for the next.
      for (const timer of Array.from(timers)) {
        timers.delete(timer)
        step({ kind: 'expired', timer, at: 0 })
      }
    },
    update: (rows: unknown) => {
      for (const follow of follows) step({ kind: 'view', follow, rows, at: 0 })
    },
    settled: async () => {
      while (flying.size > 0) await Promise.all(flying)
    },
    at: () => reference.read(config, 'g')?.at ?? '',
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
  }
}

/**
 * What the graph says of `g` in `source` (written after `HEAD`, but for the `///` directives it starts with, which are
 * only directives at the top of a file), and what the kernel does with it.
 */
const seen = async (source: string, reading: Reading = {}): Promise<Seen> => {
  const { beside = {}, tsconfig: config = () => tsconfig, g: which = -1 } = reading
  const { events = ['GO'], expire = false, pick, transpile = false, updates = 0 } = reading
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-spread-')))
  try {
    for (const [name, text] of Object.entries(beside)) writeFileSync(join(work, name), text)
    const file = join(work, 'states.ts')
    const directives = /^(?:\/\/\/.*\n)*/.exec(source)![0]
    const full = directives + HEAD + source.slice(directives.length)
    writeFileSync(file, full)
    const graph = analyseGraphs([file], { tsconfig: config(work) })
      .get(file)
      ?.at(which)
    ok(graph, 'g is read')
    let entry = file
    if (transpile) {
      const emitJs = (code: string): string =>
        ts.transpileModule(code, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
        }).outputText
      let entryCode = emitJs(full)
      for (const [name, text] of Object.entries(beside)) {
        if (!name.endsWith('.ts')) continue
        const jsName = `${name.slice(0, -3)}.mjs`
        writeFileSync(join(work, jsName), emitJs(text))
        entryCode = entryCode.replaceAll(`./${name}`, `./${jsName}`)
      }
      entry = join(work, 'states.mjs')
      writeFileSync(entry, entryCode)
    }
    let mod: Record<string, unknown>
    try {
      mod = (await import(pathToFileURL(entry).href)) as Record<string, unknown>
      // What a module does once it has run, such as importing itself, it says it has done by `ready`.
      await mod.ready
    } catch (refused) {
      return { graph, armed: false, at: '', mod: {}, refused }
    }
    const kernel = runOn(pick ? pick(mod) : (mod.g as G))
    await kernel.settled()
    for (let i = 0; i < updates; i++) {
      kernel.update(i)
      await kernel.settled()
    }
    const rounds = expire === true ? 1 : expire || 0
    for (let i = 0; i < rounds; i++) {
      kernel.expire()
      await kernel.settled()
    }
    for (const type of events) kernel.send(type)
    await kernel.settled()
    return { graph, armed: kernel.armed().includes('u'), at: kernel.at(), mod }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The kernel arms `u`, and the graph does not say that nothing does. */
const notDenied = ({ graph, armed }: Seen): void => {
  ok(armed, 'the kernel arms u')
  ok(!messages(graph).some((m) => m.startsWith('nothing arms u')), messages(graph).join('; '))
}

/**
 * What makes a table other than its type says (a suppressed type error, a cast, a getter that writes, a key whose type
 * says another) is outside what the reader is held to: it reads the table as written and typed, complete, and says
 * nothing arms `u`, which the kernel arms.
 */
const outsideTheContract = ({ graph, armed }: Seen): void => {
  ok(armed, 'the kernel arms u')
  saysNothingArms(graph)
}

/** The graph, read to the end, says that nothing arms `u`. */
const saysNothingArms = (graph: StateGraph): void => {
  strictEqual(graph.complete, true, messages(graph).join('; '))
  const found = messages(graph)
  ok(found.includes('nothing arms u') || found.includes('nothing arms u in a'), found.join('; '))
}

/** The kernel, having made and run `g`, does not arm `u`, and the graph, read to the end, says that nothing does. */
const read = ({ graph, armed, refused }: Seen): void => {
  strictEqual(refused, undefined, 'g is made')
  ok(!armed, 'the kernel does not arm u')
  saysNothingArms(graph)
}

/** What `notDenied` says, and the graph says it could not read the property `name` of `a`, so is not complete. */
const unreadAndNotDenied = (result: Seen, name: string): void => {
  notDenied(result)
  strictEqual(result.graph.complete, false)
  ok(
    messages(result.graph).some((m) => m.startsWith(`computed property ${name} in a could not be statically read`)),
    messages(result.graph).join('; '),
  )
}

/** What `read` says, of a state whose definition was written to after it was made, where the write threw. */
const readAndThrew = (result: Seen): void => {
  read(result)
  ok((result.mod.wrote as { threw: boolean }).threw, 'the write throws')
}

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
 * A tsconfig, as the one here, beside a `typescript` that counts the work it is asked for and throws past `budget`: each
 * node `forEachChild` is asked for, and each item of a list its checker hands back, as the exports of a module are. The
 * analyser loads the `typescript` of its tsconfig's directory, walks a file with it, and asks its checker.
 */
const walkedAtMost =
  (budget: number) =>
  (work: string): string => {
    const dir = join(work, 'node_modules', 'typescript')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'typescript', main: 'index.cjs' }))
    const real = JSON.stringify(join(root, 'node_modules', 'typescript-6', 'lib', 'typescript.js'))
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
    const config = { extends: tsconfig, compilerOptions: { typeRoots: [types] } }
    writeFileSync(join(work, 'tsconfig.json'), JSON.stringify(config))
    return join(work, 'tsconfig.json')
  }
/**
 * How many times over the analyser may walk each node of a file: once to read the states in it, once to find what
 * refers to what, and room beside. A reading that walks the file again for each spread, or lists what a module exports
 * again for each use of it, is far past it.
 */
const WALKS_PER_NODE = 10
/**
 * Longer than a reading that went down it one call deeper for each link could go without running out of stack, on the
 * thread the analyser reads on.
 */
const LONG = 20_000

await run([
  [
    'super in an entered of a spread source reaches no definition, and the table is read',
    async () => {
      const source = `const sub = { on: { GO: ${QUIET} }, entered() { (super.valueOf() as Tabled).on.GO = armsU } }\n`
      read(await seen(source + stateWith('{ ...sub }')))
    },
  ],
  [
    'super in an entered beside a spread cannot replace the table the spread brought',
    async () => {
      const a = `{ ...sub, entered() { (super.valueOf() as Tabled).on = { GO: armsU } } }`
      read(await seen(SUB + stateWith(a)))
    },
  ],
  [
    'a const of a script is a global, which a module that never declared it changes before the state is made',
    async () => {
      // What a page does with a `<script>` before the module: its `const` is a binding of the global scope.
      runInThisContext('const scriptTable = { on: { GO: () => {} } }')
      const beside = { 'globals.ts': `const scriptTable = { on: { GO: (_e: unknown, _s: unknown): void => {} } }\n` }
      const source = `/// <reference path="./globals.ts" />\nscriptTable.on.GO = armsU\n${stateWith('{ ...scriptTable }')}`
      notDenied(await seen(source, { beside }))
    },
  ],
  [
    'a table written through a property typed never is outside the contract, and is read as typed',
    async () => {
      const source = `// @ts-expect-error the annotation says on is never
const sub: { on: never } = { on: { GO: ${QUIET} } }
const leaked = sub.on
;(leaked as unknown as On).GO = armsU
`
      outsideTheContract(await seen(source + stateWith('{ ...sub }')))
    },
  ],
  [
    'a table chosen by a condition leaves through the branch it is in',
    async () => {
      const source = `const leaked = true ? sub.on : undefined\n;(leaked as On).GO = armsU\n`
      notDenied(await seen(SUB + source + stateWith('{ ...sub }')))
    },
  ],
  [
    'a table on either side of a logical operator is its result, and leaves with it',
    async () => {
      const source = `const leaked = sub.on || undefined\n;(leaked as On).GO = armsU\n`
      notDenied(await seen(SUB + source + stateWith('{ ...sub }')))
    },
  ],
  [
    'a table on the right of a comma is its result, and leaves with it',
    async () => {
      const source = `const leaked = (0, sub.on)\n;(leaked as On).GO = armsU\n`
      notDenied(await seen(SUB + source + stateWith('{ ...sub }')))
    },
  ],
  [
    'the computed name of a method written inside a table builder sees the definition as written, and a write through it changes the table',
    async () => {
      const made = `const made = { [(((this as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU), 'k')]() {} }`
      const top = `\n  holds(_hold) {\n    ${made}\n    void made\n    return {}\n  },`
      notDenied(await seen(SUB + stateWith('{ ...sub }', { top })))
    },
  ],
  [
    'the computed name of a class field written inside a table builder sees the definition as written, and a write through it changes the table',
    async () => {
      const field = `[(((this as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU), 'k')] = 1`
      // TypeScript refuses `this` in a computed name; JavaScript runs it, with the this of the code around the class.
      const top = `\n  holds(_hold) {\n    class Made {\n      // @ts-expect-error this in a computed name\n      ${field}\n    }\n    void Made\n    return {}\n  },`
      notDenied(await seen(SUB + stateWith('{ ...sub }', { top })))
    },
  ],
  [
    'an entered that changes its own definition through this, with no spread, throws, and the table is read',
    async () => {
      read(await seen(stateWith(`{ on: { GO: ${QUIET} }, entered() { (this as unknown as Tabled).on.GO = armsU } }`)))
    },
  ],
  [
    'a run builder that changes its own definition through this changes the table, being called before it is frozen',
    async () => {
      const a = `{ on: { GO: ${QUIET} }, run(run) {\n    ;(this as unknown as Tabled).on.GO = armsU\n    return run({ work: async () => {} })\n  } }`
      notDenied(await seen(stateWith(a)))
    },
  ],
  [
    'a getter of a spread source runs as it is spread, and what it returns is the table the state has',
    async () => {
      notDenied(await seen(`const sub = { get on() { return { GO: armsU } } }\n${stateWith('{ ...sub }')}`))
    },
  ],
  [
    'an entered of the definition a state is made with cannot change the tables of the states in it',
    async () => {
      const entered = `\n  entered() { (this as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU },`
      read(await seen(stateWith(`{ on: { GO: ${QUIET} } }`, { top: entered })))
    },
  ],
  [
    'a table builder written as a method is called on its definition as written, so a write through this changes the table',
    async () => {
      const top = `\n  holds(_hold) {\n    ;(this as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU\n    return {}\n  },`
      notDenied(await seen(stateWith(`{ on: { GO: ${QUIET} } }`, { top })))
    },
  ],
  [
    'a definition frozen by hand is frozen deeply as the state is made, so an entered writing its table throws',
    async () => {
      const a = `Object.freeze({ on: { GO: ${QUIET} }, entered() { (this as unknown as Tabled).on.GO = armsU } })`
      read(await seen(stateWith(a)))
    },
  ],
  [
    'an entered a spread brings cannot change the table written beside it',
    async () => {
      const source = `const listens = { entered() { (this as unknown as Tabled).on.GO = armsU } }\n`
      read(await seen(source + stateWith(`{ on: { GO: ${QUIET} }, ...listens }`)))
    },
  ],
  [
    'an entered a call makes sees no definition, and the table it shares is read',
    async () => {
      const made = `const made = () =>\n  function (this: unknown) {\n    ;(this as Tabled).on.GO = armsInA\n  }`
      const { graph, armed } = await seen(twoSharing(`${V}, entered: made()`, made), MOVE_THEN_GO)
      ok(!armed, 'the kernel does not arm u')
      ok(messages(graph).includes('nothing arms u in a'), messages(graph).join('; '))
    },
  ],
  [
    'an entered method of one state cannot change the table it shares with another',
    async () => {
      const b = `${V}, entered() { (this as unknown as Tabled).on.GO = armsInA }`
      read(await seen(twoSharing(b), MOVE_THEN_GO))
    },
  ],
  [
    'a table builder of one state, not an arrow, changes the table it shares, being called before it is frozen',
    async () => {
      const b = `holds: function (this: unknown, _hold: unknown) { (this as Tabled).on.GO = armsInA; return {} }`
      notDenied(await seen(twoSharing(b), MOVE_THEN_GO))
    },
  ],
  [
    'a table builder one state is given down a chain of spreads too long to follow changes the table it shares',
    async () => {
      const chain = Array.from({ length: 70 }, (_, i) => `const d${i + 1} = { ...d${i} }`).join('\n')
      const holds = `holds(this: unknown, _hold: unknown) {
    ;(this as Tabled).on.GO = armsInA
    return {}
  }`
      const before = `const d0 = { ${holds} }\n${chain}`
      notDenied(await seen(twoSharing('...d70', before), MOVE_THEN_GO))
    },
  ],
  [
    'the args a child is started with see the entry it is declared by, frozen, so a write through it throws',
    async () => {
      const write = `try {\n      ;(this as unknown as Tabled).on.GO = armsU\n    } catch {\n      wrote.threw = true\n    }`
      const entry = `{ ...sub, state: child, args(this: unknown) {\n    ${write}\n    return {}\n  } }`
      const { armed, mod } = await seen(CHILD + startingWith(entry))
      ok(!armed, 'the kernel does not arm u')
      ok((mod.wrote as { threw: boolean }).threw, 'the write throws')
    },
  ],
  [
    'an entry a child is started from, whose args does not see it, leaves the table read',
    async () => {
      read(await seen(CHILD + startingWith(`{ state: child, args: () => ({}) }`)))
    },
  ],
  [
    'a table spread frozen is read',
    async () => {
      read(await seen(SUB + stateWith('{ ...Object.freeze(sub) }')))
    },
  ],
  [
    'a timer whose expired a spread not read may replace is not read as the expired written',
    async () => {
      const replaced = `let replace: { expired?: () => { at: 'b' } } = { expired: () => ({ at: 'b' }) }\nreplace = { ...replace }\n`
      const top = `entered: ({ arm }) => {\n    arm('t')\n  },`
      const arms = `arms: { t: { after: 5, expired: () => {}, ...replace }, u: { after: 5, expired: () => {} } },`
      const source = `type Timed = { states: { a: {}; b: {} } }\n${replaced}
export const g = state<Timed, { type: 'GO' }>()({
  initial: 'a',
  ${top}
  ${arms}
  states: { a: {}, b: {} },
})
`
      const { graph, at } = await seen(source, { expire: true, events: [] })
      strictEqual(at, 'b', 'the expired that runs goes to b')
      const expired = 't (expired)'
      ok(
        graph.unknown.some((u) => u.on === expired) || graph.moves.some((m) => m.on === expired && m.to.includes('b')),
        JSON.stringify({ moves: graph.moves, unknown: graph.unknown }),
      )
    },
  ],
  [
    'a spread source changed before the state is made is not read as written',
    async () => {
      notDenied(await seen(`${SUB}sub.on.GO = armsU\n${stateWith('{ ...sub }')}`))
    },
  ],
  [
    'a direct eval after a factory does not reach what the factory keeps',
    async () => {
      const source = `const make = () => {
  ${SUB}  return state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: { ...sub } } })
}
export const g = make()
export const evaluate = (code: string): unknown => eval(code)
`
      read(await seen(source))
    },
  ],
  [
    'an entered that does not see its definition leaves the table read',
    async () => {
      read(await seen(stateWith(`{ on: { GO: ${QUIET} }, entered: () => {} }`)))
    },
  ],
  [
    'an entered method whose this is its own inner function leaves the table read',
    async () => {
      const entered = `entered() {\n    const inner = function (this: unknown) {\n      void this\n    }\n    void inner\n  }`
      read(await seen(stateWith(`{ on: { GO: ${QUIET} }, ${entered} }`)))
    },
  ],
  [
    'a spread source changed under another name, read after that name, is not read as written',
    async () => {
      notDenied(await seen(ALIASED + ALIAS_STATE + stateWith(`{ on: { GO: ${QUIET} }, ...good }`)))
    },
  ],
  [
    'a spread source changed under another name, read before that name, is not read as written',
    async () => {
      notDenied(await seen(ALIASED + stateWith(`{ on: { GO: ${QUIET} }, ...good }`) + ALIAS_STATE, { g: 0 }))
    },
  ],
  [
    'a table shared down a long chain of spreads and changed at its far end is not read, and the reading ends',
    async () => {
      const chain = Array.from({ length: LONG }, (_, i) => `const a${i + 1} = { ...a${i} }`).join('\n')
      const source = `const a0 = { on: { GO: ${QUIET} } }\n${chain}\na${LONG}.on.GO = armsU\n`
      const result = await seen(source + stateWith('{ ...a0 }'))
      notDenied(result)
      strictEqual(result.graph.complete, false)
    },
  ],
  [
    'a table shared down a long chain of typed spreads, read from its far end and changed at its near one, is not read',
    async () => {
      // Each `const` says its type, so TypeScript reads the chain one link at a time, and the analyser is what goes
      // down it: as far as the spread source's nested values are followed.
      const typed = `type Typed = { on: { GO: (e: { type: 'GO' }, s: Sc) => void } }\n`
      const chain = Array.from({ length: LONG }, (_, i) => `const a${i + 1}: Typed = { ...a${i} }`).join('\n')
      const source = `${typed}const a0: Typed = { on: { GO: ${QUIET} } }\n${chain}\na0.on.GO = armsU\n`
      notDenied(await seen(source + stateWith(`{ ...a${LONG} }`)))
    },
  ],
  [
    'a long chain of typed frozen spreads, each exported, is read to an answer',
    async () => {
      // A frozen link is more calls deep than another, and TypeScript reads an exported one slowly: a quarter is enough.
      const typed = `type Typed = { readonly on: { readonly GO: (e: { type: 'GO' }, s: Sc) => void } }\n`
      const chain = Array.from(
        { length: LONG / 4 },
        (_, i) => `export const a${i + 1}: Typed = Object.freeze({ ...a${i} })`,
      )
      const first = `export const a0: Typed = Object.freeze({ on: Object.freeze({ GO: ${QUIET} }) })\n`
      const { armed } = await seen(`${typed}${first}${chain.join('\n')}\n${stateWith(`{ ...a${LONG / 4} }`)}`)
      ok(!armed, 'the kernel does not arm u')
    },
  ],
  [
    'a table builder named down a long chain of typed names, which writes its definition through this, changes the table',
    async () => {
      const typed = `function f0(this: { states: { a: Tabled } }, _hold: unknown): object {
  this.states.a.on.GO = armsU
  return {}
}
type Holds = typeof f0
`
      const chain = Array.from({ length: LONG }, (_, i) => `const f${i + 1}: Holds = f${i}`).join('\n')
      const top = `\n  holds: f${LONG} as never,`
      notDenied(await seen(`${typed}${chain}\n${stateWith(`{ on: { GO: ${QUIET} } }`, { top })}`))
    },
  ],
  [
    'a state of many spreads is read in work that grows with the file',
    async () => {
      const spreads = Array.from({ length: 160 }, (_, i) => i)
      const consts = spreads.map((i) => `const s${i} = { on: { GO: ${QUIET} } }\n`).join('')
      const source = consts + stateWith(`{ ${spreads.map((i) => `...s${i}`).join(', ')} }`)
      read(await seen(source, { tsconfig: walkedAtMost(WALKS_PER_NODE * nodesIn(HEAD + source)) }))
    },
  ],
  [
    'a spread at the end of a chain of spreads is read in work that grows with the file',
    async () => {
      const chain = Array.from({ length: 60 }, (_, i) => `const a${i + 1} = { ...a${i} }`).join('\n')
      const source = `const a0 = { on: { GO: ${QUIET} } }\n${chain}\n${stateWith('{ ...a60 }')}`
      read(await seen(source, { tsconfig: walkedAtMost(WALKS_PER_NODE * nodesIn(HEAD + source)) }))
    },
  ],
  [
    'a spread source mutated inside an IIFE passed to eval is not read as written',
    async () => {
      const source = `let built: unknown
eval(
  (() => {
    ${SUB}    sub.on.GO = armsU
    built = state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: { ...sub } } })
    return ''
  })(),
)
export const g = built
`
      const result = await seen(source)
      notDenied(result)
      strictEqual(result.graph.complete, false)
    },
  ],
  [
    'a parenthesized self-import writing g throws, and the table is read',
    async () => {
      const source = `import * as self from './states.ts'
${SUB}${stateWith('{ ...sub }')}${armedThrough('(self).g')}
`
      readAndThrew(await seen(source))
    },
  ],
  [
    'an aliased self-import writing g throws, and the table is read',
    async () => {
      const source = `import * as self from './states.ts'
${SUB}${stateWith('{ ...sub }')}const alias = self
${armedThrough('alias.g')}
`
      readAndThrew(await seen(source))
    },
  ],
  [
    'a destructured self-import writing g throws, and the table is read',
    async () => {
      const source = `import * as self from './states.ts'
${SUB}${stateWith('{ ...sub }')}const { g: h } = self
${armedThrough('h')}
`
      readAndThrew(await seen(source))
    },
  ],
  [
    'a parenthesized namespace writing N.g throws, and the table is read',
    async () => {
      const source = `${SUB}export namespace N {
  ${IN_NAMESPACE}
}
${armedThrough('(N).g')}
`
      readAndThrew(await seen(source, { transpile: true, pick: (m) => (m.N as { g: G }).g }))
    },
  ],
  [
    'an aliased namespace writing m.g throws, and the table is read',
    async () => {
      const source = `${SUB}export namespace N {
  ${IN_NAMESPACE}
}
const m = N
${armedThrough('m.g')}
`
      readAndThrew(await seen(source, { transpile: true, pick: (m) => (m.N as { g: G }).g }))
    },
  ],
  [
    'a namespace in a namespace, named under another name, reaches the definitions in it',
    async () => {
      const source = `${SUB}export namespace N {
  export namespace M {
    ${IN_NAMESPACE}
  }
}
const m = N.M
${armedThrough('m.g')}
`
      readAndThrew(await seen(source, { transpile: true, pick: (m) => (m.N as { M: { g: G } }).M.g }))
    },
  ],
  [
    'a namespace under another name reaches the definitions of the namespaces in it',
    async () => {
      const source = `${SUB}export namespace N {
  export namespace M {
    ${IN_NAMESPACE}
  }
}
const m = N
${armedThrough('m.M.g')}
`
      readAndThrew(await seen(source, { transpile: true, pick: (m) => (m.N as { M: { g: G } }).M.g }))
    },
  ],
  [
    'the rest of a self-import destructured holds every export',
    async () => {
      const source = `import * as self from './states.ts'
${SUB}${stateWith('{ ...sub }')}const { ...rest } = self
${armedThrough('rest.g')}
`
      readAndThrew(await seen(source))
    },
  ],
  [
    'a module that imports itself as it runs reaches the definitions it exports',
    async () => {
      const source = `${SUB}${stateWith('{ ...sub }')}export const ready = import('./states.ts').then((m) => {
  ${armedThrough('m.g')}
})
`
      readAndThrew(await seen(source))
    },
  ],
  [
    'a module imported by a name not written may be the module itself',
    async () => {
      const source = `${SUB}${stateWith('{ ...sub }')}const here: string = import.meta.url
export const ready = import(here).then((m: { g: unknown }) => {
  ${armedThrough('m.g')}
})
`
      readAndThrew(await seen(source))
    },
  ],
  [
    'a module imported as it runs, which is another module, does not hold what this one exports',
    async () => {
      const source = `${SUB}${stateWith('{ ...sub }')}export const ready = import('./other.ts')\n`
      read(await seen(source, { beside: { 'other.ts': 'export const other = 1\n' } }))
    },
  ],
  [
    'a namespace in a namespace, destructured from it, reaches the definitions in it',
    async () => {
      const source = `${SUB}export namespace N {
  export namespace M {
    ${IN_NAMESPACE}
  }
}
const { M } = N
${armedThrough('M.g')}
`
      readAndThrew(await seen(source, { transpile: true, pick: (m) => (m.N as { M: { g: G } }).M.g }))
    },
  ],
  [
    'a module that exports itself, used as a value, is read to an end',
    async () => {
      const source = `export * as again from './states.ts'
import * as self from './states.ts'
${SUB}${stateWith('{ ...sub }')}void [self]
`
      read(await seen(source))
    },
  ],
  [
    'a self-import of the state a module exports by default reaches its definition',
    async () => {
      const source = `import * as self from './states.ts'
${SUB}export default state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: { ...sub } } })
${armedThrough('self.default')}
`
      readAndThrew(await seen(source, { pick: (m) => m.default as G }))
    },
  ],
  [
    'a default import of the module itself is the state it exports by default',
    async () => {
      const source = `import made from './states.ts'
${SUB}export default state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: { ...sub } } })
${armedThrough('made')}
`
      readAndThrew(await seen(source, { pick: (m) => m.default as G }))
    },
  ],
  [
    'a state a module exports by default, which nothing else names, is read',
    async () => {
      const source = `${SUB}export default state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: { ...sub } } })\n`
      read(await seen(source, { pick: (m) => m.default as G }))
    },
  ],
  [
    'a table written through a key whose type says another is outside the contract, and is read as typed',
    async () => {
      const source = `const sub = { on: { GO: ${QUIET} }, n: 1 }
${lyingKey('on', 'n')}const leaked: unknown = sub[keys.k]
;(leaked as On).GO = armsU
`
      outsideTheContract(await seen(source + stateWith('{ ...sub }')))
    },
  ],
  [
    'a table read by a key written as a literal, of a property that is a number, is read',
    async () => {
      const source = `const sub = { on: { GO: ${QUIET} }, n: 1 }\nconst count: number = sub['n']\nvoid count\n`
      read(await seen(source + stateWith('{ ...sub }')))
    },
  ],
  [
    'a method under a computed name not read from a literal is not read, and the table builder it is changes the table',
    async () => {
      const a = `{ on: { GO: ${QUIET} }, [keys.k](this: Tabled) { this.on.GO = armsU } }`
      unreadAndNotDenied(await seen(lyingKey('holds') + stateWith(a)), '[keys.k]')
    },
  ],
  [
    'a method under the name a namespace const then holds is not read, and the table builder it is changes the table',
    async () => {
      const a = `{ on: { GO: ${QUIET} }, [k](this: Tabled) { this.on.GO = armsU } }`
      const source = `export namespace N {
  export const k = 'other'
}
const wider: { k: string } = N
wider.k = 'holds'
export namespace N {
  export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: ${a} } })
}
`
      unreadAndNotDenied(await seen(source, { transpile: true, pick: (m) => (m.N as { g: G }).g }), '[k]')
    },
  ],
  [
    'an entered under a computed name written as a const of its name is read',
    async () => {
      const source = `const LISTEN = 'entered' as const\n${stateWith(`{ on: { GO: ${QUIET} }, [LISTEN]: () => {} }`)}`
      read(await seen(source))
    },
  ],
  [
    'a follows updated cannot replace itself through this, its entry being frozen',
    async () => {
      const source = `${OPTIONS_NET}export const g = defineNet<Heard>().state<Shape>()({
  initial: 'a',
  ${ARMS}
  follows: (follow) => ({
    docs: follow({
      feature: 'docs',
      view: 'all',
      updated(this: { updated: unknown }) {
        this.updated = (_rows: unknown, { arm }: Arming) => {
          arm('u')
        }
      },
    }),
  }),
  states: { a: {} },
})
`
      read(await seen(source, { updates: 2, events: [] }))
    },
  ],
  [
    'a load progress cannot replace itself through this, its entry being frozen',
    async () => {
      const source = `${OPTIONS_NET}export const g = state<Shape>()({
  initial: 'a',
  ${ARMS}
  loads: (load) => ({
    x: load({
      work: async (_input: undefined, { progress }: { progress: (update: number) => void }) => {
        progress(1)
        await Promise.resolve()
        progress(2)
      },
      done: () => {},
      progress(this: { progress: unknown }) {
        this.progress = (_update: unknown, { arm }: Arming) => {
          arm('u')
        }
      },
    }),
  }),
  states: { a: {} },
})
`
      read(await seen(source, { events: [] }))
    },
  ],
  [
    'a namespace used as a value again and again is read in work that grows with the file',
    async () => {
      const many = Array.from({ length: 300 }, (_, i) => i)
      const exported = many.map((i) => `export const x${i} = ${i}\n`).join('')
      const uses = many.map(() => 'void [self]\n').join('')
      const source = `import * as self from './states.ts'\n${exported}${uses}${SUB}${stateWith('{ ...sub }')}`
      read(await seen(source, { tsconfig: walkedAtMost(WALKS_PER_NODE * nodesIn(HEAD + source)) }))
    },
  ],
  [
    'a state built through a let builder whose table builder writes this changes the table as it is built',
    async () => {
      const source = `let b = state<Shape, { type: 'GO' }>()
export const g = b({
  initial: 'a',
  ${ARMS}
  states: { a: { on: { GO: ${QUIET} }, loads(this: unknown) {
        ;(this as Tabled).on.GO = armsU
        return {}
      }, } },
})
`
      notDenied(await seen(source))
    },
  ],
  [
    'a state built through a helper builder whose table builder writes this changes the table as it is built',
    async () => {
      const source = `const mk = () => state<Shape, { type: 'GO' }>()
export const g = mk()({
  initial: 'a',
  ${ARMS}
  states: { a: { on: { GO: ${QUIET} }, loads(this: unknown) {
        ;(this as Tabled).on.GO = armsU
        return {}
      }, } },
})
`
      notDenied(await seen(source))
    },
  ],
  [
    'a timer whose expired writes its own entry through this throws, and expired is read as written',
    async () => {
      const source = `type Timed = { arms: { t: 'single' }; states: { a: {}; b: {} } }
export const g = state<Timed, { type: 'GO' }>()({
  initial: 'a',
  entered: ({ arm }) => {
    arm('t')
  },
  arms: ({ single }) => ({
    t: single({
      after: 5,
      expired(this: unknown, { arm }) {
        ;(this as { expired: () => { at: 'b' } }).expired = () => ({ at: 'b' })
        arm('t')
      },
    }),
  }),
  states: { a: {}, b: {} },
})
`
      const { graph, at } = await seen(source, { expire: 2, events: [] })
      strictEqual(at, 'a', 'the write to the frozen entry throws, and nothing moves')
      strictEqual(graph.complete, true, messages(graph).join('; '))
      ok(messages(graph).includes('b is never entered'), messages(graph).join('; '))
    },
  ],
  [
    'a load whose args writes its own entry through this cannot change done, which is read as written',
    async () => {
      const source = `type Loaded = { states: { a: {}; b: {} } }
export const g = state<Loaded>()({
  initial: 'a',
  states: {
    a: {
      loads: (load) => ({
        fetch: load({
          args(this: unknown) {
            ;(this as { done: () => { at: 'b' } }).done = () => ({ at: 'b' })
            return {}
          },
          work: async () => 'pong',
          done: () => {},
        }),
      }),
    },
    b: {},
  },
})
`
      const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-spread-')))
      try {
        const file = join(work, 'states.ts')
        writeFileSync(file, HEAD + source)
        const graph = analyseGraphs([file], { tsconfig }).get(file)?.at(-1)
        ok(graph, 'g is read')
        // `args` sees its entry frozen, so what it writes there throws and `done` is as written.
        strictEqual(graph.complete, true, messages(graph).join('; '))
        ok(messages(graph).includes('b is never entered'), messages(graph).join('; '))
      } finally {
        rmSync(work, { recursive: true, force: true })
      }
    },
  ],
  [
    'an entered chosen down a diamond ternary DAG is read in linear time',
    async () => {
      const depth = 35
      const dag = Array.from({ length: depth }, (_, i) => `const f${i + 1} = cond ? f${i} : f${i}`).join('\n')
      const before = `const cond = true\nconst f0 = (): undefined => undefined\n${dag}`
      const { graph, armed } = await seen(twoSharing(`${V}, entered: f${depth}`, before), MOVE_THEN_GO)
      ok(!armed, 'the kernel does not arm u')
      ok(messages(graph).includes('nothing arms u in a'), messages(graph).join('; '))
    },
  ],
  [
    'an entered that writes its own table through g, with no spread, throws, and the table is read as written',
    async () => {
      const top = `\n  entered: () => {\n    ${armedThrough('g')}\n  },`
      readAndThrew(await seen(stateWith(`{ on: { GO: ${QUIET} } }`, { top })))
    },
  ],
  [
    'a write to g after g is made, with no spread, throws, and the table is read as written',
    async () => {
      readAndThrew(await seen(`${stateWith(`{ on: { GO: ${QUIET} } }`)}${armedThrough('g')}\n`))
    },
  ],
  [
    'a table builder read through a getter that writes its definition changes the table as the state is built',
    async () => {
      const top = `\n  get loads() {\n    ;(this as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU\n    return () => ({})\n  },`
      notDenied(await seen(stateWith(`{ on: { GO: ${QUIET} } }`, { top })))
    },
  ],
  [
    'a table builder method a spread brings changes the table it shares, being called before it is frozen',
    async () => {
      const holds = `holds(this: unknown, _hold: unknown) {
    ;(this as Tabled).on.GO = armsInA
    return {}
  }`
      notDenied(await seen(twoSharing('...builds', `const builds = { ${holds} }`), MOVE_THEN_GO))
    },
  ],
  [
    'a getter that writes a shared table as one state is built is outside the contract, and is read as typed',
    async () => {
      const getter = `get extra() {\n      ;(this as unknown as Tabled).on.GO = armsU\n      return 1\n    }`
      const first = `export const first = state<{ states: { a: {} } }>()({ initial: 'a', states: { a: { ...sub, ${getter} } } })\n`
      outsideTheContract(await seen(SUB + first + stateWith('{ ...sub }')))
    },
  ],
  [
    'a getter a spread source holds below itself runs as it is built, and changes the table it shares',
    async () => {
      const getter = `get z() {\n      const { on } = (this as { a: Tabled }).a\n      if (!Object.isFrozen(on)) on.GO = armsU\n      return {}\n    }`
      const source = `const sub = { states: { ${getter}, a: { on: { GO: ${QUIET} } } } }
export const g = state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} ...sub })
`
      notDenied(await seen(source))
    },
  ],
  [
    'a getter under a lying key that writes a shared table is outside the contract, and is read as typed',
    async () => {
      const getter = `get extra() {\n      ;(this as unknown as Tabled).on.GO = armsU\n      return 1\n    }`
      const first = `export const first = state<{ states: { a: {} } }>()({ initial: 'a', [keys.k]: { a: { ...sub, ${getter} } } })\n`
      outsideTheContract(await seen(SUB + lyingKey('states') + first + stateWith('{ ...sub }')))
    },
  ],
  [
    'a starts builder runs as the state is built, before its definition is frozen, so a write through this changes the table',
    async () => {
      const source = `${CHILD}export const g = state<Shape, { type: 'GO' }>()({
  initial: 'a',
  ${ARMS}
  starts(start) {
    try {
      ;(this as unknown as { states: { a: Tabled } }).states.a.on.GO = armsU
    } catch {
      wrote.threw = true
    }
    return { kid: start({ state: child }) }
  },
  states: { a: { on: { GO: ${QUIET} } } },
})
`
      const result = await seen(source)
      notDenied(result)
      ok(!(result.mod.wrote as { threw: boolean }).threw, 'the write is made')
    },
  ],
  [
    'a namespace-exported const holding defineNet or its destructured state or bare state is mutable and not trusted as read-only',
    async () => {
      for (const nsBody of [
        `export namespace NS {
  export const net = defineNet<{ here: {}; peers: {}; views: {} }>()
}
;(NS as unknown as { net: { state: () => (d: { states: { a: Tabled } }) => unknown } }).net = {
  state: () => (d) => { d.states.a.on.GO = armsU; return d },
}
export namespace NS {
  export const mut = net.state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
        `export namespace NS {
  export const { state: s } = defineNet<{ here: {}; peers: {}; views: {} }>()
}
;(NS as unknown as { s: () => (d: { states: { a: Tabled } }) => unknown }).s = () => (d) => {
  d.states.a.on.GO = armsU
  return d
}
export namespace NS {
  export const mut = s<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
        `export namespace NS {
  export const s = state
}
;(NS as unknown as { s: () => (d: { states: { a: Tabled } }) => unknown }).s = () => (d) => {
  d.states.a.on.GO = armsU
  return d
}
export namespace NS {
  export const mut = s<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
      ]) {
        const source = `${SUB}${nsBody}\n${stateWith('{ ...sub }')}`
        notDenied(await seen(source, { transpile: true }))
      }
    },
  ],
  [
    'a namespace export import holding defineNet, a DefinedNet, state, or the door module is mutable and not trusted as read-only',
    async () => {
      for (const nsBody of [
        `import * as doorMod from '${door}'
export namespace NS {
  export import dn = doorMod.defineNet
}
;(NS as unknown as { dn: () => { state: () => (d: { states: { a: Tabled } }) => unknown } }).dn = () => ({
  state: () => (d) => { d.states.a.on.GO = armsU; return d },
})
export namespace NS {
  export const mut = dn<{ here: {}; peers: {}; views: {} }>().state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
        `namespace Inner {
  export const net = defineNet<{ here: {}; peers: {}; views: {} }>()
}
export namespace NS {
  export import n = Inner.net
}
;(NS as unknown as { n: { state: () => (d: { states: { a: Tabled } }) => unknown } }).n = {
  state: () => (d) => { d.states.a.on.GO = armsU; return d },
}
export namespace NS {
  export const mut = n.state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
        `import * as doorMod from '${door}'
export namespace NS {
  export import s = doorMod.state
}
;(NS as unknown as { s: () => (d: { states: { a: Tabled } }) => unknown }).s = () => (d) => {
  d.states.a.on.GO = armsU
  return d
}
export namespace NS {
  export const mut = s<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
        `import * as doorMod from '${door}'
export namespace NS {
  export import d = doorMod
}
;(NS as unknown as { d: { state: () => (d: { states: { a: Tabled } }) => unknown } }).d = {
  state: () => (d) => { d.states.a.on.GO = armsU; return d },
}
export namespace NS {
  export const mut = d.state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
}`,
      ]) {
        const source = `${SUB}${nsBody}\n${stateWith('{ ...sub }')}`
        notDenied(await seen(source, { transpile: true }))
      }
    },
  ],
  [
    'a mutable receiver or qualified ImportEquals alias over a state builder or DefinedNet is not trusted as read-only',
    async () => {
      const helper = `import { state, defineNet } from '${door}'
export const s = state
export const dn = defineNet
export const net = defineNet<{ here: {}; peers: {}; views: {} }>()
export const { state: ds } = defineNet<{ here: {}; peers: {}; views: {} }>()
`
      // 1. Mutable `let` receiver holding a namespace import whose exports are const/BindingElement aliases, DefinedNet, or defineNet
      for (const prop of ['s', 'ds'] as const) {
        const source = `import * as helper from './helper.ts'
${SUB}let m = helper
m = {
  ...helper,
  ${prop}: () => (d: { states: { a: Tabled } }) => { d.states.a.on.GO = armsU; return d },
} as unknown as typeof helper
export const mut = m.${prop}<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
${stateWith('{ ...sub }')}`
        notDenied(await seen(source, { beside: { 'helper.ts': helper } }))
      }
      notDenied(
        await seen(
          `import * as helper from './helper.ts'
${SUB}let m = helper
m = {
  ...helper,
  net: { state: () => (d: { states: { a: Tabled } }) => { d.states.a.on.GO = armsU; return d } },
} as unknown as typeof helper
export const mut = m.net.state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
${stateWith('{ ...sub }')}`,
          { beside: { 'helper.ts': helper } },
        ),
      )
      notDenied(
        await seen(
          `import * as helper from './helper.ts'
${SUB}let m = helper
m = {
  ...helper,
  dn: () => ({ state: () => (d: { states: { a: Tabled } }) => { d.states.a.on.GO = armsU; return d } }),
} as unknown as typeof helper
export const mut = m.dn<{ here: {}; peers: {}; views: {} }>().state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)
${stateWith('{ ...sub }')}`,
          { beside: { 'helper.ts': helper } },
        ),
      )
      // 2. Qualified `import x = NS.d.prop` through a mutable namespace `export import`
      for (const nsBody of [
        `import * as doorMod from '${door}'
export namespace NS {
  export import d = doorMod
}
;(NS as unknown as { d: { state: () => (d: { states: { a: Tabled } }) => unknown } }).d = {
  state: () => (d) => { d.states.a.on.GO = armsU; return d },
}
import s = NS.d.state
export const mut = s<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)`,
        `import * as doorMod from '${door}'
export namespace NS {
  export import d = doorMod
}
;(NS as unknown as { d: { defineNet: () => { state: () => (d: { states: { a: Tabled } }) => unknown } } }).d = {
  defineNet: () => ({ state: () => (d) => { d.states.a.on.GO = armsU; return d } }),
}
import dn = NS.d.defineNet
export const mut = dn<{ here: {}; peers: {}; views: {} }>().state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)`,
        `import * as helper from './helper.ts'
export namespace NS {
  export import h = helper
}
;(NS as unknown as { h: { net: { state: () => (d: { states: { a: Tabled } }) => unknown } } }).h = {
  net: { state: () => (d) => { d.states.a.on.GO = armsU; return d } },
}
import n = NS.h.net
export const mut = n.state<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)`,
        `import * as nslib from './nslib.ts'
;(nslib.NS as unknown as { d: { state: () => (d: { states: { a: Tabled } }) => unknown } }).d = {
  state: () => (d) => { d.states.a.on.GO = armsU; return d },
}
import s = nslib.NS.d.state
export const mut = s<Shape, { type: 'GO' }>()({ initial: 'a', ${ARMS} states: { a: sub } } as never)`,
      ]) {
        const source = `${SUB}${nsBody}\n${stateWith('{ ...sub }')}`
        notDenied(
          await seen(source, {
            transpile: true,
            beside: {
              'helper.ts': helper,
              'nslib.ts': `import * as doorMod from '${door}'\nexport namespace NS {\n  export import d = doorMod\n}\n`,
            },
          }),
        )
      }
    },
  ],
])
