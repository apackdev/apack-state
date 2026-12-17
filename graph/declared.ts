// What a handler, an `initial` and an `arm` can name, read off TypeScript's declared types, for `@apackdev/state/graph`.
//
// A value is taken to be what its static type says. Each `return` of a function is read for itself, through `?:`,
// `||`, `??`, `&&`, `,`, brackets, `satisfies` and `as const`; a name by the type it was declared with, not the one it
// is narrowed to where it is read; anything else by the type TypeScript gives it there. Where a value is written out
// (a literal, a `const` given one that nothing can write, a helper written in source) it is read as written, which
// says no more than its type and often less. Where a type says less than which state a value names, it is not read
// as saying more: `void`, which a function that returns anything may be given; an `at` a type leaves optional, or
// declares only by an index signature, which a value of a type that leaves `at` out may carry with any name; an
// answer of any object type, which may be `answered(...)` with any move; and a merge (`Object.assign`, or a spread of
// type parameters TypeScript types as their intersection), whose later source may replace an `at` with one its type
// does not declare.
//
// A value whose static type is wrong at run time is outside what is read here, whether a lie made it so (a cast that
// lies, `any`, `eval`, a Proxy, a write through a wider name) or one of TypeScript's own holes (a narrowing kept past
// a call that undoes it, a spread typed as if what it spreads had nothing more), and nothing catches it where it runs.
// Under `strict`, a value made, where it is written, from one declared without a value
// TypeScript checked (`declare`, a declaration file outside the default library and this package) is not read by its
// type (`uncheckedIn`).
import type * as TS from 'typescript'
import { endsOf } from './flow.ts'
import {
  findFlattenedOption,
  flattenObjectLiteral,
  isReadOnlyConst,
  literalOf,
  neverWritten,
  type SpreadCache,
} from './literal.ts'
import {
  constOf,
  inLibrary,
  isAmbient,
  isAnswered,
  isInlineFn,
  isNonComputedProtoProp,
  isObjectFreeze,
  members,
  namedFunction,
  propName,
  resolveAlias,
  shown,
  symbolOfExpr,
  unwrapAssertions,
  unwrapParens,
  where,
  writtenKey,
  type GraphEnv,
} from './types.ts'

export interface ReadWrittenHost {
  readonly env: GraphEnv
  readonly library: TS.SourceFile | undefined
  /** What the state being read knows of the literals it reads: the kernel's `state` is the one its library declares. */
  readonly cache: SpreadCache
  readonly strict: boolean
  readonly path: string
  readonly on: string
  readonly table: string
  addMove(target: string): void
  markAnywhere(reason: string, node: TS.Node): void
}

export interface ReadInitialHost {
  readonly env: GraphEnv
  readonly strict: boolean
  /** What the state being read knows of the literals it reads: the kernel's `state` is the one its library declares. */
  readonly cache: SpreadCache
  readonly path: string
  /** The file the package's `State` is declared in, where it is known: what it declares is the kernel's, not unchecked. */
  readonly library?: TS.SourceFile | undefined
  /** What is read, in a finding: `initial` where nothing else is said. */
  readonly what?: string
  addInitial(target: string, node?: TS.Node): void
  markAny(reason: string, node: TS.Node): void
}

/** How many names, calls and spreads deep a value is followed. */
const DEEPEST = 32

/** What a value may be, where only some of it is returned: the truthy side of `||`, the falsy of `&&`, and so on. */
const TRUTHY = 1
const FALSY = 2
const PRESENT = 4
/** What a value is once awaited: a promise is read as what it gives. */
const AWAITED = 8

/** A value that could not be read: why, said so that it can be fixed, and where. */
interface Unread {
  readonly why: string
  readonly node: TS.Node
  /** Computed from a value declared without one TypeScript checked, under `strict`: no type is read in its place. */
  readonly strict?: true
}
type Names = ReadonlySet<string> | Unread
const isUnread = (names: Names): names is Unread => !(names instanceof Set)
const NONE: ReadonlySet<string> = new Set()

/** What a value was read as where its reading was cut short: by depth, or by reaching one that is still being read. */
interface Partial {
  readonly names: Names
  /** The first of the values being read (`Cuts.reading`) it was cut short at, or `Infinity`. */
  readonly waits: number
  readonly deep: boolean
}
/** How the reading under way has been cut short, as `Partial` says it, and what waits on a value still being read. */
interface Cuts {
  /** How many values are being read, each inside the one before it. */
  reading: number
  waits: number
  deep: boolean
  readonly waiting: Array<{ readonly node: TS.Node; readonly key: string }>
}

interface Reading {
  readonly env: GraphEnv
  readonly strict: boolean
  readonly library: TS.SourceFile | undefined
  readonly cache: SpreadCache
  /** What each value read in the program was read as, where that does not depend on how deep it was reached. */
  readonly memo: Map<TS.Node, Map<string, Names>>
  /** What each value read from this one place was read as, where that was cut short (`Partial`). */
  readonly local: Map<TS.Node, Map<string, Partial>>
  readonly cuts: Cuts
  readonly depth: number
  /** What the names read stand for, in a finding: `state names` or `timer names`. */
  readonly things: string
}

const memos = new WeakMap<SpreadCache, Map<string, Reading['memo']>>()
/**
 * What values read under a cache were read as, for a reading of one kind: what is said of one depends on its kind, and
 * on what the cache knows of the kernel (a `state` of another file is not the kernel's).
 */
const memoOf = (cache: SpreadCache, kind: string): Reading['memo'] => {
  let byKind = memos.get(cache)
  if (!byKind) {
    byKind = new Map()
    memos.set(cache, byKind)
  }
  let memo = byKind.get(kind)
  if (!memo) {
    memo = new Map()
    byKind.set(kind, memo)
  }
  return memo
}

const truthiness = (env: GraphEnv, m: TS.Type): 'truthy' | 'falsy' | 'either' => {
  const { ts, checker } = env
  if (m.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) return 'falsy'
  if (m.isStringLiteral()) return m.value === '' ? 'falsy' : 'truthy'
  if (m.isNumberLiteral()) return m.value === 0 || Number.isNaN(m.value) ? 'falsy' : 'truthy'
  if (m.flags & ts.TypeFlags.BooleanLiteral) return checker.typeToString(m) === 'true' ? 'truthy' : 'falsy'
  if (m.flags & ts.TypeFlags.Object) return 'truthy'
  return 'either'
}

/** A type, or the types a value may be, each of them one that may be read off it. */
type Typed = TS.Type | readonly TS.Type[]
const each = (type: Typed): readonly TS.Type[] => ('flags' in type ? members(type) : type.flatMap(members))
/** How a type, or the types a value may be, is said. */
const said = (env: GraphEnv, type: Typed): string =>
  [...new Set(each(type).map((m) => env.checker.typeToString(m)))].join(' | ')
