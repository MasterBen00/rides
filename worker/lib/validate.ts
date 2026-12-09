import { isValidLatLng } from '../../shared/geo'
import { handleError } from '../../shared/handle'
import { isValidSlug } from '../../shared/slug'
import type { PrivacySettings, PrivacyZone, RideStatus, TrackPoint, TrackStats } from '../../shared/types'

type Result<T> = { value: T } | { error: string }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : undefined)
const finite = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** "YYYY-MM-DD" that is a real day (Date.parse alone accepts e.g. 2026-02-31 and rolls it over). */
export function isCalendarDate(d: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d)
  if (!m) return false
  const [y, mo, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, day))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === day
}

export interface RidePatch {
  title?: string
  subtitle?: string
  date?: string
  bike?: string
  status?: RideStatus
  slug?: string
  coverPhotoId?: string | null
  startPlace?: string | null
  endPlace?: string | null
}

export function validateRidePatch(body: unknown, creating = false, defaultBike = 'Yamaha R15 v3'): Result<RidePatch> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const out: RidePatch = {}
  if ('title' in body || creating) {
    const t = text(body.title, 120)
    if (!t) return { error: 'Title is required' }
    out.title = t
  }
  if ('subtitle' in body) out.subtitle = text(body.subtitle, 240) ?? ''
  if ('date' in body || creating) {
    const d = typeof body.date === 'string' ? body.date.trim() : undefined
    if (!d || !isCalendarDate(d)) return { error: 'Date must be YYYY-MM-DD' }
    out.date = d
  }
  if ('bike' in body) out.bike = text(body.bike, 60) || defaultBike
  if ('status' in body) {
    if (body.status !== 'draft' && body.status !== 'published' && body.status !== 'unlisted') return { error: 'Invalid status' }
    out.status = body.status
  }
  if ('slug' in body && body.slug !== undefined && body.slug !== '') {
    const s = text(body.slug, 80)?.toLowerCase()
    if (!s || !isValidSlug(s)) return { error: 'Slug may only contain a-z, 0-9 and dashes' }
    out.slug = s
  }
  if ('coverPhotoId' in body) out.coverPhotoId = typeof body.coverPhotoId === 'string' ? body.coverPhotoId.slice(0, 40) : null
  if ('startPlace' in body) out.startPlace = text(body.startPlace, 120) || null
  if ('endPlace' in body) out.endPlace = text(body.endPlace, 120) || null
  return { value: out }
}

export interface PhotoCreate {
  takenAt: number | null
  timeSource: string | null
  lat: number | null
  lng: number | null
  alt: number | null
  camera: string | null
  width: number
  height: number
  blur: string | null
  originalName: string | null
  contentType: 'image/webp' | 'image/jpeg'
}

export function validatePhotoCreate(body: unknown): Result<PhotoCreate> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const width = finite(body.width)
  const height = finite(body.height)
  if (!width || !height || width < 1 || height < 1 || width > 20000 || height > 20000) return { error: 'Invalid dimensions' }
  let lat = finite(body.lat)
  let lng = finite(body.lng)
  if (!isValidLatLng(lat, lng)) lat = lng = null
  const blur = typeof body.blur === 'string' && /^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(body.blur) && body.blur.length <= 6000 ? body.blur : null
  const ts = body.timeSource
  return {
    value: {
      takenAt: finite(body.takenAt),
      timeSource: ts === 'exif' || ts === 'gps' || ts === 'file' ? ts : null,
      lat,
      lng,
      alt: lat == null ? null : finite(body.alt),
      camera: text(body.camera, 80) || null,
      width: Math.round(width),
      height: Math.round(height),
      blur,
      originalName: text(body.originalName, 200) || null,
      contentType: body.contentType === 'image/jpeg' ? 'image/jpeg' : 'image/webp',
    },
  }
}

export interface PhotoPatch {
  caption?: string
  hidden?: boolean
  highlight?: boolean
  /** null clears a manual position. */
  location?: { lat: number; lng: number } | null
}

export function validatePhotoPatch(body: unknown): Result<PhotoPatch> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const out: PhotoPatch = {}
  if ('caption' in body) out.caption = typeof body.caption === 'string' ? body.caption.slice(0, 2000) : ''
  if ('hidden' in body) out.hidden = !!body.hidden
  if ('highlight' in body) out.highlight = !!body.highlight
  if ('location' in body) {
    if (body.location === null) out.location = null
    else if (isObj(body.location) && isValidLatLng(body.location.lat, body.location.lng))
      out.location = { lat: body.location.lat as number, lng: body.location.lng as number }
    else return { error: 'Invalid location' }
  }
  return { value: out }
}

export function validateChapter(body: unknown): Result<{ title?: string; body?: string }> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const out: { title?: string; body?: string } = {}
  if ('title' in body) {
    const t = text(body.title, 160)
    if (!t) return { error: 'Chapter title is required' }
    out.title = t
  }
  if ('body' in body) out.body = typeof body.body === 'string' ? body.body.slice(0, 4000) : ''
  return { value: out }
}

