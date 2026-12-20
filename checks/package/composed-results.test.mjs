import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state, prepared, answered } from '../../package/index.ts'
import { vueBinding } from '../../package/vue.ts'
import { effectScope, createApp } from 'vue'
import { manualClock } from '../../package/testing.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  const start = (t) => {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    return { sys, defects }
  }

  // The payload is the caller's edited copy. The change is still the original draft.
  for (const phase of ['answer', 'prepare', 'done', 'refusal'])
    for (const shape of ['edited', 'nested', 'map', 'cycle', 'getter'])
      test(name + ' composed payload in ' + phase + ' ' + shape, async (t) => {
        const { sys, defects } = start(t)
        let edits = 0
        const data = { row: { n: 0 } },
          original = {
            data(d) {
              edits++
              d.row.n++
            },
          }
        const inner = state()({ data, on: { GO: () => original } })
        let reads = 0,
          launched = 0
        const compose = (_, s) => {
          const { row } = inner.on.GO({ type: 'GO' }, s).data
          if (shape === 'getter')
            Object.defineProperty(row, 'n', {
              get() {
                reads++
                return 42
              },
              enumerable: true,
            })
          else row.n = shape === 'map' ? new Map() : shape === 'cycle' ? row : 42
          const payload = shape === 'nested' ? { row } : row
          if (phase === 'refusal') return answered(s.refuse('bad', 'rejected', { value: payload }), original)
          return (phase === 'prepare' ? prepared : answered)(payload, original)
        }
        const h = sys.start(
          's',
          state()({
            data,
            answers: (a) => ({
              MAKE:
                phase === 'answer' || phase === 'refusal'
                  ? compose
                  : a({
                      [phase]: compose,
                      work: (x) => {
                        launched++
                        return x
                      },
                    }),
            }),
          }),
        )
        const out = await sys.ask(h, 'MAKE')
        assert.equal(edits, 1)
        const value = phase === 'refusal' ? out.failure?.value : out.value
        const invalid = ['map', 'cycle', 'getter'].includes(shape)
        assert.equal(reads, 0)
        assert.equal(launched, Number(phase === 'done' || (phase === 'prepare' && !invalid)))
        if (invalid) {
          assert.equal(out.failure?.kind, 'failed')
          assert.equal(defects.length, 1)
          assert.equal(sys.read(h).data.row.n, 0)
        } else {
          assert.deepEqual(defects, [])
          assert.equal(out.ok, phase !== 'refusal')
          if (phase === 'refusal') assert.equal(out.failure.kind, 'bad')
          assert.equal((shape === 'nested' ? value.row : value).n, 42)
          assert.equal(sys.read(h).data.row.n, 1)
        }
      })

  for (const via of ['raise', 'resend', 'clone', 'retain', 'retain change']) {
    test(name + ' composed row through ' + via, async (t) => {
      const { sys, defects } = start(t)
      const data = { row: { n: 0 }, same: false, unrelated: null, alias: null }
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.row.n++
              if (via === 'retain change') d.alias = { row: d.row }
            },
          }),
        },
      })
      const retaining = via.startsWith('retain')
      let row, old, retainedChange
      const compare = (e, s) => ({ data: { same: e.row === s.data.row } })
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            SET: () => ({ data: { unrelated: { payload: Array(1024).fill(0) } } }),
            CLEAR: () => ({ data: { row: { n: 2 } } }),
            GO(e, s) {
              const change = inner.on.GO(e, s)
              row = change.data.row
              if (via === 'raise') s.raise({ type: 'TEST', row })
              if (retaining) {
                if (via === 'retain change') retainedChange = change
                old = new WeakRef(s.data.unrelated)
                return { data: { row, unrelated: null } }
              }
              return via === 'clone' ? structuredClone(change) : change
            },
            COMPARE: compare,
          },
          internal: { TEST: compare },
        }),
      )
      if (retaining) await sys.send(h, { type: 'SET' })
      await sys.send(h, { type: 'GO' })
      if (via === 'resend') await sys.send(h, { type: 'COMPARE', row })
      if (retaining) {
        assert.deepEqual(defects, [])
        v8.setFlagsFromString('--expose-gc')
        const gc = vm.runInNewContext('gc')
        await sys.send(h, { type: 'CLEAR' })
        for (let i = 0; i < 6; i++) {
          await turn()
          gc()
        }
        const retained = !!old.deref()
        if (retainedChange) assert.equal(retainedChange.data.alias.row, row)
        assert.equal(row.n, 1)
        row = retainedChange = undefined
        for (let i = 0; i < 6; i++) {
          await turn()
          gc()
        }
        assert.deepEqual([retained, !!old.deref()], [false, false])
        return
      }
      assert.deepEqual([sys.read(h).data.row.n, sys.read(h).data.same, defects], [1, via !== 'clone', []])
    })
  }
  for (const kind of ['hidden', 'inherited', 'computed with draft', 'ordinary']) {
    test(name + ' direct change can replace ' + kind + ' destination', async (t) => {
      const { sys, defects } = start(t)
      const data = { n: 0 }
      let reads = 0
      const paths = { initial: 'a', states: { a: {}, b: {} } }
      const change =
        kind === 'hidden'
          ? Object.defineProperty({}, 'at', { value: 'b', writable: true })
          : kind === 'inherited'
            ? Object.create({ at: 'b' })
            : kind === 'computed with draft'
              ? {
                  data(d) {
                    d.n++
                  },
                  get at() {
                    reads++
                    return 'b'
                  },
                }
              : { at: 'b' }
      const inner = state()({ data, ...paths, on: { INC: () => change } })
      const h = sys.start(
        's',
        state()({
          data,
          ...paths,
          on: {
            INC: (e, s) => {
              const result = inner.on.INC(e, s)
              result.at = undefined
              return result
            },
          },
        }),
      )
      await sys.send(h, { type: 'INC' })
      assert.equal(reads, 0)
      assert.deepEqual([sys.read(h).at, sys.read(h).data.n, defects], ['a', Number(kind === 'computed with draft'), []])
    })
  }

  test(name + ' a mirrored result cannot be its own next change after composition', async (t) => {
    const { sys, defects } = start(t)
    const raw = { ...answered(42), data: { n: 7 } }
    Object.defineProperties(raw, { next: { enumerable: false, value: raw }, answer: { enumerable: false } })
    const app = createApp({})
    const scope = effectScope()
    t.after(() => scope.stop())
    const { provide, useState } = vueBinding()
    provide(app, {
      read: () => ({ data: raw, at: '', pending: {}, armed: {} }),
      send: () => Promise.resolve(),
      subscribe: () => () => {},
    })
    const shown = scope.run(() => app.runWithContext(() => useState('other'))).state.value.data
    const data = { n: 0 }
    const base = state()({ data, on: { X: () => raw } })
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          GET: (_, s) => {
            base.on.X({ type: 'X' }, s)
            return shown
          },
        },
      }),
    )
    assert.equal((await sys.ask(h, 'GET')).failure?.kind, 'failed')
    assert.equal(sys.read(h).data.n, 0)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /next holds itself/)
  })

  for (const edit of ['value', 'getter', 'merge'])
    test(name + ' later edits to a public row survive reuse in another draft, ' + edit, async (t) => {
      const { sys, defects } = start(t)
      const data = { row: { n: 0 }, alias: null }
      const base = state()({
        data,
        on: {
          FIRST: () => ({ data: (d) => void d.row.n++ }),
          SECOND: ({ row }) => ({ data: (d) => void (d.alias = row) }),
        },
      })
      let reads = 0
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO(e, s) {
              const result = base.on.FIRST(e, s)
              const { row } = result.data
              const second = base.on.SECOND({ type: 'SECOND', row }, s)
              if (edit === 'merge') return { data: { ...result.data, ...second.data } }
              if (edit === 'value') row.n = 42
              else Object.defineProperty(row, 'n', { get: () => ++reads })
              return result
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      if (edit === 'merge') {
        const { row, alias } = sys.read(h).data
        assert.deepEqual(defects, [])
        assert.equal(alias, row)
        return
      }
      assert.deepEqual([sys.read(h).data.row.n, defects.length, reads], edit === 'value' ? [42, 0, 0] : [0, 1, 0])
    })

  for (const via of ['bare', 'tagged', 'event', 'array', 'map'])
    test(name + ' original assigned by a composed draft later returned as ' + via, async (t) => {
      const { sys, defects } = start(t)
      const data = { row: null }
      const seen = []
      const source = new Proxy(
        via === 'array'
          ? [17]
          : via === 'map'
            ? new Map()
            : via === 'tagged'
              ? { ...answered(17) }
              : { data: { row: 17 } },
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
      const base = state()({ data, on: { X: () => ({ data: (d) => void (d.row = source) }) } })
      let first
      const outer = (_, s) => {
        base.on.X({ type: 'X' }, s)
        first = seen.splice(0)
        return source
      }
      const h = sys.start('s', state()({ data, on: { X: outer }, answers: { X: outer } }))
      if (via === 'event') {
        await sys.send(h, { type: 'X' })
        assert.equal(sys.read(h).data.row, 17)
      } else {
        const r = await sys.ask(h, 'X')
        assert.deepEqual(
          r.value,
          via === 'map' ? undefined : via === 'array' ? [17] : via === 'tagged' ? 17 : { data: { row: 17 } },
        )
      }
      assert.equal(defects.length, Number(via === 'map'))
      for (const pass of [first, seen]) {
        assert.equal(pass[0], 'prototype')
        assert.equal(new Set(pass).size, pass.length)
      }
    })

  for (const kind of ['mirror', 'wrapped mirror', 'refusal', 'wrapped refusal'])
    test(name + ' direct draft shares its payload with a ' + kind, async (t) => {
      const { sys, defects } = start(t)
      const app = createApp({})
      const scope = effectScope()
      t.after(() => scope.stop())
      const { provide, useState } = vueBinding()
      provide(app, sys)
      const source = sys.start('source', state()({ data: { n: 1 } }))
      const shown = scope.run(() => app.runWithContext(() => useState('source'))).state.value.data
      const data = { row: { n: 0 }, item: null }
      const deny = kind.includes('refusal')
      const inner = state()({
        data,
        answers: {
          GET: (_, s) => {
            const fields = {}
            const raw = deny ? s.refuse('denied', 'no', fields) : shown
            const item = kind.startsWith('wrapped') ? new Proxy(raw, {}) : raw
            return answered(item, {
              data(d) {
                d.row.n++
                if (deny) fields.row = d.row
                else d.item = item
              },
            })
          },
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          answers: {
            GET(x, s) {
              const r = inner.answers.GET(x, s)
              if (deny) assert.equal(r.answer.data.row, r.next.data.row)
              return r
            },
          },
        }),
      )
      const r = await sys.ask(h, 'GET')
      assert.deepEqual(defects, [])
      if (deny) {
        assert.equal(r.failure.kind, 'denied')
        assert.equal(r.failure.row, sys.read(h).data.row)
      } else {
        assert.equal(r.value, sys.read(source).data)
        assert.equal(r.value, sys.read(h).data.item)
      }
    })

  test(name + ' unchanged outside values assigned in direct calls keep their identity across captures', async (t) => {
    const { sys, defects } = start(t)
    const data = { first: null, second: null }
    const constant = { arr: [{ id: 'A' }] }
    const inner = state()({
      data,
      on: {
        GO: () => ({
          data(d) {
            d.first = constant
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO(e, s) {
            const a = inner.on.GO(e, s).data.first
            const b = inner.on.GO(e, s).data.first
            if (e.edit) a.arr[0].id = 'B'
            return { data: { first: a, second: b } }
          },
          SEND: (e) => ({ data: { first: e.value } }),
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    const { first, second } = sys.read(h).data
    assert.equal(first, second)
    await sys.send(h, { type: 'GO' })
    assert.equal(sys.read(h).data.first, first)
    await sys.send(h, { type: 'GO', edit: true })
    assert.equal(sys.read(h).data.first.arr[0].id, 'B')
    assert.equal(sys.read(h).data.second, first)
    await sys.send(h, { type: 'SEND', value: constant })
    assert.equal(sys.read(h).data.first, first)
    assert.deepEqual(defects, [])
  })

  for (const via of ['change', 'event', 'answer'])
    test(name + ' composing a wrapped mirror leaves a projected getter for capture to refuse in ' + via, async (t) => {
      const { sys, defects } = start(t)
      const app = createApp({})
      const scope = effectScope()
      t.after(() => scope.stop())
      const { provide, useState } = vueBinding()
      sys.start('source', state()({ data: { n: 1 } }))
      let reads = 0
      provide(app, {
        ...sys,
        read(h) {
          const source = sys.read(h)
          return {
            ...source,
            get data() {
              reads++
              return source.data
            },
          }
        },
      })
      const shown = scope.run(() => app.runWithContext(() => useState('source'))).state.value.data
      let prototypes = 0
      const item = new Proxy(shown, {
        getPrototypeOf(o) {
          prototypes++
          return Reflect.getPrototypeOf(o)
        },
      })
      const data = { row: null }
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.row = item
            },
          }),
        },
      })
      const compose = (e, s) => {
        const change = inner.on.GO(e, s)
        return via === 'change' ? change : item
      }
      const h = sys.start('s', state()({ data, on: { GO: compose }, answers: { GO: compose } }))
      reads = 0
      if (via === 'answer') await sys.ask(h, 'GO')
      else await sys.send(h, { type: 'GO' })
      assert.deepEqual(
        [sys.read(h).data.row, reads, prototypes, defects.length],
        [null, 0, via === 'change' ? 1 : 2, 1],
      )
      assert.match(defects[0], /getter/)
    })

  test(name + ' a reference passed between drafts resolves after the owning draft has finished', async (t) => {
    const { sys, defects } = start(t)
    const data = { row: { n: 0 }, alias: null }
    let saved
    const base = state()({
      data,
      on: {
        INC: () => ({
          data(d) {
            d.row.n++
            saved = d.row
          },
        }),
        ALIAS: () => ({
          data(d) {
            d.alias = Object.freeze({ row: saved })
          },
        }),
      },
    })
    let shared
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          GO: (e, s) => {
            const { row } = base.on.INC(e, s).data
            const { alias } = base.on.ALIAS(e, s).data
            shared = alias.row === row
            return { data: { row, alias } }
          },
        },
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    assert.equal(shared, true)
    assert.equal(sys.read(h).data.alias.row, sys.read(h).data.row)
  })

  for (const shape of ['record', 'array', 'frozen', 'earlier row'])
    test(name + ' closing the outer draft resolves nested direct aliases in a ' + shape, async (t) => {
      const { sys, defects } = start(t)
      const data = { row: { n: 0 }, old: { n: 0 }, alias: null }
      const inner = state()({
        data,
        on: {
          FIRST: () => ({
            data(d) {
              d.old.n++
            },
          }),
          INNER: ({ row }) => ({
            data(d) {
              d.alias = shape === 'record' ? { row } : shape === 'array' ? [row] : Object.freeze({ row })
            },
          }),
        },
      })
      const rowOf = (a) => (shape === 'array' ? a[0] : a.row)
      const outer = state()({
        data,
        on: {
          OUTER: ({ old }, s) => ({
            data(d) {
              if (shape === 'earlier row') {
                old.row = d.row
                d.alias = old
              } else d.alias = inner.on.INNER({ type: 'INNER', row: d.row }, s).data.alias
              d.row.n++
            },
          }),
        },
      })
      let shared
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO: (e, s) => {
              const { old } = inner.on.FIRST(e, s).data
              const { row, alias } = outer.on.OUTER({ type: 'OUTER', old }, s).data
              shared = rowOf(alias) === row
              rowOf(alias).n = 42
              return { data: { row, alias, old } }
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      const { row, alias, old } = sys.read(h).data
      assert.deepEqual([shared, row.n, defects], [true, 42, []])
      assert.equal(rowOf(alias), row)
      if (shape === 'earlier row') assert.equal(alias, old)
    })
  for (const mode of ['length first', 'length last', 'negative zero'])
    test(name + ' direct copy refuses an invalid array length, ' + mode, async (t) => {
      const { sys, defects } = start(t)
      const data = { items: [] }
      const items = new Proxy(mode === 'negative zero' ? [] : [1, 2], {
        ownKeys: () =>
          mode === 'negative zero' ? ['length'] : mode === 'length first' ? ['length', '0', '1'] : ['0', '1', 'length'],
        getOwnPropertyDescriptor(o, k) {
          const desc = Reflect.getOwnPropertyDescriptor(o, k)
          return k === 'length' ? { ...desc, value: mode === 'negative zero' ? -0 : 1 } : desc
        },
      })
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.items = items
            },
          }),
        },
      })
      const h = sys.start('s', state()({ data, on: { GO: (e, s) => inner.on.GO(e, s) } }))
      await sys.send(h, { type: 'GO' })
      assert.deepEqual(sys.read(h).data.items, [])
      assert.equal(defects.length, 1)
      assert.match(defects[0], /length/)
    })

  test(name + ' a mirror wrapper at the answer root keeps its inspected fields after a discarded edit', async (t) => {
    const { sys, defects } = start(t)
    const app = createApp({})
    const scope = effectScope()
    t.after(() => scope.stop())
    const { provide, useState } = vueBinding()
    sys.start('source', state()({ data: { n: 1 } }))
    let reads = 0
    provide(app, {
      ...sys,
      read(h) {
        return new Proxy(
          { ...sys.read(h), data: { data: { n: 1 } } },
          {
            get: (o, k) => (k === 'data' ? (reads++, { data: { n: 9 } }) : Reflect.get(o, k)),
          },
        )
      },
    })
    const shown = scope.run(() => app.runWithContext(() => useState('source'))).state.value
    const item = new Proxy(shown.data, {})
    const data = { row: null }
    const base = state()({
      data,
      on: {
        X: () => ({
          data(d) {
            d.row = item
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          X: (x, s) => {
            base.on.X(x, s)
            return item
          },
        },
      }),
    )
    reads = 0
    const reply = await sys.ask(h, 'X')
    assert.deepEqual([reply.value, reads, defects], [{ data: { n: 1 } }, 0, []])
  })
}