/** What each value of a type comes to once it is awaited: a type parameter's is said as itself. */
const awaitedOf = (env: GraphEnv, type: Typed): TS.Type[] =>
  each(type).flatMap((m) => (m.flags & env.flags.instantiable ? [m] : members(env.checker.getAwaitedType(m) ?? m)))

/**
 * The members of a type a value of it may be where `mask` holds. `void` is kept whatever the mask: it says only that
 * what is there is not to be used, and a function that returns anything may be given it.
 */
const kept = (env: GraphEnv, type: Typed, mask: number): TS.Type[] =>
  (mask & AWAITED ? awaitedOf(env, type) : each(type)).filter((m) => {
    if (m.flags & env.ts.TypeFlags.Never) return false
    const is = truthiness(env, m)
    if (mask & TRUTHY && is === 'falsy') return false
    if (mask & FALSY && is === 'truthy') return false
    if (mask & PRESENT && m.flags & (env.ts.TypeFlags.Null | env.ts.TypeFlags.Undefined)) return false
    return true
  })

/** Each value an expression may be, through `?:`, `||`, `??`, `&&`, `,`, brackets, `satisfies` and `as const`. */
const leavesOf = (
  ts: GraphEnv['ts'],
  expr: TS.Expression,
  mask: number,
  out: Array<{ readonly expr: TS.Expression; readonly mask: number }>,
): void => {
  // A value that is the result only where it is both truthy and falsy is never the result.
  if (mask & TRUTHY && mask & FALSY) return
  if (ts.isParenthesizedExpression(expr) || ts.isSatisfiesExpression(expr))
    return leavesOf(ts, expr.expression, mask, out)
  if (ts.isAsExpression(expr) && ts.isTypeReferenceNode(expr.type) && expr.type.typeName.getText() === 'const')
    return leavesOf(ts, expr.expression, mask, out)
  if (ts.isConditionalExpression(expr)) {
    leavesOf(ts, expr.whenTrue, mask, out)
    return leavesOf(ts, expr.whenFalse, mask, out)
  }
  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind
    if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
      leavesOf(ts, expr.left, mask | (op === ts.SyntaxKind.BarBarToken ? TRUTHY : PRESENT), out)
      return leavesOf(ts, expr.right, mask, out)
    }
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      leavesOf(ts, expr.left, mask | FALSY, out)
      return leavesOf(ts, expr.right, mask, out)
    }
    if (op === ts.SyntaxKind.CommaToken) return leavesOf(ts, expr.right, mask, out)
  }
  out.push({ expr, mask })
}

// ── Under `strict`: what a value is made from ──────────────────────────────────────────────────────────────────────

const libraries = new WeakMap<TS.Program, TS.SourceFile | null>()
/** The file the package's `State` is declared in: `library`, or the one that declares `answered` and `defineNet`. */
const libraryOf = (env: GraphEnv, given: TS.SourceFile | undefined): TS.SourceFile | undefined => {
  if (given) return given
  let found = libraries.get(env.program)
  if (found === undefined) {
    const { ts } = env
    const declares = (file: TS.SourceFile, name: string): boolean =>
      file.statements.some(
        (s) =>
          (ts.isFunctionDeclaration(s) && s.name?.text === name) ||
          (ts.isVariableStatement(s) &&
            s.declarationList.declarations.some((d) => ts.isIdentifier(d.name) && d.name.text === name)),
      )
    found =
      env.program
        .getSourceFiles()
        .find(
          (file) =>
            !env.program.isSourceFileDefaultLibrary(file) && declares(file, 'answered') && declares(file, 'defineNet'),
        ) ?? null
    libraries.set(env.program, found)
  }
  return found ?? undefined
}

/**
 * The reference to something declared without a value TypeScript checked that `expr` is made from, where it is
 * written: the name it is read off or called on, what is called, what a call whose code is not read is handed, and
 * each operand. A name is what it is given where it is declared (its initializer or default, the value it is taken
 * apart from, the list it loops over). What is assigned to a name later, written under a property or returned by a
 * function is not followed: a helper's code is read for itself (`leafMoves`, `leafNames`). What the package declares
 * is the kernel's.
 */
const uncheckedIn = (r: Reading, expr: TS.Node): TS.Node | undefined => {
  const { ts, checker } = r.env
  const library = libraryOf(r.env, r.library)
  // The package's files are the layers beside the one its `State` is declared in.
  const layers = library && library.fileName.slice(0, library.fileName.lastIndexOf('/'))
  const dir = layers && layers.slice(0, layers.lastIndexOf('/') + 1)
  const unchecked = (decl: TS.Node | undefined): boolean =>
    isAmbient(r.env, decl) &&
    !(dir ? decl!.getSourceFile().fileName.startsWith(dir) : decl!.getSourceFile() === library)
  // Each node once, so a name read many times over, or through itself, is one step.
  const seen = new Set<TS.Node>()
  const first = (nodes: Iterable<TS.Node | undefined>): TS.Node | undefined => {
    for (const node of nodes) {
      const found = node && at(node)
      if (found) return found
    }
    return undefined
  }
  const at = (node: TS.Node): TS.Node | undefined => {
    if (seen.has(node)) return undefined
    seen.add(node)
    if (ts.isIdentifier(node)) {
      const target = resolveAlias(r.env, symbolOfExpr(r.env, node))
      const decl = target?.valueDeclaration ?? target?.declarations?.[0]
      return !decl ? undefined : unchecked(decl) ? node : given(decl)
    }
    if (ts.isPropertyAccessExpression(node)) return at(node.expression)
    if (ts.isElementAccessExpression(node)) return first([node.expression, node.argumentExpression])
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isTaggedTemplateExpression(node)) {
      if (ts.isCallExpression(node) && isAnswered(r.env, node.expression, library, true))
        return node.arguments[1] ? at(node.arguments[1]) : undefined
      const decl = checker.getResolvedSignature(node)?.declaration
      if (unchecked(decl)) return node
      if (decl && 'body' in decl && decl.body) return undefined
      return first(
        ts.isTaggedTemplateExpression(node)
          ? [node.tag, node.template]
          : [node.expression, ...(node.arguments ?? [])].filter((each) => !isInlineFn(ts, each)),
      )
    }
    if (ts.isConditionalExpression(node)) return first([node.whenTrue, node.whenFalse])
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind
      return op === ts.SyntaxKind.CommaToken ||
        (op >= ts.SyntaxKind.FirstAssignment && op <= ts.SyntaxKind.LastAssignment)
        ? at(node.right)
        : first([node.left, node.right])
    }
    if (ts.isTemplateExpression(node)) return first(node.templateSpans.map((span) => span.expression))
    if (ts.isArrayLiteralExpression(node)) return first(node.elements)
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) return at(node.operand)
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAwaitExpression(node) ||
      ts.isSpreadElement(node)
    )
      return at(node.expression)
    return undefined
  }
  /** What a declaration gives its name, where it is written. */
  const given = (decl: TS.Node): TS.Node | undefined => {
    if (ts.isBindingElement(decl)) return (decl.initializer && at(decl.initializer)) ?? taken(decl)
    if (ts.isVariableDeclaration(decl) && ts.isForOfStatement(decl.parent.parent))
      return at(decl.parent.parent.expression)
    return (ts.isVariableDeclaration(decl) || ts.isParameter(decl)) && decl.initializer
      ? at(decl.initializer)
      : undefined
  }
  /** What a name is taken apart from. */
  const taken = (element: TS.BindingElement): TS.Node | undefined => {
    let cur: TS.Node = element
    while (ts.isBindingElement(cur) || ts.isObjectBindingPattern(cur) || ts.isArrayBindingPattern(cur)) cur = cur.parent
    return given(cur)
  }
  return at(expr)
}

