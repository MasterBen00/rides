<script setup lang="ts">
import type { Map as MlMap } from 'maplibre-gl'
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useTheme } from '../composables/useTheme'
import { boundsOf, loadMapLibre, styleUrl, tintStyle } from '../lib/map'

/** "All rides" heatmap of sampled route points (already privacy-trimmed by the server). */
const props = defineProps<{ points: [number, number][] }>()
const el = ref<HTMLDivElement | null>(null)
const map = shallowRef<MlMap | null>(null)
const failed = ref(false)
const theme = useTheme()

function addLayers(m: MlMap) {
  tintStyle(m, theme.value)
  m.addSource('heat', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: props.points.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })) },
  })
  m.addLayer({
    id: 'heat',
    type: 'heatmap',
    source: 'heat',
    paint: {
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 5, 4, 10, 10, 14, 22],
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 12, 1.4],
      'heatmap-opacity': 0.9,
      'heatmap-color': [
        'interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(124,108,255,0)',
        0.15, 'rgba(124,108,255,0.55)',
        0.45, 'rgb(91,140,255)',
        0.75, 'rgb(34,211,238)',
        1, 'rgb(236,254,255)',
      ],
    },
  })
}

onMounted(async () => {
  try {
    const lib = await loadMapLibre()
    if (!el.value) return
    const b = boundsOf(props.points)
    const m = new lib.Map({
      container: el.value,
      style: styleUrl(theme.value),
      bounds: b ?? undefined,
      center: b ? undefined : [90.4, 23.7],
      zoom: b ? undefined : 7,
      fitBoundsOptions: { padding: 40, maxZoom: 11 },
      attributionControl: { compact: true }, // OpenFreeMap / OpenMapTiles / OpenStreetMap credits come from the style
      cooperativeGestures: true,
      dragRotate: false,
    })
    m.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right')
    m.on('style.load', () => addLayers(m))
    map.value = m
  } catch (e) {
    console.error(e)
    failed.value = true
  }
})
onBeforeUnmount(() => map.value?.remove())
watch(theme, (t) => map.value?.setStyle(styleUrl(t)))
</script>

<template>
  <div class="relative size-full">
    <div ref="el" class="size-full" />
    <div v-if="failed" class="absolute inset-0 grid place-items-center bg-surface-2 text-sm text-muted">The map couldn't load.</div>
  </div>
</template>
