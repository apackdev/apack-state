// Internal compiler environment and TypeScript AST/type-inspection helpers for `@apackdev/state/graph`.
import type * as TS from 'typescript'
import type { TsModule } from './program.ts'

export type CheckerExt = TS.TypeChecker & {
  getTypeArgumentsForResolvedSignature?(signature: TS.Signature): readonly TS.Type[] | undefined
}

export interface GraphFlags {
  readonly empty: number
  readonly instantiable: number
  readonly opaque: number
  readonly primitive: number
}

export interface GraphEnv {
  readonly ts: TsModule
  readonly program: TS.Program
  readonly checker: CheckerExt
  readonly flags: GraphFlags
}

export const createGraphEnv = (ts: TsModule, program: TS.Program): GraphEnv => ({
  ts,
  program,
  checker: program.getTypeChecker() as CheckerExt,
  flags: {
    empty: ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Null | ts.TypeFlags.Never,
    instantiable:
      ts.TypeFlags.TypeParameter | ts.TypeFlags.Conditional | ts.TypeFlags.IndexedAccess | ts.TypeFlags.Substitution,
    opaque: ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.NonPrimitive,
    primitive:
      ts.TypeFlags.StringLike |
      ts.TypeFlags.NumberLike |
      ts.TypeFlags.BooleanLike |
      ts.TypeFlags.BigIntLike |
      ts.TypeFlags.ESSymbolLike |
      ts.TypeFlags.Null |
      ts.TypeFlags.Undefined |
      ts.TypeFlags.Void |
      ts.TypeFlags.Never,
  },
})

export const joinPath = (within: string, name: string): string => (within ? `${within}.${name}` : name)
export const where = (path: string, name: string): string => (path ? `${name} in ${path}` : name)
export const shown = (node: TS.Node): string => {
  const text = node.getText().replace(/\s+/g, ' ')
  return text.length > 60 ? `${text.slice(0, 59)}…` : text
}
export const nodeText = (ts: TsModule, node: TS.Node): string =>
  ts.isStringLiteralLike(node) ? node.text : node.getText()

export const members = (type: TS.Type): readonly TS.Type[] => (type.isUnion() ? type.types : [type])
export const real = (env: GraphEnv, type: TS.Type): TS.Type[] =>
  members(type).filter((m) => !(m.flags & env.flags.empty))
export const typeOf = (env: GraphEnv, symbol: TS.Symbol): TS.Type => env.checker.getTypeOfSymbol(symbol)
export const getTypeArguments = (env: GraphEnv, type: TS.Type): readonly TS.Type[] =>
  env.checker.getTypeArguments(type as TS.TypeReference)

/** What each thing a type may be comes to: a promise is what it is of, and one of nothing known is left as it is. */
export const unwrap = (env: GraphEnv, type: TS.Type): TS.Type[] =>
  real(env, type).flatMap((m) => {
    const held =
      m.symbol?.name === 'Promise' || m.symbol?.name === 'PromiseLike' ? getTypeArguments(env, m)[0] : undefined
    return held ? real(env, held) : [m]
  })

export const literalsOf = (type: TS.Type): string[] =>
  members(type)
    .filter((m): m is TS.StringLiteralType => m.isStringLiteral())
    .map((m) => m.value)

/** Whether what is written there is `undefined`, however it is written. */
export const isUndefined = (env: GraphEnv, node: TS.Node): boolean =>
  Boolean(env.checker.getTypeAtLocation(node).flags & env.ts.TypeFlags.Undefined)

export const unwrapParens = (ts: TsModule, node: TS.Node | undefined): TS.Node | undefined => {
  let cur = node
  while (cur && ts.isParenthesizedExpression(cur)) cur = cur.expression
  return cur
}

export const unwrapAssertions = (ts: TsModule, node: TS.Node | undefined): TS.Node | undefined => {
  let cur = node
  while (cur) {
    if (
      ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isTypeAssertionExpression(cur) ||
      ts.isSatisfiesExpression(cur) ||
      ts.isNonNullExpression(cur)
    )
      cur = cur.expression
    else break
  }
  return cur
}

/** Whether `node` is a pure type-level AST node (excluding runtime `class extends <expr>` heritage clauses). */
export const isPureTypeNode = (ts: TsModule, node: TS.Node): boolean => {
  if (!ts.isTypeNode(node)) return false
  if (!ts.isExpressionWithTypeArguments(node)) return true
  const parent = node.parent as TS.Node | undefined
  if (!parent || !ts.isHeritageClause(parent) || parent.token !== ts.SyntaxKind.ExtendsKeyword) return true
  const grandParent = parent.parent as TS.Node | undefined
  return !grandParent || !ts.isClassLike(grandParent)
}

/** An expression with what is written around it and changes nothing taken off: brackets, and what it is said to be. */
export const bare = (ts: TsModule, node: TS.Node | undefined): TS.Node | undefined => {
  let cur = node
  while (
    cur &&
    (ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isNonNullExpression(cur) ||
      ts.isSatisfiesExpression(cur))
  )
    cur = cur.expression
  return cur
}

export const isInlineFn = (
  ts: TsModule,
  node: TS.Node | undefined,
): node is TS.ArrowFunction | TS.FunctionExpression => {
  const cur = unwrapParens(ts, node)
  return Boolean(cur && (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)))
}

/** The nearest enclosing function-like node of a declaration, or undefined if module-scoped. */
export const enclosingFunction = (ts: TsModule, node: TS.Node | undefined): TS.SignatureDeclaration | undefined => {
  let cur = node?.parent as TS.Node | undefined
  while (cur && !ts.isFunctionLike(cur)) cur = cur.parent as TS.Node | undefined
  return cur
}

export const symbolOfExpr = (env: GraphEnv, node: TS.Node): TS.Symbol | undefined => {
  const parent = node.parent as TS.Node | undefined
  return parent && env.ts.isShorthandPropertyAssignment(parent) && parent.name === node
    ? env.checker.getShorthandAssignmentValueSymbol(parent)
    : env.checker.getSymbolAtLocation(node)
}

export const resolveAlias = (env: GraphEnv, symbol: TS.Symbol | undefined): TS.Symbol | undefined =>
  symbol && symbol.flags & env.ts.SymbolFlags.Alias ? env.checker.getAliasedSymbol(symbol) : symbol

/** Whether a declaration was given its type without a value TypeScript checked it against. */
export const isAmbient = (env: GraphEnv, decl: TS.Node | undefined): boolean => {
  const { ts, program } = env
  if (!decl) return false
  const file = decl.getSourceFile()
  if (program.isSourceFileDefaultLibrary(file)) return false
  if (file.isDeclarationFile) return true
  for (let cur: TS.Node | undefined = decl; cur; cur = cur.parent as TS.Node | undefined)
    if (ts.canHaveModifiers(cur) && ts.getModifiers(cur)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword))
      return true
  return false
}

/** Whether a value is a handler's scope: what tells, raises, arms and starts, as the kernel hands every handler. */
export const isScopeReceiver = (env: GraphEnv, expr: TS.Node): boolean => {
  const t = env.checker.getTypeAtLocation(expr)
  return Boolean(t?.getProperty('tell') && t?.getProperty('raise') && t?.getProperty('arm') && t?.getProperty('child'))
}

const isWorkScopeReceiver = (env: GraphEnv, expr: TS.Node): boolean => {
  const t = env.checker.getTypeAtLocation(expr)
  return Boolean(t.getProperty('signal') && t.getProperty('ask'))
}

export const isScopeBinding = (env: GraphEnv, decl: TS.Declaration | undefined): decl is TS.BindingElement =>
  Boolean(
    decl &&
    env.ts.isBindingElement(decl) &&
    env.ts.isObjectBindingPattern(decl.parent) &&
    isScopeReceiver(env, decl.parent),
  )

/** Which of `among` a scope's member is, by the name the scope has it under, whatever it is called by here. */
export const memberOf = (env: GraphEnv, expr: TS.Node, among: ReadonlySet<string>): string | undefined => {
  const { ts } = env
  if (ts.isIdentifier(expr)) {
    const sym = symbolOfExpr(env, expr)
    const decl = sym?.valueDeclaration
    if (decl && ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent)) {
      const key = decl.propertyName
        ? ts.isIdentifier(decl.propertyName) || ts.isStringLiteralLike(decl.propertyName)
          ? decl.propertyName.text
          : decl.propertyName.getText()
        : expr.text
      if (among.has(key) && (isScopeReceiver(env, decl.parent) || isWorkScopeReceiver(env, decl.parent))) return key
    } else if (!sym?.declarations?.length && among.has(expr.text)) {
      return expr.text
    }
  }
  if (
    ts.isPropertyAccessExpression(expr) &&
    among.has(expr.name.text) &&
    (isScopeReceiver(env, expr.expression) || isWorkScopeReceiver(env, expr.expression))
  )
    return expr.name.text
  return undefined
}

/** Where a name is declared, if it names a `const`: its own name, one it is imported under, or one of a file imported whole. */
export const constOf = (env: GraphEnv, name: TS.Node): TS.VariableDeclaration | undefined => {
  const { ts, checker } = env
  if (!ts.isIdentifier(name) && !ts.isPropertyAccessExpression(name)) return undefined
  const symbol = ts.isIdentifier(name) ? symbolOfExpr(env, name) : checker.getSymbolAtLocation(name)
  const decl = resolveAlias(env, symbol)?.valueDeclaration
  return decl && ts.isVariableDeclaration(decl) && ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const ? decl : undefined
}

export const unwrapConst = (env: GraphEnv, expr: TS.Node): TS.Node => {
  const seen = new Set<TS.Node>()
  let current: TS.Node = expr
  while (current && !seen.has(current)) {
    seen.add(current)
    while (env.ts.isParenthesizedExpression(current)) current = current.expression
    const given = constOf(env, current)?.initializer
    if (!given) break
    current = given
  }
  return current
}

const CHILD = new Set(['child'])

/** Whether a call is a scope's `child(...)`, by whatever name it was taken off the scope under. */
export const isChildCall = (env: GraphEnv, expr: TS.Node): expr is TS.CallExpression =>
  env.ts.isCallExpression(expr) &&
  expr.arguments.length > 0 &&
  ((env.ts.isIdentifier(expr.expression) && expr.expression.text === 'child') ||
    memberOf(env, expr.expression, CHILD) !== undefined)

