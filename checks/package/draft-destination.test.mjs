import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { answered, prepared, state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

const shape = (on) => ({
  data: { item: null },
  initial: 'a',
  states: { a: { data: { temp: 0 }, on }, b: {}, c: {} },
})

for (const [name, kernel] of Object.entries({ core, reference })) {
  function check(title, run) {
    test([name, 'computed draft destination', title].join(' / '), async (t) => {
      const defects = []
      const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
      t.after(() => sys.close())
      await run(sys, defects)
    })
  }

  for (const phase of ['event', 'answer', 'prepare', 'done', 'refusal'])
    for (const via of ['ordinary', 'composed', 'saved', 'raw saved']) {
      check([phase, via].join(' / '), async (sys, defects) => {
        const item = { n: 1 }
        let reads = 0
        let edits = 0
        let launches = 0
        let patch
        const move = (_, scope) => ({
          data(d) {
            edits++
            d.item = item
            d.temp = 2
          },
          get at() {
            reads++
            assert.throws(() => scope.raise({ type: 'LATE' }))
            item.n = 9
            // A late edit must not affect the captured data or payload.
            if (patch) {
              patch.data.item.n = 10
              delete patch.data.temp
            }
            return 'b'
          },
        })
        const inner = state()(shape({ GO: move })).states.a.on.GO
        const run = (e, scope) => {
          if (via === 'composed') patch = inner(e, scope)
          const next = patch ?? move(e, scope)
          assert.equal(reads, 0)
          if (phase === 'event') return next
          if (phase === 'refusal') return answered(scope.refuse('denied', 'no', { item }), next)
          const payload = patch ? patch.data : { item }
          return phase === 'prepare' ? prepared(payload, next) : answered(payload, next)
        }
        const on = {
          SAVE(e, scope) {
            patch = inner(e, scope)
          },
        }
        const def = shape(on)
        if (phase === 'event') on.GO = run
        else if (phase === 'answer' || phase === 'refusal') def.answers = { GO: run }
        else
          def.answers = {
            GO: {
              [phase]: run,
              work(input) {
                launches++
                return input
              },
            },
          }
        const h = sys.start('doc', via === 'raw saved' ? define(def) : state()(def))
        if (via.endsWith('saved')) await sys.send(h, { type: 'SAVE' })
        const reply = phase === 'event' ? await sys.send(h, { type: 'GO' }) : await sys.ask(h, 'GO')
        assert.deepEqual(defects, [])
        const { at, data } = sys.read(h)
        assert.deepEqual([at, data, reads, edits], ['b', { item: { n: 1 } }, 1, 1])
        assert.equal(launches, Number(phase === 'prepare' || phase === 'done'))
        if (phase === 'refusal') {
          assert.equal(reply.failure.kind, 'denied')
          assert.equal(reply.failure.item, data.item)
        } else if (phase !== 'event') {
          assert.equal(reply.value.item, data.item)
          if (patch) assert.equal(reply.value.temp, 2)
        }
      })
    }

  for (const edit of ['cancel', 'throw', 'add', 'spread', 'retarget', 'freeze']) {
    check(edit, async (sys, defects) => {
      let reads = 0
      const inner = state()(
        shape({
          GO: () => ({
            data(d) {
              d.item = 1
              d.temp++
            },
            get at() {
              reads++
              if (edit === 'throw') throw Error('destination failed')
              return edit === 'cancel' ? undefined : 'b'
            },
          }),
        }),
      ).states.a.on.GO
      const h = sys.start(
        'doc',
        state()(
          shape({
            GO(e, scope) {
              const next = inner(e, scope)
              if (edit === 'add') next.data.other = 1
              if (edit === 'spread') next.data = { ...next.data }
              if (edit === 'retarget') Object.defineProperty(next, 'at', { get: () => 'c' })
              if (edit === 'freeze') Object.freeze(next.data)
              return next
            },
          }),
        ),
      )
      await sys.send(h, { type: 'GO' })
      const { at, data } = sys.read(h)
      assert.equal(reads, edit === 'retarget' ? 0 : 1)
      if (['add', 'spread', 'throw'].includes(edit)) {
        assert.equal(defects.length, 1)
        assert.match(
          defects[0],
          edit === 'add' ? /field other/ : edit === 'spread' ? /field temp/ : /destination failed/,
        )
        assert.deepEqual([at, data], ['a', { item: null, temp: 0 }])
      } else {
        assert.deepEqual(defects, [])
        if (edit === 'cancel') assert.deepEqual([at, data], ['a', { item: 1, temp: 1 }])
        else assert.deepEqual([at, data], [edit === 'retarget' ? 'c' : 'b', { item: 1 }])
      }
    })
  }

  for (const via of ['forward', 'descriptors', 'spread', 'replace', 'add']) {
    check('raw through another handler / ' + via, async (sys, defects) => {
      let original = 0
      let replacement = 0
      const inner = state()(
        shape({
          GO: () => ({
            get at() {
              original++
              return 'b'
            },
            data(d) {
              d.item = 1
              d.temp++
            },
          }),
        }),
      ).states.a.on.GO
      const middle = state()(shape({ GO: (e, scope) => inner(e, scope) })).states.a.on.GO
      const h = sys.start(
        'doc',
        define(
          shape({
            GO(e, scope) {
              const next = middle(e, scope)
              if (via === 'spread') return { ...next }
              if (via === 'descriptors') return Object.defineProperties({}, Object.getOwnPropertyDescriptors(next))
              if (via === 'replace')
                Object.defineProperty(next, 'at', {
                  get() {
                    replacement++
                    return 'b'
                  },
                })
              if (via === 'add') next.data.extra = 4
              return next
            },
          }),
        ),
      )
      await sys.send(h, { type: 'GO' })
      assert.deepEqual([original, replacement], via === 'replace' ? [0, 1] : [1, 0])
      if (via === 'forward' || via === 'descriptors') {
        assert.deepEqual(defects, [])
        assert.equal(sys.read(h).at, 'b')
      } else {
        assert.equal(sys.read(h).at, 'a')
        assert.equal(defects.length, 1)
        assert.match(defects[0], via === 'add' ? /field extra/ : /field temp/)
      }
    })
  }

  check('a retained table does not keep the destination closure alive', async () => {
    const inner = state()(
      shape({
        GO: (_, scope) => ({
          get at() {
            return scope.data.temp ? 'a' : 'b'
          },
          data(d) {
            d.temp++
          },
        }),
      }),
    ).states.a.on.GO
    function save() {
      const scope = { data: { item: null, temp: 0 } }
      const next = inner({ type: 'GO' }, scope)
      return { table: next.data, previous: new WeakRef(scope.data) }
    }
    const { table, previous } = save()
    v8.setFlagsFromString('--expose-gc')
    const gc = vm.runInNewContext('gc')
    for (let i = 0; i < 6; i++) {
      await turn()
      gc()
    }
    assert.equal(previous.deref(), undefined)
    assert.equal(table.temp, 1)
  })

  check('an invalid value fails capture before the getter runs', async (sys, defects) => {
    let reads = 0
    const h = sys.start(
      'doc',
      state()(
        shape({
          GO: () => ({
            data(d) {
              d.temp = new Map()
            },
            get at() {
              reads++
              return 'b'
            },
          }),
        }),
      ),
    )
    await sys.send(h, { type: 'GO' })
    assert.equal(reads, 0)
    assert.equal(defects.length, 1)
    assert.match(defects[0], /temp.*Map/)
    assert.equal(sys.read(h).at, 'a')
  })
}
