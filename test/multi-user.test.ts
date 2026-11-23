// Multi-user behaviour end to end through the Hono app against the real migrations: the 0002
// migration, sign-in links, revocable sessions, quotas and the public pages.
import { describe, expect, it } from 'vitest'
import { LIMITS } from '../worker/index'
import { sha256 } from '../worker/lib/session'
import { fakeD1, harness, webp } from './helpers/fake-env'

describe('0002_multi_user migration', () => {
  it("keeps the existing rides, photos, chapters and privacy zones, assigned to the owner", async () => {
    const db = fakeD1('0001_init.sql')
    const privacy = JSON.stringify({ enabled: true, zones: [{ id: 'home', label: 'Home', lat: 23.75, lng: 90.39, radiusM: 700 }], prompted: true })
    db.raw.exec(`
      INSERT INTO rides (id, slug, title, subtitle, date, bike, status, cover_photo_id, created_at, updated_at, published_at)
        VALUES ('r1', 'dhaka-mawa-2026-11-21', 'Dhaka → Mawa', 'Hilsa', '2026-11-21', 'Yamaha R15 v3', 'published', 'p1', 1, 2, 3);
      INSERT INTO rides (id, slug, title, date, status, created_at, updated_at) VALUES ('r2', 'draft-ride', 'Draft', '2026-11-22', 'draft', 4, 5);
      INSERT INTO photos (id, ride_id, position, lat, lng, width, height, caption, variants, created_at)
        VALUES ('p1', 'r1', 1, 23.6, 90.3, 800, 600, 'Ghat', '[480]', 6);
      INSERT INTO chapters (id, ride_id, position, title, body) VALUES ('c1', 'r1', 2, 'Lunch', 'Hilsa');
    `)
    db.raw.prepare("INSERT INTO settings (key, value) VALUES ('privacy', ?)").run(privacy)
    const before = {
      rides: db.raw.prepare('SELECT * FROM rides ORDER BY id').all(),
      photos: db.raw.prepare('SELECT * FROM photos').all(),
      chapters: db.raw.prepare('SELECT * FROM chapters').all(),
    }

    db.migrateRest('0001_init.sql')

    const rides = db.raw.prepare('SELECT * FROM rides ORDER BY id').all() as Record<string, unknown>[]
    expect(rides.map(({ user_id, ...rest }) => (expect(user_id).toBe('owner'), rest))).toEqual(before.rides.map((r) => ({ ...r })))
    expect((db.raw.prepare('SELECT * FROM photos').all() as Record<string, unknown>[]).map(({ bytes, ...rest }) => (expect(bytes).toBe(0), rest))).toEqual(
      before.photos.map((r) => ({ ...r })),
    )
    expect(db.raw.prepare('SELECT * FROM chapters').all()).toEqual(before.chapters)
    expect({ ...db.raw.prepare("SELECT * FROM users WHERE id = 'owner'").get() }).toMatchObject({
      handle: 'baniamin',
      display_name: 'Baniamin',
      default_bike: 'Yamaha R15 v3',
      role: 'owner',
      status: 'active',
      storage_quota_bytes: null,
    })
    expect({ ...db.raw.prepare("SELECT value FROM settings WHERE key = 'privacy:owner'").get() }.value).toBe(privacy)
    // the legacy row stays, so a Worker still on the old code keeps hiding home until the deploy
    expect({ ...db.raw.prepare("SELECT value FROM settings WHERE key = 'privacy'").get() }.value).toBe(privacy)

    // and the app sees them as the owner's
    const h = harness(db)
    const owner = await h.loginOwner()
    expect((await h.json<{ rides: { id: string }[] }>('/api/admin/rides', { cookie: owner })).rides.map((r) => r.id).sort()).toEqual(['r1', 'r2'])
    expect(await h.json('/api/admin/settings/privacy', { cookie: owner })).toEqual(JSON.parse(privacy))
    const index = await h.json<{ rides: { slug: string; rider: unknown }[] }>('/api/rides')
    expect(index.rides).toEqual([expect.objectContaining({ slug: 'dhaka-mawa-2026-11-21', rider: { handle: 'baniamin', name: 'Baniamin' } })])
  })
})

