import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isProxy } from 'node:util/types'
import { answered, prepared, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, create] of [
  ['core', system],
  ['reference', runtime(reference)],
]) {
  const check = (title, run) =>
    test(`${name}: ${title}`, (t) => {
      const defects = []
      const sys = create({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      return run(sys, defects)
    })

  check('a composed scalar patch contains only final changes, in field order', async (sys, defects) => {
    const data = { count: 0, constructor: '', 2: 1, other: NaN, kept: [{}] }
    const base = state()({
      data,
      on: {
        WRITE: ({ writes }) => ({
          data(d) {
            for (const [key, value] of writes) d[key] = value
          },
        }),
      },
    })
    const patches = []
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          WRITE(e, s) {
            const next = base.on.WRITE(e, s)
            patches.push(next.data)
            return next
          },
        },
      }),
    )
    const before = sys.read(h).data.kept
    const write = (...writes) => sys.send(h, { type: 'WRITE', writes })
    await write(['count', -0])
    await write(['constructor', 'a'], ['constructor', 'b'])
    await write(['other', 1], ['other', NaN])
    await write(['constructor', 'c'], ['count', 3], ['2', 5])
    assert.deepEqual(defects, [])
    assert.deepEqual(patches, [{ count: -0 }, { constructor: 'b' }, {}, { 2: 5, count: 3, constructor: 'c' }])
    assert.deepEqual(Reflect.ownKeys(patches[3]), ['2', 'count', 'constructor'])
    assert.deepEqual(sys.read(h).data, { ...data, 2: 5, count: 3, constructor: 'c' })
    assert.equal(sys.read(h).data.kept, before)
  })

  check(
    'a reused draft leaves the raised patch, a discarded edit and the original independent',
    async (sys, defects) => {
      const data = { n: 0, seen: null }
      let runs = 0
      const original = {
        data(d) {
          runs++
          d.n++
        },
      }
      const base = state()({ data, on: { INC: () => original } })
      const h = sys.start(
        's',
        state()({
          data,
          on: {
            INC(e, s) {
              const copy = base.on.INC(e, s)
              copy.data.n = 2
              s.raise({ type: 'SEE', patch: copy.data })
              copy.data.n = 3
              return original
            },
          },
          internal: { SEE: (e) => ({ data: { seen: e.patch.n } }) },
        }),
      )
      await sys.send(h, { type: 'INC' })
      assert.deepEqual(defects, [])
      assert.equal(runs, 1)
      assert.deepEqual(sys.read(h).data, { n: 1, seen: 2 })
    },
  )

  check('a small editable row preserves own special keys and aliases through the final edit', async (sys, defects) => {
    const data = { row: null, alias: null }
    const source = { ['__proto__']: 1, 2: 2 }
    const base = state()({
      data,
      on: {
        SET: () => ({
          data(d) {
            d.row = source
            d.alias = source
          },
        }),
      },
    })
    let copy
    const h = sys.start(
      's',
      state()({
        data,
        on: {
          SET(e, s) {
            const change = base.on.SET(e, s)
            copy = change.data.row
            copy['__proto__']++
            return change
          },
        },
      }),
    )
    await sys.send(h, { type: 'SET' })
    assert.deepEqual(defects, [])
    assert.equal(Object.getPrototypeOf(copy), Object.prototype)
    assert.deepEqual(Reflect.ownKeys(copy), ['2', '__proto__'])
    assert.deepEqual(structuredClone(copy), { ['__proto__']: 2, 2: 2 })
    assert.equal(source['__proto__'], 1)
    const { row, alias } = sys.read(h).data
    assert.equal(row, alias)
    assert.deepEqual(row, copy)
  })

  check('a scalar write cannot mask a field removed in the same draft', async (sys, defects) => {
    const data = { n: 0, other: 1 }
    const base = state()({
      data,
      on: {
        INC: () => ({
          data(d) {
            delete d.other
            d.n++
          },
        }),
      },
    })
    const h = sys.start('s', state()({ data, on: { INC: (e, s) => base.on.INC(e, s) } }))
    await sys.send(h, { type: 'INC' })
    assert.equal(defects.length, 1)
    assert.match(defects[0], /draft removed other/)
    assert.deepEqual(sys.read(h).data, data)
  })

  for (const phase of ['answer', 'prepare', 'done']) {
    check(`a scalar edit in ${phase} still resolves the draft root inside its payload`, async (sys, defects) => {
      const data = { n: 0, kept: [{}] }
      const make = phase === 'prepare' ? prepared : answered
      const build = () => {
        const payload = { nested: {} }
        return make(payload, {
          data(d) {
            d.n++
            payload.nested.row = d
          },
        })
      }
      const define = (fn) =>
        state()({ data, answers: (a) => ({ GET: phase === 'answer' ? fn : a({ [phase]: fn, work: (x) => x }) }) })
      const base = define(build)
      let original
      const h = sys.start(
        's',
        define((value, s) => {
          const get = phase === 'answer' ? base.answers.GET : base.answers.GET[phase]
          const result = get(value, s)
          const row = (phase === 'prepare' ? result.input : result.answer).nested.row
          original = [isProxy(row), row.n]
          row.n = 2
          result.next.data.n = 3
          return result
        }),
      )
      const before = sys.read(h).data.kept
      const reply = await sys.ask(h, 'GET')
      assert.deepEqual(defects, [])
      assert.deepEqual(original, [false, 1])
      assert.deepEqual(reply, { ok: true, value: { nested: { row: { n: 2, kept: before } } } })
      assert.equal(reply.value.nested.row.kept, before)
      assert.equal(sys.read(h).data.n, 3)
    })
  }

  check('replacing a scalar with a getter in a composed preparation refuses before work', async (sys, defects) => {
    const data = { n: 0 }
    let runs = 0,
      reads = 0
    const base = state()({
      data,
      answers: (a) => ({ GET: a({ prepare: () => prepared(1, { data: (d) => void d.n++ }), work: (x) => x }) }),
    })
    const h = sys.start(
      's',
      state()({
        data,
        answers: (a) => ({
          GET: a({
            prepare(x, s) {
              const copy = base.answers.GET.prepare(x, s)
              Object.defineProperty(copy.next.data, 'n', { get: () => ++reads })
              return copy
            },
            work: () => ++runs,
          }),
        }),
      }),
    )
    const reply = await sys.ask(h, 'GET')
    assert.equal(reply.failure?.kind, 'failed')
    assert.deepEqual([sys.read(h).data.n, runs, reads, defects.length], [0, 0, 0, 1])
    assert.match(defects[0], /getter/)
  })
}
