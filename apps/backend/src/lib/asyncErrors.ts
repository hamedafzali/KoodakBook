/* Express 4 ignores the promise an async handler returns, so a rejection there
 * becomes an unhandled rejection — and index.ts exits the process on those.
 * One bad request then takes the site down for every family.
 *
 * asyncHandler fixes that per route, but only where someone remembered to use
 * it (about 70 handlers didn't). This closes the hole once, for every handler
 * and middleware, present and future: whatever a handler returns, if it is a
 * promise that rejects, the error goes to next() like a thrown one.
 *
 * Import for its side effect BEFORE any request is served (index.ts, first).
 * Express 5 does this natively; delete the file when we move to it. */
import type { NextFunction, Request, Response } from 'express'

type Handler = (req: Request, res: Response, next: NextFunction) => unknown
interface Layer { handle: Handler }

// No types ship for Express internals, hence require.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const LayerClass = require('express/lib/router/layer') as {
  prototype: { handle_request?: (this: Layer, req: Request, res: Response, next: NextFunction) => void }
}

if (typeof LayerClass.prototype.handle_request !== 'function') {
  // Fail at boot, not silently at the first rejected promise in production.
  throw new Error('asyncErrors: Express internals changed, async errors would crash the process')
}

LayerClass.prototype.handle_request = function handle(req, res, next) {
  const fn = this.handle
  if (fn.length > 3) { next(); return } // an error handler, not a request handler
  try {
    const result = fn(req, res, next)
    if (result instanceof Promise) result.catch((err: unknown) => next(err ?? new Error('handler rejected')))
  } catch (err) {
    next(err)
  }
}
