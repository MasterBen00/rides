<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { formatClock, formatDuration, formatKm } from '../../shared/format'
import { renderMarkdownLite } from '../../shared/markdown'
import { insertIndexByTime, photoRoute, resolveLocations } from '../../shared/route'
import { simplifyTo } from '../../shared/geo'
import { trackStats } from '../../shared/stats'
import { parseTrack } from '../../shared/track'
import type { Chapter, LatLng, Photo, PrivacySettings, PublishVisibility, Ride, RideStatus, Story, StoryPhoto, TrackPoint } from '../../shared/types'
import EditorMap, { type EditorPoint } from '../components/EditorMap.vue'
import SiteHeader from '../components/SiteHeader.vue'
import StoryMap from '../components/StoryMap.vue'
import { api, imgUrl } from '../lib/api'
import { placeName } from '../lib/geocode'
import { renderOgImage } from '../lib/og'
import { useUploader, type UploadItem } from '../lib/uploader'

type Item = { kind: 'photo'; photo: Photo } | { kind: 'chapter'; chapter: Chapter }

const route = useRoute()
const router = useRouter()
const rideId = String(route.params.id)

const ride = ref<Ride | null>(null)
const items = ref<Item[]>([])
const track = ref<TrackPoint[] | null>(null)
const privacy = ref<PrivacySettings | null>(null)
const loadError = ref<string | null>(null)
const toast = ref<string | null>(null)
const form = reactive({ title: '', subtitle: '', date: '', bike: '', slug: '', startPlace: '', endPlace: '' })

const photos = computed(() => items.value.flatMap((i) => (i.kind === 'photo' ? [i.photo] : [])))
const itemKey = (i: Item) => (i.kind === 'photo' ? `p:${i.photo.id}` : `c:${i.chapter.id}`)

function flash(msg: string) {
  toast.value = msg
  setTimeout(() => (toast.value === msg ? (toast.value = null) : null), 2600)
}
const fail = (e: unknown) => flash(`⚠ ${e instanceof Error ? e.message : String(e)}`)

async function load() {
  try {
    const [d, p] = await Promise.all([api.ride(rideId), api.privacy()])
    ride.value = d.ride
    track.value = d.track
    privacy.value = p
    Object.assign(form, {
      title: d.ride.title,
      subtitle: d.ride.subtitle,
      date: d.ride.date,
      bike: d.ride.bike,
      slug: d.ride.slug,
      startPlace: d.ride.startPlace ?? '',
      endPlace: d.ride.endPlace ?? '',
    })
    items.value = [
      ...d.photos.map((photo) => ({ kind: 'photo' as const, photo, pos: photo.position })),
      ...d.chapters.map((chapter) => ({ kind: 'chapter' as const, chapter, pos: chapter.position })),
    ]
      .sort((a, b) => a.pos - b.pos)
      .map(({ pos: _pos, ...rest }) => rest as Item)
    document.title = `Edit: ${d.ride.title} · Rides`
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e)
  }
}

// ---- details ---------------------------------------------------------------------------------
const savingDetails = ref(false)
/** Resolves to false when the save failed (the error is already shown). */
async function saveDetails(): Promise<boolean> {
  if (!ride.value) return false
  savingDetails.value = true
  try {
    ride.value = await api.updateRide(rideId, {
      title: form.title,
      subtitle: form.subtitle,
      date: form.date,
      bike: form.bike,
      slug: form.slug,
      startPlace: form.startPlace || null,
      endPlace: form.endPlace || null,
    })
    flash('Saved')
    return true
  } catch (e) {
    fail(e)
    return false
  } finally {
    savingDetails.value = false
  }
}

// ---- order -----------------------------------------------------------------------------------
let orderTimer: ReturnType<typeof setTimeout> | undefined
let orderWrite: Promise<boolean> | undefined
function saveOrder(now = false) {
  clearTimeout(orderTimer)
  const run = () => {
    orderTimer = undefined
    const order = items.value.map((i) => i.kind === 'photo'
      ? { kind: 'photo' as const, id: i.photo.id }
      : { kind: 'chapter' as const, id: i.chapter.id })
    orderWrite = Promise.resolve(orderWrite).then(async () => {
      try {
        await api.saveOrder(rideId, order)
        return true
      } catch (e) {
        fail(e)
        return false
      }
    })
    return orderWrite
  }
  if (now) return run()
  orderTimer = setTimeout(run, 400)
}

function move(index: number, delta: number) {
  const j = index + delta
  if (j < 0 || j >= items.value.length) return
  const arr = items.value
  ;[arr[index], arr[j]] = [arr[j]!, arr[index]!]
  saveOrder()
}

