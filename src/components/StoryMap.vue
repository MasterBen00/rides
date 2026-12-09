<script setup lang="ts">
import type { GeoJSONSource, Map as MlMap, Marker } from 'maplibre-gl'
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { RouteVertex } from '../../shared/types'
import { useTheme } from '../composables/useTheme'
import { boundsOf, loadMapLibre, pointAt, prefersReducedMotion, progressGradient, styleUrl, tintStyle } from '../lib/map'

export interface MapPoint {
  id: string
  lng: number
  lat: number
  interpolated?: boolean
}

const props = withDefaults(
  defineProps<{
    route: RouteVertex[][]
    totalKm: number
    points: MapPoint[]
    hiddenRoute?: [number, number][][]
    hiddenPoints?: MapPoint[]
    /** Photo to focus (null = whole route). */
    activeId: string | null
    /** Route drawn up to this distance (km). */
    d: number
    /** Zoom used when following photos. */
    followZoom?: number
    interactive?: boolean
  }>(),
  { followZoom: 12.5, interactive: true },
)
const emit = defineEmits<{ select: [id: string] }>()

const el = ref<HTMLDivElement | null>(null)
const map = shallowRef<MlMap | null>(null)
const failed = ref(false)
const theme = useTheme()
let pulse: Marker | null = null
let ready = false
let raf = 0

const allCoords = (): [number, number][] => [
  ...props.route.flat().map((v) => [v[0], v[1]] as [number, number]),
  ...props.points.map((p) => [p.lng, p.lat] as [number, number]),
  ...(props.hiddenRoute?.flat() ?? []),
  ...(props.hiddenPoints?.map((p): [number, number] => [p.lng, p.lat]) ?? []),
]

function addLayers(m: MlMap) {
  tintStyle(m, theme.value)
  const dark = theme.value === 'dark'
  // faint full route underneath, so you can see where the ride is going
  m.addSource('route-all', {
    type: 'geojson',
    tolerance: 0, // Simplification can shortcut across a private area.
    data: { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: props.route.map((s) => s.map((v) => [v[0], v[1]])) } },
  })
  m.addLayer({
    id: 'route-ghost',
    type: 'line',
    source: 'route-all',
    layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': dark ? 'rgba(238,240,248,0.28)' : 'rgba(15,17,27,0.3)', 'line-width': 2.5, 'line-dasharray': [1.5, 2] },
  })
  props.route.forEach((seg, i) => {
    m.addSource(`seg-${i}`, {
      type: 'geojson',
      tolerance: 0,
      lineMetrics: true,
      data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: seg.map((v) => [v[0], v[1]]) } },
    })
    m.addLayer({
      id: `seg-${i}-glow`,
      type: 'line',
      source: `seg-${i}`,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-width': 12, 'line-blur': 8, 'line-opacity': dark ? 0.55 : 0.35, 'line-gradient': gradientFor(i) },
    })
    m.addLayer({
      id: `seg-${i}-line`,
      type: 'line',
      source: `seg-${i}`,
      layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-width': 4.5, 'line-gradient': gradientFor(i) },
    })
  })
  if (props.hiddenRoute?.length) {
    m.addSource('private-route', {
      type: 'geojson',
      tolerance: 0,
      data: { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: props.hiddenRoute } },
    })
    m.addLayer({
      id: 'private-route-dash', type: 'line', source: 'private-route',
      paint: { 'line-color': dark ? '#fda4af' : '#be123c', 'line-width': 4, 'line-dasharray': [2, 1.5] },
    })
  }
  m.addSource('photos', { type: 'geojson', data: pointsGeo() })
  m.addLayer({
    id: 'photos-dot',
    type: 'circle',
    source: 'photos',
    paint: {
      'circle-radius': ['case', ['get', 'interp'], 4, 5],
      'circle-color': ['case', ['get', 'interp'], '#a4a9c0', '#ffffff'],
      'circle-stroke-color': '#5b8cff',
      'circle-stroke-width': 2,
    },
  })
  if (props.hiddenPoints?.length) {
    m.addSource('private-photos', { type: 'geojson', data: pointsGeo(props.hiddenPoints) })
    m.addLayer({
      id: 'private-photos-dot', type: 'circle', source: 'private-photos',
      paint: { 'circle-radius': 6, 'circle-color': '#5d1228', 'circle-stroke-color': '#fda4af', 'circle-stroke-width': 2.5 },
    })
  }
  ready = true
  updateProgress()
}

