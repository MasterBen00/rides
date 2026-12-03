// Crypto helpers for sign-in. Sessions live in D1 (revocable); the cookie carries
// "<sessionId>.<base64url HMAC-SHA256(sessionId)>" so a forged or truncated id never reaches the DB.

const enc = new TextEncoder()

export function b64url(buf: ArrayBuffer | Uint8Array): string {
  let s = ''
  for (const b of buf instanceof Uint8Array ? buf : new Uint8Array(buf)) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function hmac(secret: string, data: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', key, enc.encode(data))
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a)
  const y = enc.encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** Compares a password without leaking length or content through timing (both sides hashed first). */
export async function checkPassword(given: string, expected: string, secret: string): Promise<boolean> {
  const [a, b] = await Promise.all([hmac(secret, given), hmac(secret, expected)])
  return safeEqual(b64url(a), b64url(b))
}

/** `bytes` random bytes as base64url (32 bytes → 43 characters). */
export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)))
}

/**
 * SHA-256 as base64url. Fine for sign-in link tokens: they are 256-bit random values, so a fast
 * hash cannot be brute-forced (unlike a password, which would need a slow KDF).
 */
export async function sha256(s: string): Promise<string> {
  return b64url(await crypto.subtle.digest('SHA-256', enc.encode(s)))
}

/** An opaque share version may include private settings without making them guessable from the URL. */
export async function signShareInputs(secret: string, inputs: string): Promise<string> {
  return b64url(await hmac(secret, `share-image:${inputs}`))
}

export const isTokenShaped = (s: string) => /^[A-Za-z0-9_-]{43}$/.test(s)

/** Cookie value for a session id. */
export async function signSessionId(secret: string, id: string): Promise<string> {
  return `${id}.${b64url(await hmac(secret, `session:${id}`))}`
}

/** The session id from a cookie value, or null when it is malformed or the signature is wrong. */
export async function verifySessionCookie(value: string | undefined, secret: string): Promise<string | null> {
  if (!value) return null
  const [id, sig, extra] = value.split('.')
  if (!id || !sig || extra !== undefined || !isTokenShaped(id)) return null
  return safeEqual(sig, b64url(await hmac(secret, `session:${id}`))) ? id : null
}
