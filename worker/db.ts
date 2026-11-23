import type { Chapter, Photo, PrivacySettings, Ride, RideStatus, TrackPoint, TrackStats } from '../shared/types'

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
  'id, slug, title, subtitle, date, bike, status, cover_photo_id, NULL AS track, track_name, track_stats, start_place, end_place, og_key, created_at, updated_at, published_at'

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

// ---- rides --------------------------------------------------------------------------------------

export async function listRides(db: D1Database, onlyPublished = false) {
  const where = onlyPublished ? "WHERE status = 'published'" : ''
  const { results } = await db.prepare(`SELECT ${RIDE_COLS} FROM rides ${where} ORDER BY date DESC, created_at DESC`).all<RideRow>()
  return results.map(toRide)
}

export async function getRide(db: D1Database, id: string, withTrack = false) {
  const row = await db.prepare(`SELECT ${withTrack ? '*' : RIDE_COLS} FROM rides WHERE id = ?`).bind(id).first<RideRow>()
  return row ? { ride: toRide(row), track: decodeTrack(row.track) } : null
}

export async function getRideBySlug(db: D1Database, slug: string, withTrack = false) {
  const row = await db.prepare(`SELECT ${withTrack ? '*' : RIDE_COLS} FROM rides WHERE slug = ?`).bind(slug).first<RideRow>()
  return row ? { ride: toRide(row), track: decodeTrack(row.track) } : null
}

export async function allSlugs(db: D1Database): Promise<string[]> {
  const { results } = await db.prepare('SELECT slug FROM rides').all<{ slug: string }>()
  return results.map((r) => r.slug)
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

/** Photo + its ride's status, for the image endpoint. */
export async function getPhotoForServing(db: D1Database, id: string) {
  return db
    .prepare('SELECT p.ride_id, p.hidden, p.variants, p.content_type, r.status FROM photos p JOIN rides r ON r.id = p.ride_id WHERE p.id = ?')
    .bind(id)
    .first<{ ride_id: string; hidden: number; variants: string; content_type: string; status: RideStatus }>()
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

export async function getPrivacy(db: D1Database): Promise<PrivacySettings> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'privacy'").first<{ value: string }>()
  return { ...DEFAULT_PRIVACY, ...json<Partial<PrivacySettings>>(row?.value ?? null, {}) }
}

export async function setPrivacy(db: D1Database, p: PrivacySettings) {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('privacy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(p))
    .run()
}
