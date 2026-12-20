// What the graph tool reads off TypeScript's declared types, held where nothing lies: each source is read by the
// analyser and run by the kernel. Where TypeScript's static types are right at run time, the graph names where the
// kernel went or says it cannot read where it goes; it is never wrong. And where the types say enough, it reads it.
//
//   node --test checks/graph/graph-declared.test.mts
import { deepStrictEqual, ok, strictEqual } from 'node:assert'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import ts from 'typescript-6'
import type { Def } from '../../contract/index.ts'
import type { StateGraph } from '../../graph/index.ts'
import { analyseGraphs } from './analyser.mts'
import { run } from './cases.mts'
import { drive, messages, PRELUDE, ranUnder, root, tsconfig, typeErrorsIn, type RanUnder } from './graph-helpers.mts'

const SHAPE = `type S = { data: { n: number }; states: { a: {}; b: {}; c: {} } }\ntype Changes = { data: { n: number } }\n`
/** A state `s` that starts at `a` and goes where `handler` says on `GO`, with `before` written above it. */
const onGo = (handler: string, before = ''): string =>
  `${SHAPE}${before}\nexport const s = state<S, { type: 'GO' }>()({ data: { n: 0 }, initial: 'a', on: { GO: ${handler} }, states: { a: {}, b: {}, c: {} } })`
/** A state `s` that answers `GET`, whose answer is `answer`, as `handler` says. */
const onGet = (answer: string, handler: string, before = ''): string =>
  `${SHAPE}${before}\ntype A = { GET: { args: {}; answer: ${answer} } }\nexport const s = state<S, { type: 'GO' }, A>()({ data: { n: 0 }, initial: 'a', on: { GO: () => {} }, answers: { GET: ${handler} }, states: { a: {}, b: {}, c: {} } })`
/** A state `s` whose `initial` is `initial`. */
const startsAt = (initial: string, before = ''): string =>
  `${SHAPE}${before}\nexport const s = state<S>()({ data: { n: 0 }, initial: ${initial}, states: { a: {}, b: {}, c: {} } })`

const ARMS = `type S = { data: { n: number }; states: { a: {}; b: {}; c: {} } }\ntype Timer = 'keep' | 'drop'\n`
/** A state `name` that arms what `target` names on `GO`. */
const arming = (target: string, name = 's'): string =>
  `export const ${name} = state<S, { type: 'GO' }>()({ data: { n: 0 }, initial: 'a', arms: ({ single }) => ({ keep: single({ after: 1000, expired: () => {} }), drop: single({ after: 1000, expired: () => {} }) }), on: { GO: (_, { arm }) => { arm(${target}) } }, states: { a: {}, b: {}, c: {} } })`
/** The timers a graph says can be armed. */
const armed = (graph: StateGraph): string[] => graph.arms.map((each) => each.name)

/**
 * Where the kernel went on `on`, the graph names it or says it cannot read where `on` goes: it is not wrong. `GO` and
 * `GET (answering)` are read by their moves, `(start)` by the initial.
 */
const notWrong = ({ graph, went }: RanUnder, on: string): void => {
  ok(!went.startsWith('(refused'), went)
  if (on === '(start)') {
    const read = graph.initials['']
    ok(read === 'any' || read?.includes(went), `the graph starts at ${String(read)}, the kernel at ${went}`)
    return
  }
  const unknown = graph.unknown.some((each) => each.on === on)
  const to = graph.moves.filter((move) => move.on === on).flatMap((move) => move.to)
  ok(unknown || to.includes(went), `the graph reads ${on} → ${to.join(' | ') || 'nothing'}, the kernel went to ${went}`)
}
/** The graph is complete, and `on` goes to `to` and nowhere else. */
const readAs = (graph: StateGraph, on: string, to: readonly string[]): void => {
  strictEqual(graph.complete, true, messages(graph).join('; '))
  deepStrictEqual(
    graph.moves.filter((move) => move.on === on).flatMap((move) => [...move.to].sort()),
    [...to].sort(),
  )
}
/** `GO`, sent, goes to `went`, and the graph is not wrong about it. */
const goesNotWrong = async (source: string, went: string, strict = false, beside = {}): Promise<RanUnder> => {
  const ran = await ranUnder(source, { strict, beside })
  strictEqual(ran.went, went)
  notWrong(ran, 'GO')
  return ran
}
/** `GET`, asked, moves to `went`, and the graph is not wrong about it. */
const answersNotWrong = async (source: string, went: string): Promise<RanUnder> => {
  const ran = await ranUnder(source, { send: [], ask: 'GET' })
  strictEqual(ran.went, went)
  notWrong(ran, 'GET (answering)')
  return ran
}
/** The finding the graph gives of `on`. */
const findingOf = (graph: StateGraph, on: string): string =>
  messages(graph).find((m) => m.includes(` of ${on}`) || m.includes(` ${on}:`)) ?? messages(graph).join('; ')

