import { deepStrictEqual, strictEqual } from 'node:assert'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { state, system } from '../../package/index.ts'

test('deep synchronous cleanup thenables finish before earlier cleanups and work delivery', async (t) => {
  const sys = system()
  t.after(() => sys.close())
  const order = []
  const chain = (depth) => {
    if (depth === 0) {
      order.push('resolved')
      return
    }
    // oxlint-disable-next-line unicorn/no-thenable -- exercise synchronous PromiseLike resolution
    return { then: (resolve) => resolve(chain(depth - 1)) }
  }
  sys.start(
    's',
    state()({
      run: (build) =>
        build({
          work: (_, { defer }) => {
            defer(() => order.push('earlier'))
            defer(() => chain(10_000))
            return 7
          },
          done: (outcome) => {
            order.push(outcome)
          },
        }),
    }),
  )
  await nextTurn()
  deepStrictEqual(order, ['resolved', 'earlier', { ok: true, value: 7 }])
  strictEqual(sys.idle(), true)
  await sys.settled()
})
