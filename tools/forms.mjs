// The ledger of forms: every form the door accepts, its cell in the grid of RFC §6.6 (when it exists, what it owes),
// how it differs from any other form in the same cell, whether `graph/` reads it, and the exemplar that declares it.
// The check derives the door's forms from `door/index.ts` (via the TypeScript 6 type checker plus an AST walk of
// conditional branches) and counts non-empty declarations in wired `exemplars/*.ts` by syntax tree (never by word
// search), so a form added to the door without a row, a stale row, two undifferentiated forms in one cell, a forbidden
// cell, or a form no wired exemplar declares all fail `npm run check`.
import * as fs from 'node:fs'
import * as path from 'node:path'
import ts from 'typescript-6'

/** The rows and columns of the RFC §6.6 grid (what a state declares outside itself). */
export const GRID = {
  exists: ['while active', 'while a field asks, per key', 'when called', 'when asked'],
  owes: ['read: may drop', 'write: owed', 'hold: acquire and release', 'state'],
}

/** Cells explicitly forbidden by RFC §6.6. */
const FORBIDDEN_CELLS = new Map([
  ['when called | write: owed', 'RFC §6.6 forbids (when called | write: owed): a write is a state entered'],
])

// Structural state keys on `Typed` that describe state shape rather than a behavioural form
const STRUCTURAL_KEYS = new Set(['data', 'initial', 'states'])
// AnswerScope helpers that construct an outcome rather than declaring an answer form
const ANSWER_SCOPE_HELPERS = new Set(['refuse'])
// Diagnostic refusal-sentinel type aliases used as mapped-type keys in `state()` / `NetDefiner` intersections
const REFUSAL_SENTINEL_ALIASES = new Set(['NoArgs', 'UntoldFix'])

const BASE_SCOPE_MEMBERS = [
  'ref',
  'at',
  'data',
  'snapshot',
  'now',
  'read',
  'raise',
  'tell',
  'report',
  'child',
  'call',
  'cancel',
  'arm',
  'disarm',
  'reload',
]

/** Every member each door scope hands out, checked against `door/index.ts` so no new verb slips onto any scope. */
export const SCOPE_MEMBERS = {
  Scope: [...BASE_SCOPE_MEMBERS],
  Keyed: [...BASE_SCOPE_MEMBERS, 'key'],
  CallScope: [...BASE_SCOPE_MEMBERS, 'key', 'input'],
  CallFrom: ['data', 'child', 'key', 'input'],
  AnswerScope: [...BASE_SCOPE_MEMBERS, 'refuse', 'forward'],
  AnswerDoneScope: [...BASE_SCOPE_MEMBERS, 'refuse', 'forward', 'args', 'input'],
  WorkGiven: ['signal', 'ask', 'defer', 'defect', 'progress'],
  HoldScope: ['signal', 'report'],
}

/**
 * Every form the door accepts.
 * - `kind`: `'key'` on `Typed` / `state()` in `door/index.ts`, or `'call'` on `AnswerScope`.
 * - `exemplar`: an exemplar file wired into `export const exemplars` in `exemplars/index.ts` whose `run` reaches it.
 * - `case`: the exact wired exemplar test name in `exemplars/index.ts` (run on both `reference` and `core`) that
 *   exercises this form.
 * - `options`: every entry option key accepted by this form's builder (`null` for non-entry forms), derived from
 *   `door/index.ts` so no new option slips inside an existing form.
 * - `cell`: `null` for an in-system form (not declared outside the state), or one or more `{ exists, owes }` grid
 *   cells from `GRID`.
 * - `differs`: required for every pair of forms sharing a cell, naming how this form differs from each cell-mate.
 * - `graph`: whether `graph/` has to read this form and what it reads (what a new form costs the frozen analyser).
 */
export const FORMS = {
  on: {
    kind: 'key',
    is: 'Handles events sent to the state from outside or from peers and siblings',
    exemplar: 'listing.ts',
    case: 'a read that a newer one replaces, with no handler cancelling it',
    options: null,
    cell: null,
    graph: { reads: true, note: 'walks handler bodies for moves, tells, raises, arms, calls and reports' },
  },
  internal: {
    kind: 'key',
    is: 'Handles events the state raised itself or received from its holds and children',
    exemplar: 'open-files.ts',
    case: 'a watcher held for as long as its state runs, reporting what changes',
    options: null,
    cell: null,
    graph: { reads: true, note: 'walks internal handler bodies as step handlers' },
  },
  answers: {
    kind: 'key',
    is: 'Answers asks sent to the state, as a synchronous step or two-phase prepare/work/done',
    exemplar: 'library.ts',
    case: 'apack library answers declared over DB and disk without commit callbacks',
    options: ['prepare', 'work', 'done'],
    cell: { exists: 'when asked', owes: 'write: owed' },
    graph: { reads: true, note: 'walks synchronous answer steps and two-phase prepare/done steps' },
  },
  entered: {
    kind: 'key',
    is: 'Runs as a step when the state is entered, inside the entering move',
    exemplar: 'flow-runs.ts',
    case: 'flows run one at a time from a queue, each followed and locked while it runs',
    options: null,
    cell: null,
    graph: { reads: true, note: 'walks entry step for moves, raises, tells, arms and calls' },
  },
  exit: {
    kind: 'key',
    // Replaces all 15 ENTITY_OPEN_FINISHED leave-reports in apack's entity-opening.ts (1b6afd4107):
    // lines 144, 148, 153, 162, 177, 183, 189, 196, 204, 217, 224, 247, 255, 277, 301.
    is: 'Runs as a step when the state is left, inside the leaving move',
    exemplar: 'entity-opening.ts',
    case: 'apack entity opening reporting finish once through exit on every way out',
    options: null,
    cell: null,
    graph: { reads: true, note: 'walks exit step for tells, raises, reports and cancels' },
  },
  holds: {
    kind: 'key',
    is: 'Acquires an external resource while the state is active and releases it when left',
    exemplar: 'open-files.ts',
    case: 'a watcher held for as long as its state runs, reporting what changes',
    options: ['args', 'acquire', 'release', 'acquired', 'failed'],
    cell: { exists: 'while active', owes: 'hold: acquire and release' },
    graph: { reads: true, note: 'walks acquired/failed steps and report calls from acquire' },
  },
  loads: {
    kind: 'key',
    is: 'Reconciled read work launched from data fields (or once without from), re-run on input change, reload or interval',
    exemplar: 'surface-data.ts',
    case: 'a surface loading what it shows by asking the state that holds it',
    options: ['from', 'each', 'args', 'work', 'done', 'progress', 'every', 'concurrency'],
    cell: [
      { exists: 'while a field asks, per key', owes: 'read: may drop' },
      { exists: 'while active', owes: 'read: may drop' },
    ],
    differs: {
      run: 'a load is launched again when what it is given changes, when a handler reloads it, and on its interval where it has one; a run is launched once on entry and may omit done',
      follows:
        'a load runs one-shot/reloaded/polled read work that settles once per launch; follows subscribes to a store/peer view that pushes ongoing row updates',
    },
    graph: { reads: true, note: 'walks args/each, work asks, and done/progress steps' },
  },
  follows: {
    kind: 'key',
    is: 'Subscribes to a named store or peer view while active and delivers each pushed update',
    exemplar: 'actions.ts',
    case: 'apack actions surface following list and detail views across filter, edit and remote delete',
    options: ['from', 'each', 'args', 'feature', 'view', 'updated'],
    cell: { exists: 'while a field asks, per key', owes: 'read: may drop' },
    differs: {
      loads:
        'follows subscribes to a live view stream that pushes updates until unfollowed; loads launches request/response read work',
    },
    graph: { reads: true, note: 'reads feature/view/from and walks updated steps' },
  },
  run: {
    kind: 'key',
    is: 'Standing read work launched once when the state is entered and aborted when left',
    exemplar: 'listing.ts',
    case: 'a read that a newer one replaces, with no handler cancelling it',
    options: ['args', 'work', 'progress', 'done'],
    cell: { exists: 'while active', owes: 'read: may drop' },
    differs: {
      loads:
        'a run is launched once when its state is entered and may leave out its done; a load is launched again on input change, reload or interval',
    },
    graph: { reads: true, note: 'walks work asks and optional done/progress steps' },
  },
  write: {
    kind: 'key',
    is: 'Owed work owned by a state that cannot be left until its work settles and done runs',
    exemplar: 'transaction.ts',
    case: 'a write of a state’s own, with the next one postponed and none cancelled',
    options: ['args', 'work', 'progress', 'done'],
    cell: { exists: 'while active', owes: 'write: owed' },
    graph: { reads: true, note: 'walks args, work asks, and done/progress steps' },
  },
  calls: {
    kind: 'key',
    is: 'Named external work launched imperatively by handlers via call and cancelled via cancel',
    exemplar: 'staging.ts',
    case: 'a call for each file, one at a time, and a call that a newer one replaces',
    options: ['whenPending', 'concurrency', 'args', 'work', 'progress', 'done'],
    cell: { exists: 'when called', owes: 'read: may drop' },
    differs: {
      arms: 'calls launches external async work or asks; arms schedules a clock timer owned by the state',
    },
    graph: { reads: true, note: 'walks work asks and done/progress steps, matching call/cancel sites' },
  },
  arms: {
    kind: 'key',
    is: 'Named clock timers armed and disarmed by handlers, firing expired when due',
    exemplar: 'staging.ts',
    case: 'a call for each file, one at a time, and a call that a newer one replaces',
    options: ['after', 'whenArmed', 'expired'],
    cell: { exists: 'when called', owes: 'read: may drop' },
    differs: {
      calls: 'arms waits on the host clock with no external work; calls launches external async work',
    },
    graph: { reads: true, note: 'walks expired steps, matching arm/disarm sites' },
  },
  postpones: {
    kind: 'key',
    is: 'Holds named events or asks queued unhandled while the state is active',
    exemplar: 'transaction.ts',
    case: 'a write of a state’s own, with the next one postponed and none cancelled',
    options: null,
    cell: null,
    graph: { reads: true, note: 'reads postponed event/ask names to track deferred handling' },
  },
  starts: {
    kind: 'key',
    is: 'Reconciles owned child states (single or per-key) from state data fields',
    exemplar: 'tabs.ts',
    case: 'a state for each open file, started and stopped by the list of them',
    options: ['from', 'each', 'state', 'args'],
    cell: { exists: 'while a field asks, per key', owes: 'state' },
    graph: { reads: true, note: 'reads started child state definitions and connects child reports/tells' },
  },
  forward: {
    kind: 'call',
    is: 'Answers an ask by forwarding it as plain data to a peer or child state',
    exemplar: 'forwarding.ts',
    case: 'an editor that saves each note after a pause, and passes on what it is asked to the system it names bare',
    options: null,
    cell: null,
    graph: { reads: true, note: 'tracks forwarded ask targets and dynamic target uncertainty in graph/analyse.ts' },
  },
}

const propNameOf = (name) => {
  if (
    ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
  ) {
    return name.text
  }
  if (ts.isComputedPropertyName(name)) {
    const inner = unwrapExpr(name.expression)
    if (
      inner !== undefined &&
      (ts.isStringLiteral(inner) || ts.isNumericLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner))
    ) {
      return inner.text
    }
  }
  return undefined
}

const typeNameRightText = (nameNode) => {
  if (ts.isIdentifier(nameNode)) return nameNode.text
  if (ts.isQualifiedName(nameNode)) return nameNode.right.text
  if (ts.isPropertyAccessExpression(nameNode)) return nameNode.name.text
  return undefined
}

const isRefusedTypeNode = (node) => ts.isTypeReferenceNode(node) && typeNameRightText(node.typeName) === 'Refused'

const isUndefinedTypeNode = (node) => node.kind === ts.SyntaxKind.UndefinedKeyword

/** Whether a checked TypeScript type consists solely of `undefined` and/or `Refused<...>`. */
const isNonFormCheckedType = (type) => {
  if (type.isUnion()) return type.types.every(isNonFormCheckedType)
  if ((type.flags & ts.TypeFlags.Undefined) !== 0) return true
  if (type.symbol?.name === 'Refused' || type.aliasSymbol?.name === 'Refused') return true
  return false
}

const isSymbolPropName = (name) => name.startsWith('__@')

const buildDoorProbeSource = (exportsFound, declInfo) => {
  const typeImports = ['Typed', 'AnswerScope']
  for (const name of [
    'Scope',
    'Keyed',
    'CallScope',
    'CallFrom',
    'WorkGiven',
    'NetDefiner',
    'DefinedNet',
    'Net',
    'State',
    'Shape',
    'Asks',
  ]) {
    if (exportsFound.has(name)) typeImports.push(name)
  }
  const hasStateValue = declInfo.stateDecl !== undefined

  const childType =
    exportsFound.has('State') && exportsFound.has('Shape') && exportsFound.has('Asks')
      ? 'State<Shape, { readonly type: string }, Asks>'
      : 'unknown'
  const lines = [
    `import type { ${typeImports.join(', ')} } from './door/index.ts'`,
    ...(hasStateValue ? [`import { state as __doorState } from './door/index.ts'`] : []),
    ...(declInfo.hasDefineNetValue && exportsFound.has('Net')
      ? [`import { defineNet as __doorDefineNet } from './door/index.ts'`]
      : []),
    `type Child = ${childType}`,
    `type FullShape = {`,
    `  data: { n: number; ks: readonly string[] }`,
    `  initial: 'a'`,
    `  states: { a: {} }`,
    `  starts: { k: Child }`,
    `  calls: { c: { each: number } }`,
    `  arms: { t: 'single' }`,
    `  loads: { l: 'each' }`,
    `  progress: string`,
    `}`,
    `type EmptyShape = {`,
    `  data: { n: number; ks: readonly string[] }`,
    `}`,
    `type AskQ = { args: { x: number }; answer: number; progress: string }`,
    `type FullAsks = { Q: AskQ }`,
    `type FullNet = {`,
    `  here: { h: { events: { type: 'E' }; asks: FullAsks } }`,
    `  peers: { p: { events: { type: 'E' }; asks: FullAsks } }`,
    `  views: { f: { v: { args: { x: number }; rows: readonly number[] } } }`,
    `}`,
  ]
  const typedArgs =
    declInfo.typedParamCount === 0
      ? ''
      : declInfo.typedParamCount === 1
        ? '<FullShape>'
        : `<${['FullShape', "''", 'FullShape', "{ type: 'E' }", 'FullAsks', "{ type: 'I' }"].slice(0, declInfo.typedParamCount).join(', ')}>`
  lines.push(`export type __FullTyped = Typed${typedArgs}`)
  const emptyTypedArgs =
    declInfo.typedParamCount === 0
      ? ''
      : declInfo.typedParamCount === 1
        ? '<EmptyShape>'
        : `<${['EmptyShape', "''", 'EmptyShape', "{ type: 'E' }", 'FullAsks', "{ type: 'I' }"].slice(0, declInfo.typedParamCount).join(', ')}>`
  lines.push(`export type __EmptyTyped = Typed${emptyTypedArgs}`)

  if (hasStateValue) {
    const stateArgs =
      declInfo.stateOuterParamCount === 0
        ? ''
        : `<${['FullShape', "{ type: 'E' }", 'FullAsks', "{ type: 'I' }"].slice(0, declInfo.stateOuterParamCount).join(', ')}>`
    if (declInfo.stateCurried) {
      lines.push(`type __StateDefiner = ReturnType<typeof __doorState${stateArgs}>`)
      lines.push(`export type __StateDef = Parameters<__StateDefiner>[0]`)
    } else {
      lines.push(`export type __StateDef = Parameters<typeof __doorState${stateArgs}>[0]`)
    }
  }

  if (exportsFound.has('NetDefiner') && exportsFound.has('Net')) {
    const netArgs =
      declInfo.netDefinerParamCount === 0
        ? ''
        : `<${['FullNet', 'FullShape', "{ type: 'E' }", 'FullAsks', "{ type: 'I' }"].slice(0, declInfo.netDefinerParamCount).join(', ')}>`
    lines.push(`export type __NetDef = Parameters<NetDefiner${netArgs}>[0]`)
  }
  if (exportsFound.has('DefinedNet') && exportsFound.has('Net')) {
    lines.push(`declare const __definedNet: DefinedNet<FullNet>`)
    if (declInfo.netStateParamCount !== undefined) {
      const nsArgs =
        declInfo.netStateParamCount === 0
          ? ''
          : `<${['FullShape', "{ type: 'E' }", 'FullAsks', "{ type: 'I' }"].slice(0, declInfo.netStateParamCount).join(', ')}>`
      lines.push(`type __NetStateDefiner = ReturnType<typeof __definedNet.state${nsArgs}>`)
      lines.push(`export type __NetStateDef = Parameters<__NetStateDefiner>[0]`)
    }
    if (declInfo.netNamedParamCount !== undefined) {
      lines.push(`declare const __netNamed: ReturnType<typeof __definedNet.define<'h'>>`)
      const nnArgs =
        declInfo.netNamedParamCount === 0
          ? ''
          : `<${['FullShape', "{ type: 'I' }"].slice(0, declInfo.netNamedParamCount).join(', ')}>`
      lines.push(`type __NetNamedDefiner = ReturnType<typeof __netNamed${nnArgs}>`)
      lines.push(`export type __NetNamedDef = Parameters<__NetNamedDefiner>[0]`)
    }
  }
  if (declInfo.hasDefineNetValue && exportsFound.has('Net')) {
    const dnArgs = declInfo.defineNetParamCount > 0 ? '<FullNet>' : ''
    lines.push(`export type __DefineNetResult = ReturnType<typeof __doorDefineNet${dnArgs}>`)
  }

  const answerArgs =
    declInfo.answerScopeParamCount === 0
      ? ''
      : `<${['FullShape', "''", "{ type: 'E' }", "{ type: 'I' }", 'AskQ', "'Q'"].slice(0, declInfo.answerScopeParamCount).join(', ')}>`
  lines.push(`export type __AnswerScope = AnswerScope${answerArgs}`)

  if (exportsFound.has('Scope')) {
    const scopeArgs =
      declInfo.scopeParamCount === 0
        ? ''
        : `<${['FullShape', "''", "{ type: 'E' }", "{ type: 'I' }"].slice(0, declInfo.scopeParamCount).join(', ')}>`
    lines.push(`export type __BaseScope = Scope${scopeArgs}`)
  }
  if (exportsFound.has('Keyed')) {
    const keyedArgs =
      declInfo.keyedParamCount === 0
        ? ''
        : `<${['FullShape', "''", "{ type: 'E' }", "{ type: 'I' }", 'string'].slice(0, declInfo.keyedParamCount).join(', ')}>`
    lines.push(`export type __KeyedScope = Keyed${keyedArgs}`)
  }
  if (exportsFound.has('CallScope')) {
    const callScopeArgs =
      declInfo.callScopeParamCount === 0
        ? ''
        : `<${['FullShape', "''", "{ type: 'E' }", "{ type: 'I' }", "'each'", 'number'].slice(0, declInfo.callScopeParamCount).join(', ')}>`
    lines.push(`export type __CallScope = CallScope${callScopeArgs}`)
  }
  if (exportsFound.has('CallFrom')) {
    const callFromArgs =
      declInfo.callFromParamCount === 0
        ? ''
        : `<${['FullShape', "''", "'each'", 'number'].slice(0, declInfo.callFromParamCount).join(', ')}>`
    lines.push(`export type __CallFrom = CallFrom${callFromArgs}`)
  }
  if (exportsFound.has('WorkGiven')) {
    const workGivenArgs =
      declInfo.workGivenParamCount === 0
        ? ''
        : exportsFound.has('Net')
          ? `<${['string', 'FullNet'].slice(0, declInfo.workGivenParamCount).join(', ')}>`
          : `<${['string'].slice(0, declInfo.workGivenParamCount).join(', ')}>`
    lines.push(`export type __WorkGiven = WorkGiven${workGivenArgs}`)
  }
  return `${lines.join('\n')}\n`
}

const declaredTypeOfVar = (d) => {
  if (d.type !== undefined) return d.type
  let init = d.initializer
  while (init !== undefined && ts.isParenthesizedExpression(init)) init = init.expression
  if (init !== undefined && ts.isAsExpression(init)) return init.type
  return undefined
}

const satisfiesTypeOfVar = (d) => {
  let init = d.initializer
  while (init !== undefined && ts.isParenthesizedExpression(init)) init = init.expression
  if (init !== undefined && ts.isSatisfiesExpression(init)) return init.type
  return undefined
}

const nonThisParamsTop = (params) => params.filter((p) => !(ts.isIdentifier(p.name) && p.name.text === 'this'))

const lookupStaticPropTypeNode = (objNode, keyName, declsByName, seen = new Set(), depth = 0) => {
  if (objNode === undefined || depth > 24 || seen.has(objNode)) return undefined
  seen.add(objNode)
  try {
    if (ts.isParenthesizedTypeNode(objNode)) {
      return lookupStaticPropTypeNode(objNode.type, keyName, declsByName, seen, depth + 1)
    }
    if (ts.isTypeAliasDeclaration(objNode)) {
      return lookupStaticPropTypeNode(objNode.type, keyName, declsByName, seen, depth + 1)
    }
    if (ts.isIntersectionTypeNode(objNode) || ts.isUnionTypeNode(objNode)) {
      for (const part of objNode.types) {
        const hit = lookupStaticPropTypeNode(part, keyName, declsByName, seen, depth + 1)
        if (hit !== undefined) return hit
      }
      return undefined
    }
    if (ts.isTypeLiteralNode(objNode) || ts.isInterfaceDeclaration(objNode)) {
      for (const member of objNode.members) {
        if (ts.isPropertySignature(member) && propNameOf(member.name) === keyName && member.type !== undefined) {
          return member.type
        }
        if (ts.isMethodSignature(member) && propNameOf(member.name) === keyName) return member
      }
      if (ts.isInterfaceDeclaration(objNode)) {
        for (const clause of objNode.heritageClauses ?? []) {
          for (const expr of clause.types) {
            if (ts.isIdentifier(expr.expression)) {
              const hit = lookupStaticPropTypeNode(
                declsByName.get(expr.expression.text),
                keyName,
                declsByName,
                seen,
                depth + 1,
              )
              if (hit !== undefined) return hit
            }
          }
        }
      }
      return undefined
    }
    if (ts.isTypeReferenceNode(objNode) && ts.isIdentifier(objNode.typeName)) {
      const target = declsByName.get(objNode.typeName.text)
      if (target !== undefined) return lookupStaticPropTypeNode(target, keyName, declsByName, seen, depth + 1)
    }
    return undefined
  } finally {
    seen.delete(objNode)
  }
}

const inspectStateTypeForProbe = (node, declsByName, seen = new Set(), depth = 0) => {
  if (node === undefined || depth > 24 || seen.has(node)) return undefined
  seen.add(node)
  try {
    if (ts.isParenthesizedTypeNode(node)) return inspectStateTypeForProbe(node.type, declsByName, seen, depth + 1)
    if (ts.isTypeAliasDeclaration(node)) return inspectStateTypeForProbe(node.type, declsByName, seen, depth + 1)
    if (ts.isFunctionTypeNode(node) || ts.isCallSignatureDeclaration(node) || ts.isMethodSignature(node)) {
      const params = nonThisParamsTop(node.parameters)
      const curried = params.length === 0 && node.type !== undefined
      return { outerParamCount: node.typeParameters?.length ?? 0, curried }
    }
    if (ts.isIndexedAccessTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.indexType) && ts.isStringLiteral(node.indexType.literal)) {
        const propType = lookupStaticPropTypeNode(node.objectType, node.indexType.literal.text, declsByName)
        if (propType !== undefined) return inspectStateTypeForProbe(propType, declsByName, seen, depth + 1)
      }
      return undefined
    }
    if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
      let best
      for (const part of node.types) {
        const hit = inspectStateTypeForProbe(part, declsByName, seen, depth + 1)
        if (hit !== undefined && (best === undefined || hit.outerParamCount > best.outerParamCount)) best = hit
      }
      return best
    }
    if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
      let best
      for (const member of node.members) {
        if (ts.isCallSignatureDeclaration(member)) {
          const hit = inspectStateTypeForProbe(member, declsByName, seen, depth + 1)
          if (hit !== undefined && (best === undefined || hit.outerParamCount > best.outerParamCount)) best = hit
        }
      }
      if (best !== undefined) return best
      if (ts.isInterfaceDeclaration(node)) {
        for (const clause of node.heritageClauses ?? []) {
          for (const expr of clause.types) {
            if (ts.isIdentifier(expr.expression)) {
              const target = declsByName.get(expr.expression.text)
              const hit = inspectStateTypeForProbe(target, declsByName, seen, depth + 1)
              if (hit !== undefined && (best === undefined || hit.outerParamCount > best.outerParamCount)) best = hit
            }
          }
        }
      }
      return best
    }
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
      const target = declsByName.get(node.typeName.text)
      if (target !== undefined) return inspectStateTypeForProbe(target, declsByName, seen, depth + 1)
    }
    return undefined
  } finally {
    seen.delete(node)
  }
}

const expandReturnExprBranches = (rawExpr, out = []) => {
  if (rawExpr === undefined) return out
  let cur = rawExpr
  while (ts.isParenthesizedExpression(cur)) cur = cur.expression
  if (ts.isConditionalExpression(cur)) {
    expandReturnExprBranches(cur.whenTrue, out)
    expandReturnExprBranches(cur.whenFalse, out)
    return out
  }
  out.push(rawExpr)
  return out
}

const collectBodyReturnExprs = (fnNode) => {
  if (fnNode?.body === undefined) return []
  if (!ts.isBlock(fnNode.body)) return expandReturnExprBranches(fnNode.body)
  const out = []
  const visit = (n) => {
    if (n === undefined) return
    if (ts.isReturnStatement(n)) {
      if (n.expression !== undefined) expandReturnExprBranches(n.expression, out)
      return
    }
    if (ts.isFunctionLike(n) && n !== fnNode) return
    ts.forEachChild(n, visit)
  }
  visit(fnNode.body)
  return out
}

const findStateDefParam = (stmt, targetName = 'state') => {
  const extractFromOuterFn = (outer) => {
    const outerParams = nonThisParamsTop(outer.parameters)
    const inners = []
    const params = []
    const returnTypes = []
    if (outer.type !== undefined) returnTypes.push(outer.type)
    for (const rawRet of collectBodyReturnExprs(outer)) {
      let cur = rawRet
      while (ts.isParenthesizedExpression(cur)) cur = cur.expression
      if (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) returnTypes.push(cur.type)
      const fn = unwrapExpr(rawRet)
      if (fn !== undefined && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        inners.push(fn)
        const p0 = nonThisParamsTop(fn.parameters)[0]
        if (p0 !== undefined) params.push(p0)
      }
    }
    if (inners.length > 0) {
      return {
        outer,
        inner: inners[0],
        inners,
        curried: true,
        param: params[0],
        params,
        outerReturnType: outer.type,
        returnTypes,
      }
    }
    if (outerParams.length === 0) {
      return {
        outer,
        inner: outer,
        inners: [],
        curried: true,
        param: undefined,
        params: [],
        outerReturnType: outer.type,
        returnTypes,
      }
    }
    return {
      outer,
      inner: outer,
      inners: [],
      curried: false,
      param: outerParams[0],
      params: outerParams[0] !== undefined ? [outerParams[0]] : [],
      outerReturnType: undefined,
      returnTypes: [],
    }
  }
  if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === targetName) {
    return extractFromOuterFn(stmt)
  }
  if (ts.isVariableStatement(stmt)) {
    for (const d of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.name.text !== targetName || d.initializer === undefined) continue
      const outer = unwrapExpr(d.initializer)
      if (outer === undefined || (!ts.isArrowFunction(outer) && !ts.isFunctionExpression(outer))) continue
      return extractFromOuterFn(outer)
    }
  }
  return undefined
}

const collectExportedValueDecls = (statements, exportName) => {
  const fnsByName = new Map()
  const varsByName = new Map()
  let exportedTarget
  let reExported = false
  for (const stmt of statements) {
    const exported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
    if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
      const list = fnsByName.get(stmt.name.text) ?? []
      list.push(stmt)
      fnsByName.set(stmt.name.text, list)
      if (exported && stmt.name.text === exportName) exportedTarget = exportName
    } else if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(d.name)) continue
        varsByName.set(d.name.text, d)
        if (exported && d.name.text === exportName) exportedTarget = exportName
      }
    } else if (
      ts.isExportDeclaration(stmt) &&
      stmt.exportClause !== undefined &&
      ts.isNamedExports(stmt.exportClause)
    ) {
      for (const spec of stmt.exportClause.elements) {
        if (spec.name.text !== exportName) continue
        if (stmt.moduleSpecifier !== undefined) {
          reExported = true
        } else {
          exportedTarget = (spec.propertyName ?? spec.name).text
        }
      }
    }
  }
  if (exportedTarget === undefined) {
    return { hasExport: reExported, targetName: undefined, fnStmts: [], varDecl: undefined }
  }
  // Follow local identifier alias chains (`export const state = makeState`) when no explicit type annotation overrides it
  const visited = new Set()
  let cur = exportedTarget
  while (!visited.has(cur)) {
    visited.add(cur)
    const vd = varsByName.get(cur)
    if (vd !== undefined && declaredTypeOfVar(vd) === undefined && vd.initializer !== undefined) {
      const init = unwrapExpr(vd.initializer)
      if (init !== undefined && ts.isIdentifier(init) && (varsByName.has(init.text) || fnsByName.has(init.text))) {
        cur = init.text
        continue
      }
    }
    break
  }
  return {
    hasExport: true,
    targetName: cur,
    fnStmts: fnsByName.get(cur) ?? [],
    varDecl: varsByName.get(cur),
  }
}

const collectExportedStateDecls = (statements) => collectExportedValueDecls(statements, 'state')

/**
 * Derives the door's accepted forms, scope members, and entry options directly from `door/index.ts` using both:
 * 1. The TypeScript 6 type checker on an in-memory probe instantiating `Typed`, `state()`, `NetDefiner`, and every
 *    door scope — resolving utility types (`Partial`, `Readonly`, `Record`), mapped types, string-literal keys,
 *    generic aliases, imported types, intersections, and interface heritage (`extends`).
 * 2. A syntactic walk of conditional branches on `Typed`, `state()` / `NetDefiner` `def` parameters, every scope,
 *    and every entry builder parameter so even a conditional key/verb/option that does not fire on `FullShape` is caught.
 */
