// State discovery, declaration scanning, reachability, and dead-state causes for `@apackdev/state/graph`.
import { resolve } from 'node:path'
import type * as TS from 'typescript'
import type { GraphEdge, GraphFinding, GraphOptions, StateGraph } from './index.ts'
import { leadingSuppressDirective } from './directives.ts'
import { askedFrom, askingOf, circlesOf, type CircleFinding } from './circle.ts'
import { readInitialWritten, readValueNames, readWritten, type ReadInitialHost } from './declared.ts'
import { endsOf, isUnreached, neverReturns } from './flow.ts'
import {
  createSpreadCache,
  findFlattenedOption,
  flattenObjectLiteral,
  literalForSpreadKeys,
  literalOf,
  madeByHelper,
  type TableFn,
  resolveStaticFrom,
  typesAsHeld,
  untrustedBuilderOf,
  unwrapTransparentOrFreeze,
  type FlattenedEntry,
  type SpreadCache,
  type TableKind,
} from './literal.ts'
import { STATE_KEYS, type StateKey } from './tables.ts'
import { graphText, type PlacedEntry } from './text.ts'
import {
  constOf,
  enclosingFunction,
  hasStaticTarget,
  isChildCall,
  isDeclName,
  isInlineFn,
  isNonComputedProtoProp,
  isObjectFreeze,
  isPureTypeNode,
  isScopeReceiver,
  inLibrary,
  isStateBuilderCall,
  stateTypeOf,
  joinPath,
  literalsOf,
  memberOf,
  members,
  namedFunction,
  peersOf,
  nodeText,
  propName,
  real,
  shown,
  symbolOfExpr,
  typeOf,
  unwrap,
  unwrapAssertions,
  unwrapConst,
  unwrapParens,
  where,
  type GraphEnv,
} from './types.ts'
import { createNudgeCollector } from './nudges.ts'

const VERBS = new Set(['tell', 'ask', 'call', 'cancel', 'arm', 'disarm', 'reload'])
const EXTRA_EDGE_VERBS = new Set(['raise', 'report'])
/** What an answer's scope answers with another's answer by: an ask of the same name, which its work makes. */
const FORWARD = new Set(['forward'])
/** What the package marks an answer with that a `prepare` may give instead of what it hands its work. */
const ANSWERS_ITSELF = ['__@REFUSAL@', '__@ANSWERED@', '__@FORWARDED@'] as const
/**
 * Where what runs as a state is left is written: the state's own site, and what it does there is the site's, but for
 * what leaving the state takes back. Setting a timer there is refused and arms nothing, and a call that the state, or
 * one inside it, declares is never launched (`step.withdraws-what-it-ends`), so neither is made, read or not; a call
 * a state around it declares is made by where the moves out of the state go (`settleBegun`), and a call that could not
 * be read may still be one a state around declares, and that is said of the site itself.
 */
const leaving = (at: Site): Site =>
  Object.create(at, {
    leaves: { value: at.state },
    anywhere: {
      get: () => at.anywhere,
      set: (value: boolean) => {
        at.anywhere = value
      },
    },
    callsAround: {
      get: () => at.callsAround,
      set: (value: boolean) => {
        at.callsAround = value
      },
    },
    armsAround: { get: () => false, set: () => {} },
    armsWithin: { get: () => false, set: () => {} },
    callsWithin: { get: () => false, set: () => {} },
  }) as Site
/** How many states deep a definition is read: one whose type never comes to an end is read this far. */
const DEEPEST = 64
/** A handler written so that where it goes is not read. */
const UNREAD = Symbol('unread')

type Keys = typeof STATE_KEYS
/** The tables of declarations a state's builder returns, an entry for each name. */
type BuiltKind = {
  [K in keyof Keys]: Keys[K] extends { readonly holds: 'entries'; readonly built: true } ? K : never
}[keyof Keys]
/** The state's own work, one to a state, which what its key is handed makes. */
type OwnKind = { [K in keyof Keys]: Keys[K] extends { readonly holds: 'entry' } ? K : never }[keyof Keys]
const DOOR_KEYS = Object.keys(STATE_KEYS) as Array<keyof Keys>
const BUILT_KINDS = DOOR_KEYS.filter((key): key is BuiltKind => {
  const read: StateKey = STATE_KEYS[key]
  return read.holds === 'entries' && read.built === true
})
const isBuiltKind = (name: string): name is BuiltKind => (BUILT_KINDS as readonly string[]).includes(name)
const OWN_KINDS = DOOR_KEYS.filter((key): key is OwnKind => STATE_KEYS[key].holds === 'entry')
/** What each table of declarations made by a builder hears with: the option, and where its scope is given. */
const HEARS = Object.fromEntries(
  [...BUILT_KINDS, ...OWN_KINDS].map((kind) => [kind, STATE_KEYS[kind].options.steps]),
) as Readonly<Record<OwnKind | BuiltKind, Readonly<Record<string, number>>>>

interface TimerEntry {
  readonly key: string
  readonly name: string
  readonly within: string
}

// What can happen is one graph. A state that can be the case lets the handlers written in it run; a handler that
// can run can enter the states it moves to, arm the timers it arms and call the calls it calls; a timer that can be
// armed lets its `expired` run, and a call that can be called its `args`, `progress` and `done`. A `Site` is where
// handlers are written that can run on the same condition, with all they can do. What could not be read is what it
// may do, not a fact about the whole definition: `anywhere` is a move to a state that is not known, `armsAround` an
// `arm` that is not known (it reaches the timers its own state and the states around it declare), and `armsWithin`
// one written in a state inside this one; `callsAround` and `callsWithin` are the same of a `call`.
interface Site {
  /** The state it is written in. */
  readonly state: string
  /** The timer whose `expired` it is: it runs once that is armed, and not otherwise. */
  readonly timer?: string
  /** The call whose `args`, `progress` and `done` it is: they run once it is called, and not otherwise. */
  readonly call?: string
  /** The timers one of whose `expired` it is, where which is not known: it runs once any of them is armed. */
  readonly anyOf?: readonly string[]
  /** Where it runs as a state is left, that state (`leaving`). */
  readonly leaves?: string
  readonly moves: Set<string>
  readonly arms: Set<string>
  readonly calls: Set<string>
  anywhere: boolean
  /** Unreadable sources at this site that may move to any state. */
  readonly anywhereBy: Set<string>
  armsAround: boolean
  armsWithin: boolean
  callsAround: boolean
  callsWithin: boolean
}

const timerKey = (within: string, name: string): string => `${within}\n${name}`
/** The state a timer's or a call's key says declares it. */
const withinOf = (key: string): string => key.slice(0, key.indexOf('\n'))
/** Whether `outer` is `inner` or a state around it. The state everything is in is around every state. */
const around = (outer: string, inner: string): boolean => !outer || inner === outer || inner.startsWith(`${outer}.`)
const stateId = (path: string): string => `state\n${path}`
const timerId = (key: string): string => `timer\n${key}`
const callId = (key: string): string => `call\n${key}`
const isStateId = (id: string): boolean => id.startsWith('state\n')
const isCallId = (id: string): boolean => id.startsWith('call\n')

const computeReachability = (
  declared: readonly string[],
  declaredTimers: readonly TimerEntry[],
  declaredCalls: readonly TimerEntry[],
  initialOf: ReadonlyMap<string, readonly string[] | 'any'>,
  sites: ReadonlyMap<string, Site>,
  followAnywhere = true,
): { liveStates: Set<string>; liveTimers: Set<string>; liveCalls: Set<string>; ran: Set<Site> } => {
  // The least set closed under what can happen, from the state everything is in and what it starts at. A state is
  // live when it can be the case, a timer when it can be armed, and a call when it can be called.
  const liveStates = new Set<string>()
  const liveTimers = new Set<string>()
  const liveCalls = new Set<string>()
  /** The states entered themselves, whose `initial` has been followed. One live only as a state around another is not among them. */
  const begun = new Set<string>()
  /**
   * Entering a state is entering each state around it, and then what it starts at, and what that starts at. A state
   * around the one entered is not entered at what it starts at.
   */
  const enter = (target: string): void => {
    for (let cut = target.indexOf('.'); cut > 0; cut = target.indexOf('.', cut + 1))
      liveStates.add(target.slice(0, cut))
    const next = [target]
    while (next.length) {
      const at = next.pop()!
      liveStates.add(at)
      if (begun.has(at)) continue
      begun.add(at)
      const initial = initialOf.get(at)
      if (initial === 'any')
        next.push(
          ...declared.filter(
            (name) => name.startsWith(at ? `${at}.` : '') && !name.slice(at ? at.length + 1 : 0).includes('.'),
          ),
        )
      else for (const name of initial ?? []) next.push(joinPath(at, name))
    }
  }
  const canRun = (at: Site): boolean =>
    at.timer !== undefined
      ? liveTimers.has(at.timer)
      : at.call !== undefined
        ? liveCalls.has(at.call)
        : at.anyOf
          ? at.anyOf.some((key) => liveTimers.has(key))
          : liveStates.has(at.state)
  const ran = new Set<Site>()
  enter('')
  for (let more = true; more;) {
    more = false
    for (const at of sites.values()) {
      if (ran.has(at) || !canRun(at)) continue
      ran.add(at)
      more = true
      for (const target of at.anywhere && followAnywhere ? declared : at.moves) enter(target)
      for (const key of at.arms) liveTimers.add(key)
      for (const timer of declaredTimers) {
        if ((at.armsAround && around(timer.within, at.state)) || (at.armsWithin && around(at.state, timer.within)))
          liveTimers.add(timer.key)
      }
      for (const key of at.calls) liveCalls.add(key)
      for (const call of declaredCalls) {
        if ((at.callsAround && around(call.within, at.state)) || (at.callsWithin && around(at.state, call.within)))
          liveCalls.add(call.key)
      }
    }
  }
  return { liveStates, liveTimers, liveCalls, ran }
}

const computeDeadCauses = (
  declared: readonly string[],
  declaredTimers: readonly TimerEntry[],
  declaredCalls: readonly TimerEntry[],
  byTimerKey: ReadonlyMap<string, TimerEntry>,
  byCallKey: ReadonlyMap<string, TimerEntry>,
  liveStates: ReadonlySet<string>,
  liveTimers: ReadonlySet<string>,
  liveCalls: ReadonlySet<string>,
  sites: ReadonlyMap<string, Site>,
  stateNodes: ReadonlyMap<string, TS.Node>,
  timerNodes: ReadonlyMap<string, TS.Node>,
  callNodes: ReadonlyMap<string, TS.Node>,
): Array<{ readonly message: string; readonly node: TS.Node | undefined }> => {
  // What is dead is said by its cause. One dead thing leads to another where it is read to: a state to the states
  // inside it and the timers and calls it declares, a handler's state to what the handler enters, arms and calls, a
  // timer to what its `expired` does, and a call to what its `args`, `progress` and `done` do. What may be, unread,
  // leads nowhere here: it is not known to. A cause is a dead thing nothing dead leads to but what it leads to itself,
  // and the first of those declared speaks for them.
  const dead = [
    ...declared.filter((name) => !liveStates.has(name)).map(stateId),
    ...declaredTimers.filter((timer) => !liveTimers.has(timer.key)).map((timer) => timerId(timer.key)),
    ...declaredCalls.filter((call) => !liveCalls.has(call.key)).map((call) => callId(call.key)),
  ]
  const order = new Map(dead.map((id, index) => [id, index]))
  const leadsTo = new Map<string, Set<string>>(dead.map((id) => [id, new Set()]))
  const ledBy = new Map<string, Set<string>>(dead.map((id) => [id, new Set()]))
  const lead = (from: string, to: string): void => {
    if (!order.has(from) || !order.has(to)) return
    leadsTo.get(from)!.add(to)
    ledBy.get(to)!.add(from)
  }
  for (const name of declared) lead(stateId(name.slice(0, Math.max(0, name.lastIndexOf('.')))), stateId(name))
  for (const timer of declaredTimers) lead(stateId(timer.within), timerId(timer.key))
  for (const call of declaredCalls) lead(stateId(call.within), callId(call.key))
  for (const at of sites.values()) {
    const from =
      at.timer !== undefined ? timerId(at.timer) : at.call !== undefined ? callId(at.call) : stateId(at.state)
    for (const key of at.arms) lead(from, timerId(key))
    for (const key of at.calls) lead(from, callId(key))
    // A move enters the states around its target that the handler is not already in.
    for (const target of at.moves) {
      for (const name of declared) if (around(name, target) && !around(name, at.state)) lead(from, stateId(name))
    }
  }
  const reached = new Map<string, Set<string>>()
  for (const id of dead) {
    const seen = new Set<string>()
    const next = [...leadsTo.get(id)!]
    while (next.length) {
      const to = next.pop()!
      if (seen.has(to)) continue
      seen.add(to)
      next.push(...leadsTo.get(to)!)
    }
    reached.set(id, seen)
  }
  const causes = dead.filter((id) =>
    dead.every(
      (other) =>
        other === id ||
        !reached.get(other)!.has(id) ||
        (reached.get(id)!.has(other) && order.get(other)! > order.get(id)!),
    ),
  )
  const entryOf = (id: string): TimerEntry => {
    const key = id.slice(id.indexOf('\n') + 1)
    return (isCallId(id) ? byCallKey : byTimerKey).get(key)!
  }
  const said = (id: string): string => {
    if (isStateId(id)) return id.slice(id.indexOf('\n') + 1)
    const entry = entryOf(id)
    return where(entry.within, entry.name)
  }
  const spoken = new Set<string>(causes)
  const caused: Array<{ readonly message: string; readonly node: TS.Node | undefined }> = []
  for (const cause of causes) {
    const by = [...ledBy.get(cause)!]
    const fromTimers = by.filter((id) => !isStateId(id) && !isCallId(id) && id !== cause).map(said)
    const fromCalls = by.filter((id) => isCallId(id) && id !== cause).map(said)
    const except: string[] = []
    let subject: string
    if (isStateId(cause)) {
      const fromStates = by.filter(isStateId).map(said)
      if (fromStates.length) except.push(`from ${fromStates.join(', ')}`)
      if (fromTimers.length) except.push(`by the expiry of ${fromTimers.join(', ')}`)
      if (fromCalls.length) except.push(`by the result of ${fromCalls.join(', ')}`)
      subject = `${said(cause)} is never entered`
    } else {
      if (by.includes(cause)) except.push(isCallId(cause) ? 'its own result' : 'its own expiry')
      if (fromTimers.length) except.push(`the expiry of ${fromTimers.join(', ')}`)
      if (fromCalls.length) except.push(`the result of ${fromCalls.join(', ')}`)
      subject = `nothing ${isCallId(cause) ? 'calls' : 'arms'} ${said(cause)}`
    }
    const after = dead.filter((id) => !spoken.has(id) && reached.get(cause)!.has(id))
    for (const id of after) spoken.add(id)
    // A timer or a call declared in a state never entered is said by that state: nothing in it happens at all.
    const inLive = (id: string): boolean => !isStateId(id) && liveStates.has(entryOf(id).within)
    const unarmed = after.filter((id) => inLive(id) && !isCallId(id)).map(said)
    const uncalled = after.filter((id) => inLive(id) && isCallId(id)).map(said)
    const unentered = after.filter(isStateId).map(said)
    const so = [
      unarmed.length ? `nothing arms ${unarmed.join(', ')}` : '',
      uncalled.length ? `nothing calls ${uncalled.join(', ')}` : '',
      unentered.length ? `nothing enters ${unentered.join(', ')}` : '',
    ].filter(Boolean)
    const name = cause.slice(cause.indexOf('\n') + 1)
    const node = isStateId(cause) ? stateNodes.get(name) : isCallId(cause) ? callNodes.get(name) : timerNodes.get(name)
    caused.push({
      message: `${subject}${except.length ? ` except ${except.join(' and ')}` : ''}${so.length ? `, so ${so.join('; ')}` : ''}`,
      node,
    })
  }
  return caused
}

/** A target a call that works out whom it asks may give: a name, a peer, or a state its state starts. */
interface WorkedOut {
  readonly target: string
  readonly kind: NonNullable<GraphEdge['targetKind']>
}

