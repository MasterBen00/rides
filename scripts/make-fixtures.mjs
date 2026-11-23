// Generates the test fixtures in test/fixtures/:
//   - 8 synthetic ride photos (JPEG) with GPS + time + camera EXIF along Dhaka → Mawa,
//     one of them deliberately without GPS
//   - dhaka-mawa.gpx: a timestamped track with elevation for the same ride
// Run: npm run fixtures
import { mkdirSync, writeFileSync } from 'node:fs'
import jpeg from 'jpeg-js'
import piexif from 'piexifjs'

const OUT = new URL('../test/fixtures/', import.meta.url)
mkdirSync(OUT, { recursive: true })

// ---- the ride --------------------------------------------------------------------------------
// Waypoints along the Dhaka–Mawa route (Mohammadpur → Babubazar bridge → Keraniganj →
// Dhaka–Mawa expressway → Dhaleshwari → Hasara → Sreenagar → Mawa ghat). Times are +06:00.
const WAYPOINTS = [
  { name: 'Mohammadpur', lat: 23.7465, lng: 90.376, ele: 9 },
  { name: 'Babubazar bridge', lat: 23.7085, lng: 90.401, ele: 18 },
  { name: 'Keraniganj', lat: 23.688, lng: 90.4, ele: 7 },
  { name: 'Abdullahpur', lat: 23.64, lng: 90.398, ele: 8 },
  { name: 'Dhaleshwari bridge', lat: 23.596, lng: 90.373, ele: 21 },
  { name: 'Hasara', lat: 23.565, lng: 90.335, ele: 8 },
  { name: 'Sreenagar', lat: 23.5195, lng: 90.297, ele: 7 },
  { name: 'Mawa ghat', lat: 23.4447, lng: 90.2582, ele: 5 },
]
const START = Date.UTC(2026, 10, 21, 0, 30, 0) // 06:30 in Dhaka

const R = 6371008.8
const rad = (d) => (d * Math.PI) / 180
const hav = (a, b) => {
  const s = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

// deterministic noise
let seed = 42
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296)

// ---- GPX -------------------------------------------------------------------------------------
const track = []
let t = START
const STOP_AT = 'Hasara' // a 20 minute tea stop
for (let w = 0; w < WAYPOINTS.length - 1; w++) {
  const a = WAYPOINTS[w]
  const b = WAYPOINTS[w + 1]
  const dist = hav(a, b)
  const steps = Math.max(4, Math.round(dist / 150))
  for (let i = 0; i < steps; i++) {
    const f = i / steps
    // a gentle curve so it doesn't look ruler-straight
    const bend = Math.sin(f * Math.PI) * 0.0025 * (w % 2 ? 1 : -1)
    const lat = a.lat + (b.lat - a.lat) * f + bend + (rnd() - 0.5) * 0.00008
    const lng = a.lng + (b.lng - a.lng) * f - bend * 0.6 + (rnd() - 0.5) * 0.00008
    const ele = a.ele + (b.ele - a.ele) * f + (rnd() - 0.5) * 1.5
    const p = { lat, lng, ele, t }
    if (track.length) t += (hav(track[track.length - 1], p) / (w < 3 ? 6.5 : 13)) * 1000 // city ~23 km/h, expressway ~47 km/h
    p.t = t
    track.push(p)
  }
  if (b.name === STOP_AT) {
    track.push({ lat: b.lat, lng: b.lng, ele: b.ele, t: t + 60_000 })
    t += 20 * 60_000
  }
}
const last = WAYPOINTS[WAYPOINTS.length - 1]
track.push({ ...last, t: t + 60_000 })

const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z')
const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="rides fixtures" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Dhaka → Mawa (sample)</name><time>${iso(START)}</time></metadata>
  <trk><name>Dhaka → Mawa</name><trkseg>
${track.map((p) => `    <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}"><ele>${p.ele.toFixed(1)}</ele><time>${iso(p.t)}</time></trkpt>`).join('\n')}
  </trkseg></trk>
