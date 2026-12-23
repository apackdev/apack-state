// The forms the door takes and the contract does not, run through a system on every kernel: a load that asks, a
// change written as an edit of a draft, a short hold, what work defers, a step on entry, and a name told or asked the
// same whether it is a state of the system or a peer of it.
//
//   node --test 'checks/**/*.test.mjs'
import { deepStrictEqual as equal, ok, throws } from 'node:assert'
import { test } from 'node:test'
import { draftsOf, forStep } from '../../contract/change.ts'
import { given } from '../../contract/index.ts'
import { History } from '../../contract/ownership.ts'
import { answered, givenOf, prepared, state, defineNet } from '../../door/index.ts'
import { STATE_KEYS } from '../../graph/tables.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { edited as editDraft } from '../../door/draft.ts'
import { manualClock } from '../../package/testing.ts'

const edited = (data, edit) => editDraft(data, edit, {})

const kernels = [
  ['the reference', reference],
  ['core', core],
]

const make = (t, kernel, options = {}) => {
  const defects = []
  const clock = manualClock()
  const sys = runtime(kernel)({ clock, onDefect: (defect) => void defects.push(defect.message), ...options })
  t.after(() => sys.close())
  return { sys, defects, clock }
}

/** A promise and the ways to settle it. */
const later = () => {
  let resolve
  let reject
  const promise = new Promise((yes, no) => ((resolve = yes), (reject = no)))
  return { promise, resolve, reject }
}

/** Something that is no plain value, and that a draft holds as it is. */
class Opaque {
  constructor(n) {
    this.n = n
  }
}

test('the graph and the door agree on where each handler receives its scope and which entries run work', () => {
  const build = defineNet({ resolve: (name) => 'net/' + name }).state()
  for (const [key, read] of Object.entries(STATE_KEYS)) {
    const lower = (value) => {
      const def = build({ initial: 'inner', states: { inner: { [key]: value } } })
      return def.states.inner[key === 'entered' ? 'setup' : key]
    }
    const check = (at, install, option) => {
      const where = option ? key + '.' + option : key
      const position = key === 'answers' ? (option === 'prepare' ? 'prepared' : 'answer') : 'change'
      const told = []
      const fn = install((...given) => {
        given[at].tell('log', { type: 'HERE' })
        if (key === 'exit') return
        const change = { data: (draft) => void draft.count++ }
        if (position === 'prepared') return prepared(1, change)
        if (position === 'answer') return answered(1, change)
        return change
      })
      const scope = { data: { count: 1 }, tell: (to) => told.push(to) }
      const result = at === 0 ? fn(scope) : fn({}, scope)
      equal(told, [{ root: 'net/log' }], where)
      if (key !== 'exit') {
        equal((position === 'change' ? result : result.next).data.count, 2, where)
        ok(forStep(fn, position) !== fn, where + ' retains its kernel entry point')
      }
    }
    if (key === 'setup') throws(() => lower(() => {}), /has a setup/)
    else if (read.holds === 'step') check(read.scope, lower)
    else if (read.holds === 'handlers') check(read.scope, (fn) => lower({ name: fn }).name)
    if (!read.options) continue
    const entry = (options) => (read.holds === 'entry' ? lower(options) : lower({ name: options }).name)
    for (const [option, at] of Object.entries(read.options.steps)) {
      check(at, (fn) => entry({ [option]: fn })[option], option)
    }
    const work = (_input, { ask }) => ask('log', 'GET')
    const wrapped = entry({ work }).work
    if (read.options.outside.includes('work')) {
      equal(wrapped({}, { signal: {}, ask: (to) => to }), { root: 'net/log' }, key)
    } else equal(wrapped, work, key + ' has no work to wrap')
  }
})

test('a bad nested form is refused before the net resolves any follows', () => {
  const names = []
  const build = defineNet({ resolve: (name) => (names.push(name), name) }).state()
  const follows = { page: { feature: 'pages', view: 'all', updated() {} } }
  throws(() => build({ follows, initial: 'inner', states: { inner: { entered: true } } }), /inner.*no function/)
  equal(names, [])
})

test('state and option builders reject non-plain objects before they can become empty declarations', () => {
  const places = {
    root: (value) => value,
    states: (value) => ({ initial: 'inner', states: value }),
    inner: (value) => ({ initial: 'inner', states: { inner: value } }),
    timer: (value) => ({ arms: ({ single }) => ({ t: single(value) }) }),
    keyed: (value) => ({ arms: ({ each }) => ({ t: each(value) }) }),
    call: (value) => ({ calls: ({ single }) => ({ c: single(value) }) }),
    ask: (value) => ({ calls: ({ each }) => ({ c: each('svc', 'GET', value) }) }),
    start: (value) => ({ starts: (start) => ({ c: start(value) }) }),
    follow: (value) => ({ follows: (follow) => ({ v: follow(value) }) }),
    load: (value) => ({ loads: (load) => ({ l: load(value) }) }),
    query: (value) => ({ loads: (load) => ({ l: load('svc', 'GET', value) }) }),
  }
  for (const build of [state(), defineNet().state()]) {
    for (const [where, wrap] of Object.entries(places)) {
      for (const value of [new Map(), new Date(), Promise.resolve({}), new Opaque(1)]) {
        const error = { name: 'TypeError', message: new RegExp('not plain data .*' + value.constructor.name) }
        throws(() => build(wrap(value)), error, where)
      }
    }
  }
})

test('a builder never reads fields or asks again for the prototype of an invalid option', () => {
  const reads = []
  const option = new Proxy(new Map(), {
    getPrototypeOf(target) {
      reads.push('prototype')
      return Reflect.getPrototypeOf(target)
    },
    ownKeys() {
      reads.push('keys')
      return []
    },
  })
  throws(() => state()({ arms: ({ single }) => ({ t: single(option) }) }), /Map/)
  equal(reads, ['prototype'])
  const unreadable = new Proxy(
    {},
    {
      getPrototypeOf() {
        throw 'unreadable'
      },
    },
  )
  throws(() => state()({ initial: 'a', states: { a: unreadable } }), {
    name: 'TypeError',
    message: /state 'a'.*non-plain object/,
  })
  const view = Object.setPrototypeOf(new Uint8Array(2), null)
  throws(() => state()({ arms: ({ single }) => ({ t: single(view) }) }), /timer.*ArrayBufferView/)
})

test('each builder call observes the options at that call', () => {
  const options = { after: 1 }
  const def = state()({
    arms: ({ single }) => {
      const first = single(options)
      options.after = 2
      return { first, second: single(options) }
    },
  })
  equal([def.arms.first.after, def.arms.second.after], [1, 2])
  Object.setPrototypeOf(options, Date.prototype)
  throws(() => state()({ arms: ({ single }) => ({ t: single(options) }) }), /timer.*Date/)
})

test('plain and null-prototype declarations keep the author as the getter and builder receiver', () => {
  for (const prototype of [Object.prototype, null]) {
    const receivers = []
    const inner = Object.setPrototypeOf(
      {
        get arms() {
          receivers.push(this)
          return function ({ single }) {
            receivers.push(this)
            return { t: single(Object.assign(Object.create(prototype), { after: 3 })) }
          }
        },
      },
      prototype,
    )
    const states = Object.assign(Object.create(prototype), { inner })
    const def = state()(Object.assign(Object.create(prototype), { initial: 'inner', states }))
    equal(def.states.inner.arms.t.after, 3)
    equal(receivers.length, 2)
    ok(receivers.every((receiver) => receiver === inner))
  }
})

test('typed definitions inspect data through its own descriptor, including nested and named states', () => {
  const net = defineNet()
  for (const build of [state(), net.define('root')()]) {
    for (const wrap of [(s) => s, (s) => ({ initial: 'active', states: { active: s } })]) {
      let reads = 0
      const inner = {
        get data() {
          reads++
          return { item: 1 }
        },
      }
      throws(() => build(wrap(inner)), { name: 'TypeError', message: /getter/ })
      equal(reads, 0)
      const def = build(
        wrap(
          new Proxy(
            { data: { item: 1 } },
            {
              get() {
                throw new Error('ordinary property read')
              },
            },
          ),
        ),
      )
      equal((def.states?.active ?? def).data.item, 1)
    }
  }
})

test('from reports a declaration error when an array trap throws', () => {
  const build = (from) =>
    state()({
      data: { n: 0 },
      loads: (load) => ({ page: load({ from, args: ({ n }) => n, work() {}, done() {} }) }),
    })
  for (const trap of ['getPrototypeOf', 'getOwnPropertyDescriptor']) {
    const bad = new Proxy(['n'], {
      [trap]() {
        throw 'unreadable'
      },
    })
    throws(() => build(bad), { name: 'TypeError', message: /from/ })
  }
  const { proxy, revoke } = Proxy.revocable(['n'], {})
  revoke()
  throws(() => build(proxy), { name: 'TypeError', message: /from/ })
})

test('a draft is copied and settled as deep as its data is, without the stack', () => {
  let deep = { leaf: 0 }
  for (let i = 0; i < 100_000; i++) deep = { next: deep }
  let wide = []
  for (let i = 0; i < 100_000; i++) wide = [wide]
  const data = { deep, wide, n: 0 }
  const changed = edited(data, (draft) => {
    let at = draft.deep
    while (at.next !== undefined) at = at.next
    at.leaf = 1
  })
  equal(Object.keys(changed), ['deep'], 'only the field the edit reached into changed')
  let at = changed.deep
  let depth = 0
  while (at.next !== undefined) {
    at = at.next
    depth++
  }
  equal([depth, at.leaf, data.deep.next.next !== changed.deep.next.next], [100_000, 1, true])
})

test('a change of a draft is found however it was made, and a value reached twice edits one place alone', () => {
  const shared = { n: 1 }
  let seenAtOther = -1
  const onlyX = edited({ x: shared, y: { ref: shared } }, (draft) => {
    draft.x.n = 2
    seenAtOther = draft.y.ref.n
  })
  equal(seenAtOther, 1, 'a value reached twice is a value, not a cell: reading the other place sees 1')
  equal(onlyX, { x: { n: 2 } }, 'an edit through one place of a value reached twice changes that place alone')
  equal('y' in onlyX, false, 'the other place holding the shared value is untouched and omitted from the delta')
  equal(shared.n, 1, 'the original shared value is untouched')
  equal(
    edited({ a: 1 }, (draft) => void (draft.b = 2)),
    { b: 2 },
    'a field the data did not have is a change',
  )
  const longer = edited({ list: [1] }, (draft) => void (draft.list.length = 3))
  equal([longer.list.length, 1 in longer.list], [3, false], 'and so is a list made longer, with holes')
  const bare = edited({ o: { k: 1 } }, (draft) => void Object.setPrototypeOf(draft.o, null))
  equal([Object.getPrototypeOf(bare.o), bare.o.k], [null, 1], 'and an object given another prototype')
  const hidden = edited({ o: { k: 1 } }, (draft) => void Object.defineProperty(draft.o, 'k', { enumerable: false }))
  equal([Object.keys(hidden.o), hidden.o.k], [[], 1], 'and a field made unlisted')
})

test('a draft edits shared paths independently, keeps untouched siblings by reference, and honours explicit intra-edit aliasing', () => {
  const shared = { leaf: 1 }
  const untouched = { keep: [1, 2, 3] }
  const data = { a: { ref: shared, keep: untouched }, b: { ref: shared } }
  const changed = edited(data, (draft) => {
    draft.a.ref.leaf = 2
  })
  equal(Object.keys(changed), ['a'], 'only the path edited appears in the delta')
  equal(changed.a.ref, { leaf: 2 }, 'edited branch has the new value')
  ok(changed.a.keep === untouched, 'untouched sibling inside edited branch is shared by reference')
  equal(shared.leaf, 1, 'original shared object is untouched')

  // Explicit intra-edit aliasing shares the edited node across both places
  const aliased = edited({ a: { n: 1 }, b: { ref: null } }, (draft) => {
    draft.b.ref = draft.a
    draft.a.n = 9
  })
  equal(aliased, { a: { n: 9 }, b: { ref: { n: 9 } } }, 'explicit intra-edit aliasing reflects subsequent edits')
  ok(aliased.b.ref === aliased.a, 'explicit intra-edit alias resolves to the same output object')
})

test('a draft copies what a kernel reads into and holds the rest as it is', () => {
  const at = new Date(0)
  const map = new Map([[1, 2]])
  const bare = Object.create(null)
  bare.n = 1
  const list = [1, 2, 3]
  delete list[1]
  list.length = 4
  const hidden = { shown: 1 }
  Object.defineProperty(hidden, 'kept', { value: 2, enumerable: false, writable: true, configurable: true })
  const data = { at, map, bare, list, hidden }
  const changed = edited(data, (draft) => {
    ok(draft.at === at && draft.map === map, 'what is opaque is the very value')
    ok(draft.bare !== bare && Object.getPrototypeOf(draft.bare) === null, 'a bare object is copied as one')
    draft.bare.n = 2
    draft.list.push(5)
    draft.hidden.shown = 3
  })
  equal(Object.keys(changed).sort(), ['bare', 'hidden', 'list'])
  equal([1 in changed.list, 3 in changed.list, changed.list.length], [false, false, 5], 'a hole stays a hole')
  equal(
    [changed.hidden.kept, Object.keys(changed.hidden)],
    [2, ['shown']],
    'and a key that is not listed stays unlisted',
  )
  throws(
    () =>
      edited(
        {
          get x() {
            return 1
          },
        },
        () => {},
      ),
    /through a getter/,
  )
  throws(() => edited({ x: 1 }, (draft) => draft), /gives nothing back/)
  throws(() => edited({ x: 1 }, (draft) => void delete draft.x), /removed x/)
})

