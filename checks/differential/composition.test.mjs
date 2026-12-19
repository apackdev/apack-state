// This comparison needs both kernels and a typed caller. Run it above the
// contract-only conformance layer so it can exercise the actual public door.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { state } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

function fixture(seed, shape, trace) {
  const observe = (name, object) =>
    new Proxy(object, {
      getPrototypeOf(target) {
        trace.push(name + '.prototype')
        return Reflect.getPrototypeOf(target)
      },
      ownKeys(target) {
        trace.push(name + '.keys')
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, k) {
        trace.push(name + '.' + String(k))
        return Reflect.getOwnPropertyDescriptor(target, k)
      },
      get(target, k, receiver) {
        trace.push(name + '.get ' + String(k))
        return Reflect.get(target, k, receiver)
      },
      has(target, k) {
        trace.push(name + '.has ' + String(k))
        return Reflect.has(target, k)
      },
    })
  const row = observe('row', Object.assign(seed % 2 ? Object.create(null) : {}, { id: seed }))
  const list = [row, row]
  if (seed % 3) {
    list[2] = row
    delete list[1]
  }
  const items = observe('list', list)
  const link = observe('link', Object.freeze({ row, items }))
  const fields = seed % 2 ? { items, link, row } : { link, items, row }
  Object.defineProperty(fields, Symbol('alias'), { value: row })
  if (shape.startsWith('accessor'))
    Object.defineProperty(fields, shape === 'accessor' ? Symbol('invalid') : 'invalid', {
      get() {
        trace.push('getter')
        throw Error('called')
      },
    })
  const payload = observe('payload', fields)
  const parent = observe('parent', { data: { item: payload } })
  return shape === 'inherited'
    ? () => Object.create(parent)
    : () => ({
        data(d) {
          d.item = payload
        },
      })
}

async function read(kernel, direct, seed, shape) {
  const trace = [],
    defects = []
  const make = fixture(seed, shape, trace)
  const data = { item: null }
  const base = state()({ data, on: { GO: make } })
  const handler = direct
    ? (e, s) => {
        const c = base.on.GO(e, s)
        // A second envelope reuses the same inherited control fields.
        return shape === 'inherited' ? make() : c
      }
    : make
  const sys = runtime(kernel)({ clock: manualClock(), onDefect: (d) => defects.push(d.message) })
  try {
    const h = sys.start('s', state()({ data, on: { GO: handler } }))
    await sys.send(h, { type: 'GO' })
    assert.equal(defects.length, Number(shape.startsWith('accessor')), defects.join(', '))
    const item = sys.read(h).data.item
    if (shape.startsWith('accessor')) assert.equal(item, null)
    else {
      assert.equal(item.row, item.link.row)
      assert.equal(item.items, item.link.items)
      assert.equal(item.items[0], item.row)
    }
    assert.ok(!trace.includes('getter'))
    return trace
  } finally {
    sys.close()
  }
}
for (const shape of ['nested', 'inherited', 'accessor'])
  test('capture and direct composition observe the same fields, ' + shape, async () => {
    for (let seed = 0; seed < 6; seed++) {
      const expected = await read(core, false, seed, shape)
      assert.equal(expected.length, new Set(expected).size)
      assert.deepEqual(await read(reference, false, seed, shape), expected)
      for (const kernel of [core, reference]) assert.deepEqual(await read(kernel, true, seed, shape), expected)
    }
  })

// Capture rejects at the first accessor. An editable copy must also
// preserve the fields after it in case the caller repairs that accessor.
test('a nonterminal accessor leaves the same observations up to refusal', async () => {
  const expected = await read(core, false, 0, 'accessor before alias')
  assert.equal(expected.at(-1), 'payload.invalid')
  assert.deepEqual(await read(reference, false, 0, 'accessor before alias'), expected)
  for (const kernel of [core, reference]) {
    assert.deepEqual(await read(kernel, true, 0, 'accessor before alias'), [...expected, 'payload.Symbol(alias)'])
  }
})
