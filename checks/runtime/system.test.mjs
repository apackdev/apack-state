// What a system adds to the host: names. A peer is told by its name, a view is served by whoever serves views,
// two systems reach each other by their ports, and a state is stopped by its handle or its owner.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok, throws } from 'node:assert'
import { test } from 'node:test'
import { everyOrder } from '@apackdev/orderings'
import { defineNet, state } from '../../door/index.ts'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import * as runtimeMod from '../../runtime/index.ts'
import { forBinding, runtime, sendRun } from '../../runtime/index.ts'
import { sim } from '../../sim/index.ts'

const kernels = [
  ['the reference', reference],
  ['core', core],
]
const clock = { now: () => Date.now(), after: (ms, run) => ((run = setTimeout(run, ms)), () => clearTimeout(run)) }

const make = (t, kernel, options = {}) => {
  const defects = []
  const units = []
  const sys = runtime(kernel)({
    clock,
    volatile: (run) => (units.push('unit'), run()),
    onDefect: (defect) => void defects.push(defect.message),
    ...options,
  })
  t.after(() => sys.close())
  return { sys, defects, units }
}

const teller = state()({
  data: { told: 0 },
  on: {
    TELL: (event, { data, tell }) => (
      tell({ peer: event.to }, { type: 'HELLO', n: data.told }),
      { data: { told: data.told + 1 } }
    ),
    HELLO: (event, { data }) => ({ data: { told: data.told + 10 + event.n } }),
  },
})

const follower = (feature = 'notes') =>
  state()({
    data: { rows: null, on: true },
    initial: 'open',
    states: {
      open: {
        follows: (follow) => ({
          rows: follow({ feature, view: 'all', args: () => ({ page: 1 }), updated: (rows) => ({ data: { rows } }) }),
        }),
        on: { SHUT: () => ({ at: 'shut' }) },
      },
      shut: {},
    },
  })

/** Serves views, and says what it was asked and what was stopped. */
const serving = () => {
  const asked = []
  const feeds = []
  const views = (feature, view, args, rows) => {
    asked.push([feature, view, args])
    feeds.push(rows)
    return () => void asked.push(['stopped', feature, view])
  }
  return { asked, feeds, views }
}

