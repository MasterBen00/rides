import { describe, expect, it } from 'vitest'
import { renderMarkdownLite } from '../shared/markdown'
import { insertIndexByTime, photoRoute, resolveLocations, type Locatable } from '../shared/route'
import { buildStory, heatPoints } from '../shared/story'
import type { Chapter, Photo, Ride } from '../shared/types'

const T = (min: number) => Date.UTC(2026, 10, 21, 1, min)

describe('resolveLocations', () => {
  const photos: Locatable[] = [
    { id: 'a', takenAt: T(0), lat: 23.7, lng: 90.4, locationSource: 'exif' },
    { id: 'b', takenAt: T(10), lat: null, lng: null, locationSource: null },
    { id: 'c', takenAt: T(20), lat: 23.6, lng: 90.3, locationSource: 'exif' },
    { id: 'd', takenAt: T(30), lat: null, lng: null, locationSource: null },
    { id: 'e', takenAt: null, lat: null, lng: null, locationSource: null },
    { id: 'm', takenAt: null, lat: 23.65, lng: 90.2, locationSource: 'manual' },
  ]
  const loc = resolveLocations(photos)
  it('interpolates by time between neighbours', () => {
    expect(loc.get('b')).toMatchObject({ source: 'interpolated' })
    expect(loc.get('b')!.lat).toBeCloseTo(23.65, 6)
    expect(loc.get('b')!.lng).toBeCloseTo(90.35, 6)
  })
  it('copies the only neighbour at the ends', () => {
    expect(loc.get('d')).toMatchObject({ lat: 23.6, lng: 90.3, source: 'interpolated' })
  })
  it('keeps manual positions and leaves time-less unlocated photos alone', () => {
    expect(loc.get('m')).toMatchObject({ source: 'manual', lat: 23.65 })
    expect(loc.has('e')).toBe(false)
  })
  it('photo route follows time order and keeps endpoints', () => {
    const route = photoRoute(photos, loc)
    expect(route[0]).toEqual({ lat: 23.7, lng: 90.4 })
    // manual photo has no time → sorted last
    expect(route[route.length - 1]).toEqual({ lat: 23.65, lng: 90.2 })
  })
})

describe('insertIndexByTime', () => {
  const items = [
    { kind: 'photo' as const, takenAt: T(0) },
    { kind: 'chapter' as const },
    { kind: 'photo' as const, takenAt: T(20) },
  ]
  it('inserts before the chapter that introduces a later photo', () => {
    expect(insertIndexByTime(items, T(10))).toBe(1)
  })
  it('appends at the end / without a time', () => {
    expect(insertIndexByTime(items, T(30))).toBe(3)
    expect(insertIndexByTime(items, null)).toBe(3)
  })
})

const ride: Ride = {
  id: 'ride1',
  slug: 'dhaka-mawa',
  title: 'Dhaka → Mawa',
  subtitle: '',
  date: '2026-11-21',
  bike: 'Yamaha R15 v3',
  status: 'published',
  coverPhotoId: null,
  trackName: null,
  trackStats: null,
  startPlace: null,
  endPlace: null,
  ogKey: null,
  createdAt: 0,
  updatedAt: 0,
  publishedAt: 0,
}
const photo = (id: string, i: number, lat: number | null, lng: number | null, extra: Partial<Photo> = {}): Photo => ({
  id,
  rideId: 'ride1',
  position: i,
  takenAt: T(i * 10),
  timeSource: 'exif',
  lat,
  lng,
  alt: 10 + i,
  locationSource: lat == null ? null : 'exif',
  camera: null,
  width: 100,
  height: 75,
  caption: '',
  hidden: false,
  highlight: false,
  blur: null,
  variants: [480, 1280, 2560],
  originalName: null,
  createdAt: 0,
  ...extra,
})

