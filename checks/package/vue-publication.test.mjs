import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  computed,
  createApp,
  effect,
  effectScope,
  isReactive,
  isReadonly,
  isShallow,
  readonly,
  ref,
  toRaw,
  watch,
  watchEffect,
  watchSyncEffect,
} from 'vue'
import { state, system, given } from '../../package/index.ts'
import { seeded } from '../../package/random.ts'
import { vueBinding } from '../../package/vue.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const doc = state()({
  data: { id: given, clicks: 0 },
  on: { CLICK: (_, { data }) => ({ data: { clicks: data.clicks + 1 } }) },
})
const parent = state()({
  data: { id: 'one', fixed: true },
  starts: (start) => ({ doc: start({ state: doc, from: ['id'], args: (d) => (d.id ? { id: d.id } : undefined) }) }),
  on: { SHOW: (e) => ({ data: { id: e.id } }) },
})

const mountReader = (t, sys, source) => {
  const app = createApp({})
  const { provide, useState } = vueBinding()
  provide(app, sys)
  const scope = effectScope()
  t.after(() => {
    scope.stop()
    sys.close()
  })
  return { bound: scope.run(() => app.runWithContext(() => useState(source))), scope }
}

// holds: package.binding-per-field
test('a synchronous watcher triggered during event capture keeps its key subscriptions', async (t) => {
  for (const make of [system, runtime(reference)]) {
    const sys = make({ clock: manualClock() })
    sys.start(
      'doc',
      state()({
        data: { title: 'one' },
        on: { SAVE() {}, RENAME: ({ title }) => ({ data: { title } }) },
      }),
    )
    const { bound, scope } = mountReader(
      t,
      {
        ...sys,
        read(h) {
          const value = sys.read(h)
          const first = value.data.title === 'one'
          return Object.defineProperty(
            { ...value, data: first ? { first: true } : { next: true }, armed: first ? {} : { selected: true } },
            'pending',
            {
              enumerable: first,
            },
          )
        },
      },
      'doc',
    )
    const trigger = ref(0)
    const data = [],
      root = [],
      armed = []
    scope.run(() => {
      watchSyncEffect(() => void data.push([trigger.value, ...Object.keys(bound.state.value.data)]))
      watchSyncEffect(() => void armed.push([trigger.value, ...Object.keys(bound.state.value.armed)]))
      watchSyncEffect(() => void root.push([trigger.value, ...Object.keys(bound.state.value)]))
    })
    const item = new Proxy(
      {},
      {
        ownKeys() {
          trigger.value++
          return []
        },
      },
    )
    await bound.send({ type: 'SAVE', item })
    await bound.send({ type: 'RENAME', title: 'two' })
    assert.deepEqual(data, [
      [0, 'first'],
      [1, 'first'],
      [1, 'next'],
    ])
    assert.deepEqual(armed, [[0], [1], [1, 'selected']])
    assert.equal(root.length, 3)
    assert.deepEqual(root.at(-1), [1, ...Object.keys(bound.state.value)])
  }
})

// holds: step.named-run
test('a first projected read that keeps changing the same run is refused and releases its subscription', async (t) => {
  for (const make of [system, runtime(reference)]) {
    const sys = make({ clock: manualClock() })
    const h = sys.start('doc', doc, { id: 'one' })
    const sibling = sys.start('other', doc, { id: 'two' })
    const pending = []
    let changing = true
    let active = 0
    const projected = {
      ...sys,
      read(to) {
        const raw = sys.read(to)
        if (pending.length < 4) pending.push(sys.send(changing ? h : sibling, { type: 'CLICK' }))
        return raw
      },
      subscribe(listener) {
        active++
        const off = sys.subscribe(listener)
        return () => {
          active--
          off()
        }
      },
    }
    assert.throws(() => mountReader(t, projected, 'doc'), /projection.*chang.*doc/)
    assert.equal(active, 0)
    assert.equal(pending.length, 2)
    changing = false
    const { bound } = mountReader(t, projected, 'doc')
    assert.equal(active, 1)
    assert.equal(bound.state.value.data.clicks, 2)
    assert.equal(pending.length, 3)
    await Promise.all(pending)
  }
})

