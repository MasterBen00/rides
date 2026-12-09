import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { stripMarkdownLite } from '../shared/markdown'
import { slugify, uniqueSlug } from '../shared/slug'
import { buildStory, heatPoints, pickCover, rideCard } from '../shared/story'
import { formatKm } from '../shared/format'
import {
  VARIANT_SIZES,
  type AdminRideSummary,
  type AdminUserSummary,
  type PrivacySettings,
  type PublishVisibility,
  type Ride,
  type RiderRef,
  type RiderProfile,
  type RidesIndex,
  type TrackPoint,
  type User,
} from '../shared/types'
import { SESSION_TTL_MS, createLoginLink, createSession, deleteSession, deleteUserSessions, pruneAuth, redeemLoginLink, sessionUser } from './auth'
import {
  allSlugs,
  chaptersFor,
  countRidePhotos,
  countUserRides,
  encodeTrack,
  getActiveUserByHandle,
  getOwnChapterRideId,
  getOwnPhotoRow,
  getOwnRide,
  getPhotoForServing,
  getPhotoRow,
  getPrivacy,
  getPrivacyMany,
  getRideBySlug,
  getUser,
  handleTaken,
  listUserRides,
  maxPosition,
  photosFor,
  photosForRides,
  privacyKey,
  publishedRides,
  setPrivacy,
  storageUsed,
  toPhoto,
  toUser,
  touchRide,
  type UserRow,
} from './db'
import { checkImage } from './lib/image'
import { injectMeta, storyDescription } from './meta'
import { checkPassword, sha256, signSessionId, signShareInputs, verifySessionCookie } from './lib/session'
import {
  validateChapter,
  validateNewRider,
  validateOrder,
  validatePhotoCreate,
  validatePhotoPatch,
  validatePrivacy,
  validateProfile,
  validateRidePatch,
  validateTrack,
  validateUserPatch,
} from './lib/validate'

type AppEnv = {
  Bindings: Env
  /** Filled lazily by currentUser(): undefined = not looked up yet. */
  Variables: { user: User | null | undefined; sessionId: string | null | undefined }
}
const app = new Hono<AppEnv>()

const SESSION_COOKIE = 'rides_session'
const MAX_VARIANT_BYTES = 12 * 1024 * 1024
const MAX_OG_BYTES = 3 * 1024 * 1024
const IMMUTABLE = 'public, max-age=31536000, immutable'

/** Free-tier guard rails for invited riders (the owner is not limited). */
export const LIMITS = {
  ridesPerRider: 200,
  photosPerRide: 300,
  defaultRiderQuotaBytes: 1024 ** 3,
}
const OWNER_ID = 'owner'

/** Same policy as public/_headers; the Worker sets it on the HTML it serves itself. */
const csp = (frameAncestors: string) =>
  [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://tiles.openfreemap.org",
    "font-src 'self' data:",
    "connect-src 'self' https://tiles.openfreemap.org https://nominatim.openstreetmap.org",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    `frame-ancestors ${frameAncestors}`,
    "form-action 'self'",
  ].join('; ')

const authConfigured = (env: Env) => !!(env.APP_PASSWORD && env.SESSION_SECRET)

/** The signed-in, active user (looked up once per request), or null. */
async function currentUser(c: Context<AppEnv>): Promise<User | null> {
  const cached = c.get('user')
  if (cached !== undefined) return cached
  let user: User | null = null
  const id = c.env.SESSION_SECRET ? await verifySessionCookie(getCookie(c, SESSION_COOKIE), c.env.SESSION_SECRET) : null
  if (id) user = await sessionUser(c.env.DB, id)
  c.set('sessionId', id)
  c.set('user', user)
  return user
}

