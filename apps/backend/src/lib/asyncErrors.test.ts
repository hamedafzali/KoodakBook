import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import './asyncErrors'
import express, { type ErrorRequestHandler } from 'express'

test('a rejecting handler or middleware reaches the error handler, not the process', async () => {
  const unhandled: unknown[] = []
  const onUnhandled = (e: unknown) => { unhandled.push(e) }
  process.on('unhandledRejection', onUnhandled)

  const app = express()
  const router = express.Router()
  router.get('/handler', async () => { throw new Error('handler') })
  router.get('/middleware', async () => { throw new Error('middleware') }, (_req, res) => { res.json({}) })
  router.get('/sync', () => { throw new Error('sync') })
  router.get('/empty', () => Promise.reject())
  router.get('/fine', async (_req, res) => { res.json({ ok: true }) })
  app.use('/r', router)
  const onError: ErrorRequestHandler = (err, _req, res, _next) => { res.status(500).json({ message: err.message }) }
  app.use(onError)
  const server = app.listen(0)
  await new Promise((r) => server.once('listening', r))
  const get = async (path: string) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/r${path}`)
    return { status: res.status, body: await res.json() as { message?: string; ok?: boolean } }
  }

  try {
    for (const name of ['handler', 'middleware', 'sync']) {
      assert.deepEqual(await get(`/${name}`), { status: 500, body: { message: name } })
    }
    // A bare Promise.reject() must not read as "no error, carry on".
    assert.equal((await get('/empty')).status, 500)
    assert.deepEqual(await get('/fine'), { status: 200, body: { ok: true } })
    await new Promise((r) => setImmediate(r))
    assert.deepEqual(unhandled, [])
  } finally {
    process.off('unhandledRejection', onUnhandled)
    server.closeAllConnections()
    server.close()
  }
})
