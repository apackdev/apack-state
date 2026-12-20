import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import { isProxy } from 'node:util/types'
import vm from 'node:vm'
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

  // holds: door.draft-edits
  for (const phase of ['event', 'answer', 'prepare', 'done'])
    for (const order of ['alias first', 'edit first'])
      check('editing a composed draft alias in ' + phase + ', ' + order, async (sys, defects) => {
        const data = { row: { child: { n: 1 }, after: 0, kept: {} }, alias: null }
        const change = () => ({
          data(d) {
            if (order === 'edit first') d.row.child.n++
            d.alias = Object.freeze({ row: d.row })
            if (order === 'alias first') d.row.child.n++
          },
        })
        const inner = state()({ data, on: { GO: change }, answers: { GO: () => answered(1, change()) } })
        let shared, observed
        const edit = (next) => {
          shared = next.data.alias.row === next.data.row
          next.data.alias.row.after = 42
          observed = next.data.row.after
          return next
        }
        const compose = (x, s) => {
          const next = edit(inner.answers.GO(x, s).next)
          return (phase === 'prepare' ? prepared : answered)(next.data.alias.row.after, next)
        }
        const h = sys.start(
          's',
          state()({
            data,
            on: { GO: (e, s) => edit(inner.on.GO(e, s)) },
            answers: (a) => ({ GO: phase === 'answer' ? compose : a({ [phase]: compose, work: (x) => x }) }),
          }),
        )
        const { kept } = sys.read(h).data.row
        if (phase === 'event') await sys.send(h, { type: 'GO' })
        else assert.deepEqual(await sys.ask(h, 'GO'), { ok: true, value: 42 })
        const { row, alias } = sys.read(h).data
        assert.deepEqual(defects, [])
        assert.deepEqual([shared, observed, row.after, alias.row.after, row.child.n], [true, 42, 42, 42, 2])
        assert.equal(alias.row, row)
        assert.equal(row.kept, kept)
      })

  check('a self assignment alongside an edit does not add an unchanged field', async (sys, defects) => {
    const data = { row: { n: 1 }, n: 0 }
    const inner = state()({
      data,
      on: {
        GO: () => ({
          data(d) {
            const row = d.row
            d.row = row
            d.n++
          },
        }),
      },
    })
    let fields
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO: (e, s) => {
            const change = inner.on.GO(e, s)
            fields = Object.keys(change.data)
            return change
          },
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    assert.deepEqual(fields, ['n'])
  })

  check('returning the original cannot repair an invalid array prototype', async (sys, defects) => {
    const plan = answered(1, {
      data(d) {
        Object.setPrototypeOf(d.list, null)
      },
    })
    const inner = state()({ answers: { GET: () => plan } })
    const h = sys.start(
      's',
      state()({
        data: { list: [1] },
        answers: {
          GET: (x, s) => {
            inner.answers.GET(x, s)
            return plan
          },
        },
      }),
    )
    assert.equal((await sys.ask(h, 'GET')).ok, false)
    assert.equal(defects.length, 1)
  })

  check('returning the same draft helper from a raw handler still refuses the draft', async (sys, defects) => {
    let edits = 0
    const plan = answered(1, {
      data(d) {
        edits++
        d.n++
      },
    })
    const inner = state()({ answers: { GET: () => plan } })
    const h = sys.start(
      's',
      define({
        data: { n: 0 },
        answers: {
          GET: (x, s) => {
            inner.answers.GET(x, s)
            return plan
          },
        },
      }),
    )
    const r = await sys.ask(h, 'GET')
    assert.deepEqual([r.ok, edits, sys.read(h).data.n, defects.length], [false, 1, 0, 1])
  })

  for (const kind of ['event', 'spread helper'])
    check('returning the original change reuses its inspection and draft, ' + kind, async (sys, defects) => {
      let edits = 0,
        keys = 0
      const change = new Proxy(
        {
          data(d) {
            edits++
            d.n++
          },
        },
        {
          ownKeys(t) {
            keys++
            return Reflect.ownKeys(t)
          },
        },
      )
      const plan = answered(1, change)
      const data = { n: 0 }
      const inner = state()({ data, on: { GO: () => change }, answers: { GET: () => plan } })
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO: (e, s) => {
              inner.on.GO(e, s).data.n = 42
              return change
            },
          },
          answers: {
            GET: (x, s) => {
              inner.answers.GET(x, s).next.data.n = 42
              return { ...plan }
            },
          },
        }),
      )
      if (kind === 'event') await sys.send(h, { type: 'GO' })
      else assert.equal((await sys.ask(h, 'GET')).ok, true)
      assert.deepEqual(defects, [])
      assert.deepEqual([edits, keys, sys.read(h).data.n], [1, 1, 1])
    })

  for (const changed of [true, false])
    for (const locked of [true, false])
      check(
        'a composed alias shares its row, row changed=' + changed + ', frozen container=' + locked,
        async (sys, defects) => {
          const data = { row: { a: 0, child: { n: 0 }, other: { n: 0 }, kept: {} }, alias: null }
          const inner = state()({
            data,
            on: {
              GO: () => ({
                data(d) {
                  d.alias = locked ? Object.freeze({ list: [d.row] }) : { row: d.row }
                  if (changed) d.row.a++
                },
              }),
            },
          })
          const h = sys.start(
            's',
            state()({
              data,
              on: {
                GO: (e, s) => {
                  const next = inner.on.GO(e, s)
                  const row = locked ? next.data.alias.list[0] : next.data.alias.row
                  assert.equal(isProxy(row), false)
                  assert.equal(row, changed ? next.data.row : s.data.row)
                  assert.equal(row.child, s.data.row.child)
                  assert.throws(() => {
                    row.child.n = 43
                  }, TypeError)
                  if (changed) {
                    assert.equal(Object.getPrototypeOf(row), Object.prototype)
                    assert.notEqual(row, s.data.row)
                    row.a = 42
                    row.child = { n: 43 }
                    row.other = { n: 44 }
                  } else {
                    assert.throws(() => {
                      row.a = 42
                    }, TypeError)
                  }
                  return next
                },
              },
            }),
          )
          const { kept } = sys.read(h).data.row
          await sys.send(h, { type: 'GO' })
          assert.deepEqual(defects, [])
          const { row, alias } = sys.read(h).data
          assert.equal(locked ? alias.list[0] : alias.row, row)
          assert.deepEqual([row.a, row.child.n, row.other.n], changed ? [42, 43, 44] : [0, 0, 0])
          assert.equal(row.kept, kept)
        },
      )

  for (const changed of [true, false])
    check('editing an initially unchanged child through an alias, parent changed=' + changed, async (sys, defects) => {
      const data = { row: { n: 0, child: { item: { v: 0 } } }, alias: null }
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.alias = { child: d.row.child }
              if (changed) d.row.n++
            },
          }),
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO: (e, s) => {
              const next = inner.on.GO(e, s)
              assert.equal(next.data.alias.child, s.data.row.child)
              assert.throws(() => {
                next.data.alias.child.item.v = 42
              }, TypeError)
              return next
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      assert.deepEqual(defects, [])
      const { row, alias } = sys.read(h).data
      assert.equal(alias.child.item.v, 0)
      assert.equal(row.child, alias.child)
      assert.equal(row.n, Number(changed))
    })

  check(
    'discarding edits to a composed draft leaves the original draft intact and runs it once',
    async (sys, defects) => {
      let edits = 0
      const plan = answered(1, {
        data(d) {
          edits++
          d.n++
          d.alias = Object.freeze({ row: d.row })
          d.row.child.n++
        },
      })
      const inner = state()({ answers: { GO: () => plan } })
      const h = sys.start(
        's',
        state()({
          data: { n: 0, row: { child: { n: 0 } }, alias: null },
          answers: {
            GO: (x, s) => {
              const copy = inner.answers.GO(x, s)
              copy.next.data.n = 42
              copy.next.data.alias.row.child.n = 42
              return plan
            },
          },
        }),
      )
      assert.deepEqual(await sys.ask(h, 'GO'), { ok: true, value: 1 })
      assert.deepEqual(defects, [])
      const { n, row, alias } = sys.read(h).data
      assert.deepEqual([n, row.child.n, alias.row.child.n, edits], [1, 1, 1, 1])
      assert.equal(alias.row, row)
    },
  )

  for (const phase of ['answer', 'prepare', 'done'])
    check('discarding an edited copy and returning the original helper in ' + phase, async (sys, defects) => {
      const make = phase === 'prepare' ? prepared : answered
      const plan = make(1, Object.freeze({ data: Object.freeze({ n: 1 }) }))
      const original = (_, s) => s.data.plan
      const inner = state()({
        answers: (a) => ({ A: phase === 'answer' ? original : a({ [phase]: original, work: (x) => x }) }),
      })
      const compose = (x, s) => {
        const fn = phase === 'answer' ? inner.answers.A : inner.answers.A[phase]
        const copy = fn(x, s)
        copy.next.data = { n: 42 }
        return s.data.plan
      }
      const h = sys.start(
        's',
        state()({
          data: { n: 0, plan },
          answers: (a) => ({ A: phase === 'answer' ? compose : a({ [phase]: compose, work: (x) => x }) }),
        }),
      )
      assert.deepEqual(await sys.ask(h, 'A'), { ok: true, value: 1 })
      assert.deepEqual(defects, [])
      const data = sys.read(h).data
      assert.deepEqual([data.n, data.plan.next.data.n], [1, 1])
    })

  for (const via of ['bare', 'answered', 'nested'])
    check('an editable event change passed through a second handler as ' + via + ' data', async (sys, defects) => {
      const first = state()({ on: { GO: () => ({ data: { n: 1 } }) } })
      const second = state()({ on: { GO: (change) => change } })
      const h = sys.start(
        's',
        state()({
          answers: {
            GO: (x, s) => {
              const copy = first.on.GO(x, s)
              second.on.GO(copy, s)
              copy.data = { n: 42 }
              if (via === 'nested') return { copy }
              return via === 'bare' ? copy : answered(copy)
            },
          },
        }),
      )
      const result = await sys.ask(h, 'GO')
      assert.deepEqual(defects, [])
      assert.deepEqual(via === 'nested' ? result.value.copy : result.value, { data: { n: 42 } })
    })

  check('retaining a scope or another change does not retain discarded draft results', async (sys, defects) => {
    let kept, discarded
    const plan = {
      data(d) {
        const item = {}
        discarded = new WeakRef(item)
        d.item = item
      },
    }
    const data = { item: null, n: 0 }
    const inner = state()({
      data,
      on: {
        FIRST: () => plan,
        SECOND: () => ({
          data(d) {
            d.n++
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO: (e, s) => {
            inner.on.FIRST(e, s)
            kept = [s, inner.on.SECOND(e, s)]
          },
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    v8.setFlagsFromString('--expose-gc')
    const gc = vm.runInNewContext('gc')
    for (let i = 0; i < 4; i++) {
      await turn()
      gc()
    }
    assert.equal(discarded.deref(), undefined)
    assert.equal(kept[1].data.n, 1)
    assert.equal(kept[0].data.item, null)
    assert.equal(typeof plan.data, 'function')
  })

  check('a helper passed through another direct call remains editable', async (sys, defects) => {
    const first = state()({ answers: { GO: () => answered(1, { data: { n: 1 } }) } })
    const second = state()({ answers: { GO: (copy) => copy } })
    const h = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          GO: (x, s) => {
            const copy = first.answers.GO(x, s)
            second.answers.GO(copy, s)
            copy.next.data = { n: 42 }
            return copy
          },
        },
      }),
    )
    assert.deepEqual(await sys.ask(h, 'GO'), { ok: true, value: 1 })
    assert.deepEqual(defects, [])
    assert.equal(sys.read(h).data.n, 42)
  })

  for (const kind of ['bare', 'nested', 'same change', 'bare shared', 'nested change', 'event change'])
    check('one observation per handover through a composed ' + kind, async (sys, defects) => {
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
      // Returning an event's copied change beside a newly supplied
      // answer starts an independent reading of the outside item too.
      assert.deepEqual(
        [keys, prototypes, fields],
        kind === 'bare shared' || kind === 'event change' ? [2, 2, 2] : [1, 1, 1],
      )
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
