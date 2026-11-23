<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { formatDate } from '../../shared/format'
import type { AdminRideSummary, PrivacySettings } from '../../shared/types'
import AdminBar from '../components/AdminBar.vue'
import PrivacyZones from '../components/PrivacyZones.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import { api } from '../lib/api'
import { authConfigured, currentUser, loadSession, signOut } from '../lib/session'

const router = useRouter()
const state = ref<'loading' | 'login' | 'ready' | 'unconfigured'>('loading')
const password = ref('')
const loginError = ref<string | null>(null)
const busy = ref(false)

const rides = ref<AdminRideSummary[]>([])
const privacy = ref<PrivacySettings | null>(null)
const showPrivacy = ref(false)

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
const form = ref({ title: '', date: today(), subtitle: '', bike: '' })
const createError = ref<string | null>(null)

async function init() {
  const user = await loadSession()
  if (!authConfigured.value) state.value = 'unconfigured'
  else if (!user) state.value = 'login'
  else {
    if (!form.value.bike) form.value.bike = user.defaultBike
    state.value = 'ready'
    await refresh()
  }
}

async function refresh() {
  const [r, p] = await Promise.all([api.rides(), api.privacy()])
  rides.value = r.rides
  privacy.value = p
  if (!p.prompted) showPrivacy.value = true
}

