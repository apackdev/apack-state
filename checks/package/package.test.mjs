// What a program imports, used as a program uses it: a Vue component's reading of a state, and what a test uses.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok, rejects, throws } from 'node:assert'
import { execFileSync, spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import v8 from 'node:v8'
import vm from 'node:vm'
import {
  computed,
  createApp,
  effectScope,
  isProxy,
  isReactive,
  isReadonly,
  nextTick,
  reactive,
  readonly,
  ref,
  shallowReadonly,
  toRaw,
  watch,
  watchEffect,
} from 'vue'
import {
  CommitFailed,
  defined,
  given,
  isRefusal,
  defineNet,
  state,
  system,
  windowFrame,
  within,
} from '../../package/index.ts'
import { connect, defectGuard, fromEvents, manualClock, waitFor } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const counter = state()({
  data: { n: 0 },
  on: { INC: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
})
const list = state()({
  data: { keys: ['a'] },
  starts: (start) => ({ item: start({ each: 'keys', state: counter }) }),
  on: { KEYS: (event) => ({ data: { keys: event.keys } }) },
})

/** A system, an app it is provided to, and a way to run a component's setup in a scope that can be stopped. */
const mounted = (t, resolve) => {
  const sys = system({ clock: manualClock() })
  t.after(() => sys.close())
  const { provide, useState } = vueBinding(resolve)
  const app = createApp({ render: () => null })
  provide(app, sys)
  const setup = (run) => {
    const scope = effectScope()
    return { scope, got: scope.run(() => app.runWithContext(run)) }
  }
  return { sys, app, useState, setup }
}

// holds: package.binding-follows-its-address
test('a component reads a state by name, is told when a step that changed it leaves, and sends it events', async (t) => {
  const { sys, useState, setup } = mounted(t, (name) => `pack/${name}`)
  const handle = sys.start('pack/counter', counter)
  sys.start('pack/other', counter)
  const seen = []
  const { scope, got } = setup(() => {
    const bound = useState('counter')
    watchEffect(() => void seen.push(bound.state.value.data.n), {
      flush: 'sync',
    })
    return bound
  })
  equal(seen, [0], 'it reads what the state shows, by the name it resolved')
  // Another component reading the same, with nothing of its own watching
  const quiet = setup(() => useState('counter')).got
  got.send({ type: 'INC' })
  await sys.settled()
  equal(seen, [0, 1], 'and again when a step that changed it has left')
  sys.send(sys.at('pack/other'), { type: 'INC' })
  await sys.settled()
  equal(seen, [0, 1], 'a step of another state tells it nothing')

  await sys.stop(handle)
  equal([got.state.value.data.n, quiet.state.value.data.n], [1, 1], 'through a stop it keeps the last it read')
  sys.start('pack/counter', counter)
  await sys.settled()
  equal(got.state.value.data.n, 0, 'until the state runs there again')

  scope.stop()
  sys.send(sys.at('pack/counter'), { type: 'INC' })
  await sys.settled()
  equal(seen.at(-1), 0, 'a component that is gone is told no more')
})

test('a component follows a state another started, by a handle that may change', async (t) => {
  const { sys, useState, setup } = mounted(t)
  sys.start('list', list)
  const key = ref('a')
  const { got } = setup(() => {
    const top = useState('list')
    return { top, item: useState(() => top.child('item', key.value)) }
  })
  equal(got.item.state.value?.data.n, 0, 'it reads the state at the address its starter gives')
  got.item.send({ type: 'INC' })
  await sys.settled()
  equal(got.item.state.value?.data.n, 1, 'and sends it events')

  key.value = 'b/c'
  await nextTick()
  equal(got.item.state.value, undefined, 'one that does not run reads as nothing')
  got.top.send({ type: 'KEYS', keys: ['a', 'b/c'] })
  await sys.settled()
  equal(got.item.state.value?.data.n, 0, 'and as what it is once it runs, under a key written as an address is')
  equal(sys.read(sys.at('list/item/b%2Fc'))?.data.n, 0, 'which is where the kernel started it')
  key.value = 'b/c'
  got.item.send({ type: 'INC' })
  await sys.settled()
  equal(
    [sys.read(sys.at('list/item/b%2Fc'))?.data.n, sys.read(sys.at('list/item/a'))?.data.n, got.item.child('x').ref],
    [1, 1, 'list/item/b%2Fc/x'],
    'what it sends, and the addresses it gives, are of the state it follows now',
  )
  key.value = 'a'
  equal(got.item.state.value?.data.n, 1, 'and the handle it is given next is the one it reads, at once')
})

test('a component in an app given no system, or reading where no state has run, is told so', (t) => {
  const { useState, setup } = mounted(t)
  throws(
    () => setup(() => useState('nowhere')).got.state.value,
    /nowhere is read by a component, and no state has run there/,
  )
  const bare = createApp({ render: () => null })
  throws(() => bare.runWithContext(() => useState('x')), /No system was provided/)
})

test('two components reading one state share one box, and the system is listened to only while one reads', async (t) => {
  const { sys } = mounted(t)
  const listening = []
  const subscribe = sys.subscribe
  const watched = {
    ...sys,
    subscribe: (told) => (listening.push('on'), ((off) => () => (listening.push('off'), off()))(subscribe(told))),
  }
  const app = createApp({ render: () => null })
  const binding = vueBinding()
  binding.provide(app, watched)
  watched.start('s', counter)
  const mount = () => {
    const scope = effectScope()
    return {
      scope,
      bound: scope.run(() => app.runWithContext(() => binding.useState('s'))),
    }
  }
  const [one, two] = [mount(), mount()]
  equal(listening, ['on'], 'one subscription serves both')
  one.bound.send({ type: 'INC' })
  await sys.settled()
  equal([one.bound.state.value.data.n, two.bound.state.value.data.n], [1, 1], 'and both read the change')
  one.scope.stop()
  equal(listening, ['on'], 'which goes on while one still reads')
  // One that reads another state, and one that follows a handle that changes
  watched.start('t', counter)
  const key = ref('s')
  const other = effectScope()
  const followed = other.run(() =>
    app.runWithContext(() => [binding.useState('t'), binding.useState(() => ({ ref: key.value }))]),
  )
  key.value = 't'
  key.value = 's'
  two.scope.stop()
  equal(listening, ['on'], 'and while any state is read')
  watched.send(watched.at('t'), { type: 'INC' })
  await sys.settled()
  equal(followed[0].state.value.data.n, 1, 'whose readers are still told')
  other.stop()
  equal(listening, ['on', 'off'], 'and ends with the last reader, whatever handles it had followed')
  const again = mount()
  equal(listening, ['on', 'off', 'on'], 'a component that reads after that is listened for anew')
  again.bound.send({ type: 'INC' })
  await sys.settled()
  equal(again.bound.state.value.data.n, 2, 'and told')
  again.scope.stop()
})

// holds: package.binding-per-field
test('a binding tracks data fields separately for watchEffect and computed, and shares kernel values read-only', async (t) => {
  const { sys, useState, setup } = mounted(t)
  const fields = state()({
    data: { a: 0, b: 0, list: [1, 2, 3], late: 'first' },
    on: {
      B: (_e, { data }) => ({ data: { b: data.b + 1 } }),
      A: (_e, { data }) => ({ data: { a: data.a + 1 } }),
      LATE: (e) => ({ data: { late: e.value } }),
    },
  })
  const h = sys.start('s', fields)
  let readsA = 0
  let readsB = 0
  let readsList = 0
  let compA = 0
  let compB = 0
  let compList = 0
  const { scope, got } = setup(() => {
    const bound = useState('s')
    const byHandle = useState(() => h)
    const ca = computed(() => {
      compA += 1
      return bound.state.value.data.a
    })
    const cb = computed(() => {
      compB += 1
      return bound.state.value.data.b
    })
    const cl = computed(() => {
      compList += 1
      return byHandle.state.value?.data.list
    })
    watchEffect(() => {
      void bound.state.value.data.a
      readsA += 1
    })
    watchEffect(() => {
      void bound.state.value.data.b
      readsB += 1
    })
    watchEffect(() => {
      void byHandle.state.value?.data.list
      readsList += 1
    })
    return { bound, byHandle, ca, cb, cl }
  })
  t.after(() => scope.stop())
  equal([got.ca.value, got.cb.value, got.cl.value], [0, 0, [1, 2, 3]])
  await nextTick()

  // Appendix A.3: 5 updates to `b` cause zero needless runs of `a` or `list` (both watchEffect and computed)
  for (let i = 0; i < 5; i++) {
    await got.bound.send({ type: 'B' })
    await nextTick()
    equal(got.ca.value, 0)
    equal(got.cb.value, i + 1)
    equal(got.cl.value, [1, 2, 3])
  }
  equal([readsA, readsList, compA, compList], [1, 1, 1, 1], 'unchanged fields caused zero needless runs')
  equal([readsB, compB], [6, 6], 'changed field re-ran on every update')
  ok(got.bound.state.value.data.list === sys.read(h).data.list, 'field value is the exact kernel object (no proxy)')
  throws(() => {
    got.bound.state.value.data.a = 99
  }, TypeError)
  throws(() => {
    got.bound.state.value.data.newKey = 99
  }, TypeError)

  // Updating `a` triggers `a` without re-running `b` or `list`
  await got.bound.send({ type: 'A' })
  await nextTick()
  equal(got.ca.value, 1)
  equal([readsA, compA, readsB, readsList], [2, 2, 6, 1], 'updating a triggers only a')

  // `Object.keys` tracks key presence, not value changes of existing keys
  let keyRuns = 0
  const keyScope = effectScope()
  t.after(() => keyScope.stop())
  keyScope.run(() => {
    watchEffect(
      () => {
        void Object.keys(got.bound.state.value.data)
        keyRuns += 1
      },
      { flush: 'sync' },
    )
  })
  await got.bound.send({ type: 'B' })
  equal(keyRuns, 1, 'updating an existing field value does not re-run Object.keys(data)')

  // Stop & restart with both named and handle readers on the same address:
  // named reader keeps its last snapshot untouched (including unread fields) while handle reader sees undefined.
  await sys.stop(h)
  equal(got.bound.state.value.data.a, 1, 'named reader keeps last snapshot through stop')
  equal(got.bound.state.value.data.late, 'first', 'named reader can read previously-unread field after stop')
  equal(got.byHandle.state.value, undefined, 'handle reader sees undefined while stopped')
  sys.start('s', fields)
  await sys.settled()
  equal(got.bound.state.value.data.a, 0, 'named reader updates when the address starts again')
  equal(got.byHandle.state.value?.data.a, 0, 'handle reader updates when the address starts again')

  // A field read for the first time after a publication sees the current value, and tracks changes afterward
  await got.bound.send({ type: 'LATE', value: 'second' })
  await nextTick()
  equal(got.bound.state.value.data.late, 'second', 'unread field already holds the published value')
  let readsLate = 0
  const lateScope = effectScope()
  t.after(() => lateScope.stop())
  lateScope.run(() => {
    watchEffect(
      () => {
        void got.bound.state.value.data.late
        readsLate += 1
      },
      { flush: 'sync' },
    )
  })
  await got.bound.send({ type: 'B' })
  equal(readsLate, 1, 'late-read field ignores unrelated updates')
  await got.bound.send({ type: 'LATE', value: 'third' })
  equal([readsLate, got.bound.state.value.data.late], [2, 'third'], 'late-read field tracks its own updates')
})

// holds: package.binding-per-field
test('a binding tracks at, substate fields, pending work and armed timers independently of other fields', async (t) => {
  const clock = manualClock()
  const sys = system({ clock })
  t.after(() => sys.close())
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)

  const gates = new Map()
  const wait = (key) =>
    new Promise((resolve) => {
      gates.set(key, resolve)
    })

  const machine = state()({
    data: { note: 'init', tick: 0 },
    initial: 'idle',
    states: {
      idle: {
        on: { GO: () => ({ at: 'busy', data: { extra: 'yes' } }) },
      },
      busy: {
        data: { extra: '' },
        on: { BACK: () => ({ at: 'idle' }) },
      },
    },
    calls: ({ single, each, many }) => ({
      one: single({ work: () => wait('one') }),
      each: each({ work: (key) => wait(key) }),
      many: many({ work: (tag) => wait(tag) }),
    }),
    arms: {
      single: { after: 50, expired: () => {} },
      byKey: { each: true, after: 50, expired: () => {} },
    },
    on: {
      NOTE: (e) => ({ data: { note: e.note } }),
      CALL_ONE: (_e, { call }) => void call('one'),
      CALL_KEY: (e, { call }) => void call('each', e.key, e.key),
      CALL_MANY: (e, { call }) => void call('many', e.tag),
      ARM_ONE: (_e, { arm }) => void arm('single'),
      ARM_KEY: (e, { arm }) => void arm('byKey', e.key),
    },
  })
  sys.start('m', machine)

  const seenAt = []
  const seenExtra = []
  const seenHasExtra = []
  const seenHasOwnExtra = []
  const seenHasOwnArmedK1 = []
  const seenKeys = []
  const seenNote = []
  const seenPendingOne = []
  const seenPendingK1 = []
  const seenPendingMany = []
  const seenArmedOne = []
  const seenArmedK1 = []
  const scope = effectScope()
  t.after(() => scope.stop())
  const bound = scope.run(() =>
    app.runWithContext(() => {
      const b = useState('m')
      watchEffect(() => void seenAt.push(b.state.value.at), { flush: 'sync' })
      watchEffect(() => void seenExtra.push(b.state.value.data.extra), { flush: 'sync' })
      watchEffect(() => void seenHasExtra.push('extra' in b.state.value.data), { flush: 'sync' })
      watchEffect(() => void seenHasOwnExtra.push(Object.hasOwn(b.state.value.data, 'extra')), { flush: 'sync' })
      watchEffect(() => void seenHasOwnArmedK1.push(Object.hasOwn(b.state.value.armed.byKey, 'k1')), { flush: 'sync' })
      watchEffect(() => void seenKeys.push(Object.keys(b.state.value.data)), { flush: 'sync' })
      watchEffect(() => void seenNote.push(b.state.value.data.note), { flush: 'sync' })
      watchEffect(() => void seenPendingOne.push(b.state.value.pending.one), { flush: 'sync' })
      watchEffect(() => void seenPendingK1.push(b.state.value.pending.each.k1), { flush: 'sync' })
      watchEffect(() => void seenPendingMany.push(b.state.value.pending.many), { flush: 'sync' })
      watchEffect(() => void seenArmedOne.push(b.state.value.armed.single), { flush: 'sync' })
      watchEffect(() => void seenArmedK1.push(b.state.value.armed.byKey.k1), { flush: 'sync' })
      return b
    }),
  )

  equal(
    [
      seenAt,
      seenExtra,
      seenHasExtra,
      seenNote,
      seenPendingOne,
      seenPendingK1,
      seenPendingMany,
      seenArmedOne,
      seenArmedK1,
    ],
    [['idle'], [undefined], [false], ['init'], [false], [undefined], [0], [false], [undefined]],
  )
  equal(seenKeys, [['note', 'tick']])

  // Updating `note` re-runs only `seenNote`
  await bound.send({ type: 'NOTE', note: 'two' })
  equal(seenNote, ['init', 'two'])
  equal(
    [
      seenAt.length,
      seenExtra.length,
      seenHasExtra.length,
      seenKeys.length,
      seenPendingOne.length,
      seenPendingK1.length,
      seenPendingMany.length,
      seenArmedOne.length,
      seenArmedK1.length,
    ],
    [1, 1, 1, 1, 1, 1, 1, 1, 1],
    'data change does not re-run at, substate data, key-presence, pending, or armed readers',
  )

  // Moving to `busy` updates `at` and adds `extra`, without re-running `note`, `pending`, or `armed`
  await bound.send({ type: 'GO' })
  equal(seenAt, ['idle', 'busy'])
  equal(seenExtra, [undefined, 'yes'])
  equal(seenHasExtra, [false, true], '`in` reactively observed added substate field')
  equal(seenHasOwnExtra, [false, true], 'Object.hasOwn reactively observed added substate field')
  equal(seenKeys.length, 2, 'Object.keys reactively observed added substate field')
  equal(seenNote.length, 2, 'transition did not re-run unchanged root field reader')

  // Moving back removes `extra`
  await bound.send({ type: 'BACK' })
  equal(seenAt, ['idle', 'busy', 'idle'])
  equal(seenExtra, [undefined, 'yes', undefined])
  equal(seenHasExtra, [false, true, false], '`in` reactively observed removed substate field')
  equal(seenHasOwnExtra, [false, true, false], 'Object.hasOwn reactively observed removed substate field')
  equal(seenKeys.length, 3, 'Object.keys reactively observed removed substate field')
  equal('extra' in bound.state.value.data, false, 'removed substate field is deleted from the reactive data view')

  // Pending work: calling `each` for `k2` does not re-run `k1`, `one`, or `many`
  await bound.send({ type: 'CALL_KEY', key: 'k2' })
  equal(seenPendingK1, [undefined], 'unrelated key k2 did not re-run k1 reader')
  equal(seenPendingOne, [false], 'unrelated call did not re-run single call reader')
  equal(seenPendingMany, [0], 'unrelated call did not re-run many call reader')
  await bound.send({ type: 'CALL_KEY', key: 'k1' })
  equal(seenPendingK1, [undefined, true], 'k1 reader updated when k1 became pending')
  await bound.send({ type: 'CALL_ONE' })
  equal(seenPendingOne, [false, true], 'single call reader updated when pending')
  await bound.send({ type: 'CALL_MANY', tag: 'm1' })
  equal(seenPendingMany, [0, 1], 'many call reader updated count to 1')
  gates.get('k1')()
  gates.get('k2')()
  gates.get('one')()
  gates.get('m1')()
  await sys.settled()
  equal(seenPendingK1, [undefined, true, undefined], 'k1 cleared when k1 settled')
  equal(seenPendingOne, [false, true, false], 'single call cleared when settled')
  equal(seenPendingMany, [0, 1, 0], 'many call count returned to 0 when settled')

  // Armed timers: arming `byKey` for `k2` does not re-run `k1` or `single`
  await bound.send({ type: 'ARM_KEY', key: 'k2' })
  equal(seenArmedK1, [undefined], 'arming k2 did not re-run k1 reader')
  equal(seenArmedOne, [false], 'arming byKey did not re-run single timer reader')
  await bound.send({ type: 'ARM_KEY', key: 'k1' })
  equal(seenArmedK1, [undefined, true], 'k1 armed updated')
  await bound.send({ type: 'ARM_ONE' })
  equal(seenArmedOne, [false, true], 'single timer armed updated')
  clock.advance(50)
  await sys.settled()
  equal(seenArmedK1, [undefined, true, undefined], 'k1 timer disarmed on expiry')
  equal(seenHasOwnArmedK1, [false, true, false], 'Object.hasOwn(armed.byKey, k1) tracked key add and remove')
  equal(seenArmedOne, [false, true, false], 'single timer disarmed on expiry')
  equal(Object.getPrototypeOf(bound.state.value.pending), null, 'pending table has null prototype')
  equal(Object.getPrototypeOf(bound.state.value.pending.each), null, 'pending each table has null prototype')
  equal(Object.getPrototypeOf(bound.state.value.armed), null, 'armed table has null prototype')
  equal(Object.getPrototypeOf(bound.state.value.armed.byKey), null, 'armed each table has null prototype')
})

// holds: package.binding-per-field
test('Bound.send returns the promise from System.send and passes a failed commit to the caller', async (t) => {
  for (const mode of ['aborted', 'unknown']) {
    let fail = false
    const store = {
      watermark: false,
      step: (run) => {
        if (fail) return { kind: mode, why: new Error(`store ${mode}`) }
        run((fn) => fn())
        return { kind: 'committed', commit: 1 }
      },
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    }
    const defects = []
    const sys = system({ clock: manualClock(), store, onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    const { provide, useState } = vueBinding()
    const app = createApp({ render: () => null })
    provide(app, sys)
    const h = sys.start('c', counter)
    const scope = effectScope()
    t.after(() => scope.stop())
    const { byName, byHandle } = scope.run(() =>
      app.runWithContext(() => ({ byName: useState('c'), byHandle: useState(() => h) })),
    )

    await byName.send({ type: 'INC' })
    equal(byName.state.value.data.n, 1, 'named Bound.send resolves once the step has left')
    await byHandle.send({ type: 'INC' })
    equal(byHandle.state.value?.data.n, 2, 'handle Bound.send resolves once the step has left')

    fail = true
    await rejects(
      () => byName.send({ type: 'INC' }),
      (error) => error instanceof CommitFailed && error.kind === mode,
      `Bound.send rejects with CommitFailed(${mode}) when the commit fails`,
    )
    equal(defects.length, 1, 'failed commit reported one defect')
  }
})

// holds: package.binding-per-field
test('a binding updates atomically for sync watchers, supports Vue watch/isReactive, keeps kernel key order, and unwraps data sent back', async (t) => {
  const clock = manualClock()
  const defects = []
  const sys = system({ clock, onDefect: (d) => void defects.push(d.message) })
  t.after(() => sys.close())
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)

  const gates = new Map()
  const wait = (key) =>
    new Promise((resolve) => {
      gates.set(key, resolve)
    })

  const machine = state()({
    data: { a: 0, b: 0, saved: null },
    initial: 'idle',
    states: {
      idle: {
        on: {
          ENTER: () => ({ at: 'busy', data: { a: 1, b: 1, doc: { id: 'doc-1' } } }),
        },
      },
      busy: {
        data: { doc: { id: '' } },
        on: { LEAVE: () => ({ at: 'idle' }) },
      },
    },
    calls: ({ each }) => ({ each: each({ work: (key) => wait(key) }) }),
    arms: { byKey: { each: true, after: 50, expired: () => {} } },
    on: {
      BOTH: (_e, { data }) => ({ data: { a: data.a + 1, b: data.b + 1 } }),
      SAVE: (e) => ({ data: { saved: e.snapshot } }),
      ARM_KEY: (e, { arm }) => void arm('byKey', e.key),
      REARM_KEY: (e, { arm, data }) => (arm('byKey', e.key), { data: { a: data.a + 1 } }),
      CALL_KEY: (e, { call }) => void call('each', e.key, e.key),
    },
  })
  const h = sys.start('s', machine)

  const withinSeen = []
  const atWatchLog = []
  const pairs = []
  let dataWatchCount = 0
  let pendingWatchCount = 0
  let armedWatchCount = 0
  const armedKeySnapshots = []
  const scope = effectScope()
  t.after(() => scope.stop())
  const bound = scope.run(() =>
    app.runWithContext(() => {
      const b = useState('s')
      watchEffect(
        () => {
          if (within(b.state.value, 'busy')) withinSeen.push(b.state.value.data.doc.id)
          else withinSeen.push('idle')
        },
        { flush: 'sync' },
      )
      watch(
        () => b.state.value.at,
        (at) => void atWatchLog.push({ at, a: b.state.value.data.a }),
        { flush: 'sync' },
      )
      watchEffect(() => void pairs.push([b.state.value.data.a, b.state.value.data.b]), { flush: 'sync' })
      watch(b.state.value.data, () => void (dataWatchCount += 1), { flush: 'sync' })
      watch(b.state.value.pending, () => void (pendingWatchCount += 1), { flush: 'sync' })
      watch(b.state.value.armed, () => void (armedWatchCount += 1), { flush: 'sync' })
      watchEffect(() => void armedKeySnapshots.push(Object.keys(b.state.value.armed.byKey)), { flush: 'sync' })
      return b
    }),
  )

  // Vue reactivity flags and interoperability (`isProxy`, `isReadonly`, `toRaw`, `ref`, `reactive` including reassignment)
  equal(isReactive(bound.state.value), true, 'state view is reactive')
  equal(isReadonly(bound.state.value), true, 'state view is readonly')
  equal(isProxy(bound.state.value), true, 'state view is a Vue proxy')
  ok(toRaw(bound.state.value) === sys.read(h), 'toRaw(state) returns the exact current frozen kernel snapshot')
  equal(isReactive(bound.state.value.data), true, 'data view is reactive')
  equal(isReadonly(bound.state.value.data), true, 'data view is readonly')
  equal(isProxy(bound.state.value.data), true, 'data view is a Vue proxy')
  ok(toRaw(bound.state.value.data) === sys.read(h).data, 'toRaw(data) returns the exact current frozen kernel data')
  ok(ref(bound.state.value.data).value === bound.state.value.data, 'ref(data) does not double-wrap mirror proxy')
  ok(reactive({ d: bound.state.value.data }).d === bound.state.value.data, 'reactive({ d: data }) does not double-wrap')
  equal(isReactive(bound.state.value.pending), true, 'pending view is reactive')
  equal(isReadonly(bound.state.value.pending), true, 'pending view is readonly')
  equal(isReactive(bound.state.value.armed), true, 'armed view is reactive')
  equal(isReadonly(bound.state.value.armed), true, 'armed view is readonly')
  equal(isReactive(bound.state.value.armed.byKey), true, 'armed each view is reactive')
  equal(isReadonly(bound.state.value.armed.byKey), true, 'armed each view is readonly')

  const rState = ref(null)
  rState.value = bound.state.value
  const rStateReassign = ref(bound.state.value)
  const rPending = ref(null)
  rPending.value = bound.state.value.pending
  const rArmed = ref(null)
  rArmed.value = bound.state.value.armed
  const rx = reactive({ s: null, p: null, a: null })
  rx.s = bound.state.value
  rx.p = bound.state.value.pending
  rx.a = bound.state.value.armed
  const rxArr = reactive([])
  rxArr.push(bound.state.value)
  ok(rState.value === bound.state.value, 'ref.value = state preserves mirror proxy')
  ok(rPending.value === bound.state.value.pending, 'ref.value = pending preserves mirror proxy')
  ok(rArmed.value === bound.state.value.armed, 'ref.value = armed preserves mirror proxy')
  ok(rx.s === bound.state.value, 'reactive.s = state preserves mirror proxy')
  ok(rx.p === bound.state.value.pending, 'reactive.p = pending preserves mirror proxy')
  ok(rx.a === bound.state.value.armed, 'reactive.a = armed preserves mirror proxy')
  ok(rxArr[0] === bound.state.value, 'reactive([]).push(state) preserves mirror proxy')
  const rStateSeen = []
  scope.run(() => {
    watchEffect(() => void rStateSeen.push(rState.value.data.a), { flush: 'sync' })
  })
  equal(rStateSeen, [0])

  // Atomic transition + multi-field step: no torn state and no duplicate sync run
  await bound.send({ type: 'ENTER' })
  rStateReassign.value = bound.state.value
  equal(withinSeen, ['idle', 'doc-1'], 'within() never sees at=busy before substate doc is installed')
  equal(atWatchLog, [{ at: 'busy', a: 1 }], 'watch(at) sees the new step data, never stale')
  equal(
    pairs,
    [
      [0, 0],
      [1, 1],
    ],
    'multi-field sync watcher runs once with atomic values',
  )
  ok(dataWatchCount >= 1, 'watch(bound.state.value.data) fires on data change')

  await bound.send({ type: 'BOTH' })
  equal(rStateSeen, [0, 1, 2], 'state mirror assigned to ref stays reactive across subsequent steps')
  equal(rStateReassign.value.data.a, 2, 'reassigned ref(state) keeps tracking live updates')
  equal(rx.s.data.a, 2, 'state mirror assigned to reactive object stays reactive')
  equal(rxArr[0].data.a, 2, 'state mirror pushed to reactive array stays reactive')
  equal(
    pairs,
    [
      [0, 0],
      [1, 1],
      [2, 2],
    ],
    'two-field atomic step produces no torn pair or duplicate sync run',
  )
  await bound.send({ type: 'LEAVE' })
  equal(withinSeen, ['idle', 'doc-1', 'idle'])

  // Passing bound.state.value.data, whole state, ref(data).value, arrays with mirror proxies, and cyclic payloads into Bound.send
  const expectedData = sys.read(h).data
  await bound.send({ type: 'SAVE', snapshot: bound.state.value.data })
  equal(bound.state.value.data.saved, expectedData, 'Bound.send accepts bound.state.value.data as-is')
  const expectedWhole = sys.read(h)
  await bound.send({ type: 'SAVE', snapshot: bound.state.value })
  equal(bound.state.value.data.saved, expectedWhole, 'Bound.send accepts bound.state.value as-is')
  const expectedInArr = sys.read(h).data
  await bound.send({ type: 'SAVE', snapshot: [bound.state.value.data] })
  equal(bound.state.value.data.saved, [expectedInArr], 'Bound.send unwraps mirror proxies inside arrays')
  const expectedFromRef = sys.read(h).data
  await bound.send({ type: 'SAVE', snapshot: ref(bound.state.value.data).value })
  equal(bound.state.value.data.saved, expectedFromRef, 'Bound.send accepts ref(bound.state.value.data).value')
  const expectedFromRo = sys.read(h).data
  await bound.send({ type: 'SAVE', snapshot: readonly(bound.state.value.data) })
  equal(bound.state.value.data.saved, expectedFromRo, 'Bound.send accepts readonly(bound.state.value.data)')
  const expectedFromSro = sys.read(h).data
  await bound.send({ type: 'SAVE', snapshot: shallowReadonly(bound.state.value.data) })
  equal(bound.state.value.data.saved, expectedFromSro, 'Bound.send accepts shallowReadonly(bound.state.value.data)')
  const plainOwnRaw = { __v_raw: bound.state.value.data, tag: 'keep-me' }
  const expectedOwnRawData = sys.read(h).data
  await bound.send({ type: 'SAVE', snapshot: plainOwnRaw })
  equal(
    bound.state.value.data.saved,
    { __v_raw: expectedOwnRawData, tag: 'keep-me' },
    'plain own { __v_raw } is not collapsed',
  )

  // `readonly(data)` still unwraps cleanly even when state data itself owns a truthy or falsy `__v_raw` field
  const sVraw = state()({
    data: { __v_raw: 'user-val', n: 1, saved: null },
    on: { SAVE: (e) => ({ data: { saved: e.snapshot } }) },
  })
  const hVraw = sys.start('vraw', sVraw)
  const vrawScope = effectScope()
  t.after(() => vrawScope.stop())
  const bVraw = vrawScope.run(() => app.runWithContext(() => useState('vraw')))
  const expectedVrawData = sys.read(hVraw).data
  await bVraw.send({ type: 'SAVE', snapshot: readonly(bVraw.state.value.data) })
  equal(bVraw.state.value.data.saved, expectedVrawData, 'readonly(data) unwraps when data owns truthy __v_raw')

  const sVrawFalsy = state()({
    data: { __v_raw: '', n: 1, saved: null },
    on: { SAVE: (e) => ({ data: { saved: e.snapshot } }) },
  })
  const hVrawFalsy = sys.start('vrawFalsy', sVrawFalsy)
  const bVrawFalsy = vrawScope.run(() => app.runWithContext(() => useState('vrawFalsy')))
  const expectedVrawFalsyData = sys.read(hVrawFalsy).data
  const roVrawFalsy = readonly(bVrawFalsy.state.value.data)
  ok(roVrawFalsy !== bVrawFalsy.state.value.data, 'Vue wraps mirror proxy in readonly when data owns falsy __v_raw')
  await bVrawFalsy.send({ type: 'SAVE', snapshot: roVrawFalsy })
  equal(
    bVrawFalsy.state.value.data.saved,
    expectedVrawFalsyData,
    'readonly(data) wrapper unwraps when data owns falsy __v_raw',
  )

  const expectedNullProtoData = sys.read(h).data
  const nullProtoBox = Object.create(null)
  nullProtoBox.d = bound.state.value.data
  await bound.send({ type: 'SAVE', snapshot: nullProtoBox })
  equal(
    Object.getPrototypeOf(bound.state.value.data.saved),
    null,
    'null-prototype container holding a mirror proxy preserves null prototype',
  )
  equal(
    bound.state.value.data.saved.d,
    expectedNullProtoData,
    'mirror proxy inside null-prototype container is unwrapped',
  )
  equal(
    defects,
    [],
    'sending mirror proxies, arrays, refs, readonly wrappers and null-prototype containers raises no defect',
  )

  // Non-plain objects and cycles are handed through unwrap without invoking prototype getters/traps or hanging, and refused by the kernel
  const savedBeforeNonPlain = sys.read(h).data.saved
  class MyArr extends Array {}
  const sub = new MyArr()
  sub.push(42)
  await bound.send({ type: 'SAVE', snapshot: { d: bound.state.value.data, sub } })
  ok(
    defects.at(-1)?.includes('snapshot.sub') && defects.at(-1)?.includes('MyArr'),
    'Array subclass is refused by kernel',
  )

  let protoRawCalls = 0
  const protoWithGetter = Object.defineProperty({}, '__v_raw', {
    get() {
      protoRawCalls += 1
      throw new Error('boom from prototype __v_raw')
    },
  })
  const opaqueWithProtoGetter = Object.create(protoWithGetter)
  await bound.send({ type: 'SAVE', snapshot: opaqueWithProtoGetter })
  equal(protoRawCalls, 0, 'prototype __v_raw getter is never invoked by unwrap')
  ok(defects.at(-1)?.includes('snapshot'), 'non-plain object with prototype __v_raw is refused by kernel')

  const customWithProtoRaw = Object.create({ __v_raw: bound.state.value.data })
  customWithProtoRaw.tag = 'keep-me'
  await bound.send({ type: 'SAVE', snapshot: customWithProtoRaw })
  ok(defects.at(-1)?.includes('snapshot'), 'non-plain object with prototype __v_raw is never collapsed and refused')

  class Opaque {}
  let opaqueGetCalls = 0
  const opaqueProxy = new Proxy(new Opaque(), {
    get() {
      opaqueGetCalls += 1
      throw new Error('opaque proxy get should not be called')
    },
  })
  await bound.send({ type: 'SAVE', snapshot: opaqueProxy })
  equal(opaqueGetCalls, 0, 'opaque Proxy get trap is never invoked by unwrap')
  ok(
    defects.at(-1)?.includes('snapshot') && defects.at(-1)?.includes('Opaque'),
    'opaque Proxy is refused without invoking get',
  )

  const cycPlain = { type: 'SAVE', snapshot: { n: 1 } }
  cycPlain.snapshot.self = cycPlain.snapshot
  await bound.send(cycPlain)
  ok(
    defects.at(-1)?.includes('snapshot.self') && defects.at(-1)?.includes('holds itself'),
    'plain cycle is refused by kernel',
  )

  const cycWithProxy = { type: 'SAVE', snapshot: { d: bound.state.value.data } }
  cycWithProxy.snapshot.self = cycWithProxy.snapshot
  await bound.send(cycWithProxy)
  ok(
    defects.at(-1)?.includes('snapshot.self') && defects.at(-1)?.includes('holds itself'),
    'cycle holding mirror proxy does not loop in unwrap and is refused by kernel',
  )
  equal(sys.read(h).data.saved, savedBeforeNonPlain, 'none of the refused non-plain or cyclic payloads altered state')
  defects.length = 0

  // Accessor descriptors before/after a mirror proxy and on arrays are preserved without invoking getters (kernel refuses them)
  let getterCalled = 0
  const objBefore = { type: 'SAVE' }
  Object.defineProperty(objBefore, 'g', {
    enumerable: true,
    configurable: true,
    get() {
      getterCalled += 1
      return 1
    },
  })
  objBefore.d = bound.state.value.data
  await bound.send(objBefore)
  equal(getterCalled, 0, 'object getter before a mirror proxy is never invoked by unwrap')
  equal(defects.length, 1, 'kernel still refuses object getter placed before a mirror proxy')
  ok(defects[0].includes('reads g through a getter'), `defect names getter g (got ${defects[0]})`)

  const objAfter = { type: 'SAVE', d: bound.state.value.data }
  Object.defineProperty(objAfter, 'g', {
    enumerable: true,
    configurable: true,
    get() {
      getterCalled += 1
      return 1
    },
  })
  await bound.send(objAfter)
  equal(getterCalled, 0, 'object getter after a mirror proxy is never invoked by unwrap')
  equal(defects.length, 2, 'kernel still refuses object getter placed after a mirror proxy')
  ok(defects[1].includes('reads g through a getter'), `defect names getter g (got ${defects[1]})`)

  const arrWithGetter = [bound.state.value.data]
  Object.defineProperty(arrWithGetter, 1, {
    enumerable: true,
    configurable: true,
    get() {
      getterCalled += 1
      return 42
    },
  })
  await bound.send({ type: 'SAVE', snapshot: arrWithGetter })
  equal(getterCalled, 0, 'array element getter beside a mirror proxy is never invoked by unwrap')
  equal(defects.length, 3, 'kernel still refuses array element getter beside a mirror proxy')
  ok(defects[2].includes('reads 1 through a getter'), `defect names array index 1 (got ${defects[2]})`)

  let ownRawGetterCalls = 0
  const ownRawGetterObj = Object.defineProperty({ tag: 1 }, '__v_raw', {
    enumerable: true,
    configurable: true,
    get() {
      ownRawGetterCalls += 1
      return bound.state.value.data
    },
  })
  await bound.send({ type: 'SAVE', snapshot: ownRawGetterObj })
  equal(ownRawGetterCalls, 0, 'own __v_raw getter is never invoked by unwrap')
  equal(defects.length, 4, 'kernel still refuses object with own __v_raw getter')
  ok(defects[3].includes('reads __v_raw through a getter'), `defect names getter __v_raw (got ${defects[3]})`)
  defects.length = 0

  // Key order matches kernel (`Reflect.ownKeys`): array indices smallest-first, re-armed keys moved to end
  await bound.send({ type: 'ARM_KEY', key: 'a' })
  await bound.send({ type: 'ARM_KEY', key: 'b' })
  await bound.send({ type: 'REARM_KEY', key: 'a' })
  equal(Object.keys(sys.read(h).armed.byKey), ['b', 'a'], 'kernel snapshot moved re-armed key a to the end')
  equal(armedKeySnapshots.at(-1), ['b', 'a'], 'Object.keys(armed.byKey) tracked length-preserving key reorder')
  await bound.send({ type: 'ARM_KEY', key: '10' })
  await bound.send({ type: 'ARM_KEY', key: '2' })
  equal(
    Object.keys(bound.state.value.armed.byKey),
    Object.keys(sys.read(h).armed.byKey),
    'armed.byKey key order matches kernel snapshot exactly',
  )
  equal(Object.keys(bound.state.value.armed.byKey), ['2', '10', 'b', 'a'])
  equal(armedKeySnapshots.at(-1), ['2', '10', 'b', 'a'], 'Object.keys(armed.byKey) tracked key reorders')
  equal(rArmed.value.byKey.a, true, 'armed mirror assigned to ref stays reactive')
  equal(rx.a.byKey.b, true, 'armed mirror assigned to reactive object stays reactive')
  ok(armedWatchCount >= 1, 'watch(bound.state.value.armed) traverses nested byKey changes')

  await bound.send({ type: 'CALL_KEY', key: 'a' })
  await bound.send({ type: 'CALL_KEY', key: 'b' })
  await bound.send({ type: 'CALL_KEY', key: '10' })
  await bound.send({ type: 'CALL_KEY', key: '2' })
  equal(
    Object.keys(bound.state.value.pending.each),
    Object.keys(sys.read(h).pending.each),
    'pending.each key order matches kernel snapshot exactly',
  )
  equal(Object.keys(bound.state.value.pending.each), ['2', '10', 'a', 'b'])
  equal(rPending.value.each.a, true, 'pending mirror assigned to ref stays reactive')
  equal(rx.p.each.b, true, 'pending mirror assigned to reactive object stays reactive')
  ok(pendingWatchCount >= 1, 'watch(bound.state.value.pending) traverses nested each changes')
  for (const done of gates.values()) done()
  await sys.settled()
  equal(defects, [], 'no defects')
})

// holds: package.binding-per-field
test('unmounting a child reader does not retain replaced field values while another reader stays mounted', async (t) => {
  const { sys, useState, setup } = mounted(t)
  const holder = state()({
    data: { keep: 1, big: null },
    on: {
      SET: (e) => ({ data: { big: e.big } }),
      CLEAR: () => ({ data: { big: null } }),
    },
  })
  const h = sys.start('h', holder)
  const putBig = async () => {
    const big = { payload: 'x'.repeat(1024) }
    await sys.send(h, { type: 'SET', big })
    return new WeakRef(big)
  }
  const wrBig = await putBig()

  const root = setup(() => {
    const b = useState('h')
    watchEffect(() => void b.state.value.data.keep, { flush: 'sync' })
    return b
  })
  t.after(() => root.scope.stop())

  const mountAndUnmountChild = () => {
    const child = setup(() => {
      const b = useState('h')
      watchEffect(() => void b.state.value.data.big, { flush: 'sync' })
      return b
    })
    ok(child.got.state.value.data.big !== null, 'child read the big field before unmounting')
    child.scope.stop()
  }
  mountAndUnmountChild()

  await sys.send(h, { type: 'CLEAR' })
  equal(
    await stillHeld([wrBig]),
    0,
    'cleared field value is collected after child unmounts even while root stays mounted',
  )
})

// holds: package.binding-per-field
test('an effect that sends without reading state does not track mirror version or re-run on unrelated steps', async (t) => {
  const { sys, useState, setup } = mounted(t)
  const machine = state()({
    data: { q: '', other: 0 },
    on: {
      SET_Q: (e) => ({ data: { q: e.q } }),
      OTHER: (_e, { data }) => ({ data: { other: data.other + 1 } }),
    },
  })
  const h = sys.start('s', machine)
  const q = ref('first')
  let syncRuns = 0
  let preRuns = 0
  const { scope } = setup(() => {
    const bound = useState('s')
    watchEffect(
      () => {
        syncRuns += 1
        void bound.send({ type: 'SET_Q', q: q.value })
      },
      { flush: 'sync' },
    )
    watchEffect(() => {
      preRuns += 1
      void bound.send({ type: 'SET_Q', q: q.value })
    })
    return bound
  })
  t.after(() => scope.stop())

  equal(syncRuns, 1, 'sync effect ran once on setup')
  equal(preRuns, 1, 'pre effect ran once on setup')
  for (let i = 0; i < 7; i++) await sys.send(h, { type: 'OTHER' })
  await nextTick()
  equal(syncRuns, 1, 'sync effect did not re-run across 7 unrelated steps')
  equal(preRuns, 1, 'pre effect did not re-run across 7 unrelated steps')

  q.value = 'second'
  await nextTick()
  equal(syncRuns, 2, 'sync effect ran once when its own ref q changed')
  equal(preRuns, 2, 'pre effect ran once when its own ref q changed')
  for (let i = 0; i < 5; i++) await sys.send(h, { type: 'OTHER' })
  await nextTick()
  equal(syncRuns, 2, 'sync effect did not re-run across 5 more unrelated steps')
  equal(preRuns, 2, 'pre effect did not re-run across 5 more unrelated steps')
  equal(sys.read(h)?.data.q, 'second')
  equal(sys.read(h)?.data.other, 12)
})

// holds: package.binding-per-field
test('deep watch, field getter watch, and toRaw(container) for System.send and structuredClone all work as documented', async (t) => {
  const clock = manualClock()
  const defects = []
  const sys = system({ clock, onDefect: (d) => void defects.push(d.message) })
  t.after(() => sys.close())
  const { provide, useState } = vueBinding()
  const app = createApp({ render: () => null })
  provide(app, sys)

  const gates = new Map()
  const machine = state()({
    data: { a: 0, b: 0, saved: null },
    initial: 'idle',
    states: {
      idle: { on: { GO: () => ({ at: 'busy' }) } },
      busy: { on: { BACK: () => ({ at: 'idle' }) } },
    },
    calls: ({ each }) => ({
      each: each({
        work: (key) =>
          new Promise((resolve) => {
            gates.set(key, resolve)
          }),
      }),
    }),
    arms: { byKey: { each: true, after: 50, expired: () => {} } },
    on: {
      INC_A: (_e, { data }) => ({ data: { a: data.a + 1 } }),
      INC_B: (_e, { data }) => ({ data: { b: data.b + 1 } }),
      TAKE: (e) => ({ data: { saved: e.payload } }),
      CALL_KEY: (e, { call }) => void call('each', e.key, e.key),
      ARM_KEY: (e, { arm }) => void arm('byKey', e.key),
    },
  })
  const h = sys.start('s', machine)
  await sys.send(h, { type: 'CALL_KEY', key: 'k1' })
  await sys.send(h, { type: 'ARM_KEY', key: 't1' })

  let deepStateRuns = 0
  let deepDataRuns = 0
  let fieldARuns = 0
  const scope = effectScope()
  t.after(() => scope.stop())
  const bound = scope.run(() =>
    app.runWithContext(() => {
      const b = useState('s')
      watch(b.state, () => void (deepStateRuns += 1), { deep: true, flush: 'sync' })
      watch(
        () => b.state.value.data,
        () => void (deepDataRuns += 1),
        { deep: true, flush: 'sync' },
      )
      watch(
        () => b.state.value.data.a,
        () => void (fieldARuns += 1),
        { flush: 'sync' },
      )
      return b
    }),
  )

  await sys.send(h, { type: 'INC_B' })
  equal(fieldARuns, 0, 'field getter for data.a did not fire on INC_B')
  equal(deepDataRuns, 1, 'deep watch on data fired on INC_B')
  equal(deepStateRuns, 1, 'deep watch on state fired on INC_B')

  await sys.send(h, { type: 'INC_A' })
  equal(fieldARuns, 1, 'field getter for data.a fired on INC_A')
  equal(deepDataRuns, 2, 'deep watch on data fired on INC_A')
  equal(deepStateRuns, 2, 'deep watch on state fired on INC_A')

  await sys.send(h, { type: 'GO' })
  equal(fieldARuns, 1, 'field getter for data.a did not fire on state move')
  equal(deepStateRuns, 3, 'deep watch on state fired on state move')

  // toRaw unwraps every mirror container to its exact frozen kernel object, safe for structuredClone and raw sys.send
  const rawState = toRaw(bound.state.value)
  const rawData = toRaw(bound.state.value.data)
  const rawPending = toRaw(bound.state.value.pending)
  const rawPendingEach = toRaw(bound.state.value.pending.each)
  const rawArmed = toRaw(bound.state.value.armed)
  const rawArmedByKey = toRaw(bound.state.value.armed.byKey)

  const kernelSnap = sys.read(h)
  ok(rawState === kernelSnap && Object.isFrozen(rawState), 'toRaw(state.value) is the frozen kernel snapshot')
  ok(rawData === kernelSnap.data && Object.isFrozen(rawData), 'toRaw(state.value.data) is the frozen kernel data')
  ok(rawPending === kernelSnap.pending && Object.isFrozen(rawPending), 'toRaw(pending) is the frozen kernel pending')
  ok(
    rawPendingEach === kernelSnap.pending.each && Object.isFrozen(rawPendingEach),
    'toRaw(pending.each) is the frozen kernel per-key pending table',
  )
  ok(rawArmed === kernelSnap.armed && Object.isFrozen(rawArmed), 'toRaw(armed) is the frozen kernel armed')
  ok(
    rawArmedByKey === kernelSnap.armed.byKey && Object.isFrozen(rawArmedByKey),
    'toRaw(armed.byKey) is the frozen kernel per-key armed table',
  )

  equal(structuredClone(rawState).data.a, 1)
  equal(structuredClone(rawData).b, 1)
  equal(structuredClone(rawPending).each.k1, true)
  equal(structuredClone(rawPendingEach).k1, true)
  equal(structuredClone(rawArmed).byKey.t1, true)
  equal(structuredClone(rawArmedByKey).t1, true)

  for (const [label, payload] of [
    ['state', rawState],
    ['data', rawData],
    ['pending', rawPending],
    ['pending.each', rawPendingEach],
    ['armed', rawArmed],
    ['armed.byKey', rawArmedByKey],
  ]) {
    await sys.send(h, { type: 'TAKE', payload })
    equal(sys.read(h)?.data.saved, payload, `raw sys.send accepts toRaw(${label}) with no defects`)
  }
  equal(defects, [], 'no defects from raw sys.send with toRaw containers')

  // Even when data or a per-key table owns a `__v_raw` key, `toRaw(bound.state.value)` always returns the frozen kernel snapshot
  const rawKeyMachine = state()({
    data: { __v_raw: 'mine', saved: null },
    calls: ({ each }) => ({
      each: each({
        work: (key) =>
          new Promise((resolve) => {
            gates.set(`raw:${key}`, resolve)
          }),
      }),
    }),
    on: {
      CALL_KEY: (e, { call }) => void call('each', e.key, e.key),
      TAKE: (e) => ({ data: { saved: e.payload } }),
    },
  })
  const hRaw = sys.start('s-raw', rawKeyMachine)
  await sys.send(hRaw, { type: 'CALL_KEY', key: '__v_raw' })
  const bRaw = scope.run(() => app.runWithContext(() => useState('s-raw')))
  equal(bRaw.state.value.data.__v_raw, 'mine', 'data mirror proxy yields to its own __v_raw data field')
  equal(bRaw.state.value.pending.each.__v_raw, true, 'per-key pending mirror proxy yields to its own __v_raw key')
  const snapFromRoot = toRaw(bRaw.state.value)
  ok(snapFromRoot === sys.read(hRaw) && Object.isFrozen(snapFromRoot), 'toRaw(state.value) ignores child __v_raw keys')
  ok(
    snapFromRoot.data === sys.read(hRaw).data && Object.isFrozen(snapFromRoot.data),
    'toRaw(state.value).data is the frozen kernel data even when data owns __v_raw',
  )
  ok(
    snapFromRoot.pending.each === sys.read(hRaw).pending.each && Object.isFrozen(snapFromRoot.pending.each),
    'toRaw(state.value).pending.each is the frozen kernel table even when key is __v_raw',
  )
  equal(structuredClone(snapFromRoot.data).__v_raw, 'mine')
  equal(structuredClone(snapFromRoot.pending.each).__v_raw, true)
  await sys.send(hRaw, { type: 'TAKE', payload: snapFromRoot.data })
  equal(sys.read(hRaw)?.data.saved, snapFromRoot.data, 'raw sys.send accepts toRaw(state.value).data with own __v_raw')
  equal(defects, [], 'no defects when using toRaw(state.value) with own __v_raw keys')

  for (const done of gates.values()) done()
  await sys.settled()
})

// holds: package.binding-per-field
test('handle-form and named-form bindings avoid spurious ref tracking while switching atomically and safely under re-entrancy', async (t) => {
  const { sys, useState, app } = mounted(t)
  const item = state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const parent = state()({
    data: { keys: ['k1', 'k2', 'k3'] },
    starts: (start) => ({
      item: start({ each: 'keys', state: item }),
    }),
  })
  const pHandle = sys.start('p', parent)

  const scope = effectScope()
  t.after(() => scope.stop())

  // R9-1 (1): effect that writes `which` must NOT track `held` inside handle-form sync watcher
  const src = ref('k1')
  const which = ref('k1')
  const b = scope.run(() => app.runWithContext(() => useState('p')))
  const kid = scope.run(() => app.runWithContext(() => useState(() => b.child('item', which.value))))
  let writerRuns = 0
  const trackedTargets = []
  scope.run(() => {
    watchEffect(
      () => {
        writerRuns += 1
        which.value = src.value
      },
      { flush: 'sync', onTrack: (e) => void trackedTargets.push(e.target) },
    )
  })
  src.value = 'k2'
  equal(writerRuns, 2, 'writer effect ran initially and once when src changed')
  ok(
    trackedTargets.every((target) => target === src),
    `writer effect must track only src (tracked ${trackedTargets.length} entries)`,
  )
  // Another writer updates `which` directly: the writer effect must NOT re-run or overwrite it
  which.value = 'k3'
  equal(writerRuns, 2, 'changing which externally does not re-run writer effect')
  equal(which.value, 'k3', 'external write to which is preserved')

  // R9-1 (2): calling useState(handle) first inside a running effect must NOT track `held`
  const target = ref('k1')
  let handleSetupRuns = 0
  scope.run(() => {
    watchEffect(
      () => {
        handleSetupRuns += 1
        app.runWithContext(() => useState(() => b.child('item', target.value)))
      },
      { flush: 'sync' },
    )
  })
  target.value = 'k2'
  equal(handleSetupRuns, 1, 'changing handle target does not re-run effect that called useState(handle)')

  // R9-1 (audit): calling useState(name) first inside a running effect must NOT track `box`
  const named = state()({ data: { v: 1 } })
  const nh = sys.start('named-setup', named)
  let namedSetupRuns = 0
  scope.run(() => {
    watchEffect(
      () => {
        namedSetupRuns += 1
        app.runWithContext(() => useState('named-setup'))
      },
      { flush: 'sync' },
    )
  })
  await sys.stop(nh)
  sys.start('named-setup', named)
  equal(namedSetupRuns, 1, 'stopping and restarting a named state does not re-run effect that called useState(name)')

  // R9-2: handle-form bound.send tracks nothing; bound.child follows resolved target changes for chained useState/computed
  // without tracking extraneous reactive dependencies in the handle getter when the resolved address is unchanged
  const leafDef = state()({
    data: { label: 'init', hits: 0 },
    on: {
      LABEL: (e) => ({ data: { label: e.label } }),
      HIT: (_e, { data }) => ({ data: { hits: data.hits + 1 } }),
    },
  })
  const midDef = state()({
    data: { n: 0 },
    starts: (start) => ({ leaf: start({ state: leafDef }) }),
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const topDef = state()({
    data: { keys: ['k1', 'k2'] },
    starts: (start) => ({ mid: start({ each: 'keys', state: midDef }) }),
  })
  const topHandle = sys.start('top', topDef)
  await sys.send(sys.at('top/mid/k1/leaf'), { type: 'LABEL', label: 'from-k1' })
  await sys.send(sys.at('top/mid/k2/leaf'), { type: 'LABEL', label: 'from-k2' })
  const topBound = scope.run(() => app.runWithContext(() => useState('top')))

  const sendTarget = ref('k1')
  const noise = ref(0)
  const mid = scope.run(() =>
    app.runWithContext(() =>
      useState(() => {
        void noise.value
        return topBound.child('mid', sendTarget.value)
      }),
    ),
  )
  const leaf = scope.run(() => app.runWithContext(() => useState(() => mid.child('leaf'))))
  const compHandle = scope.run(() => computed(() => mid.child('leaf')))
  let sendRuns = 0
  let childRuns = 0
  let compReads = []
  scope.run(() => {
    watchEffect(
      () => {
        sendRuns += 1
        void mid.send({ type: 'INC' })
      },
      { flush: 'sync' },
    )
    watchEffect(
      () => {
        childRuns += 1
        compReads.push(compHandle.value.ref)
      },
      { flush: 'sync' },
    )
  })
  await sys.settled()
  equal(sendRuns, 1)
  equal(childRuns, 1)
  equal(compReads, ['top/mid/k1/leaf'])
  equal(leaf.state.value?.data.label, 'from-k1')
  equal(sys.read(topBound.child('mid', 'k1'))?.data.n, 1)
  equal(sys.read(topBound.child('mid', 'k2'))?.data.n, 0)

  // Changing an extraneous reactive dep in mid's getter while the resolved ref stays 'top/mid/k1' does not re-run child or send
  noise.value = 1
  equal(sendRuns, 1, 'extraneous getter dep does not re-run effect calling mid.send')
  equal(childRuns, 1, 'extraneous getter dep does not re-run effect reading mid.child when ref is unchanged')

  // Switching mid's target does NOT re-run mid.send effect, DOES update chained leaf & computed(mid.child)
  sendTarget.value = 'k2'
  await sys.settled()
  equal(sendRuns, 1, 'changing handle source does not re-run effect that only called mid.send')
  equal(sys.read(topBound.child('mid', 'k2'))?.data.n, 0, 'k2 did not receive a spurious INC')
  equal(childRuns, 2, 'chained computed(mid.child) follows target change')
  equal(compReads, ['top/mid/k1/leaf', 'top/mid/k2/leaf'])
  equal(leaf.state.value?.data.label, 'from-k2', 'chained useState(() => mid.child("leaf")) follows target change')
  await leaf.send({ type: 'HIT' })
  equal(sys.read(sys.at('top/mid/k1/leaf'))?.data.hits, 0, 'leaf.send did not hit old k1 leaf')
  equal(sys.read(sys.at('top/mid/k2/leaf'))?.data.hits, 1, 'leaf.send reached new k2 leaf')

  // Explicit send after target changed does reach k2
  await mid.send({ type: 'INC' })
  equal(sys.read(topBound.child('mid', 'k2'))?.data.n, 1, 'explicit send after target change reaches k2')
  equal(kid.state.value?.data.n, 0)

  // Atomic target switch & re-entrancy: even when a parent flush:'pre' effect subscribes to mid.state or
  // computed(() => mid.child('leaf')) BEFORE leaf = useState(() => mid.child('leaf')) mounts, sync watchers
  // reading mid.state + mid.child + leaf.state see distinct k1/k2 values atomically in one run with no torn pair
  await sys.send(topBound.child('mid', 'k2'), { type: 'INC' })
  // Now k1.n === 1, k2.n === 2 (distinct values so any mid.state vs leaf.state tear is visible)
  const atomicTarget = ref('k1')
  const midA = scope.run(() => app.runWithContext(() => useState(() => topBound.child('mid', atomicTarget.value))))
  const preChildComp = scope.run(() => computed(() => midA.child('leaf')))
  scope.run(() => {
    watchEffect(() => {
      void midA.state.value?.data.n
      void preChildComp.value.ref
    })
  })
  const leafA = scope.run(() => app.runWithContext(() => useState(() => midA.child('leaf'))))
  // Also test a sync watcher registered BEFORE a second chained leaf mounts (so it runs ahead of leafB's sync effect)
  let leafB
  const seenBeforeLeaf = []
  scope.run(() => {
    watchEffect(
      () => {
        seenBeforeLeaf.push({
          midN: midA.state.value?.data.n,
          leafLabel: leafB?.state.value?.data.label,
        })
      },
      { flush: 'sync' },
    )
  })
  leafB = scope.run(() => app.runWithContext(() => useState(() => midA.child('leaf'))))
  // Trigger one read so seenBeforeLeaf now observes leafB.state as well
  const seenAtomic = []
  scope.run(() => {
    watchEffect(
      () => {
        seenAtomic.push({
          midN: midA.state.value?.data.n,
          childRef: preChildComp.value.ref,
          leafLabel: leafA.state.value?.data.label,
        })
      },
      { flush: 'sync' },
    )
  })
  atomicTarget.value = 'k2'
  equal(
    seenAtomic,
    [
      { midN: 1, childRef: 'top/mid/k1/leaf', leafLabel: 'from-k1' },
      { midN: 2, childRef: 'top/mid/k2/leaf', leafLabel: 'from-k2' },
    ],
    'sync watcher reading mid.state + computed(mid.child) + leaf.state switches atomically in one run even when parent subscribed first',
  )
  equal(
    seenBeforeLeaf,
    [
      { midN: 1, leafLabel: undefined },
      { midN: 2, leafLabel: 'from-k2' },
    ],
    'sync watcher registered ahead of chained leaf still reads k2 leaf atomically via pull-based switchTo',
  )

  // Re-entrant scope.stop(), post-dispose state reads, and synchronous old-target release:
  // Track active system.subscribe listeners to verify zero leaks and no double-disposal of sibling readers
  let activeSubs = 0
  const trackedSys = {
    ...sys,
    subscribe(listener) {
      activeSubs += 1
      const off = sys.subscribe(listener)
      return () => {
        activeSubs -= 1
        off()
      }
    },
  }
  const trackedApp = createApp({ render: () => null })
  const trackedBinding = vueBinding()
  trackedBinding.provide(trackedApp, trackedSys)
  const trackedUseState = trackedBinding.useState

  // (1) Re-entrant scope.stop() during target switch + post-dispose state.value read must not double-dispose a sibling or leak
  const switchKey = ref('k1')
  const scopeSibling = effectScope()
  const scopeStopper = effectScope()
  const sib = scopeSibling.run(() =>
    trackedApp.runWithContext(() => trackedUseState(() => topBound.child('mid', 'k1'))),
  )
  const stopper = scopeStopper.run(() =>
    trackedApp.runWithContext(() => trackedUseState(() => topBound.child('mid', switchKey.value))),
  )
  scopeStopper.run(() => {
    watchEffect(
      () => {
        if (stopper.child('leaf').ref === 'top/mid/k2/leaf') scopeStopper.stop()
      },
      { flush: 'sync' },
    )
  })
  switchKey.value = 'k2'
  // Reading stopper.state.value after its scope stopped must NOT re-subscribe to k2 or double-dispose k1
  void stopper.state.value
  await sys.send(topBound.child('mid', 'k1'), { type: 'INC' })
  equal(sib.state.value?.data.n, 2, 'sibling reader on k1 remains live after stopper unmounted during switch')
  scopeSibling.stop()
  equal(activeSubs, 0, 'all tracked subscriptions released after sibling and stopper unmount')

  // (2) Stopping a binding on k1 while a sibling holds k1, switching key -> k2, and reading disposed state.value
  const postKey = ref('k1')
  const postSibScope = effectScope()
  const postDispScope = effectScope()
  const postSib = postSibScope.run(() =>
    trackedApp.runWithContext(() => trackedUseState(() => topBound.child('mid', 'k1'))),
  )
  const postDisp = postDispScope.run(() =>
    trackedApp.runWithContext(() => trackedUseState(() => topBound.child('mid', postKey.value))),
  )
  postDispScope.stop()
  postKey.value = 'k2'
  void postDisp.state.value
  await sys.send(topBound.child('mid', 'k1'), { type: 'INC' })
  equal(postSib.state.value?.data.n, 3, 'post-dispose state read after target switch does not double-dispose sibling')
  postSibScope.stop()
  equal(activeSubs, 0, 'post-dispose state read does not leak a new subscription on k2')

  // (3) Switching target synchronously releases old target mirror without waiting for a microtask flush
  const syncRelKey = ref('k1')
  const syncRelScope = effectScope()
  const syncRel = syncRelScope.run(() =>
    trackedApp.runWithContext(() => trackedUseState(() => topBound.child('mid', syncRelKey.value))),
  )
  const retainedK1 = syncRel.state.value
  syncRelKey.value = 'k2'
  // Synchronously (before any await), retainedK1 must already be stopped so a read tracks zero refs
  const syncRelTracked = []
  const syncProbe = effectScope()
  syncProbe.run(() => {
    watchEffect(() => void retainedK1?.data.n, { flush: 'sync', onTrack: (e) => void syncRelTracked.push(e) })
  })
  syncProbe.stop()
  equal(syncRelTracked.length, 0, 'old target mirror is released synchronously when handle target switches')
  syncRelScope.stop()
  equal(activeSubs, 0, 'sync release test leaves zero active subscriptions')

  // (4) Bound.send called inside sync watchers registered AHEAD of handle bindings sends to the new target (never stale)
  const sendOrderKey = ref('k1')
  let sendOrderLeaf
  let sendOrderMid
  const k1LeafBefore = sys.read(sys.at('top/mid/k1/leaf'))?.data.hits ?? 0
  const k2LeafBefore = sys.read(sys.at('top/mid/k2/leaf'))?.data.hits ?? 0
  const k1MidBefore = sys.read(sys.at('top/mid/k1'))?.data.n ?? 0
  const k2MidBefore = sys.read(sys.at('top/mid/k2'))?.data.n ?? 0
  scope.run(() => {
    watch(
      sendOrderKey,
      () => {
        void sendOrderMid?.send({ type: 'INC' })
      },
      { flush: 'sync' },
    )
  })
  sendOrderMid = scope.run(() => app.runWithContext(() => useState(() => topBound.child('mid', sendOrderKey.value))))
  scope.run(() => {
    watchEffect(
      () => {
        if (sendOrderMid.state.value?.data.n === k2MidBefore + 1) {
          void sendOrderLeaf?.send({ type: 'HIT' })
        }
      },
      { flush: 'sync' },
    )
  })
  sendOrderLeaf = scope.run(() => app.runWithContext(() => useState(() => sendOrderMid.child('leaf'))))
  sendOrderKey.value = 'k2'
  await sys.settled()
  equal(
    sys.read(sys.at('top/mid/k1'))?.data.n,
    k1MidBefore,
    'pre-registered sync watcher mid.send did not hit stale k1',
  )
  equal(sys.read(sys.at('top/mid/k2'))?.data.n, k2MidBefore + 1, 'pre-registered sync watcher mid.send reached new k2')
  equal(
    sys.read(sys.at('top/mid/k1/leaf'))?.data.hits,
    k1LeafBefore,
    'pre-registered sync watcher chained leaf.send did not hit stale k1 leaf',
  )
  equal(
    sys.read(sys.at('top/mid/k2/leaf'))?.data.hits,
    k2LeafBefore + 1,
    'pre-registered sync watcher chained leaf.send reached new k2 leaf without reading leaf.state first',
  )

  // (5) Bound.send called inside an active EffectScope leaks zero effects/scopes and unsubscribes cleanly after unmount
  const leakKey = ref('k1')
  let leakGetterCalls = 0
  const leakChildScope = effectScope()
  const leakBinding = leakChildScope.run(() =>
    app.runWithContext(() =>
      useState(() => {
        leakGetterCalls += 1
        return topBound.child('mid', leakKey.value)
      }),
    ),
  )
  const callerScope = effectScope()
  const effectsBefore = callerScope.effects.length
  callerScope.run(() => {
    for (let i = 0; i < 10; i++) void leakBinding.send({ type: 'INC' })
  })
  await sys.settled()
  equal(callerScope.effects.length, effectsBefore, 'Bound.send inside active EffectScope leaks zero ReactiveEffects')
  equal(
    callerScope.scopes,
    undefined,
    'Bound.send inside active EffectScope never attaches child scopes to callerScope',
  )
  leakChildScope.stop()
  const callsAfterStop = leakGetterCalls
  leakKey.value = 'k2'
  equal(
    leakGetterCalls,
    callsAfterStop,
    'Bound.send probe is stopped cleanly so target mutations after unmount do not re-invoke the handle getter',
  )
  callerScope.stop()

  // Re-entrant target redirects: both k1 -> k2 -> k1 and one-shot k1 -> k2 -> k3 followed later by k2 stay consistent
  const redirTop = state()({
    data: { keys: ['k1', 'k2', 'k3'] },
    starts: (start) => ({ mid: start({ each: 'keys', state: midDef }) }),
  })
  const redirHandle = sys.start('rtop', redirTop)
  await sys.send(sys.at('rtop/mid/k1'), { type: 'INC' })
  await sys.send(sys.at('rtop/mid/k2'), { type: 'INC' })
  await sys.send(sys.at('rtop/mid/k2'), { type: 'INC' })
  await sys.send(sys.at('rtop/mid/k3'), { type: 'INC' })
  await sys.send(sys.at('rtop/mid/k3'), { type: 'INC' })
  await sys.send(sys.at('rtop/mid/k3'), { type: 'INC' })
  await sys.send(sys.at('rtop/mid/k1/leaf'), { type: 'LABEL', label: 'r-k1' })
  await sys.send(sys.at('rtop/mid/k2/leaf'), { type: 'LABEL', label: 'r-k2' })
  await sys.send(sys.at('rtop/mid/k3/leaf'), { type: 'LABEL', label: 'r-k3' })
  const rTopBound = scope.run(() => app.runWithContext(() => useState('rtop')))

  // (a) k1 -> k2 -> k1 redirect back to previous target
  const backKey = ref('k1')
  const backMid = scope.run(() => app.runWithContext(() => useState(() => rTopBound.child('mid', backKey.value))))
  const backLeaf = scope.run(() => app.runWithContext(() => useState(() => backMid.child('leaf'))))
  scope.run(() => {
    watchEffect(
      () => {
        if (backMid.child('leaf').ref === 'rtop/mid/k2/leaf') backKey.value = 'k1'
      },
      { flush: 'sync' },
    )
  })
  backKey.value = 'k2'
  equal(backKey.value, 'k1')
  equal(backMid.child('leaf').ref, 'rtop/mid/k1/leaf', 'k1 -> k2 -> k1 redirect restores child ref to k1')
  equal(backMid.state.value?.data.n, 1, 'k1 -> k2 -> k1 redirect restores state to k1')
  equal(backLeaf.state.value?.data.label, 'r-k1', 'k1 -> k2 -> k1 redirect restores chained leaf to k1')

  // (b) one-shot k1 -> k2 -> k3 redirect, then later legitimate switch to k2
  const redirKey = ref('k1')
  const rMid = scope.run(() => app.runWithContext(() => useState(() => rTopBound.child('mid', redirKey.value))))
  const rLeaf = scope.run(() => app.runWithContext(() => useState(() => rMid.child('leaf'))))
  let redirectedOnce = false
  scope.run(() => {
    watchEffect(
      () => {
        if (!redirectedOnce && rMid.child('leaf').ref === 'rtop/mid/k2/leaf') {
          redirectedOnce = true
          redirKey.value = 'k3'
        }
      },
      { flush: 'sync' },
    )
  })
  redirKey.value = 'k2'
  equal(rMid.child('leaf').ref, 'rtop/mid/k3/leaf')
  equal(rMid.state.value?.data.n, 3, 're-entrant redirect k2 -> k3 leaves state on k3')
  equal(rLeaf.state.value?.data.label, 'r-k3', 're-entrant redirect k2 -> k3 leaves chained leaf on k3')
  await rMid.send({ type: 'INC' })
  equal(sys.read(sys.at('rtop/mid/k3'))?.data.n, 4, 're-entrant redirect leaves send aligned with k3')
  equal(sys.read(sys.at('rtop/mid/k2'))?.data.n, 2, 'k2 was not mutated by send after redirect to k3')
  // Later switch back to k2 must take effect (not be dropped by stale watch oldValue)
  redirKey.value = 'k2'
  equal(rMid.child('leaf').ref, 'rtop/mid/k2/leaf', 'subsequent switch to k2 after k2 -> k3 redirect takes effect')
  equal(rMid.state.value?.data.n, 2, 'subsequent switch to k2 updates state to k2')
  equal(rLeaf.state.value?.data.label, 'r-k2', 'subsequent switch to k2 updates chained leaf to k2')
  await rMid.send({ type: 'INC' })
  equal(sys.read(sys.at('rtop/mid/k2'))?.data.n, 3, 'send after subsequent switch to k2 reaches k2')

  await sys.stop(redirHandle)
  await sys.stop(topHandle)
  await sys.stop(pHandle)
})

// holds: package.binding-per-field
test('stopping a state or unmounting its last reader stops the mirror so retained views never track again', async (t) => {
  const { sys, useState, setup } = mounted(t)
  const machine = state()({
    data: { a: 1, b: 2 },
    on: { INC: (_e, { data }) => ({ data: { a: data.a + 1 } }) },
  })

  // 1. Unmounting the last reader calls done() -> mirror.stop()
  const h1 = sys.start('u1', machine)
  const s1 = setup(() => useState('u1'))
  const oldState1 = s1.got.state.value
  const oldData1 = oldState1.data
  // Confirm live mirror tracks before unmount
  const liveTracked = []
  const probeLive = effectScope()
  probeLive.run(() => {
    watchEffect(
      () => {
        void oldState1.at
        void oldData1.a
        void ('a' in oldData1)
        void Object.keys(oldData1)
      },
      { flush: 'sync', onTrack: (e) => void liveTracked.push(e) },
    )
  })
  probeLive.stop()
  ok(liveTracked.length > 0, 'live mirror tracks reads before unmount')

  s1.scope.stop()
  const afterUnmountTracked = []
  const probeAfterUnmount = effectScope()
  probeAfterUnmount.run(() => {
    watchEffect(
      () => {
        equal(oldState1.at, '')
        equal(oldData1.a, 1)
        equal('a' in oldData1, true)
        equal(Object.keys(oldData1), ['a', 'b'])
      },
      { flush: 'sync', onTrack: (e) => void afterUnmountTracked.push(e) },
    )
  })
  probeAfterUnmount.stop()
  equal(afterUnmountTracked.length, 0, 'retained mirror view tracks nothing after last reader unmounts')
  await sys.stop(h1)

  // 2. Stopping a running state stops its mirror even while a named reader stays mounted
  const h2 = sys.start('u2', machine)
  const s2 = setup(() => useState('u2'))
  t.after(() => s2.scope.stop())
  const oldState2 = s2.got.state.value
  const oldData2 = oldState2.data
  await sys.stop(h2)
  const afterStopTracked = []
  const probeAfterStop = effectScope()
  probeAfterStop.run(() => {
    watchEffect(
      () => {
        equal(oldState2.at, '')
        equal(oldData2.a, 1)
        equal('a' in oldData2, true)
        equal(Object.keys(oldData2), ['a', 'b'])
      },
      { flush: 'sync', onTrack: (e) => void afterStopTracked.push(e) },
    )
  })
  probeAfterStop.stop()
  equal(afterStopTracked.length, 0, 'stopped state mirror tracks nothing while kept readable for named readers')
})

test('a clock moved by hand runs each timer as it falls due, in order', () => {
  const clock = manualClock(100)
  const ran = []
  clock.after(30, () => ran.push(['c', clock.now()]))
  clock.after(10, () => (ran.push(['a', clock.now()]), clock.after(5, () => ran.push(['nested', clock.now()]))))
  clock.after(10, () => ran.push(['b', clock.now()]))
  const back = clock.after(20, () => ran.push(['taken back']))
  back()
  clock.after(-5, () => ran.push(['past', clock.now()]))
  equal(clock.pending(), 4, 'four are set')
  clock.advance(0)
  equal(ran.splice(0), [['past', 100]], 'one set for a time already past is due now')
  clock.advance(9)
  equal([ran, clock.now()], [[], 109], 'none is due before its time')
  clock.advance(11)
  equal(
    ran,
    [
      ['a', 110],
      ['b', 110],
      ['nested', 115],
    ],
    'those due run in the order due, then the order set, at their time',
  )
  clock.advance(10)
  equal([ran.at(-1), clock.now(), clock.pending()], [['c', 130], 130, 0], 'one due at the time moved to runs')
  clock.advance(90)
  equal(clock.now(), 220, 'and the clock is where it was moved to')
  for (const by of [-30, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    throws(() => clock.advance(by), /is not a time to move it by/, `it is not moved by ${by}`)
  }
  equal(clock.now(), 220, 'so it never goes back')
  clock.after(10, () => clock.advance(100))
  clock.advance(20)
  equal(clock.now(), 330, 'and a timer that moves it further leaves it where it moved it to')
})

test('a wait settles when the state is so, and listens no longer', async () => {
  const sys = system({ clock: manualClock() })
  const listening = new Set()
  const subscribe = sys.subscribe
  const watched = {
    ...sys,
    subscribe: (told) => {
      listening.add(told)
      const off = subscribe(told)
      return () => (listening.delete(told), off())
    },
  }
  const s = sys.start('s', counter)
  const at2 = waitFor(watched, s, (shown) => shown.data.n === 2)
  equal((await waitFor(watched, s, (shown) => shown.data.n === 0)).data.n, 0, 'one that is so already settles at once')
  equal(listening.size, 1, 'and never listened')
  sys.send(s, { type: 'INC' })
  await sys.settled()
  equal(listening.size, 1, 'one that is not yet so goes on listening')
  sys.send(s, { type: 'INC' })
  equal((await at2).data.n, 2, 'and settles when it comes to be so')
  equal(listening.size, 0, 'and listens no more')
  await rejects(
    waitFor(watched, sys.at('nowhere'), () => true),
    /nowhere was waited for, and it is not running/,
    'a state that does not run yet is not waited for: the wait is given up at once',
  )
  equal(listening.size, 0, 'having never listened')
  sys.close()
})

test('a guard keeps the defects a system reports, and two systems are joined and parted', async () => {
  const guard = defectGuard()
  const teller = state()({
    data: { got: 0 },
    on: {
      TELL: (event, { tell }) => tell({ peer: event.to }, { type: 'GOT' }),
      GOT: (_e, { data }) => ({ data: { got: data.got + 1 } }),
    },
  })
  const [window, backend] = [
    system({ clock: manualClock(), onDefect: guard.onDefect }),
    system({ clock: manualClock() }),
  ]
  const near = window.start('near', teller)
  const far = backend.start('far', teller)
  guard.check()
  const part = connect(window, backend)
  window.send(near, { type: 'TELL', to: 'far' })
  await Promise.all([window.settled(), backend.settled()])
  equal(backend.read(far)?.data.got, 1, 'what the window tells a name it has no peer for reaches the backend')
  backend.send(far, { type: 'TELL', to: 'near' })
  await Promise.all([window.settled(), backend.settled()])
  equal(window.read(near)?.data.got, 1, 'and what the backend tells reaches the window the same way')
  part()
  window.send(near, { type: 'TELL', to: 'far' })
  await window.settled()
  equal([backend.read(far)?.data.got, guard.defects.length], [1, 1], 'and parted, it is a defect that reaches nobody')
  const lost = []
  const alone = system({
    clock: manualClock(),
    onDefect: (defect) => void lost.push(defect.message),
  })
  const apart = alone.start('far', teller)
  const window2 = system({ clock: manualClock() })
  const near2 = window2.start('near', teller)
  connect(window2, alone)()
  alone.send(apart, { type: 'TELL', to: 'near' })
  await Promise.all([alone.settled(), window2.settled()])
  equal(
    [window2.read(near2)?.data.got, lost],
    [0, ['near was told GOT, and nothing has that name']],
    'as what the backend tells is, since both sides are parted',
  )
  alone.close()
  window2.close()
  throws(() => guard.check(), /1 defect\(s\): far was told GOT, and nothing has that name/)
  ok(guard.defects[0].message.includes('far'))
  window.close()
  backend.close()
})

test('a reader is within a state it is at or inside, and nowhere a name only begins', (t) => {
  const sys = system({ clock: manualClock() })
  t.after(() => sys.close())
  const nested = state()({
    data: {},
    initial: 'open',
    states: {
      open: { initial: 'idle', states: { idle: {}, busy: {} } },
      opened: {},
    },
    on: { MOVE: (event) => ({ at: event.to }) },
    answers: { NO: (_args, { refuse }) => refuse('no', 'it says no') },
  })
  const s = sys.start('s', nested)
  const at = () => sys.read(s)
  equal(
    [within(at(), 'open'), within(at(), 'open.idle'), within(at(), 'open.busy'), within(at(), 'opened')],
    [true, true, false, false],
    'it is in the state it is at and each one that holds it',
  )
  sys.send(s, { type: 'MOVE', to: 'opened' })
  equal([within(at(), 'open'), within(at(), 'opened'), within(at(), 'ope')], [false, true, false])
  equal([isRefusal(null), isRefusal({ kind: 'no' })], [false, false], 'and what is no refusal is told apart')
  const made = state()({ data: { n: 0 } })
  equal(
    [defined(made), defined(Object.freeze({ data: { n: 0 } })), defined(null)],
    [true, false, false],
    'what the door built is told from a table that looks like it',
  )
})

/** A system whose subscriptions and close listeners are counted, so a wait can be seen to hold none once it settles. */
const counted = (sys) => {
  const held = { subscribe: 0, onClose: 0 }
  const counting = (what) => (told) => {
    held[what] += 1
    const off = sys[what](told)
    let on = true
    return () => {
      if (on) held[what] -= 1
      on = false
      off()
    }
  }
  return {
    held,
    sys: {
      ...sys,
      subscribe: counting('subscribe'),
      onClose: counting('onClose'),
    },
  }
}

/** A signal of the host's, with its listeners counted. */
const signalled = () => {
  const controller = new AbortController()
  let listening = 0
  const signal = {
    get aborted() {
      return controller.signal.aborted
    },
    get reason() {
      return controller.signal.reason
    },
    addEventListener: (type, listener) => (listening++, controller.signal.addEventListener(type, listener)),
    removeEventListener: (type, listener) => (listening--, controller.signal.removeEventListener(type, listener)),
  }
  return {
    signal,
    abort: (why) => controller.abort(why),
    listening: () => listening,
  }
}

// holds: package.asking-is-awaited
test('an ask is awaited to how it ends, and keeps its outcome and a way to give it up', async () => {
  const sys = system()
  const s = sys.start(
    's',
    state()({
      answers: (answer) => ({
        GET: () => 'got',
        SLOW: answer({
          work: () => new Promise(() => {}),
          done: () => 'never',
        }),
      }),
    }),
  )
  const asking = sys.ask(s, 'GET', undefined)
  equal(await asking, { ok: true, value: 'got' }, 'awaited, it is how it ended')
  equal(await asking.outcome, { ok: true, value: 'got' }, 'as its outcome is')
  const slow = sys.ask(s, 'SLOW', undefined)
  slow.gone()
  equal((await slow).ok === false && (await slow).failure.kind, 'gone', 'and one given up ends as gone')
  sys.close()
})

// holds: host.send-settles-when-its-step-left
test('what is sent settles once its step has left, so what is read after it is that step', async () => {
  const sys = system()
  const s = sys.start('s', counter)
  equal(await sys.send(s, { type: 'INC' }), undefined)
  equal(sys.read(s)?.data.n, 1, 'the step it began has left')
  await sys.send(s, { type: 'NOTHING' })
  sys.close()
  await sys.send(s, { type: 'INC' })
  ok(sys.closed(), 'and what is sent to a system that has closed settles too')
})

// holds: package.wait-ends
test('a wait is given up when its state is not running or stops, its system closes, its signal aborts or its steps run out', async () => {
  const made = system()
  const { sys, held } = counted(made)
  const s = made.start('s', counter)
  const none = () => equal(held, { subscribe: 0, onClose: 0 }, 'and it holds nothing of the system')

  const stops = waitFor(sys, s, (shown) => shown.data.n === 5)
  await made.stop(s)
  await rejects(stops, /s was waited for, and it stopped/, 'a state that ran and stops gives it up')
  none()
  await rejects(
    waitFor(sys, s, () => true),
    /s was waited for, and it is not running/,
    'as a state not running as the wait begins does, at once',
  )
  none()

  made.start('s', counter)
  const bounded = waitFor(sys, s, (shown) => shown.data.n === 5, { steps: 2 })
  await made.send(s, { type: 'INC' })
  equal(held.subscribe, 1, 'one step of two has left, and it goes on')
  await made.send(s, { type: 'INC' })
  await rejects(bounded, /2 step\(s\) of it left with it not so/, 'and once the second has, it is given up')
  none()
  await rejects(
    waitFor(sys, s, () => false, { steps: 0 }),
    /0 step\(s\)/,
    'no steps at all is now or never',
  )
  equal((await waitFor(sys, s, (shown) => shown.data.n === 2, { steps: 0 })).data.n, 2, 'and now is enough')
  const other = made.start('other', counter)
  const own = waitFor(sys, s, (shown) => shown.data.n === 3, { steps: 1 })
  await made.send(other, { type: 'INC' })
  await made.send(other, { type: 'INC' })
  await made.send(s, { type: 'INC' })
  equal((await own).data.n, 3, 'the steps it is bounded by are its state’s own: another state’s do not count')
  for (const steps of [-1, 1.5, Number.NaN]) {
    await rejects(
      waitFor(sys, s, () => true, { steps }),
      RangeError,
      `${steps} is no bound`,
    )
  }
  none()

  const thrown = waitFor(sys, s, (shown) => {
    if (shown.data.n === 4) throw new Error('it broke')
    return false
  })
  await made.send(s, { type: 'INC' })
  await rejects(thrown, /it broke/, 'what `is` throws gives it up with that')
  none()

  const { signal, abort, listening } = signalled()
  const aborted = waitFor(sys, s, () => false, { signal })
  equal(listening(), 1)
  abort('no longer')
  await rejects(aborted, (why) => why === 'no longer', 'a signal that aborts gives it up with its reason')
  equal(listening(), 0, 'and is listened to no longer')
  none()
  await rejects(
    waitFor(sys, s, () => true, { signal }),
    (why) => why === 'no longer',
    'as one that has aborted does',
  )

  const listened = signalled()
  const closes = waitFor(sys, s, () => false, { signal: listened.signal })
  made.close('the test is over')
  await rejects(closes, /the system closed: the test is over/, 'a system that closes gives it up, saying why')
  equal(listened.listening(), 0, 'with the signal listened to no longer')
  none()
  await rejects(
    waitFor(sys, s, () => false),
    /the system has closed/,
    'and one that has closed gives it up at once',
  )
  none()
})

test('a wait narrows what it settles with to what its test says', async () => {
  const sys = system()
  const s = sys.start('s', counter)
  const shown = await waitFor(sys, s, (value) => value.data.n === 0)
  equal(shown.data.n, 0)
  sys.close()
})

/** Collects what nothing holds, and says how many of `refs` something still holds. */
const stillHeld = async (refs) => {
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  // A WeakRef keeps what it was made for until the turn it was made in ends, so collect over a few turns
  for (let i = 0; i < 3; i++) {
    await turn()
    gc()
  }
  return refs.filter((ref) => ref.deref() !== undefined).length
}

/** An answer that is done at once, or never, after reporting once what it was asked, each report kept by `made`. */
const saving = (forever, made) =>
  state()({
    data: {},
    answers: (answer) => ({
      SAVE: answer({
        prepare: (args) => args,
        work: (args, { progress }) => {
          progress(made({ args }))
          return forever ? new Promise(() => {}) : Promise.resolve(args)
        },
        done: (outcome) => outcome.value,
      }),
    }),
  })

// holds: host.keeps-nothing-for-what-ended
test('the host keeps nothing for what has ended: the delivery of an answered ask, nor anything once it closes', async () => {
  const deliveries = []
  const updates = []
  /** Asks under a delivery made here, so that only the system and the ask can hold it. */
  const asked = (sys, s, n) => {
    const delivery = { window: n }
    deliveries.push(new WeakRef(delivery))
    return sys.ask(s, 'SAVE', n, undefined, { delivery })
  }

  const answering = system({ clock: manualClock(), deliver: (_delivery, run) => run() })
  const s = answering.start(
    's',
    saving(false, (update) => update),
  )
  for (let n = 0; n < 10; n++) await asked(answering, s, n)
  await answering.settled()
  equal(await stillHeld(deliveries), 0, 'an ask answered and its work settled, nothing of its delivery is kept')
  equal(answering.closed(), false, 'while the system that answered it runs on')
  answering.close()
  deliveries.length = 0

  const framed = system({
    clock: manualClock(),
    deliver: (_delivery, run) => run(),
    frame: () => {},
  })
  const working = framed.start(
    's',
    saving(true, (update) => (updates.push(new WeakRef(update)), update)),
  )
  let asks = Array.from({ length: 10 }, (_, n) => asked(framed, working, n))
  const closers = []
  const listen = () => {
    const told = () => {}
    closers.push(new WeakRef(told))
    framed.onClose(told)
  }
  listen()
  await turn()
  equal(await stillHeld(deliveries), 10, 'work still running is done inside its delivery, which is kept for it')
  equal(await stillHeld(updates), 10, 'and what it reported is gathered for a frame that has not come')
  equal(await stillHeld(closers), 1, 'and whoever is to be told it closed is kept until then')
  framed.close('the test is over')
  await Promise.all(asks)
  asks = []
  equal(await stillHeld(deliveries), 0, 'once the system closes, no delivery is kept')
  equal(await stillHeld(updates), 0, 'nor anything gathered for a frame')
  equal(await stillHeld(closers), 0, 'nor whoever it told it closed')
  equal(framed.closed(), true)
})

// holds: package.real-clock
test('a system made with no clock runs on the real one, a long timer in parts and one taken back never', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const before = Date.now()
  const s = sys.start(
    's',
    state()({
      data: { rang: [], stamped: 0 },
      arms: {
        soon: {
          expired: ({ data }) => ({ data: { rang: [...data.rang, 'soon'] } }),
        },
        never: {
          expired: ({ data }) => ({ data: { rang: [...data.rang, 'never'] } }),
        },
        long: {
          expired: ({ data }) => ({ data: { rang: [...data.rang, 'long'] } }),
        },
      },
      on: {
        ARM: (event, { arm }) => arm(event.name, event.ms),
        DISARM: (event, { disarm }) => disarm(event.name),
        STAMP: (_event, { now }) => ({ data: { stamped: now } }),
      },
    }),
  )
  await sys.send(s, { type: 'STAMP' })
  const stamped = sys.read(s)?.data.stamped
  ok(stamped >= before && stamped <= Date.now(), 'a step is given the time of day')
  await sys.send(s, { type: 'ARM', name: 'never', ms: 5 })
  await sys.send(s, { type: 'DISARM', name: 'never' })
  await sys.send(s, { type: 'ARM', name: 'soon', ms: 20 })
  await waitFor(sys, s, (shown) => shown.data.rang.includes('soon'))
  ok(Date.now() - before >= 20, 'a timer waits as long as it was set for, by the time of day')
  await new Promise((resolve) => setTimeout(resolve, 10))
  equal(sys.read(s)?.data.rang, ['soon'], 'and one taken back never runs')

  // A wait longer than a timer holds is waited in parts: the first as long as one holds, then the rest
  const real = globalThis.setTimeout
  const asked = []
  globalThis.setTimeout = (run, ms) => (asked.push([run, ms]), real(() => {}, 0))
  try {
    await sys.send(s, { type: 'ARM', name: 'long', ms: 2 ** 31 + 9 })
  } finally {
    globalThis.setTimeout = real
  }
  equal(
    asked.map(([, ms]) => ms),
    [2 ** 31 - 1],
    'the first part is as long as a timer holds',
  )
  asked[0][0]()
  equal(sys.read(s)?.data.rang, ['soon'], 'and it does not run when that part is over')
  await waitFor(sys, s, (shown) => shown.data.rang.includes('long'))
})

// holds: package.real-clock
test('a system made with a clock runs on that one', async (t) => {
  const clock = manualClock(1000)
  const sys = system({ clock })
  t.after(() => sys.close())
  const s = sys.start(
    's',
    state()({
      data: { stamped: 0, rang: false },
      arms: { soon: { expired: () => ({ data: { rang: true } }) } },
      on: {
        GO: (_event, { now, arm }) => (arm('soon', 5), { data: { stamped: now } }),
      },
    }),
  )
  await sys.send(s, { type: 'GO' })
  equal(sys.read(s)?.data, { stamped: 1000, rang: false })
  clock.advance(5)
  await waitFor(sys, s, (shown) => shown.data.rang)
})

// A program whose timer was taken back ends, as one with no timer would: the timer is not waiting still
const ends = `
const { state, system } = await import(process.argv[1])
const sys = system()
const s = sys.start('s', state()({
  data: {},
  arms: { never: { expired: () => {} } },
  on: { ARM: (_event, { arm }) => arm('never', 2 ** 31 + 9), DISARM: (_event, { disarm }) => disarm('never') },
}))
await sys.send(s, { type: 'ARM' })
await sys.send(s, { type: 'DISARM' })
`

// holds: package.real-clock
test('a program whose only timer was taken back ends', { timeout: 60_000 }, async (t) => {
  const { code } = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--input-type=module', '-e', ends, fileURLToPath(new URL('../../package/index.ts', import.meta.url))],
      {
        stdio: 'inherit',
      },
    )
    // A program that does not end is ended with the test, which has failed
    t.after(() => child.kill())
    child.on('error', reject)
    child.on('exit', (code) => resolve({ code }))
  })
  equal(code, 0)
})

// holds: package.window-frame
test('a window frame is the next paint while the window shows, the next turn while it is hidden, and runs once', () => {
  let hidden = false
  const paints = []
  const turns = []
  let onHidden
  const frame = windowFrame({
    hidden: () => hidden,
    frame: (run) => void paints.push(run),
    later: (run) => void turns.push(run),
    onHidden: (listener) => void (onHidden = listener),
  })
  const ran = []
  frame(() => ran.push('shown'))
  equal([paints.length, turns.length], [1, 0], 'while the window shows it waits for a paint')
  hidden = true
  frame(() => ran.push('hidden'))
  equal([paints.length, turns.length], [1, 1], 'while it is hidden it waits for a turn')
  onHidden()
  equal(turns.length, 3, 'what still waits is given a turn as the window is hidden, a paint not coming')
  for (const run of [...turns, ...paints]) run()
  for (const run of [...turns, ...paints]) run()
  equal(ran.sort(), ['hidden', 'shown'], 'and each runs once, whichever comes first')
})

// holds: package.commit-hook-sends-in-turn
test('what a store runs once a step has committed sends in its turn: after that step, before the send returns', () => {
  const log = []
  const hooks = []
  const sys = system({
    clock: manualClock(),
    // A store that, as a database does, runs what waited on a commit once the commit is made, still inside the step
    volatile: (run) => {
      const kept = run()
      for (const hook of hooks.splice(0)) hook()
      return kept
    },
    log: (step) => log.push(`step ${step.number} changed ${Object.keys(step.changed)}`),
  })
  const told = sys.start('told', counter)
  const s = sys.start(
    's',
    state()({
      data: { n: 0 },
      on: {
        INC: (_event, { data }) => {
          hooks.push(() => {
            log.push(`hook sees ${sys.read(told)?.data.n}`)
            void sys.send(told, { type: 'INC' })
          })
          return { data: { n: data.n + 1 } }
        },
      },
    }),
  )
  log.length = 0
  void sys.send(s, { type: 'INC' })
  equal(sys.read(told)?.data.n, 1, 'the send a commit hook made has been taken before the send that began it returns')
  equal(
    log,
    ['hook sees 0', 'step 3 changed s', 'step 4 changed told'],
    'it runs inside the step, which is logged before the step its send began',
  )
  sys.close()
})

// holds: package.called-unbound
test('every function a program gives the system or the testing kit is called unbound, a peer that is a function among them', async () => {
  const seen = {}
  /** A function that says whether it was called with a `this`, under its name. */
  const see = (what, does = () => {}) =>
    function (...args) {
      seen[what] = seen[what] === 'bound' || this !== undefined ? 'bound' : 'unbound'
      return does(...args)
    }
  const sys = system({
    clock: manualClock(),
    deliver: see('deliver', (_delivery, run) => run()),
    frame: see('frame', (run) => run()),
  })
  sys.onClose(see('onClose'))
  sys.peer('log', see('peer'))
  const s = sys.start(
    's',
    state()({
      data: { n: 0 },
      on: {
        INC: (_event, { data, tell }) => (tell({ peer: 'log' }, { type: 'LINE' }), { data: { n: data.n + 1 } }),
      },
      answers: (answer) => ({
        SAVE: answer({
          work: (_args, { progress }) => (progress(1), Promise.resolve(1)),
          done: (outcome) => outcome.value,
        }),
      }),
    }),
  )
  await sys.send(s, { type: 'INC' })
  await sys.ask(s, 'SAVE', undefined, undefined, { delivery: 'client' })
  await waitFor(
    sys,
    s,
    see('waitFor is', (shown) => shown.data.n === 1),
  )
  sys.close()
  await fromEvents({
    state: counter,
    events: { INC: see('maker', () => ({ type: 'INC' })) },
    around: see('around'),
    always: see('always'),
    steps: 2,
    runs: 1,
    seed: 1,
  })
  let hide
  const frame = windowFrame({
    hidden: see('hidden', () => false),
    // A paint that never comes, so hiding hands what waits for it to a turn
    frame: see('env frame'),
    later: see('later', (run) => run()),
    onHidden: see('onHidden', (listener) => void (hide = listener)),
  })
  frame(() => {})
  frame(() => {})
  hide()
  equal(
    seen,
    Object.fromEntries(
      [
        'deliver',
        'frame',
        'onClose',
        'peer',
        'waitFor is',
        'maker',
        'around',
        'always',
        'hidden',
        'env frame',
        'later',
        'onHidden',
      ].map((what) => [what, 'unbound']),
    ),
  )
})

// holds: package.peer-port
test('a peer may be a port, told its name, the event and the step that told it', async (t) => {
  const sys = system({ clock: manualClock(), name: 'backend' })
  t.after(() => sys.close())
  const heard = []
  sys.peer('window', {
    tell: (name, event, how) => void heard.push([name, event.type, how?.origin?.system]),
  })
  sys.peer('log', (event, tie) => void heard.push(['log', event.type, tie.system]))
  const s = sys.start(
    's',
    state()({
      on: {
        GO: (_event, { tell }) => (
          tell({ peer: 'window' }, { type: 'HELLO' }),
          tell({ peer: 'log' }, { type: 'LINE' })
        ),
      },
    }),
  )
  await sys.send(s, { type: 'GO' })
  equal(
    heard,
    [
      ['window', 'HELLO', 'backend'],
      ['log', 'LINE', 'backend'],
    ],
    'a port is told as a port is, and a function as a function is',
  )
})

const tally = state()({
  data: { n: 0 },
  initial: 'up',
  states: {
    up: {
      on: {
        ADD: (event, { data }) => ({ data: { n: data.n + event.by } }),
        FLIP: () => ({ at: 'down' }),
      },
    },
    down: {
      on: {
        FLIP: () => ({ at: 'up' }),
        SUB: (_event, { data }) => ({ data: { n: data.n - 1 } }),
      },
    },
  },
})
const makers = {
  ADD: (random) => ({ type: 'ADD', by: random.int(3) }),
  FLIP: () => ({ type: 'FLIP' }),
  SUB: () => ({ type: 'SUB' }),
}

// holds: package.from-events
test('runs of events drawn from a seed: each sent once the one before has left, and what holds held after each', async () => {
  /** Where the state is after these events, worked out by hand. */
  const model = (sent) => {
    let [at, n] = ['up', 0]
    for (const event of sent) {
      if (event.type === 'FLIP') at = at === 'up' ? 'down' : 'up'
      else if (event.type === 'ADD' && at === 'up') n += event.by
      else if (event.type === 'SUB' && at === 'down') n -= 1
    }
    return [at, n]
  }
  const drawn = async () => {
    const seen = []
    await fromEvents({
      state: tally,
      events: makers,
      always: (shown, sent) => void seen.push({ shown: [shown.at, shown.data.n], sent: [...sent] }),
      steps: 6,
      runs: 2,
      seed: 7,
    })
    return seen
  }
  const seen = await drawn()
  equal(
    seen.map(({ sent }) => model(sent)),
    seen.map(({ shown }) => shown),
    'each time it is held, the state is what the events sent so far make it, each taken before the next is sent',
  )
  ok(
    seen.length > 1 && seen.every(({ sent }) => sent.length >= 1 && sent.length <= 6),
    'it is held after steps of each run, which sends six',
  )
  ok(
    seen.some(({ sent }, i) => i > 0 && sent.length <= seen[i - 1].sent.length),
    'and a second run starts again from nothing sent',
  )
  equal(await drawn(), seen, 'the same seed sends the same events')

  await rejects(
    fromEvents({
      state: tally,
      events: makers,
      always: (shown) => {
        if (shown.data.n < 0) throw new Error('below nothing')
      },
      steps: 40,
      runs: 20,
      seed: 1,
    }),
    (error) => /^Run \d+, from seed \d+, failed after sending [A-Z, ]+: below nothing$/.test(error.message),
    'a run where it does not hold is named by its seed, with what it sent and why it failed',
  )
  await rejects(
    fromEvents({
      state: tally,
      events: { ADD: makers.ADD },
      always: () => {},
      steps: 1,
      runs: 1,
      seed: 1,
    }),
    /No way to make FLIP, SUB, which the state takes/,
    'an event the state takes with no way to make it is refused',
  )
  await rejects(
    fromEvents({
      state: state()({ data: { n: 0 } }),
      events: {},
      always: () => {},
      steps: 1,
      runs: 1,
      seed: 1,
    }),
    /takes no event/,
    'as is a state that takes none',
  )
  await rejects(
    fromEvents({
      state: state()({
        data: { n: 0 },
        on: { BAD: () => ({ data: { gone: 1 } }) },
      }),
      events: { BAD: () => ({ type: 'BAD' }) },
      always: () => {},
      steps: 3,
      runs: 1,
      seed: 1,
    }),
    /failed after sending BAD: a defect: /,
    'a defect fails the run, and nothing more is sent',
  )
  await rejects(
    fromEvents({
      state: state()({
        data: { n: 0 },
        on: {
          TELL: (_event, { data, tell }) => (tell({ peer: 'nobody' }, { type: 'HI' }), { data: { n: data.n + 1 } }),
        },
      }),
      events: { TELL: () => ({ type: 'TELL' }) },
      always: () => {
        throw new Error('what holds')
      },
      steps: 1,
      runs: 1,
      seed: 1,
    }),
    /failed after sending TELL: what holds$/,
    'a run fails for what failed first: here what holds, before the defect of telling no one',
  )
  let held = 0
  await rejects(
    fromEvents({
      state: state()({ data: { n: 0 }, on: { INC: (_event, { data }) => ({ data: { n: data.n + 1 } }) } }),
      events: { INC: () => ({ type: 'INC' }) },
      always: () => {
        held += 1
        if (held === 2) throw new Error('the second')
      },
      steps: 1,
      runs: 3,
      seed: 5,
    }),
    /: Run 2, from seed 6, failed after sending INC: the second$/,
    'each run is drawn from a seed of its own, which names it',
  )
})

// holds: package.from-events
test('a run of events is the run a test makes by sending each once the step the one before began has left', async () => {
  // Work that settles at once lands between two events only where each is sent once the one before has left
  const working = state()({
    data: { order: [], n: 0 },
    on: { GO: (_event, { data }) => ({ data: { order: [...data.order, 'GO'], n: data.n + 1 } }) },
    run: (run) =>
      run({
        args: (data) => data.n,
        work: async (n) => n,
        done: (outcome, { data }) => ({ data: { order: [...data.order, `done ${outcome.value}`] } }),
      }),
  })
  let last = { order: [], sent: [] }
  await fromEvents({
    state: working,
    events: { GO: () => ({ type: 'GO' }) },
    always: (shown, sent) => void (last = { order: shown.data.order, sent: [...sent] }),
    steps: 3,
    runs: 1,
    seed: 1,
  })
  const sys = system({ clock: manualClock() })
  const s = sys.start('under test', working)
  for (const event of last.sent) await sys.send(s, event)
  await sys.settled()
  const byHand = sys.read(s)?.data.order
  sys.close()
  ok(byHand.includes('done 0'), 'by hand, work lands between two events')
  equal(last.order, byHand)
})

// holds: package.from-events-given
test('a run of events starts a state that is given something with what it is given', async () => {
  const labels = new Set()
  await fromEvents({
    state: state()({
      data: { label: given, n: 0 },
      on: { INC: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
    }),
    given: { label: 'a' },
    events: { INC: () => ({ type: 'INC' }) },
    always: (shown) => void labels.add(shown.data.label),
    steps: 2,
    runs: 1,
    seed: 1,
  })
  equal([...labels], ['a'])
})

// ---- A send or a stop that reaches nothing ----

/**
 * A system on a kernel, the defects it reports and the lines it traces as ignored, and `p`: a state that starts `kid`,
 * and `many` for each of its keys, and `n`, which starts `kid` only while it is `busy`.
 */
const reaching = async (t, kernel) => {
  const defects = []
  const ignored = []
  const sys = runtime(kernel)({
    clock: manualClock(),
    onDefect: (defect) => void defects.push({ ...defect }),
    trace: (about, line) => void (about === 'ignored' && ignored.push(line)),
  })
  t.after(() => sys.close())
  const many = state()({ data: { keys: [] }, starts: (start) => ({ leaf: start({ each: 'keys', state: counter }) }) })
  const p = sys.start(
    'p',
    state()({
      data: { keys: ['a'] },
      starts: (start) => ({ kid: start({ state: counter }), many: start({ each: 'keys', state: many }) }),
    }),
  )
  sys.start(
    'n',
    state()({
      data: {},
      initial: 'idle',
      states: { idle: {}, busy: { starts: (start) => ({ kid: start({ state: counter }) }) } },
    }),
  )
  await sys.settled()
  return { sys, defects, ignored, p }
}

for (const [name, kernel] of [
  ['the reference', reference],
  ['core', core],
]) {
  // holds: package.undeliverable-is-reported
  test(`${name}: a send or a stop of an address no state could ever run at is a defect naming it`, async (t) => {
    const { sys, defects, ignored } = await reaching(t, kernel)
    // Under no state an input started, a name none starts, a key where one is started alone, none where one is
    // started for each, and a name under one that starts nothing
    const never = ['nobody', 'p-kid', 'p/nokid', 'p/kid/a', 'p/many', 'p/many/a/nobody', 'p/many/a/leaf', 'n/other']
    for (const ref of never) await sys.send({ ref }, { type: 'INC' })
    equal(await sys.stop({ ref: 'nobody' }), [])
    await sys.settled()
    const says = (ref, what) => ({
      message: `${ref} was ${what}, and no state was ever started there or could be`,
      ref,
    })
    equal(defects, [...never.map((ref) => says(ref, 'sent INC')), says('nobody', 'stopped')])
    equal(ignored, [], 'and none of it reached the kernel')
    equal(sys.read({ ref: 'p/kid' })?.data.n, 0)
    // A closed system takes nothing, and says so for no address in particular
    sys.close()
    await sys.send({ ref: 'nobody' }, { type: 'INC' })
    equal(defects.length, never.length + 1)
  })

  // holds: package.undeliverable-is-reported
  test(`${name}: a send or a stop of a place a state ran or may run, while nothing runs there, is no defect`, async (t) => {
    const { sys, defects, ignored } = await reaching(t, kernel)
    const q = sys.start('q', counter)
    const r = sys.start('r', state()({ starts: (start) => ({ kid: start({ state: counter }) }) }))
    await sys.settled()
    await sys.stop(q)
    await sys.stop(r)
    // One that stopped, and one its starter started before it stopped; a key its starter's data does not hold, and
    // what one for a key would start; and one a state starts only on a path it is not on
    const places = ['q', 'r/kid', 'p/many/b', 'p/many/a/leaf/x', 'p/many/b/leaf/x', 'n/kid']
    for (const ref of places) await sys.send({ ref }, { type: 'INC' })
    equal(await sys.stop(q), [])
    equal(await sys.stop({ ref: 'p/many/b' }), [])
    await sys.settled()
    equal(defects, [])
    equal(ignored.length, places.length, 'each send is traced as ignored')
    equal(
      places.map((ref) => sys.read({ ref })),
      places.map(() => undefined),
      'and none of it started anything',
    )
  })

  // holds: package.undeliverable-is-reported
  test(`${name}: a stop of a state another started stops nothing, and is a defect naming it and its starter`, async (t) => {
    const { sys, defects } = await reaching(t, kernel)
    equal(await sys.stop({ ref: 'p/kid' }), [])
    await sys.send({ ref: 'p/kid' }, { type: 'INC' })
    equal(sys.read({ ref: 'p/kid' })?.data.n, 1, 'it still runs')
    equal(defects, [{ message: 'p/kid was started by p, which alone stops it, so nothing was stopped', ref: 'p/kid' }])
  })

  // holds: package.undeliverable-is-reported
  test(`${name}: a start refused where a state runs leaves what may run under it as it was`, async (t) => {
    const { sys, defects } = await reaching(t, kernel)
    const q = sys.start(
      'q',
      state()({
        data: {},
        initial: 'idle',
        states: {
          idle: { on: { GO: () => ({ at: 'on' }) } },
          on: { starts: (start) => ({ kid: start({ state: counter }) }) },
        },
      }),
    )
    await sys.settled()
    // The clean-room program: q sits where it starts nothing, and a second start at q is refused by the kernel
    sys.start('q', state()({ data: {}, starts: (start) => ({ other: start({ state: counter }) }) }))
    await sys.settled()
    equal(
      defects,
      [{ message: 'q: a state runs there already, so nothing was started', ref: 'q' }],
      'the start is refused',
    )
    defects.length = 0
    await sys.send({ ref: 'q/kid' }, { type: 'INC' })
    equal(defects, [], 'a send where the running q may start kid is no defect')
    await sys.send({ ref: 'q/other' }, { type: 'INC' })
    equal(
      defects,
      [{ message: 'q/other was sent INC, and no state was ever started there or could be', ref: 'q/other' }],
      'and one where only the refused definition starts a state is, since it never ran',
    )
    defects.length = 0
    await sys.send(q, { type: 'GO' })
    await sys.send({ ref: 'q/kid' }, { type: 'INC' })
    equal([sys.read({ ref: 'q/kid' })?.data.n, defects], [1, []], 'and once q starts kid, the send is taken')
  })

  // holds: package.undeliverable-is-reported
  test(`${name}: what is sent to a state whose start the kernel has yet to take is no defect`, async (t) => {
    const defects = []
    let late
    let sent
    const sys = runtime(kernel)({
      clock: manualClock(),
      onDefect: (defect) => {
        defects.push(defect.message)
        // Told while the host is taking a step, so the start waits its turn, and the send is checked before it
        if (late !== undefined) return
        late = sys.start('late', counter)
        sent = sys.send(late, { type: 'INC' })
      },
    })
    t.after(() => sys.close())
    sys.start('s', counter)
    sys.start('s', counter)
    await sys.settled()
    await sent
    equal(
      [sys.read(late)?.data.n, defects],
      [1, ['s: a state runs there already, so nothing was started']],
      'the send is taken once the state has started, and is no defect',
    )
  })

  // holds: package.undeliverable-is-reported
  test(`${name}: a start refused where a state runs leaves the definition what it starts is held to`, async (t) => {
    const { sys, defects } = await reaching(t, kernel)
    sys.start('notes', counter)
    const kid = defineNet({ peers: { notes: true } }).state()({ data: {} })
    const q = sys.start(
      'q',
      state()({
        data: {},
        initial: 'idle',
        states: {
          idle: { on: { GO: () => ({ at: 'on' }) } },
          on: { starts: (start) => ({ kid: start({ state: kid }) }) },
        },
      }),
    )
    await sys.settled()
    sys.start('q', state()({ data: {} }))
    await sys.settled()
    defects.length = 0
    await sys.send(q, { type: 'GO' })
    await sys.settled()
    equal(
      [sys.read(q), defects.map((defect) => defect.message)],
      [
        undefined,
        ['q/kid says notes is a peer, and notes is a state of this system, so q, which it runs under, is stopped'],
      ],
      'a state the running q starts is held to the definition q runs, not the one refused',
    )
  })

  // holds: package.undeliverable-is-reported
  test(`${name}: a net's name that spells a child's address reaches only a state an input started there`, async (t) => {
    const { sys, defects, ignored } = await reaching(t, kernel)
    const define = defineNet({ resolve: (bare) => bare }).state()
    const counted = define({
      data: { n: 0 },
      on: { INC: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
      answers: { ASK: (_args, { data }) => data.n },
    })
    const via = sys.start(
      'via',
      define({
        on: { TELL: (event, { tell }) => tell(event.to, { type: 'INC' }) },
        answers: { ASK: (args, { forward }) => forward(args) },
      }),
    )
    sys.start('r', counted)
    await sys.settled()
    const kid = { ref: 'p/kid' }

    // The clean-room program: `p/kid` is a name of the net, and the state that runs there is p's child
    await sys.send(via, { type: 'TELL', to: 'p/kid' })
    await sys.settled()
    equal(sys.read(kid)?.data.n, 0, 'told by the net, the child takes nothing')
    equal(
      defects,
      [
        {
          message: 'p/kid was told INC as a state an input started, and p started it, so it was not taken',
          ref: 'p/kid',
        },
      ],
      'and the defect says so',
    )
    const asked = await sys.ask(via, 'ASK', 'p/kid')
    equal(
      asked,
      {
        ok: false,
        failure: { kind: 'unavailable', message: 'p/kid was asked ASK as a state an input started, and p started it' },
      },
      'asked by the net, through work, the child does not answer: it is unavailable',
    )

    // A root that runs at the name is reached, told and asked
    defects.length = 0
    await sys.send(via, { type: 'TELL', to: 'r' })
    equal(
      await sys.ask(via, 'ASK', 'r'),
      { ok: true, value: 1 },
      'a root that runs there takes what it is told, and answers',
    )
    equal(defects, [])

    // Where nothing runs at the name, it is as an address nothing runs at
    await sys.send(via, { type: 'TELL', to: 'gone' })
    await sys.settled()
    equal([defects, ignored.length], [[], 1], 'what is told is ignored, and traced')
    await sys.send(kid, { type: 'INC' })
    equal(sys.read(kid)?.data.n, 1, 'and the child is still reached by its address')
  })
}

// ---- Loud defects and faults (RFC §5.4) ----

/** Captures console.error and console.warn for the duration of a test, restoring both afterwards. */
const captureConsole = (t) => {
  const errors = []
  const warns = []
  const origError = console.error
  const origWarn = console.warn
  console.error = (...args) => void errors.push(args)
  console.warn = (...args) => void warns.push(args)
  t.after(() => {
    console.error = origError
    console.warn = origWarn
  })
  return { errors, warns }
}

// holds: package.defects-are-loud
test('system() with no sinks prints defects to console.error and faults to console.warn, and send still settles', async (t) => {
  const { errors, warns } = captureConsole(t)
  const boom = new Error('handler broke')
  const sys = system({ clock: manualClock() })
  t.after(() => sys.close())

  // 1. Appendix A.2 silent row: handler throws -> send resolves, console.error gets [message, ref, error]
  const h = sys.start(
    'example',
    state()({
      on: {
        BOOM: () => {
          throw boom
        },
        UNKNOWN_PEER: (_e, { tell }) => tell({ peer: 'ghost' }, { type: 'PING' }),
      },
    }),
  )
  await sys.send(h, { type: 'BOOM' })
  equal(errors.length, 1, 'one console.error call for the handler defect')
  equal(errors[0].length, 3, 'defect with ref and error passes exactly [message, ref, error]')
  ok(typeof errors[0][0] === 'string' && errors[0][0].includes('handler broke'), 'first argument is defect.message')
  equal(errors[0][1], 'example', 'second argument is defect.ref')
  equal(errors[0][2], boom, 'third argument is defect.error with its stack')
  ok(typeof errors[0][2].stack === 'string' && errors[0][2].stack.length > 0)

  // 2. Defect with message only (no ref, no error): only [message] is passed
  errors.length = 0
  await sys.send(h, { type: 'UNKNOWN_PEER' })
  equal(errors.length, 1)
  equal(errors[0], ['ghost was told PING, and nothing has that name'])

  // 3. Defect with message and ref (no error): only [message, ref] is passed
  errors.length = 0
  await sys.send(sys.at('never'), { type: 'PING' })
  equal(errors.length, 1)
  equal(errors[0], ['never was sent PING, and no state was ever started there or could be', 'never'])

  // 4. Default onFault: throwing subscriber prints one console.warn(what, error)
  const c = sys.start('c', counter)
  const subBoom = new Error('subscriber broke')
  sys.subscribe(() => {
    throw subBoom
  })
  await sys.send(c, { type: 'INC' })
  equal(warns.length, 1, 'one console.warn call for the subscriber fault')
  equal(warns[0], ['subscriber', subBoom])
})

// holds: package.defects-are-loud
test('a given onDefect or onFault is the only thing called, and a throwing sink is itself reported', async (t) => {
  const { errors, warns } = captureConsole(t)
  const breaking = state()({
    on: {
      BOOM: () => {
        throw new Error('handler broke')
      },
    },
  })

  // 1. Custom onDefect: called exclusively; console.error is not called
  const seen = []
  const quiet = system({ clock: manualClock(), onDefect: (d) => void seen.push(d) })
  t.after(() => quiet.close())
  const q = quiet.start('q', breaking)
  await quiet.send(q, { type: 'BOOM' })
  equal(seen.length, 1)
  equal(errors, [], 'nothing is printed beside a given onDefect')
  equal(warns, [])

  // 2. Custom onFault: called exclusively; console.warn is not called
  const seenFaults = []
  const customFault = system({
    clock: manualClock(),
    onFault: (error, what) => void seenFaults.push([what, error]),
  })
  t.after(() => customFault.close())
  const cf = customFault.start('cf', counter)
  const subErr = new Error('sub err')
  customFault.subscribe(() => {
    throw subErr
  })
  await customFault.send(cf, { type: 'INC' })
  equal(seenFaults, [['subscriber', subErr]])
  equal(warns, [], 'nothing is printed beside a given onFault')

  // 3. Throwing onDefect with no onFault: reported via console.warn('onDefect', err)
  const sinkErr = new Error('defect sink threw')
  const badDefect = system({
    clock: manualClock(),
    onDefect: () => {
      throw sinkErr
    },
  })
  t.after(() => badDefect.close())
  const bd = badDefect.start('bd', breaking)
  await badDefect.send(bd, { type: 'BOOM' })
  // Also test runtime-level defect (send to unknown address) with throwing onDefect
  await badDefect.send(badDefect.at('missing'), { type: 'X' })
  equal(errors, [], 'console.error is not called when a custom onDefect was given')
  equal(warns, [
    ['onDefect', sinkErr],
    ['onDefect', sinkErr],
  ])

  // 4. Throwing onDefect with a working onFault: routed to onFault only
  warns.length = 0
  const routed = []
  const badDefectGoodFault = system({
    clock: manualClock(),
    onDefect: () => {
      throw sinkErr
    },
    onFault: (error, what) => void routed.push([what, error]),
  })
  t.after(() => badDefectGoodFault.close())
  const bdg = badDefectGoodFault.start('bdg', breaking)
  await badDefectGoodFault.send(bdg, { type: 'BOOM' })
  equal(routed, [['onDefect', sinkErr]])
  equal(warns, [])

  // 5. Throwing onFault (from both a throwing subscriber and a throwing onDefect): reported via console.warn('onFault', err)
  const faultSinkErr = new Error('fault sink threw')
  const bothBad = system({
    clock: manualClock(),
    onDefect: () => {
      throw sinkErr
    },
    onFault: () => {
      throw faultSinkErr
    },
  })
  t.after(() => bothBad.close())
  const bb = bothBad.start('bb', breaking)
  const bbc = bothBad.start('bbc', counter)
  bothBad.subscribe(() => {
    throw new Error('sub fail')
  })
  await bothBad.send(bb, { type: 'BOOM' })
  await bothBad.send(bbc, { type: 'INC' })
  equal(warns, [
    ['onFault', faultSinkErr],
    ['onFault', faultSinkErr],
  ])
})

// holds: package.defects-are-loud
test('defectGuard({ expects }) and fromEvents({ expects }) ignore expected defects and fail on unexpected ones', async (t) => {
  const mixed = state()({
    on: {
      EXPECTED: () => {
        throw new Error('expected-boom')
      },
      SURPRISE: () => {
        throw new Error('surprise-boom')
      },
    },
  })

  // defectGuard with expects: expected defect passes check(), still recorded in guard.defects
  const guard = defectGuard({ expects: (d) => d.message.includes('expected-boom') })
  const sys = system({ clock: manualClock(), onDefect: guard.onDefect })
  t.after(() => sys.close())
  const h = sys.start('m', mixed)
  await sys.send(h, { type: 'EXPECTED' })
  equal(guard.defects.length, 1)
  guard.check()

  // unexpected defect still fails check() naming only the unexpected one (and never the expected one)
  await sys.send(h, { type: 'SURPRISE' })
  equal(guard.defects.length, 2)
  throws(
    () => guard.check(),
    (error) => {
      ok(error instanceof Error)
      ok(error.message.startsWith('1 defect(s):'), `expected 1 defect count, got: ${error.message}`)
      ok(error.message.includes('surprise-boom'), `expected surprise-boom, got: ${error.message}`)
      ok(!error.message.includes('expected-boom'), `must not name expected-boom, got: ${error.message}`)
      return true
    },
  )

  // Both defectGuard and fromEvents require `expects` to return strict `true` (truthy non-boolean does not silence)
  const truthyGuard = defectGuard({ expects: () => 'yes' })
  const truthySys = system({ clock: manualClock(), onDefect: truthyGuard.onDefect })
  t.after(() => truthySys.close())
  const th = truthySys.start('t', mixed)
  await truthySys.send(th, { type: 'EXPECTED' })
  throws(() => truthyGuard.check(), /1 defect\(s\):.*expected-boom/)
  await rejects(
    fromEvents({
      state: state()({
        on: {
          EXPECTED: () => {
            throw new Error('expected-boom')
          },
        },
      }),
      events: { EXPECTED: () => ({ type: 'EXPECTED' }) },
      always: () => {},
      expects: () => 'yes',
      steps: 1,
      runs: 1,
      seed: 1,
    }),
    /expected-boom/,
  )

  // fromEvents with expects: passes when all defects are expected
  await fromEvents({
    state: state()({
      on: {
        EXPECTED: () => {
          throw new Error('expected-boom')
        },
      },
    }),
    events: { EXPECTED: () => ({ type: 'EXPECTED' }) },
    always: () => {},
    expects: (d) => d.message.includes('expected-boom'),
    steps: 2,
    runs: 1,
    seed: 1,
  })

  // fromEvents with expects: still fails on an unexpected defect
  await rejects(
    fromEvents({
      state: state()({
        on: {
          SURPRISE: () => {
            throw new Error('surprise-boom')
          },
        },
      }),
      events: { SURPRISE: () => ({ type: 'SURPRISE' }) },
      always: () => {},
      expects: (d) => d.message.includes('expected-boom'),
      steps: 1,
      runs: 1,
      seed: 1,
    }),
    /surprise-boom/,
  )

  // fromEvents: if expects itself throws, the run fails with that error
  await rejects(
    fromEvents({
      state: state()({
        on: {
          BOOM: () => {
            throw new Error('boom')
          },
        },
      }),
      events: { BOOM: () => ({ type: 'BOOM' }) },
      always: () => {},
      expects: () => {
        throw new Error('bad predicate')
      },
      steps: 1,
      runs: 1,
      seed: 1,
    }),
    /bad predicate/,
  )
})

// holds: package.defects-are-loud
test('throwing or absent console methods never break send or throw out of default sinks', async (t) => {
  const errBoom = new Error('console.error forbidden')
  const warnBoom = new Error('console.warn forbidden')
  const breaking = state()({
    on: {
      BOOM: () => {
        throw new Error('handler broke')
      },
    },
  })

  // 1. Throwing console.error: send still settles and console.warn reports ('console.error', errBoom)
  {
    const warns = []
    const origError = console.error
    const origWarn = console.warn
    console.error = () => {
      throw errBoom
    }
    console.warn = (...args) => void warns.push(args)
    try {
      const sys = system({ clock: manualClock() })
      try {
        await sys.send(sys.at('never'), { type: 'PING' })
        equal(warns, [['console.error', errBoom]])
      } finally {
        sys.close()
      }
    } finally {
      console.error = origError
      console.warn = origWarn
    }
  }

  // 2. Throwing console.warn (both after throwing console.error and after throwing custom onDefect): send settles
  {
    const origError = console.error
    const origWarn = console.warn
    console.error = () => {
      throw errBoom
    }
    console.warn = () => {
      throw warnBoom
    }
    try {
      const sys1 = system({ clock: manualClock() })
      const sys2 = system({
        clock: manualClock(),
        onDefect: () => {
          throw new Error('sink threw')
        },
      })
      try {
        await sys1.send(sys1.at('never'), { type: 'PING' })
        await sys2.send(sys2.at('never'), { type: 'PING' })
      } finally {
        sys1.close()
        sys2.close()
      }
    } finally {
      console.error = origError
      console.warn = origWarn
    }
  }

  // 3. Absent globalThis.console (deleted) and empty console object ({}): all defect/fault paths settle cleanly
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'console')
  t.after(() => {
    if (desc !== undefined) Object.defineProperty(globalThis, 'console', desc)
  })
  for (const mode of ['deleted', 'empty']) {
    if (mode === 'deleted') delete globalThis.console
    else Object.defineProperty(globalThis, 'console', { value: {}, writable: true, configurable: true })
    const sys = system({ clock: manualClock() })
    try {
      const h = sys.start('h', breaking)
      const c = sys.start('c', counter)
      sys.subscribe(() => {
        throw new Error('sub fail')
      })
      await sys.send(h, { type: 'BOOM' })
      await sys.send(sys.at('never'), { type: 'PING' })
      await sys.send(c, { type: 'INC' })
    } finally {
      sys.close()
    }
  }
})

test('system() from the package ignores any dynamically passed calls option and runs work on the default runner', async (t) => {
  let customCallsInvoked = 0
  const sys = system({
    clock: manualClock(),
    calls: () => {
      customCallsInvoked += 1
      throw new Error('package system must not forward calls')
    },
  })
  t.after(() => sys.close())
  const h = sys.start(
    'w',
    state()({
      data: { done: false },
      calls: (call) => ({
        go: call.single({
          work: () => 'ok',
          done: () => ({ data: { done: true } }),
        }),
      }),
      on: { GO: (_event, { call }) => void call('go') },
    }),
  )
  await sys.send(h, { type: 'GO' })
  await sys.settled()
  equal(customCallsInvoked, 0, 'package system never invokes a dynamically supplied calls port')
  equal(sys.read(h)?.data.done, true, 'work still settles on the host default promise runner')
})

// holds: data.plain-values
test('package refuses non-plain values and cycles naming the path (A.6, A.11, A.2 Map row) and normalises thrown work errors', async (t) => {
  // Appendix A.11 & A.2 Map row: Map in state data is refused by state()/define()
  throws(
    () =>
      state()({
        data: { counts: new Map([['x', 1]]), n: 0 },
        on: { KEPT: () => ({ data: (draft) => void draft.counts.set('x', 2) }) },
      }),
    /counts.*Map|Map.*counts/,
    'A.11 / A.2 Map row: Map in state data is refused at definition time naming the path',
  )

  // Appendix A.6: function and class instance in event/data are refused naming the path
  class Thing {
    #n = 1
    get n() {
      return this.#n
    }
  }
  const defects = []
  const sys = system({ clock: manualClock(), onDefect: (d) => void defects.push(d.message) })
  t.after(() => sys.close())
  const s = sys.start(
    's',
    state()({
      data: { fn: null, thing: null, seen: null },
      on: {
        SET: (e) => ({ data: { fn: e.fn, thing: e.thing } }),
        BAD_CHANGE: () => ({ data: { seen: { nested: new Map([['a', 1]]) } } }),
      },
      answers: {
        BAD_ANS: () => ({ at: new Date(0) }),
      },
    }),
  )
  await sys.send(s, { type: 'SET', fn: () => 42, thing: new Thing() })
  equal(sys.read(s)?.data, { fn: null, thing: null, seen: null }, 'A.6: refused event keeps nothing')
  ok(defects.at(-1)?.includes('fn') && defects.at(-1)?.includes('function'), `A.6 names fn/function: ${defects.at(-1)}`)

  await sys.send(s, { type: 'SET', fn: null, thing: new Thing() })
  ok(defects.at(-1)?.includes('thing') && defects.at(-1)?.includes('Thing'), `A.6 names thing/Thing: ${defects.at(-1)}`)

  // Cross-realm Date refused without relying on instanceof
  await sys.send(s, { type: 'SET', fn: null, thing: vm.runInNewContext('new Date(0)') })
  ok(
    defects.at(-1)?.includes('thing') && defects.at(-1)?.includes('Date'),
    `cross-realm Date refused: ${defects.at(-1)}`,
  )

  // Non-plain handler change & answer refused
  await sys.send(s, { type: 'BAD_CHANGE' })
  ok(
    defects.at(-1)?.includes('seen.nested') && defects.at(-1)?.includes('Map'),
    `handler change refuses nested Map: ${defects.at(-1)}`,
  )
  const badAns = await sys.ask(s, 'BAD_ANS', {})
  ok(!badAns.ok && badAns.failure.kind === 'failed', 'non-plain answer fails ask')
  ok(defects.at(-1)?.includes('at') && defects.at(-1)?.includes('Date'), `answer refuses Date at at: ${defects.at(-1)}`)

  // Work-error normalisation across both kernels: throwing Error / code / cause / class / plain object / cycle / null-proto / cross-realm Error is an ordinary failed outcome, never a defect
  class CustomFailure {
    constructor(label) {
      this.label = label
    }
    toString() {
      return `CustomFailure(${this.label})`
    }
  }
  const cases = [
    [
      'plain Error',
      () => {
        throw new Error('x')
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.message, 'x')
        equal(failure.error.name, 'Error')
        equal(failure.error.message, 'x')
        ok(typeof failure.error.stack === 'string' && failure.error.stack.length > 0)
      },
    ],
    [
      'Error with text code',
      () => {
        throw Object.assign(new Error('missing'), { code: 'ENOENT' })
      },
      (failure) => {
        equal(failure.message, 'missing')
        equal(failure.error.code, 'ENOENT')
      },
    ],
    [
      'Error with numeric code',
      () => {
        throw Object.assign(new Error('http'), { code: 503 })
      },
      (failure) => {
        equal(failure.error.code, 503)
      },
    ],
    [
      'Error with non-plain code omits code without a defect',
      () => {
        throw Object.assign(new Error('bad code'), { code: new Map() })
      },
      (failure) => {
        equal(failure.error.name, 'Error')
        equal(failure.error.message, 'bad code')
        ok(!('code' in failure.error))
      },
    ],
    [
      'thrown Array subclass becomes { name: Thrown, message }',
      () => {
        class SubArray extends Array {}
        throw new SubArray(1, 2)
      },
      (failure) => {
        equal(failure.error, { name: 'Thrown', message: '1,2' })
      },
    ],
    [
      'thrown root function becomes { name: Thrown, message }',
      () => {
        throw () => 42
      },
      (failure) => {
        equal(failure.error.name, 'Thrown')
        ok(failure.error.message.includes('42'))
      },
    ],
    [
      'thrown plain object holding a function becomes { name: Thrown, message }',
      () => {
        throw { fn: () => 42 }
      },
      (failure) => {
        equal(failure.error, { name: 'Thrown', message: '[object Object]' })
      },
    ],
    [
      'thrown plain object holding a getter becomes { name: Thrown, message }',
      () => {
        throw Object.defineProperty({}, 'g', { get: () => 1, enumerable: true })
      },
      (failure) => {
        equal(failure.error, { name: 'Thrown', message: '[object Object]' })
      },
    ],
    [
      'thrown Array with Object.prototype becomes { name: Thrown, message }',
      () => {
        throw Object.setPrototypeOf([1, 2], Object.prototype)
      },
      (failure) => {
        equal(failure.error, { name: 'Thrown', message: '[object Array]' })
      },
    ],
    [
      'thrown Uint8Array with Object.prototype becomes { name: Thrown, message }',
      () => {
        throw Object.setPrototypeOf(new Uint8Array([1, 2]), Object.prototype)
      },
      (failure) => {
        equal(failure.error.name, 'Thrown')
      },
    ],
    [
      'thrown plain object preserves non-enumerable own property descriptor',
      () => {
        throw Object.defineProperty({ a: 1 }, 'hidden', { value: 2, enumerable: false, configurable: true })
      },
      (failure) => {
        equal(failure.error.a, 1)
        const desc = Object.getOwnPropertyDescriptor(failure.error, 'hidden')
        equal(desc?.value, 2)
        equal(desc?.enumerable, false)
      },
    ],
    [
      'Error with nested cause (Error -> CustomFailure)',
      () => {
        const inner = new Error('inner', { cause: new CustomFailure('root') })
        throw new Error('outer', { cause: inner })
      },
      (failure) => {
        equal(failure.error.name, 'Error')
        equal(failure.error.message, 'outer')
        equal(failure.error.cause.name, 'Error')
        equal(failure.error.cause.message, 'inner')
        equal(failure.error.cause.cause, { name: 'Thrown', message: 'CustomFailure(root)' })
      },
    ],
    [
      'Error with cyclic cause',
      () => {
        const loop = new Error('loop')
        loop.cause = loop
        throw loop
      },
      (failure) => {
        equal(failure.error.name, 'Error')
        equal(failure.error.message, 'loop')
        equal(failure.error.cause, { name: 'Thrown', message: '[Circular]' })
      },
    ],
    [
      'thrown class instance becomes { name: Thrown, message }',
      () => {
        throw new CustomFailure('boom')
      },
      (failure) => {
        equal(failure.message, 'CustomFailure(boom)')
        equal(failure.error, { name: 'Thrown', message: 'CustomFailure(boom)' })
      },
    ],
    [
      'thrown plain acyclic object is kept as-is',
      () => {
        throw { reason: 'quota', retryAfter: 30 }
      },
      (failure) => {
        equal(failure.error, { reason: 'quota', retryAfter: 30 })
        ok(Object.isFrozen(failure.error))
      },
    ],
    [
      'thrown plain sparse array preserves length and holes',
      () => {
        const a = []
        a[2] = 'x'
        a.length = 5
        throw a
      },
      (failure) => {
        equal(failure.error.length, 5)
        equal(0 in failure.error, false)
        equal(4 in failure.error, false)
        equal(failure.error[2], 'x')
        ok(Object.isFrozen(failure.error))
      },
    ],
    [
      'thrown plain DAG preserves shared object identity after cloning',
      () => {
        const leaf = { v: 1 }
        throw { left: leaf, right: leaf }
      },
      (failure) => {
        equal(failure.error.left, { v: 1 })
        ok(failure.error.left === failure.error.right)
      },
    ],
    [
      'Error with deep cause chain stops at MAX_CAUSE_DEPTH without stack overflow',
      () => {
        let cur = new Error('leaf')
        for (let i = 0; i < 20; i++) cur = new Error(`e${i}`, { cause: cur })
        throw cur
      },
      (failure) => {
        let node = failure.error
        for (let i = 0; i < 16; i++) node = node.cause
        equal(node.name, 'Thrown')
        ok(!('cause' in node))
      },
    ],
    [
      'Error with throwing message getter is normalised without crashing',
      () => {
        const err = new Error('ok')
        Object.defineProperty(err, 'message', {
          get() {
            throw new Error('getter threw')
          },
          configurable: true,
        })
        throw err
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error.name, 'Error')
        equal(failure.error.message, '')
      },
    ],
    [
      'Error with stateful TOCTOU getters on name, message, and stack reads message once and never leaks a Map',
      () => {
        const flip = (first) => {
          let reads = 0
          return () => (++reads === 1 ? first : new Map())
        }
        const err = new Error('initial')
        Object.defineProperty(err, 'name', { get: flip('FlipErr'), configurable: true })
        Object.defineProperty(err, 'message', { get: flip('first-msg'), configurable: true })
        Object.defineProperty(err, 'stack', { get: flip('first-stack'), configurable: true })
        throw err
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.message, 'first-msg')
        equal(failure.error.name, 'FlipErr')
        equal(failure.error.message, 'first-msg')
        equal(failure.message, failure.error.message)
        equal(failure.error.stack, 'first-stack')
      },
    ],
    [
      'Error with stateful TOCTOU getter on message flipping on third read (inside plainThrown) never leaks a Map',
      () => {
        let reads = 0
        const err = new Error('initial')
        Object.defineProperty(err, 'message', {
          get() {
            reads += 1
            return reads <= 2 ? 'ok-msg' : new Map()
          },
          configurable: true,
        })
        throw err
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(typeof failure.message, 'string')
        equal(typeof failure.error.message, 'string')
      },
    ],
    ...(() => {
      const counts = { name: 0, msg: 0 }
      return [
        [
          'C-4: Error with non-string message (5 then second) and mutating name (N1 then N2) reads each once',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 5 : 'second'
              },
              configurable: true,
            })
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'N1')
            equal(failure.error.message, '')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'N1: 5')
          },
        ],
        [
          'C-4: Error whose first message read throws and name mutates reads each once',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                if (counts.msg === 1) throw new Error('msg boom')
                return 'second'
              },
              configurable: true,
            })
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'N1')
            equal(failure.error.message, '')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'N1')
          },
        ],
        [
          'C-4: Error whose message returns itself does not re-read name or message',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'SelfErr' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? err : 'second'
              },
              configurable: true,
            })
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'SelfErr')
            equal(failure.error.message, '')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'SelfErr: [Circular]')
          },
        ],
        [
          'C-4: Error with only a mutating name getter and data message reads name once without triggering native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('ok')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'N1')
            equal(failure.error.message, 'ok')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'ok')
          },
        ],
        [
          'C-4: Error with data name and only a mutating message getter reads message once without triggering native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 5 : 'second'
              },
              configurable: true,
            })
            throw err
          },
          (failure) => {
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'Error')
            equal(failure.error.message, '')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'Error: 5')
          },
        ],
        [
          'C-4: Error subclass with prototype getters for name and message reads each once without triggering native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            class ProtoAccErr extends Error {
              get name() {
                counts.name += 1
                return counts.name === 1 ? 'ProtoN1' : 'ProtoN2'
              }
              get message() {
                counts.msg += 1
                return counts.msg === 1 ? 'proto-m1' : 'proto-m2'
              }
            }
            const err = new ProtoAccErr('ignored')
            delete err.message
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'ProtoN1')
            equal(failure.error.message, 'proto-m1')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'proto-m1')
          },
        ],
        [
          'C-4: cross-realm Error with mutating getters reads name and message once without triggering cross-realm native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = vm.runInNewContext('new Error("x")')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'CrossN1' : 'CrossN2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 'cross-m1' : 'cross-m2'
              },
              configurable: true,
            })
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'CrossN1')
            equal(failure.error.message, 'cross-m1')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'cross-m1')
          },
        ],
        [
          'C-4: Error with empty name and non-string message formats summary without leading colon',
          () => {
            const err = new Error('ignored')
            Object.defineProperty(err, 'name', { value: '', configurable: true })
            Object.defineProperty(err, 'message', { value: 5, configurable: true })
            throw err
          },
          (failure) => {
            equal(failure.kind, 'failed')
            equal(failure.error.name, '')
            equal(failure.error.message, '')
            equal(failure.message, '5')
          },
        ],
        [
          'C-4: Error with non-empty name and non-string message whose stringification is empty formats summary as name',
          () => {
            const err = new Error('ignored')
            Object.defineProperty(err, 'name', { value: 'EmptyMsgErr', configurable: true })
            Object.defineProperty(err, 'message', { value: { toString: () => '' }, configurable: true })
            throw err
          },
          (failure) => {
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'EmptyMsgErr')
            equal(failure.error.message, '')
            equal(failure.message, 'EmptyMsgErr')
          },
        ],
        [
          'C-4: Proxy Error whose getOwnPropertyDescriptor throws on stack fails closed and reads name and message once',
          () => {
            counts.name = 0
            counts.msg = 0
            const target = new Error('orig')
            Object.defineProperty(target, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'T1' : 'T2'
              },
              configurable: true,
            })
            Object.defineProperty(target, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 5 : 'second'
              },
              configurable: true,
            })
            throw new Proxy(target, {
              getOwnPropertyDescriptor(t, k) {
                if (k === 'stack') throw new Error('stack desc boom')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
              get(t, k, r) {
                if (k === 'stack') return Reflect.get(t, k, t)
                return Reflect.get(t, k, r)
              },
            })
          },
          (failure) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'T1')
            equal(failure.error.message, '')
            equal(failure.error.stack, undefined)
            equal(failure.message, 'T1: 5')
          },
        ],
        [
          'C-4: Error with own undefined message formats summary as name without ": undefined"',
          () => {
            const err = new Error('ignored')
            Object.defineProperty(err, 'message', { value: undefined, configurable: true })
            throw err
          },
          (failure) => {
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'Error')
            equal(failure.error.message, '')
            equal(failure.message, 'Error')
          },
        ],
        [
          'C-4: Proxy Error whose getOwnPropertyDescriptor throws on name fails closed in isDataField and reads name once',
          () => {
            counts.name = 0
            const target = new Error('orig')
            Object.defineProperty(target, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            throw new Proxy(target, {
              getOwnPropertyDescriptor(t, k) {
                if (k === 'name') throw new Error('name desc boom')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
              get(t, k, r) {
                return k === 'stack' ? Reflect.get(t, k, t) : Reflect.get(t, k, r)
              },
            })
          },
          (failure) => {
            equal(counts.name, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'N1')
            equal(failure.error.message, 'orig')
            equal(failure.error.stack, undefined)
          },
        ],
        [
          'C-4: Error with native stack getter beyond prototype depth 64 fails closed and reads name once',
          () => {
            counts.name = 0
            const nativeStackDesc = Object.getOwnPropertyDescriptor(new Error('base'), 'stack')
            let tail = Object.create(Error.prototype)
            Object.defineProperty(tail, 'stack', nativeStackDesc)
            for (let i = 0; i < 65; i++) tail = Object.create(tail)
            tail.name = 'Error'
            tail.message = ''
            const err = new Error('orig')
            delete err.stack
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'S1' : 'S2'
              },
              configurable: true,
            })
            Object.setPrototypeOf(err, tail)
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'S1')
            equal(failure.error.message, 'orig')
            equal(failure.error.stack, undefined)
          },
        ],
        [
          'C-4: Error with mutating name getter and plain string data stack preserves stack and reads name once',
          () => {
            counts.name = 0
            const err = new Error('boom')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'stack', { value: 'custom-data-stack', configurable: true })
            throw err
          },
          (failure) => {
            equal(counts.name, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'N1')
            equal(failure.error.message, 'boom')
            equal(failure.error.stack, 'custom-data-stack')
          },
        ],
        [
          'C-4: Error with mutating name getter beyond prototype depth 64 fails closed in isDataField and reads name once',
          () => {
            counts.name = 0
            let tail = Object.create(Error.prototype)
            Object.defineProperty(tail, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'D1' : 'D2'
              },
              configurable: true,
            })
            for (let i = 0; i < 65; i++) tail = Object.create(tail)
            const target = new Error('orig')
            Object.setPrototypeOf(target, tail)
            let protoCalls = 0
            throw new Proxy(target, {
              getPrototypeOf(t) {
                return ++protoCalls === 1 ? Error.prototype : Reflect.getPrototypeOf(t)
              },
              get(t, k, r) {
                return k === 'stack' ? Reflect.get(t, k, t) : Reflect.get(t, k, r)
              },
            })
          },
          (failure) => {
            equal(counts.name, 1)
            equal(failure.kind, 'failed')
            equal(failure.error.name, 'D1')
            equal(failure.error.message, 'orig')
            equal(failure.error.stack, undefined)
          },
        ],
      ]
    })(),
    [
      'thrown cyclic plain object becomes { name: Thrown, message }',
      () => {
        const cyc = { a: 1 }
        cyc.self = cyc
        throw cyc
      },
      (failure) => {
        equal(failure.error.name, 'Thrown')
        ok(typeof failure.error.message === 'string')
      },
    ],
    [
      'thrown null-prototype object is kept as-is without crashing String()',
      () => {
        const bare = Object.create(null)
        bare.k = 'v'
        throw bare
      },
      (failure) => {
        equal(failure.message, '[object Object]')
        equal(Object.getPrototypeOf(failure.error), null)
        equal(failure.error.k, 'v')
      },
    ],
    [
      'Error with throwing name, code, and cause getters is normalised without crashing',
      () => {
        const err = new Error('getters')
        Object.defineProperty(err, 'name', {
          get() {
            throw new Error('name threw')
          },
          configurable: true,
        })
        Object.defineProperty(err, 'code', {
          get() {
            throw new Error('code threw')
          },
          configurable: true,
        })
        Object.defineProperty(err, 'cause', {
          get() {
            throw new Error('cause threw')
          },
          configurable: true,
        })
        throw err
      },
      (failure) => {
        equal(failure.error.name, 'Error')
        equal(failure.error.message, 'getters')
        ok(!('code' in failure.error))
        ok(!('cause' in failure.error))
      },
    ],
    [
      'Error with stateful TOCTOU getters on code and cause reads each once',
      () => {
        let codeReads = 0
        let causeReads = 0
        const err = new Error('toctou-code-cause')
        Object.defineProperty(err, 'code', {
          get() {
            codeReads += 1
            return codeReads === 1 ? 'E_ONCE' : new Map()
          },
          configurable: true,
        })
        Object.defineProperty(err, 'cause', {
          get() {
            causeReads += 1
            return causeReads === 1 ? 'root-cause' : undefined
          },
          configurable: true,
        })
        throw err
      },
      (failure) => {
        equal(failure.error.code, 'E_ONCE')
        equal(failure.error.cause, 'root-cause')
      },
    ],
    [
      'Error with empty message and falsy defined cause preserves both verbatim',
      () => {
        throw new Error('', { cause: 0 })
      },
      (failure) => {
        equal(failure.message, '')
        equal(failure.error.name, 'Error')
        equal(failure.error.message, '')
        ok('cause' in failure.error)
        equal(failure.error.cause, 0)
      },
    ],
    [
      'Error with numeric non-string message falls back to safeText(error) rather than String(raw)',
      () => {
        const err = new Error('orig')
        Object.defineProperty(err, 'message', { value: 123, configurable: true })
        throw err
      },
      (failure) => {
        equal(failure.message, 'Error: 123')
        equal(failure.error.name, 'Error')
        equal(failure.error.message, '')
      },
    ],
    [
      'thrown plain object holding a nested non-enumerable getter becomes { name: Thrown, message }',
      () => {
        throw {
          nested: Object.defineProperty({}, 'g', {
            get: () => 1,
            enumerable: false,
          }),
        }
      },
      (failure) => {
        equal(failure.error.name, 'Thrown')
      },
    ],
    [
      'Error with non-string name, message, stack and undefined cause is normalised plain without a defect',
      () => {
        const err = new Error('orig', { cause: undefined })
        Object.defineProperty(err, 'name', { value: new Map(), configurable: true })
        Object.defineProperty(err, 'message', { value: new Map(), configurable: true })
        Object.defineProperty(err, 'stack', { value: new Map(), configurable: true })
        throw err
      },
      (failure) => {
        equal(typeof failure.message, 'string')
        equal(failure.error.name, 'Error')
        equal(failure.error.message, '')
        ok(!('stack' in failure.error))
        ok(!('cause' in failure.error))
      },
    ],
    [
      'object whose prototype has name Error without empty message is not treated as Error',
      () => {
        const fakeProto = { name: 'Error' }
        throw Object.create(fakeProto)
      },
      (failure) => {
        equal(failure.error.name, 'Thrown')
      },
    ],
    [
      'thrown cross-realm Error is normalised as Error',
      () => {
        throw vm.runInNewContext('Object.assign(new TypeError("cross"), { code: "E_CROSS" })')
      },
      (failure) => {
        equal(failure.message, 'cross')
        equal(failure.error.name, 'TypeError')
        equal(failure.error.message, 'cross')
        equal(failure.error.code, 'E_CROSS')
      },
    ],
    [
      'thrown revoked Proxy is normalised as Thrown without rejecting',
      () => {
        const { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        throw proxy
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error.name, 'Thrown')
        equal(failure.error.message, '[unprintable]')
      },
    ],
    [
      'thrown Proxy with throwing getPrototypeOf trap is normalised as Thrown without rejecting',
      () => {
        throw new Proxy(
          {},
          {
            getPrototypeOf() {
              throw new Error('proto trap threw')
            },
          },
        )
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error.name, 'Thrown')
        ok(typeof failure.error.message === 'string' && failure.error.message.length > 0)
      },
    ],
    [
      'thrown lying Proxy hiding a non-plain Map on first ownKeys call is cloned plain without a defect',
      () => {
        let lied = false
        throw new Proxy(
          { a: 1, hid: new Map() },
          {
            ownKeys(t) {
              if (!lied) {
                lied = true
                return ['a']
              }
              return Reflect.ownKeys(t)
            },
          },
        )
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error, { a: 1 })
      },
    ],
    [
      'thrown Proxy with cyclic prototype chain (lying on first getPrototypeOf) is normalised as Thrown without hanging',
      () => {
        let calls = 0
        const p = new Proxy(
          {},
          {
            getPrototypeOf() {
              calls += 1
              return calls === 1 ? Object.prototype : p
            },
          },
        )
        throw p
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error.name, 'Thrown')
        ok(typeof failure.error.message === 'string' && failure.error.message.length > 0)
      },
    ],
    [
      'thrown Proxy with direct self-prototype cycle is normalised as Thrown without hanging',
      () => {
        const p = new Proxy({}, { getPrototypeOf: () => p })
        throw p
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error.name, 'Thrown')
        ok(typeof failure.error.message === 'string' && failure.error.message.length > 0)
      },
    ],
    [
      'thrown plain-object Proxy with spoofed toString trap formats cloned plain value without invoking Proxy trap',
      () => {
        throw new Proxy(
          { a: 1 },
          {
            get(target, key, receiver) {
              if (key === 'toString') return () => 'spoofed-text'
              return Reflect.get(target, key, receiver)
            },
          },
        )
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.message, '[object Object]')
        equal(failure.error, { a: 1 })
      },
    ],
    [
      'thrown Proxy fabricating an unbounded prototype chain is normalised as Thrown without hanging',
      () => {
        const chain = () => new Proxy({}, { getPrototypeOf: () => chain() })
        throw chain()
      },
      (failure) => {
        equal(failure.kind, 'failed')
        equal(failure.error.name, 'Thrown')
        ok(typeof failure.error.message === 'string' && failure.error.message.length > 0)
      },
    ],
  ]

  const unhandled = []
  const onUnhandled = (reason) => unhandled.push(reason)
  process.on('unhandledRejection', onUnhandled)
  t.after(() => process.off('unhandledRejection', onUnhandled))

  for (const [kname, kernel] of [
    ['reference', reference],
    ['core', core],
  ]) {
    for (const mode of ['async', 'sync']) {
      const kdefects = []
      const ksys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => void kdefects.push(d.message) })
      t.after(() => ksys.close())
      let thrower = () => {
        throw new Error('x')
      }
      const wh = ksys.start(
        'w',
        state()({
          data: { last: null },
          calls: (call) => ({
            run: call.single({
              work: mode === 'async' ? async () => thrower() : () => thrower(),
              done: (outcome) => ({ data: { last: outcome.ok ? null : outcome.failure } }),
            }),
          }),
          on: { GO: (_e, { call }) => void call('run') },
        }),
      )
      for (const [label, fn, check] of cases) {
        thrower = fn
        await ksys.send(wh, { type: 'GO' })
        await ksys.settled()
        equal(kdefects, [], `${kname} (${mode}) / ${label}: throwing from work produces zero defects`)
        check(ksys.read(wh)?.data.last)
      }
    }
  }
  equal(unhandled, [], 'no unhandled rejections from hostile thrown work values')
})

