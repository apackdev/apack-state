import { state, system } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
import { reference } from '../../reference/index.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const clock = { now: () => 0, after: () => () => {} }
for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) }))
  for (const userFirst of [true, false]) {
    test(`${name}: a failed release keeps the cause of the first edit by the ${userFirst ? 'user' : 'sender'}`, async (t) => {
      const calls = [],
        defects = []
      const sys = start({ clock, onDefect: ({ message }) => defects.push(message) })
      t.after(() => sys.close())
      const ready = Promise.withResolvers()
      const wait = Promise.withResolvers()
      const run = state()({
        data: { a: 0, b: 0 },
        on: { SET: () => ({ data: { a: 1 } }), B: (_, s) => ({ data: { b: s.data.b + 1 } }) },
        internal: { START: (_, s) => ({ data: { b: s.data.b + 1 } }) },
        holds: (h) => ({
          sender: h({
            from: ['a'],
            args: (d) => d.a,
            acquire() {},
            update(_, v, { report }) {
              calls.push(v)
              if (v === 1) report({ type: 'START' })
            },
            release() {},
          }),
          receiver: h({
            from: ['b'],
            args: (d) => d.b,
            acquire() {},
            release() {
              ready.resolve()
              return wait.promise
            },
            failed: (_, s) => ({ data: { a: s.data.a + 1 } }),
          }),
        }),
      })
      const handle = sys.start('s', run)
      await sys.settled()
      await sys.send(handle, { type: userFirst ? 'B' : 'SET' })
      await ready.promise
      await sys.send(handle, { type: userFirst ? 'SET' : 'B' })
      wait.reject(new Error('test failure'))
      await sys.settled()
      const data = sys.read(handle).data
      const actual = { calls, circles: defects.filter((d) => /circle/.test(d)).length, data }
      await sys.stop(handle)
      assert.deepEqual(actual, { calls: userFirst ? [1, 2] : [1], circles: userFirst ? 0 : 1, data: { a: 2, b: 2 } })
    })
  }
