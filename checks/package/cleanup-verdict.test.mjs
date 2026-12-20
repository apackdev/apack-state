import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { core } from '../../core/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

// A handler can hear a cleanup failure before its step commits. A skipped
// handler can still produce a log, and an unhandled defect can be held.
for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const consumer of ['called', 'skipped', 'absent']) {
    for (const verdict of ['inside unit', 'callback', 'returned', 'after', 'close', 'throw', 'aborted', 'unknown']) {
      if (verdict === 'inside unit' && consumer === 'absent') continue
      test(`${name} / cleanup with done ${consumer}, store ${verdict}`, async (t) => {
        const seen = [],
          defects = []
        let commit = 0,
          told,
          durable = 0
        const store = {
          watermark: true,
          committed: () => commit,
          durable: () => durable,
          watch(listener) {
            told = listener
            return () => {}
          },
          step(run) {
            run((handler) => {
              if (!commit) return handler()
              const result = consumer === 'skipped' ? undefined : handler()
              if (verdict === 'inside unit') told.lost(1, 'verdict')
              return result
            })
            if (commit) {
              if (verdict === 'callback') told.lost(1, 'verdict')
              if (verdict === 'returned') return { kind: 'lost', why: 'verdict', durable: 1 }
              if (verdict === 'throw') throw Error('verdict')
              if (verdict === 'aborted' || verdict === 'unknown') return { kind: verdict, why: 'verdict' }
            }
            return { kind: 'committed', commit: ++commit }
          },
        }
        const sys = runtime(kernel)({ store, clock: manualClock(), onDefect: (d) => defects.push(d.message) })
        t.after(() => sys.close())
        const run = {
          work(_, ctx) {
            ctx.defer(() => {
              throw Error('cleanup failed')
            })
            return 42
          },
        }
        if (consumer !== 'absent') run.done = (outcome) => void seen.push(outcome.failure.message)
        sys.start('s', state()({ run }))
        told.durable((durable = 1))
        await turn()
        if (verdict === 'after') told.lost(1, 'verdict')
        if (verdict === 'close') sys.close('close')
        await sys.settled()
        const handled = consumer === 'called'
        assert.deepEqual(seen, handled ? ['cleanup failed'] : [])
        if (verdict !== 'close') assert.ok(defects.some((m) => m.includes('verdict')))
        assert.equal(defects.filter((m) => m.includes('cleanup failed')).length, handled ? 0 : 1)
      })
    }
  }
}
