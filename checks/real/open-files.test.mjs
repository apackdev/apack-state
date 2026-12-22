// Drive the same editor and watcher through the public package and the reference runtime.
import { deepStrictEqual as equal, ok, match } from 'node:assert'
import { mkdtempSync, renameSync, rmSync, watch, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { clock } from './sqlite-store.mjs'
import { openFiles } from '../../exemplars/open-files.ts'
import { state, system } from '../../package/index.ts'
import { waitFor } from '../../package/testing.ts'
import { core } from '../../core/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'

const editor = (t, start, disk, initial = []) => {
  const defects = []
  const sys = start({ clock, onDefect: (defect) => defects.push(defect.message) })
  t.after(() => sys.close())
  const root = sys.start(
    'editor',
    state()({
      data: { notices: [] },
      starts: (child) => ({ files: child({ state: openFiles(disk, initial) }) }),
      internal: {
        FILE_CHANGED: ({ change }, { data }) => ({ data: { notices: [...data.notices, change] } }),
      },
    }),
  )
  const files = sys.child(root, 'files')
  return {
    sys,
    root,
    defects,
    data: () => sys.read(files).data,
    notices: () => sys.read(root).data.notices,
    send: (type, path) => sys.send(files, { type, path }),
    check: () => sys.ask(files, 'CHECK'),
    until: (ready) => waitFor(sys, files, ({ data }) => ready(data), { signal: t.signal }),
  }
}

const signature = (mtimeMs, inode = 9) => ({ inode, mtimeMs, size: 1 })
const a = '/repo/a'
const b = '/repo/b'
const inert = {
  resolve: (path) => path,
  watch: () => ({ add: async () => {}, unwatch() {}, close() {} }),
}

for (const [label, start] of [
  ['reference', runtime(reference)],
  ['core (package)', system],
]) {
  const paths = ['constructor', 'toString', '__proto__', '/project/constructor', 'file']
  for (const path of paths) {
    test(`${label} watches, reopens and closes the literal path ${path}`, async (t) => {
      let hint
      let current = signature(1)
      const added = []
      const removed = []
      const seen = editor(t, start, {
        ...inert,
        stat: () => current,
        watch: (changed) => {
          hint = changed
          return {
            async add(name) {
              added.push(name)
            },
            unwatch(name) {
              removed.push(name)
            },
            close() {},
          }
        },
      })
      await seen.sys.settled()
      await seen.send('OPEN', path)
      await seen.sys.settled()
      equal([added, seen.data().watched, seen.data().files[path]?.opening], [[path], { [path]: 1 }, { path }])
      await seen.send('OPEN', path)
      current = signature(2)
      hint(path)
      await seen.sys.settled()
      equal(seen.notices(), [{ path, mtimeMs: 2, changeType: 'change' }])
      await seen.send('REOPEN', path)
      await seen.sys.settled()
      equal([added, removed, seen.data().watched], [[path, path], [path], { [path]: 2 }])
      await seen.send('CLOSE', path)
      await seen.sys.settled()
      // A late hint or repeated CLOSE for an absent path must do nothing.
      hint(path)
      await seen.send('CLOSE', path)
      await seen.sys.settled()
      equal([removed, seen.data().watched, seen.data().files, seen.defects], [[path, path], {}, {}, []])
    })
  }

  test(`${label} CHECK and CHECK_ALL preserve paths named after Object.prototype properties`, async (t) => {
    let current = signature(1)
    const seen = editor(t, start, { ...inert, stat: () => current }, paths)
    await seen.sys.settled()
    current = signature(2)
    ok((await seen.check()).ok)
    await seen.sys.settled()
    for (const path of paths) equal(seen.data().files[path].signature, current)
    current = signature(3)
    await seen.send('CHECK_ALL')
    await seen.sys.settled()
    for (const path of paths) equal(seen.data().files[path].signature, current)
    for (const table of [seen.data().watched, seen.data().files]) {
      equal(Object.keys(table), paths)
      equal(Object.getPrototypeOf(table), Object.prototype)
    }
    equal(seen.defects, [])
  })

  test(`${label} closing a path in one owner cannot cancel another owner's check of the same path`, async (t) => {
    const sys = start({ clock })
    t.after(() => sys.close())
    const blocked = Promise.withResolvers()
    const reading = Promise.withResolvers()
    let late = false
    const def = openFiles(
      {
        ...inert,
        stat: () => {
          if (!late) return signature(1)
          reading.resolve()
          return blocked.promise
        },
      },
      [a],
    )
    const first = sys.start('first', def)
    await sys.settled()
    const second = sys.start('second', def)
    await sys.settled()
    late = true
    const check = sys.ask(second, 'CHECK')
    await reading.promise
    await sys.send(first, { type: 'CLOSE', path: a })
    blocked.resolve(signature(2))
    ok((await check).ok)
    await sys.settled()
    equal(sys.read(first).data.files, {})
    equal(sys.read(second).data.files[a].signature, signature(2))
  })

  test(`${label} an unprintable failure cannot permit reacquisition after failed setup cleanup`, async (t) => {
    let attempts = 0
    const seen = editor(
      t,
      start,
      {
        ...inert,
        stat: () => signature(1),
        watch: () => {
          attempts++
          return {
            ...inert.watch(),
            async add() {
              throw Error('failed to arm')
            },
            async close() {
              throw Object.create(null)
            },
          }
        },
      },
      [a],
    )
    await seen.sys.settled()
    await seen.send('CLOSE', a)
    await seen.sys.settled()
    equal(attempts, 1)
    match(seen.data().watchFailure, /Cleanup failed/)
  })

  for (const initial of [true, false]) {
    for (const event of ['replacement hint', 'write before coverage', 'failed first stat', 'late first sample']) {
      const when = initial ? 'startup' : 'a later OPEN'
      const replace = event !== 'write before coverage'
      const compared = event === 'replacement hint' || !replace
      test(`${label} ${event} during the opening scan at ${when}`, { timeout: 5000 }, async (t) => {
        const sampled = Promise.withResolvers()
        const deliver = Promise.withResolvers()
        const arm = Promise.withResolvers()
        const adding = Promise.withResolvers()
        let read = 0
        let current = signature(1)
        let armed
        let hint
        const covered = []
        const seen = editor(
          t,
          start,
          {
            ...inert,
            stat: () => {
              if (++read > 1) return current
              sampled.resolve(current)
              return deliver.promise
            },
            watch: (changed) => {
              hint = changed
              return {
                async add() {
                  adding.resolve()
                  await arm.promise
                  armed = current.inode
                  covered.push(armed)
                },
                unwatch() {
                  armed = undefined
                },
                close() {
                  armed = undefined
                },
              }
            },
          },
          initial ? [a] : [],
        )
        if (!initial) {
          await seen.sys.settled()
          await seen.send('OPEN', a)
        }
        const first = await sampled.promise
        await adding.promise
        if (!replace) current = signature(2)
        arm.resolve()
        await seen.until((data) => data.files[a].request === 2)
        if (replace) {
          current = signature(2, 10)
          hint(a)
          await seen.until((data) => data.files[a].request === 3)
        }
        equal([read, seen.data().files[a].signature, seen.notices()], [1, undefined, []])
        if (event === 'failed first stat') deliver.reject(new Error('stat failed'))
        else deliver.resolve(event === 'late first sample' ? current : first)
        await seen.sys.settled()
        equal(covered, replace ? [9, 10] : [9])
        equal(seen.data().files[a].signature, current)
        equal(
          seen.notices().map((change) => change.mtimeMs),
          compared ? [2] : [],
        )
        current = signature(3, current.inode)
        if (armed === current.inode) hint(a)
        await seen.sys.settled()
        equal(seen.data().files[a].signature, current)
        equal(
          seen.notices().map((change) => change.mtimeMs),
          compared ? [2, 3] : [3],
        )
        equal([seen.data().watched, seen.defects], [{ [a]: replace ? 2 : 1 }, []])
      })
    }
  }

  for (const action of ['add', 'unwatch']) {
    test(`${label} repairs a superseded ${action} that rejects after changing coverage`, async (t) => {
      const armed = new Set()
      const changed = Promise.withResolvers()
      const finish = Promise.withResolvers()
      let failed = false
      let closes = 0
      const apply = async (method, path) => {
        if (method === 'add') {
          ok(!armed.has(path), 'never add a duplicate listener')
          armed.add(path)
        } else armed.delete(path)
        if (!failed && path === b && method === action) {
          failed = true
          changed.resolve()
          await finish.promise
          throw Error('lost confirmation')
        }
      }
      const adding = action === 'add'
      const seen = editor(
        t,
        start,
        {
          ...inert,
          stat: () => signature(1),
          watch: () => ({
            add: (path) => apply('add', path),
            unwatch: (path) => apply('unwatch', path),
            close() {
              armed.clear()
              closes++
            },
          }),
        },
        adding ? [a] : [a, b],
      )
      await seen.sys.settled()
      await seen.send(adding ? 'OPEN' : 'CLOSE', b)
      await changed.promise
      equal([...armed], adding ? [a, b] : [a])
      await seen.send(adding ? 'CLOSE' : 'OPEN', b)
      finish.resolve()
      await seen.sys.settled()
      equal([...armed], Object.keys(seen.data().watched))
      equal([seen.data().watchFailure, seen.defects, closes], [null, [], 0])
      await seen.sys.stop(seen.root)
      equal([armed.size, closes], [0, 1])
    })
  }

  // holds: held.follows-fields
  test(
    `${label} detects a missed write after arming, then follows the replacement inode`,
    { timeout: 15000 },
    async (t) => {
      const root = mkdtempSync(join(tmpdir(), 'apack-open-'))
      const path = join(root, 'note')
      const added = Promise.withResolvers()
      const arm = Promise.withResolvers()
      const sampled = Promise.withResolvers()
      const deliver = Promise.withResolvers()
      let delay = false
      const armed = new Map()
      const log = []
      const events = []
      t.after(() => {
        arm.resolve()
        deliver.resolve()
        for (const file of armed.values()) file.close()
        rmSync(root, { recursive: true, force: true })
      })
      writeFileSync(path, 'a')
      const seen = editor(t, start, {
        resolve: (name) => resolve(root, name),
        stat: async (name) => {
          const { ino, mtimeMs, size } = await stat(name)
          if (delay) {
            delay = false
            sampled.resolve()
            await deliver.promise
          }
          return { inode: ino, mtimeMs, size }
        },
        watch: (changed) => {
          log.push('watch')
          return {
            add: async (name) => {
              added.resolve()
              await arm.promise
              const file = watch(name, { persistent: false }, () => {
                if (armed.get(name) !== file) return
                events.push(name)
                changed(name)
              })
              armed.set(name, file)
              // On macOS the descriptor can miss writes until the loop polls it.
              await turn()
              log.push('armed')
            },
            unwatch: (name) => {
              armed.get(name)?.close()
              armed.delete(name)
              log.push('unwatch')
            },
            close: () => {
              for (const file of armed.values()) file.close()
              armed.clear()
              log.push('close')
            },
          }
        },
      })
      await seen.sys.settled()
      await seen.send('OPEN', './note')
      equal(log, ['watch'], 'the first addition belongs to the existing watcher')
      await added.promise
      await seen.until((data) => data.files[path]?.signature?.size === 1)
      writeFileSync(path, 'gap')
      equal([armed.size, events, seen.notices()], [0, [], []])
      arm.resolve()
      await seen.sys.settled()
      equal([seen.data().files[path].signature.size, seen.notices().map((change) => change.path)], [3, ['./note']])

      // Keep the old inode's first stat pending across an observed replacement.
      delay = true
      await seen.send('REOPEN', './note')
      await sampled.promise
      await seen.until((data) => data.files[path].request >= 2)
      const other = join(root, 'new')
      writeFileSync(other, 'newer')
      renameSync(other, path)
      // CHECK_ALL also covers platforms which never notify the old descriptor of the rename.
      await seen.send('CHECK_ALL')
      equal(seen.data().files[path].signature, undefined)
      deliver.resolve()
      await seen.sys.settled()
      equal(seen.data().watched, { [path]: 3 })
      equal(log, ['watch', 'armed', 'unwatch', 'armed', 'unwatch', 'armed'])
      equal([...armed.keys()], [path])
      events.length = 0
      writeFileSync(path, 'after replacement')
      await seen.until((data) => data.files[path]?.signature?.size === 17)
      ok(events.includes(path), 'the new descriptor actually hears the next write')
      await seen.sys.settled()
      equal(seen.data().watched, { [path]: 3 })
      equal(
        seen.notices().map((notice) => notice.path),
        ['./note', './note', './note'],
      )
      await seen.sys.stop(seen.root)
      equal([log.slice(6), armed.size, seen.defects], [['close'], 0, []])
    },
  )

  test(`${label} orders CHECK and CHECK_ALL on one inode even when the batch returns last`, async (t) => {
    let read = () => signature(0)
    const seen = editor(t, start, { ...inert, stat: (path) => read(path) }, [a, b])
    equal(seen.defects, [])
    await seen.sys.settled()
    equal(seen.data().watched, { [a]: 1, [b]: 2 })
    equal(seen.notices(), [], 'an initial signature is silent')
    const race = async (early, later, ready) => {
      const blocked = Promise.withResolvers()
      const began = Promise.withResolvers()
      read = (path) => {
        if (path === a) return early()
        began.resolve()
        return blocked.promise
      }
      const older = seen.check()
      await began.promise
      // A was sampled. Only the second file keeps the CHECK answer from landing.
      read = (path) => (path === a ? later() : signature(0))
      await seen.send('CHECK_ALL')
      await seen.until((data) => ready(data.files[a]))
      blocked.resolve(signature(0))
      ok((await older).ok)
      await seen.sys.settled()
    }
    const failed = () => {
      throw new Error('stat failed')
    }
    await race(
      () => signature(1),
      () => signature(2),
      (file) => file.signature.mtimeMs === 2,
    )
    ok((await seen.check()).ok)
    equal(
      seen.notices().map((change) => change.mtimeMs),
      [2],
      'neither a late sample nor an unchanged check reports',
    )
    await race(
      failed,
      () => signature(1),
      (file) => file.signature.mtimeMs === 1,
    )
    equal(seen.data().files[a].failure, undefined, 'a stale failure cannot cover a newer success')
    await race(
      () => signature(5, 10),
      failed,
      (file) => file.failure !== undefined,
    )
    match(seen.data().files[a].failure, /stat failed/)
    equal(seen.data().files[a].signature, signature(1), 'a newer failure does not authorize an older success')
    equal(
      seen.notices().map((change) => change.mtimeMs),
      [2, 1],
      'a falling timestamp can be a real change',
    )
    equal([seen.data().watched, seen.defects], [{ [a]: 1, [b]: 2 }, []])
  })

  test(`${label} rejects a delayed result from a previous opening even if the request numbers match`, async (t) => {
    let read = () => signature(0)
    const seen = editor(t, start, { ...inert, stat: (path) => read(path) }, [a, b])
    await seen.sys.settled()
    const paused = Promise.withResolvers()
    const second = Promise.withResolvers()
    read = (path) => {
      if (path === a) return signature(8, 41)
      second.resolve()
      return paused.promise
    }
    const older = seen.check()
    await second.promise
    const issued = seen.data().files[a].request
    read = () => signature(0)
    await seen.send('REOPEN', a)
    await seen.until((data) => data.files[a].signature?.mtimeMs === 0 && data.files[a].request === issued - 1)
    await seen.send('CHECK_ALL')
    equal(seen.data().files[a].request, issued)
    paused.resolve(signature(0))
    ok((await older).ok)
    await seen.sys.settled()
    equal(
      [seen.data().watched[a], seen.data().files[a].signature, seen.notices(), seen.defects],
      [3, signature(0), [], []],
    )
  })

  test(`${label} coalesces checks, drops stale reads on close and starts a fresh baseline`, async (t) => {
    let read = () => signature(1)
    let hint
    const seen = editor(
      t,
      start,
      {
        ...inert,
        stat: () => read(),
        watch: (changed) => {
          hint = changed
          return inert.watch()
        },
      },
      [a],
    )
    await seen.sys.settled()
    const blocked = Promise.withResolvers()
    const started = Promise.withResolvers()
    let count = 0
    read = () => {
      started.resolve()
      return ++count === 1 ? blocked.promise : signature(3)
    }
    const first = seen.check()
    await started.promise
    const checks = Array.from({ length: 24 }, () => seen.check())
    for (let i = 0; i < 48; i++) hint(a)
    await seen.send('CHECK_ALL')
    equal(count, 1, 'one stat in flight')
    blocked.resolve(signature(2, 42))
    for (const outcome of await Promise.all([first, ...checks])) ok(outcome.ok)
    await seen.sys.settled()
    equal([count, seen.notices().map((change) => change.mtimeMs), seen.data().watched], [2, [3], { [a]: 1 }])

    const late = Promise.withResolvers()
    const began = Promise.withResolvers()
    read = () => {
      began.resolve()
      return late.promise
    }
    const pending = seen.check()
    await began.promise
    const trailing = seen.check()
    await seen.send('CLOSE', a)
    ok((await pending).ok && (await trailing).ok, 'a closed path settles both checks before the stat returns')
    equal([seen.data().files, seen.data().watched], [{}, {}])
    read = () => signature(4)
    await seen.send('OPEN', a)
    await seen.until((data) => data.files[a]?.signature?.mtimeMs === 4)
    late.resolve(signature(7, 42))
    await seen.sys.settled()
    equal(
      [seen.data().files[a].signature, seen.data().watched, seen.notices().length, seen.defects],
      [signature(4), { [a]: 2 }, 1, []],
    )
  })

  // The watcher above only reports hints. A watcher editing its own selection directly would loop.
  for (const postponed of [false, true]) {
    test(`${label} diagnoses a watcher editing watched ${postponed ? 'after success' : 'during update'}`, async (t) => {
      const defects = []
      const calls = []
      const sys = start({ clock, onDefect: (defect) => defects.push(defect.message) })
      t.after(() => sys.close())
      const files = sys.start(
        'files',
        state()({
          data: { watched: 1 },
          initial: 'editing',
          states: {
            editing: { postpones: postponed ? ['REARM'] : [], on: { SAVED: () => ({ at: 'idle' }) } },
            idle: {},
          },
          holds: (hold) => ({
            watcher: hold({
              from: ['watched'],
              args: (data) => data.watched,
              acquire() {},
              update: (_watcher, wanted, { report }) => {
                calls.push(wanted)
                if (wanted === 2) report({ type: 'REARM' })
              },
              release() {},
            }),
          }),
          on: { SELECT: ({ watched }) => ({ data: { watched } }) },
          internal: { REARM: () => ({ data: { watched: 3 } }) },
        }),
      )
      await sys.settled()
      await sys.send(files, { type: 'SELECT', watched: 2 })
      await sys.settled()
      if (postponed) {
        equal([sys.read(files).data.watched, defects], [2, []])
        await sys.send(files, { type: 'SAVED' })
        await sys.settled()
      }
      equal([sys.read(files).data.watched, calls, defects.length], [3, [2], 1])
      match(defects[0], /watcher/)
      match(defects[0], /watched/)
      await sys.send(files, { type: 'SELECT', watched: 4 })
      await sys.settled()
      equal([calls, defects.length], [[2, 4], 1], 'an independent selection can recover')
    })
  }

  for (const clean of [true, false]) {
    test(`${label} waits for partial setup cleanup before ${clean ? 'retry' : 'blocking handoff'}`, async (t) => {
      const closing = Promise.withResolvers()
      const finish = Promise.withResolvers()
      const log = []
      const seen = editor(
        t,
        start,
        {
          ...inert,
          stat: () => signature(0),
          watch: () => {
            log.push('watch')
            return {
              ...inert.watch(),
              add: async (path) => {
                log.push(path)
                if (path === b) throw new Error('cannot arm b')
              },
              close: async () => {
                log.push('close')
                closing.resolve()
                await finish.promise
                if (!clean) throw new Error('cannot close')
              },
            }
          },
        },
        [a, b],
      )
      equal(seen.defects, [])
      await closing.promise
      equal([log, seen.data().watchFailure], [['watch', a, b, 'close'], null])
      finish.resolve()
      await seen.sys.settled()
      match(seen.data().watchFailure, /cannot arm b/)
      if (!clean) match(seen.data().watchFailure, /cannot close/)
      await seen.send('CLOSE', b)
      await seen.sys.settled()
      equal(log.slice(4), clean ? ['watch', a] : [], 'only confirmed cleanup permits a fresh watcher')
      await seen.sys.stop(seen.root)
      equal(log.filter((entry) => entry === 'close').length, clean ? 2 : 1)
    })
  }
}

// Inject a delayed work scheduler through the runtime port.
for (const [label, kernel] of Object.entries({ core, reference })) {
  for (const check of [true, false])
    for (const cleanupFirst of [true, false]) {
      test(`${label} ${check ? 'CHECK' : 'opening read'} starts ${cleanupFirst ? 'after' : 'before'} CLOSE cleanup`, async (t) => {
        const queued = []
        const blocked = Promise.withResolvers()
        let delay = !check
        let reads = 0
        const sys = runtime(kernel)({
          clock,
          calls(kind, _id, job, landed) {
            const run = () =>
              Promise.resolve(job()).then(
                (value) => landed({ ok: true, value }),
                (error) => landed({ ok: false, error }),
              )
            if (delay && kind === 'work') queued.push(run)
            else run()
          },
        })
        t.after(() => {
          blocked.resolve(signature(1))
          sys.close()
        })
        const files = sys.start(
          'files',
          openFiles({
            ...inert,
            stat() {
              if (!delay) return signature(1)
              reads++
              return blocked.promise
            },
          }),
        )
        await sys.settled()
        await sys.send(files, { type: 'OPEN', path: a })
        if (check) await sys.settled()
        else await waitFor(sys, files, ({ data }) => data.files[a].request >= 2, { signal: t.signal })
        delay = true
        const checking = check ? sys.ask(files, 'CHECK') : undefined
        ok(queued.length > 0)
        await sys.send(files, { type: 'CLOSE', path: a })
        const forget = queued.pop()
        if (cleanupFirst) await forget()
        equal(sys.read(files).data.files, {})
        const jobs = queued.map((run) => run())
        // A CHECK covers multiple paths and remains live. Its scan may start until
        // forget runs. The opening read has its own signal, cancelled at CLOSE.
        if (!cleanupFirst) await forget()
        let settled = false
        const finished = (checking ?? sys.stop(files)).then((result) => {
          if (check) ok(result.ok)
          settled = true
        })
        await turn()
        const before = [reads, settled]
        blocked.resolve(signature(2))
        await Promise.all([...jobs, finished])
        equal(before, [check && !cleanupFirst ? 1 : 0, true], 'CHECK and stop can settle before the disk responds')
        if (check) {
          delay = false
          await sys.send(files, { type: 'OPEN', path: a })
          await sys.settled()
          equal(sys.read(files).data.files[a].signature, signature(1))
          await sys.stop(files)
        }
      })
    }
}
