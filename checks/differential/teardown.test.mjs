// What a host does once what it told to end has run out of time, over both kernels. The clock is moved by hand, so a
// deadline is met to the millisecond and nothing here waits for a real one.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { define, prepared } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { host } from '../../host/index.ts'
import { system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

// An error keeps what it was made under as far as this says, and a program can raise it from the 10 that it is
Error.stackTraceLimit = 100

const nothing = () => {}
/** Hears of defects, and is made where nothing else can be kept with it. */
const hears =
  (defects) =>
  ({ message }) =>
    void defects.push(message)
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((yes, no) => ([resolve, reject] = [yes, no]))
  return { promise, resolve, reject }
}
/** Long enough for all that can go on without the clock to have done so. */
const enough = async () => {
  for (let i = 0; i < 6; i++) await turn()
}
/** What a promise gave, or that it waits still. */
const track = (promise) => {
  const seen = { now: 'waits' }
  promise.then(
    (value) => (seen.now = value),
    (error) => (seen.now = error),
  )
  return seen
}

/* oxlint-disable unicorn/no-thenable -- what a program returns can be a promise of its own, and lead to another */
/** What a callback can return that is there only once `end` or `fail` is called, by what `resolve` was handed. */
const pendings = {
  'a promise': (keep) => new Promise(keep),
  'a promise of another class': (keep) => new (class extends Promise {})(keep),
  'a thenable': (keep) => ({ then: keep }),
  'a thenable that led to another': (keep) => ({ then: (end) => end({ then: keep }) }),
  'a promise that led to a thenable': (keep) => new Promise((end) => end({ then: keep })),
  'a thenable that led to a promise': (keep) => ({ then: (end) => end(new Promise(keep)) }),
}
/* oxlint-enable unicorn/no-thenable */

/** The clock a test moves, but for what is to be looked at in a turn, which has the turn it would have on a real one. */
const withTurns = () => {
  const clock = manualClock()
  return {
    ...clock,
    after: (ms, run) =>
      ms > 0
        ? clock.after(ms, run)
        : (
            (id) => () =>
              clearImmediate(id)
          )(setImmediate(run)),
  }
}

const atOnce = () => {
  let commit = 0
  return {
    watermark: false,
    step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++commit }),
    committed: () => commit,
    durable: () => commit,
    watch: () => nothing,
  }
}
/** A store whose commits are shown only when they are let go. */
const delayed = () => {
  let commit = 0
  let through = 0
  let notify
  return {
    store: {
      ...atOnce(),
      watermark: true,
      step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++commit }),
      committed: () => commit,
      durable: () => through,
      watch: (told) => ((notify = told), nothing),
    },
    publish: () => notify.durable((through = commit)),
  }
}

const make = (kernel, t, ports = {}) => {
  const clock = manualClock()
  const defects = []
  const h = host({
    kernel,
    clock,
    store: atOnce(),
    ...ports,
    outside: { defect: ({ message }) => void defects.push(message) },
  })
  t.after(() => h.close('test ended'))
  return { h, clock, defects }
}

