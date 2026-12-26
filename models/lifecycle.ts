// Oracle for the held-resource protocol. No kernel, scheduler or host imports.
// The gate queues facts. Only publication applies them to the visible slot.
// Adapter events, in contrast, change ownership immediately, even on loss.
type Args = 'A' | 'B'
type Target = { revision: number; args: Args | 'invalid' }
type Kind = 'acquire' | 'update' | 'release'
type Result = 'success' | 'failure' | 'uncertain'
type Outcome = Result | 'skip' | 'fault'
type Job = {
  id: number
  generation: number
  kind: Kind
  target: Target
}
interface Operation {
  job: Job
  started: boolean
  cancelled: boolean
  direct: boolean
  fault: boolean
  result?: Result
  terminal?: Outcome
  /** Its time ran out, so what it does from now on changes nothing that is shown. */
  late?: true
}
interface Decision {
  target: Target
  entered: boolean
  generation: number
  applied?: Args
  retiring: boolean
  failed?: Target
  blocked: boolean
}
interface Host {
  operation?: Operation
  handle?: { generation: number; value: Args | 'partial' }
  ready: boolean
  abandoned: boolean
}
type Request = {
  slot: Slot
  target?: Target
  state: 'issued' | 'waiting' | 'using' | 'stale' | 'done'
  generation?: number
}
export type Slot = {
  id: number
  updates: boolean
  selected: Target
  visible: Decision
  host: Host
  /** The call that was given up on, with whether its handle can still have to go back. */
  lost?: Operation
}
export interface Observation {
  slot: number
  event:
    | 'issue'
    | 'invoke'
    | 'abort'
    | 'settle'
    | 'account'
    | 'fault'
    | 'grant'
    | 'ready'
    | 'abandon'
    | 'expire'
    | 'return'
  generation: number
  revision: number
  kind?: Kind
  operation?: number
}

function check(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Error(why)
}

