import { formatDuration, formatDate, formatKm } from '../shared/format'
import { escapeHtml } from '../shared/markdown'
import type { Story } from '../shared/types'

export interface PageMeta {
  title: string
  description: string
  url: string
  image: string | null
  imageAlt?: string
  type?: 'website' | 'article' | 'profile'
  /** Rider name (story or profile page). */
  author?: string
  noindex?: boolean
  publishedAt?: string
  jsonLd?: unknown
}

/** One-line description for a ride: "38 km · 1h 52m · 8 photos · Dhaka → Mawa ghat. Yamaha R15 v3, 21 November 2026." */
export function storyDescription(story: Story): string {
  const s = story.stats
  const parts = [`${formatKm(s.distanceKm)} km`]
  if (s.durationMs) parts.push(formatDuration(s.durationMs))
  parts.push(`${s.photoCount} photo${s.photoCount === 1 ? '' : 's'}`)
  const r = story.ride
  const route = r.startPlace && r.endPlace ? ` · ${r.startPlace} → ${r.endPlace}` : ''
  const lead = r.subtitle ? `${r.subtitle} — ` : ''
  return `${lead}${parts.join(' · ')}${route}. ${r.bike}, ${formatDate(r.date)}.`.slice(0, 300)
}

/** Rewrites <title>, description and adds OG/Twitter/canonical tags in the SPA's index.html. */
export function injectMeta(res: Response, meta: PageMeta, extraHeaders: Record<string, string> = {}): Response {
  const tags = [
    `<link rel="canonical" href="${escapeHtml(meta.url)}">`,
    `<meta property="og:site_name" content="Rides · Baniamin Shams">`,
    `<meta property="og:type" content="${meta.type ?? 'website'}">`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}">`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}">`,
    `<meta property="og:url" content="${escapeHtml(meta.url)}">`,
    `<meta name="twitter:card" content="${meta.image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}">`,
  ]
  if (meta.image) {
    tags.push(
      `<meta property="og:image" content="${escapeHtml(meta.image)}">`,
      `<meta property="og:image:width" content="1200">`,
      `<meta property="og:image:height" content="630">`,
      `<meta property="og:image:alt" content="${escapeHtml(meta.imageAlt ?? meta.title)}">`,
      `<meta name="twitter:image" content="${escapeHtml(meta.image)}">`,
    )
  }
  if (meta.author) tags.push(`<meta property="${meta.type === 'profile' ? 'profile:username' : 'article:author'}" content="${escapeHtml(meta.author)}">`)
  if (meta.publishedAt) tags.push(`<meta property="article:published_time" content="${escapeHtml(meta.publishedAt)}">`)
  if (meta.noindex) tags.push('<meta name="robots" content="noindex, nofollow">')
  if (meta.jsonLd) tags.push(`<script type="application/ld+json">${JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')}</script>`)

  const rewritten = new HTMLRewriter()
    .on('title', { element: (el) => void el.setInnerContent(meta.title) })
    .on('meta[name="description"]', { element: (el) => void el.setAttribute('content', meta.description) })
    .on('meta[name="author"]', { element: (el) => void (meta.author && el.setAttribute('content', meta.author)) })
    // the static defaults are replaced by the per-page tags above
    .on('meta[property^="og:"], meta[name^="twitter:"], link[rel="canonical"]', { element: (el) => void el.remove() })
    .on('head', { element: (el) => void el.append(tags.join('\n    '), { html: true }) })
    .transform(res)

  const headers = new Headers(rewritten.headers)
  headers.set('content-type', 'text/html; charset=utf-8')
  headers.set('cache-control', 'no-cache')
  if (meta.noindex) headers.set('x-robots-tag', 'noindex, nofollow')
  for (const [k, v] of Object.entries(extraHeaders)) headers.set(k, v)
  return new Response(rewritten.body, { status: 200, headers })
}
