import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { core } from '../../core/index.ts'
import { state, system } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const clock = { now: () => 0, after: () => () => {} }

for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) }))
  for (const timing of ['throw', 'reject'])
    for (const when of ['before failure', 'retiring listener', 'error getter', 'external after failure'])
      test(`${name}: ${timing} through another listener, ${when}`, async (t) => {
        const calls = []
        const defects = []
        const sys = start({ clock, onDefect: ({ message }) => defects.push(message) })
        t.after(() => sys.close())
        let notify
        const handle = sys.start(
          's',
          state()({
            data: { n: 0 },
            holds: (hold) => ({
              receiver: hold({
                acquire(_, { report }) {
                  notify = () => report({ type: 'REFRESH' })
                },
                release() {},
              }),
              sender: hold({
                from: ['n'],
                args: (d) => d.n,
                acquire(n, { retiring }) {
                  calls.push(n)
                  // Stop a broken retry chain even if the host never detects feedback.
                  if (n === 0 || n >= 5) return n
                  if (when === 'retiring listener') retiring.addEventListener('abort', notify)
                  const fail = () => {
                    if (when === 'before failure') notify()
                    const error = Error('adapter failure')
                    if (when === 'error getter')
                      Object.defineProperty(error, 'code', {
                        get() {
                          notify()
                          return 'FAILED'
                        },
                      })
                    throw error
                  }
                  return timing === 'throw' ? fail() : turn().then(fail)
                },
                failed() {},
                release() {},
              }),
            }),
            on: { BEGIN: () => ({ data: { n: 1 } }) },
            internal: { REFRESH: (_, { data }) => ({ data: { n: data.n + 1 } }) },
          }),
        )
        await sys.settled()
        await sys.send(handle, { type: 'BEGIN' })
        await sys.settled()
        if (when === 'external after failure') {
          notify()
          await sys.settled()
          assert.deepEqual(calls, [0, 1, 2])
          assert.deepEqual(defects, [])
        } else {
          assert.deepEqual(calls, [0, 1])
          assert.equal(defects.length, 1)
          assert.match(defects[0], /circle/)
        }
        assert.equal(sys.read(handle).data.n, 2)
        await sys.stop(handle)
      })

// A port fault can cancel an adapter after the call itself has ended.
// The listener's report must include the edit that caused the failed call,
// even when queued behind an invalid receipt that retires the operation.
for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const kind of ['acquire', 'update']) {
    for (const fault of ['throw', 'invalid receipt']) {
      test(`${name}: an abort after ${kind} preserves its cause on scheduler ${fault}`, async (t) => {
        const updates = []
        const faults = []
        const defects = []
        let notify,
          breakReceipt = false
        const sys = runtime(kernel)({
          clock,
          onDefect: ({ message }) => defects.push(message),
          onFault: (e) => faults.push(e.message),
          calls(_kind, _id, job, landed) {
            const receipt = job()
            if (!breakReceipt) return landed({ ok: true, value: receipt })
            breakReceipt = false
            if (fault === 'throw') throw Error('port fault')
            landed({ ok: true, value: Symbol('wrong') })
          },
        })
        t.after(() => sys.close())
        const arm = (v, { signal }) => {
          if (v !== 1) return
          breakReceipt = true
          signal.addEventListener('abort', notify)
        }
        const h = sys.start(
          's',
          state()({
            data: { a: 0, b: 0 },
            on: { BEGIN: () => ({ data: { a: 1 } }) },
            internal: { REFRESH: () => ({ data: { a: 2 } }), REARM: () => ({ data: { b: 1 } }) },
            holds: (hold) => ({
              receiver: hold({
                acquire(_, { report }) {
                  notify = () => report({ type: 'REFRESH' })
                },
                release() {},
              }),
              source: hold({
                from: ['a'],
                args: (d) => d.a,
                acquire() {},
                update(_, v, { report }) {
                  updates.push(v)
                  if (v === 1) report({ type: 'REARM' })
                },
                release() {},
              }),
              sender: hold({
                from: ['b'],
                args: (d) => d.b,
                ...(kind === 'update' ? { acquire() {}, update: (_, v, scope) => arm(v, scope) } : { acquire: arm }),
                release() {},
              }),
            }),
          }),
        )
        await sys.settled()
        await sys.send(h, { type: 'BEGIN' })
        await sys.settled()
        assert.deepEqual(sys.read(h).data, { a: 2, b: 1 })
        assert.deepEqual(updates, [1])
        assert.equal(defects.filter((message) => message.includes('circle')).length, 1)
        assert.equal(
          defects.filter((message) => message.includes('invalid receipt')).length,
          Number(fault === 'invalid receipt'),
        )
        assert.deepEqual(faults, fault === 'throw' ? ['port fault'] : [])
        await sys.stop(h)
      })
    }
  }

  test(
    name + ': a callback scheduled while formatting a failure runs independently before acknowledgement',
    async (t) => {
      let notify, ack, scheduled
      const ready = Promise.withResolvers()
      const calls = []
      const defects = []
      const sys = runtime(kernel)({
        clock,
        onDefect: ({ message }) => defects.push(message),
        calls(_kind, _id, job, landed) {
          const value = job()
          const confirm = () => landed({ ok: true, value })
          if (!scheduled || ack) return confirm()
          ack = confirm
          ready.resolve()
        },
      })
      t.after(() => sys.close())
      const h = sys.start(
        's',
        state()({
          data: { n: 0 },
          on: { BEGIN: () => ({ data: { n: 1 } }) },
          internal: { REFRESH: () => ({ data: { n: 2 } }) },
          holds: (hold) => ({
            receiver: hold({
              acquire(_, { report }) {
                notify = () => report({ type: 'REFRESH' })
              },
              release() {},
            }),
            sender: hold({
              from: ['n'],
              args: (d) => d.n,
              acquire(n) {
                calls.push(n)
                if (n === 1)
                  throw Object.defineProperty(Error('failed'), 'code', {
                    get() {
                      scheduled = turn().then(notify)
                      return 'FAILED'
                    },
                  })
              },
              failed() {},
              release() {},
            }),
          }),
        }),
      )
      await sys.settled()
      await sys.send(h, { type: 'BEGIN' })
      await ready.promise
      await scheduled
      ack()
      await sys.settled()
      assert.deepEqual(calls, [0, 1, 2])
      assert.deepEqual(defects, [])
      await sys.stop(h)
    },
  )
}
