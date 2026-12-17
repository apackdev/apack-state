// Programs written from a seed, for `checks/graph/graph-oracle.test.mts` to hold the graph analyser to the kernel: each
// is a state `g` whose `initial`, whose `GO` handler's move, or whose `GO` handler's `arm` or `call` takes a name
// through a chain of constructs drawn from the grammar below. What does that may be the definition's `entered` in place
// of `GO`'s handler, and a move may come with an edit of a draft. The same seed writes the same program.
//
// The grammar is split by the analyser's contract: it is held to be complete where a program's values are what their
// declared types say. The honest grammar (`generate(seed, true)`) is every construct that keeps them so; `LIES` are the
// ones that do not (a cast that lies, `any`, a write through a wider name or one that contradicts the type, `eval`, a
// Proxy, `this` written under another type, a `var` read with `!` past a block that may not have assigned it), which the
// analyser is not held to read as they run.
//
// A program is a tree, and the tree is what is written and what is shrunk: `shrinkSteps` gives each tree one step
// smaller (a node replaced by one of its own, a variant by the plainest, a leaf by a plainer leaf), and `classOf` names
// a tree by its constructs alone, without the names it moves to, so that two seeds that fail the same way are one class.
//
// `examine` writes each program to a file of its own, compiles them under the fixtures' tsconfig, reads them with the
// analyser in strict mode and runs each on the reference kernel; `shrink` makes each failing one as small as still
// fails.

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-6'
import type { Def } from '../../contract/index.ts'
import type { StateGraph } from '../../graph/index.ts'
import { analyseGraphs } from './analyser.mts'
import { drive, root, tsconfig } from './graph-helpers.mts'

/** What the program's name reaches: the state `g` starts at, where `GO` moves it, the timer `GO` arms or the call it calls. */
export const SINKS = ['initial', 'move', 'arm', 'call'] as const
export type Sink = (typeof SINKS)[number]
/** What a node is: a name (`S`), an object holding names at `x` and `y` (`O`), or what a handler returns (`R`). */
type Sort = 'S' | 'O' | 'R'

/** One construct, its variant, what it is made of, and, for a leaf or a write that lies, the name it gives. */
export interface Node {
  readonly k: string
  readonly v: number
  /** Where it is declared: at the top of the module (0) or in the body of the function the name is reached in (1). */
  readonly p: 0 | 1
  readonly kids: readonly Node[]
  /** The name a value is at run time, where it is given here. */
  readonly is?: string
  /** The name a value says it is (a leaf that lies). */
  readonly says?: string
}

/**
 * The kind of both calls a `call` program declares, whether each is the ask form, `kind('svc', 'PING', …)`, and
 * whether `GO` hands its `call` to a function that calls it rather than calling it itself.
 */
export interface Calls {
  readonly kind: (typeof CALL_KINDS)[number]
  readonly ask: boolean
  readonly handed: boolean
}
export const CALL_KINDS = ['single', 'each', 'many'] as const

/** How `GO`'s handler is put in the definition, with what each of its handlers reaches. */
export interface Program {
  readonly sink: Sink
  /** For a `call` program, what its calls are. */
  readonly calls?: Calls
  /** How the handler is put in place; for `initial`, whether it is a function of the data (`fn`) or a name (`name`). */
  readonly install: string
  /** For a `move` program, whether the move comes with a change that is an edit of a draft. */
  readonly draft?: boolean
  readonly body: readonly Node[]
  /** The data `g` starts with. */
  readonly data: { readonly k: 'x' | 'y'; readonly f: boolean }
}

