// What only a host can hold, on the simulated host: the driver a runtime is, over a store, a clock and calls a
// schedule runs, under every order their parts can land in. Each test is run with every kernel there is.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok, rejects } from 'node:assert'
import { test } from 'node:test'
import { everyOrder, replay, sample } from '@apackdev/orderings'
import { answered, define } from '../../contract/index.ts'
import { CommitFailed, host } from '../../host/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

const kernels = [
  ['the reference', reference],
  ['core', core],
]

/** A clock that counts what it was asked for: every timer set, and each one that ran or was taken back. */
const counting = (clock) => {
  const timers = { set: 0, ran: 0, back: 0 }
  return {
    timers,
    clock: {
      now: clock.now,
      elapsed: clock.elapsed,
      after: (ms, run, purpose, target) => {
        timers.set += 1
        let over = false
        const cancel = clock.after(
          ms,
          () => {
            if (over) return
            over = true
            timers.ran += 1
            run()
          },
          purpose,
          target,
        )
        return () => {
          if (over) return
          over = true
          timers.back += 1
          cancel()
        }
      },
    },
  }
}

/**
 * A system with something outside, which `has` names: a thing held, a timer set, the work of an ask in flight, or a
 * view followed. It is closed at any point: by a stop, or by its store losing the commit `loses`. It gives what
 * must hold at rest, which gives what there was outside.
 */
const outside =
  (kernel, { loses, has }) =>
  (schedule) => {
    const s = sim(schedule, { watermark: true, ...(loses === undefined ? {} : { loses }) })
    const { clock, timers } = counting(s.clock)
    const did = []
    const views = { followed: 0, stopped: 0 }
    const ends = new Map()
    const h = host({
      kernel,
      store: s.store,
      clock,
      calls: s.calls,
      outside: {
        view: () => {
          views.followed += 1
          let stopped = false
          return () => {
            ok(!stopped, 'a view is stopped once')
            stopped = true
            views.stopped += 1
          }
        },
      },
      watch: { ended: (to, outcome) => void ends.set(to, [...(ends.get(to) ?? []), outcome]) },
    })
    const held = {
      h: { acquire: () => (did.push('acquire'), 'held'), release: (what) => void did.push(`release ${what}`) },
    }
    const state = define({
      data: { n: 0 },
      ...(has === 'held' ? { holds: held } : {}),
      arms: { t: { after: 5, expired: () => {} } },
      ...(has === 'view' ? { follows: { rows: { feature: 'f', view: 'v', updated: () => {} } } } : {}),
      on: {
        ARM: (_event, { arm }) => arm('t'),
        PUT: (_event, { data }) => (s.store.put('n', data.n + 1), { data: { n: data.n + 1 } }),
      },
      answers: {
        SAVE: {
          work: (input) => input,
          done: (outcome, { data }) => (s.store.put('saved', data.n), outcome.ok ? outcome.value : 'failed'),
        },
      },
    })
    h.start('s', state)
    const asks = []
    const ask = (name, from) => void asks.push({ from, asking: h.ask('s', name, from, { from }) })
    const puts = ['puts', () => h.send('s', { type: 'PUT' })]
    if (has === 'timer') schedule.does('user', ['arms', () => h.send('s', { type: 'ARM' })], puts)
    else if (has === 'work') {
      schedule.does('asker', ['saves', () => ask('SAVE', 'one')])
      // With a loss, a put is what is lost, so that the ask is one no step that was dropped had answered
      if (loses !== undefined) schedule.does('user', puts)
    } else if (has === 'view') {
      schedule.does('user', puts)
      if (loses !== undefined) schedule.does('asker', ['saves', () => ask('SAVE', 'one')])
    } else schedule.does('user', puts)
    if (loses === undefined) schedule.does('system', ['stops', () => h.close('it was stopped')])
    return async () => {
      const settled = new Map()
      for (const { from, asking } of asks) settled.set(from, await asking.outcome)
      ok(h.closed(), 'the gate closed')
      for (const [id, flown] of s.works) {
        ok(flown.ended, `work ${id} has ended at rest`)
        ok(h.signal(id) === undefined || h.signal(id).aborted, `the signal of work ${id} is aborted`)
      }
      for (const [id, kept] of s.holds) {
        ok(!kept.owed, `nothing of hold ${id} is on its way at rest`)
        ok(h.signal(id) === undefined || h.signal(id).aborted, `the signal of hold ${id} is aborted`)
      }
      const acquired = did.filter((what) => what === 'acquire').length
      equal(
        did,
        acquired === 0 ? [] : ['acquire', 'release held'],
        'what was acquired is released, once, with what it gave',
      )
      equal(timers.ran + timers.back, timers.set, 'every timer that was set expired or was taken back')
      equal(views.stopped, views.followed, 'every view that was followed is stopped, once')
      const kind = loses === undefined ? 'unconfirmed' : 'lost'
      let byHost = 0
      for (const { from } of asks) {
        const outcome = settled.get(from)
        const told = ends.get(from) ?? []
        equal(told, [outcome], `${from} is ended once, and told how`)
        // One that no answer that left had ended is ended by the host, as the kind the close was
        if (!outcome.ok) {
          equal(outcome.failure.kind, kind, `${from} ends as ${kind}: ${outcome.failure.message}`)
          if (outcome.failure.message.startsWith('the system')) byHost += 1
        }
      }
      return { held: acquired, timer: timers.back, view: views.followed, work: byHost }
    }
  }

for (const [name, kernel] of kernels) {
  for (const has of ['held', 'timer', 'work', 'view']) {
    for (const loses of [undefined, 1]) {
      const closes = loses === undefined ? 'a stop' : 'a store that loses a commit'
      // holds: gate.closed-gives-back
      // holds: gate.closed-ends-asks
      test(`${name}: ${closes} gives back a ${has} and ends every ask, whenever it comes`, async (t) => {
        let reached = 0
        const orders = await everyOrder((schedule) => {
          const rest = outside(kernel, { loses, has })(schedule)
          return async () => {
            if ((await rest())[has] > 0) reached += 1
          }
        })
        ok(orders > 1, `it ran ${orders} order`)
        // A scenario that never had the thing outside when the gate closed would hold the claim of nothing
        ok(reached > 0, `in no order was there a ${has} for the close to give back`)
        t.diagnostic(`${orders} orders, ${reached} with a ${has} the close gave back`)
      })
    }
  }
}

/**
 * A system that calls back everything a host is given, with each callback throwing when `throws`. It gives what
 * left, as the kinds of its outputs in order, and what it came to.
 */
const calling = (kernel, schedule, throws) => {
  const s = sim(schedule)
  const called = []
  const left = []
  const fail = (what) => {
    called.push(what)
    if (throws) throw new Error(`${what} threw`)
  }
  const h = host({
    kernel,
    store: s.store,
    clock: s.clock,
    calls: s.calls,
    outside: {
      peer: () => fail('peer'),
      view: (_feature, _view, _args, rows) => {
        schedule.later({ label: 'view' }, () => rows([1]))
        fail('view')
        return () => fail('unview')
      },
      defect: () => fail('defect'),
      trace: () => fail('trace'),
      log: () => fail('log'),
      fault: () => fail('fault'),
    },
    watch: { leaves: (output) => void left.push(output.kind) },
  })
  h.subscribe(() => fail('subscriber'))
  const state = define({
    data: { n: 0, rows: 0 },
    initial: 'a',
    follows: { rows: { feature: 'f', view: 'v', updated: (rows) => ({ data: { rows: rows.length } }) } },
    on: {
      PUT: (_event, { data, tell }) => (tell({ peer: 'window' }, { type: 'PUT' }), { data: { n: data.n + 1 } }),
      BAD: () => {
        throw new Error('the handler failed')
      },
    },
    answers: {
      SAVE: {
        work: (input, { progress }) => (progress('half'), input),
        done: (outcome) => outcome.ok && outcome.value,
      },
    },
    states: { a: {} },
  })
  h.start('s', state)
  const asking = h.ask('s', 'SAVE', 'asked', { progress: () => fail('progress') })
  schedule.does(
    'user',
    ['puts', () => h.send('s', { type: 'PUT' })],
    ['sends what fails', () => h.send('s', { type: 'BAD' })],
    ['sends what nothing takes', () => h.send('s', { type: 'NOPE' })],
    ['puts again', () => h.send('s', { type: 'PUT' })],
  )
  return async () => {
    const outcome = await asking.outcome
    const stopped = await h.stop()
    return { called, left, outcome, stopped, data: h.read('s')?.data, faults: h.faults.length, idle: h.idle() }
  }
}

