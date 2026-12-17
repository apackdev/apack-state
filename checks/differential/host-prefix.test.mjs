// Observe the reply, published state and disk image independently, on both kernels.
import { deepStrictEqual as equal, match } from 'node:assert'
import { test } from 'node:test'
import { sample } from '@apackdev/orderings'
import { answered, define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { seeded } from '../../package/random.ts'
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

const announcing = (store) =>
  define({
    data: { n: 0 },
    answers: {
      SAVE: (_, { data, tell }) => {
        const n = data.n + 1
        store.put('n', n)
        tell({ peer: 'out' }, { type: 'SAVE', n })
        return answered(n, { data: { n } })
      },
      READ: (_, { data, tell }) => {
        tell({ peer: 'out' }, { type: 'READ', n: data.n })
        return answered(data.n, { data: { n: data.n + 1 } })
      },
    },
  })

// close() reads a watermark which the watcher has not yet delivered. While
// publishing that prefix, a peer reports losing a different writer's tail.
const checkCloseLoss = async (kernel, { writes, confirmed, first, second, proof, seed }) => {
  const { store, clock } = fixture()
  const sent = [],
    closed = [],
    defects = [],
    reads = []
  let told
  const h = host({
    kernel,
    clock,
    store: {
      ...store,
      sync() {},
      watch(w) {
        told = w
        return store.watch(w)
      },
      committed() {
        if (sent.length < first) return store.committed()
        reads.push('committed')
        if (proof === 'throw') throw new Error('store gone')
        if (proof === 'nonfinite') return Infinity
        return store.committed()
      },
    },
    outside: {
      peer(_, event) {
        sent.push(event.n)
        if (event.n === first) told.lost(writes + 2, 'first loss')
        if (event.n === second) told.lost(writes + 1, 'deeper loss')
      },
      defect: (d) => defects.push(d.message),
    },
  })
  h.onClose((why) => closed.push(why))
  h.start('s', announcing(store))
  const pending = []
  for (let n = 1; n <= writes; n++) {
    pending.push(h.ask('s', 'SAVE').outcome)
    if (n === confirmed) store.flush()
  }
  const label = JSON.stringify({ seed, writes, confirmed, first, second, proof })
  equal(sent, [], label)
  h.close('done')
  equal(h.closed(), true, label)
  const replies = await Promise.all(pending)
  const kept = Array.from({ length: confirmed }, (_, i) => i + 1)
  equal(sent, kept, label)
  equal(h.read('s').data.n, confirmed, label)
  equal(
    replies.map((r) => (r.ok ? r.value : r.failure.kind)),
    [...kept, ...Array(writes - confirmed).fill('unconfirmed')],
    label,
  )
  equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost', label)
  equal(reads, ['committed'], label)
  equal([closed.length, defects.length], [1, 1], label)
  match(closed[0], /^lost: /, label)
  match(defects[0], /retained prefix unconfirmed/, label)
  if (proof === 'throw') match(closed[0], /store gone/, label)
  if (proof === 'nonfinite') match(closed[0], /non-finite/, label)
  if (second === first) match(defects[0], /deeper loss/, label)
}

for (const [name, kernel] of [
  ['core', core],
  ['reference', reference],
]) {
  // holds: gate.host-asks-sync
  for (const stop of [false, true]) {
    test(`${name}: a burst can sync again before publication${stop ? ' while stopping' : ''}`, async () => {
      const { store, clock } = fixture()
      const targets = [],
        seen = [],
        defects = []
      const h = host({
        kernel,
        clock,
        sync: { turnSteps: 2, softHeld: 2, hardHeld: 3 },
        store: {
          ...store,
          sync(target) {
            targets.push(target)
            store.sync()
          },
        },
        outside: { defect: (d) => defects.push(d.message) },
      })
      let saves, stopped
      h.subscribe(() => {
        const value = h.read('s')
        if (value) seen.push(value.data.n)
        if (saves) return
        // All five inputs and the optional stop are queued before even the first sync.
        saves = Array.from({ length: 5 }, () => h.ask('s', 'SAVE').outcome)
        if (stop) stopped = h.stop()
      })
      h.start('s', counter(store))
      const replies = await Promise.all(saves)
      if (stop) equal(await stopped, [])
      equal([targets, defects, h.closed()], [[2, 4, 5], [], false])
      equal(seen, [0, 1, 2, 3, 4, 5])
      equal(
        replies,
        [1, 2, 3, 4, 5].map((value) => ({ ok: true, value })),
      )
      equal([store.durable(), store.crash().rows.get('n')], [5, 5])
    })
  }

  for (const turnSteps of [2, 64]) {
    test(`${name}: an older snapshot behind a silent write still flushes the write at turnSteps=${turnSteps}`, async () => {
      const { store, clock } = fixture()
      const targets = []
      const h = host({
        kernel,
        clock,
        sync: { turnSteps },
        store: {
          ...store,
          step(run) {
            const before = store.committed()
            const result = store.step(run)
            // The read-only snapshot predates the queued write.
            return result.commit === before ? { ...result, commit: 0 } : result
          },
          sync(target) {
            targets.push(target)
            store.sync()
          },
        },
      })
      let answer
      h.subscribe(() => {
        if (answer) return
        void h.send('s', { type: 'SAVE' })
        answer = h.ask('s', 'GET').outcome
      })
      h.start(
        's',
        define({
          data: { n: 0 },
          on: {
            SAVE: () => {
              store.put('saved', 1)
            },
          },
          answers: { GET: (_, { data }) => data.n },
        }),
      )
      equal(targets, [1])
      equal(await answer, { ok: true, value: 0 })
      equal(store.crash().rows.get('saved'), 1)
    })
  }

  test(`${name}: a sync that confirms then throws stops after releasing the confirmed step`, async () => {
    const { store, clock } = fixture()
    const defects = []
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        sync() {
          store.sync()
          throw new Error('failure after confirmation')
        },
      },
      outside: { defect: (d) => defects.push(d.message) },
    })
    h.start('s', counter(store))
    equal(await h.ask('s', 'SAVE').outcome, { ok: true, value: 1 })
    equal([h.closed(), h.read('s').data.n, defects.length], [true, 1, 1])
    match(defects[0], /failure after confirmation/)
  })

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

  test(`${name}: each delivery keeps its own snapshot and the final snapshot of its flush`, async () => {
    const { store, clock } = fixture()
    const h = host({ kernel, clock, store: { ...store, sync() {} } })
    h.start(
      's',
      define({
        data: { n: 0 },
        on: {
          SET: ({ n }) => {
            store.put('n', n)
            return { data: { n } }
          },
          NOOP: () => {},
        },
      }),
    )
    const first = {},
      second = {}
    const sends = [
      h.send('s', { type: 'SET', n: 1 }, undefined, undefined, first),
      h.send('s', { type: 'NOOP' }, undefined, undefined, second),
      h.send('s', { type: 'SET', n: 2 }),
    ]
    store.sync()
    await Promise.all(sends)
    for (const receipt of [first, second]) {
      equal(receipt.published.value.data.n, 1)
      equal(receipt.batchEnd, h.read('s'))
    }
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
  test(`${name}: a loss while the sync timer is installed prevents the sync call`, async () => {
    const { store, clock } = fixture()
    const defects = []
    let calls = 0
    let told
    const h = host({
      kernel,
      clock: {
        ...clock,
        after() {
          told.lost(1, 'gone after commit')
          return () => {}
        },
      },
      store: {
        ...store,
        watch(w) {
          told = w
          return store.watch(w)
        },
        sync() {
          calls++
        },
      },
      outside: { defect: (d) => defects.push(d.message) },
    })
    h.start('s', counter(store))
    equal(await h.ask('s', 'SAVE').outcome, { ok: true, value: 1 })
    equal(calls, 0)
    equal(defects.length, 1)
    match(defects[0], /committed after 1: gone after commit/)
    equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost')
  })

  // holds: gate.watermark-order
  for (const point of [
    'committed',
    'step',
    'deliver',
    'clock',
    'unit',
    'handler',
    'sync',
    'throwing sync',
    'durable',
  ]) {
    test(`${name}: a loss during ${point} stops the next port or handler call`, async () => {
      const after = []
      const defects = []
      const closed = []
      let told
      let commit = 0
      let armed = false
      let lost = false
      let syncReads = 0
      const enter = (where) => {
        if (lost) after.push(where)
        else if (armed && where === point) {
          lost = true
          told.lost(0, 'disk gone')
          if (where === 'throwing sync') throw new Error('sync unavailable')
        }
      }
      const store = {
        watermark: true,
        watch(w) {
          told = w
          return () => {}
        },
      }
      const method = (name, fn) =>
        Object.defineProperty(store, name, {
          get() {
            if (name === 'sync') syncReads++
            enter(name === 'sync' && point === 'throwing sync' ? point : name)
            return function (...args) {
              enter(name + ' call')
              equal(this, store)
              return fn(...args)
            }
          },
        })
      method('durable', () => 0)
      method('committed', () => commit)
      method('step', (run) => {
        run((handler) => {
          enter('unit')
          return handler()
        })
        if (lost) return { kind: 'committed', commit }
        return { kind: 'committed', commit: ++commit }
      })
      method('sync', (target) => told.durable(target))
      const h = host({
        kernel,
        store,
        clock: {
          now() {
            enter('clock')
            return 0
          },
          after: () => () => {},
        },
        deliver: (_, run) => {
          enter('deliver')
          return run()
        },
        outside: { defect: (d) => defects.push(d.message) },
      })
      h.onClose((why) => closed.push(why))
      h.start(
        's',
        define({
          answers: {
            SAVE: (_, { tell }) => {
              tell('s', { type: 'NEXT' })
              enter('handler')
              return answered(1)
            },
          },
          on: { NEXT: () => enter('next handler') },
        }),
      )
      armed = true
      if (point === 'durable') h.close('done')
      const ask = h.ask('s', 'SAVE', {}, { delivery: 'request' })
      const outcome = await ask.outcome
      equal(h.closed(), true)
      equal(after, [])
      equal(syncReads, point.endsWith('sync') ? 2 : 1)
      equal(outcome.failure?.kind, 'lost')
      equal(closed.length, 1)
      match(closed[0], /^lost: .*disk gone/)
      equal(defects.length, 1)
      match(defects[0], /committed after 0, .*disk gone/)
    })
  }

  // holds: gate.watermark-order
  // Interleave another writer with this one. Only the disk image at recovery tells
  // which SAVE replies should have escaped. Its commit number need not be ours.
  test(`${name}: interleaved writers keep exactly the replies in the recovered prefix`, async () => {
    const seen = new Set()
    const result = await sample(
      (schedule) => {
        const { store, clock } = fixture({ loses: 5, syncAnswer: { kind: 'never' } })
        const replies = []
        const defects = []
        const h = host({
          kernel,
          clock,
          store,
          watch: { ended: (_, r) => replies.push(r.ok ? r.value : r.failure.kind) },
          outside: { defect: (d) => defects.push(d.message) },
        })
        h.start('s', counter(store))
        const save = () => void h.ask('s', 'SAVE')
        save()
        schedule.does('client', ['save 2', save], ['save 3', save])
        const other = () => void store.commitBeside('external', true)
        schedule.does('writer', ['one', other], ['two', other], ['three', other])
        return () => {
          equal(store.count(), 6)
          store.sync()
          const disk = store.crash()
          equal(disk.durable, 4)
          const n = disk.rows.get('n')
          seen.add(n)
          equal(h.read('s').data.n, n)
          equal(
            replies,
            [1, 2, 3].map((i) => (i <= n ? i : 'lost')),
          )
          equal([h.closed(), defects.length], [true, 1])
        }
      },
      { seed: 284, runs: 80 },
    )
    equal(result.failure, undefined)
    equal(seen, new Set([1, 2, 3]))
  })

  // holds: gate.watermark-order
  for (const source of ['watcher', 'return', 'both']) {
    for (const proof of ['confirmed', 'lower', 'throw', 'nonfinite', 'loss during lookup', 'loss during call']) {
      test(`${name}: loss beyond the last seen commit via ${source}, ${proof}`, async () => {
        const { store, clock } = fixture()
        const defects = [],
          closed = [],
          after = []
        let told,
          losing = false,
          interrupt = false
        const lose = () => {
          // SAVE is at 2. The other writer got 3 and 4 to disk before losing 5 and 6.
          for (const n of [3, 4]) store.commitBeside('other', n)
          store.flush()
          for (const n of [5, 6]) store.commitBeside('other', n)
          store.loseTail()
          losing = true
          if (source !== 'return') told.lost(4, 'watcher')
          return { kind: 'lost', durable: 4, why: 'step' }
        }
        const port = {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
          step(run) {
            if (losing) after.push('step')
            if (interrupt) return lose()
            return store.step(run)
          },
          sync() {
            if (losing) after.push('sync')
          },
          durable() {
            if (losing) after.push('durable')
            return store.durable()
          },
          get committed() {
            if (!losing) return store.committed
            after.push('lookup')
            if (proof === 'loss during lookup') told.lost(1, 'deeper')
            return function () {
              after.push(this === port ? 'read' : 'wrong receiver')
              if (proof === 'throw') throw new Error('store gone')
              if (proof === 'nonfinite') return Infinity
              if (proof === 'lower') return 2
              if (proof === 'loss during call') told.lost(1, 'deeper')
              return store.committed()
            }
          },
        }
        const h = host({ kernel, clock, store: port, outside: { defect: (d) => defects.push(d.message) } })
        h.onClose((why) => closed.push(why))
        h.start('s', counter(store))
        const first = h.ask('s', 'SAVE').outcome
        store.sync()
        equal(await first, { ok: true, value: 1 })
        const second = h.ask('s', 'SAVE').outcome
        if (source === 'watcher') lose()
        else {
          interrupt = true
          equal(await h.send('s', { type: 'NEXT' }).catch((e) => e.kind), 'lost')
        }
        told.lost(4, 'duplicate')
        const reply = await second
        const confirmed = proof === 'confirmed'
        const deeper = proof.startsWith('loss')
        equal(reply.ok ? reply.value : reply.failure.kind, confirmed ? 2 : deeper ? 'lost' : 'unconfirmed')
        equal(h.read('s').data.n, confirmed ? 2 : 1)
        equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost')
        equal(closed.length, 1)
        match(closed[0], /^lost:/)
        equal(defects.length, 1)
        if (deeper) match(defects[0], /deeper/)
        told.lost(0, 'further loss')
        equal([defects.length, closed.length], [2, 1])
        match(defects[1], /further loss/)
        equal(after, proof === 'loss during lookup' ? ['lookup'] : ['lookup', 'read'])
      })
    }
  }

  // holds: gate.watermark-order
  for (const when of ['after close', 'during shutdown']) {
    test(`${name}: a higher unverified prefix ${when} cannot reopen the store for verification`, async () => {
      const { store, clock } = fixture()
      const reads = []
      const closed = []
      let told
      let losing = false
      let interrupt = false
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
          get committed() {
            if (!losing) return store.committed
            reads.push('lookup')
            return () => {
              reads.push('read')
              throw new Error('offline')
            }
          },
          step(run) {
            if (!interrupt) return store.step(run)
            losing = true
            told.lost(9, 'first loss')
            // This prefix is deeper but still beyond anything the host has seen.
            return { kind: 'lost', durable: 8, why: 'second loss' }
          },
        },
      })
      h.onClose((why) => closed.push(why))
      h.start('s', counter(store))
      if (when === 'after close') {
        h.close('done')
        losing = true
        told.lost(9, 'late loss')
        equal(reads, [])
      } else {
        interrupt = true
        equal(await h.send('s', { type: 'NEXT' }).catch((error) => error.kind), 'lost')
        match(closed[0], /^lost:/)
        equal(reads, ['lookup', 'read'])
      }
      equal(closed.length, 1)
    })
  }

  test(`${name}: a step returning a commit after an unverified loss cannot supply the missing proof`, async () => {
    const { store, clock } = fixture()
    let told
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        watch(w) {
          told = w
          return store.watch(w)
        },
        step(run) {
          const result = store.step(run)
          if (result.commit === 1) {
            told.lost(2, 'loss during step')
            return { kind: 'committed', commit: 2 }
          }
          return result
        },
      },
    })
    h.start('s', counter(store))
    const save = h.ask('s', 'SAVE').outcome
    equal(h.closed(), true)
    equal((await save).failure.kind, 'unconfirmed')
    equal(h.read('s').data.n, 0)
    equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost')
  })

  // holds: gate.watermark-order
  for (const when of ['inside step', 'before publication']) {
    for (const kept of [0, 1]) {
      for (const input of ['ask', 'send']) {
        test(`${name}: ${input} reads a previously durable snapshot, loss ${when} keeps ${kept}`, async () => {
          const { store, clock } = fixture()
          const sent = [],
            closed = []
          let told,
            reading = false
          const h = host({
            kernel,
            clock,
            store: {
              ...store,
              watch(w) {
                told = w
                return store.watch(w)
              },
              step(run) {
                const result = store.step(run)
                if (reading && when === 'inside step') told.lost(kept, 'disk gone')
                return result
              },
            },
            outside: {
              peer: (_, event) => sent.push(event.n),
              runs() {
                if (reading && when === 'before publication') told.lost(kept, 'disk gone')
              },
            },
          })
          h.onClose((why) => closed.push(why))
          const read = (_, { tell }) => {
            const n = store.get('n')
            tell({ peer: 'window' }, { type: 'READ', n })
            return { data: { n } }
          }
          h.start(
            's',
            define({
              data: { n: 0 },
              on: { READ: read },
              answers: {
                READ: (args, ctx) => {
                  const value = read(args, ctx)
                  return answered(value.data.n, value)
                },
              },
            }),
          )
          store.commitBeside('n', 1)
          store.sync()
          reading = true
          if (input === 'ask') {
            const result = await h.ask('s', 'READ').outcome
            equal(result.ok ? result.value : result.failure.kind, kept ? 1 : 'lost')
            if (!kept) match(result.failure.message, /disk gone/)
          } else {
            const receipt = {}
            await h.send('s', { type: 'READ' }, undefined, undefined, receipt)
            equal([receipt.published.changed, receipt.published.value.data.n], [!!kept, kept])
          }
          equal([sent, h.read('s').data.n], [kept ? [1] : [], kept])
          equal(closed.length, 1)
          match(closed[0], /^lost: .*disk gone/)
        })
      }
    }
  }

  // holds: gate.watermark-order
  for (const confirmed of [1, 2]) {
    test(`${name}: close keeps its confirmation of ${confirmed} when a higher loss cannot be verified`, () =>
      checkCloseLoss(kernel, { writes: 2, confirmed, first: 1, proof: 'throw' }))
  }

  test(`${name}: coalescing two unverifiable losses keeps the original verification failure`, () =>
    checkCloseLoss(kernel, { writes: 2, confirmed: 1, first: 1, second: 1, proof: 'throw' }))

  // holds: gate.watermark-order
  test(`${name}: seeded peer losses preserve the silently confirmed prefix during close`, async () => {
    for (let seed = 1; seed <= 128; seed++) {
      const rng = seeded(seed)
      const writes = rng.int(8) + 1
      const confirmed = rng.int(writes) + 1
      const first = rng.int(confirmed) + 1
      const second = rng.pick([undefined, first, first + rng.int(confirmed - first + 1)])
      await checkCloseLoss(kernel, {
        writes,
        confirmed,
        first,
        second,
        proof: rng.pick(['throw', 'lower', 'nonfinite']),
        seed,
      })
    }
  })

  // holds: gate.watermark-order
  test(`${name}: a second unverifiable loss during publication cannot abandon shutdown`, async () => {
    const { store, clock } = fixture()
    const sent = [],
      defects = [],
      closed = []
    let told,
      confirming = false,
      failed = false,
      checks = 0
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        watch(w) {
          told = w
          return store.watch(w)
        },
        sync() {
          store.flush()
          confirming = true
          told.durable(1)
        },
        committed() {
          if (failed) {
            checks++
            throw new Error('store gone')
          }
          if (confirming) {
            failed = true
            told.lost(4, 'first loss')
          }
          return store.committed()
        },
      },
      outside: {
        peer(_, event) {
          sent.push(event.n)
          told.lost(3, 'second loss')
        },
        defect: (d) => defects.push(d.message),
      },
    })
    h.onClose((why) => closed.push(why))
    h.start('s', announcing(store))
    const save = h.ask('s', 'SAVE').outcome
    equal(h.closed(), true)
    equal([sent, checks, defects.length, closed.length], [[1], 1, 1, 1])
    equal(await save, { ok: true, value: 1 })
    equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost')
  })

  // holds: gate.watermark-order
  for (const snapshot of [0, 1, 2]) {
    for (const kept of [0, 1]) {
      test(`${name}: a read at ${snapshot} depends on the published write at 1 when a loss keeps ${kept}`, async () => {
        const { store, clock } = fixture()
        const sent = []
        let told,
          reading = false
        const h = host({
          kernel,
          clock,
          store: {
            ...store,
            watch(w) {
              told = w
              return store.watch(w)
            },
            step(run) {
              const result = store.step(run)
              if (!reading) return result
              told.lost(kept, 'disk gone')
              return { kind: 'committed', commit: snapshot }
            },
          },
          outside: { peer: (_, event) => sent.push(event.n) },
        })
        h.start('s', announcing(store))
        const save = h.ask('s', 'SAVE').outcome
        // Seeing another writer's commit does not make this host depend on it.
        store.commitBeside('other', 2)
        store.sync()
        equal(await save, { ok: true, value: 1 })
        reading = true
        const reply = await h.ask('s', 'READ').outcome
        const releases = kept >= 1 && kept >= snapshot
        equal(
          [reply.ok ? reply.value : reply.failure.kind, sent, h.read('s').data.n],
          releases ? [1, [1, 1], 2] : ['lost', [1], 1],
        )
      })
    }
  }

  // holds: gate.watermark-order
  for (const mode of ['close', 'durable']) {
    test(name + ' ' + mode + ' interrupted by loss in the first peer', async () => {
      const { store, clock } = fixture()
      const defects = [],
        closed = [],
        sent = [],
        dropped = []
      let told
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
          sync() {},
        },
        outside: {
          peer(_, e) {
            sent.push(e.n)
            if (e.n === 1) told.lost(mode === 'close' ? 1 : 0, 'disk gone')
          },
          defect(d) {
            defects.push(d.message)
          },
        },
        watch: {
          dropped(c) {
            dropped.push(c)
          },
        },
      })
      h.onClose((why) => closed.push(why))
      h.start('s', announcing(store))
      const a = h.ask('s', 'SAVE').outcome
      store.flush() // silently make row 1 durable
      const b = h.ask('s', 'SAVE').outcome
      equal(sent, [])
      if (mode === 'close') h.close('done')
      else store.sync() // notify durable 2
      equal(h.closed(), true)
      const first = await a,
        second = await b,
        future = await h.ask('s', 'SAVE').outcome
      const expected =
        mode === 'close'
          ? 'the store lost what was committed after 1: disk gone'
          : 'the store lost what was committed after 0, though it had said it was durable up to 2, so what the steps up to 1 asked for has left: disk gone'
      equal(
        { sent, dropped, shown: h.read('s').data.n, first, second, future: future.failure?.kind, defects, closed },
        {
          sent: [1],
          dropped: [2],
          shown: 1,
          first: { ok: true, value: 1 },
          second: { ok: false, failure: { kind: 'lost', message: expected } },
          future: 'lost',
          defects: [expected],
          closed: ['lost: the system halted: its store lost what it was built on (disk gone)'],
        },
      )
    })
  }

  // holds: gate.watermark-order
  for (const when of ['timer cancellation', 'first peer', 'first peer while stopping']) {
    for (const snapshot of [0, 1]) {
      for (const kept of [0, 1]) {
        test(`${name}: loss during ${when} keeps ${kept} with a read at ${snapshot} without splitting a step`, async () => {
          const { store, clock } = fixture()
          const sent = [],
            dropped = [],
            defects = [],
            closed = []
          let told
          const lose = () => told.lost(kept, 'disk gone')
          const h = host({
            kernel,
            clock: {
              ...clock,
              after(ms, run, purpose) {
                const cancel = clock.after(ms, run, purpose)
                return () => {
                  cancel()
                  if (purpose === 'sync' && when === 'timer cancellation') lose()
                }
              },
            },
            store: {
              ...store,
              step(run) {
                const prior = store.committed()
                const step = store.step(run)
                // The read between the writes can share the first commit or read an older snapshot.
                return prior === 1 && step.commit === 1 ? { ...step, commit: snapshot } : step
              },
              watch(w) {
                told = w
                return store.watch(w)
              },
              sync() {
                if (when === 'first peer while stopping') {
                  store.sync()
                  throw new Error('failure after confirmation')
                }
              },
            },
            outside: {
              peer: (_, event) => {
                sent.push(event.n)
                if (sent.length === 1 && when !== 'timer cancellation') lose()
              },
              defect: (d) => defects.push(d.message),
            },
            watch: { dropped: (c) => dropped.push(c) },
          })
          h.onClose((why) => closed.push(why))
          let saves
          h.subscribe(() => {
            if (saves) return
            saves = [h.ask('s', 'SAVE').outcome, h.ask('s', 'READ').outcome, h.ask('s', 'SAVE').outcome]
          })
          h.start(
            's',
            define({
              data: { n: 0 },
              answers: {
                READ: (_, { data }) => data.n,
                SAVE: (_, { data, tell }) => {
                  const n = data.n + 1
                  store.put('n', n)
                  tell({ peer: 'window' }, { type: 'FIRST', n })
                  tell({ peer: 'window' }, { type: 'SECOND', n })
                  return answered(n, { data: { n } })
                },
              },
            }),
          )
          if (when !== 'first peer while stopping') {
            equal(sent, [])
            store.sync()
          }
          equal(h.closed(), true)
          const replies = await Promise.all(saves)
          const shown = when === 'timer cancellation' ? kept : 1
          equal([sent, h.read('s').data.n, dropped], [shown ? [1, 1] : [], shown, [1, snapshot, 2].slice(shown + kept)])
          equal(
            replies.map((r) => (r.ok ? r.value : r.failure.kind)),
            [shown || 'lost', kept || 'lost', 'lost'],
          )
          for (const reply of replies.slice(shown + kept)) match(reply.failure.message, /disk gone/)
          if (when === 'first peer while stopping') match(defects.shift(), /failure after confirmation/)
          equal([closed.length, defects.length], [1, 1])
          match(closed[0], /disk gone/)
          equal(defects[0].includes('steps up to'), shown > kept)
          if (shown > kept) match(defects[0], /steps up to 1 /)
        })
      }
    }
  }

  // holds: gate.watermark-order
  for (const signal of ['lost', 'durable']) {
    for (const kept of [0, 1]) {
      test(`${name}: a deeper loss supersedes queued ${signal} before any release, retaining ${kept}`, async () => {
        const { store, clock } = fixture()
        const sent = [],
          defects = [],
          closed = []
        let told,
          failing = false
        const h = host({
          kernel,
          clock,
          outside: {
            peer: (_, event) => sent.push(event.n),
            defect: (d) => defects.push(d.message),
          },
          store: {
            ...store,
            watch(w) {
              told = w
              return store.watch(w)
            },
            sync() {},
            step(run) {
              if (!failing) return store.step(run)
              told[signal](kept + 1, 'earlier signal')
              const { durable } = store.crash()
              return { kind: 'lost', durable, why: 'deeper loss' }
            },
          },
        })
        h.onClose((why) => closed.push(why))
        h.start(
          's',
          define({
            data: { n: 0 },
            answers: {
              SAVE: (_, { data, tell }) => {
                const n = data.n + 1
                store.put('n', n)
                tell({ peer: 'window' }, { type: 'SAVED', n })
                return answered(n, { data: { n } })
              },
            },
          }),
        )
        const saves = [h.ask('s', 'SAVE').outcome]
        // Make the first row durable without yet notifying the host.
        if (kept) store.flush()
        for (let i = 0; i <= kept; i++) saves.push(h.ask('s', 'SAVE').outcome)
        equal(sent, [])
        failing = true
        if (kept) equal(await h.stop(), [])
        else equal(await h.send('s', { type: 'NEXT' }).catch((e) => e.kind), 'lost')
        const answers = (await Promise.all(saves)).map((r) => (r.ok ? r.value : r.failure.kind))
        equal(store.crash().rows.get('n') ?? 0, kept)
        equal(
          { sent, answers },
          kept ? { sent: [1], answers: [1, 'lost', 'lost'] } : { sent: [], answers: ['lost', 'lost'] },
        )
        equal(h.read('s').data.n, kept)
        equal([closed.length, defects.length], [1, 1])
        match(closed[0], /deeper loss/)
      })
    }
  }

  for (const when of ['after close', 'during close', 'after stop', 'in order', 'same turn']) {
    test(`${name}: losses ${when} report each deeper breach of a confirmed prefix without repeating shutdown`, async () => {
      const { store, clock } = fixture()
      const defects = []
      const closed = []
      const reads = []
      let told
      let failed = false
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          watch(w) {
            told = w
            return store.watch(w)
          },
          committed() {
            if (failed) {
              reads.push('committed')
              throw new Error('store is gone')
            }
            return store.committed()
          },
          sync: () => store.sync(),
        },
        outside: { defect: (d) => defects.push(d.message) },
      })
      const lose = () => {
        failed = true
        told.lost(2, 'first')
        told.lost(1, 'deeper')
        told.lost(1, 'same')
        told.durable(3)
        told.lost(2, 'stale')
      }
      h.onClose((why) => {
        closed.push(why)
        if (when === 'during close') lose()
      })
      h.start('s', counter(store))
      for (const value of [1, 2, 3]) {
        if (when === 'same turn' && value === 3) h.subscribe(lose)
        equal(await h.ask('s', 'SAVE').outcome, { ok: true, value })
      }
      if (when === 'after close' || when === 'during close') h.close('intentional')
      if (when === 'after stop') await h.stop()
      if (when !== 'same turn' && when !== 'during close') lose()
      equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost')
      equal(reads, [])
      equal(defects.length, 2)
      match(defects[0], /committed after 2, .*steps up to 3 .*first/)
      match(defects[1], /committed after 1, .*steps up to 2 .*deeper/)
      equal(closed.length, 1)
      if (when.endsWith('close')) equal(closed[0], 'intentional')
      else match(closed[0], /^lost: .*first/)
      let latest
      h.onClose((why) => {
        latest = why
      })
      match(latest, /^lost: .*deeper/)
    })
  }

  for (const report of ['durable', 'lost']) {
    for (const queued of [false, true]) {
      test(`${name}: a real loss after impossible ${report} ${queued ? 'in one turn' : 'in a later turn'} still reaches the gate`, async () => {
        const { store, clock } = fixture()
        const defects = []
        const closed = []
        let told
        const h = host({
          kernel,
          clock,
          store: {
            ...store,
            watch(w) {
              told = w
              return store.watch(w)
            },
            sync: () => store.sync(),
          },
          outside: { defect: (d) => defects.push(d.message) },
        })
        h.onClose((why) => closed.push(why))
        h.start('s', counter(store))
        const reportBoth = () => {
          told[report](99, 'impossible')
          told.lost(0, 'disk gone')
        }
        if (queued) h.subscribe(reportBoth)
        equal(await h.ask('s', 'SAVE').outcome, { ok: true, value: 1 })
        if (!queued) reportBoth()
        equal((await h.ask('s', 'SAVE').outcome).failure.kind, 'lost')
        equal(defects.length, 2)
        match(defects[0], /watermark 99 exceeds the committed number 1/)
        match(defects[1], /committed after 0, .*steps up to 1 .*disk gone/)
        equal(closed.length, 1)
        if (queued) match(closed[0], /^lost: .*disk gone/)
      })
    }
  }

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
            if (reported) {
              later.push('committed')
              throw new Error('store is gone')
            }
            return store.committed()
          },
          step(run) {
            // The initial start and first SAVE. Report its confirmation while taking x1.
            if (++calls !== 3) return store.step(run)
            store.sync()
            const lost = { kind: 'lost', durable: 1, why: 'step loss' }
            if (signal === 'return') {
              reported = true
              return lost
            }
            if (signal === 'callback before run') {
              reported = true
              told.lost(1, 'watcher loss')
              return store.step(run)
            }
            const result = signal === 'callback' || signal === 'impossible watermark' ? store.step(run) : lost
            if (signal === 'impossible watermark') {
              told.durable(3)
              reported = true
            } else {
              if (signal === 'callback') store.crash()
              reported = true
              told.lost(1, 'watcher loss')
            }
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
      equal(store.committed(), report === 'lost' ? 0 : 1, 'only a loss forbids taking even the earlier write')
      equal((await save).failure.kind, report === 'lost' ? 'lost' : 'unconfirmed')
      match(defects[0], /watermark 1 exceeds the committed number 0/)
      equal([h.closed(), store.durable(), h.read('s').data.n, store.crash().rows.get('n')], [true, 0, 0, undefined])
    })
  }
}