describe('sign-in links', () => {
  it('work once, store only a hash, and a new link replaces an unused one', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const id = await h.createRider(owner, 'rafi', 'Rafi')
    const first = await h.createLink(owner, id)
    const token = await h.createLink(owner, id)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(JSON.stringify(h.rows('SELECT * FROM login_links'))).not.toContain(token)
    expect(h.rows('SELECT token_hash FROM login_links WHERE used_at IS NULL')).toEqual([{ token_hash: await sha256(token) }])

    expect((await h.redeem(first)).status).toBe(410) // replaced by the second link
    const ok = await h.redeem(token)
    expect(ok.status).toBe(200)
    const cookie = h.cookieOf(ok)!
    expect(ok.headers.get('set-cookie')).toMatch(/HttpOnly/i)
    expect(ok.headers.get('set-cookie')).toMatch(/SameSite=Strict/i)
    expect(ok.headers.get('set-cookie')).toMatch(/Secure/i)
    expect((await h.json<{ user: { handle: string } }>('/api/session', { cookie })).user.handle).toBe('rafi')
    expect((await h.redeem(token)).status).toBe(410) // single use
  })

  it('expire after 7 days', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const id = await h.createRider(owner, 'rafi')
    const token = await h.createLink(owner, id)
    const [{ created_at, expires_at }] = h.rows('SELECT created_at, expires_at FROM login_links') as { created_at: number; expires_at: number }[]
    expect(expires_at - created_at).toBe(7 * 86_400_000)
    h.db.raw.prepare('UPDATE login_links SET expires_at = ?').run(Date.now() - 1)
    expect((await h.redeem(token)).status).toBe(410)
    expect((await h.redeem('not-a-token')).status).toBe(410)
  })

  it("can't be created for the owner or a disabled rider, and stop working when the rider is disabled", async () => {
    const h = harness()
    const owner = await h.loginOwner()
    expect((await h.call('/api/admin/users/owner/link', { ...h.send('POST', {}), cookie: owner })).status).toBe(400)
    const id = await h.createRider(owner, 'rafi')
    const token = await h.createLink(owner, id)
    await h.call(`/api/admin/users/${id}`, { ...h.send('PATCH', { status: 'disabled' }), cookie: owner })
    expect((await h.redeem(token)).status).toBe(410)
    expect((await h.call(`/api/admin/users/${id}/link`, { ...h.send('POST', {}), cookie: owner })).status).toBe(400)
  })
})

describe('sessions', () => {
  it('logout deletes the session server-side, so the old cookie stops working', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    expect(h.rows('SELECT * FROM sessions')).toHaveLength(1)
    await h.call('/api/logout', { ...h.send('POST', {}), cookie: owner })
    expect(h.rows('SELECT * FROM sessions')).toHaveLength(0)
    expect((await h.call('/api/admin/rides', { cookie: owner })).status).toBe(401)
  })

  it('rejects tampered and expired cookies', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const [name, value] = owner.split('=') as [string, string]
    const [id, sig] = value.split('.') as [string, string]
    expect((await h.call('/api/admin/rides', { cookie: `${name}=${id}.${sig.slice(0, -2)}xx` })).status).toBe(401)
    expect((await h.call('/api/admin/rides', { cookie: `${name}=${id}` })).status).toBe(401)
    h.db.raw.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1)
    expect((await h.call('/api/admin/rides', { cookie: owner })).status).toBe(401)
    // expired rows are pruned on the next sign-in
    await h.loginOwner()
    expect(h.rows('SELECT * FROM sessions')).toHaveLength(1)
  })

  it('the owner can sign a rider out of all devices, and disabling or deleting a rider kills their sessions', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const rafi = await h.invite(owner, 'rafi')
    const phone2 = h.cookieOf(await h.redeem(await h.createLink(owner, rafi.id)))!
    expect((await h.json<{ users: { handle: string; activeSessions: number }[] }>('/api/admin/users', { cookie: owner })).users.find((u) => u.handle === 'rafi')!.activeSessions).toBe(2)
    await h.call(`/api/admin/users/${rafi.id}/signout`, { ...h.send('POST', {}), cookie: owner })
    for (const c of [rafi.cookie, phone2]) expect((await h.call('/api/admin/rides', { cookie: c })).status).toBe(401)
    expect((await h.call('/api/admin/rides', { cookie: owner })).status).toBe(200)

    const sami = await h.invite(owner, 'sami')
    await h.call(`/api/admin/users/${sami.id}`, { ...h.send('PATCH', { status: 'disabled' }), cookie: owner })
    expect((await h.call('/api/admin/rides', { cookie: sami.cookie })).status).toBe(401)
    expect(h.rows('SELECT * FROM sessions WHERE user_id = ?', sami.id)).toHaveLength(0)
    expect((await h.call('/api/admin/users/owner', { ...h.send('PATCH', { status: 'disabled' }), cookie: owner })).status).toBe(400)

    const tom = await h.invite(owner, 'tom')
    const ride = await h.seedRide(tom.cookie, 'Tom ride')
    expect([...h.r2.objects.keys()].some((k) => k.includes(ride.rideId))).toBe(true)
    expect((await h.call(`/api/admin/users/${tom.id}`, { ...h.send('DELETE'), cookie: owner })).status).toBe(200)
    expect((await h.call('/api/admin/rides', { cookie: tom.cookie })).status).toBe(401)
    expect([...h.r2.objects.keys()].some((k) => k.includes(ride.rideId))).toBe(false)
    for (const t of ['rides', 'photos', 'chapters']) expect(h.rows(`SELECT * FROM ${t} WHERE ${t === 'rides' ? 'id' : 'ride_id'} = ?`, ride.rideId)).toHaveLength(0)
    expect(h.rows('SELECT * FROM users WHERE id = ?', tom.id)).toHaveLength(0)
    expect((await h.call('/api/admin/users/owner', { ...h.send('DELETE'), cookie: owner })).status).toBe(400)
  })
})