// holds: data.plain-values
test('emitted declarations enforce strict Error identity under the required lib: es2022 floor (and show why es2021 is below the floor)', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
  const distDoor = path.join(root, 'dist', 'door', 'index.d.ts')
  if (!fs.existsSync(distDoor)) {
    execFileSync(process.execPath, [tsc, '-b'], { cwd: root, encoding: 'utf8' })
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apack-state-es2022-floor-'))
  try {
    const probe = path.join(dir, 'probe.ts')
    const importPath = path.join(root, 'dist', 'package', 'index.js').replaceAll('\\', '/')
    fs.writeFileSync(
      probe,
      [
        `import { state } from '${importPath}'`,
        'type MutableErrorRecord = { name: string; message: string; stack?: string }',
        'export const recOk = state<{ data: { err: MutableErrorRecord | null } }>()({ data: { err: null } })',
        'export const errRefused = state<{ data: { err: Error | null } }>()({',
        '  // @ts-expect-error real Error is refused under strict identity',
        '  data: { err: null },',
        '})',
      ].join('\n'),
    )
    const runTsc = (lib) => {
      try {
        execFileSync(
          process.execPath,
          [
            tsc,
            '--ignoreConfig',
            '--noEmit',
            '--strict',
            '--module',
            'nodenext',
            '--moduleResolution',
            'nodenext',
            '--target',
            'es2022',
            '--lib',
            lib,
            '--skipLibCheck',
            'false',
            probe,
          ],
          { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
        )
        return { ok: true, output: '' }
      } catch (error) {
        const out = `${String(error.stdout ?? '')}\n${String(error.stderr ?? '')}`
        return { ok: false, output: out }
      }
    }
    const es2022 = runTsc('es2022')
    ok(es2022.ok, `emitted .d.ts must compile cleanly with --lib es2022:\n${es2022.output}`)

    // Under --lib es2021 (below the declared floor), ES2021 Error lacks `cause?: unknown`, so MutableErrorRecord is
    // structurally identical to ES2021 Error and is refused — pinning why `lib: es2022` is required.
    const es2021 = runTsc('es2021')
    ok(!es2021.ok, 'emitted .d.ts must reject MutableErrorRecord under --lib es2021 (below es2022 floor)')
    ok(
      es2021.output.includes('data holds an Error, which is not plain data'),
      `expected ES2021 Error-shape refusal under --lib es2021, got:\n${es2021.output}`,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// holds: data.plain-values
test('system.send with hostile Proxy event never throws synchronously and reports a defect on both kernels', async (t) => {
  const box = state()({
    data: { n: 0 },
    on: {
      PING: () => ({ data: { n: 1 } }),
    },
  })
  const makeFirstTypeThrow = () =>
    new Proxy(
      { type: 'PING' },
      {
        get(target, key, receiver) {
          if (key === 'type') throw new Error('send type trap')
          return Reflect.get(target, key, receiver)
        },
      },
    )
  const makeSecondTypeThrow = () => {
    let reads = 0
    return new Proxy(
      { type: 'PING' },
      {
        get(target, key, receiver) {
          if (key === 'type') {
            reads += 1
            if (reads >= 2) throw new Error('send second type trap')
          }
          return Reflect.get(target, key, receiver)
        },
      },
    )
  }

  for (const [kname, kernel] of [
    ['reference', reference],
    ['core', core],
  ]) {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    const h = sys.start('box', box)

    // 1. Named running handle with 1st-read throwing event Proxy: does not throw synchronously; kernel refuses cleanly
    await sys.send(h, makeFirstTypeThrow())
    equal(defects.length, 1, `${kname}: send to running handle with throwing type Proxy emits one defect`)
    ok(defects[0].includes('an input was not taken'), `${kname}: send refusal uses kernel input wording: ${defects[0]}`)

    // 2. Named running handle with 2nd-read throwing event Proxy: runtime does not read event.type eagerly, so kernel delivers cleanly
    defects.length = 0
    await sys.send(h, makeSecondTypeThrow())
    equal(defects, [], `${kname}: send to running handle does not trigger 2nd type read`)
    equal(sys.read(h)?.data.n, 1, `${kname}: event was delivered to running handle`)

    // 3. Unnamed handle with 1st-read throwing event Proxy: runtime catches typeOf error and emits unnamed defect
    defects.length = 0
    await sys.send(sys.at('ghost'), makeFirstTypeThrow())
    equal(defects.length, 1, `${kname}: send to unnamed handle with throwing type Proxy emits one defect`)
    ok(
      defects[0].includes('ghost was sent an event, and no state was ever started there or could be'),
      `${kname}: unnamed send falls back to "an event": ${defects[0]}`,
    )

    // 4. R1-1: Unnamed handle with TOCTOU type Proxy (1st read 'PING', 2nd read Symbol or throwing toString) never throws synchronously
    for (const [label, second] of [
      ['Symbol', Symbol('boom')],
      [
        'throwing toString',
        {
          toString() {
            throw new Error('toString boom')
          },
        },
      ],
    ]) {
      let typeReads = 0
      const flipEvent = new Proxy(
        { type: 'PING' },
        {
          get(target, key, receiver) {
            if (key === 'type') {
              typeReads += 1
              return typeReads === 1 ? 'PING' : second
            }
            return Reflect.get(target, key, receiver)
          },
        },
      )
      defects.length = 0
      await sys.send(sys.at('ghost'), flipEvent)
      equal(typeReads, 1, `${kname}: unnamed send (${label}) reads event.type once`)
      equal(defects.length, 1, `${kname}: unnamed send (${label}) emits one defect without throwing`)
      ok(
        defects[0].includes('ghost was sent PING, and no state was ever started there or could be'),
        `${kname}: unnamed send (${label}) uses first-read type: ${defects[0]}`,
      )
    }

    // 5. R1-5: outside.peer defect paths (unknown peer & peer colliding with running state) use safe typeOf and emit defect, not fault
    const peerDefects = []
    const peerFaults = []
    const peerSys = runtime(kernel)({
      clock: manualClock(),
      onDefect: (d) => void peerDefects.push(d.message),
      onFault: (f) =>
        void peerFaults.push(`${f.where}:${f.error instanceof Error ? f.error.message : String(f.error)}`),
    })
    t.after(() => peerSys.close())
    const teller = state()({
      data: {},
      on: {
        TELL_UNKNOWN: (_e, { tell }) => {
          tell({ peer: 'missing-peer' }, makeSecondTypeThrow())
        },
        TELL_COLLIDE: (_e, { tell }) => {
          tell({ peer: 'other' }, makeSecondTypeThrow())
        },
      },
    })
    const th = peerSys.start('teller', teller)
    peerSys.start('other', box)
    await peerSys.send(th, { type: 'TELL_UNKNOWN' })
    await peerSys.send(th, { type: 'TELL_COLLIDE' })
    equal(peerFaults, [], `${kname}: outside.peer emits no fault for 2nd-read throwing event Proxy`)
    equal(peerDefects.length, 2, `${kname}: outside.peer emits both expected defects`)
    ok(
      peerDefects[0].includes('missing-peer was told an event, and nothing has that name'),
      `${kname}: unknown peer defect falls back to "an event": ${peerDefects[0]}`,
    )
    ok(
      peerDefects[1].includes('other was told an event as a peer, and other is a state of this system'),
      `${kname}: colliding peer defect falls back to "an event": ${peerDefects[1]}`,
    )
  }
})

// holds: step.named-run
test('Vue binding sends the shown run, keeps it while shown nothing, drops box with last reader, and switches targets without tracking', async (t) => {
  const makeWatermarkStore = () => {
    let commit = 0
    let durable = 0
    let held = false
    const watchers = new Set()
    const store = {
      watermark: true,
      step(run) {
        let okStep = false
        try {
          run((inner) => inner())
          okStep = true
        } finally {
          if (okStep && held) commit += 1
        }
        return { kind: 'committed', commit }
      },
      committed: () => commit,
      durable: () => durable,
      watch: (told) => {
        watchers.add(told)
        return () => void watchers.delete(told)
      },
    }
    return {
      store,
      hold: () => {
        held = true
      },
      flush: () => {
        held = false
        durable = commit
        for (const w of watchers) w.durable(durable)
      },
    }
  }

  for (const [kname, makeSys] of [
    ['the reference', (options) => runtime(reference)(options)],
    ['core (package)', (options) => system(options)],
  ]) {
    const { store, hold, flush } = makeWatermarkStore()
    const defects = []
    const traces = []
    const sys = makeSys({
      clock: manualClock(),
      store,
      onDefect: (d) => void defects.push(d.message),
      trace: (about, line) => void traces.push({ about, line }),
    })
    t.after(() => sys.close())

    const app = createApp({ render: () => null })
    const { provide, useState } = vueBinding()
    provide(app, sys)

    const mount = (fn) => {
      const scope = effectScope()
      t.after(() => scope.stop())
      return { scope, got: scope.run(() => app.runWithContext(fn)) }
    }

    const itemDef = state()({
      data: { n: 0, tag: '' },
      on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
      answers: { GET: (_a, { data }) => data.n },
    })
    const hostDef = state()({
      data: { keys: ['k1'], tag: 'v1' },
      starts: (start) => ({
        item: start({ each: 'keys', from: ['tag'], args: (d) => ({ tag: d.tag }), state: itemDef }),
      }),
      on: {
        KEYS: (e) => ({ data: { keys: e.keys } }),
        RETAG: (e) => ({ data: { tag: e.tag } }),
      },
    })

    // 1. Keyed child removed & published (shown nothing), re-added & held at gate -> click reaches nothing (kills M4)
    const ph = sys.start('parent', hostDef)
    const pMounted = mount(() => useState('parent'))
    const k1Mounted = mount(() => useState(() => pMounted.got.child('item', 'k1')))
    equal(k1Mounted.got.state.value?.data.n, 0, `${kname}: k1 initially shown`)
    await k1Mounted.got.send({ type: 'INC' })
    equal(k1Mounted.got.state.value?.data.n, 1, `${kname}: click on run 1 increments k1`)

    // Remove k1 and publish so component is shown nothing (`undefined`) while keeping run 1 in the box
    await sys.send(ph, { type: 'KEYS', keys: [] })
    equal(k1Mounted.got.state.value, undefined, `${kname}: k1 shown as undefined after removal`)

    // Hold durability gate, re-add k1 (run 2 committed, NOT yet shown in Vue), click while shown nothing
    hold()
    const reAddP = sys.send(ph, { type: 'KEYS', keys: ['k1'] })
    equal(k1Mounted.got.state.value, undefined, `${kname}: Vue still shown nothing while re-add is held`)
    const staleClickP = k1Mounted.got.send({ type: 'INC' })
    flush()
    await reAddP
    await staleClickP
    equal(
      k1Mounted.got.state.value?.data.n,
      0,
      `${kname}: click while shown nothing named ended run 1 and did not increment run 2`,
    )
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line === 'parent/item/k1: the run named for INC has ended'),
      `${kname}: stale click while shown nothing emitted ended-run trace`,
    )

    // Click again now that run 2 is shown -> reaches run 2
    await k1Mounted.got.send({ type: 'INC' })
    equal(k1Mounted.got.state.value?.data.n, 1, `${kname}: click after run 2 is shown increments run 2`)

    // 1a. Synchronous watcher firing on start (from stopped) or same-step restart already sees the new run
    const syncRestartChild = state()({
      data: { ver: given, n: 0 },
      on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })
    const syncRestartHost = state()({
      data: { show: true, ver: 1 },
      starts: (start) => ({
        one: start({
          from: ['show', 'ver'],
          args: (d) => (d.show ? { ver: d.ver } : undefined),
          state: syncRestartChild,
        }),
      }),
      on: {
        SET: (e) => ({ data: { show: e.show, ver: e.ver } }),
      },
    })
    const srH = sys.start('sr', syncRestartHost)
    const srTop = mount(() => useState('sr'))
    const srKid = mount(() => useState(() => srTop.got.child('one')))
    const srSends = []
    srKid.scope.run(() => {
      watch(
        () => srKid.got.state.value?.data.ver,
        (ver) => {
          if (ver === 2 || ver === 3) srSends.push(srKid.got.send({ type: 'INC' }))
        },
        { flush: 'sync' },
      )
    })
    // Same-step restart (mirror already exists): sync watcher on ver === 2 sends to run 2 immediately
    await sys.send(srH, { type: 'SET', show: true, ver: 2 })
    await Promise.all(srSends)
    srSends.length = 0
    equal(srKid.got.state.value?.data.n, 1, `${kname}: sync watcher on same-step restart sends to the new run`)
    // Stop then start (mirror recreated): sync watcher on ver === 3 sends to run 3 immediately
    await sys.send(srH, { type: 'SET', show: false, ver: 2 })
    await sys.send(srH, { type: 'SET', show: true, ver: 3 })
    await Promise.all(srSends)
    equal(srKid.got.state.value?.data.n, 1, `${kname}: sync watcher on start after stop sends to the new run`)

    // 1b. Same-step restart with identical visible snapshot data still advances the box's run
    const sameChild = state()({
      data: { ver: given, n: 0 },
      entered: () => ({ data: { ver: 0 } }),
      on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })
    const sameHost = state()({
      data: { ver: 1 },
      starts: (start) => ({
        one: start({ from: ['ver'], args: (d) => ({ ver: d.ver }), state: sameChild }),
      }),
      on: { BUMP: (_e, { data }) => ({ data: { ver: data.ver + 1 } }) },
    })
    const sameH = sys.start('same', sameHost)
    const sameTop = mount(() => useState('same'))
    const sameKid = mount(() => useState(() => sameTop.got.child('one')))
    equal(sameKid.got.state.value?.data, { ver: 0, n: 0 })
    // Restart child in one step (new args -> new run) while keeping identical visible snapshot (`ver: 0, n: 0`)
    await sys.send(sameH, { type: 'BUMP' })
    await sameKid.got.send({ type: 'INC' })
    equal(sameKid.got.state.value?.data.n, 1, `${kname}: same-step restart with identical data advances shown run`)

    // 1c. B-2 Scenario A: a sync watch on the PARENT calling the CHILD's Bound.send (or stopping the child's scope
    // before sending) when the parent's step restarts the child in one step must see the child's new run.
    const scenAH = sys.start('scenA', syncRestartHost)
    const scenATop = mount(() => useState('scenA'))
    const scenAKid = mount(() => useState(() => scenATop.got.child('one')))
    const scenAKid2 = mount(() => useState(() => scenATop.got.child('one')))
    const scenANamedKid = mount(() => useState('scenA/one'))
    const scenASends = []
    scenATop.scope.run(() => {
      watch(
        () => scenATop.got.state.value.data.ver,
        (ver) => {
          if (ver === 2) scenASends.push(scenAKid.got.send({ type: 'INC' }))
          if (ver === 3) {
            // Even if the parent's sync watcher unmounts all child readers before calling their Bound.send,
            // onScopeDispose syncs each reader's snapshot and run from `shown` before freezing it at run 3.
            scenAKid.scope.stop()
            scenAKid2.scope.stop()
            scenANamedKid.scope.stop()
            scenASends.push(scenAKid.got.send({ type: 'INC' }))
            scenASends.push(scenAKid2.got.send({ type: 'INC' }))
            scenASends.push(scenANamedKid.got.send({ type: 'INC' }))
          }
        },
        { flush: 'sync' },
      )
    })
    await sys.send(scenAH, { type: 'SET', show: true, ver: 2 })
    await Promise.all(scenASends)
    scenASends.length = 0
    equal(
      [scenAKid.got.state.value?.data.ver, scenAKid.got.state.value?.data.n],
      [2, 1],
      `${kname}: B-2 Scenario A: parent sync watch calling child Bound.send reaches restarted child run 2`,
    )
    // Retain the child's mirror view in an outer scope before the parent's sync watcher unmounts scenAKid & scenAKid2:
    // the shared subscriber skips the now-deleted entry so the stopped mirror is not mutated or re-triggered.
    const retainedKidView = scenAKid.got.state.value
    const retainedSeen = []
    const retainedScope = effectScope()
    t.after(() => retainedScope.stop())
    retainedScope.run(() => {
      watch(
        () => retainedKidView?.data.ver,
        (v) => void retainedSeen.push(v),
        { flush: 'sync', immediate: true },
      )
    })
    equal(retainedSeen, [2], `${kname}: retained view starts at ver 2`)
    await sys.send(scenAH, { type: 'SET', show: true, ver: 3 })
    await Promise.all(scenASends)
    equal(
      [sys.read(scenATop.got.child('one'))?.data.ver, sys.read(scenATop.got.child('one'))?.data.n],
      [3, 3],
      `${kname}: B-2 Scenario A: parent sync watch stopping all child scopes before Bound.send froze run 3 on every reader`,
    )
    equal(
      [scenAKid.got.state.value?.data.ver, scenAKid2.got.state.value?.data.ver, scenANamedKid.got.state.value.data.ver],
      [3, 3, 3],
      `${kname}: B-2 Scenario A: mid-step scope disposal snaps handle and named state.value to run 3 (matching frozen run 3)`,
    )
    equal(
      [retainedKidView?.data.ver, retainedSeen],
      [2, [2]],
      `${kname}: unmounted child entry is not mutated when subscriber reaches it (stopped mirror stays frozen)`,
    )

    // 1c-2. Mounting a second binding during a sibling's sync watcher (Scenario A) when a child stops in that step
    // must sync the shared entry to `shown` so the new binding never captures a torn pre-step view beside an undefined run.
    // Also disposing existing handle/named readers mid-step on stop snaps handle-form to undefined and preserves
    // named-form's last shown snapshot.
    const tornH = sys.start('tornA', syncRestartHost)
    await sys.send(sys.at('tornA/one'), { type: 'INC' })
    const tornTop = mount(() => useState('tornA'))
    const tornNamed1 = mount(() => useState('tornA/one'))
    const tornStopHandle = mount(() => useState(() => tornTop.got.child('one')))
    const tornStopNamed = mount(() => useState('tornA/one'))
    equal(tornNamed1.got.state.value.data.n, 1)
    let tornNamed2
    let tornHandle2
    let tornHandle2Immediate
    tornTop.scope.run(() => {
      watch(
        () => tornTop.got.state.value.data.show,
        (show) => {
          if (!show) {
            tornStopHandle.scope.stop()
            tornStopNamed.scope.stop()
            tornNamed2 = mount(() => useState('tornA/one'))
            tornHandle2 = mount(() => useState(() => tornTop.got.child('one')))
            tornHandle2Immediate = tornHandle2.got.state.value
          }
        },
        { flush: 'sync' },
      )
    })
    await sys.send(tornH, { type: 'SET', show: false, ver: 1 })
    equal(
      tornStopHandle.got.state.value,
      undefined,
      `${kname}: B-2 Scenario A: handle-form disposed mid-step on stop snaps to undefined (not stale pre-step mirror)`,
    )
    equal(
      tornStopNamed.got.state.value.data.n,
      1,
      `${kname}: B-2 Scenario A: named-form disposed mid-step on stop preserves its last shown snapshot`,
    )
    equal(
      tornHandle2Immediate,
      undefined,
      `${kname}: handle-form mounted in sibling sync watch on stop sees undefined immediately`,
    )
    equal(
      tornHandle2.got.state.value,
      undefined,
      `${kname}: handle-form mounted in sibling sync watch stays undefined after stop`,
    )
    throws(
      () => tornNamed2.got.state.value,
      /no state has run there/,
      `${kname}: named-form mounted in sibling sync watch on stop never captures run 1's stale snapshot`,
    )
    equal(tornNamed1.got.state.value.data.n, 1, `${kname}: existing named reader still shows its last snapshot`)
    tornNamed2.scope.stop()
    tornHandle2.scope.stop()
    tornNamed1.scope.stop()

    // 1d. B-2 Scenario B: a system.subscribe callback registered BEFORE the binding's first reader calls Bound.send,
    // stops a binding's scope, or mounts a second binding on a stopping address.
    const scenBTraces = []
    const scenBDefects = []
    const scenBSys = makeSys({
      clock: manualClock(),
      trace: (about, line) => void scenBTraces.push({ about, line }),
      onDefect: (d) => void scenBDefects.push(d.message),
    })
    t.after(() => scenBSys.close())
    const scenBHost = scenBSys.start('host', syncRestartHost)
    const scenBNamedH = scenBSys.start('solo', itemDef)
    const scenBEmptyH = scenBSys.start('', itemDef)
    const scenBSends = []
    let scenBKidBound
    let scenBNamedBound
    let scenBDisposeKid
    let scenBDisposeNamed
    let scenBDisposeNever
    let scenBDisposeNeverHandle
    let scenBDisposeEmpty
    let scenBTornNamed2
    let scenBTriggered = false
    let scenBNamedTriggered = false
    let scenBDisposeKidTriggered = false
    let scenBDisposeNamedTriggered = false
    let scenBDisposeNeverTriggered = false
    let scenBDisposeEmptyTriggered = false
    let scenBTornStopTriggered = false
    const scenBApp = createApp({ render: () => null })
    const { provide: scenBProvide, useState: scenBUseState } = vueBinding()
    scenBProvide(scenBApp, scenBSys)
    const scenBMount = (read) => {
      const scope = effectScope()
      t.after(() => scope.stop())
      const got = scope.run(() => scenBApp.runWithContext(read))
      return { got, scope }
    }
    // Register BEFORE any Vue reader mounts so this subscriber runs before reading()'s own system.subscribe.
    scenBSys.subscribe((refs) => {
      if (!scenBTriggered && scenBKidBound !== undefined && refs.includes('host/one')) {
        if (scenBSys.read(scenBSys.at('host/one'))?.data.ver === 2) {
          scenBTriggered = true
          scenBSends.push(scenBKidBound.send({ type: 'INC' }))
        }
      }
      if (!scenBDisposeKidTriggered && scenBDisposeKid !== undefined && refs.includes('host/one')) {
        if (scenBSys.read(scenBSys.at('host/one'))?.data.ver === 3) {
          scenBDisposeKidTriggered = true
          scenBDisposeKid.scope.stop()
          scenBSends.push(scenBDisposeKid.got.send({ type: 'INC' }))
        }
      }
      if (!scenBNamedTriggered && scenBNamedBound !== undefined && refs.includes('solo')) {
        if (scenBSys.read(scenBNamedH)?.data.n === 0 && scenBTriggered) {
          scenBNamedTriggered = true
          scenBSends.push(scenBNamedBound.send({ type: 'INC' }))
        }
      }
      if (!scenBDisposeNamedTriggered && scenBDisposeNamed !== undefined && refs.includes('solo2')) {
        if (scenBSys.read(scenBSys.at('solo2'))?.data.n === 0 && scenBNamedTriggered) {
          scenBDisposeNamedTriggered = true
          scenBDisposeNamed.scope.stop()
          scenBSends.push(scenBDisposeNamed.got.send({ type: 'INC' }))
        }
      }
      if (!scenBDisposeNeverTriggered && scenBDisposeNever !== undefined && refs.includes('neverStart')) {
        if (scenBSys.read(scenBSys.at('neverStart')) !== undefined) {
          scenBDisposeNeverTriggered = true
          // Stopping while run 1 is already published in `shown` must freeze run 1 and its snapshot (not `undefined`)
          scenBDisposeNever.scope.stop()
          scenBDisposeNeverHandle.scope.stop()
        }
      }
      if (!scenBDisposeEmptyTriggered && scenBDisposeEmpty !== undefined && refs.includes('')) {
        if (scenBSys.read(scenBEmptyH)?.data.n === 0 && scenBNamedTriggered) {
          scenBDisposeEmptyTriggered = true
          scenBDisposeEmpty.scope.stop()
          scenBSends.push(scenBDisposeEmpty.got.send({ type: 'INC' }))
        }
      }
      if (!scenBTornStopTriggered && refs.includes('tornB') && scenBSys.read(scenBSys.at('tornB')) === undefined) {
        scenBTornStopTriggered = true
        scenBTornNamed2 = scenBMount(() => scenBUseState('tornB'))
      }
    })
    const scenBTop = scenBMount(() => scenBUseState('host'))
    scenBKidBound = scenBMount(() => scenBUseState(() => scenBTop.got.child('one'))).got
    scenBDisposeKid = scenBMount(() => scenBUseState(() => scenBTop.got.child('one')))
    scenBNamedBound = scenBMount(() => scenBUseState('solo')).got
    const scenBSolo2H = scenBSys.start('solo2', itemDef)
    scenBDisposeNamed = scenBMount(() => scenBUseState('solo2'))
    scenBDisposeNever = scenBMount(() => scenBUseState('neverStart'))
    scenBDisposeNeverHandle = scenBMount(() => scenBUseState(() => scenBSys.at('neverStart')))
    scenBDisposeEmpty = scenBMount(() => scenBUseState(() => scenBEmptyH))
    const scenBTornH = scenBSys.start('tornB', itemDef)
    await scenBSys.send(scenBTornH, { type: 'INC' })
    const scenBTornNamed1 = scenBMount(() => scenBUseState('tornB'))
    equal(scenBTornNamed1.got.state.value.data.n, 1)

    await scenBSys.send(scenBHost, { type: 'SET', show: true, ver: 2 })
    await Promise.all(scenBSends)
    scenBSends.length = 0
    equal(scenBTriggered, true, `${kname}: B-2 Scenario B early subscriber fired for child restart`)
    equal(
      [scenBSys.read(scenBSys.at('host/one'))?.data.ver, scenBSys.read(scenBSys.at('host/one'))?.data.n],
      [2, 1],
      `${kname}: B-2 Scenario B: early system.subscribe calling handle-form Bound.send reaches restarted child run`,
    )
    // Early subscriber stopping handle-form scope on ver === 3 freezes run 3, not run 2
    await scenBSys.send(scenBHost, { type: 'SET', show: true, ver: 3 })
    await Promise.all(scenBSends)
    scenBSends.length = 0
    equal(scenBDisposeKidTriggered, true, `${kname}: B-2 Scenario B early subscriber disposed child on ver 3`)
    equal(
      [scenBSys.read(scenBSys.at('host/one'))?.data.ver, scenBSys.read(scenBSys.at('host/one'))?.data.n],
      [3, 1],
      `${kname}: B-2 Scenario B: early system.subscribe stopping handle-form scope freezes newly published run 3`,
    )
    equal(
      scenBDisposeKid.got.state.value?.data.ver,
      3,
      `${kname}: B-2 Scenario B: early system.subscribe stopping handle-form scope snaps state.value to run 3`,
    )

    await scenBSys.send(scenBNamedH, { type: 'INC' })
    await scenBSys.stop(scenBNamedH)
    scenBSys.start('solo', itemDef)
    await Promise.all(scenBSends)
    scenBSends.length = 0
    equal(scenBNamedTriggered, true, `${kname}: B-2 Scenario B early subscriber fired for named restart`)
    equal(
      scenBSys.read(scenBNamedH)?.data.n,
      1,
      `${kname}: B-2 Scenario B: early system.subscribe calling named Bound.send reaches restarted named run`,
    )
    // Early subscriber stopping named-form scope on restart freezes run 2, not run 1
    await scenBSys.send(scenBSolo2H, { type: 'INC' })
    await scenBSys.stop(scenBSolo2H)
    scenBSys.start('solo2', itemDef)
    await Promise.all(scenBSends)
    scenBSends.length = 0
    equal(
      scenBDisposeNamedTriggered,
      true,
      `${kname}: B-2 Scenario B early subscriber disposed named binding on restart`,
    )
    equal(
      scenBSys.read(scenBSolo2H)?.data.n,
      1,
      `${kname}: B-2 Scenario B: early system.subscribe stopping named-form scope freezes newly published run 2`,
    )
    equal(
      scenBDisposeNamed.got.state.value.data.n,
      0,
      `${kname}: B-2 Scenario B: early system.subscribe stopping named-form scope on restart-after-stop snaps state.value to run 2 (not run 1's 1)`,
    )

    // Early subscriber stopping handle-form binding on empty-string address '' freezes run 2 (kills currentRef !== '')
    await scenBSys.send(scenBEmptyH, { type: 'INC' })
    await scenBSys.stop(scenBEmptyH)
    scenBSys.start('', itemDef)
    await Promise.all(scenBSends)
    scenBSends.length = 0
    equal(
      scenBDisposeEmptyTriggered,
      true,
      `${kname}: B-2 Scenario B early subscriber disposed empty-ref handle binding on restart`,
    )
    equal(
      scenBSys.read(scenBEmptyH)?.data.n,
      1,
      `${kname}: B-2 Scenario B: early system.subscribe stopping handle-form on '' freezes newly published run 2`,
    )

    // Early subscriber mounting named binding r2 on stop while r1 stays mounted never captures run 1's snapshot
    await scenBSys.stop(scenBTornH)
    equal(scenBTornStopTriggered, true, `${kname}: B-2 Scenario B early subscriber mounted r2 on stop`)
    throws(
      () => scenBTornNamed2.got.state.value,
      /no state has run there/,
      `${kname}: B-2 Scenario B: named reader mounted in early subscribe on stop never captures run 1's stale snapshot`,
    )
    equal(scenBTornNamed1.got.state.value.data.n, 1, `${kname}: B-2 Scenario B: r1 still shows its last snapshot`)

    // Early subscriber stopping a never-shown named/handle binding as run 1 starts freezes run 1 and its snapshot,
    // so after run 1 stops and run 2 starts, a stale send on the disposed binding does NOT hit run 2 by place.
    const neverH = scenBSys.start('neverStart', itemDef)
    equal(scenBDisposeNeverTriggered, true, `${kname}: B-2 Scenario B early subscriber disposed neverStart on run 1`)
    equal(
      scenBDisposeNever.got.state.value.data.n,
      0,
      `${kname}: B-2 Scenario B: named binding disposed mid-step on start-from-stopped snapped run 1 snapshot (does not throw)`,
    )
    equal(
      scenBDisposeNeverHandle.got.state.value?.data.n,
      0,
      `${kname}: B-2 Scenario B: handle binding disposed mid-step on start-from-stopped snapped run 1 snapshot (not undefined)`,
    )
    await scenBSys.stop(neverH)
    scenBSys.start('neverStart', itemDef)
    await scenBDisposeNever.got.send({ type: 'INC' })
    await scenBDisposeNeverHandle.got.send({ type: 'INC' })
    equal(
      scenBSys.read(neverH)?.data.n,
      0,
      `${kname}: B-2 Scenario B: disposed never-shown bindings froze run 1 and do not send by place to run 2`,
    )
    equal(scenBDefects, [], `${kname}: B-2 Scenario B zero defects`)
    equal(
      scenBTraces.filter((tr) => tr.about === 'ignored').map((tr) => tr.line),
      ['neverStart: the run named for INC has ended', 'neverStart: the run named for INC has ended'],
      `${kname}: B-2 Scenario B emitted ended-run trace only for the stale disposed neverStart sends`,
    )

    // 2. Component never shown a run sends by place; dropping all readers drops the box
    const freshMounted = mount(() => useState(() => pMounted.got.child('item', 'fresh')))
    equal(freshMounted.got.state.value, undefined, `${kname}: fresh child never shown`)
    hold()
    const addFreshP = sys.send(ph, { type: 'KEYS', keys: ['k1', 'fresh'] })
    const byPlaceClickP = freshMounted.got.send({ type: 'INC' })
    flush()
    await addFreshP
    await byPlaceClickP
    equal(
      freshMounted.got.state.value?.data.n,
      1,
      `${kname}: component never shown a run sends by place and reaches the newly started child`,
    )

    // 2b. B-1: while first reader stays mounted remembering run 1, a second reader mounting while nothing is shown
    // must NOT inherit the first reader's ended run — reader 2 sends by place while reader 1 still names run 1.
    await sys.send(ph, { type: 'KEYS', keys: ['k1'] })
    equal(freshMounted.got.state.value, undefined)
    const freshCoMounted = mount(() => useState(() => pMounted.got.child('item', 'fresh')))
    equal(freshCoMounted.got.state.value, undefined, `${kname}: second reader mounted while nothing is shown`)
    hold()
    const addCoFreshP = sys.send(ph, { type: 'KEYS', keys: ['k1', 'fresh'] })
    const coByPlaceP = freshCoMounted.got.send({ type: 'INC' })
    const firstReaderStaleP = freshMounted.got.send({ type: 'INC' })
    flush()
    await addCoFreshP
    await coByPlaceP
    await firstReaderStaleP
    equal(
      freshCoMounted.got.state.value?.data.n,
      1,
      `${kname}: B-1: second reader never shown a run sends by place even while first reader stays mounted (first reader click ignored)`,
    )
    // Both freshMounted and freshCoMounted have now observed run 2 via the shared subscriber; after fresh stops and
    // restarts behind the gate, BOTH must remember run 2 (kills breaking after the first reader in syncEntry).
    await sys.send(ph, { type: 'KEYS', keys: ['k1'] })
    hold()
    const addCoFresh3P = sys.send(ph, { type: 'KEYS', keys: ['k1', 'fresh'] })
    const r1Stale3P = freshMounted.got.send({ type: 'INC' })
    const r2Stale3P = freshCoMounted.got.send({ type: 'INC' })
    flush()
    await addCoFresh3P
    await r1Stale3P
    await r2Stale3P
    equal(
      freshCoMounted.got.state.value?.data.n,
      0,
      `${kname}: shared subscriber updated every co-mounted reader to run 2 so neither sends by place to run 3`,
    )
    freshCoMounted.scope.stop()

    // Named-form B-1: unmounting reader 1 while reader 2 stays mounted freezes reader 1's old run, and a new reader
    // mounting while stopped does not inherit reader 2's ended run.
    const namedMultiH = sys.start('namedMulti', itemDef)
    const namedR1 = mount(() => useState('namedMulti'))
    const namedR2 = mount(() => useState('namedMulti'))
    equal(namedR1.got.state.value.data.n, 0)
    equal(namedR2.got.state.value.data.n, 0)
    namedR1.scope.stop()
    await sys.stop(namedMultiH)
    const namedR3 = mount(() => useState('namedMulti'))
    hold()
    sys.start('namedMulti', itemDef)
    const namedR3ByPlace = namedR3.got.send({ type: 'INC' })
    const namedR2Stale = namedR2.got.send({ type: 'INC' })
    flush()
    await namedR3ByPlace
    await namedR2Stale
    equal(
      sys.read(namedMultiH)?.data.n,
      1,
      `${kname}: B-1 named: reader 3 mounted while stopped sends by place while still-mounted reader 2 names old run`,
    )
    // Now run 2 is published and reader 2 is live on run 2; unmounted reader 1's stale closure must STILL name run 1!
    await namedR1.got.send({ type: 'INC' })
    equal(
      sys.read(namedMultiH)?.data.n,
      1,
      `${kname}: B-1 named: unmounted reader 1 keeps frozen run 1 even while reader 2 advances to run 2`,
    )
    // Unmounting a named binding while its state is STOPPED (shownRun === undefined) must NOT clobber its remembered
    // run to undefined (kills removing `if (live !== undefined)` in named-form onScopeDispose) and MUST preserve its
    // last shown snapshot (kills setting `last.value = liveNow` without the `lastShown` fallback).
    await sys.stop(namedMultiH)
    namedR2.scope.stop()
    namedR3.scope.stop()
    equal(
      namedR2.got.state.value.data.n,
      1,
      `${kname}: named binding unmounted while stopped preserves its last shown snapshot (does not clobber to undefined)`,
    )
    sys.start('namedMulti', itemDef)
    await namedR2.got.send({ type: 'INC' })
    equal(
      sys.read(namedMultiH)?.data.n,
      0,
      `${kname}: named binding unmounted while stopped keeps run 2 frozen and does not send by place to run 3`,
    )
    equal(
      namedR2.got.state.value.data.n,
      1,
      `${kname}: named binding unmounted while stopped keeps frozen snapshot 1 after run 3 starts`,
    )

    // Remove fresh, publish, then unmount its ONLY reader -> box is dropped
    await sys.send(ph, { type: 'KEYS', keys: ['k1'] })
    equal(freshMounted.got.state.value, undefined)
    freshMounted.scope.stop()
    // New reader mounts while fresh is stopped -> never shown a run -> sends by place
    const freshReader2 = mount(() => useState(() => pMounted.got.child('item', 'fresh')))
    equal(freshReader2.got.state.value, undefined)
    hold()
    const addFresh2P = sys.send(ph, { type: 'KEYS', keys: ['k1', 'fresh'] })
    const byPlace2P = freshReader2.got.send({ type: 'INC' })
    // Meanwhile, a stale closure calling the unmounted reader1's send still names reader1's old run, NOT the new one
    const staleAfterUnmountP = freshMounted.got.send({ type: 'INC' })
    flush()
    await addFresh2P
    await byPlace2P
    await staleAfterUnmountP
    equal(
      freshReader2.got.state.value?.data.n,
      1,
      `${kname}: dropping last reader dropped the box (new reader sends by place, unmounted reader still names old run)`,
    )

    // 3. Moving source from A to B sends B's run (even synchronously before watcher flush) with zero tracking
    const ha = sys.start('addrA', itemDef)
    const hb = sys.start('addrB', itemDef)
    // 3a. Initial mount onto an already-running state (no intervening publication) captures its shown run (kills initialRun = undefined)
    const freshInitMounted = mount(() => useState('addrA'))
    equal(freshInitMounted.got.state.value.data.n, 0, `${kname}: initial mount reads addrA without prior publication`)
    hold()
    const initStopP = sys.stop(ha)
    sys.start('addrA', itemDef)
    const initStaleP = freshInitMounted.got.send({ type: 'INC' })
    flush()
    await initStopP
    await initStaleP
    equal(
      freshInitMounted.got.state.value.data.n,
      0,
      `${kname}: initial mount captures initialRun so a click before any publication cannot hit a restarted run`,
    )
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line === 'addrA: the run named for INC has ended'),
      `${kname}: initial-mount stale click emitted ended-run trace`,
    )
    freshInitMounted.scope.stop()

    const which = ref('a')
    const trackedInSend = []
    let sendEarlyPromise
    // Register a sync watcher BEFORE useState so it fires before useState's internal sync watchEffect
    const earlyScope = effectScope()
    t.after(() => earlyScope.stop())
    let movedBound
    earlyScope.run(() => {
      watch(
        which,
        (next) => {
          if (next === 'b' && movedBound !== undefined) {
            // Track any reactive deps accessed during Bound.send inside an isolated effect
            const probe = effectScope()
            probe.run(() => {
              watchEffect(
                () => {
                  sendEarlyPromise = movedBound.send({ type: 'INC' })
                },
                { flush: 'sync', onTrack: (ev) => void trackedInSend.push(ev) },
              )
            })
            probe.stop()
          }
        },
        { flush: 'sync' },
      )
    })
    const movedMounted = mount(() =>
      useState(() => {
        if (which.value === 'throw') throw new Error('disposed getter must not run')
        return which.value === 'a' ? ha : hb
      }),
    )
    movedBound = movedMounted.got
    await movedBound.send({ type: 'INC' })
    equal(sys.read(ha)?.data.n, 1, `${kname}: initial send reaches A`)
    equal(sys.read(hb)?.data.n, 0, `${kname}: B untouched initially`)

    which.value = 'b'
    await sendEarlyPromise
    equal(trackedInSend.length, 0, `${kname}: Bound.send on moving handle tracks zero Vue refs`)
    equal(sys.read(ha)?.data.n, 1, `${kname}: moving source to B does not send to A`)
    equal(sys.read(hb)?.data.n, 1, `${kname}: moving source to B sends B's run, never A's run paired with B`)

    // 3b. Moving source to already-running C (no publication to C) captures C's run and rejects a click if C restarts behind the gate
    const hc = sys.start('addrC', itemDef)
    const moveC = ref('a')
    const moveCMounted = mount(() => useState(() => (moveC.value === 'a' ? ha : hc)))
    moveC.value = 'c'
    equal(moveCMounted.got.state.value?.data.n, 0, `${kname}: switched to already-running C`)
    hold()
    const stopCP = sys.stop(hc)
    sys.start('addrC', itemDef)
    const staleCP = moveCMounted.got.send({ type: 'INC' })
    flush()
    await stopCP
    await staleCP
    equal(
      sys.read(hc)?.data.n,
      0,
      `${kname}: moving source to already-running C names C's run rather than sending by place`,
    )
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line === 'addrC: the run named for INC has ended'),
      `${kname}: stale click after moving source to C emitted ended-run trace`,
    )
    moveCMounted.scope.stop()

    // 3c. Switching handle-form source from running A to a stopped / held-start D inside an early sync watcher
    // calling Bound.send must switchTo(D) first so D's send goes by place instead of pairing D with A's run.
    const hd = sys.at('addrD', itemDef)
    const moveD = ref('a')
    let moveDBound
    let moveDSendP
    const earlyDScope = effectScope()
    t.after(() => earlyDScope.stop())
    earlyDScope.run(() => {
      watch(
        moveD,
        (next) => {
          if (next === 'd' && moveDBound !== undefined) {
            moveDSendP = moveDBound.send({ type: 'INC' })
          }
        },
        { flush: 'sync' },
      )
    })
    const moveDMounted = mount(() => useState(() => (moveD.value === 'a' ? ha : hd)))
    moveDBound = moveDMounted.got
    hold()
    sys.start('addrD', itemDef)
    const tracesBeforeMoveD = traces.length
    moveD.value = 'd'
    flush()
    await moveDSendP
    equal(
      sys.read(hd)?.data.n,
      1,
      `${kname}: switching from running A to held-start D in an early sync watcher sends to D by place (kills dropping switchTo)`,
    )
    equal(
      traces.slice(tracesBeforeMoveD).filter((tr) => tr.about === 'ignored'),
      [],
      `${kname}: switching from running A to held-start D emitted no ended-run trace`,
    )
    moveDMounted.scope.stop()

    // 3d. Re-entrancy and leak safety when reading() syncs an existing entry during an in-flight step:
    // (i) disposing a handle-form binding during switchTo() keeps its old ref+run frozen (never pairs new ref with
    // old run), leaves a newly mounted reader on the old ref attached, and leaks zero system subscriptions;
    // (ii) re-entrantly redirecting during switchTo() keeps the inner target and leaks zero subscriptions;
    // (iii) stopping or throwing during named-form reading() leaks zero subscriptions.
    {
      let activeSubs = 0
      const reDefects = []
      const reTraces = []
      const rawSys = makeSys({
        clock: manualClock(),
        onDefect: (d) => void reDefects.push(d.message),
        trace: (about, line) => void reTraces.push({ about, line }),
      })
      t.after(() => rawSys.close())
      const origSub = rawSys.subscribe.bind(rawSys)
      rawSys.subscribe = (cb) => {
        activeSubs += 1
        const off = origSub(cb)
        return () => {
          activeSubs -= 1
          off()
        }
      }
      const reApp = createApp({ render: () => null })
      const { provide: reProvide, useState: reUseState } = vueBinding()
      reProvide(reApp, rawSys)
      const reMount = (read) => {
        const scope = effectScope()
        const got = scope.run(() => reApp.runWithContext(read))
        return { got, scope }
      }

      const reHostH = rawSys.start('reHost', syncRestartHost)
      const reAH = rawSys.start('reA', itemDef)
      const reCH = rawSys.start('reC', itemDef)
      const reEmptyH = rawSys.start('', itemDef)
      const reHostM = reMount(() => reUseState('reHost'))
      const reB1 = reMount(() => reUseState(() => reHostM.got.child('one')))
      const target1 = ref(reAH)
      const h1Dep = ref(0)
      let h1Disposed = false
      let h1CallsAfterDispose = 0
      const h1 = reMount(() =>
        reUseState(() => {
          void h1Dep.value
          if (h1Disposed) h1CallsAfterDispose += 1
          return target1.value
        }),
      )
      let freshA
      let mode = 'dispose'
      let stopTarget
      let stoppedNamedBound
      let stoppedHandleScope
      let stoppedHandleBound
      let threwCount = 0

      reHostM.scope.run(() => {
        watch(
          () => reHostM.got.state.value.data.ver,
          (ver) => {
            if (ver === 2 && mode === 'dispose') target1.value = reHostM.got.child('one')
            if (ver === 3 && mode === 'redirect') target1.value = reHostM.got.child('one')
            if (ver === 4 && mode === 'redirectBack') target1.value = reHostM.got.child('one')
            if (ver === 5 && mode === 'stopMount') {
              stopTarget = effectScope()
              stoppedNamedBound = stopTarget.run(() => reApp.runWithContext(() => reUseState('reHost/one')))
            }
            if (ver === 6 && mode === 'stopHandleMount') {
              stoppedHandleScope = effectScope()
              stoppedHandleBound = stoppedHandleScope.run(() =>
                reApp.runWithContext(() => reUseState(() => reHostM.got.child('one'))),
              )
            }
            if (ver === 7 && mode === 'throwMount') {
              const s = effectScope()
              try {
                s.run(() => reApp.runWithContext(() => reUseState('reHost/one')))
              } catch {
                threwCount += 1
              } finally {
                s.stop()
              }
            }
          },
          { flush: 'sync' },
        )
      })
      reB1.scope.run(() => {
        watch(
          () => reB1.got.state.value?.data.ver,
          (ver) => {
            if (ver === 2 && mode === 'dispose') {
              h1Disposed = true
              h1Dep.value += 1
              h1.scope.stop()
              freshA = reMount(() => reUseState('reA'))
            }
            if (ver === 3 && mode === 'redirect') {
              target1.value = reCH
              void h2.got.state.value
            }
            if (ver === 4 && mode === 'redirectBack') {
              target1.value = reAH
              void h3.got.state.value
            }
            if (ver === 5 && mode === 'stopMount') {
              // Stopping a fresh named scope mounted during syncEntry must not leak subscriptions or watchers
              stopTarget?.stop()
            }
            if (ver === 6 && mode === 'stopHandleMount') {
              // Stopping a fresh handle-form scope during initial syncEntry must record reHost/one (not '')
              stoppedHandleScope?.stop()
            }
            if (ver === 7 && mode === 'throwMount') {
              throw new Error('watcher boom')
            }
          },
          { flush: 'sync' },
        )
      })

      // (i) Dispose during switchTo + freshA mounted on reA
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 2 })
      equal(
        h1CallsAfterDispose,
        0,
        `${kname}: switchTo skips peekRef() when reading() already disposed the binding (kills N13)`,
      )
      await h1.got.send({ type: 'INC' })
      equal(
        rawSys.read(reAH)?.data.n,
        1,
        `${kname}: disposed binding kept frozen reA + reA run (not reHost/one + reA run)`,
      )
      equal(rawSys.read(reHostM.got.child('one'))?.data.n, 0, `${kname}: reHost/one untouched by disposed h1`)
      await rawSys.send(reAH, { type: 'INC' })
      equal(
        freshA.got.state.value.data.n,
        2,
        `${kname}: freshA on reA stays attached (double prevDone cannot detach it)`,
      )
      freshA.scope.stop()

      // (ii) Re-entrant redirect A -> B -> C during switchTo (kills removing `|| gen !== switchGen`)
      mode = 'redirect'
      target1.value = reAH
      const h2 = reMount(() => reUseState(() => target1.value))
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 3 })
      await rawSys.send(reCH, { type: 'INC' })
      equal(
        h2.got.state.value?.data.n,
        1,
        `${kname}: re-entrant A -> B -> C keeps state attached to inner target reC (kills removing gen check)`,
      )
      h2.scope.stop()
      await h2.got.send({ type: 'INC' })
      equal(
        rawSys.read(reCH)?.data.n,
        2,
        `${kname}: disposing h2 after A -> B -> C freezes reC + reC run (never clobbered by B)`,
      )

      // (ii-b) Re-entrant redirect A -> B -> A during switchTo (kills omitting `switchGen += 1` on same-ref fast return)
      mode = 'redirectBack'
      target1.value = reAH
      const h3 = reMount(() => reUseState(() => target1.value))
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 4 })
      await rawSys.send(reAH, { type: 'INC' })
      equal(
        h3.got.state.value?.data.n,
        3,
        `${kname}: re-entrant A -> B -> A invalidates outer switchTo(B) and keeps h3 attached to reA`,
      )
      h3.scope.stop()

      // (ii-c) Redirect A -> B -> C and A -> B -> A WITHOUT manual `void h.state.value` (Vue suppresses watchEffect
      // self-recursion): switchTo must reconcile to `peekRef()` so the binding does not stay stuck on superseded B.
      let quietRedirect = 'none'
      let quietInitialBound
      let quietInitialScope
      const quietTarget = ref(reAH)
      const qh1 = reMount(() => reUseState(() => quietTarget.value))
      const qHostWatcherScope = effectScope()
      qHostWatcherScope.run(() => {
        watch(
          () => reHostM.got.state.value.data.ver,
          (ver) => {
            if (ver === 10 && quietRedirect === 'toC') quietTarget.value = reHostM.got.child('one')
            if (ver === 11 && quietRedirect === 'toA') quietTarget.value = reHostM.got.child('one')
            if (ver === 12 && quietRedirect === 'initialToC') {
              quietTarget.value = reHostM.got.child('one')
              quietInitialScope = effectScope()
              quietInitialBound = quietInitialScope.run(() =>
                reApp.runWithContext(() => reUseState(() => quietTarget.value)),
              )
            }
          },
          { flush: 'sync' },
        )
      })
      const qB1WatcherScope = effectScope()
      qB1WatcherScope.run(() => {
        watch(
          () => reB1.got.state.value?.data.ver,
          (ver) => {
            if (ver === 10 && quietRedirect === 'toC') quietTarget.value = reCH
            if (ver === 11 && quietRedirect === 'toA') quietTarget.value = reAH
            if (ver === 12 && quietRedirect === 'initialToC') quietTarget.value = reCH
          },
          { flush: 'sync' },
        )
      })
      // A -> B -> C without synchronous state.value read: disposing immediately must freeze C, not superseded B
      quietRedirect = 'toC'
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 10 })
      qh1.scope.stop()
      const cBeforeQuiet = rawSys.read(reCH)?.data.n
      const bBeforeQuiet = rawSys.read(reHostM.got.child('one'))?.data.n
      await qh1.got.send({ type: 'INC' })
      equal(
        [rawSys.read(reCH)?.data.n, rawSys.read(reHostM.got.child('one'))?.data.n],
        [cBeforeQuiet + 1, bBeforeQuiet],
        `${kname}: quiet A -> B -> C redirect reconciles to C without manual state read`,
      )
      // A -> B -> A without synchronous state.value read: stays attached to A, not superseded B
      quietRedirect = 'toA'
      quietTarget.value = reAH
      const qh2 = reMount(() => reUseState(() => quietTarget.value))
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 11 })
      qh2.scope.stop()
      const aBeforeQuiet = rawSys.read(reAH)?.data.n
      const bBeforeQuiet2 = rawSys.read(reHostM.got.child('one'))?.data.n
      await qh2.got.send({ type: 'INC' })
      equal(
        [rawSys.read(reAH)?.data.n, rawSys.read(reHostM.got.child('one'))?.data.n],
        [aBeforeQuiet + 1, bBeforeQuiet2],
        `${kname}: quiet A -> B -> A redirect stays on A without manual state read`,
      )
      // Initial mount B -> C before useState returns: reconciles to C
      quietRedirect = 'initialToC'
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 12 })
      quietInitialScope.stop()
      const cBeforeInit = rawSys.read(reCH)?.data.n
      const bBeforeInit = rawSys.read(reHostM.got.child('one'))?.data.n
      await quietInitialBound.send({ type: 'INC' })
      equal(
        [rawSys.read(reCH)?.data.n, rawSys.read(reHostM.got.child('one'))?.data.n],
        [cBeforeInit + 1, bBeforeInit],
        `${kname}: initial mount redirect B -> C reconciles to C before useState returns`,
      )
      qHostWatcherScope.stop()
      qB1WatcherScope.stop()

      // (iii-a) Stopping the mounting scope inside syncEntry during named useState must not leak a watcher on box
      // AND must snap to the frozen kernel snapshot (not attached.view) so a co-mounted same-step restart cannot mutate it.
      mode = 'stopMount'
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 5 })
      equal(stopTarget?.active, false, `${kname}: mounting named scope was stopped mid-syncEntry`)
      equal(stoppedNamedBound.state.value.data.ver, 5, `${kname}: stopped named binding captured ver 5`)
      // Same-step restart while reB1 stays co-mounted (updates shared mirror in place without stopping it):
      // stoppedNamedBound must stay frozen at ver 5 (kills storing attached.view instead of readValue on mid-reading dispose).
      mode = 'idle'
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 55 })
      equal(
        stoppedNamedBound.state.value.data.ver,
        5,
        `${kname}: named binding stopped mid-reading stays frozen at ver 5 across co-mounted same-step restart to ver 55`,
      )

      // Stop reHost/one (freezing ver 55's mirror) then restart at ver 6 (creating a new mirror and firing box watch):
      // stoppedNamedBound must stay frozen at ver 5 (no leaked unscoped watch on attached.box).
      // (iii-b) Simultaneously test stopping a fresh handle-form scope during initial syncEntry records reHost/one (not '').
      await rawSys.send(reHostH, { type: 'SET', show: false, ver: 55 })
      mode = 'stopHandleMount'
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 6 })
      equal(stoppedHandleScope?.active, false, `${kname}: mounting handle scope was stopped mid-syncEntry`)
      equal(
        stoppedNamedBound.state.value.data.ver,
        5,
        `${kname}: named binding stopped mid-reading leaked no unscoped watch (stays frozen at ver 5, not ver 6)`,
      )
      equal(
        stoppedHandleBound.state.value?.data.ver,
        6,
        `${kname}: handle-form stopped during initial syncEntry captured snapshot ver 6 matching its frozen run`,
      )
      await stoppedHandleBound.send({ type: 'INC' })
      equal(
        rawSys.read(reEmptyH)?.data.n,
        0,
        `${kname}: handle-form stopped during initial syncEntry never falls back to empty-string address ''`,
      )
      equal(
        rawSys.read(reHostM.got.child('one'))?.data.n,
        1,
        `${kname}: handle-form stopped during initial syncEntry recorded reHost/one and its shown run`,
      )
      // stoppedNamedBound was stopped mid-reading on ver 5 (run 5), so sending after ver 6 started must be ignored
      // (kills dropping `if (live !== undefined) reader.run = live` on mid-reading named dispose)
      await stoppedNamedBound.send({ type: 'INC' })
      equal(
        rawSys.read(reHostM.got.child('one'))?.data.n,
        1,
        `${kname}: named binding stopped mid-reading froze run 5 and does not send by place to run 6`,
      )

      // (iii-c) Mounting named-form and handle-form bindings inside an already-inactive EffectScope leaks nothing
      // and records the target address + snapshot + shown run instead of ''
      const deadScope = effectScope()
      let deadHandle
      let deadNamed
      deadScope.run(() => {
        deadScope.stop()
        deadHandle = reApp.runWithContext(() => reUseState(() => reAH))
        deadNamed = reApp.runWithContext(() => reUseState('reA'))
      })
      const aBeforeDead = rawSys.read(reAH)?.data.n
      equal(
        deadHandle.state.value?.data.n,
        aBeforeDead,
        `${kname}: handle-form mounted in inactive scope captures snapshot matching its frozen run`,
      )
      await deadHandle.send({ type: 'INC' })
      equal(
        rawSys.read(reAH)?.data.n,
        aBeforeDead + 1,
        `${kname}: handle-form mounted in inactive scope sends to reA, not ''`,
      )
      equal(rawSys.read(reEmptyH)?.data.n, 0, `${kname}: inactive-scope handle-form leaves '' untouched`)
      equal(
        deadNamed.state.value.data.n,
        aBeforeDead,
        `${kname}: named-form mounted in inactive scope keeps initial snapshot frozen`,
      )

      // (iii-c2) Initial handle-form source() self-disposing its scope captures ref + snapshot + run instead of ''
      const selfStopScope = effectScope()
      const selfStopBound = selfStopScope.run(() =>
        reApp.runWithContext(() =>
          reUseState(() => {
            selfStopScope.stop()
            return reAH
          }),
        ),
      )
      const aBeforeSelfStop = rawSys.read(reAH)?.data.n
      equal(
        selfStopBound.state.value?.data.n,
        aBeforeSelfStop,
        `${kname}: handle-form whose initial source() stops its scope captures snapshot instead of undefined`,
      )
      equal(
        selfStopBound.child('x').ref,
        'reA/x',
        `${kname}: handle-form whose initial source() stops its scope captures ref instead of ''`,
      )
      await selfStopBound.send({ type: 'INC' })
      equal(
        rawSys.read(reAH)?.data.n,
        aBeforeSelfStop + 1,
        `${kname}: handle-form whose initial source() stops its scope sends to reA, not ''`,
      )
      equal(rawSys.read(reEmptyH)?.data.n, 0, `${kname}: initial self-disposing source() leaves '' untouched`)
      // Stop and restart reA so deadHandle, deadNamed, and selfStopBound must all fail to reach the new run
      // (kills dropping `reader.run = live` / `nextReader.run = live` on inactive-scope and captureDisposed paths)
      await rawSys.stop(reAH)
      rawSys.start('reA', itemDef)
      await deadHandle.send({ type: 'INC' })
      await deadNamed.send({ type: 'INC' })
      await selfStopBound.send({ type: 'INC' })
      equal(
        rawSys.read(reAH)?.data.n,
        0,
        `${kname}: inactive-scope and initial self-disposing bindings froze run 1 and do not send by place to run 2`,
      )

      // (iii-d) Throwing watcher inside syncEntry during named useState
      mode = 'throwMount'
      await rawSys.send(reHostH, { type: 'SET', show: true, ver: 7 })
      equal(threwCount, 1, `${kname}: throwing watcher during syncEntry unwound cleanly`)

      // (iii-e) Throwing or self-disposing peekRef() inside switchTo must release next.done() with zero leak
      const peekFaults = []
      const peekSys = makeSys({
        clock: manualClock(),
        onFault: (err) => void peekFaults.push(err),
      })
      t.after(() => peekSys.close())
      let peekActiveSubs = 0
      const origPeekSub = peekSys.subscribe.bind(peekSys)
      peekSys.subscribe = (cb) => {
        peekActiveSubs += 1
        const off = origPeekSub(cb)
        return () => {
          peekActiveSubs -= 1
          off()
        }
      }
      const peekApp = createApp({ render: () => null })
      const { provide: peekProvide, useState: peekUseState } = vueBinding()
      peekProvide(peekApp, peekSys)
      const peekMount = (read) => {
        const scope = effectScope()
        const got = scope.run(() => peekApp.runWithContext(read))
        return { got, scope }
      }
      const peekHostH = peekSys.start('pHost', syncRestartHost)
      const peekAH = peekSys.start('pA', itemDef)
      const peekHostM = peekMount(() => peekUseState('pHost'))
      const peekB1 = peekMount(() => peekUseState(() => peekHostM.got.child('one')))
      const selected = ref({ handle: peekAH })
      const peekThrowB = peekMount(() => peekUseState(() => selected.value.handle))
      const disposeNoise = ref(0)
      const disposeTarget = ref(peekAH)
      const peekSelfDisposeScope = effectScope()
      peekSelfDisposeScope.run(() =>
        peekApp.runWithContext(() =>
          peekUseState(() => {
            const h = disposeTarget.value
            if (disposeNoise.value === 1 && h.ref === 'pHost/one') peekSelfDisposeScope.stop()
            return h
          }),
        ),
      )
      peekHostM.scope.run(() => {
        watch(
          () => peekHostM.got.state.value.data.ver,
          (ver) => {
            if (ver === 2) selected.value = { handle: peekHostM.got.child('one') }
            if (ver === 3) disposeTarget.value = peekHostM.got.child('one')
          },
          { flush: 'sync' },
        )
      })
      peekB1.scope.run(() => {
        watch(
          () => peekB1.got.state.value?.data.ver,
          (ver) => {
            if (ver === 2) selected.value = null
            if (ver === 3) disposeNoise.value = 1
          },
          { flush: 'sync' },
        )
      })
      await peekSys.send(peekHostH, { type: 'SET', show: true, ver: 2 })
      equal(peekFaults.length, 1, `${kname}: throwing peekRef() surfaced via onFault`)
      await peekSys.send(peekHostH, { type: 'SET', show: true, ver: 3 })
      equal(peekSelfDisposeScope.active, false, `${kname}: self-disposing peekRef() stopped its scope`)
      peekThrowB.scope.stop()
      peekB1.scope.stop()
      peekHostM.scope.stop()
      equal(peekActiveSubs, 0, `${kname}: throwing or self-disposing peekRef() leaks zero system subscriptions`)

      // (iii-f) Throwing outer `{ flush: 'sync' }` watchers on bound.state during scope.stop() must NOT leak
      // `reader` or `system.subscribe` (finish?.() must run BEFORE mutating last.value / boxRef.value).
      {
        const dispNamed = reMount(() => reUseState('reA'))
        const dispHandle = reMount(() => reUseState(() => reAH))
        equal(dispNamed.got.state.value.data.n, rawSys.read(reAH)?.data.n)
        equal(dispHandle.got.state.value?.data.n, rawSys.read(reAH)?.data.n)
        const outerWatchScope = effectScope()
        let namedBoom = 0
        let handleBoom = 0
        outerWatchScope.run(() => {
          watch(
            dispNamed.got.state,
            () => {
              namedBoom += 1
              throw new Error('named dispose outer watcher boom')
            },
            { flush: 'sync' },
          )
          watch(
            dispHandle.got.state,
            () => {
              handleBoom += 1
              throw new Error('handle dispose outer watcher boom')
            },
            { flush: 'sync' },
          )
        })
        throws(() => dispNamed.scope.stop(), /named dispose outer watcher boom/)
        throws(() => dispHandle.scope.stop(), /handle dispose outer watcher boom/)
        outerWatchScope.stop()
        equal([namedBoom, handleBoom], [1, 1], `${kname}: outer sync watchers threw on dispose snap`)
      }

      // (iii-g) Bound.send() whose peekRef() disposes its own scope AND synchronously restarts currentRef on a
      // volatile store must still send the run frozen at scope.stop(), not the post-dispose run (kills N12).
      {
        const n12Traces = []
        const n12Sys = makeSys({
          clock: manualClock(),
          trace: (about, line) => void n12Traces.push({ about, line }),
        })
        t.after(() => n12Sys.close())
        const n12App = createApp({ render: () => null })
        const { provide: n12Provide, useState: n12UseState } = vueBinding()
        n12Provide(n12App, n12Sys)
        const n12HostH = n12Sys.start('n12Host', syncRestartHost)
        const n12KidH = n12Sys.at('n12Host/one')
        const n12Dep = ref(0)
        let n12Arm = false
        let n12Fired = false
        let n12RestartP
        let n12SendP
        let n12Bound
        // Register the trigger watcher BEFORE mounting n12Bound so it calls n12Bound.send() while `resolved` is
        // dirty and before n12Bound's own sync watchEffect runs.
        const n12DriverScope = effectScope()
        t.after(() => n12DriverScope.stop())
        n12DriverScope.run(() => {
          watch(
            n12Dep,
            () => {
              n12Arm = true
              n12SendP = n12Bound.send({ type: 'INC' })
            },
            { flush: 'sync' },
          )
        })
        const n12Scope = effectScope()
        n12Bound = n12Scope.run(() =>
          n12App.runWithContext(() =>
            n12UseState(() => {
              void n12Dep.value
              if (n12Arm) {
                n12Arm = false
                n12Fired = true
                n12Scope.stop()
                // Synchronously restart n12Host/one (run 1 -> run 2) on the volatile store after scope.stop()
                n12RestartP = n12Sys.send(n12HostH, { type: 'SET', show: true, ver: 2 })
              }
              return n12KidH
            }),
          ),
        )
        equal(n12Bound.state.value?.data.ver, 1)
        n12Dep.value += 1
        equal(n12Fired, true, `${kname}: N12 source getter ran inside Bound.send()'s peekRef()`)
        await n12RestartP
        await n12SendP
        equal(
          [n12Sys.read(n12KidH)?.data.ver, n12Sys.read(n12KidH)?.data.n],
          [2, 0],
          `${kname}: handle Bound.send() whose peekRef() disposes and restarts currentRef still sends run 1 frozen at stop (kills N12)`,
        )
        equal(
          n12Traces.filter((tr) => tr.about === 'ignored').map((tr) => tr.line),
          ['n12Host/one: the run named for INC has ended'],
          `${kname}: N12 send emitted ended-run trace for run 1`,
        )
      }

      // (iii-h) A throwing sync watcher on an earlier address in `refs` must NOT abort `system.subscribe` for
      // subsequent addresses in the same step: both their mirrors and their readers' runs advance, while the first
      // thrown error is still surfaced to `onFault`.
      {
        let thHeld = false
        let thCommit = 0
        let thDurable = 0
        const thWatchers = new Set()
        const thStore = {
          watermark: true,
          step(run) {
            let okStep = false
            try {
              run((fn) => fn())
              okStep = true
            } finally {
              if (okStep && thHeld) thCommit += 1
            }
            return { kind: 'committed', commit: thCommit }
          },
          committed: () => thCommit,
          durable: () => thDurable,
          watch(w) {
            thWatchers.add(w)
            return () => void thWatchers.delete(w)
          },
        }
        const thFlush = () => {
          thHeld = false
          thDurable = thCommit
          for (const w of thWatchers) w.durable(thDurable)
        }
        const thFaults = []
        const thTraces = []
        const thSys = makeSys({
          store: thStore,
          clock: manualClock(),
          onFault: (err) => void thFaults.push(err instanceof Error ? err.message : String(err)),
          trace: (about, line) => void thTraces.push({ about, line }),
        })
        t.after(() => thSys.close())
        const thApp = createApp({ render: () => null })
        const { provide: thProvide, useState: thUseState } = vueBinding()
        thProvide(thApp, thSys)
        const thMount = (read) => {
          const scope = effectScope()
          t.after(() => scope.stop())
          const got = scope.run(() => thApp.runWithContext(read))
          return { got, scope }
        }
        const thHostDef = state()({
          data: { show: false, ver: 0 },
          starts: (start) => ({
            one: start({
              from: ['show', 'ver'],
              args: (d) => (d.show ? { ver: d.ver } : undefined),
              state: syncRestartChild,
            }),
          }),
          on: { SET: (e) => ({ data: { show: e.show, ver: e.ver } }) },
        })
        const thHostH = thSys.start('thHost', thHostDef)
        const thParent = thMount(() => thUseState('thHost'))
        const thChild = thMount(() => thUseState(() => thParent.got.child('one')))
        thParent.scope.run(() => {
          watch(
            () => thParent.got.state.value.data.ver,
            (ver) => {
              if (ver === 1) throw new Error('parent boom start')
              if (ver === 3) throw new Error('parent boom restart')
            },
            { flush: 'sync' },
          )
        })
        // Repro 1: Step 1 starts thHost/one (run 1) while parent sync watcher throws.
        // thChild must still learn run 1 so after stop + gated restart, its click does NOT send by place to run 2.
        await thSys.send(thHostH, { type: 'SET', show: true, ver: 1 })
        equal(thFaults, ['parent boom start'], `${kname}: throwing parent watcher surfaced via onFault`)
        equal(
          thChild.got.state.value?.data,
          { ver: 1, n: 0 },
          `${kname}: sibling child mirror still synced after earlier watcher threw`,
        )
        await thSys.send(thHostH, { type: 'SET', show: false, ver: 1 })
        thHeld = true
        const startRun2P = thSys.send(thHostH, { type: 'SET', show: true, ver: 2 })
        const staleRun1P = thChild.got.send({ type: 'INC' })
        thFlush()
        await startRun2P
        await staleRun1P
        equal(
          thChild.got.state.value?.data,
          { ver: 2, n: 0 },
          `${kname}: sibling child remembered run 1 despite parent watcher throw (did not send by place to run 2)`,
        )
        // Repro 2: Restart thHost/one (run 2 -> run 3) while parent sync watcher throws.
        // thChild must show run 3 (never left displaying run 2 while Bound.send hits run 3).
        await thSys.send(thHostH, { type: 'SET', show: true, ver: 3 })
        equal(
          thFaults,
          ['parent boom start', 'parent boom restart'],
          `${kname}: second parent watcher throw surfaced via onFault`,
        )
        equal(
          thChild.got.state.value?.data,
          { ver: 3, n: 0 },
          `${kname}: sibling child mirror synced to run 3 despite parent watcher throw`,
        )
        await thChild.got.send({ type: 'INC' })
        equal(
          thChild.got.state.value?.data,
          { ver: 3, n: 1 },
          `${kname}: sibling child send hits run 3 matching its displayed run 3 snapshot`,
        )
        equal(
          thTraces.filter((tr) => tr.about === 'ignored').map((tr) => tr.line),
          ['thHost/one: the run named for INC has ended'],
          `${kname}: only the stale run-1 click emitted ended-run trace`,
        )
      }

      reB1.scope.stop()
      reHostM.scope.stop()
      equal(activeSubs, 0, `${kname}: zero leaked system subscriptions after all re-entrancy/dispose/throw scenarios`)
      equal(reDefects, [], `${kname}: zero defects in re-entrancy scenarios`)
      equal(
        reTraces.filter((tr) => tr.about === 'ignored').map((tr) => tr.line),
        [
          'reHost/one: the run named for INC has ended',
          'reA: the run named for INC has ended',
          'reA: the run named for INC has ended',
          'reA: the run named for INC has ended',
        ],
        `${kname}: ended-run traces emitted only for the 4 stale disposed-mount sends`,
      )
    }

    // 3e. syncEntry must advance readers' runs BEFORE applyEntry fires their sync watchers:
    // if reader R1 was mounted while stopped, sees run 1 via system.subscribe's syncEntry, and R1's sync watcher
    // throws inside applyEntry (routed to onFault), R1 still remembers run 1 and does not send by place to run 2.
    {
      let seHeld = false
      let seCommit = 0
      let seDurable = 0
      const seWatchers = new Set()
      const seStore = {
        watermark: true,
        step(run) {
          let okStep = false
          try {
            run((fn) => fn())
            okStep = true
          } finally {
            if (okStep && seHeld) seCommit += 1
          }
          return { kind: 'committed', commit: seCommit }
        },
        committed: () => seCommit,
        durable: () => seDurable,
        watch: (w) => {
          seWatchers.add(w)
          return () => void seWatchers.delete(w)
        },
      }
      const seFaults = []
      const seSys = makeSys({
        clock: manualClock(),
        store: seStore,
        onFault: (err) => void seFaults.push(err),
      })
      t.after(() => seSys.close())
      const seApp = createApp({ render: () => null })
      const { provide: seProvide, useState: seUseState } = vueBinding()
      seProvide(seApp, seSys)
      const seMount = (read) => {
        const scope = effectScope()
        t.after(() => scope.stop())
        const got = scope.run(() => seApp.runWithContext(read))
        return { got, scope }
      }
      const seHostDef = state()({
        data: { ver: 0 },
        initial: 'off',
        states: {
          off: {},
          on: {
            starts: (start) => ({
              one: start({
                from: ['ver'],
                args: (d) => ({ ver: d.ver }),
                state: syncRestartChild,
              }),
            }),
          },
        },
        on: { SET: (e) => ({ at: e.show ? 'on' : 'off', data: { ver: e.ver } }) },
      })
      const seH = seSys.start('seHost', seHostDef)
      const seR1 = seMount(() => seUseState(() => seSys.at('seHost/one')))
      let seR1Threw = false
      seR1.scope.run(() => {
        watch(
          () => seR1.got.state.value?.data.ver,
          (ver) => {
            if (ver === 1) {
              seR1Threw = true
              throw new Error('R1 watcher boom after seeing run 1')
            }
          },
          { flush: 'sync' },
        )
      })
      await seSys.send(seH, { type: 'SET', show: true, ver: 1 })
      equal(seR1Threw, true, `${kname}: R1 observed run 1 and threw inside syncEntry's applyEntry`)
      equal(seFaults.length, 1, `${kname}: R1's uncaught throw surfaced via onFault`)
      equal(seR1.got.state.value?.data.ver, 1, `${kname}: R1 was shown run 1`)
      await seSys.send(seH, { type: 'SET', show: false, ver: 1 })
      equal(seR1.got.state.value, undefined, `${kname}: seHost/one stopped`)
      seHeld = true
      const startRun2P = seSys.send(seH, { type: 'SET', show: true, ver: 2 })
      const staleR1P = seR1.got.send({ type: 'INC' })
      seHeld = false
      seDurable = seCommit
      for (const w of seWatchers) w.durable(seDurable)
      await startRun2P
      await staleR1P
      equal(
        seSys.read(seSys.at('seHost/one'))?.data.n,
        0,
        `${kname}: R1 remembered run 1 even though its sync watcher threw inside applyEntry (did not send by place to run 2)`,
      )
    }

    // Disposing movedMounted and mutating `which` must NOT evaluate the getter on state.value, child(), or send(),
    // and restarting B while another handle-form reader advances to run 2 must keep movedMounted frozen on run 1
    // (kills removing the post-dispose run freeze in handle-form Bound.send independently of M6a).
    const hbCoReader = mount(() => useState(() => hb))
    movedMounted.scope.stop()
    which.value = 'throw'
    equal(
      movedBound.state.value?.data.n,
      1,
      `${kname}: reading state.value on disposed handle-form binding returns frozen snapshot without re-running getter`,
    )
    equal(
      movedBound.child('x').ref,
      'addrB/x',
      `${kname}: child() on disposed handle-form binding stays on frozen ref without re-running getter`,
    )
    await movedBound.send({ type: 'INC' })
    equal(sys.read(ha)?.data.n, 1, `${kname}: disposed binding does not follow later source change to A`)
    equal(
      sys.read(hb)?.data.n,
      2,
      `${kname}: disposed binding keeps sending to its last box (B, run B) without re-running source getter`,
    )
    await sys.stop(hb)
    sys.start('addrB', itemDef)
    equal(hbCoReader.got.state.value?.data.n, 0, `${kname}: co-mounted handle reader advances to addrB run 2`)
    equal(
      movedBound.state.value?.data.n,
      1,
      `${kname}: disposed handle-form state.value stays frozen at dispose-time snapshot (1), unaffected by later INC or run 2`,
    )
    const tracesBeforeHbDisposed = traces.length
    await movedBound.send({ type: 'INC' })
    equal(
      sys.read(hb)?.data.n,
      0,
      `${kname}: disposed handle-form binding stays frozen on run 1 even after addrB restarts to run 2`,
    )
    equal(
      traces
        .slice(tracesBeforeHbDisposed)
        .filter((tr) => tr.about === 'ignored')
        .map((tr) => tr.line),
      ['addrB: the run named for INC has ended'],
      `${kname}: disposed handle-form send against restarted addrB emits ended-run trace`,
    )
    hbCoReader.scope.stop()

    // 3f. Same-step restart while a co-mounted reader stays mounted must NOT mutate any disposed binding's state.value
    // (normal dispose, inactive-scope mount, and initial self-disposing mount, for both handle-form and named-form).
    {
      const sfH = sys.start('sfHost', syncRestartHost)
      const sfTop = mount(() => useState('sfHost'))
      const sfCo = mount(() => useState(() => sfTop.got.child('one')))
      const sfHandle = mount(() => useState(() => sfTop.got.child('one')))
      const sfNamed = mount(() => useState('sfHost/one'))
      const sfHandleSeen = []
      const sfNamedSeen = []
      const sfWatchScope = effectScope()
      t.after(() => sfWatchScope.stop())
      sfWatchScope.run(() => {
        watch(
          () => sfHandle.got.state.value?.data.ver,
          (v) => void sfHandleSeen.push(v),
          { flush: 'sync', immediate: true },
        )
        watch(
          () => sfNamed.got.state.value.data.ver,
          (v) => void sfNamedSeen.push(v),
          { flush: 'sync', immediate: true },
        )
      })
      sfHandle.scope.stop()
      sfNamed.scope.stop()
      const sfDeadScope = effectScope()
      let sfDeadHandle
      let sfDeadNamed
      sfDeadScope.run(() => {
        sfDeadScope.stop()
        sfDeadHandle = app.runWithContext(() => useState(() => sfTop.got.child('one')))
        sfDeadNamed = app.runWithContext(() => useState('sfHost/one'))
      })
      const sfSelfScope = effectScope()
      const sfSelfHandle = sfSelfScope.run(() =>
        app.runWithContext(() =>
          useState(() => {
            sfSelfScope.stop()
            return sfTop.got.child('one')
          }),
        ),
      )
      // Same-step restart: sfCo advances to ver 2 in place via syncMirror while all disposed bindings stay frozen at ver 1
      await sys.send(sfH, { type: 'SET', show: true, ver: 2 })
      equal(sfCo.got.state.value?.data.ver, 2, `${kname}: co-mounted reader advances to ver 2 on same-step restart`)
      equal(
        [
          sfHandle.got.state.value?.data.ver,
          sfNamed.got.state.value.data.ver,
          sfDeadHandle.state.value?.data.ver,
          sfDeadNamed.state.value.data.ver,
          sfSelfHandle.state.value?.data.ver,
        ],
        [1, 1, 1, 1, 1],
        `${kname}: all disposed handle/named/inactive/self-disposing bindings stay frozen at ver 1 across same-step restart`,
      )
      equal(
        [sfHandleSeen, sfNamedSeen],
        [[1], [1]],
        `${kname}: outer watchers on disposed bindings do not re-trigger on same-step restart`,
      )
      await sfHandle.got.send({ type: 'INC' })
      await sfNamed.got.send({ type: 'INC' })
      equal(
        sys.read(sfTop.got.child('one'))?.data.n,
        0,
        `${kname}: disposed bindings still name run 1 and do not mutate run 2`,
      )
      sfCo.scope.stop()
      sfTop.scope.stop()
    }

    // 4. Handle from `start` and handle from `at` reach whoever is there before and after stop + start
    const placeH = sys.start('place', itemDef)
    const atH = sys.at('place', itemDef)
    await sys.send(placeH, { type: 'INC' })
    await sys.send(atH, { type: 'INC' })
    equal(sys.read(placeH)?.data.n, 2, `${kname}: start and at handles reach run 1`)
    await sys.stop(placeH)
    sys.start('place', itemDef)
    await sys.send(placeH, { type: 'INC' })
    await sys.send(atH, { type: 'INC' })
    equal(sys.read(atH)?.data.n, 2, `${kname}: old start and at handles still reach run 2 by place`)
    equal(
      await sys.ask(placeH, 'GET').outcome,
      { ok: true, value: 2 },
      `${kname}: old start handle asks run 2 by place`,
    )
    equal(await sys.ask(atH, 'GET').outcome, { ok: true, value: 2 }, `${kname}: at handle asks run 2 by place`)

    equal(defects, [], `${kname}: zero defects across all named-run package scenarios`)
  }
})