describe('buildStory', () => {
  const photos = [
    photo('p0', 0, 23.7104, 90.4074),
    photo('p1', 1, 23.68, 90.39),
    photo('p2', 2, null, null),
    photo('p3', 3, 23.6, 90.33),
    photo('p4', 4, 23.5, 90.29, { hidden: true }),
    photo('p5', 5, 23.4447, 90.2582),
  ]
  const chapters: Chapter[] = [{ id: 'c1', rideId: 'ride1', position: 2.5, title: 'Tea break', body: '' }]

  it('orders items, skips hidden photos and assigns increasing distances', () => {
    const s = buildStory({ ride, photos, chapters, track: null, privacy: { enabled: false, zones: [], prompted: true } })
    expect(s.items.map((i) => i.id)).toEqual(['p0', 'p1', 'p2', 'c1', 'p3', 'p5'])
    expect(s.routeKind).toBe('photos')
    const ds = s.items.map((i) => i.d)
    expect(ds[0]).toBe(0)
    expect(ds[ds.length - 1]).toBeCloseTo(s.totalKm, 1)
    // chapter takes the distance of the photo after it
    expect(s.items[3]!.d).toBe(s.items[4]!.d)
    expect(s.stats.photoCount).toBe(5)
    expect(s.stats.distanceKm).toBeGreaterThan(30)
    expect(s.stats.durationMs).toBe(T(50) - T(0))
    expect(s.elevation.length).toBeGreaterThan(1)
  })

  it('interpolated photo gets a position', () => {
    const s = buildStory({ ride, photos, chapters, track: null, privacy: { enabled: false, zones: [], prompted: true } })
    const p2 = s.items.find((i) => i.id === 'p2')
    expect(p2).toMatchObject({ locationSource: 'interpolated' })
  })

  it('privacy zone hides the photo position and trims the route', () => {
    const zone = { id: 'home', label: 'Home', lat: 23.7104, lng: 90.4074, radiusM: 800 }
    const s = buildStory({ ride, photos, chapters, track: null, privacy: { enabled: true, zones: [zone], prompted: true } })
    const p0 = s.items.find((i) => i.id === 'p0')
    expect(p0).toMatchObject({ lat: null, lng: null })
    expect(s.privacyTrimmed).toBe(true)
    const first = s.route[0]![0]!
    expect(first[2]).toBeGreaterThan(0.8) // starts outside the zone
    // a disabled zone has no effect
    const off = buildStory({ ride, photos, chapters, track: null, privacy: { enabled: false, zones: [zone], prompted: true } })
    expect(off.items.find((i) => i.id === 'p0')).toMatchObject({ lat: 23.7104 })
  })

  it('uses the stored track and its stats when present', () => {
    const track = Array.from({ length: 20 }, (_, i) => ({ lat: 23.7104 - i * 0.0139, lng: 90.4074 - i * 0.0079, ele: 5 + i, t: T(i * 3) }))
    const trackStats = { distanceKm: 33.1, distanceSource: 'track' as const, durationMs: 1, movingMs: 1, maxEleM: 24, elevationGainM: 19, stopCount: 0 }
    const s = buildStory({ ride: { ...ride, trackStats }, photos, chapters, track, privacy: { enabled: false, zones: [], prompted: true } })
    expect(s.routeKind).toBe('track')
    expect(s.stats.distanceKm).toBe(33.1)
    expect(s.elevation).toHaveLength(20)
    expect(heatPoints(s.route, 1000).length).toBeGreaterThan(10)
  })

  it('keeps the heatmap at four decimal places', () => {
    expect(heatPoints([[[90.407412, 23.710412, 0, null], [90.4084, 23.7114, 0.1, null]]], 2000)).toEqual([[90.4074, 23.7104]])
  })
})

describe('renderMarkdownLite', () => {
  it('escapes HTML and renders inline marks', () => {
    expect(renderMarkdownLite('<b>hi</b> **bold** *it* `x<y`')).toBe('<p>&lt;b&gt;hi&lt;/b&gt; <strong>bold</strong> <em>it</em> <code>x&lt;y</code></p>')
  })
  it('links only http(s)', () => {
    expect(renderMarkdownLite('[a](https://x.com) [b](javascript:alert(1))')).toContain('<a href="https://x.com"')
    expect(renderMarkdownLite('[b](javascript:alert(1))')).not.toContain('<a')
  })
  it('paragraphs and line breaks', () => {
    expect(renderMarkdownLite('a\nb\n\nc')).toBe('<p>a<br>b</p><p>c</p>')
  })
})
