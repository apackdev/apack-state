// The exemplars on the reference: one test for each.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok } from 'node:assert'
import { test } from 'node:test'
import vm from 'node:vm'
import { workErrors } from '../work-errors.mjs'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { defineNet, state } from '../../door/index.ts'
import { actionsSurface } from '../../exemplars/actions.ts'
import { host } from '../../exemplars/host.ts'
import { exemplars } from '../../exemplars/index.ts'
import { reference } from '../../reference/index.ts'

test('there are exemplars, each with a name of its own', () => {
  ok(exemplars.length > 0)
  ok(new Set(exemplars.map(({ name }) => name)).size === exemplars.length)
})

for (const { name, run } of exemplars) test(name, () => run(reference))

// The host every exemplar runs on reaches a root as the system's host does (`handle.root-is-a-root`)
test('the host the exemplars run on asks a name of a net as a root, which a state another started does not answer', async () => {
  const h = host(reference)
  const kid = state()({ data: {}, answers: { GET: () => 'kid' } })
  h.start('p', state()({ data: {}, starts: (start) => ({ kid: start({ state: kid }) }) }))
  h.start('r', state()({ data: {}, answers: { GET: () => 'root' } }))
  const asking = (to) =>
    defineNet({ resolve: (bare) => bare }).state()({
      data: { got: null },
      loads: (load) => ({
        got: load({
          work: async (_input, { ask }) => {
            const asked = await ask(to, 'GET', undefined)
            return asked.ok ? asked.value : asked.failure.kind
          },
          done: (outcome) => ({ data: { got: outcome.ok ? outcome.value : outcome.failure.kind } }),
        }),
      }),
    })
  h.start('a', asking('p/kid'))
  h.start('b', asking('r'))
  await h.settled()
  equal(
    [h.read('a')?.data.got, h.read('b')?.data.got, h.defects()],
    ['unavailable', 'root', []],
    'the child at the name is not asked, and a root at a name is',
  )
})

// The host every exemplar runs on reads whom work asks as the system's host does: once, a peer first, then a root
test('the host the exemplars run on refuses a root that is no text, and asks a peer before a root', async () => {
  const h = host(reference, undefined, { svc: () => 'peer' })
  h.start('b', state()({ data: {}, answers: { GET: () => 'root' } }))
  // Not made by the door, so what work asks reaches the host as it was written
  const asking = (to) =>
    define({
      data: { got: null },
      loads: {
        got: {
          work: async (_input, { ask }) => {
            const asked = await ask(to, 'GET', undefined)
            return asked.ok ? asked.value : asked.failure.kind
          },
          done: (outcome) => ({ data: { got: outcome.ok ? outcome.value : outcome.failure.message } }),
        },
      },
    })
  h.start('bad', asking({ root: 5 }))
  h.start('both', asking({ peer: 'svc', root: 'b' }))
  await h.settled()
  equal(
    [String(h.read('bad')?.data.got).replace(/^work \d+: /, ''), h.read('both')?.data.got, h.defects(), h.idle()],
    ['what it asked is neither a name, a peer nor a root', 'peer', [], true],
    'a root that is no text fails the work that asked it, which ends, and a peer is asked before a root',
  )
})

