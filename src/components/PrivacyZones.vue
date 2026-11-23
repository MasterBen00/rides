<script setup lang="ts">
import { ref, watch } from 'vue'
import type { LatLng, PrivacySettings, PrivacyZone } from '../../shared/types'
import { api } from '../lib/api'
import EditorMap from './EditorMap.vue'

/** Edit privacy zones: click the map to drop a zone, adjust its radius, save. */
const props = defineProps<{ settings: PrivacySettings; firstRun?: boolean }>()
const emit = defineEmits<{ saved: [s: PrivacySettings]; skip: [] }>()

const enabled = ref(props.settings.enabled)
const zones = ref<PrivacyZone[]>(props.settings.zones.map((z) => ({ ...z })))
const picking = ref(props.settings.zones.length === 0)
const saving = ref(false)
const error = ref<string | null>(null)
const locating = ref(false)

watch(
  () => props.settings,
  (s) => {
    enabled.value = s.enabled
    zones.value = s.zones.map((z) => ({ ...z }))
  },
)

function addZone(p: LatLng) {
  zones.value.push({
    id: crypto.randomUUID().slice(0, 8),
    label: zones.value.length === 0 ? 'Home' : zones.value.length === 1 ? 'Work' : `Place ${zones.value.length + 1}`,
    lat: Math.round(p.lat * 1e5) / 1e5,
    lng: Math.round(p.lng * 1e5) / 1e5,
    radiusM: 600,
  })
  picking.value = false
}

function useMyLocation() {
  if (!navigator.geolocation) return
  locating.value = true
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      locating.value = false
      addZone({ lat: pos.coords.latitude, lng: pos.coords.longitude })
    },
    () => {
      locating.value = false
      error.value = 'Location unavailable: click the map instead.'
    },
    { enableHighAccuracy: false, timeout: 10_000 },
  )
}

async function save() {
  saving.value = true
  error.value = null
  try {
    emit('saved', await api.savePrivacy({ enabled: enabled.value, zones: zones.value }))
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
    <div class="relative h-[360px] overflow-hidden rounded-[22px] border border-line lg:h-[440px]">
      <EditorMap :zones="zones" :picking="picking" @pick="addZone" />
      <div v-if="picking" class="pointer-events-none absolute top-3 left-3 rounded-full bg-[#fb7185] px-3 py-1.5 font-mono text-[0.6875rem] tracking-[0.12em] text-white uppercase shadow-lg">
        Click the map to place a zone
      </div>
    </div>
    <div class="flex flex-col gap-4">
      <p class="text-sm text-muted">
        Points inside a zone are removed from the public map and route, and photos taken there show no location. The cut-off radius is grown by a random
        0–25&nbsp;% per ride, so several rides together don't outline the circle around your home.
      </p>
      <label class="flex items-center gap-3 text-sm">
        <input v-model="enabled" type="checkbox" class="size-4 accent-[#5b8cff]" />
        Privacy zones enabled
      </label>
      <div v-for="(z, i) in zones" :key="z.id" class="rounded-2xl border border-line bg-surface-2 p-3">
        <div class="flex items-center gap-2">
          <input v-model="z.label" class="field !rounded-xl !px-3 !py-2 text-sm" maxlength="40" :aria-label="`Zone ${i + 1} name`" />
          <button type="button" class="btn btn-danger btn-sm" @click="zones.splice(i, 1)">Remove</button>
        </div>
        <label class="mt-3 block font-mono text-[0.6875rem] tracking-[0.1em] text-muted uppercase">
          Radius {{ z.radiusM }} m
          <input v-model.number="z.radiusM" type="range" min="100" max="3000" step="50" class="mt-1 w-full accent-[#5b8cff]" />
        </label>
        <p class="font-mono text-[0.6875rem] text-faint">{{ z.lat.toFixed(4) }}, {{ z.lng.toFixed(4) }}</p>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-ghost btn-sm" @click="picking = !picking">{{ picking ? 'Cancel' : '+ Add zone' }}</button>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="locating" @click="useMyLocation">{{ locating ? 'Locating…' : 'Use my location' }}</button>
      </div>
      <p v-if="error" class="text-sm text-danger">{{ error }}</p>
      <div class="mt-auto flex flex-wrap gap-2">
        <button type="button" class="btn btn-primary" :disabled="saving" @click="save">{{ saving ? 'Saving…' : 'Save privacy zones' }}</button>
        <button v-if="firstRun" type="button" class="btn btn-ghost" @click="emit('skip')">Skip for now</button>
      </div>
    </div>
  </div>
</template>
