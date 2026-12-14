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

/**
 * Extracts the invariant net type `N` carried by the library's `[NET_BRAND]` property on a callable net builder or
 * definer (including sub-interfaces extending `NetDefiner` / `NetStateBuilder` / `NetNamedBuilder` / `NetDefineBuilder`).
 * Non-callable intersection parts (such as `{ ...realNet.state }`) are ignored so spreading a builder cannot poison
 * another builder or bare `state`.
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
    const anyTagged = nonPrimitive.some((member) => netBrandStep(env, member, library).tagged)
    return { tagged: anyTagged, net: undefined }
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
  return Boolean(parent && ts.isInterfaceDeclaration(parent) && parent.name.text === 'DefinedNet')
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

/** Whether `decl` represents an immutable ES module namespace (`import * as`, `export * as`, or the module file). */
const isModuleNamespaceDecl = (ts: TsModule, decl: TS.Declaration | undefined): boolean =>
  Boolean(decl && (ts.isNamespaceImport(decl) || ts.isNamespaceExport(decl) || ts.isSourceFile(decl)))

/** Whether a TypeScript `import x = A.B` declaration is non-namespace-exported and rooted strictly in immutable ES module namespaces. */
const isImmutableImportEquals = (env: GraphEnv, decl: TS.ImportEqualsDeclaration, seen: Set<TS.Node>): boolean => {
  const { ts, checker } = env
  if (seen.has(decl)) return false
  seen.add(decl)
  try {
    const exported =
      ts.canHaveModifiers(decl) && ts.getModifiers(decl)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    if (exported && ts.isModuleBlock(decl.parent)) return false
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

/** Whether `expr` traces strictly through parens, `satisfies`, `const` aliases, and namespace imports to `defineNet` in `stateFile`. */
const isDefineNetRef = (env: GraphEnv, expr: TS.Node, stateFile: TS.SourceFile, seen = new Set<TS.Node>()): boolean => {
  const { ts, checker } = env
  let cur = expr
  while (ts.isParenthesizedExpression(cur) || ts.isSatisfiesExpression(cur)) cur = cur.expression
  if (seen.has(cur)) return false
  seen.add(cur)
  const checkDecl = (decl: TS.Declaration | undefined): boolean => {
    if (!decl) return false
    if (decl.getSourceFile() === stateFile) {
      return ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && decl.name.text === 'defineNet'
    }
    if (ts.isVariableDeclaration(decl) && isLocalConst(env, decl) && decl.initializer) {
      return isDefineNetRef(env, decl.initializer, stateFile, seen)
    }
    return false
  }
  if (ts.isIdentifier(cur)) {
    const sym = resolveImmutableAlias(env, symbolOfExpr(env, cur))
    return checkDecl(sym?.valueDeclaration ?? sym?.declarations?.[0])
  }
  if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
    const sym = resolveImmutableAlias(env, checker.getSymbolAtLocation(cur))
    return checkDecl(sym?.valueDeclaration ?? sym?.declarations?.[0])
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
  if (ts.isIdentifier(cur)) {
    const sym = resolveImmutableAlias(env, symbolOfExpr(env, cur))
    const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
    if (decl && ts.isVariableDeclaration(decl) && isLocalConst(env, decl) && decl.initializer) {
      return isDirectDefineNet(env, decl.initializer, stateFile, seen)
    }
  }
  if (ts.isPropertyAccessExpression(cur) && isImmutableModuleNamespace(env, cur.expression)) {
    const sym = resolveImmutableAlias(env, checker.getSymbolAtLocation(cur))
    const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
    if (decl && ts.isVariableDeclaration(decl) && isLocalConst(env, decl) && decl.initializer) {
      return isDirectDefineNet(env, decl.initializer, stateFile, seen)
    }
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
  const sym = resolveImmutableAlias(
    env,
    ts.isIdentifier(cur) ? symbolOfExpr(env, cur) : checker.getSymbolAtLocation(cur),
  )
  const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
  if (!decl) return false
  if (decl.getSourceFile() === stateFile && isDefinedNetMember(env, decl, stateFile, callCount)) {
    return ts.isPropertyAccessExpression(cur) && isDirectDefineNet(env, cur.expression, stateFile, seen)
  }
  if (ts.isPropertyAccessExpression(cur) && !isImmutableModuleNamespace(env, cur.expression)) return false
  if (decl.getSourceFile() === stateFile) {
    const name = BUILDERS[callCount]
    return name !== undefined && ts.isVariableDeclaration(decl) && ts.isIdentifier(decl.name) && decl.name.text === name
  }
  if (ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent)) {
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

/** Extracts peer names from a `Net` type's `peers` property. */
const peersFromNetType = (env: GraphEnv, netType: TS.Type | undefined): ReadonlySet<string> => {
  const peers = netType?.getProperty('peers')
  return new Set(
    peers
      ? env.checker
          .getNonNullableType(typeOf(env, peers))
          .getProperties()
          .map((each) => each.name)
      : [],
  )
}

/**
 * The names the net of a definition `defineNet<N>()` makes says are peers: the keys of `N`'s `peers`, whether or not
 * it is optional, which the options list, each as `true`, as their type requires. A name a handler tells or asks by
 * is a peer's where it is one of these, and a state of its own system's where it is not. None where the definition is
 * made by `state`.
 *
 * Reads `N` from the invariant library `[NET_BRAND]` on the definer's static type (including sub-interfaces extending
 * a net builder/definer), and rejects call chains whose builder callee is an overloaded intersection (such as
 * `Object.assign({}, net, { state }).state()`), including when stored in a `const` or module export, returned from a
 * wrapper function, or cast inline.
 */
export const peersOf = (env: GraphEnv, node: TS.CallExpression, library?: TS.SourceFile): ReadonlySet<string> => {
  const { ts, checker } = env
  const unwrap = (expr: TS.Node | undefined): TS.Node | undefined => {
    let cur = expr
    while (cur && (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isSatisfiesExpression(cur)))
      cur = cur.expression
    return cur
  }
  const unwrapCast = (expr: TS.Node | undefined): TS.Node | undefined => {
    let cur = expr
    while (cur) {
      if (
        ts.isParenthesizedExpression(cur) ||
        ts.isNonNullExpression(cur) ||
        ts.isSatisfiesExpression(cur) ||
        ts.isAsExpression(cur) ||
        ts.isTypeAssertionExpression(cur)
      ) {
        cur = cur.expression
      } else if (ts.isCallExpression(cur) && isObjectFreeze(env, cur) && cur.arguments[0]) {
        cur = cur.arguments[0]
      } else {
        break
      }
    }
    return cur
  }
  const hasTypeCast = (expr: TS.Node | undefined): boolean => {
    let cur = expr
    while (cur) {
      if (ts.isAsExpression(cur) || ts.isTypeAssertionExpression(cur)) return true
      if (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isSatisfiesExpression(cur)) {
        cur = cur.expression
      } else {
        return false
      }
    }
    return false
  }
  const checkStep = (expr: TS.Node): { readonly tagged: boolean; readonly net: TS.Type | undefined } =>
    netBrandStep(env, checker.getTypeAtLocation(expr), library)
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
  const bindingKey = (decl: TS.BindingElement): string | undefined =>
    decl.propertyName ? propName(env, decl.propertyName) : ts.isIdentifier(decl.name) ? decl.name.text : undefined
  const isAssignOp = (kind: TS.SyntaxKind): boolean =>
    kind === ts.SyntaxKind.EqualsToken ||
    kind === ts.SyntaxKind.BarBarEqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
    kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken
  const samePeerSet = (a: TS.Type | undefined, b: TS.Type | undefined): boolean => {
    if (a === b) return true
    if (!a || !b) return false
    const pa = peersFromNetType(env, a)
    const pb = peersFromNetType(env, b)
    if (pa.size !== pb.size) return false
    for (const name of pa) if (!pb.has(name)) return false
    return true
  }
  const isObjectMethod = (call: TS.CallExpression, method: string): boolean => {
    const callee = unwrapCast(call.expression)
    if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== method) return false
    const receiverExpr = unwrapCast(callee.expression)
    if (!receiverExpr) return false
    const receiverDecl = checker.getSymbolAtLocation(receiverExpr)?.valueDeclaration
    if (!receiverDecl || !env.program.isSourceFileDefaultLibrary(receiverDecl.getSourceFile())) return false
    const sigDecl = checker.getResolvedSignature(call)?.declaration
    return Boolean(sigDecl && env.program.isSourceFileDefaultLibrary(sigDecl.getSourceFile()))
  }
  const isObjectAssign = (call: TS.CallExpression): boolean => isObjectMethod(call, 'assign')
  const isObjectCreate = (call: TS.CallExpression): boolean => isObjectMethod(call, 'create')
  interface ResolvedMembers {
    readonly exprs: TS.Expression[]
    readonly fns: TS.FunctionLikeDeclaration[]
    readonly tainted: boolean
  }
  const EMPTY_MEMBERS: ResolvedMembers = { exprs: [], fns: [], tainted: false }
  const propSeen = new Map<TS.Node, Set<string>>()
  const paramBindings = new Map<TS.Symbol, ResolvedMembers>()
  const restParamBindings = new Map<TS.Symbol, readonly TS.Expression[]>()
  let thisBinding: TS.Node | undefined
  const withThisBinding = <T>(recv: TS.Node | undefined, run: () => T): T => {
    const prev = thisBinding
    thisBinding = recv
    try {
      return run()
    } finally {
      thisBinding = prev
    }
  }
  const expandCallArgs = (args: readonly TS.Expression[]): TS.Expression[] => {
    const out: TS.Expression[] = []
    for (const arg of args) {
      if (ts.isSpreadElement(arg)) {
        const inner = unwrapCast(arg.expression)
        if (inner && ts.isArrayLiteralExpression(inner)) {
          for (const elem of inner.elements) {
            if (!ts.isOmittedExpression(elem) && !ts.isSpreadElement(elem)) out.push(elem)
          }
        }
        continue
      }
      out.push(arg)
    }
    return out
  }
  const withParamBindings = <T>(
    fn: TS.FunctionLikeDeclaration,
    rawArgs: readonly TS.Expression[],
    run: () => T,
    seen: Set<TS.Node>,
  ): T => {
    const args = expandCallArgs(rawArgs)
    const savedParams: Array<[TS.Symbol, ResolvedMembers | undefined]> = []
    const savedRest: Array<[TS.Symbol, readonly TS.Expression[] | undefined]> = []
    const bindSym = (sym: TS.Symbol, members: ResolvedMembers): void => {
      savedParams.push([sym, paramBindings.get(sym)])
      paramBindings.set(sym, members)
    }
    const bindPattern = (pattern: TS.BindingName, source: ResolvedMembers): void => {
      if (ts.isIdentifier(pattern)) {
        const sym = checker.getSymbolAtLocation(pattern)
        if (sym) bindSym(sym, source)
        return
      }
      if (ts.isObjectBindingPattern(pattern)) {
        for (const elem of pattern.elements) {
          const key = bindingKey(elem)
          const exprs: TS.Expression[] = elem.initializer ? [elem.initializer] : []
          const fns: TS.FunctionLikeDeclaration[] = []
          let tainted = source.tainted
          if (key !== undefined) {
            for (const src of source.exprs) {
              const sub = resolvePropMembers(src, key, seen)
              exprs.push(...sub.exprs)
              fns.push(...sub.fns)
              tainted ||= sub.tainted
            }
          }
          bindPattern(elem.name, { exprs, fns, tainted })
        }
      } else if (ts.isArrayBindingPattern(pattern)) {
        for (let i = 0; i < pattern.elements.length; i++) {
          const elem = pattern.elements[i]!
          if (ts.isOmittedExpression(elem)) continue
          const exprs: TS.Expression[] = elem.initializer ? [elem.initializer] : []
          const fns: TS.FunctionLikeDeclaration[] = []
          let tainted = source.tainted
          for (const src of source.exprs) {
            const sub = resolvePropMembers(src, String(i), seen)
            exprs.push(...sub.exprs)
            fns.push(...sub.fns)
            tainted ||= sub.tainted
          }
          bindPattern(elem.name, { exprs, fns, tainted })
        }
      }
    }
    for (let i = 0; i < fn.parameters.length; i++) {
      const param = fn.parameters[i]!
      if (param.dotDotDotToken) {
        if (ts.isIdentifier(param.name)) {
          const sym = checker.getSymbolAtLocation(param.name)
          if (sym) {
            savedRest.push([sym, restParamBindings.get(sym)])
            restParamBindings.set(sym, args.slice(i))
          }
        }
        break
      }
      const exprs: TS.Expression[] = []
      if (i < args.length) exprs.push(args[i]!)
      if (param.initializer && (i >= args.length || isUndefined(env, args[i]!))) exprs.push(param.initializer)
      if (exprs.length > 0) bindPattern(param.name, { exprs, fns: [], tainted: false })
    }
    try {
      return run()
    } finally {
      for (let i = savedParams.length - 1; i >= 0; i--) {
        const [sym, prev] = savedParams[i]!
        if (prev === undefined) paramBindings.delete(sym)
        else paramBindings.set(sym, prev)
      }
      for (let i = savedRest.length - 1; i >= 0; i--) {
        const [sym, prev] = savedRest[i]!
        if (prev === undefined) restParamBindings.delete(sym)
        else restParamBindings.set(sym, prev)
      }
    }
  }
  const accessChainOf = (expr: TS.Node): { readonly root: TS.Symbol; readonly path: readonly string[] } | undefined => {
    const path: string[] = []
    let cur = unwrapParens(ts, expr)
    while (cur && (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur))) {
      const k = ts.isPropertyAccessExpression(cur) ? cur.name.text : writtenKey(env, cur.argumentExpression)
      if (k === undefined) return undefined
      path.unshift(k)
      cur = unwrapParens(ts, cur.expression)
    }
    if (!cur || !ts.isIdentifier(cur)) return undefined
    const root = resolveAlias(env, symbolOfExpr(env, cur))
    return root ? { root, path } : undefined
  }
  const sameChain = (
    a: { readonly root: TS.Symbol; readonly path: readonly string[] } | undefined,
    root: TS.Symbol,
    path: readonly string[],
  ): boolean =>
    Boolean(a && a.root === root && a.path.length === path.length && a.path.every((seg, i) => seg === path[i]))
  const localAssignedExprs = (decl: TS.VariableDeclaration, seen: Set<TS.Node>): ResolvedMembers => {
    const exprs: TS.Expression[] = []
    const fns: TS.FunctionLikeDeclaration[] = []
    let tainted = false
    if (decl.initializer) exprs.push(decl.initializer)
    if (isLocalConst(env, decl)) return { exprs, fns, tainted }
    if (!ts.isIdentifier(decl.name)) return { exprs, fns, tainted }
    const sym = checker.getSymbolAtLocation(decl.name)
    if (!sym) return { exprs, fns, tainted }
    const targetMentionsSym = (target: TS.Node): boolean => {
      let found = false
      const walk = (node: TS.Node): void => {
        if (found) return
        if (ts.isIdentifier(node) && resolveAlias(env, symbolOfExpr(env, node)) === sym) {
          found = true
          return
        }
        ts.forEachChild(node, walk)
      }
      walk(target)
      return found
    }
    const visitAssignTarget = (target: TS.Expression, rhs: TS.Expression): void => {
      const lhs = unwrapParens(ts, target)
      if (!lhs || !targetMentionsSym(lhs)) return
      if (ts.isIdentifier(lhs) && resolveAlias(env, symbolOfExpr(env, lhs)) === sym) {
        exprs.push(rhs)
        return
      }
      if (ts.isObjectLiteralExpression(lhs)) {
        for (const prop of lhs.properties) {
          if (ts.isShorthandPropertyAssignment(prop)) {
            if (resolveAlias(env, symbolOfExpr(env, prop.name)) === sym) {
              if (prop.objectAssignmentInitializer) exprs.push(prop.objectAssignmentInitializer)
              const sub = resolvePropMembers(rhs, prop.name.text, seen)
              exprs.push(...sub.exprs)
              fns.push(...sub.fns)
              tainted ||= sub.tainted
            }
          } else if (ts.isPropertyAssignment(prop)) {
            if (!targetMentionsSym(prop.initializer)) continue
            const k = propName(env, prop.name)
            if (k === undefined) continue
            const sub = resolvePropMembers(rhs, k, seen)
            tainted ||= sub.tainted
            const init = prop.initializer
            if (ts.isBinaryExpression(init) && init.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
              visitAssignTarget(init.left, init.right)
              for (const e of sub.exprs) visitAssignTarget(init.left, e)
            } else {
              for (const e of sub.exprs) visitAssignTarget(init, e)
              if (ts.isIdentifier(init) && resolveAlias(env, symbolOfExpr(env, init)) === sym) fns.push(...sub.fns)
            }
          }
        }
      } else if (ts.isArrayLiteralExpression(lhs)) {
        for (let i = 0; i < lhs.elements.length; i++) {
          const elem = lhs.elements[i]!
          if (ts.isOmittedExpression(elem) || ts.isSpreadElement(elem) || !targetMentionsSym(elem)) continue
          const sub = resolvePropMembers(rhs, String(i), seen)
          tainted ||= sub.tainted
          if (ts.isBinaryExpression(elem) && elem.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            visitAssignTarget(elem.left, elem.right)
            for (const e of sub.exprs) visitAssignTarget(elem.left, e)
          } else {
            for (const e of sub.exprs) visitAssignTarget(elem, e)
            if (ts.isIdentifier(elem) && resolveAlias(env, symbolOfExpr(env, elem)) === sym) fns.push(...sub.fns)
          }
        }
      }
    }
    const visit = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && isAssignOp(n.operatorToken.kind)) {
        if (ts.isIdentifier(n.left) && resolveAlias(env, symbolOfExpr(env, n.left)) === sym) {
          exprs.push(n.right)
        } else if (n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
          visitAssignTarget(n.left, n.right)
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(decl.getSourceFile())
    return { exprs, fns, tainted }
  }
  const chainPropMutations = (
    file: TS.SourceFile,
    root: TS.Symbol,
    path: readonly string[],
    key: string,
    seen: Set<TS.Node>,
  ): ResolvedMembers => {
    const exprs: TS.Expression[] = []
    const fns: TS.FunctionLikeDeclaration[] = []
    let tainted = false
    const visit = (n: TS.Node): void => {
      if (ts.isBinaryExpression(n) && isAssignOp(n.operatorToken.kind)) {
        const lhs = unwrapParens(ts, n.left)
        if (lhs && (ts.isPropertyAccessExpression(lhs) || ts.isElementAccessExpression(lhs))) {
          const propKey = ts.isPropertyAccessExpression(lhs) ? lhs.name.text : writtenKey(env, lhs.argumentExpression)
          if (propKey === key && sameChain(accessChainOf(lhs.expression), root, path)) {
            exprs.push(n.right)
          }
        }
      } else if (ts.isCallExpression(n) && isObjectAssign(n) && n.arguments.length >= 2) {
        const targetArg = n.arguments[0]!
        if (!ts.isSpreadElement(targetArg) && sameChain(accessChainOf(targetArg), root, path)) {
          for (let i = 1; i < n.arguments.length; i++) {
            const arg = n.arguments[i]!
            if (ts.isSpreadElement(arg)) {
              const spreadArr = unwrapCast(arg.expression)
              if (spreadArr && ts.isArrayLiteralExpression(spreadArr)) {
                for (const elem of spreadArr.elements) {
                  if (ts.isOmittedExpression(elem) || ts.isSpreadElement(elem)) continue
                  const sub = resolvePropMembers(elem, key, seen)
                  exprs.push(...sub.exprs)
                  fns.push(...sub.fns)
                  tainted ||= sub.tainted
                }
              }
              continue
            }
            const sub = resolvePropMembers(arg, key, seen)
            exprs.push(...sub.exprs)
            fns.push(...sub.fns)
            tainted ||= sub.tainted
          }
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(file)
    return { exprs, fns, tainted }
  }
  const propMemberInLiteral = (obj: TS.ObjectLiteralExpression, key: string, seen: Set<TS.Node>): ResolvedMembers => {
    const exprs: TS.Expression[] = []
    const fns: TS.FunctionLikeDeclaration[] = []
    let tainted = false
    for (const prop of obj.properties) {
      if (ts.isSpreadAssignment(prop)) {
        const sub = resolvePropMembers(prop.expression, key, seen)
        exprs.push(...sub.exprs)
        fns.push(...sub.fns)
        tainted ||= sub.tainted
        continue
      }
      if (!prop.name || propName(env, prop.name) !== key) continue
      exprs.length = 0
      fns.length = 0
      tainted = false
      if (ts.isPropertyAssignment(prop)) exprs.push(prop.initializer)
      else if (ts.isShorthandPropertyAssignment(prop)) exprs.push(prop.name)
      else if (ts.isMethodDeclaration(prop)) fns.push(prop)
      else if (ts.isGetAccessorDeclaration(prop)) exprs.push(...fnReturnExprs(prop))
    }
    return { exprs, fns, tainted }
  }
  const propMemberInClass = (
    cls: TS.ClassLikeDeclaration,
    key: string,
    wantStatic: boolean,
    ctorArgs?: readonly TS.Expression[],
    seen?: Set<TS.Node>,
  ): ResolvedMembers => {
    const exprs: TS.Expression[] = []
    const fns: TS.FunctionLikeDeclaration[] = []
    let tainted = false
    for (const member of cls.members) {
      if (!wantStatic && ts.isConstructorDeclaration(member)) {
        const args = ctorArgs ? expandCallArgs(ctorArgs) : []
        for (let i = 0; i < member.parameters.length; i++) {
          const param = member.parameters[i]!
          const isParamProp =
            ts.canHaveModifiers(param) &&
            ts
              .getModifiers(param)
              ?.some(
                (m) =>
                  m.kind === ts.SyntaxKind.PublicKeyword ||
                  m.kind === ts.SyntaxKind.PrivateKeyword ||
                  m.kind === ts.SyntaxKind.ProtectedKeyword ||
                  m.kind === ts.SyntaxKind.ReadonlyKeyword,
              )
          if (isParamProp && ts.isIdentifier(param.name) && param.name.text === key) {
            if (i < args.length) exprs.push(args[i]!)
            else if (param.initializer) exprs.push(param.initializer)
          }
        }
        if (member.body && seen) {
          withParamBindings(
            member,
            ctorArgs ?? [],
            () => {
              const visitCtor = (n: TS.Node): void => {
                if (ts.isFunctionLike(n) || ts.isClassLike(n)) return
                if (ts.isBinaryExpression(n) && isAssignOp(n.operatorToken.kind)) {
                  const lhs = unwrapParens(ts, n.left)
                  if (lhs && (ts.isPropertyAccessExpression(lhs) || ts.isElementAccessExpression(lhs))) {
                    const propKey = ts.isPropertyAccessExpression(lhs)
                      ? lhs.name.text
                      : writtenKey(env, lhs.argumentExpression)
                    const recv = unwrapParens(ts, lhs.expression)
                    if (propKey === key && recv?.kind === ts.SyntaxKind.ThisKeyword) {
                      const rhs = unwrapCast(n.right)
                      if (rhs && ts.isIdentifier(rhs)) {
                        const resolved = resolveDeclMembers(symbolOfExpr(env, rhs), seen)
                        exprs.push(...resolved.exprs)
                        fns.push(...resolved.fns)
                        tainted ||= resolved.tainted
                      }
                      exprs.push(n.right)
                    }
                  }
                }
                ts.forEachChild(n, visitCtor)
              }
              ts.forEachChild(member.body!, visitCtor)
            },
            seen,
          )
        }
        continue
      }
      const isStatic = Boolean(
        ts.canHaveModifiers(member) && ts.getModifiers(member)?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword),
      )
      if (isStatic !== wantStatic || !member.name || propName(env, member.name) !== key) continue
      if (ts.isPropertyDeclaration(member) && member.initializer) exprs.push(member.initializer)
      else if (ts.isMethodDeclaration(member)) fns.push(member)
      else if (ts.isGetAccessorDeclaration(member)) exprs.push(...fnReturnExprs(member))
    }
    return { exprs, fns, tainted }
  }
  const resolveClassLike = (expr: TS.Node | undefined): TS.ClassLikeDeclaration | undefined => {
    const cur = unwrapCast(expr)
    if (!cur) return undefined
    if (ts.isClassExpression(cur)) return cur
    if (ts.isIdentifier(cur) || ts.isPropertyAccessExpression(cur)) {
      const sym = resolveAlias(env, ts.isIdentifier(cur) ? symbolOfExpr(env, cur) : checker.getSymbolAtLocation(cur))
      const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
      if (decl && ts.isClassDeclaration(decl)) return decl
    }
    return undefined
  }
  const resolveBindingElement = (decl: TS.BindingElement, seen: Set<TS.Node>): ResolvedMembers => {
    const exprs: TS.Expression[] = []
    const fns: TS.FunctionLikeDeclaration[] = []
    let tainted = false
    if (decl.initializer) exprs.push(decl.initializer)
    const pattern = decl.parent
    const containerExprs: TS.Expression[] = []
    if (ts.isVariableDeclaration(pattern.parent)) {
      if (pattern.parent.initializer) containerExprs.push(pattern.parent.initializer)
    } else if (ts.isBindingElement(pattern.parent)) {
      const parentRes = resolveBindingElement(pattern.parent, seen)
      containerExprs.push(...parentRes.exprs)
      tainted ||= parentRes.tainted
    }
    const key = ts.isObjectBindingPattern(pattern)
      ? bindingKey(decl)
      : ts.isArrayBindingPattern(pattern)
        ? String(pattern.elements.indexOf(decl))
        : undefined
    if (key !== undefined) {
      for (const container of containerExprs) {
        const sub = resolvePropMembers(container, key, seen)
        exprs.push(...sub.exprs)
        fns.push(...sub.fns)
        tainted ||= sub.tainted
      }
    }
    return { exprs, fns, tainted }
  }
  const resolveDeclMembers = (sym: TS.Symbol | undefined, seen: Set<TS.Node>): ResolvedMembers => {
    const resolved = resolveAlias(env, sym)
    if (!resolved) return EMPTY_MEMBERS
    const bound = paramBindings.get(resolved)
    if (bound) return bound
    const fnDecl = resolved.declarations?.find(
      (d): d is TS.FunctionDeclaration => ts.isFunctionDeclaration(d) && Boolean(d.body),
    )
    if (fnDecl)
      return library && fnDecl.getSourceFile() === library
        ? EMPTY_MEMBERS
        : { exprs: [], fns: [fnDecl], tainted: false }
    const decl = resolved.valueDeclaration ?? resolved.declarations?.[0]
    if (!decl || (library && decl.getSourceFile() === library)) return EMPTY_MEMBERS
    if (ts.isExportAssignment(decl)) return { exprs: [decl.expression], fns: [], tainted: false }
    if (ts.isVariableDeclaration(decl)) return localAssignedExprs(decl, seen)
    if (ts.isBindingElement(decl)) return resolveBindingElement(decl, seen)
    return EMPTY_MEMBERS
  }
  const resolveArrayAt = (
    arrExpr: TS.Node,
    indexExpr: TS.Expression | undefined,
    seen: Set<TS.Node>,
  ): ResolvedMembers => {
    const key = indexExpr ? writtenKey(env, indexExpr) : undefined
    if (key !== undefined && /^\d+$/.test(key)) return resolvePropMembers(arrExpr, key, seen)
    const cur = unwrapCast(arrExpr)
    if (!cur) return EMPTY_MEMBERS
    if (ts.isArrayLiteralExpression(cur)) {
      const exprs: TS.Expression[] = []
      for (const elem of cur.elements) {
        if (ts.isOmittedExpression(elem)) continue
        exprs.push(ts.isSpreadElement(elem) ? elem.expression : elem)
      }
      return { exprs, fns: [], tainted: false }
    }
    if (ts.isIdentifier(cur)) {
      const sym = resolveAlias(env, symbolOfExpr(env, cur))
      if (sym && restParamBindings.has(sym)) {
        return { exprs: [...restParamBindings.get(sym)!], fns: [], tainted: false }
      }
      const declRes = resolveDeclMembers(symbolOfExpr(env, cur), seen)
      const exprs: TS.Expression[] = []
      let tainted = declRes.tainted
      for (const target of declRes.exprs) {
        const sub = resolveArrayAt(target, indexExpr, seen)
        exprs.push(...sub.exprs)
        tainted ||= sub.tainted
      }
      return { exprs, fns: [], tainted }
    }
    return EMPTY_MEMBERS
  }
  const resolvePropMembers = (objExpr: TS.Node | undefined, key: string, seen: Set<TS.Node>): ResolvedMembers => {
    const cur = unwrapCast(objExpr)
    if (!cur) return EMPTY_MEMBERS
    // If an inline cast on the receiver claims a net-branded property whose net differs from (or is absent on)
    // the unwrapped expression's own property, refuse peer identity.
    if (objExpr && hasTypeCast(objExpr)) {
      const outerProp = checker.getTypeAtLocation(objExpr).getProperty(key)
      const outerStep = outerProp ? netBrandStep(env, checker.getTypeOfSymbol(outerProp), library) : undefined
      if (outerStep?.net) {
        const innerProp = checker.getTypeAtLocation(cur).getProperty(key)
        const innerStep = innerProp ? netBrandStep(env, checker.getTypeOfSymbol(innerProp), library) : undefined
        if (!innerStep?.net || !samePeerSet(innerStep.net, outerStep.net)) {
          return { exprs: [], fns: [], tainted: true }
        }
      }
    }
    let keys = propSeen.get(cur)
    if (keys?.has(key)) return EMPTY_MEMBERS
    if (!keys) {
      keys = new Set()
      propSeen.set(cur, keys)
    }
    keys.add(key)
    try {
      if (cur.kind === ts.SyntaxKind.ThisKeyword) {
        return thisBinding ? resolvePropMembers(thisBinding, key, seen) : EMPTY_MEMBERS
      }
      if (ts.isObjectLiteralExpression(cur)) return propMemberInLiteral(cur, key, seen)
      if (ts.isArrayLiteralExpression(cur)) {
        const exprs: TS.Expression[] = []
        const idx = /^\d+$/.test(key) ? Number(key) : -1
        let hasSpread = false
        for (let i = 0; i < cur.elements.length; i++) {
          const elem = cur.elements[i]!
          if (ts.isSpreadElement(elem)) {
            hasSpread = true
            exprs.push(elem.expression)
          } else if (!ts.isOmittedExpression(elem) && (hasSpread || i === idx)) {
            exprs.push(elem)
          }
        }
        return { exprs, fns: [], tainted: false }
      }
      if (ts.isClassExpression(cur)) return propMemberInClass(cur, key, true)
      if (ts.isNewExpression(cur)) {
        const cls = resolveClassLike(cur.expression)
        return cls ? propMemberInClass(cls, key, false, cur.arguments ?? [], seen) : EMPTY_MEMBERS
      }
      if (ts.isConditionalExpression(cur)) {
        const a = resolvePropMembers(cur.whenTrue, key, seen)
        const b = resolvePropMembers(cur.whenFalse, key, seen)
        return { exprs: [...a.exprs, ...b.exprs], fns: [...a.fns, ...b.fns], tainted: a.tainted || b.tainted }
      }
      if (ts.isBinaryExpression(cur)) {
        const kind = cur.operatorToken.kind
        if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
          const a = resolvePropMembers(cur.left, key, seen)
          const b = resolvePropMembers(cur.right, key, seen)
          return { exprs: [...a.exprs, ...b.exprs], fns: [...a.fns, ...b.fns], tainted: a.tainted || b.tainted }
        }
        if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.CommaToken) {
          return resolvePropMembers(cur.right, key, seen)
        }
      }
      if (ts.isCallExpression(cur)) {
        if (isObjectAssign(cur)) {
          // If the un-narrowed `Object.assign(...)` intersection itself has an overloaded net builder property
          // (e.g. `const ow: DefinedNet<RealNet> = Object.assign({}, realNet, { state })` or merged nets),
          // mark it tainted immediately regardless of any narrowing annotation or cast on the outer binding.
          const assignProp = checker.getTypeAtLocation(cur).getProperty(key)
          if (assignProp) {
            const step = netBrandStep(env, checker.getTypeOfSymbol(assignProp), library)
            if (step.tagged && !step.net) return { exprs: [], fns: [], tainted: true }
          }
          const exprs: TS.Expression[] = []
          const fns: TS.FunctionLikeDeclaration[] = []
          let tainted = false
          const inspectSource = (src: TS.Expression): void => {
            const sub = resolvePropMembers(src, key, seen)
            exprs.push(...sub.exprs)
            fns.push(...sub.fns)
            tainted ||= sub.tainted
          }
          for (const arg of cur.arguments) {
            if (ts.isSpreadElement(arg)) {
              const spreadArr = unwrapCast(arg.expression)
              if (spreadArr && ts.isArrayLiteralExpression(spreadArr)) {
                for (const elem of spreadArr.elements) {
                  if (!ts.isOmittedExpression(elem) && !ts.isSpreadElement(elem)) inspectSource(elem)
                }
              }
              continue
            }
            inspectSource(arg)
          }
          return { exprs, fns, tainted }
        }
        if (isObjectCreate(cur) && cur.arguments[0] && !ts.isSpreadElement(cur.arguments[0])) {
          const protoRes = resolvePropMembers(cur.arguments[0], key, seen)
          const protoProp = checker.getTypeAtLocation(cur.arguments[0]).getProperty(key)
          if (protoProp) {
            const step = netBrandStep(env, checker.getTypeOfSymbol(protoProp), library)
            if (step.tagged && !step.net) return { exprs: [], fns: [], tainted: true }
          }
          return protoRes
        }
        const callee = unwrapCast(cur.expression)
        if (callee && ts.isPropertyAccessExpression(callee) && callee.name.text === 'at') {
          const recvType = checker.getTypeAtLocation(callee.expression)
          if (real(env, recvType).some((m) => checker.isArrayType(m) || checker.isTupleType(m))) {
            const elems = resolveArrayAt(callee.expression, cur.arguments[0], seen)
            const exprs: TS.Expression[] = []
            const fns: TS.FunctionLikeDeclaration[] = []
            let tainted = elems.tainted
            for (const elem of elems.exprs) {
              const elemProp = checker.getTypeAtLocation(elem).getProperty(key)
              if (elemProp) {
                const step = netBrandStep(env, checker.getTypeOfSymbol(elemProp), library)
                if (step.tagged && !step.net) return { exprs: [], fns: [], tainted: true }
              }
              const sub = resolvePropMembers(elem, key, seen)
              exprs.push(...sub.exprs)
              fns.push(...sub.fns)
              tainted ||= sub.tainted
            }
            return { exprs, fns, tainted }
          }
        }
        const recv =
          callee && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))
            ? callee.expression
            : undefined
        const exprs: TS.Expression[] = []
        const fns: TS.FunctionLikeDeclaration[] = []
        let tainted = false
        for (const fn of resolveFns(cur.expression, new Set())) {
          withThisBinding(recv, () => {
            withParamBindings(
              fn,
              cur.arguments,
              () => {
                for (const ret of fnReturnExprs(fn)) {
                  const sub = resolvePropMembers(ret, key, seen)
                  exprs.push(...sub.exprs)
                  fns.push(...sub.fns)
                  tainted ||= sub.tainted
                }
              },
              seen,
            )
          })
        }
        return { exprs, fns, tainted }
      }
      if (isImmutableModuleNamespace(env, cur)) {
        return resolveDeclMembers(checker.getTypeAtLocation(cur).getProperty(key), seen)
      }
      const exprs: TS.Expression[] = []
      const fns: TS.FunctionLikeDeclaration[] = []
      let tainted = false
      const chain = accessChainOf(cur)
      if (chain) {
        const files = new Set<TS.SourceFile>([cur.getSourceFile()])
        const declFile = (chain.root.valueDeclaration ?? chain.root.declarations?.[0])?.getSourceFile()
        if (declFile) files.add(declFile)
        for (const file of files) {
          const muts = chainPropMutations(file, chain.root, chain.path, key, seen)
          exprs.push(...muts.exprs)
          fns.push(...muts.fns)
          tainted ||= muts.tainted
        }
      }
      if (ts.isIdentifier(cur)) {
        const sym = resolveAlias(env, symbolOfExpr(env, cur))
        if (sym && restParamBindings.has(sym)) {
          const rest = restParamBindings.get(sym)!
          const idx = /^\d+$/.test(key) ? Number(key) : -1
          if (idx >= 0 && idx < rest.length) return { exprs: [rest[idx]!], fns: [], tainted: false }
          return EMPTY_MEMBERS
        }
        const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
        if (decl && ts.isModuleDeclaration(decl)) {
          return resolveDeclMembers(checker.getTypeAtLocation(cur).getProperty(key), seen)
        }
        if (decl && ts.isClassDeclaration(decl)) {
          return propMemberInClass(decl, key, true)
        }
        const declRes = resolveDeclMembers(symbolOfExpr(env, cur), seen)
        tainted ||= declRes.tainted
        for (const target of declRes.exprs) {
          const targetProp = checker.getTypeAtLocation(target).getProperty(key)
          if (targetProp) {
            const step = netBrandStep(env, checker.getTypeOfSymbol(targetProp), library)
            if (step.tagged && !step.net) return { exprs: [], fns: [], tainted: true }
          }
          const sub = resolvePropMembers(target, key, seen)
          exprs.push(...sub.exprs)
          fns.push(...sub.fns)
          tainted ||= sub.tainted
        }
      } else if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
        const sym = resolveAlias(env, checker.getSymbolAtLocation(cur))
        const decl = sym?.valueDeclaration ?? sym?.declarations?.[0]
        if (decl && ts.isModuleDeclaration(decl)) {
          return resolveDeclMembers(checker.getTypeAtLocation(cur).getProperty(key), seen)
        }
        if (decl && ts.isClassDeclaration(decl)) {
          return propMemberInClass(decl, key, true)
        }
        const subKey = ts.isPropertyAccessExpression(cur) ? cur.name.text : writtenKey(env, cur.argumentExpression)
        if (subKey !== undefined) {
          const parentRes = resolvePropMembers(cur.expression, subKey, seen)
          tainted ||= parentRes.tainted
          for (const target of parentRes.exprs) {
            const targetProp = checker.getTypeAtLocation(target).getProperty(key)
            if (targetProp) {
              const step = netBrandStep(env, checker.getTypeOfSymbol(targetProp), library)
              if (step.tagged && !step.net) return { exprs: [], fns: [], tainted: true }
            }
            const sub = resolvePropMembers(target, key, seen)
            exprs.push(...sub.exprs)
            fns.push(...sub.fns)
            tainted ||= sub.tainted
          }
        }
      }
      return { exprs, fns, tainted }
    } finally {
      keys.delete(key)
    }
  }
  const resolveFns = (expr: TS.Node | undefined, seen = new Set<TS.Node>()): TS.FunctionLikeDeclaration[] => {
    const cur = unwrapCast(expr)
    if (!cur || seen.has(cur)) return []
    seen.add(cur)
    if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) return [cur]
    if (ts.isConditionalExpression(cur)) {
      return [...resolveFns(cur.whenTrue, seen), ...resolveFns(cur.whenFalse, seen)]
    }
    if (ts.isBinaryExpression(cur)) {
      const kind = cur.operatorToken.kind
      if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
        return [...resolveFns(cur.left, seen), ...resolveFns(cur.right, seen)]
      }
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.CommaToken) {
        return resolveFns(cur.right, seen)
      }
    }
    if (ts.isCallExpression(cur)) {
      const callee = unwrapCast(cur.expression)
      const recv =
        callee && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))
          ? callee.expression
          : undefined
      const out: TS.FunctionLikeDeclaration[] = []
      for (const fn of resolveFns(cur.expression, seen)) {
        withThisBinding(recv, () => {
          withParamBindings(
            fn,
            cur.arguments,
            () => {
              for (const ret of fnReturnExprs(fn)) out.push(...resolveFns(ret, seen))
            },
            seen,
          )
        })
      }
      return out
    }
    if (ts.isIdentifier(cur)) {
      const { exprs, fns } = resolveDeclMembers(symbolOfExpr(env, cur), seen)
      const out = [...fns]
      for (const e of exprs) out.push(...resolveFns(e, seen))
      return out
    }
    if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
      const key = ts.isPropertyAccessExpression(cur) ? cur.name.text : writtenKey(env, cur.argumentExpression)
      if (key === undefined) return []
      const { exprs, fns } = resolvePropMembers(cur.expression, key, seen)
      const out = [...fns]
      for (const e of exprs) out.push(...resolveFns(e, seen))
      return out
    }
    return []
  }
  const overwrittenCall = (expr: TS.Node | undefined, seen = new Set<TS.Node>()): boolean => {
    const cur = unwrapCast(expr)
    if (!cur || seen.has(cur)) return false
    seen.add(cur)
    const ownStep = checkStep(cur)
    if (ownStep.tagged && !ownStep.net) return true
    // An inline `as` or `<T>` cast that claims a net brand with different (or absent) peer identity than the
    // underlying expression must not manufacture or switch peer identity.
    if (expr && hasTypeCast(expr)) {
      const outerStep = checkStep(expr)
      if (outerStep.net && (!ownStep.net || !samePeerSet(ownStep.net, outerStep.net))) return true
    }
    if (ts.isConditionalExpression(cur)) {
      return overwrittenCall(cur.whenTrue, seen) || overwrittenCall(cur.whenFalse, seen)
    }
    if (ts.isBinaryExpression(cur)) {
      const kind = cur.operatorToken.kind
      if (kind === ts.SyntaxKind.BarBarToken || kind === ts.SyntaxKind.QuestionQuestionToken) {
        return overwrittenCall(cur.left, seen) || overwrittenCall(cur.right, seen)
      }
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.CommaToken) {
        return overwrittenCall(cur.right, seen)
      }
    }
    if (ts.isCallExpression(cur)) {
      const callee = unwrapCast(cur.expression)
      if (!callee) return false
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'at') {
        const recvType = checker.getTypeAtLocation(callee.expression)
        if (real(env, recvType).some((m) => checker.isArrayType(m) || checker.isTupleType(m))) {
          const elems = resolveArrayAt(callee.expression, cur.arguments[0], seen)
          if (elems.tainted || elems.exprs.some((e) => overwrittenCall(e, seen))) return true
        }
      }
      if (overwrittenCall(cur.expression, seen)) return true
      const recv =
        ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee) ? callee.expression : undefined
      for (const fn of resolveFns(callee, new Set())) {
        const hit = withThisBinding(recv, () =>
          withParamBindings(fn, cur.arguments, () => fnReturnExprs(fn).some((ret) => overwrittenCall(ret, seen)), seen),
        )
        if (hit) return true
      }
      return false
    }
    if (ts.isIdentifier(cur)) {
      const resolved = resolveDeclMembers(symbolOfExpr(env, cur), seen)
      return resolved.tainted || resolved.exprs.some((e) => overwrittenCall(e, seen))
    }
    if (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
      const key = ts.isPropertyAccessExpression(cur) ? cur.name.text : writtenKey(env, cur.argumentExpression)
      if (key === undefined) return false
      const resolved = resolvePropMembers(cur.expression, key, seen)
      return resolved.tainted || resolved.exprs.some((e) => overwrittenCall(e, seen))
    }
    return false
  }
  const definer = unwrap(node.expression)
  if (!definer) return new Set()
  const netType = checkStep(node.expression).net
  if (!netType || overwrittenCall(definer)) return new Set()
  return peersFromNetType(env, netType)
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
