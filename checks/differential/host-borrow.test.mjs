// What a host grants, makes wait and refuses, over both kernels. A borrow is asked for by work, so each program here
// is one whose work asks when it is told to. Publication is held back by hand wherever it matters what is shown yet.
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { define, prepared } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

const clock = { now: () => 0, after: () => () => {} }

/** A store whose commits are shown only when they are let go. */
const delayed = () => {
  let commit = 0
  let through = 0
  let notify
  return {
    store: {
      watermark: true,
      step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++commit }),
      committed: () => commit,
      durable: () => through,
      watch: (told) => {
        notify = told
        return () => {}
      },
    },
    publish: () => notify.durable((through = commit)),
  }
}

const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((yes, no) => ([resolve, reject] = [yes, no]))
  return { promise, resolve, reject }
}

/** How a promise ended, as it is now: what it gave, the code or message it was refused with, or that it waits. */
const track = (promise) => {
  const seen = { now: 'waits' }
  promise.then(
    (value) => (seen.now = { gave: value }),
    (error) => ((seen.now = error.code ?? `${error.name}: ${error.message}`), (seen.error = error)),
  )
  return seen
}

const make = (kernel, t, ports = {}) => {
  const { store } = sim({ clock, later() {} })
  const defects = []
  const steps = { count: 0 }
  const h = host({
    kernel,
    clock,
    store,
    ...ports,
    outside: { ...ports.outside, defect: ({ message }) => defects.push(message) },
    watch: { stepped: () => steps.count++ },
  })
  t.after(() => h.close('test ended'))
  return { h, defects, steps }
}

/** Work that is given its scope to use from outside, for as long as the test keeps it. */
const worker = () => {
  const jobs = []
  return {
    jobs,
    work: (input, scope) => {
      const job = { input, scope, ...deferred() }
      jobs.push(job)
      return job.promise
    },
  }
}

const sets = { SET: (event) => ({ data: event.data }) }
const set = (h, data) => h.send('s', { type: 'SET', data })

/** An adapter whose every call is ended by hand, and what was called of it in order. */
const adapter = () => {
  const log = []
  const calls = []
  const begin = (kind, value, scope) => {
    const call = { kind, value, scope, ...deferred() }
    log.push(`${kind} ${value}`)
    calls.push(call)
    return call.promise
  }
  let made = 0
  return {
    log,
    /** Ends the oldest open call of this kind, an acquire with a new handle. */
    end: async (kind, error) => {
      const at = calls.findIndex((call) => call.kind === kind)
      assert.ok(at >= 0, `no ${kind} is open`)
      const [call] = calls.splice(at, 1)
      if (error) call.reject(error)
      else call.resolve(kind === 'acquire' ? { id: `${call.value}#${++made}` } : undefined)
      await turn()
      return call
    },
    methods: {
      acquire: (value, scope) => begin('acquire', value, scope),
      release: (held) => begin('release', held.id),
      failed: () => {},
    },
    update: (held, value, scope) => begin('update', `${held.id} to ${value}`, scope),
  }
}

