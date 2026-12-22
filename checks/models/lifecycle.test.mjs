// Run the oracle independently, before comparing any production implementation to it.
import { deepStrictEqual as equal, ok } from 'node:assert/strict'
import { test } from 'node:test'
import { everyOrder, replay, sample } from '@apackdev/orderings'
import { lifecycle } from '../../models/lifecycle.ts'

const job = (s) => s.host.operation?.job
const id = (s) => job(s).id

function world() {
  const log = []
  const m = lifecycle((event) => log.push(event))
  const enter = (updates = true) => {
    const s = m.enter(updates)
    m.publish()
    return s
  }
  const finish = (s, kind, result = 'success') => {
    equal(job(s)?.kind, kind)
    const n = id(s)
    m.invoke(s, n)
    m.settle(s, n, result)
    m.acknowledge(s, n)
    m.publish()
  }
  const edit = (s, args) => {
    m.select(s, args)
    m.publish()
  }
  const start = (updates = true) => {
    const s = enter(updates)
    finish(s, 'acquire')
    return s
  }
  const calls = (event) => log.filter((o) => o.event === event).map((o) => o.kind)
  return { ...m, log, enter, finish, edit, start, calls }
}

test('a halted B step supersedes A only at publication, then completes without a user step', () => {
  const m = world()
  const s = m.start()
  const a = m.issue(s)
  m.capture(a)
  m.select(s, 'B', 'rollback')
  equal(s.selected.revision, 1)
  const b = m.issue(s)
  m.select(s, 'B', 'halt')
  m.capture(b)
  equal([a.state, s.visible.target.revision, b.target.revision, m.grant(b)], ['waiting', 1, 2, false])
  m.publish()
  equal([a.state, m.grant(a), m.grant(b)], ['stale', false, false])
  const n = id(s)
  m.invoke(s, n)
  m.mutate(s, n)
  m.settle(s, n)
  equal(m.grant(b), false)
  m.acknowledge(s, n)
  equal(m.grant(b), false)
  m.publish()
  ok(m.grant(b))
  m.done(b)
  m.edit(s, 'A')
  m.finish(s, 'update')
  equal([s.visible.target.revision, s.host.ready, m.grant(a)], [3, true, false])
})

test('skipped B can keep A, started B must restore A even on rejection, retirement requires a fresh A', () => {
  for (const mode of ['skip', 'partial', 'replace']) {
    const m = world()
    const s = m.start(mode !== 'replace')
    const first = s.visible.generation
    m.edit(s, 'B')
    const n = id(s)
    if (mode === 'partial') {
      m.invoke(s, n)
      m.mutate(s, n)
    }
    m.edit(s, 'A')
    equal(s.host.ready, false)
    if (mode === 'skip') {
      equal(m.invoke(s, n), false)
      m.publish()
      equal(m.calls('invoke'), ['acquire'])
    } else if (mode === 'partial') {
      equal(m.calls('abort'), ['update'])
      m.settle(s, n, 'failure')
      m.acknowledge(s, n)
      m.publish()
      equal(job(s).target.args, 'A')
      m.finish(s, 'update')
      equal(m.calls('invoke'), ['acquire', 'update', 'update'])
    } else {
      m.finish(s, 'release')
      m.finish(s, 'acquire')
      equal(m.calls('invoke'), ['acquire', 'release', 'acquire'])
    }
    equal(s.visible.generation === first, mode !== 'replace')
    equal([s.host.ready, s.host.handle.value], [true, 'A'])
  }
})

test('a release port fault before entry transfers the job, one after entry blocks handoff', () => {
  for (const started of [false, true])
    for (const result of ['success', 'failure']) {
      const m = world()
      const s = m.start(false)
      m.edit(s, 'B')
      const n = id(s)
      if (started) ok(m.invoke(s, n))
      m.acknowledge(s, n, false)
      equal(m.invoke(s, n), false)
      m.acknowledge(s, n, false)
      m.settle(s, n, result)
      m.acknowledge(s, n)
      equal(m.calls('fault'), ['release'])
      equal(m.calls('invoke'), ['acquire', 'release'])
      equal(m.calls('account'), ['acquire', 'release'])
      equal(s.visible.generation, job(s).generation)
      m.publish()
      if (!started && result === 'success') {
        equal(job(s).target.args, 'B')
        m.finish(s, 'acquire')
        ok(s.host.ready)
      } else {
        m.edit(s, 'A')
        equal([s.visible.blocked, job(s), s.host.ready], [true, undefined, false])
      }
    }
})

