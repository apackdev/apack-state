// `tsc`-parity `@ts-expect-error` / `@ts-ignore` suppression directive scanner for `@apackdev/state/graph`.
import type * as TS from 'typescript'
import type { TsModule } from './program.ts'

const LINE_EXPECT_ERROR = /^\/\/\/?\s*(@ts-(?:expect-error|ignore))/
const BLOCK_LAST_LINE_EXPECT_ERROR = /^\s*(?:\/|\*)*\s*(@ts-(?:expect-error|ignore))/
const TABLE_BUILDERS = new Set(['starts', 'follows', 'loads', 'calls', 'arms', 'holds'])

const lineDirective = (ts: TsModule, source: TS.SourceFile, line: number): string | undefined => {
  const start = source.getPositionOfLineAndCharacter(line, 0)
  const end = source.getPositionOfLineAndCharacter(line + 1, 0)
  const scanner = ts.createScanner(source.languageVersion, false, source.languageVariant, source.text.slice(start, end))
  for (let tok = scanner.scan(); tok !== ts.SyntaxKind.EndOfFileToken; tok = scanner.scan()) {
    if (tok === ts.SyntaxKind.SingleLineCommentTrivia) {
      const match = LINE_EXPECT_ERROR.exec(scanner.getTokenText())
      if (match) return match[1]
    }
    if (tok === ts.SyntaxKind.MultiLineCommentTrivia) {
      const text = scanner.getTokenText()
      const match = BLOCK_LAST_LINE_EXPECT_ERROR.exec(text.slice(0, -2))
      if (match) return match[1]
    }
  }
  return undefined
}

const checkTarget = (ts: TsModule, source: TS.SourceFile, target: TS.Node): string | undefined => {
  const targetLine = source.getLineAndCharacterOfPosition(target.getStart(source)).line
  const ranges = [
    ...(ts.getTrailingCommentRanges(source.text, target.pos) ?? []),
    ...(ts.getLeadingCommentRanges(source.text, target.pos) ?? []),
  ]
  const blockEndDirectives = new Map<number, string>()
  for (const range of ranges) {
    if (range.kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      const last =
        source.text
          .slice(range.pos, range.end - 2)
          .split(/\r?\n/)
          .at(-1) ?? ''
      const match = BLOCK_LAST_LINE_EXPECT_ERROR.exec(last)
      if (match) blockEndDirectives.set(source.getLineAndCharacterOfPosition(range.end).line, match[1]!)
    }
  }
  for (let line = targetLine - 1; line >= 0; line--) {
    const dir = blockEndDirectives.get(line) ?? lineDirective(ts, source, line)
    if (dir) return dir
    const lineText = source.text.slice(
      source.getPositionOfLineAndCharacter(line, 0),
      source.getPositionOfLineAndCharacter(line + 1, 0),
    )
    if (lineText.trim() !== '' && !/^\s*\/\//.test(lineText)) return undefined
  }
  return undefined
}

const tableBuilderBody = (ts: TsModule, child: TS.Node): TS.ConciseBody | undefined => {
  if (!ts.isPropertyAssignment(child) && !ts.isMethodDeclaration(child)) return undefined
  const name = child.name
  const key = ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined
  if (!key || !TABLE_BUILDERS.has(key)) return undefined
  if (ts.isMethodDeclaration(child)) return child.body
  let init: TS.Expression = child.initializer
  while (ts.isParenthesizedExpression(init)) init = init.expression
  return ts.isFunctionLike(init) ? init.body : undefined
}

const fieldDirective = (ts: TsModule, source: TS.SourceFile, expr: TS.Node | undefined): string | undefined => {
  if (!expr) return undefined
  const direct = checkTarget(ts, source, expr)
  if (direct) return direct
  let found: string | undefined
  const walkBody = (body: TS.ConciseBody): void => {
    if (!ts.isBlock(body)) {
      walk(body)
      return
    }
    for (const stmt of body.statements) {
      if (ts.isReturnStatement(stmt) && stmt.expression) walk(stmt.expression)
    }
  }
  const walk = (child: TS.Node): void => {
    if (found) return
    const parent = child.parent as TS.Node | undefined
    const isField =
      ts.isPropertyAssignment(child) ||
      ts.isShorthandPropertyAssignment(child) ||
      ts.isSpreadAssignment(child) ||
      ts.isMethodDeclaration(child) ||
      Boolean(parent && (ts.isArrayLiteralExpression(parent) || ts.isCallExpression(parent)))
    if (isField) {
      const dir = checkTarget(ts, source, child)
      if (dir) {
        found = dir
        return
      }
    }
    const builderBody = tableBuilderBody(ts, child)
    if (builderBody) {
      walkBody(builderBody)
      return
    }
    if (ts.isFunctionLike(child)) return
    ts.forEachChild(child, walk)
  }
  walk(expr)
  return found
}

/**
 * The `@ts-expect-error` or `@ts-ignore` directive applying to `node`, its enclosing declaration/return/property, or
 * any field/table-builder entry of its definition outside handler bodies (matching `tsc`), if any.
 */
export const leadingSuppressDirective = (
  ts: TsModule,
  source: TS.SourceFile,
  node: TS.CallExpression,
): string | undefined => {
  const direct = checkTarget(ts, source, node) ?? fieldDirective(ts, source, node.arguments[0])
  if (direct) return direct
  let cur: TS.Node = node
  while (cur.parent && ts.isParenthesizedExpression(cur.parent)) {
    cur = cur.parent
    const dir = checkTarget(ts, source, cur)
    if (dir) return dir
  }
  const parent = cur.parent as TS.Node | undefined
  if (!parent) return undefined
  if (
    ts.isExportAssignment(parent) ||
    ts.isReturnStatement(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isExpressionStatement(parent)
  )
    return checkTarget(ts, source, parent)
  if (ts.isVariableDeclaration(parent) && parent.initializer === cur) {
    const declDir = checkTarget(ts, source, parent)
    if (declDir) return declDir
    const declList = parent.parent
    const stmt = declList?.parent as TS.Node | undefined
    if (
      stmt &&
      ts.isVariableStatement(stmt) &&
      ((ts.isVariableDeclarationList(declList) && declList.declarations[0] === parent) ||
        source.getLineAndCharacterOfPosition(parent.getStart(source)).line ===
          source.getLineAndCharacterOfPosition(stmt.getStart(source)).line)
    )
      return checkTarget(ts, source, stmt)
  }
  return undefined
}
