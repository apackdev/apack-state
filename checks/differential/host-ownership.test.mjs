// The first handover can precede a step, a frame, store callbacks and publication.
import { deepStrictEqual as equal, match, notEqual, ok, strictEqual as same } from 'node:assert/strict'
import { test } from 'node:test'
import { define, given } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { reference } from '../../reference/index.ts'

const store = {
  watermark: false,
  step: (run) => (run((unit) => unit()), { kind: 'committed', commit: 0 }),
  committed: () => 0,
  durable: () => 0,
  watch: () => () => {},
}
const clock = { now: () => 0, after: () => () => {} }
const make = (kernel, ports) => host({ kernel, store, clock, ...ports })

const heldSteps = () => {
  let committed = 0,
    durable = 0,
    report
  return {
    store: {
      watermark: true,
      step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++committed }),
      committed: () => committed,
      durable: () => durable,
      watch: (told) => {
        report = told
        return () => {}
      },
    },
    release: (through = committed) => report.durable((durable = through)),
    lose: () => report.lost(durable, 'lost pending cancellation'),
  }
}

const duringPublication = (h, run) => {
  const off = h.subscribe(() => {
    off()
    run()
  })
  h.start('trigger', define({}))
  equal(h.faults, [])
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  // holds: held.operation-owner
  test(name + ': the host owns a late acquire when its port throws after entry', async (t) => {
    const pending = Promise.withResolvers()
    const handle = {}
    const returned = []
    const fault = new Error('after invocation')
    let late
    const h = make(kernel, {
      calls(kind, _id, job, landed) {
        const value = job()
        if (kind === 'acquire') {
          late = async () => landed({ ok: true, value: await value })
          throw fault
        }
        landed({ ok: true, value })
      },
    })
    t.after(() => h.close('done'))
    h.start(
      's',
      define({
        holds: {
          h: {
            acquire: () => pending.promise,
            release: (value) => void returned.push(value),
          },
        },
      }),
    )
    pending.resolve(handle)
    await late()
    await h.settled()
    equal(h.faults, [fault])
    equal(returned.length, 1)
    same(returned[0], handle)
  })

  for (const key of ['from', 'progress', 'caused', 'run', 'delivery'])
    for (const sameName of [true, false])
      test(
        name + ': reentry while reading ' + key + ' reserves the outer ask first, same name=' + sameName,
        async (t) => {
          const held = heldSteps()
          const h = make(kernel, { store: held.store })
          t.after(() => h.close('done'))
          const seen = []
          h.start(
            's',
            define({
              answers: {
                GO: (n) => {
                  seen.push(n)
                  return n
                },
              },
            }),
          )
          held.release()
          let nested
          let reads = 0
          const options = Object.defineProperty({ from: 'u' }, key, {
            get() {
              reads++
              nested ??= h.ask('s', 'GO', 2, { from: sameName ? 'u' : 'v' })
              return key === 'from' ? 'u' : undefined
            },
          })
          const first = h.ask('s', 'GO', 1, options)
          held.release()
          await h.settled()
          equal([seen, reads], [sameName ? [1] : [1, 2], 1])
          equal(await first.outcome, { ok: true, value: 1 })
          if (sameName) equal((await nested.outcome).failure?.kind, 'unavailable')
          else equal(await nested.outcome, { ok: true, value: 2 })
          const again = h.ask('s', 'GO', 3, { from: 'u' })
          held.release()
          equal(await again.outcome, { ok: true, value: 3 })
        },
      )

  test(name + ': a throwing ask option cannot strand the next ask', async (t) => {
    const h = make(kernel)
    t.after(() => h.close('done'))
    h.start('s', define({ answers: { GO: (n) => n } }))
    let nested
    const failed = h.ask('s', 'GO', 1, {
      from: 'u',
      get run() {
        nested = h.ask('s', 'GO', 2, { from: 'u' })
        throw new Error('bad run')
      },
    })
    equal(await failed.outcome.catch((e) => e.message), 'bad run')
    equal(await nested.outcome, { ok: true, value: 2 })
    equal(await h.ask('s', 'GO', 3, { from: 'u' }).outcome, { ok: true, value: 3 })
  })

  test(name + ': starts, events, asks, raw inputs and ties are observed before a busy turn returns', async () => {
    const seen = []
    const origins = []
    const h = make(kernel, { outside: { log: (_step, from) => from && origins.push(from) } })
    const state = define({
      data: { first: given },
      on: { SEE: ({ n }, { data }) => void seen.push([data.first.n, n]) },
      answers: { SEE: (args) => args },
    })
    const starts = []
    let first, second, reply
    const data = { n: 1 }
    const cause = { system: 'app', step: 1 }
    duringPublication(h, () => {
      h.start('s', state, { first: data }, undefined, (ok) => starts.push(ok))
      data.n = 2
      first = h.send('s', { type: 'SEE', n: data.n }, cause)
      cause.step++
      const raw = { kind: 'event', to: 's', event: { type: 'SEE', n: 3 } }
      h.input(raw)
      raw.to = 'missing'
      raw.event.n = 30
      data.n = 4
      reply = h.ask('s', 'SEE', data, { caused: cause }).outcome
      cause.step++
      data.n = 5
      const { proxy, revoke } = Proxy.revocable({ type: 'SEE', n: 5 }, {})
      second = h.send('s', proxy)
      revoke()
    })
    const [result] = await Promise.all([reply, first, second])
    equal(starts, [true])
    equal(seen, [
      [1, 2],
      [1, 3],
      [1, 5],
    ])
    equal(result, { ok: true, value: { n: 4 } })
    equal(
      origins.map((o) => o.step),
      [1, 2],
    )
    ok(origins.every(Object.isFrozen))
    ok(Object.isFrozen(result.value))
    notEqual(result.value, data)
    equal(data.n, 5)
  })

  test(
    name + ': a refused capture retains its first path, settles the ask and leaves earlier children unchanged',
    async () => {
      const defects = []
      const h = make(kernel, { outside: { defect: (d) => defects.push(d.message) } })
      const received = []
      h.start('s', define({ on: { SEE: (e) => void received.push(e.item) }, answers: { SAVE: () => 'bad' } }))
      const item = { n: 0 }
      const failure = { item, bad: [new Map()] }
      let result,
        last,
        visits = 0
      duringPublication(h, () => {
        h.send('s', { type: 'SEE', item })
        item.n++
        result = h.ask('s', 'SAVE', failure).outcome
        failure.bad = []
        const invalid = new Proxy(
          {},
          {
            ownKeys() {
              if (++visits === 1) throw Error('first read')
              return []
            },
          },
        )
        h.send('s', { type: 'SEE', item: invalid })
        item.n--
        last = h.send('s', { type: 'SEE', item })
      })
      await last
      equal((await result).failure.kind, 'failed')
      match((await result).failure.message, /args\.bad\[0\].*Map/)
      equal(visits, 1)
      equal(defects.length, 2)
      match(defects[1], /event\.item/)
      equal(received, [{ n: 0 }, { n: 0 }])
      same(received[0], received[1])
    },
  )

  test(name + ': raw envelopes never invoke accessors, even to reserve an ask', () => {
    const defects = []
    let reads = 0
    const h = make(kernel, { outside: { defect: (d) => defects.push(d.message) } })
    for (const key of ['kind', 'from', 'args']) {
      const raw = { kind: 'ask', to: 's', from: 'open', name: 'READ', args: {} }
      Object.defineProperty(raw, key, { get: () => ++reads })
      h.input(raw)
    }
    equal(reads, 0)
    equal(defects.length, 3)
    for (const message of defects) match(message, /getter/)
    h.input({ kind: 'ask', to: 's', from: 'open', name: 'READ', args: {} })
  })

  test(name + ': a raw envelope refuses a failing trap once, and a malformed ask holds no name', () => {
    const defects = []
    const h = make(kernel, { outside: { defect: ({ message }) => defects.push(message) } })
    let reads = 0
    const valid = { kind: 'ask', from: 'test', to: 's', name: 'HELLO', args: undefined }
    const broken = new Proxy(valid, {
      ownKeys(target) {
        if (++reads === 1) throw Error('keys unavailable')
        return Reflect.ownKeys(target)
      },
    })
    duringPublication(h, () => {
      h.input(broken)
      h.input({ ...valid, to: 0 })
      h.input(valid)
    })
    equal(reads, 1)
    equal(defects.length, 2)
    match(defects[0], /could not be read.*keys unavailable/)
    match(defects[1], /whose to is 0/)
  })

  test(name + ': refusing a raw envelope leaves the payload unread and its last snapshot current', () => {
    const defects = [],
      seen = []
    const h = make(kernel, { outside: { defect: (d) => defects.push(d.message) } })
    let observations = 0
    const item = new Proxy(
      { n: 0 },
      {
        ownKeys(target) {
          observations++
          return Reflect.ownKeys(target)
        },
      },
    )
    const event = { type: 'SEE', item }
    const outcome = { ok: true, value: item }
    h.start('s', define({ on: { SEE: (e) => void seen.push(e.item) } }))
    const malformed = [
      { kind: 'event', to: 0, event },
      { kind: 'ask', to: 's', from: 'me', name: 'SAVE', root: false, args: item },
      { kind: 'start', ref: 's', owner: 0, given: { item } },
      { kind: 'progress', work: 'bad', updates: [item] },
      { kind: 'progress', work: 2, updates: item },
      { kind: 'view', follow: 'bad', rows: item },
      { kind: 'reported', hold: 'bad', event },
      { kind: 'settled', work: 'bad', outcome },
      { kind: 'acquired', hold: 'bad', outcome },
      { kind: 'released', hold: 'bad', outcome },
    ]
    duringPublication(h, () => {
      h.input({ kind: 'event', to: 's', event })
      item.n++
      for (const bad of malformed) h.input(bad)
      item.n--
      h.input({ kind: 'event', to: 's', event })
    })
    equal(defects.length, malformed.length)
    equal(observations, 2)
    equal(seen.length, 2)
    same(seen[0], seen[1])
  })

  for (const action of ['deliver', 'reject', 'close', 'stop']) {
    test(name + ': a nested send inside capture reserves its own turn, outer ' + action, async () => {
      const seen = []
      const defects = []
      const h = make(kernel, { outside: { defect: (d) => defects.push(d.message) } })
      h.start('s', define({ on: { SEE: (e) => void seen.push(e) } }))
      let nested,
        stopped,
        entered = false
      const item = new Proxy(
        { n: 1 },
        {
          ownKeys(target) {
            if (!entered) {
              entered = true
              const event = { type: 'SEE', position: 'inner', item }
              nested = h.send('s', event)
              event.position = 'too late'
              if (action === 'close') h.close('done')
              if (action === 'stop') stopped = h.stop()
            }
            return Reflect.ownKeys(target)
          },
        },
      )
      await h.send('s', { type: 'SEE', position: 'outer', item, extra: action === 'reject' ? new Map() : 1 })
      await Promise.all([nested, stopped])
      equal(
        seen.map((e) => e.position),
        action === 'reject' ? ['inner'] : ['outer', 'inner'],
      )
      if (seen.length > 1) same(seen[0].item, seen[1].item)
      equal(defects.length, Number(action === 'reject'))
      equal(h.closed(), action === 'close')
      if (action === 'stop') same(h.read('s'), undefined)
    })
  }

  for (const where of ['input', 'handler']) {
    test(name + ': nested observations during ' + where + ' resolve in admission order, not return order', async () => {
      const h = make(kernel)
      const item = { n: 0 }
      const seen = []
      const send = (level) => h.send('s', { type: 'SEE', item, nested: descend(level) })
      // The item is read before the next trap. A third handover finishes before the second one does.
      const descend = (n) =>
        n === 2
          ? {}
          : new Proxy(
              {},
              {
                ownKeys() {
                  item.n++
                  send(n + 1)
                  item.n--
                  return []
                },
              },
            )
      h.start(
        's',
        define({
          on: { SEE: (event) => void seen.push(event.item) },
          answers: { READ: () => ({ item, nested: descend(0) }) },
        }),
      )
      await send(2)
      if (where === 'input') await send(0)
      else {
        const result = await h.ask('s', 'READ').outcome
        seen.splice(1, 0, result.value.item)
      }
      item.n = 2
      await send(2)
      equal(
        seen.map((x) => x.n),
        [0, 0, 1, 2, 2],
      )
      same(seen[0], seen[1])
      same(seen[3], seen[4])
    })
  }

  test(name + ': a handler and a reentrant send use one history even across the store verdict', async () => {
    let h,
      entered = false,
      fromHandler,
      fromStore
    const seen = []
    const item = new Proxy(
      { n: 1 },
      {
        ownKeys(target) {
          if (!entered) {
            entered = true
            fromHandler = h.send('s', { type: 'SEE', item })
          }
          return Reflect.ownKeys(target)
        },
      },
    )
    h = make(kernel, {
      store: {
        ...store,
        step(run) {
          const result = store.step(run)
          if (entered && !fromStore) fromStore = h.send('s', { type: 'SEE', item })
          return result
        },
      },
    })
    h.start(
      's',
      define({
        data: { item: null },
        on: {
          STORE: () => ({ data: { item } }),
          SEE: (e, { data }) => void seen.push(e.item === data.item),
        },
      }),
    )
    await h.send('s', { type: 'STORE' })
    await Promise.all([fromHandler, fromStore])
    equal(seen, [true, true])
    notEqual(h.read('s').data.item, item)
  })

  for (const mode of ['unbatched', 'one frame', 'separate frames', 'synchronous frame', 'throwing frame']) {
    test(name + ': each work report captures a reusable object, ' + mode, async () => {
      let frame
      const seen = []
      const update = { n: 0 }
      const h = make(kernel, {
        frame:
          mode === 'unbatched'
            ? undefined
            : (flush) => {
                if (mode === 'throwing frame') throw Error('no frame')
                if (mode === 'synchronous frame') flush()
                else frame = flush
              },
      })
      h.start(
        's',
        define({
          answers: {
            SAVE: {
              work: async (_, { progress }) => {
                for (let i = 1; i <= 3; i++) {
                  update.n = i
                  progress(update)
                  if (mode === 'separate frames') frame()
                  await Promise.resolve()
                }
                update.n = 4
                return 'ok'
              },
              done: (result) => (result.ok ? result.value : 'failed'),
            },
          },
        }),
      )
      const ask = h.ask('s', 'SAVE', {}, { progress: (items) => seen.push(items) })
      equal(await ask.outcome, { ok: true, value: 'ok' })
      equal(
        seen.map((items) => items.map((v) => v.n)),
        mode === 'one frame' ? [[1, 2, 3]] : [[1], [2], [3]],
      )
      ok(seen.flat().every(Object.isFrozen))
      equal(update.n, 4)
      frame?.()
      equal(seen.flat().length, 3)
    })
  }

  test(name + ': a sync work result cannot be revoked or repaired before delivery', async () => {
    const h = make(kernel)
    let walks = 0
    const gets = []
    const { proxy, revoke } = Proxy.revocable(
      { n: 1 },
      {
        ownKeys: (target) => (++walks, Reflect.ownKeys(target)),
        get: (target, key) => (gets.push(key), Reflect.get(target, key)),
      },
    )
    const broken = { bad: new Map() }
    const done = (o) => (o.ok ? o.value : o.failure.message)
    h.start('s', define({ answers: { GOOD: { work: () => proxy, done }, BAD: { work: () => broken, done } } }))
    const good = h.ask('s', 'GOOD').outcome
    revoke()
    const bad = h.ask('s', 'BAD').outcome
    broken.bad = 1
    equal(await good, { ok: true, value: { n: 1 } })
    equal(walks, 1)
    equal(gets, ['then'])
    match((await bad).value, /outcome\.value\.bad.*Map/)
    equal(h.faults, [])
  })

  test(name + ': the default scheduler still awaits work and reads a thenable method once', async () => {
    const h = make(kernel)
    const pending = Promise.withResolvers()
    let reads = 0
    // oxlint-disable-next-line unicorn/no-thenable -- detect a second read during assimilation
    const thenable = Object.defineProperty({}, 'then', {
      get() {
        if (++reads !== 1) throw Error('second read')
        return function (resolve) {
          resolve(this === thenable ? pending.promise : 'wrong receiver')
        }
      },
    })
    const done = (o) => (o.ok ? o.value : o.failure.message)
    h.start('s', define({ answers: { P: { work: () => pending.promise, done }, T: { work: () => thenable, done } } }))
    const p = h.ask('s', 'P').outcome
    const q = h.ask('s', 'T').outcome
    const result = { n: 1 }
    await Promise.resolve()
    result.n++
    pending.resolve(result)
    for (const answer of [p, q]) equal(await answer, { ok: true, value: { n: 2 } })
    equal(reads, 1)
    equal(h.faults, [])
  })

  test(name + ': native work promises and subclasses keep Promise.resolve timing', async () => {
    const h = make(kernel)
    class Other extends Promise {}
    const answer = (Type) => ({
      work: () => {
        const value = { n: 1 }
        const result = Type.resolve(value)
        queueMicrotask(() => queueMicrotask(() => value.n++))
        return result
      },
      done: (outcome) => outcome.value,
    })
    h.start('s', define({ answers: { DIRECT: answer(Promise), SUBCLASS: answer(Other) } }))
    equal(await h.ask('s', 'DIRECT').outcome, { ok: true, value: { n: 1 } })
    equal(await h.ask('s', 'SUBCLASS').outcome, { ok: true, value: { n: 2 } })
    equal(h.faults, [])
  })

  test(name + ': work is captured at landing before a pending progress callback can edit it', async () => {
    let land
    const h = make(kernel, {
      frame: () => {},
      calls: (_what, _id, job, landed) => {
        job()
        land = landed
      },
    })
    const result = { n: 1 }
    h.start(
      's',
      define({
        answers: { SAVE: { work: (_, { progress }) => progress(1), done: (outcome) => outcome.value } },
      }),
    )
    const ask = h.ask(
      's',
      'SAVE',
      {},
      {
        progress: () => {
          result.n++
        },
      },
    )
    land({ ok: true, value: result })
    land({ ok: true, value: { n: 3 } })
    equal(await ask.outcome, { ok: true, value: { n: 1 } })
    equal(result.n, 2)
    equal(h.faults, [])
  })

  // holds: work.progress-in-order
  for (const framed of [false, true])
    for (const cancel of ['stop', 'gone'])
      test(`${name}: progress behind a watermark can cancel before settlement (${cancel}, framed=${framed})`, async () => {
        const held = heldSteps()
        const seen = []
        const h = make(kernel, {
          store: held.store,
          frame: framed ? () => {} : undefined,
          watch: {
            stepped: ({ input }) => {
              if (input.kind === 'settled') seen.push('settled')
            },
          },
        })
        h.start(
          's',
          define({
            answers: {
              SAVE: {
                work: (_, { signal, progress }) => {
                  signal.addEventListener('abort', () => seen.push('abort'))
                  progress(1)
                  return 42
                },
                done: (outcome) => {
                  seen.push('done')
                  return outcome.value
                },
              },
            },
          }),
        )
        const ask = h.ask(
          's',
          'SAVE',
          {},
          {
            progress: () => {
              seen.push('progress')
              if (cancel === 'stop') h.stop('s')
              else ask.gone()
            },
          },
        )
        held.release() // launch
        await Promise.resolve()
        equal(seen, [])
        held.release() // progress
        equal(seen, ['progress'])
        held.release() // cancellation
        equal(seen, cancel === 'stop' ? ['progress', 'abort', 'settled'] : ['progress', 'abort', 'done', 'settled'])
        held.release() // any effects from settlement
        same((await ask.outcome).failure.kind, cancel === 'stop' ? 'abandoned' : 'gone')
        await h.settled()
      })

  for (const cancel of [false, true])
    test(`${name}: a later raw progress input keeps a held settlement (cancel=${cancel})`, async () => {
      const held = heldSteps()
      const seen = []
      let work
      const h = make(kernel, {
        store: held.store,
        watch: {
          leaves: (o) => {
            if (o.kind === 'launch') work = o.work
          },
        },
      })
      h.start(
        's',
        define({
          answers: {
            SAVE: {
              work: (_, { progress, signal }) => {
                signal.addEventListener('abort', () => seen.push('abort'))
                progress(1)
                return 42
              },
              done: (outcome) => {
                seen.push('done')
                return outcome.value
              },
            },
          },
        }),
      )
      const ask = h.ask(
        's',
        'SAVE',
        {},
        {
          progress: (updates) => {
            seen.push(...updates)
            if (cancel && updates[0] === 2) ask.gone()
          },
        },
      )
      held.release() // launch
      await Promise.resolve() // land while the first update is held
      h.input({ kind: 'progress', work, updates: [2] })
      held.release()
      equal(seen, cancel ? [1, 2] : [1, 2, 'done'])
      held.release()
      if (cancel) {
        equal(seen, [1, 2, 'abort', 'done'])
        same((await ask.outcome).failure.kind, 'gone')
        held.release()
      } else equal(await ask.outcome, { ok: true, value: 42 })
      await h.settled()
    })

  for (const frame of [true, false])
    for (const delayed of [false, 'release', 'lost'])
      test(`${name}: progress can abort landed work (frame=${frame}, delayed=${delayed})`, async () => {
        const held = delayed && heldSteps()
        let signal,
          id,
          aborts = 0
        const h = make(kernel, {
          frame: frame ? () => {} : undefined,
          store: held ? held.store : store,
          watch: {
            leaves: (o) => {
              if (o.kind === 'launch') id = o.work
            },
          },
        })
        h.start(
          's',
          define({
            initial: 'a',
            states: {
              a: {
                run: {
                  work: (_, ctx) => {
                    signal = ctx.signal
                    signal.addEventListener('abort', () => aborts++)
                    ctx.progress(1)
                    return 42
                  },
                  progress: () => ({ at: 'b' }),
                },
              },
              b: {},
            },
          }),
        )
        if (held) held.release()
        // Allow the result to land before the step that cancelled the work can leave.
        await Promise.resolve()
        if (held) {
          same(signal.aborted, false)
          same(h.signal(id), undefined)
          if (delayed === 'lost') held.lose()
          else {
            held.release() // progress drops the work and the abort leaves
            same(signal.aborted, true)
            same(h.idle(), false)
            held.release() // only now can the settlement commit and leave
          }
        }
        await h.settled()
        if (delayed === 'lost') ok(h.closed())
        else same(h.read('s').at, 'b')
        same(signal.aborted, true)
        same(aborts, 1)
        same(h.signal(id), undefined)
        h.close('done')
        same(aborts, 1)
      })

  for (const kind of ['work', 'acquire'])
    for (const early of [false, true])
      for (const verdict of ['release', 'lose'])
        test(`${name}: ${kind} lands before EXIT leaves (launched before EXIT=${early}, ${verdict})`, async () => {
          const held = heldSteps()
          let aborts = 0,
            releases = 0
          const job = (_, { signal }) => {
            signal.addEventListener('abort', () => aborts++)
            return 42
          }
          const active =
            kind === 'work'
              ? { run: { work: job } }
              : {
                  holds: {
                    file: {
                      acquire: job,
                      release: () => {
                        releases++
                      },
                    },
                  },
                }
          const h = make(kernel, { store: held.store })
          h.start(
            's',
            define({
              initial: 'a',
              states: { a: { ...active, on: { EXIT: () => ({ at: 'b' }) } }, b: {} },
            }),
          )
          if (early) held.release(1)
          h.send('s', { type: 'EXIT' })
          if (!early) held.release(1)
          await Promise.resolve()
          same(aborts, 0)
          held[verdict]()
          if (verdict === 'release') {
            await Promise.resolve()
            held.release()
          }
          await h.settled()
          same(aborts, kind === 'work' ? 1 : 0)
          same(releases, kind === 'acquire' ? 1 : 0)
          equal(h.faults, [])
        })

  test(name + ': a normal settlement frees its signal without cancelling it', async () => {
    let signal, id, visible
    const h = make(kernel, {
      frame: () => {},
      calls: (_what, work, job, landed) => {
        id = work
        landed({ ok: true, value: job() })
        visible = h.signal(work)
      },
    })
    h.start(
      's',
      define({
        answers: {
          SAVE: {
            work: (_, ctx) => {
              signal = ctx.signal
              ctx.progress(1)
              return 42
            },
            done: (o) => o.value,
          },
        },
      }),
    )
    equal(await h.ask('s', 'SAVE').outcome, { ok: true, value: 42 })
    same(visible, undefined)
    same(h.signal(id), undefined)
    h.close('done')
    same(signal.aborted, false)
  })

  test(name + ': a scheduler can inherit the status, result and error of work', async () => {
    let reads = 0
    const h = make(kernel, {
      calls: (_what, _id, job, landed) => {
        const value = job()
        const fields = value ? { ok: true, value } : { ok: false, error: Error('refused') }
        landed(
          new Proxy(Object.create(fields), {
            getPrototypeOf: () => {
              reads++
              return fields
            },
            get() {
              throw Error('read the envelope')
            },
          }),
        )
      },
    })
    h.start(
      's',
      define({ answers: { SAVE: { work: (item) => item, done: (o) => (o.ok ? o.value : o.failure.message) } } }),
    )
    equal(await h.ask('s', 'SAVE', 'value').outcome, { ok: true, value: 'value' })
    equal(await h.ask('s', 'SAVE', false).outcome, { ok: true, value: 'refused' })
    same(reads, 2)
  })

  test(name + ': a work port cannot run a landing accessor or lose the first result', async () => {
    let reads = 0
    const h = make(kernel, {
      calls: (_what, _id, job, landed) => {
        const item = job()
        landed(
          item.pass
            ? new Proxy({ ok: true, value: item }, { get: () => ++reads })
            : {
                get ok() {
                  reads++
                  throw Error('this must not run')
                },
                value: item,
              },
        )
        landed({ ok: true, value: 'extra' })
      },
    })
    h.start(
      's',
      define({ answers: { SAVE: { work: (item) => item, done: (o) => (o.ok ? o.value : o.failure.message) } } }),
    )
    equal(await h.ask('s', 'SAVE', { pass: true }).outcome, { ok: true, value: { pass: true } })
    const bad = h.ask('s', 'SAVE', { pass: false })
    equal(reads, 0)
    match((await bad.outcome).value, /ok.*getter/)
    equal(h.faults, [])
  })

  test(name + ': a work settlement reserves its turn before converting an error', async () => {
    const seen = []
    let entered = false
    const h = make(kernel, {
      calls: (_what, _id, job, landed) => {
        job()
        const error = Object.defineProperty(new Error(), 'message', {
          get() {
            if (!entered) h.send('s', { type: 'SEE' })
            entered = true
            return 'failure'
          },
        })
        landed({ ok: false, error })
      },
    })
    h.start(
      's',
      define({
        on: { SEE: () => void seen.push('event') },
        answers: { SAVE: { work: () => {}, done: (o) => void seen.push(o.failure.message) } },
      }),
    )
    await h.ask('s', 'SAVE').outcome
    equal(seen, ['failure', 'event'])
    equal(h.faults, [])
  })

  for (const field of ['ok', 'value', 'unknown', 'failed'])
    test(`${name}: a scheduler respects an inherited acquisition field (${field})`, async () => {
      const resource = new Map()
      const releases = []
      const defects = []
      let reads = 0
      const get = () => {
        reads++
        throw Error('read an accessor')
      }
      const acquired = (value) => {
        if (field === 'ok') return Object.assign(Object.create({ ok: true }), { value })
        if (field === 'value') return Object.assign(Object.create({ value }), { ok: true })
        if (field === 'unknown') return Object.create(Object.defineProperty({ value }, 'ok', { get }))
        return Object.create(Object.defineProperty({ ok: false }, 'error', { get }))
      }
      const h = make(kernel, {
        outside: { defect: (d) => defects.push(d.message) },
        calls: (what, _id, job, landed) => {
          const value = job()
          const result = what === 'acquire' ? acquired(value) : Object.create({ ok: true, value })
          landed(result)
          landed(result)
        },
      })
      h.start(
        's',
        define({
          holds: {
            file: {
              acquire: () => resource,
              release: (item) => {
                releases.push(item)
              },
              failed: () => {},
            },
          },
        }),
      )
      await h.stop()
      same(reads, 0)
      same(releases.length, 1)
      same(releases[0], resource)
      if (field === 'unknown') match(defects[0], /ok.*getter/)
      else if (field === 'failed') match(defects[0], /error.*getter/)
      else equal(defects, [])
      equal(h.faults, [])
    })

  test(name + ': a scheduler gives back an opaque resource without reading through either landing proxy', async () => {
    const resource = new Map()
    const calls = []
    let released
    const h = make(kernel, {
      calls: (what, _id, job, landed) => {
        calls.push(what)
        landed(
          new Proxy(
            { ok: true, value: job() },
            {
              get() {
                throw Error('read the envelope')
              },
            },
          ),
        )
      },
    })
    h.start(
      's',
      define({
        holds: {
          file: {
            acquire: () => resource,
            release: (item) => {
              released = item
            },
          },
        },
      }),
    )
    equal(h.faults, [])
    await h.stop()
    equal(calls, ['acquire', 'release'])
    same(released, resource)
    equal(h.faults, [])
  })

  test(name + ': views and hold reports can reuse rows and events before their first callback returns', async () => {
    const seen = []
    const resource = new Map()
    let released
    const h = make(kernel, {
      outside: {
        view: (_feature, _name, _args, rows) => {
          const list = [{ n: 0 }]
          for (let i = 1; i <= 3; i++) {
            list[0].n = i
            rows(list)
          }
          return () => {}
        },
      },
    })
    h.start(
      's',
      define({
        internal: { PING: ({ n }) => void seen.push(['hold', n]) },
        holds: {
          handle: {
            acquire(_, { report }) {
              const event = { type: 'PING', n: 0 }
              for (let i = 1; i <= 3; i++) {
                event.n = i
                report(event)
              }
              return resource
            },
            release: (item) => {
              released = item
            },
          },
        },
        follows: { rows: { feature: 'f', view: 'v', updated: ([row]) => void seen.push(['view', row.n]) } },
      }),
    )
    for (const kind of ['hold', 'view'])
      equal(
        seen.filter(([k]) => k === kind).map(([, n]) => n),
        [1, 2, 3],
      )
    await h.stop()
    same(released, resource)
  })
  for (const at of ['queue', 'committed', 'transaction', 'delivery', 'clock', 'observer']) {
    test(name + ': a step uses the latest committed history at ' + at, async () => {
      let h, interleave
      const item = { n: 0 }
      function fire(phase) {
        if (interleave && phase === at) {
          interleave = false
          item.n++
          h.send('s', { type: 'INSPECT', item })
          item.n--
        }
      }
      h = make(kernel, {
        store: {
          ...store,
          committed: () => {
            fire('committed')
            return 0
          },
          step: (run) => {
            fire('transaction')
            return store.step(run)
          },
        },
        clock: {
          ...clock,
          now: () => {
            fire('clock')
            return 0
          },
        },
        deliver: (_, run) => {
          fire('delivery')
          return run()
        },
        watch: { stepped: () => fire('observer') },
      })
      h.start(
        's',
        define({
          on: { INSPECT: () => {} },
          answers: { READ: () => item },
        }),
      )
      const read = () => h.ask('s', 'READ', {}, { delivery: 0 }).outcome
      const first = await read()
      let second
      if (at === 'queue') {
        duringPublication(h, () => {
          second = read()
          interleave = true
          fire('queue')
        })
      } else {
        interleave = true
        second = read()
      }
      const next = await second
      const last = await read()
      equal(first, { ok: true, value: { n: 0 } })
      equal(next, first)
      equal(last, first)
      equal(interleave, false)
      if (at === 'observer') {
        same(next.value, first.value)
        notEqual(last.value, next.value)
      } else {
        notEqual(next.value, first.value)
        same(last.value, next.value)
      }
    })
  }

  test(name + ': pending progress and work refusal survive repair and a synchronous flush', async () => {
    const defects = []
    const updates = []
    const h = make(kernel, {
      outside: { defect: ({ message }) => defects.push(message) },
      frame: () => {},
      calls: (_what, _id, job, landed) => {
        job()
        const result = { bad: new Map() }
        landed({ ok: true, value: result })
        result.bad = 'repaired'
      },
    })
    h.start(
      's',
      define({
        answers: {
          SAVE: {
            work: (_input, { progress }) => {
              progress({ n: 1 })
              const bad = { n: new Set() }
              progress(bad)
              bad.n = 2
            },
            done: (outcome) => (outcome.ok ? 'unexpected' : outcome.failure.message),
          },
        },
      }),
    )
    const result = await h.ask('s', 'SAVE', {}, { progress: (batch) => updates.push(batch) }).outcome
    equal(updates, [])
    equal(result.ok, true)
    match(result.value, /outcome.value.bad.*Map/)
    equal(defects.length, 2)
    match(defects[0], /progress\[1\]\.n.*Set/)
    match(defects[1], /outcome.value.bad.*Map/)
  })

  test(name + ': a loss during capture does not strand a queued receipt, stop or ask', async () => {
    let told, stopped, nested, reply
    const closed = []
    const h = make(kernel, {
      store: {
        ...store,
        watch: (watch) => {
          told = watch
          return () => {}
        },
      },
    })
    h.start('s', define({ on: { MOVE: () => {} }, answers: { SAVE: () => 'ok' } }))
    h.onClose((why) => closed.push(why))
    const outer = h.send(
      's',
      new Proxy(
        { type: 'MOVE' },
        {
          ownKeys(target) {
            if (!nested) {
              nested = h.send('s', { type: 'MOVE' })
              reply = h.ask('s', 'SAVE').outcome
              stopped = h.stop()
              told.lost(0, 'closed')
            }
            return Reflect.ownKeys(target)
          },
        },
      ),
    )
    await Promise.all([outer, nested, stopped])
    equal((await reply).failure.kind, 'lost')
    equal(closed.length, 1)
    ok(h.closed())
  })
}

