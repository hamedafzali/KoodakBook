import 'dotenv/config'
import './lib/asyncErrors' // before any router: async errors reach errorHandler
import express from 'express'
import helmet from 'helmet'
import http from 'http'
import { Server as SocketServer } from 'socket.io'
import { migrate } from './lib/migrate'
import { seedAdmin } from './lib/seedAdmin'
import { setupRealtime } from './lib/realtime'
import cors from 'cors'
import path from 'path'
import authRouter     from './routes/auth'
import childrenRouter from './routes/children'
import plansRouter    from './routes/plans'
import curriculumRouter from './routes/curriculum'
import progressRouter from './routes/progress'
import badgesRouter   from './routes/badges'
import dashboardRouter from './routes/dashboard'
import placementRouter from './routes/placement'
import uploadsRouter  from './routes/uploads'
import adminRouter    from './routes/admin'
import adminUsersRouter from './routes/adminUsers'
import adminTeamRouter from './routes/adminTeam'
import adminAnalyticsRouter from './routes/adminAnalytics'
import adminPlansRouter from './routes/adminPlans'
import adminAiSettingsRouter from './routes/adminAiSettings'
import adminAudioRouter from './routes/adminAudio'
import adminImagesRouter from './routes/adminImages'
import adminWordImagesRouter from './routes/adminWordImages'
import adminStoryCoversRouter from './routes/adminStoryCovers'
import adminPostDraftsRouter from './routes/adminPostDrafts'
import charactersRouter from './routes/characters'
import friendsRouter  from './routes/friends'
import leadsRouter    from './routes/leads'
import aiRouter       from './routes/ai'
import readAloudRouter, { sweepExpiredReadAloud } from './routes/readAloud'
import billingRouter from './routes/billing'
import billingWebhookRouter from './routes/billingWebhook'
import { errorHandler } from './middleware/errorHandler'
import { notifyCrash, notifyStartup } from './lib/adminNotify'
import { startDailySummary } from './lib/adminSummary'
import { logAudit } from './lib/audit'
import appReleasesRouter, { adminAppReleasesRouter } from './routes/appReleases'
import adminReportsRouter from './routes/adminReports'
import feedbackRouter, { adminFeedbackRouter } from './routes/feedback'
import videosRouter, { adminVideosRouter } from './routes/videos'

const app = express()
const PORT = process.env.PORT ?? 4000
const UPLOADS_DIR = process.env.UPLOADS_DIR ?? './uploads'

// Explicitly configured origins
const explicitOrigins = new Set<string>(
  [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:3002',
    process.env.WEB_URL,
    process.env.ADMIN_URL,
  ].filter(Boolean) as string[]
)

// Allow any origin on the standard app ports (3000-3002) so LAN access via
// any hostname or IP works without needing to configure every variation.
const APP_PORTS = new Set(['3000', '3001', '3002'])

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true  // same-origin / server-to-server
  if (explicitOrigins.has(origin)) return true
  try {
    const port = new URL(origin).port
    if (APP_PORTS.has(port)) return true
  } catch { /* malformed origin */ }
  return false
}

// contentSecurityPolicy is off here — the real browsing context is web's own
// CSP (next.config.ts), applied at the page level; this backend has no
// public ingress today (see docker-compose.yml) but sets the rest of
// helmet's defaults (frameguard, hidePoweredBy, noSniff, hsts, etc.) as
// defense-in-depth for whenever that changes, and for direct/LAN access.
app.use(helmet({ contentSecurityPolicy: false }))
app.use(cors({
  origin: (origin, cb) => cb(null, isAllowedOrigin(origin)),
  credentials: true,
}))
// Stripe webhook MUST be mounted before express.json() — it verifies the
// request signature against the exact raw body (see routes/billingWebhook.ts).
app.use('/api/billing/webhook', billingWebhookRouter)

app.use(express.json())

// Serve uploaded files. Every upload path in this codebase embeds a
// timestamp/random suffix (e.g. `${id}-${Date.now()}.ext`) and a changed
// asset always gets a new filename rather than overwriting the old one —
// so these are safe to cache as immutable for a long time; the default
// `max-age=0` was forcing a revalidation round-trip on every single load.
app.use('/uploads', express.static(path.resolve(UPLOADS_DIR), {
  maxAge: '30d',
  immutable: true,
}))

