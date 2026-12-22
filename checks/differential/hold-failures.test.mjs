import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'

const clock = { now: () => 0, after: () => () => {} }

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const phase of ['entry', 'acquire', 'update', 'release']) {
    // holds: held.confirmed-handoff
    test(name + ': ' + phase + ' cleanup is reported even when a store unit skips failed', async (t) => {
      for (const mode of ['normal', 'absent', 'skipped', 'throw before', 'throw after', 'handler throws']) {
        let commit = 0,
          landing = false
        const store = {
          watermark: false,
          committed: () => commit,
          durable: () => commit,
          watch: () => () => {},
          step(run) {
            run((handler) => {
              if (!landing) return handler()
              if (mode === 'skipped') return
              if (mode === 'throw before') throw Error('unit failed')
              const result = handler()
              if (mode === 'throw after') throw Error('unit failed')
              return result
            })
            return { kind: 'committed', commit: ++commit }
          },
        }
        const defects = [],
          heard = []
        const h = host({ kernel, store, clock, outside: { defect: (d) => defects.push(d.message) } })
        t.after(() => h.close('test'))
        const fail = () => {
          landing = true
          throw Object.assign(Error('cleanup lost'), { code: 'HOLD_RELEASE_UNCONFIRMED' })
        }
        const item = {
          ...(phase !== 'entry' && { from: ['key'], args: (d) => d.key }),
          acquire() {
            if (phase === 'entry' || phase === 'acquire') fail()
          },
          ...(phase === 'update' && { update: fail }),
          release() {
            if (phase === 'release') fail()
          },
          ...(mode !== 'absent' && {
            failed(failure) {
              heard.push(failure.message)
              if (mode === 'handler throws') throw Error('handler failed')
            },
          }),
        }
        h.start('s', define({ data: { key: 'A' }, on: { CHANGE: () => ({ data: { key: 'B' } }) }, holds: { item } }))
        await h.settled()
        if (phase === 'update' || phase === 'release') {
          await h.send('s', { type: 'CHANGE' })
          await h.settled()
        }
        landing = false
        await h.stop()
        const delivered = ['normal', 'throw after', 'handler throws'].includes(mode)
        const reported = defects.filter((m) => m.includes('cleanup lost'))
        assert.equal(heard.length, Number(delivered), mode)
        // A release failure also requires its own diagnostic, regardless of the handler.
        assert.equal(
          reported.length,
          Number(!delivered || phase === 'release'),
          JSON.stringify({ mode, heard, defects }),
        )
      }
    })
  }
}
