import type { AnimationTemplate, AnimationParams, ImageBrief, ScenePlan, AnimationReview } from './animation'

// ── Auth ──────────────────────────────────────────────────
export interface User {
  id: string
  email: string
  created_at: string
}

// ── Child ─────────────────────────────────────────────────
export interface Child {
  id: string
  parent_id: string
  name: string
  birth_year: number | null
  level: 1 | 2 | 3 | 4
  avatar_url: string | null
  /** Kid-mode login name (mig 039) — parent-defined, globally unique. */
  username?: string | null
  /** 3 character slugs, in order (mig 059) — a picture-password alternative
   *  to typing the username on «ورود بچه‌ها». Null/absent = not set. */
  picture_password?: string[] | null
  created_at: string
  /** Set once the placement probe has run (mig-020). */
  placement_done?: boolean
}

// ── Placement probe (mig-020) ─────────────────────────────
export type Strand = 'P' | 'D' | 'V' | 'F' | 'C'

export interface ProbeChoice {
  id: string
  kind: 'word' | 'letter'
  persian: string
  english?: string
  character?: string
}
export interface ProbeQuestion {
  strand: Strand
  stage: number
  mode: 'listen' | 'read'
  prompt: string
  audio_url?: string | null
  show_text?: string | null
  choices: ProbeChoice[]
  correct_id: string
}
/** V/D/F's one-step staircase bank (docs/placement-probe-rebuild.md §3): the
 *  mid item is always administered first; `hard`/`easy` is chosen from the
 *  mid result. Either branch entry can be `null` — not enough content to
 *  represent that tier distinctly — in which case the strand resolves after
 *  just the mid item, same as the pre-rebuild single-item shape. */
export interface ProbeStaircase {
  mid: ProbeQuestion | null
  hard: ProbeQuestion | null
  easy: ProbeQuestion | null
}

/** The full item bank for one probe administration. C stays single/unbranched
 *  (§3) — `null` means no usable content, so the strand is skipped. */
export interface PlacementProbe {
  V: ProbeStaircase
  D: ProbeStaircase
  F: ProbeStaircase
  C: ProbeQuestion | null
}

/** A strand level-up earned by clearing unlocked content (progress-driven). */
export interface Promotion {
  strand: Strand
  from: number
  to: number
}

export type CreateChildInput = Pick<Child, 'name' | 'birth_year' | 'level' | 'avatar_url'>

// ── Audio (per-section TTS voices) ─────────────────────────
export type AudioSection = 'story' | 'letter' | 'word' | 'phonics' | 'math'
/** Keyed cloud engines only. The free sidecar (piper/edge) was removed in the
 *  single-tier collapse (migration 048) — one voice per section, served to all. */
export type AudioEngine = 'azure' | 'openai' | 'google' | 'elevenlabs'

export interface AudioSectionConfig {
  section: AudioSection
  engine: AudioEngine
  voice: string
}

// ── Interactive characters (mig 042) ───────────────────────
/** Per-emotion tuning stored in `characters.animation.emotions` and applied by
 *  the `actorpals` rig. Sparse — only changed channels. */
export interface EmotionOverride {
  squint?: number
  wide?: number
  mouth?: 'soft' | 'big' | 'frown' | 'o' | 'grin' | 'smirk' | 'wavy' | 'tiny' | 'yawn' | 'side'
  brow?: 'idle' | 'happy' | 'excited' | 'thinking' | 'encouraging' | 'sad' | 'surprised' | 'sleepy' | 'confused' | 'proud' | 'shy'
  /** where the emotion itself points the eyes, each axis -1..1 (added to gaze) */
  gaze?: { x: number; y: number }
}
export interface CharacterAnimation {
  emotions?: Record<string, EmotionOverride>
  [key: string]: unknown
}

export interface AppCharacter {
  id: string
  slug: string
  name_persian: string
  type: 'child' | 'animal' | 'fantasy'
  personality: string
  age_band: number
  level: number
  voice_engine: string
  voice_id: string
  animation: CharacterAnimation
  topics: string[]
  teaching_role: string
  home_scene: string
  is_active: boolean
  sort: number
  lines?: CharacterLine[]
}

