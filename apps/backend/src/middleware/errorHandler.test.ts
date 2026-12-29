import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { NextFunction, Request, Response } from 'express'

// errorHandler reaches lib/db through the admin notifier; nothing here connects.
process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused'

async function statusFor(err: unknown): Promise<number | undefined> {
  const { errorHandler } = await import('./errorHandler')
  let status: number | undefined
  const res = { headersSent: false, status(s: number) { status = s; return this }, json() { return this } }
  errorHandler(err, {} as Request, res as unknown as Response, (() => {}) as NextFunction)
  return status
}
const error = (props: object) => Object.assign(new Error('x'), props)

test('errors caused by the request are 4xx, not server faults', async () => {
  assert.equal(await statusFor(error({ code: '22P02' })), 400)
  assert.equal(await statusFor(error({ code: '23503' })), 400)
  assert.equal(await statusFor(error({ code: '23505' })), 409)
  assert.equal(await statusFor(error({ status: 400, type: 'entity.parse.failed' })), 400)
  assert.equal(await statusFor(error({ status: 413 })), 413)
  assert.equal(await statusFor(error({ name: 'MulterError', code: 'LIMIT_FILE_SIZE' })), 413)
  assert.equal(await statusFor(error({ name: 'MulterError', code: 'LIMIT_UNEXPECTED_FILE' })), 400)
})