export function validateOrder(body: unknown): Result<{ kind: 'photo' | 'chapter'; id: string }[]> {
  if (!isObj(body) || !Array.isArray(body.items) || body.items.length > 2000) return { error: 'Expected { items: [...] }' }
  const items: { kind: 'photo' | 'chapter'; id: string }[] = []
  for (const it of body.items) {
    if (!isObj(it) || (it.kind !== 'photo' && it.kind !== 'chapter') || typeof it.id !== 'string') return { error: 'Invalid item' }
    items.push({ kind: it.kind, id: it.id })
  }
  return { value: items }
}

const MAX_TRACK_POINTS = 5000

export function validateTrack(body: unknown): Result<{ name: string; points: TrackPoint[]; stats: TrackStats }> {
  if (!isObj(body) || !Array.isArray(body.points) || !isObj(body.stats)) return { error: 'Expected { name, points, stats }' }
  if (body.points.length < 2 || body.points.length > MAX_TRACK_POINTS) return { error: `Track must have 2–${MAX_TRACK_POINTS} points (simplify it first)` }
  const points: TrackPoint[] = []
  for (const p of body.points) {
    if (!isObj(p) || !isValidLatLng(p.lat, p.lng)) return { error: 'Invalid track point' }
    points.push({ lat: p.lat as number, lng: p.lng as number, ele: finite(p.ele), t: finite(p.t) })
  }
  const s = body.stats
  const distanceKm = finite(s.distanceKm)
  if (distanceKm == null || distanceKm < 0 || distanceKm > 20000) return { error: 'Invalid stats' }
  const stats: TrackStats = {
    distanceKm,
    distanceSource: 'track',
    durationMs: finite(s.durationMs),
    movingMs: finite(s.movingMs),
    maxEleM: finite(s.maxEleM),
    elevationGainM: finite(s.elevationGainM),
    stopCount: finite(s.stopCount),
  }
  return { value: { name: text(body.name, 200) || 'track', points, stats } }
}

export function validatePrivacy(body: unknown): Result<PrivacySettings> {
  if (!isObj(body) || !Array.isArray(body.zones) || body.zones.length > 10) return { error: 'Expected { enabled, zones: [...] }' }
  const zones: PrivacyZone[] = []
  for (const z of body.zones) {
    if (!isObj(z) || !isValidLatLng(z.lat, z.lng)) return { error: 'Each zone needs a valid lat/lng' }
    const r = finite(z.radiusM)
    if (r == null || r < 100 || r > 5000) return { error: 'Radius must be 100–5000 m' }
    zones.push({
      id: typeof z.id === 'string' && /^[\w-]{1,40}$/.test(z.id) ? z.id : crypto.randomUUID().slice(0, 8),
      label: text(z.label, 40) || 'Private place',
      lat: z.lat as number,
      lng: z.lng as number,
      radiusM: Math.round(r),
    })
  }
  return { value: { enabled: body.enabled !== false, zones, prompted: true } }
}

const handleOf = (v: unknown): Result<string> => {
  const h = typeof v === 'string' ? v.trim().toLowerCase() : ''
  const err = handleError(h)
  return err ? { error: err } : { value: h }
}

export interface ProfilePatch {
  handle?: string
  displayName?: string
  bio?: string
  defaultBike?: string
}

export function validateProfile(body: unknown): Result<ProfilePatch> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const out: ProfilePatch = {}
  if ('handle' in body) {
    const h = handleOf(body.handle)
    if ('error' in h) return h
    out.handle = h.value
  }
  if ('displayName' in body) {
    const n = text(body.displayName, 60)
    if (!n) return { error: 'Display name is required' }
    out.displayName = n
  }
  if ('bio' in body) out.bio = text(body.bio, 280) ?? ''
  if ('defaultBike' in body) out.defaultBike = text(body.defaultBike, 60) || 'Motorbike'
  return { value: out }
}

export function validateNewRider(body: unknown): Result<{ handle: string; displayName: string }> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const h = handleOf(body.handle)
  if ('error' in h) return h
  const displayName = text(body.displayName, 60)
  if (!displayName) return { error: 'Display name is required' }
  return { value: { handle: h.value, displayName } }
}

export const MAX_QUOTA_BYTES = 50 * 1024 ** 3

export function validateUserPatch(body: unknown): Result<{ status?: 'active' | 'disabled'; storageQuotaBytes?: number | null }> {
  if (!isObj(body)) return { error: 'Expected a JSON object' }
  const out: { status?: 'active' | 'disabled'; storageQuotaBytes?: number | null } = {}
  if ('status' in body) {
    if (body.status !== 'active' && body.status !== 'disabled') return { error: 'Invalid status' }
    out.status = body.status
  }
  if ('storageQuotaBytes' in body) {
    if (body.storageQuotaBytes === null) out.storageQuotaBytes = null
    else {
      const q = finite(body.storageQuotaBytes)
      if (q == null || q < 0 || q > MAX_QUOTA_BYTES) return { error: 'Quota must be between 0 and 50 GB' }
      out.storageQuotaBytes = Math.round(q)
    }
  }
  return { value: out }
}