/** Under `strict`, what reading `expr` by its type would rely on and TypeScript never checked, and how to fix it. */
const unchecked = (r: Reading, expr: TS.Node, type: Typed): Unread | undefined => {
  if (!r.strict) return undefined
  const from = uncheckedIn(r, expr)
  if (!from) return undefined
  return {
    why: `${shown(expr)} is read off a type declared without a value: it is ${said(r.env, type)}, computed from ${shown(from)}; give that a value TypeScript checks, or leave --strict off`,
    node: expr,
    strict: true,
  }
}

/** What to do about a value read as `type`, by the form it is written in. */
const fixFor = (r: Reading, expr: TS.Node, type: Typed): string => {
  const { ts } = r.env
  if (each(type).some((m) => m.flags & ts.TypeFlags.Any)) return `give it a type that names the ${r.things}`
  const bare = unwrapParens(ts, expr) ?? expr
  if (ts.isIdentifier(bare)) return `annotate ${bare.text} with the ${r.things}, or add as const where it is given one`
  if (ts.isCallExpression(bare) || ts.isNewExpression(bare) || ts.isTaggedTemplateExpression(bare))
    return `annotate the return of ${shown(ts.isTaggedTemplateExpression(bare) ? bare.tag : bare.expression)} with the ${r.things}`
  if (ts.isPropertyAccessExpression(bare) || ts.isElementAccessExpression(bare))
    return `annotate the type of ${shown(bare.expression)} with the ${r.things}, or add as const where it is written`
  return `write it with the ${r.things}, or add as const`
}

/** The names a value of `type` may be: each member a string literal, or what it is, said with how to fix it. */
const namesOfType = (r: Reading, type: Typed, mask: number, expr: TS.Node, what = ''): Names => {
  const names = new Set<string>()
  for (const m of kept(r.env, type, mask)) {
    if (!m.isStringLiteral()) {
      const typeText = said(r.env, type)
      const any = m.flags & r.env.ts.TypeFlags.Void ? ', which may be any value' : ''
      return { why: `${what}${shown(expr)} is ${typeText}${any}; ${fixFor(r, expr, type)}`, node: expr }
    }
    names.add(m.value)
  }
  return names
}
/** The names `expr`, read off `type`, may be, unless under `strict` the value is unchecked. */
const namesOfChecked = (r: Reading, type: Typed, mask: number, expr: TS.Node): Names =>
  unchecked(r, expr, type) ?? namesOfType(r, type, mask, expr)

/**
 * The types a value may be, each as declared rather than as narrowed where it is read: a name's, the one it was declared
 * with; a property's, the one each thing it is read off declares for it, or its index signature; anything else's, and a
 * property one of them declares neither way, the one TypeScript gives it there.
 */
const declaredTypesOf = (r: Reading, expr: TS.Node): readonly TS.Type[] => {
  const { ts, checker } = r.env
  const bare = unwrapParens(ts, expr) ?? expr
  if (ts.isIdentifier(bare)) {
    const symbol = resolveAlias(r.env, symbolOfExpr(r.env, bare))
    if (symbol?.valueDeclaration) return members(checker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration))
  }
  if (ts.isPropertyAccessExpression(bare) || ts.isElementAccessExpression(bare)) {
    const written = ts.isPropertyAccessExpression(bare) ? bare.name.text : writtenKey(r.env, bare.argumentExpression)
    const keyTypes =
      written === undefined && ts.isElementAccessExpression(bare) ? declaredTypesOf(r, bare.argumentExpression) : []
    const keys =
      written !== undefined
        ? [written]
        : keyTypes.length && keyTypes.every((k) => k.isStringLiteral() || k.isNumberLiteral())
          ? [...new Set(keyTypes.map((k) => String((k as TS.LiteralType).value)))]
          : undefined
    if (keys) {
      // Each type once: a key that may be either of two, read off what is read so, is read off each type once.
      const parts = new Set<TS.Type>()
      for (const held of declaredTypesOf(r, bare.expression)) {
        if (held.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return members(checker.getTypeAtLocation(bare))
        if (held.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void | ts.TypeFlags.Never)) continue
        const apparent = checker.getApparentType(held)
        for (const key of keys) {
          const prop = apparent.getProperty(key)
          const type = prop
            ? checker.getTypeOfSymbol(prop)
            : ((/^\d+$/.test(key) ? checker.getIndexTypeOfType(apparent, ts.IndexKind.Number) : undefined) ??
              checker.getIndexTypeOfType(apparent, ts.IndexKind.String))
          // What one of them does not declare may still be there, under structural typing: it is what TypeScript
          // says is read there (unknown, read through `in`; an index signature of a template literal's).
          members(type ?? checker.getTypeAtLocation(bare)).forEach((m) => parts.add(m))
        }
      }
      if (parts.size) return [...parts]
    }
  }
  return members(checker.getTypeAtLocation(bare))
}

const union = (a: Names, b: Names): Names => {
  if (isUnread(a)) return a
  if (isUnread(b)) return b
  return a.size ? (b.size ? new Set([...a, ...b]) : a) : b
}
/**
 * Of two readings of one value, by its type and by its code, what is read: one that could not be read leaves the
 * other, and where both are, the code. It says each value a run of it can give, each read by its own type where it is
 * not written out, so it shows what a type that leaves `at` out hides, and leaves out what TypeScript types a
 * function by and no run gives: a `return` no run ends at, and what a return type annotated wider allows. Under
 * `strict`, code that returns what is unchecked makes it so whatever its type says.
 */
const either = (byType: Names, byCode: Names): Names => {
  if (isUnread(byCode)) return byCode.strict || isUnread(byType) ? byCode : byType
  return byCode
}

const deeper = (r: Reading): Reading => ({ ...r, depth: r.depth + 1 })
/** A value reached too deep: it is not read, and nothing read through it is remembered past this reading. */
const tooDeep = (r: Reading, e: TS.Expression): Unread => {
  r.cuts.deep = true
  return {
    why: `${shown(e)} is ${said(r.env, r.env.checker.getTypeAtLocation(e))}, read through too many names; write it out, or annotate it with the ${r.things}`,
    node: e,
  }
}

