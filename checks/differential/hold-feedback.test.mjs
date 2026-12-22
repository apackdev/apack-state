import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { resourceContext } from '../../host/resource-context.ts'
import { state, system } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

// oxlint-disable-next-line unicorn/no-thenable -- model a user thenable that resumes in another task
const thenable = (then) => ({ then })
const clock = { now: () => 0, after: () => () => {} }

for (const [name, start] of Object.entries({ core: system, reference: runtime(reference) })) {
  const run = (t, holds, extra = {}) => {
    const defects = []
    const sys = start({ clock, onDefect: ({ message }) => defects.push(message) })
    t.after(() => sys.close())
    const handle = sys.start(
      's',
      state()({
        data: { a: 0, b: 0 },
        holds,
        ...extra,
        on: { SET: ({ value }) => ({ data: { a: value } }), ...extra.on },
        internal: {
          A: (_, { data }) => ({ data: { a: data.a + 1 } }),
          B: (_, { data }) => ({ data: { b: data.b + 1 } }),
        },
      }),
    )
    return { sys, handle, defects }
  }

  for (const via of ['update report', 'acquired emitter']) {
    for (const timing of ['synchronously', 'after await']) {
      test(`${name}: two updates feeding each other ${timing} via the ${via} stop at one circle`, async (t) => {
        const calls = []
        const changing = (key, other) => ({
          from: [key],
          args: (d) => d[key],
          acquire(_, { report }) {
            return { emit: () => report({ type: other }) }
          },
          update(held, value, { report }) {
            calls.push(key + value)
            // Bound a broken loop and leave the independent edit to 3 quiet.
            if (value >= 3) return
            const send = () => (via === 'update report' ? report({ type: other }) : held.emit())
            if (timing === 'synchronously') return send()
            return (async () => {
              await turn()
              send()
            })()
          },
          release() {},
        })
        const { sys, handle, defects } = run(t, (hold) => ({
          a: hold(changing('a', 'B')),
          b: hold(changing('b', 'A')),
        }))
        await sys.settled()
        await sys.send(handle, { type: 'SET', value: 1 })
        await sys.settled()
        assert.deepEqual(calls, ['a1', 'b1'])
        assert.deepEqual(sys.read(handle).data, { a: 2, b: 1 })
        assert.equal(defects.length, 1)
        assert.match(defects[0], /circle/)

        await sys.send(handle, { type: 'SET', value: 3 })
        await sys.settled()
        assert.deepEqual(calls, ['a1', 'b1', 'a3'])
        assert.equal(defects.length, 1)
        await sys.stop(handle)
      })
    }
  }

  for (const mode of ['nested thenable', 'then getter', 'postponed listener']) {
    test(`${name}: an acquired listener keeps its cause through a ${mode}`, async (t) => {
      const resume = Promise.withResolvers()
      const calls = []
      const postponed = mode === 'postponed listener'
      const { sys, handle, defects } = run(
        t,
        (hold) => ({
          a: hold({
            from: ['a'],
            args: (d) => d.a,
            acquire() {},
            update(_, value, { report }) {
              calls.push('a' + value)
              if (value === 1) report({ type: 'B' })
            },
            release() {},
          }),
          b: hold({
            from: ['b'],
            args: (d) => d.b,
            acquire(_, { report }) {
              return () => report({ type: 'A' })
            },
            update(emit, value) {
              calls.push('b' + value)
              if (value !== 1) return
              if (postponed) return emit()
              return thenable((resolve) =>
                resume.resolve(() =>
                  resolve(
                    mode === 'nested thenable'
                      ? thenable((done) => {
                          emit()
                          done()
                        })
                      : {
                          // oxlint-disable-next-line unicorn/no-thenable -- the lookup itself emits
                          get then() {
                            emit()
                            return undefined
                          },
                        },
                  ),
                ),
              )
            },
            release() {},
          }),
        }),
        postponed
          ? {
              initial: 'waiting',
              states: { waiting: { postpones: ['A'] }, ready: {} },
              on: { REPLACE: () => ({ data: { b: 2 } }), RESUME: () => ({ at: 'ready' }) },
            }
          : {},
      )
      await sys.settled()
      await sys.send(handle, { type: 'SET', value: 1 })
      if (postponed) {
        await sys.settled()
        assert.equal(sys.read(handle).data.a, 1)
        await sys.send(handle, { type: 'REPLACE' })
        await sys.settled()
        await sys.send(handle, { type: 'RESUME' })
      } else (await resume.promise)()
      await sys.settled()
      assert.equal(sys.read(handle).data.a, 2)
      assert.deepEqual(calls, postponed ? ['a1', 'b1', 'b2'] : ['a1', 'b1'])
      assert.equal(defects.length, 1)
      assert.match(defects[0], /circle/)
      await sys.stop(handle)
    })
  }

  for (const phase of ['acquire', 'update', 'release', 'retirement']) {
    for (const async of phase === 'retirement' ? [false] : [false, true]) {
      test(`${name}: ${async ? 'async ' : ''}${phase} feeds back through another hold's listener`, async (t) => {
        const bus = new EventEmitter()
        const calls = []
        const emit = (value) => {
          if (!value) return
          calls.push(value)
          if (value >= 4) return // Bound a regression.
          const notify = () => {
            bus.emit('changed')
          }
          return async ? turn().then(notify) : notify()
        }
        const { sys, handle, defects } = run(t, (hold) => ({
          sender: hold({
            from: ['a'],
            args: (d) => d.a,
            acquire:
              phase === 'acquire'
                ? emit
                : (value, { retiring }) => {
                    if (phase === 'retirement') retiring.addEventListener('abort', () => emit(value + 1))
                    return value
                  },
            ...(phase === 'update' && { update: (_, value) => emit(value) }),
            release(held) {
              if (phase === 'release') return emit(held + 1)
            },
          }),
          receiver: hold({
            acquire(_, { report }) {
              const listener = () => report({ type: 'A' })
              bus.on('changed', listener)
              return listener
            },
            release(listener) {
              bus.off('changed', listener)
            },
          }),
        }))
        await sys.settled()
        await sys.send(handle, { type: 'SET', value: 1 })
        await sys.settled()
        assert.deepEqual(calls, [1])
        assert.equal(sys.read(handle).data.a, 2)
        assert.equal(defects.length, 1)
        assert.match(defects[0], /circle/)
        await sys.stop(handle)
      })
    }
  }

  test(`${name}: replacement releases keep the triggering chain across two changes`, async (t) => {
    const calls = []
    let emit
    const replace = (key, type) => ({
      from: [key],
      args: (d) => d[key],
      acquire(value) {
        return value
      },
      async release(value) {
        calls.push(key + value)
        if (calls.length < 5) {
          await turn()
          emit({ type })
        }
      },
    })
    const { sys, handle, defects } = run(t, (hold) => ({
      left: hold(replace('a', 'B')),
      right: hold(replace('b', 'A')),
      receiver: hold({
        acquire(_, { report }) {
          emit = report
        },
        release() {},
      }),
    }))
    await sys.settled()
    await sys.send(handle, { type: 'SET', value: 1 })
    await sys.settled()
    assert.deepEqual(calls, ['a0', 'b0'])
    assert.equal(defects.length, 1)
    assert.match(defects[0], /circle/)
    await sys.stop(handle)
  })

  test(`${name}: a second update can own the listener invoked by the first`, async (t) => {
    const ready = Promise.withResolvers()
    const pending = Promise.withResolvers()
    const calls = []
    const { sys, handle, defects } = run(
      t,
      (hold) => ({
        sender: hold({
          from: ['a'],
          args: (d) => d.a,
          acquire() {},
          async update(_, value) {
            calls.push(value)
            const report = await ready.promise
            if (value < 4) report({ type: 'A' })
            pending.resolve()
          },
          release() {},
        }),
        receiver: hold({
          from: ['b'],
          args: (d) => d.b,
          acquire() {},
          update(_, value, { report }) {
            ready.resolve(report)
            return pending.promise
          },
          release() {},
        }),
      }),
      { on: { WAIT: () => ({ data: { b: 1 } }) } },
    )
    await sys.settled()
    await sys.send(handle, { type: 'WAIT' })
    await ready.promise
    await sys.send(handle, { type: 'SET', value: 1 })
    await sys.settled()
    assert.deepEqual(calls, [1])
    assert.equal(defects.length, 1)
    assert.match(defects[0], /circle/)
    await sys.stop(handle)
  })

  test(`${name}: equal hold and operation IDs in another host cannot extend the chain`, async (t) => {
    const pending = Promise.withResolvers()
    const ready = Promise.withResolvers()
    let notify
    const pair = (outer) =>
      run(t, (hold) => ({
        a: hold({
          from: ['a'],
          args: (d) => d.a,
          acquire() {},
          update(_, value) {
            if (outer) notify()
            else if (value === 1) {
              ready.resolve()
              return pending.promise
            }
          },
          release() {},
        }),
        listener: hold({
          acquire(_, { report }) {
            if (!outer) notify = () => report({ type: 'A' })
          },
          release() {},
        }),
      }))
    const inner = pair(false)
    const outer = pair(true)
    for (const { sys } of [inner, outer]) await sys.settled()
    await inner.sys.send(inner.handle, { type: 'SET', value: 1 })
    await ready.promise
    await outer.sys.send(outer.handle, { type: 'SET', value: 1 })
    await outer.sys.settled()
    pending.resolve()
    await inner.sys.settled()
    assert.equal(inner.sys.read(inner.handle).data.a, 2)
    assert.deepEqual(inner.defects, [])
    assert.deepEqual(outer.defects, [])
    for (const { sys, handle } of [inner, outer]) await sys.stop(handle)
  })

  for (const when of ['while pending', 'after settlement', 'in a callback scheduled by the settled update']) {
    test(`${name}: the acquired emitter can notify independently ${when}`, async (t) => {
      const ready = Promise.withResolvers()
      const pending = Promise.withResolvers()
      const later = Promise.withResolvers()
      const calls = []
      let notify, delivered
      const { sys, handle, defects } = run(t, (hold) => ({
        a: hold({
          from: ['a'],
          args: (d) => d.a,
          acquire() {},
          update(_, value, { report }) {
            calls.push(value)
            if (value === 1) report({ type: 'B' })
          },
          release() {},
        }),
        b: hold({
          from: ['b'],
          args: (d) => d.b,
          acquire(_, { report }) {
            notify = () => report({ type: 'A' })
          },
          update() {
            delivered = later.promise.then(notify)
            ready.resolve()
            return pending.promise
          },
          release() {},
        }),
      }))
      await sys.settled()
      await sys.send(handle, { type: 'SET', value: 1 })
      await ready.promise
      if (when === 'while pending') notify()
      pending.resolve()
      await sys.settled()
      if (when === 'after settlement') notify()
      if (when === 'in a callback scheduled by the settled update') {
        later.resolve()
        await delivered
      }
      await sys.settled()
      assert.deepEqual(sys.read(handle).data, { a: 2, b: 1 })
      assert.deepEqual(calls, [1, 2])
      assert.deepEqual(defects, [])
      await sys.stop(handle)
    })
  }
}

test('without async context, only a synchronous caller inherits a cause', async () => {
  for (const platform of [
    {},
    {
      get process() {
        throw new Error('denied')
      },
    },
  ]) {
    const context = resourceContext(platform)
    const outer = Symbol()
    const inner = Symbol()
    const waiting = context.run(outer, async () => {
      assert.throws(
        () =>
          context.run(inner, () => {
            assert.equal(context.get(), inner)
            throw new Error('adapter failed')
          }),
        /adapter failed/,
      )
      assert.equal(context.get(), outer)
      await turn()
      assert.equal(context.get(), undefined)
    })
    assert.equal(context.get(), undefined)
    await waiting
  }
})

test('incomplete async context shims leave the native context available', async () => {
  for (const AsyncContext of [
    { Variable: class {} },
    {
      get Variable() {
        throw new Error('denied')
      },
    },
  ]) {
    const context = resourceContext({ AsyncContext, process })
    const token = Symbol()
    await context.run(token, async () => {
      await turn()
      assert.equal(context.get(), token)
    })
    assert.equal(context.get(), undefined)
  }
})