test('a draft is lazy copy-on-write: untouched subtrees are not copied, reverted edits are empty, and frozen values stay frozen', () => {
  let untouchedReads = 0
  const untouched = new Proxy(
    { a: { b: 1 }, c: [1, 2, 3] },
    {
      ownKeys(target) {
        untouchedReads++
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, key) {
        untouchedReads++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const data = { count: 0, untouched, nested: { a: 1, keep: { v: 10 } } }

  // No-op edit: untouched subtree is never inspected
  equal(
    edited(data, () => {}),
    {},
  )
  equal(untouchedReads, 0, 'no-op edit never walks untouched subtrees')

  // Top-level edit: untouched sibling subtree is never inspected
  equal(
    edited(data, (draft) => void (draft.count = 1)),
    { count: 1 },
  )
  equal(untouchedReads, 0, 'top-level edit never walks untouched subtrees')

  // Nested edit shares untouched sibling branch by reference
  const nested = edited({ nested: { a: 1, keep: data.nested.keep } }, (draft) => void (draft.nested.a = 2))
  ok(nested.nested.keep === data.nested.keep && nested.nested.a === 2, 'untouched nested branch is shared by reference')

  // Mutation reverted back to original produces no change
  equal(
    edited({ nested: { a: 1 } }, (draft) => {
      draft.nested.a = 2
      draft.nested.a = 1
    }),
    {},
    'reverted nested edit produces no change',
  )

  // Assigning a frozen object read from data keeps it frozen inside the edit
  const frozen = Object.freeze({ x: 1 })
  throws(
    () =>
      edited({ a: { x: 0 }, b: frozen }, (draft) => {
        draft.a = frozen
        draft.a.x = 2
      }),
    TypeError,
    'frozen object assigned into draft remains frozen',
  )
})

test('a draft unwraps proxies in frozen containers, handles non-configurable/frozen/detached/reordered edits, and keeps shared paths independent', () => {
  // Only the kernel opens fresh containers, including those that hold a draft.
  const history = new History(core)
  const captured = (input, edit) => {
    const delta = edited(history.take(input), edit)
    return history.take(delta, 'data', draftsOf(delta))
  }
  // Diamond shared DAG: editing through a.b.d changes only a, leaving x untouched and uncopied
  const d = { v: 1 }
  const b = { d }
  const x = { ref: d }
  const dag = edited({ a: { b }, x }, (draft) => void (draft.a.b.d.v = 2))
  equal('x' in dag, false, 'other alias of shared DAG leaf is untouched and omitted from delta')
  equal(dag.a.b.d.v, 2, 'edited path has the new value')
  equal(d.v, 1, 'original DAG leaf is untouched')

  // Detached child edited after parent slot is overwritten or truncated does not overwrite the new slot
  {
    const detached = edited({ a: { b: { n: 1 } }, arr: [{ v: 1 }, { v: 2 }] }, (draft) => {
      const sub = draft.a.b
      draft.a.b = { fresh: true }
      sub.n = 99
      const tail = draft.arr[1]
      draft.arr.length = 1
      tail.v = 88
    })
    equal(
      detached,
      { a: { b: { fresh: true } }, arr: [{ v: 1 }] },
      'mutating detached/truncated children does not resurrect them',
    )
  }

  // Array reverse swapping draft proxies + mutating a swapped element
  {
    const rev = edited({ items: [{ id: 1 }, { id: 2 }, { id: 3 }] }, (draft) => {
      draft.items.reverse()
      draft.items[0].id = 30
    })
    equal(
      rev,
      { items: [{ id: 30 }, { id: 2 }, { id: 1 }] },
      'reversing array of drafts and mutating swapped element matches plain model',
    )
  }

  // Frozen user container holding a draft proxy unwraps cleanly and does not leak a Proxy
  const boxed = captured({ a: { n: 1 }, b: null }, (draft) => {
    draft.b = Object.freeze({ box: draft.a })
    draft.a.n = 99
  })
  ok(
    boxed.b.box === boxed.a && boxed.b.box.n === 99 && Object.isFrozen(boxed.b),
    'frozen container unwraps proxy to final copy',
  )
  // And the returned value freezes cleanly in the kernel without Proxy invariant errors
  Object.freeze(boxed.b.box)

  // Non-configurable property definition and Object.freeze(draft.o) do not crash on Proxy invariants
  equal(
    edited({ o: { k: 1 } }, (draft) => void Object.defineProperty(draft.o, 'k', { configurable: false, value: 2 })),
    { o: { k: 2 } },
    'defineProperty with configurable: false succeeds',
  )
  equal(
    edited({ o: { k: 1 }, p: 2 }, (draft) => void Object.freeze(draft.o)),
    {},
    'Object.freeze on unchanged draft produces empty delta',
  )
  equal(
    edited({ o: { k: 1 }, p: 2 }, (draft) => {
      Object.freeze(draft.o)
      draft.p = 3
    }),
    { p: 3 },
    'Object.freeze on unchanged draft preserves sibling edit',
  )
  equal(
    edited({ o: { k: 1 } }, (draft) => {
      draft.o.k = 2
      Object.freeze(draft.o)
    }),
    { o: { k: 2 } },
    'mutating then freezing a draft produces the change cleanly',
  )
  const nestedFrozen = edited({ o: { inner: { v: 1 } } }, (draft) => {
    Object.freeze(draft.o)
    draft.o.inner.v = 2
  })
  equal(nestedFrozen, { o: { inner: { v: 2 } } }, 'mutating nested child after freezing parent draft works cleanly')

  const lockedProp = edited({ o: Object.freeze({ inner: Object.freeze({ v: 1 }) }) }, (draft) => {
    Object.defineProperty(draft.o, 'inner', { writable: false, configurable: false })
    draft.o.inner.v = 2
  })
  equal(
    lockedProp,
    { o: { inner: { v: 2 } } },
    'locking an unwrapped plain child via defineProperty still allows editing the child',
  )

  // R1-1: Object.getOwnPropertyDescriptors on a frozen draft array reports writable: true length without Proxy invariant crash
  {
    const frozenArr = Object.freeze([1, 2, 3])
    let lenDesc
    const res = edited({ arr: frozenArr, len: 0 }, (draft) => {
      lenDesc = Object.getOwnPropertyDescriptors(draft.arr).length
      draft.len = lenDesc.value
    })
    equal([res.len, lenDesc.writable, lenDesc.value], [3, true, 3], 'frozen array length descriptor is writable')
  }

  // R1-2: setter `this` binds to proxy (no dropped edits or leaked proxies), and Object.create(draft.o) writes to child alone
  {
    const dropRes = edited({ o: { b: 1 } }, (draft) => {
      Object.defineProperty(draft.o, 'x', {
        set(v) {
          this.b = v
        },
        configurable: true,
        enumerable: true,
      })
      draft.o.x = 99
      delete draft.o.x
    })
    equal(dropRes, { o: { b: 99 } }, 'setter write through this is tracked in written and not dropped')

    const leakInput = history.take({ o: { a: { n: 1 }, flag: 0 } })
    const leakRes = captured(leakInput, (draft) => {
      Object.defineProperty(draft.o, 'x', {
        set(v) {
          this.target = v
        },
        configurable: true,
        enumerable: true,
      })
      draft.o.x = { box: draft.o.a }
      delete draft.o.x
      draft.o.flag = 1
    })
    ok(
      leakRes.o.target.box === leakInput.o.a,
      'setter write holding draft proxy unwraps to original without leaking Proxy',
    )
    Object.freeze(leakRes.o.target.box)

    let childVal = 0
    const protoRes = edited({ o: Object.freeze({ k: 1 }) }, (draft) => {
      const child = Object.create(draft.o)
      child.k = 2
      childVal = child.k
    })
    equal(
      [protoRes, childVal],
      [{}, 2],
      'writing to Object.create(draft.o) defines on child and leaves draft.o untouched',
    )

    // R2-1: writing through Object.create(draft.o) onto an accessor on unmaterialized orig refuses instead of invoking setter
    const accessorOrig = {}
    let setterCalls = 0
    Object.defineProperty(accessorOrig, 'g', {
      get() {
        return 1
      },
      set() {
        setterCalls++
      },
      enumerable: true,
    })
    throws(
      () =>
        edited({ o: accessorOrig }, (draft) => {
          const child = Object.create(draft.o)
          child.g = 2
        }),
      /through a getter/,
      'Object.create(draft.o) write onto unmaterialized orig accessor refuses with getter TypeError',
    )
    equal(setterCalls, 0, 'unmaterialized orig setter is never invoked')
  }

  // R1-3: marking an unwrapped plain child non-writable before freeze/seal/configurable:false still wraps it
  {
    const innerOrig = Object.freeze({ v: 1 })
    const oOrig = Object.freeze({ inner: innerOrig })
    for (const lock of [
      (o) => Object.freeze(o),
      (o) => Object.seal(o),
      (o) => Object.defineProperty(o, 'inner', { configurable: false }),
    ]) {
      const out = edited({ o: oOrig }, (draft) => {
        Object.defineProperty(draft.o, 'inner', { writable: false })
        lock(draft.o)
        draft.o.inner.v = 2
      })
      equal(out, { o: { inner: { v: 2 } } }, 'non-writable plain child locked before edit still edits copy')
      equal(innerOrig.v, 1, 'original inner object stays untouched')
    }
  }

  // R1-4: defineProperty creating a new key without value/get/set (e.g. after truncation) records written and does not resurrect
  {
    const redefined = edited({ arr1: [1], arr2: [{ n: 1 }] }, (draft) => {
      draft.arr1.length = 0
      Object.defineProperty(draft.arr1, '0', { enumerable: true, writable: true, configurable: true })
      const item = draft.arr2[0]
      draft.arr2.length = 0
      Object.defineProperty(draft.arr2, '0', { enumerable: true, writable: true, configurable: true })
      item.n = 99
    })
    equal(
      redefined,
      { arr1: [undefined], arr2: [undefined] },
      'value-less defineProperty records written and detaches truncated child',
    )
  }

  // Freezing the root draft after mutating a child keeps only the edited path under Decision 4
  {
    const A = { v: 1 }
    const r = edited({ r0: A, r1: [A] }, (d) => {
      d.r0.z = 1
      Object.freeze(d)
    })
    equal(r, { r0: { v: 1, z: 1 } }, 'freezing root draft keeps only edited path under Decision 4')
  }

  // Frozen box holding the root draft + freezing an untouched shared sibling leaves the sibling untouched
  {
    const A = { n: 1 }
    const r = edited({ r0: A, r1: A }, (d) => {
      d.r1.z = Object.freeze({ box: d })
      Object.freeze(d.r0)
    })
    equal('r0' in r, false, 'untouched shared sibling r0 is omitted from delta')
    // The kernel would reject this cycle. Inspect its resolved edge before capture.
    const root = draftsOf(r).resolve(r.r1.z.box)
    ok(root.r1 === r.r1 && root.r0 === A, 'frozen box holding root unwraps both edited r1 and untouched r0')
  }

  // Frozen box holding an untouched draft inside an unfrozen array or object resolves to the original input object
  {
    const input = history.take({ r1: { n: 1 } })
    const inArr = captured(input, (d) => {
      d.z = [Object.freeze({ box: d.r1 })]
    })
    ok(inArr.z[0].box === input.r1 && Object.isFrozen(inArr.z[0]), 'frozen box inside new array reuses original')

    const inObj = captured(input, (d) => {
      d.z = { w: Object.freeze({ box: d.r1 }) }
    })
    ok(inObj.z.w.box === input.r1 && Object.isFrozen(inObj.z.w), 'frozen box inside new object reuses original')

    const assigned = captured(input, (d) => {
      d.z = {}
      d.z.w = Object.freeze({ box: d.r1 })
    })
    ok(
      assigned.z.w.box === input.r1 && Object.isFrozen(assigned.z.w),
      'frozen box assigned onto new object reuses original',
    )

    const nested = captured(input, (d) => {
      d.z = [Object.freeze({ w: { box: d.r1 } })]
    })
    ok(
      nested.z[0].w.box === input.r1 && Object.isFrozen(nested.z[0]),
      'draft through mixed frozen/unfrozen containers reuses original',
    )
  }
})

test('differential fuzz: per-path draft matches tree-copied plain model across 1000 seeded shared acyclic graphs and shares untouched subtrees', () => {
  const mulberry32 = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const isPlainObj = (v) => {
    if (typeof v !== 'object' || v === null) return false
    const p = Object.getPrototypeOf(v)
    return p === null || p === Object.prototype || (Array.isArray(v) && p === Array.prototype)
  }
  // Plain model of Decision 4: deep copy as a tree (a value reached twice becomes two independent values), run edit, freeze.
  const deepCopyAsTree = (value) => {
    if (!isPlainObj(value)) return value
    const out = Array.isArray(value)
      ? (() => {
          const arr = []
          arr.length = value.length
          return arr
        })()
      : Object.create(Object.getPrototypeOf(value))
    for (const k of Reflect.ownKeys(value)) {
      if (Array.isArray(value) && k === 'length') continue
      const d = Reflect.getOwnPropertyDescriptor(value, k)
      if (!d || !('value' in d)) continue
      Object.defineProperty(out, k, {
        value: deepCopyAsTree(d.value),
        writable: true,
        enumerable: d.enumerable,
        configurable: true,
      })
    }
    return out
  }
  // Some operations introduce cycles. Compare even those edits before kernel validation,
  // following a draft through the same resolver the kernel uses for an object field.
  const resolve = (value, drafts) =>
    drafts && typeof value === 'object' && value !== null ? drafts.resolve(value) : value
  const freezeAll = (value, drafts, seen = new Set()) => {
    if (!isPlainObj(value) || seen.has(value)) return
    seen.add(value)
    Object.freeze(value)
    for (const k of Reflect.ownKeys(value)) {
      if (Array.isArray(value) && k === 'length') continue
      const d = Reflect.getOwnPropertyDescriptor(value, k)
      if (d && 'value' in d) freezeAll(resolve(d.value, drafts), drafts, seen)
    }
  }
  // Compare two values strictly by value (prototype, array length & holes, own keys, enumerability, nested values),
  // supporting intra-edit cycles via pair memoization so self-referencing edits never overflow the stack.
  const sameByValue = (a, b, drafts, seen = new Map()) => {
    if (Object.is(a, b)) return true
    if (!isPlainObj(a) || !isPlainObj(b)) return false
    if (Array.isArray(a) !== Array.isArray(b)) return false
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
    if (Array.isArray(a) && a.length !== b.length) return false
    let paired = seen.get(a)
    if (paired?.has(b)) return true
    if (paired === undefined) {
      paired = new Set()
      seen.set(a, paired)
    }
    paired.add(b)
    const ka = Reflect.ownKeys(a).filter((k) => !(Array.isArray(a) && k === 'length'))
    const kb = Reflect.ownKeys(b).filter((k) => !(Array.isArray(b) && k === 'length'))
    if (ka.length !== kb.length) return false
    for (const k of ka) {
      const da = Reflect.getOwnPropertyDescriptor(a, k)
      const db = Reflect.getOwnPropertyDescriptor(b, k)
      if (!da || !db || 'value' in da !== 'value' in db || da.enumerable !== db.enumerable) return false
      if ('value' in da && !sameByValue(resolve(da.value, drafts), db.value, drafts, seen)) return false
    }
    return true
  }
  const walkTo = (root, path) => {
    let cur = root
    for (const k of path) {
      if (typeof cur !== 'object' || cur === null || !Object.hasOwn(cur, k)) return undefined
      cur = cur[k]
    }
    return cur
  }
  const runOps = (ops) => (target) => {
    for (const op of ops) {
      const at = walkTo(target, op.path)
      if (typeof at !== 'object' || at === null) continue
      const key = Array.isArray(at) ? String(Math.min(op.v % 3, at.length)) : op.key
      try {
        switch (op.kind) {
          case 'set':
            at[key] = op.v
            break
          case 'alias': {
            const other = walkTo(target, op.path2)
            if (other !== undefined) at[key] = other
            break
          }
          case 'setFresh':
            if (!Array.isArray(at)) at[key] = { fresh: op.v, ref: walkTo(target, op.path2) ?? null }
            break
          case 'push':
            if (Array.isArray(at)) at.push(op.v)
            else at[key] = [op.v]
            break
          case 'pop':
            if (Array.isArray(at) && at.length > 0) at.pop()
            break
          case 'reverse':
            if (Array.isArray(at)) at.reverse()
            break
          case 'truncate':
            if (Array.isArray(at) && at.length > 0) at.length = Math.max(0, at.length - 1)
            break
          case 'deleteNested':
            if (at !== target && !Array.isArray(at)) delete at[key]
            break
          case 'freeze':
            Object.freeze(at)
            break
          case 'define':
            if (!Array.isArray(at) && Object.isExtensible(at)) {
              Object.defineProperty(at, key, {
                value: op.v,
                writable: true,
                enumerable: at === target ? true : op.enum,
                configurable: true,
              })
            }
            break
          case 'setProtoNull':
            if (at !== target && !Array.isArray(at) && Object.isExtensible(at)) Object.setPrototypeOf(at, null)
            break
          case 'revert':
            if (!Array.isArray(at) && Object.hasOwn(at, key)) {
              const old = at[key]
              at[key] = '__tmp__'
              at[key] = old
            }
            break
          case 'box':
            at[key] = Object.freeze({ box: walkTo(target, op.path2) })
            break
          case 'arrBox':
            at[key] = [Object.freeze({ box: walkTo(target, op.path2) })]
            break
          case 'objBox':
            at[key] = { w: Object.freeze({ box: walkTo(target, op.path2) }) }
            break
        }
      } catch {
        // Ignore operations rejected identically by frozen/non-extensible objects in both draft and plain model
      }
    }
  }
  const kinds = [
    'set',
    'set',
    'set',
    'alias',
    'setFresh',
    'push',
    'pop',
    'reverse',
    'truncate',
    'deleteNested',
    'freeze',
    'define',
    'setProtoNull',
    'revert',
    'box',
    'arrBox',
    'objBox',
  ]
  const pathKeys = ['r0', 'r1', 'f0', 'f1', '0', '1']
  const propKeys = ['f0', 'f1', 'n', 'z']

  for (let seed = 1; seed <= 1000; seed++) {
    const rng = mulberry32(seed)
    const pick = (xs) => xs[Math.floor(rng() * xs.length)]
    // Build a layered acyclic DAG with heavy sharing (layers 0..2 only point to strictly higher layers -> guaranteed acyclic)
    const leaves = Array.from({ length: 3 }, (_, i) => (rng() < 0.25 ? [i, i + 1] : { v: i }))
    const mids = Array.from({ length: 3 }, () => {
      if (rng() < 0.3) return [pick(leaves), pick(leaves)]
      const o = rng() < 0.2 ? Object.create(null) : {}
      o.f0 = pick(leaves)
      o.f1 = rng() < 0.6 ? pick(leaves) : Math.floor(rng() * 10)
      return o
    })
    const untouchedSibling = { sentinel: seed, nested: [1, 2] }
    const input = {
      r0: pick(mids),
      r1: pick(mids),
      untouched: untouchedSibling,
      n: 1,
    }
    const model = deepCopyAsTree(input)
    freezeAll(input)

    const ops = Array.from({ length: 1 + Math.floor(rng() * 5) }, () => ({
      kind: pick(kinds),
      path: Array.from({ length: Math.floor(rng() * 4) }, () => pick(pathKeys)),
      path2: Array.from({ length: Math.floor(rng() * 3) }, () => pick(pathKeys)),
      v: Math.floor(rng() * 100),
      key: pick(propKeys),
      enum: rng() < 0.7,
    }))

    const delta = edited(input, runOps(ops))
    runOps(ops)(model)
    freezeAll(model)

    // 1. Every returned value freezes cleanly (no leaked draft Proxy anywhere)
    const drafts = draftsOf(delta)
    freezeAll(delta, drafts)
    // 2. Untouched top-level field is omitted from delta and keeps original identity
    equal('untouched' in delta, false, `seed ${seed}: untouched top-level field omitted from delta`)
    const combined = { ...input, ...delta }
    ok(combined.untouched === untouchedSibling, `seed ${seed}: untouched top-level field shares original object`)
    // 3. Exact value equality against tree-copied plain model
    ok(sameByValue(combined, model, drafts), `seed ${seed}: draft matches tree-copied plain model by value`)
  }
})

for (const [name, kernel] of kernels) {
  test(`${name}: answers can read the frozen arguments and work inputs and sort a copy`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const first = ({ ids }) => {
      ok(Object.isFrozen(ids))
      return [...ids].sort()[0]
    }
    const s = sys.start(
      's',
      state()({
        answers: (answer) => ({
          DIRECT: answer({
            work: first,
            done: (outcome, { args, input }) => {
              ok(args === input && Object.isFrozen(args.ids))
              return outcome.value
            },
          }),
          PREPARED: answer({
            prepare: (args) => {
              // prepare can pass arguments to a helper with a mutable signature, but the values stay frozen.
              throws(() => args.id++, TypeError)
              throws(() => args.ids.sort(), TypeError)
              return { ids: [args.id, ...args.ids] }
            },
            work: first,
          }),
        }),
      }),
    )
    equal(await sys.ask(s, 'DIRECT', { ids: [3, 2] }).outcome, { ok: true, value: 2 })
    equal(await sys.ask(s, 'PREPARED', { id: 3, ids: [2, 1] }).outcome, { ok: true, value: 1 })
    equal(defects, [])
  })

  // ---- A load that asks ----

  test(`${name}: a load that asks hands done how the ask ended, and asks again when what it asks with changes`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const files = state()({
      data: { asked: [] },
      answers: (answer) => ({
        READ: answer({
          prepare: (args, { refuse }) => {
            if (args.path === 'gone') throw refuse('missing', 'no such file', { path: args.path })
            return args
          },
          work: async (args, { progress }) => {
            progress({ read: 1 })
            progress({ read: 2 })
            return `text of ${args.path}`
          },
          done: (outcome) => (outcome.ok ? outcome.value : undefined),
        }),
      }),
    })
    const reader = state()({
      data: { path: 'a', ended: [], heard: [] },
      on: { OPEN: (event) => ({ data: { path: event.path } }) },
      loads: (load) => ({
        text: load('files', 'READ', {
          from: ['path'],
          args: (data) => ({ path: data.path }),
          progress: (update, { data }) => ({ data: { heard: [...data.heard, update.read] } }),
          done: (ended, { data }) => ({ data: { ended: [...data.ended, ended] } }),
        }),
      }),
    })
    sys.start('files', files)
    const r = sys.start('reader', reader)
    await sys.settled()
    equal(
      sys.read(r).data.ended,
      [{ ok: true, value: 'text of a' }],
      'done is handed the ask’s answer, as the ask ended and not as work that gave it',
    )
    equal(sys.read(r).data.heard, [1, 2], 'and progress is handed what the answer reported, in order, before done')

    sys.send(r, { type: 'OPEN', path: 'gone' })
    await sys.settled()
    equal(
      sys.read(r).data.ended.at(-1),
      { ok: false, failure: { kind: 'missing', message: 'no such file', path: 'gone' } },
      'a refusal reaches done as the ask’s, with its kind and what it carries',
    )
    equal(defects, [], 'with no defect')
  })

  test(`${name}: a load that asks hands progress each update the answer reported together, in order`, async (t) => {
    const { sys, defects } = make(t, kernel)
    // A peer reports what it has in batches: here two updates at once, then its answer
    sys.attach({
      tell() {},
      follow: () => () => {},
      ask: (_to, _name, _args, progress, done) => {
        progress([{ read: 1 }, { read: 2 }])
        done({ ok: true, value: 'text' })
        return () => {}
      },
    })
    const reader = state()({
      data: { heard: [], ended: [] },
      loads: (load) => ({
        text: load({ peer: 'files' }, 'READ', {
          progress: (update, { data }) => ({ data: { heard: [...data.heard, update.read] } }),
          done: (ended, { data }) => ({ data: { ended: [...data.ended, ended] } }),
        }),
      }),
    })
    const r = sys.start('reader', reader)
    await sys.settled()
    equal(
      [sys.read(r).data.heard, sys.read(r).data.ended],
      [[1, 2], [{ ok: true, value: 'text' }]],
      'each update of the batch reaches progress, before done',
    )
    equal(defects, [], 'with no defect')
  })

  test(`${name}: a load that asks for each key asks with each, and is handed its key`, async (t) => {
    const { sys } = make(t, kernel)
    const echo = state()({ answers: { ECHO: (args) => `${args.of}!` } })
    const many = state()({
      data: { keys: ['x', 'y'], got: {} },
      loads: (load) => ({
        each: load('echo', 'ECHO', {
          each: 'keys',
          args: (key) => ({ of: key }),
          done: (ended, { data, key }) => ({ data: { got: { ...data.got, [key]: ended.ok ? ended.value : null } } }),
        }),
      }),
    })
    sys.start('echo', echo)
    const m = sys.start('many', many)
    await sys.settled()
    equal(sys.read(m).data.got, { x: 'x!', y: 'y!' })
  })

  // ---- What an ask or a view is handed where its arguments are left out, and where `undefined` is written ----

  /**
   * A state that answers PING, which declares no arguments, and MAYBE, whose arguments may be `undefined`, recording
   * what each was handed; PAGE, whose arguments may all be left out; and FIND and NAME, whose arguments are a value or
   * `undefined`, each answering a number.
   */
  const answering = (seen) =>
    state()({
      answers: {
        PING: (args) => (seen.push(args), 'pong'),
        MAYBE: (args) => (seen.push(args), 'maybe'),
        PAGE: (args) => `page ${args.page ?? 1}`,
        FIND: (args) => (args === undefined ? 0 : args.id.length),
        NAME: (args) => (args === undefined ? 0 : args.length),
      },
    })
  const ended =
    (key) =>
    (outcome, { data }) => ({ data: { ended: [...data.ended, [key, outcome.ok && outcome.value]] } })

  test(`${name}: a load that asks with its args left out hands the answer {}, one or one for each key`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = []
    const asker = state()({
      data: { keys: ['x'], ended: [] },
      loads: (load) => ({
        plain: load('svc', 'PING', { done: ended('plain') }),
        each: load('svc', 'PING', { each: 'keys', done: ended('each') }),
      }),
    })
    sys.start('svc', answering(seen))
    const a = sys.start('asker', asker)
    await sys.settled()
    equal(sys.read(a).data.ended.length, 2, 'both were answered')
    equal(seen, [{}, {}], 'and each handed its answer {}')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: work that asks with its args left out hands the answer {}, and one that writes undefined, undefined`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = []
    const asker = state()({
      data: { ended: [] },
      loads: (load) => ({
        asked: load({
          work: async (_input, { ask }) => [(await ask('svc', 'PING')).ok, (await ask('svc', 'MAYBE', undefined)).ok],
          done: ended('work'),
        }),
      }),
    })
    sys.start('svc', answering(seen))
    const a = sys.start('asker', asker)
    await sys.settled()
    equal(sys.read(a).data.ended, [['work', [true, true]]], 'both were answered')
    equal(seen, [{}, undefined], 'the one left out with {}, the one written as it was written')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: a call that asks, called with nothing, hands the answer {}`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = []
    const asker = state()({
      data: { ended: [] },
      on: { GO: (_event, { call }) => void call('ping') },
      calls: ({ single }) => ({ ping: single('svc', 'PING', { done: ended('call') }) }),
    })
    sys.start('svc', answering(seen))
    const a = sys.start('asker', asker)
    sys.send(a, { type: 'GO' })
    await sys.settled()
    equal(sys.read(a).data.ended, [['call', 'pong']], 'it was answered')
    equal(seen, [{}], 'with {}')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: an answer to an ask that declares no arguments is handed {}, an empty table, by every form`, async (t) => {
    const followed = []
    const { sys, defects } = make(t, kernel, {
      views: (feature, view, args, rows) => (followed.push(args), rows(1), () => {}),
    })
    const seen = []
    const asker = state()({
      data: { keys: ['x'], ended: [] },
      on: { GO: (_event, { call }) => void call('ping') },
      follows: (follow) => ({
        count: follow({ feature: 'f', view: 'count', updated: () => {} }),
        each: follow({ feature: 'f', view: 'count', each: 'keys', updated: () => {} }),
      }),
      loads: (load) => ({
        plain: load('svc', 'PING', { done: ended('plain') }),
        each: load('svc', 'PING', { each: 'keys', done: ended('each') }),
        work: load({ work: async (_input, { ask }) => (await ask('svc', 'PING')).ok, done: ended('work') }),
      }),
      calls: ({ single }) => ({ ping: single('svc', 'PING', { done: ended('call') }) }),
    })
    const svc = sys.start('svc', answering(seen))
    const a = sys.start('asker', asker)
    await sys.settled()
    sys.send(a, { type: 'GO' })
    await sys.ask(svc, 'PING')
    await sys.settled()
    equal(sys.read(a).data.ended.length, 4, 'each ask was answered')
    equal(seen.length, 5, 'each of the five forms asked once')
    for (const args of [...seen, ...followed])
      ok(
        typeof args === 'object' && args !== null && Object.getPrototypeOf(args) === Object.prototype,
        'each was handed a table',
      )
    equal(
      [...seen, ...followed].map((args) => Reflect.ownKeys(args)),
      [[], [], [], [], [], [], []],
      'with no field',
    )
    equal(defects, [], 'with no defect')
  })

  test(`${name}: a call that asks with no args hands on what it is called with, null or undefined written, as it was written`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = []
    const asker = state()({
      data: { ended: [] },
      on: { GO: (_event, { call }) => void (call('ping', null), call('maybe', undefined)) },
      calls: ({ single }) => ({
        ping: single('svc', 'PING', { done: ended('ping') }),
        maybe: single('svc', 'MAYBE', { done: ended('maybe') }),
      }),
    })
    const svc = sys.start('svc', answering(seen))
    const a = sys.start('asker', asker)
    await sys.settled()
    sys.send(a, { type: 'GO' })
    await sys.ask(svc, 'PING')
    await sys.settled()
    equal(sys.read(a).data.ended.length, 2, 'each ask was answered')
    equal(seen, [null, undefined, {}], 'each call handed on what it was called with, then the program its {}')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: an ask a program makes with its args left out hands the answer {}, and undefined written as it is`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = []
    const svc = sys.start('svc', answering(seen))
    const left = await sys.ask(svc, 'PING')
    const written = await sys.ask(svc, 'MAYBE', undefined)
    equal(
      [left, written].map((outcome) => outcome.ok),
      [true, true],
      'each was answered',
    )
    equal(seen, [{}, undefined], 'what was left out with {}, what was written as it was written')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: a view followed with its args left out is handed {}, as one that declares none`, async (t) => {
    const followed = []
    const { sys, defects } = make(t, kernel, {
      views: (feature, view, args, rows) => (followed.push([view, args]), rows(1), () => {}),
    })
    const follower = state()({
      data: { rows: 0 },
      follows: (follow) => ({
        count: follow({ feature: 'f', view: 'count', updated: (rows) => ({ data: { rows } }) }),
      }),
    })
    const f = sys.start('follower', follower)
    await sys.settled()
    equal(sys.read(f).data.rows, 1, 'it was followed')
    equal(followed, [['count', {}]], 'with {}')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: a load, a follow and a call whose args is written undefined are handed {}, as where it is left out`, async (t) => {
    const followed = []
    const { sys, defects } = make(t, kernel, {
      views: (feature, view, args, rows) => (followed.push([view, args]), rows(1), () => {}),
    })
    const seen = []
    const filter = undefined
    const asker = state()({
      data: { rows: 0, ended: [] },
      on: { GO: (_event, { call }) => void call('ping') },
      loads: (load) => ({
        page: load('svc', 'PAGE', {
          args: filter === undefined ? undefined : () => ({ page: filter }),
          done: ended('page'),
        }),
        pinged: load('svc', 'PING', { args: undefined, done: ended('load') }),
      }),
      follows: (follow) => ({
        count: follow({
          feature: 'f',
          view: 'count',
          args: filter === undefined ? undefined : () => ({ page: filter }),
          updated: (rows) => ({ data: { rows } }),
        }),
      }),
      calls: ({ single }) => ({ ping: single('svc', 'PING', { args: undefined, done: ended('call') }) }),
    })
    sys.start('svc', answering(seen))
    const a = sys.start('asker', asker)
    await sys.settled()
    sys.send(a, { type: 'GO' })
    await sys.settled()
    equal(
      Object.fromEntries(sys.read(a).data.ended),
      { page: 'page 1', load: 'pong', call: 'pong' },
      'each ask was answered, the page read from {}',
    )
    equal(seen, [{}, {}], 'the load and the call each handed {}')
    equal(sys.read(a).data.rows, 1, 'the view was followed')
    equal(followed, [['count', {}]], 'with {}')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: an answer whose arguments may all be left out reads one of them where the asker left them out`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const asker = state()({
      data: { ended: [] },
      loads: (load) => ({ page: load('svc', 'PAGE', { done: ended('page') }) }),
    })
    sys.start('svc', answering([]))
    const a = sys.start('asker', asker)
    await sys.settled()
    equal(sys.read(a).data.ended, [['page', 'page 1']], 'it read the field from {}, and answered')
    equal(defects, [], 'with no defect')
  })

  test(`${name}: an answer whose arguments are a value or undefined answers what it was given, written either way`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const asker = state()({
      data: { ended: [] },
      loads: (load) => ({
        find: load('svc', 'FIND', { args: () => ({ id: 'abc' }), done: ended('find') }),
        name: load('svc', 'NAME', { args: () => 'ab', done: ended('name') }),
        unnamed: load({
          work: async (_input, { ask }) => {
            const found = await ask('svc', 'FIND', undefined)
            const named = await ask('svc', 'NAME', undefined)
            return [found.ok && found.value, named.ok && named.value]
          },
          done: ended('unnamed'),
        }),
      }),
    })
    sys.start('svc', answering([]))
    const a = sys.start('asker', asker)
    await sys.settled()
    equal(
      Object.fromEntries(sys.read(a).data.ended),
      { find: 3, name: 2, unnamed: [0, 0] },
      'each answers a number, from what was written and from undefined',
    )
    equal(defects, [], 'with no defect')
  })

  test(`${name}: undefined written by work that asks a peer reaches the system joined as undefined`, async (t) => {
    const window = make(t, kernel)
    const backend = make(t, kernel)
    const seen = []
    backend.sys.start('brain', answering(seen))
    window.sys.attach(backend.sys.port)
    const asker = defineNet({ peers: { brain: true } }).state()({
      data: { ended: [] },
      loads: (load) => ({
        asked: load({
          work: async (_input, { ask }) => [
            (await ask({ peer: 'brain' }, 'MAYBE', undefined)).ok,
            (await ask({ peer: 'brain' }, 'PING')).ok,
          ],
          done: ended('peer'),
        }),
      }),
    })
    const a = window.sys.start('asker', asker)
    for (let i = 0; i < 4; i++) {
      await window.sys.settled()
      await backend.sys.settled()
    }
    equal(window.sys.read(a).data.ended, [['peer', [true, true]]], 'both were answered')
    equal(seen, [undefined, {}], 'what was written as it was written, and what was left out as {}')
    equal([window.defects, backend.defects], [[], []], 'with no defect')
  })

  test(`${name}: a load whose name resolve refuses is handed a failed ask, and an ask nobody answers its kind`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const refusing = (bare) => {
      if (bare === 'nobody') throw new Error('no feature is called nobody')
      return bare
    }
    const loads = defineNet({ resolve: refusing }).state()({
      data: { ended: {} },
      loads: (load) => ({
        refused: load('nobody', 'READ', {
          done: (ended, { data }) => ({ data: { ended: { ...data.ended, refused: ended } } }),
        }),
        absent: load('absent', 'READ', {
          done: (ended, { data }) => ({
            data: { ended: { ...data.ended, absent: ended.ok ? 'ok' : ended.failure.kind } },
          }),
        }),
      }),
    })
    const s = sys.start('s', loads)
    await sys.settled()
    const { refused, absent } = sys.read(s).data.ended
    equal(
      [refused.ok, refused.failure.kind, refused.failure.message, absent],
      [false, 'failed', 'no feature is called nobody', 'unavailable'],
      'what resolve said is how the ask failed, and a name nothing runs under is unavailable',
    )
    equal(defects, [], 'and neither is a defect: done had it')
  })

  test(`${name}: a load that asks a peer asks the system joined, by its name or as a peer`, async (t) => {
    const window = make(t, kernel)
    const backend = make(t, kernel)
    backend.sys.start(
      'brain',
      state()({
        answers: (answer) => ({
          SURFACE: answer({
            work: (args, { progress }) => (progress(1), { for: args.surface }),
            done: (outcome) => outcome.value,
          }),
        }),
      }),
    )
    window.sys.attach(backend.sys.port)
    const surface = defineNet({ peers: { brain: true } }).state()({
      data: { named: null, asPeer: null, heard: [] },
      loads: (load) => ({
        named: load('brain', 'SURFACE', {
          args: () => ({ surface: 'notes' }),
          progress: (update, { data }) => ({ data: { heard: [...data.heard, update] } }),
          done: (ended) => ({ data: { named: ended } }),
        }),
        asPeer: load({ peer: 'brain' }, 'SURFACE', {
          args: () => ({ surface: 'logs' }),
          done: (ended) => ({ data: { asPeer: ended } }),
        }),
      }),
    })
    const s = window.sys.start('notes', surface)
    await window.sys.settled()
    await backend.sys.settled()
    await window.sys.settled()
    equal(window.sys.read(s).data, {
      named: { ok: true, value: { for: 'notes' } },
      asPeer: { ok: true, value: { for: 'logs' } },
      heard: [1],
    })
  })

  test(`${name}: a load that asks and is dropped hands done nothing`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const gate = later()
    const asked = []
    const slow = state()({
      answers: (answer) => ({
        WAIT: answer({
          work: (_input, { signal }) => (asked.push(signal), gate.promise),
          done: (outcome) => outcome.value,
        }),
      }),
    })
    const loader = state()({
      data: { ended: [] },
      initial: 'on',
      states: {
        on: {
          on: { OFF: () => ({ at: 'off' }) },
          loads: (load) => ({
            w: load('slow', 'WAIT', { done: (ended, { data }) => ({ data: { ended: [...data.ended, ended] } }) }),
          }),
        },
        off: {},
      },
    })
    sys.start('slow', slow)
    const l = sys.start('l', loader)
    await new Promise((resolve) => setTimeout(resolve, 0))
    equal(asked.length, 1, 'the load asked')
    sys.send(l, { type: 'OFF' })
    gate.resolve('late')
    await sys.settled()
    equal([sys.read(l).at, sys.read(l).data.ended], ['off', []], 'done never ran for the load that was dropped')
    equal(defects, [])
  })

  // ---- A change written as an edit of a draft ----

  test(`${name}: a draft's edit is the change, sharing what it did not touch and refusing non-plain state data`, async (t) => {
    const { sys, defects } = make(t, kernel)
    throws(
      () => state()({ data: { handle: new Opaque(1) } }),
      /not plain data/,
      'non-plain class instance in state data is refused by define',
    )
    const runs = state()({
      data: {
        runs: { a: { status: 'running', steps: [1, 2] }, b: { status: 'running', steps: [3] } },
        other: { kept: [1] },
        n: 0,
      },
      on: {
        FINISH: (event) => ({
          data: (draft) => {
            draft.runs[event.id].status = 'done'
            draft.runs[event.id].steps.push(9)
            draft.n += 1
          },
        }),
        NOTHING: () => ({ data: () => {} }),
      },
    })
    const s = sys.start('runs', runs)
    await sys.settled()
    const before = sys.read(s).data
    sys.send(s, { type: 'FINISH', id: 'a' })
    await sys.settled()
    const after = sys.read(s).data
    equal(after.runs.a, { status: 'done', steps: [1, 2, 9] }, 'what was edited in place is changed')
    equal(after.n, 1)
    ok(after.runs.b === before.runs.b, 'a part the edit did not touch is the very value it was')
    ok(after.other === before.other, 'and so is a field it did not touch')
    ok(Object.isFrozen(after.runs.a.steps), 'what the edit made is frozen once it is the state’s')
    ok(Object.isFrozen(before.runs.a.steps) && before.runs.a.steps.length === 2, 'and what was read is unchanged')

    sys.send(s, { type: 'NOTHING' })
    await sys.settled()
    ok(sys.read(s).data.runs === after.runs, 'an edit that changes nothing changes nothing')
    equal(defects, [])
  })

  test(`${name}: an edit that gives something back or removes a field fails its handler, which changes nothing`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      state()({
        data: { list: [1], n: 0 },
        on: {
          GIVES: () => ({ data: (draft) => draft.list.push(2) }),
          REMOVES: () => ({ data: (draft) => void delete draft.n }),
          LATER: () => ({ data: async (draft) => void (draft.n = 5) }),
          SETS: () => ({ data: { n: 7 } }),
        },
      }),
    )
    for (const type of ['GIVES', 'REMOVES', 'LATER']) sys.send(s, { type })
    await sys.settled()
    equal(sys.read(s).data, { list: [1], n: 0 }, 'none of them changed anything')
    equal(defects.length, 3, defects.join('; '))
    ok(/gives nothing back/.test(defects[0]) && /removed n/.test(defects[1]) && /gives nothing back/.test(defects[2]))
    sys.send(s, { type: 'SETS' })
    await sys.settled()
    equal(sys.read(s).data.n, 7, 'and a change of fields is a change as before')
  })

  test(`${name}: an edit in a move keeps what is on the path moved to and leaves what is left with its state`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      state()({
        data: { total: 0 },
        initial: 'a',
        states: {
          a: {
            data: { mine: 0 },
            on: {
              GO: () => ({
                at: 'b',
                data: (draft) => {
                  draft.total += 1
                  draft.mine += 1
                },
              }),
            },
          },
          b: { data: { theirs: 0 } },
        },
      }),
    )
    sys.send(s, { type: 'GO' })
    await sys.settled()
    const { at, data } = sys.read(s)
    equal({ at, data }, { at: 'b', data: { total: 1, theirs: 0 } })
    equal(defects, [], 'the field of the state it left is no field it sets')
  })

  test(`${name}: an edit is the change in every handler that gives one, an answer's and a prepare's included`, async (t) => {
    const views = (_feature, _view, _args, rows) => (rows(['row']), () => {})
    const { sys, clock, defects } = make(t, kernel, { views })
    const add = (key) => (draft) => void draft.seen.push(key)
    const s = sys.start(
      's',
      state()({
        data: { seen: [] },
        holds: (hold) => ({
          h: hold({ acquire: () => 'held', release: () => {}, acquired: () => ({ data: add('acquired') }) }),
        }),
        follows: (follow) => ({
          f: follow({ feature: 'f', view: 'v', updated: () => ({ data: add('updated') }) }),
        }),
        initial: 'writing',
        states: {
          writing: {
            write: (write) => write({ work: () => 'x', done: () => ({ at: 'written', data: add('write') }) }),
          },
          written: {},
        },
        arms: { tick: { after: 1, expired: () => ({ data: add('expired') }) } },
        on: { GO: (_event, { arm }) => (arm('tick'), { data: add('on') }), INNER: () => {} },
        internal: { RAISED: () => ({ data: add('internal') }) },
        entered: ({ raise }) => void raise({ type: 'RAISED' }),
        answers: (answer) => ({
          NOW: () => answered(1, { data: add('answered') }),
          SLOW: answer({
            prepare: () => prepared(2, { data: add('prepared') }),
            work: (input) => input,
            done: (outcome) => answered(outcome.value, { data: add('done') }),
          }),
        }),
        loads: (load) => ({ l: load({ work: () => 'w', done: () => ({ data: add('load') }) }) }),
        run: (run) => run({ work: () => 'r', done: () => ({ data: add('run') }) }),
      }),
    )
    await sys.settled()
    sys.send(s, { type: 'GO' })
    await sys.settled()
    clock.advance(1)
    equal((await sys.ask(s, 'NOW', undefined).outcome).value, 1)
    equal((await sys.ask(s, 'SLOW', undefined).outcome).value, 2)
    await sys.settled()
    equal(
      [...sys.read(s).data.seen].sort(),
      ['acquired', 'answered', 'done', 'expired', 'internal', 'load', 'on', 'prepared', 'run', 'updated', 'write'],
      'each handler’s edit was made',
    )
    equal(defects, [])
  })

  test(`${name}: a draft of deep data shares what it did not touch`, async (t) => {
    const { sys, defects } = make(t, kernel)
    let deep = { leaf: 0 }
    for (let i = 0; i < 1_000; i++) deep = { next: deep }
    const s = sys.start(
      's',
      state()({
        data: { deep, n: 0 },
        on: { GO: () => ({ data: (draft) => void (draft.n = 1) }) },
      }),
    )
    const before = sys.read(s).data
    ok(before.deep !== deep)
    sys.send(s, { type: 'GO' })
    await sys.settled()
    const after = sys.read(s).data
    equal(after.n, 1)
    ok(after.deep === before.deep, 'the deep field it did not touch is the very value it was')
    equal(defects, [])
  })

  test(`${name}: what was read and put into a draft is frozen in that edit, and the next edit is handed a copy`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      state()({
        data: { a: { n: 1 }, b: { n: 0 } },
        on: {
          SAME: (_event, { data }) => ({
            data: (draft) => {
              draft.b = data.a
              draft.b.n = 5
            },
          }),
          TAKE: (_event, { data }) => ({ data: (draft) => void (draft.b = data.a) }),
          NEXT: () => ({ data: (draft) => void (draft.b.n = 7) }),
        },
      }),
    )
    sys.send(s, { type: 'SAME' })
    await sys.settled()
    equal(sys.read(s).data, { a: { n: 1 }, b: { n: 0 } }, 'changing it where it was put fails the handler')
    equal(defects.length, 1)
    ok(/SAME threw, and nothing it did was kept/.test(defects[0]), defects[0])
    sys.send(s, { type: 'TAKE' })
    sys.send(s, { type: 'NEXT' })
    await sys.settled()
    const after = sys.read(s).data
    equal(
      [after.b.n, after.a.n, after.a === after.b],
      [7, 1, false],
      'a later edit changes b alone and leaves a as it was (a value reached twice is a value, not a cell)',
    )
    equal(defects.length, 1)
  })

  // ---- A short hold ----

  test(`${name}: a short hold runs once the entering step has left, reports to its state, aborts its signal, and runs its cleanup on exit`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    let push
    let watchSignal
    let watchAborts = 0
    const s = sys.start(
      's',
      state()({
        data: { seen: [], root: 'r' },
        initial: 'open',
        on: { CLOSE: () => ({ at: 'closed' }) },
        states: {
          open: {
            data: { tag: 'o' },
            holds: (hold) => ({
              watch: hold((data, { report, signal }) => {
                watchSignal = signal
                signal.addEventListener('abort', () => {
                  watchAborts += 1
                  did.push('watch-aborted')
                })
                did.push(['hold', data.root, data.tag, signal.aborted])
                push = (what) => report({ type: 'CHANGED', what })
                return () => did.push('released')
              }),
              asyncWatch: hold(async (data) => {
                await Promise.resolve()
                did.push(['async', data.tag])
                return () => did.push('async-released')
              }),
            }),
            on: { CHANGED: (event, { data }) => ({ data: { seen: [...data.seen, event.what] } }) },
          },
          closed: {},
        },
      }),
    )
    await sys.settled()
    equal(
      did,
      [
        ['hold', 'r', 'o', false],
        ['async', 'o'],
      ],
      'it runs with the data the state was entered with',
    )
    equal(watchSignal.aborted, false, 'signal stays live after acquire lands')
    push('a')
    push('b')
    await sys.settled()
    equal(sys.read(s).data.seen, ['a', 'b'], 'what it reports is handled by the state, in order')
    sys.send(s, { type: 'CLOSE' })
    await sys.settled()
    equal(watchSignal.aborted, true, 'leaving aborts the short hold signal')
    equal(watchAborts, 1, 'signal aborts once on exit')
    ok(did.indexOf('watch-aborted') < did.indexOf('released'), 'signal aborts before returned cleanup runs')
    equal(
      did.slice(2).sort(),
      ['async-released', 'released', 'watch-aborted'],
      'leaving aborts signal and runs each returned cleanup',
    )
    push('c')
    await sys.settled()
    equal(sys.read(s).data.seen, ['a', 'b'], 'and what it reports after reaches nothing')
    equal(defects, [])
  })

  test(`${name}: a short hold aborts its signal once on exit, close, throw, rejection, in-flight exit, and abort-only teardown`, async (t) => {
    // 1. close() aborts signal once before returned cleanup, and abort-only (no returned cleanup) runs on exit & close
    {
      const { sys, defects } = make(t, kernel)
      const order = []
      let closeSignal
      let abortOnlyExitSignal
      let abortOnlyCloseSignal
      let closeAborts = 0
      let exitOnlyAborts = 0
      let closeOnlyAborts = 0
      const s = sys.start(
        's',
        state()({
          initial: 'open',
          on: { LEAVE: () => ({ at: 'closed' }) },
          states: {
            open: {
              holds: (hold) => ({
                abortOnlyExit: hold((_d, { signal }) => {
                  abortOnlyExitSignal = signal
                  signal.addEventListener('abort', () => {
                    exitOnlyAborts += 1
                    order.push('exit-only-aborted')
                  })
                }),
              }),
            },
            closed: {},
          },
        }),
      )
      sys.start(
        'stays',
        state()({
          holds: (hold) => ({
            withCleanup: hold((_d, { signal }) => {
              closeSignal = signal
              signal.addEventListener('abort', () => {
                closeAborts += 1
                order.push('close-aborted')
              })
              return () => void order.push('close-cleanup')
            }),
            abortOnlyClose: hold((_d, { signal }) => {
              abortOnlyCloseSignal = signal
              signal.addEventListener('abort', () => {
                closeOnlyAborts += 1
                order.push('close-only-aborted')
              })
            }),
          }),
        }),
      )
      await sys.settled()
      equal([abortOnlyExitSignal.aborted, closeSignal.aborted, abortOnlyCloseSignal.aborted], [false, false, false])
      sys.send(s, { type: 'LEAVE' })
      await sys.settled()
      equal([abortOnlyExitSignal.aborted, exitOnlyAborts], [true, 1], 'abort-only short hold aborts once on exit')
      sys.close()
      await sys.settled()
      equal(
        [closeSignal.aborted, closeAborts, abortOnlyCloseSignal.aborted, closeOnlyAborts],
        [true, 1, true, 1],
        'close() aborts active short holds once each',
      )
      ok(order.indexOf('close-aborted') < order.indexOf('close-cleanup'), 'close() aborts before returned cleanup')
      equal(defects, [])
    }

    // 2. sync throw and async rejection each abort the signal once (undoing abort listeners) and raise one defect
    {
      const { sys, defects } = make(t, kernel)
      let syncSignal
      let asyncSignal
      let syncAborts = 0
      let asyncAborts = 0
      const undone = []
      sys.start(
        's',
        state()({
          holds: (hold) => ({
            syncThrow: hold((_d, { signal }) => {
              syncSignal = signal
              signal.addEventListener('abort', () => {
                syncAborts += 1
                undone.push('sync')
              })
              throw new Error('sync fail partway')
            }),
            asyncReject: hold(async (_d, { signal }) => {
              asyncSignal = signal
              signal.addEventListener('abort', () => {
                asyncAborts += 1
                undone.push('async')
              })
              await Promise.resolve()
              throw new Error('async fail partway')
            }),
          }),
        }),
      )
      await sys.settled()
      equal([syncSignal.aborted, syncAborts], [true, 1], 'sync throw aborts signal once')
      equal([asyncSignal.aborted, asyncAborts], [true, 1], 'async rejection aborts signal once')
      equal(undone.sort(), ['async', 'sync'])
      equal(defects.length, 2, defects.join('; '))
      ok(
        defects.some((m) => /sync fail partway/.test(m)),
        defects.join('; '),
      )
      ok(
        defects.some((m) => /async fail partway/.test(m)),
        defects.join('; '),
      )
    }

    // 3. async short hold left while still acquiring aborts once (never twice) and still runs its returned cleanup
    {
      const { sys, defects } = make(t, kernel)
      const gate = later()
      const events = []
      let inFlightSignal
      let inFlightAborts = 0
      const s = sys.start(
        's',
        state()({
          initial: 'open',
          on: { LEAVE: () => ({ at: 'closed' }) },
          states: {
            open: {
              holds: (hold) => ({
                slow: hold(async (_d, { signal }) => {
                  inFlightSignal = signal
                  signal.addEventListener('abort', () => {
                    inFlightAborts += 1
                    events.push('aborted')
                  })
                  await gate.promise
                  return () => void events.push('cleanup')
                }),
              }),
            },
            closed: {},
          },
        }),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      equal(inFlightSignal.aborted, false)
      sys.send(s, { type: 'LEAVE' })
      await new Promise((resolve) => setTimeout(resolve, 0))
      equal([inFlightSignal.aborted, inFlightAborts], [true, 1], 'leaving while acquiring aborts immediately')
      gate.resolve()
      await sys.settled()
      equal(inFlightAborts, 1, 'resolving after in-flight exit does not abort a second time')
      equal(events, ['aborted', 'cleanup'])
      equal(defects, [])
    }

    // 4. Leaving before invocation revokes the queued job, even if the scheduler runs it later.
    {
      const queued = []
      const calls = (_what, _id, job, landed) => {
        queued.push(() => {
          let gave
          try {
            gave = job()
          } catch (error) {
            landed({ ok: false, error })
            return
          }
          void Promise.resolve(gave).then(
            (value) => landed({ ok: true, value }),
            (error) => landed({ ok: false, error }),
          )
        })
      }
      const { sys, defects } = make(t, kernel, { calls })
      let invoked = 0
      let cleaned = 0
      const s = sys.start(
        's',
        state()({
          initial: 'open',
          on: { LEAVE: () => ({ at: 'closed' }) },
          states: {
            open: {
              holds: (hold) => ({
                late: hold(() => {
                  invoked += 1
                  return () => {
                    cleaned += 1
                  }
                }),
              }),
            },
            closed: {},
          },
        }),
      )
      equal(queued.length, 1)
      sys.send(s, { type: 'LEAVE' })
      const skipped = await Promise.race([sys.settled().then(() => true), new Promise((r) => setImmediate(r, false))])
      while (queued.length > 0) {
        const next = queued.shift()
        next()
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      await sys.settled()
      equal([invoked, cleaned], [0, 0], 'an obsolete job cannot enter the adapter or create a cleanup')
      equal(skipped, true, 'the host settles before the queued job runs')
      equal(defects, [])
    }
  })

  for (const end of ['exit', 'stop', 'close']) {
    test(`${name}: ${end} aborts a short hold even when its cleanup must wait for an update`, async (t) => {
      const { sys, defects } = make(t, kernel)
      const gate = later()
      t.after(() => gate.resolve())
      const trace = []
      const ref = sys.start(
        's',
        state()({
          data: { key: 'A' },
          initial: 'open',
          on: { MOVE: () => ({ data: { key: 'B' } }), LEAVE: () => ({ at: 'closed' }) },
          states: {
            open: {
              holds: (hold) => ({
                first: hold({
                  from: ['key'],
                  args: (d) => d.key,
                  acquire: () => ({}),
                  update: (_, key, { signal }) => {
                    trace.push('update ' + key)
                    signal.addEventListener('abort', () => trace.push('cancel update'))
                    // The resource can finish once its listener stops. Waiting until
                    // release to signal that listener creates a circular wait.
                    return gate.promise
                  },
                  release: () => void trace.push('release first'),
                }),
                listener: hold((_, { signal }) => {
                  signal.addEventListener('abort', () => {
                    trace.push('abort listener')
                    gate.resolve()
                  })
                  return () => void trace.push('release listener')
                }),
              }),
            },
            closed: {},
          },
        }),
      )
      await sys.settled()
      await sys.send(ref, { type: 'MOVE' })
      equal(trace, ['update B'])
      if (end === 'exit') await sys.send(ref, { type: 'LEAVE' })
      const stop = end === 'stop' ? sys.stop(ref) : undefined
      if (end === 'close') sys.close()
      const drained = Promise.all([stop, sys.settled()])
      const finished = await Promise.race([
        drained.then(() => true),
        new Promise((resolve) => setImmediate(resolve, false)),
      ])
      equal(finished, true, trace.join(', '))
      equal(trace.filter((entry) => entry === 'abort listener').length, 1)
      equal(trace.filter((entry) => entry === 'cancel update').length, 1)
      ok(trace.indexOf('abort listener') < trace.indexOf('release listener'))
      if (end !== 'close') {
        equal(
          trace.filter((entry) => entry.startsWith('release')),
          ['release first', 'release listener'],
        )
      }
      equal(defects, [])
    })
  }

  test(`${name}: a short hold stops listening when release is queued, before its scheduler runs`, async (t) => {
    let runRelease
    const { sys, defects } = make(t, kernel, {
      calls(kind, _id, job, landed) {
        const run = () => landed({ ok: true, value: job() })
        if (kind === 'release') runRelease = run
        else run()
      },
    })
    const trace = []
    const ref = sys.start(
      's',
      state()({
        holds: (hold) => ({
          listener: hold((_, { signal }) => {
            signal.addEventListener('abort', () => trace.push('abort'))
            return () => void trace.push('release')
          }),
        }),
      }),
    )
    await sys.settled()
    equal(trace, [])
    const stop = sys.stop(ref)
    equal(trace, ['abort'])
    runRelease()
    await stop
    equal(trace, ['abort', 'release'])
    equal(defects, [])
  })

  for (const mode of ['throw', 'reject', 'then getter', 'observer', 'cycle']) {
    for (const end of ['active', 'stop', 'close']) {
      test(`${name}: a failed short hold revokes reports before abort, ${mode} during ${end}`, async (t) => {
        const { sys, defects } = make(t, kernel)
        const heard = []
        const ref = sys.start(
          's',
          state()({
            on: { LATE: () => void heard.push('late') },
            holds: (hold) => ({
              listener: hold((_, { signal, report }) => {
                const late = () => report({ type: 'LATE' })
                signal.addEventListener('abort', late)
                if (mode === 'throw') throw Error('setup failed')
                if (mode === 'then getter')
                  // oxlint-disable-next-line unicorn/no-thenable -- acquisition cannot be inspected
                  return Object.defineProperty({}, 'then', {
                    get() {
                      throw Error('getter')
                    },
                  })
                return {
                  // oxlint-disable-next-line unicorn/no-thenable -- a third-party thenable can call back reentrantly
                  then(resolve, reject) {
                    if (mode === 'observer') throw Error('cannot observe')
                    if (mode === 'cycle') resolve(this)
                    else reject(Error('rejected'))
                    late()
                  },
                }
              }),
            }),
          }),
        )
        if (end === 'stop') await sys.stop(ref)
        if (end === 'close') sys.close()
        await sys.settled()
        equal(heard, [])
        const clean = mode === 'throw' || mode === 'reject'
        equal(defects.length, end === 'active' || !clean ? 1 : 0, defects.join(', '))
      })
    }
  }

  test(`${name}: a short hold that throws or returns a non-function is a defect`, async (t) => {
    const { sys, defects } = make(t, kernel)
    let badSyncSig
    let badAsyncSig
    let badThenSig
    // oxlint-disable-next-line unicorn/no-thenable
    const badThen = Object.defineProperty({}, 'then', {
      get() {
        throw new Error('short hold then threw')
      },
    })
    sys.start(
      's1',
      state()({
        holds: (hold) => ({
          throwsSync: hold(() => {
            throw new Error('could not subscribe')
          }),
          throwsAsync: hold(async () => {
            await Promise.resolve()
            throw new Error('async subscribe failed')
          }),
          badReturn: hold((_d, { signal }) => {
            badSyncSig = signal
            return 5
          }),
          badAsyncReturn: hold(async (_d, { signal }) => {
            badAsyncSig = signal
            return 42
          }),
          badThenReturn: hold((_d, { signal }) => {
            badThenSig = signal
            return badThen
          }),
        }),
      }),
    )
    await sys.settled()
    equal(defects.length, 5, defects.join('; '))
    ok(
      defects.some((m) => /could not subscribe/.test(m)),
      defects.join('; '),
    )
    ok(
      defects.some((m) => /async subscribe failed/.test(m)),
      defects.join('; '),
    )
    ok(
      defects.some((m) => /short hold then threw/.test(m)),
      defects.join('; '),
    )
    equal(defects.filter((m) => /gives what lets go of it/.test(m)).length, 2, defects.join('; '))
    equal([badSyncSig.aborted, badAsyncSig.aborted, badThenSig.aborted], [true, true, true])
  })

  test(`${name}: a short hold cleanup that throws is a defect`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      state()({
        initial: 'on',
        on: { OFF: () => ({ at: 'off' }) },
        states: {
          on: {
            holds: (hold) => ({
              watch: hold(() => () => {
                throw new Error('could not close')
              }),
            }),
          },
          off: {},
        },
      }),
    )
    await sys.settled()
    sys.send(s, { type: 'OFF' })
    await sys.settled()
    equal(sys.read(s).at, 'off')
    equal(defects.length, 1, defects.join('; '))
    ok(/could not close/.test(defects[0]), defects[0])
  })

  test(`${name}: a short hold returning undefined (sync or async) enters and leaves cleanly with zero defects`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const ran = []
    const s = sys.start(
      's',
      state()({
        initial: 'on',
        on: { OFF: () => ({ at: 'off' }) },
        states: {
          on: {
            holds: (hold) => ({
              syncEmpty: hold(() => {
                ran.push('sync')
                return undefined
              }),
              asyncEmpty: hold(async () => {
                await Promise.resolve()
                ran.push('async')
                return undefined
              }),
            }),
          },
          off: {},
        },
      }),
    )
    await sys.settled()
    equal([...ran].sort(), ['async', 'sync'])
    sys.send(s, { type: 'OFF' })
    await sys.settled()
    equal(sys.read(s).at, 'off')
    equal(defects, [], 'short holds returning undefined raise no defects on acquire or release')
  })

  test(`${name}: a short hold reports to an internal handler which tells by its state's names and reports to its starter`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const heard = []
    sys.peer('pack/shell', (event) => void heard.push(`peer ${event.type} ${event.path}`))
    sys.start('pack/log', state()({ on: { LINE: (event) => void heard.push(`log ${event.line}`) } }))
    let push
    const kid = defineNet({ resolve: (bare) => `pack/${bare}`, peers: { shell: true } }).state()({
      data: { path: 'p', noted: false },
      initial: 'open',
      on: { CLOSE: () => ({ at: 'closed' }) },
      states: {
        open: {
          internal: {
            RELAY: ({ path }, { data, tell, report }) => {
              tell('shell', { type: 'OPENED', path })
              tell('log', { type: 'LINE', line: path })
              report({ type: 'READY', path })
              return { data: { ...data, noted: true } }
            },
          },
          holds: (hold) => ({
            watch: hold((data, { report }) => {
              push = (path) => report({ type: 'RELAY', path })
              report({ type: 'RELAY', path: data.path })
              return () => {}
            }),
          }),
        },
        closed: {},
      },
    })
    const parent = sys.start(
      'pack/parent',
      state()({
        data: { ready: [] },
        starts: (start) => ({ kid: start({ state: kid }) }),
        internal: { READY: (event, { data }) => ({ data: { ready: [...data.ready, event.path] } }) },
      }),
    )
    await sys.settled()
    equal(
      heard.sort(),
      ['log p', 'peer OPENED p'],
      'a peer and a state of the system are told by the names it was resolved to',
    )
    equal(sys.read(parent).data.ready, ['p'], 'and its starter is reported to')
    const child = sys.child(parent, 'kid')
    equal(sys.read(child).data.noted, true, 'and its state handles the internal event')
    sys.send(child, { type: 'CLOSE' })
    await sys.settled()
    push('late')
    await sys.settled()
    equal(heard.length, 2, 'what it reports once its state is left reaches nobody')
    equal(sys.read(parent).data.ready, ['p'], 'nor what it reports to its starter')
    equal(defects, [])
  })

  test(`${name}: givenOf() returns the contract given symbol and preserves null-prototype data`, async (t) => {
    const { sys, defects } = make(t, kernel)
    equal(givenOf(), given, 'givenOf() returns the contract given symbol directly')
    const nullProto = Object.assign(Object.create(null), { id: givenOf(), n: 1 })
    const s = sys.start(
      's',
      state()({
        data: nullProto,
      }),
      { id: 'abc' },
    )
    await sys.settled()
    equal(sys.read(s).data, { id: 'abc', n: 1 })
    equal(defects, [])
  })

  // ---- What work defers ----

  test(`${name}: what work defers runs last first when it ends, and when it is dropped, before it ends`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    const gate = later()
    const s = sys.start(
      's',
      state()({
        data: { done: null },
        initial: 'a',
        on: { LEAVE: () => ({ at: 'b' }) },
        states: {
          a: {
            loads: (load) => ({
              quick: load({
                work: (_input, { defer }) => {
                  defer(() => did.push('quick 1'))
                  const back = defer(() => did.push('taken back'))
                  defer(() => did.push('quick 2'))
                  back()
                  return 'q'
                },
                done: (outcome) => ({ data: { done: outcome.value } }),
              }),
              slow: load({
                work: async (_input, { defer }) => {
                  defer(() => did.push('slow'))
                  await gate.promise
                  did.push('slow ended')
                },
                done: () => {},
              }),
            }),
          },
          b: {},
        },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    equal(did, ['quick 2', 'quick 1'], 'what ended ran its deferred, last first, and nothing it took back')
    sys.send(s, { type: 'LEAVE' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    equal(did.at(-1), 'slow', 'work that is dropped runs what it deferred as it is told to stop')
    gate.resolve()
    await sys.settled()
    equal(did.slice(2), ['slow', 'slow ended'], 'and not again when it ends')
    equal(defects, [])
  })

  test(`${name}: a deferred cleanup that throws fails the work, once every other has run`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    const s = sys.start(
      's',
      state()({
        data: { failure: null },
        run: (run) =>
          run({
            work: (_input, { defer }) => {
              defer(() => did.push('first'))
              defer(() => {
                throw new Error('could not let go')
              })
              return 'value'
            },
            done: (outcome) => ({ data: { failure: outcome.ok ? null : outcome.failure.message } }),
          }),
      }),
    )
    await sys.settled()
    equal([sys.read(s).data.failure, did], ['could not let go', ['first']])
    equal(defects, [])
  })

  test(`${name}: work that throws or rejects runs what it deferred, and the first cleanup to throw is its failure`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    const failing = (load, name, work) =>
      load({ work, done: (outcome) => ({ data: { [name]: outcome.ok ? 'ok' : outcome.failure.message } }) })
    const s = sys.start(
      's',
      state()({
        data: { sync: null, async: null, both: null },
        loads: (load) => ({
          sync: failing(load, 'sync', (_input, { defer }) => {
            defer(() => did.push('sync'))
            throw new Error('threw')
          }),
          async: failing(load, 'async', async (_input, { defer }) => {
            defer(() => did.push('async'))
            await Promise.resolve()
            throw new Error('rejected')
          }),
          both: failing(load, 'both', (_input, { defer }) => {
            defer(() => {
              throw new Error('second to run')
            })
            defer(() => {
              throw new Error('first to run')
            })
            return 1
          }),
        }),
      }),
    )
    await sys.settled()
    equal(sys.read(s).data, { sync: 'threw', async: 'rejected', both: 'first to run' })
    equal([...did].sort(), ['async', 'sync'])
    equal(defects, [])
  })

  test(`${name}: the work of an answer, a write and a load each defer, and what they defer runs as each ends`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    const deferring =
      (what) =>
      (input, { defer }) => (defer(() => did.push(what)), input)
    const s = sys.start(
      's',
      state()({
        initial: 'writing',
        states: {
          writing: { write: (write) => write({ work: deferring('write'), done: () => ({ at: 'written' }) }) },
          written: {},
        },
        loads: (load) => ({ l: load({ work: deferring('load'), done: () => {} }) }),
        answers: (answer) => ({
          SLOW: answer({ work: deferring('answer'), done: (outcome) => outcome.value }),
        }),
      }),
    )
    equal((await sys.ask(s, 'SLOW', 'x').outcome).value, 'x')
    await sys.settled()
    equal([...did].sort(), ['answer', 'load', 'write'])
    equal(defects, [])
  })

  test(`${name}: work reports the original defect even when its message cannot be read`, async (t) => {
    const reported = [],
      faults = []
    const { sys } = make(t, kernel, { onDefect: (d) => reported.push(d), onFault: (err) => faults.push(err) })
    const errors = [
      Object.create(null),
      Object.defineProperty(new Error(), 'message', {
        get() {
          throw new Error('getter')
        },
      }),
    ]
    sys.start(
      's',
      state()({
        run: {
          work: (_, { defect }) => {
            for (const error of errors) defect(error)
          },
          done: () => {},
        },
      }),
    )
    await sys.settled()
    equal(reported.length, errors.length)
    reported.forEach((d, i) => {
      ok(d.error === errors[i])
      ok(d.message.includes('the work of s failed outside its outcome'))
    })
    equal(faults, [])
  })

  test(`${name}: a cleanup that throws as its work is dropped is a defect, once every other has run`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    const gate = later()
    const s = sys.start(
      's',
      state()({
        initial: 'on',
        on: { OFF: () => ({ at: 'off' }) },
        states: {
          on: {
            run: (run) =>
              run({
                work: async (_input, { defer }) => {
                  defer(() => did.push('first deferred'))
                  defer(() => {
                    throw new Error('could not unlock')
                  })
                  await gate.promise
                },
                done: () => {},
              }),
          },
          off: {},
        },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    sys.send(s, { type: 'OFF' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    equal(did, ['first deferred'])
    equal(defects.length, 1, defects.join('; '))
    ok(/the work of s failed outside its outcome: could not unlock/.test(defects[0]), defects[0])
    gate.resolve()
    await sys.settled()
    equal(defects.length, 1, 'and it is reported once, not again as the work ends')
  })

  test(`${name}: what work defers once it was dropped runs at once`, async (t) => {
    const { sys } = make(t, kernel)
    const did = []
    let deferLater
    const gate = later()
    const s = sys.start(
      's',
      state()({
        initial: 'on',
        on: { OFF: () => ({ at: 'off' }) },
        states: {
          on: {
            run: (run) =>
              run({
                work: async (_input, { defer }) => {
                  deferLater = defer
                  await gate.promise
                },
                done: () => {},
              }),
          },
          off: {},
        },
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    sys.send(s, { type: 'OFF' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const takeBack = deferLater(() => did.push('late'))
    takeBack()
    equal(did, ['late'], 'it ran as it was deferred, and taking it back after does nothing')
    gate.resolve()
    await sys.settled()
    equal(did, ['late'], 'and it ran once')
  })

  test(`${name}: a deferred cleanup resolving to an object whose then getter throws fails the work`, async (t) => {
    const { sys, defects } = make(t, kernel)
    let ended
    // oxlint-disable-next-line unicorn/no-thenable
    const throwingThen = Object.defineProperty({}, 'then', {
      get() {
        throw new Error('nested then threw')
      },
    })
    sys.start(
      's',
      state()({
        run: (run) =>
          run({
            work: (_input, { defer }) => {
              defer(() => ({
                // oxlint-disable-next-line unicorn/no-thenable
                then: (resolve) => {
                  queueMicrotask(() => resolve(throwingThen))
                },
              }))
              return 'ok'
            },
            done: (outcome) => {
              ended = outcome
            },
          }),
      }),
    )
    await sys.settled()
    equal(ended.ok, false)
    ok(/nested then threw/.test(ended.failure.message), ended.failure.message)
    equal(defects, [])
  })

  test(`${name}: a defer called after its work has settled runs at once in order, reports rejections as defects, and does not hold settled or idle`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const order = []
    let leakedDefer
    const firstGate = later()
    const unhandled = []
    const onUnhandled = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    t.after(() => process.off('unhandledRejection', onUnhandled))
    sys.start(
      's',
      state()({
        run: (run) =>
          run({
            work: (_input, { defer }) => {
              leakedDefer = defer
              return 'done'
            },
            done: () => {},
          }),
      }),
    )
    await sys.settled()
    equal(sys.idle(), true)

    leakedDefer(async () => {
      order.push('first-start')
      await firstGate.promise
      order.push('first-end')
    })
    leakedDefer(() => {
      order.push('second')
    })
    leakedDefer(async () => {
      order.push('third-reject')
      throw new Error('late reject')
    })

    equal(order, ['first-start'], 'first late cleanup started at once; later ones queue behind it')
    equal(sys.idle(), true, 'a post-settlement defer does not hold idle false')
    await sys.settled()
    equal(order, ['first-start'], 'settled() resolves without waiting for post-settlement defer')

    firstGate.resolve()
    await new Promise((resolve) => setTimeout(resolve, 10))
    await sys.settled()
    equal(order, ['first-start', 'first-end', 'second', 'third-reject'])
    equal(defects.length, 1, defects.join('; '))
    ok(/late reject/.test(defects[0]), defects[0])
    equal(unhandled, [], 'no unhandled rejection from a rejecting post-settlement defer')
  })

  // ---- A step on entry ----

  test(`${name}: entered runs inside the move that enters its state, and its move is made once all is entered`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const order = []
    const s = sys.start(
      's',
      state()({
        data: { ready: false, count: 0 },
        initial: 'loading',
        on: { AGAIN: () => ({ at: 'loading' }) },
        states: {
          loading: {
            initial: 'inner',
            entered: ({ data }) => (
              order.push(`loading sees ${data.count}`),
              { data: (draft) => void (draft.count += 1) }
            ),
            states: {
              inner: {
                entered: ({ data }) => (order.push(`inner sees ${data.count}`), { at: data.ready ? 'shown' : 'empty' }),
              },
            },
          },
          shown: {},
          empty: { entered: () => void order.push('empty entered') },
        },
      }),
    )
    await sys.settled()
    const { at, data } = sys.read(s)
    equal({ at, data }, { at: 'empty', data: { ready: false, count: 1 } }, 'what it gave is the change')
    equal(
      order,
      ['loading sees 0', 'inner sees 1', 'empty entered'],
      'a change of its fields alone is made at once, the state inside is entered, and then the move is made',
    )
    sys.send(s, { type: 'AGAIN' })
    await sys.settled()
    equal(sys.read(s).data.count, 2, 'entering again runs it again')
    equal(defects, [])
  })

  test(`${name}: entered runs for a state left later in the step that entered it, as anything entering does`, async (t) => {
    const { sys } = make(t, kernel)
    const ran = []
    const s = sys.start(
      's',
      state()({
        initial: 'a',
        on: { GO: (_event, { raise }) => (raise({ type: 'AWAY' }), { at: 'b' }), AWAY: () => ({ at: 'c' }) },
        states: { a: {}, b: { entered: () => void ran.push('b') }, c: {} },
      }),
    )
    sys.send(s, { type: 'GO' })
    await sys.settled()
    equal([sys.read(s).at, ran], ['c', ['b']])
  })

  test(`${name}: a state has no setup, effect or invariants, and an entered that gives a function fails the step that entered it`, async (t) => {
    throws(() => state()({ setup: () => {} }), /has a setup: what it does as it is entered is its entered/)
    throws(() => state()({ initial: 'a', states: { a: { setup: undefined } } }), /the state at 'a' has a setup/)
    throws(() => state()({ effect: () => {} }), /has an effect: what it holds outside is its holds/)
    throws(() => state()({ initial: 'a', states: { a: { effect: undefined } } }), /the state at 'a' has an effect/)
    throws(() => state()({ invariants: { ok: () => true } }), /has invariants: invariants were removed from the door/)
    throws(() => state()({ initial: 'a', states: { a: { invariants: undefined } } }), /the state at 'a' has invariants/)
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      state()({
        initial: 'a',
        on: { GO: () => ({ at: 'b' }) },
        states: { a: {}, b: { entered: () => () => {} } },
      }),
    )
    sys.send(s, { type: 'GO' })
    await sys.settled()
    equal(sys.read(s).at, 'a', 'the move is not made')
    equal(defects.length, 1)
    ok(/the entered of the state at 'b' gives a function: .* given by its holds/.test(defects[0]), defects[0])
  })

  test(`${name}: a step is given no onExit: what its state does as it is left is its exit`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = []
    const s = sys.start(
      's',
      state()({
        initial: 'a',
        on: {
          GO: (_event, scope) => ((seen.push('onExit' in scope), scope.onExit(() => {})), { at: 'b' }),
          LOOK: (_event, scope) => void seen.push('onExit' in scope),
        },
        answers: { GET: (_args, scope) => (seen.push('onExit' in scope), 1) },
        states: {
          a: { entered: (scope) => void seen.push('onExit' in scope), exit: () => void seen.push('a exit') },
          b: {},
        },
      }),
    )
    sys.send(s, { type: 'LOOK' })
    await sys.ask(s, 'GET', {})
    sys.send(s, { type: 'GO' })
    await sys.settled()
    equal(seen, [false, false, false, false], 'neither an entered, a handler nor an answer is given one')
    equal(sys.read(s).at, 'a', 'and a handler that calls one fails, its move not made')
    equal(defects.length, 1)
  })

  // ---- What every callback is held to ----

  test(`${name}: a call's own work defers, and what its handlers give may be an edit of a draft`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const did = []
    const s = sys.start(
      's',
      state()({
        data: { n: 1, heard: [] },
        calls: ({ single }) => ({
          count: single({
            work: (_input, { defer, progress }) => {
              defer(() => did.push('deferred'))
              progress(2)
              return 3
            },
            progress: (update) => ({
              data: (draft) => {
                draft.heard.push(update)
              },
            }),
            done: (outcome) => ({
              data: (draft) => {
                draft.n += outcome.value
              },
            }),
          }),
        }),
        on: { GO: (_event, { call }) => call('count') },
      }),
    )
    await sys.send(s, { type: 'GO' })
    await sys.settled()
    equal(JSON.parse(JSON.stringify(sys.read(s).data)), { n: 4, heard: [2] }, 'each handler’s edit is its change')
    equal(did, ['deferred'], 'and what the work deferred ran as it ended')
    equal(defects, [])
  })

  test(`${name}: entered calls one for each key by its key first, as every other step does`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      state()({
        data: { got: [] },
        initial: 'a',
        calls: ({ each }) => ({
          run: each({
            work: (input) => input,
            done: (outcome, { key, data }) => ({ data: { got: [...data.got, [key, outcome.value]] } }),
          }),
        }),
        states: { a: { entered: ({ call }) => call('run', 'k', 'x') } },
      }),
    )
    await sys.settled()
    equal(JSON.parse(JSON.stringify(sys.read(s).data.got)), [['k', 'x']], 'its key is the key, and the rest its input')
    equal(defects, [])
  })

  test(`${name}: in a net too, entered calls one for each key by its key first`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const s = sys.start(
      's',
      defineNet().state()({
        data: { got: [] },
        initial: 'a',
        calls: ({ each }) => ({
          run: each({
            work: (input) => input,
            done: (outcome, { key, data }) => ({ data: { got: [...data.got, [key, outcome.value]] } }),
          }),
        }),
        states: { a: { entered: ({ call }) => call('run', 'k', 'x') } },
      }),
    )
    await sys.settled()
    equal(JSON.parse(JSON.stringify(sys.read(s).data.got)), [['k', 'x']], 'its key is the key, and the rest its input')
    equal(defects, [])
  })

  test(`${name}: a load that asks is asked again as often as it says, and holds what else it is given`, async (t) => {
    const { sys, defects, clock } = make(t, kernel)
    let asked = 0
    sys.start('store', state()({ answers: { GET: () => (asked += 1) } }))
    const r = sys.start(
      'reader',
      state()({
        data: { got: 0 },
        loads: (load) => ({
          n: load('store', 'GET', {
            every: { ms: 10, first: 'immediately' },
            done: (ended) => ({ data: { got: ended.value } }),
          }),
        }),
      }),
    )
    await sys.settled()
    equal(sys.read(r).data.got, 1, 'it is asked as it starts')
    clock.advance(10)
    await sys.settled()
    equal(sys.read(r).data.got, 2, 'and again once as long as it says has passed')
    equal(defects, [])
  })

  test(`${name}: every function these forms are given is called unbound, and a load that asks reads only its from`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const seen = {}
    const mark = (what, self) => void (seen[what] = seen[what] === 'bound' || self !== undefined ? 'bound' : 'unbound')
    const read = []
    const echo = state()({
      answers: (answer) => ({
        ECHO: answer({
          work: async (args, { progress }) => (progress(1), args.of),
          done: (outcome) => (outcome.ok ? outcome.value : undefined),
        }),
      }),
    })
    sys.start('echo', echo)
    const s = sys.start(
      's',
      state()({
        data: { keys: ['k'], path: 'p', other: 'o', got: [] },
        initial: 'open',
        on: {
          EDIT: () => ({
            data: function (draft) {
              mark('an edit of a draft', this)
              draft.got = ['edited']
            },
          }),
          CLOSE: () => ({ at: 'closed' }),
        },
        loads: (load) => ({
          one: load('echo', 'ECHO', {
            from: ['path'],
            args: function (from) {
              mark('what a load that asks makes its arguments with', this)
              read.push(from)
              return { of: from.path }
            },
            progress: function () {
              mark('what hears what its answer reports', this)
            },
            done: function () {
              mark('what is handed how its ask ended', this)
            },
          }),
          each: load('echo', 'ECHO', {
            each: 'keys',
            args: function (key) {
              mark('what one for each key makes its arguments with', this)
              return { of: key }
            },
            done: () => {},
          }),
          deferring: load({
            work: (_input, { defer }) => (
              defer(function () {
                mark('what work defers', this)
              }),
              1
            ),
            done: () => {},
          }),
        }),
        states: {
          open: {
            entered: function () {
              mark('a step on entry', this)
            },
            holds: (hold) => ({
              watch: hold(function () {
                mark('a short hold', this)
                return function () {
                  mark('what a short hold gives', this)
                }
              }),
            }),
          },
          closed: {},
        },
      }),
    )
    await sys.settled()
    sys.send(s, { type: 'EDIT' })
    sys.send(s, { type: 'CLOSE' })
    await sys.settled()
    equal(
      seen,
      Object.fromEntries(
        [
          'an edit of a draft',
          'what a load that asks makes its arguments with',
          'what hears what its answer reports',
          'what is handed how its ask ended',
          'what one for each key makes its arguments with',
          'what work defers',
          'a step on entry',
          'a short hold',
          'what a short hold gives',
        ].map((what) => [what, 'unbound']),
      ),
      'each ran, and each with no this',
    )
    equal(read, [{ path: 'p' }], 'what a load that asks is given is the fields its from names')
    ok(Object.isFrozen(read[0]), 'and it cannot be written')
    equal(sys.read(s).data.got, ['edited'])
    equal(defects, [])
  })

  // ---- A name told and asked alike ----

  test(`${name}: in a net a peer is told and asked by its name, resolved, and a state of the system by its own`, async (t) => {
    const window = make(t, kernel)
    const backend = make(t, kernel)
    backend.sys.start('pack/brain', state()({ answers: { COUNT: () => 3 } }))
    window.sys.attach(backend.sys.port)
    const heard = []
    window.sys.peer('pack/shell', (event) => void heard.push(event.type))
    const local = window.sys.start(
      'pack/log',
      state()({ data: { n: 0 }, on: { LINE: (_e, { data }) => ({ data: { n: data.n + 1 } }) } }),
    )
    const s = window.sys.start(
      'pack/notes',
      defineNet({ resolve: (bare) => `pack/${bare}`, peers: { shell: true, brain: true } }).state()({
        data: { counted: null },
        on: { GO: (_event, { tell }) => (tell('shell', { type: 'HELLO' }), tell('log', { type: 'LINE' })) },
        loads: (load) => ({
          n: load({
            work: (_input, { ask }) => ask('brain', 'COUNT', undefined),
            done: (outcome) => ({ data: { counted: outcome.value } }),
          }),
        }),
      }),
    )
    window.sys.send(s, { type: 'GO' })
    await window.sys.settled()
    await backend.sys.settled()
    await window.sys.settled()
    equal(heard, ['HELLO'], 'a peer’s name is the peer, resolved')
    equal(window.sys.read(local).data.n, 1, 'and a state’s name is the state')
    equal(window.sys.read(s).data.counted, { ok: true, value: 3 }, 'and work asks a peer by its name')
  })

  test(`${name}: a name a net is given as a peer is one only where it is listed as true`, async (t) => {
    for (const listed of [undefined, false, 1, 'yes', null]) {
      const { sys, defects } = make(t, kernel)
      const notes = sys.start(
        'notes',
        state()({ data: { saved: 0 }, on: { SAVE: (_e, { data }) => ({ data: { saved: data.saved + 1 } }) } }),
      )
      const s = sys.start(
        'page',
        defineNet({ peers: { notes: listed } }).state()({
          data: {},
          on: { GO: (_e, { tell }) => void tell('notes', { type: 'SAVE' }) },
        }),
      )
      sys.send(s, { type: 'GO' })
      await sys.settled()
      equal(
        [sys.read(notes).data.saved, defects],
        [1, []],
        `what is told by a name listed as ${String(listed)} reaches the state, and starting it was not refused`,
      )
    }
  })

  test(`${name}: a system runs no name as both a state of its own and a peer`, (t) => {
    const { sys } = make(t, kernel)
    const notes = state()({ data: {} })
    // What a definition is given may be wider than the compiler saw, as a value made elsewhere is
    const wider = { window: true, notes: true }
    const page = defineNet({ peers: wider }).state()({ data: {} })
    sys.start('notes', notes)
    throws(() => sys.start('page', page), /page says notes is a peer, and notes is a state of this system/)
    equal(sys.read({ ref: 'page' }), undefined, 'and the definition that names it is not started')
    throws(() => sys.peer('notes', () => {}), /notes is a state of this system/, 'nor is a peer named for it')

    const other = make(t, kernel).sys
    other.start('page', page)
    throws(() => other.start('notes', notes), /page says notes is a peer/, 'a state named after a running one’s peer')
    other.peer('shell', () => {})
    throws(() => other.start('shell', notes), /shell is a peer of this system/, 'or after a peer of the system')
    other.stop({ ref: 'page' })
    other.start('notes', notes)
    ok(other.read({ ref: 'notes' }) !== undefined, 'and once the state that named it is gone, the name is free')

    const third = make(t, kernel).sys
    third.start('pack/log', notes)
    const resolved = defineNet({ resolve: (bare) => `pack/${bare}`, peers: { log: true } }).state()({ data: {} })
    throws(
      () => third.start('pack/page', resolved),
      /pack\/page says pack\/log is a peer/,
      'a peer is the name resolved',
    )
  })

  test(`${name}: a definition that names its own address as a peer is not started`, (t) => {
    const { sys } = make(t, kernel)
    throws(
      () => sys.start('page', defineNet({ peers: { page: true } }).state()({ data: {} })),
      /page says page is a peer, and page is a state of this system/,
    )
    equal(sys.read({ ref: 'page' }), undefined)
  })

  // A state another started runs as its starter's step started it, so what may not run is a defect, and the state a
  // caller started that it runs under is stopped before the system takes anything else
  test(`${name}: a state another started that names a running state as a peer stops the state it runs under`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const told = []
    const port = {
      tell: (to, event) => void told.push(`port ${to} ${event.type}`),
      ask: (to, ask) => (told.push(`port asked ${to} ${ask}`), () => {}),
      follow: () => () => {},
    }
    sys.attach(port)
    sys.start('notes', state()({ data: {}, on: { SAVE: () => void told.push('the state notes') } }))
    const kid = defineNet({ peers: { notes: true } }).state()({
      data: {},
      // Told in the very step that started it, before anything could stop it
      entered: ({ tell }) => void tell('notes', { type: 'SAVE' }),
      loads: (load) => ({ read: load({ work: (_input, { ask }) => ask('notes', 'READ', undefined), done: () => {} }) }),
      on: { GO: (_e, { tell }) => void tell('notes', { type: 'SAVE' }) },
    })
    const parent = sys.start(
      'parent',
      state()({ data: {}, initial: 'open', states: { open: { starts: (start) => ({ kid: start({ state: kid }) }) } } }),
    )
    sys.send(sys.child(parent, 'kid'), { type: 'GO' })
    await sys.settled()
    equal([sys.read(parent), sys.read(sys.child(parent, 'kid'))], [undefined, undefined], 'neither runs')
    equal(
      told,
      [],
      'and what it told or asked as a peer under the name of a running state reached neither the state nor a port',
    )
    ok(
      defects.includes(
        'parent/kid says notes is a peer, and notes is a state of this system, so parent, which it runs under, is stopped',
      ),
      defects.join('\n'),
    )
    ok(defects.includes('notes was told SAVE as a peer, and notes is a state of this system'), defects.join('\n'))
  })

  test(`${name}: no state is started under a name a running state another started says is a peer`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const inner = defineNet({ peers: { x: true } }).state()({ data: {} })
    const kid = defineNet({ peers: { y: true } }).state()({
      data: {},
      initial: 'on',
      states: { on: { starts: (start) => ({ inner: start({ state: inner }) }) } },
    })
    const parent = sys.start(
      'parent',
      state()({ data: { ids: ['a'] }, starts: (start) => ({ kids: start({ each: 'ids', state: kid }) }) }),
    )
    await sys.settled()
    ok(sys.read({ ref: 'parent/kids/a/inner' }) !== undefined, 'one that names no running state runs')
    throws(
      () => sys.start('x', state()({ data: {} })),
      /parent\/kids\/a\/inner says x is a peer, and a name is a state of this system or a peer, not both/,
    )
    equal(sys.read({ ref: 'x' }), undefined)
    throws(
      () => sys.start('y', state()({ data: {} })),
      /parent\/kids\/a says y is a peer/,
      'and one for each key names its own',
    )
    sys.stop(parent)
    await sys.settled()
    sys.start('x', state()({ data: {} }))
    ok(sys.read({ ref: 'x' }) !== undefined, 'and once it is gone the name is free')
    equal(defects, [])
  })

  test(`${name}: what a state another started names is read from what the state on its starter's path starts`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const quiet = state()({ data: {} })
    const loud = defineNet({ peers: { x: true } }).state()({ data: {} })
    const parent = sys.start(
      'parent',
      state()({
        data: {},
        initial: 'a',
        on: { GO: () => ({ at: 'b' }) },
        states: {
          a: { starts: (start) => ({ kid: start({ state: quiet }) }) },
          b: { starts: (start) => ({ kid: start({ state: loud }) }) },
        },
      }),
    )
    sys.send(parent, { type: 'GO' })
    await sys.settled()
    equal(sys.read(parent)?.at, 'b')
    throws(() => sys.start('x', state()({ data: {} })), /parent\/kid says x is a peer/, 'the one of the state it is in')
    equal(defects, [])
  })

  test(`${name}: a state started for an empty key is found by its address, and what it starts with it`, async (t) => {
    const { sys, defects } = make(t, kernel)
    sys.start('notes', state()({ data: {} }))
    const grand = defineNet({ peers: { notes: true } }).state()({ data: {} })
    const kid = state()({ data: {}, starts: (start) => ({ grand: start({ state: grand }) }) })
    const parent = sys.start(
      'p',
      state()({
        data: { ks: [] },
        on: { SET: (event) => ({ data: { ks: event.ks } }) },
        starts: (start) => ({ kid: start({ each: 'ks', state: kid }) }),
      }),
    )
    sys.send(parent, { type: 'SET', ks: [''] })
    await sys.settled()
    equal(sys.read(parent), undefined)
    equal(defects, [
      'p/kid//grand says notes is a peer, and notes is a state of this system, so p, which it runs under, is stopped',
    ])
  })

  test(`${name}: the states stopped for what one step started are taken in the order that step changed them`, async (t) => {
    const logs = []
    const { sys, defects } = make(t, kernel, {
      log: (step) => void (step.began === 'stop' && logs.push(Object.keys(step.changed).sort().join(','))),
    })
    sys.start('notes', state()({ data: {} }))
    const bad = defineNet({ peers: { notes: true } }).state()({ data: {} })
    const two = (tellQ) =>
      state()({
        data: {},
        initial: 'a',
        states: {
          a: { on: { GO: (_e, { tell }) => (tellQ ? tell('q', { type: 'GO' }) : undefined, { at: 'b' }) } },
          b: { starts: (start) => ({ kid: start({ state: bad }) }) },
        },
      })
    sys.start('q', two(false))
    const p = sys.start('p', two(true))
    sys.send(p, { type: 'GO' })
    await sys.settled()
    equal(logs, ['p,p/kid', 'q,q/kid'], 'p before q, as the step changed p first')
    equal(defects.length, 2)
  })

  test(`${name}: what a state another started names is read from the state it runs under, not one that has stopped`, async (t) => {
    const { sys, defects } = make(t, kernel)
    sys.start('a', state()({ data: {} }))
    sys.stop({ ref: 'a' })
    await sys.settled()
    const d = defineNet({ peers: { z: true } }).state()({ data: {} })
    const c = defineNet({ peers: { x: true } }).state()({ data: {}, starts: (start) => ({ d: start({ state: d }) }) })
    sys.start('a/b', state()({ data: {}, starts: (start) => ({ c: start({ state: c }) }) }))
    await sys.settled()
    throws(() => sys.start('x', state()({ data: {} })), /a\/b\/c says x is a peer/)
    throws(() => sys.start('z', state()({ data: {} })), /a\/b\/c\/d says z is a peer/, 'and what that state starts')
    equal(defects, [])
  })

  test(`${name}: a state another started under the name of a peer stops the state it runs under`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const got = []
    sys.peer('parent/mid/grand', (event) => void got.push(`peer ${event.type}`))
    const grand = state()({ data: {}, on: { PING: () => void got.push('the state') } })
    const mid = state()({ data: {}, starts: (start) => ({ grand: start({ state: grand }) }) })
    const parent = sys.start('parent', state()({ data: {}, starts: (start) => ({ mid: start({ state: mid }) }) }))
    sys.send({ ref: 'parent/mid/grand' }, { type: 'PING' })
    await sys.settled()
    equal([sys.read(parent), sys.read({ ref: 'parent/mid/grand' })], [undefined, undefined], 'neither runs')
    equal(got, [], 'and the state was told nothing')
    ok(
      defects.includes(
        'parent/mid/grand is a peer of this system, and a name is a state of it or a peer, not both, so parent, which it runs under, is stopped',
      ),
      defects.join('\n'),
    )
  })

  test(`${name}: what stops a state another started under a peer's name is taken before what was waiting`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const got = []
    sys.peer('parent/kid', (event) => void got.push(`peer ${event.type}`))
    const kid = state()({ data: {}, on: { PING: () => void got.push('the state') } })
    const parent = state()({ data: {}, starts: (start) => ({ kid: start({ state: kid }) }) })
    // A peer is told as a step leaves, while the system is under way, so what it starts and sends waits its turn
    sys.peer('go', () => {
      sys.start('parent', parent)
      sys.send({ ref: 'parent/kid' }, { type: 'PING' })
    })
    sys.start('trigger', state()({ data: {}, entered: ({ tell }) => void tell({ peer: 'go' }, { type: 'GO' }) }))
    await sys.settled()
    equal([sys.read({ ref: 'parent' }), got], [undefined, []], 'the state was stopped before it could be told')
    ok(
      defects.includes(
        'parent/kid is a peer of this system, and a name is a state of it or a peer, not both, so parent, which it runs under, is stopped',
      ),
      defects.join('\n'),
    )
  })

  // ---- A state another started, by the state that started it ----

  test(`${name}: a system reaches a state another started by its starter, its name and its key`, async (t) => {
    const { sys } = make(t, kernel)
    const kid = state()({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } })
    const parent = sys.start(
      'p',
      state()({
        data: { keys: ['a/b'] },
        starts: (start) => ({ one: start({ state: kid }), many: start({ each: 'keys', state: kid }) }),
      }),
    )
    await sys.settled()
    const [one, many] = [sys.child(parent, 'one'), sys.child(parent, 'many', 'a/b')]
    equal([one.ref, many.ref], ['p/one', 'p/many/a%2Fb'])
    sys.send(many, { type: 'INC' })
    await sys.settled()
    equal(sys.read(many).data.n, 1)
  })

  test(`${name}: text a program writes for a state another started reaches it, and stopping it stops nothing`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const kid = state()({ data: { n: 0 }, on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) } })
    sys.start('p', state()({ starts: (start) => ({ kid: start({ state: kid }) }) }))
    await sys.settled()
    // By a `{ ref }` and by `at` of text, as the boundary in design.md says a program may
    sys.send({ ref: 'p/kid' }, { type: 'INC' })
    sys.send(sys.at('p/kid'), { type: 'INC' })
    sys.send({ ref: 'p/kid' }, { type: 'ANYTHING' })
    await sys.settled()
    equal(sys.read({ ref: 'p/kid' }).data.n, 2)
    equal(sys.read(sys.at('p/kid')).data.n, 2)
    const before = defects.length
    equal(await sys.stop({ ref: 'p/kid' }), [])
    equal(await sys.stop(sys.at('p/kid')), [])
    await sys.settled()
    equal(sys.read({ ref: 'p/kid' }).data.n, 2, 'still running')
    equal(defects.length - before, 2, `each stop a defect: ${defects.slice(before).join('; ')}`)
  })
}

