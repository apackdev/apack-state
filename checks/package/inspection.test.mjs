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

  run('a wrapped refusal can inherit through its change without revisiting it', async (sys) => {
    const { wrap, check } = counter(Error.prototype)
    const change = wrap('change', { data: { n: 1 } })
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          A: (_, { refuse }) => {
            const refusal = Object.setPrototypeOf(refuse('denied', 'no'), Object.create(change))
            return answered(new Proxy(refusal, {}), change)
          },
        },
      }),
    )
    assert.equal((await sys.ask(h, 'A')).failure?.kind, 'denied')
    assert.equal(sys.read(h).data.n, 1)
    check()
  })

  for (const alias of ['self', 'wrapper', 'prototype'])
    for (const where of ['change', 'refusal', 'rollback', 'throw'])
      test(`${name} / wrapped refusal reuses the first prototype / ${alias} / ${where}`, async (t) => {
        let reads = 0
        const sys = make({ clock: manualClock(), onDefect() {} })
        t.after(() => sys.close())
        const h = sys.start(
          's',
          state()({
            data: { n: 0, item: null },
            answers: {
              A: (_, { refuse }) => {
                const data = {}
                const refusal = refuse('denied', 'no', data)
                const link = new Proxy(
                  {},
                  {
                    getPrototypeOf: () => (++reads === 1 ? Error.prototype : Object.prototype),
                  },
                )
                const wrapper = new Proxy(refusal, {
                  getPrototypeOf() {
                    if (alias === 'prototype') return link
                    if (alias === 'self') return ++reads === 1 ? wrapper : Error.prototype
                    return ++reads === 1 ? Error.prototype : Object.prototype
                  },
                  ownKeys: () => ['kind', 'message'],
                })
                const item = alias === 'prototype' ? link : wrapper
                const change = { data: { n: 1 } }
                if (where === 'change') change.data.item = item
                else data.item = item
                if (where === 'throw') throw wrapper
                return where === 'rollback' ? wrapper : answered(wrapper, change)
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'A')
        assert.equal(reads, 1)
        assert.equal(reply.failure?.kind, 'failed')
        assert.match(reply.failure.message, /not plain data/)
        assert.deepEqual(sys.read(h).data, { n: 0, item: null })
      })

  for (const where of ['earlier field', 'ancestor', 'inherited controls', 'missing fields'])
    test(`${name} / no second look at a payload prototype from ${where}`, async (t) => {
      const calls = []
      // oxlint-disable-next-line unicorn/no-thenable -- count inspections of a non-callable then
      const fields = where === 'missing fields' ? { data: { n: 1 } } : { constructor: null, then: null }
      const proto = new Proxy(fields, {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'constructor' || key === 'then') calls.push(key)
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      })
      const x = Object.create(proto)
      const give = () => {
        if (where === 'missing fields') return answered(x, proto)
        if (where === 'inherited controls') return answered({ proto, x }, Object.assign(x, { data: { n: 1 } }))
        if (where === 'earlier field') return { proto, x }
        fields.x = x
        return proto
      }
      const sys = make({ clock: manualClock(), onDefect() {} })
      t.after(() => sys.close())
      const h = sys.start('s', state()({ data: { n: 0 }, answers: { A: give } }))
      const reply = await sys.ask(h, 'A')
      assert.match(reply.failure?.message, /not plain data \(non-plain object\)/)
      assert.deepEqual(calls.sort(), where === 'missing fields' ? [] : ['constructor', 'then'])
    })

  for (const phase of ['answer', 'done'])
    run(`a preparation returned by ${phase} is data and its change is inspected once`, async (sys) => {
      let reads = 0
      const next = new Proxy(
        { data: { n: 1 } },
        {
          ownKeys(target) {
            reads++
            return Reflect.ownKeys(target)
          },
        },
      )
      const plan = () => prepared(7, next)
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          answers: (answer) => ({ answer: plan, done: answer({ work: () => 1, done: plan }) }),
        }),
      )
      const reply = await sys.ask(h, phase)
      assert.equal(reads, 1)
      assert.deepEqual(reply.value, prepared(7, { data: { n: 1 } }))
      assert.equal(sys.read(h).data.n, 0)
    })

  for (const via of ['answer', 'change'])
    test(`${name} / a tagged parent used as the prototype of its ${via} is inspected once`, async (t) => {
      let prototypes = 0
      let thens = 0
      const root = { ...answered(5), data: { n: 1 } }
      // oxlint-disable-next-line unicorn/no-thenable -- a second read would see a fraudulent thenable
      Object.defineProperty(root, 'then', { configurable: true, value: null })
      const tag = new Proxy(root, {
        getPrototypeOf(target) {
          prototypes++
          return Reflect.getPrototypeOf(target)
        },
        getOwnPropertyDescriptor(target, key) {
          if (key === 'then' && ++thens > 1) return { configurable: true, value() {} }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      })
      if (via === 'change') root.next = Object.create(tag)
      else root.answer = Object.create(tag)
      const sys = make({ clock: manualClock(), onDefect() {} })
      t.after(() => sys.close())
      const h = sys.start('s', state()({ data: { n: 0 }, answers: { A: () => tag } }))
      const reply = await sys.ask(h, 'A')
      assert.deepEqual([prototypes, thens], [1, 1])
      if (via === 'change') {
        assert.deepEqual(reply, { ok: true, value: 5 })
        assert.equal(sys.read(h).data.n, 1)
      } else assert.match(reply.failure?.message, /answer is not plain data/)
    })

  for (const phase of ['answer', 'prepare', 'done'])
    for (const via of ['payload', 'nested payload', 'change', 'change data']) {
      test(`${name} / ${phase} cannot read its control a second time through ${via}`, async (t) => {
        const change = { data: { n: 1, item: null } }
        const root = phase === 'prepare' ? { ...prepared(null, change) } : { ...answered(null, change) }
        const field = phase === 'prepare' ? 'input' : 'answer'
        const edge = via.startsWith('change') ? 'next' : field
        let reads = 0
        let prototypes = 0
        const result = new Proxy(root, {
          getPrototypeOf(target) {
            prototypes++
            return Reflect.getPrototypeOf(target)
          },
          getOwnPropertyDescriptor(target, key) {
            const d = Reflect.getOwnPropertyDescriptor(target, key)
            // A second observation would turn the cycle into ordinary data.
            return key === edge && ++reads > 1 ? { ...d, value: 1 } : d
          },
        })
        if (via === 'change data') change.data.item = result
        else root[edge] = via === 'nested payload' ? { item: result } : result
        let starts = 0
        const work = () => ++starts
        const defects = []
        const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
        t.after(() => sys.close())
        const h = sys.start(
          's',
          state()({
            data: { n: 0, item: null },
            answers: (answer) => ({
              answer: () => result,
              prepare: answer({ prepare: () => result, work }),
              done: answer({ work, done: () => result }),
            }),
          }),
        )
        const reply = await sys.ask(h, phase)
        assert.equal(reply.failure?.kind, 'failed')
        const payload = phase === 'prepare' ? 'prepared' : 'answer'
        const path = { payload, 'nested payload': payload + '.item', change: 'next', 'change data': 'data.item' }[via]
        const reason = 'a value at ' + path + ' holds itself, so it is not plain data'
        assert.ok(reply.failure.message.endsWith(reason), reply.failure.message)
        assert.equal(defects.length, 1)
        assert.ok(defects[0].endsWith(reason), defects[0])
        assert.deepEqual(sys.read(h).data, { n: 0, item: null })
        assert.equal(starts, phase === 'done' ? 1 : 0)
        assert.deepEqual([reads, prototypes], [1, 1])
      })
    }

  for (const phase of ['answer', 'prepare', 'done'])
    for (const nested of [false, true])
      for (const shape of ['class change', 'change as prototype']) {
        const field = phase === 'prepare' ? 'prepared' : 'answer'
        const path = nested ? field + '.x' : field
        test(`${name} / ${phase} refuses ${shape} at ${path} using its first inspection`, async (t) => {
          class Fields {}
          const inherited = shape === 'class change'
          const target = inherited
            ? Fields.prototype
            : Object.defineProperties(
                { data: { n: 1 } },
                {
                  constructor: { value: Fields },
                  // oxlint-disable-next-line unicorn/no-thenable -- only a second read would see a function
                  then: { configurable: true, value: null },
                },
              )
          let prototypes = 0
          let constructors = 0
          let thens = 0
          const proto = new Proxy(target, {
            getPrototypeOf(object) {
              prototypes++
              return Reflect.getPrototypeOf(object)
            },
            getOwnPropertyDescriptor(object, key) {
              if (key === 'constructor') constructors++
              // The inherited lookup finds no descriptor. The own lookup finds null.
              // A second read of either would incorrectly diagnose an async handler.
              if (key === 'then' && ++thens > 1) return { configurable: true, value() {} }
              return Reflect.getOwnPropertyDescriptor(object, key)
            },
          })
          const x = Object.create(proto)
          const change = inherited ? Object.assign(x, { data: { n: 1 } }) : proto
          const payload = nested ? { x } : x
          const give = () => answered(payload, change)
          let starts = 0
          const work = () => ++starts
          const defects = []
          const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
          t.after(() => sys.close())
          const h = sys.start(
            's',
            state()({
              data: { n: 0 },
              answers: (answer) => ({
                answer: give,
                prepare: answer({ prepare: () => prepared(payload, change), work }),
                done: answer({ work, done: give }),
              }),
            }),
          )
          const reply = await sys.ask(h, phase)
          assert.equal(reply.failure?.kind, 'failed')
          const reason = 'a value at ' + path + ' is not plain data (Fields)'
          assert.ok(reply.failure.message.endsWith(reason), reply.failure.message)
          assert.equal(defects.length, 1)
          assert.ok(defects[0].endsWith(reason), defects[0])
          assert.equal(sys.read(h).data.n, 0)
          assert.equal(starts, phase === 'done' ? 1 : 0)
          assert.deepEqual({ prototypes, constructors, thens }, { prototypes: 1, constructors: 1, thens: 1 })
        })
      }
}