const follow = (methods, more = {}) => ({ from: ['key'], args: (data) => data.key, ...methods, ...more })

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.borrow-lifetime
  test(`${name}: a borrow lasts until what its callback returned has settled, and gives that very value or error`, async (t) => {
    const { h, steps, defects } = make(kernel, t)
    const log = []
    const w = worker()
    h.start(
      's',
      define({
        holds: { item: { acquire: () => 'handle', release: () => void log.push('released') } },
        run: { work: w.work, done: () => {} },
      }),
    )
    await turn()
    const { scope } = w.jobs[0]
    const before = steps.count
    const thrown = { any: 'value' }
    const sync = scope.use('item', (held, given) => {
      assert.deepEqual(Object.keys(given), ['signal'])
      assert.equal(typeof given.signal.addEventListener, 'function')
      return [held]
    })
    assert.deepEqual(await sync, ['handle'])
    assert.equal(await scope.use('item', async () => 7), 7)
    // oxlint-disable-next-line unicorn/no-thenable -- what a library's own promise is
    assert.equal(await scope.use('item', () => ({ then: (yes) => yes(8) })), 8)
    for (const fails of [
      () => {
        throw thrown
      },
      () => Promise.reject(thrown),
    ])
      assert.equal(await scope.use('item', fails).then(assert.fail, (error) => error), thrown)
    const open = deferred()
    const held = track(scope.use('item', () => open.promise))
    await turn()
    assert.equal(steps.count, before, 'borrowing takes no step')
    const stopped = track(h.stop('s'))
    await turn()
    assert.deepEqual([log, held.now, stopped.now], [[], 'waits', 'waits'])
    open.resolve('last')
    // What it gave is given only once it is over: the release has begun
    const order = []
    void open.promise.then(() => order.push('settled'))
    await turn()
    assert.deepEqual([log, held.now], [['released'], { gave: 'last' }])
    w.jobs[0].resolve()
    await turn()
    assert.deepEqual(stopped.now, { gave: [] })
    assert.deepEqual(defects, [])
    assert.deepEqual(h.faults, [])
  })

  // holds: held.borrow-lifetime
  test(`${name}: a borrow ends before what it gave is given, so whoever has that may ask for a release at once`, async (t) => {
    const { h } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start('s', define({ data: { key: 'A' }, holds: { item: follow(a.methods) }, run: { work: w.work }, on: sets }))
    await a.end('acquire')
    const seen = []
    await w.jobs[0].scope.use('item', () => {
      set(h, { key: 'B' })
      seen.push(...a.log)
    })
    assert.deepEqual(seen, ['acquire A'], 'nothing is released under its user')
    assert.deepEqual(a.log, ['acquire A', 'release A#1'])
  })

  // holds: held.borrow-lifetime
  test(`${name}: a release waits for every borrow of its instance, and an update for none`, async (t) => {
    for (const inPlace of [true, false]) {
      const { h } = make(kernel, t)
      const a = adapter()
      const w = worker()
      const item = follow(a.methods, inPlace ? { update: a.update } : {})
      h.start(
        's',
        define({
          data: { key: 'A' },
          holds: { item },
          calls: { go: { kind: 'many', work: w.work } },
          on: { ...sets, GO: (_, { call }) => call('go') },
        }),
      )
      await a.end('acquire')
      h.send('s', { type: 'GO' })
      h.send('s', { type: 'GO' })
      await turn()
      const opens = [deferred(), deferred()]
      const signals = []
      const borrows = w.jobs.map((job, i) =>
        track(job.scope.use('item', (_held, { signal }) => (signals.push(signal), opens[i].promise))),
      )
      set(h, { key: 'B' })
      await turn()
      assert.deepEqual(a.log, inPlace ? ['acquire A', 'update A#1 to B'] : ['acquire A'])
      assert.deepEqual(
        signals.map(({ aborted }) => aborted),
        [!inPlace, !inPlace],
        'an instance that is kept is still theirs',
      )
      opens[0].resolve(1)
      await turn()
      assert.equal(a.log.length, inPlace ? 2 : 1, 'one of the two still uses it')
      opens[1].reject(new Error('broke'))
      await turn()
      assert.deepEqual(a.log.slice(1), [inPlace ? 'update A#1 to B' : 'release A#1'])
      assert.deepEqual(
        borrows.map(({ now }) => now),
        [{ gave: 1 }, 'Error: broke'],
      )
      if (!inPlace) continue
      // New work waits for the whole update, and is given what was updated
      h.send('s', { type: 'GO' })
      await turn()
      const next = track(w.jobs[2].scope.use('item', (held) => held.id))
      const old = track(w.jobs[0].scope.use('item', assert.fail))
      await turn()
      assert.deepEqual([next.now, old.now], ['waits', 'HOLD_SUPERSEDED'])
      await a.end('update')
      assert.deepEqual(next.now, { gave: 'A#1' })
    }
  })

  // holds: held.borrow-target
  test(`${name}: what waits for a selection is given that one once a published step shows it ready`, async (t) => {
    const gate = delayed()
    const { h } = make(kernel, t, { store: gate.store })
    const a = adapter()
    const w = worker()
    h.start(
      's',
      define({
        data: { key: 'A' },
        holds: { item: follow(a.methods) },
        calls: { go: { kind: 'many', work: w.work } },
        on: { ...sets, GO: (_, { call }) => call('go') },
      }),
    )
    const show = async () => (gate.publish(), await turn())
    await show()
    h.send('s', { type: 'GO' })
    await show()
    const first = track(w.jobs[0].scope.use('item', (held) => held.id))
    await a.end('acquire')
    assert.equal(first.now, 'waits', 'it is ready, and no step that says so is shown')
    await show()
    assert.deepEqual(first.now, { gave: 'A#1' })
    set(h, { key: 'B' })
    h.send('s', { type: 'GO' })
    // B is selected and not shown, so what was called for A still has A
    assert.deepEqual(await w.jobs[0].scope.use('item', (held) => held.id), 'A#1')
    await show()
    const stale = track(w.jobs[0].scope.use('item', assert.fail))
    const forB = track(w.jobs[1].scope.use('item', assert.fail))
    await turn()
    assert.deepEqual([stale.now, forB.now], ['HOLD_SUPERSEDED', 'waits'])
    set(h, { key: 'C' })
    await turn()
    assert.equal(forB.now, 'waits')
    gate.publish()
    // Refused with the step that moves on, while what replaces it is not even acquired
    await Promise.resolve()
    await Promise.resolve()
    assert.equal(forB.now, 'HOLD_SUPERSEDED')
    // A again is another selection of A
    set(h, { key: 'A' })
    h.send('s', { type: 'GO' })
    await show()
    const again = track(w.jobs[0].scope.use('item', assert.fail))
    const newA = track(w.jobs[2].scope.use('item', (held) => held.id))
    await a.end('release')
    await show()
    await a.end('acquire')
    await show()
    assert.deepEqual([again.now, newA.now], ['HOLD_SUPERSEDED', { gave: 'A#2' }])
    assert.deepEqual(a.log, ['acquire A', 'release A#1', 'acquire A'])
  })

  // holds: held.borrow-target
  test(`${name}: a borrow that was woken looks again, and has nothing of an instance that retired meanwhile`, async (t) => {
    for (const change of ['release', 'cancel', 'close']) {
      const { h } = make(kernel, t)
      const a = adapter()
      const w = worker()
      let first
      h.start(
        's',
        define({
          data: { key: 'A' },
          holds: { item: follow(a.methods, { acquired: ({ call }) => call('late') }) },
          calls: {
            go: { kind: 'single', whenPending: 'restart', work: w.work },
            late: { kind: 'many', work: () => first() },
          },
          on: { ...sets, GO: (_, { call }) => call('go'), CANCEL: (_, { cancel }) => cancel('go') },
        }),
      )
      h.send('s', { type: 'GO' })
      await turn()
      let called = 0
      const waits = track(w.jobs[0].scope.use('item', () => called++))
      // The step that wakes it launches this, which runs before what was woken does
      first = () => {
        if (change === 'release') set(h, { key: 'B' })
        else if (change === 'cancel') h.send('s', { type: 'CANCEL' })
        else h.close('enough')
      }
      await a.end('acquire')
      const code = { release: 'HOLD_SUPERSEDED', cancel: 'WORK_DROPPED', close: 'HOLD_LEFT' }[change]
      assert.deepEqual([waits.now, called], [code, 0], 'refused, and not called for all that')
      assert.equal(a.log[1], change === 'cancel' ? undefined : 'release A#1')
    }
  })

  // holds: held.borrow-target
  test(`${name}: a hold that leaves from its own acquired handler is never lent`, async (t) => {
    const { h } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start(
      's',
      define({
        initial: 'one',
        states: {
          one: {
            holds: { item: { ...a.methods, acquired: () => ({ at: 'two' }) } },
            run: { work: w.work },
          },
          two: {},
        },
      }),
    )
    await turn()
    const waits = track(w.jobs[0].scope.use('item', assert.fail))
    await a.end('acquire')
    assert.equal(waits.now, 'WORK_DROPPED')
    assert.deepEqual(a.log, ['acquire undefined', 'release undefined#1'])
  })

  // holds: held.borrow-target
  test(`${name}: a selection that failed is refused with its phase, its cause and what was thrown`, async (t) => {
    const broke = new Error('broke')
    const phases = {
      select: async (h) => void set(h, { key: 'bad' }),
      acquire: async (h, a) => (set(h, { key: 'B' }), await turn(), await a.end('release'), a.end('acquire', broke)),
      update: async (h, a) => (set(h, { key: 'B' }), await turn(), a.end('update', broke)),
      release: async (h, a) => (set(h, { key: 'B' }), await turn(), a.end('release', broke)),
    }
    for (const [phase, fail] of Object.entries(phases)) {
      const { h, defects } = make(kernel, t)
      const a = adapter()
      const w = worker()
      const args = ({ key }) => {
        if (key === 'bad') throw broke
        return key
      }
      h.start(
        's',
        define({
          data: { key: 'A' },
          holds: { item: follow(a.methods, { args, ...(phase === 'update' && { update: a.update }) }) },
          loads: { read: { from: ['key'], args: ({ key }) => key, work: w.work, done: () => {} } },
          on: sets,
        }),
      )
      await a.end('acquire')
      const waiting = fail(h, a)
      await turn()
      const early = track(w.jobs[1].scope.use('item', assert.fail))
      await waiting
      await turn()
      const late = track(w.jobs[1].scope.use('item', assert.fail))
      await turn()
      for (const { now, error } of [early, late]) {
        assert.equal(now, 'HOLD_FAILED', phase)
        assert.ok(error instanceof Error)
        assert.equal(error.name, 'BorrowError')
        assert.equal(error.phase, phase)
        assert.equal(error.cause.kind, 'failed')
        assert.equal(error.cause.error.message, 'broke')
        assert.ok(error.message.includes('item') && error.message.includes('broke'), error.message)
      }
      assert.deepEqual(h.faults, [])
      assert.ok(defects.every((text) => !text.includes('borrow')))
    }
  })

  // holds: held.borrow-target
  test(`${name}: a hold that never changes is lent, fails and is left as any other, past the limit on steps too`, async (t) => {
    for (const steps of [undefined, 1]) {
      for (const fails of [true, false]) {
        const { h } = make(kernel, t, steps ? { limits: { steps } } : {})
        const a = adapter()
        const w = worker()
        h.start('s', define({ holds: { item: a.methods }, run: { work: w.work, done: () => {} } }))
        await turn()
        const early = track(w.jobs[0].scope.use('item', (held) => held.id))
        await turn()
        assert.equal(early.now, 'waits')
        await a.end('acquire', fails && new Error('broke'))
        const late = track(w.jobs[0].scope.use('item', (held) => held.id))
        await turn()
        const want = fails ? 'HOLD_FAILED' : steps ? 'HOLD_FAILED' : { gave: 'undefined#1' }
        assert.deepEqual([early.now, late.now], [want, want], `steps ${steps}, fails ${fails}`)
        if (fails) assert.equal(late.error.phase, 'acquire')
        else if (steps) assert.equal(late.error.phase, 'limit')
      }
    }
  })

  // holds: held.borrow-target
  test(`${name}: what was acquired and is given back unconfirmed fails who waits for it, past the limit on steps too`, async (t) => {
    for (const steps of [undefined, 1]) {
      for (const from of [undefined, ['key']]) {
        const forged = {
          calls: (what, _id, job, landed) => {
            void Promise.resolve(job()).then(
              (value) => landed({ ok: true, value: what === 'acquire' ? 'no receipt of its' : value }),
              (error) => landed({ ok: false, error }),
            )
          },
        }
        const { h } = make(kernel, t, { ...forged, ...(steps && { limits: { steps } }) })
        const a = adapter()
        const w = worker()
        const item = { ...a.methods, ...(from && { from, args: ({ key }) => key }) }
        h.start('s', define({ data: { key: 'A' }, holds: { item }, run: { work: w.work, done: () => {} } }))
        await turn()
        const early = track(w.jobs[0].scope.use('item', assert.fail))
        await turn()
        assert.equal(early.now, 'waits')
        await a.end('acquire')
        const late = track(w.jobs[0].scope.use('item', assert.fail))
        await turn()
        const where = `steps ${steps}, from ${from}`
        assert.deepEqual([early.now, late.now], ['HOLD_FAILED', 'HOLD_FAILED'], where)
        assert.deepEqual([early.error.phase, late.error.phase], ['acquire', 'acquire'], where)
        assert.equal(a.log.length, 2, 'and it is given back')
      }
    }
  })

  // holds: held.borrow-target
  test(`${name}: an acquire that failed is still waited for until the step that says so is published`, async (t) => {
    const gate = delayed()
    const { h } = make(kernel, t, { store: gate.store })
    const a = adapter()
    const w = worker()
    h.start('s', define({ holds: { item: a.methods }, run: { work: w.work, done: () => {} } }))
    gate.publish()
    await turn()
    await a.end('acquire', new Error('broke'))
    const between = track(w.jobs[0].scope.use('item', assert.fail))
    await turn()
    assert.equal(between.now, 'waits', 'its state was not left')
    gate.publish()
    await turn()
    assert.deepEqual([between.now, between.error.phase], ['HOLD_FAILED', 'acquire'])
  })

  // holds: held.borrow-scope
  test(`${name}: a name nothing it can see holds is refused and reported, whoever else holds it`, async (t) => {
    const { h, defects } = make(kernel, t)
    const w = worker()
    const thing = { acquire: () => 'thing', release() {} }
    const child = define({ run: { work: w.work } })
    h.start(
      's',
      define({
        initial: 'one',
        holds: { whole: thing, secret: { ...thing, private: true } },
        run: { work: w.work },
        starts: { child: { state: child } },
        states: { one: { holds: { inner: thing } } },
      }),
    )
    await turn()
    const [inside, child_] = w.jobs[0].scope && [w.jobs[0], w.jobs[1]]
    const codes = []
    for (const [job, names] of [
      [inside, ['inner', 'secret', 'never', 'constructor', Symbol('odd'), { toString: assert.fail }]],
      [child_, ['whole']],
    ]) {
      for (const one of names) {
        const seen = track(job.scope.use(one, assert.fail))
        await turn()
        codes.push(seen.now)
      }
    }
    assert.deepEqual([...new Set(codes)], ['HOLD_UNKNOWN'])
    assert.equal(defects.length, 7)
    assert.ok(defects.every((text) => text.includes('cannot borrow')))
    assert.equal(await inside.scope.use('whole', (held) => held), 'thing')
  })

  // holds: held.borrow-lifetime
  test(`${name}: what is no function is refused before anything else is looked at`, async (t) => {
    const { h, defects } = make(kernel, t)
    const w = worker()
    h.start('s', define({ run: { work: w.work } }))
    await turn()
    for (const callback of [undefined, null, {}, 'call']) {
      const seen = track(w.jobs[0].scope.use('nothing', callback))
      await turn()
      assert.ok(seen.error instanceof TypeError)
    }
    assert.deepEqual(defects, [])
  })

  // holds: held.borrow-lifetime
  test(`${name}: work that borrows never waits for another, in either order and across holds`, async (t) => {
    const { h } = make(kernel, t)
    const [a, b] = [adapter(), adapter()]
    const w = worker()
    h.start(
      's',
      define({
        data: { key: 'A', other: 'X' },
        holds: {
          one: follow(a.methods, { update: a.update }),
          two: follow(b.methods, { from: ['other'], args: ({ other }) => other }),
          three: { acquire: () => 'three', release() {} },
        },
        calls: { go: { kind: 'many', work: w.work } },
        on: { ...sets, GO: (_, { call }) => call('go') },
      }),
    )
    h.send('s', { type: 'GO' })
    await a.end('acquire')
    const { scope } = w.jobs[0]
    // It holds one, and asks for one that is not ready
    const inner = {}
    const outer = track(
      scope.use('one', async () => {
        inner.three = await scope.use('three', (held) => held)
        inner.one = await scope.use('one', (held) => held.id)
        inner.two = await scope.use('two', assert.fail).catch(({ code }) => code)
        return 'done'
      }),
    )
    await turn()
    assert.deepEqual([inner, outer.now], [{ three: 'three', one: 'A#1', two: 'HOLD_BUSY' }, { gave: 'done' }])
    // It waits for one, and is given another meanwhile
    const waits = track(scope.use('two', assert.fail))
    await turn()
    assert.equal(waits.now, 'waits')
    const given = track(scope.use('one', (held) => held.id))
    await turn()
    assert.deepEqual([waits.now, given.now], ['HOLD_BUSY', { gave: 'A#1' }])
    // Two that wait for the same are both given it by the step that makes it ready
    const both = [1, 2].map((n) => track(scope.use('two', () => n)))
    await b.end('acquire')
    assert.deepEqual(
      both.map(({ now }) => now),
      [{ gave: 1 }, { gave: 2 }],
    )
    // Within its own borrow of a slot, it is not to wait for that slot's next selection
    set(h, { key: 'B' })
    h.send('s', { type: 'GO' })
    await turn()
    const next = w.jobs[1].scope
    const same = await next.use('two', () => next.use('one', assert.fail).catch(({ code }) => code))
    assert.equal(same, 'HOLD_BUSY')
  })

  // holds: held.borrow-lifetime
  test(`${name}: two that wait are woken together, and the one no longer ready then is refused rather than left waiting`, async (t) => {
    const { h } = make(kernel, t)
    const [a, b] = [adapter(), adapter()]
    const w = worker()
    h.start(
      's',
      define({
        holds: { one: a.methods, two: b.methods },
        run: { work: w.work },
      }),
    )
    await turn()
    const [first, second] = ['one', 'two'].map((one) => track(w.jobs[0].scope.use(one, () => new Promise(() => {}))))
    await a.end('acquire')
    assert.deepEqual([first.now, second.now], ['waits', 'HOLD_BUSY'])
  })

  // holds: held.borrow-lifetime
  test(`${name}: cancelling one of two borrowers aborts its borrow alone, and the instance with it only at its end`, async (t) => {
    const { h } = make(kernel, t)
    const log = []
    const w = worker()
    let retiring
    h.start(
      's',
      define({
        holds: {
          item: {
            acquire: (_, scope) => {
              retiring = scope.retiring
              retiring.addEventListener('abort', () => log.push('retiring'))
              return {}
            },
            release: () => void log.push('released'),
          },
        },
        calls: { go: { kind: 'each', work: w.work } },
        on: { GO: ({ key }, { call }) => call('go', key, key), DROP: ({ key }, { cancel }) => cancel('go', key) },
      }),
    )
    for (const key of ['a', 'b']) h.send('s', { type: 'GO', key })
    await turn()
    const opens = [deferred(), deferred()]
    const signals = []
    const seen = w.jobs.map((job, i) =>
      track(
        job.scope.use('item', (_, { signal }) => {
          signals.push(signal)
          signal.addEventListener('abort', () => log.push(`borrow ${job.input}`))
          return opens[i].promise
        }),
      ),
    )
    h.send('s', { type: 'DROP', key: 'a' })
    await turn()
    assert.deepEqual(log, ['borrow a'])
    assert.deepEqual([w.jobs[0].scope.signal.aborted, w.jobs[1].scope.signal.aborted], [true, false])
    const dropped = track(w.jobs[0].scope.use('item', assert.fail))
    await turn()
    assert.equal(dropped.now, 'WORK_DROPPED')
    const stopped = track(h.stop('s'))
    await turn()
    assert.deepEqual(log, ['borrow a', 'borrow b', 'retiring'])
    // The work that was cancelled lands, and what it borrowed is waited for still
    w.jobs[0].resolve()
    w.jobs[1].resolve()
    opens[1].resolve('b')
    await turn()
    assert.deepEqual([log.length, stopped.now], [3, 'waits'])
    opens[0].resolve('a')
    await turn()
    assert.deepEqual(log.slice(3), ['released'])
    assert.deepEqual(
      seen.map(({ now }) => now),
      [{ gave: 'a' }, { gave: 'b' }],
    )
    assert.deepEqual(stopped.now, { gave: [] })
  })

  // holds: held.borrow-lifetime
  test(`${name}: retiring unblocks a read that nothing else would end`, async (t) => {
    const { h } = make(kernel, t)
    const log = []
    const w = worker()
    h.start(
      's',
      define({
        holds: {
          socket: {
            acquire: (_, { retiring }) => {
              const read = deferred()
              let closing
              const close = () => (closing ??= (log.push('close'), read.reject(new Error('closed')), Promise.resolve()))
              retiring.addEventListener('abort', close, { once: true })
              return { read: () => read.promise, close }
            },
            // It joins the close that retiring began
            release: async (socket) => (await socket.close(), log.push('released')),
          },
        },
        run: { work: w.work },
      }),
    )
    await turn()
    const read = track(w.jobs[0].scope.use('socket', (socket) => socket.read()))
    await turn()
    const stopped = track(h.stop('s'))
    w.jobs[0].resolve()
    await turn()
    assert.deepEqual(log, ['close', 'released'])
    assert.equal(read.now, 'Error: closed')
    assert.deepEqual(stopped.now, { gave: [] })
  })

  // holds: held.borrow-lifetime
  test(`${name}: landing takes back what waits and aborts what is borrowed, while its last progress is not shown`, async (t) => {
    const gate = delayed()
    const { h } = make(kernel, t, { store: gate.store })
    const a = adapter()
    const w = worker()
    const log = []
    h.start(
      's',
      define({
        holds: { item: { acquire: () => 'item', release() {} }, slow: a.methods },
        run: { work: w.work, progress: () => void log.push('progress'), done: () => void log.push('done') },
      }),
    )
    const show = async () => (gate.publish(), await turn())
    await show()
    await show()
    const { scope } = w.jobs[0]
    const open = deferred()
    let signal
    void scope.use('item', (_, given) => ((signal = given.signal), open.promise))
    scope.progress(1)
    w.jobs[0].resolve()
    await turn()
    assert.deepEqual([signal.aborted, scope.signal.aborted], [true, false])
    const after = track(scope.use('item', assert.fail))
    await turn()
    assert.equal(after.now, 'WORK_DROPPED')
    assert.deepEqual(log, ['progress'], 'its outcome waits for its progress to be shown')
    await show()
    await show()
    assert.deepEqual(log, ['progress', 'done'])
    open.resolve()
  })
  test(`${name}: work that lands while it waits is refused then, and nothing is called when that is ready`, async (t) => {
    const { h } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start('s', define({ holds: { item: a.methods }, run: { work: w.work, done: () => {} } }))
    await turn()
    let called = 0
    const waits = track(w.jobs[0].scope.use('item', () => called++))
    w.jobs[0].resolve()
    await turn()
    assert.equal(waits.now, 'WORK_DROPPED')
    await a.end('acquire')
    assert.deepEqual([waits.now, called], ['WORK_DROPPED', 0])
  })

  // holds: held.borrow-lifetime
  test(`${name}: a log hook of the step that takes it back finds nothing to borrow, and is told of the work first`, async (t) => {
    for (const leaves of [true, false]) {
      let hook
      const codes = []
      const { h } = make(kernel, t, { outside: { log: () => hook?.() } })
      const w = worker()
      const holds = { item: follow({ acquire: (key) => key, release() {} }) }
      h.start(
        's',
        define({
          data: { key: 'A' },
          initial: 'one',
          ...(leaves ? {} : { holds }),
          states: { one: { ...(leaves ? { holds } : {}), run: { work: w.work } }, two: {} },
          on: { ...sets, LEAVE: () => ({ at: 'two' }) },
        }),
      )
      await turn()
      hook = () => void w.jobs[0].scope.use('item', assert.fail).catch(({ code }) => codes.push(code))
      if (leaves) h.send('s', { type: 'LEAVE' })
      else set(h, { key: 'B' })
      hook = undefined
      await turn()
      assert.deepEqual(codes, [leaves ? 'WORK_DROPPED' : 'HOLD_SUPERSEDED'])
    }
  })

  // holds: held.borrow-target
  test(`${name}: what was selected only within a step is lent to nobody, though the same is selected in the end`, async (t) => {
    const { h, defects } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start(
      's',
      define({
        data: { key: 'A' },
        holds: { item: { ...a.methods, from: ['key'], args: ({ key }) => key } },
        calls: {
          given: { kind: 'many', work: w.work, args: (_input, { key }) => key },
          issued: { kind: 'many', work: w.work },
        },
        on: {
          SWITCH: (_event, { call, raise }) => {
            call('given')
            call('issued', 'A')
            raise({ type: 'BACK' })
            return { data: { key: 'B' } }
          },
          BACK: () => ({ data: { key: 'A' } }),
        },
      }),
    )
    await a.end('acquire')
    h.send('s', { type: 'SWITCH' })
    await turn()
    assert.deepEqual(
      w.jobs.map(({ input }) => input),
      ['B', 'A'],
    )
    const uses = w.jobs.map(({ scope }) => track(scope.use('item', ({ id }) => id)))
    await turn()
    assert.deepEqual(
      uses.map(({ now }) => now),
      ['HOLD_SUPERSEDED', { gave: 'A#1' }],
    )
    assert.deepEqual([a.log, defects], [['acquire A'], []])
  })

  // holds: held.borrow-lifetime
  test(`${name}: closing refuses what waits, aborts what is borrowed and releases once that is over`, async (t) => {
    const { h, defects } = make(kernel, t)
    const a = adapter()
    const b = adapter()
    const w = worker()
    h.start(
      's',
      define({
        holds: { item: a.methods, slow: b.methods },
        calls: { go: { kind: 'many', work: w.work } },
        on: { GO: (_, { call }) => call('go') },
      }),
    )
    await a.end('acquire')
    h.send('s', { type: 'GO' })
    h.send('s', { type: 'GO' })
    await turn()
    const open = deferred()
    let signal
    const borrowed = track(w.jobs[0].scope.use('item', (_, given) => ((signal = given.signal), open.promise)))
    const waits = track(w.jobs[1].scope.use('slow', assert.fail))
    await turn()
    assert.equal(signal.aborted, false)
    h.close('enough')
    assert.equal(signal.aborted, true, 'at once, and not only as its work lands')
    const later = track(w.jobs[1].scope.use('item', assert.fail))
    const settled = track(h.settled())
    for (const job of w.jobs) job.resolve()
    await turn()
    assert.deepEqual([waits.now, later.now], ['HOLD_LEFT', 'WORK_DROPPED'])
    assert.deepEqual(a.log, ['acquire undefined'])
    await b.end('acquire')
    assert.deepEqual(b.log, ['acquire undefined', 'release undefined#1'])
    await b.end('release')
    assert.equal(settled.now, 'waits')
    open.resolve(3)
    await turn()
    assert.deepEqual(a.log, ['acquire undefined', 'release undefined#1'])
    assert.deepEqual([borrowed.now, settled.now], [{ gave: 3 }, 'waits'])
    await a.end('release')
    assert.deepEqual(settled.now, { gave: undefined })
    assert.deepEqual(defects, [])
  })

  // holds: held.borrow-lifetime
  test(`${name}: closing while a release already waits for a borrow releases once`, async (t) => {
    const { h } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start('s', define({ holds: { item: a.methods }, run: { work: w.work } }))
    await a.end('acquire')
    const open = deferred()
    void w.jobs[0].scope.use('item', () => open.promise)
    void h.stop('s')
    await turn()
    h.close('enough')
    await turn()
    assert.deepEqual(a.log, ['acquire undefined'])
    open.resolve()
    w.jobs[0].resolve()
    await turn()
    assert.deepEqual(a.log, ['acquire undefined', 'release undefined#1'])
    await a.end('release')
    await h.settled()
  })

  // holds: held.borrow-lifetime
  test(`${name}: work that nobody hears any more is not an error of the program when its borrow is refused`, async (t) => {
    const loud = []
    const heard = (error) => loud.push(error)
    process.on('unhandledRejection', heard)
    t.after(() => process.off('unhandledRejection', heard))
    const { h } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start('s', define({ holds: { item: a.methods }, run: { work: w.work } }))
    await turn()
    void w.jobs[0].scope.use('item', assert.fail)
    w.jobs[0].resolve()
    await turn()
    void w.jobs[0].scope.use('item', assert.fail)
    await turn()
    assert.deepEqual(loud, [])
  })

  // holds: held.borrow-lifetime
  test(`${name}: a borrow that ends badly once its work is over is heard by whoever listens, and is loud for nobody`, async (t) => {
    const loud = []
    const heard = (error) => loud.push(error.message)
    process.on('unhandledRejection', heard)
    t.after(() => process.off('unhandledRejection', heard))
    const { h } = make(kernel, t)
    const a = adapter()
    const w = worker()
    h.start('s', define({ holds: { item: a.methods }, run: { work: w.work, done: () => {} } }))
    await a.end('acquire')
    const { use } = w.jobs[0].scope
    const stopped = (_item, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }))
    // The work fails with both still open, one of which something else listens to
    void use('item', stopped)
    const listens = track(use('item', stopped))
    w.jobs[0].reject(new Error('something else'))
    await turn()
    await turn()
    assert.deepEqual([listens.now, loud], ['Error: stopped', []])
  })

  // holds: held.borrow-lifetime
  test(`${name}: a borrow leaves no listener, wait or user behind, however it ends`, async (t) => {
    const { h } = make(kernel, t)
    const w = worker()
    let retiring
    h.start(
      's',
      define({
        holds: { item: { acquire: (_, scope) => ((retiring = scope.retiring), 'item'), release() {} } },
        run: { work: w.work },
      }),
    )
    await turn()
    const { scope } = w.jobs[0]
    for (let i = 0; i < 20; i++) await scope.use('item', () => (i % 2 ? i : Promise.reject(i))).catch(() => {})
    assert.equal(getEventListeners(retiring, 'abort').length, 0)
    assert.equal(getEventListeners(scope.signal, 'abort').length, 0)
  })

  // holds: held.borrow-lifetime
  test(`${name}: a callback runs outside any handler, even where a handler let its work ask`, async (t) => {
    const { h, defects } = make(kernel, t)
    const w = worker()
    const seen = []
    h.start(
      's',
      state()({
        data: { list: [] },
        run: { work: w.work },
        holds: (hold) => ({ item: hold({ acquire: () => 'item', release() {} }) }),
        on: {
          ASK: (_, { data }) => {
            void w.jobs[0].scope.use('item', () => {
              // What is read here is no part of the handler, whose data it may not change
              try {
                data.list.push(1)
                seen.push('changed')
              } catch {
                seen.push('refused')
              }
            })
          },
        },
      }),
    )
    await turn()
    h.send('s', { type: 'ASK' })
    await turn()
    assert.deepEqual(seen, ['refused'])
    assert.deepEqual(h.read('s').data.list, [])
    assert.deepEqual(defects, [])
  })

  // holds: held.borrow-target
  test(`${name}: an answer borrows what was selected as it was prepared, whatever its change selects`, async (t) => {
    const { h } = make(kernel, t)
    const a = adapter()
    h.start(
      's',
      define({
        data: { key: 'A' },
        holds: { item: follow(a.methods) },
        answers: {
          MOVE: {
            prepare: ({ key, again }, scope) => {
              if (again) scope.raise({ type: 'SET', data: { key: 'A' } })
              return prepared(key, { data: { key } })
            },
            work: (_, { use }) => use('item', (held) => held.id),
          },
        },
        on: sets,
      }),
    )
    await a.end('acquire')
    const same = await h.ask('s', 'MOVE', { key: 'B', again: true }).outcome
    assert.deepEqual(same, { ok: true, value: 'A#1' })
    const moved = await h.ask('s', 'MOVE', { key: 'B' }).outcome
    assert.equal(moved.ok, false)
    assert.ok(moved.failure.message.includes('another was selected'), moved.failure.message)
  })
}

// Apart, since the test runner fails a test for any rejection nobody handled
test('a borrow that fails while its work goes on is an error of the program where nobody listens, as any other', () => {
  const from = (file) => JSON.stringify(new URL(`../../${file}`, import.meta.url).href)
  const program = `
    import { define } from ${from('contract/index.ts')}
    import { core } from ${from('core/index.ts')}
    import { host } from ${from('host/index.ts')}
    import { sim } from ${from('sim/index.ts')}
    const clock = { now: () => 0, after: () => () => {} }
    const h = host({ kernel: core, clock, store: sim({ clock, later() {} }).store })
    const work = (_input, { use }) => {
      void use('item', () => Promise.reject(new Error('its own')))
      return new Promise(() => {})
    }
    h.start('s', define({ holds: { item: { acquire: () => 1, release() {} } }, run: { work } }))
  `
  const ran = spawnSync(process.execPath, ['--input-type=module', '-e', program], { encoding: 'utf8' })
  assert.equal(ran.status, 1)
  assert.match(ran.stderr, /its own/)
})