for (const [name, kernel] of kernels) {
  // holds: host.callbacks-contained
  test(`${name}: a callback that throws ends no step early and keeps nothing behind it from leaving`, async (t) => {
    const every = ['peer', 'view', 'unview', 'defect', 'trace', 'log', 'subscriber', 'progress', 'fault']
    const seen = new Set()
    const orders = await everyOrder((schedule) => {
      // The same order twice, on the same schedule: one whose callbacks throw, and one whose callbacks do not
      const quiet = calling(kernel, schedule, false)
      return async () => {
        const told = await quiet()
        for (const what of told.called) seen.add(what)
        equal(told.faults, 0, 'with no callback throwing there is no fault')
        equal(told.outcome, { ok: true, value: 'asked' }, 'the ask is answered')
      }
    })
    const loud = await everyOrder((schedule) => {
      const rest = calling(kernel, schedule, true)
      return async () => {
        const told = await rest()
        equal(told.outcome, { ok: true, value: 'asked' }, 'the ask is answered all the same')
        equal(told.data, undefined, 'and the system stops when it is stopped')
        ok(told.idle, 'with nothing owed')
        const thrown = told.called.filter((what) => what !== 'fault').length
        equal(told.faults, thrown, 'every throw is a fault, kept and told')
        equal(told.called.filter((what) => what === 'fault').length, thrown, 'and one that tells of a fault may throw')
      }
    })
    equal(loud, orders, 'throwing changes no order there is to take')
    equal(
      [...seen].toSorted(),
      every.filter((what) => what !== 'fault').toSorted(),
      'every callback there is was called',
    )
    // What left, order for order, is the same whether or not the callbacks throw
    const lefts = async (throws) => {
      const all = []
      await everyOrder((schedule) => {
        const rest = calling(kernel, schedule, throws)
        return async () => void all.push((await rest()).left.join(' '))
      })
      return all
    }
    equal(await lefts(true), await lefts(false), 'and what leaves is the same, order for order')
    t.diagnostic(`${orders} orders`)
  })

  // holds: log.carries-no-payload
  test(`${name}: what ties one system’s step to another’s names the system and the step, and nothing they said`, async (t) => {
    const orders = await everyOrder((schedule) => {
      const logs = { a: [], b: [] }
      const ties = []
      const answers = []
      const one = sim(schedule)
      // b's steps write, and leave only once its store is durable past them
      const two = sim(schedule, { watermark: true })
      const b = host({
        kernel,
        name: 'b',
        store: two.store,
        clock: two.clock,
        calls: two.calls,
        outside: { log: (step, from) => void logs.b.push({ number: step.number, from }) },
      })
      const a = host({
        kernel,
        name: 'a',
        store: one.store,
        clock: one.clock,
        calls: one.calls,
        outside: {
          log: (step, from) => void logs.a.push({ number: step.number, from }),
          peer: (peer, event, tie) => {
            ties.push(tie)
            if (peer === 'b') b.send('t', event, tie)
            else answers.push(b.ask('t', 'GET', { secret: 'asked' }, { caused: tie }).outcome)
          },
        },
      })
      b.start(
        't',
        define({
          data: { got: null },
          on: { TOLD: (event) => (two.store.put('got', event.secret), { data: { got: event.secret } }) },
          answers: { GET: () => ({ secret: 'answered' }) },
        }),
      )
      a.start(
        's',
        define({
          on: {
            TELL: (_event, { tell }) => tell({ peer: 'b' }, { type: 'TOLD', secret: 'told' }),
            ASK: (_event, { tell }) => tell({ peer: 'asks b' }, { type: 'ANY' }),
          },
        }),
      )
      schedule.does(
        'user',
        ['tells', () => a.send('s', { type: 'TELL' })],
        ['asks', () => a.send('s', { type: 'ASK' })],
      )
      schedule.does('other', ['sends b its own', () => b.send('t', { type: 'TOLD', secret: 'own' })])
      return async () => {
        equal(
          (await Promise.all(answers)).map((outcome) => outcome.ok && outcome.value),
          [{ secret: 'answered' }],
          'b answers',
        )
        equal(ties.length, 2, 'a sent b an event and an ask')
        for (const tie of ties) {
          equal(Reflect.ownKeys(tie).toSorted(), ['step', 'system'], 'a tie holds a system and a step, and no more')
          equal(
            [typeof tie.system, typeof tie.step, Object.isFrozen(tie)],
            ['string', 'number', true],
            'as text and a number',
          )
          ok(!JSON.stringify(tie).includes('secret'), 'and nothing of an event, an ask’s arguments or an answer')
        }
        const sent = logs.a.filter(({ number }) => ties.some((tie) => tie.step === number))
        equal(
          ties.map(({ system }) => system),
          ['a', 'a'],
          'it names the system that sent',
        )
        equal(sent.length, 2, 'and a step that system logged')
        const caused = logs.b.filter(({ from }) => from !== undefined).map(({ from }) => from)
        equal(
          caused.toSorted((x, y) => x.step - y.step),
          ties.toSorted((x, y) => x.step - y.step),
          'b logs each step a caused with its tie',
        )
        equal(logs.b.filter(({ from }) => from === undefined).length, logs.b.length - 2, 'and its own steps with none')
        equal(
          logs.a.every(({ from }) => from === undefined),
          true,
          'as a does all of its',
        )
      }
    })
    ok(orders > 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })
}

for (const [name, kernel] of kernels) {
  // holds: publish.reentry-waits
  test(`${name}: what a callback sends while a step’s outputs leave is taken once they have all left`, async (t) => {
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      const seen = []
      let sent = 0
      const again = () => {
        if (sent < 3) h.send('s', { type: 'PUT', by: `callback ${(sent += 1)}` })
      }
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        outside: { peer: again },
        watch: {
          stepped: ({ input, outputs }) =>
            void seen.push({ step: input.event?.by ?? input.kind, outputs: outputs.length }),
          leaves: () => void seen.push('left'),
        },
      })
      h.subscribe(again)
      const state = define({
        data: { n: 0 },
        on: {
          PUT: (_event, { data, tell }) => (tell({ peer: 'window' }, { type: 'PUT' }), { data: { n: data.n + 1 } }),
        },
      })
      h.start('s', state)
      schedule.does('user', ['puts', () => h.send('s', { type: 'PUT', by: 'user' })])
      schedule.does('other', ['puts', () => h.send('s', { type: 'PUT', by: 'other' })])
      return () => {
        equal(sent, 3, 'the callbacks sent while outputs were leaving')
        equal(h.read('s')?.data, { n: 5 }, 'and every one of them was taken')
        // Each step is followed by all of its outputs leaving, before the next step is taken
        const expected = []
        for (const entry of seen) {
          if (entry === 'left') continue
          expected.push(entry, ...Array.from({ length: entry.outputs }, () => 'left'))
        }
        equal(seen, expected, 'no step is taken while the outputs of another are leaving')
        const order = seen.filter((entry) => entry !== 'left').map(({ step }) => step)
        equal(
          order.filter((step) => step.startsWith('callback')),
          ['callback 1', 'callback 2', 'callback 3'],
          'and what was sent is taken in the order it was sent',
        )
      }
    })
    ok(orders > 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })

  // holds: publish.rows-before-messages
  test(`${name}: a window is sent a step’s rows before its message, whenever the store confirms`, async (t) => {
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule, { watermark: true })
      const window = []
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        outside: { peer: (_peer, event) => void window.push(['message', event.n]) },
      })
      h.subscribe((refs) => {
        if (refs.includes('s')) window.push(['rows', h.read('s')?.data.n ?? 0])
      })
      const state = define({
        data: { n: 0 },
        on: {
          PUT: (_event, { data, tell }) => {
            s.store.put('n', data.n + 1)
            tell({ peer: 'window' }, { type: 'CHANGED', n: data.n + 1 })
            return { data: { n: data.n + 1 } }
          },
        },
      })
      h.start('s', state)
      schedule.does('user', ['puts', () => h.send('s', { type: 'PUT' })], ['puts', () => h.send('s', { type: 'PUT' })])
      schedule.does('other', ['puts', () => h.send('s', { type: 'PUT' })])
      return () => {
        const messages = window.filter(([what]) => what === 'message').map(([, n]) => n)
        equal(messages, [1, 2, 3], 'every message was sent, in the order of its steps')
        let rows = 0
        for (const [what, n] of window) {
          if (what === 'rows') rows = Math.max(rows, n)
          else ok(rows >= n, `message ${n} was sent when the window had been sent rows only to ${rows}`)
        }
      }
    })
    ok(orders > 1, `it ran ${orders} orders`)
    t.diagnostic(`${orders} orders`)
  })

  for (const loses of [undefined, 2]) {
    const store = loses === undefined ? 'a store that confirms late' : 'a store that loses a commit'
    // holds: gate.readers-see-what-left
    // holds: publish.coherent
    test(`${name}: on ${store} a reader is given the last step that left, and none held or dropped`, async (t) => {
      let behind = 0
      const orders = await everyOrder((schedule) => {
        const s = sim(schedule, { watermark: true, ...(loses === undefined ? {} : { loses }) })
        const puts = []
        let h
        const check = () => {
          if (h === undefined) return
          const left = puts.filter((commit) => commit <= s.store.durable()).length
          equal(h.read('s')?.data.n ?? 0, left, 'a reader is given every put the store is durable past, and no other')
          equal(h.snapshot()['s']?.data.n ?? 0, left, 'and a snapshot is of the same step')
          if ((h.ahead('s')?.data.n ?? 0) > left) behind += 1
        }
        h = host({
          kernel,
          store: s.store,
          clock: s.clock,
          calls: s.calls,
          watch: {
            stepped: ({ input, commit }) => void (input.kind === 'event' && puts.push(commit)),
            after: check,
          },
        })
        const state = define({
          data: { n: 0 },
          on: { PUT: (_event, { data }) => (s.store.put('n', data.n + 1), { data: { n: data.n + 1 } }) },
        })
        h.start('s', state)
        schedule.does(
          'user',
          ['puts', () => h.send('s', { type: 'PUT' })],
          ['puts', () => h.send('s', { type: 'PUT' })],
          ['puts', () => h.send('s', { type: 'PUT' })],
        )
        return () => {
          check()
          equal(h.closed(), loses !== undefined, 'the gate closes only for a loss')
          equal(h.read('s')?.data.n, loses === undefined ? 3 : loses - 1, 'at rest a reader has all that was kept')
        }
      })
      ok(orders > 1, `it ran ${orders} order`)
      // Were the reader never behind the kernel, showing what the kernel holds would pass
      ok(behind > 0, 'in no order was a step held while a reader looked')
      t.diagnostic(`${orders} orders`)
    })
  }

  // holds: gate.closed-gives-back
  test(`${name}: a system closed while a stop is under way ends the stop, and gives back what it held once`, async (t) => {
    let late = 0
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule, { watermark: true })
      const did = []
      let out = 0
      let working = 0
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        // Count the scheduler's callbacks separately. Close can revoke a queued
        // job or take over a release before its acknowledgement is delivered.
        calls: (what, id, job, landed) => (
          (out += 1),
          s.calls(what, id, job, (how) => ((out -= 1), what === 'work' && (working = 0), landed(how)))
        ),
      })
      h.start(
        's',
        define({
          holds: {
            h: {
              acquire: () => (did.push('acquire'), 'held'),
              release: async (value) => {
                did.push(`release ${value}`)
                await schedule.work('cleanup', undefined)
                did.push('returned')
              },
            },
          },
          run: { work: () => ((working = 1), 'ran') },
        }),
      )
      let stopped
      let atRest
      schedule.does(
        'user',
        ['stops the state', () => void h.stop('s').then((gaveUp) => (stopped = gaveUp))],
        ['closes', () => h.close('closed')],
        [
          'waits',
          () =>
            void h.settled().then(() => {
              if (out) late++
              atRest = {
                calls: [...did],
                // Work the close found unbegun never begins, whenever its scheduler gets to it
                work: working,
                holds: [...s.holds.values()].filter((h) => h.owed).length,
              }
            }),
        ],
      )
      return async () => {
        await h.settled()
        await new Promise((resolve) => setImmediate(resolve))
        ok(stopped !== undefined, 'the stop has ended, though the system closed under it')
        equal(out, 0, 'all scheduler callbacks eventually land')
        equal(atRest, { calls: did, work: 0, holds: 0 }, 'no adapter, cleanup or work is still owed at settlement')
        equal(did, did.length ? ['acquire', 'release held', 'returned'] : [], 'every acquired handle returned once')
      }
    })
    ok(late > 0, 'included a revoked scheduler callback after actual settlement')
    ok(orders > 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })

  // holds: gate.closed-ends-asks
  test(`${name}: an asker that has gone aborts its work, and what work asks of a closed system ends at once`, async (t) => {
    let gone = 0
    let asked = 0
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const signals = []
      let asks
      h.start(
        's',
        define({
          answers: {
            SLOW: {
              work: (_input, { signal, ask }) => (signals.push(signal), (asks = ask), 'done'),
              done: () => 'done',
            },
            NOW: () => 'now',
          },
        }),
      )
      const asking = h.ask('s', 'SLOW', undefined, { from: 'me' })
      let twice
      try {
        h.ask('s', 'NOW', undefined, { from: 'me' })
      } catch (error) {
        twice = error.message
      }
      schedule.does('asker', ['goes', () => asking.gone()])
      schedule.does('system', ['closes', () => h.close('closed')])
      return async () => {
        const outcome = await asking.outcome
        await h.settled()
        await new Promise((resolve) => setImmediate(resolve))
        equal(twice, "me has an ask open, and a name is one open ask's", 'a second ask under a name is refused')
        // In some orders its work has landed and answered before the asker goes or the system closes
        if (!outcome.ok) {
          ok(
            signals.every((signal) => signal.aborted),
            'the work of an ask whose asker went, or whose system closed, is told to stop',
          )
        }
        if (asks !== undefined) {
          asked += 1
          const late = await asks('s', 'NOW', undefined)
          equal([late.ok, late.failure?.kind], [false, 'unconfirmed'], 'what work asks after the close ends as it was')
        }
        if (outcome.failure?.kind === 'gone') gone += 1
      }
    })
    ok(gone > 0 && asked > 0, `in ${gone} orders the asker went first, and in ${asked} its work asked after the close`)
    ok(orders > 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })

  // holds: publish.reads-are-stable
  test(`${name}: an unchanged state reads as the same value, and a snapshot lists its states by name`, () => {
    const store = {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    }
    const h = host({ kernel, store, clock: { now: () => 0, after: () => () => {} } })
    const counts = define({
      data: { n: 0 },
      initial: 'low',
      states: { low: { on: { UP: () => ({ at: 'high' }) } }, high: {} },
      arms: { t: { after: 5, expired: () => {} }, k: { each: true, after: 5, expired: () => {} } },
      on: {
        ADD: (_event, { data }) => ({ data: { n: data.n + 1 } }),
        SAME: () => {},
        ARM: (_event, { arm }) => arm('t'),
        KEY: (_event, { arm }) => arm('k', undefined, 'a'),
        SWAP: (_event, { arm, disarm }) => {
          disarm('k', 'a')
          arm('k', undefined, 'b')
        },
      },
    })
    const names = ['zeta', 'alpha', 'pack/m10', 'pack/m9', 'b', '10', '2', 'ä', 'Z', '4294967295', '4294967294', '01']
    for (const ref of names) h.start(ref, counts)
    equal(
      Object.keys(h.snapshot()),
      ['2', '10', '4294967294', '01', '4294967295', 'Z', 'alpha', 'b', 'pack/m10', 'pack/m9', 'zeta', 'ä'],
      'array indices first and in their order, then the rest in code-unit order',
    )
    const before = h.read('alpha')
    ok(before === h.read('alpha') && before === h.snapshot().alpha, 'read twice, and listed, it is one value')
    h.send('b', { type: 'ADD' })
    h.send('alpha', { type: 'SAME' })
    ok(before === h.read('alpha'), 'and still that value once another state has changed and it has not')
    h.send('alpha', { type: 'UP' })
    const moved = h.read('alpha')
    ok(moved !== before && moved === h.read('alpha'), 'a state that moved reads as another value, the same each time')
    equal([before.at, moved.at, moved.data.n], ['low', 'high', 0], 'at where it went')
    h.send('alpha', { type: 'ADD' })
    const added = h.read('alpha')
    ok(added !== moved && added.data !== moved.data, 'and one whose data changed as another again')
    equal([moved.data.n, added.data.n, added === h.snapshot().alpha], [0, 1, true])
    h.send('alpha', { type: 'ARM' })
    const armed = h.read('alpha')
    ok(armed !== added && armed.data === added.data, 'and one whose timer was set, its data as it was, as another')
    equal(
      [added.armed.t, armed.armed.t, armed === h.read('alpha') && armed === h.snapshot().alpha],
      [false, true, true],
    )
    h.send('alpha', { type: 'KEY' })
    const keyed = h.read('alpha')
    ok(keyed !== armed && keyed === h.read('alpha'), 'a timer set for a key reads as another value, the same each time')
    h.send('alpha', { type: 'SAME' })
    ok(keyed === h.read('alpha'), 'and still once a step has changed nothing of it')
    h.send('alpha', { type: 'SWAP' })
    const swapped = h.read('alpha')
    equal(
      [swapped !== keyed, { ...keyed.armed.k }, { ...swapped.armed.k }],
      [true, { a: true }, { b: true }],
      'one whose keys are others, as many as before, reads as another value',
    )
  })

  // holds: publish.reads-are-stable
  test(`${name}: a state whose keys in flight changed their order alone reads as another value`, () => {
    const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
    const h = host({ kernel, store: s.store, clock: { now: () => 0, after: () => () => {} }, calls: s.calls })
    const keyed = define({
      data: {},
      arms: { t: { each: true, after: 5, expired: () => {} } },
      calls: { c: { kind: 'each', whenPending: 'restart', work: () => new Promise(() => {}) } },
      on: {
        ARM: (event, { arm }) => arm('t', undefined, event.key),
        CALL: (event, { call }) => call('c', undefined, event.key),
      },
    })
    for (const [type, under, which] of [
      ['ARM', 'armed', 't'],
      ['CALL', 'pending', 'c'],
    ]) {
      const ref = type.toLowerCase()
      // A key is in the order it was last called or set in, so one done anew moves behind the others
      const keys = (value) => Object.keys(value[under][which])
      h.start(ref, keyed)
      h.send(ref, { type, key: 'a' })
      h.send(ref, { type, key: 'b' })
      const before = h.read(ref)
      equal(keys(before), ['a', 'b'])
      h.send(ref, { type, key: 'b' })
      ok(h.read(ref) === before, `${type}: the last key done anew moves nothing, so it is the same value`)
      h.send(ref, { type, key: 'a' })
      equal(keys(h.read(ref)), ['b', 'a'], `${type}: a reader is shown the order there is now`)
      equal(keys(h.snapshot()[ref]), ['b', 'a'], `${type}: and so is a snapshot`)
      ok(h.read(ref) !== before && h.read(ref) === h.read(ref), `${type}: as another value, the same each time`)
    }
  })

  // holds: host.store-runs-step
  // holds: step.input-names-its-state
  test(`${name}: a step that failed to commit is a defect that names the state it was for`, async () => {
    // A child whose exit runs in the step that leaves its starter, and is logged before the handler that left it
    const kid = define({ data: {}, exit: () => {} })
    const orders = define({
      data: {},
      initial: 'open',
      states: {
        open: {
          starts: { kid: { state: kid } },
          setup: ({ arm }) => arm('t'),
          arms: { t: { after: 5, expired: () => ({ at: 'shut' }) } },
          run: { work: () => 'worked', done: () => ({ at: 'shut' }) },
          on: { GO: () => ({ at: 'shut' }) },
          answers: { SAVE: () => 1 },
        },
        shut: {},
      },
    })
    // Work with nothing to run once it settles, and a timer that reads again: steps that run no handler, and log none
    const silent = define({ data: {}, run: { work: () => {} } })
    const polls = define({
      data: {},
      loads: { l: { work: () => {}, done: () => {}, every: { ms: 5, first: 'after' } } },
    })
    const inputs = {
      start: [orders, (h) => h.start('orders', orders)],
      event: [orders, (h) => void h.send('orders', { type: 'GO' }).catch(() => {})],
      ask: [orders, (h) => void h.ask('orders', 'SAVE', {})],
      stop: [orders, (h) => void h.stop('orders')],
      expired: [orders, (_h, now) => now.expire()],
      settled: [orders, (_h, now) => now.settle()],
      'settled with no done': [silent, (_h, now) => now.settle()],
      'expired with no handler': [polls, (_h, now) => now.expire()],
      // Of every state, or every state of an owner, and so of none
      'stop of all': [orders, (h) => void h.stop()],
      drain: [orders, (h) => void h.drain('shop')],
    }
    for (const [what, [state, input]] of Object.entries(inputs)) {
      for (const when of ['before the step ran', 'once the step had run']) {
        const defects = []
        const now = {}
        let failing = false
        let commit = 0
        const why = new Error('disk full')
        const h = host({
          kernel,
          store: {
            watermark: false,
            step: (run) => {
              if (!failing) return (run((unit) => unit()), { kind: 'committed', commit: ++commit })
              if (when === 'once the step had run') run((unit) => unit())
              return { kind: 'aborted', why }
            },
            committed: () => commit,
            durable: () => commit,
            watch: () => () => {},
          },
          clock: { now: () => 0, after: (_ms, run) => ((now.expire = run), () => {}) },
          calls: (_what, _id, job, landed) => {
            now.settle = () => landed({ ok: true, value: job() })
          },
          outside: { defect: (defect) => void defects.push(defect) },
        })
        if (what !== 'start') h.start('orders', state, undefined, 'shop')
        equal(defects, [])
        failing = true
        input(h, now)
        await Promise.resolve()
        const ofNone = what === 'stop of all' || what === 'drain'
        equal(
          defects,
          [
            {
              message: `step ${what.split(' ')[0]} commit aborted: disk full`,
              ...(ofNone ? {} : { ref: 'orders' }),
              error: why,
            },
          ],
          `${what}, ${when}`,
        )
      }
    }
  })

  // holds: host.store-runs-step
  test(`${name}: what a store gives back for a step is read once, and a step it cannot be read of has failed`, async () => {
    const why = new Error('disk full')
    const thrown = new Error('it cannot be read')
    // Each field reads once and then says otherwise, and `UNREAD` throws
    const UNREAD = Symbol('unread')
    const result = (fields) => {
      const reads = {}
      const given = {}
      for (const [field, value] of Object.entries(fields)) {
        const get = () => {
          reads[field] = (reads[field] ?? 0) + 1
          if (value === UNREAD) throw thrown
          return reads[field] === 1 ? value : 'read again'
        }
        Object.defineProperty(given, field, { get, enumerable: true })
      }
      return { given, reads }
    }
    const unclean = 'the store did not commit the step cleanly'
    // What it gives back, how the step then ended, and why where that is not what it gave
    const cases = [
      [{ kind: 'committed', commit: 2 }, 'committed'],
      [{ kind: 'aborted', why }, 'aborted', why],
      [{ kind: 'unknown', why }, 'unknown', why],
      [{ kind: 'lost', durable: 1, why }, 'lost', why],
      [{ kind: UNREAD }, 'unknown', thrown],
      [{ kind: 'committed', commit: UNREAD }, 'unknown', thrown],
      [{ kind: 'lost', durable: UNREAD, why }, 'unknown', thrown],
      // How it ended is known without its why
      [{ kind: 'aborted', why: UNREAD }, 'aborted', thrown],
      [{ kind: 'unknown', why: UNREAD }, 'unknown', thrown],
      [{ kind: 'lost', durable: 1, why: UNREAD }, 'lost', thrown],
      [{ kind: 'committed', commit: Number.NaN }, 'unknown', unclean],
      [{ kind: 'committed', commit: '2' }, 'unknown', unclean],
      [{ kind: 'done' }, 'unknown', unclean],
      [null, 'unknown', 'the store gave back no step outcome'],
      [undefined, 'unknown', 'the store gave back no step outcome'],
      ['committed', 'unknown', 'the store gave back no step outcome'],
    ]
    const state = define({ data: { n: 0 }, on: { ADD: (_event, { data }) => ({ data: { n: data.n + 1 } }) } })
    for (const [fields, kind, cause] of cases) {
      const what = JSON.stringify(fields, (_key, value) => (typeof value === 'symbol' ? 'unread' : value))
      const { given, reads } =
        fields !== null && typeof fields === 'object' ? result(fields) : { given: fields, reads: {} }
      const defects = []
      let failing = false
      const h = host({
        kernel,
        store: {
          watermark: false,
          step: (run) => (run((unit) => unit()), failing ? given : { kind: 'committed', commit: 1 }),
          committed: () => 1,
          durable: () => 1,
          watch: () => () => {},
        },
        clock: { now: () => 0, after: () => () => {} },
        outside: { defect: (defect) => void defects.push(defect) },
      })
      h.start('s', state)
      failing = true
      const sent = await h.send('s', { type: 'ADD' }).then(
        () => 'committed',
        (error) => {
          ok(error instanceof CommitFailed, `${what}: it is said to have failed to commit, and not ${error}`)
          equal(typeof cause === 'string' ? error.cause.message : error.cause, cause, `${what}: and why`)
          return error.kind
        },
      )
      const failed = kind !== 'committed'
      equal(
        [sent, h.closed(), defects.length, h.read('s').data.n],
        [kind, failed, failed ? 1 : 0, failed ? 0 : 1],
        `${what}: a step that failed leaves one defect, a closed system and what a reader saw`,
      )
      if (kind === 'aborted' || kind === 'unknown') equal(defects[0].ref, 's', `${what}: the defect names its state`)
      for (const [field, times] of Object.entries(reads)) equal(times, 1, `${what}: ${field} is read once`)
    }
  })

  // holds: host.stop-settles-its-own
  test(`${name}: of two stops of the same thing, each settles as it finishes and with what it gave up`, async () => {
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    for (const ref of ['s', '', undefined]) {
      let release
      const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
      const h = host({ kernel, store: s.store, clock: { now: () => 0, after: () => () => {} } })
      const slow = define({
        data: {},
        answers: { SAVE: { work: () => new Promise((resolve) => (release = resolve)) } },
      })
      h.start(ref ?? 's', slow)
      void h.ask(ref ?? 's', 'SAVE', {})
      await turn()
      const settled = []
      const first = h.stop(ref).then((gaveUp) => void settled.push(['first', gaveUp.length]))
      const second = h.stop(ref).then((gaveUp) => void settled.push(['second', gaveUp.length]))
      await turn()
      equal(settled, [], 'both wait for the work the first dropped')
      release()
      await Promise.all([first, second])
      equal(
        settled,
        [
          ['first', 1],
          ['second', 0],
        ],
        'and only the first says that it gave the answer up',
      )
      equal(await h.stop(ref), [], 'one with nothing owed settles at once')
    }
  })

  // holds: host.stop-settles-its-own
  test(`${name}: a stop of the state at the empty address does not settle a stop of everything`, async () => {
    const releases = new Map()
    const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
    const h = host({
      kernel,
      store: s.store,
      clock: { now: () => 0, after: () => () => {} },
    })
    const holds = (ref) =>
      define({
        data: {},
        holds: {
          h: { acquire: () => ref, release: () => new Promise((resolve) => releases.set(ref, () => resolve())) },
        },
      })
    h.start('', holds(''))
    h.start('slow', holds('slow'))
    await new Promise((resolve) => setImmediate(resolve))
    const settled = []
    const one = h.stop('').then(() => void settled.push('the one'))
    const all = h.stop().then(() => void settled.push('all'))
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    await turn()
    equal(settled, [], 'both wait for what is held')
    releases.get('')()
    await turn()
    equal(settled, ['the one'], 'the state at the empty address has stopped, and the slow one has not')
    releases.get('slow')()
    await Promise.all([one, all])
    equal(settled, ['the one', 'all'])

    // The other way round: everything is asked to stop first
    h.start('', holds(''))
    h.start('slow', holds('slow'))
    await turn()
    settled.length = 0
    const every = h.stop().then(() => void settled.push('all'))
    const again = h.stop('').then(() => void settled.push('the one'))
    await turn()
    equal(settled, [], 'the state was already stopped, and its own stop waits for what it held all the same')
    releases.get('')()
    await turn()
    equal(settled, ['the one'], 'and for nothing the other state holds')
    releases.get('slow')()
    await Promise.all([every, again])
    equal(settled, ['the one', 'all'])
  })

  // holds: host.stop-settles-its-own
  test(`${name}: a stop asked for while an earlier one waits for a release that hangs waits for it too`, async () => {
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    for (const [first, second] of [
      [undefined, undefined],
      ['s', 's'],
      ['s', undefined],
      [undefined, 's'],
    ]) {
      const what = `${first ?? 'everything'}, then ${second ?? 'everything'}`
      const clock = { now: () => 0, after: () => () => {} }
      const h = host({ kernel, store: sim({ later: () => {}, clock }).store, clock })
      let release
      const held = { acquire: () => 'h', release: () => new Promise((resolve) => (release = resolve)) }
      h.start('s', define({ data: {}, holds: { h: held } }))
      await turn()
      const told = []
      const waits = [h.stop(first), h.stop(second)].map((stop, at) => stop.then((gaveUp) => told.push([at, gaveUp])))
      await turn()
      const none = h.stop('nowhere').then((gaveUp) => told.push(['none', gaveUp]))
      await none
      equal(told, [['none', []]], `${what}: both wait, and a stop of what never ran does not`)
      release()
      await Promise.all(waits)
      equal(
        told.slice(1),
        [
          [0, []],
          [1, []],
        ],
        `${what}: they settle in the order they were asked for`,
      )
      equal(await h.stop(), [], `${what}: and nothing is left to wait for`)
    }
  })

  // holds: gate.sync-bounds
  test(`${name}: a stop that has finished ends its own time bound, while a stop of another still waits`, async () => {
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    const timers = new Set()
    const clock = { now: () => 0, after: (_ms, run) => (timers.add(run), () => timers.delete(run)) }
    const s = sim({ later: () => {}, clock }, { watermark: true })
    const defects = []
    const h = host({
      kernel,
      // It says how far it is durable and cannot be asked to be more so
      store: { ...s.store, sync: undefined },
      clock,
      outside: { defect: ({ message }) => void defects.push(message) },
    })
    h.start('slow', define({ data: {}, run: { work: () => new Promise(() => {}) } }))
    h.start('quick', define({ data: {} }))
    s.store.sync()
    await turn()
    let one = false
    void h.stop('slow').then(() => (one = true))
    const other = h.stop('quick')
    s.store.sync()
    await other
    equal([one, defects], [false, []], 'the stop of the other had nothing to wait for')

    // An ordinary wait is warned of at the soft bound, where a stop would have closed the system
    h.start('next', define({ data: {} }))
    void h.send('next', { type: 'NONE' })
    s.store.put('k', 1)
    h.start('other', define({ data: {}, setup: () => void s.store.put('k', 2) }))
    ok(timers.size > 0, 'something waits to be durable')
    for (const run of Array.from(timers)) run()
    equal([h.closed(), defects.length], [false, 1], 'it is warned of and the system stays open')
    h.close('done')
  })

  // holds: gate.closed-gives-back
  test(`${name}: a system closed while stops and drains wait settles every one of them`, async () => {
    const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
    const h = host({ kernel, store: s.store, clock: { now: () => 0, after: () => () => {} } })
    const slow = define({ data: {}, run: { work: () => new Promise(() => {}) } })
    h.start('s', slow, undefined, 'shop')
    h.start('t', slow)
    await new Promise((resolve) => setImmediate(resolve))
    const waits = [h.stop('s'), h.drain('shop'), h.drain('shop'), h.stop()]
    h.close('done')
    equal(await Promise.all(waits), [[], [], [], []], 'each ends, and says it gave up nothing')
    equal(await Promise.all([h.stop(), h.drain('shop')]), [[], []], 'and so does one asked for after')
  })

  // holds: host.stop-settles-its-own
  test(`${name}: a stop that nobody waits for settles nobody's`, async () => {
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    // One the host makes itself, for a state started again that may not run, and ones given to it as inputs
    const unwaited = {
      'a run refused': (h, plain) => h.start('s', plain),
      'an input': (h) => h.input({ kind: 'stop', ref: 's' }),
      'an input with the first token': (h) => h.input({ kind: 'stop', ref: 's', request: 1 }),
      'an input for everything with it': (h) => h.input({ kind: 'stop', request: 1 }),
    }
    for (const [what, stops] of Object.entries(unwaited)) {
      let release
      let refuses = false
      const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
      const h = host({
        kernel,
        store: s.store,
        clock: { now: () => 0, after: () => () => {} },
        outside: { runs: (refs) => (refuses ? refs : undefined) },
      })
      h.start('s', define({ data: {}, run: { work: () => new Promise((resolve) => (release = resolve)) } }))
      h.start('t', define({ data: {} }))
      await turn()
      let settled = false
      const stopped = h.stop('s').then(() => void (settled = true))
      refuses = true
      stops(h, define({ data: {} }))
      await turn()
      equal([settled, h.read('s')], [false, undefined], `${what}: the stop still waits for the work it dropped`)
      equal(h.read('t') === undefined, what.includes('everything'), `${what}: and it stops what it names alone`)
      release()
      await stopped
    }
  })

  // holds: host.stop-settles-its-own
  test(`${name}: each drain settles as itself, and one given as an input settles nobody's`, async () => {
    const turn = () => new Promise((resolve) => setImmediate(resolve))
    const slow = (releases) =>
      define({ data: {}, answers: { SAVE: { work: () => new Promise((resolve) => releases.push(resolve)) } } })
    for (const token of [{}, { request: 1 }, { request: 2 }]) {
      const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
      const h = host({ kernel, store: s.store, clock: { now: () => 0, after: () => () => {} } })
      const releases = []
      h.start('s', slow(releases), undefined, 'o')
      void h.ask('s', 'SAVE', {})
      await turn()
      // The one given as an input is first, so what the state had in flight is given up by it and not by either after
      h.input({ kind: 'drain', owner: 'o', ...token })
      const told = []
      const waits = [h.drain('o'), h.drain('o')].map((drain, at) => drain.then((gaveUp) => told.push([at, gaveUp])))
      await turn()
      equal(told, [], 'both wait for the work that was dropped')
      releases[0]()
      await Promise.all(waits)
      equal(
        told,
        [
          [0, []],
          [1, []],
        ],
        'and neither is given what the input gave up',
      )
      h.close('done')
    }

    // One that has finished but has not left yet, for the store is not durable, is not the end of one asked for since
    const s = sim(
      { later: () => {}, clock: { now: () => 0, after: () => () => {} } },
      { watermark: true, syncAnswer: { kind: 'never' } },
    )
    const h = host({ kernel, store: s.store, clock: { now: () => 0, after: () => () => {} } })
    h.start('x', define({ data: {}, setup: () => void s.store.put('k', 1) }))
    h.input({ kind: 'drain', owner: 'o' })
    h.start('s', define({ data: {}, run: { work: () => new Promise(() => {}) } }), undefined, 'o')
    let settled = false
    const waits = h.drain('o').then(() => (settled = true))
    await turn()
    s.store.sync()
    await turn()
    equal([settled, h.idle()], [false, false], 'the drain waits for the work of the state started before it')
    h.close('done')
    await waits
  })

  // holds: gate.sync-bounds
  for (const [what, ends] of [
    ['a stop given as an input', (h) => h.input({ kind: 'stop' })],
    ['a stop of one state', (h) => void h.stop('first')],
  ])
    test(`${name}: ${what} leaves the time bound of a later wait as it is`, async () => {
      let now = 0
      let watcher
      const alarms = new Set()
      const clock = {
        now: () => now,
        elapsed: () => now,
        after: (ms, run) => {
          const alarm = { at: now + ms, run }
          alarms.add(alarm)
          return () => alarms.delete(alarm)
        },
      }
      const until = (then) => {
        for (const alarm of alarms) {
          if (alarm.at > then) continue
          now = alarm.at
          alarms.delete(alarm)
          alarm.run()
        }
        now = then
      }
      const s = sim({ later: () => {}, clock }, { watermark: true, syncAnswer: { kind: 'never' } })
      const defects = []
      const h = host({
        kernel,
        clock,
        store: { ...s.store, watch: (given) => ((watcher = given), () => {}), sync: () => {} },
        sync: { softMs: 10, hardMs: 30 },
        outside: { defect: ({ message }) => void defects.push(message) },
      })
      let stopped = false
      let ran = 0
      h.subscribe(() => {
        if (stopped) return
        stopped = true
        ends(h)
        h.start('next', define({ data: {}, setup: () => void s.store.put('k', 2), answers: { ASK: () => ++ran } }))
      })
      h.start('first', define({ data: {}, exit: () => void s.store.put('k', 1) }))
      until(12)
      equal(defects.length, 1, 'it is warned of at the soft bound')
      watcher.durable(1)
      let refused
      void h.ask('next', 'ASK', {}).outcome.then(({ failure }) => (refused = failure?.kind))
      await new Promise((resolve) => setImmediate(resolve))
      equal([refused, ran, h.closed()], ['unavailable', 0, false], 'past it no ask is taken')
      until(30)
      equal([h.closed(), defects.length], [true, 2], 'and at the hard bound the system closes, with one more defect')
    })

  // holds: host.faults-bounded
  test(`${name}: every fault is told and the latest hundred alone are kept`, () => {
    const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
    const told = []
    const h = host({
      kernel,
      store: s.store,
      clock: { now: () => 0, after: () => () => {} },
      outside: { fault: (error) => void told.push(error.message) },
    })
    h.start('s', define({ data: { n: 0 }, on: { ADD: (_event, { data }) => ({ data: { n: data.n + 1 } }) } }))
    let thrown = 0
    h.subscribe(() => {
      throw new Error(`fault ${++thrown}`)
    })
    const all = []
    for (let n = 1; n <= 250; n++) {
      h.send('s', { type: 'ADD' })
      all.push(`fault ${n}`)
      if (n === 100)
        equal(
          h.faults.map((error) => error.message),
          all,
          'a hundred are all kept',
        )
    }
    equal(told, all, 'each is told, in order')
    equal(
      h.faults.map((error) => error.message),
      all.slice(-100),
      'and the latest are the ones kept',
    )
  })

  test(`${name}: a snapshot needs an address map only when states share data`, (t) => {
    const { store, clock } = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
    const data = Object.freeze({ n: 0 })
    const shared = {
      ...kernel,
      read: (config, ref) => Object.freeze({ ...kernel.read(config, ref), data }),
    }
    const h = host({ kernel: shared, store, clock })
    t.after(() => h.close('done'))
    const state = define({ data })
    for (const ref of ['s', 't', 'u']) h.start(ref, state)

    // Count allocations only during synchronous reads, outside the steps themselves.
    const maps = t.mock.method(globalThis, 'Map')
    const first = h.read('s')
    const alone = maps.mock.callCount()
    const second = h.read('t')
    const sharedCount = maps.mock.callCount()
    const third = h.read('u')
    const again = [h.read('u'), h.read('t'), h.read('s')]
    const total = maps.mock.callCount()
    maps.mock.restore()
    equal([alone, sharedCount, total], [0, 1, 1])
    ok(first !== second && first !== third && second !== third)
    ok(again[0] === third && again[1] === second && again[2] === first)
  })

  // holds: publish.reads-are-stable
  test(`${name}: a state that moves reads as another value though its kernel keeps its data`, () => {
    // A kernel may hand out one data object for as long as the fields hold what they did, a move included
    const kept = new Map()
    const keeping = (value) => {
      if (value === undefined) return undefined
      const key = JSON.stringify(value.data)
      if (!kept.has(key)) kept.set(key, value.data)
      return Object.freeze({ ...value, data: kept.get(key) })
    }
    const keeps = {
      ...kernel,
      read: (config, ref) => keeping(kernel.read(config, ref)),
      snapshot: (config) =>
        Object.fromEntries(Object.entries(kernel.snapshot(config)).map(([ref, value]) => [ref, keeping(value)])),
    }
    const store = {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    }
    const h = host({ kernel: keeps, store, clock: { now: () => 0, after: () => () => {} } })
    const moves = define({
      data: { n: 0 },
      initial: 'low',
      states: { low: { on: { UP: () => ({ at: 'high' }) } }, high: { on: { DOWN: () => ({ at: 'low' }) } } },
    })
    h.start('s', moves)
    const low = h.read('s')
    h.send('s', { type: 'UP' })
    const high = h.read('s')
    ok(high.data === low.data, 'the kernel kept the data through the move')
    ok(high !== low && high.at === 'high', 'and the state that moved reads as another value')
    ok(high === h.read('s') && high === h.snapshot().s, 'the same each time it is read or listed')
    h.send('s', { type: 'DOWN' })
    const back = h.read('s')
    ok(back !== high && back.at === 'low' && back === h.read('s'), 'and back where it was, another again')
    // Two states the kernel hands one data object are still two values, each kept for its own state
    h.start('t', moves)
    h.send('t', { type: 'UP' })
    const there = h.read('t')
    ok(there.data === back.data && there.at === 'high', 'the kernel hands both states one data object')
    ok(h.read('s') === back && h.read('t') === there && h.read('s') === back, 'and each reads as its own value')
    equal([h.snapshot().s === back, h.snapshot().t === there], [true, true], 'as it does when listed')
    // A state started again from another definition, at the same place and with the same data object
    h.start('u', define({ calls: { a: { kind: 'single', work: () => {} } } }))
    const one = h.read('u')
    h.stop('u')
    h.start('u', define({ calls: { a: { kind: 'single', work: () => {} }, b: { kind: 'single', work: () => {} } } }))
    const two = h.read('u')
    ok(two.data === one.data && two.at === one.at, 'the kernel hands the second the first one’s data object')
    equal([two !== one, Object.keys(two.pending)], [true, ['a', 'b']], 'and it reads as another value, with its names')
    // The same names, one each way: a call for each key shows a table, and one for no key does not
    const keyed = define({ calls: { a: { kind: 'each', work: () => {} } } })
    const single = define({ calls: { a: { kind: 'single', work: () => {} } } })
    h.start('v', keyed)
    const byKey = h.read('v')
    h.stop('v')
    h.start('v', single)
    const byNone = h.read('v')
    h.stop('v')
    h.start('v', keyed)
    const again = h.read('v')
    equal(
      [byNone !== byKey, byNone.pending.a, again !== byNone, { ...again.pending.a }],
      [true, false, true, {}],
      'and so does one whose name is declared another way',
    )
  })

  test(`${name}: an ask handed in to a host that has stopped holds no name`, async () => {
    const store = {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    }
    const h = host({ kernel, store, clock: { now: () => 0, after: () => () => {} } })
    h.start('s', define({ answers: { NOW: () => 'now' } }))
    h.close('closed')
    h.input({ kind: 'ask', to: 's', name: 'NOW', args: undefined, from: 'x' })
    h.input({ kind: 'ask', to: 's', name: 'NOW', args: undefined, from: 'x' })
    const late = await h.ask('s', 'NOW', undefined, { from: 'x' }).outcome
    equal(
      [late.ok, late.failure?.kind, late.failure?.message],
      [false, 'unconfirmed', 'the system has stopped'],
      'an ask under that name ends as any does of a host that has stopped',
    )
  })

  test(`${name}: a name the host makes for an ask is one no open ask has`, async (t) => {
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      let launched
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        watch: {
          stepped: ({ outputs }) => void (launched ??= outputs.find((output) => output.kind === 'launch')?.work),
        },
      })
      h.start(
        's',
        define({
          answers: {
            WAIT: { work: () => 'waited', done: (outcome) => outcome.ok && outcome.value },
            INNER: {
              work: async (_input, { ask }) => (await ask('s', 'NOW', undefined)).value,
              done: (outcome) => outcome.ok && outcome.value,
            },
            NOW: () => 'now',
          },
        }),
      )
      // Askers that chose the names the host would make next, and hold them open
      const first = h.ask('s', 'WAIT', undefined, { from: 'ask 1' })
      const unnamed = h.ask('s', 'NOW')
      const inner = h.ask('s', 'INNER', undefined, { from: 'inner' })
      const held = h.ask('s', 'WAIT', undefined, { from: `work ${launched + 1} ask 1` })
      return async () => {
        const outcomes = await Promise.all([first, unnamed, inner, held].map((asking) => asking.outcome))
        equal(
          outcomes.map((outcome) => outcome.ok && outcome.value),
          ['waited', 'now', 'now', 'waited'],
          'each ask ends with its own answer: the one given no name, and the one its work made',
        )
      }
    })
    ok(orders > 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })

  test(`${name}: a name whose asker has gone is that ask’s until its answer can no longer leave`, async () => {
    /** A store that is durable when the check says, or as it commits. */
    const manual = (watermark) => {
      let commit = 0
      let dirty = false
      let durable = 0
      const watchers = new Set()
      return {
        store: {
          watermark,
          step: (run) => {
            dirty = false
            run((u) => ((dirty = true), u()))
            if (dirty) {
              dirty = false
              commit += 1
            }
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => (watermark ? durable : commit),
          watch: (told) => (watchers.add(told), () => watchers.delete(told)),
        },
        flush: (upTo = commit) => {
          durable = upTo
          for (const told of watchers) told.durable(durable)
        },
      }
    }
    const echo = define({
      data: { n: 0 },
      answers: {
        NOW: (args, { data }) => answered(args, { data: { n: data.n + 1 } }),
        WAIT: { work: () => new Promise(() => {}), done: () => 'never' },
      },
    })
    const clock = { now: () => 0, after: () => () => {} }
    const value = async (asking) => {
      const outcome = await asking.outcome
      return outcome.ok ? outcome.value : outcome.failure.kind
    }
    const refusal = (run) => {
      try {
        run()
        return 'taken'
      } catch (error) {
        return error.message
      }
    }
    const held = 'x gave up an ask whose answer may yet leave, and a name is that ask’s until it cannot'.replace(
      '’',
      "'",
    )

    const { store, flush } = manual(true)
    const ended = []
    const h = host({ kernel, store, clock, watch: { ended: (to) => void ended.push(to) } })
    h.start('s', echo)
    flush()
    // Its step has committed, and its answer waits for the store, behind an earlier one
    const before = h.ask('s', 'NOW', 'before', { from: 'before' })
    const upTo = store.committed()
    const old = h.ask('s', 'NOW', 'old', { from: 'x' })
    old.gone()
    equal(await value(old), 'gone', 'an ask whose asker has gone ends as gone')
    equal(
      refusal(() => h.ask('s', 'NOW', 'new', { from: 'x' })),
      held,
      'its name is not given again while its answer is held',
    )
    // A name nothing asked under is kept by nobody, whoever says its asker went
    h.input({ kind: 'asker-gone', from: 'q' })
    const never = h.ask('s', 'NOW', 'never asked', { from: 'q' })
    // and one whose ask has no answer to leave is kept as long, since the kernel may not have been told yet
    const idle = h.ask('s', 'WAIT', undefined, { from: 'w' })
    idle.gone()
    flush(upTo)
    equal(await value(before), 'before', 'the store is durable to the step before')
    equal(
      [refusal(() => h.ask('s', 'NOW', 'new', { from: 'x' })), refusal(() => h.ask('s', 'NOW', 'new', { from: 'w' }))],
      [held, held.replace('x', 'w')],
      'and each name is kept, as what was given up after it is not durable',
    )
    // The store is durable to the step that told the kernel the last asker had gone, and no further
    flush()
    const free = h.ask('s', 'NOW', 'free', { from: 'w' })
    // An asker that names nothing is given a name no ask has, open or given up
    const first = h.ask('s', 'NOW', 'first', { from: 'ask 1' })
    const unnamed = h.ask('s', 'NOW', 'unnamed', { progress: () => {} })
    flush()
    equal(
      [await value(first), await value(unnamed), await value(never)],
      ['first', 'unnamed', 'never asked'],
      'each ends with its own answer',
    )
    equal(await value(free), 'free', 'and the name with no answer to leave was given again as the store caught up')
    const again = h.ask('s', 'NOW', 'new', { from: 'x' })
    flush()
    equal(await value(again), 'new', 'once it has left the name is given again, and ends with its own answer')
    equal(ended.filter((to) => to === 'x').length, 2, 'the answer that was given up left, to nobody')

    // Where nothing is held, the name is free as its asker goes: on a store that is durable to its last commit
    const waits = h.ask('s', 'WAIT', undefined, { from: 'x' })
    flush()
    waits.gone()
    equal(await value(waits), 'gone')
    const after = h.ask('s', 'NOW', 'after', { from: 'x' })
    flush()
    equal(await value(after), 'after', 'a name whose ask had no answer to leave is given again at once')
    // and on one that holds nothing back
    const plain = manual(false)
    const g = host({ kernel, store: plain.store, clock })
    g.start('s', echo)
    g.ask('s', 'WAIT', undefined, { from: 'x' }).gone()
    equal(await value(g.ask('s', 'NOW', 'next', { from: 'x' })), 'next', 'as on a store that holds nothing back')

    // An asker that goes while outputs leave is told to the kernel after them, and its name is kept from when it went
    const late = manual(true)
    const during = []
    let goes
    const k = host({
      kernel,
      store: late.store,
      clock,
      watch: {
        ended: (to) => {
          if (to !== 'after' || during.length > 0) return
          // Its answer has left, with one after it, and the kernel is still to be told its asker went
          during.push(refusal(() => k.ask('s', 'NOW', 'during', { from: 'x' })))
        },
      },
    })
    k.start('s', echo)
    late.flush()
    k.subscribe(() => goes?.())
    k.ask('s', 'NOW', 'earlier', { from: 'earlier' })
    const went = k.ask('s', 'NOW', 'went', { from: 'x' })
    k.ask('s', 'NOW', 'after', { from: 'after' })
    goes = () => (went.gone(), (goes = undefined))
    late.flush()
    equal([await value(went), during], ['gone', [held]], 'so an ask under it is refused though its answer has left')
    const next = k.ask('s', 'NOW', 'next', { from: 'x' })
    late.flush()
    equal(await value(next), 'next', 'and once the kernel was told, the name is given again and ends with its own')
    // What is handed in as an input is held to the names as an ask is
    const holder = k.ask('s', 'WAIT', undefined, { from: 'h' })
    equal(
      refusal(() => k.input({ kind: 'ask', to: 's', name: 'NOW', args: 'raw', from: 'h' })),
      'h has an ask, and a name is one ask’s until its answer can no longer leave'.replace('’', "'"),
      'an ask handed in under a name that has one is refused',
    )
    k.input({ kind: 'asker-gone', from: 'h' })
    equal(await value(holder), 'gone', 'and an asker said to have gone has its ask end as gone, whoever said it')
    late.flush()
    // One closed before the kernel was told keeps no name
    const last = k.ask('s', 'NOW', 'last', { from: 'x' })
    goes = () => (k.close(), last.gone(), (goes = undefined))
    late.flush()
    equal(
      [await value(last), await value(k.ask('s', 'NOW', 'closed', { from: 'x' }))],
      ['gone', 'unconfirmed'],
      'a system closed as an asker went ends an ask under its name as it ends any',
    )

    // Inputs handed in while outputs leave wait their turn, and are held to the names from when they are handed in
    let turn
    g.subscribe(() => turn?.())
    const got = {}
    turn = () => {
      turn = undefined
      // An asker said to have gone under a name nothing asked under gives up no ask made after it
      g.input({ kind: 'asker-gone', from: 'm' })
      got.mine = g.ask('s', 'NOW', 'mine', { from: 'm' })
      g.input({ kind: 'ask', to: 's', name: 'NOW', args: 'raw', from: 'r' })
      got.second = refusal(() => g.input({ kind: 'ask', to: 's', name: 'NOW', args: 'again', from: 'r' }))
      got.asked = refusal(() => g.ask('s', 'NOW', 'asked', { from: 'r' }))
    }
    await value(g.ask('s', 'NOW', 'turn'))
    const taken = 'r has an ask, and a name is one ask’s until its answer can no longer leave'.replace('’', "'")
    equal(
      [await value(got.mine), got.second, got.asked],
      ['mine', taken, 'r has an ask open, and a name is one open ask’s'.replace('’', "'")],
      'an ask ends with its own answer, and a name an input claimed is refused to a second input and to an ask',
    )

    // A system closed while a name is kept ends the ask that is open
    h.ask('s', 'WAIT', undefined, { from: 'y' }).gone()
    const open = h.ask('s', 'NOW', 'open', { from: 'z' })
    h.close('the check closed it')
    equal(await value(open), 'unconfirmed', 'as its close ends any')
    g.close()
  })

  test(`${name}: work that was dropped asks no peer, and an ask given up as it is made is given up once it can be`, async () => {
    const store = {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    }
    const clock = { now: () => 0, after: () => () => {} }
    const tick = () => new Promise((resolve) => setImmediate(resolve))
    const asked = []
    const went = []
    const ends = []
    let closes
    const h = host({
      kernel,
      store,
      clock,
      outside: {
        ask: (_peer, name) => {
          asked.push(name)
          // The system is closed by what is asked, before the host has a way to say the asker has gone
          closes?.()
          return () => void went.push(name)
        },
      },
    })
    let dropped
    h.start(
      's',
      define({
        answers: {
          LATE: {
            work: async (_input, { ask, signal }) => {
              await new Promise((resolve) => (dropped = () => signal.aborted && resolve()))
              ends.push(await ask({ peer: 'far' }, 'LATE', undefined))
            },
          },
          CLOSED: {
            work: async (_input, { ask }) => {
              // Once it has waited it asks outside any step, so what closes the system as it is asked closes it then
              await Promise.resolve()
              ends.push(await ask({ peer: 'far' }, 'CLOSED', undefined))
            },
            done: () => 'never',
          },
        },
      }),
    )
    const asking = h.ask('s', 'LATE')
    await tick()
    asking.gone()
    await tick()
    dropped()
    await tick()
    equal([asked, ends.map((end) => end.failure?.kind)], [[], ['abandoned']], 'work that was dropped asks nobody')
    closes = () => h.close('closed')
    void h.ask('s', 'CLOSED')
    await tick()
    await tick()
    equal([asked, went], [['CLOSED'], ['CLOSED']], 'an ask given up while it was being made is given up, once')
    equal(ends[1]?.failure?.kind, 'unconfirmed', 'and ends as its system did')
    // What listens to a signal runs once its work is no longer live, and work that has ended has no signal left
    const heard = []
    const fired = []
    const lone = []
    let waits
    const listens = host({ kernel, store, clock, outside: { ask: (_peer, name) => (heard.push(name), () => {}) } })
    listens.start(
      's',
      define({
        holds: {
          kept: {
            acquire: (_input, { signal }) => void signal.addEventListener('abort', () => fired.push('hold')),
            release: () => {},
          },
        },
        answers: {
          HANG: {
            work: (_input, { ask, signal }) => {
              signal.addEventListener(
                'abort',
                () => void ask({ peer: 'far' }, 'CANCEL', undefined).then((end) => lone.push(end)),
              )
              return new Promise(() => {})
            },
          },
          QUICK: {
            work: (n, { signal }) => (signal.addEventListener('abort', () => fired.push(n)), n),
            done: (outcome) => outcome.value,
          },
          WAITS: {
            work: async (_input, { ask }) => {
              await new Promise((resolve) => (waits = resolve))
              lone.push(await ask({ peer: 'far' }, 'AFTER', undefined))
            },
            done: () => 'never',
          },
        },
      }),
    )
    const hangs = listens.ask('s', 'HANG')
    equal((await listens.ask('s', 'QUICK', 1).outcome).value, 1)
    await tick()
    hangs.gone()
    await tick()
    equal([heard, lone.map((end) => end.failure?.kind)], [[], ['abandoned']], 'a listener of dropped work asks nobody')
    void listens.ask('s', 'WAITS')
    await tick()
    listens.close('closed')
    equal(fired, [], 'and work that ended and what was acquired are told nothing as their system closes')
    waits()
    await tick()
    equal(
      [heard, lone[1]?.failure?.kind],
      [[], 'unconfirmed'],
      'work that asks once its system has closed ends as it did',
    )
    // A host given no way to ask a peer
    const alone = host({ kernel, store, clock })
    const said = []
    alone.start(
      's',
      define({
        answers: {
          FAR: { work: (_input, { ask }) => ask({ peer: 'far' }, 'GET', undefined), done: (outcome) => outcome.value },
        },
      }),
    )
    said.push(await alone.ask('s', 'FAR').outcome)
    equal(said[0].value?.failure?.kind, 'unavailable', 'has no peer that answers: one that is asked is unavailable')
  })

  // holds: work.asks-a-peer
  // holds: answer.done-while-active
  test(`${name}: work told to end as its asker left keeps what it asked of a peer for as long as a done waits for it`, async (t) => {
    const tick = () => new Promise((resolve) => setImmediate(resolve))
    /** Asks a peer first, and once that has ended asks it more. */
    const work = async (_input, { ask, signal }) => {
      signal.addEventListener('abort', () => heard.push('told to end'))
      const first = await ask({ peer: 'far' }, 'FIRST', undefined)
      heard.push(first.ok ? first.value : first.failure.kind)
      const more = await ask({ peer: 'far' }, 'MORE', undefined)
      heard.push(more.ok ? more.value : more.failure.kind)
      return 'worked'
    }
    let heard
    const begin = async () => {
      heard = []
      const asked = new Map()
      let commit = 0
      const h = host({
        kernel,
        store: {
          watermark: false,
          step: (run) => (run((u) => u()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => commit,
          watch: () => () => {},
        },
        clock: { now: () => 0, after: () => () => {} },
        outside: {
          ask: (_peer, name, _args, done) => {
            asked.set(name, done)
            return () => void heard.push(`${name} given up`)
          },
        },
      })
      t.after(() => h.close('test ended'))
      h.start(
        's',
        define({
          initial: 'on',
          states: {
            on: {
              answers: {
                KEPT: { work, done: (outcome) => void heard.push(`done: ${outcome.ok && outcome.value}`) },
                PLAIN: { work },
              },
              on: { LEAVE: () => ({ at: 'off' }) },
            },
            off: {},
          },
        }),
      )
      const ask = async (what) => {
        const asking = h.ask('s', what)
        await tick()
        equal([...asked.keys()], ['FIRST'])
        asking.gone()
        await tick()
      }
      return { h, asked, ask }
    }

    const kept = await begin()
    await kept.ask('KEPT')
    equal(heard, ['told to end'], 'its done waits for it still, so what it asked goes on')
    kept.asked.get('FIRST')({ ok: true, value: 'one' })
    await tick()
    kept.asked.get('MORE')({ ok: true, value: 'two' })
    await tick()
    equal(heard, ['told to end', 'one', 'two', 'done: worked'], 'it hears the answer, can ask more, and its done runs')

    const left = await begin()
    await left.ask('KEPT')
    left.h.send('s', { type: 'LEAVE' })
    await tick()
    equal(heard, ['told to end', 'FIRST given up', 'abandoned', 'abandoned'], 'until the state its done is in is left')

    const plain = await begin()
    await plain.ask('PLAIN')
    equal(
      heard,
      ['FIRST given up', 'told to end', 'abandoned', 'abandoned'],
      'with no done nobody waits for it, so what it asked is given up at once, and it asks nothing more',
    )
  })

  // holds: work.asks-a-peer
  test(`${name}: what work asks of a peer ends once, and is given up once where the peer had not answered`, async (t) => {
    const tally = { answered: 0, gaveUp: 0, late: 0 }
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      const asked = []
      const went = []
      const ends = []
      // What the peer answered, once it had been asked: each answer is the count of them
      const said = []
      let told
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        name: 'here',
        outside: {
          ask: (peer, name, args, done, tie) => {
            asked.push([peer, name, args, tie])
            told = done
            return () => void went.push(name)
          },
        },
      })
      h.start(
        's',
        define({
          answers: {
            FAR: {
              work: async (_input, { ask }) => {
                const end = await ask({ peer: 'far' }, 'GET', 1)
                ends.push(end)
                return end
              },
              done: (outcome) => outcome.ok && outcome.value,
            },
          },
        }),
      )
      const asking = h.ask('s', 'FAR')
      schedule.does(
        'peer',
        ['answers', () => told?.({ ok: true, value: said.push('far') })],
        ['answers again', () => told?.({ ok: true, value: said.push('twice') })],
      )
      schedule.does('asker', ['goes', () => asking.gone()])
      schedule.does('system', ['closes', () => h.close('closed')])
      return async () => {
        await asking.outcome
        await h.settled()
        await new Promise((resolve) => setImmediate(resolve))
        ok(asked.length <= 1 && ends.length <= 1 && went.length <= 1, 'it is asked, ends and is given up at most once')
        if (asked.length === 0) {
          tally.late += 1
          equal(went, [], 'what was never asked is never given up')
          return
        }
        const [[peer, name, args, tie]] = asked
        equal([peer, name, args], ['far', 'GET', 1], 'the peer is asked by its name, with the ask and its arguments')
        equal(
          [tie.system, typeof tie.step, Object.isFrozen(tie)],
          ['here', 'number', true],
          'and the step that launched',
        )
        equal(ends.length, 1, 'the ask has ended, whoever ended it')
        if (ends[0].ok) {
          tally.answered += 1
          equal([ends[0].value, went], [1, []], 'by the peer’s first answer, and it is not given up')
        } else {
          tally.gaveUp += 1
          equal(went, ['GET'], 'or it is given up, once, and no answer after is heard')
        }
      }
    })
    ok(
      tally.answered > 0 && tally.gaveUp > 0,
      `the peer answered in ${tally.answered} orders, and was left in ${tally.gaveUp}`,
    )
    t.diagnostic(`${orders} orders, ${tally.late} in which the work never asked`)
  })

  test(`${name}: an asker that has gone, of a system that goes on, aborts the work of its ask`, async (t) => {
    let went = 0
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const signals = []
      h.start(
        's',
        define({ answers: { SLOW: { work: (_input, { signal }) => void signals.push(signal), done: () => 'done' } } }),
      )
      const asking = h.ask('s', 'SLOW')
      schedule.does('asker', ['goes', () => asking.gone()])
      return async () => {
        const outcome = await asking.outcome
        await h.settled()
        ok(!h.closed(), 'the system goes on')
        if (outcome.ok) return
        equal(outcome.failure.kind, 'gone', 'the ask ends as one whose asker went')
        for (const [id] of s.works) ok(h.signal(id) === undefined || h.signal(id).aborted, 'its work is told to stop')
        if (signals.some((signal) => signal.aborted)) went += 1
      }
    })
    ok(orders > 1 && went > 0, `it ran ${orders} orders, and in ${went} the work had begun and was told to stop`)
    t.diagnostic(`${orders} orders`)
  })

  for (const drops of ['the system closes', 'its asker goes']) {
    // holds: work.dropped-is-awaited
    test(`${name}: work still running when ${drops} keeps its aborted signal until it lands`, async () => {
      const running = []
      const calls = (_what, id, job, landed) => {
        running.push({ id, landed })
        void job()
      }
      const store = {
        watermark: false,
        step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
        committed: () => 0,
        durable: () => 0,
        watch: () => () => {},
      }
      const h = host({ kernel, store, clock: { now: () => 0, after: () => () => {} }, calls })
      h.start('s', define({ answers: { SLOW: { work: () => new Promise(() => {}), done: () => 'done' } } }))
      const asking = h.ask('s', 'SLOW')
      const turns = async () => {
        for (let turn = 0; turn < 4; turn += 1) await new Promise((next) => setImmediate(next))
      }
      await turns()
      equal(running.length, 1, 'the work was launched')
      const [{ id, landed }] = running
      ok(h.signal(id) !== undefined && !h.signal(id).aborted, 'its signal is live while it runs')
      if (drops === 'the system closes') h.close('it was stopped')
      else asking.gone()
      await turns()
      ok(h.signal(id)?.aborted === true, 'dropping it aborts its signal, which it keeps since it has not ended')
      landed({ ok: true, value: 1 })
      await turns()
      equal(h.signal(id), undefined, 'and once it lands it has none')
      equal((await asking.outcome).ok, false, 'what it gave after it was dropped answers nothing')
    })
  }

  for (const drops of ['the system closes', 'its asker goes']) {
    // holds: work.reports-a-defect
    test(`${name}: work that has been dropped when ${drops} still reports what its outcome cannot carry`, async () => {
      const defects = []
      const store = {
        watermark: false,
        step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
        committed: () => 0,
        durable: () => 0,
        watch: () => () => {},
      }
      const h = host({
        kernel,
        store,
        clock: { now: () => 0, after: () => () => {} },
        outside: { defect: (defect) => void defects.push(defect) },
      })
      h.start(
        's',
        define({
          answers: {
            SLOW: {
              work: (_input, { signal, defect }) => {
                defect(new Error('half done'))
                signal.addEventListener('abort', () => defect(new Error('could not unlock')))
                return new Promise(() => {})
              },
              done: () => 'done',
            },
          },
        }),
      )
      const asking = h.ask('s', 'SLOW')
      const turns = async () => {
        for (let turn = 0; turn < 4; turn += 1) await new Promise((next) => setImmediate(next))
      }
      await turns()
      equal(
        defects.map(({ message, ref }) => [ref, message]),
        [['s', 'the work of s failed outside its outcome: half done']],
        'work that runs reports one as a defect of its state',
      )
      if (drops === 'the system closes') h.close('it was stopped')
      else asking.gone()
      await turns()
      equal(
        defects.map(({ message, ref }) => [ref, message]),
        [
          ['s', 'the work of s failed outside its outcome: half done'],
          ['s', 'the work of s failed outside its outcome: could not unlock'],
        ],
        'and once it is dropped, what it reports still reaches the host as a defect of its state',
      )
      ok(
        defects.every((defect) => defect.error instanceof Error),
        'with what it threw',
      )
    })
  }

  // holds: reconcile.follows-data
  test(`${name}: rows a view hands as it is followed reach the state, and one they end is stopped`, async (t) => {
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      const got = []
      const stops = []
      let later
      let steps = 0
      const h = host({
        kernel,
        watch: { stepped: () => void steps++ },
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        outside: {
          view: (feature, _view, _args, rows) => {
            rows([`${feature} now`])
            later = () => rows([`${feature} later`])
            return () => void stops.push(feature)
          },
        },
      })
      const follows = (feature, updated) => define({ follows: { rows: { feature, view: 'v', updated } } })
      h.start(
        'e',
        define({
          initial: 'in',
          states: {
            in: { follows: { rows: { feature: 'ended', view: 'v', updated: () => ({ at: 'out' }) } } },
            out: {},
          },
        }),
      )
      equal(stops, ['ended'], 'a view whose first rows end it is stopped, though it had not yet said how')
      const before = steps
      later()
      equal(steps, before, 'and what it hands after is no input')
      stops.length = 0
      h.start(
        's',
        follows('kept', (rows) => void got.push(...rows)),
      )
      schedule.does('view', ['has more', () => later()])
      return async () => {
        await h.settled()
        equal(got, ['kept now', 'kept later'], 'what it was handed as it followed, and what it was handed after')
        equal(stops, [], 'and it is followed still')
        await h.stop()
        equal(stops, ['kept'], 'until its state stops, when it is stopped once')
      }
    })
    ok(orders >= 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })
}