for (const named of [true, false]) {
  for (const lifetime of ['mounted', 'disposed during read', 'already disposed']) {
    // holds: step.named-run
    test(`first projected read restarts the displayed child (${named ? 'named' : 'handle'}, ${lifetime})`, async (t) => {
      for (const make of [system, runtime(reference)]) {
        const sys = make({ clock: manualClock() })
        const h = sys.start('p', parent)
        const target = sys.at('p/doc')
        const app = createApp({})
        const { provide, useState } = vueBinding()
        const scope = effectScope()
        t.after(() => {
          scope.stop()
          sys.close()
        })
        let restart
        provide(app, {
          ...sys,
          read(to) {
            const raw = sys.read(to)
            if (!restart) {
              restart = sys.send(h, { type: 'SHOW', id: 'two' })
              if (lifetime === 'disposed during read') scope.stop()
            }
            return { ...raw, data: { ...raw.data, id: 'view:' + raw.data.id } }
          },
        })
        const child = scope.run(() => {
          if (lifetime === 'already disposed') scope.stop()
          return app.runWithContext(() => useState(named ? 'p/doc' : target))
        })
        await restart
        const visible = child.state.value.data.id
        await child.send({ type: 'CLICK' })
        assert.deepEqual([visible, sys.read(target).data.clicks], ['view:two', 1])
        await sys.send(h, { type: 'SHOW', id: 'three' })
        await child.send({ type: 'CLICK' })
        const live = lifetime === 'mounted'
        assert.equal(child.state.value.data.id, live ? 'view:three' : 'view:two')
        assert.equal(sys.read(target).data.clicks, live ? 1 : 0)
      }
    })
  }
  for (const when of ['log', 'an earlier projection', 'a later projection']) {
    // holds: step.named-run
    test(`a click during ${when} targets the displayed child on restart (${named ? 'named' : 'handle'})`, async (t) => {
      for (const make of [system, runtime(reference)]) {
        let inspect, click, visible
        const sys = make({
          clock: manualClock(),
          log() {
            if (when === 'log') inspect?.()
          },
        })
        const h = sys.start('p', parent)
        const source = named ? 'p/doc' : sys.at('p/doc')
        const projected = {
          ...sys,
          read(to) {
            const raw = sys.read(to)
            inspect?.()
            return raw
          },
        }
        if (when === 'an earlier projection') mountReader(t, projected, source)
        const { bound: child, scope } = mountReader(t, sys, source)
        if (when === 'a later projection') mountReader(t, projected, source)
        const rendered = []
        scope.run(() => watchEffect(() => void rendered.push(child.state.value.data.id), { flush: 'sync' }))
        inspect = () => {
          inspect = undefined
          visible = child.state.value.data.id
          click = child.send({ type: 'CLICK' })
        }
        await sys.send(h, { type: 'SHOW', id: 'two' })
        await click
        assert.equal(visible, 'one')
        assert.deepEqual(rendered, ['one', 'two'])
        assert.deepEqual({ ...child.state.value.data }, { id: 'two', clicks: 0 })
        await child.send({ type: 'CLICK' })
        assert.equal(child.state.value.data.clicks, 1)
      }
    })
  }
}

// holds: package.binding-per-field
test('a projection can retire a reader and remount at the same address during publication', async (t) => {
  const sys = system()
  const h = sys.start('p', parent)
  const first = mountReader(t, sys, 'p/doc')
  const retired = first.bound.state.value
  let next
  const projected = {
    ...sys,
    read(to) {
      const raw = sys.read(to)
      if (raw.data.id === 'two' && !next) {
        first.scope.stop()
        next = mountReader(t, sys, 'p/doc').bound
      }
      return raw
    },
  }
  const observer = mountReader(t, projected, 'p/doc').bound
  for (const id of ['two', 'three']) {
    await sys.send(h, { type: 'SHOW', id })
    assert.equal(retired.data.id, 'one')
    assert.equal(next.state.value.data.id, id)
    assert.equal(observer.state.value.data.id, id)
  }
})

// holds: package.binding-per-field
test('a nested publication during a stand-in read supersedes the prepared values', async (t) => {
  let n = 0
  let notify, nested, a
  const standIn = {
    read({ ref }) {
      if (ref === 'b' && n === 1) nested = a.send({ type: 'INC' })
      return { data: { n } }
    },
    subscribe(f) {
      notify = f
      return () => {}
    },
    async send() {
      n++
      notify(['a', 'b'])
    },
  }
  const app = createApp({})
  const scope = effectScope()
  const { provide, useState } = vueBinding()
  provide(app, standIn)
  t.after(() => scope.stop())
  const seen = []
  scope.run(() =>
    app.runWithContext(() => {
      a = useState('a')
      const b = useState('b')
      watchEffect(() => void seen.push([a.state.value.data.n, b.state.value.data.n]), { flush: 'sync' })
    }),
  )
  await a.send({ type: 'INC' })
  await nested
  assert.deepEqual(seen, [
    [0, 0],
    [2, 2],
  ])
})

