// The ledger of forms: every form the door accepts, its cell in the grid of RFC §6.6 (when it exists, what it owes),
// how it differs from any other form in the same cell, whether `graph/` reads it, and the exemplar that declares it.
// The TypeScript checker resolves the types exposed by `door/index.ts`, including conditional forms.
// The ledger counts non-empty declarations in wired `exemplars/*.ts` by syntax tree (never by word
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
  WorkGiven: ['signal', 'ask', 'defer', 'defect', 'progress', 'use'],
  BorrowScope: ['signal'],
  HoldScope: ['signal', 'report'],
  AcquireScope: ['signal', 'report', 'retiring'],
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
    is: 'Acquires a resource, updates or replaces it when selected arguments change, and releases it on exit',
    exemplar: 'open-files.ts',
    case: 'a watcher held for as long as its state runs, reporting what changes',
    options: ['from', 'args', 'acquire', 'update', 'release', 'acquired', 'failed'],
    cell: { exists: 'while active', owes: 'hold: acquire and release' },
    graph: { reads: true, note: 'reads from, walks acquired/failed steps and report calls from acquire and update' },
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

/** Whether a checked TypeScript type consists solely of `undefined` and/or `Refused<...>`. */
const isNonFormCheckedType = (type) => {
  if (type.isUnion()) return type.types.every(isNonFormCheckedType)
  if ((type.flags & ts.TypeFlags.Undefined) !== 0) return true
  if (type.symbol?.name === 'Refused' || type.aliasSymbol?.name === 'Refused') return true
  return false
}

// A conditional definition can reveal a new property. A conditional property
// value, however, may resolve only to Refused. Count it when a probe exposes
// a usable value, without treating the constraint as a possible argument.
const hasFormValue = (type, observed) => {
  if (type.isUnion()) return type.types.some((t) => hasFormValue(t, observed))
  if (type.flags & ts.TypeFlags.Conditional) observed.add(type.root.node)
  return (
    !isNonFormCheckedType(type) &&
    !(type.flags & (ts.TypeFlags.Conditional | ts.TypeFlags.IndexedAccess | ts.TypeFlags.Never))
  )
}

const isSymbolPropName = (name) => name.startsWith('__@')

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

/** The checker gives us the arity of imported, inferred and overloaded builders. */
const arity = (type) => Math.max(0, ...type.getCallSignatures().map((s) => s.getTypeParameters()?.length ?? 0))

