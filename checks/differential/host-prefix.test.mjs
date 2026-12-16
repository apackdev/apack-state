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