const analyseState = (
  env: GraphEnv,
  options: GraphOptions | undefined,
  title: string,
  shape: TS.Type,
  events: string[],
  asks: string[],
  askRefuses: Readonly<Record<string, readonly string[]>>,
  def: TS.Type,
  literal: TS.Expression | undefined,
  library: TS.SourceFile | undefined,
  file: string,
  source: TS.SourceFile,
  callNode: TS.CallExpression,
  spreadCache: SpreadCache,
  failing?: ReadonlySet<TS.Node>,
): StateGraph => {
  const { ts, checker } = env
  /** The names this definition's net says are peers: a tell or an ask by one of them reaches a peer. */
  const peers = peersOf(env, callNode, library)
  type ScopeContext = {
    readonly syms: Set<TS.Symbol>
    readonly patterns: Set<TS.ObjectBindingPattern>
    readonly nonArrowOwner: TS.FunctionExpression | TS.MethodDeclaration | undefined
  }
  const isScopeNode = (expr: TS.Node, scopeCtx?: ScopeContext): boolean => {
    if (isScopeReceiver(env, expr)) return true
    if (!scopeCtx) return false
    if (ts.isObjectBindingPattern(expr)) return scopeCtx.patterns.has(expr)
    if (ts.isIdentifier(expr)) {
      const sym = symbolOfExpr(env, expr)
      return Boolean(sym && scopeCtx.syms.has(sym))
    }
    return false
  }
  const verbOf = (expr: TS.Node, scopeCtx?: ScopeContext, verbs: ReadonlySet<string> = VERBS): string | undefined => {
    const byType = memberOf(env, expr, verbs)
    if (byType) return byType
    if (!scopeCtx) return undefined
    if (ts.isIdentifier(expr)) {
      const decl = symbolOfExpr(env, expr)?.valueDeclaration
      if (
        decl &&
        ts.isBindingElement(decl) &&
        ts.isObjectBindingPattern(decl.parent) &&
        scopeCtx.patterns.has(decl.parent)
      ) {
        const key = decl.propertyName ? propName(env, decl.propertyName) : expr.text
        if (key !== undefined && verbs.has(key)) return key
      }
    }
    if (ts.isPropertyAccessExpression(expr) && verbs.has(expr.name.text)) {
      const recv = unwrapParens(ts, expr.expression)
      if (recv && isScopeNode(recv, scopeCtx)) return expr.name.text
    }
    return undefined
  }
  const parametersOf = (fn: TS.SignatureDeclaration) => {
    const first = fn.parameters[0]
    return first && ts.isIdentifier(first.name) && first.name.text === 'this' ? fn.parameters.slice(1) : fn.parameters
  }
  // Follow the scope parameter itself, including a narrowed annotation. A resource can have
  // both signal and report without reporting anything to the state.
  let holdContext:
    | {
        fn: TS.SignatureDeclaration
        scope: TS.ParameterDeclaration | TS.BindingElement | undefined
        restIndex: number | undefined
      }
    | undefined
  // Even `typeof literal` can describe an inherited method. Only an own property
  // written on the value being spread proves that an earlier report is hidden.
  const overridesReport = (expression: TS.Expression): boolean => {
    const value = literalForSpreadKeys(env, expression, spreadCache)
    return (
      !!value &&
      ts.isObjectLiteralExpression(value) &&
      !!findFlattenedOption(flattenObjectLiteral(env, value, spreadCache), 'report')
    )
  }

  const bindsReport = (element: TS.BindingElement): boolean =>
    !element.dotDotDotToken &&
    (element.propertyName
      ? propName(env, element.propertyName) === 'report'
      : ts.isIdentifier(element.name) && element.name.text === 'report')

  /** Follow either a report function or an object carrying it back to the hold's scope parameter. */
  const holdReport = (
    expression: TS.Node,
    scope = false,
    seen = { functions: new Set<TS.Node>(), scopes: new Set<TS.Node>() },
  ): boolean | '?' => {
    let uncertain = false
    const found = (matches: boolean) => matches && (uncertain ? '?' : true)
    for (;;) {
      const visited = scope ? seen.scopes : seen.functions
      if (visited.has(expression)) return false
      visited.add(expression)
      const node = unwrapAssertions(ts, expression)!
      const init = isObjectFreeze(env, node) ? node.arguments[0] : constOf(env, node)?.initializer
      if (init) {
        expression = init
        continue
      }
      const decl = ts.isIdentifier(node) ? symbolOfExpr(env, node)?.valueDeclaration : undefined
      // A mutable alias may have changed and a conditional may take either branch.
      // Flag them only if a path leads to a real hold report.
      if (ts.isConditionalExpression(node))
        return holdReport(node.whenTrue, scope, seen) || holdReport(node.whenFalse, scope, seen) ? '?' : false
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind
        if (op === ts.SyntaxKind.AmpersandAmpersandToken) return holdReport(node.right, scope, seen) ? '?' : false
        if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken)
          return holdReport(node.left, scope, seen) || holdReport(node.right, scope, seen) ? '?' : false
      }
      if (decl && ts.isVariableDeclaration(decl) && decl.initializer) {
        uncertain = true
        expression = decl.initializer
        continue
      }
      if (!scope) {
        if (ts.isPropertyAccessExpression(node) && node.name.text === 'report') expression = node.expression
        else if (ts.isElementAccessExpression(node) && staticString(node.argumentExpression) === 'report')
          expression = node.expression
        else if (decl && ts.isBindingElement(decl) && ts.isObjectBindingPattern(decl.parent)) {
          if (!bindsReport(decl)) return false
          expression = decl.parent
        } else return false
        scope = true
      } else if (ts.isObjectBindingPattern(node)) {
        const parent = node.parent
        if (ts.isParameter(parent) || ts.isBindingElement(parent)) return found(holdContext?.scope === parent)
        if (!ts.isVariableDeclaration(parent) || !parent.initializer) return false
        if (!(ts.getCombinedNodeFlags(parent) & ts.NodeFlags.Const)) uncertain = true
        expression = parent.initializer
      } else if (ts.isObjectLiteralExpression(node)) {
        // Only a definite override hides the earlier report. An optional spread
        // could supply the report itself or let the preceding one through.
        let value: TS.Node | undefined
        for (let i = node.properties.length - 1; i >= 0; i--) {
          const prop = node.properties[i]!
          if (ts.isSpreadAssignment(prop)) {
            const spread = checker.getTypeAtLocation(prop.expression)
            const report = spread.getProperty('report')
            if (report && !(report.flags & ts.SymbolFlags.Optional) && overridesReport(prop.expression)) {
              value = prop.expression
              break
            }
            const source = holdReport(prop.expression, true, seen)
            if (source)
              return source === true && report && !(report.flags & ts.SymbolFlags.Optional) ? found(true) : '?'
            if (members(spread).some((t) => t.getProperty('report'))) uncertain = true
          } else if (propName(env, prop.name) === 'report') {
            if (ts.isPropertyAssignment(prop)) value = prop.initializer
            else if (ts.isShorthandPropertyAssignment(prop)) value = prop.name
            scope = false
            break
          }
        }
        if (!value) return false
        expression = value
      } else if (decl && decl === holdContext?.scope) return found(true)
      else if (decl && ts.isBindingElement(decl) && decl.dotDotDotToken) {
        if (ts.isObjectBindingPattern(decl.parent) && decl.parent.elements.some(bindsReport)) return false
        expression = decl.parent
      } else if (decl && ts.isParameter(decl)) return false
      else {
        if (holdContext?.restIndex !== undefined && ts.isElementAccessExpression(node)) {
          const args = unwrapConst(env, node.expression)
          if (ts.isIdentifier(args) && symbolOfExpr(env, args)?.valueDeclaration === holdContext.scope) {
            const index = numberOf(node.argumentExpression) ?? staticString(node.argumentExpression)
            return index === undefined ? '?' : found(Number(index) === holdContext.restIndex)
          }
        }
        const owner = checker.getTypeAtLocation(node).getProperty('report')?.declarations?.[0]?.parent
        return found(
          !!owner &&
            ts.isInterfaceDeclaration(owner) &&
            owner.name.text === 'HoldScope' &&
            inLibrary(owner.getSourceFile(), library),
        )
      }
    }
  }
  const isScopeChildCall = (expr: TS.Node, scopeCtx?: ScopeContext): expr is TS.CallExpression => {
    if (isChildCall(env, expr)) return true
    if (!scopeCtx || !ts.isCallExpression(expr) || !expr.arguments.length) return false
    const callee = unwrapParens(ts, expr.expression)
    if (!callee || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'child') return false
    const recv = unwrapParens(ts, callee.expression)
    return Boolean(recv && isScopeNode(recv, scopeCtx))
  }

  const atNode = (
    node: TS.Node | undefined,
  ): { readonly file: string; readonly line: number; readonly column: number } => {
    const target = node ?? callNode
    const sf = target.getSourceFile() ?? source
    const pos = sf.getLineAndCharacterOfPosition(target.getStart(sf))
    return {
      file: sf === source ? file : sf.fileName ? resolve(sf.fileName) : file,
      line: pos.line + 1,
      column: pos.character + 1,
    }
  }

  /**
   * Each handler read, in the order they are read: the state it is written in, what it is listed under, the table
   * it is an entry of where a state has two that may take the same event (`on` and `internal`), the states it
   * moves to, and whether it may move to one not known.
   */
  const handled: Array<{ path: string; on: string; table: string; to: Set<string>; unknown: boolean }> = []
  const handlerAt = (path: string, on: string, table: string): { to: Set<string>; unknown: boolean } => {
    let found = handled.find((each) => each.path === path && each.on === on && each.table === table)
    if (!found) {
      found = { path, on, table, to: new Set(), unknown: false }
      handled.push(found)
    }
    return found
  }
  const answers: string[] = []
  const answersByPath = new Map<string, string[]>()
  const takes = new Set<string>()
  const follows: string[] = []
  const loads: string[] = []
  /** Each call's line, with the call it is of: one nothing can call is not listed. */
  const callLines: Array<{ readonly key: string; readonly line: string }> = []
  /** The call each edge a call makes is of, which makes it once it is called. */
  const edgeCalls = new Map<GraphEdge, string>()
  const arms: Array<StateGraph['arms'][number]> = []
  /** The timer each entry of `arms` is of, in the same order. */
  const armKeys: string[] = []
  const dropArms = (matches: (arm: StateGraph['arms'][number], key: string) => boolean): void => {
    for (let i = armKeys.length - 1; i >= 0; i--) {
      if (matches(arms[i]!, armKeys[i]!)) {
        armKeys.splice(i, 1)
        arms.splice(i, 1)
      }
    }
  }
  /** Each non-arm entry by name, with the state it is written in, for the outline. */
  const placed: PlacedEntry[] = []
  const reachesSet = new Set<string>()
  const edges: GraphEdge[] = []
  const uncertain = new Map<string, TS.Node | undefined>()
  let unreadEvents = false
  let unreadAsks = false

  const noteUncertain = (message: string, node: TS.Node | undefined): void => {
    if (!uncertain.has(message)) uncertain.set(message, node)
  }
  /**
   * The handlers whose returns were read one by one and could not all be: what was said of each return says what to
   * fix, and what its type says (`read`) is not said again.
   */
  /** Each circle a follow or a load may make, said as a finding of its own. */
  const circles: CircleFinding[] = []
  const readerNoted = new Set<string>()
  const typeNotes = new Map<string, Map<string, TS.Node | undefined>>()
  const noteTypeUncertain = (
    path: string,
    on: string,
    table: string,
    message: string,
    node: TS.Node | undefined,
  ): void => {
    const key = `${path}\0${table}\0${on}`
    const owned = typeNotes.get(key) ?? new Map<string, TS.Node | undefined>()
    owned.set(message, node)
    typeNotes.set(key, owned)
    noteUncertain(message, node)
  }
  const forgetTypeNotes = (path: string, on: string, table: string): void => {
    const key = `${path}\0${table}\0${on}`
    readerNoted.add(key)
    const owned = typeNotes.get(key)
    if (!owned) return
    typeNotes.delete(key)
    for (const msg of owned.keys()) {
      const surviving = [...typeNotes.values()].find((other) => other.has(msg))
      if (surviving) uncertain.set(msg, surviving.get(msg))
      else uncertain.delete(msg)
    }
  }
  const nudges = createNudgeCollector(env)
  const stateNodes = new Map<string, TS.Node>()
  const timerNodes = new Map<string, TS.Node>()
  const callNodes = new Map<string, TS.Node>()

  const declared: string[] = []
  const childrenOf = new Map<string, Set<string>>()
  const startedChildrenSet = new Set<string>()
  const selfEventsSet = new Set<string>()
  const reportedEventsSet = new Set<string>()
  const declaredTimers: TimerEntry[] = []
  const byTimerKey = new Map<string, TimerEntry>()
  const hasTimerAround = (path: string): boolean => declaredTimers.some((t) => around(t.within, path))
  const hasTimerWithin = (path: string): boolean => declaredTimers.some((t) => around(path, t.within))
  const declaredCalls: TimerEntry[] = []
  const byCallKey = new Map<string, TimerEntry>()
  const hasCallAround = (path: string): boolean => declaredCalls.some((c) => around(c.within, path))
  const hasCallWithin = (path: string): boolean => declaredCalls.some((c) => around(path, c.within))
  /** A call declared in `within`, in the place of its state among the states the shape declares. */
  const declareCall = (within: string, name: string): void => {
    const entry: TimerEntry = { key: timerKey(within, name), name, within }
    if (byCallKey.has(entry.key)) return
    const later = declaredCalls.findIndex((call) => declared.indexOf(call.within) > declared.indexOf(within))
    declaredCalls.splice(later < 0 ? declaredCalls.length : later, 0, entry)
    byCallKey.set(entry.key, entry)
  }

  /** The entries a table builder's type says it gives. */
  const entriesOf = (builder: TS.Type): string[] =>
    builder.getCallSignatures().flatMap((sig) =>
      sig
        .getReturnType()
        .getProperties()
        .map((entry) => entry.name),
    )
  /** The states the shape declares, `seen` each shape this one is inside: one that holds itself is read once. */
  const survey = (of: TS.Type, within: string, seen: readonly TS.Type[] = []): void => {
    const states = of.getProperty('states')
    if (!states) return
    const inside = [...seen, of]
    const kids = childrenOf.get(within) ?? new Set<string>()
    childrenOf.set(within, kids)
    for (const inner of typeOf(env, states).getProperties()) {
      kids.add(inner.name)
      const innerType = typeOf(env, inner)
      declared.push(joinPath(within, inner.name))
      if (!inside.includes(innerType) && inside.length < DEEPEST)
        survey(innerType, joinPath(within, inner.name), inside)
    }
  }
  survey(shape, '')
  /** What each state starts, by name, and whether it starts one for each key its `each` gives (`eachStarts`). */
  const startsDeclared: Array<{ readonly name: string; readonly within: string }> = []
  const eachStarts = new Set<string>()
  /**
   * The timers, the calls and the states started that the definition declares, by its type: what its `arms` table, or
   * what its `arms` builder returns, names, what its `calls` builder returns, and what its `starts` builder returns, in
   * each state its `states` holds.
   */
  const surveyDef = (of: TS.Type, within: string, depth = 1): void => {
    const armed = of.getProperty('arms')
    if (armed) {
      const tables = real(env, typeOf(env, armed)).flatMap((table) => {
        const signatures = table.getCallSignatures()
        return signatures.length ? signatures.flatMap((signature) => real(env, signature.getReturnType())) : [table]
      })
      for (const each of tables.flatMap((table) => table.getProperties())) {
        const entry: TimerEntry = { key: timerKey(within, each.name), name: each.name, within }
        if (byTimerKey.has(entry.key)) continue
        declaredTimers.push(entry)
        byTimerKey.set(entry.key, entry)
      }
    }
    const called = of.getProperty('calls')
    if (called)
      for (const builder of real(env, typeOf(env, called)))
        for (const name of entriesOf(builder)) declareCall(within, name)
    const started = of.getProperty('starts')
    if (started) {
      for (const builder of real(env, typeOf(env, started)))
        for (const name of entriesOf(builder))
          if (!startsDeclared.some((one) => one.name === name && one.within === within))
            startsDeclared.push({ name, within })
    }
    const states = of.getProperty('states')
    if (!states || depth >= DEEPEST) return
    for (const inner of real(env, typeOf(env, states)).flatMap((table) => table.getProperties())) {
      const innerType = real(env, typeOf(env, inner))[0]
      if (innerType) surveyDef(innerType, joinPath(within, inner.name), depth + 1)
    }
  }
  surveyDef(def, '')

  /** The timer, or the call, of a name a handler of `fromPath` gives: declared there or in a state around it. */
  const resolveIn = (declares: ReadonlyMap<string, TimerEntry>, fromPath: string, name: string): string | undefined => {
    for (let at = fromPath; ;) {
      const key = timerKey(at, name)
      if (declares.has(key)) return key
      if (!at) return undefined
      const cut = at.lastIndexOf('.')
      at = cut >= 0 ? at.slice(0, cut) : ''
    }
  }

  const sites = new Map<string, Site>()
  const siteAt = (key: string, made: Pick<Site, 'state' | 'timer' | 'call' | 'anyOf'>): Site => {
    let found = sites.get(key)
    if (!found) {
      found = {
        ...made,
        moves: new Set(),
        arms: new Set(),
        calls: new Set(),
        anywhere: false,
        anywhereBy: new Set(),
        armsAround: false,
        armsWithin: false,
        callsAround: false,
        callsWithin: false,
      }
      sites.set(key, found)
    }
    return found
  }
  /** What a state takes, hears and does while it is the case: its tables, `run`, `entered`, and what its calls, reads and views come back to. */
  const handlersIn = (path: string): Site => siteAt(`in\n${path}`, { state: path })
  const expiredOf = (key: string): Site =>
    siteAt(`expired\n${key}`, { state: key.slice(0, key.indexOf('\n')), timer: key })
  /** Where a call's `args`, `progress` and `done` run: once it is called, and not otherwise. */
  const calledOf = (key: string): Site =>
    siteAt(`called\n${key}`, { state: key.slice(0, key.indexOf('\n')), call: key })
  /**
   * What is written among a state's timers and is the entry of none that is known. It is the `expired` of one of
   * them, so it runs once one is armed; where the state declares none, it is held to run while the state is the case.
   */
  const someExpiredIn = (path: string): Site => {
    const anyOf = declaredTimers.filter((timer) => timer.within === path).map((timer) => timer.key)
    return anyOf.length ? siteAt(`some expired\n${path}`, { state: path, anyOf }) : handlersIn(path)
  }
  const markAnywhere = (at: Site, by: string): void => {
    at.anywhere = true
    at.anywhereBy.add(by || siteLabel(at))
  }
  /** The states a part of which could not be read: what is heard in it and in every state inside it is unknown. */
  const hiddenPaths = new Set<string>()
  /** A part of a state that could not be read may hold anything a state holds, in it and in every state inside it. */
  const hidden = (path: string, by = path || 'definition'): void => {
    hiddenPaths.add(path)
    const all = handlersIn(path)
    markAnywhere(all, by)
    all.armsAround = true
    all.armsWithin = true
    all.callsAround = true
    all.callsWithin = true
  }
  const hideTable = (path: string, by?: string): void => {
    hidden(path, by)
    unreadEvents = true
    unreadAsks = true
  }
  const unreadHandler = (at: Site, by = siteLabel(at)): void => {
    markAnywhere(at, by)
    at.armsAround = true
    at.callsAround = true
  }
  const siteLabel = (at: Site): string => {
    if (at.timer !== undefined) {
      const timer = byTimerKey.get(at.timer)
      return timer ? where(timer.within, `${timer.name} (expired)`) : at.state || 'this state'
    }
    if (at.call !== undefined) {
      const call = byCallKey.get(at.call)!
      return where(call.within, `${call.name} (called)`)
    }
    if (at.anyOf) return where(at.state, 'arms')
    return at.state || 'this state'
  }
  /** What could not be read of which timers, which calls or both a handler reaches, which is said where it has any. */
  const unreadUses: Array<{
    readonly at: Site
    readonly label: string
    readonly node: TS.Node
    readonly of: 'timers' | 'calls' | 'both'
  }> = []
  const noteUnreadArms = (at: Site, label: string, node: TS.Node, of: 'timers' | 'calls' | 'both' = 'both'): void => {
    // What runs as a state is left sets no timer, so what could not be read there is only which calls it calls.
    const unread = at.leaves === undefined ? of : of === 'timers' ? undefined : 'calls'
    if (unread === undefined) return
    if (unread !== 'calls') at.armsAround = true
    if (unread !== 'timers') at.callsAround = true
    unreadUses.push({ at, label, node, of: unread })
  }
  /** The handler whose body is being scanned, where one is: what it arms and calls waits on where it goes. */
  let scanning: TS.Node | undefined
  /**
   * What a handler arms and calls, until where it goes is read: a step that leaves the state that declares a timer or
   * a call takes back what it set or launched there, and neither is begun (`step.withdraws-what-it-ends`).
   */
  const begun: Array<{
    readonly at: Site
    readonly verb: 'arm' | 'call'
    readonly key: string
    readonly by: TS.Node | undefined
    readonly node: TS.Node
  }> = []
  /**
   * Where each handler written is read to go, whether a run of it may stay, where that is read, and the function it
   * is, where that is known.
   */
  const goesBy = new Map<
    TS.Node,
    {
      readonly path: string
      readonly on: string
      readonly table: string
      readonly fn?: TS.FunctionLikeDeclaration
      stays?: boolean
    }
  >()
  /** Each `entered` written, by the state it is of: it runs inside the move that enters it. */
  const setupOf = new Map<TS.Node, string>()
  /** Each `exit` written. */
  const exitOf = new Set<TS.Node>()
  /** What each handler, `entered` and `exit` written raises, and whether every run of it that does not throw does. */
  const raisedBy = new Map<TS.Node, Array<{ readonly type: string; readonly always: boolean }>>()
  /** What is raised as each state is entered or left: by its `entered` and its `exit`. */
  const raisedInMoves = new Map<string, Set<string>>()
  const raisesInMoves = (path: string): Set<string> => {
    let found = raisedInMoves.get(path)
    if (!found) raisedInMoves.set(path, (found = new Set()))
    return found
  }
  /** The handlers, `entered`s and `exit`s that tell or ask a state machine they started, which may answer in the step. */
  const tellsOwn = new Set<TS.Node>()
  /** The states an `on` or `internal` table of which may take events it does not name. */
  const openTables = new Set<string>()
  /** What each state postpones, by its type: the names, or `'any'` where they are not names. */
  const postponedAt = new Map<string, ReadonlySet<string> | 'any'>()
  /** Whether what is written holds a `return` of its own, outside the functions written in it. */
  const mayReturn = (node: TS.Node): boolean =>
    ts.isReturnStatement(node) ||
    (!ts.isFunctionLike(node) && Boolean(ts.forEachChild(node, (c) => mayReturn(c) || undefined)))
  /** Whether a run may throw: a `throw`, or a call of what returns `never`, outside the functions written in it. */
  const mayThrow = (node: TS.Node): boolean =>
    ts.isThrowStatement(node) ||
    (ts.isCallExpression(node) && Boolean(checker.getTypeAtLocation(node).flags & ts.TypeFlags.Never)) ||
    (!ts.isFunctionLike(node) && Boolean(ts.forEachChild(node, (c) => mayThrow(c) || undefined)))
  /**
   * Whether every run of the handler `by` that does not throw makes `call`: it is its body, or a statement of its body
   * that nothing before it may return ahead of.
   */
  const onEveryRun = (call: TS.Node, by: TS.Node): boolean => {
    const fn = inlineHandlerFn(by)
    if (!fn?.body) return false
    let made: TS.Node = call
    while (ts.isParenthesizedExpression(made.parent) || ts.isVoidExpression(made.parent)) made = made.parent
    if (!ts.isBlock(fn.body)) return made === fn.body
    const statement = made.parent
    if (!ts.isExpressionStatement(statement) || statement.parent !== fn.body) return false
    return !fn.body.statements.slice(0, fn.body.statements.indexOf(statement)).some(mayReturn)
  }
  /** A `raise` of `type` written at `at`, in the handler, `entered` or `exit` being scanned. */
  const noteRaise = (at: Site, type: string, call: TS.Node): void => {
    if (at.leaves !== undefined) raisesInMoves(at.leaves).add(type)
    if (!scanning) return
    const setup = setupOf.get(scanning)
    if (setup !== undefined) raisesInMoves(setup).add(type)
    const raised = raisedBy.get(scanning) ?? []
    raised.push({ type, always: onEveryRun(call, scanning) })
    raisedBy.set(scanning, raised)
  }
  const begin = (at: Site, verb: 'arm' | 'call', key: string, node: TS.Node): void => {
    // What runs as a state is left sets no timer, and launches nothing that state or one inside it declares.
    if (at.leaves !== undefined && (verb === 'arm' || around(at.leaves, withinOf(key)))) return
    begun.push({ at, verb, key, by: scanning, node })
  }
  /** What a run of a handler that returns `value` may do: change nothing of where it is, or only its data. */
  const mayStay = (value: TS.Expression): boolean => {
    const staying = env.flags.empty | ts.TypeFlags.Any | ts.TypeFlags.Unknown
    return members(checker.getTypeAtLocation(value)).some((each) => {
      if (each.flags & staying) return !(each.flags & ts.TypeFlags.Never)
      const at = each.getProperty('at')
      if (!at || at.flags & ts.SymbolFlags.Optional) return true
      return members(checker.getTypeOfSymbolAtLocation(at, value)).some((one) => !!(one.flags & staying))
    })
  }
  /**
   * Makes what each handler, `entered` and `exit` arms and calls, by whether the step it runs
   * in leaves the state that declares the timer or the call. A step takes back what it began in a state it leaves, by
   * any route (`step.withdraws-what-it-ends`): the handler's own move; the move an `entered` gives, made once the move
   * that entered its state has entered everything; the moves out of the state an `exit` runs as it is left; and what
   * is raised, by it or by a handler of what it raised, and taken in the same step. Only the first three cannot be
   * halted: a move is made whole, the moves its `entered`s give and its exits with it, while what a step queued is
   * taken only until its budget halts it, which keeps what it ran. So what every run takes back by its own move, by
   * the move an `entered` gives where no `entered` around it may move first, or by the move that leaves an exit's
   * state, is not begun. What every run takes back by what it queued is begun and said uncertain for the budget. What some run may take back, by any route, by what a
   * state entered or left in the step raises, by what was raised or postponed before it, or by what a state machine
   * it started sends back, is begun and said uncertain; what no run takes back is begun.
   */
  /**
   * The handlers and `entered`s every run of which that returns fails with the move it makes, since a move fails the
   * handler that made it where a state it enters fails as it is entered: they make nothing, their move included
   * (`step.whole-or-none`). A state fails as it is entered where its `entered` never returns, or where every move its
   * `entered` gives fails and no `entered` around it may move first, which would leave it before its move is made; such
   * a state is never the case, so every move to a state in it enters it. A move enters its target too, again where it is
   * the case, and the states that starts in, so one whose initial states each fail as they are entered fails as well.
   * What is not read, a handler that may stay and a state whose initial is not read, is not one.
   */
  const failingIn = (): Set<TS.Node> => {
    const enteredOf = new Map<string, TS.Node>()
    for (const [node, path] of setupOf) enteredOf.set(path, node)
    const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('.')))
    /** Where every run of a handler that returns moves, where that is read: nowhere where no run returns. */
    const surelyTo = (node: TS.Node): readonly string[] | undefined => {
      const goes = goesBy.get(node)
      if (goes?.stays !== false) return undefined
      const read = handled.find((each) => each.path === goes.path && each.on === goes.on && each.table === goes.table)
      return read && !read.unknown ? [...read.to] : undefined
    }
    /** Whether the `entered` of a state fails whenever it runs. */
    const enteredFails = (path: string, seen: ReadonlySet<string>): boolean => {
      const node = enteredOf.get(path)
      if (!node || [...hiddenPaths].some((hidden) => around(hidden, path))) return false
      const fn = inlineHandlerFn(node)
      if (fn && neverReturns(env, fn)) return true
      const to = surelyTo(node)
      if (!to || seen.has(path)) return false
      const first = handled.some(
        (each) =>
          each.table === 'entered' &&
          each.path !== path &&
          around(each.path, path) &&
          (each.unknown || each.to.size > 0),
      )
      const inner = new Set([...seen, path])
      return !first && to.every((target) => moveFails(target, inner))
    }
    /** Whether a state fails as a move enters it as its target, or as one it starts in. */
    const enteringFails = (path: string, seen: ReadonlySet<string>): boolean => {
      if (enteredFails(path, seen)) return true
      const initial = initialOf.get(path)
      return Array.isArray(initial) && initial.every((name) => enteringFails(`${path}.${name}`, seen))
    }
    /** Whether a move to `target` fails. */
    const moveFails = (target: string, seen: ReadonlySet<string>): boolean => {
      if (enteringFails(target, seen)) return true
      for (let at = parentOf(target); at; at = parentOf(at)) if (enteredFails(at, seen)) return true
      return false
    }
    const found = new Set<TS.Node>()
    for (const [node, goes] of goesBy) {
      // One not written out here is read as its type says.
      if (!inlineHandlerFn(node)) continue
      const fails =
        goes.table === 'entered'
          ? enteredFails(goes.path, new Set())
          : surelyTo(node)?.every((target) => moveFails(target, new Set()))
      if (fails) found.add(node)
    }
    return found
  }
  const settleBegun = (): void => {
    const keyOf = (path: string, table: string, on: string): string => `${path}\0${table}\0${on}`
    const handledAt = new Map(handled.map((each) => [keyOf(each.path, each.table, each.on), each]))
    const writtenAt = new Map<string, TS.Node[]>()
    for (const [node, goes] of goesBy) {
      const key = keyOf(goes.path, goes.table, goes.on)
      writtenAt.set(key, [...(writtenAt.get(key) ?? []), node])
    }
    const withEntered = new Set(handled.filter((each) => each.table === 'entered').map((each) => each.path))
    /** The states whose `entered` may move, or goes where it is not read. */
    const enteredMoves = new Set(
      handled.filter((each) => each.table === 'entered' && (each.unknown || each.to.size > 0)).map((each) => each.path),
    )
    // What takes each event raised in each state: its `internal` handler before its `on` one.
    const takers = new Map<string, Map<string, string>>()
    const takes = (path: string, type: string, key: string): void => {
      const at = takers.get(path) ?? new Map<string, string>()
      takers.set(path, at)
      if (!at.has(type)) at.set(type, key)
    }
    for (const table of ['internal', 'on'])
      for (const each of handled) if (each.table === table) takes(each.path, each.on, keyOf(each.path, table, each.on))
    const raisable = new Set(selfEventsSet)
    const parentOf = (path: string): string | undefined =>
      path ? path.slice(0, Math.max(0, path.lastIndexOf('.'))) : undefined
    const inside = (target: string, within: string): boolean => target.startsWith(`${within}.`)
    const within = (path: string): string[] => [path, ...declared.filter((each) => inside(each, path))]
    const unclear = (path: string): boolean => openTables.has(path) || [...hiddenPaths].some((h) => around(h, path))
    const nodesOf = (key: string): readonly TS.Node[] => writtenAt.get(key) ?? []
    /** What a handler raises: anything, where it is not written out or tells what it started. */
    const raisesOf = (key: string): string[] => {
      const nodes = nodesOf(key)
      if (!nodes.length || nodes.some((node) => !inlineHandlerFn(node) || tellsOwn.has(node))) return ['*']
      return nodes.flatMap((node) => (raisedBy.get(node) ?? []).map((each) => each.type))
    }
    const alwaysRaised = (node: TS.Node): string[] =>
      (raisedBy.get(node) ?? []).flatMap((each) => (each.always && each.type !== '*' ? [each.type] : []))
    /**
     * The handler that takes `type` raised where `leaf` is the case: the innermost one, unless a state as far in
     * postpones it. None where it is postponed, where none takes it, and where a state it may be taken in is not read.
     */
    const takerOf = (type: string, leaf: string): string | undefined => {
      for (let at: string | undefined = leaf; at !== undefined; at = parentOf(at)) {
        const kept = postponedAt.get(at)
        if (unclear(at) || kept === 'any' || kept?.has(type)) return undefined
        const key = takers.get(at)?.get(type)
        if (key !== undefined) return key
      }
      return undefined
    }
    /**
     * Whether every run of a handler leaves `left`, or raises what is surely taken by one that does: it moves out of
     * `left` and never stays, and it never throws, which keeps nothing a run did.
     */
    const surelyLeaves = (key: string, left: string, seen: ReadonlySet<string>): boolean => {
      const read = handledAt.get(key)
      const [node, ...more] = nodesOf(key)
      const goes = node && goesBy.get(node)
      if (!node || seen.has(key) || !read || read.unknown || !goes?.fn?.body || more.length || mayThrow(goes.fn.body))
        return false
      if (read.to.size && [...read.to].every((target) => !inside(target, left)) && goes.stays === false) return true
      return surelyTaken(alwaysRaised(node), left, new Set([...seen, key]))
    }
    /** Whether one of `types`, raised while `left` is the case, is taken by a handler that surely leaves it, whichever state in it is. */
    const surelyTaken = (types: readonly string[], left: string, seen: ReadonlySet<string> = new Set()): boolean =>
      types.some((type) =>
        within(left).every((leaf) => {
          const key = takerOf(type, leaf)
          return key !== undefined && surelyLeaves(key, left, seen)
        }),
      )
    /**
     * Whether a step may go on to leave `left`, once `start` is raised, and with everything raisable where what began
     * it may have been raised among others (`raisedBefore`). A handler that moves enters and leaves states inside
     * `left`, and what those raise, what they postpone and what a state machine started there sends back may be
     * taken too. A handler that may take any of that may leave, or raise and move on.
     */
    const mayGoOnToLeave = (start: Iterable<string>, left: string, moves: boolean, raisedBefore: boolean): boolean => {
      const later = new Set([...start, ...(raisedBefore ? raisable : [])])
      const kept = [...within(left), ...[...declared, ''].filter((path) => around(path, left))].map((path) =>
        postponedAt.get(path),
      )
      const keptRaisable = kept.includes('any')
        ? [...raisable]
        : [...raisable].filter((type) => kept.some((names) => names !== 'any' && names?.has(type)))
      const seen = new Set<string>()
      let moved = false
      for (let grew = true; grew;) {
        grew = false
        if (moves && !moved) {
          moved = true
          for (const path of within(left)) {
            for (const type of raisedInMoves.get(path) ?? []) later.add(type)
            // The move an `entered` of a state the move enters gives is made in the move, and may leave
            if (withEntered.has(path)) {
              const read = handledAt.get(keyOf(path, 'entered', 'entered'))
              if (!read || read.unknown || [...read.to].some((target) => !inside(target, left))) return true
            }
            if (startsDeclared.some((one) => one.within === path)) later.add('*')
          }
          for (const type of keptRaisable) later.add(type)
        }
        if (!later.size) return false
        for (const path of [
          ...within(left),
          ...[...declared, ''].filter((each) => around(each, left) && each !== left),
        ]) {
          if (unclear(path)) return true
          for (const [type, key] of takers.get(path) ?? []) {
            if (seen.has(key) || !(later.has('*') || later.has(type))) continue
            seen.add(key)
            grew = true
            const read = handledAt.get(key)
            if (!read || read.unknown || [...read.to].some((target) => !inside(target, left))) return true
            for (const raised of raisesOf(key)) later.add(raised)
            if (read.to.size) moves = true
          }
        }
      }
      return false
    }
    /** The moves a handler makes out of `left` while it is the case, and whether one may go where it is not read. */
    const movesOutOf = (left: string): { readonly to: readonly string[]; readonly unknown: boolean } => {
      const near = (path: string): boolean => around(path, left) || around(left, path)
      const unknown =
        handled.some((each) => near(each.path) && each.unknown) ||
        [...sites.values()].some((site) => near(site.state) && site.anywhere)
      const to = handled.flatMap((each) =>
        near(each.path) ? [...each.to].filter((target) => !inside(target, left)) : [],
      )
      return { to, unknown }
    }
    for (const { at, verb, key, by, node } of begun) {
      const made = verb === 'arm' ? at.arms : at.calls
      const declaring = withinOf(key)
      if (!declaring) {
        made.add(key)
        continue
      }
      const name = key.slice(key.indexOf('\n') + 1)
      const does = `${verb === 'arm' ? 'arms' : 'calls'} ${name}`
      const takenBack = `leaving it takes ${name} back`
      const begin = (label: string, start: Iterable<string>, moves: boolean, raisedBefore: boolean): void => {
        made.add(key)
        if (mayGoOnToLeave(start, declaring, moves, raisedBefore))
          noteUncertain(
            `could not statically read whether the step in which ${label} ${does} goes on to leave ${declaring}, which declares it: ${takenBack}`,
            node,
          )
      }
      // What leaves by what the step queued is taken only where the step is not halted first: its budget is the
      // kernel's, set where nothing here reads it, and a halted step keeps what it ran.
      const mayBeHalted = (label: string): void => {
        made.add(key)
        noteUncertain(
          `could not statically read whether the step in which ${label} ${does} is halted by its budget before it leaves ${declaring}, which declares it: ${takenBack}`,
          node,
        )
      }
      const raised = (from: TS.Node | undefined): string[] =>
        !from || tellsOwn.has(from) ? ['*'] : (raisedBy.get(from) ?? []).map((each) => each.type)
      if (at.leaves !== undefined) {
        // An exit runs in each step that leaves its state, and in no other.
        const exit = by !== undefined && exitOf.has(by) ? by : undefined
        const label = where(at.leaves, 'exit')
        const { to, unknown } = movesOutOf(at.leaves)
        const stay = to.filter((target) => inside(target, declaring)).length
        // The move that leaves the state runs its exits whole, and is not halted partway.
        if (!unknown && !stay) continue
        if (exit && surelyTaken(alwaysRaised(exit), declaring)) {
          mayBeHalted(label)
          continue
        }
        if (unknown || stay < to.length) {
          made.add(key)
          noteUncertain(
            `could not statically read whether leaving ${at.leaves} leaves ${declaring} where ${label} ${does}, which ${declaring} declares: ${takenBack}`,
            node,
          )
          continue
        }
        begin(label, [], true, true)
        continue
      }
      const setup = by && setupOf.get(by)
      if (by && setup !== undefined) {
        // An `entered` runs inside the move that enters its state, which is made whole
        const entered = goesBy.get(by)
        const label = where(setup, 'entered')
        const read = entered && handlerAt(entered.path, entered.on, entered.table)
        const outside = read ? [...read.to].filter((target) => !inside(target, declaring)) : []
        // The move an `entered` gives is made once the move has entered everything, and is not made where one an
        // `entered` around it gave first has left its state. One that never returns began nothing (`scanStep`)
        const first = [...enteredMoves].some((path) => path !== setup && around(path, setup))
        if (read && !read.unknown && !first && outside.length === read.to.size && entered.stays === false) continue
        if (surelyTaken(alwaysRaised(by), declaring)) {
          mayBeHalted(label)
          continue
        }
        if (read && (read.unknown || outside.length)) {
          made.add(key)
          noteUncertain(
            `could not statically read whether ${label} leaves ${declaring} where it ${does}, which ${declaring} declares: ${takenBack}`,
            node,
          )
          continue
        }
        begin(label, raised(by), true, true)
        continue
      }
      const goes = by && goesBy.get(by)
      if (!by || !goes) {
        made.add(key)
        continue
      }
      const { to, unknown } = handlerAt(goes.path, goes.on, goes.table)
      const outside = [...to].filter((target) => !inside(target, declaring))
      // A handler's own move is made once it returns, so no budget comes between it and its leaving.
      if (!unknown && outside.length && outside.length === to.size && goes.stays === false) continue
      if (surelyTaken(alwaysRaised(by), declaring)) {
        mayBeHalted(where(goes.path, goes.on))
        continue
      }
      if (unknown) {
        made.add(key)
        continue
      }
      if (outside.length) {
        made.add(key)
        noteUncertain(
          `could not statically read whether ${where(goes.path, goes.on)} leaves ${declaring} where it ${does}, which ${declaring} declares: ${takenBack}`,
          node,
        )
        continue
      }
      // What an `internal` handler takes was raised in a step begun by something else.
      begin(where(goes.path, goes.on), raised(by), to.size > 0, goes.table === 'internal')
    }
  }
  /** What each state starts at: the names `initial` may be, or `'any'` where it is not names. */
  const initialOf = new Map<string, readonly string[] | 'any'>()
  /** States whose `initial` is read where it is written. */
  const readInitials = new Set<string>()

  /**
   * What a handler returns, by its type. One with more than one way to be called, or that may be either of two
   * functions, is read as its first, and one that is no function as nothing: none of them is a function written
   * out, so how it is written already leaves where it goes unread (`unreadBy`).
   */
  const returnedBy = (handlerType: TS.Type | undefined): TS.Type[] | undefined => {
    if (!handlerType) return undefined
    const signatures = handlerType.getCallSignatures()
    return signatures.length ? unwrap(env, signatures[0]!.getReturnType()) : undefined
  }

  const nearestNonArrowFn = (node: TS.Node): TS.Node | undefined => {
    let cur = node.parent as TS.Node | undefined
    while (cur) {
      if (
        ts.isFunctionDeclaration(cur) ||
        ts.isFunctionExpression(cur) ||
        ts.isMethodDeclaration(cur) ||
        ts.isGetAccessorDeclaration(cur) ||
        ts.isSetAccessorDeclaration(cur) ||
        ts.isConstructorDeclaration(cur)
      )
        return cur
      cur = cur.parent as TS.Node | undefined
    }
    return undefined
  }

  const walkUpParens = (node: TS.Node): TS.Node => {
    let cur = node
    while (cur.parent && ts.isParenthesizedExpression(cur.parent)) cur = cur.parent
    return cur
  }

  const knownKeys = (pattern: TS.ObjectBindingPattern) =>
    pattern.elements.every((e) => !e.propertyName || propName(env, e.propertyName) !== undefined)

  // Recognize the uses holdReport follows. In any other position a scope or report
  // can be called through storage or code we cannot trace to a particular event.
  const holdEscapes = (value: TS.Expression): boolean => {
    const p = value.parent
    // Follow an indexed argument at its own call site. Passing the whole
    // rest tuple on can expose the scope through aliases or nested patterns.
    if (
      holdContext?.restIndex !== undefined &&
      ts.isIdentifier(value) &&
      symbolOfExpr(env, value)?.valueDeclaration === holdContext.scope &&
      !ts.isElementAccessExpression(p) &&
      !(ts.isPropertyAccessExpression(p) && p.name.text === 'length')
    )
      return true
    // An accessor can receive the object implicitly on a read or write.
    if (value.kind === ts.SyntaxKind.ThisKeyword) {
      const owner = nearestNonArrowFn(value)
      if (owner && (ts.isGetAccessorDeclaration(owner) || ts.isSetAccessorDeclaration(owner)))
        return !!holdReport(owner.parent, true)
    }
    if (unwrapAssertions(ts, p) !== p || ts.isSpreadAssignment(p)) return false
    if (isObjectFreeze(env, p)) return false
    // A method receives the whole object as `this`, even with no arguments.
    // It may be borrowed from elsewhere, so follow the actual receiver.
    if ((ts.isCallExpression(p) && p.expression === value) || (ts.isTaggedTemplateExpression(p) && p.tag === value)) {
      let method = unwrapAssertions(ts, value)!
      while (ts.isExpressionWithTypeArguments(method)) method = unwrapAssertions(ts, method.expression)!
      if (!ts.isPropertyAccessExpression(method) && !ts.isElementAccessExpression(method)) return false
      const key = ts.isPropertyAccessExpression(method) ? method.name.text : staticString(method.argumentExpression)
      return key !== 'report' && !!holdReport(method.expression, true)
    }
    if (ts.isVariableDeclaration(p)) {
      if (ts.isIdentifier(p.name)) return false
      if (ts.isObjectBindingPattern(p.name) && knownKeys(p.name)) return false
    }
    // We follow a function stored as `report`, but a whole scope under that
    // name can be taken apart again, including by a nested binding pattern.
    if ((ts.isShorthandPropertyAssignment(p) || ts.isPropertyAssignment(p)) && propName(env, p.name) === 'report')
      return !!holdReport(value, true)
    if (holdReport(value)) return true
    if (ts.isPropertyAccessExpression(p)) return false
    if (
      ts.isElementAccessExpression(p) &&
      (staticString(p.argumentExpression) !== undefined || numberOf(p.argumentExpression) !== undefined)
    )
      return false
    return !!holdReport(value, true)
  }

  const scanScopeEscape = (inner: TS.Node, at: Site, scopeCtx?: ScopeContext): void => {
    if (isDeclName(ts, inner)) return
    if (holdContext && ts.isExpression(inner)) {
      // A non-arrow callback can reach the scope without naming a parameter.
      const implicit =
        ts.isIdentifier(inner) &&
        inner.text === 'arguments' &&
        !symbolOfExpr(env, inner)?.valueDeclaration &&
        nearestNonArrowFn(inner) === holdContext.fn
      if (implicit || (holdContext.scope && holdEscapes(inner)))
        noteUncertain(`hold report escapes through ${shown(inner.parent)}`, inner)
    }
    const up = walkUpParens(inner)
    const upParent = up.parent as TS.Node | undefined
    const p = inner.parent as TS.Node | undefined
    const escaped = verbOf(inner, scopeCtx)
    if (
      (escaped === 'arm' || escaped === 'call') &&
      !(upParent && ts.isCallExpression(upParent) && upParent.expression === up)
    ) {
      noteUnreadArms(at, siteLabel(at), inner, escaped === 'arm' ? 'timers' : 'calls')
    } else if (ts.isBindingElement(inner) && p && ts.isObjectBindingPattern(p) && isScopeNode(p, scopeCtx)) {
      const dynamicComputed =
        inner.propertyName &&
        ts.isComputedPropertyName(inner.propertyName) &&
        propName(env, inner.propertyName) === undefined
      if (inner.dotDotDotToken || dynamicComputed) {
        // The rest (or a dynamic key) of a scope taken apart holds whatever of it was not named, `arm` among it.
        noteUnreadArms(at, siteLabel(at), inner)
      }
    } else if (
      ts.isIdentifier(inner) &&
      isScopeNode(inner, scopeCtx) &&
      !(upParent && ts.isPropertyAccessExpression(upParent) && upParent.expression === up) &&
      !(
        upParent &&
        ts.isVariableDeclaration(upParent) &&
        upParent.initializer === up &&
        ts.isObjectBindingPattern(upParent.name)
      )
    ) {
      noteUnreadArms(at, siteLabel(at), inner)
    } else if (
      scopeCtx?.nonArrowOwner &&
      ts.isIdentifier(inner) &&
      inner.text === 'arguments' &&
      !symbolOfExpr(env, inner)?.valueDeclaration &&
      nearestNonArrowFn(inner) === scopeCtx.nonArrowOwner
    ) {
      noteUnreadArms(at, siteLabel(at), inner)
    }
  }

  /** Returns the sole string literal value when every non-`never` member of `type` is that exact literal. */
  const singleStringLiteral = (type: TS.Type): string | undefined => {
    const all = type.isUnion() ? type.types : [type]
    const nonNever = all.filter((m) => !(m.flags & ts.TypeFlags.Never))
    return nonNever.length === 1 && nonNever[0]!.isStringLiteral() ? nonNever[0]!.value : undefined
  }
  /** Reads a static string literal value from an expression (literal, const, or held single string-literal type). */
  const staticString = (node: TS.Node | undefined): string | undefined => {
    if (!node) return undefined
    const lit = literalOf(env, node, spreadCache)
    if (typeof lit === 'string') return lit
    const held = heldTypes(node)
    if (held.length) {
      const nonNever = held.filter((m) => !(m.flags & ts.TypeFlags.Never))
      return nonNever.length === 1 && nonNever[0]!.isStringLiteral() ? nonNever[0]!.value : undefined
    }
    return singleStringLiteral(checker.getTypeAtLocation(node))
  }
  const namedTarget = (target: string, node: TS.Node): 'system' | 'peer' | 'unknown' => {
    if (peers) return peers.has(target) ? 'peer' : 'system'
    noteUncertain(`could not determine whether '${target}' is a peer of this net`, node)
    return 'unknown'
  }
  /**
   * Reads a static target ref from a `tell`/`ask` target argument: a name (`'ref'`), or a peer's (`{ peer: 'ref' }`).
   * Respects `overwrittenByUnread` on object literals.
   */
  const staticTargetOf = (
    node: TS.Node,
  ): { readonly target: string; readonly kind: 'system' | 'peer' | 'unknown' } | undefined => {
    const str = staticString(node)
    if (str !== undefined) return { target: str, kind: namedTarget(str, node) }
    const unwrapped = unwrapTransparentOrFreeze(env, node)
    if (unwrapped && ts.isObjectLiteralExpression(unwrapped)) {
      const flat = flattenObjectLiteral(env, unwrapped, spreadCache)
      const peerProp = findFlattenedOption(flat, 'peer')
      if (peerProp) {
        if (peerProp.overwrittenByUnread || peerProp.entry.kind !== 'prop') return undefined
        const peer = staticString(propValue(peerProp.entry.node))
        return peer !== undefined ? { target: peer, kind: 'peer' } : undefined
      }
    }
    const peerProp = checker.getTypeAtLocation(node).getProperty('peer')
    if (peerProp) {
      const peer = singleStringLiteral(typeOf(env, peerProp))
      return peer !== undefined ? { target: peer, kind: 'peer' } : undefined
    }
    return undefined
  }
  /**
   * Whom a call whose ask works out whom it asks may ask, read from the type of what its function gives: each name
   * and each peer it may give, by any of its signatures, and each state this one starts, by the name it is started
   * under. `'unread'` where any of what it may give is none of these, as text that may be any text, or where it gives
   * nothing at all; `undefined` where whom it asks is no function.
   */
  const workedOut = (to: TS.Node): readonly WorkedOut[] | 'unread' | undefined => {
    const signatures = checker.getTypeAtLocation(to).getCallSignatures()
    if (signatures.length === 0) return undefined
    const found: WorkedOut[] = []
    const literals = (type: TS.Type): readonly string[] | undefined => {
      const each = real(env, type)
      return each.length > 0 && each.every((m) => m.isStringLiteral())
        ? each.map((m) => (m as TS.StringLiteralType).value)
        : undefined
    }
    const gives = signatures.flatMap((signature) => real(env, checker.getReturnTypeOfSignature(signature)))
    for (const given of gives) {
      const started = given
        .getProperties()
        .find(
          (prop) => prop.name.startsWith('__@STARTED@') && inLibrary(prop.declarations?.[0]?.getSourceFile(), library),
        )
      const name = started && typeOf(env, started).getProperty('name')
      const peer = given.getProperty('peer')
      const names = given.isStringLiteral()
        ? [given.value]
        : name
          ? literals(typeOf(env, name))
          : peer
            ? literals(typeOf(env, peer))
            : undefined
      if (names === undefined) return 'unread'
      const kind = given.isStringLiteral() ? undefined : name ? ('child' as const) : ('peer' as const)
      for (const target of names) {
        const at = { target, kind: kind ?? namedTarget(target, to) }
        if (!found.some((each) => each.target === at.target && each.kind === at.kind)) found.push(at)
      }
    }
    return found.length > 0 ? found : 'unread'
  }
  /** Reads the single event `type` literal from an event argument expression, when statically known. */
  const staticEventType = (node: TS.Node | undefined): string | undefined => {
    if (!node) return undefined
    const unwrapped = unwrapTransparentOrFreeze(env, node)
    if (unwrapped && ts.isObjectLiteralExpression(unwrapped)) {
      const flat = flattenObjectLiteral(env, unwrapped, spreadCache)
      const typeProp = findFlattenedOption(flat, 'type')
      if (typeProp) {
        if (typeProp.overwrittenByUnread) return undefined
        if (typeProp.entry.kind === 'prop') {
          const val = staticString(propValue(typeProp.entry.node))
          if (val !== undefined) return val
        }
      }
    }
    const prop = checker.getTypeAtLocation(node).getProperty('type')
    if (!prop) return undefined
    return singleStringLiteral(typeOf(env, prop))
  }
  /** The title or the name of a state started: what it is called where it is written, and its shape's name. */
  const recordStarted = (expr: TS.Node): void => {
    const u = unwrapTransparentOrFreeze(env, expr) ?? expr
    if (ts.isIdentifier(u)) startedChildrenSet.add(u.text)
    else if (ts.isPropertyAccessExpression(u)) startedChildrenSet.add(u.name.text)
    const [shapeType] = stateTypeOf(env, checker.getTypeAtLocation(u))?.args ?? []
    const aliasName = shapeType?.aliasSymbol?.name
    if (aliasName) startedChildrenSet.add(aliasName)
  }
  /**
   * Inspects a `load`/`call` `done` handler for explicit `outcome.failure.kind` branching without a fallback/default.
   * Returns `'exhaustive'` whenever generic error handling or a `default`/`else`/trailing fallback is present (zero false positives).
   */
  const readHandledRefusals = (
    doneNode: TS.ObjectLiteralElementLike | undefined,
  ): readonly string[] | 'exhaustive' | undefined => {
    if (!doneNode) return undefined
    const fn = inlineHandlerFn(doneNode)
    if (!fn?.body) return 'exhaustive'
    const firstParam = fn.parameters[0]
    const outcomeParam =
      firstParam && ts.isIdentifier(firstParam.name) && firstParam.name.text === 'this' ? fn.parameters[1] : firstParam
    if (!outcomeParam || !ts.isIdentifier(outcomeParam.name)) return 'exhaustive'
    const outcomeName = outcomeParam.name.text
    const isOutcomeOk = (expr: TS.Node): boolean => {
      const u = unwrapParens(ts, expr) ?? expr
      if (!ts.isPropertyAccessExpression(u) || u.name.text !== 'ok') return false
      const base = unwrapParens(ts, u.expression) ?? u.expression
      return ts.isIdentifier(base) && base.text === outcomeName
    }
    const isOutcomeFailure = (expr: TS.Node, failureAliases: ReadonlySet<string>): boolean => {
      const u = unwrapParens(ts, expr) ?? expr
      if (ts.isIdentifier(u) && failureAliases.has(u.text)) return true
      if (!ts.isPropertyAccessExpression(u) || u.name.text !== 'failure') return false
      const base = unwrapParens(ts, u.expression) ?? u.expression
      return ts.isIdentifier(base) && base.text === outcomeName
    }
    const isFailureKind = (
      expr: TS.Node,
      failureAliases: ReadonlySet<string>,
      kindAliases: ReadonlySet<string>,
    ): boolean => {
      const u = unwrapParens(ts, expr) ?? expr
      if (ts.isIdentifier(u) && kindAliases.has(u.text)) return true
      if (!ts.isPropertyAccessExpression(u) || u.name.text !== 'kind') return false
      return isOutcomeFailure(u.expression, failureAliases)
    }
    const failureKindMatches = (
      expr: TS.Node,
      failureAliases: ReadonlySet<string>,
      kindAliases: ReadonlySet<string>,
    ): readonly string[] | undefined => {
      const u = unwrapParens(ts, expr) ?? expr
      if (!ts.isBinaryExpression(u)) return undefined
      const op = u.operatorToken.kind
      if (op === ts.SyntaxKind.BarBarToken) {
        const left = failureKindMatches(u.left, failureAliases, kindAliases)
        const right = failureKindMatches(u.right, failureAliases, kindAliases)
        return left && right ? [...left, ...right] : undefined
      }
      if (op !== ts.SyntaxKind.EqualsEqualsEqualsToken && op !== ts.SyntaxKind.EqualsEqualsToken) return undefined
      const lit = isFailureKind(u.left, failureAliases, kindAliases)
        ? staticString(u.right)
        : isFailureKind(u.right, failureAliases, kindAliases)
          ? staticString(u.left)
          : undefined
      return lit !== undefined ? [lit] : undefined
    }
    const matchBoolEq = (expr: TS.Node, expected: boolean): boolean => {
      const u = unwrapParens(ts, expr) ?? expr
      if (!ts.isBinaryExpression(u)) return false
      const op = u.operatorToken.kind
      const isEq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken
      const isNeq = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken
      if (!isEq && !isNeq) return false
      const targetKind = (isEq ? expected : !expected) ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword
      const l = unwrapParens(ts, u.left) ?? u.left
      const r = unwrapParens(ts, u.right) ?? u.right
      return (isOutcomeOk(l) && r.kind === targetKind) || (isOutcomeOk(r) && l.kind === targetKind)
    }
    const isOkGuard = (stmt: TS.IfStatement): boolean => {
      const u = unwrapParens(ts, stmt.expression) ?? stmt.expression
      return isOutcomeOk(u) || matchBoolEq(u, true)
    }
    const isNotOkGuard = (stmt: TS.IfStatement): boolean => {
      const u = unwrapParens(ts, stmt.expression) ?? stmt.expression
      if (ts.isPrefixUnaryExpression(u) && u.operator === ts.SyntaxKind.ExclamationToken) {
        return isOutcomeOk(u.operand)
      }
      return matchBoolEq(u, false)
    }
    const containsSideEffectCall = (node: TS.Node): boolean => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isAwaitExpression(node)) return true
      return Boolean(ts.forEachChild(node, containsSideEffectCall))
    }
    const isNoopReturn = (stmt: TS.Statement): boolean => {
      if (ts.isEmptyStatement(stmt)) return true
      if (!ts.isReturnStatement(stmt)) return false
      if (!stmt.expression) return true
      const expr = unwrapParens(ts, stmt.expression) ?? stmt.expression
      return ts.isIdentifier(expr) && expr.text === 'undefined'
    }
    const isBenignSibling = (stmt: TS.Statement): boolean => {
      if (isNoopReturn(stmt)) return true
      if (ts.isVariableStatement(stmt)) {
        return stmt.declarationList.declarations.every((d) => !d.initializer || !containsSideEffectCall(d.initializer))
      }
      return ts.isIfStatement(stmt) && !stmt.elseStatement && isOkGuard(stmt)
    }
    const collectAliases = (
      stmt: TS.VariableStatement,
      failureAliases: Set<string>,
      kindAliases: Set<string>,
    ): void => {
      for (const decl of stmt.declarationList.declarations) {
        if (!decl.initializer) continue
        if (ts.isIdentifier(decl.name)) {
          if (isOutcomeFailure(decl.initializer, failureAliases)) failureAliases.add(decl.name.text)
          else if (isFailureKind(decl.initializer, failureAliases, kindAliases)) kindAliases.add(decl.name.text)
        } else if (ts.isObjectBindingPattern(decl.name) && isOutcomeFailure(decl.initializer, failureAliases)) {
          for (const el of decl.name.elements) {
            if (!ts.isIdentifier(el.name)) continue
            const prop = el.propertyName ? propName(env, el.propertyName) : el.name.text
            if (prop === 'kind') kindAliases.add(el.name.text)
          }
        }
      }
    }
    const inspectSwitch = (sw: TS.SwitchStatement): readonly string[] | 'exhaustive' => {
      if (sw.caseBlock.clauses.some((c) => ts.isDefaultClause(c))) return 'exhaustive'
      const kinds: string[] = []
      for (const c of sw.caseBlock.clauses) {
        if (!ts.isCaseClause(c)) continue
        const s = staticString(c.expression)
        if (s === undefined) return 'exhaustive'
        kinds.push(s)
      }
      return kinds
    }
    const inspectIfChain = (
      stmt: TS.IfStatement,
      failureAliases: ReadonlySet<string>,
      kindAliases: ReadonlySet<string>,
    ): readonly string[] | 'exhaustive' => {
      const kinds: string[] = []
      let cur: TS.Statement | undefined = stmt
      while (cur && ts.isIfStatement(cur)) {
        const matched = failureKindMatches(cur.expression, failureAliases, kindAliases)
        if (!matched) return 'exhaustive'
        kinds.push(...matched)
        cur = cur.elseStatement
      }
      return cur ? 'exhaustive' : kinds
    }
    const inspectStatements = (
      stmts: readonly TS.Statement[],
      outerFailureAliases: ReadonlySet<string>,
      outerKindAliases: ReadonlySet<string>,
    ): readonly string[] | 'exhaustive' | undefined => {
      const failureAliases = new Set(outerFailureAliases)
      const kindAliases = new Set(outerKindAliases)
      const kinds = new Set<string>()
      let foundBranch = false
      let sawGenericHandling = false
      for (const stmt of stmts) {
        if (ts.isVariableStatement(stmt)) collectAliases(stmt, failureAliases, kindAliases)
        if (ts.isSwitchStatement(stmt) && isFailureKind(stmt.expression, failureAliases, kindAliases)) {
          const res = inspectSwitch(stmt)
          if (res === 'exhaustive') return 'exhaustive'
          foundBranch = true
          for (const k of res) kinds.add(k)
          continue
        }
        if (ts.isIfStatement(stmt) && failureKindMatches(stmt.expression, failureAliases, kindAliases)) {
          const res = inspectIfChain(stmt, failureAliases, kindAliases)
          if (res === 'exhaustive') return 'exhaustive'
          foundBranch = true
          for (const k of res) kinds.add(k)
          continue
        }
        if (!isBenignSibling(stmt)) sawGenericHandling = true
      }
      if (foundBranch) return sawGenericHandling ? 'exhaustive' : [...kinds]
      for (let i = 0; i < stmts.length; i++) {
        const nested = walk(stmts[i]!, failureAliases, kindAliases)
        if (nested === undefined) continue
        if (nested === 'exhaustive') return 'exhaustive'
        // Any generic (non-benign) sibling before or after an un-else'd failure block covers the remaining refusals.
        if (
          stmts.slice(0, i).some((before) => !isBenignSibling(before)) ||
          stmts.slice(i + 1).some((after) => !isBenignSibling(after))
        ) {
          return 'exhaustive'
        }
        return nested
      }
      return undefined
    }
    const walk = (
      n: TS.Node,
      failureAliases: ReadonlySet<string>,
      kindAliases: ReadonlySet<string>,
    ): readonly string[] | 'exhaustive' | undefined => {
      if (ts.isBlock(n)) return inspectStatements(n.statements, failureAliases, kindAliases)
      if (ts.isIfStatement(n)) {
        if (failureKindMatches(n.expression, failureAliases, kindAliases)) {
          return inspectIfChain(n, failureAliases, kindAliases)
        }
        if (isOkGuard(n)) return n.elseStatement ? walk(n.elseStatement, failureAliases, kindAliases) : undefined
        if (isNotOkGuard(n)) return walk(n.thenStatement, failureAliases, kindAliases)
        const thenRes = walk(n.thenStatement, failureAliases, kindAliases)
        const elseRes = n.elseStatement ? walk(n.elseStatement, failureAliases, kindAliases) : undefined
        if (Array.isArray(thenRes) && Array.isArray(elseRes)) {
          return thenRes.filter((k) => elseRes.includes(k))
        }
        if (Array.isArray(thenRes)) return thenRes
        if (Array.isArray(elseRes)) return elseRes
        return thenRes ?? elseRes
      }
      if (ts.isSwitchStatement(n) && isFailureKind(n.expression, failureAliases, kindAliases)) return inspectSwitch(n)
      return ts.forEachChild(n, (child) => walk(child, failureAliases, kindAliases))
    }
    return walk(fn.body, new Set(), new Set()) ?? 'exhaustive'
  }

  const scan = (inner: TS.Node, at: Site, scopeCtx?: ScopeContext, fromAsk?: string): void => {
    // A statement no run reaches tells, asks and arms nothing; a function's body is read for those before it is scanned.
    if (isPureTypeNode(ts, inner) || isUnreached(env, inner)) return
    if (ts.isFunctionLike(inner)) endsOf(env, inner)
    if (scopeCtx && ts.isVariableDeclaration(inner) && ts.isObjectBindingPattern(inner.name) && inner.initializer) {
      const init = unwrapParens(ts, inner.initializer)
      if (init && isScopeNode(init, scopeCtx)) scopeCtx.patterns.add(inner.name)
    }
    scanScopeEscape(inner, at, scopeCtx)
    if (ts.isCallExpression(inner) && inner.arguments[0]) {
      const callee = unwrapParens(ts, inner.expression) ?? inner.expression
      const verb = verbOf(callee, scopeCtx)
      if (!verb && verbOf(callee, scopeCtx, FORWARD)) {
        // A forward asks whom it is given the ask it answers, by the same name: a child it started as a tell to one
        // is, by what it was started as.
        const target = inner.arguments[0]
        const resolvedTarget = unwrapConst(env, target)
        if (isScopeChildCall(resolvedTarget, scopeCtx)) {
          reachesSet.add(`forward its ${resolvedTarget.arguments[0]!.getText()}`)
          if (!hasStaticTarget(env, resolvedTarget.arguments[0]!))
            noteUncertain(`dynamic target in forward ${target.getText()}`, inner)
          ts.forEachChild(inner, (child) => scan(child, at, scopeCtx, fromAsk))
          return
        }
        reachesSet.add(`forward ${target.getText()}`)
        const resolved = staticTargetOf(target)
        edges.push({
          kind: 'ask',
          ...(resolved !== undefined ? { target: resolved.target } : {}),
          targetKind: resolved?.kind ?? (checker.getTypeAtLocation(target).getProperty('peer') ? 'peer' : 'system'),
          ...(fromAsk !== undefined ? { name: fromAsk } : {}),
          fromState: at.state,
          ...(fromAsk !== undefined ? { fromAsk } : {}),
          ...atNode(inner),
        })
        if (!hasStaticTarget(env, target)) noteUncertain(`dynamic target in forward ${target.getText()}`, inner)
      } else if (verb) {
        const target = inner.arguments[0]
        const resolvedTarget = unwrapConst(env, target)
        const childCall = isScopeChildCall(resolvedTarget, scopeCtx)
        reachesSet.add(`${verb} ${childCall ? `its ${resolvedTarget.arguments[0]!.getText()}` : target.getText()}`)
        if (childCall && scanning && (verb === 'tell' || verb === 'ask')) tellsOwn.add(scanning)
        if (!childCall && (verb === 'tell' || verb === 'ask')) {
          const resolved = staticTargetOf(target)
          const edgeName = verb === 'ask' ? staticString(inner.arguments[1]) : staticEventType(inner.arguments[1])
          edges.push({
            kind: verb,
            ...(resolved !== undefined ? { target: resolved.target } : {}),
            targetKind: resolved?.kind ?? (checker.getTypeAtLocation(target).getProperty('peer') ? 'peer' : 'system'),
            ...(edgeName !== undefined ? { name: edgeName } : {}),
            fromState: at.state,
            ...(fromAsk !== undefined ? { fromAsk } : {}),
            ...atNode(inner),
          })
        }
        if (verb === 'arm' || verb === 'call') {
          // The timer or the call is what the value given is, read where it is written, as an `initial` given as a
          // value is.
          readValueNames(target, {
            env,
            cache: spreadCache,
            library: spreadCache.library,
            strict: Boolean(options?.strict),
            path: at.state,
            what: verb,
            addInitial: (name) => {
              const targetKey = resolveIn(verb === 'arm' ? byTimerKey : byCallKey, at.state, name)
              if (targetKey) begin(at, verb, targetKey, inner)
            },
            markAny: (reason, node) => {
              if (verb === 'arm') at.armsAround = true
              else at.callsAround = true
              noteUncertain(reason, node)
            },
          })
        } else if (!(childCall ? hasStaticTarget(env, resolvedTarget.arguments[0]!) : hasStaticTarget(env, target))) {
          noteUncertain(`dynamic target in ${verb} ${target.getText()}`, inner)
        }
      } else {
        // A copy of a hold scope can have all the methods of a step scope.
        // The origin of its report still determines which state hears it.
        const extraVerb = verbOf(callee, scopeCtx, EXTRA_EDGE_VERBS)
        if (extraVerb === 'raise') {
          const evType = staticEventType(inner.arguments[0]) ?? '*'
          selfEventsSet.add(evType)
          noteRaise(at, evType, inner)
        } else if (holdContext?.scope) {
          const report = holdReport(callee)
          if (report === '?') noteUncertain(`could not statically resolve hold report through ${shown(callee)}`, inner)
          else if (report) selfEventsSet.add(staticEventType(inner.arguments[0]) ?? '*')
        } else if (extraVerb === 'report') reportedEventsSet.add(staticEventType(inner.arguments[0]) ?? '*')
      }
    }
    ts.forEachChild(inner, (child) => scan(child, at, scopeCtx, fromAsk))
  }

  /**
   * The types a value is held as where they are certain (`typesAsHeld`), and none where they are not: a type narrowed
   * past what a call between may have written is not what the kernel reads.
   */
  const heldTypes = (node: TS.Node): readonly TS.Type[] => typesAsHeld(env, node, spreadCache) ?? []
  /** Whether a value is certainly `undefined`, however it is written: an option given it is not given. */
  const isNothing = (node: TS.Node): boolean => {
    const types = heldTypes(node)
    return types.length > 0 && types.every((m) => Boolean(m.flags & ts.TypeFlags.Undefined))
  }

  const inlineHandlerFn = (written: TS.Node): TS.FunctionLikeDeclaration | undefined => {
    if (ts.isMethodDeclaration(written) && written.body) return written
    if (ts.isPropertyAssignment(written)) {
      const value = unwrapParens(ts, written.initializer)
      if (isInlineFn(ts, value)) return value
    }
    return undefined
  }

  /** The short form and both lifecycle callbacks can be named functions. */
  const scanHold = (written: TS.Node, at: Site, index: number): void => {
    const direct = ts.isFunctionLike(written) ? written : inlineHandlerFn(written)
    const value = ts.isPropertyAssignment(written)
      ? written.initializer
      : ts.isShorthandPropertyAssignment(written)
        ? written.name
        : written
    const fn = direct ?? namedFunction(env, symbolOfExpr(env, unwrapAssertions(ts, value)!))
    if (!fn && !isNothing(value)) noteUncertain(`could not statically read hold reports from ${shown(value)}`, value)
    if (fn) {
      const params = parametersOf(fn)
      const parameter = params[index] ?? params.find((p) => p.dotDotDotToken)
      let scope: TS.ParameterDeclaration | TS.BindingElement | undefined = parameter
      let restIndex: number | undefined
      if (parameter?.dotDotDotToken) {
        const offset = index - params.indexOf(parameter)
        if (ts.isArrayBindingPattern(parameter.name)) {
          const element = parameter.name.elements[offset]
          scope = element && ts.isBindingElement(element) ? element : undefined
          if (parameter.name.elements.slice(0, offset + 1).some((e) => ts.isBindingElement(e) && e.dotDotDotToken))
            noteUncertain('nested rest parameter can carry the hold report', parameter.name)
        } else if (ts.isObjectBindingPattern(parameter.name)) {
          noteUncertain('rest object pattern can carry the hold report', parameter.name)
          scope = undefined
        } else restIndex = offset
      }
      if (scope && ts.isObjectBindingPattern(scope.name) && !knownKeys(scope.name))
        noteUncertain(`computed hold scope key can select report in ${shown(scope.name)}`, scope.name)
      holdContext = { fn, scope, restIndex }
    }
    scan(written, at)
    if (fn && !direct) scan(fn, at)
    holdContext = undefined
  }

  /** Scans a handler node, recognizing its positional scope parameter even when contextual `EventScope` typing is absent. */
  const scanHandler = (written: TS.Node, at: Site, scopeIndex: number, fromAsk?: string): void => {
    const outer = scanning
    scanning = written
    try {
      scanHandlerOf(written, at, scopeIndex, fromAsk)
    } finally {
      scanning = outer
    }
  }
  /**
   * Scans what runs in a step, as a handler, an answer, its `prepare` and `done`, a timer's `expired`, what a
   * declaration hears with, an `entered` or an `exit`: one no run of which returns makes nothing, what it did before it
   * threw included, since the kernel undoes a handler that throws, and an `entered` that throws fails the move that
   * entered its state.
   */
  const scanStep = (written: TS.Node, at: Site, scopeIndex: number, fromAsk?: string): void => {
    const fn = inlineHandlerFn(written)
    if (failing?.has(written) || (fn && makesNothing(fn, fromAsk !== undefined))) return
    scanHandler(written, at, scopeIndex, fromAsk)
  }
  /** What of a type the package marks with `brand`: the property that marks it, where one of its files declares it. */
  const ofLibrary = (value: TS.Type, brand: string): TS.Symbol | undefined =>
    value
      .getProperties()
      .find((prop) => prop.name.startsWith(brand) && inLibrary(prop.declarations?.[0]?.getSourceFile(), library))
  /**
   * Whether a function run in a step makes nothing: no run of it returns (`neverReturns`), or, where it answers an ask
   * (`answering`), every run that returns gives a refusal bare, which the kernel throws, taking the step back with it.
   * A refusal given beside a change (`answered`) is kept, and so is the step.
   */
  const makesNothing = (fn: TS.FunctionLikeDeclaration, answering: boolean): boolean =>
    neverReturns(env, fn) || (answering && everyReturn(fn, ['__@REFUSAL@']))
  /**
   * Whether every run of a function that returns gives what the package marks with one of `brands`, which holds of one
   * no run of which returns. An async one gives a promise, which fails a step too, whatever it holds.
   */
  const everyReturn = (fn: TS.FunctionLikeDeclaration, brands: readonly string[]): boolean => {
    const ends = endsOf(env, fn)
    return Boolean(
      ends &&
      !ends.falls &&
      !ends.bare &&
      ends.values.every((value) =>
        members(checker.getTypeAtLocation(value)).every((each) => brands.some((brand) => ofLibrary(each, brand))),
      ),
    )
  }
  const scanHandlerOf = (written: TS.Node, at: Site, scopeIndex: number, fromAsk?: string): void => {
    const fn = inlineHandlerFn(written)
    if (!fn) {
      scan(written, at, undefined, fromAsk)
      return
    }
    const params = parametersOf(fn)
    for (let i = 0; i <= scopeIndex && i < params.length; i++) {
      if (params[i]!.dotDotDotToken) {
        noteUnreadArms(at, siteLabel(at), params[i]!)
        scan(written, at, undefined, fromAsk)
        return
      }
    }
    const scopeCtx: ScopeContext = {
      syms: new Set(),
      patterns: new Set(),
      nonArrowOwner: ts.isFunctionExpression(fn) || ts.isMethodDeclaration(fn) ? fn : undefined,
    }
    const param = params[scopeIndex]
    if (param) {
      if (ts.isIdentifier(param.name)) {
        const sym = checker.getSymbolAtLocation(param.name)
        if (sym) scopeCtx.syms.add(sym)
      } else if (ts.isObjectBindingPattern(param.name)) {
        scopeCtx.patterns.add(param.name)
      } else {
        noteUnreadArms(at, siteLabel(at), param)
      }
    }
    scan(written, at, scopeCtx, fromAsk)
  }

  /**
   * The moves a handler's type says it makes, and whether each function given a handler was read whole where it is
   * written. TypeScript types a function by every `return` in it, those no run ends at included, so what its type says
   * is a move only where it is not read whole: what is read where it is written is each move a run of it can make.
   */
  const typedMoves: Array<{
    readonly key: string
    readonly at: Site
    readonly entry: { readonly to: Set<string> }
    readonly to: ReadonlySet<string>
  }> = []
  const readWhole = new Map<string, boolean>()
  /** What a handler's type says it does: its moves are kept in `typedMoves` until what is written is read. */
  const read = (returned: readonly TS.Type[], path: string, on: string, at: Site, table = '', node?: TS.Node): void => {
    const to = new Set<string>()
    let dynamicAt: string | undefined
    const entry = handlerAt(path, on, table)
    const saidByReader = readerNoted.has(`${path}\0${table}\0${on}`)
    for (const value of returned) {
      if (value.flags & ts.TypeFlags.Any) {
        if (!saidByReader)
          noteTypeUncertain(
            path,
            on,
            table,
            `could not statically read moves of ${where(path, on)} (returns any)`,
            node,
          )
        markAnywhere(at, where(path, on))
        entry.unknown = true
      }
      const next = value.getProperty('at')
      if (!next) continue
      const atType = typeOf(env, next)
      for (const member of real(env, atType)) {
        if (member.isStringLiteral()) to.add(member.value)
        else dynamicAt = checker.typeToString(atType)
      }
    }
    if (dynamicAt !== undefined) {
      if (!saidByReader)
        noteTypeUncertain(
          path,
          on,
          table,
          `dynamic move target in ${where(path, on)} (at is ${dynamicAt}): annotate what it returns with the state names`,
          node,
        )
      markAnywhere(at, where(path, on))
      entry.unknown = true
    }
    if (to.size) typedMoves.push({ key: `${path}\0${table}\0${on}`, at, entry, to })
  }

  const readInitialTypes = (kinds: readonly TS.Type[]): readonly string[] | 'any' => {
    if (!kinds.length) return 'any'
    const names = new Set<string>()
    for (const kind of kinds) {
      if (kind.isStringLiteral()) {
        names.add(kind.value)
        continue
      }
      const sigs = kind.getCallSignatures()
      if (!sigs.length) return 'any'
      const returned = sigs.flatMap((sig) =>
        members(sig.getReturnType()).filter((m) => !(m.flags & ts.TypeFlags.Never)),
      )
      if (!returned.length || !returned.every((m): m is TS.StringLiteralType => m.isStringLiteral())) return 'any'
      for (const member of returned) names.add(member.value)
    }
    return names.size ? [...names] : 'any'
  }

  /**
   * What each state hears with, by its type: each handler, and what each entry of its tables hears with. Where part of
   * a state could not be read (`hidden`), each of these in it is unknown, so that what it does there is not taken for
   * a move the graph says cannot happen.
   */
  const heardByType: Array<{ readonly path: string; readonly on: string; readonly table: string }> = []
  /**
   * Each `initial` as its type says, where the definition is not read where it is written: one read there is read as
   * written, which says no more than its type and often less.
   */
  const initialByType = new Map<
    string,
    { readonly names: readonly string[] | 'any'; readonly note: string | undefined; readonly node: TS.Node | undefined }
  >()
  const readAnswerReturns = (
    returned: readonly TS.Type[],
    path: string,
    label: string,
    here: Site,
    table: string,
    node?: TS.Node,
  ): void => {
    if (returned.some((value) => Boolean(value.flags & ts.TypeFlags.Any))) {
      markAnywhere(here, where(path, label))
      handlerAt(path, label, table).unknown = true
      noteTypeUncertain(
        path,
        label,
        table,
        `could not statically read moves of ${where(path, label)} (returns any)`,
        node,
      )
    }
    // An answer, or what `prepare` hands its work, that comes with a change: the change the door typed it with.
    const changes = returned.filter(
      (value) =>
        Boolean(value.getProperty('next')) &&
        Boolean(ofLibrary(value, '__@ANSWERED@') ?? ofLibrary(value, '__@PREPARED@')),
    )
    const nexts = changes.flatMap((value) => {
      const typed = ofLibrary(value, '__@TYPED@')
      const tuple = typed && real(env, typeOf(env, typed)).find((each) => checker.isTupleType(each))
      const change = tuple && checker.getTypeArguments(tuple as TS.TypeReference)[1]
      return real(env, change ?? typeOf(env, value.getProperty('next')!))
    })
    if (nexts.length) read(nexts, path, label, here, table, node)
  }

  /** What a `postpones` of these types names: each name it may hold, or `'any'` where one may be no name read. */
  const postponedNames = (kinds: readonly TS.Type[]): ReadonlySet<string> | 'any' => {
    const names = new Set<string>()
    for (const kind of kinds) {
      const element = checker.getIndexTypeOfType(kind, ts.IndexKind.Number)
      if (!element) return 'any'
      for (const each of members(element)) {
        if (!each.isStringLiteral()) return 'any'
        names.add(each.value)
      }
    }
    return names
  }
  const walk = (level: TS.Type, path: string, depth = 1): void => {
    const here = handlersIn(path)
    for (const property of level.getProperties()) {
      const kinds = real(env, typeOf(env, property))
      const type = kinds[0]
      if (!type) continue
      if (isBuiltKind(property.name)) {
        for (const entry of entriesOf(type))
          for (const each of Object.keys(HEARS[property.name]))
            heardByType.push({ path, on: `${entry} (${each})`, table: property.name })
      }
      if ((OWN_KINDS as readonly string[]).includes(property.name)) {
        for (const each of Object.keys(HEARS[property.name as OwnKind]))
          heardByType.push({ path, on: `${property.name} (${each})`, table: property.name })
      }
      if (property.name === 'on' || property.name === 'internal') {
        for (const h of type.getProperties()) {
          heardByType.push({ path, on: h.name, table: property.name })
          takes.add(h.name)
          const returned = returnedBy(real(env, typeOf(env, h))[0])
          if (returned) read(returned, path, h.name, here, property.name, h.valueDeclaration)
        }
      } else if (property.name === 'answers') {
        const sigs = type.getCallSignatures()
        const answerProps =
          sigs.length > 0 ? sigs.flatMap((sig) => sig.getReturnType().getProperties()) : type.getProperties()
        const seenAsks = new Set<string>()
        const askNames: string[] = []
        for (const h of answerProps) {
          if (!seenAsks.has(h.name)) {
            seenAsks.add(h.name)
            askNames.push(h.name)
            heardByType.push({ path, on: `${h.name} (answering)`, table: 'answers' })
            takes.add(h.name)
            answers.push(where(path, h.name))
            placed.push({ path, kind: 'answers', name: h.name, detail: '' })
          }
          const returned = returnedBy(real(env, typeOf(env, h))[0]) ?? []
          const label = `${h.name} (answering)`
          readAnswerReturns(returned, path, label, here, 'answers', h.valueDeclaration)
        }
        if (askNames.length) answersByPath.set(path, askNames)
      } else if (property.name === 'initial') {
        const readInitial = readInitialTypes(kinds)
        initialByType.set(path, {
          names: readInitial,
          note:
            readInitial === 'any'
              ? `could not statically read ${where(path, 'initial')}: ${where(path, 'initial')} is ${kinds.map((k) => checker.typeToString(k)).join(' | ')}; give it a type that names the state names`
              : undefined,
          node: property.valueDeclaration,
        })
      } else if (property.name === 'postpones') {
        postponedAt.set(path, postponedNames(kinds))
      } else if (property.name === 'states') {
        for (const inner of type.getProperties()) {
          const innerType = real(env, typeOf(env, inner))[0]
          if (innerType && depth < DEEPEST) walk(innerType, joinPath(path, inner.name), depth + 1)
        }
      }
    }
  }
  walk(def, '')

  /**
   * What a handler leaves unread by how it is written, and the function it is where that is known. One written out
   * here leaves nothing. The name of a function leaves what it arms, since its code is elsewhere. Anything else
   * (either of two, what a call gives back), and a name whose type may say less than its function returns, leaves
   * where it goes as well: it is `UNREAD`. So does a method with no body yet. `undefined` written where a handler
   * goes is no handler, and leaves nothing.
   */
  function unreadBy(written: TS.Node, at: Site, moves: false, armLabel?: string): TS.FunctionLikeDeclaration | undefined
  function unreadBy(
    written: TS.Node,
    at: Site,
    moves: true,
    armLabel: string,
  ): TS.FunctionLikeDeclaration | typeof UNREAD | undefined
  function unreadBy(
    written: TS.Node,
    at: Site,
    moves: boolean,
    armLabel?: string,
  ): TS.FunctionLikeDeclaration | typeof UNREAD | undefined {
    const value = ts.isMethodDeclaration(written)
      ? undefined
      : ts.isShorthandPropertyAssignment(written)
        ? written.name
        : unwrapParens(ts, ts.isPropertyAssignment(written) ? written.initializer : written)
    if (!value) {
      if (ts.isMethodDeclaration(written) && written.body) return written
    } else if (isInlineFn(ts, value)) return value
    else if (isNothing(value)) return undefined
    at.armsAround = true
    at.callsAround = true
    const symbol = !value
      ? undefined
      : ts.isShorthandPropertyAssignment(written)
        ? checker.getShorthandAssignmentValueSymbol(written)
        : ts.isIdentifier(value)
          ? checker.getSymbolAtLocation(value)
          : undefined
    const fn = namedFunction(env, symbol)
    if (fn || !moves) {
      if (armLabel !== undefined) noteUnreadArms(at, armLabel, written)
      return fn
    }
    markAnywhere(at, armLabel!)
    return UNREAD
  }

  /**
   * A handler, where the definition names it: what it leaves unread, and where it goes by what it returns. `on` is
   * what it is listed under in the state at `path`, and `table` the table it is an entry of, where it is of one.
   */
  const handler = (written: TS.Node, at: Site, path: string, on: string, table = ''): void => {
    const fn = unreadBy(written, at, true, where(path, on))
    const ends = fn && fn !== UNREAD && table !== 'answers' ? endsOf(env, fn) : undefined
    goesBy.set(written, {
      path,
      on,
      table,
      ...(fn && fn !== UNREAD ? { fn } : {}),
      ...(ends ? { stays: ends.bare || ends.falls || ends.values.some(mayStay) } : {}),
    })
    const key = `${path}\0${table}\0${on}`
    if (fn === UNREAD) {
      readWhole.set(key, false)
      handlerAt(path, on, table).unknown = true
      noteUncertain(`could not statically read ${where(path, on)}`, written)
    } else if (failing?.has(written)) {
      // Every run of it that returns fails with the move it makes, so it moves nowhere, whatever its type says.
      readWhole.set(key, true)
    } else if (fn) {
      let whole = true
      readWritten(fn, {
        env,
        library,
        cache: spreadCache,
        strict: Boolean(options?.strict),
        path,
        on,
        table,
        addMove: (target) => {
          at.moves.add(target)
          handlerAt(path, on, table).to.add(target)
        },
        markAnywhere: (reason, node) => {
          whole = false
          markAnywhere(at, where(path, on))
          handlerAt(path, on, table).unknown = true
          forgetTypeNotes(path, on, table)
          noteUncertain(reason, node)
        },
      })
      readWhole.set(key, whole && readWhole.get(key) !== false)
      nudges.inspectHandler(fn.body!, written, path, on, table)
    }
  }

  /** Which of what a table is handed made an entry: the name it has there, whatever it is called by. */
  const helperOf = (callee: TS.Node): string | undefined => {
    const named = unwrapParens(ts, callee)
    if (!named) return undefined
    if (ts.isPropertyAccessExpression(named)) return named.name.text
    const decl = checker.getSymbolAtLocation(named)?.valueDeclaration
    return decl && ts.isBindingElement(decl) && decl.propertyName ? propName(env, decl.propertyName) : named.getText()
  }

  /** What a spread that is not read is, and how to make it one that is. */
  const spreadNote = (spread: TS.SpreadAssignment, container: string): string => {
    const builder = untrustedBuilderOf(env, spread.expression, spreadCache)
    if (builder)
      return `spread in ${container} could not be statically read: ${shown(spread.expression)} is passed to builder ${shown(builder)}, which is not a fixed library builder and may write it; call state or defineNet directly, or write its entries out`
    return `spread in ${container} could not be statically read: ${shown(spread.expression)} is not an object literal written out, or a const one nothing writes; spread one, or write its entries out`
  }
  const unreadPropNote = (prop: TS.ObjectLiteralElementLike, container: string): string =>
    ts.isSpreadAssignment(prop)
      ? spreadNote(prop, container)
      : isNonComputedProtoProp(env, prop)
        ? `__proto__ in ${container} could not be statically read: write what it inherits on the object itself`
        : `computed property ${shown(prop.name!)} in ${container} could not be statically read: name it with a literal, or a const given one`

  const markUnreadTable = (name: string, path: string): void => {
    if (name === 'on') unreadEvents = true
    else if (name === 'answers') unreadAsks = true
    if (name === 'on' || name === 'internal') openTables.add(path)
  }

  const markUnreadAnswers = (path: string, known?: ReadonlySet<string>): void => {
    for (const askName of answersByPath.get(path) ?? []) {
      const label = `${askName} (answering)`
      if (!known?.has(label)) handlerAt(path, label, 'answers').unknown = true
    }
  }

  /**
   * The builder a table's key is given, where it is written out there, and what it returns: an arrow's expression, or
   * what each `return` a run of its body can end at gives (`endsOf`), not counting those of a function inside it.
   * A method is one, and so is a function. Undefined where the key is given no function written out, where it is
   * async or a generator, which return no table, where a run of its body can reach its end or a `return` that gives
   * nothing, or where which `return`s it can end at is not settled as written, and where it is no arrow and names its
   * own `this` or `super`: it is called on the definition before that is frozen, and may write any table of it.
   */
  const builderOf = (
    property: TS.Node,
    made: TS.Node | undefined,
  ): { readonly fn: TableFn; readonly returned: readonly (TS.Node | undefined)[] } | undefined => {
    const fn =
      ts.isMethodDeclaration(property) && property.body
        ? property
        : made && (ts.isArrowFunction(made) || ts.isFunctionExpression(made))
          ? made
          : undefined
    if (!fn?.body || fn.asteriskToken || ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async) return undefined
    if (!ts.isArrowFunction(fn)) {
      let ownThis = false
      const visit = (node: TS.Node): void => {
        if (ownThis) return
        // A function of its own has a `this` of its own, and a name worked out for it is outside it.
        if (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) {
          if (node.name && ts.isComputedPropertyName(node.name)) visit(node.name)
          return
        }
        if (node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword) ownThis = true
        else ts.forEachChild(node, visit)
      }
      for (const param of fn.parameters) visit(param)
      visit(fn.body)
      if (ownThis) return undefined
    }
    if (!ts.isBlock(fn.body)) return { fn, returned: [unwrapTransparentOrFreeze(env, fn.body)] }
    const ends = endsOf(env, fn)
    if (!ends || ends.falls || ends.bare || !ends.values.length) return undefined
    return { fn, returned: ends.values.map((each) => unwrapTransparentOrFreeze(env, each)) }
  }

  const readHandlerTable = (
    made: TS.Node | undefined,
    here: Site,
    path: string,
    name: string,
    property?: TS.Node,
  ): void => {
    // `answers` may be written out, or made by a builder from what it is handed: each table that builder may return.
    const built = name === 'answers' && property ? builderOf(property, made) : undefined
    const builderFn = built?.fn
    const tables = built ? built.returned : [made]
    // Handlers that are not each written out under a name of their own are not all read.
    const unread = tables.find((table) => !table || !ts.isObjectLiteralExpression(table))
    if (unread !== undefined || tables.includes(undefined)) {
      noteUncertain(`could not statically read ${where(path, name)}`, unread ?? made ?? property)
      unreadHandler(here, where(path, name))
      markUnreadTable(name, path)
      for (const entry of handled) if (entry.path === path && entry.table === name) entry.unknown = true
      if (name === 'answers') markUnreadAnswers(path)
      if (property) scan(property, here)
      return
    }
    const known = new Set<string>()
    let hasUnread = false
    const items = tables.flatMap((table) => flattenObjectLiteral(env, table as TS.ObjectLiteralExpression, spreadCache))
    for (const item of items) {
      if (item.kind === 'unread') {
        scan(item.node, here)
        hasUnread = true
        known.clear()
        markUnreadTable(name, path)
        noteUncertain(unreadPropNote(item.node, where(path, name)), item.node)
        unreadBy(item.node, here, false)
        markAnywhere(here, where(path, name))
        continue
      }
      const label = name === 'answers' ? `${item.name} (answering)` : item.name
      known.add(label)
      const init = ts.isPropertyAssignment(item.node)
        ? unwrapTransparentOrFreeze(env, item.node.initializer)
        : undefined
      if (
        builderFn &&
        init &&
        ts.isCallExpression(init) &&
        madeByHelper(env, init.expression, builderFn, name as TableKind, spreadCache)
      ) {
        const markUnknown = (message: string, node: TS.Node): void => {
          noteUncertain(message, node)
          unreadHandler(here, where(path, label))
          handlerAt(path, label, name).unknown = true
        }
        const rawArg0 = init.arguments[0]
        const opts =
          rawArg0 !== undefined && !ts.isSpreadElement(rawArg0) ? unwrapTransparentOrFreeze(env, rawArg0) : undefined
        if (!opts || !ts.isObjectLiteralExpression(opts) || init.arguments.length !== 1) {
          markUnknown(`could not statically read ${where(path, label)}`, init)
          scan(init, here)
          continue
        }
        const entries = flattenObjectLiteral(env, opts, spreadCache)
        const doneFound = findFlattenedOption(entries, 'done')
        // A `prepare` that hands nothing on, every run of it that returns answering the ask itself, refusing, with
        // `answered(..)` or with `forward(..)`, and one no run of which returns: its work is not launched, and what
        // runs as that settles, its `done`, does not run.
        const prepareFound = findFlattenedOption(entries, 'prepare')
        const prepareFn =
          prepareFound?.entry.kind === 'prop' && !prepareFound.overwrittenByUnread
            ? inlineHandlerFn(prepareFound.entry.node)
            : undefined
        const launches = !prepareFn || !everyReturn(prepareFn, ANSWERS_ITSELF)
        for (const opt of entries) {
          if (opt.kind === 'unread') {
            scan(opt.node, here)
            markUnknown(unreadPropNote(opt.node, where(path, label)), opt.node)
          } else if (opt.kind === 'accessor') {
            scan(opt.node, here)
            markUnknown(`could not statically read ${where(path, `${label}.${opt.name}`)}`, opt.node)
          } else if (opt === doneFound?.entry || opt.name === 'prepare') {
            if (opt.name === 'done' && !launches) continue
            scanStep(opt.node, here, 1, item.name)
            // What `prepare` returns may be `prepared(...)` or `answered(...)` with a change, as what `done` returns may.
            if (opt.name === 'prepare' && opt.kind === 'prop') {
              const prepareNode = ts.isPropertyAssignment(opt.node) ? opt.node.initializer : opt.node
              if (!isNothing(prepareNode)) {
                const prepareReturned = real(env, checker.getTypeAtLocation(prepareNode)).flatMap(
                  (fn) => returnedBy(fn) ?? [],
                )
                readAnswerReturns(prepareReturned, path, label, here, name, opt.node)
                handler(opt.node, here, path, label, name)
              }
            }
          } else if (opt.name !== 'work' || launches) {
            scan(opt.node, here, undefined, item.name)
          }
        }
        if (doneFound?.entry.kind === 'prop' && launches) {
          const doneNode = ts.isPropertyAssignment(doneFound.entry.node)
            ? doneFound.entry.node.initializer
            : doneFound.entry.node
          if (!isNothing(doneNode)) {
            const doneReturned = real(env, checker.getTypeAtLocation(doneNode)).flatMap((fn) => returnedBy(fn) ?? [])
            readAnswerReturns(doneReturned, path, label, here, name, doneFound.entry.node)
            handler(doneFound.entry.node, here, path, label, name)
          }
        }
        continue
      }
      scanStep(item.node, here, 1, name === 'answers' ? item.name : undefined)
      handler(item.node, here, path, label, name)
    }
    if (hasUnread) {
      for (const entry of handled) {
        if (entry.path === path && entry.table === name && !known.has(entry.on)) entry.unknown = true
      }
      if (name === 'answers') markUnreadAnswers(path, known)
    }
  }

  const propValue = (prop: TS.ObjectLiteralElementLike | undefined): TS.Node | undefined =>
    !prop || ts.isSpreadAssignment(prop) ? undefined : ts.isPropertyAssignment(prop) ? prop.initializer : prop.name
  /** The number a value is, where it is certain. */
  const numberOf = (node: TS.Node): number | undefined => {
    const [only, ...more] = heldTypes(node)
    return only?.isNumberLiteral() && !more.length ? only.value : undefined
  }
  /**
   * An option of a table entry: the entry written for it, or `'?'` where one written may be written over by an entry
   * after it that could not be read (a spread, a name worked out), which a label then does not say it is.
   */
  const optionOf = (entries: readonly FlattenedEntry[], key: string): FlattenedEntry | '?' | undefined => {
    const found = findFlattenedOption(entries, key)
    return found && (found.overwrittenByUnread ? '?' : found.entry)
  }
  /** Whether an entry of options could not be read, and may put any option there. */
  const anyUnread = (entries: readonly FlattenedEntry[]): boolean => entries.some((item) => item.kind === 'unread')
  /** What `from` names, where it is read as written: not where a getter beside it may write it. */
  const readFromLabel = (
    fromFound: FlattenedEntry | '?' | undefined,
    ownerLabel: string,
    besideGetter = false,
  ): string | undefined => {
    if (!fromFound) return undefined
    if (fromFound === '?') return 'from ?'
    const item = fromFound
    if (item.kind === 'accessor' || (item.kind === 'prop' && ts.isMethodDeclaration(item.node))) {
      noteUncertain(`could not statically read from in ${ownerLabel}`, item.node)
      return `from what ${nodeText(ts, item.node.name)} names`
    }
    const raw = propValue(item.node)
    if (!raw || isNothing(raw)) return undefined
    const resolved: ReturnType<typeof resolveStaticFrom> = besideGetter
      ? { kind: 'dynamic', display: unwrapTransparentOrFreeze(env, raw) ?? raw }
      : resolveStaticFrom(env, raw, spreadCache)
    if (resolved.kind === 'static') return resolved.keys.length ? `from ${resolved.keys.join(', ')}` : undefined
    noteUncertain(`could not statically read from in ${ownerLabel}`, raw)
    return `from what ${nodeText(ts, resolved.display)} names`
  }

  const readWhenPendingLabel = (found: FlattenedEntry | '?' | undefined, besideGetter: boolean): string | undefined => {
    if (!found) return undefined
    if (found === '?' || besideGetter || ts.isMethodDeclaration(found.node)) return 'whenPending ?'
    const raw = unwrapTransparentOrFreeze(env, propValue(found.node))!
    const types = heldTypes(raw)
    if (types.length) {
      if (types.every((m) => m.isStringLiteral() && m.value === 'restart')) return 'restart'
      if (
        types.every((m) => Boolean(m.flags & ts.TypeFlags.Undefined) || (m.isStringLiteral() && m.value === 'ignore'))
      )
        return undefined
    }
    return `whenPending ${shown(raw)}`
  }

  const readConcurrencyLabel = (found: FlattenedEntry | '?' | undefined, besideGetter: boolean): string | undefined => {
    if (!found) return undefined
    if (found === '?' || besideGetter || ts.isMethodDeclaration(found.node)) return 'concurrency ?'
    const raw = unwrapTransparentOrFreeze(env, propValue(found.node))!
    if (isNothing(raw)) return undefined
    const limit = numberOf(raw)
    return `concurrency ${limit ?? shown(raw)}`
  }

  /**
   * A timer's entry in its state's `arms`: what it is armed for, how it takes being armed again, and its `expired`.
   * `given` is its options as written, or, where what the table is handed made it, its call, whose options are what it
   * is given and which is one for each key where it is `each`.
   */
  const readArmEntry = (given: TS.Expression, entryName: string, path: string, made?: string): void => {
    const expired = expiredOf(timerKey(path, entryName))
    const armOpts = unwrapTransparentOrFreeze(env, made ? (given as TS.CallExpression).arguments[0] : given)
    let msLabel = 'ms at arm'
    let ignoredWhileArmed = false
    let keyed = made === 'each'
    if (armOpts && ts.isObjectLiteralExpression(armOpts)) {
      const entries = flattenObjectLiteral(env, armOpts, spreadCache)
      let hasAccessor = false
      for (const item of entries) {
        if (item.kind === 'prop' && item.name === 'expired') scanStep(item.node, expired, 0)
        else scan(item.node, expired)
        if (item.kind === 'unread') {
          noteUncertain(unreadPropNote(item.node, where(path, `arms.${entryName}`)), item.node)
          unreadHandler(expired)
        } else if (item.kind === 'accessor') {
          hasAccessor = true
          noteUncertain(`could not statically read ${where(path, `arms.${entryName}.${item.name}`)}`, item.node)
          unreadHandler(expired)
        }
      }
      // A duration given at arm only where no entry that could not be read may give one here.
      const afterOption = optionOf(entries, 'after')
      const after = afterOption === '?' ? undefined : unwrapTransparentOrFreeze(env, propValue(afterOption?.node))
      if (afterOption === '?' || (!afterOption && anyUnread(entries))) msLabel = 'after ?'
      else if (after && !isNothing(after))
        msLabel = ts.isNumericLiteral(after) ? `${after.text}ms` : nodeText(ts, after).replace(/\s+/g, ' ')
      // Ignored while armed only where that is all it can be.
      const whenArmedOption = optionOf(entries, 'whenArmed')
      const whenArmed =
        whenArmedOption && whenArmedOption !== '?' && whenArmedOption.kind === 'prop'
          ? unwrapTransparentOrFreeze(env, propValue(whenArmedOption.node))
          : undefined
      const whenArmedTypes = whenArmed ? heldTypes(whenArmed) : []
      if (whenArmedTypes.length && whenArmedTypes.every((m) => m.isStringLiteral() && m.value === 'ignore'))
        ignoredWhileArmed = true
      // One timer for each key it is armed with only where that is what `each` certainly says.
      const eachOption = optionOf(entries, 'each')
      const each =
        eachOption && eachOption !== '?' && eachOption.kind === 'prop' ? propValue(eachOption.node) : undefined
      const eachTypes = each ? heldTypes(unwrapTransparentOrFreeze(env, each) ?? each) : []
      if (
        eachTypes.length &&
        eachTypes.every((m) => m.flags & ts.TypeFlags.BooleanLiteral && checker.typeToString(m) === 'true')
      )
        keyed = true
      const expiredFound = findFlattenedOption(entries, 'expired')
      const expiredProp = expiredFound?.entry.node
      if (expiredFound?.entry.kind === 'accessor' || (!expiredFound && hasAccessor)) {
        handlerAt(path, `${entryName} (expired)`, 'arms').unknown = true
      } else if (expiredProp) {
        handler(expiredProp, expired, path, `${entryName} (expired)`, 'arms')
      }
      // An `expired` that may be `undefined`, or one of two functions, moves as each function it may be does.
      const expiredNode = expiredProp && (ts.isPropertyAssignment(expiredProp) ? expiredProp.initializer : expiredProp)
      const returned = expiredNode
        ? real(env, checker.getTypeAtLocation(expiredNode)).flatMap((each) => returnedBy(each) ?? [])
        : []
      if (returned.length) read(returned, path, `${entryName} (expired)`, expired, 'arms', expiredProp)
      if (expiredFound?.overwrittenByUnread) handlerAt(path, `${entryName} (expired)`, 'arms').unknown = true
    } else {
      const options = made ? (given as TS.CallExpression).arguments[0] : given
      if (options) scan(options, expired)
      if (armOpts && !isNothing(armOpts)) {
        // Options written elsewhere: what is read of them is what their type says, for the moves listed.
        unreadHandler(expired)
        noteUncertain(`could not statically read ${where(path, `arms.${entryName}`)}`, armOpts)
        const optionsType = checker.getTypeAtLocation(armOpts)
        if (optionsType.getProperty('after')) msLabel = `${nodeText(ts, armOpts).replace(/\s+/g, ' ')}.after`
        const expiredProp = optionsType.getProperty('expired')
        const returned = returnedBy(expiredProp && real(env, typeOf(env, expiredProp))[0])
        if (returned) read(returned, path, `${entryName} (expired)`, expired, 'arms', armOpts)
        if (expiredProp) handlerAt(path, `${entryName} (expired)`, 'arms').unknown = true
      }
    }
    const key = timerKey(path, entryName)
    const arm: StateGraph['arms'][number] = {
      name: entryName,
      in: path,
      kind: keyed ? 'each' : 'single',
      after: msLabel,
      whenArmed: ignoredWhileArmed ? 'ignore' : 'restart',
    }
    const existing = armKeys.indexOf(key)
    if (existing >= 0) arms[existing] = arm
    else {
      armKeys.push(key)
      arms.push(arm)
    }
  }

  const readSubstateEntry = (item: FlattenedEntry, path: string, here: Site): void => {
    const inner = item.node
    if (item.kind === 'unread') {
      if (ts.isSpreadAssignment(inner)) noteUncertain(spreadNote(inner, where(path, 'states')), inner)
      else noteUncertain(`could not statically read ${where(path, inner.name!.getText())}`, inner.name!)
      if (!isNonComputedProtoProp(env, inner)) dropArms((arm) => arm.in !== path && around(path, arm.in))
      hideTable(path, where(path, 'states'))
      scan(inner, here)
      return
    }
    if (item.kind === 'prop' && ts.isPropertyAssignment(inner)) {
      const subName = item.name
      const subInit = unwrapTransparentOrFreeze(env, inner.initializer)
      stateNodes.set(joinPath(path, subName), inner.name)
      if (subInit && ts.isObjectLiteralExpression(subInit)) {
        declarations(subInit, joinPath(path, subName))
      } else {
        noteUncertain(`could not statically read ${joinPath(path, subName)}`, inner)
        hideTable(joinPath(path, subName))
        scan(inner, handlersIn(joinPath(path, subName)))
      }
      return
    }
    if (item.kind === 'prop' && ts.isShorthandPropertyAssignment(inner)) {
      stateNodes.set(joinPath(path, inner.name.text), inner.name)
      noteUncertain(`could not statically read ${joinPath(path, inner.name.text)}`, inner)
      hideTable(joinPath(path, inner.name.text))
      scan(inner, handlersIn(joinPath(path, inner.name.text)))
      return
    }
    const subLabel = joinPath(path, item.name)
    noteUncertain(`could not statically read state ${subLabel}`, inner)
    hideTable(path, subLabel)
    scan(inner, here)
  }

  /**
   * The options a declaration is made with, by what made it: `follow`, `hold`, `start` and the state's own `write` and
   * `run` are handed one object, and so is a `load` of work; a load or a call that asks is handed whom it asks, the ask
   * and then its options.
   */
  const optionsOf = (
    call: TS.CallExpression,
    name: OwnKind | BuiltKind,
  ): { readonly own: boolean; readonly first?: TS.Node; readonly second?: TS.Node; readonly opts?: TS.Node } => {
    const given = call.arguments
    const firstArg = unwrapTransparentOrFreeze(env, given[0])
    const own =
      name !== 'loads' && name !== 'calls'
        ? true
        : given.length === 1 && Boolean(firstArg && ts.isObjectLiteralExpression(firstArg))
    if (own) return { own, ...(firstArg ? { opts: firstArg } : {}) }
    return {
      own,
      ...(given[0] ? { first: given[0] } : {}),
      ...(given[1] ? { second: given[1] } : {}),
      ...(given[2] ? { opts: unwrapTransparentOrFreeze(env, given[2]) ?? given[2] } : {}),
    }
  }

  /**
   * One declaration made by what its table, or its key, is handed: the entry `entryName` of a table, or the state's
   * own `write` or `run`, whose name is its key's.
   */
  const readDeclaration = (
    call: TS.CallExpression,
    name: OwnKind | BuiltKind,
    entryName: string,
    path: string,
    here: Site,
    entry: TS.Node,
  ): void => {
    const { own, first, second, opts } = optionsOf(call, name)
    const ownWork = name === 'write' || name === 'run'
    const entryLabel = where(path, ownWork ? name : `${name}.${entryName}`)
    const heardAt = HEARS[name]
    const heardKeys = Object.keys(heardAt)
    const labelOf = (heard: string): string => `${entryName} (${heard})`
    if (
      name === 'holds' &&
      own &&
      opts &&
      !ts.isObjectLiteralExpression(opts) &&
      !call.arguments.some((arg) => ts.isSpreadElement(arg))
    ) {
      const optsType = checker.getTypeAtLocation(opts)
      if (ts.isFunctionLike(opts) || (optsType.getCallSignatures().length > 0 && !optsType.getProperty('acquire'))) {
        scan(call.expression, here)
        scanHold(opts, here, 1)
        const alreadyPlaced = placed.some(
          (each) => each.path === path && each.kind === 'holds' && each.name === entryName && each.detail === '',
        )
        if (!alreadyPlaced) placed.push({ path, kind: 'holds', name: entryName, detail: '' })
        return
      }
    }
    if (
      (!own && (!first || !second)) ||
      !opts ||
      !ts.isObjectLiteralExpression(opts) ||
      call.arguments.some((arg) => ts.isSpreadElement(arg))
    ) {
      scan(call, here)
      noteUncertain(`could not statically read ${entryLabel}`, entry)
      unreadHandler(here, entryLabel)
      for (const heard of heardKeys) handlerAt(path, labelOf(heard), name).unknown = true
      return
    }
    scan(call.expression, here)
    if (first) scan(first, here)
    if (second) scan(second, here)
    const entries = flattenObjectLiteral(env, opts, spreadCache)
    let hasAccessor = false
    // What is spread into its options, or put there under a name worked out, may be what it hears with.
    for (const item of entries) {
      if (name === 'holds' && item.kind === 'prop' && (item.name === 'acquire' || item.name === 'update'))
        scanHold(item.node, here, item.name === 'acquire' ? 1 : 2)
      else if (item.kind === 'prop' && item.name in heardAt) scanStep(item.node, here, heardAt[item.name]!)
      else scan(item.node, here)
      if (item.kind === 'unread') {
        noteUncertain(unreadPropNote(item.node, entryLabel), item.node)
        unreadHandler(here, entryLabel)
      } else if (item.kind === 'accessor') {
        hasAccessor = true
        noteUncertain(`could not statically read ${where(path, `${name}.${entryName}.${item.name}`)}`, item.node)
        unreadHandler(here, entryLabel)
      }
    }
    /** What is written for an option, where it is read as written: not where a getter beside it may write it. */
    const written = (key: string): TS.Node | undefined => {
      const found = optionOf(entries, key)
      return found && found !== '?' && found.kind === 'prop' && !hasAccessor ? propValue(found.node) : undefined
    }
    if (name === 'starts') {
      const child = written('state')
      if (child) recordStarted(child)
    }
    const eachOption = name === 'calls' || name === 'holds' || ownWork ? undefined : optionOf(entries, 'each')
    const each = eachOption === '?' ? undefined : unwrapTransparentOrFreeze(env, propValue(eachOption?.node))
    const eachKey = each && !isNothing(each) ? each : undefined
    if (name === 'starts' && (eachKey || eachOption === '?')) eachStarts.add(`${path}\n${entryName}`)
    const helper = helperOf(call.expression)
    // The fields it is asked from, where it names any: `from []` names none, which is as good as leaving it out.
    const fromOption = name === 'calls' || ownWork ? undefined : optionOf(entries, 'from')
    const whenPendingOption = name === 'calls' && helper !== 'many' ? optionOf(entries, 'whenPending') : undefined
    const concurrencyOption =
      name === 'calls' && (helper === 'each' || helper === 'many') ? optionOf(entries, 'concurrency') : undefined
    const named = readFromLabel(fromOption, entryLabel, hasAccessor)
    const concurrency = readConcurrencyLabel(concurrencyOption, hasAccessor)
    const hasUnknownOption = eachOption === '?' || fromOption === '?'
    const parts = [eachOption === '?' ? 'each ?' : eachKey ? `each ${nodeText(ts, eachKey)}` : undefined, named].filter(
      (part): part is string => part !== undefined,
    )
    const depends =
      name === 'calls'
        ? [
            helper === 'each' ? 'each' : helper === 'many' ? 'many' : 'single',
            readWhenPendingLabel(whenPendingOption, hasAccessor),
            concurrency,
            anyUnread(entries) && whenPendingOption !== '?' && concurrencyOption !== '?' ? '?' : undefined,
          ]
            .filter((part): part is string => part !== undefined)
            .join(', ')
        : ownWork || (name === 'holds' && !named)
          ? anyUnread(entries)
            ? '?'
            : ''
          : parts.length
            ? anyUnread(entries) && !hasUnknownOption
              ? `${parts.join(', ')}, ?`
              : parts.join(', ')
            : anyUnread(entries)
              ? 'from ?'
              : 'once'
    const feature = name === 'follows' ? written('feature') : undefined
    const view = name === 'follows' ? written('view') : undefined
    const what =
      name === 'follows'
        ? `${feature ? nodeText(ts, unwrapTransparentOrFreeze(env, feature) ?? feature) : '?'} ${view ? nodeText(ts, unwrapTransparentOrFreeze(env, view) ?? view) : '?'}`
        : name === 'starts'
          ? undefined
          : own
            ? name === 'holds'
              ? undefined
              : 'work'
            : `${nodeText(ts, first!)} ${nodeText(ts, second!)}`
    const detail = [what, depends].filter(Boolean).join(', ')
    if (name === 'follows' || !own) {
      // A call that works out whom it asks asks each target its function may give, or one not read
      const aimed = name === 'calls' && first ? workedOut(first) : undefined
      const asked = name === 'follows' || !first || aimed ? undefined : staticTargetOf(first)
      const edgeTarget = name === 'follows' ? feature && staticString(feature) : asked?.target
      const askedKind =
        asked?.kind ?? (first && checker.getTypeAtLocation(first).getProperty('peer') ? 'peer' : 'system')
      const edgeName = name === 'follows' ? view && staticString(view) : staticString(second)
      const doneEntry = name === 'follows' ? undefined : findFlattenedOption(entries, 'done')
      const handledRefusals =
        doneEntry?.entry.kind === 'prop' && !doneEntry.overwrittenByUnread
          ? readHandledRefusals(doneEntry.entry.node)
          : undefined
      if (aimed === 'unread') noteUncertain(`dynamic target in ${entryLabel} ${first!.getText()}`, first)
      const targets: readonly (WorkedOut | undefined)[] =
        aimed === undefined || aimed === 'unread'
          ? [edgeTarget !== undefined ? { target: edgeTarget, kind: askedKind } : undefined]
          : aimed
      for (const each of targets) {
        const edge: GraphEdge = {
          kind: name === 'follows' ? 'follow' : name === 'loads' ? 'load' : 'call',
          ...(each !== undefined ? { target: each.target } : {}),
          ...(name !== 'follows' ? { targetKind: each?.kind ?? askedKind } : {}),
          ...(edgeName !== undefined ? { name: edgeName } : {}),
          fromState: path,
          ...(handledRefusals !== undefined ? { handledRefusals } : {}),
          ...atNode(call),
        }
        edges.push(edge)
        if (name === 'calls') edgeCalls.set(edge, timerKey(path, entryName))
      }
    }
    // An entry a builder returns in more than one place is listed once for each way it is written.
    const listed = name === 'follows' ? follows : name === 'loads' ? loads : undefined
    const line = `${entryName}${path ? ` in ${path}` : ''}: ${detail}`
    if (listed && !listed.includes(line)) listed.push(line)
    const key = timerKey(path, entryName)
    if (name === 'calls' && !callLines.some((each) => each.key === key && each.line === line))
      callLines.push({ key, line })
    const alreadyPlaced = placed.some(
      (each) => each.path === path && each.kind === name && each.name === entryName && each.detail === detail,
    )
    if (name !== 'starts' && !alreadyPlaced) placed.push({ path, kind: name, name: entryName, detail })
    // What a follow or a load delivers may not ask it again while its state stays active
    if (name === 'follows' || name === 'loads') {
      const asked = askedFrom(env, spreadCache, fromOption === '?' ? '?' : propValue(fromOption?.node))
      const argsOption = optionOf(entries, 'args')
      const asking = askingOf(env, argsOption === '?' ? '?' : propValue(argsOption?.node))
      const declaration = `${name === 'follows' ? 'follow' : 'load'} ${entryName}${path ? ` in ${path}` : ''}`
      // The field it is declared for each key of: its name where `each` surely names one field, else unread.
      const eachTypes = eachKey ? heldTypes(eachKey) : []
      const eachField =
        eachOption === '?' || eachKey
          ? eachTypes.length === 1 && eachTypes[0]!.isStringLiteral()
            ? eachTypes[0]!.value
            : '?'
          : undefined
      for (const heard of heardKeys) {
        const found = findFlattenedOption(entries, heard)
        // What fails as it runs gives no edit (`failing`).
        if (found?.entry.kind !== 'prop' || failing?.has(found.entry.node)) continue
        for (const circle of circlesOf(env, spreadCache, {
          declaration,
          heard,
          declaring: path,
          asked,
          asking,
          each: eachField,
          written: found.entry.node,
        }))
          if (!circles.some((each) => each.message === circle.message && each.node === circle.node))
            circles.push(circle)
      }
    }
    for (const hears of heardKeys) {
      const found = findFlattenedOption(entries, hears)
      const heard = found?.entry.node
      if (found?.entry.kind === 'accessor' || (!found && hasAccessor)) {
        handlerAt(path, labelOf(hears), name).unknown = true
      } else if (heard) {
        handler(heard, here, path, labelOf(hears), name)
      }
      // One that may be `undefined`, or one of two functions, moves as each function it may be does.
      const heardNode = heard && (ts.isPropertyAssignment(heard) ? heard.initializer : heard)
      const returned = heardNode
        ? real(env, checker.getTypeAtLocation(heardNode)).flatMap((fnType) => {
            const by = returnedBy(fnType)
            return by ? [by] : []
          })
        : []
      if (returned.length) read(returned.flat(), path, labelOf(hears), here, name, heard)
      if (found?.overwrittenByUnread) handlerAt(path, labelOf(hears), name).unknown = true
    }
  }

  /** An entry of a table of declarations its builder returns: one made by what the table is handed, or unread. */
  const readTableEntry = (
    entry: TS.ObjectLiteralElementLike,
    name: BuiltKind,
    made: TableFn,
    path: string,
    here: Site,
    unreadEntries: () => void,
  ): void => {
    // What a table builder returns is read entry by entry as it is written: a spread in it is not read, whatever it is.
    if (ts.isSpreadAssignment(entry)) {
      noteUncertain(
        `spread in ${where(path, name)} could not be statically read: write each of its entries out, made by what ${name} is handed`,
        entry,
      )
      unreadEntries()
      scan(entry, here)
      return
    }
    const entryName = entry.name ? propName(env, entry.name) : undefined
    const proto = isNonComputedProtoProp(env, entry)
    // What a call declares runs once it is called: its `args` as it is, and its `progress` and `done` after.
    if (name === 'calls' && entryName !== undefined && !proto) {
      declareCall(path, entryName)
      callNodes.set(timerKey(path, entryName), entry.name!)
    }
    const at = name === 'calls' && entryName !== undefined && !proto ? calledOf(timerKey(path, entryName)) : here
    if (
      proto ||
      !ts.isPropertyAssignment(entry) ||
      !ts.isCallExpression(entry.initializer) ||
      entryName === undefined ||
      !madeByHelper(env, entry.initializer.expression, made, name, spreadCache)
    ) {
      noteUncertain(
        `could not statically read ${where(path, `${name}.${entryName ?? (entry.name ? entry.name.getText() : '?')}`)}`,
        entry,
      )
      if (entryName !== undefined) {
        unreadHandler(at, where(path, `${name}.${entryName}`))
        for (const heard of Object.keys(HEARS[name])) handlerAt(path, `${entryName} (${heard})`, name).unknown = true
      } else unreadEntries()
      scan(entry, at)
      return
    }
    readDeclaration(entry.initializer, name, entryName, path, at, entry)
  }

  /**
   * A state's `arms`: a table of its timers by name, or a builder returning one, each of whose entries is made by what
   * it is handed; an entry of a table written out is an object or named.
   */
  const readArmsTable = (made: TS.Node | undefined, property: TS.Node, path: string): void => {
    const unplaced = someExpiredIn(path)
    // What could not be read may name a timer the type does not, whose expired may go anywhere while it is active.
    const unreadTimers = (): void => {
      for (const timer of declaredTimers) if (timer.within === path) unreadHandler(expiredOf(timer.key))
      unreadHandler(unplaced, where(path, 'arms'))
    }
    const built = builderOf(property, made)
    const tables = built ? built.returned : [made && ts.isObjectLiteralExpression(made) ? made : undefined]
    const unread = tables.find((table) => !table || !ts.isObjectLiteralExpression(table))
    if (unread !== undefined || tables.includes(undefined)) {
      noteUncertain(`could not statically read ${where(path, 'arms')}`, unread ?? made ?? property)
      dropArms((arm) => arm.in === path)
      unreadTimers()
      scan(property, unplaced)
      return
    }
    for (const table of tables as TS.ObjectLiteralExpression[])
      for (const item of flattenObjectLiteral(env, table, spreadCache)) {
        if (item.kind === 'unread') {
          noteUncertain(unreadPropNote(item.node, where(path, 'arms')), item.node)
          if (!isNonComputedProtoProp(env, item.node)) dropArms((arm) => arm.in === path)
          unreadTimers()
          scan(item.node, unplaced)
          continue
        }
        timerNodes.set(timerKey(path, item.name), item.node.name)
        // A timer written where the definition's type names none (a spread of `any` beside it makes that type `any`)
        // is declared by what is written.
        if (!byTimerKey.has(timerKey(path, item.name))) {
          const entry: TimerEntry = { key: timerKey(path, item.name), name: item.name, within: path }
          // In the place of its state among the states the shape declares, as the type would have put it.
          const later = declaredTimers.findIndex((timer) => declared.indexOf(timer.within) > declared.indexOf(path))
          declaredTimers.splice(later < 0 ? declaredTimers.length : later, 0, entry)
          byTimerKey.set(entry.key, entry)
        }
        const expired = byTimerKey.has(timerKey(path, item.name)) ? expiredOf(timerKey(path, item.name)) : unplaced
        const call = built && ts.isPropertyAssignment(item.node) ? unwrapParens(ts, item.node.initializer) : undefined
        const madeBy =
          call &&
          ts.isCallExpression(call) &&
          !call.arguments.some((arg) => ts.isSpreadElement(arg)) &&
          madeByHelper(env, call.expression, built!.fn, 'arms', spreadCache)
            ? helperOf(call.expression)
            : undefined
        if (item.kind === 'accessor' || !ts.isPropertyAssignment(item.node) || (built && !madeBy)) {
          noteUncertain(`could not statically read ${where(path, `arms.${item.name}`)}`, item.node)
          dropArms((_, key) => key === timerKey(path, item.name))
          unreadHandler(expired)
          handlerAt(path, `${item.name} (expired)`, 'arms').unknown = true
          scan(item.node, expired)
          continue
        }
        readArmEntry(madeBy ? (call as TS.CallExpression) : item.node.initializer, item.name, path, madeBy)
      }
  }

  /** A state's own `write` or `run`: what its key is handed makes it, from one object written out. */
  const readOwnWork = (made: TS.Node | undefined, property: TS.Node, name: OwnKind, path: string, here: Site): void => {
    const built = builderOf(property, made)
    const calls = built?.returned.filter((body): body is TS.CallExpression =>
      Boolean(body && ts.isCallExpression(body) && madeByHelper(env, body.expression, built.fn, name, spreadCache)),
    )
    if (!built || !calls || calls.length !== built.returned.length) {
      noteUncertain(`could not statically read ${where(path, name)}`, made ?? property)
      unreadHandler(here, where(path, name))
      for (const heard of Object.keys(HEARS[name])) handlerAt(path, `${name} (${heard})`, name).unknown = true
      scan(property, here)
      return
    }
    for (const call of calls) readDeclaration(call, name, name, path, here, property)
  }

  const declarations = (object: TS.ObjectLiteralExpression, path: string): void => {
    const here = handlersIn(path)
    for (const item of flattenObjectLiteral(env, object, spreadCache)) {
      if (item.kind === 'unread') {
        if (!isNonComputedProtoProp(env, item.node)) dropArms((arm) => around(path, arm.in))
        if (ts.isSpreadAssignment(item.node)) {
          noteUncertain(spreadNote(item.node, path || 'definition'), item.node)
          hideTable(path)
          scan(item.node.expression, here)
        } else {
          noteUncertain(unreadPropNote(item.node, path || 'definition'), item.node.name!)
          hideTable(path)
          scan(item.node, here)
        }
        continue
      }
      if (item.kind === 'accessor') {
        noteUncertain(`could not statically read ${where(path, item.name)}`, item.node)
        hideTable(path, where(path, item.name))
        scan(item.node, here)
        continue
      }
      const property = item.node
      const name = item.name
      const made = ts.isPropertyAssignment(property) ? unwrapTransparentOrFreeze(env, property.initializer) : undefined
      // `undefined` written under a name is nothing written there.
      if (made && isNothing(made)) continue
      if (name === 'on' || name === 'internal' || name === 'answers') {
        readHandlerTable(made, here, path, name, property)
        continue
      }
      if (name === 'exit') {
        // An `exit` returns nothing the kernel reads: it moves nowhere, and what it does is told, raised, armed or
        // started.
        const at = leaving(here)
        exitOf.add(property)
        // One not written out here may raise anything as the state is left.
        if (!inlineHandlerFn(property)) raisesInMoves(path).add('*')
        const stepFn = unreadBy(property, at, false, where(path, name))
        if (stepFn) nudges.inspectHandler(stepFn.body!, property, path, name)
        scanStep(property, at, 0)
        continue
      }
      if (name === 'entered' || name === 'setup') {
        // Run inside the move that enters its state: what it raises is raised in that move, and it moves as a handler
        // does, once the move has entered everything; where it moves nowhere it is said to change the data only. A
        // `setup` is the contract's, which the door refuses: it is the `entered` the door makes, and is read as one.
        setupOf.set(property, path)
        if (!inlineHandlerFn(property)) raisesInMoves(path).add('*')
        handlerAt(path, 'entered', 'entered')
        scanStep(property, here, 0)
        handler(property, here, path, 'entered', 'entered')
        continue
      }
      if (name === 'write' || name === 'run') {
        readOwnWork(made, property, name, path, here)
        continue
      }
      if (name === 'arms') {
        readArmsTable(made, property, path)
        continue
      }
      if (name === 'initial') {
        readInitials.add(path)
        // `{ initial }` is read as `initial: initial` is.
        const given = ts.isShorthandPropertyAssignment(property) ? property.name : made
        const propType = checker.getTypeAtLocation(ts.isPropertyAssignment(property) ? property.initializer : property)
        const isFnInitial =
          ts.isMethodDeclaration(property) ||
          Boolean(given && isInlineFn(ts, given)) ||
          real(env, propType).some((k) => k.getCallSignatures().length > 0)
        const initialHost: ReadInitialHost = {
          env,
          cache: spreadCache,
          strict: Boolean(options?.strict),
          library,
          path,
          addInitial: (target, literalNode) => {
            const kids = childrenOf.get(path)
            if (literalNode && kids && kids.size > 0 && !kids.has(target)) {
              if (initialOf.get(path) === 'any') return
              initialOf.set(path, 'any')
              noteUncertain(
                `could not statically read ${where(path, 'initial')} (undeclared state '${target}')`,
                literalNode,
              )
              return
            }
            const cur = initialOf.get(path)
            if (cur === 'any') return
            if (!cur) initialOf.set(path, [target])
            else if (!cur.includes(target)) initialOf.set(path, [...cur, target])
          },
          markAny: (reason, node) => {
            if (initialOf.get(path) === 'any') return
            initialOf.set(path, 'any')
            noteUncertain(reason, node)
          },
        }
        // An `initial` given as a value is read where it is written, as one a function returns is.
        if (!isFnInitial && given && ts.isExpression(given)) readValueNames(given, initialHost)
        if (isFnInitial) {
          const fn = ts.isMethodDeclaration(property)
            ? property.body
              ? property
              : undefined
            : given && isInlineFn(ts, given)
              ? given
              : namedFunction(
                  env,
                  ts.isShorthandPropertyAssignment(property)
                    ? checker.getShorthandAssignmentValueSymbol(property)
                    : made && ts.isIdentifier(made)
                      ? checker.getSymbolAtLocation(made)
                      : undefined,
                )
          if (!fn) {
            initialOf.set(path, 'any')
            noteUncertain(
              `could not statically read ${where(path, 'initial')}: ${shown(property)} is ${checker.typeToString(propType)}, not a function written out; write it out, or name a function declared with its body`,
              property,
            )
          } else {
            readInitialWritten(fn, initialHost)
          }
        }
        scan(property, here)
        continue
      }
      if (name === 'states') {
        if (!made || !ts.isObjectLiteralExpression(made)) {
          noteUncertain(`could not statically read ${where(path, 'states')}`, property)
          hideTable(path, where(path, 'states'))
          scan(property, here)
          continue
        }
        for (const inner of flattenObjectLiteral(env, made, spreadCache)) readSubstateEntry(inner, path, here)
        continue
      }
      if (!isBuiltKind(name)) {
        scan(property, here)
        continue
      }
      // What a table of declarations hears with, where it is not read: what the state hears while it is the case.
      const unreadEntries = (): void => {
        unreadHandler(here, where(path, name))
        for (const entry of heardByType)
          if (entry.path === path && entry.table === name) handlerAt(entry.path, entry.on, entry.table).unknown = true
      }
      // Each table the builder may return is read entry by entry, as it is written.
      const built = builderOf(property, made)
      const unread = built?.returned.find((table) => !table || !ts.isObjectLiteralExpression(table))
      if (!built || unread !== undefined || built.returned.includes(undefined)) {
        noteUncertain(`could not statically read ${where(path, name)}`, unread ?? made ?? property)
        unreadEntries()
        scan(property, here)
        continue
      }
      for (const table of built.returned as TS.ObjectLiteralExpression[])
        for (const entry of table.properties) readTableEntry(entry, name, built.fn, path, here, unreadEntries)
    }
  }

  const inlineDef = Boolean(literal && ts.isObjectLiteralExpression(literal))
  if (inlineDef) {
    declarations(literal as TS.ObjectLiteralExpression, '')
  } else {
    noteUncertain(
      'definition is not an inline object literal; reaches, follows, loads, calls, and arms could not be scanned',
      literal ?? callNode,
    )
    hidden('')
  }
  for (const { at, label, node, of } of unreadUses) {
    if (of !== 'calls' && hasTimerAround(at.state))
      noteUncertain(`could not statically read which timers ${label} arms`, node)
    if (of !== 'timers' && hasCallAround(at.state))
      noteUncertain(`could not statically read which calls ${label} calls`, node)
  }
  for (const typed of typedMoves) {
    if (readWhole.get(typed.key)) continue
    for (const target of typed.to) {
      typed.at.moves.add(target)
      typed.entry.to.add(target)
    }
  }
  // An `initial` not read where it is written is what its type says.
  for (const [path, typed] of initialByType) {
    if (readInitials.has(path)) continue
    if (typed.note) noteUncertain(typed.note, typed.node)
    const cur = initialOf.get(path)
    if (typed.names === 'any' || cur === 'any') initialOf.set(path, 'any')
    else initialOf.set(path, [...new Set([...(cur ?? []), ...typed.names])])
  }
  // In the order the states are declared in.
  const readInitialOf = new Map(initialOf)
  initialOf.clear()
  for (const path of [...initialByType.keys(), ...readInitialOf.keys()])
    if (readInitialOf.has(path)) initialOf.set(path, readInitialOf.get(path)!)
  // What is heard in a part that could not be read goes where nothing read says: each handler its type names there,
  // and each timer's `expired`.
  for (const h of hiddenPaths) {
    for (const each of heardByType) if (around(h, each.path)) handlerAt(each.path, each.on, each.table).unknown = true
    for (const timer of declaredTimers)
      if (around(h, timer.within)) handlerAt(timer.within, `${timer.name} (expired)`, 'arms').unknown = true
  }

  // What fails as it runs is read once where each handler moves is: the definition is read again without it.
  if (failing === undefined) {
    const found = failingIn()
    if (found.size)
      return analyseState(
        env,
        options,
        title,
        shape,
        events,
        asks,
        askRefuses,
        def,
        literal,
        library,
        file,
        source,
        callNode,
        spreadCache,
        found,
      )
  }
  settleBegun()
  const { liveStates, liveTimers, liveCalls } = computeReachability(
    declared,
    declaredTimers,
    declaredCalls,
    initialOf,
    sites,
  )
  const caused = computeDeadCauses(
    declared,
    declaredTimers,
    declaredCalls,
    byTimerKey,
    byCallKey,
    liveStates,
    liveTimers,
    liveCalls,
    sites,
    stateNodes,
    timerNodes,
    callNodes,
  )
  const collectHeldBack = (): Array<{ readonly message: string; readonly node: TS.Node | undefined }> => {
    if (!inlineDef) return []
    const { liveStates: knownLiveStates, ran } = computeReachability(
      declared,
      declaredTimers,
      declaredCalls,
      initialOf,
      sites,
      false,
    )
    const suppressed = new Set(declared.filter((name) => liveStates.has(name) && !knownLiveStates.has(name)))
    const by = [...new Set([...ran].flatMap((at) => [...at.anywhereBy]))].join(', ')
    return [...suppressed]
      .filter((name) => !suppressed.has(name.slice(0, Math.max(0, name.lastIndexOf('.')))))
      .map((name) => ({
        message: `${name} may be entered by ${by}, which could not be read`,
        node: stateNodes.get(name),
      }))
  }
  const heldBack = collectHeldBack()

  const moves = handled
    .filter((each) => each.to.size)
    .map((each) => ({ from: each.path || 'anywhere', on: each.on, to: [...each.to] }))
  const stays = handled.filter((each) => !each.to.size && !each.unknown).map((each) => where(each.path, each.on))
  const unknownSeen = new Set<string>()
  const unknown: Array<{ readonly from: string; readonly on: string }> = []
  for (const each of handled) {
    if (!each.unknown) continue
    const from = each.path || 'anywhere'
    const key = `${from}\0${each.on}`
    if (unknownSeen.has(key)) continue
    unknownSeen.add(key)
    unknown.push({ from, on: each.on })
  }
  const initials: Record<string, readonly string[] | 'any'> = Object.fromEntries(initialOf)
  const startsStates = startsDeclared.map(({ name, within }) => {
    const each = eachStarts.has(`${within}\n${name}`) ? ' (each)' : ''
    placed.push({ path: within, kind: 'starts', name: `${name}${each}`, detail: '' })
    return `${name}${each}${within ? ` in ${within}` : ''}`
  })
  const reaches = [...reachesSet]
  const findings: GraphFinding[] = []
  const addFinding = (kind: GraphFinding['kind'], message: string, node?: TS.Node): void => {
    findings.push({ kind, ...atNode(node), message })
  }
  if (!unreadEvents) {
    for (const taken of events) if (!takes.has(taken)) addFinding('defect', `nothing takes ${taken}`, callNode)
  }
  if (!unreadAsks) {
    for (const taken of asks) if (!takes.has(taken)) addFinding('defect', `nothing takes ${taken}`, callNode)
  }
  for (const entry of caused) addFinding('defect', entry.message, entry.node)
  for (const circle of circles) addFinding(circle.kind, circle.message, circle.node)
  for (const [note, node] of uncertain) addFinding('uncertain', note, node)
  for (const entry of heldBack) addFinding('uncertain', entry.message, entry.node)
  for (const entry of nudges.finish()) {
    if (liveStates.has(entry.path)) addFinding('advisory', entry.message, entry.node)
  }

  const hasUnreadSite = [...sites.values()].some(
    (at) =>
      at.anywhere ||
      (at.armsAround && hasTimerAround(at.state)) ||
      (at.armsWithin && hasTimerWithin(at.state)) ||
      (at.callsAround && hasCallAround(at.state)) ||
      (at.callsWithin && hasCallWithin(at.state)),
  )
  const hasDynamicInitial = [...initialOf.values()].some((init) => init === 'any')
  const complete = uncertain.size === 0 && !hasUnreadSite && !unknown.length && !hasDynamicInitial

  // A timer nothing can arm is said by its finding, and is not among what the state arms.
  const armed = arms.filter((_, i) => liveTimers.has(armKeys[i]!))
  // A timer that can be armed and whose entry was not read is named without what its entry says.
  const unreadArmed = declaredTimers
    .filter((timer) => liveTimers.has(timer.key) && !armKeys.includes(timer.key))
    .map((timer) => ({ name: timer.name, in: timer.within }))

  const eventHandlers = heardByType
    .filter((e) => e.table === 'on')
    .map((e) => ({ name: e.on, in: e.path, reachable: liveStates.has(e.path) }))
  const answerHandlers: Array<{ readonly name: string; readonly in: string; readonly reachable: boolean }> = []
  for (const [path, askNames] of answersByPath) {
    const reachable = liveStates.has(path)
    for (const askName of askNames) answerHandlers.push({ name: askName, in: path, reachable })
  }

  // An edge a call makes is made once the call can be called, and any other once its state can be the case.
  const taggedEdges: GraphEdge[] = edges.map((e) => {
    const call = edgeCalls.get(e)
    return (call === undefined ? liveStates.has(e.fromState) : liveCalls.has(call)) ? e : { ...e, reachable: false }
  })
  // A call nothing can call is said by its finding, and is not among what the state calls.
  const called = callLines.filter((each) => liveCalls.has(each.key)).map((each) => each.line)
  const placedLive = placed.filter((each) => each.kind !== 'calls' || liveCalls.has(timerKey(each.path, each.name)))

  return {
    title,
    states: declared,
    initials,
    moves,
    stays,
    unknown,
    answers,
    starts: startsStates,
    follows,
    loads,
    calls: called,
    arms: armed,
    unreadArms: unreadArmed,
    reaches,
    edges: taggedEdges,
    events: eventHandlers,
    answerHandlers,
    askRefuses,
    ...(startedChildrenSet.size ? { startedChildren: [...startedChildrenSet] } : {}),
    ...(selfEventsSet.size ? { selfEvents: [...selfEventsSet] } : {}),
    ...(reportedEventsSet.size ? { reportedEvents: [...reportedEventsSet] } : {}),
    location: atNode(callNode),
    findings,
    complete,
    text: graphText({
      title,
      childrenOf,
      initialOf,
      handled,
      placed: placedLive,
      arms: armed,
      reaches,
      findings: findings.map((entry) => (entry.kind === 'advisory' ? `[advisory] ${entry.message}` : entry.message)),
    }),
  }
}

