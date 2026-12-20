import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { History, deliveryKey, deliveryToken } from '../../contract/ownership.ts'
import { createApp, customRef, effect, effectScope, reactive, ref, stop, watch, watchSyncEffect } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { state } from '../../package/index.ts'

// A lazy facade. Its own prototype already matches the data view.
// Even private symbols go through the same descriptor trap, unmodified.
function wrap(view, style) {
  const handler = {
    get: (_, key) => Reflect.get(view, key),
    has: (_, key) => key in view,
    ownKeys: () => Reflect.ownKeys(view),
    getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(view, key),
  }
  if (style === 'forwards prototype') handler.getPrototypeOf = () => Reflect.getPrototypeOf(view)
  return new Proxy({}, handler)
}

function setup(t, kernel, path, response) {
  const defects = []
  const make = () => runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  const source = make()
  const target = make()
  const scope = effectScope(true)
  t.after(() => {
    scope.stop()
    source.close()
    target.close()
  })
  const mount = (s) => {
    const app = createApp({})
    const { provide, useState } = vueBinding()
    provide(app, s)
    return scope.run(() => app.runWithContext(() => useState('doc')))
  }
  const h = source.start('doc', state()({ data: { n: 0 }, on: { MOVE: () => ({ data: { n: 1 } }) } }))
  const events = []
  const to = target.start(
    'doc',
    state()({
      data: { n: 0 },
      on: {
        SAVE: (e) => {
          events.push(e)
          return response
        },
      },
    }),
  )
  const dest = mount(target)
  const project = (fn) => mount({ ...source, read: (t) => fn(source.read(t)) }).state.value.data
  const save = (event) => (path === 'bound' ? dest.send(event) : target.send(to, event))
  return { source, h, events, defects, save, project }
}

for (const [name, kernel] of Object.entries({ core, reference }))
  test(name + ' / only a forwarding provider needs a persistent routing key', async (t) => {
    const source = runtime(kernel)({ clock: manualClock() })
    const scope = effectScope()
    t.after(() => {
      scope.stop()
      source.close()
    })
    const h = source.start('doc', state()({ data: { n: 0 }, on: { SAVE: (e) => ({ data: { n: e.n } }) } }))
    const mount = (provider) => {
      const { provide, useState } = vueBinding()
      const app = createApp({})
      provide(app, provider)
      return scope.run(() => app.runWithContext(() => useState('doc')))
    }
    const direct = mount(source)
    const queue = []
    const decorated = mount({
      ...source,
      send(to, event) {
        queue.push([{ ...to }, event])
        return Promise.resolve()
      },
    })
    const { targets } = globalThis[Symbol.for('@apackdev/state/vue/binding/1')]
    const record = t.mock.method(targets, 'set')
    await direct.send({ type: 'SAVE', n: 1 })
    assert.equal(source.read(h).data.n, 1)
    assert.equal(record.mock.callCount(), 0)
    await decorated.send({ type: 'SAVE', n: 2 })
    assert.equal(record.mock.callCount(), 1)
    assert.equal(source.read(h).data.n, 1)
    await source.send(...queue[0])
    assert.equal(source.read(h).data.n, 2)
  })

for (const [name, kernel] of Object.entries({ core, reference }))
  test(name + ' / a trap stopping its own reader cannot make the next bound send reactive', async (t) => {
    const { save, events, defects } = setup(t, kernel, 'bound')
    // Vue 3.5 exposes the active subscriber on the same link the binding
    // uses to distinguish a nested watcher from the capture itself.
    const subscriber = customRef((track) => ({ get: () => track().sub, set() {} }))
    const payload = (read) =>
      new Proxy(
        {},
        {
          ownKeys() {
            read()
            return []
          },
        },
      )
    await save({ type: 'SAVE', value: payload(() => subscriber.value.stop()) })
    const source = ref(0)
    const next = payload(() => source.value)
    const sends = []
    t.after(watchSyncEffect(() => sends.push(save({ type: 'SAVE', value: next }))))
    source.value++
    await Promise.all(sends)
    assert.deepEqual(defects, [])
    assert.equal(events.length, 2)
  })