/**
 * Two asks, each delivered as a client of its own, and an event delivered as none, on a store that confirms late.
 * Each handler says what it was run inside. The second asker goes once it has asked, so its work's settling is
 * all that is left of it.
 */
const delivering = (kernel, schedule) => {
  const s = sim(schedule, { watermark: true })
  let inside
  const read = []
  const h = host({
    kernel,
    store: s.store,
    clock: s.clock,
    calls: s.calls,
    deliver: (delivery, run) => {
      const was = inside
      inside = delivery
      try {
        return run()
      } finally {
        inside = was
      }
    },
  })
  h.start(
    's',
    define({
      on: { PUT: () => void read.push(['put', inside]) },
      answers: {
        SAVE: {
          prepare: (args) => (read.push([`prepare ${args}`, inside]), args === 'one' && s.store.put(args, 1), args),
          work: (input) => input,
          done: (outcome, { args }) => (read.push([`done ${args}`, inside]), outcome.ok && outcome.value),
        },
      },
    }),
  )
  const asks = {}
  schedule.does('one', ['asks', () => (asks.one = h.ask('s', 'SAVE', 'one', { delivery: 'client one' }))])
  schedule.does(
    'two',
    ['asks', () => (asks.two = h.ask('s', 'SAVE', 'two', { delivery: 'client two' }))],
    ['goes', () => asks.two.gone()],
  )
  schedule.does('user', ['puts', () => h.send('s', { type: 'PUT' })])
  return async () => {
    const outcomes = await Promise.all([asks.one.outcome, asks.two.outcome])
    await h.settled()
    return { read, outcomes, inside }
  }
}

