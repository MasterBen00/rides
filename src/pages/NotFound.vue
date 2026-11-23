<script setup lang="ts">
import { RouterLink } from 'vue-router'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <SiteHeader />
    <main class="mx-auto flex w-full max-w-xl flex-1 flex-col items-start justify-center gap-4 px-4 py-24">
      <p class="eyebrow">404</p>
      <h1 class="font-display text-5xl font-bold tracking-tight">Wrong turn.</h1>
      <p class="text-muted">This ride doesn't exist, or it isn't public.</p>
      <RouterLink to="/" class="btn btn-primary mt-2">All rides</RouterLink>
    </main>
    <SiteFooter />
  </div>
</template>
