// A different URL loads the runtime or mirror module twice, even from a clean source checkout.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope, reactive, readonly, ref, toRaw, watch, watchSyncEffect } from 'vue'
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

function mount(t, sys, ref = 'doc', scope = effectScope()) {
  const app = createApp({})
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

  for (const provider of [
    'runtime',
    'facade',
    'second runtime facade',
    'copied address',
    'decorated event',
    'twice',
    'decorator',
  ])
    test(name + ': reactive event capture does not subscribe the sender via ' + provider, async (t) => {
      const { sys, received, defects } = setup(t, provider === 'second runtime facade' ? secondRuntime : runtime)
      const facade = {
        read: provider === 'decorator' ? sys.read : (h) => sys.read(h),
        subscribe: (listener) => sys.subscribe(listener),
        send(h, e) {
          if (provider === 'decorator') return sys.send({ ref: h.ref }, { ...e, at: Date.now() })
          if (provider === 'decorated event') return sys.send({ ...h }, { ...e, at: Date.now() })
          if (provider === 'twice' && e.type === 'SAVE') void sys.send({ ...h }, e)
          return sys.send(provider === 'copied address' || provider === 'twice' ? { ...h } : h, e)
        },
      }
      const b = mount(t, provider === 'runtime' ? sys : facade)
      const items = reactive([b.state.value.data])
      const stop = watchSyncEffect(() => void b.send({ type: 'SAVE', items }))
      items.push(b.state.value.data)
      stop()
      await sys.settled()
      assert.deepEqual(defects, [])
      assert.deepEqual(
        received.map((e) => e.items.length),
        provider === 'twice' ? [1, 1] : [1],
      )

      // Only capture is isolated. A subscriber reading a ref still adds it to the sender.
      const tick = ref(0)
      const reads = []
      t.after(sys.subscribe(() => void reads.push(tick.value)))
      let sequence = 0
      t.after(watchSyncEffect(() => void b.send({ type: 'RENAME', title: String(++sequence) })))
      tick.value++
      assert.deepEqual(reads, [0, 1])
    })

  for (const outcome of ['returns', 'throws'])
    test(`${name}: nested forwarding tracks provider reads and restores capture when a provider ${outcome}`, (t) => {
      const { sys, h, received, defects } = setup(t)
      const outerTick = ref(0),
        innerTick = ref(0)
      const facade = (send) =>
        mount(t, {
          read: (to) => sys.read(to),
          subscribe: (fn) => sys.subscribe(fn),
          send,
        })
      const inner = facade((to, e) => {
        const sent = sys.send({ ...to }, { ...e, tick: innerTick.value })
        if (outcome === 'throws') throw new Error('inner')
        return sent
      })
      const outer = facade((to, e) => {
        if (outcome === 'throws') assert.throws(() => inner.send(e), /inner/)
        else void inner.send(e)
        const sent = sys.send({ ...to }, { ...e, tick: outerTick.value })
        if (outcome === 'throws') throw new Error('outer')
        return sent
      })
      const forwarded = reactive([]),
        direct = reactive([])
      const stop = watchSyncEffect(() => {
        const send = () => outer.send({ type: 'SAVE', items: forwarded })
        if (outcome === 'throws') assert.throws(send, /outer/)
        else void send()
        void sys.send(h, { type: 'SAVE', items: direct })
      })
      const take = () => received.splice(0).map((e) => [e.tick, e.items.length])
      assert.deepEqual(take(), [
        [0, 0],
        [0, 0],
        [undefined, 0],
      ])
      forwarded.push(1)
      assert.deepEqual(take(), [])
      innerTick.value++
      assert.deepEqual(take(), [
        [1, 1],
        [0, 1],
        [undefined, 0],
      ])
      outerTick.value++
      assert.deepEqual(take(), [
        [1, 1],
        [1, 1],
        [undefined, 0],
      ])
      direct.push(1)
      stop()
      assert.deepEqual(take(), [
        [1, 1],
        [1, 1],
        [undefined, 1],
      ])
      assert.deepEqual(defects, [])
    })

  test(name + ': a facade can forward the plain handle later without tracking the event', async (t) => {
    const { sys, received, defects } = setup(t)
    let forward
    const b = mount(t, {
      read: (h) => sys.read(h),
      subscribe: (listener) => sys.subscribe(listener),
      send(h, e) {
        assert.deepEqual(Reflect.ownKeys(h), ['ref'])
        forward = () => sys.send(h, e)
        return Promise.resolve()
      },
    })
    const items = reactive([b.state.value.data])
    await b.send({ type: 'SAVE', items })
    const stop = watchSyncEffect(() => void forward())
    items.push(b.state.value.data)
    stop()
    assert.deepEqual(
      received.map((e) => e.items.length),
      [1],
    )
    assert.deepEqual(defects, [])
  })

  test(name + ": readers created during capture live in the caller's scope", async (t) => {
    const { sys, h, defects } = setup(t)
    const sender = mount(t, sys)
    const scope = effectScope()
    t.after(() => scope.stop())
    const app = createApp({})
    const { provide, useState } = vueBinding()
    provide(app, sys)
    const seen = []
    const tick = ref(0)
    const payload = new Proxy(
      {},
      {
        ownKeys() {
          const reader = app.runWithContext(() => useState('doc'))
          watchSyncEffect(() => seen.push([reader.state.value.data.title, tick.value]))
          return []
        },
      },
    )
    await scope.run(() => sender.send({ type: 'SAVE', payload }))
    await sys.send(h, { type: 'RENAME', title: 'next' })
    scope.stop()
    tick.value++
    assert.deepEqual(defects, [])
    assert.deepEqual(seen, [
      ['one', 0],
      ['next', 0],
    ])
  })

  test(name + ': resolving a new send address preserves watchers created by the getter', async (t) => {
    const { sys, h, def, defects } = setup(t)
    const next = sys.start('two', def)
    const scope = effectScope()
    t.after(() => scope.stop())
    const app = createApp({})
    const { provide, useState } = vueBinding()
    provide(app, sys)
    const seen = []
    const move = ref(false)
    let sender, sent
    scope.run(() => {
      // Send before the binding's own watcher has picked up the new address.
      watch(
        move,
        () => {
          sent = sender.send({ type: 'SAVE' })
        },
        { flush: 'sync' },
      )
      sender = app.runWithContext(() =>
        useState(() => {
          if (!move.value) return h
          const reader = app.runWithContext(() => useState('doc'))
          watchSyncEffect(() => seen.push(reader.state.value.data.title))
          return next
        }),
      )
      move.value = true
    })
    await sent
    await sys.send(h, { type: 'RENAME', title: 'next' })
    assert.deepEqual(defects, [])
    assert.deepEqual(seen, ['one', 'next'])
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

  for (const sender of ['bound', 'direct']) {
    test(`${name}: disposal uses the last displayed state during a ${sender} capture of an earlier revision`, async (t) => {
      const a = setup(t),
        b = setup(t)
      const scope = effectScope()
      const source = mount(t, a.sys, 'doc', scope)
      const item = source.state.value
      const trigger = new Proxy(
        {},
        {
          ownKeys() {
            void a.sys.send(a.h, { type: 'RENAME', title: 'two' })
            void a.sys.stop(a.h)
            scope.stop()
            return []
          },
        },
      )
      const body = { type: 'SAVE', item, trigger, again: item }
      await (sender === 'bound' ? mount(t, b.sys).send(body) : b.sys.send(b.h, body))
      assert.equal(a.sys.read(a.h), undefined)
      assert.equal(source.state.value.data.title, 'two')
      assert.equal(b.received[0].item.data.title, 'one')
      assert.equal(b.received[0].item, b.received[0].again)
    })

    for (const field of ['root', 'data', 'transparent'])
      test(`${name}: repeated ${field} reference through ${sender} send`, async (t) => {
        const a = setup(t),
          b = setup(t)
        const view = mount(t, a.sys).state.value
        const bound = mount(t, b.sys)
        const item = field === 'root' ? view : field === 'data' ? view.data : new Proxy(view.data, {})
        const trigger = new Proxy(
          {},
          {
            ownKeys() {
              void a.sys.send(a.h, { type: 'RENAME', title: 'two' })
              return []
            },
          },
        )
        const body = { type: 'SAVE', item, trigger, again: item, data: view.data }
        await (sender === 'bound' ? bound.send(body) : b.sys.send(b.h, body))
        const event = b.received[0]
        assert.equal(event.data, field === 'root' ? event.item.data : event.item)
        const title = (value) => (field === 'root' ? value.data.title : value.title)
        assert.deepEqual(
          [title(event.item), title(event.again), event.item === event.again, a.sys.read(a.h).data.title, b.defects],
          ['one', 'one', true, 'two', []],
        )
      })

    for (const first of ['root', 'data', 'pending', 'armed', 'pendingKeys', 'armedKeys'])
      test(`${name}: ${sender} sends keep the revision first seen via ${first}, even across a nested send`, async (t) => {
        const a = setup(t),
          b = setup(t)
        const h = a.sys.start(
          'jobs',
          state()({
            data: { key: '' },
            calls: ({ each }) => ({ byKey: each({ work: () => new Promise(() => {}) }) }),
            arms: { byKey: { each: true, after: 50, expired() {} } },
            on: {
              ADD: ({ key }, { call, arm }) => {
                call('byKey', key, key)
                arm('byKey', key)
                return { data: { key } }
              },
            },
          }),
        )
        await a.sys.send(h, { type: 'ADD', key: 'a' })
        const view = mount(t, a.sys, 'jobs').state.value
        const parts = (value) => ({
          root: value,
          data: value.data,
          pending: value.pending,
          armed: value.armed,
          pendingKeys: value.pending.byKey,
          armedKeys: value.armed.byKey,
        })
        const refs = parts(view)
        const before = parts(a.sys.read(h))
        const bound = mount(t, b.sys)
        const send = (e) => (sender === 'bound' ? bound.send(e) : b.sys.send(b.h, e))
        const trigger = new Proxy(
          {},
          {
            ownKeys() {
              void a.sys.send(h, { type: 'ADD', key: 'b' })
              void send({ type: 'SAVE', which: 'inner', ...refs })
              return []
            },
          },
        )
        const wrapped = new Proxy(refs[first], {})
        await send({ type: 'SAVE', which: 'outer', start: refs[first], trigger, wrapped, ...refs })
        const after = parts(a.sys.read(h))
        assert.deepEqual([a.defects, b.defects, b.received.length], [[], [], 2])
        for (const [which, expected] of [
          ['outer', before],
          ['inner', after],
        ]) {
          const event = b.received.find((e) => e.which === which)
          if (which === 'outer') assert.equal(event.wrapped, expected[first])
          for (const key of Object.keys(refs)) {
            assert.notEqual(before[key], after[key], key)
            assert.equal(event[key], expected[key], which + ' ' + key)
          }
        }
      })
  }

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

  for (const wrapper of ['direct', 'proxy', 'readonly'])
    test(name + ': a projected accessor is refused without a read through ' + wrapper, async (t) => {
      const { sys, received, defects } = setup(t)
      let calls = 0
      const b = mount(t, {
        ...sys,
        read: (h) => ({
          ...sys.read(h),
          data: {
            __v_raw: '',
            get title() {
              calls++
              return 'projected'
            },
          },
        }),
      })
      const data = b.state.value.data
      const item = wrapper === 'direct' ? data : wrapper === 'proxy' ? new Proxy(data, {}) : readonly(data)
      if (wrapper !== 'direct') assert.notEqual(item, data)
      await b.send({ type: 'SAVE', item })
      assert.equal(calls, 0)
      assert.deepEqual(received, [])
      assert.equal(defects.length, 1)
      assert.match(defects[0], /event\.item\.title.*getter/)
      assert.equal(data.title, 'projected')
      assert.equal(calls, 1)
    })

  for (const key of ['at', 'data', 'pending', 'armed'])
    test(name + ': wrapping a whole state preserves the projected ' + key + ' accessor', async (t) => {
      const { sys, received, defects } = setup(t)
      let calls = 0
      const b = mount(t, {
        ...sys,
        read(h) {
          const value = sys.read(h)
          return {
            ...value,
            get [key]() {
              calls++
              return value[key]
            },
          }
        },
      })
      const item = new Proxy(b.state.value, {})
      calls = 0
      await b.send({ type: 'SAVE', item })
      assert.equal(calls, 0)
      assert.deepEqual(received, [])
      assert.equal(defects.length, 1)
      assert.match(defects[0], new RegExp('event\\.item\\.' + key + '.*getter'))
    })

  for (const part of ['state', 'pending'])
    test(name + ': a wrapped ' + part + ' resolves nested mirrors without ordinary reads', async (t) => {
      const { sys, received, defects } = setup(t)
      const reads = []
      const descriptors = []
      const proxy = (source) =>
        new Proxy(source, {
          getOwnPropertyDescriptor(target, key) {
            descriptors.push(key)
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
          get(target, key) {
            reads.push(key)
            return Reflect.get(target, key)
          },
        })
      const b = mount(t, {
        ...sys,
        read: (h) =>
          part === 'state' ? proxy({ ...sys.read(h) }) : { ...sys.read(h), pending: proxy({ uploads: { id: true } }) },
      })
      const item = new Proxy(part === 'state' ? b.state.value : b.state.value.pending, {})
      reads.length = 0
      descriptors.length = 0
      await b.send({ type: 'SAVE', item })
      assert.deepEqual(reads, [])
      assert.deepEqual(descriptors, part === 'state' ? ['at', 'data', 'pending', 'armed'] : ['uploads'])
      assert.deepEqual(defects, [])
      assert.equal(
        part === 'state' ? received[0].item.data.title : received[0].item.uploads.id,
        part === 'state' ? 'one' : true,
      )
    })

  for (const wrapped of [false, true])
    test(name + ': a parent accessor cannot be invoked by capturing its child, wrapped ' + wrapped, async (t) => {
      const { sys, received, defects } = setup(t)
      let calls = 0
      const b = mount(t, {
        ...sys,
        read(h) {
          const value = sys.read(h)
          return {
            ...value,
            get data() {
              calls++
              return value.data
            },
          }
        },
      })
      const data = b.state.value.data
      calls = 0
      await b.send({ type: 'SAVE', item: wrapped ? new Proxy(data, {}) : data })
      assert.equal(calls, 0)
      assert.deepEqual(received, [])
      assert.equal(defects.length, 1)
      assert.match(defects[0], /event\.item.*data.*getter/)
      assert.equal(data.title, 'one')
      assert.deepEqual(Object.keys(data), ['title', 'omitted'])
    })

  for (const partial of [false, true])
    for (const accessor of [false, true])
      for (const wrapped of [false, true, 'hidden mark'])
        test(`${name}: an inherited projection field, partial=${partial}, getter=${accessor}, wrapped=${wrapped}`, async (t) => {
          const { sys, received, defects } = setup(t)
          let reads = 0
          const b = mount(t, {
            ...sys,
            read(h) {
              const snapshot = sys.read(h)
              const current = partial ? { data: snapshot.data } : snapshot
              const parent = accessor
                ? {
                    ...current,
                    get data() {
                      reads++
                      return current.data
                    },
                  }
                : current
              return Object.create(parent)
            },
          })
          const data = b.state.value.data
          assert.equal(data.title, 'one')
          reads = 0
          const wrap =
            wrapped === 'hidden mark'
              ? {
                  getPrototypeOf: () => null,
                  getOwnPropertyDescriptor(target, key) {
                    if (typeof key === 'symbol') throw Error('no private mark')
                    return Reflect.getOwnPropertyDescriptor(target, key)
                  },
                }
              : {}
          await b.send({ type: 'SAVE', part: wrapped ? new Proxy(data, wrap) : data })
          assert.equal(reads, 0)
          if (accessor) {
            assert.deepEqual(received, [])
            assert.equal(defects.length, 1)
            assert.match(defects[0], /event\.part.*data.*getter/)
          } else {
            assert.deepEqual(defects, [])
            assert.equal(received[0].part.title, 'one')
          }
        })

  test(name + ': a wrapped state preserves inherited projection fields', async (t) => {
    const { sys, received, defects } = setup(t)
    const b = mount(t, { ...sys, read: (h) => Object.create(sys.read(h)) })
    await b.send({ type: 'SAVE', view: new Proxy(b.state.value, {}) })
    assert.deepEqual(defects, [])
    assert.equal(received[0].view.data.title, 'one')
  })

  for (const group of ['data', 'pending', 'armed'])
    for (const nested of ['mirror', 'wrapped mirror', 'forwarding facade'])
      for (const wrap of [false, true])
        test(`${name}: a projection of a ${nested} refuses its ${group} getter, outer wrapped=${wrap}`, async (t) => {
          const { sys, received, defects } = setup(t)
          let reads = 0
          const inner = mount(t, {
            ...sys,
            read(h) {
              const snapshot = sys.read(h)
              return {
                ...snapshot,
                get [group]() {
                  reads++
                  return group === 'data' ? snapshot.data : { uploads: { id: true } }
                },
              }
            },
          })
          const data = inner.state.value[group]
          const outer = mount(t, {
            ...sys,
            read: (h) => ({
              ...sys.read(h),
              [group]:
                nested === 'mirror'
                  ? data
                  : nested === 'wrapped mirror'
                    ? new Proxy(data, {})
                    : new Proxy(Object.create(Reflect.getPrototypeOf(data)), {
                        get: (_target, key) => Reflect.get(data, key),
                        ownKeys: () => Reflect.ownKeys(data),
                        getOwnPropertyDescriptor: (_target, key) => Reflect.getOwnPropertyDescriptor(data, key),
                      }),
            }),
          })
          const part = group === 'data' ? outer.state.value.data : outer.state.value[group].uploads
          reads = 0
          await outer.send({ type: 'SAVE', view: wrap ? new Proxy(part, {}) : part })
          assert.equal(reads, 0)
          assert.deepEqual(received, [])
          assert.equal(defects.length, 1)
          assert.match(defects[0], new RegExp('event\\.view.*' + group + '.*getter'))
        })

  test(name + ': deep watch follows inherited snapshot fields and their visibility', async (t) => {
    const { sys, defects } = setup(t)
    const b = mount(t, {
      ...sys,
      read(h) {
        const snapshot = sys.read(h)
        if (snapshot.data.title === 'one') return Object.create(snapshot)
        return Object.create(Object.defineProperty({ ...snapshot }, 'pending', { enumerable: false }))
      },
    })
    const seen = [],
      keys = []
    t.after(watch(b.state, (s) => seen.push(s.data.title), { deep: true, immediate: true, flush: 'sync' }))
    t.after(watchSyncEffect(() => void keys.push(Object.keys(b.state.value))))
    await b.send({ type: 'RENAME', title: 'two' })
    await b.send({ type: 'RENAME', title: 'three' })
    assert.deepEqual(defects, [])
    assert.equal(b.state.value.data.title, 'three')
    assert.deepEqual(seen, ['one', 'two', 'three'])
    assert.deepEqual(keys, [
      ['at', 'data', 'pending', 'armed'],
      ['at', 'data', 'armed'],
    ])
  })

  test(name + ': a virtual data field cannot silently become empty', async (t) => {
    const { sys, received, defects } = setup(t)
    const b = mount(t, {
      ...sys,
      read(h) {
        const { data, ...value } = sys.read(h)
        return new Proxy(value, { get: (target, k) => (k === 'data' ? data : Reflect.get(target, k)) })
      },
    })
    const part = b.state.value.data
    assert.equal(part.title, 'one')
    await b.send({ type: 'SAVE', part })
    assert.deepEqual(received, [])
    assert.match(defects[0], /event\.part.*data/)
  })

  test(name + ': capture does not switch an unrelated synchronous watcher to descriptor inspection', async (t) => {
    const { sys, h, received, defects } = setup(t)
    const b = mount(t, {
      ...sys,
      read(h) {
        const current = sys.read(h)
        return {
          ...current,
          get data() {
            return current.data
          },
        }
      },
    })
    const tick = ref(0)
    const keys = []
    t.after(
      watchSyncEffect(() => {
        const data = b.state.value.data
        void Object.isFrozen(data)
        keys.push([tick.value, ...Object.keys(data)])
      }),
    )
    const fromGetter = []
    t.after(
      watch(
        () => [tick.value, ...Object.keys(b.state.value.data)],
        (v) => fromGetter.push(v),
        { flush: 'sync' },
      ),
    )
    await sys.send(h, {
      type: 'SAVE',
      item: new Proxy(
        {},
        {
          ownKeys() {
            tick.value++
            return []
          },
        },
      ),
    })
    assert.deepEqual(defects, [])
    assert.equal(received.length, 1)
    assert.deepEqual(fromGetter, [[1, 'title', 'omitted']])
    assert.deepEqual(keys, [
      [0, 'title', 'omitted'],
      [1, 'title', 'omitted'],
    ])
  })

  for (const trap of ['after', 'getPrototypeOf', 'ownKeys', 'getOwnPropertyDescriptor'])
    test(name + ': synchronous watcher reads the same mirror normally at ' + trap, async (t) => {
      const { sys, received, defects } = setup(t)
      const b = mount(t, {
        ...sys,
        read: (h) =>
          new Proxy(
            { ...sys.read(h), data: { captured: true } },
            {
              get: (target, k) => (k === 'data' ? { normal: true } : Reflect.get(target, k)),
            },
          ),
      })
      const part = b.state.value.data
      const tick = ref(0)
      const seen = [],
        fromGetter = []
      const read = () => [tick.value, ...Object.keys(part)]
      t.after(watchSyncEffect(() => seen.push(read())))
      t.after(watch(read, (value) => fromGetter.push(value), { flush: 'sync', immediate: true }))
      const wrapper = new Proxy(
        part,
        trap === 'after'
          ? {}
          : {
              [trap](...args) {
                if (typeof args[1] !== 'symbol' && tick.value === 0) tick.value++
                return Reflect[trap](...args)
              },
            },
      )
      const trigger = new Proxy(
        {},
        {
          ownKeys() {
            if (trap === 'after') tick.value++
            return []
          },
        },
      )
      await b.send({ type: 'SAVE', wrapper, trigger })
      assert.deepEqual(defects, [])
      assert.deepEqual(received[0].wrapper, { captured: true })
      tick.value++
      assert.deepEqual(seen, [
        [0, 'normal'],
        [1, 'normal'],
        [2, 'normal'],
      ])
      assert.deepEqual(fromGetter, seen)
    })

  for (const first of ['view', 'part'])
    for (const group of ['pending', 'armed', 'raw', 'forwarded'])
      test(`${name}: a projected ${group} parent and child are read once, ${first} first`, async (t) => {
        const { sys, received, defects } = setup(t)
        let reads = 0
        const parent = (target, field) =>
          new Proxy(target, {
            getOwnPropertyDescriptor(t, key) {
              if (key === field) reads++
              return Reflect.getOwnPropertyDescriptor(t, key)
            },
          })
        const b = mount(t, {
          ...sys,
          read(h) {
            const current = sys.read(h)
            if (group === 'forwarded')
              return new Proxy(
                { ...current },
                {
                  getOwnPropertyDescriptor(target, key) {
                    const d = Reflect.getOwnPropertyDescriptor(target, key)
                    return key === 'pending' ? { ...d, value: parent({ uploads: { id: true } }, 'uploads') } : d
                  },
                  get(target, key) {
                    return key === 'pending' ? { uploads: { id: true } } : Reflect.get(target, key)
                  },
                },
              )
            return group === 'raw'
              ? parent({ ...current }, 'data')
              : { ...current, [group]: parent({ uploads: { id: true } }, 'uploads') }
          },
        })
        const view = group === 'raw' ? toRaw(b.state.value) : b.state.value
        const key = group === 'forwarded' ? 'pending' : group
        const part = group === 'raw' ? b.state.value.data : b.state.value[key].uploads
        reads = 0
        await b.send(first === 'view' ? { type: 'SAVE', view, part } : { type: 'SAVE', part, view })
        assert.deepEqual([reads, defects], [1, []])
        const got = received[0]
        assert.equal(group === 'raw' ? got.view.data : got.view[key].uploads, got.part)
      })

  for (const first of ['view', 'part'])
    for (const group of ['data', 'pending', 'armed'])
      test(`${name}: a wrapped ${group} child and its parent share fields and keys, ${first} first`, async (t) => {
        const { sys, received, defects } = setup(t)
        let reads = 0,
          lists = 0
        const child = new Proxy(
          { id: true },
          {
            ownKeys(target) {
              lists++
              return Reflect.ownKeys(target)
            },
            getOwnPropertyDescriptor(target, key) {
              if (key === 'id') reads++
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          },
        )
        const b = mount(t, {
          ...sys,
          read: (h) => ({ ...sys.read(h), [group]: group === 'data' ? child : { uploads: child } }),
        })
        const view = b.state.value
        const part = new Proxy(group === 'data' ? view.data : view[group].uploads, {})
        reads = lists = 0
        await b.send(first === 'view' ? { type: 'SAVE', view, part } : { type: 'SAVE', part, view })
        assert.deepEqual([reads, lists, defects], [1, 1, []])
        const got = received[0]
        assert.equal(got.part.id, true)
        assert.equal((group === 'data' ? got.view.data : got.view[group].uploads).id, true)
      })

  test(name + ': an inherited child and the parent share their prototype check', async (t) => {
    const { sys, defects } = setup(t)
    let reads = 0
    const b = mount(t, {
      ...sys,
      read: (h) =>
        new Proxy(Object.create(sys.read(h)), {
          getPrototypeOf(target) {
            reads++
            return Reflect.getPrototypeOf(target)
          },
        }),
    })
    const view = b.state.value
    reads = 0
    await b.send({ type: 'SAVE', data: view.data, armed: view.armed, view })
    assert.equal(reads, 1)
    assert.match(defects[0], /event\.view.*not plain/)
  })

  for (const first of ['direct', 'wrapped'])
    for (const group of ['data', 'pending', 'armed'])
      test(`${name}: projected ${group} alias read once, ${first} first`, async (t) => {
        const { sys, received, defects } = setup(t)
        let lists = 0,
          fields = 0
        const raw = new Proxy(
          { id: true },
          {
            ownKeys(target) {
              if (++lists === 2) throw Error('read twice')
              return Reflect.ownKeys(target)
            },
            getOwnPropertyDescriptor(target, key) {
              if (key === 'id') fields++
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          },
        )
        const b = mount(t, {
          ...sys,
          read: (h) => ({ ...sys.read(h), [group]: group === 'data' ? raw : { uploads: raw } }),
        })
        const view = b.state.value
        const part = (value) => (group === 'data' ? value.data : value[group].uploads)
        const direct = part(toRaw(view))
        const wrapped = new Proxy(part(view), {})
        lists = fields = 0
        await b.send(first === 'direct' ? { type: 'SAVE', direct, wrapped } : { type: 'SAVE', wrapped, direct })
        assert.deepEqual([lists, fields, received.length, defects], [1, 1, 1, []])
        assert.equal(received[0].direct.id, true)
        assert.equal(received[0].wrapped.id, true)
      })

  for (const first of ['direct', 'wrapped'])
    test(`${name}: a descriptor can expose another projected source, ${first} first`, async (t) => {
      const { sys, received, defects } = setup(t)
      let lists = 0
      const fields = []
      const leaf = { id: true }
      const mirror = mount(t, sys).state.value.data
      const target = Object.defineProperty({ child: leaf, mirror }, 'hidden', { value: 'secret' })
      const direct = new Proxy(target, {
        ownKeys() {
          lists++
          return ['missing', 'child', 'mirror', 'hidden']
        },
        getOwnPropertyDescriptor(t, key) {
          fields.push(key)
          return Reflect.getOwnPropertyDescriptor(t, key)
        },
      })
      const b = mount(t, {
        ...sys,
        read: (h) =>
          new Proxy(
            { ...sys.read(h), data: direct },
            {
              get: (target, key) => (key === 'data' ? { shown: true } : Reflect.get(target, key)),
            },
          ),
      })
      // The raw value omits one descriptor that the wrapper supplies.
      // Compacting the raw sample must not change the wrapper's own keys.
      const wrapped = new Proxy(b.state.value.data, {
        getOwnPropertyDescriptor(t, key) {
          const d = Reflect.getOwnPropertyDescriptor(t, key)
          if (key === 'mirror') return { ...d, value: d.value === mirror }
          return key === 'missing' && !d ? { configurable: true, enumerable: true, value: 42 } : d
        },
      })
      await b.send(first === 'direct' ? { type: 'SAVE', direct, wrapped } : { type: 'SAVE', wrapped, direct })
      assert.deepEqual(defects, [])
      assert.deepEqual([lists, fields], [1, ['missing', 'child', 'mirror', 'hidden']])
      const event = received[0]
      assert.equal(event.wrapped.mirror, true)
      assert.equal(event.direct.mirror.title, 'one')
      assert.equal(event.direct.child, event.wrapped.child)
      assert.equal(event.wrapped.hidden, 'secret')
      assert.deepEqual(Object.keys(event.direct), ['child', 'mirror'])
      assert.deepEqual(Object.keys(event.wrapped), ['missing', 'child', 'mirror'])
      assert.equal(event.wrapped.missing, 42)
    })

  test(name + ': resolving a first child can revisit its raw event before the first descent', async (t) => {
    const { sys, received, defects } = setup(t)
    const calls = []
    const target = { type: 'SAVE', via: null, after: { id: true } }
    const raw = new Proxy(target, {
      getPrototypeOf(t) {
        calls.push('prototype')
        return Reflect.getPrototypeOf(t)
      },
      ownKeys(t) {
        calls.push('keys')
        return Reflect.ownKeys(t)
      },
      getOwnPropertyDescriptor(t, k) {
        calls.push(k)
        return Reflect.getOwnPropertyDescriptor(t, k)
      },
    })
    const b = mount(t, {
      ...sys,
      read: (h) =>
        new Proxy(
          { ...sys.read(h), pending: raw },
          {
            get: (t, k) => (k === 'pending' ? { after: { id: true } } : Reflect.get(t, k)),
          },
        ),
    })
    target.via = b.state.value.pending.after
    calls.length = 0
    await b.send(raw)
    assert.deepEqual(defects, [])
    assert.deepEqual(calls, ['prototype', 'keys', 'type', 'via', 'after'])
    assert.equal(received[0].via, received[0].after)
  })

  for (const hide of [false, true])
    test(`${name}: an in-progress projected source is read once, hide self=${hide}`, async (t) => {
      const { sys, received, defects } = setup(t)
      const calls = []
      // The first field resolves to an owned value before the reader
      // needs a visited index. Its original descriptor is still observable.
      const before = mount(t, sys).state.value.data
      const target = { type: 'SAVE', before, self: undefined, after: 2 }
      const raw = new Proxy(target, {
        getPrototypeOf(t) {
          calls.push('prototype')
          return Reflect.getPrototypeOf(t)
        },
        ownKeys(t) {
          calls.push('keys')
          return Reflect.ownKeys(t)
        },
        getOwnPropertyDescriptor(t, key) {
          calls.push(key)
          return Reflect.getOwnPropertyDescriptor(t, key)
        },
      })
      const b = mount(t, { ...sys, read: (h) => ({ ...sys.read(h), data: raw }) })
      target.self = new Proxy(b.state.value.data, {
        getOwnPropertyDescriptor(t, key) {
          const d = Reflect.getOwnPropertyDescriptor(t, key)
          if (key === 'before') return { ...d, value: d.value === before }
          return hide && key === 'self' ? undefined : d
        },
      })
      calls.length = 0
      await b.send(raw)
      assert.deepEqual(calls, ['prototype', 'keys', 'type', 'before', 'self', ...(hide ? ['after'] : [])])
      if (hide) {
        assert.deepEqual(defects, [])
        assert.deepEqual(received[0].self, { type: 'SAVE', before: true, after: 2 })
        assert.equal(received[0].after, 2)
      } else {
        assert.deepEqual(received, [])
        assert.match(defects[0], /holds itself/)
      }
    })

  test(name + ': another installation and a nested send each observe the projected parent once', async (t) => {
    const { sys, defects, received } = setup(t, secondRuntime)
    let fields = 0
    const b = mount(t, {
      ...sys,
      read: (h) =>
        new Proxy(
          { ...sys.read(h) },
          {
            getOwnPropertyDescriptor(target, key) {
              const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
              if (key !== 'data') return descriptor
              return { ...descriptor, value: { serial: ++fields } }
            },
          },
        ),
    })
    const view = b.state.value
    let nested
    const item = new Proxy(view.data, {
      ownKeys(target) {
        const keys = Reflect.ownKeys(target)
        nested ??= b.send({ type: 'SAVE', item: new Proxy(view, {}) })
        return keys
      },
    })
    fields = 0
    await b.send({ type: 'SAVE', item })
    await nested
    await sys.send({ ref: 'doc' }, { type: 'SAVE', item: new Proxy(view, {}) })
    assert.deepEqual(defects, [])
    assert.equal(fields, 3)
    assert.equal(received[0].item.serial, 1)
    assert.equal(received[1].item.data.serial, 2)
    assert.equal(received[2].item.data.serial, 3)
  })

  for (const accessor of [false, true])
    test(
      name + ': a wrapped projection returned from a handler inspects its parent once, accessor ' + accessor,
      async (t) => {
        const { sys, defects } = setup(t)
        const reads = []
        const b = mount(t, {
          ...sys,
          read(h) {
            const current = sys.read(h)
            return new Proxy(
              { ...current },
              {
                get(target, key) {
                  reads.push('get ' + key)
                  return Reflect.get(target, key)
                },
                getOwnPropertyDescriptor(target, key) {
                  reads.push('describe ' + key)
                  return accessor && key === 'data'
                    ? { configurable: true, get: () => reads.push('getter') }
                    : Reflect.getOwnPropertyDescriptor(target, key)
                },
              },
            )
          },
        })
        const item = new Proxy(b.state.value.data, {})
        const reader = sys.start('reader', state()({ data: {}, answers: { SHOW: () => item } }))
        reads.length = 0
        const reply = await sys.ask(reader, 'SHOW')
        assert.deepEqual(reads, ['describe data'])
        assert.equal(reply.ok, !accessor)
        if (accessor) assert.match(defects[0], /answer.*data.*getter/)
        else assert.equal(reply.value.title, 'one')
      },
    )

  for (const wrapped of [false, true])
    test(name + ': an answer using a projected change reads its parent once, wrapped=' + wrapped, async (t) => {
      const { sys } = setup(t)
      let reads = 0
      const b = mount(t, {
        ...sys,
        read: (h) =>
          new Proxy(
            { ...sys.read(h), data: { data: { n: 1 } } },
            {
              get(target, key) {
                if (key === 'data') reads++
                return Reflect.get(target, key)
              },
              getOwnPropertyDescriptor(target, key) {
                const d = Reflect.getOwnPropertyDescriptor(target, key)
                return key === 'data' && ++reads > 1 ? { ...d, value: { data: { n: 99 } } } : d
              },
            },
          ),
      })
      const item = b.state.value.data
      const next = wrapped ? new Proxy(item, {}) : item
      const reader = sys.start('reader', state()({ data: { n: 0 }, answers: { A: () => answered('ok', next) } }))
      reads = 0
      assert.deepEqual(await sys.ask(reader, 'A'), { ok: true, value: 'ok' })
      assert.deepEqual([reads, sys.read(reader).data.n], [1, 1])
    })

  for (const path of ['state first', 'child first', 'answer', 'nested answer', 'prepared'])
    test(name + ': a projected parent is observed once across aliases / ' + path, async (t) => {
      const { sys, received } = setup(t)
      let reads = 0
      const b = mount(t, {
        ...sys,
        read: (h) =>
          new Proxy(
            { ...sys.read(h) },
            {
              getOwnPropertyDescriptor(target, key) {
                const d = Reflect.getOwnPropertyDescriptor(target, key)
                return key === 'data' ? { ...d, value: { data: { n: ++reads } } } : d
              },
            },
          ),
      })
      const view = b.state.value
      const part = view.data
      const reader = sys.start(
        'reader',
        state()({
          data: { n: 0 },
          answers: (a) => ({
            answer: () => answered(part, part),
            'nested answer': () => answered({ part }, part),
            prepared: a({ prepare: () => prepared(part, part), work: (x) => x }),
          }),
        }),
      )
      reads = 0
      if (path.endsWith('first')) {
        await b.send(path === 'state first' ? { type: 'SAVE', view, part } : { type: 'SAVE', part, view })
        assert.equal(received[0].view.data, received[0].part)
        assert.equal(received[0].part.data.n, 1)
      } else {
        const reply = await sys.ask(reader, path)
        const item = path === 'nested answer' ? reply.value.part : reply.value
        assert.deepEqual([item.data.n, sys.read(reader).data.n], [1, 1])
      }
      assert.equal(reads, 1)
    })

  test(name + ': root key watchers follow projection visibility without rerunning on value changes', async (t) => {
    const { sys } = setup(t)
    const b = mount(t, {
      ...sys,
      read(h) {
        const value = sys.read(h)
        return Object.defineProperty({ ...value }, 'pending', { enumerable: value.data.title === 'one' })
      },
    })
    const keys = []
    t.after(watchSyncEffect(() => void keys.push(Object.keys(b.state.value))))
    await b.send({ type: 'RENAME', title: 'two' })
    assert.deepEqual(keys.at(-1), Object.keys(b.state.value))
    assert.equal(keys.at(-1).includes('pending'), false)
    await b.send({ type: 'RENAME', title: 'three' })
    assert.equal(keys.length, 2)
  })

  test(name + ': equal displayed values cannot hide a new projection accessor', async (t) => {
    const { sys, h, received, defects } = setup(t)
    const same = sys.read(h)
    const b = mount(t, {
      ...sys,
      read: (handle) =>
        sys.read(handle).data.title === 'one'
          ? same
          : {
              ...same,
              get at() {
                return same.at
              },
            },
    })
    const item = new Proxy(b.state.value, {})
    await b.send({ type: 'RENAME', title: 'two' })
    await b.send({ type: 'SAVE', item })
    assert.deepEqual(received, [])
    assert.equal(defects.length, 1)
    assert.match(defects[0], /event\.item\.at.*getter/)
  })

  test(name + ': a wrapped projection preserves hidden fields and reads descriptors only', async (t) => {
    const { sys, received, defects } = setup(t)
    const data = Object.defineProperty({ title: 'one' }, 'hidden', { value: 'two' })
    const fields = []
    const projection = new Proxy(data, {
      getOwnPropertyDescriptor(target, key) {
        fields.push(key)
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      get() {
        throw Error('read a field')
      },
    })
    const b = mount(t, { ...sys, read: (h) => ({ ...sys.read(h), data: projection }) })
    await b.send({ type: 'SAVE', item: new Proxy(b.state.value.data, {}) })
    assert.deepEqual(defects, [])
    assert.deepEqual(fields, ['title', 'hidden'])
    assert.deepEqual(Object.keys(received[0].item), ['title'])
    assert.equal(received[0].item.hidden, 'two')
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