/** `s` read, started, and its work done: where its work's `done` put it. */
const workDone = async (source: string): Promise<RanUnder> => {
  const work = mkdtempSync(join(tmpdir(), 'apack-graph-declared-'))
  try {
    const file = join(work, 'states.ts')
    writeFileSync(file, `${PRELUDE}${source}`)
    const graph = (analyseGraphs([file], { tsconfig }).get(file) ?? [])[0]!
    const mod = (await import(pathToFileURL(file).href)) as Record<string, Def>
    const kernel = drive()
    const launched = kernel.step({ kind: 'start', ref: 's', state: mod['s']! }).filter((each) => each.kind === 'launch')
    const started = kernel.at('s') ?? '(refused)'
    for (const each of launched) {
      const value: unknown = await each.fn(each.input, {
        signal: { aborted: false },
        progress: () => {},
        ask: () => Promise.reject(new Error('nothing is asked')),
      } as never)
      kernel.step({ kind: 'settled', work: each.work, outcome: { ok: true, value } })
    }
    return { graph, started, went: kernel.at('s') ?? '(stopped)', undeclared: [], failures: kernel.defects }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}
/** The kernel's own reading of each run: the graph of `s`, and where the kernel put it. */
const strictly = (source: string, beside: Record<string, string>): Promise<RanUnder> =>
  ranUnder(source, { strict: true, beside })

/** A value declared with a type no value was checked against, and the value it really is. */
const DECLARED = {
  'lib.d.ts': `export declare function next(): { at: 'b'; data: { n: number } }
export declare const moved: { at: 'b'; data: { n: number } }
export declare const first: 'b'
export declare const all: ReadonlyArray<{ at: 'b'; data: { n: number } }>
`,
  'lib.js': `export function next() { return { at: 'c', data: { n: 1 } } }
export const moved = { at: 'c', data: { n: 1 } }
export const first = 'c'
export const all = [{ at: 'c', data: { n: 1 } }]
`,
}
const IMPORTED = `import { next, moved, first, all } from './lib.js'\nvoid next; void moved; void first; void all\n`

/**
 * A tsconfig, as the one here, beside a `typescript` that counts what it is asked, and throws past `budget`: each
 * node whose children are walked, and each question put to the checker of a program it makes.
 */
const askedAtMost =
  (budget: number) =>
  (work: string): string => {
    const dir = join(work, 'node_modules', 'typescript')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'typescript', main: 'index.cjs' }))
    const real = JSON.stringify(createRequire(import.meta.url).resolve('typescript-6'))
    writeFileSync(
      join(dir, 'index.cjs'),
      `const real = require(${real})
let asked = 0
const ask = () => {
  if (++asked > ${budget}) throw new Error('asked more than ${budget} times')
}
const forEachChild = (...args) => {
  ask()
  return real.forEachChild(...args)
}
const counted = (checker) =>
  new Proxy(checker, {
    get: (target, key) => {
      const value = target[key]
      return typeof value === 'function' ? (...args) => (ask(), value.apply(target, args)) : value
    },
  })
const createProgram = (...args) => {
  const program = real.createProgram(...args)
  const checker = counted(program.getTypeChecker())
  program.getTypeChecker = () => checker
  return program
}
const mine = { forEachChild, createProgram }
module.exports = new Proxy(real, { get: (target, key) => (key in mine ? mine[key] : target[key]) })
`,
    )
    const types = join(root, 'node_modules', '@types')
    writeFileSync(
      join(work, 'tsconfig.json'),
      JSON.stringify({ extends: tsconfig, compilerOptions: { typeRoots: [types] } }),
    )
    return join(work, 'tsconfig.json')
  }
