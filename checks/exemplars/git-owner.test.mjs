// How the Git owner's session ends when what it is given fails, is late or cannot be read, over a table in place of
// git: whatever was begun has ended before its repository is closed, and no other opens after one that is not known to
// have. checks/real/git-owner.test.mjs has the same owner over real git.
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { state } from '../../door/index.ts'
import { code, commit, marked, owner, panel } from '../../exemplars/git-owner.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

/** A store that has each step for good only once it is flushed. */
const behind = () => {
  let commit = 0
  let durable = 0
  let told
  return {
    watermark: true,
    step: (run) => (run((handler) => handler()), { kind: 'committed', commit: ++commit }),
    committed: () => commit,
    durable: () => durable,
    watch: (tell) => ((told = tell), () => (told = undefined)),
    flush: () => {
      if (durable !== commit) told?.durable((durable = commit))
    },
  }
}
const clock = { now: () => 0, after: () => () => {} }
const turns = async (n = 5) => {
  for (let i = 0; i < n; i++) await turn()
}
/** An error whose message fails as it is read. */
const unreadable = () =>
  Object.defineProperty(new Error(), 'message', {
    get() {
      throw new Error('cannot be read')
    },
  })

/**
 * Opens A and then selects B, and says what happened to each. `a` is what differs for A: `subscribing` and
 * `unsubscribing` are waited for, as `staging`, `opening()` and `reading()` are, `starting`, `stopping` and `closing`
 * are done in place of what does nothing wrong, `making` is done before a watcher is made, `noting` is told what
 * changed, and `seen` is what is looked at as a subscription's `check` is. `store` is what the system keeps its steps
 * in, and `failed()` whether a watch has.
 */
const running = async (t, kernel, a = {}) => {
  const log = []
  const defects = []
  const loud = []
  const heard = (error) => loud.push(error)
  process.on('unhandledRejection', heard)
  let subscribed
  const git = {
    repository: (directory) => {
      log.push(`open ${directory}`)
      const repository = {
        get hasWatchFailed() {
          return a.failed?.() ?? false
        },
        noteChanged: (changed) => (log.push(`note ${directory}`), a.noting?.(changed)),
        stageFiles: async () => (log.push(`stage ${directory}`), await a.staging),
        readStatus: async () => {
          log.push(`read ${directory}`)
          await a.reading?.()
          return { 'a.ts': false, ...a.files }
        },
        close: async () => {
          log.push(`close ${directory}`)
          if (directory === 'A') await a.closing?.()
        },
      }
      return directory === 'A' && a.opening ? a.opening().then(() => repository) : repository
    },
    subscribe: async (directory, _changed, ...more) => {
      log.push(`subscribe ${directory}`)
      assert.deepEqual(more, ['more'], 'whatever else a watcher gives it')
      if (directory === 'A') await a.subscribing
      log.push(`subscribed ${directory}`)
      const made = {
        unsubscribe: async () => {
          log.push(`unsubscribe ${directory}`)
          if (directory === 'A') void a.ending?.()
          if (directory === 'A') await a.unsubscribing
          log.push(`unsubscribed ${directory}`)
        },
        ...(a.looking && {
          check(options) {
            assert.equal(this, made)
            return a.looking(options)
          },
        }),
      }
      return directory === 'A' && a.seen ? Object.defineProperty(made, 'check', { get: a.seen }) : made
    },
    watcher: (directory, _repository, subscribe) => {
      const its = directory === 'A' ? a : {}
      its.making?.()
      const watch = async () => (subscribed = await subscribe(directory, () => {}, 'more'))
      return {
        setChangeCallback: (callback) => (git.changed = callback),
        startWatching: async (signal) => await (its.starting ?? watch)(watch, signal),
        check: async () => {
          log.push(`check ${directory}`)
          await its.checking?.(watch)
        },
        stopWatching: async () => {
          log.push(`stop ${directory}`)
          await (its.stopping ?? (() => subscribed?.unsubscribe()))(subscribed)
        },
      }
    },
  }
  const sys = runtime(kernel)({
    clock,
    onDefect: ({ message }) => defects.push(message),
    ...(a.store && { store: a.store }),
  })
  let runs = 0
  const starting = {
    panel: () => sys.start('panel', panel),
    git: (run = `${++runs}`) => sys.start('git', owner(git), { run }),
    commit: () => sys.start('commit', commit),
    code: () => sys.start('code', a.code ?? code),
  }
  const at = Object.fromEntries(Object.entries(starting).map(([ref, start]) => [ref, start()]))
  t.after(async () => {
    sys.close()
    await sys.settled()
    process.off('unhandledRejection', heard)
    assert.deepEqual(loud, [], 'and nothing that failed was left for the program to hear')
  })
  const app = {
    log,
    defects,
    git,
    select: async (directory) => {
      void sys.send(at.git, { type: 'SELECT', directory })
      await turns()
    },
    /** What a click says of the screen it is made on. */
    screen: () => ({ selection: sys.read(at.panel).data.selection }),
    stage: (...paths) => app.click(app.screen(), ...paths),
    click: (screen, ...paths) => void sys.send(at.panel, { type: 'STAGE', ...screen, paths }),
    settled: () => sys.settled(),
    /** Starts the owner again, under a panel that stays as it is. */
    restart: async (between, run) => {
      await sys.stop(at.git)
      between?.()
      at.git = starting.git(run)
    },
    /** Starts what is not the owner again. */
    again: async (ref) => {
      await sys.stop(at[ref])
      at[ref] = starting[ref]()
    },
    shown: () => {
      const { selection, files, staging, error } = sys.read(at.panel).data
      return { selection, files: marked({ files, staging }), staging: staging.length, error }
    },
    stop: (ref) => sys.stop(at[ref]),
    tell: (ref, event) => void sys.send(at[ref], event),
    failure: () => sys.read(at.git).data.failure,
    unclosed: () => sys.read(at.git).data.unclosed,
    check: () => sys.ask(at.git, 'CHECK').outcome,
    ask: (ref, what, args) => sys.ask(at[ref], what, args).outcome,
  }
  await app.select('A')
  return app
}
const fails = (message) => () => {
  throw new Error(message)
}
/** What was said, in order, among these. */
const among = (log, ...of) => log.filter((said) => of.includes(said))