const keyed = state()({
  data: { n: 0, saved: null },
  calls: ({ each }) => ({ byKey: each({ work: () => new Promise(() => {}) }) }),
  arms: { byKey: { each: true, after: 50, expired() {} } },
  on: {
    ARM: (e, { arm }) => void arm('byKey', e.key),
    CALL: (e, { call }) => void call('byKey', e.key, e.key),
    DISARM: (e, { disarm }) => void disarm('byKey', e.key),
    CANCEL: (e, { cancel }) => void cancel('byKey', e.key),
    SAVE: (e) => ({ data: { saved: e.value } }),
    NEXT: (_, { data }) => ({ data: { n: data.n + 1 } }),
  },
})

const vueFlags = ['__v_raw', '__v_isReadonly', '__v_isShallow']
for (const [group, type, clear] of [
  ['armed', 'ARM', 'DISARM'],
  ['pending', 'CALL', 'CANCEL'],
]) {
  // holds: package.binding-per-field
  test(`seeded ${group} key changes match the kernel even for Vue metadata names`, async (t) => {
    const keys = ['one', '__proto__', 'constructor', ...vueFlags, '__v_isReactive', '__v_skip', '__v_isRef']
    for (const make of [system, runtime(reference)]) {
      const sys = make({ clock: manualClock() })
      const h = sys.start('s', keyed)
      const { bound, scope } = mountReader(t, sys, h)
      const table = bound.state.value[group].byKey
      const active = new Set()
      const seen = new Map()
      scope.run(() => {
        for (const key of keys) {
          const entry = {}
          seen.set(key, entry)
          watchEffect(() => void (entry.own = Object.hasOwn(table, key)), { flush: 'sync' })
          watchEffect(() => void (entry.present = key in table), { flush: 'sync' })
          watchEffect(() => void (entry.value = table[key]), { flush: 'sync' })
        }
      })
      const check = (step) => {
        assert.equal(bound.state.value[group].byKey, table)
        const raw = sys.read(h)[group].byKey
        assert.deepEqual(Object.keys(table), Object.keys(raw))
        assert.equal(toRaw(bound.state.value)[group].byKey, raw, step)
        assert.equal(isReadonly(table), true, step)
        assert.equal(isShallow(table), true, step)
        if (!active.has('__v_raw')) {
          assert.equal(isReactive(table), true, step)
          assert.equal(toRaw(table), raw, step)
          assert.deepEqual(structuredClone(toRaw(table)), { ...raw }, step)
        }
        for (const key of keys) {
          const has = active.has(key)
          const { own, present, value } = seen.get(key)
          assert.deepEqual([own, present], [has, has], step + ' ' + key)
          if (has || !vueFlags.includes(key)) assert.equal(value, raw[key], step + ' ' + key)
        }
      }
      check('initial')
      for (let seed = 1; seed <= 16; seed++) {
        const random = seeded(seed)
        for (let i = 0; i < 12; i++) {
          const key = random.pick(keys)
          const remove = active.delete(key)
          if (!remove) active.add(key)
          await bound.send({ type: remove ? clear : type, key })
          check(`seed ${seed} move ${i}`)
        }
        for (const key of active) await bound.send({ type: clear, key })
        active.clear()
        check(`seed ${seed} cleared`)
      }
    }
  })
  // holds: package.binding-per-field
  test(`${group} metadata key reads alone track activation, removal and the snapshot sent back`, async (t) => {
    for (const make of [system, runtime(reference)]) {
      const sys = make({ clock: manualClock() })
      const h = sys.start('s', keyed)
      const { bound, scope } = mountReader(t, sys, h)
      const table = bound.state.value[group].byKey
      for (const key of vueFlags) {
        // Each lookup must track the ID on its own, without another read waking it.
        const own = [],
          present = [],
          values = []
        scope.run(() => {
          watchEffect(() => void own.push(Object.hasOwn(table, key)), { flush: 'sync' })
          watchEffect(() => void present.push(key in table), { flush: 'sync' })
          if (key === '__v_raw') watchEffect(() => void values.push(table[key] === true), { flush: 'sync' })
        })
        await bound.send({ type, key })
        assert.equal(table[key], true)
        if (key === '__v_raw') assert.equal(toRaw(table), true)
        const sends = []
        for (const value of [table, readonly(table)]) {
          const expected = sys.read(h)[group].byKey
          assert.equal(toRaw(bound.state.value[group]).byKey, expected)
          assert.equal(toRaw(bound.state.value)[group].byKey, expected)
          scope.run(() => watchEffect(() => void sends.push(bound.send({ type: 'SAVE', value })), { flush: 'sync' }))
          await sends.at(-1)
          assert.equal(sys.read(h).data.saved, expected)
        }
        await bound.send({ type: clear, key })
        assert.deepEqual(own, [false, true, false])
        assert.deepEqual(present, [false, true, false])
        if (key === '__v_raw') assert.deepEqual(values, [false, true, false])
        assert.equal(toRaw(table), sys.read(h)[group].byKey)
        assert.equal(isReactive(table), true)
        assert.equal(sends.length, 2)
        assert.equal(sys.read(h).data.saved[key], true)
        assert.deepEqual(Object.keys(table), [])
      }
    }
  })
  for (const key of ['one', '__v_skip', '__v_isRef', '__v_isReadonly', '__v_isShallow', '__v_raw']) {
    // holds: package.binding-per-field
    test(`deep watches keep following ${group} keys after ${key}`, async (t) => {
      for (const make of [system, runtime(reference)]) {
        const sys = make({ clock: manualClock() })

        const h = sys.start('s', keyed)
        const { bound: b, scope } = mountReader(t, sys, h)
        const keys = () => b.state.value[group].byKey
        const seen = [],
          each = [],
          untouched = []
        scope.run(() => {
          watch(b.state, () => seen.push(Object.keys(keys())), { deep: true, flush: 'sync' })
          watch(keys, () => each.push(Object.keys(keys())), { deep: true, flush: 'sync' })
          watchEffect(() => void untouched.push(keys().other), { flush: 'sync' })
        })
        await b.send({ type, key })
        await b.send({ type, key: 'two' })
        assert.equal(keys()[key], true)
        assert.deepEqual(seen, [[key], [key, 'two']])
        await b.send({ type: 'NEXT' })
        assert.deepEqual(each, [[key], [key, 'two']])
        assert.deepEqual(untouched, [undefined])
      }
    })
  }
}

