// Inputs can arrive while a previous one is still being observed, or from the
// very progress batch that the host flushes when the work has already landed.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

const store = {
  watermark: false,
  step: (run) => (run((unit) => unit()), { kind: 'committed', commit: 0 }),
  committed: () => 0,
  durable: () => 0,
  watch: () => () => {},
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const timing of ['sync', 'async'])
    for (const cause of ['stop', 'gone'])
      test(name + ': ' + timing + ' work cancelled by final progress, ' + cause, async (t) => {
        const seen = []
        const sys = runtime(kernel)({ clock: manualClock(), frame: () => {} })
        t.after(() => sys.close())
        const report = (ctx) => {
          ctx.progress(1)
          ctx.signal.addEventListener('abort', () => seen.push('abort'))
          return 42
        }
        const h = sys.start(
          's',
          state()({
            answers: {
              GO: {
                work:
                  timing === 'sync'
                    ? (_, ctx) => report(ctx)
                    : async (_, ctx) => {
                        await Promise.resolve()
                        return report(ctx)
                      },
                done: (o) => {
                  seen.push('done')
                  return o.value
                },
              },
            },
          }),
        )
        const req = sys.ask(h, 'GO', {}, () => {
          seen.push('progress')
          if (cause === 'stop') sys.stop(h)
          else req.gone()
        })
        const result = await req
        await sys.settled()
        assert.equal(result.failure?.kind, cause === 'stop' ? 'abandoned' : 'gone')
        assert.deepEqual(seen, cause === 'stop' ? ['progress', 'abort'] : ['progress', 'abort', 'done'])
      })

  for (const first of ['ask', 'gone'])
    test(name + ': raw input admission order, ' + first + ' first', async (t) => {
      const h = host({ kernel, store, clock: manualClock() })
      t.after(() => h.close('done'))
      h.start('s', define({ answers: { WAIT: { work: () => 42, done: (o) => o.value }, NOW: () => 42 } }))
      const ask = { kind: 'ask', to: 's', from: 'u', name: 'WAIT' },
        gone = { kind: 'asker-gone', from: 'u' }
      const now = () => h.ask('s', 'NOW', {}, { from: 'u' })
      let later
      h.input(
        new Proxy(first === 'ask' ? ask : gone, {
          getOwnPropertyDescriptor(target, key) {
            if (first === 'ask' && key === 'name') h.input(gone)
            if (first === 'gone' && key === 'from') later = now()
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        }),
      )
      await h.settled()
      assert.deepEqual(await (later ?? now()).outcome, { ok: true, value: 42 })
      assert.deepEqual(h.faults, [])
    })

  for (const via of ['raw', 'ask'])
    test(name + ': the outer raw ask owns its name before a nested ' + via, async (t) => {
      const values = [],
        defects = []
      const h = host({ kernel, store, clock: manualClock(), outside: { defect: (d) => defects.push(d.message) } })
      t.after(() => h.close('done'))
      h.start(
        's',
        define({
          answers: {
            NOW: (value) => {
              values.push(value)
              return value
            },
          },
        }),
      )
      const first = { kind: 'ask', to: 's', from: 'u', name: 'NOW', args: 1 }
      let nested
      h.input(
        new Proxy(first, {
          getOwnPropertyDescriptor(target, key) {
            if (key === 'from') {
              if (via === 'raw') h.input({ ...first, args: 2 })
              else nested = h.ask('s', 'NOW', 2, { from: 'u' })
            }
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        }),
      )
      await h.settled()
      assert.deepEqual(values, [1])
      if (nested) assert.equal((await nested.outcome).failure.kind, 'unavailable')
      else assert.match(defects[0], /u has an ask/)
      assert.deepEqual(await h.ask('s', 'NOW', 3, { from: 'u' }).outcome, { ok: true, value: 3 })
    })

  test(name + ': a work ask created during raw capture takes the next free name', async (t) => {
    const pending = Promise.withResolvers()
    const values = []
    let work, ask, nested
    const h = host({
      kernel,
      store,
      clock: manualClock(),
      watch: {
        leaves: (o) => {
          if (o.kind === 'launch') work = o.work
        },
      },
    })
    t.after(() => h.close('done'))
    h.start(
      's',
      define({
        answers: {
          WAIT: {
            work: (_, ctx) => {
              ask = ctx.ask
              return pending.promise
            },
            done: (o) => o.value,
          },
          NOW: (value) => {
            values.push(value)
            return value
          },
        },
      }),
    )
    const first = h.ask('s', 'WAIT')
    const raw = { kind: 'ask', to: 's', from: `work ${work} ask 1`, name: 'NOW', args: 1 }
    h.input(
      new Proxy(raw, {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'from') nested = ask('s', 'NOW', 2)
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      }),
    )
    assert.deepEqual(values, [1, 2])
    assert.deepEqual(await nested, { ok: true, value: 2 })
    pending.resolve(3)
    assert.deepEqual(await first.outcome, { ok: true, value: 3 })
    await h.settled()
    assert.deepEqual(h.faults, [])
  })

  for (const when of ['before stop', 'during stop', 'before close', 'after close'])
    for (const kind of [
      'missing',
      'null',
      'empty',
      'no value',
      'accessor',
      'inherited accessor',
      'void',
      'inherited void',
      'unknown status',
    ]) {
      test(name + ': acquire with ' + kind + ' lands ' + when, async () => {
        const defects = [],
          calls = [],
          releases = []
        let reads = 0,
          land,
          id
        const get = () => ++reads
        const resource = new Map()
        const valid = kind.endsWith('void')
        const result = {
          missing: undefined,
          null: null,
          empty: {},
          'no value': { ok: true },
          accessor: Object.defineProperty({ ok: true }, 'value', { get }),
          'inherited accessor': Object.create(Object.defineProperty({ ok: true }, 'value', { get })),
          'unknown status': Object.create(Object.defineProperty({ value: resource }, 'ok', { get })),
        }[kind]
        const h = host({
          kernel,
          store,
          clock: manualClock(),
          outside: { defect: (d) => defects.push(d.message) },
          calls: (what, hold, job, landed) => {
            calls.push(what)
            const value = job()
            if (what === 'acquire') {
              id = hold
              land = () => {
                const packet = !valid
                  ? result
                  : kind === 'void'
                    ? { ok: true, value }
                    : Object.create({ ok: true, value })
                landed(packet)
                landed(packet)
              }
            } else landed({ ok: true, value })
          },
        })
        h.start(
          's',
          define({
            holds: {
              file: {
                acquire: () => (kind.endsWith('void') ? undefined : resource),
                release: (item) => {
                  releases.push(item)
                },
              },
            },
          }),
        )
        if (when.startsWith('before')) land()
        const stopped = when.endsWith('stop') ? h.stop() : h.close('done')
        if (!when.startsWith('before')) land()
        await stopped
        await h.settled()
        assert.equal(reads, 0)
        // Close takes ownership directly. Before close a bad receipt retires
        // the adapter's real result without manufacturing a handle or losing it.
        const direct = when === 'after close' || (when === 'before close' && valid)
        assert.deepEqual(calls, direct ? ['acquire'] : ['acquire', 'release'])
        assert.equal(releases.length, 1)
        assert.equal(releases[0], valid ? undefined : resource)
        assert.equal(defects.length, valid || when === 'after close' ? 0 : 1)
        if (defects.length) assert.ok(defects[0].includes('hold ' + id))
        assert.deepEqual(h.faults, [])
      })
    }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': a stale gone cannot cancel a newer ask with the same name', async (t) => {
    const h = host({ kernel, store, clock: manualClock() })
    t.after(() => h.close('done'))
    h.start('s', define({ answers: { NOW: () => 1, WAIT: { work: () => 2, done: (o) => o.value } } }))
    const previous = h.ask('s', 'NOW', {}, { from: 'u' })
    assert.deepEqual(await previous.outcome, { ok: true, value: 1 })
    const current = h.ask('s', 'WAIT', {}, { from: 'u' })
    previous.gone()
    assert.deepEqual(await current.outcome, { ok: true, value: 2 })
    await h.settled()
    assert.deepEqual(h.faults, [])
  })

  test(name + ': close during final progress aborts the landed work exactly once', async () => {
    const h = host({ kernel, store, clock: manualClock(), frame: () => {} })
    const seen = []
    h.start(
      's',
      define({
        answers: {
          SAVE: {
            work: (_, ctx) => {
              ctx.signal.addEventListener('abort', () => seen.push('abort'))
              ctx.progress(1)
              return 42
            },
            done: (o) => {
              seen.push('done')
              return o.value
            },
          },
        },
      }),
    )
    const request = h.ask(
      's',
      'SAVE',
      {},
      {
        progress: () => {
          seen.push('progress')
          h.close('done')
        },
      },
    )
    assert.equal((await request.outcome).failure?.kind, 'unconfirmed')
    await h.settled()
    assert.deepEqual(seen, ['progress', 'abort'])
    assert.equal(h.closed(), true)
    assert.deepEqual(h.faults, [])
  })
}

// Final progress can fail before a committed step ever reaches the gate.
for (const [name, kernel] of Object.entries({ core, reference }))
  for (const failure of ['aborted', 'throw', 'lost']) {
    test(name + ': closing on a failed final progress step aborts landed work, ' + failure, async () => {
      const seen = []
      let reporting = false
      const h = host({
        kernel,
        clock: manualClock(),
        frame: () => {},
        store: {
          ...store,
          step(run) {
            if (!reporting) return store.step(run)
            if (failure === 'throw') throw Error('store error')
            return { kind: failure, durable: 0, why: 'store error' }
          },
        },
      })
      h.start(
        's',
        define({
          run: {
            work: (_, ctx) => {
              ctx.signal.addEventListener('abort', () => seen.push('abort'))
              reporting = true
              ctx.progress(1)
              return 42
            },
            progress: () => void seen.push('progress'),
            done: () => void seen.push('done'),
          },
        }),
      )
      await h.settled()
      assert.equal(h.closed(), true)
      assert.deepEqual(seen, ['abort'])
    })
  }
