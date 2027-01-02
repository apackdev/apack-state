// Locality checks (RFC §7, appendices A.4 and A.5, execution plan row 10):
// Each check grows what an update does not touch and holds the update fixed, failing on the ratio between two sizes
// on the same run (larger / smaller < 3) rather than on an absolute wall-clock threshold.
//
//   node --test checks/package/locality.test.mjs
import { deepStrictEqual as equal, ok } from 'node:assert'
import { test } from 'node:test'
import { edited as editDraft } from '../../door/draft.ts'
import { defineNet, state, system } from '../../package/index.ts'
import { manualClock } from '../../package/testing.ts'

const edited = (data, edit) => editDraft(data, edit, {})

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const cpuMs = async (fn) => {
  const before = process.cpuUsage()
  await fn()
  const delta = process.cpuUsage(before)
  return (delta.user + delta.system) / 1000
}

/**
 * Runs alternating [small, large] / [large, small] measurements using per-process CPU time (`process.cpuUsage`)
 * so parallel test processes on a busy CI runner cannot skew wall-clock timings, and returns medians and ratio.
 */
const measureRatio = async (runSmall, runLarge, rounds = 5) => {
  // Warm up JIT and let initial allocation GC settle on both shapes before timing
  await runSmall()
  await runLarge()
  await runLarge()
  await runSmall()
  const smalls = []
  const larges = []
  for (let i = 0; i < rounds; i++) {
    if (i % 2 === 0) {
      smalls.push(await cpuMs(runSmall))
      larges.push(await cpuMs(runLarge))
    } else {
      larges.push(await cpuMs(runLarge))
      smalls.push(await cpuMs(runSmall))
    }
  }
  const small = median(smalls)
  const large = median(larges)
  return { small, large, ratio: large / small }
}

