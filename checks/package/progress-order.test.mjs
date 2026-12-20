// Work can land while its progress is still waiting for a frame or a durable commit.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp, effectScope, watchSyncEffect } from 'vue'
import { core } from '../../core/index.ts'
import { state, windowFrame } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

function delayedStore() {
  let commit = 0,
    durable = 0,
    told
  return {
    watermark: true,
    committed: () => commit,
    durable: () => durable,
    watch: (listener) => {
      told = listener
      return () => {
        told = undefined
      }
    },
    step: (run) => {
      run((unit) => unit())
      return { kind: 'committed', commit: ++commit }
    },
    sync: (through) => queueMicrotask(() => told?.durable((durable = through))),
  }
}

const frames = {
  unbatched: undefined,
  landing: () => {},
  // Run the window callback before landing, with no wall-clock race.
  scheduled: windowFrame({ hidden: () => false, frame: queueMicrotask, later: queueMicrotask, onHidden: () => {} }),
}

async function exercise(t, kernel, frame, store, timing, listener, action) {
  const events = []
  const sys = runtime(kernel)({
    clock: manualClock(),
    frame,
    store: store === 'watermark' ? delayedStore() : undefined,
    onDefect: (d) => events.push(d.message),
    log: (step) => {
      if (listener === 'log' && step.began === 'progress') cancel()
    },
  })
  t.after(() => sys.close())
  const h = sys.at('job')
  let requested = false
  function cancel() {
    if (requested) return
    requested = true
    events.push('progress')
    if (action === 'stop') void sys.stop(h)
    else void sys.send(h, { type: action })
  }
  if (listener === 'subscriber') {
    t.after(
      sys.subscribe(() => {
        if (sys.read(h)?.data.n === 1) cancel()
      }),
    )
  } else if (listener === 'watcher') {
    const app = createApp({})
    const scope = effectScope()
    t.after(() => scope.stop())
    const { provide, useState } = vueBinding()
    provide(app, sys)
    scope.run(() =>
      app.runWithContext(() => {
        const bound = useState(() => h)
        watchSyncEffect(() => {
          if (bound.state.value?.data.n === 1) cancel()
        })
      }),
    )
  }
  const report = (ctx) => {
    ctx.signal.addEventListener('abort', () => events.push('abort'))
    ctx.progress(1)
    return 42
  }
  const work =
    timing === 'sync'
      ? (_, ctx) => report(ctx)
      : async (_, ctx) => {
          await Promise.resolve()
          return report(ctx)
        }
  if (listener === 'ask') {
    sys.start(
      'job',
      state()({
        answers: {
          GO: {
            work,
            done: (o) => {
              events.push('done')
              return o.value
            },
          },
        },
      }),
    )
    const reply = await sys.ask(h, 'GO', {}, cancel)
    assert.equal(reply.failure?.kind, 'abandoned')
  } else {
    sys.start(
      'job',
      state()({
        data: { n: 0 },
        initial: 'active',
        states: {
          active: {
            on: { CANCEL: () => ({ at: 'cancelled' }) },
            run: {
              work,
              // Even a progress step with only a log can trigger cancellation.
              progress: (n) => (listener === 'log' ? undefined : { data: { n } }),
              done: () => {
                events.push('done')
                return { data: { n: 2 } }
              },
            },
          },
          cancelled: {},
        },
      }),
    )
  }
  await sys.settled()
  assert.deepEqual(events, ['progress', 'abort'])
  const last = sys.read(h)
  if (action === 'stop') assert.equal(last, undefined)
  else assert.deepEqual([last.at, last.data.n], ['cancelled', 1])
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const [batch, frame] of Object.entries(frames))
    for (const store of ['volatile', 'watermark'])
      for (const timing of ['sync', 'async'])
        for (const listener of ['subscriber', 'watcher', 'ask', 'log'])
          for (const action of listener === 'subscriber' || listener === 'watcher' ? ['CANCEL', 'stop'] : ['stop'])
            test([name, batch, store, timing, listener, action].join(' / '), (t) =>
              exercise(t, kernel, frame, store, timing, listener, action),
            )
