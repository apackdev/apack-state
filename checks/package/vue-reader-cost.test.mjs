import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import v8 from 'node:v8'
import vm from 'node:vm'
import { onEffectCleanup } from '@vue/reactivity'
import { createApp, effectScope, ref, watchSyncEffect } from 'vue'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { vueBinding } from '../../package/vue.ts'
import { untracked } from '../../package/vue-mirrors.ts'

// holds: package.binding-per-field
// Count allocations instead of timing a busy runner. A fresh process is
// important here. No earlier test may have mounted or disposed a reader.
for (const [mode, paths] of [
  ['effects-imported', ['kernel', 'host']],
  ['effects-mounted', ['direct', 'bound']],
]) {
  test(mode + ': a plain field update needs no new tracking effects or scopes after warmup', () => {
    const output = execFileSync(process.execPath, ['--expose-gc', 'tools/ownership-bench.mjs', mode, '.'], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      encoding: 'utf8',
    })
    const [info, ...records] = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(info.mode, mode)
    assert.deepEqual(
      records.map(({ kernel, path, count, effects, scopes }) => [kernel, path, count, effects, scopes]),
      ['core', 'reference'].flatMap((kernel) => paths.map((path) => [kernel, path, 100, 0, 0])),
    )
  })
}

test('a cleanup without a reactive dependency still runs before the next read', () => {
  const log = []
  for (const label of ['first', 'second']) {
    untracked(() => {
      log.push(label)
      onEffectCleanup(() => log.push('released ' + label))
    })
    assert.equal(log.at(-1), 'released ' + label)
  }
  assert.deepEqual(log, ['first', 'released first', 'second', 'released second'])
})

for (const fails of [false, true]) {
  test('a nested read releases both dependencies and restores its caller, throws=' + fails, () => {
    const first = ref(0),
      second = ref(0),
      caller = ref(0),
      nested = ref(0)
    const seen = []
    const scope = effectScope()
    const read = () =>
      untracked(() => {
        void first.value
        untracked(() => {
          void second.value
          if (fails) throw new Error('test failure')
        })
        void second.value
      })
    try {
      scope.run(() =>
        watchSyncEffect(() => {
          if (fails) assert.throws(read, /test failure/)
          else read()
          seen.push(caller.value)
        }),
      )
      // Watchers created in a trap still belong to their caller.
      scope.run(() => untracked(() => watchSyncEffect(() => seen.push('inner ' + nested.value))))
      assert.equal(first.dep.subs, undefined)
      assert.equal(second.dep.subs, undefined)
      first.value++
      second.value++
      caller.value++
      nested.value++
      assert.deepEqual(seen, [0, 'inner 0', 1, 'inner 1'])
    } finally {
      scope.stop()
    }
    nested.value++
    assert.equal(seen.length, 4)
  })
}

test('an idle reader cannot retain the previous callback or its data', async () => {
  v8.setFlagsFromString('--expose-gc')
  const gc = vm.runInNewContext('gc')
  function inspect(fails) {
    const row = { n: 42 }
    const read = () =>
      untracked(() => {
        if (fails) throw new Error('test failure')
        return row.n
      })
    if (fails) assert.throws(read, /test failure/)
    else assert.equal(read(), 42)
    return new WeakRef(row)
  }
  for (const fails of [false, true]) {
    const previous = inspect(fails)
    for (let i = 0; i < 6; i++) {
      await turn()
      gc()
    }
    assert.equal(previous.deref(), undefined)
  }
})

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ' / field readers skip key scans until a reader asks for keys', async (t) => {
    const sys = runtime(kernel)({ clock: manualClock() })
    t.after(() => sys.close())
    const def = state()({
      data: { n: 0 },
      initial: 'idle',
      on: { INC: (_, { data }) => ({ data: { n: data.n + 1 } }) },
      states: {
        idle: { on: { GO: () => ({ at: 'busy' }) } },
        busy: { data: { left: 1, right: 2 }, on: { SWAP: () => ({ at: 'swapped' }) } },
        swapped: { data: { right: 2, left: 1 }, on: { BACK: () => ({ at: 'idle' }) } },
      },
    })
    const h = sys.start('s', def)
    const scope = effectScope()
    t.after(() => scope.stop())
    const app = createApp({})
    const { provide, useState } = vueBinding()
    provide(app, sys)
    const bound = scope.run(() => app.runWithContext(() => useState('s')))
    const data = bound.state.value.data
    const seen = []
    scope.run(() => watchSyncEffect(() => void seen.push(data.n)))

    const previous = sys.read(h).data
    const keys = t.mock.method(Reflect, 'ownKeys')
    const sent = sys.send(h, { type: 'INC' })
    keys.mock.restore()
    await sent
    const current = sys.read(h).data
    const scans = keys.mock.calls.filter(({ arguments: [value] }) => value === previous || value === current)
    assert.equal(scans.length, 0, 'a field update should not enumerate the old or new data')

    await bound.send({ type: 'GO' })
    const orders = []
    scope.run(() => watchSyncEffect(() => void orders.push(Reflect.ownKeys(data))))
    await sys.send(h, { type: 'INC' })
    await bound.send({ type: 'SWAP' })
    await bound.send({ type: 'BACK' })
    await sys.send(h, { type: 'GO' })
    assert.deepEqual(orders, [['n', 'left', 'right'], ['n', 'right', 'left'], ['n'], ['n', 'left', 'right']])
    assert.deepEqual(seen, [0, 1, 2])
  })
}