async function login() {
  busy.value = true
  loginError.value = null
  try {
    await api.login(password.value)
    password.value = ''
    await init()
  } catch (e) {
    loginError.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function logout() {
  await signOut()
  state.value = 'login'
}

async function create() {
  createError.value = null
  busy.value = true
  try {
    const r = await api.createRide(form.value)
    await router.push(`/admin/rides/${r.id}`)
  } catch (e) {
    createError.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

async function skipPrivacy() {
  privacy.value = await api.dismissPrivacy()
  showPrivacy.value = false
}

const statusClass: Record<string, string> = {
  draft: 'text-muted',
  published: 'text-ok',
  unlisted: 'text-warn',
}

onMounted(() => {
  document.title = 'My rides · Rides'
  init().catch((e) => {
    loginError.value = String(e)
    state.value = 'login'
  })
})
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <SiteHeader>
      <button v-if="state === 'ready'" type="button" class="btn btn-ghost btn-sm" @click="logout">Sign out</button>
    </SiteHeader>
    <main class="mx-auto w-full max-w-6xl flex-1 px-4 pb-20 sm:px-8">
      <div v-if="state === 'loading'" class="py-24 text-center"><span class="eyebrow">Loading…</span></div>

      <div v-else-if="state === 'unconfigured'" class="card mx-auto mt-16 max-w-md p-8">
        <h1 class="font-display text-2xl font-bold">Not configured</h1>
        <p class="mt-2 text-muted">Set the <code class="font-mono">APP_PASSWORD</code> and <code class="font-mono">SESSION_SECRET</code> secrets on the Worker (or in <code class="font-mono">.dev.vars</code> locally).</p>
      </div>

      <form v-else-if="state === 'login'" class="card card-glow mx-auto mt-16 max-w-md p-8" @submit.prevent="login">
        <p class="eyebrow">Owner</p>
        <h1 class="mt-2 font-display text-3xl font-bold tracking-tight">Sign in</h1>
        <label class="mt-6 block text-sm text-muted" for="pw">Owner password</label>
        <input id="pw" v-model="password" type="password" autocomplete="current-password" class="field mt-2" required autofocus />
        <p v-if="loginError" class="mt-3 text-sm text-danger" role="alert">{{ loginError }}</p>
        <button class="btn btn-primary mt-6 w-full" :disabled="busy || !password">{{ busy ? 'Signing in…' : 'Sign in' }}</button>
        <p class="mt-6 border-t border-line pt-4 text-sm text-muted">Friends: open the sign-in link Baniamin sent you.</p>
      </form>

      <template v-else>
        <AdminBar v-if="currentUser" :user="currentUser" />
        <!-- first-run privacy prompt / settings -->
        <section v-if="showPrivacy && privacy" class="card card-glow mt-4 mb-10 p-5 sm:p-7">
          <p class="eyebrow">{{ privacy.prompted ? 'Settings' : 'Before your first ride' }}</p>
          <h2 class="mt-2 font-display text-2xl font-bold tracking-tight sm:text-3xl">{{ privacy.prompted ? 'Privacy zones' : 'Set a privacy zone around home' }}</h2>
          <p v-if="!privacy.prompted" class="mt-2 mb-5 max-w-2xl text-muted">
            Ride photos and tracks often start at your door. Drop a zone on home (and work) and the public pages will never show points inside it.
          </p>
          <div :class="privacy.prompted ? 'mt-5' : ''">
            <PrivacyZones
              :settings="privacy"
              :first-run="!privacy.prompted"
              @saved="(s) => { privacy = s; showPrivacy = false }"
              @skip="skipPrivacy"
            />
          </div>
        </section>

        <div class="grid gap-8 pt-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <section>
            <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h1 class="font-display text-4xl font-bold tracking-tight">My rides</h1>
              <button v-if="privacy && !showPrivacy" type="button" class="btn btn-ghost btn-sm" @click="showPrivacy = true">
                Privacy zones · {{ privacy.enabled ? privacy.zones.length : 'off' }}
              </button>
            </div>
            <p v-if="privacy && privacy.zones.length === 0 && !showPrivacy" class="mb-5 rounded-2xl border border-[#f59e0b]/40 bg-[#f59e0b]/10 p-4 text-sm text-warn">
              No privacy zone is set, so your start and end points are public. <button type="button" class="underline" @click="showPrivacy = true">Set one now</button>.
            </p>
            <p v-if="!rides.length" class="card p-8 text-muted">No rides yet. Create the first one →</p>
            <ul class="grid gap-3">
              <li v-for="r in rides" :key="r.id">
                <RouterLink :to="`/admin/rides/${r.id}`" class="card flex items-center gap-4 p-3 hover:border-line-strong">
                  <div class="size-16 shrink-0 rounded-xl bg-surface-2 bg-cover bg-center" :style="r.coverBlur ? { backgroundImage: `url(${r.coverBlur})` } : {}" />
                  <div class="min-w-0 flex-1">
                    <p class="truncate font-display text-lg font-bold">{{ r.title }}</p>
                    <p class="font-mono text-xs text-muted">{{ formatDate(r.date, 'short') }} · {{ r.photoCount }} photos · /r/{{ r.slug }}</p>
                  </div>
                  <span class="chip" :class="statusClass[r.status]">{{ r.status }}</span>
                </RouterLink>
              </li>
            </ul>
          </section>

          <form class="card h-fit p-6" @submit.prevent="create">
            <p class="eyebrow">New ride</p>
            <label class="mt-4 block text-sm text-muted" for="t">Title</label>
            <input id="t" v-model="form.title" class="field mt-1.5" placeholder="Dhaka → Mawa ghat" required maxlength="120" />
            <label class="mt-4 block text-sm text-muted" for="d">Date</label>
            <input id="d" v-model="form.date" type="date" class="field mt-1.5" required />
            <label class="mt-4 block text-sm text-muted" for="s">Subtitle</label>
            <input id="s" v-model="form.subtitle" class="field mt-1.5" placeholder="Hilsa lunch by the Padma" maxlength="240" />
            <label class="mt-4 block text-sm text-muted" for="b">Bike</label>
            <input id="b" v-model="form.bike" class="field mt-1.5" maxlength="60" />
            <p v-if="createError" class="mt-3 text-sm text-danger">{{ createError }}</p>
            <button class="btn btn-primary mt-6 w-full" :disabled="busy || !form.title">Create draft</button>
            <p class="mt-3 text-xs text-faint">You'll pick the cover photo after uploading.</p>
          </form>
        </div>
      </template>
    </main>
    <SiteFooter />
  </div>
</template>
