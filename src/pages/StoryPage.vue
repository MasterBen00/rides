<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { formatClock, formatDate, formatDuration, formatKm } from '../../shared/format'
import { renderMarkdownLite } from '../../shared/markdown'
import type { Story, StoryItem, StoryPhoto } from '../../shared/types'
import ElevationProfile from '../components/ElevationProfile.vue'
import Lightbox from '../components/Lightbox.vue'
import RideImage from '../components/RideImage.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import StoryMap, { type MapPoint } from '../components/StoryMap.vue'
import { api, ApiError } from '../lib/api'
import { prefersReducedMotion } from '../lib/map'
import NotFound from './NotFound.vue'

const route = useRoute()
const demo = route.name === 'demo'
const story = ref<Story | null>(null)
const notFound = ref(false)
const error = ref<string | null>(null)

async function load() {
  try {
    story.value = demo ? (await import('../lib/sample')).sampleStory() : await api.story(String(route.params.slug))
    document.title = `${story.value.ride.title} · Rides`
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else error.value = e instanceof Error ? e.message : String(e)
  }
}

// ---- derived --------------------------------------------------------------------------------
const items = computed<StoryItem[]>(() => story.value?.items ?? [])
const chapters = computed(() => items.value.flatMap((item, index) => item.kind === 'chapter' ? [{ item, index }] : []))
const photos = computed(() => items.value.filter((i): i is StoryPhoto => i.kind === 'photo'))
const mapPoints = computed<MapPoint[]>(() =>
  photos.value.filter((p) => p.lat != null && p.lng != null).map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, interpolated: p.locationSource === 'interpolated' })),
)
const hasMap = computed(() => !!story.value && (story.value.route.length > 0 || mapPoints.value.length > 0))
const chapterNo = (id: string) => items.value.filter((i) => i.kind === 'chapter').findIndex((c) => c.id === id) + 1

function openChapter(index: number) {
  scrollToItem(index)
  itemEls.value[index]?.querySelector('h2')?.focus({ preventScroll: true })
}

const stats = computed(() => {
  const s = story.value?.stats
  if (!s) return []
  const out: { label: string; value: string; unit?: string; note?: string }[] = [
    { label: 'Distance', value: formatKm(s.distanceKm), unit: 'km', note: s.distanceSource === 'track' ? 'GPS track' : s.distanceSource === 'photos' ? 'between photos' : undefined },
  ]
  if (s.durationMs) out.push({ label: 'Duration', value: formatDuration(s.durationMs) })
  if (s.movingMs) out.push({ label: 'Moving time', value: formatDuration(s.movingMs) })
  if (s.maxEleM != null) out.push({ label: 'Max altitude', value: String(s.maxEleM), unit: 'm' })
  if (s.elevationGainM) out.push({ label: 'Elevation gain', value: String(s.elevationGainM), unit: 'm' })
  if (s.stopCount != null) out.push({ label: 'Stops', value: String(s.stopCount) })
  out.push({ label: 'Photos', value: String(s.photoCount) })
  return out
})

const routeNote = computed(() => {
  const s = story.value
  if (!s) return ''
  const parts: string[] = []
  if (demo) return 'Illustrated sample with a simulated GPS track.'
  if (s.routeKind === 'track') parts.push('Route from a recorded GPS track.')
  else if (s.routeKind === 'photos') parts.push('Approximate route: photo locations joined in time order with smoothed straight lines, not snapped to roads.')
  if (s.privacyTrimmed) parts.push('Parts near private places are hidden.')
  return parts.join(' ')
})

// ---- scroll-driven state ----------------------------------------------------------------------
const itemEls = ref<HTMLElement[]>([])
const mapBox = ref<HTMLElement | null>(null)
const heroImg = ref<HTMLElement | null>(null)
const activeIndex = ref(-1)
const progressD = ref(0)
const finished = ref(false)
const isDesktop = ref(false)

const activeItem = computed(() => (activeIndex.value >= 0 ? items.value[activeIndex.value] : undefined))
const activeId = computed(() => {
  const it = activeItem.value
  if (finished.value || !it) return null
  if (it.kind === 'photo' && it.lat != null) return it.id
  return `at:${it.id}`
})

let raf = 0
function onScroll() {
  cancelAnimationFrame(raf)
  raf = requestAnimationFrame(measure)
}

