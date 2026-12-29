import { Router, type Response } from 'express'
import { z } from 'zod'
import { query, queryOne } from '../lib/db'
import { requireAuth } from '../middleware/auth'
import { requireChildOwner } from '../middleware/childOwner'
import { getAiSettings, generateStory, translateLines, AiNotConfiguredError, type StoryJSON } from '../lib/ai'
import { synthesizeStoryPages } from '../lib/tts'
import { parseSceneRef, isTranslationLang, langEnglishName } from '@koodakbook/shared'
import { asyncHandler } from '../lib/asyncHandler'
import { notifyAiFailure } from '../lib/adminNotify'
import { isTrialEligible, trialExpiresAt, TRIAL_PLAN_KEY, TRIAL_DURATION_DAYS } from '../lib/tempPremiumTrial'
import { currentPlanSql, mayGrantTempPlan, type PlanRow } from '../lib/accountPlan'

const router = Router()

const generateSchema = z.object({
  child_id: z.string().uuid(),
  theme: z.string().min(1).max(60).optional(),
})

// POST /api/ai/stories/generate — generate a personalized, level-appropriate
// Persian story for a child and save it (scoped to that child). Provider, model
// and prompts come from ai_settings (admin-configurable).
router.post('/stories/generate', requireAuth, requireChildOwner, async (req, res) => {
  const parsed = generateSchema.safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ data: null, error: 'child_id (uuid) required' }); return }

  const settings = await getAiSettings()
  if (!settings) { res.status(503).json({ data: null, error: 'هوش مصنوعی هنوز پیکربندی نشده است' }); return }
  if (!settings.ai_enabled) { res.status(503).json({ data: null, error: 'ساختن داستان با هوش مصنوعی موقتاً خاموش است' }); return }

  const { child_id, theme } = parsed.data

  const child = await queryOne<{ name: string; level: number; birth_year: number | null }>(
    'select name, level, birth_year from children where id = $1',
    [child_id],
  )
  if (!child) { res.status(404).json({ data: null, error: 'Child not found' }); return }

  // Daily cap from the account's plan (ai_stories_per_day feature) — counts
  // today's AI stories across all the family's children. Plans without the
  // feature ("unlimited": family / yearly) fall back to a HARD ceiling: with the
  // free sidecar gone, every story narration is a paid ElevenLabs call, so an
  // uncapped plan is the one real runaway-bill vector. 20/day stays "unlimited"
  // in UX (no family reaches it) while stopping runaway/abuse.
  const DAILY_STORY_HARD_CAP = 20
  const capRow = await queryOne<{ value: string }>(
    `select pf.value from users u
       join plans p on p.key = ${currentPlanSql('u')}
       join plan_features pf on pf.plan_id = p.id and pf.feature_key = 'ai_stories_per_day'
      where u.id = $1`,
    [res.locals.userId],
  )
  const perDay = capRow ? parseInt(capRow.value, 10) : NaN
  const storyLimited = Number.isFinite(perDay)
  const storyCap = storyLimited ? perDay : DAILY_STORY_HARD_CAP
  const usedStories = await queryOne<{ n: string }>(
    `select count(*) as n from stories s
      join children c on c.id = s.created_for_child
     where c.parent_id = $1 and s.ai_generated and s.created_at >= date_trunc('day', now())`,
    [res.locals.userId],
  )
  if (Number(usedStories?.n ?? 0) >= storyCap) {
    // Free→temp-premium unlock (see lib/tempPremiumTrial.ts): a free account
    // that keeps bumping into this cap is the clearest "would benefit from
    // premium" signal we have. Record today's hit, and if that crosses the
    // trigger streak, grant a short premium window and let THIS request
    // through instead of also blocking the moment that earned it.
    let unlockedTrial = false
    const account = await queryOne<PlanRow>(
      'select plan, plan_expires_at, stripe_subscription_id from users where id = $1', [res.locals.userId])
    if (mayGrantTempPlan(account)) {
      const now = new Date().toISOString()
      await query(
        `insert into ai_cap_hits (user_id, hit_date) values ($1, current_date)
         on conflict (user_id, hit_date) do nothing`,
        [res.locals.userId],
      )
      const hitRows = await query<{ hit_date: string }>(
        `select hit_date::text from ai_cap_hits
          where user_id = $1 and hit_date >= current_date - interval '30 days'`,
        [res.locals.userId],
      )
      const lastGrant = await queryOne<{ granted_at: string }>(
        `select granted_at::text from temp_premium_grants
          where user_id = $1 order by granted_at desc limit 1`,
        [res.locals.userId],
      )
      if (isTrialEligible(hitRows.map(r => r.hit_date), lastGrant?.granted_at ?? null, now)) {
        const expiresAt = trialExpiresAt(now)
        await query('update users set plan = $2, plan_expires_at = $3 where id = $1',
          [res.locals.userId, TRIAL_PLAN_KEY, expiresAt])
        await query(
          `insert into temp_premium_grants (user_id, plan_key, reason, expires_at)
           values ($1, $2, 'ai_cap_streak', $3)`,
          [res.locals.userId, TRIAL_PLAN_KEY, expiresAt],
        )
        unlockedTrial = true
      }
    }
    if (!unlockedTrial) {
      res.status(429).json({ data: null, error: storyLimited
        ? `سهم امروزِ داستان‌های شخصی (${perDay} داستان) تمام شد — فردا دوباره بساز! 🌙`
        : 'امروز کلی داستان ساختی! 🌙 فردا دوباره بیا و باز هم بساز.' })
      return
    }
    // Trial granted: fall through and let this generation proceed on the
    // new plan. res.locals carries it to the response payload below so the
    // client can surface "you just unlocked N days of premium" immediately.
    res.locals.trialJustUnlocked = TRIAL_DURATION_DAYS
  }

  // Anchor vocabulary: a few words at or below the child's level so the story
  // reinforces what they're already learning.
  const words = await query<{ persian: string; english: string }>(
    'select persian, english from words where stage <= $1 order by random() limit 12',
    [child.level],
  )
  const vocab = words.map(w => `${w.persian} (${w.english})`).join(', ')

  const pageGuide =
    child.level <= 2
      ? '4 to 5 pages, one very short, simple sentence per page'
      : '6 to 8 pages, one or two short sentences per page'

  let story: StoryJSON
  try {
    story = await generateStory(settings, {
      name: child.name,
      birth: child.birth_year ? ` (born ${child.birth_year})` : '',
      level: child.level,
      theme: theme ?? 'a friendly everyday adventure',
      pageGuide,
      vocab,
    })
  } catch (err) {
    if (err instanceof AiNotConfiguredError) {
      res.status(503).json({ data: null, error: 'هوش مصنوعی هنوز فعال نشده است' })
      return
    }
    console.error('AI story generation failed:', err)
    notifyAiFailure({ feature: 'داستان', message: (err as Error).message ?? String(err) }).catch(() => {})
    res.status(502).json({ data: null, error: 'ساختن داستان موفق نبود. دوباره تلاش کن' })
    return
  }

  const [row] = await query<{ id: string }>(
    `insert into stories (title_persian, title_english, stage, ai_generated, created_for_child)
     values ($1, $2, $3, true, $4) returning id`,
    [story.title_persian, story.title_english, child.level, child_id],
  )
  const inserted: { id: string; text_persian: string }[] = []
  for (let i = 0; i < story.pages.length; i++) {
    const p = story.pages[i]
    // Scene backdrop for the player — validated against the scene library;
    // an unknown slug is dropped (player inherits the previous page's scene).
    const sceneRef = parseSceneRef(p.scene, p.time)
    const [pr] = await query<{ id: string }>(
      'insert into story_pages (story_id, page_number, text_persian, text_english, scene_plan) values ($1, $2, $3, $4, $5) returning id',
      [row.id, i + 1, p.text_persian, p.text_english, sceneRef ? JSON.stringify(sceneRef) : null],
    )
    inserted.push({ id: pr.id, text_persian: p.text_persian })
  }

  // Best-effort audio (so بشنو plays a real voice). Never blocks the story.
  // Single cloud voice for every account; a synth failure just leaves the page
  // audio-less and the client narrates it with the browser voice.
  try {
    const audioMap = await synthesizeStoryPages(row.id, inserted)
    for (const [pageId, url] of Object.entries(audioMap)) {
      await query('update story_pages set audio_url = $1 where id = $2', [url, pageId])
    }
  } catch (err) {
    console.error('TTS step failed:', (err as Error).message)
  }

  // Best-effort comprehension quiz (migration 064) — same fail-open rule as
  // the audio step above: a missing or Zod-rejected `questions` block just
  // means this story has no quiz, never a failed story.
  if (story.questions?.length) {
    try {
      for (let i = 0; i < story.questions.length; i++) {
        const q = story.questions[i]
        await query(
          `insert into story_questions (story_id, question_number, question_persian, choices, correct_index)
           values ($1, $2, $3, $4, $5)`,
          [row.id, i + 1, q.question_persian, JSON.stringify(q.choices), q.correct_index],
        )
      }
    } catch (err) {
      console.error('Story questions save failed:', (err as Error).message)
    }
  }

  res.status(201).json({
    data: {
      id: row.id,
      title_persian: story.title_persian,
      title_english: story.title_english,
      // Present only on the request that earned a fresh trial (see the cap
      // check above) — the client can pop a "you unlocked N days of premium!"
      // moment right when it happens, not just show the plan changing quietly.
      trial_unlocked_days: res.locals.trialJustUnlocked ?? undefined,
    },
    error: null,
  })
})

