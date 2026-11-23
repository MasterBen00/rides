<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { formatDate, formatKm } from '../../shared/format'
import type { RidesIndex } from '../../shared/types'
import HeatMap from '../components/HeatMap.vue'
import RideImage from '../components/RideImage.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import { api } from '../lib/api'
import { prefersReducedMotion } from '../lib/map'

const data = ref<RidesIndex | null>(null)
const error = ref<string | null>(null)
const counter = ref(0)
const view = ref<'grid' | 'timeline'>('grid')

const byYear = computed(() => {
  const groups = new Map<string, RidesIndex['rides']>()
  for (const r of data.value?.rides ?? []) {
    const y = r.date.slice(0, 4)
    groups.set(y, [...(groups.get(y) ?? []), r])
  }
  return [...groups.entries()].map(([year, rides]) => ({ year, rides, km: rides.reduce((s, r) => s + r.distanceKm, 0) }))
})

function countUp(target: number) {
  if (prefersReducedMotion() || target <= 0) {
    counter.value = target
    return
  }
  const start = performance.now()
  const dur = 1600
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / dur)
    counter.value = target * (1 - Math.pow(1 - t, 3))
    if (t < 1) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

onMounted(async () => {
  document.title = 'Rides · Baniamin Shams'
  try {
    data.value = await api.index()
    countUp(data.value.totalKm)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
})
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <SiteHeader>
      <RouterLink to="/admin" class="btn btn-ghost btn-sm" rel="nofollow">Owner</RouterLink>
    </SiteHeader>

    <main class="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 sm:px-8">
      <section class="pt-10 pb-12 sm:pt-16">
        <p class="eyebrow rise">Weekend rides · Yamaha R15 v3 · Bangladesh</p>
        <h1 class="rise mt-4 font-display text-[clamp(3.25rem,10vw,8rem)] leading-[0.9] font-bold tracking-[-0.04em]" style="animation-delay: 60ms">
          <span class="text-gradient">{{ formatKm(counter) }}</span> km<br />
          <span class="text-muted">and counting.</span>
        </h1>
        <p class="rise mt-6 max-w-xl text-lg text-muted" style="animation-delay: 120ms">
          Rides told as photo stories: where I went, what I saw and the road in between. Scroll a story and the map rides along.
        </p>
        <div v-if="data" class="rise mt-8 flex flex-wrap gap-2" style="animation-delay: 180ms">
          <span class="chip">{{ data.rides.length }} ride{{ data.rides.length === 1 ? '' : 's' }}</span>
          <span class="chip">{{ data.totalPhotos }} photos</span>
        </div>
      </section>

      <p v-if="error" class="card p-6 text-danger">Couldn't load rides: {{ error }}</p>

      <section v-if="data && data.heat.length" class="card card-glow mb-16 overflow-hidden">
        <div class="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 class="eyebrow">Every ride, one map</h2>
          <span class="font-mono text-[0.6875rem] text-faint">heatmap</span>
        </div>
        <div class="h-[340px] sm:h-[440px]">
          <HeatMap :points="data.heat" />
        </div>
      </section>

      <section v-if="data">
        <div class="mb-6 flex items-end justify-between gap-4">
          <h2 class="font-display text-3xl font-bold tracking-tight">Rides</h2>
          <div class="flex rounded-full border border-line bg-surface-2 p-1 text-xs" role="tablist" aria-label="View">
            <button v-for="v in ['grid', 'timeline'] as const" :key="v" type="button" role="tab" :aria-selected="view === v" class="rounded-full px-3 py-1.5 font-mono tracking-[0.1em] uppercase" :class="view === v ? 'bg-raised text-fg' : 'text-muted'" @click="view = v">
              {{ v }}
            </button>
          </div>
        </div>

        <p v-if="!data.rides.length" class="card p-10 text-center text-muted">No published rides yet. The first one is on its way.</p>

        <div v-else-if="view === 'grid'" class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          <RouterLink v-for="(r, i) in data.rides" :key="r.slug" :to="`/r/${r.slug}`" class="group card rise overflow-hidden" :style="{ animationDelay: `${i * 50}ms` }">
            <div class="aspect-[4/3] overflow-hidden">
              <RideImage v-if="r.cover" :id="r.cover.id" :variants="r.cover.variants" :width="r.cover.width" :height="r.cover.height" :blur="r.cover.blur" :alt="r.title" sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" cover class="transition-transform duration-700 group-hover:scale-105 motion-reduce:transition-none" />
              <div v-else class="bg-signal size-full opacity-30" />
            </div>
            <div class="p-5">
              <p class="eyebrow">{{ formatDate(r.date) }}</p>
              <h3 class="mt-2 font-display text-2xl leading-tight font-bold tracking-tight">{{ r.title }}</h3>
              <p v-if="r.subtitle" class="mt-1 line-clamp-2 text-sm text-muted">{{ r.subtitle }}</p>
              <div class="mt-4 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted">
                <span><span class="text-fg">{{ formatKm(r.distanceKm) }}</span> km</span>
                <span><span class="text-fg">{{ r.photoCount }}</span> photos</span>
                <span v-if="r.startPlace && r.endPlace" class="truncate">{{ r.startPlace }} → {{ r.endPlace }}</span>
              </div>
            </div>
          </RouterLink>
        </div>

        <ol v-else class="relative border-l border-line pl-6 sm:pl-10">
          <li v-for="g in byYear" :key="g.year" class="mb-12">
            <div class="mb-5 flex items-baseline gap-3">
              <span class="absolute -left-[7px] mt-3 size-3.5 rounded-full bg-signal" aria-hidden="true" />
              <h3 class="font-display text-4xl font-bold tracking-tight">{{ g.year }}</h3>
              <span class="font-mono text-xs text-muted">{{ formatKm(g.km) }} km</span>
            </div>
            <RouterLink v-for="r in g.rides" :key="r.slug" :to="`/r/${r.slug}`" class="group mb-3 flex items-center gap-4 rounded-2xl border border-transparent p-2 hover:border-line hover:bg-surface">
              <div class="size-16 shrink-0 overflow-hidden rounded-xl sm:size-20">
                <RideImage v-if="r.cover" :id="r.cover.id" :variants="r.cover.variants.slice(0, 1)" :width="r.cover.width" :height="r.cover.height" :blur="r.cover.blur" alt="" sizes="80px" cover />
              </div>
              <div class="min-w-0">
                <p class="font-mono text-[0.6875rem] tracking-[0.1em] text-muted uppercase">{{ formatDate(r.date, 'short') }} · {{ formatKm(r.distanceKm) }} km</p>
                <p class="truncate font-display text-xl font-bold group-hover:text-gradient">{{ r.title }}</p>
              </div>
            </RouterLink>
          </li>
        </ol>
      </section>
    </main>
    <SiteFooter attribution />
  </div>
</template>