test('a port fault cannot lose a late handle, double-enter, or reopen a quarantined generation', () => {
  for (const result of ['success', 'failure']) {
    const m = world()
    const s = m.enter()
    const n = id(s)
    m.invoke(s, n)
    m.acknowledge(s, n, false)
    m.edit(s, 'B')
    equal(m.invoke(s, n), false)
    m.settle(s, n, result)
    m.acknowledge(s, n)
    m.publish()
    if (result === 'success') m.finish(s, 'release')
    m.edit(s, 'A')
    equal([s.host.ready, s.visible.blocked, s.host.handle, job(s)], [false, true, undefined, undefined])
    equal(m.calls('invoke'), result === 'success' ? ['acquire', 'release'] : ['acquire'])
    equal(m.calls('invoke'), m.calls('account'))
  }
})

test('clean failure retries only on a changed target, uncertain setup never retries', () => {
  for (const result of ['failure', 'uncertain']) {
    const m = world()
    const s = m.enter()
    m.finish(s, 'acquire', result)
    m.edit(s, 'A')
    equal(job(s), undefined)
    m.edit(s, 'B')
    equal(job(s)?.kind, result === 'failure' ? 'acquire' : undefined)
  }
  const m = world()
  const s = m.start()
  m.edit(s, 'B')
  m.finish(s, 'update', 'failure')
  m.finish(s, 'release')
  equal(job(s), undefined)
  m.edit(s, 'A')
  equal(job(s).kind, 'acquire')
})

test('close on a failed commit or loss owns cleanup even before readiness publishes', () => {
  for (const phase of ['invoked', 'settled', 'acknowledged']) {
    const m = world()
    const s = m.enter()
    const n = id(s)
    m.invoke(s, n)
    if (phase !== 'invoked') m.settle(s, n)
    if (phase === 'acknowledged') m.acknowledge(s, n)
    m.close()
    m.settle(s, n)
    m.acknowledge(s, n)
    m.finish(s, 'release')
    equal(m.calls('ready'), [])
    equal(m.calls('invoke'), ['acquire', 'release'])
    equal(m.calls('account'), ['acquire', 'release'])
  }
})

test('the last borrower leaving dispatches the release without another input', () => {
  const m = world()
  const s = m.start()
  const user = m.issue(s)
  m.capture(user)
  ok(m.grant(user))
  m.stop(s)
  m.publish()
  equal(job(s), undefined)
  m.done(user)
  m.finish(s, 'release')
  equal(m.calls('invoke'), ['acquire', 'release'])
  equal(m.live(), { slots: 0, operations: 0, users: 0, pending: 0 })
})

test('two users, repeated stops, a same-address restart and abandonment keep cleanup with its own slot', () => {
  const m = world()
  const s = m.start()
  const a = m.issue(s)
  const b = m.issue(s)
  for (const user of [a, b]) {
    m.capture(user)
    ok(m.grant(user))
  }
  m.stop(s)
  m.stop(s)
  m.publish()
  m.publish()
  const fresh = m.start()
  equal(job(s), undefined)
  m.done(a)
  m.abandon(s)
  equal(m.calls('invoke'), ['acquire', 'acquire'])
  m.done(b)
  equal(m.calls('invoke'), ['acquire', 'acquire', 'release'])
  m.finish(s, 'release')
  equal([fresh.host.ready, fresh.visible.generation !== a.generation], [true, true])
  equal(m.live(), { slots: 1, operations: 0, users: 0, pending: 0 })
})

test('an invalid selection revokes access until a fresh selection restores the original arguments', () => {
  const m = world()
  const s = m.start()
  const user = m.issue(s)
  m.capture(user)
  m.edit(s, 'invalid')
  equal([s.host.ready, user.state], [false, 'stale'])
  m.edit(s, 'A')
  equal([s.visible.target.revision, s.host.ready, m.grant(user)], [3, true, false])
})

test('churn retains only the latest target and one in-flight operation', () => {
  const m = lifecycle()
  const s = m.enter()
  m.publish()
  const n = id(s)
  ok(m.invoke(s, n))
  for (let i = 0; i < 10000; i++) {
    m.select(s, i % 2 === 0 ? 'B' : 'A')
    m.publish()
    equal(m.live(), { slots: 1, operations: 1, users: 0, pending: 0 })
  }
  equal([s.selected.revision, id(s)], [10001, n])
})

