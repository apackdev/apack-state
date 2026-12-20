import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope, readonly } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { vueBinding } from '../../package/vue.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

function mount(scope, provider, key) {
  const { provide, useState } = vueBinding()
  const app = createApp({})
  provide(app, provider)
  return scope.run(() => app.runWithContext(() => useState(key)))
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['bound', 'direct'])
    for (const source of ['projected', 'other kernel', 'ordinary'])
      for (const order of ['wrapped first', 'wrapped last'])
        test([name, path, source, order].join(' '), async (t) => {
          const defects = []
          const make = (k) => runtime(k)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
          const list = make(kernel),
            doc = source === 'other kernel' ? make(kernel === core ? reference : core) : list
          const scope = effectScope(true)
          t.after(() => {
            scope.stop()
            list.close()
            if (doc !== list) doc.close()
          })
          doc.start('doc', state()({ data: { label: 'raw' } }))
          let pair
          const h = list.start(
            'list',
            state()({
              data: { items: [] },
              on: {
                PAIR: ({ first, second }) => {
                  pair = [first, second]
                },
                ADD: ({ item }) => ({ data: { items: [item] } }),
                REMOVE: ({ item }, { data }) => ({ data: { items: data.items.filter((v) => v !== item) } }),
              },
            }),
          )
          const shown = { label: 'Shown' }
          const projected = { ...doc, read: (h) => ({ ...doc.read(h), data: shown }) }
          const view = mount(scope, source === 'projected' ? projected : doc, 'doc').state.value.data
          const wrapped = new Proxy(view, {})
          const binding = mount(scope, list, 'list')
          const send = (e) => (path === 'bound' ? binding.send(e) : list.send(h, e))
          await send({ type: 'ADD', item: order === 'wrapped first' ? wrapped : view })
          assert.deepEqual(defects, [])
          assert.equal(list.read(h).data.items[0].label, view.label)
          await send({ type: 'REMOVE', item: order === 'wrapped first' ? view : wrapped })
          assert.deepEqual(defects, [])
          assert.deepEqual(list.read(h).data.items, [])
          await send({
            type: 'PAIR',
            first: order === 'wrapped first' ? wrapped : view,
            second: order === 'wrapped first' ? view : wrapped,
          })
          assert.deepEqual(defects, [])
          assert.equal(pair[0], pair[1])
          assert.equal(Object.isFrozen(pair[0]), true)
          assert.notEqual(pair[0], shown)
          assert.equal(Object.isFrozen(shown), false)
        })

