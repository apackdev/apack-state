// A different URL loads the runtime or mirror module twice, even from a clean source checkout.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope, reactive, ref, watchSyncEffect } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { eventCapture } from '../../package/vue-mirrors.ts?second'
import { runtime } from '../../runtime/index.ts'
import { runtime as secondRuntime } from '../../runtime/index.ts?second'
import { History } from '../../contract/ownership.ts'
import { observeDelivery } from '../../host/delivery.ts?second'

function mount(t, sys) {
  const app = createApp({})
  const scope = effectScope()
  const { provide, useState } = vueBinding()
  provide(app, sys)
  t.after(() => scope.stop())
  return scope.run(() => app.runWithContext(() => useState('doc')))
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  const setup = (t, using = runtime) => {
    const defects = [],
      received = []
    const sys = using(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    const def = state()({
      data: { title: 'one', omitted: 'two' },
      on: { SAVE: (e) => void received.push(e) },
    })
    const h = sys.start('doc', def)
    return { sys, h, def, received, defects }
  }

  test(name + ': a second runtime keeps mirror identity and leaves reactive sends untracked', async (t) => {
    const { sys, h, received } = setup(t, secondRuntime)
    const b = mount(t, sys)
    const snapshot = sys.read(h)
    const view = b.state.value
    const form = reactive({ title: 'first' }),
      next = ref(0),
      sends = []
    t.after(
      watchSyncEffect(() => {
        sends.push(b.send({ type: 'SAVE', view, data: view.data, form }))
        void next.value
      }),
    )
    await sends[0]
    assert.equal(received[0].data, snapshot.data)
    assert.equal(received[0].view, snapshot)
    form.added = true
    assert.equal(sends.length, 1)
    next.value++
    await sends[1]
    assert.equal(received[1].form.added, true)
  })

  test(name + ': forwarding to a second runtime still checks the system, address and displayed run', async (t) => {
    const { sys, h, def, received } = setup(t, secondRuntime)
    const { sys: other } = setup(t)
    const b = mount(t, { ...sys, send: (to, e) => sys.send({ ...to, ref: 'different' }, e) })
    assert.throws(() => b.send({ type: 'SAVE' }), /original system and address/)
    const crossed = mount(t, { ...sys, send: (to, e) => other.send({ ...to }, e) })
    assert.throws(() => crossed.send({ type: 'SAVE' }), /original system and address/)
    assert.throws(() => mount(t, { ...sys, read: other.read }), /same system/)
    assert.throws(() => mount(t, { ...sys, read: () => sys.read({ ref: 'other' }) }), /original system snapshot/)
    let send
    const delayed = mount(t, {
      ...sys,
      send: (to, e) => {
        send = () => sys.send({ ...to }, e)
        return Promise.resolve()
      },
    })
    await delayed.send({ type: 'SAVE' })
    await sys.stop(h)
    sys.start('doc', def)
    await send()
    assert.deepEqual(received, [])
  })

  test(name + ': another installation can send a mirror, directly or through a transparent wrapper', (t) => {
    const { sys, h } = setup(t)
    const view = mount(t, sys).state.value
    const history = new History(kernel)
    const result = history.observe({ view, via: new Proxy(view.data, {}) }, 'event', eventCapture)(history)
    assert.equal(result.view, sys.read(h))
    assert.equal(result.via, sys.read(h).data)
  })

  test(name + ': a router from another installation observes just the route send', async (t) => {
    const { sys, h } = setup(t, secondRuntime)
    const b = mount(t, sys)
    const receipt = {}
    await observeDelivery(b.state, receipt, () => b.send({ type: 'SAVE' }))
    assert.equal(receipt.published?.value, sys.read(h))
    assert.equal(receipt.published.changed, false)
    const first = receipt.published
    await b.send({ type: 'SAVE' })
    assert.equal(receipt.published, first)
  })

  test(name + ': a filtered mirror remains filtered across reentry, sharing and reuse', async (t) => {
    const { sys, h, received } = setup(t)
    const b = mount(t, sys)
    const data = b.state.value.data
    let nested,
      scans = 0
    const fields = []
    const item = new Proxy(data, {
      ownKeys(target) {
        scans++
        nested ??= b.send({ type: 'SAVE', id: 2, item: new Proxy(data, {}) })
        return Reflect.ownKeys(target).filter((key) => key !== 'omitted')
      },
      getOwnPropertyDescriptor(target, key) {
        if (typeof key === 'string') fields.push(key)
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    await b.send({ type: 'SAVE', id: 1, item, alias: item })
    await nested
    assert.deepEqual(
      received.map((e) => e.id),
      [1, 2],
    )
    assert.deepEqual(received[0].item, { title: 'one' })
    assert.equal(received[0].item, received[0].alias)
    assert.equal(received[1].item, sys.read(h).data)
    assert.deepEqual(fields, ['title'])
    assert.equal(scans, 1)
    await b.send({ type: 'SAVE', id: 3, item })
    assert.equal(received[2].item, received[0].item)
    assert.equal(scans, 2)
  })

  test(name + ': a wrapper can change a mirror field, its visibility, key order or prototype', async (t) => {
    const { sys, h, received } = setup(t)
    const b = mount(t, sys)
    const data = b.state.value.data
    const change = (patch) =>
      new Proxy(data, {
        getOwnPropertyDescriptor(target, key) {
          const field = Reflect.getOwnPropertyDescriptor(target, key)
          return key === 'title' ? { ...field, ...patch } : field
        },
      })
    const title = change({ value: 'different' })
    const hidden = change({ enumerable: false })
    const reversed = new Proxy(data, { ownKeys: (target) => Reflect.ownKeys(target).reverse() })
    const bare = new Proxy(data, { getPrototypeOf: () => null })
    await b.send({ type: 'SAVE', title, hidden, reversed, bare, original: data })
    const e = received[0]
    assert.equal(e.title.title, 'different')
    assert.equal(e.hidden.title, 'one')
    assert.deepEqual(Object.keys(e.hidden), ['omitted'])
    assert.deepEqual(Object.keys(e.reversed), ['omitted', 'title'])
    assert.equal(Object.getPrototypeOf(e.bare), null)
    assert.equal(e.original, sys.read(h).data)
  })

  test(name + ': a forwarded mirror descriptor can refuse capture without retrying or invoking getters', async (t) => {
    const { sys, received, defects } = setup(t)
    const b = mount(t, sys)
    const data = b.state.value.data
    let reads = 0,
      calls = 0
    const item = new Proxy(data, {
      getOwnPropertyDescriptor(target, key) {
        if (key !== 'title') return Reflect.getOwnPropertyDescriptor(target, key)
        if (++reads === 1) throw Error('broken field')
        return { configurable: true, enumerable: true, get: () => ++calls }
      },
    })
    for (let i = 0; i < 2; i++) await b.send({ type: 'SAVE', item })
    assert.equal(reads, 2)
    assert.equal(calls, 0)
    assert.deepEqual(received, [])
    assert.match(defects[0], /event\.item\.title.*broken field/)
    assert.match(defects[1], /title.*getter/)
  })
}
