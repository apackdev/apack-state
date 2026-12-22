// What an object or array written out as a `const` holds, read where it is written, for `@apackdev/state/graph`. A
// `const` literal is read as written only where nothing can write it: every name for it is a read, its spread, or what
// the kernel is handed (a definition, a table entry's options, what a handler or table builder returns), none is
// exported unless every object in it is frozen, and its getters and setters write none of it. Any other use may hand
// it to code that writes it, so what it holds is then only what its type says. A name or a property is read by the
// type it is declared with where something may have written it since TypeScript narrowed it.
import type * as TS from 'typescript'
import type { TsModule } from './program.ts'
import {
  constOf,
  enclosingFunction,
  isDeclName,
  isNonComputedProtoProp,
  isObjectFreeze,
  isPureTypeNode,
  isStateDefinitionCall,
  isUntrustedStateBuilderCall,
  members,
  propName,
  real,
  resolveAlias,
  symbolOfExpr,
  unwrapAssertions,
  unwrapParens,
  writtenKey,
  type GraphEnv,
} from './types.ts'

/** How many `const`s and spreads deep a literal is followed. */
const DEEPEST = 64

export interface SpreadCache {
  /** The file the kernel's `State` is declared in, where known: another file's `state()` is not the kernel's. */
  readonly library: TS.SourceFile | undefined
  /** Each `const` asked about, and whether nothing can write it. */
  readonly readOnly: Map<TS.VariableDeclaration, boolean>
  /** Each file's identifiers by their text, gathered once for every name asked about in it. */
  readonly names: Map<TS.SourceFile, Map<string, TS.Identifier[]>>
  readonly flattened: Map<TS.ObjectLiteralExpression, readonly FlattenedEntry[]>
  /** Each object asked about, and whether it is a state's (`isStateObject`). */
  readonly stateObjects: Map<TS.Node, boolean>
  /** Memoized existential state-object checks (`mayBeStateObject`). */
  readonly mayBeState: Map<TS.Node, boolean>
  /** Memoized existential `states`-table checks (`mayBeStatesTable`). */
  readonly mayBeTable: Map<TS.Node, boolean>
  /** Memoized existential container-read checks targeting a state object (`mayBeReadFromContainer(..., false)`). */
  readonly mayBeStateBox: Map<TS.Node, boolean>
  /** Memoized existential container-read checks targeting a `states` table (`mayBeReadFromContainer(..., true)`). */
  readonly mayBeTableBox: Map<TS.Node, boolean>
  /** Each list of names asked about, and the names it holds (`keysOf`). */
  readonly keys: Map<TS.Node, readonly string[] | undefined>
  /** Each table of declarations, and what it does with what it is handed (`tableUses`). */
  readonly written: Map<TableFn, TableUses>
  /** Each binding asked about, and whether nothing gives it another value after it is declared (`isUnassigned`). */
  readonly unassigned: Map<TS.Symbol, boolean>
  /** Internal probe state used by `untrustedBuilderOf` to test whether untrusted builders were the sole refusal reason. */
  readonly probeUntrusted?: { builder: TS.Expression | undefined }
}

export const createSpreadCache = (library: TS.SourceFile | undefined): SpreadCache => ({
  library,
  readOnly: new Map(),
  names: new Map(),
  flattened: new Map(),
  stateObjects: new Map(),
  mayBeState: new Map(),
  mayBeTable: new Map(),
  mayBeStateBox: new Map(),
  mayBeTableBox: new Map(),
  keys: new Map(),
  written: new Map(),
  unassigned: new Map(),
})

export type FlattenedEntry =
  | {
      readonly kind: 'prop'
      readonly name: string
      readonly node: TS.PropertyAssignment | TS.ShorthandPropertyAssignment | TS.MethodDeclaration
      readonly fromSpread: boolean
    }
  | {
      /** An entry of a name whose value is not what is written: a getter or setter. */
      readonly kind: 'accessor'
      readonly name: string
      readonly node: TS.AccessorDeclaration
      readonly fromSpread: boolean
    }
  | {
      readonly kind: 'unread'
      readonly node: TS.ObjectLiteralElementLike
      readonly fromSpread: boolean
    }

const isConstAssertion = (ts: TsModule, node: TS.Node): node is TS.AsExpression | TS.TypeAssertion =>
  (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
  ts.isTypeReferenceNode(node.type) &&
  ts.isIdentifier(node.type.typeName) &&
  node.type.typeName.text === 'const'

/** Strips what leaves a value as it is: brackets, `satisfies` and `as const`. */
export const unwrapTransparent = (ts: TsModule, node: TS.Node | undefined): TS.Node | undefined => {
  let cur = node
  while (cur && (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur) || isConstAssertion(ts, cur)))
    cur = cur.expression
  return cur
}

/** Strips what leaves a value as it is, and `Object.freeze(...)`, which returns what it is given. */
export const unwrapTransparentOrFreeze = (env: GraphEnv, node: TS.Node | undefined): TS.Node | undefined => {
  let cur = node
  while (cur) {
    cur = unwrapTransparent(env.ts, cur)
    if (cur && isObjectFreeze(env, cur)) cur = cur.arguments[0]
    else break
  }
  return cur
}

const isExported = (ts: TsModule, decl: TS.VariableDeclaration): boolean => {
  const statement = decl.parent.parent
  if (ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
    return true
  // A script's top-level names are the realm's: any other script reaches them.
  return !ts.isExternalModule(decl.getSourceFile()) && ts.isSourceFile(statement.parent)
}

/** Whether every object written in `node` is frozen, so that nothing can write any of it. */
const isDeeplyFrozen = (env: GraphEnv, node: TS.Node | undefined, depth = 0): boolean => {
  const { ts } = env
  const cur = unwrapTransparent(ts, node)
  if (!cur || depth > DEEPEST) return false
  if (ts.isObjectLiteralExpression(cur) || ts.isArrayLiteralExpression(cur)) return false
  // What a function holds is not read as data.
  if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) return true
  if (!isObjectFreeze(env, cur)) {
    const type = env.checker.getTypeAtLocation(cur)
    return real(env, type).every((m) => Boolean(m.flags & env.flags.primitive))
  }
  const inner = unwrapTransparent(ts, cur.arguments[0])
  if (!inner) return false
  if (ts.isArrayLiteralExpression(inner))
    return inner.elements.every((el) => !ts.isSpreadElement(el) && isDeeplyFrozen(env, el, depth + 1))
  if (!ts.isObjectLiteralExpression(inner)) return false
  return inner.properties.every(
    (p) =>
      (ts.isPropertyAssignment(p) && isDeeplyFrozen(env, p.initializer, depth + 1)) ||
      (ts.isShorthandPropertyAssignment(p) && isDeeplyFrozen(env, p.name, depth + 1)) ||
      ts.isMethodDeclaration(p),
  )
}

const namesIn = (env: GraphEnv, file: TS.SourceFile, cache: SpreadCache): Map<string, TS.Identifier[]> => {
  let found = cache.names.get(file)
  if (found) return found
  found = new Map()
  const into = found
  const visit = (node: TS.Node): void => {
    if (env.ts.isIdentifier(node)) {
      const list = into.get(node.text)
      if (list) list.push(node)
      else into.set(node.text, [node])
    }
    env.ts.forEachChild(node, visit)
  }
  visit(file)
  cache.names.set(file, found)
  return found
}

/**
 * Whether a comparison reads an object without running code of its own: `===` and `!==` never do; `==` and `!=` do not
 * against `null` or `undefined`, and against anything else may make it a primitive (`valueOf`, `toString`,
 * `Symbol.toPrimitive`); `in` looks at the keys of what is on its right, and has a key, never an object, on its left.
 * `instanceof` hands what is on its left to the `Symbol.hasInstance` of what is on its right.
 */