for (const [name, kernel] of Object.entries({ core, reference })) {
  const setup = (t, read) => {
    const received = [],
      defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    const scope = effectScope(true)
    t.after(() => {
      scope.stop()
      sys.close()
    })
    sys.start('doc', state()({ data: {}, on: { SAVE: (e) => void received.push(e) } }))
    const b = mount(scope, { ...sys, read: (h) => read(sys.read(h)) }, 'doc')
    return { b, received, defects, sys }
  }
  for (const first of ['raw', 'wrapped'])
    for (const part of ['root', 'data', 'pending', 'armed']) {
      test(
        name + ' / ' + part + ' projection and transparent wrapper share identity, ' + first + ' first',
        async (t) => {
          const counts = [0, 0, 0]
          const leaf = new Proxy(
            Object.assign(Object.create(part === 'data' || part === 'root' ? Object.prototype : null), { id: true }),
            {
              getPrototypeOf(target) {
                counts[0]++
                return Reflect.getPrototypeOf(target)
              },
              ownKeys(target) {
                counts[1]++
                return Reflect.ownKeys(target)
              },
              getOwnPropertyDescriptor(target, k) {
                if (k === 'id') counts[2]++
                return Reflect.getOwnPropertyDescriptor(target, k)
              },
            },
          )
          let raw
          const { b, received, defects } = setup(t, (value) => {
            const current =
              part === 'data' || part === 'root' ? { ...value, data: leaf } : { ...value, [part]: { uploads: leaf } }
            raw = part === 'root' ? current : leaf
            return current
          })
          const view = b.state.value
          const partView = part === 'root' ? view : part === 'data' ? view.data : view[part].uploads
          const wrapped = new Proxy(partView, {})
          counts.fill(0)
          await b.send(first === 'raw' ? { type: 'SAVE', raw, wrapped } : { type: 'SAVE', wrapped, raw })
          assert.deepEqual(defects, [])
          assert.deepEqual(counts, [1, 1, 1])
          assert.equal(received[0].raw, received[0].wrapped)
        },
      )
    }

  for (const child of ['projected', 'snapshot'])
    for (const first of ['view', 'wrapped'])
      test(name + ' / wrapped ' + child + ' child forwards the projected parent, ' + first + ' first', async (t) => {
        const shown = { id: 1 }
        const { b, received, defects } = setup(t, (value) => ({
          ...value,
          data: child === 'projected' ? shown : value.data,
        }))
        const view = b.state.value
        let changed = false
        const data = new Proxy(view.data, {
          ownKeys(target) {
            return changed ? [...Reflect.ownKeys(target), 'extra'] : Reflect.ownKeys(target)
          },
          getOwnPropertyDescriptor(target, key) {
            if (changed && key === 'extra') return { value: true, configurable: true, enumerable: true }
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        })
        const wrap = () =>
          new Proxy(view, {
            getOwnPropertyDescriptor(target, key) {
              const field = Reflect.getOwnPropertyDescriptor(target, key)
              return key === 'data' ? { ...field, value: data } : field
            },
          })
        const send = (wrapped) =>
          b.send(first === 'view' ? { type: 'SAVE', view, wrapped } : { type: 'SAVE', wrapped, view })
        await send(wrap())
        assert.deepEqual(defects, [])
        const before = received[0]
        assert.equal(before.wrapped.data, before.view.data)
        assert.equal(before.wrapped, before.view)
        // A fresh parent must still respect a child's earlier divergence.
        changed = true
        await b.send({ type: 'SAVE', data })
        changed = false
        await send(wrap())
        assert.deepEqual(defects, [])
        const [, edited, after] = received
        assert.equal(edited.data.extra, true)
        assert.equal(after.view, before.view)
        assert.deepEqual(after.wrapped, after.view)
        assert.notEqual(after.wrapped.data, after.view.data)
        assert.notEqual(after.wrapped, after.view)
      })

  test(name + ' / a projected wrapper that changed stays separate even after it matches again', async (t) => {
    const shown = { id: 1, child: { label: 'ok' } }
    const { b, received, defects } = setup(t, (value) => ({ ...value, data: shown }))
    const view = b.state.value.data
    let id = 1
    const wrapped = new Proxy(view, {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'id' ? { ...field, value: id } : field
      },
    })
    const send = () => b.send({ type: 'SAVE', wrapped, view })
    await send()
    id = 2
    await send()
    id = 1
    await send()
    assert.deepEqual(defects, [])
    const [before, changed, restored] = received
    assert.equal(before.wrapped, before.view)
    assert.equal(changed.view, before.view)
    assert.equal(changed.wrapped.id, 2)
    assert.equal(restored.view, before.view)
    assert.notEqual(restored.wrapped, restored.view)
    assert.equal(restored.wrapped.child, restored.view.child)
  })

  for (const wrapper of ['proxy', 'readonly'])
    test(name + ' / ' + wrapper + ' preserves projected answer identity when the source changes', async (t) => {
      let reads = 0
      const shown = new Proxy(
        { id: 1, __v_raw: '' },
        {
          ownKeys(target) {
            reads++
            return Reflect.ownKeys(target)
          },
        },
      )
      const { b, received, defects, sys } = setup(t, (value) => ({ ...value, data: shown }))
      const view = b.state.value.data
      const copied = wrapper === 'readonly' ? readonly(view) : new Proxy(view, {})
      assert.notEqual(copied, view)
      const reader = sys.start('reader', state()({ answers: { GET: () => copied } }))
      for (const id of [1, 2]) {
        shown.id = id
        reads = 0
        const reply = await sys.ask(reader, 'GET')
        assert.deepEqual(defects, [])
        assert.equal(reply.value.id, id)
        assert.equal(reads, 1)
        await b.send({ type: 'SAVE', view })
        assert.equal(reply.value, received.at(-1).view)
      }
      assert.notEqual(received[0].view, received[1].view)
    })

  test(name + ' / a missing projected descriptor stays missing in both a view and its wrapper', async (t) => {
    const shown = new Proxy({ id: 1, name: 'a' }, { ownKeys: () => ['missing', 'id', 'name'] })
    const { b, received, defects } = setup(t, (value) => ({ ...value, data: shown }))
    const view = b.state.value.data
    const wrapped = new Proxy(view, {})
    const hidden = new Proxy(view, {
      getOwnPropertyDescriptor: (t, k) => (k === 'id' ? undefined : Reflect.getOwnPropertyDescriptor(t, k)),
    })
    await b.send({ type: 'SAVE', wrapped, hidden, view })
    assert.deepEqual(defects, [])
    assert.deepEqual(received[0].hidden, { name: 'a' })
    assert.equal(received[0].wrapped, received[0].view)
  })

  test(name + ' / after the underlying projection diverges, equal fields cannot restore forwarding', async (t) => {
    const shown = { id: 1 }
    const { b, received, defects } = setup(t, (value) => ({ ...value, data: shown }))
    const view = b.state.value.data
    const wrapped = new Proxy(view, {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'id' ? { ...field, value: 1 } : field
      },
    })
    for (const id of [1, 2, 1]) {
      shown.id = id
      await b.send({ type: 'SAVE', view, wrapped })
    }
    const [before, changed, restored] = received
    assert.deepEqual(defects, [])
    assert.equal(before.wrapped, before.view)
    assert.equal(changed.wrapped, before.wrapped)
    assert.equal(changed.view.id, 2)
    assert.notEqual(before.view, restored.view)
    assert.equal(restored.wrapped, before.wrapped)
  })
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const source of ['owned', 'external', 'wrapped'])
    for (const first of ['inner', 'wrapper'])
      test(`${name} / a projection of a mirror (${source}), ${first} first`, async (t) => {
        const received = []
        const defects = []
        const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
        const scope = effectScope(true)
        t.after(() => {
          scope.stop()
          sys.close()
        })
        const h = sys.start('doc', state()({ data: { id: 1 }, on: { SAVE: (e) => void received.push(e) } }))
        const project = (data) => mount(scope, { ...sys, read: (handle) => ({ ...sys.read(handle), data }) }, 'doc')
        const inner = (source === 'external' ? project({ id: 2 }) : mount(scope, sys, 'doc')).state.value.data
        const outer = project(source === 'wrapped' ? new Proxy(inner, {}) : inner)
        const view = outer.state.value.data
        const wrapper = new Proxy(view, {})
        const fields = first === 'inner' ? { inner, view, wrapper } : { wrapper, view, inner }
        await sys.send(h, { type: 'SAVE', ...fields })
        for (const item of Object.values(fields)) await outer.send({ type: 'SAVE', item })
        assert.deepEqual(defects, [])
        const [event, ...later] = received
        assert.equal(event.inner.id, source === 'external' ? 2 : 1)
        assert.equal(event.view, event.inner)
        assert.equal(event.wrapper, event.inner)
        for (const e of later) assert.equal(e.item, event.inner)
      })