/** The signed-in user inside /api/admin/* (the middleware guarantees one). */
const me = (c: Context<AppEnv>) => c.get('user')!
const isRider = (u: User) => u.role !== 'owner'
const notFound = (c: Context<AppEnv>) => c.json({ error: 'Not found' }, 404)
const mb = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(bytes < 10 * 1024 ** 2 ? 1 : 0)} MB`

const publicUrl = (c: Context<AppEnv>) => {
  const host = new URL(c.req.url).origin
  // local dev → use the dev origin so OG/canonical URLs work in the preview
  return /localhost|127\.0\.0\.1/.test(host) ? host : c.env.PUBLIC_URL || host
}
const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20)

app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'Internal error' }, 500)
})

// =================================================================================================
// Auth
// =================================================================================================

app.get('/api/session', async (c) => {
  const user = authConfigured(c.env) ? await currentUser(c) : null
  return c.json({ configured: authConfigured(c.env), authenticated: !!user, user })
})

async function startSession(c: Context<AppEnv>, userId: string) {
  const now = Date.now()
  await pruneAuth(c.env.DB, now)
  const { id } = await createSession(c.env.DB, userId, now)
  setCookie(c, SESSION_COOKIE, await signSessionId(c.env.SESSION_SECRET, id), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  })
}

async function rateLimited(c: Context<AppEnv>) {
  if (!c.env.LOGIN_LIMITER) return false
  const { success } = await c.env.LOGIN_LIMITER.limit({ key: c.req.header('cf-connecting-ip') ?? 'local' })
  return !success
}

/** Owner sign-in with APP_PASSWORD. */
app.post('/api/login', async (c) => {
  if (!authConfigured(c.env)) return c.json({ error: 'Login is not configured: set APP_PASSWORD and SESSION_SECRET.' }, 503)
  if (await rateLimited(c)) return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429)
  const body = await c.req.json<{ password?: unknown }>().catch(() => ({}) as { password?: unknown })
  const password = typeof body.password === 'string' ? body.password : ''
  if (!(await checkPassword(password, c.env.APP_PASSWORD, c.env.SESSION_SECRET))) return c.json({ error: 'Wrong password' }, 401)
  await startSession(c, OWNER_ID)
  return c.json({ ok: true })
})

/**
 * Rider sign-in with a personal link (/login/<token>). The page POSTs the token, so link
 * previewers that only GET the URL never spend it.
 */
app.post('/api/login/link', async (c) => {
  if (!authConfigured(c.env)) return c.json({ error: 'Login is not configured.' }, 503)
  if (await rateLimited(c)) return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429)
  const body = await c.req.json<{ token?: unknown }>().catch(() => ({}) as { token?: unknown })
  const userId = await redeemLoginLink(c.env.DB, typeof body.token === 'string' ? body.token : '')
  if (!userId) return c.json({ error: 'This sign-in link is invalid, expired or already used. Ask for a new one.' }, 410)
  await startSession(c, userId)
  return c.json({ ok: true })
})

app.post('/api/logout', async (c) => {
  if (c.env.SESSION_SECRET) {
    const id = await verifySessionCookie(getCookie(c, SESSION_COOKIE), c.env.SESSION_SECRET)
    if (id) await deleteSession(c.env.DB, id)
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return c.json({ ok: true })
})

// Signed-in API. Everything below acts only on the signed-in user's own rides, photos, chapters
// and settings: other users' resources are 404, exactly like ones that don't exist. Mutations also
// need a custom header, which a cross-site form or <img> cannot send (on top of SameSite=Strict).
app.use('/api/admin/*', async (c, next) => {
  if (!authConfigured(c.env) || !(await currentUser(c))) return c.json({ error: 'Unauthorized' }, 401)
  if (c.req.method !== 'GET' && c.req.header('x-rides') !== '1') return c.json({ error: 'Missing x-rides header' }, 400)
  await next()
})

// Owner-only: managing riders.
app.use('/api/admin/users', async (c, next) => (me(c).role === 'owner' ? next() : notFound(c)))
app.use('/api/admin/users/*', async (c, next) => (me(c).role === 'owner' ? next() : notFound(c)))

// =================================================================================================
// Owner: settings
// =================================================================================================

app.get('/api/admin/settings/privacy', async (c) => c.json(await getPrivacy(c.env.DB, me(c).id)))

app.put('/api/admin/settings/privacy', async (c) => {
  const parsed = validatePrivacy(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  await setPrivacy(c.env.DB, me(c).id, parsed.value)
  return c.json(parsed.value)
})

app.post('/api/admin/settings/privacy/dismiss', async (c) => {
  const p = await getPrivacy(c.env.DB, me(c).id)
  await setPrivacy(c.env.DB, me(c).id, { ...p, prompted: true })
  return c.json({ ...p, prompted: true })
})

app.get('/api/admin/profile', async (c) => c.json({ ...me(c), storageBytes: await storageUsed(c.env.DB, me(c).id) }))

app.patch('/api/admin/profile', async (c) => {
  const parsed = validateProfile(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  const user = me(c)
  if (v.handle && v.handle !== user.handle && (await handleTaken(c.env.DB, v.handle, user.id))) return c.json({ error: 'That handle is already taken' }, 409)
  const col: Record<string, string> = { handle: 'handle', displayName: 'display_name', bio: 'bio', defaultBike: 'default_bike' }
  const entries = Object.entries(v)
  if (entries.length) {
    await c.env.DB.prepare(`UPDATE users SET ${entries.map(([k]) => `${col[k]} = ?`).join(', ')} WHERE id = ?`)
      .bind(...entries.map(([, x]) => x), user.id)
      .run()
  }
  return c.json(await getUser(c.env.DB, user.id))
})

// =================================================================================================
// Owner: rides
// =================================================================================================

app.get('/api/admin/rides', async (c) => {
  const rides = await listUserRides(c.env.DB, me(c).id)
  const photos = await photosForRides(c.env.DB, rides.map((r) => r.id))
  const out: AdminRideSummary[] = rides.map((r) => {
    const list = photos.get(r.id) ?? []
    const cover = list.find((p) => p.id === r.coverPhotoId) ?? list.find((p) => !p.hidden)
    return { ...r, photoCount: list.length, coverBlur: cover?.blur ?? null }
  })
  return c.json({ rides: out })
})

app.post('/api/admin/rides', async (c) => {
  const user = me(c)
  const parsed = validateRidePatch(await c.req.json().catch(() => null), true, user.defaultBike)
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  if (isRider(user) && (await countUserRides(c.env.DB, user.id)) >= LIMITS.ridesPerRider)
    return c.json({ error: `You've reached the limit of ${LIMITS.ridesPerRider} rides. Delete an old one to add more.` }, 403)
  const taken = await allSlugs(c.env.DB)
  const slug = uniqueSlug(v.slug ?? slugify(v.title!, v.date), taken)
  const id = newId()
  const now = Date.now()
  await c.env.DB.prepare(
    'INSERT INTO rides (id, user_id, slug, title, subtitle, date, bike, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, user.id, slug, v.title, v.subtitle ?? '', v.date, v.bike || user.defaultBike || 'Motorbike', 'draft', now, now)
    .run()
  return c.json({ id, slug }, 201)
})

