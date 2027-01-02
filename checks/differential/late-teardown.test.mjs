// What ends after its deadline does what it would have done within it. A system no longer waits for it and says so, and
// takes nothing in its place. But an adapter that lets go late reports what it reports, and what that leads to is the
// same: the same changes, the same releases, and the same circle where an edit led to itself. So each way to end late
// is run beside the same one in time, and one table says what comes of both. Two let go of nothing in time, and are run
// late only.
//
// Two holds can feed each other through what an adapter shares. `sender` follows `a` and can change `b` as it updates.
// `target` follows `b` or is left, and as it lets go it has `receiver` report an edit of `a`. That leads back to
// `sender` where `sender` began it, which is a circle, and is none where a user did.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const enough = async () => {
  for (let i = 0; i < 6; i++) await turn()
}

/** What is to end when a test says, by what `target` is: its `pending` is what it waits for. */
const WAYS = {
  'a release that waits for a borrower': {
    borrowed: true,
    hold: ({ let_go }) => ({ acquire: (n) => n, release: let_go }),
  },
  'a release that waits for a borrower, on an exit': {
    borrowed: true,
    exits: true,
    hold: ({ let_go }) => ({ acquire: (n) => n, release: let_go }),
  },
  // In time nothing is let go of, whether it ends well or not: its instance is kept, and updated again
  'an update that was superseded, and its release': {
    first: 'NEXT',
    kept: true,
    hold: ({ pending, let_go }) => ({
      acquire: (n) => n,
      update: (_, n) => (n === 1 ? pending : undefined),
      release: let_go,
    }),
  },
  'an update that was superseded, and the signal that it retires': {
    first: 'NEXT',
    kept: true,
    hold: ({ pending, let_go }) => ({
      acquire: (n, { retiring }) => (retiring.addEventListener('abort', let_go), n),
      update: (_, n) => (n === 1 ? pending : undefined),
      release() {},
    }),
  },
  'an update that was under way on an exit': {
    first: 'NEXT',
    exits: true,
    hold: ({ pending, let_go }) => ({
      acquire: (n) => n,
      update: (_, n) => (n === 1 ? pending : undefined),
      release: let_go,
    }),
  },
  'an acquire that was told to end': {
    hold: ({ pending, let_go }) => ({ acquire: (n) => (n === 0 ? pending.then(() => n) : n), release: let_go }),
  },
  'an acquire that was told to end, on an exit': {
    exits: true,
    hold: ({ pending, let_go }) => ({ acquire: (n) => (n === 0 ? pending.then(() => n) : n), release: let_go }),
  },
}

/** Who has `target` end: `sender` as it updates, a user, or a user once `sender` did. And what comes of it. */
const CAUSES = {
  'the sender': { log: ['update 1', 'let go'], circles: 1 },
  'a user': { log: ['update 1', 'let go', 'update 2'], circles: 0 },
  // It was on its way out already
  'the sender and then a user': { log: ['update 1', 'let go'], circles: 1 },
}

const run = async (t, start, { borrowed, exits, first, hold }, cause, late) => {
  const clock = manualClock()
  const defects = []
  const log = []
  const sys = start({ clock, onDefect: ({ message }) => defects.push(message) })
  t.after(() => sys.close())
  const end = Promise.withResolvers()
  let emit
  let released = false
  const let_go = () => {
    if (released) return
    released = true
    log.push('let go')
    emit({ type: 'EDIT' })
  }
  const MOVE = exits ? () => ({ at: 'out' }) : (_, { data }) => ({ data: { b: data.b + 1 } })
  const inner = {
    holds: (h) => ({ target: h({ from: ['b'], args: (data) => data.b, ...hold({ pending: end.promise, let_go }) }) }),
    ...(borrowed && { run: { work: (_, { use }) => use('target', () => end.promise) } }),
  }
  const s = sys.start(
    's',
    state()({
      data: { a: 0, b: 0 },
      initial: 'in',
      on: { SET: () => ({ data: { a: 1 } }), NEXT: (_, { data }) => ({ data: { b: data.b + 1 } }), USER: MOVE },
      internal: { EDIT: (_, { data }) => ({ data: { a: data.a + 1 } }), MOVE },
      holds: (h) => ({
        sender: h({
          from: ['a'],
          args: (data) => data.a,
          acquire() {},
          update(_, n, { report }) {
            log.push(`update ${n}`)
            if (n === 1 && cause !== 'a user') report({ type: 'MOVE' })
          },
          release() {},
        }),
        receiver: h({ acquire: (_, { report }) => void (emit = report), release() {} }),
      }),
      states: { in: inner, out: {} },
    }),
  )
  await enough()
  if (first) await sys.send(s, { type: first })
  await enough()
  await sys.send(s, { type: 'SET' })
  await enough()
  if (cause !== 'the sender') await sys.send(s, { type: 'USER' })
  await enough()
  assert.deepEqual([released, clock.pending() > 0], [false, true], 'it is told to end, and has not')
  if (late) clock.advance(10_000)
  await enough()
  end.resolve()
  await enough()
  clock.advance(10_000)
  await sys.settled()
  const circles = defects.filter((message) => /circle/.test(message)).length
  const given = defects.filter((message) => /gave up on|still borrow/.test(message)).length
  return { log, circles, a: sys.read(s).data.a, given, others: defects.length - circles - given }
}

for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) }))
  for (const [how, way] of Object.entries(WAYS))
    // holds: held.follows-fields
    test(`${name}: ${how}, does late what it does in time`, async (t) => {
      for (const [cause, expected] of Object.entries(CAUSES))
        for (const late of way.kept ? [true] : [true, false]) {
          const { given, ...came } = await run(t, start, way, cause, late)
          const at = `${cause}, ${late ? 'late' : 'in time'}`
          assert.deepEqual(came, { ...expected, a: 2, others: 0 }, at)
          assert.equal(given > 0, late, `${at}: what was late is given up on, and nothing else is`)
        }
    })
