// What a system does about a real process that does not end when it is told to, on a real clock. The owner of the
// processes says of each session by itself whether it is known to be closed. Only that says whether what a session had
// for itself can be used again: what a stop gives is read by nobody here but to see that it is right.
import { deepStrictEqual as equal, match, ok } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { core } from '../../core/index.ts'
import { state } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { clock, sqliteStore } from './sqlite-store.mjs'

const STARTS = 'echo ready'
/** Ends when it is told to, or only when it is killed, or takes until it is let go to have started. */
const PROGRAMS = {
  polite: `trap 'exit 0' TERM; ${STARTS}; while :; do sleep 0.02; done`,
  stubborn: `trap '' TERM; ${STARTS}; while :; do sleep 0.02; done`,
  slow: `trap 'exit 0' TERM; read line; ${STARTS}; while :; do sleep 0.02; done`,
}

/** Owns one process for each session, and answers for each whether it is known to have closed. */
const sessions = (t) => {
  const all = []
  t.after(() => {
    for (const { child } of all) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  })
  const running = () => all.filter(({ child }) => child.exitCode === null && child.signalCode === null).length
  return {
    all,
    running,
    hold: {
      acquire: async (program, { retiring }) => {
        const beside = running()
        const child = spawn('/bin/sh', ['-c', PROGRAMS[program]], { stdio: ['pipe', 'pipe', 'ignore'] })
        const session = { id: all.length + 1, program, child, beside, releases: 0, said: { is: 'open' } }
        all.push(session)
        session.exited = once(child, 'exit').then(() => {
          session.said = { is: 'closed' }
        })
        // What it does not know to have ended it says so of, with where it was, until it does know
        const doubt = (phase) => () => {
          if (session.said.is === 'open') session.said = { is: 'unconfirmed', phase }
        }
        session.phase = doubt('starting')
        retiring.addEventListener('abort', () => session.phase(), { once: true })
        await once(child.stdout, 'data')
        session.phase = doubt('ending')
        return session
      },
      release: (session) => {
        session.releases++
        session.phase()
        session.child.kill('SIGTERM')
        return session.exited
      },
    },
    /** Whether whatever a session had for itself is free again. */
    free: () => all.every(({ said }) => said.is === 'closed'),
  }
}

const until = async (what, met) => {
  for (let i = 0; i < 1000; i++) {
    if (met()) return
    await sleep(5)
  }
  throw new Error(`never: ${what}`)
}

const terminal = (owner) =>
  state()({
    data: { program: null },
    holds: (hold) => ({
      session: hold({ from: ['program'], args: (data) => data.program, ...owner.hold }),
    }),
    on: { RUN: (event) => ({ data: { program: event.program } }) },
  })

