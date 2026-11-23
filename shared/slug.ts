/** URL slug from a ride title and date: "Dhaka → Mawa!" + 2026-11-21 → "dhaka-mawa-2026-11-21". */
export function slugify(title: string, date?: string | null): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // accents
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : ''
  const parts = [base || 'ride', d].filter(Boolean)
  return parts.join('-')
}

/** Appends -2, -3 … until the slug is not in `taken`. */
export function uniqueSlug(base: string, taken: Iterable<string>): string {
  const set = new Set(taken)
  if (!set.has(base)) return base
  for (let i = 2; ; i++) {
    const s = `${base}-${i}`
    if (!set.has(s)) return s
  }
}

export const isValidSlug = (s: string) => /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/.test(s)