export const hasStaticTarget = (env: GraphEnv, target: TS.Node): boolean => {
  const { ts, checker } = env
  const resolvedTarget = unwrapConst(env, target)
  if (ts.isStringLiteralLike(resolvedTarget)) return true
  if (isChildCall(env, resolvedTarget)) return hasStaticTarget(env, resolvedTarget.arguments[0]!)
  if (ts.isObjectLiteralExpression(resolvedTarget)) {
    const prop = resolvedTarget.properties.find(
      (p): p is TS.PropertyAssignment | TS.ShorthandPropertyAssignment =>
        (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === 'peer',
    )
    if (prop) return hasStaticTarget(env, ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer)
  }
  const targetType = checker.getTypeAtLocation(target)
  const nonEmpty = real(env, targetType)
  return nonEmpty.length > 0 && nonEmpty.every((m) => m.isStringLiteral())
}

export const isDeclName = (ts: TsModule, node: TS.Node): boolean => {
  const p = node.parent as TS.Node | undefined
  if (!p) return false
  if (ts.isPropertyAccessExpression(p) && p.name === node) return true
  if (ts.isBindingElement(p) && (p.name === node || p.propertyName === node)) return true
  return (
    (ts.isParameter(p) ||
      ts.isVariableDeclaration(p) ||
      ts.isPropertyAssignment(p) ||
      ts.isFunctionDeclaration(p) ||
      ts.isMethodDeclaration(p)) &&
    p.name === node
  )
}

/**
 * The key `expr` is where it is written as one: a literal, or a `const` given one, in brackets, `satisfies` or `as
 * const`. A key's type is not enough: a property typed as a literal holds whatever a name of the same object under a
 * wider type was given, and so does an exported `const` of a namespace, which is a property of the namespace's object.
 */
export const writtenKey = (env: GraphEnv, expr: TS.Expression): string | undefined => {
  const { ts } = env
  const seen = new Set<TS.Node>()
  let cur: TS.Node = expr
  while (!seen.has(cur)) {
    seen.add(cur)
    if (ts.isStringLiteralLike(cur) || ts.isNumericLiteral(cur)) return cur.text
    if (
      ts.isParenthesizedExpression(cur) ||
      ts.isSatisfiesExpression(cur) ||
      (ts.isAsExpression(cur) && ts.isTypeReferenceNode(cur.type) && cur.type.typeName.getText() === 'const')
    ) {
      cur = cur.expression
      continue
    }
    if (!ts.isIdentifier(cur)) return undefined
    const decl = constOf(env, cur)
    if (!decl?.initializer) return undefined
    const statement = decl.parent.parent
    const exported =
      ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    if (exported && ts.isModuleBlock(statement.parent)) return undefined
    cur = decl.initializer
  }
  return undefined
}

/** The name a property is written under, where it is written as one: a computed name not written as a key is not known. */
export const propName = (env: GraphEnv, nameNode: TS.PropertyName): string | undefined => {
  const { ts } = env
  if (ts.isIdentifier(nameNode) || ts.isStringLiteralLike(nameNode) || ts.isNumericLiteral(nameNode))
    return nameNode.text
  if (ts.isComputedPropertyName(nameNode)) return writtenKey(env, nameNode.expression)
  return undefined
}

/** Whether `prop` is a non-computed `__proto__: expr` property assignment (which sets `[[Prototype]]` in JS). */
export const isNonComputedProtoProp = (env: GraphEnv, prop: TS.ObjectLiteralElementLike): boolean =>
  env.ts.isPropertyAssignment(prop) &&
  !env.ts.isComputedPropertyName(prop.name) &&
  propName(env, prop.name) === '__proto__'

export const isObjectFreeze = (env: GraphEnv, expr: TS.Node): expr is TS.CallExpression => {
  const { ts, checker, program } = env
  if (!ts.isCallExpression(expr) || !expr.arguments[0] || ts.isSpreadElement(expr.arguments[0])) return false
  const callee = unwrapParens(ts, expr.expression)
  if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'freeze') return false
  const receiverExpr = unwrapParens(ts, callee.expression)
  if (!receiverExpr) return false
  const receiver = checker.getSymbolAtLocation(receiverExpr)
  const receiverDecl = receiver?.valueDeclaration
  if (!receiverDecl || !program.isSourceFileDefaultLibrary(receiverDecl.getSourceFile())) return false
  const decl = checker.getResolvedSignature(expr)?.declaration
  return Boolean(decl && program.isSourceFileDefaultLibrary(decl.getSourceFile()))
}

/**
 * Whether a file is the package's own, given the file its `State` is declared in: that file, or the contract's beside
 * it, which declares what an answer is (`Answered`) and the definition a `State` is (`Def`).
 */
export const inLibrary = (file: TS.SourceFile | undefined, library: TS.SourceFile | undefined): boolean => {
  if (!file || !library) return false
  if (file === library) return true
  const cut = (name: string): string => name.slice(0, name.lastIndexOf('/'))
  const door = cut(library.fileName)
  return cut(file.fileName) === `${cut(door)}/contract`
}

/** Whether a declaration is one the package's file declares under `name`: a function, or a `const` given one. */
const declaredAs = (env: GraphEnv, decl: TS.Declaration | undefined, names: ReadonlySet<string>): boolean => {
  const { ts } = env
  if (!decl) return false
  if (ts.isFunctionDeclaration(decl)) return Boolean(decl.name && names.has(decl.name.text))
  return ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && names.has(decl.name.text)
}

const ANSWERS = new Set(['answered'])
const CHANGES = new Set(['answered', 'prepared'])

/**
 * Whether what is called is the `answered` of this package, by whatever name it was imported under, or with
 * `prepared` too, the other that is handed a change beside what it carries.
 */
export const isAnswered = (
  env: GraphEnv,
  callee: TS.Node,
  library: TS.SourceFile | undefined,
  orPrepared = false,
): boolean => {
  const inner = unwrapParens(env.ts, callee)
  if (!inner) return false
  const decl = resolveAlias(env, env.checker.getSymbolAtLocation(inner))?.valueDeclaration
  return Boolean(
    decl && declaredAs(env, decl, orPrepared ? CHANGES : ANSWERS) && inLibrary(decl.getSourceFile(), library),
  )
}

/**
 * The one function a name is, where that is read off its own code: a function declared with its body (the
 * implementation, where it is declared with overloads), or a
 * `const` given no type that is a function written out, or the name of one. A type written beside a name may
 * say less than its function returns, and so may the type of one chosen between two.
 */
export const namedFunction = (
  env: GraphEnv,
  symbol: TS.Symbol | undefined,
  seen = new Set<TS.Node>(),
): TS.FunctionDeclaration | TS.ArrowFunction | TS.FunctionExpression | undefined => {
  const { ts, checker } = env
  const named = resolveAlias(env, symbol)
  // A function declared with overloads is its implementation, the one of its declarations with a body.
  const decl =
    named?.declarations?.find((d): d is TS.FunctionDeclaration => ts.isFunctionDeclaration(d) && Boolean(d.body)) ??
    named?.valueDeclaration
  if (!decl || seen.has(decl)) return undefined
  seen.add(decl)
  if (ts.isFunctionDeclaration(decl)) return decl.body ? decl : undefined
  if (
    !ts.isVariableDeclaration(decl) ||
    !(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const) ||
    decl.type ||
    !decl.initializer
  )
    return undefined
  const made = unwrapParens(ts, decl.initializer)
  if (!made) return undefined
  if (isInlineFn(ts, made)) return made
  return ts.isIdentifier(made) ? namedFunction(env, checker.getSymbolAtLocation(made), seen) : undefined
}

/**
 * What a type is where it is a definition the package's `state` made, `State<S, E, A>`: the file that declares it,
 * and its shape, its events and its asks. A `State` is known by the one key only that file can write, held in the
 * `State` it declares: a type of another file that is called `State` is not one.
 */
export const stateTypeOf = (
  env: GraphEnv,
  type: TS.Type,
): { readonly library: TS.SourceFile; readonly args: readonly TS.Type[] } | undefined => {
  const { ts, checker } = env
  for (const prop of type.getProperties()) {
    if (!prop.name.startsWith('__@TYPED@')) continue
    const decl = prop.declarations?.[0]
    let owner: TS.Node | undefined = decl?.parent
    while (
      owner &&
      (ts.isTypeLiteralNode(owner) || ts.isIntersectionTypeNode(owner) || ts.isParenthesizedTypeNode(owner))
    )
      owner = owner.parent
    if (!decl || !owner || !ts.isTypeAliasDeclaration(owner) || owner.name.text !== 'State') continue
    const held = checker.getTypeOfSymbol(prop)
    const tuple = real(env, held).find((m) => checker.isTupleType(m))
    if (!tuple) return undefined
    return { library: decl.getSourceFile(), args: checker.getTypeArguments(tuple as TS.TypeReference) }
  }
  return undefined
}

/**
 * Whether a 1-arg call returning `State` is calling what `state()` or `defineNet()` gives (including a compiled `.d.ts`
 * facade whose function type was written out by `tsc --declaration`), not a factory of the program's like
 * `makeCounter(1)`.
 */
export const isStateBuilderCall = (
  env: GraphEnv,
  node: TS.CallExpression,
  stateFile: TS.SourceFile | undefined,
): boolean => {
  const { ts, checker } = env
  if (!stateFile) return ts.isCallExpression(node.expression)
  const sig = checker.getResolvedSignature(node)
  const sigDecl = sig?.declaration
  const sigFile = sigDecl?.getSourceFile()
  if (!sig || !sigDecl || !sigFile) return false
  if (sigFile === stateFile) return true
  if (!sigFile.isDeclarationFile) return false
  const refsDef = (t: TS.Type | undefined): boolean => {
    if (!t) return false
    const alias = t.aliasSymbol
    if (
      alias &&
      (alias.name === 'Typed' || alias.name === 'Def') &&
      inLibrary(alias.declarations?.[0]?.getSourceFile(), stateFile)
    )
      return true
    if (t.isIntersection()) return t.types.some((part) => refsDef(part))
    const base = checker.getBaseConstraintOfType(t)
    return Boolean(base && base !== t && refsDef(base))
  }
  const tpConstraint = 'typeParameters' in sigDecl ? sigDecl.typeParameters?.[0]?.constraint : undefined
  if (tpConstraint && refsDef(checker.getTypeFromTypeNode(tpConstraint))) return true
  const param = sig.parameters[0]
  return Boolean(param && refsDef(checker.getTypeOfSymbolAtLocation(param, sigDecl)))
}

