import { ref } from 'vue'
import type { User } from '../../shared/types'
import { api } from './api'

/** The signed-in user, shared by the admin pages. */
export const currentUser = ref<User | null>(null)
export const authConfigured = ref(true)

export async function loadSession(): Promise<User | null> {
  const s = await api.session()
  authConfigured.value = s.configured
  currentUser.value = s.user
  return s.user
}

export async function signOut() {
  await api.logout().catch(() => undefined)
  currentUser.value = null
}
