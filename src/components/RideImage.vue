<script setup lang="ts">
import { computed, ref } from 'vue'
import { imgUrl, srcset } from '../lib/api'

/** Responsive photo with a blur-up placeholder (tiny base64 preview from D1) and lazy loading. */
const props = withDefaults(
  defineProps<{
    id: string
    variants: number[]
    width: number
    height: number
    blur?: string | null
    alt?: string
    sizes?: string
    eager?: boolean
    /** Fill the parent (object-fit: cover) instead of keeping the aspect ratio. */
    cover?: boolean
  }>(),
  { blur: null, alt: '', sizes: '100vw', eager: false, cover: false },
)

const loaded = ref(false)
const fallback = computed(() => imgUrl(props.id, props.variants.includes(1280) ? 1280 : (props.variants[props.variants.length - 1] ?? 1280)))
</script>

<template>
  <div
    class="relative overflow-hidden bg-surface-2"
    :class="cover ? 'size-full' : ''"
    :style="[
      cover ? {} : { aspectRatio: `${width} / ${height}` },
      blur ? { backgroundImage: `url(${blur})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {},
    ]"
  >
    <img
      :src="fallback"
      :srcset="srcset(id, variants, width, height)"
      :sizes="sizes"
      :width="width"
      :height="height"
      :alt="alt"
      :loading="eager ? 'eager' : 'lazy'"
      :fetchpriority="eager ? 'high' : 'auto'"
      decoding="async"
      class="img-fade absolute inset-0 size-full object-cover"
      :class="loaded ? 'opacity-100' : 'opacity-0'"
      @load="loaded = true"
    />
  </div>
</template>
