import { Router } from 'express'
import { z } from 'zod'
import { query, queryOne } from '../lib/db'
import { requireAuth, requireParent } from '../middleware/auth'
import { asyncHandler } from '../lib/asyncHandler'
import { childView } from '../lib/childView'
import { currentPlanSql } from '../lib/accountPlan'

const router = Router()

const createChildSchema = z.object({
  name: z.string().trim().min(1, 'نام لازم است').max(40, 'نام خیلی بلند است'),
  birth_year: z.number().int().min(2010).max(2025).nullable().optional(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(1),
  avatar_url: z.string().url().nullable().optional(),
  // Kid-mode login name (mig 039): letters/digits/underscore, no spaces —
  // something a child can type. Empty string clears it.
  username: z.string().trim().toLowerCase()
    .regex(/^[a-z0-9_]{3,20}$/, 'نام کاربری: ۳ تا ۲۰ حرف انگلیسی، عدد یا _')
    .nullable().optional().or(z.literal('')),
})

/** Unique-violation → a message the parent can act on. */
function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505'
}

// Left open to a kid-login session too: every child-mode screen calls this
// to find its own profile among siblings (there's no other "who am I"
// lookup for child mode). It gets only that profile, without the login and
// friend-code fields; creating or editing one below is gated to requireParent.
router.get('/', requireAuth, async (_req, res) => {
  const userId = res.locals.userId
  const scope = res.locals.scope
  const rows = await query(
    `select * from children where parent_id = $1 and ($2::uuid is null or id = $2) order by created_at`,
    [userId, scope === 'child' ? res.locals.childId : null]
  )
  res.json({ data: rows.map(row => childView(row, scope)), error: null })
})

// requireParent: creating a profile (and username, below) is account
// management, not something a kid-login session should ever reach.
router.post('/', requireAuth, requireParent, asyncHandler(async (req, res) => {
  const userId = res.locals.userId
  const parsed = createChildSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ data: null, error: parsed.error.message }); return }

  // Enforce the account's plan child limit (free = 1, premium = 5) server-side —
  // the catalog value alone never stopped a second profile from being created.
  const limitRow = await queryOne<{ value: string }>(
    `select pf.value from users u
       join plans p on p.key = ${currentPlanSql('u')}
       join plan_features pf on pf.plan_id = p.id and pf.feature_key = 'max_children'
      where u.id = $1`, [userId])
  const maxChildren = parseInt(limitRow?.value ?? '1', 10) || 1
  const countRow = await queryOne<{ n: number }>(
    'select count(*)::int as n from children where parent_id = $1', [userId])
  if ((countRow?.n ?? 0) >= maxChildren) {
    res.status(403).json({
      data: null,
      error: `در پلن فعلی حداکثر ${maxChildren} پروفایل کودک می‌توانید بسازید. برای کودک بیشتر، پلن را ارتقا دهید.`,
    })
    return
  }

  const { name, birth_year, level, avatar_url, username } = parsed.data
  try {
    const [child] = await query(
      `insert into children (parent_id, name, birth_year, level, avatar_url, username)
       values ($1, $2, $3, $4, $5, $6) returning *`,
      [userId, name, birth_year ?? null, level, avatar_url ?? null, username || null]
    )
    res.status(201).json({ data: child, error: null })
  } catch (err) {
    if (isUniqueViolation(err)) { res.status(409).json({ data: null, error: 'این نام کاربری قبلاً گرفته شده — یکی دیگر انتخاب کنید' }); return }
    throw err
  }
}))

// requireParent: renaming a profile, changing its login username, or
// picking a different level is account management, not a kid-login action.
router.patch('/:id', requireAuth, requireParent, asyncHandler(async (req, res) => {
  const userId = res.locals.userId
  const parsed = createChildSchema.partial().safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ data: null, error: parsed.error.message }); return }

  const { name, birth_year, level, avatar_url, username } = parsed.data
  try {
    const child = await queryOne(
      `update children set
         name        = coalesce($1, name),
         birth_year  = coalesce($2, birth_year),
         level       = coalesce($3, level),
         avatar_url  = coalesce($4, avatar_url),
         username    = case when $5 then nullif($6, '') else username end
       where id = $7 and parent_id = $8
       returning *`,
      [name ?? null, birth_year ?? null, level ?? null, avatar_url ?? null,
       username !== undefined, username ?? '', req.params.id, userId]
    )
    if (!child) { res.status(404).json({ data: null, error: 'Child not found' }); return }
    res.json({ data: child, error: null })
  } catch (err) {
    if (isUniqueViolation(err)) { res.status(409).json({ data: null, error: 'این نام کاربری قبلاً گرفته شده — یکی دیگر انتخاب کنید' }); return }
    throw err
  }
}))

// ── Picture password (kid-login sequence, mig 059) ───────────────────────
// requireParent: this and username (above) are the two things that let
// someone log in as this child — setting either must never be reachable
// from a kid-login session.
const picturePasswordSchema = z.object({
  // 3 character slugs, in order; null clears it (falls back to username-only).
  slugs: z.array(z.string().min(1)).length(3).nullable(),
})

router.patch('/:id/picture-password', requireAuth, requireParent, asyncHandler(async (req, res) => {
  const userId = res.locals.userId
  const parsed = picturePasswordSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ data: null, error: 'باید ۳ شخصیت انتخاب شود' }); return }

  if (parsed.data.slugs) {
    const rows = await query<{ slug: string }>(
      'select slug from characters where slug = any($1) and is_active', [parsed.data.slugs])
    if (rows.length !== 3) { res.status(400).json({ data: null, error: 'یکی از شخصیت‌ها پیدا نشد' }); return }
  }

  const child = await queryOne(
    `update children set picture_password = $1, picture_failed_attempts = 0, picture_locked_until = null
     where id = $2 and parent_id = $3
     returning id, picture_password`,
    [parsed.data.slugs, req.params.id, userId]
  )
  if (!child) { res.status(404).json({ data: null, error: 'Child not found' }); return }
  res.json({ data: child, error: null })
}))

export default router