/** Photos in capture order; each chapter stays in front of the photo it introduces. */
function sortByTime() {
  const groups: { t: number; items: Item[] }[] = []
  let pending: Item[] = []
  for (const it of items.value) {
    if (it.kind === 'chapter') pending.push(it)
    else {
      groups.push({ t: it.photo.takenAt ?? Number.MAX_SAFE_INTEGER, items: [...pending, it] })
      pending = []
    }
  }
  groups.sort((a, b) => a.t - b.t)
  items.value = [...groups.flatMap((g) => g.items), ...pending]
  saveOrder()
}

// drag & drop
const dragFrom = ref<number | null>(null)
const dragOver = ref<number | null>(null)
function onDrop(to: number) {
  const from = dragFrom.value
  dragFrom.value = dragOver.value = null
  if (from == null || from === to) return
  const [it] = items.value.splice(from, 1)
  items.value.splice(from < to ? to - 1 : to, 0, it!)
  saveOrder()
}

// ---- uploads ---------------------------------------------------------------------------------
const uploader = useUploader({
  rideId: () => rideId,
  existing: () => photos.value,
  onPhoto(p, isNew) {
    if (isNew) {
      const at = insertIndexByTime(
        items.value.map((i) => (i.kind === 'photo' ? { kind: 'photo' as const, takenAt: i.photo.takenAt } : { kind: 'chapter' as const })),
        p.takenAt,
      )
      items.value.splice(at, 0, { kind: 'photo', photo: p })
      saveOrder()
    } else {
      const it = items.value.find((i) => i.kind === 'photo' && i.photo.id === p.id)
      if (it && it.kind === 'photo') it.photo = p
    }
  },
  async onIdle() {
    await saveOrder(true)
    if (ride.value && !ride.value.coverPhotoId) {
      const first = photos.value.find((p) => p.variants.length && !p.hidden)
      if (first) ride.value = await api.updateRide(rideId, { coverPhotoId: first.id }).catch(() => ride.value!)
    }
  },
})
const dropping = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length) uploader.add(input.files)
  input.value = ''
}
function onDropFiles(e: DragEvent) {
  dropping.value = false
  if (e.dataTransfer?.files.length) uploader.add(e.dataTransfer.files)
}
const statusLabel: Record<UploadItem['status'], string> = { queued: 'Queued', processing: 'Reading EXIF · resizing', uploading: 'Uploading', done: 'Done', error: 'Failed' }

// ---- photo edits -----------------------------------------------------------------------------
async function patchPhoto(p: Photo, patch: Parameters<typeof api.updatePhoto>[1]) {
  try {
    const updated = await api.updatePhoto(p.id, patch)
    Object.assign(p, updated)
  } catch (e) {
    fail(e)
  }
}
async function setCover(p: Photo) {
  try {
    ride.value = await api.updateRide(rideId, { coverPhotoId: p.id })
    flash('Cover set')
  } catch (e) {
    fail(e)
  }
}
async function removePhoto(i: number, p: Photo) {
  if (!confirm('Delete this photo? The files are removed from storage.')) return
  try {
    await api.deletePhoto(p.id)
    items.value.splice(i, 1)
    if (ride.value?.coverPhotoId === p.id) ride.value.coverPhotoId = null
  } catch (e) {
    fail(e)
  }
}