for (const [name, kernel] of Object.entries({ core, reference }))
  test(name + ' / projecting a wrapper respects its earlier divergence', async (t) => {
    const received = []
    const sys = runtime(kernel)({ clock: manualClock() })
    const scope = effectScope(true)
    t.after(() => {
      scope.stop()
      sys.close()
    })
    sys.start('doc', state()({ data: { id: 1 }, on: { SAVE: (e) => void received.push(e) } }))
    const inner = mount(scope, sys, 'doc').state.value.data
    let id = 1
    const middle = new Proxy(inner, {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'id' ? { ...field, value: id } : field
      },
    })
    const outer = mount(scope, { ...sys, read: (h) => ({ ...sys.read(h), data: middle }) }, 'doc')
    const wrapper = new Proxy(outer.state.value.data, {})
    for (id of [1, 2, 1]) await outer.send({ type: 'SAVE', wrapper, middle, inner })
    const [before, changed, restored] = received
    assert.equal(before.wrapper, before.inner)
    assert.equal(changed.wrapper.id, 2)
    assert.equal(changed.wrapper, changed.middle)
    assert.equal(restored.wrapper, restored.middle)
    assert.notEqual(restored.wrapper, restored.inner)
  })

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const order of ['view,wrapper,inner', 'wrapper,inner,view', 'inner,wrapper,view'])
    test(name + ' / inspect a projected wrapper once in order ' + order, async (t) => {
      const seen = []
      const sys = runtime(kernel)({ clock: manualClock() })
      const scope = effectScope(true)
      t.after(() => {
        scope.stop()
        sys.close()
      })
      sys.start('doc', state()({ data: { id: 1 }, on: { SAVE: (e) => void seen.push(e) } }))
      const calls = []
      const inner = new Proxy(mount(scope, sys, 'doc').state.value.data, {
        getPrototypeOf(target) {
          calls.push('prototype')
          return Reflect.getPrototypeOf(target)
        },
        ownKeys(target) {
          calls.push('keys')
          return Reflect.ownKeys(target)
        },
        getOwnPropertyDescriptor(target, key) {
          calls.push(typeof key === 'symbol' ? 'marker' : key)
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      })
      const binding = mount(scope, { ...sys, read: (h) => ({ ...sys.read(h), data: inner }) }, 'doc')
      const view = binding.state.value.data
      const values = { inner, view, wrapper: new Proxy(view, {}) }
      calls.length = 0
      await binding.send({ type: 'SAVE', ...Object.fromEntries(order.split(',').map((k) => [k, values[k]])) })
      assert.deepEqual(calls.sort(), ['id', 'keys', 'marker', 'prototype'])
      assert.equal(seen[0].inner, seen[0].wrapper)
      assert.equal(seen[0].inner, seen[0].view)
    })

  test(name + ' / a filtered wrapper can still send when the projected root refuses enumeration', async (t) => {
    const seen = []
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    const scope = effectScope(true)
    t.after(() => {
      scope.stop()
      sys.close()
    })
    sys.start('doc', state()({ data: { id: 1 }, on: { SAVE: (e) => void seen.push(e) } }))
    let attempts = 0
    const binding = mount(
      scope,
      {
        ...sys,
        read: (h) =>
          new Proxy(sys.read(h), {
            ownKeys() {
              attempts++
              throw Error('not enumerable')
            },
          }),
      },
      'doc',
    )
    const view = binding.state.value
    const item = new Proxy(view, { ownKeys: (target) => Reflect.ownKeys(target).filter((k) => k === 'at') })
    await binding.send({ type: 'SAVE', item })
    assert.deepEqual(defects, [])
    assert.deepEqual(seen[0].item, { at: '' })
    attempts = 0
    await binding.send({ type: 'SAVE', item, view })
    assert.equal(attempts, 1)
    assert.equal(defects.length, 1)
    assert.equal(seen.length, 1)
  })
}