// holds: package.address-matched-by-depth
test('sending beside 100 vs 10,000 live or stopped roots costs the same within 3x (A.4)', async (t) => {
  const counter = state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const parent = state()({
    data: {},
    states: { running: { starts: { kid: { state: counter } } } },
    initial: 'running',
  })
  const makeSys = (stoppedRoots) => {
    const sys = system({ clock: manualClock() })
    t.after(() => sys.close())
    const target = sys.start('target', counter)
    for (let i = 0; i < stoppedRoots; i++) void sys.stop(sys.start(`dead${i}`, counter))
    return { sys, target }
  }
  const smallEnv = makeSys(100)
  const largeEnv = makeSys(10_000)

  const sends = 1_500
  const bench =
    ({ sys, target }) =>
    async () => {
      for (let i = 0; i < sends; i++) await sys.send(target, { type: 'INC' })
    }

  const { small, large, ratio } = await measureRatio(bench(smallEnv), bench(largeEnv))
  ok(
    ratio < 3,
    `10,000 stopped roots (${large.toFixed(2)} ms) vs 100 (${small.toFixed(2)} ms): ratio ${ratio.toFixed(2)}x must be < 3x`,
  )

  // Verify admit() prefix lookup scales O(depth) beside 100 vs 10,000 live roots (kills linear liveRoots mutant).
  // Start `target` LAST so a linear scan over `liveRoots` must traverse all other live roots before matching.
  const makeLiveSys = async (liveCount) => {
    const defects = []
    const sys = system({ clock: manualClock(), onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    for (let i = 0; i < liveCount; i++) sys.start(`live${i}`, counter)
    const p = sys.start('target', parent)
    const kid = sys.child(p, 'kid')
    await sys.send(kid, { type: 'INC' })
    equal(defects, [], 'starting target with child beside live roots produces zero defects')
    equal(sys.read(kid)?.data.n, 1, 'target child actually ran and received INC')
    return { sys, target: kid }
  }
  const smallLive = await makeLiveSys(100)
  const largeLive = await makeLiveSys(10_000)
  const liveRatio = await measureRatio(bench(smallLive), bench(largeLive))
  ok(
    liveRatio.ratio < 3,
    `10,000 live roots (${liveRatio.large.toFixed(2)} ms) vs 100 (${liveRatio.small.toFixed(2)} ms): ratio ${liveRatio.ratio.toFixed(2)}x must be < 3x`,
  )

  // Also verify named() prefix lookup scales O(depth) beside 100 vs 10,000 stopped roots (kills linear named() mutant)
  const makeNamedSys = (stoppedRoots) => {
    const defects = []
    const sys = system({ clock: manualClock(), onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    for (let i = 0; i < stoppedRoots; i++) void sys.stop(sys.start(`old${i}`, counter))
    return { sys, defects }
  }
  const smallNamed = makeNamedSys(100)
  const largeNamed = makeNamedSys(10_000)
  await largeNamed.sys.send(largeNamed.sys.at('old9999'), { type: 'INC' })
  equal(largeNamed.defects, [], 'sending to a previously started stopped root is no defect')
  await largeNamed.sys.send(largeNamed.sys.at('never/started'), { type: 'INC' })
  equal(largeNamed.defects.length, 1, 'sending to an address that never ran still reports an unnamed defect')

  const namedBench =
    ({ sys }) =>
    async () => {
      const target = sys.at('never/started')
      for (let i = 0; i < 1_000; i++) await sys.send(target, { type: 'INC' })
    }
  const namedRatio = await measureRatio(namedBench(smallNamed), namedBench(largeNamed))
  ok(
    namedRatio.ratio < 3,
    `named() beside 10,000 stopped roots (${namedRatio.large.toFixed(2)} ms) vs 100 (${namedRatio.small.toFixed(2)} ms): ratio ${namedRatio.ratio.toFixed(2)}x must be < 3x`,
  )
})

// holds: package.peer-check-by-name
test('starting a child beside 100 vs 10,000 other children checks peers by name within 3x (both)', async (t) => {
  const net = defineNet({ peers: { audit: true } })
  const leaf = net.state()({
    data: { n: 0 },
    on: { INC: (_e, { data }) => ({ data: { n: data.n + 1 } }) },
  })
  const parent = net.state()({
    data: { keys: [] },
    starts: (start) => ({ item: start({ each: 'keys', state: leaf }) }),
    on: {
      ADD: (event, { data }) => ({ data: { keys: [...data.keys, event.key] } }),
      SET: (event) => ({ data: { keys: event.keys } }),
    },
  })

  const crowdEnv = async (otherChildren) => {
    const defects = []
    const sys = system({ clock: manualClock(), onDefect: (d) => void defects.push(d.message) })
    t.after(() => sys.close())
    const crowd = sys.start('crowd', parent)
    const keys = []
    for (let i = 0; i < otherChildren; i += 500) {
      const end = Math.min(i + 500, otherChildren)
      for (let j = i; j < end; j++) keys.push(`k${j}`)
      await sys.send(crowd, { type: 'SET', keys: [...keys] })
    }
    const active = sys.start('active', parent)
    return { sys, active, crowd, defects, seq: 0 }
  }
  const smallCrowd = await crowdEnv(100)
  const largeCrowd = await crowdEnv(10_000)

  // Start and stop one new child per step (keeping otherChildren fixed in `crowd`) so each step runs `admit` -> `both`
  // on the newly started child beside 100 vs 10,000 other children declaring peer `audit`.
  const batch = 200
  const benchCrowd = (env) => async () => {
    for (let i = 0; i < batch; i++) {
      const k = `probe${env.seq++}`
      await env.sys.send(env.active, { type: 'SET', keys: [k] })
      await env.sys.send(env.active, { type: 'SET', keys: [] })
    }
  }

  const { small, large, ratio } = await measureRatio(benchCrowd(smallCrowd), benchCrowd(largeCrowd))
  equal(smallCrowd.defects, [], 'no defects in small crowd')
  equal(largeCrowd.defects, [], 'no defects in large crowd')
  ok(
    ratio < 3,
    `starting a child beside 10,000 children (${large.toFixed(2)} ms) vs 100 (${small.toFixed(2)} ms): ratio ${ratio.toFixed(2)}x must be < 3x`,
  )

  // Verify cleanup on stop: both after publication (eager subscriber cleanup) and while stop is held at the gate (lazy pruning in both)
  const sys = system({ clock: manualClock() })
  t.after(() => sys.close())
  const h1 = sys.start('s1', leaf)
  let blocked = false
  try {
    sys.start('audit', state()({ data: {} }))
  } catch (err) {
    blocked = /s1 says audit is a peer/.test(String(err))
  }
  equal(blocked, true, 'while s1 runs, starting a state named audit is refused')
  await sys.stop(h1)
  const hAudit = sys.start('audit', state()({ data: { ok: true } }))
  equal(sys.read(hAudit)?.data.ok, true, 'once s1 stops, its peer index entry is cleaned up and audit may start')

  // Held-at-gate stop: stop commits in config before subscribe fires; both() lazily prunes stopped claimer
  let commit = 0
  let durable = 0
  let held = false
  const watchers = new Set()
  const wmStore = {
    watermark: true,
    step(run) {
      let okStep = false
      try {
        run((fn) => fn())
        okStep = true
      } finally {
        if (okStep && held) commit += 1
      }
      return { kind: 'committed', commit }
    },
    committed: () => commit,
    durable: () => durable,
    watch: (w) => {
      watchers.add(w)
      return () => void watchers.delete(w)
    },
  }
  const wmSys = system({ clock: manualClock(), store: wmStore })
  t.after(() => wmSys.close())
  const wm1 = wmSys.start('s1', leaf)
  held = true
  const stopHeld = wmSys.stop(wm1)
  // Stop has committed in config (ahead('s1') === undefined) while gate still holds publication
  const wmAudit = wmSys.start('audit', state()({ data: { ok: true } }))
  held = false
  durable = commit
  for (const w of watchers) w.durable(durable)
  await stopHeld
  equal(
    wmSys.read(wmAudit)?.data.ok,
    true,
    'when s1 stop is committed but held at the gate, both() lazily prunes s1 and allows audit to start',
  )

  // Verify eager cleanup via h.subscribe: stopping 100 vs 10,000 children declaring 25 peers leaves namedAsPeer empty
  // so starting states under those peer names afterward takes < 3x (kills deleting the h.subscribe cleanup block).
  const peerNames = Array.from({ length: 25 }, (_, i) => `peer${i}`)
  const multiPeerNet = defineNet({ peers: Object.fromEntries(peerNames.map((p) => [p, true])) })
  const multiLeaf = multiPeerNet.state()({ data: { n: 0 } })
  const multiParent = state()({
    data: { keys: [] },
    starts: (start) => ({ item: start({ each: 'keys', state: multiLeaf }) }),
    on: { SET: (event) => ({ data: { keys: event.keys } }) },
  })
  const plainEmpty = state()({ data: {} })
  const makeStoppedPeers = async (count) => {
    const sys = system({ clock: manualClock() })
    t.after(() => sys.close())
    const h = sys.start('crowd', multiParent)
    const keys = []
    for (let i = 0; i < count; i += 500) {
      const end = Math.min(i + 500, count)
      for (let j = i; j < end; j++) keys.push(`k${j}`)
      await sys.send(h, { type: 'SET', keys: [...keys] })
    }
    await sys.send(h, { type: 'SET', keys: [] })
    return sys
  }
  // Measure 9 independent pairs (each pair stops fresh children so eager cleanup vs lazy pruning is tested directly),
  // and take the fastest of each: what starting 25 states takes is about 1 ms, and a pause of the engine only adds to
  // it. What an index left to be pruned takes is added in every round, so it is in the fastest too.
  const smallStarts = []
  const largeStarts = []
  for (let round = 0; round < 9; round++) {
    const sSys = await makeStoppedPeers(100)
    const lSys = await makeStoppedPeers(5_000)
    const startAll = (sys) => async () => {
      for (const name of peerNames) {
        const sh = sys.start(name, plainEmpty)
        await sys.stop(sh)
      }
    }
    if (round % 2 === 0) {
      smallStarts.push(await cpuMs(startAll(sSys)))
      largeStarts.push(await cpuMs(startAll(lSys)))
    } else {
      largeStarts.push(await cpuMs(startAll(lSys)))
      smallStarts.push(await cpuMs(startAll(sSys)))
    }
    sSys.close()
    lSys.close()
  }
  const smallCleanup = Math.min(...smallStarts)
  const largeCleanup = Math.min(...largeStarts)
  const cleanupRatio = largeCleanup / smallCleanup
  ok(
    cleanupRatio < 3,
    `starting 25 peer-named states after 5,000 stopped declarers (${largeCleanup.toFixed(2)} ms) vs 100 (${smallCleanup.toFixed(2)} ms): ratio ${cleanupRatio.toFixed(2)}x must be < 3x`,
  )
})

// holds: door.draft-cost-follows-touched
test('nested edit by draft beside 100 vs 100,000 untouched objects costs the same within 3x and touches zero siblings (A.5)', async (t) => {
  const makeState = (size) =>
    state()({
      data: {
        big: Array.from({ length: size }, (_, id) => ({ id, tags: ['a', 'b'] })),
        small: { inner: { n: 0 } },
        top: 0,
      },
      on: {
        NESTED: () => ({
          data: (d) => {
            d.small.inner.n += 1
          },
        }),
      },
    })

  const makeEnv = (size) => {
    const sys = system({ clock: manualClock() })
    t.after(() => sys.close())
    const h = sys.start('s', makeState(size))
    return { sys, h }
  }

  const smallEnv = makeEnv(100)
  const largeEnv = makeEnv(100_000)

  const sends = 1_000
  const bench =
    ({ sys, h }) =>
    async () => {
      for (let i = 0; i < sends; i++) await sys.send(h, { type: 'NESTED' })
    }

  const { small, large, ratio } = await measureRatio(bench(smallEnv), bench(largeEnv))
  ok(
    ratio < 3,
    `nested draft edit beside 100,000 untouched objects (${large.toFixed(2)} ms) vs 100 (${small.toFixed(2)} ms): ratio ${ratio.toFixed(2)}x must be < 3x`,
  )

  // Structural proof: nested edit NEVER opens untouched sibling subtrees (0 Proxy traps on untouched branch)
  let untouchedTraps = 0
  const untouched = new Proxy(
    { deep: { arr: [1, 2, 3] } },
    {
      ownKeys(target) {
        untouchedTraps++
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target, key) {
        untouchedTraps++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const shared = { n: 1 }
  const input = { untouched, a: { ref: shared }, b: { ref: shared } }
  const delta = edited(input, (draft) => {
    draft.a.ref.n = 2
  })
  equal(untouchedTraps, 0, 'nested draft edit invokes zero traps on untouched sibling subtrees')
  equal(delta, { a: { ref: { n: 2 } } }, 'editing one place of a value reached twice changes that place alone')
  equal('b' in delta, false, 'the other alias is untouched and omitted from the delta')
  equal(shared.n, 1, 'original shared object is untouched')
})

// holds: door.draft-edits
// holds: door.draft-cost-follows-touched
test('editing one place of a value reached twice changes that place alone and matches a tree-copied plain model (decision 4)', async (t) => {
  const shared = { n: 1, nested: { label: 'a' } }
  const direct = edited({ a: { ref: shared }, b: { ref: shared } }, (draft) => {
    draft.a.ref.n = 2
    draft.a.ref.nested.label = 'b'
  })
  equal(direct, { a: { ref: { n: 2, nested: { label: 'b' } } } }, 'editing one path changes only that path')
  equal('b' in direct, false, 'sibling alias is untouched and omitted from the delta')
  equal(shared, { n: 1, nested: { label: 'a' } }, 'original shared object is unchanged')

  // End-to-end through system() with a state whose data reaches the same object from two fields
  const initShared = { count: 1 }
  const def = state()({
    data: { left: { box: initShared }, right: { box: initShared } },
    on: {
      BUMP_LEFT: () => ({
        data: (draft) => {
          draft.left.box.count += 1
        },
      }),
    },
  })
  const sys = system({ clock: manualClock() })
  t.after(() => sys.close())
  const h = sys.start('s', def)
  await sys.send(h, { type: 'BUMP_LEFT' })
  equal(sys.read(h)?.data.left.box.count, 2, 'edited path reflects the draft update')
  equal(sys.read(h)?.data.right.box.count, 1, 'un-edited alias keeps its previous value')

  // Seeded shared-graph parity against a tree-copied plain model (Decision 4)
  const rng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const treeCopy = (v) => {
    if (typeof v !== 'object' || v === null) return v
    if (Array.isArray(v)) return v.map(treeCopy)
    const out = {}
    for (const [k, val] of Object.entries(v)) out[k] = treeCopy(val)
    return out
  }
  const fields = ['a', 'b', 'c', 'd']
  for (let seed = 1; seed <= 200; seed++) {
    const next = rng(seed)
    const pick = (arr) => arr[Math.floor(next() * arr.length)]
    // Build a layered acyclic DAG with shared nodes across branches
    const leaves = Array.from({ length: 3 }, (_, i) => ({ v: i, list: [i, i + 1] }))
    const mid = Array.from({ length: 3 }, () => ({ x: pick(leaves), y: pick(leaves), n: Math.floor(next() * 5) }))
    const root = { a: pick(mid), b: pick(mid), c: pick(leaves), d: Math.floor(next() * 10) }
    const ops = Array.from({ length: 5 }, () => ({
      kind: Math.floor(next() * 4),
      k1: pick(fields),
      k2: pick(['x', 'y', 'n']),
      val: Math.floor(next() * 100),
    }))
    const apply = (d) => {
      for (const op of ops) {
        if (op.kind === 0) {
          d.a.x.v = op.val
        } else if (op.kind === 1) {
          d.b.y.list.push(op.val)
        } else if (op.kind === 2) {
          d.a[op.k2] = op.k2 === 'n' ? op.val : { v: op.val, list: [op.val] }
        } else {
          d.c.v = op.val
        }
      }
    }
    const model = treeCopy(root)
    apply(model)
    const gotDelta = edited(root, apply)
    const gotMerged = { ...root, ...gotDelta }
    equal(gotMerged, model, `seed ${seed}: draft matches tree-copied plain model across shared acyclic graph`)
  }
})
