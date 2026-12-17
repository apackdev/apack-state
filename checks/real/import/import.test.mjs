// One feature run whole: `feature.ts` through the public package, SQLite, a real clock, real promises, and Vue.
//
//   node --test checks/real/import/import.test.mjs
import { deepStrictEqual as equal, ok } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { createApp, effectScope, ref, watchEffect } from 'vue'
import { reference } from '../../../reference/index.ts'
import { state, system } from '../../../package/index.ts'
import { vueBinding } from '../../../package/vue.ts'
import { runtime } from '../../../runtime/index.ts'
import { clock, sqliteStore } from '../sqlite-store.mjs'
import { activity, documents } from './feature.ts'

const runners = [
  ['the reference', (options) => runtime(reference)(options)],
  ['core (package)', (options) => system(options)],
]

/** Starts the import feature on SQLite, a real temp directory, real promises, and a mounted Vue reader. */
const setupFeature = (t, makeSystem, { holdSync = false, readWrap } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'apack-state-import-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const store = sqliteStore({ holdSync })
  t.after(() => store.close())
  const defects = []
  const traces = []
  const sys = makeSystem({
    clock,
    store,
    onDefect: (defect) => void defects.push(defect.message),
    trace: (about, line) => void traces.push({ about, line }),
  })
  t.after(() => sys.close())
  const closed = []
  sys.onClose((why) => void closed.push(why))
  const saved = []
  const read = async (path, signal) => {
    const readNow = () => readFile(path, { encoding: 'utf8' })
    return readWrap === undefined ? readNow() : readWrap(readNow, path, signal)
  }
  const save = (doc) => {
    store.put(doc.id, doc)
    saved.push(doc)
  }
  const makeDocsDef = () => documents({ read, save })
  const docs = sys.start('documents', makeDocsDef())
  const other = sys.start('activity', activity)

  const app = createApp({ render: () => null })
  const { provide, useState } = vueBinding()
  provide(app, sys)
  const scope = effectScope()
  t.after(() => scope.stop())
  const views = []
  const bound = scope.run(() =>
    app.runWithContext(() => {
      const docState = useState('documents')
      watchEffect(() => void views.push(docState.state.value.data.document), { flush: 'sync' })
      return docState
    }),
  )

  const writeDoc = (name, text) => {
    const file = join(dir, name)
    writeFileSync(file, text, 'utf8')
    return file
  }

  return { sys, store, docs, other, defects, traces, saved, bound, closed, views, writeDoc, makeDocsDef }
}

