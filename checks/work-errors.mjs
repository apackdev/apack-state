// Work errors exercised by both the runtime and the exemplar host.
import { deepStrictEqual as equal, ok } from 'node:assert'
import vm from 'node:vm'

const first = (value, next) => {
  let reads = 0
  return () => (++reads === 1 ? value : next)
}

const withGetter = (error, key, get) => Object.defineProperty(error, key, { get, configurable: true })
const changingName = (error) => withGetter(error, 'name', first('N1', 'N2'))

// Keep the native getter's receiver, so direct reads by the host are distinct from formatting by the engine.
const observe = (error, reads, badDescriptor) =>
  new Proxy(error, {
    get(target, key) {
      if (['name', 'message', 'code', 'cause', 'stack'].includes(key)) reads.push(key)
      return Reflect.get(target, key, target)
    },
    getOwnPropertyDescriptor(target, key) {
      if (key === badDescriptor) throw new Error('descriptor threw')
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })

const check = (label, make, name, message, summary = message, verify) => [
  label,
  () => {
    throw make()
  },
  (failure) => {
    equal(failure.kind, 'failed')
    equal(failure.error.name, name, label)
    equal(failure.error.message, message, label)
    equal(failure.message, summary, label)
    verify?.(failure.error)
  },
]

const stack = (error) => ok(typeof error.stack === 'string' && error.stack.length > 0)
const deepPrototype = (tail) => {
  for (let i = 0; i < 65; i++) tail = Object.create(tail)
  return tail
}

export const workErrors = () => {
  class Named extends Error {
    name = 'Named'
  }
  class Getter extends Error {
    get name() {
      return 'Getter'
    }
  }
  const reads = []
  return [
    ...[
      ['Error', () => new Error('boom')],
      ['AbortError', () => new DOMException('boom', 'AbortError')],
      ['Named', () => new Named('boom')],
      ['Getter', () => new Getter('boom')],
    ].map(([name, make]) => check(`preserves ${name} stack`, make, name, 'boom', 'boom', stack)),
    check(
      'a second name read during native stack formatting cannot corrupt the failure',
      () => {
        const err = new Error('original', { cause: new Error('cause', { cause: { value: 1 } }) })
        err.code = 'ORIGINAL'
        let calls = 0
        return withGetter(err, 'name', () => {
          if (++calls === 1) return 'First'
          err.code = 'CHANGED'
          err.cause.message = 'changed'
          err.cause.cause.value = 2
          throw new Error('stack failed')
        })
      },
      'First',
      'original',
      'original',
      (error) => {
        equal(error.code, 'ORIGINAL')
        equal(error.cause.message, 'cause')
        equal(error.cause.cause, { value: 1 })
        equal(error.stack, undefined)
      },
    ),
    check(
      'one direct read per field, with stack last even when it throws',
      () => {
        reads.length = 0
        let text = 'first'
        const err = new Error('ignored', { cause: { n: 1 } })
        err.message = { toString: () => text }
        err.code = 42
        withGetter(err, 'stack', () => {
          text = 'changed'
          err.code = 0
          err.cause.n = 2
          throw new Error('no stack')
        })
        return observe(err, reads)
      },
      'Error',
      '',
      'Error: first',
      (error) => {
        equal(reads, ['name', 'message', 'code', 'cause', 'stack'])
        equal(error, { name: 'Error', message: '', code: 42, cause: { n: 1 } })
      },
    ),
    check(
      'mutating getters with a non-string message',
      () => withGetter(changingName(new Error()), 'message', first(5, 'second')),
      'N1',
      '',
      'N1: 5',
      stack,
    ),
    check(
      'throwing message with a changing name',
      () => {
        let calls = 0
        return withGetter(changingName(new Error()), 'message', () => {
          if (++calls === 1) throw new Error('message threw')
          return 'second'
        })
      },
      'N1',
      '',
      'N1',
      stack,
    ),
    check(
      'a message that returns the error itself',
      () => {
        const err = withGetter(new Error(), 'name', first('SelfErr', 'N2'))
        return withGetter(err, 'message', first(err, 'second'))
      },
      'SelfErr',
      '',
      'SelfErr: [Circular]',
      stack,
    ),
    check('a changing name with a data message', () => changingName(new Error('orig')), 'N1', 'orig', 'orig', stack),
    check(
      'a data name with a changing message',
      () => withGetter(new Error(), 'message', first(5, 'second')),
      'Error',
      '',
      'Error: 5',
      stack,
    ),
    check(
      'an Error subclass with changing prototype getters',
      () => {
        class Custom extends Error {}
        withGetter(Custom.prototype, 'name', first('ProtoN1', 'ProtoN2'))
        withGetter(Custom.prototype, 'message', first('proto-m1', 'proto-m2'))
        return new Custom()
      },
      'ProtoN1',
      'proto-m1',
      'proto-m1',
      stack,
    ),
    check(
      'a cross-realm Error with changing getters',
      () => {
        const err = vm.runInNewContext('new Error("x")')
        withGetter(err, 'name', first('CrossN1', 'CrossN2'))
        return withGetter(err, 'message', first('cross-m1', 'cross-m2'))
      },
      'CrossN1',
      'cross-m1',
      'cross-m1',
      stack,
    ),
    check(
      'empty name with non-string message',
      () => Object.assign(new Error(), { name: '', message: 5 }),
      '',
      '',
      '5',
    ),
    check(
      'non-string message that formats as empty',
      () => Object.assign(new Error(), { name: 'EmptyMsgErr', message: { toString: () => '' } }),
      'EmptyMsgErr',
      '',
      'EmptyMsgErr',
    ),
    check('own undefined message', () => Object.assign(new Error(), { message: undefined }), 'Error', '', 'Error'),
    ...['name', 'stack'].map((key) =>
      check(
        `proxy whose ${key} descriptor throws`,
        () => {
          reads.length = 0
          const err = changingName(new Error('orig'))
          if (key === 'stack') withGetter(err, 'message', first(5, 'second'))
          return observe(err, reads, key)
        },
        'N1',
        key === 'stack' ? '' : 'orig',
        key === 'stack' ? 'N1: 5' : 'orig',
        (error) => {
          equal(reads, ['name', 'message', 'code', 'cause', 'stack'])
          stack(error)
        },
      ),
    ),
    check(
      'inherited native stack getter beyond prototype depth 64',
      () => {
        const tail = Object.create(Error.prototype)
        Object.defineProperty(tail, 'stack', Object.getOwnPropertyDescriptor(new Error('base'), 'stack'))
        const proto = Object.assign(deepPrototype(tail), { name: 'Error', message: '' })
        const err = changingName(new Error('orig'))
        delete err.stack
        return Object.setPrototypeOf(err, proto)
      },
      'N1',
      'orig',
    ),
    check(
      'changing name with a data stack',
      () => {
        const err = changingName(new Error('boom'))
        return Object.defineProperty(err, 'stack', { value: 'custom-data-stack', configurable: true })
      },
      'N1',
      'boom',
      'boom',
      (error) => equal(error.stack, 'custom-data-stack'),
    ),
    check(
      'inherited changing name beyond prototype depth 64',
      () => {
        const proto = deepPrototype(changingName(Object.create(Error.prototype)))
        const err = Object.setPrototypeOf(new Error('orig'), proto)
        let calls = 0
        return new Proxy(err, {
          getPrototypeOf: (target) => (++calls === 1 ? Error.prototype : Reflect.getPrototypeOf(target)),
          get: (target, key) => Reflect.get(target, key, target),
        })
      },
      'N1',
      'orig',
      'orig',
      stack,
    ),
  ]
}
