// Programs drawn from a seed, run by a host over both kernels. They stop, drain and restart states whose adapters and
// work end when they like or never, over a store that is slow to be durable and a scheduler that is late. Whatever
// comes of it, every wait ends by its limit, a handle goes back once and never in use, nothing takes the place of what
// has not gone back, no timer is left, and both kernels say the same.
//
//   SEED=17 SEQUENCES=1 node --test checks/differential/teardown-random.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { define } from '../../contract/index.ts'
import { core } from '../../core/index.ts'
import { host } from '../../host/index.ts'
import { manualClock } from '../../package/testing.ts'
import { reference } from '../../reference/index.ts'

const SEEDS = Number(process.env.SEQUENCES ?? 150)
const FIRST = Number(process.env.SEED ?? 1)
const LIMIT = 1_000
const nothing = () => {}

const program = async (kernel, seed) => {
  let word = seed
  const draw = (n) => ((word = (Math.imul(word, 1664525) + 1013904223) >>> 0) >>> 8) % n
  const pick = (list) => list[draw(list.length)]
  const slow = seed % 3 === 0
  const scheduled = seed % 4 === 1
  /** Whether each release ends in the turn it is called in, so that none is given up on once it was. */
  const prompt = seed % 5 === 2

  const said = []
  const wrong = []
  const defects = []
  const manual = manualClock()
  // What is to be looked at in a turn has that turn, as on a real clock
  const looks = new Set()
  const dues = new Set()
  const clock = {
    ...manual,
    after: (ms, run) => {
      if (ms > 0) {
        dues.add(manual.now() + ms)
        return manual.after(ms, run)
      }
      const look = setImmediate(() => (looks.delete(look), run()))
      looks.add(look)
      return () => (looks.delete(look), clearImmediate(look))
    },
  }
  let commit = 0
  let through = 0
  let told
  const store = {
    watermark: slow,
    step: (run) => (run((unit) => unit()), { kind: 'committed', commit: ++commit }),
    committed: () => commit,
    durable: () => (slow ? through : commit),
    watch: (watcher) => ((told = watcher), nothing),
  }
  const queue = []
  const calls = (_what, _id, job, landed) =>
    queue.push(() => {
      let given
      try {
        given = job()
      } catch (error) {
        return landed({ ok: false, error })
      }
      void Promise.resolve(given).then(
        (value) => landed({ ok: true, value }),
        (error) => landed({ ok: false, error }),
      )
    })
  const h = host({
    kernel,
    clock,
    store,
    ...(scheduled && { calls }),
    teardown: { timeoutMs: LIMIT, borrowGraceMs: 100 },
    sync: { softMs: 1e9, hardMs: 1e9 },
    outside: {
      defect: ({ message }) => defects.push(message),
      fault: (error, what) => wrong.push(`fault of ${what}: ${error}`),
    },
  })
  const publish = () => slow && !h.closed() && told.durable((through = commit))

  /** Calls that end when the program says, and may fail. */
  const open = []
  const call = (what) =>
    new Promise((resolve, reject) => {
      open.push({ what, end: (fails) => (fails ? reject(new Error(`no ${what}`)) : resolve()) })
    })
  const handles = []
  const using = (one, what, ends) => {
    if (one.released > 0) wrong.push(`${what} of ${one.id} after its release`)
    one.users++
    return ends.finally(() => one.users--)
  }
  const hold = (run, name, more) => {
    const slot = { last: undefined, acquiring: false }
    // A child of another key holds one of its own
    const alone = name !== 'k'
    return {
      acquire: async () => {
        if (alone && slot.acquiring) wrong.push(`${name} acquired while it is being acquired`)
        if (alone && slot.last?.back === false) wrong.push(`${name} acquired while ${slot.last.id} is not back`)
        const one = { id: `${run}.${name}.${handles.length}`, users: 0, released: 0, back: false }
        said.push(`acquire ${one.id}`)
        slot.acquiring = true
        try {
          if (draw(3) === 0) await call(`acquire ${one.id}`)
        } finally {
          slot.acquiring = false
        }
        handles.push(one)
        slot.last = one
        return one
      },
      release: (one) => {
        said.push(`release ${one.id}`)
        if (++one.released > 1) wrong.push(`${one.id} released twice`)
        if (one.users > 0) wrong.push(`${one.id} released with ${one.users} users`)
        const done = () => void (one.back = true)
        const how = prompt ? draw(3) : draw(6)
        if (how === 0) return done()
        if (how === 1) return Promise.resolve().then(done)
        if (how === 2) throw new Error(`no release ${one.id}`)
        return call(`release ${one.id}`).then(done)
      },
      ...more,
    }
  }
  const work =
    (names) =>
    (_input, { use }) => {
      for (const name of names) void use(name, (one) => using(one, 'a borrow', call(`borrow ${one.id}`))).catch(nothing)
      return call('work')
    }
  let runs = 0
  const state = () => {
    const run = ++runs
    const follows = (name) => ({ from: [name], args: (data) => data[name] })
    const kid = define({ run: { work: work(['k']) }, holds: { k: hold(`${run}k`, 'k') } })
    return define({
      data: { a: 0, b: 0, kids: draw(2) ? ['x'] : [] },
      run: { work: work(['a', 'd']) },
      answers: { DO: { work: work(['b']) } },
      holds: {
        a: hold(run, 'a', { ...follows('a'), update: (one) => using(one, 'an update', call(`update ${one.id}`)) }),
        b: hold(run, 'b', follows('b')),
        d: hold(run, 'd'),
        e: hold(run, 'e'),
      },
      starts: { kid: { from: ['kids'], each: (data) => data.kids, state: kid } },
      on: {
        SET: (event) => ({ data: { [event.name]: event.value } }),
        KIDS: (event) => ({ data: { kids: event.kids } }),
      },
    })
  }

  const waits = []
  const wait = (what, begin) => {
    const withinMs = pick([undefined, undefined, 0, 50, 300, 5_000])
    const one = { what, by: manual.now() + Math.min(withinMs ?? LIMIT, LIMIT), gave: undefined }
    waits.push(one)
    void begin(withinMs === undefined ? undefined : { withinMs }).then((gave) => (one.gave = gave))
  }
  const send = (event) => void h.send(pick(['s', 't']), event).catch(nothing)

  /** Moves the clock on, from one timer to the next: time does not pass two deadlines with no turn between them. */
  const advance = async (ms) => {
    const until = manual.now() + ms
    while (manual.now() < until) {
      const next = Math.min(until, ...[...dues].filter((due) => due > manual.now()))
      manual.advance(next - manual.now())
      for (const due of dues) if (due <= next) dues.delete(due)
      for (let i = 0; i < 3 || looks.size > 0; i++) await turn()
    }
  }
  const actions = [
    [6, () => send({ type: 'SET', name: pick(['a', 'b']), value: draw(4) })],
    [1, () => send({ type: 'KIDS', kids: pick([[], ['x'], ['x', 'y']]) })],
    [1, () => void h.ask(pick(['s', 't']), 'DO', {})],
    [2, () => h.start(pick(['s', 't']), state(), {}, pick(['one', 'two']))],
    [3, () => wait('stop', (options) => h.stop(pick([undefined, 's', 't', 's/kid/x']), options))],
    [1, () => wait('drain', (options) => h.drain(pick(['one', 'two']), options))],
    [7, () => open.length > 0 && open.splice(draw(open.length), 1)[0].end(draw(7) === 0)],
    [
      3,
      async () => {
        await advance(pick([1, 40, 100, 300, 999, 1_000]))
        // One whose step the store holds has not been told to end yet, as far as anyone outside was told
        if (slow) return
        for (const { what, by, gave } of waits)
          if (!gave && manual.now() > by) wrong.push(`a ${what} that had until ${by} waits at ${manual.now()}`)
      },
    ],
    [2, publish],
    [
      4,
      () => {
        while (queue.length > 0 && draw(4) > 0) queue.splice(draw(queue.length), 1)[0]()
      },
    ],
  ].flatMap(([times, act]) => Array(times).fill(act))

  h.start('s', state(), {}, 'one')
  h.start('t', state(), {}, 'two')
  for (let i = 0; i < 45 && wrong.length === 0; i++) {
    await pick(actions)()
    await turn()
  }
  const closes = draw(6) === 0
  if (closes) h.close('over')
  else wait('stop', (options) => h.stop(undefined, options))
  let settled = false
  void h.settled().then(() => (settled = true))
  for (let i = 0; i < 6; i++) {
    publish()
    await turn()
    await advance(LIMIT)
  }
  if (!settled) wrong.push('settled() waits past every deadline')
  for (const { what, gave } of waits) {
    if (!gave) wrong.push(`a ${what} never ended`)
    const named = gave?.filter((line) => line.includes('(')) ?? []
    if (new Set(named).size !== named.length) wrong.push(`a ${what} lists one twice: ${gave.join('; ')}`)
  }
  if (manual.pending() > 0) wrong.push(`${manual.pending()} timers are left`)
  if (!closes && !h.closed() && !h.idle()) wrong.push('it is not idle')
  const lost = defects.filter((message) => message.includes('gave up on'))
  if (prompt)
    for (const message of lost)
      if (/gave up on releasing .* within \d+ ms$/.test(message)) wrong.push(`it had a turn to end: ${message}`)

  // Now all that never ended does
  for (let i = 0; i < 30 && (open.length > 0 || queue.length > 0); i++) {
    for (const one of open.splice(0)) one.end(draw(9) === 0)
    for (const run of queue.splice(0)) run()
    await turn()
    await turn()
  }
  await advance(5 * LIMIT)
  for (const { id, released } of handles) if (released !== 1) wrong.push(`${id} was released ${released} times`)
  h.close('over')
  return { wrong, lost: lost.length, said: [...said, ...defects, ...waits.map(({ gave }) => gave)] }
}

// holds: held.teardown-budget
// holds: held.abandonment-visible
// holds: held.borrow-lifetime
test('whatever a program does and whatever never ends, each wait ends in its time and each handle goes back once', async () => {
  const unhandled = []
  const hear = (error) => unhandled.push(String(error))
  process.on('unhandledRejection', hear)
  try {
    let lost = 0
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
      const one = await program(core, seed)
      const other = await program(reference, seed)
      assert.deepEqual([one.wrong, other.wrong, unhandled], [[], [], []], `SEED=${seed}`)
      assert.deepEqual(one.said, other.said, `SEED=${seed}: both kernels`)
      lost += one.lost
    }
    if (SEEDS >= 100) assert.ok(lost > SEEDS, `${lost} were given up on`)
  } finally {
    process.off('unhandledRejection', hear)
  }
})
