import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { answered, defineNet, state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const inspect = (value, visit) =>
  new Proxy(value, {
    ownKeys(target) {
      visit()
      return Reflect.ownKeys(target)
    },
  })

for (const [name, kernel] of Object.entries({ core, reference })) {
  function open(t, clock = manualClock()) {
    const defects = []
    const sys = runtime(kernel)({ clock, onDefect: (d) => defects.push(d.message) })
    t.after(() => {
      sys.close()
      assert.deepEqual(defects, [])
    })
    return sys
  }

  for (const via of ['catch', 'then'])
    test(name + ' / a direct work call keeps its checked value through ' + via, async (t) => {
      const sys = open(t)
      let reads = 0
      const result = new Proxy(
        { n: 1 },
        {
          get(target, key) {
            if (key === 'then' && ++reads > 1) return (resolve) => resolve('converted')
            return Reflect.get(target, key)
          },
        },
      )
      const work = (_, { defer }) => {
        defer(async () => {})
        return result
      }
      const base = state()({ ...state()({ answers: { GET: { work } } }) })
      function read(input, ctx) {
        const pending = base.answers.GET.work(input, ctx)
        const passed = via === 'catch' ? pending.catch(() => 'caught') : pending.then(undefined, () => 'caught')
        return passed.then((value) => value.n)
      }
      const h = sys.start('doc', define({ answers: { GET: { work: read } } }))
      assert.deepEqual(await sys.ask(h, 'GET'), { ok: true, value: 1 })
      assert.equal(reads, 1)
    })

  // A callback reached from a second system must see the first handler's
  // scope suspended. It must become usable again as soon as the call returns.
  async function nested(t, setup) {
    const sys = open(t)
    const clock = manualClock()
    const other = open(t, clock)
    let outer
    const visits = []
    const inside = await setup(other, clock, (label) => {
      if (!outer) return
      visits.push(label)
      try {
        outer.raise({ type: 'HIT', label })
      } catch {}
    })
    const h = sys.start(
      'caller',
      state()({
        data: { seen: [] },
        on: {
          RUN(_, scope) {
            outer = scope
            inside()
            outer = undefined
            scope.raise({ type: 'HIT', label: 'restored' })
          },
        },
        internal: { HIT: ({ label }, { data }) => ({ data: { seen: [...data.seen, label] } }) },
      }),
    )
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
    return visits
  }

  for (const [build, make] of Object.entries({ state: state(), define })) {
    test(name + ' / nested read inspects a ' + build + ' handle outside the caller', async (t) => {
      let n
      const visits = await nested(t, (other, clock, visit) => {
        const h = other.start('inner', make({ data: { n: 1 } }))
        const handle = new Proxy(h, {
          get(target, key) {
            if (key === 'ref') visit('ref')
            return Reflect.get(target, key)
          },
        })
        return () => {
          n = other.read(handle).data.n
        }
      })
      assert.deepEqual(visits, ['ref'])
      assert.equal(n, 1)
    })

    test(name + ' / a saved ' + build + ' work ask isolates its target and arguments', async (t) => {
      const finish = Promise.withResolvers()
      const ready = Promise.withResolvers()
      let reply, remote
      const visits = await nested(t, async (other, clock, visit) => {
        other.attach({
          ask(_to, _name, args, _progress, done) {
            const fields = Object.keys(args)
            visit('port')
            done({ ok: true, value: fields })
            return () => {}
          },
        })
        function work(_, ctx) {
          ready.resolve(ctx.ask)
          return finish.promise
        }
        const h = other.start('inner', make({ answers: { GET: { work } } }))
        reply = other.ask(h, 'GET')
        const ask = await ready.promise
        return () => {
          const target = {
            get peer() {
              visit('target')
              return 'remote'
            },
          }
          remote = ask(
            target,
            'GET',
            inspect({ id: 42 }, () => visit('args')),
          )
        }
      })
      assert.deepEqual(await remote, { ok: true, value: ['id'] })
      finish.resolve(1)
      assert.deepEqual(await reply, { ok: true, value: 1 })
      assert.deepEqual(visits, ['target', 'args', 'port'])
    })
  }

  test(name + ' / advancing another clock isolates subscribers on the timer turn', async (t) => {
    const visits = await nested(t, async (other, clock, visit) => {
      other.start(
        'timer',
        state()({
          initial: 'armed',
          states: {
            armed: {
              entered: ({ arm }) => arm('t'),
              arms: { t: { after: 10, expired: () => ({ at: 'done' }) } },
            },
            done: {},
          },
        }),
      )
      await other.settled()
      other.subscribe(() => visit('subscriber'))
      return () => clock.advance(20)
    })
    assert.deepEqual(visits, ['subscriber'])
  })

  for (const build of ['state', 'define'])
    for (const at of ['change', 'data', 'draft row', 'returned row'])
      test(name + ' / ' + build + ' spreads a typed edit with a trap on the ' + at, async (t) => {
        const sys = open(t)
        const data = { row: null, hits: 0 }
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
        const names = []
        const make =
          build === 'define'
            ? define
            : defineNet({
                resolve(key) {
                  names.push(key)
                  return key
                },
              }).state()
        let traps = 0
        const h = sys.start(
          'doc',
          make({
            data,
            on: {
              GO(_, scope) {
                const trap = () => {
                  traps++
                  try {
                    scope.tell('missing', { type: 'BAD' })
                  } catch {}
                  try {
                    scope.raise({ type: 'HIT' })
                  } catch {}
                }
                const row = at === 'draft row' ? inspect({ n: 1 }, trap) : { n: 1 }
                const edit = inner.on.GO({ type: 'GO', row }, scope)
                if (at === 'change') return inspect({ ...edit }, trap)
                if (at === 'data') return { ...edit, data: inspect({ ...edit.data }, trap) }
                if (at === 'returned row') return { ...edit, data: { ...edit.data, row: inspect({ n: 2 }, trap) } }
                return { ...edit }
              },
            },
            internal: { HIT: () => ({ data: { hits: 1 } }) },
          }),
        )
        await sys.send(h, { type: 'GO' })
        assert.deepEqual(
          [traps, names, sys.read(h).data],
          [1, [], { row: { n: at === 'returned row' ? 2 : 1 }, hits: 0 }],
        )
      })

  for (const operation of ['read', 'forward'])
    for (const when of ['during inspection', 'after settlement'])
      test(name + ' / closed ' + operation + ' refuses before inspecting its target ' + when, async (t) => {
        const sys = open(t)
        const touched = []
        const build = defineNet({
          resolve(key) {
            touched.push(key)
            return key
          },
        }).state()
        const target = {
          get started() {
            touched.push('started')
            return 'doc'
          },
        }
        let saved
        const errors = []
        function attempt() {
          try {
            if (operation === 'read') saved.read(target)
            else saved.forward('missing')
          } catch (e) {
            errors.push(e.message)
          }
        }
        const h = sys.start(
          'doc',
          build({
            data: { n: 0 },
            answers: {
              GET(_, scope) {
                saved = scope
                const change = { data: { n: 1 } }
                return answered(1, when === 'during inspection' ? inspect(change, attempt) : change)
              },
            },
          }),
        )
        const reply = await sys.ask(h, 'GET')
        if (when === 'after settlement') attempt()
        assert.deepEqual(touched, [])
        assert.equal(errors.length, 1)
        assert.match(errors[0], /scope was used after/)
        assert.deepEqual(reply, { ok: true, value: 1 })
        assert.equal(sys.read(h).data.n, 1)
      })
}