/** The top-level builder of the package's file: `state<S>()` is called once before the definition. */
const BUILDERS: Readonly<Record<number, string>> = { 1: 'state' }
/** The builders on `DefinedNet<N>`: `net.state<S>()` is called once before the definition, `net.define(name)<S>()` twice. */
const NET_BUILDERS: Readonly<Record<number, string>> = { 1: 'state', 2: 'define' }

/** A proven builder is either the package's ordinary state builder or carries a net. */
type Builder = TS.Type | 'state'

/** A concrete net without peers is different from a net whose peer keys have been erased. */
const peersFromNetType = (env: GraphEnv, net: Builder): ReadonlySet<string> | undefined => {
  if (net === 'state') return new Set()
  const { checker, ts } = env
  const erased = env.flags.opaque | env.flags.instantiable
  if (net.flags & erased || net.isUnion()) return undefined
  const prop = net.getProperty('peers')
  if (!prop) return new Set()
  const peers = checker.getNonNullableType(typeOf(env, prop))
  if (peers.flags & erased || peers.isUnion() || checker.getIndexTypeOfType(peers, ts.IndexKind.String))
    return undefined
  return new Set(peers.getProperties().map((each) => each.name))
}

/** Whether two `Net` types declare the exact same set of peer names. */
const samePeerSet = (env: GraphEnv, a: Builder, b: Builder): boolean => {
  const pa = peersFromNetType(env, a)
  const pb = peersFromNetType(env, b)
  if (!pa || !pb || pa.size !== pb.size) return false
  for (const name of pa) if (!pb.has(name)) return false
  return true
}

/**
 * Extracts the invariant net type `N` carried by the library's `[NET_BRAND]` property on a callable net builder or
 * definer (including sub-interfaces extending `NetDefiner` / `NetStateBuilder` / `NetNamedBuilder` / `NetDefineBuilder`).
 * Non-callable intersection parts (such as `{ ...realNet.state }`) are ignored so spreading a builder cannot poison
 * another builder or bare `state`. Same-net unions of distinct sub-interfaces resolve to their shared net.
 */
const netBrandStep = (
  env: GraphEnv,
  type: TS.Type,
  library: TS.SourceFile | undefined,
): { readonly tagged: boolean; readonly net: TS.Type | undefined } => {
  if (!library) return { tagged: false, net: undefined }
  const { checker } = env
  const inspectCallable = (part: TS.Type): { readonly tagged: boolean; readonly net: TS.Type | undefined } => {
    const sigs = part.getCallSignatures()
    if (sigs.length === 0) return { tagged: false, net: undefined }
    if (!sigs.some((sig) => sig.declaration?.getSourceFile() === library)) return { tagged: false, net: undefined }
    for (const prop of part.getProperties()) {
      if (!prop.name.startsWith('__@NET_BRAND@')) continue
      if (!prop.declarations?.some((decl) => decl.getSourceFile() === library)) continue
      const brandSigs = checker.getTypeOfSymbol(prop).getCallSignatures()
      return { tagged: true, net: brandSigs.length === 1 ? brandSigs[0]!.getReturnType() : undefined }
    }
    return { tagged: false, net: undefined }
  }
  if (type.isUnion()) {
    const nonPrimitive = real(env, type).filter((m) => !(m.flags & env.flags.primitive))
    if (nonPrimitive.length === 1) return netBrandStep(env, nonPrimitive[0]!, library)
    if (nonPrimitive.length > 1) {
      const steps = nonPrimitive.map((member) => netBrandStep(env, member, library))
      if (steps.every((s) => s.net !== undefined) && steps.every((s) => samePeerSet(env, s.net!, steps[0]!.net!))) {
        return { tagged: true, net: steps[0]!.net }
      }
      return { tagged: steps.some((s) => s.tagged), net: undefined }
    }
    return { tagged: false, net: undefined }
  }
  const parts = type.isIntersection() ? type.types : [type]
  let tagged = false
  let foundNet: TS.Type | undefined
  let ambiguous = false
  for (const part of parts) {
    const step = inspectCallable(part)
    if (!step.tagged) continue
    tagged = true
    if (!step.net) {
      ambiguous = true
    } else if (foundNet && foundNet !== step.net) {
      ambiguous = true
    } else {
      foundNet = step.net
    }
  }
  if (!tagged) return { tagged: false, net: undefined }
  return {
    tagged: true,
    net: !ambiguous && type.getCallSignatures().length === 1 ? foundNet : undefined,
  }
}

/** Whether `decl` is the `state` or `define` property of `DefinedNet` in `stateFile` for the given call count. */
const isDefinedNetMember = (
  env: GraphEnv,
  decl: TS.Declaration,
  stateFile: TS.SourceFile,
  callCount: number,
): boolean => {
  const { ts } = env
  if (decl.getSourceFile() !== stateFile) return false
  if (!ts.isPropertySignature(decl) || !ts.isIdentifier(decl.name)) return false
  const expected = NET_BUILDERS[callCount]
  if (!expected || decl.name.text !== expected) return false
  const parent = decl.parent as TS.Node | undefined
  return Boolean(
    parent &&
    ts.isInterfaceDeclaration(parent) &&
    (parent.name.text === 'DefinedNet' || parent.name.text === 'DefinedNetShape'),
  )
}

