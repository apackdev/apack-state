// What borrowing costs, by how often code runs, and what it keeps, by what can be collected afterwards. What is seen
// by the work and who else borrows are varied apart: neither may be looked through or copied for one more.
//
//   node --test checks/core/borrow-cost.test.mjs
import { deepStrictEqual as equal, ok } from 'node:assert/strict'
import { Session } from 'node:inspector/promises'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import v8 from 'node:v8'
import vm from 'node:vm'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'
import { sim } from '../../sim/index.ts'

const session = new Session()
session.connect()
await session.post('Profiler.enable')
await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true })

const OURS = /\/(core|contract|host)\/[a-z-]+\.ts$/
/** How many times a block of the kernel or the host ran while `run` did. */
const blocksRun = async (run) => {
  await session.post('Profiler.takePreciseCoverage')
  await run()
  const { result } = await session.post('Profiler.takePreciseCoverage')
  let count = 0
  for (const { url, functions } of result)
    if (OURS.test(url)) for (const { ranges } of functions) for (const range of ranges) count += range.count
  return count
}
v8.setFlagsFromString('--expose-gc')
const gc = vm.runInNewContext('gc')
const collected = async (refs) => {
  for (let i = 0; i < 50; i++) {
    gc()
    if (refs.every((ref) => ref.deref() === undefined)) return true
    await turn()
  }
  return false
}

const clock = { now: () => 0, after: () => () => {} }
const make = (t, store = sim({ clock, later() {} }).store, kernel = core) => {
  let transactions = 0
  const defects = []
  const h = host({
    kernel,
    clock,
    store: { ...store, step: (run) => (transactions++, store.step(run)) },
    outside: { defect: ({ message }) => defects.push(message) },
  })
  t?.after(() => h.close('test ended'))
  return { h, defects, transactions: () => transactions }
}

