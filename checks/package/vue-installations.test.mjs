import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effect, effectScope, inject } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
// Each installation has its own binding subscription, even when it uses the same Vue and runtime.
import { vueBinding } from '../../package/vue.ts'
import { vueBinding as second } from '../../package/vue.ts?second'
import { vueBinding as third } from '../../package/vue.ts?third'

function mount(binding, source) {
  const app = createApp({})
  const { provide, useState } = binding()
  provide(app, source)
  return app.runWithContext(() => useState('counter'))
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': a separately installed v1 reader can deliver through the provided binding', async (t) => {
    const sys = runtime(kernel)({ clock: manualClock() })
    const scope = effectScope()
    t.after(() => {
      scope.stop()
      sys.close()
    })
    sys.start('counter', state()({ data: { n: 0 }, on: { INC: () => ({ data: { n: 1 } }) } }))
    const app = createApp({})
    vueBinding().provide(app, sys)
    const counter = app.runWithContext(() => {
      // A v1 reader discovers the run owner by the injected binding, before forwarding its send.
      const binding = inject(Symbol.for('@apackdev/state/vue/system'))
      const { runOps } = globalThis[Symbol.for('@apackdev/state/vue/binding/1')]
      assert.ok(binding.ops)
      assert.equal(runOps.get(binding), binding.ops)
      return scope.run(() => second().useState('counter'))
    })
    await counter.send({ type: 'INC' })
    assert.equal(counter.state.value.data.n, 1)
  })

  for (const [where, watch] of [
    ['same', vueBinding],
    ['separate', second],
  ]) {
    // holds: package.binding-per-field
    test(
      name +
        ': projection and effect failures in ' +
        where +
        ' installations still publish and report the first failure',
      async (t) => {
        const faults = []
        const sys = runtime(kernel)({ clock: manualClock(), onFault: (error) => faults.push(error) })
        const scope = effectScope()
        t.after(() => {
          scope.stop()
          sys.close()
        })
        const counter = sys.start(
          'counter',
          state()({ data: { n: 0 }, on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) } }),
        )
        const seen = []
        sys.subscribe(() => seen.push(healthy.state.value.data.n))
        const failure = new Error('projection failed')
        const projected = scope.run(() =>
          mount(vueBinding, {
            ...sys,
            read(handle) {
              const value = sys.read(handle)
              if (value.data.n === 1) throw failure
              return value
            },
          }),
        )
        const watched = []
        scope.run(() => {
          const reader = mount(watch, sys)
          effect(() => {
            const n = reader.state.value.data.n
            watched.push(n)
            if (n === 1) throw new Error('effect failed')
          })
        })
        const healthy = scope.run(() => mount(third, sys))
        await sys.send(counter, { type: 'INC' })
        assert.deepEqual(seen, [1])
        assert.deepEqual(watched, [0, 1])
        assert.equal(projected.state.value.data.n, 0)
        assert.deepEqual(faults, [failure])

        await sys.send(counter, { type: 'INC' })
        assert.deepEqual(seen, [1, 2])
        assert.deepEqual(watched, [0, 1, 2])
        assert.equal(projected.state.value.data.n, 2)
        assert.deepEqual(faults, [failure])
      },
    )
  }
}
