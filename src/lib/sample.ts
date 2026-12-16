import { buildStory } from '../../shared/story'
import { parseGpx } from '../../shared/track'
import { trackStats } from '../../shared/stats'
import type { Photo } from '../../shared/types'
import gpx from '../../test/fixtures/dhaka-mawa.gpx?raw'

// Only use the synthetic track and illustrations produced by scripts/make-fixtures.mjs.
const stops = [
  ['01-mohammadpur-start', 23.7465, 90.376, 'The streetlights blink out just as we leave Mohammadpur.'],
  ['02-babubazar-bridge', 23.7085, 90.401, 'From Babubazar Bridge the first boats look like little strokes of ink.'],
  ['04-dhaleshwari-bridge', 23.596, 90.373, 'A second river crossing, this time with the sun above the haze.'],
  ['05-hasara-tea-stop', 23.565, 90.335, 'Twenty minutes in Hasara for sweet tea and a warm paratha.'],
  ['06-sreenagar', 23.5195, 90.297, 'Past Sreenagar, a long bend points us toward the Padma.'],
  ['07-mawa-ghat', 23.4447, 90.2582, 'At Mawa we park and walk the last few steps to the water.'],
] as const

export function sampleStory() {
  const track = parseGpx(gpx)
  const start = track[0]!.t!
  const photos: Photo[] = stops.map(([name, lat, lng, caption], position) => {
    const nearest = track.reduce((a, b) =>
      Math.hypot(b.lat - lat, b.lng - lng) < Math.hypot(a.lat - lat, a.lng - lng) ? b : a)
    return {
      id: 'demo-' + name, rideId: 'demo', position, caption, lat, lng, alt: nearest.ele ?? null,
      takenAt: nearest.t ?? null, timeSource: 'gps', locationSource: 'manual', camera: null,
      width: 1600, height: 1067, variants: [1600], highlight: position === 1,
      hidden: false, blur: null, originalName: null, createdAt: start,
    }
  })
  return buildStory({
    ride: {
      id: 'demo', slug: 'demo', title: 'Morning on the Padma', date: '2026-11-21',
      subtitle: 'A fictional ride from Dhaka to Mawa, told in six illustrations. Scroll to follow the route.',
      status: 'published', bike: 'sample bike', startPlace: 'Mohammadpur', endPlace: 'Mawa Ghat',
      coverPhotoId: photos[1]!.id, trackName: 'dhaka-mawa.gpx', trackStats: trackStats(track),
      ogKey: null, createdAt: start, updatedAt: start, publishedAt: null,
    },
    photos, track, privacy: { enabled: false, zones: [], prompted: false },
    chapters: [{
      id: 'stop', rideId: 'demo', position: 2.5, title: 'A roadside breakfast',
      body: 'The pace drops to zero. A kettle whistles under a tin roof and the morning rush goes by.',
    }],
  })
}