for (const [name, kernel] of Object.entries({ reference, core })) {
  test(`${name}: a watch that lands after its watcher gave up is ended before the repository is closed`, async (t) => {
    const [landing, ending] = [Promise.withResolvers(), Promise.withResolvers()]
    const app = await running(t, kernel, {
      subscribing: landing.promise,
      unsubscribing: ending.promise,
      // It stops waiting, as one with a limit of its own does, and never learns of the subscription
      starting: (watch) => {
        // Both may end it: it ends what it is late to hear of, as the session does
        void watch().then((subscription) => subscription.unsubscribe())
        throw new Error('timed out')
      },
      stopping: () => {},
    })
    assert.deepEqual(app.shown().files, { 'a.ts': false }, 'meanwhile the repository is used, with nothing to watch it')
    assert.deepEqual(await app.check(), { ok: true, value: false })
    await app.select('B')
    assert.deepEqual(among(app.log, 'close A', 'open B'), [])
    landing.resolve()
    await turns()
    assert.deepEqual(among(app.log, 'unsubscribe A', 'close A', 'open B'), ['unsubscribe A'], 'its end is waited for')
    ending.resolve()
    await app.settled()
    const order = ['subscribed A', 'unsubscribe A', 'unsubscribed A', 'close A', 'open B']
    assert.deepEqual(among(app.log, ...order), order)
    assert.deepEqual([app.failure(), app.defects], [null, []])
  })

  test(`${name}: a watcher that begins nothing more, and is asked nothing more, once it is told to stop`, async (t) => {
    let again
    const ending = Promise.withResolvers()
    const app = await running(t, kernel, {
      unsubscribing: ending.promise,
      stopping: async (subscription) => {
        await subscription.unsubscribe()
        await again()
      },
      starting: async (watch) => {
        await watch()
        again = () => watch().catch(({ message }) => app.log.push(message))
      },
    })
    app.git.changed(['a.ts'])
    await app.select('B')
    app.git.changed(['a.ts'])
    ending.resolve()
    await app.settled()
    assert.equal(among(app.log, 'note A').length, 1, 'nor is what it reports by then noted in what is being closed')
    assert.ok(app.log.includes('its repository is being closed'))
    assert.equal(among(app.log, 'subscribe A').length, 1)
    assert.deepEqual(app.failure(), null)
  })

  test(`${name}: one its watcher forgot is ended, and how that failed is said`, async (t) => {
    for (const failing of [false, true]) {
      const unsubscribing = failing ? Promise.reject(new Error('still open')) : undefined
      unsubscribing?.catch(() => {})
      const app = await running(t, kernel, { stopping: () => {}, unsubscribing })
      await app.select('B')
      await app.settled()
      assert.equal(among(app.log, 'unsubscribe A').length, 1)
      assert.deepEqual(among(app.log, 'close A', 'open B'), failing ? ['close A'] : ['close A', 'open B'])
      assert.equal(app.failure()?.includes('still open') ?? false, failing)
    }
  })

  test(`${name}: a stop that fails is waited for past its failure, and then lets no other open`, async (t) => {
    const ending = Promise.withResolvers()
    const app = await running(t, kernel, {
      unsubscribing: ending.promise,
      stopping: (subscription) => {
        void subscription.unsubscribe()
        throw new Error('the watcher broke')
      },
    })
    await app.select('B')
    assert.deepEqual(among(app.log, 'unsubscribe A', 'close A', 'open B'), ['unsubscribe A'])
    ending.resolve()
    await app.settled()
    assert.deepEqual(among(app.log, 'unsubscribed A', 'close A', 'open B'), ['unsubscribed A', 'close A'])
    assert.ok(app.failure().includes('the watcher broke'), app.failure())
  })

  test(`${name}: a watcher that neither started nor stopped has its repository used, and no other opened`, async (t) => {
    const app = await running(t, kernel, { starting: fails('too many watches'), stopping: fails('still running') })
    assert.deepEqual(app.shown().files, { 'a.ts': false })
    await app.select('B')
    await app.settled()
    assert.equal(among(app.log, 'stop A').length, 1, 'it is told once')
    assert.deepEqual(among(app.log, 'close A', 'open B'), ['close A'])
    assert.ok(app.failure().includes('still running'), app.failure())
  })

  test(`${name}: what went wrong with the watch and with the repository are both said`, async (t) => {
    const app = await running(t, kernel, { stopping: fails('still running'), closing: fails('still locked') })
    await app.select('B')
    await app.settled()
    for (const why of ['still running', 'still locked']) assert.ok(app.failure().includes(why), app.failure())
    assert.ok(!app.log.includes('open B'))
  })

  test(`${name}: a session that is not made whole is closed, and where it cannot be no other opens, whatever says why`, async (t) => {
    for (const cannotBeRead of [false, true]) {
      const wrong = (message) => () => {
        throw cannotBeRead ? unreadable() : new Error(message)
      }
      const closed = await running(t, kernel, { making: wrong('no watcher') })
      assert.deepEqual(among(closed.log, 'close A', 'read A'), ['close A'], 'and nothing reads what was closed')
      assert.match(closed.failure(), cannotBeRead ? /its acquire failed/ : /its acquire failed: no watcher$/)
      await closed.select('B')
      await closed.settled()
      assert.ok(closed.log.includes('open B'), 'one that was closed is no reason to open no other')
      assert.equal(closed.unclosed(), null, 'nor to start no other owner')
      for (const which of ['making', 'closing', 'both']) {
        const app = await running(t, kernel, {
          making: which === 'closing' ? fails('no watcher') : wrong('no watcher'),
          closing: which === 'making' ? fails('still locked') : wrong('still locked'),
        })
        await app.select('B')
        await app.settled()
        const [why, how] = ['no watcher', 'still locked'].map((said, i) =>
          cannotBeRead && which !== ['closing', 'making'][i] ? 'an unreadable error' : said,
        )
        const said = `its acquire failed: ${why}, and it was not closed: ${how}`
        assert.equal(app.failure(), `cannot borrow session: ${said}`, 'each once')
        assert.ok(!app.log.includes('open B'), `${which}: ${app.log.join()}`)
      }
    }
  })

  test(`${name}: one that is replaced as it is opened is closed with no watch begun, and says nothing of the next`, async (t) => {
    const opening = Promise.withResolvers()
    const app = await running(t, kernel, { opening: () => opening.promise })
    await app.select('B')
    opening.resolve()
    await app.settled()
    const order = ['open A', 'close A', 'open B', 'subscribe B', 'read B']
    assert.deepEqual(among(app.log, 'subscribe A', 'read A', ...order), order)
    assert.deepEqual([app.failure(), app.defects], [null, []])

    // And where it cannot be closed, no other opens
    const late = Promise.withResolvers()
    const left = await running(t, kernel, { opening: () => late.promise, closing: fails('still locked') })
    await left.select('B')
    late.resolve()
    await left.settled()
    assert.match(left.failure(), /it was let go before it was watched, and it was not closed: still locked$/)
    assert.deepEqual(among(left.log, 'open A', 'close A', 'open B'), ['open A', 'close A'])
  })

  test(`${name}: a repository that could not be closed is said to be so, where none is selected after it`, async (t) => {
    const app = await running(t, kernel, { closing: fails('still locked') })
    app.tell('git', { type: 'CLOSE' })
    await app.settled()
    assert.deepEqual([app.failure(), app.shown().selection], ['still locked', null])
    // And for as long as this owner runs, since whoever starts another has to know
    app.tell('git', { type: 'SELECT', directory: 'B' })
    app.tell('git', { type: 'CLOSE' })
    await app.settled()
    assert.equal(app.unclosed(), 'still locked')
    const unmade = await running(t, kernel, { making: fails('no watcher'), closing: fails('still locked') })
    unmade.tell('git', { type: 'SELECT', directory: 'B' })
    unmade.tell('git', { type: 'CLOSE' })
    await unmade.settled()
    assert.equal(unmade.unclosed(), 'no watcher, and it was not closed: still locked')
    await app.select('B')
    await app.settled()
    assert.deepEqual(among(app.log, 'close A', 'open B'), ['close A'])
  })

  test(`${name}: why one selection failed is not said of the next, while that is still being read`, async (t) => {
    const reads = []
    const app = await running(t, kernel, { reading: () => new Promise((...ends) => reads.push(ends)) })
    reads[0][1](new Error('A cannot be read'))
    await turns()
    assert.match(app.failure(), /A cannot be read$/)
    await app.select('B')
    assert.deepEqual([reads.length, app.failure()], [2, null])
    reads[1][0]()
    await app.settled()
  })

  test(`${name}: no two runs give one selection, whatever they and their directories are called`, async (t) => {
    const app = await running(t, kernel)
    const seen = new Set()
    for (const [run, directory] of [
      ['1', '1.1 of y'],
      ['1.1 of 1', 'y'],
      ['1', '"],1,"y'],
      ['1"],1,"', 'y'],
      ['', '1.1 of y'],
      ['1', 'x",1,"y'],
      ['1",1,"x', 'y'],
    ]) {
      await app.restart(undefined, run)
      await app.select(directory)
      seen.add(app.screen().selection)
    }
    assert.equal(seen.size, 7, [...seen].join('; '))
  })

  test(`${name}: a check that watches anew is accounted for as the first watch is`, async (t) => {
    const landing = Promise.withResolvers()
    let checked = false
    const app = await running(t, kernel, {
      starting: async () => {},
      checking: (watch) => {
        checked = true
        void watch()
      },
      stopping: () => {},
      subscribing: landing.promise,
    })
    assert.deepEqual(await app.check(), { ok: true, value: false }, 'nothing watches yet')
    assert.ok(checked)
    await app.select('B')
    assert.deepEqual(among(app.log, 'close A', 'open B'), [])
    landing.resolve()
    await app.settled()
    const order = ['unsubscribed A', 'close A', 'open B']
    assert.deepEqual(among(app.log, ...order), order)
  })

  test(`${name}: a subscription is looked at as the one it stands for is, where that can be`, async (t) => {
    const looked = []
    const looking = Promise.withResolvers()
    let subscription
    const app = await running(t, kernel, {
      looking: (options) => (looked.push(options), looking.promise),
      starting: async (watch) => (subscription = await watch()),
      // What it began of its own and does not wait for
      checking: () => void subscription.check({ ignore: ['dist'] }),
    })
    await app.check()
    assert.deepEqual(looked, [{ ignore: ['dist'] }])
    await app.select('B')
    assert.deepEqual(among(app.log, 'close A', 'open B'), [], 'and is waited for as the rest is')
    // A loop of the watcher's own goes on past its stop
    void subscription.check({ ignore: [] })
    await assert.rejects(subscription.check({ ignore: [] }), /being closed/)
    assert.equal(looked.length, 1, 'but none is begun by then')
    looking.resolve()
    await app.settled()
    assert.deepEqual(among(app.log, 'close A', 'open B'), ['close A', 'open B'])
    const throws = await running(t, kernel, {
      looking: fails('not now'),
      starting: async (watch) => (subscription = await watch()),
    })
    await assert.rejects(subscription.check({ ignore: [] }), /not now/)
    await throws.select('B')
    await throws.settled()
    assert.equal(throws.failure(), null, 'one that fails is its watcher to hear of')
    let seen = 0
    await running(t, kernel, {
      seen: () => (seen++, async () => {}),
      starting: async (watch) => (subscription = await watch()),
    })
    await subscription.check({ ignore: [] })
    assert.equal(seen, 1, 'and it is looked at once')
    // A watcher closes one that cannot be, and opens it again
    await running(t, kernel, { starting: async (watch) => (subscription = await watch()) })
    assert.ok(!('check' in subscription))
  })

  test(`${name}: a watch is ended before one that is asked for after it`, async (t) => {
    let again
    const app = await running(t, kernel, {
      starting: async (watch) => {
        const subscription = await watch()
        // Where a tree takes one watch at a time, the second would be refused
        again = () => (void subscription.unsubscribe(), watch())
      },
    })
    await again()
    const order = ['subscribe A', 'unsubscribe A', 'subscribe A']
    assert.deepEqual(among(app.log, 'subscribe A', 'unsubscribe A'), order)
  })

  test(`${name}: one that says something as it ends is ended once`, async (t) => {
    let again
    const app = await running(t, kernel, {
      starting: async (watch) => {
        const subscription = await watch()
        again = () => subscription.unsubscribe()
      },
      stopping: () => again(),
      ending: () => again(),
    })
    await app.select('B')
    await app.settled()
    assert.deepEqual(among(app.log, 'unsubscribe A', 'close A', 'open B'), ['unsubscribe A', 'close A', 'open B'])
  })

  test(`${name}: what is read while a click is under way takes back no mark, and is read again however that ends`, async (t) => {
    for (const failing of [false, true]) {
      const staging = Promise.withResolvers()
      const files = { 'a.ts': false }
      const app = await running(t, kernel, { files, staging: staging.promise })
      app.stage('a.ts')
      await turns()
      app.git.changed(['a.ts'])
      await turns()
      const reads = () => among(app.log, 'read A').length
      assert.equal(reads(), 2)
      assert.deepEqual(app.shown().files, { 'a.ts': true })
      if (failing) staging.reject(new Error('locked'))
      else {
        files['a.ts'] = true
        staging.resolve()
      }
      await app.settled()
      assert.ok(reads() > 2)
      assert.deepEqual([app.shown().files, app.shown().error], [{ 'a.ts': !failing }, failing ? 'locked' : null])
    }
  })

  test(`${name}: what another than the panel stages is read by its owner, and shown`, async (t) => {
    for (const failing of [false, true]) {
      const files = { 'a.ts': false }
      const staging = failing ? Promise.reject(new Error('locked')) : undefined
      staging?.catch(() => {})
      const app = await running(t, kernel, { files, staging })
      files['a.ts'] = true
      const ended = await app.ask('code', 'STAGE', { selection: '["1",1,"A"]', paths: ['a.ts'] })
      assert.equal(ended.ok, !failing)
      await app.settled()
      assert.deepEqual(app.shown().files, { 'a.ts': true }, 'one that failed may have staged some')
    }
  })

  test(`${name}: a click on what an owner that has been started again does not have open is taken by nobody`, async (t) => {
    for (const next of ['A', 'B']) {
      const app = await running(t, kernel)
      const clicked = app.screen()
      await app.restart()
      await app.select(next)
      assert.deepEqual(app.shown().files, { 'a.ts': false })
      assert.deepEqual(
        [clicked, app.screen()],
        [{ selection: '["1",1,"A"]' }, { selection: JSON.stringify(['2', 1, next]) }],
        'its owner counts from the beginning, and says which run of it does',
      )
      app.click(clicked, 'a.ts')
      assert.equal(app.shown().staging, 0, 'and marks nothing')
      await app.settled()
      assert.deepEqual(among(app.log, 'stage A', 'stage B'), [])
      const passed = await app.ask('code', 'STAGE', { selection: clicked.selection, paths: ['a.ts'] })
      assert.equal(passed.failure.kind, 'superseded', 'nor by the owner, where the panel let it by')
      app.stage('a.ts')
      await app.settled()
      assert.deepEqual(among(app.log, 'stage A', 'stage B'), [`stage ${next}`])
    }
  })

  test(`${name}: whichever of the panel and the owner starts again, the panel shows what is selected`, async (t) => {
    const app = await running(t, kernel)
    await app.settled()
    const before = app.shown()
    assert.deepEqual(before, { selection: '["1",1,"A"]', files: { 'a.ts': false }, staging: 0, error: null })
    await app.again('panel')
    await app.settled()
    assert.deepEqual(app.shown(), before, 'a panel that starts asks its owner')
    app.stage('a.ts')
    await app.settled()
    assert.deepEqual(among(app.log, 'stage A'), ['stage A'], 'and its clicks are taken')
    await app.restart()
    await turns()
    const none = { selection: null, files: {}, staging: 0, error: null }
    assert.deepEqual(app.shown(), none, 'an owner that starts has none, and says so')
    await app.again('panel')
    await turns()
    assert.deepEqual([app.shown(), app.defects], [none, []])
  })

  test(`${name}: a click from before the panel started again is of what it was`, async (t) => {
    const app = await running(t, kernel)
    await app.again('panel')
    await turns()
    const clicked = app.screen()
    await app.select('B')
    await app.again('panel')
    await turns()
    assert.deepEqual([clicked, app.screen()], [{ selection: '["1",1,"A"]' }, { selection: '["1",2,"B"]' }])
    app.click(clicked, 'a.ts')
    assert.equal(app.shown().staging, 0)
    await app.settled()
    assert.deepEqual(among(app.log, 'stage A', 'stage B'), [])
  })

  test(`${name}: whatever asks for a read faster than one ends hides nothing, and is read for together once it has`, async (t) => {
    const asking = {
      'what changes': (app) => app.git.changed(['a.ts']),
      'what is checked': (app) => void app.check(),
      'what is clicked': (app) => app.stage('a.ts'),
      'a panel that starts': (app) => app.tell('git', { type: 'SHOW' }),
      'whoever asks': (app) => app.tell('git', { type: 'READ', selection: app.screen().selection }),
    }
    for (const [what, ask] of Object.entries(asking)) {
      const reads = []
      let free = false
      const reading = () => new Promise((resolve) => (reads.push(resolve), free && resolve()))
      const files = { 'a.ts': false }
      const app = await running(t, kernel, { files, reading })
      await turns()
      for (let i = 0; i < 3; i++) {
        files[`new ${i}`] = false
        for (let j = 0; j < 3; j++) {
          ask(app)
          await turns()
        }
        assert.equal(reads.length, i + 1, `one read is under way, and it goes on with ${what}`)
        reads[i]()
        await turns()
        assert.ok(`new ${i}` in app.shown().files, `it is shown with ${what}`)
        assert.equal(reads.length, i + 2, 'and one is begun for all that asked')
      }
      reads.at(-1)()
      await app.settled()
      assert.equal(reads.length, 4, 'with none after it, as nothing asked since')
      ask(app)
      await turns()
      assert.equal(reads.length, 5, 'until something does')
      free = true
      reads.at(-1)()
      await app.settled()
      assert.deepEqual([app.failure(), app.defects], [null, []])
    }
  })

  test(`${name}: a read that began before a file was staged does not say that it is not, and one that begins after may`, async (t) => {
    const reads = []
    const files = { 'a.ts': false, 'b.ts': false }
    const app = await running(t, kernel, { files, reading: () => new Promise((resolve) => reads.push(resolve)) })
    await turns()
    // From elsewhere than the panel, which marks nothing for it
    const asked = app.ask('git', 'STAGE', { selection: app.screen().selection, paths: ['a.ts'] })
    assert.deepEqual(await asked, { ok: true, value: ['a.ts'] })
    reads[0]()
    await turns()
    assert.deepEqual(app.shown().files, { 'a.ts': true, 'b.ts': false })
    // Taken back by another program before it is read again
    reads[1]()
    await app.settled()
    assert.deepEqual([reads.length, app.shown().files], [2, files])
    // Nor is what was staged with none under way said of one that begins after it
    const later = app.ask('git', 'STAGE', { selection: app.screen().selection, paths: ['b.ts'] })
    assert.deepEqual(await later, { ok: true, value: ['b.ts'] })
    await turns()
    reads[2]()
    await app.settled()
    assert.deepEqual([reads.length, app.shown().files], [3, files])
  })

  test(`${name}: all that is staged while one read goes on is shown as staged when that read ends`, async (t) => {
    const reads = []
    const files = { 'a.ts': false, 'b.ts': false, 'c.ts': false }
    const app = await running(t, kernel, { files, reading: () => new Promise((resolve) => reads.push(resolve)) })
    await turns()
    const { selection } = app.screen()
    for (const paths of [['a.ts'], ['b.ts']])
      assert.deepEqual(await app.ask('git', 'STAGE', { selection, paths }), { ok: true, value: paths })
    reads[0]()
    await turns()
    assert.deepEqual(app.shown().files, { 'a.ts': true, 'b.ts': true, 'c.ts': false })
    reads[1]()
    await app.settled()
    assert.deepEqual([reads.length, app.shown().files], [2, files])
  })

  test(`${name}: what was staged in a selection is not said of the next, whose files have the same names`, async (t) => {
    const reads = []
    const staging = Promise.withResolvers()
    const app = await running(t, kernel, {
      staging: staging.promise,
      reading: () => new Promise((resolve) => reads.push(resolve)),
    })
    await turns()
    const selection = app.screen().selection
    const asked = [app.ask('git', 'STAGE', { selection, paths: ['a.ts'] })]
    await turns()
    staging.resolve()
    await asked[0]
    asked.push(app.ask('git', 'STAGE', { selection, paths: ['a.ts'] }))
    await app.select('B')
    for (const read of reads) read()
    await Promise.all(asked)
    await turns()
    for (const read of reads) read()
    await app.settled()
    assert.deepEqual(app.shown(), { selection: '["1",2,"B"]', files: { 'a.ts': false }, staging: 0, error: null })
  })

  test(`${name}: a read that nobody waits for any longer is not followed by another, whatever changes`, async (t) => {
    const reads = []
    const app = await running(t, kernel, { reading: () => new Promise((resolve) => reads.push(resolve)) })
    await turns()
    app.git.changed(['a.ts'])
    app.tell('git', { type: 'CLOSE' })
    await turns()
    reads[0]()
    await app.settled()
    assert.deepEqual([reads.length, among(app.log, 'close A')], [1, ['close A']])
  })

  test(`${name}: a read that fails while files change is said, and what is read after it is shown`, async (t) => {
    const reads = []
    const app = await running(t, kernel, {
      reading: () => new Promise((resolve, reject) => reads.push([resolve, reject])),
    })
    await turns()
    for (let i = 0; i < 2; i++) {
      app.git.changed(['a.ts'])
      reads[i][1](new Error(`locked ${i}`))
      await turns()
      assert.deepEqual([reads.length, app.failure()], [i + 2, `locked ${i}`])
    }
    app.git.changed(['a.ts'])
    reads[2][0]()
    await turns()
    assert.deepEqual([app.failure(), app.shown().files], [null, { 'a.ts': false }], 'though they still change')
    reads[3][0]()
    await app.settled()
    assert.deepEqual([reads.length, app.failure()], [4, null])
  })

  test(`${name}: a check says that nothing watches where a watcher started without the watch it could not have`, async (t) => {
    let full = true
    const watching = async (watch) => {
      if (!full) await watch()
    }
    const app = await running(t, kernel, { starting: watching, checking: watching })
    assert.deepEqual(await app.check(), { ok: true, value: false })
    full = false
    assert.deepEqual(await app.check(), { ok: true, value: true }, 'until a check has it watch')
  })

  test(`${name}: a check says that nothing watches where the watch there was has ended, or one of them could not be had`, async (t) => {
    const watched = []
    const twice = async (watch) => watched.push(await watch(), await watch())
    let failed = false
    const app = await running(t, kernel, { starting: twice, failed: () => failed })
    assert.deepEqual(await app.check(), { ok: true, value: true }, 'a watcher may have more than one')
    // One is on the files and one on what git keeps, and only its repository knows that both should be there
    failed = true
    assert.deepEqual(await app.check(), { ok: true, value: false })
    failed = false
    for (const one of watched) await one.unsubscribe()
    assert.deepEqual(await app.check(), { ok: true, value: false })
  })

  test(`${name}: a watcher that did not start is not asked to check, and nothing is said to watch`, async (t) => {
    const app = await running(t, kernel, { starting: fails('too many watches') })
    assert.deepEqual(await app.check(), { ok: true, value: false })
    assert.deepEqual(among(app.log, 'stop A', 'check A'), ['stop A'])
  })

  test(`${name}: what changed is forgotten before anyone is told of it`, async (t) => {
    const app = await running(t, kernel)
    await app.settled()
    const from = app.log.length
    app.git.changed(['a.ts'])
    await app.settled()
    assert.deepEqual(app.log.slice(from), ['note A', 'read A'])
    const noted = []
    const other = await running(t, kernel, { noting: (changed) => noted.push(changed) })
    const told = [['a.ts', 'b.ts'], 'index', null]
    for (const changed of told) other.git.changed(changed)
    await other.settled()
    assert.deepEqual(noted, told, 'as its watcher told it')
  })

  test(`${name}: a check of what is let go meanwhile does not say that it is watched`, async (t) => {
    const checking = Promise.withResolvers()
    const app = await running(t, kernel, { checking: () => checking.promise })
    const asked = app.check()
    await turns()
    await app.select('B')
    checking.resolve()
    assert.deepEqual(await asked, { ok: true, value: false })
  })

  test(`${name}: a watcher that still starts is told once another is selected`, async (t) => {
    const started = Promise.withResolvers()
    let signal
    const app = await running(t, kernel, { starting: (_watch, given) => ((signal = given), started.promise) })
    assert.equal(signal.aborted, false)
    await app.select('B')
    assert.equal(signal.aborted, true)
    started.resolve()
  })

  test(`${name}: how a watch failed to end is said once, though its watcher says so too`, async (t) => {
    const unsubscribing = Promise.withResolvers()
    const app = await running(t, kernel, { unsubscribing: unsubscribing.promise })
    await app.select('B')
    unsubscribing.reject(new Error('still open'))
    await app.settled()
    assert.equal(app.failure().split('still open').length, 2, app.failure())

    // Of two, whichever of them it says
    for (const which of [0, 1]) {
      const watched = []
      let ends = 0
      const two = await running(t, kernel, {
        starting: async (watch) => watched.push(await watch(), await watch()),
        ending: () => {
          throw new Error(`still open ${++ends}`)
        },
        stopping: async () => {
          const ended = await Promise.allSettled(watched.map((one) => one.unsubscribe()))
          throw ended[which].reason
        },
      })
      await two.select('B')
      await two.settled()
      for (const said of ['still open 1', 'still open 2'])
        assert.equal(two.failure().split(said).length, 2, `${said}: ${two.failure()}`)
    }
  })

  test(`${name}: how each watch failed to end is said, beside what its watcher makes of that`, async (t) => {
    const watched = []
    let ends = 0
    const app = await running(t, kernel, {
      starting: async (watch) => watched.push(await watch(), await watch()),
      ending: () => {
        throw new Error(`still open ${++ends}`)
      },
      stopping: async () => {
        const ended = await Promise.allSettled(watched.map((one) => one.unsubscribe()))
        throw new Error(`${ended.filter(({ status }) => status === 'rejected').length} watches were left`)
      },
    })
    await app.select('B')
    await app.settled()
    for (const said of ['2 watches were left', 'still open 1', 'still open 2'])
      assert.equal(app.failure().split(said).length, 2, `${said}: ${app.failure()}`)
  })

  test(`${name}: what was asked of a selection before a restart is nothing to the same one after it`, async (t) => {
    for (const when of ['nobody runs', 'none is selected', 'it is under way']) {
      const files = { 'a.ts': false }
      const staging = Promise.withResolvers()
      const app = await running(t, kernel, { files, staging: staging.promise })
      if (when === 'it is under way') {
        app.stage('a.ts')
        await turns()
      }
      const before = app.screen()
      const restarted = app.restart(() => when === 'nobody runs' && app.click(before, 'a.ts'))
      staging.resolve()
      await restarted
      if (when === 'none is selected') app.click(before, 'a.ts')
      await app.select('A')
      await app.settled()
      assert.deepEqual([before.selection, app.shown().selection], ['["1",1,"A"]', '["2",1,"A"]'])
      assert.deepEqual([app.shown().staging, app.shown().error], [0, null], when)
      files['b.ts'] = false
      app.git.changed(['b.ts'])
      await app.settled()
      assert.deepEqual(app.shown().files, files, `what changes after it is shown, where ${when}`)
    }
  })

  test(`${name}: a watch that lands late and whose check cannot be looked at is ended too`, async (t) => {
    const landing = Promise.withResolvers()
    const app = await running(t, kernel, {
      subscribing: landing.promise,
      seen: fails('cannot be looked at'),
      starting: (watch) => {
        void watch().catch(() => {})
        throw new Error('timed out')
      },
      stopping: () => {},
    })
    await app.select('B')
    landing.resolve()
    await app.settled()
    const order = ['subscribed A', 'unsubscribe A', 'close A', 'open B']
    assert.deepEqual(among(app.log, ...order), order)
  })

  test(`${name}: a click that fails takes back what it marked, and not what was staged before it`, async (t) => {
    let reading
    const a = { files: { 'a.ts': true, 'b.ts': false }, reading: () => reading?.() }
    const app = await running(t, kernel, a)
    a.staging = Promise.reject(new Error('locked'))
    a.staging.catch(() => {})
    reading = fails('locked too')
    app.stage('a.ts', 'b.ts')
    assert.deepEqual(app.shown().files, { 'a.ts': true, 'b.ts': true })
    await app.settled()
    assert.deepEqual(app.shown().files, { 'a.ts': true, 'b.ts': false })
    assert.equal(app.failure(), 'locked too')
    // Nor is one marked for what every object has by its name
    app.stage('constructor', '__proto__')
    assert.deepEqual(Object.keys(app.shown().files), ['a.ts', 'b.ts', 'constructor', '__proto__'])
    await app.settled()
    assert.deepEqual(Object.keys(app.shown().files), ['a.ts', 'b.ts'])
    // Until it can be read again
    reading = undefined
    app.git.changed(['a.ts'])
    await app.settled()
    assert.equal(app.failure(), null)
  })

  test(`${name}: a file that is clicked again and again is marked while any click is under way, and after where one staged it`, async (t) => {
    // How each click ends, in turn, with none of them read after
    for (const ends of [
      [false, true],
      [true, false],
      [false, false],
      [false, true, false],
      [true, false, true],
    ]) {
      let reading
      const a = { files: { 'a.ts': false }, reading: () => reading?.() }
      const app = await running(t, kernel, a)
      const stages = ends.map(() => Promise.withResolvers())
      const click = async (at) => {
        a.staging = stages[at].promise
        app.stage('a.ts')
        await turns()
      }
      await click(0)
      await click(1)
      reading = fails('locked too')
      for (const [at, staged] of ends.entries()) {
        if (staged) stages[at].resolve()
        else stages[at].reject(new Error('locked'))
        await turns()
        // A third comes once the first has ended
        if (at === 0 && ends.length > 2) await click(2)
        const all = at === ends.length - 1
        assert.deepEqual(app.shown().files, { 'a.ts': !all || ends.includes(true) }, `${ends}, ${at}`)
      }
      await app.settled()
      assert.equal(app.shown().staging, 0)
      assert.equal(app.shown().error, ends.at(-1) ? null : 'locked', 'and why is said until one goes well')
    }
  })

  test(`${name}: a click takes back the marks it made and no other, whatever it names and in whatever order they end`, async (t) => {
    for (const [first, second, left] of [
      [['a.ts'], ['b.ts'], ['b.ts']],
      [['b.ts'], ['a.ts'], ['a.ts']],
      [['a.ts', 'a.ts'], ['a.ts'], ['a.ts']],
      [['b.ts', 'b.ts'], ['a.ts'], ['a.ts']],
    ]) {
      const a = { files: { 'a.ts': false, 'b.ts': false } }
      const app = await running(t, kernel, a)
      const [one, other] = [Promise.withResolvers(), Promise.withResolvers()]
      const under = () => Object.keys(app.shown().files).filter((path) => app.shown().files[path])
      a.staging = one.promise
      app.stage(...first)
      await turns()
      a.staging = other.promise
      app.stage(...second)
      await turns()
      assert.deepEqual(under().sort(), [...new Set([...first, ...second])].sort())
      one.reject(new Error('locked'))
      await turns()
      assert.deepEqual(under(), left, `${first} ended before ${second}`)
      other.reject(new Error('locked'))
      await app.settled()
      assert.deepEqual([under(), app.shown().staging], [[], 0], 'and nothing is left of either')
    }
  })

  test(`${name}: a file that is no change once it is staged is not shown, however late its click is told that`, async (t) => {
    const told = Promise.withResolvers()
    const files = { 'c.ts': false }
    const app = await running(t, kernel, {
      files,
      // Passes on what is asked as `code` does, and what it is answered later than the panel is shown what was read
      code: state()({
        answers: (answer) => ({
          STAGE: answer({
            work: async (args, { ask }) => {
              const answered = await ask('commit', 'STAGE', args)
              delete files['c.ts']
              app.git.changed(['c.ts'])
              await told.promise
              return answered
            },
            done: (outcome) => outcome.ok && outcome.value.ok && outcome.value.value,
          }),
        }),
      }),
    })
    app.stage('c.ts')
    await turns(20)
    assert.deepEqual(app.shown().files, { 'a.ts': false, 'c.ts': true }, 'it is marked until its click ends')
    told.resolve()
    await app.settled()
    assert.deepEqual(app.shown(), { selection: '["1",1,"A"]', files: { 'a.ts': false }, staging: 0, error: null })
  })

  test(`${name}: a click that reaches the owner that was started since is taken by nobody, over a store that is behind`, async (t) => {
    for (const again of [['git'], ['panel', 'git'], ['git', 'panel']])
      for (const next of ['A', 'B']) {
        const store = behind()
        const app = await running(t, kernel, { store })
        const kept = async (n = 1) => {
          for (let i = 0; i < n; i++) {
            store.flush()
            await turns(2)
          }
        }
        /** Starts it again once its stop has ended, for which what it did is kept. */
        const restarted = async (ref) => {
          let done = false
          const ended = (ref === 'git' ? app.restart() : app.again(ref)).then(() => (done = true))
          while (!done) await kept()
          await ended
        }
        await kept(12)
        const clicked = app.screen()
        assert.deepEqual([clicked.selection, app.shown().files], ['["1",1,"A"]', { 'a.ts': false }])
        // What was clicked is on its way as they are started again, and is clicked once more after
        app.click(clicked, 'a.ts')
        for (const ref of again) await restarted(ref)
        void app.select(next)
        await kept(12)
        app.click(clicked, 'a.ts')
        await kept(12)
        assert.equal(app.screen().selection, JSON.stringify(['2', 1, next]))
        const first = among(app.log, 'stage A', 'stage B', `open ${next}`)
        assert.deepEqual(first.slice(first.lastIndexOf(`open ${next}`) + 1), [], `${again} and then ${next}`)
        assert.deepEqual(app.shown().staging, 0)
      }
  })

  test(`${name}: what is read while a click is under way is shown beside its mark, and as it was where that fails`, async (t) => {
    const files = { 'a.ts': false }
    const app = await running(t, kernel, { files })
    await app.stop('code')
    app.stage('a.ts')
    app.tell('panel', { type: 'STATUS', selection: app.shown().selection, files: { ...files, 'b.ts': false } })
    assert.deepEqual(app.shown().files, { 'a.ts': true, 'b.ts': false })
    await app.settled()
    assert.notEqual(app.shown().error, null, 'nobody was there to stage it')
    assert.deepEqual(app.shown().files, { 'a.ts': false, 'b.ts': false })
    app.tell('panel', { type: 'STATUS', selection: '["1",1,"B"]', files: {} })
    assert.deepEqual(app.shown().files, { 'a.ts': false, 'b.ts': false }, 'and what is of another is not shown')
  })

  test(`${name}: a panel told again of the selection it shows keeps its files, its marks and what went wrong`, async (t) => {
    const staging = Promise.withResolvers()
    const app = await running(t, kernel, { files: { 'b.ts': false }, staging: staging.promise })
    app.stage('a.ts')
    await turns()
    const before = app.shown()
    assert.deepEqual([before.files, before.staging], [{ 'a.ts': true, 'b.ts': false }, 1])
    app.tell('panel', { type: 'SELECTED', selection: before.selection })
    assert.deepEqual(app.shown(), before)
    staging.reject(new Error('locked'))
    await app.settled()
    const failed = app.shown()
    assert.deepEqual([failed.staging, failed.error], [0, 'locked'])
    app.tell('panel', { type: 'SELECTED', selection: before.selection })
    assert.deepEqual(app.shown(), failed)
  })

  test(`${name}: a stage of what was selected before has nothing read of what is selected now`, async (t) => {
    const staging = Promise.withResolvers()
    const app = await running(t, kernel, { staging: staging.promise })
    app.stage('a.ts')
    await turns()
    await app.select('B')
    staging.resolve()
    await app.settled()
    assert.deepEqual(among(app.log, 'stage A', 'read B'), ['stage A', 'read B'])
    app.tell('git', { type: 'READ', selection: '["1",1,"A"]' })
    await app.settled()
    assert.equal(among(app.log, 'read B').length, 1, 'nor has whoever is late to ask for that')
  })

  test(`${name}: a watch whose check cannot be looked at is ended before its repository is closed`, async (t) => {
    for (const failing of [false, true]) {
      const unsubscribing = failing ? Promise.reject(new Error('still open')) : undefined
      unsubscribing?.catch(() => {})
      const app = await running(t, kernel, { seen: fails('cannot be looked at'), unsubscribing })
      assert.deepEqual(app.shown().files, { 'a.ts': false }, 'meanwhile it is used as one that nothing watches')
      await app.select('B')
      await app.settled()
      const order = ['subscribed A', 'unsubscribe A', 'close A', ...(failing ? [] : ['open B'])]
      assert.deepEqual(among(app.log, 'subscribed A', 'unsubscribe A', 'close A', 'open B'), order)
      assert.equal(app.failure()?.includes('still open') ?? false, failing)
    }
  })

  test(`${name}: a session that is let go begins and notes nothing more, while work still borrows it`, async (t) => {
    const staging = Promise.withResolvers()
    let subscription
    let again
    const app = await running(t, kernel, {
      staging: staging.promise,
      looking: () => app.log.push('look'),
      starting: async (watch) => {
        subscription = await watch()
        again = watch
      },
    })
    app.stage('a.ts')
    await turns()
    const { changed } = app.git
    changed(['a.ts'])
    await app.select('B')
    assert.deepEqual(among(app.log, 'stage A', 'note A', 'close A', 'open B'), ['stage A', 'note A'])
    changed(['a.ts'])
    await assert.rejects(again(), /being closed/)
    await assert.rejects(subscription.check({ ignore: [] }), /being closed/)
    assert.deepEqual(among(app.log, 'note A', 'look', 'subscribe A', 'unsubscribe A'), ['subscribe A', 'note A'])
    staging.resolve()
    await app.settled()
    assert.deepEqual(among(app.log, 'unsubscribe A', 'close A', 'open B'), ['unsubscribe A', 'close A', 'open B'])
  })

  test(`${name}: what a cleanup throws is said as it was, an error or not, and whoever asked for it hears of it`, async (t) => {
    const text = await running(t, kernel, {
      closing: () => {
        throw 'index.lock is held'
      },
    })
    await text.select('B')
    await text.settled()
    assert.ok(text.failure().includes('index.lock is held'), text.failure())

    let heard
    const why = new Error('still open')
    const unsubscribing = Promise.reject(why)
    unsubscribing.catch(() => {})
    const app = await running(t, kernel, {
      unsubscribing,
      stopping: (subscription) => subscription.unsubscribe().catch((error) => void (heard = error)),
    })
    await app.select('B')
    await app.settled()
    assert.equal(heard, why)
    assert.ok(app.failure().includes('still open'), 'though its watcher kept that to itself')
  })

  test(`${name}: a file is marked as its stage ended, though what is there cannot be read after it`, async (t) => {
    for (const failing of [false, true]) {
      const staging = Promise.withResolvers()
      let reading
      const app = await running(t, kernel, { staging: staging.promise, reading: () => reading?.() })
      app.stage('a.ts')
      await turns()
      assert.deepEqual(app.shown().files, { 'a.ts': true })
      reading = fails('locked too')
      if (failing) staging.reject(new Error('locked'))
      else staging.resolve()
      await app.settled()
      assert.deepEqual([app.shown().files, app.shown().error], [{ 'a.ts': !failing }, failing ? 'locked' : null])
      assert.equal(app.failure(), 'locked too')
    }
  })

  test(`${name}: a stage that fails once another is selected is superseded, for whoever asked`, async (t) => {
    const staging = Promise.withResolvers()
    const app = await running(t, kernel, { staging: staging.promise })
    const asked = app.ask('code', 'STAGE', { selection: app.shown().selection, paths: ['a.ts'] })
    await turns()
    await app.select('B')
    staging.reject(new Error('locked'))
    const { failure } = await asked
    assert.deepEqual([failure.kind, failure.message], ['superseded', 'locked'])
  })
}