// placing photos on the map
const placingId = ref<string | null>(null)
const selectedId = ref<string | null>(null)
async function onPick(p: LatLng) {
  const photo = photos.value.find((x) => x.id === placingId.value)
  placingId.value = null
  if (photo) {
    await patchPhoto(photo, { location: { lat: p.lat, lng: p.lng } })
    flash('Location set')
  }
}
function onSelect(id: string) {
  selectedId.value = id
  document.getElementById(`item-p:${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

// ---- chapters --------------------------------------------------------------------------------
async function addChapter(at: number) {
  try {
    const c = await api.createChapter(rideId, { title: 'New chapter' })
    items.value.splice(at, 0, { kind: 'chapter', chapter: c })
    await saveOrder(true)
  } catch (e) {
    fail(e)
  }
}
async function saveChapter(c: Chapter) {
  if (!c.title.trim()) c.title = 'Untitled'
  await api.updateChapter(c.id, { title: c.title, body: c.body }).catch(fail)
}
async function removeChapter(i: number, c: Chapter) {
  try {
    await api.deleteChapter(c.id)
    items.value.splice(i, 1)
  } catch (e) {
    fail(e)
  }
}

// ---- route (GPX / KML / GeoJSON) ---------------------------------------------------------------
const trackError = ref<string | null>(null)
const trackBusy = ref(false)
async function onTrackFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  trackError.value = null
  trackBusy.value = true
  try {
    const pts = parseTrack(await file.text(), file.name)
    const stats = trackStats(pts) // from the full-resolution track
    const stored = simplifyTo(pts, 3000, 2)
    await api.saveTrack(rideId, { name: file.name, points: stored, stats })
    track.value = stored
    if (ride.value) Object.assign(ride.value, { trackName: file.name, trackStats: stats })
    flash(`Track loaded: ${pts.length} points, ${formatKm(stats.distanceKm)} km`)
  } catch (err) {
    trackError.value = err instanceof Error ? err.message : String(err)
  } finally {
    trackBusy.value = false
  }
}
async function removeTrack() {
  try {
    await api.deleteTrack(rideId)
    track.value = null
    if (ride.value) Object.assign(ride.value, { trackName: null, trackStats: null })
  } catch (e) {
    fail(e)
  }
}

// ---- map data --------------------------------------------------------------------------------
const located = computed(() => resolveLocations(photos.value.filter((p) => !p.hidden)))
const mapPoints = computed<EditorPoint[]>(() =>
  photos.value.flatMap((p) => {
    const l = located.value.get(p.id)
    return l ? [{ id: p.id, lat: l.lat, lng: l.lng, kind: l.source }] : []
  }),
)
const mapRoute = computed<LatLng[]>(() => (track.value?.length ? track.value : photoRoute(photos.value.filter((p) => !p.hidden), located.value)))

// ---- publish & share ---------------------------------------------------------------------------
const publishing = ref(false)
const preparingReview = ref(false)
const reviewDialog = ref<HTMLDialogElement | null>(null)
const reviewTarget = ref<Exclude<RideStatus, 'draft'>>('published')
const review = shallowRef<{ story: Story; shareVersion: string; visibility?: PublishVisibility; blob: Blob; url: string } | null>(null)
const showHiddenInReview = ref(false)
const reviewError = ref('')
const reviewPhotos = computed(() => (review.value?.story.items ?? []).filter((item): item is StoryPhoto => item.kind === 'photo'))
const reviewPoints = computed(() => reviewPhotos.value.flatMap((photo) => photo.lat != null && photo.lng != null
  ? [{ id: photo.id, lat: photo.lat, lng: photo.lng, interpolated: photo.locationSource === 'interpolated' }]
  : []))
const hiddenRoute = computed(() => review.value?.visibility?.hiddenRoute ?? [])
const hiddenPins = computed(() => review.value?.visibility?.hiddenPins ?? [])
const hiddenPhotoIds = computed(() => new Set(hiddenPins.value.map((point) => point.id)))
const hiddenReviewPhotos = computed(() => reviewPhotos.value.flatMap((photo, index) =>
  hiddenPhotoIds.value.has(photo.id) ? [{ photo, index }] : [],
))
const activeUploads = computed(() => uploader.items.some(({ status }) => status === 'queued' || status === 'processing' || status === 'uploading'))
const statusBusy = computed(() => publishing.value || preparingReview.value || activeUploads.value || trackBusy.value || savingDetails.value)
const ogVersion = ref(Date.now())
const shareUrl = computed(() => (ride.value ? `${location.origin}/r/${ride.value.slug}` : ''))
const embedCode = computed(() =>
  ride.value
    ? `<iframe src="${location.origin}/embed/${ride.value.slug}" title="${ride.value.title.replace(/"/g, '&quot;')}" width="100%" height="380" style="border:0;border-radius:24px;overflow:hidden" loading="lazy"></iframe>`
    : '',
)

async function lookupPlaces(snapshot?: Story) {
  if (!ride.value) return
  const story = snapshot ?? (await api.publishReview(rideId)).story
  const pts = story.route.flat()
  const located = story.items.filter((i) => i.kind === 'photo' && i.lat != null) as { lat: number; lng: number }[]
  const first = pts[0] ? { lat: pts[0][1], lng: pts[0][0] } : located[0]
  const lastV = pts[pts.length - 1]
  const last = lastV ? { lat: lastV[1], lng: lastV[0] } : located[located.length - 1]
  if (!first || !last) return flash('No visible route to look up')
  const [a, b] = [await placeName(first.lat, first.lng), await placeName(last.lat, last.lng)]
  if (a) form.startPlace = a
  if (b) form.endPlace = b
  ride.value = await api.updateRide(rideId, { startPlace: form.startPlace || null, endPlace: form.endPlace || null })
  flash(a || b ? `Places: ${a ?? '?'} → ${b ?? '?'}` : 'No place names found')
}

async function regenerateOg() {
  if (!ride.value) return
  const { story, shareVersion } = await api.publishReview(rideId)
  await api.uploadOg(rideId, await renderOgImage(story), shareVersion)
  ogVersion.value = Date.now()
}

function clearReview() {
  if (review.value) URL.revokeObjectURL(review.value.url)
  review.value = null
  showHiddenInReview.value = false
  reviewError.value = ''
}

