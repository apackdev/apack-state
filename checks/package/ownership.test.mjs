import { test } from 'node:test'
import { watch, watchSyncEffect, ref } from 'vue'
import { define, defined } from '../../contract/index.ts'
import assert from 'node:assert/strict'
import { state, system } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
import { reference } from '../../reference/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { createApp, effectScope } from 'vue'
for (const [kernel, make] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  // holds: data.owned
  test(kernel + ' source identity across separate handovers', async () => {
    for (const pair of ['DD', 'BB', 'DB', 'BD'])
      for (const mode of ['same', 'readback', 'distinct', 'cloned', 'discarded', 'refused', 'unseen', 'elsewhere']) {
        const defects = []
        const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
        const source = { id: '1', child: { v: 0 } }
        const h = sys.start(
          's',
          state()({
            data: { items: [] },
            on: {
              INSPECT: () => {},
              ADD: ({ x }, { data }) => ({ data: { items: [...data.items, x] } }),
              REMOVE: ({ x }, { data }) => ({ data: { items: data.items.filter((y) => y !== x) } }),
            },
          }),
        )
        const scope = effectScope(),
          app = createApp({}),
          { provide, useState } = vueBinding()
        provide(app, sys)
        const bound = scope.run(() => app.runWithContext(() => useState('s')))
        const send = { D: (e) => sys.send(h, e), B: (e) => bound.send(e) }
        const items = () => sys.read(h).data.items
        const payload = (x) => (mode === 'cloned' ? structuredClone(x) : x)
        await send[pair[0]]({ type: 'ADD', x: payload(source) })
        assert.equal(items().length, 1)
        const stored = items()[0]
        assert.notEqual(stored, source)
        assert.ok(Object.isFrozen(stored.child))
        if (['discarded', 'refused', 'unseen', 'elsewhere'].includes(mode)) {
          source.child.v = 1
          if (mode === 'discarded') await send.D({ type: 'INSPECT', x: source })
          if (mode === 'refused') await send.B({ type: 'INSPECT', x: source, later: new Map() })
          if (mode === 'elsewhere') {
            const other = make({ clock: manualClock() })
            await other.send(other.start('s', state()({ on: { INSPECT: () => {} } })), { type: 'INSPECT', x: source })
            other.close()
          }
          source.child.v = 0
        }
        const argument =
          mode === 'readback'
            ? pair[1] === 'B'
              ? bound.state.value.data.items[0]
              : items()[0]
            : mode === 'distinct'
              ? structuredClone(source)
              : source
        await send[pair[1]]({ type: 'REMOVE', x: payload(argument) })
        const n = items().length
        assert.equal(n, Number(['cloned', 'distinct', 'discarded'].includes(mode)), pair + mode)
        assert.equal(defects.length, Number(mode === 'refused'), mode)
        scope.stop()
        sys.close()
      }
  })
  test(kernel + ' form capture leaves editable values, dependencies and stable defaults intact', async (t) => {
    const x = { left: { n: 1 }, right: { n: 2 } }
    const sys = make({ clock: manualClock() })
    const h = sys.start(
      's',
      state()({
        data: { x, form: null },
        on: {
          RESET: () => ({ data: { x } }),
          SET: (e) => ({ data: { x: e.x } }),
          SAVE: (e) => ({ data: { form: e.form } }),
        },
      }),
    )
    const scope = effectScope(),
      app = createApp({}),
      { provide, useState } = vueBinding()
    provide(app, sys)
    const bound = scope.run(() => app.runWithContext(() => useState('s')))
    const read = () => sys.read(h).data
    t.after(() => {
      scope.stop()
      sys.close()
    })
    const before = read().x
    let calls = 0
    t.after(
      watch(
        () => bound.state.value.data.x,
        () => calls++,
        { flush: 'sync' },
      ),
    )
    for (let i = 0; i < 5; i++) await sys.send(h, { type: 'RESET' })
    await bound.send({ type: 'SET', x })
    assert.equal(calls, 0)
    assert.equal(read().x, before)
    x.left.n = 3
    await sys.send(h, { type: 'RESET' })
    assert.equal(calls, 1)
    assert.equal(read().x.right, before.right)
    assert.notEqual(read().x.left, before.left)
    assert.equal(before.left.n, 1)
    const form = ref({ name: 'b', tags: ['x'] })
    form.value.tags.push('y')
    const tick = ref(0)
    let runs = 0
    const stop = watchSyncEffect(() => {
      runs++
      bound.send({ type: 'SAVE', form: form.value })
      void tick.value
    })
    t.after(stop)
    const saved = read().form
    assert.ok(Object.isFrozen(saved.tags))
    form.value.tags.push('z')
    assert.deepEqual(saved.tags, ['x', 'y'])
    assert.equal(runs, 1)
    tick.value++
    assert.equal(runs, 2)
    await sys.send(h, { type: 'SAVE', form: form.value })
    assert.deepEqual(read().form.tags, ['x', 'y', 'z'])
  })
}
test('define detaches plain data under declaration aliases without reading a source twice', () => {
  let keys = 0
  const { proxy, revoke } = Proxy.revocable(
    { v: 1 },
    {
      ownKeys(x) {
        keys++
        return Reflect.ownKeys(x)
      },
    },
  )
  const data = { entry: proxy }
  const raw = { data, states: { nested: { data: { other: proxy } } }, alias: data }
  const def = define(raw)
  assert.ok(defined(def))
  assert.equal(keys, 1)
  assert.equal(def.data.entry, def.states.nested.data.other)
  assert.notEqual(def.data, data)
  assert.ok(Object.isFrozen(def.data.entry))
  data.entry.v = 3
  revoke()
  assert.equal(def.data.entry.v, 1)
  assert.equal(def.alias.entry.v, 1)
})
for (const [name, make] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  test(name + ' mirror resolution shares the capture pass, including through a forwarding decorator', async (t) => {
    const defects = [],
      events = []
    const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d) })
    const h = sys.start(
      'counter',
      state()({
        data: { n: 0 },
        on: {
          ADD: (e, { data }) => {
            events.push(e)
            return { data: { n: data.n + 1 } }
          },
        },
      }),
    )
    const app = createApp({}),
      scope = effectScope(),
      { provide, useState } = vueBinding()
    provide(app, { ...sys, send: (to, e) => sys.send({ ...to }, e) })
    const b = scope.run(() => app.runWithContext(() => useState(h)))
    t.after(() => {
      scope.stop()
      sys.close()
    })
    let nested
    const order = []
    const value = new Proxy(
      { v: 2 },
      {
        getPrototypeOf(o) {
          order.push('proto')
          nested = sys.send(h, { type: 'ADD', id: 2 })
          return Reflect.getPrototypeOf(o)
        },
        ownKeys(o) {
          order.push('keys')
          return Reflect.ownKeys(o)
        },
        getOwnPropertyDescriptor(o, k) {
          order.push(String(k))
          return Reflect.getOwnPropertyDescriptor(o, k)
        },
        get() {
          throw new Error('unexpected lookup')
        },
      },
    )
    const initial = sys.read(h)
    await b.send({ type: 'ADD', id: 1, value, other: value, snapshot: b.state.value })
    await nested
    assert.deepEqual(order, ['proto', 'keys', 'v'])
    assert.deepEqual(
      events.map((e) => e.id),
      [1, 2],
    )
    assert.equal(events[0].value, events[0].other)
    assert.equal(events[0].snapshot, initial)
    assert.deepEqual(defects, [])
  })
  test(name + ' first refusal wins even if a proxy would allow a retry', async (t) => {
    const defects = []
    const sys = make({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    const h = sys.start('s', state()({ data: { n: 0 }, on: { SAVE: () => ({ data: { n: 1 } }) } }))
    const app = createApp({}),
      scope = effectScope(),
      { provide, useState } = vueBinding()
    provide(app, sys)
    const b = scope.run(() => app.runWithContext(() => useState(h)))
    t.after(() => {
      scope.stop()
      sys.close()
    })
    let calls = 0
    const fail = new Proxy(
      { x: 1 },
      {
        ownKeys(o) {
          if (++calls === 1) throw new Error('first')
          return Reflect.ownKeys(o)
        },
      },
    )
    const during = ref(0),
      after = ref(0)
    let runs = 0
    const bad = new Proxy(fail, {
      getPrototypeOf(o) {
        void during.value
        return Reflect.getPrototypeOf(o)
      },
    })
    const stop = watchSyncEffect(() => {
      runs++
      b.send({ type: 'SAVE', bad })
      void after.value
    })
    t.after(stop)
    during.value++
    assert.equal(runs, 1)
    assert.equal(calls, 1)
    assert.equal(sys.read(h).data.n, 0)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /event\.bad.*first/)
    after.value++
    assert.equal(runs, 2)
    assert.equal(sys.read(h).data.n, 1)
  })
}
