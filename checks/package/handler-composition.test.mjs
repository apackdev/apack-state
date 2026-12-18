import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state, prepared, answered } from '../../package/index.ts'
import { define } from '../../contract/index.ts'
import { manualClock } from '../../package/testing.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (title, run) =>
    test(name + ' ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects, t)
    })
  const base = state()({
    data: { n: 0 },
    on: { INC: () => ({ data: { n: 1 } }) },
    answers: {
      A: () =>
        answered(1, {
          data(d) {
            d.n++
          },
        }),
    },
  })
  check('spread the fields of an answer draft', async (sys) => {
    const h = sys.start(
      's',
      state()({
        data: { n: 0, other: 0 },
        answers: {
          A: (_, s) => {
            const r = base.answers.A({}, s)
            return answered(r.answer, { data: { ...r.next.data, other: 2 } })
          },
        },
      }),
    )
    assert.equal((await sys.ask(h, 'A')).ok, true)
    assert.deepEqual(sys.read(h).data, { n: 1, other: 2 })
  })
  check('change returned as answer and applied', async (sys) => {
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          A: (_, s) => {
            const r = base.on.INC({ type: 'INC' }, s)
            return answered(r, r)
          },
        },
      }),
    )
    assert.deepEqual(await sys.ask(h, 'A'), { ok: true, value: { data: { n: 1 } } })
    assert.equal(sys.read(h).data.n, 1)
  })
  for (const field of ['then', 'data'])
    check('validate composed change after adding ' + field, async (sys, defects) => {
      let reads = 0
      const h = sys.start(
        's',
        state()({
          data: { n: 0, x: 0 },
          internal: { RAISED: () => ({ data: { x: 9 } }) },
          on: {
            INC: (e, s) => {
              const r = base.on.INC(e, s)
              // oxlint-disable-next-line unicorn/no-thenable -- test a malformed composed change
              if (field === 'then') r.then = () => {}
              else
                Object.defineProperty(r, 'data', {
                  get() {
                    reads++
                    try {
                      s.raise({ type: 'RAISED' })
                    } catch {}
                    return { n: 2 }
                  },
                })
              return r
            },
          },
        }),
      )
      await sys.send(h, { type: 'INC' })
      assert.deepEqual([sys.read(h).data, reads, defects.length], [{ n: 0, x: 0 }, 0, 1])
    })
  check('discarded typed answer cannot enable a raw draft', async (sys) => {
    let edits = 0
    const pure = state()({ answers: { GET: () => 1 } })
    const h = sys.start(
      's',
      define({
        data: { n: 0 },
        answers: {
          A: (_, s) => {
            pure.answers.GET({}, s)
            return answered(1, {
              data(d) {
                edits++
                d.n++
              },
            })
          },
        },
      }),
    )
    const r = await sys.ask(h, 'A')
    assert.deepEqual([r.ok, edits, sys.read(h).data.n], [false, 0, 0])
  })
  check('bare payload keeps draft aliases', async (sys) => {
    const data = { row: { n: 0 }, alias: null }
    const edit = state()({
      data,
      on: {
        EDIT: () => ({
          data(d) {
            d.row.n++
            d.alias = { row: d.row }
          },
        }),
      },
    })
    const h = sys.start('s', state()({ data, answers: { COPY: (_, s) => edit.on.EDIT({ type: 'EDIT' }, s).data } }))
    const r = await sys.ask(h, 'COPY')
    assert.equal(r.value.row.n, 1)
    assert.equal(r.value.row, r.value.alias.row)
  })
  check('prepared is data as a final answer', async (sys) => {
    const plan = { ...prepared(1), label: 'A' }
    const h = sys.start(
      's',
      state()({ data: { plan }, answers: { GET: (_, s) => s.data.plan, BAD: () => ({ ...plan, bad: new Map() }) } }),
    )
    const reply = await sys.ask(h, 'GET')
    const bad = await sys.ask(h, 'BAD')
    assert.deepEqual([reply.value.label, reply.value === sys.read(h).data.plan, bad.ok], ['A', true, false])
  })
  check('only a control at the matching result position executes its change', async (sys, defects) => {
    const set = (n) => ({ data: { n } })
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: (answer) => ({
          ANSWER: () => ({ ...answered(7, set(1)) }),
          PREPARE: answer({ prepare: () => ({ ...prepared(8, set(2)) }), work: (n) => n, done: (o) => o.value }),
          PLAN: () => ({ ...prepared(9, set(3)), label: 'A' }),
          NESTED: () => answered({ ...answered(10, set(4)), label: 'B' }),
        }),
      }),
    )
    for (const [key, value, n] of [
      ['ANSWER', 7, 1],
      ['PREPARE', 8, 2],
      ['PLAN', { ...prepared(9, set(3)), label: 'A' }, 2],
      ['NESTED', { ...answered(10, set(4)), label: 'B' }, 2],
    ]) {
      assert.deepEqual(await sys.ask(h, key), { ok: true, value })
      assert.equal(sys.read(h).data.n, n)
    }
    assert.deepEqual(defects, [])
  })
  check('event and answer changes are ordinary fresh objects when called directly', async (sys) => {
    const edit = {
      data(d) {
        d.n++
      },
    }
    const inner = state()({ data: { n: 0 }, on: { INC: () => edit }, answers: { A: () => answered(1, edit) } })
    const seen = []
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        on: {
          INC: (e, s) => {
            for (let i = 0; i < 2; i++) seen.push(inner.on.INC(e, s), inner.answers.A({}, s).next)
          },
        },
      }),
    )
    await sys.send(h, { type: 'INC' })
    assert.equal(new Set(seen).size, 4)
    for (const next of seen) {
      assert.equal(Object.getPrototypeOf(next), Object.prototype)
      assert.deepEqual({ ...next.data }, { n: 1 })
    }
    assert.equal(typeof edit.data, 'function')
  })

  for (const kind of ['bare', 'nested', 'same change', 'bare shared', 'nested change', 'event change'])
    check('one original observation through a composed ' + kind, async (sys, defects) => {
      let keys = 0,
        prototypes = 0,
        fields = 0
      const item = new Proxy(
        { data: { n: 1 } },
        {
          getPrototypeOf(target) {
            prototypes++
            return Reflect.getPrototypeOf(target)
          },
          ownKeys(target) {
            keys++
            return Reflect.ownKeys(target)
          },
          getOwnPropertyDescriptor(target, key) {
            if (key === 'data') fields++
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      )
      const inner = state()({
        data: { n: 0 },
        on: { GET: () => item },
        answers: {
          GET: () =>
            kind === 'bare' || kind === 'nested' ? item : answered(kind === 'nested change' ? { item } : item, item),
        },
      })
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          answers: {
            GET: (_, s) => {
              if (kind === 'event change') return answered(item, inner.on.GET({ type: 'GET' }, s))
              const r = inner.answers.GET({}, s)
              return kind === 'nested' ? { item: r } : kind === 'bare shared' ? r.answer : r
            },
          },
        }),
      )
      const r = await sys.ask(h, 'GET')
      assert.deepEqual(defects, [])
      assert.equal((r.value.item ?? r.value).data.n, 1)
      assert.deepEqual([keys, prototypes, fields], [1, 1, 1])
    })

  check('discarding a rebuilt definition cannot enable a raw edit', async (sys) => {
    const child = state()({ answers: { A: () => 1 } })
    const rebuilt = state()({ answers: child.answers })
    const h = sys.start(
      's',
      define({
        data: { n: 0 },
        answers: {
          A: (_, s) => {
            rebuilt.answers.A({}, s)
            return answered(1, {
              data(d) {
                d.n++
              },
            })
          },
        },
      }),
    )
    assert.equal((await sys.ask(h, 'A')).ok, false)
    assert.equal(sys.read(h).data.n, 0)
  })

  for (const form of ['direct', 'spread', 'rebuilt'])
    for (const via of ['payload', 'payload only', 'nested payload', 'change data'])
      check(form + ' composed control cannot hide a cycle through its ' + via, async (sys, defects) => {
        const change = { data: { n: 1, item: null } }
        const root = { ...answered(null, via === 'payload only' ? undefined : change) }
        let reads = 0
        const control = new Proxy(root, {
          getOwnPropertyDescriptor(target, key) {
            const d = Reflect.getOwnPropertyDescriptor(target, key)
            return key === 'answer' && ++reads > 1 ? { ...d, value: 1 } : d
          },
        })
        if (via === 'change data') change.data.item = control
        else root.answer = via === 'nested payload' ? { item: control } : control
        const inner = state()({ answers: { GET: () => control } })
        const h = sys.start(
          's',
          state()({
            data: { n: 0, item: null },
            answers: {
              GET: (x, s) => {
                const r = inner.answers.GET(x, s)
                return form === 'spread' ? { ...r } : form === 'rebuilt' ? answered(r.answer, r.next) : r
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GET')
        assert.deepEqual([reply.ok, reads, sys.read(h).data.n, defects.length], [false, 1, 0, 1])
        assert.match(reply.failure.message, /holds itself/)
      })

  for (const cycle of [true, false])
    check('a composed original returned at the root is read once, cycle=' + cycle, async (sys, defects) => {
      let reads = 0,
        changes = 0
      const change = new Proxy(
        { data: { n: 1 } },
        {
          ownKeys(target) {
            changes++
            return Reflect.ownKeys(target)
          },
        },
      )
      const root = { ...answered(42, change) }
      const control = new Proxy(root, {
        getOwnPropertyDescriptor(target, key) {
          const d = Reflect.getOwnPropertyDescriptor(target, key)
          return key === 'answer' && ++reads > 1 ? { ...d, value: 0 } : d
        },
      })
      if (cycle) root.answer = control
      const inner = state()({ answers: { GET: () => control } })
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          answers: {
            GET: (x, s) => {
              const result = inner.answers.GET(x, s)
              return cycle ? result.answer : control
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GET')
      if (cycle) assert.match(reply.failure?.message ?? '', /holds itself/)
      else assert.deepEqual(reply, { ok: true, value: 42 })
      assert.deepEqual([reads, changes, sys.read(h).data.n, defects.length], [1, 1, cycle ? 0 : 1, cycle ? 1 : 0])
    })

  check('discarding an event adapted from an answer cannot enable a raw draft', async (sys) => {
    const pure = state()({ answers: { A: () => undefined } })
    const reused = state()({ on: { SET: pure.answers.A } })
    const h = sys.start(
      's',
      define({
        data: { n: 0 },
        answers: {
          A: (_, s) => {
            reused.on.SET({ type: 'SET' }, s)
            return answered(1, {
              data(d) {
                d.n++
              },
            })
          },
        },
      }),
    )
    assert.equal((await sys.ask(h, 'A')).ok, false)
    assert.equal(sys.read(h).data.n, 0)
  })

  check('a raw event keeps aliases when spreading a typed edit', async (sys, defects) => {
    const data = { row: { n: 0 }, alias: null }
    const inner = state()({
      data,
      on: {
        SET: () => ({
          data(d) {
            d.row.n++
            d.alias = { row: d.row }
          },
        }),
      },
    })
    const h = sys.start('s', define({ data, on: { SET: (e, s) => ({ data: { ...inner.on.SET(e, s).data } }) } }))
    await sys.send(h, { type: 'SET' })
    const changed = sys.read(h).data
    assert.deepEqual(defects, [])
    assert.equal(changed.row.n, 1)
    assert.equal(changed.row, changed.alias.row)
  })

  for (const make of [state(), define])
    check(
      'an event used as an answer returns ordinary change data through ' + (make === define ? 'define' : 'state'),
      async (sys, defects) => {
        const data = { n: 0 }
        const inner = state()({
          data,
          on: {
            X: () => ({
              data(d) {
                d.n++
              },
            }),
          },
        })
        const h = sys.start('s', make({ data, answers: { X: inner.on.X, Y: (x, s) => inner.on.X(x, s) } }))
        for (const key of ['X', 'Y']) assert.deepEqual(await sys.ask(h, key), { ok: true, value: { data: { n: 1 } } })
        assert.equal(sys.read(h).data.n, 0)
        assert.deepEqual(defects, [])
      },
    )
}
