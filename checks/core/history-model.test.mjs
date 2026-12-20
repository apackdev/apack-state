// Oracle for tiny graphs. Give each observed node a serial number, and use a
// plain log of observations. Check both directions of the mapping to actual
// objects so that accidental sharing fails just as surely as a missed alias.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answered, define } from '../../contract/index.ts'
import { check, execute, History } from '../../contract/ownership.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

function run(kernel, seed) {
  let random = seed
  const draw = (n) => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0
    return Math.floor((random / 2 ** 32) * n)
  }

  // Two independent, sometimes equal leaves. Two paths select either leaf and
  // the same box is reachable directly and through the list. Edit in place.
  const a = { n: 0 }
  const b = { n: 0 }
  const box = { child: a }
  const graph = { a, b, box, list: [box, a] }
  const edit = (bits) => {
    a.n = bits & 1
    b.n = (bits >> 1) & 1
    box.child = bits & 4 ? b : a
    graph.list[1] = bits & 8 ? b : a
    return graph
  }
  const initial = seed % 16
  const state = define({
    data: { graph: edit(initial) },
    answers: {
      SET: ({ wrap }, { data }) => {
        const result = answered({ before: data.graph, after: graph }, { data: { graph } })
        return wrap === 'spread' ? { ...result } : new Proxy(result, {})
      },
    },
  })
  const detached = state.data.graph
  const start = { kind: 'start', at: 1, ref: 's', state }

  let serial = 0
  const seen = new Map()
  const distinct = new Set()
  let where
  function compare(log, actual, bits, kind = 'live') {
    const node = (name, shape, value) => {
      // An ordinary send of the detached graph has its own source identity.
      // Starting instead uses the original, without overwriting a newer version.
      const source = kind === 'detached' ? 'copy.' + name : name
      const previous = log.findLast((e) => e.source === source)
      const cached = kind === 'default' && log.find((e) => e.defaultOf === name)
      const id = cached ? cached.id : previous?.shape === shape ? previous.id : ++serial
      if (kind !== 'default' || !previous) log.push({ source, shape, id })
      if (kind === 'default' && !cached) log.push({ defaultOf: name, id })
      const label = where + ' ' + kind + ' ' + name
      assert.ok(Object.isFrozen(value), label)
      if (seen.has(id)) assert.equal(value, seen.get(id), label)
      else {
        assert.ok(!distinct.has(value), label)
        distinct.add(value)
        seen.set(id, value)
      }
      return id
    }
    assert.equal(actual.a.n, bits & 1, where)
    assert.equal(actual.b.n, (bits >> 1) & 1, where)
    const left = node('a', bits & 1, actual.a)
    const right = node('b', (bits >> 1) & 1, actual.b)
    const child = bits & 4 ? right : left
    const last = bits & 8 ? right : left
    assert.equal(actual.box.child, seen.get(child), where)
    assert.ok(Array.isArray(actual.list), where)
    assert.equal(actual.list.length, 2, where)
    assert.equal(actual.list[0], actual.box, where)
    assert.equal(actual.list[1], seen.get(last), where)
    const held = node('box', child, actual.box)
    const list = node('list', [held, last].join(), actual.list)
    node('graph', [left, right, held, list].join(), actual)
  }

  const take = ({ h, log }, bits) => compare(log, h.take(edit(bits)), bits)
  function enter({ h, log }) {
    const { config } = execute(h, kernel, kernel.create(), start)
    compare(log, kernel.read(config, 's').data.graph, initial, 'default')
    return config
  }
  function answer(branch) {
    const config = enter(branch)
    const before = kernel.read(config, 's').data.graph
    const bits = draw(16)
    edit(bits)
    const wrap = draw(2) ? 'spread' : 'proxy'
    const ask = { kind: 'ask', at: 2, to: 's', from: 'q', name: 'SET', args: { wrap } }
    const step = execute(branch.h, kernel, config, ask)
    const reply = step.outputs.find((o) => o.kind === 'answer').outcome
    assert.equal(reply.ok, true, where + ' ' + wrap)
    assert.equal(reply.value.before, before, where + ' ' + wrap)
    assert.equal(reply.value.after, kernel.read(step.config, 's').data.graph, where)
    compare(branch.log, reply.value.after, bits)
  }
  function reenter({ h, log }) {
    // The inner handoff finishes reading before the trap returns. Both must
    // resolve in admission order even when the source changes a third time.
    const first = draw(16)
    const second = draw(16)
    let inner
    const outer = h.observe(
      new Proxy(
        { graph: edit(first), end: true },
        {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'end') {
              inner = h.observe(edit(second), 'inner')
              edit(second ^ 15)
            }
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      ),
      'outer',
    )
    compare(log, outer(h).graph, first)
    compare(log, inner(h), second)
  }
  function refuse(branch) {
    const bits = draw(16)
    take(branch, bits)
    const order = []
    const cycle = draw(2)
    const bad = { first: () => {}, later: () => {} }
    const trace = new Proxy(bad, {
      getOwnPropertyDescriptor(target, key) {
        order.push(key)
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    if (cycle) bad.first = trace
    const depth = draw(3)
    let item = trace
    for (let i = 0; i < depth; i++) item = { next: [item] }
    const resolve = branch.h.observe({ valid: edit(bits ^ 15), item }, 'input')
    bad.first = bad.later = null
    const path = 'input.item' + '.next[0]'.repeat(depth) + '.first'
    const reason = cycle ? 'holds itself, so it is not plain data' : 'is not plain data (function)'
    assert.throws(() => check(resolve(branch.h)), { message: 'a value at ' + path + ' ' + reason }, where)
    assert.deepEqual(order, ['first'], where)
    take(branch, bits) // Nothing read before the refusal can have advanced history.
  }

  const branches = [{ h: new History(kernel), log: [] }]
  const fork = ({ h, log }) => branches.push({ h: h.fork(), log: log.slice() })
  for (let turn = 0; turn < 48; turn++) {
    const index = draw(branches.length)
    const branch = branches[index]
    const { h, log } = branch
    where = 'seed ' + seed + ', turn ' + turn + ', branch ' + index
    switch (draw(8)) {
      case 0:
        fork(branch)
        break
      case 1:
        compare(log, h.take(detached), initial, 'detached')
        break
      case 2:
        enter(branch)
        break
      case 3:
        refuse(branch)
        break
      case 4:
        reenter(branch)
        break
      case 5: {
        const before = log.length
        h.begin()
        const bits = draw(16)
        take(branch, bits)
        if (draw(2)) fork(branch)
        enter(branch)
        const commit = !!draw(2)
        h.finish(commit)
        if (!commit) log.length = before
        take(branch, bits)
        break
      }
      case 6:
        answer(branch)
        break
      default:
        take(branch, draw(16))
    }
  }
  for (const [index, branch] of branches.entries()) {
    where = 'seed ' + seed + ', final branch ' + index
    enter(branch)
    take(branch, initial)
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': snapshot identities match an independent log across edits, refusals and branches', () => {
    for (let seed = 1; seed <= 32; seed++) run(kernel, seed)
  })
}