const comparesWithoutRunning = (env: GraphEnv, p: TS.BinaryExpression, top: TS.Node): boolean => {
  const { ts } = env
  switch (p.operatorToken.kind) {
    case ts.SyntaxKind.EqualsEqualsEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsEqualsToken:
      return true
    case ts.SyntaxKind.EqualsEqualsToken:
    case ts.SyntaxKind.ExclamationEqualsToken: {
      const other = p.left === top ? p.right : p.left
      const nothing = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void
      return members(env.checker.getTypeAtLocation(other)).every((m) => Boolean(m.flags & nothing))
    }
    case ts.SyntaxKind.InKeyword:
      return true
    default:
      return false
  }
}

/**
 * Whether a call is the kernel's `state()(...)`, given a definition: one of the file the kernel's `State` is declared
 * in (`SpreadCache.library`), where the cache was made knowing it. Any other file may declare a `State` and a `state`
 * of its own, which writes what it is handed.
 */
const isKernelCall = (env: GraphEnv, call: TS.CallExpression, cache: SpreadCache): boolean => {
  if (isStateDefinitionCall(env, call, cache.library)) return true
  if (cache.probeUntrusted && isUntrustedStateBuilderCall(env, call, cache.library)) {
    cache.probeUntrusted.builder ??= call.expression
    return true
  }
  return false
}

/** The tables of declarations a builder returns, each entry made by what the table is handed. */
const TABLES: ReadonlySet<string> = new Set(['starts', 'loads', 'follows', 'calls', 'arms', 'holds'])
/** The state's own work, made by what its key is handed, from one object of options. */
const OWN_WORK: ReadonlySet<string> = new Set(['write', 'run'])
/** Builders whose returned table and entry option objects stay inside the kernel (`answers`'s `done` returns to the asker, so `'answers'` is excluded from `TABLES`). */
const BUILDER_TABLES: ReadonlySet<string> = new Set([...TABLES, ...OWN_WORK, 'answers'])
/** The tables a state's handlers are written in, each of which returns what happens next. */
const HANDLER_TABLES: ReadonlySet<string> = new Set(['on', 'internal'])
/** The handlers written in a declaration's options or a timer's entry, each of which returns what happens next. */
const ENTRY_HANDLERS: ReadonlySet<string> = new Set(['done', 'progress', 'updated', 'expired', 'acquired', 'failed'])

/** The node a value is where it is written, past the brackets and what it is said to be around it. */
const outermost = (env: GraphEnv, node: TS.Node): TS.Node => {
  const { ts } = env
  let cur = node
  while (
    cur.parent &&
    (ts.isParenthesizedExpression(cur.parent) ||
      ts.isSatisfiesExpression(cur.parent) ||
      ts.isAsExpression(cur.parent) ||
      ts.isTypeAssertionExpression(cur.parent))
  )
    cur = cur.parent
  return cur
}

/**
 * Whether what a function returns goes to the kernel and to nothing else: a table builder of a state, whose table is
 * frozen as the definition is built, or a handler that returns what happens next, which the kernel reads. What any
 * other function in a definition returns goes to whoever calls it: an answer to the asker, what `args` or `work`
 * returns to what is asked or to `done`, a function in `data` to every handler. And what an `async` function returns is
 * awaited, which runs its `then`.
 */
const returnsToKernel = (env: GraphEnv, fn: TS.SignatureDeclaration, cache: SpreadCache, depth: number): boolean => {
  const { ts } = env
  if (depth >= DEEPEST) return false
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn) && !ts.isMethodDeclaration(fn)) return false
  if (ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async || fn.asteriskToken) return false
  const at = ts.isMethodDeclaration(fn) ? fn : outermost(env, fn)
  const prop = ts.isMethodDeclaration(at)
    ? at
    : at.parent && ts.isPropertyAssignment(at.parent) && at.parent.initializer === at
      ? at.parent
      : undefined
  if (!prop || !ts.isObjectLiteralExpression(prop.parent)) return false
  const key = propName(env, prop.name)
  if (key === undefined) return false
  const obj = prop.parent
  if (BUILDER_TABLES.has(key)) return isStateObject(env, obj, cache, depth)
  const placed = outermost(env, obj)
  const holder = placed.parent
  if (!holder) return false
  if (ts.isPropertyAssignment(holder) && holder.initializer === placed) {
    const table = propName(env, holder.name)
    if (table !== undefined && HANDLER_TABLES.has(table))
      return ts.isObjectLiteralExpression(holder.parent) && isStateObject(env, holder.parent, cache, depth + 1)
    // A timer's `expired`, in its entry of its state's `arms`.
    return key === 'expired' && isArmsTable(env, holder.parent, cache, depth + 1)
  }
  return (
    ENTRY_HANDLERS.has(key) &&
    ts.isCallExpression(holder) &&
    holder.arguments.includes(placed as TS.Expression) &&
    (isTableEntry(env, holder, cache, depth, TABLES) || isOwnWork(env, holder, cache, depth))
  )
}

/** Whether an object written out is the `arms` of a state, each of whose entries is a timer's. */
const isArmsTable = (env: GraphEnv, table: TS.Node, cache: SpreadCache, depth: number): boolean => {
  const { ts } = env
  if (!ts.isObjectLiteralExpression(table)) return false
  const placed = outermost(env, table)
  const holder = placed.parent
  return Boolean(
    holder &&
    ts.isPropertyAssignment(holder) &&
    holder.initializer === placed &&
    propName(env, holder.name) === 'arms' &&
    isStateObject(env, holder.parent, cache, depth + 1),
  )
}

/**
 * Whether a call is a state's own `write` or `run`, made by what its key is handed, in a definition the kernel is
 * given.
 */
const isOwnWork = (env: GraphEnv, call: TS.CallExpression, cache: SpreadCache, depth: number): boolean => {
  const { ts } = env
  const fn = outermost(env, call).parent
  if (!fn || !ts.isArrowFunction(fn) || !fn.parent || !ts.isPropertyAssignment(fn.parent)) return false
  const kind = propName(env, fn.parent.name)
  return (
    kind !== undefined &&
    OWN_WORK.has(kind) &&
    madeByHelper(env, call.expression, fn, kind as TableKind, cache) &&
    depth < DEEPEST &&
    isStateObject(env, fn.parent.parent, cache, depth + 1)
  )
}

/**
 * Whether a call is an entry of a table of declarations, made by what the table is handed, in a definition the kernel
 * is given (a function written so anywhere else is called by whoever has it).
 */
const isTableEntry = (
  env: GraphEnv,
  call: TS.CallExpression,
  cache: SpreadCache,
  depth: number,
  allowed: ReadonlySet<string>,
): boolean => {
  const { ts } = env
  const named = call.parent
  const body = named && ts.isPropertyAssignment(named) && named.initializer === call ? named.parent : undefined
  let table: TS.Node | undefined = body?.parent
  while (table && ts.isParenthesizedExpression(table)) table = table.parent
  if (!table || !ts.isArrowFunction(table) || !table.parent || !ts.isPropertyAssignment(table.parent)) return false
  const kind = propName(env, table.parent.name)
  return (
    kind !== undefined &&
    allowed.has(kind) &&
    madeByHelper(env, call.expression, table, kind as TableKind, cache) &&
    depth < DEEPEST &&
    isStateObject(env, table.parent.parent, cache, depth + 1)
  )
}

/**
 * Whether an object written out is a state's: the definition the kernel is given, one of the states written in one,
 * or a `const` nothing can write whose every name is spread into one of those.
 */
const isStateObject = (env: GraphEnv, obj: TS.Node, cache: SpreadCache, depth: number): boolean => {
  const { ts } = env
  if (depth > DEEPEST) return false
  let cur = obj
  while (cur.parent && (ts.isParenthesizedExpression(cur.parent) || ts.isSatisfiesExpression(cur.parent)))
    cur = cur.parent
  const known = cache.stateObjects.get(cur)
  if (known !== undefined) return known
  // Asked again while it is being answered, through spreads of one another, it is not known to be.
  cache.stateObjects.set(cur, false)
  const answer = isStateObjectAt(env, cur, cache, depth)
  cache.stateObjects.set(cur, answer)
  return answer
}