app.get('/api/admin/rides/:id', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id, true)
  if (!found) return notFound(c)
  const [photos, chapters] = await Promise.all([photosFor(c.env.DB, found.ride.id), chaptersFor(c.env.DB, found.ride.id)])
  return c.json({ ride: found.ride, photos, chapters, track: found.track })
})

app.get('/api/admin/rides/:id/publish-review', async (c) => {
  const user = me(c)
  const found = await getOwnRide(c.env.DB, c.req.param('id'), user.id, true)
  if (!found) return notFound(c)
  const rider = { handle: user.handle, name: user.displayName }
  const { story, shareVersion, visibility } = await buildPublicStory(c.env, found.ride, found.track, user.id, rider, true)
  return c.json({ story, shareVersion, visibility }, 200, { 'cache-control': 'private, no-store' })
})

app.patch('/api/admin/rides/:id', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id)
  if (!found) return notFound(c)
  const parsed = validateRidePatch(await c.req.json().catch(() => null), false, me(c).defaultBike)
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  if (v.coverPhotoId) {
    const photo = await getPhotoRow(c.env.DB, v.coverPhotoId)
    if (!photo || photo.ride_id !== found.ride.id) return c.json({ error: 'The cover must be one of this ride\'s photos' }, 400)
  }
  if (v.slug && v.slug !== found.ride.slug) {
    const taken = (await allSlugs(c.env.DB)).filter((s) => s !== found.ride.slug)
    if (taken.includes(v.slug)) return c.json({ error: 'That slug is already used by another ride' }, 409)
  }
  const sets: string[] = []
  const vals: unknown[] = []
  const col: Record<string, string> = {
    title: 'title',
    subtitle: 'subtitle',
    date: 'date',
    bike: 'bike',
    status: 'status',
    slug: 'slug',
    coverPhotoId: 'cover_photo_id',
    startPlace: 'start_place',
    endPlace: 'end_place',
  }
  for (const [k, v2] of Object.entries(v)) {
    sets.push(`${col[k]} = ?`)
    vals.push(v2)
  }
  const now = Date.now()
  if (v.status && v.status !== 'draft' && !found.ride.publishedAt) {
    sets.push('published_at = ?')
    vals.push(now)
  }
  sets.push('updated_at = ?')
  vals.push(now)
  await c.env.DB.prepare(`UPDATE rides SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, found.ride.id).run()
  return c.json((await getOwnRide(c.env.DB, found.ride.id, me(c).id))!.ride)
})

app.delete('/api/admin/rides/:id', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id)
  if (!found) return notFound(c)
  await deleteRides(c.env, [found.ride.id])
  return c.json({ ok: true })
})

/** Deletes rides with their photos, chapters and R2 objects. */
async function deleteRides(env: Env, rideIds: string[]) {
  for (const id of rideIds) for (const prefix of [`photos/${id}/`, `og/${id}/`]) await deletePrefix(env.PHOTOS, prefix)
  const stmts = rideIds.flatMap((id) => [
    env.DB.prepare('DELETE FROM photos WHERE ride_id = ?').bind(id),
    env.DB.prepare('DELETE FROM chapters WHERE ride_id = ?').bind(id),
    env.DB.prepare('DELETE FROM rides WHERE id = ?').bind(id),
  ])
  if (stmts.length) await env.DB.batch(stmts)
}

async function deletePrefix(bucket: R2Bucket, prefix: string) {
  let cursor: string | undefined
  do {
    const list = await bucket.list({ prefix, cursor, limit: 1000 })
    if (list.objects.length) await bucket.delete(list.objects.map((o) => o.key))
    cursor = list.truncated ? list.cursor : undefined
  } while (cursor)
}

app.put('/api/admin/rides/:id/track', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id)
  if (!found) return notFound(c)
  const parsed = validateTrack(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const { name, points, stats } = parsed.value
  await c.env.DB.prepare('UPDATE rides SET track = ?, track_name = ?, track_stats = ?, updated_at = ? WHERE id = ?')
    .bind(encodeTrack(points), name, JSON.stringify(stats), Date.now(), found.ride.id)
    .run()
  return c.json({ ok: true })
})

app.delete('/api/admin/rides/:id/track', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id)
  if (!found) return notFound(c)
  await c.env.DB.prepare('UPDATE rides SET track = NULL, track_name = NULL, track_stats = NULL, updated_at = ? WHERE id = ?')
    .bind(Date.now(), found.ride.id)
    .run()
  return c.json({ ok: true })
})

app.put('/api/admin/rides/:id/order', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id)
  if (!found) return notFound(c)
  const rideId = found.ride.id
  const parsed = validateOrder(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const stmts = parsed.value.map((it, i) =>
    c.env.DB.prepare(`UPDATE ${it.kind === 'photo' ? 'photos' : 'chapters'} SET position = ? WHERE id = ? AND ride_id = ?`).bind(i + 1, it.id, rideId),
  )
  if (stmts.length) await c.env.DB.batch(stmts)
  await touchRide(c.env.DB, rideId)
  return c.json({ ok: true })
})

/** Share image (1200×630) rendered in the editor's canvas. */
app.put('/api/admin/rides/:id/og', async (c) => {
  const user = me(c)
  const found = await getOwnRide(c.env.DB, c.req.param('id'), user.id, true)
  if (!found) return notFound(c)
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  if (bytes.length > MAX_OG_BYTES) return c.json({ error: 'Image too large' }, 413)
  const check = checkImage(bytes)
  if (!check.ok) return c.json({ error: check.error }, 415)
  const reviewed = c.req.query('version')
  if (reviewed) {
    const { shareVersion } = await buildPublicStory(c.env, found.ride, found.track, user.id, { handle: user.handle, name: user.displayName })
    if (reviewed !== shareVersion) return c.json({ error: 'The ride changed. Review it again.' }, 409)
  }
  const filename = `${newId()}.${check.type === 'image/webp' ? 'webp' : 'jpg'}`
  const key = `og/${found.ride.id}/${reviewed ? `${reviewed}/` : ''}${filename}`
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: check.type, cacheControl: IMMUTABLE } })
  await c.env.DB.prepare('UPDATE rides SET og_key = ?, updated_at = ? WHERE id = ?').bind(key, Date.now(), found.ride.id).run()
  if (found.ride.ogKey && found.ride.ogKey !== key) await c.env.PHOTOS.delete(found.ride.ogKey)
  return c.json({ ok: true, key })
})

// =================================================================================================
// Owner: photos & chapters
// =================================================================================================

app.post('/api/admin/rides/:id/photos', async (c) => {
  const user = me(c)
  const found = await getOwnRide(c.env.DB, c.req.param('id'), user.id)
  if (!found) return notFound(c)
  const parsed = validatePhotoCreate(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  if (isRider(user) && (await countRidePhotos(c.env.DB, found.ride.id)) >= LIMITS.photosPerRide)
    return c.json({ error: `A ride can have at most ${LIMITS.photosPerRide} photos.` }, 403)
  const quota = await quotaError(c.env.DB, user, 1)
  if (quota) return c.json({ error: quota }, 413)
  const v = parsed.value
  const id = newId()
  const pos = (await maxPosition(c.env.DB, found.ride.id)) + 1
  await c.env.DB.prepare(
    `INSERT INTO photos (id, ride_id, position, taken_at, time_source, lat, lng, alt, location_source, camera, width, height, blur, content_type, original_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, found.ride.id, pos, v.takenAt, v.timeSource, v.lat, v.lng, v.alt, v.lat != null ? 'exif' : null, v.camera, v.width, v.height, v.blur, v.contentType, v.originalName, Date.now())
    .run()
  await touchRide(c.env.DB, found.ride.id)
  return c.json(toPhoto((await getPhotoRow(c.env.DB, id))!), 201)
})

