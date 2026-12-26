# Rides

Motorbike rides told as scroll-driven photo stories. Upload ride photos and an optional GPS track, and Rides builds a cinematic story page: a full-bleed cover, a sticky map that follows you through the photos while the route draws itself, plus stats, an elevation profile, a lightbox and share cards.

Live at **[rides.baniamin.com](https://rides.baniamin.com)** (once deployed). It's one Cloudflare Worker (Vue 3 SPA + Hono API) with D1 for metadata and R2 for images, and it runs on the Free plan.

It is a small **invite-only multi-user** app: the owner (Baniamin) signs in with a password and can invite a few friends, who sign in with a personal link and publish their own ride stories.

## Features

**Editor** (`/admin`, "My rides" for whoever is signed in)

- Create a ride with title, date, subtitle, bike (default *Yamaha R15 v3*) and link slug. The cover is picked from the uploaded photos.
- **Photo upload** by drag and drop, multi-select or the phone camera roll. Everything happens in the browser:
  - EXIF is read with [`exifr`](https://github.com/MikeKovarik/exifr): GPS lat/lng/altitude, capture time (with `OffsetTimeOriginal` or the GPS UTC stamp, so time zones are right) and the camera/phone model.
  - New photos are **auto-sorted by capture time** into the story. A chapter stays attached to the photo after it.
  - Each photo is resized to **480 / 1280 / 2560 px WebP** variants (JPEG only where the browser can't encode WebP) through a canvas. Canvas output carries **no EXIF/XMP/GPS at all**.
  - A ~24 px blur-up preview is stored in D1 as a data URL.
  - Upload goes to R2 with **per-file progress**, automatic **retry with backoff**, a **Retry** button that **resumes** only the missing variants, and re-adding a file whose upload was interrupted reuses its record instead of duplicating it.
- Photos **without GPS** inherit a position **interpolated by time** between their neighbours (shown as "≈ estimated"). You can also click **Place on map** and pick the spot.
- **GPX / KML / GeoJSON** upload for the exact route (tracks from phone apps or trackers, including KML `gx:Track` and GeoJSON `coordTimes`). Stats come from the full-resolution track, and the stored copy is simplified (Douglas–Peucker, ≤ 3000 points).
- Without a track, the route joins photo locations in time order with **straight segments smoothed by Chaikin corner-cutting**. It is labelled on the page as approximate and *not snapped to roads*. No free, keyless road-snapping service fits production use (OSRM's demo server is not meant for it), so snapping is deliberately left out.
- Edit captions and chapters (Markdown-lite: `**bold**`, `*italic*`, `` `code` ``, `[links](https://…)`). Reorder with ↑/↓ or drag and drop, mark **highlights** (shown larger), **hide** photos, **set the cover**, and add **text-only chapters** between photos.
- Status: **draft** (default, preview only for the ride's own rider), **published** (public, indexed, in the sitemap) or **unlisted** (link-only, `noindex`).
- Publishing also looks up **start/end place names** (editable) and renders the **share image**.

**Public story** (`/r/<slug>`)

- Full-bleed hero with parallax: cover, title, date, bike and key stats.
- **Scroll-driven split layout**:
  - a **sticky MapLibre map** flies to each photo,
  - the **route draws progressively** (indigo → cyan gradient) up to your scroll position,
  - the current point **pulses**, and the rest of the route shows as a faint dashed line.
- On phones the layout stacks, with a sticky mini map on top.
- **Stats**: distance (track or point-to-point haversine), duration, moving time (track timestamps, > 4 km/h), stops (≥ 3 min), max altitude, elevation gain (with 4 m noise hysteresis), photos, and start → end.
- **Elevation profile** (from the track, or photo altitudes) linked to the scroll position. Click it to jump.
- **Lightbox** with keyboard (←/→/Esc), swipe (and swipe down to close) and neighbour preloading.
- Lazy, responsive images (`srcset` + `sizes`) with blur-up placeholders.
- `prefers-reduced-motion` is respected: no parallax, `jumpTo` instead of `flyTo`, no pulsing.
- **Share**: a per-ride **OG image** (cover + title + stats + route, 1200×630), **Copy link**, and an **embed snippet** (`<iframe src="/embed/<slug>">`, a compact card for the portfolio's "Weekends" card).
- **SEO**: the Worker injects per-ride `<title>`, description, canonical, Open Graph/Twitter tags and JSON-LD `Article` into `index.html` for `/r/<slug>`. Also: `sitemap.xml`, `robots.txt`, and `noindex` for unlisted, draft and embed pages.

**Rides index** (`/`): an animated total-distance counter across everyone, a **Riders** strip, an **all-rides heatmap** (privacy-trimmed points) and a grid or timeline of every rider's published rides (newest first, each card says *by &lt;rider&gt;*).

**Rider profiles** (`/u/<handle>`): name, bio, totals (km, rides, photos), that rider's heatmap and published rides, with server-rendered meta/OG tags. Story pages show *by &lt;rider&gt;* linking to the profile, and the rider's name is in the page title, OG tags, JSON-LD author and the share image.

## Multi-user model (invite-only)

| | Owner | Rider (invited friend) |
| --- | --- | --- |
| Sign-in | `APP_PASSWORD` (as before) | personal sign-in link from the owner |
| Rides, photos, chapters | own only | own only |
| Privacy zones, profile (name, handle, bio, default bike) | own | own |
| Riders page (invite, links, sign-out, disable, delete, quotas) | yes | no |
| Storage quota | unlimited | 1 GB (editable) |
| Limits | none | 200 rides, 300 photos per ride |

- **Users** live in the `users` table (`id`, unique `handle`, `display_name`, `bio`, `default_bike`, `role` owner/rider, `status` active/disabled, `storage_quota_bytes`). The existing owner is user `owner` (`/u/baniamin`), created by migration `0002_multi_user.sql`, which also assigns every existing ride to the owner and copies the privacy zones to the owner's per-user setting (`privacy:owner`).
- **Authorization.** Every `/api/admin/*` route loads rides with `WHERE id = ? AND user_id = <you>`; photos and chapters are checked through their parent ride. Someone else's ride, photo or chapter is a plain **404**, exactly like one that doesn't exist. The owner manages riders but edits only their own rides. Draft previews and hidden/draft images are visible only to the ride's own rider. `test/idor.test.ts` runs every admin route in both directions.
- **Sessions** are rows in `sessions` (random id, 30-day TTL). The `HttpOnly`, `SameSite=Strict` (and `Secure` on https) cookie carries `<id>.<HMAC(id)>`. Logging out deletes the row, "Sign out all devices" deletes all of a rider's rows, and disabling or deleting a rider removes them too. Mutations still need the `x-rides: 1` header. Expired sessions and links are pruned on every sign-in (there is no cron).
- **Sign-in links**: `https://rides.baniamin.com/login/<token>`, where the token is 32 random bytes (base64url). Only `SHA-256(token)` is stored (a fast hash is fine for a 256-bit random value), with a 7-day expiry. A link works **once**; the page asks for a click and POSTs the token, so chat apps that preview the URL don't use it up. Creating a new link cancels the rider's unused one. Redeeming is rate-limited like the password login.
- **Handles**: 3–30 characters, `a-z`, `0-9` and single dashes; reserved words (`admin`, `api`, `r`, `u`, `embed`, `img`, `og`, `login`, …) are refused. Changing a handle only changes the `/u/` URL.
- **Slugs stay global**: every story stays at `/r/<slug>`, so the owner's existing links keep working. A slug another rider already uses is refused in the editor.
- **Quotas** protect the free tiers: each photo row records the bytes of its uploaded variants, and a variant upload that would go over the rider's quota is refused with *"Storage quota reached: X of Y used"* (a retried variant only counts the difference). Existing photos count as 0 bytes; they belong to the owner, who is unlimited.
- **Disabled riders** can't sign in, and their rides, images and profile disappear from every public page (404), the index and the sitemap until they are enabled again.

### Inviting a friend

1. Sign in at `/admin` with the owner password and open **Riders**.
2. Enter their name and a handle and press **Create rider + sign-in link**.
3. **Copy link** and send it privately (WhatsApp etc.). It is shown only once and works once within 7 days; press **New sign-in link** any time (for a new phone, say).
4. They open it, press **Sign in**, set their privacy zones (they are prompted first) and profile, and start a ride.

From the same page you can sign a rider out of all devices, disable/enable them, change their storage quota (GB, empty = unlimited) or delete them, which removes their rides, photos (including the R2 files), chapters and sessions after a confirmation.

## Privacy model

Ride photos often start at your front door. Rides is built so that nothing precise about where you live leaves your browser or the owner API.

1. **EXIF stripping.** Photos are re-encoded through a canvas *before upload*, so the original file never leaves the device. Only the fields we need (time, lat/lng/alt, camera model) go to D1. The Worker **verifies** every upload: it rejects any WebP with `EXIF`/`XMP ` chunks or VP8X metadata flags, and any JPEG with an `Exif`/XMP APP1 segment. If a client bug ever tried to send metadata, it would be refused.
2. **Privacy zones.** Each rider sets their own circles (e.g. home and work, 100–5000 m) under *Profile*. On first sign-in every rider is prompted to set one, and zones are on by default. On every public surface (story, index and profile heatmaps, OG route, embed), each ride uses **its own rider's** zones:
   - route points inside a zone are removed and the line is split there (no straight line across the hidden area);
   - photos inside a zone keep their place in the story but lose their coordinates;
   - the cut-off radius is grown by a **stable per-ride random 0–25 %**, so overlaying several rides doesn't trace the circle and reveal its centre.
   Distance stats still count the full ride; only geometry is hidden. The editor shows everything, with zones drawn in red.
3. **Drafts by default.** New rides are drafts. Draft rides, their photos (`/img/...`) and hidden photos return 404 to anyone but the ride's own rider. Unlisted rides work by link but are `noindex` and left out of the index, heatmap and sitemap.
4. **Reverse geocoding** (place names) runs **only in the signed-in rider's browser**, only for the privacy-trimmed start/end, at ~1 km resolution. The result is stored on the ride, so visitors never trigger lookups.

Auth: the owner password (`APP_PASSWORD` secret) is compared in constant time via HMAC; riders use single-use sign-in links (see above). Sessions are revocable D1 rows referenced by an HMAC-signed (`SESSION_SECRET`), `HttpOnly`, `SameSite=Strict` cookie valid for 30 days. Password and link sign-in are rate-limited (5/min/IP, Workers Rate Limiting binding). Mutating requests also need an `x-rides: 1` header (CSRF defence in depth). No slow password hashing is needed (the Free plan allows 10 ms CPU per request): the only password is a secret compared with HMAC, and link tokens are high-entropy.

## Architecture

```
Browser (Vue 3 SPA)                     Cloudflare Worker "rides" (Hono)
──────────────────                      ─────────────────────────────────
exifr → EXIF fields ─┐                  /api/session, /api/login[/link]   auth (D1 sessions)
canvas → WebP ×3 ────┼── PUT ─────────▶ /api/admin/*                      signed-in API ──▶ D1  users, sessions, login_links, rides, photos, chapters, settings
blur, OG render ─────┘                  /api/rides[/:slug], /api/users/:handle   public JSON (privacy applied)
Nominatim (owner only)                  /img/:photoId/:size               R2 → long-cache, Cache API
MapLibre + OpenFreeMap tiles            /og/:slug.jpg                     share image (R2) or cover
                                        /r/:slug, /u/:handle, /embed/:slug index.html + injected meta (HTMLRewriter)
                                        /sitemap.xml
                                        everything else                   static assets, SPA fallback
```

- `shared/`: pure, tested logic used by both sides: geo (haversine, projection onto a route, RDP simplification, Chaikin smoothing), track parsing (GPX/KML/GeoJSON with no DOM, so it runs anywhere), stats, EXIF → record mapping, route building and time interpolation, privacy trimming, slugs, Markdown-lite, and `buildStory()`, which turns DB rows into the public story payload.
- `worker/`: Hono app, D1 queries, sessions and sign-in links (`auth.ts`), input validation, upload checks, meta injection.
- `src/`: Vue pages (`IndexPage`, `RiderPage`, `StoryPage`, `EmbedPage`, `AdminPage`, `ProfilePage`, `RidersPage`, `LoginLinkPage`, `RideEditor`), the map components (`StoryMap`, `EditorMap`, `HeatMap`), and libs (upload pipeline, OG renderer, geocoder).
- `migrations/`: D1 schema (`0001_init.sql`, `0002_multi_user.sql`).

**Why images go through the Worker** (not a public R2 domain): access control. A draft ride's photos or a hidden photo must not be reachable even if someone has the URL. The Worker checks the ride/photo state in D1, then streams from R2:
- public images get `Cache-Control: public, max-age=31536000, immutable` and are stored in the edge Cache API, so repeat views skip R2;
- owner-only images are `private`.

Photo IDs are random, so URLs can't be guessed. If you hide or unpublish a photo that was already public, browsers or edge caches may keep their copy until it expires. Delete the photo if it must disappear immediately.

**Why the OG image is rendered in the browser:** the editor draws it on a canvas when you publish (or press *Regenerate*) and uploads a JPEG to R2. The Worker needs no image library or WASM, and that keeps it small and inside the Free plan's CPU limits.

## Free-plan storage limits

| Resource | Free allowance | What Rides uses |
| --- | --- | --- |
| R2 storage | 10 GB-month | ~0.25–0.6 MB per photo (three WebP variants). **10 GB ≈ 20 000+ photos.** |
| R2 Class A (writes) | 1 M / month | 3 writes per photo + 1 per OG image |
| R2 Class B (reads) | 10 M / month | Public image reads are edge-cached, so R2 is mostly read on a cache miss |
| R2 egress | free | — |
| D1 storage | 5 GB | A ride with a 3000-point track is ~150 KB, and a photo row is ~1 KB |
| D1 reads/writes | 5 M reads, 100 k writes / day | One small query per page or image request |
| Workers | 100 k requests / day, 10 ms CPU | No image processing on the server |

No Cloudflare Images (paid) is used. Resizing happens in the browser.

## Maps, tiles and attribution

- **[MapLibre GL JS](https://maplibre.org)** (BSD-3) renders the maps. It's loaded on demand, only on pages with a map.
- **[OpenFreeMap](https://openfreemap.org)** provides free vector tiles with **no API key, no registration and no usage limits** for this kind of use. It serves the `dark` style (tinted to the Midnight Signal palette) and `positron` for the light theme. OpenFreeMap asks for attribution and doesn't otherwise restrict use. Consider [supporting it](https://github.com/sponsors/hyperknot) if the site gets traffic.
- Map data **© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors** (ODbL), tiles schema **© [OpenMapTiles](https://openmaptiles.org)**. Attribution is always shown on every map (it comes from the style's sources) and in the footer.
- **Reverse geocoding**: OSM **[Nominatim](https://nominatim.org)**. It's used within the [usage policy](https://operations.osmfoundation.org/policies/nominatim/): owner-only, at most 1 request/second, 2 lookups per publish, cached in `localStorage`, results stored on the ride, and the browser's normal `User-Agent`/`Referer` (no contact details sent). Place names are editable, and you can skip lookups by typing them in.

## Local development

Needs Node 22+ and npm.

```bash
npm install
cp .dev.vars.example .dev.vars          # set APP_PASSWORD and SESSION_SECRET
npm run db:migrate:local                # create the local D1 tables
npm run dev                             # http://localhost:5173 (Vite + workerd via @cloudflare/vite-plugin)
```

Open `/admin`, sign in, set a privacy zone, create a ride and drop in the sample photos from `test/fixtures/`.

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with the Worker running in workerd (local D1 + R2 in `.wrangler/state`) |
| `npm run build` | Typecheck (`vue-tsc -b`) + build the client and Worker config into `dist/` |
| `npm run build:only` | Build without typecheck (used by `wrangler deploy`) |
| `npm run typecheck` | `vue-tsc -b` for app, Worker, tests and config |
| `npm test` | Vitest: unit tests (EXIF mapping, GPX/KML/GeoJSON parsing, routes, interpolation, stats, privacy trimming, slugs, handles, story building, Markdown-lite) plus API tests that run the Hono app against the real migrations on `node:sqlite` with an in-memory R2 (`test/helpers/fake-env.ts`): the 0002 migration, sign-in links, sessions, quotas, public pages and the cross-user (IDOR) suite |
| `npm run fixtures` | Regenerate `test/fixtures/`: eight synthetic ride photos with GPS/time/camera EXIF along Dhaka → Mawa (one without GPS) and a timestamped GPX with elevation |
| `npm run deploy` | Apply remote D1 migrations, then `wrangler deploy` |

## Deploy to Cloudflare

One-time setup (needs `npx wrangler login`):

```bash
# 1. D1 database: copy the printed database_id into wrangler.jsonc (replace the zeros)
npx wrangler d1 create rides-db

# 2. R2 bucket for photos
npx wrangler r2 bucket create rides-photos

# 3. Secrets
npx wrangler secret put APP_PASSWORD      # your owner password
npx wrangler secret put SESSION_SECRET    # e.g. `openssl rand -base64 32`

# 4. Schema + deploy
npx wrangler d1 migrations apply rides-db --remote && npx wrangler deploy
```

`wrangler.jsonc` already contains the custom domain route `rides.baniamin.com` (`custom_domain: true`), so the first deploy attaches it (the `baniamin.com` zone must be on the same Cloudflare account). It also has `"build": { "command": "npm run build:only" }`, so a bare `npx wrangler deploy` builds the SPA first.

**Git-connected deploys (Workers Builds).** In the dashboard, use *Workers & Pages → Create → Import a repository* (deploy it as a **Worker**, not Pages):

- Build command: `npm run build`
- Deploy command: `npx wrangler d1 migrations apply rides-db --remote && npx wrangler deploy`
- Environment variable: `NODE_VERSION=22`
- Add `APP_PASSWORD` and `SESSION_SECRET` as secrets on the Worker (Settings → Variables and Secrets).

After deploying, open `https://rides.baniamin.com/admin`. You'll be asked to set your privacy zone first.

### Upgrading the live site to multi-user

The live D1 database already holds the owner's rides. Migration `0002_multi_user.sql` only adds tables and columns, assigns existing rides to the owner and copies the privacy zones (the legacy `privacy` row is kept, so the old Worker still hides home in the moments between migrating and deploying). In order:

```bash
npm ci && npm test && npm run build                                   # sanity check
npx wrangler d1 export rides-db --remote --output=rides-backup.sql    # backup first
npx wrangler d1 migrations apply rides-db --remote                    # applies 0002_multi_user.sql
npx wrangler deploy
```

Existing sessions end with the deploy (the cookie format changed), so sign in again at `/admin`. Then check `/`, one of your stories and `/u/baniamin`, and invite friends from **Riders**. No new secrets or bindings are needed.

## Tests and verification

`npm test` runs 77 tests (unit + API). The full flow was checked in the browser against the local Worker:

- create a ride and upload the fixtures (shuffled, then auto-sorted by time);
- confirm the stored variants are EXIF-free WebP, and that the server rejects a file that still has EXIF;
- check the GPX stats: 39 km, 1h 27m, 1h 8m moving, 1 stop;
- try captions, chapters, highlight, hide, a manual pin and time interpolation;
- confirm the privacy zone trims the first ~1 km and hides the first photo's position;
- publish (place names + OG image), then check the scroll-driven map, progressive route, elevation profile, lightbox (keys + swipe) and injected OG/JSON-LD meta;
- check the index heatmap, phone layout, light/dark themes and the embed card;
- confirm anonymous access gets 404 for drafts and hidden photos, and that the login rate limit kicks in.

---

Made by [Baniamin Shams](https://baniamin.com).

## Licence

The code is open source under the [MIT licence](LICENSE). The map data keeps the terms of its sources.