const unwrapTypeParens = (ts: GraphEnv['ts'], node: TS.TypeNode | undefined): TS.TypeNode | undefined => {
  let cur = node
  while (cur && ts.isParenthesizedTypeNode(cur)) cur = cur.type
  return cur
}

const isInlineShape = (env: GraphEnv, titleNode: TS.TypeNode | undefined, shapeType: TS.Type): boolean => {
  const { ts } = env
  const unwrapped = unwrapTypeParens(ts, titleNode)
  if (unwrapped && !ts.isTypeQueryNode(unwrapped)) return ts.isTypeLiteralNode(unwrapped)
  if (shapeType.aliasSymbol || !(shapeType.flags & ts.TypeFlags.Object)) return false
  if (!((shapeType as TS.ObjectType).objectFlags & ts.ObjectFlags.Anonymous)) return false
  return (
    !shapeType.symbol || Boolean(shapeType.symbol.flags & (ts.SymbolFlags.TypeLiteral | ts.SymbolFlags.ObjectLiteral))
  )
}

const propertyBindingName = (ts: GraphEnv['ts'], name: TS.PropertyName): string | undefined =>
  (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text.trim() && !/[\r\n]/.test(name.text)
    ? name.text
    : undefined

interface Binding {
  readonly name: string
  readonly anchor: TS.Node
}

const unwrapExpressionAncestors = (ts: GraphEnv['ts'], node: TS.Node): TS.Node => {
  let cur = node
  while (cur.parent) {
    const p = cur.parent
    if (
      (ts.isParenthesizedExpression(p) ||
        ts.isAsExpression(p) ||
        ts.isTypeAssertionExpression(p) ||
        ts.isSatisfiesExpression(p) ||
        ts.isNonNullExpression(p)) &&
      p.expression === cur
    )
      cur = p
    else break
  }
  return cur
}

const bindingOf = (ts: GraphEnv['ts'], node: TS.Node): Binding | undefined => {
  const cur = unwrapExpressionAncestors(ts, node)
  const parent = cur.parent as TS.Node | undefined
  if (!parent) return undefined
  if (ts.isVariableDeclaration(parent) && parent.initializer === cur && ts.isIdentifier(parent.name))
    return { name: parent.name.text, anchor: parent }
  if (ts.isExportAssignment(parent) && !parent.isExportEquals && parent.expression === cur)
    return { name: 'default', anchor: parent }
  if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) && parent.initializer === cur) {
    const name = propertyBindingName(ts, parent.name)
    return name ? { name, anchor: parent } : undefined
  }
  return undefined
}