/** A real deferred promise, used only to coordinate when a real file read finishes against a concurrent event or stop. */
const deferred = () => {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// holds: gate.host-asks-sync
for (const [name, makeSystem] of runners) {
  test(`${name}: an import succeeds, writes its row in SQLite, and answers only once durable`, async (t) => {
    const sawSaved = deferred()
    const ctx = setupFeature(t, makeSystem, { holdSync: true })
    const file = ctx.writeDoc('hello.txt', 'hello world')

    const originalPut = ctx.store.put
    ctx.store.put = (key, value) => {
      originalPut(key, value)
      sawSaved.resolve()
    }

    let answered = false
    let durableWhenAnswered = -1
    let committedWhenAnswered = -1
    const asked = ctx.sys.ask(ctx.docs, 'IMPORT', { path: file })
    const settled = asked.outcome.then((outcome) => {
      answered = true
      durableWhenAnswered = ctx.store.durable()
      committedWhenAnswered = ctx.store.committed()
      return outcome
    })

    // Once done has written and the step has committed, SQLite has not checkpointed yet: the answer must wait,
    // and the host has asked SQLite for a sync via Store.sync.
    await sawSaved.promise
    await turn()
    ok(ctx.store.committed() >= 1, 'the step committed its row to SQLite')
    ok(ctx.store.syncCount() >= 1, 'the host asked SQLite to sync via Store.sync')
    equal(ctx.store.durable() < ctx.store.committed(), true, 'SQLite did not self-checkpoint on a timer')
    equal(answered, false, 'the answer has not left while the store has not confirmed durability')
    ctx.store.flush()

    const outcome = await settled
    equal(outcome.ok, true, 'the import ask ends done')
    const expected = { id: 'doc-1', path: file, text: 'hello world', revision: 1 }
    equal(outcome.value, expected)
    ok(outcome.value === ctx.sys.read(ctx.docs).data.document)
    ok(outcome.value !== ctx.saved[0] && Object.isFrozen(outcome.value))
    ctx.saved[0].text = 'later'
    equal(outcome.value, expected)
    ok(
      durableWhenAnswered >= committedWhenAnswered && committedWhenAnswered >= 1,
      `answer left at durable=${durableWhenAnswered}, committed=${committedWhenAnswered}`,
    )
    equal(ctx.store.get('doc-1'), expected, 'the row is in SQLite')
    equal(ctx.defects, [], 'no defects')
  })

  test(`${name}: an import whose revision changed while work ran is refused naming the revision, writing no row`, async (t) => {
    const started = deferred()
    const release = deferred()
    const ctx = setupFeature(t, makeSystem, {
      readWrap: async (readNow) => {
        const text = await readNow()
        started.resolve()
        await release.promise
        return text
      },
    })
    const file = ctx.writeDoc('stale.txt', 'old contents')

    const asked = ctx.sys.ask(ctx.docs, 'IMPORT', { path: file })
    await started.promise
    await ctx.sys.send(ctx.docs, { type: 'BUMP_REVISION' })
    release.resolve()

    const outcome = await asked.outcome
    equal(outcome.ok, false, 'the stale import is refused')
    equal(outcome.failure.kind, 'stale-revision')
    equal(outcome.failure.expected, 0)
    equal(outcome.failure.current, 1)
    ok(
      outcome.failure.message.includes('revision 0') && outcome.failure.message.includes('1'),
      `refusal message names the revision: ${outcome.failure.message}`,
    )
    equal(ctx.saved, [], 'save was not called before the revision check')
    equal(ctx.store.get('doc-1'), undefined, 'no row was written for the refused import')
    equal(ctx.store.get('doc-2'), undefined, 'no row was written under the bumped revision either')
    equal(ctx.sys.read(ctx.docs)?.data.document, null, 'the document state stays empty')
    equal(ctx.defects, [], 'refusal is not a defect')
  })

  test(`${name}: a completion that lands after the system is stopped writes no row, leaves no output, and raises no defect`, async (t) => {
    const started = deferred()
    const release = deferred()
    const ctx = setupFeature(t, makeSystem, {
      readWrap: async (readNow) => {
        const text = await readNow()
        started.resolve()
        await release.promise
        return text
      },
    })
    const file = ctx.writeDoc('stopped.txt', 'arrives late')

    const asked = ctx.sys.ask(ctx.docs, 'IMPORT', { path: file })
    await started.promise

    const outputsAfterStop = []
    const stopPromise = ctx.sys.stop()

    const outcome = await asked.outcome
    equal(outcome.ok, false, 'the ask ends as a stop ends it')
    equal(outcome.failure.kind, 'abandoned')

    const unsub = ctx.sys.subscribe((refs) => outputsAfterStop.push(refs))
    release.resolve()
    const gaveUp = await stopPromise
    ok(gaveUp.length >= 1, 'stop records the in-flight import answer it gave up')
    await turn()
    ctx.store.flush()
    await ctx.sys.settled()
    unsub()

    equal(ctx.store.get('doc-1'), undefined, 'no row was written when the late work settled')
    equal(ctx.saved, [], 'save was never called')
    equal(outputsAfterStop, [], 'no output left after stop')
    equal(ctx.defects, [], 'stopping the system with in-flight work raises no defect')
  })

  test(`${name}: a Vue reader shows the accepted document and does not re-run on unrelated state or field changes`, async (t) => {
    const ctx = setupFeature(t, makeSystem)
    const file = ctx.writeDoc('vue.txt', 'shown in vue')

    const beforeRuns = ctx.views.length
    equal(ctx.bound.state.value.data.document, null, 'initially no document is shown')

    const outcome = await ctx.sys.ask(ctx.docs, 'IMPORT', { path: file }).outcome
    equal(outcome.ok, true)
    await ctx.sys.settled()

    equal(ctx.bound.state.value.data.document, {
      id: 'doc-1',
      path: file,
      text: 'shown in vue',
      revision: 1,
    })
    ok(ctx.views.length > beforeRuns, 'the Vue reader ran for the accepted document')

    const runsAfterAccept = ctx.views.length
    await ctx.sys.send(ctx.other, { type: 'TICK' })
    await ctx.sys.settled()
    equal(ctx.sys.read(ctx.other)?.data.ticks, 1, 'the unrelated state updated')
    equal(ctx.views.length, runsAfterAccept, 'the Vue reader did not re-run when another state changed')

    await ctx.bound.send({ type: 'BUMP_REVISION' })
    await ctx.sys.settled()
    equal(ctx.bound.state.value.data.revision, 2, 'the sibling field updated on the same state')
    equal(
      ctx.views.length,
      runsAfterAccept,
      'the Vue reader did not re-run when another field of the same state changed',
    )
    equal(ctx.defects, [], 'no defects')
  })

  test(`${name}: a commit SQLite refuses during import closes the system, ends the ask unconfirmed, and keeps the last accepted document in Vue`, async (t) => {
    let gate = undefined
    const ctx = setupFeature(t, makeSystem, {
      readWrap: async (readNow) => {
        const text = await readNow()
        if (gate !== undefined) {
          gate.started.resolve()
          await gate.release.promise
        }
        return text
      },
    })
    const firstFile = ctx.writeDoc('first.txt', 'accepted first')
    const firstOutcome = await ctx.sys.ask(ctx.docs, 'IMPORT', { path: firstFile }).outcome
    equal(firstOutcome.ok, true, 'first import succeeds before the fault')
    await ctx.sys.settled()
    const firstDoc = { id: 'doc-1', path: firstFile, text: 'accepted first', revision: 1 }
    equal(ctx.store.get('doc-1'), firstDoc, 'first row is in SQLite')
    equal(ctx.bound.state.value.data.document, firstDoc, 'Vue reader shows the first accepted document')

    gate = { started: deferred(), release: deferred() }
    const secondFile = ctx.writeDoc('second.txt', 'commit fails')
    const asked = ctx.sys.ask(ctx.docs, 'IMPORT', { path: secondFile })
    await gate.started.promise
    // Fail the commit of `done`'s step in SQLite on the second import.
    ctx.store.failNext({ when: 'before', mode: 'aborted', error: new Error('disk full') })
    gate.release.resolve()

    const outcome = await asked.outcome
    equal(outcome.ok, false, 'the second ask does not succeed when SQLite refuses the commit')
    equal(outcome.failure.kind, 'unconfirmed')
    equal(ctx.store.get('doc-1'), firstDoc, 'the first accepted row stays in SQLite')
    equal(ctx.store.get('doc-2'), undefined, 'no row was kept for the refused commit')
    equal(
      ctx.bound.state.value.data.document,
      firstDoc,
      'the Vue reader still shows the last accepted document after close',
    )
    equal(ctx.views.at(-1), firstDoc, 'closing the system did not blank the Vue reader')
    equal(ctx.closed.length, 1, 'onClose fired once with the reason')
    ok(
      ctx.closed[0].startsWith('aborted: ') && ctx.closed[0].includes('disk full'),
      `onClose names the close kind and store error: ${ctx.closed[0]}`,
    )
    equal(ctx.defects.length, 1, 'one defect reports the refused commit')
    ok(ctx.defects[0].includes('disk full'), `defect names the store error: ${ctx.defects[0]}`)
  })

  // holds: step.named-run
  test(`${name}: a click sent while SQLite holds a stop and restart reaches nothing, and reaches the new run once shown`, async (t) => {
    const ctx = setupFeature(t, makeSystem, { holdSync: true })
    const file = ctx.writeDoc('run1.txt', 'first run')
    const imported = ctx.sys.ask(ctx.docs, 'IMPORT', { path: file })
    // Wait until the import work has written its row, then flush so run 1 is durable and shown in Vue
    while (ctx.saved.length === 0) await turn()
    ctx.store.flush()
    const outcome = await imported.outcome
    equal(outcome.ok, true, 'first run import succeeded')
    await ctx.sys.settled()
    equal(ctx.bound.state.value.data.revision, 1, 'Vue shows run 1 at revision 1')
    equal(ctx.bound.state.value.data.document?.text, 'first run', 'Vue shows run 1 document')

    // Write a row in SQLite without checkpointing so the durability gate holds the upcoming stop + restart
    const gateHold = state()({
      data: {},
      on: {
        HOLD: () => {
          ctx.store.put('gate-hold', 1)
        },
      },
    })
    const holder = ctx.sys.start('gate-hold', gateHold)
    const holdSend = ctx.sys.send(holder, { type: 'HOLD' })
    const stopP = ctx.sys.stop(ctx.docs)
    ctx.sys.start('documents', ctx.makeDocsDef())

    // Gate is held: Vue still shows run 1 (revision 1, doc-1), while committed config already runs run 2 (revision 0)
    equal(ctx.bound.state.value.data.revision, 1, 'Vue still shows run 1 while restart is held at the gate')
    equal(ctx.bound.state.value.data.document?.text, 'first run', 'Vue still shows run 1 document before flush')

    // User clicks BUMP_REVISION on what Vue is showing (run 1): must NOT reach run 2
    const staleClick = ctx.bound.send({ type: 'BUMP_REVISION' })

    // Checkpoint SQLite so the held stop, restart, and ignored click leave the gate
    ctx.store.flush()
    await holdSend
    await stopP
    await staleClick
    await ctx.sys.settled()

    equal(ctx.bound.state.value.data.document, null, 'Vue now shows run 2 with no document')
    equal(ctx.bound.state.value.data.revision, 0, 'stale click against run 1 did not increment run 2')
    ok(
      ctx.traces.some(
        (tr) => tr.about === 'ignored' && tr.line === 'documents: the run named for BUMP_REVISION has ended',
      ),
      'kernel traced the stale click as an ended run',
    )

    // Clicking again now that run 2 is shown reaches run 2
    await ctx.bound.send({ type: 'BUMP_REVISION' })
    equal(ctx.bound.state.value.data.revision, 1, 'click after run 2 is shown increments run 2')
    equal(ctx.defects, [], 'no defects')
  })

  // holds: step.named-run
  test(`${name}: SQLite binding cases for keyed-child restart, never-shown reader, and moving source`, async (t) => {
    const store = sqliteStore({ holdSync: true })
    t.after(() => store.close())
    const defects = []
    const traces = []
    const sys = makeSystem({
      clock,
      store,
      onDefect: (defect) => void defects.push(defect.message),
      trace: (about, line) => void traces.push({ about, line }),
    })
    t.after(() => sys.close())

    const app = createApp({ render: () => null })
    const { provide, useState } = vueBinding()
    provide(app, sys)
    const mount = (read) => {
      const scope = effectScope()
      t.after(() => scope.stop())
      const got = scope.run(() => app.runWithContext(read))
      return { got, scope }
    }

    const itemDef = state()({
      data: { n: 0 },
      on: {
        INC: (_e, { data }) => {
          store.put(`inc-${data.n + 1}`, data.n + 1)
          return { data: { n: data.n + 1 } }
        },
      },
    })
    const parentDef = state()({
      data: { keys: ['k1'] },
      starts: (start) => ({ item: start({ each: 'keys', state: itemDef }) }),
      on: {
        KEYS: (e) => {
          store.put('keys', e.keys)
          return { data: { keys: e.keys } }
        },
      },
    })

    // 1. Keyed-child restart held by SQLite: stale click against run 1 is ignored, click after flush reaches run 2
    const ph = sys.start('parent', parentDef)
    store.flush()
    await sys.settled()
    const pMounted = mount(() => useState('parent'))
    const k1Mounted = mount(() => useState(() => pMounted.got.child('item', 'k1')))
    equal(k1Mounted.got.state.value?.data.n, 0, 'keyed child k1 is shown at n=0')

    const dropK1 = sys.send(ph, { type: 'KEYS', keys: [] })
    const addK1 = sys.send(ph, { type: 'KEYS', keys: ['k1'] })
    // SQLite has not checkpointed: Vue still shows k1 run 1 while committed config already runs k1 run 2
    const staleK1 = k1Mounted.got.send({ type: 'INC' })
    store.flush()
    await Promise.all([dropK1, addK1, staleK1, sys.settled()])
    equal(k1Mounted.got.state.value?.data.n, 0, 'stale click against keyed child run 1 did not increment run 2')
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line === 'parent/item/k1: the run named for INC has ended'),
      'SQLite keyed-child stale click emitted ended-run trace',
    )
    const freshK1Click = k1Mounted.got.send({ type: 'INC' })
    store.flush()
    await freshK1Click
    equal(k1Mounted.got.state.value?.data.n, 1, 'click after flush reaches keyed child run 2')

    // 2. Never-shown reader on SQLite (with an earlier reader still mounted remembering run 2) sends by place
    const stopFresh = sys.send(ph, { type: 'KEYS', keys: [] })
    store.flush()
    await stopFresh
    equal(k1Mounted.got.state.value, undefined, 'k1 is stopped and k1Mounted stays mounted remembering run 2')
    const neverShown = mount(() => useState(() => pMounted.got.child('item', 'k1')))
    equal(neverShown.got.state.value, undefined, 'second reader mounted while k1 is stopped')

    const restartK1 = sys.send(ph, { type: 'KEYS', keys: ['k1'] })
    const byPlaceClick = neverShown.got.send({ type: 'INC' })
    const oldReaderClick = k1Mounted.got.send({ type: 'INC' })
    store.flush()
    await Promise.all([restartK1, byPlaceClick, oldReaderClick, sys.settled()])
    equal(
      neverShown.got.state.value?.data.n,
      1,
      'never-shown reader on SQLite sends by place and reaches run 3 while still-mounted old reader click is ignored',
    )
    neverShown.scope.stop()

    // 3. Moving source on SQLite switches from A to B and names B's run (never A's run paired with B)
    const ha = sys.start('addrA', itemDef)
    const hb = sys.start('addrB', itemDef)
    store.flush()
    await sys.settled()
    const which = ref('a')
    const moved = mount(() => useState(() => (which.value === 'a' ? ha : hb)))
    const incA = moved.got.send({ type: 'INC' })
    store.flush()
    await incA
    equal(sys.read(ha)?.data.n, 1, 'initial click reaches addrA on SQLite')

    which.value = 'b'
    const incB = moved.got.send({ type: 'INC' })
    store.flush()
    await incB
    equal(sys.read(ha)?.data.n, 1, 'moving source to B leaves A untouched')
    equal(sys.read(hb)?.data.n, 1, 'moving source to B sends B’s run and increments B on SQLite')

    // Now hold a stop+restart of B in SQLite (via a write step) and click while B run 1 is still shown
    const holdStep = sys.send(ha, { type: 'INC' })
    const stopB = sys.stop(hb)
    sys.start('addrB', itemDef)
    const staleB = moved.got.send({ type: 'INC' })
    store.flush()
    await Promise.all([holdStep, stopB, staleB, sys.settled()])
    equal(sys.read(hb)?.data.n, 0, 'stale click against moved target B run 1 did not touch B run 2 on SQLite')
    ok(
      traces.some((tr) => tr.about === 'ignored' && tr.line === 'addrB: the run named for INC has ended'),
      'SQLite moved-target stale click emitted ended-run trace',
    )
    equal(defects, [], 'zero defects across SQLite named-run binding scenarios')
  })
}