for (const key of ['__v_skip', '__v_isRef']) {
  // holds: package.binding-per-field
  test(`deep watches still see sibling fields when data and armed own ${key}`, async (t) => {
    for (const make of [system, runtime(reference)]) {
      const sys = make({ clock: manualClock() })

      const h = sys.start(
        's',
        state()({
          data: { [key]: true, n: 0 },
          arms: { [key]: { after: 50, expired() {} }, others: { each: true, after: 50, expired() {} } },
          on: {
            FLAG: (_, { arm }) => void arm(key),
            MORE: (_, { arm }) => void arm('others', 'two'),
            NEXT: (_, { data }) => ({ data: { n: data.n + 1 } }),
          },
        }),
      )
      const { bound: b, scope } = mountReader(t, sys, h)
      const seen = []
      scope.run(() =>
        watch(b.state, (v) => seen.push([v.data.n, v.armed[key], Object.keys(v.armed.others)]), {
          deep: true,
          flush: 'sync',
        }),
      )
      await b.send({ type: 'FLAG' })
      await b.send({ type: 'NEXT' })
      await b.send({ type: 'MORE' })
      assert.deepEqual(seen, [
        [0, true, []],
        [1, true, []],
        [1, true, ['two']],
      ])
    }
  })
}

for (const named of [true, false]) {
  for (const early of [true, false]) {
    // holds: step.named-run
    // holds: package.binding-per-field
    test(`one published step reaches Vue watchers and ${early ? 'earlier' : 'later'} subscribers together (${named ? 'named' : 'handle'})`, async (t) => {
      for (const make of [system, runtime(reference)]) {
        const faults = []
        const sys = make({ clock: manualClock(), onFault: (e) => void faults.push(e) })
        t.after(() => sys.close())
        const h = sys.start('p', parent)
        const a = sys.at('p/doc')
        const other = sys.start('other', doc, { id: 'other' })
        const app = createApp({ render: () => null })
        const { provide, useState } = vueBinding()
        let subscriptions = 0
        provide(app, {
          ...sys,
          subscribe(cb) {
            subscriptions++
            const off = sys.subscribe((refs) => cb(refs))
            return () => {
              subscriptions--
              off()
            }
          },
        })
        const scope = effectScope()
        t.after(() => scope.stop())
        const mount = (source) => scope.run(() => app.runWithContext(() => useState(source)))
        const pairs = [],
          subscribed = [],
          sync = [],
          moves = []
        const clicks = []
        const read = () => [child.state.value?.data.id, lens.value]
        const listen = () =>
          sys.subscribe((refs) => {
            if (!refs.includes('p')) return
            subscribed.push([sys.read(h).data.id, ...read()])
            clicks.push(child.send({ type: 'CLICK' }))
          })
        let off
        if (early) off = listen()
        const top = mount('p')
        const child = mount(named ? 'p/doc' : a)
        const lens = computed(() => child.state.value?.data.id)
        if (!early) off = listen()
        t.after(off)
        const target = ref(other)
        const moving = mount(target)
        let fixedRuns = 0
        scope.run(() => {
          watchEffect(
            () => {
              void top.state.value.data.fixed
              fixedRuns++
            },
            { flush: 'sync' },
          )
          watchEffect(
            () => {
              pairs.push([top.state.value.data.id, lens.value])
            },
            { flush: 'sync' },
          )
          watch(
            () => top.state.value.data.id,
            (id) => {
              sync.push([id, ...read()])
              clicks.push(child.send({ type: 'CLICK' }))
              if (id === 'two') {
                target.value = a
                const fresh = effectScope()
                const mounted = fresh.run(() => app.runWithContext(() => useState(named ? 'p/doc' : a)))
                moves.push([moving.state.value?.data.id, mounted.state.value?.data.id])
                fresh.stop()
                clicks.push(moving.send({ type: 'CLICK' }), mounted.send({ type: 'CLICK' }))
              }
            },
            { flush: 'sync' },
          )
        })
        for (const [id, count] of [
          ['two', 4],
          [null, undefined],
          ['three', 2],
        ]) {
          await sys.send(h, { type: 'SHOW', id })
          await Promise.all(clicks.splice(0))
          assert.equal(sys.read(a)?.data.clicks, count)
        }
        const absent = named ? 'two' : undefined
        assert.deepEqual(pairs, [
          ['one', 'one'],
          ['two', 'two'],
          [null, absent],
          ['three', 'three'],
        ])
        assert.deepEqual(subscribed, [
          ['two', 'two', 'two'],
          [null, absent, absent],
          ['three', 'three', 'three'],
        ])
        assert.deepEqual(sync, subscribed)
        assert.deepEqual(moves, [['two', 'two']])
        assert.equal(fixedRuns, 1)
        assert.deepEqual(faults, [])
        assert.equal(subscriptions, 1)
        scope.stop()
        assert.equal(subscriptions, 0)
      }
    })
  }
}

