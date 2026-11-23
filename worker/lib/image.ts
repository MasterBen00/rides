/**
 * Server-side guard for uploaded photo variants. The browser re-encodes every photo through a
 * canvas (which never writes metadata), but we don't trust the client: anything that is not a
 * plain WebP/JPEG, or that carries EXIF/XMP, is rejected.
 */
export type ImageCheck = { ok: true; type: 'image/webp' | 'image/jpeg' } | { ok: false; error: string }

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len))

export function checkImage(bytes: Uint8Array): ImageCheck {
  if (bytes.length < 16) return { ok: false, error: 'File too small' }
  // ---- WebP (RIFF container)
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    let off = 12
    while (off + 8 <= bytes.length) {
      const id = ascii(bytes, off, 4)
      const size = bytes[off + 4]! | (bytes[off + 5]! << 8) | (bytes[off + 6]! << 16) | (bytes[off + 7]! << 24)
      if (id === 'EXIF' || id === 'XMP ') return { ok: false, error: `WebP contains ${id.trim()} metadata` }
      if (id === 'VP8X' && (bytes[off + 8]! & 0x0c) !== 0) return { ok: false, error: 'WebP declares EXIF/XMP metadata' }
      if (size < 0) break
      off += 8 + size + (size & 1)
    }
    return { ok: true, type: 'image/webp' }
  }
  // ---- JPEG (fallback for browsers that cannot encode WebP)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let off = 2
    while (off + 4 <= bytes.length && bytes[off] === 0xff) {
      const marker = bytes[off + 1]!
      if (marker === 0xda || marker === 0xd9) break // start of scan / end: no more metadata segments
      const len = (bytes[off + 2]! << 8) | bytes[off + 3]!
      if (marker === 0xe1) {
        const tag = ascii(bytes, off + 4, 4)
        if (tag === 'Exif' || tag === 'http') return { ok: false, error: 'JPEG contains EXIF/XMP metadata' }
      }
      off += 2 + len
    }
    return { ok: true, type: 'image/jpeg' }
  }
  return { ok: false, error: 'Only WebP or JPEG files are accepted' }
}
