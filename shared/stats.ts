import { haversine } from './geo'
import type { LatLng, TrackPoint, TrackStats } from './types'

/** Below this speed a segment counts as stopped (km/h). */
export const MOVING_SPEED_KMH = 4
/** A stop of at least this long counts towards "stops". */
export const STOP_MIN_MS = 3 * 60_000
/** Elevation changes smaller than this are treated as GPS noise (m). */
export const ELE_NOISE_M = 4

/**
 * Stats for a recorded track: distance from haversine segments, duration first→last timestamp,
 * moving time (segments faster than MOVING_SPEED_KMH), stops, max altitude and elevation gain
 * (with hysteresis so GPS jitter doesn't inflate it).
 */
export function trackStats(points: TrackPoint[]): TrackStats {
  let dist = 0
  let moving = 0
  let stops = 0
  let stoppedFor = 0
  let hasTime = true
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!
    const d = haversine(a, b)
    dist += d
    if (a.t == null || b.t == null) {
      hasTime = false
      continue
    }
    const dt = b.t - a.t
    if (dt <= 0) continue
    const kmh = d / 1000 / (dt / 3_600_000)
    if (kmh >= MOVING_SPEED_KMH) {
      moving += dt
      if (stoppedFor >= STOP_MIN_MS) stops++
      stoppedFor = 0
    } else {
      stoppedFor += dt
    }
  }
  const times = points.map((p) => p.t).filter((t): t is number => t != null)
  hasTime = hasTime && times.length === points.length && points.length > 1
  const { maxEle, gain } = elevation(points.map((p) => p.ele))
  return {
    distanceKm: round(dist / 1000, 2),
    distanceSource: points.length > 1 ? 'track' : 'none',
    durationMs: hasTime ? times[times.length - 1]! - times[0]! : null,
    movingMs: hasTime ? moving : null,
    stopCount: hasTime ? stops : null,
    maxEleM: maxEle,
    elevationGainM: gain,
  }
}

/** Max elevation and cumulative climb, ignoring wiggles smaller than ELE_NOISE_M. */
export function elevation(eles: (number | null | undefined)[]): { maxEle: number | null; gain: number | null } {
  const vals = eles.filter((e): e is number => typeof e === 'number' && Number.isFinite(e))
  if (vals.length === 0) return { maxEle: null, gain: null }
  let gain = 0
  let ref = vals[0]!
  for (const e of vals) {
    if (e - ref >= ELE_NOISE_M) {
      gain += e - ref
      ref = e
    } else if (ref - e >= ELE_NOISE_M) {
      ref = e
    }
  }
  return { maxEle: Math.round(Math.max(...vals)), gain: Math.round(gain) }
}

/** Stats when there is no track: point-to-point distance between the photos in time order. */
export function photoStats(photos: (LatLng & { takenAt: number | null; alt?: number | null })[], allTimes: (number | null)[]): TrackStats {
  const sorted = [...photos].sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0))
  let dist = 0
  for (let i = 1; i < sorted.length; i++) dist += haversine(sorted[i - 1]!, sorted[i]!)
  const times = allTimes.filter((t): t is number => t != null).sort((a, b) => a - b)
  const { maxEle, gain } = elevation(sorted.map((p) => p.alt))
  return {
    distanceKm: round(dist / 1000, 2),
    distanceSource: sorted.length > 1 ? 'photos' : 'none',
    durationMs: times.length > 1 ? times[times.length - 1]! - times[0]! : null,
    movingMs: null,
    stopCount: null,
    maxEleM: maxEle,
    elevationGainM: gain,
  }
}

export const round = (n: number, dp = 0) => {
  const f = 10 ** dp
  return Math.round(n * f) / f
}