/**
 * What `read` makes of `node` read as `key`, made once however many ways lead to it: for the program, or, where a
 * reading through it was cut short by depth, for this reading alone. A value read through itself gives nothing its
 * other ways do not, so what is read of it there is nothing; what is read through that waits on it, and is kept only
 * until it has been read.
 */
const once = (r: Reading, node: TS.Node, key: string, read: () => Names): Names => {
  const { cuts } = r
  const found = r.memo.get(node)?.get(key)
  if (found) return found
  const local = r.local.get(node)?.get(key)
  if (local) {
    cuts.waits = Math.min(cuts.waits, local.waits)
    cuts.deep ||= local.deep
    return local.names
  }
  const mine = (): Map<string, Partial> => {
    let byKey = r.local.get(node)
    if (!byKey) {
      byKey = new Map()
      r.local.set(node, byKey)
    }
    return byKey
  }
  const index = cuts.reading++
  const held = cuts.waiting.length
  const around = { waits: cuts.waits, deep: cuts.deep }
  cuts.waits = Infinity
  cuts.deep = false
  mine().set(key, { names: NONE, waits: index, deep: false })
  const names = read()
  cuts.reading--
  const { waits, deep } = cuts
  // It waits on nothing around it: what was read through it was read without it, and is read again where it is next.
  if (waits >= index) for (const partial of cuts.waiting.splice(held)) r.local.get(partial.node)!.delete(partial.key)
  if (waits < index || deep) mine().set(key, { names, waits: waits < index ? waits : Infinity, deep })
  else {
    mine().delete(key)
    let byKey = r.memo.get(node)
    if (!byKey) {
      byKey = new Map()
      r.memo.set(node, byKey)
    }
    byKey.set(key, names)
  }
  if (waits < index) cuts.waiting.push({ node, key })
  cuts.waits = Math.min(around.waits, waits < index ? waits : Infinity)
  cuts.deep = around.deep || deep
  return names
}

/** The \`const\` a namespace's member is, given a value where it is declared: read as a name of it would be. */
const givenConst = (r: Reading, e: TS.Expression): TS.VariableDeclaration | undefined => {
  const decl = r.env.ts.isPropertyAccessExpression(e) ? constOf(r.env, e) : undefined
  return decl?.initializer && !isAmbient(r.env, decl) ? decl : undefined
}

/**
 * The helper a call is, where its code is read: a function declared with its body that nothing gives another value,
 * or a `const` given a function written out, and not a generator.
 */
const followed = (r: Reading, call: TS.CallExpression): TS.FunctionLikeDeclaration | undefined =>
  followedName(r, call.expression)
/** The function a name is, where its code is read, as `followed` reads the helper a call calls. */
const followedName = (r: Reading, named: TS.Expression): TS.FunctionLikeDeclaration | undefined => {
  const { ts } = r.env
  const callee = unwrapParens(ts, named)
  if (!callee || !ts.isIdentifier(callee)) return undefined
  if (r.depth >= DEEPEST) {
    r.cuts.deep = true
    return undefined
  }
  const symbol = resolveAlias(r.env, symbolOfExpr(r.env, callee))
  // A function declared with overloads is its implementation (`namedFunction`), and one a module exports by default
  // what it exports.
  const fn =
    namedFunction(r.env, symbol) ??
    symbol?.declarations
      ?.map((d) => (ts.isExportAssignment(d) ? unwrapParens(ts, d.expression) : undefined))
      .find((d): d is TS.ArrowFunction | TS.FunctionExpression => isInlineFn(ts, d))
  if (!fn?.body || fn.asteriskToken) return undefined
  if (ts.isFunctionDeclaration(fn) && symbol && !neverWritten(r.env, symbol, fn.name, r.cache)) return undefined
  return fn
}

/** What a value given as a name may be: each name, or what could not be read and how to fix it. */
const namesOf = (r: Reading, expr: TS.Expression, mask: number): Names =>
  once(r, expr, `names ${mask}`, () => namesOfLeaves(r, expr, mask))
const namesOfLeaves = (r: Reading, expr: TS.Expression, mask: number): Names => {
  const leaves: Array<{ readonly expr: TS.Expression; readonly mask: number }> = []
  leavesOf(r.env.ts, expr, mask, leaves)
  let names: Names = NONE
  for (const leaf of leaves) {
    names = union(names, leafNames(r, leaf.expr, leaf.mask))
    if (isUnread(names)) return names
  }
  return names
}

const leafNames = (r: Reading, e: TS.Expression, mask: number): Names => {
  const { ts, checker } = r.env
  if (r.depth > DEEPEST) return tooDeep(r, e)
  if (ts.isStringLiteralLike(e)) return namesOfType(r, checker.getTypeAtLocation(e), mask, e)
  if (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e)) {
    const inner = namesOf(deeper(r), e.expression, mask)
    return isUnread(inner) && !inner.strict ? namesOfChecked(r, checker.getTypeFromTypeNode(e.type), mask, e) : inner
  }
  if (ts.isNonNullExpression(e)) return namesOf(deeper(r), e.expression, mask | PRESENT)
  if (ts.isAwaitExpression(e)) return namesOf(deeper(r), e.expression, mask | AWAITED)
  if (ts.isIdentifier(e)) {
    const symbol = resolveAlias(r.env, symbolOfExpr(r.env, e))
    const decl = symbol?.valueDeclaration
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const &&
      !isAmbient(r.env, decl)
    ) {
      const given = namesOf(deeper(r), decl.initializer, mask)
      if (!isUnread(given) || given.strict) return given
    }
    return namesOfChecked(r, declaredTypesOf(r, e), mask, e)
  }
  if (ts.isCallExpression(e)) {
    if (isObjectFreeze(r.env, e)) return namesOf(deeper(r), e.arguments[0]!, mask)
    const byType = namesOfChecked(r, checker.getTypeAtLocation(e), mask | AWAITED, e)
    const helper = followed(r, e)
    const ends = helper && endsOf(r.env, helper)
    if (!ends) return byType
    let byCode: Names = NONE
    for (const returned of ends.values) byCode = union(byCode, namesOf(deeper(r), returned, mask))
    return either(byType, byCode)
  }
  if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
    const member = givenConst(r, e)
    if (member) {
      const given = namesOf(deeper(r), member.initializer!, mask)
      if (!isUnread(given) || given.strict) return given
    }
    const written = writtenAt(r, e)
    if (written) {
      let names: Names = NONE
      for (const value of written) names = union(names, namesOf(deeper(r), value, mask))
      if (!isUnread(names) || names.strict) return names
    }
    return namesOfChecked(r, declaredTypesOf(r, e), mask, e)
  }
  return namesOfChecked(r, checker.getTypeAtLocation(e), mask, e)
}

/**
 * What is written under a property read off an object written out that nothing can write (`literalOf`): the value
 * under that name, or under each name a key may be. `undefined` where it is not one, or where what is written there
 * is not a value (a getter, a method, a spread that is not read).
 */