/** Whether `decl` is a true `const` binding that cannot be reassigned as a namespace property. */
const isLocalConst = (env: GraphEnv, decl: TS.VariableDeclaration): boolean => {
  const { ts } = env
  if (!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return false
  const statement = decl.parent.parent
  const exported =
    ts.canHaveModifiers(statement) && ts.getModifiers(statement)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  return !(exported && ts.isModuleBlock(statement.parent))
}

/** Whether `node` is the body of a TS `namespace` (identifier-named `ModuleDeclaration`), not an ambient ES `declare module "..."`. */
const isNamespaceBlock = (ts: TsModule, node: TS.Node | undefined): boolean =>
  Boolean(
    node && ts.isModuleBlock(node) && !(ts.isModuleDeclaration(node.parent) && ts.isStringLiteral(node.parent.name)),
  )

/** Whether `decl` represents an immutable ES module namespace (`import * as`, `export * as`, `SourceFile`, or `declare module "..."`). */
const isModuleNamespaceDecl = (ts: TsModule, decl: TS.Declaration | undefined): boolean =>
  Boolean(
    decl &&
    (ts.isNamespaceImport(decl) ||
      ts.isNamespaceExport(decl) ||
      ts.isSourceFile(decl) ||
      (ts.isModuleDeclaration(decl) && ts.isStringLiteral(decl.name))),
  )

/** Whether a TypeScript `import x = A.B` declaration is non-namespace-exported and rooted strictly in immutable ES module namespaces. */
const isImmutableImportEquals = (env: GraphEnv, decl: TS.ImportEqualsDeclaration, seen: Set<TS.Node>): boolean => {
  const { ts, checker } = env
  if (seen.has(decl)) return false
  seen.add(decl)
  try {
    const exported =
      ts.canHaveModifiers(decl) && ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    if (exported && isNamespaceBlock(ts, decl.parent)) return false
    if (!ts.isEntityName(decl.moduleReference)) return false
    const isImmutableQualifier = (name: TS.EntityName): boolean => {
      if (ts.isQualifiedName(name) && !isImmutableQualifier(name.left)) return false
      const sym = resolveImmutableAlias(env, checker.getSymbolAtLocation(name), seen)
      return isModuleNamespaceDecl(ts, sym?.valueDeclaration ?? sym?.declarations?.[0])
    }
    return isImmutableQualifier(
      ts.isQualifiedName(decl.moduleReference) ? decl.moduleReference.left : decl.moduleReference,
    )
  } finally {
    seen.delete(decl)
  }
}

/** Resolves an ES import/export alias symbol, allowing `import x = ...` only when non-namespace-exported and rooted in immutable ES module namespaces. */
const resolveImmutableAlias = (
  env: GraphEnv,
  symbol: TS.Symbol | undefined,
  seenEquals = new Set<TS.Node>(),
): TS.Symbol | undefined => {
  const { ts, checker } = env
  let cur = symbol
  const seen = new Set<TS.Symbol>()
  while (cur && cur.flags & ts.SymbolFlags.Alias) {
    if (seen.has(cur)) return undefined
    seen.add(cur)
    const equalsDecl = cur.declarations?.find((d): d is TS.ImportEqualsDeclaration => ts.isImportEqualsDeclaration(d))
    if (equalsDecl && !isImmutableImportEquals(env, equalsDecl, seenEquals)) return undefined
    const next = checker.getImmediateAliasedSymbol(cur)
    if (!next) return checker.getAliasedSymbol(cur)
    cur = next
  }
  return cur
}

/** Whether `expr` refers strictly to an immutable ES module namespace (`import * as ns`, `export * as ns`, or a chain of them). */
const isImmutableModuleNamespace = (env: GraphEnv, expr: TS.Node, seen = new Set<TS.Node>()): boolean => {
  const { ts, checker } = env
  let cur = expr
  while (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression
  if (seen.has(cur)) return false
  seen.add(cur)
  if (ts.isIdentifier(cur)) {
    const sym = resolveImmutableAlias(env, symbolOfExpr(env, cur))
    return isModuleNamespaceDecl(ts, sym?.valueDeclaration ?? sym?.declarations?.[0])
  }
  if (ts.isPropertyAccessExpression(cur)) {
    if (!isImmutableModuleNamespace(env, cur.expression, seen)) return false
    const sym = resolveImmutableAlias(env, checker.getSymbolAtLocation(cur))
    return isModuleNamespaceDecl(ts, sym?.valueDeclaration ?? sym?.declarations?.[0])
  }
  return false
}

/** Resolves an immutable alias symbol to its declaration, stopping at `ExportAssignment` so default-exported expressions stay intact. */
const resolveImmutableDecl = (env: GraphEnv, symbol: TS.Symbol | undefined): TS.Declaration | undefined => {
  const { ts, checker } = env
  let cur = symbol
  const seen = new Set<TS.Symbol>()
  while (cur && cur.flags & ts.SymbolFlags.Alias) {
    if (seen.has(cur)) return undefined
    seen.add(cur)
    const exportAssign = cur.declarations?.find((d): d is TS.ExportAssignment => ts.isExportAssignment(d))
    if (exportAssign) return exportAssign
    const equalsDecl = cur.declarations?.find((d): d is TS.ImportEqualsDeclaration => ts.isImportEqualsDeclaration(d))
    if (equalsDecl && !isImmutableImportEquals(env, equalsDecl, new Set())) return undefined
    const next = checker.getImmediateAliasedSymbol(cur)
    if (!next) {
      cur = checker.getAliasedSymbol(cur)
      break
    }
    cur = next
  }
  const fnImpl = cur?.declarations?.find(
    (d): d is TS.FunctionDeclaration => ts.isFunctionDeclaration(d) && Boolean(d.body),
  )
  return fnImpl ?? cur?.valueDeclaration ?? cur?.declarations?.[0]
}

/** Whether `expr` traces strictly through parens, `satisfies`, `const` aliases, and namespace imports to `defineNet` in `stateFile`. */
const isDefineNetRef = (env: GraphEnv, expr: TS.Node, stateFile: TS.SourceFile, seen = new Set<TS.Node>()): boolean => {
  const { ts, checker } = env
  let cur = expr
  while (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression
  if (seen.has(cur)) return false
  seen.add(cur)
  const checkDecl = (decl: TS.Declaration | undefined): boolean => {
    if (!decl) return false
    if (ts.isExportAssignment(decl)) return isDefineNetRef(env, decl.expression, stateFile, seen)
    if (decl.getSourceFile() === stateFile) {
      return ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && decl.name.text === 'defineNet'
    }
    if (ts.isVariableDeclaration(decl) && isLocalConst(env, decl) && decl.initializer) {
      return isDefineNetRef(env, decl.initializer, stateFile, seen)
    }
    return false
  }
  if (ts.isIdentifier(cur)) {
    return checkDecl(resolveImmutableDecl(env, symbolOfExpr(env, cur)))
  }
  if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
    return checkDecl(resolveImmutableDecl(env, checker.getSymbolAtLocation(cur)))
  }
  return false
}

/** Whether `expr` traces strictly through parens, `satisfies`, and `const` bindings to a direct `defineNet(...)` call in `stateFile`. */
const isDirectDefineNet = (
  env: GraphEnv,
  expr: TS.Node,
  stateFile: TS.SourceFile,
  seen = new Set<TS.Node>(),
): boolean => {
  const { ts, checker } = env
  let cur = expr
  while (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression
  if (seen.has(cur)) return false
  seen.add(cur)
  if (ts.isCallExpression(cur)) {
    return isDefineNetRef(env, cur.expression, stateFile, new Set())
  }
  const checkDecl = (decl: TS.Declaration | undefined): boolean => {
    if (!decl) return false
    if (ts.isExportAssignment(decl)) return isDirectDefineNet(env, decl.expression, stateFile, seen)
    if (ts.isVariableDeclaration(decl) && isLocalConst(env, decl) && decl.initializer) {
      return isDirectDefineNet(env, decl.initializer, stateFile, seen)
    }
    return false
  }
  if (ts.isIdentifier(cur)) {
    return checkDecl(resolveImmutableDecl(env, symbolOfExpr(env, cur)))
  }
  if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
    return checkDecl(resolveImmutableDecl(env, checker.getSymbolAtLocation(cur)))
  }
  return false
}

const isLibraryStateBuilder = (
  env: GraphEnv,
  expr: TS.Node,
  stateFile: TS.SourceFile,
  callCount = 0,
  seen = new Set<TS.Node>(),
): boolean => {
  const { ts, checker } = env
  let cur = expr
  while (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression
  if (seen.has(cur) || callCount > 2) return false
  seen.add(cur)
  if (ts.isCallExpression(cur)) {
    if (cur.arguments.some((arg) => ts.isSpreadElement(arg))) return false
    if (cur.arguments.length > (callCount === 1 ? 1 : 0)) return false
    return isLibraryStateBuilder(env, cur.expression, stateFile, callCount + 1, seen)
  }
  if (!ts.isIdentifier(cur) && !ts.isPropertyAccessExpression(cur)) return false
  const decl = resolveImmutableDecl(
    env,
    ts.isIdentifier(cur) ? symbolOfExpr(env, cur) : checker.getSymbolAtLocation(cur),
  )
  if (!decl) return false
  if (decl.getSourceFile() === stateFile && isDefinedNetMember(env, decl, stateFile, callCount)) {
    return ts.isPropertyAccessExpression(cur) && isDirectDefineNet(env, cur.expression, stateFile, seen)
  }
  if (ts.isPropertyAccessExpression(cur) && !isImmutableModuleNamespace(env, cur.expression)) return false
  if (ts.isExportAssignment(decl)) return isLibraryStateBuilder(env, decl.expression, stateFile, callCount, seen)
  if (decl.getSourceFile() === stateFile) {
    const name = BUILDERS[callCount]
    return name !== undefined && ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && decl.name.text === name
  }
  if (ts.isBindingElement(decl) && !decl.dotDotDotToken && ts.isObjectBindingPattern(decl.parent)) {
    const varDecl = decl.parent.parent
    if (
      !ts.isVariableDeclaration(varDecl) ||
      !isLocalConst(env, varDecl) ||
      !varDecl.initializer ||
      !isDirectDefineNet(env, varDecl.initializer, stateFile, seen)
    ) {
      return false
    }
    const key = decl.propertyName
      ? ts.isIdentifier(decl.propertyName) || ts.isStringLiteralLike(decl.propertyName)
        ? decl.propertyName.text
        : undefined
      : ts.isIdentifier(decl.name)
        ? decl.name.text
        : undefined
    if (key) {
      const prop = checker.getTypeAtLocation(decl.parent).getProperty(key)
      const propDecl = prop?.valueDeclaration ?? prop?.declarations?.[0]
      if (propDecl && isDefinedNetMember(env, propDecl, stateFile, callCount)) return true
    }
  }
  if (ts.isVariableDeclaration(decl) && isLocalConst(env, decl) && decl.initializer)
    return isLibraryStateBuilder(env, decl.initializer, stateFile, callCount, seen)
  return false
}

/**
 * The names the net of a definition `defineNet<N>()` makes says are peers: the keys of `N`'s `peers`, whether or not
 * it is optional, which the options list, each as `true`, as their type requires. A name a handler tells or asks by
 * is a peer's where it is one of these, and a state of its own system's where it is not. None where the definition is
 * made by `state`.
 *
 * Uses positive provenance: reads `N` from the invariant library `[NET_BRAND]` on the definer's static type (including
 * sub-interfaces extending a net builder/definer and same-net unions), and accepts those peers only when the definer
 * traces to a concrete net or a typed input. A trace to an overriding builder takes priority over a misleading
 * intersection signature from Object.assign. An untraceable or erased net leaves the target kind open.
 */
export const peersOf = (
  env: GraphEnv,
  node: TS.CallExpression,
  library?: TS.SourceFile,
): ReadonlySet<string> | undefined => {
  const { ts, checker, program } = env
  const isAsConst = (expr: TS.Node): expr is TS.AsExpression =>
    ts.isAsExpression(expr) &&
    ts.isTypeReferenceNode(expr.type) &&
    ts.isIdentifier(expr.type.typeName) &&
    expr.type.typeName.text === 'const'
  const unwrap = (expr: TS.Node | undefined): TS.Node | undefined => {
    let cur = expr
    while (
      cur &&
      (ts.isParenthesizedExpression(cur) ||
        ts.isNonNullExpression(cur) ||
        ts.isSatisfiesExpression(cur) ||
        isAsConst(cur))
    ) {
      cur = cur.expression
    }
    return cur
  }
  const isObjectAssignCall = (expr: TS.Node): boolean => {
    if (!ts.isCallExpression(expr) || expr.arguments.length === 0) return false
    if (expr.arguments.some((arg) => ts.isSpreadElement(arg))) return false
    const callee = unwrapParens(ts, expr.expression)
    if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'assign') return false
    const recv = unwrapParens(ts, callee.expression)
    if (!recv) return false
    const recvDecl = checker.getSymbolAtLocation(recv)?.valueDeclaration
    if (!recvDecl || !program.isSourceFileDefaultLibrary(recvDecl.getSourceFile())) return false
    const sigDecl = checker.getResolvedSignature(expr)?.declaration
    return Boolean(sigDecl && program.isSourceFileDefaultLibrary(sigDecl.getSourceFile()))
  }
  const isAssignOp = (kind: TS.SyntaxKind): boolean =>
    kind === ts.SyntaxKind.EqualsToken ||
    kind === ts.SyntaxKind.PlusEqualsToken ||
    kind === ts.SyntaxKind.MinusEqualsToken ||
    kind === ts.SyntaxKind.AsteriskEqualsToken ||
    kind === ts.SyntaxKind.AsteriskAsteriskEqualsToken ||
    kind === ts.SyntaxKind.SlashEqualsToken ||
    kind === ts.SyntaxKind.PercentEqualsToken ||
    kind === ts.SyntaxKind.LessThanLessThanEqualsToken ||
    kind === ts.SyntaxKind.GreaterThanGreaterThanEqualsToken ||
    kind === ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken ||
    kind === ts.SyntaxKind.AmpersandEqualsToken ||
    kind === ts.SyntaxKind.BarEqualsToken ||
    kind === ts.SyntaxKind.CaretEqualsToken ||
    kind === ts.SyntaxKind.BarBarEqualsToken ||
    kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken
  const isWrittenTarget = (start: TS.Node, includeProps: boolean): boolean => {
    let cur: TS.Node = start
    for (;;) {
      const p = cur.parent as TS.Node | undefined
      if (!p) return false
      if (
        ts.isParenthesizedExpression(p) ||
        ts.isNonNullExpression(p) ||
        ts.isAsExpression(p) ||
        ts.isTypeAssertionExpression(p) ||
        ts.isSatisfiesExpression(p)
      ) {
        cur = p
        continue
      }
      if (ts.isBinaryExpression(p) && p.left === cur && isAssignOp(p.operatorToken.kind)) return true
      if (
        ts.isDeleteExpression(p) ||
        ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
          (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken))
      )
        return true
      if ((ts.isForInStatement(p) || ts.isForOfStatement(p)) && p.initializer === cur) return true
      if (
        includeProps &&
        (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) &&
        p.expression === cur
      ) {
        cur = p
        continue
      }
      if (
        (ts.isShorthandPropertyAssignment(p) && p.name === cur) ||
        (ts.isPropertyAssignment(p) && p.initializer === cur) ||
        ((ts.isSpreadAssignment(p) || ts.isSpreadElement(p)) && p.expression === cur) ||
        ts.isObjectLiteralExpression(p) ||
        ts.isArrayLiteralExpression(p)
      ) {
        cur = p
        continue
      }
      return false
    }
  }
  const statementOfDecl = (decl: TS.VariableDeclaration | TS.BindingElement): TS.Node | undefined => {
    let cur: TS.Node | undefined = decl
    while (cur && !ts.isVariableDeclaration(cur)) cur = cur.parent as TS.Node | undefined
    return cur?.parent?.parent
  }
  const isExportedOrInNamespace = (
    decl: TS.VariableDeclaration | TS.BindingElement | TS.FunctionDeclaration,
  ): boolean => {
    const stmt = ts.isFunctionDeclaration(decl) ? decl : statementOfDecl(decl)
    if (!stmt) return true
    if (ts.isModuleBlock(stmt.parent)) return true
    if (!ts.isExternalModule(decl.getSourceFile()) && ts.isSourceFile(stmt.parent)) return true
    return Boolean(
      ts.canHaveModifiers(stmt) && ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
    )
  }
  const isAmbientConst = (decl: TS.VariableDeclaration): boolean => {
    if (decl.initializer) return false
    if (!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return false
    const stmt = statementOfDecl(decl)
    if (stmt && isNamespaceBlock(ts, stmt.parent)) return false
    return isAmbient(env, decl)
  }
  const isRefToSymbol = (n: TS.Identifier, declName: TS.Identifier, sym: TS.Symbol): boolean => {
    if (n.text !== declName.text || n === declName) return false
    if (isPureTypeNode(ts, n.parent) || ts.isQualifiedName(n.parent) || ts.isTypeQueryNode(n.parent)) return false
    if (ts.isExportSpecifier(n.parent) && n.parent.propertyName && n.parent.propertyName !== n) return false
    const s = symbolOfExpr(env, n)
    return s === sym || resolveAlias(env, s) === sym
  }
  const isUnassignedBinding = (decl: TS.VariableDeclaration | TS.ParameterDeclaration): boolean => {
    if (!ts.isIdentifier(decl.name)) return false
    if (
      ts.isVariableDeclaration(decl) &&
      (!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Let) || isExportedOrInNamespace(decl))
    )
      return false
    const declName = decl.name
    const sym = checker.getSymbolAtLocation(declName)
    if (!sym || sym.declarations?.length !== 1) return false
    let reassigned = false
    const visit = (n: TS.Node): void => {
      if (reassigned) return
      if (ts.isIdentifier(n) && isRefToSymbol(n, declName, sym)) {
        if (ts.isExportSpecifier(n.parent) || ts.isExportAssignment(n.parent) || isWrittenTarget(n, false)) {
          reassigned = true
          return
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(ts.isParameter(decl) ? decl.parent : decl.getSourceFile())
    return !reassigned
  }
  const isUnassignedFunctionDecl = (decl: TS.FunctionDeclaration): boolean => {
    if (!decl.name) return true
    if (!ts.isExternalModule(decl.getSourceFile()) && ts.isSourceFile(decl.parent)) return false
    const declName = decl.name
    const sym = checker.getSymbolAtLocation(declName)
    if (!sym || !sym.declarations?.every((d) => ts.isFunctionDeclaration(d))) return false
    const declScope = enclosingFunction(ts, decl)
    let reassigned = false
    const visit = (n: TS.Node): void => {
      if (reassigned) return
      if (ts.isIdentifier(n) && n.text === declName.text && n !== declName) {
        if (
          ts.isVariableDeclaration(n.parent) &&
          n.parent.name === n &&
          !(ts.getCombinedNodeFlags(n.parent) & (ts.NodeFlags.Const | ts.NodeFlags.Let)) &&
          enclosingFunction(ts, n.parent) === declScope
        ) {
          reassigned = true
          return
        }
        if (ts.isBindingElement(n.parent) && n.parent.name === n && enclosingFunction(ts, n.parent) === declScope) {
          let cur: TS.Node | undefined = n.parent.parent
          while (cur && !ts.isVariableDeclaration(cur)) cur = cur.parent as TS.Node | undefined
          if (cur && !(ts.getCombinedNodeFlags(cur) & (ts.NodeFlags.Const | ts.NodeFlags.Let))) {
            reassigned = true
            return
          }
        }
        if (
          ts.isFunctionDeclaration(n.parent) &&
          n.parent.name === n &&
          n.parent.body &&
          n.parent !== decl &&
          enclosingFunction(ts, n.parent) === declScope
        ) {
          reassigned = true
          return
        }
        if (isRefToSymbol(n, declName, sym) && isWrittenTarget(n, false)) {
          reassigned = true
          return
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(decl.getSourceFile())
    return !reassigned
  }
  const hasUnsafeObjectMember = (obj: TS.ObjectLiteralExpression): boolean =>
    obj.properties.some(
      (m) =>
        ts.isGetAccessorDeclaration(m) ||
        ts.isSetAccessorDeclaration(m) ||
        ts.isMethodDeclaration(m) ||
        isNonComputedProtoProp(env, m),
    )
  const isInvokedExpr = (expr: TS.Node): boolean => {
    let cur: TS.Node = expr
    while (
      cur.parent &&
      (ts.isParenthesizedExpression(cur.parent) ||
        ts.isNonNullExpression(cur.parent) ||
        ts.isSatisfiesExpression(cur.parent) ||
        ts.isAsExpression(cur.parent) ||
        ts.isTypeAssertionExpression(cur.parent))
    ) {
      cur = cur.parent
    }
    const cp = cur.parent as TS.Node | undefined
    return Boolean(
      cp &&
      (((ts.isCallExpression(cp) || ts.isNewExpression(cp)) && cp.expression === cur) ||
        (ts.isTaggedTemplateExpression(cp) && cp.tag === cur)),
    )
  }
  const outerUse = (expr: TS.Node): TS.Node => {
    let top = expr
    while (
      top.parent &&
      (ts.isParenthesizedExpression(top.parent) ||
        ts.isNonNullExpression(top.parent) ||
        ts.isSatisfiesExpression(top.parent))
    )
      top = top.parent
    return top
  }
  const accessKey = (access: TS.PropertyAccessExpression | TS.ElementAccessExpression): string | undefined =>
    ts.isPropertyAccessExpression(access) ? access.name.text : writtenKey(env, access.argumentExpression)
  const isImmutableLocalContainer = (
    decl: TS.VariableDeclaration | TS.BindingElement | TS.ClassDeclaration | TS.ParameterDeclaration,
    isArray: boolean,
    seen: Set<TS.Node>,
    netPath: readonly string[] = [],
  ): boolean => {
    if (!decl.name || !ts.isIdentifier(decl.name) || seen.has(decl)) return false
    const declName = decl.name
    const varDecl =
      ts.isClassDeclaration(decl) || ts.isParameter(decl)
        ? undefined
        : ts.isVariableDeclaration(decl)
          ? decl
          : (() => {
              let cur: TS.Node | undefined = decl.parent
              while (cur && !ts.isVariableDeclaration(cur)) cur = cur.parent as TS.Node | undefined
              return cur
            })()
    if (
      (ts.isVariableDeclaration(decl) || ts.isBindingElement(decl)) &&
      (!varDecl || !isLocalConst(env, varDecl) || isExportedOrInNamespace(decl))
    )
      return false
    if (ts.isVariableDeclaration(decl) && decl.initializer) {
      let init = unwrap(decl.initializer)
      while (init && ts.isCallExpression(init) && isObjectFreeze(env, init) && init.arguments[0])
        init = unwrap(init.arguments[0])
      if (init && ts.isObjectLiteralExpression(init) && hasUnsafeObjectMember(init)) return false
    }
    const sym = checker.getSymbolAtLocation(declName)
    if (!sym) return false
    // A write to super.net sets the field on the derived constructor. Follow the actual
    // constructors from this use back to the declaration, stopping at any override.
    const receiversOf = (type: TS.Type, field: TS.PropertyDeclaration): Set<TS.ClassLikeDeclaration> => {
      const receivers = new Set<TS.ClassLikeDeclaration>()
      let owner = checker.getNonNullableType(type).getSymbol()?.valueDeclaration
      while (owner && ts.isClassLike(owner) && !receivers.has(owner)) {
        receivers.add(owner)
        if (owner === field.parent) break
        const base = owner.heritageClauses?.find((c) => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]
        owner = base && checker.getTypeAtLocation(base.expression).getSymbol()?.valueDeclaration
      }
      receivers.add(field.parent)
      return receivers
    }
    const fields: {
      field: TS.PropertyDeclaration
      path: readonly string[]
      receivers: Set<TS.ClassLikeDeclaration>
    }[] = []
    if (netPath.length) {
      let type = checker.getTypeOfSymbolAtLocation(sym, declName)
      for (const [i, key] of netPath.entries()) {
        const prop = checker.getNonNullableType(type).getProperty(key)
        if (!prop) break
        const field = prop.valueDeclaration
        if (field && ts.isPropertyDeclaration(field))
          fields.push({ field, path: netPath.slice(i), receivers: receiversOf(type, field) })
        if (i + 1 < netPath.length) type = checker.getTypeOfSymbolAtLocation(prop, declName)
      }
    }
    const pathAt = (n: TS.Node): readonly string[] | undefined => {
      if (ts.isIdentifier(n) && isRefToSymbol(n, declName, sym)) return netPath
      if (!fields.length || (n.kind !== ts.SyntaxKind.ThisKeyword && n.kind !== ts.SyntaxKind.SuperKeyword))
        return undefined
      const access = outerUse(n).parent
      const memberAccess = ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)
      if (!memberAccess && n.kind === ts.SyntaxKind.SuperKeyword) return undefined
      const key = memberAccess ? accessKey(access) : undefined
      if (memberAccess && isWrittenTarget(access, false)) {
        const member = ts.findAncestor(n, ts.isClassElement)
        if (
          member &&
          ts.isClassLike(member.parent) &&
          (ts.isClassStaticBlockDeclaration(member) || ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static)
        ) {
          const owner = member.parent
          return fields.find(({ receivers, path }) => (key === undefined || key === path[0]) && receivers.has(owner))
            ?.path
        }
      }
      // A read of super.net looks up the shared value on the base, so an in-place
      // mutation or escape of that value affects every class using the field.
      const receiver = checker.getTypeAtLocation(n)
      return fields.find(
        ({ field, path }) =>
          (key === undefined || key === path[0]) && receiver.getProperty(path[0]!)?.valueDeclaration === field,
      )?.path
    }
    seen.add(decl)
    try {
      let ok = true
      const visit = (n: TS.Node): void => {
        if (!ok) return
        const path = pathAt(n)
        if (path) {
          // A shorthand export leaves the binding intact.
          if (ts.isExportSpecifier(n.parent)) return
          // Follow a nested net to the actual value being used. A read of n.box may be a write
          // to the net, as in Object.assign(n.box, ...), or let an alias escape.
          let top = outerUse(n)
          for (const expected of path) {
            const access = top.parent
            if (
              !(ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) ||
              access.expression !== top
            ) {
              ok = false
              return
            }
            const key = accessKey(access)
            if (key === undefined) {
              ok = false
              return
            }
            if (key !== expected) return
            top = outerUse(access)
          }
          const p = top.parent as TS.Node | undefined
          if (!p) {
            ok = false
            return
          }
          const allowedArrayAccess = (): boolean => {
            if (!ts.isElementAccessExpression(p) || p.expression !== top || isWrittenTarget(p, true)) return false
            const key = writtenKey(env, p.argumentExpression)
            if (key === undefined || !/^\d+$/.test(key)) return false
            if (!isInvokedExpr(p)) return true
            if (!ts.isVariableDeclaration(decl) || !decl.initializer) return false
            const elements = resolveConstArrayElements(decl.initializer, new Set())
            const idx = Number(key)
            return Boolean(elements && idx < elements.length && provenBuilderNet(elements[idx], seen))
          }
          const allowedObjectAccess = (): boolean => {
            if (
              !(ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) ||
              p.expression !== top ||
              isWrittenTarget(p, true)
            )
              return false
            if (!isInvokedExpr(p)) return true
            const key = accessKey(p)
            if (key === undefined) return false
            if (ts.isParameter(decl) || netPath.length > 0) {
              return (key === 'state' || key === 'define') && !!definedNetType(checker.getTypeAtLocation(top))
            }
            if (ts.isVariableDeclaration(decl)) {
              return Boolean(decl.initializer && provenProp(decl.initializer, key, seen))
            }
            if (
              ts.isBindingElement(decl) &&
              decl.dotDotDotToken &&
              ts.isObjectBindingPattern(decl.parent) &&
              decl.parent.parent === varDecl &&
              !restPatternMayOmit(decl.parent, key)
            ) {
              return Boolean(varDecl.initializer && provenProp(varDecl.initializer, key, seen))
            }
            return false
          }
          const allowed =
            ts.isVoidExpression(p) ||
            (ts.isSpreadAssignment(p) &&
              p.expression === top &&
              Boolean(p.parent && ts.isObjectLiteralExpression(p.parent) && !isWrittenTarget(p.parent, false))) ||
            (isArray &&
              ts.isSpreadElement(p) &&
              p.expression === top &&
              Boolean(p.parent && ts.isArrayLiteralExpression(p.parent) && !isWrittenTarget(p.parent, false))) ||
            (ts.isVariableDeclaration(p) &&
              p.initializer === top &&
              (isArray ? ts.isArrayBindingPattern(p.name) : ts.isObjectBindingPattern(p.name))) ||
            (!isArray &&
              ts.isCallExpression(p) &&
              isObjectAssignCall(p) &&
              p.arguments[0] !== top &&
              p.arguments.includes(top as TS.Expression)) ||
            (isArray ? allowedArrayAccess() : allowedObjectAccess())
          if (!allowed) {
            ok = false
            return
          }
        }
        ts.forEachChild(n, visit)
      }
      const scope = ts.isParameter(decl) ? decl.parent : decl.getSourceFile()
      visit(scope)
      // An alias or subclass may import the field from another module.
      for (const { receivers } of fields)
        for (const owner of receivers) if (owner.getSourceFile() !== scope) visit(owner)
      return ok
    } finally {
      seen.delete(decl)
    }
  }
  const bindingKey = (decl: TS.BindingElement): string | undefined =>
    decl.propertyName ? propName(env, decl.propertyName) : ts.isIdentifier(decl.name) ? decl.name.text : undefined
  const definedNetType = (type: TS.Type): TS.Type | undefined => {
    const nonNull = checker.getNonNullableType(type)
    const stateProp = checker.getPropertyOfType(nonNull, 'state')
    const defineProp = checker.getPropertyOfType(nonNull, 'define')
    if (!stateProp || !defineProp) return undefined
    const stateNet = netBrandStep(env, typeOf(env, stateProp), library).net
    const defineNet = netBrandStep(env, typeOf(env, defineProp), library).net
    return stateNet && defineNet && samePeerSet(env, stateNet, defineNet) ? stateNet : undefined
  }
  const isLiteralNullish = (expr: TS.Node): boolean => {
    const cur = unwrap(expr)
    if (!cur) return false
    if (cur.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(cur)) return true
    return ts.isIdentifier(cur) && cur.text === 'undefined' && !checker.getSymbolAtLocation(cur)?.valueDeclaration
  }
  const isLiteralFalsy = (expr: TS.Node): boolean => {
    const cur = unwrap(expr)
    return Boolean(cur && (cur.kind === ts.SyntaxKind.FalseKeyword || isLiteralNullish(cur)))
  }
  const isStrictlyOmitted = (expr: TS.Node, prop: string, seen: Set<TS.Node>): boolean => {
    const cur = unwrap(expr)
    if (!cur) return false
    if (ts.isObjectLiteralExpression(cur)) {
      if (hasUnsafeObjectMember(cur)) return false
      return cur.properties.every((p) => {
        if (ts.isSpreadAssignment(p)) return false
        const name = p.name ? propName(env, p.name) : undefined
        return name !== undefined && name !== prop
      })
    }
    if (ts.isIdentifier(cur)) {
      const sym = resolveImmutableAlias(env, symbolOfExpr(env, cur))
      const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
      if (
        decl &&
        ts.isBindingElement(decl) &&
        decl.dotDotDotToken &&
        ts.isObjectBindingPattern(decl.parent) &&
        isImmutableLocalContainer(decl, false, seen)
      ) {
        return decl.parent.elements.some((el) => !el.dotDotDotToken && bindingKey(el) === prop)
      }
    }
    return false
  }
  const restPatternMayOmit = (pattern: TS.ObjectBindingPattern, prop: string): boolean =>
    pattern.elements.some((el) => {
      if (el.dotDotDotToken) return false
      const k = bindingKey(el)
      return k === undefined || k === prop
    })
  const isAlwaysObjectWithProp = (expr: TS.Node | undefined, prop: string, seen: Set<TS.Node>): boolean => {
    let cur = expr
    while (cur) {
      if (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur) || isAsConst(cur)) {
        cur = cur.expression
      } else if (ts.isCallExpression(cur) && isObjectFreeze(env, cur) && cur.arguments[0]) {
        cur = cur.arguments[0]
      } else {
        break
      }
    }
    if (!cur || seen.has(cur) || !library) return false
    seen.add(cur)
    try {
      if (ts.isCallExpression(cur) && isDefineNetRef(env, cur.expression, library)) {
        return prop === 'state' || prop === 'define'
      }
      if (ts.isObjectLiteralExpression(cur)) {
        if (hasUnsafeObjectMember(cur)) return false
        for (let i = cur.properties.length - 1; i >= 0; i--) {
          const member = cur.properties[i]!
          if (ts.isSpreadAssignment(member)) {
            if (isAlwaysObjectWithProp(member.expression, prop, seen)) return true
            continue
          }
          const name = member.name ? propName(env, member.name) : undefined
          if (name === prop && (ts.isPropertyAssignment(member) || ts.isShorthandPropertyAssignment(member)))
            return true
        }
        return false
      }
      if (ts.isIdentifier(cur)) {
        const decl = resolveDeclOfSymbol(symbolOfExpr(env, cur))
        if (!decl) return false
        if (ts.isExportAssignment(decl)) return isAlwaysObjectWithProp(decl.expression, prop, seen)
        if (ts.isVariableDeclaration(decl)) {
          if (decl.initializer && (isLocalConst(env, decl) || isUnassignedBinding(decl))) {
            return (
              ((prop === 'state' || prop === 'define') && isDirectDefineNet(env, decl.initializer, library)) ||
              (isImmutableLocalContainer(decl, false, seen) && isAlwaysObjectWithProp(decl.initializer, prop, seen))
            )
          }
          return false
        }
        if (
          ts.isBindingElement(decl) &&
          decl.dotDotDotToken &&
          ts.isObjectBindingPattern(decl.parent) &&
          isImmutableLocalContainer(decl, false, seen)
        ) {
          if (restPatternMayOmit(decl.parent, prop)) return false
          const varDecl = decl.parent.parent
          return Boolean(
            ts.isVariableDeclaration(varDecl) &&
            varDecl.initializer &&
            isAlwaysObjectWithProp(varDecl.initializer, prop, seen),
          )
        }
        return false
      }
      if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
        const decl = resolveExportDecl(cur.expression, cur.name.text)
        if (!decl) return false
        if (ts.isExportAssignment(decl)) return isAlwaysObjectWithProp(decl.expression, prop, seen)
        if (ts.isVariableDeclaration(decl) && decl.initializer && isLocalConst(env, decl)) {
          return (prop === 'state' || prop === 'define') && isDirectDefineNet(env, decl.initializer, library)
        }
      }
      return false
    } finally {
      seen.delete(cur)
    }
  }
  const mergeProven = (a: Builder | undefined, b: Builder | undefined): Builder | undefined =>
    a && b && samePeerSet(env, a, b) ? a : undefined
  const fnReturnExprs = (fn: TS.FunctionLikeDeclaration): readonly TS.Expression[] => {
    if (!fn.body) return []
    if (!ts.isBlock(fn.body)) return [fn.body]
    const out: TS.Expression[] = []
    const visit = (n: TS.Node): void => {
      if (ts.isFunctionLike(n) || ts.isClassLike(n)) return
      if (ts.isReturnStatement(n) && n.expression) out.push(n.expression)
      ts.forEachChild(n, visit)
    }
    ts.forEachChild(fn.body, visit)
    return out
  }
  const isPureZeroArgFn = (
    fn: TS.Node | undefined,
  ): fn is TS.ArrowFunction | TS.FunctionExpression | TS.FunctionDeclaration => {
    if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn))) return false
    if (!fn.body || fn.parameters.length > 0 || fn.asteriskToken) return false
    if (ts.canHaveModifiers(fn) && ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) return false
    return true
  }
  const resolveDeclOfSymbol = (symbol: TS.Symbol | undefined): TS.Declaration | undefined =>
    resolveImmutableDecl(env, symbol)
  const resolveZeroArgFn = (
    expr: TS.Node | undefined,
    seen: Set<TS.Node>,
  ): TS.ArrowFunction | TS.FunctionExpression | TS.FunctionDeclaration | undefined => {
    const cur = unwrap(expr)
    if (!cur || seen.has(cur)) return undefined
    seen.add(cur)
    try {
      if (isPureZeroArgFn(cur)) return cur
      if (ts.isIdentifier(cur)) {
        const decl = resolveDeclOfSymbol(symbolOfExpr(env, cur))
        if (!decl) return undefined
        if (ts.isFunctionDeclaration(decl)) {
          const exportedInNs =
            ts.isModuleBlock(decl.parent) &&
            Boolean(
              ts.canHaveModifiers(decl) && ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
            )
          return !exportedInNs && isPureZeroArgFn(decl) && isUnassignedFunctionDecl(decl) ? decl : undefined
        }
        if (ts.isExportAssignment(decl)) return resolveZeroArgFn(decl.expression, seen)
        if (
          ts.isVariableDeclaration(decl) &&
          decl.initializer &&
          (isLocalConst(env, decl) || isUnassignedBinding(decl))
        )
          return resolveZeroArgFn(decl.initializer, seen)
        return undefined
      }
      if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
        const decl = resolveDeclOfSymbol(checker.getSymbolAtLocation(cur))
        if (!decl) return undefined
        if (ts.isFunctionDeclaration(decl))
          return isPureZeroArgFn(decl) && isUnassignedFunctionDecl(decl) ? decl : undefined
        if (ts.isExportAssignment(decl)) return resolveZeroArgFn(decl.expression, seen)
        if (ts.isVariableDeclaration(decl) && decl.initializer && isLocalConst(env, decl))
          return resolveZeroArgFn(decl.initializer, seen)
      }
      return undefined
    } finally {
      seen.delete(cur)
    }
  }
  const resolveExportDecl = (nsExpr: TS.Node, prop: string): TS.Declaration | undefined => {
    const modSym = resolveImmutableAlias(env, checker.getSymbolAtLocation(nsExpr))
    const rawSym =
      (modSym ? checker.getExportsOfModule(modSym).find((s) => s.name === prop) : undefined) ??
      checker.getTypeAtLocation(nsExpr).getProperty(prop)
    return resolveDeclOfSymbol(rawSym)
  }
  const resolveConstArrayElements = (
    expr: TS.Node | undefined,
    seen: Set<TS.Node>,
  ): readonly TS.Expression[] | undefined => {
    const cur = unwrap(expr)
    if (!cur || seen.has(cur)) return undefined
    seen.add(cur)
    try {
      if (ts.isCallExpression(cur) && isObjectFreeze(env, cur) && cur.arguments[0]) {
        return resolveConstArrayElements(cur.arguments[0], seen)
      }
      if (ts.isArrayLiteralExpression(cur)) {
        if (cur.elements.some((el) => ts.isSpreadElement(el) || ts.isOmittedExpression(el))) return undefined
        return cur.elements
      }
      if (ts.isIdentifier(cur)) {
        const sym = resolveImmutableAlias(env, symbolOfExpr(env, cur))
        const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
        if (decl && ts.isVariableDeclaration(decl) && decl.initializer && isImmutableLocalContainer(decl, true, seen)) {
          return resolveConstArrayElements(decl.initializer, seen)
        }
      }
      return undefined
    } finally {
      seen.delete(cur)
    }
  }
  const provenBranch = (
    expr: TS.ConditionalExpression | TS.BinaryExpression,
    check: (branch: TS.Node) => Builder | undefined,
  ): Builder | undefined => {
    if (ts.isConditionalExpression(expr)) {
      if (isLiteralNullish(expr.whenTrue)) return check(expr.whenFalse)
      if (isLiteralNullish(expr.whenFalse)) return check(expr.whenTrue)
      return mergeProven(check(expr.whenTrue), check(expr.whenFalse))
    }
    const op = expr.operatorToken.kind
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) return check(expr.right)
    if (op === ts.SyntaxKind.QuestionQuestionToken) {
      if (isLiteralNullish(expr.left)) return check(expr.right)
      return mergeProven(check(expr.left), check(expr.right))
    }
    if (op === ts.SyntaxKind.BarBarToken) {
      if (isLiteralFalsy(expr.left)) return check(expr.right)
      return mergeProven(check(expr.left), check(expr.right))
    }
    return undefined
  }
  const provenNetObj = (expr: TS.Node | undefined, seen: Set<TS.Node>): Builder | undefined => {
    const cur = unwrap(expr)
    if (!cur || seen.has(cur) || !library) return undefined
    seen.add(cur)
    try {
      if (ts.isCallExpression(cur) && isObjectFreeze(env, cur) && cur.arguments[0]) {
        return provenNetObj(cur.arguments[0], seen)
      }
      if (ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur)) {
        return provenNetObj(cur.expression, seen)
      }
      if (ts.isCallExpression(cur)) {
        if (isDefineNetRef(env, cur.expression, library)) return definedNetType(checker.getTypeAtLocation(cur))
        if (cur.arguments.length === 0) {
          const fn = resolveZeroArgFn(cur.expression, new Set())
          if (fn) {
            const returns = fnReturnExprs(fn)
            if (returns.length === 0) return undefined
            let acc: Builder | undefined
            for (const ret of returns) {
              const each = provenNetObj(ret, seen)
              if (!each) return undefined
              acc = acc ? mergeProven(acc, each) : each
              if (!acc) return undefined
            }
            return acc
          }
        }
        return undefined
      }
      if (ts.isConditionalExpression(cur) || ts.isBinaryExpression(cur)) {
        return provenBranch(cur, (b) => provenNetObj(b, seen))
      }
      if (ts.isIdentifier(cur)) {
        const decl = resolveDeclOfSymbol(symbolOfExpr(env, cur))
        if (!decl) return undefined
        if (ts.isExportAssignment(decl)) return provenNetObj(decl.expression, seen)
        // A typed parameter can be rebound or a mutable copy whose builder is overwritten in place.
        if (ts.isParameter(decl) && !decl.initializer && isImmutableLocalContainer(decl, false, seen))
          return definedNetType(checker.getTypeAtLocation(cur))
        if (ts.isVariableDeclaration(decl)) {
          if (isAmbientConst(decl)) return definedNetType(checker.getTypeAtLocation(decl))
          if (decl.initializer && (isLocalConst(env, decl) || isUnassignedBinding(decl)))
            return provenNetObj(decl.initializer, seen)
        }
        return undefined
      }
      if (
        (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) &&
        !isImmutableModuleNamespace(env, cur.expression)
      ) {
        // Member access can carry a concrete net through a container, a class field or a typed parameter.
        const path: string[] = []
        let root: TS.Node = cur
        while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
          const key = accessKey(root)
          if (key === undefined) return undefined
          path.push(key)
          root = unwrap(root.expression)!
        }
        path.reverse()
        const container = resolveDeclOfSymbol(symbolOfExpr(env, root))
        if (
          !container ||
          !(ts.isClassDeclaration(container) || ts.isVariableDeclaration(container) || ts.isParameter(container)) ||
          !isImmutableLocalContainer(container, false, seen, path)
        )
          return undefined
        const member = checker.getTypeAtLocation(cur.expression).getProperty(path.at(-1)!)?.valueDeclaration
        if (member && (ts.isPropertyAssignment(member) || ts.isPropertyDeclaration(member)) && member.initializer)
          return provenNetObj(member.initializer, seen)
        if (member && ts.isShorthandPropertyAssignment(member)) return provenNetObj(member.name, seen)
        if (member && ts.isPropertySignature(member)) return definedNetType(checker.getTypeAtLocation(cur))
      }
      if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
        const decl = resolveExportDecl(cur.expression, cur.name.text)
        if (!decl) return undefined
        if (ts.isExportAssignment(decl)) return provenNetObj(decl.expression, seen)
        if (ts.isVariableDeclaration(decl)) {
          if (isAmbientConst(decl)) return definedNetType(checker.getTypeAtLocation(decl))
          if (decl.initializer && isLocalConst(env, decl)) return provenNetObj(decl.initializer, seen)
        }
      }
      return undefined
    } finally {
      seen.delete(cur)
    }
  }
  const provenFromDecl = (decl: TS.Declaration, seen: Set<TS.Node>): Builder | undefined => {
    if (ts.isParameter(decl) && !decl.initializer && isUnassignedBinding(decl))
      return netBrandStep(env, checker.getTypeAtLocation(decl), library).net
    if (ts.isExportAssignment(decl)) return provenBuilderNet(decl.expression, seen)
    if (ts.isVariableDeclaration(decl)) {
      if (decl.getSourceFile() === library && ts.isIdentifier(decl.name) && decl.name.text === 'state') return 'state'
      if (isAmbientConst(decl)) return netBrandStep(env, checker.getTypeAtLocation(decl), library).net
      if (decl.initializer && (isLocalConst(env, decl) || isUnassignedBinding(decl)))
        return provenBuilderNet(decl.initializer, seen)
      return undefined
    }
    if (ts.isBindingElement(decl) && !decl.dotDotDotToken) {
      const pattern = decl.parent
      const varDecl = pattern.parent
      if (!ts.isVariableDeclaration(varDecl) || !isLocalConst(env, varDecl) || !varDecl.initializer) return undefined
      let srcNet: Builder | undefined
      if (ts.isObjectBindingPattern(pattern)) {
        const key = bindingKey(decl)
        if (!key) return undefined
        srcNet = provenProp(varDecl.initializer, key, seen)
      } else if (ts.isArrayBindingPattern(pattern)) {
        const idx = pattern.elements.indexOf(decl)
        const elements = idx >= 0 ? resolveConstArrayElements(varDecl.initializer, new Set()) : undefined
        srcNet = elements && idx < elements.length ? provenBuilderNet(elements[idx], seen) : undefined
      }
      if (decl.initializer) {
        const defNet = provenBuilderNet(decl.initializer, seen)
        if (!defNet) return undefined
        return srcNet ? mergeProven(srcNet, defNet) : undefined
      }
      return srcNet
    }
    return undefined
  }
  const provenProp = (objExpr: TS.Node | undefined, prop: string, seen: Set<TS.Node>): Builder | undefined => {
    const cur = unwrap(objExpr)
    if (!cur || seen.has(cur) || !library) return undefined
    if (ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur)) return provenProp(cur.expression, prop, seen)
    if (prop === 'state' || prop === 'define') {
      const net = provenNetObj(cur, seen)
      if (net) return net
    }
    seen.add(cur)
    try {
      if (ts.isCallExpression(cur) && isObjectFreeze(env, cur) && cur.arguments[0]) {
        return provenProp(cur.arguments[0], prop, seen)
      }
      if (isImmutableModuleNamespace(env, cur)) {
        const decl = resolveExportDecl(cur, prop)
        return decl ? provenFromDecl(decl, seen) : undefined
      }
      if (ts.isObjectLiteralExpression(cur)) {
        if (hasUnsafeObjectMember(cur)) return undefined
        let acc: Builder | undefined
        for (let i = cur.properties.length - 1; i >= 0; i--) {
          const member = cur.properties[i]!
          if (ts.isSpreadAssignment(member)) {
            if (isStrictlyOmitted(member.expression, prop, seen)) continue
            const each = provenProp(member.expression, prop, seen)
            if (!each) return undefined
            acc = acc ? mergeProven(acc, each) : each
            if (!acc) return undefined
            if (isAlwaysObjectWithProp(member.expression, prop, new Set())) return acc
            continue
          }
          const name = member.name ? propName(env, member.name) : undefined
          if (name === undefined) return undefined
          if (name !== prop) continue
          const each = ts.isPropertyAssignment(member)
            ? prop === 'define' && ts.isArrowFunction(member.initializer) && ts.isIdentifier(member.initializer.body)
              ? provenBuilderNet(member.initializer.body, seen)
              : provenBuilderNet(member.initializer, seen)
            : ts.isShorthandPropertyAssignment(member)
              ? provenBuilderNet(member.name, seen)
              : undefined
          if (!each) return undefined
          return acc ? mergeProven(acc, each) : each
        }
        return acc
      }
      if (ts.isCallExpression(cur) && isObjectAssignCall(cur)) {
        const target = unwrap(cur.arguments[0])
        if (!target || !ts.isObjectLiteralExpression(target) || target.properties.length > 0) return undefined
        let acc: Builder | undefined
        for (let i = cur.arguments.length - 1; i >= 1; i--) {
          const arg = cur.arguments[i]!
          if (isStrictlyOmitted(arg, prop, seen)) continue
          const each = provenProp(arg, prop, seen)
          if (!each) return undefined
          acc = acc ? mergeProven(acc, each) : each
          if (!acc) return undefined
          if (isAlwaysObjectWithProp(arg, prop, new Set())) return acc
        }
        return acc
      }
      if (ts.isConditionalExpression(cur) || ts.isBinaryExpression(cur)) {
        return provenBranch(cur, (b) => provenProp(b, prop, seen))
      }
      if (ts.isIdentifier(cur)) {
        const decl = resolveDeclOfSymbol(symbolOfExpr(env, cur))
        if (!decl) return undefined
        if (ts.isExportAssignment(decl)) return provenProp(decl.expression, prop, seen)
        if (ts.isVariableDeclaration(decl) && isAmbientConst(decl)) {
          const objType = checker.getNonNullableType(checker.getTypeAtLocation(decl))
          const propSym = checker.getPropertyOfType(objType, prop)
          return propSym ? netBrandStep(env, typeOf(env, propSym), library).net : undefined
        }
        if (ts.isVariableDeclaration(decl) && decl.initializer && isImmutableLocalContainer(decl, false, seen)) {
          return provenProp(decl.initializer, prop, seen)
        }
        if (
          ts.isBindingElement(decl) &&
          decl.dotDotDotToken &&
          ts.isObjectBindingPattern(decl.parent) &&
          isImmutableLocalContainer(decl, false, seen)
        ) {
          if (restPatternMayOmit(decl.parent, prop)) return undefined
          const varDecl = decl.parent.parent
          if (ts.isVariableDeclaration(varDecl) && varDecl.initializer) {
            return provenProp(varDecl.initializer, prop, seen)
          }
        }
      }
      if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
        const decl = resolveExportDecl(cur.expression, cur.name.text)
        if (decl && ts.isExportAssignment(decl) && isAmbient(env, decl)) return provenProp(decl.expression, prop, seen)
        if (decl && ts.isVariableDeclaration(decl) && isAmbientConst(decl)) {
          const objType = checker.getNonNullableType(checker.getTypeAtLocation(decl))
          const propSym = checker.getPropertyOfType(objType, prop)
          return propSym ? netBrandStep(env, typeOf(env, propSym), library).net : undefined
        }
      }
      return undefined
    } finally {
      seen.delete(cur)
    }
  }
  // An intersection can select the ordinary state overload even when a later source supplied a net builder.
  // Track the factory as well as its result, including through saved definers.
  let sawNetBuilder = netBrandStep(env, checker.getTypeAtLocation(node.expression), library).tagged
  const provenBuilderNet = (expr: TS.Node | undefined, seen: Set<TS.Node>): Builder | undefined => {
    const cur = unwrap(expr)
    if (!cur || seen.has(cur) || !library) return undefined
    seen.add(cur)
    try {
      if (ts.isCallExpression(cur) && isObjectFreeze(env, cur) && cur.arguments[0]) {
        return provenBuilderNet(cur.arguments[0], seen)
      }
      if (ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur)) {
        return provenBuilderNet(cur.expression, seen)
      }
      if (ts.isCallExpression(cur)) {
        if (isObjectAssignCall(cur)) {
          for (let i = 1; i < cur.arguments.length; i++) {
            if (checker.getTypeAtLocation(cur.arguments[i]!).getCallSignatures().length > 0) return undefined
          }
          return provenBuilderNet(cur.arguments[0], seen)
        }
        const calleeStep = netBrandStep(env, checker.getTypeAtLocation(cur.expression), library)
        if (calleeStep.tagged) sawNetBuilder = true
        if (calleeStep.tagged || checker.getResolvedSignature(cur)?.declaration?.getSourceFile() === library)
          return provenBuilderNet(cur.expression, seen)
        if (cur.arguments.length === 0) {
          const fn = resolveZeroArgFn(cur.expression, new Set())
          if (fn) {
            const returns = fnReturnExprs(fn)
            if (returns.length === 0) return undefined
            let acc: Builder | undefined
            for (const ret of returns) {
              const each = provenBuilderNet(ret, seen)
              if (!each) return undefined
              acc = acc ? mergeProven(acc, each) : each
              if (!acc) return undefined
            }
            return acc
          }
        }
        return undefined
      }
      if (ts.isPropertyAccessExpression(cur)) return provenProp(cur.expression, cur.name.text, seen)
      if (ts.isElementAccessExpression(cur)) {
        const key = writtenKey(env, cur.argumentExpression)
        if (key !== undefined) {
          const byProp = provenProp(cur.expression, key, seen)
          if (byProp) return byProp
          if (/^\d+$/.test(key)) {
            const elements = resolveConstArrayElements(cur.expression, new Set())
            const idx = Number(key)
            if (elements && idx < elements.length) return provenBuilderNet(elements[idx], seen)
          }
        }
        return undefined
      }
      if (ts.isConditionalExpression(cur) || ts.isBinaryExpression(cur)) {
        return provenBranch(cur, (b) => provenBuilderNet(b, seen))
      }
      if (ts.isIdentifier(cur)) {
        const decl = resolveDeclOfSymbol(symbolOfExpr(env, cur))
        return decl ? provenFromDecl(decl, seen) : undefined
      }
      return undefined
    } finally {
      seen.delete(cur)
    }
  }
  const definer = unwrap(node.expression)
  if (!definer || !library) return new Set()
  const proven = provenBuilderNet(definer, new Set())
  if (proven) return peersFromNetType(env, proven)
  return sawNetBuilder ? undefined : new Set()
}

/** Whether a call expression is the package's `state()(...)` or `defineNet().state/define` definition call. */
export const isStateDefinitionCall = (env: GraphEnv, node: TS.CallExpression, library?: TS.SourceFile): boolean => {
  if (node.arguments.length !== 1) return false
  const made = stateTypeOf(env, env.checker.getTypeAtLocation(node))
  if (!made || (library && made.library !== library)) return false
  const sigFile = env.checker.getResolvedSignature(node)?.declaration?.getSourceFile()
  return sigFile === made.library && isLibraryStateBuilder(env, node.expression, made.library)
}

/** Whether a call looks like a library state definition call by return type and signature, but its builder is mutable/untrusted. */
export const isUntrustedStateBuilderCall = (
  env: GraphEnv,
  node: TS.CallExpression,
  library?: TS.SourceFile,
): boolean => {
  if (node.arguments.length !== 1) return false
  const made = stateTypeOf(env, env.checker.getTypeAtLocation(node))
  if (!made || (library && made.library !== library)) return false
  const sigFile = env.checker.getResolvedSignature(node)?.declaration?.getSourceFile()
  return sigFile === made.library && !isLibraryStateBuilder(env, node.expression, made.library)
}
