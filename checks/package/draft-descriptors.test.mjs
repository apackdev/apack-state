import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const [field, flags, locked] of [
    ['writable', { writable: true }, false],
    ['configurable', { configurable: true }, false],
    ['existing', {}, false],
    ['newLocked', {}, true],
    ['existingLocked', { writable: false, configurable: false }, true],
  ]) {
    test(`${name} / defining a saved draft reference on ${field}`, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      const data = { row: { n: 0 }, links: { existing: null, existingLocked: null } }
      let saved, same
      const base = state()({
        data,
        on: {
          EDIT: () => ({
            data(d) {
              saved = d.row
              d.row.n++
            },
          }),
        },
      })
      const h = sys.start(
        'doc',
        state()({
          data,
          on: {
            EDIT(e, s) {
              const { row } = base.on.EDIT(e, s).data
              row.n = 42
              return {
                data(d) {
                  d.row = row
                  Object.defineProperty(d.links, field, { value: saved, enumerable: true, ...flags })
                  const descriptor = Object.getOwnPropertyDescriptor(d.links, field)
                  // The proxy must expose the exact value supplied for a locked field.
                  same = descriptor.value === (locked ? saved : row) && d.links[field] === descriptor.value
                  if (locked) row.n++
                  else d.links[field].n++
                  Object.freeze(d.links)
                },
              }
            },
          },
        }),
      )
      await sys.send(h, { type: 'EDIT' })
      assert.deepEqual(defects, [])
      const { row, links } = sys.read(h).data
      assert.equal(row.n, 43)
      assert.equal(links[field], row)
      assert.equal(same, true)
    })
  }
}