const writtenAt = (
  r: Reading,
  e: TS.PropertyAccessExpression | TS.ElementAccessExpression,
): TS.Expression[] | undefined => {
  const { ts } = r.env
  // What an object written out is said to be does not change what it holds.
  const obj = literalOf(r.env, unwrapAssertions(r.env.ts, e.expression), r.cache)
  if (!obj || !ts.isObjectLiteralExpression(obj)) return undefined
  let keys: ReadonlySet<string>
  if (ts.isPropertyAccessExpression(e)) keys = new Set([e.name.text])
  else {
    const read = namesOf(deeper(r), e.argumentExpression, 0)
    if (isUnread(read)) return undefined
    keys = read
  }
  const entries = flattenObjectLiteral(r.env, obj, r.cache)
  const values: TS.Expression[] = []
  for (const key of keys) {
    const found = findFlattenedOption(entries, key)
    if (!found || found.overwrittenByUnread || found.entry.kind !== 'prop') return undefined
    const { node } = found.entry
    if (ts.isPropertyAssignment(node)) values.push(node.initializer)
    else if (ts.isShorthandPropertyAssignment(node)) values.push(node.name)
    else return undefined
  }
  return values
}

/** Where a handler's result goes: `next` is what any handler returns, and `answer` what an ask's handler does. */
type Mode = 'next' | 'answer'

/** The states a result moves to (none where it changes data only), or what could not be read. */
const movesOf = (r: Reading, expr: TS.Expression, mode: Mode, mask: number): Names =>
  once(r, expr, `${mode} ${mask}`, () => movesOfLeaves(r, expr, mode, mask))
const movesOfLeaves = (r: Reading, expr: TS.Expression, mode: Mode, mask: number): Names => {
  const leaves: Array<{ readonly expr: TS.Expression; readonly mask: number }> = []
  leavesOf(r.env.ts, expr, mask, leaves)
  let moves: Names = NONE
  for (const leaf of leaves) {
    moves = union(moves, leafMoves(r, leaf.expr, mode, leaf.mask))
    if (isUnread(moves)) return moves
  }
  return moves
}

/** What every object has, whatever it is made by: a type that requires only these asks nothing an answer lacks. */
const INHERITED = new Set([
  'constructor',
  'toString',
  'toLocaleString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
])
/**
 * Whether no value of a type can be what `answered(...)` makes: an object of its mark, `answer` and `next`. One that
 * is no object cannot (a function is not one either), nor one that requires a property an answer does not have.
 */
const cannotBeAnswered = (r: Reading, m: TS.Type): boolean => {
  const { ts, checker } = r.env
  if (m.flags & ts.TypeFlags.Void) return false
  if (m.flags & r.env.flags.primitive) return true
  if (m.flags & r.env.flags.instantiable) {
    const base = checker.getBaseConstraintOfType(m)
    return Boolean(base && base !== m && members(base).every((b) => cannotBeAnswered(r, b)))
  }
  if (m.flags & r.env.flags.opaque) return false
  if (m.isIntersection()) return m.types.some((part) => cannotBeAnswered(r, part))
  if (m.getCallSignatures().length || m.getConstructSignatures().length) return true
  return m
    .getProperties()
    .some(
      (prop) =>
        !(prop.flags & ts.SymbolFlags.Optional) &&
        prop.name !== 'answer' &&
        prop.name !== 'next' &&
        !prop.name.startsWith('__@') &&
        !INHERITED.has(prop.name),
    )
}

/** What a type declares under a name: its property's type, or its string index signature's. */
const typeUnder = (r: Reading, m: TS.Type, name: string): TS.Type | undefined => {
  const prop = m.getProperty(name)
  return prop ? r.env.checker.getTypeOfSymbol(prop) : r.env.checker.getIndexTypeOfType(m, r.env.ts.IndexKind.String)
}
/** Whether a type declares an `at` every value of it has. */
const requiresAt = (r: Reading, m: TS.Type): boolean => {
  const at = m.getProperty('at')
  return Boolean(at && !(at.flags & r.env.ts.SymbolFlags.Optional))
}

/** How to fix a result read as `type`, by the form it is written in. */
const resultFix = (r: Reading, expr: TS.Node): string => {
  const { ts } = r.env
  const bare = unwrapParens(ts, expr) ?? expr
  const typed = ts.isIdentifier(bare)
    ? `annotate ${bare.text}`
    : ts.isCallExpression(bare) || ts.isNewExpression(bare)
      ? `annotate the return of ${shown(bare.expression)}`
      : ts.isPropertyAccessExpression(bare) || ts.isElementAccessExpression(bare)
        ? `annotate the type of ${shown(bare.expression)}`
        : 'give it a type'
  return `${typed} with an at it must have (at: undefined where it stays), or return an object written out`
}

/**
 * The change an answer comes with, by its type: the one the door typed it with (`AnsweredWith<T, N>`'s `N`), where it
 * was, and its `next` where not.
 */
const nextOf = (r: Reading, m: TS.Type): TS.Type | undefined => {
  const { checker } = r.env
  const library = libraryOf(r.env, r.library)
  const typed = m
    .getProperties()
    .find((prop) => prop.name.startsWith('__@TYPED@') && inLibrary(prop.valueDeclaration?.getSourceFile(), library))
  const tuple = typed && members(checker.getTypeOfSymbol(typed)).find((each) => checker.isTupleType(each))
  const change = tuple && checker.getTypeArguments(tuple as TS.TypeReference)[1]
  return change ?? typeUnder(r, m, 'next')
}

