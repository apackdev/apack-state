// Whole-app cross-system static graph composition and seam verification for `@apackdev/state/graph`.
import type { ComposeOptions, GraphEdge, GraphFinding, StateGraph, SystemGraph, SystemLink } from './index.ts'

const normalizeGraphs = (
  input: ReadonlyMap<string, readonly StateGraph[]> | readonly StateGraph[],
): readonly StateGraph[] => {
  if (Array.isArray(input)) return input
  const flat: StateGraph[] = []
  for (const list of (input as ReadonlyMap<string, readonly StateGraph[]>).values()) flat.push(...list)
  return flat
}

const bindStates = (
  allGraphs: readonly StateGraph[],
  wiring: Readonly<Record<string, string>> | undefined,
): { readonly states: Map<string, StateGraph>; readonly wiredRefs: Set<string> } => {
  // First assign every graph (by index) a unique canonical default title (`'one'`, `'one (2)'`, ...) so `wiring`
  // can address duplicate titles deterministically.
  const defaultNames: string[] = []
  const usedDefault = new Set<string>()
  const byDefault = new Map<string, number>()
  const byDefaultLower = new Map<string, number[]>()
  for (let i = 0; i < allGraphs.length; i++) {
    const graph = allGraphs[i]!
    let name = graph.title
    if (usedDefault.has(name)) {
      let n = 2
      while (usedDefault.has(`${graph.title} (${n})`)) n++
      name = `${graph.title} (${n})`
    }
    usedDefault.add(name)
    defaultNames.push(name)
    byDefault.set(name, i)
    const lowerKey = name.toLowerCase()
    const list = byDefaultLower.get(lowerKey)
    if (list) list.push(i)
    else byDefaultLower.set(lowerKey, [i])
  }

  const states = new Map<string, StateGraph>()
  const bound = new Set<number>()
  const wiredRefs = new Set<string>()
  if (wiring) {
    for (const [ref, targetTitle] of Object.entries(wiring)) {
      const exact = byDefault.get(targetTitle)
      const lower = byDefaultLower.get(targetTitle.toLowerCase())
      const matched = exact ?? (lower?.length === 1 ? lower[0] : undefined)
      if (matched !== undefined && !bound.has(matched)) {
        states.set(ref, allGraphs[matched]!)
        bound.add(matched)
        wiredRefs.add(ref)
      }
    }
  }
  for (let i = 0; i < allGraphs.length; i++) {
    if (bound.has(i)) continue
    const graph = allGraphs[i]!
    let key = defaultNames[i]!
    if (states.has(key)) {
      let n = 2
      while (states.has(`${graph.title} (${n})`)) n++
      key = `${graph.title} (${n})`
    }
    states.set(key, graph)
  }
  return { states, wiredRefs }
}

const isDuplicateOf = (ref: string, baseLower: string): boolean => {
  const lower = ref.toLowerCase()
  if (lower === baseLower) return true
  if (!lower.startsWith(`${baseLower} (`) || !lower.endsWith(')')) return false
  const num = lower.slice(baseLower.length + 2, -1)
  return /^[1-9]\d*$/.test(num)
}