for (const [name, kernel] of Object.entries({ core, reference })) {
  const make = (t, options) => {
    const store = sqliteStore()
    const defects = []
    const sys = runtime(kernel)({ clock, store, onDefect: ({ message }) => void defects.push(message), ...options })
    t.after(async () => {
      sys.close()
      await sys.settled()
      store.close()
    })
    const owner = sessions(t)
    return { sys, defects, owner, shown: terminal(owner) }
  }

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: a process that ends as it is told is closed, and only then does another start in its place`, async (t) => {
    const { sys, defects, owner, shown } = make(t)
    const s = sys.startFor('pack', 'terminal', shown, { program: 'polite' })
    await until('it runs', () => owner.all[0]?.phase && owner.running() === 1)
    await sys.settled()
    await sys.send(s, { type: 'RUN', program: 'stubborn' })
    await until('the next runs', () => owner.all.length === 2)
    equal([owner.all[1].beside, owner.all[0].said], [0, { is: 'closed' }])
    await sys.settled()
    await sys.send(s, { type: 'RUN', program: 'polite' })
    await sleep(60)
    equal(owner.all.length, 2, 'one that does not end has nothing started in its place')
    owner.all[1].child.kill('SIGKILL')
    await until('the third runs', () => owner.all.length === 3)
    await sys.settled()
    equal(await sys.drain('pack', { withinMs: 5_000 }), [])
    equal([owner.free(), defects, owner.all.map(({ releases }) => releases)], [true, [], [1, 1, 1]])
  })

  for (const way of ['stop', 'drain', 'close']) {
    // holds: held.teardown-budget
    // holds: held.abandonment-visible
    test(`${name}: a process that does not end is given up on by a ${way} in its time, and its owner still doubts it`, async (t) => {
      const { sys, defects, owner, shown } = make(t, { teardown: { timeoutMs: way === 'close' ? 150 : 60_000 } })
      const s = sys.startFor('pack', 'terminal', shown, { program: 'stubborn' })
      await sys.settled()
      const from = clock.elapsed?.() ?? performance.now()
      let gaveUp
      if (way === 'stop') gaveUp = await sys.stop(s, { withinMs: 150 })
      else if (way === 'drain') gaveUp = await sys.drain('pack', { withinMs: 150 })
      else sys.close()
      await sys.settled()
      const took = performance.now() - from
      ok(took >= 145 && took < 30_000, `it took ${took} ms`)
      if (gaveUp) equal(gaveUp.length, 1)
      equal(defects.length, 1)
      match(
        defects[0],
        /^terminal: gave up on releasing hold session \(generation \d+\) of owner pack: .* within 150 ms$/,
      )
      const [session] = owner.all
      equal([owner.free(), session.said], [false, { is: 'unconfirmed', phase: 'ending' }], 'it is not to be used again')
      // Its owner forces it, and hears of that by itself. What was given up on is not taken back, or done again
      session.child.kill('SIGKILL')
      await session.exited
      await sys.settled()
      equal([owner.free(), session.releases, defects.length], [true, 1, 1])
      if (gaveUp) {
        const again = sys.startFor('pack', 'terminal', shown, { program: 'polite' })
        await sys.settled()
        equal(owner.all[1].beside, 0)
        equal(await sys.stop(again), [], 'the next at that address has a generation of its own')
      }
    })
  }

  // holds: held.teardown-budget
  // holds: held.abandonment-visible
  test(`${name}: a process that was starting as its system was told to end is ended once, whenever it has started`, async (t) => {
    const { sys, defects, owner, shown } = make(t)
    const s = sys.start('terminal', shown, { program: 'slow' })
    await until('it is starting', () => owner.all.length === 1)
    const gaveUp = await sys.stop(s, { withinMs: 100 })
    equal([gaveUp.length, defects.length], [1, 1])
    match(defects[0], /^terminal: gave up on acquiring hold session/)
    const [session] = owner.all
    equal([owner.free(), session.said, session.releases], [false, { is: 'unconfirmed', phase: 'starting' }, 0])
    session.child.stdin.write('go\n')
    await session.exited
    equal([owner.free(), session.releases, defects.length], [true, 1, 1])
  })
}

/** A program of its own, with what it said and how it ended. */
const program = async (t, args, stop) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./teardown-program.mjs', import.meta.url)), ...args], {
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill('SIGKILL'))
  let said = ''
  child.stdout.on('data', (chunk) => (said += chunk))
  const exited = once(child, 'exit')
  await until('it runs', () => said.includes('ready'))
  const from = performance.now()
  stop?.(child)
  const [code, signal] = await exited
  return { said: said.trim().split('\n').slice(1), code, signal, took: performance.now() - from }
}

// holds: held.teardown-budget
// holds: held.abandonment-visible
test('a program that is killed a while after it is told to end can stop in less than that, and say what it left', async (t) => {
  // As a desktop does: it is told, and killed where it has not gone in time
  const told = (child) => {
    child.kill('SIGTERM')
    const kill = setTimeout(() => child.kill('SIGKILL'), 5_000)
    child.once('exit', () => clearTimeout(kill))
  }
  const [within, without] = await Promise.all([
    program(t, ['stop', '300'], told),
    program(t, ['stop'], (child) => {
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 700)
    }),
  ])
  equal([within.code, within.signal], [0, null])
  match(within.said.join(), /^defect s: gave up on releasing hold h .* within 300 ms,gave up 1$/)
  equal(
    [without.signal, without.said],
    ['SIGKILL', []],
    'with the time it has unless told, it is killed before it says so',
  )
})

// holds: held.teardown-budget
test('a process is kept alive by what it waits for until its time has come, and by nothing after', async (t) => {
  const [hangs, clean] = await Promise.all([program(t, ['close', '250']), program(t, ['clean', '60000'])])
  equal([hangs.code, hangs.said.length], [0, 1])
  match(hangs.said[0], /^defect s: gave up on releasing hold h/)
  equal([clean.code, clean.said], [0, []])
  ok(clean.took < 30_000, 'a timer that nothing waits on is taken back')
})