export interface CharacterLine {
  id: string
  character_id: string
  trigger: string
  text_persian: string
  audio_url: string | null
  emotion: string
}

// ── Content ───────────────────────────────────────────────
export interface Word {
  id: string
  persian: string
  english: string
  finglish: string | null
  category: WordCategory
  stage: number
  /** Diacritized pronunciation override used only for TTS (homographs). */
  tts_text?: string | null
  audio_url: string | null
  image_url: string | null
  // ── Animation (Phase 0) ──
  animation_template?: AnimationTemplate | null
  animation_params?: AnimationParams
  image_brief?: ImageBrief | null
  animation_review?: AnimationReview
  animation_engine_version?: number | null
  animation_model?: string | null
}

export type WordCategory =
  | 'animals' | 'colors' | 'family' | 'food' | 'body' | 'nature' | 'objects'
  | 'numbers' | 'shapes' | 'feelings' | 'actions' | 'greetings'
  | 'clothes' | 'transportation' | 'weather' | 'school'
  | 'opposites' | 'questions' | 'prepositions'

export interface Letter {
  id: string
  character: string
  name_persian: string
  name_english: string
  group: number
  order_in_group: number
  /** Diacritized pronunciation override used only for TTS (letter names). */
  tts_text?: string | null
  audio_url: string | null
  example_word_id: string | null
  animation_template?: AnimationTemplate | null
  animation_params?: AnimationParams
}

export interface Lesson {
  id: string
  title: string
  type: LessonType
  stage: number
  order_index: number
  description: string | null
  thumbnail_url: string | null
}

export type LessonType = 'vocabulary' | 'alphabet' | 'phonics'

export interface LessonItem {
  id: string
  lesson_id: string
  item_type: 'word' | 'letter'
  word_id: string | null
  letter_id: string | null
  order_index: number
  word?: Word
  letter?: Letter
}

export interface Story {
  id: string
  title_persian: string
  title_english: string
  stage: number
  age_min: number | null
  age_max: number | null
  cover_url: string | null
  pdf_url: string | null
  audio_url: string | null
  created_at: string
}

export interface StoryPage {
  id: string
  story_id: string
  page_number: number
  text_persian: string
  text_english: string | null
  image_url: string | null
  audio_url: string | null
  /** Chosen family-language translation for this page (attached per request). */
  translation?: string | null
  scene_plan?: ScenePlan | null
  animation_review?: AnimationReview
  animation_engine_version?: number | null
  animation_model?: string | null
}

/** A short comprehension-check question attached to a story (migration 064).
 *  `choices` is always exactly 3 Persian answer options; `correct_index`
 *  points at the right one (0-2). Best-effort — most curriculum stories and
 *  any AI story generated before this shipped will simply have none. */
export interface StoryQuestion {
  question_persian: string
  choices: string[]
  correct_index: number
}

export interface StoryPageWord {
  id: string
  page_id: string
  word_id: string
  position: number
  word?: Word
}

// ── Progress ──────────────────────────────────────────────
export type WordStatus = 'introduced' | 'practiced' | 'mastered'

/**
 * Mastery state machine (mig-016). Supersedes the 3-state legacy `status`:
 * introduced → practicing → mastered → consolidated. Productive recall (speak)
 * enriches mastery but never gates it. See project.md §11.1.
 */
export type WordMastery = 'introduced' | 'practicing' | 'mastered' | 'consolidated'

export interface ChildWordProgress {
  id: string
  child_id: string
  word_id: string
  status: WordStatus
  /** New 4-state model (mig-016). Optional during the reader cutover. */
  mastery?: WordMastery
  introduced_at: string
  mastered_at: string | null
  replay_count: number
  box?: number
  due_at?: string | null
  last_reviewed_at?: string | null
  /** Parallel Leitner tracks (mig-016): receptive = hear→recognise, productive = say/recall. */
  box_receptive?: number
  box_productive?: number | null
  due_receptive?: string | null
  due_productive?: string | null
}

export interface MasteryBreakdown {
  introduced: number
  practicing: number
  mastered: number
  consolidated: number
}

