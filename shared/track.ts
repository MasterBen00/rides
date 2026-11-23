import { isValidLatLng } from './geo'
import type { TrackPoint } from './types'

/**
 * Parses GPX, KML or GeoJSON into one ordered list of track points.
 * Deliberately regex/JSON based (no DOMParser) so it runs the same in the browser, Workers and Node tests.
 * Multiple tracks/segments are concatenated in document order.
 */
export function parseTrack(text: string, fileName = ''): TrackPoint[] {
  const src = text.replace(/^﻿/, '').trim()
  const lower = fileName.toLowerCase()
  if (src.startsWith('{') || lower.endsWith('.geojson') || lower.endsWith('.json')) return parseGeoJson(src)
  if (/<gpx[\s>]/i.test(src)) return parseGpx(src)
  if (/<kml[\s>]/i.test(src)) return parseKml(src)
  throw new Error('Unrecognised file: expected GPX, KML or GeoJSON')
}

const num = (s: string | undefined | null): number | null => {
  if (s == null) return null
  const n = Number(s.trim())
  return Number.isFinite(n) ? n : null
}

const time = (s: string | undefined | null): number | null => {
  if (!s) return null
  const t = Date.parse(s.trim())
  return Number.isFinite(t) ? t : null
}

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)
  return m ? m[1]! : null
}

const child = (body: string, name: string): string | null => {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(body)
  return m ? m[1]! : null
}

export function parseGpx(src: string): TrackPoint[] {
  const out: TrackPoint[] = []
  // Track points first; fall back to route points, then waypoints.
  for (const tag of ['trkpt', 'rtept', 'wpt']) {
    const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'gi')
    let m: RegExpExecArray | null
    while ((m = re.exec(src))) {
      const lat = num(attr(m[1]!, 'lat'))
      const lng = num(attr(m[1]!, 'lon'))
      if (lat == null || lng == null || !isValidLatLng(lat, lng)) continue
      const body = m[2] ?? ''
      out.push({ lat, lng, ele: num(child(body, 'ele')), t: time(child(body, 'time')) })
    }
    if (out.length) break
  }
  if (!out.length) throw new Error('No track points found in GPX')
  return out
}

export function parseKml(src: string): TrackPoint[] {
  const out: TrackPoint[] = []
  // gx:Track has timestamps: <when>…</when> paired with <gx:coord>lng lat ele</gx:coord>
  const tracks = src.match(/<gx:Track\b[\s\S]*?<\/gx:Track>/gi) ?? []
  for (const tr of tracks) {
    const whens = [...tr.matchAll(/<when>([^<]*)<\/when>/gi)].map((m) => time(m[1]))
    const coords = [...tr.matchAll(/<gx:coord>([^<]*)<\/gx:coord>/gi)].map((m) => m[1]!.trim().split(/\s+/).map(Number))
    coords.forEach((c, i) => {
      const [lng, lat, ele] = c
      if (isValidLatLng(lat, lng)) out.push({ lat: lat!, lng: lng!, ele: Number.isFinite(ele) ? ele! : null, t: whens[i] ?? null })
    })
  }
  if (out.length) return out
  // Plain <LineString><coordinates>lng,lat[,ele] …</coordinates>
  const blocks = src.match(/<LineString\b[\s\S]*?<\/LineString>/gi) ?? []
  const fromBlocks = blocks.length ? blocks : (src.match(/<coordinates>[\s\S]*?<\/coordinates>/gi) ?? [])
  for (const b of fromBlocks) {
    const c = child(b, 'coordinates') ?? b.replace(/<\/?coordinates>/gi, '')
    for (const tuple of c.trim().split(/\s+/)) {
      const [lng, lat, ele] = tuple.split(',').map(Number)
      if (isValidLatLng(lat, lng)) out.push({ lat: lat!, lng: lng!, ele: Number.isFinite(ele) ? ele! : null, t: null })
    }
  }
  if (!out.length) throw new Error('No coordinates found in KML')
  return out
}

type Geo = { type?: string; coordinates?: unknown; geometry?: Geo; features?: Geo[]; geometries?: Geo[]; properties?: Record<string, unknown> }

export function parseGeoJson(src: string): TrackPoint[] {
  let json: Geo
  try {
    json = JSON.parse(src) as Geo
  } catch {
    throw new Error('Invalid GeoJSON')
  }
  const out: TrackPoint[] = []
  const pushLine = (coords: unknown, times?: unknown) => {
    if (!Array.isArray(coords)) return
    coords.forEach((c, i) => {
      if (!Array.isArray(c)) return
      const [lng, lat, ele] = c as number[]
      if (!isValidLatLng(lat, lng)) return
      const t = Array.isArray(times) ? (typeof times[i] === 'number' ? (times[i] as number) : time(String(times[i] ?? ''))) : null
      out.push({ lat: lat!, lng: lng!, ele: Number.isFinite(ele) ? ele! : null, t })
    })
  }
  const walk = (g: Geo | undefined) => {
    if (!g) return
    switch (g.type) {
      case 'FeatureCollection':
        g.features?.forEach(walk)
        break
      case 'Feature': {
        const times = g.properties?.coordTimes ?? g.properties?.times
        if (g.geometry?.type === 'LineString') pushLine(g.geometry.coordinates, times)
        else if (g.geometry?.type === 'MultiLineString' && Array.isArray(g.geometry.coordinates))
          (g.geometry.coordinates as unknown[]).forEach((l, i) => pushLine(l, Array.isArray(times) ? times[i] : undefined))
        else walk(g.geometry)
        break
      }
      case 'GeometryCollection':
        g.geometries?.forEach(walk)
        break
      case 'LineString':
        pushLine(g.coordinates)
        break
      case 'MultiLineString':
        if (Array.isArray(g.coordinates)) (g.coordinates as unknown[]).forEach((l) => pushLine(l))
        break
    }
  }
  walk(json)
  if (!out.length) throw new Error('No LineString found in GeoJSON')
  return out
}
