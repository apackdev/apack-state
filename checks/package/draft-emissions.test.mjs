import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  function check(title, run) {
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
    })
  }

  for (const via of ['raise', 'report']) {
    check(via + ' sees the current open draft and the edited row of a completed draft', async (sys, defects) => {
      let saved
      const data = { row: { n: 0 }, live: { n: 0 }, source: null }
      const source = { n: 0 }
      const base = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.row.n++
              saved = d.row
              d.source = source
            },
          }),
        },
      })
      const seen = []
      const record = ({ alias, row, live, source }) => {
        seen.push([alias.n, row.n, alias === row, live.n, source.n])
      }
      const child = state()({
        data,
        on: {
          GO(e, s) {
            const { row } = base.on.GO(e, s).data
            return {
              data(d) {
                d.row = row
                const event = { type: 'SEE', alias: saved, row, live: d.live, source }
                for (const n of [2, 3, 4]) {
                  row.n = n
                  d.live.n = n
                  source.n = n
                  if (n < 4) s[via](event)
                }
              },
            }
          },
        },
        internal: { SEE: record },
      })
      const parent = sys.start('doc', state()({ starts: { child: { state: child } }, internal: { SEE: record } }))
      const h = sys.child(parent, 'child')
      await sys.send(h, { type: 'GO' })
      assert.deepEqual(defects, [])
      assert.deepEqual(sys.read(h).data, { row: { n: 4 }, live: { n: 4 }, source: null })
      assert.deepEqual(seen, [
        [2, 2, true, 2, 2],
        [3, 3, true, 3, 3],
      ])
    })
  }

  check('a saved draft reference as the whole call input resolves before work runs', async (sys, defects) => {
    let saved
    const data = { row: { n: 0 } }
    const base = state()({
      data,
      on: {
        GO: () => ({
          data(d) {
            d.row.n++
            saved = d.row
          },
        }),
      },
    })
    const seen = []
    const h = sys.start(
      'doc',
      state()({
        data,
        on: {
          GO(e, s) {
            const result = base.on.GO(e, s)
            result.data.row.n = 2
            s.call('look', saved)
            result.data.row.n = 3
            return result
          },
        },
        calls: ({ single }) => ({ look: single({ work: (row) => void seen.push(row.n) }) }),
      }),
    )
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(defects, [])
    assert.equal(sys.read(h).data.row.n, 3)
    assert.deepEqual(seen, [2])
  })

  for (const assigned of [true, false]) {
    check('a retained root and the public patch share their edited row, assigned=' + assigned, async (sys, defects) => {
      const data = { row: { n: 0 }, kept: { n: 7 } }
      const source = { n: 1 }
      let root
      const original = {
        data(d) {
          if (assigned) d.row = source
          else d.row.n++
          root = d
        },
      }
      const base = state()({ data, on: { GO: () => original } })
      const seen = []
      function record({ saved, row }) {
        seen.push([saved.row.n, row.n, saved.row === row, saved.kept.n])
      }
      const h = sys.start(
        'doc',
        state()({
          data,
          answers: {
            ASK(e, s) {
              const { row } = base.on.GO(e, s).data
              row.n = 2
              s.raise({ type: 'SEE', saved: root, row })
              row.n = 3
              return { saved: root, row }
            },
          },
          on: {
            GO(e, s) {
              base.on.GO(e, s).data.row.n = 4
              return original
            },
          },
          internal: { SEE: record },
        }),
      )
      const reply = await sys.ask(h, 'ASK')
      record(reply.value)
      await sys.send(h, { type: 'GO' })
      assert.deepEqual(defects, [])
      assert.equal(source.n, 1)
      assert.equal(sys.read(h).data.row.n, 1)
      assert.deepEqual(seen, [
        [2, 2, true, 7],
        [3, 3, true, 7],
      ])
    })
  }

  check('a retained detached branch still shares a descendant returned by the patch', async (sys, defects) => {
    const data = { branch: [{ row: { n: 0 } }], focus: null }
    let saved
    const base = state()({
      data,
      on: {
        GO: () => ({
          data(d) {
            saved = d.branch
            saved[0].row.n++
            d.focus = saved[0].row
            d.branch = []
          },
        }),
      },
    })
    const h = sys.start(
      'doc',
      state()({
        data,
        answers: {
          ASK(e, s) {
            const { focus } = base.on.GO(e, s).data
            focus.n = 2
            return { saved, focus }
          },
        },
      }),
    )
    const { value } = await sys.ask(h, 'ASK')
    assert.deepEqual(defects, [])
    assert.equal(value.saved[0].row.n, 2)
    assert.equal(value.saved[0].row, value.focus)
  })

  for (const via of ['answer', 'raise'])
    for (const detached of [true, false])
      for (const locked of [true, false])
        check(
          `a saved array keeps its invalid prototype for ${via}, detached=${detached}, locked=${locked}`,
          async (sys, defects) => {
            const data = { list: [{ n: 0 }], focus: null }
            let saved
            const base = state()({
              data,
              on: {
                TOUCH: () => ({
                  data(d) {
                    saved = d.list
                    saved[0].n++
                    d.focus = saved[0]
                    Object.setPrototypeOf(saved, null)
                    if (locked) Object.freeze(saved)
                    if (detached) d.list = []
                  },
                }),
              },
            })
            let delivered = false
            const h = sys.start(
              'doc',
              state()({
                data,
                answers: {
                  GO(e, s) {
                    const { focus } = base.on.TOUCH(e, s).data
                    focus.n = 4
                    if (via === 'answer') return { saved, focus }
                    s.raise({ type: 'SEE', saved, focus })
                    return 1
                  },
                },
                internal: { SEE: () => void (delivered = true) },
              }),
            )
            const reply = await sys.ask(h, 'GO')
            assert.equal(reply.failure?.kind, 'failed')
            assert.equal(delivered, false)
            assert.deepEqual(sys.read(h).data, data)
            assert.equal(defects.length, 1)
            assert.match(defects[0], /saved.*Array/)
          },
        )

  for (const via of ['raise', 'tell', 'call']) {
    check(
      via + ' closes the scope during inspection and restores it to the handler and draft',
      async (sys, defects) => {
        const seen = []
        let visits = 0
        const h = sys.start(
          'doc',
          state()({
            on: {
              GO(_, s) {
                const event = new Proxy(
                  { type: 'SEE' },
                  {
                    ownKeys(target) {
                      visits++
                      try {
                        s.raise({ type: 'HIT', from: 'trap' })
                      } catch {}
                      return Reflect.ownKeys(target)
                    },
                  },
                )
                const send = (from) => {
                  if (via === 'raise') s.raise(event)
                  if (via === 'tell') s.tell(s.ref, event)
                  if (via === 'call') s.call('look', event)
                  s.raise({ type: 'HIT', from })
                }
                send('handler')
                return { data: () => send('draft') }
              },
              SEE() {},
            },
            internal: { HIT: ({ from }) => void seen.push(from) },
            calls: ({ many }) => ({ look: many({ work() {} }) }),
          }),
        )
        await sys.send(h, { type: 'GO' })
        assert.deepEqual(defects, [])
        assert.equal(visits, 2)
        assert.deepEqual(seen, ['handler', 'draft'])
      },
    )
  }
}
