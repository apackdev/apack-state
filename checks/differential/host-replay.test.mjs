// A peer can report another loss while the host publishes a durability batch.
import { deepStrictEqual as equal, ok } from 'node:assert/strict'
import { test } from 'node:test'
import { answered, define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

const range = (n) => Array.from({ length: n }, (_, i) => i + 1)

async function run(kernel, { end, steps, confirmed, losses }, label) {
  const { store, clock } = sim({ clock: { now: () => 0, after: () => () => {} }, later: () => {} }, { watermark: true })
  const peers = [],
    closes = [],
    dropped = [],
    defects = []
  let told,
    ending = false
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
      step(fn) {
        if (!ending) return store.step(fn)
        if (end === 'lost') return { kind: 'lost', durable: confirmed, why: 'failed write' }
        store.flush()
        told.durable(confirmed)
        if (end === 'throw') throw Error('failed write')
        return { kind: 'aborted', why: 'failed write' }
      },
    },
    outside: {
      peer(_, event) {
        peers.push(event.n)
        const kept = losses[peers.length - 1]
        if (kept !== undefined) told.lost(kept, 'peer ' + event.n)
      },
      defect(d) {
        defects.push(d.message)
      },
    },
    watch: {
      dropped(commit) {
        dropped.push(commit)
      },
    },
  })
  h.onClose((why) => closes.push(why))
  h.start(
    's',
    define({
      data: { n: 0 },
      answers: {
        SAVE: (_, { data, tell }) => {
          const n = data.n + 1
          store.put('n', n)
          tell({ peer: 'other' }, { type: 'SAVED', n })
          return answered(n, { data: { n } })
        },
      },
    }),
  )
  const ask = () => h.ask('s', 'SAVE').outcome
  const asks = range(steps).map((i) => {
    const p = ask()
    if (i === confirmed) store.flush()
    return p
  })
  equal(peers, [], label)
  ending = true
  let extra
  if (end === 'close') h.close('done')
  else if (end === 'durable') told.durable(confirmed)
  else extra = ask()
  // The step calling the peer has already left. Only a verified loss can
  // extend the confirmed prefix, and a previous loss caps any later one.
  let retained = confirmed
  for (const [i, kept] of losses.entries()) {
    if (i >= retained) break
    if (kept <= steps) retained = Math.max(i + 1, end === 'lost' ? Math.min(confirmed, kept) : kept)
  }
  equal(peers, range(retained), label + ' published the wrong prefix')
  equal(closes.length, 1, label + ' did not close once')
  ok(h.closed(), label)
  const [results, failed, stopped, future] = await Promise.all([Promise.all(asks), extra, h.stop(), ask()])
  equal(stopped, [], label)
  equal(future.failure.kind, 'lost', label)
  if (extra) equal(failed.ok, false, label)
  equal(
    results.flatMap((r) => (r.ok ? [r.value] : [])),
    peers,
    label,
  )
  equal(
    results.map((r) => r.ok),
    range(steps).map((i) => i <= peers.length),
    label,
  )
  equal(dropped, range(steps).slice(peers.length), label)
  equal(h.read('s').data.n, peers.length, label)
  return { peers, results, failed, closes, defects }
}
async function check(schedule) {
  const label = JSON.stringify(schedule)
  const a = await run(core, schedule, 'core ' + label)
  const b = await run(reference, schedule, 'reference ' + label)
  equal(a, b, label)
  return a
}

// holds: gate.watermark-order
test('successive losses during close publish only the two retained steps', async () => {
  const { peers } = await check({ end: 'close', steps: 4, confirmed: 4, losses: [3, 2] })
  equal(peers, [1, 2])
})
// holds: gate.watermark-order
test('a throwing transaction and a second loss cannot publish step two twice', async () => {
  const { peers } = await check({ end: 'throw', steps: 3, confirmed: 2, losses: [4, 3] })
  equal(peers, [1, 2, 3])
})
// holds: gate.watermark-order
test('a second loss past all known commits does not strand the first shutdown', async () => {
  const { peers } = await check({ end: 'throw', steps: 2, confirmed: 2, losses: [4, 3] })
  equal(peers, [1, 2])
})

function* lossesBelow(bound, limit) {
  for (let i = 0; i < bound; i++) {
    yield [i]
    if (limit > 1) for (const rest of lossesBelow(i, limit - 1)) yield [i, ...rest]
  }
}
// holds: gate.watermark-order
test('decreasing losses during publication settle every ask and stop once on both kernels', async (t) => {
  let cases = 0
  for (const steps of range(5)) {
    for (const confirmed of range(steps)) {
      for (const losses of lossesBelow(steps + 3, Math.min(3, steps))) {
        for (const end of ['durable', 'close', 'throw', 'aborted', 'lost']) {
          await check({ end, steps, confirmed, losses })
          cases++
        }
      }
    }
  }
  t.diagnostic(cases + ' schedules per kernel')
})
