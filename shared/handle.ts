/** Profile handles: /u/<handle>. Lowercase a-z, 0-9 and single dashes, 3–30 characters. */
export const RESERVED_HANDLES = new Set([
  'admin',
  'api',
  'r',
  'u',
  'embed',
  'img',
  'og',
  'login',
  'logout',
  'sitemap',
  'robots',
  'assets',
  'static',
  'rides',
  'ride',
  'riders',
  'owner',
  'profile',
  'settings',
  'new',
  'edit',
  'me',
  'root',
  'support',
  'help',
  'about',
  'null',
  'undefined',
])

export function handleError(handle: string): string | null {
  if (handle.length < 3 || handle.length > 30) return 'Handle must be 3–30 characters'
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) return 'Handle may only contain a-z, 0-9 and single dashes (not at the start or end)'
  if (RESERVED_HANDLES.has(handle)) return 'That handle is reserved'
  return null
}

export const isValidHandle = (handle: string) => handleError(handle) === null

/** Suggests a handle from a display name: "Rafi Ahmed" → "rafi-ahmed". */
export function handleFrom(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '')
}
