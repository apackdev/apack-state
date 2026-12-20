import { deepStrictEqual as equal } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { core } from '../../core/index.ts'
import { answered, state } from '../../door/index.ts'
import { reference } from '../../reference/index.ts'
import { runtime } from '../../runtime/index.ts'
import { clock, sqliteStore } from './sqlite-store.mjs'

for (const [name, kernel] of [
  ['the reference', reference],
  ['core', core],
]) {
  // holds: step.replays-on-conflict
  test(`${name}: a stale SQLite WAL snapshot replays against the competing writer's row`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'apack-conflict-'))
    const path = join(dir, 'store.db')
    const db = new DatabaseSync(path)
    const other = new DatabaseSync(path)
    let sys
    t.after(() => {
      sys?.close()
      other.close()
      db.close()
      rmSync(dir, { recursive: true, force: true })
    })
    db.exec('PRAGMA journal_mode = WAL; CREATE TABLE ledger(n INTEGER); INSERT INTO ledger VALUES(10)')
    const latest = db.prepare('SELECT n FROM ledger ORDER BY rowid DESC LIMIT 1')
    const append = db.prepare('INSERT INTO ledger VALUES(?)')
    const count = other.prepare('SELECT COUNT(*) - 1 AS commits FROM ledger')
    const committed = () => count.get().commits
    const SQLITE_BUSY_SNAPSHOT = 517
    const store = {
      watermark: false,
      committed,
      durable: committed,
      watch: () => () => {},
      step(run) {
        db.exec('BEGIN')
        // The kernel handles a failed unit. Remember the conflict for the enclosing transaction.
        let conflict
        run((inner) => {
          db.exec('SAVEPOINT handler')
          try {
            const result = inner()
            db.exec('RELEASE handler')
            return result
          } catch (error) {
            db.exec('ROLLBACK TO handler; RELEASE handler')
            if (error.errcode === SQLITE_BUSY_SNAPSHOT) conflict = error
            throw error
          }
        })
        if (conflict) {
          db.exec('ROLLBACK')
          return { kind: 'aborted', why: conflict, retryable: true }
        }
        db.exec('COMMIT')
        return { kind: 'committed', commit: committed() }
      },
    }
    const reads = []
    const defects = []
    const published = []
    sys = runtime(kernel)({ clock, store, onDefect: (d) => void defects.push(d.message) })
    const s = sys.start(
      's',
      state()({
        data: { n: 0 },
        answers: {
          ADD: (_args, { tell }) => {
            const before = latest.get().n
            reads.push(before)
            if (reads.length === 1) other.exec('INSERT INTO ledger VALUES(20)')
            const n = before + 1
            tell({ peer: 'window' }, { type: 'CHANGED', n })
            append.run(n)
            return answered(n, { data: { n } })
          },
        },
      }),
    )
    sys.peer('window', (event) => void published.push(['peer', event.n]))
    sys.subscribe(() => void published.push(['state', sys.read(s).data.n]))
    equal(await sys.ask(s, 'ADD', undefined).outcome, { ok: true, value: 21 })
    await sys.settled()
    equal(reads, [10, 20])
    equal(
      other
        .prepare('SELECT n FROM ledger ORDER BY rowid')
        .all()
        .map((row) => row.n),
      [10, 20, 21],
    )
    equal(published, [
      ['state', 21],
      ['peer', 21],
    ])
    equal(defects, [])
  })

  // holds: step.replays-on-conflict
  test(`${name}: SQLite rolls back both released savepoints before retrying the outer transaction`, async (t) => {
    const db = sqliteStore()
    const conflict = new Error('conflict at commit')
    const store = {
      ...db,
      step(run) {
        const result = db.step(run)
        return result.kind === 'aborted' && result.why === conflict ? { ...result, retryable: true } : result
      },
    }
    const defects = []
    const sys = runtime(kernel)({ clock, store, onDefect: (d) => void defects.push(d.message) })
    t.after(() => {
      sys.close()
      db.close()
    })
    const visits = []
    const increment = (key) => {
      visits.push(key)
      db.put(key, (db.get(key) ?? 0) + 1)
    }
    const s = sys.start(
      's',
      state()({
        data: {},
        on: {
          GO: (_event, { raise }) => {
            increment('a')
            raise({ type: 'SECOND' })
          },
        },
        internal: { SECOND: () => increment('b') },
      }),
    )
    db.failNext({ when: 'before', mode: 'aborted', error: conflict })
    await sys.send(s, { type: 'GO' })
    equal(visits, ['a', 'b', 'a', 'b'])
    equal([db.get('a'), db.get('b'), db.committed(), defects], [1, 1, 1, []])
  })
}
