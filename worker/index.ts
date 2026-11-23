import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { stripMarkdownLite } from '../shared/markdown'
import { slugify, uniqueSlug } from '../shared/slug'
import { buildStory, heatPoints, rideCard } from '../shared/story'
import { VARIANT_SIZES, type AdminRideSummary, type RidesIndex } from '../shared/types'
import {
  allSlugs,
  chaptersFor,
  decodeTrack,
  encodeTrack,
  getPhotoForServing,
  getPhotoRow,
  getPrivacy,
  getRide,
  getRideBySlug,
  listRides,
  maxPosition,
  photosFor,
  photosForRides,
  setPrivacy,
  toPhoto,
  toRide,
  touchRide,
  type RideRow,
} from './db'
import { checkImage } from './lib/image'
import { injectMeta, storyDescription } from './meta'
import { checkPassword, createSession, verifySession } from './lib/session'
import {
  validateChapter,
  validateOrder,
  validatePhotoCreate,
  validatePhotoPatch,
  validatePrivacy,
  validateRidePatch,
  validateTrack,
} from './lib/validate'

type AppEnv = { Bindings: Env }
const app = new Hono<AppEnv>()

const SESSION_COOKIE = 'rides_session'
const SESSION_TTL_MS = 30 * 86_400_000
const MAX_VARIANT_BYTES = 12 * 1024 * 1024
const MAX_OG_BYTES = 3 * 1024 * 1024
const IMMUTABLE = 'public, max-age=31536000, immutable'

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
const isOwner = async (c: Context<AppEnv>) =>
  authConfigured(c.env) && verifySession(getCookie(c, SESSION_COOKIE), c.env.SESSION_SECRET, Date.now())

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

app.get('/api/session', async (c) => c.json({ configured: authConfigured(c.env), authenticated: await isOwner(c) }))

app.post('/api/login', async (c) => {
  if (!authConfigured(c.env)) return c.json({ error: 'Login is not configured: set APP_PASSWORD and SESSION_SECRET.' }, 503)
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  if (c.env.LOGIN_LIMITER) {
    const { success } = await c.env.LOGIN_LIMITER.limit({ key: ip })
    if (!success) return c.json({ error: 'Too many attempts. Try again in a minute.' }, 429)
  }
  const body = await c.req.json<{ password?: unknown }>().catch(() => ({}) as { password?: unknown })
  const password = typeof body.password === 'string' ? body.password : ''
  if (!(await checkPassword(password, c.env.APP_PASSWORD, c.env.SESSION_SECRET))) return c.json({ error: 'Wrong password' }, 401)
  setCookie(c, SESSION_COOKIE, await createSession(c.env.SESSION_SECRET, Date.now(), SESSION_TTL_MS), {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  })
  return c.json({ ok: true })
})

app.post('/api/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return c.json({ ok: true })
})

// Owner-only API. Mutations also need a custom header, which a cross-site form or <img> cannot
// send (on top of the SameSite=Strict cookie).
app.use('/api/admin/*', async (c, next) => {
  if (!(await isOwner(c))) return c.json({ error: 'Unauthorized' }, 401)
  if (c.req.method !== 'GET' && c.req.header('x-rides') !== '1') return c.json({ error: 'Missing x-rides header' }, 400)
  await next()
})

// =================================================================================================
// Owner: settings
// =================================================================================================

app.get('/api/admin/settings/privacy', async (c) => c.json(await getPrivacy(c.env.DB)))

