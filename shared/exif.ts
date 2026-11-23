import { isValidLatLng } from './geo'
import type { TimeSource } from './types'

/** The subset of fields we read with exifr (`exifr.parse(file, { gps: true, ... })`). */
export interface RawExif {
  latitude?: unknown
  longitude?: unknown
  GPSLatitude?: unknown
  GPSLatitudeRef?: unknown
  GPSLongitude?: unknown
  GPSLongitudeRef?: unknown
  GPSAltitude?: unknown
  GPSAltitudeRef?: unknown
  GPSDateStamp?: unknown
  GPSTimeStamp?: unknown
  DateTimeOriginal?: unknown
  CreateDate?: unknown
  OffsetTimeOriginal?: unknown
  OffsetTime?: unknown
  Make?: unknown
  Model?: unknown
}

/** What we keep in D1. The image files themselves are re-encoded without any metadata. */
export interface PhotoMeta {
  takenAt: number | null
  timeSource: TimeSource
  lat: number | null
  lng: number | null
  alt: number | null
  camera: string | null
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\0/g, '') : '')

/** [deg, min, sec] or a decimal → signed decimal degrees. */
function dms(v: unknown, ref: unknown, negRef: string): number | null {
  let deg: number | null = null
  if (typeof v === 'number') deg = v
  else if (Array.isArray(v) && v.length >= 1 && v.every((x) => typeof x === 'number')) {
    const [d = 0, m = 0, s = 0] = v as number[]
    deg = d + m / 60 + s / 3600
  }
  if (deg == null || !Number.isFinite(deg)) return null
  return str(ref).toUpperCase() === negRef ? -Math.abs(deg) : deg
}

/** "+06:00" → minutes east of UTC. */
function offsetMinutes(v: unknown): number | null {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(str(v))
  if (!m) return null
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]))
}

/** "2026:11:21 07:30:15" as wall-clock fields. */
function exifDateParts(v: unknown): number[] | null {
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(str(v))
  return m ? m.slice(1).map(Number) : null
}

/**
 * Maps exifr output to a photo record.
 * Time preference: DateTimeOriginal + OffsetTimeOriginal (exact) → GPS UTC stamp (exact) →
 * DateTimeOriginal in `fallbackOffsetMin` (phone without offset tag) → file modified time.
 *
 * exifr may already have turned DateTimeOriginal into a Date (in the browser's zone); we accept both.
 */
export function exifToPhotoMeta(raw: RawExif | null | undefined, opts: { fileLastModified?: number; fallbackOffsetMin?: number } = {}): PhotoMeta {
  const r = raw ?? {}
  // --- position
  let lat = typeof r.latitude === 'number' ? r.latitude : dms(r.GPSLatitude, r.GPSLatitudeRef, 'S')
  let lng = typeof r.longitude === 'number' ? r.longitude : dms(r.GPSLongitude, r.GPSLongitudeRef, 'W')
  if (!isValidLatLng(lat, lng)) {
    lat = null
    lng = null
  }
  let alt: number | null = null
  if (lat != null && typeof r.GPSAltitude === 'number' && Number.isFinite(r.GPSAltitude)) {
    const below = r.GPSAltitudeRef === 1 || str(r.GPSAltitudeRef) === '1'
    alt = Math.round((below ? -1 : 1) * r.GPSAltitude * 10) / 10
  }

  // --- time
  let takenAt: number | null = null
  let timeSource: TimeSource = null
  const original = r.DateTimeOriginal ?? r.CreateDate
  const offset = offsetMinutes(r.OffsetTimeOriginal ?? r.OffsetTime)
  const parts = exifDateParts(original)
  if (parts && offset != null) {
    const [y, mo, d, h, mi, s] = parts as [number, number, number, number, number, number]
    takenAt = Date.UTC(y, mo - 1, d, h, mi, s) - offset * 60_000
    timeSource = 'exif'
  } else if (original instanceof Date && offset != null) {
    // exifr parsed the wall clock in the local zone; re-anchor it to the stated offset
    const o = original
    takenAt = Date.UTC(o.getFullYear(), o.getMonth(), o.getDate(), o.getHours(), o.getMinutes(), o.getSeconds()) - offset * 60_000
    timeSource = 'exif'
  }
  if (takenAt == null) {
    const gpsDate = exifDateParts(`${str(r.GPSDateStamp)} 00:00:00`)
    const ts = r.GPSTimeStamp
    let hms: number[] | null = null
    if (Array.isArray(ts) && ts.length === 3 && ts.every((x) => typeof x === 'number')) hms = ts as number[]
    else if (typeof ts === 'string' && /^\d{1,2}:\d{2}:\d{2}/.test(ts)) hms = ts.split(':').map(Number)
    if (gpsDate && hms) {
      const [y, mo, d] = gpsDate as [number, number, number]
      takenAt = Date.UTC(y, mo - 1, d, hms[0]!, hms[1]!, Math.floor(hms[2]!))
      timeSource = 'gps'
    }
  }
  if (takenAt == null) {
    if (parts) {
      const [y, mo, d, h, mi, s] = parts as [number, number, number, number, number, number]
      takenAt = Date.UTC(y, mo - 1, d, h, mi, s) - (opts.fallbackOffsetMin ?? 0) * 60_000
      timeSource = 'exif'
    } else if (original instanceof Date && Number.isFinite(original.getTime())) {
      takenAt = original.getTime()
      timeSource = 'exif'
    }
  }
  if (takenAt == null && opts.fileLastModified) {
    takenAt = opts.fileLastModified
    timeSource = 'file'
  }

  return { takenAt, timeSource, lat, lng, alt, camera: cameraName(r.Make, r.Model) }
}

/** "Apple" + "iPhone 15 Pro" → "iPhone 15 Pro"; "samsung" + "SM-S918B" → "Samsung SM-S918B". */
export function cameraName(make: unknown, model: unknown): string | null {
  const mk = str(make)
  const md = str(model)
  if (!mk && !md) return null
  if (!md) return mk
  if (!mk || md.toLowerCase().startsWith(mk.toLowerCase().split(/\s+/)[0]!) || mk.toLowerCase() === 'apple') return md.slice(0, 80)
  const niceMake = mk.length <= 3 ? mk.toUpperCase() : mk[0]!.toUpperCase() + mk.slice(1).toLowerCase()
  return `${niceMake} ${md}`.slice(0, 80)
}
