import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state, answered, prepared } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

const forward = (result) => result
const spread = (result) => ({ ...result })
const increment = {
  data(d) {
    d.n++
  },
}

// The descriptor value identifies which read reached the payload and state.
function changingItem() {
  let count = 0
  const item = new Proxy(
    { data: { n: 0 } },
    {
      getOwnPropertyDescriptor(target, key) {
        const field = Reflect.getOwnPropertyDescriptor(target, key)
        if (key === 'data') field.value = { n: ++count }
        return field
      },
    },
  )
  return { item, reads: () => count }
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  for (const phase of ['answer', 'prepare']) {
    const label = name + ' / ' + phase + ' / '
    const helper = phase === 'answer' ? answered : prepared
    const workCount = Number(phase === 'prepare')
    async function run(t, give, wrappers) {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      let launches = 0
      function work(input) {
        launches++
        return input
      }
      const make = (fn) => state()({ data: { n: 0 }, answers: { GO: phase === 'answer' ? fn : { prepare: fn, work } } })
      let def = make(give)
      for (const wrap of wrappers) {
        const inner = phase === 'answer' ? def.answers.GO : def.answers.GO.prepare
        def = make((args, scope) => wrap(inner(args, scope)))
      }
      const h = sys.start('doc', def)
      const reply = await sys.ask(h, 'GO')
      return { reply, n: sys.read(h).data.n, launches, defects }
    }

    for (const depth of [1, 2, 3]) {
      for (const wrap of [forward, spread]) {
        const wrappers = Array(depth).fill(wrap)
        const route = label + wrap.name + ' x ' + depth
        test(route + ' rejects an unreadable payload before commit or work', async (t) => {
          let reads = 0
          const item = new Proxy(
            { v: 1 },
            {
              ownKeys(target) {
                if (++reads === 1) throw Error('unreadable')
                return Reflect.ownKeys(target)
              },
            },
          )
          const give = () => helper(item, increment)
          const { reply, n, launches, defects } = await run(t, give, wrappers)
          assert.deepEqual([reply.failure?.kind, n, launches, reads, defects.length], ['failed', 0, 0, 1, 1])
        })

        for (const via of ['own', 'inherited']) {
          test(route + ' reads a shared change field once / ' + via, async (t) => {
            const { item, reads } = changingItem()
            const give = () => helper(item, via === 'own' ? item : Object.create(item))
            const { reply, n, launches, defects } = await run(t, give, wrappers)
            assert.deepEqual([reply.value?.data.n, n, launches, reads(), defects], [1, 1, workCount, 1, []])
          })
        }
      }
    }

    test(label + 'forwarding keeps edits to both public copies', async (t) => {
      const give = () => helper({ x: 1 }, increment)
      const edit = (result) => {
        const payload = phase === 'answer' ? result.answer : result.input
        payload.x = 2
        result.next.data.n = 3
        return result
      }
      const { reply, n, launches, defects } = await run(t, give, [forward, edit, spread])
      assert.deepEqual([reply.value?.x, n, launches, defects], [2, 3, workCount, []])
    })

    for (const depth of [1, 2, 8]) {
      test(label + 'the last handler can install a new draft at depth ' + depth, async (t) => {
        const item = { data: { n: 1 } }
        const edit = (result) => {
          result.next.data = (d) => {
            d.n = 3
            item.data = { n: 77 }
          }
          return result
        }
        const { reply, n, launches, defects } = await run(t, () => helper(item, item), [
          ...Array(depth - 1).fill(forward),
          edit,
        ])
        assert.deepEqual([reply.value?.data.n, n, launches, defects], [77, 3, workCount, []])
      })
    }

    for (const last of [true, false])
      test(label + 'a new draft replaces the earlier observation, final=' + last, async (t) => {
        let reads = 0
        const item = new Proxy(
          { data: { n: 1 } },
          {
            ownKeys(target) {
              if (++reads === 2) throw Error('unreadable in the new draft')
              return Reflect.ownKeys(target)
            },
          },
        )
        const edit = (result) => {
          result.next.data = increment.data
          return result
        }
        const { reply, n, launches, defects } = await run(
          t,
          () => helper(item, item),
          last ? [spread, edit] : [edit, spread],
        )
        assert.deepEqual([reply.failure?.kind, n, launches, reads, defects.length], ['failed', 0, 0, 2, 1])
      })

    for (const kind of ['row', 'refusal', 'nested refusal'])
      for (const last of [true, false])
        test(label + 'a new draft cannot erase a retained failure in a ' + kind + ', final=' + last, async (t) => {
          let reads = 0
          const item = new Proxy(
            { n: 1 },
            {
              ownKeys(target) {
                if (++reads === 1) throw Error('failed')
                return Reflect.ownKeys(target)
              },
            },
          )
          const give = (_, scope) =>
            helper(
              kind === 'row' ? { item } : scope.refuse('deny', 'no', kind === 'refusal' ? item : { item }),
              increment,
            )
          const edit = (result) => {
            result.next.data = (d) => {
              d.n++
            }
            return result
          }
          const { reply, n, launches, defects } = await run(t, give, last ? [spread, edit] : [edit, spread])
          assert.deepEqual([reply.failure?.kind, n, launches, reads, defects.length], ['failed', 0, 0, 1, 1])
        })

    for (const repair of [false, true])
      test(label + 'a new draft keeps failed fields separate from a fresh alias, repair=' + repair, async (t) => {
        let reads = 0
        const item = new Proxy(
          { n: 1 },
          {
            ownKeys(target) {
              if (++reads === 1) throw Error('failed')
              return Reflect.ownKeys(target)
            },
          },
        )
        const give = () => helper({ item }, increment)
        const edit = (result) => {
          const piece = phase === 'answer' ? result.answer : result.input
          if (repair) piece.item = { n: 2 }
          return helper(
            { fresh: item, piece },
            {
              data(d) {
                d.n++
              },
            },
          )
        }
        const { reply, n, launches, defects } = await run(t, give, [edit, spread])
        if (repair)
          assert.deepEqual(
            [reply.value, n, launches, reads, defects],
            [{ fresh: { n: 1 }, piece: { item: { n: 2 } } }, 1, workCount, 2, []],
          )
        else assert.deepEqual([reply.failure?.kind, n, launches, reads, defects.length], ['failed', 0, 0, 2, 1])
      })
    test(label + 'a replacement payload reads the source anew beside the forwarded change', async (t) => {
      const { item, reads } = changingItem()
      const replace = (result) => helper({ item }, result.next)
      const { reply, n, launches, defects } = await run(t, () => helper(item, item), [spread, replace, forward])
      assert.deepEqual([reply.value?.item.data.n, n, launches, reads(), defects], [2, 1, workCount, 2, []])
    })

    test(label + 'discarding the change lets a new result read the same payload anew', async (t) => {
      const { item, reads } = changingItem()
      const replace = () => helper(item, { data: { n: 3 } })
      const { reply, n, launches, defects } = await run(t, () => helper(item, item), [spread, replace, forward])
      assert.deepEqual([reply.value?.data.n, n, launches, reads(), defects], [2, 3, workCount, 2, []])
    })
  }
}
