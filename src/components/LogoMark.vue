<script setup lang="ts">
import { useId } from 'vue'
const gid = `rides-g-${useId()}`
</script>

<template>
  <svg viewBox="0 0 64 64" aria-hidden="true">
    <defs>
      <linearGradient :id="gid" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#7c6cff" />
        <stop offset=".5" stop-color="#5b8cff" />
        <stop offset="1" stop-color="#22d3ee" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="18" :fill="`url(#${gid})`" />
    <path d="M14 46c6-2 8-10 14-12s10 6 16 2 4-14 8-16" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
    <circle cx="14" cy="46" r="4.5" fill="#fff" />
    <circle cx="52" cy="20" r="4.5" fill="none" stroke="#fff" stroke-width="3.5" />
  </svg>
</template>
