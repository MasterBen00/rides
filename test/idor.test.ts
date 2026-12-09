// Cross-user access (IDOR) for every /api/admin route: a signed-in user can never read or change
// another user's rides, photos, chapters or settings. Other users' resources are 404, and nothing
// about them changes.
import { describe, expect, it } from 'vitest'
import { harness, webp, type Init } from './helpers/fake-env'

type H = ReturnType<typeof harness>
type Seeded = Awaited<ReturnType<H['seedRide']>>

/** Every admin route that addresses a ride, photo or chapter by id. */
const routes = (v: Seeded, send: H['send']): [string, string, Init][] => [
  ['get ride', `/api/admin/rides/${v.rideId}`, {}],
  ['get publish review', `/api/admin/rides/${v.rideId}/publish-review`, {}],
  ['patch ride', `/api/admin/rides/${v.rideId}`, send('PATCH', { title: 'pwned', status: 'published' })],
  ['delete ride', `/api/admin/rides/${v.rideId}`, send('DELETE')],
  ['put track', `/api/admin/rides/${v.rideId}/track`, send('PUT', { name: 'x', points: [{ lat: 1, lng: 1 }, { lat: 1.1, lng: 1.1 }], stats: { distanceKm: 1 } })],
  ['delete track', `/api/admin/rides/${v.rideId}/track`, send('DELETE')],
  ['put order', `/api/admin/rides/${v.rideId}/order`, send('PUT', { items: [{ kind: 'chapter', id: v.chapterId }, { kind: 'photo', id: v.photoId }] })],
  ['put og', `/api/admin/rides/${v.rideId}/og`, { method: 'PUT', raw: webp(80) }],
  ['create photo', `/api/admin/rides/${v.rideId}/photos`, send('POST', { width: 10, height: 10 })],
  ['create chapter', `/api/admin/rides/${v.rideId}/chapters`, send('POST', { title: 'pwned' })],
  ['get photo', `/api/admin/photos/${v.photoId}`, {}],
  ['upload variant', `/api/admin/photos/${v.photoId}/file/1280`, { method: 'PUT', raw: webp(90) }],
  ['patch photo', `/api/admin/photos/${v.photoId}`, send('PATCH', { caption: 'pwned', hidden: true })],
  ['delete photo', `/api/admin/photos/${v.photoId}`, send('DELETE')],
  ['patch chapter', `/api/admin/chapters/${v.chapterId}`, send('PATCH', { title: 'pwned' })],
  ['delete chapter', `/api/admin/chapters/${v.chapterId}`, send('DELETE')],
]

/** Everything stored about one ride (rows + R2 keys), to prove an attack changed nothing. */
function snapshot(h: H, rideId: string) {
  return JSON.stringify({
    ride: h.rows('SELECT * FROM rides WHERE id = ?', rideId),
    photos: h.rows('SELECT * FROM photos WHERE ride_id = ?', rideId),
    chapters: h.rows('SELECT * FROM chapters WHERE ride_id = ?', rideId),
    r2: [...h.r2.objects.keys()].filter((k) => k.includes(rideId)).sort(),
  })
}

async function setup() {
  const h = harness()
  const owner = await h.loginOwner()
  const rider = await h.invite(owner, 'rafi', 'Rafi')
  const ownerRide = await h.seedRide(owner, 'Owner ride')
  const riderRide = await h.seedRide(rider.cookie, 'Rider ride')
  return { h, owner, rider, ownerRide, riderRide }
}

