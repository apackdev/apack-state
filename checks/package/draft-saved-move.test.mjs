import assert from 'node:assert/strict'
import { test } from 'node:test'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { answered, prepared, state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

function shape(on) {
  return { data: { n: 0 }, initial: 'a', states: { a: { data: { temp: 0 }, on }, b: {}, c: {} } }
}

const move = state()(
  shape({
    GO: () => ({
      at: 'b',
      data(d) {
        d.n++
        d.temp++
      },
    }),
  }),
).states.a.on.GO

async function checkMove(t, kernel, outer, via, phase, edit) {
  const defects = []
  const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  t.after(() => sys.close())
  let next
  let reads = 0
  let launches = 0
  const run = () => {
    if (edit === 'update') next.data.n = 9
    if (edit === 'add') next.data.other = 1
    if (edit === 'getter') Object.defineProperty(next.data, 'other', { enumerable: true, get: () => ++reads })
    if (edit === 'spread') next.data = { ...next.data }
    if (edit === 'retarget') next.at = 'c'
    if (edit === 'cancel') next.at = undefined
    if (phase === 'event') return next
    return phase === 'prepare' ? prepared(7, next) : answered(7, next)
  }
  const on = {
    SAVE: (_, s) => {
      next = move({ type: 'GO' }, s)
    },
  }
  const def = shape(on)
  // A prepare that moves must keep its answering state active.
  if (phase === 'event') on.GO = run
  else def.answers = { GO: phase === 'answer' ? run : { [phase]: run, work: () => ++launches } }
  const h = sys.start('doc', outer === 'raw' ? define(def) : state()(def))
  if (via === 'saved') await sys.send(h, { type: 'SAVE' })
  else next = move({ type: 'GO' }, sys.read(h))
  assert.deepEqual(next.data, { n: 1, temp: 1 })

  const reply = phase === 'event' ? await sys.send(h, { type: 'GO' }) : await sys.ask(h, 'GO')
  const { at, data } = sys.read(h)
  // Only the typed handler may choose a new destination for the patch.
  const added = edit === 'add' || edit === 'getter'
  const invalid = added || edit === 'spread' || (outer === 'raw' && edit === 'retarget')
  assert.equal(reads, 0)
  assert.equal(launches, phase === 'done' || (phase === 'prepare' && !invalid) ? 1 : 0)
  if (phase !== 'event') assert.equal(reply.ok, !invalid)
  if (invalid) {
    assert.equal(defects.length, 1)
    assert.match(defects[0], added ? /other/ : /field temp/)
    assert.deepEqual([at, data], ['a', { n: 0, temp: 0 }])
  } else {
    assert.deepEqual(defects, [])
    if (edit === 'cancel') assert.deepEqual([at, data], ['a', { n: 1, temp: 1 }])
    else assert.deepEqual([at, data], [edit === 'retarget' ? 'c' : 'b', { n: edit === 'update' ? 9 : 1 }])
  }
}

for (const [name, kernel] of Object.entries({ core, reference }))
  for (const outer of ['raw', 'typed'])
    for (const via of ['saved', 'standalone'])
      for (const phase of ['event', 'answer', 'prepare', 'done'])
        for (const edit of ['unchanged', 'update', 'add', 'getter', 'spread', 'retarget', 'cancel']) {
          const title = [name, 'saved draft move', outer, via, phase, edit].join(' / ')
          test(title, (t) => checkMove(t, kernel, outer, via, phase, edit))
        }