const answerNextOf = (r: Reading, m: TS.Type, text: string, expr: TS.Node): Names => {
  const { ts } = r.env
  const next = m.flags & r.env.flags.opaque ? undefined : nextOf(r, m)
  if (!next || Boolean(next.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
    return {
      why: `the answer ${shown(expr)} is ${text}, which may be answered(...) with a move; return answered(answer), an object written out, or answered(answer, next) where it moves`,
      node: expr,
    }
  return movesOfType(r, next, false, 0, expr)
}

/**
 * Where a result of `type` goes: the `at` of each thing it may be, and for an answer the `next` it may come with.
 * `merged` says the result is a merge of type parameters, which TypeScript types as their intersection.
 */
const movesOfType = (
  r: Reading,
  type: Typed,
  asAnswer: boolean,
  mask: number,
  expr: TS.Node,
  merged = false,
): Names => {
  const { ts, checker } = r.env
  let moves: Names = NONE
  for (const m of kept(r.env, type, mask | PRESENT | AWAITED)) {
    const text = checker.typeToString(m)
    if (m.flags & ts.TypeFlags.Any)
      return { why: `${shown(expr)} is any; give it a type that names the ${r.things} it moves to`, node: expr }
    if (m.flags & ts.TypeFlags.Void)
      return { why: `${shown(expr)} is void, which may be any value; ${resultFix(r, expr)}`, node: expr }
    if (asAnswer) {
      // A value of a type an answer is assignable to may be answered(...), with whatever move it comes with: its
      // `next`. One whose type requires what an answer lacks (including `Forwarded`, which moves nowhere) is the
      // answer it is typed as.
      if (cannotBeAnswered(r, m)) continue
      // The answer a merge holds is read whole, by the change the door typed it with: its brand and its type are
      // parts of one intersection. Each other part may set `next` over it.
      const parts = merged && m.isIntersection() ? m.types : [m]
      const ofAnswer = (part: TS.Type): boolean => isBrandedAnswered(r, part) || isTypedAnswer(r, part)
      for (const part of parts.some(ofAnswer) ? [m, ...parts.filter((part) => !ofAnswer(part))] : parts) {
        moves = union(moves, answerNextOf(r, part, text, expr))
      }
      if (isUnread(moves)) return moves
      continue
    }
    if (m.flags & (ts.TypeFlags.Unknown | r.env.flags.instantiable))
      return {
        why: `${shown(expr)} is ${text}; give it a type whose at names the ${r.things}`,
        node: expr,
      }
    // A value no object is moves nowhere: what it inherits under `at` (a string's method) is refused as no state.
    if (m.flags & r.env.flags.primitive) continue
    // A merge of type parameters takes its `at` from whichever of them has one last: each has to say which.
    const silent =
      merged && m.isIntersection()
        ? m.types.find((part) => !(part.flags & r.env.flags.primitive) && !requiresAt(r, part))
        : undefined
    if (silent)
      return {
        why: `${shown(expr)} is ${text}, a merge in which ${checker.typeToString(silent)} says nothing of at and may replace one; ${resultFix(r, expr)}`,
        node: expr,
      }
    // An `at` a type requires is what a value of it holds. One it leaves optional, or takes only by an index
    // signature, a value of a type that leaves `at` out may carry with any name, with no lie told; and one that
    // declares neither says nothing of it. An intersection whose members conflict (`{ kind: 'a' } & { kind: 'b' }`)
    // has no property because it has no value.
    if (requiresAt(r, m)) {
      moves = union(moves, namesOfType(r, checker.getTypeOfSymbol(m.getProperty('at')!), PRESENT, expr, 'the at of '))
    } else if (m.getProperty('at') || checker.getIndexTypeOfType(m, ts.IndexKind.String)) {
      return {
        why: `${shown(expr)} is ${text}, whose at is not one it must have, and may be any; ${resultFix(r, expr)}`,
        node: expr,
      }
    } else if (!checker.isTypeAssignableTo(m, checker.getNeverType()))
      return { why: `${shown(expr)} is ${text}, which says nothing of at; ${resultFix(r, expr)}`, node: expr }
    if (isUnread(moves)) return moves
  }
  return moves
}

/** Whether a type carries the change the door typed an answer with (`AnsweredWith<T, N>`). */
const isTypedAnswer = (r: Reading, m: TS.Type): boolean => {
  const library = libraryOf(r.env, r.library)
  return m
    .getProperties()
    .some((prop) => prop.name.startsWith('__@TYPED@') && inLibrary(prop.valueDeclaration?.getSourceFile(), library))
}

const isBrandedAnswered = (r: Reading, m: TS.Type): boolean => {
  const library = libraryOf(r.env, r.library)
  return m
    .getProperties()
    .some(
      (prop) =>
        (prop.name.startsWith('__@ANSWERED@') || prop.name.startsWith('__@PREPARED@')) &&
        inLibrary(prop.valueDeclaration!.getSourceFile(), library),
    )
}

/** Whether a result of `type` is read for a move at all: an answer only where it may be `answered(...)`. */
const carries = (r: Reading, type: Typed, mode: Mode): boolean =>
  mode === 'next' ||
  kept(r.env, type, PRESENT | AWAITED).some((m) => {
    if (cannotBeAnswered(r, m)) return false
    if (isBrandedAnswered(r, m)) return true
    const next = m.flags & r.env.flags.opaque ? undefined : nextOf(r, m)
    return (
      !next ||
      kept(r.env, next, PRESENT).some(
        (n) => !(n.flags & r.env.flags.primitive) || Boolean(n.flags & r.env.ts.TypeFlags.Void),
      )
    )
  })
/** What a result read off `type` goes to, unless under `strict` the value is unchecked. */
const movesOfChecked = (r: Reading, type: Typed, mode: Mode, mask: number, expr: TS.Node, merged = false): Names => {
  const strict = carries(r, type, mode) ? unchecked(r, expr, type) : undefined
  return strict ?? movesOfType(r, type, mode === 'answer', mask, expr, merged)
}

/** Whether a call is the default library's `Object.assign`, which copies what each source holds onto the first. */
const isObjectAssign = (env: GraphEnv, expr: TS.CallExpression): boolean => {
  const { ts, checker, program } = env
  const callee = unwrapParens(ts, expr.expression)
  if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'assign') return false
  const decl = checker.getResolvedSignature(expr)?.declaration
  return Boolean(decl && program.isSourceFileDefaultLibrary(decl.getSourceFile()))
}
/** Whether what a call returns is typed as an intersection of type parameters: a merge of what it is given. */
const isMergeOfParameters = (env: GraphEnv, expr: TS.CallExpression): boolean => {
  const { ts, checker } = env
  const decl = checker.getResolvedSignature(expr)?.declaration
  if (!decl || ts.isJSDocSignature(decl)) return false
  const returned = checker.getSignatureFromDeclaration(decl)?.getReturnType()
  // What a promise of one gives is one too: a type parameter's is read off the promise, not awaited.
  const given = members(returned ?? checker.getNeverType()).flatMap((m) =>
    m.symbol?.name === 'Promise' ? [...checker.getTypeArguments(m as TS.TypeReference)] : [m],
  )
  return given.some(
    (m) => m.isIntersection() && m.types.some((part) => Boolean(part.flags & ts.TypeFlags.TypeParameter)),
  )
}

/** Whether an object written out is no `answered(...)`: nothing in it can be the mark one carries, a symbol's. */
const isPlainAnswer = (r: Reading, obj: TS.ObjectLiteralExpression): boolean =>
  obj.properties.every(
    (prop) =>
      !r.env.ts.isSpreadAssignment(prop) &&
      !isNonComputedProtoProp(r.env, prop) &&
      (!prop.name || propName(r.env, prop.name) !== undefined),
  )

/**
 * Where an object written out goes: the `at` it is written with, the last of them winning, and what each spread or
 * name worked out after it may put there; with none of its own, the `at` of what it inherits (`__proto__:`).
 */
const movesOfLiteral = (r: Reading, obj: TS.ObjectLiteralExpression): Names =>
  once(r, obj, 'literal', () => movesOfLiteralOnce(r, obj))
const movesOfLiteralOnce = (r: Reading, obj: TS.ObjectLiteralExpression): Names => {
  const { ts, checker } = r.env
  let own: Names | undefined
  let after: Names = NONE
  let inherited: TS.Expression | undefined
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const source = literalOf(r.env, prop.expression, r.cache)
      const spread =
        source && ts.isObjectLiteralExpression(source)
          ? movesOfLiteral(deeper(r), source)
          : movesOf(deeper(r), prop.expression, 'next', 0)
      // A spread with no `at` leaves the one before it; one with an `at` may replace it.
      after = union(after, spread)
      if (isUnread(after)) return after
      continue
    }
    if (ts.isPropertyAssignment(prop) && isNonComputedProtoProp(r.env, prop)) {
      inherited = prop.initializer
      continue
    }
    const name = prop.name && propName(r.env, prop.name)
    if (name === undefined && prop.name && ts.isComputedPropertyName(prop.name)) {
      // A key that is a symbol or a number is never `at`.
      const keyType = checker.getTypeAtLocation(prop.name.expression)
      if (members(keyType).every((k) => k.flags & (ts.TypeFlags.ESSymbolLike | ts.TypeFlags.NumberLike))) continue
      const keys = namesOf(deeper(r), prop.name.expression, 0)
      if (isUnread(keys) || keys.has('at'))
        return {
          why: `${shown(prop.name)} is ${said(r.env, keyType)}, which may be at; name the key, or give it a type that is not 'at'`,
          node: prop,
        }
      continue
    }
    if (name !== 'at') continue
    after = NONE
    if (ts.isPropertyAssignment(prop)) own = namesOf(deeper(r), prop.initializer, PRESENT)
    else if (ts.isShorthandPropertyAssignment(prop)) own = namesOf(deeper(r), prop.name, PRESENT)
    else if (ts.isGetAccessorDeclaration(prop)) {
      const ends = endsOf(r.env, prop)
      let got: Names = ends ? NONE : { why: `${shown(prop)} ends in a way not settled as written`, node: prop }
      for (const returned of ends?.values ?? []) got = union(got, namesOf(deeper(r), returned, PRESENT))
      own = either(namesOfType(r, checker.getTypeAtLocation(prop), PRESENT, prop, 'the at of '), got)
    } else
      own = {
        why: `the at of ${shown(obj)} is ${said(r.env, checker.getTypeAtLocation(prop))}, a method, not a value; write at: with the ${r.things}`,
        node: prop,
      }
    if (isUnread(own)) return own
  }
  const base = own ?? (inherited ? movesOf(deeper(r), inherited, 'next', 0) : NONE)
  return union(base, after)
}