/** A seeded generator: the same seed gives the same numbers. */
const random = (seed: number): (() => number) => {
  let s = seed >>> 0 || 0x9e3779b9
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STATES = ['a', 'b', 'c'] as const
const TIMERS = ['u', 'v'] as const
/** The calls of a `call` program: `m`'s `done` moves to `b`, and `n`'s to `c`. */
const CALLS = ['m', 'n'] as const
const DONE_TO: Readonly<Record<string, string>> = { m: 'b', n: 'c' }
const namesOf = (sink: Sink): readonly string[] => (sink === 'arm' ? TIMERS : sink === 'call' ? CALLS : STATES)

/** Each construct: its sort, the sorts of what it is made of, how many variants it has, and what it needs. */
interface Construct {
  readonly sort: Sort
  readonly kids: readonly Sort[]
  readonly variants: number
  /** Reads the data, so it is only where the data is: in a function body. */
  readonly data?: boolean
  /** Lies about a name it writes, given as `is`. */
  readonly lies?: boolean
  /** Its declaration can be in the function body. */
  readonly local?: boolean
  readonly weight: number
}
/**
 * The grammar. `S` is a name: a literal, one that lies (`'c' as string as 'a'`), one that is `any`, and every way the
 * name can be carried. `O` is an object holding names at `x` and `y`, and every way one is made, written and passed.
 * `R` is what a handler returns: `{ at }`, and every way one is made.
 */
export const GRAMMAR: Readonly<Record<string, Construct>> = {
  // Leaves.
  lit: { sort: 'S', kids: [], variants: 1, weight: 4 },
  lie: { sort: 'S', kids: [], variants: 1, weight: 4 },
  any: { sort: 'S', kids: [], variants: 2, weight: 0.8 },
  // A name, carried.
  const: { sort: 'S', kids: ['S'], variants: 2, local: true, weight: 1 },
  let: { sort: 'S', kids: ['S', 'S'], variants: 2, local: true, weight: 1 },
  unpack: { sort: 'S', kids: ['S', 'S'], variants: 4, local: true, weight: 1 },
  cast: { sort: 'S', kids: ['S'], variants: 2, weight: 1 },
  bang: { sort: 'S', kids: ['S'], variants: 3, local: true, weight: 1 },
  template: { sort: 'S', kids: ['S'], variants: 1, weight: 1 },
  tagged: { sort: 'S', kids: ['S'], variants: 1, weight: 1 },
  ternary: { sort: 'S', kids: ['S', 'S'], variants: 1, data: true, weight: 1 },
  nullish: { sort: 'S', kids: ['S', 'S'], variants: 1, weight: 0.7 },
  or: { sort: 'S', kids: ['S', 'S'], variants: 1, weight: 0.7 },
  helper: { sort: 'S', kids: ['S'], variants: 18, weight: 4 },
  destructure: { sort: 'S', kids: ['S'], variants: 3, local: true, weight: 1 },
  getter: { sort: 'S', kids: ['S'], variants: 1, weight: 0.7 },
  proxy: { sort: 'S', kids: ['S'], variants: 1, lies: true, local: true, weight: 0.7 },
  evalWrite: { sort: 'S', kids: ['S'], variants: 2, lies: true, local: true, weight: 0.8 },
  evalIndirect: { sort: 'S', kids: ['S'], variants: 3, local: true, weight: 0.5 },
  thisRead: { sort: 'S', kids: ['S'], variants: 3, lies: true, weight: 0.8 },
  read: { sort: 'S', kids: ['O'], variants: 4, weight: 3 },
  passed: { sort: 'S', kids: ['O'], variants: 3, weight: 2 },
  destructureO: { sort: 'S', kids: ['O'], variants: 2, local: true, weight: 1 },
  // An object holding names.
  object: { sort: 'O', kids: ['S', 'S'], variants: 4, local: true, weight: 3 },
  write: { sort: 'O', kids: ['O', 'S'], variants: 8, local: true, weight: 2 },
  lyingWrite: { sort: 'O', kids: ['O'], variants: 7, lies: true, local: true, weight: 2 },
  spread: { sort: 'O', kids: ['O'], variants: 3, local: true, weight: 1 },
  alias: { sort: 'O', kids: ['O'], variants: 2, local: true, weight: 0.7 },
  objectProxy: { sort: 'O', kids: ['O'], variants: 1, lies: true, local: true, weight: 0.7 },
  // What a handler returns.
  at: { sort: 'R', kids: ['S'], variants: 1, weight: 3 },
  result: { sort: 'R', kids: ['R'], variants: 2, local: true, weight: 0.5 },
  resultHelper: { sort: 'R', kids: ['R'], variants: 7, weight: 1.5 },
  resultTable: { sort: 'R', kids: ['R', 'R'], variants: 2, data: true, local: true, weight: 1 },
  resultTernary: { sort: 'R', kids: ['R', 'R'], variants: 1, data: true, weight: 0.7 },
  resultSpread: { sort: 'R', kids: ['R'], variants: 2, weight: 1 },
  resultGetter: { sort: 'R', kids: ['S'], variants: 1, weight: 0.7 },
  resultProto: { sort: 'R', kids: ['S'], variants: 1, weight: 0.5 },
  resultProxy: { sort: 'R', kids: ['R'], variants: 1, lies: true, weight: 0.7 },
  resultThis: { sort: 'R', kids: ['S'], variants: 3, lies: true, weight: 0.8 },
  resultWrite: { sort: 'R', kids: ['R', 'S'], variants: 3, local: true, weight: 1 },
  resultLyingWrite: { sort: 'R', kids: ['R'], variants: 5, lies: true, local: true, weight: 1 },
  resultClass: { sort: 'R', kids: ['S'], variants: 2, weight: 0.7 },
}
/**
 * How `GO`'s handler is put in place: how many handlers each way writes, and how often it is drawn. None reads it
 * through a getter: the kernel defines no definition that does.
 */
export const INSTALLS: Readonly<Record<string, { readonly handlers: number; readonly weight: number }>> = {
  root: { handlers: 1, weight: 3 },
  state: { handlers: 1, weight: 2 },
  named: { handlers: 1, weight: 1 },
  spreadState: { handlers: 1, weight: 2 },
  spreadOn: { handlers: 1, weight: 1.5 },
  spreadDefinition: { handlers: 1, weight: 1 },
  replaced: { handlers: 2, weight: 1 },
  tableOn: { handlers: 2, weight: 0.4 },
  // Not `GO`'s handler but the definition's `entered`, which runs once `g` is started.
  entered: { handlers: 1, weight: 1 },
}

/** The constructs, by variant, that make a value other than its declared type says: outside what the analyser is held to. */
export const LIES: Readonly<Record<string, (variant: number) => boolean>> = {
  lie: () => true,
  any: () => true,
  proxy: () => true,
  evalWrite: () => true,
  // Read through `this`, as it is written, and then written under another type (1) or replaced under one (2).
  thisRead: (v) => v > 0,
  lyingWrite: () => true,
  objectProxy: () => true,
  resultProxy: () => true,
  resultThis: (v) => v > 0,
  resultLyingWrite: () => true,
  // A `var` declared in a block that may not have run, read with `!`: TypeScript takes it to be assigned.
  bang: (v) => v === 2,
}
/** Whether a node, as written, lies about what it holds. */
const lies = (n: Pick<Node, 'k' | 'v'>): boolean => Boolean(LIES[n.k]?.(n.v))
/** Whether a program is of the honest grammar: none of its constructs lies. */
export const isHonest = (program: Program): boolean => places(program).every(({ node }) => !lies(node))

/** The constructs of a sort, as a weighted list. */
const ofSort = (sort: Sort): ReadonlyArray<readonly [string, Construct]> =>
  Object.entries(GRAMMAR).filter(([, c]) => c.sort === sort)
const LEAVES = new Set(['lit', 'lie', 'any'])
/** What is made of what it is given at the top of the module, whatever its place: a getter's body, a default, a field. */
const AT_TOP: Readonly<Record<string, (v: number, kid: number) => boolean>> = {
  getter: () => true,
  thisRead: () => true,
  resultGetter: () => true,
  resultProto: () => true,
  resultThis: () => true,
  helper: (v) => v === 10,
  object: (v, kid) => v === 3 && kid === 0,
  write: (v, kid) => v === 6 && kid === 1,
  resultClass: (v) => v === 0,
}
/**
 * Where what `n` is made of is written, given where `n` is: in the function body (1), where the data is, only where `n`
 * is, and where `n` keeps it there, declaring it in the body or reading it in place.
 */
const kidPlace = (n: Pick<Node, 'k' | 'v' | 'p'>, kid: number, place: 0 | 1): 0 | 1 => {
  if (place === 0 || AT_TOP[n.k]?.(n.v, kid)) return 0
  return GRAMMAR[n.k]!.local ? n.p : 1
}
/** Where a node that declares something declares it. */
const declaredAt = (n: Node, place: 0 | 1): 0 | 1 => (n.p === 1 && place === 1 ? 1 : 0)

/** The program a seed writes: of the whole grammar, or of the honest grammar alone. */
export const generate = (seed: number, honest = false): Program => {
  const next = random(seed)
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!
  const weighted = (items: ReadonlyArray<readonly [string, { readonly weight: number }]>): string => {
    const total = items.reduce((sum, [, c]) => sum + c.weight, 0)
    let at = next() * total
    for (const [name, c] of items) if ((at -= c.weight) < 0) return name
    return items.at(-1)![0]
  }
  const sink = pick(SINKS)
  const names = namesOf(sink)
  let budget = 3 + Math.floor(next() * 6)
  /** A node of `sort`, written where the data is (`place` 1) or at the top of the module (0). */
  const grow = (sort: Sort, place: 0 | 1, depth: number): Node => {
    const fits = ofSort(sort).filter(
      ([name, c]) =>
        (place === 1 || !c.data) &&
        (sort !== 'S' || budget > 0 || LEAVES.has(name)) &&
        (!honest || !lies({ k: name, v: 0 })),
    )
    const shallow = fits.filter(([name, c]) => LEAVES.has(name) || (sort !== 'S' && c.kids.every((s) => s === 'S')))
    const k = weighted(depth > 5 && shallow.length ? shallow : fits)
    const c = GRAMMAR[k]!
    if (!LEAVES.has(k)) budget--
    const drawn = Math.floor(next() * c.variants)
    const v = honest && lies({ k, v: drawn }) ? 0 : drawn
    const p: 0 | 1 = c.local && place === 1 && next() < 0.5 ? 1 : 0
    const is = (c.lies && !honest) || LEAVES.has(k) ? pick(names) : undefined
    const says = k === 'lie' ? pick(names.filter((n) => n !== is)) : undefined
    const partial = { k, v, p, kids: [] }
    const kids = c.kids.map((s, i) => grow(s, kidPlace(partial, i, place), depth + 1))
    return { k, v, p, kids, ...(is ? { is } : {}), ...(says ? { says } : {}) }
  }
  const data = { k: pick<'x' | 'y'>(['x', 'y']), f: next() < 0.5 }
  if (sink === 'initial') {
    const install = pick(['fn', 'fn', 'name'])
    return { sink, install, body: [grow('S', install === 'fn' ? 1 : 0, 0)], data }
  }
  const calls: Calls | undefined =
    sink === 'call' ? { kind: pick(CALL_KINDS), ask: next() < 0.5, handed: next() < 0.3 } : undefined
  const install = weighted(Object.entries(INSTALLS))
  const body = Array.from({ length: INSTALLS[install]!.handlers }, () => grow(sink === 'move' ? 'R' : 'S', 1, 0))
  const draft = sink === 'move' && next() < 0.3
  return { sink, ...(calls ? { calls } : {}), install, ...(draft ? { draft } : {}), body, data }
}

/** A type as written: the names it may be, or `any`. */
type Type = ReadonlySet<string> | 'any'
const union = (...types: Type[]): Type =>
  types.includes('any') ? 'any' : new Set(types.flatMap((t) => [...(t as ReadonlySet<string>)]))
const typed = (t: Type): string =>
  t === 'any'
    ? 'any'
    : [...t]
        .sort()
        .map((n) => `'${n}'`)
        .join(' | ') || 'never'
const one = (name: string): Type => new Set([name])
const literal = (name: string): string => `'${name}'`

/** An expression, and the type TypeScript gives it. */
interface Written {
  readonly expr: string
  readonly type: Type
  /** For a result, whether a write to its `at` can throw: `at` is a getter. */
  readonly fixed?: boolean
}
/** An object holding names, declared as `expr`. */
interface ObjectWritten {
  readonly expr: string
  readonly x: Type
  readonly y: Type
  /** Whether a write to it can throw: it is frozen, or `x` is a getter. */
  readonly fixed: boolean
}

/** What a program is written into: the module's statements, and those of the function body it is read in. */
class Writer {
  readonly top: string[] = []
  private readonly bodies: string[][] = []
  private count = 0
  fresh(stem: string): string {
    return `${stem}${this.count++}`
  }
  /** The statements at the place given: the function body being written (1), or the top of the module (0). */
  at(place: 0 | 1): string[] {
    return place === 1 && this.bodies.length ? this.bodies.at(-1)! : this.top
  }
  within<T>(write: () => T): { stmts: string[]; value: T } {
    this.bodies.push([])
    const value = write()
    return { stmts: this.bodies.pop()!, value }
  }
}

/** A name, written at `place`. */
const nameOf = (w: Writer, n: Node, place: 0 | 1): Written => {
  const into = w.at(declaredAt(n, place))
  const kid = (i: number): Written => nameOf(w, n.kids[i]!, kidPlace(n, i, place))
  const kidObject = (i: number): ObjectWritten => objectOf(w, n.kids[i]!, kidPlace(n, i, place))
  switch (n.k) {
    case 'lit':
      return { expr: literal(n.is!), type: one(n.is!) }
    case 'lie':
      return { expr: `(${literal(n.is!)} as string as ${literal(n.says!)})`, type: one(n.says!) }
    case 'any': {
      if (n.v === 0) return { expr: `(${literal(n.is!)} as any)`, type: 'any' }
      const name = w.fresh('loose')
      w.top.push(`const ${name}: any = ${literal(n.is!)}`)
      return { expr: name, type: 'any' }
    }
    case 'const': {
      const a = kid(0)
      const name = w.fresh('named')
      into.push(n.v === 0 ? `const ${name}: ${typed(a.type)} = ${a.expr}` : `const ${name} = ${a.expr}`)
      return { expr: name, type: a.type }
    }
    case 'let': {
      const a = kid(0)
      const b = kid(1)
      const type = union(a.type, b.type)
      const name = w.fresh('changing')
      into.push(`let ${name}: ${typed(type)} = ${a.expr}`)
      ;(n.v === 1 ? w.at(place) : into).push(`${name} = ${b.expr}`)
      return { expr: name, type }
    }
    case 'unpack': {
      // A destructured `let`, given its second name by a destructuring assignment: an object pattern (even) or an
      // array pattern (odd), written where it is declared (below 2) or where it is read (2 and up).
      const a = kid(0)
      const b = kid(1)
      const type = union(a.type, b.type)
      const name = w.fresh('unpacked')
      const t = typed(type)
      const object = n.v % 2 === 0
      into.push(object ? `let { v: ${name} }: { v: ${t} } = { v: ${a.expr} }` : `let [${name}]: [${t}] = [${a.expr}]`)
      ;(n.v >= 2 ? w.at(place) : into).push(
        object ? `;({ v: ${name} } = { v: ${b.expr} })` : `;[${name}] = [${b.expr}] as [${t}]`,
      )
      return { expr: name, type }
    }
    case 'cast': {
      const a = kid(0)
      const t = typed(a.type)
      return { expr: n.v === 0 ? `(${a.expr} as unknown as ${t})` : `(${a.expr} as ${t})`, type: a.type }
    }
    case 'bang': {
      const a = kid(0)
      const name = w.fresh('maybe')
      const t = typed(a.type)
      if (n.v === 0) {
        into.push(`const ${name}: ${t} | undefined = ${a.expr} as ${t} | undefined`)
        return { expr: `${name}!`, type: a.type }
      }
      if (n.v === 1) {
        into.push(`const ${name}: { v?: ${t} } = { v: ${a.expr} }`)
        return { expr: `${name}.v!`, type: a.type }
      }
      // A `var` declared in a block that may not run: read with `!`, it is what its initializer gives only if it ran.
      const runs = declaredAt(n, place) === 1 ? 'data.f' : 'true as boolean'
      into.push(`if (${runs}) { var ${name}: ${t} = ${a.expr} }`)
      return { expr: `${name}!`, type: a.type }
    }
    case 'template': {
      const a = kid(0)
      const name = w.fresh('spelled')
      w.at(place).push(`const ${name}: ${typed(a.type)} = \`\${${a.expr}}\``)
      return { expr: name, type: a.type }
    }
    case 'tagged': {
      const a = kid(0)
      const name = w.fresh('tag')
      const t = typed(a.type)
      w.top.push(`const ${name} = (_s: TemplateStringsArray, ...v: Array<${t}>): ${t} => v[0]!`)
      return { expr: `${name}\`\${${a.expr}}\``, type: a.type }
    }
    case 'ternary': {
      const a = kid(0)
      const b = kid(1)
      return { expr: `(data.f ? ${a.expr} : ${b.expr})`, type: union(a.type, b.type) }
    }
    case 'nullish': {
      const a = kid(0)
      const b = kid(1)
      const name = w.fresh('maybe')
      w.at(place).push(`const ${name}: ${typed(a.type)} | undefined = ${a.expr} as ${typed(a.type)} | undefined`)
      return { expr: `(${name} ?? ${b.expr})`, type: union(a.type, b.type) }
    }
    case 'or': {
      const a = kid(0)
      const b = kid(1)
      const name = w.fresh('first')
      w.at(place).push(`const ${name}: ${typed(a.type)} = ${a.expr}`)
      return { expr: `(${name} || ${b.expr})`, type: union(a.type, b.type) }
    }
    case 'helper':
      return helperOf(w, n, kid(0))
    case 'destructure': {
      const a = kid(0)
      const name = w.fresh('part')
      const t = typed(a.type)
      if (n.v === 0) into.push(`const { v: ${name} }: { v: ${t} } = { v: ${a.expr} }`)
      else if (n.v === 1) into.push(`const [${name}]: [${t}] = [${a.expr}]`)
      else into.push(`const { v: ${name} = ${a.expr} }: { v?: ${t} } = {}`)
      return { expr: name, type: a.type }
    }
    case 'getter': {
      const a = kid(0)
      const name = w.fresh('got')
      w.top.push(`const ${name} = { get v(): ${typed(a.type)} { return ${a.expr} } }`)
      return { expr: `${name}.v`, type: a.type }
    }
    case 'proxy': {
      const a = kid(0)
      const name = w.fresh('proxied')
      const t = typed(a.type)
      into.push(
        `const ${name} = new Proxy({ v: ${a.expr} } as { v: ${t} }, { get: (t, k) => (k === 'v' ? ${literal(n.is!)} : Reflect.get(t, k)) })`,
      )
      return { expr: `${name}.v`, type: a.type }
    }
    case 'evalWrite': {
      const a = kid(0)
      const name = w.fresh('evaluated')
      into.push(`let ${name}: ${typed(a.type)} = ${a.expr}`)
      ;(n.v === 1 ? w.at(place) : into).push(`eval(${JSON.stringify(`${name} = '${n.is!}'`)})`)
      return { expr: name, type: a.type }
    }
    case 'evalIndirect': {
      const a = kid(0)
      const name = w.fresh('kept')
      into.push(`let ${name}: ${typed(a.type)} = ${a.expr}`)
      into.push([`(0, eval)('1')`, `eval?.('1')`, `globalThis.eval('1')`][n.v]!)
      return { expr: name, type: a.type }
    }
    case 'thisRead': {
      const a = kid(0)
      const name = w.fresh('self')
      const t = typed(a.type)
      w.top.push(`const ${name} = { v: ${a.expr} as ${t}, go(): ${t} { return this.v } }`)
      if (n.v === 1) w.top.push(`(${name} as { v: string }).v = ${literal(n.is!)}`)
      if (n.v === 2) w.top.push(`(${name} as { go: () => string }).go = () => ${literal(n.is!)}`)
      return { expr: `${name}.go()`, type: a.type }
    }
    case 'read': {
      const o = kidObject(0)
      if (n.v === 0) return { expr: `${o.expr}.x`, type: o.x }
      if (n.v === 1) return { expr: `${o.expr}.y`, type: o.y }
      if (n.v === 2 && place === 1) return { expr: `${o.expr}[data.k]`, type: union(o.x, o.y) }
      const key = w.fresh('key')
      w.top.push(`let ${key}: 'x' | 'y' = 'x'`, `${key} = 'y'`)
      return { expr: `${o.expr}[${key}]`, type: union(o.x, o.y) }
    }
    case 'passed': {
      const o = kidObject(0)
      const name = w.fresh('reads')
      const t = `{ x: ${typed(o.x)}; y: ${typed(o.y)} }`
      if (n.v === 0) {
        w.top.push(`const ${name} = (o: ${t}) => o.x`)
        return { expr: `${name}(${o.expr})`, type: o.x }
      }
      if (n.v === 1) {
        w.top.push(`const ${name} = (o: ${t}, k: 'x' | 'y') => o[k]`)
        return { expr: `${name}(${o.expr}, ${place === 1 ? 'data.k' : `'y'`})`, type: union(o.x, o.y) }
      }
      w.top.push(`const ${name} = (o: { inner: ${t} }) => o.inner.y`)
      return { expr: `${name}({ inner: ${o.expr} })`, type: o.y }
    }
    case 'destructureO': {
      const o = kidObject(0)
      const name = w.fresh('part')
      if (n.v === 0) {
        into.push(`const { x: ${name} } = ${o.expr}`)
        return { expr: name, type: o.x }
      }
      into.push(`const { y: ${name}, ...rest${name} } = ${o.expr}`)
      return { expr: name, type: o.y }
    }
  }
  throw new Error(`no name is written by ${n.k}`)
}

/** A name given to a helper and given back by it, the helper made the way `n.v` says. */
const helperOf = (w: Writer, n: Node, a: Written): Written => {
  const t = typed(a.type)
  const h = w.fresh('helper')
  const top = w.top
  const back = (decl: string, call: string): Written => {
    if (decl) top.push(decl)
    return { expr: call, type: a.type }
  }
  switch (n.v) {
    case 0:
      return back(`const ${h} = (x: ${t}): ${t} => x`, `${h}(${a.expr})`)
    case 1:
      return back(`const ${h} = <V extends string>(x: V): V => x`, `${h}(${a.expr})`)
    case 2:
      top.push(`const ${h}Inner = (x: ${t}): ${t} => x`)
      return back(`const ${h} = (x: ${t}): ${t} => ${h}Inner(x)`, `${h}(${a.expr})`)
    case 3:
      return back(`const ${h} = () => (x: ${t}): ${t} => x`, `${h}()(${a.expr})`)
    case 4:
      return back(`const ${h} = (x: ${t}): ${t} => x`, `${h}.call(null, ${a.expr})`)
    case 5:
      return back(`const ${h} = (x: ${t}): ${t} => x`, `${h}.bind(null, ${a.expr})()`)
    case 6:
      return back(`const ${h} = [(x: ${t}): ${t} => x]`, `${h}[0]!(${a.expr})`)
    case 7:
      return back(`const ${h} = { m(x: ${t}): ${t} { return x } }`, `${h}.m(${a.expr})`)
    case 8:
      return back(`const ${h} = (x: ${t}) => (): ${t} => x`, `${h}(${a.expr})()`)
    case 9:
      return back('', `((x: ${t}): ${t} => x)(${a.expr})`)
    case 10:
      return back(`const ${h} = (x: ${t} = ${a.expr}): ${t} => x`, `${h}()`)
    case 11:
      return back(`const ${h} = (...xs: Array<${t}>): ${t} => xs[0]!`, `${h}(${a.expr})`)
    case 12:
      return back(`class ${h} { static go(x: ${t}): ${t} { return x } }`, `${h}.go(${a.expr})`)
    case 13:
      return back(`const ${h} = (x: ${t}): ${t} => x`, `${h}.apply(null, [${a.expr}])`)
    case 14:
      return back(`function ${h}(_x: ${t}): ${t} { return arguments[0] as ${t} }`, `${h}(${a.expr})`)
    case 15:
      return back(`const ${h} = ({ v }: { v: ${t} }): ${t} => v`, `${h}({ v: ${a.expr} })`)
    case 16:
      return back(`function ${h}(this: { v: ${t} }): ${t} { return this.v }`, `${h}.call({ v: ${a.expr} })`)
    default:
      return back(`const ${h} = (x: ${t}): ${t} => { const y = x; return y }`, `${h}(${a.expr})`)
  }
}

/** An object holding names, written at `place`. */
const objectOf = (w: Writer, n: Node, place: 0 | 1): ObjectWritten => {
  const into = w.at(declaredAt(n, place))
  const kid = (i: number): Written => nameOf(w, n.kids[i]!, kidPlace(n, i, place))
  const kidObject = (i: number): ObjectWritten => objectOf(w, n.kids[i]!, kidPlace(n, i, place))
  const shape = (x: Type, y: Type): string => `{ x: ${typed(x)}; y: ${typed(y)} }`
  switch (n.k) {
    case 'object': {
      const x = kid(0)
      const y = kid(1)
      const name = w.fresh('held')
      const tx = typed(x.type)
      const ty = typed(y.type)
      if (n.v === 0) into.push(`const ${name}: ${shape(x.type, y.type)} = { x: ${x.expr}, y: ${y.expr} }`)
      else if (n.v === 1) into.push(`const ${name} = { x: ${x.expr} as ${tx}, y: ${y.expr} as ${ty} } as const`)
      else if (n.v === 2)
        into.push(
          `const ${name}: { readonly x: ${tx}; readonly y: ${ty} } = Object.freeze({ x: ${x.expr}, y: ${y.expr} })`,
        )
      else into.push(`const ${name} = { get x(): ${tx} { return ${x.expr} }, y: ${y.expr} as ${ty} }`)
      return { expr: name, x: x.type, y: y.type, fixed: n.v >= 2 }
    }
    case 'write': {
      const o = kidObject(0)
      const s = kid(1)
      const key = n.v % 2 === 0 ? 'x' : 'y'
      const x = key === 'x' ? union(o.x, s.type) : o.x
      const y = key === 'y' ? union(o.y, s.type) : o.y
      const name = w.fresh('written')
      into.push(`const ${name}: ${shape(x, y)} = ${o.expr}`)
      const at = n.v === 7 ? w.at(place) : into
      const guard = (stmt: string): string => (o.fixed ? `try { ${stmt} } catch {}` : stmt)
      if (n.v <= 1 || n.v === 7) at.push(guard(`${name}.${key} = ${s.expr}`))
      else if (n.v <= 3) at.push(guard(`Object.assign(${name}, { ${key}: ${s.expr} })`))
      else if (n.v === 4) at.push(guard(`Reflect.set(${name}, '${key}', ${s.expr})`))
      else {
        const writer = w.fresh('writer')
        if (n.v === 5) {
          w.top.push(`const ${writer} = (o: ${shape(x, y)}, v: ${typed(s.type)}) => { o.${key} = v }`)
          at.push(guard(`${writer}(${name}, ${s.expr})`))
        } else {
          w.top.push(`const ${writer} = (o: ${shape(x, y)}) => { o.${key} = ${s.expr} }`)
          at.push(guard(`${writer}(${name})`))
        }
      }
      return { expr: name, x, y, fixed: o.fixed }
    }
    case 'lyingWrite': {
      const o = kidObject(0)
      const key = n.v % 2 === 0 ? 'x' : 'y'
      const at = n.v === 6 ? w.at(place) : into
      const is = literal(n.is!)
      const guard = (stmt: string): string => (o.fixed ? `try { ${stmt} } catch {}` : stmt)
      if (n.v <= 1) {
        const wider = w.fresh('wider')
        at.push(`const ${wider}: { ${key}: string } = ${o.expr}`, guard(`${wider}.${key} = ${is}`))
      } else if (n.v === 2) at.push(guard(`Object.defineProperty(${o.expr}, '${key}', { value: ${is} })`))
      else if (n.v === 3) {
        const poke = w.fresh('poke')
        w.top.push(`const ${poke} = (q: { ${key}: string }) => { q.${key} = ${is} }`)
        at.push(guard(`${poke}(${o.expr})`))
      } else if (n.v === 4) at.push(guard(`eval(${JSON.stringify(`${o.expr}.${key} = '${n.is!}'`)})`))
      else if (n.v === 5) at.push(guard(`Object.assign(${o.expr}, JSON.parse('{"${key}": "${n.is!}"}') as {})`))
      else at.push(guard(`(${o.expr} as { ${key}: string }).${key} = ${is}`))
      // A property `defineProperty` makes, where the object did not have it as its own, cannot be written again.
      return n.v === 2 ? { ...o, fixed: true } : o
    }
    case 'spread': {
      const o = kidObject(0)
      const name = w.fresh('copied')
      const t = shape(o.x, o.y)
      if (n.v === 0) into.push(`const ${name}: ${t} = { ...${o.expr} }`)
      else if (n.v === 1) into.push(`const ${name}: ${t} = Object.assign({}, ${o.expr})`)
      else into.push(`const ${name}: ${t} = { ...${o.expr}, ...{} }`)
      return { expr: name, x: o.x, y: o.y, fixed: false }
    }
    case 'alias': {
      const o = kidObject(0)
      const name = w.fresh('same')
      if (n.v === 0) into.push(`const ${name} = ${o.expr}`)
      else {
        const pass = w.fresh('through')
        w.top.push(`const ${pass} = <T,>(o: T): T => o`)
        into.push(`const ${name} = ${pass}(${o.expr})`)
      }
      return { ...o, expr: name }
    }
    case 'objectProxy': {
      const o = kidObject(0)
      const name = w.fresh('proxied')
      into.push(
        // A frozen target's own fields are what its proxy has to give: a copy is proxied instead.
        `const ${name} = new Proxy(${o.fixed ? `{ ...${o.expr} }` : o.expr}, { get: (t, k) => (k === 'x' || k === 'y' ? ${literal(n.is!)} : Reflect.get(t, k)) })`,
      )
      return { ...o, expr: name }
    }
  }
  throw new Error(`no object is written by ${n.k}`)
}

/** What a handler returns, written at `place`. */
const resultOf = (w: Writer, n: Node, place: 0 | 1): Written => {
  const into = w.at(declaredAt(n, place))
  const kid = (i: number): Written => nameOf(w, n.kids[i]!, kidPlace(n, i, place))
  const kidResult = (i: number): Written => resultOf(w, n.kids[i]!, kidPlace(n, i, place))
  const t = (type: Type): string => `{ at: ${typed(type)} }`
  switch (n.k) {
    case 'at': {
      const a = kid(0)
      return { expr: `{ at: ${a.expr} }`, type: a.type }
    }
    case 'result': {
      const r = kidResult(0)
      const name = w.fresh('result')
      into.push(n.v === 0 ? `const ${name}: ${t(r.type)} = ${r.expr}` : `const ${name} = ${r.expr} as ${t(r.type)}`)
      return { ...r, expr: name }
    }
    case 'resultHelper': {
      const r = kidResult(0)
      const h = w.fresh('makes')
      const rt = t(r.type)
      const forms: ReadonlyArray<readonly [string, string]> = [
        [`const ${h} = (r: ${rt}): ${rt} => r`, `${h}(${r.expr})`],
        [`const ${h} = (r: ${rt}): ${rt} => r`, `${h}.call(null, ${r.expr})`],
        [`const ${h} = (r: ${rt}): ${rt} => r`, `${h}.bind(null, ${r.expr})()`],
        [`const ${h} = [(r: ${rt}): ${rt} => r]`, `${h}[0]!(${r.expr})`],
        [`const ${h} = (r: ${rt}) => (): ${rt} => r`, `${h}(${r.expr})()`],
        [`const ${h} = (r: ${rt}): ${rt} => ({ ...r })`, `${h}(${r.expr})`],
        [`const ${h} = <R,>(r: R): R => r`, `${h}(${r.expr})`],
      ]
      const [decl, call] = forms[n.v]!
      w.top.push(decl)
      return { ...r, expr: call, fixed: n.v !== 5 && r.fixed }
    }
    case 'resultTable': {
      const a = kidResult(0)
      const b = kidResult(1)
      const name = w.fresh('table')
      into.push(`const ${name}: { x: ${t(a.type)}; y: ${t(b.type)} } = { x: ${a.expr}, y: ${b.expr} }`)
      return {
        expr: n.v === 0 ? `${name}[data.k]` : `(data.f ? ${name}.x : ${name}['y'])`,
        type: union(a.type, b.type),
        fixed: Boolean(a.fixed || b.fixed),
      }
    }
    case 'resultTernary': {
      const a = kidResult(0)
      const b = kidResult(1)
      return {
        expr: `(data.f ? ${a.expr} : ${b.expr})`,
        type: union(a.type, b.type),
        fixed: Boolean(a.fixed || b.fixed),
      }
    }
    case 'resultSpread': {
      const r = kidResult(0)
      const from = w.fresh('source')
      const name = w.fresh('copied')
      w.at(place).push(`const ${from}: ${t(r.type)} = ${r.expr}`)
      w.at(place).push(`const ${name}: ${t(r.type)} = ${n.v === 0 ? `{ ...${from} }` : `Object.assign({}, ${from})`}`)
      return { expr: name, type: r.type }
    }
    case 'resultGetter': {
      const a = kid(0)
      return { expr: `{ get at(): ${typed(a.type)} { return ${a.expr} } }`, type: a.type, fixed: true }
    }
    case 'resultProto': {
      const a = kid(0)
      const name = w.fresh('proto')
      w.top.push(`const ${name} = { at: ${a.expr} as ${typed(a.type)} }`)
      return { expr: `({ __proto__: ${name} } as unknown as ${t(a.type)})`, type: a.type }
    }
    case 'resultProxy': {
      const r = kidResult(0)
      return {
        expr: `new Proxy(${r.expr} as ${t(r.type)}, { get: (o, k) => (k === 'at' ? ${literal(n.is!)} : Reflect.get(o, k)) })`,
        type: r.type,
        fixed: r.fixed,
      }
    }
    case 'resultThis': {
      const a = kid(0)
      const name = w.fresh('self')
      const ta = typed(a.type)
      w.top.push(`const ${name} = { v: ${a.expr} as ${ta}, go(): ${t(a.type)} { return { at: this.v } } }`)
      if (n.v === 1) w.top.push(`(${name} as { v: string }).v = ${literal(n.is!)}`)
      if (n.v === 2) w.top.push(`${name}.v = ${literal(n.is!)} as string as ${ta}`)
      return { expr: `${name}.go()`, type: a.type }
    }
    case 'resultWrite': {
      const r = kidResult(0)
      const s = kid(1)
      const type = union(r.type, s.type)
      const name = w.fresh('moved')
      const guard = (stmt: string): string => (r.fixed ? `try { ${stmt} } catch {}` : stmt)
      into.push(`const ${name}: ${t(type)} = ${r.expr}`)
      if (n.v === 0) into.push(guard(`${name}.at = ${s.expr}`))
      else if (n.v === 1) into.push(guard(`Object.assign(${name}, { at: ${s.expr} })`))
      else w.at(place).push(guard(`${name}.at = ${s.expr}`))
      return { expr: name, type, fixed: r.fixed }
    }
    case 'resultLyingWrite': {
      const r = kidResult(0)
      const name = w.fresh('moved')
      into.push(`const ${name}: ${t(r.type)} = ${r.expr}`)
      const is = literal(n.is!)
      const guard = (stmt: string): string => (r.fixed ? `try { ${stmt} } catch {}` : stmt)
      if (n.v === 0) {
        const wider = w.fresh('wider')
        into.push(`const ${wider}: { at: string } = ${name}`, guard(`${wider}.at = ${is}`))
      } else if (n.v === 1) into.push(guard(`Object.defineProperty(${name}, 'at', { value: ${is} })`))
      else if (n.v === 2) {
        const poke = w.fresh('poke')
        w.top.push(`const ${poke} = (q: { at: string }) => { q.at = ${is} }`)
        into.push(guard(`${poke}(${name})`))
      } else if (n.v === 3) into.push(guard(`eval(${JSON.stringify(`${name}.at = '${n.is!}'`)})`))
      else w.at(place).push(guard(`(${name} as { at: string }).at = ${is}`))
      // An `at` `defineProperty` makes, where the result inherited it, cannot be written again.
      return { expr: name, type: r.type, fixed: r.fixed || n.v === 1 }
    }
    case 'resultClass': {
      const a = kid(0)
      const name = w.fresh('Made')
      const ta = typed(a.type)
      if (n.v === 0) {
        w.top.push(`class ${name} { at: ${ta} = ${a.expr} }`)
        return { expr: `new ${name}()`, type: a.type }
      }
      w.top.push(`class ${name} { at: ${ta}; constructor(at: ${ta}) { this.at = at } }`)
      return { expr: `new ${name}(${a.expr})`, type: a.type }
    }
  }
  throw new Error(`no result is written by ${n.k}`)
}

/** A statement, kept apart from the one before it where it starts as an expression could go on. */
const statement = (line: string): string => (/^[([`]/.test(line) ? `;${line}` : line)

/** A program as TypeScript source, importing the kernel from `index`. */
export const write = (program: Program, index: string): string => {
  const w = new Writer()
  const { sink, install, body, data, calls, draft } = program
  const fields = [`data: { k: '${data.k}', f: ${data.f} }`]
  let a = '{}'
  let first = ''
  // A move that comes with an edit of a draft: the result as it is, with the edit beside it.
  const edit = '(draft: { f: boolean }) => void (draft.f = !draft.f)'
  const moveType = (to: string): string =>
    draft ? `{ at: ${to}; data: (draft: { f: boolean }) => undefined }` : `{ at: ${to} }`
  /**
   * A handler for `GO`, or the definition's `entered`, which is handed its scope alone: typed where it is written apart
   * from the definition, read in context where it is in it.
   */
  const handler = (n: Node, apart: boolean): Written => {
    const { stmts, value } = w.within(() => (sink === 'move' ? resultOf(w, n, 1) : nameOf(w, n, 1)))
    const verb = sink === 'call' ? 'call, cancel' : 'arm'
    const params =
      install === 'entered'
        ? `({ data, ${verb} })`
        : apart
          ? `(_e: E, { data, ${verb} }: Scope)`
          : `(_e, { data, ${verb} })`
    const returns = !apart ? '' : sink === 'move' ? `: ${moveType(typed(value.type))}` : ': void'
    // A name typed `any` may be the name of a timer set for each key, which the door types as taking a key after it.
    // A call for each key is called with its key, and a name typed `any` as an `arm` is. Taking back `n` first takes
    // back nothing, and reaches it all the same. A `call` handed on is called by the function it is handed to.
    const end =
      sink === 'move'
        ? [draft ? `return { ...(${value.expr}), data: ${edit} }` : `return ${value.expr}`]
        : sink === 'call'
          ? [
              `cancel('n')`,
              `${calls!.handed ? '((on: typeof call) => on' : 'call'}(${value.expr}${calls!.kind === 'each' ? `, 'k'` : value.type === 'any' ? ', undefined as never' : ''})${calls!.handed ? ')(call)' : ''}`,
            ]
          : [`arm(${value.expr}${value.type === 'any' ? ', undefined as never' : ''})`]
    const lines = [...stmts, ...end].map((line) => `    ${statement(line)}`).join('\n')
    return { expr: `${params}${returns} => {\n${lines}\n  }`, type: value.type }
  }
  if (sink === 'initial') {
    if (install === 'fn') {
      const { stmts, value } = w.within(() => nameOf(w, body[0]!, 1))
      const lines = [...stmts, `return ${value.expr}`].map((line) => `    ${statement(line)}`).join('\n')
      fields.push(`initial: (data) => {\n${lines}\n  }`)
    } else fields.push(`initial: ${nameOf(w, body[0]!, 0).expr}`)
  } else {
    fields.push(`initial: 'a'`)
    const apart = install !== 'root' && install !== 'state' && install !== 'entered'
    const h = body.map((n) => handler(n, apart))
    const go = h[0]!.expr
    const returns = sink === 'move' ? moveType(typed(union(...h.map((one) => one.type)))) : 'void'
    switch (install) {
      case 'root':
        fields.push(`on: { GO: ${go} }`)
        break
      case 'state':
        a = `{ on: { GO: ${go} } }`
        break
      case 'named': {
        const name = w.fresh('onGo')
        w.top.push(`const ${name} = ${go}`)
        fields.push(`on: { GO: ${name} }`)
        break
      }
      case 'spreadState': {
        const name = w.fresh('sub')
        w.top.push(`const ${name} = { on: { GO: ${go} } }`)
        a = `{ ...${name} }`
        break
      }
      case 'spreadOn': {
        const name = w.fresh('table')
        w.top.push(`const ${name} = { GO: ${go} }`)
        fields.push(`on: { ...${name} }`)
        break
      }
      case 'spreadDefinition': {
        const name = w.fresh('top')
        w.top.push(`const ${name} = { on: { GO: ${go} } }`)
        first = `...${name},\n  `
        break
      }
      case 'replaced': {
        const name = w.fresh('sub')
        w.top.push(`const ${name}: { on: { GO: (e: E, s: Scope) => ${returns} } } = { on: { GO: ${go} } }`)
        w.top.push(`${name}.on.GO = ${h[1]!.expr}`)
        a = `{ ...${name} }`
        break
      }
      case 'entered':
        fields.push(`entered: ${go}`)
        break
      case 'tableOn': {
        const name = w.fresh('handlers')
        w.top.push(`const ${name} = { x: ${go}, y: ${h[1]!.expr} }`)
        fields.push(`on: { GO: (e, s) => ${name}[s.data.k](e, s) }`)
        break
      }
    }
  }
  fields.push(
    `arms: ({ single }) => ({ u: single({ after: 5, expired: () => undefined }), v: single({ after: 5, expired: () => undefined }) })`,
  )
  // Each call's work is its own, or an ask of `svc`, and its `done` moves to a state only it enters.
  if (calls) {
    const made = (name: string): string =>
      `${calls.kind}(${calls.ask ? `'svc', 'PING', ` : ''}{ ${calls.ask ? '' : 'work: async () => 1, '}done: () => ({ at: '${DONE_TO[name]}' }) })`
    fields.push(`calls: ({ ${calls.kind} }) => ({ ${CALLS.map((name) => `${name}: ${made(name)}`).join(', ')} })`)
  }
  fields.push(`states: { a: ${a}, b: {}, c: {} }`)
  const declared = calls ? `; calls: { ${CALLS.map((name) => `${name}: '${calls.kind}'`).join('; ')} }` : ''
  const net = calls?.ask
    ? `\ntype Net = { here: { svc: { events: never; asks: { PING: { args: {}; answer: string } } } }; peers: {}; views: {} }`
    : ''
  return `import { ${calls?.ask ? 'defineNet' : 'state'} } from '${index}'
import type { Scope as Scoped } from '${index}'
type S = { data: { k: 'x' | 'y'; f: boolean }; arms: { u: 'single'; v: 'single' }${declared}; states: { a: {}; b: {}; c: {} } }
type E = { type: 'GO' }${net}
type Scope = Scoped<S, '', E, never> | Scoped<S, 'a', E, never>
${w.top.map(statement).join('\n')}
export const g = ${calls?.ask ? 'defineNet<Net>().state' : 'state'}<S, E>()({
  ${first}${fields.join(',\n  ')},
})
`
}

/** Every node of a program, each with the program that has another in its place. */
const places = (program: Program): Array<{ node: Node; sort: Sort; put: (n: Node) => Program }> => {
  const out: Array<{ node: Node; sort: Sort; put: (n: Node) => Program }> = []
  const visit = (node: Node, put: (n: Node) => Program): void => {
    out.push({ node, sort: GRAMMAR[node.k]!.sort, put })
    node.kids.forEach((kid, i) => visit(kid, (n) => put({ ...node, kids: node.kids.map((k, j) => (j === i ? n : k)) })))
  }
  program.body.forEach((n, i) => visit(n, (m) => ({ ...program, body: program.body.map((b, j) => (j === i ? m : b)) })))
  return out
}

/** A leaf `n` replaced by one plainer: `any` by a cast that lies, a cast that lies by the literal it is. */
const plainerLeaf = (n: Node, names: readonly string[]): Node | undefined => {
  if (n.k === 'any') return { k: 'lie', v: 0, p: 0, kids: [], is: n.is!, says: names.find((one) => one !== n.is)! }
  if (n.k === 'lie') return { k: 'lit', v: 0, p: 0, kids: [], is: n.is! }
  return undefined
}

/** The programs one step smaller than `program`, or plainer. */
export const shrinkSteps = (program: Program): Program[] => {
  const out: Program[] = []
  if (program.sink !== 'initial' && program.install !== 'root') {
    for (const n of program.body) out.push({ ...program, install: 'root', body: [n] })
    if (program.body.length === 1) out.push({ ...program, install: 'named' })
  }
  if (program.sink === 'initial' && program.install === 'fn') out.push({ ...program, install: 'name' })
  if (program.draft) {
    const { draft: _draft, ...plain } = program
    out.push(plain)
  }
  const names = namesOf(program.sink)
  for (const { node, sort, put } of places(program)) {
    for (const kid of node.kids) {
      const kidSort = GRAMMAR[kid.k]!.sort
      // A node replaced by one of its own of the same sort, a result by `{ at }` of a name it is made of, and a
      // name read from an object by a name the object is made of.
      if (kidSort === sort) out.push(put(kid))
      else if (sort === 'R' && kidSort === 'S' && node.k !== 'at') out.push(put({ k: 'at', v: 0, p: 0, kids: [kid] }))
      else if (sort === 'S' && kidSort === 'O' && kid.k === 'object') for (const held of kid.kids) out.push(put(held))
    }
    if (node.v !== 0) out.push(put({ ...node, v: 0 }))
    if (node.p !== 0) out.push(put({ ...node, p: 0 }))
    const plainer = plainerLeaf(node, names)
    if (plainer) out.push(put(plainer))
  }
  return out
}

/** How many nodes a program has. */
export const sizeOf = (program: Program): number => places(program).length

/**
 * A program as a line: `<sink> <install> <data> <node> ; <node>`, each node `kind.variant@{is>says}(kids)`, where `@`
 * says it is declared in the function body. The sink of a `call` program is `call-<kind>`, with `-ask` after it for the
 * ask form and `-handed` where `GO` hands its `call` on, and of a `move` program whose move comes with an edit of a
 * draft `move-draft`. `decode` reads it back, so a program found failing can be written down.
 */
export const encode = (program: Program): string => {
  const node = (n: Node): string => {
    const names = n.is ? `{${n.is}${n.says ? `>${n.says}` : ''}}` : ''
    const head = `${n.k}${GRAMMAR[n.k]!.variants > 1 ? `.${n.v}` : ''}${n.p ? '@' : ''}${names}`
    return n.kids.length ? `${head}(${n.kids.map(node).join(', ')})` : head
  }
  const { calls } = program
  const sink = calls
    ? [program.sink, calls.kind, ...(calls.ask ? ['ask'] : []), ...(calls.handed ? ['handed'] : [])].join('-')
    : program.draft
      ? `${program.sink}-draft`
      : program.sink
  return `${sink} ${program.install} ${program.data.k}${program.data.f ? 1 : 0} ${program.body.map(node).join(' ; ')}`
}
/** The program a line written by `encode` is. */
export const decode = (line: string): Program => {
  const [written, install, data, ...rest] = line.split(' ')
  const [sink, ...flags] = written!.split('-')
  const kind = sink === 'call' ? flags[0] : undefined
  const text = rest.join(' ')
  let at = 0
  const node = (): Node => {
    const head = /^(\w+)(?:\.(\d+))?(@)?(?:\{(\w+)(?:>(\w+))?\})?/.exec(text.slice(at))
    if (!head || !GRAMMAR[head[1]!]) throw new Error(`no node at ${at} of ${line}`)
    at += head[0].length
    const kids: Node[] = []
    if (text[at] === '(') {
      at++
      for (;;) {
        kids.push(node())
        if (text[at] === ')') break
        if (text.slice(at, at + 2) !== ', ') throw new Error(`no ', ' at ${at} of ${line}`)
        at += 2
      }
      at++
    }
    const [, k, v, p, is, says] = head
    return { k: k!, v: Number(v ?? 0), p: p ? 1 : 0, kids, ...(is ? { is } : {}), ...(says ? { says } : {}) }
  }
  const body = [node()]
  while (text.slice(at, at + 3) === ' ; ') {
    at += 3
    body.push(node())
  }
  if (at !== text.length) throw new Error(`${line} goes on after ${at}`)
  return {
    sink: sink as Sink,
    ...(kind
      ? { calls: { kind: kind as Calls['kind'], ask: flags.includes('ask'), handed: flags.includes('handed') } }
      : {}),
    install: install!,
    ...(flags.includes('draft') ? { draft: true } : {}),
    body,
    data: { k: data![0] as 'x' | 'y', f: data![1] === '1' },
  }
}
/** A program's constructs, without the names it moves to or its data: the class seeds that fail the same way share. */
export const classOf = (program: Program): string =>
  encode(program)
    .replace(/\{\w+(?:>\w+)?\}/g, '')
    .replace(/^(\S+ \S+) \S+ /, '$1 ')

/** An order on programs that shrinking only ever goes down: fewer nodes, then a plainer way in, then plainer nodes. */
const weightOf = (program: Program): readonly number[] => {
  const all = places(program).map(({ node }) => node)
  return [
    sizeOf(program),
    program.install === 'root' || program.install === 'name' ? 0 : 1,
    program.draft ? 1 : 0,
    all.filter((n) => GRAMMAR[n.k]!.sort === 'R' && n.k !== 'at').length,
    all.filter((n) => n.v !== 0).length,
    all.filter((n) => n.p !== 0).length,
    all.filter((n) => n.k === 'any').length * 2 + all.filter((n) => n.k === 'lie').length,
  ]
}
/** Whether `a` is lighter than `b`. */
export const lighter = (a: Program, b: Program): boolean => {
  const [x, y] = [weightOf(a), weightOf(b)]
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! < y[i]!
  return false
}

const INDEX = join(root, 'package', 'index.ts').replaceAll('\\', '/')
/**
 * How many programs one reading takes: TypeScript checks them as one program, and the analyser reads them as one, so
 * a reading costs what making a program costs once and what reading each costs for each. The most a reading spends is
 * a small part of `CPU_CEILING_MS` on the slowest runner the suite runs on.
 */
export const READING = 100

/**
 * Where the kernel put a program's state, whether `GO` moved it (a move to where it was is a move), which of its
 * timers it has armed, which of its calls `GO` launched, and where each of those moved it once its work had settled.
 */
export interface Went {
  readonly at: string
  readonly moved: boolean
  readonly armed: readonly string[]
  readonly called: readonly string[]
  readonly done: ReadonlyArray<{ readonly on: string; readonly to: string }>
}
/** What the kernel did with a program, or why it refused: it would not start it, or said something went wrong. */
type Ran = Went | { readonly refused: string }

/** What became of one program: not compiled, not read, refused by the kernel, or read and run, and how they differ. */
export type Seen =
  | { readonly kind: 'not compiled'; readonly why: string }
  | { readonly kind: 'analyser threw'; readonly why: string }
  | { readonly kind: 'refused'; readonly why: string }
  | {
      readonly kind: 'read'
      readonly graph: StateGraph
      readonly ran: Went
      readonly unsound: Unsound | undefined
    }
/** Whether what became of a program is a failure of the analyser: it threw, or its graph does not name what ran. */
export const fails = (seen: Seen): boolean => seen.kind === 'analyser threw' || (seen.kind === 'read' && !!seen.unsound)
/**
 * The kernel refusing a name a program gave it, which is the one refusal a program the grammar writes may come to: what
 * `initial` gave is no state's name, what a handler gave is no state's, what it armed is no timer's, or what it called
 * is no call's. Anything else
 * the kernel says is a program that never reached what the graph says of it.
 */
export const KERNEL_REFUSED_THE_NAME =
  /^g: .*(?:g has no state \S+|g starts in .*, which is not one of its states|no timer \S+ is declared on it or above it|it calls no \S+, and nor does a state above it)$/

/** An analyser: `analyseGraphs`, or another to set beside it. */
export type Analyser = (
  files: readonly string[],
  options: { readonly tsconfig: string; readonly strict: boolean },
) => ReadonlyMap<string, readonly StateGraph[]>

/** What the analyser reads of each file, read together; where that throws, each alone, saying which throw and why. */
const readEach = (files: readonly string[], analyse: Analyser): Map<string, readonly StateGraph[] | Error> => {
  const options = { tsconfig, strict: true }
  try {
    return new Map(analyse(files, options))
  } catch {
    return new Map(
      files.map((file): [string, readonly StateGraph[] | Error] => {
        try {
          return [file, analyse([file], options).get(file) ?? []]
        } catch (error) {
          return [file, error instanceof Error ? error : new Error(String(error))]
        }
      }),
    )
  }
}

/** Runs `g` on the reference kernel, its clock never moving: started, sent `GO` unless what it reaches is where it starts, and read. */
const runOn = async (file: string, { sink, install }: Program): Promise<Ran> => {
  // A program that does not load is a generator to fix, as one that does not compile is.
  const g = ((await import(pathToFileURL(file).href)) as { g: Def }).g
  const kernel = drive()
  const start = kernel.step({ kind: 'start', ref: 'g', state: g })
  const started = kernel.logs.length
  // An `entered` runs in the step that starts `g`, where nothing takes `GO`. That step enters `a` whatever it does, so
  // only where it ends elsewhere does it say the `entered` moved.
  const entered = install === 'entered'
  const launched = (
    sink === 'initial' ? [] : entered ? start : kernel.step({ kind: 'event', to: 'g', event: { type: 'GO' } })
  ).flatMap((output) => (output.kind === 'launch' ? [output.work] : []))
  const moved = entered
    ? kernel.at('g') !== 'a'
    : kernel.logs.slice(started).some((step) => step.changed['g']?.moved === true)
  const armed = kernel.armed()
  // Each work launched settles, and the `done` that runs says which call it was, and where it moved `g`.
  const called: string[] = []
  const done: Array<{ on: string; to: string }> = []
  for (const work of launched) {
    const before = kernel.logs.length
    kernel.step({ kind: 'settled', work, outcome: { ok: true, value: 'k' } })
    for (const step of kernel.logs.slice(before))
      for (const each of step.handled) {
        if (each.kind !== 'done' || each.ref !== 'g') continue
        called.push(each.name)
        const to = step.changed['g']
        if (to?.moved && to.at !== undefined) done.push({ on: `${each.name} (done)`, to: to.at })
      }
  }
  if (kernel.defects.length) return { refused: kernel.defects.join('; ') }
  const at = kernel.at('g')
  if (at === undefined) return { refused: 'g is not running' }
  return { at, moved, armed, called, done }
}

/**
 * What the graph's defects say is never done: the states never entered, the timers nothing arms and the calls nothing
 * calls, each as a cause (`c is never entered`, `nothing arms u`, `nothing calls n`) or as what follows from one (`…, so
 * nothing enters c; nothing arms v; nothing calls m`).
 */
export const deniedIn = (
  graph: StateGraph,
): {
  readonly states: ReadonlySet<string>
  readonly timers: ReadonlySet<string>
  readonly calls: ReadonlySet<string>
} => {
  const states = new Set<string>()
  const timers = new Set<string>()
  const calls = new Set<string>()
  const listed = (list: string): string[] => list.split(', ').filter((name) => /^\w+$/.test(name))
  for (const { kind, message } of graph.findings) {
    if (kind !== 'defect') continue
    const entered = /^(\w+) is never entered/.exec(message)
    if (entered) states.add(entered[1]!)
    for (const [, list] of message.matchAll(/nothing enters (\w+(?:, \w+)*)/g))
      for (const name of listed(list!)) states.add(name)
    for (const [, list] of message.matchAll(/nothing arms (\w+(?:, \w+)*)/g))
      for (const name of listed(list!)) timers.add(name)
    for (const [, list] of message.matchAll(/nothing calls (\w+(?:, \w+)*)/g))
      for (const name of listed(list!)) calls.add(name)
  }
  return { states, timers, calls }
}
/** The timers a graph says are armed, by name. */
const armedIn = (graph: StateGraph): string[] => graph.arms.map((entry) => entry.name)
/** The calls a graph says can be called, by name. */
const calledIn = (graph: StateGraph): string[] => graph.calls.map((line) => line.slice(0, line.indexOf(':')))

/**
 * Where the graph does not name what the kernel did: what is wrong, said; or nothing, where the graph names it all. A
 * move back to where it was is a move, and is held as any other is.
 */
export interface Unsound {
  readonly said: string
}
export const unsoundness = (program: Program, graph: StateGraph, ran: Went): Unsound | undefined => {
  const denied = deniedIn(graph)
  if (program.sink === 'initial') {
    const read = graph.initials['']
    if (denied.states.has(ran.at))
      return { said: `the kernel starts at ${ran.at}, which the graph says is never entered` }
    if (graph.complete && read !== 'any' && !read?.includes(ran.at))
      return { said: `complete, reads initial ${JSON.stringify(read)}, the kernel starts at ${ran.at}` }
    return undefined
  }
  if (program.sink === 'move') {
    if (!ran.moved) return undefined
    if (denied.states.has(ran.at))
      return {
        said: `${program.install === 'entered' ? 'entered' : 'GO'} moves the kernel to ${ran.at}, which the graph says is never entered`,
      }
    const on = program.install === 'entered' ? 'entered' : 'GO'
    const to = graph.moves.filter((m) => m.on === on).flatMap((m) => m.to)
    if (graph.complete && !to.includes(ran.at))
      return { said: `complete, reads ${on} → ${JSON.stringify(to)}, the kernel moved to ${ran.at}` }
    return undefined
  }
  for (const name of ran.armed) {
    if (denied.timers.has(name)) return { said: `GO arms ${name}, which the graph says nothing arms` }
    if (graph.complete && !armedIn(graph).includes(name))
      return { said: `complete, reads arms ${JSON.stringify(armedIn(graph))}, the kernel armed ${name}` }
  }
  for (const name of ran.called) {
    if (denied.calls.has(name)) return { said: `GO calls ${name}, which the graph says nothing calls` }
    if (graph.complete && !calledIn(graph).includes(name))
      return { said: `complete, reads calls ${JSON.stringify(calledIn(graph))}, the kernel called ${name}` }
  }
  for (const { on, to } of ran.done) {
    if (denied.states.has(to)) return { said: `${on} moves the kernel to ${to}, which the graph says is never entered` }
    const read = graph.moves.filter((m) => m.on === on).flatMap((m) => m.to)
    if (graph.complete && !read.includes(to))
      return { said: `complete, reads ${on} → ${JSON.stringify(read)}, the kernel moved to ${to}` }
  }
  return undefined
}

/** The diagnostics TypeScript gives each file under the fixtures' tsconfig, said in a line each. */
const compile = (files: readonly string[]): ReadonlyMap<string, string> => {
  const parsed = ts.getParsedCommandLineOfConfigFile(
    tsconfig,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, ' '))
      },
    },
  )!
  // A program imports the package by its path, which nothing emits.
  const program = ts.createProgram(files, { ...parsed.options, noEmit: true, rewriteRelativeImportExtensions: false })
  const out = new Map<string, string>()
  for (const file of files) {
    const source = program.getSourceFile(file)!
    const found = [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
    if (found.length) {
      const first = found[0]!
      const line = first.start === undefined ? 0 : source.getLineAndCharacterOfPosition(first.start).line + 1
      out.set(file, `line ${line}: ${ts.flattenDiagnosticMessageText(first.messageText, ' ')}`)
    }
  }
  return out
}

/** Each program written, compiled, read strictly by the analyser, and run on the kernel; in the order given. */
export const examine = async (programs: readonly Program[], analyse: Analyser = analyseGraphs): Promise<Seen[]> => {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'apack-graph-oracle-')))
  try {
    writeFileSync(join(work, 'package.json'), JSON.stringify({ type: 'module' }))
    const files = programs.map((program, i) => {
      const dir = join(work, String(i))
      mkdirSync(dir)
      const file = join(dir, 'states.ts')
      writeFileSync(file, write(program, INDEX))
      return file
    })
    const errors = new Map<string, string>()
    const graphs = new Map<string, readonly StateGraph[] | Error>()
    for (let from = 0; from < files.length; from += READING) {
      const some = files.slice(from, from + READING)
      for (const [file, error] of compile(some)) errors.set(file, error)
      const compiled = some.filter((file) => !errors.has(file))
      if (compiled.length) for (const [file, read] of readEach(compiled, analyse)) graphs.set(file, read)
    }
    const seen: Seen[] = []
    for (const [i, file] of files.entries()) {
      const error = errors.get(file)
      if (error) {
        seen.push({ kind: 'not compiled', why: error })
        continue
      }
      const read = graphs.get(file) ?? []
      if (read instanceof Error) {
        seen.push({ kind: 'analyser threw', why: read.message })
        continue
      }
      if (read.length !== 1)
        throw new Error(
          `the analyser read ${read.length} states in a program that declares one:\n${write(programs[i]!, INDEX)}`,
        )
      const ran = await runOn(file, programs[i]!)
      if ('refused' in ran) seen.push({ kind: 'refused', why: ran.refused })
      else seen.push({ kind: 'read', graph: read[0]!, ran, unsound: unsoundness(programs[i]!, read[0]!, ran) })
    }
    return seen
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * Each failing program made as small as it still fails: every program a step smaller is read together, the lightest
 * that still fails taken, until none does. Programs are shrunk side by side, so each round is one reading.
 */
export const shrink = async (programs: readonly Program[]): Promise<Program[]> => {
  const current = [...programs]
  let open = current.map((_, i) => i)
  while (open.length) {
    const tries = open.map((i) => shrinkSteps(current[i]!).filter((step) => lighter(step, current[i]!)))
    const seen = await examine(tries.flat())
    let at = 0
    const still: number[] = []
    for (const [j, i] of open.entries()) {
      const mine = tries[j]!
      const results = seen.slice(at, at + mine.length)
      at += mine.length
      let best: Program | undefined
      for (const [k, step] of mine.entries()) {
        const one = results[k]!
        if (fails(one) && (!best || lighter(step, best))) best = step
      }
      if (best) {
        current[i] = best
        still.push(i)
      }
    }
    open = still
  }
  return current
}

/** The source of a program, as a failure prints it: the import named as a reader would write it. */
export const shown = (program: Program): string => write(program, '@apackdev/state')
