import type { LatLng } from './types'

export const EARTH_RADIUS_M = 6_371_008.8
const rad = (d: number) => (d * Math.PI) / 180

/** Web Mercator northing in degrees, clamped to the map's world extent. */
export function mercatorY(lat: number): number {
  const clamped = Math.max(-85.0511287798, Math.min(85.0511287798, lat))
  return Math.log(Math.tan(Math.PI / 4 + rad(clamped) / 2)) / rad(1)
}

/** Great-circle distance in metres. */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)))
}

/** Total length of a polyline in metres. */
export function pathLength(points: LatLng[]): number {
  let m = 0
  for (let i = 1; i < points.length; i++) m += haversine(points[i - 1]!, points[i]!)
  return m
}

/** Cumulative distance (metres) at every vertex. */
export function cumulative(points: LatLng[]): number[] {
  const out = new Array<number>(points.length)
  let m = 0
  for (let i = 0; i < points.length; i++) {
    if (i > 0) m += haversine(points[i - 1]!, points[i]!)
    out[i] = m
  }
  return out
}

export const isValidLatLng = (lat: unknown, lng: unknown): boolean =>
  typeof lat === 'number' &&
  typeof lng === 'number' &&
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  Math.abs(lat) <= 90 &&
  Math.abs(lng) <= 180 &&
  !(lat === 0 && lng === 0) // "null island" = a phone that had no fix

/** Linear interpolation between two positions (fine for the short gaps between photos). */
export function lerpLatLng(a: LatLng, b: LatLng, f: number): LatLng {
  return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }
}

/** Perpendicular distance (m) of p from segment ab, using a local equirectangular projection. */
function segDistance(p: LatLng, a: LatLng, b: LatLng): { dist: number; t: number } {
  const k = Math.cos(rad((a.lat + b.lat) / 2))
  const ax = a.lng * k, ay = a.lat
  const bx = b.lng * k, by = b.lat
  const px = p.lng * k, py = p.lat
  const dx = bx - ax, dy = by - ay
  const len2 = dx * dx + dy * dy
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  const proj = { lat: ay + t * dy, lng: (ax + t * dx) / k }
  return { dist: haversine(p, proj), t }
}

/**
 * Where along a route a point lies: the distance (m) from the start to the closest point on the route.
 * `cum` is `cumulative(route)`.
 */
export function locateAlong(route: LatLng[], cum: number[], p: LatLng): { alongM: number; offM: number } {
  if (route.length === 0) return { alongM: 0, offM: Infinity }
  if (route.length === 1) return { alongM: 0, offM: haversine(route[0]!, p) }
  let best = { alongM: 0, offM: Infinity }
  for (let i = 1; i < route.length; i++) {
    const { dist, t } = segDistance(p, route[i - 1]!, route[i]!)
    if (dist < best.offM) best = { offM: dist, alongM: cum[i - 1]! + t * (cum[i]! - cum[i - 1]!) }
  }
  return best
}

/** Ramer–Douglas–Peucker simplification with a tolerance in metres. Keeps the first and last points. */
export function simplify<T extends LatLng>(points: T[], toleranceM: number): T[] {
  if (points.length <= 2) return points.slice()
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [s, e] = stack.pop()!
    let maxD = 0
    let idx = -1
    for (let i = s + 1; i < e; i++) {
      const d = segDistance(points[i]!, points[s]!, points[e]!).dist
      if (d > maxD) {
        maxD = d
        idx = i
      }
    }
    if (idx !== -1 && maxD > toleranceM) {
      keep[idx] = 1
      stack.push([s, idx], [idx, e])
    }
  }
  return points.filter((_, i) => keep[i])
}

/** Simplifies until at most `max` points remain, doubling the tolerance as needed. */
export function simplifyTo<T extends LatLng>(points: T[], max: number, startToleranceM = 2): T[] {
  let tol = startToleranceM
  let out = simplify(points, tol)
  while (out.length > max && tol < 100_000) {
    tol *= 2
    out = simplify(points, tol)
  }
  return out
}

/**
 * Chaikin corner cutting: rounds the corners of a polyline made of straight photo-to-photo
 * segments. The first and last points are kept so the line still starts/ends at the photos.
 */
export function chaikin(points: LatLng[], iterations = 2): LatLng[] {
  let pts = points
  for (let n = 0; n < iterations && pts.length > 2; n++) {
    const out: LatLng[] = [pts[0]!]
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!, b = pts[i + 1]!
      out.push(lerpLatLng(a, b, 0.25), lerpLatLng(a, b, 0.75))
    }
    out.push(pts[pts.length - 1]!)
    pts = out
  }
  return pts
}