describe('IDOR: admin routes only reach your own resources', () => {
  for (const direction of ['rider → owner', 'owner → rider'] as const) {
    it(`${direction}: every ride/photo/chapter route returns 404 and changes nothing`, async () => {
      const { h, owner, rider, ownerRide, riderRide } = await setup()
      const [attacker, victim, own] = direction === 'rider → owner' ? [rider.cookie, ownerRide, riderRide] : [owner, riderRide, ownerRide]
      const before = snapshot(h, victim.rideId)
      for (const [name, path, init] of routes(victim, h.send)) {
        const res = await h.call(path, { ...init, cookie: attacker })
        expect(res.status, name).toBe(404)
        expect(await res.json(), name).toEqual({ error: 'Not found' })
      }
      expect(snapshot(h, victim.rideId)).toBe(before)
      // ...while the same routes work on the attacker's own ride
      for (const [name, path, init] of routes(own, h.send).filter(([n]) => !n.startsWith('delete'))) {
        expect((await h.call(path, { ...init, cookie: attacker })).status, name).toBeLessThan(300)
      }
    })
  }

  it('ride lists contain only your own rides', async () => {
    const { h, owner, rider, ownerRide, riderRide } = await setup()
    const ids = async (cookie: string) => (await h.json<{ rides: { id: string }[] }>('/api/admin/rides', { cookie })).rides.map((r) => r.id)
    expect(await ids(owner)).toEqual([ownerRide.rideId])
    expect(await ids(rider.cookie)).toEqual([riderRide.rideId])
  })

  it("can't borrow another rider's photo as a cover or reorder it into your ride", async () => {
    const { h, rider, ownerRide, riderRide } = await setup()
    const before = snapshot(h, ownerRide.rideId)
    const cover = await h.call(`/api/admin/rides/${riderRide.rideId}`, { ...h.send('PATCH', { coverPhotoId: ownerRide.photoId }), cookie: rider.cookie })
    expect(cover.status).toBe(400)
    const order = await h.call(`/api/admin/rides/${riderRide.rideId}`.concat('/order'), {
      ...h.send('PUT', { items: [{ kind: 'photo', id: ownerRide.photoId }, { kind: 'chapter', id: ownerRide.chapterId }] }),
      cookie: rider.cookie,
    })
    expect(order.status).toBe(200) // the batch only touches rows of the rider's own ride
    expect(snapshot(h, ownerRide.rideId)).toBe(before)
  })

  it('privacy zones and profile are per user', async () => {
    const { h, owner, rider } = await setup()
    const zone = { id: 'home', label: 'Home', lat: 23.75, lng: 90.39, radiusM: 800 }
    expect((await h.call('/api/admin/settings/privacy', { ...h.send('PUT', { enabled: true, zones: [zone] }), cookie: owner })).status).toBe(200)
    const riderView = await h.json<{ zones: unknown[]; prompted: boolean }>('/api/admin/settings/privacy', { cookie: rider.cookie })
    expect(riderView.zones).toEqual([])
    expect(riderView.prompted).toBe(false)
    await h.call('/api/admin/settings/privacy', { ...h.send('PUT', { enabled: false, zones: [] }), cookie: rider.cookie })
    await h.call('/api/admin/settings/privacy/dismiss', { ...h.send('POST', {}), cookie: rider.cookie })
    expect((await h.json<{ zones: unknown[]; enabled: boolean }>('/api/admin/settings/privacy', { cookie: owner })).zones).toHaveLength(1)

    await h.call('/api/admin/profile', { ...h.send('PATCH', { displayName: 'Rafi A.', bio: 'Hi' }), cookie: rider.cookie })
    expect((await h.json<{ displayName: string }>('/api/admin/profile', { cookie: owner })).displayName).toBe('Baniamin')
    expect(h.rows("SELECT display_name FROM users WHERE handle = 'rafi'")[0]!.display_name).toBe('Rafi A.')
  })

  it("drafts and hidden photos are visible only to the ride's own rider", async () => {
    const { h, owner, rider, ownerRide } = await setup()
    expect((await h.call(`/api/rides/${ownerRide.slug}`, { cookie: owner })).status).toBe(200)
    expect((await h.call(`/api/rides/${ownerRide.slug}`, { cookie: rider.cookie })).status).toBe(404)
    expect((await h.call(`/api/rides/${ownerRide.slug}`)).status).toBe(404)
    expect((await h.call(`/img/${ownerRide.photoId}/480`, { cookie: owner })).status).toBe(200)
    expect((await h.call(`/img/${ownerRide.photoId}/480`, { cookie: rider.cookie })).status).toBe(404)
    expect((await h.call(`/img/${ownerRide.photoId}/480`)).status).toBe(404)
  })

  it('previews the same zone-trimmed geometry and photo locations as the story', async () => {
    const { h, owner, ownerRide } = await setup()
    const center = { lat: 23.7, lng: 90.4 }
    await h.json('/api/admin/settings/privacy', h.send('PUT', { enabled: true, zones: [{ ...center, radiusM: 500, label: 'Private' }] }, owner))
    const points = [-0.02, -0.01, 0.01, 0.02].map((d) => ({ ...center, lng: center.lng + d }))
    await h.json(`/api/admin/rides/${ownerRide.rideId}/track`, h.send('PUT', { name: 'test.gpx', points, stats: { distanceKm: 4 } }, owner))
    const response = await h.call(`/api/admin/rides/${ownerRide.rideId}/publish-review`, { cookie: owner })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const { story, visibility } = await response.json() as {
      story: { route: unknown[][]; items: unknown[] }
      visibility: { hiddenRoute: [number, number][][]; hiddenPins: { id: string; lat: number; lng: number }[] }
    }
    expect(story.route.map((segment) => segment.length)).toEqual([2, 2])
    expect(story.items).toContainEqual(expect.objectContaining({ id: ownerRide.photoId, lat: null, lng: null }))
    expect(visibility.hiddenRoute).toEqual([[[90.39, 23.7], [90.41, 23.7]]])
    expect(visibility.hiddenPins).toContainEqual(expect.objectContaining({ id: ownerRide.photoId, ...center }))
    expect(story).toEqual(await h.json(`/api/rides/${ownerRide.slug}`, { cookie: owner }))
    await h.json(`/api/admin/rides/${ownerRide.rideId}`, h.send('PATCH', { status: 'published' }, owner))
    expect(await h.json(`/api/rides/${ownerRide.slug}`)).not.toHaveProperty('visibility')
  })

  it('uses the cover in place of a stale share image after privacy zones change', async () => {
    const { h, owner, ownerRide } = await setup()
    const publication = `/api/admin/rides/${ownerRide.rideId}`
    const image = `/og/${ownerRide.slug}.jpg`
    const editPrivacy = (radiusM: number) => h.json('/api/admin/settings/privacy', h.send('PUT', {
      enabled: true, zones: [{ id: 'private', label: 'Private', lat: 23.7, lng: 90.4, radiusM }],
    }, owner))

    await editPrivacy(500)
    const { shareVersion } = await h.json<{ shareVersion: string }>(`${publication}/publish-review`, { cookie: owner })
    expect((await h.call(`${publication}/og?version=${shareVersion}`, { method: 'PUT', raw: webp(80), cookie: owner })).status).toBe(200)
    await h.json(publication, h.send('PATCH', { status: 'published' }, owner))
    expect((await h.call(image)).status).toBe(200)
    const before = await h.json<{ ride: { ogVersion: string } }>(`/api/rides/${ownerRide.slug}`)

    await editPrivacy(1000)
    expect((await h.call(`${publication}/og?version=${shareVersion}`, { method: 'PUT', raw: webp(80), cookie: owner })).status).toBe(409)
    expect((await h.call(image)).headers.get('location')).toBe(`/img/${ownerRide.photoId}/1280`)
    const after = await h.json<{ ride: { ogVersion: string; hasOg: boolean } }>(`/api/rides/${ownerRide.slug}`)
    expect(after.ride.ogVersion).not.toBe(before.ride.ogVersion)
    expect(after.ride.hasOg).toBe(false)
  })

  it('stops serving a stored share image when its cover photo is hidden', async () => {
    const { h, owner, ownerRide } = await setup()
    const publication = `/api/admin/rides/${ownerRide.rideId}`
    const image = `/og/${ownerRide.slug}.jpg`
    const { shareVersion } = await h.json<{ shareVersion: string }>(`${publication}/publish-review`, { cookie: owner })
    await h.call(`${publication}/og?version=${shareVersion}`, { method: 'PUT', raw: webp(80), cookie: owner })
    await h.json(publication, h.send('PATCH', { status: 'published' }, owner))
    expect((await h.call(image)).status).toBe(200)

    await h.json(`/api/admin/photos/${ownerRide.photoId}`, h.send('PATCH', { hidden: true }, owner))
    expect((await h.call(image)).headers.get('location')).toBe('/og-default.jpg')
  })

  it('riders cannot use any owner-only rider management route', async () => {
    const { h, owner, rider } = await setup()
    const other = await h.createRider(owner, 'sami')
    const attempts: [string, Init][] = [
      ['/api/admin/users', {}],
      ['/api/admin/users', h.send('POST', { handle: 'evil', displayName: 'Evil' })],
      [`/api/admin/users/${other}`, h.send('PATCH', { status: 'disabled' })],
      [`/api/admin/users/${rider.id}`, h.send('PATCH', { storageQuotaBytes: null })],
      [`/api/admin/users/${other}/link`, h.send('POST', {})],
      ['/api/admin/users/owner/signout', h.send('POST', {})],
      [`/api/admin/users/${other}`, h.send('DELETE')],
    ]
    const before = JSON.stringify(h.rows('SELECT * FROM users ORDER BY id'))
    for (const [path, init] of attempts) expect((await h.call(path, { ...init, cookie: rider.cookie })).status, `${init.method ?? 'GET'} ${path}`).toBe(404)
    expect(JSON.stringify(h.rows('SELECT * FROM users ORDER BY id'))).toBe(before)
    expect(h.rows('SELECT * FROM login_links WHERE user_id = ?', other)).toHaveLength(0)
    // the owner's session survived the sign-out attempt
    expect((await h.call('/api/admin/rides', { cookie: owner })).status).toBe(200)
  })

  it('anonymous requests and mutations without x-rides are refused', async () => {
    const { h, rider, riderRide } = await setup()
    expect((await h.call(`/api/admin/rides/${riderRide.rideId}`)).status).toBe(401)
    const res = await h.call(`/api/admin/rides/${riderRide.rideId}`, { ...h.send('PATCH', { title: 'x' }), cookie: rider.cookie, headers: { 'x-rides': '0' } })
    expect(res.status).toBe(400)
  })
})