const buildResolver = (
  states: ReadonlyMap<string, StateGraph>,
  wiredRefs: ReadonlySet<string>,
): ((fromRef: string, edge: GraphEdge) => string | undefined) => {
  const allRefs = [...states.keys()]
  const lowerMap = new Map<string, string[]>()
  for (const ref of allRefs) {
    const key = ref.toLowerCase()
    const list = lowerMap.get(key)
    if (list) list.push(ref)
    else lowerMap.set(key, [ref])
  }

  const matchSingle = (target: string): string | undefined => {
    if (states.has(target)) return target
    const targetLower = target.toLowerCase()
    const ci = lowerMap.get(targetLower)
    if (ci?.length === 1) return ci[0]
    const suffix = `/${targetLower}`
    const bySuffix = allRefs.filter((ref) => ref.toLowerCase().endsWith(suffix))
    if (bySuffix.length === 1) return bySuffix[0]
    return undefined
  }

  const findCandidates = (target: string): string[] => {
    const targetLower = target.toLowerCase()
    // Collect exact match + any auto-disambiguated duplicate siblings (`target (2)`, ...).
    const sameName = allRefs.filter((ref) => !wiredRefs.has(ref) && isDuplicateOf(ref, targetLower))
    if (sameName.length > 1) return sameName
    const single = matchSingle(target)
    return single ? [single] : []
  }

  return (fromRef: string, edge: GraphEdge): string | undefined => {
    const target = edge.target
    if (target === undefined || edge.targetKind === 'unknown') return undefined
    // A peer is the state of that name on the other side of the system: a window's state is wired `surface:<name>`,
    // and the state of the other side is wired by its name alone.
    if (edge.targetKind === 'peer') return matchSingle(fromRef.startsWith('surface:') ? target : `surface:${target}`)
    // A state this one starts runs under it, and is no state of the system wired by a name of its own
    if (edge.targetKind === 'child') return undefined
    const candidates = findCandidates(target)
    if (!candidates.length) return undefined
    if (candidates.length === 1) return candidates[0]
    // Several states of one name ('notes' and 'notes (2)'): told apart by what each answers and handles.
    let pool = candidates
    if (edge.kind === 'ask' || edge.kind === 'load' || edge.kind === 'call') {
      if (edge.name !== undefined) {
        const answering = pool.filter((r) => (states.get(r)!.answerHandlers ?? []).some((a) => a.name === edge.name))
        if (answering.length === 1) return answering[0]
        if (answering.length > 1) pool = answering
      }
      const withAnswers = pool.filter((r) => (states.get(r)!.answerHandlers?.length ?? 0) > 0)
      if (withAnswers.length === 1) return withAnswers[0]
      return pool[0]
    }
    if (edge.name !== undefined) {
      const handling = pool.filter((r) => (states.get(r)!.events ?? []).some((e) => e.name === edge.name))
      if (handling.length === 1) return handling[0]
      if (handling.length > 1) pool = handling
    }
    const answering = pool.filter((r) => (states.get(r)!.answerHandlers?.length ?? 0) > 0)
    if (answering.length === 1) return answering[0]
    return pool[0]
  }
}

const formatAskNode = (node: string): string => {
  const cut = node.indexOf('\0')
  return `${node.slice(0, cut)}.${node.slice(cut + 1)}`
}

/** Detects at least one elementary cross-system ask cycle per strongly connected component among reachable answers. */
const detectAskCycles = (
  states: ReadonlyMap<string, StateGraph>,
  resolveTarget: (fromRef: string, edge: GraphEdge) => string | undefined,
  findings: GraphFinding[],
): void => {
  const adj = new Map<string, Array<{ readonly to: string; readonly edge: GraphEdge }>>()
  for (const [fromRef, graph] of states) {
    const reachableAsks = graph.answerHandlers
      ? new Set(graph.answerHandlers.filter((a) => a.reachable).map((a) => `${a.in}\0${a.name}`))
      : undefined
    for (const edge of graph.edges ?? []) {
      if (edge.reachable === false) continue
      if (edge.kind !== 'ask' || !edge.fromAsk || !edge.target || !edge.name) continue
      if (reachableAsks && !reachableAsks.has(`${edge.fromState}\0${edge.fromAsk}`)) continue
      const toRef = resolveTarget(fromRef, edge)
      if (!toRef) continue
      const fromNode = `${fromRef}\0${edge.fromAsk}`
      const toNode = `${toRef}\0${edge.name}`
      const list = adj.get(fromNode)
      if (list) list.push({ to: toNode, edge })
      else adj.set(fromNode, [{ to: toNode, edge }])
    }
  }
  const reported = new Set<string>()
  const visited = new Set<string>()
  const onStack = new Map<string, number>()
  const stack: string[] = []
  const edgeStack: GraphEdge[] = []

  const dfs = (node: string): void => {
    visited.add(node)
    onStack.set(node, stack.length)
    stack.push(node)
    for (const { to, edge } of adj.get(node) ?? []) {
      const idx = onStack.get(to)
      if (idx !== undefined) {
        const raw = stack.slice(idx)
        const rawEdges = [...edgeStack.slice(idx), edge]
        // Rotate cycle (and its edges) to start at its lexicographically smallest node for deterministic reporting.
        let minIdx = 0
        for (let i = 1; i < raw.length; i++) {
          if (raw[i]! < raw[minIdx]!) minIdx = i
        }
        const canonical = [...raw.slice(minIdx), ...raw.slice(0, minIdx)]
        const canonicalEdge = rawEdges[minIdx]!
        const sig = canonical.join(' -> ')
        if (!reported.has(sig)) {
          reported.add(sig)
          const cycleText = `${canonical.map(formatAskNode).join(' -> ')} -> ${formatAskNode(canonical[0]!)}`
          findings.push({
            kind: 'defect',
            file: canonicalEdge.file,
            line: canonicalEdge.line,
            column: canonicalEdge.column,
            message: `ask cycle: ${cycleText}`,
          })
        }
      } else if (!visited.has(to)) {
        edgeStack.push(edge)
        dfs(to)
        edgeStack.pop()
      }
    }
    stack.pop()
    onStack.delete(node)
  }

  for (const node of [...adj.keys()].sort()) {
    if (!visited.has(node)) dfs(node)
  }
}