// A type such as S extends { optionalFeature: true } ? ... : {} hides its true arm from
// the standard examples. Use these guards as additional inputs to the compiler. The
// checker still decides which keys survive conditional types, Omit, remapping, etc.
const samples = (program, typed) => {
  const checker = program.getTypeChecker()
  const cases = new Set()
  // For a conditional lookup T[K extends keyof T ? K : never], also
  // exercise the lookup with the actual names the compiler found on T.
  const indexed = new Set()
  // A closed guard is already a useful input, including literal unions,
  // intersections and nested records. A reference, infer or typeof may
  // depend on a name in another scope. Let the checker resolve those below.
  const needsScope = (node) =>
    ts.isTypeReferenceNode(node) ||
    ts.isInferTypeNode(node) ||
    ts.isTypeQueryNode(node) ||
    ts.isImportTypeNode(node) ||
    ts.isComputedPropertyName(node) ||
    ts.forEachChild(node, needsScope)

  const printer = ts.createPrinter()
  const printClosed = (node, type) => {
    const flags = ts.NodeBuilderFlags.NoTruncation | ts.NodeBuilderFlags.InTypeAlias
    const expanded = checker.typeToTypeNode(type, undefined, flags)
    if (expanded && !needsScope(expanded))
      return printer.printNode(ts.EmitHint.Unspecified, expanded, node.getSourceFile())
  }
  const closedGuard = (node, guard) => {
    if (!needsScope(node)) return node.getText()
    const symbol = guard.aliasSymbol ?? guard.getSymbol()
    if (!symbol?.declarations?.some((d) => !program.isSourceFileDefaultLibrary(d.getSourceFile()))) return
    return printClosed(node, guard)
  }
  const sampleGuard = (target) => {
    const guard = checker.getTypeFromTypeNode(target)
    const branches = guard.isUnion() ? guard.types : [guard]
    if (branches.every((t) => t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) {
      const closed = closedGuard(target, guard)
      if (closed) {
        cases.add('(' + closed + ')')
        return
      }
    }
    // For an open guard, ask for fields and their constraints in scope.
    for (const branch of branches) {
      const fields = []
      for (const prop of branch.getProperties()) {
        if (isSymbolPropName(prop.name) || prop.flags & ts.SymbolFlags.Optional) continue
        if (
          !prop.declarations?.some(
            (d) => ts.isPropertySignature(d) && !program.isSourceFileDefaultLibrary(d.getSourceFile()),
          )
        )
          continue
        const type = checker.getTypeOfSymbol(prop)
        const t = type.isTypeParameter() ? type.getConstraint() : type
        const sample =
          t && t.flags & (ts.TypeFlags.Literal | ts.TypeFlags.String | ts.TypeFlags.Number | ts.TypeFlags.Boolean)
            ? checker.typeToString(t)
            : 'unknown'
        fields.push(`${JSON.stringify(prop.name)}: ${sample}`)
      }
      if (fields.length) cases.add(`{ ${fields.join('; ')} }`)
    }
  }
  // Keep the three inputs separate. Adding an event's fields to the *shape*
  // cannot reveal a property conditional on the event or an ask.
  const events = new Set()
  const asks = new Set()
  const skipped = []
  // Only combine event and ask samples belonging to the same conditional.
  const guards = new Map()
  const pair = (node, name, sample) => {
    let root = node
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (ts.isConditionalTypeNode(parent)) root = parent
    }
    if (!guards.has(root)) guards.set(root, { events: new Set(), asks: new Set() })
    guards.get(root)[name].add(sample)
  }
  let builders = false
  const params = typed.typeParameters?.map((p) => checker.getTypeAtLocation(p)) ?? []
  const input = (node) => {
    if (!ts.isTypeReferenceNode(node)) return
    const type = checker.getTypeFromTypeNode(node)
    if (!type.isTypeParameter()) return
    const constraint = type.getConstraint()
    // A helper may rename the parameter while keeping its constraint.
    const matches = (i) => {
      if (type === params[i]) return true
      const expected = params[i]?.getConstraint()
      return (
        constraint &&
        expected &&
        (constraint === expected ||
          (constraint.flags & ts.TypeFlags.Object &&
            checker.isTypeAssignableTo(constraint, expected) &&
            checker.isTypeAssignableTo(expected, constraint)))
      )
    }
    if (matches(3) || matches(5)) return 'event'
    if (matches(4)) return 'asks'
    if (type === params[0] || type === params[2]) return 'shape'
  }
  const askMap = (target, type) => {
    const index = type.getStringIndexType()
    const fields = new Map(type.getProperties().map((prop) => [prop.name, checker.getTypeOfSymbol(prop)]))
    if (index && !fields.size) fields.set('Q', index)
    const entries = []
    for (const [name, value] of fields) {
      const item = printClosed(target, value)
      const extra = index && index !== value ? printClosed(target, index) : 'unknown'
      if (!item || !extra) return false
      entries.push(JSON.stringify(name) + ': { answer: unknown } & (' + item + ') & (' + extra + ')')
    }
    return '{' + entries.join('; ') + '}'
  }
  const sampleInput = (node) => {
    const { checkType: check, extendsType: target } = node
    const event = (text) => {
      events.add(text)
      pair(node, 'events', text)
    }
    const ask = (text) => {
      asks.add(text)
      pair(node, 'asks', text)
    }
    // Both 'SAVE' extends E['type'] and E['type'] extends 'SAVE'.
    for (const [access, value] of [
      [target, check],
      [check, target],
    ]) {
      if (!ts.isIndexedAccessTypeNode(access) || input(access.objectType) !== 'event') continue
      if (checker.getTypeFromTypeNode(access.indexType).value !== 'type') continue
      const type = checker.getTypeFromTypeNode(value)
      if (!(type.flags & ts.TypeFlags.StringLiteral)) break
      event('{type:' + JSON.stringify(type.value) + '}')
      return true
    }
    if (ts.isTypeOperatorNode(target) && target.operator === ts.SyntaxKind.KeyOfKeyword) {
      const key = checker.getTypeFromTypeNode(check)
      const source = input(target.type)
      if (source && key.flags & ts.TypeFlags.StringLiteral) {
        const name = JSON.stringify(key.value)
        if (source === 'event' && key.value !== 'type') event('{ type: string; ' + name + ': string }')
        if (source === 'asks') ask('{' + name + ': {answer: number}}')
        if (source === 'shape') cases.add('{' + name + ': unknown}')
        return true
      }
    }
    if (
      ts.isTypeOperatorNode(check) &&
      check.operator === ts.SyntaxKind.KeyOfKeyword &&
      input(check.type) === 'asks' &&
      target.kind === ts.SyntaxKind.NeverKeyword
    )
      return true // empty map
    const source = input(check)
    if (source === 'event' || source === 'asks') {
      const guard = checker.getTypeFromTypeNode(target)
      if (guard.flags & ts.TypeFlags.Primitive) return true
      if (source === 'asks') {
        const map = askMap(target, guard)
        if (!map) return false
        ask(map)
        return true
      }
      // A conflicting discriminator would make type: never, which is
      // assignable to every tag and would admit impossible branches.
      const tag = guard.getProperty('type')
      if (tag) {
        const type = checker.getNonNullableType(checker.getTypeOfSymbol(tag))
        const string = checker.getStringType()
        if (!checker.isTypeAssignableTo(type, string) && !checker.isTypeAssignableTo(string, type)) return true
      }
      const text = closedGuard(target, guard)
      if (!text) return false
      event('{ type: string } & (' + text + ')')
      return true
    }
  }
  const visit = (node) => {
    if (ts.isIndexedAccessTypeNode(node) && ts.isConditionalTypeNode(node.indexType)) {
      const target = checker.getTypeFromTypeNode(node.objectType)
      for (const prop of target.getProperties()) if (!isSymbolPropName(prop.name)) indexed.add(prop.name)
    }
    if (ts.isConditionalTypeNode(node)) {
      if (sampleInput(node)) {
        // A guard declared on Typed is shared by all its builders. A
        // separate builder or helper can introduce keys of its own.
        if (!ts.findAncestor(node, (n) => n === typed)) builders = true
      } else {
        const usesInput = (n) => ['event', 'asks'].includes(input(n)) || ts.forEachChild(n, usesInput)
        if (usesInput(node.checkType) || usesInput(node.extendsType)) skipped.push(node)
      }
    }
    if (
      ts.isConditionalTypeNode(node) &&
      ts.isTypeReferenceNode(node.checkType) &&
      !['event', 'asks'].includes(input(node.checkType))
    ) {
      const target = node.extendsType
      if (
        ts.isTypeLiteralNode(target) ||
        ts.isTypeReferenceNode(target) ||
        ts.isIntersectionTypeNode(target) ||
        ts.isUnionTypeNode(target)
      )
        sampleGuard(target)
      if (
        ts.isLiteralTypeNode(target) &&
        ts.isStringLiteral(target.literal) &&
        ts.findAncestor(node, ts.isMappedTypeNode)
      ) {
        cases.add(`{ ${JSON.stringify(target.literal.text)}: true }`)
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const file of program.getSourceFiles()) if (!file.isDeclarationFile) visit(file)
  if (indexed.size) cases.add('{' + [...indexed].map((n) => JSON.stringify(n) + ': unknown').join('; ') + '}')
  return { features: cases, events, asks, skipped, builders, guards }
}

const buildProbe = (program, source, decls) => {
  const checker = program.getTypeChecker()
  const module = checker.getSymbolAtLocation(source)
  const symbols = new Map((module ? checker.getExportsOfModule(module) : []).map((s) => [s.name, s]))
  const value = (name) => checker.getTypeOfSymbol(symbols.get(name))
  // A satisfies annotation checks a builder but doesn't change its inferred type.
  // Expose both in memory, keeping access to module-local aliases.
  const satisfies = symbols.get('state')?.valueDeclaration?.initializer
  const constraint = satisfies && ts.isSatisfiesExpression(satisfies) && checker.getTypeFromTypeNode(satisfies.type)
  const extraDeclaration =
    constraint && constraint.getCallSignatures().length
      ? 'export declare const __stateConstraint: ' + satisfies.type.getText()
      : ''
  const child = ['State', 'Shape', 'Asks'].every((n) => symbols.has(n))
    ? "Door.State<Door.Shape, { type: 'E' }, Door.Asks>"
    : 'unknown'
  const lines = [
    `
    import * as Door from './door/index.ts'
    type Shape = {
      data: { n: number; ks: readonly string[] }
      given: { label: string }
      reports: { type: 'I' }
      initial: 'a'
      states: { a: {} }
      starts: { k: ${child} }
      calls: { c: { each: number } }
      arms: { t: 'single' }
      loads: { l: 'each' }
      progress: string
    }
    type Asks = { Q: { args: { x: number }; answer: number; progress: string; refuses: string } }
    type Event = { type: 'E' }
    type Internal = { type: 'I' }
    type Net<E,A> = {
      here: { h: { events: E; asks: A } }
      peers: { p: { events: E; asks: A } }
      views: { f: { v: { args: { x: number }; rows: readonly number[] } } }
    }
  `,
  ]
  const typeArgs = (args, count) => (count ? '<' + args.slice(0, count).join(',') + '>' : '')
  const probes = []
  const emit = (kind, expr) => {
    const name = 'Probe' + probes.length
    lines.push(`export type ${name} = ${expr}`)
    probes.push([kind, name])
  }
  // Ask the compiler for actual callable types. Parameters<T> would throw
  // away all but the last overload, including on an intersection of builders.
  const inspect = (shape, extra, event = 'Event', ask = 'Asks', internal = 'Internal') => {
    const net = 'Net<' + event + ',' + ask + '> & ' + extra
    const params = [shape, event, ask, internal]
    const scope = [shape, "''", event, internal]
    const named = (kind, name, args) => {
      if (!decls.has(name)) return
      emit(kind, 'Door.' + name + typeArgs(args, decls.get(name).typeParameters?.length))
    }
    named('typed', 'Typed', [shape, "''", ...params])
    named('Scope', 'Scope', scope)
    named('Keyed', 'Keyed', [...scope, 'string'])
    named('CallScope', 'CallScope', [...scope, "'each'", 'number'])
    named('CallFrom', 'CallFrom', [shape, "''", "'each'", 'number'])
    named('WorkGiven', 'WorkGiven', ['string', net])
    // Work has `use` as something to call only where its state holds something it may borrow
    if (decls.get('WorkGiven')?.typeParameters?.length > 2) {
      const lent = `Door.WorkGiven<string, ${net}, { h: number }>`
      emit('WorkGiven', lent)
      emit('BorrowScope', `Parameters<Parameters<${lent}['use']>[1]>[1]`)
    }
    named('AnswerScope', 'AnswerScope', [...scope, "Asks['Q'] & " + extra, "'Q'"])
    if (symbols.has('state')) emit('builder', 'typeof Door.state' + typeArgs(params, arity(value('state'))))
    if (extraDeclaration) emit('builder', 'typeof Door.__stateConstraint' + typeArgs(params, arity(constraint)))
    named('builder', 'NetDefiner', [net, ...params])
    if (symbols.has('NetStateBuilder')) {
      const state = 'state' + probes.length
      lines.push(`declare const ${state}: Door.NetStateBuilder<${net}>`)
      emit('factory', 'typeof ' + state)
      const decl = decls.get('NetStateBuilderShape') ?? decls.get('NetStateBuilder')
      emit('builder', 'typeof ' + state + typeArgs(params, arity(checker.getTypeAtLocation(decl))))
    }
    if (symbols.has('DefinedNet')) {
      named('net', 'DefinedNet', [net])
      if (symbols.has('NetNamedBuilder')) {
        let builder = `Door.NetNamedBuilder<${net},'h'>`
        if (symbols.has('NetDefineBuilder')) {
          const define = 'define' + probes.length
          lines.push(`declare const ${define}: Door.NetDefineBuilder<${net}>`)
          emit('factory', 'typeof ' + define)
          builder = `ReturnType<typeof ${define}<'h'>>`
        }
        lines.push(`declare const named${probes.length}: ${builder}`)
        const decl = decls.get('NetNamedBuilderShape') ?? decls.get('NetNamedBuilder')
        emit(
          'builder',
          'typeof named' + probes.length + typeArgs([shape, internal], arity(checker.getTypeAtLocation(decl))),
        )
      }
    }
    if (symbols.has('defineNet') && symbols.has('Net'))
      emit('net', 'ReturnType<typeof Door.defineNet' + typeArgs([net], arity(value('defineNet'))) + '>')
  }
  inspect('Shape', '{}')
  inspect('{}', '{}')
  inspect("Pick<Shape, 'data'>", '{}')
  const { features, events, asks, skipped, builders, guards } = samples(program, decls.get('Typed'))
  const count = decls.get('Typed').typeParameters?.length
  const sample = (event, ask) => {
    if (builders) inspect('Shape', '{}', event, ask, event)
    else emit('typed', 'Door.Typed' + typeArgs(['Shape', "''", 'Shape', event, ask, event], count))
  }
  for (const event of events) {
    sample(event, 'Asks')
    if (count >= 5) sample(event, '{}')
  }
  for (const group of guards.values()) {
    for (const event of group.events) for (const ask of group.asks) sample(event, ask)
  }
  // An empty ask map and a named ask omitting a field are different inputs.
  // Include all subsets of the optional fields in the ordinary ask.
  asks.add('{}')
  const subsets = ["'answer'"]
  for (const field of ['args', 'refuses', 'progress']) {
    subsets.push(...subsets.map((fields) => fields + ' | ' + JSON.stringify(field)))
  }
  for (const fields of subsets.slice(0, -1)) asks.add("{Q: Pick<Asks['Q'], " + fields + '>}')
  if (count >= 5) for (const ask of asks) sample('Event', ask)
  for (const extra of features) {
    const name = 'Feature' + probes.length
    lines.push('type ' + name + ' = ' + extra)
    inspect('Shape & ' + name, name)
  }
  // Check guards separately and in combination. Leave inferred fields
  // unconstrained here so generic helpers can inspect their own inputs.
  if (features.size > 1) {
    const all = [...features].join(' & ')
    lines.push('type EveryField = ' + all)
    lines.push('type Features = { [K in keyof EveryField]: unknown extends EveryField[K] ? any : EveryField[K] }')
    inspect('Shape & Features', 'Features')
    // A branded primitive can meet a structural guard, while its intersection
    // with an incompatible literal reduces to never.
    emit(
      'typed',
      'Door.Typed' +
        typeArgs(['Shape & Features & number', "''", 'Shape & Features & number', 'Event', 'Asks', 'Internal'], count),
    )
  }
  return { probes, extraDeclaration, text: lines.join('\n'), skipped }
}

/** Read the surface of the door as the compiler exposes it to a consumer. */
export const doorForms = (root) => inspectDoor(root, []).door

function inspectDoor(root, examples, override) {
  const file = path.resolve(root, 'door', 'index.ts')
  const failure = (error) => ({ door: { error, keys: new Set(), calls: new Set() } })
  if (!fs.existsSync(file)) return failure('door/index.ts not found')
  const host = ts.createCompilerHost(compilerOptions, true)
  if (override) {
    const original = host.readFile
    host.readFile = (name) => (name === override.file ? override.text : original(name))
  }
  const door = ts.createProgram([file], compilerOptions, host)
  const source = door.getSourceFile(file)
  const decls = new Map(
    source.statements
      .filter((n) => ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n))
      .map((n) => [n.name.text, n]),
  )
  for (const name of ['Typed', 'AnswerScope'])
    if (!decls.has(name)) return failure('door/index.ts declares no ' + name + ' type')
  const { probes, extraDeclaration, text, skipped } = buildProbe(door, source, decls)
  const probeFile = path.resolve(root, '__forms_probe__.ts')
  const program = ts.createProgram([probeFile, ...examples], compilerOptions, {
    ...host,
    getSourceFile: (name, version, onError, fresh) =>
      name === probeFile
        ? ts.createSourceFile(name, text, version, true)
        : name === file && extraDeclaration
          ? ts.createSourceFile(name, source.text + '\n' + extraDeclaration, version, true)
          : (door.getSourceFile(name) ?? host.getSourceFile(name, version, onError, fresh)),
  })
  const probe = program.getSourceFile(probeFile)
  const errors = [...program.getSyntacticDiagnostics(probe), ...program.getSemanticDiagnostics(probe)]
  if (errors.length)
    return failure(
      'doorForms probe failed: ' +
        [...new Set(errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' ')))].join('; '),
    )
  const checker = program.getTypeChecker()
  const exports = new Map(checker.getExportsOfModule(checker.getSymbolAtLocation(probe)).map((s) => [s.name, s]))
  const keys = new Set()
  const typedKeys = new Set()
  const scopes = {}
  const entryOptions = new Map()
  const excluded = new Set(STRUCTURAL_KEYS)
  for (const name of REFUSAL_SENTINEL_ALIASES) {
    const node = decls.get(name)?.type
    if (node && ts.isLiteralTypeNode(node) && ts.isStringLiteral(node.literal)) excluded.add(node.literal.text)
  }

  /** Option callback -> [paramIndex, targetScopeName] for every entry-bearing form. */
  const ENTRY_SCOPE_SPECS = {
    answers: [
      ['prepare', 1, 'AnswerScope'],
      ['work', 1, 'WorkGiven'],
      ['done', 1, 'AnswerDoneScope'],
    ],
    holds: [
      ['acquire', 1, 'AcquireScope'],
      ['update', 2, 'HoldScope'],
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

  // Flatten only the exposed union and intersection arms. Looking up a property
  // directly on the merged type loses optional overloads and branch-specific keys.
  const observed = new Set()
  function* parts(type, seen = new Set()) {
    if (seen.has(type)) return
    seen.add(type)
    if (!type || isNonFormCheckedType(type)) return
    if (type.isUnionOrIntersection()) {
      for (const t of type.types) yield* parts(t, seen)
      return
    }
    // An unresolved indexed access can have a much wider constraint than
    // any reachable value. Let the concrete probes resolve its index.
    if (type.flags & ts.TypeFlags.Conditional) observed.add(type.root.node)
    if (type.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Conditional)) {
      yield* parts(checker.getBaseConstraintOfType(type), seen)
      return
    }
    if (type.flags & ts.TypeFlags.Object) yield type
  }
  const typeOf = (s) => checker.getTypeOfSymbol(s)
  function* properties(type) {
    for (const t of parts(type)) for (const p of t.getProperties()) if (!isSymbolPropName(p.name)) yield p
  }
  function* fields(type, name) {
    for (const t of parts(type)) {
      const p = t.getProperty(name)
      if (p) yield typeOf(p)
    }
  }
  function* values(type) {
    for (const p of properties(type)) yield typeOf(p)
    for (const t of parts(type)) for (const index of checker.getIndexInfosOfType(t)) yield index.type
  }
  function* signatures(type) {
    for (const t of parts(type)) yield* t.getCallSignatures()
  }
  // `this` is absent from getParameters(). A rest tuple occupies one symbol
  // but has distinct argument types, including on conditional overloads.
  function* parameter(sig, i) {
    const params = sig.getParameters()
    const rest = params.at(-1)
    if (!rest) return
    if (!rest.valueDeclaration?.dotDotDotToken || i < params.length - 1) {
      if (params[i]) yield typeOf(params[i])
      return
    }
    const index = i - params.length + 1
    for (const tuple of parts(typeOf(rest))) {
      const p = tuple.getProperty(String(index))
      if (p) yield typeOf(p)
      else if (!checker.isTupleType(tuple)) yield tuple.getNumberIndexType()
    }
  }
  const addKeys = (type, to) => {
    if (!to) return
    for (const p of properties(type)) if (!isNonFormCheckedType(typeOf(p))) to.add(p.name)
  }
  const scope = (type, i, to) => {
    if (!to) return
    for (const sig of signatures(type)) for (const param of parameter(sig, i)) addKeys(param, to)
  }
  const entry = (form, sub, type, to) => {
    addKeys(type, to)
    if (form === 'holds') scope(type, 1, (scopes.HoldScope ??= new Set()))
    if (form === 'arms')
      for (const cb of fields(type, 'expired')) scope(cb, 0, sub === 'each' ? scopes.Keyed : scopes.Scope)
    for (const [name, i, target] of ENTRY_SCOPE_SPECS[form] ?? []) {
      for (const cb of fields(type, name)) scope(cb, i, (scopes[target] ??= new Set()))
    }
  }
  const inspectBuilder = (form, sub, sig, to) => {
    const params = sig.getParameters()
    const ask =
      (form === 'calls' || form === 'loads') &&
      params.length >= 3 &&
      checker.isTypeAssignableTo(typeOf(params[1]), checker.getStringType())
    if (form === 'calls' && params.length >= 3) for (const p of parameter(sig, 0)) scope(p, 0, scopes.CallFrom)
    for (let i = ask ? 2 : 0; i < params.length; i++) for (const p of parameter(sig, i)) entry(form, sub, p, to)
  }
  const inspectForm = (form, type) => {
    if (form === 'on' || form === 'internal') {
      for (const handler of values(type)) scope(handler, 1, scopes.Scope)
      return
    }
    if (form === 'entered' || form === 'exit') return scope(type, 0, scopes.Scope)
    if (!Object.hasOwn(ENTRY_SCOPE_SPECS, form) && form !== 'arms' && form !== 'starts') return
    if (!entryOptions.has(form)) entryOptions.set(form, new Set())
    const to = entryOptions.get(form)
    const direct = (t) => {
      if (form === 'run' || form === 'write') return entry(form, undefined, t, to)
      for (const v of values(t)) {
        entry(form, undefined, v, to)
        if (form === 'answers') scope(v, 1, scopes.AnswerScope)
      }
    }
    direct(type)
    for (const outer of signatures(type)) {
      direct(outer.getReturnType())
      const declaration = outer.getParameters()[0]?.valueDeclaration?.type
      const index =
        declaration && ts.isIndexedAccessTypeNode(declaration)
          ? checker.getTypeFromTypeNode(declaration.indexType)
          : undefined
      for (const builder of parameter(outer, 0)) {
        for (const sig of signatures(builder)) inspectBuilder(form, index?.value, sig, to)
        for (const p of properties(builder))
          for (const sig of signatures(typeOf(p))) inspectBuilder(form, p.name, sig, to)
      }
    }
  }
  const visited = new Set()
  const inspectDef = (type, typed = false) => {
    for (const t of parts(type)) {
      if (visited.has(t)) continue
      visited.add(t)
      for (const prop of properties(t)) {
        const form = prop.name
        const value = typeOf(prop)
        if (form === 'states') {
          for (const child of values(value)) inspectDef(child, typed)
        }
        if (excluded.has(form) || !hasFormValue(value, observed)) continue
        keys.add(form)
        if (typed) typedKeys.add(form)
        inspectForm(form, value)
      }
    }
  }
  const builders = new Set()
  const factories = new Map()
  const specialized = (type) =>
    type.aliasTypeArguments?.length === 1 && factories.get(type.aliasSymbol)?.has(type.aliasTypeArguments[0])
  const inspectFactory = (type) => {
    for (const sig of signatures(type)) {
      if (builders.has(sig)) continue
      builders.add(sig)
      const result = sig.getReturnType()
      if (!signatures(result).next().done) inspectFactory(result)
      else for (const def of parameter(sig, 0)) inspectDef(def)
    }
  }
  const resolved = probes.map(([kind, name]) => [kind, checker.getDeclaredTypeOfSymbol(exports.get(name))])
  for (const [kind, t] of resolved) {
    // Skip generic net methods only if we already probed this same factory
    // alias for this exact net. Different type arguments may change its keys.
    if (kind === 'factory') {
      if (!t.aliasSymbol || t.aliasTypeArguments?.length !== 1) continue
      if (!factories.has(t.aliasSymbol)) factories.set(t.aliasSymbol, new Set())
      factories.get(t.aliasSymbol).add(t.aliasTypeArguments[0])
    } else if (!['typed', 'builder', 'net'].includes(kind)) addKeys(t, (scopes[kind] ??= new Set()))
  }
  // Preserve conditional arms before a concrete shape rules them out. The
  // specialized probes below also resolve mapped keys and overloads.
  const doorModule = checker.getSymbolAtLocation(program.getSourceFile(file))
  const typed = checker.getExportsOfModule(doorModule).find((s) => s.name === 'Typed')
  inspectDef(checker.getDeclaredTypeOfSymbol(typed), true)
  for (const [kind, t] of resolved) if (kind === 'typed') inspectDef(t, true)
  for (const [kind, t] of resolved) if (kind === 'builder') inspectFactory(t)
  for (const [kind, t] of resolved) {
    if (kind !== 'net') continue
    for (const member of properties(t)) {
      if (member.name === 'peers' || member.name === 'resolve') continue
      const method = typeOf(member)
      if (!specialized(method)) inspectFactory(method)
    }
  }
  const calls = new Set(
    [...scopes.AnswerScope].filter((name) => !scopes.Scope?.has(name) && !ANSWER_SCOPE_HELPERS.has(name)),
  )
  if (!override) {
    const problems = []
    for (const guard of skipped) {
      // Inspect public declarations even when specialization already
      // erased the condition. Internal helpers matter only where their
      // conditional type reaches a declaration the ledger inspects.
      const exported = ts.findAncestor(
        guard,
        (n) => ts.isStatement(n) && ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export,
      )
      if (!observed.has(guard) && !exported) continue
      const result = unresolved(root, guard)
      if (result) problems.push(result)
    }
    if (problems.length) return failure(problems.join('\n'))
  }
  return { door: { keys, typedKeys, calls, scopes, entryOptions }, program }
}