// holds: package.binding-per-field
test('publishing a parent and child skips unrelated readers regardless of mount order', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('p', parent)
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  const pairs = []
  let unrelated = 0
  let invalidations = 0
  scope.run(() =>
    app.runWithContext(() => {
      const top = useState('p')
      for (let i = 0; i < 1023; i++) {
        const missing = useState(sys.at('missing' + i))
        watchEffect(
          () => {
            void missing.state.value
            unrelated++
          },
          { flush: 'sync', onTrigger: () => invalidations++ },
        )
      }
      const child = useState('p/doc')
      watchEffect(
        () => {
          pairs.push([top.state.value.data.id, child.state.value.data.id])
        },
        { flush: 'sync' },
      )
    }),
  )
  await sys.send(h, { type: 'SHOW', id: 'two' })
  assert.deepEqual(pairs, [
    ['one', 'one'],
    ['two', 'two'],
  ])
  assert.equal(unrelated, 1023)
  assert.equal(invalidations, 0)
})

for (const named of [true, false]) {
  // holds: package.binding-per-field
  test(`binding through a forwarding subscription keeps sibling listeners current (${named ? 'named' : 'handle'})`, async (t) => {
    const sys = system()
    t.after(() => sys.close())
    const h = sys.start('doc', doc, { id: 'doc' })
    const app = createApp({ render: () => null })
    const { provide, useState } = vueBinding()
    const calls = []
    const scope = effectScope()
    t.after(() => scope.stop())
    const read = (label) => () => calls.push([label, lens.value])
    const off = sys.subscribe(read('earlier'))
    t.after(off)
    provide(app, {
      ...sys,
      subscribe(callback) {
        const before = sys.subscribe(read('before'))
        const forward = sys.subscribe((refs) => {
          read('forward')()
          callback(refs)
        })
        const after = sys.subscribe(read('after'))
        return () => {
          before()
          forward()
          after()
        }
      },
    })
    const bound = scope.run(() => app.runWithContext(() => useState(named ? 'doc' : h)))
    const lens = computed(() => bound.state.value.data.clicks)
    assert.equal(lens.value, 0)
    const seen = []
    scope.run(() =>
      watchEffect(
        () => {
          seen.push(lens.value)
        },
        { flush: 'sync' },
      ),
    )
    await sys.send(h, { type: 'CLICK' })
    assert.deepEqual(calls, [
      ['earlier', 1],
      ['before', 1],
      ['forward', 1],
      ['after', 1],
    ])
    assert.deepEqual(seen, [0, 1])
    scope.stop()
    off()
    await sys.send(h, { type: 'CLICK' })
    assert.equal(calls.length, 4)
  })

  for (const when of ['subscribe', 'read', 'unsubscribe']) {
    // holds: package.binding-per-field
    test(`reentrant mount during ${when} keeps one live subscription (${named ? 'named' : 'handle'})`, async (t) => {
      const sys = system()
      t.after(() => sys.close())
      const h = sys.start('doc', doc, { id: 'doc' })
      const app = createApp({ render: () => null })
      const { provide, useState } = vueBinding()
      let live = 0,
        first = true,
        nested
      const mount = () => {
        const scope = effectScope(true)
        t.after(() => scope.stop())
        const bound = scope.run(() => app.runWithContext(() => useState(named ? 'doc' : h)))
        return { scope, bound }
      }
      const again = (stage) => {
        if (when === stage && first) {
          first = false
          nested = mount()
        }
      }
      provide(app, {
        ...sys,
        read(handle) {
          again('read')
          return sys.read(handle)
        },
        subscribe(callback) {
          live++
          const off = sys.subscribe((refs) => callback(refs))
          again('subscribe')
          return () => {
            live--
            off()
            again('unsubscribe')
          }
        },
      })
      const outer = mount()
      if (when === 'unsubscribe') outer.scope.stop()
      assert.equal(live, 1)
      assert.equal(nested.bound.state.value.data.clicks, 0)
      await sys.send(h, { type: 'CLICK' })
      assert.equal(nested.bound.state.value.data.clicks, 1)
      assert.equal(outer.bound.state.value.data.clicks, when === 'unsubscribe' ? 0 : 1)
      outer.scope.stop()
      assert.equal(live, 1)
      await sys.send(h, { type: 'CLICK' })
      assert.equal(nested.bound.state.value.data.clicks, 2)
      nested.scope.stop()
      assert.equal(live, 0)
    })
  }
}

