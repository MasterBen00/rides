<script setup lang="ts">
import type { GeoJSONSource, Map as MlMap } from 'maplibre-gl'
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { LatLng, PrivacyZone } from '../../shared/types'
import { useTheme } from '../composables/useTheme'
import { boundsOf, loadMapLibre, styleUrl, tintStyle } from '../lib/map'

export interface EditorPoint {
  id: string
  lat: number
  lng: number
  kind: 'exif' | 'manual' | 'interpolated'
  label?: string
}

/** Owner map: photos, route, privacy zones; click-to-place when `picking`. */
const props = withDefaults(
  defineProps<{
    route?: LatLng[]
    points?: EditorPoint[]
    zones?: PrivacyZone[]
    selectedId?: string | null
    picking?: boolean
  }>(),
  { route: () => [], points: () => [], zones: () => [], selectedId: null, picking: false },
)
const emit = defineEmits<{ pick: [p: LatLng]; select: [id: string] }>()

const el = ref<HTMLDivElement | null>(null)
const map = shallowRef<MlMap | null>(null)
const theme = useTheme()
/** Re-fit when the amount of data changes (e.g. photos finished uploading), not on every edit. */
let fittedSig = ''

const circle = (z: PrivacyZone) => {
  const coords: [number, number][] = []
  const dLat = z.radiusM / 111_320
  const dLng = dLat / Math.cos((z.lat * Math.PI) / 180)
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2
    coords.push([z.lng + Math.cos(a) * dLng, z.lat + Math.sin(a) * dLat])
  }
  return coords
}

const data = () => ({
  route: { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: props.route.map((p) => [p.lng, p.lat]) } },
  points: {
    type: 'FeatureCollection' as const,
    features: props.points.map((p) => ({ type: 'Feature' as const, properties: { id: p.id, kind: p.kind, sel: p.id === props.selectedId, label: p.label ?? '' }, geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] } })),
  },
  zones: {
    type: 'FeatureCollection' as const,
    features: props.zones.map((z) => ({ type: 'Feature' as const, properties: { label: z.label }, geometry: { type: 'Polygon' as const, coordinates: [circle(z)] } })),
  },
})

function addLayers(m: MlMap) {
  tintStyle(m, theme.value)
  const d = data()
  m.addSource('zones', { type: 'geojson', data: d.zones })
  m.addLayer({ id: 'zones-fill', type: 'fill', source: 'zones', paint: { 'fill-color': '#fb7185', 'fill-opacity': 0.14 } })
  m.addLayer({ id: 'zones-line', type: 'line', source: 'zones', paint: { 'line-color': '#fb7185', 'line-width': 2, 'line-dasharray': [2, 2] } })
  m.addSource('route', { type: 'geojson', data: d.route })
  m.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#5b8cff', 'line-width': 4, 'line-opacity': 0.9 } })
  m.addSource('points', { type: 'geojson', data: d.points })
  m.addLayer({
    id: 'points',
    type: 'circle',
    source: 'points',
    paint: {
      'circle-radius': ['case', ['get', 'sel'], 9, 6],
      'circle-color': ['match', ['get', 'kind'], 'manual', '#f59e0b', 'interpolated', '#a4a9c0', '#22d3ee'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['case', ['get', 'sel'], 3, 1.5],
    },
  })
  fit()
}

function refresh() {
  const m = map.value
  if (!m?.isStyleLoaded() && !m?.getSource('points')) return
  const d = data()
  ;(m.getSource('route') as GeoJSONSource | undefined)?.setData(d.route)
  ;(m.getSource('points') as GeoJSONSource | undefined)?.setData(d.points)
  ;(m.getSource('zones') as GeoJSONSource | undefined)?.setData(d.zones)
  fit()
}

function fit(force = false) {
  const m = map.value
  const sig = `${props.route.length}:${props.points.length}:${props.zones.length}`
  if (!m || (sig === fittedSig && !force)) return
  const pts: [number, number][] = [...props.route.map((p) => [p.lng, p.lat] as [number, number]), ...props.points.map((p) => [p.lng, p.lat] as [number, number])]
  if (!pts.length) for (const z of props.zones) pts.push(...circle(z))
  const b = boundsOf(pts)
  if (b) {
    m.fitBounds(b, { padding: 40, maxZoom: 14, duration: fittedSig ? 600 : 0 })
    fittedSig = sig
  }
}

onMounted(async () => {
  const lib = await loadMapLibre()
  if (!el.value) return
  const m = new lib.Map({
    container: el.value,
    style: styleUrl(theme.value),
    center: [90.4, 23.7],
    zoom: 9,
    attributionControl: { compact: true }, // OpenFreeMap / OpenMapTiles / OpenStreetMap credits come from the style
    dragRotate: false,
  })
  m.addControl(new lib.NavigationControl({ showCompass: false }), 'top-right')
  m.on('style.load', () => addLayers(m))
  // registered once (not per style load) so a theme switch doesn't fire "select" twice
  m.on('click', 'points', (e) => {
    if (props.picking) return
    const id = e.features?.[0]?.properties?.id
    if (typeof id === 'string') emit('select', id)
  })
  m.on('click', (e) => {
    if (props.picking) emit('pick', { lat: e.lngLat.lat, lng: e.lngLat.lng })
  })
  map.value = m
})
onBeforeUnmount(() => map.value?.remove())

watch(() => [props.route, props.points, props.zones, props.selectedId], refresh, { deep: true })
watch(
  () => props.picking,
  (p) => {
    if (map.value) map.value.getCanvas().style.cursor = p ? 'crosshair' : ''
  },
)
watch(theme, (t) => map.value?.setStyle(styleUrl(t)))

defineExpose({
  flyTo: (p: LatLng) => map.value?.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.value.getZoom(), 13) }),
  fit: () => fit(true),
})
</script>

<template>
  <div ref="el" class="size-full" />
</template>