for (const [name, kernel] of kernels) {
  // holds: host.delivery-wraps-its-steps
  test(`${name}: an answer reads the delivery of its ask as it prepares and as its work is done, and nothing else does`, async (t) => {
    const orders = await everyOrder((schedule) => {
      const rest = delivering(kernel, schedule)
      return async () => {
        const { read, outcomes, inside } = await rest()
        const wanted = { put: undefined, 'prepare one': 'client one', 'done one': 'client one' }
        wanted['prepare two'] = 'client two'
        wanted['done two'] = 'client two'
        equal(
          [...read].sort(([a], [b]) => (a < b ? -1 : 1)),
          Object.entries(wanted).sort(([a], [b]) => (a < b ? -1 : 1)),
          'each ran once, inside the delivery of its ask, and the event inside none',
        )
        equal(outcomes[0], { ok: true, value: 'one' }, 'the ask that stayed is answered')
        equal(inside, undefined, 'and nothing is left inside a delivery')
      }
    })
    ok(orders > 1, `it ran ${orders} order`)
    t.diagnostic(`${orders} orders`)
  })

  test(`${name}: a step is taken once, whatever the deliver it is run inside does with it`, () => {
    for (const how of ['runs it', 'throws first', 'throws after', 'runs it twice', 'never runs it', 'keeps it']) {
      let kept
      const h = host({
        kernel,
        store: {
          watermark: false,
          step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
          committed: () => 0,
          durable: () => 0,
          watch: () => () => {},
        },
        clock: { now: () => 0, after: () => () => {} },
        deliver: (_delivery, run) => {
          if (how === 'throws first') throw new Error('first')
          if (how === 'never runs it') return undefined
          if (how === 'keeps it') return void (kept = run)
          const gave = run()
          if (how === 'runs it twice') run()
          if (how === 'throws after') throw new Error('after')
          return gave
        },
      })
      let ran = 0
      h.start(
        's',
        define({
          data: { n: 0 },
          answers: { BUMP: (_args, { data }) => answered(++ran, { data: { n: data.n + 1 } }) },
        }),
      )
      const asking = h.ask('s', 'BUMP', undefined, { delivery: 'client' })
      kept?.()
      equal([ran, h.read('s')?.data.n], [1, 1], `${how}: the step was taken once`)
      equal(h.faults.length, how.startsWith('throws') ? 1 : 0, `${how}: and a throw is a fault`)
      void asking
    }
  })
}

/** A host on a store that commits as it returns, whose `deliver` keeps what each handler was run inside. */
const delivered = (kernel) => {
  let inside
  const read = []
  const h = host({
    kernel,
    store: {
      watermark: false,
      step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
      committed: () => 0,
      durable: () => 0,
      watch: () => () => {},
    },
    clock: { now: () => 0, after: () => () => {} },
    deliver: (delivery, run) => {
      const was = inside
      inside = delivery
      try {
        return run()
      } finally {
        inside = was
      }
    },
  })
  return { h, read, said: (what) => read.push([what, inside]) }
}

for (const [name, kernel] of kernels) {
  // holds: host.delivery-wraps-its-steps
  test(`${name}: a kept ask prepares inside what released it, and its work is done inside its own delivery`, async () => {
    const { h, read, said } = delivered(kernel)
    h.start(
      's',
      define({
        initial: 'waiting',
        on: { OPEN: () => ({ at: 'open' }) },
        answers: {
          SAVE: {
            prepare: (args) => (said(`prepare ${args}`), args),
            work: (input) => input,
            done: (outcome, { args }) => (said(`done ${args}`), outcome.ok && outcome.value),
          },
        },
        states: { open: {}, waiting: { postpones: ['SAVE'] } },
      }),
    )
    const kept = h.ask('s', 'SAVE', 'kept', { delivery: 'client kept' })
    equal(read, [], 'a kept ask is not prepared')
    await h.send('s', { type: 'OPEN' })
    equal(await kept.outcome, { ok: true, value: 'kept' })
    equal(
      read,
      [
        ['prepare kept', undefined],
        ['done kept', 'client kept'],
      ],
      'it is prepared in the step the event began, delivered as nothing, and done inside its own delivery',
    )
  })

  // holds: host.delivery-wraps-its-steps
  test(`${name}: a call an answer makes is made inside its ask's delivery, and settles inside none`, async () => {
    const { h, read, said } = delivered(kernel)
    let land
    h.start(
      's',
      define({
        calls: {
          save: {
            kind: 'single',
            args: (input) => (said(`args ${input}`), input),
            work: (input) => new Promise((resolve) => (land = () => resolve(input))),
            done: (outcome) => void said(`call done ${outcome.ok && outcome.value}`),
          },
        },
        answers: { SAVE: (args, { call }) => (said(`answer ${args}`), call('save', args), args) },
      }),
    )
    equal(await h.ask('s', 'SAVE', 'one', { delivery: 'client' }).outcome, { ok: true, value: 'one' })
    land?.()
    await h.settled()
    equal(
      read,
      [
        ['answer one', 'client'],
        ['args one', 'client'],
        ['call done one', undefined],
      ],
      'its args are read in the step the ask began, and its work, which answers nothing, settles in no delivery',
    )
  })

  // holds: host.delivery-wraps-its-steps
  test(`${name}: a name asked under again is delivered as what it is asked with now`, async () => {
    const { h, read, said } = delivered(kernel)
    let land
    h.start(
      's',
      define({
        answers: {
          SAVE: {
            prepare: (args) => (said(`prepare ${args}`), args),
            work: (input) => (input === 'held' ? new Promise((resolve) => (land = resolve)) : input),
            done: (outcome, { args }) => (said(`done ${args}`), outcome.ok && outcome.value),
          },
        },
      }),
    )
    equal(await h.ask('s', 'SAVE', 'answered', { from: 'x', delivery: 'first' }).outcome, {
      ok: true,
      value: 'answered',
    })
    equal(await h.ask('s', 'SAVE', 'again', { from: 'x' }).outcome, { ok: true, value: 'again' })
    const held = h.ask('s', 'SAVE', 'held', { from: 'y', delivery: 'gone' })
    held.gone()
    equal((await held.outcome).failure?.kind, 'gone')
    land?.('late')
    await h.settled()
    equal(await h.ask('s', 'SAVE', 'after', { from: 'y' }).outcome, { ok: true, value: 'after' })
    equal(
      read.filter(([what]) => !what.endsWith('held')),
      [
        ['prepare answered', 'first'],
        ['done answered', 'first'],
        ['prepare again', undefined],
        ['done again', undefined],
        ['prepare after', undefined],
        ['done after', undefined],
      ],
      'an ask that ended, answered or given up, leaves its delivery to no later ask under its name',
    )
  })
}

/**
 * A state whose own work, and the work of an answer, each report twice as they begin and once more later, with a
 * frame a lane of its own. What is reported, every input of progress the host takes, whether it was taken in a
 * frame, and what the state and the asker were handed, are kept.
 */
const framing = (kernel, schedule, framed) => {
  const s = sim(schedule)
  const reported = { run: [], save: [] }
  const inputs = []
  /** The frame being run, counted from 1, and 0 outside one. */
  let inFrame = 0
  let frames = 0
  /** Whether a frame has been asked for and has not come, and how often one was asked for while another was. */
  let coming = false
  let again = 0
  const took = []
  const asked = []
  const h = host({
    kernel,
    store: s.store,
    clock: s.clock,
    calls: s.calls,
    ...(framed
      ? {
          frame: (run) => {
            if (coming) again += 1
            coming = true
            schedule.later({ label: 'frame' }, () => {
              coming = false
              inFrame = ++frames
              try {
                run()
              } finally {
                inFrame = 0
              }
            })
          },
        }
      : {}),
    watch: { stepped: ({ input }) => void inputs.push({ input, inFrame }) },
  })
  const work =
    (which) =>
    (input, { progress }) =>
      new Promise((resolve) => {
        const say = (update) => (reported[which].push(update), progress(update))
        say(`${which} a`)
        say(`${which} b`)
        schedule.later({ label: `${which} more` }, () => {
          say(`${which} c`)
          resolve(input)
        })
      })
  h.start(
    's',
    define({
      run: {
        work: work('run'),
        progress: (update) => void took.push(update),
        done: () => void took.push('run done'),
      },
      answers: { SAVE: { work: work('save'), done: (outcome) => outcome.ok && outcome.value } },
    }),
  )
  const asking = h.ask('s', 'SAVE', 'saved', { progress: (updates) => void asked.push(updates) })
  return async () => {
    const outcome = await asking.outcome
    await h.settled()
    return { reported, inputs, took, asked, outcome, again }
  }
}

for (const [name, kernel] of kernels) {
  // holds: host.progress-once-a-frame
  test(`${name}: what work reports within a frame is one input, and what it reported before it settled comes first`, async (t) => {
    let batched = 0
    let later = 0
    const orders = await everyOrder((schedule) => {
      const rest = framing(kernel, schedule, true)
      return async () => {
        const { reported, inputs, took, asked, outcome, again } = await rest()
        equal(outcome, { ok: true, value: 'saved' }, 'the ask is answered')
        equal(again, 0, 'a frame is asked for once until it comes')
        equal(took, [...reported.run, 'run done'], 'the state took every update, in order, before its done')
        equal(asked.flat(), reported.save, 'and the asker was handed every update, in order')
        const progress = inputs.filter(({ input }) => input.kind === 'progress')
        const saves = progress.filter(({ input }) => input.updates[0].startsWith('save'))
        equal(
          asked,
          saves.map(({ input }) => input.updates),
          'the asker is handed each batch as it was one input',
        )
        for (const [at, { input, inFrame }] of inputs.entries()) {
          if (input.kind !== 'progress') continue
          ok(input.updates.length > 0, 'an input of progress hands over something')
          if (inFrame) continue
          // Taken outside a frame, it is what the work reported before it settled, and its settling is next
          const next = inputs[at + 1]?.input
          ok(
            next?.kind === 'settled' && next.work === input.work,
            'progress outside a frame is handed over as it settles',
          )
        }
        // In one frame each piece of work is one input
        const frames = new Map()
        for (const { input, inFrame } of progress) {
          if (inFrame > 0) frames.set(inFrame, [...(frames.get(inFrame) ?? []), input.work])
        }
        for (const works of frames.values()) {
          equal(works.length, new Set(works).size, 'a frame hands over one input a piece of work')
        }
        if (progress.some(({ input }) => input.updates.length > 1)) batched += 1
        if (progress.some(({ input, inFrame }) => inFrame > 1 && input.updates.some((u) => u.endsWith(' c'))))
          later += 1
      }
    })
    ok(orders > 1, `it ran ${orders} order`)
    ok(batched > 0, 'in no order was more than one update handed over as one input')
    ok(later > 0, 'in no order was what was reported after a frame handed over at a frame after it')
    t.diagnostic(`${orders} orders, ${batched} in which updates were gathered`)
  })

  // holds: host.progress-once-a-frame
  test(`${name}: what work reports once it is no longer running is handed over to nobody, frame or not`, async () => {
    for (const framed of [false, true]) {
      const frames = []
      const inputs = []
      let report
      const h = host({
        kernel,
        store: {
          watermark: false,
          step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
          committed: () => 0,
          durable: () => 0,
          watch: () => () => {},
        },
        clock: { now: () => 0, after: () => () => {} },
        ...(framed ? { frame: (run) => void frames.push(run) } : {}),
        watch: { stepped: ({ input }) => void inputs.push(input.kind) },
      })
      h.start(
        's',
        define({
          initial: 'busy',
          on: { STOP: () => ({ at: 'idle' }) },
          states: {
            busy: {
              run: {
                work: (_input, { progress }) => ((report = progress), new Promise(() => {})),
                progress: () => {},
              },
            },
            idle: {},
          },
        }),
      )
      report('before')
      for (const run of frames.splice(0)) run()
      report('gathered')
      await h.send('s', { type: 'STOP' })
      report('after')
      for (const run of frames.splice(0)) run()
      equal(
        inputs.filter((kind) => kind === 'progress').length,
        framed ? 1 : 2,
        framed
          ? 'with a frame, what came before the frame is handed over, and what was gathered for one is dropped with it'
          : 'without one, what it reported while it ran is handed over, and nothing after',
      )
    }
  })

  // holds: host.progress-once-a-frame
  test(`${name}: what work reports when a frame cannot be asked for is handed over at once`, () => {
    const inputs = []
    let report
    const h = host({
      kernel,
      store: {
        watermark: false,
        step: (run) => (run((u) => u()), { kind: 'committed', commit: 0 }),
        committed: () => 0,
        durable: () => 0,
        watch: () => () => {},
      },
      clock: { now: () => 0, after: () => () => {} },
      frame: () => {
        throw new Error('no frame')
      },
      watch: { stepped: ({ input }) => input.kind === 'progress' && void inputs.push(input.updates) },
    })
    h.start('s', define({ run: { work: (_input, { progress }) => ((report = progress), new Promise(() => {})) } }))
    report('a')
    report('b')
    equal(inputs, [['a'], ['b']], 'each is handed over as it is reported')
    equal(h.faults.length, 2, 'and each frame that could not be asked for is a fault')
  })

  test(`${name}: with no frame each update is an input of its own`, async () => {
    await everyOrder((schedule) => {
      const rest = framing(kernel, schedule, false)
      return async () => {
        const { reported, inputs, took } = await rest()
        const progress = inputs.filter(({ input }) => input.kind === 'progress').map(({ input }) => input.updates)
        equal(progress.flat().sort(), [...reported.run, ...reported.save].sort(), 'every update is handed over')
        ok(
          progress.every((updates) => updates.length === 1),
          'each as an input of its own',
        )
        equal(took, [...reported.run, 'run done'])
      }
    })
  })
}

for (const [name, kernel] of kernels) {
  // holds: host.send-settles-when-its-step-left
  test(`${name}: what is sent settles once the step it began has left, or will never leave`, async () => {
    const kinds = new Set()
    for (const loses of [undefined, 1]) {
      await everyOrder((schedule) => {
        const s = sim(schedule, { watermark: true, ...(loses === undefined ? {} : { loses }) })
        const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
        h.start(
          's',
          define({
            data: { n: 0 },
            on: { PUT: (_event, { data }) => (s.store.put('n', data.n + 1), { data: { n: data.n + 1 } }) },
          }),
        )
        const seen = []
        const sends = []
        const sent = (event) =>
          sends.push(
            h.send('s', { type: event }).then(() => seen.push([event, h.closed() ? 'closed' : h.read('s')?.data.n])),
          )
        schedule.does('user', ['puts', () => sent('PUT')], ['sends what nothing takes', () => sent('NOPE')])
        return async () => {
          await Promise.all(sends)
          const put = seen.find(([event]) => event === 'PUT')
          ok(put !== undefined, 'what was sent settled')
          if (put[1] === 'closed') kinds.add('dropped')
          else {
            equal(put[1], 1, 'once the step it began had left, so a reader is shown it')
            kinds.add('left')
          }
          equal(seen.length, 2, 'and so did what began no step')
        }
      })
    }
    equal(
      [...kinds].sort(),
      ['dropped', 'left'],
      'a step that left and a step that was dropped each settled what began it',
    )
  })

  test(`${name}: a host says it closed, once, with why, and at once to whoever asks after`, async () => {
    const s = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
    const h = host({ kernel, store: s.store, clock: s.clock })
    const told = []
    h.onClose((why) => told.push(['first', why]))
    const stop = h.onClose((why) => told.push(['taken back', why]))
    stop()
    h.close('it was closed')
    h.close('again')
    h.onClose((why) => told.push(['after', why]))
    equal(told, [
      ['first', 'it was closed'],
      ['after', 'it was closed'],
    ])
    equal(await h.send('s', { type: 'PUT' }), undefined, 'and what is sent to it settles')
  })
}