export function doorForms(root) {
  const file = path.join(root, 'door', 'index.ts')
  if (!fs.existsSync(file)) return { error: 'door/index.ts not found', keys: new Set(), calls: new Set() }
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const exportsFound = new Set()
  const declsByName = new Map()
  for (const stmt of src.statements) {
    const exported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
    if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) {
      if (exported) exportsFound.add(stmt.name.text)
      declsByName.set(stmt.name.text, stmt)
    }
  }
  const srcStateDecls = collectExportedStateDecls(src.statements)
  let stateProbeInfo
  if (srcStateDecls.fnStmts.length > 0) {
    const overloads = srcStateDecls.fnStmts.filter((s) => s.body === undefined)
    if (overloads.length > 0) {
      for (const ov of overloads) {
        const curried = nonThisParamsTop(ov.parameters).length === 0 && ov.type !== undefined
        const count = ov.typeParameters?.length ?? 0
        if (stateProbeInfo === undefined || count > stateProbeInfo.outerParamCount) {
          stateProbeInfo = { outerParamCount: count, curried }
        }
      }
    } else {
      const found = findStateDefParam(srcStateDecls.fnStmts[0], srcStateDecls.targetName)
      if (found !== undefined) {
        stateProbeInfo = { outerParamCount: found.outer.typeParameters?.length ?? 0, curried: found.curried }
      }
    }
  } else if (srcStateDecls.varDecl !== undefined) {
    const declType = declaredTypeOfVar(srcStateDecls.varDecl)
    const fromType = declType !== undefined ? inspectStateTypeForProbe(declType, declsByName) : undefined
    if (fromType !== undefined) {
      stateProbeInfo = fromType
    } else {
      const found = findStateDefParam(srcStateDecls.varDecl.parent.parent, srcStateDecls.targetName)
      if (found !== undefined) {
        stateProbeInfo = { outerParamCount: found.outer.typeParameters?.length ?? 0, curried: found.curried }
      } else {
        stateProbeInfo = { outerParamCount: 0, curried: true }
      }
    }
  } else if (srcStateDecls.hasExport) {
    stateProbeInfo = { outerParamCount: 0, curried: true }
  }
  const srcDefineNetDecls = collectExportedValueDecls(src.statements, 'defineNet')
  let defineNetParamCount = 0
  if (srcDefineNetDecls.fnStmts.length > 0) {
    const overloads = srcDefineNetDecls.fnStmts.filter((s) => s.body === undefined)
    const sigs = overloads.length > 0 ? overloads : srcDefineNetDecls.fnStmts
    for (const s of sigs) defineNetParamCount = Math.max(defineNetParamCount, s.typeParameters?.length ?? 0)
  } else if (srcDefineNetDecls.varDecl !== undefined) {
    const declType = declaredTypeOfVar(srcDefineNetDecls.varDecl)
    const fromType = declType !== undefined ? inspectStateTypeForProbe(declType, declsByName) : undefined
    if (fromType !== undefined) {
      defineNetParamCount = fromType.outerParamCount
    } else if (srcDefineNetDecls.varDecl.initializer !== undefined) {
      const fn = unwrapExpr(srcDefineNetDecls.varDecl.initializer)
      if (fn !== undefined && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        defineNetParamCount = fn.typeParameters?.length ?? 0
      }
    }
  }
  const netStateShapeDecl = declsByName.get('NetStateBuilderShape') ?? declsByName.get('NetStateBuilder')
  const netStateProbeInfo =
    netStateShapeDecl !== undefined ? inspectStateTypeForProbe(netStateShapeDecl, declsByName) : undefined
  const netNamedShapeDecl = declsByName.get('NetNamedBuilderShape') ?? declsByName.get('NetNamedBuilder')
  const netNamedProbeInfo =
    netNamedShapeDecl !== undefined ? inspectStateTypeForProbe(netNamedShapeDecl, declsByName) : undefined
  const typedDecl = declsByName.get('Typed')
  const answerScopeDecl = declsByName.get('AnswerScope')
  const scopeDecl = declsByName.get('Scope')
  if (typedDecl === undefined) {
    return { error: 'door/index.ts declares no Typed type', keys: new Set(), calls: new Set() }
  }
  if (answerScopeDecl === undefined) {
    return { error: 'door/index.ts declares no AnswerScope type', keys: new Set(), calls: new Set() }
  }

  const keys = new Set()
  const calls = new Set()
  const scopes = {}
  const entryOptions = new Map()

  // 1. Type-checker extraction via an in-memory probe file (resolves all TS type constructs)
  const probeFile = path.resolve(root, '__forms_probe__.ts')
  const probeText = buildDoorProbeSource(exportsFound, {
    typedParamCount: typedDecl.typeParameters?.length ?? 0,
    answerScopeParamCount: answerScopeDecl.typeParameters?.length ?? 0,
    scopeParamCount: scopeDecl?.typeParameters?.length ?? 0,
    keyedParamCount: declsByName.get('Keyed')?.typeParameters?.length ?? 0,
    callScopeParamCount: declsByName.get('CallScope')?.typeParameters?.length ?? 0,
    callFromParamCount: declsByName.get('CallFrom')?.typeParameters?.length ?? 0,
    workGivenParamCount: declsByName.get('WorkGiven')?.typeParameters?.length ?? 0,
    netDefinerParamCount: declsByName.get('NetDefiner')?.typeParameters?.length ?? 0,
    netStateParamCount: netStateProbeInfo?.outerParamCount,
    netNamedParamCount: netNamedProbeInfo?.outerParamCount,
    hasDefineNetValue: srcDefineNetDecls.hasExport,
    defineNetParamCount,
    stateDecl: stateProbeInfo,
    stateOuterParamCount: stateProbeInfo?.outerParamCount ?? 0,
    stateCurried: stateProbeInfo?.curried ?? false,
  })
  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    types: [],
  }
  const baseHost = ts.createCompilerHost(compilerOptions, true)
  const isProbe = (name) => path.resolve(name) === probeFile
  const program = ts.createProgram([probeFile], compilerOptions, {
    ...baseHost,
    fileExists: (name) => isProbe(name) || baseHost.fileExists(name),
    readFile: (name) => (isProbe(name) ? probeText : baseHost.readFile(name)),
    getSourceFile: (name, version, onError, fresh) =>
      isProbe(name)
        ? ts.createSourceFile(name, probeText, version, true)
        : baseHost.getSourceFile(name, version, onError, fresh),
  })
  const checker = program.getTypeChecker()
  const probeSource = program.getSourceFile(probeFile)
  if (probeSource === undefined) {
    return { error: 'doorForms probe failed: could not load probe source', keys: new Set(), calls: new Set() }
  }
  const probeDiags = [...program.getSyntacticDiagnostics(probeSource), ...program.getSemanticDiagnostics(probeSource)]
  if (probeDiags.length > 0) {
    const detail = probeDiags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')).join('; ')
    return { error: `doorForms probe failed: ${detail}`, keys: new Set(), calls: new Set() }
  }

  const probeModule = checker.getSymbolAtLocation(probeSource)
  const probeExports = probeModule !== undefined ? checker.getExportsOfModule(probeModule) : []
  const exportedType = (name) => {
    const sym = probeExports.find((s) => s.name === name)
    return sym !== undefined ? checker.getDeclaredTypeOfSymbol(sym) : undefined
  }

  // Collect exact string values of refusal-sentinel key aliases (`NoArgs`, `UntoldFix`) declared in door/index.ts
  const doorSource = program.getSourceFile(path.resolve(file))
  const refusalSentinelKeys = new Set()
  const programDecls = new Map()
  if (doorSource !== undefined) {
    for (const stmt of doorSource.statements) {
      if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) {
        programDecls.set(stmt.name.text, stmt)
        if (
          ts.isTypeAliasDeclaration(stmt) &&
          REFUSAL_SENTINEL_ALIASES.has(stmt.name.text) &&
          ts.isLiteralTypeNode(stmt.type) &&
          ts.isStringLiteral(stmt.type.literal)
        ) {
          refusalSentinelKeys.add(stmt.type.literal.text)
        }
      }
    }
  }
  const programStateDecls =
    doorSource !== undefined ? collectExportedStateDecls(doorSource.statements) : { fnStmts: [], varDecl: undefined }
  const programDefineNetDecls =
    doorSource !== undefined
      ? collectExportedValueDecls(doorSource.statements, 'defineNet')
      : { fnStmts: [], varDecl: undefined }
  const excludedStateKeys = new Set([...STRUCTURAL_KEYS, ...refusalSentinelKeys])

  const addCheckedKeys = (type, targetSet, excludedNames, includeNonForm = false) => {
    if (type === undefined) return
    if (type.isUnionOrIntersection()) {
      for (const part of type.types) addCheckedKeys(part, targetSet, excludedNames, includeNonForm)
    }
    for (const prop of type.getProperties()) {
      if (isSymbolPropName(prop.name) || excludedNames.has(prop.name)) continue
      if (!includeNonForm) {
        const propType = checker.getTypeOfSymbol(prop)
        if (isNonFormCheckedType(propType)) continue
      }
      targetSet.add(prop.name)
    }
  }

  const fullTyped = exportedType('__FullTyped')
  const emptyTyped = exportedType('__EmptyTyped')
  const stateDefType = exportedType('__StateDef')
  const netDefType = exportedType('__NetDef')
  const netStateDefType = exportedType('__NetStateDef')
  const netNamedDefType = exportedType('__NetNamedDef')
  const defineNetResultType = exportedType('__DefineNetResult')
  const defineNetDefTypes = []
  const collectCheckedDefFromNetObj = (netObjType, seen = new Set()) => {
    if (netObjType === undefined || seen.has(netObjType)) return
    seen.add(netObjType)
    if (netObjType.isUnionOrIntersection()) {
      for (const part of netObjType.types) collectCheckedDefFromNetObj(part, seen)
      return
    }
    const collectDefParamFromCallable = (fnType, stage = 0, seenFn = new Set()) => {
      if (fnType === undefined || stage > 3 || seenFn.has(fnType)) return
      seenFn.add(fnType)
      if (fnType.isUnionOrIntersection()) {
        for (const part of fnType.types) collectDefParamFromCallable(part, stage, seenFn)
        return
      }
      for (const sig of fnType.getCallSignatures()) {
        const ret = sig.getReturnType()
        const retSigs = ret.getCallSignatures()
        if (retSigs.length > 0 && stage < 3) {
          collectDefParamFromCallable(ret, stage + 1, seenFn)
        } else if (sig.parameters.length > 0) {
          const p0Type = checker.getTypeOfSymbol(sig.parameters[0])
          if ((p0Type.flags & (ts.TypeFlags.String | ts.TypeFlags.Number | ts.TypeFlags.Boolean)) === 0) {
            defineNetDefTypes.push(p0Type)
          }
        }
      }
    }
    for (const prop of netObjType.getProperties()) {
      if (isSymbolPropName(prop.name) || prop.name === 'peers' || prop.name === 'resolve') continue
      collectDefParamFromCallable(checker.getTypeOfSymbol(prop))
    }
  }
  collectCheckedDefFromNetObj(defineNetResultType)

  const typedKeys = new Set()
  addCheckedKeys(fullTyped, typedKeys, excludedStateKeys)
  addCheckedKeys(emptyTyped, typedKeys, excludedStateKeys)
  for (const k of typedKeys) keys.add(k)
  addCheckedKeys(stateDefType, keys, excludedStateKeys)
  addCheckedKeys(netDefType, keys, excludedStateKeys)
  addCheckedKeys(netStateDefType, keys, excludedStateKeys)
  addCheckedKeys(netNamedDefType, keys, excludedStateKeys)
  for (const dt of defineNetDefTypes) addCheckedKeys(dt, keys, excludedStateKeys)

  // Also inspect nested child-state types under `states` (`StatesKey`) recursively so child/grandchild forms cannot hide
  const checkedChildStateTypes = []
  const seenStatesContainers = new Set()
  const seenChildStateTypes = new Set()
  const collectPropsOfChecked = (type, propName, out = [], seen = new Set()) => {
    if (type === undefined || seen.has(type)) return out
    seen.add(type)
    if (type.isUnionOrIntersection()) {
      for (const part of type.types) collectPropsOfChecked(part, propName, out, seen)
      return out
    }
    const p = type.getProperty(propName)
    if (p !== undefined) out.push(checker.getTypeOfSymbol(p))
    return out
  }
  const collectCheckedChildStates = (containerType, isFromTyped, depth = 0) => {
    if (containerType === undefined || depth > 8 || seenStatesContainers.has(containerType)) return
    seenStatesContainers.add(containerType)
    if (containerType.isUnionOrIntersection()) {
      for (const part of containerType.types) collectCheckedChildStates(part, isFromTyped, depth)
      return
    }
    const pushChild = (childType) => {
      if (childType === undefined || isNonFormCheckedType(childType) || seenChildStateTypes.has(childType)) return
      seenChildStateTypes.add(childType)
      if (isFromTyped) {
        addCheckedKeys(childType, typedKeys, excludedStateKeys)
        for (const k of typedKeys) keys.add(k)
      } else {
        addCheckedKeys(childType, keys, excludedStateKeys)
      }
      checkedChildStateTypes.push(childType)
      for (const nestedStates of collectPropsOfChecked(childType, 'states')) {
        collectCheckedChildStates(nestedStates, isFromTyped, depth + 1)
      }
    }
    for (const info of checker.getIndexInfosOfType(containerType)) pushChild(info.type)
    for (const prop of containerType.getProperties()) {
      if (isSymbolPropName(prop.name)) continue
      pushChild(checker.getTypeOfSymbol(prop))
    }
  }
  for (const [rt, isFromTyped] of [
    [fullTyped, true],
    [emptyTyped, true],
    [stateDefType, false],
    [netDefType, false],
    [netStateDefType, false],
    [netNamedDefType, false],
    ...defineNetDefTypes.map((dt) => [dt, false]),
  ]) {
    if (rt === undefined) continue
    for (const statesType of collectPropsOfChecked(rt, 'states')) {
      collectCheckedChildStates(statesType, isFromTyped)
    }
  }

  const answerScopeType = exportedType('__AnswerScope')
  const baseScopeType = exportedType('__BaseScope')
  const baseScopeNames = new Set(
    baseScopeType !== undefined
      ? baseScopeType
          .getProperties()
          .map((p) => p.name)
          .filter((n) => !isSymbolPropName(n))
      : [],
  )
  const answerScopeExcluded = new Set([...baseScopeNames, ...ANSWER_SCOPE_HELPERS])
  addCheckedKeys(answerScopeType, calls, answerScopeExcluded)

  // Collect every door scope's members from the checker
  const scopeExports = [
    ['Scope', baseScopeType],
    ['Keyed', exportedType('__KeyedScope')],
    ['CallScope', exportedType('__CallScope')],
    ['CallFrom', exportedType('__CallFrom')],
    ['AnswerScope', answerScopeType],
    ['WorkGiven', exportedType('__WorkGiven')],
  ]
  for (const [scopeName, scopeType] of scopeExports) {
    if (scopeType === undefined) continue
    scopes[scopeName] = new Set()
    addCheckedKeys(scopeType, scopes[scopeName], new Set())
  }

  // 2. AST + type-checker walk of conditional/utility/mapped branches in program's door/index.ts
  const programTypedDecl = programDecls.get('Typed')
  const programAnswerScopeDecl = programDecls.get('AnswerScope')

  const resolveTypeNameSymbol = (nameNode) => {
    const loc = ts.isQualifiedName(nameNode)
      ? nameNode.right
      : ts.isPropertyAccessExpression(nameNode)
        ? nameNode.name
        : nameNode
    const sym = checker.getSymbolAtLocation(loc)
    return sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(sym) : sym
  }

  /** Whether a type AST subtree references any type parameter bound in `typeEnv` or free outside `node`. */
  const usesTypeEnv = (node, typeEnv) => {
    if (node === undefined) return false
    const rootFile = node.pos >= 0 ? node.getSourceFile() : undefined
    let found = false
    const seenDecls = new Set()
    const scan = (n, scopeRoot) => {
      if (found) return
      if (ts.isTypeQueryNode(n)) {
        const sym = resolveTypeNameSymbol(n.exprName)
        for (const d of sym?.declarations ?? []) {
          if (seenDecls.has(d)) continue
          seenDecls.add(d)
          if (ts.isVariableDeclaration(d)) {
            const dt = declaredTypeOfVar(d)
            if (dt !== undefined) scan(dt, scopeRoot)
            const st = satisfiesTypeOfVar(d)
            if (st !== undefined) scan(st, scopeRoot)
            if (
              d.initializer !== undefined &&
              d.parent?.parent?.parent !== undefined &&
              !ts.isSourceFile(d.parent.parent.parent)
            ) {
              scan(d.initializer, scopeRoot)
            }
          } else if ((ts.isParameter(d) || ts.isPropertySignature(d)) && d.type !== undefined) {
            scan(d.type, scopeRoot)
          } else if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isMethodSignature(d)) {
            scan(d, d)
          }
        }
      }
      if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) {
        if (scopeRoot === node && typeEnv.has(n.typeName.text)) {
          found = true
          return
        }
        if (n.pos >= 0) {
          const sym = checker.getSymbolAtLocation(n.typeName)
          if (sym !== undefined && (sym.flags & ts.SymbolFlags.TypeParameter) !== 0) {
            const scopeFile = scopeRoot.pos >= 0 ? scopeRoot.getSourceFile() : rootFile
            const isLocal =
              scopeFile !== undefined &&
              sym.declarations?.some(
                (d) =>
                  ts.isTypeParameterDeclaration(d) &&
                  d.pos >= 0 &&
                  d.getSourceFile() === scopeFile &&
                  d.pos >= scopeRoot.pos &&
                  d.end <= scopeRoot.end,
              )
            if (!isLocal) {
              found = true
              return
            }
          } else if (sym !== undefined) {
            const resolved = (sym.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(sym) : sym
            for (const d of resolved.declarations ?? []) {
              if (
                (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) &&
                d.parent !== undefined &&
                !ts.isSourceFile(d.parent) &&
                !seenDecls.has(d)
              ) {
                seenDecls.add(d)
                scan(ts.isTypeAliasDeclaration(d) ? d.type : d, d)
              }
            }
          }
        }
      }
      ts.forEachChild(n, (child) => scan(child, scopeRoot))
    }
    scan(node, node)
    return found
  }

  const bindTypeParams = (decl, typeArguments, callerEnv) => {
    const nextEnv = new Map()
    const params = decl.typeParameters ?? []
    const args = typeArguments ?? []
    for (let i = 0; i < params.length; i++) {
      if (args[i] !== undefined) {
        nextEnv.set(params[i].name.text, { node: args[i], env: callerEnv })
      } else if (params[i].default !== undefined) {
        nextEnv.set(params[i].name.text, { node: params[i].default, env: nextEnv })
      }
    }
    return nextEnv
  }

  const shadowInferParams = (extendsType, typeEnv) => {
    if (extendsType === undefined || typeEnv.size === 0) return typeEnv
    let nextEnv
    const scan = (n) => {
      if (ts.isInferTypeNode(n)) {
        const name = n.typeParameter.name.text
        if (typeEnv.has(name)) {
          nextEnv ??= new Map(typeEnv)
          nextEnv.delete(name)
        }
      }
      ts.forEachChild(n, scan)
    }
    scan(extendsType)
    return nextEnv ?? typeEnv
  }

  /** Resolves explicit AST type/function declarations behind a `typeof x` (`TypeQueryNode`). */
  const resolveTypeQueryAstNodes = (tqNode) => {
    const res = []
    const sym = resolveTypeNameSymbol(tqNode.exprName)
    for (const d of sym?.declarations ?? []) {
      if (ts.isVariableDeclaration(d)) {
        const dt = declaredTypeOfVar(d)
        if (dt !== undefined) res.push(dt)
        const st = satisfiesTypeOfVar(d)
        if (st !== undefined) res.push(st)
      } else if ((ts.isParameter(d) || ts.isPropertySignature(d)) && d.type !== undefined) {
        res.push(d.type)
      } else if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isMethodSignature(d)) {
        res.push(d)
      }
    }
    return res
  }

  /** Collects every property/index/mapped/element value AST type node of `objNode` when an indexed access key is non-literal. */
  const lookupAllPropertyTypes = (objNode, typeEnv, depth = 0, out = [], seen = new Set()) => {
    if (objNode === undefined || depth > 24 || seen.has(objNode)) return out
    seen.add(objNode)
    try {
      if (ts.isParenthesizedTypeNode(objNode) || ts.isTypeAliasDeclaration(objNode) || ts.isTypeOperatorNode(objNode)) {
        return lookupAllPropertyTypes(objNode.type, typeEnv, depth + 1, out, seen)
      }
      if (ts.isTypeQueryNode(objNode)) {
        for (const tn of resolveTypeQueryAstNodes(objNode)) {
          lookupAllPropertyTypes(tn, new Map(), depth + 1, out, seen)
        }
        return out
      }
      if (ts.isArrayTypeNode(objNode)) {
        out.push({ node: objNode.elementType, env: typeEnv, key: undefined })
        return out
      }
      if (ts.isTupleTypeNode(objNode)) {
        for (const el of objNode.elements) {
          if (ts.isRestTypeNode(el) || (ts.isNamedTupleMember(el) && el.dotDotDotToken !== undefined)) {
            lookupAllPropertyTypes(el.type, typeEnv, depth + 1, out, seen)
          } else {
            const inner = ts.isNamedTupleMember(el) || ts.isOptionalTypeNode(el) ? el.type : el
            out.push({ node: inner, env: typeEnv, key: undefined })
          }
        }
        return out
      }
      if (ts.isConditionalTypeNode(objNode)) {
        lookupAllPropertyTypes(objNode.trueType, shadowInferParams(objNode.extendsType, typeEnv), depth + 1, out, seen)
        lookupAllPropertyTypes(objNode.falseType, typeEnv, depth + 1, out, seen)
        return out
      }
      if (ts.isIntersectionTypeNode(objNode) || ts.isUnionTypeNode(objNode)) {
        for (const m of objNode.types) lookupAllPropertyTypes(m, typeEnv, depth + 1, out, seen)
        return out
      }
      if (ts.isMappedTypeNode(objNode)) {
        if (objNode.type !== undefined) {
          const shadowedEnv = new Map(typeEnv)
          shadowedEnv.delete(objNode.typeParameter.name.text)
          out.push({ node: objNode.type, env: shadowedEnv, key: undefined })
        }
        return out
      }
      if (ts.isIndexedAccessTypeNode(objNode)) {
        for (const hit of resolveIndexedAccessTypes(objNode.objectType, objNode.indexType, typeEnv, depth + 1)) {
          lookupAllPropertyTypes(hit.node, hit.env, depth + 1, out, seen)
        }
        return out
      }
      if (ts.isTypeLiteralNode(objNode) || ts.isInterfaceDeclaration(objNode)) {
        if (ts.isInterfaceDeclaration(objNode)) {
          for (const clause of objNode.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const refName = ts.isIdentifier(expr.expression) ? expr.expression.text : undefined
              if (refName !== undefined && typeEnv.has(refName)) {
                const bound = typeEnv.get(refName)
                lookupAllPropertyTypes(bound.node, bound.env, depth + 1, out, seen)
                continue
              }
              if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && expr.typeArguments?.length === 1) {
                lookupAllPropertyTypes(expr.typeArguments[0], typeEnv, depth + 1, out, seen)
                continue
              }
              const sym = resolveTypeNameSymbol(expr.expression)
              for (const decl of sym?.declarations ?? []) {
                if (ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl)) {
                  lookupAllPropertyTypes(
                    ts.isTypeAliasDeclaration(decl) ? decl.type : decl,
                    bindTypeParams(decl, expr.typeArguments, typeEnv),
                    depth + 1,
                    out,
                    seen,
                  )
                }
              }
            }
          }
        }
        for (const member of objNode.members) {
          if (ts.isPropertySignature(member) && member.type !== undefined) {
            out.push({ node: member.type, env: typeEnv, key: propNameOf(member.name) })
          } else if (ts.isMethodSignature(member)) {
            out.push({ node: member, env: typeEnv, key: propNameOf(member.name) })
          } else if (ts.isIndexSignatureDeclaration(member) && member.type !== undefined) {
            out.push({ node: member.type, env: typeEnv, key: undefined })
          }
        }
        return out
      }
      if (ts.isTypeReferenceNode(objNode)) {
        const refName = ts.isIdentifier(objNode.typeName) ? objNode.typeName.text : undefined
        if (refName !== undefined) {
          if (typeEnv.has(refName)) {
            const bound = typeEnv.get(refName)
            lookupAllPropertyTypes(bound.node, bound.env, depth + 1, out, seen)
            return out
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && objNode.typeArguments?.length === 1) {
            lookupAllPropertyTypes(objNode.typeArguments[0], typeEnv, depth + 1, out, seen)
            return out
          }
          if ((refName === 'Array' || refName === 'ReadonlyArray') && objNode.typeArguments?.length === 1) {
            out.push({ node: objNode.typeArguments[0], env: typeEnv, key: undefined })
            return out
          }
          if (refName === 'Record' && objNode.typeArguments?.length === 2) {
            out.push({ node: objNode.typeArguments[1], env: typeEnv, key: undefined })
            return out
          }
          if (refName === 'Pick' && objNode.typeArguments?.length === 2) {
            const picked = extractStringLiterals(objNode.typeArguments[1], typeEnv, depth + 1, 'may', new Set(), true)
            if (picked !== undefined) {
              for (const k of picked) {
                for (const hit of lookupPropertyTypes(objNode.typeArguments[0], k, typeEnv, depth + 1)) {
                  out.push({ node: hit.node, env: hit.env, key: k })
                }
              }
            } else {
              lookupAllPropertyTypes(objNode.typeArguments[0], typeEnv, depth + 1, out, seen)
            }
            return out
          }
          if (refName === 'Omit' && objNode.typeArguments?.length === 2) {
            const omitted = extractStringLiterals(objNode.typeArguments[1], typeEnv, depth + 1, 'must')
            const allKeys = keyofKeys(objNode.typeArguments[0], typeEnv, depth + 1, 'may')
            if (omitted !== undefined && allKeys !== undefined) {
              for (const k of allKeys) {
                if (!omitted.has(k)) {
                  for (const hit of lookupPropertyTypes(objNode.typeArguments[0], k, typeEnv, depth + 1)) {
                    out.push({ node: hit.node, env: hit.env, key: k })
                  }
                }
              }
            } else {
              lookupAllPropertyTypes(objNode.typeArguments[0], typeEnv, depth + 1, out, seen)
            }
            return out
          }
        }
        const sym = resolveTypeNameSymbol(objNode.typeName)
        for (const decl of sym?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl)) {
            lookupAllPropertyTypes(
              ts.isTypeAliasDeclaration(decl) ? decl.type : decl,
              bindTypeParams(decl, objNode.typeArguments, typeEnv),
              depth + 1,
              out,
              seen,
            )
          } else if (ts.isTypeParameterDeclaration(decl) && decl.constraint !== undefined) {
            lookupAllPropertyTypes(decl.constraint, typeEnv, depth + 1, out, seen)
          }
        }
      }
      return out
    } finally {
      seen.delete(objNode)
    }
  }

  /** Resolves `objNode[indexNode]` into `{ node, env, key }` hits; falls back to all elements/properties when `indexNode` is non-literal or generic. */
  const resolveIndexedAccessTypes = (objNode, indexNode, typeEnv, depth = 0) => {
    const mayKeys = extractStringLiterals(indexNode, typeEnv, depth + 1, 'may', new Set(), true, true)
    if (mayKeys !== undefined) {
      const out = []
      for (const k of mayKeys) {
        for (const hit of lookupPropertyTypes(objNode, k, typeEnv, depth + 1)) {
          out.push({ node: hit.node, env: hit.env, key: k })
        }
      }
      return out
    }
    return lookupAllPropertyTypes(objNode, typeEnv, depth + 1)
  }

  /** Collects every AST type node (and lexical `typeEnv`) of property `keyName` across branches/members of `objNode`. */
  const lookupPropertyTypes = (objNode, keyName, typeEnv, depth = 0, out = [], seen = new Set()) => {
    if (objNode === undefined || depth > 32) return out
    if (ts.isParenthesizedTypeNode(objNode) || ts.isTypeAliasDeclaration(objNode) || ts.isTypeOperatorNode(objNode)) {
      return lookupPropertyTypes(objNode.type, keyName, typeEnv, depth + 1, out, seen)
    }
    if (ts.isArrayTypeNode(objNode)) {
      if (/^(0|[1-9]\d*)$/.test(keyName)) {
        out.push({ node: objNode.elementType, env: typeEnv })
      }
      return out
    }
    if (ts.isTupleTypeNode(objNode)) {
      if (/^(0|[1-9]\d*)$/.test(keyName)) {
        const targetIdx = Number(keyName)
        let pos = 0
        let sawRest = false
        for (const el of objNode.elements) {
          if (ts.isRestTypeNode(el) || (ts.isNamedTupleMember(el) && el.dotDotDotToken !== undefined)) {
            sawRest = true
            for (const hit of lookupAllPropertyTypes(el.type, typeEnv, depth + 1)) {
              out.push({ node: hit.node, env: hit.env })
            }
            continue
          }
          const inner = ts.isNamedTupleMember(el) || ts.isOptionalTypeNode(el) ? el.type : el
          if (sawRest || pos === targetIdx) {
            out.push({ node: inner, env: typeEnv })
            if (!sawRest) break
          }
          pos++
        }
      }
      return out
    }
    if (ts.isTypeQueryNode(objNode)) {
      if (seen.has(objNode)) return out
      seen.add(objNode)
      for (const tn of resolveTypeQueryAstNodes(objNode)) {
        lookupPropertyTypes(tn, keyName, new Map(), depth + 1, out, seen)
      }
      seen.delete(objNode)
      return out
    }
    if (ts.isConditionalTypeNode(objNode)) {
      lookupPropertyTypes(
        objNode.trueType,
        keyName,
        shadowInferParams(objNode.extendsType, typeEnv),
        depth + 1,
        out,
        seen,
      )
      lookupPropertyTypes(objNode.falseType, keyName, typeEnv, depth + 1, out, seen)
      return out
    }
    if (ts.isIntersectionTypeNode(objNode) || ts.isUnionTypeNode(objNode)) {
      for (const m of objNode.types) lookupPropertyTypes(m, keyName, typeEnv, depth + 1, out, seen)
      return out
    }
    if (ts.isInterfaceDeclaration(objNode)) {
      for (const clause of objNode.heritageClauses ?? []) {
        for (const expr of clause.types) {
          if (seen.has(expr)) continue
          const refName = ts.isIdentifier(expr.expression) ? expr.expression.text : undefined
          if (refName !== undefined && typeEnv.has(refName)) {
            const bound = typeEnv.get(refName)
            seen.add(expr)
            lookupPropertyTypes(bound.node, keyName, bound.env, depth + 1, out, seen)
            seen.delete(expr)
            continue
          }
          if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && expr.typeArguments?.length === 1) {
            seen.add(expr)
            lookupPropertyTypes(expr.typeArguments[0], keyName, typeEnv, depth + 1, out, seen)
            seen.delete(expr)
            continue
          }
          const sym = resolveTypeNameSymbol(expr.expression)
          seen.add(expr)
          for (const decl of sym?.declarations ?? []) {
            if (ts.isTypeAliasDeclaration(decl)) {
              lookupPropertyTypes(
                decl.type,
                keyName,
                bindTypeParams(decl, expr.typeArguments, typeEnv),
                depth + 1,
                out,
                seen,
              )
            } else if (ts.isInterfaceDeclaration(decl)) {
              lookupPropertyTypes(
                decl,
                keyName,
                bindTypeParams(decl, expr.typeArguments, typeEnv),
                depth + 1,
                out,
                seen,
              )
            }
          }
          seen.delete(expr)
        }
      }
    }
    if (ts.isTypeLiteralNode(objNode) || ts.isInterfaceDeclaration(objNode)) {
      for (const member of objNode.members) {
        if ((ts.isPropertySignature(member) || ts.isMethodSignature(member)) && propNameOf(member.name) === keyName) {
          out.push({ node: ts.isPropertySignature(member) ? member.type : member, env: typeEnv })
        } else if (ts.isIndexSignatureDeclaration(member)) {
          const keyNode = member.parameters[0]?.type
          if (keyNode !== undefined) {
            const idxKeys = extractStringLiterals(keyNode, typeEnv, depth + 1)
            if (idxKeys === undefined || idxKeys.has(keyName)) {
              out.push({ node: member.type, env: typeEnv })
            }
          }
        }
      }
      return out
    }
    if (ts.isMappedTypeNode(objNode)) {
      const srcKeys =
        objNode.typeParameter.constraint !== undefined
          ? extractStringLiterals(objNode.typeParameter.constraint, typeEnv, depth + 1)
          : undefined
      if (objNode.type !== undefined) {
        if (objNode.nameType === undefined) {
          if (srcKeys === undefined || srcKeys.has(keyName)) {
            const mappedEnv = new Map(typeEnv)
            mappedEnv.set(objNode.typeParameter.name.text, {
              node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(keyName)),
              env: typeEnv,
            })
            out.push({ node: objNode.type, env: mappedEnv })
          }
        } else if (srcKeys !== undefined) {
          for (const k of srcKeys) {
            const mappedEnv = new Map(typeEnv)
            mappedEnv.set(objNode.typeParameter.name.text, {
              node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(k)),
              env: typeEnv,
            })
            const outKeys = extractStringLiterals(objNode.nameType, mappedEnv, depth + 1)
            if (outKeys === undefined || outKeys.has(keyName)) out.push({ node: objNode.type, env: mappedEnv })
          }
        } else {
          const shadowedEnv = new Map(typeEnv)
          shadowedEnv.delete(objNode.typeParameter.name.text)
          const outKeys = extractStringLiterals(objNode.nameType, shadowedEnv, depth + 1)
          if (outKeys === undefined || outKeys.has(keyName)) out.push({ node: objNode.type, env: shadowedEnv })
        }
      }
      return out
    }
    if (ts.isIndexedAccessTypeNode(objNode)) {
      for (const hit of resolveIndexedAccessTypes(objNode.objectType, objNode.indexType, typeEnv, depth + 1)) {
        lookupPropertyTypes(hit.node, keyName, hit.env, depth + 1, out, seen)
      }
      return out
    }
    if (ts.isTypeReferenceNode(objNode)) {
      if (seen.has(objNode)) return out
      const refName = ts.isIdentifier(objNode.typeName) ? objNode.typeName.text : undefined
      if (refName !== undefined && typeEnv.has(refName)) {
        const bound = typeEnv.get(refName)
        seen.add(objNode)
        lookupPropertyTypes(bound.node, keyName, bound.env, depth + 1, out, seen)
        seen.delete(objNode)
        return out
      }
      if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && objNode.typeArguments?.length === 1) {
        seen.add(objNode)
        lookupPropertyTypes(objNode.typeArguments[0], keyName, typeEnv, depth + 1, out, seen)
        seen.delete(objNode)
        return out
      }
      if ((refName === 'Array' || refName === 'ReadonlyArray') && objNode.typeArguments?.length === 1) {
        if (/^(0|[1-9]\d*)$/.test(keyName)) {
          out.push({ node: objNode.typeArguments[0], env: typeEnv })
        }
        return out
      }
      if (refName === 'Omit' && objNode.typeArguments?.length === 2) {
        const omitted = extractStringLiterals(objNode.typeArguments[1], typeEnv, depth + 1, 'must')
        if (omitted === undefined || omitted.has(keyName)) return out
        seen.add(objNode)
        lookupPropertyTypes(objNode.typeArguments[0], keyName, typeEnv, depth + 1, out, seen)
        seen.delete(objNode)
        return out
      }
      if (refName === 'Pick' && objNode.typeArguments?.length === 2) {
        const picked = extractStringLiterals(objNode.typeArguments[1], typeEnv, depth + 1)
        if (picked === undefined || picked.has(keyName)) {
          seen.add(objNode)
          lookupPropertyTypes(objNode.typeArguments[0], keyName, typeEnv, depth + 1, out, seen)
          seen.delete(objNode)
        }
        return out
      }
      if (refName === 'Record' && objNode.typeArguments?.length === 2) {
        const litKeys = extractStringLiterals(objNode.typeArguments[0], typeEnv, depth + 1)
        if (litKeys === undefined || litKeys.has(keyName)) {
          out.push({ node: objNode.typeArguments[1], env: typeEnv })
        }
        return out
      }
      const sym = resolveTypeNameSymbol(objNode.typeName)
      seen.add(objNode)
      for (const decl of sym?.declarations ?? []) {
        if (ts.isTypeAliasDeclaration(decl)) {
          lookupPropertyTypes(
            decl.type,
            keyName,
            bindTypeParams(decl, objNode.typeArguments, typeEnv),
            depth + 1,
            out,
            seen,
          )
        } else if (ts.isInterfaceDeclaration(decl)) {
          lookupPropertyTypes(decl, keyName, bindTypeParams(decl, objNode.typeArguments, typeEnv), depth + 1, out, seen)
        } else if (ts.isTypeParameterDeclaration(decl) && decl.constraint !== undefined) {
          lookupPropertyTypes(decl.constraint, keyName, typeEnv, depth + 1, out, seen)
        }
      }
      seen.delete(objNode)
    }
    return out
  }

  const isNakedTypeParam = (node, typeEnv) => {
    let cur = node
    while (cur !== undefined && ts.isParenthesizedTypeNode(cur)) cur = cur.type
    if (cur === undefined || !ts.isTypeReferenceNode(cur) || !ts.isIdentifier(cur.typeName)) return false
    if (typeEnv.has(cur.typeName.text)) return true
    if (cur.pos < 0) return false
    const sym = checker.getSymbolAtLocation(cur.typeName)
    return sym !== undefined && (sym.flags & ts.SymbolFlags.TypeParameter) !== 0
  }

  const NON_STRING_KEY_FLAGS =
    ts.TypeFlags.Number |
    ts.TypeFlags.ESSymbol |
    ts.TypeFlags.UniqueESSymbol |
    ts.TypeFlags.BigInt |
    ts.TypeFlags.NumberLiteral |
    ts.TypeFlags.BigIntLiteral

  const PURE_NON_STRING_PRIMITIVE_FLAGS =
    NON_STRING_KEY_FLAGS |
    ts.TypeFlags.Boolean |
    ts.TypeFlags.BooleanLiteral |
    ts.TypeFlags.Null |
    ts.TypeFlags.Undefined |
    ts.TypeFlags.Void

  const isPureNonStringPrimitive = (checked) =>
    (checked.flags & PURE_NON_STRING_PRIMITIVE_FLAGS) !== 0 ||
    (checked.isUnion() &&
      checked.types.length > 0 &&
      checked.types.every((t) => (t.flags & PURE_NON_STRING_PRIMITIVE_FLAGS) !== 0))

  const checkedToLiterals = (checked, mode, strictStringOnly = false, allowNumericLiterals = false) => {
    const isLit = (t) => t.isStringLiteral() || (allowNumericLiterals && t.isNumberLiteral())
    const litVal = (t) => String(t.value)
    if ((checked.flags & ts.TypeFlags.Never) !== 0) return new Set()
    if ((checked.flags & (ts.TypeFlags.String | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0) return undefined
    if (isLit(checked)) return new Set([litVal(checked)])
    if (!strictStringOnly && (checked.flags & NON_STRING_KEY_FLAGS) !== 0) return new Set()
    if (checked.isUnion()) {
      if (
        checked.types.some((t) => (t.flags & (ts.TypeFlags.String | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0)
      ) {
        return undefined
      }
      if (checked.types.every(isLit)) return new Set(checked.types.map(litVal))
      if (!strictStringOnly && checked.types.every((t) => isLit(t) || (t.flags & NON_STRING_KEY_FLAGS) !== 0)) {
        return new Set(checked.types.filter(isLit).map(litVal))
      }
      if (mode === 'must') {
        return new Set(checked.types.filter(isLit).map(litVal))
      }
      return undefined
    }
    return mode === 'may' ? undefined : new Set()
  }

  const intersectLiteralSets = (a, b) => {
    if (a === undefined && b === undefined) return undefined
    if (a === undefined) return new Set(b)
    if (b === undefined) return new Set(a)
    return new Set([...a].filter((k) => b.has(k)))
  }

  const unionLiteralSets = (a, b) => {
    if (a === undefined || b === undefined) return undefined
    return new Set([...a, ...b])
  }

  const subtractLiteralSets = (base, drop, mode, strictStringOnly = false) => {
    if (drop === undefined) {
      if (strictStringOnly && base === undefined) return undefined
      return new Set()
    }
    if (base === undefined) return mode === 'may' || drop.size === 0 ? undefined : new Set()
    return new Set([...base].filter((k) => !drop.has(k)))
  }

  const combineConditionalSets = (tSet, fSet, mode) =>
    mode === 'may' ? unionLiteralSets(tSet, fSet) : intersectLiteralSets(tSet, fSet)

  const evalConditionalBranch = (node, typeEnv, depth) => {
    const checkMay = extractStringLiterals(node.checkType, typeEnv, depth + 1, 'may', new Set(), true)
    if (checkMay === undefined) return { branch: undefined, maybeNever: false }
    const naked = isNakedTypeParam(node.checkType, typeEnv)
    if (checkMay.size === 0) return { branch: naked ? 'never' : 'true', maybeNever: false }
    let maybeNever = false
    if (naked) {
      const checkMust = extractStringLiterals(node.checkType, typeEnv, depth + 1, 'must')
      if (checkMust !== undefined && checkMust.size === 0) maybeNever = true
    }
    const extMust = extractStringLiterals(node.extendsType, typeEnv, depth + 1, 'must')
    if (extMust === undefined || [...checkMay].every((k) => extMust.has(k))) {
      return { branch: 'true', maybeNever }
    }
    const extMay = extractStringLiterals(node.extendsType, typeEnv, depth + 1, 'may')
    if (extMay !== undefined && [...checkMay].every((k) => !extMay.has(k))) {
      return { branch: 'false', maybeNever }
    }
    return { branch: undefined, maybeNever }
  }

  const isNonFormAstType = (node, typeEnv, depth = 0) => {
    if (node === undefined || depth > 32) return false
    if (!usesTypeEnv(node, typeEnv)) return isNonFormCheckedType(checker.getTypeFromTypeNode(node))
    if (ts.isParenthesizedTypeNode(node)) return isNonFormAstType(node.type, typeEnv, depth + 1)
    if (ts.isUnionTypeNode(node)) return node.types.every((t) => isNonFormAstType(t, typeEnv, depth + 1))
    if (ts.isConditionalTypeNode(node)) {
      const { branch } = evalConditionalBranch(node, typeEnv, depth)
      if (branch === 'never') return true
      const trueEnv = shadowInferParams(node.extendsType, typeEnv)
      if (branch === 'true') return isNonFormAstType(node.trueType, trueEnv, depth + 1)
      if (branch === 'false') return isNonFormAstType(node.falseType, typeEnv, depth + 1)
      return isNonFormAstType(node.trueType, trueEnv, depth + 1) && isNonFormAstType(node.falseType, typeEnv, depth + 1)
    }
    if (isUndefinedTypeNode(node) || isRefusedTypeNode(node)) return true
    if (ts.isIndexedAccessTypeNode(node) && usesTypeEnv(node, typeEnv)) {
      const idxKeys = extractStringLiterals(node.indexType, typeEnv, depth + 1)
      if (idxKeys !== undefined && idxKeys.size > 0) {
        let allMatched = true
        for (const k of idxKeys) {
          const hits = lookupPropertyTypes(node.objectType, k, typeEnv, depth + 1)
          if (hits.length === 0 || !hits.every((hit) => isNonFormAstType(hit.node, hit.env, depth + 1))) {
            allMatched = false
            break
          }
        }
        if (allMatched) return true
      }
      return false
    }
    if (ts.isTypeReferenceNode(node)) {
      if (ts.isIdentifier(node.typeName) && typeEnv.has(node.typeName.text)) {
        const bound = typeEnv.get(node.typeName.text)
        return isNonFormAstType(bound.node, bound.env, depth + 1)
      }
      if (usesTypeEnv(node, typeEnv)) {
        const sym = resolveTypeNameSymbol(node.typeName)
        for (const decl of sym?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(decl)) {
            return isNonFormAstType(decl.type, bindTypeParams(decl, node.typeArguments, typeEnv), depth + 1)
          }
        }
        return false
      }
    }
    return isNonFormCheckedType(checker.getTypeFromTypeNode(node))
  }

  const keyofNamedRef = (refNode, nameNode, typeArguments, env, d, mode, seen, strictStringOnly = false) => {
    if (d > 32 || seen.has(refNode)) return mode === 'may' ? undefined : new Set()
    const refName = ts.isIdentifier(nameNode) ? nameNode.text : undefined
    if (refName !== undefined && env.has(refName)) {
      const bound = env.get(refName)
      seen.add(refNode)
      try {
        return keyofKeys(bound.node, bound.env, d + 1, mode, seen, strictStringOnly)
      } finally {
        seen.delete(refNode)
      }
    }
    if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && typeArguments?.length === 1) {
      return keyofKeys(typeArguments[0], env, d + 1, mode, seen, strictStringOnly)
    }
    if (refName === 'Record' && typeArguments?.length === 2) {
      return extractStringLiterals(typeArguments[0], env, d + 1, mode, seen, strictStringOnly)
    }
    if (refName === 'Omit' && typeArguments?.length === 2) {
      const flip = mode === 'may' ? 'must' : 'may'
      const base = keyofKeys(typeArguments[0], env, d + 1, mode, seen, strictStringOnly)
      const drop = extractStringLiterals(typeArguments[1], env, d + 1, flip, seen)
      return subtractLiteralSets(base, drop, mode, strictStringOnly)
    }
    if (refName === 'Pick' && typeArguments?.length === 2) {
      const base = keyofKeys(typeArguments[0], env, d + 1, mode, seen, strictStringOnly)
      const keep = extractStringLiterals(typeArguments[1], env, d + 1, mode, seen, strictStringOnly)
      return intersectLiteralSets(base, keep)
    }
    const sym = resolveTypeNameSymbol(nameNode)
    const decls = (sym?.declarations ?? []).filter(
      (decl) => ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl),
    )
    if (decls.length === 0) return mode === 'may' ? undefined : new Set()
    const out = new Set()
    seen.add(refNode)
    try {
      for (const decl of decls) {
        const nextEnv = bindTypeParams(decl, typeArguments, env)
        const sub = ts.isTypeAliasDeclaration(decl)
          ? keyofKeys(decl.type, nextEnv, d + 1, mode, seen, strictStringOnly)
          : keyofKeys(decl, nextEnv, d + 1, mode, seen, strictStringOnly)
        if (sub === undefined) return undefined
        for (const k of sub) out.add(k)
      }
    } finally {
      seen.delete(refNode)
    }
    return out
  }

  const isInterfaceTarget = (target) => {
    let cur = target
    while (cur !== undefined && ts.isParenthesizedTypeNode(cur)) cur = cur.type
    if (cur === undefined) return false
    if (ts.isInterfaceDeclaration(cur)) return true
    if (ts.isTypeReferenceNode(cur)) {
      const sym = resolveTypeNameSymbol(cur.typeName)
      return Boolean(sym?.declarations?.some((decl) => ts.isInterfaceDeclaration(decl)))
    }
    return false
  }

  const isNonStringPropSymbol = (p) => {
    if (String(p.escapedName).startsWith('__@')) return true
    return (p.declarations ?? []).some(
      (d) =>
        'name' in d &&
        d.name !== undefined &&
        (ts.isNumericLiteral(d.name) || (ts.isComputedPropertyName(d.name) && !ts.isStringLiteral(d.name.expression))),
    )
  }

  const keyofKeys = (target, env, d, mode, seen = new Set(), strictStringOnly = false) => {
    if (target === undefined || d > 32) return mode === 'may' ? undefined : new Set()
    if (ts.isParenthesizedTypeNode(target)) return keyofKeys(target.type, env, d + 1, mode, seen, strictStringOnly)
    if (target.kind === ts.SyntaxKind.NeverKeyword || target.kind === ts.SyntaxKind.AnyKeyword) return undefined
    if (target.kind === ts.SyntaxKind.UnknownKeyword) return new Set()
    if (!ts.isInterfaceDeclaration(target) && !usesTypeEnv(target, env) && !isInterfaceTarget(target)) {
      const checkedTarget = checker.getTypeFromTypeNode(target)
      if ((checkedTarget.flags & (ts.TypeFlags.Never | ts.TypeFlags.Any)) !== 0) return undefined
      if ((checkedTarget.flags & ts.TypeFlags.Unknown) !== 0) return new Set()
      if ((checkedTarget.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.IndexedAccess)) !== 0) {
        return mode === 'may' ? undefined : new Set()
      }
      const infos = checker.getIndexInfosOfType(checkedTarget)
      if (infos.some((info) => (info.keyType.flags & ts.TypeFlags.String) !== 0)) return undefined
      if (mode === 'may') {
        if (strictStringOnly && infos.length > 0) return undefined
        if (!strictStringOnly && infos.some((info) => (info.keyType.flags & NON_STRING_KEY_FLAGS) === 0)) {
          return undefined
        }
      }
      const props = checkedTarget.getProperties()
      if (mode === 'may' && strictStringOnly && props.some(isNonStringPropSymbol)) return undefined
      return new Set(props.filter((p) => !isNonStringPropSymbol(p)).map((p) => p.name))
    }
    if (ts.isUnionTypeNode(target)) {
      if (target.types.length === 0) return new Set()
      let acc
      for (const m of target.types) {
        const sub = keyofKeys(m, env, d + 1, mode, seen, strictStringOnly)
        acc = intersectLiteralSets(acc, sub)
      }
      return acc
    }
    if (ts.isIntersectionTypeNode(target)) {
      const out = new Set()
      for (const m of target.types) {
        const sub = keyofKeys(m, env, d + 1, mode, seen, strictStringOnly)
        if (sub === undefined) return undefined
        for (const k of sub) out.add(k)
      }
      return out
    }
    if (ts.isConditionalTypeNode(target)) {
      const { branch, maybeNever } = evalConditionalBranch(target, env, d)
      if (branch === 'never' || (maybeNever && mode === 'may')) return undefined
      const trueEnv = shadowInferParams(target.extendsType, env)
      if (branch === 'true') return keyofKeys(target.trueType, trueEnv, d + 1, mode, seen, strictStringOnly)
      if (branch === 'false') return keyofKeys(target.falseType, env, d + 1, mode, seen, strictStringOnly)
      return combineConditionalSets(
        keyofKeys(target.trueType, trueEnv, d + 1, mode, seen, strictStringOnly),
        keyofKeys(target.falseType, env, d + 1, mode, seen, strictStringOnly),
        mode,
      )
    }
    if (ts.isTypeLiteralNode(target) || ts.isInterfaceDeclaration(target)) {
      const out = new Set()
      for (const m of target.members) {
        if (ts.isIndexSignatureDeclaration(m)) {
          const keyNode = m.parameters[0]?.type
          if (keyNode !== undefined) {
            const idxKeys = extractStringLiterals(keyNode, env, d + 1, mode, seen, strictStringOnly)
            if (idxKeys === undefined) return undefined
            for (const k of idxKeys) out.add(k)
          }
          continue
        }
        if (ts.isPropertySignature(m) || ts.isMethodSignature(m)) {
          const name = propNameOf(m.name)
          if (name !== undefined) out.add(name)
          else if (mode === 'may' && strictStringOnly) return undefined
        }
      }
      if (ts.isInterfaceDeclaration(target)) {
        for (const clause of target.heritageClauses ?? []) {
          if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue
          for (const expr of clause.types) {
            const sub = keyofNamedRef(
              expr,
              expr.expression,
              expr.typeArguments,
              env,
              d + 1,
              mode,
              seen,
              strictStringOnly,
            )
            if (sub === undefined) return undefined
            for (const k of sub) out.add(k)
          }
        }
      }
      return out
    }
    if (ts.isMappedTypeNode(target)) {
      const constraint = target.typeParameter.constraint
      if (constraint === undefined) return mode === 'may' ? undefined : new Set()
      if (target.nameType === undefined) {
        return extractStringLiterals(constraint, env, d + 1, mode, seen, strictStringOnly)
      }
      const srcKeys = extractStringLiterals(constraint, env, d + 1, mode, seen, strictStringOnly)
      if (srcKeys === undefined) {
        if (mode === 'may') return undefined
        const remappedEnv = new Map(env)
        remappedEnv.set(target.typeParameter.name.text, {
          node: ts.factory.createKeywordTypeNode(ts.SyntaxKind.StringKeyword),
          env,
        })
        return extractStringLiterals(target.nameType, remappedEnv, d + 1, 'must', seen)
      }
      const out = new Set()
      for (const k of srcKeys) {
        const remappedEnv = new Map(env)
        remappedEnv.set(target.typeParameter.name.text, {
          node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(k)),
          env,
        })
        const mapped = extractStringLiterals(target.nameType, remappedEnv, d + 1, mode, seen, strictStringOnly)
        if (mapped === undefined) return undefined
        for (const mk of mapped) out.add(mk)
      }
      return out
    }
    if (ts.isIndexedAccessTypeNode(target)) {
      if (mode === 'must') return new Set()
      const idxKeys = extractStringLiterals(target.indexType, env, d + 1, 'may', seen)
      if (idxKeys === undefined) return undefined
      const out = new Set()
      for (const k of idxKeys) {
        const hits = lookupPropertyTypes(target.objectType, k, env, d + 1)
        if (hits.length === 0) return undefined
        for (const hit of hits) {
          const sub = keyofKeys(hit.node, hit.env, d + 1, 'may', seen, strictStringOnly)
          if (sub === undefined) return undefined
          for (const mk of sub) out.add(mk)
        }
      }
      return out
    }
    if (ts.isTypeReferenceNode(target)) {
      return keyofNamedRef(target, target.typeName, target.typeArguments, env, d + 1, mode, seen, strictStringOnly)
    }
    return mode === 'may' ? undefined : new Set()
  }

  const checkedToTemplateStrings = (checked, mode) => {
    if ((checked.flags & ts.TypeFlags.Never) !== 0) return new Set()
    if (checked.isStringLiteral()) return new Set([checked.value])
    if (checked.isNumberLiteral()) return new Set([String(checked.value)])
    if ((checked.flags & ts.TypeFlags.BigIntLiteral) !== 0) {
      const val = checked.value
      return new Set([(val.negative ? '-' : '') + val.base10Value])
    }
    if ((checked.flags & ts.TypeFlags.BooleanLiteral) !== 0) return new Set([checker.typeToString(checked)])
    if ((checked.flags & ts.TypeFlags.Null) !== 0) return new Set(['null'])
    if ((checked.flags & ts.TypeFlags.Undefined) !== 0) return new Set(['undefined'])
    if (checked.isUnion()) {
      const out = new Set()
      for (const t of checked.types) {
        const sub = checkedToTemplateStrings(t, mode)
        if (sub === undefined) {
          if (mode === 'may') return undefined
          continue
        }
        for (const k of sub) out.add(k)
      }
      return out
    }
    return mode === 'may' ? undefined : new Set()
  }

  const extractTemplateSpanStrings = (node, typeEnv, depth, mode, seen) => {
    if (node === undefined || depth > 32) return mode === 'may' ? undefined : new Set()
    if (ts.isParenthesizedTypeNode(node)) return extractTemplateSpanStrings(node.type, typeEnv, depth + 1, mode, seen)
    if (node.kind === ts.SyntaxKind.NeverKeyword) return new Set()
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return new Set([node.literal.text])
    if (ts.isUnionTypeNode(node)) {
      const out = new Set()
      for (const m of node.types) {
        const sub = extractTemplateSpanStrings(m, typeEnv, depth + 1, mode, seen)
        if (sub === undefined) {
          if (mode === 'may') return undefined
          continue
        }
        for (const k of sub) out.add(k)
      }
      return out
    }
    if (ts.isTypeReferenceNode(node)) {
      const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
      if (refName !== undefined && typeEnv.has(refName)) {
        if (seen.has(node)) return mode === 'may' ? undefined : new Set()
        const bound = typeEnv.get(refName)
        seen.add(node)
        try {
          return extractTemplateSpanStrings(bound.node, bound.env, depth + 1, mode, seen)
        } finally {
          seen.delete(node)
        }
      }
      if (usesTypeEnv(node, typeEnv)) {
        if (seen.has(node)) return mode === 'may' ? undefined : new Set()
        const sym = resolveTypeNameSymbol(node.typeName)
        if (sym !== undefined && (sym.flags & ts.SymbolFlags.TypeParameter) !== 0) {
          if (mode === 'must') return new Set()
          const paramDecl = sym.declarations?.find((d) => ts.isTypeParameterDeclaration(d))
          if (paramDecl?.constraint !== undefined) {
            seen.add(node)
            try {
              return extractTemplateSpanStrings(paramDecl.constraint, typeEnv, depth + 1, 'may', seen)
            } finally {
              seen.delete(node)
            }
          }
          return undefined
        }
        seen.add(node)
        try {
          for (const decl of sym?.declarations ?? []) {
            if (ts.isTypeAliasDeclaration(decl)) {
              return extractTemplateSpanStrings(
                decl.type,
                bindTypeParams(decl, node.typeArguments, typeEnv),
                depth + 1,
                mode,
                seen,
              )
            }
          }
        } finally {
          seen.delete(node)
        }
      }
    }
    if (!usesTypeEnv(node, typeEnv)) {
      return checkedToTemplateStrings(checker.getTypeFromTypeNode(node), mode)
    }
    return extractStringLiterals(node, typeEnv, depth + 1, mode, seen, true)
  }

  const extractStringLiterals = (
    node,
    typeEnv,
    depth = 0,
    mode = 'may',
    seen = new Set(),
    strictStringOnly = false,
    allowNumericLiterals = false,
  ) => {
    if (node === undefined || depth > 32) return mode === 'may' ? undefined : new Set()
    if (node.kind === ts.SyntaxKind.NeverKeyword) return new Set()
    if (
      node.kind === ts.SyntaxKind.StringKeyword ||
      node.kind === ts.SyntaxKind.UnknownKeyword ||
      node.kind === ts.SyntaxKind.AnyKeyword
    ) {
      return undefined
    }
    if (ts.isParenthesizedTypeNode(node)) {
      return extractStringLiterals(node.type, typeEnv, depth + 1, mode, seen, strictStringOnly, allowNumericLiterals)
    }
    if (ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) return new Set([node.literal.text])
    if (allowNumericLiterals && ts.isLiteralTypeNode(node) && ts.isNumericLiteral(node.literal)) {
      return new Set([node.literal.text])
    }
    if (ts.isTemplateLiteralTypeNode(node)) {
      if (node.templateSpans.length === 0) return new Set([node.head.text])
      if (!usesTypeEnv(node, typeEnv)) {
        return checkedToLiterals(checker.getTypeFromTypeNode(node), mode, strictStringOnly, allowNumericLiterals)
      }
      let acc = [node.head.text]
      for (const span of node.templateSpans) {
        const spanKeys = extractTemplateSpanStrings(span.type, typeEnv, depth + 1, mode, seen)
        if (spanKeys === undefined) return mode === 'may' ? undefined : new Set()
        if (spanKeys.size === 0) return new Set()
        const next = []
        for (const prefix of acc) {
          for (const k of spanKeys) {
            next.push(prefix + k + span.literal.text)
            if (next.length > 64) return mode === 'may' ? undefined : new Set()
          }
        }
        acc = next
      }
      return new Set(acc)
    }
    if (ts.isUnionTypeNode(node)) {
      const out = new Set()
      for (const member of node.types) {
        const sub = extractStringLiterals(
          member,
          typeEnv,
          depth + 1,
          mode,
          seen,
          strictStringOnly,
          allowNumericLiterals,
        )
        if (sub === undefined) return undefined
        for (const k of sub) out.add(k)
      }
      return out
    }
    if (ts.isIntersectionTypeNode(node)) {
      if (!usesTypeEnv(node, typeEnv)) {
        return checkedToLiterals(checker.getTypeFromTypeNode(node), mode, strictStringOnly, allowNumericLiterals)
      }
      if (strictStringOnly) {
        const hasStringKeyword = node.types.some((m) => m.kind === ts.SyntaxKind.StringKeyword)
        let acc
        let hasNonStringPrimitive = false
        let sawUnknown = false
        for (const member of node.types) {
          if (
            !allowNumericLiterals &&
            !usesTypeEnv(member, typeEnv) &&
            isPureNonStringPrimitive(checker.getTypeFromTypeNode(member))
          ) {
            hasNonStringPrimitive = true
            continue
          }
          if (
            extractStringLiterals(member, typeEnv, depth + 1, 'must', seen, false, allowNumericLiterals) === undefined
          )
            continue
          const sub = extractStringLiterals(
            member,
            typeEnv,
            depth + 1,
            mode,
            seen,
            !hasStringKeyword,
            allowNumericLiterals,
          )
          if (sub === undefined) {
            sawUnknown = true
            continue
          }
          acc = acc === undefined ? new Set(sub) : new Set([...acc].filter((k) => sub.has(k)))
        }
        if (acc !== undefined && acc.size === 0) return new Set()
        if (hasNonStringPrimitive && (hasStringKeyword || acc !== undefined)) return new Set()
        if (sawUnknown || hasNonStringPrimitive) return undefined
        return acc
      }
      let acc
      for (const member of node.types) {
        const sub = extractStringLiterals(member, typeEnv, depth + 1, mode, seen, false, allowNumericLiterals)
        acc = intersectLiteralSets(acc, sub)
      }
      return acc
    }
    if (ts.isConditionalTypeNode(node)) {
      if (!usesTypeEnv(node, typeEnv)) {
        return checkedToLiterals(checker.getTypeFromTypeNode(node), mode, strictStringOnly, allowNumericLiterals)
      }
      const { branch, maybeNever } = evalConditionalBranch(node, typeEnv, depth)
      if (branch === 'never' || (maybeNever && mode === 'must')) return new Set()
      const trueEnv = shadowInferParams(node.extendsType, typeEnv)
      if (branch === 'true') {
        return extractStringLiterals(
          node.trueType,
          trueEnv,
          depth + 1,
          mode,
          seen,
          strictStringOnly,
          allowNumericLiterals,
        )
      }
      if (branch === 'false') {
        return extractStringLiterals(
          node.falseType,
          typeEnv,
          depth + 1,
          mode,
          seen,
          strictStringOnly,
          allowNumericLiterals,
        )
      }
      return combineConditionalSets(
        extractStringLiterals(node.trueType, trueEnv, depth + 1, mode, seen, strictStringOnly, allowNumericLiterals),
        extractStringLiterals(node.falseType, typeEnv, depth + 1, mode, seen, strictStringOnly, allowNumericLiterals),
        mode,
      )
    }
    if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.KeyOfKeyword) {
      if (!usesTypeEnv(node, typeEnv) && !isInterfaceTarget(node.type)) {
        return checkedToLiterals(checker.getTypeFromTypeNode(node), mode, strictStringOnly, allowNumericLiterals)
      }
      return keyofKeys(node.type, typeEnv, depth + 1, mode, seen, strictStringOnly)
    }
    if (ts.isTypeReferenceNode(node)) {
      const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
      if (refName === 'PropertyKey') return undefined
      if (refName !== undefined && typeEnv.has(refName)) {
        if (seen.has(node)) return mode === 'may' ? undefined : new Set()
        const bound = typeEnv.get(refName)
        seen.add(node)
        try {
          return extractStringLiterals(
            bound.node,
            bound.env,
            depth + 1,
            mode,
            seen,
            strictStringOnly,
            allowNumericLiterals,
          )
        } finally {
          seen.delete(node)
        }
      }
      if (refName === 'Exclude' && node.typeArguments?.length === 2) {
        const flip = mode === 'may' ? 'must' : 'may'
        const base = extractStringLiterals(
          node.typeArguments[0],
          typeEnv,
          depth + 1,
          mode,
          seen,
          strictStringOnly,
          allowNumericLiterals,
        )
        const drop = extractStringLiterals(
          node.typeArguments[1],
          typeEnv,
          depth + 1,
          flip,
          seen,
          false,
          allowNumericLiterals,
        )
        return subtractLiteralSets(base, drop, mode, strictStringOnly)
      }
      if (refName === 'Extract' && node.typeArguments?.length === 2) {
        const base = extractStringLiterals(
          node.typeArguments[0],
          typeEnv,
          depth + 1,
          mode,
          seen,
          strictStringOnly,
          allowNumericLiterals,
        )
        const keep = extractStringLiterals(
          node.typeArguments[1],
          typeEnv,
          depth + 1,
          mode,
          seen,
          strictStringOnly,
          allowNumericLiterals,
        )
        return intersectLiteralSets(base, keep)
      }
      if (usesTypeEnv(node, typeEnv)) {
        if (seen.has(node)) return mode === 'may' ? undefined : new Set()
        const sym = resolveTypeNameSymbol(node.typeName)
        if (sym !== undefined && (sym.flags & ts.SymbolFlags.TypeParameter) !== 0) {
          if (mode === 'must') return new Set()
          const paramDecl = sym.declarations?.find((d) => ts.isTypeParameterDeclaration(d))
          if (paramDecl?.constraint !== undefined) {
            seen.add(node)
            try {
              return extractStringLiterals(
                paramDecl.constraint,
                typeEnv,
                depth + 1,
                'may',
                seen,
                strictStringOnly,
                allowNumericLiterals,
              )
            } finally {
              seen.delete(node)
            }
          }
          return undefined
        }
        seen.add(node)
        try {
          for (const decl of sym?.declarations ?? []) {
            if (ts.isTypeAliasDeclaration(decl)) {
              return extractStringLiterals(
                decl.type,
                bindTypeParams(decl, node.typeArguments, typeEnv),
                depth + 1,
                mode,
                seen,
                strictStringOnly,
                allowNumericLiterals,
              )
            }
          }
        } finally {
          seen.delete(node)
        }
        return mode === 'may' ? undefined : new Set()
      }
    }
    if (usesTypeEnv(node, typeEnv)) return mode === 'may' ? undefined : new Set()
    return checkedToLiterals(checker.getTypeFromTypeNode(node), mode, strictStringOnly, allowNumericLiterals)
  }

  const PASS_THROUGH_WRAPPERS = new Set(['Partial', 'Readonly', 'Required'])
  const activeSites = new Set()

  const collectNamedRef = (
    refNode,
    nameNode,
    typeArguments,
    targetSet,
    excludedNames,
    typeEnv,
    depth,
    includeNonForm = false,
  ) => {
    if (activeSites.has(refNode) || depth > 64) return
    const refName = ts.isIdentifier(nameNode) ? nameNode.text : undefined
    if (refName === 'Refused') return
    if (refName !== undefined && typeEnv.has(refName)) {
      const bound = typeEnv.get(refName)
      activeSites.add(refNode)
      collectAst(bound.node, targetSet, excludedNames, bound.env, depth + 1, includeNonForm)
      activeSites.delete(refNode)
      return
    }
    const sym = resolveTypeNameSymbol(nameNode)
    if (ts.isTypeReferenceNode(refNode) && !usesTypeEnv(refNode, typeEnv)) {
      addCheckedKeys(checker.getTypeFromTypeNode(refNode), targetSet, excludedNames, includeNonForm)
      if (!sym?.declarations?.some((d) => ts.isInterfaceDeclaration(d))) return
    }
    if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && typeArguments?.length === 1) {
      activeSites.add(refNode)
      collectAst(typeArguments[0], targetSet, excludedNames, typeEnv, depth + 1, includeNonForm)
      activeSites.delete(refNode)
      return
    }
    if (refName === 'Omit' && typeArguments?.length === 2) {
      const omitted = extractStringLiterals(typeArguments[1], typeEnv, depth + 1, 'must')
      if (omitted === undefined) return
      const subKeys = new Set()
      activeSites.add(refNode)
      collectAst(typeArguments[0], subKeys, excludedNames, typeEnv, depth + 1, includeNonForm)
      activeSites.delete(refNode)
      for (const k of subKeys) {
        if (!omitted.has(k)) targetSet.add(k)
      }
      return
    }
    if (refName === 'Pick' && typeArguments?.length === 2) {
      const subKeys = new Set()
      activeSites.add(refNode)
      collectAst(typeArguments[0], subKeys, excludedNames, typeEnv, depth + 1, includeNonForm)
      activeSites.delete(refNode)
      const mayPicked = extractStringLiterals(typeArguments[1], typeEnv)
      for (const k of subKeys) {
        if (mayPicked === undefined || mayPicked.has(k)) targetSet.add(k)
      }
      const lookupKeys = mayPicked ?? extractStringLiterals(typeArguments[1], typeEnv, depth + 1, 'must')
      if (lookupKeys !== undefined) {
        for (const k of lookupKeys) {
          if (subKeys.has(k) || excludedNames.has(k)) continue
          const hits = lookupPropertyTypes(typeArguments[0], k, typeEnv, depth + 1)
          if (
            hits.length > 0 &&
            (includeNonForm || hits.some((hit) => !isNonFormAstType(hit.node, hit.env, depth + 1)))
          ) {
            targetSet.add(k)
          }
        }
      }
      return
    }
    if (refName === 'Record' && typeArguments?.length === 2) {
      if (includeNonForm || !isNonFormAstType(typeArguments[1], typeEnv)) {
        const litKeys =
          extractStringLiterals(typeArguments[0], typeEnv) ??
          extractStringLiterals(typeArguments[0], typeEnv, depth + 1, 'must')
        if (litKeys !== undefined) {
          for (const k of litKeys) {
            if (!excludedNames.has(k)) targetSet.add(k)
          }
        }
      }
      return
    }
    activeSites.add(refNode)
    for (const decl of sym?.declarations ?? []) {
      if (ts.isTypeAliasDeclaration(decl)) {
        const nextEnv = bindTypeParams(decl, typeArguments, typeEnv)
        collectAst(decl.type, targetSet, excludedNames, nextEnv, depth + 1, includeNonForm)
      } else if (ts.isInterfaceDeclaration(decl)) {
        const nextEnv = bindTypeParams(decl, typeArguments, typeEnv)
        collectAst(decl, targetSet, excludedNames, nextEnv, depth + 1, includeNonForm)
      } else if (ts.isTypeParameterDeclaration(decl) && decl.constraint !== undefined) {
        collectAst(decl.constraint, targetSet, excludedNames, typeEnv, depth + 1, includeNonForm)
      }
    }
    activeSites.delete(refNode)
  }

  const collectAst = (node, targetSet, excludedNames, typeEnv = new Map(), depth = 0, includeNonForm = false) => {
    if (node === undefined || depth > 64) return
    if (ts.isParenthesizedTypeNode(node)) {
      collectAst(node.type, targetSet, excludedNames, typeEnv, depth + 1, includeNonForm)
      return
    }
    if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
      for (const member of node.types) collectAst(member, targetSet, excludedNames, typeEnv, depth + 1, includeNonForm)
      return
    }
    if (ts.isConditionalTypeNode(node)) {
      collectAst(
        node.trueType,
        targetSet,
        excludedNames,
        shadowInferParams(node.extendsType, typeEnv),
        depth + 1,
        includeNonForm,
      )
      collectAst(node.falseType, targetSet, excludedNames, typeEnv, depth + 1, includeNonForm)
      return
    }
    if (ts.isIndexedAccessTypeNode(node)) {
      const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, typeEnv, depth + 1)
      for (const hit of hits) {
        collectAst(hit.node, targetSet, excludedNames, hit.env, depth + 1, includeNonForm)
      }
      if (!usesTypeEnv(node, typeEnv) || hits.length === 0) {
        addCheckedKeys(checker.getTypeFromTypeNode(node), targetSet, excludedNames, includeNonForm)
      }
      return
    }
    if (ts.isMappedTypeNode(node)) {
      if (!usesTypeEnv(node, typeEnv)) {
        addCheckedKeys(checker.getTypeFromTypeNode(node), targetSet, excludedNames, includeNonForm)
      }
      const mayKeys =
        node.typeParameter.constraint !== undefined
          ? extractStringLiterals(node.typeParameter.constraint, typeEnv)
          : undefined
      const srcKeys =
        mayKeys ??
        (node.typeParameter.constraint !== undefined
          ? extractStringLiterals(node.typeParameter.constraint, typeEnv, depth + 1, 'must')
          : undefined)
      if (node.nameType === undefined) {
        if (srcKeys !== undefined) {
          for (const k of srcKeys) {
            const mappedEnv = new Map(typeEnv)
            mappedEnv.set(node.typeParameter.name.text, {
              node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(k)),
              env: typeEnv,
            })
            if (!includeNonForm && node.type !== undefined && isNonFormAstType(node.type, mappedEnv)) continue
            if (!excludedNames.has(k)) targetSet.add(k)
          }
        }
      } else {
        if (srcKeys !== undefined) {
          for (const k of srcKeys) {
            const remappedEnv = new Map(typeEnv)
            remappedEnv.set(node.typeParameter.name.text, {
              node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(k)),
              env: typeEnv,
            })
            if (!includeNonForm && node.type !== undefined && isNonFormAstType(node.type, remappedEnv)) continue
            const outKeys =
              extractStringLiterals(node.nameType, remappedEnv) ??
              extractStringLiterals(node.nameType, remappedEnv, depth + 1, 'must')
            if (outKeys !== undefined) {
              for (const outK of outKeys) {
                if (!excludedNames.has(outK)) targetSet.add(outK)
              }
            }
          }
        }
        if (mayKeys === undefined) {
          const shadowedEnv = new Map(typeEnv)
          shadowedEnv.delete(node.typeParameter.name.text)
          if (includeNonForm || node.type === undefined || !isNonFormAstType(node.type, shadowedEnv)) {
            const litKeys =
              extractStringLiterals(node.nameType, shadowedEnv) ??
              extractStringLiterals(node.nameType, shadowedEnv, depth + 1, 'must')
            if (litKeys !== undefined) {
              for (const k of litKeys) {
                if (!excludedNames.has(k)) targetSet.add(k)
              }
            }
          }
        }
      }
      return
    }
    if (ts.isTypeQueryNode(node)) {
      addCheckedKeys(checker.getTypeFromTypeNode(node), targetSet, excludedNames, includeNonForm)
      for (const tn of resolveTypeQueryAstNodes(node)) {
        collectAst(tn, targetSet, excludedNames, new Map(), depth + 1, includeNonForm)
      }
      return
    }
    if (ts.isTypeReferenceNode(node)) {
      collectNamedRef(node, node.typeName, node.typeArguments, targetSet, excludedNames, typeEnv, depth, includeNonForm)
      return
    }
    if (ts.isInterfaceDeclaration(node)) {
      for (const clause of node.heritageClauses ?? []) {
        for (const expr of clause.types) {
          collectNamedRef(
            expr,
            expr.expression,
            expr.typeArguments,
            targetSet,
            excludedNames,
            typeEnv,
            depth + 1,
            includeNonForm,
          )
        }
      }
    }
    if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
      for (const member of node.members) {
        if (ts.isPropertySignature(member) || ts.isMethodSignature(member)) {
          const name = propNameOf(member.name)
          if (name === undefined || excludedNames.has(name)) continue
          if (!includeNonForm && ts.isPropertySignature(member) && isNonFormAstType(member.type, typeEnv)) continue
          targetSet.add(name)
        }
      }
    }
  }
  const allDefAstNodes = []
  if (programTypedDecl !== undefined) {
    const typedAst = ts.isTypeAliasDeclaration(programTypedDecl) ? programTypedDecl.type : programTypedDecl
    allDefAstNodes.push({ node: typedAst, env: new Map() })
    collectAst(typedAst, typedKeys, excludedStateKeys)
    for (const k of typedKeys) keys.add(k)
  }

  // Collect every `def` parameter type AST (with lexical `env`) across `state()`, `NetDefiner`, and `NetDefinerShape`
  const nonThisParams = nonThisParamsTop
  const unwrapParamTypesAst = (params, env) => {
    const slots = []
    const rest = []
    const addSlot = (idx, entry) => {
      while (slots.length <= idx) slots.push([])
      slots[idx].push(entry)
    }
    const unwrapArrayElem = (arrNode, arrEnv, depth = 0) => {
      if (arrNode === undefined || depth > 8) return undefined
      if (ts.isParenthesizedTypeNode(arrNode) || ts.isTypeOperatorNode(arrNode)) {
        return unwrapArrayElem(arrNode.type, arrEnv, depth + 1)
      }
      if (ts.isArrayTypeNode(arrNode)) return { node: arrNode.elementType, env: arrEnv }
      if (ts.isTypeReferenceNode(arrNode)) {
        const refName = ts.isIdentifier(arrNode.typeName) ? arrNode.typeName.text : undefined
        if (refName !== undefined && arrEnv.has(refName)) {
          const bound = arrEnv.get(refName)
          return unwrapArrayElem(bound.node, bound.env, depth + 1)
        }
        if ((refName === 'Array' || refName === 'ReadonlyArray') && arrNode.typeArguments?.length === 1) {
          return { node: arrNode.typeArguments[0], env: arrEnv }
        }
        if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && arrNode.typeArguments?.length === 1) {
          return unwrapArrayElem(arrNode.typeArguments[0], arrEnv, depth + 1)
        }
        const sym = resolveTypeNameSymbol(arrNode.typeName)
        for (const d of sym?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d)) {
            const res = unwrapArrayElem(d.type, bindTypeParams(d, arrNode.typeArguments, arrEnv), depth + 1)
            if (res !== undefined) return res
          }
        }
      }
      return undefined
    }
    const mergeTuple = (target, sub) => {
      if (sub === undefined) return false
      for (let i = 0; i < sub.slots.length; i++) {
        while (target.slots.length <= i) target.slots.push([])
        for (const e of sub.slots[i]) target.slots[i].push(e)
      }
      for (const r of sub.rest) target.rest.push(r)
      return true
    }
    const unwrapTuple = (node, curEnv, depth = 0) => {
      if (node === undefined || depth > 8) return undefined
      if (ts.isParenthesizedTypeNode(node) || ts.isTypeOperatorNode(node)) {
        return unwrapTuple(node.type, curEnv, depth + 1)
      }
      if (ts.isConditionalTypeNode(node)) {
        const res = { slots: [], rest: [] }
        const a = mergeTuple(res, unwrapTuple(node.trueType, shadowInferParams(node.extendsType, curEnv), depth + 1))
        const b = mergeTuple(res, unwrapTuple(node.falseType, curEnv, depth + 1))
        return a || b ? res : undefined
      }
      if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
        const res = { slots: [], rest: [] }
        let any = false
        for (const part of node.types) {
          if (mergeTuple(res, unwrapTuple(part, curEnv, depth + 1))) any = true
        }
        return any ? res : undefined
      }
      if (ts.isTupleTypeNode(node)) {
        const res = { slots: [], rest: [] }
        for (const el of node.elements) {
          if (ts.isRestTypeNode(el) || (ts.isNamedTupleMember(el) && el.dotDotDotToken !== undefined)) {
            const spread = unwrapTuple(el.type, curEnv, depth + 1)
            if (spread !== undefined) {
              const base = res.slots.length
              for (let i = 0; i < spread.slots.length; i++) {
                while (res.slots.length <= base + i) res.slots.push([])
                for (const e of spread.slots[i]) res.slots[base + i].push(e)
              }
              for (const r of spread.rest) res.rest.push({ from: base + r.from, entry: r.entry })
            } else {
              const arrEl = unwrapArrayElem(el.type, curEnv, depth + 1)
              res.rest.push({ from: res.slots.length, entry: arrEl ?? { node: el.type, env: curEnv } })
            }
          } else {
            const inner = ts.isNamedTupleMember(el) || ts.isOptionalTypeNode(el) ? el.type : el
            res.slots.push([{ node: inner, env: curEnv }])
          }
        }
        return res
      }
      if (ts.isTypeQueryNode(node)) {
        const res = { slots: [], rest: [] }
        let any = false
        for (const tn of resolveTypeQueryAstNodes(node)) {
          if (mergeTuple(res, unwrapTuple(tn, new Map(), depth + 1))) any = true
        }
        return any ? res : undefined
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const res = { slots: [], rest: [] }
        let any = false
        for (const hit of resolveIndexedAccessTypes(node.objectType, node.indexType, curEnv, depth + 1)) {
          if (mergeTuple(res, unwrapTuple(hit.node, hit.env, depth + 1))) any = true
        }
        return any ? res : undefined
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined && curEnv.has(refName)) {
          const bound = curEnv.get(refName)
          return unwrapTuple(bound.node, bound.env, depth + 1)
        }
        if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
          return unwrapTuple(node.typeArguments[0], curEnv, depth + 1)
        }
        const sym = resolveTypeNameSymbol(node.typeName)
        const res = { slots: [], rest: [] }
        let any = false
        for (const d of sym?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d)) {
            if (mergeTuple(res, unwrapTuple(d.type, bindTypeParams(d, node.typeArguments, curEnv), depth + 1))) {
              any = true
            }
          }
        }
        return any ? res : undefined
      }
      const arrEl = unwrapArrayElem(node, curEnv, depth + 1)
      if (arrEl !== undefined) return { slots: [], rest: [{ from: 0, entry: arrEl }] }
      return undefined
    }
    for (const p of nonThisParams(params)) {
      if (p.type === undefined) {
        slots.push([])
        continue
      }
      if (p.dotDotDotToken !== undefined) {
        const tup = unwrapTuple(p.type, env)
        if (tup !== undefined) {
          const base = slots.length
          for (let i = 0; i < tup.slots.length; i++) {
            for (const e of tup.slots[i]) addSlot(base + i, e)
          }
          for (const r of tup.rest) rest.push({ from: base + r.from, entry: r.entry })
          continue
        }
      }
      slots.push([{ node: p.type, env }])
    }
    return { slots, rest }
  }
  const paramEntriesAt = (unwrapped, idx) => {
    const out = [...(unwrapped.slots[idx] ?? [])]
    for (const r of unwrapped.rest) {
      if (idx >= r.from) out.push(r.entry)
    }
    return out
  }
  const hasAnyParams = (unwrapped) => unwrapped.slots.length > 0 || unwrapped.rest.length > 0
  const collectDefParamAstNodes = (node, env, out, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectDefParamAstNodes(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isTypeAliasDeclaration(node)) {
        collectDefParamAstNodes(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectDefParamAstNodes(part, env, out, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectDefParamAstNodes(node.trueType, shadowInferParams(node.extendsType, env), out, seen, depth + 1)
        collectDefParamAstNodes(node.falseType, env, out, seen, depth + 1)
        return
      }
      if (
        ts.isFunctionTypeNode(node) ||
        ts.isCallSignatureDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isMethodSignature(node)
      ) {
        for (const p0 of paramEntriesAt(unwrapParamTypesAst(node.parameters, env), 0)) out.push(p0)
        return
      }
      if (ts.isTypeQueryNode(node)) {
        const sym = resolveTypeNameSymbol(node.exprName)
        for (const d of sym?.declarations ?? []) {
          if (ts.isVariableDeclaration(d)) {
            const dt = declaredTypeOfVar(d)
            if (dt !== undefined) collectDefParamAstNodes(dt, new Map(), out, seen, depth + 1)
            const st = satisfiesTypeOfVar(d)
            if (st !== undefined) collectDefParamAstNodes(st, new Map(), out, seen, depth + 1)
            if (d.initializer !== undefined) collectDefParamsFromBuilderExpr(d.initializer, out, new Set(), 1)
          } else if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isMethodSignature(d)) {
            collectDefParamAstNodes(d, new Map(), out, seen, depth + 1)
          } else if ((ts.isParameter(d) || ts.isPropertySignature(d)) && d.type !== undefined) {
            collectDefParamAstNodes(d.type, new Map(), out, seen, depth + 1)
          }
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        for (const hit of resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)) {
          collectDefParamAstNodes(hit.node, hit.env, out, seen, depth + 1)
        }
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const refName = ts.isIdentifier(expr.expression) ? expr.expression.text : undefined
              if (refName !== undefined && env.has(refName)) {
                const bound = env.get(refName)
                collectDefParamAstNodes(bound.node, bound.env, out, seen, depth + 1)
                continue
              }
              if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && expr.typeArguments?.length === 1) {
                collectDefParamAstNodes(expr.typeArguments[0], env, out, seen, depth + 1)
                continue
              }
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
                  collectDefParamAstNodes(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    out,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isCallSignatureDeclaration(member)) {
            for (const p0 of paramEntriesAt(unwrapParamTypesAst(member.parameters, env), 0)) out.push(p0)
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined && env.has(refName)) {
          const bound = env.get(refName)
          collectDefParamAstNodes(bound.node, bound.env, out, seen, depth + 1)
          return
        }
        if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
          collectDefParamAstNodes(node.typeArguments[0], env, out, seen, depth + 1)
          return
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectDefParamAstNodes(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              out,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectDefParamAstNodes(d.constraint, env, out, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectStateOuterTypeDefParams = (node, env, out, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectStateOuterTypeDefParams(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isTypeAliasDeclaration(node)) {
        collectStateOuterTypeDefParams(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectStateOuterTypeDefParams(part, env, out, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectStateOuterTypeDefParams(node.trueType, shadowInferParams(node.extendsType, env), out, seen, depth + 1)
        collectStateOuterTypeDefParams(node.falseType, env, out, seen, depth + 1)
        return
      }
      if (
        ts.isFunctionTypeNode(node) ||
        ts.isCallSignatureDeclaration(node) ||
        ts.isMethodSignature(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node)
      ) {
        const params = unwrapParamTypesAst(node.parameters, env)
        if (!hasAnyParams(params) && node.type !== undefined) {
          collectDefParamAstNodes(node.type, env, out)
        } else {
          for (const p0 of paramEntriesAt(params, 0)) out.push(p0)
        }
        if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body !== undefined) {
          collectDefParamsFromBuilderExpr(node, out, new Set(), 0)
        }
        return
      }
      if (ts.isTypeQueryNode(node)) {
        const sym = resolveTypeNameSymbol(node.exprName)
        for (const d of sym?.declarations ?? []) {
          if (ts.isVariableDeclaration(d)) {
            const dt = declaredTypeOfVar(d)
            if (dt !== undefined) collectStateOuterTypeDefParams(dt, new Map(), out, seen, depth + 1)
            const st = satisfiesTypeOfVar(d)
            if (st !== undefined) collectStateOuterTypeDefParams(st, new Map(), out, seen, depth + 1)
            if (d.initializer !== undefined) collectDefParamsFromBuilderExpr(d.initializer, out, new Set(), 0)
          } else if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d) || ts.isMethodSignature(d)) {
            collectStateOuterTypeDefParams(d, new Map(), out, seen, depth + 1)
          } else if ((ts.isParameter(d) || ts.isPropertySignature(d)) && d.type !== undefined) {
            collectStateOuterTypeDefParams(d.type, new Map(), out, seen, depth + 1)
          }
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        for (const hit of resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)) {
          collectStateOuterTypeDefParams(hit.node, hit.env, out, seen, depth + 1)
        }
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
                  collectStateOuterTypeDefParams(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    out,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isCallSignatureDeclaration(member)) {
            collectStateOuterTypeDefParams(member, env, out, seen, depth + 1)
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined && env.has(refName)) {
          const bound = env.get(refName)
          collectStateOuterTypeDefParams(bound.node, bound.env, out, seen, depth + 1)
          return
        }
        if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
          collectStateOuterTypeDefParams(node.typeArguments[0], env, out, seen, depth + 1)
          return
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectStateOuterTypeDefParams(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              out,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectStateOuterTypeDefParams(d.constraint, env, out, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectReturnTypeNodes = (node, env, out, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectReturnTypeNodes(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isTypeAliasDeclaration(node)) {
        collectReturnTypeNodes(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectReturnTypeNodes(part, env, out, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectReturnTypeNodes(node.trueType, shadowInferParams(node.extendsType, env), out, seen, depth + 1)
        collectReturnTypeNodes(node.falseType, env, out, seen, depth + 1)
        return
      }
      if (
        ts.isFunctionTypeNode(node) ||
        ts.isCallSignatureDeclaration(node) ||
        ts.isMethodSignature(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isMethodDeclaration(node)
      ) {
        if (node.type !== undefined) out.push({ node: node.type, env })
        if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.body !== undefined) {
          for (const retExpr of collectBodyReturnExprs(node)) collectInferredReturnFromNetExpr(retExpr, out)
        }
        return
      }
      if (ts.isTypeQueryNode(node)) {
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectReturnTypeNodes(tn, new Map(), out, seen, depth + 1)
        }
        const sym = resolveTypeNameSymbol(node.exprName)
        for (const d of sym?.declarations ?? []) {
          if (ts.isVariableDeclaration(d) && d.initializer !== undefined) {
            const init = unwrapExpr(d.initializer)
            if (init !== undefined && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
              if (init.type !== undefined) out.push({ node: init.type, env: new Map() })
              for (const retExpr of collectBodyReturnExprs(init)) collectInferredReturnFromNetExpr(retExpr, out)
            }
          }
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        for (const hit of resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)) {
          collectReturnTypeNodes(hit.node, hit.env, out, seen, depth + 1)
        }
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
                  collectReturnTypeNodes(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    out,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isCallSignatureDeclaration(member)) collectReturnTypeNodes(member, env, out, seen, depth + 1)
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectReturnTypeNodes(bound.node, bound.env, out, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectReturnTypeNodes(node.typeArguments[0], env, out, seen, depth + 1)
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectReturnTypeNodes(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              out,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectReturnTypeNodes(d.constraint, env, out, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectStatesChildAstNodes = (node, env, out, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectStatesChildAstNodes(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectStatesChildAstNodes(part, env, out, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectStatesChildAstNodes(node.trueType, shadowInferParams(node.extendsType, env), out, seen, depth + 1)
        collectStatesChildAstNodes(node.falseType, env, out, seen, depth + 1)
        return
      }
      if (ts.isTypeQueryNode(node)) {
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectStatesChildAstNodes(tn, new Map(), out, seen, depth + 1)
        }
        collectCheckedChildStates(checker.getTypeFromTypeNode(node), true)
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectStatesChildAstNodes(hit.node, hit.env, out, seen, depth + 1)
        }
        if (hits.length === 0) collectCheckedChildStates(checker.getTypeFromTypeNode(node), true)
        return
      }
      if (ts.isMappedTypeNode(node)) {
        if (node.type !== undefined) out.push({ node: node.type, env })
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
                  collectStatesChildAstNodes(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    out,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isIndexSignatureDeclaration(member) && member.type !== undefined) {
            out.push({ node: member.type, env })
          } else if (ts.isPropertySignature(member) && member.type !== undefined) {
            out.push({ node: member.type, env })
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectStatesChildAstNodes(bound.node, bound.env, out, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectStatesChildAstNodes(node.typeArguments[0], env, out, seen, depth + 1)
            return
          }
          if (refName === 'Record' && node.typeArguments?.length === 2) {
            out.push({ node: node.typeArguments[1], env })
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectStatesChildAstNodes(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              out,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectStatesChildAstNodes(d.constraint, env, out, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const extraDefParamNodes = []
  const collectStateFromDecls = (fnStmts, varDecl, targetName) => {
    if (fnStmts.length > 0) {
      const overloads = fnStmts.filter((s) => s.body === undefined)
      if (overloads.length > 0) {
        for (const ov of overloads) {
          const params = unwrapParamTypesAst(ov.parameters, new Map())
          if (!hasAnyParams(params) && ov.type !== undefined) {
            collectDefParamAstNodes(ov.type, new Map(), extraDefParamNodes)
          } else {
            for (const p0 of paramEntriesAt(params, 0)) extraDefParamNodes.push(p0)
          }
        }
      } else {
        for (const fn of fnStmts) {
          const found = findStateDefParam(fn, targetName)
          for (const rt of found?.returnTypes ?? []) collectDefParamAstNodes(rt, new Map(), extraDefParamNodes)
          for (const p of found?.params ?? []) {
            for (const p0 of paramEntriesAt(unwrapParamTypesAst([p], new Map()), 0)) extraDefParamNodes.push(p0)
          }
          for (const r of collectBodyReturnExprs(fn)) {
            const u = unwrapExpr(r)
            if (
              u !== undefined &&
              (ts.isIdentifier(u) ||
                ts.isPropertyAccessExpression(u) ||
                ts.isElementAccessExpression(u) ||
                ts.isCallExpression(u))
            ) {
              collectDefParamsFromBuilderExpr(r, extraDefParamNodes)
            }
          }
        }
      }
    }
    if (varDecl !== undefined) {
      const declType = declaredTypeOfVar(varDecl)
      if (declType !== undefined) {
        collectStateOuterTypeDefParams(declType, new Map(), extraDefParamNodes)
      } else {
        const satType = satisfiesTypeOfVar(varDecl)
        if (satType !== undefined) collectStateOuterTypeDefParams(satType, new Map(), extraDefParamNodes)
        const found = findStateDefParam(varDecl.parent.parent, targetName)
        for (const rt of found?.returnTypes ?? []) collectDefParamAstNodes(rt, new Map(), extraDefParamNodes)
        for (const p of found?.params ?? []) {
          for (const p0 of paramEntriesAt(unwrapParamTypesAst([p], new Map()), 0)) extraDefParamNodes.push(p0)
        }
        if (found?.outer !== undefined) {
          for (const r of collectBodyReturnExprs(found.outer)) {
            const u = unwrapExpr(r)
            if (
              u !== undefined &&
              (ts.isIdentifier(u) ||
                ts.isPropertyAccessExpression(u) ||
                ts.isElementAccessExpression(u) ||
                ts.isCallExpression(u))
            ) {
              collectDefParamsFromBuilderExpr(r, extraDefParamNodes)
            }
          }
        } else if (varDecl.initializer !== undefined) {
          collectDefParamsFromBuilderExpr(varDecl.initializer, extraDefParamNodes)
        }
      }
    }
  }
  collectStateFromDecls(programStateDecls.fnStmts, programStateDecls.varDecl, programStateDecls.targetName)
  // Also resolve re-exported `state` (`export { state } from './other.ts'`) through the type checker
  if (programStateDecls.fnStmts.length === 0 && programStateDecls.varDecl === undefined && doorSource !== undefined) {
    const doorModule = checker.getSymbolAtLocation(doorSource)
    let stateSym =
      doorModule !== undefined ? checker.getExportsOfModule(doorModule).find((s) => s.name === 'state') : undefined
    if (stateSym !== undefined && (stateSym.flags & ts.SymbolFlags.Alias) !== 0) {
      stateSym = checker.getAliasedSymbol(stateSym)
    }
    const resolvedFns = (stateSym?.declarations ?? []).filter((d) => ts.isFunctionDeclaration(d))
    const resolvedVar = (stateSym?.declarations ?? []).find((d) => ts.isVariableDeclaration(d))
    if (resolvedFns.length > 0 || resolvedVar !== undefined) {
      const resolvedName =
        resolvedVar !== undefined && ts.isIdentifier(resolvedVar.name)
          ? resolvedVar.name.text
          : (resolvedFns[0]?.name?.text ?? 'state')
      collectStateFromDecls(resolvedFns, resolvedVar, resolvedName)
    }
  }
  const collectNetObjectDefParams = (node, env, out, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectNetObjectDefParams(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isTypeAliasDeclaration(node)) {
        collectNetObjectDefParams(node.type, env, out, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectNetObjectDefParams(part, env, out, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectNetObjectDefParams(node.trueType, shadowInferParams(node.extendsType, env), out, seen, depth + 1)
        collectNetObjectDefParams(node.falseType, env, out, seen, depth + 1)
        return
      }
      if (ts.isMappedTypeNode(node)) {
        if (node.type !== undefined) {
          const srcKeys =
            node.typeParameter.constraint !== undefined
              ? (extractStringLiterals(node.typeParameter.constraint, env, depth + 1) ??
                extractStringLiterals(node.typeParameter.constraint, env, depth + 1, 'must'))
              : undefined
          if (srcKeys !== undefined && srcKeys.size > 0) {
            for (const k of srcKeys) {
              if (k === 'peers' || k === 'resolve') continue
              const mappedEnv = new Map(env)
              mappedEnv.set(node.typeParameter.name.text, {
                node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(k)),
                env,
              })
              const midReturns = []
              collectReturnTypeNodes(node.type, mappedEnv, midReturns)
              for (const mr of midReturns) {
                collectDefParamAstNodes(mr.node, mr.env, out)
                collectStateOuterTypeDefParams(mr.node, mr.env, out)
              }
              collectStateOuterTypeDefParams(node.type, mappedEnv, out)
            }
          } else {
            const midReturns = []
            collectReturnTypeNodes(node.type, env, midReturns)
            for (const mr of midReturns) {
              collectDefParamAstNodes(mr.node, mr.env, out)
              collectStateOuterTypeDefParams(mr.node, mr.env, out)
            }
            collectStateOuterTypeDefParams(node.type, env, out)
          }
        }
        return
      }
      if (ts.isTypeQueryNode(node)) {
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectNetObjectDefParams(tn, new Map(), out, seen, depth + 1)
        }
        const sym = resolveTypeNameSymbol(node.exprName)
        for (const d of sym?.declarations ?? []) {
          if (ts.isVariableDeclaration(d) && d.initializer !== undefined) {
            const retNodes = []
            collectInferredReturnFromNetExpr(d.initializer, retNodes)
            for (const rn of retNodes) collectNetObjectDefParams(rn.node, rn.env, out, seen, depth + 1)
          }
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        for (const hit of resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)) {
          collectNetObjectDefParams(hit.node, hit.env, out, seen, depth + 1)
        }
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
                  collectNetObjectDefParams(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    out,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (!ts.isPropertySignature(member) && !ts.isMethodSignature(member)) continue
          const mName = propNameOf(member.name)
          if (mName === undefined || mName === 'peers' || mName === 'resolve') continue
          const mNode = ts.isPropertySignature(member) ? member.type : member
          if (mNode === undefined) continue
          const midReturns = []
          collectReturnTypeNodes(mNode, env, midReturns)
          for (const mr of midReturns) {
            collectDefParamAstNodes(mr.node, mr.env, out)
            collectStateOuterTypeDefParams(mr.node, mr.env, out)
          }
          collectStateOuterTypeDefParams(mNode, env, out)
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectNetObjectDefParams(bound.node, bound.env, out, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectNetObjectDefParams(node.typeArguments[0], env, out, seen, depth + 1)
            return
          }
          if (refName === 'Record' && node.typeArguments?.length === 2) {
            const valNode = node.typeArguments[1]
            const midReturns = []
            collectReturnTypeNodes(valNode, env, midReturns)
            for (const mr of midReturns) {
              collectDefParamAstNodes(mr.node, mr.env, out)
              collectStateOuterTypeDefParams(mr.node, mr.env, out)
            }
            collectStateOuterTypeDefParams(valNode, env, out)
            return
          }
          if (refName === 'Pick' && node.typeArguments?.length === 2) {
            const picked =
              extractStringLiterals(node.typeArguments[1], env, depth + 1) ??
              extractStringLiterals(node.typeArguments[1], env, depth + 1, 'must')
            if (picked !== undefined) {
              for (const k of picked) {
                if (k === 'peers' || k === 'resolve') continue
                for (const hit of lookupPropertyTypes(node.typeArguments[0], k, env, depth + 1)) {
                  const midReturns = []
                  collectReturnTypeNodes(hit.node, hit.env, midReturns)
                  for (const mr of midReturns) {
                    collectDefParamAstNodes(mr.node, mr.env, out)
                    collectStateOuterTypeDefParams(mr.node, mr.env, out)
                  }
                  collectStateOuterTypeDefParams(hit.node, hit.env, out)
                }
              }
            } else {
              collectNetObjectDefParams(node.typeArguments[0], env, out, seen, depth + 1)
            }
            return
          }
          if (refName === 'Omit' && node.typeArguments?.length === 2) {
            const omitted = extractStringLiterals(node.typeArguments[1], env, depth + 1, 'must')
            const allKeys = keyofKeys(node.typeArguments[0], env, depth + 1, 'may')
            if (omitted !== undefined && allKeys !== undefined) {
              for (const k of allKeys) {
                if (omitted.has(k) || k === 'peers' || k === 'resolve') continue
                for (const hit of lookupPropertyTypes(node.typeArguments[0], k, env, depth + 1)) {
                  const midReturns = []
                  collectReturnTypeNodes(hit.node, hit.env, midReturns)
                  for (const mr of midReturns) {
                    collectDefParamAstNodes(mr.node, mr.env, out)
                    collectStateOuterTypeDefParams(mr.node, mr.env, out)
                  }
                  collectStateOuterTypeDefParams(hit.node, hit.env, out)
                }
              }
            } else {
              collectNetObjectDefParams(node.typeArguments[0], env, out, seen, depth + 1)
            }
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectNetObjectDefParams(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              out,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectNetObjectDefParams(d.constraint, env, out, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  function resolveExprMemberDecls(expr) {
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr)) {
      const loc = ts.isPropertyAccessExpression(expr) ? expr.name : expr
      let sym = checker.getSymbolAtLocation(loc)
      if (sym !== undefined && (sym.flags & ts.SymbolFlags.Alias) !== 0) sym = checker.getAliasedSymbol(sym)
      return sym?.declarations ?? []
    }
    if (ts.isElementAccessExpression(expr)) {
      const arg = unwrapExpr(expr.argumentExpression)
      if (
        arg !== undefined &&
        (ts.isStringLiteral(arg) || ts.isNumericLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg))
      ) {
        const objType = checker.getTypeAtLocation(expr.expression)
        let prop = objType.getProperty(arg.text)
        if (prop !== undefined && (prop.flags & ts.SymbolFlags.Alias) !== 0) prop = checker.getAliasedSymbol(prop)
        return prop?.declarations ?? []
      }
    }
    return []
  }
  function collectCallReturnExprsAndTypes(callExpr, out, seen = new Set(), depth = 0) {
    if (callExpr === undefined || depth > 8 || seen.has(callExpr)) return
    seen.add(callExpr)
    const inspectDecl = (d) => {
      if (d === undefined || seen.has(d)) return
      if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) {
        seen.add(d)
        if (d.type !== undefined) out.push({ typeNode: d.type, env: new Map() })
        for (const r of collectBodyReturnExprs(d)) out.push({ expr: r })
      } else if (ts.isVariableDeclaration(d)) {
        const dt = declaredTypeOfVar(d)
        if (dt !== undefined) {
          const retNodes = []
          collectReturnTypeNodes(dt, new Map(), retNodes)
          for (const rn of retNodes) out.push({ typeNode: rn.node, env: rn.env })
          return
        }
        const st = satisfiesTypeOfVar(d)
        if (st !== undefined) {
          const retNodes = []
          collectReturnTypeNodes(st, new Map(), retNodes)
          for (const rn of retNodes) out.push({ typeNode: rn.node, env: rn.env })
        }
        if (d.initializer !== undefined) {
          seen.add(d)
          inspectExpr(d.initializer)
        }
      } else if (ts.isPropertyAssignment(d)) {
        seen.add(d)
        inspectExpr(d.initializer)
      } else if (ts.isShorthandPropertyAssignment(d)) {
        seen.add(d)
        let valSym = checker.getShorthandAssignmentValueSymbol(d)
        if (valSym !== undefined && (valSym.flags & ts.SymbolFlags.Alias) !== 0) {
          valSym = checker.getAliasedSymbol(valSym)
        }
        for (const rd of valSym?.declarations ?? []) inspectDecl(rd)
      } else if (ts.isPropertySignature(d) && d.type !== undefined) {
        const retNodes = []
        collectReturnTypeNodes(d.type, new Map(), retNodes)
        for (const rn of retNodes) out.push({ typeNode: rn.node, env: rn.env })
      } else if (ts.isMethodSignature(d) && d.type !== undefined) {
        out.push({ typeNode: d.type, env: new Map() })
      }
    }
    const inspectExpr = (targetExpr) => {
      let fn = targetExpr
      while (fn !== undefined && ts.isParenthesizedExpression(fn)) fn = fn.expression
      if (fn === undefined) return
      if (ts.isConditionalExpression(fn)) {
        inspectExpr(fn.whenTrue)
        inspectExpr(fn.whenFalse)
        return
      }
      if (ts.isAsExpression(fn)) {
        const retNodes = []
        collectReturnTypeNodes(fn.type, new Map(), retNodes)
        for (const rn of retNodes) out.push({ typeNode: rn.node, env: rn.env })
        return
      }
      if (ts.isSatisfiesExpression(fn)) {
        const retNodes = []
        collectReturnTypeNodes(fn.type, new Map(), retNodes)
        for (const rn of retNodes) out.push({ typeNode: rn.node, env: rn.env })
        inspectExpr(fn.expression)
        return
      }
      if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
        if (fn.type !== undefined) out.push({ typeNode: fn.type, env: new Map() })
        for (const r of collectBodyReturnExprs(fn)) out.push({ expr: r })
      } else if (ts.isIdentifier(fn) || ts.isPropertyAccessExpression(fn) || ts.isElementAccessExpression(fn)) {
        for (const rd of resolveExprMemberDecls(fn)) inspectDecl(rd)
      } else if (ts.isCallExpression(fn)) {
        const sub = []
        collectCallReturnExprsAndTypes(fn, sub, new Set(seen), depth + 1)
        for (const item of sub) {
          if (item.expr !== undefined) inspectExpr(item.expr)
          if (item.typeNode !== undefined) {
            const retNodes = []
            collectReturnTypeNodes(item.typeNode, item.env, retNodes)
            for (const rn of retNodes) out.push({ typeNode: rn.node, env: rn.env })
          }
        }
      }
    }
    inspectExpr(callExpr.expression)
  }
  function collectDefParamsFromBuilderExpr(expr, out, seen = new Set(), stage = 0) {
    if (expr === undefined || stage > 3 || seen.has(expr)) return
    seen.add(expr)
    let cur = expr
    while (ts.isParenthesizedExpression(cur)) cur = cur.expression
    if (ts.isConditionalExpression(cur)) {
      collectDefParamsFromBuilderExpr(cur.whenTrue, out, seen, stage)
      collectDefParamsFromBuilderExpr(cur.whenFalse, out, seen, stage)
      return
    }
    if (ts.isAsExpression(cur)) {
      collectStateOuterTypeDefParams(cur.type, new Map(), out)
      collectDefParamAstNodes(cur.type, new Map(), out)
      return
    }
    if (ts.isSatisfiesExpression(cur)) {
      collectStateOuterTypeDefParams(cur.type, new Map(), out)
      collectDefParamAstNodes(cur.type, new Map(), out)
      collectDefParamsFromBuilderExpr(cur.expression, out, seen, stage)
      return
    }
    const inspectCallTargetExpr = (targetExpr) => {
      let fn = targetExpr
      while (fn !== undefined && ts.isParenthesizedExpression(fn)) fn = fn.expression
      if (fn === undefined) return
      if (ts.isConditionalExpression(fn)) {
        inspectCallTargetExpr(fn.whenTrue)
        inspectCallTargetExpr(fn.whenFalse)
        return
      }
      if (ts.isAsExpression(fn)) {
        const retNodes = []
        collectReturnTypeNodes(fn.type, new Map(), retNodes)
        for (const rn of retNodes) {
          collectStateOuterTypeDefParams(rn.node, rn.env, out)
          collectDefParamAstNodes(rn.node, rn.env, out)
        }
        return
      }
      if (ts.isSatisfiesExpression(fn)) {
        const retNodes = []
        collectReturnTypeNodes(fn.type, new Map(), retNodes)
        for (const rn of retNodes) {
          collectStateOuterTypeDefParams(rn.node, rn.env, out)
          collectDefParamAstNodes(rn.node, rn.env, out)
        }
        inspectCallTargetExpr(fn.expression)
        return
      }
      if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
        if (fn.type !== undefined) {
          collectStateOuterTypeDefParams(fn.type, new Map(), out)
          collectDefParamAstNodes(fn.type, new Map(), out)
        }
        for (const r of collectBodyReturnExprs(fn)) collectDefParamsFromBuilderExpr(r, out, seen, stage)
      } else if (ts.isIdentifier(fn) || ts.isPropertyAccessExpression(fn) || ts.isElementAccessExpression(fn)) {
        for (const rd of resolveExprMemberDecls(fn)) inspectResolvedDecl(rd, true)
      } else if (ts.isCallExpression(fn)) {
        const inner = []
        collectCallReturnExprsAndTypes(fn, inner)
        for (const item of inner) {
          if (item.expr !== undefined) inspectCallTargetExpr(item.expr)
          if (item.typeNode !== undefined) {
            const retNodes = []
            collectReturnTypeNodes(item.typeNode, item.env, retNodes)
            for (const rn of retNodes) {
              collectStateOuterTypeDefParams(rn.node, rn.env, out)
              collectDefParamAstNodes(rn.node, rn.env, out)
            }
          }
        }
      }
    }
    const inspectResolvedDecl = (d, fromCall) => {
      if (ts.isVariableDeclaration(d)) {
        const dt = declaredTypeOfVar(d)
        if (dt !== undefined) {
          if (fromCall) {
            const retNodes = []
            collectReturnTypeNodes(dt, new Map(), retNodes)
            for (const rn of retNodes) {
              collectStateOuterTypeDefParams(rn.node, rn.env, out)
              collectDefParamAstNodes(rn.node, rn.env, out)
            }
          } else {
            collectStateOuterTypeDefParams(dt, new Map(), out)
            collectDefParamAstNodes(dt, new Map(), out)
          }
          return
        }
        const st = satisfiesTypeOfVar(d)
        if (st !== undefined) {
          if (fromCall) {
            const retNodes = []
            collectReturnTypeNodes(st, new Map(), retNodes)
            for (const rn of retNodes) {
              collectStateOuterTypeDefParams(rn.node, rn.env, out)
              collectDefParamAstNodes(rn.node, rn.env, out)
            }
          } else {
            collectStateOuterTypeDefParams(st, new Map(), out)
            collectDefParamAstNodes(st, new Map(), out)
          }
        }
        if (d.initializer !== undefined) {
          if (fromCall) {
            if (!seen.has(d)) {
              seen.add(d)
              inspectCallTargetExpr(d.initializer)
            }
          } else {
            collectDefParamsFromBuilderExpr(d.initializer, out, seen, stage)
          }
        }
      } else if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) {
        if (d.type !== undefined) {
          collectStateOuterTypeDefParams(d.type, new Map(), out)
          collectDefParamAstNodes(d.type, new Map(), out)
        }
        if (!seen.has(d)) {
          seen.add(d)
          for (const r of collectBodyReturnExprs(d)) {
            collectDefParamsFromBuilderExpr(r, out, seen, fromCall ? stage : stage + 1)
          }
        }
        if (!fromCall) {
          for (const p0 of paramEntriesAt(unwrapParamTypesAst(d.parameters, new Map()), 0)) out.push(p0)
        }
      } else if (ts.isPropertyAssignment(d)) {
        if (fromCall) {
          if (!seen.has(d)) {
            seen.add(d)
            inspectCallTargetExpr(d.initializer)
          }
        } else {
          collectDefParamsFromBuilderExpr(d.initializer, out, seen, stage)
        }
      } else if (ts.isShorthandPropertyAssignment(d)) {
        const valSym = checker.getShorthandAssignmentValueSymbol(d)
        const resolved =
          valSym !== undefined && (valSym.flags & ts.SymbolFlags.Alias) !== 0
            ? checker.getAliasedSymbol(valSym)
            : valSym
        for (const rd of resolved?.declarations ?? []) inspectResolvedDecl(rd, fromCall)
      } else if (ts.isPropertySignature(d) && d.type !== undefined) {
        if (fromCall) {
          const retNodes = []
          collectReturnTypeNodes(d.type, new Map(), retNodes)
          for (const rn of retNodes) {
            collectStateOuterTypeDefParams(rn.node, rn.env, out)
            collectDefParamAstNodes(rn.node, rn.env, out)
          }
        } else {
          collectStateOuterTypeDefParams(d.type, new Map(), out)
          collectDefParamAstNodes(d.type, new Map(), out)
        }
      } else if (ts.isMethodSignature(d) && d.type !== undefined) {
        collectStateOuterTypeDefParams(d.type, new Map(), out)
        collectDefParamAstNodes(d.type, new Map(), out)
      }
    }
    if (ts.isIdentifier(cur) || ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
      for (const d of resolveExprMemberDecls(cur)) inspectResolvedDecl(d, false)
      return
    }
    if (ts.isCallExpression(cur)) {
      inspectCallTargetExpr(cur.expression)
      return
    }
    if (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur) || ts.isMethodDeclaration(cur)) {
      if (cur.type !== undefined) {
        collectStateOuterTypeDefParams(cur.type, new Map(), out)
        collectDefParamAstNodes(cur.type, new Map(), out)
      }
      const rets = collectBodyReturnExprs(cur)
      if (stage < 3) {
        for (const r of rets) {
          const u = unwrapExpr(r)
          if (
            u !== undefined &&
            (ts.isArrowFunction(u) ||
              ts.isFunctionExpression(u) ||
              ts.isIdentifier(u) ||
              ts.isPropertyAccessExpression(u) ||
              ts.isElementAccessExpression(u) ||
              ts.isCallExpression(u) ||
              ts.isAsExpression(r) ||
              ts.isSatisfiesExpression(r))
          ) {
            collectDefParamsFromBuilderExpr(r, out, seen, stage + 1)
          }
        }
      }
      for (const p0 of paramEntriesAt(unwrapParamTypesAst(cur.parameters, new Map()), 0)) out.push(p0)
    }
  }
  function collectInferredReturnFromNetExpr(rawExpr, netRetNodes, seen = new Set()) {
    if (rawExpr === undefined || seen.has(rawExpr)) return
    seen.add(rawExpr)
    let expr = rawExpr
    while (ts.isParenthesizedExpression(expr)) expr = expr.expression
    if (ts.isConditionalExpression(expr)) {
      collectInferredReturnFromNetExpr(expr.whenTrue, netRetNodes, seen)
      collectInferredReturnFromNetExpr(expr.whenFalse, netRetNodes, seen)
      return
    }
    if (ts.isAsExpression(expr)) {
      netRetNodes.push({ node: expr.type, env: new Map() })
      return
    }
    if (ts.isSatisfiesExpression(expr)) {
      netRetNodes.push({ node: expr.type, env: new Map() })
      collectInferredReturnFromNetExpr(expr.expression, netRetNodes, seen)
      return
    }
    if (ts.isCallExpression(expr)) {
      if (expr.arguments.length === 1) {
        collectInferredReturnFromNetExpr(expr.arguments[0], netRetNodes, seen)
      }
      const inspectNetCalleeDecl = (d) => {
        if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) {
          if (d.type !== undefined) netRetNodes.push({ node: d.type, env: new Map() })
          else if (!seen.has(d)) {
            seen.add(d)
            for (const r of collectBodyReturnExprs(d)) collectInferredReturnFromNetExpr(r, netRetNodes, seen)
          }
        } else if (ts.isVariableDeclaration(d)) {
          const dt = declaredTypeOfVar(d)
          if (dt !== undefined) {
            collectReturnTypeNodes(dt, new Map(), netRetNodes)
          } else {
            const st = satisfiesTypeOfVar(d)
            if (st !== undefined) collectReturnTypeNodes(st, new Map(), netRetNodes)
            if (d.initializer !== undefined && !seen.has(d)) {
              seen.add(d)
              inspectNetCalleeExpr(d.initializer)
            }
          }
        } else if (ts.isPropertyAssignment(d) && !seen.has(d)) {
          seen.add(d)
          inspectNetCalleeExpr(d.initializer)
        } else if (ts.isShorthandPropertyAssignment(d) && !seen.has(d)) {
          seen.add(d)
          let valSym = checker.getShorthandAssignmentValueSymbol(d)
          if (valSym !== undefined && (valSym.flags & ts.SymbolFlags.Alias) !== 0) {
            valSym = checker.getAliasedSymbol(valSym)
          }
          for (const rd of valSym?.declarations ?? []) inspectNetCalleeDecl(rd)
        }
      }
      const inspectNetCalleeExpr = (targetExpr) => {
        let fn = targetExpr
        while (fn !== undefined && ts.isParenthesizedExpression(fn)) fn = fn.expression
        if (fn === undefined) return
        if (ts.isConditionalExpression(fn)) {
          inspectNetCalleeExpr(fn.whenTrue)
          inspectNetCalleeExpr(fn.whenFalse)
          return
        }
        if (ts.isAsExpression(fn)) {
          collectReturnTypeNodes(fn.type, new Map(), netRetNodes)
          return
        }
        if (ts.isSatisfiesExpression(fn)) {
          collectReturnTypeNodes(fn.type, new Map(), netRetNodes)
          inspectNetCalleeExpr(fn.expression)
          return
        }
        if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) {
          if (fn.type !== undefined) netRetNodes.push({ node: fn.type, env: new Map() })
          else {
            for (const r of collectBodyReturnExprs(fn)) collectInferredReturnFromNetExpr(r, netRetNodes, seen)
          }
        } else if (ts.isIdentifier(fn) || ts.isPropertyAccessExpression(fn) || ts.isElementAccessExpression(fn)) {
          for (const rd of resolveExprMemberDecls(fn)) inspectNetCalleeDecl(rd)
        } else if (ts.isCallExpression(fn)) {
          const inner = []
          collectCallReturnExprsAndTypes(fn, inner)
          for (const item of inner) {
            if (item.expr !== undefined) inspectNetCalleeExpr(item.expr)
            if (item.typeNode !== undefined) collectReturnTypeNodes(item.typeNode, item.env, netRetNodes)
          }
        }
      }
      inspectNetCalleeExpr(expr.expression)
      return
    }
    if (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) {
      for (const d of resolveExprMemberDecls(expr)) {
        if (ts.isVariableDeclaration(d)) {
          const dt = declaredTypeOfVar(d)
          if (dt !== undefined) netRetNodes.push({ node: dt, env: new Map() })
          else {
            const st = satisfiesTypeOfVar(d)
            if (st !== undefined) netRetNodes.push({ node: st, env: new Map() })
            if (d.initializer !== undefined) collectInferredReturnFromNetExpr(d.initializer, netRetNodes, seen)
          }
        } else if (ts.isPropertyAssignment(d)) {
          collectInferredReturnFromNetExpr(d.initializer, netRetNodes, seen)
        } else if (ts.isShorthandPropertyAssignment(d)) {
          let valSym = checker.getShorthandAssignmentValueSymbol(d)
          if (valSym !== undefined && (valSym.flags & ts.SymbolFlags.Alias) !== 0) {
            valSym = checker.getAliasedSymbol(valSym)
          }
          for (const rd of valSym?.declarations ?? []) {
            if (ts.isVariableDeclaration(rd)) {
              const dt = declaredTypeOfVar(rd)
              if (dt !== undefined) netRetNodes.push({ node: dt, env: new Map() })
              else if (rd.initializer !== undefined) collectInferredReturnFromNetExpr(rd.initializer, netRetNodes, seen)
            }
          }
        }
      }
      return
    }
    if (ts.isObjectLiteralExpression(expr)) {
      for (const prop of expr.properties) {
        if (ts.isSpreadAssignment(prop)) {
          collectInferredReturnFromNetExpr(prop.expression, netRetNodes, seen)
          continue
        }
        const mName = prop.name !== undefined ? propNameOf(prop.name) : undefined
        if (mName === undefined || mName === 'peers' || mName === 'resolve') continue
        if (ts.isPropertyAssignment(prop)) {
          collectDefParamsFromBuilderExpr(prop.initializer, extraDefParamNodes)
        } else if (ts.isShorthandPropertyAssignment(prop)) {
          const valSym = checker.getShorthandAssignmentValueSymbol(prop)
          const resolved =
            valSym !== undefined && (valSym.flags & ts.SymbolFlags.Alias) !== 0
              ? checker.getAliasedSymbol(valSym)
              : valSym
          for (const d of resolved?.declarations ?? []) {
            if (ts.isVariableDeclaration(d)) {
              const dt = declaredTypeOfVar(d)
              if (dt !== undefined) {
                collectStateOuterTypeDefParams(dt, new Map(), extraDefParamNodes)
                collectDefParamAstNodes(dt, new Map(), extraDefParamNodes)
              } else if (d.initializer !== undefined) {
                collectDefParamsFromBuilderExpr(d.initializer, extraDefParamNodes)
              }
            } else if (ts.isFunctionDeclaration(d)) {
              collectDefParamsFromBuilderExpr(prop.name, extraDefParamNodes)
            }
          }
        } else if (ts.isMethodDeclaration(prop)) {
          collectDefParamsFromBuilderExpr(prop, extraDefParamNodes)
        }
      }
    }
  }
  const collectInferredReturnTypeNodes = (fnNode, out) => {
    for (const expr of collectBodyReturnExprs(fnNode)) {
      collectInferredReturnFromNetExpr(expr, out)
    }
  }
  const collectDefineNetReturnNodes = (fnStmts, varDecl) => {
    const netRetNodes = []
    if (fnStmts.length > 0) {
      const overloads = fnStmts.filter((s) => s.body === undefined)
      const sigs = overloads.length > 0 ? overloads : fnStmts
      for (const s of sigs) {
        if (s.type !== undefined) netRetNodes.push({ node: s.type, env: new Map() })
        else collectInferredReturnTypeNodes(s, netRetNodes)
      }
    }
    if (varDecl !== undefined) {
      const declType = declaredTypeOfVar(varDecl)
      if (declType !== undefined) {
        collectReturnTypeNodes(declType, new Map(), netRetNodes)
      } else {
        const satType = satisfiesTypeOfVar(varDecl)
        if (satType !== undefined) collectReturnTypeNodes(satType, new Map(), netRetNodes)
        if (varDecl.initializer !== undefined) {
          const fn = unwrapExpr(varDecl.initializer)
          if (fn !== undefined && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
            if (fn.type !== undefined) netRetNodes.push({ node: fn.type, env: new Map() })
            else collectInferredReturnTypeNodes(fn, netRetNodes)
          }
        }
      }
    }
    for (const nr of netRetNodes) collectNetObjectDefParams(nr.node, nr.env, extraDefParamNodes)
  }
  collectDefineNetReturnNodes(programDefineNetDecls.fnStmts, programDefineNetDecls.varDecl)
  if (
    programDefineNetDecls.fnStmts.length === 0 &&
    programDefineNetDecls.varDecl === undefined &&
    doorSource !== undefined
  ) {
    const doorModule = checker.getSymbolAtLocation(doorSource)
    let dnSym =
      doorModule !== undefined ? checker.getExportsOfModule(doorModule).find((s) => s.name === 'defineNet') : undefined
    if (dnSym !== undefined && (dnSym.flags & ts.SymbolFlags.Alias) !== 0) {
      dnSym = checker.getAliasedSymbol(dnSym)
    }
    const resolvedFns = (dnSym?.declarations ?? []).filter((d) => ts.isFunctionDeclaration(d))
    const resolvedVar = (dnSym?.declarations ?? []).find((d) => ts.isVariableDeclaration(d))
    if (resolvedFns.length > 0 || resolvedVar !== undefined) collectDefineNetReturnNodes(resolvedFns, resolvedVar)
  }
  for (const name of ['NetDefiner', 'NetDefinerShape']) {
    const decl = programDecls.get(name)
    if (decl !== undefined) collectDefParamAstNodes(decl, new Map(), extraDefParamNodes)
  }
  for (const name of ['NetStateBuilder', 'NetStateBuilderShape', 'NetNamedBuilder', 'NetNamedBuilderShape']) {
    const decl = programDecls.get(name)
    if (decl !== undefined) collectStateOuterTypeDefParams(decl, new Map(), extraDefParamNodes)
  }
  for (const name of ['DefinedNet', 'DefinedNetShape']) {
    const decl = programDecls.get(name)
    if (decl !== undefined) collectNetObjectDefParams(decl, new Map(), extraDefParamNodes)
  }
  for (const { node: paramNode, env: paramEnv } of extraDefParamNodes) {
    allDefAstNodes.push({ node: paramNode, env: paramEnv })
    collectAst(paramNode, keys, excludedStateKeys, paramEnv)
  }
  // Recursively inspect child/grandchild-state ASTs under `states` (`StatesKey`) with cycle & depth guards
  const typedAstNode =
    programTypedDecl !== undefined
      ? ts.isTypeAliasDeclaration(programTypedDecl)
        ? programTypedDecl.type
        : programTypedDecl
      : undefined
  const statesQueue = allDefAstNodes.map((entry) => ({
    node: entry.node,
    env: entry.env,
    fromTyped: entry.node === typedAstNode,
    depth: 0,
  }))
  const referencesBoundEnvKey = (node, env) => {
    if (node === undefined || env.size === 0) return false
    let found = false
    const scan = (n) => {
      if (found) return
      if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName) && env.has(n.typeName.text)) {
        found = true
        return
      }
      ts.forEachChild(n, scan)
    }
    scan(node)
    return found
  }
  const seenStatesRootAst = new Set()
  const seenChildAstNodes = new Set()
  for (let i = 0; i < statesQueue.length; i++) {
    const { node: rootAst, env: rootEnv, fromTyped, depth } = statesQueue[i]
    if (depth > 2) continue
    if (rootEnv.size === 0) {
      if (seenStatesRootAst.has(rootAst)) continue
      seenStatesRootAst.add(rootAst)
    }
    for (const statesHit of lookupPropertyTypes(rootAst, 'states', rootEnv)) {
      const childNodes = []
      collectStatesChildAstNodes(statesHit.node, statesHit.env, childNodes)
      for (const child of childNodes) {
        const dependsOnEnv = referencesBoundEnvKey(child.node, child.env)
        if (!dependsOnEnv && seenChildAstNodes.has(child.node)) continue
        if (!dependsOnEnv) seenChildAstNodes.add(child.node)
        if (fromTyped) {
          collectAst(child.node, typedKeys, excludedStateKeys, child.env)
          for (const k of typedKeys) keys.add(k)
        } else {
          collectAst(child.node, keys, excludedStateKeys, child.env)
        }
        allDefAstNodes.push(child)
        statesQueue.push({ node: child.node, env: child.env, fromTyped, depth: depth + 1 })
      }
    }
  }

  // AST-walk every door scope so conditional scope members are caught too
  for (const scopeName of ['Scope', 'Keyed', 'CallScope', 'CallFrom', 'AnswerScope', 'WorkGiven']) {
    const decl = programDecls.get(scopeName)
    if (decl === undefined) continue
    scopes[scopeName] ??= new Set()
    collectAst(ts.isTypeAliasDeclaration(decl) ? decl.type : decl, scopes[scopeName], new Set())
  }
  // Recompute AnswerScope-only calls from both checker and AST-walked Scope
  const allBaseScopeNames = new Set([...baseScopeNames, ...(scopes.Scope ?? [])])
  const fullAnswerScopeExcluded = new Set([...allBaseScopeNames, ...ANSWER_SCOPE_HELPERS])
  if (programAnswerScopeDecl !== undefined) {
    collectAst(
      ts.isTypeAliasDeclaration(programAnswerScopeDecl) ? programAnswerScopeDecl.type : programAnswerScopeDecl,
      calls,
      fullAnswerScopeExcluded,
    )
  }
  for (const baseName of allBaseScopeNames) calls.delete(baseName)

  // Extract scope parameter `paramIndex` of any handler function type (both checker and AST)
  const collectParamScope = (fnType, paramIndex, targetSet, seen = new Set()) => {
    if (fnType === undefined || targetSet === undefined || seen.has(fnType)) return
    seen.add(fnType)
    if (fnType.isUnionOrIntersection()) {
      for (const part of fnType.types) collectParamScope(part, paramIndex, targetSet, seen)
      return
    }
    for (const sig of fnType.getCallSignatures()) {
      const scopeParam = sig.parameters[paramIndex]
      if (scopeParam === undefined) continue
      addCheckedKeys(checker.getTypeOfSymbol(scopeParam), targetSet, new Set())
      if (
        scopeParam.valueDeclaration !== undefined &&
        ts.isParameter(scopeParam.valueDeclaration) &&
        scopeParam.valueDeclaration.type !== undefined
      ) {
        collectAst(scopeParam.valueDeclaration.type, targetSet, new Set())
      }
    }
  }
  const collectTableParamScope = (tableType, paramIndex, targetSet, seen = new Set()) => {
    if (tableType === undefined || targetSet === undefined || seen.has(tableType)) return
    seen.add(tableType)
    if (tableType.isUnionOrIntersection()) {
      for (const part of tableType.types) collectTableParamScope(part, paramIndex, targetSet, seen)
      return
    }
    for (const info of checker.getIndexInfosOfType(tableType)) {
      collectParamScope(info.type, paramIndex, targetSet)
    }
    for (const prop of tableType.getProperties()) {
      if (isSymbolPropName(prop.name)) continue
      collectParamScope(checker.getTypeOfSymbol(prop), paramIndex, targetSet)
    }
  }
  const collectParamScopeAst = (node, paramIndex, env, targetSet, seen = new Set(), depth = 0) => {
    if (node === undefined || targetSet === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectParamScopeAst(node.type, paramIndex, env, targetSet, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectParamScopeAst(part, paramIndex, env, targetSet, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectParamScopeAst(
          node.trueType,
          paramIndex,
          shadowInferParams(node.extendsType, env),
          targetSet,
          seen,
          depth + 1,
        )
        collectParamScopeAst(node.falseType, paramIndex, env, targetSet, seen, depth + 1)
        return
      }
      if (ts.isFunctionTypeNode(node) || ts.isCallSignatureDeclaration(node) || ts.isMethodSignature(node)) {
        const params = unwrapParamTypesAst(node.parameters, env)
        for (const entry of paramEntriesAt(params, paramIndex)) {
          collectAst(entry.node, targetSet, new Set(), entry.env)
        }
        return
      }
      if (ts.isTypeQueryNode(node)) {
        collectParamScope(checker.getTypeFromTypeNode(node), paramIndex, targetSet)
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectParamScopeAst(tn, paramIndex, new Map(), targetSet, seen, depth + 1)
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectParamScopeAst(hit.node, paramIndex, hit.env, targetSet, seen, depth + 1)
        }
        if (hits.length === 0) collectParamScope(checker.getTypeFromTypeNode(node), paramIndex, targetSet)
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) {
                  collectParamScopeAst(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    paramIndex,
                    bindTypeParams(d, expr.typeArguments, env),
                    targetSet,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isCallSignatureDeclaration(member)) {
            collectParamScopeAst(member, paramIndex, env, targetSet, seen, depth + 1)
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectParamScopeAst(bound.node, paramIndex, bound.env, targetSet, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectParamScopeAst(node.typeArguments[0], paramIndex, env, targetSet, seen, depth + 1)
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectParamScopeAst(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              paramIndex,
              bindTypeParams(d, node.typeArguments, env),
              targetSet,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectParamScopeAst(d.constraint, paramIndex, env, targetSet, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectTableParamScopeAst = (node, paramIndex, env, targetSet, seen = new Set(), depth = 0) => {
    if (node === undefined || targetSet === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectTableParamScopeAst(node.type, paramIndex, env, targetSet, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectTableParamScopeAst(part, paramIndex, env, targetSet, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectTableParamScopeAst(
          node.trueType,
          paramIndex,
          shadowInferParams(node.extendsType, env),
          targetSet,
          seen,
          depth + 1,
        )
        collectTableParamScopeAst(node.falseType, paramIndex, env, targetSet, seen, depth + 1)
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectTableParamScopeAst(hit.node, paramIndex, hit.env, targetSet, seen, depth + 1)
        }
        if (hits.length === 0) collectTableParamScope(checker.getTypeFromTypeNode(node), paramIndex, targetSet)
        return
      }
      if (ts.isTypeQueryNode(node)) {
        collectTableParamScope(checker.getTypeFromTypeNode(node), paramIndex, targetSet)
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectTableParamScopeAst(tn, paramIndex, new Map(), targetSet, seen, depth + 1)
        }
        return
      }
      if (ts.isMappedTypeNode(node)) {
        if (node.type !== undefined) collectParamScopeAst(node.type, paramIndex, env, targetSet)
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const refName = ts.isIdentifier(expr.expression) ? expr.expression.text : undefined
              if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && expr.typeArguments?.length === 1) {
                collectTableParamScopeAst(expr.typeArguments[0], paramIndex, env, targetSet, seen, depth + 1)
                continue
              }
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) {
                  collectTableParamScopeAst(
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    paramIndex,
                    bindTypeParams(d, expr.typeArguments, env),
                    targetSet,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isIndexSignatureDeclaration(member) && member.type !== undefined) {
            collectParamScopeAst(member.type, paramIndex, env, targetSet)
          } else if (ts.isPropertySignature(member) && member.type !== undefined) {
            collectParamScopeAst(member.type, paramIndex, env, targetSet)
          } else if (ts.isMethodSignature(member)) {
            collectParamScopeAst(member, paramIndex, env, targetSet)
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectTableParamScopeAst(bound.node, paramIndex, bound.env, targetSet, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectTableParamScopeAst(node.typeArguments[0], paramIndex, env, targetSet, seen, depth + 1)
            return
          }
          if (refName === 'Record' && node.typeArguments?.length === 2) {
            collectParamScopeAst(node.typeArguments[1], paramIndex, env, targetSet)
            return
          }
          if (refName === 'Pick' && node.typeArguments?.length === 2) {
            const picked =
              extractStringLiterals(node.typeArguments[1], env, depth + 1) ??
              extractStringLiterals(node.typeArguments[1], env, depth + 1, 'must')
            if (picked !== undefined) {
              for (const k of picked) {
                for (const hit of lookupPropertyTypes(node.typeArguments[0], k, env, depth + 1)) {
                  collectParamScopeAst(hit.node, paramIndex, hit.env, targetSet)
                }
              }
            } else {
              collectTableParamScopeAst(node.typeArguments[0], paramIndex, env, targetSet, seen, depth + 1)
            }
            return
          }
          if (refName === 'Omit' && node.typeArguments?.length === 2) {
            const omitted = extractStringLiterals(node.typeArguments[1], env, depth + 1, 'must')
            const allKeys = keyofKeys(node.typeArguments[0], env, depth + 1, 'may')
            if (omitted !== undefined && allKeys !== undefined) {
              for (const k of allKeys) {
                if (omitted.has(k)) continue
                for (const hit of lookupPropertyTypes(node.typeArguments[0], k, env, depth + 1)) {
                  collectParamScopeAst(hit.node, paramIndex, hit.env, targetSet)
                }
              }
            } else {
              collectTableParamScopeAst(node.typeArguments[0], paramIndex, env, targetSet, seen, depth + 1)
            }
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectTableParamScopeAst(
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              paramIndex,
              bindTypeParams(d, node.typeArguments, env),
              targetSet,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectTableParamScopeAst(d.constraint, paramIndex, env, targetSet, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }

  /** Option callback -> [paramIndex, targetScopeName] for every entry-bearing form. */
  const ENTRY_SCOPE_SPECS = {
    answers: [
      ['prepare', 1, 'AnswerScope'],
      ['work', 1, 'WorkGiven'],
      ['done', 1, 'AnswerDoneScope'],
    ],
    holds: [
      ['acquire', 1, 'HoldScope'],
      ['acquired', 0, 'Scope'],
      ['failed', 1, 'Scope'],
    ],
    loads: [
      ['work', 1, 'WorkGiven'],
      ['done', 1, 'Keyed'],
      ['progress', 1, 'Keyed'],
    ],
    follows: [['updated', 1, 'Keyed']],
    run: [
      ['work', 1, 'WorkGiven'],
      ['done', 1, 'Scope'],
      ['progress', 1, 'Scope'],
    ],
    write: [
      ['work', 1, 'WorkGiven'],
      ['done', 1, 'Scope'],
      ['progress', 1, 'Scope'],
    ],
    calls: [
      ['work', 1, 'WorkGiven'],
      ['done', 1, 'CallScope'],
      ['progress', 1, 'CallScope'],
    ],
  }
  const ensureScopeSet = (scopeName) => {
    if (scopeName === 'HoldScope' || scopeName === 'AnswerDoneScope') {
      scopes[scopeName] ??= new Set()
    }
    return scopes[scopeName]
  }
  const harvestEntryScopesChecked = (formName, subName, bsig, optType) => {
    if (formName === 'holds') {
      collectParamScope(optType, 1, ensureScopeSet('HoldScope'))
    }
    if (formName === 'calls' && bsig.parameters.length >= 3) {
      collectParamScope(checker.getTypeOfSymbol(bsig.parameters[0]), 0, ensureScopeSet('CallFrom'))
    }
    if (formName === 'arms') {
      const target = ensureScopeSet(subName === 'each' ? 'Keyed' : 'Scope')
      for (const expType of getPropsAcrossUnion(optType, 'expired')) {
        if (!isNonFormCheckedType(expType)) collectParamScope(expType, 0, target)
      }
    }
    for (const [optKey, paramIdx, scopeName] of ENTRY_SCOPE_SPECS[formName] ?? []) {
      const target = ensureScopeSet(scopeName)
      if (target === undefined) continue
      for (const cbType of getPropsAcrossUnion(optType, optKey)) {
        if (!isNonFormCheckedType(cbType)) collectParamScope(cbType, paramIdx, target)
      }
    }
  }
  const harvestEntryScopesAst = (formName, subName, params, optParamType, env) => {
    if (formName === 'holds') {
      collectParamScopeAst(optParamType, 1, env, ensureScopeSet('HoldScope'))
    }
    if (formName === 'calls' && params.length >= 3 && params[0]?.type !== undefined) {
      collectParamScopeAst(params[0].type, 0, env, ensureScopeSet('CallFrom'))
    }
    if (formName === 'arms') {
      const target = ensureScopeSet(subName === 'each' ? 'Keyed' : 'Scope')
      if (target !== undefined) {
        for (const hit of lookupPropertyTypes(optParamType, 'expired', env)) {
          collectParamScopeAst(hit.node, 0, hit.env, target)
        }
      }
    }
    for (const [optKey, paramIdx, scopeName] of ENTRY_SCOPE_SPECS[formName] ?? []) {
      const target = ensureScopeSet(scopeName)
      if (target === undefined) continue
      for (const hit of lookupPropertyTypes(optParamType, optKey, env)) {
        collectParamScopeAst(hit.node, paramIdx, hit.env, target)
      }
    }
  }

  // 3. Extract entry options for every entry-bearing form from both __FullTyped and __NetDef (checker + AST)
  const hasBuiltType = programDecls.has('Built')
  const isBuiltReturn = (type, seen = new Set()) => {
    if (type === undefined || seen.has(type)) return false
    seen.add(type)
    if (type.isUnionOrIntersection()) return type.types.some((part) => isBuiltReturn(part, seen))
    const symName = type.symbol?.name ?? type.aliasSymbol?.name
    if (
      symName === 'Built' ||
      symName === 'BuiltFor' ||
      symName === 'BuiltStart' ||
      symName === 'Called' ||
      symName === 'ArmBuilt' ||
      symName === 'TwoPhase'
    ) {
      return true
    }
    return type.getProperties().some((p) => p.name.startsWith('__@BUILT'))
  }
  const getPropsAcrossUnion = (type, propName, out = [], seen = new Set()) => {
    if (type === undefined || seen.has(type)) return out
    seen.add(type)
    if (type.isUnionOrIntersection()) {
      for (const part of type.types) getPropsAcrossUnion(part, propName, out, seen)
      return out
    }
    const p = type.getProperty(propName)
    if (p !== undefined) out.push(checker.getTypeOfSymbol(p))
    return out
  }
  const collectCallSigs = (type, out = [], seen = new Set()) => {
    if (type === undefined || seen.has(type)) return out
    seen.add(type)
    if (type.isUnionOrIntersection()) {
      for (const part of type.types) collectCallSigs(part, out, seen)
      return out
    }
    for (const sig of type.getCallSignatures()) out.push(sig)
    return out
  }
  const ALL_ENTRY_FORMS = new Set(['answers', 'holds', 'loads', 'follows', 'run', 'write', 'calls', 'arms', 'starts'])
  const ENTRY_OPTION_FORMS = new Set(['run', 'write', 'holds', 'loads', 'follows', 'calls', 'arms', 'starts'])
  const SINGLE_ENTRY_OPTION_FORMS = new Set(['run', 'write'])
  const PRIMITIVE_OR_TOP_FLAGS =
    ts.TypeFlags.StringLike |
    ts.TypeFlags.NumberLike |
    ts.TypeFlags.BooleanLike |
    ts.TypeFlags.BigIntLike |
    ts.TypeFlags.ESSymbolLike |
    ts.TypeFlags.Null |
    ts.TypeFlags.Undefined |
    ts.TypeFlags.Void |
    ts.TypeFlags.Never |
    ts.TypeFlags.Any |
    ts.TypeFlags.Unknown

  const isStringLikeChecked = (t) => {
    if (t === undefined) return false
    if ((t.flags & ts.TypeFlags.StringLike) !== 0) return true
    if (t.isUnion()) return t.types.length > 0 && t.types.every(isStringLikeChecked)
    const base = checker.getBaseConstraintOfType(t)
    return base !== undefined && base !== t && isStringLikeChecked(base)
  }

  const addCheckedObjectKeys = (type, targetSet, excludedNames, seen = new Set()) => {
    if (type === undefined || seen.has(type)) return
    seen.add(type)
    if ((type.flags & PRIMITIVE_OR_TOP_FLAGS) !== 0) return
    if (type.isUnionOrIntersection()) {
      for (const part of type.types) addCheckedObjectKeys(part, targetSet, excludedNames, seen)
      return
    }
    if (type.getCallSignatures().length > 0 && type.getProperties().length === 0) return
    for (const prop of type.getProperties()) {
      if (isSymbolPropName(prop.name) || excludedNames.has(prop.name)) continue
      const propType = checker.getTypeOfSymbol(prop)
      if (isNonFormCheckedType(propType)) continue
      targetSet.add(prop.name)
    }
  }
  const collectDirectEntryValueChecked = (formName, valType, outSet, seen = new Set()) => {
    if (valType === undefined || seen.has(valType) || isNonFormCheckedType(valType)) return
    seen.add(valType)
    if (valType.isUnionOrIntersection()) {
      for (const part of valType.types) collectDirectEntryValueChecked(formName, part, outSet, seen)
      return
    }
    if (valType.getCallSignatures().length > 0) {
      if (formName === 'holds') harvestEntryScopesChecked('holds', undefined, { parameters: [] }, valType)
      if (valType.getProperties().length === 0) return
    }
    addCheckedObjectKeys(valType, outSet, new Set())
    harvestEntryScopesChecked(formName, undefined, { parameters: [] }, valType)
  }
  const collectDirectEntryTableChecked = (formName, tableType, outSet, seen = new Set()) => {
    if (tableType === undefined || seen.has(tableType) || isNonFormCheckedType(tableType)) return
    seen.add(tableType)
    if (tableType.isUnionOrIntersection()) {
      for (const part of tableType.types) collectDirectEntryTableChecked(formName, part, outSet, seen)
      return
    }
    if (
      tableType.getCallSignatures().length > 0 &&
      tableType.getProperties().length === 0 &&
      checker.getIndexInfosOfType(tableType).length === 0
    )
      return
    for (const info of checker.getIndexInfosOfType(tableType)) {
      collectDirectEntryValueChecked(formName, info.type, outSet)
    }
    for (const prop of tableType.getProperties()) {
      if (isSymbolPropName(prop.name)) continue
      collectDirectEntryValueChecked(formName, checker.getTypeOfSymbol(prop), outSet)
    }
  }
  const collectDirectEntryOptionsChecked = (formName, type, outSet, seen = new Set()) => {
    if (type === undefined || seen.has(type) || isNonFormCheckedType(type)) return
    seen.add(type)
    if (type.isUnionOrIntersection()) {
      for (const part of type.types) collectDirectEntryOptionsChecked(formName, part, outSet, seen)
      return
    }
    if (
      type.getCallSignatures().length > 0 &&
      type.getProperties().length === 0 &&
      checker.getIndexInfosOfType(type).length === 0
    )
      return
    if (SINGLE_ENTRY_OPTION_FORMS.has(formName)) {
      addCheckedObjectKeys(type, outSet, new Set())
      harvestEntryScopesChecked(formName, undefined, { parameters: [] }, type)
      return
    }
    addCheckedObjectKeys(type, outSet, new Set())
    harvestEntryScopesChecked(formName, undefined, { parameters: [] }, type)
    for (const info of checker.getIndexInfosOfType(type)) {
      collectDirectEntryValueChecked(formName, info.type, outSet)
    }
    for (const prop of type.getProperties()) {
      if (isSymbolPropName(prop.name)) continue
      collectDirectEntryValueChecked(formName, checker.getTypeOfSymbol(prop), outSet)
    }
  }
  const collectBuilderOptionsChecked = (formName, baseSubName, builderType, outSet, seenSigs) => {
    if (builderType === undefined) return
    const directSigs = collectCallSigs(builderType)
    const inspectBuilderSig = (bsig, subName) => {
      if (bsig.parameters.length === 0) return
      if (!ALL_ENTRY_FORMS.has(formName) && hasBuiltType && !isBuiltReturn(bsig.getReturnType())) return
      const sigKey = subName ?? ''
      let seenForSub = seenSigs.get(sigKey)
      if (seenForSub === undefined) {
        seenForSub = new Set()
        seenSigs.set(sigKey, seenForSub)
      }
      if (seenForSub.has(bsig)) return
      seenForSub.add(bsig)
      if (formName === 'calls' && bsig.parameters.length >= 3) {
        collectParamScope(checker.getTypeOfSymbol(bsig.parameters[0]), 0, ensureScopeSet('CallFrom'))
      }
      const isAskOverload =
        (formName === 'loads' || formName === 'calls') &&
        bsig.parameters.length >= 3 &&
        isStringLikeChecked(checker.getTypeOfSymbol(bsig.parameters[1]))
      for (let pi = 0; pi < bsig.parameters.length; pi++) {
        if (isAskOverload && pi < 2) continue
        const optParam = bsig.parameters[pi]
        const optType = checker.getTypeOfSymbol(optParam)
        addCheckedObjectKeys(optType, outSet, new Set())
        if (
          optParam.valueDeclaration !== undefined &&
          ts.isParameter(optParam.valueDeclaration) &&
          optParam.valueDeclaration.type !== undefined
        ) {
          collectAst(optParam.valueDeclaration.type, outSet, new Set())
        }
        harvestEntryScopesChecked(formName, subName, { parameters: [] }, optType)
      }
    }
    for (const bsig of directSigs) inspectBuilderSig(bsig, baseSubName)
    for (const subProp of builderType.getProperties()) {
      if (isSymbolPropName(subProp.name)) continue
      if (!hasBuiltType && allBaseScopeNames.has(subProp.name)) continue
      const subType = checker.getTypeOfSymbol(subProp)
      for (const bsig of collectCallSigs(subType)) inspectBuilderSig(bsig, subProp.name)
    }
  }
  const collectOptionsFromFormType = (formName, propType, outSet, seenSigs) => {
    if (propType === undefined) return
    if (ENTRY_OPTION_FORMS.has(formName)) {
      collectDirectEntryOptionsChecked(formName, propType, outSet)
    } else if (formName === 'answers') {
      collectDirectEntryTableChecked('answers', propType, outSet)
    }
    const outerSigs = collectCallSigs(propType)
    for (const outerSig of outerSigs) {
      if (SINGLE_ENTRY_OPTION_FORMS.has(formName)) {
        collectDirectEntryValueChecked(formName, outerSig.getReturnType(), outSet)
      } else if (ALL_ENTRY_FORMS.has(formName)) {
        collectDirectEntryTableChecked(formName, outerSig.getReturnType(), outSet)
      }
      const builderSym = outerSig.parameters[0]
      if (builderSym === undefined) continue
      let directSubName
      if (
        builderSym.valueDeclaration !== undefined &&
        ts.isParameter(builderSym.valueDeclaration) &&
        builderSym.valueDeclaration.type !== undefined &&
        ts.isIndexedAccessTypeNode(builderSym.valueDeclaration.type)
      ) {
        const idxKeys = extractStringLiterals(
          builderSym.valueDeclaration.type.indexType,
          new Map(),
          0,
          'may',
          new Set(),
          true,
        )
        if (idxKeys !== undefined && idxKeys.size === 1) directSubName = [...idxKeys][0]
      }
      collectBuilderOptionsChecked(formName, directSubName, checker.getTypeOfSymbol(builderSym), outSet, seenSigs)
    }
  }

  const BUILT_TYPE_NAMES = new Set(['Built', 'BuiltFor', 'BuiltStart', 'Called', 'ArmBuilt', 'TwoPhase'])
  const hasBuiltBrandMember = (members) =>
    members.some(
      (m) =>
        ts.isPropertySignature(m) &&
        ts.isComputedPropertyName(m.name) &&
        typeNameRightText(m.name.expression) === 'BUILT',
    )
  const isBuiltReturnAst = (node, env = new Map(), depth = 0, seen = new Set()) => {
    if (node === undefined || depth > 16 || seen.has(node)) return false
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) return isBuiltReturnAst(node.type, env, depth + 1, seen)
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        return node.types.some((part) => isBuiltReturnAst(part, env, depth + 1, seen))
      }
      if (ts.isConditionalTypeNode(node)) {
        return (
          isBuiltReturnAst(node.trueType, shadowInferParams(node.extendsType, env), depth + 1, seen) ||
          isBuiltReturnAst(node.falseType, env, depth + 1, seen)
        )
      }
      if (ts.isTypeLiteralNode(node)) return hasBuiltBrandMember(node.members)
      if (ts.isIndexedAccessTypeNode(node)) {
        for (const hit of resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)) {
          if (isBuiltReturnAst(hit.node, hit.env, depth + 1, seen)) return true
        }
        return false
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) return isBuiltReturnAst(bound.node, bound.env, depth + 1, seen)
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            return isBuiltReturnAst(node.typeArguments[0], env, depth + 1, seen)
          }
        }
        const rightName = typeNameRightText(node.typeName)
        if (rightName !== undefined && BUILT_TYPE_NAMES.has(rightName)) return true
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (
            ts.isTypeAliasDeclaration(d) &&
            isBuiltReturnAst(d.type, bindTypeParams(d, node.typeArguments, env), depth + 1, seen)
          ) {
            return true
          }
          if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            if (isBuiltReturnAst(d.constraint, env, depth + 1, seen)) return true
          }
          if (ts.isInterfaceDeclaration(d)) {
            if (hasBuiltBrandMember(d.members)) return true
            const nextEnv = bindTypeParams(d, node.typeArguments, env)
            for (const clause of d.heritageClauses ?? []) {
              for (const expr of clause.types) {
                const exprName = typeNameRightText(expr.expression)
                if (exprName !== undefined && BUILT_TYPE_NAMES.has(exprName)) return true
                const base = resolveTypeNameSymbol(expr.expression)
                for (const bd of base?.declarations ?? []) {
                  if (
                    (ts.isTypeAliasDeclaration(bd) &&
                      isBuiltReturnAst(bd.type, bindTypeParams(bd, expr.typeArguments, nextEnv), depth + 1, seen)) ||
                    (ts.isInterfaceDeclaration(bd) &&
                      isBuiltReturnAst(bd, bindTypeParams(bd, expr.typeArguments, nextEnv), depth + 1, seen))
                  ) {
                    return true
                  }
                }
              }
            }
          }
        }
      }
      if (ts.isInterfaceDeclaration(node)) {
        if (hasBuiltBrandMember(node.members)) return true
        for (const clause of node.heritageClauses ?? []) {
          for (const expr of clause.types) {
            const exprName = typeNameRightText(expr.expression)
            if (exprName !== undefined && BUILT_TYPE_NAMES.has(exprName)) return true
            const base = resolveTypeNameSymbol(expr.expression)
            for (const bd of base?.declarations ?? []) {
              if (
                (ts.isTypeAliasDeclaration(bd) &&
                  isBuiltReturnAst(bd.type, bindTypeParams(bd, expr.typeArguments, env), depth + 1, seen)) ||
                (ts.isInterfaceDeclaration(bd) &&
                  isBuiltReturnAst(bd, bindTypeParams(bd, expr.typeArguments, env), depth + 1, seen))
              ) {
                return true
              }
            }
          }
        }
      }
      return false
    } finally {
      seen.delete(node)
    }
  }
  const collectBuilderOptionsAst = (formName, subName, node, env, outSet, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectBuilderOptionsAst(formName, subName, node.type, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectBuilderOptionsAst(formName, subName, part, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectBuilderOptionsAst(
          formName,
          subName,
          node.trueType,
          shadowInferParams(node.extendsType, env),
          outSet,
          seen,
          depth + 1,
        )
        collectBuilderOptionsAst(formName, subName, node.falseType, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isFunctionTypeNode(node) || ts.isCallSignatureDeclaration(node)) {
        const params = unwrapParamTypesAst(node.parameters, env)
        if (!hasAnyParams(params)) return
        if (!ALL_ENTRY_FORMS.has(formName) && hasBuiltType && !isBuiltReturnAst(node.type, env)) return
        const p0Entries = paramEntriesAt(params, 0)
        const p1Entries = paramEntriesAt(params, 1)
        const hasThreeSlots = params.slots.length >= 3 || params.rest.length > 0
        if (formName === 'calls' && hasThreeSlots) {
          for (const p0 of p0Entries) collectParamScopeAst(p0.node, 0, p0.env, ensureScopeSet('CallFrom'))
        }
        const isAskOverload =
          (formName === 'loads' || formName === 'calls') &&
          hasThreeSlots &&
          p1Entries.length > 0 &&
          p1Entries.every((p1) => isStringLikeChecked(checker.getTypeFromTypeNode(p1.node)))
        for (let pi = 0; pi < params.slots.length; pi++) {
          if (isAskOverload && pi < 2) continue
          for (const optParam of params.slots[pi]) {
            collectAst(optParam.node, outSet, new Set(), optParam.env)
            harvestEntryScopesAst(formName, subName, [], optParam.node, optParam.env)
          }
        }
        for (const r of params.rest) {
          collectAst(r.entry.node, outSet, new Set(), r.entry.env)
          harvestEntryScopesAst(formName, subName, [], r.entry.node, r.entry.env)
        }
        return
      }
      if (ts.isMappedTypeNode(node)) {
        if (node.type !== undefined) {
          const srcKeys =
            node.typeParameter.constraint !== undefined
              ? (extractStringLiterals(node.typeParameter.constraint, env, depth + 1) ??
                extractStringLiterals(node.typeParameter.constraint, env, depth + 1, 'must'))
              : undefined
          if (srcKeys !== undefined && srcKeys.size > 0) {
            for (const k of srcKeys) {
              const mappedEnv = new Map(env)
              mappedEnv.set(node.typeParameter.name.text, {
                node: ts.factory.createLiteralTypeNode(ts.factory.createStringLiteral(k)),
                env,
              })
              const outKeys =
                node.nameType !== undefined
                  ? (extractStringLiterals(node.nameType, mappedEnv, depth + 1) ??
                    extractStringLiterals(node.nameType, mappedEnv, depth + 1, 'must'))
                  : new Set([k])
              const names = outKeys !== undefined && outKeys.size > 0 ? [...outKeys] : [subName]
              for (const mName of names) {
                if (mName !== undefined && !hasBuiltType && allBaseScopeNames.has(mName)) continue
                collectBuilderOptionsAst(formName, mName ?? subName, node.type, mappedEnv, outSet, seen, depth + 1)
              }
            }
          } else {
            collectBuilderOptionsAst(formName, subName, node.type, env, outSet, seen, depth + 1)
          }
        }
        return
      }
      if (ts.isTypeQueryNode(node)) {
        collectBuilderOptionsChecked(formName, subName, checker.getTypeFromTypeNode(node), outSet, new Map())
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectBuilderOptionsAst(formName, subName, tn, new Map(), outSet, seen, depth + 1)
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectBuilderOptionsAst(formName, subName ?? hit.key, hit.node, hit.env, outSet, seen, depth + 1)
        }
        if (hits.length === 0) {
          collectBuilderOptionsChecked(formName, subName, checker.getTypeFromTypeNode(node), outSet, new Map())
        }
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const refName = ts.isIdentifier(expr.expression) ? expr.expression.text : undefined
              if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && expr.typeArguments?.length === 1) {
                collectBuilderOptionsAst(formName, subName, expr.typeArguments[0], env, outSet, seen, depth + 1)
                continue
              }
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) {
                  collectBuilderOptionsAst(
                    formName,
                    subName,
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    outSet,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isCallSignatureDeclaration(member)) {
            collectBuilderOptionsAst(formName, subName, member, env, outSet, seen, depth + 1)
          } else if (ts.isPropertySignature(member) && member.type !== undefined) {
            const mName = propNameOf(member.name)
            if (mName !== undefined && !hasBuiltType && allBaseScopeNames.has(mName)) continue
            collectBuilderOptionsAst(formName, mName ?? subName, member.type, env, outSet, seen, depth + 1)
          } else if (ts.isMethodSignature(member)) {
            const mName = propNameOf(member.name)
            if (mName !== undefined && !hasBuiltType && allBaseScopeNames.has(mName)) continue
            const params = unwrapParamTypesAst(member.parameters, env)
            if (!hasAnyParams(params)) continue
            if (!ALL_ENTRY_FORMS.has(formName) && hasBuiltType && !isBuiltReturnAst(member.type, env)) continue
            const p0Entries = paramEntriesAt(params, 0)
            const p1Entries = paramEntriesAt(params, 1)
            const hasThreeSlots = params.slots.length >= 3 || params.rest.length > 0
            if (formName === 'calls' && hasThreeSlots) {
              for (const p0 of p0Entries) collectParamScopeAst(p0.node, 0, p0.env, ensureScopeSet('CallFrom'))
            }
            const isAskOverload =
              (formName === 'loads' || formName === 'calls') &&
              hasThreeSlots &&
              p1Entries.length > 0 &&
              p1Entries.every((p1) => isStringLikeChecked(checker.getTypeFromTypeNode(p1.node)))
            for (let pi = 0; pi < params.slots.length; pi++) {
              if (isAskOverload && pi < 2) continue
              for (const optParam of params.slots[pi]) {
                collectAst(optParam.node, outSet, new Set(), optParam.env)
                harvestEntryScopesAst(formName, mName ?? subName, [], optParam.node, optParam.env)
              }
            }
            for (const r of params.rest) {
              collectAst(r.entry.node, outSet, new Set(), r.entry.env)
              harvestEntryScopesAst(formName, mName ?? subName, [], r.entry.node, r.entry.env)
            }
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectBuilderOptionsAst(formName, subName, bound.node, bound.env, outSet, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectBuilderOptionsAst(formName, subName, node.typeArguments[0], env, outSet, seen, depth + 1)
            return
          }
          if (refName === 'Record' && node.typeArguments?.length === 2) {
            const litKeys =
              extractStringLiterals(node.typeArguments[0], env, depth + 1) ??
              extractStringLiterals(node.typeArguments[0], env, depth + 1, 'must')
            if (litKeys !== undefined && litKeys.size > 0) {
              for (const k of litKeys) {
                if (!hasBuiltType && allBaseScopeNames.has(k)) continue
                collectBuilderOptionsAst(formName, k, node.typeArguments[1], env, outSet, seen, depth + 1)
              }
            } else {
              collectBuilderOptionsAst(formName, subName, node.typeArguments[1], env, outSet, seen, depth + 1)
            }
            return
          }
          if (refName === 'Pick' && node.typeArguments?.length === 2) {
            const picked =
              extractStringLiterals(node.typeArguments[1], env, depth + 1) ??
              extractStringLiterals(node.typeArguments[1], env, depth + 1, 'must')
            if (picked !== undefined) {
              for (const k of picked) {
                if (!hasBuiltType && allBaseScopeNames.has(k)) continue
                for (const hit of lookupPropertyTypes(node.typeArguments[0], k, env, depth + 1)) {
                  collectBuilderOptionsAst(formName, k, hit.node, hit.env, outSet, seen, depth + 1)
                }
              }
            } else {
              collectBuilderOptionsAst(formName, subName, node.typeArguments[0], env, outSet, seen, depth + 1)
            }
            return
          }
          if (refName === 'Omit' && node.typeArguments?.length === 2) {
            const omitted = extractStringLiterals(node.typeArguments[1], env, depth + 1, 'must')
            const allKeys = keyofKeys(node.typeArguments[0], env, depth + 1, 'may')
            if (omitted !== undefined && allKeys !== undefined) {
              for (const k of allKeys) {
                if (omitted.has(k)) continue
                if (!hasBuiltType && allBaseScopeNames.has(k)) continue
                for (const hit of lookupPropertyTypes(node.typeArguments[0], k, env, depth + 1)) {
                  collectBuilderOptionsAst(formName, k, hit.node, hit.env, outSet, seen, depth + 1)
                }
              }
            } else {
              collectBuilderOptionsAst(formName, subName, node.typeArguments[0], env, outSet, seen, depth + 1)
            }
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectBuilderOptionsAst(
              formName,
              subName,
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              outSet,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectBuilderOptionsAst(formName, subName, d.constraint, env, outSet, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectDirectEntryValueAst = (formName, node, env, outSet, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectDirectEntryValueAst(formName, node.type, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
        for (const part of node.types) collectDirectEntryValueAst(formName, part, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectDirectEntryValueAst(
          formName,
          node.trueType,
          shadowInferParams(node.extendsType, env),
          outSet,
          seen,
          depth + 1,
        )
        collectDirectEntryValueAst(formName, node.falseType, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isFunctionTypeNode(node) || ts.isCallSignatureDeclaration(node) || ts.isMethodSignature(node)) {
        if (formName === 'holds') harvestEntryScopesAst('holds', undefined, [], node, env)
        return
      }
      if (isUndefinedTypeNode(node) || isRefusedTypeNode(node)) return
      if (ts.isTypeQueryNode(node)) {
        collectDirectEntryValueChecked(formName, checker.getTypeFromTypeNode(node), outSet)
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectDirectEntryValueAst(formName, tn, new Map(), outSet, seen, depth + 1)
        }
        return
      }
      if (ts.isMappedTypeNode(node)) {
        collectAst(node, outSet, new Set(), env)
        harvestEntryScopesAst(formName, undefined, [], node, env)
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectDirectEntryValueAst(formName, hit.node, hit.env, outSet, seen, depth + 1)
        }
        if (hits.length === 0) collectDirectEntryValueChecked(formName, checker.getTypeFromTypeNode(node), outSet)
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        collectAst(node, outSet, new Set(), env)
        harvestEntryScopesAst(formName, undefined, [], node, env)
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectDirectEntryValueAst(formName, bound.node, bound.env, outSet, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectDirectEntryValueAst(formName, node.typeArguments[0], env, outSet, seen, depth + 1)
            return
          }
          if ((refName === 'Pick' || refName === 'Omit' || refName === 'Record') && node.typeArguments?.length === 2) {
            collectAst(node, outSet, new Set(), env)
            harvestEntryScopesAst(formName, undefined, [], node, env)
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectDirectEntryValueAst(
              formName,
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              outSet,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectDirectEntryValueAst(formName, d.constraint, env, outSet, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectDirectEntryTableAst = (formName, node, env, outSet, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectDirectEntryTableAst(formName, node.type, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
        for (const part of node.types) collectDirectEntryTableAst(formName, part, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectDirectEntryTableAst(
          formName,
          node.trueType,
          shadowInferParams(node.extendsType, env),
          outSet,
          seen,
          depth + 1,
        )
        collectDirectEntryTableAst(formName, node.falseType, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isTypeQueryNode(node)) {
        collectDirectEntryTableChecked(formName, checker.getTypeFromTypeNode(node), outSet)
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectDirectEntryTableAst(formName, tn, new Map(), outSet, seen, depth + 1)
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectDirectEntryTableAst(formName, hit.node, hit.env, outSet, seen, depth + 1)
        }
        if (hits.length === 0) collectDirectEntryTableChecked(formName, checker.getTypeFromTypeNode(node), outSet)
        return
      }
      if (ts.isMappedTypeNode(node)) {
        if (node.type !== undefined) collectDirectEntryValueAst(formName, node.type, env, outSet)
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const refName = ts.isIdentifier(expr.expression) ? expr.expression.text : undefined
              if (refName !== undefined && PASS_THROUGH_WRAPPERS.has(refName) && expr.typeArguments?.length === 1) {
                collectDirectEntryTableAst(formName, expr.typeArguments[0], env, outSet, seen, depth + 1)
                continue
              }
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) {
                  collectDirectEntryTableAst(
                    formName,
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    outSet,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isIndexSignatureDeclaration(member) && member.type !== undefined) {
            collectDirectEntryValueAst(formName, member.type, env, outSet)
          } else if (ts.isPropertySignature(member) && member.type !== undefined) {
            collectDirectEntryValueAst(formName, member.type, env, outSet)
          }
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectDirectEntryTableAst(formName, bound.node, bound.env, outSet, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectDirectEntryTableAst(formName, node.typeArguments[0], env, outSet, seen, depth + 1)
            return
          }
          if (refName === 'Record' && node.typeArguments?.length === 2) {
            collectDirectEntryValueAst(formName, node.typeArguments[1], env, outSet)
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectDirectEntryTableAst(
              formName,
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              outSet,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectDirectEntryTableAst(formName, d.constraint, env, outSet, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }
  const collectFormOuterBuildersAst = (formName, node, env, outSet, seen = new Set(), depth = 0) => {
    if (node === undefined || depth > 24 || seen.has(node)) return
    seen.add(node)
    try {
      if (ts.isParenthesizedTypeNode(node)) {
        collectFormOuterBuildersAst(formName, node.type, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
        for (const part of node.types) collectFormOuterBuildersAst(formName, part, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isConditionalTypeNode(node)) {
        collectFormOuterBuildersAst(
          formName,
          node.trueType,
          shadowInferParams(node.extendsType, env),
          outSet,
          seen,
          depth + 1,
        )
        collectFormOuterBuildersAst(formName, node.falseType, env, outSet, seen, depth + 1)
        return
      }
      if (ts.isFunctionTypeNode(node) || ts.isCallSignatureDeclaration(node) || ts.isMethodSignature(node)) {
        for (const bParam of paramEntriesAt(unwrapParamTypesAst(node.parameters, env), 0)) {
          collectBuilderOptionsAst(formName, undefined, bParam.node, bParam.env, outSet)
        }
        if (node.type !== undefined) {
          if (formName === 'answers') collectTableParamScopeAst(node.type, 1, env, scopes.AnswerScope)
          if (SINGLE_ENTRY_OPTION_FORMS.has(formName)) {
            collectDirectEntryValueAst(formName, node.type, env, outSet)
          } else if (ALL_ENTRY_FORMS.has(formName)) {
            collectDirectEntryTableAst(formName, node.type, env, outSet)
          }
        }
        return
      }
      if (ts.isTypeQueryNode(node)) {
        collectOptionsFromFormType(formName, checker.getTypeFromTypeNode(node), outSet, new Map())
        for (const tn of resolveTypeQueryAstNodes(node)) {
          collectFormOuterBuildersAst(formName, tn, new Map(), outSet, seen, depth + 1)
        }
        return
      }
      if (ts.isIndexedAccessTypeNode(node)) {
        const hits = resolveIndexedAccessTypes(node.objectType, node.indexType, env, depth + 1)
        for (const hit of hits) {
          collectFormOuterBuildersAst(formName, hit.node, hit.env, outSet, seen, depth + 1)
        }
        if (hits.length === 0)
          collectOptionsFromFormType(formName, checker.getTypeFromTypeNode(node), outSet, new Map())
        return
      }
      if (ts.isMappedTypeNode(node)) {
        if (ALL_ENTRY_FORMS.has(formName) && node.type !== undefined) {
          collectDirectEntryValueAst(formName, node.type, env, outSet)
        }
        return
      }
      if (ts.isTypeLiteralNode(node) || ts.isInterfaceDeclaration(node)) {
        if (ts.isInterfaceDeclaration(node)) {
          for (const clause of node.heritageClauses ?? []) {
            for (const expr of clause.types) {
              const target = resolveTypeNameSymbol(expr.expression)
              for (const d of target?.declarations ?? []) {
                if (ts.isInterfaceDeclaration(d) || ts.isTypeAliasDeclaration(d)) {
                  collectFormOuterBuildersAst(
                    formName,
                    ts.isTypeAliasDeclaration(d) ? d.type : d,
                    bindTypeParams(d, expr.typeArguments, env),
                    outSet,
                    seen,
                    depth + 1,
                  )
                }
              }
            }
          }
        }
        for (const member of node.members) {
          if (ts.isCallSignatureDeclaration(member)) {
            collectFormOuterBuildersAst(formName, member, env, outSet, seen, depth + 1)
          }
        }
        if (ENTRY_OPTION_FORMS.has(formName)) {
          if (SINGLE_ENTRY_OPTION_FORMS.has(formName)) {
            collectDirectEntryValueAst(formName, node, env, outSet)
          } else {
            collectAst(node, outSet, new Set(), env)
            harvestEntryScopesAst(formName, undefined, [], node, env)
            for (const member of node.members) {
              if (ts.isIndexSignatureDeclaration(member) && member.type !== undefined) {
                collectDirectEntryValueAst(formName, member.type, env, outSet)
              } else if (ts.isPropertySignature(member) && member.type !== undefined) {
                collectDirectEntryValueAst(formName, member.type, env, outSet)
              }
            }
          }
        } else if (formName === 'answers') {
          collectDirectEntryTableAst('answers', node, env, outSet)
        }
        return
      }
      if (ts.isTypeReferenceNode(node)) {
        const refName = ts.isIdentifier(node.typeName) ? node.typeName.text : undefined
        if (refName !== undefined) {
          const bound = env.get(refName)
          if (bound !== undefined) {
            collectFormOuterBuildersAst(formName, bound.node, bound.env, outSet, seen, depth + 1)
            return
          }
          if (PASS_THROUGH_WRAPPERS.has(refName) && node.typeArguments?.length === 1) {
            collectFormOuterBuildersAst(formName, node.typeArguments[0], env, outSet, seen, depth + 1)
            return
          }
          if (refName === 'Record' && node.typeArguments?.length === 2 && ALL_ENTRY_FORMS.has(formName)) {
            collectDirectEntryValueAst(formName, node.typeArguments[1], env, outSet)
            return
          }
        }
        const target = resolveTypeNameSymbol(node.typeName)
        for (const d of target?.declarations ?? []) {
          if (ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d)) {
            collectFormOuterBuildersAst(
              formName,
              ts.isTypeAliasDeclaration(d) ? d.type : d,
              bindTypeParams(d, node.typeArguments, env),
              outSet,
              seen,
              depth + 1,
            )
          } else if (ts.isTypeParameterDeclaration(d) && d.constraint !== undefined) {
            collectFormOuterBuildersAst(formName, d.constraint, env, outSet, seen, depth + 1)
          }
        }
      }
    } finally {
      seen.delete(node)
    }
  }

  for (const formName of keys) {
    const outSet = new Set()
    const seenSigs = new Map()
    for (const rootType of [
      fullTyped,
      emptyTyped,
      stateDefType,
      netDefType,
      netStateDefType,
      netNamedDefType,
      ...defineNetDefTypes,
      ...checkedChildStateTypes,
    ]) {
      if (rootType === undefined) continue
      for (const propType of getPropsAcrossUnion(rootType, formName)) {
        collectOptionsFromFormType(formName, propType, outSet, seenSigs)
        // Harvest direct handler scopes on non-builder and table forms (on, internal, entered, exit, answers)
        if (formName === 'on' || formName === 'internal') {
          collectTableParamScope(propType, 1, scopes.Scope)
        } else if (formName === 'entered' || formName === 'exit') {
          collectParamScope(propType, 0, scopes.Scope)
        } else if (formName === 'answers') {
          collectTableParamScope(propType, 1, scopes.AnswerScope)
          for (const outerSig of collectCallSigs(propType)) {
            collectTableParamScope(outerSig.getReturnType(), 1, scopes.AnswerScope)
          }
        }
      }
    }
    // Also AST-walk every conditional/intersection branch of `Typed`, `state()`, and `NetDefiner` for `formName`
    for (const { node: rootAst, env: rootEnv } of allDefAstNodes) {
      for (const { node: propAst, env: propEnv } of lookupPropertyTypes(rootAst, formName, rootEnv)) {
        collectFormOuterBuildersAst(formName, propAst, propEnv, outSet)
        if (formName === 'on' || formName === 'internal') {
          collectTableParamScopeAst(propAst, 1, propEnv, scopes.Scope)
        } else if (formName === 'entered' || formName === 'exit') {
          collectParamScopeAst(propAst, 0, propEnv, scopes.Scope)
        } else if (formName === 'answers') {
          collectTableParamScopeAst(propAst, 1, propEnv, scopes.AnswerScope)
        }
      }
    }
    if (outSet.size > 0) entryOptions.set(formName, outSet)
  }

  // Re-sync AnswerScope-only calls in case an inline intersection added a member on an answers handler
  if (scopes.AnswerScope !== undefined) {
    const allBaseNow = new Set([...allBaseScopeNames, ...(scopes.Scope ?? [])])
    for (const member of scopes.AnswerScope) {
      if (!allBaseNow.has(member) && !ANSWER_SCOPE_HELPERS.has(member)) calls.add(member)
    }
  }

  return { keys, typedKeys, calls, scopes, entryOptions }
}

/** Reads `STATE_KEYS` property names from `graph/tables.ts` by syntax tree. */
export function graphTableKeys(root) {
  const file = path.join(root, 'graph', 'tables.ts')
  if (!fs.existsSync(file)) return undefined
  const src = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const keys = new Set()
  const unwrap = (expr) => {
    while (
      expr !== undefined &&
      (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr))
    ) {
      expr = expr.expression
    }
    return expr
  }
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'STATE_KEYS') {
      const init = unwrap(node.initializer)
      if (init !== undefined && ts.isObjectLiteralExpression(init)) {
        for (const prop of init.properties) {
          if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
            const name = propNameOf(prop.name)
            if (name !== undefined) keys.add(name)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(src)
  return keys
}

const unwrapExpr = (expr) => {
  while (
    expr !== undefined &&
    (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr))
  ) {
    expr = expr.expression
  }
  return expr
}

/**
 * Reads the exemplar `.ts` filenames actually wired into `export const exemplars = [...]` in `exemplars/index.ts`.
 * Ignores `import type` and unused value imports that are not referenced inside the exported `exemplars` list.
 */
export function wiredExemplars(root) {
  const indexFile = path.join(root, 'exemplars', 'index.ts')
  if (!fs.existsSync(indexFile)) return { error: 'exemplars/index.ts not found', files: [] }
  const src = ts.createSourceFile(indexFile, fs.readFileSync(indexFile, 'utf8'), ts.ScriptTarget.Latest, true)

  // Map locally bound value imports -> relative filename in exemplars/
  const importedByLocal = new Map()
  const localArrays = new Map()
  let exemplarsInit

  for (const stmt of src.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const clause = stmt.importClause
      if (clause === undefined || clause.isTypeOnly) continue
      const spec = stmt.moduleSpecifier.text
      if (!spec.startsWith('./') || !spec.endsWith('.ts')) continue
      const base = spec.slice(2)
      if (base.includes('/') || base === 'host.ts' || base === 'index.ts') continue
      if (clause.name !== undefined) importedByLocal.set(clause.name.text, base)
      const bindings = clause.namedBindings
      if (bindings !== undefined) {
        if (ts.isNamespaceImport(bindings)) {
          importedByLocal.set(bindings.name.text, base)
        } else if (ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            if (!el.isTypeOnly) importedByLocal.set(el.name.text, base)
          }
        }
      }
    } else if (ts.isVariableStatement(stmt)) {
      const exported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) continue
        const init = unwrapExpr(decl.initializer)
        if (exported && decl.name.text === 'exemplars') {
          exemplarsInit = init
        } else if (init !== undefined && ts.isArrayLiteralExpression(init)) {
          localArrays.set(decl.name.text, init)
        }
      }
    }
  }

  if (exemplarsInit === undefined || !ts.isArrayLiteralExpression(exemplarsInit)) {
    return { error: 'exemplars/index.ts exports no exemplars array literal', files: [] }
  }

  const wired = new Set()
  const entries = []
  const visitedArrays = new Set()
  const collectBlockShadowNames = (stmts, into) => {
    for (const stmt of stmts) {
      if (ts.isVariableStatement(stmt)) {
        for (const d of stmt.declarationList.declarations) {
          for (const b of boundNamesOf(d.name)) into.add(b)
        }
      } else if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
        into.add(stmt.name.text)
      }
    }
  }
  const collectReferencedFiles = (node, shadowed = new Set(), into = new Set()) => {
    if (node === undefined || ts.isTypeNode(node)) return into
    if (ts.isFunctionLike(node)) {
      const inner = new Set(shadowed)
      if (ts.isFunctionExpression(node) && node.name !== undefined && ts.isIdentifier(node.name)) {
        inner.add(node.name.text)
      }
      for (const p of node.parameters) {
        for (const b of boundNamesOf(p.name)) inner.add(b)
      }
      collectReferencedFiles(node.body, inner, into)
      return into
    }
    if (ts.isBlock(node)) {
      const inner = new Set(shadowed)
      collectBlockShadowNames(node.statements, inner)
      for (const stmt of node.statements) collectReferencedFiles(stmt, inner, into)
      return into
    }
    if (ts.isCaseBlock(node)) {
      const inner = new Set(shadowed)
      for (const clause of node.clauses) collectBlockShadowNames(clause.statements, inner)
      for (const clause of node.clauses) collectReferencedFiles(clause, inner, into)
      return into
    }
    if (ts.isCatchClause(node)) {
      const inner = new Set(shadowed)
      if (node.variableDeclaration !== undefined) {
        for (const b of boundNamesOf(node.variableDeclaration.name)) inner.add(b)
      }
      collectReferencedFiles(node.block, inner, into)
      return into
    }
    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const inner = new Set(shadowed)
      if (node.initializer !== undefined && ts.isVariableDeclarationList(node.initializer)) {
        for (const d of node.initializer.declarations) {
          for (const b of boundNamesOf(d.name)) inner.add(b)
        }
      }
      ts.forEachChild(node, (child) => collectReferencedFiles(child, inner, into))
      return into
    }
    if (ts.isSpreadElement(node)) {
      const spread = unwrapExpr(node.expression)
      if (
        spread !== undefined &&
        ts.isIdentifier(spread) &&
        !shadowed.has(spread.text) &&
        localArrays.has(spread.text) &&
        !visitedArrays.has(spread.text)
      ) {
        visitedArrays.add(spread.text)
        collectReferencedFiles(localArrays.get(spread.text), shadowed, into)
        return into
      }
    }
    if (ts.isIdentifier(node)) {
      // Do not treat object property keys (`{ run: fn }`) or member access property names (`x.run`) as value reads
      const parent = node.parent
      const isPropKeyName = ts.isPropertyAssignment(parent) && parent.name === node
      const isMemberName = ts.isPropertyAccessExpression(parent) && parent.name === node
      const isDeclName =
        (ts.isVariableDeclaration(parent) && parent.name === node) ||
        (ts.isFunctionDeclaration(parent) && parent.name === node) ||
        (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node))
      if (
        !isPropKeyName &&
        !isMemberName &&
        !isDeclName &&
        !shadowed.has(node.text) &&
        importedByLocal.has(node.text)
      ) {
        into.add(importedByLocal.get(node.text))
      }
    }
    ts.forEachChild(node, (child) => collectReferencedFiles(child, shadowed, into))
    return into
  }
  const scanArrayElements = (arr) => {
    for (const el of arr.elements) {
      if (ts.isSpreadElement(el)) {
        const spread = unwrapExpr(el.expression)
        if (
          spread !== undefined &&
          ts.isIdentifier(spread) &&
          localArrays.has(spread.text) &&
          !visitedArrays.has(spread.text)
        ) {
          visitedArrays.add(spread.text)
          scanArrayElements(localArrays.get(spread.text))
        }
        continue
      }
      const item = unwrapExpr(el)
      if (item !== undefined && ts.isObjectLiteralExpression(item)) {
        let entryName
        let runInit
        for (const prop of item.properties) {
          if (ts.isPropertyAssignment(prop)) {
            const key = propNameOf(prop.name)
            const val = unwrapExpr(prop.initializer)
            if (
              key === 'name' &&
              val !== undefined &&
              (ts.isStringLiteral(val) || ts.isNoSubstitutionTemplateLiteral(val))
            ) {
              entryName = val.text
            } else if (key === 'run') {
              runInit = val
            }
          } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'run') {
            runInit = prop.name
          }
        }
        const refFiles = collectReferencedFiles(runInit ?? item, new Set(), new Set())
        for (const f of refFiles) {
          wired.add(f)
          entries.push({ file: f, name: entryName })
        }
        continue
      }
      for (const f of collectReferencedFiles(el, new Set(), new Set())) wired.add(f)
    }
  }
  scanArrayElements(exemplarsInit)

  return { files: [...wired], entries }
}

const isPropKey = (node) =>
  (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isMethodDeclaration(node)) &&
  propNameOf(node.name) !== undefined

/** Whether an expression is a pure `undefined` or `void <literal>` (never a side-effecting `void fn()`). */
const isPureUndefinedExpr = (expr) => {
  const value = unwrapExpr(expr)
  if (value === undefined) return true
  if (ts.isIdentifier(value) && value.text === 'undefined') return true
  if (ts.isVoidExpression(value)) {
    const operand = unwrapExpr(value.expression)
    if (operand === undefined) return true
    if (
      ts.isLiteralExpression(operand) ||
      operand.kind === ts.SyntaxKind.NullKeyword ||
      operand.kind === ts.SyntaxKind.TrueKeyword ||
      operand.kind === ts.SyntaxKind.FalseKeyword ||
      (ts.isIdentifier(operand) && operand.text === 'undefined')
    ) {
      return true
    }
  }
  return false
}

/** True when a returned expression is empty (`undefined`, `void <literal>`, `{}`, `[]`, or a local alias to one). */
const isEmptyReturnValue = (expr, localValues, seen) => {
  const value = unwrapExpr(expr)
  if (value === undefined) return true
  if (isPureUndefinedExpr(value)) return true
  if (ts.isObjectLiteralExpression(value) && value.properties.length === 0) return true
  if (ts.isArrayLiteralExpression(value) && value.elements.length === 0) return true
  if (ts.isIdentifier(value) && !seen.has(value.text) && localValues.has(value.text)) {
    const target = localValues.get(value.text)
    if (target !== null) {
      seen.add(value.text)
      return isEmptyReturnValue(target, localValues, seen)
    }
  }
  return false
}

/** True when a function/method body does nothing: `() => undefined`, `() => void 0`, `() => ({})`, `{}`, `{ return {} }`. */
const isEmptyFunctionBody = (body, localValues, seen) => {
  if (body === undefined) return true
  if (!ts.isBlock(body)) return isEmptyReturnValue(body, localValues, seen)
  if (body.statements.length === 0) return true
  if (body.statements.length === 1 && ts.isReturnStatement(body.statements[0])) {
    const ret = body.statements[0].expression
    return ret === undefined || isEmptyReturnValue(ret, localValues, seen)
  }
  return false
}

const boundNamesOf = (name) => {
  const out = []
  const walk = (n) => {
    if (ts.isIdentifier(n)) out.push(n.text)
    else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) {
      for (const el of n.elements) {
        if (ts.isBindingElement(el)) walk(el.name)
      }
    }
  }
  walk(name)
  return out
}

/** Clones a lexical scope and shadows a function/method's parameters (and function-expression name). */
const shadowFunctionParams = (outerScope, fn) => {
  const inner = new Map(outerScope)
  if (fn.name !== undefined && ts.isIdentifier(fn.name) && ts.isFunctionExpression(fn)) {
    inner.set(fn.name.text, null)
  }
  for (const p of fn.parameters) {
    for (const b of boundNamesOf(p.name)) inner.set(b, null)
  }
  return inner
}

/** True when a property initializer is a no-op stub: `undefined`, `void <lit>`, `{}`, `[]`, empty function/method, or alias. */
const isEmptyFormInitializer = (expr, localValues = new Map(), seen = new Set()) => {
  const value = unwrapExpr(expr)
  if (value === undefined) return true
  if (isPureUndefinedExpr(value)) return true
  if (ts.isObjectLiteralExpression(value) && value.properties.length === 0) return true
  if (ts.isArrayLiteralExpression(value) && value.elements.length === 0) return true
  if (ts.isArrowFunction(value) || ts.isFunctionExpression(value) || ts.isFunctionDeclaration(value)) {
    return isEmptyFunctionBody(value.body, shadowFunctionParams(localValues, value), seen)
  }
  if (ts.isIdentifier(value) && !seen.has(value.text) && localValues.has(value.text)) {
    const target = localValues.get(value.text)
    if (target !== null) {
      seen.add(value.text)
      return isEmptyFormInitializer(target, localValues, seen)
    }
  }
  return false
}

const isEmptyFormMember = (prop, localValues) => {
  if (ts.isMethodDeclaration(prop)) {
    return isEmptyFunctionBody(prop.body, shadowFunctionParams(localValues, prop), new Set())
  }
  if (ts.isShorthandPropertyAssignment(prop)) {
    const target = localValues.get(prop.name.text)
    if (target === undefined || target === null) return false
    return isEmptyFormInitializer(target, localValues, new Set([prop.name.text]))
  }
  if (ts.isPropertyAssignment(prop)) return isEmptyFormInitializer(prop.initializer, localValues, new Set())
  return false
}

/**
 * True when `name` is assigned/mutated within `scopeRoot` without being shadowed by an inner declaration of `name`.
 * Covers `=`, compound assignments (`??=`, `||=`, `&&=`, `+=`, ...), `++`/`--`, and destructuring targets.
 */
const isMutatedInScope = (name, scopeRoot, includePropWrites) => {
  if (scopeRoot === undefined) return false
  let mutated = false
  const declaresInBlock = (stmts) => {
    for (const stmt of stmts) {
      if (ts.isVariableStatement(stmt)) {
        for (const d of stmt.declarationList.declarations) {
          if (boundNamesOf(d.name).includes(name)) return true
        }
      } else if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) {
        return true
      }
    }
    return false
  }
  const checkTarget = (lhs) => {
    const target = unwrapExpr(lhs)
    if (target === undefined) return
    if (ts.isIdentifier(target)) {
      if (target.text === name) mutated = true
    } else if (includePropWrites && (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target))) {
      let root = target
      while (root !== undefined && (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root))) {
        root = unwrapExpr(root.expression)
      }
      if (root !== undefined && ts.isIdentifier(root) && root.text === name) mutated = true
    } else if (ts.isObjectLiteralExpression(target)) {
      for (const p of target.properties) {
        if (ts.isShorthandPropertyAssignment(p) && p.name.text === name) mutated = true
        else if (ts.isPropertyAssignment(p)) checkTarget(p.initializer)
        else if (ts.isSpreadAssignment(p)) checkTarget(p.expression)
      }
    } else if (ts.isArrayLiteralExpression(target)) {
      for (const el of target.elements) {
        if (ts.isSpreadElement(el)) checkTarget(el.expression)
        else checkTarget(el)
      }
    }
  }
  const scan = (n, isRoot) => {
    if (mutated || n === undefined) return
    if (!isRoot) {
      if (ts.isBlock(n) && declaresInBlock(n.statements)) return
      if (ts.isCaseBlock(n) && n.clauses.some((c) => declaresInBlock(c.statements))) return
      if (ts.isFunctionLike(n)) {
        if (ts.isFunctionExpression(n) && n.name?.text === name) return
        for (const p of n.parameters) {
          if (boundNamesOf(p.name).includes(name)) return
        }
      }
      if (ts.isCatchClause(n) && n.variableDeclaration !== undefined) {
        if (boundNamesOf(n.variableDeclaration.name).includes(name)) return
      }
      if (
        (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n)) &&
        n.initializer !== undefined &&
        ts.isVariableDeclarationList(n.initializer)
      ) {
        for (const d of n.initializer.declarations) {
          if (boundNamesOf(d.name).includes(name)) return
        }
      }
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      checkTarget(n.left)
    } else if (
      (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) &&
      (n.operator === ts.SyntaxKind.PlusPlusToken || n.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      checkTarget(n.operand)
    } else if ((ts.isForInStatement(n) || ts.isForOfStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) {
      checkTarget(n.initializer)
    }
    ts.forEachChild(n, (child) => scan(child, false))
  }
  scan(scopeRoot, true)
  return mutated
}

const scanScopedCallsInFunction = (fn, callForms, at, hits) => {
  const firstIsThis =
    fn.parameters[0] !== undefined && ts.isIdentifier(fn.parameters[0].name) && fn.parameters[0].name.text === 'this'
  const scopeParam = fn.parameters[firstIsThis ? 2 : 1]
  if (scopeParam === undefined) return
  const initialScopeVars = new Set()
  const initialDirect = new Map() // local identifier -> callForm name
  if (ts.isIdentifier(scopeParam.name)) {
    initialScopeVars.add(scopeParam.name.text)
  } else if (ts.isObjectBindingPattern(scopeParam.name)) {
    for (const el of scopeParam.name.elements) {
      if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) continue
      const prop = el.propertyName !== undefined ? propNameOf(el.propertyName) : el.name.text
      if (prop !== undefined && callForms.has(prop)) {
        initialDirect.set(el.name.text, prop)
      }
    }
  }
  if (initialScopeVars.size === 0 && initialDirect.size === 0) return

  const shadowNames = (names, scopeVars, direct) => {
    for (const b of names) {
      scopeVars.delete(b)
      direct.delete(b)
    }
  }

  for (const name of initialScopeVars) {
    if (isMutatedInScope(name, fn.body, false)) initialScopeVars.delete(name)
  }
  for (const name of initialDirect.keys()) {
    if (isMutatedInScope(name, fn.body, false)) initialDirect.delete(name)
  }
  if (initialScopeVars.size === 0 && initialDirect.size === 0) return

  const walk = (node, scopeVars, direct) => {
    if (node === undefined) return
    if (ts.isFunctionLike(node) && node !== fn) {
      const innerScopeVars = new Set(scopeVars)
      const innerDirect = new Map(direct)
      if (node.name !== undefined && ts.isIdentifier(node.name)) {
        innerScopeVars.delete(node.name.text)
        innerDirect.delete(node.name.text)
      }
      for (const p of node.parameters) shadowNames(boundNamesOf(p.name), innerScopeVars, innerDirect)
      walk(node.body, innerScopeVars, innerDirect)
      return
    }
    const walkStatements = (statements, scopeVars, direct, scopeRoot) => {
      const innerScopeVars = new Set(scopeVars)
      const innerDirect = new Map(direct)
      // Pre-shadow every block-scoped function and variable declaration across the entire block/case-block so earlier
      // closures never resolve to an outer binding that is shadowed later in the same block.
      for (const stmt of statements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
          innerScopeVars.delete(stmt.name.text)
          innerDirect.delete(stmt.name.text)
        } else if (ts.isVariableStatement(stmt)) {
          for (const d of stmt.declarationList.declarations) {
            shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
          }
        }
      }
      for (const stmt of statements) {
        if (ts.isVariableStatement(stmt)) {
          for (const d of stmt.declarationList.declarations) {
            walk(d.initializer, innerScopeVars, innerDirect)
            const init = unwrapExpr(d.initializer)
            if (init !== undefined && ts.isIdentifier(init) && innerScopeVars.has(init.text)) {
              if (ts.isIdentifier(d.name)) {
                innerDirect.delete(d.name.text)
                if (isMutatedInScope(d.name.text, scopeRoot, false)) innerScopeVars.delete(d.name.text)
                else innerScopeVars.add(d.name.text)
              } else if (ts.isObjectBindingPattern(d.name)) {
                shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
                for (const el of d.name.elements) {
                  if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) continue
                  const prop = el.propertyName !== undefined ? propNameOf(el.propertyName) : el.name.text
                  if (prop !== undefined && callForms.has(prop) && !isMutatedInScope(el.name.text, scopeRoot, false)) {
                    innerDirect.set(el.name.text, prop)
                  }
                }
              } else {
                shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
              }
            } else if (
              init !== undefined &&
              ts.isPropertyAccessExpression(init) &&
              ts.isIdentifier(unwrapExpr(init.expression)) &&
              innerScopeVars.has(unwrapExpr(init.expression).text) &&
              callForms.has(init.name.text) &&
              ts.isIdentifier(d.name)
            ) {
              innerScopeVars.delete(d.name.text)
              if (isMutatedInScope(d.name.text, scopeRoot, false)) innerDirect.delete(d.name.text)
              else innerDirect.set(d.name.text, init.name.text)
            } else if (
              init !== undefined &&
              ts.isIdentifier(init) &&
              innerDirect.has(init.text) &&
              ts.isIdentifier(d.name)
            ) {
              innerScopeVars.delete(d.name.text)
              if (isMutatedInScope(d.name.text, scopeRoot, false)) innerDirect.delete(d.name.text)
              else innerDirect.set(d.name.text, innerDirect.get(init.text))
            } else {
              shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
            }
          }
          continue
        }
        walk(stmt, innerScopeVars, innerDirect)
      }
    }
    if (ts.isBlock(node)) {
      walkStatements(node.statements, scopeVars, direct, node)
      return
    }
    if (ts.isCaseBlock(node)) {
      const allStatements = []
      for (const clause of node.clauses) allStatements.push(...clause.statements)
      const innerScopeVars = new Set(scopeVars)
      const innerDirect = new Map(direct)
      for (const stmt of allStatements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
          innerScopeVars.delete(stmt.name.text)
          innerDirect.delete(stmt.name.text)
        } else if (ts.isVariableStatement(stmt)) {
          for (const d of stmt.declarationList.declarations) {
            shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
          }
        }
      }
      for (const clause of node.clauses) {
        if (ts.isCaseClause(clause)) walk(clause.expression, innerScopeVars, innerDirect)
      }
      walkStatements(allStatements, scopeVars, direct, node)
      return
    }
    if (ts.isCatchClause(node)) {
      const innerScopeVars = new Set(scopeVars)
      const innerDirect = new Map(direct)
      if (node.variableDeclaration !== undefined) {
        shadowNames(boundNamesOf(node.variableDeclaration.name), innerScopeVars, innerDirect)
      }
      walk(node.block, innerScopeVars, innerDirect)
      return
    }
    if (ts.isForStatement(node)) {
      const innerScopeVars = new Set(scopeVars)
      const innerDirect = new Map(direct)
      if (node.initializer !== undefined) {
        if (ts.isVariableDeclarationList(node.initializer)) {
          for (const d of node.initializer.declarations) {
            walk(d.initializer, innerScopeVars, innerDirect)
            shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
          }
        } else {
          walk(node.initializer, innerScopeVars, innerDirect)
        }
      }
      walk(node.condition, innerScopeVars, innerDirect)
      walk(node.incrementor, innerScopeVars, innerDirect)
      walk(node.statement, innerScopeVars, innerDirect)
      return
    }
    if (ts.isForInStatement(node) || ts.isForOfStatement(node)) {
      const innerScopeVars = new Set(scopeVars)
      const innerDirect = new Map(direct)
      if (ts.isVariableDeclarationList(node.initializer)) {
        for (const d of node.initializer.declarations) {
          shadowNames(boundNamesOf(d.name), innerScopeVars, innerDirect)
        }
      } else {
        walk(node.initializer, innerScopeVars, innerDirect)
      }
      walk(node.expression, innerScopeVars, innerDirect)
      walk(node.statement, innerScopeVars, innerDirect)
      return
    }
    if (ts.isCallExpression(node)) {
      const callee = unwrapExpr(node.expression)
      if (callee !== undefined) {
        if (ts.isIdentifier(callee) && direct.has(callee.text)) {
          hits[direct.get(callee.text)].push(`${at(node)} (call)`)
        } else if (
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(unwrapExpr(callee.expression)) &&
          scopeVars.has(unwrapExpr(callee.expression).text) &&
          callForms.has(callee.name.text)
        ) {
          hits[callee.name.text].push(`${at(node)} (call)`)
        }
      }
    }
    ts.forEachChild(node, (child) => walk(child, scopeVars, direct))
  }
  walk(fn.body, initialScopeVars, initialDirect)
}

const scanAnswersForScopeCalls = (answersProp, callForms, at, hits, outerScope) => {
  const resolveLocal = (expr, scope) => {
    let cur = unwrapExpr(expr)
    const seen = new Set()
    while (cur !== undefined && ts.isIdentifier(cur) && !seen.has(cur.text) && scope.has(cur.text)) {
      const resolved = scope.get(cur.text)
      if (resolved === null) break
      seen.add(cur.text)
      cur = ts.isFunctionDeclaration(resolved) ? resolved : unwrapExpr(resolved)
    }
    return cur
  }

  const inspectAnswerEntry = (expr, scope, builderVars) => {
    const entry = resolveLocal(expr, scope)
    if (entry === undefined) return
    // Sync answer handler: (args, scope) => ... or function handleA(args, scope) { ... }
    if (ts.isArrowFunction(entry) || ts.isFunctionExpression(entry) || ts.isFunctionDeclaration(entry)) {
      scanScopedCallsInFunction(entry, callForms, at, hits)
      return
    }
    // Two-phase builder call: only calls to the `answers: (answer) => ...` builder parameter (or an unshadowed alias)
    if (ts.isCallExpression(entry) && entry.arguments.length >= 1 && builderVars.size > 0) {
      const callee = unwrapExpr(entry.expression)
      if (callee === undefined || !ts.isIdentifier(callee) || !builderVars.has(callee.text)) return
      const opts = resolveLocal(entry.arguments[0], scope)
      if (opts !== undefined && ts.isObjectLiteralExpression(opts)) {
        for (const p of opts.properties) {
          const key = p.name !== undefined ? propNameOf(p.name) : undefined
          if (key !== 'prepare' && key !== 'done') continue
          if (ts.isPropertyAssignment(p)) {
            const fn = resolveLocal(p.initializer, scope)
            if (
              fn !== undefined &&
              (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn))
            ) {
              scanScopedCallsInFunction(fn, callForms, at, hits)
            }
          } else if (ts.isShorthandPropertyAssignment(p)) {
            const fn = resolveLocal(p.name, scope)
            if (
              fn !== undefined &&
              (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn))
            ) {
              scanScopedCallsInFunction(fn, callForms, at, hits)
            }
          } else if (ts.isMethodDeclaration(p)) {
            scanScopedCallsInFunction(p, callForms, at, hits)
          }
        }
      }
    }
  }

  const inspectAnswersTable = (table, scope, builderVars) => {
    if (table === undefined || !ts.isObjectLiteralExpression(table)) return
    for (const p of table.properties) {
      if (ts.isPropertyAssignment(p)) inspectAnswerEntry(p.initializer, scope, builderVars)
      else if (ts.isShorthandPropertyAssignment(p)) inspectAnswerEntry(p.name, scope, builderVars)
      else if (ts.isMethodDeclaration(p)) scanScopedCallsInFunction(p, callForms, at, hits)
    }
  }

  const inspectReturns = (body, ownerFn, scope) => {
    if (body === undefined) return
    const fnScope = shadowFunctionParams(scope, ownerFn)
    const firstIsThis =
      ownerFn.parameters[0] !== undefined &&
      ts.isIdentifier(ownerFn.parameters[0].name) &&
      ownerFn.parameters[0].name.text === 'this'
    const builderParam = ownerFn.parameters[firstIsThis ? 1 : 0]
    const initialBuilderVars = new Set()
    if (
      builderParam !== undefined &&
      ts.isIdentifier(builderParam.name) &&
      !isMutatedInScope(builderParam.name.text, body, false)
    ) {
      initialBuilderVars.add(builderParam.name.text)
    }
    if (!ts.isBlock(body)) {
      inspectAnswersTable(resolveLocal(body, fnScope), fnScope, initialBuilderVars)
      return
    }
    const extendBuilderVars = (curBuilders, scopeRoot, statements) => {
      const blockBuilders = new Set(curBuilders)
      for (const stmt of statements) {
        if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
          blockBuilders.delete(stmt.name.text)
        } else if (ts.isVariableStatement(stmt)) {
          for (const d of stmt.declarationList.declarations) {
            const init = unwrapExpr(d.initializer)
            if (
              ts.isIdentifier(d.name) &&
              init !== undefined &&
              ts.isIdentifier(init) &&
              blockBuilders.has(init.text) &&
              !isMutatedInScope(d.name.text, scopeRoot, false)
            ) {
              blockBuilders.add(d.name.text)
            } else {
              for (const b of boundNamesOf(d.name)) blockBuilders.delete(b)
            }
          }
        }
      }
      return blockBuilders
    }
    const walkReturns = (node, curScope, curBuilders) => {
      if (ts.isFunctionLike(node) && node !== ownerFn) return
      if (ts.isBlock(node)) {
        const blockScope = extendBlockScope(curScope, node, node.statements)
        const blockBuilders = extendBuilderVars(curBuilders, node, node.statements)
        for (const stmt of node.statements) walkReturns(stmt, blockScope, blockBuilders)
        return
      }
      if (ts.isCaseBlock(node)) {
        const allStmts = node.clauses.flatMap((c) => c.statements)
        const blockScope = extendBlockScope(curScope, node, allStmts)
        const blockBuilders = extendBuilderVars(curBuilders, node, allStmts)
        for (const clause of node.clauses) walkReturns(clause, blockScope, blockBuilders)
        return
      }
      if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
        const inner = new Map(curScope)
        const innerBuilders = new Set(curBuilders)
        if (node.initializer !== undefined && ts.isVariableDeclarationList(node.initializer)) {
          for (const d of node.initializer.declarations) {
            for (const b of boundNamesOf(d.name)) {
              inner.set(b, null)
              innerBuilders.delete(b)
            }
          }
        }
        ts.forEachChild(node, (child) => walkReturns(child, inner, innerBuilders))
        return
      }
      if (ts.isCatchClause(node)) {
        const inner = new Map(curScope)
        const innerBuilders = new Set(curBuilders)
        if (node.variableDeclaration !== undefined) {
          for (const b of boundNamesOf(node.variableDeclaration.name)) {
            inner.set(b, null)
            innerBuilders.delete(b)
          }
        }
        walkReturns(node.block, inner, innerBuilders)
        return
      }
      if (ts.isReturnStatement(node) && node.expression !== undefined) {
        inspectAnswersTable(resolveLocal(node.expression, curScope), curScope, curBuilders)
      }
      ts.forEachChild(node, (child) => walkReturns(child, curScope, curBuilders))
    }
    walkReturns(body, fnScope, initialBuilderVars)
  }

  if (ts.isMethodDeclaration(answersProp)) {
    inspectReturns(answersProp.body, answersProp, outerScope)
    return
  }

  const rawInit = ts.isPropertyAssignment(answersProp)
    ? answersProp.initializer
    : ts.isShorthandPropertyAssignment(answersProp)
      ? answersProp.name
      : undefined
  const init = resolveLocal(rawInit, outerScope)
  if (init === undefined) return
  if (ts.isObjectLiteralExpression(init)) {
    inspectAnswersTable(init, outerScope, new Set())
    return
  }
  if (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isFunctionDeclaration(init)) {
    inspectReturns(init.body, init, outerScope)
  }
}

/** Extends a lexical scope map with direct declarations from a statement list (`SourceFile` or `Block`). */
const extendBlockScope = (outerScope, scopeRoot, statements) => {
  const scope = new Map(outerScope)
  const declaredHere = new Set()
  const bindName = (name, value) => {
    if (declaredHere.has(name) || value === undefined || isMutatedInScope(name, scopeRoot, true)) {
      scope.set(name, null)
    } else {
      declaredHere.add(name)
      scope.set(name, value)
    }
  }
  for (const stmt of statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const d of stmt.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) {
          bindName(d.name.text, d.initializer)
        } else {
          for (const b of boundNamesOf(d.name)) scope.set(b, null)
        }
      }
    } else if (ts.isFunctionDeclaration(stmt) && stmt.name !== undefined) {
      bindName(stmt.name.text, stmt)
    }
  }
  return scope
}

/**
 * Counts non-empty declarations of each form across all wired exemplar files by syntax tree and TypeScript symbol
 * resolution:
 * - only state definitions reachable from the `run` functions wired into `export const exemplars` in
 *   `exemplars/index.ts` are scanned (dead/unstarted `export const neverStarted = state()(...)` declarations are
 *   ignored);
 * - state-builder calls are recognized by resolving the call signature back to `door/index.ts` (never by matching a
 *   callee name like `fake.state()`);
 * - key forms are counted only as non-empty keys of a state definition object literal passed to a resolved door state
 *   builder (or nested inside its `states: { ... }` table);
 * - call forms (such as `forward`) are counted only when invoked through an `answers` handler or a two-phase answer's
 *   `prepare`/`done` function's second (scope) parameter.
 */
export function exemplarDeclarations(root, forms = FORMS) {
  const wired = wiredExemplars(root)
  if (wired.error !== undefined) return { error: wired.error, hits: {}, entries: [] }
  const keyForms = new Set(
    Object.entries(forms)
      .filter(([, v]) => v.kind === 'key')
      .map(([k]) => k),
  )
  const callForms = new Set(
    Object.entries(forms)
      .filter(([, v]) => v.kind === 'call')
      .map(([k]) => k),
  )
  const hits = Object.fromEntries(Object.keys(forms).map((name) => [name, []]))

  const doorFileAbs = path.resolve(root, 'door', 'index.ts')
  const indexFileAbs = path.resolve(root, 'exemplars', 'index.ts')
  const exemplarsDirAbs = path.resolve(root, 'exemplars')
  const hostFileAbs = path.resolve(root, 'exemplars', 'host.ts')
  const rootFiles = [doorFileAbs, indexFileAbs]
  for (const file of wired.files) {
    const full = path.resolve(root, 'exemplars', file)
    if (fs.existsSync(full)) rootFiles.push(full)
  }

  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    allowImportingTsExtensions: true,
    noEmit: true,
    strict: true,
    skipLibCheck: true,
    types: [],
  }
  const program = ts.createProgram(rootFiles, compilerOptions)
  const checker = program.getTypeChecker()

  // Identify canonical door state-builder call signature declarations in door/index.ts
  const doorSource = program.getSourceFile(doorFileAbs)
  const doorBuilderDecls = new Set()
  if (doorSource !== undefined) {
    for (const stmt of doorSource.statements) {
      if (stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        const stateInfo = findStateDefParam(stmt)
        if (stateInfo !== undefined) doorBuilderDecls.add(stateInfo.inner)
      }
      if (
        ts.isInterfaceDeclaration(stmt) &&
        (stmt.name.text === 'NetDefinerShape' || stmt.name.text === 'NetDefiner')
      ) {
        for (const member of stmt.members) {
          if (ts.isCallSignatureDeclaration(member)) doorBuilderDecls.add(member)
        }
      }
    }
    const doorModule = checker.getSymbolAtLocation(doorSource)
    const stateExport =
      doorModule !== undefined ? checker.getExportsOfModule(doorModule).find((s) => s.name === 'state') : undefined
    if (stateExport !== undefined) {
      for (const outerSig of checker.getTypeOfSymbol(stateExport).getCallSignatures()) {
        if (outerSig.declaration !== undefined) doorBuilderDecls.add(outerSig.declaration)
        for (const innerSig of outerSig.getReturnType().getCallSignatures()) {
          if (innerSig.declaration !== undefined) doorBuilderDecls.add(innerSig.declaration)
        }
      }
    }
  }

  const returnsDoorState = (sig) => {
    const ret = sig.getReturnType()
    const sym = ret.aliasSymbol ?? ret.symbol
    if (sym === undefined || sym.name !== 'State') return false
    return (sym.declarations ?? []).some((d) => path.resolve(d.getSourceFile().fileName) === doorFileAbs)
  }

  const isDoorStateBuilderCall = (callNode) => {
    const sig = checker.getResolvedSignature(callNode)
    const decl = sig?.declaration
    if (decl === undefined) return false
    if (path.resolve(decl.getSourceFile().fileName) !== doorFileAbs) return false
    if (doorBuilderDecls.has(decl)) return true
    return returnsDoorState(sig)
  }

  const isExemplarModuleFile = (fileName) => {
    const abs = path.resolve(fileName)
    if (abs === indexFileAbs || abs === hostFileAbs) return false
    const rel = path.relative(exemplarsDirAbs, abs)
    return !rel.startsWith('..') && !path.isAbsolute(rel) && rel.endsWith('.ts')
  }

  const resolveSymbolDecls = (sym) => {
    if (sym === undefined) return []
    let target = sym
    if ((target.flags & ts.SymbolFlags.Alias) !== 0) {
      target = checker.getAliasedSymbol(target)
    }
    const decls = target.declarations ?? []
    const out = []
    for (const d of decls) {
      const sf = d.getSourceFile()
      if (sf === undefined || !isExemplarModuleFile(sf.fileName)) continue
      if (ts.isSourceFile(d) || ts.isImportSpecifier(d) || ts.isImportClause(d) || ts.isNamespaceImport(d)) continue
      out.push(d)
    }
    return out
  }

  const symbolOfIdentifier = (node) => {
    const parent = node.parent
    if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
      return checker.getShorthandAssignmentValueSymbol(parent)
    }
    return checker.getSymbolAtLocation(node)
  }

  // Collect per-entry seeds from `export const exemplars = [...]` in exemplars/index.ts
  const indexSource = program.getSourceFile(indexFileAbs)
  const seedEntries = []

  if (indexSource !== undefined) {
    const localArrays = new Map()
    let exemplarsInit
    for (const stmt of indexSource.statements) {
      if (!ts.isVariableStatement(stmt)) continue
      const exported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) continue
        const init = unwrapExpr(decl.initializer)
        if (exported && decl.name.text === 'exemplars') exemplarsInit = init
        else if (init !== undefined && ts.isArrayLiteralExpression(init)) localArrays.set(decl.name.text, init)
      }
    }
    const visitedArrays = new Set()
    const collectSeedEntries = (arr) => {
      for (const el of arr.elements) {
        if (ts.isSpreadElement(el)) {
          const spread = unwrapExpr(el.expression)
          if (
            spread !== undefined &&
            ts.isIdentifier(spread) &&
            localArrays.has(spread.text) &&
            !visitedArrays.has(spread.text)
          ) {
            visitedArrays.add(spread.text)
            collectSeedEntries(localArrays.get(spread.text))
          }
          continue
        }
        const item = unwrapExpr(el)
        if (item !== undefined && ts.isObjectLiteralExpression(item)) {
          let entryName
          let runInit
          for (const prop of item.properties) {
            if (ts.isPropertyAssignment(prop)) {
              const key = propNameOf(prop.name)
              const val = unwrapExpr(prop.initializer)
              if (
                key === 'name' &&
                val !== undefined &&
                (ts.isStringLiteral(val) || ts.isNoSubstitutionTemplateLiteral(val))
              ) {
                entryName = val.text
              } else if (key === 'run') {
                runInit = prop.initializer
              }
            } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'run') {
              runInit = prop.name
            }
          }
          seedEntries.push({ name: entryName, seedNode: runInit ?? item })
        } else {
          seedEntries.push({ name: undefined, seedNode: el })
        }
      }
    }
    if (exemplarsInit !== undefined && ts.isArrayLiteralExpression(exemplarsInit)) {
      collectSeedEntries(exemplarsInit)
    }
  }

  // Cache module-level lexical scopes per exemplar source file
  const fileScopeCache = new Map()
  const fileScopeOf = (sf) => {
    let cached = fileScopeCache.get(sf)
    if (cached === undefined) {
      cached = extendBlockScope(new Map(), sf, sf.statements)
      fileScopeCache.set(sf, cached)
    }
    return cached
  }

  const hitsSet = Object.fromEntries(Object.keys(forms).map((name) => [name, new Set()]))
  const caseHits = new Map()

  for (const seed of seedEntries) {
    const entryHits = Object.fromEntries(Object.keys(forms).map((name) => [name, []]))
    const queue = []
    const queuedDecls = new Set()
    const scannedCalls = new Set()
    const enqueueDecl = (decl) => {
      if (decl === undefined || queuedDecls.has(decl)) return
      queuedDecls.add(decl)
      queue.push(decl)
    }
    const enqueueReferences = (node) => {
      if (node === undefined || ts.isTypeNode(node)) return
      if (ts.isPropertyAccessExpression(node)) {
        enqueueReferences(node.expression)
        const sym = checker.getSymbolAtLocation(node.name)
        for (const d of resolveSymbolDecls(sym)) enqueueDecl(d)
        return
      }
      if (ts.isIdentifier(node)) {
        const parent = node.parent
        const isPropKeyName = ts.isPropertyAssignment(parent) && parent.name === node
        const isDeclName =
          (ts.isVariableDeclaration(parent) && parent.name === node) ||
          (ts.isFunctionDeclaration(parent) && parent.name === node) ||
          (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node))
        if (!isPropKeyName && !isDeclName) {
          const sym = symbolOfIdentifier(node)
          for (const d of resolveSymbolDecls(sym)) enqueueDecl(d)
        }
        return
      }
      ts.forEachChild(node, enqueueReferences)
    }
    enqueueReferences(seed.seedNode)

    while (queue.length > 0) {
      const decl = queue.shift()
      const src = decl.getSourceFile()
      const file = path.basename(src.fileName)
      const at = (node) => `${file}:${src.getLineAndCharacterOfPosition(node.getStart(src)).line + 1}`

      const scanStateLiteral = (lit, scope) => {
        for (const prop of lit.properties) {
          if (!isPropKey(prop)) continue
          const name = propNameOf(prop.name)
          if (name === undefined) continue
          if (keyForms.has(name)) {
            if (!isEmptyFormMember(prop, scope)) {
              const loc = at(prop)
              entryHits[name].push(loc)
              hitsSet[name].add(loc)
            }
          }
          if (name === 'states' && ts.isPropertyAssignment(prop)) {
            const table = unwrapExpr(prop.initializer)
            if (table !== undefined && ts.isObjectLiteralExpression(table)) {
              for (const sub of table.properties) {
                if (ts.isPropertyAssignment(sub)) {
                  const subLit = unwrapExpr(sub.initializer)
                  if (subLit !== undefined && ts.isObjectLiteralExpression(subLit)) scanStateLiteral(subLit, scope)
                }
              }
            }
          }
          if (name === 'answers') {
            const before = Object.fromEntries([...callForms].map((c) => [c, entryHits[c].length]))
            scanAnswersForScopeCalls(prop, callForms, at, entryHits, scope)
            for (const c of callForms) {
              for (let i = before[c]; i < entryHits[c].length; i++) hitsSet[c].add(entryHits[c][i])
            }
          }
        }
      }

      const visit = (node, scope) => {
        if (node === undefined || ts.isTypeNode(node)) return
        if (ts.isBlock(node)) {
          const inner = extendBlockScope(scope, node, node.statements)
          for (const stmt of node.statements) visit(stmt, inner)
          return
        }
        if (ts.isCaseBlock(node)) {
          const allStmts = node.clauses.flatMap((c) => c.statements)
          const inner = extendBlockScope(scope, node, allStmts)
          for (const clause of node.clauses) visit(clause, inner)
          return
        }
        if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
          const inner = new Map(scope)
          if (node.initializer !== undefined && ts.isVariableDeclarationList(node.initializer)) {
            for (const d of node.initializer.declarations) {
              for (const b of boundNamesOf(d.name)) inner.set(b, null)
            }
          }
          ts.forEachChild(node, (child) => visit(child, inner))
          return
        }
        if (ts.isFunctionLike(node)) {
          const inner = new Map(scope)
          if (node.name !== undefined && ts.isIdentifier(node.name) && ts.isFunctionExpression(node)) {
            inner.set(node.name.text, null)
          }
          for (const p of node.parameters) {
            for (const b of boundNamesOf(p.name)) inner.set(b, null)
          }
          if (node.body !== undefined) visit(node.body, inner)
          return
        }
        if (ts.isCatchClause(node)) {
          const inner = new Map(scope)
          if (node.variableDeclaration !== undefined) {
            for (const b of boundNamesOf(node.variableDeclaration.name)) inner.set(b, null)
          }
          visit(node.block, inner)
          return
        }
        if (ts.isPropertyAccessExpression(node)) {
          const sym = checker.getSymbolAtLocation(node.name)
          for (const d of resolveSymbolDecls(sym)) enqueueDecl(d)
        } else if (ts.isIdentifier(node)) {
          const parent = node.parent
          const isPropKeyName = ts.isPropertyAssignment(parent) && parent.name === node
          const isMemberName = ts.isPropertyAccessExpression(parent) && parent.name === node
          const isDeclName =
            (ts.isVariableDeclaration(parent) && parent.name === node) ||
            (ts.isFunctionDeclaration(parent) && parent.name === node) ||
            (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node))
          if (!isPropKeyName && !isMemberName && !isDeclName) {
            const sym = symbolOfIdentifier(node)
            for (const d of resolveSymbolDecls(sym)) enqueueDecl(d)
          }
        }
        if (ts.isCallExpression(node) && node.arguments.length >= 1 && !scannedCalls.has(node)) {
          if (isDoorStateBuilderCall(node)) {
            scannedCalls.add(node)
            const arg = unwrapExpr(node.arguments[0])
            if (arg !== undefined && ts.isObjectLiteralExpression(arg)) scanStateLiteral(arg, scope)
          }
        }
        ts.forEachChild(node, (child) => visit(child, scope))
      }

      const baseScope = fileScopeOf(src)
      if (ts.isVariableDeclaration(decl)) {
        if (decl.initializer !== undefined) visit(decl.initializer, baseScope)
      } else {
        visit(decl, baseScope)
      }
    }

    if (seed.name !== undefined) {
      caseHits.set(seed.name, entryHits)
    }
  }

  for (const name of Object.keys(forms)) {
    hits[name] = [...hitsSet[name]]
  }

  return { files: wired.files, entries: wired.entries, hits, caseHits }
}

