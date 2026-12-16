import type { ExpressionSpecification, Map as MlMap } from 'maplibre-gl'
import type { RouteVertex } from '../../shared/types'

export type MapLib = typeof import('maplibre-gl')

let libPromise: Promise<MapLib> | null = null

/** Loads MapLibre (and its CSS) on demand, so pages without a map stay light. */
export function loadMapLibre(): Promise<MapLib> {
  libPromise ??= (async () => {
    const [lib, worker] = await Promise.all([
      import('maplibre-gl'),
      import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'),
      import('maplibre-gl/dist/maplibre-gl.css'),
    ])
    lib.setWorkerUrl(worker.default)
    return lib
  })()
  return libPromise
}

/**
 * OpenFreeMap: free, open vector tiles with no API key and no usage limits for this kind of use
 * (https://openfreemap.org). Attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap) comes from
 * the style's sources and is always shown.
 */
export const styleUrl = (theme: 'dark' | 'light') => `https://tiles.openfreemap.org/styles/${theme === 'dark' ? 'dark' : 'positron'}`

/** Nudges the stock dark style towards the Midnight Signal palette. */
export function tintStyle(map: MlMap, theme: 'dark' | 'light') {
  if (theme !== 'dark') return
  const set = (layer: string, prop: string, value: unknown) => {
    if (map.getLayer(layer)) {
      try {
        map.setPaintProperty(layer, prop as never, value as never)
      } catch {
        /* layer type without that property */
      }
    }
  }
  set('background', 'background-color', '#07080d')
  set('water', 'fill-color', '#0d1322')
  // The dark style references a wood pattern and a hyphenated icon absent from its sprite.
  if (map.getLayer('landcover_wood') && map.getPaintProperty('landcover_wood', 'fill-pattern') === 'wood-pattern') {
    map.setPaintProperty('landcover_wood', 'fill-pattern', undefined)
  }
  for (const layer of ['place_town', 'place_city', 'place_city_large']) {
    if (!map.getLayer(layer)) continue
    const icon: unknown = map.getLayoutProperty(layer, 'icon-image')
    if (Array.isArray(icon) && icon[0] === 'step' && icon[2] === 'circle-11' && typeof icon[3] === 'number') {
      map.setLayoutProperty(layer, 'icon-image', ['step', ['zoom'], 'circle_11', icon[3], ''])
    }
  }
  for (const l of map.getStyle().layers ?? []) {
    if (l.id.startsWith('landcover') || l.id.startsWith('landuse') || l.id === 'park') set(l.id, 'fill-color', '#0b0d15')
  }
}

// ---- the indigo → cyan route gradient ---------------------------------------------------------

const STOPS: [number, [number, number, number]][] = [
  [0, [124, 108, 255]],
  [0.5, [91, 140, 255]],
  [1, [34, 211, 238]],
]

/** Gradient colour at fraction f (0..1) of the whole ride. */
export function colorAt(f: number): string {
  const x = Math.max(0, Math.min(1, f))
  for (let i = 1; i < STOPS.length; i++) {
    const [f1, c1] = STOPS[i]!
    const [f0, c0] = STOPS[i - 1]!
    if (x <= f1) {
      const t = (x - f0) / (f1 - f0)
      const c = c0.map((v, k) => Math.round(v + (c1[k]! - v) * t))
      return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
    }
  }
  return 'rgb(34, 211, 238)'
}

const CLEAR = 'rgba(0, 0, 0, 0)'

/**
 * line-gradient for one route segment, drawn up to `d` km.
 * Segment covers [d0, d1] km of a ride `total` km long; colours follow the whole ride so separate
 * segments (split by privacy zones) still read as one gradient.
 */
export function progressGradient(d0: number, d1: number, total: number, d: number): ExpressionSpecification {
  const len = Math.max(1e-6, d1 - d0)
  const p = (d - d0) / len
  const g = (local: number) => colorAt(total > 0 ? (d0 + local * len) / total : 0)
  if (p <= 0.0005) return ['interpolate', ['linear'], ['line-progress'], 0, CLEAR, 1, CLEAR]
  if (p >= 0.9995) return ['interpolate', ['linear'], ['line-progress'], 0, g(0), 0.5, g(0.5), 1, g(1)]
  const mid = p / 2
  return ['interpolate', ['linear'], ['line-progress'], 0, g(0), mid, g(mid), p, g(p), Math.min(0.99999, p + 0.00001), CLEAR, 1, CLEAR]
}

/** Full gradient for a segment (no progress). */
export const fullGradient = (d0: number, d1: number, total: number) => progressGradient(d0, d1, total, d1 + 1)

/** Position on the route at distance d (km), interpolated between vertices. */
export function pointAt(route: RouteVertex[][], d: number): [number, number] | null {
  let best: [number, number] | null = null
  for (const seg of route) {
    if (!seg.length) continue
    if (d < seg[0]![2]) return best ?? null
    for (let i = 1; i < seg.length; i++) {
      const a = seg[i - 1]!
      const b = seg[i]!
      if (d <= b[2]) {
        const f = b[2] > a[2] ? (d - a[2]) / (b[2] - a[2]) : 0
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]
      }
    }
    const last = seg[seg.length - 1]!
    best = [last[0], last[1]]
  }
  return best
}

/** Bounds [[w, s], [e, n]] of a set of [lng, lat] points. */
export function boundsOf(points: [number, number][]): [[number, number], [number, number]] | null {
  if (!points.length) return null
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const [x, y] of points) {
    w = Math.min(w, x)
    e = Math.max(e, x)
    s = Math.min(s, y)
    n = Math.max(n, y)
  }
  return [[w, s], [e, n]]
}

export const prefersReducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
