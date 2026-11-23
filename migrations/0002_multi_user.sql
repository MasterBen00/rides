-- Multi-user (invite-only): users, per-user rides and privacy zones, revocable sessions,
-- single-use sign-in links and photo byte counts for storage quotas.
-- Safe for the existing data: every current ride belongs to the owner afterwards, and nothing
-- existing is deleted (the legacy 'privacy' setting is copied, not moved, so a Worker still
-- running the old code between "migrate" and "deploy" keeps applying the owner's zones).

CREATE TABLE users (
  id                  TEXT PRIMARY KEY,
  handle              TEXT NOT NULL UNIQUE,          -- lowercase, URL-safe, /u/<handle>
  display_name        TEXT NOT NULL,
  bio                 TEXT NOT NULL DEFAULT '',
  default_bike        TEXT NOT NULL DEFAULT 'Motorbike',
  role                TEXT NOT NULL DEFAULT 'rider' CHECK (role IN ('owner', 'rider')),
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  storage_quota_bytes INTEGER,                       -- NULL = unlimited
  created_at          INTEGER NOT NULL
);

-- The existing single owner (signs in with APP_PASSWORD).
INSERT INTO users (id, handle, display_name, bio, default_bike, role, status, storage_quota_bytes, created_at)
VALUES ('owner', 'baniamin', 'Baniamin', '', 'Yamaha R15 v3', 'owner', 'active', NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000);

-- Ownership. No REFERENCES clause: SQLite (with foreign keys on, as in D1) refuses ADD COLUMN
-- with a foreign key and a non-NULL default. The app deletes a user's rides with the user.
ALTER TABLE rides ADD COLUMN user_id TEXT NOT NULL DEFAULT 'owner';
CREATE INDEX rides_user ON rides (user_id, date DESC);

-- Bytes stored in R2 for a photo (sum of its uploaded variants). Existing photos stay 0: they
-- belong to the owner, whose storage is unlimited.
ALTER TABLE photos ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0;

-- Privacy zones are per user now: settings key 'privacy:<userId>'.
INSERT OR IGNORE INTO settings (key, value) SELECT 'privacy:owner', value FROM settings WHERE key = 'privacy';

-- Revocable sessions. The cookie carries "<id>.<HMAC(id)>"; logging out deletes the row.
CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

-- Personal sign-in links for riders. Only SHA-256(token) is stored; each link works once.
CREATE TABLE login_links (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX login_links_user ON login_links (user_id);
