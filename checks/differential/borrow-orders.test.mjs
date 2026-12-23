// Every order in which one piece of work can ask, be granted, wait, be woken and give back, over what lends to it alone.
// It neither waits for one thing while it has another, nor looks more than once at what it has waiting.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lending } from '../../host/borrow.ts'

const SLOTS = [0, 1]
/** How many turns of its own it takes for all that was begun to go on. */
const TURNS = 12
const turn = () => Promise.resolve()

/** What work has waiting, which counts each time one of them is looked at in turn and each time one begins to wait. */
class Waits extends Set {
  looked = 0
  began = 0
  add(wait) {
    this.began++
    return super.add(wait)
  }
  *[Symbol.iterator]() {
    for (const wait of super[Symbol.iterator]()) {
      this.looked++
      yield wait
    }
  }
}

export const bench = (lends = lending) => {
  const slots = SLOTS.map((slot) => ({ status: 'pending', revision: 1, instance: {}, handle: slot }))
  const by = { ref: 's', borrows: {}, waits: new Waits() }
  const ends = []
  const ended = []
  const loans = lends({
    binding: (_borrows, name) => ({ slot: Number(name), revision: 1 }),
    standing: (slot) => slots[slot],
    controller: () => new AbortController(),
    unknown: assert.fail,
    began() {},
    over() {},
  })
  const ask = (slot, callback) => {
    const at = ended.push('waits') - 1
    loans.use(by, `${slot}`, callback).then(
      () => (ended[at] = 'given'),
      ({ code }) => (ended[at] = code),
    )
  }
  const kept = () => new Promise((end) => ends.push(end))
  const said = (slot, status) => {
    slots[slot].status = status
    loans.review(slot)
  }
  return {
    by,
    slots,
    ended,
    acts: [
      ...SLOTS.flatMap((slot) => [
        () => ask(slot, kept),
        () => ask(slot, () => {}),
        () => said(slot, slots[slot].status === 'ready' ? 'pending' : 'ready'),
      ]),
      // One that asks for the other while it has this
      () => ask(0, () => (ask(1, kept), kept())),
      () => ends.shift()?.(),
      // Whatever goes on goes on by one turn
      undefined,
    ],
  }
}

/** Does these in order, and says after each what holds. */
export const play = async (order, check, lends) => {
  const b = bench(lends)
  for (const act of order) {
    if (b.acts[act] === undefined) await turn()
    else b.acts[act]()
    check(b)
  }
  for (let i = 0; i < TURNS; i++) {
    await turn()
    check(b)
  }
  return b
}

export const orders = function* (length) {
  const { acts } = bench()
  for (let at = 0; at < acts.length ** length; at++) {
    const order = []
    for (let rest = at; order.length < length; rest = Math.floor(rest / acts.length)) order.push(rest % acts.length)
    yield order
  }
}

// holds: held.borrow-lifetime
test('work that borrows waits for nothing else, in whatever order it asks, is granted, is woken and gives back', async () => {
  let ran = 0
  const seen = { waits: 0, given: 0, HOLD_BUSY: 0 }
  for (const order of orders(5)) {
    const { by, ended } = await play(order, ({ by }) => {
      if (!by.active?.size) return
      // One that was woken looks again in its own turn, and is refused there if it would have to wait once more
      for (const { wake } of by.waits.values())
        assert.equal(wake, undefined, `it has one and waits for another after ${order}`)
    })
    ran++
    for (const end of ended) seen[end]++
    assert.equal(ended.filter((end) => end === 'waits').length, by.waits.size + (by.active?.size ?? 0), `${order}`)
    assert.ok(by.waits.looked <= by.waits.began, `${by.waits.looked} looks at ${by.waits.began} waits after ${order}`)
  }
  assert.equal(ran, 9 ** 5)
  assert.ok(seen.waits > 0 && seen.given > 0 && seen.HOLD_BUSY > 0)
})