// GET /api/ai/stories/:child_id — a child's own AI-generated stories, newest first.
router.get('/stories/:child_id', requireAuth, requireChildOwner, async (req, res) => {
  const rows = await query(
    'select * from stories where created_for_child = $1 order by created_at desc',
    [req.params.child_id],
  )
  res.json({ data: rows, error: null })
})

// Flat per-user daily caps for the two AI-calling routes below — found by a
// direct code read (2026-09-17) to have NO cap at all, unlike story
// generation above. synthesizeStoryPages() re-synthesizes every page on
// every call (no skip-if-exists check), so audio regen is real TTS cost each
// time; translate calls the LLM for whatever's missing, and this route has
// no plan check either, so it's reachable by free and premium accounts
// alike. Flat (not plan-tiered) on purpose: these aren't a premium feature
// being metered by tier, they're an abuse/runaway-cost floor — the same role
// the free-tier's own DAILY_STORY_HARD_CAP already plays for unlimited plans
// above. Counted in "pages" (proportional to actual LLM/TTS cost), not
// "calls", via ai_usage_events (migration 065).
const DAILY_TRANSLATE_PAGE_CAP = 100
const DAILY_AUDIO_REGEN_PAGE_CAP = 60

async function todayUsage(userId: string, kind: 'translate_pages' | 'audio_regen'): Promise<number> {
  const row = await queryOne<{ total: string | null }>(
    `select sum(amount) as total from ai_usage_events
      where user_id = $1 and kind = $2 and created_at >= date_trunc('day', now())`,
    [userId, kind],
  )
  return Number(row?.total ?? 0)
}

