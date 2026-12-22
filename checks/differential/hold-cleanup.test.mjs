import { test } from 'node:test'
import assert from 'node:assert/strict'
import { state, system } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
import { reference } from '../../reference/index.ts'

const clock = { now: () => 0, after: () => () => {} }

for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) })) {
  for (const mode of [
    'release',
    'retiring',
    'exit',
    'update-signal',
    'acquire-signal',
    'acquire-retiring',
    'update-invalid',
    'acquire-invalid',
  ]) {
    for (const independent of [true, false])
      test(name + ' ' + mode + ' ' + (independent ? 'independent change' : 'true circle'), async (t) => {
        const calls = [],
          defects = []
        const sys = start({ clock, onDefect: ({ message }) => defects.push(message) })
        t.after(() => sys.close())
        let emit
        const ready = Promise.withResolvers()
        const signalTest = mode.includes('-')
        const phase = (v, scope) => {
          if (v !== 1) return
          return new Promise((resolve) => {
            scope[mode.endsWith('retiring') ? 'retiring' : 'signal'].addEventListener('abort', () => {
              emit()
              resolve()
            })
            ready.resolve()
          })
        }
        const second = () => (signalTest ? undefined : { at: 'idle' })
        const nextB = (_, s) => ({ data: { b: s.data.b + 1 } })
        const sender = (_, v, { report }) => {
          calls.push(v)
          if (v === 1) report({ type: 'DRIVE' })
        }
        const run = state()({
          initial: independent || signalTest ? 'idle' : 'active',
          data: { a: 0, b: 0 },
          on: { CHANGE: signalTest ? nextB : second, SET: () => ({ data: { a: 1 } }) },
          internal: {
            DRIVE: signalTest ? nextB : () => ({ at: independent ? 'active' : 'idle' }),
            EDIT: (_, s) => ({ data: { a: s.data.a + 1 } }),
          },
          holds: (h) => ({
            sender: h({ from: ['a'], args: (d) => d.a, acquire() {}, update: sender, release() {} }),
            listener: h({
              acquire(_, { report }) {
                emit = () => report({ type: 'EDIT' })
              },
              release() {},
            }),
            ...(signalTest && {
              pending: h({
                from: ['b'],
                args: (d) => {
                  if (mode.endsWith('-invalid') && d.b === 2) throw new Error('invalid selection')
                  return d.b
                },
                release() {},
                ...(mode.startsWith('update')
                  ? { acquire() {}, update: (_, v, scope) => phase(v, scope) }
                  : { acquire: phase }),
              }),
            }),
          }),
          states: {
            idle: {},
            active: {
              ...(mode === 'exit' && { exit: ({ raise }) => raise({ type: 'EDIT' }) }),
              holds: (h) => ({
                child: h({
                  acquire(_, { retiring }) {
                    if (mode === 'retiring') retiring.addEventListener('abort', emit)
                  },
                  release() {
                    if (mode === 'release') emit()
                  },
                }),
              }),
            },
          },
        })
        const h = sys.start('s', run)
        await sys.settled()
        if (signalTest) {
          await sys.send(h, { type: independent ? 'SET' : 'CHANGE' })
          await ready.promise
          await sys.send(h, { type: independent ? 'CHANGE' : 'SET' })
        } else {
          await sys.send(h, { type: 'SET' })
          if (independent) {
            await sys.settled()
            await sys.send(h, { type: 'CHANGE' })
          }
        }
        await sys.settled()
        if (mode.endsWith('-invalid')) {
          assert.match(defects.shift(), /invalid selection/)
        }
        const actual = {
          a: sys.read(h).data.a,
          updates: calls,
          defects: defects.map((m) => (/circle/.test(m) ? 'circle' : m)),
        }
        await sys.stop(h)
        assert.deepEqual(actual, { a: 2, updates: independent ? [1, 2] : [1], defects: independent ? [] : ['circle'] })
      })
  }
}