const functionBindingOf = (ts: GraphEnv['ts'], fn: TS.SignatureDeclaration): Binding | undefined => {
  if (ts.isFunctionDeclaration(fn)) {
    if (fn.name) return { name: fn.name.text, anchor: fn }
    return fn.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
      ? { name: 'default', anchor: fn }
      : undefined
  }
  if (ts.isMethodDeclaration(fn) || ts.isGetAccessorDeclaration(fn)) {
    const name = propertyBindingName(ts, fn.name)
    return name ? { name, anchor: fn } : undefined
  }
  if (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))
    return (
      bindingOf(ts, fn) ?? (ts.isFunctionExpression(fn) && fn.name ? { name: fn.name.text, anchor: fn } : undefined)
    )
  return undefined
}

const enclosingBinding = (ts: GraphEnv['ts'], callNode: TS.CallExpression): Binding | undefined => {
  const direct = bindingOf(ts, callNode)
  if (direct) return direct
  const cur = unwrapExpressionAncestors(ts, callNode)
  const parent = cur.parent as TS.Node | undefined
  if (!parent) return undefined
  if (ts.isArrowFunction(parent) && parent.body === cur) return functionBindingOf(ts, parent)
  if (ts.isReturnStatement(parent) && parent.expression === cur) {
    const fn = enclosingFunction(ts, parent)
    return fn ? functionBindingOf(ts, fn) : undefined
  }
  return undefined
}