app.get('/health', (_req, res) => res.json({ ok: true }))

app.use('/api/auth',      authRouter)
app.use('/api/children',  childrenRouter)
app.use('/api/plans',     plansRouter)
app.use('/api',           curriculumRouter)
app.use('/api/progress',  progressRouter)
app.use('/api/badges',    badgesRouter)
app.use('/api/dashboard', dashboardRouter)
app.use('/api/placement', placementRouter)
app.use('/api/uploads',   uploadsRouter)
app.use('/api/admin',     adminRouter)
app.use('/api/admin',     adminUsersRouter)
app.use('/api/admin',     adminTeamRouter)
app.use('/api/admin',     adminAnalyticsRouter)
app.use('/api/admin',     adminPlansRouter)
app.use('/api/admin',     adminAiSettingsRouter)
app.use('/api/admin',     adminAudioRouter)
app.use('/api/admin',     adminImagesRouter)
app.use('/api/admin',     adminWordImagesRouter)
app.use('/api/admin',     adminStoryCoversRouter)
app.use('/api/admin',     adminPostDraftsRouter)
app.use('/api/admin',     adminReportsRouter)
app.use('/api/admin',     adminAppReleasesRouter)
app.use('/api/app',       appReleasesRouter)
app.use('/api/admin',     adminFeedbackRouter)
app.use('/api/feedback',  feedbackRouter)
app.use('/api/admin',     adminVideosRouter)
app.use('/api/videos',    videosRouter)
app.use('/api/characters', charactersRouter)
app.use('/api/friends',   friendsRouter)
app.use('/api/leads',     leadsRouter)
app.use('/api/ai',        aiRouter)
app.use('/api/read-aloud', readAloudRouter)
app.use('/api/billing',   billingRouter)

// Must be registered after every route — see errorHandler.ts.
app.use(errorHandler)

// Wrap Express in an HTTP server so Socket.IO can share the port. Native app
// clients send no Origin, so allow any (the JWT handshake is the real gate).
const server = http.createServer(app)
const io = new SocketServer(server, { cors: { origin: '*' } })
setupRealtime(io)

// A dying process tells the operator before it goes (lib/adminNotify,
// throttled so a crash loop is one message, not one per restart). Behaviour is
// otherwise Node's default: log and exit non-zero so Docker restarts it. The
// exit waits for the Telegram call, but never more than 3 seconds.
function dieWithNotice(kind: string, err: unknown) {
  console.error(`[${kind}]`, err)
  const message = err instanceof Error ? `${err.message}\n${err.stack?.split('\n').slice(1, 3).join(' ') ?? ''}` : String(err)
  const exit = () => process.exit(1)
  const timer = setTimeout(exit, 3000)
  notifyCrash({ kind, message }).catch(() => {}).finally(() => { clearTimeout(timer); exit() })
}
process.on('uncaughtException', err => dieWithNotice('uncaughtException', err))
process.on('unhandledRejection', err => dieWithNotice('unhandledRejection', err))

server.listen(PORT, async () => {
  console.log(`Backend running on http://localhost:${PORT}`)
  let applied: string[]
  try {
    applied = await migrate()
  } catch (err) {
    dieWithNotice('migration', err)
    return
  }
  await seedAdmin()
  const version = process.env.APP_VERSION || process.env.npm_package_version || 'dev'
  // Deploy history for the admin System report, and a Telegram heads-up.
  logAudit('system', 'system.startup', null, null, { version, migrations: applied }).catch(() => {})
  notifyStartup({ version, migrations: applied }).catch(() => {})
  startDailySummary()

  // Child voice recordings expire unless a parent keeps them (mig 061). The
  // sweep is cheap (a partial index covers it) and runs in-process rather than
  // as a cron because a missed sweep means audio outliving its stated retention
  // — that should fail with the app, not silently in a scheduler nobody watches.
  const sweep = () => sweepExpiredReadAloud()
    .then(n => { if (n) console.log(`read-aloud: swept ${n} expired recording(s)`) })
    .catch(err => console.error('read-aloud sweep failed', err))
  sweep()
  setInterval(sweep, 6 * 60 * 60 * 1000).unref()
})
