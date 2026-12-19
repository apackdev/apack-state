import assert from 'node:assert/strict'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

function inspect(payload, visit) {
  return new Proxy(payload, {
    ownKeys(target) {
      visit()
      return Reflect.ownKeys(target)
    },
  })
}

function caller(sys, invoke) {
  return sys.start(
    'caller',
    state()({
      data: { seen: [] },
      on: {
        RUN(_, scope) {
          invoke(scope)
          scope.raise({ type: 'HIT', from: 'restored' })
        },
        EVENT() {},
      },
      answers: { GET: () => 42 },
      internal: { HIT: ({ from }, { data }) => ({ data: { seen: [...data.seen, from] } }) },
    }),
  )
}

function attempt(scope, from) {
  try {
    scope.raise({ type: 'HIT', from })
  } catch {}
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  function system(t, { engine = kernel, ...options } = {}) {
    const defects = []
    const sys = runtime(engine)({ clock: manualClock(), onDefect: (d) => defects.push(d.message), ...options })
    t.after(() => {
      sys.close()
      assert.deepEqual(defects, [])
    })
    return sys
  }

  test(`${name} / nested host capture, publication, work and cleanup cannot use the caller's scope`, async (t) => {
    const sys = system(t)
    const other = system(t)
    let outer, pending
    const visited = []
    function attempt(from) {
      if (!outer) return
      visited.push(from)
      try {
        outer.raise({ type: 'HIT', from })
      } catch {}
    }
    const inner = other.start(
      'inner',
      state()({
        data: { n: 0 },
        on: {
          START(_, scope) {
            attempt('handler')
            scope.call('go')
            return { data: { n: 1 } }
          },
        },
        calls: {
          go: {
            kind: 'single',
            work(_, { defer }) {
              attempt('work')
              defer(() => attempt('cleanup'))
              return 1
            },
          },
        },
      }),
    )
    other.subscribe(() => attempt('subscriber'))
    const h = caller(sys, (scope) => {
      outer = scope
      pending = other.send(
        inner,
        inspect({ type: 'START' }, () => attempt('capture')),
      )
      outer = undefined
    })
    await sys.send(h, { type: 'RUN' })
    await pending
    await other.settled()
    assert.deepEqual(visited.sort(), ['capture', 'cleanup', 'handler', 'subscriber', 'work'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / direct calls from another system's work inspect their own sources`, async (t) => {
    const sys = system(t)
    const other = system(t)
    const source = { n: 1 }
    const base = state()({
      data: { row: null },
      on: {
        GO: () => ({
          data(d) {
            d.row = source
          },
        }),
      },
    })
    const read = () => base.on.GO({ type: 'GO' }, { data: { row: null } }).data.row.n
    const inner = other.start(
      'inner',
      state()({
        answers: {
          GET: {
            work() {
              const first = read()
              source.n++
              return [first, read()]
            },
          },
        },
      }),
    )
    let reply
    const h = caller(sys, () => {
      reply = other.ask(inner, 'GET')
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(await reply, { ok: true, value: [1, 2] })
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / a busy host isolates immediate capture of queued sends and asks`, async (t) => {
    const sys = system(t)
    const visited = []
    let send, reply
    const h = caller(sys, (scope) => {
      function attempt(from) {
        visited.push(from)
        try {
          scope.raise({ type: 'HIT', from })
        } catch {}
      }
      send = sys.send(
        h,
        inspect({ type: 'EVENT' }, () => attempt('send')),
      )
      reply = sys.ask(
        h,
        'GET',
        inspect({ n: 1 }, () => attempt('ask')),
      )
    })
    await sys.send(h, { type: 'RUN' })
    await send
    assert.deepEqual(await reply, { ok: true, value: 42 })
    assert.deepEqual(visited, ['send', 'ask'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / the scheduler job and its landing both suspend the caller through the idle check`, async (t) => {
    const sys = system(t)
    let outer, launch
    const other = system(t, {
      calls(_kind, _id, job, land) {
        launch = () => land({ ok: true, value: job() })
      },
      engine: {
        ...kernel,
        idle(config) {
          if (outer) attempt(outer, 'idle')
          return kernel.idle(config)
        },
      },
    })
    const inner = other.start(
      'inner',
      state()({
        answers: {
          GET: {
            work() {
              attempt(outer, 'deferred job')
              return 42
            },
          },
        },
      }),
    )
    const reply = other.ask(inner, 'GET')
    const h = caller(sys, (scope) => {
      outer = scope
      launch()
      outer = undefined
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(await reply, { ok: true, value: 42 })
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / subscribing after close calls the listener immediately outside the handler`, async (t) => {
    const sys = system(t)
    const other = system(t)
    other.close('ended')
    let closed
    const h = caller(sys, (scope) => {
      other.onClose((why) => {
        closed = why
        attempt(scope, 'closed')
      })
    })
    await sys.send(h, { type: 'RUN' })
    assert.equal(closed, 'ended')
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / an unknown address isolates event inspection and defect reporting`, async (t) => {
    const sys = system(t)
    let outer, pending
    const visited = []
    const other = system(t, {
      onDefect() {
        visited.push('defect')
        attempt(outer, 'defect')
      },
    })
    const h = caller(sys, (scope) => {
      outer = scope
      const event = new Proxy(
        { type: 'GO' },
        {
          getOwnPropertyDescriptor(target, key) {
            visited.push(key)
            attempt(scope, 'descriptor')
            return Reflect.getOwnPropertyDescriptor(target, key)
          },
        },
      )
      pending = other.send(other.at('missing'), event)
    })
    await sys.send(h, { type: 'RUN' })
    await pending
    assert.deepEqual(visited, ['type', 'defect'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / an ask isolates its handle and delivery options before admission`, async (t) => {
    const sys = system(t)
    const other = system(t)
    const inner = other.start('inner', state()({ answers: { GET: () => 42 } }))
    const visited = []
    let reply
    const h = caller(sys, (scope) => {
      const to = {
        get ref() {
          visited.push('ref')
          attempt(scope, 'ref')
          return inner.ref
        },
      }
      reply = other.ask(to, 'GET', {}, undefined, {
        get origin() {
          visited.push('origin')
          attempt(scope, 'origin')
          return undefined
        },
      })
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(await reply, { ok: true, value: 42 })
    assert.deepEqual(visited, ['ref', 'origin'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / a saved progress callback isolates frame scheduling and delivery`, async (t) => {
    const sys = system(t)
    let outer, progress, finish
    const updates = []
    const other = system(t, {
      frame(flush) {
        attempt(outer, 'frame')
        flush()
      },
    })
    const inner = other.start(
      'inner',
      state()({
        answers: {
          GET: {
            work(_, ctx) {
              progress = ctx.progress
              return new Promise((resolve) => {
                finish = resolve
              })
            },
          },
        },
      }),
    )
    const reply = other.ask(inner, 'GET', {}, (batch) => {
      updates.push(...batch)
      attempt(outer, 'delivery')
    })
    const h = caller(sys, (scope) => {
      outer = scope
      progress(1)
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(updates, [1])
    finish(42)
    assert.deepEqual(await reply, { ok: true, value: 42 })
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(`${name} / a throwing nested host turn restores the caller's scope`, async (t) => {
    const sys = system(t)
    const failure = new Error('idle failed')
    let outer, caught
    const other = system(t, {
      engine: {
        ...kernel,
        idle(config) {
          if (!outer) return kernel.idle(config)
          attempt(outer, 'idle')
          throw failure
        },
      },
    })
    const h = caller(sys, (scope) => {
      outer = scope
      try {
        other.start('inner', state()({ data: { n: 1 } }))
      } catch (error) {
        caught = error
      } finally {
        outer = undefined
      }
    })
    await sys.send(h, { type: 'RUN' })
    assert.equal(caught, failure)
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(name + ' / a saved work ask and snapshot reader use their own context', async (t) => {
    const sys = system(t)
    let outer, ask, finish, remote
    const visited = []
    function visit(key) {
      if (!outer) return
      visited.push(key)
      attempt(outer, key)
    }
    const other = system(t, {
      engine: {
        ...kernel,
        snapshot(config) {
          visit('snapshot')
          return kernel.snapshot(config)
        },
      },
    })
    other.attach({
      ask(_to, _name, _args, _progress, done) {
        visit('peer')
        done({ ok: true, value: 42 })
        return () => {}
      },
    })
    const inner = other.start(
      'inner',
      state()({
        answers: {
          GET: {
            work(_, ctx) {
              ask = ctx.ask
              return new Promise((resolve) => {
                finish = resolve
              })
            },
          },
        },
      }),
    )
    const reply = other.ask(inner, 'GET')
    const h = caller(sys, (scope) => {
      outer = scope
      other.snapshot()
      remote = ask(
        {
          get peer() {
            visit('target')
            return 'remote'
          },
        },
        'GET',
      )
      outer = undefined
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(await remote, { ok: true, value: 42 })
    finish(1)
    await reply
    assert.deepEqual(visited, ['snapshot', 'target', 'peer'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(name + ' / late cleanup and retained peer callbacks stay outside the handler', async (t) => {
    const sys = system(t)
    const other = system(t)
    const visited = []
    let outer, report, complete, defer, finish
    const visit = (key) => {
      visited.push(key)
      attempt(outer, key)
    }
    other.attach({
      ask(_to, _name, _args, progress, done) {
        report = progress
        complete = done
        return () => {}
      },
    })
    const inner = other.start(
      'inner',
      state()({
        answers: {
          FIRST: {
            work(_, ctx) {
              defer = ctx.defer
              return 1
            },
          },
          GET: {
            work(_, ctx) {
              void ctx.ask({ peer: 'remote' }, 'GET', {}, () => visit('progress'))
              return new Promise((resolve) => {
                finish = resolve
              })
            },
          },
        },
      }),
    )
    await other.ask(inner, 'FIRST')
    const reply = other.ask(inner, 'GET')
    const h = caller(sys, (scope) => {
      outer = scope
      defer(() => visit('cleanup'))
      report([1])
      complete(
        new Proxy(
          { ok: true, value: 1 },
          {
            get(target, key) {
              if (key === 'then') visit('reply')
              return Reflect.get(target, key)
            },
          },
        ),
      )
    })
    await sys.send(h, { type: 'RUN' })
    finish(2)
    await reply
    assert.deepEqual(visited, ['cleanup', 'progress', 'reply'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(name + ' / peer registration, view updates and disposal run outside the handler', async (t) => {
    const sys = system(t)
    let outer, publish
    const visited = []
    const other = system(t, {
      engine: {
        ...kernel,
        read(...args) {
          if (outer) {
            visited.push('read')
            attempt(outer, 'read')
          }
          return kernel.read(...args)
        },
      },
      views(_feature, _view, _args, rows) {
        publish = rows
        return () => {
          visited.push('dispose')
          attempt(outer, 'dispose')
        }
      },
    })
    const dispose = other.port.follow('remote', 'items', {}, (rows) => {
      visited.push(rows[0])
      attempt(outer, 'rows')
    })
    const h = caller(sys, (scope) => {
      outer = scope
      other.peer('remote', () => {})
      publish(['rows'])
      dispose()
      outer = undefined
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(visited, ['read', 'rows', 'dispose'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })
}
