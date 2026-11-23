/**
 * "Markdown-lite" for captions and chapters → safe HTML.
 * Supports **bold**, *italic* / _italic_, `code`, [text](https://link), line breaks and paragraphs.
 * Everything is HTML-escaped first, so the output is safe for v-html.
 */
export function renderMarkdownLite(src: string): string {
  const escaped = escapeHtml(src.replace(/\r\n?/g, '\n').trim())
  if (!escaped) return ''
  return escaped
    .split(/\n{2,}/)
    .map((para) => `<p>${inline(para).replace(/\n/g, '<br>')}</p>`)
    .join('')
}

function inline(s: string): string {
  const codes: string[] = []
  let out = s.replace(/`([^`\n]+)`/g, (_, c: string) => {
    codes.push(`<code>${c}</code>`)
    return `\u0000${codes.length - 1}\u0000`
  })
  out = out
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text: string, url: string) => `<a href="${url}" target="_blank" rel="noopener noreferrer nofollow">${text}</a>`)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
  return out.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!)
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

/** Plain text (for meta descriptions / alt text). */
export function stripMarkdownLite(src: string): string {
  return src
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
