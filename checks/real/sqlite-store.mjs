// A real store for the checks: SQLite in a file, in write-ahead mode with `synchronous = NORMAL`, where a commit
// returns before it is durable and a checkpoint makes it so when the host asks via `sync(upTo)` (never on a timer of
// its own). A step is one transaction, each handler a savepoint in it.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const sqliteStore = ({ holdSync = false } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'apack-state-real-'))
  const db = new DatabaseSync(join(dir, 'store.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 0')
  db.exec('CREATE TABLE rows (key TEXT PRIMARY KEY, value TEXT) STRICT')
  const write = db.prepare(
    'INSERT INTO rows (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  )
  const one = db.prepare('SELECT value FROM rows WHERE key = ?')
  let onWrite
  let commit = 0
  let durable = 0
  let told
  let syncCalls = 0
  let closed = false
  let nextFault
  const checkpoint = (target = commit) => {
    if (closed) return
    const upTo = Math.min(target, commit)
    db.exec('PRAGMA wal_checkpoint(FULL)')
    if (upTo <= durable) return
    durable = upTo
    told?.durable(durable)
  }
  return {
    watermark: true,
    step: (run) => {
      const fault = nextFault
      nextFault = undefined
      let wrote = false
      let open = true
      db.exec('BEGIN')
      onWrite = () => {
        wrote = true
      }
      try {
        let tainted
        run((inner) => {
          if (tainted !== undefined) throw tainted.why
          const was = wrote
          db.exec('SAVEPOINT handler')
          try {
            const gave = inner()
            db.exec('RELEASE handler')
            return gave
          } catch (error) {
            try {
              db.exec('ROLLBACK TO handler; RELEASE handler')
              wrote = was
            } catch (rollbackError) {
              tainted ??= { why: rollbackError }
              throw rollbackError
            }
            throw error
          }
        })
        if (tainted !== undefined) {
          db.exec('ROLLBACK')
          open = false
          return { kind: 'unknown', why: tainted.why }
        }
        if (fault?.when === 'before') {
          db.exec('ROLLBACK')
          open = false
          if (fault.mode === 'throw') throw fault.error
          return { kind: fault.mode, why: fault.error }
        }
        db.exec('COMMIT')
        open = false
        if (wrote) {
          commit += 1
        }
        if (fault?.when === 'after') {
          if (fault.mode === 'throw') throw fault.error
          return { kind: fault.mode, why: fault.error }
        }
        return { kind: 'committed', commit }
      } catch (error) {
        if (open) {
          try {
            db.exec('ROLLBACK')
          } catch {
            // already rolled back
          }
        }
        throw error
      } finally {
        onWrite = undefined
      }
    },
    committed: () => commit,
    durable: () => durable,
    watch: (tell) => {
      told = tell
      return () => {
        told = undefined
      }
    },
    sync: (upTo) => {
      syncCalls += 1
      if (holdSync) return
      const target = typeof upTo === 'number' && Number.isFinite(upTo) ? upTo : commit
      queueMicrotask(() => checkpoint(target))
    },
    syncCount: () => syncCalls,
    put: (key, value) => {
      write.run(key, JSON.stringify(value))
      onWrite?.()
    },
    get: (key) => {
      const row = one.get(key)
      return row === undefined ? undefined : JSON.parse(row.value)
    },
    /** Injects a fault on the next step (`when: 'before' | 'after'`, `mode: 'aborted' | 'unknown' | 'throw'`). */
    failNext: (fault) => {
      nextFault = fault
    },
    /** Makes all it was given durable now, as a store that is flushed as it closes is. */
    flush: () => {
      checkpoint(commit)
    },
    close: () => {
      closed = true
      db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

export const clock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  },
}
