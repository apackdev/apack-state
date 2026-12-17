import assert from 'node:assert/strict'
import { test } from 'node:test'
import { state, system, answered, prepared, defineNet } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { define } from '../../contract/index.ts'

// Count the operations on the caller's objects, including missing descriptors.
// No test assertion should need to look inside a source proxy.
function counter(proto) {
  const nodes = []
  const wrap = (label, value, prototype = proto) => {
    const reads = { label, prototypes: 0, keys: 0, fields: new Map(Reflect.ownKeys(value).map((k) => [k, 0])) }
    nodes.push(reads)
    return new Proxy(Object.setPrototypeOf(value, prototype), {
      getPrototypeOf(target) {
        reads.prototypes++
        return Reflect.getPrototypeOf(target)
      },
      ownKeys(target) {
        reads.keys++
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, k) {
        reads.fields.set(k, (reads.fields.get(k) ?? 0) + 1)
        return Reflect.getOwnPropertyDescriptor(target, k)
      },
    })
  }
  const graph = (label, extra) => {
    const child = wrap(label + '.child', { n: 1 })
    const array = wrap(label + '.array', [child, child], Array.prototype)
    const root = { ...extra, child, array, [Symbol(label)]: child }
    Object.defineProperty(root, 'hidden', { value: child })
    return wrap(label, root)
  }
  const check = () => {
    for (const { label, prototypes, keys, fields } of nodes) {
      assert.equal(prototypes, 1, label + ' prototype')
      assert.equal(keys, 1, label + ' keys')
      for (const [key, visits] of fields) assert.equal(visits, 1, label + '.' + String(key))
    }
  }
  return { wrap, graph, check }
}

// holds: data.plain-values
for (const later of ['trap', 'Map']) {
  test('a definition used as data fails at its first executable field before ' + later, () => {
    let visits = 0
    const bad = state()({ on: { INC() {} } })
    const tail =
      later === 'Map'
        ? new Map()
        : new Proxy(
            {},
            {
              ownKeys() {
                visits++
                throw Error('read later')
              },
            },
          )
    assert.throws(() => state()({ data: { bad, later: tail } }), /bad\.on\.INC.*function/)
    assert.equal(visits, 0)
  })
}

