// Revocable sessions and single-use sign-in links, stored in D1.
import type { User } from '../shared/types'
import { toUser, type UserRow } from './db'
import { isTokenShaped, randomToken, sha256 } from './lib/session'

export const SESSION_TTL_MS = 30 * 86_400_000
export const LINK_TTL_MS = 7 * 86_400_000

export async function createSession(db: D1Database, userId: string, now = Date.now()): Promise<{ id: string; expiresAt: number }> {
  const id = randomToken()
  const expiresAt = now + SESSION_TTL_MS
  await db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(id, userId, now, expiresAt).run()
  return { id, expiresAt }
}

/** The active user behind a session id, or null (unknown, expired, or the user is disabled). */
export async function sessionUser(db: D1Database, sessionId: string, now = Date.now()): Promise<User | null> {
  const row = await db
    .prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ? AND u.status = 'active'")
    .bind(sessionId, now)
    .first<UserRow>()
  return row ? toUser(row) : null
}

export async function deleteSession(db: D1Database, sessionId: string) {
  await db.prepare('DELETE FROM sessions WHERE id = ?').bind(sessionId).run()
}

/** Signs a user out everywhere. */
export async function deleteUserSessions(db: D1Database, userId: string) {
  await db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run()
}

/**
 * New personal sign-in link token for a user. Only SHA-256(token) is stored. Older unused links
 * for the same user stop working, so "create a new link" also revokes one sent by mistake.
 */
export async function createLoginLink(db: D1Database, userId: string, now = Date.now()): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken()
  const expiresAt = now + LINK_TTL_MS
  await db.batch([
    db.prepare('DELETE FROM login_links WHERE user_id = ? AND used_at IS NULL').bind(userId),
    db.prepare('INSERT INTO login_links (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), userId, now, expiresAt),
  ])
  return { token, expiresAt }
}

/** Spends a sign-in link (atomically, so it works once) and returns its user id, or null. */
export async function redeemLoginLink(db: D1Database, token: string, now = Date.now()): Promise<string | null> {
  if (!isTokenShaped(token)) return null
  const row = await db
    .prepare(
      `UPDATE login_links SET used_at = ?1 WHERE token_hash = ?2 AND used_at IS NULL AND expires_at > ?1
         AND user_id IN (SELECT id FROM users WHERE status = 'active')
       RETURNING user_id`,
    )
    .bind(now, await sha256(token))
    .first<{ user_id: string }>()
  return row?.user_id ?? null
}

/** Cheap clean-up of expired sessions and links (there is no cron; called on sign-in). */
export async function pruneAuth(db: D1Database, now = Date.now()) {
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    db.prepare('DELETE FROM login_links WHERE expires_at <= ?').bind(now),
  ])
}