const checkResolvedLink = (
  edge: GraphEdge,
  toRef: string,
  targetGraph: StateGraph,
  closed: boolean,
  calledAsks: Set<string>,
  sentEvents: Set<string>,
  findings: GraphFinding[],
): void => {
  if (edge.name === undefined) return
  if (edge.kind === 'tell') {
    sentEvents.add(`${toRef}\0${edge.name}`)
    const matching = (targetGraph.events ?? []).filter((e) => e.name === edge.name)
    if (targetGraph.complete && matching.length > 0 && matching.every((e) => !e.reachable)) {
      findings.push({
        kind: 'defect',
        file: edge.file,
        line: edge.line,
        column: edge.column,
        message: `'${toRef}' only handles event '${edge.name}' in unreachable state(s): ${matching.map((e) => e.in).join(', ')}`,
      })
    } else if (closed && targetGraph.complete && targetGraph.events !== undefined && !matching.length) {
      findings.push({
        kind: 'defect',
        file: edge.file,
        line: edge.line,
        column: edge.column,
        message: `'${toRef}' does not handle event '${edge.name}'`,
      })
    }
    return
  }
  if (edge.kind !== 'ask' && edge.kind !== 'load' && edge.kind !== 'call') return
  calledAsks.add(`${toRef}\0${edge.name}`)
  const matching = (targetGraph.answerHandlers ?? []).filter((a) => a.name === edge.name)
  if (targetGraph.complete && matching.length > 0 && matching.every((a) => !a.reachable)) {
    findings.push({
      kind: 'defect',
      file: edge.file,
      line: edge.line,
      column: edge.column,
      message: `'${toRef}' only answers '${edge.name}' in unreachable state(s): ${matching.map((a) => a.in).join(', ')}`,
    })
  } else if (closed && targetGraph.complete && targetGraph.answerHandlers !== undefined && !matching.length) {
    findings.push({
      kind: 'defect',
      file: edge.file,
      line: edge.line,
      column: edge.column,
      message: `'${toRef}' does not answer '${edge.name}'`,
    })
  }
  const declaredRefuses = targetGraph.askRefuses?.[edge.name]
  if (!declaredRefuses?.length || !Array.isArray(edge.handledRefusals)) return
  const missing = declaredRefuses.filter((k) => !edge.handledRefusals!.includes(k))
  if (missing.length) {
    findings.push({
      kind: 'uncertain',
      file: edge.file,
      line: edge.line,
      column: edge.column,
      message: `${edge.kind} '${toRef}' ${edge.name} does not handle declared refusal(s): ${missing.join(', ')}`,
    })
  }
}

const checkUnusedEndpoints = (
  states: ReadonlyMap<string, StateGraph>,
  allGraphs: readonly StateGraph[],
  calledAsks: ReadonlySet<string>,
  sentEvents: Set<string>,
  publicRefs: ReadonlySet<string>,
  findings: GraphFinding[],
): void => {
  const hasDynamicAsk = allGraphs.some(
    (g) =>
      !g.complete ||
      (g.edges ?? []).some(
        (e) =>
          e.reachable !== false &&
          (e.kind === 'ask' || e.kind === 'load' || e.kind === 'call') &&
          (e.target === undefined || e.name === undefined),
      ),
  )
  const hasDynamicTell = allGraphs.some(
    (g) =>
      !g.complete ||
      (g.edges ?? []).some(
        (e) => e.reachable !== false && e.kind === 'tell' && (e.target === undefined || e.name === undefined),
      ),
  )
  const dynamicEventTargets = new Set<string>()
  const startedChildTitles = new Set<string>()
  for (const [parentRef, parentGraph] of states) {
    for (const ev of parentGraph.selfEvents ?? []) {
      if (ev === '*') dynamicEventTargets.add(parentRef)
      else sentEvents.add(`${parentRef}\0${ev}`)
    }
    const children = new Set((parentGraph.startedChildren ?? []).map((c) => c.toLowerCase()))
    for (const childTitle of children) startedChildTitles.add(childTitle)
    if (!children.size) continue
    for (const childGraph of allGraphs) {
      if (!children.has(childGraph.title.toLowerCase())) continue
      for (const ev of childGraph.reportedEvents ?? []) {
        if (ev === '*') dynamicEventTargets.add(parentRef)
        else sentEvents.add(`${parentRef}\0${ev}`)
      }
    }
  }
  const publicLower = new Set([...publicRefs].map((r) => r.toLowerCase()))
  for (const [ref, graph] of states) {
    if (publicLower.has(ref.toLowerCase()) || startedChildTitles.has(graph.title.toLowerCase())) continue
    const loc = graph.location ?? { file: '<unknown>', line: 1, column: 1 }
    if (!hasDynamicAsk) {
      for (const askName of new Set((graph.answerHandlers ?? []).filter((a) => a.reachable).map((a) => a.name))) {
        if (calledAsks.has(`${ref}\0${askName}`)) continue
        findings.push({
          kind: 'uncertain',
          file: loc.file,
          line: loc.line,
          column: loc.column,
          message: `answer '${askName}' on '${ref}' is never asked by any state in this system`,
        })
      }
    }
    if (!hasDynamicTell && !dynamicEventTargets.has(ref)) {
      for (const eventName of new Set((graph.events ?? []).filter((e) => e.reachable).map((e) => e.name))) {
        if (sentEvents.has(`${ref}\0${eventName}`)) continue
        findings.push({
          kind: 'uncertain',
          file: loc.file,
          line: loc.line,
          column: loc.column,
          message: `event '${eventName}' on '${ref}' is never sent by any state in this system`,
        })
      }
    }
  }
}

