// A process may load an older installation before this one. The earlier
// change class expects its draft resolution tables to have a different shape.
import assert from 'node:assert/strict'
import { test } from 'node:test'

test('an older installation cannot take over a direct edit', async (t) => {
  const installed = [3, 4, 5].flatMap((version) => [
    Symbol.for('@apackdev/state/drafts/v' + version),
    Symbol.for('@apackdev/state/inspected-change/v' + version),
    Symbol.for('@apackdev/state/step-handlers/v' + (version - 2)),
  ])
  const previous = installed.map((key) => globalThis[key])
  t.after(() => {
    for (const [i, key] of installed.entries()) {
      if (previous[i]) globalThis[key] = previous[i]
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  const legacy = () => {
    throw Error('used an incompatible draft implementation')
  }
  for (const key of installed) globalThis[key] = { get: legacy, set: legacy, known: legacy }
  const { state, system } = await import('../../package/index.ts')
  const { manualClock } = await import('../../package/testing.ts')
  const defects = []
  const sys = system({ clock: manualClock(), onDefect: (defect) => defects.push(defect.message) })
  t.after(() => sys.close())
  const data = { n: 0, row: { n: 1 }, alias: null }
  const base = state()({
    data,
    on: {
      INC: () => ({
        data(d) {
          d.n++
        },
      }),
      LINK: () => ({
        data(d) {
          d.row.n++
          d.alias = d.row
        },
      }),
    },
  })
  const h = sys.start('s', state()({ data, on: { INC: (e, s) => base.on.INC(e, s), LINK: base.on.LINK } }))
  await sys.send(h, { type: 'INC' })
  await sys.send(h, { type: 'LINK' })
  assert.deepEqual(defects, [])
  const { n, row, alias } = sys.read(h).data
  assert.equal(n, 1)
  assert.equal(row.n, 2)
  assert.equal(alias, row)
})
