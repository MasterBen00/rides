import { chaikin, isValidLatLng, lerpLatLng } from './geo'
import type { LatLng, LocationSource, TrackPoint } from './types'

export interface Locatable {
  id: string
  takenAt: number | null
  lat: number | null
  lng: number | null
  locationSource: LocationSource | null
}

export interface Located extends LatLng {
  id: string
  source: LocationSource
}

/**
 * Effective location for each photo: its own EXIF/manual position, otherwise one interpolated by
 * time between the nearest located photos before and after it (or copied from the only
 * neighbour). Photos with no time and no position stay unlocated.
 */
export function resolveLocations(photos: Locatable[]): Map<string, Located> {
  const out = new Map<string, Located>()
  const known = photos
    .filter((p) => p.locationSource !== 'interpolated' && isValidLatLng(p.lat, p.lng))
    .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, t: p.takenAt, source: p.locationSource ?? ('exif' as LocationSource) }))
  for (const k of known) out.set(k.id, { id: k.id, lat: k.lat, lng: k.lng, source: k.source })
  const timed = known.filter((k) => k.t != null).sort((a, b) => a.t! - b.t!)
  if (timed.length === 0) return out

  for (const p of photos) {
    if (out.has(p.id) || p.takenAt == null) continue
    const t = p.takenAt
    let before: (typeof timed)[number] | undefined
    let after: (typeof timed)[number] | undefined
    for (const k of timed) {
      if (k.t! <= t) before = k
      else {
        after = k
        break
      }
    }
    let pos: LatLng
    if (before && after) {
      const span = after.t! - before.t!
      pos = lerpLatLng(before, after, span > 0 ? (t - before.t!) / span : 0)
    } else {
      pos = (before ?? after)!
    }
    out.set(p.id, { id: p.id, lat: pos.lat, lng: pos.lng, source: 'interpolated' })
  }
  return out
}

/**
 * Route made from the photos alone: their locations in time order, joined by straight segments
 * and lightly smoothed (Chaikin). Not snapped to roads — the UI labels it as approximate.
 */
export function photoRoute(photos: Locatable[], located: Map<string, Located>): LatLng[] {
  const pts = photos
    .filter((p) => located.has(p.id) && located.get(p.id)!.source !== 'interpolated')
    .map((p, i) => ({ ...located.get(p.id)!, t: p.takenAt ?? Number.MAX_SAFE_INTEGER, i }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map(({ lat, lng }) => ({ lat, lng }))
  // collapse consecutive duplicates (several photos at one stop)
  const dedup = pts.filter((p, i) => i === 0 || p.lat !== pts[i - 1]!.lat || p.lng !== pts[i - 1]!.lng)
  return dedup.length > 2 ? chaikin(dedup, 2) : dedup
}

/** Converts a stored track to plain positions. */
export const trackRoute = (track: TrackPoint[]): LatLng[] => track.map(({ lat, lng }) => ({ lat, lng }))

/**
 * Where a newly uploaded photo should go in an existing story: before the first photo that was
 * taken later. Chapters stay attached to the photo after them. Returns an index into `items`.
 */
export function insertIndexByTime(items: { kind: 'photo' | 'chapter'; takenAt?: number | null }[], takenAt: number | null): number {
  if (takenAt == null) return items.length
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!
    if (it.kind === 'photo' && it.takenAt != null && it.takenAt > takenAt) {
      // keep a chapter that introduces this later photo in front of it
      let j = i
      while (j > 0 && items[j - 1]!.kind === 'chapter') j--
      return j
    }
  }
  return items.length
}
