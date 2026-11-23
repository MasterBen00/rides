<script setup lang="ts">
import { RouterLink } from 'vue-router'
import { formatDate, formatKm } from '../../shared/format'
import type { PublicRideCard } from '../../shared/types'
import RideImage from './RideImage.vue'

/** Grid of published ride cards (index and rider profiles). */
defineProps<{ rides: PublicRideCard[]; showRider?: boolean }>()
</script>

<template>
  <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
    <article v-for="(r, i) in rides" :key="r.slug" class="group card rise relative overflow-hidden" :style="{ animationDelay: `${i * 50}ms` }">
      <div class="aspect-[4/3] overflow-hidden">
        <RideImage v-if="r.cover" :id="r.cover.id" :variants="r.cover.variants" :width="r.cover.width" :height="r.cover.height" :blur="r.cover.blur" :alt="r.title" sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" cover class="transition-transform duration-700 group-hover:scale-105 motion-reduce:transition-none" />
        <div v-else class="bg-signal size-full opacity-30" />
      </div>
      <div class="p-5">
        <p class="eyebrow">{{ formatDate(r.date) }}</p>
        <h3 class="mt-2 font-display text-2xl leading-tight font-bold tracking-tight">
          <!-- the stretched link makes the whole card clickable; the rider link sits above it -->
          <RouterLink :to="`/r/${r.slug}`" class="after:absolute after:inset-0">{{ r.title }}</RouterLink>
        </h3>
        <p v-if="r.subtitle" class="mt-1 line-clamp-2 text-sm text-muted">{{ r.subtitle }}</p>
        <div class="mt-4 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted">
          <span><span class="text-fg">{{ formatKm(r.distanceKm) }}</span> km</span>
          <span><span class="text-fg">{{ r.photoCount }}</span> photos</span>
          <span v-if="r.startPlace && r.endPlace" class="truncate">{{ r.startPlace }} → {{ r.endPlace }}</span>
        </div>
        <p v-if="showRider && r.rider" class="mt-3 text-sm text-muted">
          by <RouterLink :to="`/u/${r.rider.handle}`" class="relative z-10 font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-signal">{{ r.rider.name }}</RouterLink>
        </p>
      </div>
    </article>
  </div>
</template>
