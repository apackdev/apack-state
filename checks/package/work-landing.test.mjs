// Landing ends a work's asks. Delivery of its outcome may still be waiting for progress.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { state, answered } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

function delayedStore(lowerAfter) {
  let commit = 0,
    watermark = 0,
    watch
  const store = {
    watermark: true,
    step(run) {
      run((fn) => fn())
      // A later read-only transaction can see an earlier snapshot.
      return { kind: 'committed', commit: commit === lowerAfter ? commit - 1 : ++commit }
    },
    committed: () => commit,
    durable: () => watermark,
    watch(told) {
      watch = told
      return () => {}
    },
  }
  const release = (n = commit) => watch.durable((watermark = n))
  return { store, release, lose: () => watch.lost(watermark, 'lost') }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  function start(t, options = {}) {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message), ...options })
    t.after(() => sys.close())
    return { sys, defects }
  }

  for (const framed of [false, true]) {
    const frame = framed ? () => {} : undefined
    for (const mode of ['postponed', 'started', 'late']) {
      test(name + ' parent finishes before progress is durable, child ' + mode + ', framed=' + framed, async (t) => {
        const { store, release } = delayedStore()
        let request, ask
        const { sys, defects } = start(t, { store, frame })
        const actions = []
        const h = sys.start(
          's',
          state()({
            initial: 'waiting',
            states: {
              waiting: { postpones: mode === 'postponed' ? ['SAVE'] : [], on: { OPEN: () => ({ at: 'open' }) } },
              open: {},
            },
            data: { n: 0, saved: false },
            answers: {
              SAVE:
                mode === 'started'
                  ? { work: () => 17, done: (o) => o.value }
                  : () => {
                      actions.push('saved')
                      return answered(17, { data: { saved: true } })
                    },
            },
            run: {
              work: (_, ctx) => {
                ask = ctx.ask
                if (mode !== 'late') request = ask('s', 'SAVE')
                ctx.progress(1)
                return 42
              },
              progress: (n) => ({ data: { n } }),
              done: () => {
                actions.push('done')
              },
            },
          }),
        )
        release(1)
        await turn()
        if (mode === 'postponed') void sys.send(h, { type: 'OPEN' })
        if (mode === 'late') request = ask('s', 'SAVE')
        if (mode === 'started') {
          release(2)
          await turn()
        }
        for (let i = 0; i < 8; i++) {
          release()
          await Promise.resolve()
        }
        await sys.settled()
        const result = await request
        assert.deepEqual(
          [actions, sys.read(h).data, result.failure?.kind, defects],
          [['done'], { n: 1, saved: false }, 'abandoned', []],
        )
      })
    }
    for (const asyncCleanup of [false, true]) {
      test(name + ' dropped work reports cleanup failure, async=' + asyncCleanup + ', framed=' + framed, async (t) => {
        const { sys, defects } = start(t, { frame })
        const h = sys.at('s')
        const seen = []
        sys.subscribe(() => {
          if (sys.read(h)?.data.n === 1 && sys.read(h).at === 'active') void sys.send(h, { type: 'QUIT' })
        })
        sys.start(
          's',
          state()({
            data: { n: 0 },
            initial: 'active',
            states: {
              active: {
                on: { QUIT: () => ({ at: 'quit' }) },
                run: {
                  work: (_, ctx) => {
                    ctx.signal.addEventListener('abort', () => seen.push('abort'))
                    const fail = () => {
                      seen.push('clean')
                      throw Error('cleanup failed')
                    }
                    ctx.defer(asyncCleanup ? async () => fail() : fail)
                    ctx.progress(1)
                    return 42
                  },
                  progress: (n) => ({ data: { n } }),
                  done: (o) => {
                    seen.push('done: ' + o.failure?.message)
                  },
                },
              },
              quit: {},
            },
          }),
        )
        await sys.settled()
        assert.deepEqual([seen, defects.filter((d) => d.includes('cleanup failed')).length], [['clean', 'abort'], 1])
      })
    }
  }

  test(name + ' a synchronous scheduler can land before a queued local ask is taken', async (t) => {
    let request
    const { sys, defects } = start(t, { calls: (_kind, _id, job, land) => land({ ok: true, value: job() }) })
    const seen = []
    sys.start(
      's',
      state()({
        answers: {
          SAVE: () => {
            seen.push('asked')
            return 17
          },
        },
        run: {
          work: (_, ctx) => {
            request = ctx.ask('s', 'SAVE')
            ctx.progress(1)
            return 42
          },
          progress: () => {
            seen.push('progress')
          },
          done: () => {
            seen.push('done')
          },
        },
      }),
    )
    await sys.settled()
    assert.deepEqual([(await request).failure?.kind, seen, defects], ['abandoned', ['progress', 'done'], []])
  })

  test(name + ' a committed answer survives landing, late local, root and peer asks do not', async (t) => {
    const { store, release } = delayedStore()
    const { sys, defects } = start(t, { store })
    let ask, request
    const seen = []
    sys.start(
      's',
      state()({
        answers: {
          SAVE: () => {
            seen.push('asked')
            return 17
          },
        },
        run: {
          work: (_, ctx) => {
            ask = ctx.ask
            request = ctx.ask('s', 'SAVE')
            ctx.progress(1)
            return 42
          },
          progress: () => {},
          done: () => {
            seen.push('done')
          },
        },
      }),
    )
    release(1)
    await turn()
    const late = ['s', { root: 's' }, { peer: 'elsewhere' }].map((to) => ask(to, 'SAVE'))
    assert.deepEqual(seen, ['asked'])
    release(2)
    await turn()
    assert.deepEqual(await request, { ok: true, value: 17 })
    assert.deepEqual(seen, ['asked'])
    release()
    release()
    await sys.settled()
    assert.deepEqual(
      [(await Promise.all(late)).map((o) => o.failure?.kind), seen, defects],
      [['abandoned', 'abandoned', 'abandoned'], ['asked', 'done'], []],
    )
  })

  for (const asyncCleanup of [false, true]) {
    for (const cause of ['gone', 'close']) {
      test(
        name + ' ' + cause + ' while the cleanup failure waits behind progress, async=' + asyncCleanup,
        async (t) => {
          const { sys, defects } = start(t, { frame: () => {} })
          const seen = []
          const h = sys.start(
            's',
            state()({
              answers: {
                GO: {
                  work: async (_, ctx) => {
                    await Promise.resolve()
                    ctx.signal.addEventListener('abort', () => seen.push('abort'))
                    const fail = () => {
                      throw Error('cleanup failed')
                    }
                    ctx.defer(asyncCleanup ? async () => fail() : fail)
                    ctx.progress(1)
                    return 42
                  },
                  done: (o) => {
                    seen.push(o.failure?.message)
                    return 42
                  },
                },
              },
            }),
          )
          const req = sys.ask(h, 'GO', {}, () => {
            if (cause === 'gone') req.gone()
            else sys.close('closed')
          })
          await req
          await sys.settled()
          if (cause === 'gone') assert.deepEqual([seen, defects], [['abort', 'cleanup failed'], []])
          else {
            assert.deepEqual(seen, ['abort'])
            assert.equal(defects.length, 1)
            assert.match(defects[0], /cleanup failed/)
          }
        },
      )
    }
  }

  for (const cause of ['gone', 'stop', 'no done']) {
    test(name + ' a cleanup fails before the job returns, ' + cause, async (t) => {
      const seen = []
      const { sys, defects } = start(t)
      const hold = Promise.withResolvers()
      const h = sys.start(
        's',
        state()({
          answers: {
            GO: {
              work: async (_, ctx) => {
                ctx.defer(() => {
                  throw Error('cleanup failed')
                })
                return hold.promise
              },
              ...(cause === 'no done'
                ? {}
                : {
                    done: (o) => {
                      seen.push(o.failure?.message)
                      return 42
                    },
                  }),
            },
          },
        }),
      )
      const req = sys.ask(h, 'GO')
      req.gone()
      await req
      if (cause !== 'no done') assert.deepEqual(defects, [])
      const stopped = cause === 'stop' ? sys.stop(h) : undefined
      if (cause !== 'gone') {
        assert.equal(defects.length, 1)
        assert.match(defects[0], /cleanup failed/)
      }
      hold.resolve(42)
      await stopped
      await sys.settled()
      assert.deepEqual([seen, defects.length], cause !== 'gone' ? [[], 1] : [['cleanup failed'], 0])
    })
  }

  test(name + ' a held drop reports cleanup only when durable, even if the work has since settled', async (t) => {
    const { store, release } = delayedStore()
    const { sys, defects } = start(t, { store })
    const hold = Promise.withResolvers()
    const h = sys.start(
      's',
      state()({
        run: {
          work: (_, ctx) => {
            ctx.defer(() => {
              throw Error('cleanup failed')
            })
            return hold.promise
          },
          done: () => {
            throw Error('done should not run')
          },
        },
      }),
    )
    release()
    const stopped = sys.stop(h)
    hold.resolve(42)
    await turn()
    assert.deepEqual(defects, [])
    release()
    await stopped
    await sys.settled()
    assert.equal(defects.length, 1)
    assert.match(defects[0], /cleanup failed/)
  })

  for (const reason of ['step limit', 'work failed']) {
    test(name + ' a cleanup error cannot be consumed because of ' + reason, async (t) => {
      const { sys, defects } = start(t, reason === 'step limit' ? { limits: { steps: 1 } } : {})
      const seen = []
      sys.start(
        's',
        state()({
          run: {
            work: (_, ctx) => {
              ctx.defer(() => {
                throw Error('cleanup failed')
              })
              if (reason === 'work failed') throw Error('job failed')
              return 42
            },
            done: (o) => {
              seen.push(o.failure?.message)
            },
          },
        }),
      )
      await sys.settled()
      assert.deepEqual(seen, reason === 'work failed' ? ['job failed'] : [])
      assert.equal(defects.length, 1)
      assert.match(defects[0], /cleanup failed/)
    })
  }

  for (const framed of [false, true]) {
    test(name + ' only progress before landing can resume a postponed ask, framed=' + framed, async (t) => {
      const { sys, defects } = start(t, { frame: framed ? () => {} : undefined })
      const seen = []
      let request
      sys.start(
        's',
        state()({
          initial: 'waiting',
          states: { waiting: { postpones: ['SAVE'] }, open: {} },
          answers: {
            SAVE: () => {
              seen.push('save')
              return 17
            },
          },
          run: {
            work: (_, ctx) => {
              request = ctx.ask('s', 'SAVE')
              ctx.progress(1)
              return 42
            },
            progress: () => {
              seen.push('progress')
              return { at: 'open' }
            },
            done: () => {
              seen.push('done')
            },
          },
        }),
      )
      await sys.settled()
      const reply = await request
      assert.deepEqual(
        [seen, reply.failure?.kind ?? reply.value],
        framed ? [['progress', 'done'], 'abandoned'] : [['progress', 'save', 'done'], 17],
      )
      assert.deepEqual(defects, [])
    })
  }

  for (const form of ['answer', 'run'])
    for (const how of ['close', 'loss', 'release', 'gone', 'gone on a lower snapshot']) {
      if (form === 'run' && how.startsWith('gone')) continue
      test(name + ' ' + form + ' without done, cleanup error awaiting durability, ' + how, async (t) => {
        const { store, release, lose } = delayedStore(how === 'gone on a lower snapshot' ? 3 : undefined)
        const { sys, defects } = start(t, { store })
        const hold = Promise.withResolvers()
        const job = {
          work: (_, ctx) => {
            ctx.defer(() => {
              throw Error('cleanup failed')
            })
            return hold.promise
          },
        }
        const h = sys.start('s', state()(form === 'answer' ? { answers: { GO: job } } : { run: job }))
        release()
        const req = form === 'answer' ? sys.ask(h, 'GO') : undefined
        release()
        hold.resolve(42)
        await turn()
        assert.deepEqual(defects, [])
        if (how === 'close') sys.close()
        else if (how === 'loss') lose()
        else {
          if (how.startsWith('gone')) req.gone()
          release()
        }
        await req
        await sys.settled()
        const delivered = form === 'answer' && how === 'release'
        if (delivered) assert.equal((await req).failure.message, 'cleanup failed')
        assert.equal(defects.filter((m) => m.includes('cleanup failed')).length, delivered ? 0 : 1)
      })
    }

  test(name + ' a departure on a lower snapshot keeps the name until its held reply leaves', async (t) => {
    const { store, release } = delayedStore(2)
    const h = host({ kernel, store, clock: manualClock() })
    t.after(() => h.close('done'))
    h.start('s', state()({ answers: { GO: (n) => n } }))
    release()
    const ask = (n) => h.ask('s', 'GO', n, { from: 'client' })
    const first = ask(1)
    first.gone()
    assert.equal((await first.outcome).failure.kind, 'gone')
    assert.throws(() => ask(2), /answer may yet leave/)
    release()
    assert.deepEqual(await ask(3).outcome, { ok: true, value: 3 })
  })

  for (const unit of ['throws before done', 'skips done', 'throws after done']) {
    test(name + ' a store unit that ' + unit + ' reports only unheard cleanup failures', async (t) => {
      let commit = 0
      const store = {
        watermark: false,
        committed: () => commit,
        durable: () => commit,
        watch: () => () => {},
        step(run) {
          run((handler) => {
            if (!commit) return handler()
            if (unit === 'skips done') return
            if (unit === 'throws after done') handler()
            throw Error('unit failed')
          })
          return { kind: 'committed', commit: ++commit }
        },
      }
      const { sys, defects } = start(t, { store })
      const heard = []
      sys.start(
        's',
        state()({
          run: {
            work: (_, ctx) => {
              ctx.defer(() => {
                throw Error('cleanup failed')
              })
              return 42
            },
            done: (o) => {
              heard.push(o.failure.message)
            },
          },
        }),
      )
      await sys.settled()
      const handled = unit === 'throws after done'
      assert.deepEqual(heard, handled ? ['cleanup failed'] : [])
      assert.equal(defects.filter((message) => message.includes('cleanup failed')).length, handled ? 0 : 1)
    })
  }

  test(name + ' a directly called work has its own caller to hear a cleanup failure', async (t) => {
    const { sys, defects } = start(t, { frame: () => {} })
    const inner = state()({
      run: {
        work: (_, ctx) => {
          ctx.defer(() => {
            throw Error('inner cleanup')
          })
          return 42
        },
      },
    })
    const h = sys.at('s')
    let caught
    sys.subscribe(() => {
      if (sys.read(h)?.data.n === 1) void sys.stop(h)
    })
    sys.start(
      's',
      state()({
        data: { n: 0 },
        run: {
          work: (_, ctx) => {
            ctx.progress(1)
            try {
              return inner.run.work(_, ctx)
            } catch (error) {
              caught = error.message
              return 42
            }
          },
          progress: (n) => ({ data: { n } }),
          done: () => {
            throw Error('done should not run')
          },
        },
      }),
    )
    await sys.settled()
    assert.deepEqual([caught, defects], ['inner cleanup', []])
  })
}
