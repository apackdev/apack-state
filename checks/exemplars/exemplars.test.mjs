// The exemplars on the reference: one test for each.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok } from 'node:assert'
import { test } from 'node:test'
import vm from 'node:vm'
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
    ...(() => {
      const counts = { name: 0, msg: 0 }
      return [
        [
          'C-4: Error with non-string message (5 then second) and mutating name (N1 then N2) reads each once',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 5 : 'second'
              },
              configurable: true,
            })
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'N1')
            equal(f.error.message, '')
            equal(f.error.stack, undefined)
            equal(f.message, 'N1: 5')
          },
        ],
        [
          'C-4: Error whose first message read throws and name mutates reads each once',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                if (counts.msg === 1) throw new Error('msg boom')
                return 'second'
              },
              configurable: true,
            })
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'N1')
            equal(f.error.message, '')
            equal(f.error.stack, undefined)
            equal(f.message, 'N1')
          },
        ],
        [
          'C-4: Error whose message returns itself does not re-read name or message',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'SelfErr' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? err : 'second'
              },
              configurable: true,
            })
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'SelfErr')
            equal(f.error.message, '')
            equal(f.error.stack, undefined)
            equal(f.message, 'SelfErr: [Circular]')
          },
        ],
        [
          'C-4: Error with only a mutating name getter and data message reads name once without triggering native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('ok')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'N1')
            equal(f.error.message, 'ok')
            equal(f.error.stack, undefined)
            equal(f.message, 'ok')
          },
        ],
        [
          'C-4: Error with data name and only a mutating message getter reads message once without triggering native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = new Error('initial')
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 5 : 'second'
              },
              configurable: true,
            })
            throw err
          },
          (f) => {
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'Error')
            equal(f.error.message, '')
            equal(f.error.stack, undefined)
            equal(f.message, 'Error: 5')
          },
        ],
        [
          'C-4: Error subclass with prototype getters for name and message reads each once without triggering native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            class ProtoAccErr extends Error {
              get name() {
                counts.name += 1
                return counts.name === 1 ? 'ProtoN1' : 'ProtoN2'
              }
              get message() {
                counts.msg += 1
                return counts.msg === 1 ? 'proto-m1' : 'proto-m2'
              }
            }
            const err = new ProtoAccErr('ignored')
            delete err.message
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'ProtoN1')
            equal(f.error.message, 'proto-m1')
            equal(f.error.stack, undefined)
            equal(f.message, 'proto-m1')
          },
        ],
        [
          'C-4: cross-realm Error with mutating getters reads name and message once without triggering cross-realm native stack',
          () => {
            counts.name = 0
            counts.msg = 0
            const err = vm.runInNewContext('new Error("x")')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'CrossN1' : 'CrossN2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 'cross-m1' : 'cross-m2'
              },
              configurable: true,
            })
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'CrossN1')
            equal(f.error.message, 'cross-m1')
            equal(f.error.stack, undefined)
            equal(f.message, 'cross-m1')
          },
        ],
        [
          'C-4: Error with empty name and non-string message formats summary without leading colon',
          () => {
            const err = new Error('ignored')
            Object.defineProperty(err, 'name', { value: '', configurable: true })
            Object.defineProperty(err, 'message', { value: 5, configurable: true })
            throw err
          },
          (f) => {
            equal(f.kind, 'failed')
            equal(f.error.name, '')
            equal(f.error.message, '')
            equal(f.message, '5')
          },
        ],
        [
          'C-4: Error with non-empty name and non-string message whose stringification is empty formats summary as name',
          () => {
            const err = new Error('ignored')
            Object.defineProperty(err, 'name', { value: 'EmptyMsgErr', configurable: true })
            Object.defineProperty(err, 'message', { value: { toString: () => '' }, configurable: true })
            throw err
          },
          (f) => {
            equal(f.kind, 'failed')
            equal(f.error.name, 'EmptyMsgErr')
            equal(f.error.message, '')
            equal(f.message, 'EmptyMsgErr')
          },
        ],
        [
          'C-4: Proxy Error whose getOwnPropertyDescriptor throws on stack fails closed and reads name and message once',
          () => {
            counts.name = 0
            counts.msg = 0
            const target = new Error('orig')
            Object.defineProperty(target, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'T1' : 'T2'
              },
              configurable: true,
            })
            Object.defineProperty(target, 'message', {
              get() {
                counts.msg += 1
                return counts.msg === 1 ? 5 : 'second'
              },
              configurable: true,
            })
            throw new Proxy(target, {
              getOwnPropertyDescriptor(t, k) {
                if (k === 'stack') throw new Error('stack desc boom')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
              get(t, k, r) {
                if (k === 'stack') return Reflect.get(t, k, t)
                return Reflect.get(t, k, r)
              },
            })
          },
          (f) => {
            equal(counts.name, 1)
            equal(counts.msg, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'T1')
            equal(f.error.message, '')
            equal(f.error.stack, undefined)
            equal(f.message, 'T1: 5')
          },
        ],
        [
          'C-4: Error with own undefined message formats summary as name without ": undefined"',
          () => {
            const err = new Error('ignored')
            Object.defineProperty(err, 'message', { value: undefined, configurable: true })
            throw err
          },
          (f) => {
            equal(f.kind, 'failed')
            equal(f.error.name, 'Error')
            equal(f.error.message, '')
            equal(f.message, 'Error')
          },
        ],
        [
          'C-4: Proxy Error whose getOwnPropertyDescriptor throws on name fails closed in isDataField and reads name once',
          () => {
            counts.name = 0
            const target = new Error('orig')
            Object.defineProperty(target, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            throw new Proxy(target, {
              getOwnPropertyDescriptor(t, k) {
                if (k === 'name') throw new Error('name desc boom')
                return Reflect.getOwnPropertyDescriptor(t, k)
              },
              get(t, k, r) {
                return k === 'stack' ? Reflect.get(t, k, t) : Reflect.get(t, k, r)
              },
            })
          },
          (f) => {
            equal(counts.name, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'N1')
            equal(f.error.message, 'orig')
            equal(f.error.stack, undefined)
          },
        ],
        [
          'C-4: Error with native stack getter beyond prototype depth 64 fails closed and reads name once',
          () => {
            counts.name = 0
            const nativeStackDesc = Object.getOwnPropertyDescriptor(new Error('base'), 'stack')
            let tail = Object.create(Error.prototype)
            Object.defineProperty(tail, 'stack', nativeStackDesc)
            for (let i = 0; i < 65; i++) tail = Object.create(tail)
            tail.name = 'Error'
            tail.message = ''
            const err = new Error('orig')
            delete err.stack
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'S1' : 'S2'
              },
              configurable: true,
            })
            Object.setPrototypeOf(err, tail)
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'S1')
            equal(f.error.message, 'orig')
            equal(f.error.stack, undefined)
          },
        ],
        [
          'C-4: Error with mutating name getter and plain string data stack preserves stack and reads name once',
          () => {
            counts.name = 0
            const err = new Error('boom')
            Object.defineProperty(err, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'N1' : 'N2'
              },
              configurable: true,
            })
            Object.defineProperty(err, 'stack', { value: 'custom-data-stack', configurable: true })
            throw err
          },
          (f) => {
            equal(counts.name, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'N1')
            equal(f.error.message, 'boom')
            equal(f.error.stack, 'custom-data-stack')
          },
        ],
        [
          'C-4: Error with mutating name getter beyond prototype depth 64 fails closed in isDataField and reads name once',
          () => {
            counts.name = 0
            let tail = Object.create(Error.prototype)
            Object.defineProperty(tail, 'name', {
              get() {
                counts.name += 1
                return counts.name === 1 ? 'D1' : 'D2'
              },
              configurable: true,
            })
            for (let i = 0; i < 65; i++) tail = Object.create(tail)
            const target = new Error('orig')
            Object.setPrototypeOf(target, tail)
            let protoCalls = 0
            throw new Proxy(target, {
              getPrototypeOf(t) {
                return ++protoCalls === 1 ? Error.prototype : Reflect.getPrototypeOf(t)
              },
              get(t, k, r) {
                return k === 'stack' ? Reflect.get(t, k, t) : Reflect.get(t, k, r)
              },
            })
          },
          (f) => {
            equal(counts.name, 1)
            equal(f.kind, 'failed')
            equal(f.error.name, 'D1')
            equal(f.error.message, 'orig')
            equal(f.error.stack, undefined)
          },
        ],
      ]
    })(),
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
