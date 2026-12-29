import type { ErrorRequestHandler } from 'express'
import { notifyServerError } from '../lib/adminNotify'

/* Final middleware in the chain. Postgres error codes we can attribute to a
 * malformed request (bad type, not a server fault) map to 400; everything
 * else is logged and returned as a generic 500. Without this, an async
 * handler wrapped in asyncHandler would still surface the raw error as an
 * unhandled Express default, and pg-error-shaped input (e.g. a non-UUID
 * path param hitting a uuid column) would otherwise crash the process. */
const CLIENT_ERROR_PG_CODES = new Set([
  '22P02', // invalid_text_representation — e.g. malformed uuid/int literal
  '22007', // invalid_datetime_format
  '22003', // numeric_value_out_of_range
  '23503', // foreign_key_violation — an id that doesn't exist (or is still used)
])
const UNIQUE_VIOLATION = '23505'

/** The status of an error a library already blamed on the request: body-parser
 *  (malformed JSON, body too large) sets one, multer only has a name. */
function requestErrorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null
  const { status, name, code } = err as { status?: unknown; name?: unknown; code?: unknown }
  if (name === 'MulterError') return code === 'LIMIT_FILE_SIZE' ? 413 : 400
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null
}

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const pgCode = typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined
  // Once the answer went out (work after responding failed) there is nothing
  // left to send: skip to logging it.
  if (!res.headersSent) {
    if (pgCode && CLIENT_ERROR_PG_CODES.has(pgCode)) {
      res.status(400).json({ data: null, error: 'invalid request parameter' })
      return
    }
    if (pgCode === UNIQUE_VIOLATION) {
      res.status(409).json({ data: null, error: 'already exists' })
      return
    }
    const status = requestErrorStatus(err)
    if (status) {
      res.status(status).json({ data: null, error: 'invalid request' })
      return
    }
  }
  console.error(err)
  if (!res.headersSent) res.status(500).json({ data: null, error: 'internal server error' })
  // Admin Telegram heads-up, throttled per route + message (lib/adminNotify).
  const message = err instanceof Error ? err.message : String(err)
  notifyServerError({ method: req.method, path: req.originalUrl ?? req.path, message }).catch(() => {})
}
