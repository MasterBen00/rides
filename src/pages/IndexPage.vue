<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { formatDate, formatKm } from '../../shared/format'
import type { RidesIndex } from '../../shared/types'
import HeatMap from '../components/HeatMap.vue'
import RideGrid from '../components/RideGrid.vue'
import RideImage from '../components/RideImage.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import sampleCover from '../../test/fixtures/02-babubazar-bridge.jpg'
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
      <RouterLink to="/admin" class="btn btn-ghost btn-sm" rel="nofollow">Sign in</RouterLink>
    </SiteHeader>

    <main class="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 sm:px-8">
      <section class="pt-10 pb-12 sm:pt-16">
        <p class="eyebrow rise">Weekend motorbike rides · Bangladesh</p>
        <h1 v-if="data?.rides.length" class="rise mt-4 font-display text-[clamp(3.25rem,10vw,8rem)] leading-[0.9] font-bold tracking-[-0.04em]" style="animation-delay: 60ms">
          <span class="text-gradient">{{ formatKm(counter) }}</span> km<br />
          <span class="text-muted">and counting.</span>
        </h1>
        <h1 v-else class="mt-4 font-display text-5xl font-bold tracking-tight sm:text-7xl">Stories from <span class="text-gradient">the road.</span></h1>
        <p class="rise mt-6 max-w-xl text-lg text-muted" style="animation-delay: 120ms">
          Rides told as photo stories by Baniamin and friends: where we went, what we saw and the road in between. Scroll a story and the map rides along.
        </p>
        <div v-if="data?.rides.length" class="rise mt-8 flex flex-wrap gap-2" style="animation-delay: 180ms">
          <span class="chip">{{ data.rides.length }} ride{{ data.rides.length === 1 ? '' : 's' }}</span>
          <span class="chip">{{ data.totalPhotos }} photos</span>
          <span v-if="data.riders.length > 1" class="chip">{{ data.riders.length }} riders</span>
        </div>
      </section>

      <RouterLink v-if="!data?.rides.length && (data || error)" to="/demo" class="card mb-12 grid overflow-hidden sm:grid-cols-2">
        <img :src="sampleCover" alt="" class="h-48 w-full object-cover sm:h-full" />
        <div class="self-center p-6 sm:p-10">
          <p class="eyebrow">Illustrated sample · Dhaka to Mawa</p>
          <h2 class="mt-3 font-display text-3xl font-bold">Morning on the Padma</h2>
          <p class="mt-3 text-muted">Follow a fictional ride through six stops and see the route unfold on the map.</p>
          <span class="btn btn-primary mt-5">Explore the sample ride →</span>
        </div>
      </RouterLink>

      <section v-if="data?.rides.length && data.riders.length" class="mb-12" aria-labelledby="riders-h">
        <h2 id="riders-h" class="eyebrow mb-3">Riders</h2>
        <ul class="flex flex-wrap gap-2">
          <li v-for="r in data.riders" :key="r.handle">
            <RouterLink :to="`/u/${r.handle}`" class="card flex items-center gap-3 !rounded-full py-1.5 pr-4 pl-1.5 hover:border-line-strong">
              <span class="bg-signal grid size-8 place-items-center rounded-full font-display text-sm font-bold text-white" aria-hidden="true">{{ r.name.slice(0, 1).toUpperCase() }}</span>
              <span class="text-sm font-medium">{{ r.name }}</span>
              <span class="font-mono text-[0.6875rem] text-muted">{{ formatKm(r.km) }} km · {{ r.rides }}</span>
            </RouterLink>
          </li>
        </ul>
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

      <section v-if="data?.rides.length">
        <div class="mb-6 flex items-end justify-between gap-4">
          <h2 class="font-display text-3xl font-bold tracking-tight">Rides</h2>
          <div class="flex rounded-full border border-line bg-surface-2 p-1 text-xs" role="tablist" aria-label="View">
            <button v-for="v in ['grid', 'timeline'] as const" :key="v" type="button" role="tab" :aria-selected="view === v" class="rounded-full px-3 py-1.5 font-mono tracking-[0.1em] uppercase" :class="view === v ? 'bg-raised text-fg' : 'text-muted'" @click="view = v">
              {{ v }}
            </button>
          </div>
        </div>

        <RideGrid v-if="view === 'grid'" :rides="data.rides" show-rider />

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
                <p class="font-mono text-[0.6875rem] tracking-[0.1em] text-muted uppercase">{{ formatDate(r.date, 'short') }} · {{ formatKm(r.distanceKm) }} km<template v-if="r.rider"> · {{ r.rider.name }}</template></p>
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