// holds: data.checked-once
for (const [name, make] of Object.entries({ core: system, reference: runtime(reference) })) {
  const run = (title, body) =>
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await body(sys)
      assert.deepEqual(defects, [])
    })

  run('a built definition shared by a default and a child remains startable', async (sys) => {
    const child = state()({ data: { n: 1 } })
    const parent = state()({ data: { saved: child }, starts: { c: { state: child } } })
    const h = sys.start('s', parent.starts.c.state)
    assert.equal(sys.read(h)?.data.n, 1)
  })

  for (const kind of ['fields', 'draft'])
    run('a composed ' + kind + ' handler can spread a returned change', async (sys) => {
      const base = state()({
        data: { n: 0 },
        on: {
          SET: () =>
            kind === 'draft'
              ? {
                  data(d) {
                    d.n++
                  },
                }
              : { data: { n: 1 } },
        },
      })
      const h = sys.start('s', state()({ data: { n: 0 }, on: { SET: (e, s) => ({ ...base.on.SET(e, s) }) } }))
      await sys.send(h, { type: 'SET' })
      assert.equal(sys.read(h).data.n, 1)
    })

  run('a completed change inspection survives revocation', async (sys) => {
    const { proxy, revoke } = Proxy.revocable(
      { data: { n: 1 } },
      {
        getOwnPropertyDescriptor(t, k) {
          const d = Reflect.getOwnPropertyDescriptor(t, k)
          if (k === 'data') revoke()
          return d
        },
      },
    )
    const h = sys.start('s', state()({ data: { n: 0 }, answers: { A: () => answered(proxy, proxy) } }))
    const reply = await sys.ask(h, 'A')
    assert.deepEqual([reply.value?.data.n, sys.read(h).data.n], [1, 1])
  })

  run('an inspection cannot resolve a name or make its failure count against the handler', async (sys) => {
    let attempts = 0
    const build = defineNet({
      resolve(name) {
        if (name === 'missing') {
          attempts++
          throw Error('missing')
        }
        return name
      },
    }).state()
    const change = (ctx) =>
      new Proxy(
        { __proto__: null, data: { n: 1 } },
        {
          ownKeys(target) {
            try {
              ctx.tell('missing', { type: 'BAD' })
            } catch {}
            return Reflect.ownKeys(target)
          },
        },
      )
    const h = sys.start(
      's',
      build({
        data: { n: 0 },
        on: { SET: (_, ctx) => change(ctx) },
        answers: (answer) => ({
          ONE: (_, ctx) => answered(1, change(ctx)),
          PREPARE: answer({ prepare: (_, ctx) => prepared(1, change(ctx)), work: (x) => x }),
          DONE: answer({ work: () => 1, done: (o, ctx) => answered(o.value, change(ctx)) }),
        }),
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.equal(sys.read(h).data.n, 1)
    for (const ask of ['ONE', 'PREPARE', 'DONE']) assert.equal((await sys.ask(h, ask)).value, 1)
    assert.deepEqual([sys.read(h).data.n, attempts], [1, 0])
  })

  for (const [kind, proto] of Object.entries({
    plain: Object.prototype,
    null: null,
    instance: class Fields {}.prototype,
  }))
    run('inspection cannot reuse a returned scope / ' + kind, async (sys) => {
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          on: {
            SET: (_, ctx) =>
              new Proxy(Object.assign(Object.create(proto), { data: { n: 1 } }), {
                ownKeys(t) {
                  try {
                    ctx.raise({ type: 'BAD' })
                  } catch {}
                  return Reflect.ownKeys(t)
                },
              }),
          },
          internal: { BAD: () => ({ data: { n: 99 } }) },
        }),
      )
      await sys.send(h, { type: 'SET' })
      assert.equal(sys.read(h).data.n, 1)
    })

  for (const [kind, proto] of Object.entries({ plain: Object.prototype, null: null })) {
    run('each outside object is inspected once / ' + kind, async (sys) => {
      const { wrap, graph, check } = counter(proto)
      const seen = []
      const record = (x) => {
        assert.equal(x.child, x.array[1])
        assert.equal(x.hidden, x.child)
        assert.equal(x[Object.getOwnPropertySymbols(x)[0]], x.child)
        seen.push(x.child.n)
      }
      const h = sys.start(
        's',
        state()({
          data: wrap('defaults', { item: graph('default'), n: 0 }),
          on: {
            SET: (event, { raise }) => {
              record(event)
              raise(graph('raise', { type: 'UP' }))
              return wrap('change', { data: wrap('fields', { item: graph('set') }) })
            },
            EDIT: () =>
              wrap('draft change', {
                data(d) {
                  d.item = graph('draft')
                },
              }),
          },
          internal: { UP: (event) => void record(event) },
          answers: (answer) => ({
            GET: (args) => {
              record(args)
              return graph('answer')
            },
            DENY: (_, { refuse }) => refuse('denied', 'no', wrap('refusal', { reason: graph('reason') })),
            SAVE: answer({
              prepare: () =>
                prepared(graph('prepared'), wrap('prepare change', { data: wrap('prepare fields', { n: 1 }) })),
              work: (input) => {
                record(input)
                return graph('work')
              },
              done: (outcome) => {
                record(outcome.value)
                return answered(graph('done'), wrap('done change', { data: wrap('done fields', { n: 2 }) }))
              },
            }),
          }),
        }),
      )
      record(sys.read(h).data.item)
      await sys.send(h, graph('event', { type: 'SET' }))
      record(sys.read(h).data.item)
      const before = sys.read(h).data.item
      await sys.send(h, wrap('edit event', { type: 'EDIT' }))
      assert.notEqual(sys.read(h).data.item, before)
      record(sys.read(h).data.item)
      record((await sys.ask(h, 'GET', graph('args'))).value)
      record((await sys.ask(h, 'DENY')).failure.reason)
      record((await sys.ask(h, 'SAVE')).value)
      assert.equal(sys.read(h).data.n, 2)
      assert.equal(seen.length, 11)
      check()
    })

    run('load, run and child arguments / ' + kind, async (sys) => {
      const { graph, wrap, check } = counter(proto)
      const seen = []
      const job = (label) => ({
        args: () => graph(label + ' args'),
        work: (input) => {
          seen.push(input.child.n)
          return graph(label + ' work')
        },
        done: (o) => void seen.push(o.value.child.n),
      })
      const child = state()({ data: { row: null }, entered: ({ data }) => void seen.push(data.row.child.n) })
      sys.start(
        'jobs',
        state()({
          loads: (load) => ({ page: load(job('load')) }),
          run: (run) => run(job('run')),
          starts: (start) => ({
            child: start({ state: child, args: () => wrap('child args', { row: graph('row') }) }),
          }),
        }),
      )
      await sys.settled()
      assert.deepEqual(seen, [1, 1, 1, 1, 1])
      check()
    })

    for (const phase of ['answer', 'prepare', 'done'])
      for (const nested of [false, true]) {
        run(
          phase + ' shares its change with its ' + (nested ? 'nested' : 'root') + ' payload / ' + kind,
          async (sys) => {
            const { wrap, check } = counter(proto)
            const extra = Symbol('extra')
            const shared = wrap('shared', { n: 1 })
            const raw = { data: wrap('fields', { n: 1 }), [extra]: shared }
            Object.defineProperty(raw, 'hidden', { value: shared })
            const x = wrap('change', raw)
            const payload = nested ? wrap('payload', { x }) : x
            const give = () => wrap('answered', { ...answered(payload, x) })
            const h = sys.start(
              's',
              state()({
                data: { n: 0 },
                answers: (answer) => ({
                  A:
                    phase === 'answer'
                      ? give
                      : phase === 'prepare'
                        ? answer({ prepare: () => wrap('prepared', { ...prepared(payload, x) }), work: (r) => r })
                        : answer({ work: () => true, done: give }),
                }),
              }),
            )
            const reply = await sys.ask(h, 'A')
            assert.equal(reply.ok, true)
            assert.equal(sys.read(h).data.n, 1)
            const returned = nested ? reply.value.x : reply.value
            assert.equal(returned.data.n, 1)
            assert.equal(returned.hidden.n, 1)
            assert.equal(returned.hidden, returned[extra])
            assert.equal(Object.prototype.propertyIsEnumerable.call(returned, 'hidden'), false)
            check()
          },
        )
      }
  }

  for (const inherited of [false, true])
    for (const builder of [state(), define])
      run(
        (builder === define ? 'raw' : 'typed') + ' result agrees with stored data, inherited=' + inherited,
        async (sys) => {
          let n = 0
          const x = new Proxy(
            { data: {} },
            {
              getOwnPropertyDescriptor(target, key) {
                return key === 'data'
                  ? { value: { n: ++n }, enumerable: true, configurable: true }
                  : Reflect.getOwnPropertyDescriptor(target, key)
              },
            },
          )
          const h = sys.start(
            's',
            builder({ data: { n: 0 }, answers: { A: () => answered(x, inherited ? Object.create(x) : x) } }),
          )
          const reply = await sys.ask(h, 'A')
          assert.deepEqual([sys.read(h).data.n, reply.value.data.n, n], [1, 1, 1])
        },
      )

  run('a class change with inherited data has one prototype read', async (sys) => {
    class Fields {}
    Fields.prototype.data = { n: 1 }
    const { wrap, check } = counter(Fields.prototype)
    const next = wrap('change', new Fields())
    const h = sys.start('s', state()({ data: { n: 0 }, on: { SET: () => next } }))
    await sys.send(h, { type: 'SET' })
    assert.equal(sys.read(h).data.n, 1)
    check()
  })
}
