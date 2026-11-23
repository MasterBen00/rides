<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { formatDate, formatDuration, formatKm } from '../../shared/format'
import type { Story } from '../../shared/types'
import RideImage from '../components/RideImage.vue'
import RouteSvg from '../components/RouteSvg.vue'
import { api } from '../lib/api'

/** Compact card for <iframe> embeds (e.g. the portfolio's "Weekends" card). */
const route = useRoute()
const story = ref<Story | null>(null)
const missing = ref(false)

onMounted(async () => {
  try {
    story.value = await api.story(String(route.params.slug))
  } catch {
    missing.value = true
  }
})
</script>

<template>
  <a
    v-if="story"
    :href="`/r/${story.ride.slug}`"
    target="_blank"
    rel="noopener"
    class="group relative block h-dvh min-h-[300px] overflow-hidden bg-[#05060a] text-white"
  >
    <RideImage v-if="story.ride.cover" :id="story.ride.cover.id" :variants="story.ride.cover.variants" :width="story.ride.cover.width" :height="story.ride.cover.height" :blur="story.ride.cover.blur" :alt="story.ride.title" sizes="100vw" cover eager class="absolute inset-0 transition-transform duration-700 group-hover:scale-105" />
    <div class="absolute inset-0 bg-gradient-to-t from-[#05060a] via-[#05060a]/50 to-transparent" />
    <RouteSvg v-if="story.route.length" :route="story.route" :stroke="3" class="absolute top-5 right-5 size-24 drop-shadow-[0_2px_8px_rgba(0,0,0,0.6)] sm:size-32" />
    <div class="absolute inset-x-0 bottom-0 p-6">
      <p class="font-mono text-[0.6875rem] tracking-[0.16em] text-white/70 uppercase">Rides · {{ formatDate(story.ride.date) }}<template v-if="story.ride.rider"> · {{ story.ride.rider.name }}</template></p>
      <h1 class="mt-2 font-display text-3xl leading-tight font-bold tracking-tight sm:text-4xl">{{ story.ride.title }}</h1>
      <div class="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-sm text-white/80">
        <span>{{ formatKm(story.stats.distanceKm) }} km</span>
        <span v-if="story.stats.durationMs">{{ formatDuration(story.stats.durationMs) }}</span>
        <span>{{ story.stats.photoCount }} photos</span>
        <span class="text-gradient font-semibold">Read the story →</span>
      </div>
    </div>
    <div class="bg-signal absolute inset-x-0 bottom-0 h-1" />
  </a>
  <div v-else-if="missing" class="grid h-dvh place-items-center text-sm text-muted">Ride not found.</div>
</template>
