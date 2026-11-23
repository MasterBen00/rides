<script setup lang="ts">
import { RouterLink } from 'vue-router'
import LogoMark from './LogoMark.vue'
import ThemeToggle from './ThemeToggle.vue'

defineProps<{ overlay?: boolean }>()
</script>

<template>
  <header
    class="z-30 flex items-center justify-between gap-3 px-4 py-4 sm:px-8"
    :class="overlay ? 'absolute inset-x-0 top-0 text-white' : 'relative'"
  >
    <RouterLink to="/" class="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight">
      <LogoMark class="size-8" />
      <span>Rides</span>
    </RouterLink>
    <nav class="flex items-center gap-2">
      <slot />
      <ThemeToggle />
    </nav>
  </header>
</template>
