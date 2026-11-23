import { describe, expect, it } from 'vitest'
import { cameraName, exifToPhotoMeta } from '../shared/exif'

describe('exifToPhotoMeta', () => {
  it('uses exifr decimal latitude/longitude and altitude', () => {
    const m = exifToPhotoMeta({ latitude: 23.7104, longitude: 90.4074, GPSAltitude: 12.34, GPSAltitudeRef: 0 })
    expect(m).toMatchObject({ lat: 23.7104, lng: 90.4074, alt: 12.3 })
  })
  it('converts raw DMS with S/W refs and below-sea-level altitude', () => {
    const m = exifToPhotoMeta({
      GPSLatitude: [33, 51, 54],
      GPSLatitudeRef: 'S',
      GPSLongitude: [151, 12, 36],
      GPSLongitudeRef: 'W',
      GPSAltitude: 5,
      GPSAltitudeRef: 1,
    })
    expect(m.lat).toBeCloseTo(-33.865, 3)
    expect(m.lng).toBeCloseTo(-151.21, 2)
    expect(m.alt).toBe(-5)
  })
  it('treats 0,0 as no fix and drops altitude without a fix', () => {
    const m = exifToPhotoMeta({ latitude: 0, longitude: 0, GPSAltitude: 100 })
    expect(m).toMatchObject({ lat: null, lng: null, alt: null })
  })
  it('DateTimeOriginal + OffsetTimeOriginal gives exact UTC', () => {
    const m = exifToPhotoMeta({ DateTimeOriginal: '2026:11:21 07:30:00', OffsetTimeOriginal: '+06:00' })
    expect(m.takenAt).toBe(Date.UTC(2026, 10, 21, 1, 30, 0))
    expect(m.timeSource).toBe('exif')
  })
  it('falls back to the GPS UTC stamp when there is no offset', () => {
    const m = exifToPhotoMeta({ DateTimeOriginal: '2026:11:21 07:30:00', GPSDateStamp: '2026:11:21', GPSTimeStamp: [1, 30, 5] })
    expect(m.takenAt).toBe(Date.UTC(2026, 10, 21, 1, 30, 5))
    expect(m.timeSource).toBe('gps')
  })
  it('wall clock without offset uses the fallback zone', () => {
    const m = exifToPhotoMeta({ DateTimeOriginal: '2026:11:21 07:30:00' }, { fallbackOffsetMin: 360 })
    expect(m.takenAt).toBe(Date.UTC(2026, 10, 21, 1, 30, 0))
  })
  it('accepts a Date from exifr', () => {
    const d = new Date(Date.UTC(2026, 10, 21, 2))
    expect(exifToPhotoMeta({ DateTimeOriginal: d }).takenAt).toBe(d.getTime())
  })
  it('uses the file time as a last resort', () => {
    const m = exifToPhotoMeta(null, { fileLastModified: 1234 })
    expect(m).toMatchObject({ takenAt: 1234, timeSource: 'file', lat: null, camera: null })
  })
})

describe('cameraName', () => {
  it('formats make/model', () => {
    expect(cameraName('Apple', 'iPhone 15 Pro')).toBe('iPhone 15 Pro')
    expect(cameraName('samsung', 'SM-S918B')).toBe('Samsung SM-S918B')
    expect(cameraName('Google', 'Pixel 8')).toBe('Google Pixel 8')
    expect(cameraName('Xiaomi', 'Xiaomi 13T')).toBe('Xiaomi 13T')
    expect(cameraName(undefined, undefined)).toBeNull()
  })
})
