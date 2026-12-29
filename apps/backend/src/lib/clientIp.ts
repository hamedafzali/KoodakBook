import type { Request } from 'express'

/**
 * The real client IP for rate-limiting, resolved for our proxy chain:
 *
 *     client → Cloudflare edge → cloudflared → web container → backend
 *
 * `req.ip` is the web container's address, the same for every family, so a
 * limiter keyed on it would lock everyone out together.
 *
 * Cloudflare overwrites `CF-Connecting-IP` at its edge, so internet clients
 * can't fake it, and the web container passes it on. Someone on the server's own
 * network who calls the ports directly can send any value: these limits do not
 * hold against them.
 */
export function clientIp(req: Request): string {
  const cf = req.headers['cf-connecting-ip']
  if (typeof cf === 'string' && cf.length > 0) return cf
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff.length > 0) return xff.split(',')[0]!.trim()
  return req.ip ?? 'unknown'
}
