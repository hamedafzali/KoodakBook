import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mayGrantTempPlan } from './accountPlan'

const past = new Date(Date.now() - 1000)
const future = new Date(Date.now() + 86_400_000)

test('free accounts, and accounts whose gifted plan ended, can get a free window', () => {
  assert.equal(mayGrantTempPlan({ plan: 'free', plan_expires_at: null, stripe_subscription_id: null }), true)
  assert.equal(mayGrantTempPlan({ plan: 'premium_solo', plan_expires_at: past, stripe_subscription_id: null }), true)
})

test('a running or open-ended plan is never overwritten', () => {
  assert.equal(mayGrantTempPlan({ plan: 'premium_solo', plan_expires_at: future, stripe_subscription_id: null }), false)
  assert.equal(mayGrantTempPlan({ plan: 'premium', plan_expires_at: null, stripe_subscription_id: null }), false)
})

test('a subscription waiting for its renewal notice is not overwritten', () => {
  assert.equal(mayGrantTempPlan({ plan: 'premium', plan_expires_at: past, stripe_subscription_id: 'sub_1' }), false)
  assert.equal(mayGrantTempPlan(null), false)
})
