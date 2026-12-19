import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'

function setup(t, kernel, path) {
  const scope = effectScope(true)
  const defects = []
  const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  t.after(() => {
    scope.stop()
    sys.close()
  })
  sys.start('doc', state()({ data: { id: 1 } }))
  const received = []
  const h = sys.start(
    'list',
    state()({
      data: { items: [] },
      on: {
        ADD: ({ item }) => ({ data: { items: [item] } }),
        REMOVE: ({ item }, { data }) => ({ data: { items: data.items.filter((v) => v !== item) } }),
        SAVE: (e) => void received.push(e),
      },
    }),
  )
  function mount(key, read) {
    const { provide, useState } = vueBinding()
    const app = createApp({})
    provide(app, read ? { ...sys, read: (handle) => read(sys.read(handle)) } : sys)
    return scope.run(() => app.runWithContext(() => useState(key)))
  }
  const binding = mount('list')
  return {
    project: (read) => mount('doc', read).state.value,
    items: () => sys.read(h).data.items,
    async send(event) {
      await (path === 'direct' ? sys.send(h, event) : binding.send(event))
      assert.deepEqual(defects, [])
      return received.at(-1)
    },
  }
}

function chain(project, first, depth) {
  let current = first
  for (let i = 0; i < depth; i++) {
    const previous = current
    current = project(() => previous)
  }
  return current
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['direct', 'bound']) {
    for (const depth of [2, 4])
      for (const first of ['outer', 'wrapped', 'inner'])
        test(`${name} / ${path} list through ${depth} projections, ${first} first`, async (t) => {
          const { project, items, send } = setup(t, kernel, path)
          const inner = project((v) => ({ ...v, data: { id: 1 } }))
          const outer = chain(project, inner, depth)
          const wrapped = new Proxy(outer, {})
          await send({ type: 'ADD', item: { outer, wrapped, inner }[first] })
          assert.equal(items().length, 1)
          await send({ type: 'REMOVE', item: first === 'inner' ? wrapped : inner })
          assert.deepEqual(items(), [])
        })

    for (const first of ['wrapped', 'raw'])
      test(`${name} / ${path} nested groups and data share one observation, ${first} first`, async (t) => {
        const { project, send } = setup(t, kernel, path)
        const calls = []
        const observe = (source) =>
          new Proxy(source, {
            getOwnPropertyDescriptor(target, key) {
              calls.push(key)
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          })
        const table = observe(Object.assign(Object.create(null), { file: true }))
        const pending = observe(Object.assign(Object.create(null), { uploads: table }))
        const data = observe({ id: 1 })
        const raw = { at: '', data, pending, armed: Object.create(null) }
        const inner = project(() => raw)
        const outer = chain(project, inner, 3)
        const wrapped = new Proxy(outer, {})
        const fields = first === 'wrapped' ? { wrapped, outer, inner, raw } : { raw, inner, outer, wrapped }
        const event = { type: 'SAVE', ...fields, table: outer.pending.uploads, data: inner.data }
        for (const id of [1, 2]) {
          data.id = id
          calls.length = 0
          const saved = await send(event)
          assert.deepEqual(calls.sort(), ['file', 'id', 'uploads'])
          assert.equal(saved.raw.data.id, id)
          assert.equal(saved.wrapped, saved.raw)
          assert.equal(saved.outer, saved.raw)
          assert.equal(saved.inner, saved.raw)
          assert.equal(saved.table, saved.raw.pending.uploads)
          assert.equal(saved.data, saved.raw.data)
        }
      })

    test(`${name} / ${path} fresh outer views stop at a previously changed child`, async (t) => {
      const { project, send } = setup(t, kernel, path)
      const inner = project((v) => ({ ...v, data: { id: 1 } }))
      let id = 1
      const data = new Proxy(inner.data, {
        getOwnPropertyDescriptor(target, key) {
          const field = Reflect.getOwnPropertyDescriptor(target, key)
          return key === 'id' ? { ...field, value: id } : field
        },
      })
      const capture = () => {
        const middle = new Proxy(inner, {
          getOwnPropertyDescriptor(target, key) {
            const field = Reflect.getOwnPropertyDescriptor(target, key)
            return key === 'data' ? { ...field, value: data } : field
          },
        })
        const wrapped = new Proxy(chain(project, middle, 3), {})
        return send({ type: 'SAVE', wrapped, middle, inner })
      }
      const before = await capture()
      assert.equal(before.wrapped, before.inner)
      id = 2
      const changed = await send({ type: 'SAVE', data })
      assert.equal(changed.data.id, 2)
      id = 1
      const restored = await capture()
      assert.equal(restored.wrapped, restored.middle)
      assert.deepEqual(restored.middle, restored.inner)
      assert.notEqual(restored.middle.data, restored.inner.data)
      assert.notEqual(restored.middle, restored.inner)
      assert.equal(restored.inner, before.inner)
    })

    test(`${name} / ${path} outer views follow a child that changes its key order`, async (t) => {
      const { project, send } = setup(t, kernel, path)
      const inner = project((v) => ({ ...v, data: { id: 1, label: 'one' } }))
      let reversed = false
      const middle = new Proxy(inner.data, {
        ownKeys(target) {
          const keys = Reflect.ownKeys(target)
          return reversed ? keys.reverse() : keys
        },
      })
      const parent = project((v) => ({ ...v, data: middle }))
      const wrapped = new Proxy(chain(project, parent, 3), {})
      const save = async () => {
        const saved = await send({ type: 'SAVE', wrapped, parent, inner, middle })
        assert.equal(saved.wrapped, saved.parent)
        assert.equal(saved.wrapped.data, saved.middle)
        return saved
      }
      const before = await save()
      assert.equal(before.middle, before.inner.data)
      reversed = true
      const changed = await save()
      assert.deepEqual(Object.keys(changed.middle), ['label', 'id'])
      assert.notEqual(changed.middle, changed.inner.data)
      reversed = false
      const restored = await save()
      assert.deepEqual(Object.keys(restored.middle), ['id', 'label'])
      assert.notEqual(restored.middle, restored.inner.data)
      assert.equal(restored.inner, before.inner)
    })
  }