test('the host the exemplars run on normalises non-plain, cyclic, and hostile thrown work values without a defect', async () => {
  const h = host(reference)
  let thrower = () => {
    throw { bad: new Map() }
  }
  h.start(
    'w',
    state()({
      data: { last: null },
      calls: (call) => ({
        run: call.single({
          work: async () => thrower(),
          done: (outcome) => ({ data: { last: outcome.ok ? null : outcome.failure } }),
        }),
      }),
      on: { GO: (_e, { call }) => void call('run') },
    }),
  )
  const cases = [
    [
      'plain object holding Map',
      () => {
        throw { bad: new Map() }
      },
      (f) => equal(f.error.name, 'Thrown'),
    ],
    [
      'cyclic plain object',
      () => {
        const c = { a: 1 }
        c.self = c
        throw c
      },
      (f) => equal(f.error.name, 'Thrown'),
    ],
    [
      'revoked Proxy',
      () => {
        const { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        throw proxy
      },
      (f) => {
        equal(f.error.name, 'Thrown')
        equal(f.error.message, '[unprintable]')
      },
    ],
    [
      'Error with empty message and falsy defined cause preserves both verbatim',
      () => {
        throw new Error('', { cause: 0 })
      },
      (f) => {
        equal(f.message, '')
        equal(f.error.name, 'Error')
        equal(f.error.message, '')
        ok('cause' in f.error)
        equal(f.error.cause, 0)
      },
    ],
    [
      'Error with code and non-plain cause',
      () => {
        throw Object.assign(new Error('boom', { cause: new Map() }), { code: 'E_EX' })
      },
      (f) => {
        equal(f.error.name, 'Error')
        equal(f.error.message, 'boom')
        equal(f.error.code, 'E_EX')
        equal(f.error.cause.name, 'Thrown')
      },
    ],
    [
      'Error with non-plain code omitted',
      () => {
        throw Object.assign(new Error('bad code'), { code: new Map() })
      },
      (f) => {
        equal(f.error.name, 'Error')
        equal(f.error.message, 'bad code')
        ok(!('code' in f.error))
      },
    ],
    [
      'Error with numeric code preserved',
      () => {
        throw Object.assign(new Error('http'), { code: 503 })
      },
      (f) => {
        equal(f.error.code, 503)
      },
    ],
    [
      'object whose prototype has name Error without empty message is not treated as Error',
      () => {
        const fakeProto = { name: 'Error' }
        throw Object.create(fakeProto)
      },
      (f) => {
        equal(f.error.name, 'Thrown')
      },
    ],
    [
      'thrown Array subclass becomes { name: Thrown, message }',
      () => {
        class SubArray extends Array {}
        throw new SubArray(1, 2)
      },
      (f) => {
        equal(f.error, { name: 'Thrown', message: '1,2' })
      },
    ],
    [
      'thrown root function becomes { name: Thrown, message }',
      () => {
        throw () => 42
      },
      (f) => {
        equal(f.error.name, 'Thrown')
        ok(f.error.message.includes('42'))
      },
    ],
    [
      'thrown plain object holding a function becomes { name: Thrown, message }',
      () => {
        throw { fn: () => 42 }
      },
      (f) => {
        equal(f.error, { name: 'Thrown', message: '[object Object]' })
      },
    ],
    [
      'Error with numeric non-string message falls back to safeText(error) rather than String(raw)',
      () => {
        const err = new Error('orig')
        Object.defineProperty(err, 'message', { value: 123, configurable: true })
        throw err
      },
      (f) => {
        equal(f.message, 'Error: 123')
        equal(f.error.name, 'Error')
        equal(f.error.message, '')
      },
    ],
    [
      'thrown plain object holding a nested non-enumerable getter becomes { name: Thrown, message }',
      () => {
        throw {
          nested: Object.defineProperty({}, 'g', {
            get: () => 1,
            enumerable: false,
          }),
        }
      },
      (f) => {
        equal(f.error.name, 'Thrown')
      },
    ],
    [
      'thrown plain object holding a getter becomes { name: Thrown, message }',
      () => {
        throw Object.defineProperty({}, 'g', { get: () => 1, enumerable: true })
      },
      (f) => {
        equal(f.error, { name: 'Thrown', message: '[object Object]' })
      },
    ],
    [
      'thrown Array with Object.prototype becomes { name: Thrown, message }',
      () => {
        throw Object.setPrototypeOf([1, 2], Object.prototype)
      },
      (f) => {
        equal(f.error, { name: 'Thrown', message: '[object Array]' })
      },
    ],
    [
      'thrown Uint8Array with Object.prototype becomes { name: Thrown, message }',
      () => {
        throw Object.setPrototypeOf(new Uint8Array([1, 2]), Object.prototype)
      },
      (f) => {
        equal(f.error.name, 'Thrown')
      },
    ],
    [
      'thrown null-prototype plain object is preserved with null prototype',
      () => {
        const bare = Object.create(null)
        bare.k = 'v'
        throw bare
      },
      (f) => {
        equal(f.message, '[object Object]')
        equal(Object.getPrototypeOf(f.error), null)
        equal(f.error.k, 'v')
      },
    ],
    [
      'thrown plain object preserves non-enumerable own property descriptor',
      () => {
        throw Object.defineProperty({ a: 1 }, 'hidden', { value: 2, enumerable: false, configurable: true })
      },
      (f) => {
        equal(f.error.a, 1)
        const desc = Object.getOwnPropertyDescriptor(f.error, 'hidden')
        equal(desc?.value, 2)
        equal(desc?.enumerable, false)
      },
    ],
    [
      'cross-realm Error is normalised as Error',
      () => {
        throw vm.runInNewContext('Object.assign(new TypeError("cross"), { code: "E_CROSS" })')
      },
      (f) => {
        equal(f.error.name, 'TypeError')
        equal(f.error.message, 'cross')
        equal(f.error.code, 'E_CROSS')
      },
    ],
    [
      'thrown plain sparse array preserves length and trailing holes',
      () => {
        const a = []
        a[2] = 'x'
        a.length = 5
        throw a
      },
      (f) => {
        equal(f.error.length, 5)
        equal(0 in f.error, false)
        equal(4 in f.error, false)
        equal(f.error[2], 'x')
      },
    ],
    [
      'thrown plain DAG preserves shared object identity after cloning',
      () => {
        const leaf = { v: 1 }
        throw { left: leaf, right: leaf }
      },
      (f) => {
        equal(f.error.left, { v: 1 })
        ok(f.error.left === f.error.right)
      },
    ],
    [
      'Error with cyclic cause terminates as [Circular]',
      () => {
        const loop = new Error('loop')
        loop.cause = loop
        throw loop
      },
      (f) => {
        equal(f.error.name, 'Error')
        equal(f.error.message, 'loop')
        equal(f.error.cause, { name: 'Thrown', message: '[Circular]' })
      },
    ],
    [
      'Error with deep cause chain stops at depth 16 without stack overflow',
      () => {
        let cur = new Error('leaf')
        for (let i = 0; i < 20; i++) cur = new Error(`e${i}`, { cause: cur })
        throw cur
      },
      (f) => {
        let node = f.error
        for (let i = 0; i < 16; i++) node = node.cause
        equal(node.name, 'Thrown')
        ok(!('cause' in node))
      },
    ],
    [
      'Error with throwing name, message, code, and cause getters is normalised without crashing',
      () => {
        const err = new Error('ok')
        for (const prop of ['name', 'message', 'code', 'cause']) {
          Object.defineProperty(err, prop, {
            get() {
              throw new Error(`${prop} threw`)
            },
            configurable: true,
          })
        }
        throw err
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(f.error.name, 'Error')
        equal(f.error.message, '')
        ok(!('code' in f.error))
        ok(!('cause' in f.error))
      },
    ],
    [
      'Error with stateful TOCTOU getters on name, message, stack, code, and cause reads message once and never leaks a Map',
      () => {
        const flip = (first) => {
          let reads = 0
          return () => (++reads === 1 ? first : new Map())
        }
        const err = new Error('initial')
        Object.defineProperty(err, 'name', { get: flip('FlipErr'), configurable: true })
        Object.defineProperty(err, 'message', { get: flip('first-msg'), configurable: true })
        Object.defineProperty(err, 'stack', { get: flip('first-stack'), configurable: true })
        Object.defineProperty(err, 'code', { get: flip('E_ONCE'), configurable: true })
        let causeReads = 0
        Object.defineProperty(err, 'cause', {
          get() {
            causeReads += 1
            return causeReads === 1 ? 'root-cause' : undefined
          },
          configurable: true,
        })
        throw err
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(f.message, 'first-msg')
        equal(f.error.name, 'FlipErr')
        equal(f.error.message, 'first-msg')
        equal(f.message, f.error.message)
        equal(f.error.stack, 'first-stack')
        equal(f.error.code, 'E_ONCE')
        equal(f.error.cause, 'root-cause')
      },
    ],
    ...workErrors(),
    [
      'Error reads name before cause matching host/index.ts read order',
      () => {
        let currentName = 'before-cause'
        const err = new Error('msg')
        Object.defineProperty(err, 'name', {
          get() {
            return currentName
          },
          configurable: true,
        })
        Object.defineProperty(err, 'cause', {
          get() {
            currentName = 'after-cause'
            return 'c'
          },
          configurable: true,
        })
        throw err
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(f.error.name, 'before-cause')
        equal(f.error.cause, 'c')
      },
    ],
    [
      'thrown plain-object Proxy with spoofed toString trap formats cloned plain value without invoking Proxy trap',
      () => {
        throw new Proxy(
          { a: 1 },
          {
            get(target, key, receiver) {
              if (key === 'toString') return () => 'spoofed-text'
              return Reflect.get(target, key, receiver)
            },
          },
        )
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(f.message, '[object Object]')
        equal(f.error, { a: 1 })
      },
    ],
    [
      'Error with stateful TOCTOU getter on message flipping on fourth read never leaks a Map into the kernel',
      () => {
        let reads = 0
        const err = new Error('initial')
        Object.defineProperty(err, 'message', {
          get() {
            reads += 1
            return reads <= 3 ? 'ok-msg' : new Map()
          },
          configurable: true,
        })
        throw err
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(typeof f.message, 'string')
        equal(typeof f.error.message, 'string')
      },
    ],
    [
      'Error with non-string name, message, stack and undefined cause is normalised plain without a defect',
      () => {
        const err = new Error('orig', { cause: undefined })
        Object.defineProperty(err, 'name', { value: new Map(), configurable: true })
        Object.defineProperty(err, 'message', { value: new Map(), configurable: true })
        Object.defineProperty(err, 'stack', { value: new Map(), configurable: true })
        throw err
      },
      (f) => {
        equal(typeof f.message, 'string')
        equal(f.error.name, 'Error')
        equal(f.error.message, '')
        ok(!('stack' in f.error))
        ok(!('cause' in f.error))
      },
    ],
    [
      'lying Proxy hiding a non-plain Map on first ownKeys call',
      () => {
        let lied = false
        throw new Proxy(
          { a: 1, hid: new Map() },
          {
            ownKeys(t) {
              if (!lied) {
                lied = true
                return ['a']
              }
              return Reflect.ownKeys(t)
            },
          },
        )
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(f.error, { a: 1 })
      },
    ],
    [
      'Proxy with cyclic prototype chain (lying on first getPrototypeOf)',
      () => {
        let calls = 0
        const p = new Proxy(
          {},
          {
            getPrototypeOf() {
              calls += 1
              return calls === 1 ? Object.prototype : p
            },
          },
        )
        throw p
      },
      (f) => {
        equal(f.kind, 'failed')
        equal(f.error.name, 'Thrown')
      },
    ],
  ]
  for (const [label, fn, check] of cases) {
    thrower = fn
    h.send('w', { type: 'GO' })
    await h.settled()
    equal(h.defects(), [], `${label}: zero defects`)
    check(h.read('w')?.data.last)
  }
})

test('the host the exemplars run on runs unfollow cleanup when a view pushes synchronously during follow', () => {
  for (const [label, base] of [
    ['reference', reference],
    ['core', core],
  ]) {
    let steps = 0
    const counted = {
      ...base,
      step: (config, input) => {
        steps += 1
        return base.step(config, input)
      },
    }
    let unfollowedById = 0
    let stalePush
    const h = host(counted, undefined, {}, (_feature, view, _args, push) => {
      if (view === 'byId') {
        stalePush = push
        // Synchronously push null so actionsSurface transitions back to 'list' and emits unfollow before views() returns
        push(null)
        return () => {
          unfollowedById += 1
        }
      }
      return () => {}
    })
    h.start('actions', actionsSurface)
    h.send('actions', { type: 'OPEN', id: 'gone' })
    equal(h.read('actions')?.at, 'list', `${label}: synchronous null push returns to list`)
    equal(unfollowedById, 1, `${label}: unfollow cleanup runs once even when unfollow happened before views() returned`)
    // A subsequent push on the already-unfollowed subscription is dropped before reaching kernel.step
    const beforeStale = steps
    stalePush({ id: 'gone', label: 'ghost', category: 'ai' })
    equal(steps, beforeStale, `${label}: stale push after synchronous unfollow does not call kernel.step`)
    equal(h.read('actions')?.at, 'list', `${label}: stale push after synchronous unfollow is ignored`)
    equal(h.defects(), [], `${label}: zero defects`)
  }
})

// It refuses what the system's host refuses, so an exemplar that borrows what it may not is told so here as well
for (const [name, kernel] of Object.entries({ reference, core })) {
  test(`the host the exemplars run on refuses to lend as the system's does, on ${name}`, async () => {
    for (const [want, end] of Object.entries({
      HOLD_SUPERSEDED: (h) => h.send('s', { type: 'SET', id: 'b' }),
      HOLD_FAILED: (_h, acquires) => acquires.shift().reject(new Error('no')),
      WORK_DROPPED: (h) => h.send('s', { type: 'CANCEL' }),
      HOLD_LEFT: (h) => h.stop('s'),
    })) {
      const h = host(kernel)
      const acquires = []
      const seen = { waits: 'waits' }
      // What is acquired once the test is over is there at once
      let over
      let scope
      let finish
      const work = (_input, given) => ((scope = given), new Promise((resolve) => (finish = resolve)))
      h.start(
        's',
        define({
          data: { id: 'a' },
          holds: {
            item: {
              from: ['id'],
              args: ({ id }) => id,
              acquire: () => over || new Promise((resolve, reject) => acquires.push({ resolve, reject })),
              release: () => {},
            },
          },
          calls: { go: { kind: 'single', whenPending: 'ignore', work } },
          on: {
            GO: (_event, { call }) => call('go'),
            CANCEL: (_event, { cancel }) => cancel('go'),
            SET: ({ id }) => ({ data: { id } }),
          },
        }),
      )
      h.send('s', { type: 'GO' })
      await h.turn()
      let called = 0
      const borrowed = scope.use('item', () => called++)
      borrowed.then(
        () => (seen.waits = 'given'),
        ({ code }) => (seen.waits = code),
      )
      await h.turn()
      equal(seen.waits, 'waits')
      end(h, acquires)
      await h.turn()
      // Its state is left with its work, and the system tells work that it was dropped first
      equal([seen.waits, called], [want === 'HOLD_LEFT' ? 'WORK_DROPPED' : want, 0], want)
      over = {}
      finish()
      for (const { resolve } of acquires) resolve({})
      await h.settled()
    }
  })

  test(`the host the exemplars run on tells a borrow that its hold is retired, or its work dropped, on ${name}`, async () => {
    for (const event of ['SET', 'CANCEL']) {
      const h = host(kernel)
      let scope
      let done
      const log = []
      const work = (_input, given) => ((scope = given), new Promise((resolve) => (done = resolve)))
      h.start(
        's',
        define({
          data: { id: 'a' },
          holds: {
            item: {
              from: ['id'],
              args: ({ id }) => id,
              acquire: (id) => id,
              release: (id) => void log.push(`release ${id}`),
            },
          },
          calls: { go: { kind: 'single', whenPending: 'ignore', work } },
          on: {
            GO: (_event, { call }) => call('go'),
            CANCEL: (_event, { cancel }) => cancel('go'),
            SET: () => ({ data: { id: 'b' } }),
          },
        }),
      )
      await h.turn()
      h.send('s', { type: 'GO' })
      await h.turn()
      const borrowed = scope.use(
        'item',
        (item, { signal }) =>
          new Promise((resolve) =>
            signal.addEventListener('abort', () => (log.push(`told of ${item}`), resolve()), { once: true }),
          ),
      )
      await h.turn()
      equal(log, [])
      h.send('s', { type: event })
      await borrowed
      done()
      await h.settled()
      equal(log, event === 'SET' ? ['told of a', 'release a'] : ['told of a'])
    }
  })

  test(`the host the exemplars run on counts a borrow from before its callback is called, on ${name}`, async () => {
    for (const ends of ['returns', 'throws', 'rejects']) {
      const h = host(kernel)
      const log = []
      let finish
      const open = new Promise((resolve) => (finish = resolve))
      h.start(
        's',
        define({
          holds: {
            item: { acquire: () => 'item', release: () => void log.push('released') },
            slow: { acquire: () => new Promise(() => {}), release: () => {} },
          },
          run: {
            work: async (_input, { use }) => {
              const waits = use('slow', () => log.push('lent')).catch(({ code }) => log.push(code))
              await use('item', (_held, { signal }) => {
                // It stops the state it is lent by before it has given anything back
                h.stop('s')
                log.push(`told: ${signal.aborted}`)
                if (ends === 'throws') throw new Error('no')
                return open.then(() => {
                  log.push('used')
                  if (ends === 'rejects') throw new Error('no')
                })
              }).catch(({ message }) => log.push(message))
              await waits
            },
          },
        }),
      )
      await h.turn()
      const called = ['told: true', 'WORK_DROPPED']
      if (ends === 'throws') equal(log.toSorted(), [...called, 'no', 'released'].toSorted())
      else {
        equal(log.toSorted(), called.toSorted(), 'it is not released while its callback goes on')
        finish()
        await h.turn()
        equal(log.slice(2).toSorted(), ['used', ...(ends === 'rejects' ? ['no'] : []), 'released'].toSorted())
        equal(log[2], 'used')
      }
    }
  })

  test(`the host the exemplars run on gives back in order what one exit lets go of, on ${name}`, async () => {
    for (const [borrows, updating] of [
      [true, false],
      [false, true],
      [true, true],
    ]) {
      const h = host(kernel)
      const log = []
      const open = []
      let scope
      const pending = () => new Promise((resolve) => open.push(resolve))
      const hold = (key) => ({ acquire: () => key, release: () => void log.push(key) })
      h.start(
        's',
        define({
          data: { id: 'a' },
          holds: { outer: hold('outer') },
          initial: 'in',
          states: {
            in: {
              holds: {
                first: { ...hold('first'), from: ['id'], args: ({ id }) => id, update: pending },
                second: hold('second'),
              },
              run: { work: (_input, given) => ((scope = given), pending()) },
            },
          },
          on: { SET: () => ({ data: { id: 'b' } }) },
        }),
      )
      await h.turn()
      const [work] = open.splice(0)
      if (borrows) void scope.use('first', pending)
      if (updating) h.send('s', { type: 'SET' })
      await h.turn()
      const ends = open.splice(0)
      equal(ends.length, Number(borrows) + Number(updating))
      h.stop('s')
      await h.turn()
      await h.turn()
      // The update first, so that a borrow is then all there is to wait for
      for (const end of ends.reverse()) {
        equal(log, [], 'a borrow delays what is behind it, and so does an update')
        end()
        await h.turn()
        await h.turn()
      }
      work()
      await h.settled()
      equal(log, ['first', 'second', 'outer'])
    }
  })
}
