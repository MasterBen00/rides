import { exifToPhotoMeta, type PhotoMeta, type RawExif } from '../../shared/exif'
import { VARIANT_SIZES } from '../../shared/types'

export interface ProcessedPhoto {
  meta: PhotoMeta
  /** Oriented pixel size of the original. */
  width: number
  height: number
  blur: string | null
  type: 'image/webp' | 'image/jpeg'
  variants: { size: number; blob: Blob }[]
}

/** Reads only the fields we keep; everything else in the EXIF block is ignored and never uploaded. */
async function readExif(file: File): Promise<RawExif | null> {
  try {
    const exifr = (await import('exifr')).default
    return ((await exifr.parse(file, {
      tiff: true,
      exif: true,
      gps: true,
      ifd1: false,
      xmp: false,
      icc: false,
      iptc: false,
      jfif: false,
      ihdr: false,
      reviveValues: false, // keep DateTimeOriginal as the raw string so we control the time zone
      pick: [
        'Make', 'Model', 'DateTimeOriginal', 'CreateDate', 'OffsetTimeOriginal', 'OffsetTime',
        'GPSLatitude', 'GPSLatitudeRef', 'GPSLongitude', 'GPSLongitudeRef', 'GPSAltitude', 'GPSAltitudeRef',
        'GPSDateStamp', 'GPSTimeStamp', 'latitude', 'longitude',
      ],
    })) ?? null) as RawExif | null
  } catch {
    return null
  }
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

async function encode(canvas: AnyCanvas, type: string, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality })
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))), type, quality))
}

/** Downscale in halving steps for a sharper result than one big drawImage. */
function draw(src: CanvasImageSource & { width: number; height: number }, w: number, h: number): AnyCanvas {
  let cur: CanvasImageSource & { width: number; height: number } = src
  let cw = src.width
  let ch = src.height
  while (cw / 2 > w && ch / 2 > h) {
    cw = Math.round(cw / 2)
    ch = Math.round(ch / 2)
    const step = makeCanvas(cw, ch)
    const sctx = step.getContext('2d') as CanvasRenderingContext2D
    sctx.imageSmoothingQuality = 'high'
    sctx.drawImage(cur, 0, 0, cw, ch)
    cur = step
  }
  const out = makeCanvas(w, h)
  const ctx = out.getContext('2d') as CanvasRenderingContext2D
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cur, 0, 0, w, h)
  return out
}

let webpSupported: boolean | null = null
async function canEncodeWebp(): Promise<boolean> {
  if (webpSupported != null) return webpSupported
  try {
    const probe = makeCanvas(2, 2)
    const ctx = probe.getContext('2d') as CanvasRenderingContext2D // a canvas needs a context before it can encode
    ctx.fillRect(0, 0, 2, 2)
    const b = await encode(probe, 'image/webp', 0.8)
    webpSupported = b.type === 'image/webp'
  } catch {
    webpSupported = false
  }
  return webpSupported
}

const QUALITY: Record<number, number> = { 480: 0.78, 1280: 0.82, 2560: 0.84 }

/**
 * EXIF → record, then re-encode through a canvas into WebP (JPEG where WebP encoding isn't
 * available). Canvas output never contains EXIF/GPS/XMP, so the uploaded files are clean.
 */
export async function processPhoto(file: File): Promise<ProcessedPhoto> {
  const raw = await readExif(file)
  const meta = exifToPhotoMeta(raw, { fileLastModified: file.lastModified, fallbackOffsetMin: -new Date().getTimezoneOffset() })
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error(/heic|heif/i.test(file.type + file.name) ? 'HEIC is not supported by this browser: export as JPEG first' : 'Could not decode image')
  }
  const width = bitmap.width
  const height = bitmap.height
  const longest = Math.max(width, height)
  const type = (await canEncodeWebp()) ? 'image/webp' : 'image/jpeg'

  // every size up to (and including) the first one that is ≥ the original
  const sizes: number[] = []
  for (const s of VARIANT_SIZES) {
    sizes.push(s)
    if (s >= longest) break
  }
  const variants: ProcessedPhoto['variants'] = []
  for (const size of sizes) {
    const scale = Math.min(1, size / longest)
    const c = draw(bitmap, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    variants.push({ size, blob: await encode(c, type, QUALITY[size] ?? 0.82) })
  }

  let blur: string | null = null
  try {
    const bw = 24
    const c = draw(bitmap, bw, Math.max(1, Math.round((bw * height) / width)))
    const b = await encode(c, type, 0.5)
    blur = await new Promise<string>((resolve) => {
      const r = new FileReader()
      r.onload = () => resolve(String(r.result))
      r.readAsDataURL(b)
    })
  } catch {
    blur = null
  }
  bitmap.close()
  return { meta, width, height, blur, type, variants }
}
