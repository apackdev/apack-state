// Identity is observable by a handler. Equal contents alone do not decide what REMOVE removes.
import { execute, History } from '../contract/ownership.ts'
import { answered, define, prepared, type AnyEvent } from '../contract/index.ts'
import { bench, of, only, type Case } from './bench.ts'
import { equal, ok } from './expect.ts'

const carrying = (type: string, item: unknown): AnyEvent => Object.assign({ type }, { item })
const itemOf = (event: AnyEvent): unknown => (event as AnyEvent & { item: unknown }).item

export const owned: readonly Case[] = [
  // holds: data.owned
  {
    name: 'a computed destination runs once after the change data has been taken',
    run: (kernel) => {
      const b = bench(kernel)
      let reads = 0
      const item = { n: 1 }
      b.start(
        's',
        define({
          data: { item: null },
          initial: 'a',
          states: { a: {}, b: {} },
          on: {
            GO: () => ({
              get at() {
                reads++
                item.n = 2
                return 'b'
              },
              data: { item },
            }),
          },
        }),
      )
      equal(of(b.event('s', 'GO'), 'defect').length, 0, 'a destination is executable')
      equal(b.read('s')?.at, 'b', 'the handler moved')
      equal(reads, 1, 'one destination read')
      equal(item.n, 2, 'the original is writable')
      equal(b.read('s')?.data['item'], { n: 1 }, 'the change kept its earlier data')
    },
  },
  // holds: data.definition-frozen
  {
    name: 'a default with an impossible array length names the array, regardless of descriptor order',
    run: () => {
      for (const length of [0, -0]) {
        const rows = new Proxy(Object.is(length, -0) ? [] : [1], {
          ownKeys: (target) => Reflect.ownKeys(target).reverse(),
          getOwnPropertyDescriptor(target, key) {
            const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
            if (key === 'length' && descriptor) descriptor.value = length
            return descriptor
          },
        })
        let problem: unknown
        try {
          define({ data: { doc: { rows } } })
        } catch (error) {
          problem = error
        }
        ok(
          problem instanceof TypeError &&
            problem.message.includes('at doc.rows ') &&
            problem.message.includes('array length'),
          'the shape of doc.rows is impossible',
        )
      }
    },
  },
  // holds: data.definition-frozen
  {
    name: 'a default shared with an earlier declaration preserves every data key without rereading the source',
    run: (kernel) => {
      const key = Symbol('metadata')
      for (const first of [true, false]) {
        const source = { v: 1 }
        const child = Object.defineProperty({ ms: 1, [key]: source }, 'hidden', { value: source })
        Object.assign(child, { first: 'after' })
        let reads = 0
        const item = {
          nested: new Proxy(child, {
            getOwnPropertyDescriptor(target, k) {
              reads++
              return Reflect.getOwnPropertyDescriptor(target, k)
            },
          }),
        }
        const loads = { tick: { every: item.nested, work: () => {}, done: () => {} } }
        const data = { item }
        const def = define(first ? { loads, data } : { data, loads })
        ok(def.loads.tick.every === def.data.item.nested, 'the two paths share one copy')
        equal(reads, 4, 'each own descriptor read once')
        source.v = 3
        const b = bench(kernel)
        b.start('s', def)
        const stored = b.read('s')?.data['item'] as typeof item
        for (const snapshot of [def.data.item.nested, stored.nested]) {
          equal(Reflect.ownKeys(snapshot), ['ms', 'hidden', 'first', key], 'all keys in order')
          const hidden = Object.getOwnPropertyDescriptor(snapshot, 'hidden')
          ok(
            hidden?.value === snapshot[key] &&
              !hidden?.enumerable &&
              snapshot[key].v === 1 &&
              Object.isFrozen(snapshot[key]),
            'the two keys share a detached value',
          )
        }
      }
    },
  },
  // holds: data.owned
  {
    name: 'source reuse requires the observed keys in order, descriptors, array holes and exact primitive values',
    run: (kernel) => {
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: { item: null },
          on: { PUT: (event) => ({ data: { item: itemOf(event) } }) },
        }),
      )
      const put = (source: object) => {
        equal(of(b.event('s', carrying('PUT', source)), 'defect'), [], 'plain data')
        return b.read('s')?.data['item']
      }
      const source: { n?: number; v: number } = { n: NaN, v: 0 }
      const original = put(source)
      ok(put(source) === original, 'NaN is unchanged')
      source.v = -0
      const signed = put(source)
      ok(signed !== original, 'signed zero changed')
      delete source.n
      source.n = NaN
      const ordered = put(source)
      ok(ordered !== signed, 'key order changed')
      Object.defineProperty(source, 'n', { enumerable: false })
      const hidden = put(source)
      ok(hidden !== ordered && put(source) === hidden, 'enumerability changed')
      const rows: unknown[] = [undefined]
      const explicit = put(rows)
      delete rows[0]
      const hole = put(rows)
      ok(hole !== explicit && put(rows) === hole, 'an explicit undefined differs from a hole')
    },
  },
  // holds: data.owned
  {
    name: 'a bad change beside an answer, refusal or prepared input advances no source',
    run: (kernel) => {
      const source = { child: { n: 1 } }
      const bad = { data: { item: new Map() } }
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: { item: source },
          on: { PUT: () => ({ data: { item: source } }) },
          answers: {
            ANSWER: () => answered(source, bad),
            REFUSE: (_args, { refuse }) => answered(refuse('no', 'no', source), bad),
            PLAN: { prepare: () => prepared(source, bad), work: () => {}, done: () => {} },
          },
        }),
      )
      const original = b.read('s')?.data['item']
      for (const name of ['ANSWER', 'REFUSE', 'PLAN']) {
        source.child.n = 2
        const out = b.ask('s', name, 'me')
        ok(only(out, 'defect').message.includes('data.item'), name)
        equal(only(out, 'answer').outcome.ok, false, name)
        equal(of(out, 'launch').length, 0, name)
        source.child.n = 1
        b.event('s', 'PUT')
        ok(b.read('s')?.data['item'] === original, name)
      }
    },
  },
  // holds: data.owned
  {
    name: 'includes acknowledges only the selected failure even when the other failure has identical text',
    run: (kernel) => {
      const first = { message: 'lost' }
      const second = { message: 'lost' }
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: { failures: [first, second] },
          on: {
            ACK: (event, { data }) => ({
              data: {
                failures: (data['failures'] as unknown[]).filter(
                  (failure) => !(itemOf(event) as unknown[]).includes(failure),
                ),
              },
            }),
          },
        }),
      )
      const failures = () => b.read('s')?.data['failures'] as unknown[]
      const other = failures()[1]
      b.event('s', carrying('ACK', [first]))
      ok(failures().length === 1 && failures()[0] === other, 'only the second failure remains')
    },
  },
  // holds: data.owned
  {
    name: 'invalid inputs and results are diagnosed without asking a getter or a recognition trap',
    run: (kernel) => {
      let reads = 0
      const trap = (): never => {
        reads++
        throw new Error('a getter ran')
      }
      const getter = (name: PropertyKey) => Object.defineProperty({}, name, { enumerable: true, get: trap })
      const b = bench(kernel)
      b.start(
        's',
        define({
          data: { item: null },
          on: { CHANGE: () => getter('data') },
          answers: {
            THEN: () => getter('then'),
            REFUSE: (_args, { refuse }) => Object.defineProperty(refuse('bad', 'no'), 'data', { get: trap }),
            BAD: () => getter(Symbol.for('@apackdev/state/answered')),
            GOOD: () => new Proxy({ v: 1 }, { get: trap, has: trap }),
          },
        }),
      )
      equal(
        of(b.step({ kind: 'event', to: getter(Symbol.toPrimitive) as never, event: { type: 'IGNORE' } }), 'defect')
          .length,
        1,
        'a bad address',
      )
      equal(of(b.event('s', getter('type') as never), 'defect').length, 1, 'the event type is a getter')
      equal(of(b.event('s', 'CHANGE'), 'defect').length, 1, 'a change getter')
      for (const name of ['THEN', 'REFUSE', 'BAD']) {
        const out = b.ask('s', name, 'me')
        equal(of(out, 'defect').length, 1, name)
        equal(only(out, 'answer').outcome.ok, false, name)
      }
      equal(
        only(b.ask('s', 'GOOD', 'me'), 'answer').outcome,
        { ok: true, value: { v: 1 } },
        'recognition works without membership checks on the source',
      )
      equal(reads, 0, 'no reads through getters or traps')
    },
  },
  // holds: step.function
  {
    name: 'history travels with the original input, so changing it on a second branch cannot change a replay',
    run: (kernel) => {
      const x = { v: 0 }
      const state = define({
        data: { item: null },
        on: {
          ADD: (event) => ({ data: { item: itemOf(event) } }),
          COMPARE: (_event, { raise }) => raise(carrying('SAME', x)),
        },
        internal: {
          SAME: (event, { data, tell }) => tell({ peer: 'peer' }, carrying('RESULT', itemOf(event) === data['item'])),
        },
      })
      const history = new History(kernel)
      const began = execute(history, kernel, kernel.create(), { kind: 'start', ref: 's', state, at: 1 })
      const { config } = execute(history, kernel, began.config, {
        kind: 'event',
        to: 's',
        event: carrying('ADD', x),
        at: 2,
      })
      const compare = (version: History) =>
        itemOf(
          only(
            execute(version, kernel, config, { kind: 'event', to: 's', event: { type: 'COMPARE' }, at: 3 }).outputs,
            'send',
          ).event,
        )
      const branch = history.fork()
      equal(compare(history.fork()), true, 'the live item matches')
      x.v++
      equal(compare(branch), false, 'an edit advances a different branch')
      x.v--
      equal(compare(history.fork()), true, 'the original history is intact')
      equal(compare(branch), false, 'the edited branch cannot resurrect the original snapshot')
    },
  },
  // holds: data.owned
  {
    name: 'an unchanged source preserves identity across captures, an edit replaces only the changed path',
    run: (kernel) => {
      const b = bench(kernel)
      const x = { v: 0, keep: { id: 1 } }
      const state = define({
        data: { selected: x },
        on: {
          PICK: (event) => ({ data: { selected: itemOf(event) } }),
          RESET: () => ({ data: { selected: x } }),
        },
      })
      b.start('s', state)
      const selected = () => b.read('s')?.data['selected'] as typeof x
      const a = selected()
      ok(a !== x && a.keep !== x.keep && Object.isFrozen(a.keep), 'the initial item was detached')
      b.event('s', carrying('PICK', x))
      ok(a === selected(), 'an event keeps the unchanged default')
      b.event('s', 'RESET')
      ok(a === selected(), 'so does a handler returning a constant')
      x.v++
      b.event('s', 'RESET')
      const c = selected()
      ok(c !== a && c.keep === a.keep && c.v === 1 && a.v === 0, 'only the changed path was copied')
      b.event('s', carrying('PICK', { ...x }))
      ok(c !== selected() && c.keep === selected().keep, 'a distinct object remains distinct')
      b.event('s', carrying('PICK', c))
      ok(c === selected(), 'a read-back is already owned')
    },
  },
  // holds: data.owned
  {
    name: 'a discarded capture advances history, a failed graph advances no part of it',
    run: (kernel) => {
      for (const middle of ['ignored', 'refused', 'another system', 'none', 'rolled back handler']) {
        const x = { inner: { v: 0 } }
        const b = bench(kernel)
        const state = define({
          data: { item: null, child: null },
          on: {
            ADD: (event) => ({ data: { item: itemOf(event), child: x.inner } }),
            INSPECT: () => {},
            THROW: (_event, { raise }) => {
              raise(carrying('INSPECT', x))
              throw new Error('discard')
            },
          },
        })
        b.start('s', state)
        b.event('s', carrying('ADD', x))
        const initial = b.read('s')?.data
        x.inner.v = 1
        if (middle === 'ignored') b.event('s', carrying('INSPECT', x))
        if (middle === 'another system') {
          const other = bench(kernel)
          other.start('s', state)
          other.event('s', carrying('INSPECT', x))
        }
        if (middle === 'refused') {
          const out = b.event('s', carrying('INSPECT', { x, bad: new Map() }))
          ok(only(out, 'defect').message.includes('event.item.bad'), 'the graph was refused after x')
        }
        if (middle === 'rolled back handler') equal(of(b.event('s', 'THROW'), 'defect').length, 1, 'the handler failed')
        x.inner.v = 0
        b.event('s', carrying('ADD', x))
        for (const name of ['item', 'child']) {
          equal(
            b.read('s')?.data[name] === initial?.[name],
            middle !== 'ignored' && middle !== 'rolled back handler',
            middle,
          )
        }
      }
    },
  },
  // holds: data.owned
  {
    name: 'each handoff inspects only own descriptors once, including answers and prepared values beside changes',
    run: (kernel) => {
      const b = bench(kernel)
      let keys = 0
      let prototypes = 0
      let descriptors = 0
      const source = new Proxy(
        { v: 1 },
        {
          getPrototypeOf: (object) => {
            prototypes++
            return Reflect.getPrototypeOf(object)
          },
          ownKeys: (object) => {
            keys++
            return Reflect.ownKeys(object)
          },
          getOwnPropertyDescriptor: (object, key) => {
            descriptors++
            return Reflect.getOwnPropertyDescriptor(object, key)
          },
          get: () => {
            throw new Error('must not get')
          },
        },
      )
      b.start(
        's',
        define({
          data: { saved: null },
          answers: {
            SAVE: () => answered(source, { data: { saved: source } }),
            PLAN: { prepare: () => prepared(source, { data: { saved: source } }), work: () => {}, done: () => {} },
            READ: () => source,
          },
        }),
      )
      const outcome = only(b.ask('s', 'SAVE', 'me'), 'answer').outcome
      const saved = b.read('s')?.data['saved']
      ok(outcome.ok && outcome.value === saved && saved !== source && Object.isFrozen(saved), 'one answer and change')
      equal([keys, prototypes, descriptors], [1, 1, 1], 'the two parts share a walk')
      const input = only(b.ask('s', 'PLAN', 'me'), 'launch').input
      ok(input === saved && input === b.read('s')?.data['saved'], 'work and change share the same value')
      equal([keys, prototypes, descriptors], [2, 2, 2], 'the next handoff observes the source again')
      const result = only(b.ask('s', 'READ', 'me'), 'answer').outcome
      ok(result.ok && result.value === saved, 'the direct answer shares the same value')
      equal([keys, prototypes, descriptors], [3, 3, 3], 'no speculative refusal or thenable check')
    },
  },
  // holds: data.owned
  {
    name: 'a handler can edit what it gives away as soon as each operation returns',
    run: (kernel) => {
      const source = { v: 1 }
      const b = bench(kernel)
      const out: number[] = []
      b.start(
        's',
        define({
          on: {
            RUN: (_event, { tell, raise, call }) => {
              tell('s', carrying('SEE', source))
              source.v++
              raise(carrying('SEE', source))
              source.v++
              call('save', source)
              source.v++
            },
            SEE: (event) => void out.push((itemOf(event) as typeof source).v),
          },
          calls: { save: { kind: 'single', work: () => {} } },
        }),
      )
      const outputs = b.event('s', 'RUN')
      equal(out, [1, 2], 'the events keep each observation')
      equal(only(outputs, 'launch').input, { v: 3 }, 'the call keeps its own observation')
      equal(source.v, 4, 'all edits succeeded')
    },
  },
]
