/**
 * Migration runner.
 *
 * Why this exists: db/schema.sql is executed on every getDb() and is entirely
 * `CREATE TABLE IF NOT EXISTS`. That makes it safe to re-run but means editing
 * a CREATE TABLE body is a silent no-op on an existing database — added columns
 * never appear. Anything beyond a brand-new table must go through a migration.
 *
 * Contract:
 *  - Files live in db/migrations/NNN_name.sql, applied in filename order.
 *  - Each file runs inside a transaction; a failure rolls back and aborts.
 *  - Applied filenames are recorded in schema_migrations and never re-run.
 *  - Migrations must be additive and idempotent-safe where possible; SQLite
 *    cannot drop or retype a column without a table rebuild.
 */

import { readdirSync, readFileSync } from 'fs'
import { dirname, join }             from 'path'
import { fileURLToPath }             from 'url'

const __dir = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = join(__dir, 'migrations')

/**
 * Apply all pending migrations.
 * @param {import('better-sqlite3').Database} db
 * @param {(msg: string) => void} [log]
 * @returns {{ applied: string[], skipped: number }}
 */
export function runMigrations(db, log = () => {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename    TEXT PRIMARY KEY,
      applied_at  TEXT NOT NULL DEFAULT (datetime('now')),
      checksum    INTEGER
    );
  `)

  let files = []
  try {
    files = readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()
  } catch {
    return { applied: [], skipped: 0 }   // no migrations directory yet
  }

  const done = new Set(
    db.prepare('SELECT filename FROM schema_migrations').all().map(r => r.filename)
  )

  const applied = []
  for (const file of files) {
    if (done.has(file)) continue

    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8')
    const tx  = db.transaction(() => {
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)')
        .run(file, cheapChecksum(sql))
    })

    try {
      tx()
      applied.push(file)
      log(`[migrate] applied ${file}`)
    } catch (err) {
      // Abort rather than continue — later migrations assume earlier ones ran.
      throw new Error(`Migration ${file} failed: ${err.message}`)
    }
  }

  return { applied, skipped: files.length - applied.length }
}

/**
 * Add a column only if it is missing. SQLite has no ADD COLUMN IF NOT EXISTS,
 * and re-running ALTER TABLE ADD COLUMN throws. Exported for use from JS-side
 * migrations and for guarding hot-fixes.
 */
export function addColumnIfMissing(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all()
  if (cols.some(c => c.name === column)) return false
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  return true
}

function cheapChecksum(s) {
  let h = 0
  for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0 }
  return h
}
