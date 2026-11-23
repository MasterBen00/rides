<script setup lang="ts">
defineProps<{ attribution?: boolean }>()
</script>

<template>
  <footer class="relative z-10 border-t border-line px-4 py-10 text-sm text-muted sm:px-8">
    <div class="mx-auto flex max-w-6xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p>
        Made by
        <a href="https://baniamin.com" class="font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-signal">Baniamin Shams</a>
      </p>
      <p v-if="attribution" class="text-xs text-faint">
        Maps: <a href="https://openfreemap.org" class="underline underline-offset-2" target="_blank" rel="noopener">OpenFreeMap</a> ·
        <a href="https://openmaptiles.org" class="underline underline-offset-2" target="_blank" rel="noopener">© OpenMapTiles</a> ·
        <a href="https://www.openstreetmap.org/copyright" class="underline underline-offset-2" target="_blank" rel="noopener">© OpenStreetMap contributors</a>
      </p>
    </div>
  </footer>
</template>