// holds: package.binding-per-field
for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['bound', 'direct'])
    for (const style of ['default prototype', 'forwards prototype']) {
      const label = [name, path, style].join(' / ')
      for (const first of ['alias', 'data'])
        test(label + ' / ordinary projected identity, first ' + first, async (t) => {
          const { events, defects, save, project } = setup(t, kernel, path)
          const data = project((v) => ({ ...v, data: { n: 1 } }))
          const alias = wrap(data, style)
          await save(first === 'alias' ? { type: 'SAVE', alias, data } : { type: 'SAVE', data, alias })
          assert.deepEqual(defects, [])
          assert.equal(events[0].alias, events[0].data)
        })
      test(label + ' / both aliases use one revision', async (t) => {
        const { source, h, events, defects, save, project } = setup(t, kernel, path)
        const data = project((v) => v)
        const alias = wrap(data, style)
        const trigger = new Proxy(
          {},
          {
            ownKeys() {
              void source.send(h, { type: 'MOVE' })
              return []
            },
          },
        )
        await save({ type: 'SAVE', data, trigger, alias })
        assert.deepEqual(defects, [])
        assert.equal(data.n, 1)
        assert.equal(events[0].data.n, 0)
        assert.equal(events[0].alias, events[0].data)
      })
      test(label + ' / no projected getter during capture', async (t) => {
        const { events, defects, save, project } = setup(t, kernel, path)
        let reads = 0
        const data = project((v) => ({
          ...v,
          get data() {
            reads++
            return v.data
          },
        }))
        const alias = wrap(data, style)
        reads = 0
        await save({ type: 'SAVE', alias })
        assert.equal(reads, 0)
        assert.equal(events.length, 0)
        assert.match(defects[0], /getter/)
      })
      for (const sender of ['callback', 'source'])
        test(label + ' / a nested watch ' + sender + ' cannot read through a getter', async (t) => {
          const { save, events, defects, project } = setup(t, kernel, path)
          let reads = 0,
            sent
          const data = project((v) => ({
            ...v,
            get data() {
              reads++
              return v.data
            },
          }))
          const alias = wrap(data, style)
          const tick = ref(0)
          const send = () => {
            sent = save({ type: 'SAVE', alias })
          }
          t.after(
            sender === 'callback'
              ? watch(tick, send, { flush: 'sync' })
              : watch(
                  () => {
                    if (tick.value) send()
                    return tick.value
                  },
                  () => {},
                  { flush: 'sync' },
                ),
          )
          reads = 0
          t.after(
            watchSyncEffect(() => {
              tick.value = 1
            }),
          )
          await sent
          assert.equal(reads, 0)
          assert.equal(events.length, 0)
          assert.match(defects[0], /getter/)
        })

      test(label + ' / related projected descriptors inspected once', async (t) => {
        const { events, defects, save, project } = setup(t, kernel, path)
        let reads = 0
        const item = new Proxy(
          { n: 0 },
          {
            getOwnPropertyDescriptor(t, k) {
              if (k === 'n' && ++reads > 1) throw Error('read twice')
              return Reflect.getOwnPropertyDescriptor(t, k)
            },
          },
        )
        const data = project((v) => ({ ...v, data: item }))
        const alias = wrap(data, style)
        reads = 0
        await save({ type: 'SAVE', data, alias })
        assert.deepEqual(defects, [])
        assert.equal(reads, 1)
        assert.equal(events[0].alias, events[0].data)
      })
    }

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: step.named-run
  for (const via of ['local', 'other kernel', 'definition', 'composition'])
    for (const mode of ['original', 'replacement', 'different address', 'different system']) {
      test(name + ' queued Vue handle via state, ' + via + ' / ' + mode, async (t) => {
        const sys = runtime(kernel)({ clock: manualClock() })
        const other = runtime(kernel)({ clock: manualClock() })
        const counter = state()({ data: { n: 0 }, on: { GO: () => ({ data: { n: 1 } }) } })
        const target = sys.start('target', counter)
        const empty = sys.start('empty', counter)
        const elsewhere = other.start('target', counter)
        const store =
          via !== 'other kernel' ? sys : runtime(kernel === core ? reference : core)({ clock: manualClock() })
        if (store !== sys) t.after(() => store.close())
        const app = createApp({})
        const scope = effectScope()
        t.after(() => {
          scope.stop()
          sys.close()
          other.close()
        })
        const { provide, useState } = vueBinding()
        provide(app, {
          ...sys,
          async send(to, event) {
            const data = { to: null, event: null }
            const inner = state()({
              data,
              on: {
                STORE: () => ({
                  data(d) {
                    d.to = to
                    d.event = event
                  },
                }),
              },
            })
            const STORE =
              via === 'composition' ? (e, s) => inner.on.STORE(e, s) : ({ to, event }) => ({ data: { to, event } })
            const queue = store.start(
              'queue',
              via === 'definition' ? state()({ data: { to, event } }) : state()({ data, on: { STORE } }),
            )
            if (via !== 'definition')
              await store.send(queue, via === 'composition' ? { type: 'STORE' } : { type: 'STORE', to, event })
            const queued = store.read(queue).data
            if (mode === 'replacement') {
              await sys.stop(target)
              sys.start('target', counter)
            }
            if (mode === 'different address') return sys.send({ ...queued.to, ref: 'empty' }, queued.event)
            if (mode === 'different system') return other.send(queued.to, queued.event)
            return sys.send(queued.to, queued.event)
          },
        })
        const bound = scope.run(() => app.runWithContext(() => useState('target')))
        const sent = bound.send({ type: 'GO' })
        if (mode.startsWith('different')) await assert.rejects(sent, /original system and address/)
        else await sent
        assert.equal(sys.read(target).data.n, mode === 'original' ? 1 : 0)
        assert.equal(sys.read(empty).data.n, 0)
        assert.equal(other.read(elsewhere).data.n, 0)
      })
    }
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['bound', 'direct']) {
    for (const sender of ['handler', 'watcher'])
      test(
        name + ' ' + path + ' / watchers see the live projection during facade enumeration in a ' + sender,
        async (t) => {
          const { events, defects, save, project } = setup(t, kernel, path)
          const data = project(
            (v) =>
              new Proxy(
                { ...v, data: { display: 1 } },
                {
                  get(t, k) {
                    return k === 'data' ? { live: 2 } : Reflect.get(t, k)
                  },
                },
              ),
          )
          const tick = ref(0),
            seen = [],
            getters = []
          const read = () => [tick.value, ...Object.keys(data)]
          t.after(watchSyncEffect(() => seen.push(read())))
          t.after(watch(read, (v) => getters.push(v), { immediate: true, flush: 'sync' }))
          let hits = 0
          const alias = new Proxy(
            {},
            {
              ownKeys() {
                tick.value = 1
                return Reflect.ownKeys(data)
              },
              getOwnPropertyDescriptor(t, k) {
                if (typeof k === 'symbol') hits++
                return Reflect.getOwnPropertyDescriptor(data, k)
              },
            },
          )
          const sends = []
          const send = () => {
            sends.push(save({ type: 'SAVE', alias, data }))
          }
          if (sender === 'watcher') t.after(watchSyncEffect(send))
          else send()
          await Promise.all(sends)
          tick.value++
          assert.deepEqual(seen, [
            [0, 'live'],
            [1, 'live'],
            [2, 'live'],
          ])
          assert.deepEqual(getters, seen)
          assert.deepEqual(defects, [])
          assert.equal(hits, 1)
          assert.deepEqual(events[0].alias, { display: 1 })
          assert.equal(events[0].alias, events[0].data)
        },
      )
  }

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['bound', 'direct'])
    for (const hidden of [false, true])
      test(name + ' ' + path + ' / changing a field breaks forwarding, hidden marker=' + hidden, async (t) => {
        const { events, save, project, defects } = setup(t, kernel, path)
        const data = project((v) => v)
        let probes = 0
        const alias = new Proxy(
          {},
          {
            ownKeys: () => Reflect.ownKeys(data),
            getOwnPropertyDescriptor(_target, key) {
              if (typeof key === 'symbol') {
                if (++probes > 1) throw Error('duplicate marker lookup')
                if (hidden) return undefined
              }
              const descriptor = Reflect.getOwnPropertyDescriptor(data, key)
              return key === 'n' ? { ...descriptor, value: 42 } : descriptor
            },
          },
        )
        await save({ type: 'SAVE', alias, data })
        assert.equal(probes, 1)
        assert.deepEqual(defects, [])
        assert.deepEqual(events[0].alias, { n: 42 })
        assert.deepEqual(events[0].data, { n: 0 })
      })

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['bound', 'direct'])
    for (const mode of ['other mirror first', 'enumerable keys', 'same mirror twice'])
      test([name, path, mode].join(' / ') + ' inside a facade', async (t) => {
        const { events, defects, save, project } = setup(t, kernel, path)
        let reads = 0,
          keys = 0,
          markers = 0
        const row = new Proxy(
          { n: 1 },
          {
            ownKeys(target) {
              keys++
              return Reflect.ownKeys(target)
            },
            getOwnPropertyDescriptor(target, key) {
              if (key === 'n') reads++
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          },
        )
        const data = project((v) => ({ ...v, data: row }))
        const other = project((v) => v)
        const alias = new Proxy(
          {},
          {
            ownKeys() {
              if (mode === 'other mirror first') Reflect.ownKeys(other)
              if (mode === 'same mirror twice') Reflect.ownKeys(data)
              return mode === 'enumerable keys' ? Object.keys(data) : Reflect.ownKeys(data)
            },
            getOwnPropertyDescriptor(_, key) {
              if (typeof key === 'symbol') markers++
              return Reflect.getOwnPropertyDescriptor(data, key)
            },
          },
        )
        reads = keys = 0
        await save({ type: 'SAVE', data, alias })
        assert.deepEqual([keys, reads, markers, defects], [1, 1, 1, []])
        assert.equal(events[0].data, events[0].alias)
      })

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const path of ['bound', 'direct'])
    test(name + ' ' + path + ' / inspection subscribes to no application state', async (t) => {
      const { save, events, source, h } = setup(t, kernel, path)
      const tracked = []
      const sends = []
      t.after(
        watchSyncEffect(
          () => {
            sends.push(save({ type: 'SAVE', item: { n: 1 } }))
          },
          { onTrack: (e) => tracked.push(e.key) },
        ),
      )
      await Promise.all(sends)
      await source.send(h, { type: 'MOVE' })
      assert.equal(events.length, 1)
      // A direct input is reactive. Vue's debug hook sees only the
      // non-triggering subscriber probe, never a view or a field.
      assert.deepEqual(tracked, path === 'direct' && process.env.NODE_ENV !== 'production' ? [undefined] : [])
    })