// holds: gate.host-asks-sync
test('sqliteStore.sync(upTo) caps durable at asked upTo (not commit at resolve time) and ignores non-finite upTo', async (t) => {
  const store = sqliteStore()
  t.after(() => store.close())
  const told = []
  store.watch({
    durable: (upTo) => void told.push(upTo),
    lost: () => {},
  })
  const e1 = store.step((unit) => unit(() => store.put('a', 1)))
  equal(e1, { kind: 'committed', commit: 1 })
  // Ask sync(1) (queues microtask), then commit step 2 BEFORE that microtask runs
  store.sync(1)
  const e2 = store.step((unit) => unit(() => store.put('b', 2)))
  equal(e2, { kind: 'committed', commit: 2 })
  await Promise.resolve()
  equal(store.durable(), 1, 'sync(1) caps durable at 1 even though commit 2 landed before checkpoint ran')
  equal(told, [1])

  // Calling sync(2) when commit 3 is already committed still caps at asked upTo=2 (never commit=3)
  const e3 = store.step((unit) => unit(() => store.put('c', 3)))
  equal(e3, { kind: 'committed', commit: 3 })
  store.sync(2)
  await Promise.resolve()
  equal(store.durable(), 2, 'sync(2) while commit is already 3 caps durable at asked upTo=2')
  equal(told, [1, 2])

  // Non-finite upTo falls back safely to finite commit rather than corrupting durable to NaN
  store.sync(Number.NaN)
  await Promise.resolve()
  equal(Number.isFinite(store.durable()), true, 'sync(NaN) never corrupts durable to NaN')
  equal(store.durable(), 3)
  equal(told, [1, 2, 3])

  // Stale queued microtask checkpoint(4) after flush() already reached 5 must NOT regress durable from 5 to 4
  const e4 = store.step((unit) => unit(() => store.put('d', 4)))
  equal(e4, { kind: 'committed', commit: 4 })
  store.sync(4)
  const e5 = store.step((unit) => unit(() => store.put('e', 5)))
  equal(e5, { kind: 'committed', commit: 5 })
  store.flush()
  equal(store.durable(), 5)
  await Promise.resolve()
  equal(store.durable(), 5, 'stale microtask checkpoint(4) must not regress durable below 5')
  equal(told, [1, 2, 3, 5], 'stale microtask checkpoint(4) must not re-notify watch.durable(4)')

  // Syncing at already-durable commit 5 must NOT emit a duplicate watch.durable(5) notification
  store.sync(5)
  await Promise.resolve()
  equal(told, [1, 2, 3, 5], 'sync(5) when already durable at 5 emits no duplicate notification')

  // Syncing past committed (999 > 5) clamps durable to committed 5 (never exceeds committed)
  store.sync(999)
  await Promise.resolve()
  equal(store.durable(), 5, 'sync(999) clamps durable to committed 5')
  equal(told, [1, 2, 3, 5], 'sync(999) emits no notification above committed 5')

  // Closing the store while a sync() microtask is still queued is a clean no-op (never throws on closed db)
  const store2 = sqliteStore()
  const e6 = store2.step((unit) => unit(() => store2.put('f', 6)))
  equal(e6, { kind: 'committed', commit: 1 })
  store2.sync(1)
  store2.close()
  await Promise.resolve()
})