describe('handles and slugs', () => {
  it('validates and de-duplicates handles', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const create = (handle: string) => h.call('/api/admin/users', { ...h.send('POST', { handle, displayName: 'X' }), cookie: owner })
    for (const bad of ['ab', 'admin', 'login', 'u', 'Has Space', 'a'.repeat(31), '-rafi', 'rafi--x']) expect((await create(bad)).status, bad).toBe(400)
    expect((await create('Rafi')).status).toBe(201) // lower-cased
    expect((await create('rafi')).status).toBe(409)
    expect((await create('baniamin')).status).toBe(409)
    expect((await h.call('/api/admin/profile', { ...h.send('PATCH', { handle: 'rafi' }), cookie: owner })).status).toBe(409)
    expect((await h.call('/api/admin/profile', { ...h.send('PATCH', { handle: 'api' }), cookie: owner })).status).toBe(400)
  })

  it("slugs stay globally unique across riders", async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const rafi = await h.invite(owner, 'rafi')
    const a = await h.seedRide(owner, 'Mawa')
    const b = await h.seedRide(rafi.cookie, 'Mawa')
    expect(b.slug).not.toBe(a.slug)
    const res = await h.call(`/api/admin/rides/${b.rideId}`, { ...h.send('PATCH', { slug: a.slug }), cookie: rafi.cookie })
    expect(res.status).toBe(409)
  })
})

describe('quotas', () => {
  it('enforce the storage quota on upload, counting retried variants once', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const rafi = await h.invite(owner, 'rafi')
    const users = await h.json<{ users: { handle: string; storageQuotaBytes: number | null }[] }>('/api/admin/users', { cookie: owner })
    expect(users.users.find((u) => u.handle === 'rafi')!.storageQuotaBytes).toBe(1024 ** 3)
    expect(users.users.find((u) => u.handle === 'baniamin')!.storageQuotaBytes).toBeNull()

    await h.call(`/api/admin/users/${rafi.id}`, { ...h.send('PATCH', { storageQuotaBytes: 250 }), cookie: owner })
    const ride = await h.json<{ id: string }>('/api/admin/rides', { ...h.send('POST', { title: 'Quota', date: '2026-11-21' }), cookie: rafi.cookie })
    const photo = await h.json<{ id: string }>(`/api/admin/rides/${ride.id}/photos`, { ...h.send('POST', { width: 10, height: 10 }), cookie: rafi.cookie })
    const put = (size: number, n: number) => h.call(`/api/admin/photos/${photo.id}/file/${size}`, { method: 'PUT', raw: webp(n), cookie: rafi.cookie })
    expect((await put(480, 100)).status).toBe(200)
    expect((await put(480, 120)).status).toBe(200) // retry replaces: 120 used, not 220
    expect((await put(1280, 120)).status).toBe(200) // 240
    const over = await put(2560, 100)
    expect(over.status).toBe(413)
    expect(((await over.json()) as { error: string }).error).toMatch(/Storage quota reached/)
    expect(h.rows('SELECT bytes FROM photos WHERE id = ?', photo.id)).toEqual([{ bytes: 240 }])
    expect(h.r2.objects.has(`photos/${ride.id}/${photo.id}/2560`)).toBe(false)
    // a full quota also stops new photos early
    await h.call(`/api/admin/users/${rafi.id}`, { ...h.send('PATCH', { storageQuotaBytes: 240 }), cookie: owner })
    expect((await h.call(`/api/admin/rides/${ride.id}/photos`, { ...h.send('POST', { width: 10, height: 10 }), cookie: rafi.cookie })).status).toBe(413)
    // the owner is unlimited
    const big = await h.seedRide(owner, 'Big')
    expect(h.rows('SELECT bytes FROM photos WHERE id = ?', big.photoId)).toEqual([{ bytes: 100 }])
  })

  it('cap rides per rider and photos per ride (not the owner)', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const rafi = await h.invite(owner, 'rafi')
    const saved = { ...LIMITS }
    try {
      LIMITS.ridesPerRider = 1
      LIMITS.photosPerRide = 1
      const ride = (cookie: string) => h.call('/api/admin/rides', { ...h.send('POST', { title: 'R', date: '2026-11-21' }), cookie })
      const first = await ride(rafi.cookie)
      expect(first.status).toBe(201)
      const second = await ride(rafi.cookie)
      expect(second.status).toBe(403)
      expect(((await second.json()) as { error: string }).error).toMatch(/limit of 1 rides/)
      expect((await ride(owner)).status).toBe(201)
      expect((await ride(owner)).status).toBe(201)
      const { id } = (await first.json()) as { id: string }
      const photo = () => h.call(`/api/admin/rides/${id}/photos`, { ...h.send('POST', { width: 10, height: 10 }), cookie: rafi.cookie })
      expect((await photo()).status).toBe(201)
      expect((await photo()).status).toBe(403)
    } finally {
      Object.assign(LIMITS, saved)
    }
  })
})

