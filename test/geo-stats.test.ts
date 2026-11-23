import { describe, expect, it } from 'vitest'
import { chaikin, cumulative, haversine, locateAlong, pathLength, simplify, simplifyTo } from '../shared/geo'
import { elevation, photoStats, trackStats } from '../shared/stats'
import type { TrackPoint } from '../shared/types'

const DHAKA = { lat: 23.7104, lng: 90.4074 }
const MAWA = { lat: 23.4447, lng: 90.2582 }

describe('haversine / path length', () => {
  it('Dhaka → Mawa is ~33 km as the crow flies', () => {
    const km = haversine(DHAKA, MAWA) / 1000
    expect(km).toBeGreaterThan(32)
    expect(km).toBeLessThan(34)
  })
  it('one degree of latitude ≈ 111.2 km', () => {
    expect(haversine({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }) / 1000).toBeCloseTo(111.19, 1)
  })
  it('cumulative ends at the path length', () => {
    const pts = [DHAKA, { lat: 23.6, lng: 90.35 }, MAWA]
    const cum = cumulative(pts)
    expect(cum[0]).toBe(0)
    expect(cum[2]).toBeCloseTo(pathLength(pts), 6)
  })
})

describe('locateAlong', () => {
  it('projects a point onto the route', () => {
    const route = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }]
    const cum = cumulative(route)
    const r = locateAlong(route, cum, { lat: 0.001, lng: 0.5 })
    expect(r.alongM / cum[1]!).toBeCloseTo(0.5, 3)
    expect(r.offM).toBeGreaterThan(100)
    expect(r.offM).toBeLessThan(120)
  })
})

describe('simplify / smoothing', () => {
  it('drops collinear points and keeps ends', () => {
    const pts = Array.from({ length: 50 }, (_, i) => ({ lat: 23 + i * 0.001, lng: 90 }))
    const s = simplify(pts, 1)
    expect(s).toHaveLength(2)
    expect(s[0]).toEqual(pts[0])
    expect(s[1]).toEqual(pts[49])
  })
  it('simplifyTo respects the max', () => {
    const pts = Array.from({ length: 2000 }, (_, i) => ({ lat: 23 + Math.sin(i / 10) * 0.01, lng: 90 + i * 0.0005 }))
    expect(simplifyTo(pts, 300).length).toBeLessThanOrEqual(300)
  })
  it('chaikin keeps endpoints and adds corner points', () => {
    const pts = [{ lat: 0, lng: 0 }, { lat: 1, lng: 0 }, { lat: 1, lng: 1 }]
    const c = chaikin(pts, 1)
    expect(c[0]).toEqual(pts[0])
    expect(c[c.length - 1]).toEqual(pts[2])
    expect(c.length).toBe(6)
  })
})

describe('trackStats', () => {
  const t0 = Date.UTC(2026, 10, 21, 1, 0, 0)
  // 1 km steps north, 2 min apart (30 km/h); then a 10 min stop; then 1 km more
  const step = 1 / 111.19
  const pts: TrackPoint[] = [
    { lat: 23, lng: 90, ele: 10, t: t0 },
    { lat: 23 + step, lng: 90, ele: 12, t: t0 + 120_000 },
    { lat: 23 + 2 * step, lng: 90, ele: 20, t: t0 + 240_000 },
    { lat: 23 + 3 * step, lng: 90, ele: 15, t: t0 + 360_000 },
    { lat: 23 + 3 * step, lng: 90, ele: 15, t: t0 + 960_000 },
    { lat: 23 + 4 * step, lng: 90, ele: 30, t: t0 + 1_080_000 },
  ]
  it('computes distance, duration, moving time, stops', () => {
    const s = trackStats(pts)
    expect(s.distanceKm).toBeCloseTo(4, 1)
    expect(s.durationMs).toBe(1_080_000)
    expect(s.movingMs).toBe(480_000)
    expect(s.stopCount).toBe(1)
    expect(s.distanceSource).toBe('track')
  })
  it('elevation gain ignores small noise', () => {
    const s = trackStats(pts)
    expect(s.maxEleM).toBe(30)
    // 10 → 20 (+10, the 12 is absorbed), drop to 15, 15 → 30 (+15)
    expect(s.elevationGainM).toBe(25)
    expect(elevation([10, 11, 10, 12, 11]).gain).toBe(0)
    expect(elevation([null, undefined]).maxEle).toBeNull()
  })
  it('no timestamps → no duration / moving time', () => {
    const s = trackStats(pts.map((p) => ({ lat: p.lat, lng: p.lng, ele: p.ele })))
    expect(s.durationMs).toBeNull()
    expect(s.movingMs).toBeNull()
    expect(s.distanceKm).toBeGreaterThan(3.9)
  })
})

describe('photoStats', () => {
  it('point-to-point distance in time order, duration from all photo times', () => {
    const s = photoStats(
      [
        { ...MAWA, takenAt: 3_000_000 },
        { ...DHAKA, takenAt: 1_000_000 },
      ],
      [1_000_000, 2_000_000, 4_000_000, null],
    )
    expect(s.distanceKm).toBeCloseTo(haversine(DHAKA, MAWA) / 1000, 1)
    expect(s.durationMs).toBe(3_000_000)
    expect(s.distanceSource).toBe('photos')
  })
})
