import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseTrack } from '../shared/track'

const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Ride</name><trkseg>
    <trkpt lat="23.7104" lon="90.4074"><ele>8.5</ele><time>2026-11-21T01:00:00Z</time></trkpt>
    <trkpt lon="90.4000" lat="23.7000"><ele>9</ele><time>2026-11-21T01:01:00Z</time></trkpt>
    <trkpt lat="23.6900" lon="90.3900"/>
  </trkseg></trk>
</gpx>`

describe('parseTrack: GPX', () => {
  it('reads trkpt lat/lon/ele/time in either attribute order', () => {
    const pts = parseTrack(gpx, 'ride.gpx')
    expect(pts).toHaveLength(3)
    expect(pts[0]).toEqual({ lat: 23.7104, lng: 90.4074, ele: 8.5, t: Date.UTC(2026, 10, 21, 1, 0, 0) })
    expect(pts[1]!.lng).toBe(90.4)
    expect(pts[2]).toEqual({ lat: 23.69, lng: 90.39, ele: null, t: null })
  })
  it('falls back to route points', () => {
    const pts = parseTrack('<gpx><rte><rtept lat="1" lon="2"></rtept><rtept lat="1.1" lon="2.1"></rtept></rte></gpx>')
    expect(pts.map((p) => p.lat)).toEqual([1, 1.1])
  })
  it('rejects empty or unknown files', () => {
    expect(() => parseTrack('<gpx></gpx>')).toThrow(/No track points/)
    expect(() => parseTrack('hello')).toThrow(/Unrecognised/)
  })
  it('parses the sample fixture', () => {
    const pts = parseTrack(readFileSync(new URL('./fixtures/dhaka-mawa.gpx', import.meta.url), 'utf8'), 'dhaka-mawa.gpx')
    expect(pts.length).toBeGreaterThan(50)
    expect(pts.every((p) => p.t != null && p.ele != null)).toBe(true)
  })
})

describe('parseTrack: KML', () => {
  it('reads LineString coordinates', () => {
    const kml = `<kml><Document><Placemark><LineString><coordinates>
      90.4074,23.7104,8 90.40,23.70,9
      90.39,23.69
    </coordinates></LineString></Placemark></Document></kml>`
    const pts = parseTrack(kml)
    expect(pts).toHaveLength(3)
    expect(pts[0]).toMatchObject({ lat: 23.7104, lng: 90.4074, ele: 8 })
  })
  it('reads gx:Track with timestamps', () => {
    const kml = `<kml xmlns:gx="http://www.google.com/kml/ext/2.2"><Placemark><gx:Track>
      <when>2026-11-21T01:00:00Z</when><when>2026-11-21T01:00:10Z</when>
      <gx:coord>90.4 23.7 5</gx:coord><gx:coord>90.41 23.71 6</gx:coord>
    </gx:Track></Placemark></kml>`
    const pts = parseTrack(kml)
    expect(pts[1]).toEqual({ lat: 23.71, lng: 90.41, ele: 6, t: Date.UTC(2026, 10, 21, 1, 0, 10) })
  })
})

describe('parseTrack: GeoJSON', () => {
  it('reads Feature LineString with coordTimes', () => {
    const gj = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 1] } },
        {
          type: 'Feature',
          properties: { coordTimes: ['2026-11-21T01:00:00Z', '2026-11-21T01:00:05Z'] },
          geometry: { type: 'LineString', coordinates: [[90.4, 23.7, 4], [90.41, 23.71]] },
        },
      ],
    })
    const pts = parseTrack(gj, 'x.geojson')
    expect(pts).toEqual([
      { lat: 23.7, lng: 90.4, ele: 4, t: Date.UTC(2026, 10, 21, 1, 0, 0) },
      { lat: 23.71, lng: 90.41, ele: null, t: Date.UTC(2026, 10, 21, 1, 0, 5) },
    ])
  })
  it('reads a bare MultiLineString', () => {
    const pts = parseTrack(JSON.stringify({ type: 'MultiLineString', coordinates: [[[1, 2], [1.1, 2.1]], [[1.2, 2.2]]] }))
    expect(pts).toHaveLength(3)
  })
  it('rejects bad JSON', () => {
    expect(() => parseTrack('{nope', 'a.geojson')).toThrow(/Invalid GeoJSON/)
  })
})