for (const [name, kernel] of kernels) {
  // holds: handler.called-unbound
  test(`${name}: the host calls work, what acquires and what releases unbound, in every order`, async (t) => {
    const called = new Set()
    const orders = await everyOrder((schedule) => {
      const s = sim(schedule)
      const seen = {}
      const see = (what, gives) =>
        function () {
          seen[what] = seen[what] === 'bound' || this !== undefined ? 'bound' : 'unbound'
          return gives
        }
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const held = { h: { acquire: see('acquire', 1), release: see('release', undefined) } }
      // What is held is given back when the state holding it is left, or when the gate closes while it is held
      const state = define({
        run: { work: see('work', 1) },
        initial: 'open',
        states: { open: { holds: held, on: { LEAVE: () => ({ at: 'left' }) } }, left: {} },
      })
      h.start('s', state)
      schedule.does('user', ['leaves', () => h.send('s', { type: 'LEAVE' })])
      schedule.does('system', ['stops', () => h.close('it was stopped')])
      return async () => {
        for (const [what, how] of Object.entries(seen)) {
          called.add(what)
          equal(how, 'unbound', `${what} is called unbound`)
        }
      }
    })
    equal([...called].sort(), ['acquire', 'release', 'work'], 'each is called in some order')
    t.diagnostic(`${orders} orders`)
  })
}

