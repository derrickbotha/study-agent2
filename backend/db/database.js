import Database from 'better-sqlite3'
import { readFileSync, mkdirSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { runMigrations } from './migrate.js'

const __dir = dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.DB_PATH || './data/scholar.db'

// Ensure data directory exists
try { mkdirSync(dirname(DB_PATH), { recursive: true }) } catch { /* already exists */ }

let _db = null

export function getDb() {
  if (_db) return _db
  _db = new Database(DB_PATH, { verbose: process.env.NODE_ENV === 'development' ? undefined : undefined })
  _db.pragma('journal_mode = WAL')
  _db.pragma('foreign_keys = ON')

  // Baseline schema (all CREATE TABLE IF NOT EXISTS — safe to re-run)
  const schema = readFileSync(join(__dir, 'schema.sql'), 'utf8')
  _db.exec(schema)

  // Incremental changes. Anything beyond a brand-new table must live in
  // db/migrations/ — editing schema.sql has no effect on an existing DB.
  const { applied } = runMigrations(_db, msg => console.log(msg))
  if (applied.length) console.log(`[db] ${applied.length} migration(s) applied`)

  return _db
}

export default getDb
