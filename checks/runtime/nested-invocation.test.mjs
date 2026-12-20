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

function askWork(sys, work) {
  const job = sys.start('job', state()({ answers: { GET: { work } } }))
  return sys.ask(job, 'GET')
}

function sourceReader() {
  const source = { n: 1 }
  const data = { row: null }
  const base = state()({
    data,
    on: {
      COPY: () => ({
        data(d) {
          d.row = source
        },
      }),
    },
  })
  const read = () => base.on.COPY({ type: 'COPY' }, { data }).data.row.n
  return () => {
    const first = read()
    source.n++
    return [first, read()]
  }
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
    const inner = other.start('inner', state()({ answers: { GET: { work: sourceReader() } } }))
    let reply
    const h = caller(sys, () => {
      reply = other.ask(inner, 'GET')
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(await reply, { ok: true, value: [1, 2] })
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  for (const pending of ['work', 'cleanup'])
    for (const settled of ['fulfilled', 'rejected', 'nested'])
      test(`${name} / retained ${pending} continuation stays isolated when ${settled}`, async (t) => {
        const sys = system(t)
        const other = system(t)
        const readTwice = sourceReader()
        let settle, outer
        const seen = []
        const later = {
          // oxlint-disable-next-line unicorn/no-thenable
          then(resolve, reject) {
            settle = () => {
              if (settled === 'rejected') return reject(Error('rejected'))
              if (settled === 'fulfilled') return resolve(42)
              resolve({
                // oxlint-disable-next-line unicorn/no-thenable
                get then() {
                  attempt(outer, 'getter')
                  return (finish) => {
                    attempt(outer, 'nested')
                    finish(42)
                  }
                },
              })
            }
          },
        }
        const reply = askWork(other, (_, { defer }) => {
          defer(() => {
            attempt(outer, 'cleanup')
            seen.push(...readTwice())
          })
          if (pending === 'work') return later
          defer(() => later)
          return 42
        })
        const h = caller(sys, (scope) => {
          outer = scope
          settle()
          seen.push('returned')
        })
        await sys.send(h, { type: 'RUN' })
        assert.deepEqual(
          await reply,
          settled === 'rejected'
            ? { ok: false, failure: { kind: 'failed', message: 'rejected' } }
            : { ok: true, value: 42 },
        )
        assert.deepEqual(seen, [1, 2, 'returned'])
        assert.deepEqual(sys.read(h).data.seen, ['restored'])
      })

  test(name + ' / a direct work call suspends the handler through its cleanup', async (t) => {
    const sys = system(t)
    const other = system(t)
    let saved, outer
    const inner = state()({
      run: {
        work(_, { defer }) {
          attempt(outer, 'work')
          defer(() => attempt(outer, 'cleanup'))
          return 42
        },
      },
    })
    await askWork(other, (_, scope) => {
      saved = scope
    })
    let result
    const h = caller(sys, (scope) => {
      outer = scope
      result = inner.run.work({}, saved)
    })
    await sys.send(h, { type: 'RUN' })
    assert.equal(result, 42)
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  test(name + ' / a joined work signal can abort synchronously in another handler', async (t) => {
    const sys = system(t)
    const other = system(t)
    const controller = new AbortController()
    const pending = Promise.withResolvers()
    let outer
    const seen = []
    const inner = state()({
      run: {
        work(_, { defer }) {
          defer(() => {
            seen.push('cleanup')
            attempt(outer, 'abort')
          })
          return pending.promise
        },
      },
    })
    const reply = askWork(other, (input, scope) => inner.run.work(input, { ...scope, signal: controller.signal }))
    const h = caller(sys, (scope) => {
      outer = scope
      controller.abort()
      seen.push('returned')
    })
    await sys.send(h, { type: 'RUN' })
    pending.resolve(42)
    assert.deepEqual(await reply, { ok: true, value: 42 })
    assert.deepEqual(seen, ['cleanup', 'returned'])
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  for (const status of ['fulfilled', 'rejected'])
    test(`${name} / a late listener on ${status} work runs outside the handler`, async (t) => {
      const sys = system(t)
      const other = system(t)
      const inner = state()({
        run: {
          async work() {
            if (status === 'rejected') throw Error('rejected')
            return 42
          },
        },
      })
      let later
      const reply = await askWork(other, (input, scope) => {
        later = inner.run.work(input, scope)
        return later
      })
      assert.equal(reply.ok, status === 'fulfilled')
      const seen = []
      const h = caller(sys, (scope) => {
        const observe = () => {
          seen.push('listener')
          attempt(scope, 'late')
        }
        if (status === 'rejected') later.catch(observe)
        else later.then(observe)
        seen.push('returned')
      })
      await sys.send(h, { type: 'RUN' })
      assert.deepEqual(seen, ['listener', 'returned'])
      assert.deepEqual(sys.read(h).data.seen, ['restored'])
    })

  test(name + ' / immediate scheduler delivery suspends the launching handler', async (t) => {
    const sys = system(t)
    let outer, launch
    const other = system(t, {
      calls(_kind, _id, job, land) {
        launch = () =>
          job().then((value) => {
            attempt(outer, 'delivered')
            land({ ok: true, value })
          })
      },
    })
    const reply = askWork(other, () => ({
      // oxlint-disable-next-line unicorn/no-thenable
      then: (resolve) => resolve(42),
    }))
    const h = caller(sys, (scope) => {
      outer = scope
      launch()
    })
    await sys.send(h, { type: 'RUN' })
    assert.deepEqual(await reply, { ok: true, value: 42 })
    assert.deepEqual(sys.read(h).data.seen, ['restored'])
  })

  for (const report of ['durable', 'lost'])
    test(`${name} / ${report} verifies the watermark outside the notifying handler`, async (t) => {
      let outer, notify
      let commit = 0
      const visited = []
      const defects = []
      const sys = system(t)
      const other = system(t, {
        onDefect: (d) => defects.push(d.message),
        store: {
          watermark: true,
          committed() {
            if (outer) {
              visited.push(commit)
              attempt(outer, 'committed')
            }
            return commit
          },
          durable: () => commit,
          watch(told) {
            notify = told
            return () => {}
          },
          step(run) {
            run((unit) => unit())
            return { kind: 'committed', commit: ++commit }
          },
        },
      })
      other.start('job', state()({ data: { n: 0 } }))
      const h = caller(sys, (scope) => {
        outer = scope
        if (report === 'lost') notify.lost(++commit, 'later commits lost')
        else notify.durable(commit)
        outer = undefined
      })
      await sys.send(h, { type: 'RUN' })
      assert.deepEqual(visited, [commit])
      assert.equal(defects.length, report === 'lost' ? 1 : 0)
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
