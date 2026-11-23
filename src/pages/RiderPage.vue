<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { formatKm } from '../../shared/format'
import type { RiderProfile } from '../../shared/types'
import HeatMap from '../components/HeatMap.vue'
import RideGrid from '../components/RideGrid.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import { ApiError, api } from '../lib/api'
import NotFound from './NotFound.vue'

/** /u/<handle>: one rider's published rides, totals and heatmap. */
const route = useRoute()
const data = ref<RiderProfile | null>(null)
const notFound = ref(false)
const error = ref<string | null>(null)

onMounted(async () => {
  try {
    data.value = await api.rider(String(route.params.handle))
    document.title = `${data.value.rider.name} · Rides`
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound.value = true
    else error.value = e instanceof Error ? e.message : String(e)
  }
})
</script>

<template>
  <NotFound v-if="notFound" />
  <div v-else class="flex min-h-dvh flex-col">
    <SiteHeader>
      <RouterLink to="/" class="btn btn-ghost btn-sm">All rides</RouterLink>
    </SiteHeader>
    <main class="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 sm:px-8">
      <p v-if="error" class="card mt-10 p-6 text-danger">Couldn't load this rider: {{ error }}</p>
      <div v-else-if="!data" class="py-24 text-center"><span class="eyebrow animate-pulse">Loading rider…</span></div>
      <template v-else>
        <section class="pt-10 pb-10 sm:pt-16">
          <p class="eyebrow rise">Rider · @{{ data.rider.handle }}</p>
          <h1 class="rise mt-4 font-display text-[clamp(2.75rem,8vw,6rem)] leading-[0.92] font-bold tracking-[-0.03em] break-words" style="animation-delay: 60ms">
            {{ data.rider.name }}
          </h1>
          <p v-if="data.rider.bio" class="rise mt-5 max-w-xl text-lg text-muted" style="animation-delay: 120ms">{{ data.rider.bio }}</p>
          <div class="rise mt-8 flex flex-wrap gap-2" style="animation-delay: 180ms">
            <span class="chip"><span class="text-fg">{{ formatKm(data.totalKm) }}</span>&nbsp;km</span>
            <span class="chip">{{ data.rides.length }} ride{{ data.rides.length === 1 ? '' : 's' }}</span>
            <span class="chip">{{ data.totalPhotos }} photos</span>
          </div>
        </section>

        <section v-if="data.heat.length" class="card card-glow mb-16 overflow-hidden">
          <div class="flex items-center justify-between px-5 pt-4 pb-3">
            <h2 class="eyebrow">Every ride by {{ data.rider.name }}</h2>
            <span class="font-mono text-[0.6875rem] text-faint">heatmap</span>
          </div>
          <div class="h-[300px] sm:h-[400px]">
            <HeatMap :points="data.heat" />
          </div>
        </section>

        <h2 class="mb-6 font-display text-3xl font-bold tracking-tight">Rides</h2>
        <p v-if="!data.rides.length" class="card p-10 text-center text-muted">No published rides yet.</p>
        <RideGrid v-else :rides="data.rides" />
      </template>
    </main>
    <SiteFooter attribution />
  </div>
</template>