/**
 * What a `const` is, by what it is given: that alone where nothing writes it after, however it was made, and where
 * something may, that and what its type says, which is read first.
 */
const movesOfGiven = (
  r: Reading,
  e: TS.Expression,
  decl: TS.VariableDeclaration,
  mode: Mode,
  mask: number,
): Names | undefined => {
  const given = movesOf(deeper(r), decl.initializer!, mode, mask)
  if (isUnread(given)) return given.strict ? given : undefined
  if (isReadOnlyConst(r.env, decl, r.cache)) return given
  const byType = movesOfChecked(r, declaredTypesOf(r, e), mode, mask, e)
  return isUnread(byType) ? byType : union(byType, given)
}

const mayBeAnsweredExpr = (r: Reading, raw: TS.Expression): boolean => {
  const { ts, checker } = r.env
  const expr = unwrapParens(ts, raw)!
  if (ts.isObjectLiteralExpression(expr) && isPlainAnswer(r, expr)) return false
  return kept(r.env, checker.getTypeAtLocation(expr), PRESENT).some((m) => !cannotBeAnswered(r, m))
}

/** Moves from a source copied onto an object that may already carry `[ANSWERED]`. */
const movesOfAnswerPatch = (r: Reading, raw: TS.Expression): Names => {
  const { ts, checker } = r.env
  const expr = unwrapParens(ts, raw)!
  if (ts.isObjectLiteralExpression(expr)) return movesOfAnswerLiteral(r, expr, true)
  let moves: Names = NONE
  for (const m of kept(r.env, checker.getTypeAtLocation(expr), PRESENT)) {
    const next = typeUnder(r, m, 'next')
    if (next) moves = union(moves, movesOfType(r, next, false, 0, expr))
  }
  return moves
}

const movesOfAnswerLiteral = (r: Reading, obj: TS.ObjectLiteralExpression, alreadyAnswerable = false): Names => {
  const { ts, checker } = r.env
  let answerable = alreadyAnswerable
  let moves: Names = NONE
  let ownNext: TS.ObjectLiteralElementLike | undefined
  let dynNext: TS.ObjectLiteralElementLike | undefined
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      if (mayBeAnsweredExpr(r, prop.expression)) {
        answerable = true
        moves = union(moves, movesOf(deeper(r), prop.expression, 'answer', 0))
      } else if (answerable) {
        moves = union(moves, movesOfAnswerPatch(r, prop.expression))
      }
      continue
    }
    if (ts.isPropertyAssignment(prop) && isNonComputedProtoProp(r.env, prop)) {
      if (mayBeAnsweredExpr(r, prop.initializer)) {
        answerable = true
        moves = union(moves, movesOf(deeper(r), prop.initializer, 'answer', 0))
      }
      continue
    }
    const name = prop.name && propName(r.env, prop.name)
    if (name === undefined && ts.isComputedPropertyName(prop.name!)) {
      const keyType = checker.getTypeAtLocation(prop.name.expression)
      if (members(keyType).every((k) => k.flags & ts.TypeFlags.NumberLike)) continue
      const maySetSymbol = members(keyType).some((k) =>
        Boolean(k.flags & (ts.TypeFlags.ESSymbolLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown)),
      )
      if (maySetSymbol)
        return {
          why: `${shown(prop.name)} is ${said(r.env, keyType)}, which may set answered(...) or next; return answered(answer) or answered(answer, next)`,
          node: prop,
        }
      const keys = namesOf(deeper(r), prop.name.expression, 0)
      if (isUnread(keys) || keys.has('next')) dynNext = prop
      continue
    }
    if (name === 'next') ownNext = prop
  }
  if (!answerable) return moves
  if (dynNext)
    return {
      why: `${shown(dynNext.name!)} may set next on answered(...); return answered(answer) or answered(answer, next)`,
      node: dynNext,
    }
  if (ownNext) {
    const nextMoves = ts.isPropertyAssignment(ownNext)
      ? movesOf(deeper(r), ownNext.initializer, 'next', 0)
      : ts.isShorthandPropertyAssignment(ownNext)
        ? movesOf(deeper(r), ownNext.name, 'next', 0)
        : {
            why: `the next of ${shown(obj)} cannot be read; return answered(answer) or answered(answer, next)`,
            node: ownNext,
          }
    moves = union(moves, nextMoves)
  }
  return moves
}

