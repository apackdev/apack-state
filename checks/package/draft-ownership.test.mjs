import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answered, prepared, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, create] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  const check = (title, run) =>
    test(`${name}: ${title}`, (t) => {
      const defects = []
      const sys = create({ clock: manualClock(), onDefect: (defect) => void defects.push(defect.message) })
      t.after(() => sys.close())
      return run(sys, defects)
    })

  for (const [kind, change, keys, expected] of [
    ['a draft alone', { data: (d) => void d.n++ }, ['data'], ['b', 1]],
    ['a move alone', { at: 'b' }, ['at'], ['b', 2]],
    ['explicit undefined', { at: undefined, data: undefined }, ['at', 'data'], ['a', 0]],
    ['hidden fields', Object.defineProperties({}, { at: { value: 'a' }, data: { value: { n: 3 } } }), [], ['b', 2]],
    ['inherited fields', Object.create({ at: 'a', data: { n: 3 } }), [], ['b', 2]],
  ]) {
    check(`spreading a change with ${kind} preserves the other handler's fields`, async (sys, defects) => {
      const base = state()({ data: { n: 0 }, on: { SET: () => change } })
      let seen
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          initial: 'a',
          states: { a: {}, b: {} },
          on: {
            SET: (e, scope) => {
              const next = base.on.SET(e, scope)
              seen = Object.keys(next)
              return { at: 'b', data: { n: 2 }, ...next }
            },
          },
        }),
      )
      await sys.send(h, { type: 'SET' })
      assert.deepEqual(defects, [])
      assert.deepEqual([sys.read(h).at, sys.read(h).data.n], expected)
      assert.deepEqual(seen, keys)
    })
  }

  for (const move of ['outer', 'inner', 'computed']) {
    check(`the ${move} move filters a composed draft at its final destination`, async (sys, defects) => {
      let visits = 0
      const dropped = new Proxy({}, { ownKeys: () => (++visits, []) })
      const paths = { initial: 'a', states: { a: { data: { temp: null } }, b: {} } }
      const base = state()({
        ...paths,
        data: { row: { n: 0 }, alias: null },
        on: {
          SET: () => {
            const data = (d) => {
              d.row.n++
              d.alias = { row: d.row }
              d.extra++
              d.temp = [dropped, new Map()]
            }
            if (move === 'outer') return { data }
            if (move === 'inner') return { at: 'b', data }
            return {
              get at() {
                return 'b'
              },
              data,
            }
          },
        },
      })
      let original
      const h = sys.start(
        's',
        state()({
          ...paths,
          data: { row: { n: 0 }, alias: null, extra: 0 },
          on: {
            SET: (e, scope) => {
              const next = base.on.SET(e, scope)
              original = Object.freeze(next.data)
              return move === 'inner' ? next : { at: 'b', ...next }
            },
          },
        }),
      )
      await sys.send(h, { type: 'SET' })
      const { at, data } = sys.read(h)
      assert.ok(visits <= 1)
      assert.deepEqual(defects, [])
      assert.deepEqual([at, data.row.n, data.extra, Object.hasOwn(data, 'temp')], ['b', 1, 1, false])
      assert.equal(data.alias.row, data.row)
      assert.equal(original.temp.length, 2)
    })
  }

  check('cancelling the inner move keeps edits to the current state', async (sys, defects) => {
    const paths = { initial: 'a', states: { a: { data: { temp: null } }, b: {} } }
    const base = state()({ ...paths, on: { SET: () => ({ at: 'b', data: (d) => void (d.temp = 'ok') }) } })
    const h = sys.start(
      's',
      state()({
        ...paths,
        on: {
          SET: (e, scope) => {
            const next = base.on.SET(e, scope)
            next.at = undefined
            return next
          },
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.deepEqual(defects, [])
    assert.deepEqual([sys.read(h).at, sys.read(h).data.temp], ['a', 'ok'])
  })

  check('a move still checks explicit fields beside a composed draft', async (sys, defects) => {
    const base = state()({ data: { n: 0 }, on: { SET: () => ({ data: (d) => void d.n++ }) } })
    const h = sys.start(
      's',
      state()({
        initial: 'a',
        states: { a: { data: { temp: null } }, b: {} },
        data: { n: 0 },
        on: {
          SET: (e, scope) => ({ at: 'b', data: { ...base.on.SET(e, scope).data, temp: 'explicit' } }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.equal(defects.length, 1)
    assert.match(defects[0], /declares the field temp/)
    assert.deepEqual([sys.read(h).at, sys.read(h).data.n], ['a', 0])
  })

  check('a computed destination is read only when a composed handler spreads it', async (sys, defects) => {
    let reads = 0
    const base = state()({
      on: {
        SET: () => ({
          get at() {
            reads++
            return 'b'
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        initial: 'a',
        states: { a: {}, b: {} },
        on: {
          SET: (e, scope) => {
            const next = base.on.SET(e, scope)
            assert.equal(reads, 0)
            return { ...next }
          },
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.deepEqual(defects, [])
    assert.equal(reads, 1)
    assert.equal(sys.read(h).at, 'b')
  })

  for (const phase of ['answer', 'prepare', 'done']) {
    check(`a nested answer leaves the outer ${phase} in charge of draft fields`, async (sys, defects) => {
      const base = state()({ data: { n: 0 }, answers: { GET: (_, scope) => scope.data.n } })
      const wrap = phase === 'prepare' ? prepared : answered
      const move = (_, scope) =>
        wrap(base.answers.GET({}, scope), {
          at: 'b',
          data(d) {
            d.n = 3
            d.extra = 1
            d.temporary = new Map()
          },
        })
      const h = sys.start(
        's',
        state()({
          data: { n: 0, extra: 0 },
          initial: 'a',
          states: { a: { data: { temporary: null } }, b: {} },
          answers: (answer) => ({
            MOVE: phase === 'answer' ? move : answer({ [phase]: move, work: (input) => input }),
          }),
        }),
      )
      const reply = await sys.ask(h, 'MOVE')
      assert.deepEqual(defects, [])
      assert.deepEqual(reply, { ok: true, value: 0 })
      assert.deepEqual([sys.read(h).at, sys.read(h).data], ['b', { n: 3, extra: 1 }])
    })
  }

  check('merging direct draft results inspects discarded fields at most once', async (sys, defects) => {
    let visits = 0
    const discarded = new Proxy({}, { ownKeys: () => (++visits, []) })
    const data = { row: { n: 0 }, other: { n: 1 }, alias: null, back: null, discarded: null }
    const base = state()({
      data,
      on: {
        FIRST: () => ({
          data(d) {
            d.alias = Object.freeze({ list: [d.row] })
            d.row.n++
            d.discarded = discarded
          },
        }),
        SECOND: () => ({
          data(d) {
            d.back = { other: d.other }
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          SET: (e, scope) => ({
            data: { ...base.on.FIRST(e, scope).data, ...base.on.SECOND(e, scope).data, discarded: null },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    const { alias, row, back, other } = sys.read(h).data
    assert.deepEqual(defects, [])
    assert.ok(visits <= 1)
    assert.equal(row.n, 1)
    assert.equal(alias.list[0], row)
    assert.equal(back.other, other)
  })

  for (const edit of ['replace', 'getter', 'map', 'discard']) {
    check(
      `a composed assignment is inspected once and its copy can change before capture, ${edit}`,
      async (sys, defects) => {
        const data = { item: null, row: { n: 0 } }
        let edits = 0
        let reads = 0
        const seen = []
        let atReturn
        const original = {
          data(d) {
            edits++
            d.item = new Proxy(
              { row: d.row, n: 1 },
              {
                getPrototypeOf(o) {
                  seen.push('prototype')
                  return Reflect.getPrototypeOf(o)
                },
                ownKeys(o) {
                  seen.push('keys')
                  return Reflect.ownKeys(o)
                },
                getOwnPropertyDescriptor(o, k) {
                  seen.push(k)
                  return Reflect.getOwnPropertyDescriptor(o, k)
                },
              },
            )
            d.row.n++
          },
        }
        const inner = state()({ data, on: { GO: () => original } })
        const h = sys.start(
          's',
          state()({
            data,
            on: {
              GO(e, s) {
                const result = inner.on.GO(e, s)
                const { item } = result.data
                atReturn = seen.slice()
                if (edit === 'getter') Object.defineProperty(item, 'n', { get: () => ++reads })
                else item.n = edit === 'map' ? new Map() : 42
                return edit === 'discard' ? original : result
              },
            },
          }),
        )
        await sys.send(h, { type: 'GO' })
        assert.equal(edits, 1)
        assert.equal(reads, 0)
        assert.deepEqual(seen, atReturn)
        assert.deepEqual(seen.sort(), ['keys', 'n', 'prototype', 'row'])
        const { item, row } = sys.read(h).data
        if (edit === 'getter' || edit === 'map') {
          assert.equal(defects.length, 1)
          assert.match(defects[0], edit === 'getter' ? /getter/ : /Map/)
          assert.equal(item, null)
          assert.equal(row.n, 0)
        } else {
          assert.deepEqual(defects, [])
          assert.equal(item.n, edit === 'discard' ? 1 : 42)
          assert.equal(row.n, 1)
          assert.equal(item.row, row)
        }
      },
    )
  }

  check('a nested edit leaves a locked reference to the outer draft for capture', async (sys, defects) => {
    const data = { row: { n: 0 }, alias: { ref: null } }
    const base = state()({
      data,
      on: {
        INNER: ({ ref }) => ({
          data(d) {
            d.alias.ref = ref
            Object.freeze(d.alias)
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          SET: (_, scope) => ({
            data(d) {
              d.alias = base.on.INNER({ ref: d.row }, scope).data.alias
              d.row.n++
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    const { row, alias } = sys.read(h).data
    assert.deepEqual(defects, [])
    assert.equal(row.n, 1)
    assert.equal(alias.ref, row)
  })

  for (const via of ['SET', 'GET', 'SAVE', 'DENY']) {
    check(`a draft from ${via} shares the first observation of a new value`, async (sys, defects) => {
      let reads = 0
      const source = new Proxy(
        { v: 0 },
        {
          getOwnPropertyDescriptor(o, k) {
            return { ...Reflect.getOwnPropertyDescriptor(o, k), value: ++reads }
          },
        },
      )
      const edit = (d) => {
        d.item = source
        d.alias = Object.freeze({ list: [source, d.row] })
        d.row.n++
      }
      const h = sys.start(
        's',
        state()({
          data: { item: null, alias: null, row: { n: 1 } },
          on: { SET: () => ({ data: edit }) },
          answers: (answer) => ({
            GET: () => answered(source, { data: edit }),
            SAVE: answer({ prepare: () => prepared(source, { data: edit }), work: (row) => row }),
            DENY: (_, { refuse }) => answered(refuse('denied', 'no', { item: source }), { data: edit }),
          }),
        }),
      )
      const result = via === 'SET' ? await sys.send(h, { type: 'SET' }) : await sys.ask(h, via)
      const { item, alias, row } = sys.read(h).data
      assert.deepEqual(defects, [])
      assert.deepEqual([reads, item.v], [1, 1])
      if (via === 'DENY') {
        assert.equal(result.failure.kind, 'denied')
        assert.equal(result.failure.item, item)
      } else if (via !== 'SET') assert.equal(result.value, item)
      assert.equal(alias.list[0], item)
      assert.equal(alias.list[1], row)
      assert.equal(row.n, 2)
    })
  }

  check(
    'a draft child kept only in an answer resolves to the stored value, even after a no-op',
    async (sys, defects) => {
      const h = sys.start(
        's',
        state()({
          data: { row: { n: 0 } },
          answers: {
            GET: ({ edit }) => {
              const result = {}
              return answered(result, {
                data: (d) => {
                  result.row = d.row
                  if (edit) d.row.n++
                },
              })
            },
          },
        }),
      )
      for (const edit of [false, true]) {
        const reply = await sys.ask(h, 'GET', { edit })
        assert.deepEqual(defects, [])
        assert.equal(reply.value.row, sys.read(h).data.row)
        assert.equal(reply.value.row.n, Number(edit))
      }
    },
  )

  check('a move detaches nested drafts without inspecting discarded fields', async (sys, defects) => {
    let visits = 0
    const dropped = new Proxy({}, { ownKeys: () => (++visits, []) })
    const h = sys.start(
      's',
      state()({
        data: { alias: null, row: { n: 1 } },
        initial: 'a',
        states: { a: { data: { temp: null } }, b: {} },
        on: {
          GO: () => ({
            at: 'b',
            data: (d) => {
              d.temp = dropped
              d.alias = { list: [d.row] }
              d.row.n++
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    const { alias, row } = sys.read(h).data
    assert.deepEqual(defects, [])
    assert.equal(visits, 0)
    assert.equal(alias.list[0], row)
    assert.equal(row.n, 2)
  })

  check('a rejected draft stops at its first invalid field and never invokes an accessor', async (sys, defects) => {
    let reads = 0
    const later = new Proxy({}, { ownKeys: () => (++reads, []) })
    const h = sys.start(
      's',
      state()({
        data: { bad: null, later: null },
        on: {
          SET: () => ({
            data: (d) => {
              Object.defineProperty(d, 'bad', { enumerable: true, get: () => ++reads })
              d.later = later
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.equal(reads, 0)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /bad.*getter/)
    assert.equal(sys.read(h).data.bad, null)
  })

  check('a revoked proxy assigned in a draft is refused at its data path', async (sys, defects) => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    const h = sys.start(
      's',
      state()({
        data: { row: null },
        on: {
          SET: () => ({
            data: (d) => {
              d.row = { item: proxy }
            },
          }),
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.equal(defects.length, 1)
    assert.match(defects[0], /data\.row\.item is not plain data/)
    assert.equal(sys.read(h).data.row, null)
  })

  check('a draft assignment skips an entire stored subtree', async (sys, defects) => {
    const h = sys.start(
      's',
      state()({
        data: { rows: Array.from({ length: 1000 }, (_, i) => ({ i })), other: null },
        on: {
          SET: ({ rows }) => ({
            data: (d) => {
              d.other = rows
            },
          }),
        },
      }),
    )
    const { rows } = sys.read(h).data
    const watched = new Set([rows, ...rows])
    let visits = 0
    const keys = Reflect.ownKeys
    Reflect.ownKeys = (o) => {
      if (watched.has(o)) visits++
      return keys(o)
    }
    try {
      await sys.send(h, { type: 'SET', rows })
    } finally {
      Reflect.ownKeys = keys
    }
    assert.deepEqual(defects, [])
    assert.equal(sys.read(h).data.other, rows)
    assert.equal(visits, 0)
  })
}
