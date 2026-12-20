// Each case needs a fresh process. Once the first mirror is registered,
// every subsequent send in the same realm can see it.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { createApp, effectScope } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'

if (process.argv[2] !== 'probe') {
  for (const kernel of ['core', 'reference'])
    for (const sender of ['direct', 'bound'])
      for (const [scenario, description] of Object.entries({
        cold: 'cold first reader mounts in an event descriptor',
        warm: 'warm first reader mounts in an event descriptor',
        projection: 'a late projection preserves missing keys and mirror identity',
        enumeration: 'a wrapper mounts the first reader while listing its keys',
        prototype: 'a wrapper mounts the first reader while forwarding its prototype',
      })) {
        test([kernel, sender, description].join(' '), () => {
          const child = spawnSync(process.execPath, [import.meta.filename, 'probe', kernel, sender, scenario], {
            encoding: 'utf8',
          })
          assert.equal(child.status, 0, child.stderr || child.stdout)
        })
      }
} else await probe(...process.argv.slice(3))

async function probe(name, sender, scenario) {
  const kernel = { core, reference }[name]
  const defects = []
  const make = () => runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  const source = make(),
    destination = make()
  const scope = effectScope(true)
  function mount(provider) {
    const { provide, useState } = vueBinding()
    const app = createApp({})
    provide(app, provider)
    return scope.run(() => app.runWithContext(() => useState('doc')))
  }
  try {
    const from = source.start(
      'doc',
      state()({
        data: { title: 'one' },
        initial: 'a',
        states: { a: { data: { extra: 1 } }, b: {} },
        calls: ({ each }) => ({ byKey: each({ work: () => new Promise(() => {}) }) }),
        arms: { byKey: { each: true, after: 50, expired() {} } },
        on: {
          MOVE: ({ at, title }, { call, arm }) => {
            call('byKey', at, at)
            arm('byKey', at)
            return { at, data: { title } }
          },
        },
      }),
    )
    await source.send(from, { type: 'MOVE', at: 'a', title: 'one' })
    const events = []
    const to = destination.start('doc', state()({ on: { SAVE: (event) => void events.push(event) } }))
    const before = source.read(from)
    if (scenario === 'warm') mount(destination)
    // A forwarding stand-in can send before it has displayed any state.
    const bound =
      sender === 'bound' &&
      mount({
        read: () => undefined,
        subscribe: () => () => {},
        send: (target, event) => destination.send(target, event),
      })
    const send = (event) => (bound ? bound.send(event) : destination.send(to, event))
    if (scenario === 'prototype' || scenario === 'enumeration') {
      let view
      const wrapped = new Proxy(
        {},
        {
          getPrototypeOf:
            scenario === 'prototype'
              ? () => {
                  view ??= mount(source).state.value
                  return Reflect.getPrototypeOf(view.data)
                }
              : undefined,
          ownKeys() {
            view ??= mount(source).state.value
            return Reflect.ownKeys(view.data)
          },
          getOwnPropertyDescriptor(_, key) {
            if (key === 'extra') void source.send(from, { type: 'MOVE', at: 'b', title: 'two' })
            return Reflect.getOwnPropertyDescriptor(view.data, key)
          },
        },
      )
      await send({ type: 'SAVE', wrapped })
      assert.deepEqual(defects, [])
      assert.equal(view.data.title, 'two')
      assert.equal(events[0].wrapped, before.data)
      return
    }
    if (scenario === 'projection') {
      // A raw source can be captured before anyone knows it backs a
      // projection. Preserve missing keys and the original mirror edge.
      const reads = []
      const raw = { alias: null }
      const direct = new Proxy(raw, {
        ownKeys() {
          reads.push('keys')
          return ['missing', 'alias']
        },
        getOwnPropertyDescriptor(target, key) {
          reads.push(key)
          if (key === 'alias') target.alias = mount(source).state.value.data
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      })
      const event = new Proxy(
        { type: 'SAVE', direct, wrapped: null },
        {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'wrapped') {
              const projection = mount({ ...source, read: (h) => ({ ...source.read(h), data: direct }) })
              target.wrapped = new Proxy(projection.state.value.data, {
                getOwnPropertyDescriptor(t, k) {
                  const d = Reflect.getOwnPropertyDescriptor(t, k)
                  if (k === 'alias') return { ...d, value: d.value === raw.alias }
                  return k === 'missing' && !d ? { configurable: true, enumerable: true, value: 42 } : d
                },
              })
            }
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      )
      await send(event)
      assert.deepEqual(defects, [])
      assert.deepEqual(reads, ['keys', 'missing', 'alias'])
      assert.equal(events[0].direct.alias, before.data)
      assert.deepEqual(events[0].wrapped, { missing: 42, alias: true })
      return
    }
    const parts = (view) => ({
      root: view,
      again: view.data,
      pending: view.pending,
      armed: view.armed,
      pendingKeys: view.pending.byKey,
      armedKeys: view.armed.byKey,
    })
    let view, inner
    const trigger = new Proxy(
      {},
      {
        ownKeys() {
          void source.send(from, { type: 'MOVE', at: 'b', title: 'two' })
          inner = send({ type: 'SAVE', ...parts(view) })
          return []
        },
      },
    )
    // Expose data first. By the time the other views are observed, the
    // source has moved and a nested send has seen the new revision.
    const event = new Proxy(
      { type: 'SAVE', data: null, trigger, ...parts(before) },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'data') {
            view ??= mount(source).state.value
            Object.assign(target, { data: view.data }, parts(view))
          }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    await send(event)
    await inner
    assert.deepEqual(defects, [])
    const after = source.read(from)
    assert.equal(after.at, 'b')
    assert.equal(view.data.title, 'two')
    assert.equal(events.length, 2)
    const [outer, nested] = events
    assert.deepEqual(
      [outer.data.title, outer.root.at, outer.root.data.title, outer.again.title],
      ['one', 'a', 'one', 'one'],
    )
    assert.equal(outer.data, before.data)
    const latest = parts(after)
    for (const [key, first] of Object.entries(parts(before))) {
      assert.notEqual(first, latest[key], key)
      assert.equal(outer[key], first, key)
      assert.equal(nested[key], latest[key], key)
    }
  } finally {
    scope.stop()
    source.close()
    destination.close()
  }
}