function measure() {
  const s = story.value
  if (!s) return
  const vh = window.innerHeight
  // hero parallax
  if (heroImg.value && !prefersReducedMotion()) {
    const y = Math.min(window.scrollY, vh)
    heroImg.value.style.transform = `translate3d(0, ${y * 0.35}px, 0) scale(${1.06 + y / vh / 20})`
  }
  // the reading line: middle of the viewport, or the middle of the part below the mini map on phones
  const mapH = !isDesktop.value && mapBox.value ? mapBox.value.getBoundingClientRect().height : 0
  const anchor = mapH + (vh - mapH) * 0.5
  const els = itemEls.value
  let idx = -1
  for (let i = 0; i < els.length; i++) {
    if (els[i]!.getBoundingClientRect().top <= anchor) idx = i
    else break
  }
  activeIndex.value = idx
  const its = s.items
  if (idx < 0) {
    progressD.value = 0
    finished.value = false
    return
  }
  const top = els[idx]!.getBoundingClientRect().top
  const next = els[idx + 1]
  const d0 = its[idx]!.d
  if (next) {
    const nTop = next.getBoundingClientRect().top
    const f = Math.max(0, Math.min(1, (anchor - top) / Math.max(1, nTop - top)))
    progressD.value = d0 + (its[idx + 1]!.d - d0) * f
    finished.value = false
  } else {
    const bottom = els[idx]!.getBoundingClientRect().bottom
    const f = Math.max(0, Math.min(1, (anchor - top) / Math.max(1, bottom - top)))
    progressD.value = d0 + (s.totalKm - d0) * f
    finished.value = bottom < anchor * 0.6
  }
}

function seek(d: number) {
  const its = items.value
  let best = 0
  its.forEach((it, i) => {
    if (Math.abs(it.d - d) < Math.abs(its[best]!.d - d)) best = i
  })
  scrollToItem(best)
}

function scrollToItem(i: number, instant = false) {
  const el = itemEls.value[i]
  if (!el) return
  const mapH = !isDesktop.value && mapBox.value ? mapBox.value.getBoundingClientRect().height : 0
  const y = el.getBoundingClientRect().top + window.scrollY - mapH - 24
  window.scrollTo({ top: y, behavior: instant || prefersReducedMotion() ? 'auto' : 'smooth' })
}

function selectPhoto(id: string) {
  const i = items.value.findIndex((it) => it.id === id)
  if (i >= 0) scrollToItem(i)
}

// ---- lightbox --------------------------------------------------------------------------------
const lightbox = ref<number | null>(null)
const openPhoto = (id: string) => (lightbox.value = photos.value.findIndex((p) => p.id === id))

// ---- share -----------------------------------------------------------------------------------
const shareUrl = computed(() => demo ? location.origin + '/demo' : (story.value ? `${location.origin}/r/${story.value.ride.slug}` : ''))
const chapterUrl = (id: string) => `${shareUrl.value}?chapter=${encodeURIComponent(id)}`
const chapterCopyFailed = ref<string | null>(null)
const embedCode = computed(() =>
  story.value
    ? `<iframe src="${location.origin}/embed/${story.value.ride.slug}" title="${story.value.ride.title.replace(/"/g, '&quot;')}" width="100%" height="380" style="border:0;border-radius:24px;overflow:hidden" loading="lazy"></iframe>`
    : '',
)
const copied = ref<string | null>(null)
async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    copied.value = what
    setTimeout(() => (copied.value = null), 1800)
    return true
  } catch {
    copied.value = null
    return false
  }
}

async function copyChapter(id: string) {
  chapterCopyFailed.value = await copy(chapterUrl(id), `chapter-${id}`) ? null : id
}

let mq: MediaQueryList | null = null
let unmounted = false
const onMq = () => {
  isDesktop.value = !!mq?.matches
  onScroll()
}

onMounted(async () => {
  mq = matchMedia('(min-width: 1024px)')
  isDesktop.value = mq.matches
  mq.addEventListener('change', onMq)
  await load()
  await nextTick()
  // left the page while the story was loading: don't attach listeners nobody will remove
  if (unmounted) return
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll)
  const linkedChapter = chapters.value.find(({ item }) => item.id === route.query.chapter)
  if (linkedChapter) scrollToItem(linkedChapter.index, true)
  measure()
})
onBeforeUnmount(() => {
  unmounted = true
  cancelAnimationFrame(raf)
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('resize', onScroll)
  mq?.removeEventListener('change', onMq)
})
watch(() => route.params.slug, () => location.reload())
</script>

