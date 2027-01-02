// Check the handoff, including methods reached via an alias. The type checker
// tells us which contract the call implements and which arguments are callbacks.
// This keeps the rule independent of how a local variable or a port is named.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import ts from 'typescript-6'

const tables = new Set(['Host', 'System', 'Port', 'WorkScope', 'HoldScope', 'StoreTold', 'BindingSubscription'])
const external = new Set([
  'Ports',
  'Calls',
  'Outside',
  'Watch',
  'Clock',
  'Store',
  'Unit',
  'Options',
  'Peer',
  'Port',
  'ViewHost',
  'Work',
  'Acquire',
  'System',
  'BindingSource',
  'Subscriber',
  'Then',
])

function check(compiler, files) {
  const checker = compiler.getTypeChecker()
  const problems = []
  const owner = (sig) => {
    const decl = sig?.getDeclaration()
    return decl && ts.findAncestor(decl, (n) => ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n))?.name.text
  }
  const signature = (n) => checker.getTypeAtLocation(n).getNonNullableType().getCallSignatures()[0]
  const boundary = (n) => {
    if (!ts.isCallExpression(n)) return false
    const fn = checker.getResolvedSignature(n)?.getDeclaration()
    return fn && ts.isFunctionDeclaration(fn) && (fn.name?.text === 'outsideHandler' || fn.name?.text === 'entryPoints')
  }
  // A function returned directly by a protected factory runs after the factory
  // has restored its caller. It must cross a boundary of its own.
  const enclosingBoundary = (node) =>
    ts.findAncestor(node.parent, (n) => {
      if (!ts.isArrowFunction(n) && !ts.isFunctionExpression(n)) return boundary(n)
      let parent = n.parent
      while (
        ts.isParenthesizedExpression(parent) ||
        ts.isAsExpression(parent) ||
        ts.isTypeAssertionExpression(parent) ||
        ts.isNonNullExpression(parent) ||
        ts.isSatisfiesExpression(parent) ||
        ts.isConditionalExpression(parent)
      )
        parent = parent.parent
      return ts.isReturnStatement(parent) || ts.isArrowFunction(parent) ? 'quit' : false
    })
  // .call and .apply preserve an external receiver (notably the store).
  // Check the external signature and the arguments it actually receives.
  const invocation = (node) => {
    const sig = checker.getResolvedSignature(node)
    const method = sig?.getDeclaration()
    const callee = node.expression
    if (method?.getSourceFile().isDeclarationFile) {
      const name = method.name?.text
      if (name === 'apply' && ts.isFunctionDeclaration(method)) {
        const [fn, , args] = node.arguments
        if (fn) return [signature(fn), args && ts.isArrayLiteralExpression(args) ? args.elements : undefined]
      }
      if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
        if (name === 'call') return [signature(callee.expression), node.arguments.slice(1)]
        const args = node.arguments[1]
        if (name === 'apply')
          return [signature(callee.expression), args && ts.isArrayLiteralExpression(args) ? args.elements : undefined]
      }
    }
    return [sig, node.arguments]
  }
  const guarded = (arg, seen = new Set()) => {
    if (seen.has(arg)) return false
    seen.add(arg)
    if (boundary(arg) || checker.getTypeAtLocation(arg).flags & ts.TypeFlags.Undefined) return true
    if (ts.isParenthesizedExpression(arg)) return guarded(arg.expression, seen)
    if (ts.isIdentifier(arg)) {
      const decl = checker.getSymbolAtLocation(arg)?.valueDeclaration
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) return guarded(decl.initializer, seen)
      // A runtime forwards the already protected callbacks it got from the host.
      return decl && ts.isParameter(decl) && owner(signature(arg)) === 'Outside'
    }
    if (ts.isConditionalExpression(arg)) return guarded(arg.whenTrue, seen) && guarded(arg.whenFalse, seen)
    if (ts.isBinaryExpression(arg) && arg.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
      return guarded(arg.left, seen) && guarded(arg.right, seen)
    if (ts.isArrowFunction(arg)) {
      // Initializers and destructuring can run user code before the body.
      if (arg.parameters.some((p) => p.initializer || !ts.isIdentifier(p.name))) return false
      // A no-op, or a thunk that directly enters a guarded turn.
      return ts.isBlock(arg.body)
        ? arg.body.statements.length === 0
        : ts.isCallExpression(arg.body) &&
            guarded(arg.body.expression, seen) &&
            arg.body.arguments.every((a) => ts.isIdentifier(a) || ts.isArrowFunction(a))
    }
    return false
  }
  for (const file of files) {
    const source = compiler.getSourceFile(file)
    const fail = (node, message) =>
      problems.push(file + ':' + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1) + ' ' + message)
    const visit = (node) => {
      if (ts.isObjectLiteralExpression(node)) {
        const name = checker.getContextualType(node)?.symbol?.name
        if (tables.has(name) && !boundary(node.parent)) fail(node, name + ' needs entryPoints')
      }
      if (ts.isCallExpression(node)) {
        const [sig, args] = invocation(node)
        const port = owner(sig)
        if (external.has(port) && !ts.isParameter(sig.getDeclaration().parent)) {
          if (!enclosingBoundary(node)) fail(node, port + ' called outside the boundary')
          sig.getParameters().forEach((parameter, i) => {
            if (args && !args[i]) return
            const expected = checker.getTypeOfSymbolAtLocation(parameter, node).getNonNullableType()
            if (expected.getCallSignatures().length && (!args || !guarded(args[i])))
              fail(args?.[i] ?? node, port + '.' + parameter.name + ' needs outsideHandler')
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return problems
}

const options = {
  strict: true,
  types: [],
  lib: ['lib.es2022.d.ts'],
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
}
test('foreign calls, callbacks and exported capabilities cross the handler boundary', () => {
  const files = [
    'contract/work.ts',
    'host/index.ts',
    'host/holding.ts',
    'host/job.ts',
    'host/resource.ts',
    'runtime/index.ts',
    'package/index.ts',
    'package/vue.ts',
  ]
  assert.deepEqual(check(ts.createProgram(files, options), files), [])
})

test('detects bare entry points, extracted port methods and escaped callbacks', () => {
  const file = 'tools/unprotected.ts'
  const host = ts.createCompilerHost(options)
  const read = host.readFile
  host.readFile = (name) =>
    name === file
      ? `
    import { outsideHandler as protect } from '../contract/change.ts'
    import type { Clock, Store, StoreTold } from '../host/index.ts'
    declare const clock: Clock
    declare const store: Store
    const now = clock['now']
    now()
    const after = clock.after
    const escaped = () => now()
    const told: StoreTold = { durable() {}, lost() {} }
    protect(() => {
      after(1, escaped)
      after(1, protect(escaped))
      store.step.call(store, () => now())
      store.step.call(store, protect(() => now()))
      Reflect.apply(store.step, store, [escaped])
      store.step.apply(store, [escaped])
      now()
      const safeNow = protect(() => now())
      after(1, (_time = now()) => {})
      after(1, (_time = now()) => safeNow())
      store.step(({ name }) => {})
      after(1, protect((_time = now()) => {}))
      return () => now()
    })
    protect(() => () => now())
    protect(() => (function () { return now() }))
    protect(() => protect(() => now()))
    protect(() => store.watermark ? protect(now) : (() => now()) as typeof now)
  `
      : read(name)
  const problems = check(ts.createProgram([file], options, host), [file])
  assert.deepEqual(problems, [
    file + ':7 Clock called outside the boundary',
    file + ':9 Clock called outside the boundary',
    file + ':10 StoreTold needs entryPoints',
    file + ':12 Clock.run needs outsideHandler',
    file + ':14 Store.run needs outsideHandler',
    file + ':16 Store.run needs outsideHandler',
    file + ':17 Store.run needs outsideHandler',
    file + ':20 Clock.run needs outsideHandler',
    file + ':21 Clock.run needs outsideHandler',
    file + ':22 Store.run needs outsideHandler',
    file + ':24 Clock called outside the boundary',
    file + ':26 Clock called outside the boundary',
    file + ':27 Clock called outside the boundary',
    file + ':29 Clock called outside the boundary',
  ])
})