// holds: package.binding-per-field
test('a failed first read cleans up the wrapper subscription', (t) => {
  const sys = system()
  t.after(() => sys.close())
  sys.start('doc', doc, { id: 'doc' })
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  let fail = true,
    live = 0
  provide(app, {
    ...sys,
    read(handle) {
      if (fail) {
        fail = false
        throw new Error('read failed')
      }
      return sys.read(handle)
    },
    subscribe(listener) {
      live++
      const off = sys.subscribe(listener)
      return () => {
        live--
        off()
      }
    },
  })
  const scope = effectScope()
  t.after(() => scope.stop())
  assert.throws(() => scope.run(() => app.runWithContext(() => useState('doc'))), /read failed/)
  assert.equal(live, 0)
  scope.stop()
})

// holds: package.binding-per-field
test('a nested reader survives a wrapper throwing while the outer reader mounts', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('doc', doc, { id: 'doc' })
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  const inner = effectScope(true)
  const outer = effectScope(true)
  t.after(() => inner.stop())
  t.after(() => outer.stop())
  let nested,
    first = true
  provide(app, {
    ...sys,
    subscribe(callback) {
      if (first) {
        first = false
        nested = inner.run(() => app.runWithContext(() => useState('doc')))
        throw new Error('subscription failed')
      }
      return sys.subscribe(callback)
    },
  })
  assert.throws(() => outer.run(() => app.runWithContext(() => useState('doc'))), /subscription failed/)
  outer.stop()
  await sys.send(h, { type: 'CLICK' })
  assert.equal(nested.state.value.data.clicks, 1)
  inner.stop()
})

