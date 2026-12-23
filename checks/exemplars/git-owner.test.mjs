// How the Git owner's session ends when what it is given fails, is late or cannot be read, over a table in place of
// git: whatever was begun has ended before its repository is closed, and no other opens after one that is not known to
// have. checks/real/git-owner.test.mjs has the same owner over real git.
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { code, commit, owner, panel } from '../../exemplars/git-owner.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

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
 * `unsubscribing` are waited for, `starting`, `stopping` and `closing` are done in place of what does nothing wrong,
 * and `making` is done before a watcher is made.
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
      return {
        noteChanged: () => log.push(`note ${directory}`),
        stageFiles: async () => {},
        readStatus: async () => ({ 'a.ts': false }),
        close: async () => {
          log.push(`close ${directory}`)
          if (directory === 'A') await a.closing?.()
        },
      }
    },
    subscribe: async (directory, _changed, ...more) => {
      log.push(`subscribe ${directory}`)
      assert.deepEqual(more, ['more'], 'whatever else a watcher gives it')
      if (directory === 'A') await a.subscribing
      log.push(`subscribed ${directory}`)
      return {
        unsubscribe: async () => {
          log.push(`unsubscribe ${directory}`)
          if (directory === 'A') await a.unsubscribing
          log.push(`unsubscribed ${directory}`)
        },
        ...(a.looking && { check: (options) => a.looking(options) }),
      }
    },
    watcher: (directory, _repository, subscribe) => {
      const its = directory === 'A' ? a : {}
      its.making?.()
      const watch = async () => (subscribed = await subscribe(directory, () => {}, 'more'))
      return {
        setChangeCallback: (callback) => (git.changed = callback),
        startWatching: async () => await (its.starting ?? watch)(watch),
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
  const sys = runtime(kernel)({ clock, onDefect: ({ message }) => defects.push(message) })
  const at = Object.fromEntries(
    Object.entries({ panel, git: owner(git), commit, code }).map(([ref, one]) => [ref, sys.start(ref, one)]),
  )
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
    settled: () => sys.settled(),
    shown: () => sys.read(at.panel).data,
    failure: () => sys.read(at.git).data.failure,
    check: () => sys.ask(at.git, 'CHECK').outcome,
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
    const landing = Promise.withResolvers()
    const app = await running(t, kernel, {
      subscribing: landing.promise,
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
      assert.deepEqual(among(closed.log, 'close A'), ['close A'])
      await closed.select('B')
      await closed.settled()
      assert.ok(closed.log.includes('open B'), 'one that was closed is no reason to open no other')
      for (const which of ['making', 'closing', 'both']) {
        const app = await running(t, kernel, {
          making: which === 'closing' ? fails('no watcher') : wrong('no watcher'),
          closing: which === 'making' ? fails('still locked') : wrong('still locked'),
        })
        await app.select('B')
        await app.settled()
        assert.ok(!app.log.includes('open B'), `${which}: ${app.log.join()}`)
        assert.ok(app.failure().includes('it was not closed'), app.failure())
      }
    }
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
    assert.deepEqual(await app.check(), { ok: true, value: true })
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
    looking.resolve()
    await app.settled()
    assert.deepEqual(among(app.log, 'close A', 'open B'), ['close A', 'open B'])
    // A watcher closes one that cannot be, and opens it again
    await running(t, kernel, { starting: async (watch) => (subscription = await watch()) })
    assert.ok(!('check' in subscription))
  })
}