const isStateObjectAt = (env: GraphEnv, cur: TS.Node, cache: SpreadCache, depth: number): boolean => {
  const { ts } = env
  const p = cur.parent
  if (!p) return false
  if (ts.isCallExpression(p)) return p.arguments.includes(cur as TS.Expression) && isKernelCall(env, p, cache)
  if (ts.isPropertyAssignment(p) && p.initializer === cur) {
    const states = p.parent.parent
    return (
      ts.isPropertyAssignment(states) &&
      propName(env, states.name) === 'states' &&
      isStateObject(env, states.parent, cache, depth + 1)
    )
  }
  if (ts.isVariableDeclaration(p) && p.initializer === cur && ts.isIdentifier(p.name)) {
    if (!(ts.getCombinedNodeFlags(p) & ts.NodeFlags.Const) || isExported(ts, p)) return false
    const symbol = env.checker.getSymbolAtLocation(p.name)
    const refs = (namesIn(env, p.getSourceFile(), cache).get(p.name.text) ?? []).filter(
      (ref) => ref !== p.name && resolveAlias(env, symbolOfExpr(env, ref)) === symbol,
    )
    return (
      refs.length > 0 &&
      refs.every((ref) => {
        const spread = ref.parent
        return ts.isSpreadAssignment(spread) && isStateObject(env, spread.parent, cache, depth + 1)
      })
    )
  }
  return false
}

const unwrapStateHolder = (env: GraphEnv, node: TS.Node): TS.Node => {
  const { ts } = env
  let cur = node
  for (;;) {
    const p = cur.parent as TS.Node | undefined
    if (!p) return cur
    if (
      ((ts.isParenthesizedExpression(p) ||
        ts.isAsExpression(p) ||
        ts.isTypeAssertionExpression(p) ||
        ts.isSatisfiesExpression(p) ||
        ts.isNonNullExpression(p)) &&
        p.expression === cur) ||
      (ts.isConditionalExpression(p) && p.condition !== cur) ||
      (ts.isBinaryExpression(p) &&
        (p.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
          p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          (p.operatorToken.kind === ts.SyntaxKind.CommaToken && p.right === cur))) ||
      (ts.isCallExpression(p) && isObjectFreeze(env, p) && p.arguments[0] === cur)
    ) {
      cur = p
      continue
    }
    return cur
  }
}

const valueRefsInFile = (env: GraphEnv, decl: TS.VariableDeclaration, cache: SpreadCache): TS.Identifier[] => {
  const { ts } = env
  if (!ts.isIdentifier(decl.name)) return []
  const symbol = env.checker.getSymbolAtLocation(decl.name)
  return (namesIn(env, decl.getSourceFile(), cache).get(decl.name.text) ?? []).filter(
    (ref) =>
      ref !== decl.name &&
      !isPureTypeNode(ts, ref.parent) &&
      !ts.isQualifiedName(ref.parent) &&
      !ts.isTypeQueryNode(ref.parent) &&
      resolveAlias(env, symbolOfExpr(env, ref)) === symbol,
  )
}

interface MayBeWalk {
  readonly seenState: Set<TS.Node>
  readonly seenTable: Set<TS.Node>
  readonly seenStateBox: Set<TS.Node>
  readonly seenTableBox: Set<TS.Node>
  hitCycle: boolean
}

const newMayBeWalk = (): MayBeWalk => ({
  seenState: new Set(),
  seenTable: new Set(),
  seenStateBox: new Set(),
  seenTableBox: new Set(),
  hitCycle: false,
})

/**
 * Negative-polarity existential check: whether any slot nested arbitrarily deep inside container `node` (through
 * objects, arrays, spreads, or variables, under static or dynamic keys) may be extracted via one or more property or
 * element reads and reach a state-object (`asTable === false`) or `states`-table (`asTable === true`) position.
 */
const mayBeReadFromContainer = (
  env: GraphEnv,
  node: TS.Node,
  asTable: boolean,
  cache: SpreadCache,
  depth: number,
  walk: MayBeWalk,
): boolean => {
  if (depth > DEEPEST) return true
  const cur = unwrapStateHolder(env, node)
  const memo = asTable ? cache.mayBeTableBox : cache.mayBeStateBox
  const known = memo.get(cur)
  if (known !== undefined) return known
  const seen = asTable ? walk.seenTableBox : walk.seenStateBox
  if (seen.has(cur)) {
    walk.hitCycle = true
    return false
  }
  seen.add(cur)
  const before = walk.hitCycle
  let answer = false
  try {
    const { ts } = env
    const p = cur.parent
    if (p) {
      if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === cur) {
        answer =
          (asTable
            ? mayBeStatesTable(env, p, cache, depth + 1, walk)
            : mayBeStateObject(env, p, cache, depth + 1, walk)) ||
          mayBeReadFromContainer(env, p, asTable, cache, depth + 1, walk)
      } else if (
        (ts.isPropertyAssignment(p) && p.initializer === cur) ||
        (ts.isShorthandPropertyAssignment(p) && p.name === cur) ||
        ((ts.isSpreadAssignment(p) || ts.isSpreadElement(p)) && p.expression === cur)
      ) {
        answer = mayBeReadFromContainer(env, p.parent, asTable, cache, depth + 1, walk)
      } else if (ts.isArrayLiteralExpression(p)) {
        answer = mayBeReadFromContainer(env, p, asTable, cache, depth + 1, walk)
      } else if (ts.isVariableDeclaration(p) && p.initializer === cur && ts.isIdentifier(p.name)) {
        answer = valueRefsInFile(env, p, cache).some((ref) =>
          mayBeReadFromContainer(env, ref, asTable, cache, depth + 1, walk),
        )
      }
    }
  } finally {
    seen.delete(cur)
  }
  if (answer || walk.hitCycle === before) memo.set(cur, answer)
  return answer
}

/**
 * Negative-polarity existential check: whether `node` may reach the `states` table of a state definition (directly,
 * via dynamic `[sk]`, shorthand `{ states }`, spread `{ ...part }`, nested container reads `outer.inner.s`, or a local
 * variable `states: wrapped`).
 */
const mayBeStatesTable = (
  env: GraphEnv,
  node: TS.Node,
  cache: SpreadCache,
  depth: number,
  walk: MayBeWalk,
): boolean => {
  if (depth > DEEPEST) return true
  const cur = unwrapStateHolder(env, node)
  const known = cache.mayBeTable.get(cur)
  if (known !== undefined) return known
  if (walk.seenTable.has(cur)) {
    walk.hitCycle = true
    return false
  }
  walk.seenTable.add(cur)
  const before = walk.hitCycle
  let answer = false
  try {
    const { ts } = env
    const p = cur.parent
    if (p) {
      if (ts.isPropertyAssignment(p) && p.initializer === cur) {
        const k = propName(env, p.name)
        answer =
          ((k === 'states' || k === undefined) && mayBeStateObject(env, p.parent, cache, depth + 1, walk)) ||
          mayBeReadFromContainer(env, p.parent, true, cache, depth + 1, walk)
      } else if (ts.isShorthandPropertyAssignment(p) && p.name === cur) {
        answer =
          (p.name.text === 'states' && mayBeStateObject(env, p.parent, cache, depth + 1, walk)) ||
          mayBeReadFromContainer(env, p.parent, true, cache, depth + 1, walk)
      } else if (ts.isArrayLiteralExpression(p)) answer = mayBeReadFromContainer(env, p, true, cache, depth + 1, walk)
      else if (ts.isSpreadAssignment(p) && p.expression === cur)
        answer = mayBeStatesTable(env, p.parent, cache, depth + 1, walk)
      else if (ts.isVariableDeclaration(p) && p.initializer === cur && ts.isIdentifier(p.name))
        answer = valueRefsInFile(env, p, cache).some((ref) => mayBeStatesTable(env, ref, cache, depth + 1, walk))
    }
  } finally {
    walk.seenTable.delete(cur)
  }
  if (answer || walk.hitCycle === before) cache.mayBeTable.set(cur, answer)
  return answer
}

