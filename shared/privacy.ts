import { haversine } from './geo'
import type { LatLng, PrivacyZone } from './types'

/**
 * Effective radius for one zone on one ride: the configured radius grown by a stable 0–25 %
 * that depends on the ride. If the route were always cut exactly at the circle, overlaying a few
 * rides would draw the circle and give away its centre (your home). A per-ride jitter blurs that.
 */
export function effectiveRadius(zone: PrivacyZone, salt: string): number {
  return zone.radiusM * (1 + 0.25 * hash01(`${zone.id}:${salt}`))
}

/** Deterministic 0..1 from a string (FNV-1a). */
export function hash01(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) / 0xffffffff
}

export function insideAnyZone(p: LatLng, zones: PrivacyZone[], salt: string): boolean {
  return zones.some((z) => haversine(p, z) <= effectiveRadius(z, salt))
}

/**
 * Removes every route point inside a privacy zone. The route is split where it enters a zone, so
 * the public map shows separate segments instead of a straight line across the hidden area.
 * Segments with fewer than 2 points are dropped.
 */
export function trimRoute<T extends LatLng>(route: T[], zones: PrivacyZone[], salt: string): T[][] {
  if (!zones.length) return route.length > 1 ? [route] : []
  const segments: T[][] = []
  let cur: T[] = []
  for (const p of route) {
    if (insideAnyZone(p, zones, salt)) {
      if (cur.length) segments.push(cur)
      cur = []
    } else cur.push(p)
  }
  if (cur.length) segments.push(cur)
  return segments.filter((s) => s.length > 1)
}
