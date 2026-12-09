import { cumulative, haversine, locateAlong } from './geo'
import { insideAnyZone, trimRoute } from './privacy'
import { photoRoute, resolveLocations } from './route'
import { photoStats, round } from './stats'
import type {
  Chapter,
  LatLng,
  Photo,
  PrivacySettings,
  PrivacyZone,
  PublishVisibility,
  PublicRideCard,
  Ride,
  RiderRef,
  RideStats,
  RouteVertex,
  Story,
  StoryItem,
  TrackPoint,
} from './types'

export interface StoryInput {
  ride: Ride
  photos: Photo[]
  chapters: Chapter[]
  track: TrackPoint[] | null
  /** The ride owner's privacy zones (zones are per rider). */
  privacy: PrivacySettings
  rider?: RiderRef | null
}

/** Photos that appear on the public page: not hidden, and at least one variant uploaded. */
export const visiblePhotos = (photos: Photo[]) => photos.filter((p) => !p.hidden && p.variants.length > 0)

export function pickCover(ride: Ride, photos: Photo[]): Photo | null {
  const vis = visiblePhotos(photos)
  return vis.find((p) => p.id === ride.coverPhotoId) ?? vis.find((p) => p.highlight) ?? vis[0] ?? null
}

export function rideCard(ride: Ride, photos: Photo[], distanceKm: number, rider: RiderRef | null = null): PublicRideCard {
  const cover = pickCover(ride, photos)
  return {
    slug: ride.slug,
    title: ride.title,
    subtitle: ride.subtitle,
    date: ride.date,
    bike: ride.bike,
    distanceKm,
    photoCount: visiblePhotos(photos).length,
    cover: cover ? { id: cover.id, blur: cover.blur, variants: cover.variants, width: cover.width, height: cover.height } : null,
    startPlace: ride.startPlace,
    endPlace: ride.endPlace,
    rider,
  }
}

/**
 * Builds everything the public story page needs, with the privacy model applied:
 * hidden photos are gone, route points inside privacy zones are removed, and photos inside a
 * zone lose their coordinates (they still appear in the story, just without a map position).
 */
