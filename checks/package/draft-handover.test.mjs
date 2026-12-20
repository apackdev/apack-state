import assert from 'node:assert/strict'
import { test } from 'node:test'

import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { state, answered, prepared } from '../../package/index.ts'
import { runtime } from '../../runtime/index.ts'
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

  for (const via of ['bare', 'second call', 'raise plus return', 'getter', 'edited copy']) {
    check('after a direct call / ' + via, async (sys, defects) => {
      const data = { row: null }
      const base = state()({
        data,
        on: {
          COPY: (e) => ({
            data(d) {
              d.row = e.row
            },
          }),
        },
      })
      let reads = 0,
        seen
      const h = sys.start(
        'doc',
        state()({
          data,
          internal: {
            SEE(e) {
              seen = e.row.n
            },
          },
          answers: {
            GO(_, s) {
              const row = { n: 1 }
              const first = base.on.COPY({ type: 'COPY', row }, s)
              if (via === 'edited copy') {
                first.data.row.n = 2
                return first.data.row
              }
              if (via === 'getter') {
                Object.defineProperty(row, 'n', {
                  get() {
                    reads++
                    return 2
                  },
                })
                return row
              }
              row.n = 2
              if (via === 'second call') return base.on.COPY({ type: 'COPY', row }, s).data.row
              if (via === 'raise plus return') {
                s.raise({ type: 'SEE', row })
                return answered(row, { data: { row } })
              }
              return row
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      if (via === 'getter') {
        assert.deepEqual([reads, reply.failure?.kind, defects.length], [0, 'failed', 1])
      } else {
        assert.deepEqual(defects, [])
        if (via === 'raise plus return') {
          assert.deepEqual([seen, reply.value?.n, sys.read(h).data.row.n], [2, 2, 2])
        } else assert.equal(reply.value?.n, 2)
      }
    })
  }

  for (const via of ['raise', 'tell', 'call', 'answer', 'throw', 'assign', 'defineProperty']) {
    check('saved reference / ' + via, async (sys, defects) => {
      const data = { row: { n: 0 }, alias: null }
      let saved, observed
      const base = state()({
        data,
        on: {
          INC: () => ({
            data(d) {
              d.row.n++
              saved = d.row
            },
          }),
        },
      })
      function record({ row, alias }) {
        observed = [row.n, alias.n, row === alias]
      }
      const h = sys.start(
        'doc',
        state()({
          data,
          calls: ({ single }) => ({ look: single({ work: record }) }),
          on: { SEE: record },
          internal: { SEE: record },
          answers: {
            GO(_, s) {
              const c = base.on.INC({ type: 'INC' }, s)
              const { row } = c.data
              row.n = 42
              const pair = { row, alias: saved }
              if (via === 'raise') s.raise({ type: 'SEE', ...pair })
              if (via === 'tell') s.tell(s.ref, { type: 'SEE', ...pair })
              if (via === 'call') s.call('look', pair)
              if (via === 'throw') throw s.refuse('denied', 'no', pair)
              if (via === 'answer') return answered(pair, c)
              if (via === 'assign' || via === 'defineProperty') {
                return answered(7, {
                  data(d) {
                    d.row = row
                    if (via === 'assign') d.alias = saved
                    else
                      Object.defineProperty(d, 'alias', {
                        value: saved,
                        enumerable: true,
                        writable: true,
                        configurable: true,
                      })
                    d.alias.n++
                  },
                })
              }
              row.n = 43
              return answered(7, { data: { row } })
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual(defects, [])
      if (via === 'throw') record(reply.failure)
      if (via === 'answer') record(reply.value)
      const edits = via === 'defineProperty' || via === 'assign'
      if (edits) record(sys.read(h).data)
      else assert.equal(sys.read(h).data.row.n, via === 'throw' ? 0 : via === 'answer' ? 42 : 43)
      assert.deepEqual(observed?.slice(0, 2), edits ? [43, 43] : [42, 42])
      assert.equal(observed[2], true, 'Both references should denote one snapshot')
    })
  }

  for (const via of ['answer', 'refusal', 'throw', 'event', 'prepare', 'done', 'table', 'draft', 'same', 'repair'])
    for (const envelope of ['change', 'helper'])
      test(name + ' / new ' + via + ' after a discarded ' + envelope, async (t) => {
        const defects = []
        const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
        t.after(() => sys.close())
        const data = { row: null, other: 0 }
        let getters = 0
        const source = { n: 1 }
        const patch = {
          data(d) {
            d.row = source
          },
        }
        const inner = state()({
          data,
          on: { COPY: () => patch, OTHER: () => ({ data: { other: 1 } }) },
          answers: { COPY: () => answered(1, patch) },
        })
        const run = (_, s) => {
          const copy = () =>
            envelope === 'change' ? inner.on.COPY({ type: 'COPY' }, s) : inner.answers.COPY({}, s).next
          if (via === 'repair')
            Object.defineProperty(source, 'n', {
              configurable: true,
              get() {
                getters++
                return 1
              },
            })
          const old = copy()
          if (via === 'repair') Object.defineProperty(source, 'n', { value: 2 })
          else source.n = 2
          if (via === 'same') return copy().data
          if (via === 'throw') throw s.refuse('denied', 'no', { row: source })
          if (via === 'refusal') return s.refuse('denied', 'no', { row: source })
          if (via === 'event') return { data: { row: source } }
          if (via === 'prepare') return prepared({ row: source }, { data: { row: source } })
          if (via === 'table') return answered({ row: source }, inner.on.OTHER({ type: 'OTHER' }, s))
          if (via === 'draft')
            return answered(
              { row: source },
              {
                data(d) {
                  d.row = source
                },
              },
            )
          return { row: source, earlier: old.data.row }
        }
        const h = sys.start(
          'doc',
          state()({
            data,
            on: { GO: run },
            answers: { GO: via === 'prepare' || via === 'done' ? { [via]: run, work: (x) => x } : run },
          }),
        )
        const reply = via === 'event' ? await sys.send(h, { type: 'GO' }) : await sys.ask(h, 'GO')
        assert.equal(getters, 0)
        if (via === 'repair') {
          // The earlier copy still has its getter. Repairing the source alone
          // does not make that copy plain data.
          assert.equal(reply.failure?.kind, 'failed')
          assert.match(defects[0], /earlier.n/)
          return
        }
        assert.deepEqual(defects, [])
        const result = via === 'event' ? sys.read(h).data : (reply.value ?? reply.failure)
        assert.equal(result.row.n, 2)
        if (via === 'answer' || via === 'done') assert.equal(result.earlier.n, 1)
        if (via === 'draft' || via === 'prepare') assert.equal(result.row, sys.read(h).data.row)
      })

  for (const via of ['envelope', 'tag', 'payload', 'wrapped', 'discarded payload', 'discarded refusal'])
    test(name + ' / separate direct observations of reused ' + via, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      const data = { row: null, n: 0 }
      const row = { n: 1 }
      const plan =
        via === 'envelope'
          ? { data: { n: 1 } }
          : {
              data(d) {
                d.row = row
              },
            }
      const raw = { ...answered(via === 'payload' || via.startsWith('discarded') ? row : 1, plan) }
      const helper = via === 'wrapped' ? new Proxy(raw, {}) : raw
      const base = state()({ data, on: { GO: () => plan }, answers: { ASK: () => helper } })
      const h = sys.start(
        'doc',
        state()({
          data,
          answers: {
            GO(_, s) {
              const seen = []
              for (const n of [1, 2, 3]) {
                row.n = n
                if (n === 2 && via === 'discarded refusal') throw s.refuse('denied', 'no', { row })
                if (via === 'envelope') {
                  plan.data = { n }
                  seen.push(base.on.GO({ type: 'GO' }, s).data.n)
                } else {
                  if (typeof raw.answer === 'number') raw.answer = n
                  const { answer } = base.answers.ASK({}, s)
                  seen.push(answer.n ?? answer)
                  if (via === 'discarded payload') {
                    row.n = 2
                    return row
                  }
                }
              }
              return seen
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual(defects, [])
      if (via === 'discarded refusal') assert.equal(reply.failure?.row.n, 2)
      else if (via === 'discarded payload') assert.equal(reply.value.n, 2)
      else assert.deepEqual(reply.value, [1, 2, 3])
    })

  for (const via of ['event', 'answer', 'spread', 'inherited'])
    test(name + ' / the most recent direct result completes a reused ' + via, async (t) => {
      const sys = runtime(kernel)({ clock: manualClock() })
      t.after(() => sys.close())
      const data = { n: 0 }
      let edits = 0
      const change = {
        data(d) {
          d.n = ++edits
        },
      }
      const proto = { data: { n: 1 } }
      const plan = via === 'inherited' ? Object.create(proto) : change
      const tag = { ...answered(1, plan) }
      const inner = state()({ data, on: { GO: () => plan }, answers: { ASK: () => tag } })
      function run(e, s) {
        if (via === 'event' || via === 'inherited') {
          inner.on.GO(e, s)
          proto.data = { n: 2 }
          inner.on.GO(e, s)
          return plan
        }
        inner.answers.ASK({}, s)
        tag.answer = 2
        inner.answers.ASK({}, s)
        return via === 'spread' ? { ...tag } : tag
      }
      const h = sys.start('doc', state()({ data, on: { GO: run }, answers: { ASK: run } }))
      if (via === 'event' || via === 'inherited') await sys.send(h, { type: 'GO' })
      else assert.deepEqual(await sys.ask(h, 'ASK'), { ok: true, value: 2 })
      assert.deepEqual([edits, sys.read(h).data.n], [via === 'inherited' ? 0 : 2, 2])
    })
}

// A delayed table and a new answer can reach the same earlier direct call.
// Only the retained table is entitled to its original inspection.
for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const selected of [true, false])
    test(name + ' / unopened table reads children independently, retained=' + selected, async (t) => {
      const sys = runtime(kernel)({ clock: manualClock() })
      t.after(() => sys.close())
      const data = { row: null }
      let reads = 0
      const row = new Proxy(
        { n: 1 },
        {
          getOwnPropertyDescriptor(o, k) {
            const d = Reflect.getOwnPropertyDescriptor(o, k)
            if (k === 'n') d.value = ++reads
            return d
          },
        },
      )
      const plan = { data: { row: { deep: row } } }
      const base = state()({
        data,
        on: {
          PLAIN: (e) => e.change,
          COPY: () => ({
            data(d) {
              d.row = row
            },
          }),
        },
      })
      const h = sys.start(
        'doc',
        state()({
          data,
          answers: {
            GO(_, s) {
              const first = base.on.PLAIN({ change: plan }, s)
              base.on.PLAIN({ change: { data: { row: null } } }, s)
              const { data: before } = base.on.COPY({}, s)
              return selected ? answered(before.row.n, { ...first }) : answered(row)
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual(
        selected ? [reply.value, sys.read(h).data.row.deep.n, reads] : [reply.value.n, reads],
        selected ? [1, 2, 2] : [2, 2],
      )
    })
  for (const via of ['answer', 'prepare', 'refusal'])
    for (const form of ['direct', 'spread', 'rebuilt'])
      test(name + ' / an unreadable ' + via + ' root cannot pass on retry via ' + form, async (t) => {
        const defects = []
        const sys = runtime(kernel)({ clock: manualClock(), onDefect: (e) => defects.push(e.message) })
        t.after(() => sys.close())
        let reads = 0,
          launches = 0
        const source = new Proxy(
          { n: 1 },
          {
            ownKeys(o) {
              if (++reads === 1) throw Error('unreadable')
              return Reflect.ownKeys(o)
            },
          },
        )
        const make = via === 'prepare' ? prepared : answered
        const build = (fn) =>
          state()({
            data: { n: 0 },
            answers: {
              GO:
                via === 'prepare'
                  ? {
                      prepare: fn,
                      work() {
                        launches++
                      },
                    }
                  : fn,
            },
          })
        const inner = build((_, s) =>
          make(via === 'refusal' ? s.refuse('bad', 'no', source) : source, {
            data(d) {
              d.n++
            },
          }),
        )
        const h = sys.start(
          'doc',
          build((e, s) => {
            const copy = via === 'prepare' ? inner.answers.GO.prepare(e, s) : inner.answers.GO(e, s)
            if (form === 'spread') return { ...copy }
            if (form === 'rebuilt') return make(copy.input ?? copy.answer, copy.next)
            return copy
          }),
        )
        const reply = await sys.ask(h, 'GO')
        assert.deepEqual(
          [reply.failure?.kind, defects.length, reads, launches, sys.read(h).data.n],
          ['failed', 1, 1, 0, 0],
        )
      })
  for (const phase of ['answer', 'prepare', 'done'])
    for (const from of ['change', 'inherited', 'repaired prototype'])
      for (const field of ['value', 'getter'])
        test(name + ' / bare ' + phase + ' after discarding ' + from + ' / ' + field, async (t) => {
          const defects = []
          const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
          t.after(() => sys.close())
          const data = { n: 0 }
          const source = from === 'repaired prototype' ? Object.create({ data: { n: 1 } }) : { data: { n: 1 } }
          const inner = state()({ data, on: { GO: () => (from === 'inherited' ? Object.create(source) : source) } })
          let reads = 0
          const inputs = []
          function run(_, s) {
            inner.on.GO({ type: 'GO' }, s)
            if (from === 'repaired prototype') Object.setPrototypeOf(source, Object.prototype)
            if (field === 'value') source.data = { n: 2 }
            else
              Object.defineProperty(source, 'data', {
                get() {
                  reads++
                  return { n: 2 }
                },
              })
            return source
          }
          function work(input) {
            inputs.push(input)
            return input
          }
          const GO = phase === 'answer' ? run : { [phase]: run, work }
          const h = sys.start('doc', state()({ data, answers: { GO } }))
          const reply = await sys.ask(h, 'GO')
          assert.equal(sys.read(h).data.n, 0)
          assert.equal(reads, 0)
          if (phase === 'prepare') assert.deepEqual(inputs, field === 'getter' ? [] : [{ data: { n: 2 } }])
          if (field === 'getter') assert.deepEqual([reply.failure?.kind, defects.length], ['failed', 1])
          else assert.deepEqual([reply.value, defects], [{ data: { n: 2 } }, []])
        })

  for (const from of ['change', 'tag', 'inherited'])
    for (const via of ['nested', 'answer', 'getter'])
      test(name + ' / fresh ' + via + ' of previous ' + from, async (t) => {
        const defects = []
        const sys = runtime(kernel)({ clock: manualClock(), onDefect: (e) => defects.push(e.message) })
        t.after(() => sys.close())
        const data = { n: 0 }
        const source = from === 'tag' ? { ...answered({ n: 1 }) } : { data: { n: 1 } }
        const key = from === 'tag' ? 'answer' : 'data'
        const base = state()({
          data,
          on: { GO: () => (from === 'inherited' ? Object.create(source) : source) },
          answers: { GO: () => source },
        })
        let reads = 0
        const h = sys.start(
          'doc',
          state()({
            data,
            answers: {
              GO(_, s) {
                if (from === 'tag') base.answers.GO({}, s)
                else base.on.GO({}, s)
                if (via === 'getter')
                  Object.defineProperty(source, key, {
                    get() {
                      reads++
                      return { n: 3 }
                    },
                  })
                else source[key] = { n: 2 }
                return via === 'nested' ? { row: source } : answered(source)
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GO')
        assert.equal(reads, 0)
        if (via === 'getter') assert.deepEqual([reply.failure?.kind, defects.length], ['failed', 1])
        else assert.deepEqual([(via === 'nested' ? reply.value.row : reply.value)[key].n, defects], [2, []])
      })
}
