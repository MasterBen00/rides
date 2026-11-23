<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { formatBytes } from '../../shared/format'
import { handleFrom } from '../../shared/handle'
import type { AdminUserSummary } from '../../shared/types'
import AdminBar from '../components/AdminBar.vue'
import SiteFooter from '../components/SiteFooter.vue'
import SiteHeader from '../components/SiteHeader.vue'
import { api } from '../lib/api'
import { currentUser, loadSession, signOut } from '../lib/session'

/** Owner-only: invite riders, hand out sign-in links, manage access and storage. */
const router = useRouter()
const users = ref<AdminUserSummary[]>([])
const error = ref<string | null>(null)
const busy = ref<string | null>(null)
const form = reactive({ displayName: '', handle: '' })
const handleEdited = ref(false)
const createError = ref<string | null>(null)
/** Freshly created sign-in links, by user id (shown once: only a hash is stored). */
const links = reactive<Record<string, { url: string; expiresAt: number; copied: boolean }>>({})
const quotaEdit = reactive<Record<string, string>>({})

const GB = 1024 ** 3
const host = location.host

async function load() {
  const user = await loadSession()
  if (!user || user.role !== 'owner') return router.replace('/admin')
  users.value = (await api.users()).users
}

function onName() {
  if (!handleEdited.value) form.handle = handleFrom(form.displayName)
}

async function run(id: string, fn: () => Promise<unknown>) {
  busy.value = id
  error.value = null
  try {
    await fn()
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = null
  }
}

const replace = (u: AdminUserSummary) => (users.value = users.value.map((x) => (x.id === u.id ? u : x)))

async function create() {
  createError.value = null
  busy.value = 'create'
  try {
    const u = await api.createUser({ handle: form.handle, displayName: form.displayName })
    users.value.push(u)
    Object.assign(form, { displayName: '', handle: '' })
    handleEdited.value = false
    await makeLink(u)
  } catch (e) {
    createError.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = null
  }
}

const makeLink = (u: AdminUserSummary) =>
  run(u.id, async () => {
    const l = await api.createLink(u.id)
    links[u.id] = { ...l, copied: false }
    replace({ ...u, linkExpiresAt: l.expiresAt })
  })

async function copy(id: string) {
  const l = links[id]
  if (!l) return
  try {
    await navigator.clipboard.writeText(l.url)
    l.copied = true
  } catch {
    error.value = 'Copy failed: select the link and copy it by hand.'
  }
}

const signOutAll = (u: AdminUserSummary) =>
  run(u.id, async () => {
    await api.signOutUser(u.id)
    replace({ ...u, activeSessions: 0 })
  })

const toggle = (u: AdminUserSummary) =>
  run(u.id, async () => {
    if (u.status === 'active' && !confirm(`Disable ${u.displayName}? They are signed out, and their rides and profile disappear from the site until you enable them again.`)) return
    replace(await api.updateUser(u.id, { status: u.status === 'active' ? 'disabled' : 'active' }))
    delete links[u.id]
  })

const saveQuota = (u: AdminUserSummary) =>
  run(u.id, async () => {
    const raw = (quotaEdit[u.id] ?? '').trim()
    const gb = Number(raw)
    if (raw !== '' && (!Number.isFinite(gb) || gb < 0)) throw new Error('Quota must be a number of GB (empty = unlimited)')
    replace(await api.updateUser(u.id, { storageQuotaBytes: raw === '' ? null : Math.round(gb * GB) }))
    delete quotaEdit[u.id]
  })

const remove = (u: AdminUserSummary) =>
  run(u.id, async () => {
    const ok = confirm(
      `Delete ${u.displayName} (@${u.handle})?\n\nThis permanently deletes their ${u.rideCount} ride${u.rideCount === 1 ? '' : 's'}, all photos (${formatBytes(u.storageBytes)}), chapters and sign-in sessions. It cannot be undone.`,
    )
    if (!ok) return
    await api.deleteUser(u.id)
    users.value = users.value.filter((x) => x.id !== u.id)
  })

const quotaText = (u: AdminUserSummary) => (u.storageQuotaBytes == null ? 'unlimited' : formatBytes(u.storageQuotaBytes))
const pct = (u: AdminUserSummary) => (u.storageQuotaBytes ? Math.min(100, (u.storageBytes / u.storageQuotaBytes) * 100) : 0)
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

async function logout() {
  await signOut()
  await router.push('/admin')
}

