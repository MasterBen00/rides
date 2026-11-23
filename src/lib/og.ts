import { formatDate, formatDuration, formatKm } from '../../shared/format'
import type { Story } from '../../shared/types'
import { imgUrl } from './api'

const W = 1200
const H = 630

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image load failed'))
    img.src = src
  })
}

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))

/**
 * Renders the 1200×630 share image in the browser (cover photo + title + stats + route), so the
 * Worker never has to rasterise anything. Uploaded to R2 and served at /og/<slug>.jpg.
 */
export async function renderOgImage(story: Story): Promise<Blob> {
  await Promise.all([
    document.fonts.load('700 72px "Bricolage Grotesque Variable"'),
    document.fonts.load('500 22px "JetBrains Mono Variable"'),
    document.fonts.load('500 26px "Inter Variable"'),
  ]).catch(() => undefined)

  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#07080d'
  ctx.fillRect(0, 0, W, H)

  // cover, "object-fit: cover"
  const cover = story.ride.cover
  if (cover) {
    try {
      const img = await loadImage(imgUrl(cover.id, 1280))
      const s = Math.max(W / img.naturalWidth, H / img.naturalHeight)
      const w = img.naturalWidth * s
      const h = img.naturalHeight * s
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
    } catch {
      /* keep the plain background */
    }
  }
  // legibility: dark wash from the left and the bottom
  let g = ctx.createLinearGradient(0, 0, W, 0)
  g.addColorStop(0, 'rgba(7,8,13,0.92)')
  g.addColorStop(0.55, 'rgba(7,8,13,0.55)')
  g.addColorStop(1, 'rgba(7,8,13,0.15)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  g = ctx.createLinearGradient(0, H * 0.45, 0, H)
  g.addColorStop(0, 'rgba(7,8,13,0)')
  g.addColorStop(1, 'rgba(7,8,13,0.85)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)

  // route, projected into a box on the right
  const pts = story.route.flat()
  if (pts.length > 1) {
    const box = { x: 760, y: 70, w: 380, h: 300 }
    // Web-Mercator, both axes in "degrees"
    const py = (lat: number) => (mercY(lat) * 180) / Math.PI
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => py(p[1]))
    const minX = Math.min(...xs), maxX = Math.max(...xs)
    const minY = Math.min(...ys), maxY = Math.max(...ys)
    const k = Math.min(box.w / Math.max(1e-9, maxX - minX), box.h / Math.max(1e-9, maxY - minY))
    const sx = (lng: number) => box.x + box.w / 2 + (lng - (minX + maxX) / 2) * k
    const sy = (lat: number) => box.y + box.h / 2 - (py(lat) - (minY + maxY) / 2) * k
    const lg = ctx.createLinearGradient(sx(pts[0]![0]), sy(pts[0]![1]), sx(pts[pts.length - 1]![0]), sy(pts[pts.length - 1]![1]))
    lg.addColorStop(0, '#7c6cff')
    lg.addColorStop(0.5, '#5b8cff')
    lg.addColorStop(1, '#22d3ee')
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const [width, style] of [[14, 'rgba(7,8,13,0.55)'], [6, lg]] as const) {
      ctx.lineWidth = width
      ctx.strokeStyle = style
      for (const seg of story.route) {
        ctx.beginPath()
        seg.forEach((p, i) => (i ? ctx.lineTo(sx(p[0]), sy(p[1])) : ctx.moveTo(sx(p[0]), sy(p[1]))))
        ctx.stroke()
      }
    }
    const end = pts[pts.length - 1]!
    ctx.fillStyle = '#fff'
    ctx.beginPath()
    ctx.arc(sx(end[0]), sy(end[1]), 9, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#22d3ee'
    ctx.beginPath()
    ctx.arc(sx(end[0]), sy(end[1]), 5, 0, Math.PI * 2)
    ctx.fill()
  }

  // text
  const left = 64
  ctx.fillStyle = '#a4a9c0'
  ctx.font = '500 20px "JetBrains Mono Variable", monospace'
  const by = story.ride.rider ? `  ·  BY ${story.ride.rider.name.toUpperCase().slice(0, 20)}` : ''
  ctx.fillText(`RIDES  ·  ${formatDate(story.ride.date).toUpperCase()}${by}`, left, 92)

  ctx.fillStyle = '#eef0f8'
  ctx.font = '700 76px "Bricolage Grotesque Variable", sans-serif'
  const lines = wrap(ctx, story.ride.title, 660).slice(0, 3)
  let y = 190
  for (const l of lines) {
    ctx.fillText(l, left, y)
    y += 82
  }
  if (story.ride.subtitle) {
    ctx.fillStyle = '#c8ccdf'
    ctx.font = '500 26px "Inter Variable", sans-serif'
    ctx.fillText(wrap(ctx, story.ride.subtitle, 660)[0] ?? '', left, y + 4)
  }

  // stats strip
  const s = story.stats
  const stats: [string, string][] = [[`${formatKm(s.distanceKm)} km`, 'DISTANCE']]
  if (s.durationMs) stats.push([formatDuration(s.durationMs), 'DURATION'])
  if (s.elevationGainM) stats.push([`${s.elevationGainM} m`, 'CLIMB'])
  stats.push([String(s.photoCount), 'PHOTOS'])
  let x = left
  for (const [v, label] of stats) {
    ctx.fillStyle = '#eef0f8'
    ctx.font = '700 40px "Bricolage Grotesque Variable", sans-serif'
    ctx.fillText(v, x, 540)
    const vw = ctx.measureText(v).width
    ctx.fillStyle = '#a4a9c0'
    ctx.font = '500 15px "JetBrains Mono Variable", monospace'
    ctx.fillText(label, x, 570)
    x += Math.max(vw, ctx.measureText(label).width) + 48
  }

  // brand bar
  const bar = ctx.createLinearGradient(0, 0, W, 0)
  bar.addColorStop(0, '#7c6cff')
  bar.addColorStop(0.5, '#5b8cff')
  bar.addColorStop(1, '#22d3ee')
  ctx.fillStyle = bar
  ctx.fillRect(0, H - 8, W, 8)
  ctx.fillStyle = '#a4a9c0'
  ctx.font = '500 16px "JetBrains Mono Variable", monospace'
  ctx.textAlign = 'right'
  ctx.fillText('RIDES.BANIAMIN.COM', W - 48, 570)

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', 0.86))
}

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w
    if (ctx.measureText(next).width > max && cur) {
      lines.push(cur)
      cur = w
    } else cur = next
  }
  if (cur) lines.push(cur)
  return lines
}
