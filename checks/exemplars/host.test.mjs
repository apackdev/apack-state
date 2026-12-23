// The host the exemplars run on: that it is the system's, by what a host of its own once got wrong, and what it gives
// that one in place of a program. What a host does is held by checks/differential/.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { actionsSurface } from '../../exemplars/actions.ts'
import { host } from '../../exemplars/host.ts'
import { reference } from '../../reference/index.ts'

for (const [name, kernel] of Object.entries({ reference, core })) {
  test(`${name}: what one exit gives back is given back in order, whichever borrow of it ends first`, async () => {
    for (const first of ['a', 'b']) {
      const h = host(kernel)
      const released = []
      const lent = {}
      let use
      const ending = Promise.withResolvers()
      const hold = (key) => ({ acquire: () => key, release: (held) => void released.push(held) })
      h.start(
        's',
        define({
          data: { n: 1 },
          holds: { a: hold('a'), b: { ...hold('b'), from: ['n'], args: ({ n }) => n }, c: hold('c') },
          run: { work: (_input, scope) => ((use = scope.use), ending.promise) },
          on: { REPLACE: () => ({ data: { n: 2 } }) },
        }),
      )
      await h.turn()
      for (const key of ['a', 'b']) void use(key, () => (lent[key] = Promise.withResolvers()).promise)
      // `b` is to be replaced, and waits for whoever has it
      await h.send('s', { type: 'REPLACE' })
      const stopped = h.stop('s')
      await h.turn()
      assert.deepEqual(released, [])
      lent[first].resolve()
      await h.turn()
      assert.deepEqual(released, first === 'a' ? ['a'] : [], 'what is before it is borrowed still')
      lent[first === 'a' ? 'b' : 'a'].resolve()
      ending.resolve()
      await stopped
      assert.deepEqual([released, h.defects()], [['a', 'b', 'c'], []])
    }
  })

  test(`${name}: what a borrow gives is followed outside the handler that settles it`, async () => {
    for (const typed of [false, true]) {
      const h = host(kernel)
      let settle
      let ended
      const seen = []
      const hold = { acquire: () => 1, release: () => {} }
      // oxlint-disable-next-line unicorn/no-thenable -- a library's own promise, whose resolver a handler may call
      const work = (_input, { use }) => use('held', () => ({ then: (then) => (settle = then) }))
      const done = (outcome) => void (ended = outcome)
      const own = {
        data: { n: 0 },
        on: {
          SETTLE: (_event, { raise }) =>
            settle({
              // oxlint-disable-next-line unicorn/no-thenable -- it is read to be told on whose stack that is
              get then() {
                try {
                  raise({ type: 'EDIT' })
                  seen.push('raised')
                } catch {
                  seen.push('refused')
                }
                return (then) => then(7)
              },
            }),
          EDIT: () => ({ data: { n: 42 } }),
        },
      }
      h.start(
        's',
        typed
          ? state()({ ...own, holds: (holds) => ({ held: holds(hold) }), run: (run) => run({ work, done }) })
          : define({ ...own, holds: { held: hold }, run: { work, done } }),
      )
      await h.turn()
      await h.send('s', { type: 'SETTLE' })
      await h.settled()
      assert.deepEqual([seen, h.read('s').data.n, ended], [['refused'], 0, { ok: true, value: 7 }])
      h.stop()
      await h.settled()
    }
  })

  test(`${name}: the clock moves only by hand, and expires what comes due in order, each at its own time`, async () => {
    const h = host(kernel)
    const at = []
    const timer = (after, then) => ({ after, whenArmed: 'restart', expired: then })
    h.start(
      's',
      define({
        data: {},
        arms: {
          late: timer(30, (scope) => void at.push(['late', scope.now])),
          early: timer(10, (scope) => (at.push(['early', scope.now]), scope.arm('next'))),
          next: timer(10, (scope) => void at.push(['next', scope.now])),
          same: timer(30, (scope) => void at.push(['same', scope.now])),
          back: timer(5, () => void at.push(['back'])),
        },
        on: {
          GO: (_event, { arm }) => ['late', 'early', 'same', 'back'].forEach((key) => arm(key)),
          BACK: (_event, { disarm }) => disarm('back'),
        },
      }),
    )
    h.send('s', { type: 'GO' })
    h.send('s', { type: 'BACK' })
    await h.turn()
    assert.deepEqual(at, [])
    h.advance(9)
    assert.deepEqual(at, [])
    // More than one comes due in one move, and one is set by another as it expires
    h.advance(21)
    assert.deepEqual(at, [
      ['early', 10],
      ['next', 20],
      ['late', 30],
      ['same', 30],
    ])
    assert.deepEqual(h.defects(), [])
  })

  test(`${name}: a peer answers, one that is not there is unavailable, and one that throws is reported`, async () => {
    const broken = () => {
      throw new Error('broken')
    }
    const h = host(kernel, { notes: (ask, args) => [ask, args], broken })
    const ended = {}
    const asking = (peer) =>
      define({
        run: {
          work: async (_input, { ask }) => void (ended[peer] = await ask({ peer }, 'GET', { n: 1 })),
        },
      })
    for (const peer of ['notes', 'toString', 'broken']) h.start(peer, asking(peer))
    await h.turn()
    assert.deepEqual(ended.notes, { ok: true, value: ['GET', { n: 1 }] })
    assert.deepEqual([ended.toString.ok, ended.toString.failure.kind], [false, 'unavailable'])
    assert.equal(h.defects().length, 1)
    assert.match(h.defects()[0], /broken/)
  })

  test(`${name}: whatever went wrong is reported, by the kernel, by the host and by what the host calls`, async () => {
    const unreadable = Object.defineProperty(new Error(), 'message', {
      get() {
        throw new Error('cannot be read')
      },
    })
    const peer = () => {
      throw unreadable
    }
    const h = host(kernel, { peer }, () => {
      throw new Error('no such view')
    })
    const on = {
      THROW: () => {
        throw new Error('in a handler')
      },
    }
    const run = {
      work: async (_input, { ask, defect }) => {
        defect(new Error('beside its outcome'))
        await ask({ peer: 'peer' }, 'GET', {})
      },
    }
    h.start('s', define({ on, run, follows: { rows: { feature: 'f', view: 'v', updated: () => {} } } }))
    h.send('s', { type: 'THROW' })
    await h.settled()
    const said = h.defects()
    for (const what of ['in a handler', 'beside its outcome', 'no such view', 'an unreadable error'])
      assert.equal(said.filter((one) => one.includes(what)).length, 1, `${what}: ${said.join(' | ')}`)
    assert.equal(said.length, 4)
  })

  test(`${name}: a view that has its rows as it is followed is given up by what they change, and heard no more`, async () => {
    const seen = []
    let push
    const h = host(kernel, {}, (_feature, view, _args, rows) => {
      if (view !== 'byId') return undefined
      push = rows
      rows(null)
      return () => seen.push('given up')
    })
    h.start('actions', actionsSurface)
    h.send('actions', { type: 'OPEN', id: 'gone' })
    assert.equal(h.read('actions').at, 'list')
    assert.deepEqual(seen, ['given up'])
    const before = h.outputs.length
    push({ id: 'gone', label: 'ghost', category: 'ai' })
    assert.deepEqual([h.outputs.length, h.read('actions').at, h.defects()], [before, 'list', []])
  })
}