/** A state with this many changing holds, whose answer does what the test says with its scope. */
const program = (holds, work, extra = {}) =>
  define({
    data: { n: 0, other: 0 },
    holds: Object.fromEntries(
      Array.from({ length: holds }, (_, at) => [
        `h${at}`,
        { from: ['n'], args: ({ n }) => n, acquire: () => ({}), release: () => {}, ...extra },
      ]),
    ),
    // A reader is shown each key of a call that is in flight, which costs by how many there are. It is shown no ask
    answers: { USE: { work } },
    on: { SELECT: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
  })
const asks = (h, count = 1) => Array.from({ length: count }, () => h.ask('s', 'USE'))
const settle = async () => {
  for (let i = 0; i < 3; i++) await turn()
}

/** Fails where the most costs more than the least by more than a map's depth does. */
const flat = async (t, costOf) => {
  await costOf(1)
  const costs = []
  for (const n of [1, 100, 1000]) costs.push(await costOf(n))
  t.diagnostic(`1, 100 and 1000: ${costs.join(', ')} blocks`)
  ok(costs[0] > 20, 'the count sees the work')
  // One look at each of a thousand is a thousand blocks more or several. The maps a step changes are a level or two
  // deeper with a thousand in them, which is under two hundred
  ok(costs[2] - costs[0] < 400, `a thousand cost ${costs[2] - costs[0]} blocks more than one`)
}

test('a launch and its binding cost the same however many holds its work can see', (t) =>
  flat(t, async (holds) => {
    let config = core.create()
    let at = 0
    const step = (input) => {
      const stepped = core.step(config, { ...input, at: ++at })
      config = stepped.config
      return stepped.outputs
    }
    for (const output of step({ kind: 'start', ref: 's', state: program(holds, () => {}) }))
      if (output.kind === 'acquire') step({ kind: 'acquired', hold: output.hold, outcome: { ok: true } })
    step({ kind: 'ask', to: 's', name: 'USE', from: 'first' })
    return blocksRun(() => {
      const [launch] = step({ kind: 'ask', to: 's', name: 'USE', from: 'k' }).filter(({ kind }) => kind === 'launch')
      ok(core.binding(launch.borrows, `h${holds - 1}`))
    })
  }))

test('a grant and its return cost the same however many holds are seen', (t) =>
  flat(t, async (holds) => {
    let lent = 0
    const { h } = make()
    h.start(
      's',
      program(holds, (_args, { use }) => use(`h${holds - 1}`, () => lent++)),
    )
    await settle()
    const cost = await blocksRun(async () => {
      asks(h)
      await settle()
    })
    equal(lent, 1)
    h.close('done')
    return cost
  }))

for (const [who, first] of [
  ['borrow the same', 'h0'],
  ['borrow another', 'h1'],
])
  test(`a grant and its return cost the same however many ${who}`, (t) =>
    flat(t, async (others) => {
      let mine = 0
      let lent = 0
      let release
      const until = new Promise((resolve) => (release = resolve))
      const { h } = make()
      const state = program(2, (_args, { use }) =>
        lent < others ? use(first, () => (lent++, until)) : use('h0', () => mine++),
      )
      h.start('s', state)
      await settle()
      asks(h, others)
      await settle()
      equal(lent, others)
      const cost = await blocksRun(async () => {
        asks(h)
        await settle()
      })
      equal(mine, 1)
      release()
      h.close('done')
      return cost
    }))

test('work that is cancelled as it waits looks at what it waits for, and not at who else does', (t) =>
  flat(t, async (others) => {
    let refused = 0
    const { h } = make()
    const never = new Promise(() => {})
    const waits = (_args, { use }) =>
      use('h0', () => {}).catch(({ code }) => (refused += code === 'WORK_DROPPED' ? 1 : 0))
    h.start('s', program(1, waits, { acquire: () => never }))
    const [mine] = asks(h, others + 1)
    await settle()
    const cost = await blocksRun(async () => {
      mine.gone()
      await settle()
    })
    equal(refused, 1, 'it alone was')
    h.close('done')
    return cost
  }))

test('a step that decides one hold looks only at who waits for that one', (t) =>
  flat(t, async (others) => {
    let lent = 0
    let ready
    let asked = 0
    const { h } = make()
    const state = define({
      data: {},
      holds: {
        slow: { acquire: () => new Promise((resolve) => (ready = resolve)), release: () => {} },
        never: { acquire: () => new Promise(() => {}), release: () => {} },
      },
      answers: { USE: { work: (_args, { use }) => use(asked++ < others ? 'never' : 'slow', () => lent++) } },
    })
    h.start('s', state)
    asks(h, others + 1)
    await settle()
    const cost = await blocksRun(async () => {
      ready({})
      await settle()
    })
    equal(lent, 1)
    h.close('done')
    return cost
  }))

for (const [name, kernel] of Object.entries({ core, reference }))
  test(`${name}: what one piece of work asks for at once costs each the same, however many it asks for`, async (t) => {
    const costs = []
    for (const asked of [1, 100, 1000, 2000]) {
      let ready
      let lent = 0
      const { h, defects } = make(undefined, undefined, kernel)
      h.start(
        's',
        define({
          holds: { item: { acquire: () => new Promise((resolve) => (ready = resolve)), release: () => {} } },
          run: {
            work: (_input, { use }) => Promise.all(Array.from({ length: asked }, () => use('item', () => lent++))),
          },
        }),
      )
      await settle()
      equal(lent, 0)
      const cost = await blocksRun(async () => {
        ready({})
        await settle()
      })
      equal([lent, defects], [asked, []])
      h.close('done')
      costs.push(cost)
    }
    // Each grant looking at all that still wait would be half as many looks as there are, for each of them
    const each = (costs[3] - costs[1]) / 1900
    t.diagnostic(`1, 100, 1000 and 2000: ${costs.join(', ')} blocks, ${each.toFixed(1)} for each more`)
    ok(each < 100, `each of them costs ${each} blocks`)
  })

test('borrowing writes nothing and takes no step', async (t) => {
  const counts = []
  for (const borrows of [false, true]) {
    const run = make(t)
    let lent = 0
    const inside = async () => void (await Promise.resolve(), lent++)
    run.h.start(
      's',
      program(3, (_args, { use }) => (borrows ? Promise.all([use('h0', inside), use('h1', inside)]) : inside())),
    )
    await settle()
    asks(run.h, 20)
    await run.h.send('s', { type: 'SELECT' })
    await settle()
    asks(run.h, 20)
    await settle()
    equal([lent, run.defects], [borrows ? 80 : 40, []])
    counts.push(run.transactions())
  }
  t.diagnostic(`${counts[0]} transactions without, ${counts[1]} with`)
  equal(counts[0], counts[1])
})

test('what is kept does not grow with what was selected, launched and lent', async () => {
  let config = core.create()
  let at = 0
  const queue = []
  const step = (input) => {
    const stepped = core.step(config, { ...input, at: ++at })
    config = stepped.config
    for (const output of stepped.outputs) {
      const ended = { ok: true, value: undefined }
      if (output.kind === 'acquire') queue.push({ kind: 'acquired', hold: output.hold, outcome: ended })
      if (output.kind === 'release') queue.push({ kind: 'released', hold: output.hold, outcome: ended })
      if (output.kind === 'launch') queue.push({ kind: 'settled', work: output.work, outcome: ended })
    }
  }
  const drain = () => {
    while (queue.length > 0) step(queue.shift())
  }
  step({ kind: 'start', ref: 's', state: program(3, () => {}) })
  drain()
  const sizes = []
  for (let i = 0; i < 1000; i++) {
    step({ kind: 'event', to: 's', event: { type: 'SELECT' } })
    step({ kind: 'ask', to: 's', name: 'USE', from: `${i}` })
    drain()
    if (i === 0 || i === 999) sizes.push(core.size(config))
  }
  equal(sizes[0], sizes[1])
})

test('nothing of a borrow is kept once it is over, however it ended', async (t) => {
  for (const how of ['success', 'rejection', 'cancellation', 'waiting', 'retirement', 'drain', 'close']) {
    const { h, defects } = make(t)
    const refs = []
    let made = 0
    const kept = (value) => (refs.push(new WeakRef(value)), value)
    let free
    await (async () => {
      const state = program(
        1,
        (_args, { use }) =>
          use(
            'h0',
            kept((handle, scope) => {
              kept(scope)
              kept(scope.signal)
              scope.signal.addEventListener(
                'abort',
                kept(() => handle),
              )
              if (how === 'success') return kept({})
              if (how === 'rejection') throw kept(new Error('no'))
              return new Promise((resolve) => (free = resolve))
            }),
          ).catch(() => {}),
        {
          acquire: () => {
            if (how === 'waiting') return new Promise(() => {})
            // The one that is held now is kept, of course: only the first is given up by a selection
            const handle = {}
            if (made++ === 0 && !['success', 'rejection'].includes(how)) kept(handle)
            return handle
          },
        },
      )
      h.start('s', state, undefined, 'owner')
      await settle()
      const [asked] = asks(h)
      await settle()
      if (how === 'cancellation' || how === 'waiting') asked.gone()
      if (how === 'retirement') await h.send('s', { type: 'SELECT' })
      const drained = how === 'drain' ? h.drain('owner') : undefined
      if (how === 'close') h.close('done')
      await settle()
      free?.()
      free = undefined
      await drained
      await settle()
      if (how === 'cancellation') await h.send('s', { type: 'SELECT' })
      await settle()
    })()
    ok(refs.length >= (how === 'waiting' ? 1 : 4), how)
    ok(await collected(refs), `${how}: ${refs.filter((ref) => ref.deref()).length} of ${refs.length} are kept`)
    equal(defects, [], how)
  }
})

test('a host keeps nothing of what an exit gave back in order', async (t) => {
  const { h } = make(t)
  const refs = []
  const hold = {
    acquire: (_input, { retiring }) => {
      refs.push(new WeakRef(retiring))
      return {}
    },
    release: () => {},
  }
  let free
  const work = (_input, { use }) => use('a', () => new Promise((resolve) => (free = resolve)))
  h.start('s', define({ holds: { a: hold, b: hold, c: hold }, run: { work } }))
  await settle()
  const stopped = h.stop('s')
  await settle()
  free()
  free = undefined
  await stopped
  await settle()
  equal(refs.length, 3)
  ok(await collected(refs), `${refs.filter((ref) => ref.deref()).length} of 3 are kept`)
})

test('a host keeps no failure of a hold that was left, whether it failed before or after', async (t) => {
  const { h } = make(t)
  const refs = []
  const failure = () => {
    const error = new Error('no')
    refs.push(new WeakRef(error))
    return error
  }
  let fail
  const failing = { acquire: () => Promise.reject(failure()), release: () => {}, failed: () => {} }
  const state = define({
    holds: {
      late: { acquire: () => new Promise((_, reject) => (fail = () => reject(failure()))), release: () => {} },
      hidden: { ...failing, private: true },
      open: failing,
    },
  })
  for (let i = 0; i < 20; i++) {
    h.start('s', state)
    await settle()
    const stopped = h.stop('s')
    fail()
    await stopped
    await settle()
  }
  fail = undefined
  equal(refs.length, 60)
  // Something else takes the place of what the last step left behind
  h.start('s', define({}))
  await settle()
  ok(await collected(refs), `${refs.filter((ref) => ref.deref()).length} of 60 failures are kept`)
})

/** A host, and how much is in the maps and sets it made for itself as it was made. */
const counted = (t, store) => {
  const made = []
  const real = { Map: globalThis.Map, Set: globalThis.Set }
  for (const kind of ['Map', 'Set'])
    globalThis[kind] = class extends real[kind] {
      constructor(...args) {
        super(...args)
        made.push(this)
      }
    }
  try {
    const bench = make(t, store)
    return { ...bench, held: () => made.reduce((sum, { size }) => sum + size, 0) }
  } finally {
    Object.assign(globalThis, real)
  }
}

test('no table of a host grows with the holds that were left or the borrows that are over', async (t) => {
  const plain = { acquire: () => ({}), release: () => {} }
  const failing = { acquire: () => Promise.reject(new Error('no')), release: () => {}, failed: () => {} }
  let fail = []
  const late = {
    acquire: () => new Promise((_, reject) => fail.push(() => reject(new Error('late')))),
    release: () => {},
    failed: () => {},
  }
  const changing = { from: ['n'], args: ({ n }) => n }
  const holds = {
    plain,
    failing,
    late,
    hidden: { ...failing, private: true },
    hiddenLate: { ...late, private: true },
    plainOf: { ...plain, ...changing },
    failingOf: { ...failing, ...changing },
    lateOf: { ...late, ...changing },
    leaving: { ...failing, failed: () => ({ at: 'off' }) },
    leavingOf: { ...failing, ...changing, failed: () => ({ at: 'off' }) },
  }
  const unused = counted(t)
  unused.h.close('done')
  const closed = unused.held()
  const grew = []
  // Each of them alone, so that whichever grows is named
  for (const [name, hold] of Object.entries(holds)) {
    const { h, held } = counted(t)
    const state = define({
      data: { n: 0 },
      on: { SELECT: (_event, { data }) => ({ data: { n: data.n + 1 } }) },
      initial: 'on',
      states: {
        on: {
          holds: { [name]: hold },
          answers: { USE: { work: (_args, { use }) => use(name, () => {}).catch(() => {}) } },
        },
        off: { answers: { USE: { work: () => {} } } },
      },
    })
    const sizes = []
    for (let i = 0; i < 12; i++) {
      h.start('s', state)
      await settle()
      const [first] = asks(h)
      await settle()
      h.send('s', { type: 'SELECT' })
      const [second] = asks(h)
      await settle()
      first.gone()
      second.gone()
      h.stop('s')
      await settle()
      // What was still being acquired as it was left fails only now
      for (const one of fail) one()
      fail = []
      await settle()
      sizes.push(held())
    }
    if (sizes.at(-1) !== sizes[1]) grew.push(`${name}: ${sizes}`)
    h.start('s', state)
    await settle()
    h.close('done')
    for (const one of fail) one()
    fail = []
    await settle()
    const left = held()
    if (left !== closed) grew.push(`${name}, closed: ${left} and not ${closed}`)
  }
  equal(grew, [])
})

/** A store whose commits are published only when they are let go. */
const delayed = () => {
  let commit = 0
  let through = 0
  let notify
  const store = {
    watermark: true,
    step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++commit }),
    committed: () => commit,
    durable: () => through,
    watch: (told) => ((notify = told), () => {}),
  }
  return { store, behind: () => commit > through, publish: () => notify.durable((through = commit)) }
}

test('a host forgets a failure that no step it publishes will take', async (t) => {
  /** What the host has once an acquire has ended so, before or after what ends its state is published. */
  const left = async (how, fails, early) => {
    const { store, behind, publish } = delayed()
    let end
    const acquire = () => new Promise((resolve, reject) => (end = fails ? () => reject(new Error('no')) : resolve))
    const { h, held } = counted(t, store)
    h.start('s', define({ holds: { hold: { acquire, release: () => {} } } }))
    publish()
    await settle()
    if (how === 'stop') h.stop('s')
    if (!early) publish()
    end()
    await settle()
    if (early) ok(behind(), 'nothing of how the acquire ended is published')
    if (how === 'close') h.close('done')
    else publish()
    await settle()
    publish()
    await settle()
    return held()
  }
  equal(await left('close', true, true), await left('close', false, true))
  equal(await left('stop', true, true), await left('stop', true, false))
})