for (const [name, kernel] of kernels) {
  test(`${name}: the host tells what a step changed that runs as it takes the step, and stops what it is given back`, async () => {
    let commit = 0
    const store = {
      watermark: false,
      step: (run) => {
        let ran = false
        run((u) => ((ran = true), u()))
        if (ran) commit += 1
        return { kind: 'committed', commit }
      },
      committed: () => commit,
      durable: () => commit,
      watch: () => () => {},
    }
    const told = []
    const h = host({
      kernel,
      store,
      clock: { now: () => 0, after: () => () => {} },
      outside: { runs: (refs) => (told.push([...refs].sort()), refs.includes('s/kid/c') ? ['s'] : undefined) },
    })
    const kid = define({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } })
    const state = define({
      data: { keys: ['a', 'b'], n: 0 },
      starts: { kid: { from: ['keys'], each: (data) => data.keys, state: kid } },
      on: { KEYS: (event) => ({ data: { keys: event.keys } }), PUT: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })
    h.start('s', state)
    h.send('s', { type: 'PUT' })
    h.send('s/kid/a', { type: 'INC' })
    h.send('s', { type: 'KEYS', keys: ['a'] })
    h.send('s', { type: 'KEYS', keys: ['a', 'c'] })
    await h.settled()
    equal(
      told,
      [['s', 's/kid/a', 's/kid/b'], ['s'], ['s/kid/a'], ['s'], ['s', 's/kid/c']],
      'what began, what changed, and nothing that stopped',
    )
    equal(h.read('s'), undefined, 'and what it gave back was stopped')
    h.close('done')
  })

  // holds: host.store-runs-step
  test(`${name}: Store.step aborted, unknown, and throws close the host cleanly, notify taken(false), and reject awaited send`, async () => {
    const directSchedule = { later: (_lane, run) => run(), clock: { now: () => 0, after: () => () => {} } }
    for (const mode of ['aborted', 'unknown', 'throw']) {
      const expectedKind = mode === 'aborted' ? 'aborted' : 'unknown'
      const s = sim(directSchedule, { watermark: false })
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        outside: { defect: (d) => void defects.push(d) },
      })
      h.onClose((why) => void closed.push(why))

      const takenCalls = []
      const boom = new Error(`fail ${mode}`)
      s.store.failNext(
        mode === 'aborted'
          ? { kind: 'aborted', why: boom }
          : mode === 'unknown'
            ? { kind: 'unknown', why: boom }
            : { kind: 'throw', error: boom },
      )
      h.start('s', define({ data: { n: 1 } }), undefined, undefined, (started) => void takenCalls.push(started))
      equal(takenCalls, [false], 'failed start tells taken(false)')
      equal(h.closed(), true)
      equal(h.read('s'), undefined)
      equal(defects.length, 1)
      ok(closed[0].startsWith(`${expectedKind}: `))

      // Separate host for awaited send rejection & open ask termination
      const s2 = sim(directSchedule, { watermark: false })
      const defects2 = []
      const closed2 = []
      const h2 = host({
        kernel,
        store: s2.store,
        clock: s2.clock,
        outside: { defect: (d) => void defects2.push(d) },
      })
      h2.onClose((why) => void closed2.push(why))
      h2.start(
        's',
        define({
          data: { n: 0 },
          on: { INC: (_e, { data }) => (s2.store.put('n', data.n + 1), { data: { n: data.n + 1 } }) },
          answers: { WAIT: { work: () => new Promise(() => {}), done: () => 'done' } },
        }),
      )
      const openAsk = h2.ask('s', 'WAIT')
      s2.store.failNext(
        mode === 'aborted'
          ? { kind: 'aborted', why: boom }
          : mode === 'unknown'
            ? { kind: 'unknown', why: boom }
            : { kind: 'throw', error: boom },
      )
      await rejects(
        () => h2.send('s', { type: 'INC' }),
        (err) => err instanceof CommitFailed && err.kind === expectedKind && err.cause === boom,
      )
      const askEnded = await openAsk.outcome
      equal(askEnded.ok, false)
      equal(askEnded.failure.kind, 'unconfirmed')
      equal(h2.read('s')?.data.n, 0, 'configuration untouched after failed commit')
      if (mode === 'aborted') equal(s2.store.get('n'), undefined, 'aborted rolled back sim rows')
      equal(defects2.length, 1)
      ok(closed2[0].startsWith(`${expectedKind}: `))
    }
  })

  // holds: host.simulated-ports-fail
  test(`${name}: schedule-driven port faults replay identically from a seed and from recorded choices`, async () => {
    const buildScenario = (faults, log) => (schedule) => {
      const s = sim(schedule, { watermark: true, faults })
      const defects = []
      const closed = []
      const sendErrors = []
      let h
      const def = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('n', data.n + 1), { data: { n: data.n + 1 } }) },
      })
      schedule.does(
        'caller',
        [
          'boot',
          () => {
            h = host({
              kernel,
              store: s.store,
              clock: s.clock,
              calls: s.calls,
              outside: { defect: (d) => void defects.push(d.message) },
              watch: {
                leaves: (_output, commit) => {
                  ok(commit <= s.store.durableCount(), `commit ${commit} left above durable ${s.store.durableCount()}`)
                },
              },
            })
            h.onClose((why) => void closed.push(why))
            h.start('s', def)
          },
        ],
        [
          'put 1',
          () =>
            void h.send('s', { type: 'PUT' }).catch((error) => {
              ok(error instanceof CommitFailed, 'send rejection must be CommitFailed')
              sendErrors.push(error.kind)
            }),
        ],
        [
          'put 2',
          () =>
            void h.send('s', { type: 'PUT' }).catch((error) => {
              ok(error instanceof CommitFailed, 'send rejection must be CommitFailed')
              sendErrors.push(error.kind)
            }),
        ],
      )
      return () => {
        if (closed.length > 0) {
          equal(closed.length, 1, 'host closes at most once')
          equal(defects.length, 1, 'exactly one defect explains the store fault close')
        } else {
          equal(defects.length, 0, 'clean run reports no defect')
          equal(sendErrors.length, 0, 'clean run has no send error')
        }
        log.push({
          closed,
          defects,
          sendErrors,
          shown: h.read('s')?.data.n ?? null,
          commit: s.store.count(),
        })
      }
    }

    // 1. Same seed replays the exact same sequence for every store member fault (plus watch anomalies on step faults),
    //    exploring both faulted runs and clean runs (reaching commit >= 2 so watch out-of-order also fires).
    for (const [index, faults] of [
      { store: ['aborted'], watch: 'both' },
      { store: ['unknown'], watch: 'both' },
      { store: ['throw-before'], watch: 'both' },
      { store: ['throw-after'], watch: 'both' },
      { store: ['throw-committed'], watch: 'both' },
      { store: ['throw-durable'] },
      { store: ['throw-watch'] },
    ].entries()) {
      const runA = []
      const runB = []
      const seed = 42 + index
      const resA = await sample(buildScenario(faults, runA), { seed, runs: 40 })
      const resB = await sample(buildScenario(faults, runB), { seed, runs: 40 })
      equal(resA.failure, undefined)
      equal(resB.failure, undefined)
      equal(runA, runB, `identical seed replays identical outcomes for ${faults.store[0]}`)
      ok(
        runA.some((r) => r.closed.length > 0),
        `${faults.store[0]}: sampled runs hit the store fault`,
      )
      ok(
        runA.some((r) => r.closed.length === 0 && r.commit >= 2),
        `${faults.store[0]}: sampled runs include clean runs reaching commit >= 2`,
      )
    }

    // 2. A deliberate assertion failure under a schedule-driven fault replays cleanly via `replay(scenario, choices)`
    let seenFail = false
    const failing = (schedule) => {
      const s = sim(schedule, { watermark: false, faults: { store: ['throw-before'] } })
      const defects = []
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.start('s', define({ data: { n: 0 }, on: { PUT: () => ({ data: { n: 1 } }) } }))
      schedule.does('caller', ['put', () => void h.send('s', { type: 'PUT' }).catch(() => {})])
      return () => {
        if (h.closed()) {
          seenFail = true
          throw new Error(`closed with ${defects.length} defect(s)`)
        }
      }
    }
    const found = await sample(failing, { seed: 7, runs: 20 })
    ok(seenFail && found.failure !== undefined, 'sample finds a run where the schedule fired the fault')
    const replayed = await replay(failing, found.failure.choices)
    ok(replayed.error instanceof Error && replayed.error.message === 'closed with 1 defect(s)', 'replay reproduces it')
  })

  // holds: gate.prefix-equivalence
  test(`${name}: prefix equivalence holds on watermark and durable-on-return stores across crashes (commit-to-sync and mid-step), and fails without a watermark when syncs lag`, async () => {
    const makeDef = (put) =>
      define({
        data: { n: 0 },
        on: {
          PUT: (_e, { data, tell, raise }) => {
            const n = data.n + 1
            put(`p${n}`, n)
            tell({ peer: 'window' }, { type: 'PUT', n })
            raise({ type: 'UNHANDLED' })
            raise({ type: 'WARN' })
            return { data: { n } }
          },
          MULTI: (_e, { data, tell, raise }) => {
            const n = data.n + 1
            put('m1', n)
            tell({ peer: 'window' }, { type: 'M1', n })
            raise({ type: 'SECOND' })
            return { data: { n } }
          },
        },
        internal: {
          SECOND: (_e, { data, tell }) => {
            const n = data.n + 1
            put('m2', n)
            tell({ peer: 'window' }, { type: 'M2', n })
            return { data: { n } }
          },
          WARN: () => {
            throw new Error('intentional differential diagnostic')
          },
        },
        answers: { GET: (_a, { data }) => data.n },
      })

    const replayDurable = (kept) => {
      let rows = new Map()
      let dirty = false
      let commit = 0
      const unit = (run) => {
        const [held, was] = [new Map(rows), dirty]
        try {
          return run()
        } catch (error) {
          rows = held
          dirty = was
          throw error
        }
      }
      const refStore = {
        watermark: false,
        step: (run) => {
          run(unit)
          if (dirty) {
            dirty = false
            commit += 1
          }
          return { kind: 'committed', commit }
        },
        committed: () => commit,
        durable: () => commit,
        watch: () => () => {},
      }
      const refOutputs = []
      const refDefects = []
      const refTraces = []
      const refEnds = new Map()
      const refDef = makeDef((k, v) => {
        rows.set(k, v)
        dirty = true
      })
      const rh = host({
        kernel,
        store: refStore,
        clock: { now: () => 0, after: () => () => {} },
        outside: {
          defect: ({ message }) => void refDefects.push(message),
          trace: (about, line) => void refTraces.push({ about, line }),
        },
        watch: {
          leaves: (output) => void refOutputs.push(output),
          ended: (to, outcome) => void refEnds.set(to, [...(refEnds.get(to) ?? []), outcome]),
        },
      })
      for (const { input } of kept) {
        if (input.kind === 'start') rh.input({ ...input, state: refDef })
        else rh.input(input)
      }
      const refShown = rh.read('s')?.data.n
      rh.close('reference replay done')
      return { outputs: refOutputs, defects: refDefects, traces: refTraces, ends: refEnds, shown: refShown, rows }
    }

    const assertMatchesPrefix = (tookBefore, leftBefore, recovered, observed) => {
      for (const { output, commit } of leftBefore) {
        ok(
          commit <= recovered.durable,
          `output ${output.kind} of commit ${commit} left ahead of recovered durable ${recovered.durable}`,
        )
      }
      const kept = tookBefore.filter(({ commit }) => commit <= recovered.durable)
      const ref = replayDurable(kept)
      equal(recovered.rows, ref.rows, 'recovered rows match durable-on-return reference rows')
      ok(
        leftBefore.length <= ref.outputs.length,
        `crashed run emitted ${leftBefore.length} outputs, more than reference ${ref.outputs.length}`,
      )
      equal(
        leftBefore.map(({ output }) => output),
        ref.outputs.slice(0, leftBefore.length),
        'outputs before crash are an exact prefix of durable-on-return reference outputs',
      )
      ok(
        observed.defects.length <= ref.defects.length,
        `crashed run emitted ${observed.defects.length} defects, more than reference ${ref.defects.length}`,
      )
      equal(
        observed.defects,
        ref.defects.slice(0, observed.defects.length),
        'defects before crash are an exact prefix of durable-on-return reference defects',
      )
      ok(
        observed.traces.length <= ref.traces.length,
        `crashed run emitted ${observed.traces.length} traces, more than reference ${ref.traces.length}`,
      )
      equal(
        observed.traces,
        ref.traces.slice(0, observed.traces.length),
        'traces before crash are an exact prefix of durable-on-return reference traces',
      )
      for (const [asker, outcomes] of observed.ends) {
        const refOutcomes = ref.ends.get(asker) ?? []
        ok(
          outcomes.length <= refOutcomes.length,
          `ask ${asker} settled ${outcomes.length} time(s) before crash, ahead of reference ${refOutcomes.length}`,
        )
        equal(outcomes, refOutcomes.slice(0, outcomes.length), `ask ${asker} settlement matches reference`)
      }
      ok(
        observed.shown === undefined || (ref.shown !== undefined && observed.shown <= ref.shown),
        `reader saw n=${String(observed.shown)} ahead of durable reference n=${String(ref.shown)}`,
      )
    }

    const runCrashCheck = async (storeOptions) => {
      let sawCrashBeforeSync = 0
      let sawDefect = 0
      let sawTrace = 0
      const ran = await everyOrder((schedule) => {
        const s = sim(schedule, storeOptions)
        const left = []
        const took = []
        const defects = []
        const traces = []
        const ends = new Map()
        const h = host({
          kernel,
          store: s.store,
          clock: s.clock,
          calls: s.calls,
          outside: {
            defect: ({ message }) => void defects.push(message),
            trace: (about, line) => void traces.push({ about, line }),
          },
          watch: {
            stepped: (step) => void took.push(step),
            leaves: (output, commit) => void left.push({ output, commit }),
            ended: (to, outcome) => void ends.set(to, [...(ends.get(to) ?? []), outcome]),
          },
        })
        h.start('s', makeDef(s.store.put))
        schedule.does(
          'caller',
          ['put 1', () => void h.send('s', { type: 'PUT' }).catch(() => {})],
          ['put 2', () => void h.send('s', { type: 'PUT' }).catch(() => {})],
        )
        schedule.does('asker', ['read', () => void h.ask('s', 'GET', undefined, { from: 'r' })])
        let leftBefore = []
        let tookBefore = []
        let defectsBefore = []
        let tracesBefore = []
        let endsBefore = new Map()
        let shownBefore
        let recovered
        schedule.does('crash', [
          'crashes',
          () => {
            leftBefore = left.slice()
            tookBefore = took.slice()
            defectsBefore = defects.slice()
            tracesBefore = traces.slice()
            endsBefore = new Map([...ends].map(([k, v]) => [k, v.slice()]))
            shownBefore = h.read('s')?.data.n
            if (s.store.count() > s.store.durableCount()) sawCrashBeforeSync += 1
            if (defectsBefore.length > 0) sawDefect += 1
            if (tracesBefore.length > 0) sawTrace += 1
            recovered = s.store.crash()
            h.close('crashed')
          },
        ])
        return () => {
          ok(recovered !== undefined)
          assertMatchesPrefix(tookBefore, leftBefore, recovered, {
            defects: defectsBefore,
            traces: tracesBefore,
            ends: endsBefore,
            shown: shownBefore,
          })
        }
      })
      return { ran, sawCrashBeforeSync, sawDefect, sawTrace }
    }

    const runMidStepCrashCheck = async (storeOptions) => {
      let sawCrashMidStep = 0
      const ran = await everyOrder((schedule) => {
        const s = sim(schedule, storeOptions)
        const left = []
        const took = []
        const defects = []
        const traces = []
        const ends = new Map()
        const h = host({
          kernel,
          store: s.store,
          clock: s.clock,
          calls: s.calls,
          outside: {
            defect: ({ message }) => void defects.push(message),
            trace: (about, line) => void traces.push({ about, line }),
          },
          watch: {
            stepped: (step) => void took.push(step),
            leaves: (output, commit) => void left.push({ output, commit }),
            ended: (to, outcome) => void ends.set(to, [...(ends.get(to) ?? []), outcome]),
          },
        })
        h.start('s', makeDef(s.store.put))
        schedule.does(
          'caller',
          ['put 1', () => void h.send('s', { type: 'PUT' }).catch(() => {})],
          [
            'multi crashes mid-step',
            () => {
              s.store.failNext({ kind: 'crash-between-handlers', after: 1 })
              void h.send('s', { type: 'MULTI' }).catch(() => {})
              sawCrashMidStep += 1
            },
          ],
        )
        return () => {
          ok(h.closed(), 'host closed after crash between handlers')
          equal(s.store.get('m1'), undefined, 'handler 1 row discarded by crash between handlers')
          equal(s.store.get('m2'), undefined, 'handler 2 row never written')
          equal(s.store.durableGet('m1'), undefined, 'handler 1 row not durable')
          equal(s.store.durableGet('m2'), undefined, 'handler 2 row not durable')
          for (const { output } of left) {
            if (output.kind === 'send') {
              ok(output.event.type !== 'M1' && output.event.type !== 'M2', 'no crashed multi-handler output left')
            }
          }
          const durableRows = new Map()
          for (const k of ['p1', 'm1', 'm2']) {
            const v = s.store.durableGet(k)
            if (v !== undefined) durableRows.set(k, v)
          }
          assertMatchesPrefix(
            took,
            left,
            { durable: s.store.durableCount(), rows: durableRows },
            {
              defects: defects.filter((m) => !m.startsWith('step event commit unknown:')),
              traces,
              ends,
              shown: h.read('s')?.data.n,
            },
          )
        }
      })
      return { ran, sawCrashMidStep }
    }

    // Passes on sim store with watermark: true (syncs later, gated)
    const gated = await runCrashCheck({ watermark: true })
    ok(gated.ran >= 10, `explored ${gated.ran} watermark crash orderings`)
    ok(gated.sawCrashBeforeSync > 0, 'explored crashes between a commit and its sync')
    ok(gated.sawDefect > 0, 'explored runs producing a diagnostic defect')
    ok(gated.sawTrace > 0, 'explored runs producing a diagnostic trace')

    // Passes on mid-step crashes (between two handlers of one step) with and without watermark
    const midGated = await runMidStepCrashCheck({ watermark: true })
    ok(midGated.sawCrashMidStep > 0, `explored ${midGated.ran} watermark mid-step crash orderings`)
    const midDurable = await runMidStepCrashCheck({ watermark: false })
    ok(midDurable.sawCrashMidStep > 0, `explored ${midDurable.ran} durable-on-return mid-step crash orderings`)

    // Passes on sim store set to durable on return (watermark: false, syncsLater: false)
    const durable = await runCrashCheck({ watermark: false })
    ok(durable.ran >= 4, `explored ${durable.ran} durable-on-return crash orderings`)

    // Fails on sim store that syncs later without a watermark, naming the output that left early
    await rejects(
      () => runCrashCheck({ watermark: false, syncsLater: true }),
      /left ahead of recovered durable/,
      'crash check fails when syncs lag without a watermark',
    )
  })

  // holds: step.named-run
  test(`${name}: host.run reads shown while host.send and host.ask compare against committed config`, async () => {
    const queued = []
    const schedule = {
      later: (_lane, run) => void queued.push(run),
      clock: { now: () => 0, after: () => () => {} },
    }
    const drain = () => {
      while (queued.length > 0) queued.shift()()
    }
    const s = sim(schedule, { watermark: true })
    const traces = []
    const defects = []
    const h = host({
      kernel,
      store: s.store,
      clock: s.clock,
      calls: s.calls,
      outside: {
        trace: (about, line) => void traces.push({ about, line }),
        defect: (d) => void defects.push(d.message),
      },
    })
    const counter = define({
      data: { n: 0 },
      on: {
        INC: (_e, { data }) => ({ data: { n: data.n + 1 } }),
        HOLD: () => {
          s.store.put('hold', 1)
        },
      },
      answers: {
        GET: (_a, { data }) => data.n,
      },
    })

    equal(h.run('s'), undefined, 'nothing running has no shown run')
    h.start('s', counter)
    drain()
    const run1 = h.run('s')
    ok(typeof run1 === 'number' && run1 > 0, 'host.run returns the published run after start')

    // Write a row without syncing so the gate holds subsequent steps (committed advances while shown stays on run1)
    const holdP = h.send('s', { type: 'HOLD' })
    const stopP = h.stop('s')
    h.start('s', counter)
    // Shown is still run1 while committed config already runs run2
    equal(h.run('s'), run1, 'host.run still reports run1 while stop+restart are held at the gate')

    // Send and ask naming run1 must be compared against committed config (run2), NOT shown (run1)
    const staleSendP = h.send('s', { type: 'INC' }, undefined, run1)
    const staleAsk = h.ask('s', 'GET', {}, { run: run1 })

    // Sync the store so all held steps leave the gate
    s.store.sync()
    drain()
    await holdP
    await stopP
    await staleSendP
    const staleOutcome = await staleAsk.outcome

    const run2 = h.run('s')
    ok(typeof run2 === 'number' && run2 !== run1, 'host.run advances to run2 once published')
    equal(h.read('s')?.data.n, 0, 'event naming run1 was rejected against committed run2, not shown run1')
    ok(
      traces.some((t) => t.about === 'ignored' && t.line === 's: the run named for INC has ended'),
      'ended-run trace emitted when stale run1 event reached committed run2',
    )
    equal(
      staleOutcome,
      { ok: false, failure: { kind: 'unavailable', message: 'the run named at s to answer GET has ended' } },
      'ask naming run1 returned unavailable against committed run2',
    )

    // Now naming run2 succeeds
    await h.send('s', { type: 'INC' }, undefined, run2)
    const freshOutcome = await h.ask('s', 'GET', {}, { run: run2 }).outcome
    equal(h.read('s')?.data.n, 1, 'event naming run2 is taken')
    equal(freshOutcome, { ok: true, value: 1 }, 'ask naming run2 is answered')
    equal(defects, [], 'no defects')
    h.close('done')
  })

  // holds: gate.watermark-order
  test(`${name}: non-finite store numbers (committed, commit, durable, watch.durable, watch.lost) never release unsynced steps`, async () => {
    const manualClock = () => {
      let now = 0
      return { now: () => now, after: () => () => {} }
    }
    const writer = (put) =>
      define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (put('n', data.n + 1), { data: { n: data.n + 1 } }) },
      })

    // 1. watch.durable(NaN) and watch.lost(NaN) close as unknown without releasing held step
    for (const which of ['durable', 'lost']) {
      let told
      let commit = 0
      const defects = []
      const closed = []
      const store = {
        watermark: true,
        step: (run) => {
          run((fn) => fn())
          commit += 1
          return { kind: 'committed', commit }
        },
        committed: () => commit,
        durable: () => 0,
        watch: (t) => {
          told = t
          return () => {}
        },
      }
      const h = host({
        kernel,
        store,
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      h.start(
        's',
        writer(() => {}),
      )
      equal(h.read('s'), undefined, `${which}: held start has not left`)
      if (which === 'durable') told.durable(Number.NaN)
      else told.lost(Number.NaN, 'corrupt')
      ok(h.closed(), `${which}(NaN) closed host`)
      equal(h.read('s'), undefined, `${which}(NaN) released no unsynced step`)
      ok(closed[0]?.startsWith('unknown: '), `${which}(NaN) closed as unknown`)
      ok(defects.length >= 1, `${which}(NaN) raised a defect`)
    }

    // 2. Startup store.durable() returning NaN closes host cleanly without releasing
    {
      const closed = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: 1 }),
          committed: () => 0,
          durable: () => Number.NaN,
          watch: () => () => {},
        },
        clock: manualClock(),
      })
      h.onClose((why) => void closed.push(why))
      ok(h.closed(), 'startup durable()=NaN closed host')
      ok(closed[0]?.startsWith('unknown: '), 'startup durable()=NaN closed as unknown')
    }

    // 3. store.committed() returning NaN closes host and rejects send with CommitFailed('unknown')
    {
      const h = host({
        kernel,
        store: {
          watermark: false,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: 1 }),
          committed: () => Number.NaN,
          durable: () => 0,
          watch: () => () => {},
        },
        clock: manualClock(),
      })
      await rejects(
        () => h.send('s', { type: 'PUT' }),
        (err) => err instanceof CommitFailed && err.kind === 'unknown',
      )
      ok(h.closed(), 'committed()=NaN closed host')
    }

    // 3b. store.step() returning { kind: 'committed', commit: NaN } closes host and rejects send with CommitFailed('unknown')
    {
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: Number.NaN }),
          committed: () => 0,
          durable: () => 0,
          watch: () => () => {},
        },
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      await rejects(
        () => h.send('s', { type: 'PUT' }),
        (err) => err instanceof CommitFailed && err.kind === 'unknown',
      )
      ok(h.closed(), 'step() returning commit=NaN closed host')
      equal(h.read('s'), undefined, 'commit=NaN never released step')
      equal(defects.length, 1)
    }

    // 4. close() seeing store.durable()=Infinity closes cleanly with 1 defect and unknown: reason without releasing held steps
    {
      let commit = 0
      let durableCalls = 0
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => (++durableCalls === 1 ? 0 : Number.POSITIVE_INFINITY),
          watch: () => () => {},
        },
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      h.start(
        's',
        writer(() => {}),
      )
      h.close('closing')
      ok(h.closed(), 'close() with non-finite durable() closed host')
      equal(h.read('s'), undefined, 'close() with durable()=+Infinity released no unsynced step')
      equal(defects.length, 1, 'close() with non-finite durable() raised 1 defect')
      ok(defects[0].includes('non-finite durable watermark'), `unexpected defect: ${defects[0]}`)
      equal(closed.length, 1)
      ok(closed[0].startsWith('unknown: '), `expected unknown: close reason, got: ${closed[0]}`)
    }

    // 4b. After host is closed, non-finite watch.durable(NaN) and watch.lost(NaN) are clean no-ops (0 defects)
    {
      let told
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: 0 }),
          committed: () => 0,
          durable: () => 0,
          watch: (t) => {
            told = t
            return () => {}
          },
        },
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.close('done')
      told.durable(Number.NaN)
      told.lost(Number.NaN, 'late')
      equal(defects, [], 'post-close non-finite watch.durable(NaN) and watch.lost(NaN) raise no defect')
    }

    // 5. Negative initial durable watermark (-1) with commit 0 still asks sync(0) and does not release commit 0 on abort
    {
      let commit = -1
      let durable = -1
      let told
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
      })
      h.start(
        's',
        writer(() => {}),
      )
      equal(syncTargets, [0], 'host asks store.sync(0) when initial store.durable() is -1')
      equal(h.read('s'), undefined, 'commit 0 stays held while durable is -1')
      durable = 0
      told.durable(0)
      equal(h.read('s')?.data.n, 0, 'commit 0 releases once durable advances to 0')
      h.close('done')
    }
    {
      let commit = -1
      let steps = 0
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            steps += 1
            if (steps === 2) return { kind: 'aborted', why: 'boom' }
            run((fn) => fn())
            return { kind: 'committed', commit: ++commit }
          },
          committed: () => commit,
          durable: () => -1,
          watch: () => () => {},
          sync: () => {},
        },
        clock: manualClock(),
        outside: { defect: () => {} },
      })
      h.start(
        's',
        writer(() => {}),
      )
      await rejects(
        () => h.send('s', { type: 'PUT' }),
        (err) => err instanceof CommitFailed && err.kind === 'aborted',
      )
      ok(h.closed(), 'aborted step 2 closed host')
      equal(h.read('s'), undefined, 'aborting step 2 with durable=-1 never releases unsynced commit 0')
    }
  })

  // holds: gate.host-asks-sync
  test(`${name}: host-asked sync counts hold (read durable=0, read beside=1, k<=64 in turn=1, N during sync<=2, write-only=1 at queue drain)`, async () => {
    const manualClock = () => {
      let now = 0
      const timers = []
      return {
        now: () => now,
        after: (ms, run) => {
          const entry = { due: now + ms, run, cancelled: false }
          timers.push(entry)
          return () => {
            entry.cancelled = true
          }
        },
        advance: (ms) => {
          now += ms
          for (const entry of timers.slice()) {
            if (!entry.cancelled && entry.due <= now) {
              entry.cancelled = true
              entry.run()
            }
          }
        },
      }
    }
    const makeManualSim = () => {
      const queued = []
      const clock = manualClock()
      const schedule = {
        later: (_lane, run) => void queued.push(run),
        clock: {
          now: clock.now,
          after: (ms, run) => {
            if (ms === 0) {
              let cancelled = false
              queued.push(() => {
                if (!cancelled) run()
              })
              return () => {
                cancelled = true
              }
            }
            return clock.after(ms, run)
          },
        },
      }
      const s = sim(schedule, { watermark: true })
      const flushQueued = () => {
        while (queued.length > 0) queued.shift()()
      }
      return { s, clock, queued, flushQueued }
    }

    // 1. Read-only on durable commit = 0 syncs; read-only on commitBeside = 1 sync; covered by in-flight wait = 0 extra
    {
      const { s, flushQueued } = makeManualSim()
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('n', data.n + 1), { data: { n: data.n + 1 } }) },
        answers: { GET: (_a, { data }) => data.n },
      })
      h.start('s', st)
      equal(s.store.syncCount(), 0, 'start without write asks 0 syncs')
      const r0 = await h.ask('s', 'GET', {}).outcome
      equal(r0, { ok: true, value: 0 })
      equal(s.store.syncCount(), 0, 'read-only on durable commit asks 0 syncs')

      // External commit beside the system
      const besideCommit = s.store.commitBeside('ext', 42)
      equal(besideCommit, 1)
      equal(s.store.syncCount(), 0, 'external commit itself asks 0 syncs')
      const a1 = h.ask('s', 'GET', {})
      equal(s.store.syncCount(), 1, 'read-only step on unsynced commitBeside asks 1 sync')
      equal(s.store.syncTargets(), [1], 'sync target is the commit read at')
      // A second read while sync(1) is in flight asks 0 additional syncs
      const a2 = h.ask('s', 'GET', {})
      equal(s.store.syncCount(), 1, 'second read covered by in-flight wait asks 0 extra syncs')
      flushQueued()
      equal(await a1.outcome, { ok: true, value: 0 })
      equal(await a2.outcome, { ok: true, value: 0 })
      equal(s.store.syncCount(), 1, 'total 1 sync for both reads')
      h.close('done')
    }

    // 2. k writing steps in one turn = 1 sync for k <= 64, and 2 syncs for k = 65
    for (const [k, expectedSyncs] of [
      [10, 1],
      [64, 1],
      [65, 2],
    ]) {
      const { s, flushQueued } = makeManualSim()
      let remaining = k
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const st = define({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }),
        },
      })
      h.start('s', st)
      // Trigger all k steps synchronously inside a single host turn by chaining from a subscriber on a trigger state
      let startedBatch = false
      h.subscribe(() => {
        if (startedBatch) return
        startedBatch = true
        while (remaining > 0) {
          remaining -= 1
          void h.send('s', { type: 'PUT' })
        }
      })
      const trigger = define({ data: { go: false }, on: { GO: () => ({ data: { go: true } }) } })
      h.start('trigger', trigger)
      // GO writes nothing (commit 0 <= durable 0), publishes immediately inside `turn()`, and subscriber queues k PUTs in the SAME turn
      void h.send('trigger', { type: 'GO' })
      equal(s.store.syncCount(), 1, `k=${k}: 1 sync asked during/at end of turn (one in flight)`)
      flushQueued()
      equal(s.store.syncCount(), expectedSyncs, `k=${k}: total syncs === ${expectedSyncs}`)
      equal(h.read('s')?.data.n, k, `k=${k}: all ${k} steps published`)
      h.close('done')
    }

    // 2b. Mid-turn stepsInTurn counter resets after asking at turnSteps (does not ask on every subsequent step of the same turn)
    {
      let commit = 0
      let durable = 0
      let told
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: (upTo) => {
            syncTargets.push(upTo)
            // Complete mid-turn sync synchronously inside the same turn so syncAsk clears before step 5 runs
            durable = upTo
            told.durable(upTo)
          },
        },
        clock: manualClock(),
        sync: { turnSteps: 4 },
      })
      const st = define({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => {
            commit += 1
            return { data: { n: data.n + 1 } }
          },
        },
      })
      h.start('s', st)
      let batchStage = 0
      h.subscribe(() => {
        if (batchStage === 0) {
          batchStage = 1
          // Queue 4 steps in this turn so step 4 triggers sync(4); told.durable(4) runs next in the SAME turn
          for (let i = 0; i < 4; i++) void h.send('s', { type: 'PUT' })
        } else if (batchStage === 1 && h.read('s')?.data.n === 4) {
          batchStage = 2
          // Still inside the SAME turn after sync(4) completed and cleared syncAsk: queue 2 more steps (5 and 6)
          for (let i = 0; i < 2; i++) void h.send('s', { type: 'PUT' })
        }
      })
      h.start('trigger', define({ data: { go: false }, on: { GO: () => ({ data: { go: true } }) } }))
      void h.send('trigger', { type: 'GO' })
      // Step 4 reaches turnSteps=4 -> sync(4); stepsInTurn resets to 0 so step 5 does NOT fire mid-turn sync -> only [4, 6]
      equal(syncTargets, [4, 6], 'mid-turn stepsInTurn resets after asking at turnSteps=4')
      h.close('done')
    }

    // 2c. stepsInTurn resets between separate turns (held steps from earlier turns do not carry into a later turn)
    {
      let commit = 0
      let durable = 0
      let told
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
        sync: { turnSteps: 4 },
      })
      const st = define({
        initial: 'busy',
        data: { n: 0 },
        states: {
          busy: {
            run: { work: () => new Promise(() => {}), done: () => {} },
            on: {
              SILENT: () => {
                commit += 1
              },
              LOUD: (_e, { data }) => {
                commit += 1
                return { data: { n: data.n + 1 } }
              },
            },
          },
        },
      })
      h.start('s', st)
      // 3 separate single-step silent turns (each ends with stepsInTurn reset to 0)
      void h.send('s', { type: 'SILENT' })
      void h.send('s', { type: 'SILENT' })
      void h.send('s', { type: 'SILENT' })
      equal(syncTargets, [1], 'the first silent turn started one wait')
      durable = 3
      told.durable(3)
      // Now queue 4 LOUD steps in one turn (k=4 <= turnSteps): must NOT carry over stepsInTurn=3 from earlier turns
      let startedBatch = false
      h.subscribe(() => {
        if (startedBatch) return
        startedBatch = true
        for (let i = 0; i < 4; i++) void h.send('s', { type: 'LOUD' })
      })
      h.start('trigger', define({ data: { go: false }, on: { GO: () => ({ data: { go: true } }) } }))
      void h.send('trigger', { type: 'GO' })
      equal(syncTargets, [1, 7], 'the next batch asks for 7 without counting the prior silent turns')
      h.close('done')
    }

    // 2d. A batch of silent writes syncs at the end of the turn while unrelated work runs
    for (const softHeld of [3, 5]) {
      let commit = 0
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
        sync: { turnSteps: 4, softHeld },
      })
      const st = define({
        initial: 'busy',
        data: {},
        states: {
          busy: {
            run: { work: () => new Promise(() => {}), done: () => {} },
            on: {
              SILENT: () => {
                commit += 1
              },
            },
          },
        },
      })
      h.start('s', st)
      h.start('trigger', define({ data: { go: false }, on: { GO: () => ({ data: { go: true } }) } }))
      let startedBatch = false
      h.subscribe(() => {
        if (startedBatch) return
        startedBatch = true
        for (let i = 0; i < 4; i++) void h.send('s', { type: 'SILENT' })
      })
      void h.send('trigger', { type: 'GO' })
      equal(commit, 4, 'all 4 write-only steps committed in one turn')
      equal(
        syncTargets,
        [Math.min(4, softHeld)],
        'ask at the held-step bound or when the queue drains, whichever comes first',
      )
      h.close('done')
    }

    // 3. N steps arriving during one sync = at most 2 syncs
    {
      const { s, flushQueued } = makeManualSim()
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
      })
      h.start('s', st)
      const p1 = h.send('s', { type: 'PUT' })
      equal(s.store.syncCount(), 1, 'first step asks 1 sync')
      const rest = []
      for (let i = 0; i < 20; i++) rest.push(h.send('s', { type: 'PUT' }))
      equal(s.store.syncCount(), 1, '20 steps arriving while sync 1 is in flight ask 0 extra syncs')
      flushQueued()
      await Promise.all([p1, ...rest])
      equal(s.store.syncCount(), 2, 'at most 2 syncs total (sync 1 for commit 1, sync 2 for commits 2..21)')
      equal(s.store.syncTargets(), [1, 21], 'sync 1 confirmed only what it was asked for (1), sync 2 confirmed 21')
      h.close('done')
    }

    // 4. A silent write asks immediately. Output, quiescence and stop do not duplicate the wait.
    for (const trigger of ['output', 'quiescence', 'stop']) {
      const { s, flushQueued } = makeManualSim()
      let finishWork
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: (what, _id, job, landed) => {
          if (what === 'work') {
            finishWork = () => landed({ ok: true, value: 'done' })
            void job()
          } else {
            landed({ ok: true, value: job() })
          }
        },
      })
      const st = define({
        initial: 'idle',
        data: { n: 0 },
        states: {
          idle: { on: { GO: () => ({ at: 'busy' }) } },
          busy: {
            run: { work: () => new Promise(() => {}), done: () => ({ at: 'idle' }) },
            on: {
              SILENT: () => {
                s.store.put('silent', 1)
              },
              LOUD: (_e, { data }) => ({ data: { n: data.n + 1 } }),
            },
          },
        },
      })
      h.start('s', st)
      await h.send('s', { type: 'GO' })
      equal(s.store.syncCount(), 0, `${trigger}: GO without write asks 0 syncs`)
      void h.send('s', { type: 'SILENT' })
      void h.send('s', { type: 'SILENT' })
      equal(s.store.count(), 2, `${trigger}: silent writes committed`)
      equal(s.store.syncTargets(), [1], `${trigger}: the first silent turn started a sync while work was in flight`)

      if (trigger === 'output') {
        void h.send('s', { type: 'LOUD' })
        equal(s.store.syncCount(), 1, 'output waits on the first sync')
      } else if (trigger === 'quiescence') {
        finishWork()
        equal(s.store.syncCount(), 1, 'quiescence adds no duplicate wait')
      } else {
        void h.stop()
        equal(s.store.syncCount(), 1, 'stop adds no duplicate wait')
      }
      flushQueued()
      equal(s.store.syncTargets(), [1, 2], 'one follow-up covers the remaining write')
      h.close('done')
    }

    // 5b. Silent writes sync both when idle and while waiting on an asynchronous hold release.

    {
      const { s, flushQueued } = makeManualSim()
      const h = host({ kernel, store: s.store, clock: s.clock, calls: s.calls })
      const st = define({
        data: {},
        on: {
          SILENT: () => {
            s.store.put('quiet', 1)
          },
        },
      })
      h.start('s', st)
      flushQueued()
      equal(s.store.syncCount(), 0)
      const p = h.send('s', { type: 'SILENT' })
      equal(s.store.syncCount(), 1, 'write-only step on an already-idle system asks for 1 sync via turn() quiescence')
      flushQueued()
      await p
      equal(s.store.durableGet('quiet'), 1)
      h.close('done')
    }
    {
      const { s, flushQueued } = makeManualSim()
      let finishRelease
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: (what, _id, job, landed) => {
          if (what === 'release') {
            finishRelease = () => landed({ ok: true, value: job() })
            return
          }
          landed({ ok: true, value: job() })
        },
      })
      const st = define({
        initial: 'held',
        data: {},
        states: {
          held: {
            holds: { h1: { acquire: () => 'r', release: () => {} } },
            on: { LEAVE: () => ({ at: 'free' }) },
          },
          free: {
            on: {
              SILENT: () => {
                s.store.put('after-release', 1)
              },
            },
          },
        },
      })
      h.start('s', st)
      flushQueued()
      await h.send('s', { type: 'LEAVE' })
      ok(finishRelease !== undefined, 'hold release is in flight (landing === 1)')
      const p = h.send('s', { type: 'SILENT' })
      equal(s.store.syncCount(), 1, 'the silent write does not wait for hold release')
      finishRelease()
      equal(s.store.syncCount(), 1, 'release does not ask twice')
      flushQueued()
      await p
      equal(s.store.durableGet('after-release'), 1)
      h.close('done')
    }

    // 5c. Lower-commit output step queued behind a higher held write-only step asks sync up to max commit
    {
      let commit = 2
      let durable = 2
      let told
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            let wrote = false
            const before = commit
            run((fn) => fn())
            // Write-only step bumps commit to 3; read-only GET reports snapshot commit 2
            if (commit === before) return { kind: 'committed', commit: before === 3 ? 2 : commit }
            void wrote
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
      })
      const st = define({
        initial: 'busy',
        data: { n: 0 },
        states: {
          busy: {
            run: { work: () => new Promise(() => {}), done: () => {} },
            on: {
              SILENT: () => {
                commit = 3
              },
            },
            answers: { GET: (_a, { data }) => data.n },
          },
        },
      })
      h.start('s', st)
      // Write-only step commits at 3 (no output, work running -> 0 syncs)
      void h.send('s', { type: 'SILENT' })
      equal(syncTargets, [3], 'silent step asks for commit 3 while work runs')
      // Read-only ask at snapshot commit 2 is blocked behind held commit 3 -> host must ask sync(3), not sync(2)
      const ask = h.ask('s', 'GET', {})
      equal(syncTargets, [3], 'host asks sync(3) covering the blocking commit ahead of lower-commit output step')
      durable = 3
      told.durable(3)
      equal(await ask.outcome, { ok: true, value: 0 })
      h.close('done')
    }

    // 5d. Partial watch.durable(1) while sync(2) is in flight neither clears syncAsk nor starts a second sync nor resets softMs
    {
      const clock = manualClock()
      let commit = 0
      let durable = 0
      let told
      const syncTargets = []
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock,
        sync: { softMs: 1000, hardMs: 5000 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({
        data: { n: 0 },
        on: {
          TWO: (_e, { data, raise }) => {
            if (data.n === 0) raise({ type: 'SECOND' })
            return { data: { n: data.n + 1 } }
          },
        },
        internal: { SECOND: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
      })
      h.start('s', st) // commit 1 -> sync(1)
      equal(syncTargets, [1])
      durable = 1
      told.durable(1)
      // Queue commit 2, and inside the same turn let sync(2) not finish yet; then advance commit 3 via a second step before sync(2) resolves
      // Actually: ask sync(3) via 2 steps in one turn (start already left at 1, so queue 2 sends by triggering from a subscriber? Or directly have commit jump by 2!)
      commit = 2 // next step will commit at 3
      void h.send('s', { type: 'TWO' })
      equal(syncTargets, [1, 3], 'host asked sync(3)')
      clock.advance(600)
      // Partial durable(2) < target(3) arrives at 600ms
      durable = 2
      told.durable(2)
      equal(syncTargets, [1, 3], 'partial watch.durable(2) must not start a second concurrent sync')
      // Only 400ms more reaches the original 1000ms softMs timer (must not have been cancelled/reset)
      clock.advance(400)
      equal(defects.length, 1, 'softMs fired on original schedule despite partial durable(2)')
      ok(defects[0].includes('commit 3'))
      h.close('done')
    }
    // 5e. A child ending adds no duplicate wait to a silent turn
    {
      const { s, flushQueued } = makeManualSim()
      let finishRelease
      const h = host({
        kernel,
        store: s.store,
        clock: s.clock,
        calls: (what, _id, job, landed) => {
          if (what === 'work') {
            void job()
            return
          }
          if (what === 'release') {
            finishRelease = () => landed({ ok: true, value: job() })
            return
          }
          landed({ ok: true, value: job() })
        },
      })
      const childDef = define({
        data: {},
        holds: { h1: { acquire: () => 'r', release: () => {} } },
      })
      const parentDef = define({
        initial: 'withKid',
        data: {},
        run: { work: () => new Promise(() => {}), done: () => {} },
        states: {
          withKid: {
            starts: { kid: { state: childDef } },
            on: { DROP: () => ({ at: 'withoutKid' }) },
          },
          withoutKid: {
            on: {
              SILENT: () => {
                s.store.put('silent-under-parent', 1)
              },
            },
          },
        },
      })
      h.start('p', parentDef)
      flushQueued()
      await h.send('p', { type: 'DROP' })
      ok(finishRelease !== undefined, 'child hold release is in flight')
      equal(s.store.syncCount(), 0)
      void h.send('p', { type: 'SILENT' })
      equal(s.store.syncCount(), 1, 'the silent write syncs while the parent works')
      // Completing child hold release emits [{ kind: 'ended', ref: 'p/kid' }, { kind: 'log' }] -> NOT a visible output
      finishRelease()
      equal(s.store.syncCount(), 1, 'child ended adds no duplicate sync')
      h.close('done')
    }

    // 5f. sim().store.answerSyncNext is one-shot and reverts to syncMode on the next sync
    {
      const { s, clock, flushQueued } = makeManualSim()
      const h = host({ kernel, store: s.store, clock, calls: s.calls })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
      })
      h.start('s', st)
      flushQueued()
      s.store.answerSyncNext({ kind: 'late', afterMs: 50 })
      const p1 = h.send('s', { type: 'PUT' })
      // First sync uses one-shot 'late' (not ready at t=0)
      flushQueued()
      equal(s.store.durableCount(), 0, 'first sync used one-shot late answer (50ms)')
      clock.advance(50)
      await p1
      equal(s.store.durableCount(), 1)
      // Second sync reverts to default syncMode ('durable' at t=0 via queued microtask, NOT 'late')
      const p2 = h.send('s', { type: 'PUT' })
      flushQueued()
      await p2
      equal(s.store.durableCount(), 2, 'second sync reverted to default syncMode after one-shot answerSyncNext')
      h.close('done')
    }

    // 5g. Trailing write-only step after an output step in the same turn is synced with the output while work is running
    {
      let commit = 0
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
      })
      const st = define({
        initial: 'busy',
        data: { n: 0 },
        states: {
          busy: {
            run: { work: () => new Promise(() => {}), done: () => {} },
            on: {
              LOUD: (_e, { data }) => {
                commit += 1
                return { data: { n: data.n + 1 } }
              },
              SILENT: () => {
                commit += 1
              },
            },
          },
        },
      })
      h.start('s', st)
      let startedBatch = false
      h.subscribe(() => {
        if (startedBatch) return
        startedBatch = true
        void h.send('s', { type: 'LOUD' }) // commit 1 (hasOutput: true)
        void h.send('s', { type: 'SILENT' }) // commit 2 (hasOutput: false)
      })
      h.start('trigger', define({ data: { go: false }, on: { GO: () => ({ data: { go: true } }) } }))
      void h.send('trigger', { type: 'GO' })
      equal(syncTargets, [2], 'the end of the turn covers the trailing silent commit too')
      h.close('done')
    }

    // 5h. Same turn launching work (kernel.idle === false, landing === 0 while launch is held in gate) + silent write includes silent commit 2
    {
      let commit = 0
      const syncTargets = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
      })
      const st = define({
        initial: 'idle',
        data: {},
        states: {
          idle: {
            on: {
              ENTER_BUSY: () => {
                commit += 1
                return { at: 'busy' }
              },
            },
          },
          busy: {
            run: { work: () => new Promise(() => {}), done: () => {} },
            on: {
              SILENT: () => {
                commit += 1
              },
            },
          },
        },
      })
      h.start('s', st)
      let startedBatch = false
      h.subscribe(() => {
        if (startedBatch) return
        startedBatch = true
        void h.send('s', { type: 'ENTER_BUSY' }) // commit 1: launches work -> kernel.idle === false, landing === 0 (launch held in gate)
        void h.send('s', { type: 'SILENT' }) // commit 2: write-only (hasOutput === false)
      })
      h.start('trigger', define({ data: { go: false }, on: { GO: () => ({ data: { go: true } }) } }))
      void h.send('trigger', { type: 'GO' })
      equal(syncTargets, [2], 'a held work launch cannot prevent the trailing write from syncing')
      h.close('done')
    }

    // 5i. While stop() is active (stopping === true) and a hold release is still landing (quiescent === false),
    //     a silent write still forces maybeAskSync(true) immediately
    {
      let commit = 0
      const syncTargets = []
      let finishRelease
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: (upTo) => {
            syncTargets.push(upTo)
          },
        },
        clock: manualClock(),
        calls: (what, _id, job, landed) => {
          if (what === 'release') {
            finishRelease = () => landed({ ok: true, value: job() })
            return
          }
          landed({ ok: true, value: job() })
        },
      })
      h.start('s1', define({ data: {}, holds: { h1: { acquire: () => 'r', release: () => {} } } }))
      // stop() stops s1 (commit 0 <= durable 0), starts async release (landing === 1, quiescent === false), and sets stopping = true
      void h.stop()
      ok(finishRelease !== undefined, 's1 release is landing while stop() is active')
      h.start(
        's2',
        define({
          data: {},
          on: {
            SILENT: () => {
              commit += 1
            },
          },
        }),
      )
      void h.send('s2', { type: 'SILENT' })
      equal(syncTargets, [1], 'stopping === true forces sync(1) on write-only step even while quiescent is false')
      h.close('done')
    }
  })

  // holds: gate.sync-bounds
  test(`${name}: two-tier sync time and held-step bounds, sync throw/reject as stop, and stop() bounded by softMs`, async () => {
    const manualClock = () => {
      let now = 0
      const timers = []
      return {
        now: () => now,
        after: (ms, run) => {
          const entry = { due: now + ms, run, cancelled: false }
          timers.push(entry)
          return () => {
            entry.cancelled = true
          }
        },
        advance: (ms) => {
          now += ms
          for (let progressed = true; progressed;) {
            progressed = false
            for (const entry of timers) {
              if (!entry.cancelled && entry.due <= now) {
                entry.cancelled = true
                entry.run()
                progressed = true
                break
              }
            }
          }
        },
      }
    }

    // Invalid sync options throw TypeError
    for (const bad of [
      { turnSteps: 0 },
      { turnSteps: 1.5 },
      { softMs: -1 },
      { softMs: Number.NaN },
      { hardMs: Number.POSITIVE_INFINITY },
      { softMs: 2000, hardMs: 1000 },
      { softHeld: 0 },
      { softHeld: 1.5 },
      { softHeld: 10, hardHeld: 5 },
      { hardHeld: 1.5 },
    ]) {
      let threw = false
      try {
        host({
          kernel,
          store: {
            watermark: false,
            step: (r) => (r((f) => f()), { kind: 'committed', commit: 0 }),
            committed: () => 0,
            durable: () => 0,
            watch: () => () => {},
          },
          clock: manualClock(),
          sync: bad,
        })
      } catch (err) {
        threw = err instanceof TypeError
      }
      ok(threw, `invalid sync option ${JSON.stringify(bad)} throws TypeError`)
    }

    // 1. Soft time -> refuses outside asks naming bound + 1 defect, send still taken, late sync recovers; hard time -> stop (never loss)
    {
      const clock = manualClock()
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'late', afterMs: 1500 } },
      )
      const defects = []
      const endedAsks = []
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        watch: { ended: (to, outcome) => void endedAsks.push([to, outcome.ok ? 'ok' : outcome.failure.kind]) },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
        answers: { GET: (_a, { data }) => data.n },
      })
      h.start('s', st)
      const p1 = h.send('s', { type: 'PUT' })
      clock.advance(1000)
      equal(h.closed(), false, 'soft time bound does NOT close gate')
      equal(defects.length, 1, 'soft time raises 1 defect')
      ok(defects[0].includes('1000 ms'), `soft time defect names bound: ${defects[0]}`)
      const refused = await h.ask('s', 'GET', {}, { from: 'req-soft' }).outcome
      equal(refused.ok, false)
      equal(refused.failure.kind, 'unavailable', 'ask past soft time ends unavailable')
      ok(refused.failure.message.includes('1000 ms'), 'refusal names soft time bound')
      equal(endedAsks, [['req-soft', 'unavailable']], 'soft-bound refusal invokes end(from) and notifies watch.ended')
      // Send is still taken during soft stall
      const p2 = h.send('s', { type: 'PUT' })
      equal(s.store.count(), 2, 'send still taken past soft time')
      // Late sync answers at 1500ms -> confirms ONLY upTo=1 (not commit 2), ordinary success
      clock.advance(500)
      await p1
      equal(s.store.durableCount(), 1, 'late sync confirmed only asked upTo=1, not commit 2 that arrived during sync')
      equal(h.read('s')?.data.n, 1, 'reader sees commit 1 before commit 2 is synced')
      s.store.sync()
      await p2
      equal(h.closed(), false, 'late sync answering after soft time is ordinary success')
      // Retrying the exact same `{ from }` name after recovery succeeds (refused ask was removed from `open`)
      const okAsk = await h.ask('s', 'GET', {}, { from: 'req-soft' }).outcome
      equal(okAsk, { ok: true, value: 2 }, 'asks work again after late sync answers (reusing refused from name)')
      equal(endedAsks, [
        ['req-soft', 'unavailable'],
        ['req-soft', 'ok'],
      ])
      h.close('done')
      equal(endedAsks.length, 2, 'closing does not re-end previously refused ask')
    }

    // 2. Hard time bound closes gate as stop (unconfirmed, NEVER lost), resolves pre-registered settled(), and does not cancel an already-expired hard timer
    {
      const baseClock = manualClock()
      let cancelCalls = 0
      const clock = {
        now: baseClock.now,
        after: (ms, run) => {
          const cancel = baseClock.after(ms, run)
          return () => {
            cancelCalls += 1
            cancel()
          }
        },
        advance: baseClock.advance,
      }
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'never' } },
      )
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      const st = define({
        data: { n: 0 },
        answers: { SAVE: (_a, { data }) => (s.store.put('k', 1), data.n + 1) },
      })
      h.start('s', st)
      const asking = h.ask('s', 'SAVE', {})
      let settled = false
      const settledP = h.settled().then(() => {
        settled = true
      })
      clock.advance(1000)
      equal(h.closed(), false, 'still open at 1000ms')
      clock.advance(29_000)
      ok(h.closed(), 'closed at hard time 30000ms')
      await settledP
      equal(settled, true, 'pre-registered settled() resolves when hardMs closes host')
      equal(cancelCalls, 0, 'expired softMs/hardMs timers are cleared before stopBySync (never cancelled after firing)')
      const out = await asking.outcome
      equal(out.ok, false)
      equal(out.failure.kind, 'unconfirmed', 'hard time closes as unconfirmed, never lost')
      ok(!closed[0].startsWith('lost: '), 'hard time onClose is not a loss')
      ok(
        defects.some((m) => m.includes('30000 ms')),
        'hard time defect names bound',
      )
    }

    // 3. Soft and hard held-step bounds
    {
      const clock = manualClock()
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'never' } },
      )
      const defects = []
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        sync: { softHeld: 2, hardHeld: 4 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
        answers: { GET: (_a, { data }) => data.n },
      })
      h.start('s', st)
      const a1 = h.ask('s', 'GET', {}) // durable=0 -> leaves immediately
      equal(await a1.outcome, { ok: true, value: 0 })
      void h.send('s', { type: 'PUT' }) // held: 1
      equal(defects.length, 0)
      void h.send('s', { type: 'PUT' }) // held: 2 -> softHeld
      equal(h.closed(), false)
      equal(defects.length, 1)
      ok(defects[0].includes('2 held steps'), `soft held defect names bound: ${defects[0]}`)
      const ref = await h.ask('s', 'GET', {}).outcome
      equal(ref.ok, false)
      equal(ref.failure.kind, 'unavailable')
      ok(ref.failure.message.includes('2 held steps'))
      void h.send('s', { type: 'PUT' }) // held: 3 -> still taken, no duplicate soft defect
      equal(defects.length, 1)
      equal(h.closed(), false)
      void h.send('s', { type: 'PUT' }) // held: 4 -> hardHeld closes as stop
      ok(h.closed(), 'hardHeld closed gate as stop')
      equal(defects.length, 2)
      ok(defects[1].includes('4 held steps'))
    }

    // 3b. Partial drain leaving `leaving.length === softHeld` keeps softCountTripped active (still refuses asks, no duplicate defect)
    {
      let commit = 0
      let durable = 0
      let told
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock: manualClock(),
        sync: { softHeld: 2, hardHeld: 6 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => {
            commit += 1
            return { data: { n: data.n + 1 } }
          },
        },
        answers: { GET: (_a, { data }) => data.n },
      })
      h.start('s', st)
      void h.send('s', { type: 'PUT' }) // held 1 (commit 1)
      void h.send('s', { type: 'PUT' }) // held 2 (commit 2) -> trips softHeld
      void h.send('s', { type: 'PUT' }) // held 3 (commit 3)
      equal(defects.length, 1)
      // Partially advance durable past commit 1 ONLY -> leaving.length drops from 3 to 2 (=== softHeld)
      durable = 1
      told.durable(1)
      const stillRefused = await h.ask('s', 'GET', {}).outcome
      equal(stillRefused.ok, false)
      equal(stillRefused.failure.kind, 'unavailable', 'leaving.length === softHeld keeps asks refused')
      ok(stillRefused.failure.message.includes('2 held steps'))
      equal(defects.length, 1, 'no duplicate softHeld defect while staying at softHeld')
      // Advance durable past commit 2 -> leaving.length drops to 1 (< softHeld) -> asks resume (after commit 3 syncs)
      durable = 3
      told.durable(3)
      equal(await h.ask('s', 'GET', {}).outcome, { ok: true, value: 3 })
      h.close('done')
    }

    // 3c. Equal boundary softHeld === hardHeld is valid (does not throw) and closes as stop at that count,
    //     and softCountTripped clears BEFORE subscribers run so a subscriber ask succeeds as leaving drops below softHeld
    {
      let commit = 0
      const hEq = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: () => {},
        },
        clock: manualClock(),
        sync: { softHeld: 2, hardHeld: 2 },
        outside: { defect: () => {} },
      })
      hEq.start('s', define({ data: {}, on: { PUT: () => {} } })) // held 1
      equal(hEq.closed(), false)
      void hEq.send('s', { type: 'PUT' }) // held 2 -> closes at softHeld === hardHeld
      ok(hEq.closed(), 'softHeld === hardHeld is accepted and closes at 2 held steps')
    }
    {
      let commit = 0
      let durable = 0
      let told
      let subAsk
      const hSub = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock: manualClock(),
        sync: { softHeld: 2, hardHeld: 5 },
        outside: { defect: () => {} },
      })
      const st = define({
        data: { n: 0 },
        on: {
          PUT: (_e, { data }) => {
            commit += 1
            return { data: { n: data.n + 1 } }
          },
        },
        answers: { GET: (_a, { data }) => data.n },
      })
      hSub.start('s', st)
      void hSub.send('s', { type: 'PUT' }) // commit 1 (held 1)
      void hSub.send('s', { type: 'PUT' }) // commit 2 (held 2 -> softCountTripped = true)
      hSub.subscribe(() => {
        if (subAsk === undefined && hSub.read('s')?.data.n === 1) {
          // leaving.length has already shifted from 2 -> 1 (< softHeld=2), so softCountTripped MUST be false here
          subAsk = hSub.ask('s', 'GET', {})
        }
      })
      durable = 1
      told.durable(1)
      ok(subAsk !== undefined, 'subscriber ran and issued ask when commit 1 left')
      durable = 2
      told.durable(2)
      equal(await subAsk.outcome, { ok: true, value: 2 }, 'subscriber ask was not refused unavailable')
      hSub.close('done')
    }

    // 4. Store.sync throw and Promise rejection both close as stop (unconfirmed, NEVER loss) with 1 defect carrying error
    for (const mode of ['throw', 'reject']) {
      const clock = manualClock()
      const syncErr = new Error(`sync ${mode} boom`)
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: mode, error: syncErr } },
      )
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        outside: { defect: (d) => void defects.push(d) },
      })
      h.onClose((why) => void closed.push(why))
      const st = define({
        data: {},
        answers: { SAVE: () => (s.store.put('k', 1), 'ok') },
      })
      h.start('s', st)
      const asking = h.ask('s', 'SAVE', {})
      let settled = false
      const settledP = h.settled().then(() => {
        settled = true
      })
      // Synchronous throw closes immediately before any microtask; Promise rejection closes asynchronously on rejection turn
      equal(
        h.closed(),
        mode === 'throw',
        `sync ${mode}: closed synchronously before microtask === ${String(mode === 'throw')}`,
      )
      const out = await asking.outcome
      await settledP
      equal(settled, true, `sync ${mode}: pre-registered settled() resolves when host closes`)
      ok(h.closed(), `sync ${mode} closed host`)
      equal(out.ok, false)
      equal(out.failure.kind, 'unconfirmed', `sync ${mode} ends ask unconfirmed, never lost`)
      equal(defects.length, 1, `sync ${mode} raises exactly 1 defect`)
      ok(defects[0].message.includes(`sync ${mode} boom`), `sync ${mode} defect carries reason`)
      equal(defects[0].error, syncErr, `sync ${mode} defect attaches the thrown/rejected error`)
      ok(!closed[0].startsWith('lost: '), `sync ${mode} does not close as loss`)
      ok(
        closed[0].startsWith('sync failed: ') && closed[0].includes(`sync ${mode} boom`),
        `sync ${mode} onClose carries "sync failed: " prefix and reason (got "${closed[0]}")`,
      )
    }

    // 4b. Store.sync returning a hostile/throwing thenable (object or function thenable, throwing .then() or getter)
    //     closes cleanly as stop without throwing out of turn()
    for (const kind of ['then-throws', 'getter-throws-first', 'getter-throws-second', 'fn-thenable']) {
      let commit = 0
      let accesses = 0
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: () =>
            new Proxy(kind === 'fn-thenable' ? () => {} : {}, {
              get(_t, prop) {
                if (prop !== String('then')) return undefined
                if (kind === 'fn-thenable') {
                  return (_ok, fail) => {
                    fail(new Error('function thenable rejected'))
                  }
                }
                if (kind === 'then-throws') {
                  return () => {
                    throw new Error('hostile thenable .then() threw')
                  }
                }
                if (kind === 'getter-throws-first') {
                  throw new Error('hostile .then getter threw')
                }
                accesses += 1
                if (accesses > 1) throw new Error('second .then access should never occur')
                return (_ok, fail) => {
                  fail(new Error('single-read thenable rejected'))
                }
              },
            }),
        },
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      const st = define({ data: {}, answers: { SAVE: () => 'ok' } })
      h.start('s', st)
      ok(h.closed(), `${kind}: host closed cleanly as stop instead of throwing`)
      equal(defects.length, 1, `${kind}: raised 1 defect`)
      ok(!closed[0].startsWith('lost: '), `${kind}: closed as stop, not loss`)
      if (kind === 'getter-throws-second') {
        equal(accesses, 1, 'host read .then getter exactly once')
        ok(defects[0].includes('single-read thenable rejected'))
      }
      if (kind === 'fn-thenable') {
        ok(defects[0].includes('function thenable rejected'))
      }
    }

    // 4b2. Throwing sync-timer cancel() is isolated by safe('timer', cancel) so publication finishes cleanly
    {
      let commit = 0
      let durable = 0
      let told
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock: {
          now: () => 0,
          after: () => () => {
            throw new Error('sync timer cancel threw')
          },
        },
      })
      h.start('s', define({ data: { ok: true } }))
      durable = 1
      told.durable(1)
      equal(h.closed(), false, 'throwing sync-timer cancel() does not close or abort turn')
      equal(h.read('s')?.data.ok, true, 'step still published despite throwing timer cancel')
      equal(h.faults.length, 1, 'throwing sync-timer cancel() recorded 1 fault')
      h.close('done')
    }

    // 4b3. Re-entrant stop() called while softTimeTripped === true when watch.durable(target) is already queued ahead of it
    //      does NOT close the host because softTimeTripped clears before stop()'s second turn runs (even while stopping stays true)
    {
      const clock = manualClock()
      let commit = 0
      let durable = 0
      let told
      let stopP
      let finishRelease
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock,
        calls: (what, _id, job, landed) => {
          if (what === 'release') {
            finishRelease = () => landed({ ok: true, value: job() })
            return
          }
          landed({ ok: true, value: job() })
        },
        sync: { softMs: 100, hardMs: 5000 },
        outside: {
          defect: () => {
            // Inside the softMs defect callback (busy === true, softTimeTripped === true):
            // 1. Queue watch.durable(1) ahead in `waiting` (will clear softTimeTripped)
            // 2. Call h.stop() re-entrantly (queues stop + its softTimeTripped check AFTER watch.durable(1);
            //    async hold release keeps stopping === true when the second turn() runs)
            durable = 1
            told.durable(1)
            stopP = h.stop()
          },
        },
      })
      h.start(
        's',
        define({
          data: {},
          holds: { h1: { acquire: () => 'r', release: () => {} } },
          on: {
            PUT: () => {
              commit += 1
            },
          },
        }),
      )
      void h.send('s', { type: 'PUT' }) // commit 1 -> sync(1)
      clock.advance(100) // triggers softMs defect -> queues durable(1) then h.stop()
      ok(stopP !== undefined)
      ok(finishRelease !== undefined, 'async hold release keeps stopping === true while softTimeTripped is false')
      equal(h.closed(), false, 're-entrant stop() after queued durable(1) cleared softTimeTripped stays open')
      finishRelease()
      await stopP
      equal(h.closed(), false, 're-entrant stop() finishes cleanly without closing host')
      h.close('done')
    }

    // 4c. Tripping BOTH soft time AND soft held-steps bounds simultaneously reports both bounds in ask refusal
    {
      const clock = manualClock()
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'never' } },
      )
      const defects = []
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        sync: { softMs: 100, hardMs: 5000, softHeld: 2, hardHeld: 10 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
        answers: { GET: (_a, { data }) => data.n },
      })
      h.start('s', st)
      void h.send('s', { type: 'PUT' }) // held 1
      void h.send('s', { type: 'PUT' }) // held 2 -> softHeld tripped
      clock.advance(100) // -> softMs tripped too
      equal(h.closed(), false)
      const refused = await h.ask('s', 'GET', {}).outcome
      equal(refused.ok, false)
      equal(refused.failure.kind, 'unavailable')
      ok(
        refused.failure.message.includes('100 ms time') && refused.failure.message.includes('2 held steps'),
        `expected combined soft bounds message, got: ${refused.failure.message}`,
      )
      h.close('done')
    }

    // 4d. After a clean stop() completes on an open host, reusing the host resets `stopping` so a later slow sync does NOT close at softMs
    {
      const clock = manualClock()
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'late', afterMs: 50 } },
      )
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        sync: { softMs: 500, hardMs: 5000 },
        outside: { defect: () => {} },
      })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
      })
      h.start('s', st)
      const stopP = h.stop()
      clock.advance(50)
      await stopP
      equal(h.closed(), false, 'clean stop() leaves host open')
      // Now make sync never answer and start a new state
      s.store.setSyncAnswer({ kind: 'never' })
      h.start('s2', st)
      void h.send('s2', { type: 'PUT' })
      clock.advance(500)
      equal(h.closed(), false, 'reused host after clean stop() does not close at softMs (stopping was reset)')
      h.close('done')
    }

    // 4e. Store.sync promise rejecting AFTER watch.durable(target) already confirmed that target is ignored (stale failSync)
    {
      let commit = 0
      let durable = 0
      let told
      let rejectSync
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () =>
            new Promise((_resolve, reject) => {
              rejectSync = reject
            }),
        },
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({
        data: {},
        on: {
          PUT: () => {
            commit += 1
          },
        },
        answers: { GET: () => 'alive' },
      })
      h.start('s', st)
      const p1 = h.send('s', { type: 'PUT' })
      // Confirm commit 1 BEFORE the sync promise rejects
      durable = 1
      told.durable(1)
      await p1
      rejectSync(new Error('stale sync rejection after durable'))
      await Promise.resolve()
      await Promise.resolve()
      equal(h.closed(), false, 'stale sync rejection after watch.durable(target) leaves host open')
      equal(defects, [], 'stale sync rejection raises no defect')
      equal(await h.ask('s', 'GET', {}).outcome, { ok: true, value: 'alive' })
      h.close('done')
    }

    // 4f. Cancelled hardMs timer firing late after a late-sync recovery (softMs < t < hardMs) is ignored
    {
      let now = 0
      const allTimers = []
      const clock = {
        now: () => now,
        after: (ms, run) => {
          const entry = { ms, due: now + ms, run, cancelled: false }
          allTimers.push(entry)
          return () => {
            entry.cancelled = true
          }
        },
      }
      let commit = 0
      let durable = 0
      let told
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock,
        sync: { softMs: 100, hardMs: 500 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      const st = define({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } })
      h.start('s', st) // arms softMs (100ms)
      equal(allTimers.length, 1)
      // Fire softMs -> trips soft bound and arms hardMs (400ms remaining)
      now = 100
      allTimers[0].run()
      equal(defects.length, 1)
      equal(allTimers.length, 2, 'hardMs timer was armed after softMs')
      const hardTimer = allTimers[1]
      // Late sync confirms commit 1 before hardMs -> cancels hardMs timer
      now = 200
      durable = 1
      told.durable(1)
      equal(hardTimer.cancelled, true, 'late sync recovery cancelled hardMs timer')
      // Fire the cancelled hardMs timer late anyway
      now = 600
      hardTimer.run()
      equal(h.closed(), false, 'late cancelled hardMs timer does not close recovered host')
      equal(defects.length, 1, 'late cancelled hardMs timer raises no second defect')
      h.close('done')
    }

    // 4g. Stopping a single state h.stop('s1') does NOT latch `stopping`, so a later slow sync on 's2' stays open at softMs
    {
      const clock = manualClock()
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'durable' } },
      )
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        sync: { softMs: 500, hardMs: 5000 },
        outside: { defect: () => {} },
      })
      const st = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (s.store.put('k', data.n + 1), { data: { n: data.n + 1 } }) },
      })
      h.start('s1', st)
      h.start('s2', st)
      const stopOne = h.stop('s1')
      clock.advance(0)
      await stopOne
      equal(h.closed(), false)
      // Now stall sync on s2: crossing softMs must NOT close as if whole-host stop() were active
      s.store.setSyncAnswer({ kind: 'never' })
      void h.send('s2', { type: 'PUT' })
      clock.advance(500)
      equal(h.closed(), false, 'single-state stop(ref) does not turn softMs into a hard close')
      h.close('done')
    }

    // 4h. Duplicate expiry of the same softMs timer emits only 1 soft defect and arms only 1 hardMs timer
    {
      let now = 0
      const allTimers = []
      const clock = {
        now: () => now,
        after: (ms, run) => {
          const entry = { ms, due: now + ms, run, cancelled: false }
          allTimers.push(entry)
          return () => {
            entry.cancelled = true
          }
        },
      }
      let commit = 0
      const defects = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((fn) => fn()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
          sync: () => {},
        },
        clock,
        sync: { softMs: 100, hardMs: 500 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.start('s', define({ data: {} }))
      equal(allTimers.length, 1)
      now = 100
      allTimers[0].run()
      allTimers[0].run() // duplicate expiry of the exact same softMs timer
      equal(defects.length, 1, 'duplicate softMs expiry raises only 1 soft defect')
      equal(allTimers.length, 2, 'duplicate softMs expiry arms only 1 hardMs timer')
      h.close('done')
      equal(
        allTimers[1].cancelled,
        true,
        'duplicate softMs expiry must not clobber hardMs cancel handle (hardMs timer is cancelled on close)',
      )
    }

    // 5. Graceful stop() waits for last sync no longer than softMs (never waits for hardMs), closing as stop (never loss, 0 defects),
    //    resolving pre-registered settled(), and clearing cancelSyncTimer before stopOnSoftTimeout
    {
      const baseClock = manualClock()
      let cancelCalls = 0
      const clock = {
        now: baseClock.now,
        after: (ms, run) => {
          const cancel = baseClock.after(ms, run)
          return () => {
            cancelCalls += 1
            cancel()
          }
        },
        advance: baseClock.advance,
      }
      const s = sim(
        { later: () => {}, clock: { now: clock.now, after: clock.after } },
        { watermark: true, syncAnswer: { kind: 'never' } },
      )
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: s.store,
        clock,
        calls: s.calls,
        sync: { softMs: 500, hardMs: 30_000 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      const st = define({
        data: { n: 0 },
        answers: { SAVE: (_a, { data }) => (s.store.put('k', 1), data.n + 1) },
      })
      h.start('s', st)
      const heldAsk = h.ask('s', 'SAVE', {})
      let settled = false
      const settledP = h.settled().then(() => {
        settled = true
      })
      let stopped = false
      const stopP = h.stop().then(() => {
        stopped = true
      })
      clock.advance(499)
      await Promise.resolve()
      equal(stopped, false, 'stop() waits up to softMs')
      clock.advance(1)
      await stopP
      await settledP
      equal(settled, true, 'pre-registered settled() resolves when stop() softMs timeout closes host')
      equal(cancelCalls, 0, 'expired softMs timer is cleared before stopOnSoftTimeout (never cancelled after firing)')
      equal(stopped, true, 'stop() closes at softMs (500ms) instead of waiting for hardMs (30000ms)')
      ok(h.closed(), 'gate closed as stop after stop() softMs timeout')
      const out = await heldAsk.outcome
      equal(out.ok, false)
      equal(out.failure.kind, 'unconfirmed', 'stop() softMs timeout ends held ask unconfirmed, never lost')
      equal(defects, [], 'stop() softMs timeout emits no defect')
      equal(closed.length, 1)
      ok(
        !closed[0].startsWith('lost: ') && closed[0].includes('500 ms'),
        `stop() softMs timeout closes with stop timeout reason (got "${closed[0]}")`,
      )
    }

    // 5b. Overlapping stop() calls keep `stopping = true` until ALL stop() calls finish, so the second still times out at softMs
    //     and passes real `durable` (not 0) to stopOnSoftTimeout so already-left commits never become a false loss
    {
      const clock = manualClock()
      let commit = 0
      let durable = 0
      let told
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit: ++commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock,
        sync: { softMs: 200, hardMs: 5000 },
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      h.start('s', define({ data: {} })) // commit 1
      durable = 1
      told.durable(1)
      const stop1 = h.stop() // commit 2
      const stop2 = h.stop() // commit 3
      // Confirm only commit 2 -> resolves stop1 while stop2 remains pending on commit 3 (durable === 2 > 0)
      durable = 2
      told.durable(2)
      await stop1
      equal(h.closed(), false, 'host still open waiting for stop2')
      // Advancing clock by softMs (200ms) must time out stop2 as a clean stop (0 defects, never false loss)
      clock.advance(200)
      await stop2
      ok(h.closed(), 'overlapping second stop() still timed out at softMs')
      equal(defects, [], 'stopOnSoftTimeout with durable=2 raises no false loss defect')
      equal(closed.length, 1)
      ok(!closed[0].startsWith('lost: '), `stopOnSoftTimeout with durable=2 closes as stop, got: ${closed[0]}`)
    }

    // 5c. Out-of-order watch.durable(lower) does NOT regress host's cached durable watermark, so a later sync rejection
    //     closes as stop (unconfirmed, never false loss)
    {
      let commit = 0
      let durable = 0
      let told
      let syncCalls = 0
      const defects = []
      const closed = []
      const h = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            run((fn) => fn())
            return { kind: 'committed', commit: ++commit }
          },
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {
            syncCalls += 1
            if (syncCalls === 2) return Promise.reject(new Error('second sync rejected'))
          },
        },
        clock: manualClock(),
        outside: { defect: (d) => void defects.push(d.message) },
      })
      h.onClose((why) => void closed.push(why))
      const st = define({
        data: {},
        answers: { SAVE: () => 'ok' },
      })
      h.start('s', st) // commit 1 -> sync 1
      durable = 1
      told.durable(1)
      equal(h.read('s')?.at, '', 'commit 1 left')
      // Out-of-order stale watch.durable(0) arrives after durable=1
      told.durable(0)
      // Step 2 sync rejects -> must close as stop (unconfirmed), NEVER a false loss from regressed durable
      const a2 = h.ask('s', 'SAVE', {})
      const out2 = await a2.outcome
      ok(h.closed(), 'sync rejection closed host')
      equal(out2.ok, false)
      equal(out2.failure.kind, 'unconfirmed', 'out-of-order durable(0) must not turn later stop into false loss')
      equal(defects.length, 1, 'only the sync failure defect is raised, no spurious loss defect')
      equal(closed.length, 1)
      ok(!closed[0].startsWith('lost: '), `expected stop close, got: ${closed[0]}`)
    }
  })

  // holds: host.step-ended-lost
  test(`${name}: StepEnded lost closes gate as loss in same turn, rejects send with CommitFailed('lost'), ends asks lost, and calls taken(false)`, async () => {
    const clock = { now: () => 0, after: () => () => {} }
    const s = sim({ later: () => {}, clock }, { watermark: true })
    const defects = []
    const closed = []
    const h = host({
      kernel,
      store: s.store,
      clock,
      calls: s.calls,
      outside: { defect: (d) => void defects.push(d.message) },
    })
    h.onClose((why) => void closed.push(why))
    const st = define({
      data: { n: 0 },
      on: { PUT: (_e, { data }) => (s.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
      answers: { SAVE: (_a, { data }) => (s.store.put(`s${data.n + 1}`, data.n + 1), data.n + 1) },
    })
    h.start('s', st)
    const r1 = h.ask('s', 'SAVE', {})
    s.store.sync()
    equal(await r1.outcome, { ok: true, value: 1 })

    // Commit step 2 unsynced, then lose tail in a new epoch
    const a2 = h.ask('s', 'SAVE', {})
    s.store.loseTail('epoch rolled back')
    equal(h.closed(), false, 'tail loss discovered on next step')

    // Next step returns { kind: 'lost', durable: 1, why: 'epoch rolled back' }
    await rejects(
      () => h.send('s', { type: 'PUT' }),
      (err) =>
        err instanceof CommitFailed &&
        err.kind === 'lost' &&
        err.cause === 'epoch rolled back' &&
        err.message.includes('epoch rolled back'),
    )
    ok(h.closed(), 'host closed as loss')
    const out2 = await a2.outcome
    equal(out2.ok, false)
    equal(out2.failure.kind, 'lost', 'open ask ended as lost')
    equal(defects.length, 1, 'exactly 1 defect raised (loss defect only, no failed-commit defect)')
    ok(defects[0].includes('the store lost what was committed after 1'), `loss defect wording: ${defects[0]}`)
    ok(!defects[0].includes('step event commit'), 'no failed-commit defect emitted')
    equal(closed.length, 1)
    ok(closed[0].startsWith('lost: '), `onClose begins with "lost: " (got "${closed[0]}")`)
    ok(closed[0].includes('epoch rolled back'), `onClose carries store loss reason (got "${closed[0]}")`)

    // StepEnded 'lost' passes ended.durable (not host's stale cached durable) to the gate so held steps <= ended.durable leave first
    {
      let commit = 0
      const lossCause = new Error('real tail loss cause')
      const defects4 = []
      const h4 = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => {
            if (commit >= 2) return { kind: 'lost', durable: 1, why: lossCause }
            run((f) => f())
            return { kind: 'committed', commit: ++commit }
          },
          committed: () => commit,
          durable: () => 0,
          watch: () => () => {},
        },
        clock,
        outside: { defect: (d) => void defects4.push(d.message) },
      })
      h4.start('s', st) // commit 1 (held; cached durable is 0)
      const ask2 = h4.ask('s', 'SAVE', {}) // commit 2 (held)
      await rejects(
        () => h4.send('s', { type: 'PUT' }),
        (err) =>
          err instanceof CommitFailed &&
          err.kind === 'lost' &&
          err.cause === lossCause &&
          err.message.includes('real tail loss cause'),
      )
      ok(h4.closed(), 'host closed as loss')
      equal(h4.read('s')?.data.n, 0, 'commit 1 (<= ended.durable 1) left before halting')
      const ask2Out = await ask2.outcome
      equal(ask2Out.ok, false)
      equal(ask2Out.failure.kind, 'lost', 'commit 2 (> ended.durable 1) ended lost')
      equal(defects4.length, 1)
      ok(defects4[0].includes('committed after 1'), `defect names ended.durable 1: ${defects4[0]}`)
    }

    // A start whose own step ends lost calls taken(false)
    const s2 = sim({ later: () => {}, clock }, { watermark: true })
    const st2 = define({
      data: { n: 0 },
      on: { PUT: (_e, { data }) => (s2.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
    })
    const h2 = host({ kernel, store: s2.store, clock, calls: s2.calls })
    h2.start('base', st2)
    void h2.send('base', { type: 'PUT' }) // commit 1 unsynced
    s2.store.loseTail('tail gone before start')
    let startTaken
    h2.start('second', st2, undefined, undefined, (started) => {
      startTaken = started
    })
    equal(startTaken, false, 'start whose step ends lost calls taken(false)')
    ok(h2.closed())

    // A start whose taken(false) callback throws on StepEnded 'lost' is isolated by safe('taken') so loss still closes host
    {
      const sTaken = sim({ later: () => {}, clock }, { watermark: true })
      const stTaken = define({
        data: { n: 0 },
        on: { PUT: (_e, { data }) => (sTaken.store.put(`k${data.n + 1}`, data.n + 1), { data: { n: data.n + 1 } }) },
      })
      const defsTaken = []
      const hTaken = host({
        kernel,
        store: sTaken.store,
        clock,
        calls: sTaken.calls,
        outside: { defect: (d) => void defsTaken.push(d.message) },
      })
      hTaken.start('base', stTaken)
      void hTaken.send('base', { type: 'PUT' }) // commit 1 unsynced
      sTaken.store.loseTail('tail gone before throwing taken')
      hTaken.start('second', stTaken, undefined, undefined, () => {
        throw new Error('taken callback exploded')
      })
      ok(hTaken.closed(), 'throwing taken(false) does not prevent StepEnded lost from closing host')
      equal(hTaken.faults.length, 1, 'throwing taken(false) recorded as 1 fault')
      equal(defsTaken.length, 1, 'loss defect still emitted after throwing taken(false)')
    }

    // Non-finite ended.durable on lost falls back safely to unknown without releasing held steps
    let commit = 0
    const s3 = {
      watermark: true,
      step: (run) => {
        if (commit === 0) {
          run((f) => f())
          commit = 1
          return { kind: 'committed', commit: 1 }
        }
        return { kind: 'lost', durable: Number.NaN, why: 'bad durable' }
      },
      committed: () => commit,
      durable: () => 0,
      watch: () => () => {},
    }
    const h3 = host({ kernel, store: s3, clock })
    h3.start('s', st)
    await rejects(
      () => h3.send('s', { type: 'PUT' }),
      (err) => err instanceof CommitFailed && err.kind === 'unknown',
    )
    equal(h3.read('s'), undefined, 'non-finite ended.durable released no held step')

    // close() when store.durable() regressed below what already left halts with onClose starting "lost: "
    {
      let commit = 0
      let durable = 0
      let told
      const closedRegress = []
      const hRegress = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((f) => f()), { kind: 'committed', commit: ++commit }),
          committed: () => commit,
          durable: () => durable,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: () => {},
        },
        clock,
        outside: { defect: () => {} },
      })
      hRegress.onClose((why) => void closedRegress.push(why))
      hRegress.start('s', st) // commit 1
      durable = 1
      told.durable(1)
      equal(hRegress.read('s')?.data.n, 0, 'commit 1 left')
      // Now store.durable() regresses to 0 when close() inspects it -> gate turns stop into halt
      durable = 0
      hRegress.close('closing after regression')
      ok(hRegress.closed())
      equal(closedRegress.length, 1)
      ok(
        closedRegress[0].startsWith('lost: '),
        `stop-induced halt must prefix onClose with "lost: " (got "${closedRegress[0]}")`,
      )
    }

    // Hostile error reasons (Error whose .message getter throws, null-prototype object, revoked Proxy)
    // in Store.sync throw and StepEnded 'lost' close cleanly via safeReason without throwing out of turn()
    const throwingMessageErr = new Error('hidden')
    Object.defineProperty(throwingMessageErr, 'message', {
      get() {
        throw new Error('message getter blew up')
      },
    })
    const nullProtoReason = Object.create(null)
    const { proxy: revokedReason, revoke } = Proxy.revocable({}, {})
    revoke()
    for (const hostile of [throwingMessageErr, nullProtoReason, revokedReason]) {
      // Through Store.sync throw
      {
        let c = 0
        const defs = []
        const hh = host({
          kernel,
          store: {
            watermark: true,
            step: (run) => (run((f) => f()), { kind: 'committed', commit: ++c }),
            committed: () => c,
            durable: () => 0,
            watch: () => () => {},
            sync: () => {
              throw hostile
            },
          },
          clock,
          outside: { defect: (d) => void defs.push(d.message) },
        })
        hh.start('s', st)
        ok(hh.closed(), 'hostile Store.sync throw closed host cleanly without throwing')
        equal(defs.length, 1)
      }
      // Through StepEnded 'lost'
      {
        let c = 0
        const defs = []
        const hh = host({
          kernel,
          store: {
            watermark: true,
            step: (run) => {
              if (c === 0) {
                run((f) => f())
                return { kind: 'committed', commit: ++c }
              }
              return { kind: 'lost', durable: 0, why: hostile }
            },
            committed: () => c,
            durable: () => 0,
            watch: () => () => {},
          },
          clock,
          outside: { defect: (d) => void defs.push(d.message) },
        })
        hh.start('s', st)
        await rejects(
          () => hh.send('s', { type: 'PUT' }),
          (err) => err instanceof CommitFailed && err.kind === 'lost' && err.cause === hostile,
        )
        ok(hh.closed(), 'hostile StepEnded lost reason closed host cleanly without throwing')
        equal(defs.length, 1)
      }
      // Through watch.lost(durable, hostile)
      {
        let told
        const defs = []
        const hh = host({
          kernel,
          store: {
            watermark: true,
            step: (run) => (run((f) => f()), { kind: 'committed', commit: 0 }),
            committed: () => 0,
            durable: () => 0,
            watch: (t) => {
              told = t
              return () => {}
            },
          },
          clock,
          outside: { defect: (d) => void defs.push(d.message) },
        })
        told.lost(0, hostile)
        ok(hh.closed(), 'hostile watch.lost reason closed host cleanly without throwing')
        equal(defs.length, 1)
      }
      // Through failCommit (StepEnded 'aborted' with hostile why)
      {
        const defs = []
        const hh = host({
          kernel,
          store: {
            watermark: false,
            step: () => ({ kind: 'aborted', why: hostile }),
            committed: () => 0,
            durable: () => 0,
            watch: () => () => {},
          },
          clock,
          outside: { defect: (d) => void defs.push(d.message) },
        })
        hh.start('s', st)
        ok(hh.closed(), 'hostile failCommit reason closed host cleanly without throwing')
        equal(defs.length, 1)
      }
    }
    // Ordinary Error passed to watch.lost formats via safeReason(error) -> error.message (not "Error: ...")
    {
      let told
      const defs = []
      const hh = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((f) => f()), { kind: 'committed', commit: 0 }),
          committed: () => 0,
          durable: () => 0,
          watch: (t) => {
            told = t
            return () => {}
          },
        },
        clock,
        outside: { defect: (d) => void defs.push(d.message) },
      })
      told.lost(0, new Error('plain watch loss'))
      ok(hh.closed())
      equal(defs.length, 1)
      ok(defs[0].endsWith(': plain watch loss'), `watch.lost should use error.message, got: ${defs[0]}`)
    }
    // Error with non-string message (Symbol or throwing toString) formats via safeText(value.message)
    {
      const symErr = new Error('x')
      Object.defineProperty(symErr, 'message', { value: Symbol('boom') })
      const cf = new CommitFailed('lost', symErr)
      equal(cf.message, 'lost: Symbol(boom)')

      const badMsgErr = new Error('y')
      Object.defineProperty(badMsgErr, 'message', {
        value: {
          toString() {
            throw new Error('no-str')
          },
        },
      })
      const cf2 = new CommitFailed('lost', badMsgErr)
      equal(cf2.message, 'lost: [object Object]')

      let told
      const defs = []
      const hh = host({
        kernel,
        store: {
          watermark: true,
          step: (run) => (run((f) => f()), { kind: 'committed', commit: 0 }),
          committed: () => 0,
          durable: () => 0,
          watch: (t) => {
            told = t
            return () => {}
          },
        },
        clock,
        outside: { defect: (d) => void defs.push(d.message) },
      })
      told.lost(0, symErr)
      ok(hh.closed())
      equal(defs.length, 1)
      ok(defs[0].endsWith(': Symbol(boom)'), `watch.lost should coerce Symbol error.message, got: ${defs[0]}`)
    }
  })
}