/** Error message when `addBytes` more would push the user over their storage quota. */
async function quotaError(db: D1Database, user: User, addBytes: number): Promise<string | null> {
  if (user.storageQuotaBytes == null) return null
  const used = await storageUsed(db, user.id)
  if (used + addBytes <= user.storageQuotaBytes) return null
  return `Storage quota reached: ${mb(used)} of ${mb(user.storageQuotaBytes)} used. Delete some photos or ask Baniamin for more space.`
}

app.get('/api/admin/photos/:id', async (c) => {
  const row = await getOwnPhotoRow(c.env.DB, c.req.param('id'), me(c).id)
  return row ? c.json(toPhoto(row)) : notFound(c)
})

/** Upload one size variant. Body = the raw WebP/JPEG bytes (already resized and EXIF-free). */
app.put('/api/admin/photos/:id/file/:size', async (c) => {
  const size = Number(c.req.param('size'))
  if (!(VARIANT_SIZES as readonly number[]).includes(size)) return c.json({ error: 'Unknown size' }, 400)
  const row = await getOwnPhotoRow(c.env.DB, c.req.param('id'), me(c).id)
  if (!row) return notFound(c)
  const len = Number(c.req.header('content-length') ?? 0)
  if (len > MAX_VARIANT_BYTES) return c.json({ error: 'File too large' }, 413)
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  if (bytes.length > MAX_VARIANT_BYTES) return c.json({ error: 'File too large' }, 413)
  const check = checkImage(bytes)
  if (!check.ok) return c.json({ error: check.error }, 415)
  const key = `photos/${row.ride_id}/${row.id}/${size}`
  // a retried variant replaces the earlier upload, so only the difference counts
  const previous = (JSON.parse(row.variants) as number[]).includes(size) ? ((await c.env.PHOTOS.head(key))?.size ?? 0) : 0
  const quota = await quotaError(c.env.DB, me(c), bytes.length - previous)
  if (quota) return c.json({ error: quota }, 413)
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: check.type, cacheControl: IMMUTABLE } })
  // atomic "add to set" so parallel variant uploads don't overwrite each other
  await c.env.DB.prepare(
    `UPDATE photos SET content_type = ?2, bytes = MAX(0, bytes + ?4), variants = (
       SELECT json_group_array(v) FROM (SELECT DISTINCT value AS v FROM json_each(photos.variants) UNION SELECT ?3 ORDER BY v)
     ) WHERE id = ?1`,
  )
    .bind(row.id, check.type, size, bytes.length - previous)
    .run()
  return c.json(toPhoto((await getPhotoRow(c.env.DB, row.id))!))
})