const scopePartOf = (ts: GraphEnv['ts'], node: TS.Node): Binding | undefined => {
  if (ts.isFunctionLike(node)) return functionBindingOf(ts, node)
  if (ts.isClassDeclaration(node)) {
    if (node.name) return { name: node.name.text, anchor: node }
    return node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
      ? { name: 'default', anchor: node }
      : undefined
  }
  if (ts.isClassExpression(node))
    return bindingOf(ts, node) ?? (node.name ? { name: node.name.text, anchor: node } : undefined)
  if (ts.isModuleDeclaration(node))
    return ts.isIdentifier(node.name) ? { name: node.name.text, anchor: node } : undefined
  if (ts.isVariableDeclaration(node))
    return ts.isIdentifier(node.name) ? { name: node.name.text, anchor: node } : undefined
  if (ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) {
    const name = propertyBindingName(ts, node.name)
    return name ? { name, anchor: node } : undefined
  }
  if (ts.isExportAssignment(node) && !node.isExportEquals) return { name: 'default', anchor: node }
  return undefined
}

const qualifiedBindingTitle = (ts: GraphEnv['ts'], binding: Binding): string => {
  const parts = [binding.name]
  let cur = binding.anchor.parent as TS.Node | undefined
  while (cur) {
    const part = scopePartOf(ts, cur)
    if (part) {
      parts.push(part.name)
      cur = part.anchor.parent as TS.Node | undefined
    } else {
      cur = cur.parent as TS.Node | undefined
    }
  }
  return parts.reverse().join('.')
}