// Only for guards without a sample: ask the compiler whether choosing
// either branch could change the ledger. The substituted types are never
// evidence of a real form. Each check is isolated in its own in-memory door.
function unresolved(root, guard) {
  const file = guard.getSourceFile()
  const condition = guard.checkType.getText() + ' extends ' + guard.extendsType.getText()
  const label = 'doorForms cannot sample ' + condition
  const surface = (test) => {
    const text = file.text.slice(0, guard.checkType.getStart()) + test + file.text.slice(guard.extendsType.end)
    const { door } = inspectDoor(root, [], { file: file.fileName, text })
    if (door.error) return
    const names = new Set(door.keys)
    for (const name of door.calls) names.add('AnswerScope.' + name)
    for (const [name, members] of [...Object.entries(door.scopes), ...door.entryOptions])
      for (const member of members) names.add(name + '.' + member)
    return names
  }
  const yes = surface('never extends ' + guard.extendsType.getText())
  const no = surface('unknown extends ((' + guard.extendsType.getText() + ') & never)')
  if (!yes || !no) return label
  const diff = yes.symmetricDifference(no)
  if (diff.size) return label + ' which can change ' + [...diff].join(', ')
  console.warn(label + ' (skipped, same ledger in both branches)')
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
  const files = [path.resolve(root, 'door', 'index.ts'), ...exampleFiles(root, wired)]
  return countDeclarations(root, forms, wired, ts.createProgram(files, compilerOptions))
}

const exampleFiles = (root, wired) =>
  wired.error === undefined ? ['index.ts', ...wired.files].map((file) => path.resolve(root, 'exemplars', file)) : []

function countDeclarations(root, forms, wired, program) {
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
  const checker = program.getTypeChecker()

  // Identify canonical door state-builder call signature declarations in door/index.ts
  const doorSource = program.getSourceFile(doorFileAbs)
  const doorBuilderDecls = new Set()
  if (doorSource !== undefined) {
    for (const stmt of doorSource.statements) {
      if (
        ts.isInterfaceDeclaration(stmt) &&
        (stmt.name.text === 'NetDefinerShape' || stmt.name.text === 'NetDefiner')
      ) {
        for (const member of stmt.members) if (ts.isCallSignatureDeclaration(member)) doorBuilderDecls.add(member)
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
    // An explicitly exported builder can have its canonical signature in a different source file.
    if (doorBuilderDecls.has(decl)) return true
    return path.resolve(decl.getSourceFile().fileName) === doorFileAbs && returnsDoorState(sig)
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
  const wired = wiredExemplars(root)
  const { door, program } = inspectDoor(root, exampleFiles(root, wired))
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
  const decls = countDeclarations(root, forms, wired, program)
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
