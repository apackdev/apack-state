import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state, answered, isRefusal } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  const check = (title, run) =>
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
    })

  for (const lost of ['prototype', 'mark', 'mark replaced by getter'])
    for (const via of ['throw', 'return', 'kept', 'composed'])
      check(`a refusal that lost its ${lost} via ${via}`, async (sys, defects) => {
        const data = { n: 0 }
        let reads = 0
        let guards
        const inner = state()({
          data,
          answers: {
            GET(_, s) {
              const r = s.refuse('denied', 'no')
              const mark = Symbol.for('@apackdev/state/refusal')
              if (lost === 'prototype') {
                Object.setPrototypeOf(r, Object.prototype)
                // With the engine's lazy stack accessor removed this is plain data.
                delete r.stack
              } else if (lost === 'mark') delete r[mark]
              else
                Object.defineProperty(r, mark, {
                  get() {
                    reads++
                    return true
                  },
                })
              guards = [isRefusal(r), isRefusal(new Proxy(r, {}))]
              if (via === 'throw') throw r
              if (via === 'return') return r
              return answered(r, { data: (d) => void d.n++ })
            },
          },
        })
        const h = sys.start(
          's',
          via === 'composed' ? state()({ data, answers: { GET: (args, s) => inner.answers.GET(args, s) } }) : inner,
        )
        const reply = await sys.ask(h, 'GET')
        const plain = lost === 'prototype' && via !== 'throw'
        assert.deepEqual(guards, [false, false])
        assert.equal(reads, 0)
        assert.equal(reply.ok, plain)
        assert.equal(plain ? reply.value.kind : reply.failure.kind, plain ? 'denied' : 'failed')
        assert.equal(sys.read(h).data.n, plain && via !== 'return' ? 1 : 0)
        assert.equal(defects.length, plain ? 0 : 1)
      })

  for (const via of ['throw', 'return', 'kept', 'composed'])
    check('a constructed refusal observes its replacement prototype once via ' + via, async (sys, defects) => {
      const data = { n: 0 }
      let reads = 0
      const link = new Proxy(Object.create(Error.prototype), {
        getPrototypeOf: () => (++reads === 1 ? Error.prototype : Object.prototype),
      })
      const inner = state()({
        data,
        answers: {
          GET(_, s) {
            const r = Object.setPrototypeOf(s.refuse('denied', 'no'), link)
            if (via === 'throw') throw r
            if (via === 'return') return r
            return answered(r, { data: (d) => void d.n++ })
          },
        },
      })
      const h = sys.start(
        's',
        via === 'composed' ? state()({ data, answers: { GET: (args, s) => inner.answers.GET(args, s) } }) : inner,
      )
      const reply = await sys.ask(h, 'GET')
      assert.deepEqual([reply.failure?.kind, reads, defects], ['denied', 1, []])
    })

  check('returning the original declared refusal preserves its draft change', async (sys, defects) => {
    const data = { n: 0 }
    let original
    const inner = state()({
      data,
      answers: {
        GET(_, s) {
          original = answered(s.refuse('denied', 'no', { id: 7 }), {
            data(d) {
              d.n++
            },
          })
          return original
        },
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          GET(x, s) {
            inner.answers.GET(x, s)
            return original
          },
        },
      }),
    )
    const result = await sys.ask(h, 'GET')
    assert.deepEqual(
      [result, sys.read(h).data.n, defects],
      [{ ok: false, failure: { kind: 'denied', message: 'no', id: 7 } }, 1, []],
    )
  })

  check('a wrapped refusal cannot raise through a live scope during direct inspection', async (sys, defects) => {
    const data = { n: 0, raised: false }
    const inner = state()({
      data,
      answers: {
        GET(_, s) {
          const refusal = new Proxy(s.refuse('denied', 'no', { id: 7 }), {
            getOwnPropertyDescriptor(target, key) {
              if (key === 'data') {
                try {
                  s.raise({ type: 'RAISED' })
                } catch {}
              }
              return Reflect.getOwnPropertyDescriptor(target, key)
            },
          })
          return answered(refusal, {
            data(d) {
              d.n++
            },
          })
        },
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        answers: { GET: (x, s) => inner.answers.GET(x, s) },
        internal: { RAISED: () => ({ data: { raised: true } }) },
      }),
    )
    const result = await sys.ask(h, 'GET')
    assert.deepEqual(
      [result, sys.read(h).data, defects],
      [{ ok: false, failure: { kind: 'denied', message: 'no', id: 7 } }, { n: 1, raised: false }, []],
    )
  })

  check('a wrapped refusal reads a prototype independently of another edit', async (sys, defects) => {
    const data = { n: 0, item: null }
    let reads = 0
    const link = new Proxy(Object.create(Error.prototype), {
      getPrototypeOf(target) {
        reads++
        return Reflect.getPrototypeOf(target)
      },
    })
    let original
    const inner = state()({
      data,
      on: { SAVE: () => ({ data: (d) => void (d.item = link) }) },
      answers: {
        GET(_, s) {
          const raw = Object.setPrototypeOf(s.refuse('denied', 'no'), link)
          original = answered(new Proxy(raw, {}), { data: (d) => void d.n++ })
          return original
        },
      },
    })
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          GET(x, s) {
            inner.on.SAVE({ type: 'SAVE' }, s)
            inner.answers.GET(x, s)
            return original
          },
        },
      }),
    )
    const result = await sys.ask(h, 'GET')
    assert.deepEqual([result.failure?.kind, sys.read(h).data.n, reads, defects], ['denied', 1, 2, []])
  })

  for (const via of ['copy', 'original', 'rebuilt', 'inherited', 'bare', 'throw'])
    for (const shape of ['built', 'wrapped', 'missing data'])
      check(`${shape} refusal is read once per handover via ${via}`, async (sys, defects) => {
        const data = { n: 0 }
        const seen = []
        let first = []
        const missing = shape === 'missing data'
        let reads = 0
        let original
        const inner = state()({
          data,
          answers: {
            GET(_, s) {
              const fields = new Proxy(
                { n: 7 },
                {
                  getOwnPropertyDescriptor(target, key) {
                    if (key === 'n') reads++
                    return Reflect.getOwnPropertyDescriptor(target, key)
                  },
                },
              )
              const raw = s.refuse('denied', 'no', fields)
              if (missing) delete raw.data
              const refusal =
                shape === 'built'
                  ? raw
                  : new Proxy(raw, {
                      getPrototypeOf(target) {
                        seen.push('prototype')
                        return Reflect.getPrototypeOf(target)
                      },
                      getOwnPropertyDescriptor(target, key) {
                        seen.push(key)
                        return Reflect.getOwnPropertyDescriptor(target, key)
                      },
                    })
              original = answered(refusal, { data: (d) => void d.n++ })
              return original
            },
          },
        })
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GET(x, s) {
                const copy = inner.answers.GET(x, s)
                first = seen.splice(0)
                if (via === 'original') return original
                if (via === 'rebuilt') return answered(original.answer, copy.next)
                if (via === 'inherited') {
                  const change = Object.create(original.answer)
                  if (missing) change.data = copy.next.data
                  return answered(original.answer, change)
                }
                if (via === 'bare') return original.answer
                if (via === 'throw') throw original.answer
                return copy
              },
            },
          }),
        )
        const result = await sys.ask(h, 'GET')
        const failure = { kind: 'denied', message: 'no', ...(missing ? {} : { n: 7 }) }
        const n = via === 'bare' || via === 'throw' ? 0 : via === 'inherited' && !missing ? 7 : 1
        assert.deepEqual([result, sys.read(h).data.n, defects], [{ ok: false, failure }, n, []])
        const retained = via === 'copy' || via === 'original'
        assert.equal(reads, missing ? 0 : retained ? 1 : 2)
        if (shape !== 'built') {
          const expected = ['Symbol(@apackdev/state/refusal)', 'data', 'kind', 'message', 'prototype']
          assert.deepEqual(first.map(String).sort(), expected.sort())
          if (retained) expected.length = 0
          if (via === 'inherited') expected.push('at', 'then')
          assert.deepEqual(seen.map(String).sort(), expected.sort())
        }
      })

  for (const via of ['event', 'answer'])
    for (const shape of ['built', 'wrapped', 'plain'])
      for (const fails of [false, true])
        check(
          `the final draft observes its ${shape} payload independently of an ${via}, throws=${fails}`,
          async (sys, defects) => {
            const data = { n: 0, item: null }
            const seen = []
            let first = []
            let answer
            const inner = state()({
              data,
              on: { SAVE: () => ({ data: (d) => void (d.item = answer) }) },
              answers: { GET: () => answered(answer, { data: (d) => void d.n++ }) },
            })
            const h = sys.start(
              's',
              state()({
                data,
                answers: {
                  GET(x, s) {
                    const raw = shape === 'plain' ? { kind: 'plain' } : s.refuse('denied', 'no', { n: 7 })
                    answer =
                      shape === 'built'
                        ? raw
                        : new Proxy(raw, {
                            getPrototypeOf(target) {
                              seen.push('prototype')
                              if (fails && first.length === 0 && seen.length === 1) throw Error('first read')
                              return Reflect.getPrototypeOf(target)
                            },
                            getOwnPropertyDescriptor(target, key) {
                              const field = Reflect.getOwnPropertyDescriptor(target, key)
                              if (key === 'kind' && first.includes(key)) field.value = 'changed'
                              seen.push(key)
                              return field
                            },
                          })
                    return answered(answer, {
                      data(d) {
                        if (via === 'event') inner.on.SAVE({ type: 'SAVE' }, s)
                        else inner.answers.GET(x, s)
                        first = seen.splice(0)
                        d.n++
                      },
                    })
                  },
                },
              }),
            )
            const reply = await sys.ask(h, 'GET')
            const kind = shape === 'plain' ? 'plain' : 'denied'
            const changed = !fails && (shape === 'plain' || (shape === 'wrapped' && via === 'answer'))
            const latest = changed ? 'changed' : kind
            const expected =
              shape === 'plain'
                ? { ok: true, value: { kind: latest } }
                : { ok: false, failure: { kind: latest, message: 'no', n: 7 } }
            assert.deepEqual([reply, sys.read(h).data.n, defects], [expected, 1, []])
            if (shape !== 'built') {
              assert.equal(first[0], 'prototype')
              if (fails) assert.deepEqual(first, ['prototype'])
              assert.equal(seen[0], 'prototype')
              assert.ok(seen.includes('kind'))
            }
            for (const pass of [first, seen]) assert.equal(pass.length, new Set(pass).size)
          },
        )

  for (const via of ['copy', 'original', 'new from copy', 'new from original', 'event'])
    for (const action of ['throw', 'throw wrapped', 'bare', 'kept', 'repair']) {
      if (action === 'repair' && via !== 'copy') continue
      if (action === 'kept' && via.startsWith('new')) continue
      check(`an unreadable refusal field via ${via} and ${action}`, async (sys, defects) => {
        const data = { n: 0, item: null }
        let reads = 0
        const item = new Proxy(
          { n: 88 },
          {
            ownKeys(target) {
              if (++reads === 1) throw Error('first read')
              return Reflect.ownKeys(target)
            },
          },
        )
        let original
        const inner = state()({
          data,
          on: { SAVE: () => ({ data: (d) => void (d.item = item) }) },
          answers: {
            GET(_, s) {
              original = answered(s.refuse('denied', 'no', { item }), { data: (d) => void d.n++ })
              return original
            },
          },
        })
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GET(x, s) {
                let result
                if (via === 'event') {
                  inner.on.SAVE({ type: 'SAVE' }, s)
                  result = answered(s.refuse('denied', 'no', { item }))
                } else {
                  const copy = inner.answers.GET(x, s)
                  result = via.endsWith('original') ? original : copy
                  if (via.startsWith('new')) result = answered(s.refuse('denied', 'no', result.answer.data))
                }
                if (action === 'throw') throw result.answer
                if (action === 'throw wrapped') throw new Proxy(result.answer, {})
                if (action === 'bare') return result.answer
                if (action === 'repair') result.answer.data.item = { n: 1 }
                return result
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GET')
        if (via === 'event' || (via.endsWith('original') && action !== 'kept')) {
          // A discarded change and a newly created refusal are separate
          // handovers. The second observation succeeds independently.
          assert.deepEqual(
            [reply.failure, sys.read(h).data.n, defects, reads],
            [{ kind: 'denied', message: 'no', item: { n: 88 } }, 0, [], 2],
          )
          return
        }
        if (action === 'repair') {
          assert.deepEqual(
            [reply.failure, sys.read(h).data.n, defects],
            [{ kind: 'denied', message: 'no', item: { n: 1 } }, 1, []],
          )
        } else {
          assert.deepEqual([reply.failure?.kind, sys.read(h).data.n, defects.length], ['failed', 0, 1])
          assert.match(defects[0], /refusal.item/)
        }
        assert.equal(reads, 1)
      })
    }

  check('a thrown refusal reads its fields independently of a discarded edit', async (sys, defects) => {
    const data = { item: null }
    let reads = 0
    const fields = new Proxy(
      { n: 7 },
      {
        getOwnPropertyDescriptor(target, key) {
          const field = Reflect.getOwnPropertyDescriptor(target, key)
          if (key === 'n' && ++reads > 1) field.value = 99
          return field
        },
      },
    )
    const inner = state()({ data, on: { SAVE: () => ({ data: (d) => void (d.item = fields) }) } })
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          GET(_, s) {
            const refusal = new Proxy(s.refuse('denied', 'no', fields), {})
            const first = inner.on.SAVE({ type: 'SAVE' }, s)
            assert.equal(first.data.item.n, 7)
            throw refusal
          },
        },
      }),
    )
    const reply = await sys.ask(h, 'GET')
    assert.deepEqual(
      [reply.failure, reads, sys.read(h).data, defects],
      [{ kind: 'denied', message: 'no', n: 99 }, 2, { item: null }, []],
    )
  })

  for (const wrapped of [false, true])
    for (const via of ['bare', 'kept', 'throw', 'inherited', 'answer bare', 'answer throw'])
      check(`a refusal used as a change, then ${via}, wrapped=${wrapped}`, async (sys, defects) => {
        const data = { n: 0 }
        const seen = []
        let earlier = []
        let refusal
        const inner = state()({
          data,
          on: { SAVE: () => refusal },
          answers: { GET: () => answered(refusal, { data: (d) => void d.n++ }) },
        })
        const h = sys.start(
          's',
          state()({
            data,
            answers: {
              GET(x, s) {
                const raw = s.refuse('denied', 'no', { n: 7 })
                for (const key of ['name', 'kind']) Object.defineProperty(raw, key, { enumerable: false })
                refusal = wrapped
                  ? new Proxy(raw, {
                      getPrototypeOf(target) {
                        seen.push('prototype')
                        return Reflect.getPrototypeOf(target)
                      },
                      getOwnPropertyDescriptor(target, key) {
                        seen.push(key)
                        return Reflect.getOwnPropertyDescriptor(target, key)
                      },
                    })
                  : raw
                if (via.startsWith('answer')) inner.answers.GET(x, s)
                else inner.on.SAVE({ type: 'SAVE' }, s)
                earlier = seen.splice(0)
                if (via.endsWith('throw')) throw refusal
                if (via.endsWith('bare')) return refusal
                return answered(refusal, via === 'inherited' ? Object.create(refusal) : { data: { n: 1 } })
              },
              AGAIN: () => refusal,
            },
          }),
        )
        const first = await sys.ask(h, 'GET')
        const n = via === 'kept' ? 1 : via === 'inherited' ? 7 : 0
        assert.deepEqual([first.failure, sys.read(h).data.n, defects], [{ kind: 'denied', message: 'no', n: 7 }, n, []])
        for (const pass of [earlier, seen]) {
          if (wrapped) assert.ok(pass.includes('prototype'))
          assert.equal(pass.length, new Set(pass).size)
        }
        seen.length = 0
        refusal.data.n = 9
        const second = await sys.ask(h, 'AGAIN')
        assert.deepEqual([second.failure, defects], [{ kind: 'denied', message: 'no', n: 9 }, []])
        assert.equal(seen.length, new Set(seen).size)
      })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / rollback passes the original exception to the store unit after a direct edit', async (t) => {
    let observed,
      commit = 0
    const defects = []
    const store = {
      watermark: false,
      durable: () => commit,
      watch: () => () => {},
      committed: () => commit,
      step(run) {
        run((unit) => {
          try {
            return unit()
          } catch (error) {
            observed = error
            throw error
          }
        })
        return { kind: 'committed', commit: ++commit }
      },
    }
    const sys = runtime(kernel)({ clock: manualClock(), store, onDefect: (d) => defects.push(d.message) })
    t.after(() => sys.close())
    const data = { n: 0 }
    const base = state()({ data, on: { GO: () => ({ data: (d) => void d.n++ }) } })
    const failure = new Error('canceled edit')
    const h = sys.start(
      's',
      state()({
        data,
        answers: {
          GET(_, s) {
            base.on.GO({ type: 'GO' }, s)
            throw failure
          },
        },
      }),
    )
    const reply = await sys.ask(h, 'GET')
    assert.equal(reply.failure.kind, 'failed')
    assert.equal(defects.length, 1)
    assert.equal(sys.read(h).data.n, 0)
    assert.equal(observed, failure)
  })
}