interface PendingState {
  title: string
  /** Whether its shape is written inline, so that its title is where it is bound, or the shape's text where nothing binds it. */
  readonly inline: boolean
  readonly qualified: string | undefined
  readonly shapeType: TS.Type
  readonly events: string[]
  readonly asks: string[]
  readonly askRefuses: Readonly<Record<string, readonly string[]>>
  readonly defType: TS.Type
  readonly arg: TS.Expression
  readonly stateFile: TS.SourceFile | undefined
  readonly node: TS.CallExpression
}

const disambiguateTitles = (entries: PendingState[]): void => {
  for (let changed = true; changed;) {
    changed = false
    const counts = new Map<string, number>()
    for (const entry of entries) counts.set(entry.title, (counts.get(entry.title) ?? 0) + 1)
    for (const entry of entries) {
      if (entry.qualified !== undefined && entry.title !== entry.qualified && counts.get(entry.title)! > 1) {
        entry.title = entry.qualified
        changed = true
      }
    }
  }
  const counts = new Map<string, number>()
  for (const entry of entries) counts.set(entry.title, (counts.get(entry.title) ?? 0) + 1)
  const used = new Set(entries.map((entry) => entry.title))
  const nextIndex = new Map<string, number>()
  // Inline ones still sharing a title, bound or not, are numbered in source order. A named shape is its name.
  for (const entry of entries) {
    if (!entry.inline || counts.get(entry.title)! <= 1) continue
    const base = entry.title
    let n = nextIndex.get(base) ?? 1
    while (used.has(`${base} (${n})`)) n++
    const candidate = `${base} (${n})`
    nextIndex.set(base, n + 1)
    used.add(candidate)
    entry.title = candidate
  }
}