for (const [name, kernel] of kernels) {
  // holds: host.simulated-ports-fail
  for (const mode of ['throw', 'duplicate', 'land then throw']) {
    test(`${name}: calls port ${mode} finishes each launch exactly once`, async () => {
      const faults = []
      const steps = []
      const launched = []
      const store = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
      const h = host({
        kernel,
        store: store.store,
        clock: store.clock,
        outside: { fault: (error, what) => faults.push([what, error.message]) },
        watch: { stepped: ({ input }) => steps.push(input.kind) },
        calls(what, _id, job, landed) {
          launched.push(what)
          if (mode === 'throw') throw new Error(what)
          landed({ ok: true, value: job() })
          if (mode === 'land then throw') throw new Error(what)
          landed({ ok: false, error: new Error('late failure') })
        },
      })
      const outcomes = []
      h.start(
        's',
        define({
          run: {
            work: () => 42,
            done: (outcome) => {
              outcomes.push(outcome.ok)
            },
          },
          holds: { r: { acquire: () => 1, release: () => {} } },
        }),
      )
      await h.settled()
      equal(outcomes, [mode !== 'throw'])
      await h.stop()
      await h.settled()
      equal(
        steps.filter((k) => k === 'settled' || k === 'acquired' || k === 'released').sort(),
        mode === 'throw' ? ['acquired', 'settled'] : ['acquired', 'released', 'settled'],
      )
      equal(faults, mode === 'duplicate' ? [] : launched.map((what) => ['calls', what]))
      ok(h.idle())
      h.close('done')
    })
  }
}

