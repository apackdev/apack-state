import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { state, system } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const clock = { now: () => 0, after: () => () => {} }
// oxlint-disable-next-line unicorn/no-thenable -- an external queue settles the adapter's thenable
const thenable = (then) => ({ then })

// A report relayed by another hold may edit the data but must not restart
// the update that entered this state. The queue runs outside the adapter.
export function setupFeedback(platform) {
  const modes = [
    'promise rejection',
    'deferred rejection',
    'invalid cleanup',
    'nested then',
    'then getter',
    'after setup',
    'after resolve',
    'after reject',
    'after abort',
  ]
  for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) })) {
    for (const form of ['short', 'full']) {
      for (const mode of modes) {
        if (form === 'full' && mode === 'invalid cleanup') continue
        test([name, platform, form, mode].join(' / '), { timeout: 5000 }, async (t) => {
          const calls = [],
            defects = [],
            jobs = []
          const sys = start({ clock, onDefect: (d) => defects.push(d.message) })
          t.after(() => sys.close())
          const independent = mode.startsWith('after ')
          let notify
          const setup = (_, scope) => {
            if (mode.endsWith('rejection') || mode === 'invalid cleanup' || mode === 'after abort') {
              const signal = form === 'short' ? scope.signal : scope.retiring
              signal.addEventListener('abort', mode === 'after abort' ? () => queueMicrotask(notify) : notify, {
                once: true,
              })
            }
            if (mode === 'promise rejection')
              return new Promise((_, reject) => jobs.push(() => reject(Error('setup failed'))))
            return thenable((resolve, reject) => {
              if (independent && mode !== 'after setup') {
                if (mode === 'after resolve') resolve()
                else reject(Error('setup failed'))
                if (mode !== 'after abort') notify()
                return
              }
              jobs.push(() => {
                if (mode === 'invalid cleanup') return resolve(42)
                if (mode === 'deferred rejection') return reject(Error('setup failed'))
                if (mode === 'nested then')
                  return resolve(
                    thenable((finish) => {
                      notify()
                      finish()
                    }),
                  )
                if (mode === 'then getter') {
                  const cleanup = () => {}
                  return resolve(
                    // oxlint-disable-next-line unicorn/no-thenable -- the lookup itself notifies
                    Object.defineProperty(cleanup, 'then', {
                      get() {
                        notify()
                        return undefined
                      },
                    }),
                  )
                }
                resolve()
              })
            })
          }
          const side = { holds: (h) => ({ entry: form === 'short' ? h(setup) : h({ acquire: setup, release() {} }) }) }
          const handle = sys.start(
            's',
            state()({
              data: { n: 0 },
              initial: 'idle',
              on: { BEGIN: () => ({ data: { n: 1 } }) },
              internal: {
                MOVE: ({ at }) => ({ at }),
                EDIT: (_, s) => ({ data: { n: s.data.n + 1 } }),
              },
              holds: (h) => ({
                receiver: h({
                  acquire(_, { report }) {
                    notify = () => report({ type: 'EDIT' })
                  },
                  release() {},
                }),
                source: h({
                  from: ['n'],
                  args: (d) => d.n,
                  acquire() {},
                  update(_, n, { report }) {
                    calls.push(n)
                    // Bound a broken feedback loop.
                    if (n < 12 && (!independent || n === 1)) report({ type: 'MOVE', at: n % 2 ? 'one' : 'two' })
                  },
                  release() {},
                }),
              }),
              states: { idle: {}, one: side, two: side },
            }),
          )
          await sys.settled()
          await sys.send(handle, { type: 'BEGIN' })
          for (let i = 0; i < 12; i++) {
            await turn()
            if (!jobs.length) break
            jobs.shift()()
          }
          await sys.settled()
          if (mode === 'after setup') {
            notify()
            await sys.settled()
          }
          const actual = {
            calls: [...calls],
            circles: defects.filter((d) => d.includes('circle')).length,
            n: sys.read(handle).data.n,
          }
          await sys.stop(handle)
          assert.deepEqual(actual, { calls: independent ? [1, 2] : [1], circles: independent ? 0 : 1, n: 2 })
        })
      }
    }
  }
}
