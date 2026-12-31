export interface Env {
  DB: D1Database;
  DATA: R2Bucket;
  SONGSHEET_WRITE_TOKEN?: string;
}

export interface TrackRow {
  id: string;
  isrc: string | null;
  sha256: string | null;
  fingerprint: string | null;
  title: string;
  artist: string;
  norm_title: string;
  norm_artist: string;
  duration_ms: number;
  bpm: number | null;
  key_tonic: string | null;
  key_mode: string | null;
  loudness_lufs: number | null;
  section_count: number | null;
  bar_count: number | null;
  vocal_ms: number | null;
  has_map: number;
  has_lyrics_timing: number;
  r2_key: string | null;
  release_album: string | null;
  release_artist: string | null;
  release_date: string | null;
  cover_url: string | null;
  cover_provider: string | null;
  cover_page: string | null;
  cover_verified: number;
  engine: string | null;
  updated_at: number;
}

export interface TrackSummary {
  id: string;
  isrc: string | null;
  sha256: string | null;
  fingerprint: string | null;
  title: string;
  artist: string;
  durationMs: number;
  bpm: number | null;
  key: { tonic: string; mode: string } | null;
  loudnessLufs: number | null;
  sectionCount: number | null;
  barCount: number | null;
  vocalMs: number | null;
  hasMap: boolean;
  hasLyricsTiming: boolean;
  release: {
    album: string;
    artist: string;
    date: string | null;
    coverUrl: string | null;
    coverProvider: string | null;
    coverPage: string | null;
    verified: boolean;
  } | null;
  engine: string | null;
  mapUrl: string | null;
  updatedAt: number;
}

export interface TrackMap {
  schema: "songsheet/v1";
  id: string;
  isrc?: string | null;
  sha256?: string | null;
  fingerprint?: string | null;
  title: string;
  artist: string;
  durationMs: number;
  engine?: string;
  rhythm?: {
    bpm: number;
    bars: number[];
    beats?: number[];
  };
  key?: Array<{ start: number; end: number; tonic: string; mode: string }>;
  structure?: {
    sections: Array<[number, number]>;
    phrases?: Array<[number, number]>;
    segments?: Array<[number, number]>;
  };
  instruments?: {
    ranges: {
      vocal: Array<[number, number]>;
      drum: Array<[number, number]>;
      bass: Array<[number, number]>;
      other: Array<[number, number]>;
    };
    activityStepMs?: number;
    activity?: {
      vocal: number[];
      drum: number[];
      bass: number[];
      other: number[];
    };
  };
  pace?: Array<{ start: number; end: number; value: number }>;
  loudness?: {
    integrated?: number;
    peak?: number;
  };
  lyricsTiming?: {
    lrclibId?: number | string;
    offsetMs?: number;
    lines: Array<[number, number]>;
    words?: Array<[number, number]>;
  };
}

export interface ArtworkCorrectionRow {
  id: string;
  bad_cover_sha256: string | null;
  bad_album: string | null;
  bad_artist: string | null;
  track_title: string;
  norm_title: string;
  norm_artist: string;
  isrc: string | null;
  audio_sha256: string | null;
  duration_ms: number | null;
  canonical_artist: string;
  canonical_album: string;
  cover_url: string;
  cover_provider: string;
  cover_page: string | null;
  reason: string;
  created_at: number;
}

export interface ArtworkCheckResponse {
  status: "replace" | "verified" | "review" | "unknown";
  reason: string;
  matchedBy:
    | "bad_cover_sha256"
    | "audio_sha256"
    | "isrc"
    | "artist_title"
    | "heuristic"
    | null;
  canonical: {
    artist: string;
    album: string;
    coverUrl: string;
    provider: string;
    page: string | null;
    isrc: string | null;
  } | null;
}