// holds: package.binding-per-field
// holds: step.named-run
test('a wrapper read cannot interrupt a parent and child publication or retarget an unseen click', async (t) => {
  for (const bad of ['p', 'p/doc']) {
    const sys = system()
    t.after(() => sys.close())
    const h = sys.start('p', parent),
      child = sys.at('p/doc')
    const app = createApp({ render: () => null }),
      { provide, useState } = vueBinding(),
      scope = effectScope()
    let mounted = false
    provide(app, {
      ...sys,
      read(handle) {
        if (mounted && handle.ref === bad) throw new Error('wrapper read during publication or disposal')
        return sys.read(handle)
      },
    })
    const [p, c] = scope.run(() => app.runWithContext(() => [useState(h), useState(child)]))
    const pair = computed(() => [p.state.value.data.id, c.state.value.data.id])
    const seen = []
    scope.run(() =>
      watchEffect(
        () => {
          seen.push(pair.value)
        },
        { flush: 'sync' },
      ),
    )
    mounted = true
    await sys.send(h, { type: 'SHOW', id: 'two' })
    assert.deepEqual(seen, [
      ['one', 'one'],
      ['two', 'two'],
    ])
    await c.send({ type: 'CLICK' })
    assert.equal(sys.read(child).data.clicks, 1)
    scope.stop()
  }
})

// holds: package.binding-per-field
test('a throwing sync effect during a restart preserves dependency tracking in the sender', async (t) => {
  const faults = []
  const sys = system({ onFault: (e) => faults.push(e) })
  t.after(() => sys.close())
  sys.start('p', parent)
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  const seen = []
  const later = ref(0)
  const error = new Error('subscriber failed')
  let sent
  scope.run(() =>
    app.runWithContext(() => {
      const top = useState('p')
      const child = useState('p/doc')
      effect(() => {
        if (child.state.value.data.id === 'two') throw error
      })
      effect(() => {
        sent ??= top.send({ type: 'SHOW', id: 'two' })
        seen.push(later.value)
      })
    }),
  )
  await sent
  assert.deepEqual(faults, [error])
  later.value++
  assert.deepEqual(seen, [0, 1])
})

// holds: package.binding-per-field
test('sending plain proxies needs no access to Vue metadata', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  let received
  const h = sys.start(
    'p',
    state()({
      data: { id: 'one' },
      on: {
        SAVE: (e) => {
          received = e
        },
      },
    }),
  )
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  const top = scope.run(() => app.runWithContext(() => useState(h)))
  let probes = 0
  const opaque = (value) =>
    new Proxy(value, {
      get(obj, key, self) {
        if (key === '__v_raw') {
          probes++
          throw new Error('unknown metadata')
        }
        return Reflect.get(obj, key, self)
      },
      getOwnPropertyDescriptor(obj, key) {
        if (typeof key === 'symbol') throw new Error('unsupported symbol')
        return Reflect.getOwnPropertyDescriptor(obj, key)
      },
    })
  const item = opaque({ id: 'item' })
  const original = sys.read(h)
  await top.send(opaque({ type: 'SAVE', item, nested: opaque({ snapshot: top.state.value }) }))
  assert.notEqual(received.item, item)
  assert.deepEqual(received.item, { id: 'item' })
  assert.equal(received.nested.snapshot, original)
  assert.equal(probes, 0)
})

// holds: package.binding-per-field
test('changing sets of roots publish together and repeated changes skip unrelated readers', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const counter = state()({
    data: { n: 0 },
    on: {
      INC: (e, { data, tell }) => {
        for (const to of e.also ?? []) tell(to, { type: 'INC' })
        return { data: { n: data.n + 1 } }
      },
    },
  })
  const targets = ['a', 'b', 'c'].map((name) => sys.start(name, counter))
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  const seen = []
  let invalidations = 0
  scope.run(() =>
    app.runWithContext(() => {
      const fields = targets.map((h) => {
        const bound = useState(h)
        return computed(() => bound.state.value.data.n)
      })
      const other = useState(sys.at('other'))
      watchEffect(
        () => {
          void other.state.value
        },
        { flush: 'sync', onTrigger: () => invalidations++ },
      )
      watchEffect(
        () => {
          seen.push(fields.map((field) => field.value))
        },
        { flush: 'sync' },
      )
    }),
  )
  const expected = [[0, 0, 0]]
  const warm = new Set()
  for (const also of [['b'], ['b', 'c'], [], ['c'], ['b'], ['c'], ['b', 'c']]) {
    for (let pass = 0; pass < 2; pass++) {
      invalidations = 0
      await sys.send(targets[0], { type: 'INC', also })
      expected.push(targets.map((h) => sys.read(h).data.n))
      if (warm.has(also.join()) || !also.length) assert.equal(invalidations, 0)
      warm.add(also.join())
    }
  }
  assert.deepEqual(seen, expected)
})

