export type RideStatus = 'draft' | 'published' | 'unlisted'
export type LocationSource = 'exif' | 'manual' | 'interpolated'
export type TimeSource = 'exif' | 'gps' | 'file' | null

/** Variant widths written to R2 for every photo (the longest edge, in px). */
export const VARIANT_SIZES = [480, 1280, 2560] as const
export type VariantSize = (typeof VARIANT_SIZES)[number]

export interface LatLng {
  lat: number
  lng: number
}

export interface TrackPoint extends LatLng {
  /** Elevation in metres. */
  ele?: number | null
  /** Unix ms. */
  t?: number | null
}

export interface PrivacyZone {
  id: string
  label: string
  lat: number
  lng: number
  /** Radius in metres. */
  radiusM: number
}

export interface PrivacySettings {
  enabled: boolean
  zones: PrivacyZone[]
  /** The owner has seen the first-run prompt. */
  prompted: boolean
}

export interface RideStats {
  distanceKm: number
  distanceSource: 'track' | 'photos' | 'none'
  durationMs: number | null
  movingMs: number | null
  maxEleM: number | null
  elevationGainM: number | null
  stopCount: number | null
  photoCount: number
}

/** Stats computed from a full-resolution GPX/KML/GeoJSON track before it is simplified for storage. */
export type TrackStats = Omit<RideStats, 'photoCount'>

export interface Photo {
  id: string
  rideId: string
  position: number
  takenAt: number | null
  timeSource: TimeSource
  lat: number | null
  lng: number | null
  alt: number | null
  locationSource: LocationSource | null
  camera: string | null
  width: number
  height: number
  caption: string
  hidden: boolean
  highlight: boolean
  /** Tiny base64 WebP/JPEG data URL for blur-up. */
  blur: string | null
  /** Variant widths that have been uploaded. */
  variants: number[]
  originalName: string | null
  createdAt: number
}

export interface Chapter {
  id: string
  rideId: string
  position: number
  title: string
  body: string
}

export interface Ride {
  id: string
  slug: string
  title: string
  subtitle: string
  date: string // YYYY-MM-DD
  bike: string
  status: RideStatus
  coverPhotoId: string | null
  /** Name of the uploaded track file, if any. */
  trackName: string | null
  trackStats: TrackStats | null
  startPlace: string | null
  endPlace: string | null
  ogKey: string | null
  createdAt: number
  updatedAt: number
  publishedAt: number | null
}

export interface AdminRideSummary extends Ride {
  photoCount: number
  coverBlur: string | null
}

export interface AdminRideDetail {
  ride: Ride
  photos: Photo[]
  chapters: Chapter[]
  /** Stored, simplified track (only for the editor). */
  track: TrackPoint[] | null
}

/** One vertex of the public route: [lng, lat, distance along the full route in km, elevation or null]. */
export type RouteVertex = [number, number, number, number | null]

/** Editor-only geometry used to highlight what the sharing projection removes. */
export interface PublishVisibility {
  hiddenRoute: [number, number][][]
  hiddenPins: Array<LatLng & { id: string }>
}

export interface StoryPhoto {
  kind: 'photo'
  id: string
  caption: string
  highlight: boolean
  width: number
  height: number
  blur: string | null
  variants: number[]
  takenAt: number | null
  camera: string | null
  /** Null when unknown or inside a privacy zone. */
  lng: number | null
  lat: number | null
  locationSource: LocationSource | null
  /** Distance along the route (km) the map should show when this item is active. */
  d: number
}

export interface StoryChapter {
  kind: 'chapter'
  id: string
  title: string
  body: string
  d: number
}

export type StoryItem = StoryPhoto | StoryChapter

/** Who wrote a ride, as shown on public pages. */
export interface RiderRef {
  handle: string
  name: string
}

export interface PublicRideCard {
  slug: string
  title: string
  subtitle: string
  date: string
  bike: string
  distanceKm: number
  photoCount: number
  cover: { id: string; blur: string | null; variants: number[]; width: number; height: number } | null
  startPlace: string | null
  endPlace: string | null
  rider: RiderRef | null
}

export interface Story {
  ride: PublicRideCard & { status: RideStatus; hasOg: boolean; ogVersion: string | null }
  stats: RideStats
  /** Visible route segments after privacy trimming. */
  route: RouteVertex[][]
  routeKind: 'track' | 'photos' | 'none'
  /** Full route length in km (drawing progress is relative to this). */
  totalKm: number
  items: StoryItem[]
  /** [distance km, elevation m] samples, empty when there is no altitude data. */
  elevation: [number, number][]
  /** Distance (km) hidden at the start/end because of privacy zones — for honest labelling. */
  privacyTrimmed: boolean
}

export interface RidesIndex {
  rides: PublicRideCard[]
  totalKm: number
  totalPhotos: number
  /** Sampled [lng, lat] points of every published ride (privacy-trimmed), for the heatmap. */
  heat: [number, number][]
  /** Active riders (index only), most kilometres first. */
  riders: RiderSummary[]
}

export interface RiderSummary extends RiderRef {
  rides: number
  km: number
}

/** Public profile page /u/<handle>. */
export interface RiderProfile extends RidesIndex {
  rider: { handle: string; name: string; bio: string }
}

// ---- users --------------------------------------------------------------------------------------

export type UserRole = 'owner' | 'rider'
export type UserStatus = 'active' | 'disabled'

export interface User {
  id: string
  handle: string
  displayName: string
  bio: string
  defaultBike: string
  role: UserRole
  status: UserStatus
  /** Null = unlimited. */
  storageQuotaBytes: number | null
  createdAt: number
}

export interface AdminUserSummary extends User {
  rideCount: number
  storageBytes: number
  activeSessions: number
  /** Expiry of the newest unused sign-in link, if one is pending. */
  linkExpiresAt: number | null
}
