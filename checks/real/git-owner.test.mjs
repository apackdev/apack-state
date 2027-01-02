// The owner of a repository and its watcher, over real git in repositories made for each test and thrown away. What
// has to be slow is slow in git itself: a filter that git runs on what it adds waits for a file to be there. The
// watcher keeps to what the one in `@apackdev/git` does where that matters: a watch that reports an error is closed at
// once, how that went is dropped, and `stopWatching` neither joins nor mentions it.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { code, commit, marked, owner, panel } from '../../exemplars/git-owner.ts'
import { state, system } from '../../package/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { clock, sqliteStore } from './sqlite-store.mjs'

const git = (cwd, ...args) =>
  new Promise((resolve, reject) => {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    execFile('git', args, { cwd, env }, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  })
const until = async (what, met) => {
  // Git takes as long as it takes, on a machine that is busy with something else too
  for (const end = Date.now() + 30_000; Date.now() < end;) {
    if (await met()) return
    await sleep(5)
  }
  assert.fail(`never: ${what}`)
}

const endings = new WeakMap()
/** Done once the test is, the last given first: a system stops before what it works in is removed. */
const last = (t, end) => {
  if (!endings.has(t)) {
    const ends = []
    endings.set(t, ends)
    t.after(async () => {
      for (const one of ends.reverse()) await one()
    })
  }
  endings.get(t).push(end)
}
const release = (directory) => writeFileSync(join(directory, '.git/go'), '')

/** A repository with two files that have changed since its one commit. What is added to it waits for `go()`. */
const disposable = async (t, slow = false) => {
  const directory = mkdtempSync(join(tmpdir(), 'apack-git-owner-'))
  last(t, () => rmSync(directory, { recursive: true, force: true }))
  await git(directory, 'init', '-q', '-b', 'main')
  for (const [key, value] of Object.entries({ 'user.name': 'nobody', 'user.email': 'nobody@example.invalid' }))
    await git(directory, 'config', key, value)
  for (const file of ['a.ts', 'b.ts']) writeFileSync(join(directory, file), 'one\n')
  await git(directory, 'add', '.')
  await git(directory, 'commit', '-qm', 'one')
  if (slow) {
    const [at, went] = ['.git/at', '.git/go'].map((file) => join(directory, file))
    await git(
      directory,
      'config',
      'filter.slow.clean',
      `touch '${at}'; while [ ! -f '${went}' ]; do sleep 0.01; done; cat`,
    )
    writeFileSync(join(directory, '.git/info/attributes'), '*.ts filter=slow\n')
  }
  for (const file of ['a.ts', 'b.ts']) writeFileSync(join(directory, file), 'two, and longer\n')
  return {
    directory,
    staged: async () =>
      (await git(directory, 'diff', '--cached', '--name-only', '--no-ext-diff')).split('\n').filter(Boolean),
    adding: () => until('git reached the filter', () => existsSync(join(directory, '.git/at'))),
    go: () => release(directory),
  }
}

/** A store that has each step for good only once it is flushed, so what is read stays behind what was done. */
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

/** Starts the four that the exemplar is of. */
const all = (sys, real) => ({
  panel: sys.start('panel', panel),
  git: sys.start('git', owner(real.git), { run: '1' }),
  commit: sys.start('commit', commit),
  code: sys.start('code', code),
})

/** Real git and a real watch, with what is done to them in order, and where a test says so what goes wrong. */
const platform = ({ startFails, checkFails, checking = async () => {}, unsubscribe = async () => {} } = {}) => {
  const log = []
  const watches = []
  const live = new Set()
  return {
    log,
    watches,
    live,
    git: {
      repository: (directory) => {
        const handle = { directory, closed: false, running: 0 }
        live.add(handle)
        log.push(['open', directory])
        const run = async (...args) => {
          assert.equal(handle.closed, false, 'nothing is asked of a repository that was closed')
          handle.running++
          try {
            return await git(directory, ...args)
          } finally {
            handle.running--
          }
        }
        return {
          hasWatchFailed: false,
          noteChanged: (changed) => log.push(['note', changed]),
          // One argument, as the real one has: there is nothing to stop it with
          stageFiles: async (...given) => {
            assert.equal(given.length, 1)
            log.push(['stage', directory, ...given[0]])
            await run('add', '--', ...given[0])
            log.push(['staged', directory])
          },
          readStatus: async () => {
            log.push(['read', directory])
            const lines = (await run('status', '--porcelain', '--no-renames')).split('\n').filter(Boolean)
            return Object.fromEntries(lines.map((line) => [line.slice(3), line[0] !== ' ' && line[0] !== '?']))
          },
          close: async () => {
            assert.equal(handle.running, 0, 'a repository is closed with nothing running in it')
            handle.closed = true
            live.delete(handle)
            log.push(['close', directory])
          },
        }
      },
      subscribe: async (directory, changed) => {
        const files = watch(directory, () => changed(null))
        const one = { directory, changed, open: true }
        watches.push(one)
        return {
          unsubscribe: async () => {
            log.push(['unsubscribe', directory])
            files.close()
            await unsubscribe(directory)
            one.open = false
            log.push(['unsubscribed', directory])
          },
        }
      },
      watcher: (directory, _repository, subscribe) => {
        let subscription
        let callback
        const establish = async () => {
          subscription ??= await subscribe(directory, (error) => {
            if (error) {
              const failed = subscription
              subscription = undefined
              void failed?.unsubscribe().catch(() => {})
            }
            callback(error ? null : ['a.ts'])
          })
        }
        return {
          setChangeCallback: (told) => (callback = told),
          startWatching: async () => {
            if (startFails) throw new Error('too many watches')
            await establish()
          },
          check: async () => {
            log.push(['check', directory])
            await checking()
            log.push(['checked', directory])
            if (checkFails) throw new Error('git was not found')
            await establish()
          },
          stopWatching: async () => {
            const last = subscription
            subscription = undefined
            await last?.unsubscribe().catch(() => {})
          },
        }
      },
    },
  }
}

const running = async (t, start, real, options = {}) => {
  const store = sqliteStore()
  const defects = []
  const steps = []
  const sys = start({
    clock,
    store,
    onDefect: ({ message }) => defects.push(message),
    log: (step) => steps.push(step),
    ...options,
  })
  last(t, async () => {
    // A test that failed may not have let git go on, which the system waits for
    for (const [what, directory] of real.log) if (what === 'open') release(directory)
    sys.close()
    await sys.settled()
    store.close()
    assert.equal(real.live.size, 0, 'every repository was closed')
  })
  const at = all(sys, real)
  return {
    defects,
    steps,
    settled: () => sys.settled(),
    stop: (name) => sys.stop(at[name]),
    restart: () => void (at.git = sys.start('git', owner(real.git), { run: '2' })),
    ask: (name, what, args = {}) => sys.ask(at[name], what, args).outcome,
    read: (name) => sys.read(at[name]),
    select: (directory) => sys.send(at.git, { type: 'SELECT', directory }),
    close: () => sys.send(at.git, { type: 'CLOSE' }),
    /** What is clicked is of what was read last, as it is on a screen. */
    stage: (...paths) => {
      const { selection } = sys.read(at.panel).data
      return sys.send(at.panel, { type: 'STAGE', selection, paths })
    },
    shown: () => {
      const { selection, files, staging, error } = sys.read(at.panel).data
      return { selection, files: marked({ files, staging }), staging: staging.length, error }
    },
    until: (what, is) => until(what, () => is(sys.read(at.panel).data)),
  }
}

for (const [name, start] of [
  ['reference', runtime(reference)],
  ['core (package)', system],
]) {
  // holds: held.borrow-target
  test(`${name}: a file is staged in the repository it was clicked in, with A, B and A again selected while git writes`, async (t) => {
    const [a, b] = await Promise.all([disposable(t, true), disposable(t)])
    const real = platform()
    const app = await running(t, start, real)
    app.select(a.directory)
    await app.until('A is shown', ({ files }) => files['a.ts'] === false && files['b.ts'] === false)
    app.stage('a.ts')
    await until('it is marked at once', () => app.shown().files['a.ts'] === true)
    await a.adding()
    app.select(b.directory)
    app.stage('b.ts')
    app.select(a.directory)
    await until('the last is selected', () => app.shown().selection === JSON.stringify(['1', 3, a.directory]))
    assert.deepEqual(app.shown().files, {}, 'nothing marked in one selection is marked in the next')
    assert.equal(real.live.size, 1, 'the first is open for as long as git writes to it')
    assert.ok(!real.log.some(([what]) => what === 'close'))
    a.go()
    // It was staged where it was clicked. The one for B was never begun, in B or in A
    await app.until('A is read anew', ({ files }) => files['a.ts'] === true && files['b.ts'] === false)
    assert.deepEqual([await a.staged(), await b.staged()], [['a.ts'], []])
    assert.equal(app.shown().error, null, 'and how either ended is no error of the last')
    app.stage('b.ts')
    await until('both are staged', async () => (await a.staged()).length === 2)
    assert.deepEqual(await b.staged(), [])
    assert.deepEqual(
      real.log.filter(([what]) => what === 'stage').map(([, ...given]) => given),
      [
        [a.directory, 'a.ts'],
        [a.directory, 'b.ts'],
      ],
    )
    assert.deepEqual(app.defects, [])
  })

  // The panel's data is ahead of the screen until its store has it for good, and the click is of what is on the screen
  for (const [since, more] of [
    ['nothing else', []],
    ['another repository', ['b']],
    ['the same one again', ['b', 'a']],
  ])
    test(`${name}: a click stages in the repository on the screen or in none, with ${since} selected since`, async (t) => {
      const repositories = { a: await disposable(t), b: await disposable(t) }
      const real = platform()
      const store = behind()
      const defects = []
      // Git takes as long as it takes, and the store is flushed only as it is looked at
      const sync = { softMs: 60_000, hardMs: 120_000 }
      const sys = start({ clock, store, sync, onDefect: ({ message }) => defects.push(message) })
      const shows = (what, met) => until(what, () => (store.flush(), met()))
      last(t, async () => {
        sys.close()
        let ended = false
        void sys.settled().then(() => (ended = true))
        await shows('it is settled', () => ended)
      })
      const at = all(sys, real)
      const screen = () => sys.read(at.panel)?.data
      const click = () => {
        const { selection } = screen()
        void sys.send(at.panel, { type: 'STAGE', selection, paths: ['a.ts'] })
      }
      const select = (which) => void sys.send(at.git, { type: 'SELECT', directory: repositories[which].directory })
      const staged = async () => [await repositories.a.staged(), await repositories.b.staged()]
      select('a')
      await shows('A is on the screen', () => screen()?.files['a.ts'] === false)
      for (const which of more) select(which)
      assert.equal(screen().selection, JSON.stringify(['1', 1, repositories.a.directory]), 'which it still is')
      click()
      const newest = JSON.stringify(['1', 1 + more.length, repositories[more.at(-1) ?? 'a'].directory])
      await shows('the last is on the screen', () => screen().selection === newest && 'a.ts' in screen().files)
      if (more.length === 0) {
        await shows('it is staged', () => real.log.some(([what]) => what === 'staged'))
        assert.deepEqual(await staged(), [['a.ts'], []])
      } else {
        assert.deepEqual([await staged(), screen().files['a.ts']], [[[], []], false], 'it is staged in neither')
        click()
        await shows('what is clicked now is staged', () => real.log.some(([what]) => what === 'staged'))
        assert.deepEqual(await staged(), more.at(-1) === 'a' ? [['a.ts'], []] : [[], ['a.ts']])
      }
      assert.equal(real.log.filter(([what]) => what === 'stage').length, 1)
      assert.deepEqual(defects, [])
    })

  // holds: held.borrow-target
  test(`${name}: a stage taken for a repository that is replaced before it opens is refused, and begins nothing`, async (t) => {
    const [a, b] = await Promise.all([disposable(t), disposable(t)])
    const real = platform()
    const { subscribe } = real.git
    let open
    const opening = new Promise((resolve) => (open = resolve))
    real.git.subscribe = async (...given) => (await opening, subscribe(...given))
    const app = await running(t, start, real)
    app.select(a.directory)
    const asked = app.ask('code', 'STAGE', { selection: JSON.stringify(['1', 1, a.directory]), paths: ['a.ts'] })
    const again = app.ask('code', 'STAGE', { selection: JSON.stringify(['1', 9, a.directory]), paths: ['a.ts'] })
    assert.equal((await again).failure.kind, 'superseded', 'a selection it does not have is refused before any work')
    app.select(b.directory)
    const ended = await asked
    assert.deepEqual([ended.ok, ended.failure.kind], [false, 'superseded'])
    open()
    await app.until('B is shown', ({ files }) => 'a.ts' in files)
    assert.deepEqual([await a.staged(), await b.staged()], [[], []])
    assert.ok(!real.log.some(([what]) => what === 'stage'))
  })

  // holds: held.borrow-lifetime
  test(`${name}: closed while git writes, the repository is given up only once that write has ended`, async (t) => {
    const a = await disposable(t, true)
    const real = platform()
    const app = await running(t, start, real)
    app.select(a.directory)
    await app.until('A is shown', ({ files }) => 'a.ts' in files)
    app.stage('a.ts')
    await a.adding()
    const stopped = app.stop('git')
    let done = false
    void stopped.then(() => (done = true))
    await sleep(50)
    assert.deepEqual([done, real.live.size], [false, 1])
    a.go()
    await stopped
    assert.deepEqual(
      real.log.slice(-4).map(([what]) => what),
      ['staged', 'unsubscribe', 'unsubscribed', 'close'],
    )
    assert.deepEqual(await a.staged(), ['a.ts'], 'what git was told to write, it wrote')
  })

  // holds: held.borrow-lifetime
  test(`${name}: a change is forgotten before it is told, and is read after a check that fails and with no watch at all`, async (t) => {
    const a = await disposable(t)
    for (const broken of [{}, { checkFails: true }, { startFails: true }]) {
      const real = platform(broken)
      const app = await running(t, start, real)
      app.select(a.directory)
      await app.until('A is shown', ({ files }) => 'a.ts' in files)
      const seen = real.log.length
      if (!broken.startFails) {
        writeFileSync(join(a.directory, 'c.ts'), String(Math.random()))
        await until('it is noted', () => real.log.slice(seen).some(([what]) => what === 'note'))
        await until('it is read', () => real.log.slice(seen).some(([what]) => what === 'read'))
        const whats = real.log.slice(seen).map(([what]) => what)
        assert.ok(whats.indexOf('note') < whats.indexOf('read'))
      }
      await app.settled()
      const from = real.log.length
      const looked = await app.ask('git', 'CHECK')
      assert.deepEqual(looked, { ok: true, value: Object.keys(broken).length === 0 })
      await until('it is read again', () => real.log.slice(from).some(([what]) => what === 'read'))
      const whats = real.log.slice(from).map(([what]) => what)
      assert.equal(whats.includes('check'), !broken.startFails)
      if (!broken.startFails) assert.ok(whats.indexOf('check') < whats.indexOf('read'))
    }
  })

  test(`${name}: a watch an error closed is confirmed closed before the next repository opens, or none does`, async (t) => {
    for (const fails of [false, true]) {
      const [a, b] = await Promise.all([disposable(t), disposable(t)])
      let end
      const ending = new Promise(
        (resolve, reject) => (end = () => (fails ? reject(new Error('still open')) : resolve())),
      )
      const real = platform({ unsubscribe: (directory) => (directory === a.directory ? ending : undefined) })
      const app = await running(t, start, real)
      app.select(a.directory)
      await app.until('A is shown', ({ files }) => 'a.ts' in files)
      real.watches[0].changed(new Error('the watch failed'))
      app.select(b.directory)
      await sleep(30)
      const whats = () => real.log.map(([what]) => what)
      assert.ok(!whats().includes('close'), 'its watch has not said that it is closed')
      assert.equal(real.live.size, 1)
      end()
      if (fails) {
        await until('it is said why', () => app.read('git').data.failure?.includes('still open'))
        await app.settled()
        assert.equal(real.log.filter(([what]) => what === 'open').length, 1, 'nothing is opened in its place')
        const refused = await app.ask('code', 'STAGE', {
          selection: JSON.stringify(['1', 2, b.directory]),
          paths: ['a.ts'],
        })
        assert.equal(refused.failure.kind, 'failed')
        assert.ok(refused.failure.message.includes('release'), refused.failure.message)
      } else {
        await app.until('B is shown', ({ files }) => 'a.ts' in files)
        const order = whats().filter((what) => ['unsubscribed', 'close', 'open'].includes(what))
        assert.deepEqual(order, ['open', 'unsubscribed', 'close', 'open'])
      }
      assert.equal(whats().filter((what) => what === 'unsubscribe').length, 1)
    }
  })

  // holds: held.borrow-lifetime
  test(`${name}: a check under way is waited for before its watch and its repository are closed`, async (t) => {
    const [a, b] = await Promise.all([disposable(t), disposable(t)])
    let end
    const real = platform({ checking: () => new Promise((resolve) => (end = resolve)) })
    const app = await running(t, start, real)
    app.select(a.directory)
    await app.until('A is shown', ({ files }) => 'a.ts' in files)
    const asked = app.ask('git', 'CHECK')
    await until('it checks', () => end)
    app.select(b.directory)
    await sleep(30)
    const whats = () => real.log.map(([what]) => what)
    assert.ok(!whats().includes('unsubscribe') && !whats().includes('close'))
    end()
    assert.deepEqual(await asked, { ok: true, value: false }, 'it is watched no more, though the check found nothing')
    await app.until('B is shown', ({ files }) => 'a.ts' in files)
    const order = whats().filter((what) => ['checked', 'unsubscribed', 'close', 'open'].includes(what))
    assert.deepEqual(order, ['open', 'checked', 'unsubscribed', 'close', 'open'])
  })

  test(`${name}: a watch that does not close as its repository is given up lets no other open`, async (t) => {
    const [a, b] = await Promise.all([disposable(t), disposable(t)])
    const real = platform({ unsubscribe: async () => Promise.reject(new Error('still open')) })
    const app = await running(t, start, real)
    app.select(a.directory)
    await app.until('A is shown', ({ files }) => 'a.ts' in files)
    app.select(b.directory)
    await until('it is said why', () => app.read('git').data.failure?.includes('still open'))
    await app.settled()
    assert.deepEqual(
      real.log.map(([what]) => what).filter((what) => what === 'open' || what === 'close'),
      ['open', 'close'],
      'the repository is closed all the same, and nothing is opened in its place',
    )
  })

  test(`${name}: one that was closed is confirmed closed before the next is opened, whenever that is selected`, async (t) => {
    for (const fails of [false, true])
      for (const again of ['while it closes', 'once it has']) {
        const [a, b] = await Promise.all([disposable(t), disposable(t)])
        let end
        const ending = new Promise(
          (resolve, reject) => (end = () => (fails ? reject(new Error('still open')) : resolve())),
        )
        const real = platform({ unsubscribe: (directory) => (directory === a.directory ? ending : undefined) })
        const app = await running(t, start, real)
        // Whatever becomes of the test, it ends before the system is waited for
        last(t, () => end())
        const whats = (...of) => real.log.map(([what]) => what).filter((what) => of.includes(what))
        app.select(a.directory)
        await app.until('A is shown', ({ files }) => 'a.ts' in files)
        app.close()
        await until('its watch is told to end', () => whats('unsubscribe').length > 0)
        assert.deepEqual(app.shown(), { selection: null, files: {}, staging: 0, error: null })
        for (const [what, args] of [
          ['STAGE', { selection: JSON.stringify(['1', 1, a.directory]), paths: ['a.ts'] }],
          ['CHECK'],
        ])
          assert.equal(
            (await app.ask('git', what, args)).failure.kind,
            'unavailable',
            'with none selected none answers',
          )
        if (again === 'once it has') {
          end()
          await app.settled()
          // Nothing has asked for the session since, so it is the hold that says so
          assert.equal(app.read('git').data.failure?.includes('still open') ?? false, fails)
        }
        app.select(b.directory)
        await sleep(30)
        if (again === 'while it closes') {
          assert.deepEqual([whats('open', 'close'), real.live.size], [['open'], 1], 'the first is still closing')
          end()
        }
        if (fails) {
          await until('it is said why', () => app.read('git').data.failure?.includes('still open'))
          await app.settled()
          assert.deepEqual(whats('open', 'close'), ['open', 'close'], 'nothing is opened in its place')
          assert.deepEqual([app.shown().selection, app.shown().files], [JSON.stringify(['1', 2, b.directory]), {}])
          assert.ok(app.defects.some((text) => text.includes('still open')))
        } else {
          await app.until('B is shown', ({ files }) => 'a.ts' in files)
          assert.deepEqual(whats('open', 'unsubscribed', 'close'), ['open', 'unsubscribed', 'close', 'open'])
          assert.deepEqual([app.read('git').data.failure, app.defects], [null, []])
        }
      }
  })

  // holds: held.abandonment-visible
  test(`${name}: a write that outlives its deadline lets no other repository open, and has its own closed once it ends`, async (t) => {
    for (const between of [false, true]) {
      const [a, b] = await Promise.all([disposable(t, true), disposable(t)])
      const real = platform()
      const app = await running(t, start, real, { teardown: { timeoutMs: 200, borrowGraceMs: 50 } })
      const whats = (...of) => real.log.map(([what]) => what).filter((what) => of.includes(what))
      app.select(a.directory)
      await app.until('A is shown', ({ files }) => 'a.ts' in files)
      app.stage('a.ts')
      await a.adding()
      if (between) app.close()
      app.select(b.directory)
      await until('the write is given up on', () => app.defects.some((said) => said.includes('gave up on')))
      await until('it is said why', () => app.read('git').data.failure !== null)
      const refused = await app.ask('code', 'STAGE', { selection: app.shown().selection, paths: ['a.ts'] })
      assert.equal(refused.failure.kind, 'failed')
      const still = [['open'], 1, []]
      const now = async () => [whats('open', 'unsubscribe', 'close'), real.live.size, await b.staged()]
      assert.deepEqual(await now(), still, 'git writes to the first still, so it is open and is the only one')
      const last = app.shown().selection
      app.select(a.directory)
      // What was asked of the first is wanted still where nothing closed it between them, so this does not settle yet
      await until('and again', () => app.shown().selection !== last && app.read('git').data.failure !== null)
      assert.deepEqual(await now(), still, 'nor does the same directory open again')
      a.go()
      await until('it is closed', () => real.live.size === 0)
      await app.settled()
      assert.deepEqual(whats('open', 'staged', 'unsubscribe', 'close'), ['open', 'staged', 'unsubscribe', 'close'])
      app.select(b.directory)
      await app.settled()
      assert.deepEqual(whats('open'), ['open'], 'nobody waited to hear that it closed, so this owner opens no other')
      // One that is started anew does
      await app.stop('git')
      app.restart()
      app.select(b.directory)
      await until('B is open', () => whats('open').length === 2)
      await app.settled()
      assert.equal(app.read('git').data.failure, null)
    }
  })

  test(`${name}: nothing of a session is in what is read, answered or logged`, async (t) => {
    const a = await disposable(t)
    const real = platform()
    const app = await running(t, start, real)
    app.select(a.directory)
    await app.until('A is shown', ({ files }) => 'a.ts' in files)
    const answers = [
      await app.ask('code', 'STAGE', { selection: JSON.stringify(['1', 1, a.directory]), paths: ['a.ts'] }),
      await app.ask('git', 'CHECK'),
    ]
    await app.settled()
    const seen = {
      answers,
      steps: app.steps,

      read: ['git', 'panel', 'commit', 'code'].map((ref) => app.read(ref)),
    }
    // A handle has functions, which nothing that is plain data does, and which this refuses to copy
    assert.doesNotThrow(() => structuredClone(seen))
    assert.throws(() => structuredClone(platform().git.repository(a.directory)), 'where a handle would be')
    assert.ok(app.steps.length > 5)
  })

  test(`${name}: an adapter closes to unblock what reads it, and how that close failed is what its release gives`, async (t) => {
    const loud = []
    const heard = (error) => loud.push(error)
    process.on('unhandledRejection', heard)
    t.after(() => process.off('unhandledRejection', heard))
    for (const fails of [false, true]) {
      let closes = 0
      let failRead
      const defects = []
      const ended = []
      const sys = start({ clock, onDefect: ({ message }) => defects.push(message) })
      t.after(() => sys.close())
      const s = sys.start(
        's',
        state()({
          holds: (hold) => ({
            socket: hold({
              acquire: (_input, { retiring }) => {
                let closing
                const close = () => {
                  if (closing) return closing
                  closes++
                  failRead?.(new Error('closed'))
                  closing = fails ? Promise.reject(new Error('reset')) : Promise.resolve()
                  // It is joined later or never, and is no error of the program meanwhile
                  closing.catch(() => {})
                  return closing
                }
                // Not `close` itself: Node throws what a promise a listener returns rejects with, where nothing can catch it
                retiring.addEventListener('abort', () => void close(), { once: true })
                return { read: () => new Promise((_, reject) => (failRead = reject)), close }
              },
              release: (socket) => socket.close(),
            }),
          }),
          run: (run) =>
            run({
              work: (_input, { use }) =>
                use('socket', (socket) => socket.read()).catch(({ message }) => ended.push(message)),
            }),
        }),
      )
      await until('it reads', () => failRead)
      await sys.stop(s)
      assert.deepEqual([closes, ended], [1, ['closed']])
      assert.deepEqual(defects.length, fails ? 1 : 0, defects.join())
      if (fails) assert.ok(defects[0].includes('reset'), defects[0])
    }
    await sleep(10)
    assert.deepEqual(loud, [])
  })
}