/**
 * Negative-polarity existential check: whether `node` may be passed to a kernel builder as a definition or child
 * state (even if also referenced elsewhere, wrapped in casts/branches/freeze, held in nested containers
 * `outer.inner.def` / `arr[0][0]`, or placed via shorthand `states: { a }` or a `states` variable/spread), so
 * `buildersLeaveAsWritten` must run on it.
 */
const mayBeStateObject = (
  env: GraphEnv,
  node: TS.Node,
  cache: SpreadCache,
  depth: number,
  walk: MayBeWalk = newMayBeWalk(),
): boolean => {
  if (depth > DEEPEST) return true
  const cur = unwrapStateHolder(env, node)
  const known = cache.mayBeState.get(cur)
  if (known !== undefined) return known
  if (walk.seenState.has(cur)) {
    walk.hitCycle = true
    return false
  }
  walk.seenState.add(cur)
  const before = walk.hitCycle
  let answer = false
  try {
    const { ts } = env
    const p = cur.parent
    if (p) {
      if (ts.isCallExpression(p)) answer = p.arguments.includes(cur as TS.Expression) && isKernelCall(env, p, cache)
      else if (
        (ts.isPropertyAssignment(p) && p.initializer === cur) ||
        (ts.isShorthandPropertyAssignment(p) && p.name === cur)
      ) {
        answer =
          mayBeStatesTable(env, p.parent, cache, depth + 1, walk) ||
          mayBeReadFromContainer(env, p.parent, false, cache, depth + 1, walk)
      } else if (ts.isArrayLiteralExpression(p)) answer = mayBeReadFromContainer(env, p, false, cache, depth + 1, walk)
      else if (ts.isSpreadAssignment(p) && p.expression === cur)
        answer = mayBeStateObject(env, p.parent, cache, depth + 1, walk)
      else if (ts.isVariableDeclaration(p) && p.initializer === cur && ts.isIdentifier(p.name))
        answer = valueRefsInFile(env, p, cache).some((ref) => mayBeStateObject(env, ref, cache, depth + 1, walk))
    }
  } finally {
    walk.seenState.delete(cur)
  }
  if (answer || walk.hitCycle === before) cache.mayBeState.set(cur, answer)
  return answer
}

/** How much of a value the kernel freezes where it is handed it: `undefined` for all, or `'not all'`. */
type Frozen = 'not all' | undefined

/**
 * Whether the kernel leaves an object written out, or what is in it, as it is: one with a prototype given it is not
 * plain. What is under any other key, a symbol's included, is frozen with it.
 */
const isLeftUnfrozen = (env: GraphEnv, obj: TS.ObjectLiteralExpression): boolean =>
  obj.properties.some(
    (prop) =>
      isNonComputedProtoProp(env, prop) &&
      unwrapTransparent(env.ts, (prop as TS.PropertyAssignment).initializer)!.kind !== env.ts.SyntaxKind.NullKeyword,
  )

/**
 * How much the kernel freezes of what `value` makes, where it is handed it. It freezes through what is frozen already,
 * and stops at what is not plain. What a helper makes is read in the helper's code.
 */
const frozenOf = (env: GraphEnv, value: TS.Node): Frozen => {
  const { ts, checker } = env
  let found: Frozen
  const seen = new Set<TS.Node>()
  const visit = (node: TS.Node): void => {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return
    if (ts.isObjectLiteralExpression(node) && isLeftUnfrozen(env, node)) {
      found = 'not all'
      return
    }
    if (ts.isCallExpression(node) && !isObjectFreeze(env, node)) {
      const made = checker.getResolvedSignature(node)!.declaration
      const body = (made as TS.FunctionLikeDeclaration | undefined)?.body
      if (body && !seen.has(body)) {
        seen.add(body)
        visit(body)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(value)
  return found
}

/** What is written under a name in an object written out, where nothing else in it may be what is there. */
const writtenUnder = (env: GraphEnv, made: TS.Node, name: string): TS.Node | undefined => {
  const { ts } = env
  const obj = unwrapTransparentOrFreeze(env, made)
  if (!obj || !ts.isObjectLiteralExpression(obj)) return undefined
  const [only, ...more] = obj.properties.filter(
    (prop) => !prop.name || ts.isComputedPropertyName(prop.name) || propName(env, prop.name) === name,
  )
  return only && !more.length && ts.isPropertyAssignment(only) && !ts.isComputedPropertyName(only.name)
    ? only.initializer
    : undefined
}

/**
 * Whether a value goes, as it is or inside another, only where nothing writes it: to the kernel, which freezes a
 * definition and writes nothing it is handed, as a definition, a table entry's options or what a handler returns
 * (`returnsToKernel`); or into a `const` nothing can write. Spread into a list, it is iterated, which runs no code of
 * its own only where it is an array. `of` is how much of it the kernel freezes.
 */
const heldByKernel = (env: GraphEnv, value: TS.Node, cache: SpreadCache, depth: number, of: Frozen): boolean => {
  const { ts } = env
  if (of === 'not all') return false
  let cur = value
  for (;;) {
    const p = cur.parent as TS.Node | undefined
    if (!p) return false
    if (ts.isObjectLiteralExpression(cur) && isLeftUnfrozen(env, cur)) return false
    // A state's builders are each called on the object they are written in, which holds what goes inside it.
    if (
      ts.isObjectLiteralExpression(cur) &&
      mayBeStateObject(env, cur, cache, depth) &&
      !buildersLeaveAsWritten(env, cur, cache, depth)
    )
      return false
    if (
      ts.isSpreadElement(p) &&
      (!ts.isArrayLiteralExpression(p.parent) ||
        !real(env, env.checker.getTypeAtLocation(cur)).every(
          (m) => env.checker.isArrayType(m) || env.checker.isTupleType(m),
        ))
    )
      return false
    // It goes on as it is.
    if (
      ((ts.isParenthesizedExpression(p) ||
        ts.isAsExpression(p) ||
        ts.isTypeAssertionExpression(p) ||
        ts.isSatisfiesExpression(p) ||
        ts.isNonNullExpression(p)) &&
        p.expression === cur) ||
      (ts.isConditionalExpression(p) && p.condition !== cur) ||
      (ts.isBinaryExpression(p) &&
        (p.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
          p.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
          p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          (p.operatorToken.kind === ts.SyntaxKind.CommaToken && p.right === cur))) ||
      (ts.isCallExpression(p) && isObjectFreeze(env, p) && p.arguments[0] === cur)
    ) {
      cur = p
      continue
    }
    // It goes inside another, and goes where that does.
    if (
      (ts.isPropertyAssignment(p) && p.initializer === cur) ||
      (ts.isShorthandPropertyAssignment(p) && p.name === cur) ||
      ((ts.isSpreadAssignment(p) || ts.isSpreadElement(p)) && p.expression === cur)
    ) {
      cur = p.parent
      continue
    }
    if (ts.isObjectLiteralExpression(p) || ts.isArrayLiteralExpression(p)) {
      cur = p
      continue
    }
    // Where it ends up.
    if (ts.isVariableDeclaration(p) && p.initializer === cur)
      return Boolean(
        ts.getCombinedNodeFlags(p) & ts.NodeFlags.Const && depth < DEEPEST && isReadOnlyConst(env, p, cache, depth + 1),
      )
    if (ts.isCallExpression(p) && p.arguments.includes(cur as TS.Expression))
      return (
        isKernelCall(env, p, cache) ||
        isTableEntry(env, p, cache, depth, BUILDER_TABLES) ||
        isOwnWork(env, p, cache, depth)
      )
    if (ts.isReturnStatement(p)) {
      const fn = enclosingFunction(ts, p)
      return Boolean(fn && returnsToKernel(env, fn, cache, depth))
    }
    if (ts.isArrowFunction(p) && p.body === cur) return returnsToKernel(env, p, cache, depth)
    return false
  }
}

/**
 * Whether a use of a name leaves what it names as written. The name, and any property read off it, may be read: a
 * value no object can be is anything, and an object reached that way may be tested, compared, or go where nothing
 * writes it (`heldByKernel`). Written to, deleted, counted up or down, or handed on otherwise (to a call, another name,
 * a method's `this`), it may be written. `made` is what it was given, and what a property read off it is held as is
 * what is written there.
 */
const leavesAsWritten = (
  env: GraphEnv,
  ref: TS.Expression,
  cache: SpreadCache,
  depth: number,
  made: TS.Node,
): boolean => {
  const { ts } = env
  let top: TS.Node = ref
  let part = made
  for (;;) {
    const p = top.parent as TS.Node | undefined
    if (!p) return true
    if (
      ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === top) ||
      ((ts.isParenthesizedExpression(p) ||
        ts.isAsExpression(p) ||
        ts.isTypeAssertionExpression(p) ||
        ts.isSatisfiesExpression(p) ||
        ts.isNonNullExpression(p)) &&
        p.expression === top)
    ) {
      if (ts.isPropertyAccessExpression(p)) part = writtenUnder(env, part, p.name.text) ?? part
      top = p
      continue
    }
    break
  }
  const p = top.parent as TS.Node
  if (isWritten(ts, top) || ts.isDeleteExpression(p)) return false
  const type = env.checker.getTypeAtLocation(top)
  if (real(env, type).every((m) => Boolean(m.flags & env.flags.primitive))) return true
  return (
    ts.isTypeOfExpression(p) ||
    ts.isVoidExpression(p) ||
    (ts.isPrefixUnaryExpression(p) && p.operator === ts.SyntaxKind.ExclamationToken) ||
    (ts.isBinaryExpression(p) && comparesWithoutRunning(env, p, top)) ||
    (ts.isConditionalExpression(p) && p.condition === top) ||
    ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === top) ||
    heldByKernel(env, top, cache, depth, frozenOf(env, part))
  )
}

/**
 * Whether an expression is given a value where it is: the left of an assignment, counted up or down, or named in the
 * pattern of a destructuring assignment or of the head of a `for ... of` or `for ... in`.
 */
export const isWritten = (ts: TsModule, node: TS.Node): boolean => {
  let top = node
  while (
    top.parent &&
    (ts.isParenthesizedExpression(top.parent) ||
      ts.isNonNullExpression(top.parent) ||
      ts.isAsExpression(top.parent) ||
      ts.isTypeAssertionExpression(top.parent) ||
      ts.isSatisfiesExpression(top.parent)) &&
    top.parent.expression === top
  )
    top = top.parent
  const p = top.parent
  if (!p) return false
  if (
    ts.isBinaryExpression(p) &&
    p.left === top &&
    p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    p.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  )
    return true
  if (
    (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
    (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)
  )
    return true
  // A destructuring assignment writes what is named in its pattern, a default beside it included.
  for (let at: TS.Node = top; at.parent; at = at.parent) {
    const up = at.parent
    if (ts.isBinaryExpression(up) && up.left === at && up.operatorToken.kind === ts.SyntaxKind.EqualsToken) return true
    if ((ts.isForOfStatement(up) || ts.isForInStatement(up)) && up.initializer === at) return true
    if (
      !ts.isObjectLiteralExpression(up) &&
      !ts.isArrayLiteralExpression(up) &&
      !(ts.isPropertyAssignment(up) && up.initializer === at) &&
      !(ts.isShorthandPropertyAssignment(up) && up.name === at) &&
      !ts.isSpreadElement(up) &&
      !ts.isSpreadAssignment(up) &&
      !ts.isParenthesizedExpression(up)
    )
      return false
  }
  return false
}

/**
 * Whether what an object written out runs on itself, without anyone calling it, leaves it as written: each getter and
 * setter, run as a property is read or the object is spread or frozen, and handed the object as `this`. So is each
 * object written inside it, whose getters are handed that one. A method runs on it only where something calls it: a
 * call written, a comparison that may make it a primitive, an `await`, a spread into a list or a `for ... of`, none of
 * which `leavesAsWritten` and `returnsToKernel` leave as written. What is spread in is its own object's to answer for,
 * and a spread copies a getter's value rather than the getter.
 */
const ownCodeLeavesAsWritten = (
  env: GraphEnv,
  node: TS.Node | undefined,
  cache: SpreadCache,
  depth: number,
): boolean => {
  const { ts } = env
  const cur = unwrapTransparentOrFreeze(env, node)
  if (!cur) return true
  if (ts.isArrayLiteralExpression(cur))
    return cur.elements.every((el) => ts.isSpreadElement(el) || ownCodeLeavesAsWritten(env, el, cache, depth))
  if (!ts.isObjectLiteralExpression(cur)) return true
  return cur.properties.every((prop) => {
    if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop))
      return thisLeavesAsWritten(env, prop, cache, depth, cur)
    return !ts.isPropertyAssignment(prop) || ownCodeLeavesAsWritten(env, prop.initializer, cache, depth)
  })
}