/** Whether this session may act on a story written for `childId`: the child is
 *  in the caller's family, and a kid login only counts for its own child. */
async function ownsStoryChild(res: Response, childId: string): Promise<boolean> {
  if (res.locals.scope === 'child' && res.locals.childId !== childId) return false
  return !!(await queryOne('select 1 from children where id = $1 and parent_id = $2', [childId, res.locals.userId]))
}

// POST /api/ai/stories/:id/audio — (re)generate audio for an existing AI story,
// so stories made before audio existed (or before TTS was configured) get a voice.
router.post('/stories/:id/audio', requireAuth, asyncHandler(async (req, res) => {
  const storyId = String(req.params.id)
  const story = await queryOne<{ created_for_child: string | null }>(
    'select created_for_child from stories where id = $1 and ai_generated', [storyId])
  if (!story?.created_for_child) { res.status(404).json({ data: null, error: 'Story not found' }); return }

  // Ownership: the AI story's child must belong to the caller.
  if (!(await ownsStoryChild(res, story.created_for_child))) { res.status(403).json({ data: null, error: 'Forbidden' }); return }

  const pages = await query<{ id: string; text_persian: string }>(
    'select id, text_persian from story_pages where story_id = $1 order by page_number', [storyId])

  const usedToday = await todayUsage(res.locals.userId, 'audio_regen')
  if (usedToday + pages.length > DAILY_AUDIO_REGEN_PAGE_CAP) {
    res.status(429).json({ data: null, error: 'سهم امروزِ بازسازی صدا تمام شد — فردا دوباره امتحان کنید' })
    return
  }

  const audioMap = await synthesizeStoryPages(storyId, pages)
  for (const [pageId, url] of Object.entries(audioMap)) {
    await query('update story_pages set audio_url = $1 where id = $2', [url, pageId])
  }
  if (pages.length > 0) {
    await query(
      `insert into ai_usage_events (user_id, kind, amount) values ($1, 'audio_regen', $2)`,
      [res.locals.userId, pages.length],
    )
  }
  res.json({ data: { ok: true, count: Object.keys(audioMap).length }, error: null })
}))

