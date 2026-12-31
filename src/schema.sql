CREATE TABLE IF NOT EXISTS tracks (
  id TEXT PRIMARY KEY,
  isrc TEXT,
  sha256 TEXT,
  fingerprint TEXT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  norm_title TEXT NOT NULL,
  norm_artist TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  bpm REAL,
  key_tonic TEXT,
  key_mode TEXT,
  loudness_lufs REAL,
  section_count INTEGER,
  bar_count INTEGER,
  vocal_ms INTEGER,
  has_map INTEGER NOT NULL DEFAULT 0,
  has_lyrics_timing INTEGER NOT NULL DEFAULT 0,
  r2_key TEXT,
  release_album TEXT,
  release_artist TEXT,
  release_date TEXT,
  cover_url TEXT,
  cover_provider TEXT,
  cover_page TEXT,
  cover_verified INTEGER NOT NULL DEFAULT 0,
  engine TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tracks_isrc ON tracks(isrc);
CREATE INDEX IF NOT EXISTS idx_tracks_sha256 ON tracks(sha256);
CREATE INDEX IF NOT EXISTS idx_tracks_fp ON tracks(fingerprint);
CREATE INDEX IF NOT EXISTS idx_tracks_norm ON tracks(norm_artist, norm_title);
CREATE INDEX IF NOT EXISTS idx_tracks_bpm ON tracks(bpm);
CREATE INDEX IF NOT EXISTS idx_tracks_verified ON tracks(cover_verified);

CREATE TABLE IF NOT EXISTS artwork_corrections (
  id TEXT PRIMARY KEY,
  bad_cover_sha256 TEXT,
  bad_album TEXT,
  bad_artist TEXT,
  track_title TEXT NOT NULL,
  norm_title TEXT NOT NULL,
  norm_artist TEXT NOT NULL,
  isrc TEXT,
  audio_sha256 TEXT,
  duration_ms INTEGER,
  canonical_artist TEXT NOT NULL,
  canonical_album TEXT NOT NULL,
  cover_url TEXT NOT NULL,
  cover_provider TEXT NOT NULL,
  cover_page TEXT,
  reason TEXT NOT NULL DEFAULT 'compilation',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_art_bad_sha ON artwork_corrections(bad_cover_sha256);
CREATE INDEX IF NOT EXISTS idx_art_isrc ON artwork_corrections(isrc);
CREATE INDEX IF NOT EXISTS idx_art_audio_sha ON artwork_corrections(audio_sha256);
CREATE INDEX IF NOT EXISTS idx_art_norm ON artwork_corrections(norm_artist, norm_title);

CREATE TABLE IF NOT EXISTS usage_daily (
  day TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  client TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT '',
  status_group TEXT NOT NULL,
  hit INTEGER NOT NULL DEFAULT 0,
  requests INTEGER NOT NULL DEFAULT 1,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (day, endpoint, client, origin, status_group, hit)
);
CREATE INDEX IF NOT EXISTS idx_usage_day ON usage_daily(day);
