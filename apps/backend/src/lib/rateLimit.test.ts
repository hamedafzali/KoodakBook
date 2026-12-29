import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLimiter } from './rateLimit'

function setup(limit = 2) {
  let t = 0
  const limiter = createLimiter({ limit, windowMs: 1000, now: () => t })
  return { limiter, at: (ms: number) => { t = ms } }
}

test('refuses past the limit, per key', () => {
  const { limiter } = setup()
  assert.deepEqual([limiter.take('a'), limiter.take('a'), limiter.take('a')], [true, true, false])
  assert.equal(limiter.take('b'), true)
})

test('refused attempts do not extend the wait', () => {
  const { limiter, at } = setup()
  limiter.take('a'); limiter.take('a')
  at(900); assert.equal(limiter.take('a'), false)
  at(1000); assert.equal(limiter.take('a'), true)
})

test('refund returns one attempt, reset returns all', () => {
  const { limiter } = setup()
  limiter.take('a'); limiter.take('a'); limiter.refund('a')
  assert.deepEqual([limiter.take('a'), limiter.take('a')], [true, false])
  limiter.reset('a')
  assert.equal(limiter.take('a'), true)
  limiter.refund('never-seen')
  assert.equal(limiter.take('never-seen'), true)
})

test('flooding with new keys does not wipe a recent count', () => {
  const { limiter } = setup(1)
  for (let i = 0; i < 9_999; i++) limiter.take(`old${i}`)
  limiter.take('victim')
  for (let i = 0; i < 5_000; i++) limiter.take(`new${i}`)
  assert.equal(limiter.take('victim'), false)
})
