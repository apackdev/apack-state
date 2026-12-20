import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { answered, defineNet, prepared, state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { runtime } from '../../runtime/index.ts'

const data = { n: 0 }
const build = defineNet({
  resolve(name) {
    if (name === 'first' || name === 'second') throw Error('unknown ' + name)
    return name
  },
}).state()
const inner = build({
  data,
  on: {
    TELL: ({ name }, s) => s.tell(name, { type: 'GO' }),
    EDIT: ({ name }, s) => ({
      data(d) {
        d.n++
        try {
          s.tell(name, { type: 'GO' })
        } catch {}
      },
    }),
  },
  answers: { FORWARD: ({ name }, s) => s.forward(name) },
})

test('standalone calls sharing a scope have separate lookup failures', () => {
  const outer = state()({
    data,
    on: {
      RUN(e, s) {
        try {
          inner.on.TELL({ type: 'TELL', name: e.name }, s)
        } catch {}
        return { data: { n: 1 } }
      },
    },
  })
  const scope = { data, tell() {} }
  assert.throws(() => outer.on.RUN({ type: 'RUN', name: 'first' }, scope), /unknown first/)
  assert.deepEqual(outer.on.RUN({ type: 'RUN', name: 'known' }, scope).data, { n: 1 })
})

for (const [name, kernel] of Object.entries({ core, reference })) {
  const setup = (t) => {
    const defects = []
    const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    return { sys, defects }
  }

  for (const phase of ['event', 'answer', 'prepare', 'done']) {
    for (const shape of phase === 'prepare' ? ['change', 'draft', 'untagged'] : ['change', 'draft']) {
      test(name + ' / a caught lookup in a composed handler rolls back ' + phase + ' ' + shape, async (t) => {
        const { sys, defects } = setup(t)
        let started = 0
        const work = () => ++started
        const handle = (_, s) => {
          try {
            if (phase === 'answer') inner.answers.FORWARD({ name: 'first' }, s)
            else inner.on.TELL({ type: 'TELL', name: 'first' }, s)
          } catch {}
          if (shape === 'untagged') return 7
          const change =
            shape === 'draft'
              ? {
                  data(d) {
                    d.n++
                  },
                }
              : { data: { n: 1 } }
          if (phase === 'event') return change
          return phase === 'prepare' ? prepared(7, change) : answered(7, change)
        }
        const handlers =
          phase === 'event'
            ? { on: { RUN: handle } }
            : { answers: { SAVE: phase === 'answer' ? handle : { [phase]: handle, work } } }
        const h = sys.start('doc', state()({ data, ...handlers }))
        if (phase === 'event') await sys.send(h, { type: 'RUN' })
        else assert.equal((await sys.ask(h, 'SAVE')).failure?.kind, 'failed')
        assert.deepEqual([sys.read(h).data.n, started, defects.length], [0, phase === 'done' ? 1 : 0, 1])
        assert.match(defects[0], /unknown first/)
      })
    }
  }

  for (const phase of ['event', 'answer']) {
    test(name + ' / first lookup failure survives another direct call in ' + phase, async (t) => {
      const { sys, defects } = setup(t)
      const handle = (_, s) => {
        try {
          inner.on.EDIT({ type: 'EDIT', name: 'first' }, s)
        } catch {}
        inner.on.TELL({ type: 'TELL', name: 'second' }, s)
      }
      const h = sys.start('doc', state()({ data, on: { RUN: handle }, answers: { SAVE: handle } }))
      if (phase === 'event') await sys.send(h, { type: 'RUN' })
      else assert.equal((await sys.ask(h, 'SAVE')).failure?.kind, 'failed')
      assert.equal(defects.length, 1)
      assert.match(defects[0], /unknown first/)
    })
  }

  test(name + ' / nested and later handlers are isolated from a caught lookup', async (t) => {
    const a = setup(t)
    const b = setup(t)
    const bump = (_, s) => ({ data: { n: s.data.n + 1 } })
    const h = b.sys.start('other', state()({ data, on: { BUMP: bump } }))
    let nested
    const doc = a.sys.start(
      'doc',
      state()({
        data,
        on: {
          RUN(_, s) {
            try {
              inner.on.EDIT({ type: 'EDIT', name: 'first' }, s)
            } catch {}
            nested = b.sys.send(h, { type: 'BUMP' })
            return { data: { n: 10 } }
          },
          BUMP: bump,
        },
      }),
    )
    await a.sys.send(doc, { type: 'RUN' })
    await nested
    await a.sys.send(doc, { type: 'BUMP' })
    assert.deepEqual([a.sys.read(doc).data.n, b.sys.read(h).data.n, a.defects.length, b.defects], [1, 1, 1, []])
    assert.match(a.defects[0], /unknown first/)
  })
}