test('the latest routing key keeps no earlier copies alive across captures', async () => {
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  const histories = [new History(core), new History(reference)]
  let current = deliveryKey()
  const token = new WeakRef(deliveryToken(current))
  const copies = []
  for (let i = 0; i < 40; i++) {
    copies.push(new WeakRef(current))
    current = histories[i % 2].take(current)
  }
  for (let i = 0; i < 6; i++) {
    await turn()
    gc()
  }
  assert.equal(deliveryToken(current), token.deref())
  assert.equal(copies.filter((ref) => ref.deref()).length, 0)
  assert.equal(histories[1].take(current), current)
})

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const kind of ['source', 'effect', 'watchSyncEffect'])
    test(name + ' / a bound send in a ' + kind + ' ignores later handler result edits', async (t) => {
      const response = reactive({})
      const { events, save, defects } = setup(t, kernel, 'bound', response)
      const tracked = []
      const promises = []
      const run = () => {
        promises.push(save({ type: 'SAVE' }))
      }
      const options = { onTrack: (e) => tracked.push(e.key) }
      if (kind === 'effect') {
        const runner = effect(run, options)
        t.after(() => stop(runner))
      } else if (kind === 'source') t.after(watch(run, () => {}, { ...options, flush: 'sync' }))
      else t.after(watchSyncEffect(run, options))
      await Promise.all(promises)
      response.data = { n: 42 }
      await Promise.all(promises)
      assert.deepEqual([events.length, tracked, defects], [1, [], []])
    })
