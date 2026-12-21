import { deepStrictEqual as equal, strictEqual as same } from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { lifecycle } from '../../models/lifecycle.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

function make(kernel, ports) {
  const { store, clock } = sim({ later: () => {}, clock: { now: () => 0, after: () => () => {} } })
  return host({ kernel, store, clock, ...ports })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': a synthetic acquire cannot claim a queued job', async (t) => {
    const seen = []
    const defects = []
    let id, late
    const h = make(kernel, {
      outside: { defect: (d) => defects.push(d.message) },
      calls(_kind, hold, job, landed) {
        id = hold
        late = () => landed({ ok: true, value: job() })
      },
    })
    t.after(() => h.close('done'))
    h.start(
      's',
      define({
        holds: {
          h: {
            acquire: () => void seen.push('invoke'),
            acquired: () => void seen.push('handler'),
            release: () => void seen.push('release'),
          },
        },
      }),
    )
    h.input({ kind: 'acquired', hold: id, outcome: { ok: true } })
    const stopped = h.stop()
    late()
    await stopped
    await h.settled()
    equal(seen, [])
    equal(defects.length, 1)
  })

  test(name + ': the log of an exit cannot admit a stale hold report', async (t) => {
    const events = []
    let send,
      exiting = false
    const h = make(kernel, {
      watch: { stepped: ({ input }) => events.push(input.kind) },
      outside: {
        log: () => {
          if (exiting) {
            exiting = false
            send({ type: 'STALE', bad: new Map() })
          }
        },
      },
    })
    t.after(() => h.close('done'))
    h.start(
      's',
      define({
        holds: {
          h: {
            acquire: (_, { report }) => {
              send = report
            },
            release: () => {},
          },
        },
      }),
    )
    await h.settled()
    exiting = true
    await h.stop()
    equal(events, ['start', 'acquired', 'stop', 'released'])
    equal(h.faults, [])
  })

  // holds: held.operation-owner
  for (const phase of ['before', 'after', 'acknowledged']) {
    test(name + ': release receipt fault ' + phase + ' invocation agrees with the lifecycle model', async (t) => {
      const expected = []
      const m = lifecycle((e) => {
        if (e.event === 'invoke') expected.push(e.kind)
      })
      const s = m.enter()
      m.publish()
      const acquire = s.host.operation.job.id
      m.invoke(s, acquire)
      m.settle(s, acquire)
      m.acknowledge(s, acquire)
      m.publish()
      m.stop(s)
      m.publish()
      const release = s.host.operation.job.id
      if (phase !== 'before') m.invoke(s, release)
      if (phase !== 'acknowledged') m.acknowledge(s, release, false)
      m.settle(s, release)
      m.acknowledge(s, release)
      m.publish()

      const seen = []
      const steps = []
      const defects = []
      let late
      const h = make(kernel, {
        outside: { defect: (d) => defects.push(d.message) },
        watch: { stepped: ({ input }) => steps.push(input) },
        calls(kind, _id, job, landed) {
          if (kind === 'acquire') return landed({ ok: true, value: job() })
          late = () => landed({ ok: true, value: job() })
          const receipt = phase === 'before' ? undefined : job()
          landed({ ok: true, value: phase === 'acknowledged' ? receipt : Symbol() })
          if (phase === 'acknowledged') throw Error('after acknowledgement')
        },
      })
      t.after(() => h.close('done'))
      h.start(
        's',
        define({
          holds: {
            h: {
              acquire: () => void seen.push('acquire'),
              release: (v) => {
                same(v, undefined)
                seen.push('release')
              },
            },
          },
        }),
      )
      await h.stop()
      late()
      await h.settled()
      equal(seen, expected)
      equal(
        steps.filter((i) => i.kind === 'released').map((i) => i.outcome.ok),
        [!s.visible.blocked],
      )
      same(h.faults.length, phase === 'acknowledged' ? 1 : 0)
      same(defects.length + h.faults.length, 1, 'one diagnostic for one port fault')
      same(
        defects.filter((d) => d.includes('invalid release acknowledgement')).length,
        phase === 'acknowledged' ? 0 : 1,
      )
    })
  }
  for (const closing of [true, false]) {
    test(
      name + ': reentry on ' + (closing ? 'closure' : 'exit publication') + ' cannot start a queued hold',
      async (t) => {
        const seen = []
        let late,
          stopping = false
        const h = make(kernel, {
          outside: {
            log: () => {
              if (stopping) late()
            },
          },
          calls(kind, _id, job, landed) {
            if (kind === 'acquire' && !late) {
              late = () => landed({ ok: true, value: job() })
            } else landed({ ok: true, value: job() })
          },
        })
        t.after(() => h.close('done'))
        h.start(
          's',
          define({
            holds: {
              first: { acquire: () => void seen.push('late'), release: () => void seen.push('late cleanup') },
              second: {
                acquire: () => void seen.push('second'),
                release: () => {
                  seen.push('cleanup')
                  late()
                },
              },
            },
          }),
        )
        stopping = true
        if (closing) h.close('done')
        else await h.stop()
        await h.settled()
        equal(seen, ['second', 'cleanup'])
        equal(h.faults, [])
      },
    )
  }

  test(name + ': an early landing revokes access while a late thenable still owns its real result', async (t) => {
    const seen = []
    const handle = {}
    const pending = Promise.withResolvers()
    let reads = 0,
      attempts = 0
    const h = make(kernel, {
      calls(kind, _id, job, landed) {
        const result = job()
        if (kind === 'release') return landed({ ok: true, value: result })
        job()
        landed({ ok: true, value: result })
        void Promise.resolve(result).then((value) => landed({ ok: true, value }))
      },
    })
    t.after(() => h.close('done'))
    h.start(
      's',
      define({
        holds: {
          h: {
            acquire: () => {
              attempts++
              // oxlint-disable-next-line unicorn/no-thenable -- count assimilation of the adapter result
              return Object.defineProperty({}, 'then', {
                get() {
                  reads++
                  return (resolve) => pending.promise.then(resolve)
                },
              })
            },
            acquired: () => void seen.push('unsafe'),
            release: (v) => void seen.push(v),
          },
        },
      }),
    )
    same(h.idle(), false)
    pending.resolve(handle)
    await h.settled()
    equal([attempts, reads, seen.length], [1, 1, 1])
    same(seen[0], handle)
  })

  test(name + ': a reentrant send from an acknowledgement follows its reserved landing', async (t) => {
    const seen = []
    let deliver
    const h = make(kernel, {
      calls(kind, _id, job, landed) {
        const value = job()
        if (kind === 'release') return landed({ ok: true, value })
        deliver = () =>
          landed(
            new Proxy(
              { ok: true, value },
              {
                getOwnPropertyDescriptor(target, key) {
                  if (key === 'ok') h.send('s', { type: 'MOVE' })
                  return Reflect.getOwnPropertyDescriptor(target, key)
                },
              },
            ),
          )
      },
    })
    t.after(() => h.close('done'))
    h.start(
      's',
      define({
        initial: 'open',
        states: {
          open: {
            holds: {
              h: {
                acquire: () => 1,
                acquired: () => void seen.push('acquired'),
                release: () => void seen.push('released'),
              },
            },
            on: {
              MOVE: () => {
                seen.push('MOVE')
                return { at: 'closed' }
              },
            },
          },
          closed: {},
        },
      }),
    )
    deliver()
    await h.settled()
    equal(seen, ['acquired', 'MOVE', 'released'])
  })

  test(name + ': a direct release on close remains visible to simulation until actual settlement', async () => {
    const queued = []
    const pending = Promise.withResolvers()
    const s = sim({ later: (_lane, run) => queued.push(run), clock: { now: () => 0, after: () => () => {} } })
    const h = host({ kernel, ...s })
    h.start('s', define({ holds: { h: { acquire: () => 1, release: () => pending.promise } } }))
    while (queued.length) {
      queued.shift()()
      await Promise.resolve()
    }
    h.close('done')
    equal([...s.holds.values()], [{ acquired: true, released: true, owed: true }])
    pending.resolve()
    await h.settled()
    equal([...s.holds.values()], [{ acquired: true, released: true, owed: false }])
  })
}
