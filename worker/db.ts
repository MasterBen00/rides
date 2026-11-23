import type { Chapter, Photo, PrivacySettings, Ride, RiderRef, RideStatus, TrackPoint, TrackStats, User, UserRole, UserStatus } from '../shared/types'

export interface RideRow {
  id: string
  slug: string
  title: string
  subtitle: string
  date: string
  bike: string
  status: RideStatus
  cover_photo_id: string | null
  track: string | null
  track_name: string | null
  track_stats: string | null
  start_place: string | null
  end_place: string | null
  og_key: string | null
  created_at: number
  updated_at: number
  published_at: number | null
  user_id: string
}

export interface PhotoRow {
  id: string
  ride_id: string
  position: number
  taken_at: number | null
  time_source: string | null
  lat: number | null
  lng: number | null
  alt: number | null
  location_source: string | null
  camera: string | null
  width: number
  height: number
  caption: string
  hidden: number
  highlight: number
  blur: string | null
  variants: string
  content_type: string
  original_name: string | null
  created_at: number
  bytes: number
}

interface ChapterRow {
  id: string
  ride_id: string
  position: number
  title: string
  body: string
}

const json = <T>(s: string | null, fallback: T): T => {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

/** Columns without the (potentially large) track blob. */
const RIDE_COLS =
  'id, slug, title, subtitle, date, bike, status, cover_photo_id, NULL AS track, track_name, track_stats, start_place, end_place, og_key, created_at, updated_at, published_at, user_id'

export const toRide = (r: RideRow): Ride => ({
  id: r.id,
  slug: r.slug,
  title: r.title,
  subtitle: r.subtitle,
  date: r.date,
  bike: r.bike,
  status: r.status,
  coverPhotoId: r.cover_photo_id,
  trackName: r.track_name,
  trackStats: json<TrackStats | null>(r.track_stats, null),
  startPlace: r.start_place,
  endPlace: r.end_place,
  ogKey: r.og_key,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  publishedAt: r.published_at,
})

export const toPhoto = (r: PhotoRow): Photo => ({
  id: r.id,
  rideId: r.ride_id,
  position: r.position,
  takenAt: r.taken_at,
  timeSource: (r.time_source as Photo['timeSource']) ?? null,
  lat: r.lat,
  lng: r.lng,
  alt: r.alt,
  locationSource: (r.location_source as Photo['locationSource']) ?? null,
  camera: r.camera,
  width: r.width,
  height: r.height,
  caption: r.caption,
  hidden: !!r.hidden,
  highlight: !!r.highlight,
  blur: r.blur,
  variants: json<number[]>(r.variants, []),
  originalName: r.original_name,
  createdAt: r.created_at,
})

const toChapter = (r: ChapterRow): Chapter => ({ id: r.id, rideId: r.ride_id, position: r.position, title: r.title, body: r.body })

/** Stored track: compact [lat, lng, ele, t] tuples. */
export const encodeTrack = (pts: TrackPoint[]) => JSON.stringify(pts.map((p) => [p.lat, p.lng, p.ele ?? null, p.t ?? null]))
export const decodeTrack = (s: string | null): TrackPoint[] | null => {
  const raw = json<[number, number, number | null, number | null][] | null>(s, null)
  return raw ? raw.map(([lat, lng, ele, t]) => ({ lat, lng, ele, t })) : null
}

// ---- users --------------------------------------------------------------------------------------

export interface UserRow {
  id: string
  handle: string
  display_name: string
  bio: string
  default_bike: string
  role: UserRole
  status: UserStatus
  storage_quota_bytes: number | null
  created_at: number
}

export const toUser = (r: UserRow): User => ({
  id: r.id,
  handle: r.handle,
  displayName: r.display_name,
  bio: r.bio,
  defaultBike: r.default_bike,
  role: r.role,
  status: r.status,
  storageQuotaBytes: r.storage_quota_bytes,
  createdAt: r.created_at,
})

export async function getUser(db: D1Database, id: string) {
  const row = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>()
  return row ? toUser(row) : null
}

/** An active user by handle (public profile). */
export async function getActiveUserByHandle(db: D1Database, handle: string) {
  const row = await db.prepare("SELECT * FROM users WHERE handle = ? AND status = 'active'").bind(handle.toLowerCase()).first<UserRow>()
  return row ? toUser(row) : null
}

export async function handleTaken(db: D1Database, handle: string, exceptUserId = '') {
  return !!(await db.prepare('SELECT id FROM users WHERE handle = ? AND id != ?').bind(handle, exceptUserId).first())
}

/** Bytes a user's photos take in R2 (sum of uploaded variants). */
export async function storageUsed(db: D1Database, userId: string): Promise<number> {
  const r = await db
    .prepare('SELECT COALESCE(SUM(p.bytes), 0) AS b FROM photos p JOIN rides r ON r.id = p.ride_id WHERE r.user_id = ?')
    .bind(userId)
    .first<{ b: number }>()
  return r?.b ?? 0
}

// ---- rides --------------------------------------------------------------------------------------

type WithRider = { rider_handle: string; rider_name: string }

/** A user's rides (admin list). */
export async function listUserRides(db: D1Database, userId: string) {
  const { results } = await db
    .prepare(`SELECT ${RIDE_COLS} FROM rides WHERE user_id = ? ORDER BY date DESC, created_at DESC`)
    .bind(userId)
    .all<RideRow>()
  return results.map(toRide)
}

/** Published rides of active users (optionally of one user), newest first, with their tracks. */
export async function publishedRides(db: D1Database, userId?: string) {
  const { results } = await db
    .prepare(
      `SELECT r.*, u.handle AS rider_handle, u.display_name AS rider_name FROM rides r JOIN users u ON u.id = r.user_id
       WHERE r.status = 'published' AND u.status = 'active' ${userId ? 'AND r.user_id = ?' : ''}
       ORDER BY r.date DESC, r.created_at DESC`,
    )
    .bind(...(userId ? [userId] : []))
    .all<RideRow & WithRider>()
  return results.map((r) => ({ ride: toRide(r), track: decodeTrack(r.track), userId: r.user_id, rider: riderOf(r) }))
}

const riderOf = (r: WithRider): RiderRef => ({ handle: r.rider_handle, name: r.rider_name })

/** A ride, only if it belongs to `userId`. Every admin route reaches rides through this. */
export async function getOwnRide(db: D1Database, id: string, userId: string, withTrack = false) {
  const row = await db
    .prepare(`SELECT ${withTrack ? '*' : RIDE_COLS} FROM rides WHERE id = ? AND user_id = ?`)
    .bind(id, userId)
    .first<RideRow>()
  return row ? { ride: toRide(row), track: decodeTrack(row.track) } : null
}

/** A ride by slug with its rider, unless that rider is disabled. */
export async function getRideBySlug(db: D1Database, slug: string, withTrack = false) {
  const cols = withTrack ? 'r.*' : RIDE_COLS.split(', ').map((c) => (c.includes(' AS ') ? c : `r.${c}`)).join(', ')
  const row = await db
    .prepare(
      `SELECT ${cols}, u.handle AS rider_handle, u.display_name AS rider_name
       FROM rides r JOIN users u ON u.id = r.user_id WHERE r.slug = ? AND u.status = 'active'`,
    )
    .bind(slug)
    .first<RideRow & WithRider>()
  return row ? { ride: toRide(row), track: decodeTrack(row.track), userId: row.user_id, rider: riderOf(row) } : null
}

/** Slugs are global (every story lives at /r/<slug>), so this spans all users. */
export async function allSlugs(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare('SELECT slug FROM rides').all<{ slug: string }>()
  return results.map((r) => r.slug)
}

export async function countUserRides(db: D1Database, userId: string): Promise<number> {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM rides WHERE user_id = ?').bind(userId).first<{ n: number }>()
  return r?.n ?? 0
}

export async function photosFor(db: D1Database, rideId: string) {
  const { results } = await db.prepare('SELECT * FROM photos WHERE ride_id = ? ORDER BY position').bind(rideId).all<PhotoRow>()
  return results.map(toPhoto)
}

export async function photosForRides(db: D1Database, rideIds: string[]) {
  if (!rideIds.length) return new Map<string, Photo[]>()
  const { results } = await db
    .prepare(`SELECT * FROM photos WHERE ride_id IN (${rideIds.map(() => '?').join(',')}) ORDER BY position`)
    .bind(...rideIds)
    .all<PhotoRow>()
  const map = new Map<string, Photo[]>()
  for (const r of results) {
    const list = map.get(r.ride_id) ?? []
    list.push(toPhoto(r))
    map.set(r.ride_id, list)
  }
  return map
}

export async function chaptersFor(db: D1Database, rideId: string) {
  const { results } = await db.prepare('SELECT * FROM chapters WHERE ride_id = ? ORDER BY position').bind(rideId).all<ChapterRow>()
  return results.map(toChapter)
}

export async function getPhotoRow(db: D1Database, id: string) {
  return db.prepare('SELECT * FROM photos WHERE id = ?').bind(id).first<PhotoRow>()
}

/** A photo, only if its ride belongs to `userId`. */
export async function getOwnPhotoRow(db: D1Database, id: string, userId: string) {
  return db
    .prepare('SELECT p.* FROM photos p JOIN rides r ON r.id = p.ride_id WHERE p.id = ? AND r.user_id = ?')
    .bind(id, userId)
    .first<PhotoRow>()
}

/** A chapter's ride id, only if that ride belongs to `userId`. */
export async function getOwnChapterRideId(db: D1Database, id: string, userId: string): Promise<string | null> {
  const r = await db
    .prepare('SELECT c.ride_id FROM chapters c JOIN rides r ON r.id = c.ride_id WHERE c.id = ? AND r.user_id = ?')
    .bind(id, userId)
    .first<{ ride_id: string }>()
  return r?.ride_id ?? null
}

export async function countRidePhotos(db: D1Database, rideId: string): Promise<number> {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM photos WHERE ride_id = ?').bind(rideId).first<{ n: number }>()
  return r?.n ?? 0
}

/** Photo + its ride's status and owner, for the image endpoint. */
export async function getPhotoForServing(db: D1Database, id: string) {
  return db
    .prepare(
      `SELECT p.ride_id, p.hidden, p.variants, p.content_type, r.status, r.user_id, u.status AS user_status
       FROM photos p JOIN rides r ON r.id = p.ride_id JOIN users u ON u.id = r.user_id WHERE p.id = ?`,
    )
    .bind(id)
    .first<{ ride_id: string; hidden: number; variants: string; content_type: string; status: RideStatus; user_id: string; user_status: UserStatus }>()
}

export async function touchRide(db: D1Database, id: string, now = Date.now()) {
  await db.prepare('UPDATE rides SET updated_at = ? WHERE id = ?').bind(now, id).run()
}

/** Highest position among a ride's photos and chapters. */
export async function maxPosition(db: D1Database, rideId: string): Promise<number> {
  const r = await db
    .prepare('SELECT MAX(p) AS m FROM (SELECT MAX(position) AS p FROM photos WHERE ride_id = ?1 UNION ALL SELECT MAX(position) FROM chapters WHERE ride_id = ?1)')
    .bind(rideId)
    .first<{ m: number | null }>()
  return r?.m ?? 0
}

// ---- settings -----------------------------------------------------------------------------------

export const DEFAULT_PRIVACY: PrivacySettings = { enabled: true, zones: [], prompted: false }

/** Privacy zones are per user: settings key 'privacy:<userId>'. */
export const privacyKey = (userId: string) => `privacy:${userId}`
const parsePrivacy = (value: string | null): PrivacySettings => ({ ...DEFAULT_PRIVACY, ...json<Partial<PrivacySettings>>(value, {}) })

export async function getPrivacy(db: D1Database, userId: string): Promise<PrivacySettings> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(privacyKey(userId)).first<{ value: string }>()
  return parsePrivacy(row?.value ?? null)
}

/** Privacy settings for several users at once (index and profile pages). */
export async function getPrivacyMany(db: D1Database, userIds: string[]): Promise<Map<string, PrivacySettings>> {
  const ids = [...new Set(userIds)]
  const out = new Map<string, PrivacySettings>(ids.map((id) => [id, parsePrivacy(null)]))
  if (!ids.length) return out
  const { results } = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN (${ids.map(() => '?').join(',')})`)
    .bind(...ids.map(privacyKey))
    .all<{ key: string; value: string }>()
  for (const r of results) out.set(r.key.slice('privacy:'.length), parsePrivacy(r.value))
  return out
}

export async function setPrivacy(db: D1Database, userId: string, p: PrivacySettings) {
  await db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(privacyKey(userId), JSON.stringify(p))
    .run()
}