const cellsOf = (cell) => (cell === null ? [] : Array.isArray(cell) ? cell : [cell])

/** Every discrepancy between the ledger (`FORMS`), `door/index.ts`, `graph/tables.ts`, and `exemplars/`. */
export function formsProblems(root, forms = FORMS, scopeMembers = undefined) {
  const problems = []

  // 1. Derive forms, scopes, and entry options from door/index.ts and match against FORMS / SCOPE_MEMBERS
  const door = doorForms(root)
  if (door.error !== undefined) {
    problems.push(door.error)
    return problems
  }
  const declaredNames = new Set(Object.keys(forms))
  for (const key of door.keys) {
    const where = door.typedKeys === undefined || door.typedKeys.has(key) ? 'Typed' : 'state()/NetDefiner'
    if (!declaredNames.has(key)) {
      problems.push(`door form '${key}' (on ${where} in door/index.ts) has no row in tools/forms.mjs`)
    } else if (forms[key].kind !== 'key') {
      problems.push(`form '${key}' is on ${where} in door/index.ts, so its ledger kind must be 'key'`)
    }
  }
  for (const call of door.calls) {
    if (!declaredNames.has(call)) {
      problems.push(`door form '${call}' (on AnswerScope in door/index.ts) has no row in tools/forms.mjs`)
    } else if (forms[call].kind !== 'call') {
      problems.push(`form '${call}' is on AnswerScope in door/index.ts, so its ledger kind must be 'call'`)
    }
  }
  for (const [name, row] of Object.entries(forms)) {
    if (row.kind === 'key' && !door.keys.has(name)) {
      problems.push(`ledger row '${name}' is not declared on Typed in door/index.ts`)
    } else if (row.kind === 'call' && !door.calls.has(name)) {
      problems.push(`ledger row '${name}' is not declared on AnswerScope in door/index.ts`)
    } else if (row.kind !== 'key' && row.kind !== 'call') {
      problems.push(`ledger row '${name}' has unknown kind '${String(row.kind)}'`)
    }
  }

  // 1b. Validate every door scope's members against SCOPE_MEMBERS
  const expectedScopes = scopeMembers ?? (forms === FORMS ? SCOPE_MEMBERS : undefined)
  if (expectedScopes !== undefined) {
    for (const [scopeName, expectedList] of Object.entries(expectedScopes)) {
      const actual = door.scopes?.[scopeName]
      if (actual === undefined) {
        problems.push(`ledger scope '${scopeName}' is not declared in door/index.ts`)
        continue
      }
      const expectedSet = new Set(expectedList)
      for (const member of actual) {
        if (!expectedSet.has(member)) {
          problems.push(`door scope '${scopeName}' in door/index.ts has unledgered member '${member}'`)
        }
      }
      for (const member of expectedSet) {
        if (!actual.has(member)) {
          problems.push(`ledger scope '${scopeName}' lists '${member}', which is absent from door/index.ts`)
        }
      }
    }
  }

  // 1c. Validate entry options inside every existing form
  for (const [name, row] of Object.entries(forms)) {
    if (row.options === undefined && forms !== FORMS) continue
    const expectedOpts = new Set(row.options ?? [])
    const actualOpts = door.entryOptions?.get(name) ?? new Set()
    for (const opt of actualOpts) {
      if (!expectedOpts.has(opt)) {
        problems.push(`form '${name}' in door/index.ts accepts unledgered entry option '${opt}'`)
      }
    }
    for (const opt of expectedOpts) {
      if (!actualOpts.has(opt)) {
        problems.push(`form '${name}' ledger option '${opt}' is not accepted in door/index.ts`)
      }
    }
  }

  // 2. Validate row meanings, RFC §6.6 grid cells, forbidden cells, cell-mate differentiation, and graph/ cost
  const seenMeanings = new Map()
  const byCell = new Map()
  const graphKeys = graphTableKeys(root)
  for (const [name, row] of Object.entries(forms)) {
    if (typeof row.is !== 'string' || row.is.trim() === '') {
      problems.push(`form '${name}': missing meaning ('is')`)
    } else {
      const normalized = row.is.trim().toLowerCase()
      const prior = seenMeanings.get(normalized)
      if (prior !== undefined) {
        problems.push(`form '${name}' has the same meaning as '${prior}'`)
      } else {
        seenMeanings.set(normalized, name)
      }
    }

    if (
      row.graph === undefined ||
      typeof row.graph.reads !== 'boolean' ||
      typeof row.graph.note !== 'string' ||
      row.graph.note.trim() === ''
    ) {
      problems.push(`form '${name}': must declare graph: { reads: boolean, note: string }`)
    } else if (graphKeys !== undefined && row.kind === 'key') {
      const inGraph = graphKeys.has(name)
      if (row.graph.reads && !inGraph) {
        problems.push(
          `form '${name}': ledger says graph/ reads it, but graph/tables.ts STATE_KEYS does not list '${name}'`,
        )
      } else if (!row.graph.reads && inGraph) {
        problems.push(
          `form '${name}': ledger says graph/ does not read it, but graph/tables.ts STATE_KEYS lists '${name}'`,
        )
      }
    }

    if (row.cell !== null) {
      if (row.cell === undefined || typeof row.cell !== 'object') {
        problems.push(`form '${name}': cell must be null or one or more { exists, owes } grid entries`)
      } else {
        const cells = cellsOf(row.cell)
        if (cells.length === 0) {
          problems.push(`form '${name}': cell must be null or one or more { exists, owes } grid entries`)
        }
        for (const cell of cells) {
          if (cell === null || typeof cell !== 'object') {
            problems.push(`form '${name}': cell entry must be an { exists, owes } object`)
            continue
          }
          if (!GRID.exists.includes(cell.exists)) {
            problems.push(`form '${name}': unknown grid row '${String(cell.exists)}'`)
          }
          if (!GRID.owes.includes(cell.owes)) {
            problems.push(`form '${name}': unknown grid column '${String(cell.owes)}'`)
          }
          const key = `${String(cell.exists)} | ${String(cell.owes)}`
          const forbidden = FORBIDDEN_CELLS.get(key)
          if (forbidden !== undefined) {
            problems.push(`form '${name}': ${forbidden}`)
          }
          if (!byCell.has(key)) byCell.set(key, [])
          byCell.get(key).push(name)
        }
      }
    }
  }

  for (const [cellKey, members] of byCell) {
    if (members.length < 2) continue
    for (const member of members) {
      const differs = forms[member].differs
      for (const other of members) {
        if (other === member) continue
        if (typeof differs?.[other] !== 'string' || differs[other].trim() === '') {
          problems.push(
            `forms '${member}' and '${other}' share grid cell (${cellKey}) without '${member}' stating how it differs from '${other}'`,
          )
        }
      }
    }
  }

  // 3. AST-count reachable declarations in wired exemplars and verify each row's named running case
  const decls = exemplarDeclarations(root, forms)
  if (decls.error !== undefined) {
    problems.push(decls.error)
    return problems
  }
  const wiredSet = new Set(decls.files)
  for (const [name, row] of Object.entries(forms)) {
    const hits = decls.hits[name] ?? []
    if (typeof row.exemplar !== 'string' || !wiredSet.has(row.exemplar)) {
      problems.push(`form '${name}': named exemplar '${String(row.exemplar)}' is not wired in exemplars/index.ts`)
      continue
    }
    if (forms === FORMS || row.case !== undefined) {
      if (typeof row.case !== 'string' || row.case.trim() === '') {
        problems.push(`form '${name}': missing running case ('case')`)
      } else if (!decls.entries.some((e) => e.file === row.exemplar && e.name === row.case)) {
        problems.push(
          `form '${name}': named case '${row.case}' does not match any wired entry for '${row.exemplar}' in exemplars/index.ts`,
        )
      } else {
        const fromCase = decls.caseHits?.get(row.case)?.[name] ?? []
        if (!fromCase.some((hit) => hit.startsWith(`${row.exemplar}:`))) {
          problems.push(
            `form '${name}': named case '${row.case}' does not reach a declaration of '${name}' in '${row.exemplar}'`,
          )
        }
      }
    }
    if (hits.length === 0) {
      problems.push(`form '${name}': no wired exemplar declares it`)
    } else if (!hits.some((hit) => hit.startsWith(`${row.exemplar}:`))) {
      problems.push(
        `form '${name}': named exemplar '${row.exemplar}' does not declare it (declared in: ${hits.join(', ')})`,
      )
    }
  }

  return problems
}
