import { EARTH_RADIUS_M, haversine, mercatorY } from './geo'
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

const radians = Math.PI / 180

/** Squared distance from the origin to a line segment. */
function segmentDistanceSquared(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay
  const length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0
  return (ax + t * dx) ** 2 + (ay + t * dy) ** 2
}

/**
 * Removes private vertices and crossing edges. Keep the original outside vertices without
 * inserting new ones on the zone boundary, since those would reveal its shape.
 * Segments with fewer than 2 points are dropped.
 */
export function trimRoute<T extends LatLng>(route: T[], zones: PrivacyZone[], salt: string): T[][] {
  if (!zones.length) return route.length > 1 ? [route] : []
  const masks = zones.map((zone) => {
    const radius = effectiveRadius(zone, salt)
    const angularRadius = radius / EARTH_RADIUS_M
    const maxLat = Math.min(Math.PI / 2, Math.abs(zone.lat) * radians + angularRadius)
    // Mercator's scale is bounded by sec(maxLat) throughout the zone. This projected circle
    // encloses the zone, including at high latitudes where the scale varies more sharply.
    const longitudeScale = Math.cos(maxLat)
    const degrees = angularRadius / radians
    return { zone, radius, y: mercatorY(zone.lat), longitudeScale, degrees, projectedRadius: degrees / longitudeScale }
  })
  const segments: T[][] = []
  let cur: T[] = []
  let previousY = 0
  for (const p of route) {
    const y = mercatorY(p.lat)
    const previous = cur[cur.length - 1]
    const hidden = masks.some(({ zone, radius }) => haversine(p, zone) <= radius)
    const crosses = !hidden && previous && masks.some(({ zone, y: centerY, longitudeScale, degrees, projectedRadius }) => {
      const ax = previous.lng - zone.lng, bx = p.lng - zone.lng
      const ay = previousY - centerY, by = y - centerY
      const crossesAt = (a: number, b: number) => {
        if (Math.min(a, b) > projectedRadius || Math.max(a, b) < -projectedRadius) return false
        if (segmentDistanceSquared(a, ay, b, by) <= projectedRadius ** 2) return true
        // The moving marker interpolates in latitude/longitude, while the line is projected.
        return segmentDistanceSquared(a * longitudeScale, previous.lat - zone.lat, b * longitudeScale, p.lat - zone.lat) <= degrees ** 2
      }
      if (crossesAt(ax, bx) || crossesAt(ax + 360, bx + 360) || crossesAt(ax - 360, bx - 360)) return true
      // Check both world copies when an edge wraps across the antimeridian.
      if (Math.abs(p.lng - previous.lng) <= 180) return false
      const offset = p.lng < previous.lng ? 360 : -360
      return crossesAt(ax, bx + offset) || crossesAt(ax - offset, bx)
    })
    if (hidden || crosses) {
      if (cur.length > 1) segments.push(cur)
      cur = []
    }
    if (!hidden) cur.push(p)
    previousY = y
  }
  if (cur.length > 1) segments.push(cur)
  return segments
}
