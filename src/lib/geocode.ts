/**
 * Reverse geocoding through OpenStreetMap's Nominatim, used only from the owner's editor and only
 * for the (privacy-trimmed) start and end of a ride. Respects the usage policy: max 1 request per
 * second, results cached in localStorage, no API key, and the browser's own User-Agent/Referer
 * (no contact details are sent). Results are stored on the ride, so public visitors never call it.
 * Data © OpenStreetMap contributors (ODbL).
 */
const CACHE_KEY = 'rides:geocode:v1'
let lastCall = 0

function cache(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') as Record<string, string>
  } catch {
    return {}
  }
}

export async function placeName(lat: number, lng: number): Promise<string | null> {
  // ~1 km grid: a town/suburb name is all we want (and it keeps the cache small)
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`
  const c = cache()
  if (c[key]) return c[key]!
  const wait = lastCall + 1100 - Date.now()
  if (wait > 0) await new Promise((r) => setTimeout(r, wait))
  lastCall = Date.now()
  const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=en&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' } })
    if (!res.ok) return null
    const data = (await res.json()) as { address?: Record<string, string>; name?: string }
    const a = data.address ?? {}
    const name = a.suburb || a.village || a.town || a.city_district || a.neighbourhood || a.city || a.county || data.name || null
    if (name) {
      c[key] = name
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(c))
      } catch {
        /* storage full / private mode */
      }
    }
    return name
  } catch {
    return null
  }
}
