import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runtime } from '../../runtime/index.ts'
import { state, answered, prepared, isRefusal } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (label, run) =>
    test(name + ' / ' + label, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
    })
  for (const kind of ['plain', 'draft'])
    for (const choose of ['first', 'second'])
      check('two original helpers with one change / ' + kind + ' / ' + choose, async (sys, defects) => {
        const data = { n: 0 }
        let runs = 0
        const next =
          kind === 'plain'
            ? { data: { n: 1 } }
            : {
                data(d) {
                  d.n = ++runs
                },
              }
        const helpers = { first: answered('first', next), second: answered('second', next) }
        const inner = state()({ data, answers: { GO: ({ which }) => helpers[which] } })
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GO(_, s) {
                const first = inner.answers.GO({ which: 'first' }, s)
                if (kind === 'plain') next.data = { n: 2 }
                const second = inner.answers.GO({ which: 'second' }, s)
                assert.deepEqual([first.next.data.n, second.next.data.n], [1, 2])
                return helpers[choose]
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GO')
        assert.deepEqual(
          [reply.value, sys.read(h).data.n, runs, defects],
          [choose, choose === 'first' ? 1 : 2, kind === 'draft' ? 2 : 0, []],
        )
      })

  for (const via of ['event', 'answer'])
    check('a replacement payload reads the original change independently / ' + via, async (sys, defects) => {
      const data = { n: 0 },
        item = { data: { n: 1 } }
      const inner = state()({ data, on: { GO: () => item }, answers: { GO: () => answered(1, item) } })
      const h = sys.start(
        's',
        state()({
          data,
          answers: {
            GO(_, s) {
              const copy = via === 'event' ? inner.on.GO({}, s) : inner.answers.GO({}, s).next
              item.data = { n: 2 }
              return answered({ item }, copy)
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual([reply.value?.item.data.n, sys.read(h).data.n, defects], [2, 1, []])
    })

  for (const via of ['answer', 'change', 'prototype'])
    check('a result header cannot override a retained failed edge / ' + via, async (sys, defects) => {
      let reads = 0
      const item = new Proxy(
        { data: { n: 1 } },
        {
          ownKeys(target) {
            if (++reads === 1) throw Error('failed')
            return Reflect.ownKeys(target)
          },
        },
      )
      const data = { n: 0, row: null }
      const inner = state()({
        data,
        on: {
          GO: () => ({
            data(d) {
              d.row = item
            },
          }),
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          answers: {
            GO(_, s) {
              const change = inner.on.GO({}, s)
              if (via === 'answer') return answered(item, change)
              return answered(change.data, via === 'change' ? item : Object.create(item))
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual([reply.failure?.kind, sys.read(h).data, defects.length], ['failed', data, 1])
      assert.match(defects[0], via === 'answer' ? /data.row/ : /answer.row/)
    })
  for (const phase of ['answer', 'prepare'])
    for (const via of ['copy', 'original', 'spread'])
      check('a forwarded helper keeps its inherited controls / ' + phase + ' / ' + via, async (sys, defects) => {
        let reads = 0
        const proto = new Proxy(
          { data: { n: 0 } },
          {
            getOwnPropertyDescriptor(t, k) {
              const d = Reflect.getOwnPropertyDescriptor(t, k)
              if (k === 'data') d.value = { n: ++reads }
              return d
            },
          },
        )
        const data = { n: 0 }
        const helper = (phase === 'answer' ? answered : prepared)(proto, Object.create(proto))
        const inner = state()({
          data,
          answers: { GO: phase === 'answer' ? () => helper : { prepare: () => helper, work: (x) => x } },
        })
        const go = (x, s) => {
          const copy = phase === 'answer' ? inner.answers.GO(x, s) : inner.answers.GO.prepare(x, s)
          return via === 'original' ? helper : via === 'spread' ? { ...copy } : copy
        }
        const h = sys.start(
          's',
          state()({ data, answers: { GO: phase === 'answer' ? go : { prepare: go, work: (x) => x } } }),
        )
        const reply = await sys.ask(h, 'GO')
        assert.deepEqual([reply.value?.data.n, sys.read(h).data.n, reads, defects], [1, 1, 1, []])
      })

  for (const cycle of [false, true])
    check('a new helper keeps no discarded control, initial cycle=' + cycle, async (sys, defects) => {
      const payload = { n: 1 }
      const tag = { ...answered(payload) }
      if (cycle) tag.answer = tag
      const inner = state()({ on: { GO: () => ({}) }, answers: { GO: () => tag } })
      const h = sys.start(
        's',
        state()({
          answers: {
            GO(_, s) {
              inner.on.GO({}, s)
              inner.answers.GO({}, s)
              tag.answer = 2
              if (cycle) return answered(tag)
              payload.f = tag
              return answered(payload)
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual([reply.ok, (cycle ? reply.value : reply.value?.f)?.answer, defects], [true, 2, []])
    })

  for (const phase of ['answer', 'prepare'])
    check('a forwarded patch does not own a replacement ' + phase, async (sys, defects) => {
      const data = { n: 0 }
      const tag = { ...answered(1, { data: { n: 42 } }) }
      const inner = state()({ data, answers: { GO: () => tag } })
      const go = (_, s) => {
        const c = inner.answers.GO({}, s)
        tag.answer = 2
        return (phase === 'answer' ? answered : prepared)({ item: tag }, c.next)
      }
      const h = sys.start(
        's',
        state()({ data, answers: { GO: phase === 'answer' ? go : { prepare: go, work: (x) => x } } }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual([reply.value?.item.answer, sys.read(h).data.n, defects], [2, 42, []])
    })

  for (const via of ['answer', 'prepare', 'bare refusal', 'throw refusal', 'kept refusal'])
    for (const change of ['edit', 'getter'])
      check('a public row remains editable through another draft / ' + via + ' / ' + change, async (sys, defects) => {
        let reads = 0,
          launches = 0,
          row
        const data = { row: null }
        const inner = state()({
          data,
          on: { MAKE: () => ({ data: (d) => void (d.row = { n: 1 }) }) },
          answers: {
            GO: (_, s) => {
              const payload = via.endsWith('refusal') ? s.refuse('denied', 'no', row) : row
              return answered(payload, { data: (d) => void (d.row = row) })
            },
          },
        })
        const go = (_, s) => {
          row = inner.on.MAKE({}, s).data.row
          const c = inner.answers.GO({}, s)
          const edited = via.endsWith('refusal') ? c.answer.data : c.answer
          if (change === 'edit') edited.n = 2
          else
            Object.defineProperty(edited, 'n', {
              get() {
                reads++
                return 3
              },
            })
          if (via === 'throw refusal') throw c.answer
          if (via === 'bare refusal') return c.answer
          if (via === 'prepare') return prepared(c.answer, c.next)
          return c
        }
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GO:
                via === 'prepare'
                  ? {
                      prepare: go,
                      work: (x) => {
                        launches++
                        return x
                      },
                    }
                  : go,
            },
          }),
        )
        const reply = await sys.ask(h, 'GO')
        const bad = change === 'getter'
        assert.equal(reads, 0)
        assert.equal(launches, Number(via === 'prepare' && !bad))
        assert.equal(defects.length, Number(bad))
        assert.equal(reply.failure?.kind, bad ? 'failed' : via.endsWith('refusal') ? 'denied' : undefined)
        assert.equal(reply.value?.n ?? reply.failure?.n, bad ? undefined : 2)
        assert.equal(sys.read(h).data.row?.n, bad || via === 'bare refusal' || via === 'throw refusal' ? undefined : 2)
      })

  for (const edit of ['edit', 'getter'])
    check('an edited copy can be given its original source again / ' + edit, async (sys, defects) => {
      const data = { row: null },
        row = { n: 1 }
      let reads = 0
      const inner = state()({
        data,
        answers: {
          GO: () =>
            answered(
              { row },
              {
                data(d) {
                  d.row = row
                },
              },
            ),
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          answers: {
            GO(_, s) {
              const c = inner.answers.GO({}, s)
              if (edit === 'edit') row.n = 2
              else
                Object.defineProperty(row, 'n', {
                  get() {
                    reads++
                    return 3
                  },
                })
              c.answer.row = row
              return c
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual(
        [reply.value?.row.n, sys.read(h).data.row?.n, defects.length, reads],
        edit === 'edit' ? [2, 1, 0, 0] : [undefined, undefined, 1, 0],
      )
    })

  for (const first of ['piece', 'fresh'])
    for (const kind of ['trap', 'length'])
      check(
        'a successful alias cannot hide a failed ' + kind + ' read at a retained edge, first=' + first,
        async (sys, defects) => {
          let reads = 0
          const invalid =
            kind === 'length'
              ? new Proxy([1, 2], {
                  getOwnPropertyDescriptor(t, k) {
                    const d = Reflect.getOwnPropertyDescriptor(t, k)
                    if (k === 'length' && ++reads === 1) d.value = 0
                    return d
                  },
                })
              : new Proxy(
                  { n: 1 },
                  {
                    ownKeys(t) {
                      if (++reads === 1) throw Error('first')
                      return Reflect.ownKeys(t)
                    },
                  },
                )
          const data = { n: 0 }
          const inner = state()({
            data,
            answers: {
              GO: () =>
                answered(
                  { invalid },
                  {
                    data(d) {
                      d.n++
                    },
                  },
                ),
            },
          })
          const h = sys.start(
            's',
            state()({
              data,
              answers: {
                GO(_, s) {
                  const { answer: piece } = inner.answers.GO({}, s)
                  return first === 'piece' ? { piece, fresh: invalid } : { fresh: invalid, piece }
                },
              },
            }),
          )
          const reply = await sys.ask(h, 'GO')
          assert.deepEqual(
            [reply.failure?.kind, sys.read(h).data.n, defects.length, reads],
            ['failed', 0, 1, first === 'piece' ? 1 : 2],
          )
          assert.match(defects[0], /answer.piece.invalid/)
        },
      )

  for (const first of ['piece', 'fresh'])
    check('an alias cannot hide an invalid prototype retained by the copy, first=' + first, async (sys, defects) => {
      const invalid = Object.assign(Object.create(Error.prototype), { n: 1 })
      const data = { n: 0 }
      const inner = state()({
        data,
        answers: {
          GO: () =>
            answered(
              { invalid },
              {
                data(d) {
                  d.n++
                },
              },
            ),
        },
      })
      const h = sys.start(
        's',
        state()({
          data,
          answers: {
            GO(_, s) {
              const { answer: piece } = inner.answers.GO({}, s)
              Object.setPrototypeOf(invalid, Object.prototype)
              return first === 'piece' ? { piece, fresh: invalid } : { fresh: invalid, piece }
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.deepEqual([reply.failure?.kind, sys.read(h).data.n, defects.length], ['failed', 0, 1])
      assert.match(defects[0], /answer.piece.invalid/)
    })

  check('a repaired public field discards its old observation on the next call', async (sys, defects) => {
    let reads = 0
    const bad = new Proxy(
      { n: 1 },
      {
        ownKeys(t) {
          if (++reads === 1) throw Error('first')
          return Reflect.ownKeys(t)
        },
      },
    )
    const data = { row: null }
    const inner = state()({
      data,
      on: {
        GO: ({ row }) => ({
          data(d) {
            d.row = row
          },
        }),
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          GO(_, s) {
            const first = inner.on.GO({ row: { bad } }, s)
            first.data.row.bad = 0
            const { row } = inner.on.GO({ row: first.data.row }, s).data
            row.bad = bad
            return row
          },
        },
      }),
    )
    const reply = await sys.ask(h, 'GO')
    assert.deepEqual([reply.value?.bad.n, reads, defects], [1, 2, []])
  })

  for (const move of ['nested', 'renamed'])
    for (const first of ['piece', 'fresh'])
      check(
        'replacing a retained edge leaves no observation under it / ' + move + ', first=' + first,
        async (sys, defects) => {
          const invalid = Object.assign(Object.create(Error.prototype), { n: 1 })
          const data = { n: 0 }
          const inner = state()({
            data,
            answers: {
              GO: () =>
                answered(
                  { invalid },
                  {
                    data(d) {
                      d.n++
                    },
                  },
                ),
            },
          })
          const h = sys.start(
            's',
            state()({
              data,
              answers: {
                GO(_, s) {
                  const { answer: piece } = inner.answers.GO({}, s)
                  Object.setPrototypeOf(invalid, Object.prototype)
                  invalid.n = 2
                  if (move === 'nested') piece.invalid = { other: invalid }
                  else {
                    delete piece.invalid
                    piece.renamed = invalid
                  }
                  return first === 'piece' ? { piece, fresh: invalid } : { fresh: invalid, piece }
                },
              },
            }),
          )
          const reply = await sys.ask(h, 'GO')
          const repaired = move === 'nested' ? reply.value?.piece.invalid.other : reply.value?.piece.renamed
          assert.deepEqual([repaired?.n, sys.read(h).data.n, defects], [2, 0, []])
          assert.equal(repaired, reply.value.fresh)
        },
      )

  for (const via of ['throw', 'return', 'proxy throw'])
    for (const edit of ['mark', 'prototype', 'edit', 'getter', 'map', 'replace']) {
      check('discarded helper / ' + via + ' / ' + edit, async (sys, defects) => {
        const data = { n: 0 },
          row = { n: 1 }
        let r,
          guard,
          reads = 0
        const inner = state()({
          data,
          answers: {
            GO: () =>
              answered(r, {
                data(d) {
                  d.n++
                },
              }),
          },
        })
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GO(_, s) {
                r = s.refuse('denied', 'no', { row })
                inner.answers.GO({}, s)
                if (edit === 'mark') delete r[Symbol.for('@apackdev/state/refusal')]
                if (edit === 'prototype') Object.setPrototypeOf(r, Object.prototype)
                if (edit === 'edit') row.n = 2
                if (edit === 'getter')
                  Object.defineProperty(row, 'n', {
                    get() {
                      reads++
                      return 42
                    },
                  })
                if (edit === 'map') row.n = new Map()
                if (edit === 'replace') r.data = { row: { n: 3 } }
                guard = isRefusal(r)
                if (via === 'return') return r
                throw via === 'proxy throw' ? new Proxy(r, {}) : r
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GO')
        assert.equal(sys.read(h).data.n, 0)
        assert.equal(reads, 0)
        assert.equal(guard, edit !== 'mark' && edit !== 'prototype')
        const valid = edit === 'edit' || edit === 'replace'
        assert.deepEqual(
          [reply.failure?.kind, reply.failure?.row?.n, defects.length],
          valid ? ['denied', edit === 'edit' ? 2 : 3, 0] : ['failed', undefined, 1],
        )
      })
    }
  for (const via of ['bare', 'inherited'])
    for (const edit of via === 'bare' ? ['edit', 'getter'] : ['edit']) {
      check('discarded change / ' + via + ' / ' + edit, async (sys, defects) => {
        const data = { n: 0 }
        const item = { data: { n: 1 } }
        let reads = 0
        const inner = state()({
          data,
          answers: { GO: () => answered(item, item) },
          on: { GO: () => Object.create(item) },
        })
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GO(_, s) {
                if (via === 'inherited') inner.on.GO({}, s)
                else inner.answers.GO({}, s)
                if (edit === 'edit') item.data = { n: 2 }
                else
                  Object.defineProperty(item, 'data', {
                    get() {
                      reads++
                      return { n: 42 }
                    },
                  })
                return via === 'inherited' ? answered(7, Object.create(item)) : item
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GO')
        assert.equal(reads, 0)
        if (edit === 'getter') assert.deepEqual([reply.failure?.kind, defects.length], ['failed', 1])
        else assert.deepEqual([via === 'bare' ? reply.value?.data?.n : sys.read(h).data.n, defects.length], [2, 0])
      })
    }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const where of ['table', 'answer', 'prepared', 'prototype', 'refusal prototype']) {
    test(name + ' / a discarded edit cannot prefill a later ' + where, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      const data = { n: 0, row: null }
      const source = { data: { n: 1 } }
      const link = Object.create(Error.prototype)
      const inner = state()({
        data,
        on: {
          EDIT: () => ({
            data(d) {
              d.row = where === 'refusal prototype' ? link : source
            },
          }),
          PLAN: () => ({ data: { row: { child: source } } }),
        },
      })
      function go(_, s) {
        const plan = where === 'table' ? inner.on.PLAN({}, s) : undefined
        const preview = () => {
          inner.on.EDIT({}, s)
          source.data = { n: 2 }
        }
        if (where === 'answer') return answered(source, { data: preview })
        if (where === 'prepared') return prepared(source, { data: preview })
        preview()
        if (where === 'prototype') return answered(1, Object.create(source))
        if (where === 'refusal prototype') {
          const r = Object.setPrototypeOf(s.refuse('denied', 'no'), link)
          Object.setPrototypeOf(link, null)
          throw r
        }
        return answered(1, plan)
      }
      const def = state()({ data, answers: { GET: where === 'prepared' ? { prepare: go, work: (x) => x } : go } })
      const h = sys.start('doc', def)
      const reply = await sys.ask(h, 'GET')
      if (where === 'refusal prototype') {
        assert.deepEqual([reply.failure?.kind, defects.length], ['failed', 1])
        return
      }
      assert.deepEqual(defects, [])
      const after = sys.read(h).data
      assert.equal(where === 'prototype' ? after.n : where === 'table' ? after.row.child.data.n : reply.value.data.n, 2)
    })
  }
}
