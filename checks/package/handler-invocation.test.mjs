import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { state, answered, defineNet } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { runtime } from '../../runtime/index.ts'

for (const [name, kernel] of Object.entries({ core, reference })) {
  function check(title, run) {
    test(name + ' / ' + title, async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, t, defects)
      assert.deepEqual(defects, [])
    })
  }

  for (const result of ['plain', 'answered', 'change']) {
    check('a nested step suspends the caller through capture / ' + result, async (sys, t, defects) => {
      const other = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => other.close())
      let outer, reply
      const attempts = []
      const attempt = (from) => {
        attempts.push(from)
        try {
          outer.raise({ type: 'HIT', from })
        } catch {}
      }
      const inner = other.start(
        'inside',
        state()({
          data: { n: 0, ran: false },
          answers: {
            GET(_, scope) {
              attempt('handler')
              scope.raise({ type: 'RAN' })
              const value = new Proxy(
                { n: 1 },
                {
                  ownKeys(target) {
                    attempt('capture')
                    return Reflect.ownKeys(target)
                  },
                },
              )
              if (result === 'change') return answered(1, { data: value })
              return result === 'answered' ? answered(value) : value
            },
          },
          internal: { RAN: () => ({ data: { ran: true } }) },
        }),
      )
      const h = sys.start(
        'outside',
        state()({
          data: { seen: [] },
          on: {
            GO(_, scope) {
              outer = scope
              reply = other.ask(inner, 'GET')
              scope.raise({ type: 'HIT', from: 'restored' })
            },
          },
          internal: { HIT: ({ from }, { data }) => ({ data: { seen: [...data.seen, from] } }) },
        }),
      )
      await sys.send(h, { type: 'GO' })
      assert.deepEqual(await reply, { ok: true, value: result === 'change' ? 1 : { n: 1 } })
      assert.deepEqual(other.read(inner).data, { n: result === 'change' ? 1 : 0, ran: true })
      assert.deepEqual(attempts, ['handler', 'capture'])
      assert.deepEqual(sys.read(h).data.seen, ['restored'])
    })
  }

  // The plain change is still unopened when an independent draft observes a shared row.
  for (const phase of ['event', 'answer'])
    for (const result of ['original', 'copy', 'spread']) {
      check('one observation per handover / ' + phase + ' / ' + result, async (sys) => {
        let reads = 0
        const row = new Proxy(
          { n: 1 },
          {
            getOwnPropertyDescriptor(target, key) {
              const d = Reflect.getOwnPropertyDescriptor(target, key)
              return key === 'n' ? { ...d, value: ++reads } : d
            },
          },
        )
        const data = { row: null }
        const plan = { data: { row } }
        const reply = answered(1, plan)
        const a = state()({ data, on: { GO: () => plan }, answers: { GO: () => reply } })
        const b = state()({
          data,
          on: {
            GO: () => ({
              data(d) {
                d.row = row
              },
            }),
          },
        })
        let first
        const go = (e, s) => {
          const copy = phase === 'event' ? a.on.GO(e, s) : a.answers.GO(e, s)
          first = b.on.GO(e, s).data.row.n
          if (result === 'original') return phase === 'event' ? plan : reply
          return result === 'copy' ? copy : { ...copy }
        }
        const h = sys.start('doc', state()({ data, on: { GO: go }, answers: { GO: go } }))
        if (phase === 'event') await sys.send(h, { type: 'GO' })
        else assert.equal((await sys.ask(h, 'GO')).value, 1)
        assert.deepEqual([first, sys.read(h).data.row?.n, reads], [1, 2, 2])
      })
    }

  for (const where of ['change', 'helper', 'payload', 'destination']) {
    check('closed scope / ' + where, async (sys) => {
      let attempts = 0,
        traps = 0
      const build = defineNet({
        resolve(name) {
          if (name === 'missing') {
            attempts++
            throw Error('missing')
          }
          return name
        },
      }).state()
      const h = sys.start(
        'doc',
        build({
          data: { n: 0 },
          answers: {
            GO(_, scope) {
              const trap = () => {
                traps++
                try {
                  scope.tell('missing', { type: 'BAD' })
                } catch {}
              }
              const watch = (obj) =>
                new Proxy(obj, {
                  ownKeys(target) {
                    trap()
                    return Reflect.ownKeys(target)
                  },
                })
              const change = { data: { n: 1 } }
              if (where === 'change') return answered(1, watch(change))
              if (where === 'helper') return watch(answered(1, change))
              if (where === 'payload') return answered(watch({ id: 1 }), change)
              return answered(1, {
                get at() {
                  trap()
                  return undefined
                },
                ...change,
              })
            },
          },
        }),
      )
      const reply = await sys.ask(h, 'GO')
      assert.equal(reply.ok, true)
      assert.equal(sys.read(h).data.n, 1)
      assert.equal(traps, 1)
      assert.equal(attempts, 0, 'a returned scope must fail before resolving a name')
    })
  }

  for (const phase of ['event', 'answer']) {
    check('only the draft callback can use the scope while making a direct edit / ' + phase, async (sys) => {
      const data = { seen: [] }
      let reads = 0
      const change = (scope) => ({
        data() {
          scope.raise({ type: 'HIT', from: 'draft' })
        },
      })
      const inner = state()({
        data,
        on: { GO: (_, scope) => change(scope) },
        answers: { GO: (_, scope) => answered(1, change(scope)) },
      })
      const go = (e, scope) => {
        const watched = new Proxy(data, {
          ownKeys(target) {
            reads++
            try {
              scope.raise({ type: 'HIT', from: 'inspection' })
            } catch {}
            return Reflect.ownKeys(target)
          },
        })
        const call = phase === 'event' ? inner.on : inner.answers
        return call.GO(e, { ...scope, data: watched })
      }
      const h = sys.start(
        'doc',
        state()({
          data,
          on: { GO: go },
          answers: { GO: go },
          internal: { HIT: ({ from }, { data }) => ({ data: { seen: [...data.seen, from] } }) },
        }),
      )
      if (phase === 'event') await sys.send(h, { type: 'GO' })
      else assert.equal((await sys.ask(h, 'GO')).value, 1)
      assert.ok(reads > 0)
      assert.deepEqual(sys.read(h).data.seen, ['draft'])
    })

    check('spreading a computed destination closes the scope only for the getter / ' + phase, async (sys) => {
      const data = { n: 0, seen: [] }
      let reads = 0
      const change = (scope) => ({
        get at() {
          reads++
          try {
            scope.raise({ type: 'HIT', from: 'getter' })
          } catch {}
          return undefined
        },
        data(d) {
          scope.raise({ type: 'HIT', from: 'draft' })
          d.n++
        },
      })
      const inner = state()({
        data,
        on: { GO: (_, scope) => change(scope) },
        answers: { GO: (_, scope) => answered(1, change(scope)) },
      })
      const go = (e, scope) => {
        const copy = phase === 'event' ? inner.on.GO(e, scope) : inner.answers.GO(e, scope).next
        const next = { ...copy }
        scope.raise({ type: 'HIT', from: 'handler' })
        return phase === 'event' ? next : answered(1, next)
      }
      const h = sys.start(
        'doc',
        state()({
          data,
          on: { GO: go },
          answers: { GO: go },
          internal: { HIT: ({ from }, { data }) => ({ data: { seen: [...data.seen, from] } }) },
        }),
      )
      if (phase === 'event') await sys.send(h, { type: 'GO' })
      else assert.equal((await sys.ask(h, 'GO')).value, 1)
      assert.equal(reads, 1)
      assert.deepEqual(sys.read(h).data, { n: 1, seen: ['draft', 'handler'] })
    })
  }
}