for (const [name, kernel] of kernels) {
  test(`${name}: a peer is told by its name, and a name is one peer's until it is taken back`, async (t) => {
    const { sys, defects } = make(t, kernel, { name: 'backend' })
    const heard = []
    const s = sys.start('s', teller)
    const back = sys.peer('window', (event, tie) => void heard.push(['first', event.n, tie.system, typeof tie.step]))
    sys.peer('other', () => void heard.push(['other']))
    throws(() => sys.peer('window', () => {}), /window is a peer already/, 'a second peer of one name is refused')
    sys.send(s, { type: 'TELL', to: 'window' })
    await sys.settled()
    equal(heard, [['first', 0, 'backend', 'number']], 'the peer of that name is told, with the step that told it')

    back()
    sys.send(s, { type: 'TELL', to: 'window' })
    await sys.settled()
    equal(defects, ['window was told HELLO, and nothing has that name'], 'a name taken back is no one’s: a defect')

    sys.peer('window', (event) => void heard.push(['second', event.n]))
    back()
    sys.send(s, { type: 'TELL', to: 'window' })
    await sys.settled()
    equal(heard.at(-1), ['second', 2], 'and taking a name back twice does not take it from the peer that has it now')
    equal(defects.length, 1, 'with no further defect')
  })

  test(`${name}: what is told to a name no peer has goes to every system attached, until it is detached`, async (t) => {
    const { sys, defects } = make(t, kernel, { name: 'window' })
    const [one, two] = [make(t, kernel), make(t, kernel)]
    const kids = [one, two].map((other) => other.sys.start('far', teller))
    const [offOne] = [one, two].map((other) => sys.attach(other.sys.port))
    const logs = []
    const three = make(t, kernel, { log: (_step, from) => void logs.push(from) })
    three.sys.start('far', teller)
    sys.attach(three.sys.port)
    const near = []
    sys.peer('near', (event) => void near.push(event.n))
    const s = sys.start('s', teller)

    sys.send(s, { type: 'TELL', to: 'far' })
    await Promise.all([sys, one.sys, two.sys, three.sys].map((each) => each.settled()))
    equal(
      [one.sys.read(kids[0])?.data.told, two.sys.read(kids[1])?.data.told],
      [10, 10],
      'each system attached is told',
    )
    const ties = logs.filter((from) => from !== undefined)
    equal([ties.length, ties[0]?.system], [1, 'window'], 'with the step that told it')

    sys.send(s, { type: 'TELL', to: 'near' })
    await Promise.all([sys, one.sys, two.sys].map((each) => each.settled()))
    equal(
      [near, one.sys.read(kids[0])?.data.told],
      [[1], 10],
      'what is told to a peer’s name goes to the peer, with systems attached, and to it alone',
    )

    offOne()
    sys.send(s, { type: 'TELL', to: 'far' })
    await Promise.all([sys, one.sys, two.sys].map((each) => each.settled()))
    equal(
      [one.sys.read(kids[0])?.data.told, two.sys.read(kids[1])?.data.told],
      [10, 22],
      'and a system detached is told no more',
    )
    equal([defects, one.defects, two.defects], [[], [], []], 'with no defect')
  })

  test(`${name}: a system attached twice is told once, and is parted when each join has been taken back`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const other = make(t, kernel)
    const far = other.sys.start('far', teller)
    const [one, two] = [sys.attach(other.sys.port), sys.attach(other.sys.port)]
    const s = sys.start('s', teller)
    /** Tells `far`, and gives what it was told by: ten and the count of the tells before, each time it is told. */
    const tell = async () => {
      const before = other.sys.read(far)?.data.told
      sys.send(s, { type: 'TELL', to: 'far' })
      await Promise.all([sys.settled(), other.sys.settled()])
      return other.sys.read(far)?.data.told - before
    }
    const told = [await tell()]
    one()
    told.push(await tell())
    // The join that was taken back is taken back once
    one()
    told.push(await tell())
    equal([told, defects], [[10, 11, 12], []], 'it is told once for each tell, while a join is left')
    two()
    equal(
      [await tell(), defects],
      [0, ['far was told HELLO, and nothing has that name']],
      'with each taken back nothing is attached, and what is told has nowhere to go',
    )
  })

  test(`${name}: a view is served by the system’s own views, or through the first system attached`, async (t) => {
    const own = serving()
    const far = serving()
    const local = make(t, kernel, { views: own.views })
    const backend = make(t, kernel, { views: far.views })
    const unused = make(t, kernel, { views: () => ok(false, 'the second system attached is not asked') })
    local.sys.attach(backend.sys.port)

    const a = local.sys.start('a', follower())
    equal([own.asked, far.asked], [[['notes', 'all', { page: 1 }]], []], 'a system that serves views serves its own')
    own.feeds[0](['row'])
    await local.sys.settled()
    equal(local.sys.read(a)?.data.rows, ['row'], 'and the rows it has are a step of the state that follows')
    local.sys.send(a, { type: 'SHUT' })
    await local.sys.settled()
    equal(own.asked.at(-1), ['stopped', 'notes', 'all'], 'a state that no longer follows stops the view')

    const window = make(t, kernel)
    window.sys.attach(backend.sys.port)
    window.sys.attach(unused.sys.port)
    const b = window.sys.start('b', follower('files'))
    equal(far.asked, [['files', 'all', { page: 1 }]], 'one that serves none follows through the first attached')
    far.feeds[0]([1, 2])
    await window.sys.settled()
    equal(window.sys.read(b)?.data.rows, [1, 2], 'whose rows reach the state')
    window.sys.stop(b)
    await window.sys.settled()
    equal(far.asked.at(-1), ['stopped', 'files', 'all'], 'and are stopped through it')
    equal([local.defects, backend.defects, window.defects], [[], [], []], 'with no defect')
  })

  test(`${name}: a view nothing serves is a defect, here and in the system it was asked of`, async (t) => {
    const alone = make(t, kernel)
    alone.sys.start('a', follower())
    equal(alone.defects, ['notes all is followed, and nothing serves a view'], 'nothing attached and no views')
    await alone.sys.stop()

    const backend = make(t, kernel)
    const window = make(t, kernel)
    window.sys.attach(backend.sys.port)
    window.sys.start('b', follower())
    equal(
      [window.defects, backend.defects],
      [[], ['notes all was asked of a system that serves no view']],
      'the system asked says it serves none',
    )
    await window.sys.stop()
    equal(window.defects, [], 'and what it gave to stop the view stops nothing, and throws nothing')
  })

  test(`${name}: an ask through a port is told its progress and how it ended, once, with the step that caused it`, async (t) => {
    const logs = []
    const { sys, defects } = make(t, kernel, { log: (step, from) => void logs.push([step.number, from, step]) })
    let release
    sys.start(
      'jobs',
      state()({
        data: {},
        answers: (answer) => ({
          RUN: answer({
            work: async (input, { progress }) => {
              progress({ done: 1 })
              progress({ done: 2 })
              await new Promise((resolve) => (release = resolve))
              return input.n * 2
            },
            done: (out) => out.value,
          }),
          NOW: (args) => args.n + 1,
        }),
      }),
    )
    const seen = []
    const ended = []
    const tie = Object.freeze({ system: 'window', step: 7 })
    sys.port.ask(
      'jobs',
      'RUN',
      { n: 21 },
      (updates) => void seen.push(...updates),
      (outcome) => void ended.push(outcome),
      {
        origin: tie,
      },
    )
    await new Promise((resolve) => setTimeout(resolve, 5))
    equal([seen, ended], [[{ done: 1 }, { done: 2 }], []], 'its progress is told while it runs')
    release()
    await sys.settled()
    equal(ended, [{ ok: true, value: 42 }], 'and how it ended, once')
    equal(
      logs.find(([, from]) => from !== undefined)?.[1],
      tie,
      'the step that took the ask is logged with what caused it',
    )
    equal(
      logs.find(([, from]) => from !== undefined)?.[2].handled[0]?.origin,
      tie,
      'and the entry of the handler that took it carries that tie as its origin',
    )

    const now = []
    sys.port.ask(
      'jobs',
      'NOW',
      { n: 1 },
      () => {},
      (outcome) => void now.push(outcome),
    )
    await sys.settled()
    equal(now, [{ ok: true, value: 2 }], 'an ask with no cause is asked the same')
    equal(logs.filter(([, from]) => from !== undefined).length, 1, 'and its step has none')

    const gone = []
    const leave = sys.port.ask(
      'jobs',
      'RUN',
      { n: 1 },
      () => {},
      (outcome) => void gone.push(outcome),
    )
    await new Promise((resolve) => setTimeout(resolve, 5))
    leave()
    release()
    await sys.settled()
    equal(
      gone.map((outcome) => outcome.ok),
      [false],
      'an asker that has gone is given no answer',
    )

    const mine = []
    const direct = sys.ask(sys.at('jobs'), 'RUN', { n: 2 }, (updates) => void mine.push(...updates))
    await new Promise((resolve) => setTimeout(resolve, 5))
    release()
    equal(
      [await direct.outcome, mine],
      [{ ok: true, value: 4 }, [{ done: 1 }, { done: 2 }]],
      'as one asked by a handle is',
    )

    const told = []
    sys.start('s', teller)
    sys.port.tell('s', { type: 'HELLO', n: 5 }, { origin: tie })
    sys.port.tell('s', { type: 'HELLO', n: 0 })
    await sys.settled()
    equal(sys.read(sys.at('s'))?.data.told, 25, 'what a port is told is sent to the state it names')
    equal(
      logs.filter(([, from]) => from !== undefined).length,
      2,
      'tied where it says what caused it, and not where not',
    )
    equal(
      logs.filter(([, from]) => from !== undefined).at(-1)?.[2].handled[0]?.origin,
      tie,
      'and the entry of the handler that took what it was told carries the tie as its origin',
    )
    equal([defects, told], [[], []], 'with no defect')
  })

  test(`${name}: what work asks of a peer is asked of the first system joined, with the step that launched it`, async (t) => {
    const logs = []
    const faults = []
    const window = make(t, kernel, { name: 'window', onFault: (error) => void faults.push(error) })
    const backend = make(t, kernel, { log: (step, from) => void logs.push(from) })
    const second = make(t, kernel)
    const asked = []
    const wire = (port, as) => ({
      ...port,
      ask: (to, name, args, progress, done, how) => (
        asked.push([as, to, name, args, how]),
        port.ask(to, name, args, progress, done, how)
      ),
    })
    const answers = (by) => state()({ data: {}, answers: { GET: (args) => `${by} ${args.n}` } })
    backend.sys.start('notes', answers('backend'))
    second.sys.start('notes', answers('second'))
    /** A state whose work asks a peer as it starts, and keeps how the ask ended. */
    const page = (to, name = 'GET') =>
      state()({
        data: { got: null },
        loads: (load) => ({
          got: load({
            work: (_input, { ask }) => ask(to, name, { n: 1 }),
            done: (outcome) => ({ data: { got: outcome.ok ? outcome.value : outcome.failure.message } }),
          }),
        }),
      })
    const got = async (ref, def) => {
      const handle = window.sys.start(ref, def)
      await window.sys.settled()
      await Promise.all([backend.sys.settled(), second.sys.settled()])
      await window.sys.settled()
      return window.sys.read(handle)?.data.got
    }
    equal(
      (await got('alone', page({ peer: 'notes' }))).failure?.kind,
      'unavailable',
      'a peer asked of a system joined to nothing is unavailable',
    )
    window.sys.attach(wire(backend.sys.port, 'backend'))
    window.sys.attach(wire(second.sys.port, 'second'))
    equal(await got('page', page({ peer: 'notes' })), { ok: true, value: 'backend 1' }, 'the first joined answers')
    equal(asked.length, 1, 'and it alone was asked')
    const [[as, to, name, args, how]] = asked
    equal([as, to, name, args], ['backend', 'notes', 'GET', { n: 1 }], 'by the name, the ask and its arguments')
    equal([how.origin.system, typeof how.origin.step, Object.isFrozen(how.origin)], ['window', 'number', true])
    equal(
      logs.filter((from) => from !== undefined),
      [how.origin],
      'and the step it began there is tied to that step',
    )
    equal(
      (await got('nothing', page({ peer: 'nobody' }))).failure?.kind,
      'unavailable',
      'a name nothing there runs under is unavailable, as it is here',
    )
    equal(
      (await got('nope', page({ peer: 'notes' }, 'NOPE'))).failure?.kind,
      'unavailable',
      'and so is an ask that state does not answer',
    )
    window.sys.peer('notes', () => {})
    const before = asked.length
    equal(
      (await got('told', page({ peer: 'notes' }))).failure?.kind,
      'unavailable',
      'a peer that is told never answers',
    )
    equal(asked.length, before, 'and no system is asked for it')
    // What a definition the door did not make asks is handed to the host as it is, so these read the host's reading
    const asIs = (to) =>
      define({
        data: { got: null },
        loads: {
          got: {
            work: (_input, { ask }) => ask(to, 'GET', { n: 1 }),
            done: (outcome) => ({ data: { got: outcome.ok ? outcome.value : outcome.failure.message } }),
          },
        },
      })
    for (const nobody of [{ peer: 5 }, {}, null, 5, { root: 5 }, { peer: 5, root: 's' }]) {
      for (const [how, made] of [
        ['by the door', page],
        ['as it is', asIs],
      ]) {
        const said = await got(`bad ${how} ${JSON.stringify(nobody)}`, made(nobody))
        ok(
          String(said).includes('neither a name, a peer nor a root'),
          `work that asks ${JSON.stringify(nobody)} ${how} has failed`,
        )
      }
    }
    backend.sys.start('shared', answers('backend'))
    equal(
      await got('both', asIs({ peer: 'shared', root: 'page' })),
      { ok: true, value: 'backend 1' },
      'what is a peer and a root too is asked as a peer',
    )
    // A peer, and a root, is read once, so one that reads as text and then as something else is the text it read as
    const shifting = (field, first) => {
      let reads = 0
      return Object.defineProperty({}, field, { get: () => (reads++ === 0 ? first : 5), enumerable: true })
    }
    equal(
      (await got('shifting root', asIs(shifting('root', 's')))).failure?.kind,
      'unavailable',
      'a root read once is asked at the address it read as, where nothing runs',
    )
    equal(
      (await got('shifting peer', asIs(shifting('peer', 'nobody')))).failure?.kind,
      'unavailable',
      'and a peer read once is asked by the name it read as, which nothing runs under',
    )
    // The door reads what `child` gives as the address it holds, with or without a net, and nothing runs at `s`
    equal((await got('started', page({ started: 's' }))).failure?.kind, 'unavailable', 'it asks the address it holds')
    // A definition the door did not make has its work asked as it is, and that is neither a name, a peer nor a root
    const raw = define({
      data: { got: null },
      loads: {
        got: {
          work: (_input, { ask }) => ask({ started: 's' }, 'GET', { n: 1 }),
          done: (outcome) => ({ data: { got: outcome.ok ? outcome.value : outcome.failure.message } }),
        },
      },
    })
    ok(
      String(await got('raw', raw)).includes('neither a name, a peer nor a root'),
      'so work that asks one there has failed',
    )
    equal([window.defects, backend.defects, faults], [[], [], []], 'with no defect, and no fault')
  })

  test(`${name}: what work asked of a peer is given up when the work ends, is dropped, or its system closes`, async (t) => {
    const window = make(t, kernel)
    const closing = make(t, kernel)
    const went = []
    const dones = []
    const port = {
      tell: () => {},
      follow: () => () => {},
      ask: (to, name, _args, _progress, done) => (dones.push(done), () => void went.push(name)),
    }
    window.sys.attach(port)
    closing.sys.attach(port)
    const ends = []
    const signals = []
    const aborted = []
    const held = state()({
      data: {},
      initial: 'open',
      states: {
        open: {
          loads: (load) => ({
            got: load({
              work: async (_input, { ask, signal }) => {
                signals.push(signal)
                signal.addEventListener('abort', () => void aborted.push('dropped'))
                ends.push(await ask({ peer: 'far' }, 'HELD', undefined))
              },
              done: () => {},
            }),
          }),
          on: { SHUT: () => ({ at: 'shut' }) },
        },
        shut: {},
      },
    })
    const s = window.sys.start('s', held)
    await new Promise((resolve) => setImmediate(resolve))
    equal([went, signals[0] instanceof AbortSignal, signals[0].aborted], [[], true, false], 'it is asked, and waits')
    window.sys.send(s, { type: 'SHUT' })
    await new Promise((resolve) => setImmediate(resolve))
    equal(went, ['HELD'], 'work that is dropped has given up what it asked, once')
    equal([ends.map((end) => end.failure?.kind), aborted, signals[0].aborted], [['abandoned'], ['dropped'], true])
    dones[0]({ ok: true, value: 'late' })
    await new Promise((resolve) => setImmediate(resolve))
    equal([ends.length, went], [1, ['HELD']], 'and an answer that comes after is not heard, nor given up again')

    // Work that ends without waiting for what it asked
    const late = []
    const hasty = state()({
      data: { done: false },
      loads: (load) => ({
        got: load({
          work: (_input, { ask }) => {
            void ask({ peer: 'far' }, 'LEFT', undefined).then((end) => late.push(end.failure?.kind))
            void ask({ peer: 'far' }, 'HEARD', undefined).then((end) => late.push(end.value))
            dones.at(-1)({ ok: true, value: 'heard' })
            dones.at(-1)({ ok: true, value: 'twice' })
            return 'ended'
          },
          done: () => ({ data: { done: true } }),
        }),
      }),
    })
    const h = window.sys.start('h', hasty)
    await window.sys.settled()
    equal(window.sys.read(h)?.data.done, true, 'the work has ended')
    equal(went, ['HELD', 'LEFT'], 'what it had asked and not heard of is given up, and what it heard of is not')
    equal(late, ['heard', 'abandoned'], 'each ended once: the one that was answered by its first answer')

    const c = closing.sys.start('s', held)
    await new Promise((resolve) => setImmediate(resolve))
    closing.sys.close('closed')
    await new Promise((resolve) => setImmediate(resolve))
    equal(went, ['HELD', 'LEFT', 'HELD'], 'a system that closes gives up what its work asked')
    equal([ends.length, ends[1].ok, typeof ends[1].failure?.kind], [2, false, 'string'], 'which ends, unanswered')
    equal(signals[1].aborted, true, 'and its work is told to stop')
    void c
    // A port that throws as it is asked is a fault, and the ask ends
    const faults = []
    const throwing = make(t, kernel, { onFault: (error) => void faults.push(error.message) })
    throwing.sys.attach({
      ...port,
      ask: () => {
        throw new Error('no wire')
      },
    })
    const failed = []
    throwing.sys.start(
      's',
      state()({
        data: {},
        loads: (load) => ({
          got: load({ work: async (_i, { ask }) => void failed.push(await ask({ peer: 'far' }, 'X')), done: () => {} }),
        }),
      }),
    )
    await throwing.sys.settled()
    equal([failed.map((end) => end.failure?.kind), faults], [['unavailable'], ['no wire']])
  })

  test(`${name}: a state is stopped by its handle or with its owner, and its handler is run as one unit`, async (t) => {
    const { sys, defects, units } = make(t, kernel)
    const given = state()({
      data: { id: (await import('../../contract/index.ts')).given, n: 0 },
      on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })
    const a = sys.start('a', given, { id: 'A' })
    const b = sys.startFor('pack', 'b', given, { id: 'B' })
    const c = sys.startFor('pack', 'c', given, { id: 'C' })
    equal([sys.read(a)?.data.id, sys.read(b)?.data.id], ['A', 'B'], 'each is started with what it was given')
    equal([a.ref, sys.at('a').ref], ['a', 'a'], 'a handle is the address of its state')
    const before = units.length
    sys.send(a, { type: 'INC' })
    await sys.settled()
    equal(
      [sys.read(a)?.data.n, units.length - before],
      [1, 2],
      'one outer step transact and one nested handler unit run for a single-handler step',
    )

    const changed = []
    const off = sys.subscribe((refs) => void changed.push(...refs))
    equal(await sys.drain('pack'), [], 'a drain settles once its owner’s states have stopped')
    equal(Object.keys(sys.snapshot()), ['a'], 'and stops those alone')
    equal(changed.sort(), ['b', 'c'], 'a subscriber is told what changed')
    off()
    const d = sys.start('d', given, { id: 'D' })
    equal(await sys.stop(d), [], 'a stop of a handle stops its state')
    equal([Object.keys(sys.snapshot()), sys.read(d), sys.read(c)], [['a'], undefined, undefined], 'and no other')
    equal(await sys.stop(), [], 'a stop of none stops them all')
    equal(
      [Object.keys(sys.snapshot()), sys.idle(), sys.closed()],
      [[], true, false],
      'and the system is idle, and open',
    )
    equal(changed.length, 2, 'one that stopped listening was told no more')
    sys.close()
    const late = await sys.ask(a, 'ANY', undefined).outcome
    equal(
      [sys.closed(), late.failure?.message],
      [true, 'the system has stopped'],
      'closed with no reason given, it says it stopped',
    )
    equal(defects, [], 'with no defect')
  })
  test(`${name}: a system takes the limits it is given, and a callback of a port that throws is a fault`, async (t) => {
    const faults = []
    const { sys, defects } = make(t, kernel, {
      limits: { steps: 2 },
      onFault: (error, what) => {
        faults.push([what, error.message])
        throw new Error('and the report of it threw')
      },
    })
    const s = sys.start('s', teller)
    sys.send(s, { type: 'HELLO', n: 0 })
    sys.send(s, { type: 'HELLO', n: 0 })
    await sys.settled()
    equal(
      [sys.read(s)?.data.told, defects.length],
      [10, 1],
      'past the steps it was given it takes no more, and says so',
    )

    const other = make(t, kernel, { onFault: (error, what) => void faults.push([what, error.message]) })
    other.sys.start('q', state()({ data: {}, answers: { Q: () => 1 } }))
    const done = []
    other.sys.port.ask(
      'q',
      'Q',
      undefined,
      () => {},
      (outcome) => {
        done.push(outcome)
        throw new Error('the transport failed')
      },
    )
    sys.port.ask(
      's',
      'Q',
      undefined,
      () => {},
      () => {
        throw new Error('the other transport failed')
      },
    )
    await Promise.all([sys.settled(), other.sys.settled()])
    await new Promise((resolve) => setImmediate(resolve))
    equal(done, [{ ok: true, value: 1 }], 'it was told how the ask ended')
    equal(
      faults.toSorted(),
      [
        ['done', 'the other transport failed'],
        ['done', 'the transport failed'],
      ],
      'and each throw is a fault, where what reports a fault throws too',
    )
  })

  test(`${name}: no work runs for a call its own step takes back, by a cancel, a restart or leaving its state`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const ran = []
    const work = async (input, { signal }) => void ran.push([input, signal.aborted])
    const s = sys.start(
      's',
      define({
        initial: 'a',
        on: { BACK: () => ({ at: 'a' }) },
        states: {
          a: {
            calls: { c: { kind: 'single', work }, k: { kind: 'each', whenPending: 'restart', work } },
            on: {
              CANCEL: (_event, { call, cancel }) => (call('c', 'cancelled'), cancel('c')),
              RESTART: (_event, { call }) => (
                call('k', 'first', 'k'),
                call('k', 'second', 'k'),
                call('k', 'last', 'k')
              ),
              LEAVE: (_event, { call, raise }) => (call('c', 'left'), raise({ type: 'AWAY' })),
            },
            internal: { AWAY: () => ({ at: 'b' }) },
          },
          b: {},
        },
      }),
    )
    for (const type of ['CANCEL', 'RESTART', 'LEAVE']) {
      sys.send(s, { type })
      await sys.settled()
    }
    equal(ran, [['last', false]], 'only the call its step left in flight runs, and is not aborted as it starts')
    equal([sys.read(s)?.at, defects], ['b', []], 'with nothing else to say')
  })

  for (const batch of [false, true]) {
    test(`${name}: the default scheduler captures a sync return before progress runs, batch=${batch}`, async (t) => {
      const { sys, defects } = make(t, kernel, batch ? { frame: () => {} } : {})
      const item = { n: 1 }
      const trace = []
      const ref = sys.start(
        's',
        state()({
          answers: (answer) => ({
            SAVE: answer({
              work: (_, { progress }) => {
                progress(1)
                trace.push('return ' + item.n)
                return item
              },
              done: (o) => {
                trace.push('done')
                return o.value
              },
            }),
          }),
        }),
      )
      const answer = sys.ask(ref, 'SAVE', {}, () => {
        trace.push('progress')
        item.n++
      })
      trace.push('caller')
      const result = await answer
      equal(trace, batch ? ['return 1', 'caller', 'progress', 'done'] : ['return 1', 'progress', 'caller', 'done'])
      equal(result, { ok: true, value: { n: 1 } })
      ok(Object.isFrozen(result.value))
      equal(item.n, 2)
      equal(defects, [])
    })
  }

  for (const rebuilds of [0, 1, 2]) {
    test(`${name}: the door and default scheduler share one then check per work return (depth ${rebuilds + 1})`, async (t) => {
      const { sys, defects } = make(t, kernel)
      let reads = 0
      const cleanups = []
      const value = new Proxy(
        { n: 1 },
        {
          get(target, key) {
            if (key !== 'then') return Reflect.get(target, key)
            if (++reads === 1) return undefined
            if (reads > 2) throw new Error('re-read then')
            return function (resolve) {
              resolve(this === value ? 'resolved' : 'wrong receiver')
            }
          },
        },
      )
      let def = state()({
        answers: (answer) => ({
          GET: answer({
            work: (_, { defer }) => {
              defer(() => cleanups.push(reads))
              return value
            },
          }),
        }),
      })
      for (let i = 0; i < rebuilds; i++) def = state()({ ...def })
      const h = sys.start('s', def)
      equal(await sys.ask(h, 'GET'), { ok: true, value: { n: 1 } })
      equal(reads, 1)
      equal(cleanups, [1])
      equal(await sys.ask(h, 'GET'), { ok: true, value: 'resolved' })
      equal(reads, 2)
      equal(cleanups, [1, 2])
      equal(defects, [])
    })
  }

  test(`${name}: work calling another definition can turn its return into a thenable`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const cleanups = []
    const inner = state()({
      answers: (answer) => ({
        GET: answer({
          work: (_, { defer }) => {
            defer(() => cleanups.push('inner'))
            return { n: 1 }
          },
        }),
      }),
    })
    const outer = state()({
      answers: (answer) => ({
        GET: answer({
          work(input, scope) {
            scope.defer(() => cleanups.push('outer'))
            const value = inner.answers.GET.work(input, scope)
            // oxlint-disable-next-line unicorn/no-thenable
            value.then = (resolve) => resolve('converted')
            return value
          },
        }),
      }),
    })
    const h = sys.start('s', outer)
    equal(await sys.ask(h, 'GET'), { ok: true, value: 'converted' })
    equal(cleanups, ['inner', 'outer'])
    equal(defects, [])
  })

  test(`${name}: runtime passes calls to the host so work and holds land only when the schedule says`, async (t) => {
    const queued = []
    const schedule = {
      later: (lane, run) => void queued.push({ lane, run }),
      clock: { now: () => 0, after: () => () => {} },
    }
    const s = sim(schedule)
    const defects = []
    const events = []
    const sys = runtime(kernel)({
      store: s.store,
      clock: s.clock,
      calls: s.calls,
      onDefect: (d) => void defects.push(d.message),
    })
    t.after(() => sys.close())

    const h = sys.start(
      'w',
      state()({
        data: { done: false },
        initial: 'active',
        states: {
          active: {
            holds: (hold) => ({
              res: hold({
                acquire: () => {
                  events.push('acquire')
                  return 'handle'
                },
                release: () => {
                  events.push('release')
                },
              }),
            }),
            calls: (call) => ({
              go: call.single({
                work: () => {
                  events.push('work')
                  return 'ok'
                },
                done: () => ({ data: { done: true } }),
              }),
            }),
            on: {
              GO: (_event, { call }) => void call('go'),
              LEAVE: () => ({ at: 'idle' }),
            },
          },
          idle: {},
        },
      }),
    )

    sys.send(h, { type: 'GO' })
    await new Promise((resolve) => setImmediate(resolve))
    // Before the schedule runs any task, neither acquire nor work has run or landed
    equal(events, [], 'neither hold acquire nor work runs before the schedule chooses its lane')
    equal(sys.read(h)?.data, { done: false }, 'state has not observed work yet')
    equal(sys.read(h)?.pending.go, true, 'work stays pending while held on the schedule')
    ok(
      queued.some((task) => task.lane.label.startsWith('work ')),
      'work was queued onto a sim schedule lane',
    )
    ok(
      queued.some((task) => task.lane.label.startsWith('hold ')),
      'hold acquire was queued onto a sim schedule lane',
    )

    const runOne = (prefix) => {
      const idx = queued.findIndex((task) => task.lane.label.startsWith(prefix))
      if (idx < 0) return false
      const [task] = queued.splice(idx, 1)
      task.run()
      return true
    }

    // Step 1 on work lane runs the job; landing still waits for the next schedule task on that lane
    ok(runOne('work '), 'work job lane ran')
    await new Promise((resolve) => setImmediate(resolve))
    equal(events, ['work'], 'only work ran when its job lane was chosen')
    equal(sys.read(h)?.data, { done: false }, 'work still has not landed until its landing task runs')
    equal(sys.read(h)?.pending.go, true, 'work stays pending until its landing task runs')
    ok(runOne('work '), 'work landing lane ran')
    equal(sys.read(h)?.data, { done: true }, 'work landed once its schedule landing task ran')
    equal(sys.read(h)?.pending.go, false, 'work is no longer pending')
    equal([...s.works.values()], [{ ran: true, ended: true }], 'sim recorded work ran and ended')

    // Run the hold acquire job + landing tasks: acquire lands only when scheduled
    ok(runOne('hold '), 'hold acquire job lane ran')
    await new Promise((resolve) => setImmediate(resolve))
    equal(events, ['work', 'acquire'], 'acquire ran when its schedule lane was chosen')
    equal(
      [...s.holds.values()],
      [{ acquired: false, released: false, owed: true }],
      'acquire waits for its landing task',
    )
    ok(runOne('hold '), 'hold acquire landing lane ran')
    equal([...s.holds.values()], [{ acquired: true, released: false, owed: false }], 'acquire landed once its lane ran')

    // Leave the state: release is also held on the schedule until its job + landing tasks run
    sys.send(h, { type: 'LEAVE' })
    await new Promise((resolve) => setImmediate(resolve))
    equal(events, ['work', 'acquire'], 'release has not run before its schedule lane runs')
    ok(runOne('hold '), 'hold release job lane ran')
    await new Promise((resolve) => setImmediate(resolve))
    equal(events, ['work', 'acquire', 'release'], 'release ran when its schedule lane was chosen')
    ok(runOne('hold '), 'hold release landing lane ran')
    equal([...s.holds.values()], [{ acquired: true, released: true, owed: false }], 'release landed once its lane ran')
    equal(defects, [], 'no defects')
  })

  test(`${name}: runtime on sim store, clock and calls explores every work landing order under everyOrder`, async () => {
    const orders = new Set()
    const ran = await everyOrder((schedule) => {
      const s = sim(schedule)
      const defects = []
      const sys = runtime(kernel)({
        store: s.store,
        clock: s.clock,
        calls: s.calls,
        onDefect: (d) => void defects.push(d.message),
      })
      const h = sys.start(
        'race',
        state()({
          data: { order: [] },
          calls: (call) => ({
            a: call.single({
              work: () => 'a',
              done: (outcome, { data }) => ({ data: { order: [...data.order, outcome.value] } }),
            }),
            b: call.single({
              work: () => 'b',
              done: (outcome, { data }) => ({ data: { order: [...data.order, outcome.value] } }),
            }),
          }),
          on: {
            START: (_event, { call }) => {
              call('a')
              call('b')
            },
          },
        }),
      )
      schedule.does('caller', ['start both', () => void sys.send(h, { type: 'START' })])
      return () => {
        equal(defects, [], 'no defects')
        orders.add(sys.read(h)?.data.order.join(','))
        sys.close()
      }
    })
    ok(ran >= 2, `explored at least 2 orderings (got ${ran})`)
    equal([...orders].toSorted(), ['a,b', 'b,a'], 'both work landing orders are explored through sim.calls')
  })

  test(`${name}: a binding targets the displayed run, checks unnamed addresses and rejects non-runtime systems`, async (t) => {
    const traces = []
    const { sys, defects } = make(t, kernel, { trace: (about, line) => void traces.push({ about, line }) })
    const def = state()({
      data: { n: 0 },
      on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })

    equal('askRun' in runtimeMod, false, 'unused askRun is not exported from runtime')
    const binding = forBinding(sys)
    const { run } = binding.ops
    equal(run('s'), undefined, 'no run before start')
    // Unnamed address defect matches System.send
    await sendRun(binding, sys.at('ghost'), { type: 'INC' }, 1)
    equal(defects.length, 1, 'sendRun to unnamed address reports a defect')
    ok(
      defects[0].includes('ghost was sent INC, and no state was ever started there or could be'),
      `unnamed defect matches System.send: ${defects[0]}`,
    )
    defects.length = 0

    const h = sys.start('s', def)
    const run1 = run(h.ref)
    ok(typeof run1 === 'number' && run1 > 0, 'the displayed run has a positive id')
    const receipt = {}
    await sendRun(binding, h, { type: 'INC' }, run1, receipt)
    equal(receipt.published, { value: sys.read(h), changed: true })
    equal(sys.read(h)?.data.n, 1, 'sendRun naming active run is taken')

    await sys.stop(h)
    equal(run(h.ref), undefined, 'no run after stop')
    sys.start('s', def)
    const run2 = run(h.ref)
    ok(typeof run2 === 'number' && run2 !== run1, 'restarting the state displays a new run')

    await sendRun(binding, h, { type: 'INC' }, run1)
    equal(sys.read(h)?.data.n, 0, 'sendRun with stale run1 does not touch run2')
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line === 's: the run named for INC has ended'),
      'stale sendRun emits ended-run trace',
    )

    await sendRun(binding, h, { type: 'INC' }, run2)
    equal(sys.read(h)?.data.n, 1, 'sendRun naming run2 succeeds')

    // Non-runtime systems have no fallback: sendRun throws instead of silently sending by place
    const standIn = forBinding({ read: () => undefined, send: async () => {}, subscribe: () => () => {} })
    equal(standIn.ops, undefined, 'a non-runtime binding has no run reader')
    throws(
      () => sendRun(standIn, { ref: 's' }, { type: 'INC' }, 1),
      /sendRun requires a system made by runtime\(\)/,
      'sendRun rejects a system not created by runtime()',
    )

    equal(defects, [], 'no defects for valid/stale named-run calls')
  })

  test(`${name}: liveRoots drops stopped roots eagerly on subscribe and lazily in admit`, async (t) => {
    // Eager cleanup (h.subscribe -> liveRoots.delete(ref)): after root 'p' stops and settles, starting root 'p/kid'
    // (which admits 'p/kid' and its child 'p/kid/kid/g1') must not probe kernel.read(config, 'p').
    let readsOfP = 0
    let counting = false
    const spyKernel = {
      ...kernel,
      read(config, ref) {
        if (counting && ref === 'p') readsOfP += 1
        return kernel.read(config, ref)
      },
    }
    const plain = state()({ data: { n: 0 } })
    const parent = state()({
      data: { keys: ['g1'] },
      starts: (start) => ({ kid: start({ each: 'keys', state: plain }) }),
      on: { SET: (event) => ({ data: { keys: event.keys } }) },
    })
    const { sys, defects } = make(t, spyKernel)
    const hp = sys.start('p', plain)
    await sys.stop(hp)
    await sys.settled()

    counting = true
    sys.start('p/kid', parent)
    await sys.settled()
    equal(readsOfP, 0, 'admit does not probe a root that stopped and settled (eager liveRoots.delete)')
    equal(defects, [], 'no defects on eager liveRoots cleanup')

    // Lazy cleanup (admit -> liveRoots.delete(prefix)): when root 'p' stop is committed in config but held at the
    // durability gate (subscribe has not run yet), starting 'p/kid' runs admit('p/kid'), which probes 'p' once and
    // prunes it so admitting 'p/kid/kid/g1' and later 'p/kid/kid/g2' before publication does not probe 'p' again.
    let commit = 0
    let durable = 0
    let held = false
    const watchers = new Set()
    const wmStore = {
      watermark: true,
      step(run) {
        let okStep = false
        try {
          run((fn) => fn())
          okStep = true
        } finally {
          if (okStep && held) commit += 1
        }
        return { kind: 'committed', commit }
      },
      committed: () => commit,
      durable: () => durable,
      watch: (w) => {
        watchers.add(w)
        return () => void watchers.delete(w)
      },
    }
    let wmReadsOfP = 0
    let wmCounting = false
    const wmSpyKernel = {
      ...kernel,
      read(config, ref) {
        if (wmCounting && ref === 'p') wmReadsOfP += 1
        return kernel.read(config, ref)
      },
    }
    const { sys: wmSys, defects: wmDefects } = make(t, wmSpyKernel, { store: wmStore })
    const wmP = wmSys.start('p', plain)
    held = true
    const stopHeld = wmSys.stop(wmP)
    wmCounting = true
    const wmKid = wmSys.start('p/kid', parent)
    const addG2 = wmSys.send(wmKid, { type: 'SET', keys: ['g1', 'g2'] })
    wmCounting = false
    equal(wmReadsOfP, 1, 'admit lazily prunes held-stopped root on first child so second child does not re-probe it')
    held = false
    durable = commit
    for (const w of watchers) w.durable(durable)
    await Promise.all([stopHeld, addG2, wmSys.settled()])
    equal(wmDefects, [], 'no defects on lazy liveRoots cleanup')
  })

  test(`${name}: setListed drops peer names a restarted state no longer lists`, async (t) => {
    const netAudit = defineNet({ peers: { audit: true } })
    const netOther = defineNet({ peers: { other: true } })
    const childAudit = netAudit.state()({ data: { tag: 'audit' } })
    const childOther = netOther.state()({ data: { tag: 'other' } })
    const childPlain = state()({ data: { tag: 'plain' } })
    const parent = state()({
      data: {},
      initial: 'withAudit',
      states: {
        withAudit: {
          starts: { kid: { state: childAudit } },
          on: { TO_OTHER: () => ({ at: 'withOther' }) },
        },
        withOther: {
          starts: { kid: { state: childOther } },
          on: { TO_PLAIN: () => ({ at: 'withPlain' }) },
        },
        withPlain: {
          starts: { kid: { state: childPlain } },
        },
      },
    })
    const { sys, defects } = make(t, kernel)
    const hp = sys.start('p', parent)
    throws(
      () => sys.start('audit', state()({ data: {} })),
      /p\/kid says audit is a peer/,
      'while p/kid lists audit, starting audit is refused',
    )

    // Same-step restart of p/kid from childAudit (lists audit) to childOther (lists other):
    // p/kid remains running across the step so h.subscribe never calls removeListed('p/kid');
    // setListed must drop 'audit' from namedAsPeer while adding 'other'.
    await sys.send(hp, { type: 'TO_OTHER' })
    const hAudit = sys.start('audit', state()({ data: { ok: true } }))
    equal(sys.read(hAudit)?.data.ok, true, 'after p/kid restarts without peer audit, audit may start')
    throws(
      () => sys.start('other', state()({ data: {} })),
      /p\/kid says other is a peer/,
      'p/kid now lists other, so starting other is refused',
    )

    // Same-step restart of p/kid from childOther (lists other) to childPlain (lists no peers):
    // setListed with empty next must remove 'other' from namedAsPeer.
    await sys.send(hp, { type: 'TO_PLAIN' })
    const hOther = sys.start('other', state()({ data: { ok: true } }))
    equal(sys.read(hOther)?.data.ok, true, 'after p/kid restarts with no peers, other may start')
    equal(defects, [], 'no defects when restarted child drops previously listed peers')
  })

  test(`${name}: named recognises children of a pending start not yet taken by the kernel`, async (t) => {
    const kid = state()({
      data: { n: 0 },
      on: { PING: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })
    const parentWithKid = state()({
      data: {},
      initial: 'idle',
      states: {
        idle: { on: { OPEN: () => ({ at: 'open' }) } },
        open: { starts: { kid: { state: kid } } },
      },
    })
    const trigger = state()({
      data: { n: 0 },
      on: { GO: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
    })
    const { sys, defects } = make(t, kernel)
    const ht = sys.start('trigger', trigger)
    let sentWhilePending = false
    const off = sys.subscribe((refs) => {
      if (!sentWhilePending && refs.includes('trigger')) {
        sentWhilePending = true
        // Called inside subscribe while host is mid-turn: sys.start queues 'p' in pendingByRef before kernel takes it.
        const hp = sys.start('p', parentWithKid)
        // Sending to declared child p/kid while 'p' is pending must pass named() via pendingByRef + mayStart.
        void sys.send(sys.child(hp, 'kid'), { type: 'PING' })
        // Sending to an undeclared child p/ghost while 'p' is pending must still fail named() (kills skipping mayStart).
        void sys.send(sys.at('p/ghost'), { type: 'PING' })
      }
    })
    await sys.send(ht, { type: 'GO' })
    off()
    await sys.settled()
    equal(sentWhilePending, true, 'subscribe callback ran and queued pending start + child sends')
    equal(
      defects,
      ['p/ghost was sent PING, and no state was ever started there or could be'],
      'declared child of a pending start produces no defect while an undeclared child still reports unnamed-address',
    )
  })

  test(`${name}: both names the earliest currently-running declarer after a stop and restart`, async (t) => {
    const netAudit = defineNet({ peers: { audit: true } })
    const declarer = netAudit.state()({ data: {} })
    const { sys, defects } = make(t, kernel)
    const hz1 = sys.start('z1', declarer)
    sys.start('a1', declarer)
    throws(
      () => sys.start('audit', state()({ data: {} })),
      /z1 says audit is a peer/,
      'before z1 stops, refusal names z1 (inserted first)',
    )
    await sys.stop(hz1)
    sys.start('z1', declarer)
    throws(
      () => sys.start('audit', state()({ data: {} })),
      /a1 says audit is a peer/,
      'after z1 stops and restarts, refusal names a1 (now earliest active declarer)',
    )
    equal(defects, [], 'no defects in both tie-order check')
  })

  test(`${name}: admit skips stopped root prefix and registers grandchild peer under live parent`, async (t) => {
    const netAudit = defineNet({ peers: { audit: true } })
    const grandchild = netAudit.state()({ data: {} })
    const kid = state()({
      data: {},
      initial: 'live',
      states: { live: { starts: { g: { state: grandchild } } } },
    })
    const parent = state()({
      data: {},
      initial: 'live',
      states: { live: { starts: { kid: { state: kid } } } },
    })
    const { sys, defects } = make(t, kernel)
    const stoppedPrefix = sys.start('p/kid', state()({ data: {} }))
    await sys.stop(stoppedPrefix)
    sys.start('p', parent)
    await sys.settled()
    throws(
      () => sys.start('audit', state()({ data: {} })),
      /p\/kid\/g says audit is a peer/,
      'admit skips stopped root p/kid, resolves p/kid/g under live root p, and refuses audit',
    )
    equal(defects, [], 'no defects when registering grandchild peer under live parent')
  })
}

for (const [name, kernel] of kernels) {
  for (const end of ['restore', 'drain']) {
    test(name + ': ' + end + ' joins a partially applied update and retires the generation once', async (t) => {
      const { sys, defects } = make(t, kernel)
      const pending = Promise.withResolvers()
      const seen = []
      let retiring, updating, report
      const held = new Map()
      const owner = sys.startFor(
        'pack',
        'owner',
        state()({
          data: { target: 'A' },
          holds: (hold) => ({
            watcher: hold({
              from: ['target'],
              args: (d) => d.target,
              acquire(target, scope) {
                retiring = scope.retiring
                retiring.addEventListener('abort', () => seen.push('retiring'))
                held.set('target', target)
                return held
              },
              update(handle, target, scope) {
                seen.push([this, handle === held, handle.get('target'), target])
                if (target === 'B') {
                  updating = scope.signal
                  report = scope.report
                  updating.addEventListener('abort', () => report({ type: 'STALE' }))
                  handle.set('target', 'partial')
                  return pending.promise
                }
                handle.set('target', target)
              },
              acquired: () => void seen.push('ready'),
              failed: () => void seen.push('unexpected failure'),
              release: (handle) => void seen.push(['release', handle.get('target')]),
            }),
          }),
          on: {
            SET: ({ target }) => ({ data: { target } }),
            STALE: () => void seen.push('stale'),
          },
        }),
      )
      await sys.settled()
      await sys.send(owner, { type: 'SET', target: 'B' })
      const drain = end === 'drain' ? sys.drain('pack') : undefined
      if (!drain) await sys.send(owner, { type: 'SET', target: 'A' })
      equal([updating.aborted, retiring.aborted], [true, !!drain])
      report({ type: 'STALE' })
      equal(held.get('target'), 'partial')
      equal(seen, ['ready', [undefined, true, 'A', 'B'], ...(drain ? ['retiring'] : [])])
      pending.reject(Error('cancelled after partial mutation'))
      await sys.settled()
      equal(await (drain ?? sys.drain('pack')), [])
      equal(seen, [
        'ready',
        [undefined, true, 'A', 'B'],
        ...(drain ? [] : [[undefined, true, 'partial', 'A']]),
        'retiring',
        ['release', drain ? 'partial' : 'A'],
      ])
      equal(defects, [])
    })
  }
}