// Put every publication, invocation, mutation, settlement and acknowledgement in
// a lane of its own (one ordered lane per slot for calls). Do not force a queued
// job to run before a later selection, a stop or a gate loss.
function orders({ updates = true, users = false, ready = false, coverage, loss = false, expiry = false } = {}) {
  return (schedule) => {
    const gate = { label: 'publish' }
    const trace = []
    const slots = []
    const lanes = new Map()
    let queued = 0
    const m = lifecycle((event) => trace.push(event))
    const seen = new Set()
    function turn(step) {
      return () => {
        step()
        while (queued < m.pending()) {
          queued++
          schedule.later(
            gate,
            turn(() => {
              queued--
              m.publish()
            }),
          )
        }
        for (const s of slots) {
          const op = job(s)
          if (!op || seen.has(op.id)) continue
          seen.add(op.id)
          const lane = lanes.get(s)
          const later = (step) => schedule.later(lane, turn(step))
          later(() => {
            m.invoke(s, op.id)
            if (job(s)?.id !== op.id || !s.host.operation.started) return
            if (op.kind === 'update') later(() => m.mutate(s, op.id))
            later(() => m.settle(s, op.id))
            later(() => m.acknowledge(s, op.id))
          })
        }
      }
    }
    function add(update) {
      const s = m.enter(update)
      slots.push(s)
      lanes.set(s, { label: 'adapter ' + s.id })
      return s
    }
    const s = add(updates)
    if (users) {
      const other = add(!updates)
      if (ready) {
        slots.forEach(() => m.publish())
        for (const slot of slots) {
          const n = id(slot)
          m.invoke(slot, n)
          m.settle(slot, n)
          m.acknowledge(slot, n)
          m.publish()
        }
      }
      for (const slot of slots) {
        let user
        if (ready) {
          user = m.issue(slot)
          m.capture(user)
          ok(m.grant(user))
          schedule.does('work ' + slot.id, ['return', turn(() => m.done(user))])
          continue
        }
        schedule.does(
          'work ' + slot.id,
          [
            'issue',
            turn(() => {
              user = m.issue(slot)
            }),
          ],
          ['capture', turn(() => m.capture(user))],
          ['grant', turn(() => m.grant(user))],
          ['return', turn(() => m.done(user))],
        )
      }
      schedule.does('other', ['stop', turn(() => m.stop(other))])
    }
    schedule.does(
      'user',
      ['B', turn(() => m.select(s, 'B', 'halt'))],
      ['A', turn(() => m.select(s, 'A'))],
      ['stop', turn(() => m.stop(s))],
    )
    if (loss) schedule.does('store', ['loss', turn(() => m.close())])
    if (expiry)
      schedule.does('timer', [
        'expire',
        turn(() => {
          if (s.visible.retiring || s.host.operation?.cancelled) m.abandon(s)
        }),
      ])
    turn(() => {})()
    return () => {
      if (coverage) {
        if (trace.filter((o) => o.event === 'grant').length === 2) coverage.pairs++
        if (trace.some((o) => o.event === 'invoke' && o.kind === 'update')) coverage.updates++
        if (trace.some((o) => o.event === 'abandon')) coverage.abandoned++
      }
      equal(m.live(), { slots: 0, users: 0, operations: 0, pending: 0 })
      for (const slot of slots) {
        equal([slot.host.handle, job(slot), slot.host.ready], [undefined, undefined, false])
      }
      for (const id of seen) {
        const events = trace.filter((o) => o.operation === id)
        equal(events.filter((o) => o.event === 'account').length, 1)
        ok(events.filter((o) => o.event === 'invoke').length <= 1)
      }
      const obtained = trace.filter((o) => o.event === 'settle' && o.kind === 'acquire')
      const returned = trace.filter((o) => o.event === 'invoke' && o.kind === 'release')
      equal(obtained.map((o) => o.generation).sort(), returned.map((o) => o.generation).sort())
      for (const e of trace.filter((o) => o.event === 'abandon')) {
        ok(
          !trace.slice(trace.indexOf(e)).some((o) => o.slot === e.slot && o.event === 'invoke' && o.kind !== 'release'),
        )
      }
    }
  }
}

for (const updates of [true, false]) {
  test('all A → B → A schedules with stop, updates=' + updates, async (t) => {
    const count = await everyOrder(orders({ updates }), { reduce: false })
    t.diagnostic(count + ' orders')
    ok(count > 1)
  })
}

test('seeded two-slot schedules with two borrowers and loss or expiry', async (t) => {
  for (const loss of [true, false])
    for (const ready of [false, true]) {
      const coverage = { pairs: 0, updates: 0, abandoned: 0 }
      const scenario = orders({ users: true, loss, expiry: !loss, ready, coverage })
      const result = await sample(scenario, { seed: 295, runs: 256 })
      if (result.failure) {
        const { choices } = result.failure
        const again = await replay(scenario, choices)
        throw new Error('replay ' + JSON.stringify(choices) + '\n' + again.taken.join('\n'), { cause: again.error })
      }
      t.diagnostic(result.orderings + ' samples, loss=' + loss + ', ready=' + ready + ' ' + JSON.stringify(coverage))
      if (ready) {
        equal(coverage.pairs, result.orderings)
        ok(coverage.updates > 0)
        ok(coverage.abandoned > 0)
      }
    }
})

