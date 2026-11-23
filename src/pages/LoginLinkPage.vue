<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import { api } from '../lib/api'

/**
 * /login/<token>: a personal sign-in link. Signing in needs a click (a POST), so chat apps that
 * preview the link by fetching it don't use it up.
 */
const route = useRoute()
const router = useRouter()
const busy = ref(false)
const error = ref<string | null>(null)

async function signIn() {
  busy.value = true
  error.value = null
  try {
    await api.loginWithLink(String(route.params.token))
    await router.replace('/admin')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

onMounted(() => (document.title = 'Sign in · Rides'))
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <SiteHeader />
    <main class="mx-auto w-full max-w-6xl flex-1 px-4 pb-20 sm:px-8">
      <div class="card card-glow mx-auto mt-16 max-w-md p-8">
        <p class="eyebrow">Invitation</p>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight">Sign in to Rides</h1>
        <p class="mt-3 text-muted">This is your personal sign-in link. It works once; after that you stay signed in on this device for 30 days.</p>
        <p v-if="error" class="mt-4 text-sm text-danger" role="alert">{{ error }}</p>
        <button type="button" class="btn btn-primary mt-6 w-full" :disabled="busy" @click="signIn">{{ busy ? 'Signing in…' : 'Sign in' }}</button>
      </div>
    </main>
    <SiteFooter />
  </div>
</template>