/**
 * Whether the builders an object written out holds leave it as written, where it is a definition or a state of one:
 * each is called on the object, before it is frozen, so a builder that is not an arrow is handed it as `this`. A
 * builder that may be any function, by a name or a spread, may write it.
 */
const buildersLeaveAsWritten = (
  env: GraphEnv,
  obj: TS.ObjectLiteralExpression,
  cache: SpreadCache,
  depth: number,
): boolean => {
  const { ts, checker } = env
  return obj.properties.every((prop) => {
    if (ts.isSpreadAssignment(prop))
      return ![...BUILDER_TABLES].some((key) => checker.getTypeAtLocation(prop.expression).getProperty(key))
    if (!prop.name || ts.isComputedPropertyName(prop.name) || !BUILDER_TABLES.has(propName(env, prop.name) ?? ''))
      return true
    if (ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop))
      return thisLeavesAsWritten(env, prop, cache, depth, obj)
    if (!ts.isPropertyAssignment(prop)) return false
    const value = unwrapTransparentOrFreeze(env, prop.initializer)
    // A table written out, as `answers` may be, is no builder, and nothing is called on the object for it.
    if (value && (ts.isArrowFunction(value) || ts.isObjectLiteralExpression(value))) return true
    if (value && ts.isFunctionExpression(value)) return thisLeavesAsWritten(env, value, cache, depth, obj)
    return false
  })
}

/** Whether every `this` and `super` of a function written in an object (not one of a function inside it) leaves it as written. */
const thisLeavesAsWritten = (
  env: GraphEnv,
  fn: TS.FunctionLikeDeclaration,
  cache: SpreadCache,
  depth: number,
  made: TS.Node,
): boolean => {
  const { ts } = env
  let ok = true
  const visit = (node: TS.Node): void => {
    if (!ok) return
    // A function of its own has a `this` of its own; the name worked out for it is outside it, with the `this` here.
    if (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) {
      if (node.name && ts.isComputedPropertyName(node.name)) visit(node.name)
      return
    }
    // So has what a class holds, but for what it extends and the names worked out for its members.
    if (ts.isClassLike(node)) {
      for (const clause of node.heritageClauses ?? []) visit(clause)
      for (const member of node.members) if (member.name && ts.isComputedPropertyName(member.name)) visit(member.name)
      return
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword) {
      if (!leavesAsWritten(env, node as TS.Expression, cache, depth, made)) ok = false
      return
    }
    ts.forEachChild(node, visit)
  }
  for (const param of fn.parameters) visit(param)
  if (fn.body) visit(fn.body)
  return ok
}

/**
 * Whether nothing can write the value a `const` is given: it is given one here, and either every object in it is
 * frozen or it is not exported, every use of its name in its file leaves it as written (`leavesAsWritten`), and so do
 * its getters and setters (`ownCodeLeavesAsWritten`).
 */
