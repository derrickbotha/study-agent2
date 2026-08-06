/**
 * File download — owner-scoped.
 *
 * Replaces `app.use('/uploads', requireAuth, express.static(...))`, which
 * authenticated the caller but never checked whether the file was theirs.
 *
 * Two ways to authorise a download:
 *   1. `Authorization: Bearer <access token>` — for fetch() from the app.
 *   2. `?token=<signed>` — for links. download_url is persisted on the job and
 *      embedded in notification emails, and a browser following a link sends no
 *      Authorization header, so a Bearer-only route 401s on every stored link.
 */

import { Router }      from 'express'
import { requireAuth } from '../middleware/auth.js'
import {
  getFileForUser, listUserFiles, streamFile, softDeleteFile,
  verifyDownloadToken, buildDownloadUrl,
} from '../services/files.js'

const router = Router()

router.get('/', requireAuth, (req, res) => {
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || '50', 10)))
  const items = listUserFiles(req.user.id, limit).map(f => ({
    ...f,
    download_url: buildDownloadUrl(f.id, req.user.id),
  }))
  res.json({ status: 'success', data: { items } })
})

/** Mint a fresh signed link (the stored one may have expired). */
router.get('/:id/link', requireAuth, (req, res) => {
  const row = getFileForUser(req.params.id, req.user.id)
  if (!row) return res.status(404).json({ status: 'error', message: 'File not found.' })
  res.json({ status: 'success', data: { download_url: buildDownloadUrl(row.id, req.user.id) } })
})

/**
 * Download. Resolves identity from a signed token when present, otherwise falls
 * back to the Bearer session.
 */
router.get('/:id', resolveDownloadIdentity, (req, res) => {
  const row = getFileForUser(req.params.id, req.user.id)
  // 404 rather than 403: do not confirm that another user's file exists.
  if (!row) return res.status(404).json({ status: 'error', message: 'File not found.' })
  try {
    streamFile(row, res)
  } catch {
    res.status(410).json({ status: 'error', message: 'File is no longer available.' })
  }
})

router.delete('/:id', requireAuth, (req, res) => {
  const done = softDeleteFile(req.params.id, req.user.id)
  return done
    ? res.json({ status: 'success', data: { deleted: true } })
    : res.status(404).json({ status: 'error', message: 'File not found.' })
})

/**
 * A valid token authorises exactly one file for exactly one user, so it is
 * checked against the :id in the path — a token for file A cannot fetch file B.
 */
function resolveDownloadIdentity(req, res, next) {
  const token = req.query.token
  if (token) {
    const claim = verifyDownloadToken(String(token))
    if (!claim || claim.fileId !== req.params.id) {
      return res.status(404).json({ status: 'error', message: 'File not found.' })
    }
    req.user = { id: claim.userId }
    return next()
  }
  return requireAuth(req, res, next)
}

export default router