/** How many times over the analyser may ask of each node of a file. */
const ASKS_PER_NODE = 10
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
/** The graphs of a source, read strictly with what the analyser asks held to `ASKS_PER_NODE` of each of its nodes. */
const readInWork = (source: string): readonly StateGraph[] => {
  const work = mkdtempSync(join(tmpdir(), 'apack-graph-declared-'))
  try {
    const file = join(work, 'states.ts')
    const text = `${PRELUDE}${source}`
    writeFileSync(file, text)
    const counting = askedAtMost(ASKS_PER_NODE * nodesIn(text))(work)
    return analyseGraphs([file], { tsconfig: counting, strict: true }).get(file) ?? []
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

await run([
  [
    'a result typed void may be any value: the graph cannot say where it goes',
    async () => {
      await goesNotWrong(onGo(`() => f()`, `const f: () => void = () => ({ at: 'c' as const })`), 'c')
      await goesNotWrong(
        onGo(
          `() => port.notify()`,
          `interface Port { notify(): void }\nconst port: Port = { notify: () => ({ at: 'c' as const }) }`,
        ),
        'c',
      )
      const factory = `${SHAPE}const toC = () => ({ at: 'c' as const })
const make = (onGo: () => void) => state<S, { type: 'GO' }>()({ data: { n: 0 }, initial: 'a', on: { GO: () => onGo() }, states: { a: {}, b: {}, c: {} } })
export const s = make(toC)`
      await goesNotWrong(factory, 'c')
      const ran = await goesNotWrong(onGo(`() => f()`, `const f: () => void = () => ({ at: 'c' as const })`), 'c')
      ok(/f\(\) is void, which may be any value/.test(findingOf(ran.graph, 'GO')), findingOf(ran.graph, 'GO'))
    },
  ],
  [
    'a function written out that returns nothing is read by its code, whatever its type says',
    async () => {
      readAs((await ranUnder(onGo(`() => quiet()`, `function quiet(): void { void 0 }`))).graph, 'GO', [])
      readAs((await ranUnder(onGo(`() => quiet()`, `const quiet = () => { void 0 }`))).graph, 'GO', [])
      readAs((await ranUnder(onGo(`() => { quiet() }`, `declare const quiet: () => void`))).graph, 'GO', [])
    },
  ],
  [
    'an at typed void may be any value',
    async () => {
      await goesNotWrong(onGo(`() => ({ at: f() })`, `const f: () => void = () => 'c'`), 'c')
    },
  ],
  [
    'an optional at is not relied on: a value of a type that leaves at out may carry any',
    async () => {
      const held = `const full = { data: { n: 2 }, at: 'c' as const }\nconst some: Changes = full\n`
      await goesNotWrong(onGo(`() => held`, `${held}let held: { data: { n: number }; at?: 'b' } = some`), 'c')
      await goesNotWrong(onGo(`() => held`, `${held}let held: { data: { n: number }; at?: never } = some`), 'c')
      await goesNotWrong(
        onGo(`() => stays(full)`, `${held}const stays = (x: Changes): { data: { n: number }; at?: never } => x`),
        'c',
      )
      const ran = await goesNotWrong(
        onGo(`() => held`, `${held}let held: { data: { n: number }; at?: never } = some`),
        'c',
      )
      ok(/at: undefined where it stays/.test(findingOf(ran.graph, 'GO')), findingOf(ran.graph, 'GO'))
      ok(!/at\?: never/.test(findingOf(ran.graph, 'GO')), findingOf(ran.graph, 'GO'))
    },
  ],
  [
    'an at a type requires is read off it: undefined where it stays, a name where it goes',
    async () => {
      const stays = `let held: { data: { n: number }; at: undefined } = { data: { n: 1 }, at: undefined }`
      readAs((await ranUnder(onGo(`() => held`, stays))).graph, 'GO', [])
      readAs((await ranUnder(onGo(`() => held`, `let held: { at: 'b' } = { at: 'b' }`))).graph, 'GO', ['b'])
      readAs(
        (await ranUnder(onGo(`() => held`, `let held: Changes & { at: 'b' } = { data: { n: 1 }, at: 'b' }`))).graph,
        'GO',
        ['b'],
      )
    },
  ],
  [
    'an answer whose type may hold answered(...) may move: the graph names where or cannot say',
    async () => {
      await answersNotWrong(
        onGet(
          'Record<string, object>',
          `() => r`,
          `\nlet r: Record<string, object> = answered({}, { at: 'c' as const })`,
        ),
        'c',
      )
      await answersNotWrong(
        onGet('{ answer: string }', `() => r`, `\nlet r: { answer: string } = answered('x', { at: 'c' as const })`),
        'c',
      )
      await answersNotWrong(
        onGet(
          '{ next: { at: "c" } }',
          `() => r`,
          `\nlet r: { next: { at: 'c' } } = answered('x', { at: 'c' as const })`,
        ),
        'c',
      )
      const json = `\ntype Json = string | number | boolean | null | Json[] | { [k: string]: Json }\nlet r: Json = answered({ ok: true }, { at: 'c' as const })`
      await answersNotWrong(onGet('Json', `() => r`, json), 'c')
    },
  ],
  [
    'an answer that cannot be answered(...) moves nowhere, nor one written out as an object of its own',
    async () => {
      readAs(
        (await ranUnder(onGet('{ ok: boolean }', `() => r`, `\nlet r = { ok: true }`), { send: [] })).graph,
        'GET (answering)',
        [],
      )
      readAs((await ranUnder(onGet('string', `() => r`, `\nlet r = 'x'`), { send: [] })).graph, 'GET (answering)', [])
      const plain = onGet('{ answer: number; next: Changes }', `() => ({ answer: 1, next: { data: { n: 1 } } })`)
      const asked = await ranUnder(plain, { send: [], ask: 'GET' })
      strictEqual(asked.went, 'a')
      readAs(asked.graph, 'GET (answering)', [])
      readAs(
        (await ranUnder(onGet('number', `() => answered(1, { at: 'b' as const })`), { send: [] })).graph,
        'GET (answering)',
        ['b'],
      )
    },
  ],
  [
    'what Object.assign or a merge typed as an intersection makes may take its at from any source',
    async () => {
      const before = `const toB = { at: 'b' as const, data: { n: 1 } }
const full = { data: { n: 2 }, at: 'c' as const }
const plain: Changes = full
function merge<A extends object, B extends object>(a: A, b: B): A & B { return { ...a, ...b } }`
      await goesNotWrong(onGo(`() => Object.assign({}, toB, plain)`, before), 'c')
      await goesNotWrong(onGo(`() => merge(toB, plain)`, before), 'c')
      // Where every source's at is known, it is read.
      readAs((await ranUnder(onGo(`() => Object.assign({}, toB, { data: { n: 3 } })`, before))).graph, 'GO', ['b'])
    },
  ],
  [
    'a property a type does not declare may be anything: one read through in is not read as nothing',
    async () => {
      // What the kernel arms is drop, which u holds under target.
      const source = `${ARMS}const u: object = { target: 'drop' }\n${arming(`(('target' in u && u.target) || 'keep') as Timer`)}`
      const read = (await ranUnder(source, { send: [] })).graph
      ok(!read.complete || armed(read).includes('drop'), `the graph arms ${armed(read).join(', ')}`)
    },
  ],
  [
    'a property a template-literal index declares is read off it',
    async () => {
      const templ = `let t: { [k: \`go\${string}\`]: 'b' } = { goNow: 'b' }`
      const ran = await ranUnder(startsAt(`t.goNow!`, templ), { send: [] })
      strictEqual(ran.graph.complete, true, messages(ran.graph).join('; '))
      deepStrictEqual(ran.graph.initials[''], ['b'])
    },
  ],
  [
    'an initial given in shorthand is read as one given by name',
    async () => {
      const ran = await strictly(
        `${IMPORTED}${SHAPE}const initial = first\nexport const s = state<S>()({ data: { n: 0 }, initial, states: { a: {}, b: {}, c: {} } })`,
        DECLARED,
      )
      strictEqual(ran.went, 'c')
      notWrong(ran, '(start)')
    },
  ],
  [
    'an initial written out is read as written, whatever its type says, and a finding of one says its fix',
    async () => {
      const ran = await ranUnder(startsAt(`start`, `const start = ('b' as string) as 'a' | 'b' | 'c'`), { send: [] })
      strictEqual(ran.graph.complete, true, messages(ran.graph).join('; '))
      deepStrictEqual(ran.graph.initials[''], ['b'])
      const widened = await ranUnder(startsAt(`start`, `let start: string = 'b'`), { send: [] })
      deepStrictEqual(messages(widened.graph), [
        'could not statically read initial: start is string; annotate start with the state names, or add as const where it is given one',
      ])
    },
  ],
  [
    'what a value can only be is read: a guard of something falsy, an overloaded handler, a symbol key',
    async () => {
      const guard = `${SHAPE}export const s = state<S, { type: 'GO'; name: string }>()({ data: { n: 0 }, initial: 'a', on: { GO: (e) => ({ at: (e.name && 'b') || 'a' }) }, states: { a: {}, b: {}, c: {} } })`
      readAs((await ranUnder(guard, { send: [] })).graph, 'GO', ['a', 'b'])
      const overloaded = `function go(): { at: 'b' }\nfunction go(n?: number): { at: 'b' } { void n; return { at: 'b' } }`
      readAs((await ranUnder(onGo(`go`, overloaded))).graph, 'GO', ['b'])
      readAs((await ranUnder(onGo(`() => ({ [sym]: 1, at: 'b' as const })`, `const sym = Symbol('x')`))).graph, 'GO', [
        'b',
      ])
      readAs((await ranUnder(onGo(`() => ({ [n]: 1, at: 'b' as const })`, `const n: number = 3`))).graph, 'GO', ['b'])
    },
  ],
  [
    'what a comma gives is its right-hand side',
    async () => {
      const read = (await ranUnder(`${ARMS}let count = 0\n${arming(`(count++, 'keep')`)}`, { send: [] })).graph
      strictEqual(read.complete, true, messages(read).join('; '))
      deepStrictEqual(armed(read), ['keep'])
    },
  ],
  [
    'under strict, a value read off a type declared without a value is not relied on, whatever path it takes',
    async () => {
      const ways: ReadonlyArray<readonly [string, string]> = [
        [`() => { let r = next(); return r }`, ''],
        [`() => held`, `let held = moved`],
        [`() => pass()`, `const pass = (x = moved) => x`],
        [`() => { for (const r of all) return r; return { data: { n: 1 } } }`, ''],
        [`() => moved satisfies { at: 'b'; data: { n: number } }`, ''],
        [`() => checked()`, `function checked(): { at: 'b'; data: { n: number } } { return next() }`],
        [`() => moved as { at: 'b'; data: { n: number } }`, ''],
        [`() => box.k`, `const box = { k: moved }`],
        [`() => ({ ...pass(), data: { n: 2 } })`, `const pass = () => moved`],
      ]
      for (const [handler, before] of ways) {
        const ran = await strictly(`${IMPORTED}${onGo(handler, before)}`, DECLARED)
        strictEqual(ran.went, 'c', handler)
        notWrong(ran, 'GO')
        ok(
          ran.graph.unknown.some((each) => each.on === 'GO'),
          `${handler}: ${messages(ran.graph).join('; ')}`,
        )
      }
      const template = await strictly(`${IMPORTED}${startsAt('`${first}`')}`, DECLARED)
      strictEqual(template.went, 'c')
      deepStrictEqual(template.graph.initials[''], 'any')
    },
  ],
  [
    'under strict, a value made from what the program writes is read by its type, as without it',
    async () => {
      const before = `function make(): { at: 'b'; data: { n: number } } { return { at: 'b', data: { n: 1 } } }\nlet held = make()`
      readAs((await ranUnder(onGo(`() => held`, before), { strict: true })).graph, 'GO', ['b'])
      readAs((await ranUnder(onGo(`() => { let r = make(); return r }`, before), { strict: true })).graph, 'GO', ['b'])
    },
  ],
  [
    'under strict, a value is made from what is written where it is, and what the rest of the program keeps is not it',
    async () => {
      const clean = `type S = { data: { k: 'b' }; states: { a: {}; b: {} } }
export const s = state<S, { type: 'GO' }>()({ data: { k: 'b' }, initial: 'a', states: { a: { on: { GO: (_, { data }) => ({ at: data.k }) } }, b: {} } })`
      for (const elsewhere of [
        `export class Kept { #secret = process.env['TOKEN']; get(): string | undefined { return this.#secret } }`,
        `const cache: Record<string, string | undefined> = {}\nexport const load = (k: string): void => { cache[k] = process.env[k] }`,
        `export const named = { k: process.env['TOKEN'] }`,
      ]) {
        const ran = await strictly(`import './elsewhere.ts'\n${clean}`, { 'elsewhere.ts': elsewhere })
        strictEqual(ran.went, 'b', elsewhere)
        readAs(ran.graph, 'GO', ['b'])
      }
      // What is not followed (a class's field, what a property is written as elsewhere) is read by its type, and the
      // inspector says where the kernel went.
      for (const [handler, before] of [
        [`() => holder.r`, `class Holder { r = next() }\nconst holder = new Holder()`],
        [
          `() => late.r`,
          `const late: { r: { at: 'b'; data: { n: number } } } = { r: { at: 'b', data: { n: 1 } } }\nlate.r = moved`,
        ],
      ] as const) {
        const ran = await strictly(`${IMPORTED}${onGo(handler, before)}`, DECLARED)
        strictEqual(ran.went, 'c', handler)
        deepStrictEqual(ran.undeclared, ['a GO c'], handler)
      }
      // A getter's code is read beside its type, and either is refused where it is unchecked.
      const got = await strictly(`${IMPORTED}${onGo(`() => ({ get at(): 'b' { return first } })`)}`, DECLARED)
      notWrong(got, 'GO')
    },
  ],
  [
    'a const is what it is given only where nothing writes it after, however what it is given is made',
    async () => {
      const write = `const wide: { data: { n: number }; at?: string } = next; wide.at = 'c'`
      for (const given of [
        `{ data: { n: 1 } }`,
        `{ data: { n: 1 } } satisfies Changes`,
        `{ data: { n: 1 } } as Changes`,
        `Math.random() > 2 ? { data: { n: 1 } } : { data: { n: 2 } }`,
        `(Math.random() > 2 && { data: { n: 1 } }) || { data: { n: 2 } }`,
        `make()`,
      ]) {
        const before = `const make = (): Changes => ({ data: { n: 1 } })\nconst next: Changes = ${given}\nfunction moved(): Changes { ${write}; return next }`
        const source = onGo(`() => moved()`, before)
        deepStrictEqual(typeErrorsIn(source), [], given)
        await goesNotWrong(source, 'c')
        // Nothing writes it: it is read as it is given.
        const unwritten = onGo(`() => next`, before.slice(0, before.indexOf('function moved')))
        readAs((await ranUnder(unwritten)).graph, 'GO', [])
      }
    },
  ],
  [
    'a const put in what is frozen already, or under a symbol, is frozen by the kernel all the same, and read as written',
    async () => {
      const held = (box: string, put: string, read: string): string => `const K: unique symbol = Symbol()
type Nx = { data: { sub: null } }
const next = { data: { sub: null } }
type Box = ${box}
type S = { data: { sub: Box | null }; states: { a: {}; b: {}; c: {} } }
export const s = state<S, { type: 'PUT' } | { type: 'WRITE' } | { type: 'GO' }>()({
  data: { sub: null }, initial: 'a',
  states: {
    a: { on: {
      PUT: () => ({ data: { sub: ${put} } }),
      WRITE: (_, { data }) => { if (data.sub) { const w: { readonly data: unknown; at?: string } = ${read}; w.at = 'c' } },
      GO: () => next,
    } },
    b: {}, c: {},
  },
})`
      const send = ['PUT', 'WRITE', 'GO']
      // The kernel freezes through what is frozen at its top and under every own key, so the write throws.
      for (const source of [
        held(`{ inner: Nx }`, `{ inner: next }`, `data.sub.inner`),
        held(`{ inner: Nx }`, `Object.freeze({ inner: next })`, `data.sub.inner`),
        held(`{ [K]: Nx }`, `{ [K]: next }`, `data.sub[K]`),
        held(`{ inner?: Nx; [K]?: Nx }`, `{ [key]: next }`, `data.sub[K]!`).replace(
          'type Box',
          "const pick = (): 'inner' | typeof K => K\nconst key = pick()\ntype Box",
        ),
        held(`{ inner: Nx }`, `kept`, `data.sub.inner`).replace(
          'type Box',
          'const kept = Object.freeze({ inner: next })\ntype Box',
        ),
        held(`{ inner: Nx }`, `Object.freeze({ inner: next })`, `data.sub.inner`)
          .replace('PUT: () => ({', 'PUT: () => { return {')
          .replace('}) } }),', '}) } } },'),
      ]) {
        deepStrictEqual(typeErrorsIn(source), [], source)
        const ran = await ranUnder(source, { send })
        strictEqual(ran.went, 'a', source)
        strictEqual(ran.graph.complete, true, `${source}\n${messages(ran.graph).join('; ')}`)
        readAs(ran.graph, 'GO', [])
      }
    },
  ],
  [
    'a const put where the kernel does not freeze it is not read as written: under a prototype, beside one, or in one given it',
    async () => {
      const send = ['PUT', 'WRITE', 'GO']
      /** A state that keeps `put` in its data, writes what `read` reaches in it, and goes where `goes` says. */
      const held = (
        before: string,
        put: string,
        read: string,
        goes = 'next',
      ): string => `type Nx = { data: { sub: null } }
const K: unique symbol = Symbol()
void K
type Box = { own: null; inner?: Nx; [K]?: Nx }
${before}
type S = { data: { sub: Box | null }; states: { a: {}; b: {}; c: {} } }
export const s = state<S, { type: 'PUT' } | { type: 'WRITE' } | { type: 'GO' }>()({
  data: { sub: null }, initial: 'a',
  states: {
    a: { on: {
      PUT: () => ({ data: { sub: ${put} } }),
      WRITE: (_, { data }) => { const i = ${read}; if (i) { const w: { readonly data: unknown; at?: string } = i; w.at = 'c' } },
      GO: () => ${goes},
    } },
    b: {}, c: {},
  },
})`
      const NEXT = `const next = { data: { sub: null } }`
      const PROTO = `const proto = {}`
      for (const source of [
        held(NEXT, `{ own: null, __proto__: { inner: next } }`, `data.sub?.inner`),
        held(NEXT, `{ own: null, '__proto__': { inner: next } }`, `data.sub?.inner`),
        held(`${NEXT}\n${PROTO}`, `{ own: null, inner: next, __proto__: proto }`, `data.sub?.inner`),
        held(
          `${NEXT}\n${PROTO}`,
          `{ own: null, inner: next, ...{ __proto__: null }, __proto__: proto }`,
          `data.sub?.inner`,
        ),
        held(`${NEXT}\n${PROTO}\nconst box = { own: null, inner: next, __proto__: proto }`, `box`, `data.sub?.inner`),
        // What the const is given itself is left unfrozen where it is held.
        held(`const next = { data: { sub: null }, __proto__: {} }`, `{ own: null, inner: next }`, `data.sub?.inner`),
        held(
          `${PROTO}\nconst box = { own: null, inner: { data: { sub: null } }, __proto__: proto }`,
          `box`,
          `data.sub?.inner`,
          `box.inner`,
        ),
        held(
          `const make = () => ({ data: { sub: null }, __proto__: {} })\nconst next = make()`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
      ]) {
        deepStrictEqual(typeErrorsIn(source), [], source)
        const ran = await ranUnder(source, { send })
        // The kernel refuses non-plain objects with a custom prototype, so PUT fails and the state stays at 'a',
        // while the graph stays conservative (unknown / not wrong) about GO.
        strictEqual(ran.went, 'a', source)
        notWrong(ran, 'GO')
      }
      // Even in a state definition, a non-plain object before a shallow freeze is refused by define(), and the graph stays `'not all'` (the spread is unread).
      {
        const defSource = `type S = { data: { a: { n: number }; b: unknown }; states: { a: {}; b: {} } }
const next = {
  data: {
    a: { __proto__: {}, n: 0 },
    b: Object.freeze({ x: {} }),
  },
  initial: 'a' as const,
  on: { GO: () => ({ at: 'b' as const }) },
}
export const s = state<S, { type: 'GO' }>()({ ...next, states: { a: {}, b: {} } })`
        deepStrictEqual(typeErrorsIn(defSource), [], defSource)
        const work = mkdtempSync(join(tmpdir(), 'apack-graph-decl-'))
        try {
          const file = join(work, 'states.ts')
          writeFileSync(file, `${PRELUDE}\n${defSource}`)
          const graph = analyseGraphs([file], { tsconfig }).get(file)?.[0]
          ok(graph, defSource)
          strictEqual(graph.complete, false, defSource)
        } finally {
          rmSync(work, { recursive: true, force: true })
        }
      }
      // One with no prototype is plain, and frozen; so is what is spread out of one that has another, and what is
      // under what is frozen at its top only.
      for (const source of [
        held(
          `const box = Object.freeze({ own: null, inner: { data: { sub: null } } })`,
          `box`,
          `data.sub?.inner`,
          `box.inner`,
        ),
        held(NEXT, `{ own: null, inner: next, __proto__: null }`, `data.sub?.inner`),
        held(`${NEXT}\n${PROTO}\nconst part = { inner: next }`, `{ own: null, ...part }`, `data.sub?.inner`),
        held(
          `const make = (n: number): Nx => (n > 0 ? make(n - 1) : { data: { sub: null } })\nconst next = make(1)`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
        held(
          `const make = () => Object.freeze({ data: Object.freeze({ sub: null }) })\nconst next = make()`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
        held(
          `const make = () => ({ data: { sub: null } })\nconst next = make()`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
        held(
          `const make = () => { const f = () => ({ __proto__: {} }); void f; return { data: { sub: null } } }\nconst next = make()`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
        held(
          `const make = () => { class C { x = { __proto__: {} } } void C; return { data: { sub: null } } }\nconst next = make()`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
        held(
          `const f: Function = () => 1\nconst make = () => { void f(); return { data: { sub: null } } }\nconst next = make()`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
        held(
          `${PROTO}\nconst box = { bad: { data: { sub: null }, __proto__: proto }, inner: { data: { sub: null } } }`,
          `{ own: null, inner: box.inner }`,
          `data.sub?.inner`,
          `box.inner`,
        ),
        held(
          `const next = { data: { sub: null }, get ok() { return this.data === null } }`,
          `{ own: null, inner: next }`,
          `data.sub?.inner`,
        ),
      ]) {
        const ran = await ranUnder(source, { send })
        strictEqual(ran.went, 'a', source)
        readAs(ran.graph, 'GO', [])
      }
      // What a helper makes is read in its code, which a property read off what it gives is not: not wrong, all the same.
      const made = held(
        `const make = () => Object.freeze({ own: null, inner: { data: { sub: null } } })\nconst box = make()`,
        `box`,
        `data.sub?.inner`,
        `box.inner`,
      )
      const ran = await ranUnder(made, { send })
      strictEqual(ran.went, 'a')
      notWrong(ran, 'GO')
    },
  ],
  [
    'helpers that call one another are each read whole, whichever was read first',
    async () => {
      const before = `const toB = { data: { n: 1 }, at: 'b' as const }
const toC = { data: { n: 1 }, at: 'c' as const }
function f(n: number): Changes { if (n > 100) return { data: { n: 2 } }; return g(n) }
function g(n: number): Changes { if (n > 5) return toB; return h(n + 10) }
function h(n: number): Changes { if (n > 100) return toC; return f(n + 10) }`
      // What the first reads is replaced, so what the second reads is all there is to say where this goes.
      const source = onGo(`() => { if (Math.random() > 2) return { ...f(1), at: 'a' as const }; return h(1) }`, before)
      deepStrictEqual(typeErrorsIn(source), [])
      readAs((await goesNotWrong(source, 'b')).graph, 'GO', ['a', 'b', 'c'])
      for (const name of ['f', 'g', 'h'])
        readAs((await ranUnder(onGo(`() => ${name}(1)`, before))).graph, 'GO', ['b', 'c'])
      // A ring of them is read in work that grows with it, from wherever it is entered.
      const N = 60
      const ring = Array.from(
        { length: N },
        (_, i) =>
          `function r${i}(n: number): Changes { if (n > 5) return toB; if (n > 4) return r${(i + 1) % N}(n + 1); return r${(i + 7) % N}(n + 1) }`,
      ).join('\n')
      const entered = Array.from({ length: N }, (_, i) => `if (Math.random() > 2) return r${i}(1)`).join('; ')
      const read = (await ranUnder(onGo(`() => { ${entered}; return r0(1) }`, `${before}\n${ring}`))).graph
      ok(
        read.unknown.some((each) => each.on === 'GO') || read.moves.some((m) => m.on === 'GO' && m.to.includes('b')),
        messages(read).join('; '),
      )
    },
  ],
  [
    'a handler, a table or an option is not there only where what it is held as says so, not where it is narrowed to it',
    async () => {
      const hook = `let hook: (() => { at: 'b' }) | undefined = undefined
function setHook(): void { hook = () => ({ at: 'b' }) }
setHook()`
      const handled = onGo(`hook`, hook)
      deepStrictEqual(typeErrorsIn(handled), [])
      await goesNotWrong(handled, 'b')
      const table = `${SHAPE}let extra: { GO: () => { at: 'b' } } | undefined = undefined
function setExtra(): void { extra = { GO: () => ({ at: 'b' }) } }
setExtra()
export const s = state<S, { type: 'GO' }>()({ data: { n: 0 }, initial: 'a', on: extra, states: { a: {}, b: {}, c: {} } })`
      const tabled = await ranUnder(table)
      strictEqual(tabled.went, 'b')
      strictEqual(tabled.graph.complete, false)
      // Read off a union one of whose types says nothing of it, it may be anything.
      const box = `type A = { tag: 'a' }
type B = { tag: 'b'; hook: undefined }
const raw = { tag: 'a' as const, hook: () => ({ at: 'b' as const }) }
const box: { u: A | B } = { u: raw }
if (!('hook' in box.u)) throw new Error('not there')`
      const boxed = onGo(`box.u.hook`, box)
      deepStrictEqual(typeErrorsIn(boxed), [])
      await goesNotWrong(boxed, 'b')
      // One nothing writes is what it is.
      const none = `const none: (() => { at: 'b' }) | undefined = undefined`
      readAs((await ranUnder(onGo(`none`, none))).graph, 'GO', [])
    },
  ],
  [
    'what an object inherits is read, however `__proto__` is written',
    async () => {
      const before = `const toB = { data: { n: 1 }, at: 'b' as const }`
      for (const key of [`__proto__`, `'__proto__'`]) {
        const ran = await ranUnder(onGo(`() => ({ data: { n: 2 }, ${key}: toB })`, before))
        strictEqual(ran.went, 'b', key)
        notWrong(ran, 'GO')
      }
    },
  ],
  [
    'a value honestly typed without an at may carry one: wherever it comes from, the graph is not wrong about it',
    async () => {
      const before = `const going = { data: { n: 1 }, at: 'b' as const }
const plain: Changes = { data: { n: 2 } }
void plain
function declared(): Changes { return going }
const arrow = (): Changes => going
const again = arrow
const expression = function (): Changes { return going }
async function later(): Promise<Changes> { return going }
const methods = { go(): Changes { return going }, prop: (): Changes => going, through(): Changes { return this.go() } }
class Holder { next: Changes = going; go(): Changes { return going }; get got(): Changes { return going }; static made(): Changes { return going } }
const holder = new Holder()
function generic<T extends Changes>(given: T): Changes { return given }
const over: { (n: number): Changes } = () => going
const box: { next: Changes } = { next: going }
const boxes: Record<string, Changes> = { one: going }
const list: readonly Changes[] = [going]
const pair: readonly [Changes] = [going]
const key: string = 'one'
const held: Changes = going
let flipped: Changes = { data: { n: 2 } }
const flip = (): void => { flipped = going }
const byDefault = (next: Changes = going): Changes => next
const byPattern = ({ next }: { next: Changes } = { next: going }): Changes => next
const union: Changes | undefined = Math.random() > 2 ? undefined : going`
      deepStrictEqual(typeErrorsIn(onGo(`() => {}`, before)), [])
      ok(typeErrorsIn(onGo(`() => {}`, `const wrong: string = 1`)).length > 0, 'a wrong type is said')
      for (const value of [
        'declared()',
        'arrow()',
        'again()',
        'expression()',
        'methods.go()',
        'methods.prop()',
        'methods.through()',
        'holder.next',
        'holder.go()',
        'holder.got',
        'Holder.made()',
        'generic(going)',
        'over(1)',
        'box.next',
        `boxes['one']!`,
        'boxes[key]!',
        'list[0]!',
        'pair[0]',
        'held',
        '(flip(), flipped)',
        'byDefault()',
        'byPattern()',
        'union!',
        'union ?? plain',
        '(Math.random() > 2 ? plain : held)',
        'going as Changes',
        '{ ...held }',
        'Object.assign({}, held)',
        'Object.freeze(box.next)',
        '[...list][0]!',
        'JSON.parse(JSON.stringify(held)) as Changes',
      ]) {
        const handled = onGo(
          `() => { const { next } = { next: ${value} }; return Math.random() > 2 ? next : ${value} }`,
          before,
        )
        // A spread of what is typed without an at is typed without one: what is made of it is one of TypeScript's holes.
        await goesNotWrong(onGo(`() => (${value})`, before), 'b')
        await goesNotWrong(onGo(`(): Changes => { return ${value} }`, before), 'b')
        await goesNotWrong(handled, 'b')
        await answersNotWrong(onGet('number', `() => answered(1, ${value})`, before), 'b')
      }
      for (const handler of [
        'declared',
        'arrow',
        'again',
        'expression',
        'methods.go',
        'methods.prop',
        'Holder.made',
        'over',
      ])
        await goesNotWrong(onGo(handler === 'over' ? `() => over(1)` : handler, before), 'b')
      const working = `${SHAPE}${before}\nexport const s = state<S>()({ data: { n: 0 }, initial: 'a', states: { a: { run: (run) => run({ work: async () => 1, done: declared }) }, b: {}, c: {} } })`
      const worked = await workDone(working)
      strictEqual(worked.went, 'b')
      notWrong(worked, 'run (done)')
    },
  ],
  [
    'object literals spread from one another, each twice, are read in work that grows with the source',
    () => {
      const DEPTH = 20
      const lines = [SHAPE, `const x0 = { data: { n: 1 } }`]
      for (let i = 1; i <= DEPTH; i++) lines.push(`const x${i} = { ...x${i - 1}, ...x${i - 1} }`)
      lines.push(
        `export const s = state<S, { type: 'GO' }>()({ data: { n: 0 }, initial: 'a', on: { GO: () => ({ ...x${DEPTH}, at: 'b' as const }) }, states: { a: {}, b: {}, c: {} } })`,
      )
      readAs(readInWork(lines.join('\n'))[0]!, 'GO', ['b'])
    },
  ],
  [
    'a property read off a key many times over is read in work that grows with the source',
    () => {
      const DEPTH = 18
      const before = `type N = { a: N; b: N; end: 'b' }\nlet n = {} as N\nlet k = 'a' as 'a' | 'b'`
      const chain = `n${'[k]'.repeat(DEPTH)}.end`
      readAs(readInWork(onGo(`() => ({ at: ${chain} })`, before))[0]!, 'GO', ['b'])
    },
  ],
  [
    'a name read too deep from one state is read again from another, where it is not too deep',
    async () => {
      const consts = [`const x0 = 'keep'`, ...Array.from({ length: 40 }, (_, i) => `const x${i + 1}: string = x${i}`)]
      const two = `${ARMS}${consts.join('\n')}\n${arming('x40 as Timer', 'deep')}\n${arming('x10 as Timer')}`
      const read = (await ranUnder(two, { index: 1, send: [] })).graph
      deepStrictEqual(armed(read), ['keep'])
    },
  ],
  [
    'a definition held in a name is not scanned, and says so: the inspector says nothing of where honest code goes',
    async () => {
      const held = (on: string, states = `{ a: {}, b: {}, c: {} }`): string =>
        `${SHAPE}const full = { data: { n: 1 }, at: 'b' as const }\nconst ch: Changes = full
const def = { data: { n: 0 }, initial: 'a' as const, on: ${on}, states: ${states} }
export const s = state<S, { type: 'GO' }>()(def)`
      for (const source of [
        held(`{ GO: () => ch }`),
        held(`{}`, `{ a: { on: { GO: () => ch } }, b: {}, c: {} }`),
        held(`{ GO: () => ({ at: 'b' as const }) }`),
      ]) {
        const ran = await ranUnder(source)
        strictEqual(ran.went, 'b')
        deepStrictEqual(ran.undeclared, [])
        strictEqual(ran.graph.complete, false)
      }
      // What a timer's expiry does there is not read either.
      const timed = `type T = { data: { n: number }; states: { a: {}; b: {} } }
const def = { data: { n: 0 }, initial: 'a' as const, arms: { keep: { after: 1, expired: () => ({ at: 'b' as const }) } }, states: { a: {}, b: {} } }
export const s = state<T>()(def)`
      const read = (await ranUnder(timed, { send: [] })).graph
      ok(
        read.unknown.some((each) => each.on === 'keep (expired)'),
        JSON.stringify(read.unknown),
      )
    },
  ],
  [
    'an initial that ends without a return on some path gives no name there, and is not read as complete',
    async () => {
      const source = startsAt(`(): 'b' | undefined => { if (Math.random() > 2) return 'b' }`)
      const ran = await ranUnder(source, { send: [] })
      ok(
        /returns "b" \| undefined, which is no name where it ends without one/.test(messages(ran.graph).join('; ')),
        messages(ran.graph).join('; '),
      )
      deepStrictEqual(ran.graph.initials[''], 'any')
    },
  ],
  [
    'a helper that calls itself is read by its other ways out',
    async () => {
      const before = `const going = { data: { n: 1 }, at: 'b' as const }\nfunction again(n: number): Changes { return n > 0 ? again(n - 1) : going }`
      readAs((await goesNotWrong(onGo(`() => again(2)`, before), 'b')).graph, 'GO', ['b'])
    },
  ],
])