export const isReadOnlyConst = (
  env: GraphEnv,
  decl: TS.VariableDeclaration,
  cache: SpreadCache,
  depth = 0,
): boolean => {
  const known = cache.readOnly.get(decl)
  if (known !== undefined) return known
  const { ts, checker } = env
  // Asked again while it is being answered, through names given one another, it is not known to be.
  cache.readOnly.set(decl, false)
  let answer = false
  if (decl.initializer && ts.isIdentifier(decl.name) && !decl.getSourceFile().isDeclarationFile) {
    if (isDeeplyFrozen(env, decl.initializer)) answer = true
    else if (!isExported(ts, decl)) {
      const { initializer } = decl
      const symbol = checker.getSymbolAtLocation(decl.name)
      const refs = namesIn(env, decl.getSourceFile(), cache).get(decl.name.text) ?? []
      answer = refs.every((ref) => {
        if (ref === decl.name) return true
        // A name in a type says nothing of a value, and one exported by a specifier is reached from elsewhere.
        if (isPureTypeNode(ts, ref.parent) || ts.isQualifiedName(ref.parent)) return true
        if (ts.isExportSpecifier(ref.parent) || ts.isExportAssignment(ref.parent)) return false
        if (resolveAlias(env, symbolOfExpr(env, ref)) !== symbol) return true
        return leavesAsWritten(env, ref, cache, depth, initializer)
      })
      answer &&= ownCodeLeavesAsWritten(env, initializer, cache, depth)
    }
  }
  cache.readOnly.set(decl, answer)
  return answer
}

/**
 * If a spread expression was refused as a static object literal solely because it (or a `const` it reads through) was
 * handed to a mutable/untrusted library state builder (such as a builder held in a TS `namespace` `export const` or
 * `let`), returns that builder's call expression so the analyser's finding can name the builder rather than blaming
 * the spread expression alone.
 */
export const untrustedBuilderOf = (
  env: GraphEnv,
  node: TS.Node | undefined,
  cache: SpreadCache,
  depth = 0,
): TS.Expression | undefined => {
  if (!node || depth >= DEEPEST) return undefined
  const probe: { builder: TS.Expression | undefined } = { builder: undefined }
  const probeCache: SpreadCache = {
    library: cache.library,
    readOnly: new Map(),
    names: cache.names,
    flattened: new Map(),
    stateObjects: new Map(),
    mayBeState: new Map(),
    mayBeTable: new Map(),
    mayBeStateBox: new Map(),
    mayBeTableBox: new Map(),
    keys: new Map(),
    written: cache.written,
    unassigned: cache.unassigned,
    probeUntrusted: probe,
  }
  const resolved = literalOf(env, node, probeCache, depth)
  return resolved && env.ts.isObjectLiteralExpression(resolved) ? probe.builder : undefined
}

/**
 * The object literal a value is where it is written: in place, through `const`s nothing can write, and down
 * properties of one. `undefined` where it is anything else.
 */
/** The literals being flattened, each in the reading of the one before: one reached through itself is not read. */
const flattening = new Set<TS.ObjectLiteralExpression>()
/** Whether a property-access lookup inside `literalOf` hit an uncached (cycle or depth-capped) flatten. */
let lookupIncomplete: boolean | undefined

export const literalOf = (
  env: GraphEnv,
  node: TS.Node | undefined,
  cache: SpreadCache,
  depth = 0,
): TS.ObjectLiteralExpression | TS.ArrayLiteralExpression | undefined => {
  const { ts } = env
  const cur = unwrapTransparentOrFreeze(env, node)
  if (!cur || depth > DEEPEST || flattening.size > DEEPEST) return undefined
  if (ts.isObjectLiteralExpression(cur) || ts.isArrayLiteralExpression(cur)) return cur
  const decl = constOf(env, cur)
  if (decl) return isReadOnlyConst(env, decl, cache) ? literalOf(env, decl.initializer, cache, depth + 1) : undefined
  if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
    const key = ts.isPropertyAccessExpression(cur) ? cur.name.text : writtenKey(env, cur.argumentExpression)
    const under = key === undefined ? undefined : literalOf(env, cur.expression, cache, depth + 1)
    if (!under || !ts.isObjectLiteralExpression(under)) return undefined
    const flattened = flattenObjectLiteral(env, under, cache)
    if (!cache.flattened.has(under)) lookupIncomplete = true
    const found = findFlattenedOption(flattened, key!)
    if (!found || found.overwrittenByUnread || found.entry.kind !== 'prop') return undefined
    const { node: entry } = found.entry
    if (ts.isPropertyAssignment(entry)) return literalOf(env, entry.initializer, cache, depth + 1)
    if (ts.isShorthandPropertyAssignment(entry)) return literalOf(env, entry.name, cache, depth + 1)
  }
  return undefined
}

/**
 * The entries that are there once the last of each name has won: a value under its name; each getter and setter of a
 * name an accessor wins, once each, as a getter and a setter are both there; and each entry not read, once each.
 */
const dedupeEntries = (raw: readonly FlattenedEntry[]): readonly FlattenedEntry[] => {
  const lastIndexByName = new Map<string, number>()
  const lastIndexByNode = new Map<TS.Node, number>()
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i]!
    lastIndexByNode.set(item.node, i)
    if (item.kind !== 'unread') lastIndexByName.set(item.name, i)
  }
  return raw.filter((item, i) => {
    if (lastIndexByNode.get(item.node) !== i) return false
    if (item.kind === 'prop') return lastIndexByName.get(item.name) === i
    if (item.kind === 'accessor') return raw[lastIndexByName.get(item.name)!]!.kind === 'accessor'
    return true
  })
}

const classify = (
  env: GraphEnv,
  prop: TS.ObjectLiteralElementLike,
  fromSpread: boolean,
): FlattenedEntry | undefined => {
  const { ts } = env
  if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
    const name = propName(env, prop.name)
    return name === undefined
      ? { kind: 'unread', node: prop, fromSpread }
      : { kind: 'accessor', name, node: prop, fromSpread }
  }
  if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop) || ts.isMethodDeclaration(prop)) {
    // `__proto__:` sets what an object inherits, not a property of its own: a spread copies nothing of it, and what
    // the object it is written in inherits is not read.
    if (isNonComputedProtoProp(env, prop)) return fromSpread ? undefined : { kind: 'unread', node: prop, fromSpread }
    const name = propName(env, prop.name)
    return name === undefined
      ? { kind: 'unread', node: prop, fromSpread }
      : { kind: 'prop', name, node: prop, fromSpread }
  }
  return { kind: 'unread', node: prop, fromSpread }
}

/**
 * An object literal's entries, the last of each name winning, with each spread of a `const` object literal nothing
 * can write (`literalOf`) put in its place; a getter it holds is an `accessor` entry, its value not read (a getter
 * that writes what is spread beside it is outside what is read). Any other spread, a name worked out, and
 * `__proto__:` are `unread`.
 */
export const flattenObjectLiteral = (
  env: GraphEnv,
  obj: TS.ObjectLiteralExpression,
  cache: SpreadCache,
): readonly FlattenedEntry[] => {
  const { ts } = env
  const cached = cache.flattened.get(obj)
  if (cached) return cached
  const unread = (node: TS.ObjectLiteralElementLike): FlattenedEntry => ({ kind: 'unread', node, fromSpread: false })
  if (flattening.has(obj) || flattening.size >= DEEPEST) return obj.properties.map(unread)
  flattening.add(obj)
  try {
    const raw: FlattenedEntry[] = []
    // Where a spread is of a literal already being read, what is read here is not all there is to read of it.
    let whole = true
    for (const prop of obj.properties) {
      if (!ts.isSpreadAssignment(prop)) {
        const entry = classify(env, prop, false)
        if (entry) raw.push(entry)
        continue
      }
      const prevIncomplete = lookupIncomplete
      lookupIncomplete = false
      const source = literalOf(env, prop.expression, cache)
      if (lookupIncomplete) whole = false
      lookupIncomplete = prevIncomplete
      if (!source || !ts.isObjectLiteralExpression(source) || flattening.has(source)) {
        whole &&= !(source && ts.isObjectLiteralExpression(source) && flattening.has(source))
        raw.push(unread(prop))
        continue
      }
      for (const entry of flattenObjectLiteral(env, source, cache)) {
        // What an object inherits is not copied by a spread of it.
        if (entry.kind === 'unread' && !entry.fromSpread && isNonComputedProtoProp(env, entry.node)) continue
        raw.push({ ...entry, fromSpread: true })
      }
      if (!cache.flattened.has(source)) whole = false
    }
    const entries = dedupeEntries(raw)
    if (whole) cache.flattened.set(obj, entries)
    return entries
  } finally {
    flattening.delete(obj)
  }
}

