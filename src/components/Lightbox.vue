<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatClock } from '../../shared/format'
import { renderMarkdownLite } from '../../shared/markdown'
import type { StoryPhoto } from '../../shared/types'
import { imgUrl, srcset } from '../lib/api'

const props = defineProps<{ photos: StoryPhoto[]; index: number }>()
const emit = defineEmits<{ close: []; 'update:index': [i: number] }>()

const photo = computed(() => props.photos[props.index]!)
const dialog = ref<HTMLElement | null>(null)
let lastFocus: Element | null = null

const go = (delta: number) => {
  const n = props.photos.length
  emit('update:index', (props.index + delta + n) % n)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
  else if (e.key === 'ArrowRight') go(1)
  else if (e.key === 'ArrowLeft') go(-1)
}

// swipe
let x0: number | null = null
let y0 = 0
const onTouchStart = (e: TouchEvent) => {
  x0 = e.touches[0]!.clientX
  y0 = e.touches[0]!.clientY
}
const onTouchEnd = (e: TouchEvent) => {
  if (x0 == null) return
  const dx = e.changedTouches[0]!.clientX - x0
  const dy = e.changedTouches[0]!.clientY - y0
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1)
  else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) emit('close')
  x0 = null
}

// preload neighbours
watch(
  () => props.index,
  () => {
    for (const d of [1, -1]) {
      const p = props.photos[(props.index + d + props.photos.length) % props.photos.length]
      if (p) new Image().src = imgUrl(p.id, 1280)
    }
  },
  { immediate: true },
)

onMounted(async () => {
  lastFocus = document.activeElement
  document.addEventListener('keydown', onKey)
  document.documentElement.style.overflow = 'hidden'
  await nextTick()
  dialog.value?.focus()
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  document.documentElement.style.overflow = ''
  ;(lastFocus as HTMLElement | null)?.focus?.()
})
</script>

<template>
  <div
    ref="dialog"
    class="fixed inset-0 z-[100] flex flex-col bg-[#05060a]/95 text-white backdrop-blur-sm outline-none"
    role="dialog"
    aria-modal="true"
    aria-label="Photo viewer"
    tabindex="-1"
    @touchstart.passive="onTouchStart"
    @touchend="onTouchEnd"
  >
    <div class="flex items-center justify-between px-4 py-3 font-mono text-xs tracking-[0.14em] text-white/70 uppercase">
      <span>{{ index + 1 }} / {{ photos.length }}<template v-if="photo.takenAt"> · {{ formatClock(photo.takenAt) }}</template></span>
      <button type="button" class="rounded-full p-2 hover:bg-white/10" aria-label="Close" @click="emit('close')">
        <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
    </div>
    <div class="relative flex min-h-0 flex-1 items-center justify-center px-2 sm:px-16" @click.self="emit('close')">
      <img
        :key="photo.id"
        :src="imgUrl(photo.id, 1280)"
        :srcset="srcset(photo.id, photo.variants, photo.width, photo.height)"
        sizes="100vw"
        :alt="photo.caption ? photo.caption.slice(0, 120) : 'Ride photo'"
        class="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
        :style="photo.blur ? { backgroundImage: `url(${photo.blur})`, backgroundSize: 'cover' } : {}"
      />
      <button type="button" class="absolute top-1/2 left-2 hidden -translate-y-1/2 rounded-full bg-white/10 p-3 hover:bg-white/20 sm:block" aria-label="Previous photo" @click="go(-1)">
        <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6" /></svg>
      </button>
      <button type="button" class="absolute top-1/2 right-2 hidden -translate-y-1/2 rounded-full bg-white/10 p-3 hover:bg-white/20 sm:block" aria-label="Next photo" @click="go(1)">
        <svg viewBox="0 0 24 24" class="size-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6" /></svg>
      </button>
    </div>
    <div class="mx-auto w-full max-w-3xl px-5 pt-3 pb-6 text-center text-[0.95rem] text-white/85">
      <div v-if="photo.caption" class="prose-lite" v-html="renderMarkdownLite(photo.caption)" />
      <p class="mt-2 font-mono text-[0.625rem] tracking-[0.14em] text-white/50 uppercase sm:hidden">Swipe to browse · swipe down to close</p>
    </div>
  </div>
</template>