describe('public pages', () => {
  it('show every rider on the index and profiles, and hide disabled riders', async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const rafi = await h.invite(owner, 'rafi', 'Rafi')
    await h.call('/api/admin/profile', { ...h.send('PATCH', { bio: 'Weekend rider' }), cookie: rafi.cookie })
    const mine = await h.seedRide(owner, 'Owner ride')
    const his = await h.seedRide(rafi.cookie, 'Rafi ride')
    for (const [r, cookie] of [[mine, owner], [his, rafi.cookie]] as const)
      await h.call(`/api/admin/rides/${r.rideId}`, { ...h.send('PATCH', { status: 'published' }), cookie })

    const index = await h.json<{ rides: { slug: string; rider: { handle: string } }[]; riders: { handle: string; rides: number }[] }>('/api/rides')
    expect(index.rides.map((r) => r.rider.handle).sort()).toEqual(['baniamin', 'rafi'])
    expect(index.riders.map((r) => [r.handle, r.rides]).sort()).toEqual([['baniamin', 1], ['rafi', 1]])
    const profile = await h.json<{ rider: { name: string; bio: string }; rides: { slug: string }[] }>('/api/users/rafi')
    expect(profile.rider).toEqual({ handle: 'rafi', name: 'Rafi', bio: 'Weekend rider' })
    expect(profile.rides.map((r) => r.slug)).toEqual([his.slug])
    expect((await h.json<{ ride: { rider: { name: string } } }>(`/api/rides/${his.slug}`)).ride.rider.name).toBe('Rafi')

    await h.call(`/api/admin/users/${rafi.id}`, { ...h.send('PATCH', { status: 'disabled' }), cookie: owner })
    expect((await h.call(`/api/rides/${his.slug}`)).status).toBe(404)
    expect((await h.call('/api/users/rafi')).status).toBe(404)
    expect((await h.call(`/img/${his.photoId}/480`)).status).toBe(404)
    expect((await h.json<{ rides: { slug: string }[] }>('/api/rides')).rides.map((r) => r.slug)).toEqual([mine.slug])
    const sitemap = await (await h.call('/sitemap.xml')).text()
    expect(sitemap).toContain('/u/baniamin')
    expect(sitemap).not.toContain('/u/rafi')
    expect(sitemap).not.toContain(his.slug)
  })

  it("apply each ride's own rider's privacy zones", async () => {
    const h = harness()
    const owner = await h.loginOwner()
    const rafi = await h.invite(owner, 'rafi')
    // the owner's zone covers the seeded photo location (23.7, 90.4); Rafi has none
    await h.call('/api/admin/settings/privacy', { ...h.send('PUT', { enabled: true, zones: [{ id: 'h', label: 'Home', lat: 23.7, lng: 90.4, radiusM: 500 }] }), cookie: owner })
    const mine = await h.seedRide(owner, 'Owner ride')
    const his = await h.seedRide(rafi.cookie, 'Rafi ride')
    type S = { items: { kind: string; lat: number | null }[] }
    const photoLat = (s: S) => s.items.find((i) => i.kind === 'photo')!.lat
    expect(photoLat(await h.json<S>(`/api/rides/${mine.slug}`, { cookie: owner }))).toBeNull()
    expect(photoLat(await h.json<S>(`/api/rides/${his.slug}`, { cookie: rafi.cookie }))).toBe(23.7)
  })
})
