// Work a state has under way, a write of its own, and what it holds, with the state left or stopped at any moment.
import { define } from '../contract/index.ts'
import { equal, ok } from '../conformance/expect.ts'
import { before, event, every, kind, owed, when, type Model } from './kit.ts'

/** Standing work whose state is left, and then the system stopped, while it is still on its way. */
export const dropped: Model['run'] = (kernel) =>
  every(kernel, {}, (w, schedule) => {
    let done = 0
    const state = define({
      initial: 'a',
      states: {
        a: { run: { work: () => 'gave', done: () => void done++ }, on: { LEAVE: () => ({ at: 'b' }) } },
        b: {},
      },
    })
    w.start('s', state)
    schedule.does('user', ['leaves', () => w.event('s', 'LEAVE')], ['stops', () => w.send({ kind: 'stop' })])
    w.always(() => {
      const flight = w.works.get([...w.works.keys()][0] ?? 0)
      if (flight === undefined) return
      if (w.ahead('s')?.at !== 'a' && !flight.ended)
        ok(flight.signal.aborted, 'left with its work on its way, the work is aborted')
      if (!flight.ended) ok(!w.idle(), 'and the system is not idle before it has settled')
      if (!flight.ended) equal(w.of('stopped'), [], 'nor has a stop finished')
    })
    return () => {
      const [left, settled] = [when(w, event('LEAVE')), when(w, kind('settled'))]
      equal(
        done,
        before(settled, left) ? 1 : 0,
        'what it gave is taken only where it settled while its state was active',
      )
      equal(w.of('stopped').length, 1, 'the stop finishes once')
      ok(w.idle(), 'and then nothing is owed')
    }
  })

/** A read of an inner state and an answer of the root, with the inner state left at any moment. */
export const standing: Model['run'] = (kernel) =>
  every(kernel, {}, (w, schedule) => {
    const seen: string[] = []
    const state = define({
      answers: { SAVE: { work: () => 'saved', done: () => (seen.push('saved'), 'ok') } },
      initial: 'a',
      states: {
        a: { run: { work: () => 'read', done: () => void seen.push('read') }, on: { MOVE: () => ({ at: 'b' }) } },
        b: {},
      },
    })
    w.start('s', state)
    schedule.does('asker', ['asks', () => w.ask('s', 'SAVE', 'me')])
    schedule.does('user', ['moves', () => w.event('s', 'MOVE')])
    return () => {
      const moved = when(w, event('MOVE'))
      // The read is the first work launched: the start launches it
      const first = Math.min(...w.works.keys())
      const readSettled = when(w, (input) => input.kind === 'settled' && input.work === first)
      equal(
        seen.includes('read'),
        before(readSettled, moved),
        'the read is taken only where it settled before its state was left',
      )
      equal(
        seen.filter((line) => line === 'saved').length,
        1,
        'the answer’s done runs once, whatever the inner state did',
      )
      equal(w.ends.get('me'), [{ ok: true, value: 'ok' }], 'and the ask ends once, answered')
      ok(w.idle(), 'nothing is owed at rest')
    }
  })

/** A write under way while a move tries to leave its state, and the same with its done failing, and with a stop. */
export const write: Model['run'] = async (kernel) => {
  const held = await every(kernel, {}, (w, schedule) => {
    let done = 0
    const state = define({
      initial: 'w',
      states: {
        w: {
          write: { work: () => 'wrote', done: () => (done++, { at: 'idle' }) },
          on: { OUT: () => ({ at: 'other' }) },
        },
        idle: {},
        other: {},
      },
    })
    w.start('s', state)
    schedule.does('user', ['tries to leave', () => w.event('s', 'OUT')])
    w.always(() => {
      if ([...w.works.values()].some((flight) => !flight.ended))
        equal(w.ahead('s')?.at, 'w', 'no move leaves it while it writes')
    })
    return () => {
      equal([done, w.read('s')?.at], [1, 'idle'], 'its done runs once and makes the one move out')
      equal(
        w.defects.length,
        before(when(w, event('OUT')), when(w, kind('settled'))) ? 1 : 0,
        'and a move refused meanwhile is reported',
      )
    }
  })
  const failing = await every(kernel, {}, (w, schedule) => {
    const state = define({
      initial: 'w',
      states: {
        w: {
          write: {
            work: () => 'wrote',
            done: () => {
              throw new Error('its done fails')
            },
          },
          on: { OUT: () => ({ at: 'other' }) },
        },
        other: {},
      },
    })
    w.start('s', state)
    schedule.does('user', ['tries to leave', () => w.event('s', 'OUT')])
    return () => {
      const early = before(when(w, event('OUT')), when(w, kind('settled')))
      equal(
        w.read('s')?.at,
        early ? 'w' : 'other',
        'a done that fails ends the write, and the state is then left as any other',
      )
      equal(w.defects.length, early ? 2 : 1, 'and it is reported')
    }
  })
  const stopped = await every(kernel, {}, (w, schedule) => {
    let done = 0
    const state = define({
      initial: 'w',
      states: { w: { write: { work: () => 'wrote', done: () => (done++, { at: 'idle' }) } }, idle: {} },
    })
    w.start('s', state)
    schedule.does('user', ['stops', () => w.send({ kind: 'stop', ref: 's' })])
    w.always(() => {
      if ([...w.works.values()].some((flight) => !flight.ended))
        equal(w.of('stopped'), [], 'a stop has not finished while the write has not settled')
    })
    return () => {
      const gaveUp = before(when(w, kind('stop')), when(w, kind('settled')))
      equal(done, gaveUp ? 0 : 1, 'a stop gives up a write that has not settled')
      equal(
        w.of('stopped').map((stopped) => stopped.gaveUp.length),
        [gaveUp ? 1 : 0],
        'and says so, once, when it has finished',
      )
    }
  })
  return held + failing + stopped
}

/** Something held, with its state left and the system stopped at any moment of its acquire and release. */
export const held: Model['run'] = (kernel) =>
  every(kernel, {}, (w, schedule) => {
    const did: string[] = []
    const state = define({
      initial: 'a',
      states: {
        a: {
          holds: {
            h: {
              acquire: () => (did.push('acquire'), 'held'),
              release: (what) => void did.push(`release ${String(what)}`),
            },
          },
          on: { LEAVE: () => ({ at: 'b' }) },
        },
        b: {},
      },
    })
    w.start('s', state)
    schedule.does(
      'user',
      [
        'leaves',
        () => {
          did.push('leave')
          w.event('s', 'LEAVE')
        },
      ],
      ['stops', () => w.send({ kind: 'stop' })],
    )
    w.leaving(({ output }) => {
      if (output.kind === 'release') ok(w.ahead('s')?.at !== 'a', 'it is released only once its state is left')
      if (output.kind === 'stopped') ok(!owed(w), 'a stop finishes only once every release has ended')
    })
    w.always(() => {
      if (owed(w)) ok(!w.idle(), 'the system is not idle while a release is owed')
    })
    return () => {
      equal(
        did,
        did[0] === 'leave' ? ['leave'] : ['acquire', 'leave', 'release held'],
        'exit skips a queued acquire and awaits one release for every acquire that ran',
      )
      equal([w.of('stopped').length, w.idle()], [1, true], 'the stop finishes, and nothing is owed')
    }
  })
