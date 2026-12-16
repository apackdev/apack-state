import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

// holds: package.transact-wraps-step
test('a stale transaction wrapper cannot silently disappear from shared options', () => {
  const options = { name: 'editor', transact: (run) => run() }
  assert.throws(() => system(options), /transact.*volatile/)
  assert.throws(() => system(Object.create(options)), /transact.*volatile/)
})

function manualStore(withSync = true) {
  let commit = 0,
    durable = 0,
    watcher
  const targets = []
  const store = {
    watermark: true,
    committed: () => commit,
    durable: () => durable,
    step: (run) => {
      run((handler) => handler())
      return { kind: 'committed', commit: ++commit }
    },
    watch: (told) => {
      watcher = told
      return () => {}
    },
    ...(withSync
      ? {
          sync: (target) => {
            targets.push(target)
          },
        }
      : {}),
  }
  return {
    store,
    targets,
    flush: (to = commit) => {
      durable = to
      watcher.durable(to)
    },
  }
}

for (const withSync of [true, false]) {
  // holds: gate.sync-bounds
  test('stop obeys softMs ' + (withSync ? 'across sync requests' : 'on a watcher-only store'), async (t) => {
    const { store, targets, flush } = manualStore(withSync)
    const clock = manualClock()
    const sys = system({ store, clock, sync: { softMs: 100, hardMs: 300 } })
    t.after(() => sys.close())
    sys.start('s', state()({ data: { n: 0 } }))
    let stopped = false
    void sys.stop().then(() => {
      stopped = true
    })
    clock.advance(90)
    if (withSync) {
      flush(1)
      assert.deepEqual(targets, [1, 2])
    }
    clock.advance(9)
    assert.equal(sys.closed(), false)
    clock.advance(1)
    await nextTurn()
    assert.ok(stopped, 'still waiting at t=' + clock.now() + ', active timers=' + clock.pending())
  })
}
