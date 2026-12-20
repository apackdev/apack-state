// Only the store can say that the entire transaction rolled back and a retry is safe.
import { deepStrictEqual as equal, ok, rejects, strictEqual as same, throws } from 'node:assert/strict'
import { test } from 'node:test'
import { everyOrder } from '@apackdev/orderings'
import { answered, define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { CommitFailed, host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { sim } from '../../sim/index.ts'

const conflict = new Error('WRITE_CONFLICT')
const retry = { kind: 'aborted', why: conflict, retryable: true }
const clock = { now: () => 0, after: () => () => {} }
const direct = () => sim({ clock, later: (_lane, run) => run() }).store
const failure = (kind, why) => (e) => e instanceof CommitFailed && e.kind === kind && e.cause === why

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: step.replays-on-conflict
  test(name + ': a failed confirmation after commit never repeats a write, even after a safe retry', async () => {
    for (const firstAbort of [false, true]) {
      const store = direct()
      const defects = []
      let confirmations = 0
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          step(run) {
            const result = store.step(run)
            if (result.kind !== 'committed' || result.commit === 0) return result
            // A store can read back the number after COMMIT to form its verdict.
            return { kind: 'committed', commit: this.committed() }
          },
          committed() {
            if (store.committed() > 0 && ++confirmations === 1) throw conflict
            return store.committed()
          },
        },
        outside: { defect: (d) => defects.push(d.error) },
      })
      h.start(
        's',
        define({
          data: { n: 0 },
          on: {
            GO: () => {
              store.put('rows', [...(store.get('rows') ?? []), 'GO'])
              return { data: { n: 1 } }
            },
          },
        }),
      )
      if (firstAbort) store.failNext(retry)
      await rejects(h.send('s', { type: 'GO' }), failure('unknown', conflict))
      equal(
        [store.get('rows'), confirmations, h.read('s').data.n, defects, h.closed()],
        [['GO'], 1, 0, [conflict], true],
      )
    }
  })

  // holds: step.replays-on-conflict
  test(
    name + ': a fresh transaction sees new rows but reuses the delivery, input and time, publishing once',
    async (t) => {
      const orders = await everyOrder((schedule) => {
        const s = sim(schedule, { watermark: true })
        let remaining = 0,
          inside,
          saved,
          observed,
          expected,
          now = 0,
          starts = 0,
          finishes = 0
        const seen = [],
          peers = [],
          defects = [],
          steps = []
        const h = host({
          kernel,
          calls: s.calls,
          clock: { ...s.clock, now: () => ++now },
          store: {
            ...s.store,
            step(run) {
              if (remaining === 0) return s.store.step(run)
              remaining--
              s.store.failNext(retry)
              const result = s.store.step(run)
              s.store.commitBeside('n', (s.store.get('n') ?? 0) + 10)
              return result
            },
          },
          deliver(delivery, run) {
            inside = delivery
            try {
              run()
              return run()
            } finally {
              inside = undefined
            }
          },
          watch: { stepped: ({ input }) => steps.push(input.kind) },
          outside: {
            peer: (_peer, e) => peers.push([e.n, s.store.durableGet('n')]),
            defect: (d) => defects.push(d.message),
          },
        })
        h.start(
          's',
          define({
            answers: {
              READ: () => s.store.get('n') ?? 0,
              SAVE: {
                prepare(args, { now, tell }) {
                  seen.push({ args, now, inside })
                  const n = (s.store.get('n') ?? 0) + args.add
                  s.store.put('n', n)
                  tell({ peer: 'window' }, { type: 'SAVED', n })
                  return n
                },
                work(n) {
                  starts++
                  return n
                },
                done(outcome) {
                  finishes++
                  return outcome.value
                },
              },
            },
          }),
        )
        schedule.does('caller', [
          'save',
          () => {
            remaining = 2
            saved = h.ask('s', 'SAVE', { add: 1 }, { delivery: 'client' }).outcome
          },
        ])
        schedule.does('observer', [
          'read',
          () => {
            expected = saved ? 21 : 0
            observed = h.ask('s', 'READ').outcome
          },
        ])
        return async () => {
          equal(await saved, { ok: true, value: 21 })
          equal(await observed, { ok: true, value: expected })
          await h.settled()
          equal(seen.length, 3)
          for (const entry of seen) {
            same(entry.args, seen[0].args)
            equal([entry.now, entry.inside], [seen[0].now, 'client'])
          }
          equal(steps.filter((kind) => kind === 'ask').length, 2)
          equal([peers, starts, finishes, s.store.durableGet('n'), defects], [[[21, 21]], 1, 1, 21, []])
        }
      })
      ok(orders > 1)
      t.diagnostic(orders + ' orders')
    },
  )

  for (const phase of ['before', 'after']) {
    // holds: step.replays-on-conflict
    test(name + ': identity of a send queued ' + phase + ' the first kernel execution on retry', async () => {
      const store = direct()
      let pending,
        armed = false
      const item = { n: 1 }
      const seen = []
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          step(run) {
            if (!armed) return store.step(run)
            armed = false
            let result = retry
            if (phase === 'after') {
              item.n = 2
              store.failNext(retry)
              result = store.step(run)
            }
            item.n = 3
            pending = h.send('s', { type: 'SEE', item })
            item.n = 1
            return result
          },
        },
      })
      h.start(
        's',
        define({
          data: { item: null },
          on: {
            STORE: () => ({ data: { item } }),
            SEE: (e) => void seen.push(e.item),
          },
        }),
      )
      await h.send('s', { type: 'STORE' })
      const old = h.read('s').data.item
      armed = true
      await h.send('s', { type: 'STORE' })
      await pending
      // Before execution SEE advances history first. Once execution starts, SEE waits for STORE.
      equal(h.read('s').data.item, { n: 1 })
      equal(h.read('s').data.item === old, phase === 'after')
      equal(seen, [{ n: 3 }])
      item.n = 3
      await h.send('s', { type: 'SEE', item })
      equal(seen[0] === seen[1], phase === 'after')
    })
  }

  // holds: step.replays-on-conflict
  test(name + ': only a definite retryable abort spends the bounded budget', async () => {
    for (const [retries, attempts] of [
      [undefined, 4],
      [0, 1],
      [2, 3],
      [32, 33],
      [33, 1],
      [-1, 1],
      [1.5, 1],
      [Infinity, 1],
      [NaN, 1],
    ]) {
      const store = direct()
      let writes = 0,
        reads = 0
      const defects = []
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          get retries() {
            reads++
            return retries
          },
          step(run) {
            if (writes) store.failNext(retry)
            return store.step(run)
          },
        },
        outside: { defect: (d) => defects.push(d.error) },
      })
      h.start('s', define({ on: { GO: () => store.put('n', ++writes) } }))
      equal(reads, 0)
      store.failNext(retry)
      await rejects(h.send('s', { type: 'GO' }), failure('aborted', conflict))
      equal([reads, writes, h.closed(), store.get('n'), defects], [1, attempts, true, undefined, [conflict]])
    }
  })

  test(name + ': an abort before run is retryable, a commit without run never reuses a stale result', async () => {
    const store = direct()
    let calls = 0
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        step(run) {
          switch (++calls) {
            case 1:
              return retry
            case 3:
              store.failNext(retry)
              break
            case 4:
              return { kind: 'committed', commit: 0 }
          }
          return store.step(run)
        },
      },
    })
    const taken = []
    h.start('s', define({ data: { n: 0 }, on: { GO: () => ({ data: { n: 1 } }) } }), undefined, undefined, (value) =>
      taken.push(value),
    )
    equal(taken, [true])
    await rejects(h.send('s', { type: 'GO' }), { kind: 'unknown' })
    equal([calls, h.read('s').data.n, h.closed()], [4, 0, true])
  })

  test(name + ': a malformed function verdict cannot authorize replay or publication', async () => {
    for (const result of [retry, { kind: 'committed', commit: 1 }]) {
      const store = direct()
      let visits = 0
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          step(run) {
            const initial = store.step(run)
            return visits ? Object.assign(() => {}, result) : initial
          },
        },
      })
      h.start('s', define({ data: { n: 0 }, on: { GO: () => ({ data: { n: ++visits } }) } }))
      await rejects(h.send('s', { type: 'GO' }), { kind: 'unknown' })
      equal([visits, h.read('s').data.n, h.closed()], [1, 0, true])
    }
  })

  test(name + ': an ordinary abort, unknown outcome or failed commit read cannot authorize a retry', async () => {
    for (const mode of ['aborted', 'unknown', 'read']) {
      const store = direct()
      let armed = false,
        calls = 0
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          get retries() {
            throw new Error('unexpected policy read')
          },
          committed() {
            if (armed && mode === 'read') throw conflict
            return store.committed()
          },
          step(run) {
            if (!armed) return store.step(run)
            calls++
            return { kind: mode, why: conflict, retryable: mode === 'unknown' }
          },
        },
      })
      h.start('s', define({}))
      armed = true
      await rejects(h.send('s', { type: 'GO' }), failure(mode === 'aborted' ? 'aborted' : 'unknown', conflict))
      equal([calls, h.closed()], [mode === 'read' ? 0 : 1, true])
    }
  })

  test(name + ': a store loss or impossible report wins over permission to retry', async () => {
    for (const mode of ['loss', 'durable', 'during policy read']) {
      const store = direct()
      let told,
        armed = false,
        attempts = 0,
        reads = 0
      const closed = []
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          watermark: true,
          watch(w) {
            told = w
            return store.watch(w)
          },
          get retries() {
            reads++
            told.lost(0, 'disk gone')
            return 3
          },
          step(run) {
            if (!armed) return store.step(run)
            attempts++
            if (mode === 'loss') told.lost(0, 'disk gone')
            if (mode === 'durable') told.durable(99)
            return retry
          },
        },
      })
      h.onClose((why) => closed.push(why.split(':')[0]))
      h.start('s', define({}))
      armed = true
      const answer = await h.ask('s', 'SAVE').outcome
      equal(
        [attempts, reads, closed, answer.failure.kind],
        [
          1,
          mode === 'during policy read' ? 1 : 0,
          [mode === 'durable' ? 'unknown' : 'lost'],
          mode === 'durable' ? 'unconfirmed' : 'lost',
        ],
      )
    }
  })

  for (const timing of ['policy', 'commit read', 'lookup', 'before run', 'bad watermark']) {
    // holds: step.replays-on-conflict
    test(name + ': do not resolve a rolled-back send when stopped during retry ' + timing, async () => {
      let tell,
        active = false,
        attempts = 0,
        visits = 0
      const closed = [],
        rows = []
      let pending
      const store = {
        watermark: true,
        watch(w) {
          tell = w
          return () => {}
        },
        committed() {
          if (attempts === 1 && timing === 'commit read') tell.lost(0, 'disk gone')
          return rows.length
        },
        durable: () => rows.length,
        get retries() {
          if (timing === 'policy') tell.lost(0, 'disk gone')
          return 1
        },
        get step() {
          if (attempts === 1 && timing === 'lookup') tell.lost(0, 'disk gone')
          if (attempts === 1 && timing === 'bad watermark') tell.durable(9)
          return (run) => {
            pending = []
            if (active && ++attempts === 2 && timing === 'before run') tell.lost(0, 'disk gone')
            run((f) => f())
            if (attempts === 1) {
              pending = []
              return retry
            }
            rows.push(...pending)
            return { kind: 'committed', commit: rows.length }
          }
        },
      }
      const sys = runtime(kernel)({ clock, store, onDefect() {} })
      sys.onClose((why) => closed.push(why.split(':')[0]))
      const a = sys.start(
        's',
        state()({
          data: { n: 0 },
          on: {
            GO() {
              visits++
              pending.push('GO')
              return { data: { n: 1 } }
            },
          },
        }),
      )
      active = true
      const sent = sys.send(a, { type: 'GO' })
      equal([visits, rows, sys.read(a).data.n, closed], [1, [], 0, [timing === 'bad watermark' ? 'unknown' : 'lost']])
      await rejects(sent, failure('aborted', conflict))
    })
  }

  test(name + ': an insert that loses to a competing writer and only reads on retry did not write', async () => {
    const store = direct()
    const writes = []
    let armed = false
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        step(run) {
          if (!armed) return store.step(run)
          armed = false
          store.failNext(retry)
          const aborted = store.step(run)
          store.commitBeside('item', 'other')
          return aborted
        },
      },
      watch: {
        stepped({ input, wrote }) {
          if (input.kind === 'event') writes.push(wrote)
        },
      },
    })
    h.start(
      's',
      define({
        on: {
          ADD() {
            if (store.get('item') === undefined) store.put('item', 'self')
          },
          WRITE: () => {
            store.put('second', 'self')
          },
        },
      }),
    )
    armed = true
    await h.send('s', { type: 'ADD' })
    equal(store.get('item'), 'other')
    armed = true
    await h.send('s', { type: 'WRITE' })
    equal(writes, [false, true])
  })

  test(name + ': reading an older snapshot does not count as a write', async () => {
    const store = direct()
    const writes = []
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        step(run) {
          run((f) => f())
          return { kind: 'committed', commit: 0 }
        },
      },
      watch: { stepped: ({ wrote }) => writes.push(wrote) },
    })
    h.start('s', define({ on: { READ() {} } }))
    store.commitBeside('item', 'other')
    await h.send('s', { type: 'READ' })
    equal(writes, [false, false])
  })

  test(name + ': a stopped retry keeps only the last rollback until another attempt runs', async () => {
    for (const mode of ['skip', 'early abort', 'run', 'unknown', 'throw', 'lost', 'malformed']) {
      const store = direct()
      const latest = new Error('second rollback')
      const later = new Error('third attempt')
      let told,
        attempts = 0,
        visits = 0
      const h = host({
        kernel,
        clock,
        store: {
          ...store,
          watermark: true,
          watch(w) {
            told = w
            return store.watch(w)
          },
          step(run) {
            if (++attempts === 1) return store.step(run)
            // A second rollback can happen at BEGIN, without invoking the kernel.
            if (attempts === 3 && mode === 'early abort') return { ...retry, why: latest }
            if (attempts <= 3) {
              store.failNext(attempts === 2 ? retry : { ...retry, why: latest })
              return store.step(run)
            }
            if (mode === 'run') run((f) => f())
            else told.lost(0, 'disk gone')
            if (mode === 'throw') throw later
            if (mode === 'unknown') return { kind: 'unknown', why: later }
            if (mode === 'lost') return { kind: 'lost', why: later, durable: 0 }
            return { kind: 'committed', commit: mode === 'malformed' ? NaN : 0 }
          },
        },
      })
      h.start(
        's',
        define({
          data: { n: 0 },
          on: {
            GO() {
              if (++visits === 3) told.lost(0, 'disk gone')
              return { data: { n: visits } }
            },
          },
        }),
      )
      const sent = h.send('s', { type: 'GO' })
      if (mode === 'skip' || mode === 'early abort') await rejects(sent, failure('aborted', latest))
      else if (mode === 'run') await sent
      else if (mode === 'malformed') await rejects(sent, { kind: 'unknown' })
      else await rejects(sent, failure(mode === 'lost' ? 'lost' : 'unknown', later))
      const expected = mode === 'run' ? 3 : mode === 'early abort' ? 1 : 2
      equal([visits, attempts, h.closed()], [expected, 4, true])
    }
  })

  test(name + ': a conflict in done retries settlement without relaunching work or repeating its cleanup', async () => {
    for (const exhausted of [false, true]) {
      const store = direct()
      let launches = 0,
        cleanups = 0,
        settles = 0
      const defects = []
      const h = host({
        kernel,
        clock,
        store: { ...store, retries: 1 },
        outside: { defect: (d) => defects.push(d.error) },
      })
      h.start(
        's',
        state()({
          data: { n: 0 },
          answers: {
            SAVE: {
              work(_args, { defer }) {
                launches++
                defer(() => {
                  cleanups++
                  store.failNext(retry)
                })
                return 7
              },
              done(outcome) {
                settles++
                if (exhausted) store.failNext(retry)
                store.put('saved', outcome.value)
                return answered(outcome.value, { data: { n: outcome.value } })
              },
            },
          },
        }),
      )
      const answer = await h.ask('s', 'SAVE').outcome
      await h.settled()
      equal([launches, cleanups, settles], [1, 1, 2])
      equal(
        [h.closed(), answer.ok, answer.failure?.kind, defects],
        exhausted ? [true, false, 'unconfirmed', [conflict]] : [false, true, undefined, []],
      )
      equal([h.read('s').data.n, store.get('saved')], exhausted ? [0, undefined] : [7, 7])
    }
  })

  test(name + ': an exhausted ask closes behind the earlier confirmed prefix', async () => {
    const store = sim({ clock, later: (_lane, run) => run() }, { watermark: true }).store
    const ends = [],
      defects = []
    let fail = false,
      attempts = 0
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        retries: 1,
        sync() {},
        step(run) {
          if (!fail) return store.step(run)
          attempts++
          store.failNext(retry)
          const result = store.step(run)
          if (attempts === 2) store.sync()
          return result
        },
      },
      watch: { ended: (to) => ends.push(to) },
      outside: { defect: (d) => defects.push(d.error) },
    })
    h.start(
      's',
      define({
        data: { n: 0 },
        answers: {
          SAVE: (n) => {
            store.put('n', n)
            return answered(n, { data: { n } })
          },
        },
      }),
    )
    const first = h.ask('s', 'SAVE', 1, { from: 'first' }).outcome
    equal(h.read('s').data.n, 0)
    fail = true
    const second = h.ask('s', 'SAVE', 2, { from: 'second' }).outcome
    equal(await first, { ok: true, value: 1 })
    equal((await second).failure.kind, 'unconfirmed')
    equal(
      [ends, attempts, store.get('n'), h.read('s').data.n, defects, h.closed()],
      [['first', 'second'], 2, 1, 1, [conflict], true],
    )
  })

  test(name + ': an aborted attempt cannot run again through its old transaction callback', async () => {
    const store = direct()
    let saved,
      retries = 0
    const visits = []
    const h = host({
      kernel,
      clock,
      store: {
        ...store,
        step(run) {
          if (!retries) return store.step(run)
          if (retries++ === 1) {
            saved = run
            store.failNext(retry)
          } else {
            throws(() => saved((fn) => fn()), /only once/)
          }
          return store.step(run)
        },
      },
    })
    h.start('s', define({ on: { GO: () => void visits.push('run') } }))
    retries = 1
    await h.send('s', { type: 'GO' })
    throws(() => saved((fn) => fn()), /only once/)
    equal(visits, ['run', 'run'])
  })

  // holds: host.delivery-wraps-its-steps
  test(name + ': reentering a delivery while the handler runs cannot duplicate it', async () => {
    let saved,
      visits = 0,
      attempted = false
    const h = host({
      kernel,
      clock,
      store: direct(),
      deliver(_delivery, run) {
        saved = run
        return run()
      },
    })
    h.start(
      's',
      define({
        answers: {
          SAVE: () => {
            visits++
            if (!attempted) {
              attempted = true
              try {
                saved()
              } catch {
                /* already running */
              }
            }
            return 42
          },
        },
      }),
    )
    equal(await h.ask('s', 'SAVE', undefined, { delivery: 'client' }).outcome, { ok: true, value: 42 })
    equal(visits, 1)
  })

  test(name + ': a retained delivery callback cannot reopen a failed transaction', async () => {
    const store = direct()
    let saved,
      visits = 0,
      fail = false,
      readings = 0
    const h = host({
      kernel,
      clock: {
        ...clock,
        now() {
          if (fail) {
            readings++
            throw conflict
          }
          return 0
        },
      },
      store: {
        ...store,
        step(run) {
          try {
            return store.step(run)
          } catch (error) {
            if (error !== conflict) throw error
            fail = false
            return retry
          }
        },
      },
      deliver(_delivery, run) {
        saved ??= run
        return run()
      },
    })
    h.start('s', define({ answers: { SAVE: () => ++visits } }))
    fail = true
    equal(await h.ask('s', 'SAVE', undefined, { delivery: 'client' }).outcome, { ok: true, value: 1 })
    throws(saved, (e) => e === conflict)
    equal([visits, readings], [1, 1])
  })
}
