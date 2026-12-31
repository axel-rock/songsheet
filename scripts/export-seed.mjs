import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const SONGS_DB = process.env.SONGS_DB || "";
const CHANGES_JSON = process.env.ARTWORK_AUDIT_JSON || "";
if (!SONGS_DB || !CHANGES_JSON) {
  console.error("Set SONGS_DB and ARTWORK_AUDIT_JSON environment variables before exporting seed data.");
  process.exit(1);
}
const OUT_DIR = path.join(process.cwd(), ".seed");
fs.mkdirSync(path.join(OUT_DIR, "maps"), { recursive: true });

function normalizeText(value) {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function downsampleCurve(arr, factor = 5) {
  if (!Array.isArray(arr) || arr.length === 0) return [];
  const out = [];
  for (let i = 0; i < arr.length; i += factor) {
    let sum = 0;
    let count = 0;
    for (let j = i; j < Math.min(i + factor, arr.length); j++) {
      const v = Number(arr[j]);
      if (Number.isFinite(v)) {
        sum += v;
        count++;
      }
    }
    out.push(count ? Math.round((sum / count) * 1000) / 1000 : 0);
  }
  return out;
}

function roundPairs(pairs) {
  if (!Array.isArray(pairs)) return [];
  return pairs
    .filter((p) => Array.isArray(p) && p.length >= 2)
    .map(([a, b]) => [Math.round(Number(a) * 1000) / 1000, Math.round(Number(b) * 1000) / 1000]);
}

function roundNums(nums) {
  if (!Array.isArray(nums)) return [];
  return nums.map((n) => Math.round(Number(n) * 1000) / 1000);
}

// 1. Load verified artwork corrections (149 tracks across 97 release groups)
const changes = JSON.parse(fs.readFileSync(CHANGES_JSON, "utf8"));
const corrections = [];
const correctionByIsrc = new Map();
const correctionBySha = new Map();
const correctionByNorm = new Map();

for (const group of changes) {
  const src = group.source || {};
  if (!src.url || !src.album || !src.artist) continue;
  for (const t of group.tracks || []) {
    const isrc = t.isrc ? String(t.isrc).toUpperCase() : null;
    const sha = t.sha256 ? String(t.sha256).toLowerCase() : null;
    const badCoverSha = t.artworkSha256 ? String(t.artworkSha256).toLowerCase() : null;
    const id = crypto
      .createHash("sha256")
      .update(`${isrc || ""}|${sha || ""}|${t.title}|${t.artist}|${src.album}`)
      .digest("hex")
      .slice(0, 20);
    const item = {
      id: `ac_${id}`,
      badCoverSha256: badCoverSha,
      badAlbum: t.album || null,
      badArtist: t.artist || null,
      trackTitle: t.title,
      isrc,
      audioSha256: sha,
      durationMs: t.durationMs || null,
      canonicalArtist: src.artist,
      canonicalAlbum: src.album,
      coverUrl: src.url,
      coverProvider: src.provider || "catalog",
      coverPage: src.page || null,
      reason: "compilation",
    };
    corrections.push(item);
    if (isrc) correctionByIsrc.set(isrc, item);
    if (sha) correctionBySha.set(sha, item);
    correctionByNorm.set(`${normalizeText(t.artist)}::${normalizeText(t.title)}`, item);
  }
}

// 2. Load catalog release metadata from songs.db records table (by ISRC)
const recordsJson = execFileSync(
  "sqlite3",
  [
    "-json",
    SONGS_DB,
    `SELECT isrc, album, artist, release_date, artwork_url, apple_url
     FROM records
     WHERE isrc IS NOT NULL AND isrc != '' AND artwork_url IS NOT NULL AND album IS NOT NULL`,
  ],
  { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" },
);
const catalogByIsrc = new Map();
for (const r of JSON.parse(recordsJson || "[]")) {
  const isrc = String(r.isrc).toUpperCase();
  if (!catalogByIsrc.has(isrc)) {
    const url = String(r.artwork_url).replace(/\{w\}x\{h\}/g, "600x600");
    catalogByIsrc.set(isrc, {
      album: r.album,
      artist: r.artist,
      date: r.release_date || null,
      coverUrl: url.startsWith("https://") ? url : null,
      coverProvider: "Apple Music",
      coverPage: r.apple_url || null,
      verified: false,
    });
  }
}

// 3. Load full-length commercial tracks (duration > 45s AND valid ISRC) from analyses table
const analysesJson = execFileSync(
  "sqlite3",
  [
    "-json",
    SONGS_DB,
    `SELECT sha256, engine, isrc, title, artist, duration_ms, bpm, key_tonic, key_mode,
            loudness_lufs, section_count, vocal_ms, result
     FROM analyses
     WHERE duration_ms > 45000 AND isrc IS NOT NULL AND isrc != '' AND title IS NOT NULL AND artist IS NOT NULL
     ORDER BY isrc ASC`,
  ],
  { maxBuffer: 512 * 1024 * 1024, encoding: "utf8" },
);
const rows = JSON.parse(analysesJson || "[]");
const seenIsrc = new Set();
const tracks = [];

for (const row of rows) {
  const isrc = String(row.isrc).trim().toUpperCase();
  if (!isrc || seenIsrc.has(isrc)) continue;
  seenIsrc.add(isrc);

  let parsed = null;
  try {
    parsed = JSON.parse(row.result);
  } catch {
    continue;
  }

  const normKey = `${normalizeText(row.artist)}::${normalizeText(row.title)}`;
  const fix =
    correctionBySha.get(String(row.sha256).toLowerCase()) ||
    correctionByIsrc.get(isrc) ||
    correctionByNorm.get(normKey) ||
    null;

  let release = null;
  if (fix) {
    release = {
      album: fix.canonicalAlbum,
      artist: fix.canonicalArtist,
      date: catalogByIsrc.get(isrc)?.date || null,
      coverUrl: fix.coverUrl,
      coverProvider: fix.coverProvider,
      coverPage: fix.coverPage,
      verified: true,
    };
  } else if (catalogByIsrc.has(isrc)) {
    release = catalogByIsrc.get(isrc);
  }

  const bars = roundNums(parsed?.rhythm?.bars);
  const beats = roundNums(parsed?.rhythm?.beats);
  const sections = roundPairs(parsed?.structure?.sections);
  const phrases = roundPairs(parsed?.structure?.phrases);
  const segments = roundPairs(parsed?.structure?.segments);

  const act = parsed?.instruments?.activity || {};
  const rng = parsed?.instruments?.ranges || {};

  const id = isrc;
  const mapObj = {
    schema: "songsheet/v1",
    id,
    isrc,
    sha256: String(row.sha256).toLowerCase(),
    fingerprint: null,
    title: row.title,
    artist: row.artist,
    durationMs: row.duration_ms,
    engine: row.engine || "apple-music-understanding",
    rhythm: {
      bpm: Number(row.bpm ?? parsed?.rhythm?.bpm ?? 0) || null,
      bars,
      beats,
    },
    key: Array.isArray(parsed?.key)
      ? parsed.key.map((k) => ({
          start: Math.round(Number(k.start) * 1000) / 1000,
          end: Math.round(Number(k.end) * 1000) / 1000,
          tonic: String(k.tonic),
          mode: String(k.mode),
        }))
      : [],
    structure: { sections, phrases, segments },
    instruments: {
      ranges: {
        vocal: roundPairs(rng.vocal),
        drum: roundPairs(rng.drum),
        bass: roundPairs(rng.bass),
        other: roundPairs(rng.other),
      },
      activityStepMs: 500,
      activity: {
        vocal: downsampleCurve(act.vocal, 5),
        drum: downsampleCurve(act.drum, 5),
        bass: downsampleCurve(act.bass, 5),
        other: downsampleCurve(act.other, 5),
      },
    },
    pace: Array.isArray(parsed?.pace)
      ? parsed.pace.map((p) => ({
          start: Math.round(Number(p.start) * 1000) / 1000,
          end: Math.round(Number(p.end) * 1000) / 1000,
          value: Math.round(Number(p.value) * 1000) / 1000,
        }))
      : [],
    loudness: {
      integrated:
        parsed?.loudness?.integrated !== undefined
          ? Math.round(Number(parsed.loudness.integrated) * 100) / 100
          : row.loudness_lufs,
      peak:
        parsed?.loudness?.peak !== undefined
          ? Math.round(Number(parsed.loudness.peak) * 100) / 100
          : null,
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, "maps", `${id}.json`), JSON.stringify(mapObj));

  tracks.push({
    id,
    isrc,
    sha256: String(row.sha256).toLowerCase(),
    fingerprint: null,
    title: row.title,
    artist: row.artist,
    durationMs: row.duration_ms,
    bpm: row.bpm,
    keyTonic: row.key_tonic,
    keyMode: row.key_mode,
    loudnessLufs: row.loudness_lufs,
    sectionCount: sections.length || row.section_count,
    barCount: bars.length,
    vocalMs: row.vocal_ms,
    r2Key: `maps/${id}.json`,
    release,
    engine: row.engine || "apple-music-understanding",
  });
}

fs.writeFileSync(path.join(OUT_DIR, "tracks.json"), JSON.stringify(tracks));
fs.writeFileSync(path.join(OUT_DIR, "corrections.json"), JSON.stringify(corrections));

// Also write one verified sample track for UI development
const featured =
  tracks.find((t) => t.release?.verified && t.barCount > 60 && t.sectionCount >= 7) || tracks[0];
const featuredMap = JSON.parse(
  fs.readFileSync(path.join(OUT_DIR, "maps", `${featured.id}.json`), "utf8"),
);
fs.writeFileSync(
  path.join(OUT_DIR, "sample-featured.json"),
  JSON.stringify(
    {
      track: featured,
      flaggedCompilations: corrections
        .filter((c) => c.isrc === featured.isrc)
        .map((c) => ({ bad_album: c.badAlbum, bad_cover_sha256: c.badCoverSha256, reason: c.reason })),
      map: featuredMap,
    },
    null,
    2,
  ),
);

console.log(
  JSON.stringify({
    tracks: tracks.length,
    withVerifiedRelease: tracks.filter((t) => t.release?.verified).length,
    withAnyCover: tracks.filter((t) => t.release?.coverUrl).length,
    corrections: corrections.length,
    featuredSample: `${featured.artist} - ${featured.title} (${featured.id})`,
  }),
);