for (const [name, kernel] of kernels) {
  // holds: gate.watermark-order
  test(`${name}: only actual commits can be confirmed, including by a grouped sync or on loss`, async () => {
    for (const source of ['startup', 'close', 'lost', 'step', 'group']) {
      let told
      let commit = 0
      let upTo = source === 'startup' ? 1 : 0
      const defects = []
      const targets = []
      const h = host({
        kernel,
        clock: { now: () => 0, after: () => () => {} },
        outside: { defect: (d) => defects.push(d.message) },
        store: {
          watermark: true,
          committed: () => commit,
          durable: () => upTo,
          watch: (t) => {
            told = t
            return () => {}
          },
          sync: (n) => {
            targets.push(n)
          },
          step: (run) => {
            if (source === 'step' && commit === 1) return { kind: 'lost', durable: 2, why: 'loss' }
            run((fn) => fn())
            return { kind: 'committed', commit }
          },
        },
      })
      if (source !== 'startup') {
        h.start('s', define({ data: { n: 0 }, on: { INC: () => ({ data: { n: ++commit } }) } }))
        const first = h.send('s', { type: 'INC' })
        upTo = 2
        if (source === 'group') {
          const next = h.send('s', { type: 'INC' })
          told.durable(2)
          await Promise.all([first, next])
          equal([h.read('s').data.n, targets, defects], [2, [1], []])
          h.close('done')
          continue
        }
        if (source === 'lost') told.lost(2, 'loss')
        else if (source === 'step')
          await rejects(h.send('s', { type: 'INC' }), (e) => e instanceof CommitFailed && e.kind === 'lost')
        else h.close('done')
        await first
        equal(h.read('s').data.n, 0, source)
      }
      ok(h.closed(), source)
      equal(defects.length, 1, source)
      ok(defects[0].includes('committed'), source)
    }
  })
}