// holds: package.binding-per-field
test('a failed stand-in read still publishes the other notified addresses once', async (t) => {
  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  let notify,
    n = 0
  let fail
  provide(app, {
    read({ ref }) {
      if (ref === fail) throw new Error('read failed')
      return { data: { n } }
    },
    async send() {
      n++
      notify(['a', 'b'])
    },
    subscribe(f) {
      notify = f
      return () => {}
    },
    at: (ref) => ({ ref }),
  })
  const scope = effectScope()
  t.after(() => scope.stop())
  const [a, b] = scope.run(() => app.runWithContext(() => [useState('a'), useState('b')]))
  const seen = []
  scope.run(() =>
    watchEffect(
      () => {
        seen.push([a.state.value.data.n, b.state.value.data.n])
      },
      { flush: 'sync' },
    ),
  )
  fail = 'b'
  await assert.rejects(a.send({ type: 'GO' }), /read failed/)
  fail = 'a'
  await assert.rejects(b.send({ type: 'GO' }), /read failed/)
  fail = undefined
  await b.send({ type: 'GO' })
  assert.deepEqual(seen, [
    [0, 0],
    [1, 0],
    [1, 2],
    [3, 3],
  ])
})

// holds: package.binding-per-field
test('a parent, child and two projected readers share one publication across providers', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('p', parent)
  const scope = effectScope()
  t.after(() => scope.stop())
  const mount = (source, name) => {
    const app = createApp({ render: () => null })
    const { provide, useState } = vueBinding()
    provide(app, source)
    return scope.run(() => app.runWithContext(() => useState(sys.at(name))))
  }
  const decorated = (prefix) => ({
    ...sys,
    read(to) {
      const raw = sys.read(to)
      return raw && { ...raw, data: { ...raw.data, id: prefix + raw.data.id } }
    },
  })
  const top = mount(sys, 'p')
  const a = mount(decorated('a:'), 'p/doc')
  const b = mount(decorated('b:'), 'p/doc')
  const child = mount(sys, 'p/doc')
  const seen = []
  const cached = computed(() => b.state.value?.data.id)
  scope.run(() =>
    watchEffect(
      () => {
        seen.push([top.state.value.data.id, a.state.value?.data.id, cached.value, child.state.value?.data.id])
      },
      { flush: 'sync' },
    ),
  )
  for (const id of ['two', null, 'three']) await sys.send(h, { type: 'SHOW', id })
  assert.deepEqual(seen, [
    ['one', 'a:one', 'b:one', 'one'],
    ['two', 'a:two', 'b:two', 'two'],
    [null, undefined, undefined, undefined],
    ['three', 'a:three', 'b:three', 'three'],
  ])
})

// holds: package.binding-per-field
test('a warmed subset never wakes the third member of a wider group', () => {
  let notify
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, {
    read: () => ({ data: { n: 1 } }),
    subscribe(fn) {
      notify = fn
      return () => {}
    },
    send: async () => {},
    at: (ref) => ({ ref }),
  })
  const scope = effectScope()
  try {
    let invalidations = 0
    scope.run(() =>
      app.runWithContext(() => {
        useState('a')
        useState('b')
        const c = useState('c')
        watchEffect(
          () => {
            void c.state.value.data.n
          },
          { flush: 'sync', onTrigger: () => invalidations++ },
        )
      }),
    )
    notify(['a', 'b', 'c'])
    notify(['a', 'b'])
    invalidations = 0
    notify(['a', 'b'])
    assert.equal(invalidations, 0)
  } finally {
    scope.stop()
  }
})

// holds: package.binding-per-field
test('the last reader retires its group while other families stay mounted', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const h = sys.start('p', parent)
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)
  const mount = () => {
    const scope = effectScope()
    t.after(() => scope.stop())
    const top = scope.run(() =>
      app.runWithContext(() => {
        useState('p/doc')
        return useState('p')
      }),
    )
    return { scope, top }
  }
  const keeper = effectScope()
  t.after(() => keeper.stop())
  keeper.run(() => app.runWithContext(() => useState(sys.at('unrelated'))))
  const first = mount()
  const second = mount()
  const oldView = first.top.state.value
  let invalidations = 0
  keeper.run(() =>
    watchEffect(
      () => {
        void oldView.data.id
      },
      { flush: 'sync', onTrigger: () => invalidations++ },
    ),
  )
  first.scope.stop()
  await sys.send(h, { type: 'SHOW', id: 'two' })
  assert.equal(oldView.data.id, 'two')
  second.scope.stop()
  const fresh = mount()
  invalidations = 0
  await sys.send(h, { type: 'SHOW', id: 'three' })
  assert.equal(fresh.top.state.value.data.id, 'three')
  assert.equal(oldView.data.id, 'two')
  assert.equal(invalidations, 0)
})