const leafMoves = (r: Reading, e: TS.Expression, mode: Mode, mask: number): Names => {
  const { ts, checker } = r.env
  if (r.depth > DEEPEST) return tooDeep(r, e)
  if (ts.isAsExpression(e) || ts.isTypeAssertionExpression(e)) {
    const inner = movesOf(deeper(r), e.expression, mode, mask)
    return isUnread(inner) && !inner.strict
      ? movesOfChecked(r, checker.getTypeFromTypeNode(e.type), mode, mask, e)
      : inner
  }
  if (ts.isNonNullExpression(e)) return movesOf(deeper(r), e.expression, mode, mask | PRESENT)
  if (ts.isAwaitExpression(e)) return movesOf(deeper(r), e.expression, mode, mask)
  if (ts.isObjectLiteralExpression(e)) {
    if (mode === 'next') return movesOfLiteral(r, e)
    return isPlainAnswer(r, e) ? NONE : movesOfAnswerLiteral(r, e)
  }
  if (ts.isIdentifier(e)) {
    const symbol = resolveAlias(r.env, symbolOfExpr(r.env, e))
    const decl = symbol?.valueDeclaration
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const &&
      !isAmbient(r.env, decl)
    ) {
      const written = movesOfGiven(r, e, decl, mode, mask)
      if (written) return written
    }
    return movesOfChecked(r, declaredTypesOf(r, e), mode, mask, e)
  }
  if (ts.isCallExpression(e)) {
    if (isAnswered(r.env, e.expression, r.library, true) && mode === 'answer') {
      const [first, next] = e.arguments
      if (first && !ts.isSpreadElement(first)) {
        if (!next) return NONE
        if (!ts.isSpreadElement(next)) return movesOf(deeper(r), next, 'next', 0)
      }
      return {
        why: `${shown(e)} is ${checker.typeToString(checker.getTypeAtLocation(e))}, given no change to read; write answered(answer) or answered(answer, next)`,
        node: e,
      }
    }
    // What `Object.assign` makes takes its `at` (or `next` in `answers`) from whichever source sets it last.
    if (isObjectAssign(r.env, e)) {
      let moves: Names = NONE
      let answerable = false
      for (const source of e.arguments) {
        if (ts.isSpreadElement(source))
          return {
            why: `${shown(source)} is ${checker.typeToString(checker.getTypeAtLocation(source.expression))}, spread into Object.assign; write each source out`,
            node: source,
          }
        if (mode === 'next') {
          moves = union(moves, movesOf(deeper(r), source, 'next', 0))
        } else if (mayBeAnsweredExpr(r, source)) {
          answerable = true
          moves = union(moves, movesOf(deeper(r), source, 'answer', 0))
        } else if (answerable) {
          moves = union(moves, movesOfAnswerPatch(r, source))
        }
        if (isUnread(moves)) return moves
      }
      return moves
    }
    const merged = isMergeOfParameters(r.env, e)
    if (isObjectFreeze(r.env, e)) return movesOf(deeper(r), e.arguments[0]!, mode, mask)
    const byType = movesOfChecked(r, checker.getTypeAtLocation(e), mode, mask, e, merged)
    const helper = followed(r, e)
    const ends = helper && endsOf(r.env, helper)
    if (!ends) return byType
    let byCode: Names = NONE
    for (const returned of ends.values) byCode = union(byCode, movesOf(deeper(r), returned, mode, mask))
    return either(byType, byCode)
  }
  if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
    const member = givenConst(r, e)
    if (member) {
      const given = movesOfGiven(r, e, member, mode, mask)
      if (given) return given
    }
    const written = writtenAt(r, e)
    if (written) {
      let moves: Names = NONE
      for (const value of written) moves = union(moves, movesOf(deeper(r), value, mode, mask))
      if (!isUnread(moves) || moves.strict) return moves
    }
    return movesOfChecked(r, declaredTypesOf(r, e), mode, mask, e)
  }
  return movesOfChecked(r, checker.getTypeAtLocation(e), mode, mask, e)
}

const readingOf = (
  env: GraphEnv,
  strict: boolean,
  library: TS.SourceFile | undefined,
  cache: SpreadCache,
  things: string,
): Reading => ({
  env,
  strict,
  library,
  cache,
  memo: memoOf(cache, `${strict} ${things}`),
  local: new Map(),
  cuts: { reading: 0, waits: Infinity, deep: false, waiting: [] },
  depth: 0,
  things,
})

/**
 * Where a handler goes by what its function returns: each value it returns, read as `movesOf` reads it. One of
 * `answers` returns its answer, and goes somewhere only as an answer that comes with a change (`answered`).
 */
export const readWritten = (fn: TS.FunctionLikeDeclaration, host: ReadWrittenHost): void => {
  const r = readingOf(host.env, host.strict, host.library, host.cache, 'state names')
  const mode: Mode = host.table === 'answers' ? 'answer' : 'next'
  const ends = endsOf(host.env, fn)
  if (!ends) {
    host.markAnywhere(
      `could not statically read moves of ${where(host.path, host.on)}: ${shown(fn)} ends in a way not settled as written`,
      fn,
    )
    return
  }
  for (const returned of ends.values) {
    const moves = movesOf(r, returned, mode, 0)
    if (isUnread(moves))
      host.markAnywhere(`could not statically read moves of ${where(host.path, host.on)}: ${moves.why}`, moves.node)
    else for (const target of moves) host.addMove(target)
  }
}

const readNames = (value: TS.Expression, host: ReadInitialHost): void => {
  const r = readingOf(
    host.env,
    host.strict,
    host.library,
    host.cache,
    host.what === 'arm' ? 'timer names' : host.what === 'call' ? 'call names' : 'state names',
  )
  const names = namesOf(r, value, 0)
  if (isUnread(names))
    host.markAny(`could not statically read ${where(host.path, host.what ?? 'initial')}: ${names.why}`, names.node)
  else for (const name of names) host.addInitial(name, value)
}

/** Every name a function `initial` can return, each value it returns read as `namesOf` reads it. */
export const readInitialWritten = (fn: TS.FunctionLikeDeclaration, host: ReadInitialHost): void => {
  const { ts, checker } = host.env
  const ends = endsOf(host.env, fn)
  // One that may end without a `return` that gives a value, or return what may be `undefined`, gives no name there.
  const nothing = (value: TS.Expression): boolean =>
    members(checker.getTypeAtLocation(value)).some((m) => m.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void))
  if (!ends || ends.falls || ends.bare || ends.values.some(nothing)) {
    const returned = checker.getSignatureFromDeclaration(fn)?.getReturnType()
    host.markAny(
      `could not statically read ${where(host.path, host.what ?? 'initial')}: ${shown(fn)} ${ends ? `returns ${returned ? checker.typeToString(returned) : 'nothing'}, which is no name where it ends without one; return a state name on every path` : 'ends in a way not settled as written'}`,
      fn,
    )
    return
  }
  for (const returned of ends.values) readNames(returned, host)
}

/** Every name a value given as one may be: an `initial` given as a value, and the timer `arm` is given. */
export const readValueNames = (value: TS.Expression, host: ReadInitialHost): void => readNames(value, host)
