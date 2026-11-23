<script setup lang="ts">
import { RouterLink } from 'vue-router'
import type { User } from '../../shared/types'

/** Who is signed in, plus the admin sections. */
defineProps<{ user: User }>()
</script>

<template>
  <div class="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
    <p class="min-w-0 text-sm text-muted">
      Signed in as <span class="font-medium text-fg">{{ user.displayName }}</span>
      <RouterLink :to="`/u/${user.handle}`" class="ml-1 font-mono text-xs text-faint hover:text-fg">@{{ user.handle }}</RouterLink>
      <span v-if="user.role === 'owner'" class="chip ml-1 !py-0.5 text-[0.625rem]">owner</span>
    </p>
    <nav class="flex flex-wrap gap-1.5" aria-label="Admin">
      <RouterLink to="/admin" class="btn btn-ghost btn-sm" exact-active-class="!border-signal !text-fg">My rides</RouterLink>
      <RouterLink to="/admin/profile" class="btn btn-ghost btn-sm" active-class="!border-signal !text-fg">Profile</RouterLink>
      <RouterLink v-if="user.role === 'owner'" to="/admin/riders" class="btn btn-ghost btn-sm" active-class="!border-signal !text-fg">Riders</RouterLink>
    </nav>
  </div>
</template>