const readAskRefuses = (env: GraphEnv, askType: TS.Type | undefined): Readonly<Record<string, readonly string[]>> => {
  const { ts } = env
  const askRefuses: Record<string, readonly string[]> = {}
  if (!askType) return askRefuses
  for (const prop of askType.getProperties()) {
    const refusesProp = typeOf(env, prop).getProperty('refuses')
    if (!refusesProp) continue
    const names = new Set<string>()
    for (const member of members(typeOf(env, refusesProp))) {
      if (member.isStringLiteral()) names.add(member.value)
      else if (member.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))
        member.getProperties().forEach((p) => names.add(p.name))
    }
    if (names.size) askRefuses[prop.name] = [...names].sort()
  }
  return askRefuses
}

/** Discovers and analyses every state definition in a single `SourceFile`. */
/** A definition the package's `state` or `defineNet` makes, as it is found in a file. */
export interface FoundDefinition {
  /** The call that makes it, handed the definition. */
  readonly node: TS.CallExpression
  /** The package's file that declares its `State`, and what it is a `State` of: its shape, its events and its asks. */
  readonly made: { readonly library: TS.SourceFile; readonly args: readonly TS.Type[] }
  /** The directive written before it that silences the compiler there, where one is: its graph is not read. */
  readonly suppressed?: string
}