<template>
  <NotFound v-if="notFound" />
  <div v-else-if="error" class="grid min-h-dvh place-items-center p-6 text-center text-muted">Couldn't load this ride: {{ error }}</div>
  <div v-else-if="!story" class="grid min-h-dvh place-items-center">
    <span class="eyebrow animate-pulse">Loading ride…</span>
  </div>
  <div v-else>
    <!-- ============ HERO ============ -->
    <section class="relative h-[100svh] min-h-[740px] sm:min-h-[650px] overflow-hidden bg-[#05060a] text-white">
      <div ref="heroImg" class="absolute inset-0 will-change-transform" style="transform: scale(1.06)">
        <RideImage
          v-if="story.ride.cover"
          :id="story.ride.cover.id"
          :variants="story.ride.cover.variants"
          :width="story.ride.cover.width"
          :height="story.ride.cover.height"
          :blur="story.ride.cover.blur"
          :alt="`Cover photo of ${story.ride.title}`"
          eager
          cover
        />
        <div v-else class="bg-signal size-full opacity-40" />
      </div>
      <div class="absolute inset-0 bg-gradient-to-t from-[#05060a] via-[#05060a]/35 to-[#05060a]/40" />
      <div class="absolute inset-0 bg-gradient-to-r from-[#05060a]/70 via-transparent to-transparent" />
      <SiteHeader overlay>
        <RouterLink to="/" class="btn btn-sm border border-white/15 bg-white/10 text-white backdrop-blur hover:bg-white/20">All rides</RouterLink>
      </SiteHeader>

      <div class="absolute inset-x-0 bottom-0 z-10 mx-auto max-w-6xl px-4 pb-14 sm:px-8 sm:pb-20">
        <p v-if="demo" class="mb-4 font-mono text-xs tracking-widest text-white uppercase">Illustrated sample · Simulated route</p>
        <div v-else-if="story.ride.status !== 'published'" class="mb-4 inline-flex items-center gap-2 rounded-full border border-amber-300/40 bg-amber-300/15 px-3 py-1 font-mono text-[0.6875rem] tracking-[0.14em] text-amber-200 uppercase">
          {{ story.ride.status === 'draft' ? 'Draft preview: only you can see this' : 'Unlisted: only people with the link' }}
        </div>
        <p class="rise font-mono text-xs tracking-[0.18em] text-white/75 uppercase">
          {{ formatDate(story.ride.date) }} · {{ demo ? 'Dhaka to Mawa' : story.ride.bike }}
        </p>
        <h1 class="rise mt-4 max-w-4xl font-display text-[clamp(2.75rem,8vw,7rem)] leading-[0.92] font-bold tracking-[-0.03em] text-balance" style="animation-delay: 80ms">
          {{ story.ride.title }}
        </h1>
        <p v-if="story.ride.subtitle" class="rise mt-5 max-w-2xl text-lg text-white/80 sm:text-xl" style="animation-delay: 160ms">{{ story.ride.subtitle }}</p>
        <p v-if="story.ride.rider" class="rise mt-4 text-white/75" style="animation-delay: 200ms">
          by <RouterLink :to="`/u/${story.ride.rider.handle}`" class="font-medium text-white underline decoration-white/40 underline-offset-4 hover:decoration-white">{{ story.ride.rider.name }}</RouterLink>
        </p>
        <div class="rise mt-8 flex flex-wrap items-end gap-x-10 gap-y-4" style="animation-delay: 240ms">
          <div v-for="s in stats.slice(0, 4)" :key="s.label">
            <div class="font-display text-3xl font-bold sm:text-4xl">
              {{ s.value }}<span v-if="s.unit" class="ml-1 text-lg font-medium text-white/70">{{ s.unit }}</span>
            </div>
            <div class="mt-1 font-mono text-[0.625rem] tracking-[0.16em] text-white/60 uppercase">{{ s.label }}</div>
          </div>
        </div>
        <p v-if="story.ride.startPlace && story.ride.endPlace" class="rise mt-6 font-mono text-xs tracking-[0.12em] text-white/70 uppercase" style="animation-delay: 300ms">
          {{ story.ride.startPlace }} <span class="text-gradient">→</span> {{ story.ride.endPlace }}
        </p>
      </div>
      <div class="absolute bottom-5 left-1/2 z-10 -translate-x-1/2 font-mono text-[0.625rem] tracking-[0.2em] text-white/55 uppercase">
        <span class="inline-block animate-bounce motion-reduce:animate-none">Scroll ↓</span>
      </div>
    </section>

    <!-- ============ STATS ============ -->
    <section class="relative z-10 border-b border-line bg-ink">
      <div class="mx-auto grid max-w-6xl grid-cols-2 gap-px overflow-hidden px-4 py-10 sm:grid-cols-4 sm:px-8 lg:grid-cols-7">
        <div v-for="s in stats" :key="s.label" class="py-3 pr-4">
          <div class="eyebrow">{{ s.label }}</div>
          <div class="mt-2 font-display text-2xl font-bold">
            {{ s.value }}<span v-if="s.unit" class="ml-1 text-sm font-medium text-muted">{{ s.unit }}</span>
          </div>
          <div v-if="s.note" class="mt-0.5 font-mono text-[0.625rem] text-faint">{{ s.note }}</div>
        </div>
      </div>
      <p v-if="routeNote" class="mx-auto max-w-6xl px-4 pb-8 text-xs text-faint sm:px-8">{{ routeNote }}</p>
      <nav v-if="chapters.length" aria-label="Ride chapters" class="mx-auto max-w-6xl px-4 pb-8 sm:px-8">
        <h2 class="eyebrow mb-3">Ride chapters</h2>
        <ol class="flex flex-wrap gap-2">
          <li v-for="({ item, index }, number) in chapters" :key="item.id" class="max-w-full">
            <button type="button" class="btn btn-sm h-auto whitespace-normal text-left" @click="openChapter(index)">
              {{ number + 1 }}. {{ item.title }}
            </button>
          </li>
        </ol>
      </nav>
    </section>

    <!-- ============ STORY ============ -->
    <section class="relative z-10 bg-ink lg:grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <!-- sticky map: right column on desktop, mini map on top on phones -->
      <div
        v-if="hasMap"
        ref="mapBox"
        class="sticky top-0 z-20 h-[38svh] border-b border-line lg:order-2 lg:h-[100svh] lg:self-start lg:border-b-0 lg:border-l"
      >
        <StoryMap
          :route="story.route"
          :total-km="story.totalKm"
          :points="mapPoints"
          :active-id="activeId"
          :d="progressD"
          :follow-zoom="isDesktop ? 12.5 : 11.5"
          @select="selectPhoto"
        />
        <div
          v-if="story.elevation.length"
          class="absolute inset-x-3 bottom-3 hidden rounded-2xl border border-line bg-surface/85 px-4 py-3 backdrop-blur-md sm:block lg:inset-x-6 lg:bottom-8"
        >
          <ElevationProfile :elevation="story.elevation" :d="progressD" :total-km="story.totalKm" @seek="seek" />
        </div>
        <div class="pointer-events-none absolute top-3 left-3 rounded-full border border-line bg-surface/85 px-3 py-1.5 font-mono text-[0.6875rem] tracking-[0.12em] backdrop-blur-md lg:top-6 lg:left-6">
          <span class="text-gradient font-semibold">{{ formatKm(progressD) }}</span>
          <span class="text-muted"> / {{ formatKm(story.totalKm) }} km</span>
        </div>
      </div>

      <div class="px-4 pt-10 pb-[30vh] sm:px-8 lg:order-1 lg:px-14 lg:pt-[20vh]">
        <template v-for="(it, i) in items" :key="it.id">
          <!-- chapter -->
          <div
            v-if="it.kind === 'chapter'"
            :ref="(el) => (itemEls[i] = el as HTMLElement)"
            class="flex min-h-[55svh] flex-col justify-center py-16 transition-opacity duration-500"
            :class="activeIndex === i ? 'opacity-100' : 'opacity-60'"
          >
            <p class="eyebrow">Chapter {{ chapterNo(it.id) }}</p>
            <h2 tabindex="-1" class="mt-3 font-display text-[clamp(2.25rem,5vw,4rem)] leading-[0.98] font-bold tracking-[-0.02em] text-balance">{{ it.title }}</h2>
            <div v-if="it.body" class="prose-lite mt-5 max-w-xl text-lg leading-relaxed text-muted" v-html="renderMarkdownLite(it.body)" />
            <div class="bg-signal mt-8 h-1 w-16 rounded-full" />
            <div v-if="story.ride.status !== 'draft'" class="mt-5 flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-sm" @click="copyChapter(it.id)">Copy chapter link</button>
              <span v-if="copied === `chapter-${it.id}`" role="status" class="text-sm text-muted">Chapter link copied</span>
              <a v-if="chapterCopyFailed === it.id" :href="chapterUrl(it.id)" class="text-sm underline">Open chapter permalink</a>
            </div>
          </div>

          <!-- photo -->
          <figure
            v-else
            :ref="(el) => (itemEls[i] = el as HTMLElement)"
            class="mb-[16vh] transition-[opacity,transform] duration-700 motion-reduce:transition-none lg:mb-[24vh]"
            :class="[activeIndex === i ? 'opacity-100' : 'opacity-55 lg:scale-[0.985]', it.highlight ? 'lg:-mx-6' : '']"
          >
            <button
              type="button"
              class="group block w-full overflow-hidden text-left"
              :class="it.highlight ? 'rounded-[28px] shadow-[0_40px_120px_-40px_rgb(91_140_255/0.55)]' : 'rounded-[22px]'"
              :aria-label="`Open photo ${photos.indexOf(it) + 1} in viewer`"
              @click="openPhoto(it.id)"
            >
              <RideImage
                :id="it.id"
                :variants="it.variants"
                :width="it.width"
                :height="it.height"
                :blur="it.blur"
                :alt="it.caption ? it.caption.replace(/[*_`\[\]]/g, '').slice(0, 140) : `Photo from ${story.ride.title}`"
                sizes="(min-width: 1024px) 52vw, 100vw"
                class="transition-transform duration-700 group-hover:scale-[1.015] motion-reduce:transition-none"
              />
            </button>
            <figcaption class="mt-4 flex flex-col gap-2">
              <div v-if="it.caption" class="prose-lite leading-relaxed" :class="it.highlight ? 'font-display text-2xl font-semibold tracking-tight' : 'text-[1.0625rem]'" v-html="renderMarkdownLite(it.caption)" />
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.6875rem] tracking-[0.1em] text-faint uppercase">
                <span v-if="it.takenAt">{{ formatClock(it.takenAt) }}</span>
                <span>{{ formatKm(it.d) }} km</span>
                <span v-if="it.highlight" class="text-gradient font-semibold">Highlight</span>
                <span v-if="it.locationSource === 'interpolated'" title="This photo had no GPS; its position is estimated from neighbouring photos">≈ estimated location</span>
              </div>
            </figcaption>
          </figure>
        </template>
        <p v-if="!items.length" class="py-24 text-center text-muted">No photos yet.</p>
      </div>
    </section>

    <!-- ============ END ============ -->
    <section class="relative z-10 border-t border-line bg-ink px-4 py-24 sm:px-8">
      <div class="mx-auto max-w-3xl text-center">
        <p class="eyebrow">End of the ride</p>
        <h2 class="mt-4 font-display text-5xl font-bold tracking-tight sm:text-6xl">
          <span class="text-gradient">{{ formatKm(story.stats.distanceKm) }} km</span>
          {{ demo ? 'to the river.' : 'on the ' + story.ride.bike + '.' }}
        </h2>
        <p v-if="story.ride.startPlace && story.ride.endPlace" class="mt-4 text-muted">{{ story.ride.startPlace }} → {{ story.ride.endPlace }}</p>
        <p v-if="story.ride.rider" class="mt-2 text-muted">
          A ride by <RouterLink :to="`/u/${story.ride.rider.handle}`" class="font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-signal">{{ story.ride.rider.name }}</RouterLink>
        </p>
        <div class="mt-10 flex flex-wrap justify-center gap-3">
          <button type="button" class="btn btn-primary" @click="copy(shareUrl, 'link')">{{ copied === 'link' ? 'Link copied' : 'Copy link' }}</button>
          <button v-if="!demo" type="button" class="btn btn-ghost" @click="copy(embedCode, 'embed')">{{ copied === 'embed' ? 'Embed code copied' : 'Copy embed code' }}</button>
          <RouterLink to="/" class="btn btn-ghost">All rides</RouterLink>
        </div>
        <details v-if="!demo" class="mx-auto mt-8 max-w-2xl text-left">
          <summary class="cursor-pointer text-center font-mono text-[0.6875rem] tracking-[0.14em] text-muted uppercase">Embed snippet</summary>
          <pre class="card mt-3 overflow-x-auto p-4 font-mono text-xs whitespace-pre-wrap text-muted">{{ embedCode }}</pre>
        </details>
      </div>
    </section>

    <SiteFooter attribution />
    <Lightbox v-if="lightbox != null && photos.length" v-model:index="lightbox" :photos="photos" @close="lightbox = null" />
  </div>
</template>