// POST /api/ai/stories/:id/translate { lang } — fill missing translations for
// one language on any story (folk tale or AI). Cached in story_pages.translations
// so it's a one-time cost per story+language, shared across families.
router.post('/stories/:id/translate', requireAuth, asyncHandler(async (req, res) => {
  const storyId = String(req.params.id)
  const lang = String(req.body?.lang ?? '')
  if (!isTranslationLang(lang) || lang === 'en') {
    res.status(400).json({ data: null, error: 'زبان نامعتبر' }); return
  }
  // Folk tales belong to everyone; a story made for one child does not.
  const story = await queryOne<{ created_for_child: string | null }>(
    'select created_for_child from stories where id = $1', [storyId])
  if (!story || (story.created_for_child && !(await ownsStoryChild(res, story.created_for_child)))) {
    res.status(404).json({ data: null, error: 'Story not found' }); return
  }
  const settings = await getAiSettings()
  if (!settings) { res.status(503).json({ data: null, error: 'ترجمه فعلاً در دسترس نیست' }); return }
  if (!settings.ai_enabled) { res.status(503).json({ data: null, error: 'ترجمه با هوش مصنوعی موقتاً خاموش است' }); return }

  const pages = await query<{ id: string; text_persian: string; translations: Record<string, string> }>(
    'select id, text_persian, translations from story_pages where story_id = $1 order by page_number', [storyId])
  const missing = pages.filter(p => !p.translations?.[lang])
  if (missing.length === 0) { res.json({ data: { ok: true, translated: 0 }, error: null }); return }

  const usedToday = await todayUsage(res.locals.userId, 'translate_pages')
  if (usedToday + missing.length > DAILY_TRANSLATE_PAGE_CAP) {
    res.status(429).json({ data: null, error: 'سهم امروزِ ترجمه تمام شد — فردا دوباره امتحان کنید' })
    return
  }

  try {
    const out = await translateLines(settings, missing.map(p => p.text_persian), langEnglishName(lang))
    for (let i = 0; i < missing.length; i++) {
      await query(
        `update story_pages set translations = translations || jsonb_build_object($1::text, $2::text) where id = $3`,
        [lang, out[i], missing[i].id])
    }
    await query(
      `insert into ai_usage_events (user_id, kind, amount) values ($1, 'translate_pages', $2)`,
      [res.locals.userId, missing.length],
    )
    res.json({ data: { ok: true, translated: missing.length }, error: null })
  } catch (err) {
    if (err instanceof AiNotConfiguredError) { res.status(503).json({ data: null, error: 'کلید هوش مصنوعی تنظیم نشده' }); return }
    console.error('translate failed:', (err as Error).message)
    res.status(502).json({ data: null, error: 'ترجمه موفق نبود' })
  }
}))

export default router
