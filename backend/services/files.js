/**
 * File ownership.
 *
 * /uploads was served by `express.static` behind requireAuth only, so any
 * authenticated user could download any other user's generated document by
 * guessing its filename. Files now have an owner row and are streamed through
 * an authorization check.
 */

import { statSync, existsSync, createReadStream } from 'fs'
import { join, basename, resolve, extname }       from 'path'
import { v4 as uuid }                             from 'uuid'
import { getDb }                                  from '../db/database.js'

const UPLOADS_DIR   = process.env.UPLOADS_DIR || './uploads'
const RETENTION_DAYS = parseInt(process.env.RETENTION_FILES_DAYS || '90', 10)

const MIME_BY_EXT = {
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pdf':  'application/pdf',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.txt':  'text/plain',
  '.md':   'text/markdown',
}

/**
 * Register a file already written to UPLOADS_DIR.
 * @returns {{ id: string, storage_key: string }}
 */
export function registerFile({ ownerUserId, filePath, originalFilename, jobId = null, visibility = 'private' }) {
  const storageKey = basename(filePath)
  const abs        = resolve(join(UPLOADS_DIR, storageKey))
  if (!existsSync(abs)) throw new Error(`File not found on disk: ${storageKey}`)

  const size = statSync(abs).size
  const mime = MIME_BY_EXT[extname(storageKey).toLowerCase()] || 'application/octet-stream'
  const id   = uuid()
  const db   = getDb()

  // storage_key is UNIQUE. A pipeline retry (BullMQ attempts: 3) can regenerate
  // the same filename, so re-registering must return the existing row rather
  // than throw — otherwise the retry loses its download link entirely.
  const existing = db.prepare('SELECT id, owner_user_id, storage_key FROM files WHERE storage_key = ?').get(storageKey)
  if (existing) {
    if (existing.owner_user_id !== ownerUserId) {
      throw new Error(`Storage key ${storageKey} already belongs to another user`)
    }
    db.prepare("UPDATE files SET size_bytes = ?, deleted_at = NULL, job_id = COALESCE(?, job_id) WHERE id = ?")
      .run(size, jobId, existing.id)
    return { id: existing.id, storage_key: storageKey, reused: true }
  }

  db.prepare(`
    INSERT INTO files (id, owner_user_id, job_id, original_filename, storage_key,
                       storage_driver, mime_type, size_bytes, visibility, expires_at)
    VALUES (?, ?, ?, ?, ?, 'local', ?, ?, ?, datetime('now', ?))
  `).run(id, ownerUserId, jobId, originalFilename || storageKey, storageKey,
         mime, size, visibility, `+${RETENTION_DAYS} days`)

  return { id, storage_key: storageKey }
}

/** Resolve a file for a caller, or null when it does not exist / is not theirs. */
export function getFileForUser(fileId, userId) {
  const row = getDb().prepare('SELECT * FROM files WHERE id = ? AND deleted_at IS NULL').get(fileId)
  if (!row) return null
  if (row.visibility !== 'public' && row.owner_user_id !== userId) return null
  if (row.expires_at && new Date(row.expires_at + 'Z') < new Date()) return null
  return row
}

export function listUserFiles(userId, limit = 50) {
  return getDb().prepare(
    `SELECT id, original_filename, mime_type, size_bytes, job_id, created_at, expires_at
     FROM files WHERE owner_user_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC LIMIT ?`
  ).all(userId, limit)
}

/**
 * Stream a file to the response. The storage key is resolved and confined to
 * UPLOADS_DIR so a traversal sequence cannot escape it.
 */
export function streamFile(row, res) {
  const base = resolve(UPLOADS_DIR)
  const abs  = resolve(join(base, row.storage_key))
  if (!abs.startsWith(base + '/') && abs !== base) throw new Error('Invalid storage key')
  if (!existsSync(abs)) throw new Error('File missing from storage')

  res.setHeader('Content-Type', row.mime_type)
  res.setHeader('Content-Length', row.size_bytes)
  res.setHeader('Content-Disposition', `attachment; filename="${row.original_filename.replace(/"/g, '')}"`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  createReadStream(abs).pipe(res)
}

export function softDeleteFile(fileId, userId) {
  const r = getDb().prepare(
    "UPDATE files SET deleted_at = datetime('now') WHERE id = ? AND owner_user_id = ? AND deleted_at IS NULL"
  ).run(fileId, userId)
  return r.changes > 0
}

// ─── Signed download links ───────────────────────────────────────────────────
//
// download_url is persisted on the job and included in notification emails, so
// it must work when followed as a plain link. A browser navigation carries no
// Authorization header, so the Bearer-only route returned 401 for every stored
// link. These tokens bind {fileId, userId} with a short expiry, so the URL is
// self-authenticating without exposing the session token.

import { createHmac, timingSafeEqual as tse } from 'crypto'

const LINK_TTL_SECONDS = parseInt(process.env.DOWNLOAD_LINK_TTL_SECONDS || '604800', 10) // 7 days

function secret() {
  const s = process.env.JWT_SECRET
  if (!s) throw new Error('JWT_SECRET is required to sign download links')
  return s
}

const b64url = (buf) => Buffer.from(buf).toString('base64url')

/** @returns {string} an opaque token for `?token=` */
export function signDownloadToken(fileId, userId, ttlSeconds = LINK_TTL_SECONDS) {
  const exp     = Math.floor(Date.now() / 1000) + ttlSeconds
  const payload = b64url(JSON.stringify({ f: fileId, u: userId, e: exp }))
  const sig     = createHmac('sha256', secret()).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

/** @returns {{fileId, userId} | null} */
export function verifyDownloadToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null
  const [payload, sig] = token.split('.')
  const expected = createHmac('sha256', secret()).update(payload).digest('base64url')
  const a = Buffer.from(sig || ''), b = Buffer.from(expected)
  if (a.length !== b.length || !tse(a, b)) return null
  try {
    const { f, u, e } = JSON.parse(Buffer.from(payload, 'base64url').toString())
    if (!f || !u || !e || e < Math.floor(Date.now() / 1000)) return null
    return { fileId: f, userId: u }
  } catch { return null }
}

/** Absolute, self-authenticating URL for a file. */
export function buildDownloadUrl(fileId, userId, publicUrl = process.env.PUBLIC_URL || 'http://localhost:8002') {
  return `${publicUrl}/api/v1/files/${fileId}?token=${signDownloadToken(fileId, userId)}`
}