app.put('/api/admin/settings/privacy', async (c) => {
  const parsed = validatePrivacy(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  await setPrivacy(c.env.DB, parsed.value)
  return c.json(parsed.value)
})

app.post('/api/admin/settings/privacy/dismiss', async (c) => {
  const p = await getPrivacy(c.env.DB)
  await setPrivacy(c.env.DB, { ...p, prompted: true })
  return c.json({ ...p, prompted: true })
})

// =================================================================================================
// Owner: rides
// =================================================================================================

app.get('/api/admin/rides', async (c) => {
  const rides = await listRides(c.env.DB)
  const photos = await photosForRides(c.env.DB, rides.map((r) => r.id))
  const out: AdminRideSummary[] = rides.map((r) => {
    const list = photos.get(r.id) ?? []
    const cover = list.find((p) => p.id === r.coverPhotoId) ?? list.find((p) => !p.hidden)
    return { ...r, photoCount: list.length, coverBlur: cover?.blur ?? null }
  })
  return c.json({ rides: out })
})

app.post('/api/admin/rides', async (c) => {
  const parsed = validateRidePatch(await c.req.json().catch(() => null), true)
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  const taken = await allSlugs(c.env.DB)
  const slug = uniqueSlug(v.slug ?? slugify(v.title!, v.date), taken)
  const id = newId()
  const now = Date.now()
  await c.env.DB.prepare(
    'INSERT INTO rides (id, slug, title, subtitle, date, bike, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, slug, v.title, v.subtitle ?? '', v.date, v.bike || 'Yamaha R15 v3', 'draft', now, now)
    .run()
  return c.json({ id, slug }, 201)
})

app.get('/api/admin/rides/:id', async (c) => {
  const found = await getRide(c.env.DB, c.req.param('id'), true)
  if (!found) return c.json({ error: 'Not found' }, 404)
  const [photos, chapters] = await Promise.all([photosFor(c.env.DB, found.ride.id), chaptersFor(c.env.DB, found.ride.id)])
  return c.json({ ride: found.ride, photos, chapters, track: found.track })
})

app.patch('/api/admin/rides/:id', async (c) => {
  const found = await getRide(c.env.DB, c.req.param('id'))
  if (!found) return c.json({ error: 'Not found' }, 404)
  const parsed = validateRidePatch(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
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
  return c.json((await getRide(c.env.DB, found.ride.id))!.ride)
})

app.delete('/api/admin/rides/:id', async (c) => {
  const found = await getRide(c.env.DB, c.req.param('id'))
  if (!found) return c.json({ error: 'Not found' }, 404)
  for (const prefix of [`photos/${found.ride.id}/`, `og/${found.ride.id}/`]) await deletePrefix(c.env.PHOTOS, prefix)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM photos WHERE ride_id = ?').bind(found.ride.id),
    c.env.DB.prepare('DELETE FROM chapters WHERE ride_id = ?').bind(found.ride.id),
    c.env.DB.prepare('DELETE FROM rides WHERE id = ?').bind(found.ride.id),
  ])
  return c.json({ ok: true })
})

async function deletePrefix(bucket: R2Bucket, prefix: string) {
  let cursor: string | undefined
  do {
    const list = await bucket.list({ prefix, cursor, limit: 1000 })
    if (list.objects.length) await bucket.delete(list.objects.map((o) => o.key))
    cursor = list.truncated ? list.cursor : undefined
  } while (cursor)
}

app.put('/api/admin/rides/:id/track', async (c) => {
  const found = await getRide(c.env.DB, c.req.param('id'))
  if (!found) return c.json({ error: 'Not found' }, 404)
  const parsed = validateTrack(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const { name, points, stats } = parsed.value
  await c.env.DB.prepare('UPDATE rides SET track = ?, track_name = ?, track_stats = ?, updated_at = ? WHERE id = ?')
    .bind(encodeTrack(points), name, JSON.stringify(stats), Date.now(), found.ride.id)
    .run()
  return c.json({ ok: true })
})

app.delete('/api/admin/rides/:id/track', async (c) => {
  await c.env.DB.prepare('UPDATE rides SET track = NULL, track_name = NULL, track_stats = NULL, updated_at = ? WHERE id = ?')
    .bind(Date.now(), c.req.param('id'))
    .run()
  return c.json({ ok: true })
})

app.put('/api/admin/rides/:id/order', async (c) => {
  const rideId = c.req.param('id')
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
  const found = await getRide(c.env.DB, c.req.param('id'))
  if (!found) return c.json({ error: 'Not found' }, 404)
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  if (bytes.length > MAX_OG_BYTES) return c.json({ error: 'Image too large' }, 413)
  const check = checkImage(bytes)
  if (!check.ok) return c.json({ error: check.error }, 415)
  const key = `og/${found.ride.id}/${Date.now()}.${check.type === 'image/webp' ? 'webp' : 'jpg'}`
  await c.env.PHOTOS.put(key, bytes, { httpMetadata: { contentType: check.type, cacheControl: IMMUTABLE } })
  if (found.ride.ogKey) await c.env.PHOTOS.delete(found.ride.ogKey)
  await c.env.DB.prepare('UPDATE rides SET og_key = ?, updated_at = ? WHERE id = ?').bind(key, Date.now(), found.ride.id).run()
  return c.json({ ok: true, key })
})

// =================================================================================================
// Owner: photos & chapters
// =================================================================================================

app.post('/api/admin/rides/:id/photos', async (c) => {
  const found = await getRide(c.env.DB, c.req.param('id'))
  if (!found) return c.json({ error: 'Not found' }, 404)
  const parsed = validatePhotoCreate(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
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

app.get('/api/admin/photos/:id', async (c) => {
  const row = await getPhotoRow(c.env.DB, c.req.param('id'))
  return row ? c.json(toPhoto(row)) : c.json({ error: 'Not found' }, 404)
})

/** Upload one size variant. Body = the raw WebP/JPEG bytes (already resized and EXIF-free). */
app.put('/api/admin/photos/:id/file/:size', async (c) => {
  const size = Number(c.req.param('size'))
  if (!(VARIANT_SIZES as readonly number[]).includes(size)) return c.json({ error: 'Unknown size' }, 400)
  const row = await getPhotoRow(c.env.DB, c.req.param('id'))
  if (!row) return c.json({ error: 'Not found' }, 404)
  const len = Number(c.req.header('content-length') ?? 0)
  if (len > MAX_VARIANT_BYTES) return c.json({ error: 'File too large' }, 413)
  const bytes = new Uint8Array(await c.req.arrayBuffer())
  if (bytes.length > MAX_VARIANT_BYTES) return c.json({ error: 'File too large' }, 413)
  const check = checkImage(bytes)
  if (!check.ok) return c.json({ error: check.error }, 415)
  await c.env.PHOTOS.put(`photos/${row.ride_id}/${row.id}/${size}`, bytes, {
    httpMetadata: { contentType: check.type, cacheControl: IMMUTABLE },
  })
  // atomic "add to set" so parallel variant uploads don't overwrite each other
  await c.env.DB.prepare(
    `UPDATE photos SET content_type = ?2, variants = (
       SELECT json_group_array(v) FROM (SELECT DISTINCT value AS v FROM json_each(photos.variants) UNION SELECT ?3 ORDER BY v)
     ) WHERE id = ?1`,
  )
    .bind(row.id, check.type, size)
    .run()
  return c.json(toPhoto((await getPhotoRow(c.env.DB, row.id))!))
})

app.patch('/api/admin/photos/:id', async (c) => {
  const row = await getPhotoRow(c.env.DB, c.req.param('id'))
  if (!row) return c.json({ error: 'Not found' }, 404)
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
  const row = await getPhotoRow(c.env.DB, c.req.param('id'))
  if (!row) return c.json({ error: 'Not found' }, 404)
  await c.env.PHOTOS.delete(VARIANT_SIZES.map((s) => `photos/${row.ride_id}/${row.id}/${s}`))
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM photos WHERE id = ?').bind(row.id),
    c.env.DB.prepare('UPDATE rides SET cover_photo_id = NULL WHERE id = ? AND cover_photo_id = ?').bind(row.ride_id, row.id),
  ])
  await touchRide(c.env.DB, row.ride_id)
  return c.json({ ok: true })
})

app.post('/api/admin/rides/:id/chapters', async (c) => {
  const found = await getRide(c.env.DB, c.req.param('id'))
  if (!found) return c.json({ error: 'Not found' }, 404)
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
  const parsed = validateChapter(await c.req.json().catch(() => null))
  if ('error' in parsed) return c.json({ error: parsed.error }, 400)
  const v = parsed.value
  const sets: string[] = []
  const vals: unknown[] = []
  if (v.title !== undefined) sets.push('title = ?'), vals.push(v.title)
  if (v.body !== undefined) sets.push('body = ?'), vals.push(v.body)
  if (!sets.length) return c.json({ ok: true })
  const r = await c.env.DB.prepare(`UPDATE chapters SET ${sets.join(', ')} WHERE id = ? RETURNING ride_id`).bind(...vals, c.req.param('id')).first<{ ride_id: string }>()
  if (!r) return c.json({ error: 'Not found' }, 404)
  await touchRide(c.env.DB, r.ride_id)
  return c.json({ ok: true })
})

app.delete('/api/admin/chapters/:id', async (c) => {
  const r = await c.env.DB.prepare('DELETE FROM chapters WHERE id = ? RETURNING ride_id').bind(c.req.param('id')).first<{ ride_id: string }>()
  if (r) await touchRide(c.env.DB, r.ride_id)
  return c.json({ ok: true })
})

// =================================================================================================
// Public API
// =================================================================================================

async function loadStory(c: Context<AppEnv>, slug: string) {
  const found = await getRideBySlug(c.env.DB, slug, true)
  if (!found) return null
  const owner = found.ride.status === 'draft' ? await isOwner(c) : false
  if (found.ride.status === 'draft' && !owner) return null
  const [photos, chapters, privacy] = await Promise.all([photosFor(c.env.DB, found.ride.id), chaptersFor(c.env.DB, found.ride.id), getPrivacy(c.env.DB)])
  return { ride: found.ride, story: buildStory({ ride: found.ride, photos, chapters, track: found.track, privacy }) }
}

app.get('/api/rides/:slug', async (c) => {
  const loaded = await loadStory(c, c.req.param('slug'))
  if (!loaded) return c.json({ error: 'Not found' }, 404)
  const cacheable = loaded.ride.status === 'published'
  return c.json(loaded.story, 200, { 'cache-control': cacheable ? 'public, max-age=60' : 'private, no-store' })
})

app.get('/api/rides', async (c) => {
  const rides = await c.env.DB.prepare("SELECT * FROM rides WHERE status = 'published' ORDER BY date DESC, created_at DESC").all<RideRow>()
  const list = rides.results.map((r) => ({ ride: toRide(r), track: decodeTrack(r.track) }))
  const [photos, privacy] = await Promise.all([photosForRides(c.env.DB, list.map((l) => l.ride.id)), getPrivacy(c.env.DB)])
  const out: RidesIndex = { rides: [], totalKm: 0, totalPhotos: 0, heat: [] }
  for (const { ride, track } of list) {
    const p = photos.get(ride.id) ?? []
    const story = buildStory({ ride, photos: p, chapters: [], track, privacy })
    out.rides.push(rideCard(ride, p, story.stats.distanceKm))
    out.totalKm += story.stats.distanceKm
    out.totalPhotos += story.stats.photoCount
    if (out.heat.length < 20_000) out.heat.push(...heatPoints(story.route, 200))
  }
  out.totalKm = Math.round(out.totalKm * 10) / 10
  return c.json(out, 200, { 'cache-control': 'public, max-age=60' })
})

// =================================================================================================
// Images (R2 through the Worker)
// =================================================================================================

app.get('/img/:id/:size', async (c) => {
  const size = Number(c.req.param('size'))
  if (!(VARIANT_SIZES as readonly number[]).includes(size)) return c.notFound()
  const meta = await getPhotoForServing(c.env.DB, c.req.param('id'))
  if (!meta) return c.notFound()
  const isPublic = meta.status !== 'draft' && !meta.hidden
  if (!isPublic && !(await isOwner(c))) return c.notFound()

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
  const found = await getRideBySlug(c.env.DB, slug)
  if (!found || found.ride.status === 'draft') return c.notFound()
  if (found.ride.ogKey) {
    const obj = await c.env.PHOTOS.get(found.ride.ogKey)
    if (obj) {
      const headers = new Headers()
      obj.writeHttpMetadata(headers)
      headers.set('cache-control', 'public, max-age=3600')
      return new Response(obj.body, { headers })
    }
  }
  const photos = await photosFor(c.env.DB, found.ride.id)
  const cover = photos.find((p) => p.id === found.ride.coverPhotoId && !p.hidden && p.variants.length) ?? photos.find((p) => !p.hidden && p.variants.length)
  if (cover) return c.redirect(`/img/${cover.id}/1280`, 302)
  return c.redirect('/og-default.jpg', 302)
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
  const { ride, story } = loaded
  const description = storyDescription(story)
  const url = `${base}/r/${ride.slug}`
  const image = story.ride.cover || ride.ogKey ? `${base}/og/${ride.slug}.jpg?v=${ride.updatedAt}` : `${base}/og-default.jpg`
  return injectMeta(
    shell,
    {
      title: `${ride.title} · Rides`,
      description,
      url,
      image,
      imageAlt: `${ride.title}: cover photo, route and stats`,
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
            author: { '@type': 'Person', name: 'Baniamin Shams', url: 'https://baniamin.com' },
            mainEntityOfPage: url,
          },
    },
    headers,
  )
}

app.get('/r/:slug', (c) => ridePage(c, false))
app.get('/embed/:slug', (c) => ridePage(c, true))

app.get('/sitemap.xml', async (c) => {
  const base = publicUrl(c)
  const rides = await listRides(c.env.DB, true)
  const urls = [`<url><loc>${base}/</loc></url>`, ...rides.map((r) => `<url><loc>${base}/r/${r.slug}</loc><lastmod>${new Date(r.updatedAt).toISOString().slice(0, 10)}</lastmod></url>`)]
  return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`, 200, {
    'content-type': 'application/xml; charset=utf-8',
    'cache-control': 'public, max-age=3600',
  })
})

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404))

export default app