app.patch('/api/admin/photos/:id', async (c) => {
  const row = await getOwnPhotoRow(c.env.DB, c.req.param('id'), me(c).id)
  if (!row) return notFound(c)
  const parsed = validatePhotoPatch(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  const sets: string[] = []
  const vals: unknown[] = []
  if (v.caption !== undefined) sets.push('caption = ?'), vals.push(v.caption)
  if (v.hidden !== undefined) sets.push('hidden = ?'), vals.push(v.hidden ? 1 : 0)
  if (v.highlight !== undefined) sets.push('highlight = ?'), vals.push(v.highlight ? 1 : 0)
  if (v.location !== undefined) {
    if (v.location) sets.push('lat = ?', 'lng = ?', 'alt = NULL', "location_source = 'manual'"), vals.push(v.location.lat, v.location.lng)
    else sets.push('lat = NULL', 'lng = NULL', 'alt = NULL', 'location_source = NULL')
  }
  if (sets.length) await c.env.DB.prepare(`UPDATE photos SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, row.id).run()
  await touchRide(c.env.DB, row.ride_id)
  return c.json(toPhoto((await getPhotoRow(c.env.DB, row.id))!))
})

app.delete('/api/admin/photos/:id', async (c) => {
  const row = await getOwnPhotoRow(c.env.DB, c.req.param('id'), me(c).id)
  if (!row) return notFound(c)
  await c.env.PHOTOS.delete(VARIANT_SIZES.map((s) => `photos/${row.ride_id}/${row.id}/${s}`))
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(row.id),
    c.env.DB.prepare('UPDATE rides SET cover_photo_id = NULL WHERE id = ? AND cover_photo_id = ?').bind(row.ride_id, row.id),
  ])
  await touchRide(c.env.DB, row.ride_id)
  return c.json({ ok: true })
})

app.post('/api/admin/rides/:id/chapters', async (c) => {
  const found = await getOwnRide(c.env.DB, c.req.param('id'), me(c).id)
  if (!found) return notFound(c)
  const parsed = validateChapter(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const id = newId()
  const pos = (await maxPosition(c.env.DB, found.ride.id)) + 1
  await c.env.DB.prepare('INSERT INTO chapters (id, ride_id, position, title, body) VALUES (?, ?, ?, ?, ?)')
    .bind(id, found.ride.id, pos, parsed.value.title ?? 'New chapter', parsed.value.body ?? '')
    .run()
  await touchRide(c.env.DB, found.ride.id)
  return c.json({ id, rideId: found.ride.id, position: pos, title: parsed.value.title ?? 'New chapter', body: parsed.value.body ?? '' }, 201)
})

app.patch('/api/admin/chapters/:id', async (c) => {
  const rideId = await getOwnChapterRideId(c.env.DB, c.req.param('id'), me(c).id)
  if (!rideId) return notFound(c)
  const parsed = validateChapter(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  const sets: string[] = []
  const vals: unknown[] = []
  if (v.title !== undefined) sets.push('title = ?'), vals.push(v.title)
  if (v.body !== undefined) sets.push('body = ?'), vals.push(v.body)
  if (!sets.length) return c.json({ ok: true })
  await c.env.DB.prepare(`UPDATE chapters SET ${sets.join(', ')} WHERE id = ? AND ride_id = ?`).bind(...vals, c.req.param('id'), rideId).run()
  await touchRide(c.env.DB, rideId)
  return c.json({ ok: true })
})

app.delete('/api/admin/chapters/:id', async (c) => {
  const rideId = await getOwnChapterRideId(c.env.DB, c.req.param('id'), me(c).id)
  if (!rideId) return notFound(c)
  await c.env.DB.prepare('DELETE FROM chapters WHERE id = ? AND ride_id = ?').bind(c.req.param('id'), rideId).run()
  await touchRide(c.env.DB, rideId)
  return c.json({ ok: true })
})

// =================================================================================================
// Owner: riders
// =================================================================================================

async function userSummaries(db: D1Database, id?: string): Promise<AdminUserSummary[]> {
  const now = Date.now()
  const { results } = await db
    .prepare(
      `SELECT u.*,
         (SELECT COUNT(*) FROM rides r WHERE r.user_id = u.id) AS ride_count,
         (SELECT COALESCE(SUM(p.bytes), 0) FROM photos p JOIN rides r ON r.id = p.ride_id WHERE r.user_id = u.id) AS storage_bytes,
         (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?1) AS active_sessions,
         (SELECT MAX(l.expires_at) FROM login_links l WHERE l.user_id = u.id AND l.used_at IS NULL AND l.expires_at > ?1) AS link_expires_at
       FROM users u ${id ? 'WHERE u.id = ?2' : ''} ORDER BY u.role = 'owner' DESC, u.created_at`,
    )
    .bind(now, ...(id ? [id] : []))
    .all<UserRow & { ride_count: number; storage_bytes: number; active_sessions: number; link_expires_at: number | null }>()
  return results.map((r) => ({
    ...toUser(r),
    rideCount: r.ride_count,
    storageBytes: r.storage_bytes,
    activeSessions: r.active_sessions,
    linkExpiresAt: r.link_expires_at,
  }))
}

app.get('/api/admin/users', async (c) => c.json({ users: await userSummaries(c.env.DB) }))

app.post('/api/admin/users', async (c) => {
  const parsed = validateNewRider(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const { handle, displayName } = parsed.value
  if (await handleTaken(c.env.DB, handle)) return c.json({ error: 'That handle is already taken' }, 409)
  const id = newId()
  await c.env.DB.prepare(
    "INSERT INTO users (id, handle, display_name, role, status, storage_quota_bytes, created_at) VALUES (?, ?, ?, 'rider', 'active', ?, ?)",
  )
    .bind(id, handle, displayName, LIMITS.defaultRiderQuotaBytes, Date.now())
    .run()
  return c.json((await userSummaries(c.env.DB, id))[0], 201)
})

/** A user the owner manages; `riderOnly` refuses the owner's own account. */
async function managedUser(c: Context<AppEnv>, riderOnly: boolean) {
  const user = await getUser(c.env.DB, c.req.param('id') ?? '')
  if (!user) return { res: notFound(c) }
  if (riderOnly && user.role === 'owner') return { res: c.json({ error: 'Not possible for the owner account' }, 400) }
  return { user }
}

app.patch('/api/admin/users/:id', async (c) => {
  const parsed = validateUserPatch(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  const { user, res } = await managedUser(c, v.status !== undefined)
  if (!user) return res
  const sets: string[] = []
  const vals: unknown[] = []
  if (v.status !== undefined) sets.push('status = ?'), vals.push(v.status)
  if (v.storageQuotaBytes !== undefined) sets.push('storage_quota_bytes = ?'), vals.push(v.storageQuotaBytes)
  if (sets.length) await c.env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...vals, user.id).run()
  if (v.status === 'disabled') await deleteUserSessions(c.env.DB, user.id)
  return c.json((await userSummaries(c.env.DB, user.id))[0])
})

app.post('/api/admin/users/:id/link', async (c) => {
  const { user, res } = await managedUser(c, true)
  if (!user) return res
  if (user.status !== 'active') return c.json({ error: 'Enable this rider first' }, 400)
  const { token, expiresAt } = await createLoginLink(c.env.DB, user.id)
  return c.json({ url: `${publicUrl(c)}/login/${token}`, expiresAt }, 201)
})

app.post('/api/admin/users/:id/signout', async (c) => {
  const { user, res } = await managedUser(c, false)
  if (!user) return res
  await deleteUserSessions(c.env.DB, user.id)
  return c.json({ ok: true })
})

app.delete('/api/admin/users/:id', async (c) => {
  const { user, res } = await managedUser(c, true)
  if (!user) return res
  const { results } = await c.env.DB.prepare('SELECT id FROM rides WHERE user_id = ?').bind(user.id).all<{ id: string }>()
  await deleteRides(c.env, results.map((r) => r.id))
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM login_links WHERE user_id = ?').bind(user.id),
    c.env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(privacyKey(user.id)),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ])
  return c.json({ ok: true })
})

// =================================================================================================
// Public API
// =================================================================================================

async function buildPublicStory(env: Env, ride: Ride, track: TrackPoint[] | null, userId: string, rider: RiderRef, editorReview = false) {
  const [photos, chapters, privacy] = await Promise.all([photosFor(env.DB, ride.id), chaptersFor(env.DB, ride.id), getPrivacy(env.DB, userId)])
  let visibility: PublishVisibility | undefined
  const story = buildStory({ ride, photos, chapters, track, privacy, rider }, editorReview ? (review) => { visibility = review } : undefined)
  // Stored images can outlive the route or photo that was approved. Bind them to the
  // render inputs and active zone geometry, independently of status and place-name updates.
  const zones = privacy.enabled ? privacy.zones.map(({ id, lat, lng, radiusM }) => [id, lat, lng, radiusM]) : []
  const photoLocations = story.items.flatMap((item) => item.kind === 'photo' ? [[item.id, item.lat, item.lng]] : [])
  const inputs = [ride.title, ride.subtitle, ride.date, rider.name, story.ride.cover, story.stats, story.route, photoLocations]
  const version = env.SESSION_SECRET
    ? await signShareInputs(env.SESSION_SECRET, JSON.stringify([inputs, zones]))
    : await sha256(JSON.stringify(inputs))
  const shareVersion = `route-v2-${version}`
  // Preexisting images have no matching version. Fall back to the current visible cover.
  const shareKey = ride.ogKey?.startsWith(`og/${ride.id}/${shareVersion}/`) ? ride.ogKey : null
  story.ride.hasOg = shareKey !== null
  story.ride.ogVersion = shareKey ? `${shareVersion}-${shareKey.split('/').pop()}` : shareVersion
  return { story, shareVersion, shareKey, visibility }
}

async function loadStory(c: Context<AppEnv>, slug: string) {
  const found = await getRideBySlug(c.env.DB, slug, true)
  if (!found) return null
  // drafts: only their own rider can preview them
  if (found.ride.status === 'draft' && (await currentUser(c))?.id !== found.userId) return null
  const { story } = await buildPublicStory(c.env, found.ride, found.track, found.userId, found.rider)
  return { ride: found.ride, rider: found.rider, story }
}

app.get('/api/rides/:slug', async (c) => {
  const loaded = await loadStory(c, c.req.param('slug'))
  if (!loaded) return notFound(c)
  const cacheable = loaded.ride.status === 'published'
  return c.json(loaded.story, 200, { 'cache-control': cacheable ? 'public, no-cache' : 'private, no-store' })
})

/** Cards, totals and heatmap for a list of published rides, each with its own rider's privacy zones. */
async function collection(db: D1Database, list: Awaited<ReturnType<typeof publishedRides>>) {
  const [photos, privacy] = await Promise.all([photosForRides(db, list.map((l) => l.ride.id)), getPrivacyMany(db, list.map((l) => l.userId))])
  const out = { rides: [] as RidesIndex['rides'], totalKm: 0, totalPhotos: 0, heat: [] as RidesIndex['heat'] }
  for (const { ride, track, userId, rider } of list) {
    const p = photos.get(ride.id) ?? []
    const settings = privacy.get(userId) as PrivacySettings
    const story = buildStory({ ride, photos: p, chapters: [], track, privacy: settings, rider })
    out.rides.push(rideCard(ride, p, story.stats.distanceKm, rider))
    out.totalKm += story.stats.distanceKm
    out.totalPhotos += story.stats.photoCount
    if (out.heat.length < 20_000) out.heat.push(...heatPoints(story.route, 200, settings.enabled ? { zones: settings.zones, salt: ride.id } : undefined))
  }
  out.totalKm = Math.round(out.totalKm * 10) / 10
  return out
}

app.get('/api/rides', async (c) => {
  const [list, users] = await Promise.all([
    publishedRides(c.env.DB),
    c.env.DB.prepare("SELECT handle, display_name FROM users WHERE status = 'active'").all<{ handle: string; display_name: string }>(),
  ])
  const col = await collection(c.env.DB, list)
  const riders = new Map(users.results.map((u) => [u.handle, { handle: u.handle, name: u.display_name, rides: 0, km: 0 }]))
  for (const r of col.rides) {
    const s = r.rider && riders.get(r.rider.handle)
    if (s) (s.rides++, (s.km += r.distanceKm))
  }
  const out: RidesIndex = {
    ...col,
    riders: [...riders.values()].map((r) => ({ ...r, km: Math.round(r.km * 10) / 10 })).sort((a, b) => b.km - a.km || b.rides - a.rides || a.name.localeCompare(b.name)),
  }
  return c.json(out, 200, { 'cache-control': 'public, no-cache' })
})

async function loadProfile(c: Context<AppEnv>, handle: string): Promise<RiderProfile | null> {
  const user = await getActiveUserByHandle(c.env.DB, handle)
  if (!user) return null
  const col = await collection(c.env.DB, await publishedRides(c.env.DB, user.id))
  return { ...col, riders: [], rider: { handle: user.handle, name: user.displayName, bio: user.bio } }
}

app.get('/api/users/:handle', async (c) => {
  const profile = await loadProfile(c, c.req.param('handle'))
  if (!profile) return notFound(c)
  return c.json(profile, 200, { 'cache-control': 'public, no-cache' })
})

// =================================================================================================
// Images (R2 through the Worker)
// =================================================================================================

app.get('/img/:id/:size', async (c) => {
  const size = Number(c.req.param('size'))
  if (!(VARIANT_SIZES as readonly number[]).includes(size)) return c.notFound()
  const meta = await getPhotoForServing(c.env.DB, c.req.param('id'))
  if (!meta || meta.user_status !== 'active') return c.notFound()
  const isPublic = meta.status !== 'draft' && !meta.hidden
  // drafts and hidden photos: only the ride's own rider
  if (!isPublic && (await currentUser(c))?.id !== meta.user_id) return c.notFound()

  const cache = typeof caches !== 'undefined' ? caches.default : null
  const cacheKey = new Request(new URL(c.req.path, c.req.url).toString())
  if (cache && isPublic) {
    const hit = await cache.match(cacheKey)
    if (hit) return hit
  }
  // fall back to the nearest uploaded size (e.g. a small original has no 2560 variant)
  const variants = (JSON.parse(meta.variants) as number[]).sort((a, b) => a - b)
  const use = variants.find((v) => v >= size) ?? variants[variants.length - 1]
  if (use == null) return c.notFound()
  const obj = await c.env.PHOTOS.get(`photos/${meta.ride_id}/${c.req.param('id')}/${use}`)
  if (!obj) return c.notFound()
  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('etag', obj.httpEtag)
  headers.set('cache-control', isPublic ? IMMUTABLE : 'private, max-age=600')
  headers.set('x-content-type-options', 'nosniff')
  if (c.req.header('if-none-match') === obj.httpEtag) return new Response(null, { status: 304, headers })
  const res = new Response(obj.body, { headers })
  if (cache && isPublic) c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()))
  return res
})

/** Share image: the stored OG render, else the cover photo. */
app.get('/og/:file', async (c) => {
  const slug = c.req.param('file').replace(/\.(jpg|webp)$/, '')
  const found = await getRideBySlug(c.env.DB, slug, true)
  if (!found || found.ride.status === 'draft') return c.notFound()
  if (found.ride.ogKey) {
    const { shareKey } = await buildPublicStory(c.env, found.ride, found.track, found.userId, found.rider)
    const obj = shareKey ? await c.env.PHOTOS.get(shareKey) : null
    if (obj) {
      const headers = new Headers()
      obj.writeHttpMetadata(headers)
      headers.set('cache-control', 'public, no-cache')
      return new Response(obj.body, { headers })
    }
  }
  const photos = await photosFor(c.env.DB, found.ride.id)
  const cover = pickCover(found.ride, photos)
  c.header('cache-control', 'public, no-cache')
  return c.redirect(cover ? `/img/${cover.id}/1280` : '/og-default.jpg', 302)
})

// =================================================================================================
// HTML pages with per-ride meta tags
// =================================================================================================

async function spaShell(c: Context<AppEnv>) {
  return c.env.ASSETS.fetch(new Request(new URL('/', c.req.url), { headers: { accept: 'text/html' } }))
}

async function ridePage(c: Context<AppEnv>, embed: boolean) {
  const slug = c.req.param('slug') ?? ''
  const base = publicUrl(c)
  const shell = await spaShell(c)
  const headers = { 'content-security-policy': csp(embed ? '*' : "'none'"), 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' }
  const loaded = await loadStory(c, slug).catch(() => null)
  if (!loaded) {
    const res = injectMeta(shell, { title: 'Ride not found · Rides', description: 'This ride does not exist or is not public.', url: `${base}/r/${slug}`, image: null, noindex: true }, headers)
    return new Response(res.body, { status: 404, headers: res.headers })
  }
  const { ride, story, rider } = loaded
  const description = storyDescription(story)
  const url = `${base}/r/${ride.slug}`
  const profileUrl = `${base}/u/${rider.handle}`
  const image = story.ride.cover || story.ride.hasOg ? `${base}/og/${ride.slug}.jpg?v=${story.ride.ogVersion}` : `${base}/og-default.jpg`
  return injectMeta(
    shell,
    {
      title: `${ride.title} by ${rider.name} · Rides`,
      description,
      url,
      image,
      imageAlt: `${ride.title} by ${rider.name}: cover photo, route and stats`,
      author: rider.name,
      type: 'article',
      noindex: embed || ride.status !== 'published',
      publishedAt: ride.publishedAt ? new Date(ride.publishedAt).toISOString() : undefined,
      jsonLd: embed
        ? undefined
        : {
            '@context': 'https://schema.org',
            '@type': 'Article',
            headline: ride.title,
            description: stripMarkdownLite(description),
            image,
            datePublished: ride.publishedAt ? new Date(ride.publishedAt).toISOString() : ride.date,
            author: { '@type': 'Person', name: rider.name, url: profileUrl },
            mainEntityOfPage: url,
          },
    },
    headers,
  )
}

app.get('/r/:slug', (c) => ridePage(c, false))
app.get('/embed/:slug', (c) => ridePage(c, true))

app.get('/u/:handle', async (c) => {
  const handle = c.req.param('handle')
  const base = publicUrl(c)
  const shell = await spaShell(c)
  const headers = { 'content-security-policy': csp("'none'"), 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' }
  const profile = await loadProfile(c, handle).catch(() => null)
  if (!profile) {
    const res = injectMeta(shell, { title: 'Rider not found · Rides', description: 'This rider does not exist.', url: `${base}/u/${handle}`, image: null, noindex: true }, headers)
    return new Response(res.body, { status: 404, headers: res.headers })
  }
  const { rider } = profile
  const n = profile.rides.length
  const stats = `${n} ride${n === 1 ? '' : 's'} · ${formatKm(profile.totalKm)} km · ${profile.totalPhotos} photos`
  const description = (rider.bio ? `${rider.bio} — ${stats}` : `Motorbike rides by ${rider.name}, told as photo stories: ${stats}.`).slice(0, 300)
  const cover = profile.rides.find((r) => r.cover)?.cover
  return injectMeta(
    shell,
    {
      title: `${rider.name} · Rides`,
      description,
      url: `${base}/u/${rider.handle}`,
      image: cover ? `${base}/img/${cover.id}/1280` : `${base}/og-default.jpg`,
      imageAlt: `Rides by ${rider.name}`,
      type: 'profile',
      author: rider.name,
      noindex: n === 0,
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        mainEntity: { '@type': 'Person', name: rider.name, alternateName: rider.handle, description: rider.bio || undefined, url: `${base}/u/${rider.handle}` },
      },
    },
    headers,
  )
})

app.get('/sitemap.xml', async (c) => {
  const base = publicUrl(c)
  const rides = await publishedRides(c.env.DB)
  const lastmod = (t: number) => new Date(t).toISOString().slice(0, 10)
  const profiles = new Map<string, number>()
  for (const { ride, rider } of rides) profiles.set(rider.handle, Math.max(profiles.get(rider.handle) ?? 0, ride.updatedAt))
  const urls = [
    `<url><loc>${base}/</loc></url>`,
    ...[...profiles].map(([handle, t]) => `<url><loc>${base}/u/${handle}</loc><lastmod>${lastmod(t)}</lastmod></url>`),
    ...rides.map(({ ride }) => `<url><loc>${base}/r/${ride.slug}</loc><lastmod>${lastmod(ride.updatedAt)}</lastmod></url>`),
  ]
  return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, 200, {
    'content-type': 'application/xml; charset=utf-8',
    'cache-control': 'public, max-age=3600',
  })
})

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

export default app
