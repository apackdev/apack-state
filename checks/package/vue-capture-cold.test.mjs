// Run the plain bindings first, before any projected reader has been installed.
// The two systems publish independently, including inside one another's proxy traps.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'

function setup(t, kernel, sender, projected) {
  const defects = []
  const make = () => runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  const source = make(),
    destination = make()
  const scope = effectScope()
  t.after(() => {
    scope.stop()
    source.close()
    destination.close()
  })
  const mount = (sys) => {
    const app = createApp({})
    const { provide, useState } = vueBinding()
    provide(app, sys)
    return scope.run(() => app.runWithContext(() => useState('doc')))
  }
  const h = source.start(
    'doc',
    state()({
      data: { title: 'one' },
      initial: 'a',
      states: { a: { data: { extra: 1 } }, b: {} },
      on: { CHANGE: () => ({ at: 'b', data: { title: 'two' } }) },
    }),
  )
  let received
  const to = destination.start('doc', state()({ on: { SAVE: (e) => void (received = e) } }))
  const from = mount(projected ? { ...source, read: (handle) => source.read(handle) } : source)
  const bound = mount(destination)
  const data = from.state.value.data
  const move = () => void source.send(h, { type: 'CHANGE' })
  const send = async (event) => {
    await (sender === 'bound' ? bound.send(event) : destination.send(to, event))
    assert.deepEqual(defects, [])
    assert.equal(data.title, 'two')
    return received
  }
  return { source, data, move, send }
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const sender of ['direct', 'bound'])
    test(`${name}: ${sender} capture recognizes a wrapper before any projected reader exists`, async (t) => {
      const { data, move, send } = setup(t, kernel, sender, false)
      const trigger = new Proxy(
        {},
        {
          ownKeys() {
            move()
            return []
          },
        },
      )
      const event = await send({ type: 'SAVE', data, trigger, alias: new Proxy(data, {}) })
      assert.equal(event.data.title, 'one')
      assert.equal(event.alias, event.data)
    })

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const sender of ['direct', 'bound']) {
    for (const trap of ['ownKeys', 'getOwnPropertyDescriptor'])
      test(`${name}: subscriber sees current fields during a ${sender} capture's ${trap}`, async (t) => {
        const { source, data, move, send } = setup(t, kernel, sender, true)
        const seen = []
        source.subscribe(() =>
          seen.push([Object.keys(data), Object.getOwnPropertyDescriptor(data, 'title')?.value, data.title]),
        )
        let moved = false
        const alias = new Proxy(data, {
          [trap](...args) {
            if (!moved && typeof args[1] !== 'symbol') {
              moved = true
              move()
            }
            return Reflect[trap](...args)
          },
        })
        const event = await send({ type: 'SAVE', data, alias })
        assert.deepEqual(seen, [[['title'], 'two', 'two']])
        assert.deepEqual(event.data, { title: 'one', extra: 1 })
        assert.equal(event.alias, event.data)
      })

    for (const nested of ['subscriber', 'capture'])
      test(`${name}: enumerating a mirror in a nested ${nested} does not mark an unrelated ${sender} input as a wrapper`, async (t) => {
        const { source, data, move, send } = setup(t, kernel, sender, true)
        if (nested === 'subscriber') source.subscribe(() => Object.keys(data))
        let inner
        const reads = []
        const input = new Proxy(
          {},
          {
            ownKeys() {
              move()
              if (nested === 'capture') inner = send({ type: 'SAVE', via: new Proxy(data, {}) })
              return []
            },
            getOwnPropertyDescriptor(target, key) {
              reads.push(key)
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          },
        )
        await send({ type: 'SAVE', input })
        await inner
        assert.deepEqual(reads, [])
      })
  }
