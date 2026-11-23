import { reactive } from 'vue'
import type { Photo } from '../../shared/types'
import { api } from './api'
import { processPhoto, type ProcessedPhoto } from './photoProcess'

export type UploadStatus = 'queued' | 'processing' | 'uploading' | 'done' | 'error'

export interface UploadItem {
  key: string
  file: File
  name: string
  status: UploadStatus
  /** 0..1 over all variants of this photo. */
  progress: number
  error: string | null
  photoId: string | null
  processed: ProcessedPhoto | null
  uploaded: number[]
  attempts: number
}

const CONCURRENCY = 2
const MAX_ATTEMPTS = 4

/** PUT with upload progress (fetch has no upload progress events). */
function putWithProgress(url: string, blob: Blob, onProgress: (loaded: number) => void): Promise<Photo> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('content-type', blob.type)
    xhr.setRequestHeader('x-rides', '1')
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText) as Photo)
      else {
        let msg = `HTTP ${xhr.status}`
        try {
          msg = (JSON.parse(xhr.responseText) as { error?: string }).error ?? msg
        } catch {
          /* not json */
        }
        reject(Object.assign(new Error(msg), { status: xhr.status }))
      }
    }
    xhr.onerror = () => reject(new Error('Network error'))
    xhr.send(blob)
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Upload queue for one ride: process (EXIF → record, resize, re-encode) → create the photo row →
 * upload each variant with progress. Failed variants are retried with backoff; "Retry" resumes
 * with only the missing variants. Re-adding a file whose earlier upload was interrupted (same
 * name and capture time) reuses that photo row instead of creating a duplicate.
 */
export function useUploader(opts: { rideId: () => string; existing: () => Photo[]; onPhoto: (p: Photo, isNew: boolean) => void; onIdle: () => void }) {
  const items = reactive<UploadItem[]>([])
  let running = 0

  function add(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name)) continue
      items.push({ key: `${file.name}-${file.size}-${Math.random()}`, file, name: file.name, status: 'queued', progress: 0, error: null, photoId: null, processed: null, uploaded: [], attempts: 0 })
    }
    pump()
  }

  function pump() {
    while (running < CONCURRENCY) {
      const next = items.find((i) => i.status === 'queued')
      if (!next) break
      running++
      void run(next).finally(() => {
        running--
        pump()
        if (running === 0 && !items.some((i) => i.status === 'queued')) opts.onIdle()
      })
    }
  }

  async function run(item: UploadItem) {
    try {
      if (!item.processed) {
        item.status = 'processing'
        item.processed = await processPhoto(item.file)
      }
      const p = item.processed
      item.status = 'uploading'
      if (!item.photoId) {
        const resumable = opts
          .existing()
          .find((e) => e.originalName === item.name && e.takenAt === p.meta.takenAt && e.variants.length < p.variants.length)
        if (resumable) {
          item.photoId = resumable.id
          item.uploaded = [...resumable.variants]
        } else {
          const created = await api.createPhoto(opts.rideId(), {
            ...p.meta,
            width: p.width,
            height: p.height,
            blur: p.blur,
            originalName: item.name,
            contentType: p.type,
          })
          item.photoId = created.id
          opts.onPhoto(created, true)
        }
      } else {
        // resume: ask the server what already arrived
        item.uploaded = [...(await api.photo(item.photoId)).variants]
      }
      const total = p.variants.reduce((s, v) => s + v.blob.size, 0)
      const doneBytes = () => p.variants.filter((v) => item.uploaded.includes(v.size)).reduce((s, v) => s + v.blob.size, 0)
      item.progress = doneBytes() / total
      let last: Photo | null = null
      for (const v of p.variants) {
        if (item.uploaded.includes(v.size)) continue
        for (let attempt = 1; ; attempt++) {
          try {
            last = await putWithProgress(`/api/admin/photos/${item.photoId}/file/${v.size}`, v.blob, (loaded) => {
              item.progress = (doneBytes() + loaded) / total
            })
            item.uploaded.push(v.size)
            break
          } catch (e) {
            const status = (e as { status?: number }).status ?? 0
            if (attempt >= MAX_ATTEMPTS || (status >= 400 && status < 500 && status !== 429)) throw e
            await sleep(600 * 2 ** attempt)
          }
        }
      }
      item.progress = 1
      item.status = 'done'
      item.processed = null // free the blobs
      // the created row (already announced) now has its variants
      opts.onPhoto(last ?? (await api.photo(item.photoId)), false)
    } catch (e) {
      item.status = 'error'
      item.error = e instanceof Error ? e.message : String(e)
      item.attempts++
    }
  }

  function retry(item: UploadItem) {
    if (item.status !== 'error') return
    item.status = 'queued'
    item.error = null
    pump()
  }

  function clearDone() {
    for (let i = items.length - 1; i >= 0; i--) if (items[i]!.status === 'done') items.splice(i, 1)
  }

  return { items, add, retry, clearDone }
}