/** The last (winning) entry for `key` in a flattened object literal, and whether an unread entry follows it. */
export const findFlattenedOption = (
  entries: readonly FlattenedEntry[],
  key: string,
): { readonly entry: FlattenedEntry; readonly overwrittenByUnread: boolean } | undefined => {
  let unreadAfter = false
  for (let i = entries.length - 1; i >= 0; i--) {
    const item = entries[i]!
    if (item.kind === 'unread') {
      unreadAfter = true
      continue
    }
    if (item.name === key) return { entry: item, overwrittenByUnread: unreadAfter }
  }
  return undefined
}

/** A method on a spread copy can write through the values it received, but
 * cannot remove an own key from the original merely by changing the copy. */
export const literalForSpreadKeys = (env: GraphEnv, expression: TS.Expression, cache: SpreadCache) => {
  const { ts } = env
  const written = literalOf(env, expression, cache)
  if (written) return written
  const decl = constOf(env, expression)
  if (!decl?.initializer || isExported(ts, decl)) return undefined
  const value = unwrapTransparentOrFreeze(env, decl.initializer)
  if (!value || !ts.isObjectLiteralExpression(value)) return undefined
  if (!valueRefsInFile(env, decl, cache).every((ref) => ts.isSpreadAssignment(ref.parent))) return undefined
  return ownCodeLeavesAsWritten(env, value, cache, 0) ? value : undefined
}

export type ResolvedFrom =
  | { readonly kind: 'static'; readonly keys: readonly string[] }
  | { readonly kind: 'dynamic'; readonly display: TS.Node }

/** The names a type of a list of names says it holds: a tuple's, each in its place, or those an array's may be. */
const keysOfType = (env: GraphEnv, types: readonly TS.Type[]): string[] | undefined => {
  const { checker } = env
  const parts = types.filter((m) => !(m.flags & env.flags.empty))
  if (parts.length !== 1) return undefined
  const list = parts[0]!
  const elements = checker.isTupleType(list)
    ? checker.getTypeArguments(list as TS.TypeReference)
    : checker.isArrayLikeType(list)
      ? [checker.getIndexTypeOfType(list, env.ts.IndexKind.Number)].filter((t): t is TS.Type => Boolean(t))
      : undefined
  if (!elements?.length && !checker.isTupleType(list)) return undefined
  const keys: string[] = []
  for (const element of elements ?? []) {
    for (const m of real(env, element)) {
      if (!m.isStringLiteral()) return undefined
      if (!keys.includes(m.value)) keys.push(m.value)
    }
  }
  return keys
}

/** The names a list of names holds, each once: written out (`literalOf`), or as its type says (`typesAsHeld`). */
const keysOf = (
  env: GraphEnv,
  node: TS.Node,
  cache: SpreadCache,
  depth: number,
  capped: { hit?: boolean },
): readonly string[] | undefined => {
  const { ts } = env
  if (depth > DEEPEST) {
    capped.hit = true
    return undefined
  }
  const cur = unwrapAssertions(ts, unwrapTransparentOrFreeze(env, node))
  if (!cur) return undefined
  const written = literalOf(env, cur, cache)
  if (!written || !ts.isArrayLiteralExpression(written)) {
    const types = typesAsHeld(env, cur, cache)
    return types && keysOfType(env, types)
  }
  if (cache.keys.has(written)) return cache.keys.get(written)
  // Asked again while it is being answered, through spreads of itself, it is not known.
  cache.keys.set(written, undefined)
  const keys = new Set<string>()
  let whole = true
  const sub: { hit?: boolean } = {}
  for (const el of written.elements) {
    if (ts.isOmittedExpression(el)) whole = false
    else if (ts.isSpreadElement(el)) {
      const some = keysOf(env, el.expression, cache, depth + 1, sub)
      if (some) for (const key of some) keys.add(key)
      else whole = false
    } else {
      const inner = unwrapTransparent(ts, el)
      const types = inner && ts.isStringLiteralLike(inner) ? undefined : inner && typesAsHeld(env, inner, cache)
      if (inner && ts.isStringLiteralLike(inner)) keys.add(inner.text)
      else if (types?.every((m) => m.isStringLiteral()))
        for (const m of types) keys.add((m as TS.StringLiteralType).value)
      else whole = false
    }
    if (!whole) break
  }
  if (sub.hit) {
    cache.keys.delete(written)
    capped.hit = true
    return undefined
  }
  const answer = whole ? [...keys] : undefined
  cache.keys.set(written, answer)
  return answer
}

/** Whether nothing in the file that declares `symbol`, by `name`, gives it another value. */
export const neverWritten = (
  env: GraphEnv,
  symbol: TS.Symbol,
  name: TS.Identifier | undefined,
  cache: SpreadCache,
): boolean =>
  !name ||
  (namesIn(env, name.getSourceFile(), cache).get(name.text) ?? []).every(
    (ref) => ref === name || resolveAlias(env, symbolOfExpr(env, ref)) !== symbol || !isWritten(env.ts, ref),
  )

/**
 * Whether nothing gives a binding another value after it is declared, so that what TypeScript narrows it to where it
 * is read is what it holds: a `const`; or a `let`, `var` or parameter of a module, never the left of an assignment
 * nor named in a pattern one writes. A script's are its realm's, which any other script may write.
 */
const isUnassigned = (env: GraphEnv, symbol: TS.Symbol, cache: SpreadCache): boolean => {
  const { ts } = env
  const known = cache.unassigned.get(symbol)
  if (known !== undefined) return known
  const decl = symbol.valueDeclaration
  let answer = false
  if (decl && (ts.isVariableDeclaration(decl) || ts.isParameter(decl) || ts.isBindingElement(decl))) {
    const file = decl.getSourceFile()
    if (ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) answer = true
    else if (!file.isDeclarationFile && ts.isExternalModule(file) && ts.isIdentifier(decl.name))
      answer = symbol.declarations!.length === 1 && neverWritten(env, symbol, decl.name, cache)
  }
  cache.unassigned.set(symbol, answer)
  return answer
}

/**
 * The types a value is held as where TypeScript's type for it there is right: a literal's, written there; a name's,
 * as narrowed where nothing gives it another value after it is declared (`isUnassigned`), and as declared otherwise,
 * since a call between may have given it one; a property's, as each type it is read off declares it (or its index
 * signature), never as narrowed, since anything holding the object may write it. `undefined` for any other value, whose type there may be built from names narrowed past what they hold.
 */
