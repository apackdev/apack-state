import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { runtime } from '../../runtime/index.ts'
import { deepStrictEqual as equal, ok } from 'node:assert'
import { bench, of, only } from '../../conformance/bench.ts'
import { define, given } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

const success = { ok: true }
const failed = { ok: false, failure: { kind: 'failed', message: 'adapter failed' } }
const methods = { acquire() {}, release() {} }
const inputOf = (op, outcome = success, extra = {}) => ({
  kind: { acquire: 'acquired', update: 'updated', release: 'released' }[op.kind],
  hold: op.hold,
  ...(op.kind === 'update' && { operation: op.operation }),
  outcome,
  ...extra,
})
const calls = (outputs) => outputs.filter(({ kind }) => ['acquire', 'release', 'update'].includes(kind))

// holds: held.follows-fields
// holds: held.serial-updates
// holds: held.confirmed-handoff
test('changing holds agree on every output and outstanding operation under repeated edits and delayed landings', () => {
  for (let seed = 1; seed <= 160; seed++) {
    let word = seed
    const draw = (n) => ((word = (Math.imul(word, 1664525) + 1013904223) >>> 0) >>> 8) % n
    const changing = {
      ...methods,
      from: ['key'],
      args: (d) => (d.key === 4 ? new Map() : { key: d.key }),
      failed: () => {},
    }
    const state = define({
      data: { key: 0 },
      holds: { replace: changing, inPlace: { ...changing, update() {} } },
      on: { MOVE: (e) => ({ data: { key: e.key } }) },
    })
    const pair = [bench(core), bench(reference)]
    const pending = new Map()
    const cancelled = new Set()
    let last
    const take = (input, turn) => {
      const [a, b] = pair.map((run) => run.step(input))
      const replay = `seed ${seed}, turn ${turn}, ${JSON.stringify(input)}`
      equal(a, b, replay)
      equal(core.idle(pair[0].config), reference.idle(pair[1].config), replay)
      for (const fact of of(a, 'availability')) if (fact.supersede) cancelled.add(fact.supersede)
      for (const call of calls(a)) {
        ok(!pending.has(call.hold), replay)
        pending.set(call.hold, call)
      }
      ok(pending.size <= 2, replay)
    }
    take({ kind: 'start', ref: 's', state }, 0)
    for (let turn = 1; turn <= 48 || pending.size; turn++) {
      ok(turn <= 54, `seed ${seed} did not drain`)
      if (turn === 48) take({ kind: 'stop' }, turn)
      else if (turn < 48 && last && draw(8) === 0) take(last, turn)
      else if (turn < 48 && (!pending.size || draw(3)))
        take({ kind: 'event', to: 's', event: { type: 'MOVE', key: draw(5) } }, turn)
      else {
        const op = [...pending.values()][draw(pending.size)]
        pending.delete(op.hold)
        const skipped = op.kind !== 'release' && cancelled.has(op.operation ?? op.hold) && draw(2)
        last = inputOf(op, draw(9) === 0 ? failed : success, skipped ? { skipped: true } : {})
        take(last, turn)
      }
    }
    for (const b of pair) {
      equal(of(b.all, 'stopped').length, 1, `seed ${seed}`)
      ok(b.kernel.idle(b.config))
    }
  }
})

