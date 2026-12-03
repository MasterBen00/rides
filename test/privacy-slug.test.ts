import { describe, expect, it } from 'vitest'
import { haversine } from '../shared/geo'
import { effectiveRadius, insideAnyZone, trimRoute } from '../shared/privacy'
import { isValidSlug, slugify, uniqueSlug } from '../shared/slug'
import type { PrivacyZone } from '../shared/types'

const home: PrivacyZone = { id: 'home', label: 'Home', lat: 23.7104, lng: 90.4074, radiusM: 500 }
// 30 points heading south-west from home, ~115 m apart
const route = Array.from({ length: 30 }, (_, i) => ({ lat: 23.7104 - i * 0.001, lng: 90.4074 - i * 0.0003 }))

describe('privacy zones', () => {
  it('effective radius is stable per ride and within +0..25 %', () => {
    const a = effectiveRadius(home, 'ride-1')
    expect(effectiveRadius(home, 'ride-1')).toBe(a)
    expect(a).toBeGreaterThanOrEqual(500)
    expect(a).toBeLessThanOrEqual(625)
    const radii = new Set(['r1', 'r2', 'r3', 'r4'].map((s) => effectiveRadius(home, s)))
    expect(radii.size).toBeGreaterThan(1)
  })
  it('trims points inside the zone', () => {
    const segs = trimRoute(route, [home], 'ride-1')
    expect(segs).toHaveLength(1)
    const r = effectiveRadius(home, 'ride-1')
    for (const p of segs[0]!) expect(haversine(p, home)).toBeGreaterThan(r)
    expect(segs[0]!.length).toBeLessThan(route.length)
    expect(segs[0]![segs[0]!.length - 1]).toEqual(route[29])
  })
  it('splits the route when it passes through a zone', () => {
    const mid: PrivacyZone = { ...home, id: 'work', lat: route[15]!.lat, lng: route[15]!.lng, radiusM: 200 }
    const segs = trimRoute(route, [mid], 'x')
    expect(segs).toHaveLength(2)
    expect(segs.flat().every((p) => !insideAnyZone(p, [mid], 'x'))).toBe(true)
  })
  it('omits a crossing edge whose endpoints are both outside the zone', () => {
    const sparse = [-0.02, -0.01, 0.01, 0.02].map((d) => ({ lat: home.lat, lng: home.lng + d }))
    expect(sparse.every((p) => !insideAnyZone(p, [home], 'x'))).toBe(true)
    expect(trimRoute(sparse, [home], 'x')).toEqual([sparse.slice(0, 2), sparse.slice(2)])
  })
  it('keeps a nearby edge that misses the privacy zone', () => {
    const nearby = [-0.01, 0.01].map((d) => ({ lat: home.lat + 0.01, lng: home.lng + d }))
    expect(trimRoute(nearby, [home], 'x')).toEqual([nearby])
  })
  it('no zones → route unchanged', () => {
    expect(trimRoute(route, [], 'x')).toEqual([route])
  })
})

describe('slugs', () => {
  it('slugify', () => {
    expect(slugify('Dhaka → Mawa!', '2026-11-21')).toBe('dhaka-mawa-2026-11-21')
    expect(slugify('Café Run & Chill')).toBe('cafe-run-and-chill')
    expect(slugify('ঢাকা', '2026-01-02')).toBe('ride-2026-01-02')
    expect(slugify('x'.repeat(100)).length).toBeLessThanOrEqual(60)
    expect(isValidSlug(slugify('  --Weird--  title-- ', '2026-11-21'))).toBe(true)
  })
  it('uniqueSlug', () => {
    expect(uniqueSlug('a', [])).toBe('a')
    expect(uniqueSlug('a', ['a', 'a-2'])).toBe('a-3')
  })
  it('isValidSlug', () => {
    expect(isValidSlug('dhaka-mawa')).toBe(true)
    expect(isValidSlug('-bad')).toBe(false)
    expect(isValidSlug('Bad')).toBe(false)
  })
})