async function openPublishReview(target: Exclude<RideStatus, 'draft'>) {
  const dialog = reviewDialog.value
  if (!ride.value || !dialog || statusBusy.value) return
  reviewTarget.value = target
  clearReview()
  dialog.showModal()
  preparingReview.value = true
  try {
    if (!(await saveDetails())) throw new Error('Save your ride details before reviewing.')
    let savedOrder = await orderWrite
    if (orderTimer || savedOrder === false) savedOrder = await saveOrder(true)
    if (savedOrder === false) throw new Error('Save your photo and chapter order before reviewing.')
    const { story, shareVersion, visibility } = await api.publishReview(rideId)
    const blob = await renderOgImage(story)
    if (dialog.open && dialog.isConnected) review.value = { story, shareVersion, visibility, blob, url: URL.createObjectURL(blob) }
  } catch (e) {
    if (dialog.open) reviewError.value = e instanceof Error ? e.message : String(e)
  } finally {
    preparingReview.value = false
  }
}

async function confirmPublish() {
  const reviewed = review.value
  if (!reviewed || statusBusy.value) return
  const status = reviewTarget.value
  publishing.value = true
  reviewError.value = ''
  try {
    const latest = await api.publishReview(rideId)
    if (latest.shareVersion !== reviewed.shareVersion ||
        JSON.stringify(latest.story) !== JSON.stringify(reviewed.story) ||
        JSON.stringify(latest.visibility) !== JSON.stringify(reviewed.visibility)) {
      clearReview()
      throw new Error('Your ride changed during the review. Close this window and review it again.')
    }
    if (!form.startPlace || !form.endPlace) await lookupPlaces(latest.story).catch(() => undefined)
    await api.uploadOg(rideId, reviewed.blob, reviewed.shareVersion)
    ogVersion.value = Date.now()
    ride.value = await api.updateRide(rideId, { status })
    reviewDialog.value?.close()
    flash(status === 'published' ? 'Published 🎉' : 'Unlisted: link-only')
  } catch (e) {
    reviewError.value = e instanceof Error ? e.message : String(e)
  } finally {
    publishing.value = false
  }
}

async function unpublish() {
  if (!ride.value || statusBusy.value) return
  publishing.value = true
  try {
    if (!(await saveDetails())) return
    ride.value = await api.updateRide(rideId, { status: 'draft' })
    flash('Back to draft')
  } catch (e) {
    fail(e)
  } finally {
    publishing.value = false
  }
}

async function deleteRide() {
  if (!ride.value || !confirm(`Delete "${ride.value.title}" with all photos? This cannot be undone.`)) return
  try {
    await api.deleteRide(rideId)
  } catch (e) {
    return fail(e) // stay on the editor so the error is visible and nothing looks deleted
  }
  await router.push('/admin')
}

const copied = ref<string | null>(null)
async function copy(text: string, what: string) {
  await navigator.clipboard.writeText(text).catch(() => undefined)
  copied.value = what
  setTimeout(() => (copied.value = null), 1600)
}

const sourceBadge = (p: Photo) => {
  const l = located.value.get(p.id)
  if (!l) return { text: p.hidden ? 'Hidden' : 'No location', cls: 'text-danger' }
  if (l.source === 'manual') return { text: 'Manual pin', cls: 'text-warn' }
  if (l.source === 'interpolated') return { text: '≈ By time', cls: 'text-muted' }
  return { text: 'GPS', cls: 'text-cyan' }
}

onMounted(load)
onBeforeUnmount(clearReview)
</script>

