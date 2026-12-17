// A different URL loads the runtime or mirror module twice, even from a clean source checkout.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope, reactive, readonly, ref, watchSyncEffect } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { state, answered, prepared } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { eventCapture } from '../../package/vue-mirrors.ts?second'
import { runtime } from '../../runtime/index.ts'
import { runtime as secondRuntime } from '../../runtime/index.ts?second'
import { History } from '../../contract/ownership.ts'
import { observeDelivery } from '../../host/delivery.ts?second'

function mount(t, sys, ref = 'doc') {
  const app = createApp({})
  const scope = effectScope()
  const { provide, useState } = vueBinding()
  provide(app, sys)
  t.after(() => scope.stop())
  return scope.run(() => app.runWithContext(() => useState(ref)))
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  const setup = (t, using = runtime, fields = {}) => {
    const defects = [],
      received = []
    const sys = using(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    const def = state()({
      data: { title: 'one', omitted: 'two', ...fields },
      answers: { QUERY: ({ item }) => item },
      on: {
        SAVE: (e) => void received.push(e),
        RENAME: ({ title }) => ({ data: { title } }),
      },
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

  test(name + ': extra fields and reordered equal fields prevent mirror reuse', async (t) => {
    const { sys, received } = setup(t)
    const b = mount(t, sys)
    await b.send({ type: 'RENAME', title: 'two' })
    const data = b.state.value.data
    const extra = new Proxy(data, {
      ownKeys: (target) => [...Reflect.ownKeys(target), 'added'],
      getOwnPropertyDescriptor: (target, key) =>
        key === 'added'
          ? { value: 3, configurable: true, enumerable: true }
          : Reflect.getOwnPropertyDescriptor(target, key),
    })
    const reversed = new Proxy(data, { ownKeys: (target) => Reflect.ownKeys(target).reverse() })
    await b.send({ type: 'SAVE', extra, reversed })
    assert.deepEqual(received[0].extra, { title: 'two', omitted: 'two', added: 3 })
    assert.deepEqual(Object.keys(received[0].reversed), ['omitted', 'title'])
  })

  const project = (data, readTitle) =>
    new Proxy(data, {
      getOwnPropertyDescriptor(target, key) {
        const desc = Reflect.getOwnPropertyDescriptor(target, key)
        return key === 'title' ? { ...desc, value: readTitle() } : desc
      },
    })

  // holds: data.owned
  // holds: package.binding-per-field
  for (const path of ['bound', 'direct'])
    test(name + ': restoring a wrapper after ' + path + ' inspection keeps the earlier item', async (t) => {
      const { sys, h } = setup(t)
      const data = mount(t, sys).state.value.data
      let title = 'one'
      const item = project(data, () => title)
      const list = sys.start(
        'list',
        state()({
          data: { items: [] },
          on: {
            ADD: ({ item }) => ({ data: { items: [item] } }),
            INSPECT: () => {},
            REMOVE: ({ item }, { data }) => ({ data: { items: data.items.filter((v) => v !== item) } }),
          },
        }),
      )
      const b = mount(t, sys, 'list')
      await b.send({ type: 'ADD', item })
      const first = sys.read(h).data
      assert.equal(sys.read(list).data.items[0], first)
      title = 'projected'
      const inspect = { type: 'INSPECT', item }
      await (path === 'bound' ? b.send(inspect) : sys.send(list, inspect))
      title = 'one'
      await b.send({ type: 'REMOVE', item })
      assert.equal(sys.read(list).data.items[0], first)
    })

  test(name + ': a constant projection stays identical when the mirror moves away and back', async (t) => {
    const { sys, h, received } = setup(t)
    const b = mount(t, sys)
    const item = project(b.state.value.data, () => 'one')
    const initial = sys.read(h).data
    const history = new History(kernel)
    const send = (branch) => branch.observe({ item }, 'event', eventCapture)(branch).item
    assert.equal(send(history), initial)
    const fork = history.fork()
    for (const title of ['one', 'two', 'one']) {
      if (received.length) await b.send({ type: 'RENAME', title })
      await b.send({ type: 'SAVE', item })
      assert.equal(received.at(-1).item, initial)
      assert.equal(send(fork), initial)
    }
    assert.notEqual(sys.read(h).data, initial)
    assert.equal(send(history), sys.read(h).data)
    assert.equal(send(fork), initial)
  })

  test(name + ': a direct send preserves unchanged wrapper identity and allows later mirror updates', async (t) => {
    const { sys, h, received } = setup(t, runtime, { __v_raw: '' })
    const b = mount(t, sys)
    const data = b.state.value.data
    const pass = new Proxy(data, {})
    const ro = readonly(data)
    assert.notEqual(ro, data)
    await sys.send(h, { type: 'SAVE', pass, ro })
    await b.send({ type: 'SAVE', pass, ro })
    assert.equal(received[0].pass, received[1].pass)
    assert.equal(received[0].ro, received[1].ro)
    await b.send({ type: 'RENAME', title: 'next' })
    await b.send({ type: 'SAVE', pass, ro })
    assert.equal(received[2].pass, sys.read(h).data)
    assert.equal(received[2].ro, sys.read(h).data)
    await b.send({ type: 'RENAME', title: 'direct' })
    await sys.send(h, { type: 'SAVE', pass, ro })
    await b.send({ type: 'RENAME', title: 'bound' })
    await b.send({ type: 'SAVE', pass, ro })
    assert.equal(received[4].pass, sys.read(h).data)
    assert.equal(received[4].ro, sys.read(h).data)
  })

  test(name + ': a transparent wrapper still follows the mirror after passing through an ask', async (t) => {
    const { sys, h, received } = setup(t)
    const b = mount(t, sys)
    const item = new Proxy(b.state.value.data, {})
    await b.send({ type: 'SAVE', item })
    await b.send({ type: 'RENAME', title: 'second' })
    const reply = await sys.ask(h, 'QUERY', { item })
    assert.equal(reply.value.title, 'second')
    await b.send({ type: 'RENAME', title: 'third' })
    await b.send({ type: 'SAVE', item })
    assert.equal(received[1].item, sys.read(h).data)
  })

  test(name + ': filtering a mirror can hide the private descriptor too', async (t) => {
    const { sys, h, received } = setup(t)
    const b = mount(t, sys)
    let filtered = true
    const item = new Proxy(b.state.value.data, {
      getOwnPropertyDescriptor(target, key) {
        if (filtered && key !== 'title') return undefined
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    await b.send({ type: 'SAVE', item })
    filtered = false
    await b.send({ type: 'SAVE', item })
    assert.deepEqual(received[0].item, { title: 'one' })
    assert.deepEqual(received[1].item, sys.read(h).data)
    assert.notEqual(received[1].item, sys.read(h).data)
  })

  for (const path of ['root', 'nested', 'draft', 'change', 'prepared'])
    test(name + ': a transparent wrapper follows a moved mirror through a handler / ' + path, async (t) => {
      const { sys, h, received } = setup(t)
      const b = mount(t, sys)
      const item = new Proxy(b.state.value.data, {})
      const reader = sys.start(
        'reader',
        state()({
          data: { item: null },
          answers: (answer) => ({
            root: () => item,
            nested: () => ({ item }),
            draft: () =>
              answered(item, {
                data(d) {
                  d.item = item
                },
              }),
            change: () => answered(item, { data: { item } }),
            prepared: answer({ prepare: () => prepared(item), work: (x) => x }),
          }),
        }),
      )
      await b.send({ type: 'SAVE', item })
      await b.send({ type: 'RENAME', title: 'second' })
      const reply = await sys.ask(reader, path)
      assert.equal(reply.ok, true)
      const second = sys.read(h).data
      assert.equal(path === 'nested' ? reply.value.item : reply.value, second)
      if (path === 'draft' || path === 'change') assert.equal(sys.read(reader).data.item, second)
      await b.send({ type: 'RENAME', title: 'third' })
      await b.send({ type: 'SAVE', item })
      assert.equal(received[1].item, sys.read(h).data)
    })

  for (const phase of ['answer', 'prepare', 'alias', 'nested', 'prepared'])
    test(name + ': a projected reader returned directly by ' + phase + ' is opened once', async (t) => {
      const { sys } = setup(t)
      let reads = 0
      const data = new Proxy(
        { data: { n: 1 } },
        {
          ownKeys(target) {
            if (++reads > 1) throw Error('projection read twice')
            return Reflect.ownKeys(target)
          },
        },
      )
      const b = mount(t, { ...sys, read: (h) => ({ ...sys.read(h), data }) })
      const item = b.state.value.data
      const reader = sys.start(
        'reader',
        state()({
          data: { n: 0 },
          answers: (answer) => ({
            answer: () => item,
            prepare: answer({ prepare: () => item, work: (x) => x }),
            alias: () => answered(item, item),
            nested: () => answered({ item }, item),
            prepared: answer({ prepare: () => prepared(item, item), work: (x) => x }),
          }),
        }),
      )
      reads = 0
      const reply = await sys.ask(reader, phase)
      const result = phase === 'nested' ? reply.value?.item : reply.value
      assert.deepEqual([reply.ok, result?.data.n, reads], [true, 1, 1])
      if (phase !== 'answer' && phase !== 'prepare') assert.equal(sys.read(reader).data.n, 1)
    })

  test(name + ': a handler observing a changed projection breaks forwarding before removal', async (t) => {
    const { sys, h } = setup(t)
    let title = 'one'
    const item = project(mount(t, sys).state.value.data, () => title)
    const list = sys.start(
      'list',
      state()({
        data: { items: [] },
        answers: { SHOW: () => item },
        on: {
          ADD: ({ item }) => ({ data: { items: [item] } }),
          REMOVE: ({ item }, { data }) => ({ data: { items: data.items.filter((x) => x !== item) } }),
        },
      }),
    )
    const b = mount(t, sys, 'list')
    await b.send({ type: 'ADD', item })
    title = 'projected'
    assert.equal((await sys.ask(list, 'SHOW')).value.title, title)
    title = 'one'
    await b.send({ type: 'REMOVE', item })
    assert.equal(sys.read(list).data.items[0], sys.read(h).data)
  })

  test(name + ': returning an unchanged wrapper as an answer preserves its forwarding history', async (t) => {
    const { sys, h, received } = setup(t)
    const b = mount(t, sys)
    const item = new Proxy(b.state.value.data, {})
    const reader = sys.start('reader', state()({ answers: { SHOW: () => item } }))
    await b.send({ type: 'SAVE', item })
    assert.equal((await sys.ask(reader, 'SHOW')).value, received[0].item)
    await b.send({ type: 'RENAME', title: 'second' })
    await b.send({ type: 'SAVE', item })
    assert.equal(received[1].item, sys.read(h).data)
  })

  test(name + ': batched progress and a synchronous work result keep the same displayed item', async (t) => {
    const sys = runtime(kernel)({ clock: manualClock(), frame: () => {} })
    t.after(() => sys.close())
    let item
    const h = sys.start(
      'doc',
      state()({
        data: { title: 'one' },
        answers: (answer) => ({
          LOAD: answer({
            work: (_, { progress }) => {
              progress(item)
              return item
            },
          }),
        }),
      }),
    )
    item = new Proxy(mount(t, sys).state.value.data, {})
    const updates = []
    const reply = await sys.ask(h, 'LOAD', {}, (batch) => updates.push(...batch))
    assert.equal(updates[0], sys.read(h).data)
    assert.equal(reply.value, sys.read(h).data)
  })

  for (const hide of [true, false])
    test(name + ': an integer key reorder breaks mirror identity, hide symbols ' + hide, async (t) => {
      const { sys, h, received } = setup(t, runtime, { 0: 'a', 1: 'a' })
      const b = mount(t, sys)
      let reverse = false
      const item = new Proxy(b.state.value.data, {
        getOwnPropertyDescriptor(target, key) {
          if (reverse && hide && typeof key === 'symbol') return undefined
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
        ownKeys(target) {
          const keys = Reflect.ownKeys(target)
          if (reverse) [keys[0], keys[1]] = [keys[1], keys[0]]
          return keys
        },
      })
      for (reverse of [false, true, false]) await b.send({ type: 'SAVE', item })
      assert.equal(received[0].item, sys.read(h).data)
      assert.notEqual(received[1].item, received[0].item)
      assert.notEqual(received[2].item, received[0].item)
    })

  test(
    name + ': transparent wrappers track the mirror but an unchanged projection keeps its own identity',
    async (t) => {
      const { sys, h, received } = setup(t, runtime, { __v_raw: '' })
      const b = mount(t, sys)
      const data = b.state.value.data
      const pass = new Proxy(data, {})
      const ro = readonly(data)
      assert.notEqual(ro, data)
      const projected = project(data, () => 'next')
      for (const title of ['one', 'next', 'last']) {
        if (title !== 'one') await b.send({ type: 'RENAME', title })
        await b.send({ type: 'SAVE', pass, ro, projected })
        const event = received.at(-1)
        assert.equal(event.pass, sys.read(h).data)
        assert.equal(event.ro, sys.read(h).data)
        assert.equal(event.projected, received[0].projected)
        assert.notEqual(event.projected, event.pass)
      }
    },
  )

  test(name + ': projection history belongs to the selected system and version only', async (t) => {
    const { sys, h, received, defects } = setup(t)
    const b = mount(t, sys)
    let title = 'one'
    const item = project(b.state.value.data, () => title)
    const original = sys.read(h).data
    const history = new History(kernel)
    const send = (branch) => branch.observe({ item }, 'event', eventCapture)(branch).item
    assert.equal(send(history), original)
    title = 'changed'
    await b.send({ type: 'SAVE', item, bad: new Map() })
    assert.equal(defects.length, 1)
    history.begin()
    assert.equal(send(history).title, 'changed')
    history.finish(false)
    title = 'one'
    assert.equal(send(history), original)
    await b.send({ type: 'SAVE', item })
    assert.equal(received[0].item, original)
    const other = setup(t)
    const otherBinding = mount(t, other.sys)
    const fork = history.fork()
    title = 'changed'
    await otherBinding.send({ type: 'SAVE', item })
    assert.equal(send(fork).title, 'changed')
    title = 'one'
    await b.send({ type: 'SAVE', item })
    await otherBinding.send({ type: 'SAVE', item })
    assert.equal(received[1].item, original)
    assert.notEqual(other.received[1].item, original)
    const restored = send(fork)
    assert.notEqual(restored, original)
    assert.equal(send(history), original)
    assert.equal(send(fork), restored)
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