const pointsGeo = (points = props.points) => ({
  type: 'FeatureCollection' as const,
  features: points.map((p) => ({ type: 'Feature' as const, properties: { id: p.id, interp: !!p.interpolated }, geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] } })),
})

function gradientFor(i: number) {
  const seg = props.route[i]!
  return progressGradient(seg[0]![2], seg[seg.length - 1]![2], props.totalKm, props.d)
}

function updateProgress() {
  const m = map.value
  if (!m || !ready) return
  props.route.forEach((_, i) => {
    for (const l of [`seg-${i}-glow`, `seg-${i}-line`]) if (m.getLayer(l)) m.setPaintProperty(l, 'line-gradient', gradientFor(i))
  })
  const active = props.points.find((p) => p.id === props.activeId)
  const at: [number, number] | null = active ? [active.lng, active.lat] : props.activeId ? pointAt(props.route, props.d) : null
  if (pulse) {
    if (at) {
      pulse.setLngLat(at)
      pulse.getElement().style.display = ''
    } else pulse.getElement().style.display = 'none'
  }
}

function focus(animate = true) {
  const m = map.value
  if (!m) return
  const active = props.points.find((p) => p.id === props.activeId)
  const target: [number, number] | null = active ? [active.lng, active.lat] : props.activeId ? pointAt(props.route, props.d) : null
  const reduce = prefersReducedMotion() || !animate
  if (!target) {
    const b = boundsOf(allCoords())
    if (b) m.fitBounds(b, { padding: 48, duration: reduce ? 0 : 1400, maxZoom: 13 })
    return
  }
  const opts = { center: target, zoom: Math.max(props.followZoom, Math.min(m.getZoom(), 15)), essential: false }
  if (reduce) m.jumpTo(opts)
  else m.flyTo({ ...opts, duration: 1800, curve: 1.3 })
}

onMounted(async () => {
  try {
    const lib = await loadMapLibre()
    if (!el.value) return
    const b = boundsOf(allCoords())
    const m = new lib.Map({
      container: el.value,
      style: styleUrl(theme.value),
      bounds: b ?? undefined,
      center: b ? undefined : [90.4, 23.7],
      zoom: b ? undefined : 9,
      fitBoundsOptions: { padding: 48, maxZoom: 13 },
      attributionControl: { compact: true }, // OpenFreeMap / OpenMapTiles / OpenStreetMap credits come from the style
      interactive: props.interactive,
      cooperativeGestures: props.interactive,
      dragRotate: false,
      pitchWithRotate: false,
    })
    if (props.interactive) m.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right')
    const dot = document.createElement('div')
    dot.className = 'ride-pulse'
    pulse = new lib.Marker({ element: dot }).setLngLat([0, 0]).addTo(m)
    dot.style.display = 'none'
    m.on('style.load', () => {
      ready = false
      addLayers(m)
    })
    // layer handlers live on the map, not the style: register once so a theme switch doesn't stack them
    m.on('click', 'photos-dot', (e) => {
      const id = e.features?.[0]?.properties?.id
      if (typeof id === 'string') emit('select', id)
    })
    m.on('mouseenter', 'photos-dot', () => (m.getCanvas().style.cursor = 'pointer'))
    m.on('mouseleave', 'photos-dot', () => (m.getCanvas().style.cursor = ''))
    map.value = m
  } catch (e) {
    console.error(e)
    failed.value = true
  }
})

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  map.value?.remove()
})

watch(
  () => props.d,
  () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(updateProgress)
  },
)
watch(
  () => props.activeId,
  () => {
    updateProgress()
    focus()
  },
)
watch(theme, (t) => map.value?.setStyle(styleUrl(t)))
watch(
  () => props.points,
  () => (map.value?.getSource('photos') as GeoJSONSource | undefined)?.setData(pointsGeo()),
)

defineExpose({ resize: () => map.value?.resize() })
</script>

<template>
  <div class="relative size-full">
    <div ref="el" class="size-full" />
    <div v-if="failed" class="absolute inset-0 grid place-items-center bg-surface-2 p-6 text-center text-sm text-muted">The map couldn't load (WebGL or network unavailable).</div>
  </div>
</template>