export function lifecycle(record: (o: Observation) => void = () => {}) {
  let next = 0
  let closed = false
  const gate: (() => void)[] = []
  const slots = new Set<Slot>()
  const users = new Set<Request>()

  function observe(s: Slot, event: Observation['event'], job?: Job) {
    record({
      slot: s.id,
      event,
      generation: job?.generation ?? s.visible.generation,
      revision: (job?.target ?? s.visible.target).revision,
      ...(job && { kind: job.kind, operation: job.id }),
    })
  }

  function issue(s: Slot): Request {
    const user: Request = { slot: s, state: 'issued' }
    users.add(user)
    return user
  }

  function capture(user: Request) {
    if (user.state !== 'issued') return
    user.target = user.slot.selected
    user.state = 'waiting'
  }

  function invalidate(s: Slot) {
    const v = s.visible
    for (const user of users) {
      if (user.slot !== s || user.state !== 'waiting') continue
      // A binding for a committed but unpublished selection is still ahead.
      if (
        !v.entered ||
        s.host.abandoned ||
        user.target!.revision < v.target.revision ||
        (user.target === v.target && (v.failed || v.blocked || v.target.args === 'invalid'))
      ) {
        user.state = 'stale'
        users.delete(user)
      }
    }
  }

  function grant(user: Request) {
    const s = user.slot
    invalidate(s)
    if (closed || user.state !== 'waiting' || user.target !== s.visible.target || !s.host.ready) return false
    check(
      s.host.handle?.generation === s.visible.generation && s.host.handle.value === user.target.args,
      'grant on the wrong physical instance',
    )
    user.state = 'using'
    user.generation = s.visible.generation
    observe(s, 'grant')
    return true
  }

  function busy(s: Slot) {
    return [...users].some((u) => u.slot === s && u.state === 'using')
  }

  function done(user: Request) {
    users.delete(user)
    user.state = 'done'
    const s = user.slot
    if (s.visible.retiring && !s.host.operation && !busy(s)) reconcile(s)
  }

  function schedule(s: Slot, kind: Kind) {
    const v = s.visible
    check(!s.host.operation, 'overlapping lifecycle calls')
    if (kind === 'acquire') {
      check(!s.host.handle && !v.generation && !v.blocked, 'replacement before confirmed teardown')
      v.generation = ++next
    }
    const job: Job = { id: ++next, generation: v.generation, target: v.target, kind }
    const op: Operation = {
      job,
      started: false,
      cancelled: false,
      fault: false,
      direct: kind === 'release' && s.host.abandoned,
    }
    s.host.operation = op
    observe(s, 'issue', job)
    if (op.direct) invoke(s, job.id, true)
  }

  // One decision for the visible target. No read of what an adapter physically applied.
  function reconcile(s: Slot) {
    const v = s.visible
    const h = s.host
    const op = h.operation
    const wanted = v.entered && !h.abandoned && !v.blocked
    const valid = wanted && !v.failed && v.target.args !== 'invalid'
    const ready = h.ready
    h.ready = false
    invalidate(s)
    if ((!v.entered || h.abandoned) && !op && !v.generation) slots.delete(s)
    if (!wanted) v.retiring = Boolean(v.generation)
    if (op) {
      const job = op.job
      if (job.kind === 'release') return
      const obsolete = !valid || job.target !== v.target
      if (obsolete && job.kind === 'acquire' && (!s.updates || !valid) && op.started) v.retiring = true
      if (op.terminal || op.cancelled || !obsolete) return
      if (!op.started) {
        account(s, op, 'skip')
      } else if (job.kind === 'update' || v.retiring) {
        op.cancelled = true
        observe(s, 'abort', job)
      }
      return
    }
    if (v.retiring) {
      if (!busy(s)) schedule(s, 'release')
      return
    }
    if (!valid) return
    if (!v.generation) return schedule(s, 'acquire')
    if (v.applied !== v.target.args) {
      if (s.updates) return schedule(s, 'update')
      v.retiring = true
      if (!busy(s)) schedule(s, 'release')
      return
    }
    h.ready = true
    if (!ready) observe(s, 'ready')
  }

  function complete(s: Slot, op: Operation, outcome: Outcome) {
    const v = s.visible
    const { kind, target } = op.job
    const current = v.target === target && v.entered
    delete s.host.operation
    if (kind === 'release') {
      if (outcome !== 'success') v.blocked = true
      v.generation = 0
      v.retiring = false
      delete v.applied
    } else if (kind === 'acquire') {
      if (outcome !== 'success') {
        v.generation = 0
        v.retiring = false
        if (outcome !== 'skip' && current) v.failed = target
      } else {
        check(target.args !== 'invalid', 'an invalid target was acquired')
        v.applied = target.args
      }
    } else if (outcome !== 'skip') {
      if (op.started) delete v.applied
      if (current && outcome === 'success') {
        check(target.args !== 'invalid', 'an invalid target was applied')
        v.applied = target.args
      } else if (current) {
        v.failed = target
        if (op.started) v.retiring = true
      }
    }
    if (outcome === 'uncertain' || (op.fault && op.started && !op.direct)) v.blocked = true
    reconcile(s)
  }

  function account(s: Slot, op: Operation, outcome: Outcome) {
    check(!op.terminal, 'second terminal payment')
    op.terminal = outcome
    observe(s, 'account', op.job)
    if (s.host.operation !== op) return
    if (s.host.abandoned) complete(s, op, outcome)
    else if (!closed)
      gate.push(() => {
        if (s.host.operation === op) complete(s, op, outcome)
      })
  }

  function invoke(s: Slot, id: number, direct = false) {
    const h = s.host
    const op = h.operation
    if (!op || op.job.id !== id || op.terminal || op.started || op.direct !== direct) return false
    const { kind, generation } = op.job
    if (!direct && (op.fault || closed || h.abandoned)) return false
    if (kind === 'release' && busy(s)) return false
    check(kind === 'release' || !h.abandoned, 'new work after abandonment')
    check(kind === 'acquire' ? !h.handle : h.handle?.generation === generation, 'wrong owner')
    op.started = true
    observe(s, 'invoke', op.job)
    return true
  }

  // The time of what was told to end has come. Nothing takes its place, and what it held goes back once it can.
  function expire(s: Slot): boolean {
    const op = s.host.operation
    if (!op?.started || op.terminal || (op.job.kind !== 'release' && !op.cancelled)) return false
    const v = s.visible
    observe(s, 'expire', op.job)
    op.late = true
    s.lost = op
    delete s.host.operation
    delete v.applied
    v.generation = 0
    v.retiring = false
    v.blocked = true
    reconcile(s)
    return true
  }

  function returned(s: Slot, op: Operation, result: Result) {
    const { kind, generation } = op.job
    check(s.lost === op, 'one call was given up on twice')
    delete s.lost
    if (kind === 'release' || (kind === 'acquire' && result !== 'success')) return
    check(kind === 'acquire' || s.host.handle?.generation === generation, 'the late handle is another')
    delete s.host.handle
    observe(s, 'return', op.job)
  }

  function mutate(s: Slot, id: number) {
    const op = s.host.operation
    if (op?.job.id === id && op.job.kind === 'update' && op.started && !op.result) {
      s.host.handle!.value = 'partial'
    }
  }

  function settle(s: Slot, id: number, result: Result = 'success') {
    const h = s.host
    const op = h.operation?.job.id === id ? h.operation : s.lost
    if (!op || op.job.id !== id || !op.started || op.result) return
    op.result = result
    if (op.late) return returned(s, op, result)
    const { kind, generation, target } = op.job
    if (kind === 'release') delete h.handle
    else if (result === 'success') {
      check(target.args !== 'invalid', 'successful call with invalid input')
      if (kind === 'acquire') {
        check(!h.handle, 'one handle replaced another')
        h.handle = { generation, value: target.args }
      } else h.handle!.value = target.args
    }
    observe(s, 'settle', op.job)
    if (h.operation !== op || op.terminal) return
    if (h.abandoned || op.fault) account(s, op, result)
  }

  function acknowledge(s: Slot, id: number, valid = true) {
    const op = s.host.operation
    if (!op || op.job.id !== id || op.terminal || op.fault) return
    if (valid && op.result) return account(s, op, op.result)
    op.fault = true
    observe(s, 'fault', op.job)
    if (s.host.operation !== op || op.terminal) return
    if (!op.started) {
      if (op.job.kind !== 'release') return account(s, op, 'fault')
      op.direct = true
      invoke(s, id, true)
    } else {
      if (op.job.kind !== 'release' && !op.cancelled) {
        op.cancelled = true
        observe(s, 'abort', op.job)
      }
      if (s.host.operation === op && !op.terminal && op.result) account(s, op, op.result)
    }
  }

  function enter(updates = true): Slot {
    check(!closed, 'entry after close')
    const target: Target = { revision: 1, args: 'A' }
    const s: Slot = {
      id: ++next,
      updates,
      selected: target,
      visible: { target, entered: false, generation: 0, retiring: false, blocked: false },
      host: { ready: false, abandoned: false },
    }
    slots.add(s)
    gate.push(() => {
      if (s.host.abandoned) return
      s.visible.entered = true
      reconcile(s)
    })
    return s
  }

  // A committed handler halt keeps its final target. A rolled-back handler restores it.
  function select(s: Slot, args: Target['args'], end: 'commit' | 'halt' | 'rollback' = 'commit') {
    if (closed || s.selected.args === args || end === 'rollback') return
    const target = { args, revision: s.selected.revision + 1 }
    s.selected = target
    gate.push(() => {
      if (!s.visible.entered || s.host.abandoned) return
      s.visible.target = target
      // Invalid selectors invalidate a request without choosing a different one.
      if (args !== 'invalid' && args !== s.visible.failed?.args) delete s.visible.failed
      reconcile(s)
    })
  }

  function stop(s: Slot) {
    if (!closed)
      gate.push(() => {
        s.visible.entered = false
        reconcile(s)
      })
  }

  function abandon(s: Slot) {
    if (s.host.abandoned) return
    s.host.abandoned = true
    s.visible.blocked = true
    observe(s, 'abandon')
    const op = s.host.operation
    if (op?.terminal) return complete(s, op, op.terminal)
    if (op?.result) return account(s, op, op.result)
    if (op?.job.kind === 'release' && !op.started) {
      op.direct = true
      invoke(s, op.job.id, true)
    }
    reconcile(s)
  }

  function close() {
    closed = true
    gate.length = 0
    for (const s of slots) abandon(s)
  }

  function publish() {
    gate.shift()?.()
  }

  function live() {
    return {
      slots: slots.size,
      users: users.size,
      pending: gate.length,
      operations: [...slots].filter((s) => s.host.operation).length,
    }
  }
  return {
    enter,
    select,
    stop,
    abandon,
    close,
    invoke,
    mutate,
    settle,
    expire,
    acknowledge,
    issue,
    capture,
    grant,
    done,
    publish,
    pending: () => gate.length,
    live,
  }
}