export const typesAsHeld = (env: GraphEnv, node: TS.Node, cache: SpreadCache): readonly TS.Type[] | undefined => {
  const { ts, checker } = env
  const cur = unwrapTransparent(ts, node)
  if (!cur) return undefined
  if (
    ts.isStringLiteralLike(cur) ||
    ts.isNumericLiteral(cur) ||
    ts.isBigIntLiteral(cur) ||
    cur.kind === ts.SyntaxKind.TrueKeyword ||
    cur.kind === ts.SyntaxKind.FalseKeyword ||
    cur.kind === ts.SyntaxKind.NullKeyword ||
    ts.isVoidExpression(cur) ||
    (ts.isPrefixUnaryExpression(cur) && cur.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(cur.operand))
  )
    return members(checker.getTypeAtLocation(cur))
  if (ts.isIdentifier(cur)) {
    const symbol = resolveAlias(env, symbolOfExpr(env, cur))
    if (!symbol) return undefined
    if (symbol.valueDeclaration && !isUnassigned(env, symbol, cache))
      return members(checker.getTypeOfSymbolAtLocation(symbol, symbol.valueDeclaration))
    const there = checker.getTypeAtLocation(cur)
    // Where it is a property written short, what TypeScript gives there is the property's, widened: what is there is
    // the name's.
    return there.isNumberLiteral() || there.isStringLiteral() || !ts.isShorthandPropertyAssignment(cur.parent)
      ? members(there)
      : members(checker.getTypeOfSymbolAtLocation(symbol, cur))
  }
  if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
    const key = ts.isPropertyAccessExpression(cur) ? cur.name.text : writtenKey(env, cur.argumentExpression)
    const held = key === undefined ? undefined : typesAsHeld(env, cur.expression, cache)
    if (!held) return undefined
    const parts = new Set<TS.Type>()
    for (const m of held) {
      if (m.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return undefined
      if (m.flags & env.flags.empty) continue
      const apparent = checker.getApparentType(m)
      const prop = apparent.getProperty(key!)
      const type = prop
        ? checker.getTypeOfSymbol(prop)
        : ((/^\d+$/.test(key!) ? checker.getIndexTypeOfType(apparent, ts.IndexKind.Number) : undefined) ??
          checker.getIndexTypeOfType(apparent, ts.IndexKind.String))
      // One that declares it neither way may hold anything there.
      if (!type) return undefined
      for (const part of members(type)) parts.add(part)
    }
    return parts.size ? [...parts] : undefined
  }
  return undefined
}

/**
 * The fields a `from` names: an array written out (in place, or a `const` nothing can write), each element a name
 * or of a type of names; or a value of a tuple or array type of names, read off its declared type. `dynamic`, with
 * what to show, where it is anything else.
 */
export const resolveStaticFrom = (env: GraphEnv, expr: TS.Node, cache: SpreadCache): ResolvedFrom => {
  const keys = keysOf(env, expr, cache, 0, {})
  if (keys) return { kind: 'static', keys: [...new Set(keys)] }
  return { kind: 'dynamic', display: unwrapTransparentOrFreeze(env, expr) ?? expr }
}

export type TableKind = 'starts' | 'follows' | 'loads' | 'calls' | 'arms' | 'holds' | 'answers' | 'write' | 'run'

/** A table builder written out: an arrow, a function expression or a method, called once with what makes entries. */
export type TableFn = TS.ArrowFunction | TS.FunctionExpression | TS.MethodDeclaration

/** The parameter a table builder is handed what makes entries in: its first, past a declared `this`. */
const tableParam = (ts: TsModule, table: TableFn): TS.ParameterDeclaration | undefined =>
  table.parameters.find((param) => !(ts.isIdentifier(param.name) && param.name.text === 'this'))

/** What a table of calls, and of timers, is handed: one of these makes each of its entries. */
const HELPERS: Partial<Record<TableKind, ReadonlySet<string>>> = {
  calls: new Set(['single', 'each', 'many']),
  arms: new Set(['single', 'each']),
}

const destructuredHelperKey = (ts: TsModule, decl: TS.BindingElement): string | undefined => {
  if (!decl.propertyName) return ts.isIdentifier(decl.name) ? decl.name.text : undefined
  if (ts.isIdentifier(decl.propertyName) || ts.isStringLiteralLike(decl.propertyName)) return decl.propertyName.text
  if (ts.isComputedPropertyName(decl.propertyName)) {
    const expr = unwrapParens(ts, decl.propertyName.expression)
    return expr && ts.isStringLiteralLike(expr) ? expr.text : undefined
  }
  return undefined
}

const isTableParam = (ts: TsModule, decl: TS.Node | undefined, table: TableFn): boolean =>
  Boolean(decl && ts.isParameter(decl) && decl === tableParam(ts, table) && !decl.dotDotDotToken && !decl.initializer)

/** What a table does with what it is handed: the names it gives another value or writes through, and those it uses whole. */
interface TableUses {
  readonly written: ReadonlySet<TS.Symbol>
  /** Used other than to read a property off it or to call it: it may be handed to what writes what it holds. */
  readonly whole: ReadonlySet<TS.Symbol>
}

/**
 * What a table, its parameters with their defaults and its body, does with the names its first parameter binds, read
 * once for every entry of it (`TableUses`).
 */
const tableUses = (env: GraphEnv, table: TableFn, cache: SpreadCache): TableUses => {
  const { ts } = env
  const known = cache.written.get(table)
  if (known) return known
  const names = new Set<string>()
  const bound = (name: TS.BindingName): void => {
    if (ts.isIdentifier(name)) names.add(name.text)
    else for (const el of name.elements) if (!ts.isOmittedExpression(el)) bound(el.name)
  }
  const first = tableParam(ts, table)
  if (first) bound(first.name)
  const written = new Set<TS.Symbol>()
  const whole = new Set<TS.Symbol>()
  const visit = (node: TS.Node): void => {
    if (ts.isIdentifier(node) && names.has(node.text) && !isDeclName(ts, node)) {
      const symbol = resolveAlias(env, symbolOfExpr(env, node))
      if (symbol) {
        let top: TS.Node = node
        while (
          top.parent &&
          (((ts.isPropertyAccessExpression(top.parent) || ts.isElementAccessExpression(top.parent)) &&
            top.parent.expression === top) ||
            ts.isParenthesizedExpression(top.parent) ||
            ts.isNonNullExpression(top.parent))
        )
          top = top.parent
        if (isWritten(ts, node) || isWritten(ts, top) || (top.parent && ts.isDeleteExpression(top.parent)))
          written.add(symbol)
        const read = node.parent
        if (
          !((ts.isPropertyAccessExpression(read) || ts.isElementAccessExpression(read)) && read.expression === node) &&
          !(ts.isCallExpression(read) && read.expression === node)
        )
          whole.add(symbol)
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const param of table.parameters) visit(param)
  if (table.body) visit(table.body)
  const uses = { written, whole }
  cache.written.set(table, uses)
  return uses
}

/**
 * Whether a declaration is made by what its table or its key is handed: `load(...)` for a function (`answers`,
 * `starts`, `follows`, `loads`, `holds`, `write`, `run`), or `single(...)` / `helpers.single(...)` of what `calls` or
 * `arms` is handed, where nothing in the table gives that parameter another value or writes what it holds, nor hands the object
 * holding them to anything (`tableUses`).
 */
export const madeByHelper = (
  env: GraphEnv,
  callee: TS.Node,
  table: TableFn,
  tableKind: TableKind,
  cache: SpreadCache,
): boolean => {
  const { ts, checker } = env
  const named = unwrapParens(ts, callee)
  if (!named) return false
  const allowed = HELPERS[tableKind]
  if (!allowed) {
    if (!ts.isIdentifier(named)) return false
    const symbol = checker.getSymbolAtLocation(named)
    return Boolean(
      symbol && isTableParam(ts, symbol.valueDeclaration, table) && !tableUses(env, table, cache).written.has(symbol),
    )
  }
  if (ts.isPropertyAccessExpression(named)) {
    if (!allowed.has(named.name.text)) return false
    const from = unwrapParens(ts, named.expression)
    if (!from || !ts.isIdentifier(from)) return false
    const symbol = checker.getSymbolAtLocation(from)
    const uses = symbol && tableUses(env, table, cache)
    return Boolean(
      symbol &&
      uses &&
      isTableParam(ts, symbol.valueDeclaration, table) &&
      !uses.written.has(symbol) &&
      !uses.whole.has(symbol),
    )
  }
  if (!ts.isIdentifier(named)) return false
  const symbol = checker.getSymbolAtLocation(named)
  const decl = symbol?.valueDeclaration
  if (
    !symbol ||
    !decl ||
    !ts.isBindingElement(decl) ||
    decl.dotDotDotToken ||
    decl.initializer ||
    !ts.isObjectBindingPattern(decl.parent)
  )
    return false
  const key = destructuredHelperKey(ts, decl)
  if (!key || !allowed.has(key)) return false
  return isTableParam(ts, decl.parent.parent, table) && !tableUses(env, table, cache).written.has(symbol)
}