<template>
  <div class="min-h-dvh">
    <SiteHeader>
      <RouterLink to="/admin" class="btn btn-ghost btn-sm">My rides</RouterLink>
    </SiteHeader>

    <p v-if="loadError" class="card mx-auto mt-10 max-w-lg p-6 text-danger">{{ loadError }}</p>
    <main v-else-if="ride" class="mx-auto max-w-[1400px] px-4 pb-24 sm:px-8">
      <!-- title bar -->
      <div class="flex flex-wrap items-center justify-between gap-4 pb-6">
        <div class="min-w-0">
          <p class="eyebrow">Editing · <span :class="ride.status === 'published' ? 'text-ok' : ride.status === 'unlisted' ? 'text-warn' : ''">{{ ride.status }}</span></p>
          <h1 class="truncate font-display text-3xl font-bold tracking-tight sm:text-4xl">{{ ride.title }}</h1>
        </div>
        <div class="flex flex-wrap gap-2">
          <a :href="`/r/${ride.slug}`" target="_blank" class="btn btn-ghost btn-sm">{{ ride.status === 'draft' ? 'Preview' : 'View story' }} ↗</a>
          <button v-if="ride.status !== 'published'" type="button" class="btn btn-primary btn-sm" :disabled="statusBusy" @click="openPublishReview('published')">Review &amp; publish</button>
          <button v-if="ride.status !== 'unlisted'" type="button" class="btn btn-ghost btn-sm" :disabled="statusBusy" @click="openPublishReview('unlisted')">Review unlisted</button>
          <button v-if="ride.status !== 'draft'" type="button" class="btn btn-ghost btn-sm" :disabled="statusBusy" @click="unpublish">Unpublish</button>
        </div>
      </div>

      <dialog
        ref="reviewDialog"
        aria-labelledby="publish-review-title"
        class="card m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-4xl overflow-y-auto p-5 text-fg backdrop:bg-black/70 sm:p-6"
        @cancel="(event) => { if (publishing) event.preventDefault() }"
        @close="clearReview"
      >
        <h2 id="publish-review-title" class="font-display text-2xl font-bold">Review your ride</h2>
        <p class="mt-1 text-sm text-muted">{{ reviewTarget === 'published' ? 'Anyone will be able to find this ride.' : 'Anyone with the link will be able to view this ride.' }}</p>
        <p v-if="preparingReview" class="mt-4 text-sm text-muted" role="status">Preparing the route and share image…</p>
        <div v-if="review" class="mt-4 grid gap-5 md:grid-cols-2">
          <section aria-labelledby="public-map-title" class="min-w-0">
            <h3 id="public-map-title" class="font-semibold">Route and photo locations</h3>
            <p class="mt-1 text-sm text-muted">{{ reviewPoints.length }} of {{ reviewPhotos.length }} story photos appear on the map.</p>
            <p v-if="hiddenRoute.length || hiddenPins.length" class="mt-1 text-sm text-muted">
              Privacy zones hide {{ hiddenRoute.length }} route {{ hiddenRoute.length === 1 ? 'section' : 'sections' }}
              and {{ hiddenPins.length }} photo {{ hiddenPins.length === 1 ? 'location' : 'locations' }}.
            </p>
            <label v-if="hiddenRoute.length || hiddenPins.length" class="mt-2 flex items-center gap-2 text-sm">
              <input v-model="showHiddenInReview" type="checkbox" />
              Highlight hidden sections and locations
            </label>
            <p v-if="showHiddenInReview" class="mt-1 text-xs text-muted">Dashed lines and pink pin outlines are visible only in this editor.</p>
            <div v-if="review.story.route.length || reviewPoints.length || showHiddenInReview" class="mt-2 h-56 overflow-hidden rounded-xl border border-line sm:h-64">
              <StoryMap
                :key="String(showHiddenInReview)"
                :route="review.story.route" :total-km="review.story.totalKm" :points="reviewPoints" :active-id="null" :d="review.story.totalKm"
                :hidden-route="showHiddenInReview ? hiddenRoute : undefined"
                :hidden-points="showHiddenInReview ? hiddenPins : undefined"
              />
            </div>
            <p v-else class="mt-2 text-sm text-muted">This story has no visible route or photo locations.</p>
            <details v-if="hiddenReviewPhotos.length" class="mt-3 text-sm">
              <summary class="cursor-pointer font-medium">See photos with hidden locations</summary>
              <ul class="mt-2 space-y-1 text-muted">
                <li v-for="{ photo, index } in hiddenReviewPhotos" :key="photo.id" class="flex items-center gap-2">
                  <img :src="imgUrl(photo.id, photo.variants[0] ?? 480)" alt="" loading="lazy" class="size-9 rounded object-cover" />
                  <span>Photo {{ index + 1 }}<template v-if="photo.caption"> · {{ photo.caption }}</template></span>
                </li>
              </ul>
            </details>
          </section>
          <section aria-labelledby="share-preview-title" class="min-w-0">
            <h3 id="share-preview-title" class="font-semibold">Share image</h3>
            <img :src="review.url" alt="Share image with the ride title, stats and visible route" class="mt-2 w-full rounded-xl border border-line" />
          </section>
        </div>
        <p v-if="reviewError" class="mt-4 text-sm text-danger" role="alert">{{ reviewError }}</p>
        <div class="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" class="btn btn-ghost btn-sm" autofocus :disabled="publishing" @click="reviewDialog?.close()">Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" :disabled="!review || statusBusy" @click="confirmPublish">
            {{ publishing ? 'Saving…' : reviewTarget === 'published' ? 'Publish ride' : 'Share as unlisted' }}
          </button>
        </div>
      </dialog>

      <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
        <!-- ===== left column ===== -->
        <div class="flex min-w-0 flex-col gap-6">
          <!-- details -->
          <form class="card p-5" @submit.prevent="saveDetails">
            <p class="eyebrow mb-4">Details</p>
            <div class="grid gap-3 sm:grid-cols-2">
              <label class="text-sm text-muted sm:col-span-2">Title<input v-model="form.title" class="field mt-1" maxlength="120" required /></label>
              <label class="text-sm text-muted sm:col-span-2">Subtitle<input v-model="form.subtitle" class="field mt-1" maxlength="240" /></label>
              <label class="text-sm text-muted">Date<input v-model="form.date" type="date" class="field mt-1" required /></label>
              <label class="text-sm text-muted">Bike<input v-model="form.bike" class="field mt-1" maxlength="60" /></label>
              <label class="text-sm text-muted sm:col-span-2">Link<div class="mt-1 flex items-center gap-2"><span class="font-mono text-xs text-faint">/r/</span><input v-model="form.slug" class="field font-mono text-sm" maxlength="80" pattern="[a-z0-9][a-z0-9-]*[a-z0-9]" /></div></label>
              <label class="text-sm text-muted">Start place<input v-model="form.startPlace" class="field mt-1" maxlength="120" placeholder="Mohammadpur" /></label>
              <label class="text-sm text-muted">End place<input v-model="form.endPlace" class="field mt-1" maxlength="120" placeholder="Mawa" /></label>
            </div>
            <div class="mt-4 flex flex-wrap items-center gap-2">
              <button class="btn btn-primary btn-sm" :disabled="savingDetails">Save details</button>
              <button type="button" class="btn btn-ghost btn-sm" @click="lookupPlaces().catch(fail)">Look up places from route</button>
              <span class="text-xs text-faint">Place names: Nominatim · © OpenStreetMap contributors</span>
            </div>
          </form>

          <!-- upload -->
          <section
            class="card border-dashed p-5 transition-colors"
            :class="dropping ? 'border-[#5b8cff] bg-[#5b8cff]/10' : ''"
            @dragover.prevent="dropping = true"
            @dragleave="dropping = false"
            @drop.prevent="onDropFiles"
          >
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p class="eyebrow">Photos</p>
                <p class="mt-1 text-sm text-muted">Drop photos here or pick them from your camera roll. EXIF (GPS, time, phone) is read in your browser, then every photo is resized to WebP and <strong class="text-fg">re-encoded without any metadata</strong> before upload.</p>
              </div>
              <button type="button" class="btn btn-primary btn-sm" @click="fileInput?.click()">Add photos</button>
              <input ref="fileInput" type="file" accept="image/*" multiple class="hidden" data-testid="photo-input" @change="onFiles" />
            </div>
            <ul v-if="uploader.items.length" class="mt-4 grid gap-2">
              <li v-for="u in uploader.items" :key="u.key" class="rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm">
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate">{{ u.name }}</span>
                  <span class="shrink-0 font-mono text-[0.6875rem] uppercase" :class="u.status === 'error' ? 'text-danger' : u.status === 'done' ? 'text-ok' : 'text-muted'">
                    {{ statusLabel[u.status] }}<template v-if="u.status === 'uploading'"> {{ Math.round(u.progress * 100) }}%</template>
                  </span>
                </div>
                <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-line">
                  <div class="bg-signal h-full transition-[width]" :style="{ width: `${Math.round(u.progress * 100)}%` }" />
                </div>
                <div v-if="u.status === 'error'" class="mt-1.5 flex items-center justify-between gap-2 text-xs text-danger">
                  <span>{{ u.error }}</span>
                  <button type="button" class="btn btn-ghost btn-sm" @click="uploader.retry(u)">Retry</button>
                </div>
              </li>
            </ul>
            <button v-if="uploader.items.some((u) => u.status === 'done')" type="button" class="mt-2 text-xs text-muted underline" @click="uploader.clearDone">Clear finished</button>
          </section>

          <!-- route -->
          <section class="card p-5">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p class="eyebrow">Route</p>
                <p v-if="track?.length && ride.trackStats" class="mt-1 text-sm">
                  <span class="font-mono">{{ ride.trackName }}</span> · {{ formatKm(ride.trackStats.distanceKm) }} km
                  <template v-if="ride.trackStats.durationMs"> · {{ formatDuration(ride.trackStats.durationMs) }}</template>
                  <template v-if="ride.trackStats.movingMs"> ({{ formatDuration(ride.trackStats.movingMs) }} moving)</template>
                  <template v-if="ride.trackStats.elevationGainM != null"> · +{{ ride.trackStats.elevationGainM }} m</template>
                </p>
                <p v-else class="mt-1 text-sm text-muted">No track: the route joins photo locations in time order (straight, smoothed lines; labelled as approximate). Upload a GPX, KML or GeoJSON from your phone or tracker for the exact route.</p>
              </div>
              <div class="flex gap-2">
                <label class="btn btn-ghost btn-sm" :class="trackBusy ? 'opacity-50' : ''">
                  {{ track?.length ? 'Replace' : 'Upload track' }}
                  <input type="file" accept=".gpx,.kml,.geojson,.json,application/gpx+xml,application/vnd.google-earth.kml+xml,application/geo+json" class="hidden" data-testid="track-input" @change="onTrackFile" />
                </label>
                <button v-if="track?.length" type="button" class="btn btn-danger btn-sm" @click="removeTrack">Remove</button>
              </div>
            </div>
            <p v-if="trackError" class="mt-2 text-sm text-danger">{{ trackError }}</p>
          </section>

          <!-- story items -->
          <section>
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <p class="eyebrow">Story · {{ photos.length }} photos</p>
              <div class="flex gap-2">
                <button type="button" class="btn btn-ghost btn-sm" @click="sortByTime">Sort by time</button>
                <button type="button" class="btn btn-ghost btn-sm" @click="addChapter(0)">+ Chapter at top</button>
              </div>
            </div>
            <p v-if="!items.length" class="card p-8 text-center text-muted">Upload photos to start the story.</p>
            <ol class="grid gap-3">
              <li
                v-for="(it, i) in items"
                :id="`item-${itemKey(it)}`"
                :key="itemKey(it)"
                class="card overflow-hidden transition-shadow"
                :class="[dragOver === i ? 'ring-2 ring-[#5b8cff]' : '', it.kind === 'photo' && selectedId === it.photo.id ? 'ring-2 ring-[#22d3ee]' : '', it.kind === 'photo' && it.photo.hidden ? 'opacity-55' : '']"
                @dragover.prevent="dragOver = i"
                @drop.prevent="onDrop(i)"
              >
                <!-- photo -->
                <div v-if="it.kind === 'photo'" class="flex flex-col gap-3 p-3 sm:flex-row">
                  <div class="relative w-full shrink-0 sm:w-44">
                    <div
                      class="aspect-[4/3] overflow-hidden rounded-xl bg-surface-2 bg-cover bg-center"
                      :style="it.photo.blur ? { backgroundImage: `url(${it.photo.blur})` } : {}"
                    >
                      <img v-if="it.photo.variants.length" :src="imgUrl(it.photo.id, 480)" alt="" class="size-full object-cover" loading="lazy" />
                    </div>
                    <span v-if="ride.coverPhotoId === it.photo.id" class="bg-signal absolute top-2 left-2 rounded-full px-2 py-0.5 font-mono text-[0.625rem] font-semibold text-white uppercase">Cover</span>
                    <span v-if="it.photo.variants.length < 2" class="absolute right-2 bottom-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[0.625rem] text-amber-200 uppercase">Incomplete upload</span>
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.6875rem] uppercase">
                      <span class="cursor-grab text-faint select-none" draggable="true" title="Drag to reorder" @dragstart="dragFrom = i" @dragend="dragFrom = dragOver = null">⠿ drag</span>
                      <span class="text-muted">{{ it.photo.takenAt ? formatClock(it.photo.takenAt) : 'no time' }}<template v-if="it.photo.timeSource === 'file'"> (file)</template></span>
                      <span :class="sourceBadge(it.photo).cls">{{ sourceBadge(it.photo).text }}</span>
                      <span v-if="it.photo.camera" class="truncate text-faint normal-case">{{ it.photo.camera }}</span>
                    </div>
                    <textarea
                      v-model="it.photo.caption"
                      rows="2"
                      class="field mt-2 !rounded-xl !px-3 !py-2 text-sm"
                      placeholder="Caption: **bold**, *italic*, [link](https://…)"
                      maxlength="2000"
                      :aria-label="`Caption for photo ${i + 1}`"
                      @change="patchPhoto(it.photo, { caption: it.photo.caption })"
                    />
                    <div class="mt-2 flex flex-wrap gap-1.5">
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" :aria-pressed="it.photo.highlight" :class="it.photo.highlight ? '!border-[#22d3ee] text-cyan' : ''" @click="patchPhoto(it.photo, { highlight: !it.photo.highlight })">★ Highlight</button>
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" :aria-pressed="it.photo.hidden" @click="patchPhoto(it.photo, { hidden: !it.photo.hidden })">{{ it.photo.hidden ? 'Show' : 'Hide' }}</button>
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" :disabled="ride.coverPhotoId === it.photo.id" @click="setCover(it.photo)">Set cover</button>
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" :class="placingId === it.photo.id ? '!border-[#f59e0b] text-warn' : ''" @click="placingId = placingId === it.photo.id ? null : it.photo.id">
                        {{ placingId === it.photo.id ? 'Click the map…' : 'Place on map' }}
                      </button>
                      <button v-if="it.photo.locationSource === 'manual'" type="button" class="btn btn-ghost btn-sm !px-2.5" @click="patchPhoto(it.photo, { location: null })">Clear pin</button>
                      <span class="flex-1" />
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" aria-label="Move up" :disabled="i === 0" @click="move(i, -1)">↑</button>
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" aria-label="Move down" :disabled="i === items.length - 1" @click="move(i, 1)">↓</button>
                      <button type="button" class="btn btn-ghost btn-sm !px-2.5" title="Add a chapter after this photo" @click="addChapter(i + 1)">+ Chapter</button>
                      <button type="button" class="btn btn-danger btn-sm !px-2.5" aria-label="Delete photo" @click="removePhoto(i, it.photo)">✕</button>
                    </div>
                  </div>
                </div>

                <!-- chapter -->
                <div v-else class="border-l-4 border-[#7c6cff] p-4">
                  <div class="flex items-center gap-2">
                    <span class="cursor-grab font-mono text-[0.6875rem] text-faint uppercase select-none" draggable="true" @dragstart="dragFrom = i" @dragend="dragFrom = dragOver = null">⠿ Chapter</span>
                    <span class="flex-1" />
                    <button type="button" class="btn btn-ghost btn-sm !px-2.5" aria-label="Move up" :disabled="i === 0" @click="move(i, -1)">↑</button>
                    <button type="button" class="btn btn-ghost btn-sm !px-2.5" aria-label="Move down" :disabled="i === items.length - 1" @click="move(i, 1)">↓</button>
                    <button type="button" class="btn btn-danger btn-sm !px-2.5" aria-label="Delete chapter" @click="removeChapter(i, it.chapter)">✕</button>
                  </div>
                  <input v-model="it.chapter.title" class="field mt-2 !rounded-xl !px-3 !py-2 font-display text-lg font-bold" maxlength="160" aria-label="Chapter title" @change="saveChapter(it.chapter)" />
                  <textarea v-model="it.chapter.body" rows="2" class="field mt-2 !rounded-xl !px-3 !py-2 text-sm" placeholder="A few lines (Markdown-lite)" maxlength="4000" aria-label="Chapter text" @change="saveChapter(it.chapter)" />
                  <div v-if="it.chapter.body" class="prose-lite mt-2 text-sm text-muted" v-html="renderMarkdownLite(it.chapter.body)" />
                </div>
              </li>
            </ol>
          </section>
        </div>

        <!-- ===== right column ===== -->
        <aside class="flex min-w-0 flex-col gap-6 lg:sticky lg:top-4 lg:h-fit">
          <section class="card overflow-hidden">
            <div class="flex items-center justify-between px-4 pt-3 pb-2">
              <p class="eyebrow">Map</p>
              <p class="font-mono text-[0.625rem] text-faint">
                <span class="text-cyan">●</span> GPS <span class="text-warn">●</span> manual <span class="text-muted">●</span> by time <span class="text-[#fb7185]">◌</span> privacy
              </p>
            </div>
            <div class="relative h-[360px] lg:h-[46vh]">
              <EditorMap :route="mapRoute" :points="mapPoints" :zones="privacy?.enabled ? privacy.zones : []" :selected-id="selectedId" :picking="!!placingId" @pick="onPick" @select="onSelect" />
              <div v-if="placingId" class="pointer-events-none absolute top-3 left-3 rounded-full bg-[#f59e0b] px-3 py-1.5 font-mono text-[0.6875rem] tracking-[0.1em] text-black uppercase">Click to place the photo</div>
            </div>
            <p class="px-4 py-2 text-xs text-faint">Privacy zones are applied on the public page only; you see everything here.</p>
          </section>

          <section class="card p-5">
            <p class="eyebrow">Share</p>
            <img v-if="ride.ogKey" :key="ogVersion" :src="`/og/${ride.slug}.jpg?v=${ogVersion}`" alt="Share image preview" class="mt-3 w-full rounded-xl border border-line" />
            <p v-else class="mt-2 text-sm text-muted">The share image (cover + title + stats + route) is rendered when you publish.</p>
            <div class="mt-3 flex flex-wrap gap-2">
              <button type="button" class="btn btn-ghost btn-sm" @click="regenerateOg().then(() => flash('Share image updated')).catch(fail)">{{ ride.ogKey ? 'Regenerate' : 'Generate' }} share image</button>
              <button type="button" class="btn btn-ghost btn-sm" @click="copy(shareUrl, 'link')">{{ copied === 'link' ? 'Copied' : 'Copy link' }}</button>
              <button type="button" class="btn btn-ghost btn-sm" @click="copy(embedCode, 'embed')">{{ copied === 'embed' ? 'Copied' : 'Copy embed' }}</button>
            </div>
            <pre class="mt-3 overflow-x-auto rounded-xl bg-surface-2 p-3 font-mono text-[0.6875rem] whitespace-pre-wrap text-muted">{{ embedCode }}</pre>
          </section>

          <button type="button" class="btn btn-danger btn-sm self-start" @click="deleteRide">Delete ride</button>
        </aside>
      </div>
    </main>
    <div v-else class="py-24 text-center"><span class="eyebrow">Loading…</span></div>

    <div v-if="toast" class="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-line bg-raised px-4 py-2 text-sm shadow-xl" role="status">{{ toast }}</div>
  </div>
</template>