</gpx>
`
writeFileSync(new URL('dhaka-mawa.gpx', OUT), gpx)

// time at the track point nearest to a waypoint
const timeAt = (wp) => track.reduce((best, p) => (hav(p, wp) < hav(best, wp) ? p : best)).t

// ---- photos ----------------------------------------------------------------------------------
const W = 1600
const H = 1067

const PALETTES = {
  dawn: { skyTop: [40, 36, 92], skyBot: [250, 160, 110], sun: [255, 210, 150], land: [34, 40, 52] },
  morning: { skyTop: [90, 140, 220], skyBot: [210, 225, 240], sun: [255, 245, 220], land: [52, 88, 58] },
  haze: { skyTop: [150, 165, 185], skyBot: [225, 215, 200], sun: [255, 240, 210], land: [80, 90, 70] },
  river: { skyTop: [70, 120, 200], skyBot: [200, 220, 235], sun: [255, 250, 230], land: [60, 95, 70] },
}

function scene({ palette, kind, sunX = 0.7, horizon = 0.55 }) {
  const P = PALETTES[palette]
  const buf = Buffer.alloc(W * H * 4)
  const hy = Math.round(H * horizon)
  // tree line silhouette heights
  const trees = new Float32Array(W)
  let h = 0
  for (let x = 0; x < W; x++) {
    h += (rnd() - 0.5) * 3
    h *= 0.98
    trees[x] = 18 + Math.abs(h) * 2 + Math.max(0, Math.sin(x / 37) * 10) + (rnd() < 0.02 ? 25 : 0)
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c
      if (y < hy - trees[x]) {
        const f = y / hy
        c = P.skyTop.map((v, i) => v + (P.skyBot[i] - v) * f)
        const dx = x - W * sunX
        const dy = y - hy * 0.55
        const d = Math.sqrt(dx * dx + dy * dy)
        if (d < 70) c = P.sun
        else if (d < 260) c = c.map((v, i) => v + (P.sun[i] - v) * (1 - (d - 70) / 190) * 0.35)
      } else if (y < hy) {
        c = P.land.map((v) => v * 0.7)
      } else {
        const f = (y - hy) / (H - hy)
        if (kind === 'river') {
          // water with sun glitter
          c = P.skyBot.map((v, i) => v * 0.55 + P.skyTop[i] * 0.2 * (1 - f))
          if (Math.abs(x - W * sunX) < 40 + f * 200 && rnd() < 0.25) c = P.sun
          if ((y + Math.floor(x / 9)) % 23 === 0) c = c.map((v) => v * 0.85)
        } else {
          c = P.land.map((v) => v * (0.8 + 0.4 * f))
          // road: a trapezoid narrowing to the vanishing point
          const half = 12 + f * W * 0.42
          const cx = W / 2 + (1 - f) * 60
          if (Math.abs(x - cx) < half) {
            c = [58, 60, 66].map((v) => v * (0.8 + 0.3 * f))
            if (Math.abs(x - cx) < 2 + f * 10 && Math.floor(f * 30) % 2 === 0) c = [235, 225, 180]
          }
        }
      }
      const n = (rnd() - 0.5) * 10
      const o = (y * W + x) * 4
      buf[o] = clamp(c[0] + n)
      buf[o + 1] = clamp(c[1] + n)
      buf[o + 2] = clamp(c[2] + n)
      buf[o + 3] = 255
    }
  }
  return jpeg.encode({ data: buf, width: W, height: H }, 82).data
}
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)))

const toRational = (deg) => {
  const d = Math.floor(deg)
  const mFloat = (deg - d) * 60
  const m = Math.floor(mFloat)
  const s = Math.round((mFloat - m) * 60 * 10000)
  return [[d, 1], [m, 1], [s, 10000]]
}
const exifDate = (ms, offsetMin) => {
  const d = new Date(ms + offsetMin * 60_000)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}:${p(d.getUTCMonth() + 1)}:${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
}

const PHOTOS = [
  { file: '01-mohammadpur-start.jpg', wp: 'Mohammadpur', palette: 'dawn', kind: 'road', sunX: 0.8, plus: 0 },
  { file: '02-babubazar-bridge.jpg', wp: 'Babubazar bridge', palette: 'dawn', kind: 'river', sunX: 0.75, plus: 0 },
  { file: '03-keraniganj-no-gps.jpg', wp: 'Keraniganj', palette: 'haze', kind: 'road', sunX: 0.65, plus: 0, noGps: true },
  { file: '04-dhaleshwari-bridge.jpg', wp: 'Dhaleshwari bridge', palette: 'morning', kind: 'river', sunX: 0.6, plus: 0 },
  { file: '05-hasara-tea-stop.jpg', wp: 'Hasara', palette: 'morning', kind: 'road', sunX: 0.55, plus: 5 * 60_000 },
  { file: '06-sreenagar.jpg', wp: 'Sreenagar', palette: 'haze', kind: 'road', sunX: 0.5, plus: 0 },
  { file: '07-mawa-ghat.jpg', wp: 'Mawa ghat', palette: 'river', kind: 'river', sunX: 0.45, plus: 0 },
  { file: '08-padma-view.jpg', wp: 'Mawa ghat', palette: 'river', kind: 'river', sunX: 0.35, plus: 25 * 60_000, nudge: [-0.004, 0.006] },
]

for (const ph of PHOTOS) {
  const wp = WAYPOINTS.find((w) => w.name === ph.wp)
  const ms = timeAt(wp) + ph.plus
  const lat = wp.lat + (ph.nudge?.[0] ?? 0)
  const lng = wp.lng + (ph.nudge?.[1] ?? 0)
  const jpg = scene(ph)
  const zeroth = {
    [piexif.ImageIFD.Make]: 'samsung',
    [piexif.ImageIFD.Model]: 'SM-S918B',
    [piexif.ImageIFD.Software]: 'rides-fixtures',
    [piexif.ImageIFD.Artist]: 'Sample Rider',
    [piexif.ImageIFD.Orientation]: 1,
  }
  const exif = {
    [piexif.ExifIFD.DateTimeOriginal]: exifDate(ms, 360),
    [piexif.ExifIFD.DateTimeDigitized]: exifDate(ms, 360),
  }
  // OffsetTimeOriginal (0x9011) is newer than piexifjs's tag table, so register it.
  if (!piexif.TAGS.Exif[0x9011]) piexif.TAGS.Exif[0x9011] = { name: 'OffsetTimeOriginal', type: 'Ascii' }
  exif[0x9011] = '+06:00'
  const gps = ph.noGps
    ? {}
    : {
        [piexif.GPSIFD.GPSLatitudeRef]: 'N',
        [piexif.GPSIFD.GPSLatitude]: toRational(lat),
        [piexif.GPSIFD.GPSLongitudeRef]: 'E',
        [piexif.GPSIFD.GPSLongitude]: toRational(lng),
        [piexif.GPSIFD.GPSAltitudeRef]: 0,
        [piexif.GPSIFD.GPSAltitude]: [Math.round(wp.ele * 10), 10],
        [piexif.GPSIFD.GPSDateStamp]: exifDate(ms, 0).slice(0, 10),
        [piexif.GPSIFD.GPSTimeStamp]: exifDate(ms, 0).slice(11).split(':').map((v) => [Number(v), 1]),
      }
  const bytes = piexif.dump({ '0th': zeroth, Exif: exif, GPS: gps })
  const withExif = piexif.insert(bytes, jpg.toString('binary'))
  writeFileSync(new URL(ph.file, OUT), Buffer.from(withExif, 'binary'))
  console.log(ph.file, ph.noGps ? '(no GPS)' : `${lat.toFixed(5)},${lng.toFixed(5)}`, new Date(ms).toISOString())
}
console.log(`dhaka-mawa.gpx: ${track.length} points`)