// The door unpacks what a call was given with a function of its own, which is no `args` of its author's
for (const [name, kernel] of kernels) {
  test(`${name}: a typed call without args borrows what was selected as it was made, and one with args as it is sent`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const got = {}
    const work = (of) => async (_input, scope) => {
      got[of] = await scope.use('item', (item) => item).catch(({ code }) => code)
    }
    const forms = {}
    const s = sys.start(
      's',
      state()({
        data: { id: 'a' },
        holds: (hold) => ({
          item: hold({ from: ['id'], args: ({ id }) => id, acquire: (id) => `item ${id}`, release() {} }),
        }),
        calls: ({ single, each, many }) => {
          for (const [kind, build] of Object.entries({ single, each, many })) {
            forms[`${kind} without`] = build({ work: work(`${kind} without`) })
            forms[`${kind} undefined`] = build({ args: undefined, work: work(`${kind} undefined`) })
            forms[`${kind} with`] = build({ args: () => 1, work: work(`${kind} with`) })
          }
          return forms
        },
        on: {
          GO: (_event, { call }) => {
            for (const of of Object.keys(forms)) {
              if (of.startsWith('each')) call(of, 'key')
              else call(of)
            }
            return { data: { id: 'b' } }
          },
        },
      }),
    )
    await sys.settled()
    await sys.send(s, { type: 'GO' })
    await sys.settled()
    const without = 'HOLD_SUPERSEDED'
    equal(
      got,
      Object.fromEntries(Object.keys(forms).map((of) => [of, of.endsWith(' with') ? 'item b' : without])),
      'whatever the kind',
    )
    equal([Object.keys(got).length, defects], [9, []])
  })

  test(`${name}: work borrows a full hold and never a short one`, async (t) => {
    const { sys, defects } = make(t, kernel)
    const got = []
    sys.start(
      's',
      state()({
        data: {},
        holds: (hold) => ({ short: hold(() => () => {}), full: hold({ acquire: () => 'full', release() {} }) }),
        run: (run) =>
          run({
            work: async (_input, { use }) => {
              for (const of of ['short', 'full']) got.push(await use(of, (held) => held).catch(({ code }) => code))
            },
          }),
      }),
    )
    await sys.settled()
    equal(got, ['HOLD_UNKNOWN', 'full'])
    equal(defects.length, 1, 'and asking for the short one is a mistake that is reported')
  })
}