const formatSystemText = (
  states: ReadonlyMap<string, StateGraph>,
  links: readonly SystemLink[],
  findings: readonly GraphFinding[],
): string => {
  const lines: string[] = []
  const stateNames = [...states.keys()]
  lines.push(
    `system (${stateNames.length} state${stateNames.length === 1 ? '' : 's'}, ${links.length} link${links.length === 1 ? '' : 's'})`,
  )
  if (stateNames.length) lines.push(`  states: ${stateNames.join(', ')}`)
  if (links.length) {
    lines.push('  links:')
    for (const link of links) {
      const detail = link.edge.name ? `${link.edge.kind} ${link.edge.name}` : link.edge.kind
      lines.push(`    ${link.from} -> ${link.to} (${detail})`)
    }
  }
  lines.push(`  findings: ${findings.length ? findings.map((f) => f.message).join('; ') : 'none'}`)
  return lines.join('\n')
}

/**
 * Composes multiple static `StateGraph`s into a whole-system graph, resolving cross-system links and checking for
 * cross-system ask cycles, substate-reachability mismatches, refusal exhaustiveness, and (when opted in) closed-world
 * missing targets or unused endpoints.
 */
export function composeGraphs(
  graphs: ReadonlyMap<string, readonly StateGraph[]> | readonly StateGraph[],
  options: ComposeOptions = {},
): SystemGraph {
  const allGraphs = normalizeGraphs(graphs)
  const { states, wiredRefs } = bindStates(allGraphs, options.wiring)
  const resolveTarget = buildResolver(states, wiredRefs)
  const links: SystemLink[] = []
  const findings: GraphFinding[] = []

  const calledAsks = new Set<string>()
  const sentEvents = new Set<string>()

  // 1. Cross-system ask cycles.
  detectAskCycles(states, resolveTarget, findings)

  // 2. Resolve links and run per-link checks (missing targets, reachability mismatches, refusal exhaustiveness).
  for (const [fromRef, graph] of states) {
    const reachableAsks = graph.answerHandlers
      ? new Set(graph.answerHandlers.filter((a) => a.reachable).map((a) => `${a.in}\0${a.name}`))
      : undefined
    for (const edge of graph.edges ?? []) {
      if (edge.reachable === false) continue
      if (edge.kind === 'follow' || edge.target === undefined || edge.targetKind === 'unknown') continue
      if (edge.fromAsk && reachableAsks && !reachableAsks.has(`${edge.fromState}\0${edge.fromAsk}`)) continue
      const toRef = resolveTarget(fromRef, edge)
      if (!toRef) {
        // A peer not composed here is another system's, which the set need not hold, and a state this one starts is
        // its own.
        if (options.closed && edge.targetKind !== 'peer' && edge.targetKind !== 'child') {
          findings.push({
            kind: 'defect',
            file: edge.file,
            line: edge.line,
            column: edge.column,
            message: `target '${edge.target}' for ${edge.kind}${edge.name ? ` ${edge.name}` : ''} is not registered in this system`,
          })
        }
        continue
      }
      links.push({ from: fromRef, to: toRef, edge })
      checkResolvedLink(edge, toRef, states.get(toRef)!, Boolean(options.closed), calledAsks, sentEvents, findings)
    }
  }

  // 3. Optional unused endpoint check (strictly suppressed when any dynamic target or incomplete graph exists).
  if (options.unused) {
    checkUnusedEndpoints(states, allGraphs, calledAsks, sentEvents, new Set(options.publicRefs ?? []), findings)
  }

  return {
    states,
    links,
    findings,
    text: formatSystemText(states, links, findings),
  }
}
