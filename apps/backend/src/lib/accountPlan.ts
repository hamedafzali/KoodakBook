import { isPremiumActive } from '@koodakbook/shared'

/**
 * The plan an account has right now. `users.plan` keeps the paid key after
 * `plan_expires_at` passes (nothing resets it), so limits read straight from
 * that column would give an ended trial or reward the paid limits for good.
 *
 * `alias` is the users table alias in the surrounding query, never user input.
 */
export function currentPlanSql(alias: string): string {
  return `(case when ${alias}.plan_expires_at is not null and ${alias}.plan_expires_at <= now()
                then 'free' else ${alias}.plan end)`
}

export interface PlanRow {
  plan: string
  plan_expires_at: string | Date | null
  stripe_subscription_id: string | null
}

/**
 * Whether a short free premium window (trial or streak reward) may be written
 * over this account's plan. An expired date on a live subscription only means
 * the renewal notice hasn't arrived yet; overwriting the plan then would leave
 * a paying family on the gifted plan.
 */
export function mayGrantTempPlan(row: PlanRow | null | undefined): boolean {
  if (!row) return false
  if (row.plan === 'free') return true
  const expiresAt = row.plan_expires_at ? new Date(row.plan_expires_at).toISOString() : null
  return !isPremiumActive(row.plan, expiresAt) && !row.stripe_subscription_id
}
