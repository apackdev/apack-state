import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (title, run) =>
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
    })

  for (const retained of [false, true])
    check('an inherited change reads the prototype once per handover, retained=' + retained, async (sys, defects) => {
      const data = { n: 0, alias: null }
      let reads = 0,
        prototypes = 0
      const proto = new Proxy(
        { data: { n: 1 } },
        {
          getPrototypeOf(target) {
            prototypes++
            return Reflect.getPrototypeOf(target)
          },
          getOwnPropertyDescriptor(target, key) {
            const field = Reflect.getOwnPropertyDescriptor(target, key)
            return key === 'data' && ++reads > 1 ? { ...field, value: { n: 42 } } : field
          },
        },
      )
      const inner = state()({
        data,
        on: {
          GO: () =>
            retained
              ? Object.create(proto)
              : {
                  data(d) {
                    d.alias = proto
                  },
                },
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            GO(e, s) {
              const copy = inner.on.GO(e, s)
              return retained ? copy : Object.create(proto)
            },
          },
        }),
      )
      await sys.send(h, { type: 'GO' })
      assert.deepEqual([sys.read(h).data.n, reads, prototypes, defects], retained ? [1, 1, 1, []] : [42, 2, 2, []])
    })

  check('a direct edit reads the child before inspecting its next sibling', async (sys, defects) => {
    const data = { alias: null }
    const seen = []
    const row = { n: 1 }
    const child = new Proxy(row, {
      getOwnPropertyDescriptor(target, key) {
        seen.push('child.' + String(key))
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    const box = new Proxy(
      { child, other: 0 },
      {
        getOwnPropertyDescriptor(target, key) {
          seen.push(key)
          if (key === 'other') row.n = 42
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const inner = state()({
      data,
      on: {
        GO: () => ({
          data(d) {
            d.alias = box
          },
        }),
      },
    })
    const h = sys.start('s', state()({ data, on: { GO: (e, s) => inner.on.GO(e, s) } }))
    await sys.send(h, { type: 'GO' })
    assert.deepEqual([sys.read(h).data.alias?.child.n, seen, defects], [1, ['child', 'child.n', 'other'], []])
  })
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const mode of ['accessor', 'length', 'trap', 'cycle'])
    for (const repair of [false, true])
      test(name + ' direct call leaves ' + mode + ' for final capture, repair=' + repair, async (t) => {
        let calls = 0,
          returned = false
        const defects = []
        const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
        t.after(() => sys.close())
        const item =
          mode === 'accessor'
            ? {
                get value() {
                  calls++
                  return 99
                },
              }
            : mode === 'length'
              ? new Proxy([1], {
                  getOwnPropertyDescriptor(o, k) {
                    const d = Reflect.getOwnPropertyDescriptor(o, k)
                    if (k === 'length') {
                      calls++
                      d.value = 0
                    }
                    return d
                  },
                })
              : mode === 'trap'
                ? new Proxy(
                    {},
                    {
                      ownKeys() {
                        calls++
                        throw Error('unreadable')
                      },
                    },
                  )
                : {}
        if (mode === 'cycle') item.loop = item
        const data = { item: null }
        const base = state()({
          data,
          on: {
            GO: () => ({
              data(d) {
                d.item = item
              },
            }),
          },
        })
        const h = sys.start(
          's',
          state()({
            data,
            on: {
              GO(e, s) {
                const result = base.on.GO(e, s)
                returned = true
                if (repair) result.data.item = { value: 1 }
                return result
              },
            },
          }),
        )
        await sys.send(h, { type: 'GO' })
        assert.equal(returned, true)
        assert.equal(calls, Number(mode === 'length' || mode === 'trap'))
        assert.deepEqual(sys.read(h).data.item, repair ? { value: 1 } : null)
        assert.equal(defects.length, Number(!repair))
      })
