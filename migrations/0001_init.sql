-- Rides: one row per ride/story.
CREATE TABLE rides (
  id            TEXT PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  subtitle      TEXT NOT NULL DEFAULT '',
  date          TEXT NOT NULL,                 -- YYYY-MM-DD
  bike          TEXT NOT NULL DEFAULT 'Yamaha R15 v3',
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unlisted')),
  cover_photo_id TEXT,
  track         TEXT,                          -- JSON [[lat,lng,ele|null,t|null], ...] simplified
  track_name    TEXT,
  track_stats   TEXT,                          -- JSON TrackStats from the full-resolution file
  start_place   TEXT,
  end_place     TEXT,
  og_key        TEXT,                          -- R2 key of the share image
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  published_at  INTEGER
);
CREATE INDEX rides_status_date ON rides (status, date DESC);

-- Photos. Only metadata lives here; the files are EXIF-free WebP variants in R2.
CREATE TABLE photos (
  id              TEXT PRIMARY KEY,
  ride_id         TEXT NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
  position        REAL NOT NULL,
  taken_at        INTEGER,
  time_source     TEXT,
  lat             REAL,
  lng             REAL,
  alt             REAL,
  location_source TEXT,                        -- exif | manual (interpolated is computed, never stored)
  camera          TEXT,
  width           INTEGER NOT NULL,
  height          INTEGER NOT NULL,
  caption         TEXT NOT NULL DEFAULT '',
  hidden          INTEGER NOT NULL DEFAULT 0,
  highlight       INTEGER NOT NULL DEFAULT 0,
  blur            TEXT,                        -- tiny data: URL for blur-up
  variants        TEXT NOT NULL DEFAULT '[]',  -- JSON [480, 1280, 2560] once uploaded
  content_type    TEXT NOT NULL DEFAULT 'image/webp',
  original_name   TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX photos_ride ON photos (ride_id, position);

-- Text-only chapters between photos ("Lunch at Mawa ghat").
CREATE TABLE chapters (
  id        TEXT PRIMARY KEY,
  ride_id   TEXT NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
  position  REAL NOT NULL,
  title     TEXT NOT NULL,
  body      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX chapters_ride ON chapters (ride_id, position);

-- Key/value settings (privacy zones).
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
