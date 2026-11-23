<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { PrivacySettings } from '../../shared/types'
import AdminBar from '../components/AdminBar.vue'
import PrivacyZones from '../components/PrivacyZones.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import { api } from '../lib/api'
import { currentUser, loadSession, signOut } from '../lib/session'
import { formatBytes } from '../../shared/format'

const router = useRouter()
const form = reactive({ displayName: '', handle: '', bio: '', defaultBike: '' })
const privacy = ref<PrivacySettings | null>(null)
const storage = ref<{ used: number; quota: number | null } | null>(null)
const saving = ref(false)
const error = ref<string | null>(null)
const saved = ref(false)

async function load() {
  const user = await loadSession()
  if (!user) return router.replace('/admin')
  const [p, prof] = await Promise.all([api.privacy(), api.profile()])
  privacy.value = p
  storage.value = { used: prof.storageBytes, quota: prof.storageQuotaBytes }
  Object.assign(form, { displayName: prof.displayName, handle: prof.handle, bio: prof.bio, defaultBike: prof.defaultBike })
}

async function save() {
  saving.value = true
  error.value = null
  saved.value = false
  try {
    currentUser.value = await api.saveProfile({ ...form })
    saved.value = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

async function logout() {
  await signOut()
  await router.push('/admin')
}

onMounted(() => {
  document.title = 'Profile · Rides'
  load().catch((e) => (error.value = String(e)))
})
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <SiteHeader>
      <button v-if="currentUser" type="button" class="btn btn-ghost btn-sm" @click="logout">Sign out</button>
    </SiteHeader>
    <main class="mx-auto w-full max-w-6xl flex-1 px-4 pb-20 sm:px-8">
      <AdminBar v-if="currentUser" :user="currentUser" />
      <div v-if="!currentUser" class="py-24 text-center"><span class="eyebrow">Loading…</span></div>
      <template v-else>
        <h1 class="font-display text-4xl font-bold tracking-tight">Profile</h1>
        <div class="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
          <form class="card p-5 sm:p-7" @submit.prevent="save">
            <div class="grid gap-4 sm:grid-cols-2">
              <label class="block text-sm text-muted">Display name<input v-model="form.displayName" class="field mt-1.5" maxlength="60" required /></label>
              <label class="block text-sm text-muted">
                Handle
                <input v-model="form.handle" class="field mt-1.5 font-mono" minlength="3" maxlength="30" pattern="[a-z0-9]+(-[a-z0-9]+)*" required autocapitalize="off" spellcheck="false" />
              </label>
            </div>
            <p class="mt-1.5 font-mono text-xs break-all text-faint">Your profile: /u/{{ form.handle || '…' }} · story links (/r/…) don't change.</p>
            <label class="mt-4 block text-sm text-muted">Bio<textarea v-model="form.bio" class="field mt-1.5 min-h-24" maxlength="280" placeholder="Weekend rider from Dhaka." /></label>
            <label class="mt-4 block text-sm text-muted">Default bike<input v-model="form.defaultBike" class="field mt-1.5" maxlength="60" /></label>
            <p v-if="error" class="mt-3 text-sm text-danger" role="alert">{{ error }}</p>
            <p v-else-if="saved" class="mt-3 text-sm text-ok">Saved.</p>
            <button class="btn btn-primary mt-6" :disabled="saving">{{ saving ? 'Saving…' : 'Save profile' }}</button>
          </form>
          <aside v-if="storage" class="card h-fit p-5 sm:p-6">
            <p class="eyebrow">Storage</p>
            <p class="mt-3 font-display text-2xl font-bold">{{ formatBytes(storage.used) }}</p>
            <p class="text-sm text-muted">{{ storage.quota == null ? 'No limit' : `of ${formatBytes(storage.quota)} used by your photos` }}</p>
            <div v-if="storage.quota" class="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
              <div class="bg-signal h-full" :style="{ width: `${Math.min(100, (storage.used / storage.quota) * 100)}%` }" />
            </div>
          </aside>
        </div>

        <section v-if="privacy" class="card mt-10 p-5 sm:p-7">
          <p class="eyebrow">Privacy</p>
          <h2 class="mt-2 mb-5 font-display text-2xl font-bold tracking-tight">Privacy zones</h2>
          <PrivacyZones :settings="privacy" @saved="(s) => (privacy = s)" />
        </section>
      </template>
    </main>
    <SiteFooter />
  </div>
</template>
