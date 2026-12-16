// Observe the reply, published state and disk image independently, on both kernels.
import { deepStrictEqual as equal, match } from 'node:assert'
import { test } from 'node:test'
import { answered, define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

const fixture = (options = {}) =>
  sim({ clock: { now: () => 0, after: () => () => {} }, later: () => {} }, { watermark: true, ...options })
const counter = (store) =>
  define({
    data: { n: 0 },
    answers: {
      SAVE: (_, { data }) => {
        const n = data.n + 1
        store.put('n', n)
        return answered(n, { data: { n } })
      },
    },
  })

for (const [name, kernel] of [
  ['core', core],
  ['reference', reference],
]) {
  for (const size of [1, 3]) {
    test(`${name}: synchronous confirmation at hardHeld=${size} keeps every reply`, async () => {
      const { store, clock } = fixture()
      const calls = []
      const defects = []
      const dropped = []
      const h = host({
        kernel,
        clock,
        sync: { softHeld: size, hardHeld: size },
        store: {
          ...store,
          sync(target) {
            calls.push(target)
            store.sync()
            equal(h.read('s').data.n, 0, 'the store callback cannot re-enter publication')
          },
        },
        outside: { defect: (d) => defects.push(d.message) },
        watch: { dropped: (c) => dropped.push(c) },
      })
      let saves
      h.subscribe(() => {
        saves ??= Array.from({ length: size }, () => h.ask('s', 'SAVE').outcome)
      })
      h.start('s', counter(store))
      equal(
        await Promise.all(saves),
        Array.from({ length: size }, (_, i) => ({ ok: true, value: i + 1 })),
      )
      equal([calls, defects, dropped, h.closed()], [[size], [], [], false])
      equal([store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [size, size, size])
    })
  }

  test(`${name}: a hard close preserves the queued confirmation and drops just the unconfirmed tail`, async () => {
    const { store, clock } = fixture()
    const dropped = []
    const h = host({
      kernel,
      clock,
      sync: { softHeld: 2, hardHeld: 2 },
      store: {
        ...store,
        sync(target) {
          if (target === 2) store.sync()
        },
      },
      watch: { dropped: (c) => dropped.push(c) },
    })
    let saves
    h.subscribe(() => {
      saves ??= Array.from({ length: 4 }, () => h.ask('s', 'SAVE').outcome)
    })
    h.start('s', counter(store))
    const replies = await Promise.all(saves)
    equal(
      replies.map((r) => (r.ok ? r.value : r.failure.kind)),
      [1, 2, 'unconfirmed', 'unconfirmed'],
    )
    equal([h.closed(), dropped], [true, [3, 4]])
    equal([store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [2, 2, 2])
  })

  test(`${name}: a grouped flush may confirm writes beyond the requested target`, async () => {
    const { store, clock } = fixture()
    const calls = []
    const defects = []
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        sync(target) {
          calls.push(target)
        },
      },
      outside: { defect: (d) => defects.push(d.message) },
    })
    h.start('s', counter(store))
    const saves = [h.ask('s', 'SAVE').outcome, h.ask('s', 'SAVE').outcome]
    equal(calls, [1])
    equal(h.read('s').data.n, 0)
    store.sync()
    equal(await Promise.all(saves), [
      { ok: true, value: 1 },
      { ok: true, value: 2 },
    ])
    equal([store.durable(), h.read('s').data.n, store.crash().rows.get('n'), defects], [2, 2, 2, []])
  })

  for (const kind of ['aborted', 'unknown']) {
    test(`${name}: a second step ending ${kind} preserves the confirmation for the first`, async () => {
      const { store, clock } = fixture()
      const dropped = []
      const defects = []
      const h = host({
        kernel,
        clock,
        sync: { softHeld: 1, hardHeld: 2 },
        store: {
          ...store,
          sync() {
            store.sync()
            store.failNext({ kind, why: 'second fails' })
          },
        },
        watch: { dropped: (c) => dropped.push(c) },
        outside: { defect: (d) => defects.push(d.message) },
      })
      let saves
      h.subscribe(() => {
        saves ??= [h.ask('s', 'SAVE').outcome, h.ask('s', 'SAVE').outcome]
      })
      h.start('s', counter(store))
      const [first, second] = await Promise.all(saves)
      equal(first, { ok: true, value: 1 })
      equal(second.failure.kind, 'unconfirmed')
      equal([h.closed(), dropped, defects.length], [true, [], 1])
      match(defects[0], /second fails/)
      equal([store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [1, 1, 1])
    })
  }

  for (const hardHeld of [1, 2]) {
    test(`${name}: synchronous loss keeps the store's verdict at hardHeld=${hardHeld}`, async () => {
      const { store, clock } = fixture({ loses: 1 })
      const defects = []
      const h = host({
        kernel,
        clock,
        sync: { softHeld: 1, hardHeld },
        store: { ...store, sync: () => store.sync() },
        outside: { defect: (d) => defects.push(d.message) },
      })
      h.start('s', counter(store))
      const reply = await h.ask('s', 'SAVE').outcome
      equal(reply.failure.kind, 'lost')
      match(reply.failure.message, /the store lost commit 1/)
      equal(defects, [reply.failure.message])
      equal([h.closed(), store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [true, 0, 0, undefined])
    })
  }

  test(`${name}: a grouped loss keeps its confirmed prefix even if sync then throws`, async () => {
    const { store, clock } = fixture({ loses: 2 })
    const defects = []
    const h = host({
      kernel,
      clock,
      sync: { softHeld: 2, hardHeld: 2 },
      store: {
        ...store,
        sync() {
          store.sync()
          throw new Error('after reporting loss')
        },
      },
      outside: { defect: (d) => defects.push(d.message) },
    })
    let saves
    h.subscribe(() => {
      saves ??= [h.ask('s', 'SAVE').outcome, h.ask('s', 'SAVE').outcome]
    })
    h.start('s', counter(store))
    const [first, second] = await Promise.all(saves)
    equal(first, { ok: true, value: 1 })
    equal(second.failure.kind, 'lost')
    match(second.failure.message, /the store lost commit 2/)
    equal(defects, [second.failure.message])
    equal([store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [1, 1, 1])
  })

  // holds: gate.watermark-order
  for (const signal of [
    'callback + return',
    'return',
    'callback',
    'callback before run',
    'callback + throw',
    'impossible watermark',
  ]) {
    test(`${name}: ${signal} inside step prevents a later store call in the same turn`, async () => {
      const { store, clock } = fixture()
      const defects = []
      const starts = []
      const closed = []
      const receipt = {}
      const later = []
      let told
      let calls = 0
      let reported = false
      const h = host({
        kernel,
        clock,
        outside: { defect: (d) => defects.push(d.message) },
        store: {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
          committed() {
            if (reported) later.push('committed')
            return store.committed()
          },
          step(run) {
            // The initial start and first SAVE. Report its confirmation while taking x1.
            if (++calls !== 3) return store.step(run)
            store.sync()
            const lost = { kind: 'lost', durable: 1, why: 'step loss' }
            if (signal === 'return') return lost
            if (signal === 'callback before run') {
              told.lost(1, 'watcher loss')
              reported = true
              return store.step(run)
            }
            const result = signal === 'callback' || signal === 'impossible watermark' ? store.step(run) : lost
            if (signal === 'impossible watermark') told.durable(3)
            else {
              if (signal === 'callback') store.crash()
              told.lost(1, 'watcher loss')
            }
            reported = true
            if (signal === 'callback + throw') throw new Error('after loss')
            return result
          },
        },
      })
      h.onClose((why) => closed.push(why))
      const put = ({ key }) => {
        store.put(key, true)
        return { data: { key } }
      }
      const state = define({
        data: { key: 'initial' },
        on: { PUT: put },
        answers: { SAVE: (arg) => answered(arg.key, put(arg)) },
      })
      let batch
      h.subscribe(() => {
        if (batch) return
        batch = [
          h.ask('s', 'SAVE', { key: 'first' }).outcome,
          h.send('s', { type: 'PUT', key: 'x1' }).catch((e) => e.kind),
          h.send('s', { type: 'PUT', key: 'x2' }, undefined, undefined, receipt),
          h.ask('s', 'SAVE', { key: 'x3' }).outcome,
        ]
        h.start('t', state, undefined, undefined, (started) => starts.push([started, h.read('s').data.key]))
      })
      h.start('s', state)
      equal(calls, 3, 'no later store.step, even for a queued start')
      equal(later, [], 'do not read a failed store again')
      equal(h.closed(), true)
      const [first, x1, , x3] = await Promise.all(batch)
      equal(first, { ok: true, value: 'first' })
      equal(x1, signal.includes('return') ? 'lost' : signal === 'callback + throw' ? 'unknown' : undefined)
      equal(x3.failure.kind, signal === 'impossible watermark' ? 'unconfirmed' : 'lost')
      equal(receipt.published.value.data.key, 'first')
      equal(starts, [[false, 'first']])
      equal([store.get('first'), store.get('x2'), store.get('x3')], [true, undefined, undefined])
      if (signal !== 'impossible watermark') equal(store.get('x1'), undefined)
      equal(closed.length, 1)
      if (signal === 'impossible watermark') match(defects[0], /watermark 3 exceeds the committed number 2/)
      else match(closed[0], signal === 'return' ? /step loss/ : /watcher loss/)
      equal(defects.length, signal === 'callback + throw' ? 2 : 1)
    })
  }

  for (const report of ['durable', 'lost']) {
    test(`${name}: a queued write cannot validate an earlier ${report} report`, async () => {
      const { store, clock } = fixture()
      let told
      const defects = []
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
        },
        outside: { defect: (d) => defects.push(d.message) },
      })
      let save
      h.subscribe(() => {
        if (save) return
        save = h.ask('s', 'SAVE').outcome
        equal(store.committed(), 0)
        told[report](1, 'impossible')
      })
      h.start('s', counter(store))
      equal(store.committed(), 1, 'the report remains in queue order behind the write')
      equal((await save).failure.kind, 'unconfirmed')
      match(defects[0], /watermark 1 exceeds the committed number 0/)
      equal([h.closed(), store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [true, 0, 0, undefined])
    })
  }
}
