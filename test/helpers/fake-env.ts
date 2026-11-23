// Minimal D1 (node:sqlite, with the real migrations) and R2 (in memory) stand-ins, enough to run
// the Hono app end to end in Node.
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { expect } from 'vitest'
import app from '../../worker/index'

class FakeStatement {
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
    private readonly args: SQLInputValue[] = [],
  ) {}
  bind(...args: unknown[]) {
    return new FakeStatement(this.db, this.sql, args.map((a) => (a === undefined ? null : a)) as SQLInputValue[])
  }
  async all() {
    return { results: this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r })) }
  }
  async first() {
    const r = this.db.prepare(this.sql).get(...this.args)
    return r ? { ...r } : null
  }
  async run() {
    return this.runSync()
  }
  runSync() {
    return { meta: { changes: Number(this.db.prepare(this.sql).run(...this.args).changes) } }
  }
}

const MIGRATIONS = resolve(dirname(fileURLToPath(import.meta.url)), '../../migrations')

/** In-memory D1 with every migration applied (or only those up to and including `upTo`). */
export function fakeD1(upTo?: string) {
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON') // as in D1
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  for (const f of upTo ? files.filter((f) => f <= upTo) : files) db.exec(readFileSync(resolve(MIGRATIONS, f), 'utf8'))
  return {
    raw: db,
    /** Applies the migrations after `from`, like a later `wrangler d1 migrations apply`. */
    migrateRest(from: string) {
      for (const f of files.filter((f) => f > from)) db.exec(readFileSync(resolve(MIGRATIONS, f), 'utf8'))
    },
    prepare: (sql: string) => new FakeStatement(db, sql),
    async batch(stmts: FakeStatement[]) {
      db.exec('BEGIN')
      try {
        const out = stmts.map((s) => s.runSync())
        db.exec('COMMIT')
        return out
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  }
}

export function fakeR2() {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>()
  const obj = (key: string) => {
    const o = objects.get(key)!
    return {
      key,
      size: o.bytes.length,
      httpEtag: `"${key.length}-${o.bytes.length}"`,
      body: o.bytes,
      writeHttpMetadata: (h: Headers) => o.contentType && h.set('content-type', o.contentType),
    }
  }
  return {
    objects,
    async put(key: string, value: Uint8Array, opts?: { httpMetadata?: { contentType?: string } }) {
      objects.set(key, { bytes: new Uint8Array(value), contentType: opts?.httpMetadata?.contentType })
    },
    async get(key: string) {
      return objects.has(key) ? obj(key) : null
    },
    async head(key: string) {
      return objects.has(key) ? obj(key) : null
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k)
    },
    async list({ prefix = '' }: { prefix?: string } = {}) {
      return { objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }
    },
  }
}

export const PASSWORD = 'test-owner-password'
const SECRET = 'test-session-secret'

/** A plain (metadata-free) WebP of exactly `n` bytes that passes the upload check. */
export function webp(n = 64): Uint8Array {
  const b = new Uint8Array(n)
  const ascii = (at: number, s: string) => [...s].forEach((ch, i) => (b[at + i] = ch.charCodeAt(0)))
  const u32 = (at: number, v: number) => [0, 1, 2, 3].forEach((i) => (b[at + i] = (v >>> (8 * i)) & 0xff))
  ascii(0, 'RIFF')
  u32(4, n - 8)
  ascii(8, 'WEBP')
  ascii(12, 'VP8 ')
  u32(16, n - 20)
  return b
}

export type Init = RequestInit & { cookie?: string; raw?: Uint8Array }

export function harness(db = fakeD1()) {
  const r2 = fakeR2()
  const env = { DB: db, PHOTOS: r2, APP_PASSWORD: PASSWORD, SESSION_SECRET: SECRET, PUBLIC_URL: 'https://rides.test' } as unknown as Env
  const pending: Promise<unknown>[] = []
  const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException() {}, props: {} } as unknown as ExecutionContext

  const call = async (path: string, init: Init = {}) => {
    const headers = new Headers(init.headers)
    if (init.cookie) headers.set('cookie', init.cookie)
    const method = (init.method ?? 'GET').toUpperCase()
    if (method !== 'GET' && !headers.has('x-rides')) headers.set('x-rides', '1')
    let body = init.body
    if (init.raw) {
      headers.set('content-type', 'image/webp')
      body = init.raw as unknown as BodyInit
    } else if (body) headers.set('content-type', 'application/json')
    const res = await app.fetch(new Request(`https://rides.test${path}`, { ...init, method, headers, body }), env, ctx)
    await Promise.all(pending.splice(0))
    return res
  }
  const json = async <T = Record<string, unknown>>(path: string, init: Init = {}) => (await (await call(path, init)).json()) as T
  const send = (method: string, body?: unknown, cookie?: string): Init => ({ method, body: body === undefined ? undefined : JSON.stringify(body), cookie })
  const cookieOf = (res: Response) => /rides_session=[^;]+/.exec(res.headers.get('set-cookie') ?? '')?.[0] ?? null

  const loginOwner = async () => {
    const res = await call('/api/login', send('POST', { password: PASSWORD }))
    expect(res.status).toBe(200)
    return cookieOf(res)!
  }
  const createRider = async (ownerCookie: string, handle: string, displayName = handle) => {
    const res = await call('/api/admin/users', send('POST', { handle, displayName }, ownerCookie))
    expect(res.status).toBe(201)
    return ((await res.json()) as { id: string }).id
  }
  const createLink = async (ownerCookie: string, userId: string) => {
    const res = await call(`/api/admin/users/${userId}/link`, send('POST', {}, ownerCookie))
    expect(res.status).toBe(201)
    const { url } = (await res.json()) as { url: string }
    return url.split('/login/')[1]!
  }
  const redeem = (token: string) => call('/api/login/link', send('POST', { token }))
  /** Creates a rider and signs them in through a fresh sign-in link (a separate cookie jar). */
  const invite = async (ownerCookie: string, handle: string, displayName = handle) => {
    const id = await createRider(ownerCookie, handle, displayName)
    const res = await redeem(await createLink(ownerCookie, id))
    expect(res.status).toBe(200)
    return { id, cookie: cookieOf(res)! }
  }
  /** A ride with one uploaded photo and one chapter. */
  const seedRide = async (cookie: string, title: string) => {
    const ride = await json<{ id: string; slug: string }>('/api/admin/rides', send('POST', { title, date: '2026-11-21' }, cookie))
    const photo = await json<{ id: string }>(`/api/admin/rides/${ride.id}/photos`, send('POST', { width: 800, height: 600, lat: 23.7, lng: 90.4 }, cookie))
    expect((await call(`/api/admin/photos/${photo.id}/file/480`, { method: 'PUT', raw: webp(100), cookie })).status).toBe(200)
    const chapter = await json<{ id: string }>(`/api/admin/rides/${ride.id}/chapters`, send('POST', { title: 'Lunch' }, cookie))
    return { rideId: ride.id, slug: ride.slug, photoId: photo.id, chapterId: chapter.id }
  }
  const rows = (sql: string, ...args: SQLInputValue[]) => db.raw.prepare(sql).all(...args).map((r) => ({ ...r })) as Record<string, unknown>[]

  return { env, db, r2, call, json, send, cookieOf, loginOwner, createRider, createLink, redeem, invite, seedRide, rows }
}