/**
 * Every definition made in a file, in the order they are written, inside one another included but for those inside one
 * a directive silences the compiler for. A call is one when what it makes is the package's `State` and what it calls
 * is the package's builder, or a function a declaration file says takes its definition: not by what it is handed.
 */
export const findDefinitions = (env: GraphEnv, source: TS.SourceFile): readonly FoundDefinition[] => {
  const { ts, checker } = env
  const found: FoundDefinition[] = []
  const visit = (node: TS.Node): void => {
    if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const made = stateTypeOf(env, checker.getTypeAtLocation(node))
      if (made && isStateBuilderCall(env, node, made.library)) {
        const suppressed = leadingSuppressDirective(ts, source, node)
        found.push(suppressed ? { node, made, suppressed } : { node, made })
        if (suppressed) return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

export const analyseFile = (
  env: GraphEnv,
  file: string,
  source: TS.SourceFile,
  options?: GraphOptions,
): readonly StateGraph[] => {
  const { ts, checker } = env
  const pending: PendingState[] = []
  const spreadCaches = new Map<TS.SourceFile | undefined, SpreadCache>()
  const spreadCacheFor = (stateFile: TS.SourceFile | undefined): SpreadCache => {
    let cache = spreadCaches.get(stateFile)
    if (!cache) {
      cache = createSpreadCache(stateFile)
      spreadCaches.set(stateFile, cache)
    }
    return cache
  }
  for (const { node, made, suppressed } of findDefinitions(env, source)) {
    const stateFile = made.library
    if (suppressed) {
      const pos = source.getLineAndCharacterOfPosition(node.getStart(source))
      options?.onSkipped?.({
        kind: 'uncertain',
        file,
        line: pos.line + 1,
        column: pos.character + 1,
        message: `suppressed by ${suppressed} directive`,
      })
      continue
    }
    const [shapeType, eventType, askType] = made.args
    if (!shapeType) continue
    const builder = unwrapConst(env, node.expression)
    const firstTypeArg = ts.isCallExpression(builder) ? builder.typeArguments?.[0] : undefined
    const titleNode = firstTypeArg && checker.getTypeFromTypeNode(firstTypeArg) === shapeType ? firstTypeArg : undefined
    const fallbackTitle = (titleNode ? titleNode.getText() : checker.typeToString(shapeType)).replace(/\s+/g, ' ')
    const inline = isInlineShape(env, titleNode, shapeType)
    const binding = inline ? enclosingBinding(ts, node) : undefined
    const title = binding?.name ?? fallbackTitle
    const qualified = binding ? qualifiedBindingTitle(ts, binding) : undefined
    const events = eventType
      ? members(eventType).flatMap((m) => {
          const t = m.getProperty('type')
          return t ? literalsOf(typeOf(env, t)) : []
        })
      : []
    const asks = askType ? askType.getProperties().map((p) => p.name) : []
    const askRefuses = readAskRefuses(env, askType)
    const arg = node.arguments[0]!
    pending.push({
      title,
      inline,
      qualified,
      shapeType,
      events,
      asks,
      askRefuses,
      defType: checker.getTypeAtLocation(arg),
      arg,
      stateFile,
      node,
    })
  }
  disambiguateTitles(pending)
  return pending.map((entry) =>
    analyseState(
      env,
      options,
      entry.title,
      entry.shapeType,
      entry.events,
      entry.asks,
      entry.askRefuses,
      entry.defType,
      entry.arg,
      entry.stateFile,
      file,
      source,
      entry.node,
      spreadCacheFor(entry.stateFile),
    ),
  )
}
