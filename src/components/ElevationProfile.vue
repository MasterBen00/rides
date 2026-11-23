<script setup lang="ts">
import { computed, useId } from 'vue'

/** Elevation profile; the marker and the filled part follow the story's scroll position (d km). */
const props = defineProps<{ elevation: [number, number][]; d: number; totalKm: number }>()
const emit = defineEmits<{ seek: [d: number] }>()
const gid = `elev-${useId()}`

const W = 600
const H = 90
const geo = computed(() => {
  const e = props.elevation
  const maxD = Math.max(props.totalKm, e[e.length - 1]?.[0] ?? 0, 0.001)
  const eles = e.map((p) => p[1])
  let lo = Math.min(...eles)
  let hi = Math.max(...eles)
  if (hi - lo < 20) {
    const mid = (hi + lo) / 2
    lo = mid - 10
    hi = mid + 10
  }
  const x = (d: number) => (d / maxD) * W
  const y = (v: number) => H - 6 - ((v - lo) / (hi - lo)) * (H - 16)
  const line = e.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('')
  const area = `${line}L${x(e[e.length - 1]![0]).toFixed(1)} ${H}L${x(e[0]![0]).toFixed(1)} ${H}Z`
  return { x, y, line, area, maxD, lo: Math.round(Math.min(...eles)), hi: Math.round(Math.max(...eles)) }
})

const markerX = computed(() => geo.value.x(Math.min(props.d, geo.value.maxD)))
const markerEle = computed(() => {
  const e = props.elevation
  let best = e[0]!
  for (const p of e) if (Math.abs(p[0] - props.d) < Math.abs(best[0] - props.d)) best = p
  return best
})

function onClick(ev: MouseEvent) {
  const r = (ev.currentTarget as SVGElement).getBoundingClientRect()
  emit('seek', ((ev.clientX - r.left) / r.width) * geo.value.maxD)
}
</script>

<template>
  <div class="relative">
    <div class="mb-1 flex items-baseline justify-between font-mono text-[0.625rem] uppercase tracking-[0.14em] text-muted">
      <span>Elevation</span>
      <span>{{ geo.lo }}–{{ geo.hi }} m · now {{ Math.round(markerEle[1]) }} m</span>
    </div>
    <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" class="h-16 w-full cursor-pointer sm:h-20" role="img" aria-label="Elevation profile" @click="onClick">
      <defs>
        <linearGradient :id="`${gid}-fill`" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#7c6cff" stop-opacity=".55" />
          <stop offset="1" stop-color="#22d3ee" stop-opacity=".55" />
        </linearGradient>
        <clipPath :id="`${gid}-clip`">
          <rect x="0" y="0" :width="markerX" :height="H" />
        </clipPath>
      </defs>
      <path :d="geo.area" fill="currentColor" class="text-line-strong" opacity=".5" />
      <path :d="geo.area" :fill="`url(#${gid}-fill)`" :clip-path="`url(#${gid}-clip)`" />
      <path :d="geo.line" fill="none" stroke="currentColor" class="text-muted" stroke-width="1.2" vector-effect="non-scaling-stroke" />
      <line :x1="markerX" :x2="markerX" y1="0" :y2="H" stroke="#22d3ee" stroke-width="1.5" vector-effect="non-scaling-stroke" />
      <circle :cx="markerX" :cy="geo.y(markerEle[1])" r="4" fill="#22d3ee" stroke="#fff" stroke-width="1.5" vector-effect="non-scaling-stroke" />
    </svg>
  </div>
</template>