test('a pending grant rechecks authority when a publication callback supersedes it or exits', () => {
  for (const supersede of [true, false]) {
    const m = world()
    const s = m.enter()
    const a = m.issue(s)
    m.capture(a)
    equal(m.grant(a), false)
    m.finish(s, 'acquire')
    ok(s.host.ready)
    if (supersede) m.select(s, 'B')
    else m.stop(s)
    m.publish()
    equal([m.grant(a), a.state], [false, 'stale'])
  }
})

test('close reentered during a fault, settlement or acknowledgement cannot pay or release twice', () => {
  for (const at of ['fault', 'settle', 'account']) {
    const trace = []
    const m = lifecycle((e) => {
      trace.push(e)
      if (e.kind === 'acquire' && e.event === at) m.close()
    })
    const s = m.enter()
    m.publish()
    const n = id(s)
    m.invoke(s, n)
    m.settle(s, n)
    m.acknowledge(s, n, at !== 'fault')
    m.settle(s, id(s))
    equal(
      trace.filter((e) => e.event === 'invoke').map((e) => e.kind),
      ['acquire', 'release'],
    )
    equal(
      trace.filter((e) => e.event === 'account').map((e) => e.kind),
      ['acquire', 'release'],
    )
  }
})

test('closure fences all slots before the first callback', () => {
  for (const ready of [false, true]) {
    const m = lifecycle((e) => {
      if (e.event === 'abandon' && e.slot === a.id) {
        equal(ready ? m.grant(user) : m.invoke(b, id(b)), false)
      }
    })
    const a = m.enter()
    const b = m.enter()
    m.publish()
    m.publish()
    if (ready) {
      m.invoke(b, id(b))
      m.settle(b, id(b))
      m.acknowledge(b, id(b))
      m.publish()
    }
    const user = m.issue(b)
    m.capture(user)
    m.close()
  }
})

test('a port fault revokes entry before a reentrant diagnostic', () => {
  const m = lifecycle((e) => {
    if (e.event === 'fault') equal(m.invoke(s, e.operation), false)
  })
  const s = m.enter()
  m.publish()
  m.acknowledge(s, id(s), false)
})

test('a late acknowledgement during close cannot publish the next slot', () => {
  const m = lifecycle((e) => {
    if (e.event === 'abandon' && e.slot === a.id) {
      m.acknowledge(b, id(b))
      m.publish()
    }
    ok(e.event !== 'ready')
  })
  const a = m.enter()
  const b = m.enter()
  m.publish()
  m.publish()
  m.invoke(b, id(b))
  m.settle(b, id(b))
  m.close()
  m.settle(b, id(b))
  equal(m.live(), { slots: 0, operations: 0, users: 0, pending: 0 })
})

test('both orders of expiry and acquisition settlement leave exactly one cleanup', () => {
  for (const first of ['expiry', 'settlement']) {
    const m = world()
    const s = m.enter()
    const n = id(s)
    m.invoke(s, n)
    m.stop(s)
    m.publish()
    if (first === 'expiry') m.abandon(s)
    m.settle(s, n)
    if (first === 'settlement') m.abandon(s)
    m.acknowledge(s, n)
    m.finish(s, 'release')
    equal(m.calls('invoke'), ['acquire', 'release'])
    equal(m.calls('account'), ['acquire', 'release'])
  }
})

test('invalid revisions do not reset the last valid failed target', () => {
  for (const phase of ['acquire', 'update']) {
    const m = world()
    const s = phase === 'acquire' ? m.enter() : m.start()
    if (phase === 'update') m.edit(s, 'B')
    m.finish(s, phase, 'failure')
    if (phase === 'update') m.finish(s, 'release')
    m.edit(s, 'invalid')
    m.edit(s, phase === 'acquire' ? 'A' : 'B')
    equal(job(s), undefined)
    m.edit(s, phase === 'acquire' ? 'B' : 'A')
    equal(job(s).kind, 'acquire')
  }
})

test('invalid selection retires even an in-place acquisition and returns a late handle', () => {
  const m = world()
  const s = m.enter(true)
  const n = id(s)
  m.invoke(s, n)
  m.edit(s, 'invalid')
  equal(s.visible.retiring, true)
  m.settle(s, n)
  m.acknowledge(s, n)
  m.publish()
  m.finish(s, 'release')
  equal(job(s), undefined)
})