for (const [name, kernel] of Object.entries({ core, reference })) {
  test(name + ': work cannot supply the scheduler envelope as part of its own result', async () => {
    let reads = 0
    const h = make(kernel, {
      calls: (_what, _id, job, landed) => {
        const value = job()
        const control = new Proxy(
          { ok: true, value },
          {
            getOwnPropertyDescriptor(target, key) {
              const d = Reflect.getOwnPropertyDescriptor(target, key)
              return key === 'value' && ++reads > 1 ? { ...d, value: 17 } : d
            },
          },
        )
        value.item = control
        landed(control)
      },
    })
    h.start('s', define({ answers: { SAVE: { work: () => ({}), done: (outcome) => outcome } } }))
    const reply = await h.ask('s', 'SAVE').outcome
    same(reads, 1)
    match(reply.value.failure.message, /outcome\.value\.item holds itself/)
    await h.stop()
  })

  for (const failed of [false, true])
    for (const alias of failed ? ['own', 'inherited', 'status'] : ['inherited', 'status'])
      test(`${name}: a scheduler ${failed ? 'error' : 'value'} reuses its ${alias} field observation`, async () => {
        let reads = 0
        const h = make(kernel, {
          calls: (_what, _id, job, landed) => {
            const value = job()
            const payload = failed ? { error: value } : { value }
            const status = { ok: !failed }
            const field = alias === 'status' ? 'ok' : failed ? 'error' : 'value'
            const control = new Proxy(
              alias === 'own' ? { ...status, ...payload } : alias === 'status' ? status : payload,
              {
                getOwnPropertyDescriptor(target, key) {
                  const d = Reflect.getOwnPropertyDescriptor(target, key)
                  return key === field && ++reads > 1 ? { ...d, value: 17 } : d
                },
              },
            )
            value.item = control
            landed(
              alias === 'own' ? control : Object.assign(Object.create(control), alias === 'status' ? payload : status),
            )
          },
        })
        h.start('s', define({ answers: { SAVE: { work: () => ({}), done: (outcome) => outcome } } }))
        const { value: result } = await h.ask('s', 'SAVE').outcome
        same(reads, 1)
        if (alias === 'status') equal(failed ? result.failure.error : result.value, { item: { ok: !failed } })
        else if (failed) equal(result.failure.error, { name: 'Thrown', message: '[object Object]' })
        else match(result.failure.message, /outcome\.value\.item\.value holds itself/)
        await h.stop()
      })

  for (const api of ['step', 'host.input']) {
    for (const field of ['event', 'args', 'origin', 'given', 'updates', 'rows', 'outcome']) {
      test(`${name} / ${api} refuses a cycle back to its own input through ${field}`, async () => {
        const def = define({ data: { item: null }, on: { SAVE: (e) => ({ data: { item: e.item } }) } })
        const event = { kind: 'event', to: 's', event: { type: 'SAVE' } }
        const inputs = {
          event,
          args: { kind: 'ask', name: 'GET', to: 's', from: 'a' },
          origin: event,
          given: { kind: 'start', ref: 'other', state: def },
          updates: { kind: 'progress', work: 42 },
          rows: { kind: 'view', follow: 42 },
          outcome: { kind: 'settled', work: 42 },
        }
        let reads = 0
        const raw = { ...inputs[field], [field]: undefined, at: 2 }
        const envelope = new Proxy(raw, {
          getOwnPropertyDescriptor(target, key) {
            const d = Reflect.getOwnPropertyDescriptor(target, key)
            return key === field && ++reads > 1 ? { ...d, value: 17 } : d
          },
        })
        const payload = { type: 'SAVE', item: envelope }
        raw[field] = field === 'updates' ? [payload] : field === 'outcome' ? { ok: true, value: payload } : payload
        const defects = []
        if (api === 'host.input') {
          const h = make(kernel, { outside: { defect: (d) => defects.push(d.message) } })
          h.start('s', def)
          h.input(envelope)
          equal(h.read('s').data.item, null)
          await h.stop()
        } else {
          const start = kernel.step(kernel.create(), { kind: 'start', ref: 's', state: def, at: 1 })
          const result = kernel.step(start.config, envelope)
          equal(kernel.read(result.config, 's').data.item, null)
          for (const output of result.outputs) if (output.kind === 'defect') defects.push(output.message)
        }
        equal(reads, 1)
        const root = field === 'updates' ? 'progress[0]' : field === 'outcome' ? 'outcome.value' : field
        ok(
          defects.some((d) => d.includes(root + '.item holds itself')),
          JSON.stringify(defects),
        )
      })
    }
  }
}

for (const [name, kernel] of Object.entries({ core, reference }))
  test(name + ': one progress handler can land another job sharing its frame', async (t) => {
    const held = heldSteps()
    let flush
    const seen = [],
      land = []
    const h = make(kernel, {
      store: held.store,
      frame: (run) => {
        flush = run
      },
      calls: (_what, _id, job, landed) => {
        const value = job()
        land.push(() => landed({ ok: true, value }))
      },
    })
    t.after(() => h.close('done'))
    for (const ref of ['a', 'b'])
      h.start(
        ref,
        define({
          run: {
            work: (_, ctx) => {
              ctx.progress(ref)
              return 42
            },
            progress: (value) => {
              seen.push(value)
              if (value === 'a') land[1]()
            },
            done: () => void seen.push(ref + ' done'),
          },
        }),
      )
    held.release() // both launches, one shared frame
    flush()
    land[0]()
    held.release() // the two progress steps
    held.release() // settlements
    await h.settled()
    equal(seen, ['a', 'b', 'a done', 'b done'])
    equal(h.faults, [])
  })