export function buildStory(
  { ride, photos, chapters, track, privacy, rider = null }: StoryInput,
  revealEditorVisibility?: (visibility: PublishVisibility) => void,
): Story {
  const vis = visiblePhotos(photos)
  const located = resolveLocations(vis)
  const zones = privacy.enabled ? privacy.zones : []
  const salt = ride.id

  // ---- full route (used for distances along the line) ----------------------------------------
  const hasTrack = !!track && track.length > 1
  const full: (LatLng & { ele: number | null })[] = hasTrack
    ? track!.map((p) => ({ lat: p.lat, lng: p.lng, ele: p.ele ?? null }))
    : photoRoute(vis, located).map((p) => ({ ...p, ele: null }))
  const cum = cumulative(full)
  const totalKm = round((cum[cum.length - 1] ?? 0) / 1000, 3)
  const vertices = full.map((p, i) => {
    const lat = round(p.lat, 6), lng = round(p.lng, 6)
    return { lat, lng, v: [lng, lat, round(cum[i]! / 1000, 4), p.ele == null ? null : round(p.ele, 1)] as RouteVertex }
  })
  const segments = trimRoute(vertices, zones, salt).map((s) => s.map((x) => x.v))
  const visibleEdges = segments.reduce((sum, s) => sum + s.length - 1, 0)

  // ---- story items ---------------------------------------------------------------------------
  type Pos = { kind: 'photo'; p: Photo } | { kind: 'chapter'; c: Chapter }
  const ordered: Pos[] = [
    ...vis.map((p) => ({ kind: 'photo' as const, p, pos: p.position })),
    ...chapters.map((c) => ({ kind: 'chapter' as const, c, pos: c.position })),
  ].sort((a, b) => a.pos - b.pos)

  const dOf = (loc: LatLng | undefined): number | null => (loc && full.length ? round(locateAlong(full, cum, loc).alongM / 1000, 4) : null)
  const ds: (number | null)[] = ordered.map((o) => (o.kind === 'photo' ? dOf(located.get(o.p.id)) : null))
  // chapters (and unlocated photos) take the next known distance, else the previous one
  for (let i = ds.length - 1, next: number | null = null; i >= 0; i--) {
    if (ds[i] != null) next = ds[i]!
    else if (ordered[i]!.kind === 'chapter') ds[i] = next
  }
  for (let i = 0, prev = 0; i < ds.length; i++) {
    if (ds[i] == null) ds[i] = prev
    prev = ds[i]!
  }

  const items: StoryItem[] = ordered.map((o, i) => {
    if (o.kind === 'chapter') return { kind: 'chapter', id: o.c.id, title: o.c.title, body: o.c.body, d: ds[i]! }
    const p = o.p
    const loc = located.get(p.id)
    const position = loc ? { lat: round(loc.lat, 5), lng: round(loc.lng, 5) } : null
    const hide = !loc || !position || insideAnyZone(loc, zones, salt) || insideAnyZone(position, zones, salt)
    return {
      kind: 'photo',
      id: p.id,
      caption: p.caption,
      highlight: p.highlight,
      width: p.width,
      height: p.height,
      blur: p.blur,
      variants: p.variants,
      takenAt: p.takenAt,
      camera: p.camera,
      lat: hide ? null : position.lat,
      lng: hide ? null : position.lng,
      locationSource: hide ? null : loc.source,
      d: ds[i]!,
    }
  })

  if (revealEditorVisibility) {
    const nextShown = new Map<RouteVertex, RouteVertex>()
    for (const segment of segments) {
      for (let i = 1; i < segment.length; i++) nextShown.set(segment[i - 1]!, segment[i]!)
    }
    const hiddenRoute: PublishVisibility['hiddenRoute'] = []
    let hiddenSegment: [number, number][] | undefined
    for (let i = 1; i < vertices.length; i++) {
      const from = vertices[i - 1]!.v, to = vertices[i]!.v
      if (nextShown.get(from) === to) {
        hiddenSegment = undefined
        continue
      }
      if (!hiddenSegment) {
        hiddenSegment = [[from[0], from[1]]]
        hiddenRoute.push(hiddenSegment)
      }
      hiddenSegment.push([to[0], to[1]])
    }
    const hiddenPins = items.flatMap((item) => {
      if (item.kind !== 'photo' || item.lat != null) return []
      const location = located.get(item.id)
      return location ? [{ id: item.id, lat: location.lat, lng: location.lng }] : []
    })
    revealEditorVisibility({ hiddenRoute, hiddenPins })
  }

  // ---- stats ---------------------------------------------------------------------------------
  const base = hasTrack && ride.trackStats
    ? ride.trackStats
    : photoStats(
        vis.filter((p) => located.get(p.id) && located.get(p.id)!.source !== 'interpolated').map((p) => ({ ...located.get(p.id)!, takenAt: p.takenAt, alt: p.alt })),
        vis.map((p) => (p.timeSource && p.timeSource !== 'file' ? p.takenAt : null)),
      )
  const stats: RideStats = { ...base, photoCount: vis.length }
  // a photo route is shorter than the smoothed polyline only by rounding; prefer the polyline length
  if (!hasTrack && full.length > 1) stats.distanceKm = round(totalKm, 2)

  // ---- elevation profile ---------------------------------------------------------------------
  let elevation: [number, number][] = []
  if (hasTrack && full.some((p) => p.ele != null)) {
    elevation = vertices.filter((x) => x.v[3] != null).map((x) => [round(x.v[2], 3), x.v[3]!] as [number, number])
  } else {
    elevation = items
      .filter((it): it is Extract<StoryItem, { kind: 'photo' }> => it.kind === 'photo')
      .map((it) => [it.d, vis.find((p) => p.id === it.id)?.alt ?? null] as [number, number | null])
      .filter((e): e is [number, number] => e[1] != null)
      .sort((a, b) => a[0] - b[0])
  }
  if (elevation.length < 2) elevation = []
  if (elevation.length > 400) {
    const step = elevation.length / 400
    elevation = Array.from({ length: 400 }, (_, i) => elevation[Math.floor(i * step)]!).concat([elevation[elevation.length - 1]!])
  }

  return {
    ride: { ...rideCard(ride, photos, stats.distanceKm, rider), status: ride.status, hasOg: !!ride.ogKey, ogVersion: ride.ogKey ? String(ride.updatedAt) : null },
    stats,
    route: segments,
    routeKind: hasTrack ? 'track' : full.length > 1 ? 'photos' : 'none',
    totalKm,
    items,
    elevation,
    privacyTrimmed: zones.length > 0 && visibleEdges < full.length - 1,
  }
}

/** Points roughly every `stepM` metres along the visible route, for the all-rides heatmap. */
export function heatPoints(route: RouteVertex[][], stepM = 250, privacy?: { zones: PrivacyZone[]; salt: string }): [number, number][] {
  const out: [number, number][] = []
  for (const seg of route) {
    let acc = stepM
    for (let i = 0; i < seg.length; i++) {
      if (i > 0) acc += haversine({ lng: seg[i - 1]![0], lat: seg[i - 1]![1] }, { lng: seg[i]![0], lat: seg[i]![1] })
      if (acc >= stepM) {
        const lng = round(seg[i]![0], 4), lat = round(seg[i]![1], 4)
        if (privacy && insideAnyZone({ lat, lng }, privacy.zones, privacy.salt)) continue
        out.push([lng, lat])
        acc = 0
      }
    }
  }
  return out
}