/** Calls that end when a test says, by what they are: `acquire a`, `update a`, `release a`, `work`. */
const outside = () => {
  const log = []
  const open = new Map()
  const begin = (what, held) => {
    log.push(what)
    const call = deferred()
    open.set(what, [...(open.get(what) ?? []), { ...call, held }])
    return call.promise
  }
  return {
    log,
    end: async (what, value, error) => {
      const [call] = open.get(what)?.splice(0, 1) ?? []
      assert.ok(call, `${what} is under way`)
      if (error) call.reject(error)
      else call.resolve(value ?? call.held)
      await turn()
    },
    /** A hold whose every call but the ones in `quick` waits. */
    hold: (name, { quick = [], ...more } = {}) => ({
      acquire: () => (quick.includes('acquire') ? (log.push(`acquire ${name}`), name) : begin(`acquire ${name}`, name)),
      release: (held) =>
        quick.includes('release') ? void log.push(`release ${held}`) : begin(`release ${held}`, undefined),
      ...more,
    }),
    work: () => begin('work', 'done'),
  }
}
const SET = { SET: (event) => ({ data: { key: event.key } }) }
const follows = { from: ['key'], args: (data) => data.key }
/** Work that uses what it is told, for as long as it is told. */
const borrower = (name) => {
  const uses = []
  return {
    uses,
    work: (_input, { use }) => {
      const mine = { ended: deferred() }
      uses.push(mine)
      mine.gave = track(
        use(name, (held, { signal }) => {
          Object.assign(mine, { held, signal })
          return mine.ended.promise
        }),
      )
      return new Promise(nothing)
    },
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.teardown-budget
  test(`${name}: a limit is a finite number of ms from 0, and one that is none is refused before anything stops`, async (t) => {
    for (const none of [null, 500, '500', true, []]) {
      assert.throws(() => make(kernel, t, { teardown: none }), /^TypeError: teardown is .*, and must be an object$/)
      const { h } = make(kernel, t)
      h.start('s', define({}), undefined, 'me')
      for (const ask of [() => h.stop('s', none), () => h.stop(undefined, none), () => h.drain('me', none)])
        assert.throws(ask, /^TypeError: the limit of a stop or a drain is .*, and must be an object$/)
      assert.notEqual(h.read('s'), undefined, 'it runs still')
    }
    for (const bad of [-1, NaN, Infinity, '5', null, {}]) {
      assert.throws(() => make(kernel, t, { teardown: { timeoutMs: bad } }), /teardown\.timeoutMs is .* finite/)
      assert.throws(() => make(kernel, t, { teardown: { borrowGraceMs: bad } }), /teardown\.borrowGraceMs is/)
      const { h } = make(kernel, t)
      h.start('s', define({}), undefined, 'me')
      assert.throws(() => h.stop('s', { withinMs: bad }), { name: 'TypeError', message: /^withinMs is/ })
      assert.throws(() => h.stop(undefined, { withinMs: bad }), TypeError)
      assert.throws(() => h.drain('me', { withinMs: bad }), TypeError)
      assert.notEqual(h.read('s'), undefined, 'it runs still')
    }
    const { h } = make(kernel, t, { teardown: {} })
    assert.deepEqual(await h.stop(undefined, {}), [])
    assert.deepEqual(await h.drain('me', { withinMs: undefined }), [])
    h.close('over')
    assert.throws(() => h.stop('s', { withinMs: -1 }), TypeError, 'a system that has closed says so too')
  })

  /** Each way something can be told to end and not end, up to where it is, with what a stop then says of it. */
  const stuck = {
    work: [
      () => ({ run: { work: () => new Promise(nothing) } }),
      nothing,
      (_hold, work) => [`its run (work ${work})`, `s's run (work ${work}), still running`],
    ],
    acquire: [(o) => ({ holds: { a: o.hold('a') } }), nothing, 'acquiring'],
    update: [
      (o) => ({
        data: { key: 1 },
        holds: { a: { ...o.hold('a', { quick: ['acquire'] }), ...follows, update: o.work } },
        on: SET,
      }),
      (h) => h.send('s', { type: 'SET', key: 2 }),
      'updating',
    ],
    release: [(o) => ({ holds: { a: o.hold('a', { quick: ['acquire'] }) } }), nothing, 'releasing'],
  }

  for (const [phase, [shape, reach, says]] of Object.entries(stuck)) {
    for (const way of ['stop', 'drain', 'stop all', 'close', 'withinMs', 'state exit']) {
      // holds: held.teardown-budget
      // holds: held.abandonment-visible
      test(`${name}: ${phase} that never ends is given up on when its time has come, after a ${way}`, async (t) => {
        const o = outside()
        const { h, clock, defects } = make(kernel, t)
        const inner = shape(o)
        const { data = {}, on, ...held } = inner
        const leaves = { ...on, LEAVE: () => ({ at: 'gone' }) }
        // What ends with the state inside is not under the root, where a stop would end it
        const program =
          way === 'state exit'
            ? { data, on: leaves, initial: 'there', states: { there: held, gone: {} } }
            : { data, on: leaves, ...held }
        h.start('s', define(program), undefined, 'me')
        await turn()
        await reach(h)
        await turn()
        const began = o.log.length
        let limit = 10_000
        let ended
        if (way === 'stop') ended = h.stop('s')
        if (way === 'drain') ended = h.drain('me')
        if (way === 'stop all') ended = h.stop()
        if (way === 'withinMs') ended = h.stop('s', { withinMs: (limit = 250) })
        if (way === 'close') h.close('over')
        if (way === 'state exit') void h.send('s', { type: 'LEAVE' })
        const settled = track(h.settled())
        const seen = ended && track(ended)
        await turn()
        assert.equal(o.log.length, began + (phase === 'release' ? 1 : 0), 'it is called once if it was not yet')
        clock.advance(limit - 1)
        await turn()
        assert.deepEqual([settled.now, seen?.now ?? 'waits', defects], ['waits', 'waits', []], 'a ms before, it waits')
        clock.advance(1)
        await turn()
        assert.equal(settled.now, undefined, 'nothing is waited for any longer')
        assert.equal(defects.length, 1, defects.join('; '))
        const number = Number(/\((?:work|generation) (\d+)\)/.exec(defects[0])[1])
        const at = way === 'state exit' ? 's:there' : 's'
        const [what, line] =
          typeof says === 'function'
            ? says(number, number)
            : [`${says} hold a (generation ${number})`, `s's hold a (generation ${number}), not confirmed given back`]
        assert.equal(defects[0], `${at}: gave up on ${what} of owner me: it did not end within ${limit} ms`)
        if (seen) assert.deepEqual(seen.now, [line])
        assert.equal(clock.pending(), 0, 'no timer is left')
        assert.equal(h.idle() || way === 'close', true)
        assert.deepEqual(h.faults, [])
        clock.advance(60_000)
        assert.equal(defects.length, 1, 'and nothing is said again')
      })
    }
  }

  // holds: held.teardown-budget
  test(`${name}: one deadline covers an update, a borrower and a release, and what is left over is cancelled`, async (t) => {
    const o = outside()
    const { h, clock, defects } = make(kernel, t)
    const b = borrower('a')
    h.start(
      's',
      define({
        data: { key: 1 },
        holds: { a: { ...o.hold('a', { quick: ['acquire'] }), ...follows, update: o.work } },
        on: SET,
      }),
    )
    await turn()
    h.start('t', define({ holds: { z: o.hold('z', { quick: ['acquire', 'release'] }) } }))
    await turn()
    void h.send('s', { type: 'SET', key: 2 })
    const stopped = track(h.stop('s', { withinMs: 4_000 }))
    clock.advance(2_000)
    await o.end('work')
    assert.deepEqual(o.log, ['acquire a', 'acquire z', 'work', 'release a'], 'it is given back once its update ended')
    clock.advance(1_999)
    // Another stop buys no more time, and neither does all of them
    const again = track(h.stop('s'))
    const all = track(h.stop())
    await turn()
    assert.deepEqual([stopped.now, again.now, all.now], ['waits', 'waits', 'waits'])
    clock.advance(1)
    await turn()
    assert.equal(stopped.now.length, 1)
    assert.deepEqual([again.now, all.now], [stopped.now, stopped.now], 'each that waited says it')
    assert.equal(defects.length, 1)
    assert.equal(clock.pending(), 0)
    assert.equal(b.uses.length, 0)
  })

  // holds: held.teardown-budget
  test(`${name}: a later limit tightens what it covers and nothing else, and never gives more time`, async (t) => {
    for (const [first, second, at] of [
      [undefined, 300, 300],
      [300, undefined, 300],
      [300, 5_000, 300],
      [undefined, 60_000, 10_000],
      [60_000, 60_000, 10_000],
    ]) {
      const o = outside()
      const { h, clock } = make(kernel, t)
      for (const ref of ['s', 't'])
        h.start(ref, define({ holds: { a: o.hold(ref, { quick: ['acquire'] }) } }), undefined, ref)
      await turn()
      const other = track(h.drain('t'))
      const one = track(h.stop('s', { withinMs: first }))
      const two = track(h.drain('s', { withinMs: second }))
      clock.advance(at - 1)
      await turn()
      assert.deepEqual([one.now, two.now, other.now], ['waits', 'waits', 'waits'])
      clock.advance(1)
      await turn()
      assert.deepEqual([one.now.length, two.now.length], [1, 1], `${first} and ${second}`)
      if (at < 10_000) assert.equal(other.now, 'waits', 'another state keeps the time it had')
      await o.end('release t').catch(nothing)
      if (at < 10_000) {
        await turn()
        assert.deepEqual(other.now, [], 'and was not given up on')
      }
      assert.equal(clock.pending(), 0)
    }
  })

  // holds: held.teardown-budget
  test(`${name}: with no time at all, what ends at once has ended and what does not is given up on`, async (t) => {
    const o = outside()
    const { h, clock, defects } = make(kernel, t)
    h.start(
      's',
      define({
        holds: {
          a: { acquire: () => 1, release: async () => void o.log.push('gone') },
          b: o.hold('b', { quick: ['acquire'] }),
        },
      }),
    )
    await turn()
    const stopped = track(h.stop('s', { withinMs: 0 }))
    await turn()
    assert.equal(stopped.now, 'waits', 'the turn it was asked in is not cut short')
    clock.advance(0)
    await turn()
    assert.deepEqual(o.log, ['acquire b', 'gone', 'release b'])
    assert.equal(stopped.now.length, 1)
    assert.match(defects.join(), /^s: gave up on releasing hold b \(generation \d+\): it did not end within 0 ms$/)
  })

  // holds: held.teardown-budget
  test(`${name}: what a borrower has is counted from when its instance retires, and said once with how many`, async (t) => {
    for (const { withinMs, at, teardown } of [
      { at: 1_000 },
      { withinMs: 5_000, at: 1_000 },
      { withinMs: 600, at: 600 },
      { at: 50, teardown: { borrowGraceMs: 50 } },
      { at: 700, teardown: { timeoutMs: 700 } },
    ]) {
      const o = outside()
      const { h, clock, defects } = make(kernel, t, { teardown })
      const uses = [borrower('a'), borrower('a')]
      h.start(
        's',
        define({
          holds: { a: o.hold('a', { quick: ['acquire', 'release'] }) },
          calls: {},
          initial: 'x',
          run: { work: uses[0].work },
          states: { x: { run: { work: uses[1].work } } },
        }),
        undefined,
        'me',
      )
      await turn()
      assert.deepEqual([uses[0].uses[0].held, uses[1].uses[0].held], ['a', 'a'])
      const stopped = track(h.stop('s', { withinMs }))
      await turn()
      assert.equal(uses[0].uses[0].signal.aborted, true, 'they are told at once')
      clock.advance(at - 1)
      await turn()
      assert.deepEqual(defects, [])
      clock.advance(1)
      await turn()
      const [first, ...more] = defects
      assert.match(
        first,
        new RegExp(
          `^s: hold a \\(generation \\d+\\) of owner me has 2 still borrowing it, ${at} ms after it was to be given back$`,
        ),
      )
      const total = withinMs ?? teardown?.timeoutMs ?? 10_000
      if (at < total) {
        assert.deepEqual(more, [])
        // They end in time after all, so it is given back and nothing was given up on
        for (const {
          uses: [use],
        } of uses)
          use.ended.resolve()
        await turn()
        assert.equal(o.log.at(-1), 'release a')
        assert.equal(defects.length, 1)
      } else {
        assert.equal(stopped.now.length, 3, 'the hold and both pieces of work')
        assert.deepEqual(o.log, ['acquire a'], 'it is not taken from under them')
      }
      clock.advance(60_000)
      assert.equal(defects.filter((one) => one.includes('still borrowing it,')).length, 1)
    }
  })

  for (const way of ['stop', 'close']) {
    // holds: held.abandonment-visible
    // holds: held.confirmed-handoff
    test(`${name}: a handle in use when its time has come holds up nothing behind it, and goes back once when it can, after a ${way}`, async (t) => {
      const o = outside()
      const { h, clock, defects } = make(kernel, t)
      const uses = [borrower('b'), borrower('b')]
      h.start(
        's',
        define({
          holds: {
            a: o.hold('a', { quick: ['acquire', 'release'] }),
            b: o.hold('b', { quick: ['acquire', 'release'] }),
            c: o.hold('c', { quick: ['acquire', 'release'] }),
          },
          initial: 'x',
          run: { work: uses[0].work },
          states: { x: { run: { work: uses[1].work } } },
        }),
      )
      await turn()
      o.log.length = 0
      const stopped = way === 'stop' ? track(h.stop('s')) : (h.close('over'), undefined)
      const settled = track(h.settled())
      clock.advance(9_999)
      await turn()
      const [ahead, behind] = way === 'stop' ? [['release a'], ['release c']] : [['release a', 'release c'], []]
      assert.deepEqual(o.log, ahead, 'what is behind it on its exit waits. A close orders nothing')
      clock.advance(1)
      await turn()
      assert.deepEqual(o.log, [...ahead, ...behind], 'what is behind it goes, and it does not')
      assert.equal(settled.now, undefined)
      if (stopped) assert.equal(stopped.now.filter((line) => line.includes('hold')).length, 1)
      const said = defects.length
      assert.match(
        defects.join('\n'),
        /gave up on releasing hold b .*did not end within 10000 ms, and has 2 still borrowing it/,
      )
      uses[0].uses[0].ended.resolve('mine')
      await turn()
      assert.equal(o.log.includes('release b'), false, 'one of them has it still')
      assert.equal(uses[0].uses[0].gave.now, 'mine', 'and what it borrowed for is its own')
      uses[1].uses[0].ended.resolve()
      await turn()
      assert.equal(o.log.filter((one) => one === 'release b').length, 1)
      assert.equal(defects.length, said, 'a cleanup that ends late and well is no defect')
    })
  }

  // holds: held.abandonment-visible
  test(`${name}: what ends late settles nothing again, says once that it failed, and gives a late handle back once`, async (t) => {
    const error = new Error('late')
    for (const way of ['stop', 'close']) {
      const give = async (shape, reach = nothing) => {
        const o = outside()
        const { h, clock, defects } = make(kernel, t)
        h.start('s', define(shape(o)))
        await turn()
        await reach(h)
        await turn()
        o.log.length = 0
        if (way === 'stop') void h.stop('s')
        else h.close('over')
        clock.advance(10_000)
        await turn()
        assert.equal(defects.length, 1, defects.join('; '))
        defects.length = 0
        return { o, h, defects }
      }
      const updating = [
        (o) => ({
          data: { key: 1 },
          holds: { a: { ...o.hold('a', { quick: ['acquire', 'release'] }), ...follows, update: o.work } },
          on: SET,
        }),
        (h) => h.send('s', { type: 'SET', key: 2 }),
      ]

      const acquired = await give((o) => ({ holds: { a: o.hold('a') } }))
      await acquired.o.end('acquire a')
      assert.deepEqual(acquired.o.log, ['release a'], 'a handle that comes late goes straight back')
      await acquired.o.end('release a', undefined, error)
      assert.match(
        acquired.defects.join(),
        /^s: hold a \(generation \d+\) was given up on, and its release failed: late$/,
      )

      const refused = await give((o) => ({ holds: { a: o.hold('a') } }))
      await refused.o.end('acquire a', undefined, error)
      assert.deepEqual(refused.o.log, [], 'nothing was held')
      assert.match(
        refused.defects.join(),
        /^s: hold a \(generation \d+\) was given up on, and its acquire failed later: late$/,
      )

      // One that may have left something held says so, and has why as its cause. That is said beside it, as on time
      const unsure = Object.assign(new Error('unsure', { cause: error }), { code: 'HOLD_RELEASE_UNCONFIRMED' })
      const plain = new Error('sure', { cause: error })
      const bare = Object.assign(new Error('bare'), { code: 'HOLD_RELEASE_UNCONFIRMED' })
      const odd = Object.defineProperty(new Error('odd'), 'cause', { get: () => assert.fail('read') })
      for (const [how, said] of [
        [unsure, 'unsure: late'],
        [plain, 'sure'],
        [bare, 'bare'],
        [odd, 'odd'],
      ]) {
        const setup = await give((o) => ({ holds: { a: o.hold('a') } }))
        await setup.o.end('acquire a', undefined, how)
        const handed = await give((o) => ({ holds: { a: o.hold('a') } }))
        await handed.o.end('acquire a')
        await handed.o.end('release a', undefined, how)
        const ends = [setup, handed].map(({ defects }) =>
          defects.map((line) => line.replace(/^.* failed(?: later)?: /, '')),
        )
        assert.deepEqual(ends, [[said], [said]])
      }

      for (const how of [undefined, error]) {
        const updated = await give(...updating)
        assert.deepEqual(updated.o.log, [], 'an update may be at it still, so it is not released')
        await updated.o.end('work', undefined, how)
        assert.deepEqual(updated.o.log, ['release a'], 'it is, once the update has ended either way')
        assert.equal(updated.defects.length, how ? 1 : 0)
        if (how) assert.match(updated.defects[0], /and its update failed later: late$/)
      }

      const released = await give((o) => ({ holds: { a: o.hold('a', { quick: ['acquire'] }) } }))
      assert.deepEqual(released.o.log, ['release a'])
      await released.o.end('release a', undefined, error)
      assert.deepEqual(released.o.log, ['release a'], 'one that was called is never called again')
      assert.match(released.defects.join(), /and its release failed later: late$/)

      const worked = await give((o) => ({ run: { work: o.work, done: () => assert.fail('it was given up on') } }))
      await worked.o.end('work', undefined, error)
      assert.match(worked.defects.join(), /^s: its run \(work \d+\) was given up on, and failed later: late$/)
      assert.deepEqual(worked.h.faults, [])
    }
  })

  // holds: held.abandonment-visible
  for (const [gives, pending] of Object.entries(pendings))
    test(`${name}: an update that ends as it is told that its instance goes has that given back once, where it gave ${gives}`, async (t) => {
      for (const error of [undefined, new Error('late')]) {
        const log = []
        let settle
        const { h, clock, defects } = make(kernel, t)
        const acquire = (_key, { retiring }) => {
          retiring.addEventListener('abort', () => (error ? settle[1](error) : settle[0]()))
          return 'a'
        }
        const update = () => pending((...ends) => (settle = ends))
        const release = (held) => void log.push(`release ${held}`)
        h.start('s', define({ data: { key: 1 }, holds: { a: { ...follows, acquire, update, release } }, on: SET }))
        await turn()
        for (const key of [2, 3]) void h.send('s', { type: 'SET', key })
        await turn()
        clock.advance(10_000)
        assert.deepEqual(log, [], 'nothing is released as it is told')
        await turn()
        assert.deepEqual(log, ['release a'])
        assert.match(defects[0], /^s: gave up on updating hold a \(generation \d+\): it did not end within 10000 ms$/)
        assert.equal(defects.length, error ? 2 : 1, defects.join('; '))
        if (error)
          assert.match(defects[1], /^s: hold a \(generation \d+\) was given up on, and its update failed later: late$/)
        void h.stop()
        await h.settled()
        assert.deepEqual([log.length, clock.pending(), h.faults], [1, 0, []])
      }
    })

  // holds: held.abandonment-visible
  test(`${name}: a borrow that fails once it was given up on is said once, whatever its work makes of that`, async (t) => {
    // Work that has landed hears nothing. Work that has not can fail with it, end well for all that, or not listen
    for (const way of ['landed', 'landed later', 'fails with it', 'takes it', 'does not listen']) {
      const [call, ends] = [deferred(), deferred()]
      const { h, clock, defects } = make(kernel, t)
      const work = async (_input, { use }) => {
        const used = new Promise((begun) => {
          const gave = use('a', () => (begun(), call.promise))
          if (way !== 'does not listen')
            void gave.catch(way === 'fails with it' ? ends.reject : way === 'takes it' ? ends.resolve : nothing)
        })
        await used
        if (way !== 'landed') await ends.promise
      }
      h.start('s', define({ holds: { a: { acquire: () => 1, release: nothing } }, run: { work } }))
      await turn()
      if (way !== 'landed') void h.stop('s')
      clock.advance(10_000)
      await turn()
      if (way === 'landed later') ends.resolve()
      await turn()
      const had = defects.length
      call.reject(new Error('late'))
      await turn()
      const said = defects.slice(had)
      assert.equal(said.length, 1, `${way}: ${defects.join('; ')}`)
      assert.match(
        said[0],
        /^s: a borrow of hold a \(generation \d+\) by work \d+ of s was given up on, and failed later: late$/,
      )
    }

    // Work that is wanted still is told itself, and what it makes of that is its outcome
    for (const takes of [true, false]) {
      const call = deferred()
      const { h, clock, defects } = make(kernel, t)
      const work = (_input, { use }) =>
        use('a', () => call.promise).catch((error) => (takes ? 'taken' : Promise.reject(error)))
      const done = (outcome) => ({ data: { heard: outcome.ok ? outcome.value : outcome.failure.message } })
      h.start(
        's',
        define({
          data: { key: 1, heard: null },
          on: { ...SET, GO: (_event, scope) => scope.call('c') },
          holds: { a: { ...follows, acquire: () => 1, release: nothing } },
          calls: { c: { kind: 'single', work, done } },
        }),
      )
      await turn()
      void h.send('s', { type: 'GO' })
      await turn()
      void h.send('s', { type: 'SET', key: 2 })
      await turn()
      clock.advance(10_000)
      await turn()
      assert.match(defects.splice(0).join('; '), /; s: gave up on releasing hold a [^;]*$/, 'what it borrows is')
      call.reject(new Error('late'))
      await turn()
      assert.deepEqual([h.read('s').data.heard, defects], [takes ? 'taken' : 'late', []])
    }

    // What the work fails with besides is its own, however many of its borrows failed before
    const many = make(kernel, t)
    const [first, second, end] = [deferred(), deferred(), deferred()]
    const both = (_input, { use }) => {
      for (const call of [first, second]) use('a', () => call.promise).catch(nothing)
      return end.promise
    }
    many.h.start('s', define({ holds: { a: { acquire: () => 1, release: nothing } }, run: { work: both } }))
    await turn()
    void many.h.stop('s')
    many.clock.advance(10_000)
    await turn()
    many.defects.length = 0
    const errors = [new Error('one'), new Error('two')]
    for (const [at, call] of [first, second].entries()) call.reject(errors[at])
    await turn()
    end.reject(name === 'core' ? errors[0] : new Error('three'))
    await turn()
    assert.deepEqual(
      many.defects.map((message) => message.replace(/^.* failed later: /, '')),
      name === 'core' ? ['one', 'two'] : ['one', 'two', 'three'],
    )

    // Where both wait for one read, either can be the first to fail with it
    for (const first of ['work', 'borrow']) {
      const [read, late] = [deferred(), async () => void (await enough())]
      const { h, clock, defects } = make(kernel, t)
      const reads = async (waits) => {
        try {
          await read.promise
        } finally {
          if (waits) await late()
        }
      }
      const work = (_input, { use }) => {
        use('a', () => reads(first === 'work')).catch(nothing)
        return reads(first === 'borrow')
      }
      h.start('s', define({ holds: { a: { acquire: () => 1, release: nothing } }, run: { work } }))
      await enough()
      void h.stop('s')
      clock.advance(10_000)
      await enough()
      defects.length = 0
      read.reject(new Error('disk full'))
      for (let i = 0; i < 3; i++) await enough()
      assert.equal(defects.length, 1, `${first}: ${defects.join('; ')}`)
      assert.match(defects[0], first === 'work' ? /^s: its run .*, and failed later: disk full$/ : /^s: a borrow of /)
    }

    // A cleanup waits for it too, and is told of after the borrow or before it
    for (const first of ['cleanup', 'borrow']) {
      const read = deferred()
      const { h, clock, defects } = make(kernel, t)
      const waits = async (who) => {
        try {
          await read.promise
        } finally {
          if (who !== first) await enough()
        }
      }
      const work = (_input, { use, defer }) => {
        defer(() => waits('cleanup'))
        use('a', () => waits('borrow')).catch(nothing)
        return new Promise(nothing)
      }
      h.start('s', state()({ holds: { a: { acquire: () => 1, release: nothing } }, run: { work } }))
      await enough()
      void h.stop('s')
      clock.advance(10_000)
      await enough()
      defects.length = 0
      read.reject(new Error('disk full'))
      for (let i = 0; i < 3; i++) await enough()
      assert.equal(defects.length, 1, `${first}: ${defects.join('; ')}`)
    }

    // What the work says of its own accord is told whatever it says
    const says = make(kernel, t)
    const broken = deferred()
    const telling = (_input, { use, defect }) => {
      use('a', () => broken.promise).catch(defect)
      return new Promise(nothing)
    }
    says.h.start('s', define({ holds: { a: { acquire: () => 1, release: nothing } }, run: { work: telling } }))
    await turn()
    void says.h.stop('s')
    says.clock.advance(10_000)
    await turn()
    broken.reject(new Error('disk full'))
    await turn()
    assert.match(says.defects.at(-2), /^s: a borrow of hold a .*, and failed later: disk full$/)
    assert.equal(says.defects.at(-1), 'the work of s failed outside its outcome: disk full')

    // What is no object says nothing of which failure it is, so two that are equal are both told
    for (const error of ['timeout', 408, undefined, null]) {
      const calls = { a: deferred(), b: deferred() }
      const { h, clock, defects } = make(kernel, t)
      const work = (_input, { use }) => {
        for (const [key, call] of Object.entries(calls)) use(key, () => call.promise).catch(nothing)
        return new Promise(nothing)
      }
      const hold = { acquire: () => 1, release: nothing }
      h.start('s', define({ holds: { a: hold, b: hold }, run: { work } }))
      await turn()
      void h.stop('s')
      clock.advance(10_000)
      await turn()
      defects.length = 0
      for (const call of Object.values(calls)) {
        call.reject(error)
        await turn()
      }
      const said = ['a', 'b'].map((key) => defects.filter((line) => line.includes(`a borrow of hold ${key} `)).length)
      assert.deepEqual(said, [1, 1], defects.join('; '))
    }

    // Two pieces of work that borrow the same are two reports, each by the number of its work
    const { h, clock, defects } = make(kernel, t)
    const lent = { acquire: () => 1, release: nothing }
    const work = (_input, { use }) => new Promise((ended) => void use('a', () => (ended(), new Promise(nothing))))
    h.start('s', define({ holds: { a: lent }, answers: { DO: { work } } }))
    await turn()
    for (const _ of [1, 2]) void h.ask('s', 'DO')
    await turn()
    clock.advance(10_000)
    await turn()
    assert.equal(new Set(defects).size, 2, defects.join('; '))
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: an answer whose asker has gone has a deadline where nothing is done with it, and all can end after`, async (t) => {
    for (const done of [undefined, () => 'done'])
      for (const late of [false, true]) {
        const ends = deferred()
        const { h, clock, defects } = make(kernel, t)
        const answers = { DO: { work: () => ends.promise, ...(done && { done }) } }
        h.start('s', define({ answers }), undefined, 'me')
        await turn()
        h.ask('s', 'DO', {}).gone()
        await turn()
        clock.advance(10_000)
        await turn()
        const gaveUp = /^s: gave up on its answer DO \(work \d+\) of owner me: it did not end within 10000 ms$/
        if (done) assert.deepEqual([defects, clock.pending()], [[], 0], 'its done is to run, so it is waited for')
        else assert.match(defects.join('; '), gaveUp)
        if (late) ends.resolve(1)
        await turn()
        const waits = [h.stop('s'), h.stop(), h.drain('me'), h.settled()].map(track)
        await turn()
        clock.advance(10_000)
        await turn()
        const left = done && !late ? [/still running/] : []
        for (const [at, { now }] of waits.entries()) {
          if (at === 3) assert.equal(now, undefined, 'it is at rest')
          else assert.equal(now.filter((line) => left.some((one) => one.test(line))).length, left.length, `${now}`)
        }
        assert.deepEqual([h.idle(), defects.length, clock.pending(), h.faults], [true, done && late ? 0 : 1, 0, []])
      }
  })

  // holds: step.withdraws-what-it-ends
  // holds: work.asks-a-peer
  // holds: held.teardown-budget
  test(`${name}: work whose own step ends who asked never runs, or borrows nothing where a done waits for it`, async (t) => {
    for (const how of ['its prepare moves', 'its prepare raises what does', 'it was kept before that'])
      for (const done of [undefined, () => 'done']) {
        const clock = withTurns()
        const [defects, log] = [[], []]
        const h = host({
          kernel,
          clock,
          store: atOnce(),
          outside: {
            defect: hears(defects),
            ask: (_peer, asked) => (log.push(asked), () => void log.push(`${asked} given up`)),
          },
        })
        t.after(() => h.close('test ended'))
        const ends = deferred()
        const work = (_input, { ask, use, signal }) => {
          log.push('runs')
          void ask({ peer: 'far' }, 'FIRST', undefined)
          // It can begin before its signal says so, where a scheduler runs it at once
          const borrow = () => use('pool', () => void log.push('borrowed')).catch((error) => log.push(error.code))
          void borrow()
          signal.addEventListener('abort', () => {
            log.push('told to end')
            void borrow()
          })
          return ends.promise
        }
        const leave = {
          'its prepare moves': () => prepared(1, { at: 'off' }),
          'its prepare raises what does': (_args, { raise }) => (raise({ type: 'LEAVE' }), 1),
          'it was kept before that': () => 1,
        }[how]
        const go = deferred()
        const kept = how === 'it was kept before that'
        h.start(
          's',
          define({
            initial: 'on',
            holds: { pool: { acquire: () => 'pool', release: nothing } },
            answers: { QUIT: { prepare: leave, work, ...(done && { done }) } },
            states: {
              on: {
                initial: kept ? 'busy' : 'free',
                run: { work: (_input, { ask }) => go.promise.then(() => ask('s', 'QUIT', undefined)) },
                on: { LEAVE: () => ({ at: 'off' }), FREE: () => ({ at: 'on.free' }) },
                states: { busy: { postpones: ['QUIT', 'LEAVE'] }, free: {} },
              },
              off: {},
            },
          }),
        )
        await enough()
        go.resolve()
        await enough()
        if (kept) for (const type of ['LEAVE', 'FREE']) h.send('s', { type })
        await enough()
        const settled = track(h.settled())
        await enough()
        const said = [`${how}, ${done ? 'a done' : 'no done'}`, h.read('s').at, log, settled.now]
        if (!done) assert.deepEqual(said, [said[0], 'off', [], undefined], 'nobody waits for it, so it never runs')
        else {
          const whole = ['runs', 'FIRST', 'told to end', 'WORK_DROPPED', 'WORK_DROPPED']
          assert.deepEqual(said, [said[0], 'off', whole, 'waits'])
          ends.resolve()
          await enough()
          assert.deepEqual([log.slice(5), settled.now], [['FIRST given up'], undefined], 'what it asked ends with it')
        }
        assert.deepEqual([defects, clock.pending(), h.faults], [[], 0, []], said[0])
      }
  })

  // holds: held.teardown-budget
  // holds: answer.ends-once
  test(`${name}: what was asked for an answer that nobody wants is told to end with it, however many states on`, async (t) => {
    const forwards = (to) => ({ answers: { DO: (_args, { forward }) => forward(to) } })
    const asks = (to) => ({ answers: { DO: { work: (_input, { ask }) => ask(to, 'DO', {}) } } })
    for (const [way, link] of Object.entries({ forwards, asks }))
      for (const end of ['the asker leaves', 'its state is stopped']) {
        const { h, clock, defects } = make(kernel, t)
        const told = []
        const listens = (_input, { signal }) =>
          new Promise((ended) => signal.addEventListener('abort', () => (told.push(clock.now()), ended())))
        h.start('last', define({ answers: { DO: { work: listens } } }))
        h.start('second', define(link('last')))
        h.start('first', define(link('second')))
        await enough()
        const ask = h.ask('first', 'DO', {})
        await enough()
        const at = clock.now()
        if (end === 'the asker leaves') ask.gone()
        else void h.stop('first')
        await enough()
        const settled = track(h.settled())
        await enough()
        assert.deepEqual([told, settled.now, clock.pending()], [[at], undefined, 0], `${way}, ${end}`)
        clock.advance(10_000)
        await enough()
        assert.deepEqual([defects, h.faults], [[], []], `${way}, ${end}: nothing that listens is given up on`)
      }
  })

  // holds: held.teardown-budget
  test(`${name}: what waits behind an update on its exit is given up on by its own limit, and is given back in order`, async (t) => {
    for (const updateEnds of ['in time', 'late']) {
      const [log, update] = [[], deferred()]
      const { h, clock, defects } = make(kernel, t)
      const held = (what, more) => ({ acquire: () => what, release: (one) => void log.push(`release ${one}`), ...more })
      const kid = define({ holds: { k: held('k'), l: held('l') } })
      h.start(
        's',
        define({
          data: { key: 1 },
          on: SET,
          holds: { z: held('z') },
          initial: 'in',
          states: { in: { holds: { a: held('a', { ...follows, update: () => update.promise }) } } },
          starts: { kid: { state: kid } },
        }),
      )
      await turn()
      void h.send('s', { type: 'SET', key: 2 })
      await turn()
      const all = track(h.stop())
      await turn()
      const one = track(h.stop('s/kid', { withinMs: 100 }))
      await turn()
      clock.advance(99)
      await turn()
      assert.deepEqual([one.now, defects, log], ['waits', [], []])
      clock.advance(1)
      await turn()
      const lines = ['l', 'k'].map((hold) => new RegExp(`^s/kid's hold ${hold} \\(generation \\d+\\), not confirmed`))
      const listed = (gave) => lines.map((line) => gave.filter((one) => line.test(one)).length)
      assert.deepEqual([one.now.length, listed(one.now)], [2, [1, 1]], `${one.now}`)
      for (const hold of ['k', 'l'])
        assert.match(
          defects.join('\n'),
          new RegExp(`s/kid: gave up on releasing hold ${hold} .* 100 ms, and waits for what is given back before it`),
        )
      assert.deepEqual([defects.length, log, all.now], [2, [], 'waits'], 'nothing is given back ahead of its turn')
      if (updateEnds === 'late') {
        clock.advance(9_900)
        await turn()
        assert.equal(listed(all.now).join(), '1,1', `${all.now}`)
      }
      update.resolve()
      await turn()
      assert.deepEqual([...log].sort(), ['release a', 'release k', 'release l', 'release z'], 'each once')
      if (updateEnds === 'in time') assert.equal(log[0], 'release a', 'after what they waited for')
      assert.equal(listed(all.now).join(), '1,1', `${all.now}`)
      await h.settled()
      assert.deepEqual([clock.pending(), h.idle(), h.faults], [0, true, []])
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a clock that calls in as a superseded update ends has what it asks for hold, and nothing is given back twice`, async (t) => {
    for (const ask of ['close', 'stop'])
      for (const release of ['ends', 'ends later', 'never ends']) {
        const [log, update] = [[], deferred()]
        const inner = manualClock()
        let onCancel
        const clock = {
          ...inner,
          after: (...given) => {
            const cancel = inner.after(...given)
            return () => {
              cancel()
              const run = onCancel
              onCancel = undefined
              run?.()
            }
          },
        }
        const { h, defects } = make(kernel, t, { clock })
        const gives = { ends: nothing, 'ends later': async () => {}, 'never ends': () => new Promise(nothing) }[release]
        const a = { ...follows, acquire: () => 'a', update: () => update.promise }
        a.release = (held) => (log.push(`release ${held}`), gives())
        h.start('s', define({ data: { key: 1 }, on: SET, holds: { a } }))
        await turn()
        for (const key of [2, 3]) void h.send('s', { type: 'SET', key })
        await turn()
        let stopped = { now: [] }
        onCancel = () => {
          if (ask === 'close') h.close('over')
          else stopped = track(h.stop('s', { withinMs: 100 }))
        }
        update.resolve()
        await turn()
        assert.equal(onCancel, undefined, 'the clock called in')
        inner.advance(ask === 'close' ? 10_000 : 100)
        await turn()
        const at = `${ask}, release ${release}`
        assert.deepEqual(log, ['release a'], at)
        assert.deepEqual(
          [stopped.now.length, defects.length],
          release === 'never ends' ? [ask === 'stop' ? 1 : 0, 1] : [0, 0],
          at,
        )
        await h.settled()
        assert.deepEqual([inner.pending(), h.faults], [0, []], at)
      }
  })

  // holds: held.abandonment-visible
  test(`${name}: an update that ends as its borrower's timer is taken back is heard of, and has its handle given back`, async (t) => {
    /* oxlint-disable-next-line unicorn/no-thenable -- what an adapter returns can be a promise of its own */
    const own = (keep) => ({ then: (_yes, no) => keep(no) })
    for (const way of ['stop', 'close']) {
      const [log, borrow] = [[], deferred()]
      const inner = manualClock()
      let armed = false
      let fail
      const clock = {
        ...inner,
        after: (...given) => {
          const cancel = inner.after(...given)
          return () => {
            cancel()
            if (!armed) return
            armed = false
            fail(new Error('disk full'))
          }
        },
      }
      const { h, defects } = make(kernel, t, { clock })
      const a = { ...follows, acquire: () => 'a', release: (held) => void log.push(`release ${held}`) }
      a.update = () => own((no) => (fail = no))
      const run = { work: (_input, { use }) => use('a', () => borrow.promise) }
      h.start('s', define({ data: { key: 1 }, on: SET, holds: { a }, run }))
      await enough()
      for (const key of [2, 3]) void h.send('s', { type: 'SET', key })
      await enough()
      // The update has 100 ms left as its state goes, and its borrower 1,000 before it is reported
      inner.advance(9_900)
      if (way === 'stop') void h.stop('s')
      else h.close('over')
      await enough()
      armed = true
      inner.advance(100)
      await enough()
      assert.equal(armed, false, 'the clock called in')
      borrow.resolve()
      inner.advance(10_000)
      await enough()
      assert.deepEqual(log, ['release a'], `${way}: ${defects.join('; ')}`)
      assert.equal(
        defects.filter((line) => line.endsWith('its update failed later: disk full')).length,
        1,
        `${defects}`,
      )
      await h.settled()
      assert.deepEqual([inner.pending(), h.faults], [0, []])
    }
  })

  // holds: held.abandonment-visible
  test(`${name}: whoever hears that a hold was given up on can end what it waited for, and it is given back once`, async (t) => {
    const [log, ends, defects] = [[], {}, []]
    const clock = manualClock()
    const h = host({
      kernel,
      clock,
      store: atOnce(),
      outside: {
        defect: ({ message }) => (defects.push(message), /gave up on releasing hold b/.test(message) && ends.a()),
      },
    })
    t.after(() => h.close('test ended'))
    /* oxlint-disable-next-line unicorn/no-thenable -- it ends there and then */
    const update = (what) => () => ({ then: (end) => (ends[what] = end) })
    const hold = (what) => ({
      from: [what],
      args: (data) => data[what],
      acquire: () => what,
      update: update(what),
      release: async (held) => void log.push(`release ${held}`),
    })
    const on = { SET: ({ what, value }) => ({ data: { [what]: value } }) }
    h.start('s', define({ data: { a: 1, b: 1 }, on, holds: { a: hold('a'), b: hold('b') } }))
    await turn()
    const set = (what, value) => void h.send('s', { type: 'SET', what, value })
    // `b` has until 10000, as it was superseded at 0, and `a` until 15000
    set('b', 2)
    set('b', 3)
    await turn()
    clock.advance(4_000)
    set('a', 2)
    await turn()
    clock.advance(1_000)
    void h.stop('s')
    await turn()
    ends.b()
    await turn()
    clock.advance(1_000)
    h.close('over')
    await turn()
    clock.advance(4_000)
    await turn()
    assert.match(defects.join('; '), /^s: gave up on releasing hold b [^;]*$/)
    assert.deepEqual(log, ['release a', 'release b'])
    // One thing too many counted off would have it never be at rest
    await h.settled()
    assert.deepEqual([clock.pending(), h.faults], [0, []])
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: a hold that was given up on is not reported again for its borrowers, and leaves no timer`, async (t) => {
    for (const way of ['stop', 'close']) {
      const { h, clock, defects } = make(kernel, t)
      const never = () => new Promise(nothing)
      const work = (_input, { use, signal }) => {
        void use('a', never).catch(nothing)
        return new Promise((end) => signal.addEventListener('abort', () => end()))
      }
      const a = { ...follows, acquire: () => 'a', update: never, release: nothing }
      h.start('s', define({ data: { key: 1 }, on: SET, holds: { a }, run: { work } }))
      await turn()
      for (const key of [2, 3]) void h.send('s', { type: 'SET', key })
      await turn()
      // Its borrower has 1000 ms from here, and the update that was superseded at 0 has 100
      clock.advance(9_900)
      if (way === 'stop') void h.stop('s')
      else h.close('over')
      await turn()
      clock.advance(100)
      await turn()
      await h.settled()
      assert.match(defects.join('; '), /^s: gave up on updating hold a [^;]* and has 1 still borrowing it$/)
      assert.equal(clock.pending(), 0, 'nothing is timed')
      clock.advance(20_000)
      await turn()
      assert.equal(defects.length, 1, defects.join('; '))
    }
  })

  // holds: held.abandonment-visible
  test(`${name}: each report of what was given up on is of the state it was in, after a stop and after a close`, async (t) => {
    const never = () => new Promise(nothing)
    for (const way of ['stop', 'close']) {
      const refs = []
      const o = outside()
      const clock = manualClock()
      const h = host({
        kernel,
        clock,
        store: atOnce(),
        outside: { defect: ({ message, ref }) => void refs.push([ref, message]) },
      })
      t.after(() => h.close('test ended'))
      h.start(
        'at',
        define({
          holds: { a: o.hold('a', { quick: ['acquire'] }), b: o.hold('b'), c: { acquire: () => 1, release: nothing } },
          run: { work: (_input, { use }) => use('c', never) },
        }),
      )
      await turn()
      if (way === 'stop') void h.stop()
      else h.close('over')
      clock.advance(10_000)
      await turn()
      await o.end('release a', undefined, new Error('late'))
      await o.end('acquire b')
      await o.end('release b', undefined, new Error('late'))
      assert.equal(refs.length, 7, refs.join('; '))
      assert.deepEqual(new Set(refs.map(([ref]) => ref)), new Set(['at']), refs.join('; '))
    }

    // A release that failed in its time is of its state too, where no step can say so
    const refs = []
    const h = host({
      kernel,
      clock: manualClock(),
      store: atOnce(),
      outside: { defect: ({ ref }) => void refs.push(ref) },
    })
    const release = () => {
      throw new Error('no')
    }
    h.start('at', define({ holds: { a: { acquire: () => 1, release } } }))
    await turn()
    h.close('over')
    await h.settled()
    assert.deepEqual(refs, ['at'])

    // And so is an update that could not say what it left, though its number is not its hold's
    const [changed, said] = [deferred(), []]
    const defect = ({ message, ref }) => void said.push([ref, message])
    const later = host({ kernel, clock: manualClock(), store: atOnce(), outside: { defect } })
    const held = { ...follows, acquire: () => 1, release: nothing, update: () => changed.promise }
    later.start('at', define({ data: { key: 1 }, holds: { a: held }, on: SET }))
    await turn()
    void later.send('at', { type: 'SET', key: 2 })
    await turn()
    later.close('over')
    changed.reject(Object.assign(new Error('unknown'), { code: 'HOLD_RELEASE_UNCONFIRMED' }))
    await later.settled()
    assert.deepEqual(
      said.map(([ref]) => ref),
      ['at'],
    )
    assert.match(said[0][1], /^update of hold \d+ could not confirm cleanup: unknown$/)
  })

  // holds: held.abandonment-visible
  test(`${name}: a host that goes on keeps nothing for what it gave up on: no signal, and nothing of the ask it answered`, async (t) => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    const o = outside()
    const launched = []
    const { h, clock } = make(kernel, t, {
      calls: (what, id, job, landed) => {
        launched.push(id)
        void Promise.resolve(job()).then((value) => landed({ ok: true, value }))
      },
    })
    h.start('s', define({ holds: { a: o.hold('a') }, answers: { DO: { work: () => new Promise(nothing) } } }))
    await turn()
    const ask = () => {
      const delivery = { of: 'an ask' }
      void h.ask('s', 'DO', {}, { delivery })
      return new WeakRef(delivery)
    }
    const delivered = ask()
    await turn()
    assert.ok(launched.length === 2 && launched.every((id) => h.signal(id)))
    void h.stop('s')
    clock.advance(10_000)
    await turn()
    assert.deepEqual(
      launched.map((id) => h.signal(id)),
      [undefined, undefined],
    )
    for (let tries = 0; tries < 10 && delivered.deref(); tries++) {
      await turn()
      gc()
    }
    assert.equal(delivered.deref(), undefined)
  })

  // holds: held.abandonment-visible
  test(`${name}: a cleanup that fails late in work given up on is one defect, not one for it and one for its outcome`, async (t) => {
    for (const [way, fails] of [
      ['stop', false],
      ['stop', true],
      ['close', false],
      ['close', true],
    ]) {
      const { h, clock, defects } = make(kernel, t)
      const wait = deferred()
      h.start(
        's',
        state()({
          run: {
            work: async (_data, { defer }) => {
              await wait.promise
              defer(() => {
                throw new Error('no cleanup')
              })
              if (fails) throw new Error('no outcome')
            },
          },
        }),
      )
      await turn()
      if (way === 'stop') void h.stop('s')
      else h.close('over')
      clock.advance(10_000)
      await turn()
      assert.equal(defects.length, 1)
      wait.resolve()
      await turn()
      // What the work failed with of its own is another, which nothing else says
      assert.equal(defects.length, fails ? 3 : 2, defects.join('; '))
      assert.match(defects[1], /no cleanup/)
      if (fails) assert.match(defects[2], /no outcome/)
    }
  })

  // holds: held.teardown-budget
  test(`${name}: work not begun by its deadline or by a close never begins, though its scheduler is late to it`, async (t) => {
    for (const way of ['stop', 'stop, with a timer that is late', 'close']) {
      const queue = []
      let late = false
      const inner = manualClock()
      const clock = {
        ...inner,
        after: (ms, run, purpose) => (late && purpose === 'teardown' ? nothing : inner.after(ms, run)),
      }
      const { h, defects } = make(kernel, t, { clock, calls: (_what, _id, job, landed) => queue.push([job, landed]) })
      let ran = 0
      h.start('s', define({ run: { work: () => void ran++ }, answers: { SAVE: { work: () => void ran++ } } }))
      const ask = h.ask('s', 'SAVE').outcome
      assert.equal(queue.length, 2)
      late = way !== 'stop'
      const stopped = way === 'close' ? h.close('over') : track(h.stop('s', { withinMs: 5 }))
      const settled = track(h.settled())
      await turn()
      if (way !== 'close') assert.equal(settled.now, 'waits', 'until then it may')
      inner.advance(5)
      await turn()
      if (way.includes('late')) assert.equal(settled.now, 'waits')
      else assert.equal(settled.now, undefined, 'and then nobody waits for it')
      for (const [job, landed] of queue) landed({ ok: true, value: await job() })
      await turn()
      assert.equal(settled.now, undefined)
      assert.equal(ran, 0)
      assert.equal((await ask).ok, false)
      assert.deepEqual(defects, [], 'what never began was not given up on')
      if (stopped) assert.deepEqual(stopped.now, ["s's answer SAVE"], 'only the answer was dropped')
    }

    // Until its deadline it may, told to end as it is, so that what it put off for its end is done
    const queue = []
    const { h } = make(kernel, t, { calls: (_what, _id, job, landed) => queue.push([job, landed]) })
    let aborted
    h.start('s', define({ run: { work: (_input, { signal }) => void (aborted = signal.aborted) } }))
    void h.stop('s')
    for (const [job, landed] of queue) landed({ ok: true, value: await job() })
    assert.equal(aborted, true)
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: at its deadline a queued release is called, and one that ended unacknowledged is taken as it ended`, async (t) => {
    for (const [ran, how] of [
      [false, 'ends'],
      [false, 'hangs'],
      [true, 'ends'],
      [true, 'fails'],
    ]) {
      const queue = []
      const clock = withTurns()
      const { h, defects } = make(kernel, t, {
        clock,
        calls: (what, _id, job, landed) => {
          if (what === 'release') queue.push([job, landed])
          else landed({ ok: true, value: job() })
        },
      })
      const log = []
      const release = () => {
        log.push('release')
        if (how === 'fails') throw new Error('no')
        return how === 'hangs' ? new Promise(nothing) : undefined
      }
      h.start('s', define({ holds: { a: { acquire: () => 1, release } } }))
      const stopped = track(h.stop('s', { withinMs: 100 }))
      let receipt
      if (ran) receipt = queue[0][0]()
      clock.advance(100)
      assert.deepEqual(log, ['release'], 'it is called once')
      await Promise.resolve()
      if (how === 'hangs') assert.equal(stopped.now, 'waits', 'and has the turn it was called in to end')
      await turn()
      await turn()
      const listed = how === 'ends' ? 0 : 1
      assert.equal(stopped.now.length, listed)
      assert.equal(defects.length, listed)
      if (how !== 'ends')
        assert.match(defects[0], how === 'hangs' ? /gave up on releasing hold a/ : /releasing a failed: no/)
      queue[0][1]({ ok: true, value: receipt ?? queue[0][0]() })
      await turn()
      assert.deepEqual([log.length, defects.length], [1, listed], 'its scheduler comes too late to do anything')
    }
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: a release first called as what is before it is given up on has that turn to end, and one that takes longer no more`, async (t) => {
    for (const scheduled of [false, true]) {
      const clock = withTurns()
      const looks = []
      const { h, defects } = make(kernel, t, {
        clock: { ...clock, after: (ms, run) => (ms === 0 && looks.push(ms), clock.after(ms, run)) },
        // One that never runs a release it is given
        ...(scheduled && {
          calls: (what, _id, job, landed) => {
            if (what === 'release') return
            void Promise.resolve(job()).then((value) => landed({ ok: true, value }))
          },
        }),
      })
      const log = []
      const one = (called, release) => ({ acquire: () => 1, release: () => (log.push(called), release()) })
      h.start(
        's',
        define({
          holds: {
            stuck: one('stuck', nothing),
            quick: one('quick', nothing),
            ends: one('ends', async () => {}),
            slower: one('slower', async () => {
              for (let i = 0; i < 20; i++) await undefined
            }),
            fails: one('fails', () => Promise.reject(new Error('no'))),
            hangs: one('hangs', () => new Promise(nothing)),
            last: one('last', async () => {}),
          },
          run: { work: borrower('stuck').work },
        }),
      )
      await turn()
      const stopped = track(h.stop('s'))
      await turn()
      assert.deepEqual(log, [], 'they wait for the one in use')
      clock.advance(10_000)
      const all = ['quick', 'ends', 'slower', 'fails', 'hangs', 'last']
      assert.deepEqual(log, all, 'each is called, and nothing that is in use')
      assert.equal(stopped.now, 'waits')
      // Nor does another stop with no time at all take that turn away, or give one more
      void h.stop(undefined, { withinMs: 0 })
      assert.equal(looks.length, 1, 'they are looked at together, once')
      await turn()
      await turn()
      const listed = stopped.now.map((line) => /hold (\w+)|run/.exec(line)?.[1] ?? 'work')
      assert.deepEqual(listed.sort(), ['fails', 'hangs', 'stuck', 'work'], stopped.now.join('; '))
      for (const named of ['stuck', 'hangs'])
        assert.equal(
          defects.filter((said) => said.includes(`gave up on releasing hold ${named} `)).length,
          1,
          defects.join('; '),
        )
      assert.equal(defects.filter((said) => said.includes('gave up on releasing')).length, 2)
      assert.deepEqual([looks.length, clock.pending(), log], [1, 0, all])
    }
  })

  // holds: held.teardown-budget
  test(`${name}: what is told to end at the same moment as what had no time left has a turn of its own`, async (t) => {
    const clock = withTurns()
    let looks = 0
    const { h } = make(kernel, t, {
      clock: { ...clock, after: (ms, run) => ((looks += ms === 0 ? 1 : 0), clock.after(ms, run)) },
    })
    const holding = (release) =>
      define({
        holds: { stuck: { acquire: () => 1, release: nothing }, next: { acquire: () => 1, release } },
        run: { work: borrower('stuck').work },
      })
    // No time passes from one to the next, so each has the deadline that the one before it had
    for (const [release, after] of [
      [() => new Promise(nothing), 2],
      [async () => {}, 2],
      [nothing, 1],
      [() => new Promise(nothing), 2],
    ]) {
      h.start('s', holding(release))
      await turn()
      looks = 0
      const stopped = track(h.stop('s', { withinMs: 0 }))
      for (let i = 0; i < 4; i++) await turn()
      assert.equal(stopped.now.length, release.toString().includes('Promise') ? 3 : 2, `${release}: ${stopped.now}`)
      assert.equal(looks, after, 'one for its deadline, and one where a release did not end as it was called')
    }
  })

  // holds: held.teardown-budget
  test(`${name}: an update that ended by its deadline unacknowledged leaves the next stop all of its time`, async (t) => {
    const kept = []
    const { h, clock, defects } = make(kernel, t, {
      // It runs an update and never says that it did
      calls: (what, _id, job, landed) => {
        const value = job()
        if (what === 'update') kept.push(() => landed({ ok: true, value }))
        else landed({ ok: true, value })
      },
    })
    const log = []
    h.start(
      's',
      define({
        data: { key: 1 },
        holds: {
          a: {
            ...follows,
            acquire: () => 1,
            update: nothing,
            release: () => (log.push('release'), new Promise(nothing)),
          },
        },
        on: SET,
      }),
    )
    await turn()
    void h.send('s', { type: 'SET', key: 2 })
    void h.send('s', { type: 'SET', key: 3 })
    clock.advance(10_000)
    await turn()
    assert.deepEqual([kept.length, defects], [2, []], 'the first is taken as it ended, and the next is under way')
    kept[1]()
    const stopped = track(h.stop('s'))
    clock.advance(9_999)
    await turn()
    assert.deepEqual([stopped.now, log], ['waits', ['release']])
    clock.advance(1)
    await turn()
    assert.equal(stopped.now.length, 1)
  })

  // holds: held.teardown-budget
  test(`${name}: a stop shortens what has longer though something told to end after that has less`, async (t) => {
    const { h, clock } = make(kernel, t)
    const stuck = define({ holds: { a: { acquire: () => 1, release: () => new Promise(nothing) } } })
    h.start('long', stuck)
    h.start('short', stuck)
    await turn()
    const long = track(h.stop('long'))
    void h.stop('short', { withinMs: 100 })
    const all = track(h.stop(undefined, { withinMs: 500 }))
    clock.advance(499)
    await turn()
    assert.deepEqual([long.now, all.now], ['waits', 'waits'])
    clock.advance(1)
    await turn()
    assert.deepEqual([long.now.length, all.now.length], [1, 2])
  })

  // holds: held.teardown-budget
  test(`${name}: a later stop with less time has a borrower reported by then, and not once more after`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    h.start(
      's',
      define({ holds: { a: { acquire: () => 1, release: nothing } }, run: { work: borrower('a').work } }),
      undefined,
      'one',
    )
    await turn()
    void h.drain('one')
    clock.advance(100)
    const stopped = track(h.stop('s', { withinMs: 200 }))
    clock.advance(199)
    await turn()
    assert.deepEqual([stopped.now, defects], ['waits', []])
    clock.advance(1)
    await turn()
    const overdue = () => defects.filter((said) => said.includes('after it was to be given back'))
    assert.match(overdue().join('; '), /^s: hold a .* has 1 still borrowing it, 300 ms after it was to be given back$/)
    assert.equal(stopped.now.length, 2)
    clock.advance(10_000)
    await turn()
    assert.equal(overdue().length, 1)
    assert.equal(clock.pending(), 0)
  })

  // holds: held.teardown-budget
  test(`${name}: a release called past its own deadline has a turn though the timer of that deadline fires in the same one`, async (t) => {
    let at = 0
    const timers = new Set()
    const clock = {
      now: () => 0,
      elapsed: () => at,
      after: (ms, run) => {
        const timer = { due: at + ms, run, look: ms === 0 }
        timers.add(timer)
        return () => void timers.delete(timer)
      },
    }
    /** All that is due fires in one turn, as after a machine has slept. What is to be looked at in a turn has its own. */
    const fire = (look) => {
      for (const timer of [...timers].sort((a, b) => a.due - b.due))
        if (timer.look === look && timer.due <= at && timers.delete(timer)) timer.run()
    }
    const { h, defects } = make(kernel, t, { clock })
    const b = borrower('a')
    const log = []
    h.start(
      's',
      define({
        data: { key: 1 },
        holds: {
          a: { ...follows, acquire: () => 1, release: nothing },
          b: { acquire: () => 1, release: async () => void log.push('release b') },
        },
        run: { work: b.work },
        on: SET,
      }),
    )
    await turn()
    // The first is replaced, so it had to end sooner than what the stop then has follow it
    void h.send('s', { type: 'SET', key: 2 })
    at = 100
    const stopped = track(h.stop('s'))
    await turn()
    at = 60_000
    fire(false)
    assert.deepEqual(log, ['release b'])
    await turn()
    fire(true)
    await turn()
    assert.equal(stopped.now.filter((line) => line.includes('hold b')).length, 0, stopped.now.join('; '))
    assert.equal(stopped.now.filter((line) => line.includes('hold a')).length, 1)
    assert.equal(defects.filter((said) => said.includes('hold b')).length, 0, defects.join('; '))
    assert.equal(timers.size, 0)
  })

  // holds: held.teardown-budget
  test(`${name}: a store that takes all the time leaves a release none, and does not have it called before`, async (t) => {
    const { store, publish } = delayed()
    const log = []
    const { h, clock, defects } = make(kernel, t, { store, sync: { softMs: 60_000, hardMs: 90_000 } })
    const hangs = deferred()
    h.start(
      's',
      define({
        holds: {
          a: { acquire: () => 1, release: () => (log.push('a'), hangs.promise) },
          b: { acquire: () => 1, release: () => void log.push('b') },
        },
      }),
    )
    publish()
    await turn()
    publish()
    await turn()
    const stopped = track(h.stop('s', { withinMs: 2_000 }))
    clock.advance(2_001)
    await turn()
    assert.deepEqual([log, defects, stopped.now], [[], [], 'waits'], 'nothing is given back before the step has left')
    publish()
    await turn()
    assert.deepEqual([log.length, defects], [2, []], 'then it is, at once')
    clock.advance(0)
    await turn()
    assert.deepEqual([defects, stopped.now], [[], 'waits'], 'what a stop says of it leaves as any step does')
    publish()
    assert.match(defects.join(), /^s: gave up on releasing hold a \(generation \d+\): it did not end within 2000 ms$/)
    await turn()
    assert.equal(stopped.now.length, 1)
  })

  // holds: held.abandonment-visible
  test(`${name}: what is given up on is said once even where the step that says so never leaves`, async (t) => {
    const { store, publish } = delayed()
    const { h, clock, defects } = make(kernel, t, { store, sync: { softMs: 60_000, hardMs: 90_000 } })
    h.start(
      's',
      define({
        holds: { a: { acquire: () => 1, release: () => new Promise(nothing) } },
        run: { work: () => new Promise(nothing) },
      }),
    )
    publish()
    await turn()
    publish()
    void h.stop('s', { withinMs: 5 })
    publish()
    clock.advance(5)
    await turn()
    assert.deepEqual(defects, [], 'the step that says so has not left')
    h.close('over')
    assert.equal(defects.length, 2)
    assert.match(
      defects.join('\n'),
      /gave up on its run[^]*gave up on releasing hold a|gave up on releasing hold a[^]*gave up on its run/,
    )
    await h.settled()
  })

  // holds: held.abandonment-visible
  test(`${name}: a cleanup that failed before its work was given up on is not said again as that ends, and nothing else is kept back`, async (t) => {
    for (const way of ['stop', 'close'])
      for (const scheduled of [false, true])
        for (const [when, own] of [
          ['before', false],
          ['before', true],
          ['after', true],
        ]) {
          const queue = []
          const calls = (_what, _id, job, landed) =>
            void Promise.resolve(job()).then(
              (value) => landed({ ok: true, value }),
              (error) => landed({ ok: false, error }),
            )
          const { h, clock, defects } = make(kernel, t, scheduled ? { calls } : {})
          const wait = deferred()
          const cleanup = () => {
            throw new Error('no cleanup')
          }
          h.start(
            's',
            state()({
              run: {
                work: async (_data, { defer, defect }) => {
                  if (when === 'before') defer(cleanup)
                  await wait.promise
                  if (when === 'after') defer(cleanup)
                  // Something else of its own, said in between
                  defect(new Error('no luck'))
                  if (own) throw new Error('no outcome')
                },
              },
            }),
          )
          await turn()
          if (way === 'stop') void h.stop('s')
          else h.close('over')
          await turn()
          clock.advance(10_000)
          await h.settled()
          wait.resolve()
          await turn()
          await turn()
          const said = (what) => defects.filter((message) => message.includes(what)).length
          assert.deepEqual(
            [said('did not end within'), said('no cleanup'), said('no luck'), said('no outcome'), defects.length],
            [1, 1, 1, own ? 1 : 0, own ? 4 : 3],
            `${way}, ${when}: ${defects.join('; ')}`,
          )
          assert.equal(queue.length, 0)
        }
  })

  // holds: held.abandonment-visible
  test(`${name}: a cleanup's failure is said once though reading it, or hearing of it, has the work say something else`, async (t) => {
    for (const calls of ['as it is read', 'as it is told']) {
      const clock = manualClock()
      const defects = []
      const wait = deferred()
      let more
      const again = () => {
        const say = more
        more = undefined
        say?.(new Error('no luck'))
      }
      const defect = ({ message }) => {
        defects.push(message.replace(/^.*?: /, ''))
        if (calls === 'as it is told') again()
      }
      const h = host({ kernel, clock, store: atOnce(), outside: { defect } })
      t.after(() => h.close('test ended'))
      const failure = new Error('no cleanup')
      const stack = () => (calls === 'as it is read' && again(), '')
      Object.defineProperty(failure, 'stack', { get: stack })
      const work = (_input, scope) => {
        more = scope.defect
        scope.defer(() => {
          throw failure
        })
        return wait.promise
      }
      h.start('s', state()({ run: { work } }))
      await turn()
      void h.stop()
      await turn()
      clock.advance(10_000)
      await h.settled()
      wait.resolve()
      await turn()
      assert.deepEqual(
        defects.filter((said) => said.includes('no cleanup')),
        ['no cleanup'],
        calls,
      )
      assert.equal(defects.filter((said) => said.includes('no luck')).length, 1)
      assert.equal(defects.length, 3)
    }
  })

  // holds: held.abandonment-visible
  test(`${name}: a cleanup that fails once its work was given up on is said though that work never ends`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const cleaning = deferred()
    const work = (_input, { defer }) => {
      defer(() => cleaning.promise)
      return new Promise(nothing)
    }
    h.start('s', state()({ run: { work } }))
    await turn()
    void h.stop()
    await turn()
    clock.advance(10_000)
    await h.settled()
    assert.equal(defects.length, 1, defects.join('; '))
    cleaning.reject(new Error('no cleanup'))
    await turn()
    assert.deepEqual(defects.slice(1), ['the work of s failed outside its outcome: no cleanup'])
  })

  // holds: held.abandonment-visible
  test(`${name}: what a scheduler says late is read without running any of it`, async (t) => {
    for (const key of ['ok', 'error', 'value']) {
      const ends = []
      const { h, clock, defects } = make(kernel, t, {
        calls: (_what, _id, job, landed) => {
          void job()
          ends.push(landed)
        },
      })
      h.start('s', define({ run: { work: () => 1 } }))
      await turn()
      void h.stop('s')
      clock.advance(10_000)
      await h.settled()
      const packet = Object.defineProperty({ ok: key === 'value', error: 'late' }, key, {
        get: () => assert.fail(`${key} is run`),
      })
      ends[0](packet)
      assert.equal(defects.length, 2, defects.join('; '))
      assert.match(defects[1], /was given up on, and failed later: /)
    }
  })

  // holds: held.abandonment-visible
  test(`${name}: what has settled is not given up on though reading how takes all the time there was`, async (t) => {
    for (const phase of ['acquire', 'update', 'release'])
      for (const way of ['stop', 'close'])
        for (const turns of [false, true]) {
          const clock = turns ? withTurns() : manualClock()
          const { h, defects } = make(kernel, t, { clock })
          const o = outside()
          const quick = ['acquire', 'release'].filter((one) => one !== phase)
          h.start(
            's',
            define({
              data: { key: 1 },
              holds: { a: { ...o.hold('a', { quick }), ...follows, update: () => o.work() } },
              on: SET,
            }),
          )
          await turn()
          if (phase === 'update') await h.send('s', { type: 'SET', key: 2 })
          const stopped = track(way === 'stop' ? h.stop('s') : (h.close('over'), h.settled()))
          await turn()
          let read = 0
          const error = Object.defineProperty(new Error(), 'message', {
            get: () => {
              if (read++ === 0) clock.advance(10_000)
              return 'it broke'
            },
          })
          await o.end(phase === 'update' ? 'work' : `${phase} a`, undefined, error)
          await turn()
          await turn()
          const what = `${phase}, ${way}: ${defects.join('; ')}`
          assert.ok(read > 0, what)
          assert.notEqual(stopped.now, 'waits', what)
          assert.equal(o.log.filter((one) => one === 'release a').length, phase === 'acquire' ? 0 : 1, what)
          assert.ok(!defects.some((message) => message.includes('gave up')), what)
          await h.settled()
          assert.equal(clock.pending(), 0)
        }
  })

  // holds: held.teardown-budget
  test(`${name}: a stop or a drain that no step took has its limit all the same as the system closes`, async (t) => {
    const whys = {
      'the store refused it': ({ store }, ask) => {
        store.step = () => ({ kind: 'aborted', why: 'disk full' })
        ask()
      },
      'the store threw in it': ({ store }, ask) => {
        store.step = () => {
          throw new Error('disk full')
        }
        ask()
      },
      'a close came first': ({ h }, ask) => {
        const off = h.subscribe(() => (off(), h.close('over'), ask()))
        h.start('other', define({}))
      },
      'a close that came first was queued': ({ h }, ask) => {
        const off = h.subscribe(() => (off(), ask(), h.close('over')))
        h.start('other', define({}))
      },
    }
    // Whose time is cut short: `s` and what it started are of `me`, and `sum` is another whose name begins the same
    const asks = {
      'all of it': [(h) => h.stop(undefined, { withinMs: 300 }), ['s', 's/kid', 'sum']],
      'one state': [(h) => h.stop('s', { withinMs: 300 }), ['s', 's/kid']],
      'an owner': [(h) => h.drain('me', { withinMs: 300 }), ['s', 's/kid']],
    }
    for (const [why, close] of Object.entries(whys)) {
      for (const [what, [ask, covered]] of Object.entries(asks)) {
        const store = atOnce()
        const { h, clock, defects } = make(kernel, t, { store })
        const holds = { a: { acquire: () => 1, release: () => new Promise(nothing) } }
        h.start('s', define({ holds, starts: { kid: { state: define({ holds }) } } }), undefined, 'me')
        h.start('sum', define({ holds }), undefined, 'you')
        await turn()
        assert.ok(h.read('s/kid'), 'it started one')
        let stopped = false
        close({ h, store }, () => {
          stopped = true
          void ask(h)
        })
        await turn()
        assert.ok(stopped && h.closed(), why)
        const settled = track(h.settled())
        const already = defects.length
        const gave = () =>
          defects
            .slice(already)
            .map((said) => `${said.split(':')[0]} ${said.match(/\d+ ms/)[0]}`)
            .sort()
        clock.advance(300)
        await turn()
        assert.deepEqual(gave(), covered.map((ref) => `${ref} 300 ms`).sort(), `${what}, ${why}`)
        clock.advance(9_700)
        await turn()
        assert.equal(settled.now, undefined)
        assert.equal(gave().length, 3)
      }
    }
  })

  // holds: held.teardown-budget
  test(`${name}: one that no step took shortens what it would have waited for and nothing else`, async (t) => {
    const never = () => new Promise(nothing)
    const holds = { a: { acquire: () => 1, release: never } }
    const cases = {
      'what runs where another did': ['s', ['s'], (h) => (void h.stop('s'), h.start('s', define({ holds })))],
      'what ran where nothing does': ['s', ['s'], (h) => void h.stop('s')],
      'what another started, which is not its to stop': ['s/kid', [], nothing],
    }
    for (const [what, [ref, shortened, first]] of Object.entries(cases)) {
      const { h, clock, defects } = make(kernel, t)
      h.start('s', define({ holds, starts: { kid: { state: define({ run: { work: never } }) } } }))
      await turn()
      first(h)
      await turn()
      const off = h.subscribe(() => (off(), h.close('over'), void h.stop(ref, { withinMs: 300 })))
      h.start('other', define({}))
      await turn()
      const gave = () => defects.filter((said) => said.includes('gave up on')).map((said) => said.split(':')[0])
      clock.advance(300)
      await turn()
      const kid = what === 'what ran where nothing does' ? ['s/kid'] : []
      assert.deepEqual(gave().sort(), [...shortened, ...kid], what)
      clock.advance(9_700)
      await h.settled()
      assert.equal(new Set(defects).size, what === 'what runs where another did' ? 3 : 2, defects.join('; '))
    }
  })

  // holds: held.teardown-budget
  test(`${name}: what ends as a clock is read for its deadline has none, nor has what is wanted after it`, async (t) => {
    const refuses = () => {
      throw new Error('no')
    }
    const insides = {
      work: { run: { work: () => 1 } },
      acquire: { holds: { a: { acquire: refuses, release: nothing } } },
      update: { holds: { a: { ...follows, acquire: () => 1, release: nothing, update: nothing } } },
    }
    for (const [slow, inside] of Object.entries(insides)) {
      for (const asked of ['elapsed', 'after']) {
        for (const way of ['left', 'closed']) {
          const which = `${slow}, ${asked}, ${way}`
          const inner = manualClock()
          const queue = []
          const end = () => {
            for (const land of queue.splice(0)) land()
          }
          let armed = false
          const calling = (then, here) =>
            here
              ? (...given) => {
                  if (armed) {
                    armed = false
                    end()
                  }
                  return then(...given)
                }
              : then
          const clock = {
            now: inner.now,
            elapsed: calling(inner.now, asked === 'elapsed'),
            after: calling(inner.after, asked === 'after'),
          }
          // Each is begun at once, and what is slow is heard of as the clock is asked
          const calls = (what, _id, job, landed) => {
            let how
            try {
              how = { ok: true, value: job() }
            } catch (error) {
              how = { ok: false, error }
            }
            if (what === slow) queue.push(() => landed(how))
            else landed(how)
          }
          const { h, defects } = make(kernel, t, { clock, calls })
          const on = { ...SET, LEAVE: () => ({ at: 'gone' }) }
          h.start('s', define({ data: { key: 1 }, on, initial: 'there', states: { there: inside, gone: {} } }))
          await turn()
          if (slow === 'update') {
            void h.send('s', { type: 'SET', key: 2 })
            await turn()
          }
          armed = true
          if (way === 'closed') h.close('over')
          else void h.send('s', slow === 'update' ? { type: 'SET', key: 3 } : { type: 'LEAVE' })
          await turn()
          assert.equal(armed, false, which)
          assert.equal(inner.pending(), 0, which)
          const had = defects.length
          inner.advance(10_000)
          await turn()
          // The update that is wanted waits for its scheduler, however long that takes
          end()
          await h.settled()
          assert.deepEqual(defects.slice(had), [], which)
        }
      }
    }
  })

  // holds: held.teardown-budget
  test(`${name}: what ends as its timer is taken back for a sooner one has no deadline, and is not given up on`, async (t) => {
    const insides = {
      work: { run: { work: () => 1 } },
      acquire: { holds: { a: { acquire: () => 1, release: nothing } } },
      release: { holds: { a: { acquire: () => 1, release: nothing } } },
      update: { holds: { a: { ...follows, acquire: () => 1, release: nothing, update: nothing } } },
    }
    for (const [slow, inside] of Object.entries(insides)) {
      for (const withinMs of [0, 100]) {
        const which = `${slow}, ${withinMs}`
        const inner = manualClock()
        const queue = []
        const end = () => {
          for (const land of queue.splice(0)) land()
        }
        let armed = false
        const clock = {
          now: inner.now,
          after: (...given) => {
            const cancel = inner.after(...given)
            return () => {
              cancel()
              if (!armed) return
              armed = false
              end()
            }
          },
        }
        const calls = (what, _id, job, landed) => {
          const how = { ok: true, value: job() }
          if (what === slow) queue.push(() => landed(how))
          else landed(how)
        }
        const { h, defects } = make(kernel, t, { clock, calls })
        const on = { ...SET, LEAVE: () => ({ at: 'gone' }) }
        h.start('s', define({ data: { key: 1 }, on, initial: 'there', states: { there: inside, gone: {} } }))
        await turn()
        if (slow === 'update') void h.send('s', { type: 'SET', key: 2 })
        await turn()
        void h.send('s', { type: 'LEAVE' })
        await turn()
        assert.equal(inner.pending(), 1, `${which}: it has its time`)
        armed = true
        const stopped = track(h.stop('s', { withinMs }))
        assert.equal(armed, false, which)
        await turn()
        assert.equal(inner.pending(), 0, `${which}: and leaves no timer`)
        inner.advance(10_000)
        await h.settled()
        await turn()
        assert.deepEqual([stopped.now, defects, inner.pending()], [[], [], 0], which)
      }
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a release called as a timer is taken back, with no time left, has one timer and its turn`, async (t) => {
    for (const ends of [true, false]) {
      const inner = manualClock()
      const o = outside()
      let land
      let armed = false
      const clock = {
        now: inner.now,
        after: (...given) => {
          const cancel = inner.after(...given)
          return () => {
            cancel()
            if (!armed) return
            armed = false
            land({ ok: true })
          }
        },
      }
      const calls = (what, _id, job, landed) => {
        if (what === 'update') return void (job(), (land = landed))
        void Promise.resolve(job()).then((value) => landed({ ok: true, value }))
      }
      let broken = false
      const works = atOnce()
      const step = (run) => {
        if (broken) throw new Error('full')
        return works.step(run)
      }
      const store = { ...works, step }
      const { h, defects } = make(kernel, t, { clock, calls, store })
      const a = { ...o.hold('a', { quick: ends ? ['acquire', 'release'] : ['acquire'] }), ...follows, update: nothing }
      const on = { ...SET, LEAVE: () => ({ at: 'gone' }) }
      h.start('s', define({ data: { key: 1 }, on, initial: 'there', states: { there: { holds: { a } }, gone: {} } }))
      await turn()
      void h.send('s', { type: 'SET', key: 2 })
      await turn()
      void h.send('s', { type: 'LEAVE' })
      await turn()
      broken = armed = true
      void h.stop(undefined, { withinMs: 0 }).catch(nothing)
      await turn()
      assert.deepEqual([armed, o.log], [false, ['acquire a', 'release a']])
      assert.equal(inner.pending(), ends ? 0 : 1, `${ends}`)
      const before = defects.length
      inner.advance(0)
      await turn()
      assert.deepEqual([defects.length - before, inner.pending()], [ends ? 0 : 1, 0], defects.join('; '))
    }
  })

  // holds: held.teardown-budget
  test(`${name}: work that ends as a clock is asked whether its time has come does not begin, and harms nothing`, async (t) => {
    const inner = manualClock()
    const jobs = []
    let armed = false
    const elapsed = () => {
      if (armed) {
        armed = false
        jobs[0].landed({ ok: true, value: undefined })
      }
      return inner.now()
    }
    const calls = (_what, _id, job, landed) => void jobs.push({ job, landed })
    const { h, defects } = make(kernel, t, { clock: { ...inner, elapsed }, calls })
    const stage = { run: { work: () => assert.fail('it is begun') } }
    h.start('s', define({ on: { GO: () => ({ at: 'b' }) }, initial: 'a', states: { a: stage, b: {} } }))
    await turn()
    void h.send('s', { type: 'GO' })
    await turn()
    armed = true
    assert.doesNotThrow(jobs[0].job)
    assert.equal(armed, false)
    await h.settled()
    assert.deepEqual([defects, inner.pending()], [[], 0])
  })

  // holds: held.borrow-lifetime
  test(`${name}: a clock that calls in as it is asked for time finds all that the step took back taken back`, async (t) => {
    for (const asked of ['now', 'elapsed', 'after']) {
      const inner = manualClock()
      let armed = false
      const seen = []
      let scope
      let reports
      const { h } = make(kernel, t, { clock: undefined })
      h.close('not used')
      const calling = (what, give) =>
        what !== asked
          ? give
          : (...given) => {
              if (armed && h2.read('s') === undefined) {
                armed = false
                reports.report({ type: 'LATE' })
                seen.push(scope.use('b', (held) => held).catch((error) => error.code))
              }
              return give(...given)
            }
      const clock = {
        now: calling('now', () => inner.now()),
        ...(asked !== 'now' && { elapsed: calling('elapsed', () => inner.now()) }),
        after: calling('after', (ms, run) => inner.after(ms, run)),
      }
      const { h: h2, defects } = make(kernel, t, { clock })
      h2.start(
        's',
        define({
          holds: {
            a: { acquire: () => 1, release: nothing },
            b: { acquire: (_input, given) => ((reports = given), 2), release: nothing },
          },
          run: { work: (_input, given) => ((scope = given), new Promise(nothing)) },
          on: { LATE: () => assert.fail('it is heard of no more') },
        }),
      )
      await turn()
      armed = true
      void h2.stop('s')
      await turn()
      assert.equal(armed, false, asked)
      assert.deepEqual(await Promise.all(seen), ['WORK_DROPPED'], asked)
      assert.deepEqual(defects, [])
    }
  })

  // holds: held.teardown-budget
  test(`${name}: what ends or is skipped as its step is taken leaves no timer`, async (t) => {
    const queue = []
    const { h, clock } = make(kernel, t, { calls: (...given) => queue.push(given) })
    const end = () => {
      for (const [, , job, landed] of queue.splice(0)) landed({ ok: true, value: job() })
    }
    h.start(
      's',
      define({
        data: { key: 1 },
        holds: { a: { ...follows, acquire: () => 1, release: nothing, update: () => assert.fail('it is begun') } },
        on: SET,
      }),
    )
    end()
    await turn()
    // An update is superseded before its scheduler began it, and the next is left so
    for (const key of [2, 3]) {
      void h.send('s', { type: 'SET', key })
      await turn()
      assert.equal(clock.pending(), 0, `${key}`)
    }
    void h.stop('s')
    await turn()
    end()
    await turn()
    end()
    await h.settled()
    assert.equal(clock.pending(), 0)
    // One left before its acquire was begun was never held
    h.start('t', define({ holds: { a: { acquire: () => assert.fail('it is begun'), release: nothing } } }))
    await turn()
    void h.stop('t')
    await turn()
    assert.equal(clock.pending(), 0)
  })

  // holds: held.teardown-budget
  test(`${name}: a close gives what was started after a stop of everything all of its time`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const hold = (ref) => define({ holds: { a: { acquire: () => ref, release: () => new Promise(nothing) } } })
    h.start('s', hold('s'))
    await turn()
    void h.stop(undefined, { withinMs: 300 })
    h.start('t', hold('t'))
    await turn()
    h.close('over')
    const settled = track(h.settled())
    clock.advance(300)
    await turn()
    assert.deepEqual([defects.length, settled.now], [1, 'waits'], defects.join('; '))
    assert.match(defects[0], /^s: .* within 300 ms$/)
    clock.advance(9_700)
    await turn()
    assert.deepEqual([defects.length, settled.now], [2, undefined])
    assert.match(defects[1], /^t: .* within 10000 ms$/)
  })

  // holds: held.teardown-budget
  test(`${name}: a close keeps every deadline that was sooner, of a stop that has not left too`, async (t) => {
    for (const published of [true, false]) {
      for (const stop of [(h) => h.stop(undefined, { withinMs: 300 }), (h) => h.stop('s', { withinMs: 300 })]) {
        const { store, publish } = delayed()
        const { h, clock, defects } = make(kernel, t, { store, sync: { softMs: 60_000, hardMs: 90_000 } })
        h.start('s', define({ holds: { a: { acquire: () => 1, release: () => new Promise(nothing) } } }))
        publish()
        await turn()
        publish()
        await turn()
        void stop(h)
        if (published) publish()
        clock.advance(200)
        h.close('over')
        const settled = track(h.settled())
        clock.advance(99)
        await turn()
        assert.equal(settled.now, 'waits')
        clock.advance(1)
        await turn()
        assert.equal(settled.now, undefined)
        assert.equal(defects.length, 1)
      }
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a deadline is kept on the clock that runs evenly, whatever is done to the time of day`, async (t) => {
    const even = manualClock()
    let shift = 0
    const clock = { now: () => even.now() + shift, elapsed: even.now, after: even.after }
    const o = outside()
    const { h, defects } = make(kernel, t, { clock })
    h.start('s', define({ holds: { a: o.hold('a', { quick: ['acquire'] }) } }))
    await turn()
    const stopped = track(h.stop('s'))
    shift = 1e9
    void h.stop('s')
    even.advance(5_000)
    shift = -1e9
    void h.stop()
    even.advance(4_999)
    await turn()
    assert.equal(stopped.now, 'waits')
    even.advance(1)
    await turn()
    assert.equal(stopped.now.length, 1)
    assert.equal(defects.length, 1)
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: a borrow that outlives its work is reported and holds nobody up, and the instance is as it was`, async (t) => {
    const o = outside()
    const { h, clock, defects } = make(kernel, t)
    const wait = deferred()
    const others = borrower('a')
    h.start(
      's',
      define({
        data: {},
        holds: { a: o.hold('a', { quick: ['acquire', 'release'] }) },
        initial: 'x',
        run: { work: (_input, { use }) => new Promise((resolve) => void use('a', () => (resolve(), wait.promise))) },
        states: { x: { run: { work: others.work } } },
      }),
    )
    const settled = track(h.settled())
    await turn()
    clock.advance(10_000)
    await turn()
    assert.match(
      defects.join(),
      /^s: gave up on a borrow of hold a \(generation \d+\) by work \d+ of s: it did not end within 10000 ms$/,
    )
    assert.equal(others.uses[0].signal.aborted, false, 'whoever else borrows it goes on')
    assert.equal(settled.now, 'waits', 'for that one')
    const stopped = track(h.stop('s'))
    others.uses[0].ended.resolve()
    await turn()
    assert.deepEqual(o.log, ['acquire a'], 'it is in use still, so it is not given back')
    wait.resolve()
    await turn()
    assert.deepEqual(o.log, ['acquire a', 'release a'])
    clock.advance(10_000)
    await turn()
    assert.deepEqual(stopped.now.length, 1, 'only the work that never ends')
  })

  // holds: held.teardown-budget
  // holds: held.confirmed-handoff
  test(`${name}: an update that was superseded and never ends retires its instance, and nothing takes its place`, async (t) => {
    const o = outside()
    const { h, clock, defects } = make(kernel, t)
    const b = borrower('a')
    let retired = false
    const failures = []
    h.start(
      's',
      define({
        data: { key: 1 },
        holds: {
          a: {
            ...follows,
            acquire: (_key, { retiring }) => (retiring.addEventListener('abort', () => (retired = true)), 'a'),
            update: o.work,
            release: (held) => void o.log.push(`release ${held}`),
            failed: (failure) => void failures.push(failure.message),
          },
        },
        run: { work: b.work },
        on: SET,
      }),
    )
    await turn()
    void h.send('s', { type: 'SET', key: 2 })
    // One it wants is waited for as long as it takes
    clock.advance(100_000)
    void h.send('s', { type: 'SET', key: 3 })
    clock.advance(9_999)
    await turn()
    assert.deepEqual([retired, defects], [false, []])
    clock.advance(1)
    await turn()
    assert.equal(retired, true)
    assert.equal(b.uses[0].signal.aborted, true)
    assert.match(
      defects.join(),
      /^s: gave up on updating hold a \(generation \d+\): it did not end within 10000 ms, and has 1 still borrowing it$/,
    )
    assert.deepEqual(failures, ['it did not end within 10000 ms, and has 1 still borrowing it'])
    void h.send('s', { type: 'SET', key: 4 })
    await o.end('work')
    assert.deepEqual(o.log, ['work'], 'a borrower has it still')
    b.uses[0].ended.resolve()
    await turn()
    assert.deepEqual(o.log, ['work', 'release a'])
    assert.notEqual(h.read('s'), undefined, 'its state runs on without one')
  })

  // holds: held.teardown-budget
  test(`${name}: a stop of all with a limit cuts short what one without left hanging`, async (t) => {
    const o = outside()
    const { h, clock, defects } = make(kernel, t)
    h.start('s', define({ holds: { a: o.hold('a', { quick: ['acquire'] }) } }))
    await turn()
    const first = track(h.stop())
    clock.advance(1_000)
    const second = track(h.stop(undefined, { withinMs: 4_000 }))
    clock.advance(3_999)
    await turn()
    assert.deepEqual([first.now, second.now], ['waits', 'waits'])
    clock.advance(1)
    await turn()
    assert.deepEqual(first.now, second.now)
    assert.equal(first.now.length, 1)
    assert.equal(defects.length, 1)
    assert.deepEqual(await h.stop(), [], 'and one after that has nothing to wait for')
  })

  // holds: held.abandonment-visible
  test(`${name}: only a host says that it gave up`, async (t) => {
    const { h, defects } = make(kernel, t)
    h.start('s', define({ holds: { a: { acquire: () => new Promise(nothing), release: nothing } } }))
    void h.stop('s')
    h.input({ kind: 'abandoned', id: 1, why: 'said so' })
    await turn()
    assert.deepEqual(defects, ['only the host can give up on 1'])
  })

  // holds: held.teardown-budget
  test(`${name}: a stop can be over before a cleanup that returned nothing to wait for has been heard of`, async (t) => {
    const { h, clock } = make(kernel, t)
    const log = []
    h.start('s', define({ holds: { a: { acquire: () => 1, release: () => void log.push('released') } } }))
    await turn()
    await h.stop('s').then(() => log.push('stopped'))
    assert.deepEqual(log, ['released', 'stopped'])
    assert.equal(clock.pending(), 0)
  })

  // holds: held.teardown-budget
  test(`${name}: a clock is asked for no less than nothing and no more than the limit, wherever it jumps`, async (t) => {
    for (const jump of [1e6, -1e6]) {
      let at = 1e7
      const asked = []
      const runs = []
      const { store, publish } = delayed()
      const clock = {
        now: () => 0,
        elapsed: () => at,
        after: (ms, run, purpose) => (purpose === 'teardown' && (asked.push(ms), runs.push(run)), nothing),
      }
      const { h, defects } = make(kernel, t, { clock, store, sync: { softMs: 60_000, hardMs: 90_000 } })
      h.start('s', define({ holds: { a: { acquire: () => 1, release: () => new Promise(nothing) } } }))
      publish()
      await turn()
      publish()
      void h.stop('s', { withinMs: 500 })
      at += jump
      publish()
      await turn()
      // With no time left when it is called, the release is looked at apart from its deadline
      assert.deepEqual(asked, jump > 0 ? [0, 0] : [500])
      // One that runs what was taken back, and what it is given twice, has each run once
      for (const run of [...runs, ...runs]) run()
      publish()
      publish()
      await turn()
      assert.equal(defects.length, 1, defects.join('; '))
    }
  })

  // holds: held.teardown-budget
  test(`${name}: what ended in its time has all of the next one it is given`, async (t) => {
    const o = outside()
    const { h, clock, defects } = make(kernel, t)
    h.start(
      's',
      define({
        data: { key: 1 },
        holds: { a: { ...o.hold('a', { quick: ['acquire'] }), ...follows, update: o.work } },
        on: SET,
      }),
    )
    await turn()
    void h.send('s', { type: 'SET', key: 2 })
    void h.send('s', { type: 'SET', key: 3 })
    clock.advance(5_000)
    await o.end('work')
    assert.equal(clock.pending(), 0, 'the update that was superseded is over')
    await o.end('work')
    clock.advance(4_000)
    const stopped = track(h.stop('s'))
    clock.advance(9_999)
    await turn()
    assert.deepEqual([stopped.now, defects], ['waits', []])
    clock.advance(1)
    await turn()
    assert.equal(stopped.now.length, 1)
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: a release that a step held by the store asks for too late has no time, and is looked at once`, async (t) => {
    for (const how of ['ends', 'hangs', 'in use']) {
      const { store, publish } = delayed()
      const o = outside()
      const b = borrower('a')
      const { h, clock, defects } = make(kernel, t, { store, sync: { softMs: 60_000, hardMs: 90_000 } })
      const step = async () => (publish(), await turn())
      h.start(
        's',
        define({
          data: { key: 1 },
          holds: {
            a: {
              ...o.hold('a', { quick: how === 'hangs' ? ['acquire'] : ['acquire', 'release'] }),
              ...follows,
              update: o.work,
            },
          },
          ...(how === 'in use' && { run: { work: b.work } }),
          on: SET,
        }),
      )
      for (let i = 0; i < 3; i++) await step()
      void h.send('s', { type: 'SET', key: 2 })
      await step()
      const stopped = track(h.stop('s', { withinMs: 1_000 }))
      await step()
      assert.deepEqual(o.log, ['acquire a', 'work'])
      // Its update ends in time, and the step that then has it released is durable only after that
      await o.end('work')
      clock.advance(1_000)
      await turn()
      const before = defects.length
      assert.equal(before, how === 'in use' ? 1 : 0, 'a borrower is reported, and no release that nobody asked for yet')
      await step()
      assert.equal(o.log.length, how === 'in use' ? 2 : 3, 'then it is called at once')
      clock.advance(0)
      for (let i = 0; i < 4; i++) await step()
      assert.equal(stopped.now.length, how === 'ends' ? 0 : how === 'hangs' ? 1 : 2, `${how}: ${defects.join('; ')}`)
      if (how === 'hangs') assert.match(defects[0], /gave up on releasing hold a .* within 1000 ms$/)
      if (how === 'in use') assert.match(defects.join('\n'), /gave up on releasing hold a .* has 1 still borrowing it/)
      if (how === 'in use') {
        b.uses[0].ended.resolve()
        await turn()
        assert.equal(o.log.at(-1), 'release a')
      }
      assert.equal(clock.pending(), 0)
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a borrower that returns before it is reported is not, and leaves no timer`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const o = outside()
    const b = borrower('a')
    h.start('s', define({ holds: { a: o.hold('a', { quick: ['acquire', 'release'] }) }, answers: { USE: b } }))
    void h.ask('s', 'USE').outcome
    await turn()
    const hangs = o.hold('b', { quick: ['acquire'] })
    h.start('t', define({ holds: { b: hangs } }))
    await turn()
    void h.stop()
    assert.equal(clock.pending(), 2, 'one for its borrower and one for them all')
    clock.advance(500)
    b.uses[0].ended.resolve()
    await turn()
    assert.equal(clock.pending(), 1)
    assert.equal(o.log.includes('release a'), true)
    clock.advance(600)
    assert.deepEqual(defects, [])
  })

  // holds: held.abandonment-visible
  test(`${name}: a handle whose update could not be read is given back by nobody, though its borrower returns past the limit`, async (t) => {
    for (const borrowed of [false, true]) {
      const { h, clock, defects } = make(kernel, t)
      const log = []
      const b = borrower('a')
      h.start(
        's',
        define({
          data: { key: 1 },
          holds: {
            a: {
              ...follows,
              acquire: () => 'a',
              release: (held) => void log.push(held),
              update: () =>
                // oxlint-disable-next-line unicorn/no-thenable -- one whose end nobody can read
                Object.defineProperty({}, 'then', {
                  get: () => {
                    throw new Error('unreadable')
                  },
                }),
            },
          },
          ...(borrowed && { run: b }),
          on: SET,
        }),
      )
      await enough()
      void h.send('s', { type: 'SET', key: 2 }).catch(nothing)
      await enough()
      const stopped = track(h.stop('s'))
      await enough()
      if (borrowed) {
        assert.equal(stopped.now, 'waits', 'its borrower may use it still')
        clock.advance(10_000)
        await enough()
        assert.equal(defects.length, 4, defects.join('; '))
        b.uses[0].ended.resolve()
        await enough()
      }
      assert.match(stopped.now[0], /^s's hold a \(generation \d+\), not confirmed given back$/)
      assert.deepEqual([log, defects.length], [[], borrowed ? 4 : 1], 'and nothing more is said of it')
      assert.deepEqual([clock.pending(), h.idle(), h.faults], [0, true, []], 'nothing is timed')
    }
  })

  // holds: held.teardown-budget
  test(`${name}: an acquire that is wanted still has no deadline, though what it is to be acquired with has changed`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const o = outside()
    const update = (_held, key) => void o.log.push(`update to ${key}`)
    h.start('s', define({ data: { key: 1 }, holds: { a: { ...o.hold('a'), ...follows, update } }, on: SET }))
    await enough()
    void h.send('s', { type: 'SET', key: 2 })
    await enough()
    assert.equal(clock.pending(), 0, 'nothing was told to end')
    clock.advance(20_000)
    await o.end('acquire a')
    await enough()
    assert.deepEqual([o.log, defects], [['acquire a', 'update to 2'], []])
  })

  // holds: held.teardown-budget
  test(`${name}: a timer that fires before the clock has come that far has its time come all the same`, async (t) => {
    const clock = withTurns()
    let behind = 0
    const { h } = make(kernel, t, { clock: { ...clock, elapsed: () => clock.now() - behind } })
    const release = async () => {}
    const b = borrower('a')
    h.start('s', define({ holds: { a: { acquire: nothing, release }, b: { acquire: nothing, release } }, run: b }))
    await enough()
    const stopped = track(h.stop('s'))
    await enough()
    behind = 0.4
    clock.advance(10_000)
    await enough()
    // What waited behind the one in use was never called by then, so it has the turn it is called in and no more
    assert.notEqual(stopped.now, 'waits')
    assert.match(stopped.now.join('; '), /^s's run \(work \d+\), still running; s's hold a [^;]*$/)
  })

  // holds: held.teardown-budget
  test(`${name}: what one exit gives back runs out of time in its order, whatever order it was given that in`, async (t) => {
    const clock = withTurns()
    const { h, defects } = make(kernel, t, { clock })
    const o = outside()
    const b = borrower('b')
    // The second comes to be held before the first, so the exit gives it back first and the other waits for it
    const a = o.hold('a', { release: async () => void o.log.push('release a') })
    h.start(
      's',
      define({ holds: { a, b: { acquire: () => 'b', release: () => void o.log.push('release b') } }, run: b }),
    )
    await enough()
    await o.end('acquire a')
    await enough()
    const stops = [track(h.stop('s')), track(h.stop(undefined, { withinMs: 100 }))]
    await enough()
    clock.advance(100)
    await enough()
    for (const { now } of stops) assert.match(now.join('; '), /^s's run [^;]*, still running; s's hold b [^;]*$/)
    assert.deepEqual(o.log, ['acquire a', 'release a'], 'what waited behind it was called, and had its turn')
    assert.equal(defects.filter((one) => one.includes('hold a')).length, 0, defects.join('; '))
  })

  // holds: held.teardown-budget
  test(`${name}: of two borrowers the one that is there after their grace is reported, though the other returned`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const b = borrower('a')
    h.start('s', define({ holds: { a: { acquire: nothing, release: nothing } }, answers: { USE: b } }))
    for (let i = 0; i < 2; i++) void h.ask('s', 'USE').outcome
    await enough()
    void h.stop()
    await enough()
    b.uses[0].ended.resolve()
    await enough()
    clock.advance(999)
    assert.deepEqual(defects, [])
    clock.advance(1)
    assert.match(
      defects.join('; '),
      /^s: hold a [^;]* has 1 still borrowing it, 1000 ms after it was to be given back$/,
    )
  })

  // holds: held.abandonment-visible
  test(`${name}: what was given up on and ends well after all is not said again`, async (t) => {
    const given = make(kernel, t)
    const end = deferred()
    given.h.start('s', define({ run: { work: () => end.promise } }))
    await enough()
    const stopped = track(given.h.stop('s'))
    given.clock.advance(10_000)
    await enough()
    assert.match(stopped.now.join('; '), /^s's run [^;]*, still running$/)
    assert.equal(given.defects.length, 1)
    end.resolve('fine')
    await enough()
    assert.equal(given.defects.length, 1, given.defects.join('; '))

    // Nor a borrow that outlived its work, once what it borrows has been given back for it
    const { h, clock, defects } = make(kernel, t)
    const log = []
    const back = deferred()
    const work = async (_input, { use }) => {
      void use('a', () => back.promise).catch(nothing)
      await turn()
    }
    h.start('s', define({ holds: { a: { acquire: nothing, release: () => void log.push('release') } }, run: { work } }))
    await enough()
    void h.stop('s')
    clock.advance(10_000)
    await enough()
    const before = defects.length
    assert.deepEqual([log, before > 0], [[], true])
    back.resolve('fine')
    await enough()
    assert.deepEqual([log, defects.length], [['release'], before], defects.join('; '))
  })

  // holds: held.teardown-budget
  test(`${name}: a borrow that goes with its hold leaves no timer of its own, where that had longer`, async (t) => {
    const { h, clock } = make(kernel, t)
    const work = async (_input, { use }) => {
      void use('a', () => new Promise(nothing)).catch(nothing)
      await turn()
    }
    h.start('s', define({ holds: { a: { acquire: nothing, release: nothing } }, run: { work } }))
    await enough()
    const stops = [track(h.stop('s'))]
    await enough()
    stops.push(track(h.stop(undefined, { withinMs: 100 })))
    await enough()
    clock.advance(100)
    await enough()
    for (const { now } of stops) assert.match(now.join('; '), /^s's hold a [^;]*, not confirmed given back$/)
    assert.deepEqual([clock.pending(), h.idle()], [0, true])
  })

  // holds: held.teardown-budget
  test(`${name}: a clock that cannot say the time costs a deadline, and nothing that was to be given back`, async (t) => {
    for (const way of ['stop', 'drain', 'move'])
      for (const releases of [true, false]) {
        const at = `${way}, a release that ${releases ? 'ends' : 'hangs'}`
        const clock = manualClock()
        let broken = false
        const elapsed = () => {
          if (broken) throw new Error('no time')
          return clock.now()
        }
        const { h, defects } = make(kernel, t, { clock: { ...clock, elapsed } })
        const log = []
        const release = () => (log.push('release'), releases ? undefined : new Promise(nothing))
        const inner = { holds: { a: { acquire: nothing, release } }, run: { work: () => new Promise(nothing) } }
        const states = { in: { ...inner, on: { GO: () => ({ at: 'out' }) } }, out: {} }
        h.start('s', define({ initial: 'in', states }), undefined, 'pack')
        await enough()
        broken = true
        const done = track(
          way === 'stop' ? h.stop('s') : way === 'drain' ? h.drain('pack') : h.send('s', { type: 'GO' }),
        )
        await enough()
        assert.deepEqual(log, ['release'], `${at}: it is called`)
        assert.ok(h.faults.length > 0 && h.faults.every(({ message }) => message === 'no time'), at)
        broken = false
        clock.advance(20_000)
        await enough()
        assert.deepEqual([defects, clock.pending()], [[], 0], `${at}: it has no deadline`)
        if (way === 'move') assert.equal(done.now, undefined, `${at}: and the move was taken`)
        else assert.equal(done.now, 'waits', `${at}: and what asked for it waits`)
        // One that has a limit once the clock can say the time again gives it to what had none
        const stopped = track(h.stop(undefined, { withinMs: 50 }))
        await enough()
        clock.advance(50)
        await enough()
        const kept = releases ? '' : "; s:in's hold a [^;]*, not confirmed given back"
        assert.match(stopped.now.join('; '), new RegExp(`^s:in's run [^;]*, still running${kept}$`), at)
      }
  })

  // holds: gate.sync-bounds
  test(`${name}: a clock that fails as a store is waited for costs a bound, and a stop ends once the store has confirmed`, async (t) => {
    // One that throws as a timer is set may have set it all the same, or have called already
    for (const what of ['it is read', 'a timer is set', 'a timer was set', 'a timer has called'])
      for (const when of ['as a sync is under way', 'as a stop asks for one', 'as the store confirms', 'no stop']) {
        const at = `${what}, ${when}`
        const clock = manualClock()
        const release = deferred()
        let broken = false
        const fails = () => {
          if (broken) throw new Error('no time')
        }
        const store = delayed()
        const log = []
        const { h, defects } = make(kernel, t, {
          store: store.store,
          clock: {
            ...clock,
            elapsed: () => (what === 'it is read' && fails(), clock.now()),
            after: (ms, run, purpose) => {
              if (what === 'a timer is set' && purpose === 'sync') fails()
              const cancel = clock.after(ms, run)
              if (what === 'a timer was set' && purpose === 'sync') fails()
              if (what === 'a timer has called' && purpose === 'sync' && broken) fails(run())
              return cancel
            },
          },
        })
        const confirmed = async () => {
          for (let i = 0; i < 4; i++) {
            store.publish()
            await turn()
          }
        }
        h.start(
          's',
          define({
            holds: { a: { acquire: nothing, release: () => (log.push('release'), release.promise) } },
            on: { GO: nothing },
            answers: { DO: { work: () => 1 } },
          }),
        )
        await confirmed()
        broken = when === 'no stop'
        if (when === 'as a sync is under way' || when === 'no stop') void h.send('s', { type: 'GO' })
        broken = when !== 'as the store confirms'
        let stopped
        if (when !== 'no stop') stopped = track(h.stop())
        // Some of its time is spent, and what is left is not lost with the clock
        clock.advance(10)
        broken = true
        store.publish()
        await turn()
        broken = false
        await confirmed()
        // Past every bound on the store, and within the deadline of what is let go
        for (let i = 0; i < 9; i++) {
          clock.advance(1_000)
          await turn()
        }
        assert.deepEqual([stopped?.now, h.closed()], [stopped && 'waits', false], at)
        assert.deepEqual([log, defects], [stopped ? ['release'] : [], []], at)
        if (!stopped) {
          clock.advance(60_000)
          void h.send('s', { type: 'GO' })
          await confirmed()
          const asked = track(h.ask('s', 'DO', {}).outcome)
          await confirmed()
          assert.deepEqual(asked.now, { ok: true, value: 1 }, `${at}: it takes what it is asked`)
          stopped = track(h.stop())
          await confirmed()
        }
        release.resolve()
        await turn()
        // That it is over is waited for too, with what is left of the time for the store
        clock.advance(1)
        await turn()
        assert.deepEqual([stopped.now, h.closed()], ['waits', false], at)
        await confirmed()
        assert.deepEqual([stopped.now, log, defects], [[], ['release'], []], at)
        // Nothing reads the clock where no stop waits, and a wait that has its timer sets no other
        const asked = what === 'it is read' ? when !== 'no stop' : ['as a stop asks for one', 'no stop'].includes(when)
        assert.deepEqual([...new Set(h.faults.map(({ message }) => message))], asked ? ['no time'] : [], at)
      }
  })

  // holds: gate.sync-bounds
  test(`${name}: a clock that gives no way to take a timer back still bounds the wait for a store`, async (t) => {
    const clock = manualClock()
    const store = delayed()
    const after = (ms, run) => void clock.after(ms, run)
    const { h, defects } = make(kernel, t, { store: store.store, clock: { ...clock, after } })
    h.start('s', define({ on: { GO: nothing } }))
    await turn()
    for (const [ms, closed] of [
      [999, false],
      [1, false],
      [28_999, false],
      [1, true],
    ]) {
      clock.advance(ms)
      await turn()
      assert.equal(h.closed(), closed)
    }
    assert.deepEqual(
      defects.map((message) => message.split(' exceeded')[0]),
      ['sync soft time bound (1000 ms)', 'sync hard time bound (30000 ms)'],
    )
  })

  // holds: gate.sync-bounds
  test(`${name}: a clock that cannot set the second bound on a store costs that one, after the first has been told`, async (t) => {
    for (const sets of [false, true]) {
      const clock = manualClock()
      let broken = false
      const store = delayed()
      const after = (ms, run, purpose) => {
        if (!broken || sets) clock.after(ms, run)
        if (broken && purpose === 'sync') throw new Error('no time')
        return nothing
      }
      const { h, defects } = make(kernel, t, { store: store.store, clock: { ...clock, after } })
      h.start('s', define({ on: { GO: nothing } }))
      store.publish()
      await turn()
      void h.send('s', { type: 'GO' }).catch(nothing)
      await turn()
      broken = true
      clock.advance(1_000)
      broken = false
      await turn()
      clock.advance(60_000)
      await turn()
      assert.equal(h.closed(), false)
      assert.deepEqual(
        defects.map((message) => message.split(' exceeded')[0]),
        ['sync soft time bound (1000 ms)'],
      )
      assert.deepEqual(
        h.faults.map(({ message }) => message),
        ['no time'],
      )
      store.publish()
      await turn()
      const stopped = track(h.stop())
      for (let i = 0; i < 4; i++) {
        store.publish()
        await turn()
      }
      assert.deepEqual(stopped.now, [])
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a clock that fails some of the times it is read never has a deadline come sooner`, async (t) => {
    // Each of these is read as the stop is asked for, as its timer is set and as the release is called
    for (let good = 0; good < 8; good++) {
      const clock = withTurns()
      let reads = Infinity
      const elapsed = () => {
        if (reads === 0) throw new Error('no time')
        reads--
        return clock.now()
      }
      const { h, defects } = make(kernel, t, { clock: { ...clock, elapsed } })
      const o = outside()
      const b = borrower('b')
      const holds = { b: { acquire: nothing, release: nothing }, a: o.hold('a', { quick: ['acquire'] }) }
      h.start('s', define({ holds, run: b }))
      await enough()
      reads = good
      const stopped = track(h.stop('s'))
      await enough()
      const at = `after ${good} reads: ${defects.join('; ')}`
      assert.deepEqual([stopped.now, defects, o.log], ['waits', [], ['acquire a']], at)
      // It is called once what is before it on its exit has gone, which is past the grace where there is one
      clock.advance(9_000)
      b.uses[0].ended.resolve()
      await enough()
      assert.equal(o.log.at(-1), 'release a', at)
      assert.equal(stopped.now, 'waits', at)
      // The third is of when its instance retires, and without that nobody can say how long a borrower has had
      const reported = /^s: hold b [^;]* has 1 still borrowing it, 1000 ms after it was to be given back$/
      assert.match(defects.join('; '), good < 3 ? /^$/ : reported, at)
      reads = Infinity
      await o.end('release a')
      await enough()
      h.close('over')
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a borrower has its grace said in whole by a clock that can no longer say how long it was`, async (t) => {
    const clock = manualClock()
    let broken = false
    const elapsed = () => {
      if (broken) throw new Error('no time')
      return clock.now()
    }
    const { h, defects } = make(kernel, t, { clock: { ...clock, elapsed } })
    h.start('s', define({ holds: { a: { acquire: nothing, release: nothing } }, run: borrower('a') }))
    await enough()
    void h.stop('s')
    await enough()
    broken = true
    clock.advance(1_000)
    await enough()
    assert.match(
      defects.join('; '),
      /^s: hold a [^;]* has 1 still borrowing it, 1000 ms after it was to be given back$/,
    )
  })

  // holds: held.teardown-budget
  test(`${name}: work is given less time by a stop of its own state and by no other`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    for (const ref of ['s', 't']) h.start(ref, define({ run: { work: () => new Promise(nothing) } }), undefined, 'both')
    const both = track(h.drain('both'))
    const one = track(h.stop('s', { withinMs: 100 }))
    clock.advance(100)
    await turn()
    assert.deepEqual([one.now.length, both.now], [1, 'waits'])
    assert.match(defects.join(), /^s: gave up on its run \(work \d+\) of owner both/)
    clock.advance(9_899)
    await turn()
    assert.equal(both.now, 'waits')
    clock.advance(1)
    await turn()
    assert.equal(both.now.length, 2)
  })

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: work that was dropped is given up on with what it borrows, and whoever else borrows it goes on`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const o = outside()
    const [mine, other] = [borrower('a'), borrower('a')]
    h.start(
      's',
      define({
        data: {},
        holds: { a: o.hold('a', { quick: ['acquire', 'release'] }) },
        initial: 'x',
        states: { x: { run: { work: mine.work }, on: { NEXT: () => ({ at: 'y' }) } }, y: {} },
        answers: { USE: { work: other.work } },
      }),
    )
    void h.ask('s', 'USE').outcome
    await turn()
    const { signal } = mine.uses[0]
    void h.send('s', { type: 'NEXT' })
    assert.equal(signal.aborted, true)
    clock.advance(10_000)
    await turn()
    assert.equal(defects.length, 1, defects.join('; '))
    const work = Number(/work (\d+)/.exec(defects[0])[1])
    assert.match(defects[0], /^s:x: gave up on its run .* within 10000 ms, and still borrows a$/)
    assert.equal(h.signal(work), undefined, 'nothing is kept of it')
    assert.deepEqual([other.uses[0].signal.aborted, clock.pending()], [false, 0])
    // What is left is the other, once that is over nothing is waited for though the first is there still
    const settled = track(h.settled())
    const stopped = track(h.stop('s'))
    other.uses[0].ended.resolve()
    await turn()
    assert.deepEqual([settled.now, o.log], ['waits', ['acquire a']], 'the hold waits for whoever has it')
    mine.uses[0].ended.resolve()
    await turn()
    assert.deepEqual(o.log, ['acquire a', 'release a'])
    clock.advance(10_000)
    await turn()
    assert.deepEqual(
      [settled.now, stopped.now.length],
      [undefined, 2],
      'the answer it dropped, and its work that never ends',
    )
  })

  // holds: held.teardown-budget
  test(`${name}: nothing waits any longer for work that was given up on while it borrows what is held still`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const b = borrower('a')
    h.start(
      's',
      define({
        holds: { a: { acquire: () => 'a', release: nothing } },
        initial: 'x',
        states: { x: { run: { work: b.work }, on: { NEXT: () => ({ at: 'y' }) } }, y: {} },
      }),
    )
    await turn()
    void h.send('s', { type: 'NEXT' })
    const settled = track(h.settled())
    clock.advance(9_999)
    await turn()
    assert.equal(settled.now, 'waits')
    clock.advance(1)
    await turn()
    assert.deepEqual([settled.now, defects.length], [undefined, 1])
  })

  // holds: held.teardown-budget
  test(`${name}: a borrow that outlived its work keeps its time though what it borrows is given back later`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    h.start(
      's',
      define({
        holds: { a: { acquire: () => 'a', release: nothing } },
        run: {
          work: (_input, { use }) => new Promise((ended) => void use('a', () => (ended(), new Promise(nothing)))),
        },
      }),
    )
    await turn()
    clock.advance(5_000)
    const stopped = track(h.stop('s'))
    clock.advance(1_000)
    assert.match(defects.join(), /has 1 still borrowing it, 1000 ms after/)
    clock.advance(4_000)
    await turn()
    assert.match(defects[1], /^s: gave up on a borrow of hold a .* by work \d+ of s: .* within 10000 ms$/)
    assert.equal(stopped.now, 'waits', 'which the release waits for until its own')
    clock.advance(5_000)
    await turn()
    assert.equal(stopped.now.length, 1)
    assert.match(defects[2], /gave up on releasing hold a .* and has 1 still borrowing it$/)
    await h.settled()
    assert.equal(clock.pending(), 0)
  })

  // holds: held.teardown-budget
  test(`${name}: a close takes the time of a stop of one state for that state alone`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    for (const ref of ['s', 't'])
      h.start(ref, define({ holds: { a: { acquire: () => ref, release: () => new Promise(nothing) } } }))
    await turn()
    void h.stop('s', { withinMs: 300 })
    h.close('over')
    const settled = track(h.settled())
    clock.advance(300)
    await turn()
    assert.deepEqual([defects.length, settled.now], [1, 'waits'])
    assert.match(defects[0], /^s: .* within 300 ms$/)
    clock.advance(9_700)
    await turn()
    assert.deepEqual([defects.length, settled.now], [2, undefined])
    assert.match(defects[1], /^t: .* within 10000 ms$/)
  })

  // holds: held.teardown-budget
  test(`${name}: nothing begins once a system has begun to close, though what it aborts runs what was queued`, async (t) => {
    const queue = []
    const { h, defects } = make(kernel, t, { calls: (_what, _id, job, landed) => queue.push([job, landed]) })
    let ran = 0
    const drain = () => {
      for (const [job, landed] of queue.splice(0)) landed({ ok: true, value: job() })
    }
    h.start(
      'first',
      define({
        run: { work: (_input, { signal }) => (signal.addEventListener('abort', drain), new Promise(nothing)) },
      }),
    )
    const running = queue.splice(0)
    void running[0][0]()
    h.start('second', define({ run: { work: () => void ran++ } }))
    assert.equal(queue.length, 1)
    h.close('over')
    assert.deepEqual([queue.length, ran, defects], [0, 0, []])
  })

  // holds: held.teardown-budget
  test(`${name}: a borrow has what is left of the time of its work, where that was told to end before it landed`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const ends = deferred()
    h.start(
      's',
      define({
        holds: { a: { acquire: () => 'a', release: nothing } },
        initial: 'x',
        states: {
          x: {
            run: { work: (_input, { use }) => (void use('a', () => new Promise(nothing)), ends.promise) },
            on: { NEXT: () => ({ at: 'y' }) },
          },
          y: {},
        },
      }),
    )
    await turn()
    void h.send('s', { type: 'NEXT' })
    clock.advance(6_000)
    ends.resolve()
    await turn()
    clock.advance(3_999)
    await turn()
    assert.deepEqual(defects, [])
    clock.advance(1)
    await turn()
    assert.match(
      defects.join(),
      /^s: gave up on a borrow of hold a \(generation \d+\) by work \d+ of s: .* within 10000 ms$/,
    )
    await h.settled()
  })

  // holds: held.teardown-budget
  test(`${name}: a borrow that outlives its work and ends in time is not reported, and leaves no timer`, async (t) => {
    const { h, clock, defects } = make(kernel, t)
    const wait = deferred()
    h.start(
      's',
      define({
        holds: { a: { acquire: () => 'a', release: nothing } },
        run: { work: (_input, { use }) => new Promise((ended) => void use('a', () => (ended(), wait.promise))) },
      }),
    )
    await turn()
    assert.equal(clock.pending(), 1)
    clock.advance(9_999)
    wait.resolve()
    await turn()
    assert.equal(clock.pending(), 0)
    await h.settled()
    clock.advance(10_000)
    assert.deepEqual([defects, h.idle()], [[], true])
  })

  // holds: held.abandonment-visible
  test(`${name}: a handle that an unreadable late end may still use is given back by nobody`, async (t) => {
    for (const how of ['reads', 'cannot be read']) {
      const { h, clock, defects } = make(kernel, t)
      const log = []
      let end
      h.start(
        's',
        define({
          data: { key: 1 },
          holds: {
            a: {
              ...follows,
              acquire: () => 'a',
              release: (held) => void log.push(held),
              // oxlint-disable-next-line unicorn/no-thenable -- a promise of its own can end as what cannot be read
              update: () => ({ then: (resolve) => (end = resolve) }),
            },
          },
          on: SET,
        }),
      )
      await turn()
      void h.send('s', { type: 'SET', key: 2 })
      await turn()
      void h.stop('s')
      clock.advance(10_000)
      await turn()
      assert.equal(defects.length, 1)
      end(
        how === 'reads'
          ? undefined
          : // oxlint-disable-next-line unicorn/no-thenable -- one whose end nobody can read
            Object.defineProperty({}, 'then', {
              get: () => {
                throw new Error('no')
              },
            }),
      )
      await turn()
      await turn()
      assert.deepEqual([log, defects.length], how === 'reads' ? [['a'], 1] : [[], 2])
      if (how !== 'reads') assert.match(defects[1], /was given up on, and its update failed later: unreadable update/)
    }
  })

  // holds: held.abandonment-visible
  test(`${name}: a scheduler that never runs what it is given keeps nothing of a system that has ended`, async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    for (const way of ['stop', 'close']) {
      const queue = []
      const run = async () => {
        const clock = manualClock()
        const work = () => assert.fail('it never runs')
        const h = host({
          kernel,
          clock,
          store: atOnce(),
          calls: (...given) => queue.push(given),
          outside: { defect: nothing },
        })
        h.start(
          's',
          define({
            holds: { a: { acquire: () => 1, release: nothing } },
            run: { work },
          }),
        )
        await turn()
        assert.equal(queue.length, 2)
        if (way === 'stop') void h.stop()
        else h.close('over')
        clock.advance(10_000)
        await turn()
        await h.settled()
        return [new WeakRef(h), new WeakRef(clock), new WeakRef(work)]
      }
      const refs = await run()
      for (let tries = 0; tries < 10 && refs.some((ref) => ref.deref()); tries++) {
        await turn()
        gc()
      }
      assert.deepEqual(
        refs.map((ref) => ref.deref() === undefined),
        [true, true, true],
        `the host, its clock and its work, after a ${way}`,
      )
      assert.equal(queue.length, 2)
    }
  })

  // Each of these is kept for ever by a program that never ends it, with all it was handed
  const kept = {
    work: (keep) => ({ run: { work: (_input, scope) => keep(scope) } }),
    acquire: (keep) => ({ holds: { a: { acquire: (_input, scope) => keep(scope), release: nothing } } }),
    update: (keep) => ({
      holds: { a: { ...follows, acquire: () => 1, release: nothing, update: (_held, _key, scope) => keep(scope) } },
    }),
    release: (keep, probe) => ({ holds: { a: { acquire: () => probe({ a: 1 }), release: () => keep(undefined) } } }),
    'a borrow': (keep) => ({
      holds: { a: { acquire: () => 1, release: nothing } },
      run: { work: (_input, scope) => scope.use('a', (_held, borrow) => keep([scope, borrow])) },
    }),
    ...Object.fromEntries(
      Object.entries(pendings).map(([gives, pending]) => [
        `a borrow that gives ${gives}`,
        (keep) => ({
          holds: { a: { acquire: () => 1, release: nothing } },
          run: { work: (_input, scope) => scope.use('a', (_held, borrow) => keep([scope, borrow], pending)) },
        }),
      ]),
    ),
    'a borrow of work that has ended': (keep) => ({
      holds: { a: { acquire: () => 1, release: nothing } },
      run: {
        work: (_input, scope) => new Promise((ended) => scope.use('a', (_held, borrow) => (ended(), keep(borrow)))),
      },
    }),
  }
  for (const [what, shape] of Object.entries(kept)) {
    for (const way of ['stop', 'close']) {
      for (const scheduled of [false, true]) {
        // holds: held.abandonment-visible
        test(`${name}: ${what} that never ends keeps nothing of the system that gave up on it, after a ${way}, ${scheduled ? 'with' : 'without'} a scheduler`, async () => {
          setFlagsFromString('--expose-gc')
          const gc = runInNewContext('gc')
          const held = []
          const keep = (scope, pending = pendings['a promise']) => {
            // What it is ended by is kept too, as by whoever was to call it
            const promise = pending((...ends) => void held.push(...ends))
            held.push(scope, promise)
            return promise
          }
          const defects = []
          const handles = []
          const probe = (handle) => (handles.push(new WeakRef(handle)), handle)
          const run = async () => {
            const clock = manualClock()
            const calls = (_what, _id, job, landed) => {
              held.push(job, landed)
              void Promise.resolve(job()).then((value) => landed({ ok: true, value }))
            }
            const h = host({
              kernel,
              clock,
              store: atOnce(),
              ...(scheduled && { calls }),
              outside: { defect: ({ message }) => void defects.push(message) },
            })
            const data = { key: 1, held: { probe: 1 } }
            h.start(
              's',
              define({ data, on: { SET: (event) => ({ data: { key: event.key } }) }, ...shape(keep, probe) }),
            )
            await turn()
            for (const key of [2, 3]) await h.send('s', { type: 'SET', key })
            await turn()
            const seen = new WeakRef(h.read('s').data)
            if (way === 'stop') void h.stop()
            else h.close('over')
            clock.advance(10_000)
            await turn()
            await h.settled()
            assert.ok(defects.length > 0)
            assert.equal(clock.pending(), 0)
            return [new WeakRef(h), seen, new WeakRef(clock), ...handles]
          }
          const refs = await run()
          for (let tries = 0; tries < 10 && refs.some((ref) => ref.deref()); tries++) {
            await turn()
            gc()
          }
          assert.ok(held.length > 0)
          assert.deepEqual(
            refs.map((ref) => ref.deref() === undefined),
            refs.map(() => true),
            'the host, its data, its clock and what was held',
          )
        })
      }
    }
  }

  for (const [made, make] of [['a runtime', runtime(kernel)], ...(kernel === core ? [['the package', system]] : [])])
    // holds: held.abandonment-visible
    test(`${name}: work that never ends keeps nothing of ${made} that gave up on it, nor of what that was made with`, async () => {
      setFlagsFromString('--expose-gc')
      const gc = runInNewContext('gc')
      const held = []
      for (const way of ['stop', 'close']) {
        const defects = []
        const run = async () => {
          const clock = manualClock()
          const store = atOnce()
          const options = { clock, store, onFault: nothing, onDefect: hears(defects) }
          const sys = make(options)
          const work = (_input, scope) => {
            // One that fails before it is given up on is known of for as long as the work is
            scope.defer(() => {
              throw new Error('no cleanup')
            })
            const promise = new Promise((...ends) => void held.push(...ends))
            held.push(scope, promise)
            return promise
          }
          const at = sys.start('s', state()({ data: { of: 's' }, run: { work } }))
          await turn()
          const seen = sys.read(at).data
          if (way === 'stop') void sys.stop()
          else sys.close('over')
          await turn()
          clock.advance(10_000)
          await sys.settled()
          assert.equal(defects.length, 2, defects.join('; '))
          return Object.entries({ sys, clock, store, options, seen }).map(([key, one]) => [key, new WeakRef(one)])
        }
        const refs = await run()
        for (let tries = 0; tries < 10 && refs.some(([, ref]) => ref.deref()); tries++) {
          await turn()
          gc()
        }
        assert.ok(held.length > 0)
        assert.deepEqual(
          refs.filter(([, ref]) => ref.deref()).map(([key]) => key),
          [],
          way,
        )
      }
    })

  // What the system makes is handed out with all that made it, until its stack is read
  const release = () => new Promise(nothing)
  const shortly = (keep, { signal }) => (keep(signal), release)
  for (const [what, shape] of Object.entries({
    'why a borrow with nothing to call was refused': (keep) => ({
      run: { work: (_input, { use }) => (use('a', 1).catch(keep), new Promise(nothing)) },
    }),
    'why an ask of nothing was refused': (keep) => ({
      run: {
        work: (_input, { ask }) => {
          try {
            void ask({}, 'x').catch(keep)
          } catch (error) {
            keep(error)
          }
          return new Promise(nothing)
        },
      },
    }),
    'the signal of a borrow that ended in time': (keep) => ({
      holds: { a: { acquire: () => 1, release: nothing } },
      run: {
        work: (_input, { use }) => {
          void use('a', (_held, { signal }) => {
            keep(signal)
            return new Promise((ends) => signal.addEventListener('abort', ends))
          })
          return new Promise(nothing)
        },
      },
    }),
    'the signal of an acquire that ended in time': (keep) => ({
      holds: {
        a: {
          acquire: (_input, { signal }) => {
            keep(signal)
            return new Promise((ends) => signal.addEventListener('abort', ends))
          },
          release,
        },
      },
    }),
    'the signal of a short hold': (keep) =>
      state()({ holds: (hold) => ({ a: hold((_data, scope) => shortly(keep, scope)) }) }),
    'the signal of a short hold that ended in time': (keep) =>
      state()({ holds: (hold) => ({ a: hold((_data, scope) => (shortly(keep, scope), nothing)) }) }),
    'the signal of an update that ended in time': (keep) => ({
      holds: {
        a: {
          ...follows,
          acquire: () => 1,
          update: (_held, _key, { signal }) => {
            keep(signal)
            return new Promise((ends) => signal.addEventListener('abort', ends))
          },
          release,
        },
      },
    }),
  }))
    for (const way of ['stop', 'close'])
      // holds: held.abandonment-visible
      test(`${name}: ${what}, kept by the program, keeps nothing of the system after a ${way}`, async () => {
        setFlagsFromString('--expose-gc')
        const gc = runInNewContext('gc')
        const held = []
        const keep = (one) => void held.push(one)
        const run = async () => {
          const clock = manualClock()
          const h = host({ kernel, clock, store: atOnce(), outside: { defect: nothing } })
          h.start('s', define({ ...shape(keep), data: { key: 1 }, on: SET }))
          await turn()
          void h.send('s', { type: 'SET', key: 2 })
          await turn()
          if (way === 'stop') void h.stop()
          else h.close('over')
          await turn()
          clock.advance(10_000)
          await h.settled()
          return [new WeakRef(h), new WeakRef(clock)]
        }
        const refs = await run()
        assert.ok(held.length > 0)
        for (let tries = 0; tries < 10 && refs.some((ref) => ref.deref()); tries++) {
          await turn()
          gc()
        }
        assert.deepEqual(
          refs.map((ref) => ref.deref() === undefined),
          [true, true],
        )
      })

  // An engine keeps what an error was made under with it, until its stack is read
  for (const [why, use] of Object.entries({
    'it waited as its state was left': ({ use }) => use('late', nothing),
    'it asked once it was dropped': ({ use, signal }) =>
      new Promise((_done, no) => signal.addEventListener('abort', () => void use('a', nothing).catch(no))),
    'it asked for what nothing holds': ({ use }) => use('none', nothing),
    'what it asked for could not be acquired': ({ use }) => use('broken', nothing),
    'it asked while it borrowed': ({ use }) => use('a', () => use('late', nothing)),
  }))
    // holds: held.abandonment-visible
    test(`${name}: why a borrow was refused, kept by work that never ends, keeps nothing of the system: ${why}`, async () => {
      setFlagsFromString('--expose-gc')
      const gc = runInNewContext('gc')
      const held = []
      const codes = []
      const keeps = (error) => (held.push(error), codes.push(error.code))
      const run = async () => {
        const clock = manualClock()
        const h = host({ kernel, clock, store: atOnce(), outside: { defect: nothing } })
        const never = () => new Promise((...ends) => void held.push(...ends))
        h.start(
          's',
          define({
            holds: {
              a: { acquire: () => 1, release: nothing },
              late: { acquire: never, release: nothing },
              broken: {
                acquire: () => {
                  throw new Error('it broke')
                },
                release: nothing,
              },
            },
            run: { work: (_input, scope) => (use(scope).catch(keeps), never()) },
          }),
        )
        await turn()
        void h.stop()
        await turn()
        clock.advance(10_000)
        await h.settled()
        return [new WeakRef(h), new WeakRef(clock)]
      }
      const refs = await run()
      assert.equal(codes.length, 1)
      assert.equal(typeof codes[0], 'string')
      for (let tries = 0; tries < 10 && refs.some((ref) => ref.deref()); tries++) {
        await turn()
        gc()
      }
      assert.deepEqual(
        refs.map((ref) => ref.deref() === undefined),
        [true, true],
      )
    })

  // holds: held.borrow-lifetime
  test(`${name}: a borrow that ends after it was given up on has its handle given back then and once, whatever it gave`, async (t) => {
    const unreadable = () =>
      // oxlint-disable-next-line unicorn/no-thenable -- one whose end nobody can read
      Object.defineProperty({}, 'then', {
        get: () => {
          throw new Error('unreadable')
        },
      })
    for (const [gives, pending] of Object.entries(pendings))
      for (const [how, finish, told] of [
        ['ends', ([end]) => end('given'), 'given'],
        ['fails', ([, fail]) => fail(new Error('no')), 'no'],
        ['ends as what cannot be read', ([end]) => end(unreadable()), 'unreadable'],
      ]) {
        const { h, clock, defects } = make(kernel, t)
        const log = []
        let ends
        const use = (_input, scope) =>
          scope
            .use('a', () => pending((...both) => void (ends = both)))
            .then(
              (value) => log.push(value),
              ({ message }) => log.push(message),
            )
        h.start(
          's',
          define({ holds: { a: { acquire: () => 1, release: () => void log.push('released') } }, run: { work: use } }),
        )
        await turn()
        const stopped = track(h.stop('s'))
        clock.advance(10_000)
        await turn()
        const said = `${gives} ${how}`
        assert.ok(stopped.now.length > 0, said)
        assert.deepEqual([log, defects.length > 0], [[], true], said)
        finish(ends)
        await turn()
        await turn()
        assert.deepEqual(log, ['released', told], `${said}: the borrow ends before whoever asked is told`)
        assert.ok(h.idle())
      }
  })

  // holds: held.abandonment-visible
  test(`${name}: a borrow given up on before its work has ended keeps nothing of the system either`, async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    const held = []
    const run = async () => {
      const clock = manualClock()
      const defects = []
      const h = host({
        kernel,
        clock,
        store: atOnce(),
        outside: { defect: ({ message }) => void defects.push(message) },
      })
      const ends = deferred()
      const done = []
      h.start(
        's',
        define({
          data: { key: 1 },
          holds: { a: { ...follows, acquire: () => 1, release: nothing, update: () => new Promise(nothing) } },
          run: {
            work: (_input, scope) => {
              const never = new Promise(nothing)
              held.push(scope, never)
              void scope.use('a', () => never)
              return ends.promise
            },
            done: (how) => void done.push(how),
          },
          on: SET,
        }),
      )
      await turn()
      for (const key of [2, 3]) await h.send('s', { type: 'SET', key })
      // The update it no longer wants is given up on, and the borrow with it. The work is wanted still
      clock.advance(10_000)
      await turn()
      assert.match(
        defects.join(),
        /^s: gave up on updating hold a .*did not end within 10000 ms, and has 1 still borrowing it$/,
      )
      held[0].defect(new Error('said while it runs'))
      assert.equal(defects.length, 2, 'its work reaches the system for as long as it runs')
      ends.resolve('over')
      await turn()
      assert.equal(done.length, 1)
      held[0].defect(new Error('said later'))
      assert.equal(defects.length, 3, 'and what it says after that is told still')
      held[0].progress(1)
      await assert.rejects(held[0].use('a', nothing), { code: 'WORK_DROPPED' })
      assert.equal((await held[0].ask('s', 'ANY')).ok, false)
      await h.settled()
      assert.equal(clock.pending(), 0, 'nothing is timed for what nobody waits for')
      h.close('over')
      await h.settled()
      return [new WeakRef(h), new WeakRef(clock)]
    }
    const refs = await run()
    for (let tries = 0; tries < 10 && refs.some((ref) => ref.deref()); tries++) {
      await turn()
      gc()
    }
    assert.deepEqual(
      refs.map((ref) => ref.deref() === undefined),
      [true, true],
      'the host and its clock',
    )
  })

  // holds: held.abandonment-visible
  test(`${name}: a cleanup of dropped work that fails is told at once, though another never ends or one failed before it`, async (t) => {
    const fails = (what) => () => {
      throw new Error(what)
    }
    const failsLater = (what) => () => turn().then(fails(what))
    const never = () => new Promise(nothing)
    // The last that is added runs first
    const WAYS = {
      'one before it that never ends': { cleanups: [never, fails('it')], told: ['it'] },
      'one before it that never ends, and one that ends': { cleanups: [never, failsLater('it'), turn], told: ['it'] },
      'nothing else': { cleanups: [fails('it')], told: ['it'] },
      'one that fails with it': { cleanups: [fails('the next'), fails('it')], told: ['it', 'the next'] },
      'one that fails later': { cleanups: [failsLater('the next'), failsLater('it')], told: ['it', 'the next'] },
      'one that fails at once, and later': {
        cleanups: [fails('the last'), failsLater('the next'), fails('it')],
        told: ['it', 'the next', 'the last'],
      },
    }
    for (const [how, { cleanups, told }] of Object.entries(WAYS))
      for (const late of [false, true]) {
        const { h, clock, defects } = make(kernel, t)
        let scope
        const work = (_input, given) => {
          scope = given
          for (const one of cleanups) given.defer(one)
          return new Promise(nothing)
        }
        h.start('s', state()({ run: { work } }))
        await enough()
        void h.stop('s')
        await enough()
        const failed = (what) => `the work of s failed outside its outcome: ${what}`
        const gaveUp = 's: gave up on its run (work 3): it did not end within 10000 ms'
        const first = told.map(failed)
        assert.deepEqual(defects, first, how)
        if (late) clock.advance(10_000)
        scope.defer(fails('another'))
        await enough()
        if (!late) clock.advance(10_000)
        await enough()
        // What is added waits for those before it, and one of them never ends
        const another = how.includes('never ends') ? [] : [failed('another')]
        assert.deepEqual(defects, [...first, ...(late ? [gaveUp, ...another] : [...another, gaveUp])], how)
      }
  })

  // holds: held.abandonment-visible
  test(`${name}: work that never ends keeps nothing of what it said, as an error that carries what was given back`, async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc')
    const held = []
    /** What it does as it has `handle`, where `late` takes what it does once it was given up on. */
    const WAYS = {
      'a borrow fails with it': (handle, _scope, late) => new Promise((_, no) => late(() => no({ handle }))),
      'it is said outside an outcome': (handle, { defect }, late) =>
        new Promise((end) => late(() => (defect({ handle }), end()))),
      'a cleanup fails with it as the work is told to end': (handle, { defer }, late) => {
        defer(() => {
          throw { handle }
        })
        return new Promise(late)
      },
      'a cleanup fails with it later': (handle, { defer }, late) =>
        new Promise((end) => defer(() => new Promise((_, no) => late(() => (no({ handle }), end()))))),
      'a cleanup that is added later fails with it': (handle, { defer }, late) =>
        new Promise((end) =>
          late(() => {
            defer(() => {
              throw { handle }
            })
            end()
          }),
        ),
    }
    for (const [how, does] of Object.entries(WAYS)) {
      const run = async () => {
        const clock = manualClock()
        const defects = []
        const h = host({ kernel, clock, store: atOnce(), outside: { defect: hears(defects) } })
        let ref
        const acquire = () => {
          const handle = { open: true }
          ref = new WeakRef(handle)
          return handle
        }
        let later
        const late = (run) => void (later = run)
        const work = (_input, scope) => {
          const never = new Promise(nothing)
          held.push(never, scope)
          scope.use('a', (handle) => does(handle, scope, late)).catch(nothing)
          return never
        }
        h.start('s', state()({ holds: { a: { acquire, release: nothing } }, run: { work } }))
        await turn()
        const stopped = h.stop()
        await turn()
        clock.advance(10_000)
        await stopped
        later()
        later = undefined
        await h.settled()
        assert.equal(defects.filter((message) => message.includes('[object Object]')).length, 1, `${how}, and once`)
        return ref
      }
      const ref = await run()
      for (let tries = 0; tries < 10 && ref.deref(); tries++) {
        await turn()
        gc()
      }
      assert.equal(ref.deref(), undefined, how)
    }
    assert.equal(held.length, 2 * Object.keys(WAYS).length)
  })

  // holds: held.teardown-budget
  test(`${name}: a clock that throws, or calls back before it returns, costs a deadline and never the system`, async (t) => {
    for (const [how, after] of [
      [
        'throws',
        () => {
          throw new Error('no timers')
        },
      ],
      ['calls back at once', (_ms, run) => (run(), nothing)],
      [
        'cannot be taken back',
        () => () => {
          throw new Error('no taking back')
        },
      ],
    ]) {
      const o = outside()
      const { h, defects } = make(kernel, t, {
        clock: { now: () => 0, after: (ms, run, purpose) => (purpose === 'teardown' ? after(ms, run) : nothing) },
      })
      h.start('s', define({ holds: { a: o.hold('a', { quick: ['acquire'] }) } }))
      await turn()
      const stopped = track(h.stop('s'))
      await turn()
      assert.equal(o.log.filter((one) => one === 'release a').length, 1, how)
      await o.end('release a')
      await turn()
      assert.notEqual(stopped.now, 'waits', `${how}: the stop is over once the cleanup is`)
      h.start('t', define({}))
      assert.notEqual(h.read('t'), undefined, 'and it goes on')
      await h.settled()
      assert.deepEqual(
        [how, defects.length, h.faults.map((fault) => fault.message ?? fault)],
        // One that calls at once leaves no time at all
        [
          how,
          how === 'calls back at once' ? 1 : 0,
          // Asked again for each deadline there is, as a clock that failed once can work by then
          how === 'throws' ? ['no timers', 'no timers'] : how.startsWith('cannot') ? ['no taking back'] : [],
        ],
      )
    }
  })

  // holds: held.teardown-budget
  test(`${name}: a deadline that no timer could be set for bounds nothing, and whatever has one after it does`, async (t) => {
    for (const calls of [false, true])
      for (const [then, withinMs] of [
        ['nothing', Infinity],
        ['stop', 10_000],
        ['stop', 100],
        ['drain', 10_000],
        // It keeps the limit of every stop that still waits, too
        ['close', 5_000],
      ]) {
        const manual = manualClock()
        let broken = true
        const after = (ms, run, purpose) => {
          // One that throws may call back all the same
          if (!broken || calls) manual.after(ms, run)
          if (broken && purpose === 'teardown') throw new Error('no timers')
          return nothing
        }
        const { h, defects } = make(kernel, t, { clock: { ...manual, elapsed: () => manual.now(), after } })
        const work = () => new Promise(nothing)
        for (const ref of ['s', 't']) h.start(ref, define({ run: { work } }), undefined, 'me')
        await turn()
        const first = track(h.stop('s'))
        await turn()
        broken = false
        // Another that is stopped as soon has all of its time
        const second = track(h.stop('t'))
        manual.advance(5_000)
        await turn()
        if (then === 'close') h.close('over')
        else if (then !== 'nothing') void h[then](then === 'drain' ? 'me' : undefined, { withinMs })
        await turn()
        const at = []
        for (let waited = 0; waited < 20_000; waited += 100) {
          manual.advance(100)
          await turn()
          while (at.length < defects.length) at.push(waited + 100)
        }
        const how = `${then} ${withinMs}: ${defects.join('; ')}`
        assert.deepEqual(at, then === 'nothing' ? [5_000] : [Math.min(withinMs, 5_000), withinMs], how)
        assert.deepEqual([first.now === 'waits', second.now === 'waits'], [then === 'nothing', false], how)
        assert.deepEqual([...new Set(h.faults.map(({ message }) => message))], ['no timers'])
      }
  })
}