for (const kernel of [core, reference]) {
  const name = kernel === core ? 'core' : 'reference'
  test(name + ': a causal cycle survives release and acquisition, then an independent edit recovers', () => {
    const b = bench(kernel)
    const state = define({
      data: { a: 0, b: 0 },
      holds: {
        left: {
          ...methods,
          from: ['a'],
          args: (d) => d.a,
          acquired: ({ data }) => (data.a === 0 ? { data: { b: 1 } } : undefined),
        },
        right: {
          ...methods,
          from: ['b'],
          args: (d) => d.b,
          acquired: ({ data }) => (data.b === 1 ? { data: { a: 1 } } : undefined),
        },
      },
      on: { CHANGE: () => ({ data: { a: 2 } }) },
    })
    const [left, right] = calls(b.start('s', state))
    b.step(inputOf(right))
    const release = only(b.step(inputOf(left)), 'release')
    const fresh = only(b.step(inputOf(release)), 'acquire')
    const cycle = b.step(inputOf(fresh))
    const line = only(cycle, 'defect').message
    ok(line.includes('left') && line.includes('a') && line.includes('circle'), line)
    equal(calls(cycle), [])
    equal(
      of(cycle, 'availability').map(({ slot, status }) => [slot, status]),
      [
        [left.hold, 'failed'],
        [right.hold, 'ready'],
      ],
    )
    only(b.event('s', 'CHANGE'), 'release')
  })
  test(name + ': a replayed report keeps the issuing cause after settlement and through postponement', () => {
    const b = bench(kernel)
    const state = define({
      data: { x: 0 },
      initial: 'waiting',
      holds: { item: { ...methods, from: ['x'], args: (d) => d.x, update() {} }, listener: methods },
      states: { waiting: { postpones: ['SELF'] }, ready: {} },
      internal: { SELF: () => ({ data: { x: 2 } }) },
      on: { MOVE: () => ({ data: { x: 1 } }), READY: () => ({ at: 'ready' }) },
    })
    const [item, listener] = calls(b.start('s', state))
    b.step(inputOf(item))
    b.step(inputOf(listener))
    const op = only(b.event('s', 'MOVE'), 'update')
    equal(op.causes, [item.hold])
    ok(Object.isFrozen(op.causes))
    b.step(inputOf(op))
    const report = { kind: 'reported', hold: listener.hold, event: { type: 'SELF' } }
    for (const via of [['bad'], Array(1), Object.assign([item.hold], { [Symbol.iterator]: 8 }), [-1]]) {
      const invalid = b.step({ ...report, via })
      ok(only(invalid, 'defect').message.includes('resource cause'))
    }
    const via = [...op.causes]
    b.step({ ...report, via })
    via.length = 0
    const result = b.event('s', 'READY')
    equal(b.read('s').data.x, 2)
    ok(only(result, 'defect').message.includes('circle'))
    equal(calls(result), [])
  })

  test(name + ': delayed update reports require the same active revision when taken out of postponement', () => {
    for (const stale of [true, false]) {
      const b = bench(kernel)
      const state = define({
        data: { x: 0 },
        initial: 'waiting',
        holds: { item: { ...methods, from: ['x'], args: (d) => d.x, update() {} } },
        states: { waiting: { postpones: ['SELF'] }, ready: {} },
        internal: { SELF: () => ({ data: { x: 3 } }) },
        on: { MOVE: (e) => ({ data: { x: e.x } }), READY: () => ({ at: 'ready' }) },
      })
      b.step(inputOf(only(b.start('s', state), 'acquire')))
      const move = (x) => b.event('s', { type: 'MOVE', x })
      const op = only(move(1), 'update')
      b.step({ kind: 'reported', hold: op.hold, operation: op.operation, event: { type: 'SELF' } })
      b.step(inputOf(op))
      if (stale) move(2)
      const output = b.event('s', 'READY')
      equal(b.read('s').data.x, stale ? 2 : 3)
      equal(of(output, 'defect').length, stale ? 0 : 1)
      if (!stale) equal(only(output, 'availability').status, 'failed')
    }
  })
  test(name + ': an unrelated postponed report cannot turn an independent edit into feedback', () => {
    const b = bench(kernel)
    const state = define({
      data: { key: 'A', note: 0 },
      initial: 'waiting',
      holds: { item: { ...methods, from: ['key', 'note'], args: (d) => d.key, update() {} } },
      states: { waiting: { postpones: ['PULSE'] }, ready: {} },
      on: { MOVE: () => ({ data: { key: 'B' } }), READY: () => ({ at: 'ready', data: { key: 'C' } }) },
      internal: {
        PULSE: (_, s) => {
          s.raise({ type: 'CLEAR' })
          return { data: { note: 1 } }
        },
        CLEAR: (_, s) => ({ data: { note: 0, key: s.data.key } }),
      },
    })
    b.step(inputOf(only(b.start('s', state), 'acquire')))
    const { hold, operation } = only(b.event('s', 'MOVE'), 'update')
    b.step({ kind: 'reported', hold, operation, event: { type: 'PULSE' } })
    b.step({ kind: 'updated', hold, operation, outcome: success })
    const output = b.event('s', 'READY')
    equal(of(output, 'defect'), [])
    equal(only(output, 'update').input, 'C')
  })
  test(name + ': two postponed updates can each change their own inputs in the same step', () => {
    const b = bench(kernel)
    const item = (field) => ({ ...methods, from: [field], args: (d) => d[field], update() {} })
    const state = define({
      data: { a: 0, b: 0 },
      initial: 'waiting',
      holds: { left: item('a'), right: item('b') },
      states: { waiting: { postpones: ['EDIT'] }, ready: {} },
      on: { MOVE: () => ({ data: { a: 1, b: 1 } }), READY: () => ({ at: 'ready' }) },
      internal: { EDIT: (e) => ({ data: { [e.field]: 2 } }) },
    })
    for (const op of of(b.start('s', state), 'acquire')) b.step(inputOf(op))
    for (const [i, op] of of(b.event('s', 'MOVE'), 'update').entries()) {
      const event = { type: 'EDIT', field: i ? 'b' : 'a' }
      b.step({ kind: 'reported', hold: op.hold, operation: op.operation, event })
      b.step(inputOf(op))
    }
    const output = b.event('s', 'READY')
    equal(of(output, 'defect').length, 2)
    equal(calls(output), [])
  })
  test(name + ': both acquisition reports and raised events retain their cause through postponement', () => {
    for (const report of [false, true]) {
      const b = bench(kernel)
      const item = {
        ...methods,
        from: ['key'],
        args: (d) => d.key,
        update() {},
        acquired: (s) => {
          if (!report) s.raise({ type: 'EDIT' })
        },
      }
      // The first acquisition causes the second. A later independent update
      // changes the applied revision, but cannot change who caused the acquisition.
      const state = define({
        data: { owner: 0, key: 0 },
        initial: 'idle',
        holds: { parent: { ...methods, from: ['owner'], args: (d) => d.owner, acquired: () => ({ at: 'active' }) } },
        states: {
          idle: {},
          active: { holds: { item }, initial: 'waiting', states: { waiting: { postpones: ['EDIT'] }, ready: {} } },
        },
        on: { MOVE: () => ({ data: { key: 1 } }), READY: () => ({ at: 'active.ready' }) },
        internal: { EDIT: () => ({ data: { owner: 1 } }) },
      })
      const parent = only(b.start('s', state), 'acquire')
      const acquire = only(b.step(inputOf(parent)), 'acquire')
      b.step(inputOf(acquire))
      b.step(inputOf(only(b.event('s', 'MOVE'), 'update')))
      if (report) b.step({ kind: 'reported', hold: acquire.hold, event: { type: 'EDIT' } })
      const output = b.event('s', 'READY')
      ok(only(output, 'defect').message.includes('circle'))
      equal(only(output, 'availability').slot, parent.hold)
      equal(only(output, 'availability').status, 'failed')
      equal(calls(output), [])
    }
  })
  test(name + ': a late success at the step limit stays unavailable and is released only at exit', () => {
    for (const update of [false, true]) {
      const b = bench(kernel, { limits: { steps: update ? 2 : 1 } })
      const state = define({
        data: { key: 'A' },
        holds: { item: { ...methods, from: ['key'], args: (d) => d.key, update() {} } },
        on: { MOVE: () => ({ data: { key: 'B' } }) },
      })
      let op = only(b.start('s', state), 'acquire')
      if (update) {
        b.step(inputOf(op))
        op = only(b.event('s', 'MOVE'), 'update')
      }
      const output = b.step(inputOf(op))
      equal(only(output, 'availability').status, 'failed')
      equal(calls(output), [])
      const release = only(b.stop(), 'release')
      equal(release.hold, op.hold)
      only(b.step(inputOf(release)), 'stopped')
    }
  })
  test(name + ': a malformed update can never confer readiness, even when skipped', () => {
    for (const skipped of [false, true]) {
      const b = bench(kernel)
      const state = define({
        data: { key: 'A' },
        holds: { item: { ...methods, from: ['key'], args: (d) => d.key, update() {} } },
        on: { MOVE: (e) => ({ data: { key: e.key } }) },
      })
      b.step(inputOf(only(b.start('s', state), 'acquire')))
      const move = (key) => b.event('s', { type: 'MOVE', key })
      const update = only(move('B'), 'update')
      const output = b.step(inputOf(update, {}, skipped ? { skipped: true } : {}))
      only(output, 'defect')
      equal(only(output, 'availability').status, 'failed')
      if (skipped) {
        equal(calls(output), [])
        equal(only(move('C'), 'update').input, 'C')
      } else {
        b.step(inputOf(only(output, 'release')))
        equal(calls(move('C')), [])
      }
    }
  })
  test(
    name + ': rollback and replay preserve the initial selector and same-step exit withdraws its reservation',
    () => {
      let n = 0,
        rollback = false
      const b = bench(kernel, {
        unit: (run) => {
          run()
          if (rollback) throw new Error('unit failed')
        },
      })
      const hold = { ...methods, from: ['x'], args: (d) => (n++, d.x), update() {} }
      const state = define({
        data: { x: 0 },
        initial: 'off',
        states: {
          off: {},
          active: {
            data: { local: 0 },
            holds: { item: hold },
            internal: { LEAVE: () => ({ at: 'off' }) },
            on: { OTHER: () => ({ data: { local: 1 } }) },
          },
        },
        on: {
          START: () => ({ at: 'active' }),
          MOVE: () => ({ data: { x: 1 } }),
          PASS: (_, s) => {
            s.raise({ type: 'LEAVE' })
            return { at: 'active' }
          },
        },
      })
      b.start('s', state)
      equal(calls(b.event('s', 'PASS')), [])
      equal(n, 0)
      b.step(inputOf(only(b.event('s', 'START'), 'acquire')))
      b.event('s', 'OTHER')
      rollback = true
      equal(calls(b.event('s', 'MOVE')), [])
      equal(n, 1)
      rollback = false
      const { config, history, now } = b
      const first = b.event('s', 'MOVE')
      Object.assign(b, { config, history, now })
      equal(b.event('s', 'MOVE'), first)
      equal(only(first, 'update').input, 1)
    },
  )
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': confirmed replacement retains only the current handle and retirement signal', async (t) => {
    const refs = []
    let releases = 0
    const sys = runtime(kernel)({ clock: { now: () => 0, after: () => () => {} }, volatile: (fn) => fn() })
    t.after(() => sys.close())
    const token = sys.start(
      's',
      define({
        data: { n: 0 },
        holds: {
          resource: {
            from: ['n'],
            args: (d) => d.n,
            acquire(n, { retiring }) {
              const handle = { n }
              refs.push(new WeakRef(handle), new WeakRef(retiring))
              return handle
            },
            release(handle) {
              equal(handle.n, releases++)
            },
          },
        },
        on: { NEXT: (_, s) => ({ data: { n: s.data.n + 1 } }) },
      }),
    )
    await sys.settled()
    for (let i = 0; i < 32; i++) {
      await sys.send(token, { type: 'NEXT' })
      await sys.settled()
    }
    equal(releases, 32)
    equal(refs.length, 66)
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    const live = async (count) => {
      let left
      for (let i = 0; i < 8; i++) {
        await turn()
        gc()
        left = refs.filter((ref) => ref.deref() !== undefined)
        if (left.length === count) break
      }
      equal(left.length, count)
    }
    await live(2)
    await sys.stop(token)
    equal(releases, 33)
    await live(0)
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  const moving = { ...methods, from: ['key'], args: (d) => d.key }
  for (const delivery of ['acquired', 'failed', 'report']) {
    test(name + ': entry-only ' + delivery + ' keeps the cause that entered its state', () => {
      const b = bench(kernel)
      const change = () => ({ at: 'idle', data: { key: 1 } })
      const state = define({
        data: { key: 0 },
        initial: 'idle',
        holds: { parent: { ...moving, acquired: () => ({ at: 'active' }) } },
        states: {
          idle: {},
          active: {
            holds: { bridge: { ...methods, acquired: delivery === 'acquired' ? change : undefined, failed: change } },
            internal: { EDIT: change },
          },
        },
        on: { OTHER: () => ({ data: { key: 2 } }) },
      })
      const parent = only(b.start('s', state), 'acquire')
      const bridge = only(b.step(inputOf(parent)), 'acquire')
      let next = b.step(inputOf(bridge, delivery === 'failed' ? failed : success))
      if (delivery === 'report') next = b.step({ kind: 'reported', hold: bridge.hold, event: { type: 'EDIT' } })
      ok(only(next, 'defect').message.includes('circle'))
      equal(
        of(next, 'release').some((x) => x.hold === parent.hold),
        false,
      )
      equal(only(b.event('s', 'OTHER'), 'release').hold, parent.hold)
    })
  }
  for (const declaration of ['entry', 'field'])
    for (const independent of [false, true]) {
      test(
        name +
          ': a postponed event cannot ' +
          (independent ? 'invent' : 'erase') +
          ' the cause of a child start by ' +
          declaration,
        () => {
          const b = bench(kernel)
          const kid = define({ holds: { child: { ...methods, acquired: ({ tell }) => tell('s', { type: 'EDIT' }) } } })
          const open = () => ({ at: 'active', data: { open: true } })
          const state = define({
            data: { key: 0, open: false },
            initial: 'idle',
            holds: { parent: { ...moving, acquired: independent ? undefined : open } },
            states: {
              idle: { postpones: ['NOISE'] },
              active: declaration === 'entry' ? { starts: { kid: { state: kid } } } : {},
            },
            ...(declaration === 'field' && {
              starts: { kid: { state: kid, from: ['open'], args: (d) => (d.open ? {} : null) } },
            }),
            on: { NOISE() {}, OPEN: open, EDIT: () => ({ data: { key: 1 } }) },
          })
          const parent = only(b.start('s', state), 'acquire')
          if (independent) {
            b.step(inputOf(parent))
            b.step({ kind: 'reported', hold: parent.hold, event: { type: 'NOISE' } })
          } else b.event('s', 'NOISE')
          const child = only(independent ? b.event('s', 'OPEN') : b.step(inputOf(parent)), 'acquire')
          const next = b.step(inputOf(child))
          equal(
            of(next, 'defect').map((x) => x.message.includes('circle')),
            independent ? [] : [true],
          )
          equal(
            of(next, 'release').map((x) => x.hold),
            independent ? [parent.hold] : [],
          )
        },
      )
    }
  for (const keyed of [false, true]) {
    test(name + ': a second evaluation preserves an unchanged pending child request, keyed=' + keyed, () => {
      const b = bench(kernel)
      const kid = define({
        data: { version: given },
        holds: {
          bridge: {
            ...methods,
            acquired: ({ tell, data }) => {
              if (data.version === 1) tell('s', { type: 'EDIT' })
            },
          },
        },
      })
      const state = define({
        data: { key: 0, version: 0, extra: false, noise: 0 },
        initial: 'idle',
        holds: { parent: { ...moving, acquired: () => ({ at: 'active', data: { version: 1 } }) } },
        states: { idle: { postpones: ['EXTRA'] }, active: {} },
        starts: {
          kid: {
            state: kid,
            from: ['version', 'noise'],
            ...(keyed && { each: () => ['a', 'b'] }),
            args: (d, key) => ({ version: key === 'b' ? d.noise : d.version }),
          },
          other: {
            state: define({ setup: ({ tell }) => tell('s', { type: 'NOISE' }) }),
            from: ['extra'],
            args: (d) => (d.extra ? {} : null),
          },
        },
        on: {
          EXTRA: () => ({ data: { extra: true } }),
          NOISE: () => ({ data: { noise: 2 } }),
          EDIT: () => ({ data: { key: 1 } }),
        },
      })
      const [parent, ...children] = of(b.start('s', state), 'acquire')
      for (const child of children) b.step(inputOf(child))
      b.event('s', 'EXTRA')
      const changed = b.step(inputOf(parent))
      equal(b.read('s').data.noise, 2)
      const replacement = of(changed, 'acquire')[0]
      const output = b.step(inputOf(replacement))
      ok(only(output, 'defect').message.includes('circle'))
      equal(of(output, 'release'), [])
    })
  }
  for (const independent of [false, true]) {
    test(name + ': a second evaluation preserves a pending child removal, independent=' + independent, () => {
      const b = bench(kernel)
      const remove = () => ({ at: 'active', data: { open: false } })
      const state = define({
        data: { key: 0, open: true, extra: false, noise: 0 },
        initial: 'idle',
        holds: { parent: { ...moving, acquired: independent ? undefined : remove } },
        states: { idle: { postpones: ['EXTRA'] }, active: {} },
        starts: {
          kid: {
            state: define({
              data: { id: given },
              exit: ({ tell, data }) => {
                if (data.id === 'a') tell('s', { type: 'EDIT' })
              },
            }),
            from: ['open', 'noise'],
            each: (d) => (d.open ? ['a', 'b'] : ['b']),
            args: (d, key) => ({ id: key === 'a' ? 'a' : d.noise }),
          },
          other: {
            state: define({ setup: ({ tell }) => tell('s', { type: 'NOISE' }) }),
            from: ['extra'],
            args: (d) => (d.extra ? {} : null),
          },
        },
        on: {
          REMOVE: remove,
          EXTRA: () => ({ data: { extra: true } }),
          NOISE: () => ({ data: { noise: 1 } }),
          EDIT: () => ({ data: { key: 1 } }),
        },
      })
      const parent = only(b.start('s', state), 'acquire')
      // Starting the other child changes b before a exits. Reverse the two
      // causes to check that b can neither erase nor invent a circle for a.
      if (independent) {
        b.step(inputOf(parent))
        b.step({ kind: 'reported', hold: parent.hold, event: { type: 'EXTRA' } })
      } else b.event('s', 'EXTRA')
      const output = independent ? b.event('s', 'REMOVE') : b.step(inputOf(parent))
      equal(b.read('s').data, { key: 1, open: false, extra: true, noise: 1 })
      equal(
        of(output, 'defect').map((x) => x.message.includes('circle')),
        independent ? [] : [true],
      )
      equal(
        of(output, 'release').map((x) => x.hold),
        independent ? [parent.hold] : [],
      )
    })
  }
  test(name + ': a live watcher retains no chain of departed slots', () => {
    const b = bench(kernel)
    const side = (at) => ({ holds: { watch: moving }, internal: { NEXT: () => ({ at }) } })
    let next = b.start('s', define({ data: { key: 0 }, initial: 'a', states: { a: side('b'), b: side('a') } }))
    let size
    for (let i = 0; i <= 256; i++) {
      for (const op of of(next, 'release')) b.step(inputOf(op))
      const op = only(next, 'acquire')
      b.step(inputOf(op))
      ok(kernel.idle(b.config))
      if (i === 32) size = kernel.size(b.config)
      if (i === 256) equal(kernel.size(b.config), size)
      next = b.step({ kind: 'reported', hold: op.hold, event: { type: 'NEXT' } })
    }
    equal(of(b.all, 'defect'), [])
  })
  for (const action of ['acquire', 'update']) {
    test(name + ': invalid selection cannot retry the same failed ' + action + ' target', () => {
      const b = bench(kernel)
      const state = define({
        data: { key: action === 'acquire' ? 'B' : 'A' },
        holds: {
          h: { ...moving, args: (d) => (d.key === '!' ? new Map() : { value: d.key }), update() {}, failed() {} },
        },
        on: { EDIT: (e) => ({ data: { key: e.key } }) },
      })
      const change = (key) => b.event('s', { type: 'EDIT', key })
      const op = only(b.start('s', state), 'acquire')
      if (action === 'acquire') b.step(inputOf(op, failed))
      else {
        b.step(inputOf(op))
        const release = only(b.step(inputOf(only(change('B'), 'update'), failed)), 'release')
        b.step(inputOf(release))
      }
      only(change('!'), 'defect')
      const again = change('B')
      equal(calls(again), [])
      equal(only(again, 'availability').status, 'failed')
      equal(only(change('C'), 'acquire').input, { value: 'C' })
    })
  }
  // holds: held.released-in-order
  for (const reverse of [false, true])
    for (const nested of [false, true]) {
      test(
        name +
          ': exit orders releases across updates, ' +
          (nested ? 'nested' : 'siblings') +
          ', ' +
          (reverse ? 'last' : 'first') +
          ' update lands first',
        () => {
          const b = bench(kernel)
          const item = { ...moving, update() {} }
          const rest = { last: item, static: methods }
          const state = define({
            data: { key: 0 },
            holds: nested ? rest : { first: item, ...rest },
            ...(nested && { initial: 'in', states: { in: { holds: { first: item } } } }),
            on: { EDIT: () => ({ data: { key: 1 } }) },
          })
          const opened = of(b.start('s', state), 'acquire')
          const [first, last, plain] = nested ? [opened[2], opened[0], opened[1]] : opened
          for (const call of opened) b.step(inputOf(call))
          const updates = of(b.event('s', 'EDIT'), 'update')
          const settle = (op, skip) =>
            b.step(
              inputOf(
                updates.find((x) => x.hold === op.hold),
                skip ? failed : success,
                skip ? { skipped: true } : {},
              ),
            )
          const exit = b.stop()
          equal(
            of(exit, 'availability').map(({ hold, after }) => [hold, after]),
            [
              [first.hold, undefined],
              [last.hold, first.hold],
              [plain.hold, last.hold],
            ],
          )
          equal(of(exit, 'release'), [])
          const early = settle(reverse ? last : first, true)
          equal(
            of(early, 'release').map((x) => x.hold),
            reverse ? [] : [first.hold],
          )
          const late = settle(reverse ? first : last, false)
          const releases = of([...early, ...late], 'release')
          equal(
            releases.map((x) => x.hold),
            [first.hold, last.hold, plain.hold],
          )
          for (const call of releases.reverse()) b.step(inputOf(call))
          equal(of(b.all, 'defect'), [])
          only(b.all, 'stopped')
          ok(kernel.idle(b.config))
        },
      )
    }
}