onMounted(() => {
  document.title = 'Riders · Rides'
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
      <div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section class="min-w-0">
          <h1 class="font-display text-4xl font-bold tracking-tight">Riders</h1>
          <p class="mt-2 mb-6 max-w-2xl text-sm text-muted">
            Friends sign in with a personal link: create one, send it privately (WhatsApp etc.), and it works once within 7 days. Creating a new link cancels an unused one.
          </p>
          <p v-if="error" class="mb-4 rounded-2xl border border-[#fb7185]/40 bg-[#fb7185]/10 p-3 text-sm text-danger" role="alert">{{ error }}</p>

          <ul class="grid gap-4">
            <li v-for="u in users" :key="u.id" class="card p-4 sm:p-5" :class="u.status === 'disabled' ? 'opacity-70' : ''">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="font-display text-xl font-bold">
                    {{ u.displayName }}
                    <span v-if="u.role === 'owner'" class="chip ml-1 align-middle !py-0.5 text-[0.625rem]">owner</span>
                    <span v-if="u.status === 'disabled'" class="chip ml-1 align-middle !py-0.5 text-[0.625rem] text-warn">disabled</span>
                  </p>
                  <RouterLink :to="`/u/${u.handle}`" class="font-mono text-xs text-muted hover:text-fg">/u/{{ u.handle }}</RouterLink>
                </div>
                <p class="font-mono text-xs text-muted">
                  {{ u.rideCount }} ride{{ u.rideCount === 1 ? '' : 's' }} · {{ u.activeSessions }} device{{ u.activeSessions === 1 ? '' : 's' }}
                </p>
              </div>

              <div class="mt-3">
                <div class="flex justify-between font-mono text-[0.6875rem] text-muted">
                  <span>Storage {{ formatBytes(u.storageBytes) }} / {{ quotaText(u) }}</span>
                  <span v-if="u.storageQuotaBytes">{{ Math.round(pct(u)) }}%</span>
                </div>
                <div v-if="u.storageQuotaBytes" class="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div class="h-full" :class="pct(u) > 90 ? 'bg-[#fb7185]' : 'bg-signal'" :style="{ width: `${pct(u)}%` }" />
                </div>
              </div>

              <div v-if="links[u.id]" class="mt-4 rounded-2xl border border-line bg-surface-2 p-3">
                <p class="text-xs text-muted">Sign-in link for {{ u.displayName }} (works once, until {{ day(links[u.id]!.expiresAt) }}). It is shown only now:</p>
                <div class="mt-2 flex flex-col gap-2 sm:flex-row">
                  <input :value="links[u.id]!.url" readonly class="field !py-2 font-mono text-xs" aria-label="Sign-in link" @focus="($event.target as HTMLInputElement).select()" />
                  <button type="button" class="btn btn-primary btn-sm shrink-0" @click="copy(u.id)">{{ links[u.id]!.copied ? 'Copied' : 'Copy link' }}</button>
                </div>
              </div>
              <p v-else-if="u.linkExpiresAt && u.role !== 'owner'" class="mt-3 text-xs text-faint">An unused sign-in link is pending (expires {{ day(u.linkExpiresAt) }}).</p>

              <div class="mt-4 flex flex-wrap gap-2">
                <template v-if="u.role !== 'owner'">
                  <button type="button" class="btn btn-ghost btn-sm" :disabled="busy === u.id || u.status !== 'active'" @click="makeLink(u)">
                    {{ u.linkExpiresAt || links[u.id] ? 'New sign-in link' : 'Create sign-in link' }}
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" :disabled="busy === u.id || !u.activeSessions" @click="signOutAll(u)">Sign out all devices</button>
                  <button type="button" class="btn btn-ghost btn-sm" :disabled="busy === u.id" @click="toggle(u)">{{ u.status === 'active' ? 'Disable' : 'Enable' }}</button>
                </template>
                <form class="flex items-center gap-1.5" @submit.prevent="saveQuota(u)">
                  <input
                    v-model="quotaEdit[u.id]"
                    class="field !w-24 !rounded-xl !px-3 !py-1.5 text-sm"
                    inputmode="decimal"
                    :placeholder="u.storageQuotaBytes == null ? '∞ GB' : `${Math.round((u.storageQuotaBytes / GB) * 100) / 100} GB`"
                    :aria-label="`Storage quota for ${u.displayName} in GB`"
                  />
                  <button class="btn btn-ghost btn-sm" :disabled="busy === u.id || quotaEdit[u.id] === undefined">Set quota</button>
                </form>
                <button v-if="u.role !== 'owner'" type="button" class="btn btn-danger btn-sm" :disabled="busy === u.id" @click="remove(u)">Delete</button>
              </div>
            </li>
          </ul>
        </section>

        <form class="card h-fit p-6" @submit.prevent="create">
          <p class="eyebrow">Invite a rider</p>
          <label class="mt-4 block text-sm text-muted" for="rn">Name</label>
          <input id="rn" v-model="form.displayName" class="field mt-1.5" placeholder="Rafi Ahmed" maxlength="60" required @input="onName" />
          <label class="mt-4 block text-sm text-muted" for="rh">Handle</label>
          <input id="rh" v-model="form.handle" class="field mt-1.5 font-mono" placeholder="rafi" minlength="3" maxlength="30" required autocapitalize="off" spellcheck="false" @input="handleEdited = true" />
          <p class="mt-1.5 font-mono text-xs text-faint">{{ host }}/u/{{ form.handle || '…' }}</p>
          <p v-if="createError" class="mt-3 text-sm text-danger" role="alert">{{ createError }}</p>
          <button class="btn btn-primary mt-6 w-full" :disabled="busy === 'create' || !form.displayName || !form.handle">Create rider + sign-in link</button>
          <p class="mt-3 text-xs text-faint">New riders get 1 GB of photo storage and up to 200 rides.</p>
        </form>
      </div>
    </main>
    <SiteFooter />
  </div>
</template>
