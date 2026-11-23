<script setup lang="ts">
import { computed, useId } from 'vue'
import type { RouteVertex } from '../../shared/types'

/** Tiny static drawing of a route (cards, embed). */
const props = withDefaults(defineProps<{ route: RouteVertex[][]; stroke?: number }>(), { stroke: 3 })
const gid = `rsvg-${useId()}`

const paths = computed(() => {
  const pts = props.route.flat()
  if (pts.length < 2) return []
  const py = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => py(p[1]))
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const k = 90 / Math.max(maxX - minX, maxY - minY, 1e-9)
  const ox = (100 - (maxX - minX) * k) / 2
  const oy = (100 - (maxY - minY) * k) / 2
  return props.route.map((seg) =>
    seg.map((p, i) => `${i ? 'L' : 'M'}${(ox + (p[0] - minX) * k).toFixed(2)} ${(oy + (maxY - py(p[1])) * k).toFixed(2)}`).join(''),
  )
})
</script>

<template>
  <svg viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <defs>
      <linearGradient :id="gid" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#7c6cff" />
        <stop offset=".5" stop-color="#5b8cff" />
        <stop offset="1" stop-color="#22d3ee" />
      </linearGradient>
    </defs>
    <path
      v-for="(d, i) in paths"
      :key="i"
      :d="d"
      fill="none"
      :stroke="`url(#${gid})`"
      :stroke-width="stroke"
      stroke-linecap="round"
      stroke-linejoin="round"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>
