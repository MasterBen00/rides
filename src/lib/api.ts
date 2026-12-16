import type {
  AdminRideDetail,
  AdminRideSummary,
  AdminUserSummary,
  Chapter,
  Photo,
  PrivacySettings,
  PublishVisibility,
  Ride,
  RiderProfile,
  RidesIndex,
  Story,
  TrackPoint,
  TrackStats,
  User,
} from '../../shared/types'

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message)
  }
}

async function req<T>(method: string, url: string, body?: unknown, raw?: { body: Blob; type: string }): Promise<T> {
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['x-rides'] = '1'
  let payload: BodyInit | undefined
  if (raw) {
    headers['content-type'] = raw.type
    payload = raw.body
  } else if (body !== undefined) {
    headers['content-type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError((data as { error?: string }).error || `HTTP ${res.status}`, res.status)
  return data as T
}

export const api = {
  session: () => req<{ configured: boolean; authenticated: boolean; user: User | null }>('GET', '/api/session'),
  login: (password: string) => req<{ ok: true }>('POST', '/api/login', { password }),
  loginWithLink: (token: string) => req<{ ok: true }>('POST', '/api/login/link', { token }),
  logout: () => req<{ ok: true }>('POST', '/api/logout', {}),

  profile: () => req<User & { storageBytes: number }>('GET', '/api/admin/profile'),
  saveProfile: (p: Partial<Pick<User, 'handle' | 'displayName' | 'bio' | 'defaultBike'>>) => req<User>('PATCH', '/api/admin/profile', p),

  users: () => req<{ users: AdminUserSummary[] }>('GET', '/api/admin/users'),
  createUser: (u: { handle: string; displayName: string }) => req<AdminUserSummary>('POST', '/api/admin/users', u),
  updateUser: (id: string, patch: { status?: User['status']; storageQuotaBytes?: number | null }) => req<AdminUserSummary>('PATCH', `/api/admin/users/${id}`, patch),
  createLink: (id: string) => req<{ url: string; expiresAt: number }>('POST', `/api/admin/users/${id}/link`, {}),
  signOutUser: (id: string) => req<{ ok: true }>('POST', `/api/admin/users/${id}/signout`, {}),
  deleteUser: (id: string) => req<{ ok: true }>('DELETE', `/api/admin/users/${id}`),

  privacy: () => req<PrivacySettings>('GET', '/api/admin/settings/privacy'),
  savePrivacy: (p: Pick<PrivacySettings, 'enabled' | 'zones'>) => req<PrivacySettings>('PUT', '/api/admin/settings/privacy', p),
  dismissPrivacy: () => req<PrivacySettings>('POST', '/api/admin/settings/privacy/dismiss', {}),

  rides: () => req<{ rides: AdminRideSummary[] }>('GET', '/api/admin/rides'),
  createRide: (r: { title: string; date: string; subtitle?: string; bike?: string }) => req<{ id: string; slug: string }>('POST', '/api/admin/rides', r),
  ride: (id: string) => req<AdminRideDetail>('GET', `/api/admin/rides/${id}`),
  publishReview: (id: string) => req<{ story: Story; shareVersion: string; visibility?: PublishVisibility }>('GET', `/api/admin/rides/${id}/publish-review`),
  updateRide: (id: string, patch: Partial<Pick<Ride, 'title' | 'subtitle' | 'date' | 'bike' | 'status' | 'slug' | 'coverPhotoId' | 'startPlace' | 'endPlace'>>) =>
    req<Ride>('PATCH', `/api/admin/rides/${id}`, patch),
  deleteRide: (id: string) => req<{ ok: true }>('DELETE', `/api/admin/rides/${id}`),
  saveTrack: (id: string, t: { name: string; points: TrackPoint[]; stats: TrackStats }) => req<{ ok: true }>('PUT', `/api/admin/rides/${id}/track`, t),
  deleteTrack: (id: string) => req<{ ok: true }>('DELETE', `/api/admin/rides/${id}/track`),
  saveOrder: (id: string, items: { kind: 'photo' | 'chapter'; id: string }[]) => req<{ ok: true }>('PUT', `/api/admin/rides/${id}/order`, { items }),
  uploadOg: (id: string, blob: Blob, shareVersion: string) =>
    req<{ ok: true }>('PUT', `/api/admin/rides/${id}/og?version=${encodeURIComponent(shareVersion)}`, undefined, { body: blob, type: blob.type }),

  createPhoto: (rideId: string, meta: Record<string, unknown>) => req<Photo>('POST', `/api/admin/rides/${rideId}/photos`, meta),
  photo: (id: string) => req<Photo>('GET', `/api/admin/photos/${id}`),
  updatePhoto: (id: string, patch: { caption?: string; hidden?: boolean; highlight?: boolean; location?: { lat: number; lng: number } | null }) =>
    req<Photo>('PATCH', `/api/admin/photos/${id}`, patch),
  deletePhoto: (id: string) => req<{ ok: true }>('DELETE', `/api/admin/photos/${id}`),

  createChapter: (rideId: string, c: { title: string; body?: string }) => req<Chapter>('POST', `/api/admin/rides/${rideId}/chapters`, c),
  updateChapter: (id: string, c: { title?: string; body?: string }) => req<{ ok: true }>('PATCH', `/api/admin/chapters/${id}`, c),
  deleteChapter: (id: string) => req<{ ok: true }>('DELETE', `/api/admin/chapters/${id}`),

  story: (slug: string) => req<Story>('GET', `/api/rides/${encodeURIComponent(slug)}`),
  index: () => req<RidesIndex>('GET', '/api/rides'),
  rider: (handle: string) => req<RiderProfile>('GET', `/api/users/${encodeURIComponent(handle)}`),
}

/** URL of a photo variant. */
const sampleImages = import.meta.glob<string>('../../test/fixtures/0[124567]-*.jpg', {
  eager: true, query: '?url', import: 'default',
})
export const imgUrl = (id: string, size: number) => {
  if (id.startsWith('demo-')) {
    const sample = sampleImages[`../../test/fixtures/${id.slice(5)}.jpg`]
    if (sample) return sample
  }
  return `/img/${id}/${size}`
}

/** srcset for the variants that exist (variant sizes are the longest edge; descriptors need the width). */
export const srcset = (id: string, variants: number[], width: number, height: number) =>
  variants
    .map((v) => {
      const scale = Math.min(1, v / Math.max(width, height))
      return `${imgUrl(id, v)} ${Math.round(width * scale)}w`
    })
    .join(', ')
