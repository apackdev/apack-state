// The limits on teardown as a program gives them, through the public package.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

const nothing = () => {}
/** One that never gives back what it holds, one that does at once, and one that borrows it for ever. */
const hangs = state()({ holds: { h: { acquire: () => 'h', release: () => new Promise(nothing) } } })
const clean = state()({ holds: { h: { acquire: () => 'h', release: nothing } } })
const borrows = state()({
  holds: { h: { acquire: () => 'h', release: nothing } },
  run: { work: (_input, { use }) => use('h', () => new Promise(nothing)) },
})

const make = (t, options) => {
  const clock = manualClock()
  const defects = []
  const sys = system({ clock, onDefect: (defect) => void defects.push(defect), ...options })
  t.after(() => sys.close())
  return { sys, clock, defects, said: () => defects.map(({ message }) => message) }
}
const seen = (promise) => {
  const now = { value: 'waits' }
  void promise.then((value) => (now.value = value))
  return now
}

// holds: held.teardown-budget
test('a system refuses limits that are none as it is made, and has 10 s and 1 s where it is given none', async (t) => {
  for (const bad of [-1, NaN, Infinity, '1']) {
    assert.throws(() => system({ teardown: { timeoutMs: bad } }), {
      name: 'TypeError',
      message: /^teardown\.timeoutMs/,
    })
    assert.throws(() => system({ teardown: { borrowGraceMs: bad } }), {
      name: 'TypeError',
      message: /^teardown\.borrowGraceMs/,
    })
  }
  for (const options of [{}, { teardown: undefined }, { teardown: {} }, { teardown: { timeoutMs: undefined } }]) {
    const { sys, clock, said } = make(t, options)
    const s = sys.start('s', borrows)
    await turn()
    const stopped = seen(sys.stop(s))
    clock.advance(999)
    await turn()
    assert.deepEqual(said(), [])
    clock.advance(1)
    await turn()
    assert.match(said().join(), /^s: hold h .* has 1 still borrowing it, 1000 ms after it was to be given back$/)
    clock.advance(8_999)
    await turn()
    assert.equal(stopped.value, 'waits')
    clock.advance(1)
    await turn()
    assert.equal(stopped.value.length, 2, 'the hold and the work')
  }
})

// holds: held.teardown-budget
test('a limit on one stop is refused where it is none, wherever it is given, and nothing has stopped', async (t) => {
  const { sys } = make(t)
  const s = sys.startFor('pack', 's', clean)
  for (const withinMs of [-1, NaN, Infinity, '1']) {
    for (const ends of [
      () => sys.stop(s, { withinMs }),
      () => sys.stop(undefined, { withinMs }),
      () => sys.stop({ ref: 'nowhere/to/be' }, { withinMs }),
      () => sys.stop({ ref: '' }, { withinMs }),
      () => sys.drain('pack', { withinMs }),
    ])
      assert.throws(ends, { name: 'TypeError', message: /^withinMs is/ })
  }
  assert.ok(sys.read(s))
  assert.deepEqual(await sys.stop(s, { withinMs: 0 }), [])
})

// holds: held.teardown-budget
test('all of a system stops within one limit, what an owner has within its own, and neither waits for the other', async (t) => {
  const { sys, clock, defects } = make(t)
  for (const [owner, ref, of] of [
    ['a', 'a/1', hangs],
    ['a', 'a/2', clean],
    ['b', 'b/1', hangs],
  ])
    sys.startFor(owner, ref, of)
  await turn()
  const a = seen(sys.drain('a', { withinMs: 200 }))
  const b = seen(sys.drain('b'))
  await turn()
  clock.advance(200)
  await turn()
  assert.deepEqual([a.value.length, b.value], [1, 'waits'])
  const all = seen(sys.stop(undefined, { withinMs: 300 }))
  clock.advance(299)
  await turn()
  assert.deepEqual([b.value, all.value], ['waits', 'waits'])
  clock.advance(1)
  await turn()
  assert.deepEqual([b.value.length, all.value], [1, b.value], 'and what the first gave up is in its list alone')
  assert.deepEqual(
    defects.map(({ ref, message }) => [ref, message.replace(/\(.*?\)/, '()')]),
    [
      ['a/1', 'a/1: gave up on releasing hold h () of owner a: it did not end within 200 ms'],
      ['b/1', 'b/1: gave up on releasing hold h () of owner b: it did not end within 300 ms'],
    ],
  )
  assert.equal(clock.pending(), 0)
  await sys.settled()
})

// holds: held.teardown-budget
test('a system that closes reports what it did not see end, and settles by then', async (t) => {
  const { sys, clock, said } = make(t, { teardown: { timeoutMs: 40 } })
  sys.start('s', hangs)
  await turn()
  sys.close()
  const settled = seen(sys.settled())
  clock.advance(39)
  await turn()
  assert.deepEqual([settled.value, said()], ['waits', []])
  clock.advance(1)
  await turn()
  assert.equal(settled.value, undefined)
  assert.equal(said().length, 1)
})
