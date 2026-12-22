import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { state, system } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { sim } from '../../sim/index.ts'

const clock = { now: () => 0, after: () => () => {} }

// A sender's report can change another hold. Its cleanup calls an independent
// listener, which edits the sender. Only the action triggering cleanup counts.
function pair(start, t, drive, store) {
  const updates = [],
    defects = []
  const sys = start({ clock, store, onDefect: ({ message }) => defects.push(message) })
  t.after(() => sys.close())
  let emit
  const holds = (h) => ({
    sender: h({
      from: ['a'],
      args: (d) => d.a,
      acquire() {},
      update(_, value, { report }) {
        updates.push(value)
        if (value === 1) return drive(report)
      },
      release() {},
    }),
    receiver: h((_, { report }) => {
      emit = report
    }),
  })
  const check = (trigger) => {
    assert.deepEqual(updates, trigger === 'sender' ? [1] : [1, 2])
    assert.deepEqual(
      defects.map((m) => (m.includes('circle') ? 'circle' : m)),
      trigger === 'sender' ? ['circle'] : [],
    )
  }
  return { sys, holds, check, notify: () => emit({ type: 'EDIT' }) }
}

for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) })) {
  for (const trigger of ['user', 'sender']) {
    test(`${name}: ${trigger} exits with release waiting behind another update`, async (t) => {
      const { sys, holds, check, notify } = pair(start, t, (report) => report({ type: 'MOVE' }))
      const releases = []
      const finish = Promise.withResolvers()
      let signal
      const update = (_, value, scope) => {
        signal = scope.signal
        return finish.promise
      }
      const cleanup = () => {
        releases.push('next')
        notify()
      }
      const handle = sys.start(
        's',
        state()({
          initial: trigger === 'user' ? 'idle' : 'active',
          holds,
          data: { a: 0, b: 0 },
          on: { SET: () => ({ data: { a: 1 } }), BUSY: () => ({ data: { b: 1 } }), LEAVE: () => ({ at: 'idle' }) },
          internal: { MOVE: () => ({ at: trigger === 'user' ? 'active' : 'idle' }), EDIT: () => ({ data: { a: 2 } }) },
          states: {
            idle: {},
            active: {
              holds: (h) => ({
                busy: h({
                  from: ['b'],
                  args: (d) => d.b,
                  acquire() {},
                  update,
                  release: () => void releases.push('busy'),
                }),
                next: h(() => cleanup),
              }),
            },
          },
        }),
      )
      await sys.settled()
      if (trigger === 'user') {
        await sys.send(handle, { type: 'SET' })
        await sys.settled()
      }
      await sys.send(handle, { type: 'BUSY' })
      assert.equal(signal.aborted, false)
      await sys.send(handle, { type: trigger === 'user' ? 'LEAVE' : 'SET' })
      assert.equal(sys.read(handle).at, 'idle')
      assert.equal(signal.aborted, true)
      assert.deepEqual(releases, [])
      finish.resolve()
      await sys.settled()
      assert.deepEqual(releases, ['busy', 'next'])
      assert.equal(sys.read(handle).data.a, 2)
      check(trigger)
      await sys.stop(handle)
    })

    for (const cleanup of ['release', 'abort']) {
      test(`${name}: ${cleanup} keeps the ${trigger}'s cause across a later selection behind the watermark`, async (t) => {
        const { store } = sim({ clock, later() {} }, { watermark: true, syncAnswer: { kind: 'never' } })
        const done = Promise.withResolvers()
        let drive
        function ready(report) {
          drive = () => report({ type: 'DRIVE' })
          return done.promise
        }
        const { sys, holds, check, notify } = pair(start, t, ready, store)
        function change(_, { data }) {
          store.put('b', data.b + 1)
          return { data: { b: data.b + 1 } }
        }
        const resume = Promise.withResolvers()
        const calls = []
        const update = (_, value, { signal }) => {
          if (value !== 1) return
          signal.addEventListener('abort', () => {
            calls.push('abort')
            notify()
            resume.resolve()
          })
          return resume.promise
        }
        const release = async (value) => {
          if (value !== 0) return
          calls.push('release')
          await resume.promise
          notify()
        }
        const handle = sys.start(
          's',
          state()({
            data: { a: 0, b: 0 },
            on: { START: () => ({ data: { a: 1, b: cleanup === 'abort' ? 1 : 0 } }), CHANGE: change },
            internal: { DRIVE: change, EDIT: (_, { data }) => ({ data: { a: data.a + 1 } }) },
            holds: (h) => ({
              ...holds(h),
              changing: h({
                from: ['b'],
                args: (d) => d.b,
                acquire: (value) => value,
                ...(cleanup === 'abort' ? { update, release() {} } : { release }),
              }),
            }),
          }),
        )
        await sys.settled()
        await sys.send(handle, { type: 'START' })
        // Each decision commits before either can publish. Only the first
        // triggers cleanup, even if the latest target has a different cause.
        if (trigger === 'sender') drive()
        const changeB = sys.send(handle, { type: 'CHANGE' })
        if (trigger === 'user') drive()
        assert.equal(store.count(), 2)
        assert.deepEqual(calls, [])
        store.sync()
        await changeB
        assert.deepEqual(calls, [cleanup])
        if (cleanup === 'release') {
          // A further selection while release is actually running cannot
          // change why it started either.
          const later = trigger === 'user' ? drive() : sys.send(handle, { type: 'CHANGE' })
          store.sync()
          await later
          assert.equal(sys.read(handle).data.b, 3)
          resume.resolve()
        }
        done.resolve()
        await sys.settled()
        assert.deepEqual(calls, [cleanup])
        assert.deepEqual(sys.read(handle).data, { a: 2, b: 3 })
        check(trigger)
        await sys.stop(handle)
      })
    }
  }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(`${name}: a release reaching the next entry's listener carries each live slot once`, async (t) => {
    // The caller and the new listener descend from the same update. Repeated
    // exits would double the chain at every hop if we concatenated the two.
    const { store } = sim({ clock, later() {} })
    const chains = []
    const defects = []
    let notify
    const h = host({
      kernel,
      store,
      clock,
      outside: { defect: (error) => defects.push(error) },
      watch: {
        stepped({ input }) {
          if (input.via) chains.push(input.via)
        },
      },
    })
    t.after(() => h.close())
    const side = (at) => ({
      holds: {
        listener: {
          acquire(_, { report }) {
            notify = () => report({ type: 'NEXT' })
          },
          release() {},
        },
        sender: {
          acquire() {},
          async release() {
            await Promise.resolve()
            if (chains.length < 12) notify()
          },
        },
      },
      internal: { NEXT: () => ({ at }) },
    })
    h.start(
      's',
      define({
        data: { a: 0 },
        initial: 'b',
        holds: {
          source: {
            from: ['a'],
            args: (d) => d.a,
            acquire() {},
            update(_, _n, { report }) {
              report({ type: 'BEGIN' })
            },
            release() {},
          },
        },
        on: { RUN: () => ({ data: { a: 1 } }) },
        internal: { BEGIN: () => ({ at: 'a' }) },
        states: { a: side('b'), b: side('a') },
      }),
    )
    await h.settled()
    await h.send('s', { type: 'RUN' })
    await h.settled()
    assert.deepEqual(
      chains.map((chain) => chain.length),
      Array(12).fill(1),
    )
    assert.ok(chains.every(([slot]) => slot === chains[0][0]))
    assert.deepEqual(defects, [])
    await h.stop()
  })
}