/** A word the spaced-repetition scheduler says is due now. */
export interface ReviewItem {
  word_id: string
  box: number
  due_at: string
  /** Miss streak on this word (mig-051). Frontend shouldn't need to threshold
   *  this itself — use `easing`/`needsReteach` instead. */
  consecutive_misses: number
  /** Force the easier mode + more distinct distractors. */
  easing: boolean
  /** Show a no-scoring re-teach beat before quizzing this word again. */
  needsReteach: boolean
  word: Word
}

export interface ChildLessonProgress {
  id: string
  child_id: string
  lesson_id: string
  completed: boolean
  score: number | null
  completed_at: string | null
}

export interface ChildStoryProgress {
  id: string
  child_id: string
  story_id: string
  last_page: number
  completed: boolean
  replay_count: number
  last_read_at: string
}

export interface ChildSession {
  id: string
  child_id: string
  started_at: string
  ended_at: string | null
  duration_sec: number | null
}

// ── Badges ────────────────────────────────────────────────
export type BadgeKey =
  | 'first_lesson'
  | 'first_story'
  | 'words_10'
  | 'words_25'
  | 'stories_3'
  | 'lessons_5'
  | 'streak_7'
  | 'all_alphabet'
  | 'tried_today'
  | 'practiced_again'
  | 'streak_3'

export interface Badge {
  id: string
  key: BadgeKey
  title: string
  description: string | null
  image_url: string | null
  animation_template?: AnimationTemplate | null
  animation_params?: AnimationParams
}

export interface ChildBadge {
  id: string
  child_id: string
  badge_id: string
  earned_at: string
  badge?: Badge
}

// ── Dashboard ─────────────────────────────────────────────
/** A word suggested for the parent to practice with their child — not yet
 *  consolidated, ordered by the same Leitner due-date priority that drives
 *  the child's own review queue (mig-016). `spoken` is a light hint that the
 *  child recognises it but hasn't really produced it yet (a real but partial
 *  signal — box_productive past its first box — not a hard receptive/
 *  productive percentage). */
export interface PracticeWord {
  persian: string
  english: string
  image_url: string | null
  spoken: boolean
}

export interface DashboardSummary {
  child: Child
  streak_days: number
  words_learned: number
  stories_completed: number
  lessons_completed: number
  xp: number
  /** Words bucketed by the mastery state machine (mig-016). */
  mastery_breakdown: MasteryBreakdown
  recent_sessions: ChildSession[]
  recent_badges: ChildBadge[]
  /** Up to 5 words to practice this week (see PracticeWord). Empty once
   *  everything the child has met is consolidated. */
  practice_words: PracticeWord[]
  /** Set only on the response that just granted it (engagementReward.ts's
   *  streak-based free→premium marketing unlock) — a one-shot signal for the
   *  client to show a "you unlocked N days of premium!" moment, not a
   *  standing field to poll. */
  reward_unlocked_days?: number
}

// ── Read-aloud recordings (mig-061) ───────────────────────
/* The record-only half of the north-star event. Note what is absent: there is
 * no `url`. The audio is never addressable by a public URL — the client asks
 * the API for it by id and gets a stream after an ownership check. */
export interface ReadAloudRecording {
  id: string
  child_id: string
  story_id: string | null
  /** Joined in for display; the recordings list is read by a parent, who
   *  thinks in story titles, not ids. */
  story_title?: string | null
  mime_type: string
  bytes: number
  duration_ms: number | null
  /** Null until the parent has played it. Drives the honest "new" marker. */
  heard_at: string | null
  /** Parent pressed «نگه دار» — opts this one recording out of the sweeper. */
  kept: boolean
  expires_at: string
  created_at: string
}

// ── API responses ─────────────────────────────────────────
export interface ApiSuccess<T> {
  data: T
  error: null
  /** HTTP status of the response (set by createApiClient). Undefined when no
   *  response arrived (offline / unreachable) or for a hand-built response. */
  status?: number
}

export interface ApiError {
  data: null
  error: string
  /** HTTP status of the response (set by createApiClient). Undefined when no
   *  response arrived (offline / unreachable) or for a hand-built response. */
  status?: number
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError
